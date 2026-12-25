/**
 * 药品医嘱类 handler：绑定医嘱执行（order）/ 护理执行（nursing）事实，写执行科室与责任护士。
 */
import type { ChargeLine, EvidenceRef, ExecType, ExecutionRecord } from '../types';

export const execTypes: ExecType[] = ['order', 'nursing'];

export function buildEvidence(charge: ChargeLine, execution: ExecutionRecord): EvidenceRef[] {
  const refs: EvidenceRef[] = [
    {
      kind: '费用行',
      ref: charge.charge_line_id,
      source_row_ref: charge.source_row_ref,
      label: '收费明细行',
    },
    {
      kind: '执行事实',
      ref: execution.execution_uid,
      source_row_ref: execution.source_row_ref,
      label: `医嘱执行 · ${execution.exec_name} · 责任护士 ${execution.nurse_name || execution.operator_name || '未填'}`,
    },
  ];
  if (execution.report_ref) {
    refs.push({
      kind: '报告',
      ref: execution.report_ref,
      source_row_ref: execution.source_row_ref,
      label: '医嘱执行记录引用',
    });
  }
  return refs;
}
