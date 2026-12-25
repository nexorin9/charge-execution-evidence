/**
 * 托盘菜单模板（纯函数，不依赖 Electron 运行时，便于单测与静态走查）。
 * 菜单项：打开主窗口 / 立即装配当前批次 / 打开投递目录 / 退出；首项标题带当前状态文案。
 */
export interface TrayHandlers {
  showWindow: () => void;
  assembleNow: () => void;
  openInbox: () => void;
  quit: () => void;
}

export interface TrayMenuItemSpec {
  label: string;
  click?: () => void;
  type?: 'normal' | 'separator';
}

export function buildTrayMenuTemplate(statusText: string, handlers: TrayHandlers): Array<TrayMenuItemSpec | { type: 'separator' }> {
  return [
    { label: `医保费用执行举证 · ${statusText}`, click: handlers.showWindow },
    { type: 'separator' },
    { label: '打开主窗口', click: handlers.showWindow },
    { label: '立即装配当前批次', click: handlers.assembleNow },
    { label: '打开投递目录', click: handlers.openInbox },
    { type: 'separator' },
    { label: '退出', click: handlers.quit },
  ];
}
