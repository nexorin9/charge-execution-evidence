/**
 * 运维旁路 CLI（任务 16）：doctor / batch run / export 的退出码、输出与落盘。
 */
import { describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runCli, runDoctor } from '../src/cli';
import { WorkspaceService } from '../src/main/workspace';

const dirs: string[] = [];
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function envFor(dir: string): NodeJS.ProcessEnv {
  return {
    CHARGE_INBOX_DIR: join(dir, 'inbox'),
    CHARGE_OUT_DIR: join(dir, 'out'),
    CHARGE_DATA_DIR: join(dir, 'data'),
    CHARGE_LOG_DIR: join(dir, 'logs'),
    CHARGE_DB_PATH: join(dir, 'data', 'state.sqlite'),
  };
}

describe('cli doctor', () => {
  it('逐项体检：schema / 凭据 / 功能组 / 配置 / 磁盘 / 结论，缺失凭据只提示不失败；退出码 0', async () => {
    const dir = tempDir('cli-doctor-');
    const result = await runCli(['doctor'], { env: envFor(dir), cwd: dir });
    const text = result.lines.join('\n');
    expect(result.exitCode).toBe(0);
    expect(text).toContain('环境与凭据体检（doctor）');
    expect(text).toContain('[通过] SQLite schema：版本 v2');
    expect(text).toContain('[提示] 凭据 MODEL_API_KEY：未配置');
    expect(text).toContain('[提示] 模型能力');
    expect(text).toContain('[通过] 配置项');
    expect(text).toContain('结论：');
    // 凭据值（即使环境里配了）不得出现在输出里
    const withSecret = await runCli(['doctor'], {
      env: { ...envFor(dir), MODEL_API_KEY: 'fake-model-key-must-not-appear', INS_TASK_TOKEN: 'ins-token-secret' },
      cwd: dir,
    });
    expect(withSecret.lines.join('\n')).not.toContain('fake-model-key-must-not-appear');
    expect(withSecret.lines.join('\n')).not.toContain('ins-token-secret');
    expect(withSecret.lines.join('\n')).toContain('[通过] 凭据 MODEL_API_KEY：已配置（值不显示）');
  });

  it('doctor --write-docs 写出 docs/errors.md，内容与错误码矩阵同步', async () => {
    const dir = tempDir('cli-docs-');
    const result = await runCli(['doctor', '--write-docs'], { env: envFor(dir), cwd: dir });
    expect(result.exitCode).toBe(0);
    const docsPath = resolve(dir, 'docs', 'errors.md');
    expect(existsSync(docsPath)).toBe(true);
    const text = readFileSync(docsPath, 'utf-8');
    expect(text).toContain('E_COLUMN_RENAMED');
    expect(text).toContain('E_DIR_NOT_READY');
    expect(result.lines.join('\n')).toContain('[通过] 错误码矩阵');
  });
});

describe('cli batch run / export', () => {
  it('batch run：无头装配样例批次并导出举证表，退出码 0，产物 9 行（表头 + 8 条事实单）', async () => {
    const dir = tempDir('cli-batch-');
    const result = await runCli(['batch', 'run', '--batch', 'settlement_batch_001'], { env: envFor(dir), cwd: process.cwd() });
    const text = result.lines.join('\n');
    expect(result.exitCode).toBe(0);
    expect(text).toContain('批次 settlement_batch_001 装配完成');
    expect(text).toContain('费用行 8');
    expect(text).toContain('已装配 5');
    expect(text).toContain('已拒判 3');
    expect(text).toContain('拒判分布：');
    const csvPath = resolve(dir, 'out', 'evidence-settlement_batch_001.csv');
    expect(existsSync(csvPath)).toBe(true);
    const lines = readFileSync(csvPath, 'utf-8').replace(/^\ufeff/, '').trim().split('\n');
    expect(lines).toHaveLength(9);
    expect(lines[0]).toContain('source_row_ref');
    expect(result.lines.some((line) => line.startsWith('举证表：'))).toBe(true);
  });

  it('export：缺批次未装配 → 退出码 1 + 结构化失败原因与建议；export --stdout 输出 CSV', async () => {
    const dir = tempDir('cli-export-');
    const env = envFor(dir);
    const missing = await runCli(['export', '--batch', 'settlement_batch_001'], { env, cwd: process.cwd() });
    expect(missing.exitCode).toBe(1);
    expect(missing.lines.join('\n')).toContain('尚未装配');
    expect(missing.lines.join('\n')).toContain('建议：');

    const built = await runCli(['batch', 'run', '--batch', 'settlement_batch_001'], { env, cwd: process.cwd() });
    expect(built.exitCode).toBe(0);
    const exported = await runCli(['export', '--batch', 'settlement_batch_001', '--stdout'], { env, cwd: process.cwd() });
    expect(exported.exitCode).toBe(0);
    expect(exported.lines.join('\n')).toContain('charge_line_id,item_name,amount');
  });

  it('取不到批次（回落被禁用）→ 退出码 1 并给 E_DIR_NOT_READY 的下一步动作', async () => {
    const dir = tempDir('cli-fail-');
    const env = { ...envFor(dir), CHARGE_ALLOW_SAMPLE_FALLBACK: '0' };
    const result = await runCli(['batch', 'run', '--batch', 'no_such_batch'], { env, cwd: process.cwd() });
    expect(result.exitCode).toBe(1);
    expect(result.lines.join('\n')).toContain('未就绪');
    expect(result.lines.join('\n')).toContain('建议：');
  });

  it('未知子命令退出码 2；help 列出三个子命令', async () => {
    const dir = tempDir('cli-usage-');
    const env = envFor(dir);
    const help = await runCli(['help'], { env, cwd: dir });
    expect(help.exitCode).toBe(0);
    expect(help.lines.join('\n')).toContain('doctor');
    expect(help.lines.join('\n')).toContain('batch run');
    expect(help.lines.join('\n')).toContain('export');
    const unknown = await runCli(['frobnicate'], { env, cwd: dir });
    expect(unknown.exitCode).toBe(2);
    expect(unknown.lines.join('\n')).toContain('未知子命令');
  });

  it('目录投递优先于样例回落：将真实文件放入 inbox/<批次>/ 后按投递文件装配', async () => {
    const dir = tempDir('cli-inbox-');
    const env = envFor(dir);
    const batchDir = resolve(dir, 'inbox', 'settlement_batch_001');
    mkdirSync(batchDir, { recursive: true });
    // 用样例副本作为投递文件
    const source = readFileSync(resolve(process.cwd(), 'tests', 'samples', 'settlement_batch_001.xlsx'));
    writeFileSync(resolve(batchDir, 'settlement_batch_001.xlsx'), source);
    const workspace = new WorkspaceService({ env, cwd: process.cwd(), memoryDb: true });
    const response = workspace.assembleBatch('settlement_batch_001');
    expect(response.summary.source_origin).toBe('file-drop');
    expect(response.summary.skipped_rows).toBe(2);
    const doctor = runDoctor(workspace, { outDir: dir });
    expect(doctor.exitCode).toBe(0);
    expect(doctor.lines.join('\n')).toContain('[通过] 投递目录');
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows 下内存库目录偶尔被句柄占用，忽略清理失败
    }
  });
});
