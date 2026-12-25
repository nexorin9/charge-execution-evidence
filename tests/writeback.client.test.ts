/**
 * 幂等写回客户端（任务 42）：Idempotency-Key + ChargeFactBinding 请求体字段规范 + 失败分类。
 * 传输层注入本地替身 fetch；不连真实院内医保任务系统。
 */
import { describe, expect, it } from 'vitest';
import {
  WritebackClient,
  buildBindingPayload,
  idempotencyKeyFor,
  writebackConfigFromEnv,
} from '../src/writeback/client';
import { makeFact } from './helpers/fixtures';

const fact = makeFact({ bind_state: '已确认', confirm_by: '医保办-张', confirm_at: '2024-11-05T10:00:00+08:00' });

const config = (fetchImpl: typeof fetch, extra: Record<string, unknown> = {}) => ({
  base_url: 'http://ins-task.local',
  token: 'writeback-token-not-real',
  timeout_ms: 100,
  fetchImpl,
  ...extra,
});

describe('幂等键与请求体', () => {
  it('幂等键 = sha256(batch_no｜charge_line_id)：同批同行两次调用字节一致，与确认人 / 时间无关', () => {
    const a = idempotencyKeyFor('B1', 'CL-1');
    const b = idempotencyKeyFor('B1', 'CL-1');
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(idempotencyKeyFor('B1', 'CL-2'));
    expect(a).not.toBe(idempotencyKeyFor('B2', 'CL-1'));
    // 与确认人 / 确认时间 / 事实单内容变化无关
    const payload1 = buildBindingPayload(fact, '医保办-张', '2024-11-05T10:00:00+08:00');
    const payload2 = buildBindingPayload({ ...fact, confidence: 0.8 }, '医保办-李', '2024-11-06T10:00:00+08:00');
    expect(idempotencyKeyFor(payload1.batch_no, payload1.charge_line_id)).toBe(idempotencyKeyFor(payload2.batch_no, payload2.charge_line_id));
  });

  it('ChargeFactBinding 请求体字段齐备（batch_no / charge_line_id / execution_uid / evidence_refs[] / basis_clause / confirmed_by / confirmed_at）', () => {
    const payload = buildBindingPayload(fact, '医保办-张', '2024-11-05T10:00:00+08:00');
    expect(Object.keys(payload).sort()).toEqual(['basis_clause', 'batch_no', 'charge_line_id', 'confirmed_at', 'confirmed_by', 'evidence_refs', 'execution_uid']);
    expect(payload.batch_no).toBe('B-TEST');
    expect(payload.execution_uid).toBe('EX-1');
    expect(payload.confirmed_by).toBe('医保办-张');
    expect(payload.evidence_refs.length).toBeGreaterThan(0);
    // 引用链字符串含可回读的原始行号
    expect(payload.evidence_refs.join()).toContain('B-TEST.xlsx#');
    expect(payload.basis_clause).toContain('domain/');
  });

  it('未绑定执行的费用行不能构造写回体（先拦截，不发请求）', () => {
    expect(() => buildBindingPayload(makeFact({ execution_uid: null, bind_state: '已拒判' }), '医保办-张', '2024-11-05T10:00:00+08:00')).toThrow(/不能写回/);
  });
});

describe('写回协议与响应处理', () => {
  it('POST {base}/api/v1/charge-fact-bindings，带 Bearer 凭据与 Idempotency-Key；成功返回回执号与受理状态', async () => {
    let seen: { url: string; method?: string; headers?: Record<string, string>; body?: string } = { url: '' };
    const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
      seen = { url: String(url), method: init?.method, headers: init?.headers as Record<string, string>, body: String(init?.body ?? '') };
      return new Response(JSON.stringify({ code: 0, data: { receipt_no: 'WB-20241105-0001', status: 'accepted', accepted_at: '2024-11-05T10:00:01+08:00' } }), { status: 200 });
    }) as typeof fetch;
    const client = new WritebackClient(config(fetchImpl));
    const payload = buildBindingPayload(fact, '医保办-张', '2024-11-05T10:00:00+08:00');
    const result = await client.writeBinding(payload);
    expect(result.ok).toBe(true);
    expect(result.receiptNo).toBe('WB-20241105-0001');
    expect(result.receiptState).toBe('accepted');
    expect(result.idempotencyKey).toBe(idempotencyKeyFor('B-TEST', fact.charge_line.charge_line_id));
    expect(seen.url).toBe('http://ins-task.local/api/v1/charge-fact-bindings');
    expect(seen.method).toBe('POST');
    expect(seen.headers?.Authorization).toBe('Bearer writeback-token-not-real');
    expect(seen.headers?.['Idempotency-Key']).toBe(result.idempotencyKey);
    expect(JSON.parse(seen.body!).execution_uid).toBe('EX-1');

    const completed = await new WritebackClient(
      config((async () => new Response(JSON.stringify({ code: '200', data: { receipt_no: 'WB-2', status: 'completed' } }), { status: 200 })) as typeof fetch),
    ).writeBinding(payload);
    expect(completed.receiptState).toBe('completed');
    expect(completed.receiptNo).toBe('WB-2');
  });

  const failureCases: Array<[string, typeof fetch, string, boolean, string?]> = [
    ['401 凭据失效', (async () => new Response('unauth', { status: 401 })) as typeof fetch, 'AUTH', false],
    ['403 无写回权限', (async () => new Response('forbidden', { status: 403 })) as typeof fetch, 'FORBIDDEN', false],
    ['500 服务端错误可重试', (async () => new Response('boom', { status: 500 })) as typeof fetch, 'SERVER', true],
    ['429 限流可重试', (async () => new Response('slow', { status: 429 })) as typeof fetch, 'TIMEOUT', true],
    ['400 业务拒绝不可重试', (async () => new Response('{"code":"E400","message":"字段不符"}', { status: 400 })) as typeof fetch, 'BUSINESS', false],
    ['业务码非成功（HTTP 200）', (async () => new Response(JSON.stringify({ code: '5001', message: '任务不存在' }), { status: 200 })) as typeof fetch, 'BUSINESS', false],
    ['响应非法 JSON', (async () => new Response('<html>ok</html>', { status: 200 })) as typeof fetch, 'UNPARSABLE', false],
    ['响应缺回执号', (async () => new Response(JSON.stringify({ code: 0, data: {} }), { status: 200 })) as typeof fetch, 'UNPARSABLE', false],
  ];

  for (const [name, fetchImpl, category, retryable] of failureCases) {
    it(`${name} → ${category}（retryable=${retryable}）`, async () => {
      const client = new WritebackClient(config(fetchImpl));
      const result = await client.writeBinding(buildBindingPayload(fact, '医保办-张', '2024-11-05T10:00:00+08:00'));
      expect(result.ok).toBe(false);
      expect(result.failure?.category).toBe(category);
      expect(result.failure?.retryable).toBe(retryable);
      expect(result.failure?.message.length).toBeGreaterThan(4);
      expect(result.idempotencyKey).toMatch(/^[0-9a-f]{64}$/);
    });
  }

  it('超时 → TIMEOUT 可重试；网络异常 → NETWORK 可重试；失败保留原始响应片段', async () => {
    const hanging = ((_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      })) as typeof fetch;
    const timeout = await new WritebackClient(config(hanging, { timeout_ms: 15 })).writeBinding(buildBindingPayload(fact, 'a', 'b'));
    expect(timeout.failure?.category).toBe('TIMEOUT');
    expect(timeout.failure?.retryable).toBe(true);

    const broken = await new WritebackClient(
      config((async () => {
        throw new TypeError('socket hang up');
      }) as typeof fetch),
    ).writeBinding(buildBindingPayload(fact, 'a', 'b'));
    expect(broken.failure?.category).toBe('NETWORK');
    expect(broken.failure?.retryable).toBe(true);

    const rejected = await new WritebackClient(config((async () => new Response('{"code":"E400","message":"字段不符"}', { status: 400 })) as typeof fetch)).writeBinding(
      buildBindingPayload(fact, 'a', 'b'),
    );
    expect(rejected.failure?.raw).toContain('字段不符');
  });

  it('未配置端点 / 令牌 → CONFIG 失败（不视为已写回）', async () => {
    const client = new WritebackClient({ base_url: '', token: '', timeout_ms: 100 });
    expect(client.isConfigured()).toBe(false);
    const result = await client.writeBinding(buildBindingPayload(fact, 'a', 'b'));
    expect(result.ok).toBe(false);
    expect(result.failure?.category).toBe('CONFIG');
    expect(result.failure?.message).toContain('INS_TASK_BASE_URL');
    expect(writebackConfigFromEnv({ INS_TASK_BASE_URL: 'http://x', INS_TASK_TOKEN: 't', INS_TASK_TIMEOUT_MS: '1200' })).toEqual({ base_url: 'http://x', token: 't', timeout_ms: 1200 });
  });
});
