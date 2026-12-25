/**
 * 项目内涵映射表与候选生成（任务 22 / 40）。
 *
 * 同一件事在本院至少有几种写法（「手术费」「术中操作费」「手术操作费」），
 * 映射表把别名归到同一内涵键；候选生成按内涵键 + 时间窗 + 科室过滤。
 * R13「甲是否已含乙」判不了：只给候选对与依据出处，不给结论。
 *
 * 版本化：表头带版本号与生效范围，写回记录带所用版本。
 */
import type { ChargeCategory, ChargeLine, ExecutionRecord, VisitFact } from '../types';
import { basisClause } from '../rules';

export const LEXICON_VERSION = '2024.11-v1';
export const LEXICON_SCOPE = '全院统一口径（适配医保结算清单收费项目名 ↔ 医嘱 / 执行 / 报告名）';

export interface LexiconEntry {
  key: string;
  aliases: string[];
  category: ChargeCategory;
  basis: string;
  confidence: number;
}

const ENTRIES: LexiconEntry[] = [
  { key: '腹腔镜胆囊切除术', aliases: ['胆囊切除', 'LC', '腹腔镜胆囊摘除术', '胆囊摘除术'], category: '手术类', basis: '医疗服务价格项目规范 · 手术类', confidence: 0.95 },
  { key: '阑尾切除术', aliases: ['阑尾切除', '阑尾摘除术'], category: '手术类', basis: '医疗服务价格项目规范 · 手术类', confidence: 0.95 },
  { key: '经皮冠状动脉支架置入术', aliases: ['冠脉支架置入', 'PCI', '冠状动脉支架术'], category: '手术类', basis: '医疗服务价格项目规范 · 手术类', confidence: 0.92 },
  { key: '人工髋关节置换术', aliases: ['全髋置换', '髋关节置换', 'THA'], category: '手术类', basis: '医疗服务价格项目规范 · 手术类', confidence: 0.92 },
  { key: '甲状腺部分切除术', aliases: ['甲状腺次全切', '甲状腺切除'], category: '手术类', basis: '医疗服务价格项目规范 · 手术类', confidence: 0.9 },
  { key: '胸部 CT 平扫', aliases: ['胸部CT', '胸部CT平扫', 'CT胸部平扫'], category: '检查检验类', basis: '医疗服务价格项目规范 · 影像检查', confidence: 0.95 },
  { key: '腹部彩超', aliases: ['腹部超声', '肝胆胰脾彩超', '腹部B超'], category: '检查检验类', basis: '医疗服务价格项目规范 · 超声检查', confidence: 0.93 },
  { key: '磁共振平扫', aliases: ['MRI平扫', '核磁平扫', 'MR平扫'], category: '检查检验类', basis: '医疗服务价格项目规范 · 影像检查', confidence: 0.93 },
  { key: '血常规', aliases: ['血细胞分析', '全血细胞计数', 'CBC'], category: '检查检验类', basis: '医疗服务价格项目规范 · 检验', confidence: 0.95 },
  { key: '肝功能检验', aliases: ['肝功能', '肝功八项', 'ALT/AST'], category: '检查检验类', basis: '医疗服务价格项目规范 · 检验', confidence: 0.9 },
  { key: '注射用头孢曲松钠', aliases: ['头孢曲松', '头孢曲松钠', '罗氏芬'], category: '药品医嘱类', basis: '医保药品目录 · 西药', confidence: 0.95 },
  { key: '氯化钠注射液', aliases: ['生理盐水', '0.9%氯化钠', '盐水'], category: '药品医嘱类', basis: '医保药品目录 · 西药', confidence: 0.93 },
  { key: '注射用奥美拉唑钠', aliases: ['奥美拉唑', '洛赛克'], category: '药品医嘱类', basis: '医保药品目录 · 西药', confidence: 0.93 },
  { key: '静脉输液', aliases: ['输液', '静脉滴注', '静滴'], category: '药品医嘱类', basis: '医疗服务价格项目规范 · 治疗', confidence: 0.9 },
  { key: '床位费', aliases: ['普通病房床位费', '住院床位费'], category: '按日计费类', basis: '医疗服务价格项目规范 · 床位', confidence: 0.98 },
  { key: '一级护理', aliases: ['护理费', 'I级护理', '一级护理费'], category: '按日计费类', basis: '医疗服务价格项目规范 · 护理', confidence: 0.95 },
  { key: '心电监护', aliases: ['监护费', '持续心电监护'], category: '按日计费类', basis: '医疗服务价格项目规范 · 监护', confidence: 0.95 },
];

function normalize(text: string): string {
  return text.replace(/[\s\u3000()（）]/g, '').toLowerCase();
}

/** 别名归并：名称（或代码命中）→ 内涵键 */
export function resolveIntensionKey(name: string): LexiconEntry | null {
  const norm = normalize(name);
  if (!norm) return null;
  for (const entry of ENTRIES) {
    if (normalize(entry.key) === norm) return entry;
    if (entry.aliases.some((alias) => normalize(alias) === norm)) return entry;
  }
  // 宽松包含：收费项目名带后缀（如「腹腔镜胆囊切除术（含耗材）」）
  for (const entry of ENTRIES) {
    if (norm.includes(normalize(entry.key))) return entry;
  }
  return null;
}

/** 名称语义分：编码一致 1.0；别名/内涵键一致 0.9；名称包含 0.85；无关联 0 */
export function semanticScore(charge: ChargeLine, execution: ExecutionRecord): number {
  if (charge.item_code && execution.exec_code && charge.item_code === execution.exec_code) {
    return 1;
  }
  const chargeKey = resolveIntensionKey(charge.item_name);
  const execKey = resolveIntensionKey(execution.exec_name);
  if (chargeKey && execKey && chargeKey.key === execKey.key) {
    return 0.9;
  }
  const name = normalize(charge.item_name);
  const execName = normalize(execution.exec_name);
  if (name && execName && (execName.includes(name) || name.includes(execName))) {
    return 0.85;
  }
  return 0;
}

export interface CandidateQuery {
  /** 时间窗：允许执行日期与费用日期的最大间隔天数（默认 30） */
  windowDays?: number;
  /** 科室过滤（默认取费用行 dept_code） */
  deptCode?: string;
}

/** 候选生成：同住院号 + 类型相容 + 住院期间 + 时间窗 + 科室；空候选与多候选均可表示 */
export function generateCandidates(
  charge: ChargeLine,
  executions: ExecutionRecord[],
  visit: VisitFact | undefined,
  allowedTypes: ExecutionRecord['exec_type'][],
  query: CandidateQuery = {},
): ExecutionRecord[] {
  if (!visit || charge.visit_no !== visit.visit_no) return [];
  const windowDays = query.windowDays ?? 30;
  const dept = query.deptCode ?? charge.dept_code;
  const chargeMs = Date.parse(`${charge.charge_date}T00:00:00+08:00`);
  return executions.filter((execution) => {
    if (execution.visit_no !== charge.visit_no) return false;
    if (!allowedTypes.includes(execution.exec_type)) return false;
    if (execution.exec_date < visit.admit_date || execution.exec_date > visit.discharge_date) return false;
    if (dept && execution.dept_code !== dept) return false;
    const execMs = Date.parse(`${execution.exec_date}T00:00:00+08:00`);
    if (Number.isNaN(execMs) || Number.isNaN(chargeMs)) return false;
    const days = Math.abs(execMs - chargeMs) / 86400000;
    return days <= windowDays;
  });
}

export interface InclusionResult {
  rule: 'R13';
  undecidable: true;
  conclusion: null;
  candidatePairs: Array<{ a: string; b: string }>;
  basis: string;
  note: string;
}

/** R13 内涵包含判断：判不了，只给候选对与依据出处 */
export function checkInclusion(a: string, b: string, alternatives: string[] = []): InclusionResult {
  const pairs = alternatives.length
    ? alternatives.map((alt) => ({ a, b: alt }))
    : [{ a, b }];
  return {
    rule: 'R13',
    undecidable: true,
    conclusion: null,
    candidatePairs: pairs,
    basis: basisClause('R13'),
    note: '项目内涵是否等价/包含无全国统一逐项对照表，以本统筹区现行价格项目规范为准；结论留空由人工裁定。',
  };
}

/** 映射表元信息（版本号可回查） */
export function lexiconMeta(): { version: string; scope: string; entries: number; keys: string[] } {
  return {
    version: LEXICON_VERSION,
    scope: LEXICON_SCOPE,
    entries: ENTRIES.length,
    keys: ENTRIES.map((entry) => entry.key),
  };
}

/** 全量映射表（只读快照） */
export function listLexicon(): LexiconEntry[] {
  return ENTRIES.map((entry) => ({ ...entry, aliases: [...entry.aliases] }));
}
