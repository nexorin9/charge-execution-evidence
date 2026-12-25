/**
 * 规则表依据锚点回归（任务 4 / 17）：R1–R14 每条都要有文件 + 文号 + 条款 + 原文摘录 + 算子 + 可判定性 + 严重级 + 适用字段。
 */
import { describe, expect, it } from 'vitest';
import { RULES, RULE_IDS, basisClause } from '../src/core/rules';
import { checkBasis, checkDomainReachability } from '../scripts/check-basis';

describe('规则表 R1–R14 · 依据锚点', () => {
  it('14 条规则依据完整、覆盖率 100%、缺依据条目 0', () => {
    expect(RULE_IDS).toHaveLength(14);
    const report = checkBasis();
    expect(report.total).toBe(14);
    expect(report.covered).toBe(14);
    expect(report.coveragePct).toBe(100);
    expect(report.missing).toEqual([]);
  });

  it('每条规则都带 domain/ 文件、文号、条款与原文摘录，basisClause 可回读', () => {
    for (const id of RULE_IDS) {
      const rule = RULES[id];
      expect(rule.basis.file, id).toMatch(/^domain\//);
      expect(rule.basis.docNo.length, id).toBeGreaterThanOrEqual(3);
      expect(rule.basis.clause.length, id).toBeGreaterThanOrEqual(2);
      expect(rule.basis.quote.length, id).toBeGreaterThanOrEqual(8);
      const clause = basisClause(id, true);
      expect(clause, id).toContain(rule.basis.file);
      expect(clause, id).toContain('文号');
      expect(clause, id).toContain('条款');
    }
  });

  it('R1 / R2 是硬闸门；R13 / R14 如实标「判不了」不冒充可判定', () => {
    expect(RULES.R1.hardGate).toBe(true);
    expect(RULES.R2.hardGate).toBe(true);
    expect(RULES.R13.determinability).toBe('判不了');
    expect(RULES.R14.determinability).toBe('判不了');
    const reach = checkDomainReachability();
    expect(reach.total).toBeGreaterThanOrEqual(4);
    expect(reach.reachable + reach.unreachable.length).toBe(reach.total);
  });
});
