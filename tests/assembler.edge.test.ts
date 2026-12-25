/**
 * 装配内核边界用例（任务 23）：脏行 / 缺列 / 跨源同名 / 一对多。
 */
import { describe, expect, it } from 'vitest';
import { assembleChargeFacts, normalizeExecutions } from '../src/core/assembler';
import { makeCharge, makeExec, makeVisit } from './helpers/fixtures';

const visit = makeVisit();

describe('跨源同名', () => {
  it('同一 execution_uid 跨源出现时合并为一份执行事实，空字段互补、非空以先到为准', () => {
    const fromHttp = makeExec({
      execution_uid: 'EX-DUP',
      operator_name: '术者甲',
      report_ref: '',
      source_row_ref: 'http#1',
    });
    const fromView = makeExec({
      execution_uid: 'EX-DUP',
      operator_name: '术者乙',
      report_ref: '手术记录:OP-9',
      source_row_ref: 'view#2',
    });
    const merged = normalizeExecutions([fromHttp, fromView]);
    expect(merged).toHaveLength(1);
    expect(merged[0].operator_name).toBe('术者甲');
    expect(merged[0].report_ref).toBe('手术记录:OP-9');
    expect(merged[0].source_row_ref).toBe('http#1');
  });

  it('合并后的执行事实装配不出现重复候选 / 同分', () => {
    const charge = makeCharge();
    const dupA = makeExec({ execution_uid: 'EX-1', report_ref: '' });
    const dupB = makeExec({ execution_uid: 'EX-1', report_ref: '报告:B' });
    const facts = assembleChargeFacts({ charges: [charge], executions: normalizeExecutions([dupA, dupB]), visits: [visit] });
    expect(facts).toHaveLength(1);
    expect(facts[0].bind_state).toBe('已装配');
    expect(facts[0].execution_uid).toBe('EX-1');
  });
});

describe('一对多与脏行隔离', () => {
  it('同一执行对应多条费用行：逐行独立给出事实单，互不覆盖', () => {
    const exec = makeExec({ execution_uid: 'EX-MULTI' });
    const charges = [
      makeCharge({ charge_line_id: 'CL-1', amount: 4200 }),
      makeCharge({ charge_line_id: 'CL-2', amount: 300, item_code: '330103001' }),
    ];
    const facts = assembleChargeFacts({ charges, executions: [exec], visits: [visit] });
    expect(facts.map((f) => f.charge_line.charge_line_id)).toEqual(['CL-1', 'CL-2']);
    expect(facts.map((f) => f.charge_line.amount)).toEqual([4200, 300]);
    expect(facts.every((f) => f.execution_uid === 'EX-MULTI')).toBe(true);
  });

  it('脏行（金额为非数 / 标识为空）不会进入装配输入；混入脏对象也只影响自身行', () => {
    const good = makeCharge({ charge_line_id: 'CL-GOOD' });
    const dirty = makeCharge({ charge_line_id: '', item_code: '', item_name: '', amount: Number.NaN });
    const exec = makeExec();
    const facts = assembleChargeFacts({ charges: [good, dirty], executions: [exec], visits: [visit] });
    expect(facts).toHaveLength(2);
    // 好行不受污染
    expect(facts[0].bind_state).toBe('已装配');
    expect(facts[0].execution_uid).toBe(exec.execution_uid);
    // 脏行不会误绑到好行的执行：无有效标识项目名不可判定 → 拒判
    expect(facts[1].bind_state).toBe('已拒判');
    expect(facts[1].reject_reason).toBeDefined();
    expect(Number.isFinite(facts[1].confidence)).toBe(true);
  });

  it('缺少住院登记的费用行：全部拒判为 MISSING_VISIT_FACT，不进入候选打分', () => {
    const charge = makeCharge();
    const facts = assembleChargeFacts({ charges: [charge], executions: [makeExec()], visits: [] });
    expect(facts[0].bind_state).toBe('已拒判');
    expect(facts[0].reject_reason).toBe('MISSING_VISIT_FACT');
    expect(facts[0].execution_uid).toBeNull();
    expect(facts[0].missing_records[0]).toContain('住院登记');
  });

  it('缺列：单据缺少 dept_code 时保守拒判 DEPT_MISMATCH，不跨科室凑数', () => {
    const charge = makeCharge({ dept_code: '' });
    const exec = makeExec({ dept_code: '0301' });
    const facts = assembleChargeFacts({ charges: [charge], executions: [exec], visits: [visit] });
    expect(facts[0].bind_state).toBe('已拒判');
    expect(facts[0].reject_reason).toBe('DEPT_MISMATCH');
  });

  it('其他住院号的执行记录不进入候选', () => {
    const charge = makeCharge({ visit_no: 'V-TEST' });
    const otherExec = makeExec({ execution_uid: 'EX-OTHER', visit_no: 'V-OTHER' });
    const facts = assembleChargeFacts({ charges: [charge], executions: [otherExec], visits: [visit] });
    expect(facts[0].bind_state).toBe('已拒判');
    expect(facts[0].reject_reason).toBe('NO_CANDIDATE');
  });
});
