/**
 * 端到端竖切回归：真实形态结算清单 → 费用事实单 → 可核对产物。
 *
 * 断言口径：
 *   1. 产出 out/charge-facts.csv，列齐、每行带依据锚点；
 *   2. 首行的 basis_clause 与 source_row_ref **能回读原始文件的那一行**；
 *   3. 三条拒判路径（R1 越界 / R3 超天数 / R4 无执行证据）都给出缺哪份记录；
 *   4. 脏行不静默丢：out/rejected-rows.csv 行数与跳过计数一致；
 *   5. GB18030 编码与缺列两种失败形态按预期报错。
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import XLSX from 'xlsx';
import { assembleChargeFacts } from '../src/core/assembler';
import {
  decodeBytes,
  FileDropReadError,
  readDroppedFile,
  READ_ERROR,
} from '../src/adapters/file-drop/reader';
import { factsToCsv, rejectedToCsv } from '../scripts/slice';

const BATCH = 'settlement_batch_001';
const samplePath = resolve(process.cwd(), 'tests', 'samples', `${BATCH}.xlsx`);
const csvSamplePath = resolve(process.cwd(), 'tests', 'samples', 'settlement_batch_002.csv');

const read = readDroppedFile(samplePath, BATCH);
const facts = assembleChargeFacts({
  charges: read.chargeLines,
  executions: read.executions,
  visits: read.visits,
});

function parseSourceRowRef(ref: string): { file: string; sheet?: string; row: number } {
  const parts = ref.split('#');
  if (parts.length === 3) {
    return { file: parts[0], sheet: parts[1], row: Number(parts[2]) };
  }
  return { file: parts[0], row: Number(parts[1]) };
}

/** 按 source_row_ref 回到原始文件的原始行 */
function rereadOriginalRow(ref: string): string[] {
  const { file, sheet, row } = parseSourceRowRef(ref);
  const workbook = XLSX.readFile(resolve(process.cwd(), 'tests', 'samples', file), {
    cellDates: false,
  });
  const worksheet = workbook.Sheets[sheet ?? workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(worksheet, {
    header: 1,
    raw: false,
    defval: '',
  }) as string[][];
  return rows[row - 1] ?? [];
}

describe('端到端竖切：结算清单 → 费用事实单', () => {
  it('读出真实形态输入：多表头识别、合并单元格填充、脏行计数', () => {
    const chargeTable = read.tables.find((table) => table.role === 'charges');
    expect(chargeTable).toBeDefined();
    // 表头在第 3 行（前两行是标题行与分组表头行）
    expect(chargeTable!.headerRowNumber).toBe(3);
    expect(read.chargeLines).toHaveLength(8);
    expect(read.executions).toHaveLength(4);
    expect(read.visits).toHaveLength(2);
    // 脏行：金额为空 / 费用行标识缺失
    expect(read.rejected).toHaveLength(2);
    expect(read.rejected[0].reason).toContain('金额');
    expect(read.rejected[1].reason).toContain('费用行标识');
  });

  it('产出费用事实单：每行带 execution_uid / bind_state / basis_clause / source_row_ref', () => {
    expect(facts).toHaveLength(8);
    for (const fact of facts) {
      expect(fact.charge_line.source_row_ref).toMatch(/settlement_batch_001\.xlsx#/);
      expect(fact.basis_clause.length).toBeGreaterThan(0);
      expect(fact.basis_clause).toContain('domain/');
    }
    const csv = factsToCsv(facts);
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(9);
    expect(lines[0]).toContain('charge_line_id');
    expect(lines[0]).toContain('execution_uid');
    expect(lines[0]).toContain('basis_clause');
    expect(lines[0]).toContain('source_row_ref');
  });

  it('首行结论的依据锚点能回读原始行（不是写死的文案）', () => {
    const first = facts[0];
    expect(first.charge_line.charge_line_id).toBe('CL-0001');
    expect(first.bind_state).toBe('已装配');
    expect(first.execution_uid).toBe('LS2024110001｜1');

    // 依据带文件 + 文号 + 条款
    expect(first.basis_clause).toContain('domain/rules/医保违规负面清单.md');
    expect(first.basis_clause).toContain('domain/dictionaries/医保结算清单字段规范.md');
    expect(first.basis_clause).toContain('国务院令第735号');
    expect(first.basis_clause).toContain('§3.6');

    // source_row_ref 指向原始文件的第 4 行，该行的项目名与事实单一致
    const original = rereadOriginalRow(first.charge_line.source_row_ref);
    expect(original[4]).toBe(first.charge_line.item_name);
    expect(original[7]).toBe('4200');
    // 引用链里的执行事实也带可回读的原始行号
    const executionRef = first.evidence_refs.find((ref) => ref.kind === '执行事实');
    expect(executionRef).toBeDefined();
    const executionRow = rereadOriginalRow(executionRef!.source_row_ref);
    expect(executionRow[3]).toBe('腹腔镜胆囊切除术');
    expect(executionRow[4]).toBe('330103001');
  });

  it('R1 硬闸门：费用发生日期越出住院期间 → 拒判并说明缺什么', () => {
    const fact = facts.find((item) => item.charge_line.charge_line_id === 'CL-0008');
    expect(fact).toBeDefined();
    expect(fact!.bind_state).toBe('已拒判');
    expect(fact!.basis_clause).toContain('§4 智能审核规则条目 第 6 条');
    expect(fact!.missing_records.join()).toContain('不在住院期间');
  });

  it('R3 按日计费：数量超过实际住院天数 → 拒判并给出差额', () => {
    const fact = facts.find((item) => item.charge_line.charge_line_id === 'CL-0006');
    expect(fact).toBeDefined();
    expect(fact!.bind_state).toBe('已拒判');
    expect(fact!.basis_clause).toContain('§3.3');
    expect(fact!.basis_clause).toContain('按日计费项目收费数量大于实际住院天数');
    expect(fact!.missing_records.join()).toContain('实际住院 11 天');
  });

  it('按日计费不绑定单次执行：绑定住院期间聚合事实（派生事实）', () => {
    const fact = facts.find((item) => item.charge_line.charge_line_id === 'CL-0005');
    expect(fact).toBeDefined();
    expect(fact!.bind_state).toBe('已装配');
    expect(fact!.execution_uid).toBe('visit:V2024110001');
    expect(fact!.is_derived).toBe(true);
    expect(fact!.matched_by).toBe('rule:R3');
  });

  it('R4 无执行证据：拒判并列出缺哪份记录', () => {
    const fact = facts.find((item) => item.charge_line.charge_line_id === 'CL-0007');
    expect(fact).toBeDefined();
    expect(fact!.bind_state).toBe('已拒判');
    expect(fact!.missing_records.join()).toContain('执行记录');
  });

  it('失败行不静默丢弃：跳过计数与 rejected-rows.csv 行数一致', () => {
    // 不依赖预先生成的 out/：先把跳过行按同一序列化函数写成 CSV 校验
    const csv = rejectedToCsv(read.rejected);
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(read.rejected.length + 1);
    expect(lines[1]).toContain('医疗费用明细');
    expect(lines[1]).toContain('#12');
    // 若 out/rejected-rows.csv 存在（跑过 npm run slice / verify），落盘件行数必须与跳过计数一致
    const outFile = resolve(process.cwd(), 'out', 'rejected-rows.csv');
    if (existsSync(outFile)) {
      const onDisk = readFileSync(outFile, 'utf-8').trim().split('\n');
      expect(onDisk).toHaveLength(read.rejected.length + 1);
    }
  });

  it('GB18030 编码能被识别并解码出生僻字', () => {
    const decoded = decodeBytes(readFileSync(csvSamplePath));
    expect(decoded.encoding).toBe('gb18030');
    expect(decoded.text).toContain('欧阳𡈽');
  });

  it('缺列按错误码报错，不猜列名', () => {
    expect(() => readDroppedFile(csvSamplePath, 'settlement_batch_002')).toThrowError(
      FileDropReadError,
    );
    try {
      readDroppedFile(csvSamplePath, 'settlement_batch_002');
      expect.unreachable('应当抛出缺列错误');
    } catch (error) {
      expect((error as FileDropReadError).code).toBe(READ_ERROR.MISSING_COLUMN);
      expect((error as FileDropReadError).detail).toContain('charge_date');
    }
  });
});
