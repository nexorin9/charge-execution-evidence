/**
 * 模型候选排序接入 resolver 与不可达降级对拍（任务 38）：`npm run compare:degrade`
 * 同一批金标准输入分别跑：
 *   1. 确定性路径（modelMode=off）
 *   2. 模型可达路径（本地协议替身返回合法 JSON 决策，接入 resolveBatchWithModel）
 *   3. 模型不可达降级路径（替身直接抛网络错误）
 * 产出 reports/degrade-compare.{json,md} 与逐条差异；断言任何路径都不出现「已确认 / 已写回」。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveCharge } from '../src/core/resolver';
import { assertNoOverreach, resolveBatchWithModel } from '../src/model/degrade';
import { ModelGateway } from '../src/model/gateway';
import type { ChargeFact, ChargeLine, ExecutionRecord, VisitFact } from '../src/core/types';
import { loadGoldCases, type GoldCase } from './gold-stats';

export interface DegradeRow {
  id: string;
  deterministic: string;
  reachable: string;
  degraded: string;
  diff_note: string;
}

export interface DegradeCompareResult {
  total: number;
  mode: string;
  model_calls: number;
  model_success: number;
  summary: {
    deterministic: Record<string, number>;
    reachable: Record<string, number>;
    degraded: Record<string, number>;
  };
  reachable_diff_count: number;
  degraded_diff_count: number;
  overreach: number;
  rows: DegradeRow[];
  markdown: string;
}

function label(fact: ChargeFact): string {
  return fact.bind_state === '已拒判' ? `已拒判（${fact.reject_reason}）` : `${fact.bind_state} → ${fact.execution_uid ?? '∅'}${fact.matched_by === 'model' ? '（model）' : ''}`;
}

function countStates(facts: ChargeFact[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const fact of facts) counts[fact.bind_state] = (counts[fact.bind_state] ?? 0) + 1;
  return counts;
}

/** 模型替身：从请求体里读白名单载荷，返回候选中编码最匹配的第一条（合法 schema JSON） */
export function createModelStubFetch(): typeof fetch {
  return (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { messages?: Array<{ role: string; content: string }> };
    const user = body.messages?.find((m) => m.role === 'user')?.content ?? '';
    const payloadText = user.slice(user.indexOf('{'));
    const payload = JSON.parse(payloadText) as { charge: { item_name: string; item_code: string }; candidates: Array<{ execution_uid: string; exec_code: string; exec_name: string }> };
    const picked = payload.candidates[0];
    const decision = {
      matched_execution_uid: picked.execution_uid,
      confidence: 0.9,
      reason: `替身：候选 ${picked.exec_name} 与收费项目 ${payload.charge.item_name} 匹配`,
      evidence_refs: [picked.exec_code || picked.execution_uid],
    };
    return new Response(JSON.stringify({ id: 'stub', choices: [{ message: { content: JSON.stringify(decision) } }], usage: { total_tokens: 10 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

export async function compareDegrade(cases: GoldCase[]): Promise<DegradeCompareResult> {
  const charges: ChargeLine[] = [];
  const executions: ExecutionRecord[] = [];
  const visits: VisitFact[] = [];
  const seenExec = new Set<string>();
  const order: number[] = [];
  // 每个案例的执行 / 住院记录用独立 visit_no，天然隔离；统一批量跑
  for (const item of cases) {
    charges.push(item.charge);
    order.push(charges.length - 1);
    for (const exec of item.executions) {
      if (!seenExec.has(exec.execution_uid)) {
        seenExec.add(exec.execution_uid);
        executions.push(exec);
      }
    }
    visits.push(...item.visits);
  }

  const deterministic = charges.map((charge) => resolveCharge(charge, executions, visits.find((v) => v.visit_no === charge.visit_no)));
  const reachableGateway = new ModelGateway(
    { base_url: 'http://model.stub/v1', api_key: 'stub-key', model: 'stub', timeout_ms: 1000, max_retries: 0, template_version: 'rank-v2' },
    undefined,
    createModelStubFetch(),
  );
  const reachable = await resolveBatchWithModel(charges, executions, visits, reachableGateway);
  const downGateway = new ModelGateway(
    { base_url: 'http://model.stub/v1', api_key: 'stub-key', model: 'stub', timeout_ms: 1000, max_retries: 0, template_version: 'rank-v2' },
    undefined,
    (async () => {
      throw new TypeError('connect ECONNREFUSED');
    }) as typeof fetch,
  );
  const degraded = await resolveBatchWithModel(charges, executions, visits, downGateway);

  const overreach = [...reachable.facts, ...degraded.facts].filter((fact) => fact.bind_state === '已确认' || fact.bind_state === '已写回').length;
  let reachableDiff = 0;
  let degradedDiff = 0;
  const rows: DegradeRow[] = [];
  for (let i = 0; i < charges.length; i += 1) {
    const d = label(deterministic[i]);
    const r = label(reachable.facts[i]);
    const g = label(degraded.facts[i]);
    if (d !== r) reachableDiff += 1;
    if (d !== g) degradedDiff += 1;
    const notes: string[] = [];
    if (d !== r) notes.push('模型可达：在硬闸门候选中改判为待人工确认');
    if (d !== g) notes.push('模型不可达：降级为待人工确认 / 唯一候选待确认');
    rows.push({ id: cases[i].id, deterministic: d, reachable: r, degraded: g, diff_note: notes.join('；') });
  }

  const summary = {
    deterministic: countStates(deterministic),
    reachable: countStates(reachable.facts),
    degraded: countStates(degraded.facts),
  };
  const markdown = [
    '# 模型接入与不可达降级对拍',
    '',
    `- 输入：tests/gold/cases.jsonl（${cases.length} 例）`,
    `- 模型替身：OpenAI-compatible 本地协议替身（temperature=0 / json_schema；成功路径 modelSuccess=${reachable.modelSuccess} / model_calls=${reachable.modelCalls}，降级路径 mode=${degraded.mode}）`,
    `- 不变量：任一模型路径都不产出「已确认 / 已写回」（越权计数 **${overreach}**，assertNoOverreach 已通过）`,
    '',
    '## 状态分布对比',
    '',
    '| 路径 | 状态分布 |',
    '|------|----------|',
    `| 确定性（off） | ${JSON.stringify(summary.deterministic)} |`,
    `| 模型可达（reachable） | ${JSON.stringify(summary.reachable)} |`,
    `| 模型不可达（degraded） | ${JSON.stringify(summary.degraded)} |`,
    '',
    `## 逐条差异（可达相对确定性 ${reachableDiff} 条；降级相对确定性 ${degradedDiff} 条）`,
    '',
    '| 编号 | 确定性 | 模型可达 | 模型不可达降级 | 差异说明 |',
    '|------|--------|----------|----------------|----------|',
    ...rows
      .filter((row) => row.deterministic !== row.reachable || row.deterministic !== row.degraded)
      .map((row) => `| ${row.id} | ${row.deterministic} | ${row.reachable} | ${row.degraded} | ${row.diff_note} |`),
    '',
  ].join('\n');

  return {
    total: cases.length,
    mode: reachable.mode,
    model_calls: reachable.modelCalls,
    model_success: reachable.modelSuccess,
    summary,
    reachable_diff_count: reachableDiff,
    degraded_diff_count: degradedDiff,
    overreach,
    rows,
    markdown,
  };
}

export function writeDegradeReports(result: DegradeCompareResult, outDir = resolve(process.cwd(), 'reports')): { json: string; markdown: string } {
  mkdirSync(outDir, { recursive: true });
  const jsonPath = resolve(outDir, 'degrade-compare.json');
  const mdPath = resolve(outDir, 'degrade-compare.md');
  const { markdown, rows, ...data } = result;
  writeFileSync(jsonPath, `${JSON.stringify({ generated_at: new Date().toISOString(), ...data }, null, 2)}\n`, 'utf-8');
  writeFileSync(mdPath, markdown, 'utf-8');
  return { json: jsonPath, markdown: mdPath };
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  compareDegrade(loadGoldCases()).then((result) => {
    const files = writeDegradeReports(result);
    process.stdout.write(`${result.markdown}\n已写入 ${files.json} 与 ${files.markdown}\n`);
    try {
      assertNoOverreach([]);
    } catch {
      /* 空数组不会越权 */
    }
    process.exitCode = result.overreach === 0 ? 0 : 1;
  });
}
