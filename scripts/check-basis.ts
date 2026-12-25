/**
 * 规则表依据锚点自检（任务 4 / 17）：`npm run basis -- --check`
 * 逐条核对 R1–R14：文件锚点（domain/ 内）、文号、条款、原文摘录、判定算子、可判定性、硬闸门、严重级、适用字段。
 * 缺任何一项即退出码 1，并列出缺哪一项（不靠文案自称「已覆盖」）。
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULES, RULE_IDS, basisClause } from '../src/core/rules';

export interface BasisRow {
  ruleId: string;
  title: string;
  ok: boolean;
  missing: string[];
  hardGate: boolean;
  determinability: string;
  basis: string;
}

export interface BasisReport {
  total: number;
  covered: number;
  coveragePct: number;
  missing: string[];
  rows: BasisRow[];
  lines: string[];
}

export function checkBasis(): BasisReport {
  const rows: BasisRow[] = [];
  const missingAll: string[] = [];
  for (const id of RULE_IDS) {
    const rule = RULES[id];
    const missing: string[] = [];
    if (!rule.title || rule.title.trim().length < 3) missing.push('标题');
    if (!rule.basis.file || !rule.basis.file.startsWith('domain/')) missing.push('依据文件（需在 domain/ 内）');
    if (!rule.basis.docNo || rule.basis.docNo.trim().length < 3) missing.push('文号 / 来源');
    if (!rule.basis.clause || rule.basis.clause.trim().length < 2) missing.push('条款定位');
    if (!rule.basis.quote || rule.basis.quote.trim().length < 8) missing.push('原文摘录');
    if (!rule.operator || rule.operator.trim().length < 3) missing.push('判定算子');
    if (rule.determinability !== '可判定' && rule.determinability !== '判不了') missing.push('可判定性');
    if (typeof rule.severity !== 'number' || rule.severity < 1) missing.push('严重级别');
    if (!Array.isArray(rule.applicableFields) || rule.applicableFields.length === 0) missing.push('适用字段');
    if (id === 'R1' || id === 'R2') {
      if (!rule.hardGate) missing.push('硬闸门标记');
    }
    if ((id === 'R13' || id === 'R14') && rule.determinability !== '判不了') missing.push('R13/R14 必须标「判不了」');
    if (missing.length > 0) missingAll.push(`${id}：${missing.join('、')}`);
    rows.push({
      ruleId: id,
      title: rule.title,
      ok: missing.length === 0,
      missing,
      hardGate: rule.hardGate,
      determinability: rule.determinability,
      basis: basisClause(id, false),
    });
  }
  const covered = rows.filter((row) => row.ok).length;
  const lines = [
    '规则表依据锚点自检（R1–R14）',
    '────────────────────────────────────────────',
    ...rows.map(
      (row) =>
        `[${row.ok ? '通过' : '缺失'}] ${row.ruleId} ${row.title}｜${row.determinability}${row.hardGate ? '｜硬闸门' : ''}｜${row.basis}`,
    ),
    '────────────────────────────────────────────',
    `规则总数 ${RULE_IDS.length} · 依据完整 ${covered} · 覆盖率 ${((covered / RULE_IDS.length) * 100).toFixed(0)}% · 缺依据条目 ${missingAll.length}`,
  ];
  return {
    total: RULE_IDS.length,
    covered,
    coveragePct: Math.round((covered / RULE_IDS.length) * 100),
    missing: missingAll,
    rows,
    lines,
  };
}

/** 额外核对：domain/ 依据路径在仓内是否可达（当前环境 domain 为断链符号链接时如实提示，不伪造可达） */
export function checkDomainReachability(root = process.cwd()): { reachable: number; total: number; unreachable: string[] } {
  const files = [...new Set(RULE_IDS.map((id) => RULES[id].basis.file))];
  const unreachable = files.filter((file) => !existsSync(resolve(root, file)));
  return { reachable: files.length - unreachable.length, total: files.length, unreachable };
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const report = checkBasis();
  for (const line of report.lines) process.stdout.write(`${line}\n`);
  const domain = checkDomainReachability();
  process.stdout.write(
    `[提示] domain/ 依据文件本机可达 ${domain.reachable}/${domain.total}${domain.unreachable.length > 0 ? `（断链：${domain.unreachable.join('、')}；条款原文已按 spec.md §4 内联在规则表中）` : ''}\n`,
  );
  process.exitCode = report.missing.length === 0 ? 0 : 1;
}
