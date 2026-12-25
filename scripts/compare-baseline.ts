/**
 * 基准对拍（任务 30）：`npm run compare:baseline`
 * 弱键拼接基线（同住院号 + 同科室取第一条执行，不看日期 / 语义 / 置信度 / 同分）
 * vs 本产品确定性 resolver，在 60 例金标准上逐例对拍，产出 reports/baseline-compare.json 与 .md。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveCharge } from '../src/core/resolver';
import type { ChargeFact, ChargeLine, ExecutionRecord, VisitFact } from '../src/core/types';
import { loadGoldCases, type GoldCase } from './gold-stats';

/** 弱键拼接基线：只按「同住院号 + 同科室」拼接，取第一条；不管日期越界 / 语义 / 置信度 / 同分 */
export function weakKeyBaseline(charge: ChargeLine, executions: ExecutionRecord[], visits: VisitFact[]): { bound: boolean; execution_uid: string | null; label: string } {
  const visit = visits.find((v) => v.visit_no === charge.visit_no);
  if (!visit) return { bound: false, execution_uid: null, label: '无住院登记→拒判' };
  const candidates = executions
    .filter((exec) => exec.visit_no === charge.visit_no && exec.dept_code === charge.dept_code)
    .sort((a, b) => a.execution_uid.localeCompare(b.execution_uid));
  if (candidates.length === 0) return { bound: false, execution_uid: null, label: '同科室无执行→拒判' };
  return { bound: true, execution_uid: candidates[0].execution_uid, label: `弱键取第一条 ${candidates[0].execution_uid}` };
}

export interface BaselineDiffRow {
  id: string;
  note: string;
  expected: string;
  baseline: string;
  product: string;
  baseline_correct: boolean;
  product_correct: boolean;
  changed: boolean;
}

export interface CompareResult {
  total: number;
  baseline: { precision: number; recall: number; exact_accuracy: number; tp: number; fp: number; fn: number; tn: number };
  product: { precision: number; recall: number; exact_accuracy: number; tp: number; fp: number; fn: number; tn: number };
  diffs: BaselineDiffRow[];
  markdown: string;
}

const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const ratio = (a: number, b: number): number => (b === 0 ? 0 : r4(a / b));

function productFact(item: GoldCase): ChargeFact {
  return resolveCharge(item.charge, item.executions, item.visits.find((v) => v.visit_no === item.charge.visit_no));
}

export function compareWithBaseline(cases: GoldCase[]): CompareResult {
  let bTp = 0, bFp = 0, bFn = 0, bTn = 0, bExact = 0;
  let pTp = 0, pFp = 0, pFn = 0, pTn = 0, pExact = 0;
  const diffs: BaselineDiffRow[] = [];

  for (const item of cases) {
    const expectedPositive = item.expected.bind_state !== '已拒判';
    const expectedLabel = expectedPositive ? `已装配 → ${item.expected.execution_uid}` : `已拒判（${item.expected.reject_reason}）`;
    const baseline = weakKeyBaseline(item.charge, item.executions, item.visits);
    const fact = productFact(item);
    const productPositive = fact.bind_state !== '已拒判';
    const productLabel = productPositive ? `${fact.bind_state} → ${fact.execution_uid}` : `已拒判（${fact.reject_reason}）`;

    if (expectedPositive && baseline.bound) bTp += 1;
    if (expectedPositive && !baseline.bound) bFn += 1;
    if (!expectedPositive && baseline.bound) bFp += 1;
    if (!expectedPositive && !baseline.bound) bTn += 1;

    if (expectedPositive && productPositive) pTp += 1;
    if (expectedPositive && !productPositive) pFn += 1;
    if (!expectedPositive && productPositive) pFp += 1;
    if (!expectedPositive && !productPositive) pTn += 1;

    const baselineCorrect = expectedPositive
      ? baseline.bound && baseline.execution_uid === item.expected.execution_uid
      : !baseline.bound;
    const productCorrect = expectedPositive
      ? productPositive && fact.execution_uid === item.expected.execution_uid
      : !productPositive && fact.reject_reason === item.expected.reject_reason;
    if (baselineCorrect) bExact += 1;
    if (productCorrect) pExact += 1;

    const baselineLabel = baseline.bound ? `已绑定 → ${baseline.execution_uid}` : `拒判（${baseline.label}）`;
    if (baselineLabel !== productLabel || baselineCorrect !== productCorrect) {
      diffs.push({
        id: item.id,
        note: item.note,
        expected: expectedLabel,
        baseline: baseline.bound ? `已绑定 → ${baseline.execution_uid}` : `拒判（${baseline.label}）`,
        product: productLabel,
        baseline_correct: baselineCorrect,
        product_correct: productCorrect,
        changed: baseline.bound !== productPositive,
      });
    }
  }

  const total = cases.length;
  const baseline = { precision: ratio(bTp, bTp + bFp), recall: ratio(bTp, bTp + bFn), exact_accuracy: ratio(bExact, total), tp: bTp, fp: bFp, fn: bFn, tn: bTn };
  const product = { precision: ratio(pTp, pTp + pFp), recall: ratio(pTp, pTp + pFn), exact_accuracy: ratio(pExact, total), tp: pTp, fp: pFp, fn: pFn, tn: pTn };

  const markdown = [
    '# 基准对拍：弱键拼接基线 vs 本产品（确定性 resolver）',
    '',
    `- 金标准：tests/gold/cases.jsonl（${total} 例）`,
    '- 弱键拼接基线：只按「同住院号 + 同科室」拼接取第一条执行，不看住院期间 / 语义 / 置信度 / 同分（真实世界常见的粗放拼接做法）',
    '- 本产品：R1 住院期间硬闸门 + R2 执行科室硬闸门 + 语义×时间邻近度打分 + <0.75 拒判 + 同分一律拒判 + 按日计费独立聚合',
    '',
    '| 指标 | 弱键拼接基线 | 本产品 | 差异 |',
    '|------|--------------|--------|------|',
    `| Precision | ${baseline.precision.toFixed(4)} | **${product.precision.toFixed(4)}** | +${(product.precision - baseline.precision).toFixed(4)} |`,
    `| Recall | ${baseline.recall.toFixed(4)} | **${product.recall.toFixed(4)}** | ${(product.recall - baseline.recall >= 0 ? '+' : '') + (product.recall - baseline.recall).toFixed(4)} |`,
    `| 逐例精确匹配率（含拒判原因码） | ${(baseline.exact_accuracy * 100).toFixed(1)}% | **${(product.exact_accuracy * 100).toFixed(1)}%** | +${((product.exact_accuracy - baseline.exact_accuracy) * 100).toFixed(1)} pp |`,
    `| 混淆矩阵 (TP / FP / FN / TN) | ${bTp} / ${bFp} / ${bFn} / ${bTn} | ${pTp} / ${pFp} / ${pFn} / ${pTn} | — |`,
    '',
    `## 差异清单（基线与本产品结论不同或有对错差异：${diffs.length} 条）`,
    '',
    '| 编号 | 金标准 | 弱键基线 | 本产品 | 基线对错 | 产品对错 | 说明 |',
    '|------|--------|----------|--------|----------|----------|------|',
    ...(diffs.length === 0
      ? ['| — | — | — | — | — | — | 无差异 |']
      : diffs.map((d) => `| ${d.id} | ${d.expected} | ${d.baseline} | ${d.product} | ${d.baseline_correct ? '对' : '错'} | ${d.product_correct ? '对' : '错'} | ${d.note} |`)),
    '',
  ].join('\n');

  return { total, baseline, product, diffs, markdown };
}

export function writeBaselineReports(result: CompareResult, outDir = resolve(process.cwd(), 'reports')): { json: string; markdown: string } {
  mkdirSync(outDir, { recursive: true });
  const jsonPath = resolve(outDir, 'baseline-compare.json');
  const mdPath = resolve(outDir, 'baseline-compare.md');
  const { markdown, ...data } = result;
  writeFileSync(jsonPath, `${JSON.stringify({ generated_at: new Date().toISOString(), ...data }, null, 2)}\n`, 'utf-8');
  writeFileSync(mdPath, markdown, 'utf-8');
  return { json: jsonPath, markdown: mdPath };
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const result = compareWithBaseline(loadGoldCases());
  const files = writeBaselineReports(result);
  process.stdout.write(`${result.markdown}\n已写入 ${files.json} 与 ${files.markdown}\n`);
  process.exitCode = result.product.exact_accuracy >= result.baseline.exact_accuracy ? 0 : 1;
}
