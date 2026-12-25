/**
 * 取数失败分类与错误码矩阵（任务 36，可观测）。
 * 每一类故障给出：错误码、用户可读文案、建议动作（下一步该做什么）、是否可重试、
 * 以及是否静默丢数据（恒为 false —— 失败行必须出现在导出件里）。
 */
import type { StructuredError } from '../core/types';

export interface AdapterErrorMeta {
  code: string;
  title: string;
  message: string;
  action: string;
  retryable: boolean;
  /** 是否可能静默丢数据（本产品恒为 false） */
  silent_loss: boolean;
  category: 'http' | 'db' | 'file' | 'config';
  httpStatus?: number;
}

export const ERROR_MATRIX: Record<string, AdapterErrorMeta> = {
  E_CONNECT_FAILED: { code: 'E_CONNECT_FAILED', title: '连接失败', message: '无法连接取数端点（网络不可达或超时）', action: '检查院内网络与端点地址，确认服务已启动后点「重试」', retryable: true, silent_loss: false, category: 'http' },
  E_HTTP_401: { code: 'E_HTTP_401', title: '凭据失效（401）', message: 'HIS / 医保平台返回 401，令牌已失效或被拒', action: '到「设置」更新对应令牌环境变量后重启应用，本次已装配的数据不会丢', retryable: false, silent_loss: false, category: 'http', httpStatus: 401 },
  E_HTTP_403: { code: 'E_HTTP_403', title: '无权限（403）', message: '接口返回 403，当前账号无该接口权限', action: '联系信息科为当前凭据账号开通对应接口权限后重试', retryable: false, silent_loss: false, category: 'http', httpStatus: 403 },
  E_HTTP_STATUS: { code: 'E_HTTP_STATUS', title: '交易状态码非成功', message: '接口返回的业务交易状态码不是成功', action: '按回执原文核对报错字段，修正后重试；不要重复投递同一文件', retryable: false, silent_loss: false, category: 'http' },
  E_FIELD_MISSING: { code: 'E_FIELD_MISSING', title: '字段缺失', message: '报文缺少必填字段', action: '按提示的期望字段名补齐源数据或检查接口版本映射', retryable: false, silent_loss: false, category: 'http' },
  E_VERSION_MISMATCH: { code: 'E_VERSION_MISMATCH', title: '接口版本不匹配', message: '报文版本号与当前配置版本不一致', action: '在配置里切换接口版本号或联系信息科升级对接规范', retryable: false, silent_loss: false, category: 'http' },
  E_DB_CONNECT: { code: 'E_DB_CONNECT', title: '数据库连不上', message: '无法连接 HIS 只读视图所在数据库', action: '核对连接串与网络策略，确认只读账号可用', retryable: true, silent_loss: false, category: 'db' },
  E_DB_PERMISSION: { code: 'E_DB_PERMISSION', title: '只读账号权限不足', message: '当前数据库账号无权读取只读视图', action: '联系信息科为该账号授予三张只读视图的 SELECT 权限', retryable: false, silent_loss: false, category: 'db' },
  E_VIEW_MISSING: { code: 'E_VIEW_MISSING', title: '视图不存在', message: '目标只读视图不存在或未授权可见', action: '核对视图名 v_mip_charge_detail / v_mip_execution_record / v_mip_visit 是否已建', retryable: false, silent_loss: false, category: 'db' },
  E_COLUMN_RENAMED: { code: 'E_COLUMN_RENAMED', title: '字段改名', message: '视图返回列与字段规范不一致（字段缺失或改名）', action: '按提示的期望列名更新视图别名或字段映射注册表，不猜列名', retryable: false, silent_loss: false, category: 'db' },
  E_ENCODING_ERROR: { code: 'E_ENCODING_ERROR', title: '编码无法解码', message: '文件或数据库返回内容无法按声明编码解码', action: '确认文件为 UTF-8 / GB18030 / GBK，或修正数据库字符集设置', retryable: false, silent_loss: false, category: 'file' },
  E_MISSING_COLUMN: { code: 'E_MISSING_COLUMN', title: '缺列', message: '文件缺少必填列', action: '按提示的期望列名补齐表头（不猜列名、不静默补空）', retryable: false, silent_loss: false, category: 'file' },
  E_MULTI_HEADER: { code: 'E_MULTI_HEADER', title: '多表头无法识别', message: '未能识别出可用表头行', action: '确认文件中至少有一行包含 3 个以上已知列名', retryable: false, silent_loss: false, category: 'file' },
  E_MERGED_CELL: { code: 'E_MERGED_CELL', title: '合并单元格', message: '表头或数据区存在合并单元格', action: '已按向下填充策略读取；若列值错位请取消合并后重新导出', retryable: false, silent_loss: false, category: 'file' },
  E_DIRTY_ROW: { code: 'E_DIRTY_ROW', title: '脏行被跳过', message: '行内必填字段为空或格式非法，已按行跳过并计数', action: '在 out/rejected-rows.csv 中按行号定位并补录，失败行不会静默丢弃', retryable: false, silent_loss: false, category: 'file' },
  E_DIR_NOT_READY: { code: 'E_DIR_NOT_READY', title: '投递目录未就绪', message: '批次目录不存在或还没有 xlsx / CSV 文件', action: '把结算清单放进 settlement-inbox/<批次号>/ 后再装配', retryable: true, silent_loss: false, category: 'file' },
  E_CONFIG_MISSING: { code: 'E_CONFIG_MISSING', title: '配置缺失', message: '所需环境变量未配置', action: '参照 .env.example 配置对应环境变量后重试', retryable: false, silent_loss: false, category: 'config' },
};

export class AdapterError extends Error {
  readonly code: string;
  readonly meta: AdapterErrorMeta;
  readonly detail: string[];
  constructor(code: string, detail: string[] = [], overrideMessage?: string) {
    const meta = ERROR_MATRIX[code] ?? {
      code,
      title: '未知错误',
      message: overrideMessage ?? '取数失败',
      action: '查看日志后重试',
      retryable: false,
      silent_loss: false,
      category: 'file' as const,
    };
    super(overrideMessage ?? meta.message);
    this.name = 'AdapterError';
    this.code = code;
    this.meta = meta;
    this.detail = detail;
  }
}

/** 错误 → 用户文案（含下一步动作） */
export function toUserMessage(code: string, detail: string[] = []): StructuredError {
  const meta = ERROR_MATRIX[code];
  if (!meta) {
    return { code, message: '取数失败', action: '查看日志定位后重试', retryable: false, detail };
  }
  return {
    code,
    message: detail.length > 0 ? `${meta.message}：${detail.join('；')}` : meta.message,
    action: meta.action,
    retryable: meta.retryable,
    detail,
  };
}

/** 一次批量里同类错误合并计数（不刷屏） */
export function aggregateErrors(errors: Array<{ code: string; detail?: string }>): Array<{ code: string; count: number; title: string; action: string; detail: string[] }> {
  const map = new Map<string, { code: string; count: number; title: string; action: string; detail: string[] }>();
  for (const error of errors) {
    const meta = ERROR_MATRIX[error.code];
    const entry = map.get(error.code) ?? {
      code: error.code,
      count: 0,
      title: meta?.title ?? error.code,
      action: meta?.action ?? '查看日志后重试',
      detail: [],
    };
    entry.count += 1;
    if (error.detail) entry.detail.push(error.detail);
    map.set(error.code, entry);
  }
  return [...map.values()];
}

/** 错误码矩阵导出为 Markdown 表（docs/errors.md 自动生成） */
export function errorMatrixMarkdown(): string {
  const rows = Object.values(ERROR_MATRIX).map(
    (meta) => `| \`${meta.code}\` | ${meta.title} | ${meta.message} | ${meta.action} | ${meta.retryable ? '是' : '否'} | ${meta.silent_loss ? '是' : '否'} |`,
  );
  return [
    '# 取数失败分类与错误码矩阵',
    '',
    '> 本文件由 `src/adapters/errors.ts` 的 `errorMatrixMarkdown()` 自动生成（`npm run cli -- doctor --write-docs` 或测试同步），请勿手改。',
    '',
    '| 错误码 | 分类 | 用户文案 | 建议动作 | 可重试 | 静默丢数据 |',
    '|--------|------|----------|----------|--------|------------|',
    ...rows,
    '',
  ].join('\n');
}
