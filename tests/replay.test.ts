/**
 * 状态可回放（任务 45）：重放前后库内绑定 / 回执行数不变；重放轨迹与库内状态一致；
 * 口径改版后差异清单逐条可定位。
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from '../src/store/sqlite-shim';
import { applyMigrations, closeDatabase } from '../src/store/db';
import { Repository } from '../src/store/repositories';
import { assembleChargeFacts } from '../src/core/assembler';
import { replayBatch, writeReplayReport } from '../scripts/replay-batch';
import { makeCharge, makeExec, makeVisit } from './helpers/fixtures';

function setup() {
  const db = new DatabaseSync(':memory:');
  applyMigrations(db);
  const repo = new Repository(db);
  return { db, repo };
}

function auditRow(seq: number, partial: Record<string, unknown>) {
  return {
    seq,
    event: 'fact.confirmed',
    batch_no: 'B1',
    charge_line_id: '',
    from_state: null,
    to_state: null,
    operator: 'system',
    rule_ids: [],
    candidate_count: 0,
    confidence: 0,
    template_version: '',
    note: '',
    prev_hash: 'p',
    hash: `h${seq}`,
    at: '2024-11-05T10:00:00+08:00',
    ...partial,
  };
}

function seedBatch(repo: Repository) {
  const facts = assembleChargeFacts({
    charges: [
      makeCharge({ charge_line_id: 'CL-1', batch_no: 'B1' }),
      makeCharge({ charge_line_id: 'CL-2', batch_no: 'B1', item_code: 'NOPE', item_name: '无关项目' }),
    ],
    executions: [makeExec({ execution_uid: 'EX-1' })],
    visits: [makeVisit()],
  });
  repo.saveFacts('B1', facts);
  return facts;
}

describe('重放只读与一致性', () => {
  it('空批次重放：前后计数不变（只读），差异为空', () => {
    const { db, repo } = setup();
    const report = replayBatch(repo, 'B1');
    expect(report.read_only).toBe(true);
    expect(report.bindings_before).toBe(0);
    expect(report.bindings_after).toBe(0);
    expect(report.receipts_before).toBe(0);
    expect(report.receipts_after).toBe(0);
    expect(report.diffs).toEqual([]);
    expect(report.consistent).toBe(true);
    closeDatabase(db);
  });

  it('有确认与写回记录：按审计事件重建轨迹与库内状态一致；报告可落盘读取', () => {
    const { db, repo } = setup();
    seedBatch(repo);
    repo.confirmFact('B1', 'CL-1', '医保办-张', 'single', '2024-11-05T10:01:00+08:00');
    repo.markWrittenBack('B1', 'CL-1', 'R-1', '2024-11-05T10:02:00+08:00');
    repo.upsertReceipt({
      batch_no: 'B1', charge_line_id: 'CL-1', idempotency_key: 'k1', receipt_no: 'R-1', state: '已完成', attempts: 1, last_error: null, raw: '', updated_at: '2024-11-05T10:02:00+08:00',
    });
    repo.appendAudit(auditRow(1, { event: 'fact.confirmed', charge_line_id: 'CL-1', from_state: '已装配', to_state: '已确认', operator: '医保办-张' }));
    repo.appendAudit(auditRow(2, { event: 'writeback.succeeded', charge_line_id: 'CL-1', from_state: '已确认', to_state: '已写回', note: '回执 R-1' }));

    const report = replayBatch(repo, 'B1');
    expect(report.bindings_before).toBe(2);
    expect(report.bindings_after).toBe(2);
    expect(report.receipts_before).toBe(1);
    expect(report.receipts_after).toBe(1);
    expect(report.read_only).toBe(true);
    const line1 = report.replayed.find((item) => item.charge_line_id === 'CL-1')!;
    expect(line1.stored_state).toBe('已写回');
    expect(line1.replayed_state).toBe('已写回');
    expect(line1.consistent).toBe(true);
    expect(line1.trail.join(' | ')).toContain('已确认 → 已写回');
    expect(report.consistent).toBe(true);
    expect(report.diffs).toEqual([]);

    const dir = mkdtempSync(join(tmpdir(), 'replay-'));
    const path = writeReplayReport(report, dir);
    const parsed = JSON.parse(readFileSync(path, 'utf-8'));
    expect(parsed.batch_no).toBe('B1');
    expect(parsed.read_only).toBe(true);
    expect(parsed.replayed).toHaveLength(2);
    closeDatabase(db);
  });

  it('重放结果与库内状态不一致时给出 state_mismatch 差异并定位到费用行', () => {
    const { db, repo } = setup();
    seedBatch(repo);
    // 模拟异常库：审计链记录 CL-2 被拒判，但库内绑定却被改成已确认
    repo.appendAudit(auditRow(1, { event: 'fact.rejected', charge_line_id: 'CL-2', from_state: '已装配', to_state: '已拒判' }));
    db.prepare('UPDATE binding SET bind_state = ? WHERE batch_no = ? AND charge_line_id = ?').run('已确认', 'B1', 'CL-2');
    const report = replayBatch(repo, 'B1');
    const mismatch = report.diffs.find((diff) => diff.kind === 'state_mismatch' && diff.charge_line_id === 'CL-2');
    expect(mismatch).toBeDefined();
    expect(mismatch!.detail).toContain('不一致');
    expect(report.consistent).toBe(false);
    closeDatabase(db);
  });

  it('口径改版：词典 / 模板版本变化逐条列出受影响费用行，绑定状态不被自动改写', () => {
    const { db, repo } = setup();
    seedBatch(repo);
    const report = replayBatch(repo, 'B1', { newLexiconVersion: '2024.12-v1', newTemplateVersion: 'rank-v3' });
    const basisDiffs = report.diffs.filter((diff) => diff.kind === 'basis_version_changed');
    expect(basisDiffs).toHaveLength(2);
    expect(basisDiffs[0]).toMatchObject({ charge_line_id: 'CL-1', old_value: '2024.11-v1', new_value: '2024.12-v1' });
    expect(basisDiffs[0].detail).toContain('不自动改写');
    expect(report.diffs.some((diff) => diff.kind === 'state_mismatch')).toBe(false);
    // 绑定状态原样保留
    expect(repo.getFacts('B1').map((fact) => fact.bind_state)).toEqual(['已装配', '已拒判']);
    closeDatabase(db);
  });

  it('状态为已写回但缺回执号：报 receipt_missing 差异', () => {
    const { db, repo } = setup();
    seedBatch(repo);
    repo.confirmFact('B1', 'CL-1', '医保办-张');
    db.prepare('UPDATE binding SET bind_state = ?, receipt_no = NULL WHERE batch_no = ? AND charge_line_id = ?').run('已写回', 'B1', 'CL-1');
    const report = replayBatch(repo, 'B1');
    expect(report.diffs.some((diff) => diff.kind === 'receipt_missing' && diff.charge_line_id === 'CL-1')).toBe(true);
    closeDatabase(db);
  });
});
