/**
 * 投递目录监听（任务 13）：监听 settlement-inbox/<batch_no>/ 新批次文件就绪事件。
 * 新文件落稳（防抖 300ms）后触发装配回调并广播事件；可单测（不依赖 Electron）。
 */
import { existsSync, readdirSync, statSync, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';

export interface WatcherOptions {
  inboxDir: string;
  /** 文件就绪后的回调（批次号） */
  onBatchReady: (batchNo: string) => void;
  debounceMs?: number;
}

export class InboxWatcher {
  private watchers: FSWatcher[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending = new Set<string>();
  private readonly lastSignatures = new Map<string, string>();
  private running = false;

  constructor(private readonly options: WatcherOptions) {}

  private schedule(batchNo: string): void {
    this.pending.add(batchNo);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const batches = [...this.pending];
      this.pending.clear();
      for (const batch of batches) {
        // 同一批文件集合（文件名 + 大小 + 修改时间）只触发一次回调，避免 fs.watch 抖动重复装配
        const signature = this.signatureOf(batch);
        if (!signature || this.lastSignatures.get(batch) === signature) continue;
        this.lastSignatures.set(batch, signature);
        this.options.onBatchReady(batch);
      }
    }, this.options.debounceMs ?? 300);
  }

  /** 批次目录就绪文件签名；无就绪文件返回空串 */
  private signatureOf(batchNo: string): string {
    const dir = join(this.options.inboxDir, batchNo);
    try {
      return readdirSync(dir)
        .filter((file) => /\.(xlsx|csv)$/i.test(file) && !file.startsWith('~$'))
        .sort()
        .map((file) => {
          const stat = statSync(join(dir, file));
          return `${file}:${stat.size}:${stat.mtimeMs}`;
        })
        .join('|');
    } catch {
      return '';
    }
  }

  private scanAll(): void {
    if (!existsSync(this.options.inboxDir)) return;
    for (const name of readdirSync(this.options.inboxDir)) {
      const dir = join(this.options.inboxDir, name);
      if (!statSync(dir).isDirectory()) continue;
      const files = readdirSync(dir).filter((file) => /\.(xlsx|csv)$/i.test(file) && !file.startsWith('~$'));
      if (files.length > 0) this.schedule(name);
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    if (!existsSync(this.options.inboxDir)) return;
    this.watchers.push(
      watch(this.options.inboxDir, { persistent: false }, () => {
        this.scanAll();
      }),
    );
    for (const name of readdirSync(this.options.inboxDir)) {
      const dir = join(this.options.inboxDir, name);
      if (!statSync(dir).isDirectory()) continue;
      try {
        const hasReadyFile = (): boolean => {
          try {
            return readdirSync(dir).some((file) => /\.(xlsx|csv)$/i.test(file) && !file.startsWith('~$'));
          } catch {
            return false;
          }
        };
        this.watchers.push(
          watch(dir, { persistent: false }, () => {
            // 只对「有就绪清单文件」的变化调度：临时锁文件（~$xxx.xlsx）或删除文件不触发装配
            if (hasReadyFile()) this.schedule(name);
          }),
        );
      } catch {
        // 子目录在扫描间隙被移除：忽略该目录
      }
    }
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    for (const watcher of this.watchers) watcher.close();
    this.watchers = [];
  }

  isRunning(): boolean {
    return this.running;
  }
}
