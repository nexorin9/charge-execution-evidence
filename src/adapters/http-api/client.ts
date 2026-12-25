/**
 * 正式接口 HTTP 客户端（任务 9）：
 * Authorization 统一从环境变量读（$NHSA_API_TOKEN / $HIS_API_TOKEN）；
 * 失败路径分级：连接失败 / 401 / 403 / 交易状态码非成功 / 字段缺失 / 版本不匹配 / 超时。
 * 401 / 403 归为凭据失效且不重试掩盖。
 */
import { AdapterError } from '../errors';

export interface HttpClientOptions {
  baseUrl: string;
  token: string;
  timeoutMs?: number;
  /** 注入 fetch（测试连本地协议替身） */
  fetchImpl?: typeof fetch;
  /** 凭据环境变量名（错误提示用） */
  tokenEnvName: string;
}

export interface JsonResponse {
  status: number;
  body: Record<string, unknown>;
}

export class HttpJsonClient {
  constructor(private readonly options: HttpClientOptions) {}

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.options.token}`,
      Accept: 'application/json',
    };
  }

  /** GET JSON；所有失败统一转换为 AdapterError */
  async getJson(path: string, query?: Record<string, string>): Promise<JsonResponse> {
    if (!this.options.baseUrl) {
      throw new AdapterError('E_CONFIG_MISSING', [`缺少端点环境变量（${this.options.tokenEnvName} 对应的 BASE_URL）`]);
    }
    if (!this.options.token) {
      throw new AdapterError('E_CONFIG_MISSING', [`缺少凭据环境变量 ${this.options.tokenEnvName}`]);
    }
    const url = new URL(path.replace(/^\//, ''), this.options.baseUrl.endsWith('/') ? this.options.baseUrl : `${this.options.baseUrl}/`);
    if (query) for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    return this.send(url.toString(), { method: 'GET', headers: this.headers() });
  }

  /** POST JSON（写回用：幂等键与字段规范由调用方组好） */
  async postJson(path: string, bodyValue: unknown, extraHeaders: Record<string, string> = {}): Promise<JsonResponse> {
    const url = `${this.options.baseUrl.replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
    const headers = { ...this.headers(), 'Content-Type': 'application/json', ...extraHeaders };
    return this.send(url, { method: 'POST', headers, body: JSON.stringify(bodyValue) });
  }

  private async send(url: string, init: RequestInit): Promise<JsonResponse> {
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timeoutMs = this.options.timeoutMs ?? 8000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetchImpl(url, { ...init, signal: controller.signal });
    } catch (error) {
      clearTimeout(timer);
      const aborted = (error as Error)?.name === 'AbortError';
      throw new AdapterError('E_CONNECT_FAILED', [aborted ? `请求超时（${timeoutMs}ms）` : String((error as Error)?.message ?? error)]);
    }
    clearTimeout(timer);

    if (response.status === 401) throw new AdapterError('E_HTTP_401', [`${url}`]);
    if (response.status === 403) throw new AdapterError('E_HTTP_403', [`${url}`]);
    if (!response.ok) throw new AdapterError('E_HTTP_STATUS', [`HTTP ${response.status} ${response.statusText}`]);

    let body: Record<string, unknown>;
    try {
      const text = await response.text();
      body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch (error) {
      throw new AdapterError('E_ENCODING_ERROR', ['响应不是合法 JSON', String((error as Error)?.message ?? error)]);
    }
    // 交易状态码：医保平台规范 code = '0' 为成功；HIS 用 code = 0 / 200
    const code = body.code;
    if (code !== undefined && code !== null && !['0', '200', 0, 200].includes(code as string | number)) {
      throw new AdapterError('E_HTTP_STATUS', [`交易状态码 ${String(code)}：${String(body.message ?? body.msg ?? '未说明')}`]);
    }
    return { status: response.status, body };
  }
}

/** 从环境变量构造配置（凭据只从环境变量读） */
export function httpConfigFromEnv(prefix: 'NHSA' | 'HIS', env: NodeJS.ProcessEnv): HttpClientOptions {
  if (prefix === 'NHSA') {
    return {
      baseUrl: env.NHSA_API_BASE_URL ?? '',
      token: env.NHSA_API_TOKEN ?? '',
      timeoutMs: Number(env.NHSA_TIMEOUT_MS ?? 8000),
      tokenEnvName: 'NHSA_API_TOKEN',
    };
  }
  return {
    baseUrl: env.HIS_API_BASE_URL ?? '',
    token: env.HIS_API_TOKEN ?? '',
    timeoutMs: Number(env.HIS_TIMEOUT_MS ?? 8000),
    tokenEnvName: 'HIS_API_TOKEN',
  };
}
