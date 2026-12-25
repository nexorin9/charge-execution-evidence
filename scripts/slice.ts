/**
 * 端到端竖切入口：读投递目录 → 装配费用事实单 → 落 out/charge-facts.csv
 *
 * 用法：
 *   npm run slice -- --batch settlement_batch_001
 *   npm run slice -- --batch settlement_batch_001 --inbox ./settlement-inbox --out ./out
 */
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleChargeFacts } from '../src/core/assembler';
import { readDroppedFile, FileDropReadError } from '../src/adapters/file-drop/reader';
import type { ChargeFact } from '../src/core/types';

interface Args {
  batch: string;
  inbox: string;
  outDir: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    batch: 'settlement_batch_001',
    inbox: resolve(process.cwd(), 'settlement-inbox'),
    outDir: resolve(process.cwd(), 'out'),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === '--batch' && value) {
      args.batch = value;
      i += 1;
    } else if (key === '--inbox' && value) {
      args.inbox = resolve(value);
      i += 1;
    } else if (key === '--out' && value) {
      args.outDir = resolve(value);
      i += 1;
    }
  }
  return args;
}

/** 定位批次文件：投递目录优先，其次仓内存量样例 */
export function resolveBatchFile(batch: string, inbox: string): { path: string; origin: string } {
  const batchDir = join(inbox, batch);
  if (existsSync(batchDir) && statSync(batchDir).isDirectory()) {
    const files = readdirSync(batchDir).filter((name) => /\.(xlsx|csv)$/i.test(name));
    if (files.length > 0) {
      const preferred = files.find((name) => name.toLowerCase().endsWith('.xlsx')) ?? files[0];
      return { path: join(batchDir, preferred), origin: `投递目录 ${batchDir}` };
    }
  }
  const flat = join(inbox, `${batch}.xlsx`);
  if (existsSync(flat)) {
    return { path: flat, origin: `投递目录 ${inbox}` };
  }
  const sample = resolve(process.cwd(), 'tests', 'samples', `${batch}.xlsx`);
  if (existsSync(sample)) {
    return { path: sample, origin: '仓内存量样例（投递目录未就绪）' };
  }
  throw new FileDropReadError(
    'E_BATCH_NOT_FOUND',
    `批次 ${batch} 未就绪：投递目录 ${batchDir} 下没有 xlsx / csv`,
  );
}

/** 事实单 → CSV 行（字段顺序固定） */
export const FACT_COLUMNS = [
  'charge_line_id',
  'batch_no',
  'visit_no',
  'item_code',
  'item_name',
  'amount',
  'quantity',
  'unit',
  'charge_date',
  'dept_code',
  'dept_name',
  'category',
  'execution_uid',
  'bind_state',
  'confidence',
  'matched_by',
  'is_derived',
  'evidence_refs',
  'basis_clause',
  'source_row_ref',
  'missing_records',
] as const;

function csvCell(value: string | number): string {
  const text = String(value ?? '');
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** 事实单 → CSV 文本 */
export function factsToCsv(facts: ChargeFact[]): string {
  const header = FACT_COLUMNS.join(',');
  const lines = facts.map((fact) => {
    const charge = fact.charge_line;
    const cells: Record<string, string | number> = {
      charge_line_id: charge.charge_line_id,
      batch_no: charge.batch_no,
      visit_no: charge.visit_no,
      item_code: charge.item_code,
      item_name: charge.item_name,
      amount: charge.amount.toFixed(2),
      quantity: charge.quantity,
      unit: charge.unit,
      charge_date: charge.charge_date,
      dept_code: charge.dept_code,
      dept_name: charge.dept_name,
      category: charge.category,
      execution_uid: fact.execution_uid ?? '',
      bind_state: fact.bind_state,
      confidence: fact.confidence,
      matched_by: fact.matched_by,
      is_derived: fact.is_derived ? '是' : '否',
      evidence_refs: fact.evidence_refs
        .map((ref) => `${ref.kind}:${ref.ref}@${ref.source_row_ref}`)
        .join(' | '),
      basis_clause: fact.basis_clause,
      source_row_ref: charge.source_row_ref,
      missing_records: fact.missing_records.join(' | '),
    };
    return FACT_COLUMNS.map((column) => csvCell(cells[column])).join(',');
  });
  return [header, ...lines].join('\n') + '\n';
}

/** 被跳过的行 → CSV（失败行不得静默丢弃） */
export function rejectedToCsv(
  rejected: Array<{ sheet: string; rowNumber: number; reason: string; source_row_ref: string; raw: string }>,
): string {
  const header = 'sheet,row_number,reason,source_row_ref,raw';
  const lines = rejected.map((row) =>
    [row.sheet, row.rowNumber, row.reason, row.source_row_ref, row.raw]
      .map((cell) => csvCell(cell))
      .join(','),
  );
  return [header, ...lines].join('\n') + '\n';
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const { path, origin } = resolveBatchFile(args.batch, args.inbox);

  const read = readDroppedFile(path, args.batch);
  const facts = assembleChargeFacts({
    charges: read.chargeLines,
    executions: read.executions,
    visits: read.visits,
  });

  if (!existsSync(args.outDir)) {
    mkdirSync(args.outDir, { recursive: true });
  }
  const factsPath = join(args.outDir, 'charge-facts.csv');
  writeFileSync(factsPath, factsToCsv(facts), 'utf-8');
  const rejectedPath = join(args.outDir, 'rejected-rows.csv');
  writeFileSync(rejectedPath, rejectedToCsv(read.rejected), 'utf-8');

  const assembled = facts.filter((fact) => fact.bind_state === '已装配').length;
  const rejectedFacts = facts.filter((fact) => fact.bind_state === '已拒判').length;
  const daily = facts.filter((fact) => fact.is_derived).length;

  console.log(`批次      : ${args.batch}`);
  console.log(`源文件    : ${path}（${origin}）`);
  console.log(`编码      : ${read.encoding}`);
  console.log(
    `读入      : 费用行 ${read.chargeLines.length} / 执行记录 ${read.executions.length} / 住院登记 ${read.visits.length}`,
  );
  console.log(`装配      : 已装配 ${assembled}（其中按日计费派生 ${daily}）/ 已拒判 ${rejectedFacts}`);
  console.log(`失败行    : ${read.rejected.length}（见 ${rejectedPath}）`);
  console.log(`举证表    : ${factsPath}（${facts.length} 行）`);
  for (const table of read.tables) {
    console.log(
      `  表「${table.sheetName}」角色=${table.role} 表头行=${table.headerRowNumber} 数据行=${table.rows.length}`,
    );
  }
}

/** 直接以脚本方式运行时才执行（被测试 import 时不跑批） */
const isDirectRun =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main();
}
