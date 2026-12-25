/**
 * 绑定状态机（任务 28）：合法链 + 非法迁移拦截 + 审计记录。
 */
import { describe, expect, it } from 'vitest';
import {
  IllegalTransitionError,
  allowedEvents,
  canTransition,
  isLockedAfterConfirm,
  isModelEvent,
  transition,
} from '../src/core/stateMachine';

const at = '2024-11-05T10:00:00+08:00';

describe('合法迁移链', () => {
  it('未装配 → 已装配 → 待人工确认 → 已确认 → 已写回（每步带审计记录）', () => {
    const steps: Array<[Parameters<typeof transition>[0], Parameters<typeof transition>[1], string]> = [
      ['未装配', 'ASSEMBLE', '已装配'],
      ['已装配', 'NEED_CONFIRM', '待人工确认'],
      ['待人工确认', 'CONFIRM', '已确认'],
      ['已确认', 'WRITEBACK_OK', '已写回'],
    ];
    let state: Parameters<typeof transition>[0] = '未装配';
    for (const [, event, expected] of steps) {
      const result = transition(state, event, { operator: '医保办-张', now: at, reason: '单测' });
      expect(result.to).toBe(expected);
      expect(result.from).toBe(state);
      expect(result.audit).toMatchObject({ event, from: state, to: expected, operator: '医保办-张', at, reason: '单测' });
      state = result.to;
    }
    expect(state).toBe('已写回');
  });

  it('写回失败可重试：已确认 → 写回失败 →（RETRY_WRITEBACK）→ 已确认 → 已写回', () => {
    const failedState = transition('已确认', 'WRITEBACK_FAIL', { now: at });
    expect(failedState.to).toBe('写回失败');
    expect(failedState.audit.event).toBe('WRITEBACK_FAIL');
    expect(transition('写回失败', 'RETRY_WRITEBACK', { now: at }).to).toBe('已确认');
    expect(transition('写回失败', 'WRITEBACK_OK', { now: at }).to).toBe('已写回');
    expect(transition('写回失败', 'WRITEBACK_FAIL', { now: at }).to).toBe('写回失败');
  });

  it('确认后可撤回，写回失败也可撤回；已装配可拒判', () => {
    expect(transition('已确认', 'WITHDRAW', { now: at }).to).toBe('已撤回');
    expect(transition('写回失败', 'WITHDRAW', { now: at }).to).toBe('已撤回');
    expect(transition('未装配', 'REJECT', { now: at }).to).toBe('已拒判');
    expect(transition('已装配', 'REJECT', { now: at }).to).toBe('已拒判');
    expect(transition('待人工确认', 'REJECT', { now: at }).to).toBe('已拒判');
  });

  it('模型事件最多推进到待人工确认，且可重复给出建议', () => {
    expect(isModelEvent('MODEL_SUGGEST')).toBe(true);
    expect(isModelEvent('CONFIRM')).toBe(false);
    expect(transition('未装配', 'MODEL_SUGGEST', { now: at }).to).toBe('待人工确认');
    expect(transition('已装配', 'MODEL_SUGGEST', { now: at }).to).toBe('待人工确认');
    expect(transition('待人工确认', 'MODEL_SUGGEST', { now: at }).to).toBe('待人工确认');
  });
});

describe('非法迁移拦截', () => {
  it('未确认直接写回：抛 IllegalTransitionError，带 E_ILLEGAL_TRANSITION 与审计记录', () => {
    let caught: IllegalTransitionError | null = null;
    try {
      transition('待人工确认', 'WRITEBACK_OK', { operator: '系统', now: at });
    } catch (error) {
      caught = error as IllegalTransitionError;
    }
    expect(caught).toBeInstanceOf(IllegalTransitionError);
    expect(caught!.code).toBe('E_ILLEGAL_TRANSITION');
    expect(caught!.audit.from).toBe('待人工确认');
    expect(caught!.audit.to).toBeNull();
    expect(caught!.audit.event).toBe('WRITEBACK_OK');
    expect(caught!.audit.operator).toBe('系统');
    expect(caught!.audit.at).toBe(at);
    expect(caught!.audit.reason).toContain('非法迁移');
  });

  const illegal: Array<[Parameters<typeof transition>[0], Parameters<typeof transition>[1]]> = [
    ['未装配', 'CONFIRM'],
    ['已装配', 'CONFIRM'],
    ['已装配', 'WRITEBACK_OK'],
    ['已拒判', 'CONFIRM'],
    ['已撤回', 'CONFIRM'],
    ['已撤回', 'WRITEBACK_OK'],
    ['已写回', 'WITHDRAW'],
    ['已写回', 'MODEL_SUGGEST'],
    ['已写回', 'CONFIRM'],
    ['已写回', 'REJECT'],
    ['已确认', 'MODEL_SUGGEST'],
    ['已拒判', 'ASSEMBLE'],
  ];

  for (const [state, event] of illegal) {
    it(`${state} --${event}--> 被拦截`, () => {
      expect(canTransition(state, event)).toBe(false);
      expect(() => transition(state, event, { now: at })).toThrow(IllegalTransitionError);
    });
  }

  it('只有待人工确认可 CONFIRM；CONFIRM 是唯一进入已确认的确定性事件', () => {
    for (const state of ['未装配', '已装配', '已确认', '已写回', '写回失败', '已拒判', '已撤回'] as const) {
      expect(canTransition(state, 'CONFIRM')).toBe(false);
    }
    expect(canTransition('待人工确认', 'CONFIRM')).toBe(true);
  });

  it('allowedEvents 与 isLockedAfterConfirm 供界面禁用态使用', () => {
    expect(allowedEvents('待人工确认')).toEqual(expect.arrayContaining(['CONFIRM', 'MODEL_SUGGEST', 'REJECT']));
    expect(allowedEvents('已拒判')).toEqual([]);
    expect(allowedEvents('已写回')).toEqual([]);
    expect(isLockedAfterConfirm('已确认')).toBe(true);
    expect(isLockedAfterConfirm('写回失败')).toBe(true);
    expect(isLockedAfterConfirm('待人工确认')).toBe(false);
  });
});
