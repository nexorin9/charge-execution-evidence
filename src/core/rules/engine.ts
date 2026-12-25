/**
 * 规则求值引擎（任务 17）：R1–R14 统一求值器 + 依据自动回填。
 *
 * 每条规则是声明式对象（规则号 / 依据 / 判定算子 / 可判定性 / 适用字段 / 异常分支），
 * 求值器按序求值：字段缺失记 missing_field 并跳过（不猜值、不让整条判定崩掉）；
 * 同一条费用行命中多条规则时按 severity → rule id 排序，主结论取最高优先级，
 * 其余进 evidence_refs / extras；R13 / R14 标「判不了」，只产出候选与依据出处。
 */
import { RULES, RULE_IDS, basisClause, type RuleDefinition } from '../rules';
import { validateManifest, type ManifestInput } from '../validators/manifest';

export type RuleOutcome = 'pass' | 'fail' | 'missing_field' | 'undecidable' | 'not_applicable';

export interface RuleContext {
  charge_date?: string;
  admit_date?: string;
  discharge_date?: string;
  dept_code?: string;
  exec_depts?: string[];
  quantity?: number;
  actual_inpatient_days?: number;
  category?: string;
  is_daily_billed?: boolean;
  item_code?: string;
  item_name?: string;
  exec_code?: string;
  exec_name?: string;
  execution_uid?: string;
  settlement_uid?: string;
  kc22_uid?: string;
  charge_line_id?: string;
  duplicate_uid?: boolean;
  amount?: number;
  funds?: { pooling: number; supplementary: number; assistance: number; personal: number; personalOther?: number; personalSelf?: number };
  coding_valid?: boolean;
  candidates?: Array<{ execution_uid: string }>;
  swap_detected?: boolean;
  duplicate_items?: number;
  manifest?: ManifestInput;
  partition?: { hasInpatientInfo: boolean; hasOutpatientInfo: boolean };
  /** R13 / R14 候选对与出处 */
  intension_candidates?: Array<{ a: string; b: string }>;
  region_note?: string;
}

export interface RuleEvaluation {
  ruleId: string;
  title: string;
  outcome: RuleOutcome;
  severity: number;
  hardGate: boolean;
  basis: string;
  detail: string;
  missingField?: string;
  undecidable?: boolean;
}

export interface EvaluationSummary {
  results: RuleEvaluation[];
  /** 主结论：按 severity → rule id 排序后的第一条 fail / pass */
  primary: RuleEvaluation | null;
  failed: RuleEvaluation[];
  missingFields: string[];
  undecidable: RuleEvaluation[];
  basisClause: string;
  hasHardGateFail: boolean;
}

interface Evaluation {
  outcome: RuleOutcome;
  detail: string;
  missingField?: string;
  undecidable?: boolean;
}

type Evaluator = (ctx: RuleContext) => Evaluation;

const has = (value: unknown): boolean => value !== undefined && value !== null && value !== '';

const EVALUATORS: Record<string, Evaluator> = {
  R1: (ctx) => {
    if (!has(ctx.charge_date)) return { outcome: 'missing_field', detail: '缺 charge_date', missingField: 'charge_date' };
    if (!has(ctx.admit_date)) return { outcome: 'missing_field', detail: '缺 admit_date', missingField: 'admit_date' };
    if (!has(ctx.discharge_date)) return { outcome: 'missing_field', detail: '缺 discharge_date', missingField: 'discharge_date' };
    const inside = ctx.charge_date! >= ctx.admit_date! && ctx.charge_date! <= ctx.discharge_date!;
    return inside
      ? { outcome: 'pass', detail: `${ctx.charge_date} ∈ [${ctx.admit_date}, ${ctx.discharge_date}]` }
      : { outcome: 'fail', detail: `费用发生日期 ${ctx.charge_date} 不在住院期间 ${ctx.admit_date} ~ ${ctx.discharge_date}` };
  },
  R2: (ctx) => {
    if (!has(ctx.dept_code)) return { outcome: 'missing_field', detail: '缺 dept_code', missingField: 'dept_code' };
    if (!ctx.exec_depts) return { outcome: 'missing_field', detail: '缺执行科室集合', missingField: 'exec_dept_code' };
    return ctx.exec_depts.includes(ctx.dept_code!)
      ? { outcome: 'pass', detail: `执行科室 ${ctx.dept_code} 在候选集合内` }
      : { outcome: 'fail', detail: `执行科室 ${ctx.dept_code} 不在候选科室集合` };
  },
  R3: (ctx) => {
    if (ctx.category !== '按日计费类' && ctx.is_daily_billed !== true) {
      return { outcome: 'not_applicable', detail: '非按日计费项目，不适用 R3 数量比较' };
    }
    if (ctx.quantity === undefined || ctx.quantity === null) return { outcome: 'missing_field', detail: '缺 quantity', missingField: 'quantity' };
    if (ctx.actual_inpatient_days === undefined || ctx.actual_inpatient_days === null) {
      return { outcome: 'missing_field', detail: '缺 actual_inpatient_days', missingField: 'actual_inpatient_days' };
    }
    return ctx.quantity <= ctx.actual_inpatient_days
      ? { outcome: 'pass', detail: `收费 ${ctx.quantity} ≤ 实际住院 ${ctx.actual_inpatient_days} 天` }
      : { outcome: 'fail', detail: `按日计费数量 ${ctx.quantity} 超出实际住院 ${ctx.actual_inpatient_days} 天` };
  },
  R4: (ctx) => {
    if (!has(ctx.item_name) && !has(ctx.item_code)) return { outcome: 'missing_field', detail: '缺项目名与编码', missingField: 'item_name' };
    if (!ctx.candidates) return { outcome: 'missing_field', detail: '缺候选集合', missingField: 'candidates' };
    return ctx.candidates.length > 0
      ? { outcome: 'pass', detail: `候选 ${ctx.candidates.length} 条` }
      : { outcome: 'fail', detail: '无执行记录候选，缺执行证据' };
  },
  R5: (ctx) => {
    if (!has(ctx.item_code) || !has(ctx.exec_code)) return { outcome: 'missing_field', detail: '缺收费/执行编码', missingField: 'exec_code' };
    return ctx.swap_detected
      ? { outcome: 'fail', detail: '收费项目与执行项目目录属性不一致，疑串换' }
      : { outcome: 'pass', detail: '目录属性与执行项目一致' };
  },
  R6: (ctx) => {
    if (!has(ctx.item_code) || !has(ctx.execution_uid)) return { outcome: 'missing_field', detail: '缺 item_code / execution_uid', missingField: 'execution_uid' };
    const count = ctx.duplicate_items ?? 1;
    return count <= 1
      ? { outcome: 'pass', detail: '同执行内无重复收费' }
      : { outcome: 'fail', detail: `同执行内同一项目出现 ${count} 次，疑重复收费` };
  },
  R7: (ctx) => {
    if (!has(ctx.settlement_uid) || !has(ctx.kc22_uid) || !has(ctx.charge_line_id)) {
      return { outcome: 'missing_field', detail: '缺唯一标识字段', missingField: 'settlement_uid' };
    }
    return ctx.duplicate_uid
      ? { outcome: 'fail', detail: `清单唯一标识重复：${ctx.settlement_uid}` }
      : { outcome: 'pass', detail: '清单与 KC22 唯一标识齐备且唯一' };
  },
  R8: (ctx) => {
    if (ctx.amount === undefined || ctx.amount === null) return { outcome: 'missing_field', detail: '缺 amount', missingField: 'amount' };
    if (!ctx.funds) return { outcome: 'missing_field', detail: '缺基金支付结构', missingField: 'funds' };
    const sum = ctx.funds.pooling + ctx.funds.supplementary + ctx.funds.assistance + ctx.funds.personal;
    if (Math.abs(ctx.amount - sum) > 0.005) return { outcome: 'fail', detail: `金额合计 ${ctx.amount} ≠ 基金分项合计 ${sum.toFixed(2)}` };
    if (ctx.funds.personalOther !== undefined && ctx.funds.personalSelf !== undefined) {
      const personal = ctx.funds.personalOther + ctx.funds.personalSelf;
      if (Math.abs(ctx.funds.personal - personal) > 0.005) return { outcome: 'fail', detail: `个人负担 ${ctx.funds.personal} ≠ ${personal.toFixed(2)}` };
    }
    return { outcome: 'pass', detail: '金额勾稽成立' };
  },
  R9: (ctx) => {
    if (ctx.coding_valid === undefined) return { outcome: 'missing_field', detail: '缺编码校验结果', missingField: 'exec_code' };
    return ctx.coding_valid ? { outcome: 'pass', detail: '编码结构与字典映射通过' } : { outcome: 'fail', detail: '编码结构 / 字典映射不合规' };
  },
  R10: (ctx) => {
    if (ctx.item_name === undefined && ctx.item_code === undefined) return { outcome: 'missing_field', detail: '缺名称与代码', missingField: 'item_name' };
    const nameOk = has(ctx.item_name);
    const codeOk = has(ctx.item_code);
    return nameOk && codeOk
      ? { outcome: 'pass', detail: '名称与代码同时填报' }
      : { outcome: 'fail', detail: `名称与代码未同时填报（name=${nameOk ? '有' : '空'}，code=${codeOk ? '有' : '空'}）` };
  },
  R11: (ctx) => {
    if (!ctx.manifest) return { outcome: 'missing_field', detail: '缺清单主手术/离院方式信息', missingField: 'discharge_mode' };
    const result = validateManifest(ctx.manifest);
    return result.ok ? { outcome: 'pass', detail: '主诊断 / 主手术 / 离院方式联动通过' } : { outcome: 'fail', detail: result.issues.map((issue) => issue.message).join('；') };
  },
  R12: (ctx) => {
    if (!ctx.partition) return { outcome: 'missing_field', detail: '缺分区信息', missingField: 'partition' };
    const { hasInpatientInfo, hasOutpatientInfo } = ctx.partition;
    return hasInpatientInfo && hasOutpatientInfo
      ? { outcome: 'fail', detail: '住院与门诊慢特病两区信息同时填报' }
      : { outcome: 'pass', detail: '分区互斥成立' };
  },
  R13: () => ({
    outcome: 'undecidable',
    undecidable: true,
    detail: '项目内涵是否包含无全国统一逐项对照表，只给候选对与依据出处，结论留空',
  }),
  R14: () => ({
    outcome: 'undecidable',
    undecidable: true,
    detail: '各统筹区细则有差异，以本统筹区口径为准，不给判定结论',
  }),
};

function evaluateOne(def: RuleDefinition, ctx: RuleContext): RuleEvaluation {
  const evaluator = EVALUATORS[def.id];
  if (def.determinability === '判不了') {
    const result = evaluator ? evaluator(ctx) : { outcome: 'undecidable' as const, detail: def.operator };
    return {
      ruleId: def.id,
      title: def.title,
      outcome: 'undecidable',
      severity: def.severity,
      hardGate: def.hardGate,
      basis: basisClause(def.id),
      detail: result.detail,
      undecidable: true,
    };
  }
  const result = evaluator ? evaluator(ctx) : { outcome: 'not_applicable' as const, detail: '无求值器' };
  return {
    ruleId: def.id,
    title: def.title,
    outcome: result.outcome,
    severity: def.severity,
    hardGate: def.hardGate,
    basis: basisClause(def.id),
    detail: result.detail,
    missingField: result.missingField,
  };
}

/** 按规则号顺序求值全部 R1–R14 */
export function evaluateRules(ctx: RuleContext): EvaluationSummary {
  const results = RULE_IDS.map((id) => evaluateOne(RULES[id], ctx));

  // 结论优先级：fail > pass；冲突时按 severity → rule id 排序
  const decisive = results
    .filter((item) => item.outcome === 'fail' || item.outcome === 'pass')
    .sort((a, b) => {
      if (a.outcome !== b.outcome) return a.outcome === 'fail' ? -1 : 1;
      if (a.severity !== b.severity) return a.severity - b.severity;
      return a.ruleId.localeCompare(b.ruleId, 'en', { numeric: true });
    });
  const failed = results
    .filter((item) => item.outcome === 'fail')
    .sort((a, b) => (a.severity !== b.severity ? a.severity - b.severity : a.ruleId.localeCompare(b.ruleId)));
  const primary = decisive[0] ?? null;
  const missingFields = results.filter((item) => item.outcome === 'missing_field').map((item) => item.missingField ?? item.ruleId);
  const undecidable = results.filter((item) => item.outcome === 'undecidable');
  const basisIds = [...new Set([primary, ...failed].filter((item): item is RuleEvaluation => Boolean(item)).map((item) => item.ruleId))].sort();
  return {
    results,
    primary,
    failed,
    missingFields,
    undecidable,
    basisClause: basisIds.map((id) => basisClause(id)).join('；'),
    hasHardGateFail: failed.some((item) => item.hardGate),
  };
}

/** 单条规则求值（供单测与规则冲突验证） */
export function evaluateRule(ruleId: string, ctx: RuleContext): RuleEvaluation {
  const def = RULES[ruleId];
  if (!def) throw new Error(`未知规则号：${ruleId}`);
  return evaluateOne(def, ctx);
}
