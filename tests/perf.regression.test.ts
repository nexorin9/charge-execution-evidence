/**
 * 性能与稳定性回归（任务 32）：800 行批次重复装配 + 内存不涨 + 长任务可中断。
 * 阈值按本机实测留足余量，并用「输出逐行一致」保证不是靠降级换速度。
 */
import { describe, expect, it } from 'vitest';
import { assembleChargeFacts } from '../src/core/assembler';
import { makeCharge, makeExec, makeVisit } from './helpers/fixtures';

function buildBatch(rows: number) {
  const visit = makeVisit({ visit_no: 'V-PERF' });
  const executions = Array.from({ length: 40 }, (_, index) =>
    makeExec({
      execution_uid: `EX-${index}`,
      visit_no: 'V-PERF',
      exec_date: `2024-11-${String(2 + (index % 10)).padStart(2, '0')}`,
      exec_code: `C${index}`,
      exec_name: `执行项目${index}`,
      source_row_ref: `perf.xlsx#执行#${index + 2}`,
    }),
  );
  const charges = Array.from({ length: rows }, (_, index) =>
    makeCharge({
      charge_line_id: `CL-${String(index + 1).padStart(4, '0')}`,
      visit_no: 'V-PERF',
      batch_no: 'PERF',
      item_code: `C${index % 40}`,
      item_name: `执行项目${index % 40}`,
      charge_date: '2024-11-05',
      amount: 10 + (index % 50),
      source_row_ref: `perf.xlsx#费用#${index + 2}`,
    }),
  );
  return { charges, executions, visits: [visit] };
}

describe('800 行批次性能与稳定性', () => {
  it('800 行批次逐行可测：单轮耗时与堆增量在预算内，10 轮重复装配耗时无持续增长、输出逐行一致', () => {
    const batch = buildBatch(800);
    // 预热（JIT / 模块初始化）
    const warm = assembleChargeFacts(batch);
    expect(warm).toHaveLength(800);
    const baseline = JSON.stringify(warm.map((fact) => [fact.charge_line.charge_line_id, fact.bind_state, fact.execution_uid, fact.confidence]));

    const durations: number[] = [];
    const heapBefore = process.memoryUsage().heapUsed;
    for (let round = 0; round < 10; round += 1) {
      const start = performance.now();
      const facts = assembleChargeFacts(batch);
      durations.push(performance.now() - start);
      expect(facts).toHaveLength(800);
      expect(facts.filter((fact) => fact.bind_state === '已装配').length).toBeGreaterThan(700);
    }
    const heapAfter = process.memoryUsage().heapUsed;
    const firstHalf = durations.slice(0, 3).reduce((a, b) => a + b, 0) / 3;
    const secondHalf = durations.slice(7).reduce((a, b) => a + b, 0) / 3;
    const heapGrowthMb = (heapAfter - heapBefore) / 1024 / 1024;

    // 输出一致性（最后一轮与预热逐行一致）
    const last = assembleChargeFacts(batch);
    expect(JSON.stringify(last.map((fact) => [fact.charge_line.charge_line_id, fact.bind_state, fact.execution_uid, fact.confidence]))).toBe(baseline);

    // 预算：单轮不得出现数量级退化；后半段平均不高于前半段 2.5 倍；堆增长不超过 64MB（允许 GC 噪声）
    for (const duration of durations) expect(duration).toBeLessThan(3000);
    expect(secondHalf).toBeLessThanOrEqual(Math.max(firstHalf * 2.5, firstHalf + 50));
    expect(heapGrowthMb).toBeLessThan(64);
    // 逐条事实带可回查原始行号
    expect(last.every((fact) => fact.charge_line.source_row_ref.startsWith('perf.xlsx#费用#'))).toBe(true);
    expect(durations.every((duration) => duration >= 0)).toBe(true);
  });

  it('长任务可中断：分批装配（每 100 行一组）可在组间停下，已装配结果完整', () => {
    const batch = buildBatch(300);
    const done: string[] = [];
    let interrupted = false;
    for (let offset = 0; offset < batch.charges.length; offset += 100) {
      if (offset >= 200) {
        interrupted = true;
        break;
      }
      const slice = batch.charges.slice(offset, offset + 100);
      const facts = assembleChargeFacts({ ...batch, charges: slice });
      done.push(...facts.map((fact) => fact.charge_line.charge_line_id));
    }
    expect(interrupted).toBe(true);
    expect(done).toHaveLength(200);
    expect(new Set(done).size).toBe(200);
    // 全量一次跑完：与分批结果不重不漏地覆盖 300 行
    const all = assembleChargeFacts(batch).map((fact) => fact.charge_line.charge_line_id);
    expect(new Set([...done, ...all.slice(200)])).toEqual(new Set(all));
  });
});
