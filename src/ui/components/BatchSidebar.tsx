/**
 * 左栏：批次列表（task 3 骨架）。
 *
 * 视觉权重低于中栏主表——它是导航，不是主角。
 */
import { CloudDownload, FolderOpen } from 'lucide-react';
import type { ReactElement } from 'react';

import { StatusChip } from './StatusChip';
import type { BatchItemView } from '../types';

export interface BatchSidebarProps {
  batches: BatchItemView[];
  /** 当前选中的批次 */
  activeBatchNo?: string | null;
  onSelect?: (batchNo: string) => void;
  /** 「从 HIS 拉取」旁路入口 */
  onPull?: () => void;
}

/** 左栏批次列表 */
export function BatchSidebar({
  batches,
  activeBatchNo = null,
  onSelect,
  onPull,
}: BatchSidebarProps): ReactElement {
  return (
    <aside className="sidebar" data-testid="batch-sidebar" aria-label="批次列表">
      <div className="sidebar__head">
        <h2 className="sidebar__title">批次</h2>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onPull} title="从 HIS 拉取未结批次">
          <CloudDownload className="ui-icon" aria-hidden="true" />
          拉取
        </button>
      </div>

      <ul className="batch-list">
        {batches.map((batch, index) => (
          <li key={batch.batch_no || `placeholder-${index}`}>
            <button
              type="button"
              className={`batch-item${batch.batch_no === activeBatchNo ? ' batch-item--active' : ''}`}
              onClick={() => batch.batch_no && onSelect?.(batch.batch_no)}
              aria-current={batch.batch_no === activeBatchNo ? 'true' : undefined}
            >
              {batch.placeholder ? (
                <span className="batch-item__placeholder" aria-hidden="true">
                  <span className="skeleton-line skeleton-line--sm" />
                  <span className="skeleton-line skeleton-line--xs" />
                </span>
              ) : (
                <>
                  <span className="batch-item__no">{batch.batch_no}</span>
                  <span className="batch-item__meta">
                    <span className="batch-item__count">{batch.row_count} 行</span>
                    {batch.bind_state ? <StatusChip state={batch.bind_state} /> : null}
                  </span>
                </>
              )}
            </button>
          </li>
        ))}
      </ul>

      <div className="sidebar__foot">
        <p className="sidebar__hint">
          <FolderOpen className="ui-icon" aria-hidden="true" />
          结算清单投递目录：settlement-inbox/
        </p>
      </div>
    </aside>
  );
}
