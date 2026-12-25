/**
 * 合成压力集生成器（任务 34）：确定性、规模、畸变计数与 manifest 一致性。
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DISTORTION_KEYS,
  defaultStressOptions,
  formatStressSummary,
  generateStressSet,
  mulberry32,
  readStressManifest,
  type StressBatchFile,
} from '../scripts/gen-stress';
import type { ChargeLine } from '../src/core/types';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'gen-stress-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const FIXED_NOW = () => new Date('2026-01-06T00:00:00Z');

describe('gen-stress · 确定性', () => {
  it('同种子两次生成逐字节一致（批次文件 sha256 与 manifest 全部相等）', () => {
    const dirA = makeTempDir();
    const dirB = makeTempDir();
    const options = { batches: 3, rowsPerBatch: 120, seed: 42, now: FIXED_NOW };
    const manifestA = generateStressSet({ ...options, outDir: dirA });
    const manifestB = generateStressSet({ ...options, outDir: dirB });
    expect(manifestA.batches.map((b) => b.sha256)).toEqual(manifestB.batches.map((b) => b.sha256));
    expect(manifestA.scale).toEqual(manifestB.scale);
    for (const entry of manifestA.batches) {
      expect(readFileSync(join(dirA, entry.file), 'utf8')).toBe(readFileSync(join(dirB, entry.file), 'utf8'));
    }
    // 不同种子产出不同
    const manifestC = generateStressSet({ ...options, seed: 43, outDir: makeTempDir() });
    expect(manifestC.batches[0].sha256).not.toBe(manifestA.batches[0].sha256);
    // mulberry32 自身可复现
    const seqA = Array.from({ length: 5 }, mulberry32(7));
    const seqB = Array.from({ length: 5 }, mulberry32(7));
    expect(seqA).toEqual(seqB);
    expect(seqA.every((value) => value >= 0 && value < 1)).toBe(true);
  });
});

describe('gen-stress · 验收规模（20 批 × 800 行）', () => {
  it('默认参数产出 16000 条费用行 + 4000 条执行记录 + 2000 条住院事实', () => {
    // 只生成 2 批做结构性抽查（与默认参数同构），另跑全规模校验总账
    const smallDir = makeTempDir();
    const small = generateStressSet({ batches: 2, rowsPerBatch: 800, seed: 20261123, outDir: smallDir, now: FIXED_NOW });
    expect(small.scale.total_charge_rows).toBe(1600);
    expect(small.scale.total_executions).toBe(400);
    expect(small.scale.total_visits).toBe(200);
    const batch = JSON.parse(readFileSync(join(smallDir, 'batch_001.json'), 'utf8')) as StressBatchFile;
    expect(batch.charges).toHaveLength(800);
    expect(batch.executions).toHaveLength(200);
    expect(batch.visits).toHaveLength(100);
    // 字段结构完整
    for (const charge of batch.charges) {
      expect(charge.charge_line_id).toMatch(/^CL-\d{4}$/);
      expect(['手术类', '检查检验类', '药品医嘱类', '按日计费类']).toContain(charge.category);
      expect(charge.batch_no).toBe(batch.batch_no);
      expect(typeof charge.amount).toBe('number');
      expect(Number.isFinite(charge.amount)).toBe(true);
    }
    // 四类各自成规模
    for (const category of ['手术类', '检查检验类', '药品医嘱类', '按日计费类'] as const) {
      expect(small.categories[category]).toBeGreaterThan(200);
    }
    expect(Object.values(small.categories).reduce((sum, value) => sum + value, 0)).toBe(1600);
    // 执行记录覆盖六种类型
    const types = new Set(batch.executions.map((exec) => exec.exec_type));
    expect([...types].sort()).toEqual(['bed', 'exam', 'lab', 'nursing', 'order', 'surgery']);
  });

  it.skipIf(process.env.STRESS_FULL === '0')('全量 20 批生成满足 16000 / 4000 / 2000', () => {
    const dir = makeTempDir();
    const manifest = generateStressSet({ ...defaultStressOptions(process.cwd(), { outDir: dir }), now: FIXED_NOW });
    expect(manifest.scale).toMatchObject({ batches: 20, rows_per_batch: 800, total_charge_rows: 16000, total_executions: 4000, total_visits: 2000 });
    expect(manifest.batches).toHaveLength(20);
    expect(manifest.categories.手术类 + manifest.categories.检查检验类 + manifest.categories.药品医嘱类 + manifest.categories.按日计费类).toBe(16000);
    const text = formatStressSummary(manifest).join('\n');
    expect(text).toContain('16000 条费用行');
    expect(text).toContain('不参与通过判定');
  }, 60000);
});

describe('gen-stress · 确定性畸变与 manifest 一致', () => {
  it('8 类畸变计数均 > 0，且 manifest 顶层合计等于各批次之和、与批次文件实际内容吻合', () => {
    const dir = makeTempDir();
    const manifest = generateStressSet({ batches: 3, rowsPerBatch: 200, seed: 99, outDir: dir, now: FIXED_NOW });
    for (const key of DISTORTION_KEYS) {
      expect(manifest.distortions[key]).toBeGreaterThan(0);
      expect(Object.keys(manifest.distortion_semantics)).toContain(key);
    }
    for (const key of DISTORTION_KEYS) {
      const sum = manifest.batches.reduce((acc, batch) => acc + batch.distortions[key], 0);
      expect(manifest.distortions[key]).toBe(sum);
    }
    // 抽查批次文件实际内容：重复行确实与上一行主要字段一致；生僻字 / 超长 / 空值可数出来
    const batch = JSON.parse(readFileSync(join(dir, 'batch_001.json'), 'utf8')) as StressBatchFile;
    expect(batch.distortions).toEqual(manifest.batches[0].distortions);
    let duplicates = 0;
    let rare = 0;
    let overlong = 0;
    let empty = 0;
    let outOfStay = 0;
    const visits = new Map(batch.visits.map((visit) => [visit.visit_no, visit]));
    for (let i = 1; i < batch.charges.length; i += 1) {
      const prev: ChargeLine = batch.charges[i - 1];
      const cur: ChargeLine = batch.charges[i];
      if (cur.item_name === prev.item_name && cur.amount === prev.amount && cur.quantity === prev.quantity && cur.charge_date === prev.charge_date && cur.charge_line_id !== prev.charge_line_id) duplicates += 1;
    }
    for (const charge of batch.charges) {
      if (/[龘犇骉羴猋鱻麤龑]/.test(charge.item_name)) rare += 1;
      if (charge.item_name.length >= 100) overlong += 1;
      if (charge.unit === '' && charge.dept_name === '') empty += 1;
      const visit = visits.get(charge.visit_no)!;
      if (charge.charge_date > visit.discharge_date) outOfStay += 1;
    }
    expect(duplicates).toBe(batch.distortions.duplicate_row);
    expect(rare).toBe(batch.distortions.gb18030_rare_char);
    expect(overlong).toBe(batch.distortions.overlong_field);
    expect(empty).toBe(batch.distortions.empty_value);
    expect(outOfStay).toBeGreaterThanOrEqual(batch.distortions.date_out_of_stay);
    // 读回 manifest 同一份
    expect(readStressManifest(dir)?.seed).toBe(99);
    expect(readStressManifest(makeTempDir())).toBeNull();
    // 畸变语义说明齐全
    expect(Object.values(manifest.distortion_semantics).every((text) => text.length > 8)).toBe(true);
  });
});
