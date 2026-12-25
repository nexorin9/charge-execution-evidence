/**
 * 真实规模基准（任务 31）：`npm run benchmark`
 * 800 行批次（40 条执行 × 800 条费用行，含四类 handler 与拒判路径）逐行耗时、内存占用与吞吐；
 * 落盘 reports/benchmark.json 与 reports/benchmark.md；并给出 800 行批次实测数据。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleChargeFacts } from '../src/core/assembler';
import type { ChargeLine, ExecutionRecord, VisitFact } from '../src/core/types';

export interface BenchmarkResult {
  rows: number;
  executions: number;
  rounds: number;
  first_round_ms: number;
  best_ms: number;
  median_ms: number;
  worst_ms: number;
  ms_per_row: number;
  rows_per_second: number;
  heap_delta_mb: number;
  rss_mb: number;
  states: Record<string, number>;
  mode: 'deterministic';
  markdown: string;
}

export function buildBenchmarkBatch(rows = 800): { charges: ChargeLine[]; executions: ExecutionRecord[]; visits: VisitFact[] } {
  const visit: VisitFact = {
    visit_no: 'V-BENCH',
    admit_date: '2024-11-01',
    discharge_date: '2024-11-12',
    actual_inpatient_days: 11,
    dept_code: '0301',
    source_row_ref: 'bench.xlsx#住院登记#2',
  };
  const executions: ExecutionRecord[] = Array.from({ length: 40 }, (_, index) => {
    const mod = index % 4;
    const execType = (['surgery', 'lab', 'order', 'bed'] as const)[mod];
    const execName = (['腹腔镜胆囊切除术', '血常规', '吡嗪酰胺片', '床位费'] as const)[mod];
    return {
      execution_uid: `EX-${String(index).padStart(3, '0')}`,
      visit_no: 'V-BENCH',
      exec_type: execType,
      exec_name: execName,
      exec_code: `C${String(index).padStart(3, '0')}`,
      exec_date: `2024-11-${String(2 + (index % 10)).padStart(2, '0')}`,
      anesthesia_start: mod === 0 ? '2024-11-05 09:00' : '',
      anesthesia_end: mod === 0 ? '2024-11-05 10:00' : '',
      dept_code: '0301',
      operator_name: mod === 0 ? '术者甲' : '',
      operator_code: '',
      anesthesiologist_name: '',
      nurse_name: mod === 2 ? '护士丁' : '',
      report_ref: mod === 1 ? `检验报告:LAB-${index}` : '',
      source_row_ref: `bench.xlsx#执行记录#${index + 2}`,
    };
  });
  const charges: ChargeLine[] = Array.from({ length: rows }, (_, index) => {
    const mod = index % 5;
    const category = mod === 4 ? '按日计费类' : (['手术类', '检查检验类', '药品医嘱类', '检查检验类'] as const)[mod];
    const baseItem = mod === 0 ? { code: 'C000', name: '腹腔镜胆囊切除术' } : mod === 1 ? { code: 'C001', name: '血常规' } : mod === 2 ? { code: 'C002', name: '吡嗪酰胺片' } : mod === 3 ? { code: 'C001', name: '血常规' } : { code: '310102001', name: '床位费' };
    return {
      charge_line_id: `CL-${String(index + 1).padStart(4, '0')}`,
      batch_no: 'BENCH',
      visit_no: 'V-BENCH',
      settlement_uid: 'LS-BENCH',
      kc22_uid: 'KC22-BENCH',
      item_code: baseItem.code,
      item_name: baseItem.name,
      amount: 10 + (index % 50),
      quantity: mod === 4 ? (index % 13) : 1,
      unit: mod === 4 ? '天' : '次',
      charge_date: '2024-11-05',
      dept_code: '0301',
      dept_name: '普外科',
      category,
      is_daily_billed: mod === 4,
      source_row_ref: `bench.xlsx#医疗费用明细#${index + 4}`,
    };
  });
  return { charges, executions, visits: [visit] };
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
};

export function runBenchmark(rows = 800, rounds = 5): BenchmarkResult {
  const batch = buildBenchmarkBatch(rows);
  // 预热一轮（JIT / 模块初始化），不计入统计
  const warm = assembleChargeFacts(batch);
  const heapStart = process.memoryUsage().heapUsed;
  const durations: number[] = [];
  let last = warm;
  for (let round = 0; round < rounds; round += 1) {
    const start = performance.now();
    last = assembleChargeFacts(batch);
    durations.push(performance.now() - start);
  }
  const heapDelta = (process.memoryUsage().heapUsed - heapStart) / 1024 / 1024;
  const states: Record<string, number> = {};
  for (const fact of last) states[fact.bind_state] = (states[fact.bind_state] ?? 0) + 1;
  const best = Math.min(...durations);
  const medianMs = median(durations);
  const msPerRow = medianMs / rows;
  const markdown = [
    '# 真实规模基准（800 行批次）',
    '',
    `- 批次规模：${rows} 条费用行 · ${batch.executions.length} 条执行记录 · 1 条住院登记 · 四类 handler + 按日计费路径`,
    `- 轮次：预热 1 轮 + 计时 ${rounds} 轮（确定性路径，无模型 / 无数据库）`,
    `- 单轮耗时：最好 **${best.toFixed(1)} ms** / 中位 **${medianMs.toFixed(1)} ms** / 最差 **${Math.max(...durations).toFixed(1)} ms**`,
    `- 逐行耗时：**${msPerRow.toFixed(3)} ms/行** · 吞吐 **${Math.round(rows / (medianMs / 1000))} 行/秒**`,
    `- 堆占用变化：${heapDelta >= 0 ? '+' : ''}${heapDelta.toFixed(2)} MB（Node ${process.version} / ${process.platform}-${process.arch}）`,
    `- 状态分布：${JSON.stringify(states)}`,
    '',
    `> 判据：800 行批次单轮在 1 秒内完成、逐行耗时低于 1 ms；实测中位 ${medianMs.toFixed(1)} ms（${msPerRow.toFixed(3)} ms/行）。`,
    '',
  ].join('\n');
  return {
    rows,
    executions: batch.executions.length,
    rounds,
    first_round_ms: Math.round(durations[0] * 100) / 100,
    best_ms: Math.round(best * 100) / 100,
    median_ms: Math.round(medianMs * 100) / 100,
    worst_ms: Math.round(Math.max(...durations) * 100) / 100,
    ms_per_row: Math.round(msPerRow * 1000) / 1000,
    rows_per_second: Math.round(rows / (medianMs / 1000)),
    heap_delta_mb: Math.round(heapDelta * 100) / 100,
    rss_mb: Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10,
    states,
    mode: 'deterministic',
    markdown,
  };
}

export function writeBenchmarkReports(result: BenchmarkResult, outDir = resolve(process.cwd(), 'reports')): { json: string; markdown: string } {
  mkdirSync(outDir, { recursive: true });
  const jsonPath = resolve(outDir, 'benchmark.json');
  const mdPath = resolve(outDir, 'benchmark.md');
  const { markdown, ...data } = result;
  writeFileSync(jsonPath, `${JSON.stringify({ generated_at: new Date().toISOString(), ...data }, null, 2)}\n`, 'utf-8');
  writeFileSync(mdPath, markdown, 'utf-8');
  return { json: jsonPath, markdown: mdPath };
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const result = runBenchmark(800, 5);
  const files = writeBenchmarkReports(result);
  process.stdout.write(`${result.markdown}\n已写入 ${files.json} 与 ${files.markdown}\n`);
  process.exitCode = result.median_ms < 1000 ? 0 : 1;
}
