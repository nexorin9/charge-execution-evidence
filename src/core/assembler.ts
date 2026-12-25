/**
 * 装配内核：异构费用行 → 同构费用事实单 + 引用链（任务 7 / 23）。
 *
 * 机制来源（源产品主路径改写）：参考仓库的 getSopClassHandlerModule 把 series 的
 * instances 装配成统一 displaySet，写 referencedSeriesInstanceUID / referencedImages /
 * isDerivedDisplaySet / loadStatus；本产品把同一机制改写成
 * 「费用行 → 费用事实单」，按 category 分派到 surgery / exam / order / daily 四个 handler，
 * 写 execution_uid / evidence_refs[] / is_derived / bind_state。
 */
import type { ChargeFact, ChargeLine, ExecutionRecord, VisitFact } from './types';
import { resolveCharge, scoreCandidates, type ResolveOptions } from './resolver';
import { semanticScore } from './semantics/lexicon';

/** 装配输入 */
export interface AssembleInput {
  charges: ChargeLine[];
  executions: ExecutionRecord[];
  visits: VisitFact[];
}

/** 候选打分（对外口径：编码一致 1 / 别名 0.9 / 名称包含 0.85 / 无关 0） */
export function scoreCandidate(charge: ChargeLine, execution: ExecutionRecord): number {
  return semanticScore(charge, execution);
}

/** 组装费用事实单（确定性路径；按输入顺序逐行装配） */
export function assembleChargeFacts(
  input: AssembleInput,
  options: ResolveOptions = {},
): ChargeFact[] {
  const visitByNo = new Map(input.visits.map((visit) => [visit.visit_no, visit]));
  const facts: ChargeFact[] = [];
  for (const charge of input.charges) {
    facts.push(resolveCharge(charge, input.executions, visitByNo.get(charge.visit_no), options));
  }
  return facts;
}

/**
 * 跨源同名归一：同一 execution_uid 在多源出现时只保留一份执行事实
 * （合并空字段，非空字段以先出现者为准）；不产生重复事实单。
 */
export function normalizeExecutions(executions: ExecutionRecord[]): ExecutionRecord[] {
  const merged = new Map<string, ExecutionRecord>();
  for (const execution of executions) {
    const existing = merged.get(execution.execution_uid);
    if (!existing) {
      merged.set(execution.execution_uid, { ...execution });
      continue;
    }
    for (const key of Object.keys(execution) as Array<keyof ExecutionRecord>) {
      const current = existing[key];
      const incoming = execution[key];
      if ((current === undefined || current === '') && incoming !== undefined && incoming !== '') {
        (existing as unknown as Record<string, unknown>)[key] = incoming;
      }
    }
  }
  return [...merged.values()];
}

/** 一对多：一条执行对应多条费用行时，每条费用行各得一条事实单且共享同一 execution_uid */
export function groupFactsByExecution(facts: ChargeFact[]): Map<string, ChargeFact[]> {
  const groups = new Map<string, ChargeFact[]>();
  for (const fact of facts) {
    if (!fact.execution_uid) continue;
    const list = groups.get(fact.execution_uid) ?? [];
    list.push(fact);
    groups.set(fact.execution_uid, list);
  }
  return groups;
}

/** 候选排序明细（供基准 / 调试用） */
export function explainCandidates(charge: ChargeLine, candidates: ExecutionRecord[]) {
  return scoreCandidates(charge, candidates);
}
