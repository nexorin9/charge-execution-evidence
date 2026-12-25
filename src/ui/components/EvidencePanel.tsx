/**
 * 右栏：引用链下钻面板（task 3 骨架）。
 *
 * 引用链是**三级纯文本链条 + 行号链接**（费用行 → 执行事实 → 报告），
 * 不是可拖拽画布——视觉目标卡「必须可达的约束」已锁定这一点。
 */
import { Link2, MousePointerClick } from 'lucide-react';
import type { ReactElement } from 'react';

import type { EvidenceLinkView, FactRowView } from '../types';

export interface EvidencePanelProps {
  /** 当前选中的费用行 */
  selectedRow?: FactRowView | null;
  /** 三级引用链；未选中时为空 */
  links?: EvidenceLinkView[];
  onOpenSource?: (sourceRowRef: string) => void;
}

/** 引用链下钻面板 */
export function EvidencePanel({ selectedRow = null, links = [], onOpenSource }: EvidencePanelProps): ReactElement {
  const hasSelection = Boolean(selectedRow) || links.length > 0;

  return (
    <aside className="detail-panel" data-testid="evidence-panel" aria-label="引用链下钻">
      <div className="detail-panel__head">
        <h2 className="detail-panel__title">
          <Link2 className="ui-icon" aria-hidden="true" />
          引用链
        </h2>
      </div>

      {hasSelection ? (
        <ol className="evidence-chain" data-testid="evidence-chain">
          {links.map((link) => (
            <li key={`${link.kind}-${link.ref}`} className="evidence-chain__item">
              <span className="evidence-chain__kind">{link.kind}</span>
              <span className="evidence-chain__ref">{link.ref}</span>
              <button
                type="button"
                className="link-btn link-btn--sm"
                onClick={() => onOpenSource?.(link.source_row_ref)}
                title={`打开源文件定位：${link.source_row_ref}`}
              >
                {link.source_row_ref}
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <div className="detail-panel__placeholder" data-testid="evidence-empty">
          <MousePointerClick className="state-block__icon ui-icon ui-icon--lg" aria-hidden="true" />
          <p className="detail-panel__empty-title">选中一行费用，看它的执行依据</p>
          <p className="detail-panel__empty-desc">
            右侧会展开「费用行 → 执行事实 → 报告」三级链条，每一环都带可点回的原始行号。
          </p>
        </div>
      )}
    </aside>
  );
}
