/**
 * 手术类 handler：绑定手术执行事实，写麻醉起止时间、术者、麻醉医师与报告引用。
 * 类别与 exec_type 的相容表来自 spec.md §2；引用链字段改写自源产品
 * `_getDisplaySetsFromSeries` 的 referencedSeriesInstanceUID / referencedImages。
 */
import type { ChargeLine, EvidenceRef, ExecType, ExecutionRecord } from '../types';

export const execTypes: ExecType[] = ['surgery'];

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
      label: `手术执行 · 术者 ${execution.operator_name || '未填'}${
        execution.anesthesia_start
          ? ` · 麻醉 ${execution.anesthesia_start}~${execution.anesthesia_end || '未填'}`
          : ' · 未填麻醉时间'
      }`,
    },
  ];
  if (execution.report_ref) {
    refs.push({
      kind: '报告',
      ref: execution.report_ref,
      source_row_ref: execution.source_row_ref,
      label: '手术记录 / 报告引用',
    });
  }
  return refs;
}
