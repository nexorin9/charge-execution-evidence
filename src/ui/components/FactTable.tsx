/**
 * 中栏：费用事实单主表（task 3 骨架）。
 *
 * 主表是**全屏唯一的主角**：粘性表头、行悬停、数值右对齐 + tabular-nums、
 * 超过 200 行走分页。本任务只搭容器与视觉规格，不接业务数据。
 */
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import type { ReactElement } from 'react';

import { StatusChip } from './StatusChip';
import { PAGE_SIZE, paginate } from '../pagination';
import type { FactRowView } from '../types';

export interface FactTableProps {
  rows: FactRowView[];
  /** 灰度骨架占位行数；>0 时只画占位灰条，不出业务字段 */
  placeholderRows?: number;
  /** 当前页码，从 1 起 */
  page?: number;
  onPageChange?: (page: number) => void;
  /** 选中的费用行 */
  selectedRowId?: string | null;
  onSelectRow?: (row: FactRowView) => void;
  /** 点击原始行号锚点（打开源文件定位） */
  onOpenSource?: (row: FactRowView) => void;
}

/** 主表列定义：一处定义，表头与表体共用，避免两处对不上 */
const COLUMNS = [
  { key: 'charge_line_id', label: '费用行标识', className: 'cell-mono', bar: 'xs' },
  { key: 'item_name', label: '项目名称', className: 'cell-text', bar: 'md' },
  { key: 'quantity', label: '数量', className: 'cell-numeric', bar: 'sm' },
  { key: 'amount', label: '金额', className: 'cell-numeric', bar: 'sm' },
  { key: 'charge_date', label: '收费日期', className: 'cell-mono', bar: 'xs' },
  { key: 'dept_name', label: '执行科室', className: 'cell-text', bar: 'sm' },
  { key: 'execution_uid', label: '绑定执行', className: 'cell-mono cell-truncate', bar: 'md' },
  { key: 'bind_state', label: '状态', className: 'cell-state', bar: 'sm' },
  { key: 'basis_clause', label: '依据条款', className: 'cell-text cell-truncate', bar: 'md' },
  { key: 'source_row_ref', label: '原始行号', className: 'cell-mono', bar: 'xs' },
] as const;

function formatAmount(amount: number): string {
  return amount.toFixed(2);
}

/** 费用事实单主表 */
export function FactTable({
  rows,
  placeholderRows = 0,
  page = 1,
  onPageChange,
  selectedRowId = null,
  onSelectRow,
  onOpenSource,
}: FactTableProps): ReactElement {
  const slice = paginate(rows, page, PAGE_SIZE);
  const showPagination = rows.length > PAGE_SIZE;

  return (
    <section className="fact-table-region" data-testid="fact-table" aria-label="费用事实单主表">
      <table className="fact-table">
        <thead>
          <tr>
            {COLUMNS.map((column) => (
              <th key={column.key} scope="col" className={column.className}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {placeholderRows > 0
            ? Array.from({ length: placeholderRows }, (_, index) => (
                <tr key={`placeholder-${index}`} className="fact-row fact-row--placeholder" aria-hidden="true">
                  {COLUMNS.map((column) => (
                    <td key={column.key} className={column.className}>
                      <span className={`skeleton-line skeleton-line--${column.bar}`} />
                    </td>
                  ))}
                </tr>
              ))
            : slice.rows.map((row) => (
                <tr
                  key={row.charge_line_id}
                  className={`fact-row${row.charge_line_id === selectedRowId ? ' fact-row--selected' : ''}`}
                  aria-selected={row.charge_line_id === selectedRowId}
                  onClick={() => onSelectRow?.(row)}
                >
                  <td className="cell-mono">{row.charge_line_id}</td>
                  <td className="cell-text cell-truncate" title={row.item_name}>
                    {row.item_name}
                  </td>
                  <td className="cell-numeric">{row.quantity}</td>
                  <td className="cell-numeric">{formatAmount(row.amount)}</td>
                  <td className="cell-mono">{row.charge_date}</td>
                  <td className="cell-text">{row.dept_name}</td>
                  <td className="cell-mono cell-truncate" title={row.execution_uid ?? '未绑定执行事实'}>
                    {row.execution_uid ?? '—'}
                  </td>
                  <td className="cell-state">
                    <StatusChip state={row.bind_state} />
                  </td>
                  <td className="cell-text cell-truncate" title={row.basis_clause}>
                    {row.basis_clause}
                  </td>
                  <td className="cell-mono">
                    <button
                      type="button"
                      className="link-btn"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenSource?.(row);
                      }}
                      title={`打开源文件定位：${row.source_row_ref}`}
                    >
                      {row.source_row_ref}
                      <ExternalLink className="ui-icon ui-icon--sm" aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))}
        </tbody>
      </table>

      {showPagination ? (
        <nav className="pager" aria-label="主表分页" data-testid="fact-table-pager">
          <span className="pager__summary">
            第 {slice.page} / {slice.pageCount} 页 · 共 {slice.total} 行
          </span>
          <div className="pager__actions">
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={slice.page <= 1}
              onClick={() => onPageChange?.(slice.page - 1)}
            >
              <ChevronLeft className="ui-icon" aria-hidden="true" />
              上一页
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={slice.page >= slice.pageCount}
              onClick={() => onPageChange?.(slice.page + 1)}
            >
              下一页
              <ChevronRight className="ui-icon" aria-hidden="true" />
            </button>
          </div>
        </nav>
      ) : null}
    </section>
  );
}
