/**
 * Electron 主进程入口（任务 13）：窗口生命周期 + 应用菜单 + IPC + 托盘 + 目录监听 + 定时拉取。
 * 窗口加载 Vite 开发服务器（开发态）或 dist/renderer/index.html（打包态）。
 * 启动即常驻托盘：关闭窗口默认最小化到托盘，有待确认绑定时退出需二次确认。
 */
import { app, BrowserWindow, ipcMain, Menu, shell } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { registerIpcHandlers } from './ipc';
import { WorkspaceService } from './workspace';
import { InboxWatcher } from './watcher';
import { PullScheduler } from './scheduler';
import { confirmQuitWithPending, createAppTray, openPathInShell, type AppTray } from './tray';
import { applyPackagedDefaults } from './paths';

let mainWindow: BrowserWindow | null = null;
let tray: AppTray | null = null;
let workspace: WorkspaceService | null = null;
let watcher: InboxWatcher | null = null;
let scheduler: PullScheduler | null = null;
let quitting = false;

const isDev = !app.isPackaged;

function createWindow(): BrowserWindow {
    const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    // 背景色沿用设计令牌 surface-canvas（由渲染进程 tokens.css 控制，主进程不写裸色值）
    title: '医保费用执行举证',
    icon: join(app.getAppPath(), 'assets', 'icon.png'),
    webPreferences: {
      preload: join(app.getAppPath(), 'dist', 'main', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.once('ready-to-show', () => {
    // 启动即最小化到托盘（首次启动展示一次主窗口，之后常驻托盘）
    if (process.env.CHARGE_START_MINIMIZED === '1') win.hide();
    else win.show();
  });
  win.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL ?? 'http://localhost:5180';
  if (isDev) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(app.getAppPath(), 'dist', 'renderer', 'index.html'));
  }
  return win;
}

function showMainWindow(): void {
  if (!mainWindow) mainWindow = createWindow();
  mainWindow.show();
  mainWindow.focus();
}

function buildAppMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: '文件',
      submenu: [
        { label: '打开投递目录', click: () => workspace && openPathInShell(workspace.config.inboxDir) },
        { label: '打开导出目录', click: () => workspace && openPathInShell(workspace.config.outDir) },
        { type: 'separator' },
        { label: '关闭窗口到托盘', accelerator: 'CmdOrCtrl+W', click: () => mainWindow?.hide() },
        { label: '退出', accelerator: 'CmdOrCtrl+Q', click: () => void requestQuit() },
      ],
    },
    {
      label: '视图',
      submenu: [{ role: 'reload', label: '刷新' }, { role: 'toggleDevTools', label: '开发者工具' }, { type: 'separator' }, { role: 'zoomIn', label: '放大' }, { role: 'zoomOut', label: '缩小' }, { role: 'resetZoom', label: '实际大小' }],
    },
    {
      label: '帮助',
      submenu: [{ label: '院内安装说明', click: () => workspace && openPathInShell(join(app.getAppPath(), 'docs', 'install.md')) }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function requestQuit(): Promise<void> {
  if (!workspace) {
    quitting = true;
    app.quit();
    return;
  }
  let pending = 0;
  try {
    for (const batch of workspace.listBatches()) pending += batch.pending_count;
  } catch {
    pending = 0;
  }
  const allowed = await confirmQuitWithPending(mainWindow, pending);
  if (!allowed) return;
  quitting = true;
  watcher?.stop();
  scheduler?.stop();
  tray?.destroy();
  app.quit();
}

async function assembleSafely(batchNo: string): Promise<void> {
  if (!workspace) return;
  try {
    workspace.assembleBatch(batchNo);
    tray?.setStatus(`批次 ${batchNo} 已装配`);
    mainWindow?.webContents.send('workspace:changed', { batch_no: batchNo });
  } catch (error) {
    const message = String((error as Error)?.message ?? error);
    tray?.setStatus(`装配失败：${message.slice(0, 30)}`);
    mainWindow?.webContents.send('workspace:changed', { batch_no: batchNo, error: message });
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showMainWindow());

  app.whenReady().then(() => {
    app.setAppUserModelId('com.hospital.charge-execution-evidence');
    // 安装版：未显式配置 CHARGE_* 时把数据 / 投递 / 导出 / 日志落到用户可写目录（安装目录通常不可写）
    applyPackagedDefaults(process.env, {
      isPackaged: app.isPackaged,
      cwd: process.cwd(),
      userData: app.getPath('userData'),
      documents: app.getPath('documents'),
    });
    workspace = new WorkspaceService();
    const service = workspace;
    registerIpcHandlers(ipcMain, service);
    buildAppMenu();
    mainWindow = createWindow();
    tray = createAppTray(
      {
        showWindow: showMainWindow,
        assembleNow: () => {
          const batches = service.listBatches();
          const target = batches.find((batch) => batch.status !== '已装配') ?? batches[0];
          if (target) void assembleSafely(target.batch_no);
        },
        openInbox: () => openPathInShell(service.config.inboxDir),
        quit: () => void requestQuit(),
      },
      '准备就绪',
    );

    watcher = new InboxWatcher({
      inboxDir: service.config.inboxDir,
      onBatchReady: (batchNo) => {
        void assembleSafely(batchNo);
      },
    });
    watcher.start();

    scheduler = new PullScheduler({
      intervalMs: service.config.pullIntervalMs,
      pull: async () => {
        if (service.env.CHARGE_ENABLE_SCHEDULED_PULL !== '1') return;
        // 定时拉取：投递目录扫描 +（若配置了 HIS 接口）由适配层拉取
        service.listBatches();
      },
      onStatus: (status) => {
        if (status.lastError) tray?.setStatus(`拉取失败（第 ${status.consecutiveFailures} 次），将退避重试`);
      },
    });
    scheduler.start();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
      else showMainWindow();
    });
    if (!existsSync(service.config.inboxDir)) tray.setStatus('等待投递目录就绪');
  });

  app.on('window-all-closed', () => {
    // 常驻托盘：窗口全关不退出（macOS 同样保留托盘菜单）
  });
  app.on('before-quit', () => {
    quitting = true;
  });
}
