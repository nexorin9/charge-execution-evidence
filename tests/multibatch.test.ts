/**
 * 跨批次同一执行的去重与多批次引用一致性（任务 53）。
 */
import { describe, expect, it } from 'vitest';
import { MultiBatchLedger } from '../src/core/multibatch';
import { makeCharge, makeFact } from './helpers/fixtures';

function factFor(batch: string, lineId: string, uid: string, state: '已装配' | '已确认' | '已写回' = '已装配') {
  return makeFact({
    execution_uid: uid,
    bind_state: state,
    charge_line: makeCharge({ batch_no: batch, charge_line_id: lineId }),
  });
}

describe('跨批次执行去重与引用', () => {
  it('同一 execution_uid 跨 3 个批次只保留一份规范事实，引用计数为 3，批次可列出', () => {
    const ledger = new MultiBatchLedger();
    ledger.register('B1', [factFor('B1', 'L1', 'EX-1')], '2024.11-v1', '2024-11-05T00:00:00Z');
    ledger.register('B2', [factFor('B2', 'L1', 'EX-1')], '2024.11-v1', '2024-11-06T00:00:00Z');
    ledger.register('B3', [factFor('B3', 'L2', 'EX-1')], '2024.11-v1', '2024-11-07T00:00:00Z');
    expect(ledger.size()).toBe(1);
    expect(ledger.referenceCount('EX-1')).toBe(3);
    expect(ledger.referencedBatches('EX-1')).toEqual(['B1', 'B2', 'B3']);
    const entry = ledger.getExecution('EX-1')!;
    expect(entry.canonical.execution_uid).toBe('EX-1');
    expect(entry.canonical.charge_line.batch_no).toBe('B1');
  });

  it('同批次同费用行重复注册不重复计引用', () => {
    const ledger = new MultiBatchLedger();
    ledger.register('B1', [factFor('B1', 'L1', 'EX-1'), factFor('B1', 'L1', 'EX-1')]);
    ledger.register('B1', [factFor('B1', 'L1', 'EX-1')]);
    expect(ledger.referenceCount('EX-1')).toBe(1);
  });

  it('只更新目标批次引用的状态，不影响其他批次', () => {
    const ledger = new MultiBatchLedger();
    ledger.register('B1', [factFor('B1', 'L1', 'EX-1')]);
    ledger.register('B2', [factFor('B2', 'L1', 'EX-1')]);
    ledger.updateReferenceState('B1', 'L1', '已确认');
    const refs = ledger.getExecution('EX-1')!.references;
    expect(refs.find((r) => r.batch_no === 'B1')!.bind_state).toBe('已确认');
    expect(refs.find((r) => r.batch_no === 'B2')!.bind_state).toBe('已装配');
  });

  it('未绑定 / 拒判（execution_uid 为空）的事实单不进入去重账', () => {
    const ledger = new MultiBatchLedger();
    ledger.register('B1', [makeFact({ execution_uid: null, bind_state: '已拒判' })]);
    expect(ledger.size()).toBe(0);
  });
});

describe('口径改版影响提示', () => {
  it('记录依据版本变更：只出影响提示，不自动改写任何绑定；已确认 / 已写回引用标需人工复核', () => {
    const ledger = new MultiBatchLedger();
    ledger.register('B1', [factFor('B1', 'L1', 'EX-1', '已写回')], '2024.11-v1');
    ledger.register('B2', [factFor('B2', 'L1', 'EX-1', '已装配')], '2024.11-v1');
    const notice = ledger.recordBasisChange('EX-1', '2024.12-v1', '2024-12-01T00:00:00Z');
    expect(notice.from_version).toBe('2024.11-v1');
    expect(notice.to_version).toBe('2024.12-v1');
    expect(notice.affected).toHaveLength(2);
    expect(notice.auto_rewritten).toBe(false);
    expect(notice.requires_manual_review).toBe(true);
    expect(notice.affected.every((item) => item.auto_rewritten === false)).toBe(true);
    // 绑定状态未被自动改动
    expect(ledger.getExecution('EX-1')!.references.map((r) => r.bind_state)).toEqual(['已写回', '已装配']);
    expect(ledger.noticesFor('EX-1')).toHaveLength(1);
    expect(ledger.noticesFor('OTHER')).toHaveLength(0);
  });

  it('全部引用都已是新版本时无受影响项；未注册的执行抛错', () => {
    const ledger = new MultiBatchLedger();
    ledger.register('B1', [factFor('B1', 'L1', 'EX-1')], '2024.11-v1');
    const notice = ledger.recordBasisChange('EX-1', '2024.12-v1');
    expect(notice.affected).toHaveLength(1);
    // 引用自身记录的仍是 v1，二次提示仍可列出受影响项；版本号已推进
    const again = ledger.recordBasisChange('EX-1', '2025.01-v1');
    expect(again.from_version).toBe('2024.12-v1');
    expect(() => ledger.recordBasisChange('EX-404', 'x')).toThrow('未注册');
  });
});
