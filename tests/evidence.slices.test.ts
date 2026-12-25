/**
 * 引用链切面取值与缺失默认值行为（任务 24，对照源产品 getAttribute 语义）。
 */
import { describe, expect, it } from 'vitest';
import { assembleChargeFacts } from '../src/core/assembler';
import {
  SLICE_DEFINITIONS,
  getAttribute,
  getName,
  getNumber,
  getString,
  isRefFailed,
  slicesOf,
} from '../src/core/evidence/slices';
import { makeCharge, makeExec, makeFact, makeVisit } from './helpers/fixtures';

const boundFact = assembleChargeFacts({
  charges: [makeCharge({ charge_line_id: 'CL-S' })],
  executions: [makeExec({ execution_uid: 'EX-S', operator_name: '术者甲', report_ref: '手术记录:OP-1' })],
  visits: [makeVisit()],
})[0];

describe('切面定义与取值', () => {
  it('9 个切面按定义顺序齐备，每个切面有路径与缺失默认值', () => {
    expect(SLICE_DEFINITIONS.map((d) => d.label)).toEqual([
      '执行时间', '执行科室', '责任主体', '报告引用', '依据条款', '原始行号', '绑定状态', '置信度', '绑定执行',
    ]);
    for (const def of SLICE_DEFINITIONS) {
      expect(def.path.length).toBeGreaterThan(0);
      expect(def.defaultValue).not.toBeUndefined();
    }
    const slices = slicesOf(boundFact);
    expect(slices).toHaveLength(9);
    for (const slice of slices) {
      expect(slice).toHaveProperty('missing');
      expect(slice).toHaveProperty('failed');
      expect(slice).toHaveProperty('source');
    }
  });

  it('已绑定手术事实：逐切面取值可核对', () => {
    expect(getString(boundFact, '执行时间')).toContain('手术执行');
    expect(getString(boundFact, '执行时间')).toContain('2024-11-05');
    expect(getString(boundFact, '执行科室')).toBe('普外科（0301）');
    expect(getString(boundFact, '责任主体')).toBe('术者甲');
    expect(getString(boundFact, '报告引用')).toBe('手术记录:OP-1');
    expect(getString(boundFact, '依据条款')).toContain('domain/');
    expect(getString(boundFact, '原始行号')).toContain('B-TEST.xlsx#');
    expect(getString(boundFact, '绑定状态')).toBe('已装配');
    expect(getNumber(boundFact, '置信度')).toBe(boundFact.confidence);
    expect(getNumber(boundFact, '置信度')).toBeGreaterThan(0.9);
    expect(getString(boundFact, '绑定执行')).toBe('EX-S');
    expect(getAttribute(boundFact, '绑定状态').missing).toBe(false);
  });

  it('按日计费派生事实：执行时间取住院聚合说明，责任主体给聚合说明', () => {
    const daily = assembleChargeFacts({
      charges: [makeCharge({ category: '按日计费类', is_daily_billed: true, item_name: '床位费', item_code: '310102001', quantity: 11, charge_date: '2024-11-08' })],
      executions: [],
      visits: [makeVisit()],
    })[0];
    expect(getString(daily, '执行时间')).toContain('住院期间聚合事实');
    expect(getString(daily, '责任主体')).toContain('住院期间聚合');
    expect(getString(daily, '绑定执行')).toBe('visit:V-TEST');
    expect(getNumber(daily, '置信度')).toBe(1);
  });
});

describe('缺失默认值与取数失败区分', () => {
  const rejected = makeFact({
    execution_uid: null,
    bind_state: '已拒判',
    confidence: 0,
    evidence_refs: [{ kind: '费用行', ref: 'CL-R', source_row_ref: 'B#4', label: '收费明细行' }],
  });

  it('未绑定时返回默认值并标 missing（不报错）', () => {
    const time = getAttribute(rejected, '执行时间');
    expect(time.value).toBe('—');
    expect(time.missing).toBe(true);
    expect(time.failed).toBe(false);
    expect(getAttribute(rejected, '责任主体').value).toBe('未填');
    expect(getAttribute(rejected, '责任主体').missing).toBe(true);
    expect(getAttribute(rejected, '报告引用').value).toBe('无报告引用');
    expect(getAttribute(rejected, '绑定执行').value).toBe('—');
    expect(getNumber(rejected, '置信度')).toBe(0);
    expect(getName(rejected, '责任主体')).toBe('未填');
  });

  it('取数失败标 failed 而不是 missing：引用来源坏了要显性暴露', () => {
    const broken = makeFact({
      execution_uid: 'EX-B',
      evidence_refs: [
        { kind: '费用行', ref: 'CL-B', source_row_ref: '?broken', label: '收费明细行' },
        { kind: '执行事实', ref: 'EX-B', source_row_ref: 'file#ERR', label: '手术执行' },
        { kind: '报告', ref: 'R', source_row_ref: '?missing', label: '报告' },
      ],
      charge_line: makeCharge({ source_row_ref: '?missing-row' }),
    });
    expect(isRefFailed('?x')).toBe(true);
    expect(isRefFailed('a#ERR')).toBe(true);
    expect(isRefFailed('')).toBe(true);
    expect(isRefFailed('ok#1')).toBe(false);

    const time = getAttribute(broken, '执行时间');
    expect(time.failed).toBe(true);
    expect(time.missing).toBe(false);
    const report = getAttribute(broken, '报告引用');
    expect(report.failed).toBe(true);
    expect(report.value).toBe('无报告引用');
    const rowRef = getAttribute(broken, '原始行号');
    expect(rowRef.failed).toBe(true);
    expect(rowRef.missing).toBe(false);
  });

  it('类型化取值容错：非数字不抛错返回 0，空名称回落未填', () => {
    const odd = makeFact({ confidence: Number.NaN, charge_line: makeCharge({ dept_name: '', dept_code: '' }) });
    expect(getNumber(odd, '置信度')).toBe(0);
    expect(getAttribute(odd, '执行科室').value).toBe('—');
    expect(getAttribute(odd, '执行科室').missing).toBe(true);
    expect(getName(odd, '责任主体')).toBe('术者甲');
  });
});
