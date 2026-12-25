/**
 * PII 白名单过滤与扫描（任务 39）：
 * 入模前只放项目名 / 执行记录名 / 科室名 / 编码 / 日期，患者可识别字段一律剔除；
 * 序列化后再做 PII 模式扫描（姓名 / 身份证 / 手机号 / 住院号 / 病案号 / 门诊号），
 * 命中即拒发并返回明确错误码，命中片段遮蔽后留痕。
 */
import type { ChargeLine, ExecutionRecord } from '../core/types';

export type PiiType = 'ID_CARD' | 'PHONE' | 'PATIENT_NAME' | 'VISIT_NO' | 'MEDICAL_RECORD_NO' | 'OUTPATIENT_NO';

export interface PiiHit {
  type: PiiType;
  /** 命中片段（已遮蔽） */
  masked: string;
  index: number;
}

const PATTERNS: Array<{ type: PiiType; regex: RegExp; label: string }> = [
  { type: 'ID_CARD', regex: /(?<!\d)\d{17}[\dXx](?!\d)/g, label: '身份证号' },
  { type: 'PHONE', regex: /(?<!\d)1[3-9]\d{9}(?!\d)/g, label: '手机号' },
  { type: 'PATIENT_NAME', regex: /(?:患者姓名|病人姓名|姓名)\s*[:：]\s*([\u4e00-\u9fa5]{2,4})/g, label: '患者姓名' },
  { type: 'VISIT_NO', regex: /(?:住院号|就诊号)\s*[:：]?\s*([A-Za-z0-9-]{4,})/g, label: '住院号 / 就诊号' },
  { type: 'MEDICAL_RECORD_NO', regex: /(?:病案号)\s*[:：]?\s*([A-Za-z0-9-]{4,})/g, label: '病案号' },
  { type: 'OUTPATIENT_NO', regex: /(?:门诊号)\s*[:：]?\s*([A-Za-z0-9-]{4,})/g, label: '门诊号' },
];

/** 遮蔽：保留首尾字符，中间用 * 替代 */
export function maskFragment(text: string): string {
  const value = text.trim();
  if (value.length <= 2) return '*'.repeat(value.length);
  if (value.length <= 6) return `${value[0]}${'*'.repeat(value.length - 2)}${value[value.length - 1]}`;
  return `${value.slice(0, 2)}${'*'.repeat(Math.max(2, value.length - 4))}${value.slice(-2)}`;
}

/** 扫描自由文本中的 PII */
export function scanPII(text: string): PiiHit[] {
  const hits: PiiHit[] = [];
  for (const pattern of PATTERNS) {
    pattern.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.regex.exec(text)) !== null) {
      const raw = match[1] ?? match[0];
      hits.push({ type: pattern.type, masked: maskFragment(raw), index: match.index });
    }
  }
  return hits;
}

export function isPiiFree(text: string): boolean {
  return scanPII(text).length === 0;
}

/** 允许进入模型的字段白名单 */
export const MODEL_WHITELIST_FIELDS = [
  'item_name',
  'item_code',
  'dept_name',
  'charge_date',
  'exec_name',
  'exec_code',
  'exec_date',
  'exec_type',
] as const;

export interface WhitelistedCharge {
  item_name: string;
  item_code: string;
  dept_name: string;
  charge_date: string;
}

export interface WhitelistedCandidate {
  execution_uid: string;
  exec_name: string;
  exec_code: string;
  exec_date: string;
  exec_type: string;
  dept_name: string;
}

/** 费用行按白名单投影（丢弃 visit_no / settlement_uid / kc22_uid / amount 及一切患者标识） */
export function whitelistCharge(charge: ChargeLine): WhitelistedCharge {
  return {
    item_name: charge.item_name,
    item_code: charge.item_code,
    dept_name: charge.dept_name,
    charge_date: charge.charge_date,
  };
}

/** 候选执行按白名单投影（只留执行名 / 编码 / 日期 / 类型 / 科室名） */
export function whitelistCandidate(execution: ExecutionRecord, deptName = ''): WhitelistedCandidate {
  return {
    execution_uid: execution.execution_uid,
    exec_name: execution.exec_name,
    exec_code: execution.exec_code,
    exec_date: execution.exec_date,
    exec_type: execution.exec_type,
    dept_name: deptName,
  };
}

/** 强制白名单过滤：任何不在白名单的字段都剔除（即便调用方传了整条对象） */
export function enforceWhitelist<T extends Record<string, unknown>>(payload: T): Partial<T> {
  const allowed = new Set<string>(MODEL_WHITELIST_FIELDS as readonly string[]);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(payload)) {
    if (allowed.has(key)) out[key] = payload[key];
  }
  return out as Partial<T>;
}
