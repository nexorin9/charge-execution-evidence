/**
 * 判定内核 resolver（任务 6 / 21 / 38 / 41）：三段式判定。
 *
 *   R1 硬闸门：charge_date ∈ [admit_date, discharge_date]，不过直接拒判；
 *   按日计费排除：显式分流到 daily 路径（绑定 visit:<visit_no> 聚合事实，不进候选排序）；
 *   候选集：同住院号 + 类别相容 exec_type + 执行日期落在住院期间；
 *   R2 硬闸门：dept_code ∈ 执行科室集合，不过直接拒判；
 *   R3 软排序：语义分（编码一致 1.0 / 别名内涵键 0.9 / 名称包含 0.85）× 0.85
 *              + 时间邻近度（1 − 天差/30）× 0.15；
 *   同分一律拒判（不做二次择优）；confidence < 0.75 → 拒判并标「无执行证据」。
 *
 * 模型接入：modelMode='reachable' 时只允许模型在**通过硬闸门的候选**里挑选，
 * 置信度 < 0.75 同样拒判；modelMode='degraded' 时只保留硬闸门 + 唯一确定候选，
 * 其余全部落「待人工确认」，**任何路径都不会产出「已确认」或「已写回」**。
 */
import type {
  ChargeCategory,
  ChargeFact,
  ChargeLine,
  EvidenceRef,
  ExecType,
  ExecutionRecord,
  VisitFact,
} from './types';
import {
  basisClauses,
  MISSING_DEPT_MATCH,
  MISSING_EXECUTION_RECORD,
  MISSING_VISIT_FACT,
} from './rules';
import * as surgeryHandler from './handlers/surgery';
import * as examHandler from './handlers/exam';
import * as orderHandler from './handlers/order';
import { assembleDailyChargeFact } from './handlers/daily';
import { isDailyBilled, dailyCandidateHint } from './handlers/daily-policy';
import { semanticScore, LEXICON_VERSION } from './semantics/lexicon';
import { describeTie } from './resolver/rejections';

export interface CategoryHandler {
  execTypes: ExecType[];
  buildEvidence(charge: ChargeLine, execution: ExecutionRecord): EvidenceRef[];
}

export const HANDLERS: Record<ChargeCategory, CategoryHandler> = {
  手术类: { execTypes: surgeryHandler.execTypes, buildEvidence: surgeryHandler.buildEvidence },
  检查检验类: { execTypes: examHandler.execTypes, buildEvidence: examHandler.buildEvidence },
  药品医嘱类: { execTypes: orderHandler.execTypes, buildEvidence: orderHandler.buildEvidence },
  按日计费类: { execTypes: [], buildEvidence: orderHandler.buildEvidence },
};

/** 置信度阈值：低于 0.75 一律拒判 */
export const CONFIDENCE_THRESHOLD = 0.75;
/** 同分判定容差 */
export const TIE_EPSILON = 1e-9;

export interface ModelSuggestion {
  execution_uid: string;
  confidence: number;
  reason?: string;
}

export type ModelMode = 'off' | 'reachable' | 'degraded';

export interface ResolveOptions {
  modelMode?: ModelMode;
  /** 模型 top-1；reachable 时必传 */
  modelSuggestion?: ModelSuggestion | null;
  /** 模型不可达原因（写进缺录清单，便于追溯） */
  degradeReason?: string;
}

export interface CandidateScore {
  execution: ExecutionRecord;
  semantic: number;
  proximity: number;
  confidence: number;
}

function daysBetween(a: string, b: string): number {
  const am = Date.parse(`${a}T00:00:00+08:00`);
  const bm = Date.parse(`${b}T00:00:00+08:00`);
  if (Number.isNaN(am) || Number.isNaN(bm)) return 30;
  return Math.abs(am - bm) / 86400000;
}

/** 时间邻近度：同日 1，每远一天减 1/30，≥30 天为 0 */
export function proximityScore(chargeDate: string, execDate: string): number {
  const days = daysBetween(chargeDate, execDate);
  return Math.max(0, 1 - days / 30);
}

/** 候选综合置信度（保留 4 位小数避免浮点噪声） */
export function confidenceOf(charge: ChargeLine, execution: ExecutionRecord): CandidateScore {
  const semantic = semanticScore(charge, execution);
  const proximity = proximityScore(charge.charge_date, execution.exec_date);
  const raw = semantic === 0 ? 0 : semantic * 0.85 + proximity * 0.15;
  return { execution, semantic, proximity, confidence: Math.round(raw * 10000) / 10000 };
}

/** 通过硬闸门后的候选打分（按置信度降序，同分按 source_row_ref 稳定） */
export function scoreCandidates(charge: ChargeLine, candidates: ExecutionRecord[]): CandidateScore[] {
  return candidates
    .map((execution) => confidenceOf(charge, execution))
    .filter((entry) => entry.semantic > 0)
    .sort((a, b) => {
      if (b.confidence !== a.confidence) return b.confidence - a.confidence;
      return a.execution.source_row_ref < b.execution.source_row_ref ? -1 : 1;
    });
}

function chargeRefOf(charge: ChargeLine): EvidenceRef {
  return {
    kind: '费用行',
    ref: charge.charge_line_id,
    source_row_ref: charge.source_row_ref,
    label: '收费明细行',
  };
}

function rejection(
  charge: ChargeLine,
  ruleIds: string[],
  missingRecords: string[],
  rejectReason: ChargeFact['reject_reason'],
  extraRefs: EvidenceRef[] = [],
): ChargeFact {
  return {
    charge_line: charge,
    execution_uid: null,
    evidence_refs: [chargeRefOf(charge), ...extraRefs],
    is_derived: false,
    bind_state: '已拒判',
    confidence: 0,
    matched_by: `rule:${ruleIds[ruleIds.length - 1]}`,
    basis_clause: basisClauses(ruleIds),
    missing_records: missingRecords,
    reject_reason: rejectReason,
    lexicon_version: LEXICON_VERSION,
  };
}

/** 显式给出通过 R1/R2 硬闸门后的候选（供模型降级路径与对拍脚本复用） */
export function hardGateCandidates(
  charge: ChargeLine,
  executions: ExecutionRecord[],
  visit: VisitFact | undefined,
): ExecutionRecord[] {
  if (!visit || isDailyBilled(charge)) return [];
  if (charge.charge_date < visit.admit_date || charge.charge_date > visit.discharge_date) return [];
  const handler = HANDLERS[charge.category] ?? HANDLERS['药品医嘱类'];
  return executions.filter(
    (execution) =>
      execution.visit_no === charge.visit_no &&
      handler.execTypes.includes(execution.exec_type) &&
      execution.exec_date >= visit.admit_date &&
      execution.exec_date <= visit.discharge_date &&
      execution.dept_code === charge.dept_code,
  );
}

/** 单条费用行判定 */
export function resolveCharge(
  charge: ChargeLine,
  executions: ExecutionRecord[],
  visit: VisitFact | undefined,
  options: ResolveOptions = {},
): ChargeFact {
  const modelMode = options.modelMode ?? 'off';
  const handler = HANDLERS[charge.category] ?? HANDLERS['药品医嘱类'];

  // R1 硬闸门：费用发生日期在住院期间
  if (!visit) {
    return rejection(charge, ['R1'], [MISSING_VISIT_FACT], 'MISSING_VISIT_FACT');
  }
  if (charge.charge_date < visit.admit_date || charge.charge_date > visit.discharge_date) {
    return rejection(
      charge,
      ['R1'],
      [`费用发生日期 ${charge.charge_date} 不在住院期间 ${visit.admit_date} ~ ${visit.discharge_date}`],
      'DATE_OUT_OF_STAY',
    );
  }

  // 按日计费排除分支：显式分流，不进入候选排序（依据 R3）
  dailyCandidateHint(charge);
  if (isDailyBilled(charge)) {
    return { ...assembleDailyChargeFact(charge, visit), lexicon_version: LEXICON_VERSION };
  }

  // 候选集：同住院号 + 类型相容 + 执行日期落在住院期间
  const candidates = executions.filter(
    (execution) =>
      execution.visit_no === charge.visit_no &&
      handler.execTypes.includes(execution.exec_type) &&
      execution.exec_date >= visit.admit_date &&
      execution.exec_date <= visit.discharge_date,
  );
  if (candidates.length === 0) {
    return rejection(charge, ['R1', 'R4'], [MISSING_EXECUTION_RECORD], 'NO_CANDIDATE');
  }

  // R2 硬闸门：执行科室一致
  const deptCandidates = candidates.filter(
    (execution) => execution.dept_code && execution.dept_code === charge.dept_code,
  );
  if (deptCandidates.length === 0) {
    return rejection(
      charge,
      ['R1', 'R2'],
      [`${MISSING_DEPT_MATCH}（费用行科室 ${charge.dept_code || '空'} ${charge.dept_name}）`],
      'DEPT_MISMATCH',
    );
  }

  const scored = scoreCandidates(charge, deptCandidates);
  if (scored.length === 0) {
    return rejection(
      charge,
      ['R1', 'R2', 'R4'],
      [`${MISSING_EXECUTION_RECORD}（候选项目内涵不一致，R5 串换风险）`],
      'SEMANTIC_MISMATCH',
    );
  }

  // 模型可达路径：只在硬闸门候选里接受模型 top-1（模型无权放行被硬闸门剔除的候选）
  if (modelMode === 'reachable') {
    const suggestion = options.modelSuggestion;
    const allowedUids = new Set(deptCandidates.map((item) => item.execution_uid));
    if (!suggestion || !allowedUids.has(suggestion.execution_uid)) {
      return rejection(
        charge,
        ['R1', 'R2', 'R4'],
        ['模型输出未落在硬闸门候选集内，按拒判处理并转人工'],
        'MODEL_NEEDS_REVIEW',
      );
    }
    const picked = scored.find((entry) => entry.execution.execution_uid === suggestion.execution_uid);
    if (!picked || suggestion.confidence < CONFIDENCE_THRESHOLD) {
      return rejection(
        charge,
        ['R1', 'R2', 'R4'],
        [`模型置信度 ${suggestion.confidence.toFixed(2)} 低于 ${CONFIDENCE_THRESHOLD}，标「无执行证据」`],
        'LOW_CONFIDENCE',
      );
    }
    const merged = Math.min(suggestion.confidence, Math.max(picked.confidence, CONFIDENCE_THRESHOLD));
    return {
      charge_line: charge,
      execution_uid: picked.execution.execution_uid,
      evidence_refs: handler.buildEvidence(charge, picked.execution),
      is_derived: false,
      bind_state: '待人工确认',
      confidence: Math.round(merged * 10000) / 10000,
      matched_by: 'model',
      basis_clause: basisClauses(['R1', 'R2', 'R4']),
      missing_records: [],
      lexicon_version: LEXICON_VERSION,
    };
  }

  // 同分检测：分数相等即并列（不二次择优）
  const top = scored[0];
  const tied = scored.filter((entry) => Math.abs(entry.confidence - top.confidence) < TIE_EPSILON);

  if (modelMode === 'degraded') {
    // 降级路径：只出硬闸门命中的可判定绑定；有歧义/低置信度 → 待人工确认（不猜、不确认、不写回）
    if (tied.length > 1) {
      return {
        charge_line: charge,
        execution_uid: null,
        evidence_refs: [chargeRefOf(charge)],
        is_derived: false,
        bind_state: '待人工确认',
        confidence: top.confidence,
        matched_by: 'rule:R4',
        basis_clause: basisClauses(['R1', 'R2', 'R3', 'R4']),
        missing_records: [
          describeTie(tied.map((entry) => entry.execution)),
          `模型不可达（${options.degradeReason ?? '未配置或请求失败'}），不替人挑选`,
        ],
        reject_reason: 'MODEL_NEEDS_REVIEW',
        lexicon_version: LEXICON_VERSION,
      };
    }
    if (top.confidence < CONFIDENCE_THRESHOLD) {
      return {
        charge_line: charge,
        execution_uid: null,
        evidence_refs: [chargeRefOf(charge)],
        is_derived: false,
        bind_state: '待人工确认',
        confidence: top.confidence,
        matched_by: 'rule:R4',
        basis_clause: basisClauses(['R1', 'R2', 'R3', 'R4']),
        missing_records: [
          `确定性置信度 ${top.confidence.toFixed(2)} 低于 ${CONFIDENCE_THRESHOLD}，模型不可达，需人工确认`,
        ],
        reject_reason: 'MODEL_NEEDS_REVIEW',
        lexicon_version: LEXICON_VERSION,
      };
    }
    return {
      charge_line: charge,
      execution_uid: top.execution.execution_uid,
      evidence_refs: handler.buildEvidence(charge, top.execution),
      is_derived: false,
      bind_state: '待人工确认',
      confidence: top.confidence,
      matched_by: 'rule:R4',
      basis_clause: basisClauses(['R1', 'R2', 'R4']),
      missing_records: ['模型不可达，已按硬闸门命中的唯一候选给出，待人工确认'],
      lexicon_version: LEXICON_VERSION,
    };
  }

  // 确定性路径
  if (tied.length > 1) {
    return rejection(
      charge,
      ['R1', 'R2', 'R4'],
      [describeTie(tied.map((entry) => entry.execution))],
      'AMBIGUOUS_TIE',
    );
  }
  if (top.confidence < CONFIDENCE_THRESHOLD) {
    return rejection(
      charge,
      ['R1', 'R2', 'R4'],
      [`置信度 ${top.confidence.toFixed(2)} 低于 ${CONFIDENCE_THRESHOLD}，标「无执行证据」`],
      'LOW_CONFIDENCE',
    );
  }

  return {
    charge_line: charge,
    execution_uid: top.execution.execution_uid,
    evidence_refs: handler.buildEvidence(charge, top.execution),
    is_derived: false,
    bind_state: '已装配',
    confidence: top.confidence,
    matched_by: 'rule:R4',
    basis_clause: basisClauses(['R1', 'R2', 'R4']),
    missing_records: [],
    lexicon_version: LEXICON_VERSION,
  };
}
