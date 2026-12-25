/**
 * HIS Oracle 只读视图客户端（任务 10）。
 * 账号密码只从 $HIS_DB_USER / $HIS_DB_PASSWORD 读（连接串 $HIS_DB_CONNECT_STRING）；
 * 失败分级：连不上 / 权限不足 / 视图不存在 / 字段改名 / GBK 编码解码。
 */
import iconv from 'iconv-lite';
import { AdapterError } from '../errors';

export interface QueryExecutor {
  query(sql: string, binds: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
}

export interface OracleConfig {
  user: string;
  password: string;
  connectString: string;
  /** 可选：驱动注入（测试用本地替身；生产用 node-oracledb） */
  executor?: QueryExecutor;
}

export function oracleConfigFromEnv(env: NodeJS.ProcessEnv = process.env): OracleConfig {
  return {
    user: env.HIS_DB_USER ?? '',
    password: env.HIS_DB_PASSWORD ?? '',
    connectString: env.HIS_DB_CONNECT_STRING ?? '',
  };
}

/** GBK / GB18030 字节解码（返回的 Buffer 按 GB18030 解码为 UTF-8 字符串） */
export function decodeGbkBytes(buffer: Buffer): string {
  return iconv.decode(buffer, 'gb18030');
}

/** 把视图行里的 Buffer 字段（GBK 编码）解码成字符串；其余类型原样保留 */
export function decodeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (Buffer.isBuffer(value)) out[key] = decodeGbkBytes(value);
    else out[key] = value;
  }
  return out;
}

/** 把 Oracle 错误翻译为统一错误码：不猜列名、不静默改数据 */
export function translateDbError(error: unknown): AdapterError {
  const message = String((error as Error)?.message ?? error);
  if (/ORA-01031|insufficient privileges/i.test(message)) {
    return new AdapterError('E_DB_PERMISSION', [message]);
  }
  if (/ORA-00942|table or view does not exist/i.test(message)) {
    return new AdapterError('E_VIEW_MISSING', [message]);
  }
  if (/ORA-00904|invalid identifier/i.test(message)) {
    return new AdapterError('E_COLUMN_RENAMED', [message]);
  }
  return new AdapterError('E_DB_CONNECT', [message]);
}

/**
 * 生产执行器：按需动态加载 node-oracledb（可选依赖，未安装时给明确配置错误码而不是崩溃）。
 * 不做静态 import，保证无 Oracle 驱动的机器也能跑本地判定。
 */
export function createOracleExecutor(config: OracleConfig): QueryExecutor {
  if (config.executor) return config.executor;
  return {
    async query(sql, binds) {
      if (!config.user || !config.password) {
        throw new AdapterError('E_CONFIG_MISSING', ['缺少 HIS_DB_USER / HIS_DB_PASSWORD 环境变量']);
      }
      if (!config.connectString) {
        throw new AdapterError('E_CONFIG_MISSING', ['缺少 HIS_DB_CONNECT_STRING 环境变量']);
      }
      let oracledb: { getConnection: (cfg: unknown) => Promise<{ execute: (sql: string, binds: unknown, opts: unknown) => Promise<{ rows?: Array<Record<string, unknown>> }>; close: () => Promise<void> }> };
      try {
        // 运行时动态解析可选驱动：未安装时走明确错误，不阻断类型检查
        const dynamicImport = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<unknown>;
        oracledb = (await dynamicImport('oracledb')) as typeof oracledb;
      } catch {
        throw new AdapterError('E_DB_CONNECT', ['未安装 node-oracledb 驱动（可选依赖）：npm install oracledb 后重试']);
      }
      const connection = await oracledb.getConnection({
        user: config.user,
        password: config.password,
        connectString: config.connectString,
      });
      try {
        const result = await connection.execute(sql, binds, { outFormat: 4002, fetchTypeHandler: undefined });
        return (result.rows ?? []).map((row) => decodeRow(row));
      } finally {
        await connection.close();
      }
    },
  };
}
