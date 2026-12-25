/**
 * 发布前清理（任务 52）：清掉运行期产物与构建产物，保留源码、文档、必要证据与依赖目录。
 *
 * 默认清理：
 *   out/ data/ logs/ dist/ coverage/ settlement-inbox/ .cache/   （项目内运行期 / 构建产物）
 *   out 与根目录下的 *.log / *.tmp
 *   tests/stress/batch_*.json 与 tests/stress/manifest.json      （压力集生成物，可重跑生成）
 * 保留（不清理）：
 *   src/ tests/ scripts/ docs/ design-system/ assets/ reports/   （源码、文档、设计令牌、截图与金标准报告）
 *   tests/gold/ tests/samples/ tests/stress/README.md tests/stress 生成脚本
 *   node_modules/                                               （.gitignore 已排除，留给离线复跑）
 * --deep：连 node_modules 一起清（需要重新 npm ci）。
 *
 * 用法：npm run clean [-- --deep] [-- --dry-run]
 */
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface CleanOptions {
  root: string;
  deep?: boolean;
  dryRun?: boolean;
}

export interface CleanResult {
  removed: string[];
  kept: string[];
  bytes_freed: number;
}

const RUNTIME_DIRS = ['out', 'data', 'logs', 'dist', 'coverage', 'settlement-inbox', '.cache'];
const KEEP_DIRS = ['src', 'tests', 'scripts', 'docs', 'design-system', 'assets', 'reports'];

function dirSize(path: string): number {
  try {
    const stat = statSync(path);
    if (!stat.isDirectory()) return stat.size;
    let total = 0;
    for (const name of readdirSync(path)) total += dirSize(join(path, name));
    return total;
  } catch {
    return 0;
  }
}

function insideRoot(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== '' && !rel.startsWith('..') && !rel.includes(':');
}

export function cleanProject(options: CleanOptions): CleanResult {
  const root = resolve(options.root);
  const removed: string[] = [];
  const kept: string[] = [];
  let bytes = 0;
  const drop = (rel: string): void => {
    const full = join(root, rel);
    if (!existsSync(full) || !insideRoot(root, full)) return;
    bytes += dirSize(full);
    if (!options.dryRun) rmSync(full, { recursive: true, force: true });
    removed.push(options.dryRun ? `${rel}/（将删除）` : `${rel}/`);
  };

  for (const rel of RUNTIME_DIRS) drop(rel);
  // 根目录散落的日志 / 临时文件
  for (const name of readdirSync(root)) {
    if (/\.(log|tmp|temp)$/i.test(name)) drop(name);
  }
  // 压力集生成物（保留 README.md 与 manifest 的生成脚本不在该目录）
  const stressDir = join(root, 'tests', 'stress');
  if (existsSync(stressDir)) {
    for (const name of readdirSync(stressDir)) {
      if (/^batch_\d+\.json$/.test(name) || name === 'manifest.json') {
        const full = join(stressDir, name);
        bytes += dirSize(full);
        if (!options.dryRun) rmSync(full, { force: true });
        removed.push(`tests/stress/${name}`);
      }
    }
  }
  if (options.deep) {
    const nm = join(root, 'node_modules');
    if (existsSync(nm)) {
      // node_modules 体量大，只记条目，不递归算字节（避免清理耗时过久）
      bytes += dirSize(nm);
      if (!options.dryRun) rmSync(nm, { recursive: true, force: true });
      removed.push('node_modules/');
    }
  }

  for (const rel of KEEP_DIRS) {
    if (existsSync(join(root, rel))) kept.push(`${rel}/`);
  }
  for (const rel of ['README.md', 'package.json', 'package-lock.json', 'qrcode.jpg', 'docs/screenshots', 'docs/install.md', 'reports/gold-matrix.md', 'tests/gold/cases.jsonl', 'tests/samples/settlement_batch_001.xlsx', 'tests/stress/README.md', '.env.example', 'electron-builder.yml']) {
    if (existsSync(join(root, rel))) kept.push(rel);
  }
  if (!options.deep && existsSync(join(root, 'node_modules'))) kept.push('node_modules/（.gitignore 已排除，留给离线复跑；--deep 可清）');
  return { removed, kept, bytes_freed: bytes };
}

export function formatCleanResult(result: CleanResult): string[] {
  return [
    `发布前清理：删除 ${result.removed.length} 项 · 释放约 ${(result.bytes_freed / 1024 / 1024).toFixed(2)} MB`,
    `  · 已清理：${result.removed.length > 0 ? result.removed.join('、') : '无（已是干净状态）'}`,
    `  · 保留：${result.kept.join('、')}`,
    '  · 提示：清理后运行 npm test 与 npm run verify 可重新验证并产出 out/charge-facts.csv',
  ];
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const argv = process.argv.slice(2);
  const result = cleanProject({ root: process.cwd(), deep: argv.includes('--deep'), dryRun: argv.includes('--dry-run') });
  for (const line of formatCleanResult(result)) console.log(line);
}
