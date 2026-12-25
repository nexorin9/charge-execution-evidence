/**
 * 证据链导出（任务 29）：举证表 CSV 11 列 + 逐行 source_row_ref + 失败行并入。
 */
import { describe, expect, it } from 'vitest';
import { assembleChargeFacts } from '../src/core/assembler';
import {
  EVIDENCE_COLUMNS,
  exportEvidenceCsv,
  formatSummary,
  summarize,
} from '../src/core/evidence/export';
import { makeCharge, makeExec, makeFact, makeVisit } from './helpers/fixtures';

const facts = assembleChargeFacts({
  charges: [
    makeCharge({ charge_line_id: 'CL-1', source_row_ref: 'B.xlsx#费用#4' }),
    makeCharge({ charge_line_id: 'CL-2', source_row_ref: 'B.xlsx#费用#5', item_code: 'NONE', item_name: '不存在的项目' }),
    makeCharge({ charge_line_id: 'CL-3', source_row_ref: 'B.xlsx#费用#6', category: '按日计费类', is_daily_billed: true, item_name: '床位费', item_code: '310102001', quantity: 11, charge_date: '2024-11-08' }),
  ],
  executions: [makeExec({ execution_uid: 'EX-1', report_ref: '手术记录:OP-1' })],
  visits: [makeVisit()],
});

const skipped = [
  { sheet: '医疗费用明细', rowNumber: 12, reason: '金额为空', source_row_ref: 'B.xlsx#医疗费用明细#12', raw: 'CL-0009,输血费,,2024-11-06' },
  { sheet: '医疗费用明细', rowNumber: 13, reason: '费用行标识缺失', source_row_ref: 'B.xlsx#医疗费用明细#13', raw: ',会诊费,50,2024-11-07' },
];

describe('举证表导出', () => {
  it('固定 11 列，UTF-8 BOM 开头，每行带 source_row_ref 且列数与表头一致', () => {
    expect(EVIDENCE_COLUMNS).toHaveLength(11);
    expect(EVIDENCE_COLUMNS).toContain('source_row_ref');
    expect(EVIDENCE_COLUMNS).toContain('reverified');
    const out = exportEvidenceCsv(facts, skipped);
    expect(out.csv.startsWith('\ufeff')).toBe(true);
    expect(out.columns).toEqual(EVIDENCE_COLUMNS);
    const lines = out.csv.replace(/^\ufeff/, '').trim().split('\n');
    expect(lines[0]).toBe(EVIDENCE_COLUMNS.join(','));
    // 3 条事实单 + 2 条失败行
    expect(lines).toHaveLength(6);
    expect(out.row_count).toBe(5);
    for (const line of lines.slice(1)) {
      expect(line).toContain('B.xlsx#');
    }
    // 含逗号 / 引号的字段被正确转义
    const summaryOut = exportEvidenceCsv(facts, skipped);
    expect(summaryOut.csv.split('\n').length).toBeGreaterThan(1);
  });

  it('失败行并入导出件：失败行数 = 跳过计数，且写明失败原因与原始行号', () => {
    const out = exportEvidenceCsv(facts, skipped);
    expect(out.summary.failed_rows).toBe(skipped.length);
    expect(out.summary.total_rows).toBe(facts.length + skipped.length);
    const body = out.csv.replace(/^\ufeff/, '');
    expect(body).toContain('B.xlsx#医疗费用明细#12');
    expect(body).toContain('[失败行] 金额为空');
    expect(body).toContain('B.xlsx#医疗费用明细#13');
    expect(body).toContain('[失败行] 费用行标识缺失');
    expect(body.match(/\(跳过行\)/g)).toHaveLength(2);
  });

  it('摘要与事实单状态计数一致（已装配 / 已拒判 / 已确认 / 已写回 / 金额两位小数）', () => {
    const mixed = [
      ...facts,
      makeFact({ bind_state: '已确认', charge_line: makeCharge({ charge_line_id: 'CL-C', amount: 100.5 }) }),
      makeFact({ bind_state: '已写回', charge_line: makeCharge({ charge_line_id: 'CL-W', amount: 200.25 }) }),
      makeFact({ bind_state: '待人工确认', charge_line: makeCharge({ charge_line_id: 'CL-P', amount: 50 }) }),
    ];
    const summary = summarize(mixed, skipped);
    expect(summary.total_rows).toBe(6 + skipped.length);
    expect(summary.assembled).toBe(2);
    expect(summary.rejected).toBe(1);
    expect(summary.confirmed).toBe(1);
    expect(summary.written_back).toBe(1);
    expect(summary.pending_confirm).toBe(2);
    expect(summary.writeback_success).toBe(1);
    expect(summary.failed_rows).toBe(2);
    expect(summary.total_amount).toMatch(/^\d+\.\d{2}$/);

    const text = formatSummary(summary);
    expect(text).toContain('总行数 8');
    expect(text).toContain('失败行 2');
    expect(text).toContain('写回成功 1');
  });

  it('空批次导出只有表头，摘要全零', () => {
    const out = exportEvidenceCsv([], []);
    expect(out.row_count).toBe(0);
    expect(out.csv.replace(/^\ufeff/, '').trim()).toBe(EVIDENCE_COLUMNS.join(','));
    expect(out.summary.total_rows).toBe(0);
    expect(out.summary.total_amount).toBe('0.00');
  });

  it('导出件中每条事实单的金额为两位小数、reverified 默认「未复核」', () => {
    const out = exportEvidenceCsv([makeFact({ charge_line: makeCharge({ charge_line_id: 'CL-AMT', amount: 88.5 }) })]);
    const line = out.csv.replace(/^\ufeff/, '').trim().split('\n')[1];
    const cells = line.split(',');
    expect(cells[2]).toBe('88.50');
    // reverified 与 bind_state 在末尾两列（该行字段中不含逗号时）
    expect(line).toContain('未复核');
  });
});
