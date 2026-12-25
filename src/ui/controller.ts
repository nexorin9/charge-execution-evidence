/**
 * 主屏接线控制器（任务 49 / 14 / 15）：把界面交互编排成对 IPC 通道的调用。
 *
 * 与 React 解耦：纯 TS 类 + 订阅模型，既能在渲染进程里配 useSyncExternalStore，
 * 也能在单测里配真实 WorkspaceService 支撑的进程内桥做端到端断言。
 *
 * 边界纪律：
 *   - 写回必须先经二次确认弹层（requestWriteback → confirmDialogOk），且只允许「已确认 / 写回失败」进入写回；
 *   - 界面不提供「未确认直接写回」的路径：未确认时 writeable 为空，requestWriteback 直接拒绝并给 toast 提示；
 *   - 写回失败不静默：状态保留「写回失败」+ toast 失败原因 + 详情面板「重试写回」入口；
 *   - 所有通道失败按 StructuredError 落成错态（致命）或 toast（可恢复），不吞异常。
 */
import type {
  AssembleBatchResponse,
  AuditEventView,
  BatchView,
  ConfirmBatchRequest,
  ConfirmFactRequest,
  EvidenceBridge,
  ExportEvidenceRequest,
  ExportEvidenceResponse,
  FactView,
  IpcResult,
  ListFactsRequest,
  ReceiptView,
  RuntimeSummaryView,
  SourceRowView,
  WritebackBatchRequest,
  WritebackBatchResponse,
  WritebackItemResult,
} from '../shared/contracts';
import { IPC_CHANNELS } from '../shared/contracts';
import type { BindState } from '../core/types';
import type { EvidenceLinkView, FactRowView, ScreenState } from './types';
import {
  eligibleForWriteback,
  isConfirmable,
  isWriteable,
  isWithdrawable,
  receiptForLine,
  sameExecutionConfirmable,
  summarizeWriteback,
  toLinks,
  toRowViews,
} from './viewModel';

export type ControllerPhase = Exclude<ScreenState, 'skeleton'>;

export interface ToastView {
  id: number;
  tone: 'success' | 'error' | 'partial' | 'info';
  message: string;
}

export interface ConfirmDialogState {
  kind: 'writeback';
  ids: string[];
  count: number;
  total_amount: string;
  endpoint_label: string;
  lines: Array<{ charge_line_id: string; item_name: string; amount: string; bind_state: BindState }>;
}

export interface SourceViewState {
  ref: string;
  loading: boolean;
  row: SourceRowView | null;
  error: string | null;
}

export interface WorkspaceState {
  phase: ControllerPhase;
  loadingLabel: string;
  error: { code: string; message: string; action: string } | null;
  emptyKind: 'no-batches' | 'batch-empty' | null;
  batches: BatchView[];
  activeBatchNo: string | null;
  facts: FactView[];
  rows: FactRowView[];
  selectedLineId: string | null;
  links: EvidenceLinkView[];
  page: number;
  busy: string | null;
  confirmDialog: ConfirmDialogState | null;
  toast: ToastView | null;
  sourceView: SourceViewState | null;
  receipts: ReceiptView[];
  runtime: RuntimeSummaryView | null;
  lastAssembled: { elapsed_ms: number; skipped_rows: number } | null;
  lastExport: ExportEvidenceResponse | null;
}

export interface ControllerOptions {
  /** toast 自动消失时长（毫秒）；传 0 表示不自动消失（测试用） */
  toastMs?: number;
  operator?: string;
}

const DEFAULT_OPERATOR = '医保办结算岗';

function initialState(): WorkspaceState {
  return {
    phase: 'loading',
    loadingLabel: '正在连接主进程，读取批次列表……',
    error: null,
    emptyKind: null,
    batches: [],
    activeBatchNo: null,
    facts: [],
    rows: [],
    selectedLineId: null,
    links: [],
    page: 1,
    busy: null,
    confirmDialog: null,
    toast: null,
    sourceView: null,
    receipts: [],
    runtime: null,
    lastAssembled: null,
    lastExport: null,
  };
}

export class WorkspaceController {
  private state: WorkspaceState = initialState();
  private readonly listeners = new Set<() => void>();
  private toastSeq = 0;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly toastMs: number;
  private readonly operator: string;

  constructor(
    private readonly bridge: EvidenceBridge,
    options: ControllerOptions = {},
  ) {
    this.toastMs = options.toastMs ?? 4000;
    this.operator = options.operator ?? DEFAULT_OPERATOR;
  }

  /* ------------------------------ 订阅 ------------------------------ */

  getState = (): WorkspaceState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setState(patch: Partial<WorkspaceState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private applyFacts(facts: FactView[], keepSelection = true): Partial<WorkspaceState> {
    const rows = toRowViews(facts);
    const selected = keepSelection && this.state.selectedLineId && facts.some((fact) => fact.charge_line.charge_line_id === this.state.selectedLineId)
      ? this.state.selectedLineId
      : (this.state.selectedLineId && rows.length > 0 ? rows[0].charge_line_id : null);
    const selectedFact = facts.find((fact) => fact.charge_line.charge_line_id === selected) ?? null;
    const patch: Partial<WorkspaceState> = {
      facts,
      rows,
      selectedLineId: selected,
      links: toLinks(selectedFact),
    };
    if (facts.length === 0) return { ...patch, phase: 'empty', emptyKind: 'batch-empty', selectedLineId: null, links: [] };
    const phase = this.state.phase === 'empty' || this.state.phase === 'loading' || this.state.phase === 'error' ? 'ready' : this.state.phase;
    return { ...patch, phase, emptyKind: null };
  }

  /* ------------------------------ 小工具 ------------------------------ */

  private async invoke<T>(channel: keyof typeof IPC_CHANNELS, payload?: unknown): Promise<IpcResult<T>> {
    try {
      return await this.bridge.invoke<T>(IPC_CHANNELS[channel], payload);
    } catch (error) {
      return { ok: false, error: { code: 'E_BRIDGE', message: String((error as Error)?.message ?? error), action: '主进程通道不可用：重启应用后重试' } };
    }
  }

  private showToast(tone: ToastView['tone'], message: string): void {
    this.toastSeq += 1;
    const toast: ToastView = { id: this.toastSeq, tone, message };
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = null;
    this.setState({ toast });
    if (this.toastMs > 0) {
      this.toastTimer = setTimeout(() => {
        if (this.state.toast?.id === toast.id) this.setState({ toast: null });
        this.toastTimer = null;
      }, this.toastMs);
      (this.toastTimer as unknown as { unref?: () => void }).unref?.();
    }
  }

  dismissToast(): void {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = null;
    this.setState({ toast: null });
  }

  /* ------------------------------ 初始化 / 批次 ------------------------------ */

  async init(): Promise<void> {
    this.setState({ phase: 'loading', loadingLabel: '正在连接主进程，读取批次列表……', error: null, emptyKind: null });
    const [batchesRes, runtimeRes] = await Promise.all([
      this.invoke<BatchView[]>('listBatches'),
      this.invoke<RuntimeSummaryView>('runtimeSummary'),
    ]);
    if (!batchesRes.ok) {
      this.setState({ phase: 'error', error: batchesRes.error, batches: [], rows: [], facts: [] });
      return;
    }
    const runtime = runtimeRes.ok ? runtimeRes.data : this.state.runtime;
    const batches = batchesRes.data;
    if (batches.length === 0) {
      this.setState({ batches: [], runtime, phase: 'empty', emptyKind: 'no-batches', activeBatchNo: null, facts: [], rows: [], selectedLineId: null, links: [] });
      return;
    }
    const active = this.state.activeBatchNo && batches.some((batch) => batch.batch_no === this.state.activeBatchNo)
      ? this.state.activeBatchNo
      : batches[0].batch_no;
    this.setState({ batches, runtime, activeBatchNo: active });
    await this.selectBatch(active);
  }

  /** 切换批次：取该批次事实单；未装配则落空态并引导点「装配本批次」 */
  async selectBatch(batchNo: string): Promise<void> {
    if (!batchNo) return;
    this.setState({ activeBatchNo: batchNo, page: 1, confirmDialog: null, selectedLineId: null, links: [], busy: '加载费用事实单' });
    const factsRes = await this.invoke<FactView[]>('listFacts', { batch_no: batchNo } satisfies ListFactsRequest);
    const receiptsRes = await this.invoke<ReceiptView[]>('receipts', { batch_no: batchNo });
    if (!factsRes.ok) {
      this.setState({ busy: null, phase: 'error', error: factsRes.error, facts: [], rows: [] });
      return;
    }
    const facts = factsRes.data;
    const receipts = receiptsRes.ok ? receiptsRes.data : [];
    if (facts.length === 0) {
      this.setState({ facts: [], rows: [], receipts, selectedLineId: null, links: [], phase: 'empty', emptyKind: 'batch-empty', busy: null });
      return;
    }
    const firstPending = facts.find((fact) => isConfirmable(fact.bind_state)) ?? facts[0];
    this.setState({ receipts, selectedLineId: firstPending.charge_line.charge_line_id, busy: null });
    this.setState(this.applyFacts(facts, true));
    const selectedFact = facts.find((fact) => fact.charge_line.charge_line_id === this.state.selectedLineId) ?? null;
    this.setState({ links: toLinks(selectedFact) });
  }

  async refreshBatches(): Promise<void> {
    const res = await this.invoke<BatchView[]>('listBatches');
    if (res.ok) this.setState({ batches: res.data });
  }

  /** 主操作：装配当前批次（或指定批次） */
  async assemble(batchNo?: string): Promise<void> {
    const target = batchNo ?? this.state.activeBatchNo ?? this.state.batches[0]?.batch_no ?? null;
    if (!target) {
      this.showToast('error', '没有可装配的批次：把结算清单放进 settlement-inbox/<批次号>/ 目录，或点「从 HIS 拉取」');
      return;
    }
    this.setState({ phase: 'loading', loadingLabel: `正在装配批次 ${target}：读投递目录、匹配执行事实……`, error: null, activeBatchNo: target, confirmDialog: null, busy: '装配本批次' });
    const res = await this.invoke<AssembleBatchResponse>('assembleBatch', { batch_no: target });
    if (!res.ok) {
      this.setState({ phase: 'error', error: res.error, busy: null, loadingLabel: '' });
      return;
    }
    const data = res.data;
    const batches = this.state.batches.some((batch) => batch.batch_no === data.batch.batch_no)
      ? this.state.batches.map((batch) => (batch.batch_no === data.batch.batch_no ? data.batch : batch))
      : [data.batch, ...this.state.batches];
    const receiptsRes = await this.invoke<ReceiptView[]>('receipts', { batch_no: target });
    this.setState({
      batches,
      receipts: receiptsRes.ok ? receiptsRes.data : this.state.receipts,
      lastAssembled: { elapsed_ms: data.summary.elapsed_ms, skipped_rows: data.summary.skipped_rows },
      busy: null,
      loadingLabel: '',
    });
    this.setState(this.applyFacts(data.facts, true));
    const firstPending = data.facts.find((fact) => isConfirmable(fact.bind_state)) ?? data.facts[0] ?? null;
    if (firstPending) {
      this.setState({ selectedLineId: firstPending.charge_line.charge_line_id, links: toLinks(firstPending) });
    }
    this.showToast(
      data.facts.length === 0 ? 'error' : 'success',
      `批次 ${data.batch.batch_no} 装配完成：已装配 ${data.summary.assembled} · 待人工确认 ${data.summary.pending} · 已拒判 ${data.summary.rejected}（跳过脏行 ${data.summary.skipped_rows}，耗时 ${data.summary.elapsed_ms}ms）`,
    );
  }

  /** 「从 HIS 拉取」旁路：刷新批次列表并选中第一个未装配批次 */
  async pull(): Promise<void> {
    this.setState({ busy: '从 HIS 拉取未结批次' });
    const res = await this.invoke<BatchView[]>('listBatches');
    if (!res.ok) {
      this.setState({ busy: null });
      this.showToast('error', `从 HIS 拉取失败：${res.error.message}。${res.error.action}`);
      return;
    }
    const batches = res.data;
    if (batches.length === 0) {
      this.setState({ busy: null, batches: [], phase: 'empty', emptyKind: 'no-batches' });
      this.showToast('error', 'HIS 暂未返回未结批次：确认已配置 HIS_API_BASE_URL / HIS_API_TOKEN，或先把结算清单放进 settlement-inbox/');
      return;
    }
    const next = batches.find((batch) => batch.status === '未装配') ?? batches[0];
    this.setState({ busy: null, batches });
    await this.selectBatch(next.batch_no);
    this.showToast('info', `已拉取批次列表：${batches.length} 个批次；当前批次 ${next.batch_no}`);
  }

  /* ------------------------------ 选中 / 下钻 ------------------------------ */

  setPage(page: number): void {
    this.setState({ page });
  }

  /** 选中一行：同步刷新右栏引用链，并向主进程确认该行切面取值 */
  async selectRow(chargeLineId: string): Promise<void> {
    const fact = this.state.facts.find((item) => item.charge_line.charge_line_id === chargeLineId) ?? null;
    this.setState({ selectedLineId: chargeLineId, links: toLinks(fact), sourceView: null });
    if (!fact) return;
    const res = await this.invoke<FactView['slices']>('factSlices', { batch_no: fact.charge_line.batch_no, charge_line_id: chargeLineId });
    if (res.ok && Array.isArray(res.data)) {
      const fresh = this.state.facts.map((item) => (item.charge_line.charge_line_id === chargeLineId ? { ...item, slices: res.data } : item));
      this.setState({ facts: fresh });
    }
  }

  /** 点回原始行号：打开源文件定位面板（文件名 + 行号 + 字段值） */
  async openSource(sourceRowRef: string): Promise<void> {
    this.setState({ sourceView: { ref: sourceRowRef, loading: true, row: null, error: null } });
    const res = await this.invoke<SourceRowView>('sourceRow', { source_row_ref: sourceRowRef });
    if (!res.ok) {
      this.setState({ sourceView: { ref: sourceRowRef, loading: false, row: null, error: `${res.error.message}（${res.error.action}）` } });
      return;
    }
    this.setState({ sourceView: { ref: sourceRowRef, loading: false, row: res.data, error: null } });
  }

  closeSource(): void {
    this.setState({ sourceView: null });
  }

  /* ------------------------------ 人工确认 ------------------------------ */

  /** 确认指定费用行（单条走 fact:confirm，多条走 fact:confirm-batch） */
  async confirmLines(ids: string[]): Promise<boolean> {
    const eligible = this.state.facts.filter((fact) => ids.includes(fact.charge_line.charge_line_id) && isConfirmable(fact.bind_state));
    if (eligible.length === 0) {
      this.showToast('error', '所选费用行当前不在「已装配 / 待人工确认」，无需确认（只有人工确认才能推进到已确认）');
      return false;
    }
    const batchNo = this.state.activeBatchNo ?? eligible[0].charge_line.batch_no;
    const eligibleIds = eligible.map((fact) => fact.charge_line.charge_line_id);
    this.setState({ busy: '人工确认' });
    const res = eligibleIds.length === 1
      ? await this.invoke<FactView>('confirmFact', { batch_no: batchNo, charge_line_id: eligibleIds[0], operator: this.operator } satisfies ConfirmFactRequest)
      : await this.invoke<FactView[]>('confirmBatch', { batch_no: batchNo, charge_line_ids: eligibleIds, operator: this.operator } satisfies ConfirmBatchRequest);
    if (!res.ok) {
      this.setState({ busy: null });
      this.showToast('error', `确认失败：${res.error.message}。${res.error.action}`);
      return false;
    }
    const updated = Array.isArray(res.data) ? res.data : [res.data];
    const byId = new Map(updated.map((fact) => [fact.charge_line.charge_line_id, fact]));
    const facts = this.state.facts.map((fact) => byId.get(fact.charge_line.charge_line_id) ?? fact);
    this.setState({ busy: null });
    this.setState(this.applyFacts(facts, true));
    const selectedFact = facts.find((fact) => fact.charge_line.charge_line_id === this.state.selectedLineId) ?? null;
    this.setState({ links: toLinks(selectedFact) });
    const sample = updated[0];
    this.showToast('success', `已确认 ${updated.length} 条费用事实单（确认人 ${sample.confirm_by ?? this.operator}，${sample.confirm_at ?? ''}；现在可以发起写回）`);
    await this.refreshBatches();
    return true;
  }

  /** 批量确认同一执行事实下的多条费用行 */
  async confirmSameExecution(chargeLineId: string): Promise<boolean> {
    const current = this.state.facts.find((fact) => fact.charge_line.charge_line_id === chargeLineId);
    if (!current) {
      this.showToast('error', '先选中一条费用行，再批量确认同一执行下的费用行');
      return false;
    }
    const siblings = sameExecutionConfirmable(this.state.facts, chargeLineId);
    const ids = [chargeLineId, ...siblings.map((fact) => fact.charge_line.charge_line_id)];
    if (!isConfirmable(current.bind_state) && siblings.length === 0) {
      this.showToast('error', `该执行（${current.execution_uid ?? '未绑定'}）下没有可确认的费用行`);
      return false;
    }
    if (siblings.length > 0) {
      this.showToast('info', `同一执行 ${current.execution_uid} 下还有 ${siblings.length} 条费用行，一并进入批量确认`);
    }
    return this.confirmLines(ids);
  }

  /** 撤回已确认（未写回）的费用行 */
  async withdraw(lineId: string): Promise<boolean> {
    const fact = this.state.facts.find((item) => item.charge_line.charge_line_id === lineId);
    if (!fact) return false;
    if (!isWithdrawable(fact.bind_state)) {
      this.showToast('error', `当前状态「${fact.bind_state}」不可撤回：只有「已确认」且尚未写回的费用行可以撤回`);
      return false;
    }
    const batchNo = fact.charge_line.batch_no;
    this.setState({ busy: '撤回确认' });
    const res = await this.invoke<FactView>('withdrawFact', { batch_no: batchNo, charge_line_id: lineId, operator: this.operator });
    if (!res.ok) {
      this.setState({ busy: null });
      this.showToast('error', `撤回失败：${res.error.message}。${res.error.action}`);
      return false;
    }
    const facts = this.state.facts.map((item) => (item.charge_line.charge_line_id === lineId ? res.data : item));
    this.setState({ busy: null });
    this.setState(this.applyFacts(facts, true));
    this.showToast('success', `已撤回 ${lineId} 的确认（已撤回不可再次确认，需要重新装配）`);
    await this.refreshBatches();
    return true;
  }

  /* ------------------------------ 写回 ------------------------------ */

  /** 发起写回：先过可写状态闸门，再打开二次确认弹层（不直接发请求） */
  requestWriteback(ids?: string[]): boolean {
    const scopeIds = ids ?? this.state.facts.filter((fact) => isWriteable(fact.bind_state)).map((fact) => fact.charge_line.charge_line_id);
    const eligible = eligibleForWriteback(this.state.facts, scopeIds);
    if (eligible.length === 0) {
      this.setState({ confirmDialog: null });
      this.showToast('error', '未确认的费用行不能写回：先点「确认本行 / 确认所选」完成人工确认，再发起写回');
      return false;
    }
    const summary = summarizeWriteback(this.state.facts, eligible.map((fact) => fact.charge_line.charge_line_id));
    const configured = this.state.runtime?.writeback_configured;
    const dialog: ConfirmDialogState = {
      kind: 'writeback',
      ids: eligible.map((fact) => fact.charge_line.charge_line_id),
      count: summary.count,
      total_amount: summary.total_amount,
      endpoint_label: configured === false ? '院内医保任务系统（INS_TASK_BASE_URL 未配置，将走失败提示）' : '院内医保任务系统（INS_TASK_BASE_URL · POST /api/v1/charge-fact-bindings，幂等键去重）',
      lines: summary.lines,
    };
    this.setState({ confirmDialog: dialog });
    return true;
  }

  closeConfirmDialog(): void {
    this.setState({ confirmDialog: null });
  }

  /** 二次确认弹层点「确认写回」 */
  async confirmDialogOk(): Promise<boolean> {
    const dialog = this.state.confirmDialog;
    if (!dialog) return false;
    this.setState({ confirmDialog: null });
    return this.writeback(dialog.ids);
  }

  private async writeback(ids: string[]): Promise<boolean> {
    const batchNo = this.state.activeBatchNo;
    if (!batchNo) return false;
    this.setState({ busy: '写回中' });
    const res = await this.invoke<WritebackBatchResponse>('writebackBatch', { batch_no: batchNo, charge_line_ids: ids } satisfies WritebackBatchRequest);
    if (!res.ok) {
      this.setState({ busy: null });
      this.showToast('error', `写回失败：${res.error.message}。${res.error.action}`);
      return false;
    }
    const data = res.data;
    const receiptsRes = await this.invoke<ReceiptView[]>('receipts', { batch_no: batchNo });
    this.setState({ busy: null, receipts: receiptsRes.ok ? receiptsRes.data : this.state.receipts });
    this.setState(this.applyFacts(data.facts, true));
    const selectedFact = data.facts.find((fact) => fact.charge_line.charge_line_id === this.state.selectedLineId) ?? null;
    this.setState({ links: toLinks(selectedFact) });
    await this.refreshBatches();
    const succeeded = data.results.filter((item) => item.ok);
    const failed = data.results.filter((item) => !item.ok);
    if (failed.length === 0) {
      const receiptNos = succeeded.map((item) => item.receipt_no).filter(Boolean) as string[];
      this.showToast('success', `写回成功 ${succeeded.length} 条 · 回执号 ${receiptNos.join('、') || '（复用已有回执）'}`);
      return true;
    }
    const first = failed[0] as WritebackItemResult;
    const reason = first.failure?.message ?? '未知原因';
    if (succeeded.length > 0) {
      this.showToast('partial', `部分写回：成功 ${succeeded.length} 条，失败 ${failed.length} 条（${first.charge_line_id}：${reason}）。失败行可在右侧「重试写回」`);
    } else {
      this.showToast('error', `写回失败 ${failed.length} 条：${reason}${first.failure?.retryable ? '（可重试）' : ''}。右侧详情可点「重试写回」`);
    }
    return false;
  }

  /** 写回失败重试：走同一条二次确认 → 写回通道（幂等键不变） */
  retryWriteback(lineId: string): boolean {
    const fact = this.state.facts.find((item) => item.charge_line.charge_line_id === lineId);
    if (!fact) return false;
    if (fact.bind_state !== '写回失败' && fact.bind_state !== '已确认') {
      this.showToast('error', `当前状态「${fact.bind_state}」不需要重试写回`);
      return false;
    }
    return this.requestWriteback([lineId]);
  }

  /* ------------------------------ 导出 / 运维 ------------------------------ */

  async exportEvidence(): Promise<boolean> {
    const batchNo = this.state.activeBatchNo;
    if (!batchNo) return false;
    if (this.state.facts.length === 0) {
      this.showToast('error', '当前批次还没有费用事实单：先装配本批次，再导出举证表');
      return false;
    }
    this.setState({ busy: '导出举证表' });
    const res = await this.invoke<ExportEvidenceResponse>('exportEvidence', { batch_no: batchNo } satisfies ExportEvidenceRequest);
    if (!res.ok) {
      this.setState({ busy: null });
      this.showToast('error', `导出失败：${res.error.message}。${res.error.action}`);
      return false;
    }
    this.setState({ busy: null, lastExport: res.data });
    this.showToast('success', `已导出举证表 ${res.data.file_name}（${res.data.row_count} 行）→ ${res.data.file_path}`);
    return true;
  }

  async loadAudit(): Promise<AuditEventView[]> {
    const batchNo = this.state.activeBatchNo;
    if (!batchNo) return [];
    const res = await this.invoke<AuditEventView[]>('auditList', { batch_no: batchNo });
    return res.ok ? res.data : [];
  }

  /** 供详情面板取当前行回执（失败原因 / 重试建议） */
  receiptOf(lineId: string): ReceiptView | null {
    return receiptForLine(this.state.receipts, lineId);
  }
}

export { DEFAULT_OPERATOR, initialState };
