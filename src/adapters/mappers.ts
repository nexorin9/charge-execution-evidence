/**
 * 三形态共用的内部结构映射（字段归一后 → ChargeLine / ExecutionRecord / VisitFact）。
 * 别名解析统一走 field-registry，映射规则只写一份。
 */
import type { ChargeCategory, ChargeLine, ExecType, ExecutionRecord, VisitFact } from '../core/types';
import { normalizeRecord } from './field-registry';

const text = (value: unknown): string => (value === undefined || value === null ? '' : String(value).trim());

const numberOr = (value: unknown, fallback: number): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(String(value ?? '').replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : fallback;
};

export function normalizeDateText(value: unknown): string {
  const raw = text(value);
  const match = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(raw);
  if (!match) return raw;
  return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
}

const CATEGORIES: ChargeCategory[] = ['手术类', '检查检验类', '药品医嘱类', '按日计费类'];

export function normalizeCategoryText(raw: unknown, itemName: string): ChargeCategory {
  const value = text(raw);
  if ((CATEGORIES as string[]).includes(value)) return value as ChargeCategory;
  if (value === '手术' || value === 'surgery') return '手术类';
  if (value === '检查' || value === '检验' || value === 'exam') return '检查检验类';
  if (value === '药品' || value === '医嘱' || value === 'order') return '药品医嘱类';
  if (value === '按日' || value === '床位' || value === '护理' || value === 'daily') return '按日计费类';
  if (/床位|护理|监护/.test(itemName)) return '按日计费类';
  if (/手术|切除|置入|置换/.test(itemName)) return '手术类';
  if (/CT|超声|彩超|磁共振|化验|血常规|检验/.test(itemName)) return '检查检验类';
  return '药品医嘱类';
}

const EXEC_TYPES: ExecType[] = ['surgery', 'exam', 'lab', 'order', 'nursing', 'bed'];

export function normalizeExecTypeText(raw: unknown, execName: string): ExecType {
  const value = text(raw);
  if ((EXEC_TYPES as string[]).includes(value)) return value as ExecType;
  if (/手术|surgery/.test(value)) return 'surgery';
  if (/检查|exam|影像/.test(value)) return 'exam';
  if (/化验|lab|检验/.test(value)) return 'lab';
  if (/医嘱|order|药品/.test(value)) return 'order';
  if (/护理|nursing|床位|bed/.test(value)) return 'nursing';
  if (/监护/.test(execName)) return 'bed';
  return 'order';
}

export interface MapContext {
  batchNo: string;
  sourceRowPrefix: string;
}

export function mapChargeLine(raw: Record<string, unknown>, ctx: MapContext, rowIndex = 0): ChargeLine {
  const row = normalizeRecord(raw);
  const itemName = text(row.item_name);
  const itemCode = text(row.item_code);
  return {
    charge_line_id: text(row.charge_line_id) || text(row.chargeDetailId) || `ROW-${rowIndex + 1}`,
    batch_no: text(row.batch_no) || ctx.batchNo,
    visit_no: text(row.visit_no),
    settlement_uid: text(row.settlement_uid),
    kc22_uid: text(row.kc22_uid),
    item_code: itemCode,
    item_name: itemName,
    amount: numberOr(row.amount, 0),
    quantity: numberOr(row.quantity, 1),
    unit: text(row.unit) || '次',
    charge_date: normalizeDateText(row.charge_date),
    dept_code: text(row.dept_code),
    dept_name: text(row.dept_name),
    category: normalizeCategoryText(row.category, itemName),
    is_daily_billed: text(row.is_daily_billed) === 'true' || text(row.is_daily_billed) === '是' || text(row.is_daily_billed) === '1',
    source_row_ref: text(row.source_row_ref) || `${ctx.sourceRowPrefix}#${text(row.charge_line_id) || rowIndex + 1}`,
  };
}

export function mapExecution(raw: Record<string, unknown>, ctx: MapContext, rowIndex = 0): ExecutionRecord {
  const row = normalizeRecord(raw);
  const execName = text(row.exec_name);
  return {
    execution_uid: text(row.execution_uid) || text(row.executionUid) || `${ctx.batchNo}-EX-${rowIndex + 1}`,
    visit_no: text(row.visit_no),
    exec_type: normalizeExecTypeText(row.exec_type, execName),
    exec_name: execName,
    exec_code: text(row.exec_code),
    exec_date: normalizeDateText(row.exec_date),
    anesthesia_start: text(row.anesthesia_start),
    anesthesia_end: text(row.anesthesia_end),
    dept_code: text(row.dept_code),
    operator_name: text(row.operator_name),
    operator_code: text(row.operator_code),
    anesthesiologist_name: text(row.anesthesiologist_name),
    nurse_name: text(row.nurse_name),
    report_ref: text(row.report_ref),
    source_row_ref: text(row.source_row_ref) || `${ctx.sourceRowPrefix}#exec#${rowIndex + 1}`,
  };
}

export function mapVisit(raw: Record<string, unknown>, ctx: MapContext, rowIndex = 0): VisitFact {
  const row = normalizeRecord(raw);
  return {
    visit_no: text(row.visit_no),
    admit_date: normalizeDateText(row.admit_date),
    discharge_date: normalizeDateText(row.discharge_date),
    actual_inpatient_days: numberOr(row.actual_inpatient_days, 0),
    dept_code: text(row.dept_code),
    source_row_ref: text(row.source_row_ref) || `${ctx.sourceRowPrefix}#visit#${rowIndex + 1}`,
  };
}
