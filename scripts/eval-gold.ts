/**
 * 金标准评估（任务 6）：`npm run eval:gold`
 * 在 60 例人工标注金标准上跑确定性 resolver，输出混淆矩阵与 precision / recall / F1 / accuracy，
 * 落盘 reports/gold-matrix.json 与 reports/gold-matrix.md；存在误判时退出码 1。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveCharge } from '../src/core/resolver';
import { loadGoldCases, type GoldCase } from './gold-stats';

export interface GoldMismatch {
  id: string;
  note: string;
  expected: string;
  actual: string;
  detail: string;
}

export interface GoldEvaluation {
  total: number;
  positive: number;
  negative: number;
  confusion: { tp: number; fn: number; fp: number; tn: number };
  precision: number;
  recall: number;
  f1: number;
  accuracy: number;
  exact_match: number;
  exact_accuracy: number;
  mismatches: GoldMismatch[];
  byRejectReason: Record<string, { expected: number; correct: number }>;
  matrix_markdown: string;
}

const ratio = (numerator: number, denominator: number): number => (denominator === 0 ? 0 : Math.round((numerator / denominator) * 10000) / 10000);

export function evaluateGoldCases(cases: GoldCase[]): GoldEvaluation {
  let tp = 0;
  let fn = 0;
  let fp = 0;
  let tn = 0;
  let exact = 0;
  let positive = 0;
  let negative = 0;
  const mismatches: GoldMismatch[] = [];
  const byRejectReason: Record<string, { expected: number; correct: number }> = {};

  for (const item of cases) {
    const visit = item.visits.find((v) => v.visit_no === item.charge.visit_no);
    const fact = resolveCharge(item.charge, item.executions, visit);
    const expectedPositive = item.expected.bind_state !== '已拒判';
    const predictedPositive = fact.bind_state !== '已拒判';
    if (expectedPositive) positive += 1;
    else negative += 1;
    if (expectedPositive && predictedPositive) tp += 1;
    if (expectedPositive && !predictedPositive) fn += 1;
    if (!expectedPositive && predictedPositive) fp += 1;
    if (!expectedPositive && !predictedPositive) tn += 1;

    let ok = false;
    if (expectedPositive) {
      ok = predictedPositive && fact.execution_uid === item.expected.execution_uid;
    } else {
      const bucket = (byRejectReason[item.expected.reject_reason ?? 'UNKNOWN'] = byRejectReason[item.expected.reject_reason ?? 'UNKNOWN'] ?? { expected: 0, correct: 0 });
      bucket.expected += 1;
      ok = !predictedPositive && fact.reject_reason === item.expected.reject_reason;
      if (ok) bucket.correct += 1;
    }
    if (ok) exact += 1;
    else {
      mismatches.push({
        id: item.id,
        note: item.note,
        expected: expectedPositive ? `已装配 → ${item.expected.execution_uid}` : `已拒判（${item.expected.reject_reason}）`,
        actual: fact.bind_state === '已拒判' ? `已拒判（${fact.reject_reason}）` : `${fact.bind_state} → ${fact.execution_uid}`,
        detail: fact.missing_records.join('；'),
      });
    }
  }

  const precision = ratio(tp, tp + fp);
  const recall = ratio(tp, tp + fn);
  const f1 = precision + recall === 0 ? 0 : Math.round(((2 * precision * recall) / (precision + recall)) * 10000) / 10000;
  const total = cases.length;
  const accuracy = ratio(tp + tn, total);
  const exactAccuracy = ratio(exact, total);
  const matrixMarkdown = [
    '# 金标准混淆矩阵（确定性 resolver）',
    '',
    `- 金标准：tests/gold/cases.jsonl（60 例，正 ${positive} / 负 ${negative}）`,
    `- 指标：precision **${precision.toFixed(4)}** · recall **${recall.toFixed(4)}** · F1 **${f1.toFixed(4)}** · accuracy **${accuracy.toFixed(4)}** · 逐例精确匹配 **${exact}/${total}（${(exactAccuracy * 100).toFixed(1)}%）**`,
    '',
    '| | 预测：已绑定 | 预测：拒判 |',
    '|---|---|---|',
    `| 金标准：应绑定（正） | TP = ${tp} | FN = ${fn} |`,
    `| 金标准：应拒判（负） | FP = ${fp} | TN = ${tn} |`,
    '',
    '## 拒判原因分桶命中',
    '',
    '| 拒判原因 | 金标准条数 | 命中 |',
    '|----------|-----------|------|',
    ...Object.entries(byRejectReason).map(([code, stat]) => `| ${code} | ${stat.expected} | ${stat.correct} |`),
    '',
    mismatches.length === 0
      ? '## 误判清单\n\n无：60 例逐例与金标准一致（拒判原因码也一致）。'
      : `## 误判清单\n\n| 编号 | 金标准 | 实际 | 说明 |\n|------|--------|------|------|\n${mismatches.map((m) => `| ${m.id} | ${m.expected} | ${m.actual} | ${m.note} |`).join('\n')}`,
    '',
  ].join('\n');

  return {
    total,
    positive,
    negative,
    confusion: { tp, fn, fp, tn },
    precision,
    recall,
    f1,
    accuracy,
    exact_match: exact,
    exact_accuracy: exactAccuracy,
    mismatches,
    byRejectReason,
    matrix_markdown: matrixMarkdown,
  };
}

export function writeGoldReports(evaluation: GoldEvaluation, outDir = resolve(process.cwd(), 'reports')): { json: string; markdown: string } {
  mkdirSync(outDir, { recursive: true });
  const jsonPath = resolve(outDir, 'gold-matrix.json');
  const mdPath = resolve(outDir, 'gold-matrix.md');
  const { matrix_markdown, ...data } = evaluation;
  writeFileSync(jsonPath, `${JSON.stringify({ generated_at: new Date().toISOString(), ...data }, null, 2)}\n`, 'utf-8');
  writeFileSync(mdPath, matrix_markdown, 'utf-8');
  return { json: jsonPath, markdown: mdPath };
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const evaluation = evaluateGoldCases(loadGoldCases());
  const files = writeGoldReports(evaluation);
  process.stdout.write(`${evaluation.matrix_markdown}\n`);
  process.stdout.write(`已写入 ${files.json} 与 ${files.markdown}\n`);
  process.exitCode = evaluation.mismatches.length === 0 ? 0 : 1;
}
