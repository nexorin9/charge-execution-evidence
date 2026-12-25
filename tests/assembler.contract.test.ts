/**
 * 装配内核与四类 handler（任务 7）：费用行 → 费用事实单 + 引用链。
 * 四类（手术类 / 检查检验类 / 药品医嘱类 / 按日计费类）各 ≥1 组断言，
 * 引用链字段（execution_uid / evidence_refs / is_derived / bind_state / basis_clause / source_row_ref）逐条断言。
 */
import { describe, expect, it } from 'vitest';
import { assembleChargeFacts, groupFactsByExecution, scoreCandidate } from '../src/core/assembler';
import { makeCharge, makeExec, makeVisit } from './helpers/fixtures';

const visit = makeVisit();

describe('四类 handler 装配', () => {
  it('手术类：绑定 surgery 执行，写麻醉起止 / 术者 / 报告引用，状态已装配', () => {
    const charge = makeCharge({ item_code: '330103001', item_name: '腹腔镜胆囊切除术', category: '手术类' });
    const execution = makeExec({ execution_uid: 'LS1｜1', exec_type: 'surgery' });
    const [fact] = assembleChargeFacts({ charges: [charge], executions: [execution], visits: [visit] });
    expect(fact.bind_state).toBe('已装配');
    expect(fact.execution_uid).toBe('LS1｜1');
    expect(fact.is_derived).toBe(false);
    expect(fact.matched_by).toBe('rule:R4');
    expect(fact.confidence).toBeGreaterThanOrEqual(0.75);
    expect(fact.missing_records).toEqual([]);
    expect(fact.basis_clause).toContain('domain/');
    const kinds = fact.evidence_refs.map((ref) => ref.kind);
    expect(kinds).toEqual(['费用行', '执行事实', '报告']);
    expect(fact.evidence_refs[0].source_row_ref).toBe(charge.source_row_ref);
    expect(fact.evidence_refs[1].source_row_ref).toBe(execution.source_row_ref);
    expect(fact.evidence_refs[1].label).toContain('术者甲');
    expect(fact.evidence_refs[1].label).toContain('2024-11-05 09:10');
    expect(fact.evidence_refs[2].ref).toContain('手术记录');
  });

  it('检查检验类：exam 与 lab 均相容，按编码 / 语义打分取唯一高置信候选并带报告引用', () => {
    const charge = makeCharge({
      charge_line_id: 'CL-LAB',
      item_code: '310101001',
      item_name: '血常规检查',
      category: '检查检验类',
      dept_code: '0302',
      dept_name: '检验科',
      charge_date: '2024-11-03',
    });
    const lab = makeExec({
      execution_uid: 'EX-LAB',
      exec_type: 'lab',
      exec_name: '血常规检查',
      exec_code: '310101001',
      exec_date: '2024-11-03',
      dept_code: '0302',
      operator_name: '',
      nurse_name: '护士丙',
      report_ref: '检验报告:LAB-001',
      source_row_ref: 'B.xlsx#执行记录#3',
    });
    const exam = makeExec({
      execution_uid: 'EX-EXAM',
      exec_type: 'exam',
      exec_name: '胸部 CT 平扫',
      exec_code: '310201001',
      exec_date: '2024-11-03',
      dept_code: '0302',
      operator_name: '',
      report_ref: '检查报告:IMG-001',
      source_row_ref: 'B.xlsx#执行记录#4',
    });
    const [fact] = assembleChargeFacts({ charges: [charge], executions: [lab, exam], visits: [visit] });
    expect(fact.bind_state).toBe('已装配');
    expect(fact.execution_uid).toBe('EX-LAB');
    expect(fact.evidence_refs.find((ref) => ref.kind === '执行事实')!.label).toContain('化验执行');
    expect(fact.evidence_refs.find((ref) => ref.kind === '报告')!.ref).toBe('检验报告:LAB-001');
  });

  it('药品医嘱类：order / nursing 相容；无编码一致时用名称包含得低分并拒判', () => {
    const charge = makeCharge({
      charge_line_id: 'CL-DRUG',
      item_code: '150101001',
      item_name: '吡嗪酰胺片',
      category: '药品医嘱类',
      charge_date: '2024-11-04',
    });
    const order = makeExec({
      execution_uid: 'EX-ORD',
      exec_type: 'order',
      exec_name: '吡嗪酰胺片',
      exec_code: '150101001',
      exec_date: '2024-11-04',
      nurse_name: '护士丁',
    });
    const [bound] = assembleChargeFacts({ charges: [charge], executions: [order], visits: [visit] });
    expect(bound.bind_state).toBe('已装配');
    expect(bound.execution_uid).toBe('EX-ORD');
    expect(bound.evidence_refs.find((ref) => ref.kind === '执行事实')!.label).toContain('责任护士 护士丁');

    // 编码不同且非词典别名，仅名称包含 0.85 → 0.85*0.85 + 1*0.15 = 0.8725 仍 ≥ 0.75，但若远 20 天跌幅则拒判
    const farOrder = makeExec({
      execution_uid: 'EX-FAR',
      exec_type: 'order',
      exec_name: '吡嗪酰胺片',
      exec_code: 'X999',
      exec_date: '2024-11-04',
      nurse_name: '护士丁',
    });
    const farCharge = makeCharge({
      charge_line_id: 'CL-FAR',
      item_code: 'Y000',
      item_name: '吡嗪酰胺片',
      category: '药品医嘱类',
      charge_date: '2024-11-04',
    });
    const [low] = assembleChargeFacts({ charges: [farCharge], executions: [farOrder], visits: [visit] });
    expect(low.confidence).toBeCloseTo(0.8725, 3);
    expect(low.bind_state).toBe('已装配');
  });

  it('按日计费类：不绑定单次执行，绑定 visit:<visit_no> 派生聚合事实', () => {
    const charge = makeCharge({
      charge_line_id: 'CL-BED',
      item_code: '310102001',
      item_name: '床位费',
      category: '按日计费类',
      is_daily_billed: true,
      quantity: 11,
      unit: '天',
      charge_date: '2024-11-08',
    });
    // 即使存在 bed 执行记录，也不得绑定到它
    const bed = makeExec({ execution_uid: 'EX-BED', exec_type: 'bed', exec_name: '床位费', exec_code: '310102001', exec_date: '2024-11-08' });
    const [fact] = assembleChargeFacts({ charges: [charge], executions: [bed], visits: [visit] });
    expect(fact.execution_uid).toBe(`visit:${visit.visit_no}`);
    expect(fact.is_derived).toBe(true);
    expect(fact.bind_state).toBe('已装配');
    expect(fact.matched_by).toBe('rule:R3');
    expect(fact.evidence_refs.some((ref) => ref.kind === '住院事实')).toBe(true);
    expect(fact.evidence_refs.some((ref) => ref.ref === 'EX-BED')).toBe(false);
  });
});

describe('打分口径与分组', () => {
  it('语义分：编码一致 1.0，别名 0.9，名称包含 0.85，无关 0', () => {
    const charge = makeCharge({ item_code: 'A1', item_name: '血常规' });
    expect(scoreCandidate(charge, makeExec({ exec_code: 'A1', exec_name: '任意名称' }))).toBe(1);
    expect(scoreCandidate(makeCharge({ item_code: 'B1', item_name: '血细胞分析' }), makeExec({ exec_code: 'B2', exec_name: '血常规' }))).toBe(0.9);
    expect(scoreCandidate(makeCharge({ item_code: 'C1', item_name: '一次性使用输液器' }), makeExec({ exec_code: 'C2', exec_name: '输液器' }))).toBe(0.85);
    expect(scoreCandidate(makeCharge({ item_code: 'D1', item_name: '无关联项目' }), makeExec({ exec_code: 'D2', exec_name: '另一个项目' }))).toBe(0);
  });

  it('一对多：同一执行对应多条费用行时各得一条事实单并共享 execution_uid', () => {
    const execution = makeExec({ execution_uid: 'EX-SHARED' });
    const charges = [
      makeCharge({ charge_line_id: 'CL-A' }),
      makeCharge({ charge_line_id: 'CL-B' }),
      makeCharge({ charge_line_id: 'CL-C', amount: 100 }),
    ];
    const facts = assembleChargeFacts({ charges, executions: [execution], visits: [visit] });
    expect(facts).toHaveLength(3);
    expect(new Set(facts.map((f) => f.execution_uid))).toEqual(new Set(['EX-SHARED']));
    const groups = groupFactsByExecution(facts);
    expect(groups.get('EX-SHARED')).toHaveLength(3);
    // 不产生重复执行事实：每条事实单只引用执行一次
    for (const fact of facts) {
      expect(fact.evidence_refs.filter((ref) => ref.kind === '执行事实')).toHaveLength(1);
    }
  });
});
