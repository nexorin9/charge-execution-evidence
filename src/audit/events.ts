/**
 * 批次事件广播（任务 44）：改写源产品 pubSubServiceInterface 的 subscribe / _broadcastEvent / debounce 语义。
 * 事件驱动窗口与托盘状态：批次装配完成 / 失败 / 单条拒判 / 确认 / 写回成功 / 写回失败。
 */
export type BatchEventType =
  | 'batch.assembled'
  | 'batch.failed'
  | 'fact.rejected'
  | 'fact.confirmed'
  | 'writeback.succeeded'
  | 'writeback.failed';

export interface BatchEvent {
  type: BatchEventType;
  batch_no: string;
  charge_line_id?: string;
  payload: Record<string, unknown>;
  at: string;
}

export type EventHandler = (event: BatchEvent) => void;

export class EventBus {
  private readonly handlers = new Map<string, Set<EventHandler>>();

  /** 订阅某类事件或全部（'*'）；返回取消订阅函数 */
  subscribe(type: BatchEventType | '*', handler: EventHandler): () => void {
    const set = this.handlers.get(type) ?? new Set<EventHandler>();
    set.add(handler);
    this.handlers.set(type, set);
    return () => {
      set.delete(handler);
    };
  }

  /** 广播事件：同步通知所有订阅者（订阅者抛错不影响其他订阅者） */
  broadcast(event: Omit<BatchEvent, 'at'> & { at?: string }): BatchEvent {
    const full: BatchEvent = { ...event, at: event.at ?? new Date().toISOString() };
    for (const type of [event.type, '*']) {
      const set = this.handlers.get(type);
      if (!set) continue;
      for (const handler of set) {
        try {
          handler(full);
        } catch {
          // 单个订阅者失败不阻断广播
        }
      }
    }
    return full;
  }

  /** 防抖包装：同一 key 在 waitMs 内合并为最后一次（debounce 语义） */
  debounce<P extends unknown[]>(key: string, waitMs: number, fn: (...args: P) => void): (...args: P) => void {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timers = this.debounceTimers;
    return (...args: P) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timers.delete(key);
        fn(...args);
      }, waitMs);
      timers.set(key, timer);
    };
  }

  private readonly debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

  subscriberCount(type: BatchEventType | '*'): number {
    return this.handlers.get(type)?.size ?? 0;
  }
}
