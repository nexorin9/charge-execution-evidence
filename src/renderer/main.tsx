/**
 * 渲染进程入口（Electron 27 + React 18 + Vite 5）。
 *
 * 桌面壳（主进程 / 托盘 / 目录监听）见任务 13；本入口只负责把主屏骨架挂到窗口。
 * 开发期用 `npm run dev` 起 Vite 开发服务器；打包期由 electron-builder 加载
 * `dist/renderer/index.html`。
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { ConnectedApp } from '../ui/ConnectedApp';
import { createHttpPreviewBridge } from '../ui/previewBridge';
import '../ui/styles/app.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('渲染进程挂载点缺失：页面里找不到 #root');
}

// 桌面壳由预加载脚本注入 window.evidenceAPI；无 Electron 二进制的开发 / 截图环境走
// Vite 开发中间件（/__ws__/invoke），它复用同一组主进程 IPC handler，仅用于界面联调。
const injected = (window as unknown as { evidenceAPI?: import('../shared/contracts').EvidenceBridge }).evidenceAPI;
const bridge = injected ?? (import.meta.env.DEV ? createHttpPreviewBridge() : undefined);

createRoot(container).render(
  <StrictMode>
    <ConnectedApp bridge={bridge} />
  </StrictMode>,
);
