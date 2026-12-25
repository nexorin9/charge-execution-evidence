/**
 * 预加载脚本：只暴露一条窄 IPC 通道（invoke）与平台标识，不暴露 Node 能力。
 * 渲染层拿不到 fs / 数据库 / 环境变量 / 凭据。
 */
import { contextBridge, ipcRenderer } from 'electron';

import type { EvidenceBridge, IpcChannel, IpcResult } from '../shared/contracts';

const bridge: EvidenceBridge = {
  invoke: async <T = unknown>(channel: IpcChannel, payload?: unknown): Promise<IpcResult<T>> => {
    return (await ipcRenderer.invoke(channel, payload)) as IpcResult<T>;
  },
  platform: process.platform,
};

contextBridge.exposeInMainWorld('evidenceAPI', bridge);
