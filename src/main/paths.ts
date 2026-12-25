/**
 * 桌面安装形态的默认落盘位置（任务 54）：
 * 安装版 cwd 通常在安装目录（Windows 下不可写），因此打包后未显式配置环境变量时，
 * 数据 / 投递 / 导出 / 日志默认落到用户可写目录；窗口「设置」里可见实际路径（runtime:summary）。
 * 纯函数，便于单测。
 */
import { join } from 'node:path';

export interface PackagedPathInput {
  /** 是否已打包（app.isPackaged） */
  isPackaged: boolean;
  /** 开发态 cwd */
  cwd: string;
  /** app.getPath('userData') */
  userData: string;
  /** app.getPath('documents') */
  documents: string;
  /** 现有环境变量（显式配置优先，不覆盖） */
  env: NodeJS.ProcessEnv;
}

export interface PackagedPathDefaults {
  CHARGE_DATA_DIR: string;
  CHARGE_INBOX_DIR: string;
  CHARGE_OUT_DIR: string;
  CHARGE_LOG_DIR: string;
  CHARGE_DB_PATH: string;
}

/** 返回应补写的环境变量默认值（只填未显式配置的项；开发态原样走 cwd 相对路径） */
export function resolvePackagedDefaults(input: PackagedPathInput): Partial<PackagedPathDefaults> {
  const outDir = input.env.CHARGE_OUT_DIR || join(input.documents, '医保费用执行举证', '导出件');
  const defaults: PackagedPathDefaults = {
    CHARGE_DATA_DIR: join(input.userData, 'data'),
    CHARGE_INBOX_DIR: input.env.CHARGE_INBOX_DIR || join(input.documents, '医保费用执行举证', 'settlement-inbox'),
    CHARGE_OUT_DIR: outDir,
    CHARGE_LOG_DIR: join(input.userData, 'logs'),
    CHARGE_DB_PATH: join(input.userData, 'data', 'charge-evidence.sqlite'),
  };
  if (!input.isPackaged) return {};
  const applied: Partial<PackagedPathDefaults> = {};
  for (const key of Object.keys(defaults) as Array<keyof PackagedPathDefaults>) {
    if (!input.env[key]) applied[key] = defaults[key];
  }
  return applied;
}

/** 把默认值写进 env（仅补缺失项），返回实际生效的默认键 */
export function applyPackagedDefaults(env: NodeJS.ProcessEnv, input: Omit<PackagedPathInput, 'env'>): Partial<PackagedPathDefaults> {
  const defaults = resolvePackagedDefaults({ ...input, env });
  for (const key of Object.keys(defaults) as Array<keyof PackagedPathDefaults>) {
    env[key] = defaults[key];
  }
  return defaults;
}
