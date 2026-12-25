/**
 * 官方公开件获取脚本（任务 33）：正常路径与断网降级路径各跑一次。
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { officialTargets } from '../scripts/official-fixtures';
import { runFetchOfficial, verifyManifest, checkOfficialManifest, formatOfficialSummary, sha256Hex } from '../scripts/fetch-official';

const tempDirs: string[] = [];
function makeTempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'fetch-official-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('fetch-official · 正常路径', () => {
  it('全部目标在线成功：20 条 manifest、fallback=0、sha256 逐条校验通过', async () => {
    const root = makeTempRoot();
    const targets = officialTargets();
    const fakeFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      const target = targets.find((item) => item.source_url === url);
      if (!target) return new Response('not found', { status: 404 });
      return new Response(target.snapshot(), { status: 200 });
    }) as typeof fetch;
    const manifest = await runFetchOfficial({ root, fetchImpl: fakeFetch, now: () => new Date('2026-01-05T08:00:00Z') });
    expect(manifest.entries).toHaveLength(20);
    expect(manifest.summary.online).toBe(20);
    expect(manifest.summary.fallback).toBe(0);
    expect(manifest.integrity).toMatchObject({ checked: 20, ok: 20, missing: [], mismatched: [] });
    expect(manifest.entries.every((entry) => entry.fallback === false)).toBe(true);
    expect(manifest.entries.every((entry) => entry.fetched_at === '2026-01-05T08:00:00.000Z')).toBe(true);
    // 落盘物与 manifest 校验一致
    for (const entry of manifest.entries) {
      const disk = readFileSync(join(root, entry.local_path));
      expect(sha256Hex(disk)).toBe(entry.sha256);
    }
    const fields = JSON.parse(readFileSync(join(root, 'tests/samples/official/settlement-list-fields.json'), 'utf8')) as { fields: Array<{ field_name: string; section: string; required: boolean }> };
    expect(fields.fields).toHaveLength(193);
    expect(fields.fields.every((field) => Boolean(field.field_name) && Boolean(field.section) && typeof field.required === 'boolean')).toBe(true);
  });
});

describe('fetch-official · 断网降级路径', () => {
  it('网络不可达时退出流程不抛错：20 条全部 fallback=true，仍写出字段清单与合并案例集', async () => {
    const root = makeTempRoot();
    const offlineFetch = (async () => {
      throw new TypeError('fetch failed: ENETUNREACH');
    }) as typeof fetch;
    const manifest = await runFetchOfficial({ root, fetchImpl: offlineFetch, now: () => new Date('2026-01-05T09:00:00Z') });
    expect(manifest.entries).toHaveLength(20);
    expect(manifest.summary.fallback).toBe(20);
    expect(manifest.entries.every((entry) => entry.fallback === true)).toBe(true);
    expect(manifest.entries.every((entry) => entry.note.includes('降级'))).toBe(true);
    expect(manifest.integrity).toMatchObject({ checked: 20, ok: 20, missing: [], mismatched: [] });
    const qc = JSON.parse(readFileSync(join(root, 'tests/samples/cases/settlement_qc_cases.json'), 'utf8')) as { count: number; cases: unknown[] };
    const fraud = JSON.parse(readFileSync(join(root, 'tests/samples/cases/fraud_review_cases.json'), 'utf8')) as { count: number; cases: unknown[] };
    expect(qc.count).toBe(8);
    expect(qc.cases).toHaveLength(8);
    expect(fraud.count).toBe(10);
    expect(fraud.cases).toHaveLength(10);
    expect(manifest.bundles.map((bundle) => bundle.record_count)).toEqual([8, 10]);
  });

  it('远端返回 404 或内容不合规同样降级（不产出空结果）', async () => {
    const root = makeTempRoot();
    let calls = 0;
    const badFetch = (async () => {
      calls += 1;
      return new Response('阻断页面', { status: calls % 2 === 0 ? 403 : 200 });
    }) as typeof fetch;
    const manifest = await runFetchOfficial({ root, fetchImpl: badFetch, now: () => new Date('2026-01-05T10:00:00Z') });
    expect(calls).toBeGreaterThan(0);
    expect(manifest.summary.fallback).toBe(20);
    expect(manifest.integrity.ok).toBe(20);
  });

  it('完整性校验能发现缺失与篡改文件', async () => {
    const root = makeTempRoot();
    const manifest = await runFetchOfficial({ root, offline: true, now: () => new Date('2026-01-05T11:00:00Z') });
    const firstCase = manifest.entries.find((entry) => entry.kind === 'case')!;
    // 篡改一个文件
    writeFileSync(join(root, firstCase.local_path), 'tampered', 'utf8');
    // 删除另一个文件
    const secondCase = manifest.entries.filter((entry) => entry.kind === 'case')[1];
    rmSync(join(root, secondCase.local_path));
    const integrity = verifyManifest(root, manifest);
    expect(integrity.mismatched).toEqual([firstCase.local_path]);
    expect(integrity.missing).toEqual([secondCase.local_path]);
    expect(integrity.ok).toBe(18);
  });

  it('check 模式只读已有 manifest，摘要输出包含条目与降级条数', async () => {
    const root = makeTempRoot();
    const missing = checkOfficialManifest(root);
    expect(missing.manifest).toBeNull();
    expect(missing.integrity.missing.length).toBe(1);
    const manifest = await runFetchOfficial({ root, offline: true });
    const checked = checkOfficialManifest(root);
    expect(checked.manifest?.entries.length).toBe(20);
    expect(checked.integrity.ok).toBe(20);
    const text = formatOfficialSummary(manifest).join('\n');
    expect(text).toContain('目标 20');
    expect(text).toContain('降级 20');
    expect(text).toContain('8 例质控 + 10 例欺诈骗保');
  });
});
