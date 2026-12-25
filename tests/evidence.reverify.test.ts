/**
 * 引用链防伪：原始行号回读复核器（任务 27）。
 * 除构造行外，另用真实样例 tests/samples/settlement_batch_002.csv 做回读比对。
 */
import { describe, expect, it } from 'vitest';
import { readDroppedFile } from '../src/adapters/file-drop/reader';
import { assembleChargeFacts } from '../src/core/assembler';
import { exportEvidenceCsv } from '../src/core/evidence/export';
import { reverifyFact, reverifyFacts, type RowLookup } from '../src/core/evidence/reverify';
import { resolve } from 'node:path';
import { makeCharge, makeFact } from './helpers/fixtures';

const fact = makeFact({
  charge_line: makeCharge({
    charge_line_id: 'CL-1',
    item_name: '腹腔镜胆囊切除术',
    amount: 4200,
    charge_date: '2024-11-05',
    dept_code: '0301',
    source_row_ref: 'batch.xlsx#费用明细#4',
  }),
});

const goodRow = {
  charge_line_id: 'CL-1',
  item_name: '腹腔镜胆囊切除术',
  amount: '4200.00',
  charge_date: '2024-11-05',
  dept_code: '0301',
};

const lookupWith = (values: Record<string, string> | null, decodeError?: string): RowLookup => (ref) =>
  ref === 'batch.xlsx#费用明细#4' ? { values: values ?? {}, decodeError } : null;

describe('原始行回读复核', () => {
  it('逐字段一致 → OK，checked_fields=5', () => {
    const result = reverifyFact(fact, lookupWith(goodRow));
    expect(result.ok).toBe(true);
    expect(result.code).toBe('OK');
    expect(result.checked_fields).toBe(5);
    expect(result.issues).toEqual([]);
    expect(result.charge_line_id).toBe('CL-1');
    expect(result.source_row_ref).toBe('batch.xlsx#费用明细#4');
  });

  it('数值 / 日期格式归一后等价（千分位金额、斜杠日期）仍判 OK', () => {
    const result = reverifyFact(
      fact,
      lookupWith({ ...goodRow, amount: '4,200.0', charge_date: '2024/11/5' }),
    );
    expect(result.ok).toBe(true);
  });

  it('字段不匹配 → FIELD_MISMATCH 并逐项列出期望值与实际值', () => {
    const result = reverifyFact(fact, lookupWith({ ...goodRow, amount: '4100.00', item_name: '其他项目' }));
    expect(result.ok).toBe(false);
    expect(result.code).toBe('FIELD_MISMATCH');
    expect(result.issues.map((issue) => issue.field).sort()).toEqual(['amount', 'item_name']);
    const amountIssue = result.issues.find((issue) => issue.field === 'amount')!;
    expect(amountIssue.expected).toBe('4200.00');
    expect(amountIssue.actual).toBe('4100.00');
  });

  it('原始行缺字段 → FIELD_MISSING；整行不存在 → ROW_MISSING；解码失败 → ENCODING_ERROR', () => {
    const missing = reverifyFact(fact, lookupWith({ ...goodRow, dept_code: '' }));
    expect(missing.ok).toBe(false);
    expect(missing.code).toBe('FIELD_MISSING');
    expect(missing.issues[0].field).toBe('dept_code');

    const noRow = reverifyFact(fact, () => null);
    expect(noRow.ok).toBe(false);
    expect(noRow.code).toBe('ROW_MISSING');
    expect(noRow.checked_fields).toBe(0);

    const badEncoding = reverifyFact(fact, lookupWith(null, 'GB18030 解码失败'));
    expect(badEncoding.ok).toBe(false);
    expect(badEncoding.code).toBe('ENCODING_ERROR');
    expect(badEncoding.issues[0].actual).toContain('GB18030');
  });
});

describe('真实样例回读', () => {
  it('settlement_batch_001.xlsx 装配出的事实单按 source_row_ref 回读原始行逐字段一致', () => {
    const xlsxPath = resolve(process.cwd(), 'tests', 'samples', 'settlement_batch_001.xlsx');
    const read = readDroppedFile(xlsxPath, 'settlement_batch_001');
    const facts = assembleChargeFacts({ charges: read.chargeLines, executions: read.executions, visits: read.visits });
    expect(facts.length).toBe(8);

    // 从读取结果里取费用明细表的原始行，按 source_row_ref 的行号建立回读函数
    const table = read.tables.find((t) => t.role === 'charges')!;
    const col = table.columns;
    const lookup: RowLookup = (ref) => {
      const rowNo = Number(ref.split('#').pop());
      const row = table.rows.find((item) => item.rowNumber === rowNo);
      if (!row) return null;
      const values = row.values;
      return {
        values: {
          charge_line_id: values[col.charge_line_id] ?? '',
          item_name: values[col.item_name] ?? '',
          amount: values[col.amount] ?? '',
          charge_date: values[col.charge_date] ?? '',
          dept_code: values[col.dept_code] ?? '',
        },
      };
    };
    const results = reverifyFacts(facts, lookup);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(results.map((r) => r.code)).toEqual(facts.map(() => 'OK'));
    expect(results[0].checked_fields).toBe(5);

    // 篡改一条事实单金额后复核必失败，导出件 reverified 列显性标示
    const tampered = { ...facts[0], charge_line: { ...facts[0].charge_line, amount: 99999 } };
    const tamperedResult = reverifyFact(tampered, lookup);
    expect(tamperedResult.code).toBe('FIELD_MISMATCH');
    const okMap = new Map(results.map((result, index) => [facts[index].charge_line.charge_line_id, result]));
    const csv = exportEvidenceCsv(facts, [], okMap);
    expect(csv.csv).toContain(',是,');
    expect(csv.summary.total_rows).toBe(8);
    const badMap = new Map([[tampered.charge_line.charge_line_id, tamperedResult]]);
    const tamperedCsv = exportEvidenceCsv([tampered], [], badMap);
    expect(tamperedCsv.csv).toContain('否（FIELD_MISMATCH）');
  });

  it('settlement_batch_002.csv 缺 charge_date 列：读取按 E_MISSING_COLUMN 报错，不产出可装配事实', () => {
    const csvPath = resolve(process.cwd(), 'tests', 'samples', 'settlement_batch_002.csv');
    expect(() => readDroppedFile(csvPath, 'settlement_batch_002')).toThrowError(/缺.*charge_date|缺少必填列/);
  });
});
