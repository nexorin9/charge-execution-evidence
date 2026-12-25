/**
 * 按日计费排除与住院期间聚合事实独立判定路径（任务 21）。
 */
import { describe, expect, it } from 'vitest';
import { assembleChargeFacts } from '../src/core/assembler';
import {
  compareDailyQuantity,
  dailyAggregateUid,
  isDailyBilled,
} from '../src/core/handlers/daily-policy';
import { makeCharge, makeExec, makeVisit } from './helpers/fixtures';

const visit = makeVisit({ actual_inpatient_days: 11 });

function dailyCharge(overrides = {}) {
  return makeCharge({
    item_code: '310102001',
    item_name: '床位费',
    category: '按日计费类',
    is_daily_billed: true,
    quantity: 11,
    unit: '天',
    charge_date: '2024-11-08',
    ...overrides,
  });
}

describe('按日计费判定路径', () => {
  it('识别口径：类别为按日计费类或显式 is_daily_billed 均走排除路径', () => {
    expect(isDailyBilled(dailyCharge())).toBe(true);
    expect(isDailyBilled(makeCharge({ category: '手术类', is_daily_billed: true }))).toBe(true);
    expect(isDailyBilled(makeCharge({ category: '手术类', is_daily_billed: false }))).toBe(false);
  });

  it('R3 数量比较器：等于住院天数通过，超出给出超天数，0 天住院任何正数均超', () => {
    expect(compareDailyQuantity(dailyCharge({ quantity: 11 }), visit)).toMatchObject({
      quantity: 11,
      inpatientDays: 11,
      overDays: 0,
      exceeds: false,
      rule: 'R3',
    });
    const over = compareDailyQuantity(dailyCharge({ quantity: 13 }), visit);
    expect(over.exceeds).toBe(true);
    expect(over.overDays).toBe(2);
    const zero = compareDailyQuantity(dailyCharge({ quantity: 1 }), makeVisit({ actual_inpatient_days: 0 }));
    expect(zero.exceeds).toBe(true);
    expect(zero.overDays).toBe(1);
  });

  it('数量未超：绑定 visit:<visit_no> 派生聚合事实（is_derived），不绑定任何单次执行', () => {
    const charge = dailyCharge({ quantity: 11 });
    const bedExec = makeExec({ execution_uid: 'EX-BED', exec_type: 'bed', exec_name: '床位费', exec_code: '310102001', exec_date: '2024-11-08' });
    const [fact] = assembleChargeFacts({ charges: [charge], executions: [bedExec], visits: [visit] });
    expect(fact.bind_state).toBe('已装配');
    expect(fact.execution_uid).toBe(dailyAggregateUid(visit));
    expect(fact.execution_uid).toBe('visit:V-TEST');
    expect(fact.is_derived).toBe(true);
    expect(fact.confidence).toBe(1);
    expect(fact.basis_clause).toContain('按日计费项目收费数量大于实际住院天数');
    expect(fact.evidence_refs.map((ref) => ref.kind)).toEqual(['费用行', '住院事实']);
    expect(fact.evidence_refs[1].label).toContain('实际住院 11 天');
  });

  it('数量超住院天数：拒判 DAILY_EXCEEDS_DAYS，缺录清单给出差额', () => {
    const [fact] = assembleChargeFacts({ charges: [dailyCharge({ quantity: 13 })], executions: [], visits: [visit] });
    expect(fact.bind_state).toBe('已拒判');
    expect(fact.reject_reason).toBe('DAILY_EXCEEDS_DAYS');
    expect(fact.execution_uid).toBeNull();
    expect(fact.missing_records.join()).toContain('超出 2 天');
    expect(fact.basis_clause).toContain('按日计费项目收费数量大于实际住院天数');
  });

  it('0 天住院产生按日计费：拒判 DAILY_ZERO_DAYS', () => {
    const zeroVisit = makeVisit({ actual_inpatient_days: 0 });
    const [fact] = assembleChargeFacts({ charges: [dailyCharge({ quantity: 1 })], executions: [], visits: [zeroVisit] });
    expect(fact.bind_state).toBe('已拒判');
    expect(fact.reject_reason).toBe('DAILY_ZERO_DAYS');
    expect(fact.missing_records.join()).toContain('超出 1 天');
  });

  it('按日计费仍先过 R1 硬闸门：费用日期越出住院期间直接 DATE_OUT_OF_STAY，不按 R3 绑定', () => {
    const [fact] = assembleChargeFacts({
      charges: [dailyCharge({ charge_date: '2024-11-20' })],
      executions: [],
      visits: [visit],
    });
    expect(fact.bind_state).toBe('已拒判');
    expect(fact.reject_reason).toBe('DATE_OUT_OF_STAY');
  });

  it('缺住院登记时按日计费拒判 MISSING_VISIT_FACT', () => {
    const [fact] = assembleChargeFacts({ charges: [dailyCharge()], executions: [], visits: [] });
    expect(fact.bind_state).toBe('已拒判');
    expect(fact.reject_reason).toBe('MISSING_VISIT_FACT');
  });
});
