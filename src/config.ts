/**
 * 配置与凭据位（任务 47）：集中读取环境变量，默认值与启动校验。
 * 凭据只从环境变量读，不落代码、不写日志；缺失时给出可执行的提示（不静默用空值）。
 */
export interface AppConfig {
  inboxDir: string;
  outDir: string;
  dataDir: string;
  logsDir: string;
  dbPath: string;
  pullIntervalMs: number;
  api: {
    nhsaBaseUrl: string;
    nhsaToken: string;
    nhsaVersion: string;
    hisBaseUrl: string;
    hisToken: string;
    hisDbUser: string;
    hisDbPassword: string;
    hisDbConnectString: string;
  };
  writeback: {
    baseUrl: string;
    token: string;
    timeoutMs: number;
  };
  model: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
    maxRetries: number;
    templateVersion: string;
  };
}

export interface CredentialItem {
  key: string;
  group: '正式接口' | '数据库只读视图' | '写回' | '模型';
  configured: boolean;
  hint: string;
}

export interface ConfigIssue {
  key: string;
  message: string;
  action: string;
}

const num = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): AppConfig {
  const dataDir = env.CHARGE_DATA_DIR || `${cwd}/data`;
  return {
    inboxDir: env.CHARGE_INBOX_DIR || `${cwd}/settlement-inbox`,
    outDir: env.CHARGE_OUT_DIR || `${cwd}/out`,
    dataDir,
    logsDir: env.CHARGE_LOG_DIR || `${cwd}/logs`,
    dbPath: env.CHARGE_DB_PATH || `${dataDir}/charge-evidence.sqlite`,
    pullIntervalMs: num(env.CHARGE_PULL_INTERVAL_MS, 300_000),
    api: {
      nhsaBaseUrl: env.NHSA_API_BASE_URL ?? '',
      nhsaToken: env.NHSA_API_TOKEN ?? '',
      nhsaVersion: env.NHSA_API_VERSION || 'XJ-K01-2021',
      hisBaseUrl: env.HIS_API_BASE_URL ?? '',
      hisToken: env.HIS_API_TOKEN ?? '',
      hisDbUser: env.HIS_DB_USER ?? '',
      hisDbPassword: env.HIS_DB_PASSWORD ?? '',
      hisDbConnectString: env.HIS_DB_CONNECT_STRING ?? '',
    },
    writeback: {
      baseUrl: env.INS_TASK_BASE_URL ?? '',
      token: env.INS_TASK_TOKEN ?? '',
      timeoutMs: num(env.INS_TASK_TIMEOUT_MS, 8000),
    },
    model: {
      baseUrl: env.MODEL_BASE_URL ?? '',
      apiKey: env.MODEL_API_KEY ?? '',
      model: env.MODEL_MODEL ?? '',
      timeoutMs: num(env.MODEL_TIMEOUT_MS, 8000),
      maxRetries: Math.max(0, Math.min(5, Number(env.MODEL_MAX_RETRIES ?? 1))),
      templateVersion: env.MODEL_TEMPLATE_VERSION || 'rank-v2',
    },
  };
}

/** 凭据状态清单（只报是否已配置，绝不返回值） */
export function credentialStatus(config: AppConfig): CredentialItem[] {
  return [
    { key: 'NHSA_API_TOKEN', group: '正式接口', configured: Boolean(config.api.nhsaToken), hint: '医保信息平台医药机构接口令牌；未配置时正式接口取数报 E_CONFIG_MISSING' },
    { key: 'NHSA_API_BASE_URL', group: '正式接口', configured: Boolean(config.api.nhsaBaseUrl), hint: '医保平台接口基地址（院内测试环境 / 生产环境）' },
    { key: 'HIS_API_TOKEN', group: '正式接口', configured: Boolean(config.api.hisToken), hint: '本院 HIS HTTP 接口令牌' },
    { key: 'HIS_API_BASE_URL', group: '正式接口', configured: Boolean(config.api.hisBaseUrl), hint: '本院 HIS HTTP 接口基地址' },
    { key: 'HIS_DB_USER', group: '数据库只读视图', configured: Boolean(config.api.hisDbUser), hint: 'HIS Oracle 只读账号' },
    { key: 'HIS_DB_PASSWORD', group: '数据库只读视图', configured: Boolean(config.api.hisDbPassword), hint: 'HIS Oracle 只读账号密码' },
    { key: 'HIS_DB_CONNECT_STRING', group: '数据库只读视图', configured: Boolean(config.api.hisDbConnectString), hint: 'HIS Oracle 连接串（host:port/service）' },
    { key: 'INS_TASK_BASE_URL', group: '写回', configured: Boolean(config.writeback.baseUrl), hint: '院内医保任务系统写回端点基地址' },
    { key: 'INS_TASK_TOKEN', group: '写回', configured: Boolean(config.writeback.token), hint: '院内医保任务系统写回令牌（Bearer）' },
    { key: 'MODEL_BASE_URL', group: '模型', configured: Boolean(config.model.baseUrl), hint: 'OpenAI-compatible 模型端点基地址' },
    { key: 'MODEL_API_KEY', group: '模型', configured: Boolean(config.model.apiKey), hint: '模型端点 API Key' },
    { key: 'MODEL_MODEL', group: '模型', configured: Boolean(config.model.model), hint: '模型名（如院内自建 qwen / 云端模型名）' },
  ];
}

/** 启动校验：必填基本项缺失或非法时给出问题清单（不抛错、不静默用空值） */
export function validateConfig(config: AppConfig): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  if (!config.inboxDir) issues.push({ key: 'CHARGE_INBOX_DIR', message: '投递目录为空', action: '设置 CHARGE_INBOX_DIR 为院内可写的结算清单投递目录' });
  if (!config.outDir) issues.push({ key: 'CHARGE_OUT_DIR', message: '导出目录为空', action: '设置 CHARGE_OUT_DIR 为举证表落盘目录' });
  if (config.pullIntervalMs < 1000) issues.push({ key: 'CHARGE_PULL_INTERVAL_MS', message: '拉取间隔过短', action: '设置为 ≥1000 毫秒，避免对 HIS 造成压力' });
  if (config.model.baseUrl && (!config.model.apiKey || !config.model.model)) {
    issues.push({ key: 'MODEL_API_KEY / MODEL_MODEL', message: '模型端点只配了一半', action: '同时配置 MODEL_BASE_URL / MODEL_API_KEY / MODEL_MODEL，或全部留空走确定性降级' });
  }
  return issues;
}

/** 读取某个凭据分组并要求必需项；缺失返回可直接展示的提示（不含任何密钥值） */
export function requireCredentialGroup(config: AppConfig, group: '模型' | '写回' | '正式接口'): ConfigIssue | null {
  const items = credentialStatus(config).filter((item) => item.group === group);
  const missing = items.filter((item) => !item.configured);
  if (group === '模型') {
    const essential = missing.filter((item) => ['MODEL_BASE_URL', 'MODEL_API_KEY', 'MODEL_MODEL'].includes(item.key));
    if (essential.length > 0) {
      return { key: essential.map((item) => item.key).join(' / '), message: `模型调用缺少：${essential.map((item) => item.key).join('、')}`, action: '在系统环境变量配置 MODEL_BASE_URL / MODEL_API_KEY / MODEL_MODEL（.env.example 是键名清单，程序不自动读取 .env）；不配置时自动走确定性降级（不产出已确认 / 已写回）' };
    }
    return null;
  }
  if (group === '写回') {
    const essential = missing.filter((item) => ['INS_TASK_BASE_URL', 'INS_TASK_TOKEN'].includes(item.key));
    if (essential.length > 0) {
      return { key: essential.map((item) => item.key).join(' / '), message: `写回缺少：${essential.map((item) => item.key).join('、')}`, action: '配置 INS_TASK_BASE_URL 与 INS_TASK_TOKEN 后重试写回；已确认的结论仍保留在本地台账' };
    }
    return null;
  }
  const essential = missing.filter((item) => ['NHSA_API_BASE_URL', 'NHSA_API_TOKEN', 'HIS_API_BASE_URL', 'HIS_API_TOKEN'].includes(item.key));
  if (essential.length > 0) {
    return { key: essential.map((item) => item.key).join(' / '), message: `正式接口缺少：${essential.map((item) => item.key).join('、')}`, action: '配置 NHSA_API_BASE_URL / NHSA_API_TOKEN / HIS_API_BASE_URL / HIS_API_TOKEN；或改用目录投递 settlement-inbox/' };
  }
  return null;
}

/** 脱敏显示密钥（只露末 4 位，长度不足 8 时全遮蔽） */
export function maskSecret(value: string): string {
  if (!value) return '（未配置）';
  if (value.length < 8) return '****';
  return `****${value.slice(-4)}`;
}

/** 环境变量清单（.env.example 同步校验用） */
export const ENV_KEYS = [
  'CHARGE_INBOX_DIR',
  'CHARGE_OUT_DIR',
  'CHARGE_DATA_DIR',
  'CHARGE_DB_PATH',
  'CHARGE_PULL_INTERVAL_MS',
  'NHSA_API_BASE_URL',
  'NHSA_API_TOKEN',
  'NHSA_API_VERSION',
  'HIS_API_BASE_URL',
  'HIS_API_TOKEN',
  'HIS_DB_USER',
  'HIS_DB_PASSWORD',
  'HIS_DB_CONNECT_STRING',
  'INS_TASK_BASE_URL',
  'INS_TASK_TOKEN',
  'MODEL_BASE_URL',
  'MODEL_API_KEY',
  'MODEL_MODEL',
  'MODEL_TIMEOUT_MS',
  'MODEL_MAX_RETRIES',
] as const;
