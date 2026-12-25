/**
 * 一条命令验收脚本（任务 52）：在临时工作目录里从干净状态走完
 * 放样例 → 装配 → 确认 → 写回（协议替身）→ 导出举证表，并核对落盘产物。
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { formatVerifyResult, runVerify } from '../scripts/verify';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'verify-run-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('verify · 一条命令全链路', () => {
  it('临时目录从干净状态跑通：8 行事实单 → 5 条写回 → 3 个导出件落盘', async () => {
    const cwd = makeTempDir();
    const result = await runVerify({ cwd, sampleRoot: process.cwd() });
    expect(result.ok).toBe(true);
    expect(result.counts).toMatchObject({ total: 8, written_back: 5, rejected: 3, failed_rows: 2, receipts: 5 });
    expect(result.counts.total_amount).toBe('12404.50');
    expect(result.receipts).toHaveLength(5);
    expect(result.receipts.every((no) => no.startsWith('WB-settlement_batch_001-CL-'))).toBe(true);
    expect(existsSync(result.files.charge_facts)).toBe(true);
    expect(existsSync(result.files.rejected_rows)).toBe(true);
    expect(existsSync(result.files.evidence)).toBe(true);
    const factsCsv = readFileSync(result.files.charge_facts, 'utf8');
    expect(factsCsv.split('\n')[0]).toContain('charge_line_id,batch_no');
    expect(factsCsv).toContain('已写回');
    expect(factsCsv).toContain('腹腔镜胆囊切除术');
    expect(factsCsv).toContain('settlement_batch_001.xlsx#医疗费用明细#4');
    const rejected = readFileSync(result.files.rejected_rows, 'utf8').trim().split('\n');
    expect(rejected).toHaveLength(3);
    const text = formatVerifyResult(result).join('\n');
    expect(text).toContain('结论：通过');
    expect(text).toContain('本地协议替身');
  });

  it('重复执行（keepData）不重复写回、回执号不变；写回失败时如实报未通过', async () => {
    const cwd = makeTempDir();
    const first = await runVerify({ cwd, sampleRoot: process.cwd() });
    const second = await runVerify({ cwd, sampleRoot: process.cwd(), keepData: true });
    expect(second.counts.written_back).toBe(5);
    expect(second.receipts).toEqual(first.receipts);
    // 写回端点返回 401：不应静默成功
    const failing = (async () => new Response('unauthorized', { status: 401 })) as typeof fetch;
    const third = await runVerify({ cwd: makeTempDir(), sampleRoot: process.cwd(), fetchImpl: failing });
    expect(third.counts.written_back).toBe(0);
    expect(third.ok).toBe(false);
    expect(formatVerifyResult(third).join('\n')).toContain('未通过');
  });
});
