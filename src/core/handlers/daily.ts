/**
 * 按日计费类 handler（床位费 / 护理费 / 监护费）。
 *
 * 口径（spec.md §3 排除项 + §4 R3）：按日计费项目**不绑定单次执行**，
 * 绑定到住院期间聚合事实（execution_uid = visit:<visit_no>）；
 * 收费数量大于实际住院天数即超标准收费，直接拒判并给出差额。
 *
 * 依据：domain/rules/医保违规负面清单.md §3.3「按日计费项目收费数量大于实际住院天数」。
 */
import type { ChargeFact, ChargeLine, EvidenceRef, ExecType, ExecutionRecord, VisitFact } from '../types';
import { basisClauses, MISSING_VISIT_FACT } from '../rules';
import { compareDailyQuantity, dailyAggregateUid } from './daily-policy';

export const execTypes: ExecType[] = ['bed', 'nursing'];

/** 按日计费不走单次执行绑定：handler 的 buildEvidence 仅供类型契约占位（不会被 resolver 调用） */
export function buildEvidence(charge: ChargeLine, execution: ExecutionRecord): EvidenceRef[] {
  return [
    { kind: '费用行', ref: charge.charge_line_id, source_row_ref: charge.source_row_ref, label: '收费明细行' },
    {
      kind: '执行事实',
      ref: execution.execution_uid,
      source_row_ref: execution.source_row_ref,
      label: `按日计费不绑定单次执行（命中的执行记录仅供参考：${execution.exec_name}）`,
    },
  ];
}

/** 按日计费的事实单装配入口 */
export function assembleDailyChargeFact(
  charge: ChargeLine,
  visit: VisitFact | undefined,
): ChargeFact {
  const base: ChargeFact = {
    charge_line: charge,
    execution_uid: null,
    evidence_refs: [
      {
        kind: '费用行',
        ref: charge.charge_line_id,
        source_row_ref: charge.source_row_ref,
        label: '收费明细行',
      },
    ],
    is_derived: false,
    bind_state: '已拒判',
    confidence: 0,
    matched_by: 'rule:R3',
    basis_clause: basisClauses(['R1', 'R3']),
    missing_records: [],
    reject_reason: 'MISSING_VISIT_FACT',
  };

  if (!visit) {
    return {
      ...base,
      basis_clause: basisClauses(['R1']),
      missing_records: [MISSING_VISIT_FACT],
    };
  }

  // 住院期间聚合事实（派生事实）
  const aggregateRef = dailyAggregateUid(visit);
  const evidenceRefs: EvidenceRef[] = [
    ...base.evidence_refs,
    {
      kind: '住院事实',
      ref: aggregateRef,
      source_row_ref: visit.source_row_ref ?? charge.source_row_ref,
      label: `住院期间聚合事实（实际住院 ${visit.actual_inpatient_days} 天）`,
    },
  ];

  // R3：收费数量 ≤ 实际住院天数
  const comparison = compareDailyQuantity(charge, visit);
  if (comparison.exceeds) {
    return {
      ...base,
      evidence_refs: evidenceRefs,
      basis_clause: basisClauses(['R3']),
      missing_records: [
        `按日计费数量核对：收费 ${charge.quantity} ${charge.unit || '天'}，实际住院 ${visit.actual_inpatient_days} 天，超出 ${comparison.overDays} 天`,
      ],
      reject_reason: visit.actual_inpatient_days <= 0 ? 'DAILY_ZERO_DAYS' : 'DAILY_EXCEEDS_DAYS',
    };
  }

  return {
    ...base,
    execution_uid: aggregateRef,
    evidence_refs: evidenceRefs,
    is_derived: true,
    bind_state: '已装配',
    confidence: 1,
    matched_by: 'rule:R3',
    basis_clause: basisClauses(['R1', 'R3']),
    missing_records: [],
    reject_reason: undefined,
  };
}
