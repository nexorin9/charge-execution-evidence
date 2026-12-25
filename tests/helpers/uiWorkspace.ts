/**
 * 界面接线测试用：真实 WorkspaceService + 真实 IPC handler 表的进程内桥。
 * 每个用例在临时目录里起一份自己的工作区（SQLite 用内存库或临时文件），
 * 渲染层 / 控制器调用走的通道名、入参、返回都与桌面壳完全一致。
 */
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { registerIpcHandlers } from '../../src/main/ipc';
import { WorkspaceService } from '../../src/main/workspace';
import type { EvidenceBridge, IpcChannel, IpcResult } from '../../src/shared/contracts';
import { createStubWritebackFetch } from '../../scripts/verify';

export interface WorkspaceFixture {
  service: WorkspaceService;
  bridge: EvidenceBridge;
  cwd: string;
  batchNo: string;
  cleanup: () => void;
}

export interface FixtureOptions {
  /** 只复制指定样例（默认 001 xlsx + 002 csv） */
  copySamples?: boolean;
  fetchImpl?: typeof fetch;
}

export function makeWorkspaceFixture(options: FixtureOptions = {}): WorkspaceFixture {
  const cwd = mkdtempSync(join(tmpdir(), 'ui-ws-'));
  const samplesDir = join(cwd, 'tests', 'samples');
  mkdirSync(samplesDir, { recursive: true });
  if (options.copySamples !== false) {
    const repoRoot = process.cwd();
    copyFileSync(resolve(repoRoot, 'tests', 'samples', 'settlement_batch_001.xlsx'), join(samplesDir, 'settlement_batch_001.xlsx'));
    copyFileSync(resolve(repoRoot, 'tests', 'samples', 'settlement_batch_002.csv'), join(samplesDir, 'settlement_batch_002.csv'));
  }
  for (const sub of ['settlement-inbox', 'out', 'data', 'logs']) mkdirSync(join(cwd, sub), { recursive: true });
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CHARGE_INBOX_DIR: join(cwd, 'settlement-inbox'),
    CHARGE_OUT_DIR: join(cwd, 'out'),
    CHARGE_DATA_DIR: join(cwd, 'data'),
    CHARGE_LOG_DIR: join(cwd, 'logs'),
    CHARGE_DB_PATH: join(cwd, 'data', 'ui-test.sqlite'),
    INS_TASK_BASE_URL: 'http://ins-task.ui-test.local',
    INS_TASK_TOKEN: 'ui-test-stub-token',
    MODEL_BASE_URL: '',
    MODEL_API_KEY: '',
    MODEL_MODEL: '',
  };
  const service = new WorkspaceService({ env, cwd, fetchImpl: options.fetchImpl ?? createStubWritebackFetch() });
  const handlers = new Map<string, (event: unknown, payload?: unknown) => unknown>();
  registerIpcHandlers({ handle: (channel, listener) => handlers.set(channel, listener) }, service);
  const bridge: EvidenceBridge = {
    platform: 'test-in-process',
    invoke: async <T = unknown>(channel: IpcChannel, payload?: unknown): Promise<IpcResult<T>> => {
      const handler = handlers.get(channel);
      if (!handler) {
        return { ok: false, error: { code: 'E_UNKNOWN_CHANNEL', message: `未注册的通道：${channel}`, action: '检查 IPC_CHANNELS' } };
      }
      return (await handler(null, payload)) as IpcResult<T>;
    },
  };
  const cleanup = (): void => {
    try {
      service.close();
    } catch {
      /* 已关闭 */
    }
    rmSync(cwd, { recursive: true, force: true });
  };
  return { service, bridge, cwd, batchNo: 'settlement_batch_001', cleanup };
}

/** 轻量假桥：记录每次调用，按 handler 表回应（用于分页 / 批量确认 / 部分失败等构造场景） */
export interface RecordingBridge extends EvidenceBridge {
  calls: Array<{ channel: string; payload: unknown }>;
}

export function makeRecordingBridge(handlers: Partial<Record<IpcChannel, (payload: never) => unknown | Promise<unknown>>>): RecordingBridge {
  const calls: Array<{ channel: string; payload: unknown }> = [];
  return {
    platform: 'test-fake',
    calls,
    invoke: async <T = unknown>(channel: IpcChannel, payload?: unknown): Promise<IpcResult<T>> => {
      calls.push({ channel, payload });
      const handler = handlers[channel];
      if (!handler) return { ok: false, error: { code: 'E_UNKNOWN_CHANNEL', message: `假桥未实现：${channel}`, action: '补齐假桥' } };
      const data = await (handler as (input: unknown) => unknown)(payload);
      return { ok: true, data: data as T };
    },
  };
}
