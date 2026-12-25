/**
 * 模型降级路径（任务 8 / 38）：
 * 模型超时 / 不可达 / 输出不可解析 / 结构校验失败 → 只输出硬闸门命中的可判定绑定，
 * 其余全部落「待人工确认」；降级结果永不包含「已确认」或「已写回」。
 */
import type { ChargeFact, ChargeLine, ExecutionRecord, VisitFact } from '../core/types';
import { hardGateCandidates, resolveCharge } from '../core/resolver';
import type { ModelAuditRecord } from './audit';
import type { ModelGateway } from './gateway';

export interface ModelBatchResult {
  facts: ChargeFact[];
  /** 本批次模型实际参与情况 */
  mode: 'reachable' | 'degraded' | 'not_configured';
  modelCalls: number;
  modelSuccess: number;
  degradedCount: number;
  audits: ModelAuditRecord[];
}

function visitOf(visits: VisitFact[], visitNo: string): VisitFact | undefined {
  return visits.find((visit) => visit.visit_no === visitNo);
}

/**
 * 带模型排序的批量判定：
 *  - 硬闸门（R1 / R2）先由确定性代码过滤，模型只能看到通过硬闸门的候选；
 *  - 模型可达且输出合法 → reachable 路径（bind_state = 待人工确认，matched_by = model）；
 *  - 模型不可达 / 失败 → degraded 路径（确定性硬闸门绑定，状态待人工确认）。
 */
export async function resolveBatchWithModel(
  charges: ChargeLine[],
  executions: ExecutionRecord[],
  visits: VisitFact[],
  gateway: ModelGateway,
): Promise<ModelBatchResult> {
  const facts: ChargeFact[] = [];
  const audits: ModelAuditRecord[] = [];
  let modelCalls = 0;
  let modelSuccess = 0;
  let degradedCount = 0;
  const configured = gateway.isConfigured();

  for (const charge of charges) {
    const visit = visitOf(visits, charge.visit_no);
    const candidates = hardGateCandidates(charge, executions, visit);
    // 按日计费 / 硬闸门不过 / 无候选：走确定性路径，不调用模型（模型看不到未过闸门的候选）
    if (candidates.length === 0) {
      facts.push(resolveCharge(charge, executions, visit));
      continue;
    }
    modelCalls += 1;
    const outcome = await gateway.rank(charge, candidates);
    audits.push(outcome.audit);
    if (outcome.ok && outcome.decision) {
      const allowed = new Set(candidates.map((item) => item.execution_uid));
      if (allowed.has(outcome.decision.matched_execution_uid)) {
        modelSuccess += 1;
        facts.push(
          resolveCharge(charge, executions, visit, {
            modelMode: 'reachable',
            modelSuggestion: {
              execution_uid: outcome.decision.matched_execution_uid,
              confidence: outcome.decision.confidence,
              reason: outcome.decision.reason,
            },
          }),
        );
        continue;
      }
      // 模型编造了候选集之外的执行：按拒判处理并转人工（模型无权放行）
      degradedCount += 1;
      facts.push(resolveCharge(charge, executions, visit, { modelMode: 'degraded', degradeReason: '模型输出越出硬闸门候选集' }));
      continue;
    }
    degradedCount += 1;
    facts.push(
      resolveCharge(charge, executions, visit, {
        modelMode: 'degraded',
        degradeReason: outcome.message ?? outcome.reason ?? '模型不可达',
      }),
    );
  }

  const mode = !configured ? 'not_configured' : modelSuccess > 0 ? 'reachable' : 'degraded';
  return { facts, mode, modelCalls, modelSuccess, degradedCount, audits };
}

/** 断言：降级产物不得包含越权状态（已确认 / 已写回） */
export function assertNoOverreach(facts: ChargeFact[]): void {
  const bad = facts.filter((fact) => fact.bind_state === '已确认' || fact.bind_state === '已写回');
  if (bad.length > 0) {
    throw new Error(`模型路径越权推进了 ${bad.length} 条绑定的状态（禁止到已确认 / 已写回）`);
  }
}
