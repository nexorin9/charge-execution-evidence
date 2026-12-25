/**
 * 金标准夹具统计（任务 5）：`npm run gold -- --stats`
 * 输出正 / 负样本数、类别分布、拒判原因分布与一致性检查（正负各 50%、总数 60）。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ChargeLine, ExecutionRecord, VisitFact } from '../src/core/types';

export interface GoldCase {
  id: string;
  note: string;
  charge: ChargeLine;
  executions: ExecutionRecord[];
  visits: VisitFact[];
  expected: { bind_state: string; execution_uid?: string; reject_reason?: string };
}

export function loadGoldCases(path = resolve(process.cwd(), 'tests', 'gold', 'cases.jsonl')): GoldCase[] {
  return readFileSync(path, 'utf-8')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as GoldCase);
}

export interface GoldStats {
  total: number;
  positive: number;
  negative: number;
  positivePct: number;
  negativePct: number;
  byCategory: Record<string, { positive: number; negative: number }>;
  byRejectReason: Record<string, number>;
  balanced: boolean;
  lines: string[];
}

export function goldStats(cases: GoldCase[]): GoldStats {
  const byCategory: Record<string, { positive: number; negative: number }> = {};
  const byRejectReason: Record<string, number> = {};
  let positive = 0;
  let negative = 0;
  for (const item of cases) {
    const isPositive = item.expected.bind_state !== '已拒判';
    if (isPositive) positive += 1;
    else negative += 1;
    const category = item.charge.category;
    byCategory[category] = byCategory[category] ?? { positive: 0, negative: 0 };
    if (isPositive) byCategory[category].positive += 1;
    else byCategory[category].negative += 1;
    if (item.expected.reject_reason) {
      byRejectReason[item.expected.reject_reason] = (byRejectReason[item.expected.reject_reason] ?? 0) + 1;
    }
  }
  const total = cases.length;
  const positivePct = total > 0 ? Math.round((positive / total) * 100) : 0;
  const negativePct = total > 0 ? Math.round((negative / total) * 100) : 0;
  const balanced = positive === negative && total === 60;
  const lines = [
    '金标准夹具统计（tests/gold/cases.jsonl）',
    `总例数 ${total} · 正样本 ${positive}（${positivePct}%）· 负样本 ${negative}（${negativePct}%）· 正负平衡：${balanced ? '是' : '否'}`,
    `类别分布：${Object.entries(byCategory).map(([k, v]) => `${k} 正${v.positive}/负${v.negative}`).join('；')}`,
    `拒判原因分布：${Object.entries(byRejectReason).map(([k, v]) => `${k} ${v}`).join('；')}`,
  ];
  return { total, positive, negative, positivePct, negativePct, byCategory, byRejectReason, balanced, lines };
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const stats = goldStats(loadGoldCases());
  for (const line of stats.lines) process.stdout.write(`${line}\n`);
  process.exitCode = stats.balanced ? 0 : 1;
}
