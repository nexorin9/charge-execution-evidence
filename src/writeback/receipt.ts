/**
 * 回执状态机（任务 43）：提交中 → 已受理 → 已完成；任一阶段失败 → 失败（保留原文可重试）。
 * 失败分类：401/403 凭据失效不重试；超时 / 5xx 可重试；4xx 业务拒绝不可重试。
 */
export type ReceiptState = '提交中' | '已受理' | '已完成' | '失败';

export type ReceiptEvent = 'ACCEPT' | 'COMPLETE' | 'FAIL' | 'RETRY';

export interface ReceiptTransition {
  from: ReceiptState;
  event: ReceiptEvent;
  to: ReceiptState;
}

const TABLE: ReceiptTransition[] = [
  { from: '提交中', event: 'ACCEPT', to: '已受理' },
  { from: '已受理', event: 'COMPLETE', to: '已完成' },
  { from: '提交中', event: 'FAIL', to: '失败' },
  { from: '已受理', event: 'FAIL', to: '失败' },
  { from: '失败', event: 'RETRY', to: '提交中' },
  { from: '提交中', event: 'ACCEPT', to: '已受理' },
];

export interface ReceiptRecord {
  batch_no: string;
  charge_line_id: string;
  idempotency_key: string;
  /** 提交中时为空，已受理 / 已完成时必有回执号 */
  receipt_no: string | null;
  state: ReceiptState;
  attempts: number;
  last_error: string | null;
  raw: string;
  updated_at: string;
}

export function createReceipt(batchNo: string, chargeLineId: string, idempotencyKey: string, now = new Date().toISOString()): ReceiptRecord {
  return {
    batch_no: batchNo,
    charge_line_id: chargeLineId,
    idempotency_key: idempotencyKey,
    receipt_no: null,
    state: '提交中',
    attempts: 0,
    last_error: null,
    raw: '',
    updated_at: now,
  };
}

export class IllegalReceiptTransitionError extends Error {
  readonly code = 'E_ILLEGAL_RECEIPT_TRANSITION';
}

/** 执行回执迁移（不合法抛错） */
export function transitionReceipt(receipt: ReceiptRecord, event: ReceiptEvent, at = new Date().toISOString()): ReceiptRecord {
  const rule = TABLE.find((item) => item.from === receipt.state && item.event === event);
  if (!rule) {
    throw new IllegalReceiptTransitionError(`回执状态 ${receipt.state} 不能执行 ${event}`);
  }
  return { ...receipt, state: rule.to, updated_at: at };
}

/** 应用一次写回结果到回执记录 */
export function applyWritebackOutcome(
  receipt: ReceiptRecord,
  outcome:
    | { ok: true; receiptNo: string; receiptState: 'accepted' | 'completed'; raw?: string }
    | { ok: false; retryable: boolean; message: string; raw?: string },
  at = new Date().toISOString(),
): ReceiptRecord {
  if (outcome.ok) {
    // 重复受理（已受理后再次收到受理应答）只更新回执号与次数，不重复走 ACCEPT
    let next: ReceiptRecord = {
      ...receipt,
      attempts: receipt.attempts + 1,
      receipt_no: outcome.receiptNo,
      raw: outcome.raw ?? receipt.raw,
      last_error: null,
      updated_at: at,
    };
    if (next.state === '失败') {
      // 失败后重试：先回到提交中（失败 → 提交中），再走向已受理
      next = transitionReceipt(next, 'RETRY', at);
    }
    if (next.state === '提交中') {
      next = transitionReceipt(next, 'ACCEPT', at);
    }
    if (outcome.receiptState === 'completed' && next.state === '已受理') {
      next = transitionReceipt(next, 'COMPLETE', at);
    }
    return next;
  }
  return {
    ...receipt,
    state: '失败',
    attempts: receipt.attempts + 1,
    last_error: outcome.message,
    raw: outcome.raw ?? receipt.raw,
    updated_at: at,
  };
}
