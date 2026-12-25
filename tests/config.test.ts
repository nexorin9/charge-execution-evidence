/**
 * 配置与凭据位走查（任务 47）：.env.example 全量项 + 无硬编码密钥 + 凭据状态只报是否配置。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ENV_KEYS,
  credentialStatus,
  loadConfig,
  maskSecret,
  requireCredentialGroup,
  validateConfig,
} from '../src/config';

describe('环境变量全量项', () => {
  it('.env.example 覆盖全部 ENV_KEYS 且每项有说明；不包含任何真实密钥形态的值', () => {
    const path = resolve(process.cwd(), '.env.example');
    expect(existsSync(path)).toBe(true);
    const text = readFileSync(path, 'utf-8');
    const defined = text
      .split('\n')
      .filter((line) => /^[A-Z0-9_]+=/.test(line))
      .map((line) => line.split('=')[0]);
    for (const key of ENV_KEYS) {
      expect(defined).toContain(key);
    }
    // 所有凭据值均为空（只留位，不写死）
    for (const key of ['NHSA_API_TOKEN', 'HIS_API_TOKEN', 'HIS_DB_PASSWORD', 'INS_TASK_TOKEN', 'MODEL_API_KEY']) {
      expect(text).toMatch(new RegExp(`^${key}=\\s*$`, 'm'));
    }
    expect(text).not.toMatch(/sk-[A-Za-z0-9]{10,}/);
  });

  it('loadConfig 读取默认值与覆盖值；非法数值回落默认', () => {
    const base = loadConfig({}, 'D:/proj');
    expect(base.inboxDir).toContain('settlement-inbox');
    expect(base.outDir).toContain('out');
    expect(base.dbPath).toContain('charge-evidence.sqlite');
    expect(base.pullIntervalMs).toBe(300_000);
    expect(base.api.nhsaVersion).toBe('XJ-K01-2021');
    expect(base.model.templateVersion).toBe('rank-v2');

    const custom = loadConfig(
      {
        CHARGE_INBOX_DIR: 'D:/in',
        CHARGE_OUT_DIR: 'D:/out',
        CHARGE_DB_PATH: 'D:/db.sqlite',
        CHARGE_PULL_INTERVAL_MS: '5000',
        NHSA_API_BASE_URL: 'http://nhsa',
        NHSA_API_TOKEN: 'tok-nhsa',
        HIS_DB_USER: 'ro',
        INS_TASK_BASE_URL: 'http://ins',
        INS_TASK_TOKEN: 'tok-ins',
        MODEL_BASE_URL: 'http://model',
        MODEL_API_KEY: 'tok-model',
        MODEL_MODEL: 'm1',
        MODEL_MAX_RETRIES: '99',
      },
      'D:/proj',
    );
    expect(custom.inboxDir).toBe('D:/in');
    expect(custom.outDir).toBe('D:/out');
    expect(custom.pullIntervalMs).toBe(5000);
    expect(custom.model.maxRetries).toBe(5);
    expect(loadConfig({ CHARGE_PULL_INTERVAL_MS: 'abc' }, 'D:/proj').pullIntervalMs).toBe(300_000);
  });

  it('凭据状态清单只报 configured 布尔值，绝不回传密钥值；12 项分四组', () => {
    const config = loadConfig({ NHSA_API_TOKEN: 'super-secret-nhsa', INS_TASK_TOKEN: 'super-secret-ins', MODEL_API_KEY: 'fake-model-key-value' }, 'D:/proj');
    const status = credentialStatus(config);
    expect(status).toHaveLength(12);
    expect(new Set(status.map((item) => item.group))).toEqual(new Set(['正式接口', '数据库只读视图', '写回', '模型']));
    const serialized = JSON.stringify(status);
    expect(serialized).not.toContain('super-secret');
    expect(serialized).not.toContain('sk-secret-key');
    expect(status.find((item) => item.key === 'NHSA_API_TOKEN')!.configured).toBe(true);
    expect(status.find((item) => item.key === 'HIS_API_TOKEN')!.configured).toBe(false);
    for (const item of status) expect(item.hint.length).toBeGreaterThan(6);
  });
});

describe('启动校验与分组校验', () => {
  it('validateConfig：模型端点只配一半时给可执行提示；合法配置无问题', () => {
    const half = loadConfig({ MODEL_BASE_URL: 'http://m' }, 'D:/proj');
    const issues = validateConfig(half);
    expect(issues.map((issue) => issue.key)).toContain('MODEL_API_KEY / MODEL_MODEL');
    expect(issues[0].action).toContain('MODEL_API_KEY');
    expect(validateConfig(loadConfig({}, 'D:/proj'))).toEqual([]);
  });

  it('requireCredentialGroup 分别校验 模型 / 写回 / 正式接口，缺失给 key 与下一步动作', () => {
    const empty = loadConfig({}, 'D:/proj');
    const model = requireCredentialGroup(empty, '模型')!;
    expect(model.key).toContain('MODEL_BASE_URL');
    expect(model.action).toContain('确定性降级');
    const wb = requireCredentialGroup(empty, '写回')!;
    expect(wb.key).toContain('INS_TASK_TOKEN');
    const api = requireCredentialGroup(empty, '正式接口')!;
    expect(api.key).toContain('NHSA_API_TOKEN');

    const ready = loadConfig(
      {
        INS_TASK_BASE_URL: 'http://ins',
        INS_TASK_TOKEN: 't',
        MODEL_BASE_URL: 'http://m',
        MODEL_API_KEY: 'k',
        MODEL_MODEL: 'mm',
        NHSA_API_BASE_URL: 'http://n',
        NHSA_API_TOKEN: 't',
        HIS_API_BASE_URL: 'http://h',
        HIS_API_TOKEN: 't',
      },
      'D:/proj',
    );
    expect(requireCredentialGroup(ready, '模型')).toBeNull();
    expect(requireCredentialGroup(ready, '写回')).toBeNull();
    expect(requireCredentialGroup(ready, '正式接口')).toBeNull();
  });

  it('maskSecret 只露末 4 位，短值全遮蔽，空值标明未配置', () => {
    expect(maskSecret('')).toBe('（未配置）');
    expect(maskSecret('abc')).toBe('****');
    expect(maskSecret('12345678')).toBe('****5678');
    expect(maskSecret('super-secret-token')).toBe('****oken');
  });
});
