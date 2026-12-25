/**
 * 统一排序口径（任务 25）：时间 → 科室 → 金额 → source_row_ref 兜底；
 * 空值排末位；时区统一到 +08:00 秒级；两次排序逐行一致。
 */
import { describe, expect, it } from 'vitest';
import {
  compareSortSpec,
  executionSortSpec,
  factSortSpec,
  latestExecution,
  normalizeTimestamp,
  sortExecutions,
  sortFacts,
} from '../src/core/sorting';
import { makeCharge, makeExec, makeFact } from './helpers/fixtures';

describe('时间归一化', () => {
  it('日期 / 日期时间 / 带时区时间统一到 +08:00 秒级时间戳', () => {
    expect(normalizeTimestamp('2024-11-05')).toBe(Date.parse('2024-11-05T00:00:00+08:00'));
    expect(normalizeTimestamp('2024-11-05 09:10')).toBe(Date.parse('2024-11-05T09:10:00+08:00'));
    expect(normalizeTimestamp('2024-11-05 09:10:30')).toBe(Date.parse('2024-11-05T09:10:30+08:00'));
    // 同一时刻不同写法：UTC Z 与 +08:00 等价
    expect(normalizeTimestamp('2024-11-05T01:10:00Z')).toBe(Date.parse('2024-11-05T09:10:00+08:00'));
    // 亚秒截断到秒
    expect(normalizeTimestamp('2024-11-05T09:10:00.987+08:00')).toBe(Date.parse('2024-11-05T09:10:00+08:00'));
  });

  it('空值 / 非法值返回 null（不参与最近一次判定）', () => {
    expect(normalizeTimestamp('')).toBeNull();
    expect(normalizeTimestamp('   ')).toBeNull();
    expect(normalizeTimestamp(undefined)).toBeNull();
    expect(normalizeTimestamp(null)).toBeNull();
    expect(normalizeTimestamp('2024-13-45')).toBeNull();
    expect(normalizeTimestamp('not-a-date')).toBeNull();
  });
});

describe('排序比较器', () => {
  it('时间升序 → 科室 → 金额 → source_row_ref', () => {
    const a = { time: '2024-11-05', dept: '0301', amount: 100, source_row_ref: 'B#2' };
    const b = { time: '2024-11-06', dept: '0301', amount: 100, source_row_ref: 'B#1' };
    expect(compareSortSpec(a, b)).toBeLessThan(0);
    expect(
      compareSortSpec(
        { time: '2024-11-05', dept: '0301', amount: 50, source_row_ref: 'B#2' },
        { time: '2024-11-05', dept: '0301', amount: 100, source_row_ref: 'B#1' },
      ),
    ).toBeLessThan(0);
    expect(
      compareSortSpec(
        { time: '2024-11-05', dept: '0301', amount: 100, source_row_ref: 'B#2' },
        { time: '2024-11-05', dept: '0301', amount: 100, source_row_ref: 'B#1' },
      ),
    ).toBeGreaterThan(0);
  });

  it('空值排末位：时间 / 科室 / 金额为空都排在有值之后', () => {
    expect(compareSortSpec({ time: '2024-11-05' }, { time: '' })).toBeLessThan(0);
    expect(compareSortSpec({ time: '' }, { time: '2024-11-05' })).toBeGreaterThan(0);
    expect(compareSortSpec({ time: '2024-11-05', dept: '0301' }, { time: '2024-11-05' })).toBeLessThan(0);
    expect(compareSortSpec({ time: '2024-11-05', amount: 10 }, { time: '2024-11-05' })).toBeLessThan(0);
  });

  it('并列（时间 / 科室 / 金额相同）用 source_row_ref 兜底，结果稳定', () => {
    const facts = [
      makeFact({ charge_line: makeCharge({ charge_line_id: 'C3', source_row_ref: 'B#9', charge_date: '2024-11-05' }) }),
      makeFact({ charge_line: makeCharge({ charge_line_id: 'C1', source_row_ref: 'B#3', charge_date: '2024-11-05' }) }),
      makeFact({ charge_line: makeCharge({ charge_line_id: 'C2', source_row_ref: 'B#5', charge_date: '2024-11-05' }) }),
    ];
    const first = sortFacts(facts).map((fact) => fact.charge_line.charge_line_id);
    const second = sortFacts([...facts].reverse()).map((fact) => fact.charge_line.charge_line_id);
    expect(first).toEqual(['C1', 'C2', 'C3']);
    expect(second).toEqual(first);
  });
});

describe('费用事实单与执行记录排序', () => {
  it('费用事实单按时间 / 科室 / 金额排序，空金额排末位', () => {
    const facts = [
      makeFact({ charge_line: makeCharge({ charge_line_id: 'LATE', charge_date: '2024-11-09', dept_code: '0301', amount: 10 }) }),
      makeFact({ charge_line: makeCharge({ charge_line_id: 'EARLY', charge_date: '2024-11-02', dept_code: '0301', amount: 999 }) }),
      makeFact({ charge_line: makeCharge({ charge_line_id: 'DEPT2', charge_date: '2024-11-05', dept_code: '0302', amount: 1 }) }),
      makeFact({ charge_line: makeCharge({ charge_line_id: 'DEPT1', charge_date: '2024-11-05', dept_code: '0301', amount: 100 }) }),
      makeFact({ charge_line: makeCharge({ charge_line_id: 'NOAMT', charge_date: '2024-11-05', dept_code: '0301', amount: Number.NaN }) }),
    ];
    expect(sortFacts(facts).map((f) => f.charge_line.charge_line_id)).toEqual(['EARLY', 'DEPT1', 'NOAMT', 'DEPT2', 'LATE']);
    // 不改入参
    expect(facts.map((f) => f.charge_line.charge_line_id)[0]).toBe('LATE');
    expect(factSortSpec(facts[0]).source_row_ref).toBeTruthy();
  });

  it('最近一次执行：取时间最大者；空值不参与；全部为空返回 null', () => {
    const execs = [
      makeExec({ execution_uid: 'E-OLD', exec_date: '2024-11-02' }),
      makeExec({ execution_uid: 'E-NEW', exec_date: '2024-11-10' }),
      makeExec({ execution_uid: 'E-BLANK', exec_date: '' }),
    ];
    expect(latestExecution(execs)?.execution_uid).toBe('E-NEW');
    expect(sortExecutions(execs).map((e) => e.execution_uid)).toEqual(['E-OLD', 'E-NEW', 'E-BLANK']);
    expect(latestExecution([makeExec({ exec_date: '' })])).toBeNull();
    expect(latestExecution([])).toBeNull();
    expect(executionSortSpec(execs[0]).time).toBe('2024-11-02');
  });
});
