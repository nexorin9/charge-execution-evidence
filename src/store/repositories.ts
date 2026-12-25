/**
 * 仓库层（任务 12 / 28 / 43 / 46）：批次 / 费用行 / 绑定 / 确认 / 回执 / 审计的读写，
 * 同批次重复导入按 (batch_no, charge_line_id) 唯一键去重；已确认 / 已写回的绑定不被重复导入覆盖。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { BindState, ChargeFact, ChargeLine, ExecutionRecord, VisitFact } from '../core/types';
import { transition, IllegalTransitionError, type StateEvent } from '../core/stateMachine';
import { SCHEMA_VERSION, schemaVersion } from './db';
import type { AuditRecord } from '../audit/ledger';
import type { ReceiptRecord } from '../writeback/receipt';
import { idempotencyKeyFor } from '../writeback/client';

export interface BatchRecord {
  batch_no: string;
  status: string;
  source_origin: string;
  assembled_at: string | null;
  last_pull_at: string | null;
  row_count: number;
  failed_rows: number;
  file_fingerprint: string;
  updated_at: string;
}

export interface ImportProgress {
  batch_no: string;
  completed_line_ids: string[];
  total: number;
  status: 'pending' | 'running' | 'paused' | 'done';
  file_fingerprint: string;
  reason: string;
  updated_at: string;
}

export interface StoredFactRow {
  fact: ChargeFact;
}

const nowIso = (): string => new Date().toISOString();

const LOCKED_STATES: BindState[] = ['已确认', '已写回', '写回失败', '已撤回'];

export class Repository {
  constructor(private readonly db: DatabaseSync) {}

  /** 关闭底层数据库连接（测试清理 / 进程退出前释放文件锁） */
  close(): void {
    this.db.close();
  }

  getSchemaVersion(): number {
    return schemaVersion(this.db);
  }

  expectedSchemaVersion(): number {
    return SCHEMA_VERSION;
  }

  /* ------------------------------ 批次 ------------------------------ */

  upsertBatch(input: Partial<BatchRecord> & { batch_no: string }, at = nowIso()): BatchRecord {
    const existing = this.getBatch(input.batch_no);
    const merged: BatchRecord = {
      batch_no: input.batch_no,
      status: input.status ?? existing?.status ?? '未装配',
      source_origin: input.source_origin ?? existing?.source_origin ?? '',
      assembled_at: input.assembled_at !== undefined ? input.assembled_at : existing?.assembled_at ?? null,
      last_pull_at: input.last_pull_at !== undefined ? input.last_pull_at : existing?.last_pull_at ?? null,
      row_count: input.row_count ?? existing?.row_count ?? 0,
      failed_rows: input.failed_rows ?? existing?.failed_rows ?? 0,
      file_fingerprint: input.file_fingerprint ?? existing?.file_fingerprint ?? '',
      updated_at: at,
    };
    this.db
      .prepare(
        `INSERT INTO batch (batch_no, status, source_origin, assembled_at, last_pull_at, row_count, failed_rows, file_fingerprint, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(batch_no) DO UPDATE SET
           status = excluded.status, source_origin = excluded.source_origin, assembled_at = excluded.assembled_at,
           last_pull_at = excluded.last_pull_at, row_count = excluded.row_count, failed_rows = excluded.failed_rows,
           file_fingerprint = excluded.file_fingerprint, updated_at = excluded.updated_at`,
      )
      .run(merged.batch_no, merged.status, merged.source_origin, merged.assembled_at, merged.last_pull_at, merged.row_count, merged.failed_rows, merged.file_fingerprint, merged.updated_at);
    return merged;
  }

  getBatch(batchNo: string): BatchRecord | null {
    const row = this.db.prepare('SELECT * FROM batch WHERE batch_no = ?').get(batchNo) as BatchRecord | undefined;
    return row ? { ...row } : null;
  }

  listBatches(): BatchRecord[] {
    return (this.db.prepare('SELECT * FROM batch ORDER BY updated_at DESC').all() as unknown as BatchRecord[]).map((row) => ({ ...row }));
  }

  /* ------------------------------ 费用行 ------------------------------ */

  /** 同批次重复导入按 (batch_no, charge_line_id) 唯一键去重；返回新增条数 */
  saveChargeLines(batchNo: string, charges: ChargeLine[], at = nowIso()): number {
    const stmt = this.db.prepare(
      `INSERT INTO charge_line (batch_no, charge_line_id, payload_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(batch_no, charge_line_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
    );
    const before = this.countChargeLines(batchNo);
    for (const charge of charges) {
      stmt.run(batchNo, charge.charge_line_id, JSON.stringify(charge), at, at);
    }
    return this.countChargeLines(batchNo) - before;
  }

  countChargeLines(batchNo: string): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM charge_line WHERE batch_no = ?').get(batchNo) as { n: number };
    return Number(row?.n ?? 0);
  }

  getChargeLines(batchNo: string): ChargeLine[] {
    const rows = this.db.prepare('SELECT payload_json FROM charge_line WHERE batch_no = ? ORDER BY charge_line_id').all(batchNo) as Array<{ payload_json: string }>;
    return rows.map((row) => JSON.parse(row.payload_json) as ChargeLine);
  }

  /* ------------------------------ 绑定 ------------------------------ */

  /** 写入事实单；已确认 / 已写回 / 写回失败 / 已撤回 的绑定不被重复导入覆盖 */
  saveFacts(batchNo: string, facts: ChargeFact[], at = nowIso()): { saved: number; lockedSkipped: number } {
    let saved = 0;
    let lockedSkipped = 0;
    for (const fact of facts) {
      const existing = this.getFact(batchNo, fact.charge_line.charge_line_id);
      if (existing && LOCKED_STATES.includes(existing.bind_state)) {
        lockedSkipped += 1;
        continue;
      }
      const line = fact.charge_line;
      this.db
        .prepare(
          `INSERT INTO charge_line (batch_no, charge_line_id, payload_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(batch_no, charge_line_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
        )
        .run(batchNo, line.charge_line_id, JSON.stringify(line), at, at);
      const payload = JSON.stringify({ ...fact, bind_state: fact.bind_state });
      this.db
        .prepare(
          `INSERT INTO binding (batch_no, charge_line_id, execution_uid, bind_state, confidence, matched_by, basis_clause, is_derived, payload_json, confirmed_by, confirmed_at, receipt_no, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(batch_no, charge_line_id) DO UPDATE SET
             execution_uid = excluded.execution_uid, bind_state = excluded.bind_state, confidence = excluded.confidence,
             matched_by = excluded.matched_by, basis_clause = excluded.basis_clause, is_derived = excluded.is_derived,
             payload_json = excluded.payload_json, confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at,
             receipt_no = excluded.receipt_no, updated_at = excluded.updated_at`,
        )
        .run(
          batchNo,
          line.charge_line_id,
          fact.execution_uid,
          fact.bind_state,
          fact.confidence,
          fact.matched_by,
          fact.basis_clause,
          fact.is_derived ? 1 : 0,
          payload,
          fact.confirm_by ?? null,
          fact.confirm_at ?? null,
          fact.writeback_receipt_no ?? null,
          at,
        );
      saved += 1;
    }
    return { saved, lockedSkipped };
  }

  getFact(batchNo: string, chargeLineId: string): ChargeFact | null {
    const row = this.db
      .prepare('SELECT payload_json, bind_state, confirmed_by, confirmed_at, receipt_no FROM binding WHERE batch_no = ? AND charge_line_id = ?')
      .get(batchNo, chargeLineId) as { payload_json: string; bind_state: BindState; confirmed_by?: string; confirmed_at?: string; receipt_no?: string } | undefined;
    if (!row) return null;
    const fact = JSON.parse(row.payload_json) as ChargeFact;
    return {
      ...fact,
      bind_state: row.bind_state,
      confirm_by: row.confirmed_by ?? fact.confirm_by,
      confirm_at: row.confirmed_at ?? fact.confirm_at,
      writeback_receipt_no: row.receipt_no ?? fact.writeback_receipt_no,
    };
  }

  getFacts(batchNo: string): ChargeFact[] {
    const rows = this.db.prepare('SELECT charge_line_id FROM binding WHERE batch_no = ? ORDER BY charge_line_id').all(batchNo) as Array<{ charge_line_id: string }>;
    return rows.map((row) => this.getFact(batchNo, row.charge_line_id)).filter((fact): fact is ChargeFact => fact !== null);
  }

  /** 仅更新绑定状态与补充字段（状态机守卫在调用方执行） */
  updateBinding(batchNo: string, chargeLineId: string, patch: Partial<ChargeFact> & { bind_state: BindState }, at = nowIso()): ChargeFact {
    const existing = this.getFact(batchNo, chargeLineId);
    if (!existing) throw new Error(`绑定不存在：${batchNo}｜${chargeLineId}`);
    const next: ChargeFact = { ...existing, ...patch };
    this.db
      .prepare(
        `UPDATE binding SET bind_state = ?, confidence = ?, matched_by = ?, basis_clause = ?, payload_json = ?,
           confirmed_by = ?, confirmed_at = ?, receipt_no = ?, updated_at = ? WHERE batch_no = ? AND charge_line_id = ?`,
      )
      .run(
        next.bind_state,
        next.confidence,
        next.matched_by,
        next.basis_clause,
        JSON.stringify(next),
        next.confirm_by ?? null,
        next.confirm_at ?? null,
        next.writeback_receipt_no ?? null,
        at,
        batchNo,
        chargeLineId,
      );
    return next;
  }

  /** 人工确认：唯一能把状态推进到「已确认」的入口 */
  confirmFact(batchNo: string, chargeLineId: string, operator: string, scope: 'single' | 'batch' = 'single', at = nowIso()): ChargeFact {
    const fact = this.getFact(batchNo, chargeLineId);
    if (!fact) throw new Error(`绑定不存在：${batchNo}｜${chargeLineId}`);
    if (fact.bind_state === '已拒判') {
      throw new IllegalTransitionError(`已拒判的费用行不能确认：${chargeLineId}`, { event: 'CONFIRM', from: '已拒判', to: null, operator, at, reason: '已拒判需先补录证据' });
    }
    let state: BindState = fact.bind_state;
    const transitionsAudit: Array<{ from: BindState; to: BindState; event: StateEvent }> = [];
    if (state === '已装配' || state === '未装配') {
      const t1 = transition(state, state === '未装配' ? 'ASSEMBLE' : 'NEED_CONFIRM', { operator, now: at });
      state = t1.to;
      transitionsAudit.push({ from: t1.from, to: t1.to, event: t1.event });
    }
    const t2 = transition(state, 'CONFIRM', { operator, now: at });
    transitionsAudit.push({ from: t2.from, to: t2.to, event: t2.event });
    const updated = this.updateBinding(batchNo, chargeLineId, { bind_state: t2.to, confirm_by: operator, confirm_at: at }, at);
    this.db
      .prepare('INSERT INTO confirmation (batch_no, charge_line_id, confirmed_by, confirmed_at, scope, note) VALUES (?, ?, ?, ?, ?, ?)')
      .run(batchNo, chargeLineId, operator, at, scope, transitionsAudit.map((item) => `${item.from}->${item.to}`).join(';'));
    return updated;
  }

  markWrittenBack(batchNo: string, chargeLineId: string, receiptNo: string, at = nowIso()): ChargeFact {
    const fact = this.getFact(batchNo, chargeLineId);
    if (!fact) throw new Error(`绑定不存在：${batchNo}｜${chargeLineId}`);
    const t = transition(fact.bind_state, 'WRITEBACK_OK', { operator: 'system', now: at });
    return this.updateBinding(batchNo, chargeLineId, { bind_state: t.to, writeback_receipt_no: receiptNo }, at);
  }

  markWritebackFailed(batchNo: string, chargeLineId: string, reason: string, at = nowIso()): ChargeFact {
    const fact = this.getFact(batchNo, chargeLineId);
    if (!fact) throw new Error(`绑定不存在：${batchNo}｜${chargeLineId}`);
    const t = transition(fact.bind_state, 'WRITEBACK_FAIL', { operator: 'system', now: at, reason });
    const updated = this.updateBinding(batchNo, chargeLineId, { bind_state: t.to, missing_records: [...fact.missing_records, `写回失败：${reason}`] }, at);
    return updated;
  }

  withdrawFact(batchNo: string, chargeLineId: string, operator: string, at = nowIso()): ChargeFact {
    const fact = this.getFact(batchNo, chargeLineId);
    if (!fact) throw new Error(`绑定不存在：${batchNo}｜${chargeLineId}`);
    const t = transition(fact.bind_state, 'WITHDRAW', { operator, now: at });
    return this.updateBinding(batchNo, chargeLineId, { bind_state: t.to }, at);
  }

  /* ------------------------------ 回执 ------------------------------ */

  upsertReceipt(receipt: ReceiptRecord): void {
    this.db
      .prepare(
        `INSERT INTO writeback_receipt (batch_no, charge_line_id, idempotency_key, receipt_no, state, attempts, last_error, raw, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(idempotency_key) DO UPDATE SET
           receipt_no = excluded.receipt_no, state = excluded.state, attempts = excluded.attempts,
           last_error = excluded.last_error, raw = excluded.raw, updated_at = excluded.updated_at`,
      )
      .run(receipt.batch_no, receipt.charge_line_id, receipt.idempotency_key, receipt.receipt_no, receipt.state, receipt.attempts, receipt.last_error, receipt.raw, receipt.updated_at, receipt.updated_at);
  }

  getReceipt(batchNo: string, chargeLineId: string): ReceiptRecord | null {
    const key = idempotencyKeyFor(batchNo, chargeLineId);
    const row = this.db.prepare('SELECT * FROM writeback_receipt WHERE idempotency_key = ?').get(key) as Record<string, unknown> | undefined;
    return row ? this.mapReceipt(row) : null;
  }

  listReceipts(batchNo: string): ReceiptRecord[] {
    const rows = this.db.prepare('SELECT * FROM writeback_receipt WHERE batch_no = ? ORDER BY id ASC').all(batchNo) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapReceipt(row));
  }

  private mapReceipt(row: Record<string, unknown>): ReceiptRecord {
    return {
      batch_no: String(row.batch_no),
      charge_line_id: String(row.charge_line_id),
      idempotency_key: String(row.idempotency_key),
      receipt_no: row.receipt_no === null || row.receipt_no === undefined ? null : String(row.receipt_no),
      state: String(row.state) as ReceiptRecord['state'],
      attempts: Number(row.attempts ?? 0),
      last_error: row.last_error === null || row.last_error === undefined ? null : String(row.last_error),
      raw: String(row.raw ?? ''),
      updated_at: String(row.updated_at),
    };
  }

  /* ------------------------------ 确认记录 / 审计 ------------------------------ */

  listConfirmations(batchNo: string): Array<{ charge_line_id: string; confirmed_by: string; confirmed_at: string; scope: string }> {
    return this.db.prepare('SELECT charge_line_id, confirmed_by, confirmed_at, scope FROM confirmation WHERE batch_no = ? ORDER BY id ASC').all(batchNo) as Array<{ charge_line_id: string; confirmed_by: string; confirmed_at: string; scope: string }>;
  }

  appendAudit(record: AuditRecord): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO audit_event (seq, event, batch_no, charge_line_id, from_state, to_state, operator, rule_ids_json, candidate_count, confidence, template_version, note, prev_hash, hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(record.seq, record.event, record.batch_no, record.charge_line_id, record.from_state, record.to_state, record.operator, JSON.stringify(record.rule_ids), record.candidate_count, record.confidence, record.template_version, record.note, record.prev_hash, record.hash, record.at);
  }

  listAudit(batchNo: string): Array<Record<string, unknown>> {
    return this.db.prepare('SELECT * FROM audit_event WHERE batch_no = ? ORDER BY seq ASC').all(batchNo) as Array<Record<string, unknown>>;
  }

  /* ------------------------------ 断点续跑 ------------------------------ */

  saveProgress(progress: ImportProgress): void {
    this.db
      .prepare(
        `INSERT INTO import_progress (batch_no, completed_line_ids_json, total, status, file_fingerprint, reason, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(batch_no) DO UPDATE SET
           completed_line_ids_json = excluded.completed_line_ids_json, total = excluded.total, status = excluded.status,
           file_fingerprint = excluded.file_fingerprint, reason = excluded.reason, updated_at = excluded.updated_at`,
      )
      .run(progress.batch_no, JSON.stringify(progress.completed_line_ids), progress.total, progress.status, progress.file_fingerprint, progress.reason, progress.updated_at);
  }

  getProgress(batchNo: string): ImportProgress | null {
    const row = this.db.prepare('SELECT * FROM import_progress WHERE batch_no = ?').get(batchNo) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      batch_no: String(row.batch_no),
      completed_line_ids: JSON.parse(String(row.completed_line_ids_json ?? '[]')) as string[],
      total: Number(row.total ?? 0),
      status: String(row.status ?? 'pending') as ImportProgress['status'],
      file_fingerprint: String(row.file_fingerprint ?? ''),
      reason: String(row.reason ?? ''),
      updated_at: String(row.updated_at ?? ''),
    };
  }

  clearProgress(batchNo: string): void {
    this.db.prepare('DELETE FROM import_progress WHERE batch_no = ?').run(batchNo);
  }

  /* ------------------------------ 统计 ------------------------------ */

  countByState(batchNo: string): Record<string, number> {
    const rows = this.db.prepare('SELECT bind_state, COUNT(*) AS n FROM binding WHERE batch_no = ? GROUP BY bind_state').all(batchNo) as Array<{ bind_state: string; n: number }>;
    const counts: Record<string, number> = {};
    for (const row of rows) counts[row.bind_state] = Number(row.n);
    return counts;
  }

  /** 执行事实索引：用于跨批次引用去重 */
  distinctExecutionCount(): number {
    const row = this.db.prepare("SELECT COUNT(DISTINCT execution_uid) AS n FROM binding WHERE execution_uid IS NOT NULL AND bind_state != '已拒判'").get() as { n: number };
    return Number(row?.n ?? 0);
  }
}

/** 便捷：把取数结果转成仓库可存的形状（执行 / 住院事实用于装配，不单独落表） */
export interface AssembleSnapshot {
  charges: ChargeLine[];
  executions: ExecutionRecord[];
  visits: VisitFact[];
}
