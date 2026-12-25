/**
 * 绑定状态机（任务 28）：未装配 → 已装配 → 待人工确认 → 已确认 → 已写回。
 *
 * 旁支：写回失败（可重试）/ 已拒判 / 已撤回。
 * 硬约束：
 *  - CONFIRM 是唯一能从「待人工确认」推进到「已确认」的事件；
 *  - 模型事件 MODEL_SUGGEST 最多推进到「待人工确认」，不能触发 CONFIRM；
 *  - 非法迁移（未确认直接写回、已撤回再确认、已写回再改绑定）抛错并返回审计记录。
 */
import type { BindState } from './types';

export type StateEvent =
  | 'ASSEMBLE'
  | 'MODEL_SUGGEST'
  | 'NEED_CONFIRM'
  | 'CONFIRM'
  | 'REJECT'
  | 'WRITEBACK_OK'
  | 'WRITEBACK_FAIL'
  | 'RETRY_WRITEBACK'
  | 'WITHDRAW';

interface TransitionRule {
  from: BindState;
  to: BindState;
  event: StateEvent;
}

const TRANSITIONS: TransitionRule[] = [
  { from: '未装配', to: '已装配', event: 'ASSEMBLE' },
  { from: '已装配', to: '待人工确认', event: 'NEED_CONFIRM' },
  { from: '已装配', to: '待人工确认', event: 'MODEL_SUGGEST' },
  { from: '未装配', to: '待人工确认', event: 'MODEL_SUGGEST' },
  { from: '待人工确认', to: '待人工确认', event: 'MODEL_SUGGEST' },
  { from: '待人工确认', to: '已确认', event: 'CONFIRM' },
  { from: '未装配', to: '已拒判', event: 'REJECT' },
  { from: '已装配', to: '已拒判', event: 'REJECT' },
  { from: '待人工确认', to: '已拒判', event: 'REJECT' },
  { from: '已确认', to: '已写回', event: 'WRITEBACK_OK' },
  { from: '已确认', to: '写回失败', event: 'WRITEBACK_FAIL' },
  { from: '写回失败', to: '写回失败', event: 'WRITEBACK_FAIL' },
  { from: '写回失败', to: '已确认', event: 'RETRY_WRITEBACK' },
  { from: '写回失败', to: '已写回', event: 'WRITEBACK_OK' },
  { from: '已确认', to: '已撤回', event: 'WITHDRAW' },
  { from: '写回失败', to: '已撤回', event: 'WITHDRAW' },
];

export interface TransitionAudit {
  event: StateEvent;
  from: BindState;
  to: BindState | null;
  operator: string;
  at: string;
  reason?: string;
}

export interface TransitionResult {
  from: BindState;
  to: BindState;
  event: StateEvent;
  audit: TransitionAudit;
}

export class IllegalTransitionError extends Error {
  readonly code = 'E_ILLEGAL_TRANSITION';
  constructor(
    message: string,
    readonly audit: TransitionAudit,
  ) {
    super(message);
    this.name = 'IllegalTransitionError';
  }
}

/** 允许由模型事件推进（不变量：模型事件永不产出已确认 / 已写回） */
export function isModelEvent(event: StateEvent): boolean {
  return event === 'MODEL_SUGGEST';
}

export interface TransitionMeta {
  operator?: string;
  now?: string;
  reason?: string;
}

/** 执行一次状态迁移；非法迁移抛 IllegalTransitionError（含审计记录） */
export function transition(state: BindState, event: StateEvent, meta: TransitionMeta = {}): TransitionResult {
  const operator = meta.operator ?? 'system';
  const at = meta.now ?? new Date().toISOString();
  const rule = TRANSITIONS.find((item) => item.from === state && item.event === event);
  if (!rule) {
    const audit: TransitionAudit = {
      event,
      from: state,
      to: null,
      operator,
      at,
      reason: meta.reason ?? `非法迁移：${state} --${event}--> 不允许`,
    };
    throw new IllegalTransitionError(`非法状态迁移：${state} 不能通过 ${event} 推进（${meta.reason ?? '无说明'}）`, audit);
  }
  if (isModelEvent(event) && (rule.to === '已确认' || rule.to === '已写回')) {
    throw new IllegalTransitionError('模型事件无权推进到已确认 / 已写回', {
      event,
      from: state,
      to: null,
      operator,
      at,
      reason: '模型事件只能推进到待人工确认',
    });
  }
  return {
    from: state,
    to: rule.to,
    event,
    audit: { event, from: state, to: rule.to, operator, at, reason: meta.reason },
  };
}

/** 是否合法迁移（不抛错版本） */
export function canTransition(state: BindState, event: StateEvent): boolean {
  return TRANSITIONS.some((item) => item.from === state && item.event === event);
}

/** 允许事件清单（界面按钮禁用态用） */
export function allowedEvents(state: BindState): StateEvent[] {
  return TRANSITIONS.filter((item) => item.from === state).map((item) => item.event);
}

/** 某状态是否为已确认后的不可静默改写状态 */
export function isLockedAfterConfirm(state: BindState): boolean {
  return state === '已确认' || state === '已写回' || state === '写回失败';
}
