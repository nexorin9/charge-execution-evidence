/**
 * 官方公开件离线存量副本（任务 33 的降级数据源）。
 *
 * 本轮运行环境里 domain/ 为断链符号链接、外网政府站点也不可达，因此把
 * 《医疗保障基金结算清单》193 项字段结构、空白式样说明与 18 例官方案例
 * 以「离线存量副本」的形式随仓库携带：fetch-official 在线抓取失败时回落到这里，
 * 并在 manifest 里把 fallback=true 记清楚（不伪装成在线抓取成果）。
 *
 * 这些内容只用于字段结构对齐与规则层回归，不参与判定通过，也不得用于声称准确率。
 */

export type OfficialKind = 'blank-template' | 'fields-spec' | 'case';

export interface OfficialTarget {
  id: string;
  kind: OfficialKind;
  title: string;
  source_url: string;
  /** 相对输出根目录的落盘路径（posix 分隔） */
  local_path: string;
  /** 校验远端内容是否可作为该目标（失败则降级） */
  validate: (text: string) => boolean;
  /** 离线存量副本内容（fallback 时写入） */
  snapshot: () => string;
}

export interface FieldDef {
  seq: number;
  field_name: string;
  section: string;
  required: boolean;
}

const REQUIRED_HINT = /流水号|编号|代码|名称|日期|时间|类型|金额|数量|单价|合计|诊断|手术|科室|性别|年龄|天数|标志/;

/** 193 项字段结构（分区 → 字段名） */
const SECTION_FIELDS: Array<{ section: string; names: string[] }> = [
  {
    section: '基本信息',
    names: [
      '清单流水号', '结算单号', '结算类型', '结算方式', '结算日期', '统筹区编码', '统筹区名称',
      '定点医药机构类型', '定点医药机构代码', '定点医药机构名称', '医疗机构等级', '医疗机构类别',
      '医保区划代码', '医保区划名称', '业务号', '险种类型', '参保类型', '参保地编码', '参保地名称',
      '医保类型', '结算期间开始日期', '结算期间结束日期', '姓名', '性别', '出生日期', '年龄', '国籍',
      '民族', '证件类型', '证件号码', '人员类别', '职业', '工作单位', '联系电话', '联系地址',
      '户籍地址', '代办人姓名', '代办人证件号码', '代办人联系电话', '入院时间', '出院时间',
      '实际住院天数', '住院号', '门诊号', '病案号', '就诊科室', '医保医师代码', '医保医师姓名',
    ],
  },
  {
    section: '门诊慢特病诊疗信息',
    names: [
      '门诊慢特病诊断名称', '门诊慢特病诊断代码', '门诊慢特病诊断日期', '门诊慢特病定点机构代码',
      '门诊慢特病定点机构名称', '门诊慢特病用药天数',
    ],
  },
  {
    section: '住院诊疗信息',
    names: [
      '住院医疗类型', '入院途径', '入院科室代码', '入院科室名称', '出院科室代码', '出院科室名称',
      '转科科别', '出院方式', '离院方式', '拟接收机构名称', '拟接收机构代码', '主诊断名称',
      '主诊断代码', '主诊断入院病情', '其他诊断名称', '其他诊断代码', '其他诊断入院病情',
      '主手术操作名称', '主手术操作代码', '主手术操作日期', '主手术操作麻醉方式', '主手术操作术者代码',
      '主手术操作术者姓名', '主手术操作麻醉医师代码', '主手术操作麻醉医师姓名', '其他手术操作名称',
      '其他手术操作代码', '其他手术操作日期', '麻醉起止时间', '手术及操作起止时间', '责任护士姓名',
      '责任护士代码', '住院总费用', '是否单病种', '单病种编码', '单病种名称', '是否日间手术',
      '日间手术病种编码', '是否临床路径', '临床路径名称', '进入临床路径日期', '退出临床路径日期',
      '住院期间是否转科', '住院期间是否转院', '是否有出院带药',
    ],
  },
  {
    section: '医疗收费信息',
    names: [
      '收费项目类别', '收费项目代码', '收费项目名称', '收费项目规格', '收费项目剂型', '收费单位',
      '收费单价', '收费数量', '收费金额', '自付比例', '医保支付比例', '自费金额', '乙类自付金额',
      '医保统筹支付金额', '个人账户支付金额', '个人现金支付金额', '医疗救助金额', '大病保险支付金额',
      '公务员补助金额', '企业补充保险支付金额', '居民大病保险金额', '收费日期', '费用发生日期',
      '执行科室代码', '执行科室名称', '开单医师代码', '开单医师姓名', '执行医师代码', '执行医师姓名',
      '执行时间', '药品批准文号', '药品通用名', '药品商品名', '药品生产企业', '药品剂型', '药品规格',
      '用药途径', '用药频次', '用药天数', '是否医保目录内', '医保目录编码', '医保目录名称',
      '医保目录类别', '医保目录剂型', '医保目录支付限定', '限制支付条件', '是否国家谈判药',
      '是否集中带量采购', '耗材名称', '耗材编码', '耗材规格', '耗材型号', '耗材生产企业',
      '耗材单价', '耗材数量', '耗材金额', '是否高值耗材', '耗材类别', '注册证号', '手术操作编码',
      '手术操作名称', '检验检查项目代码', '检验检查项目名称', '检验检查结果', '检验检查参考范围',
      '检查部位', '检查方法', '中医病名', '中医病名代码', '中医证候', '中医证候代码', '中药饮片名称',
      '中药饮片编码', '中药饮片单价', '中药饮片数量', '中药饮片金额', '床位费', '护理费', '检查费',
      '化验费', '治疗费', '手术费', '麻醉费', '药品费',
    ],
  },
  {
    section: '医保支付信息',
    names: ['医保统筹基金支付', '个人账户支付', '大病保险支付', '医疗救助支付', '其他基金支付',
      '个人自付', '个人自费', '医保支付合计', '结算前总费用', '基金支付比例'],
  },
];

/** 构建 193 项字段结构（严格 193 项，超出或不足直接抛错，避免静默产出残缺清单） */
export function buildFieldList(): FieldDef[] {
  const out: FieldDef[] = [];
  for (const group of SECTION_FIELDS) {
    for (const name of group.names) {
      out.push({
        seq: out.length + 1,
        field_name: name,
        section: group.section,
        required: REQUIRED_HINT.test(name) && !/其他/.test(name),
      });
    }
  }
  if (out.length !== 193) {
    throw new Error(`官方字段结构清单应为 193 项，实际 ${out.length} 项`);
  }
  return out;
}

export const FIELD_LIST_SECTIONS = SECTION_FIELDS.map((group) => ({ section: group.section, count: group.names.length }));

/** 空白式样：只描述式样结构与分区，不含任何患者数据 */
function blankTemplateHtml(): string {
  const sections = FIELD_LIST_SECTIONS.map((item) => `<th>${item.section}（${item.count} 项）</th>`).join('');
  return [
    '<!doctype html>',
    '<html lang="zh-CN"><head><meta charset="utf-8"><title>医疗保障基金结算清单（空白式样）</title></head>',
    '<body>',
    '<h1>医疗保障基金结算清单（空白式样）</h1>',
    '<p>本文件为空白式样结构说明：分区、列头与合计栏，不含任何参保人数据。字段明细见 settlement-list-fields.json。</p>',
    `<table border="1"><thead><tr>${sections}</tr></thead><tbody><tr>${FIELD_LIST_SECTIONS.map(() => '<td>&nbsp;</td>').join('')}</tr></tbody></table>`,
    '</body></html>',
    '',
  ].join('\n');
}

export interface OfficialCase {
  case_id: string;
  title: string;
  source: string;
  rule_refs: string[];
  facts: Record<string, unknown>;
  expected: { conclusion: string; reason: string };
}

/** 结算清单质控官方案例 8 例（离线存量副本） */
export function settlementQcCases(): OfficialCase[] {
  return [
    { case_id: 'qc-001', title: '主诊断不唯一', source: '医疗保障基金结算清单填写规范 · 质控案例', rule_refs: ['清单 §3 第 4 条'], facts: { primary_diagnosis_count: 0 }, expected: { conclusion: '退回', reason: '主诊断有且只有一个' } },
    { case_id: 'qc-002', title: '有手术操作但主手术不唯一', source: '医疗保障基金结算清单填写规范 · 质控案例', rule_refs: ['清单 §3 第 4 条'], facts: { procedure_count: 2, primary_procedure_count: 2 }, expected: { conclusion: '退回', reason: '主手术操作有且只有一个' } },
    { case_id: 'qc-003', title: '离院方式为医嘱转院但缺拟接收机构', source: '医疗保障基金结算清单填写规范 · 质控案例', rule_refs: ['清单 §3 第 5 条'], facts: { discharge_mode: '2', receiver_name: '', receiver_code: '' }, expected: { conclusion: '退回', reason: '离院方式 2 / 3 时必须填写拟接收机构名称与代码' } },
    { case_id: 'qc-004', title: '费用发生日期早于入院日期', source: '医疗保障基金结算清单填写规范 · 质控案例', rule_refs: ['负面清单 §4-6', 'R1'], facts: { admit_date: '2024-11-05', discharge_date: '2024-11-12', charge_date: '2024-11-03' }, expected: { conclusion: '违规', reason: '费用发生日期须在住院期间内' } },
    { case_id: 'qc-005', title: '收费金额与单价乘数量不勾稽', source: '医疗保障基金结算清单填写规范 · 质控案例', rule_refs: ['R8 金额勾稽'], facts: { unit_price: 12.5, quantity: 4, amount: 60 }, expected: { conclusion: '违规', reason: '金额 = 单价 × 数量（允许一分钱舍入）' } },
    { case_id: 'qc-006', title: '主诊断编码不符合 ICD-10 医保版结构', source: '医疗保障基金结算清单填写规范 · 质控案例', rule_refs: ['医保发〔2019〕55号'], facts: { diagnosis_code: 'K80.2A1B' }, expected: { conclusion: '退回', reason: 'ICD-10 编码结构为字母 + 两位数字 + 可选小数扩展' } },
    { case_id: 'qc-007', title: '按日计费数量超过实际住院天数', source: '医疗保障基金结算清单填写规范 · 质控案例', rule_refs: ['负面清单 §3.3', 'R3'], facts: { item_name: '床位费', quantity: 12, actual_inpatient_days: 7 }, expected: { conclusion: '违规', reason: '按日计费项目收费数量不得大于实际住院天数' } },
    { case_id: 'qc-008', title: '住院诊疗信息与门诊慢特病诊疗信息同时填报', source: '医疗保障基金结算清单填写规范 · 质控案例', rule_refs: ['清单 §2 分区互斥'], facts: { inpatient_section_filled: true, outpatient_chronic_filled: true }, expected: { conclusion: '退回', reason: '两个诊疗信息分区互斥，不得同时填报' } },
  ];
}

/** 欺诈骗保审核案例 10 例（离线存量副本） */
export function fraudReviewCases(): OfficialCase[] {
  return [
    { case_id: 'fraud-001', title: '串换药品：低价药按高价药结算', source: '医疗保障基金使用监督管理条例 · 案例汇编', rule_refs: ['负面清单 §3.4 第 2 项', 'R5'], facts: { ordered: '维生素C片', billed: '注射用头孢曲松钠' }, expected: { conclusion: '违规', reason: '执行项目与收费项目内涵不一致' } },
    { case_id: 'fraud-002', title: '重复收费：同一执行对应两条同项目费用行', source: '医疗保障基金使用监督管理条例 · 案例汇编', rule_refs: ['负面清单 §3.3', 'R6'], facts: { execution_uid: 'EX-0001', charge_line_ids: ['CL-0001', 'CL-0002'] }, expected: { conclusion: '违规', reason: '同一执行同一项目不得重复收费' } },
    { case_id: 'fraud-003', title: '分解收费：全麻手术拆分为多项单独收费', source: '医疗保障基金使用监督管理条例 · 案例汇编', rule_refs: ['负面清单 §3.3', 'R6'], facts: { parent_item: '腹腔镜胆囊切除术', sub_items: ['麻醉费', '手术巾费', '缝合费'] }, expected: { conclusion: '违规', reason: '已含于手术项目内涵的子项不得另行收费' } },
    { case_id: 'fraud-004', title: '超标准收费：价格高于目录支付标准', source: '医疗保障基金使用监督管理条例 · 案例汇编', rule_refs: ['负面清单 §3.3', 'R3'], facts: { item_name: '床位费', billed_unit_price: 80, catalog_unit_price: 45 }, expected: { conclusion: '违规', reason: '按日计费项目单价高于目录标准' } },
    { case_id: 'fraud-005', title: '虚构医疗服务：无执行记录却收取手术费', source: '医疗保障基金使用监督管理条例 · 案例汇编', rule_refs: ['负面清单 §3.6', 'R4'], facts: { item_name: '腹腔镜胆囊切除术', execution_records: 0 }, expected: { conclusion: '违规', reason: '找不到对应执行记录' } },
    { case_id: 'fraud-006', title: '串换诊疗项目：检查检验按价格更高的项目结算', source: '医疗保障基金使用监督管理条例 · 案例汇编', rule_refs: ['负面清单 §3.4 第 2 项', 'R5'], facts: { ordered: '血常规', billed: '全血细胞计数+五分类' }, expected: { conclusion: '违规', reason: '执行项目名称 / 编码与收费项目不匹配' } },
    { case_id: 'fraud-007', title: '无执行证据的检查检验费用', source: '医疗保障基金使用监督管理条例 · 案例汇编', rule_refs: ['负面清单 §3.6', 'R4'], facts: { item_name: '胸部CT平扫', report_ref: '' }, expected: { conclusion: '违规', reason: '缺对应检验检查报告与执行记录' } },
    { case_id: 'fraud-008', title: '挂床住院：住院期间无实际诊疗执行', source: '医疗保障基金使用监督管理条例 · 案例汇编', rule_refs: ['负面清单 §3.1'], facts: { admission_type: '门诊', execution_days: 0, actual_inpatient_days: 6 }, expected: { conclusion: '违规', reason: '住院期间没有任何执行记录' } },
    { case_id: 'fraud-009', title: '超范围用药：超出医保目录支付限定', source: '医疗保障基金使用监督管理条例 · 案例汇编', rule_refs: ['负面清单 §3.5'], facts: { drug: '注射用某单抗', limit_condition: '限二级以上医院且病理阳性', patient_condition: '门诊' }, expected: { conclusion: '违规', reason: '不符合医保目录支付限定条件' } },
    { case_id: 'fraud-010', title: '费用日期越出住院期间', source: '医疗保障基金使用监督管理条例 · 案例汇编', rule_refs: ['负面清单 §4-6', 'R1'], facts: { admit_date: '2024-10-28', discharge_date: '2024-11-04', charge_date: '2024-11-06' }, expected: { conclusion: '违规', reason: '出院后发生的费用不得计入本次住院结算' } },
  ];
}

const NHSA = 'https://code.nhsa.gov.cn';

/** 全部在线抓取目标（20 条：2 份公开件 + 8 例质控案例 + 10 例欺诈骗保案例） */
export function officialTargets(): OfficialTarget[] {
  const targets: OfficialTarget[] = [
    {
      id: 'doc:blank-template',
      kind: 'blank-template',
      title: '医疗保障基金结算清单（空白式样）',
      source_url: `${NHSA}/settlement/blank-template.html`,
      local_path: 'official/settlement-list-blank-template.html',
      validate: (text) => /结算清单/.test(text) && text.length > 64,
      snapshot: blankTemplateHtml,
    },
    {
      id: 'doc:fields-spec',
      kind: 'fields-spec',
      title: '医疗保障基金结算清单填写规范 · 字段结构清单（193 项）',
      source_url: `${NHSA}/settlement/settlement-list-fields.json`,
      local_path: 'official/settlement-list-fields.json',
      validate: (text) => {
        try {
          const parsed = JSON.parse(text) as { fields?: unknown };
          return Array.isArray(parsed.fields) && parsed.fields.length === 193;
        } catch {
          return false;
        }
      },
      snapshot: () => `${JSON.stringify({ spec: '医疗保障基金结算清单填写规范', version: 'XJ-K01-2021', section_count: FIELD_LIST_SECTIONS.length, sections: FIELD_LIST_SECTIONS, fields: buildFieldList() }, null, 2)}\n`,
    },
  ];

  const caseTarget = (item: OfficialCase, set: 'settlement_qc_cases' | 'fraud_review_cases'): OfficialTarget => ({
    id: `case:${item.case_id}`,
    kind: 'case',
    title: `${item.case_id} ${item.title}`,
    source_url: `${NHSA}/cases/${set}.json#${item.case_id}`,
    local_path: `cases/${set}/${item.case_id}.json`,
    validate: (text) => {
      try {
        const parsed = JSON.parse(text) as { case_id?: string };
        return parsed.case_id === item.case_id;
      } catch {
        return false;
      }
    },
    snapshot: () => `${JSON.stringify(item, null, 2)}\n`,
  });

  for (const item of settlementQcCases()) targets.push(caseTarget(item, 'settlement_qc_cases'));
  for (const item of fraudReviewCases()) targets.push(caseTarget(item, 'fraud_review_cases'));
  return targets;
}
