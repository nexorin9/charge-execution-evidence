/**
 * 只增不改审计账 + 批次事件广播（任务 44）。
 */
import { describe, expect, it, vi } from 'vitest';
import { AuditLedger } from '../src/audit/ledger';
import { EventBus, type BatchEvent, type BatchEventType } from '../src/audit/events';

describe('审计账：只增不改 + 哈希链 + 白名单脱敏', () => {
  it('追加返回递增序号记录，哈希链首条 prev_hash=GENESIS，链完整可校验', () => {
    const persisted: number[] = [];
    const ledger = new AuditLedger((record) => persisted.push(record.seq));
    const a = ledger.append({ event: 'batch.assembled', batch_no: 'B1', operator: '系统', rule_ids: ['R1', 'R4'], candidate_count: 3, confidence: 0.91, template_version: 'rank-v2' }, '2024-11-05T10:00:00+08:00');
    const b = ledger.append({ event: 'fact.confirmed', batch_no: 'B1', charge_line_id: 'CL-1', from_state: '待人工确认', to_state: '已确认', operator: '医保办-张' }, '2024-11-05T10:01:00+08:00');
    expect(a.seq).toBe(1);
    expect(a.prev_hash).toBe('GENESIS');
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(b.seq).toBe(2);
    expect(b.prev_hash).toBe(a.hash);
    expect(b.hash).not.toBe(a.hash);
    expect(persisted).toEqual([1, 2]);
    expect(ledger.size()).toBe(2);
    expect(ledger.verifyChain()).toEqual({ ok: true, brokenAt: null });
    expect(ledger.filterByBatch('B1')).toHaveLength(2);
    expect(ledger.filterByBatch('B2')).toHaveLength(0);
    // 只读快照
    const listed = ledger.list();
    listed[0].event = '被篡改';
    expect(ledger.list()[0].event).toBe('batch.assembled');
  });

  it('账内记录被篡改或链路断裂：verifyChain 定位到断裂序号', () => {
    const ledger = new AuditLedger();
    for (let i = 0; i < 3; i += 1) ledger.append({ event: 'fact.rejected', batch_no: 'B1', note: `n${i}` });
    expect(ledger.verifyChain().ok).toBe(true);
    const records = (ledger as unknown as { records: Array<Record<string, unknown>> }).records;
    records[1].note = '篡改';
    expect(ledger.verifyChain()).toEqual({ ok: false, brokenAt: 2 });
  });

  it('未在白名单的字段不入账；含手机号 / 身份证的文本脱敏', () => {
    const ledger = new AuditLedger();
    const record = ledger.append({
      event: 'fact.confirmed',
      batch_no: 'B1',
      note: '联系电话 13812345678 身份证 11010519491231002X 已核对',
      patient_name: '张三',
      operator: '医保办-张',
    } as never);
    expect(JSON.stringify(record)).not.toContain('13812345678');
    expect(JSON.stringify(record)).not.toContain('11010519491231002X');
    expect(JSON.stringify(record)).not.toContain('张三');
    expect(record.note).toContain('已核对');
    expect(record.operator).toBe('医保办-张');
    // 无更新 / 无删除接口
    expect((ledger as unknown as Record<string, unknown>).update).toBeUndefined();
    expect((ledger as unknown as Record<string, unknown>).delete).toBeUndefined();
    expect(ledger.verifyChain().ok).toBe(true);
  });
});

describe('批次事件广播', () => {
  const allTypes: BatchEventType[] = ['batch.assembled', 'batch.failed', 'fact.rejected', 'fact.confirmed', 'writeback.succeeded', 'writeback.failed'];

  it('订阅六类事件均可收到；通配订阅收到全部；取消订阅后不再收到', () => {
    const bus = new EventBus();
    const received: string[] = [];
    const wildcard: string[] = [];
    for (const type of allTypes) bus.subscribe(type, (event) => received.push(`${type}:${event.type}`));
    const unsubscribe = bus.subscribe('*', (event) => wildcard.push(event.type));
    expect(bus.subscriberCount('batch.assembled')).toBe(1);
    expect(bus.subscriberCount('*')).toBe(1);
    for (const type of allTypes) bus.broadcast({ type, batch_no: 'B1', payload: {} });
    expect(received).toEqual(allTypes.map((type) => `${type}:${type}`));
    expect(wildcard).toEqual(allTypes);
    unsubscribe();
    bus.broadcast({ type: 'batch.assembled', batch_no: 'B1', payload: {} });
    expect(wildcard).toHaveLength(6);
    expect(received).toHaveLength(7);
  });

  it('事件带时间戳与载荷；单个订阅者抛错不影响其他订阅者', () => {
    const bus = new EventBus();
    const got: BatchEvent[] = [];
    bus.subscribe('writeback.succeeded', () => {
      throw new Error('订阅者坏了');
    });
    bus.subscribe('writeback.succeeded', (event) => got.push(event));
    const full = bus.broadcast({ type: 'writeback.succeeded', batch_no: 'B1', charge_line_id: 'CL-1', payload: { receiptNo: 'R-1' } });
    expect(full.at).toBeTruthy();
    expect(got).toHaveLength(1);
    expect(got[0].payload.receiptNo).toBe('R-1');
    expect(got[0].charge_line_id).toBe('CL-1');
  });

  it('debounce 在等待窗口内合并为最后一次调用', async () => {
    vi.useFakeTimers();
    try {
      const bus = new EventBus();
      const calls: string[] = [];
      const debounced = bus.debounce<[string]>('batch', 50, (value) => calls.push(value));
      debounced('a');
      debounced('b');
      debounced('c');
      expect(calls).toEqual([]);
      vi.advanceTimersByTime(49);
      expect(calls).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(calls).toEqual(['c']);
      vi.useRealTimers();
    } finally {
      vi.useRealTimers();
    }
  });
});
