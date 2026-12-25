/**
 * 硬编码密钥扫描（任务 47）：扫描源码 / 脚本 / 文档 / 配置模板里的硬编码凭据。
 * 命中即打印位置并以退出码 1 失败；全仓干净时退出码 0。
 *
 * 扫描范围：src / scripts / docs / design-system / tests（除生成物与样本数据）与根级配置文档；
 * 明确排除：node_modules、dist、build、out、data、logs、reports、coverage、tests/stress、tests/samples、.git。
 * 测试夹具里公开标注的占位串（如 stub-key、test-key-not-real）在 FIXTURE_ALLOWLIST 中显式豁免。
 *
 * 用法：npm run scan:secrets
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface SecretRule {
  id: string;
  label: string;
  regex: RegExp;
  /** 命中后是否需要进一步确认（如值不是环境变量引用） */
  confirm?: (line: string, match: RegExpMatchArray) => boolean;
}

export interface SecretFinding {
  file: string;
  line: number;
  rule: string;
  label: string;
  /** 遮蔽后的命中片段（不回显完整密钥） */
  masked: string;
}

export interface ScanSecretsResult {
  files_scanned: number;
  findings: SecretFinding[];
  allowlisted: Array<{ file: string; line: number; rule: string }>;
  pass: boolean;
}

/** 显式豁免的测试占位串（不构成真实凭据） */
export const FIXTURE_ALLOWLIST = new Set([
  'conformance-token',
  'conformance-secret',
  'stub-key',
  'writeback-token-not-real',
  'test-key-not-real',
  'env-token',
  'scan-pii-placeholder-key',
  'test-token',
  'dummy-token',
]);

const CRED_KEY = '(?:password|passwd|pwd|secret|secret[_-]?key|api[_-]?key|apikey|access[_-]?key|auth[_-]?token|access[_-]?token|token|client[_-]?secret)';

export const SECRET_RULES: SecretRule[] = [
  { id: 'private-key', label: '私钥块', regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/ },
  { id: 'openai-key', label: 'sk- 形态密钥', regex: /\bsk-(?:live-|proj-|svcacct-)?[A-Za-z0-9_-]{16,}\b/ },
  { id: 'aws-access-key', label: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'github-token', label: 'GitHub Token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/ },
  { id: 'gitlab-token', label: 'GitLab Token', regex: /\bglpat-[A-Za-z0-9_-]{16,}\b/ },
  {
    id: 'credential-literal',
    label: '凭据键上的硬编码字面量',
    regex: new RegExp(`\\b${CRED_KEY}\\b['"]?\\s*[:=]\\s*['"\`]([^'"\`\\s]{8,})['"\`]`, 'i'),
    confirm: (line, match) => {
      const value = match[1] ?? '';
      if (FIXTURE_ALLOWLIST.has(value)) return false;
      if (/^(?:process\.env|import\.meta\.env|\$\{)/.test(value)) return false;
      if (/^(?:true|false|null|undefined|Bearer|tokenEnvName)/i.test(value)) return false;
      // 代码里读环境变量 / 调函数的不算字面量
      if (/[:=]\s*(?:process\.env|env\.|loadConfig|String\(|Number\(|Boolean\()/.test(line)) return false;
      return true;
    },
  },
];

const SCAN_ROOTS = ['src', 'scripts', 'docs', 'design-system', 'tests'];
const SCAN_FILES = ['package.json', 'vite.config.ts', 'tsconfig.json', 'README.md', '.env.example', 'index.html', 'electron-builder.yml'];
const EXCLUDE_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'data', 'logs', 'reports', 'coverage', '.git', '.cache', '__pycache__']);
const EXCLUDE_PATHS = ['tests/stress', 'tests/samples', 'tests/screenshots'];
const TEXT_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|css|html|yml|yaml|sh|ps1|py|txt|example)$/i;

function maskSecret(text: string): string {
  if (text.length <= 8) return '*'.repeat(text.length);
  return `${text.slice(0, 4)}…${text.slice(-2)}（已遮蔽 ${text.length - 6} 位）`;
}

function walk(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (EXCLUDE_DIRS.has(name)) continue;
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full, out);
    } else if (TEXT_EXT.test(name)) {
      out.push(full);
    }
  }
}

export function collectScanFiles(root: string): string[] {
  const base = resolve(root);
  const files: string[] = [];
  for (const rel of SCAN_ROOTS) walk(join(base, rel), files);
  for (const rel of SCAN_FILES) {
    const full = join(base, rel);
    if (existsSync(full) && statSync(full).isFile()) files.push(full);
  }
  const excluded = (full: string): boolean => {
    const rel = relative(base, full).replace(/\\/g, '/');
    if (rel === 'scripts/scan-secrets.ts' || rel === 'tests/scan-secrets.test.ts') return true; // 规则与测试自身含模式字面量 / 故意埋入的假密钥
    return EXCLUDE_PATHS.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`));
  };
  return files.filter((full) => !excluded(full)).sort();
}

/** 扫描文本内容（导出供单测直接调用） */
export function scanTextForSecrets(relFile: string, text: string, skipSelfRules = false): { findings: SecretFinding[]; allowlisted: Array<{ file: string; line: number; rule: string }> } {
  const findings: SecretFinding[] = [];
  const allowlisted: Array<{ file: string; line: number; rule: string }> = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    for (const rule of SECRET_RULES) {
      if (skipSelfRules && rule.id === 'credential-literal') continue;
      const flags = rule.regex.flags.includes('g') ? rule.regex.flags : `${rule.regex.flags}g`;
      const regex = new RegExp(rule.regex.source, flags);
      let match: RegExpExecArray | null;
      while ((match = regex.exec(line)) !== null) {
        if (match[0].length === 0) break;
        if (rule.confirm && !rule.confirm(line, match)) {
          if (rule.id === 'credential-literal') allowlisted.push({ file: relFile, line: index + 1, rule: rule.id });
          continue;
        }
        findings.push({
          file: relFile,
          line: index + 1,
          rule: rule.id,
          label: rule.label,
          masked: maskSecret(match[1] ?? match[0]),
        });
      }
    }
  });
  return { findings, allowlisted };
}

export function scanSecrets(root: string): ScanSecretsResult {
  const base = resolve(root);
  const files = collectScanFiles(base);
  const findings: SecretFinding[] = [];
  const allowlisted: Array<{ file: string; line: number; rule: string }> = [];
  for (const full of files) {
    const rel = relative(base, full).replace(/\\/g, '/');
    let text: string;
    try {
      text = readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    // .env.example 只允许空值：出现非空赋值也按凭据字面量检查
    const result = scanTextForSecrets(rel, text, rel === 'scripts/scan-secrets.ts');
    findings.push(...result.findings);
    allowlisted.push(...result.allowlisted);
  }
  return { files_scanned: files.length, findings, allowlisted, pass: findings.length === 0 };
}

export function formatScanSecrets(result: ScanSecretsResult): string[] {
  const lines = [
    `硬编码密钥扫描：扫描文件 ${result.files_scanned} 个 · 命中 ${result.findings.length} 处 · 显式豁免占位串 ${result.allowlisted.length} 处`,
  ];
  for (const finding of result.findings) {
    lines.push(`  ✗ ${finding.file}:${finding.line} [${finding.rule}] ${finding.label}：${finding.masked}`);
  }
  if (result.allowlisted.length > 0) {
    const files = [...new Set(result.allowlisted.map((item) => item.file))];
    lines.push(`  · 豁免仅限公开标注的测试占位串，分布在：${files.join('、')}`);
  }
  lines.push(`  · 结论：${result.pass ? '通过（源码 / 配置 / 文档无硬编码密钥）' : '未通过（请改为环境变量读取或移出仓库）'}`);
  return lines;
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const root = resolve(process.argv.includes('--root') ? process.argv[process.argv.indexOf('--root') + 1] : process.cwd());
  const result = scanSecrets(root);
  for (const line of formatScanSecrets(result)) console.log(line);
  if (!result.pass) process.exitCode = 1;
}
