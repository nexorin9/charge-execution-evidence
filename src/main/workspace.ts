/**
 * 主进程业务服务：把内核 / 适配器 / 仓库 / 审计 / 写回编排成 IPC 与 CLI 共用的能力。
 * 所有对外方法都返回视图模型（裁剪敏感字段）或抛结构化错误。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import XLSX from 'xlsx';
import { loadConfig, credentialStatus, type AppConfig } from '../config';
import { assembleChargeFacts, normalizeExecutions } from '../core/assembler';
import { exportEvidenceCsv, formatSummary } from '../core/evidence/export';
import { getAttribute, slicesOf } from '../core/evidence/slices';
import { LEXICON_VERSION } from '../core/semantics/lexicon';
import { CONFIDENCE_THRESHOLD } from '../core/resolver';
import { buildMissingItems, REJECT_REASON_META, rejectionStats } from '../core/resolver/rejections';
import { IllegalTransitionError } from '../core/stateMachine';
import type { ChargeFact, ChargeLine, ExecutionRecord, VisitFact } from '../core/types';
import { readDroppedFile, parseCsv } from '../adapters/file-drop/reader';
import { DirectoryDropSource } from '../adapters/file-drop/drop';
import { AdapterError, toUserMessage } from '../adapters/errors';
import { AuditLedger } from '../audit/ledger';
import { EventBus, type BatchEventType } from '../audit/events';
import { openDatabase } from '../store/db';
import { Repository, type BatchRecord } from '../store/repositories';
import { applyWritebackOutcome, createReceipt } from '../writeback/receipt';
import { buildBindingPayload, WritebackClient } from '../writeback/client';
import {
  sanitizeVisitRefs,
  toFactView,
  type AssembleBatchResponse,
  type AuditEventView,
  type BatchView,
  type ExportEvidenceResponse,
  type FactView,
  type ReceiptView,
  type RejectionItemView,
  type RuntimeSummaryView,
  type SettingsInfoView,
  type SourceRowView,
  type WritebackBatchResponse,
  type WritebackItemResult,
} from '../shared/contracts';

const APP_VERSION = '0.2.0';

export interface WorkspaceOptions {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  /** 测试用内存库 */
  memoryDb?: boolean;
  /** 注入写回 transport（测试用本地协议替身） */
  fetchImpl?: typeof fetch;
}

export class WorkspaceService {
  readonly config: AppConfig;
  readonly repo: Repository;
  readonly ledger: AuditLedger;
  readonly bus = new EventBus();
  private readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  private readonly fetchImpl?: typeof fetch;
  private lastEvent: { type: string; batch_no: string; at: string } | null = null;

  constructor(options: WorkspaceOptions = {}) {
    this.env = options.env ?? process.env;
    this.cwd = options.cwd ?? process.cwd();
    this.fetchImpl = options.fetchImpl;
    this.config = loadConfig(this.env, this.cwd);
    for (const dir of [this.config.inboxDir, this.config.outDir, this.config.dataDir, this.config.logsDir]) {
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    }
    const db = openDatabase(this.config.dbPath, { memory: options.memoryDb ?? false });
    this.repo = new Repository(db);
    this.ledger = new AuditLedger((record) => this.repo.appendAudit(record));
  }

  /** 释放数据库文件锁（CLI / 测试进程退出前调用） */
  close(): void {
    this.repo.close();
  }

  /* ------------------------------ 错误归一 ------------------------------ */

  static toStructuredError(error: unknown, fallbackAction = '查看日志定位后重试'): { code: string; message: string; action: string; detail?: string[] } {
    if (error instanceof AdapterError) return toUserMessage(error.code, error.detail);
    if (error instanceof IllegalTransitionError) {
      return { code: error.code, message: error.message, action: '按合法流程操作：先人工确认（待人工确认 → 已确认）再写回；已撤回不能再次确认', detail: [JSON.stringify(error.audit)] };
    }
    const message = String((error as Error)?.message ?? error);
    if (/E_CONFIG_MISSING/.test(message)) return { code: 'E_CONFIG_MISSING', message, action: '按 .env.example 配置对应环境变量后重试' };
    return { code: 'E_INTERNAL', message, action: fallbackAction };
  }

  /* ------------------------------ 批次 ------------------------------ */

  private scanInbox(): void {
    if (!existsSync(this.config.inboxDir)) return;
    for (const name of readdirSync(this.config.inboxDir)) {
      const dir = join(this.config.inboxDir, name);
      if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
      const files = readdirSync(dir).filter((file) => /\.(xlsx|xls|csv)$/i.test(file) && !file.startsWith('~$'));
      if (files.length === 0) continue;
      const existing = this.repo.getBatch(name);
      if (existing && existing.status !== '未装配') continue;
      const meta = files
        .map((file) => `${file}:${statSync(join(dir, file)).size}`)
        .sort()
        .join('|');
      this.repo.upsertBatch({ batch_no: name, status: existing?.status ?? '未装配', source_origin: 'file-drop', file_fingerprint: meta });
    }
  }

  private toBatchView(batch: BatchRecord): BatchView {
    const facts = this.repo.getFacts(batch.batch_no);
    const counts = this.repo.countByState(batch.batch_no);
    return {
      batch_no: batch.batch_no,
      status: batch.status,
      source_origin: batch.source_origin,
      assembled_at: batch.assembled_at,
      last_pull_at: batch.last_pull_at,
      row_count: batch.row_count || facts.length,
      failed_rows: batch.failed_rows,
      counts,
      total_amount: Math.round(facts.reduce((sum, fact) => sum + fact.charge_line.amount, 0) * 100) / 100,
      pending_count: (counts['待人工确认'] ?? 0) + (counts['写回失败'] ?? 0),
      rejected_count: counts['已拒判'] ?? 0,
      confirmed_count: counts['已确认'] ?? 0,
      written_count: counts['已写回'] ?? 0,
    };
  }

  listBatches(): BatchView[] {
    this.scanInbox();
    const batches = this.repo.listBatches().map((batch) => this.toBatchView(batch));
    // 样例批次兜底展示（仅当尚无任何批次时，便于首次打开即可操作）
    if (batches.length === 0) {
      const sample = resolve(this.cwd, 'tests', 'samples', 'settlement_batch_001.xlsx');
      if (existsSync(sample)) {
        batches.push({
          batch_no: 'settlement_batch_001',
          status: '未装配',
          source_origin: 'sample-fallback',
          assembled_at: null,
          last_pull_at: null,
          row_count: 8,
          failed_rows: 2,
          counts: {},
          total_amount: 0,
          pending_count: 0,
          rejected_count: 0,
          confirmed_count: 0,
          written_count: 0,
        });
      }
    }
    return batches;
  }

  /* ------------------------------ 装配 ------------------------------ */

  private loadBatchInput(batchNo: string): { charges: ChargeLine[]; executions: ExecutionRecord[]; visits: VisitFact[]; skipped: Array<{ sheet: string; rowNumber: number; reason: string; raw: string; source_row_ref: string }>; origin: string } {
    const drop = new DirectoryDropSource(this.config.inboxDir);
    const files = drop.listBatchFiles(batchNo);
    if (files.length > 0) {
      const merged = { charges: [] as ChargeLine[], executions: [] as ExecutionRecord[], visits: [] as VisitFact[], skipped: [] as Array<{ sheet: string; rowNumber: number; reason: string; raw: string; source_row_ref: string }>, origin: 'file-drop' };
      const seen = new Set<string>();
      for (const file of files) {
        const read = readDroppedFile(file, batchNo);
        for (const charge of read.chargeLines) {
          const key = `${charge.batch_no}|${charge.charge_line_id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          merged.charges.push(charge);
        }
        merged.executions.push(...read.executions);
        merged.visits.push(...read.visits);
        merged.skipped.push(...read.rejected);
      }
      return merged;
    }
    // 离线演示 / 验证：投递目录未就绪时回落到仓内脱敏样例（显式标注来源）
    const sample = resolve(this.cwd, 'tests', 'samples', `${batchNo}.xlsx`);
    if (existsSync(sample) && this.env.CHARGE_ALLOW_SAMPLE_FALLBACK !== '0') {
      const read = readDroppedFile(sample, batchNo);
      return { charges: read.chargeLines, executions: read.executions, visits: read.visits, skipped: read.rejected, origin: 'samples' };
    }
    throw new AdapterError('E_DIR_NOT_READY', [`批次 ${batchNo} 未就绪：把结算清单放进 ${join(this.config.inboxDir, batchNo)}/`]);
  }

  private emit(type: BatchEventType, batchNo: string, payload: Record<string, unknown>, chargeLineId?: string): void {
    const event = this.bus.broadcast({ type, batch_no: batchNo, charge_line_id: chargeLineId, payload });
    this.lastEvent = { type, batch_no: batchNo, at: event.at };
  }

  private toFactViews(facts: ChargeFact[]): FactView[] {
    return facts.map((fact) =>
      toFactView(
        fact,
        slicesOf(fact).map((slice) => ({
          label: slice.label,
          value: sanitizeVisitRefs(String(slice.value), fact.charge_line.visit_no),
          missing: slice.missing,
          failed: slice.failed,
          source: slice.source,
        })),
      ),
    );
  }

  assembleBatch(batchNo: string): AssembleBatchResponse {
    const started = Date.now();
    const at = new Date().toISOString();
    const input = this.loadBatchInput(batchNo);
    const executions = normalizeExecutions(input.executions);
    const facts = assembleChargeFacts({ charges: input.charges, executions, visits: input.visits });

    this.repo.upsertBatch({
      batch_no: batchNo,
      status: '已装配',
      source_origin: input.origin,
      assembled_at: at,
      last_pull_at: at,
      row_count: input.charges.length,
      failed_rows: input.skipped.length,
      file_fingerprint: `${input.charges.length}:${input.skipped.length}`,
    });
    this.repo.saveChargeLines(batchNo, input.charges, at);
    this.repo.saveFacts(batchNo, facts, at);

    this.ledger.append(
      {
        event: 'batch.assembled',
        batch_no: batchNo,
        operator: 'workspace',
        to_state: '已装配',
        candidate_count: facts.length,
        note: `装配 ${facts.length} 条事实单，跳过 ${input.skipped.length} 行`,
      },
      at,
    );
    for (const fact of facts) {
      if (fact.bind_state === '已拒判') {
        this.ledger.append(
          {
            event: 'fact.rejected',
            batch_no: batchNo,
            charge_line_id: fact.charge_line.charge_line_id,
            to_state: '已拒判',
            rule_ids: [fact.matched_by.replace('rule:', '')],
            candidate_count: 0,
            confidence: fact.confidence,
            template_version: fact.template_version ?? '',
            note: fact.reject_reason ?? '',
          },
          at,
        );
      }
    }
    this.emit('batch.assembled', batchNo, { facts: facts.length, skipped: input.skipped.length });
    for (const fact of facts) {
      if (fact.bind_state === '已拒判') this.emit('fact.rejected', batchNo, { reason: fact.reject_reason ?? 'NO_CANDIDATE' }, fact.charge_line.charge_line_id);
    }

    const batch = this.repo.getBatch(batchNo)!;
    const assembled = facts.filter((fact) => fact.bind_state === '已装配').length;
    const rejected = facts.filter((fact) => fact.bind_state === '已拒判').length;
    return {
      batch: this.toBatchView(batch),
      facts: this.toFactViews(this.repo.getFacts(batchNo)),
      summary: {
        assembled,
        rejected,
        pending: 0,
        skipped_rows: input.skipped.length,
        elapsed_ms: Date.now() - started,
        source_origin: input.origin,
      },
    };
  }

  listFacts(batchNo: string): FactView[] {
    return this.toFactViews(this.repo.getFacts(batchNo));
  }

  /* ------------------------------ 确认 / 写回 / 撤回 ------------------------------ */

  confirmFact(batchNo: string, chargeLineId: string, operator = '医保办结算岗'): FactView {
    const at = new Date().toISOString();
    const updated = this.repo.confirmFact(batchNo, chargeLineId, operator, 'single', at);
    this.ledger.append(
      {
        event: 'fact.confirmed',
        batch_no: batchNo,
        charge_line_id: chargeLineId,
        from_state: '待人工确认',
        to_state: '已确认',
        operator,
        rule_ids: updated.matched_by.startsWith('rule:') ? [updated.matched_by.slice(5)] : [],
        confidence: updated.confidence,
        template_version: updated.template_version ?? '',
      },
      at,
    );
    this.emit('fact.confirmed', batchNo, { operator }, chargeLineId);
    return this.toFactViews([updated])[0];
  }

  confirmBatch(batchNo: string, chargeLineIds: string[], operator = '医保办结算岗'): FactView[] {
    return chargeLineIds.map((id) => this.confirmFact(batchNo, id, operator));
  }

  async writebackBatch(batchNo: string, chargeLineIds?: string[]): Promise<WritebackBatchResponse> {
    const all = this.repo.getFacts(batchNo);
    const targets = chargeLineIds ? all.filter((fact) => chargeLineIds.includes(fact.charge_line.charge_line_id)) : all.filter((fact) => ['已确认', '写回失败'].includes(fact.bind_state));
    const client = WritebackClient.fromEnv(this.env, this.fetchImpl);
    const results: WritebackItemResult[] = [];
    const at = new Date().toISOString();
    for (const fact of targets) {
      const lineId = fact.charge_line.charge_line_id;
      if (fact.bind_state === '已写回') {
        results.push({ charge_line_id: lineId, ok: true, receipt_no: fact.writeback_receipt_no });
        continue;
      }
      if (fact.bind_state !== '已确认' && fact.bind_state !== '写回失败') {
        results.push({ charge_line_id: lineId, ok: false, failure: { category: 'BUSINESS', retryable: false, message: `当前状态为「${fact.bind_state}」，只有已确认的费用行才能写回`, raw: '' } });
        continue;
      }
      let payload;
      try {
        payload = buildBindingPayload(fact, fact.confirm_by ?? '医保办结算岗', fact.confirm_at ?? at);
      } catch (error) {
        results.push({ charge_line_id: lineId, ok: false, failure: { category: 'BUSINESS', retryable: false, message: String((error as Error).message), raw: '' } });
        continue;
      }
      const outcome = await client.writeBinding(payload);
      const existingReceipt = this.repo.getReceipt(batchNo, lineId) ?? createReceipt(batchNo, lineId, outcome.idempotencyKey, at);
      const receipt = applyWritebackOutcome(
        existingReceipt,
        outcome.ok
          ? { ok: true, receiptNo: outcome.receiptNo!, receiptState: outcome.receiptState ?? 'accepted' }
          : { ok: false, retryable: outcome.failure?.retryable ?? false, message: outcome.failure?.message ?? '写回失败', raw: outcome.failure?.raw ?? '' },
        at,
      );
      this.repo.upsertReceipt(receipt);
      if (outcome.ok) {
        this.repo.markWrittenBack(batchNo, lineId, outcome.receiptNo!, at);
        this.ledger.append(
          { event: 'writeback.succeeded', batch_no: batchNo, charge_line_id: lineId, from_state: '已确认', to_state: '已写回', operator: 'system', note: `回执 ${outcome.receiptNo}` },
          at,
        );
        this.emit('writeback.succeeded', batchNo, { receipt_no: outcome.receiptNo }, lineId);
        results.push({ charge_line_id: lineId, ok: true, receipt_no: outcome.receiptNo });
      } else {
        this.repo.markWritebackFailed(batchNo, lineId, outcome.failure?.message ?? '写回失败', at);
        this.ledger.append(
          { event: 'writeback.failed', batch_no: batchNo, charge_line_id: lineId, from_state: fact.bind_state, to_state: '写回失败', operator: 'system', note: outcome.failure?.message ?? '' },
          at,
        );
        this.emit('writeback.failed', batchNo, { message: outcome.failure?.message ?? '' }, lineId);
        results.push({
          charge_line_id: lineId,
          ok: false,
          failure: {
            category: outcome.failure?.category ?? 'BUSINESS',
            retryable: outcome.failure?.retryable ?? false,
            message: outcome.failure?.message ?? '写回失败',
            raw: outcome.failure?.raw ?? '',
          },
        });
      }
    }
    const host = (() => {
      try {
        return this.config.writeback.baseUrl ? new URL(this.config.writeback.baseUrl).host : '';
      } catch {
        return '';
      }
    })();
    return {
      batch_no: batchNo,
      results,
      succeeded: results.filter((item) => item.ok).length,
      failed: results.filter((item) => !item.ok).length,
      endpoint_host: host,
      facts: this.listFacts(batchNo),
    };
  }

  withdrawFact(batchNo: string, chargeLineId: string, operator = '医保办结算岗'): FactView {
    const updated = this.repo.withdrawFact(batchNo, chargeLineId, operator);
    this.ledger.append({ event: 'fact.withdrawn', batch_no: batchNo, charge_line_id: chargeLineId, from_state: '已确认', to_state: '已撤回', operator });
    return this.toFactViews([updated])[0];
  }

  /* ------------------------------ 导出 / 拒判 ------------------------------ */

  exportEvidence(batchNo: string): ExportEvidenceResponse {
    const facts = this.repo.getFacts(batchNo);
    if (facts.length === 0) {
      throw new AdapterError('E_DIR_NOT_READY', [`批次 ${batchNo} 尚未装配，先装配再导出举证表`]);
    }
    const exported = exportEvidenceCsv(facts, []);
    const fileName = `evidence-${batchNo}.csv`;
    const filePath = join(this.config.outDir, fileName);
    writeFileSync(filePath, exported.csv, 'utf8');
    this.ledger.append({ event: 'evidence.exported', batch_no: batchNo, operator: 'workspace', note: `${exported.row_count} 行` });
    return {
      file_name: fileName,
      file_path: filePath,
      csv: exported.csv,
      row_count: exported.row_count,
      columns: [...exported.columns],
      summary: exported.summary,
    };
  }

  rejections(batchNo: string): RejectionItemView[] {
    const facts = this.repo.getFacts(batchNo);
    return facts
      .filter((fact) => fact.bind_state === '已拒判')
      .map((fact) => {
        const reason = fact.reject_reason ?? 'NO_CANDIDATE';
        const meta = REJECT_REASON_META[reason] ?? REJECT_REASON_META.NO_CANDIDATE;
        return {
          charge_line_id: fact.charge_line.charge_line_id,
          item_name: fact.charge_line.item_name,
          amount: fact.charge_line.amount,
          source_row_ref: fact.charge_line.source_row_ref,
          reason_code: reason,
          reason_label: meta.label,
          group: meta.group,
          missing_records: fact.missing_records,
          items: buildMissingItems(fact),
        };
      });
  }

  rejectionStatsText(batchNo: string): string {
    const facts = this.repo.getFacts(batchNo);
    const stats = rejectionStats(facts);
    return Object.entries(stats)
      .map(([code, count]) => `${REJECT_REASON_META[code as keyof typeof REJECT_REASON_META]?.label ?? code} ${count}`)
      .join(' / ');
  }

  /* ------------------------------ 摘要 / 设置 / 源行 ------------------------------ */

  runtimeSummary(): RuntimeSummaryView {
    return {
      app_version: APP_VERSION,
      schema_version: this.repo.getSchemaVersion(),
      engine_mode: this.config.model.baseUrl && this.config.model.apiKey && this.config.model.model ? 'model_reachable' : 'deterministic',
      model_configured: Boolean(this.config.model.baseUrl && this.config.model.apiKey && this.config.model.model),
      writeback_configured: Boolean(this.config.writeback.baseUrl && this.config.writeback.token),
      inbox_dir: this.config.inboxDir,
      out_dir: this.config.outDir,
      data_dir: this.config.dataDir,
      db_path: this.config.dbPath,
      pull_interval_ms: this.config.pullIntervalMs,
      last_event: this.lastEvent,
    };
  }

  settingsInfo(): SettingsInfoView {
    return {
      app_version: APP_VERSION,
      schema_version: this.repo.getSchemaVersion(),
      paths: {
        inbox_dir: this.config.inboxDir,
        out_dir: this.config.outDir,
        data_dir: this.config.dataDir,
        db_path: this.config.dbPath,
        logs_dir: this.config.logsDir,
      },
      credentials: credentialStatus(this.config),
      engine: {
        lexicon_version: LEXICON_VERSION,
        template_version: this.config.model.templateVersion,
        confidence_threshold: CONFIDENCE_THRESHOLD,
        tie_policy: '同分一律拒判，列出全部候选，不替人挑一个',
      },
    };
  }

  getSourceRow(sourceRowRef: string): SourceRowView {
    const parts = sourceRowRef.split('#');
    const fileName = parts[0] ?? '';
    const rowMatch = /(\d+)$/.exec(sourceRowRef);
    const rowNumber = rowMatch ? Number(rowMatch[1]) : 0;
    const sheetName = parts.length === 3 ? parts[1] : '';
    const base = {
      source_row_ref: sourceRowRef,
      file_name: fileName,
      sheet_name: sheetName,
      row_number: rowNumber,
      headers: [] as string[],
      values: [] as string[],
    };
    const candidates = [resolve(this.cwd, 'tests', 'samples', fileName), resolve(this.config.outDir, fileName), resolve(this.config.inboxDir, fileName), resolve(this.config.inboxDir, sheetName, fileName)];
    const found = candidates.find((candidate) => existsSync(candidate));
    if (!found) {
      return { ...base, available: false, note: '源文件不在本机可读路径（可能来自院内接口，原始行锚点仍可用于核对）' };
    }
    try {
      if (/\.xlsx?$/i.test(found)) {
        const workbook = XLSX.readFile(found, { cellDates: false });
        const worksheet = workbook.Sheets[sheetName || workbook.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: false, defval: '' }) as string[][];
        return { ...base, sheet_name: sheetName || workbook.SheetNames[0], headers: (rows[0] ?? []).map(String), values: (rows[rowNumber - 1] ?? []).map(String), available: rowNumber > 0 && rowNumber <= rows.length };
      }
      if (/\.csv$/i.test(found)) {
        const text = readFileSync(found, 'utf-8');
        const rows = parseCsv(text);
        return { ...base, headers: (rows[0] ?? []).map(String), values: (rows[rowNumber - 1] ?? []).map(String), available: rowNumber > 0 && rowNumber <= rows.length };
      }
    } catch (error) {
      return { ...base, available: false, note: `源文件读取失败：${String((error as Error)?.message ?? error)}` };
    }
    return { ...base, available: false, note: '不支持的源文件格式' };
  }

  auditList(batchNo: string): AuditEventView[] {
    return this.repo.listAudit(batchNo).map((row) => ({
      seq: Number(row.seq ?? 0),
      event: String(row.event ?? ''),
      batch_no: String(row.batch_no ?? ''),
      charge_line_id: String(row.charge_line_id ?? ''),
      from_state: row.from_state === null || row.from_state === undefined ? null : String(row.from_state),
      to_state: row.to_state === null || row.to_state === undefined ? null : String(row.to_state),
      operator: String(row.operator ?? ''),
      at: String(row.created_at ?? ''),
      rule_ids: JSON.parse(String(row.rule_ids_json ?? '[]')) as string[],
      note: String(row.note ?? ''),
    }));
  }

  receiptsList(batchNo: string): ReceiptView[] {
    return this.repo.listReceipts(batchNo).map((receipt) => ({ ...receipt }));
  }

  /** 供 CLI 使用的摘要行 */
  exportSummaryText(batchNo: string): string {
    const facts = this.repo.getFacts(batchNo);
    const exported = exportEvidenceCsv(facts, []);
    return formatSummary(exported.summary);
  }
}

export { getAttribute, basename };
