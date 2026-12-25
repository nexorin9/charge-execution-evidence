/**
 * 正式接口字段映射：按《医疗保障信息平台定点医药机构接口规范（基线版）》XJ-K01-2021
 * §5.3 医药机构服务 / §5.4.1 结算清单的报文字段，映射到内部结构。
 * 版本号进配置（NHSA_API_VERSION）；非当前版本字段标 unknown 而非报错。
 */

export const DEFAULT_NHSA_VERSION = 'XJ-K01-2021';

/** XJ-K01-2021 结算清单报文字段 → 内部字段 */
export const NHIS_FIELD_MAP: Record<string, string> = {
  setl_no: 'settlement_uid',
  fixmedins_setl_id: 'settlement_uid',
  kc22_uid: 'kc22_uid',
  mdtrt_id: 'visit_no',
  visit_no: 'visit_no',
  chrg_bchno: 'batch_no',
  feedetl_sn: 'charge_line_id',
  charge_line_id: 'charge_line_id',
  med_chrgitm_code: 'item_code',
  item_code: 'item_code',
  med_chrgitm_name: 'item_name',
  item_name: 'item_name',
  det_item_fee_sumamt: 'amount',
  amount: 'amount',
  cnt: 'quantity',
  quantity: 'quantity',
  pric_ut: 'unit',
  unit: 'unit',
  fee_ocr_time: 'charge_date',
  charge_date: 'charge_date',
  dept_code: 'dept_code',
  dept_name: 'dept_name',
  category: 'category',
  is_daily_billed: 'is_daily_billed',
  exec_uid: 'execution_uid',
  exec_type: 'exec_type',
  exec_name: 'exec_name',
  exec_code: 'exec_code',
  exec_date: 'exec_date',
  anst_start_time: 'anesthesia_start',
  anst_end_time: 'anesthesia_end',
  operator_name: 'operator_name',
  operator_code: 'operator_code',
  anst_name: 'anesthesiologist_name',
  nurse_name: 'nurse_name',
  report_ref: 'report_ref',
  adm_date: 'admit_date',
  dscg_date: 'discharge_date',
  adm_date_time: 'admit_date',
  dscg_date_time: 'discharge_date',
  in_days: 'actual_inpatient_days',
  actual_inpatient_days: 'actual_inpatient_days',
  source_row_ref: 'source_row_ref',
};

/** HIS HTTP 接口字段映射（本院收费 / 执行 / 就诊接口） */
export const HIS_FIELD_MAP: Record<string, string> = {
  charge_detail_id: 'charge_line_id',
  charge_line_id: 'charge_line_id',
  batch_no: 'batch_no',
  visit_no: 'visit_no',
  settlement_uid: 'settlement_uid',
  kc22_uid: 'kc22_uid',
  item_code: 'item_code',
  item_name: 'item_name',
  amount: 'amount',
  quantity: 'quantity',
  unit: 'unit',
  charge_date: 'charge_date',
  dept_code: 'dept_code',
  dept_name: 'dept_name',
  category: 'category',
  is_daily_billed: 'is_daily_billed',
  execution_uid: 'execution_uid',
  exec_type: 'exec_type',
  exec_name: 'exec_name',
  exec_code: 'exec_code',
  exec_date: 'exec_date',
  anesthesia_start: 'anesthesia_start',
  anesthesia_end: 'anesthesia_end',
  operator_name: 'operator_name',
  operator_code: 'operator_code',
  anesthesiologist_name: 'anesthesiologist_name',
  nurse_name: 'nurse_name',
  report_ref: 'report_ref',
  admit_date: 'admit_date',
  discharge_date: 'discharge_date',
  actual_inpatient_days: 'actual_inpatient_days',
  source_row_ref: 'source_row_ref',
};

/** 按映射表把外部报文对象转成内部键对象；未知字段保留在 __unknown 中 */
export function remapFields(raw: Record<string, unknown>, fieldMap: Record<string, string>): { mapped: Record<string, unknown>; unknown: string[] } {
  const mapped: Record<string, unknown> = {};
  const unknown: string[] = [];
  for (const [key, value] of Object.entries(raw)) {
    const target = fieldMap[key];
    if (target) {
      if (mapped[target] === undefined || mapped[target] === null || mapped[target] === '') mapped[target] = value;
    } else {
      unknown.push(key);
    }
  }
  if (unknown.length > 0) mapped.__unknown = unknown;
  return { mapped, unknown };
}

export interface SettlementListPayload {
  version?: string;
  code?: string;
  message?: string;
  data?: {
    chargeList?: Array<Record<string, unknown>>;
    executionList?: Array<Record<string, unknown>>;
    visitList?: Array<Record<string, unknown>>;
  };
  chargeList?: Array<Record<string, unknown>>;
  executionList?: Array<Record<string, unknown>>;
  visitList?: Array<Record<string, unknown>>;
}

/** 校验接口版本：不一致直接抛版本不匹配错误（交由 client 层转换错误码） */
export function checkVersion(payload: SettlementListPayload, expected: string): void {
  if (payload.version && payload.version !== expected) {
    const error = new Error(`接口版本不匹配：报文 ${payload.version}，当前配置 ${expected}`);
    (error as Error & { code?: string }).code = 'E_VERSION_MISMATCH';
    throw error;
  }
}
