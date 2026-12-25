/**
 * 模型调用审计（任务 8 / 39 / 40）：
 * 每次调用记录 {model, base_url_host, tokens, latency_ms, request_id, input_hash, output_hash,
 * template_version, status, pii_blocked}，只增不改；不记患者可识别字段与明文凭据。
 */
export interface ModelAuditRecord {
  id: number;
  model: string;
  base_url_host: string;
  tokens: number;
  latency_ms: number;
  request_id: string;
  input_hash: string;
  output_hash: string;
  template_version: string;
  status: 'ok' | 'timeout' | 'unreachable' | 'unparsable' | 'schema_invalid' | 'pii_blocked' | 'not_configured';
  pii_blocked: boolean;
  created_at: string;
}

export type ModelAuditSink = (record: ModelAuditRecord) => void;

export class ModelAuditLog {
  private readonly records: ModelAuditRecord[] = [];
  private seq = 0;

  constructor(private readonly sink?: ModelAuditSink) {}

  append(input: Omit<ModelAuditRecord, 'id' | 'created_at'>): ModelAuditRecord {
    // 脱敏：只保留白名单键，防止调用方误传患者字段
    const safe: ModelAuditRecord = {
      id: ++this.seq,
      model: String(input.model ?? ''),
      base_url_host: String(input.base_url_host ?? ''),
      tokens: Number(input.tokens ?? 0),
      latency_ms: Number(input.latency_ms ?? 0),
      request_id: String(input.request_id ?? ''),
      input_hash: String(input.input_hash ?? ''),
      output_hash: String(input.output_hash ?? ''),
      template_version: String(input.template_version ?? ''),
      status: input.status,
      pii_blocked: Boolean(input.pii_blocked),
      created_at: new Date().toISOString(),
    };
    this.records.push(safe);
    this.sink?.(safe);
    return safe;
  }

  /** 只读快照（无更新 / 删除接口） */
  list(): ModelAuditRecord[] {
    return this.records.map((record) => ({ ...record }));
  }

  byStatus(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const record of this.records) counts[record.status] = (counts[record.status] ?? 0) + 1;
    return counts;
  }

  size(): number {
    return this.records.length;
  }
}
