/**
 * 规则求值引擎（任务 17）：R1–R14 统一求值器 + 依据自动回填。
 * 断言口径：14 条规则逐条缺省即可判定 / 逐条构造 fail；缺失字段记 missing_field 不猜值；
 * R13 / R14 恒为 undecidable 且无结论；冲突按 severity → 规则号排序；依据随主结论自动回填。
 */
import { describe, expect, it } from 'vitest';
import { RULE_IDS, RULES, basisClause, basisClauses } from '../src/core/rules';
import { evaluateRule, evaluateRules, type RuleContext } from '../src/core/rules/engine';

const fullCtx: RuleContext = {
  charge_date: '2024-11-05',
  admit_date: '2024-11-01',
  discharge_date: '2024-11-12',
  dept_code: '0301',
  exec_depts: ['0301'],
  quantity: 1,
  actual_inpatient_days: 11,
  category: '手术类',
  is_daily_billed: false,
  item_code: '330103001',
  item_name: '腹腔镜胆囊切除术',
  exec_code: '330103001',
  exec_name: '腹腔镜胆囊切除术',
  execution_uid: 'EX-1',
  settlement_uid: 'LS-1',
  kc22_uid: 'KC22-1',
  charge_line_id: 'CL-1',
  duplicate_uid: false,
  amount: 100,
  funds: { pooling: 60, supplementary: 10, assistance: 10, personal: 20, personalOther: 5, personalSelf: 15 },
  coding_valid: true,
  candidates: [{ execution_uid: 'EX-1' }],
  swap_detected: false,
  duplicate_items: 1,
  manifest: {
    primaryDiagnosisCount: 1,
    procedureCount: 1,
    primaryProcedureCount: 1,
    dischargeMode: '1',
    hasInpatientInfo: true,
    hasOutpatientInfo: false,
    partition: '住院',
  },
  partition: { hasInpatientInfo: true, hasOutpatientInfo: false },
};

describe('规则表 R1–R14 依据完整性', () => {
  it('14 条规则全部带 文件 + 文号 + 条款 + 原文摘录，且文号非空', () => {
    expect(RULE_IDS).toHaveLength(14);
    for (const id of RULE_IDS) {
      const rule = RULES[id];
      expect(rule.basis.file).toMatch(/^domain\//);
      expect(rule.basis.docNo.length).toBeGreaterThan(3);
      expect(rule.basis.clause.length).toBeGreaterThan(0);
      expect(rule.basis.quote.length).toBeGreaterThan(8);
      expect(basisClause(id)).toContain('原文「');
      expect(rule.applicableFields.length).toBeGreaterThan(0);
    }
    expect(basisClauses(['R1', 'R1', 'R4'])).toContain(RULES.R4.basis.clause);
    expect(basisClauses(['R1', 'R1']).match(/原文「/g)).toHaveLength(1);
  });
});

describe('统一求值器：R1–R14 逐条判定', () => {
  it('全量合法上下文：R1–R12 通过或按日不适用、R13/R14 标判不了，主结论不是 fail', () => {
    const summary = evaluateRules(fullCtx);
    expect(summary.results).toHaveLength(14);
    expect(summary.failed).toHaveLength(0);
    expect(summary.hasHardGateFail).toBe(false);
    expect(summary.missingFields).toEqual([]);
    expect(summary.undecidable.map((item) => item.ruleId)).toEqual(['R13', 'R14']);
    expect(summary.primary).not.toBeNull();
    expect(summary.primary!.outcome).toBe('pass');
    // R3 对非按日计费项目不适用
    expect(summary.results.find((item) => item.ruleId === 'R3')!.outcome).toBe('not_applicable');
    // 主结论依据自动回填
    expect(summary.basisClause).toContain(RULES[summary.primary!.ruleId].basis.file);
  });

  const failCases: Array<[string, Partial<RuleContext>, string]> = [
    ['R1', { charge_date: '2024-11-20' }, '不在住院期间'],
    ['R2', { exec_depts: ['0302'] }, '不在候选科室集合'],
    ['R3', { category: '按日计费类', is_daily_billed: true, quantity: 13 }, '超出实际住院'],
    ['R4', { candidates: [] }, '无执行记录候选'],
    ['R5', { swap_detected: true }, '串换'],
    ['R6', { duplicate_items: 3 }, '重复收费'],
    ['R7', { duplicate_uid: true }, '唯一标识重复'],
    ['R8', { amount: 120 }, '基金分项合计'],
    ['R9', { coding_valid: false }, '编码'],
    ['R10', { item_name: '' }, '未同时填报'],
    ['R11', { manifest: { primaryDiagnosisCount: 2, procedureCount: 0, hasInpatientInfo: true, hasOutpatientInfo: false } }, '主诊断'],
    ['R12', { partition: { hasInpatientInfo: true, hasOutpatientInfo: true } }, '两区信息同时填报'],
  ];

  for (const [ruleId, patch, keyword] of failCases) {
    it(`${ruleId} 命中 fail：detail 说明原因且 basis 指向依据条款`, () => {
      const result = evaluateRule(ruleId, { ...fullCtx, ...patch });
      expect(result.outcome).toBe('fail');
      expect(result.detail).toContain(keyword);
      expect(result.basis).toBe(basisClause(ruleId));
      expect(result.severity).toBe(RULES[ruleId].severity);
    });
  }

  it('R3 按日计费在住院天数边界：quantity = actual_inpatient_days 通过，超 1 天失败', () => {
    const base = { ...fullCtx, category: '按日计费类', is_daily_billed: true };
    expect(evaluateRule('R3', { ...base, quantity: 11 }).outcome).toBe('pass');
    expect(evaluateRule('R3', { ...base, quantity: 12 }).outcome).toBe('fail');
  });

  it('R8 金额容差 0.005 元内视为勾稽成立，超出即失败', () => {
    expect(evaluateRule('R8', { ...fullCtx, amount: 100.004 }).outcome).toBe('pass');
    expect(evaluateRule('R8', { ...fullCtx, amount: 100.01 }).outcome).toBe('fail');
  });

  it('R8 个人负担拆项不成立同样失败', () => {
    const ctx: RuleContext = {
      ...fullCtx,
      funds: { pooling: 60, supplementary: 10, assistance: 10, personal: 20, personalOther: 5, personalSelf: 10 },
    };
    const result = evaluateRule('R8', ctx);
    expect(result.outcome).toBe('fail');
    expect(result.detail).toContain('个人负担');
  });

  it('R13 / R14 恒为 undecidable：不输出通过或失败，只给依据出处', () => {
    for (const id of ['R13', 'R14']) {
      const result = evaluateRule(id, fullCtx);
      expect(result.outcome).toBe('undecidable');
      expect(result.undecidable).toBe(true);
      expect(result.detail.length).toBeGreaterThan(8);
      expect(result.basis).toContain('domain/');
    }
  });
});

describe('缺失字段与冲突排序', () => {
  it('字段缺失记 missing_field 并给出缺失字段名（不猜值）', () => {
    const r1 = evaluateRule('R1', { admit_date: '2024-11-01' });
    expect(r1.outcome).toBe('missing_field');
    expect(r1.missingField).toBe('charge_date');

    const empty = evaluateRules({});
    expect(empty.failed).toHaveLength(0);
    expect(empty.missingFields.length).toBeGreaterThan(5);
    expect(empty.missingFields).toContain('charge_date');
    expect(empty.missingFields).toContain('amount');
    expect(empty.primary).toBeNull();
  });

  it('同时命中多条 fail 时按 severity → 规则号排序，主结论取最高优先级', () => {
    const summary = evaluateRules({ ...fullCtx, charge_date: '2024-12-01', coding_valid: false, swap_detected: true });
    expect(summary.failed.map((item) => item.ruleId)).toEqual(['R1', 'R5', 'R9']);
    expect(summary.primary!.ruleId).toBe('R1');
    expect(summary.hasHardGateFail).toBe(true);
    expect(summary.basisClause).toContain('医保违规负面清单');
    expect(summary.basisClause).toContain(RULES.R9.basis.clause);
  });

  it('硬闸门标记：仅 R1 / R2 的 fail 置 hasHardGateFail', () => {
    expect(evaluateRules({ ...fullCtx, coding_valid: false }).hasHardGateFail).toBe(false);
    expect(evaluateRules({ ...fullCtx, exec_depts: [] }).hasHardGateFail).toBe(true);
    expect(RULES.R1.hardGate).toBe(true);
    expect(RULES.R2.hardGate).toBe(true);
  });

  it('未知规则号调用 evaluateRule 抛错', () => {
    expect(() => evaluateRule('R99', fullCtx)).toThrow('未知规则号');
  });
});
