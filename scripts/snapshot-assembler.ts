/**
 * 装配快照（任务 7）：四类 handler 各取一条代表样例，经确定性装配内核后落 reports/。
 * 目的：人工可逐字段核对「费用行 → 费用事实单 + 引用链」的形状（execution_uid / evidence_refs /
 * is_derived / bind_state / basis_clause / source_row_ref），快照本身是真实内核输出，不手写。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleChargeFacts } from '../src/core/assembler';
import type { ChargeFact, ChargeLine, ExecutionRecord, VisitFact } from '../src/core/types';
import { makeCharge, makeExec, makeVisit } from '../tests/helpers/fixtures';

export interface SnapshotEntry {
  category: string;
  label: string;
  fact: ChargeFact;
}

export function buildAssemblerSnapshots(): SnapshotEntry[] {
  const visit = makeVisit();
  const pick = (charges: ChargeLine[], executions: ExecutionRecord[], visits: VisitFact[]): ChargeFact => {
    const [fact] = assembleChargeFacts({ charges, executions, visits });
    if (!fact) throw new Error('装配内核未返回事实单');
    return fact;
  };

  const surgery = pick(
    [makeCharge({ charge_line_id: 'SNAP-SURG', item_code: '330103001', item_name: '腹腔镜胆囊切除术', category: '手术类' })],
    [makeExec({ execution_uid: 'SNAP-EX-SURG', exec_type: 'surgery' })],
    [visit],
  );
  const exam = pick(
    [makeCharge({ charge_line_id: 'SNAP-EXAM', item_code: '310101001', item_name: '血常规检查', category: '检查检验类', dept_code: '0302', dept_name: '检验科', charge_date: '2024-11-03' })],
    [makeExec({ execution_uid: 'SNAP-EX-LAB', exec_type: 'lab', exec_name: '血常规检查', exec_code: '310101001', exec_date: '2024-11-03', dept_code: '0302', operator_name: '', nurse_name: '护士丙', report_ref: '检验报告:LAB-001', source_row_ref: 'snapshot.xlsx#执行记录#3' })],
    [visit],
  );
  const order = pick(
    [makeCharge({ charge_line_id: 'SNAP-ORDER', item_code: '150101001', item_name: '吡嗪酰胺片', category: '药品医嘱类', charge_date: '2024-11-04' })],
    [makeExec({ execution_uid: 'SNAP-EX-ORD', exec_type: 'order', exec_name: '吡嗪酰胺片', exec_code: '150101001', exec_date: '2024-11-04', nurse_name: '护士丁' })],
    [visit],
  );
  const daily = pick(
    [makeCharge({ charge_line_id: 'SNAP-DAILY', item_code: '310102001', item_name: '床位费', category: '按日计费类', is_daily_billed: true, quantity: 11, unit: '天', charge_date: '2024-11-08' })],
    [],
    [visit],
  );

  return [
    { category: '手术类', label: '绑定 surgery 执行：执行事实 + 报告引用', fact: surgery },
    { category: '检查检验类', label: 'lab 执行：科室一致 + 检验报告引用', fact: exam },
    { category: '药品医嘱类', label: 'order 执行：责任护士 + 医嘱执行引用', fact: order },
    { category: '按日计费类', label: '绑定 visit:<住院号> 派生聚合事实，不引用单次执行', fact: daily },
  ];
}

function toMarkdown(entries: SnapshotEntry[]): string {
  const lines: string[] = [];
  lines.push('# 装配内核四类快照（reports/assembler-snapshots）');
  lines.push('');
  lines.push('> 由 `npm run snapshot:assembler` 调真实 `assembleChargeFacts` 产出，快照不是手写。');
  lines.push('');
  for (const entry of entries) {
    const f = entry.fact;
    lines.push(`## ${entry.category}：${entry.label}`);
    lines.push('');
    lines.push('| 字段 | 值 |');
    lines.push('|------|----|');
    lines.push(`| charge_line_id | ${f.charge_line.charge_line_id} |`);
    lines.push(`| bind_state | ${f.bind_state} |`);
    lines.push(`| execution_uid | ${f.execution_uid} |`);
    lines.push(`| matched_by | ${f.matched_by} |`);
    lines.push(`| confidence | ${f.confidence} |`);
    lines.push(`| is_derived | ${f.is_derived ? '是' : '否'} |`);
    lines.push(`| source_row_ref | ${f.charge_line.source_row_ref} |`);
    lines.push(`| missing_records | ${f.missing_records.length === 0 ? '无' : f.missing_records.join('；')} |`);
    lines.push('');
    lines.push('引用链：');
    f.evidence_refs.forEach((ref, i) => lines.push(`${i + 1}. [${ref.kind}] ${ref.ref} · 原文 ${ref.source_row_ref}${ref.label ? ` · ${ref.label}` : ''}`));
    lines.push('');
  }
  return lines.join('\n');
}

export function runSnapshotAssembler(root: string): { jsonPath: string; mdPath: string; entries: SnapshotEntry[] } {
  const entries = buildAssemblerSnapshots();
  const dir = resolve(root, 'reports');
  mkdirSync(dir, { recursive: true });
  const jsonPath = resolve(dir, 'assembler-snapshots.json');
  const mdPath = resolve(dir, 'assembler-snapshots.md');
  writeFileSync(jsonPath, `${JSON.stringify({ generated_from: 'assembleChargeFacts', entries }, null, 2)}\n`, 'utf8');
  writeFileSync(mdPath, `${toMarkdown(entries)}\n`, 'utf8');
  return { jsonPath, mdPath, entries };
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const result = runSnapshotAssembler(process.cwd());
  for (const entry of result.entries) {
    process.stdout.write(`${entry.category}: ${entry.fact.bind_state} · execution_uid=${entry.fact.execution_uid} · 引用 ${entry.fact.evidence_refs.length} 条\n`);
  }
  process.stdout.write(`已写入 ${result.mdPath}\n`);
}
