/**
 * 主表分页（核查类产品一次不渲染超过 200 行，见 uis/UI_BASELINE.md 表格规范）。
 *
 * 纯函数，不依赖 React，方便单测直接断言边界。
 */

/** 单页最大行数 */
export const PAGE_SIZE = 200;

/** 分页结果 */
export interface PageSlice<T> {
  /** 当前页码，从 1 起 */
  page: number;
  /** 总页数；空集合为 1 */
  pageCount: number;
  /** 当前页的行 */
  rows: T[];
  /** 总行数 */
  total: number;
}

/**
 * 截取指定页的行。页码越界时回落到最后一页（而不是抛错），
 * 避免批次行数变化时把用户甩到空白页。
 */
export function paginate<T>(rows: T[], page: number, size: number = PAGE_SIZE): PageSlice<T> {
  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const safePage = Math.min(Math.max(1, Math.floor(page)), pageCount);
  const start = (safePage - 1) * size;
  return {
    page: safePage,
    pageCount,
    rows: rows.slice(start, start + size),
    total,
  };
}
