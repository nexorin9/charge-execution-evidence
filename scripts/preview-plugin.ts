/**
 * Vite 开发中间件（仅 dev / 截图联调）：POST /__ws__/invoke → 主进程 IPC handler 表。
 *
 * 作用：本机拿不到 Electron 二进制时，用浏览器照样把主屏接上真实 WorkspaceService：
 *   - 同一组 registerIpcHandlers 通道（批次 / 事实单 / 切面 / 确认 / 写回 / 导出 / 源行回读 …）；
 *   - 写回走本地协议替身（不连院内系统）；
 *   - 预览库落在 data/preview/，首次请求前装配样例批次并确认前两条，便于界面直接看到混合状态；
 *   - 场景参数（?scenario=empty|error|loading）只用于截图三态，不改变桌面壳的真实通道语义。
 */
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

import { IPC_CHANNELS, ipcErr, type IpcResult } from '../src/shared/contracts';

interface Runtime {
  invoke: (channel: string, payload?: unknown) => Promise<IpcResult<unknown>>;
  close: () => void;
}

const BATCH = 'settlement_batch_001';

async function createRuntime(root: string): Promise<Runtime> {
  const { copyFileSync } = await import('node:fs');
  const { WorkspaceService } = await import('../src/main/workspace');
  const { registerIpcHandlers } = await import('../src/main/ipc');
  const { createStubWritebackFetch } = await import('./verify');

  const dataDir = join(root, 'data', 'preview');
  if (existsSync(dataDir)) rmSync(dataDir, { recursive: true, force: true });
  mkdirSync(dataDir, { recursive: true });
  const inboxDir = join(root, 'settlement-inbox');
  const batchDir = join(inboxDir, BATCH);
  if (!existsSync(batchDir)) mkdirSync(batchDir, { recursive: true });
  const inboxFile = join(batchDir, `${BATCH}.xlsx`);
  const sample = join(root, 'tests', 'samples', `${BATCH}.xlsx`);
  if (!existsSync(inboxFile) && existsSync(sample)) copyFileSync(sample, inboxFile);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CHARGE_INBOX_DIR: inboxDir,
    CHARGE_OUT_DIR: join(root, 'out'),
    CHARGE_DATA_DIR: dataDir,
    CHARGE_LOG_DIR: join(root, 'logs'),
    CHARGE_DB_PATH: join(dataDir, 'preview.sqlite'),
    INS_TASK_BASE_URL: 'http://ins-task.preview.local',
    INS_TASK_TOKEN: 'preview-stub-token',
    MODEL_BASE_URL: '',
    MODEL_API_KEY: '',
    MODEL_MODEL: '',
  };
  const service = new WorkspaceService({ env, cwd: root, fetchImpl: createStubWritebackFetch() });

  // 装配样例并确认前两条：主屏截图直接呈现「已确认 / 已装配 / 已拒判」混合状态
  if (service.listFacts(BATCH).length === 0) {
    service.assembleBatch(BATCH);
    const assembled = service.listFacts(BATCH).filter((fact) => fact.bind_state === '已装配').slice(0, 2).map((fact) => fact.charge_line.charge_line_id);
    if (assembled.length > 0) service.confirmBatch(BATCH, assembled, '医保办结算岗');
  }

  const handlers = new Map<string, (event: unknown, payload?: unknown) => unknown>();
  registerIpcHandlers({ handle: (channel, listener) => handlers.set(channel, listener) }, service);
  const invoke = async (channel: string, payload?: unknown): Promise<IpcResult<unknown>> => {
    const handler = handlers.get(channel);
    if (!handler) return ipcErr('E_UNKNOWN_CHANNEL', `预览通道不存在：${channel}`, '检查 IPC_CHANNELS 是否与主进程注册一致');
    return (await handler(null, payload)) as IpcResult<unknown>;
  };
  return { invoke, close: () => service.close() };
}

function readBody(req: import('node:http').IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const delay = (ms: number): Promise<void> => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));

export function previewApiPlugin(): Plugin {
  let runtimePromise: Promise<Runtime> | null = null;
  return {
    name: 'charge-preview-api',
    apply: 'serve',
    configureServer(server) {
      const root = resolve(server.config.root || process.cwd());
      const getRuntime = (): Promise<Runtime> => {
        if (!runtimePromise) runtimePromise = createRuntime(root);
        return runtimePromise;
      };
      server.httpServer?.on('close', () => {
        runtimePromise?.then((runtime) => runtime.close()).catch(() => undefined);
      });

      server.middlewares.use('/__ws__/invoke', (req, res) => {
        const respond = (status: number, body: unknown): void => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify(body));
        };
        if (req.method !== 'POST') {
          respond(405, ipcErr('E_PREVIEW_METHOD', '预览通道只接受 POST', '使用应用界面操作'));
          return;
        }
        void readBody(req)
          .then(async (raw) => {
            let parsed: { channel?: string; payload?: unknown; scenario?: string | null } = {};
            try {
              parsed = JSON.parse(raw || '{}') as typeof parsed;
            } catch {
              respond(400, ipcErr('E_PREVIEW_BODY', '预览通道请求体不是合法 JSON', '刷新页面重试'));
              return;
            }
            const channel = String(parsed.channel ?? '');
            const payload = parsed.payload;
            const scenario = parsed.scenario ?? null;
            if (scenario === 'loading') await delay(15000);
            const runtime = await getRuntime();
            if (scenario === 'empty' && channel === IPC_CHANNELS.listBatches) {
              respond(200, { ok: true, data: [] });
              return;
            }
            if (scenario === 'error' && channel === IPC_CHANNELS.listBatches) {
              respond(200, ipcErr('E_HTTP_401', 'HIS 返回 401：凭据已失效或被拒', '去「设置」更新 HIS_API_TOKEN 后重试；本批次已装配的行不会丢'));
              return;
            }
            respond(200, await runtime.invoke(channel, payload));
          })
          .catch((error) => {
            respond(500, ipcErr('E_PREVIEW_INTERNAL', `预览通道内部错误：${String((error as Error)?.message ?? error)}`, '查看 Vite 终端日志后重启 npm run dev'));
          });
      });
    },
  };
}
