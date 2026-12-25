/**
 * 模型调用 PII 扫描端到端（任务 39）：scan:pii 对含患者标识样例全部拒发、干净样例正常送模、审计账无明文。
 */
import { describe, expect, it } from 'vitest';

import { formatScanPii, PII_SAMPLES, runScanPii, scanGatewayConfig } from '../scripts/scan-pii';

const okStub = (async () =>
  new Response(
    JSON.stringify({
      id: 'cmpl-scan',
      choices: [{ message: { content: JSON.stringify({ matched_execution_uid: 'EX-SCAN-1', confidence: 0.92, reason: '同项目同日同科室', evidence_refs: ['EX-SCAN-1'] }) } }],
      usage: { total_tokens: 37 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )) as typeof fetch;

describe('scan:pii 端到端', () => {
  it('6 条含患者标识样例全部拒发：0 次网络请求、命中类型与预期一致', async () => {
    const result = await runScanPii({ fetchImpl: okStub });
    expect(result.samples).toHaveLength(PII_SAMPLES.length);
    for (const sample of result.samples) {
      expect(sample.blocked).toBe(true);
      expect(sample.reason).toBe('PII_BLOCKED');
      expect(sample.hit_types).toContain(sample.expectType);
      expect(sample.network_calls).toBe(0);
    }
    expect(result.pass).toBe(true);
  });

  it('干净样例只发一次请求并解析决策；tokens 记入审计', async () => {
    const result = await runScanPii({ fetchImpl: okStub });
    expect(result.clean.ok).toBe(true);
    expect(result.clean.network_calls).toBe(1);
    expect(result.clean.tokens).toBe(37);
  });

  it('审计账仅含元数据与遮蔽类型，全文检索 6 类明文均为 0 命中', async () => {
    const result = await runScanPii({ fetchImpl: okStub });
    expect(result.audit.records).toBe(PII_SAMPLES.length + 1);
    expect(result.audit.statuses).toEqual({ pii_blocked: PII_SAMPLES.length, ok: 1 });
    expect(result.audit.plaintext_leaks).toEqual([]);
    const text = formatScanPii(result).join('\n');
    expect(text).toContain('漏拒发 0 条');
    expect(text).toContain('结论：通过');
  });

  it('即便外部 fetch 会记录请求体，被拒发样例的请求体永不到达网络层', async () => {
    const bodies: string[] = [];
    const spyFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      bodies.push(String(init?.body ?? ''));
      return okStub(_input as string, init);
    }) as typeof fetch;
    const result = await runScanPii({ fetchImpl: spyFetch });
    expect(result.pass).toBe(true);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain('腹部彩色多普勒超声');
    for (const text of ['110101199003078888', '13812345678', '张三', 'ZY2024110012', 'BA20240077', 'MZ202400123']) {
      expect(bodies[0]).not.toContain(text);
    }
    expect(scanGatewayConfig().template_version).toBe('rank-v2');
  });
});
