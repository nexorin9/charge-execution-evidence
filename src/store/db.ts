/**
 * 状态存储（任务 12）：SQLite 六表（batch / charge_line / binding / confirmation /
 * writeback_receipt / audit_event）+ import_progress，schema 版本号与顺序迁移。
 * 使用 Node 22 内置 node:sqlite（免原生编译绑定，桌面壳内同样可用）。
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const SCHEMA_VERSION = 2;

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'core-six-tables',
    sql: `
      CREATE TABLE IF NOT EXISTS batch (
        batch_no TEXT PRIMARY KEY,
        status TEXT NOT NULL DEFAULT '未装配',
        source_origin TEXT DEFAULT '',
        assembled_at TEXT,
        last_pull_at TEXT,
        row_count INTEGER NOT NULL DEFAULT 0,
        failed_rows INTEGER NOT NULL DEFAULT 0,
        file_fingerprint TEXT DEFAULT '',
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS charge_line (
        batch_no TEXT NOT NULL,
        charge_line_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (batch_no, charge_line_id)
      );
      CREATE TABLE IF NOT EXISTS binding (
        batch_no TEXT NOT NULL,
        charge_line_id TEXT NOT NULL,
        execution_uid TEXT,
        bind_state TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0,
        matched_by TEXT NOT NULL DEFAULT '',
        basis_clause TEXT NOT NULL DEFAULT '',
        is_derived INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        confirmed_by TEXT,
        confirmed_at TEXT,
        receipt_no TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (batch_no, charge_line_id)
      );
      CREATE TABLE IF NOT EXISTS confirmation (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        batch_no TEXT NOT NULL,
        charge_line_id TEXT NOT NULL,
        confirmed_by TEXT NOT NULL,
        confirmed_at TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'single',
        note TEXT DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS writeback_receipt (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        batch_no TEXT NOT NULL,
        charge_line_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        receipt_no TEXT,
        state TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        raw TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (idempotency_key)
      );
      CREATE TABLE IF NOT EXISTS audit_event (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        seq INTEGER NOT NULL,
        event TEXT NOT NULL,
        batch_no TEXT NOT NULL,
        charge_line_id TEXT DEFAULT '',
        from_state TEXT,
        to_state TEXT,
        operator TEXT NOT NULL DEFAULT 'system',
        rule_ids_json TEXT DEFAULT '[]',
        candidate_count INTEGER NOT NULL DEFAULT 0,
        confidence REAL NOT NULL DEFAULT 0,
        template_version TEXT DEFAULT '',
        note TEXT DEFAULT '',
        prev_hash TEXT NOT NULL,
        hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_batch ON audit_event(batch_no);
      CREATE INDEX IF NOT EXISTS idx_binding_batch ON binding(batch_no);
    `,
  },
  {
    version: 2,
    name: 'import-progress',
    sql: `
      CREATE TABLE IF NOT EXISTS import_progress (
        batch_no TEXT PRIMARY KEY,
        completed_line_ids_json TEXT NOT NULL DEFAULT '[]',
        total INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        file_fingerprint TEXT DEFAULT '',
        reason TEXT DEFAULT '',
        updated_at TEXT NOT NULL
      );
    `,
  },
];

export interface OpenDbOptions {
  /** 测试用内存库 */
  memory?: boolean;
  now?: () => string;
}

/** 打开 SQLite 库（自动建父目录）并执行迁移 */
export function openDatabase(dbPath: string, options: OpenDbOptions = {}): DatabaseSync {
  if (!options.memory && dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(options.memory ? ':memory:' : dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  applyMigrations(db);
  return db;
}

function ensureMeta(db: DatabaseSync): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
}

export function schemaVersion(db: DatabaseSync): number {
  ensureMeta(db);
  const row = db.prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'").get() as { value?: string } | undefined;
  return row?.value ? Number(row.value) : 0;
}

export function appliedMigrations(db: DatabaseSync): number[] {
  ensureMeta(db);
  const rows = db.prepare("SELECT value FROM schema_meta WHERE key LIKE 'migration:%' ORDER BY key").all() as Array<{ key: string; value: string }>;
  return rows.map((row) => Number(row.value));
}

/**
 * 顺序执行迁移：每个迁移在事务内执行，失败回滚并保留旧库（不破坏现场数据）；
 * 已执行的版本不重复执行。
 */
export function applyMigrations(db: DatabaseSync, migrations: Migration[] = MIGRATIONS): number[] {
  ensureMeta(db);
  const applied: number[] = [];
  const current = schemaVersion(db);
  for (const migration of [...migrations].sort((a, b) => a.version - b.version)) {
    if (migration.version <= current) continue;
    db.exec('BEGIN');
    try {
      db.exec(migration.sql);
      db.prepare("INSERT OR REPLACE INTO schema_meta (key, value) VALUES (?, ?)").run(`migration:${String(migration.version).padStart(3, '0')}`, String(migration.version));
      db.prepare("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', ?)").run(String(migration.version));
      db.exec('COMMIT');
      applied.push(migration.version);
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`迁移 v${migration.version}（${migration.name}）失败，已回滚保留旧库：${String((error as Error)?.message ?? error)}`);
    }
  }
  return applied;
}

/** 业务表清单（测试断言六表齐备） */
export function tableNames(db: DatabaseSync): string[] {
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

export function closeDatabase(db: DatabaseSync): void {
  db.close();
}
