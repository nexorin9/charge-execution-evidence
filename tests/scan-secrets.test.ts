/**
 * 硬编码密钥扫描（任务 47）：规则命中、豁免占位串、真实仓库 0 命中。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { formatScanSecrets, scanSecrets, scanTextForSecrets } from '../scripts/scan-secrets';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'scan-secrets-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('scan-secrets · 规则与豁免', () => {
  it('识别私钥块 / sk- 密钥 / AWS / GitHub / 硬编码凭据字面量五类模式并遮蔽回显', () => {
    const planted = [
      'const a = "-----BEGIN RSA PRIVATE KEY-----";',
      'const key = "sk-live-abcdefghijklmnop123456";',
      'const aws = "AKIAIOSFODNN7EXAMPLE";',
      'const gh = "ghp_0123456789abcdefghijklmnopqrstuvwxyz";',
      'const cfg = { password: "Sup3rS3cret!2024", token: "abcd1234efgh5678" };',
    ].join('\n');
    const { findings } = scanTextForSecrets('planted.ts', planted);
    const rules = findings.map((item) => item.rule);
    expect(rules).toContain('private-key');
    expect(rules).toContain('openai-key');
    expect(rules).toContain('aws-access-key');
    expect(rules).toContain('github-token');
    expect(rules.filter((rule) => rule === 'credential-literal').length).toBe(2);
    // 遮蔽：不回显完整密钥
    for (const finding of findings) {
      expect(finding.masked).toContain('已遮蔽');
      expect(finding.masked).not.toContain('abcdefghijklmnop');
      expect(finding.masked).not.toContain('Sup3rS3cret');
    }
  });

  it('环境变量引用、空值与公开标注的夹具占位串不误报', () => {
    const clean = [
      "const token = process.env.INS_TASK_TOKEN ?? '';",
      "const apiKey = 'test-key-not-real';",
      "const password = '';",
      'const url = `https://example.invalid/v1`;',
      "export const KEY = 'sk-';",
    ].join('\n');
    const { findings, allowlisted } = scanTextForSecrets('clean.ts', clean);
    expect(findings).toEqual([]);
    expect(allowlisted.map((item) => item.line)).toEqual([2]);
  });
});

describe('scan-secrets · 目录扫描', () => {
  it('目录里埋入凭据即失败；排除 node_modules / out 等运行期目录', () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, 'src'), { recursive: true });
    mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true });
    mkdirSync(join(dir, 'out'), { recursive: true });
    writeFileSync(join(dir, 'src', 'leak.ts'), 'export const cfg = { api_key: "real-looking-key-2024" };\n', 'utf8');
    writeFileSync(join(dir, 'node_modules', 'pkg', 'index.js'), 'const token = "ignored-literal-123";\n', 'utf8');
    writeFileSync(join(dir, 'out', 'charge-facts.csv'), 'token=ignored-literal-456\n', 'utf8');
    const result = scanSecrets(dir);
    expect(result.files_scanned).toBe(1);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].file).toBe('src/leak.ts');
    expect(result.findings[0].rule).toBe('credential-literal');
    expect(result.pass).toBe(false);
    expect(formatScanSecrets(result).join('\n')).toContain('未通过');
  });

  it('本仓库源码 / 脚本 / 文档 / .env.example 扫描 0 命中', () => {
    const result = scanSecrets(process.cwd());
    expect(result.findings).toEqual([]);
    expect(result.pass).toBe(true);
    expect(result.files_scanned).toBeGreaterThan(80);
    const text = formatScanSecrets(result).join('\n');
    expect(text).toContain('命中 0 处');
    expect(text).toContain('结论：通过');
  });
});
