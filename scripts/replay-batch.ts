/**
 * 状态可回放：按批次重放绑定与写回链（任务 45）。
 *
 * 输入：本地 SQLite 里的 binding / confirmation / writeback_receipt / audit_event；
 * 输出：重放报告（每条绑定的状态轨迹、重放结论与当前库内状态是否一致、差异逐条可定位）。
 * 只读：不修改任何绑定或回执；报告可落盘 reports/replay-<batch>.json。
 * 口径改版（词典 / 模板版本变化）时，差异清单列出受影响费用行与旧 / 新依据版本，供人工复核。
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/store/db';
import { Repository } from '../src/store/repositories';

export interface ReplayStep {
  seq: number;
  event: string;
  charge_line_id: string;
  from_state: string | null;
  to_state: string | null;
  operator: string;
  at: string;
  note: string;
}

export interface ReplayBinding {
  charge_line_id: string;
  stored_state: string;
  replayed_state: string;
  consistent: boolean;
  trail: string[];
}

export interface ReplayDiff {
  charge_line_id: string;
  kind: 'state_mismatch' | 'basis_version_changed' | 'template_version_changed' | 'receipt_missing';
  old_value: string;
  new_value: string;
  detail: string;
}

export interface ReplayReport {
  batch_no: string;
  bindings_before: number;
  receipts_before: number;
  bindings_after: number;
  receipts_after: number;
  read_only: true;
  consistent: boolean;
  replayed: ReplayBinding[];
  diffs: ReplayDiff[];
}

/** 按事件重放单条绑定轨迹（不写库） */
function replayState(currentState: string, steps: ReplayStep[]): string {
  let state = '未装配';
  for (const step of steps) {
    if (step.to_state) state = step.to_state;
  }
  return state || currentState;
}

export interface ReplayOptions {
  /** 口径改版后的词典版本（缺省 = 不比较） */
  newLexiconVersion?: string;
  /** 口径改版后的模板版本（缺省 = 不比较） */
  newTemplateVersion?: string;
}

export function replayBatch(repo: Repository, batchNo: string, options: ReplayOptions = {}): ReplayReport {
  const bindingsBefore = repo.getFacts(batchNo).length;
  const receiptsBefore = repo.listReceipts(batchNo).length;
  const audit = repo.listAudit(batchNo) as Array<Record<string, unknown>>;
  const facts = repo.getFacts(batchNo);

  const replayed: ReplayBinding[] = [];
  const diffs: ReplayDiff[] = [];

  for (const fact of facts) {
    const lineId = fact.charge_line.charge_line_id;
    const steps: ReplayStep[] = audit
      .filter((row) => String(row.charge_line_id ?? '') === lineId && row.to_state)
      .map((row) => ({
        seq: Number(row.seq ?? 0),
        event: String(row.event ?? ''),
        charge_line_id: lineId,
        from_state: row.from_state === null || row.from_state === undefined ? null : String(row.from_state),
        to_state: row.to_state === null || row.to_state === undefined ? null : String(row.to_state),
        operator: String(row.operator ?? ''),
        at: String(row.created_at ?? ''),
        note: String(row.note ?? ''),
      }))
      .sort((a, b) => a.seq - b.seq);
    const replayedState = steps.length > 0 ? replayState(fact.bind_state, steps) : fact.bind_state;
    const trail = steps.map((step) => `${step.event}: ${step.from_state ?? '∅'} → ${step.to_state}`);
    const consistent = replayedState === fact.bind_state;
    replayed.push({ charge_line_id: lineId, stored_state: fact.bind_state, replayed_state: replayedState, consistent, trail });
    if (!consistent) {
      diffs.push({
        charge_line_id: lineId,
        kind: 'state_mismatch',
        old_value: fact.bind_state,
        new_value: replayedState,
        detail: `重放轨迹（${trail.join(' | ') || '无事件'}）得到「${replayedState}」，与库内「${fact.bind_state}」不一致`,
      });
    }
    if (options.newLexiconVersion && fact.lexicon_version && fact.lexicon_version !== options.newLexiconVersion) {
      diffs.push({
        charge_line_id: lineId,
        kind: 'basis_version_changed',
        old_value: fact.lexicon_version,
        new_value: options.newLexiconVersion,
        detail: `内涵词典版本 ${fact.lexicon_version} → ${options.newLexiconVersion}；绑定状态保持「${fact.bind_state}」，不自动改写，需人工复核`,
      });
    }
    if (options.newTemplateVersion && fact.template_version && fact.template_version !== options.newTemplateVersion) {
      diffs.push({
        charge_line_id: lineId,
        kind: 'template_version_changed',
        old_value: fact.template_version,
        new_value: options.newTemplateVersion,
        detail: `提示模板版本 ${fact.template_version} → ${options.newTemplateVersion}`,
      });
    }
    if (fact.bind_state === '已写回' && !fact.writeback_receipt_no) {
      diffs.push({ charge_line_id: lineId, kind: 'receipt_missing', old_value: '已写回', new_value: '缺回执号', detail: '状态为已写回但无回执号，需核对写回回执' });
    }
  }

  const bindingsAfter = repo.getFacts(batchNo).length;
  const receiptsAfter = repo.listReceipts(batchNo).length;
  return {
    batch_no: batchNo,
    bindings_before: bindingsBefore,
    receipts_before: receiptsBefore,
    bindings_after: bindingsAfter,
    receipts_after: receiptsAfter,
    read_only: true,
    consistent: diffs.filter((diff) => diff.kind === 'state_mismatch').length === 0,
    replayed,
    diffs,
  };
}

/** 回放真实库文件（CLI 入口用） */
export function replayDatabaseFile(dbPath: string, batchNo: string, options: ReplayOptions = {}): ReplayReport {
  const db: DatabaseSync = openDatabase(dbPath);
  try {
    return replayBatch(new Repository(db), batchNo, options);
  } finally {
    db.close();
  }
}

/** 报告落盘路径与 JSON 文本 */
export function writeReplayReport(report: ReplayReport, outDir = resolve(process.cwd(), 'reports')): string {
  mkdirSync(outDir, { recursive: true });
  const target = resolve(outDir, `replay-${report.batch_no}.json`);
  writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`, 'utf-8');
  return target;
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  // 运维入口：npm run replay -- --batch <批次号>；只读重放，不改库内绑定 / 回执
  const argv = process.argv.slice(2);
  const batchIdx = argv.indexOf('--batch');
  const batchNo = batchIdx >= 0 && argv[batchIdx + 1] && !argv[batchIdx + 1].startsWith('--') ? argv[batchIdx + 1] : 'settlement_batch_001';
  const env = process.env;
  const dbPath = env.CHARGE_DB_PATH
    ? resolve(env.CHARGE_DB_PATH)
    : resolve(process.cwd(), env.CHARGE_DATA_DIR || 'data', 'charge-evidence.sqlite');
  if (!existsSync(dbPath)) {
    process.stdout.write(`未找到数据库：${dbPath}（先运行 npm run verify 或 npm run cli -- batch run 生成）\n`);
    process.exitCode = 1;
  } else {
    const report = replayDatabaseFile(dbPath, batchNo);
    const reportPath = writeReplayReport(report);
    const mismatch = report.diffs.filter((diff) => diff.kind === 'state_mismatch').length;
    process.stdout.write(`重放批次 ${batchNo}（只读）：轨迹 ${report.replayed.length} 步 · 绑定 ${report.bindings_before} → ${report.bindings_after} · 回执 ${report.receipts_before} → ${report.receipts_after}\n`);
    process.stdout.write(`一致性：${report.consistent ? '一致' : `不一致（状态差异 ${mismatch} 条）`} · 口径差异 ${report.diffs.length - mismatch} 条\n`);
    for (const diff of report.diffs.slice(0, 10)) process.stdout.write(`  · ${JSON.stringify(diff)}\n`);
    process.stdout.write(`报告：${reportPath}\n`);
    process.exitCode = report.consistent ? 0 : 1;
  }
}
