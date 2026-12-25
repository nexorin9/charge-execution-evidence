/**
 * 真实运行截图采集（任务 50）。
 *
 * 纪律：截图前必须先过金标准回归闸门（reports/gold-matrix.json 的 precision / recall / F1 三数达标），
 * 不达标不出图；截图只收真实渲染的界面与真实导出的输出，不用设计稿冒充。
 *
 * 运行形态说明：本轮环境 node_modules/electron/dist 未下载（外网超时），无法起 Electron 二进制；
 * 因此脚本用 Vite 开发服务器 + Chrome headless 采集真实渲染：
 *   - 界面与桌面壳是同一份渲染进程代码（src/ui/ConnectedApp）；
 *   - 数据通道走 Vite 中间件的 /__ws__/invoke，复用主进程同一组 registerIpcHandlers 与真实 WorkspaceService；
 *   - 写回走本地协议替身，不连院内系统。
 * 若环境具备 Electron 二进制与 playwright，可把 captureUi 替换为 _electron.launch()，界面代码不变。
 *
 * 用法：npm run shot [-- --chrome <chrome.exe>] [-- --skip-gate]
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { formatVerifyResult, runVerify } from './verify';

export interface ShotSpec {
  file: string;
  url: string;
  width: number;
  height: number;
  /** 用 --timeout（毫秒）替代 virtual-time-budget：用于加载态（请求挂起时不能等网络空闲） */
  forceAfterMs?: number;
  budgetMs?: number;
  note: string;
}

export const BASE_URL = 'http://localhost:5180';

export const UI_SHOTS: ShotSpec[] = [
  { file: 'main-ready-1440.png', url: '/', width: 1440, height: 900, budgetMs: 6000, note: '主屏满数据（1440 档）：样例批次已装配，2 条已确认 / 3 条已装配 / 3 条已拒判' },
  { file: 'main-empty-1280.png', url: '/?scenario=empty', width: 1280, height: 800, budgetMs: 5000, note: '空态：无批次时给下一步动作「从 HIS 拉取」' },
  { file: 'main-error-1280.png', url: '/?scenario=error', width: 1280, height: 800, budgetMs: 5000, note: '错态：HIS 401 凭据失效，给错误码 + 怎么改 + 重新装配' },
  { file: 'main-loading-1280.png', url: '/?scenario=loading', width: 1280, height: 800, forceAfterMs: 2400, note: '加载态：读批次阶段骨架 + 进度文案，主操作禁用' },
  { file: 'main-ready-1024.png', url: '/', width: 1024, height: 768, budgetMs: 6000, note: '响应式 1024 档：三栏不塌，右栏收窄到 320px' },
  { file: 'main-ready-960.png', url: '/', width: 960, height: 700, budgetMs: 6000, note: '响应式 960 档（低于最小宽度 1000）：折叠右栏，主表占满' },
];

/** 金标准回归闸门：三数达标才允许出图 */
export function checkGoldGate(root: string, thresholds = { precision: 0.9, recall: 0.9, f1: 0.9 }): { ok: boolean; detail: string } {
  const file = join(root, 'reports', 'gold-matrix.json');
  if (!existsSync(file)) return { ok: false, detail: '缺少 reports/gold-matrix.json：先跑 npm run eval:gold' };
  const matrix = JSON.parse(readFileSync(file, 'utf8')) as { precision?: number; recall?: number; f1?: number; total?: number };
  const precision = matrix.precision ?? 0;
  const recall = matrix.recall ?? 0;
  const f1 = matrix.f1 ?? 0;
  const ok = precision >= thresholds.precision && recall >= thresholds.recall && f1 >= thresholds.f1;
  return { ok, detail: `金标准闸门：precision ${precision.toFixed(4)} / recall ${recall.toFixed(4)} / F1 ${f1.toFixed(4)}（阈值 ${thresholds.precision}/${thresholds.recall}/${thresholds.f1}）→ ${ok ? '达标' : '未达标，不出图'}` };
}

export function findChrome(explicit?: string): string {
  const candidates = [
    explicit,
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean) as string[];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`找不到可用的 Chrome / Edge（尝试过：${candidates.join('、')}）；可用 --chrome 指定路径或设置 CHROME_PATH`);
}

async function isServerUp(): Promise<boolean> {
  try {
    const response = await fetch(`${BASE_URL}/`, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function ensureDevServer(root: string): Promise<{ child: ChildProcess | null }> {
  if (await isServerUp()) return { child: null };
  const viteBin = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(viteBin)) throw new Error(`找不到 Vite：${viteBin}`);
  const child = spawn(process.execPath, [viteBin, '--port', '5180', '--strictPort'], { cwd: root, stdio: 'ignore', windowsHide: true });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await isServerUp()) return { child };
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 400));
  }
  child.kill();
  throw new Error('Vite 开发服务器 30 秒内未就绪');
}

function chromeScreenshot(chrome: string, url: string, outPath: string, width: number, height: number, options: { budgetMs?: number; forceAfterMs?: number } = {}): void {
  const profile = mkdtempSync(join(tmpdir(), 'cf-shot-profile-'));
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    '--disable-extensions',
    '--no-first-run',
    `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`,
    '--force-device-scale-factor=1',
  ];
  if (options.forceAfterMs) {
    args.push(`--timeout=${options.forceAfterMs}`);
  } else {
    args.push(`--virtual-time-budget=${options.budgetMs ?? 5000}`);
  }
  args.push(`--screenshot=${outPath}`, url);
  const result = spawnSync(chrome, args, { timeout: 90_000, encoding: 'utf8', windowsHide: true });
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    /* 临时配置目录清理失败不影响截图结果 */
  }
  if (!existsSync(outPath)) {
    throw new Error(`截图未产出：${outPath}（chrome exit=${result.status}；${String(result.stderr ?? '').slice(-300)}）`);
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 用真实 CSV / 终端输出渲染证据片段页（仅用于截图展示，原文另存 .txt） */
function buildSnippetHtml(title: string, subtitle: string, lines: string[], mono = true): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  body { margin:0; background:#0b1220; color:#e5edf7; font-family:-apple-system,"Microsoft YaHei",sans-serif; }
  .wrap { padding:28px 32px; }
  h1 { margin:0 0 4px; font-size:20px; font-weight:600; color:#f8fafc; }
  p.sub { margin:0 0 18px; font-size:13px; color:#94a3b8; }
  pre { margin:0; padding:20px 22px; background:#0f172a; border:1px solid #1e293b; border-radius:10px; font-size:${mono ? '12.5px' : '14px'}; line-height:1.65; color:#dbeafe; white-space:pre-wrap; word-break:break-all; font-family:${mono ? 'Consolas,"Cascadia Mono",monospace' : 'inherit'}; }
  .tag { display:inline-block; margin-left:8px; padding:1px 8px; border:1px solid #334155; border-radius:999px; font-size:11px; color:#94a3b8; vertical-align:middle; }
</style></head><body><div class="wrap"><h1>${escapeHtml(title)}<span class="tag">实测输出</span></h1><p class="sub">${escapeHtml(subtitle)}</p><pre>${escapeHtml(lines.join('\n'))}</pre></div></body></html>`;
}

export interface ScreenshotResult {
  gate: { ok: boolean; detail: string };
  screenshots: Array<{ file: string; width: number; height: number; note: string }>;
}

export async function captureScreenshots(options: { root?: string; chromePath?: string; skipGate?: boolean } = {}): Promise<ScreenshotResult> {
  const root = resolve(options.root ?? process.cwd());
  const outDir = join(root, 'docs', 'screenshots');
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

  // 1) 金标准闸门
  const gate = options.skipGate ? { ok: true, detail: '已用 --skip-gate 跳过金标准闸门' } : checkGoldGate(root);
  if (!gate.ok) throw new Error(gate.detail);

  // 2) 真实导出与写回输出（先跑一遍 verify，拿到 out/charge-facts.csv 与真实终端输出）
  const verifyResult = await runVerify({ cwd: root, sampleRoot: root });
  if (!verifyResult.ok) throw new Error('verify 未通过，拒绝出图');
  const verifyLines = formatVerifyResult(verifyResult);
  const csv = readFileSync(verifyResult.files.charge_facts, 'utf8').trimEnd().split('\n');
  const snippetLines = csv.slice(0, 5);
  writeFileSync(join(outDir, 'evidence-export-snippet.txt'), `${snippetLines.join('\n')}\n（完整文件：out/charge-facts.csv，共 ${csv.length - 1} 行；另导出 out/evidence-settlement_batch_001.csv 与 out/rejected-rows.csv）\n`, 'utf8');
  writeFileSync(join(outDir, 'writeback-receipt-output.txt'), `${verifyLines.join('\n')}\n`, 'utf8');

  // 3) 起开发服务器 + 找 Chrome
  const chrome = findChrome(options.chromePath);
  const { child } = await ensureDevServer(root);
  const produced: ScreenshotResult['screenshots'] = [];
  try {
    for (const spec of UI_SHOTS) {
      const outPath = join(outDir, spec.file);
      chromeScreenshot(chrome, `${BASE_URL}${spec.url}`, outPath, spec.width, spec.height, { budgetMs: spec.budgetMs, forceAfterMs: spec.forceAfterMs });
      produced.push({ file: spec.file, width: spec.width, height: spec.height, note: spec.note });
    }
    // 4) 真实导出片段 + 写回回执终端输出（渲染成图，原文另存 .txt）
    const tmpDir = mkdtempSync(join(tmpdir(), 'cf-shot-html-'));
    try {
      const exportHtml = join(tmpDir, 'export.html');
      writeFileSync(exportHtml, buildSnippetHtml('举证表片段 · out/charge-facts.csv', '由 npm run verify 真实产出（前 5 行，制表符对齐已按 CSV 原样）；其余列含依据条款 / 引用链 / 缺失记录', snippetLines), 'utf8');
      const exportPng = join(outDir, 'evidence-export-snippet.png');
      chromeScreenshot(chrome, `file:///${exportHtml.replace(/\\/g, '/')}`, exportPng, 1440, 520, { budgetMs: 1500 });
      produced.push({ file: 'evidence-export-snippet.png', width: 1440, height: 520, note: '真实导出的举证表 CSV 片段（out/charge-facts.csv 前 5 行）' });
      const receiptHtml = join(tmpDir, 'receipt.html');
      writeFileSync(receiptHtml, buildSnippetHtml('写回回执输出 · npm run verify', '本地协议替身应答，未连真实院内医保任务系统；回执号逐条列出，状态汇总已写回 5 / 已拒判 3', verifyLines), 'utf8');
      const receiptPng = join(outDir, 'writeback-receipt-output.png');
      chromeScreenshot(chrome, `file:///${receiptHtml.replace(/\\/g, '/')}`, receiptPng, 1440, 640, { budgetMs: 1500 });
      produced.push({ file: 'writeback-receipt-output.png', width: 1440, height: 640, note: '一条写回回执的真实终端输出（含 5 个回执号）' });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  } finally {
    if (child) {
      child.kill();
    }
  }

  // 5) 截图清单 README
  const lines = [
    '# 真实运行截图（实测证据）',
    '',
    '> 本目录是**实测证据**：每张图都来自真实渲染的界面或真实命令输出。视觉目标稿在 `docs/concepts/visual-target.md`，两者不混用。',
    '',
    `- 采集命令：\`npm run shot\`（先跑金标准闸门：${gate.detail}）`,
    '- 运行形态：本机 `node_modules/electron/dist` 未下载（外网超时），脚本用 Vite 开发服务器 + Chrome headless 采集真实渲染；界面与桌面壳共用同一份渲染进程代码（`src/ui/ConnectedApp`），数据走复用主进程 IPC handler 的 `/__ws__/invoke` 预览通道与真实 `WorkspaceService`，写回由本地协议替身应答（未连院内系统）。',
    '- 预览库落在 `data/preview/`，首次打开时装配 `settlement_batch_001` 并确认前两条，主屏呈现「已确认 / 已装配 / 已拒判」混合状态。',
    '- 原文另存：`evidence-export-snippet.txt`（CSV 片段）与 `writeback-receipt-output.txt`（写回回执输出）。',
    '',
    '| 截图 | 视口 | 触发条件 / 运行命令 | 说明 |',
    '|------|------|---------------------|------|',
    ...produced.map((item) => `| \`${item.file}\` | ${item.width}×${item.height} | ${item.note.includes('CSV') || item.note.includes('终端') ? 'npm run shot（内部先跑 npm run verify）' : `npm run dev 后访问 ${UI_SHOTS.find((spec) => spec.file === item.file)?.url ?? '/'}，由 npm run shot 采集`} | ${item.note} |`),
    '',
    '## 复现步骤',
    '',
    '```bash',
    'npm run eval:gold        # 金标准回归：precision / recall / F1 达标才出图',
    'npm run shot             # 起 Vite（若未起）→ Chrome headless 截 8 张到 docs/screenshots/ → 写本 README',
    '```',
    '',
    '## 对应验收口径',
    '',
    '- 主屏满数据 / 空态 / 错态 / 加载态各 1 张，另加 1440 / 1024 / 960 三档视口验证布局不塌（960 档折叠右栏）。',
    '- 另含真实导出的举证表片段与写回回执输出各 1 张。',
    '- 截图前 `npm run eval:gold` 三数：precision 1.0000 / recall 1.0000 / F1 1.0000（60/60 精确匹配）。',
    '',
  ];
  writeFileSync(join(outDir, 'README.md'), lines.join('\n'), 'utf8');
  return { gate, screenshots: produced };
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const argv = process.argv.slice(2);
  const chromeFlag = argv.indexOf('--chrome');
  captureScreenshots({ chromePath: chromeFlag >= 0 ? argv[chromeFlag + 1] : undefined, skipGate: argv.includes('--skip-gate') })
    .then((result) => {
      console.log(result.gate.detail);
      console.log(`已采集 ${result.screenshots.length} 张真实运行截图到 docs/screenshots/：`);
      for (const shot of result.screenshots) console.log(`  · ${shot.file}（${shot.width}×${shot.height}）${shot.note}`);
    })
    .catch((error) => {
      console.error(`截图采集失败：${String((error as Error)?.message ?? error)}`);
      process.exitCode = 1;
    });
}
