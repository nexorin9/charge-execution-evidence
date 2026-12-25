/**
 * 检查检验类 handler：绑定检查（exam）/ 化验（lab）执行事实，写执行编码与报告引用。
 */
import type { ChargeLine, EvidenceRef, ExecType, ExecutionRecord } from '../types';

export const execTypes: ExecType[] = ['exam', 'lab'];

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
      label: `${execution.exec_type === 'lab' ? '化验' : '检查'}执行 · 编码 ${execution.exec_code || '未填'} · ${
        execution.exec_name
      }`,
    },
  ];
  if (execution.report_ref) {
    refs.push({
      kind: '报告',
      ref: execution.report_ref,
      source_row_ref: execution.source_row_ref,
      label: '检查检验报告引用',
    });
  }
  return refs;
}
