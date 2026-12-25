/**
 * 系统托盘（任务 13）：打开窗口 / 立即装配 / 打开投递目录 / 退出；托盘提示反映当前批次状态。
 * 菜单模板构建为纯函数，便于在无 Electron 环境下单测。
 */
import { app, Menu, nativeImage, shell, Tray, dialog } from 'electron';
import type { BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export { buildTrayMenuTemplate } from './tray-menu';
export type { TrayHandlers, TrayMenuItemSpec } from './tray-menu';
import { buildTrayMenuTemplate, type TrayHandlers } from './tray-menu';

function resolveIcon(): Electron.NativeImage {
  const candidates = [
    join(app.getAppPath(), 'assets', 'icon.png'),
    join(process.cwd(), 'assets', 'icon.png'),
    join(process.resourcesPath ?? '', 'assets', 'icon.png'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const image = nativeImage.createFromPath(candidate);
      if (!image.isEmpty()) return image.resize({ width: 16, height: 16 });
    }
  }
  return nativeImage.createEmpty();
}

export interface AppTray {
  tray: Tray;
  setStatus: (statusText: string) => void;
  destroy: () => void;
}

export function createAppTray(handlers: TrayHandlers, initialStatus = '准备就绪'): AppTray {
  const tray = new Tray(resolveIcon());
  const refresh = (statusText: string): void => {
    tray.setToolTip(`医保费用执行举证 · ${statusText}`);
    tray.setContextMenu(Menu.buildFromTemplate(buildTrayMenuTemplate(statusText, handlers) as Electron.MenuItemConstructorOptions[]));
  };
  refresh(initialStatus);
  tray.on('double-click', handlers.showWindow);
  return {
    tray,
    setStatus: refresh,
    destroy: () => tray.destroy(),
  };
}

/** 退出确认：有待确认绑定时阻止静默退出 */
export async function confirmQuitWithPending(win: BrowserWindow | null, pendingCount: number): Promise<boolean> {
  if (pendingCount <= 0) return true;
  const options: Electron.MessageBoxOptions = {
    type: 'warning',
    buttons: ['返回继续处理', '仍然退出'],
    defaultId: 0,
    cancelId: 0,
    title: '还有待确认的费用事实单',
    message: `当前还有 ${pendingCount} 条待人工确认的费用行`,
    detail: '退出后进度已保存在本地数据库，下次打开可继续；已确认未写回的结论不会丢。',
  };
  const result = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
  return result.response === 1;
}

export function openPathInShell(path: string): void {
  void shell.openPath(path);
}
