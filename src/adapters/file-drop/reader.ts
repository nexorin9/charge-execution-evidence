/**
 * 取数形态 C：目录投递（settlement-inbox/<batch_no>/ 下的 xlsx / CSV）。
 *
 * 现场真实形态：多表头、合并单元格、GB18030 生僻字、缺列、脏行。
 * 处理口径：缺列 → 报字段缺失错误码（不猜列名）；脏行 → 行级跳过并计数，
 * 失败行不得静默丢弃（随导出件一起交出）。
 */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import XLSX from 'xlsx';
import type {
  ChargeCategory,
  ChargeLine,
  ExecutionRecord,
  ExecType,
  VisitFact,
} from '../../core/types';

import {
  COLUMN_ALIASES as REGISTRY_ALIASES,
  REQUIRED_FIELDS as REGISTRY_REQUIRED,
  normalizeHeaderCell as registryNormalizeHeaderCell,
  type SheetRole,
} from '../field-registry';

/** 内部字段 → 现场列名别名（统一从字段映射注册表取，不在此处重复维护） */
export const COLUMN_ALIASES = REGISTRY_ALIASES;

/** 三个角色各自必填的字段（统一从注册表取） */
export const REQUIRED_FIELDS = REGISTRY_REQUIRED;

export type { SheetRole };

/** 读出的一张表（表头识别后） */
export interface SheetTable {
  sheetName: string;
  /** 表头所在行号（1 起） */
  headerRowNumber: number;
  /** 内部字段 → 列下标 */
  columns: Record<string, number>;
  /** 数据行（rowNumber 为源文件中的实际行号，1 起） */
  rows: Array<{ rowNumber: number; values: string[] }>;
  /** 识别出的角色 */
  role: SheetRole;
  /** 缺失的必填列 */
  missingRequired: string[];
}

/** 被跳过的行（脏行 / 缺必填字段），不得静默丢弃 */
export interface RejectedRow {
  sheet: string;
  rowNumber: number;
  reason: string;
  raw: string;
  source_row_ref: string;
}

/** 一次读取的完整结果 */
export interface FileDropReadResult {
  chargeLines: ChargeLine[];
  executions: ExecutionRecord[];
  visits: VisitFact[];
  rejected: RejectedRow[];
  tables: SheetTable[];
  /** CSV 的实际编码（xlsx 为 'utf-8(内嵌)'） */
  encoding: string;
}

/** 取数错误码（与任务 36 的错误码矩阵对齐） */
export const READ_ERROR = {
  HEADER_NOT_FOUND: 'E_HEADER_NOT_FOUND',
  MISSING_COLUMN: 'E_MISSING_COLUMN',
  FILE_NOT_FOUND: 'E_FILE_NOT_FOUND',
  EMPTY_FILE: 'E_EMPTY_FILE',
} as const;

export class FileDropReadError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly detail: string[] = [],
  ) {
    super(message);
    this.name = 'FileDropReadError';
  }
}

/* ------------------------------------------------------------------ *
 * 表头识别与列归一
 * ------------------------------------------------------------------ */

/** 把一行表头单元格文本归一成内部字段名 */
export function normalizeHeaderCell(cell: string): string | undefined {
  return registryNormalizeHeaderCell(cell);
}

/** 识别表头行：第一个能对上 ≥3 个别名的行；再退回第一个含费用行标识的行 */
export function detectHeaderRow(rows: string[][]): number {
  let best = -1;
  let bestScore = 0;
  rows.forEach((row, index) => {
    const score = row.filter((cell) => normalizeHeaderCell(cell) !== undefined).length;
    if (score > bestScore) {
      bestScore = score;
      best = index;
    }
  });
  if (best < 0 || bestScore < 3) {
    throw new FileDropReadError(
      READ_ERROR.HEADER_NOT_FOUND,
      '未能识别表头行：表头需至少包含 3 个已知列名',
    );
  }
  return best;
}

/** 合并单元格向下填充（xlsx 的 !merges 区域） */
export function applyMergedFill(
  rows: string[][],
  merges: Array<{ s: { r: number; c: number }; e: { r: number; c: number } }>,
): string[][] {
  const filled = rows.map((row) => row.map((cell) => String(cell ?? '')));
  for (const merge of merges) {
    const anchor = filled[merge.s.r]?.[merge.s.c] ?? '';
    if (!anchor) continue;
    for (let r = merge.s.r; r <= merge.e.r; r += 1) {
      for (let c = merge.s.c; c <= merge.e.c; c += 1) {
        if (!filled[r]) continue;
        if (!filled[r][c]) filled[r][c] = anchor;
      }
    }
  }
  return filled;
}

/** 由表头行构造列映射 */
export function buildColumnMap(headerRow: string[]): Record<string, number> {
  const columns: Record<string, number> = {};
  headerRow.forEach((cell, index) => {
    const field = normalizeHeaderCell(cell);
    if (field && columns[field] === undefined) {
      columns[field] = index;
    }
  });
  return columns;
}

/** 按必填字段覆盖率判定表的角色 */
export function detectSheetRole(columns: Record<string, number>): SheetRole {
  const coverage = (role: SheetRole) =>
    REQUIRED_FIELDS[role].filter((field) => columns[field] !== undefined).length /
    REQUIRED_FIELDS[role].length;
  const roles: SheetRole[] = ['charges', 'executions', 'visits'];
  let best: SheetRole = 'charges';
  let bestScore = -1;
  for (const role of roles) {
    const score = coverage(role);
    if (score > bestScore) {
      bestScore = score;
      best = role;
    }
  }
  return best;
}

/* ------------------------------------------------------------------ *
 * 值解析
 * ------------------------------------------------------------------ */

function cellText(values: string[], columns: Record<string, number>, field: string): string {
  const index = columns[field];
  if (index === undefined) return '';
  return String(values[index] ?? '').trim();
}

function toNumber(text: string): number | undefined {
  if (!text) return undefined;
  const cleaned = text.replace(/[,，¥￥\s]/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** 费用日期归一：2024/11/05、2024-11-05、20241105 → 2024-11-05 */
export function normalizeDate(text: string): string {
  const raw = String(text ?? '').trim();
  if (!raw) return '';
  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length >= 8) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  }
  const dashed = raw.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/);
  if (dashed) {
    return `${dashed[1]}-${dashed[2].padStart(2, '0')}-${dashed[3].padStart(2, '0')}`;
  }
  return raw;
}

/** 项目类别归一 */
export function normalizeCategory(text: string, itemName: string): ChargeCategory {
  const raw = String(text ?? '').trim();
  if (raw.includes('手术')) return '手术类';
  if (raw.includes('检查') || raw.includes('检验') || raw.includes('化验')) return '检查检验类';
  if (raw.includes('按日') || raw.includes('床位') || raw.includes('护理') || raw.includes('监护')) {
    return '按日计费类';
  }
  if (raw.includes('药品') || raw.includes('医嘱')) return '药品医嘱类';
  const name = String(itemName ?? '');
  if (/手术|切开|切除|置换|造影|穿刺/.test(name)) return '手术类';
  if (/检查|检验|化验|测定|超声|影像/.test(name)) return '检查检验类';
  if (/床位|护理|监护|陪护/.test(name)) return '按日计费类';
  return '药品医嘱类';
}

/** 执行类型归一 */
export function normalizeExecType(text: string, execName: string): ExecType {
  const raw = String(text ?? '').trim().toLowerCase();
  if (raw === 'surgery' || raw.includes('手术')) return 'surgery';
  if (raw === 'exam' || raw.includes('检查')) return 'exam';
  if (raw === 'lab' || raw.includes('检验') || raw.includes('化验')) return 'lab';
  if (raw === 'order' || raw.includes('医嘱')) return 'order';
  if (raw === 'nursing' || raw.includes('护理')) return 'nursing';
  if (raw === 'bed' || raw.includes('床位')) return 'bed';
  const name = String(execName ?? '');
  if (/手术|切除/.test(name)) return 'surgery';
  if (/检验|化验/.test(name)) return 'lab';
  if (/检查|超声/.test(name)) return 'exam';
  if (/床位/.test(name)) return 'bed';
  if (/护理/.test(name)) return 'nursing';
  return 'order';
}

/* ------------------------------------------------------------------ *
 * 编码探测
 * ------------------------------------------------------------------ */

/** 编码探测：BOM → UTF-8 严格解码 → GB18030 兜底 */
export function decodeBytes(buffer: Buffer): { text: string; encoding: string } {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { text: buffer.subarray(3).toString('utf-8'), encoding: 'utf-8(BOM)' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('gb18030').decode(buffer), encoding: 'gb18030' };
  }
}

/** 解析 CSV 文本（支持引号包裹的逗号） */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let current: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      current.push(field);
      field = '';
    } else if (char === '\n') {
      current.push(field);
      rows.push(current);
      current = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field.length > 0 || current.length > 0) {
    current.push(field);
    rows.push(current);
  }
  return rows.filter((row) => row.some((cell) => String(cell).trim() !== ''));
}

/* ------------------------------------------------------------------ *
 * 主入口
 * ------------------------------------------------------------------ */

function sourceRowRef(fileName: string, sheetName: string, rowNumber: number, multiSheet: boolean): string {
  return multiSheet
    ? `${fileName}#${sheetName}#${rowNumber}`
    : `${fileName}#${rowNumber}`;
}

/** 读取一份投递文件（xlsx 或 CSV），产出三份内部结构 */
export function readDroppedFile(filePath: string, batchNo: string): FileDropReadResult {
  const fileName = basename(filePath);
  const isCsv = fileName.toLowerCase().endsWith('.csv');
  const sheetNames: string[] = [];
  let encoding = 'utf-8(内嵌)';

  const sheetRowsMap = new Map<string, string[][]>();
  if (isCsv) {
    const decoded = decodeBytes(readFileSync(filePath));
    encoding = decoded.encoding;
    sheetNames.push(fileName);
    sheetRowsMap.set(fileName, parseCsv(decoded.text));
  } else {
    const workbook = XLSX.readFile(filePath, { cellDates: false, cellNF: false, cellText: true });
    for (const name of workbook.SheetNames) {
      const worksheet = workbook.Sheets[name];
      sheetNames.push(name);
      const merges = (worksheet['!merges'] ?? []) as Array<{
        s: { r: number; c: number };
        e: { r: number; c: number };
      }>;
      const rows = XLSX.utils.sheet_to_json(worksheet, {
        header: 1,
        raw: false,
        defval: '',
        blankrows: false,
      }) as string[][];
      const filled = applyMergedFill(rows, merges);
      sheetRowsMap.set(name, filled);
    }
  }

  const tables: SheetTable[] = [];
  const rejected: RejectedRow[] = [];
  const chargeLines: ChargeLine[] = [];
  const executions: ExecutionRecord[] = [];
  const visits: VisitFact[] = [];

  for (const sheetName of sheetNames) {
    const sheetRows = sheetRowsMap.get(sheetName) ?? [];

    const headerIndex = detectHeaderRow(sheetRows);
    const columns = buildColumnMap(sheetRows[headerIndex] ?? []);
    const role = detectSheetRole(columns);
    const missingRequired = REQUIRED_FIELDS[role].filter((field) => columns[field] === undefined);

    const table: SheetTable = {
      sheetName,
      headerRowNumber: headerIndex + 1,
      columns,
      role,
      missingRequired,
      rows: sheetRows.slice(headerIndex + 1).map((values, offset) => ({
        rowNumber: headerIndex + 2 + offset,
        values,
      })),
    };
    tables.push(table);

    if (missingRequired.length > 0) {
      throw new FileDropReadError(
        READ_ERROR.MISSING_COLUMN,
        `表「${sheetName}」缺少必填列：${missingRequired.join('、')}`,
        missingRequired,
      );
    }

    for (const row of table.rows) {
      const ref = sourceRowRef(fileName, sheetName, row.rowNumber, !isCsv);
      const values = row.values;
      if (role === 'charges') {
        const charge = mapChargeLine(values, columns, batchNo, ref);
        if ('__rejected' in charge) {
          rejected.push({
            sheet: sheetName,
            rowNumber: row.rowNumber,
            reason: charge.__rejected,
            raw: values.join(' | '),
            source_row_ref: ref,
          });
          continue;
        }
        chargeLines.push(charge);
      } else if (role === 'executions') {
        const execution = mapExecution(values, columns, ref);
        if ('__rejected' in execution) {
          rejected.push({
            sheet: sheetName,
            rowNumber: row.rowNumber,
            reason: execution.__rejected,
            raw: values.join(' | '),
            source_row_ref: ref,
          });
          continue;
        }
        executions.push(execution);
      } else {
        const visit = mapVisit(values, columns, ref);
        if ('__rejected' in visit) {
          rejected.push({
            sheet: sheetName,
            rowNumber: row.rowNumber,
            reason: visit.__rejected,
            raw: values.join(' | '),
            source_row_ref: ref,
          });
          continue;
        }
        visits.push(visit);
      }
    }
  }

  return { chargeLines, executions, visits, rejected, tables, encoding };
}

/** 拒绝行的内部标记 */
type Rejected = { __rejected: string };

function mapChargeLine(
  values: string[],
  columns: Record<string, number>,
  batchNo: string,
  ref: string,
): ChargeLine | Rejected {
  const chargeLineId = cellText(values, columns, 'charge_line_id');
  if (!chargeLineId) return { __rejected: '缺少必填字段：费用行标识' };
  const visitNo = cellText(values, columns, 'visit_no');
  if (!visitNo) return { __rejected: '缺少必填字段：住院号' };
  const itemName = cellText(values, columns, 'item_name');
  if (!itemName) return { __rejected: '缺少必填字段：收费项目名称' };
  const amountText = cellText(values, columns, 'amount');
  const amount = toNumber(amountText);
  if (amount === undefined) {
    return { __rejected: `金额不是数值：「${amountText}」` };
  }
  const quantityText = cellText(values, columns, 'quantity');
  const quantity = toNumber(quantityText);
  if (quantity === undefined) {
    return { __rejected: `数量不是数值：「${quantityText}」` };
  }
  const chargeDate = normalizeDate(cellText(values, columns, 'charge_date'));
  if (!chargeDate) return { __rejected: '缺少必填字段：收费日期' };
  const deptCode = cellText(values, columns, 'dept_code');
  if (!deptCode) return { __rejected: '缺少必填字段：执行科室代码' };
  const category = normalizeCategory(cellText(values, columns, 'category'), itemName);
  const dailyFlagText = cellText(values, columns, 'is_daily_billed');
  const isDailyBilled =
    dailyFlagText === ''
      ? category === '按日计费类'
      : /1|是|true|y/i.test(dailyFlagText);

  return {
    charge_line_id: chargeLineId,
    batch_no: cellText(values, columns, 'batch_no') || batchNo,
    visit_no: visitNo,
    settlement_uid: cellText(values, columns, 'settlement_uid'),
    kc22_uid: cellText(values, columns, 'kc22_uid'),
    item_code: cellText(values, columns, 'item_code'),
    item_name: itemName,
    amount,
    quantity,
    unit: cellText(values, columns, 'unit'),
    charge_date: chargeDate,
    dept_code: deptCode,
    dept_name: cellText(values, columns, 'dept_name'),
    category,
    is_daily_billed: isDailyBilled,
    source_row_ref: ref,
  };
}

function mapExecution(
  values: string[],
  columns: Record<string, number>,
  ref: string,
): ExecutionRecord | Rejected {
  const executionUid = cellText(values, columns, 'execution_uid');
  if (!executionUid) return { __rejected: '缺少必填字段：执行记录标识' };
  const visitNo = cellText(values, columns, 'visit_no');
  if (!visitNo) return { __rejected: '缺少必填字段：住院号' };
  const execName = cellText(values, columns, 'exec_name');
  if (!execName) return { __rejected: '缺少必填字段：执行名称' };
  const execDate = normalizeDate(cellText(values, columns, 'exec_date'));
  if (!execDate) return { __rejected: '缺少必填字段：执行日期' };
  const deptCode = cellText(values, columns, 'dept_code');
  if (!deptCode) return { __rejected: '缺少必填字段：执行科室代码' };
  return {
    execution_uid: executionUid,
    visit_no: visitNo,
    exec_type: normalizeExecType(cellText(values, columns, 'exec_type'), execName),
    exec_name: execName,
    exec_code: cellText(values, columns, 'exec_code'),
    exec_date: execDate,
    anesthesia_start: cellText(values, columns, 'anesthesia_start'),
    anesthesia_end: cellText(values, columns, 'anesthesia_end'),
    dept_code: deptCode,
    operator_name: cellText(values, columns, 'operator_name'),
    operator_code: cellText(values, columns, 'operator_code'),
    anesthesiologist_name: cellText(values, columns, 'anesthesiologist_name'),
    nurse_name: cellText(values, columns, 'nurse_name'),
    report_ref: cellText(values, columns, 'report_ref'),
    source_row_ref: ref,
  };
}

function mapVisit(values: string[], columns: Record<string, number>, ref: string): VisitFact | Rejected {
  const visitNo = cellText(values, columns, 'visit_no');
  if (!visitNo) return { __rejected: '缺少必填字段：住院号' };
  const admitDate = normalizeDate(cellText(values, columns, 'admit_date'));
  if (!admitDate) return { __rejected: '缺少必填字段：入院日期' };
  const dischargeDate = normalizeDate(cellText(values, columns, 'discharge_date'));
  if (!dischargeDate) return { __rejected: '缺少必填字段：出院日期' };
  const daysText = cellText(values, columns, 'actual_inpatient_days');
  const days = toNumber(daysText);
  if (days === undefined) return { __rejected: `实际住院天数不是数值：「${daysText}」` };
  return {
    visit_no: visitNo,
    admit_date: admitDate,
    discharge_date: dischargeDate,
    actual_inpatient_days: days,
    dept_code: cellText(values, columns, 'dept_code'),
    source_row_ref: ref,
  };
}
