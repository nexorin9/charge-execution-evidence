/**
 * 界面视图模型映射（任务 49 / 14 / 15 接线层）。
 *
 * 主进程经 IPC 只回 FactView / BatchView 等契约视图；本文件把它们翻成
 * 主屏组件直接消费的 FactRowView / EvidenceLinkView / BatchItemView，
 * 并给出选中行、同执行分组、可确认 / 可写回判定等纯函数，便于单测直接断言。
 */
import type { BatchView, FactView, ReceiptView, SliceView } from '../shared/contracts';
import type { BindState } from '../core/types';
import type { BatchItemView, EvidenceLinkView, FactRowView } from './types';

/** 单条事实单 → 主表一行 */
export function toRowView(fact: FactView): FactRowView {
  return {
    charge_line_id: fact.charge_line.charge_line_id,
    item_name: fact.charge_line.item_name,
    amount: fact.charge_line.amount,
    quantity: fact.charge_line.quantity,
    unit: fact.charge_line.unit,
    charge_date: fact.charge_line.charge_date,
    dept_name: fact.charge_line.dept_name,
    execution_uid: fact.execution_uid,
    bind_state: fact.bind_state,
    basis_clause: fact.basis_clause,
    source_row_ref: fact.charge_line.source_row_ref,
    category: fact.charge_line.category,
    visit_no_masked: fact.charge_line.visit_no_masked,
  };
}

/** 一批事实单 → 主表行 */
export function toRowViews(facts: FactView[]): FactRowView[] {
  return facts.map(toRowView);
}

/** 引用链：费用行 → 执行事实（或住院期间聚合事实）→ 报告 / 住院事实 */
export function toLinks(fact: FactView | null | undefined): EvidenceLinkView[] {
  if (!fact) return [];
  return fact.evidence_refs.map((ref) => ({
    kind: ref.kind,
    ref: ref.ref,
    source_row_ref: ref.source_row_ref,
    label: ref.label,
  }));
}

/** 批次聚合状态 → 左栏徽标展示态（未装配返回 null） */
export function batchDisplayState(batch: BatchView): BindState | null {
  if (batch.status === '未装配' && batch.row_count > 0 && Object.keys(batch.counts).length === 0) return null;
  if (batch.pending_count > 0 && (batch.counts['待人工确认'] ?? 0) > 0) return '待人工确认';
  if ((batch.counts['写回失败'] ?? 0) > 0) return '写回失败';
  if ((batch.counts['已装配'] ?? 0) > 0 || (batch.counts['待人工确认'] ?? 0) > 0) return '已装配';
  if ((batch.counts['已确认'] ?? 0) > 0) return '已确认';
  if (batch.written_count > 0) return '已写回';
  if (batch.assembled_at) {
    if (batch.rejected_count > 0 && batch.rejected_count === batch.row_count) return '已拒判';
    return '已装配';
  }
  return null;
}

export function toBatchItem(batch: BatchView): BatchItemView {
  return {
    batch_no: batch.batch_no,
    row_count: batch.row_count,
    bind_state: batchDisplayState(batch),
    assembled_at: batch.assembled_at,
  };
}

/** 可进入人工确认的状态 */
export const CONFIRMABLE_STATES: BindState[] = ['已装配', '待人工确认'];
/** 可发起写回的状态 */
export const WRITEABLE_STATES: BindState[] = ['已确认', '写回失败'];
/** 可撤回的状态 */
export const WITHDRAWABLE_STATES: BindState[] = ['已确认'];

export function isConfirmable(state: BindState): boolean {
  return CONFIRMABLE_STATES.includes(state);
}

export function isWriteable(state: BindState): boolean {
  return WRITEABLE_STATES.includes(state);
}

export function isWithdrawable(state: BindState): boolean {
  return WITHDRAWABLE_STATES.includes(state);
}

/** 同一执行事实下的全部费用行（用于「批量确认同一执行的多条费用行」） */
export function groupByExecution(facts: FactView[]): Map<string, FactView[]> {
  const map = new Map<string, FactView[]>();
  for (const fact of facts) {
    if (!fact.execution_uid) continue;
    const list = map.get(fact.execution_uid) ?? [];
    list.push(fact);
    map.set(fact.execution_uid, list);
  }
  return map;
}

/** 与某条费用行同执行、且仍可确认的费用行 */
export function sameExecutionConfirmable(facts: FactView[], chargeLineId: string): FactView[] {
  const target = facts.find((fact) => fact.charge_line.charge_line_id === chargeLineId);
  if (!target || !target.execution_uid) return [];
  return facts.filter(
    (fact) => fact.execution_uid === target.execution_uid && isConfirmable(fact.bind_state) && fact.charge_line.charge_line_id !== chargeLineId,
  );
}

/** 待确认 / 待写回的命令集合（只含当前选中的行） */
export function eligibleForWriteback(facts: FactView[], ids?: string[]): FactView[] {
  const scope = ids ? facts.filter((fact) => ids.includes(fact.charge_line.charge_line_id)) : facts;
  return scope.filter((fact) => isWriteable(fact.bind_state));
}

/** 写回前二次确认弹层需要的摘要 */
export function summarizeWriteback(facts: FactView[], ids: string[]): { count: number; total_amount: string; lines: Array<{ charge_line_id: string; item_name: string; amount: string; bind_state: BindState }> } {
  const picked = eligibleForWriteback(facts, ids);
  const total = picked.reduce((sum, fact) => sum + fact.charge_line.amount, 0);
  return {
    count: picked.length,
    total_amount: total.toFixed(2),
    lines: picked.map((fact) => ({
      charge_line_id: fact.charge_line.charge_line_id,
      item_name: fact.charge_line.item_name,
      amount: fact.charge_line.amount.toFixed(2),
      bind_state: fact.bind_state,
    })),
  };
}

/** 当前行的写回回执（失败原因取最近一次回执的 last_error） */
export function receiptForLine(receipts: ReceiptView[], chargeLineId: string): ReceiptView | null {
  return receipts.find((receipt) => receipt.charge_line_id === chargeLineId) ?? null;
}

/** 切面取值：缺失项统一显示破折号并标缺失 */
export function sliceDisplay(slice: SliceView): { text: string; missing: boolean } {
  const raw = (slice.value ?? '').trim();
  const missing = slice.missing || raw === '' || raw === 'undefined' || raw === 'null';
  return { text: missing ? '—' : raw, missing };
}

/** 写回失败建议动作：按回执状态给下一步 */
export function failureAdvice(receipt: ReceiptView | null): string {
  const error = receipt?.last_error ?? '';
  if (/401|凭据|失效/.test(error)) return 'HIS / 任务系统凭据被拒：更新 INS_TASK_TOKEN 后点「重试写回」';
  if (/403|权限/.test(error)) return '账号无写回权限：联系医保办信息岗开权限后重试';
  if (/超时|TIME|timeout/i.test(error)) return '端点超时：稍后点「重试写回」，幂等键保证不重复写回';
  if (/未配置|E_CONFIG|CONFIG/.test(error)) return '写回端点未配置：按 .env.example 设置 INS_TASK_BASE_URL 与 INS_TASK_TOKEN';
  return error ? `写回端点返回：${error}。修复后点「重试写回」，幂等键保证不重复写回` : '点「重试写回」重新发起；同一费用行不会重复写回';
}

export { sliceDisplay as displaySlice };
