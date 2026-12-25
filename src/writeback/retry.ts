/**
 * 退避重试队列（任务 43）：失败任务进队列，指数退避（基数与最大次数可配），
 * 401 / 403 凭据失效直接停重试并提示更新凭据；超时 / 5xx 可重试；4xx 业务拒绝不可重试。
 * 失败原因与回执原文保留在队列快照里，可持久化到 SQLite。
 */
import type { ChargeFactBinding } from '../core/types';
import type { WritebackFailure, WritebackResult } from './client';
import { idempotencyKeyFor } from './client';

export interface RetryConfig {
  baseDelayMs: number;
  maxDelayMs: number;
  maxRetries: number;
}

export const DEFAULT_RETRY_CONFIG: RetryConfig = { baseDelayMs: 200, maxDelayMs: 30_000, maxRetries: 3 };

export interface RetryTask {
  idempotency_key: string;
  batch_no: string;
  charge_line_id: string;
  payload: ChargeFactBinding;
  attempts: number;
  status: 'pending' | 'done' | 'dead';
  next_retry_at: number;
  last_error: string | null;
  last_raw: string;
  death_reason?: string;
  receipt_no?: string;
}

/** 分类：哪些失败可重试，哪些立刻停 */
export function isRetryableFailure(failure: Pick<WritebackFailure, 'category' | 'retryable' | 'httpStatus'>): boolean {
  if (failure.category === 'AUTH' || failure.category === 'FORBIDDEN' || failure.category === 'CONFIG' || failure.category === 'BUSINESS' || failure.category === 'UNPARSABLE') {
    return false;
  }
  if (failure.httpStatus === 401 || failure.httpStatus === 403) return false;
  if (failure.httpStatus !== undefined && failure.httpStatus >= 400 && failure.httpStatus < 500 && failure.httpStatus !== 408 && failure.httpStatus !== 429) {
    return false;
  }
  return failure.retryable;
}

export function backoffDelay(attempts: number, config: RetryConfig): number {
  // attempts 为已失败次数（1 起）：第 1 次失败后 baseDelay，之后翻倍
  return Math.min(config.maxDelayMs, config.baseDelayMs * 2 ** Math.max(0, attempts - 1));
}

export class RetryQueue {
  private readonly tasks = new Map<string, RetryTask>();
  constructor(readonly config: RetryConfig = DEFAULT_RETRY_CONFIG) {}

  enqueue(payload: ChargeFactBinding, now = Date.now()): RetryTask {
    const key = idempotencyKeyFor(payload.batch_no, payload.charge_line_id);
    const existing = this.tasks.get(key);
    if (existing) return existing;
    const task: RetryTask = {
      idempotency_key: key,
      batch_no: payload.batch_no,
      charge_line_id: payload.charge_line_id,
      payload,
      attempts: 0,
      status: 'pending',
      next_retry_at: now,
      last_error: null,
      last_raw: '',
    };
    this.tasks.set(key, task);
    return task;
  }

  get(key: string): RetryTask | undefined {
    return this.tasks.get(key);
  }

  pending(): RetryTask[] {
    return [...this.tasks.values()].filter((task) => task.status === 'pending');
  }

  snapshot(): RetryTask[] {
    return [...this.tasks.values()].map((task) => ({ ...task }));
  }

  /** 处理所有到期任务；sendFn 为实际写回调用（测试注入替身） */
  async runDue(now: number, sendFn: (payload: ChargeFactBinding) => Promise<WritebackResult>): Promise<RetryTask[]> {
    const due = [...this.tasks.values()].filter((task) => task.status === 'pending' && task.next_retry_at <= now);
    const processed: RetryTask[] = [];
    for (const task of due) {
      const result = await sendFn(task.payload);
      task.attempts += 1;
      if (result.ok) {
        task.status = 'done';
        task.receipt_no = result.receiptNo;
        task.last_error = null;
        processed.push(task);
        continue;
      }
      const failure = result.failure!;
      task.last_error = failure.message;
      task.last_raw = failure.raw;
      if (!isRetryableFailure(failure)) {
        task.status = 'dead';
        task.death_reason = failure.category === 'AUTH' || failure.category === 'FORBIDDEN' ? '凭据失效 / 无权限：停止重试，请更新凭据' : `不可重试：${failure.category}`;
      } else if (task.attempts > this.config.maxRetries) {
        task.status = 'dead';
        task.death_reason = `达到最大重试次数（${this.config.maxRetries}）`;
      } else {
        task.next_retry_at = now + backoffDelay(task.attempts, this.config);
      }
      processed.push(task);
    }
    return processed;
  }
}
