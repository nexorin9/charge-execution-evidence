/**
 * 拒判边界与「缺哪份记录」清单生成（任务 26）。
 */
import { describe, expect, it } from 'vitest';
import { assembleChargeFacts } from '../src/core/assembler';
import {
  REJECT_REASON_META,
  buildMissingItems,
  describeTie,
  rejectionStats,
} from '../src/core/resolver/rejections';
import { makeCharge, makeExec, makeFact, makeVisit } from './helpers/fixtures';

const visit = makeVisit();
const exec = makeExec({ execution_uid: 'EX-1', dept_code: '0301' });

function rejectOf(charge: Parameters<typeof assembleChargeFacts>[0]['charges'][number], executions = [exec]) {
  return assembleChargeFacts({ charges: [charge], executions, visits: [visit] })[0];
}

describe('拒判原因码与字段级缺录清单', () => {
  const reasons = [
    'MISSING_VISIT_FACT',
    'DATE_OUT_OF_STAY',
    'NO_CANDIDATE',
    'DEPT_MISMATCH',
    'SEMANTIC_MISMATCH',
    'AMBIGUOUS_TIE',
    'LOW_CONFIDENCE',
    'DAILY_EXCEEDS_DAYS',
    'DAILY_ZERO_DAYS',
    'MODEL_NEEDS_REVIEW',
  ] as const;

  it('10 类拒判原因全部有中文标签 / 分组 / 字段级补录提示', () => {
    expect(Object.keys(REJECT_REASON_META).sort()).toEqual([...reasons].sort());
    for (const reason of reasons) {
      const meta = REJECT_REASON_META[reason];
      expect(meta.label.length).toBeGreaterThan(2);
      expect(meta.group.length).toBeGreaterThan(0);
      expect(meta.missingFields.length).toBeGreaterThan(0);
      for (const item of meta.missingFields) {
        expect(item.field.length).toBeGreaterThan(0);
        expect(item.system.length).toBeGreaterThan(0);
        expect(item.hint.length).toBeGreaterThan(3);
      }
    }
  });

  it('每条拒判事实单都带 reject_reason 与缺录清单，清单项可回查原始行号', () => {
    const cases = [
      rejectOf(makeCharge({ charge_line_id: 'R1', charge_date: '2024-11-20' })),
      rejectOf(makeCharge({ charge_line_id: 'R2', dept_code: '0999' })),
      rejectOf(makeCharge({ charge_line_id: 'R4', item_code: '000', item_name: '不存在的项目' })),
      rejectOf(makeCharge({ charge_line_id: 'R3', category: '按日计费类', is_daily_billed: true, quantity: 99, charge_date: '2024-11-08', item_name: '床位费' }), []),
      rejectOf(makeCharge({ charge_line_id: 'RVISIT', visit_no: 'V-NONE' })),
    ];
    expect(cases.map((f) => f.reject_reason)).toEqual(['DATE_OUT_OF_STAY', 'DEPT_MISMATCH', 'SEMANTIC_MISMATCH', 'DAILY_EXCEEDS_DAYS', 'MISSING_VISIT_FACT']);
    for (const fact of cases) {
      expect(fact.bind_state).toBe('已拒判');
      expect(fact.execution_uid).toBeNull();
      expect(fact.confidence).toBe(0);
      expect(fact.missing_records.length).toBeGreaterThan(0);
      const items = buildMissingItems(fact);
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        expect(item.source_row_ref).toBe(fact.charge_line.source_row_ref);
        expect(item.hint.length).toBeGreaterThan(3);
      }
    }
  });

  it('无候选（R4）缺的是执行记录；缺住院登记缺的是住院事实', () => {
    const noCandidate = rejectOf(makeCharge({ visit_no: 'V-TEST', item_code: 'X' }), []);
    expect(noCandidate.reject_reason).toBe('NO_CANDIDATE');
    expect(buildMissingItems(noCandidate)[0].system).toContain('执行记录');
    expect(noCandidate.missing_records[0]).toContain('执行记录');

    const noVisit = rejectOf(makeCharge({ visit_no: 'V-NONE' }));
    expect(noVisit.reject_reason).toBe('MISSING_VISIT_FACT');
    expect(buildMissingItems(noVisit)[0].system).toContain('住院');
  });

  it('按原因分组统计只计已拒判事实单', () => {
    const facts = [
      makeFact({ bind_state: '已装配', reject_reason: undefined }),
      makeFact({ bind_state: '已拒判', reject_reason: 'DATE_OUT_OF_STAY' }),
      makeFact({ bind_state: '已拒判', reject_reason: 'DATE_OUT_OF_STAY' }),
      makeFact({ bind_state: '已拒判', reject_reason: 'NO_CANDIDATE' }),
      makeFact({ bind_state: '已拒判', reject_reason: undefined }),
    ];
    expect(rejectionStats(facts)).toEqual({ DATE_OUT_OF_STAY: 2, NO_CANDIDATE: 2 });
  });

  it('并列候选文案列出全部候选（不替人挑）', () => {
    const text = describeTie([
      { execution_uid: 'EX-A', exec_name: 'A', exec_date: '2024-11-05', dept_code: '0301' },
      { execution_uid: 'EX-B', exec_name: 'B', exec_date: '2024-11-05', dept_code: '0301' },
    ]);
    expect(text).toContain('候选并列');
    expect(text).toContain('EX-A');
    expect(text).toContain('EX-B');
    expect(text).toContain('需人工指定');
  });
});
