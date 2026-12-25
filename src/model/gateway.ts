/**
 * 单一模型网关（spec.md §10，任务 8）：只支持 OpenAI-compatible 协议。
 * base_url / api_key / model / timeout / max_retries 全部走环境变量；
 * 业务层只依赖本模块接口，不引用任何厂商 SDK。
 *
 * 四条降级路径：超时 / 连接不可达 / 输出不可解析 / 结构化校验失败 → 返回失败结果，
 * 由 degrade.ts 统一落「待人工确认」，绝不推进状态到「已确认」或「已写回」。
 */
import { createHash, randomUUID } from 'node:crypto';
import type { ChargeLine, ExecutionRecord } from '../core/types';
import { ModelAuditLog, type ModelAuditRecord } from './audit';
import { scanPII } from './pii';
import { MODEL_DECISION_JSON_SCHEMA, parseModelDecision, type ModelDecision } from './schema';
import { buildPromptPayload, PROMPT_TEMPLATE_VERSION } from './versioning';

export interface ModelGatewayConfig {
  base_url: string;
  api_key: string;
  model: string;
  timeout_ms: number;
  max_retries: number;
  template_version: string;
}

export function modelConfigFromEnv(env: NodeJS.ProcessEnv = process.env): ModelGatewayConfig {
  return {
    base_url: env.MODEL_BASE_URL ?? '',
    api_key: env.MODEL_API_KEY ?? '',
    model: env.MODEL_MODEL ?? '',
    timeout_ms: Number(env.MODEL_TIMEOUT_MS ?? 8000),
    max_retries: Math.max(0, Math.min(5, Number(env.MODEL_MAX_RETRIES ?? 1))),
    template_version: env.MODEL_TEMPLATE_VERSION ?? PROMPT_TEMPLATE_VERSION,
  };
}

export type ModelFailureReason = 'NOT_CONFIGURED' | 'PII_BLOCKED' | 'TIMEOUT' | 'UNREACHABLE' | 'UNPARSABLE' | 'SCHEMA_INVALID';

export interface RankOutcome {
  ok: boolean;
  decision?: ModelDecision;
  reason?: ModelFailureReason;
  message?: string;
  audit: ModelAuditRecord;
  input_hash: string;
  request_id: string;
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url ? 'invalid-url' : '';
  }
}

interface ChatCompletionResponse {
  id?: string;
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { total_tokens?: number };
}

export class ModelGateway {
  constructor(
    private readonly config: ModelGatewayConfig,
    private readonly auditLog: ModelAuditLog = new ModelAuditLog(),
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  static fromEnv(env: NodeJS.ProcessEnv = process.env, auditLog?: ModelAuditLog, fetchImpl?: typeof fetch): ModelGateway {
    return new ModelGateway(modelConfigFromEnv(env), auditLog, fetchImpl);
  }

  getAuditLog(): ModelAuditLog {
    return this.auditLog;
  }

  isConfigured(): boolean {
    return Boolean(this.config.base_url && this.config.api_key && this.config.model);
  }

  /** 对候选做语义排序；所有失败都返回结构化结果（不抛异常），并写入审计账 */
  async rank(charge: ChargeLine, candidates: ExecutionRecord[]): Promise<RankOutcome> {
    const requestId = randomUUID();
    const started = Date.now();
    const { inputHash, userMessage, template } = buildPromptPayload(charge, candidates, this.config.template_version);
    const baseAudit = {
      model: this.config.model,
      base_url_host: hostOf(this.config.base_url),
      tokens: 0,
      latency_ms: 0,
      request_id: requestId,
      input_hash: inputHash,
      output_hash: '',
      template_version: this.config.template_version,
      pii_blocked: false,
    };

    if (!this.isConfigured()) {
      const audit = this.auditLog.append({ ...baseAudit, status: 'not_configured' });
      return { ok: false, reason: 'NOT_CONFIGURED', message: '模型网关未配置（MODEL_BASE_URL / MODEL_API_KEY / MODEL_MODEL）', audit, input_hash: inputHash, request_id: requestId };
    }

    // PII 扫描：命中即拒发，命中片段只记遮蔽后的类型
    const hits = scanPII(userMessage);
    if (hits.length > 0) {
      const audit = this.auditLog.append({ ...baseAudit, status: 'pii_blocked', pii_blocked: true, latency_ms: Date.now() - started });
      return { ok: false, reason: 'PII_BLOCKED', message: `入模文本命中患者可识别信息（${hits.map((hit) => hit.type).join(', ')}），已拒发`, audit, input_hash: inputHash, request_id: requestId };
    }

    const url = `${this.config.base_url.replace(/\/$/, '')}/chat/completions`;
    const body = {
      model: this.config.model,
      messages: [
        { role: 'system', content: template.system },
        { role: 'user', content: userMessage },
      ],
      temperature: 0,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'charge_fact_decision', schema: MODEL_DECISION_JSON_SCHEMA },
      },
    };

    let lastReason: ModelFailureReason = 'UNREACHABLE';
    let lastMessage = '模型端点不可达';
    const attempts = this.config.max_retries + 1;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.config.timeout_ms);
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.config.api_key}` },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (error) {
        clearTimeout(timer);
        const aborted = (error as Error)?.name === 'AbortError';
        lastReason = aborted ? 'TIMEOUT' : 'UNREACHABLE';
        lastMessage = aborted ? `模型请求超时（${this.config.timeout_ms}ms）` : `模型端点不可达：${String((error as Error)?.message ?? error)}`;
        continue; // 可重试
      }
      clearTimeout(timer);

      if (response.status === 401 || response.status === 403) {
        const audit = this.auditLog.append({ ...baseAudit, status: 'not_configured', latency_ms: Date.now() - started });
        return { ok: false, reason: 'NOT_CONFIGURED', message: `模型端点鉴权失败（HTTP ${response.status}），请更新 MODEL_API_KEY`, audit, input_hash: inputHash, request_id: requestId };
      }
      if (response.status >= 500) {
        lastReason = 'UNREACHABLE';
        lastMessage = `模型端点返回 HTTP ${response.status}`;
        continue; // 5xx 可重试
      }
      if (!response.ok) {
        const audit = this.auditLog.append({ ...baseAudit, status: 'unreachable', latency_ms: Date.now() - started });
        return { ok: false, reason: 'UNREACHABLE', message: `模型端点返回 HTTP ${response.status}`, audit, input_hash: inputHash, request_id: requestId };
      }

      let payload: ChatCompletionResponse;
      try {
        payload = (await response.json()) as ChatCompletionResponse;
      } catch (error) {
        const audit = this.auditLog.append({ ...baseAudit, status: 'unparsable', latency_ms: Date.now() - started });
        return { ok: false, reason: 'UNPARSABLE', message: `响应不是合法 JSON：${String((error as Error)?.message ?? error)}`, audit, input_hash: inputHash, request_id: requestId };
      }
      const content = payload.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || content.trim() === '') {
        const audit = this.auditLog.append({ ...baseAudit, status: 'unparsable', latency_ms: Date.now() - started });
        return { ok: false, reason: 'UNPARSABLE', message: '响应缺少 choices[0].message.content', audit, input_hash: inputHash, request_id: requestId };
      }
      const parsed = parseModelDecision(content);
      if (!parsed.ok || !parsed.decision) {
        const audit = this.auditLog.append({ ...baseAudit, status: 'schema_invalid', latency_ms: Date.now() - started, output_hash: sha256(content) });
        return { ok: false, reason: 'SCHEMA_INVALID', message: `结构化输出校验失败：${parsed.error ?? '未知'}`, audit, input_hash: inputHash, request_id: requestId };
      }
      const audit = this.auditLog.append({
        ...baseAudit,
        tokens: Number(payload.usage?.total_tokens ?? 0),
        latency_ms: Date.now() - started,
        output_hash: sha256(content),
        status: 'ok',
      });
      return { ok: true, decision: parsed.decision, audit, input_hash: inputHash, request_id: requestId };
    }

    const audit = this.auditLog.append({
      ...baseAudit,
      latency_ms: Date.now() - started,
      status: lastReason === 'TIMEOUT' ? 'timeout' : 'unreachable',
    });
    return { ok: false, reason: lastReason, message: lastMessage, audit, input_hash: inputHash, request_id: requestId };
  }
}
