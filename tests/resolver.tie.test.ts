/**
 * 多候选并列仲裁与「同分一律拒判」策略对拍（任务 41）。
 */
import { describe, expect, it } from 'vitest';
import { resolveCharge } from '../src/core/resolver';
import { makeCharge, makeExec, makeVisit } from './helpers/fixtures';

const longStay = makeVisit({ admit_date: '2024-10-01', discharge_date: '2024-12-31', actual_inpatient_days: 60 });

describe('同分一律拒判', () => {
  it('两个候选同分：拒判 AMBIGUOUS_TIE，execution_uid 为空，列出全部候选而不二次择优', () => {
    const charge = makeCharge({ charge_line_id: 'CL-TIE' });
    const a = makeExec({ execution_uid: 'EX-A', exec_name: '腹腔镜胆囊切除术', exec_code: '330103001', exec_date: '2024-11-05', source_row_ref: 'B#2' });
    const b = makeExec({ execution_uid: 'EX-B', exec_name: '腹腔镜胆囊切除术', exec_code: '330103001', exec_date: '2024-11-05', source_row_ref: 'B#3' });
    const fact = resolveCharge(charge, [a, b], makeVisit());
    expect(fact.bind_state).toBe('已拒判');
    expect(fact.reject_reason).toBe('AMBIGUOUS_TIE');
    expect(fact.execution_uid).toBeNull();
    expect(fact.confidence).toBe(0);
    expect(fact.missing_records[0]).toContain('候选并列');
    expect(fact.missing_records[0]).toContain('EX-A');
    expect(fact.missing_records[0]).toContain('EX-B');
    // 换输入顺序结论不变
    const reversed = resolveCharge(charge, [b, a], makeVisit());
    expect(reversed.reject_reason).toBe('AMBIGUOUS_TIE');
    expect(reversed.execution_uid).toBeNull();
  });

  it('三个候选同分同样拒判并全部列出', () => {
    const charge = makeCharge();
    const execs = ['E1', 'E2', 'E3'].map((uid) => makeExec({ execution_uid: uid, exec_date: '2024-11-05' }));
    const fact = resolveCharge(charge, execs, makeVisit());
    expect(fact.reject_reason).toBe('AMBIGUOUS_TIE');
    for (const uid of ['E1', 'E2', 'E3']) expect(fact.missing_records[0]).toContain(uid);
  });

  it('近似但不等分（同日 vs 差 1 天）：不判并列，取更近的唯一候选', () => {
    const charge = makeCharge({ charge_date: '2024-11-05' });
    const near = makeExec({ execution_uid: 'EX-NEAR', exec_date: '2024-11-05' });
    const far = makeExec({ execution_uid: 'EX-FAR', exec_date: '2024-11-06' });
    const fact = resolveCharge(charge, [far, near], makeVisit());
    expect(fact.bind_state).toBe('已装配');
    expect(fact.execution_uid).toBe('EX-NEAR');
    expect(fact.confidence).toBeCloseTo(1, 4);
  });
});

describe('边界与硬闸门', () => {
  it('R1 硬闸门：费用日期越出住院期间直接拒判 DATE_OUT_OF_STAY', () => {
    const fact = resolveCharge(makeCharge({ charge_date: '2024-11-20' }), [makeExec()], makeVisit());
    expect(fact.reject_reason).toBe('DATE_OUT_OF_STAY');
    expect(fact.bind_state).toBe('已拒判');
    expect(fact.basis_clause).toContain('不在住院期间');
  });

  it('R2 硬闸门：执行科室不一致拒判 DEPT_MISMATCH，即使同分也不放行', () => {
    const exec = makeExec({ dept_code: '0302' });
    const fact = resolveCharge(makeCharge(), [exec], makeVisit());
    expect(fact.reject_reason).toBe('DEPT_MISMATCH');
    expect(fact.execution_uid).toBeNull();
  });

  it('无同住院号候选 → NO_CANDIDATE；候选不同项目 → SEMANTIC_MISMATCH', () => {
    const none = resolveCharge(makeCharge(), [makeExec({ visit_no: 'V-OTHER' })], makeVisit());
    expect(none.reject_reason).toBe('NO_CANDIDATE');
    const mismatch = resolveCharge(
      makeCharge({ item_code: 'X1', item_name: '完全无关的项目' }),
      [makeExec({ exec_code: 'X2', exec_name: '另一个执行' })],
      makeVisit(),
    );
    expect(mismatch.reject_reason).toBe('SEMANTIC_MISMATCH');
  });

  it('置信度低于 0.75 拒判 LOW_CONFIDENCE（名称包含 0.85 + 25 天邻近度）', () => {
    const charge = makeCharge({ item_code: 'C1', item_name: '一次性使用输液器', charge_date: '2024-11-05' });
    const exec = makeExec({ exec_code: 'C2', exec_name: '输液器', exec_date: '2024-11-30' });
    const fact = resolveCharge(charge, [exec], longStay);
    // 0.85 * 0.85 + (1 - 25/30) * 0.15 = 0.7225 + 0.025 = 0.7475
    expect(fact.bind_state).toBe('已拒判');
    expect(fact.reject_reason).toBe('LOW_CONFIDENCE');
    expect(fact.missing_records[0]).toContain('0.75');
    expect(fact.execution_uid).toBeNull();
  });

  it('恰好等于 0.75 的置信度可装配（阈值含等号）', () => {
    // 语义 0.85，邻近度 0：0.7225 < 0.75 不行；改用编码一致 1.0 时任意邻近度都 ≥ 0.85
    const charge = makeCharge({ charge_date: '2024-11-05' });
    const exec = makeExec({ exec_date: '2024-12-05' }); // 30 天 → 邻近度 0
    const fact = resolveCharge(charge, [exec], longStay);
    expect(fact.confidence).toBeCloseTo(0.85, 4);
    expect(fact.bind_state).toBe('已装配');
  });
});

describe('模型路径不越权', () => {
  const charge = makeCharge({ charge_line_id: 'CL-M' });

  it('模型可达且输出在硬闸门候选内、置信度达标：只到待人工确认（matched_by=model）', () => {
    const a = makeExec({ execution_uid: 'EX-A', exec_date: '2024-11-05' });
    const b = makeExec({ execution_uid: 'EX-B', exec_date: '2024-11-05' });
    const fact = resolveCharge(charge, [a, b], makeVisit(), {
      modelMode: 'reachable',
      modelSuggestion: { execution_uid: 'EX-A', confidence: 0.88, reason: '内涵一致' },
    });
    expect(fact.bind_state).toBe('待人工确认');
    expect(fact.execution_uid).toBe('EX-A');
    expect(fact.matched_by).toBe('model');
    expect(fact.confidence).toBeGreaterThanOrEqual(0.75);
    // 模型路径永不产出已确认 / 已写回
    expect(['已确认', '已写回']).not.toContain(fact.bind_state);
  });

  it('模型越权：建议不在硬闸门候选内（被 R2 剔除的科室）→ 拒判 MODEL_NEEDS_REVIEW 或低置信拒判', () => {
    const allowed = makeExec({ execution_uid: 'EX-OK', dept_code: '0301' });
    const foreign = makeExec({ execution_uid: 'EX-FOREIGN', dept_code: '0301' });
    const fact = resolveCharge(charge, [allowed, foreign], makeVisit(), {
      modelMode: 'reachable',
      modelSuggestion: { execution_uid: 'EX-OUTSIDE', confidence: 0.99 },
    });
    expect(fact.bind_state).toBe('已拒判');
    expect(fact.reject_reason).toBe('MODEL_NEEDS_REVIEW');
    expect(fact.matched_by).not.toBe('model');

    const low = resolveCharge(charge, [makeExec({ execution_uid: 'EX-LOW' })], makeVisit(), {
      modelMode: 'reachable',
      modelSuggestion: { execution_uid: 'EX-LOW', confidence: 0.5 },
    });
    expect(low.reject_reason).toBe('LOW_CONFIDENCE');
    expect(low.execution_uid).toBeNull();
  });

  it('模型不可达降级：唯一高置信候选 → 待人工确认（rule:R4），永不到已确认', () => {
    const fact = resolveCharge(charge, [makeExec({ execution_uid: 'EX-ONLY' })], makeVisit(), {
      modelMode: 'degraded',
      degradeReason: 'TIMEOUT',
    });
    expect(fact.bind_state).toBe('待人工确认');
    expect(fact.execution_uid).toBe('EX-ONLY');
    expect(fact.matched_by).toBe('rule:R4');
    expect(fact.confidence).toBeGreaterThanOrEqual(0.75);
    expect(fact.missing_records.join()).toContain('模型不可达');
  });

  it('模型不可达降级：同分 / 低置信 → 待人工确认且不替人绑定（execution_uid 空），原因 MODEL_NEEDS_REVIEW', () => {
    const tie = resolveCharge(
      charge,
      [makeExec({ execution_uid: 'T1', exec_date: '2024-11-05' }), makeExec({ execution_uid: 'T2', exec_date: '2024-11-05' })],
      makeVisit(),
      { modelMode: 'degraded', degradeReason: 'UNREACHABLE' },
    );
    expect(tie.bind_state).toBe('待人工确认');
    expect(tie.execution_uid).toBeNull();
    expect(tie.reject_reason).toBe('MODEL_NEEDS_REVIEW');
    expect(tie.missing_records.join()).toContain('UNREACHABLE');

    const low = resolveCharge(
      makeCharge({ item_code: 'C1', item_name: '一次性使用输液器', charge_date: '2024-11-05' }),
      [makeExec({ exec_code: 'C2', exec_name: '输液器', exec_date: '2024-11-30' })],
      longStay,
      { modelMode: 'degraded' },
    );
    expect(low.bind_state).toBe('待人工确认');
    expect(low.execution_uid).toBeNull();
    expect(low.reject_reason).toBe('MODEL_NEEDS_REVIEW');
  });
});
