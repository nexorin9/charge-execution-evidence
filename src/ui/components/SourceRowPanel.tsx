/**
 * 原始行号回读面板（任务 49）：点 source_row_ref 后展示源文件名、工作表、
 * 行号与该行逐列字段值；读不到时给出可执行的下一步，不静默空白。
 */
import { FileSpreadsheet, X } from 'lucide-react';
import type { ReactElement } from 'react';

import type { SourceViewState } from '../controller';

export interface SourceRowPanelProps {
  sourceView: SourceViewState | null;
  onClose: () => void;
}

export function SourceRowPanel({ sourceView, onClose }: SourceRowPanelProps): ReactElement | null {
  if (!sourceView) return null;
  const { row } = sourceView;
  return (
    <div className="modal-backdrop modal-backdrop--drawer" data-testid="source-panel-backdrop">
      <aside className="source-panel" role="dialog" aria-modal="true" aria-label="原始行号回读" data-testid="source-panel" data-available={row?.available ? 'true' : 'false'}>
        <header className="source-panel__head">
          <h2 className="source-panel__title">
            <FileSpreadsheet className="ui-icon" aria-hidden="true" />
            原始行号回读
          </h2>
          <button type="button" className="modal__close" onClick={onClose} aria-label="关闭回读面板" title="关闭回读面板">
            <X className="ui-icon" aria-hidden="true" />
          </button>
        </header>

        <p className="source-panel__ref" data-testid="source-panel-ref">
          {sourceView.ref}
        </p>

        {sourceView.loading ? (
          <p className="source-panel__status" role="status">
            正在读取源文件并定位到原始行……
          </p>
        ) : null}

        {sourceView.error ? (
          <div className="source-panel__error" role="alert">
            <p className="source-panel__error-title">读不到这一行的源文件</p>
            <p className="source-panel__error-desc">{sourceView.error}</p>
            <p className="source-panel__hint">确认 tests/samples/ 或 settlement-inbox/ 下仍有该批次文件后重试。</p>
          </div>
        ) : null}

        {row && !row.available ? (
          <div className="source-panel__error" role="alert">
            <p className="source-panel__error-title">源文件不在这台机器的工作目录里</p>
            <p className="source-panel__error-desc">{row.note ?? '找不到对应文件或工作表'}</p>
            <p className="source-panel__hint">把原批次文件放回 settlement-inbox/&lt;批次号&gt;/ 后重新打开本行。</p>
          </div>
        ) : null}

        {row && row.available ? (
          <>
            <dl className="source-panel__meta" data-testid="source-panel-meta">
              <div>
                <dt>源文件</dt>
                <dd>{row.file_name}</dd>
              </div>
              <div>
                <dt>工作表</dt>
                <dd>{row.sheet_name}</dd>
              </div>
              <div>
                <dt>行号</dt>
                <dd data-testid="source-panel-row-number">第 {row.row_number} 行</dd>
              </div>
            </dl>
            <div className="source-panel__table-wrap">
              <table className="source-table" aria-label="源行字段值">
                <thead>
                  <tr>
                    <th scope="col">列</th>
                    <th scope="col">字段值</th>
                  </tr>
                </thead>
                <tbody>
                  {row.headers.map((header, index) => (
                    <tr key={`${header}-${index}`}>
                      <th scope="row">{header}</th>
                      <td>{row.values[index] ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </aside>
    </div>
  );
}
