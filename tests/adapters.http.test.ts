/**
 * 取数适配层 A：正式接口（医保平台结算清单 + HIS HTTP）—— 失败路径分级 + 正常报文解析。
 * 传输层用本地协议替身（注入 fetch），产品代码保留真实协议与错误码。
 */
import { describe, expect, it } from 'vitest';
import { AdapterError } from '../src/adapters/errors';
import { HttpJsonClient, httpConfigFromEnv, type HttpClientOptions } from '../src/adapters/http-api/client';
import { NHIS_FIELD_MAP, checkVersion, remapFields } from '../src/adapters/http-api/fields';
import { NhisSettlementSource } from '../src/adapters/http-api/nhis';
import { HisHttpSource } from '../src/adapters/http-api/his';
import { chargeToNhisRow, executionToNhisRow, visitToNhisRow } from '../src/adapters/conformance';
import { makeCharge, makeExec, makeVisit } from './helpers/fixtures';

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'NO_ERROR';
  } catch (error) {
    return error instanceof AdapterError ? error.code : `NON_ADAPTER:${String(error)}`;
  }
}

const baseOptions = (fetchImpl: typeof fetch, extra: Partial<HttpClientOptions> = {}): HttpClientOptions => ({
  baseUrl: 'http://his.local',
  token: 'env-token',
  tokenEnvName: 'HIS_API_TOKEN',
  timeoutMs: 100,
  fetchImpl,
  ...extra,
});

describe('HttpJsonClient 失败分级', () => {
  it('200 且业务码成功：返回 JSON body，发送 Bearer 凭据', async () => {
    let auth = '';
    const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      auth = String((init?.headers as Record<string, string>)?.Authorization ?? '');
      return jsonResponse({ code: '0', data: { ok: true } });
    }) as typeof fetch;
    const client = new HttpJsonClient(baseOptions(fetchImpl));
    const res = await client.getJson('/api/v1/test', { batch_no: 'B1' });
    expect(res.status).toBe(200);
    expect((res.body.data as { ok: boolean }).ok).toBe(true);
    expect(auth).toBe('Bearer env-token');
  });

  const failureCases: Array<[string, typeof fetch, string]> = [
    ['连接失败（网络异常）', (async () => { throw new TypeError('fetch failed'); }) as typeof fetch, 'E_CONNECT_FAILED'],
    ['401 凭据失效', (async () => jsonResponse({ message: 'unauthorized' }, 401)) as typeof fetch, 'E_HTTP_401'],
    ['403 无权限', (async () => jsonResponse({ message: 'forbidden' }, 403)) as typeof fetch, 'E_HTTP_403'],
    ['500 服务端错误', (async () => jsonResponse({ message: 'oops' }, 500)) as typeof fetch, 'E_HTTP_STATUS'],
    ['业务状态码非成功', (async () => jsonResponse({ code: '5001', message: '参数错误' })) as typeof fetch, 'E_HTTP_STATUS'],
  ];

  for (const [name, fetchImpl, expected] of failureCases) {
    it(`${name} → ${expected}`, async () => {
      const client = new HttpJsonClient(baseOptions(fetchImpl));
      expect(await codeOf(client.getJson('/api/v1/test'))).toBe(expected);
    });
  }

  it('请求超时（AbortError）→ E_CONNECT_FAILED 且 detail 标明超时毫秒数', async () => {
    const hangingFetch = ((_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      })) as typeof fetch;
    const client = new HttpJsonClient(baseOptions(hangingFetch, { timeoutMs: 20 }));
    try {
      await client.getJson('/slow');
      expect.unreachable('应当超时');
    } catch (error) {
      expect(error).toBeInstanceOf(AdapterError);
      expect((error as AdapterError).code).toBe('E_CONNECT_FAILED');
      expect((error as AdapterError).detail.join()).toContain('20ms');
    }
  });

  it('响应不是合法 JSON → E_ENCODING_ERROR', async () => {
    const fetchImpl = (async () => new Response('<html>not json</html>', { status: 200 })) as typeof fetch;
    const client = new HttpJsonClient(baseOptions(fetchImpl));
    expect(await codeOf(client.getJson('/html'))).toBe('E_ENCODING_ERROR');
  });

  it('缺端点或凭据：直接 E_CONFIG_MISSING（不发出请求）', async () => {
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return jsonResponse({});
    }) as typeof fetch;
    const noToken = new HttpJsonClient(baseOptions(fetchImpl, { token: '' }));
    expect(await codeOf(noToken.getJson('/x'))).toBe('E_CONFIG_MISSING');
    const noBase = new HttpJsonClient(baseOptions(fetchImpl, { baseUrl: '' }));
    expect(await codeOf(noBase.getJson('/x'))).toBe('E_CONFIG_MISSING');
    expect(called).toBe(false);
  });

  it('postJson 带幂等键等附加头与 JSON 体', async () => {
    let seen: { method?: string; headers?: Record<string, string>; body?: string } = {};
    const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      seen = { method: init?.method, headers: init?.headers as Record<string, string>, body: String(init?.body ?? '') };
      return jsonResponse({ code: 0, data: { receiptNo: 'R-1' } });
    }) as typeof fetch;
    const client = new HttpJsonClient(baseOptions(fetchImpl));
    const res = await client.postJson('/api/v1/x', { a: 1 }, { 'Idempotency-Key': 'k-1' });
    expect(seen.method).toBe('POST');
    expect(seen.headers?.['Idempotency-Key']).toBe('k-1');
    expect(seen.headers?.['Content-Type']).toBe('application/json');
    expect(JSON.parse(seen.body ?? '{}')).toEqual({ a: 1 });
    expect((res.body.data as { receiptNo: string }).receiptNo).toBe('R-1');
  });

  it('凭据只从环境变量读取：httpConfigFromEnv 映射 NHSA / HIS 前缀', () => {
    const env = { NHSA_API_BASE_URL: 'http://nhsa', NHSA_API_TOKEN: 't1', HIS_API_BASE_URL: 'http://his', HIS_API_TOKEN: 't2', HIS_TIMEOUT_MS: '1500' };
    expect(httpConfigFromEnv('NHSA', env)).toMatchObject({ baseUrl: 'http://nhsa', token: 't1', tokenEnvName: 'NHSA_API_TOKEN' });
    const his = httpConfigFromEnv('HIS', env);
    expect(his).toMatchObject({ baseUrl: 'http://his', token: 't2', timeoutMs: 1500, tokenEnvName: 'HIS_API_TOKEN' });
    expect(his.token).not.toContain('$');
  });
});

describe('医保平台结算清单来源（NhisSettlementSource）', () => {
  const data = {
    charges: [makeCharge({ charge_line_id: 'CL-1', batch_no: 'B1' })],
    executions: [makeExec({ execution_uid: 'EX-1' })],
    visits: [makeVisit({ visit_no: 'V-TEST' })],
  };
  const okFetch = (payload: unknown): typeof fetch => (async () => jsonResponse(payload)) as typeof fetch;
  const payload = {
    code: '0',
    version: 'XJ-K01-2021',
    data: {
      chargeList: data.charges.map(chargeToNhisRow),
      executionList: data.executions.map(executionToNhisRow),
      visitList: data.visits.map(visitToNhisRow),
    },
  };

  it('正常报文：报文字段按 XJ-K01-2021 映射表还原为内部结构（中文 / 金额 / 类别 / 执行类型）', async () => {
    const source = new NhisSettlementSource(
      { baseUrl: 'http://nhsa.local', token: 't', tokenEnvName: 'NHSA_API_TOKEN', fetchImpl: okFetch(payload) },
      'XJ-K01-2021',
    );
    const result = await source.fetchBatch({ batch_no: 'B1' });
    expect(result.charges).toHaveLength(1);
    expect(result.charges[0]).toMatchObject({
      charge_line_id: 'CL-1',
      batch_no: 'B1',
      item_name: data.charges[0].item_name,
      amount: data.charges[0].amount,
      category: '手术类',
      visit_no: 'V-TEST',
      charge_date: '2024-11-05',
    });
    expect(result.executions[0]).toMatchObject({ execution_uid: 'EX-1', exec_type: 'surgery', exec_code: '330103001' });
    expect(result.visits[0]).toMatchObject({ visit_no: 'V-TEST', admit_date: '2024-11-01', actual_inpatient_days: 11 });
    expect(result.charges[0].source_row_ref).toContain('B-TEST.xlsx#');
  });

  it('版本不匹配：version 与配置不一致 → E_VERSION_MISMATCH', async () => {
    const source = new NhisSettlementSource(
      { baseUrl: 'http://nhsa.local', token: 't', tokenEnvName: 'NHSA_API_TOKEN', fetchImpl: okFetch({ ...payload, version: 'XJ-K01-2019' }) },
      'XJ-K01-2021',
    );
    expect(await codeOf(source.fetchBatch({ batch_no: 'B1' }))).toBe('E_VERSION_MISMATCH');
  });

  it('chargeList 为空 → E_FIELD_MISSING', async () => {
    const source = new NhisSettlementSource(
      { baseUrl: 'http://nhsa.local', token: 't', tokenEnvName: 'NHSA_API_TOKEN', fetchImpl: okFetch({ code: '0', version: 'XJ-K01-2021', data: { chargeList: [] } }) },
      'XJ-K01-2021',
    );
    expect(await codeOf(source.fetchBatch({ batch_no: 'B1' }))).toBe('E_FIELD_MISSING');
  });

  it('401 原样透传为 E_HTTP_401（不吞成 HTTP_STATUS）', async () => {
    const source = new NhisSettlementSource(
      { baseUrl: 'http://nhsa.local', token: 'bad', tokenEnvName: 'NHSA_API_TOKEN', fetchImpl: (async () => jsonResponse({}, 401)) as typeof fetch },
      'XJ-K01-2021',
    );
    expect(await codeOf(source.fetchBatch({ batch_no: 'B1' }))).toBe('E_HTTP_401');
  });

  it('remapFields 保留未知字段清单，checkVersion 对空版本放行', () => {
    const { mapped, unknown } = remapFields({ feedetl_sn: 'CL-1', future_field: 'x' }, NHIS_FIELD_MAP);
    expect(mapped.charge_line_id).toBe('CL-1');
    expect(unknown).toEqual(['future_field']);
    expect(() => checkVersion({}, 'XJ-K01-2021')).not.toThrow();
    expect(() => checkVersion({ version: 'XJ-K01-2021' }, 'XJ-K01-2021')).not.toThrow();
    expect(() => checkVersion({ version: 'OLD' }, 'XJ-K01-2021')).toThrow(/版本不匹配/);
  });
});

describe('HIS HTTP 来源（HisHttpSource）', () => {
  it('三个端点并发取回并按 HIS 字段映射聚合', async () => {
    const hits: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      hits.push(url);
      if (url.includes('/charge-detail')) {
        return jsonResponse({ code: 0, data: { list: [{ charge_detail_id: 'CL-H1', visit_no: 'V1', item_code: '330103001', item_name: '腹腔镜胆囊切除术', amount: '4200', charge_date: '2024/11/05', dept_code: '0301', dept_name: '普外科', category: '手术类' }] } });
      }
      if (url.includes('/execution-record')) {
        return jsonResponse({ code: 0, data: { list: [{ execution_uid: 'EX-H1', visit_no: 'V1', exec_type: 'surgery', exec_name: '腹腔镜胆囊切除术', exec_code: '330103001', exec_date: '2024-11-05', dept_code: '0301' }] } });
      }
      return jsonResponse({ code: 0, data: { list: [{ visit_no: 'V1', admit_date: '2024-11-01', discharge_date: '2024-11-12', actual_inpatient_days: 11, dept_code: '0301' }] } });
    }) as typeof fetch;
    const source = new HisHttpSource({ baseUrl: 'http://his.local', token: 't', tokenEnvName: 'HIS_API_TOKEN', fetchImpl });
    const result = await source.fetchBatch({ batch_no: 'B9' });
    expect(hits).toHaveLength(3);
    expect(result.charges[0]).toMatchObject({ charge_line_id: 'CL-H1', batch_no: 'B9', item_name: '腹腔镜胆囊切除术', amount: 4200, charge_date: '2024-11-05', dept_code: '0301' });
    expect(result.executions[0]).toMatchObject({ execution_uid: 'EX-H1', exec_type: 'surgery', report_ref: '' });
    expect(result.visits[0]).toMatchObject({ visit_no: 'V1', actual_inpatient_days: 11 });
    // 收费明细为空：E_FIELD_MISSING
    const emptySource = new HisHttpSource({
      baseUrl: 'http://his.local', token: 't', tokenEnvName: 'HIS_API_TOKEN',
      fetchImpl: (async () => jsonResponse({ code: 0, data: { list: [] } })) as typeof fetch,
    });
    expect(await codeOf(emptySource.fetchBatch({ batch_no: 'B9' }))).toBe('E_FIELD_MISSING');
  });

  it('凭据走 fromEnv：缺少令牌时 E_CONFIG_MISSING', async () => {
    const source = HisHttpSource.fromEnv({ HIS_API_BASE_URL: 'http://his.local' });
    expect(await codeOf(source.fetchBatch({ batch_no: 'B1' }))).toBe('E_CONFIG_MISSING');
  });
});
