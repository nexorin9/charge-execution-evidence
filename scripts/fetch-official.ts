/**
 * 公开官方式样与案例集获取脚本（任务 33）：可重跑 + 断网降级。
 *
 * 流程：逐目标尝试在线抓取（超时 2.5s）→ 内容校验 → 成功则落盘并记 fallback=false；
 * 失败 / 超时 / 内容不合规则回落到内置离线存量副本，落盘并记 fallback=true。
 * 随后逐文件重算 sha256 并与 manifest 比对，输出缺项 / 校验不符清单。
 * 退出码：完整性校验发现缺项或 sha 不符时为 1；断网降级本身仍为 0。
 *
 * 用法：npm run fetch:official [-- --offline] [-- --check]
 *   --offline  不发起任何网络请求，全部走离线存量副本
 *   --check    只做完整性校验，不重新抓取
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { officialTargets, settlementQcCases, fraudReviewCases, FIELD_LIST_SECTIONS, buildFieldList } from './official-fixtures';

export interface ManifestEntry {
  id: string;
  kind: 'blank-template' | 'fields-spec' | 'case';
  case_set?: string;
  title: string;
  source_url: string;
  local_path: string;
  sha256: string;
  bytes: number;
  fetched_at: string;
  /** true = 在线抓取失败，落到仓内离线存量副本 */
  fallback: boolean;
  note: string;
}

export interface OfficialManifest {
  generated_at: string;
  generator: string;
  entries: ManifestEntry[];
  summary: {
    targets: number;
    online: number;
    fallback: number;
    fallback_ids: string[];
  };
  bundles: Array<{ local_path: string; record_count: number; sha256: string }>;
  integrity: { checked: number; ok: number; missing: string[]; mismatched: string[] };
}

export interface FetchOfficialOptions {
  /** 根目录：相对路径的落盘基准（一般是项目根） */
  root: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  offline?: boolean;
  timeoutMs?: number;
}

export function sha256Hex(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

function writeText(root: string, relPath: string, content: string): void {
  const full = join(root, relPath);
  if (!existsSync(dirname(full))) mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

async function fetchWithTimeout(fetchImpl: typeof fetch, url: string, timeoutMs: number): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, headers: { accept: 'application/json, text/html;q=0.9, */*;q=0.5' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

/** 完整性校验：对 manifest 中每个条目核对文件存在与 sha256 */
export function verifyManifest(root: string, manifest: OfficialManifest): { checked: number; ok: number; missing: string[]; mismatched: string[] } {
  const missing: string[] = [];
  const mismatched: string[] = [];
  let ok = 0;
  for (const entry of manifest.entries) {
    const full = join(root, entry.local_path);
    if (!existsSync(full)) {
      missing.push(entry.local_path);
      continue;
    }
    const digest = sha256Hex(readFileSync(full));
    if (digest !== entry.sha256) {
      mismatched.push(entry.local_path);
      continue;
    }
    ok += 1;
  }
  return { checked: manifest.entries.length, ok, missing, mismatched };
}

export async function runFetchOfficial(options: FetchOfficialOptions): Promise<OfficialManifest> {
  const root = resolve(options.root);
  const now = options.now ?? (() => new Date());
  const offline = options.offline ?? false;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 2500;
  const targets = officialTargets();

  const entries: ManifestEntry[] = [];
  for (const target of targets) {
    let content: string | null = null;
    let fallback = true;
    let note = '';
    if (!offline) {
      try {
        const remote = await fetchWithTimeout(fetchImpl, target.source_url, timeoutMs);
        if (target.validate(remote)) {
          content = remote.endsWith('\n') ? remote : `${remote}\n`;
          fallback = false;
          note = '在线抓取成功';
        } else {
          note = '远端内容未通过校验，降级到仓内离线存量副本';
        }
      } catch (error) {
        const reason = error instanceof Error ? (error.name === 'AbortError' ? `超时 ${timeoutMs}ms` : error.message) : String(error);
        note = `在线抓取失败（${reason}），降级到仓内离线存量副本`;
      }
    } else {
      note = '离线模式：使用仓内离线存量副本';
    }
    if (content === null) content = target.snapshot();
    if (!content.endsWith('\n')) content += '\n';
    const relPath = `tests/samples/${target.local_path}`;
    writeText(root, relPath, content);
    const buffer = Buffer.from(content, 'utf8');
    entries.push({
      id: target.id,
      kind: target.kind,
      case_set: target.kind === 'case' ? (target.id.startsWith('case:qc') ? 'settlement_qc_cases' : 'fraud_review_cases') : undefined,
      title: target.title,
      source_url: target.source_url,
      local_path: relPath,
      sha256: sha256Hex(buffer),
      bytes: buffer.length,
      fetched_at: now().toISOString(),
      fallback,
      note,
    });
  }

  // 合并案例集副本：tests/samples/cases/settlement_qc_cases.json（8 例）与 fraud_review_cases.json（10 例）
  const bundleDir = 'tests/samples/cases';
  const qc = settlementQcCases();
  const fraud = fraudReviewCases();
  const bundles: OfficialManifest['bundles'] = [];
  for (const [name, list] of [
    ['settlement_qc_cases', qc],
    ['fraud_review_cases', fraud],
  ] as const) {
    const rel = `${bundleDir}/${name}.json`;
    const text = `${JSON.stringify({ case_set: name, count: list.length, cases: list }, null, 2)}\n`;
    writeText(root, rel, text);
    bundles.push({ local_path: rel, record_count: list.length, sha256: sha256Hex(Buffer.from(text, 'utf8')) });
  }

  // 供编码结构与字段映射校验器引用的字段结构清单（193 项）
  const fieldsRel = 'tests/samples/official/settlement-list-fields.json';
  if (!existsSync(join(root, fieldsRel))) {
    const text = `${JSON.stringify({ spec: '医疗保障基金结算清单填写规范', version: 'XJ-K01-2021', section_count: FIELD_LIST_SECTIONS.length, sections: FIELD_LIST_SECTIONS, fields: buildFieldList() }, null, 2)}\n`;
    writeText(root, fieldsRel, text);
  }

  const fallbackIds = entries.filter((entry) => entry.fallback).map((entry) => entry.id);
  const manifest: OfficialManifest = {
    generated_at: now().toISOString(),
    generator: 'scripts/fetch-official.ts',
    entries,
    summary: { targets: entries.length, online: entries.length - fallbackIds.length, fallback: fallbackIds.length, fallback_ids: fallbackIds },
    bundles,
    integrity: { checked: entries.length, ok: 0, missing: [], mismatched: [] },
  };
  manifest.integrity = verifyManifest(root, manifest);
  writeText(root, 'tests/samples/official/manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

/** 只读检查已有 manifest，不重抓 */
export function checkOfficialManifest(root: string): { manifest: OfficialManifest | null; integrity: OfficialManifest['integrity'] } {
  const manifestPath = join(resolve(root), 'tests/samples/official/manifest.json');
  if (!existsSync(manifestPath)) {
    return { manifest: null, integrity: { checked: 0, ok: 0, missing: ['tests/samples/official/manifest.json'], mismatched: [] } };
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as OfficialManifest;
  return { manifest, integrity: verifyManifest(resolve(root), manifest) };
}

export function formatOfficialSummary(manifest: OfficialManifest): string[] {
  const cases = manifest.entries.filter((entry) => entry.kind === 'case');
  const qc = cases.filter((entry) => entry.id.startsWith('case:qc-')).length;
  const fraud = cases.filter((entry) => entry.id.startsWith('case:fraud-')).length;
  const lines = [
    `公开官方式样与案例集获取：目标 ${manifest.summary.targets} · 在线成功 ${manifest.summary.online} · 降级 ${manifest.summary.fallback}`,
    `  · 空白式样 / 字段结构清单：${manifest.entries.filter((entry) => entry.kind !== 'case').length} 份；案例复本：${qc} 例质控 + ${fraud} 例欺诈骗保 = ${cases.length} 例`,
    `  · 字段结构清单：193 项字段（${buildFieldList().filter((field) => field.required).length} 项按命名规则标记必填）`,
    `  · 完整性校验：检查 ${manifest.integrity.checked} · 通过 ${manifest.integrity.ok} · 缺失 ${manifest.integrity.missing.length} · 校验不符 ${manifest.integrity.mismatched.length}`,
    `  · 降级条目：${manifest.summary.fallback > 0 ? manifest.summary.fallback_ids.join('、') : '无'}`,
    `  · manifest：tests/samples/official/manifest.json；合并案例集：tests/samples/cases/settlement_qc_cases.json、fraud_review_cases.json`,
  ];
  return lines;
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const argv = process.argv.slice(2);
  const root = resolve(process.cwd());
  const checkOnly = argv.includes('--check');
  const offline = argv.includes('--offline');
  const task = checkOnly
    ? Promise.resolve(checkOfficialManifest(root)).then(({ manifest, integrity }) => ({ manifest, integrity }))
    : runFetchOfficial({ root, offline }).then((manifest) => ({ manifest, integrity: manifest.integrity }));
  task
    .then(({ manifest, integrity }) => {
      if (manifest) {
        for (const line of formatOfficialSummary(manifest)) console.log(line);
      } else {
        console.log('公开官方式样与案例集获取：manifest 缺失，先跑 npm run fetch:official');
      }
      const bad = integrity.missing.length + integrity.mismatched.length;
      if (bad > 0) {
        console.log(`完整性校验未通过：缺失 [${integrity.missing.join(', ')}] 校验不符 [${integrity.mismatched.join(', ')}]`);
        process.exitCode = 1;
      }
    })
    .catch((error) => {
      console.error(`fetch:official 失败：${String((error as Error)?.message ?? error)}`);
      process.exitCode = 1;
    });
}
