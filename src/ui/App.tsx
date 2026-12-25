/**
 * 主屏灰度骨架（task 3）。
 *
 * 三栏：左批次列表 / 中费用事实单主表（主角）/ 右引用链下钻面板。
 * 一屏一个主角：**每屏只有一个 primary 按钮**（「装配本批次」）。
 *
 * 本任务只搭容器与视觉规格，不接业务数据：默认落在灰度骨架态，
 * 真实事实单由后续接线任务（task 49）经主进程 IPC 传入。
 */
import { PlayCircle } from 'lucide-react';
import { useState } from 'react';
import type { ReactElement } from 'react';

import { BatchSidebar } from './components/BatchSidebar';
import { EvidencePanel } from './components/EvidencePanel';
import { FactTable } from './components/FactTable';
import { ErrorState, EmptyState, LoadingSkeleton } from './components/state-blocks';
import { SKELETON_BATCHES, SKELETON_ROW_COUNT } from './skeleton';
import type { BatchItemView, EvidenceLinkView, FactRowView, ScreenState } from './types';

export interface AppProps {
  /** 主屏状态：默认灰度骨架 */
  state?: ScreenState;
  /** 左栏批次 */
  batches?: BatchItemView[];
  /** 中栏费用事实单 */
  rows?: FactRowView[];
  /** 右栏引用链 */
  links?: EvidenceLinkView[];
  /** 选中行 */
  selectedRowId?: string | null;
  onSelectRow?: (row: FactRowView) => void;
  /** 点回源文件：入参是原始行号锚点 */
  onOpenSource?: (sourceRowRef: string) => void;
  /** 主操作：装配本批次 */
  onPrimaryAction?: () => void;
}

/** 主屏骨架 */
export function App({
  state = 'skeleton',
  batches = SKELETON_BATCHES,
  rows = [],
  links = [],
  selectedRowId = null,
  onSelectRow,
  onOpenSource,
  onPrimaryAction,
}: AppProps): ReactElement {
  const [page, setPage] = useState(1);
  const selectedRow = rows.find((row) => row.charge_line_id === selectedRowId) ?? null;

  return (
    <div className="app-shell" data-testid="app-shell" data-screen-state={state}>
      <header className="app-header">
        <div className="app-header__title">
          <h1 className="app-header__h1">费用执行举证</h1>
          <p className="app-header__desc">把一批出院费用明细装成带执行引用链的费用事实单，人工确认后写回院内医保任务系统。</p>
        </div>
        <div className="app-header__actions">
          <label className="field">
            <span className="field__label">当前批次</span>
            <select className="select" defaultValue="" aria-label="当前批次">
              <option value="">（未选择批次）</option>
              {batches
                .filter((batch) => !batch.placeholder)
                .map((batch) => (
                  <option key={batch.batch_no} value={batch.batch_no}>
                    {batch.batch_no}
                  </option>
                ))}
            </select>
          </label>
          <button type="button" className="btn btn--primary" onClick={onPrimaryAction} disabled={state === 'loading'}>
            <PlayCircle className="ui-icon" aria-hidden="true" />
            装配本批次
          </button>
        </div>
      </header>

      <div className="app-body">
        <BatchSidebar batches={batches} activeBatchNo={selectedRow?.charge_line_id ?? null} />

        <main className="app-main" data-testid="app-main">
          {state === 'loading' ? (
            <LoadingSkeleton label="正在装配本批次：读投递目录、匹配执行事实……" />
          ) : null}

          {state === 'empty' ? (
            <EmptyState
              title="这个批次还没有装配出费用事实单"
              description="把结算清单放进 settlement-inbox/<批次号>/ 目录，或点右上角「装配本批次」从 HIS 拉取未结批次。"
              actionLabel="装配本批次"
              onAction={onPrimaryAction}
            />
          ) : null}

          {state === 'error' ? (
            <ErrorState
              title="装配没跑通：接口凭据已失效"
              description="HIS 返回 401，凭据被拒。去「设置」更新 HIS 令牌后重试；本批次已装配的行不会丢。"
              code="E_HTTP_401"
              retryLabel="重新装配"
              onRetry={onPrimaryAction}
            />
          ) : null}

          {state === 'skeleton' || state === 'ready' ? (
            <FactTable
              rows={rows}
              placeholderRows={state === 'skeleton' ? SKELETON_ROW_COUNT : 0}
              page={page}
              onPageChange={setPage}
              selectedRowId={selectedRowId}
              onSelectRow={onSelectRow}
              onOpenSource={(row) => onOpenSource?.(row.source_row_ref)}
            />
          ) : null}
        </main>

        <EvidencePanel selectedRow={selectedRow} links={links} onOpenSource={onOpenSource} />
      </div>

      <footer className="app-statusbar" data-testid="app-statusbar">
        <span className="statusbar__item">
          当前批次 <strong>—</strong>
        </span>
        <span className="statusbar__item">
          装配时间 <strong>—</strong>
        </span>
        <span className="statusbar__item">
          耗时 <strong>—</strong>
        </span>
        <span className="statusbar__item">
          费用行 <strong>—</strong>
        </span>
      </footer>
    </div>
  );
}
