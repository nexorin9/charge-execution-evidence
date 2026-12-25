/**
 * 状态存储与仓库层（任务 12）：SQLite 六表 + 顺序迁移 + 幂等写入 + 状态保护。
 */
import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from '../src/store/sqlite-shim';
import {
  MIGRATIONS,
  SCHEMA_VERSION,
  appliedMigrations,
  applyMigrations,
  closeDatabase,
  openDatabase,
  schemaVersion,
  tableNames,
} from '../src/store/db';
import { Repository } from '../src/store/repositories';
import { idempotencyKeyFor } from '../src/writeback/client';
import { makeCharge, makeExec, makeFact, makeVisit } from './helpers/fixtures';
import { assembleChargeFacts } from '../src/core/assembler';

const tempDirs: string[] = [];
function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'charge-evidence-test-'));
  tempDirs.push(dir);
  return join(dir, 'nested', 'state.sqlite');
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('SQLite schema 与迁移', () => {
  it('六张业务表 + import_progress + schema_meta 齐备，schema 版本为 2', () => {
    const db = openDatabase(tempDbPath());
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(2);
    expect(appliedMigrations(db)).toEqual([1, 2]);
    expect(tableNames(db)).toEqual(
      expect.arrayContaining(['batch', 'charge_line', 'binding', 'confirmation', 'writeback_receipt', 'audit_event', 'import_progress', 'schema_meta']),
    );
    closeDatabase(db);
  });

  it('重复打开不重复执行迁移；迁移失败在事务内回滚并保留旧版本', () => {
    const path = tempDbPath();
    const db = openDatabase(path);
    expect(applyMigrations(db)).toEqual([]);
    expect(schemaVersion(db)).toBe(2);

    // 追加一个坏迁移（引用不存在的表）：抛错、版本不变、库仍可用
    expect(() =>
      applyMigrations(db, [...MIGRATIONS, { version: 3, name: 'broken', sql: 'ALTER TABLE no_such_table ADD COLUMN x TEXT;' }]),
    ).toThrow(/迁移 v3.*已回滚/);
    expect(schemaVersion(db)).toBe(2);
    expect(tableNames(db)).toContain('binding');
    closeDatabase(db);
  });

  it('内存库可用（不落盘）', () => {
    const db = openDatabase(':memory:', { memory: true });
    expect(schemaVersion(db)).toBe(2);
    const repo = new Repository(db);
    expect(repo.getSchemaVersion()).toBe(repo.expectedSchemaVersion());
    closeDatabase(db);
  });
});

describe('Repository 幂等与状态保护', () => {
  function setup() {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    applyMigrations(db);
    return { db, repo: new Repository(db) };
  }

  it('同批次重复导入：charge_line 行数不变、batch 不重复，保存事实单为 upsert', () => {
    const { db, repo } = setup();
    const charges = [makeCharge({ charge_line_id: 'CL-1', batch_no: 'B1' }), makeCharge({ charge_line_id: 'CL-2', batch_no: 'B1' })];
    const facts = [makeFact({ charge_line: charges[0] }), makeFact({ charge_line: charges[1] })];
    repo.upsertBatch({ batch_no: 'B1', status: '已装配', row_count: 2 });
    expect(repo.saveChargeLines('B1', charges)).toBe(2);
    expect(repo.saveFacts('B1', facts).saved).toBe(2);

    repo.upsertBatch({ batch_no: 'B1', status: '已装配', row_count: 2 });
    expect(repo.saveChargeLines('B1', charges)).toBe(0);
    const again = repo.saveFacts('B1', facts);
    expect(again).toEqual({ saved: 2, lockedSkipped: 0 });
    expect(repo.countChargeLines('B1')).toBe(2);
    expect(repo.listBatches()).toHaveLength(1);
    expect(repo.getFacts('B1')).toHaveLength(2);
    expect(repo.getChargeLines('B1')[0].item_name).toBe(charges[0].item_name);
    closeDatabase(db);
  });

  it('已确认 / 已写回的绑定不被重复导入覆盖（lockedSkipped），其余状态可更新', () => {
    const { db, repo } = setup();
    const charge = makeCharge({ charge_line_id: 'CL-L', batch_no: 'B1' });
    repo.saveFacts('B1', [makeFact({ charge_line: charge, bind_state: '待人工确认' })]);
    repo.confirmFact('B1', 'CL-L', '医保办-张', 'single', '2024-11-05T10:00:00+08:00');
    expect(repo.getFact('B1', 'CL-L')!.bind_state).toBe('已确认');

    const overwrite = repo.saveFacts('B1', [makeFact({ charge_line: charge, bind_state: '已拒判', evidence_refs: [] })]);
    expect(overwrite.lockedSkipped).toBe(1);
    expect(repo.getFact('B1', 'CL-L')!.bind_state).toBe('已确认');
    expect(repo.getFact('B1', 'CL-L')!.confirm_by).toBe('医保办-张');
    closeDatabase(db);
  });

  it('确认 → 写回成功 / 失败 / 撤回：状态机约束生效且留确认记录', () => {
    const { db, repo } = setup();
    const facts = ['A', 'B', 'C'].map((id) => makeFact({ charge_line: makeCharge({ charge_line_id: `CL-${id}`, batch_no: 'B1' }), bind_state: '待人工确认' }));
    repo.saveFacts('B1', facts);

    const confirmed = repo.confirmFact('B1', 'CL-A', '医保办-张');
    expect(confirmed.bind_state).toBe('已确认');
    expect(confirmed.confirm_by).toBe('医保办-张');
    expect(confirmed.confirm_at).toBeTruthy();
    expect(repo.listConfirmations('B1')).toEqual([expect.objectContaining({ charge_line_id: 'CL-A', confirmed_by: '医保办-张', scope: 'single' })]);

    const written = repo.markWrittenBack('B1', 'CL-A', 'RCPT-001');
    expect(written.bind_state).toBe('已写回');
    expect(written.writeback_receipt_no).toBe('RCPT-001');

    // 未确认直接写回被状态机拦截
    expect(() => repo.markWrittenBack('B1', 'CL-B', 'RCPT-X')).toThrow();
    // 已写回不可撤回
    expect(() => repo.withdrawFact('B1', 'CL-A', '医保办-张')).toThrow();
    // 已拒判不可确认
    repo.saveFacts('B1', [makeFact({ charge_line: makeCharge({ charge_line_id: 'CL-R', batch_no: 'B1' }), bind_state: '已拒判', reject_reason: 'NO_CANDIDATE' })]);
    expect(() => repo.confirmFact('B1', 'CL-R', '医保办-张')).toThrow();
    closeDatabase(db);
  });

  it('回执按幂等键 upsert，可查询；审计事件可追加与回读', () => {
    const { db, repo } = setup();
    const key = idempotencyKeyFor('B1', 'CL-A');
    const receipt = {
      batch_no: 'B1',
      charge_line_id: 'CL-A',
      idempotency_key: key,
      receipt_no: 'RCPT-1',
      state: '已受理' as const,
      attempts: 1,
      last_error: null,
      raw: '{"ok":true}',
      updated_at: '2024-11-05T10:00:00+08:00',
    };
    repo.upsertReceipt(receipt);
    repo.upsertReceipt({ ...receipt, receipt_no: 'RCPT-1', state: '已完成', attempts: 1 });
    const stored = repo.getReceipt('B1', 'CL-A')!;
    expect(stored.state).toBe('已完成');
    expect(stored.receipt_no).toBe('RCPT-1');
    expect(stored.idempotency_key).toBe(key);
    expect(repo.listReceipts('B1')).toHaveLength(1);

    const audit = {
      seq: 1,
      event: 'fact.confirmed',
      batch_no: 'B1',
      charge_line_id: 'CL-A',
      from_state: '待人工确认',
      to_state: '已确认',
      operator: '医保办-张',
      rule_ids: ['R1'],
      candidate_count: 1,
      confidence: 0.9,
      template_version: 'rank-v2',
      note: '',
      prev_hash: 'GENESIS',
      hash: 'abc',
      at: '2024-11-05T10:00:00+08:00',
    };
    repo.appendAudit(audit);
    expect(repo.listAudit('B1')).toHaveLength(1);
    expect(repo.listAudit('OTHER')).toHaveLength(0);
    closeDatabase(db);
  });

  it('装配结果写入与状态统计 / 执行去重计数', () => {
    const { db, repo } = setup();
    const visit = makeVisit();
    const exec = makeExec({ execution_uid: 'EX-1' });
    const facts = assembleChargeFacts({
      charges: [
        makeCharge({ charge_line_id: 'CL-1', batch_no: 'B1' }),
        makeCharge({ charge_line_id: 'CL-2', batch_no: 'B1', item_code: 'NONE', item_name: '无关项目' }),
      ],
      executions: [exec],
      visits: [visit],
    });
    repo.saveFacts('B1', facts);
    expect(repo.countByState('B1')).toEqual({ 已装配: 1, 已拒判: 1 });
    expect(repo.distinctExecutionCount()).toBe(1);
    expect(repo.getFact('B1', 'CL-1')!.evidence_refs.length).toBeGreaterThan(1);
    closeDatabase(db);
  });
});
