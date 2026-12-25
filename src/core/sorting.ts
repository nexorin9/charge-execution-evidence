/**
 * 统一排序口径（任务 25）：
 *   时间 → 科室 → 金额，空值排末位（不参与「最近一次」判定）；
 *   同分并列按 source_row_ref 兜底，保证两次排序逐行一致；
 *   时间统一到院内本地时区（+08:00），秒级精度比较。
 */
import type { ChargeFact, ExecutionRecord } from './types';

export interface SortSpec {
  time?: string;
  dept?: string;
  amount?: number;
  source_row_ref?: string;
}

const LOCAL_OFFSET = '+08:00';

/** 把日期 / 日期时间 / 带时区时间统一成院内本地时区的秒级时间戳；空值/非法返回 null */
export function normalizeTimestamp(value: string | undefined | null): number | null {
  if (!value) return null;
  const text = value.trim();
  if (!text) return null;
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text);
  let iso: string;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    iso = `${text}T00:00:00${LOCAL_OFFSET}`;
  } else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(text)) {
    const [date, time] = text.replace(' ', 'T').split('T');
    const withSeconds = time.length === 5 ? `${time}:00` : time;
    iso = `${date}T${withSeconds}${LOCAL_OFFSET}`;
  } else {
    iso = hasZone ? text : `${text}${LOCAL_OFFSET}`;
  }
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return Math.floor(ms / 1000) * 1000;
}

function compareNullableText(a: string | undefined, b: string | undefined): number {
  const av = a?.trim() ?? '';
  const bv = b?.trim() ?? '';
  if (!av && !bv) return 0;
  if (!av) return 1;
  if (!bv) return -1;
  return av < bv ? -1 : av > bv ? 1 : 0;
}

function compareNullableNumber(a: number | undefined, b: number | undefined): number {
  if (a === undefined || a === null || Number.isNaN(a)) {
    if (b === undefined || b === null || Number.isNaN(b)) return 0;
    return 1;
  }
  if (b === undefined || b === null || Number.isNaN(b)) return -1;
  return a - b;
}

/** 统一排序比较器：时间 → 科室 → 金额 → source_row_ref（兜底稳定） */
export function compareSortSpec(a: SortSpec, b: SortSpec): number {
  const at = normalizeTimestamp(a.time);
  const bt = normalizeTimestamp(b.time);
  if (at !== bt) {
    if (at === null) return 1;
    if (bt === null) return -1;
    return at - bt;
  }
  const deptCmp = compareNullableText(a.dept, b.dept);
  if (deptCmp !== 0) return deptCmp;
  const amountCmp = compareNullableNumber(a.amount, b.amount);
  if (amountCmp !== 0) return amountCmp;
  return compareNullableText(a.source_row_ref, b.source_row_ref);
}

export function factSortSpec(fact: ChargeFact): SortSpec {
  return {
    time: fact.charge_line.charge_date,
    dept: fact.charge_line.dept_code,
    amount: fact.charge_line.amount,
    source_row_ref: fact.charge_line.source_row_ref,
  };
}

export function executionSortSpec(exec: ExecutionRecord): SortSpec {
  return {
    time: exec.exec_date,
    dept: exec.dept_code,
    amount: undefined,
    source_row_ref: exec.source_row_ref,
  };
}

/** 费用事实单统一排序（返回新数组，不改入参） */
export function sortFacts(facts: ChargeFact[]): ChargeFact[] {
  return [...facts].sort((a, b) => compareSortSpec(factSortSpec(a), factSortSpec(b)));
}

/** 执行事实统一排序 */
export function sortExecutions(executions: ExecutionRecord[]): ExecutionRecord[] {
  return [...executions].sort((a, b) => compareSortSpec(executionSortSpec(a), executionSortSpec(b)));
}

/** 候选内取「最近一次」：空值不参与；同分按 source_row_ref 兜底取第一条 */
export function latestExecution(executions: ExecutionRecord[]): ExecutionRecord | null {
  const valid = executions.filter((exec) => normalizeTimestamp(exec.exec_date) !== null);
  if (valid.length === 0) return null;
  return sortExecutions(valid)[valid.length - 1] ?? null;
}
