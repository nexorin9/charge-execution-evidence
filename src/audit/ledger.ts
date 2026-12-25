/**
 * 只增不改审计账（任务 44）：哈希链保证不可篡改；写入前做字段白名单与脱敏，
 * 不写患者可识别字段（无更新、无删除接口）。
 */
import { createHash } from 'node:crypto';
import { scanPII } from '../model/pii';

export interface AuditInput {
  event: string;
  batch_no: string;
  charge_line_id?: string;
  from_state?: string | null;
  to_state?: string | null;
  operator?: string;
  rule_ids?: string[];
  candidate_count?: number;
  confidence?: number;
  template_version?: string;
  note?: string;
}

export interface AuditRecord {
  seq: number;
  event: string;
  batch_no: string;
  charge_line_id: string;
  from_state: string | null;
  to_state: string | null;
  operator: string;
  rule_ids: string[];
  candidate_count: number;
  confidence: number;
  template_version: string;
  note: string;
  at: string;
  prev_hash: string;
  hash: string;
}

const ALLOWED_KEYS = ['event', 'batch_no', 'charge_line_id', 'from_state', 'to_state', 'operator', 'rule_ids', 'candidate_count', 'confidence', 'template_version', 'note'] as const;

function sanitizeText(value: string | undefined): string {
  if (!value) return '';
  // 文本字段做 PII 扫描，命中片段替换为 [已脱敏]
  let text = value;
  if (scanPII(text).length > 0) {
    // 用遮蔽值替换命中原文（仅对可定位的简单模式）
    text = text.replace(/\d{17}[\dXx]|(?<!\d)1[3-9]\d{9}(?!\d)/g, '***');
  }
  return text;
}

/** 规范化哈希：固定键序，不含 hash 本身 */
function hashOf(record: Omit<AuditRecord, 'hash'> & { hash?: string }): string {
  const payload = {
    seq: record.seq,
    event: record.event,
    batch_no: record.batch_no,
    charge_line_id: record.charge_line_id,
    from_state: record.from_state,
    to_state: record.to_state,
    operator: record.operator,
    rule_ids: record.rule_ids,
    candidate_count: record.candidate_count,
    confidence: record.confidence,
    template_version: record.template_version,
    note: record.note,
    at: record.at,
    prev_hash: record.prev_hash,
  };
  return createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex');
}

export class AuditLedger {
  private readonly records: AuditRecord[] = [];
  constructor(private readonly persist?: (record: AuditRecord) => void) {}

  /** 追加一条审计事件（只增不改） */
  append(input: AuditInput, at = new Date().toISOString()): AuditRecord {
    const safe: Record<string, unknown> = {};
    for (const key of ALLOWED_KEYS) {
      const value = (input as unknown as Record<string, unknown>)[key];
      if (value !== undefined) safe[key] = typeof value === 'string' ? sanitizeText(value) : value;
    }
    const prevHash = this.records.length > 0 ? this.records[this.records.length - 1].hash : 'GENESIS';
    const seq = this.records.length + 1;
    // 规范化记录（键序固定），哈希按规范化字段计算，校验时可逐字节重算
    const record: AuditRecord = {
      seq,
      event: String(safe.event ?? ''),
      batch_no: String(safe.batch_no ?? ''),
      charge_line_id: String(safe.charge_line_id ?? ''),
      from_state: (safe.from_state as string | null | undefined) ?? null,
      to_state: (safe.to_state as string | null | undefined) ?? null,
      operator: String(safe.operator ?? 'system'),
      rule_ids: Array.isArray(safe.rule_ids) ? (safe.rule_ids as string[]) : [],
      candidate_count: Number(safe.candidate_count ?? 0),
      confidence: Number(safe.confidence ?? 0),
      template_version: String(safe.template_version ?? ''),
      note: String(safe.note ?? ''),
      at,
      prev_hash: prevHash,
      hash: '',
    };
    record.hash = hashOf(record);
    this.records.push(record);
    this.persist?.(record);
    return record;
  }

  list(): AuditRecord[] {
    return this.records.map((record) => ({ ...record }));
  }

  filterByBatch(batchNo: string): AuditRecord[] {
    return this.records.filter((record) => record.batch_no === batchNo);
  }

  /** 校验哈希链完整性 */
  verifyChain(): { ok: boolean; brokenAt: number | null } {
    let prev = 'GENESIS';
    for (const record of this.records) {
      if (record.prev_hash !== prev) return { ok: false, brokenAt: record.seq };
      if (hashOf(record) !== record.hash) return { ok: false, brokenAt: record.seq };
      prev = record.hash;
    }
    return { ok: true, brokenAt: null };
  }

  size(): number {
    return this.records.length;
  }
}
