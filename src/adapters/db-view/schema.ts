/**
 * HIS Oracle 只读视图契约（任务 10）：三张视图的字段清单与别名映射。
 * 字段缺失 / 改名报 E_COLUMN_RENAMED 并给期望列名，绝不猜列名、不静默补空。
 */
import { AdapterError } from '../errors';

export interface ViewSpec {
  name: string;
  /** 视图列名 → 内部字段名 */
  columns: Record<string, string>;
  /** 必须存在的列（缺失即字段改名 / 视图不匹配） */
  required: string[];
}

export const VIEW_SPECS: Record<'charges' | 'executions' | 'visits', ViewSpec> = {
  charges: {
    name: 'v_mip_charge_detail',
    columns: {
      DETAIL_ID: 'charge_line_id',
      BATCH_NO: 'batch_no',
      VISIT_NO: 'visit_no',
      SETTLE_NO: 'settlement_uid',
      KC22_UID: 'kc22_uid',
      ITEM_CODE: 'item_code',
      ITEM_NAME: 'item_name',
      AMOUNT: 'amount',
      QTY: 'quantity',
      UNIT: 'unit',
      CHARGE_DATE: 'charge_date',
      DEPT_CODE: 'dept_code',
      DEPT_NAME: 'dept_name',
      CATEGORY: 'category',
      IS_DAILY: 'is_daily_billed',
      SRC_ROW: 'source_row_ref',
    },
    required: ['DETAIL_ID', 'BATCH_NO', 'VISIT_NO', 'ITEM_NAME', 'AMOUNT', 'CHARGE_DATE', 'DEPT_CODE'],
  },
  executions: {
    name: 'v_mip_execution_record',
    columns: {
      EXEC_UID: 'execution_uid',
      VISIT_NO: 'visit_no',
      EXEC_TYPE: 'exec_type',
      EXEC_NAME: 'exec_name',
      EXEC_CODE: 'exec_code',
      EXEC_DATE: 'exec_date',
      ANST_START_TIME: 'anesthesia_start',
      ANST_END_TIME: 'anesthesia_end',
      DEPT_CODE: 'dept_code',
      OPERATOR_NAME: 'operator_name',
      OPERATOR_CODE: 'operator_code',
      ANST_NAME: 'anesthesiologist_name',
      NURSE_NAME: 'nurse_name',
      REPORT_REF: 'report_ref',
      SRC_ROW: 'source_row_ref',
    },
    required: ['EXEC_UID', 'VISIT_NO', 'EXEC_NAME', 'EXEC_DATE', 'DEPT_CODE'],
  },
  visits: {
    name: 'v_mip_visit',
    columns: {
      VISIT_NO: 'visit_no',
      ADMIT_DATE: 'admit_date',
      DISCHARGE_DATE: 'discharge_date',
      IN_DAYS: 'actual_inpatient_days',
      DEPT_CODE: 'dept_code',
      SRC_ROW: 'source_row_ref',
    },
    required: ['VISIT_NO', 'ADMIT_DATE', 'DISCHARGE_DATE', 'IN_DAYS'],
  },
};

/** 校验返回列是否覆盖必需列；缺列即 E_COLUMN_RENAMED（把缺失列名列出来，不猜） */
export function assertViewColumns(role: keyof typeof VIEW_SPECS, actualColumns: string[]): void {
  const spec = VIEW_SPECS[role];
  const present = new Set(actualColumns.map((column) => column.toUpperCase()));
  const missing = spec.required.filter((column) => !present.has(column.toUpperCase()));
  if (missing.length > 0) {
    throw new AdapterError('E_COLUMN_RENAMED', [
      `视图 ${spec.name} 缺少列：${missing.join(', ')}`,
      `期望列：${spec.required.join(', ')}`,
    ]);
  }
}

/** 视图行 → 内部字段键对象（只映射已知列） */
export function remapViewRow(role: keyof typeof VIEW_SPECS, raw: Record<string, unknown>): Record<string, unknown> {
  const spec = VIEW_SPECS[role];
  const out: Record<string, unknown> = {};
  for (const [column, field] of Object.entries(spec.columns)) {
    if (raw[column] !== undefined) out[field] = raw[column];
    else if (raw[column.toLowerCase()] !== undefined) out[field] = raw[column.toLowerCase()];
  }
  normalizeDates(out);
  return out;
}

function normalizeDates(out: Record<string, unknown>): void {
  for (const field of ['charge_date', 'exec_date', 'admit_date', 'discharge_date']) {
    const value = out[field];
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
      out[field] = value.slice(0, 10);
    }
  }
}
