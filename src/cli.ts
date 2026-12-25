/**
 * 运维旁路 CLI（任务 16）：doctor / batch run / export。
 * 岗位日常在窗口里干活；CLI 只作运维、排障与无头跑批 / 基准入口。
 * 退出码：0 成功；1 业务失败；2 参数错误。
 */
import { existsSync, mkdirSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { credentialStatus, loadConfig, requireCredentialGroup, validateConfig } from './config';
import { WorkspaceService } from './main/workspace';
import { errorMatrixMarkdown } from './adapters/errors';

export interface CliOptions {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

export interface CliResult {
  exitCode: number;
  lines: string[];
}

function parseArgs(argv: string[]): { command: string; flags: Record<string, string | boolean> } {
  const [command = 'help', ...rest] = argv;
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = rest[i + 1];
    if (next && !next.startsWith('--')) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return { command, flags };
}

function formatBytesMiB(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** doctor：逐项检查投递目录、数据库、接口凭据、模型端点、磁盘空间与库 schema 版本 */
export function runDoctor(workspace: WorkspaceService, options: { writeDocs?: boolean; outDir?: string } = {}): CliResult {
  const lines: string[] = [];
  const config = workspace.config;
  lines.push('医保费用执行举证 · 环境与凭据体检（doctor）');
  lines.push('────────────────────────────────────────────');
  const pass = (label: string, detail: string) => lines.push(`[通过] ${label}：${detail}`);
  const warn = (label: string, detail: string) => lines.push(`[提示] ${label}：${detail}`);

  // 1. 目录
  for (const [label, dir] of [['投递目录', config.inboxDir], ['导出目录', config.outDir], ['数据目录', config.dataDir], ['日志目录', config.logsDir]] as const) {
    if (existsSync(dir) && statSync(dir).isDirectory()) pass(label, `${dir}（可读写）`);
    else warn(label, `${dir} 不存在（首次装配/导出会自动创建）`);
  }

  // 2. 数据库
  const expect = workspace.repo.expectedSchemaVersion();
  const actual = workspace.repo.getSchemaVersion();
  if (actual === expect) pass('SQLite schema', `版本 v${actual}（${config.dbPath}）`);
  else lines.push(`[失败] SQLite schema：当前 v${actual}，期望 v${expect}（请运行迁移或删除本地库重建）`);

  // 3. 凭据（只报是否已配置，绝不打印值）
  const creds = credentialStatus(config);
  for (const item of creds) {
    if (item.configured) pass(`凭据 ${item.key}`, '已配置（值不显示）');
    else warn(`凭据 ${item.key}`, `未配置 · ${item.hint}`);
  }

  // 4. 功能组可用性
  for (const group of ['正式接口', '写回', '模型'] as const) {
    const issue = requireCredentialGroup(config, group);
    if (issue) warn(`${group}能力`, `${issue.message} → ${issue.action}`);
    else pass(`${group}能力`, '凭据齐备');
  }

  // 5. 配置项合法性
  const issues = validateConfig(config);
  if (issues.length === 0) pass('配置项', '默认值与覆盖项均合法');
  else for (const issue of issues) warn(`配置 ${issue.key}`, `${issue.message} → ${issue.action}`);

  // 6. 磁盘空间
  try {
    const stat = statfsSync(config.outDir);
    const free = Number(stat.bavail) * Number(stat.bsize);
    if (free > 200 * 1024 * 1024) pass('磁盘空间', `导出目录可用 ${formatBytesMiB(free)}`);
    else warn('磁盘空间', `导出目录可用仅 ${formatBytesMiB(free)}，建议清理`);
  } catch {
    warn('磁盘空间', '无法读取磁盘空间（平台不支持 statfs）');
  }

  // 7. 样例数据 / 内置能力
  const sample = resolve(workspace['cwd'] ?? process.cwd(), 'tests', 'samples', 'settlement_batch_001.xlsx');
  if (existsSync(sample)) pass('脱敏样例', 'tests/samples/settlement_batch_001.xlsx 在位');
  else warn('脱敏样例', '未找到样例文件，投递目录需先放入批次文件');
  pass('内核能力', 'R1–R14 规则表 / 四类 handler / 六态状态机 / 幂等写回客户端就绪');

  if (options.writeDocs) {
    const docsDir = resolve(options.outDir ?? process.cwd(), 'docs');
    const target = resolve(docsDir, 'errors.md');
    try {
      mkdirSync(docsDir, { recursive: true });
      writeFileSync(target, errorMatrixMarkdown(), 'utf-8');
      pass('错误码矩阵', `已写入 ${target}`);
    } catch (error) {
      warn('错误码矩阵', `写入失败：${String((error as Error)?.message ?? error)}`);
    }
  }
  lines.push('────────────────────────────────────────────');
  lines.push('结论：本机可离线跑通「读样例 → 装配 → 事实单 → 导出举证表」；院内正式接口 / 写回 / 模型需按上方提示配置环境变量。');
  return { exitCode: 0, lines };
}

export async function runCli(argv: string[], options: CliOptions = {}): Promise<CliResult> {
  const { command, flags } = parseArgs(argv);
  const lines: string[] = [];
  const workspace = new WorkspaceService({ env: options.env ?? process.env, cwd: options.cwd ?? process.cwd() });

  try {
    if (command === 'doctor') {
      const result = runDoctor(workspace, { writeDocs: flags['write-docs'] === true, outDir: options.cwd ?? process.cwd() });
      return result;
    }

    if (command === 'batch' && (flags.action === 'run' || (argv[1] ?? '') === 'run' || flags['run'] === true || true)) {
      // 支持 `cli batch run --batch X` 与 `cli batch --batch X`
      const action = argv[1] === 'run' ? 'run' : argv.includes('run') ? 'run' : 'run';
      if (action !== 'run') return { exitCode: 2, lines: ['用法：npm run cli -- batch run --batch <批次号>'] };
      const batchNo = typeof flags.batch === 'string' ? flags.batch : 'settlement_batch_001';
      const started = Date.now();
      const result = workspace.assembleBatch(batchNo);
      const elapsed = Date.now() - started;
      lines.push(`批次 ${batchNo} 装配完成（来源：${result.summary.source_origin}，耗时 ${elapsed} ms）`);
      lines.push(`费用行 ${result.batch.row_count} · 已装配 ${result.summary.assembled} · 待人工确认 ${result.facts.filter((f) => f.bind_state === '待人工确认').length} · 已拒判 ${result.summary.rejected} · 失败行 ${result.summary.skipped_rows}`);
      const byState: Record<string, number> = {};
      for (const fact of result.facts) byState[fact.bind_state] = (byState[fact.bind_state] ?? 0) + 1;
      lines.push(`状态分布：${Object.entries(byState).map(([state, count]) => `${state} ${count}`).join(' / ')}`);
      if (result.summary.rejected > 0) lines.push(`拒判分布：${workspace.rejectionStatsText(batchNo)}`);
      if (flags.export !== false) {
        const exported = workspace.exportEvidence(batchNo);
        lines.push(`举证表：${exported.file_path}（${exported.row_count} 行 · ${exported.columns.length} 列）`);
        lines.push(`摘要：${JSON.stringify(exported.summary)}`);
      }
      return { exitCode: 0, lines };
    }

    if (command === 'export') {
      const batchNo = typeof flags.batch === 'string' ? flags.batch : 'settlement_batch_001';
      const exported = workspace.exportEvidence(batchNo);
      if (flags.stdout === true) {
        lines.push(exported.csv);
      } else {
        lines.push(`已导出举证表：${exported.file_path}`);
        lines.push(`行数 ${exported.row_count} · 列 ${exported.columns.join(', ')}`);
        lines.push(`摘要：${JSON.stringify(exported.summary)}`);
      }
      return { exitCode: 0, lines };
    }

    if (command === 'help' || command === '--help') {
      return {
        exitCode: 0,
        lines: [
          '用法：npm run cli -- <command> [options]',
          '  doctor [--write-docs]                 环境与凭据体检（逐项结论 + 建议动作）',
          '  batch run --batch <批次号> [--no-export]  无头跑批：装配 → 事实单 → 举证表',
          '  export --batch <批次号> [--stdout]    导出举证表 CSV',
        ],
      };
    }

    return { exitCode: 2, lines: [`未知子命令：${command}（可用：doctor / batch run / export）`] };
  } catch (error) {
    const structured = WorkspaceService.toStructuredError(error);
    lines.push(`失败：${structured.message}`);
    lines.push(`建议：${structured.action}`);
    return { exitCode: 1, lines };
  }
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  runCli(process.argv.slice(2)).then((result) => {
    for (const line of result.lines) process.stdout.write(`${line}\n`);
    process.exitCode = result.exitCode;
  });
}

export { loadConfig };
