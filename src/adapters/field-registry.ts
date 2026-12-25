/**
 * 字段映射注册表（任务 35）：三形态共用的字段别名映射、必填字段清单与归一入口。
 * 别名映射只在此处维护一份，三个适配器（HTTP / DB 视图 / 目录投递）都从这里取。
 */

export type SheetRole = 'charges' | 'executions' | 'visits';

/** 内部字段 → 现场列名别名（三形态共用） */
export const COLUMN_ALIASES: Record<string, string[]> = {
  charge_line_id: ['charge_line_id', '费用行标识', '费用行号', '行号', 'chargeDetailId', 'DETAIL_ID'],
  batch_no: ['batch_no', '批次号', 'batchNo'],
  visit_no: ['visit_no', '住院号', '就诊号', 'visitNo', 'VISIT_NO'],
  settlement_uid: ['settlement_uid', '清单流水号', '结算流水号', 'settlementUid', 'SETTLE_NO'],
  kc22_uid: ['kc22_uid', 'kc22唯一标识', 'kc22 唯一标识', 'kc22Uid', 'KC22_UID'],
  item_code: ['item_code', '收费项目代码', '项目代码', 'itemCode', 'ITEM_CODE'],
  item_name: ['item_name', '收费项目名称', '项目名称', 'itemName', 'ITEM_NAME'],
  amount: ['amount', '金额', '费用金额', 'AMOUNT'],
  quantity: ['quantity', '数量', '收费数量', 'QTY'],
  unit: ['unit', '计价单位', '单位', 'UNIT'],
  charge_date: ['charge_date', '收费日期', '费用发生日期', 'chargeDate', 'CHARGE_DATE'],
  dept_code: ['dept_code', '执行科室代码', '科室代码', '科室编码', 'deptCode', 'DEPT_CODE'],
  dept_name: ['dept_name', '执行科室名称', '科室名称', 'deptName', 'DEPT_NAME'],
  category: ['category', '项目类别', '费用类别', '收费项目类别', 'CATEGORY'],
  is_daily_billed: ['is_daily_billed', '是否按日计费', '按日计费', 'isDailyBilled'],
  execution_uid: ['execution_uid', '执行记录标识', '执行标识', 'executionUid', 'EXEC_UID'],
  exec_type: ['exec_type', '执行类型', 'execType', 'EXEC_TYPE'],
  exec_name: ['exec_name', '执行名称', '手术及操作名称', 'execName', 'EXEC_NAME'],
  exec_code: ['exec_code', '执行代码', '手术及操作代码', 'execCode', 'EXEC_CODE'],
  exec_date: ['exec_date', '执行日期', '手术及操作日期', 'execDate', 'EXEC_DATE'],
  anesthesia_start: ['anesthesia_start', '麻醉开始时间', '麻醉起止时间起', 'ANST_START_TIME'],
  anesthesia_end: ['anesthesia_end', '麻醉结束时间', '麻醉起止时间止', 'ANST_END_TIME'],
  operator_name: ['operator_name', '术者姓名', 'OPERATOR_NAME'],
  operator_code: ['operator_code', '术者代码', 'OPERATOR_CODE'],
  anesthesiologist_name: ['anesthesiologist_name', '麻醉医师姓名', 'ANST_NAME'],
  nurse_name: ['nurse_name', '责任护士姓名', 'NURSE_NAME'],
  report_ref: ['report_ref', '报告引用', '报告编号', 'REPORT_REF'],
  admit_date: ['admit_date', '入院日期', '入院时间', 'ADMIT_DATE'],
  discharge_date: ['discharge_date', '出院日期', '出院时间', 'DISCHARGE_DATE'],
  actual_inpatient_days: ['actual_inpatient_days', '实际住院天数', 'IN_DAYS'],
};

/** 三个角色各自必填的字段 */
export const REQUIRED_FIELDS: Record<SheetRole, string[]> = {
  charges: ['charge_line_id', 'visit_no', 'item_name', 'amount', 'charge_date', 'dept_code'],
  executions: ['execution_uid', 'visit_no', 'exec_name', 'exec_date', 'dept_code'],
  visits: ['visit_no', 'admit_date', 'discharge_date'],
};

/** 把列名归一成内部字段名（不区分首尾/内部空白） */
export function normalizeHeaderCell(cell: string): string | undefined {
  const text = String(cell ?? '').trim().replace(/[\s\u3000]/g, '');
  if (!text) return undefined;
  for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
    if (aliases.some((alias) => alias.replace(/[\s\u3000]/g, '') === text)) {
      return field;
    }
  }
  return undefined;
}

/** 按角色返回必填字段与缺失字段清单（统一入口，三形态共用） */
export function missingRequiredFields(role: SheetRole, presentFields: Iterable<string>): string[] {
  const present = new Set(presentFields);
  return REQUIRED_FIELDS[role].filter((field) => !present.has(field));
}

/** 把外部对象（DB 行 / JSON 报文）按别名归一成内部字段键的对象 */
export function normalizeRecord(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...raw };
  for (const [key, value] of Object.entries(raw)) {
    const field = normalizeHeaderCell(key);
    if (field && (out[field] === undefined || out[field] === null || out[field] === '')) {
      out[field] = value;
    }
  }
  return out;
}
