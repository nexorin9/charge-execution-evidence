/**
 * Electron 桌面壳（任务 13）：无 Electron 二进制环境下的替身验证。
 * 覆盖：托盘菜单模板（纯函数）/ 投递目录监听（真实 fs.watch + 防抖）/ 定时拉取调度（指数退避）/
 * 主进程接线静态走查。窗口与托盘图标的真实弹出属未实连范围（见 README 与 progress.txt）。
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PullScheduler } from '../src/main/scheduler';
import { buildTrayMenuTemplate } from '../src/main/tray-menu';
import { InboxWatcher } from '../src/main/watcher';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'electron-shell-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  vi.useRealTimers();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const waitFor = async (predicate: () => boolean, timeoutMs = 3000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolveWait) => setTimeout(resolveWait, 25));
  }
  throw new Error('等待条件超时');
};

describe('桌面壳 · 托盘菜单', () => {
  it('菜单项齐备（状态标题 / 打开主窗口 / 立即装配当前批次 / 打开投递目录 / 退出），点击路由到对应处理器', () => {
    const calls: string[] = [];
    const handlers = {
      showWindow: () => calls.push('show'),
      assembleNow: () => calls.push('assemble'),
      openInbox: () => calls.push('inbox'),
      quit: () => calls.push('quit'),
    };
    const template = buildTrayMenuTemplate('批次 settlement_batch_001 已装配', handlers);
    const labels = template.map((item) => ('label' in item ? item.label : '---'));
    expect(labels).toEqual([
      '医保费用执行举证 · 批次 settlement_batch_001 已装配',
      '---',
      '打开主窗口',
      '立即装配当前批次',
      '打开投递目录',
      '---',
      '退出',
    ]);
    for (const item of template) {
      if ('click' in item && item.click) (item.click as () => void)();
    }
    expect(calls).toEqual(['show', 'show', 'assemble', 'inbox', 'quit']);
    expect(template.filter((item) => !('label' in item))).toHaveLength(2);
  });
});

describe('桌面壳 · 投递目录监听', () => {
  it('新批次文件落入 settlement-inbox/<批次号>/ 后触发装配回调（防抖后按批次去重）', async () => {
    const inbox = join(makeTempDir(), 'settlement-inbox');
    const batchDir = join(inbox, 'settlement_batch_001');
    mkdirSync(batchDir, { recursive: true });
    const received: string[] = [];
    const watcher = new InboxWatcher({ inboxDir: inbox, debounceMs: 60, onBatchReady: (batchNo) => received.push(batchNo) });
    watcher.start();
    expect(watcher.isRunning()).toBe(true);
    writeFileSync(join(batchDir, 'settlement_batch_001.xlsx'), 'fake-xlsx-content', 'utf8');
    await waitFor(() => received.includes('settlement_batch_001'));
    expect(received.filter((no) => no === 'settlement_batch_001')).toHaveLength(1);
    // 临时锁文件不触发装配
    writeFileSync(join(batchDir, '~$settlement_batch_001.xlsx'), 'lock', 'utf8');
    await new Promise((resolveWait) => setTimeout(resolveWait, 180));
    expect(received).toEqual(['settlement_batch_001']);
    watcher.stop();
    expect(watcher.isRunning()).toBe(false);
  });

  it('投递目录不存在时 start 不抛错，stop 幂等', () => {
    const watcher = new InboxWatcher({ inboxDir: join(makeTempDir(), 'missing'), onBatchReady: () => undefined });
    expect(() => watcher.start()).not.toThrow();
    expect(watcher.isRunning()).toBe(true);
    watcher.stop();
    watcher.stop();
    expect(watcher.isRunning()).toBe(false);
  });
});

describe('桌面壳 · 定时拉取调度与退避', () => {
  it('成功按正常间隔调度；失败指数退避 2x → 4x → 8x → 10x 封顶；恢复后回到正常间隔', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-10T00:00:00Z'));
    let fail = false;
    let pullCalls = 0;
    const statuses: Array<{ failures: number; next: number | null; error: string | null }> = [];
    const scheduler = new PullScheduler({
      intervalMs: 1000,
      pull: async () => {
        pullCalls += 1;
        if (fail) throw new Error('HIS 不可达');
        return { batches: 1 };
      },
      onStatus: (status) => statuses.push({ failures: status.consecutiveFailures, next: status.nextRunAt, error: status.lastError }),
      now: () => Date.now(),
    });
    const t0 = Date.now();
    scheduler.start();
    expect(scheduler.getStatus()).toMatchObject({ running: true, nextRunAt: t0 + 1000, consecutiveFailures: 0 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(pullCalls).toBe(1);
    expect(scheduler.getStatus()).toMatchObject({ consecutiveFailures: 0, lastError: null, lastSuccessAt: t0 + 1000, nextRunAt: t0 + 2000 });

    // 连续失败：退避 2x / 4x / 8x / 10x
    fail = true;
    await vi.advanceTimersByTimeAsync(1000); // t=2000, 第 1 次失败
    expect(scheduler.getStatus()).toMatchObject({ consecutiveFailures: 1, lastError: 'HIS 不可达', nextRunAt: t0 + 2000 + 2000 });
    await vi.advanceTimersByTimeAsync(2000); // t=4000, 第 2 次失败
    expect(scheduler.getStatus()).toMatchObject({ consecutiveFailures: 2, nextRunAt: t0 + 4000 + 4000 });
    await vi.advanceTimersByTimeAsync(4000); // t=8000, 第 3 次失败
    expect(scheduler.getStatus()).toMatchObject({ consecutiveFailures: 3, nextRunAt: t0 + 8000 + 8000 });
    await vi.advanceTimersByTimeAsync(8000); // t=16000, 第 4 次失败 → 16x 被 10x 封顶
    expect(scheduler.getStatus()).toMatchObject({ consecutiveFailures: 4, nextRunAt: t0 + 16000 + 10000 });

    // 恢复：回到正常间隔，错误清空
    fail = false;
    await vi.advanceTimersByTimeAsync(10000); // t=26000 成功
    expect(scheduler.getStatus()).toMatchObject({ consecutiveFailures: 0, lastError: null, lastSuccessAt: t0 + 26000, nextRunAt: t0 + 27000 });
    expect(pullCalls).toBe(6);
    // 状态可见：每次调度都回调 onStatus
    expect(statuses.length).toBeGreaterThanOrEqual(6);
    expect(statuses.some((item) => item.failures === 1 && item.error === 'HIS 不可达')).toBe(true);
    scheduler.stop();
    expect(scheduler.getStatus().running).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(pullCalls).toBe(6);
  });
});

describe('桌面壳 · 主进程接线走查', () => {
  it('主进程入口挂齐 IPC / 托盘 / 监听 / 调度 / 退出确认；预加载只暴露窄桥', () => {
    const root = process.cwd();
    const main = readFileSync(resolve(root, 'src/main/index.ts'), 'utf8');
    for (const token of ['registerIpcHandlers', 'new WorkspaceService', 'createAppTray', 'new InboxWatcher', 'new PullScheduler', 'confirmQuitWithPending', 'requestSingleInstanceLock', 'dist/renderer/index.html', "preload: join(app.getAppPath(), 'dist', 'main', 'preload.cjs')", 'window-all-closed']) {
      expect(main, token).toContain(token);
    }
    const preload = readFileSync(resolve(root, 'src/main/preload.ts'), 'utf8');
    expect(preload).toContain("contextBridge.exposeInMainWorld('evidenceAPI', bridge)");
    expect(preload).not.toContain('contextIsolation: true'); // 隔离开关在主进程窗口配置里
    expect(preload).not.toMatch(/require\(['"]node:fs/);
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { main: string; scripts: Record<string, string> };
    expect(pkg.main).toBe('dist/main/index.js');
    // 开发态先 esbuild 打包主进程再拉起 Electron；生产构建把类型检查、主进程打包、渲染层构建串起来
    expect(pkg.scripts['dev:electron']).toBe('tsx scripts/build-main.ts && electron .');
    expect(pkg.scripts['build']).toBe('tsc -p tsconfig.json --noEmit && tsx scripts/build-main.ts && vite build');
    expect(pkg.scripts['build:main']).toBe('tsx scripts/build-main.ts');
    // 窗口安全选项：上下文隔离开、Node 集成关、外链走系统浏览器
    expect(main).toContain('contextIsolation: true');
    expect(main).toContain('nodeIntegration: false');
    expect(main).toContain('setWindowOpenHandler');
  });
});
