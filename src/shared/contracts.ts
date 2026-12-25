/**
 * IPC 通道与渲染层数据契约（任务 48）：渲染层与主进程共用同一份类型。
 * 渲染层拿不到凭据与患者可识别字段（visit_no 已遮蔽、无凭据值）。
 */
import type { BindState, ChargeCategory, ChargeFact, StructuredError } from '../core/types';

export const IPC_CHANNELS = {
  listBatches: 'batches:list',
  assembleBatch: 'batch:assemble',
  listFacts: 'facts:list',
  factSlices: 'facts:slices',
  confirmFact: 'fact:confirm',
  confirmBatch: 'fact:confirm-batch',
  writebackBatch: 'fact:writeback',
  withdrawFact: 'fact:withdraw',
  exportEvidence: 'evidence:export',
  rejections: 'rejections:list',
  runtimeSummary: 'runtime:summary',
  settingsInfo: 'settings:info',
  sourceRow: 'source:row',
  auditList: 'audit:list',
  receipts: 'receipts:list',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

export const IPC_CHANNEL_LIST: IpcChannel[] = Object.values(IPC_CHANNELS);

export interface IpcOk<T> {
  ok: true;
  data: T;
}

export interface IpcErr {
  ok: false;
  error: StructuredError;
}

export type IpcResult<T> = IpcOk<T> | IpcErr;

/** 渲染层费用行视图：不含 visit_no 明文、不含结算清单内部标识 */
export interface ChargeLineView {
  charge_line_id: string;
  batch_no: string;
  /** 住院号已遮蔽（仅露前 2 后 2） */
  visit_no_masked: string;
  item_code: string;
  item_name: string;
  amount: number;
  quantity: number;
  unit: string;
  charge_date: string;
  dept_code: string;
  dept_name: string;
  category: ChargeCategory;
  is_daily_billed: boolean;
  source_row_ref: string;
}

export interface EvidenceRefView {
  kind: string;
  ref: string;
  source_row_ref: string;
  label: string;
}

export interface SliceView {
  label: string;
  value: string;
  missing: boolean;
  failed: boolean;
  source: string;
}

/** 费用事实单视图（渲染层唯一数据形状） */
export interface FactView {
  charge_line: ChargeLineView;
  execution_uid: string | null;
  evidence_refs: EvidenceRefView[];
  is_derived: boolean;
  bind_state: BindState;
  confidence: number;
  matched_by: string;
  basis_clause: string;
  missing_records: string[];
  reject_reason?: string;
  confirm_by?: string;
  confirm_at?: string;
  writeback_receipt_no?: string;
  lexicon_version?: string;
  template_version?: string;
  slices: SliceView[];
}

export interface BatchView {
  batch_no: string;
  status: string;
  source_origin: string;
  assembled_at: string | null;
  last_pull_at: string | null;
  row_count: number;
  failed_rows: number;
  counts: Record<string, number>;
  total_amount: number;
  pending_count: number;
  rejected_count: number;
  confirmed_count: number;
  written_count: number;
}

export interface AssembleBatchRequest {
  batch_no: string;
}

export interface AssembleBatchResponse {
  batch: BatchView;
  facts: FactView[];
  summary: {
    assembled: number;
    rejected: number;
    pending: number;
    skipped_rows: number;
    elapsed_ms: number;
    source_origin: string;
  };
}

export interface ListFactsRequest {
  batch_no: string;
}

export interface ConfirmFactRequest {
  batch_no: string;
  charge_line_id: string;
  operator?: string;
}

export interface ConfirmBatchRequest {
  batch_no: string;
  charge_line_ids: string[];
  operator?: string;
}

export interface WritebackBatchRequest {
  batch_no: string;
  charge_line_ids?: string[];
}

export interface WritebackItemResult {
  charge_line_id: string;
  ok: boolean;
  receipt_no?: string;
  failure?: { category: string; retryable: boolean; message: string; raw: string };
}

export interface WritebackBatchResponse {
  batch_no: string;
  results: WritebackItemResult[];
  succeeded: number;
  failed: number;
  /** 写回端点（脱敏：只露 host） */
  endpoint_host: string;
  facts: FactView[];
}

export interface ExportEvidenceRequest {
  batch_no: string;
}

export interface ExportEvidenceResponse {
  file_name: string;
  file_path: string;
  csv: string;
  row_count: number;
  columns: string[];
  summary: {
    total_rows: number;
    assembled: number;
    pending_confirm: number;
    confirmed: number;
    written_back: number;
    rejected: number;
    failed_rows: number;
    writeback_success: number;
    total_amount: string;
  };
}

export interface RejectionItemView {
  charge_line_id: string;
  item_name: string;
  amount: number;
  source_row_ref: string;
  reason_code: string;
  reason_label: string;
  group: string;
  missing_records: string[];
  items: Array<{ field: string; system: string; source_row_ref: string; hint: string }>;
}

export interface CredentialStatusView {
  key: string;
  group: string;
  configured: boolean;
  hint: string;
}

export interface RuntimeSummaryView {
  app_version: string;
  schema_version: number;
  engine_mode: 'deterministic' | 'model_degraded' | 'model_reachable';
  model_configured: boolean;
  writeback_configured: boolean;
  inbox_dir: string;
  out_dir: string;
  data_dir: string;
  db_path: string;
  pull_interval_ms: number;
  last_event: { type: string; batch_no: string; at: string } | null;
}

export interface SettingsInfoView {
  app_version: string;
  schema_version: number;
  paths: { inbox_dir: string; out_dir: string; data_dir: string; db_path: string; logs_dir: string };
  credentials: CredentialStatusView[];
  engine: { lexicon_version: string; template_version: string; confidence_threshold: number; tie_policy: string };
}

export interface SourceRowRequest {
  source_row_ref: string;
}

export interface SourceRowView {
  source_row_ref: string;
  file_name: string;
  sheet_name: string;
  row_number: number;
  headers: string[];
  values: string[];
  available: boolean;
  note?: string;
}

export interface AuditEventView {
  seq: number;
  event: string;
  batch_no: string;
  charge_line_id: string;
  from_state: string | null;
  to_state: string | null;
  operator: string;
  at: string;
  rule_ids: string[];
  note: string;
}

export interface ReceiptView {
  batch_no: string;
  charge_line_id: string;
  idempotency_key: string;
  receipt_no: string | null;
  state: string;
  attempts: number;
  last_error: string | null;
  updated_at: string;
}

/** 预加载脚本暴露给渲染层的窄接口 */
export interface EvidenceBridge {
  invoke<T = unknown>(channel: IpcChannel, payload?: unknown): Promise<IpcResult<T>>;
  platform: string;
}

/** 住院号遮蔽：只露前 2 后 2 */
export function maskVisitNo(visitNo: string): string {
  const value = visitNo ?? '';
  if (value.length <= 4) return value ? `${value[0]}***` : '';
  return `${value.slice(0, 2)}***${value.slice(-2)}`;
}

/** 把文本里的住院号引用（visit:<住院号>）替换为遮蔽形态，视图层永不出现住院号明文 */
export function sanitizeVisitRefs(text: string, visitNo: string): string {
  if (!visitNo) return text;
  return text.split(`visit:${visitNo}`).join(`visit:${maskVisitNo(visitNo)}`);
}

/** 主进程内部 ChargeFact → 渲染层 FactView（同时裁剪敏感字段） */
export function toFactView(fact: ChargeFact, slices: SliceView[]): FactView {
  const rawVisitNo = fact.charge_line.visit_no;
  return {
    charge_line: {
      charge_line_id: fact.charge_line.charge_line_id,
      batch_no: fact.charge_line.batch_no,
      visit_no_masked: maskVisitNo(fact.charge_line.visit_no),
      item_code: fact.charge_line.item_code,
      item_name: fact.charge_line.item_name,
      amount: fact.charge_line.amount,
      quantity: fact.charge_line.quantity,
      unit: fact.charge_line.unit,
      charge_date: fact.charge_line.charge_date,
      dept_code: fact.charge_line.dept_code,
      dept_name: fact.charge_line.dept_name,
      category: fact.charge_line.category,
      is_daily_billed: fact.charge_line.is_daily_billed,
      source_row_ref: fact.charge_line.source_row_ref,
    },
    execution_uid: fact.execution_uid ? sanitizeVisitRefs(fact.execution_uid, rawVisitNo) : fact.execution_uid,
    evidence_refs: fact.evidence_refs.map((ref) => ({ kind: ref.kind, ref: sanitizeVisitRefs(ref.ref, rawVisitNo), source_row_ref: ref.source_row_ref, label: ref.label })),
    is_derived: fact.is_derived,
    bind_state: fact.bind_state,
    confidence: fact.confidence,
    matched_by: fact.matched_by,
    basis_clause: fact.basis_clause,
    missing_records: [...fact.missing_records],
    reject_reason: fact.reject_reason,
    confirm_by: fact.confirm_by,
    confirm_at: fact.confirm_at,
    writeback_receipt_no: fact.writeback_receipt_no,
    lexicon_version: fact.lexicon_version,
    template_version: fact.template_version,
    slices,
  };
}

export function ipcOk<T>(data: T): IpcOk<T> {
  return { ok: true, data };
}

export function ipcErr(code: string, message: string, action: string, detail?: string[]): IpcErr {
  return { ok: false, error: { code, message, action, detail } };
}
