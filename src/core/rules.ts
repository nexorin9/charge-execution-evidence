/**
 * 规则表 R1–R14（spec.md §4）。每条规则带依据（文件 + 文号 + 条款）、判定算子、
 * 可判定性与是否硬闸门。依据落在 domain/ 资产层（本环境 domain 符号链接不可达，
 * 条款文字按 spec.md §4 引用逐条誊录，文件路径与规范一致）。
 *
 * 硬约束：R1 / R2 是硬闸门，不过直接拒判，模型无权放行；
 * R13 / R14 显式标为「判不了」，只给候选与依据出处，不给结论。
 */

export type Determinability = '可判定' | '判不了';

export interface RuleBasis {
  /** domain/ 内的相对路径，可回查 */
  file: string;
  /** 文号（无文号的规则写来源文件全称） */
  docNo: string;
  /** 条款定位 */
  clause: string;
  /** 原文摘录 1–3 句 */
  quote: string;
}

export interface RuleDefinition {
  id: string;
  title: string;
  basis: RuleBasis;
  determinability: Determinability;
  operator: string;
  hardGate: boolean;
  /** 规则命中的严重级别（1 最高），用于规则冲突排序 */
  severity: number;
  /** 适用字段（字段缺失时该规则记 missing_field 并跳过） */
  applicableFields: string[];
}

const NEG_LIST = 'domain/rules/医保违规负面清单.md';
const FIELD_SPEC = 'domain/dictionaries/医保结算清单字段规范.md';
const CODING_RULE = 'domain/dictionaries/医保编码规则_ICD与药品.md';
const GROUPS_50 = 'domain/corpus/grouper/dip_notice_gov_2020_50.md';
const SETTLEMENT_38 = 'domain/corpus/settlement/settlement_list_jssp_2021_38.md';

/** 规则表（键为规则号） */
export const RULES: Record<string, RuleDefinition> = {
  R1: {
    id: 'R1',
    title: '费用发生日期在住院期间',
    basis: {
      file: NEG_LIST,
      docNo: '国务院令第735号（医疗保障基金使用监督管理条例）',
      clause: '§4 智能审核规则条目 第 6 条',
      quote: '费用日期不在住院期间：费用发生日期超出住院日期范围，或一次性补传费用明细',
    },
    determinability: '可判定',
    operator: 'charge_date ∈ [admit_date, discharge_date]',
    hardGate: true,
    severity: 1,
    applicableFields: ['charge_date', 'admit_date', 'discharge_date'],
  },
  R2: {
    id: 'R2',
    title: '执行科室一致',
    basis: {
      file: FIELD_SPEC,
      docNo: '国家医疗保障局《医疗保障基金结算清单填写规范》（医保办发〔2021〕34号修订）',
      clause: '§2 住院诊疗信息关键字段',
      quote: '手术及操作：名称 + 代码 + 日期 + 麻醉方式 + 术者/麻醉医师姓名与代码',
    },
    determinability: '可判定',
    operator: 'dept_code ∈ 执行科室集合',
    hardGate: true,
    severity: 1,
    applicableFields: ['dept_code', 'exec_dept_code'],
  },
  R3: {
    id: 'R3',
    title: '按日计费数量 ≤ 实际住院天数（按日计费不绑定单次执行）',
    basis: {
      file: NEG_LIST,
      docNo: '国务院令第735号（医疗保障基金使用监督管理条例）',
      clause: '§3.3 重复收费 / 超标准收费 / 分解项目收费',
      quote: '按日计费项目收费数量大于实际住院天数',
    },
    determinability: '可判定',
    operator: 'quantity ≤ actual_inpatient_days',
    hardGate: false,
    severity: 2,
    applicableFields: ['quantity', 'actual_inpatient_days', 'category'],
  },
  R4: {
    id: 'R4',
    title: '费用行 ↔ 执行事实存在对应',
    basis: {
      file: NEG_LIST,
      docNo: '国务院令第735号（医疗保障基金使用监督管理条例）',
      clause: '§3.6 虚构医疗服务项目常见表现',
      quote: '只下医嘱不做检查治疗；没有治疗设备而虚构项目收费；费用清单记录与医嘱或实际使用不符',
    },
    determinability: '可判定',
    operator: '执行候选集合命中（存在对应）',
    hardGate: false,
    severity: 3,
    applicableFields: ['item_code', 'item_name', 'exec_code', 'exec_name'],
  },
  R5: {
    id: 'R5',
    title: '串换项目（目录属性 + 语义比对）',
    basis: {
      file: NEG_LIST,
      docNo: '国务院令第735号（医疗保障基金使用监督管理条例）',
      clause: '§3.4 第 2 项',
      quote: '串换药品、医用耗材、诊疗项目和服务设施',
    },
    determinability: '可判定',
    operator: 'catalog_attr(charge) == catalog_attr(execution) 且名称内涵一致',
    hardGate: false,
    severity: 2,
    applicableFields: ['item_code', 'exec_code', 'category'],
  },
  R6: {
    id: 'R6',
    title: '重复 / 分解项目收费',
    basis: {
      file: NEG_LIST,
      docNo: '国务院令第735号（医疗保障基金使用监督管理条例）',
      clause: '§3.3 重复收费 / 超标准收费 / 分解项目收费',
      quote: '重复收费、分解项目收费：同一执行内同一收费项目重复计入或拆分内涵收费',
    },
    determinability: '可判定',
    operator: 'count(same item_code within same execution_uid) ≤ 1 且不在内涵拆分对中',
    hardGate: false,
    severity: 3,
    applicableFields: ['item_code', 'execution_uid'],
  },
  R7: {
    id: 'R7',
    title: '清单与 KC22 唯一标识',
    basis: {
      file: GROUPS_50,
      docNo: '医保办发〔2020〕50号',
      clause: '四、',
      quote: '要建立医疗保障基金结算清单和医疗服务明细信息表（KC22表）的唯一标识',
    },
    determinability: '可判定',
    operator: 'settlement_uid 与 kc22_uid 必填且批次内唯一',
    hardGate: false,
    severity: 2,
    applicableFields: ['settlement_uid', 'kc22_uid', 'charge_line_id'],
  },
  R8: {
    id: 'R8',
    title: '金额勾稽',
    basis: {
      file: SETTLEMENT_38,
      docNo: '苏医保办发〔2021〕38号（贯彻医保办发〔2021〕34号）',
      clause: '二、',
      quote: '金额合计 = 医保统筹基金支付 + 补充医疗保险支付 + 医疗救助支付 + 个人负担；个人负担 = 其他支付 + 个人支付',
    },
    determinability: '可判定',
    operator: '|total − Σfunds| ≤ 0.005 且 |personal − (other + self)| ≤ 0.005',
    hardGate: false,
    severity: 2,
    applicableFields: ['amount', 'funds'],
  },
  R9: {
    id: 'R9',
    title: '编码结构与字典映射（ICD-10 / ICD-9-CM-3 医保版）',
    basis: {
      file: CODING_RULE,
      docNo: '医保发〔2019〕55号',
      clause: '§1 / §5',
      quote: '医疗保障信息业务编码标准：编码结构（位数 / 字符集 / 章节归属）+ 字典映射 + 业务校验',
    },
    determinability: '可判定',
    operator: '结构合法 ∧ 字典存在（字典缺项标 unknown）∧ 类别归属一致',
    hardGate: false,
    severity: 3,
    applicableFields: ['exec_code', 'exec_name'],
  },
  R10: {
    id: 'R10',
    title: '名称与代码同时填报',
    basis: {
      file: FIELD_SPEC,
      docNo: '医保办发〔2021〕34号',
      clause: '§3 第 2 条',
      quote: '名称与代码须同时填报，不得只填其一或留空',
    },
    determinability: '可判定',
    operator: '非空配对：name 与 code 同为非空或同为空（业务要求非空）',
    hardGate: false,
    severity: 3,
    applicableFields: ['item_name', 'item_code'],
  },
  R11: {
    id: 'R11',
    title: '主诊断 / 主手术操作唯一性与离院方式联动',
    basis: {
      file: FIELD_SPEC,
      docNo: '医保办发〔2021〕34号',
      clause: '§3 第 4 条',
      quote: '主诊断有且只有一个；手术操作不为空时主手术操作有且只有一个；离院方式为 2 或 3 时拟接收机构名称与代码必填',
    },
    determinability: '可判定',
    operator: 'count(primary_diag)=1 ∧ (has_proc → count(primary_proc)=1) ∧ (discharge_mode ∈ {2,3} → 接收机构必填)',
    hardGate: false,
    severity: 2,
    applicableFields: ['discharge_mode', 'primary_diag', 'primary_proc'],
  },
  R12: {
    id: 'R12',
    title: '分区互斥（住院 vs 门诊慢特病）',
    basis: {
      file: FIELD_SPEC,
      docNo: '医保办发〔2021〕34号',
      clause: '§3',
      quote: '住院患者不填门诊慢特病诊疗信息，门诊慢特病患者不填住院诊疗信息',
    },
    determinability: '可判定',
    operator: 'partition ∈ {住院, 门诊慢特病} 且两区字段不得同时填报',
    hardGate: false,
    severity: 2,
    applicableFields: ['partition'],
  },
  R13: {
    id: 'R13',
    title: '项目内涵等价（甲是否已含乙）',
    basis: {
      file: NEG_LIST,
      docNo: '无全国统一逐项对照表（各统筹区现行医疗服务价格项目规范）',
      clause: '§3.4 串换项目相关条目',
      quote: '医疗服务项目内涵以本统筹区现行医疗服务价格项目规范为准，无可判定与否的逐项对照表',
    },
    determinability: '判不了',
    operator: '只给候选对 + 依据出处，结论留空（undecidable）',
    hardGate: false,
    severity: 5,
    applicableFields: ['item_name', 'exec_name'],
  },
  R14: {
    id: 'R14',
    title: '跨统筹区细则差异',
    basis: {
      file: NEG_LIST,
      docNo: '各统筹区现行细则（文件头注明差异）',
      clause: '文件头',
      quote: '各统筹区细则有差异，以本统筹区口径为准',
    },
    determinability: '判不了',
    operator: '只标注依据出处与「以本统筹区口径为准」，不给判定结论',
    hardGate: false,
    severity: 5,
    applicableFields: ['dept_code'],
  },
};

/** 全部规则号（顺序固定） */
export const RULE_IDS = Object.keys(RULES);

/** 规则依据的机读字符串：文件 + 文号 + 条款（+ 原文摘录） */
export function basisClause(ruleId: string, withQuote = true): string {
  const rule = RULES[ruleId];
  if (!rule) {
    throw new Error(`未知规则号：${ruleId}`);
  }
  const head = `${rule.basis.file}｜文号 ${rule.basis.docNo}｜条款 ${rule.basis.clause}`;
  return withQuote ? `${head}｜原文「${rule.basis.quote}」` : head;
}

/** 多个规则依据拼接（按规则号顺序，去重） */
export function basisClauses(ruleIds: string[]): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const id of ruleIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    parts.push(basisClause(id));
  }
  return parts.join('；');
}

/** 按日计费项目的判定口径：床位费 / 护理费 / 监护费等不绑定单次执行 */
export const DAILY_BILLED_CATEGORY = '按日计费类';

/** 拒判时缺哪份记录（用于临床科室补录清单） */
export const MISSING_EXECUTION_RECORD = '执行记录（手术及操作 / 检查检验 / 医嘱执行）';
export const MISSING_VISIT_FACT = '住院登记（入院日期 / 出院日期 / 实际住院天数）';
export const MISSING_DEPT_MATCH = '执行科室一致的执行记录';
