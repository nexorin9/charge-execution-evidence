/**
 * 取数端口与字段映射注册表（任务 35）。
 */
import { describe, expect, it } from 'vitest';
import { fetchAggregated, type SettlementSource } from '../src/adapters/ports';
import {
  COLUMN_ALIASES,
  REQUIRED_FIELDS,
  missingRequiredFields,
  normalizeHeaderCell,
  normalizeRecord,
} from '../src/adapters/field-registry';
import { makeCharge, makeExec, makeVisit } from './helpers/fixtures';

function fakeSource(): SettlementSource & { calls: string[] } {
  const calls: string[] = [];
  const charges = [
    makeCharge({ charge_line_id: 'C1', visit_no: 'V1' }),
    makeCharge({ charge_line_id: 'C2', visit_no: 'V2' }),
  ];
  const executions = [makeExec({ execution_uid: 'E1', visit_no: 'V1' }), makeExec({ execution_uid: 'E2', visit_no: 'V2' })];
  const visits = [makeVisit({ visit_no: 'V1' }), makeVisit({ visit_no: 'V2' })];
  return {
    origin: 'fake',
    calls,
    async fetchCharges(query) {
      calls.push(`charges:${query.batch_no}`);
      return { charges, skipped: [{ sheet: 's', rowNumber: 2, reason: 'r', raw: '', source_row_ref: 'x#2' }] };
    },
    async fetchExecutions(query) {
      calls.push(`executions:${query.batch_no}`);
      return executions;
    },
    async fetchVisits(query) {
      calls.push(`visits:${query.batch_no}`);
      return visits;
    },
    async fetchBatch(query) {
      calls.push(`batch:${query.batch_no}`);
      return { charges, executions, visits, skipped: [] };
    },
  };
}

describe('取数端口契约', () => {
  it('三个取数方法并发聚合，一次批次取数返回同构 BatchFetchResult（charges / executions / visits / skipped）', async () => {
    const source = fakeSource();
    const result = await fetchAggregated(source, { batch_no: 'B1' });
    expect(source.calls.sort()).toEqual(['charges:B1', 'executions:B1', 'visits:B1']);
    expect(result.charges).toHaveLength(2);
    expect(result.executions).toHaveLength(2);
    expect(result.visits).toHaveLength(2);
    expect(result.skipped).toHaveLength(1);
    // 三个方法是并发发起：在任一调用里加入异步屏障也能互相等到
    const order: string[] = [];
    const slow: SettlementSource = {
      origin: 'slow',
      async fetchCharges() {
        order.push('start-charges');
        await new Promise((r) => setTimeout(r, 5));
        order.push('end-charges');
        return { charges: [], skipped: [] };
      },
      async fetchExecutions() {
        order.push('start-executions');
        return [];
      },
      async fetchVisits() {
        order.push('start-visits');
        return [];
      },
      async fetchBatch() {
        return { charges: [], executions: [], visits: [], skipped: [] };
      },
    };
    await fetchAggregated(slow, { batch_no: 'B2' });
    expect(order.indexOf('start-executions')).toBeLessThan(order.indexOf('end-charges'));
    expect(order.indexOf('start-visits')).toBeLessThan(order.indexOf('end-charges'));
  });

  it('按 visit_no 过滤在聚合后统一执行：三表均只剩目标住院号', async () => {
    const result = await fetchAggregated(fakeSource(), { batch_no: 'B1', visit_no: 'V1' });
    expect(result.charges.map((c) => c.charge_line_id)).toEqual(['C1']);
    expect(result.executions.map((e) => e.execution_uid)).toEqual(['E1']);
    expect(result.visits.map((v) => v.visit_no)).toEqual(['V1']);
    expect(result.skipped).toHaveLength(1);
  });
});

describe('字段映射注册表（三形态共用）', () => {
  it('别名表覆盖内部字段的中文 / 英文 / 下划线三种写法，表头归一化到内部字段名', () => {
    expect(normalizeHeaderCell('费用行标识')).toBe('charge_line_id');
    expect(normalizeHeaderCell('charge_line_id')).toBe('charge_line_id');
    expect(normalizeHeaderCell(' 收费日期 ')).toBe('charge_date');
    expect(normalizeHeaderCell('未知列名')).toBeUndefined();
    expect(Object.keys(COLUMN_ALIASES)).toEqual(
      expect.arrayContaining(['charge_line_id', 'item_name', 'amount', 'charge_date', 'dept_code', 'exec_name', 'admit_date']),
    );
    expect(REQUIRED_FIELDS.charges).toEqual(
      expect.arrayContaining(['charge_line_id', 'item_name', 'amount', 'charge_date', 'dept_code']),
    );
    expect(REQUIRED_FIELDS.visits).toContain('admit_date');
  });

  it('缺必填字段按字段名列出（不猜列名）', () => {
    expect(missingRequiredFields('charges', ['charge_line_id', 'item_name'])).toEqual(
      expect.arrayContaining(['amount', 'charge_date', 'dept_code']),
    );
    expect(missingRequiredFields('visits', REQUIRED_FIELDS.visits)).toEqual([]);
  });

  it('normalizeRecord 把中文别名键归一为内部字段名，未知键保留', () => {
    const normalized = normalizeRecord({ 费用行标识: 'CL-1', 金额: '88.5', 未知列: 'x' });
    expect(normalized.charge_line_id).toBe('CL-1');
    expect(normalized.amount).toBe('88.5');
    expect(normalized['未知列']).toBe('x');
  });
});
