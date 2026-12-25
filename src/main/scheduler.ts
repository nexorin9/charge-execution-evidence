/**
 * 定时拉取调度（任务 13）：按 CHARGE_PULL_INTERVAL_MS 周期从 HIS 拉取未结批次；
 * 失败按指数退避重试，状态通过 onStatus 暴露给托盘与窗口（状态可见，不静默）。
 */
export interface SchedulerStatus {
  running: boolean;
  consecutiveFailures: number;
  nextRunAt: number | null;
  lastError: string | null;
  lastSuccessAt: number | null;
}

export interface SchedulerOptions {
  intervalMs: number;
  /** 拉取动作；抛错视为失败 */
  pull: () => Promise<{ batches: number } | void>;
  onStatus?: (status: SchedulerStatus) => void;
  now?: () => number;
}

export class PullScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private status: SchedulerStatus = { running: false, consecutiveFailures: 0, nextRunAt: null, lastError: null, lastSuccessAt: null };
  private readonly now: () => number;

  constructor(private readonly options: SchedulerOptions) {
    this.now = options.now ?? Date.now;
  }

  getStatus(): SchedulerStatus {
    return { ...this.status };
  }

  private emit(): void {
    this.options.onStatus?.({ ...this.status });
  }

  private schedule(delayMs: number): void {
    if (!this.status.running) return;
    this.status.nextRunAt = this.now() + delayMs;
    this.emit();
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.runOnce();
    }, delayMs);
  }

  start(): void {
    if (this.status.running) return;
    this.status.running = true;
    this.schedule(this.options.intervalMs);
  }

  stop(): void {
    this.status.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.emit();
  }

  /** 执行一次拉取：成功回到正常间隔；失败指数退避（以正常间隔为基数，上限 10 倍） */
  async runOnce(): Promise<void> {
    try {
      await this.options.pull();
      this.status.consecutiveFailures = 0;
      this.status.lastError = null;
      this.status.lastSuccessAt = this.now();
      this.emit();
      this.schedule(this.options.intervalMs);
    } catch (error) {
      this.status.consecutiveFailures += 1;
      this.status.lastError = String((error as Error)?.message ?? error);
      this.emit();
      const backoff = Math.min(this.options.intervalMs * 10, this.options.intervalMs * 2 ** this.status.consecutiveFailures);
      this.schedule(backoff);
    }
  }
}
