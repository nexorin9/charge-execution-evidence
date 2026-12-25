/**
 * 幂等写回客户端（任务 42）：POST {INS_TASK_BASE_URL}/api/v1/charge-fact-bindings
 * Authorization: Bearer $INS_TASK_TOKEN
 * Idempotency-Key: sha256(batch_no｜charge_line_id)（与时间戳 / 重试次数 / 确认人无关）
 * 请求体为 ChargeFactBinding 字段规范（batch_no / charge_line_id / execution_uid /
 * evidence_refs[] / basis_clause / confirmed_by / confirmed_at）。
 */
import { createHash } from 'node:crypto';
import type { ChargeFact, ChargeFactBinding } from '../core/types';

export function idempotencyKeyFor(batchNo: string, chargeLineId: string): string {
  return createHash('sha256').update(`${batchNo}｜${chargeLineId}`, 'utf8').digest('hex');
}

/** 从费用事实单构造写回体（只允许已确认 / 写回失败的事实单进入写回） */
export function buildBindingPayload(fact: ChargeFact, confirmedBy: string, confirmedAt: string): ChargeFactBinding {
  if (!fact.execution_uid) {
    throw new Error(`费用行 ${fact.charge_line.charge_line_id} 未绑定执行事实，不能写回`);
  }
  return {
    batch_no: fact.charge_line.batch_no,
    charge_line_id: fact.charge_line.charge_line_id,
    execution_uid: fact.execution_uid,
    evidence_refs: fact.evidence_refs.map((ref) => `${ref.kind}:${ref.ref}@${ref.source_row_ref}`),
    basis_clause: fact.basis_clause,
    confirmed_by: confirmedBy,
    confirmed_at: confirmedAt,
  };
}

export interface WritebackClientConfig {
  base_url: string;
  token: string;
  timeout_ms: number;
  fetchImpl?: typeof fetch;
}

export function writebackConfigFromEnv(env: NodeJS.ProcessEnv = process.env): WritebackClientConfig {
  return {
    base_url: env.INS_TASK_BASE_URL ?? '',
    token: env.INS_TASK_TOKEN ?? '',
    timeout_ms: Number(env.INS_TASK_TIMEOUT_MS ?? 8000),
  };
}

export type WritebackFailureCategory = 'CONFIG' | 'AUTH' | 'FORBIDDEN' | 'TIMEOUT' | 'NETWORK' | 'SERVER' | 'BUSINESS' | 'UNPARSABLE';

export interface WritebackFailure {
  category: WritebackFailureCategory;
  retryable: boolean;
  httpStatus?: number;
  message: string;
  /** 原始响应片段（保留供人工判断） */
  raw: string;
}

export interface WritebackResult {
  ok: boolean;
  receiptNo?: string;
  receiptState?: 'accepted' | 'completed';
  acceptedAt?: string;
  idempotencyKey: string;
  failure?: WritebackFailure;
}

function classifyHttpFailure(status: number, raw: string): WritebackFailure {
  if (status === 401) return { category: 'AUTH', retryable: false, httpStatus: status, message: '写回端点返回 401：凭据失效或被拒（不重试）', raw };
  if (status === 403) return { category: 'FORBIDDEN', retryable: false, httpStatus: status, message: '写回端点返回 403：无写回权限（不重试）', raw };
  if (status === 408 || status === 429 || status >= 500) {
    return { category: status >= 500 ? 'SERVER' : 'TIMEOUT', retryable: true, httpStatus: status, message: `写回端点暂时不可用（HTTP ${status}），可退避重试`, raw };
  }
  return { category: 'BUSINESS', retryable: false, httpStatus: status, message: `写回被业务拒绝（HTTP ${status}）：${raw.slice(0, 160)}`, raw };
}

export class WritebackClient {
  constructor(private readonly config: WritebackClientConfig) {}

  static fromEnv(env: NodeJS.ProcessEnv = process.env, fetchImpl?: typeof fetch): WritebackClient {
    const config = writebackConfigFromEnv(env);
    return new WritebackClient(fetchImpl ? { ...config, fetchImpl } : config);
  }

  isConfigured(): boolean {
    return Boolean(this.config.base_url && this.config.token);
  }

  async writeBinding(payload: ChargeFactBinding): Promise<WritebackResult> {
    const idempotencyKey = idempotencyKeyFor(payload.batch_no, payload.charge_line_id);
    if (!this.isConfigured()) {
      return {
        ok: false,
        idempotencyKey,
        failure: {
          category: 'CONFIG',
          retryable: false,
          message: '写回端点未配置：请设置 INS_TASK_BASE_URL 与 INS_TASK_TOKEN 环境变量',
          raw: '',
        },
      };
    }
    const fetchImpl = this.config.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeout_ms);
    const url = `${this.config.base_url.replace(/\/$/, '')}/api/v1/charge-fact-bindings`;
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.token}`,
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      const aborted = (error as Error)?.name === 'AbortError';
      return {
        ok: false,
        idempotencyKey,
        failure: aborted
          ? { category: 'TIMEOUT', retryable: true, message: `写回超时（${this.config.timeout_ms}ms），可重试`, raw: '' }
          : { category: 'NETWORK', retryable: true, message: `写回网络不可达：${String((error as Error)?.message ?? error)}`, raw: '' },
      };
    }
    clearTimeout(timer);

    const raw = await response.text();
    if (!response.ok) {
      return { ok: false, idempotencyKey, failure: classifyHttpFailure(response.status, raw) };
    }
    let body: Record<string, unknown>;
    try {
      body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      return { ok: false, idempotencyKey, failure: { category: 'UNPARSABLE', retryable: false, message: '写回响应不是合法 JSON', raw } };
    }
    const code = body.code;
    if (code !== undefined && code !== null && !['0', '200', 0, 200].includes(code as string | number)) {
      return { ok: false, idempotencyKey, failure: { category: 'BUSINESS', retryable: false, message: `写回交易状态码非成功：${String(code)} ${String(body.message ?? '')}`, raw } };
    }
    const data = (body.data ?? body) as Record<string, unknown>;
    const receiptNo = String(data.receipt_no ?? data.receiptNo ?? '');
    if (!receiptNo) {
      return { ok: false, idempotencyKey, failure: { category: 'UNPARSABLE', retryable: false, message: '写回响应缺少回执号 receipt_no', raw } };
    }
    return {
      ok: true,
      idempotencyKey,
      receiptNo,
      receiptState: data.status === 'completed' ? 'completed' : 'accepted',
      acceptedAt: String(data.accepted_at ?? new Date().toISOString()),
    };
  }
}
