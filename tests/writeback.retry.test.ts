/**
 * 回执状态机与失败分类 + 退避重试队列（任务 43）。
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RETRY_CONFIG,
  RetryQueue,
  backoffDelay,
  isRetryableFailure,
} from '../src/writeback/retry';
import {
  IllegalReceiptTransitionError,
  applyWritebackOutcome,
  createReceipt,
  transitionReceipt,
} from '../src/writeback/receipt';
import { buildBindingPayload, idempotencyKeyFor, type WritebackResult } from '../src/writeback/client';
import { makeFact } from './helpers/fixtures';

const payload = buildBindingPayload(makeFact(), '医保办-张', '2024-11-05T10:00:00+08:00');

describe('回执状态机', () => {
  it('提交中 → 已受理 → 已完成；提交中时无回执号，失败可重试回提交中', () => {
    const initial = createReceipt('B1', 'CL-1', idempotencyKeyFor('B1', 'CL-1'), '2024-11-05T10:00:00+08:00');
    expect(initial.state).toBe('提交中');
    expect(initial.receipt_no).toBeNull();
    expect(initial.attempts).toBe(0);

    const accepted = applyWritebackOutcome(initial, { ok: true, receiptNo: 'R-1', receiptState: 'accepted' });
    expect(accepted.state).toBe('已受理');
    expect(accepted.receipt_no).toBe('R-1');
    expect(accepted.attempts).toBe(1);

    const completed = applyWritebackOutcome(accepted, { ok: true, receiptNo: 'R-1', receiptState: 'completed' });
    expect(completed.state).toBe('已完成');
    expect(completed.attempts).toBe(2);

    const failed = applyWritebackOutcome(initial, { ok: false, retryable: true, message: '超时（100ms）' });
    expect(failed.state).toBe('失败');
    expect(failed.last_error).toContain('超时');
    expect(failed.attempts).toBe(1);
    const retried = transitionReceipt(failed, 'RETRY');
    expect(retried.state).toBe('提交中');
  });

  it('非法回执迁移抛 IllegalReceiptTransitionError（带 E_ILLEGAL_RECEIPT_TRANSITION）', () => {
    const initial = createReceipt('B1', 'CL-1', 'k');
    expect(() => transitionReceipt(initial, 'COMPLETE')).toThrow(IllegalReceiptTransitionError);
    try {
      transitionReceipt(initial, 'RETRY');
      expect.unreachable('应当拦截');
    } catch (error) {
      expect((error as IllegalReceiptTransitionError).code).toBe('E_ILLEGAL_RECEIPT_TRANSITION');
    }
    const done = transitionReceipt(transitionReceipt(initial, 'ACCEPT'), 'COMPLETE');
    expect(() => transitionReceipt(done, 'FAIL')).toThrow(IllegalReceiptTransitionError);
  });
});

describe('失败分类与退避', () => {
  it('401 / 403 / 配置 / 业务拒绝 / 不可解析不重试；超时 / 网络 / 5xx 可重试', () => {
    expect(isRetryableFailure({ category: 'AUTH', retryable: true, httpStatus: 401 })).toBe(false);
    expect(isRetryableFailure({ category: 'FORBIDDEN', retryable: true, httpStatus: 403 })).toBe(false);
    expect(isRetryableFailure({ category: 'CONFIG', retryable: true })).toBe(false);
    expect(isRetryableFailure({ category: 'BUSINESS', retryable: true })).toBe(false);
    expect(isRetryableFailure({ category: 'UNPARSABLE', retryable: true })).toBe(false);
    expect(isRetryableFailure({ category: 'TIMEOUT', retryable: true, httpStatus: 408 })).toBe(true);
    expect(isRetryableFailure({ category: 'SERVER', retryable: true, httpStatus: 503 })).toBe(true);
    expect(isRetryableFailure({ category: 'NETWORK', retryable: true })).toBe(true);
    // 4xx 边界：429 可重试，400 不可
    expect(isRetryableFailure({ category: 'SERVER', retryable: true, httpStatus: 429 })).toBe(true);
    expect(isRetryableFailure({ category: 'SERVER', retryable: true, httpStatus: 400 })).toBe(false);
  });

  it('退避间隔按配置指数递增并封顶 maxDelayMs', () => {
    expect(backoffDelay(1, DEFAULT_RETRY_CONFIG)).toBe(200);
    expect(backoffDelay(2, DEFAULT_RETRY_CONFIG)).toBe(400);
    expect(backoffDelay(3, DEFAULT_RETRY_CONFIG)).toBe(800);
    expect(backoffDelay(4, DEFAULT_RETRY_CONFIG)).toBe(1600);
    expect(backoffDelay(50, DEFAULT_RETRY_CONFIG)).toBe(30_000);
    expect(backoffDelay(1, { baseDelayMs: 50, maxDelayMs: 120, maxRetries: 5 })).toBe(50);
    expect(backoffDelay(3, { baseDelayMs: 50, maxDelayMs: 120, maxRetries: 5 })).toBe(120);
  });
});

describe('重试队列', () => {
  const cfg = { baseDelayMs: 100, maxDelayMs: 1000, maxRetries: 2 };

  it('入队幂等（同幂等键返回同一任务）；到期才处理，未到期跳过', async () => {
    const queue = new RetryQueue(cfg);
    const t1 = queue.enqueue(payload, 1000);
    const t2 = queue.enqueue(payload, 2000);
    expect(t2).toBe(t1);
    expect(queue.pending()).toHaveLength(1);
    expect(queue.get(t1.idempotency_key)).toBe(t1);

    let calls = 0;
    const send = async (): Promise<WritebackResult> => {
      calls += 1;
      return { ok: true, receiptNo: 'R-OK', receiptState: 'accepted', idempotencyKey: t1.idempotency_key };
    };
    expect(await queue.runDue(999, send)).toHaveLength(0);
    expect(calls).toBe(0);
    const processed = await queue.runDue(1000, send);
    expect(processed).toHaveLength(1);
    expect(processed[0].status).toBe('done');
    expect(processed[0].receipt_no).toBe('R-OK');
    expect(queue.pending()).toHaveLength(0);
    // 已完成的不会再跑
    expect(await queue.runDue(99999, send)).toHaveLength(0);
    expect(calls).toBe(1);
  });

  it('可重试失败：按退避推到 next_retry_at；达到 maxRetries 后标 dead 并写明原因', async () => {
    const queue = new RetryQueue(cfg);
    const task = queue.enqueue(payload, 0);
    const retryableFail: WritebackResult = {
      ok: false,
      idempotencyKey: task.idempotency_key,
      failure: { category: 'TIMEOUT', retryable: true, message: '超时', raw: 'timeout' },
    };
    await queue.runDue(0, async () => retryableFail);
    expect(task.status).toBe('pending');
    expect(task.attempts).toBe(1);
    expect(task.next_retry_at).toBe(100);
    expect(task.last_error).toBe('超时');
    expect(task.last_raw).toBe('timeout');

    // 未到 next_retry_at 不重复执行
    expect(await queue.runDue(50, async () => retryableFail)).toHaveLength(0);
    await queue.runDue(100, async () => retryableFail);
    expect(task.attempts).toBe(2);
    expect(task.next_retry_at).toBe(300);

    await queue.runDue(300, async () => retryableFail);
    expect(task.attempts).toBe(3);
    expect(task.status).toBe('dead');
    expect(task.death_reason).toContain('最大重试次数（2）');
  });

  it('401 / 403 直接 dead 并提示更新凭据，不进入退避循环', async () => {
    for (const [category, httpStatus] of [['AUTH', 401], ['FORBIDDEN', 403]] as const) {
      const queue = new RetryQueue(cfg);
      const task = queue.enqueue(payload, 0);
      await queue.runDue(0, async () => ({
        ok: false,
        idempotencyKey: task.idempotency_key,
        failure: { category, retryable: false, httpStatus, message: '凭据被拒', raw: 'denied' },
      }));
      expect(task.status).toBe('dead');
      expect(task.death_reason).toContain('凭据');
      expect(await queue.runDue(1_000_000, async () => {
        throw new Error('不应再被调用');
      })).toHaveLength(0);
    }
  });

  it('快照只读副本；重试成功后保留回执号供展示', async () => {
    const queue = new RetryQueue(cfg);
    const task = queue.enqueue(payload, 0);
    await queue.runDue(0, async () => ({
      ok: false,
      idempotencyKey: task.idempotency_key,
      failure: { category: 'SERVER', retryable: true, httpStatus: 503, message: '503', raw: '' },
    }));
    await queue.runDue(task.next_retry_at, async () => ({ ok: true, receiptNo: 'R-FINAL', receiptState: 'completed', idempotencyKey: task.idempotency_key }));
    expect(task.status).toBe('done');
    expect(task.receipt_no).toBe('R-FINAL');
    const snapshot = queue.snapshot();
    snapshot[0].status = 'pending';
    expect(queue.snapshot()[0].status).toBe('done');
  });
});
