/**
 * 浏览器预览桥（仅开发 / 截图环境使用）：把渲染层的 invoke 转成 POST /__ws__/invoke。
 * 服务端由 Vite 开发中间件承接（scripts/preview-plugin.ts），复用与桌面壳相同的一组
 * 主进程 IPC handler 与真实 WorkspaceService —— 不是另写一套假数据。
 */
import type { EvidenceBridge, IpcChannel, IpcResult } from '../shared/contracts';

/** 从地址栏读预览场景：?scenario=empty|error|loading（缺省为真实样例批次） */
export function readPreviewScenario(search = typeof location !== 'undefined' ? location.search : ''): string | null {
  const params = new URLSearchParams(search);
  return params.get('scenario');
}

export function createHttpPreviewBridge(): EvidenceBridge {
  return {
    platform: 'web-preview',
    invoke: async <T = unknown>(channel: IpcChannel, payload?: unknown): Promise<IpcResult<T>> => {
      const scenario = readPreviewScenario();
      try {
        const response = await fetch('/__ws__/invoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ channel, payload, scenario }),
        });
        if (!response.ok) {
          return { ok: false, error: { code: 'E_PREVIEW_HTTP', message: `预览通道返回 HTTP ${response.status}`, action: '确认 Vite 开发服务器已启动（npm run dev）' } };
        }
        return (await response.json()) as IpcResult<T>;
      } catch (error) {
        return { ok: false, error: { code: 'E_PREVIEW_NETWORK', message: String((error as Error)?.message ?? error), action: '确认 Vite 开发服务器已启动（npm run dev）' } };
      }
    },
  };
}
