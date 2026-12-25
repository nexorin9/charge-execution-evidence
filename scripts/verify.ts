/**
 * 一条命令验收（任务 52 / README 快速开始）：
 *   放样例 → 列批次 → 装配 → 人工确认 → 写回（本地协议替身）→ 导出举证表
 * 产出 out/charge-facts.csv、out/rejected-rows.csv、out/evidence-<批次>.csv。
 *
 * 写回端点在本命令中由本地协议替身（fetchImpl）应答，不访问外网、不依赖真实
 * INS_TASK_BASE_URL；接真实院内写回系统时按 .env.example 配好端点再走界面 / CLI。
 *
 * 用法：npm run verify [-- --batch settlement_batch_001] [-- --keep-data]
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readDroppedFile } from '../src/adapters/file-drop/reader';
import type { ChargeFact } from '../src/core/types';
import { WorkspaceService } from '../src/main/workspace';
import { factsToCsv, rejectedToCsv } from './slice';

export interface VerifyOptions {
  /** 工作目录：inbox / out / data 都相对它落盘（默认项目根） */
  cwd?: string;
  /** 样例来源目录（默认与 cwd 相同） */
  sampleRoot?: string;
  batch?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  /** 保留已有数据库（默认每次从干净状态跑） */
  keepData?: boolean;
}

export interface VerifyStep {
  name: string;
  detail: string;
}

export interface VerifyResult {
  batch: string;
  steps: VerifyStep[];
  files: { charge_facts: string; rejected_rows: string; evidence: string };
  counts: {
    total: number;
    assembled: number;
    rejected: number;
    confirmed: number;
    written_back: number;
    failed_rows: number;
    receipts: number;
    total_amount: string;
  };
  receipts: string[];
  ok: boolean;
}

/** 本地写回协议替身：按 Idempotency-Key 返回确定性回执号 */
export function createStubWritebackFetch(): typeof fetch {
  return (async (_input: string | URL | Request, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body ?? '{}')) as { batch_no?: string; charge_line_id?: string };
    const receiptNo = `WB-${payload.batch_no ?? 'B'}-${payload.charge_line_id ?? 'X'}`;
    return new Response(
      JSON.stringify({ code: 0, message: 'ok', data: { receipt_no: receiptNo, status: 'accepted', accepted_at: new Date('2026-01-01T00:00:00Z').toISOString() } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;
}

export async function runVerify(options: VerifyOptions = {}): Promise<VerifyResult> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const sampleRoot = resolve(options.sampleRoot ?? cwd);
  const batch = options.batch ?? 'settlement_batch_001';
  const inboxDir = join(cwd, 'settlement-inbox');
  const outDir = join(cwd, 'out');
  const dataDir = join(cwd, 'data');
  const logsDir = join(cwd, 'logs');
  const dbPath = join(dataDir, 'charge-evidence.sqlite');
  for (const dir of [inboxDir, outDir, dataDir, logsDir]) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  }
  if (!options.keepData) {
    // 从干净状态跑：清掉上一次的库与导出件（都是运行期产物）
    for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
      if (existsSync(file)) rmSync(file, { force: true });
    }
    for (const name of readdirSync(outDir)) {
      if (/^evidence-.*\.csv$/.test(name) || name === 'charge-facts.csv' || name === 'rejected-rows.csv') {
        rmSync(join(outDir, name), { force: true });
      }
    }
  }
  // 1. 把样例放进投递目录（模拟科室把结算清单放进 settlement-inbox/<批次>/）
  const sampleSource = join(sampleRoot, 'tests', 'samples', `${batch}.xlsx`);
  if (!existsSync(sampleSource)) {
    throw new Error(`找不到样例批次：${sampleSource}`);
  }
  const batchDir = join(inboxDir, batch);
  if (!existsSync(batchDir)) mkdirSync(batchDir, { recursive: true });
  const inboxFile = join(batchDir, `${batch}.xlsx`);
  copyFileSync(sampleSource, inboxFile);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CHARGE_INBOX_DIR: inboxDir,
    CHARGE_OUT_DIR: outDir,
    CHARGE_DATA_DIR: dataDir,
    CHARGE_DB_PATH: dbPath,
    CHARGE_LOG_DIR: logsDir,
    INS_TASK_BASE_URL: 'http://ins-task.verify.local',
    INS_TASK_TOKEN: 'verify-stub-token',
    ...options.env,
  };
  const service = new WorkspaceService({ env, cwd, fetchImpl: options.fetchImpl ?? createStubWritebackFetch() });
  const steps: VerifyStep[] = [];

  const batches = service.listBatches();
  steps.push({ name: '读样例 / 列批次', detail: `投递目录发现 ${batches.length} 个批次；样例 settlement_batch_001.xlsx 已放入 ${batchDir}` });

  const assembled = service.assembleBatch(batch);
  steps.push({
    name: '装配费用事实单',
    detail: `费用行 ${assembled.summary.assembled + assembled.summary.rejected} 条 → 已装配 ${assembled.summary.assembled} · 待人工确认 ${assembled.summary.pending} · 已拒判 ${assembled.summary.rejected}；跳过脏行 ${assembled.summary.skipped_rows}；耗时 ${assembled.summary.elapsed_ms}ms`,
  });

  const confirms = service.listFacts(batch).filter((fact) => fact.bind_state === '已装配' || fact.bind_state === '待人工确认');
  const confirmIds = confirms.map((fact) => fact.charge_line.charge_line_id);
  service.confirmBatch(batch, confirmIds, '医保办结算岗');
  steps.push({ name: '人工确认', detail: `确认 ${confirmIds.length} 条（${confirmIds.join('、')}）` });

  const writeback = await service.writebackBatch(batch);
  steps.push({
    name: '幂等写回（本地协议替身）',
    detail: `成功 ${writeback.succeeded} · 失败 ${writeback.failed} · 端点 ${writeback.endpoint_host}（替身应答，未连真实院内系统）`,
  });

  const exportRes = service.exportEvidence(batch);
  steps.push({ name: '导出举证表', detail: `${exportRes.file_name}（${exportRes.row_count} 行 · 列 ${exportRes.columns.length} 个）` });

  // out/charge-facts.csv：最终状态的事实单（已写回 / 已拒判 …）
  const facts: ChargeFact[] = service.repo.getFacts(batch);
  const chargeFactsPath = join(outDir, 'charge-facts.csv');
  writeFileSync(chargeFactsPath, factsToCsv(facts), 'utf8');
  const read = readDroppedFile(inboxFile, batch);
  const rejectedPath = join(outDir, 'rejected-rows.csv');
  writeFileSync(rejectedPath, rejectedToCsv(read.rejected), 'utf8');
  const counts = {
    total: facts.length,
    assembled: facts.filter((fact) => fact.bind_state === '已装配').length,
    rejected: facts.filter((fact) => fact.bind_state === '已拒判').length,
    confirmed: facts.filter((fact) => fact.bind_state === '已确认').length,
    written_back: facts.filter((fact) => fact.bind_state === '已写回').length,
    failed_rows: read.rejected.length,
    receipts: service.receiptsList(batch).length,
    total_amount: facts.reduce((sum, fact) => sum + fact.charge_line.amount, 0).toFixed(2),
  };
  steps.push({
    name: '落盘',
    detail: `out/charge-facts.csv（${counts.total} 行）· out/rejected-rows.csv（${counts.failed_rows} 行）· ${exportRes.file_name}`,
  });
  const receipts = service.receiptsList(batch).map((receipt) => receipt.receipt_no ?? `${receipt.charge_line_id}:${receipt.state}`);
  const ok = counts.written_back === confirmIds.length && counts.failed_rows === 2 && writeback.failed === 0;
  service.close();
  return {
    batch,
    steps,
    files: { charge_facts: chargeFactsPath, rejected_rows: rejectedPath, evidence: exportRes.file_path },
    counts,
    receipts,
    ok,
  };
}

export function formatVerifyResult(result: VerifyResult): string[] {
  const lines = [`验收批次：${result.batch}（从干净状态一条命令跑完）`];
  result.steps.forEach((step, index) => lines.push(`  ${index + 1}. ${step.name}：${step.detail}`));
  lines.push(`回执号：${result.receipts.length > 0 ? result.receipts.join('、') : '无'}`);
  lines.push(`状态汇总：已写回 ${result.counts.written_back} · 已确认 ${result.counts.confirmed} · 已装配 ${result.counts.assembled} · 已拒判 ${result.counts.rejected} · 回执 ${result.counts.receipts} · 金额合计 ${result.counts.total_amount}`);
  lines.push(`结论：${result.ok ? '通过（装配 → 确认 → 写回 → 导出 全链路走通）' : '未通过'}`);
  return lines;
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const argv = process.argv.slice(2);
  const batchFlag = argv.indexOf('--batch');
  runVerify({
    batch: batchFlag >= 0 ? argv[batchFlag + 1] : undefined,
    keepData: argv.includes('--keep-data'),
  })
    .then((result) => {
      for (const line of formatVerifyResult(result)) console.log(line);
      if (!result.ok) process.exitCode = 1;
    })
    .catch((error) => {
      console.error(`verify 失败：${String((error as Error)?.stack ?? error)}`);
      process.exitCode = 1;
    });
}
