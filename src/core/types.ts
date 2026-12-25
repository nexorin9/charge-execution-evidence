/**
 * 内部结构契约：三种取数形态（医保平台 / HIS 接口、HIS Oracle 只读视图、目录投递）
 * 必须产出同一份内部结构，字段名与类型以 spec.md §2 为准。
 */

/** 费用行类别（对应 spec.md §2 的 category 枚举） */
export type ChargeCategory = '手术类' | '检查检验类' | '药品医嘱类' | '按日计费类';

/** 执行事实类型 */
export type ExecType = 'surgery' | 'exam' | 'lab' | 'order' | 'nursing' | 'bed';

/**
 * 绑定状态（spec.md §6 + 任务 28 状态机）。
 * 「已确认」与「已写回」只由人工确认触发；模型输出最多推进到「待人工确认」。
 * 旁支：写回失败（可重试）/ 已拒判 / 已撤回。
 */
export type BindState =
  | '未装配'
  | '已装配'
  | '待人工确认'
  | '已确认'
  | '已写回'
  | '写回失败'
  | '已拒判'
  | '已撤回';

/** 费用行 */
export interface ChargeLine {
  /** 批次内唯一 */
  charge_line_id: string;
  batch_no: string;
  visit_no: string;
  settlement_uid: string;
  kc22_uid: string;
  item_code: string;
  item_name: string;
  amount: number;
  quantity: number;
  unit: string;
  /** 费用发生日期 YYYY-MM-DD */
  charge_date: string;
  dept_code: string;
  dept_name: string;
  category: ChargeCategory;
  is_daily_billed: boolean;
  /** 原始行号 + 原始文件名，形如 `settlement_batch_001.xlsx#医疗费用明细#4` */
  source_row_ref: string;
}

/** 执行事实 */
export interface ExecutionRecord {
  /** `清单流水号｜手术及操作序号` 或 `visit｜exec｜序号` */
  execution_uid: string;
  visit_no: string;
  exec_type: ExecType;
  exec_name: string;
  exec_code: string;
  /** 执行日期 YYYY-MM-DD */
  exec_date: string;
  /** 麻醉开始 / 结束时间 YYYY-MM-DD HH:mm */
  anesthesia_start: string;
  anesthesia_end: string;
  dept_code: string;
  operator_name: string;
  operator_code: string;
  anesthesiologist_name: string;
  nurse_name: string;
  /** 报告引用（检查检验 / 手术记录） */
  report_ref: string;
  source_row_ref: string;
}

/** 住院事实 */
export interface VisitFact {
  visit_no: string;
  admit_date: string;
  discharge_date: string;
  /** 实际住院天数（分母，见 R3） */
  actual_inpatient_days: number;
  dept_code: string;
  /** 可选溯源字段：住院登记所在原始行号锚点 */
  source_row_ref?: string;
}

/** 引用链的一环：费用行 → 执行事实 → 报告 / 住院事实 */
export interface EvidenceRef {
  kind: '费用行' | '执行事实' | '报告' | '住院事实';
  ref: string;
  /** 可点回源文件的行号锚点 */
  source_row_ref: string;
  /** 人读标签（执行时间 / 执行科室 / 责任主体 …） */
  label: string;
}

/** 拒判原因码（任务 26） */
export type RejectReason =
  | 'MISSING_VISIT_FACT'
  | 'DATE_OUT_OF_STAY'
  | 'NO_CANDIDATE'
  | 'DEPT_MISMATCH'
  | 'SEMANTIC_MISMATCH'
  | 'AMBIGUOUS_TIE'
  | 'LOW_CONFIDENCE'
  | 'DAILY_EXCEEDS_DAYS'
  | 'DAILY_ZERO_DAYS'
  | 'MODEL_NEEDS_REVIEW';

/** 产出：费用事实单 */
export interface ChargeFact {
  charge_line: ChargeLine;
  /** 绑定的执行事实；按日计费为 `visit:<visit_no>` 住院期间聚合事实 */
  execution_uid: string | null;
  evidence_refs: EvidenceRef[];
  is_derived: boolean;
  bind_state: BindState;
  /** 0–1；低于 0.75 一律拒判 */
  confidence: number;
  /** `rule:<rule_id>` 或 `model` */
  matched_by: string;
  /** 依据：文件 + 文号 + 条款（+ 原文摘录） */
  basis_clause: string;
  missing_records: string[];
  /** 拒判原因码 */
  reject_reason?: RejectReason;
  confirm_by?: string;
  confirm_at?: string;
  writeback_receipt_no?: string;
  lexicon_version?: string;
  template_version?: string;
}

/** 写回体（spec.md §2） */
export interface ChargeFactBinding {
  batch_no: string;
  charge_line_id: string;
  execution_uid: string;
  evidence_refs: string[];
  basis_clause: string;
  confirmed_by: string;
  confirmed_at: string;
}

/** 结构化错误（IPC / 适配器 / CLI 共用，文案必须带下一步动作） */
export interface StructuredError {
  code: string;
  message: string;
  action: string;
  retryable?: boolean;
  detail?: string[];
}
