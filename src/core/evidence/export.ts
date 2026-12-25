/**
 * 证据链导出（任务 29）：费用事实单 / 举证表 CSV + 逐行 source_row_ref。
 * 改写源产品 platform/core/src/utils/index.ts 的 downloadCSVReport。
 *
 * 口径：11 列固定；UTF-8 BOM 兼容 Excel；金额两位小数；日期 ISO；
 * 失败行（被跳过的脏行）必须并入导出件（失败行 + 原因列语义写入 basis_clause 列并标已拒判），
 * 导出摘要（总行数 / 已确认 / 待人工确认 / 已拒判 / 失败行 / 写回成功）与失败计数一致。
 */
import type { ChargeFact } from '../types';
import { getAttribute } from './slices';
import type { ReverifyResult } from './reverify';

export const EVIDENCE_COLUMNS = [
  'charge_line_id',
  'item_name',
  'amount',
  'execution_uid',
  'exec_time',
  'exec_dept',
  'responsible',
  'basis_clause',
  'source_row_ref',
  'reverified',
  'bind_state',
] as const;

export type EvidenceColumn = (typeof EVIDENCE_COLUMNS)[number];

export interface SkippedRowInput {
  sheet: string;
  rowNumber: number;
  reason: string;
  source_row_ref: string;
  raw?: string;
}

export interface ExportSummary {
  total_rows: number;
  assembled: number;
  pending_confirm: number;
  confirmed: number;
  written_back: number;
  rejected: number;
  failed_rows: number;
  writeback_success: number;
  total_amount: string;
}

export interface EvidenceExport {
  csv: string;
  columns: readonly string[];
  summary: ExportSummary;
  row_count: number;
}

function csvCell(value: string | number | undefined): string {
  const text = value === undefined || value === null ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** 导出摘要 */
export function summarize(
  facts: ChargeFact[],
  skipped: SkippedRowInput[] = [],
): ExportSummary {
  const count = (state: ChargeFact['bind_state']) => facts.filter((fact) => fact.bind_state === state).length;
  const totalAmount = facts.reduce((sum, fact) => sum + fact.charge_line.amount, 0);
  const rejected = count('已拒判');
  return {
    total_rows: facts.length + skipped.length,
    assembled: count('已装配'),
    pending_confirm: count('待人工确认') + count('已确认') + count('写回失败'),
    confirmed: count('已确认'),
    written_back: count('已写回'),
    rejected,
    failed_rows: skipped.length,
    writeback_success: count('已写回'),
    total_amount: (Math.round(totalAmount * 100) / 100).toFixed(2),
  };
}

/** 生成 11 列举证表 CSV */
export function exportEvidenceCsv(
  facts: ChargeFact[],
  skipped: SkippedRowInput[] = [],
  reverifyMap?: Map<string, ReverifyResult>,
): EvidenceExport {
  const rows: string[] = [EVIDENCE_COLUMNS.join(',')];

  for (const fact of facts) {
    const reverify = reverifyMap?.get(fact.charge_line.charge_line_id);
    const record: Record<EvidenceColumn, string> = {
      charge_line_id: fact.charge_line.charge_line_id,
      item_name: fact.charge_line.item_name,
      amount: fact.charge_line.amount.toFixed(2),
      execution_uid: fact.execution_uid ?? '',
      exec_time: String(getAttribute(fact, '执行时间').value),
      exec_dept: String(getAttribute(fact, '执行科室').value),
      responsible: String(getAttribute(fact, '责任主体').value),
      basis_clause: fact.basis_clause,
      source_row_ref: fact.charge_line.source_row_ref,
      reverified: reverify ? (reverify.ok ? '是' : `否（${reverify.code}）`) : '未复核',
      bind_state: fact.bind_state,
    };
    rows.push(EVIDENCE_COLUMNS.map((column) => csvCell(record[column])).join(','));
  }

  // 失败行并入导出件：保留 11 列结构，标明失败原因与原始行号
  for (const skippedRow of skipped) {
    const record: Record<EvidenceColumn, string> = {
      charge_line_id: '(跳过行)',
      item_name: `[失败行] ${skippedRow.reason}`,
      amount: '',
      execution_uid: '',
      exec_time: '',
      exec_dept: skippedRow.sheet,
      responsible: '',
      basis_clause: `失败行原因：${skippedRow.reason}`,
      source_row_ref: skippedRow.source_row_ref,
      reverified: '否（已被跳过）',
      bind_state: '已拒判',
    };
    rows.push(EVIDENCE_COLUMNS.map((column) => csvCell(record[column])).join(','));
  }

  const csv = `\ufeff${rows.join('\n')}\n`;
  return {
    csv,
    columns: EVIDENCE_COLUMNS,
    summary: summarize(facts, skipped),
    row_count: rows.length - 1,
  };
}

/** 摘要块（终端 / 报告用） */
export function formatSummary(summary: ExportSummary): string {
  return [
    `总行数 ${summary.total_rows}（事实单 ${summary.total_rows - summary.failed_rows} + 失败行 ${summary.failed_rows}）`,
    `已装配 ${summary.assembled} / 待确认 ${summary.pending_confirm} / 已确认 ${summary.confirmed} / 已写回 ${summary.written_back} / 已拒判 ${summary.rejected}`,
    `写回成功 ${summary.writeback_success} · 金额合计 ${summary.total_amount}`,
  ].join('\n');
}
