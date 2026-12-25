/**
 * 接线后的主屏（任务 49 / 14 / 15）：主表接真实费用事实单，右栏引用链下钻与切面取值，
 * 人工确认 / 批量确认 / 写回前二次确认 / 回执号展示 / 失败重试 / toast / 三态 / 两档响应式。
 *
 * 没有主进程桥（也不是受控 controller）时回落到灰度骨架 <App />，保证骨架态与设计走查可独立使用。
 */
import { Download, PlayCircle, RefreshCw, ShieldCheck, Send } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactElement } from 'react';

import type { EvidenceBridge, FactView } from '../shared/contracts';
import { App } from './App';
import { BatchSidebar } from './components/BatchSidebar';
import { ConfirmDialog } from './components/ConfirmDialog';
import { EvidenceDetail } from './components/EvidenceDetail';
import { FactTable } from './components/FactTable';
import { SourceRowPanel } from './components/SourceRowPanel';
import { EmptyState, ErrorState, LoadingSkeleton } from './components/state-blocks';
import { Toast } from './components/Toast';
import { WorkspaceController } from './controller';
import type { WorkspaceState } from './controller';
import { eligibleForWriteback, sameExecutionConfirmable, toBatchItem } from './viewModel';

export interface ConnectedAppProps {
  /** 显式注入桥（测试 / 预览用）；不传则读 window.evidenceAPI */
  bridge?: EvidenceBridge;
  /** 受控控制器（测试可直接注入已初始化的控制器做静态渲染） */
  controller?: WorkspaceController;
}

interface ConnectedRootProps {
  bridge?: EvidenceBridge;
  controller?: WorkspaceController;
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.replace('T', ' ').slice(0, 19);
}

function ConnectedRoot({ bridge, controller }: ConnectedRootProps): ReactElement {
  const fallbackRef = useRef<WorkspaceController | null>(null);
  if (!fallbackRef.current) {
    const dummyBridge: EvidenceBridge = bridge ?? {
      invoke: async () => ({ ok: false, error: { code: 'E_BRIDGE', message: '主进程桥未注入', action: '在桌面应用中打开' } }),
      platform: 'web',
    };
    fallbackRef.current = new WorkspaceController(dummyBridge);
  }
  const ctrl = controller ?? fallbackRef.current;
  const state: WorkspaceState = useSyncExternalStore(ctrl.subscribe, ctrl.getState, ctrl.getState);
  const [showSkeleton] = useState(false);

  useEffect(() => {
    if (!controller && bridge) void ctrl.init();
  }, [ctrl, controller, bridge]);

  const activeBatch = state.batches.find((batch) => batch.batch_no === state.activeBatchNo) ?? null;
  const batchItems = useMemo(() => state.batches.map(toBatchItem), [state.batches]);
  const selectedFact = state.facts.find((fact) => fact.charge_line.charge_line_id === state.selectedLineId) ?? null;
  const sameExecutionPending = selectedFact ? sameExecutionConfirmable(state.facts, selectedFact.charge_line.charge_line_id).length : 0;
  const writeableFacts = eligibleForWriteback(state.facts);
  const selectedConfirmable = selectedFact !== null && (selectedFact.bind_state === '已装配' || selectedFact.bind_state === '待人工确认');
  const loading = state.phase === 'loading';
  const busy = state.busy !== null;

  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const fact of state.facts) map[fact.bind_state] = (map[fact.bind_state] ?? 0) + 1;
    return map;
  }, [state.facts]);

  return (
    <div className="app-shell app-shell--connected" data-testid="app-shell" data-screen-state={state.phase}>
      <header className="app-header">
        <div className="app-header__title">
          <h1 className="app-header__h1">费用执行举证</h1>
          <p className="app-header__desc">把一批出院费用明细装成带执行引用链的费用事实单，人工确认后写回院内医保任务系统。</p>
        </div>
        <div className="app-header__actions">
          <label className="field">
            <span className="field__label">当前批次</span>
            <select
              className="select"
              aria-label="当前批次"
              data-testid="batch-select"
              value={state.activeBatchNo ?? ''}
              disabled={busy || state.batches.length === 0}
              onChange={(event) => {
                if (event.target.value) void ctrl.selectBatch(event.target.value);
              }}
            >
              {state.batches.length === 0 ? <option value="">（暂无批次）</option> : null}
              {state.batches.map((batch) => (
                <option key={batch.batch_no} value={batch.batch_no}>
                  {batch.batch_no}（{batch.row_count} 行）
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn btn--secondary"
            data-testid="btn-export"
            disabled={busy || loading || state.facts.length === 0}
            onClick={() => void ctrl.exportEvidence()}
            title="导出带原始行号的举证表 CSV 到 out/"
          >
            <Download className="ui-icon" aria-hidden="true" />
            导出举证表
          </button>
          <button
            type="button"
            className="btn btn--primary"
            data-testid="btn-assemble"
            disabled={loading || state.batches.length === 0}
            onClick={() => void ctrl.assemble()}
          >
            <PlayCircle className="ui-icon" aria-hidden="true" />
            {loading ? '装配中…' : '装配本批次'}
          </button>
        </div>
      </header>

      <div className="app-body">
        <BatchSidebar
          batches={batchItems.length > 0 ? batchItems : showSkeleton ? batchItems : []}
          activeBatchNo={state.activeBatchNo}
          onSelect={(batchNo) => void ctrl.selectBatch(batchNo)}
          onPull={() => void ctrl.pull()}
        />

        <main className="app-main" data-testid="app-main">
          {loading ? <LoadingSkeleton label={state.loadingLabel || '正在处理……'} /> : null}

          {!loading && state.phase === 'empty' && state.emptyKind === 'no-batches' ? (
            <EmptyState
              title="还没有待核对的批次"
              description="把结算清单放进 settlement-inbox/<批次号>/ 目录，或点「从 HIS 拉取」拉取未结批次；也可以先点左栏「拉取」。"
              actionLabel="从 HIS 拉取"
              onAction={() => void ctrl.pull()}
            />
          ) : null}

          {!loading && state.phase === 'empty' && state.emptyKind === 'batch-empty' ? (
            <EmptyState
              title={`批次 ${state.activeBatchNo ?? ''} 还没有装配出费用事实单`}
              description="点右上角「装配本批次」：系统会读投递目录里的结算清单，逐条匹配执行事实并给出依据条款。"
              actionLabel="装配本批次"
              onAction={() => void ctrl.assemble()}
            />
          ) : null}

          {!loading && state.phase === 'error' && state.error ? (
            <ErrorState
              title={`装配没跑通：${state.error.message}`}
              description={state.error.action}
              code={state.error.code}
              retryLabel="重新装配"
              onRetry={() => void ctrl.assemble()}
            />
          ) : null}

          {!loading && state.phase === 'ready' ? (
            <>
              <div className="toolbar" data-testid="toolbar" role="toolbar" aria-label="事实单操作">
                <div className="toolbar__summary" data-testid="toolbar-summary">
                  <span>
                    共 <strong>{state.facts.length}</strong> 条
                  </span>
                  <span className="toolbar__sep" aria-hidden="true">·</span>
                  <span>已装配 <strong>{counts['已装配'] ?? 0}</strong></span>
                  <span>待人工确认 <strong>{counts['待人工确认'] ?? 0}</strong></span>
                  <span>已确认 <strong>{counts['已确认'] ?? 0}</strong></span>
                  <span>已写回 <strong>{counts['已写回'] ?? 0}</strong></span>
                  <span>写回失败 <strong>{counts['写回失败'] ?? 0}</strong></span>
                  <span>已拒判 <strong>{counts['已拒判'] ?? 0}</strong></span>
                </div>
                <div className="toolbar__actions">
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    data-testid="btn-confirm-selected"
                    disabled={busy || !selectedConfirmable}
                    onClick={() => selectedFact && void ctrl.confirmLines([selectedFact.charge_line.charge_line_id])}
                    title={selectedConfirmable ? '人工确认当前选中的费用行' : '先选中一条「已装配 / 待人工确认」的费用行'}
                  >
                    <ShieldCheck className="ui-icon ui-icon--sm" aria-hidden="true" />
                    确认所选{sameExecutionPending > 0 && selectedFact ? `（同执行 +${sameExecutionPending}）` : ''}
                  </button>
                  {sameExecutionPending > 0 && selectedFact ? (
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      data-testid="btn-confirm-same"
                      disabled={busy}
                      onClick={() => void ctrl.confirmSameExecution(selectedFact.charge_line.charge_line_id)}
                    >
                      批量确认同执行（{sameExecutionPending + 1} 条）
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    data-testid="btn-writeback"
                    disabled={busy || writeableFacts.length === 0}
                    onClick={() => ctrl.requestWriteback()}
                    title={writeableFacts.length === 0 ? '未确认的费用行不能写回：先完成人工确认' : '写回前会弹出二次确认（条数 / 金额 / 端点）'}
                  >
                    <Send className="ui-icon ui-icon--sm" aria-hidden="true" />
                    写回已确认（{writeableFacts.length}）
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    data-testid="btn-refresh"
                    disabled={busy}
                    onClick={() => void ctrl.selectBatch(state.activeBatchNo ?? '')}
                  >
                    <RefreshCw className="ui-icon ui-icon--sm" aria-hidden="true" />
                    刷新
                  </button>
                </div>
              </div>
              <FactTable
                rows={state.rows}
                page={state.page}
                onPageChange={(page) => ctrl.setPage(page)}
                selectedRowId={state.selectedLineId}
                onSelectRow={(row) => void ctrl.selectRow(row.charge_line_id)}
                onOpenSource={(row) => void ctrl.openSource(row.source_row_ref)}
              />
            </>
          ) : null}
        </main>

        <EvidenceDetail
          fact={selectedFact}
          receipts={state.receipts}
          busy={busy}
          sameExecutionPending={sameExecutionPending}
          onConfirm={(lineId) => void ctrl.confirmLines([lineId])}
          onConfirmSameExecution={(lineId) => void ctrl.confirmSameExecution(lineId)}
          onWriteback={(lineId) => ctrl.requestWriteback([lineId])}
          onWithdraw={(lineId) => void ctrl.withdraw(lineId)}
          onOpenSource={(ref) => void ctrl.openSource(ref)}
          onRetry={(lineId) => ctrl.retryWriteback(lineId)}
        />
      </div>

      <footer className="app-statusbar" data-testid="app-statusbar">
        <span className="statusbar__item">
          当前批次 <strong>{state.activeBatchNo ?? '—'}</strong>
        </span>
        <span className="statusbar__item">
          装配时间 <strong>{formatTime(activeBatch?.assembled_at)}</strong>
        </span>
        <span className="statusbar__item">
          耗时 <strong>{state.lastAssembled ? `${state.lastAssembled.elapsed_ms} ms` : '—'}</strong>
        </span>
        <span className="statusbar__item">
          费用行 <strong>{state.facts.length || '—'}</strong>
        </span>
        <span className="statusbar__item">
          脏行 <strong>{state.lastAssembled ? state.lastAssembled.skipped_rows : '—'}</strong>
        </span>
        <span className="statusbar__item statusbar__item--right">
          {state.busy ? `正在${state.busy}…` : state.runtime ? `引擎 ${state.runtime.engine_mode} · 架构 v${state.runtime.schema_version}` : ''}
        </span>
      </footer>

      <Toast toast={state.toast} onDismiss={() => ctrl.dismissToast()} />
      <ConfirmDialog
        dialog={state.confirmDialog}
        busy={busy}
        onCancel={() => ctrl.closeConfirmDialog()}
        onConfirm={() => void ctrl.confirmDialogOk()}
      />
      <SourceRowPanel sourceView={state.sourceView} onClose={() => ctrl.closeSource()} />
    </div>
  );
}

/** 主屏入口：有主进程桥走真实接线，否则回落灰度骨架 */
export function ConnectedApp({ bridge, controller }: ConnectedAppProps): ReactElement {
  const win = typeof window !== 'undefined' ? (window as unknown as { evidenceAPI?: EvidenceBridge }) : undefined;
  const resolvedBridge = bridge ?? win?.evidenceAPI;
  if (!controller && !resolvedBridge) return <App />;
  return <ConnectedRoot bridge={resolvedBridge} controller={controller} />;
}

export type { FactView };
