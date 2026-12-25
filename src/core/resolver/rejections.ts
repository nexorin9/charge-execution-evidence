/**
 * 拒判边界与「缺哪份记录」清单生成（任务 26）。
 *
 * 拒判不是一句「没找到」：每条拒判带可机读原因码 + 字段级补录清单（字段名 / 来源系统 / 原始行号），
 * 让临床科室照单补录。
 */
import type { ChargeFact, RejectReason } from '../types';

export interface MissingItem {
  field: string;
  system: string;
  source_row_ref: string;
  hint: string;
}

export const REJECT_REASON_META: Record<
  RejectReason,
  { label: string; group: string; missingFields: Array<{ field: string; system: string; hint: string }> }
> = {
  MISSING_VISIT_FACT: {
    label: '缺住院登记事实',
    group: '住院事实',
    missingFields: [{ field: 'visit_no / admit_date / discharge_date / actual_inpatient_days', system: 'HIS 住院登记视图', hint: '补录住院登记与出院日期' }],
  },
  DATE_OUT_OF_STAY: {
    label: '费用日期越出住院期间',
    group: '硬闸门 R1',
    missingFields: [{ field: 'charge_date', system: 'HIS 收费明细', hint: '核对收费日期，或修正住院起止日期' }],
  },
  NO_CANDIDATE: {
    label: '无对应执行记录',
    group: '执行事实',
    missingFields: [{ field: 'execution_uid / exec_name / exec_date', system: '医技 / 手术执行记录', hint: '补录执行记录（手术及操作 / 检查检验 / 医嘱执行）' }],
  },
  DEPT_MISMATCH: {
    label: '执行科室不一致',
    group: '硬闸门 R2',
    missingFields: [{ field: 'dept_code', system: '执行记录 / 收费明细', hint: '核对执行科室代码与费用行执行科室' }],
  },
  SEMANTIC_MISMATCH: {
    label: '候选项目内涵不一致',
    group: '串换 / 内涵',
    missingFields: [{ field: 'item_code / exec_code', system: '收费目录 / 执行记录', hint: '核对收费项目与执行记录是否为同一服务' }],
  },
  AMBIGUOUS_TIE: {
    label: '多候选同分，需人工指定',
    group: '歧义',
    missingFields: [{ field: 'execution_uid', system: '执行记录', hint: '从并列候选中指定唯一执行（不替人挑一个）' }],
  },
  LOW_CONFIDENCE: {
    label: '置信度低于 0.75',
    group: '拒判边界',
    missingFields: [{ field: 'exec_code / exec_date', system: '执行记录', hint: '补充执行编码或执行时间以收敛候选' }],
  },
  DAILY_EXCEEDS_DAYS: {
    label: '按日计费数量超出实际住院天数',
    group: 'R3',
    missingFields: [{ field: 'quantity / actual_inpatient_days', system: '收费明细 / 住院登记', hint: '核对按日计费天数与出院日期' }],
  },
  DAILY_ZERO_DAYS: {
    label: '实际住院天数为 0 却产生按日计费',
    group: 'R3',
    missingFields: [{ field: 'actual_inpatient_days', system: '住院登记', hint: '补录实际住院天数或核销按日计费' }],
  },
  MODEL_NEEDS_REVIEW: {
    label: '模型不可达，需人工确认候选',
    group: '模型降级',
    missingFields: [{ field: 'execution_uid', system: '执行记录', hint: '由人工从候选中确认绑定（模型未参与裁定）' }],
  },
};

/** 生成字段级缺录清单 */
export function buildMissingItems(fact: ChargeFact): MissingItem[] {
  const reason = fact.reject_reason ?? 'NO_CANDIDATE';
  const meta = REJECT_REASON_META[reason];
  const ref = fact.charge_line.source_row_ref;
  return meta.missingFields.map((item) => ({
    field: item.field,
    system: item.system,
    source_row_ref: ref,
    hint: item.hint,
  }));
}

/** 按原因分组统计 */
export function rejectionStats(facts: ChargeFact[]): Record<string, number> {
  const stats: Record<string, number> = {};
  for (const fact of facts) {
    if (fact.bind_state !== '已拒判') continue;
    const key = fact.reject_reason ?? 'NO_CANDIDATE';
    stats[key] = (stats[key] ?? 0) + 1;
  }
  return stats;
}

/** 并列候选的人读文案（列出全部同分候选，不替人挑） */
export function describeTie(
  candidates: Array<{ execution_uid: string; exec_name: string; exec_date: string; dept_code: string }>,
): string {
  const list = candidates
    .map((c) => `${c.execution_uid}（${c.exec_name} / ${c.exec_date} / 科室 ${c.dept_code}）`)
    .join('；');
  return `候选并列，需人工指定：${list}`;
}
