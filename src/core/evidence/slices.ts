/**
 * 引用链切面取值（任务 24）：改写源产品 platform/core/src/DICOMWeb/index.js 的
 * getAttribute / getName / getNumber / getString 语义。
 *
 * 一条费用事实单按不同「标签」切出可核对切面；缺失时返回默认值而不是报错，
 * 但默认值必须可区分「确实为空（missing）」与「取数失败（failed）」，避免默认值掩盖取数问题。
 */
import type { ChargeFact } from '../types';

export type SliceLabel =
  | '执行时间'
  | '执行科室'
  | '责任主体'
  | '报告引用'
  | '依据条款'
  | '原始行号'
  | '绑定状态'
  | '置信度'
  | '绑定执行';

export type SliceKind = 'string' | 'number';

export interface SliceDefinition {
  label: SliceLabel;
  kind: SliceKind;
  /** 取值路径（人读） */
  path: string;
  /** 缺失默认值 */
  defaultValue: string | number;
  /** 必须命中的引用链环节 */
  requiredKind?: '执行事实' | '报告' | '住院事实';
}

export const SLICE_DEFINITIONS: SliceDefinition[] = [
  { label: '执行时间', kind: 'string', path: 'evidence_refs[kind=执行事实].label', defaultValue: '—', requiredKind: '执行事实' },
  { label: '执行科室', kind: 'string', path: 'charge_line.dept_name + 执行事实.dept_code', defaultValue: '—', requiredKind: '执行事实' },
  { label: '责任主体', kind: 'string', path: '执行事实.operator_name / nurse_name', defaultValue: '未填', requiredKind: '执行事实' },
  { label: '报告引用', kind: 'string', path: 'evidence_refs[kind=报告].ref', defaultValue: '无报告引用', requiredKind: '报告' },
  { label: '依据条款', kind: 'string', path: 'fact.basis_clause', defaultValue: '—' },
  { label: '原始行号', kind: 'string', path: 'charge_line.source_row_ref', defaultValue: '—' },
  { label: '绑定状态', kind: 'string', path: 'fact.bind_state', defaultValue: '未装配' },
  { label: '置信度', kind: 'number', path: 'fact.confidence', defaultValue: 0 },
  { label: '绑定执行', kind: 'string', path: 'fact.execution_uid', defaultValue: '—' },
];

export interface SliceValue<T = string | number> {
  label: SliceLabel;
  value: T;
  /** 确实为空（字段缺失或未绑定） */
  missing: boolean;
  /** 取数失败（如引用了不可读的来源 / 类型解析失败） */
  failed: boolean;
  /** 取值来源说明 */
  source: string;
}

/** 取数失败标记：引用链环节存在但来源标记为不可用 */
export function isRefFailed(sourceRowRef: string): boolean {
  return !sourceRowRef || sourceRowRef.startsWith('?') || sourceRowRef.includes('#ERR');
}

function sliceRaw(fact: ChargeFact, label: SliceLabel): Omit<SliceValue, 'label'> {
  const executionRef = fact.evidence_refs.find((ref) => ref.kind === '执行事实');
  const reportRef = fact.evidence_refs.find((ref) => ref.kind === '报告');
  const visitRef = fact.evidence_refs.find((ref) => ref.kind === '住院事实');

  switch (label) {
    case '执行时间':
      if (fact.execution_uid === null) return { value: '—', missing: true, failed: false, source: '未绑定执行' };
      if (executionRef && isRefFailed(executionRef.source_row_ref) && !visitRef) {
        return { value: '—', missing: false, failed: true, source: executionRef.source_row_ref };
      }
      const timeRef = visitRef ?? executionRef;
      return {
        value: timeRef ? timeRef.label : '—',
        missing: !timeRef,
        failed: false,
        source: timeRef ? `evidence_refs@${timeRef.source_row_ref}` : 'evidence_refs',
      };
    case '执行科室':
      if (!fact.charge_line.dept_name && !fact.charge_line.dept_code) {
        return { value: '—', missing: true, failed: false, source: 'charge_line.dept' };
      }
      return {
        value: `${fact.charge_line.dept_name || '未命名科室'}（${fact.charge_line.dept_code || '无代码'}）`,
        missing: false,
        failed: false,
        source: 'charge_line.dept_code',
      };
    case '责任主体': {
      if (!fact.execution_uid) return { value: '未填', missing: true, failed: false, source: '未绑定执行' };
      if (visitRef) {
        return { value: `住院期间聚合（${visitRef.label}）`, missing: false, failed: false, source: visitRef.source_row_ref };
      }
      const label = executionRef?.label ?? '';
      const operator = /术者 ([^·]+)/.exec(label)?.[1]?.trim();
      const nurse = /责任护士 ([^·]+)/.exec(label)?.[1]?.trim();
      const value = operator || nurse || '';
      return value
        ? { value, missing: false, failed: false, source: executionRef?.source_row_ref ?? '' }
        : { value: '未填', missing: true, failed: false, source: 'execution.operator_name/nurse_name' };
    }
    case '报告引用':
      if (!reportRef) return { value: '无报告引用', missing: true, failed: false, source: 'evidence_refs' };
      if (isRefFailed(reportRef.source_row_ref)) {
        return { value: '无报告引用', missing: false, failed: true, source: reportRef.source_row_ref };
      }
      return { value: reportRef.ref, missing: false, failed: false, source: reportRef.source_row_ref };
    case '依据条款':
      return {
        value: fact.basis_clause || '—',
        missing: !fact.basis_clause,
        failed: false,
        source: 'basis_clause',
      };
    case '原始行号':
      if (isRefFailed(fact.charge_line.source_row_ref)) {
        return { value: '—', missing: false, failed: true, source: fact.charge_line.source_row_ref };
      }
      return {
        value: fact.charge_line.source_row_ref || '—',
        missing: !fact.charge_line.source_row_ref,
        failed: false,
        source: 'charge_line.source_row_ref',
      };
    case '绑定状态':
      return { value: fact.bind_state, missing: false, failed: false, source: 'fact.bind_state' };
    case '置信度':
      return {
        value: fact.confidence,
        missing: fact.confidence === 0,
        failed: false,
        source: 'fact.confidence',
      };
    case '绑定执行':
      return {
        value: fact.execution_uid ?? '—',
        missing: fact.execution_uid === null,
        failed: false,
        source: 'fact.execution_uid',
      };
    default:
      return { value: '—', missing: true, failed: false, source: 'unknown' };
  }
}

/** 所有切面（按定义顺序） */
export function slicesOf(fact: ChargeFact): SliceValue[] {
  return SLICE_DEFINITIONS.map((def) => ({
    label: def.label,
    ...sliceRaw(fact, def.label),
  }));
}

/** getAttribute 式取值：缺失时返回默认值并标 missing / failed */
export function getAttribute(fact: ChargeFact, label: SliceLabel): SliceValue {
  const raw = sliceRaw(fact, label);
  const def = SLICE_DEFINITIONS.find((item) => item.label === label);
  if (raw.missing && def && (raw.value === '' || raw.value === undefined)) {
    return { label, ...raw, value: def.defaultValue };
  }
  return { label, ...raw };
}

/** 类型化取值：取字符串 */
export function getString(fact: ChargeFact, label: SliceLabel): string {
  const slice = getAttribute(fact, label);
  return String(slice.value ?? '');
}

/** 类型化取值：取名称（空则给默认） */
export function getName(fact: ChargeFact, label: SliceLabel): string {
  const value = getString(fact, label).trim();
  return value || '未填';
}

/** 类型化取值：取数字；遇到非数字返回默认值 0 而不抛错 */
export function getNumber(fact: ChargeFact, label: SliceLabel): number {
  const slice = getAttribute(fact, label);
  const num = typeof slice.value === 'number' ? slice.value : Number(slice.value);
  return Number.isFinite(num) ? num : 0;
}
