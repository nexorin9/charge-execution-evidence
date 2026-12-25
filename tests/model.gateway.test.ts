/**
 * 模型网关与候选排序（任务 8）：单一 OpenAI-compatible 协议 + 四条降级路径 + 审计。
 * 传输层注入本地替身 fetch；不连任何真实模型端点。
 */
import { describe, expect, it } from 'vitest';
import { ModelGateway, modelConfigFromEnv } from '../src/model/gateway';
import { ModelAuditLog } from '../src/model/audit';
import { parseModelDecision } from '../src/model/schema';
import { makeCharge, makeExec } from './helpers/fixtures';

const charge = makeCharge({ item_name: '腹腔镜胆囊切除术', item_code: '330103001' });
const candidates = [makeExec({ execution_uid: 'EX-1', exec_name: '腹腔镜胆囊切除术', exec_code: '330103001' })];

const config = (extra: Partial<ReturnType<typeof modelConfigFromEnv>> = {}) => ({
  base_url: 'http://model.local/v1',
  api_key: 'test-key-not-real',
  model: 'rank-model',
  timeout_ms: 200,
  max_retries: 0,
  template_version: 'rank-v2',
  ...extra,
});

const completion = (content: string, tokens = 42): Response =>
  new Response(JSON.stringify({ id: 'cmpl-1', choices: [{ message: { content } }], usage: { total_tokens: tokens } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

const validDecision = JSON.stringify({ matched_execution_uid: 'EX-1', confidence: 0.91, reason: '编码一致', evidence_refs: ['330103001'] });

describe('配置与环境变量', () => {
  it('MODEL_* 环境变量映射；未配置网关时 rank 直接返回 NOT_CONFIGURED 并记审计', async () => {
    const cfg = modelConfigFromEnv({ MODEL_BASE_URL: 'http://m', MODEL_API_KEY: 'k', MODEL_MODEL: 'mm', MODEL_TIMEOUT_MS: '3000', MODEL_MAX_RETRIES: '9' });
    expect(cfg).toMatchObject({ base_url: 'http://m', api_key: 'k', model: 'mm', timeout_ms: 3000, max_retries: 5, template_version: 'rank-v2' });
    let called = false;
    const audit = new ModelAuditLog();
    const gateway = new ModelGateway({ ...config(), base_url: '', api_key: '', model: '' }, audit, (async () => {
      called = true;
      return completion(validDecision);
    }) as typeof fetch);
    expect(gateway.isConfigured()).toBe(false);
    const outcome = await gateway.rank(charge, candidates);
    expect(outcome.ok).toBe(false);
    expect(outcome.reason).toBe('NOT_CONFIGURED');
    expect(called).toBe(false);
    expect(outcome.audit.status).toBe('not_configured');
    expect(audit.size()).toBe(1);
  });
});

describe('协议兼容与成功路径', () => {
  it('POST {base_url}/chat/completions，temperature=0，json_schema 结构化输出，Bearer 凭据；成功解析决策并记审计', async () => {
    let seenUrl = '';
    let seenInit: RequestInit = {};
    const audit = new ModelAuditLog();
    const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
      seenUrl = String(url);
      seenInit = init ?? {};
      return completion(validDecision, 77);
    }) as typeof fetch;
    const gateway = new ModelGateway(config(), audit, fetchImpl);
    const outcome = await gateway.rank(charge, candidates);
    expect(outcome.ok).toBe(true);
    expect(outcome.decision).toEqual({ matched_execution_uid: 'EX-1', confidence: 0.91, reason: '编码一致', evidence_refs: ['330103001'] });
    expect(seenUrl).toBe('http://model.local/v1/chat/completions');
    const headers = seenInit.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer test-key-not-real');
    const body = JSON.parse(String(seenInit.body));
    expect(body.model).toBe('rank-model');
    expect(body.temperature).toBe(0);
    expect(body.response_format.type).toBe('json_schema');
    expect(body.response_format.json_schema.schema.required).toContain('matched_execution_uid');
    expect(outcome.audit).toMatchObject({ status: 'ok', tokens: 77, model: 'rank-model', base_url_host: 'model.local', template_version: 'rank-v2', pii_blocked: false });
    expect(outcome.audit.output_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(outcome.audit.input_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(outcome.audit.request_id).toBeTruthy();
    expect(audit.byStatus()).toEqual({ ok: 1 });
    // 审计记录不含凭据明文与请求原文
    expect(JSON.stringify(audit.list())).not.toContain('test-key-not-real');
  });
});

describe('四条降级路径', () => {
  it('超时（AbortError）→ TIMEOUT，不抛异常，记审计 timeout', async () => {
    const hanging = ((_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      })) as typeof fetch;
    const gateway = new ModelGateway(config({ timeout_ms: 15 }), new ModelAuditLog(), hanging);
    const outcome = await gateway.rank(charge, candidates);
    expect(outcome.ok).toBe(false);
    expect(outcome.reason).toBe('TIMEOUT');
    expect(outcome.message).toContain('15ms');
    expect(outcome.audit.status).toBe('timeout');
  });

  it('连接不可达 → UNREACHABLE，记审计 unreachable', async () => {
    const failing = (async () => {
      throw new TypeError('connect ECONNREFUSED');
    }) as typeof fetch;
    const gateway = new ModelGateway(config(), new ModelAuditLog(), failing);
    const outcome = await gateway.rank(charge, candidates);
    expect(outcome.ok).toBe(false);
    expect(outcome.reason).toBe('UNREACHABLE');
    expect(outcome.audit.status).toBe('unreachable');
  });

  it('响应包装不可解析（非 JSON / 缺 content）→ UNPARSABLE；content 本身非 JSON → SCHEMA_INVALID', async () => {
    for (const fetchImpl of [
      (async () => new Response(JSON.stringify({ choices: [{ message: {} }] }), { status: 200 })) as typeof fetch,
      (async () => new Response('<html>oops</html>', { status: 200 })) as typeof fetch,
    ]) {
      const outcome = await new ModelGateway(config(), new ModelAuditLog(), fetchImpl).rank(charge, candidates);
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toBe('UNPARSABLE');
      expect(outcome.audit.status).toBe('unparsable');
    }
    const notJsonContent = await new ModelGateway(config(), new ModelAuditLog(), (async () => completion('这不是 JSON')) as typeof fetch).rank(charge, candidates);
    expect(notJsonContent.ok).toBe(false);
    expect(notJsonContent.reason).toBe('SCHEMA_INVALID');
  });

  it('结构化校验失败（字段缺失 / confidence 越界 / 类型不符）→ SCHEMA_INVALID', async () => {
    const badOutputs = [
      JSON.stringify({ matched_execution_uid: 'EX-1', confidence: 1.5, reason: 'x', evidence_refs: [] }),
      JSON.stringify({ matched_execution_uid: '', confidence: 0.5, reason: 'x', evidence_refs: [] }),
      JSON.stringify({ confidence: 0.5, reason: 'x', evidence_refs: [] }),
      JSON.stringify({ matched_execution_uid: 'EX-1', confidence: '0.9', reason: 'x', evidence_refs: [] }),
    ];
    for (const content of badOutputs) {
      const outcome = await new ModelGateway(config(), new ModelAuditLog(), (async () => completion(content)) as typeof fetch).rank(charge, candidates);
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toBe('SCHEMA_INVALID');
      expect(outcome.audit.status).toBe('schema_invalid');
      expect(outcome.audit.output_hash).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(parseModelDecision('{}').ok).toBe(false);
    expect(parseModelDecision(validDecision).ok).toBe(true);
  });

  it('5xx 可重试：max_retries=1 时先 500 后 200 最终成功；始终 500 则 UNREACHABLE 且尝试 2 次', async () => {
    let calls = 0;
    const flaky = (async () => {
      calls += 1;
      return calls === 1 ? new Response('err', { status: 500 }) : completion(validDecision);
    }) as typeof fetch;
    const okOutcome = await new ModelGateway(config({ max_retries: 1 }), new ModelAuditLog(), flaky).rank(charge, candidates);
    expect(okOutcome.ok).toBe(true);
    expect(calls).toBe(2);

    let alwaysCalls = 0;
    const down = (async () => {
      alwaysCalls += 1;
      return new Response('err', { status: 503 });
    }) as typeof fetch;
    const downOutcome = await new ModelGateway(config({ max_retries: 1 }), new ModelAuditLog(), down).rank(charge, candidates);
    expect(downOutcome.ok).toBe(false);
    expect(downOutcome.reason).toBe('UNREACHABLE');
    expect(alwaysCalls).toBe(2);
  });

  it('401 / 403 鉴权失败不重试，返回 NOT_CONFIGURED 并提示更新 MODEL_API_KEY', async () => {
    let calls = 0;
    const unauthorized = (async () => {
      calls += 1;
      return new Response('unauthorized', { status: 401 });
    }) as typeof fetch;
    const outcome = await new ModelGateway(config({ max_retries: 3 }), new ModelAuditLog(), unauthorized).rank(charge, candidates);
    expect(outcome.ok).toBe(false);
    expect(outcome.reason).toBe('NOT_CONFIGURED');
    expect(outcome.message).toContain('MODEL_API_KEY');
    expect(calls).toBe(1);
  });

  it('PII 命中直接拒发：不发出请求、不抛异常，审计标 pii_blocked', async () => {
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return completion(validDecision);
    }) as typeof fetch;
    const audit = new ModelAuditLog();
    const dirty = makeCharge({ item_name: '患者姓名：张三 腹腔镜胆囊切除术' });
    const outcome = await new ModelGateway(config(), audit, fetchImpl).rank(dirty, candidates);
    expect(outcome.ok).toBe(false);
    expect(outcome.reason).toBe('PII_BLOCKED');
    expect(called).toBe(false);
    expect(outcome.audit.pii_blocked).toBe(true);
    expect(outcome.audit.status).toBe('pii_blocked');
    // 审计中不出现原始患者姓名
    expect(JSON.stringify(audit.list())).not.toContain('张三');
  });
});
