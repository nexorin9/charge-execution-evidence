/**
 * 引用链防伪：原始行号回读复核器（任务 27）。
 *
 * 拿 ChargeFact 的 source_row_ref 与 evidence_refs 回到原始行（由调用方提供回读函数）
 * 重新读一遍，逐字段与事实单比对；字段对不上即判引用链失效。
 * 失效分类：行不存在 / 字段不匹配 / 字段缺失 / 编码无法回读。
 */
import type { ChargeFact, ChargeLine } from '../types';

export type ReverifyCode =
  | 'OK'
  | 'ROW_MISSING'
  | 'FIELD_MISMATCH'
  | 'FIELD_MISSING'
  | 'ENCODING_ERROR';

export interface ReverifyIssue {
  code: ReverifyCode;
  field: string;
  expected: string;
  actual: string;
}

export interface ReverifyResult {
  charge_line_id: string;
  source_row_ref: string;
  ok: boolean;
  code: ReverifyCode;
  checked_fields: number;
  issues: ReverifyIssue[];
}

/** 原始行回读函数：按 source_row_ref 返回行字段；行不存在返回 null */
export type RowLookup = (sourceRowRef: string) => {
  values: Record<string, string>;
  decodeError?: string;
} | null;

function normalizeText(value: string | undefined): string {
  return (value ?? '').trim();
}

function normalizeMoney(value: string | number | undefined): string {
  const num = typeof value === 'number' ? value : Number(String(value ?? '').replace(/,/g, '').trim());
  return Number.isFinite(num) ? (Math.round(num * 100) / 100).toFixed(2) : normalizeText(String(value ?? ''));
}

function normalizeDate(value: string | undefined): string {
  const text = normalizeText(value);
  const match = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(text);
  if (!match) return text;
  return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
}

/** 比对单条事实单的原始行 */
export function reverifyFact(fact: ChargeFact, lookup: RowLookup): ReverifyResult {
  const charge = fact.charge_line;
  const ref = charge.source_row_ref;
  const base = { charge_line_id: charge.charge_line_id, source_row_ref: ref };
  const row = lookup(ref);
  if (!row) {
    return { ...base, ok: false, code: 'ROW_MISSING', checked_fields: 0, issues: [{ code: 'ROW_MISSING', field: 'source_row_ref', expected: ref, actual: '行不存在' }] };
  }
  if (row.decodeError) {
    return { ...base, ok: false, code: 'ENCODING_ERROR', checked_fields: 0, issues: [{ code: 'ENCODING_ERROR', field: 'encoding', expected: 'UTF-8 / GB18030 可解码', actual: row.decodeError }] };
  }

  const checks: Array<{ field: keyof ChargeLine; expected: string; actual: string }> = [
    { field: 'charge_line_id', expected: normalizeText(charge.charge_line_id), actual: normalizeText(row.values.charge_line_id) },
    { field: 'item_name', expected: normalizeText(charge.item_name), actual: normalizeText(row.values.item_name) },
    { field: 'amount', expected: normalizeMoney(charge.amount), actual: normalizeMoney(row.values.amount) },
    { field: 'charge_date', expected: normalizeDate(charge.charge_date), actual: normalizeDate(row.values.charge_date) },
    { field: 'dept_code', expected: normalizeText(charge.dept_code), actual: normalizeText(row.values.dept_code) },
  ];

  const issues: ReverifyIssue[] = [];
  for (const check of checks) {
    const actualRaw = row.values[check.field];
    if (actualRaw === undefined || actualRaw === null || String(actualRaw).trim() === '') {
      // 期望字段本身为空不算缺失（例如 dept_code 允许空）；原始行缺列才算
      if (check.expected !== '') {
        issues.push({ code: 'FIELD_MISSING', field: String(check.field), expected: check.expected, actual: '(原始行无此字段)' });
      }
      continue;
    }
    if (check.expected !== check.actual) {
      issues.push({ code: 'FIELD_MISMATCH', field: String(check.field), expected: check.expected, actual: check.actual });
    }
  }

  if (issues.length === 0) {
    return { ...base, ok: true, code: 'OK', checked_fields: checks.length, issues: [] };
  }
  const code = issues.some((issue) => issue.code === 'FIELD_MISMATCH') ? 'FIELD_MISMATCH' : 'FIELD_MISSING';
  return { ...base, ok: false, code, checked_fields: checks.length, issues };
}

/** 批量回读复核 */
export function reverifyFacts(facts: ChargeFact[], lookup: RowLookup): ReverifyResult[] {
  return facts.map((fact) => reverifyFact(fact, lookup));
}
