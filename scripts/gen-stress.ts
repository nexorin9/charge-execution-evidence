/**
 * 合成压力集生成器（任务 34）：配置化、可重跑、确定性。
 *
 * 默认规模：20 批次 × 800 行 = 16000 条费用行 + 4000 条执行记录 + 2000 条住院事实。
 * 同一组参数（种子 / 批次数 / 每批行数 / 畸变率）两次生成逐字节一致。
 * 产物只用于压力与鲁棒性回归，**不参与任何通过判定**，不得用于声称准确率。
 *
 * 用法：npm run gen:stress [-- --batches 20 --rows 800 --seed 20261123 --out tests/stress]
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ChargeCategory, ChargeLine, ExecutionRecord, ExecType, VisitFact } from '../src/core/types';

export interface StressOptions {
  outDir: string;
  batches: number;
  rowsPerBatch: number;
  seed: number;
  now?: () => Date;
  /** 每批次生成的执行记录 / 住院事实数量 */
  executionsPerBatch?: number;
  visitsPerBatch?: number;
}

export type DistortionKey =
  | 'duplicate_row'
  | 'same_name_diff_exec'
  | 'one_to_many_candidates'
  | 'missing_exec_record'
  | 'date_out_of_stay'
  | 'gb18030_rare_char'
  | 'overlong_field'
  | 'empty_value';

export const DISTORTION_KEYS: DistortionKey[] = [
  'duplicate_row',
  'same_name_diff_exec',
  'one_to_many_candidates',
  'missing_exec_record',
  'date_out_of_stay',
  'gb18030_rare_char',
  'overlong_field',
  'empty_value',
];

export type DistortionCounts = Record<DistortionKey, number>;

export interface StressBatchFile {
  batch_no: string;
  seed: number;
  charges: ChargeLine[];
  executions: ExecutionRecord[];
  visits: VisitFact[];
  distortions: DistortionCounts;
}

export interface StressManifest {
  generator: string;
  generated_at: string;
  seed: number;
  scale: {
    batches: number;
    rows_per_batch: number;
    total_charge_rows: number;
    total_executions: number;
    total_visits: number;
  };
  categories: Record<ChargeCategory, number>;
  distortions: DistortionCounts;
  distortion_semantics: Record<DistortionKey, string>;
  batches: Array<{
    batch_no: string;
    file: string;
    rows: number;
    executions: number;
    visits: number;
    sha256: string;
    distortions: DistortionCounts;
  }>;
}

/** 确定性 PRNG（mulberry32） */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RARE_CHARS = ['龘', '犇', '骉', '羴', '猋', '鱻', '麤', '龑'];
const LONG_SUFFIX = '（含一次性使用无菌精密过滤输液器配套耗材及术中持续监测服务与术后随访）';

const CATEGORY_ITEMS: Record<ChargeCategory, Array<{ code: string; name: string; unit: string; price: number; execType: ExecType }>> = {
  手术类: [
    { code: 'C000', name: '腹腔镜胆囊切除术', unit: '次', price: 3200, execType: 'surgery' },
    { code: 'C010', name: '阑尾切除术', unit: '次', price: 1800, execType: 'surgery' },
    { code: 'C020', name: '甲状腺部分切除术', unit: '次', price: 2600, execType: 'surgery' },
  ],
  检查检验类: [
    { code: 'C101', name: '胸部CT平扫', unit: '次', price: 260, execType: 'exam' },
    { code: 'C102', name: '腹部彩色多普勒超声', unit: '次', price: 180, execType: 'exam' },
    { code: 'C103', name: '血常规', unit: '次', price: 28, execType: 'lab' },
    { code: 'C104', name: '肝功能全套', unit: '次', price: 96, execType: 'lab' },
  ],
  药品医嘱类: [
    { code: 'C201', name: '注射用头孢曲松钠', unit: '支', price: 36.5, execType: 'order' },
    { code: 'C202', name: '氯化钠注射液', unit: '瓶', price: 8.5, execType: 'order' },
    { code: 'C203', name: '吡嗪酰胺片', unit: '盒', price: 42, execType: 'order' },
  ],
  按日计费类: [
    { code: '310102001', name: '床位费', unit: '日', price: 45, execType: 'bed' },
    { code: '310103002', name: '一级护理', unit: '日', price: 22, execType: 'nursing' },
  ],
};

const DEPTS = [
  { code: 'D01', name: '普外科' },
  { code: 'D02', name: '消化内科' },
  { code: 'D03', name: '呼吸内科' },
  { code: 'D04', name: '检验科' },
  { code: 'D05', name: '影像科' },
];

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function addDays(date: string, days: number): string {
  const base = new Date(`${date}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

function emptyCounts(): DistortionCounts {
  return {
    duplicate_row: 0,
    same_name_diff_exec: 0,
    one_to_many_candidates: 0,
    missing_exec_record: 0,
    date_out_of_stay: 0,
    gb18030_rare_char: 0,
    overlong_field: 0,
    empty_value: 0,
  };
}

/** 生成单个批次（纯函数：同 seed + batchIndex 输出逐字节一致） */
export function generateStressBatch(batchIndex: number, options: Pick<StressOptions, 'batches' | 'rowsPerBatch' | 'seed'>): StressBatchFile {
  const rows = options.rowsPerBatch;
  const executionsPerBatch = Math.max(1, Math.round(rows / 4));
  const visitsPerBatch = Math.max(1, Math.round(rows / 8));
  const seed = (options.seed + batchIndex * 7919) >>> 0;
  const rand = mulberry32(seed);
  const batchNo = `STRESS_B${pad(batchIndex + 1, 3)}`;
  const fileTag = `stress_batch_${pad(batchIndex + 1, 3)}`;
  const distortions = emptyCounts();

  // 住院事实：每 8 条费用行对应一次住院
  const visits: VisitFact[] = Array.from({ length: visitsPerBatch }, (_, v) => {
    const admit = addDays('2024-11-01', v % 20);
    const days = 5 + (v % 9);
    const dept = DEPTS[v % DEPTS.length];
    return {
      visit_no: `V${pad(batchIndex * 1000 + v + 1, 6)}`,
      admit_date: admit,
      discharge_date: addDays(admit, days - 1),
      actual_inpatient_days: days,
      dept_code: dept.code,
      source_row_ref: `${fileTag}.xlsx#住院登记#${v + 2}`,
    };
  });

  // 执行记录：覆盖四类 exec_type
  const executionTypes: ExecType[] = ['surgery', 'exam', 'lab', 'order', 'nursing', 'bed'];
  const executions: ExecutionRecord[] = Array.from({ length: executionsPerBatch }, (_, e) => {
    const visit = visits[e % visits.length];
    const execType = executionTypes[e % executionTypes.length];
    const dept = DEPTS[(e + 1) % DEPTS.length];
    const execDate = addDays(visit.admit_date, e % Math.max(1, visit.actual_inpatient_days));
    const itemPool = execType === 'surgery' ? CATEGORY_ITEMS.手术类 : execType === 'bed' || execType === 'nursing' ? CATEGORY_ITEMS.按日计费类 : execType === 'order' ? CATEGORY_ITEMS.药品医嘱类 : CATEGORY_ITEMS.检查检验类;
    const item = itemPool[e % itemPool.length];
    const hour = 8 + (e % 9);
    return {
      execution_uid: `${batchNo}｜${pad(e + 1, 3)}`,
      visit_no: visit.visit_no,
      exec_type: execType,
      exec_name: item.name,
      exec_code: item.code,
      exec_date: execDate,
      anesthesia_start: execType === 'surgery' ? `${execDate} ${pad(hour, 2)}:00` : '',
      anesthesia_end: execType === 'surgery' ? `${execDate} ${pad(hour + 1, 2)}:30` : '',
      dept_code: execType === 'exam' || execType === 'lab' ? 'D05' : dept.code,
      operator_name: `医师${String.fromCharCode(65 + (e % 6))}`,
      operator_code: `DOC${pad(e % 12, 2)}`,
      anesthesiologist_name: execType === 'surgery' ? `麻醉师${String.fromCharCode(65 + (e % 4))}` : '',
      nurse_name: e % 3 === 0 ? `护士${String.fromCharCode(65 + (e % 5))}` : '',
      report_ref: execType === 'exam' || execType === 'lab' ? `检查报告:${fileTag}-${pad(e + 1, 4)}` : execType === 'surgery' ? `手术记录:${fileTag}-${pad(e + 1, 4)}` : '',
      source_row_ref: `${fileTag}.xlsx#执行记录#${e + 2}`,
    };
  });

  const charges: ChargeLine[] = Array.from({ length: rows }, (_, index) => {
    const bucket = index % 10;
    const category: ChargeCategory = bucket < 2 ? '手术类' : bucket < 5 ? '检查检验类' : bucket < 8 ? '药品医嘱类' : '按日计费类';
    const pool = CATEGORY_ITEMS[category];
    const item = pool[Math.floor(rand() * pool.length) % pool.length];
    const visit = visits[index % visits.length];
    const dept = DEPTS[Math.floor(rand() * DEPTS.length) % DEPTS.length];
    const quantity = category === '按日计费类' ? Math.min(visit.actual_inpatient_days, 1 + Math.floor(rand() * 8)) : 1 + Math.floor(rand() * 3);
    let chargeDate = addDays(visit.admit_date, Math.floor(rand() * visit.actual_inpatient_days));
    let itemName = item.name;
    let unit = item.unit;
    let deptName = dept.name;
    const amount = Math.round(item.price * quantity * 100) / 100;

    // 确定性畸变按行号规则注入（不依赖随机数，便于复现）
    if (index % 97 === 5) {
      chargeDate = addDays(visit.discharge_date, 3); // 费用日期越出住院期间
      distortions.date_out_of_stay += 1;
    }
    if (index % 83 === 7) {
      itemName = `${item.name}${RARE_CHARS[index % RARE_CHARS.length]}${RARE_CHARS[(index + 3) % RARE_CHARS.length]}`; // GB18030 生僻字
      distortions.gb18030_rare_char += 1;
    }
    if (index % 89 === 11) {
      itemName = `${item.name}${LONG_SUFFIX}${LONG_SUFFIX}${LONG_SUFFIX}${LONG_SUFFIX}`.slice(0, 140); // 超长字段
      distortions.overlong_field += 1;
    }
    if (index % 79 === 13) {
      unit = ''; // 空值
      deptName = '';
      distortions.empty_value += 1;
    }
    if (index % 67 === 17) {
      // 缺执行记录：项目名改成执行表里没有的项目
      itemName = `未开展项目${pad(index, 4)}`;
      distortions.missing_exec_record += 1;
    }
    const charge: ChargeLine = {
      charge_line_id: `CL-${pad(index + 1, 4)}`,
      batch_no: batchNo,
      visit_no: visit.visit_no,
      settlement_uid: `LS-${batchNo}-${pad(index + 1, 5)}`,
      kc22_uid: `KC22-${batchNo}-${pad(index + 1, 5)}`,
      item_code: item.code,
      item_name: itemName,
      amount,
      quantity,
      unit,
      charge_date: chargeDate,
      dept_code: dept.code,
      dept_name: deptName,
      category,
      is_daily_billed: category === '按日计费类',
      source_row_ref: `${fileTag}.xlsx#医疗费用明细#${index + 2}`,
    };
    return charge;
  });

  // 关联型畸变（在整批上就地注入，保持「20 × 800 行 / 4000 执行 / 2000 住院」的验收规模不漂移）
  for (let index = 1; index < rows; index += 1) {
    if (index % 47 === 30) {
      // 重复行：整行与上一行相同，仅费用行标识 / 结算流水 / 原始行号不同
      const prev = charges[index - 1];
      charges[index] = {
        ...prev,
        charge_line_id: charges[index].charge_line_id,
        settlement_uid: `LS-${batchNo}-DUP-${pad(index, 5)}`,
        kc22_uid: `KC22-${batchNo}-DUP-${pad(index, 5)}`,
        source_row_ref: charges[index].source_row_ref,
      };
      // 该行不再计入其他畸变，避免重复计数
      if (index % 97 === 5) distortions.date_out_of_stay = Math.max(0, distortions.date_out_of_stay - 1);
      if (index % 83 === 7) distortions.gb18030_rare_char = Math.max(0, distortions.gb18030_rare_char - 1);
      if (index % 89 === 11) distortions.overlong_field = Math.max(0, distortions.overlong_field - 1);
      if (index % 79 === 13) distortions.empty_value = Math.max(0, distortions.empty_value - 1);
      if (index % 67 === 17) distortions.missing_exec_record = Math.max(0, distortions.missing_exec_record - 1);
      distortions.duplicate_row += 1;
    }
  }
  for (let k = 0; k < 64; k += 1) {
    const a = 7 + k * 31;
    const b = a + 1;
    if (b >= executionsPerBatch) break;
    const src = executions[a];
    const base = executions[b];
    executions[b] = {
      ...base,
      exec_type: src.exec_type,
      exec_name: src.exec_name,
      exec_code: src.exec_code,
      exec_date: addDays(src.exec_date, 1),
      dept_code: src.dept_code,
    };
    distortions.same_name_diff_exec += 1;
  }
  for (let k = 0; k < 64; k += 1) {
    const a = 15 + k * 29;
    const b = a + 1;
    if (b >= executionsPerBatch) break;
    const src = executions[a];
    const base = executions[b];
    executions[b] = {
      ...base,
      exec_type: src.exec_type,
      exec_name: src.exec_name,
      exec_code: src.exec_code,
      exec_date: src.exec_date,
      dept_code: src.dept_code,
    };
    distortions.one_to_many_candidates += 1;
  }

  return { batch_no: batchNo, seed, charges, executions, visits, distortions };
}

export function sha256Hex(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

const DISTORTION_SEMANTICS: Record<DistortionKey, string> = {
  duplicate_row: '重复行：整行字段与上一行相同，仅费用行标识 / 结算流水不同',
  same_name_diff_exec: '同名不同次：同一执行名称在不同日期再执行一次',
  one_to_many_candidates: '一对多候选：同编码同科室同日存在多条执行记录',
  missing_exec_record: '缺执行记录：费用行的项目在执行表中找不到对应记录',
  date_out_of_stay: '费用日期越界：收费日期晚于出院日期 3 天',
  gb18030_rare_char: 'GB18030 生僻字：项目名称混入龘 / 犇 / 骉 等生僻字',
  overlong_field: '超长字段：项目名称拼接至 140 字符',
  empty_value: '空值：单位与执行科室名称为空串',
};

/** 生成全部压力集并落盘，返回 manifest */
export function generateStressSet(options: StressOptions): StressManifest {
  const outDir = resolve(options.outDir);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const totals = emptyCounts();
  const categories: Record<ChargeCategory, number> = { 手术类: 0, 检查检验类: 0, 药品医嘱类: 0, 按日计费类: 0 };
  const batchEntries: StressManifest['batches'] = [];

  for (let index = 0; index < options.batches; index += 1) {
    const batch = generateStressBatch(index, options);
    const fileName = `batch_${pad(index + 1, 3)}.json`;
    const text = `${JSON.stringify(batch)}\n`;
    writeFileSync(join(outDir, fileName), text, 'utf8');
    for (const charge of batch.charges) categories[charge.category] += 1;
    for (const key of DISTORTION_KEYS) totals[key] += batch.distortions[key];
    batchEntries.push({
      batch_no: batch.batch_no,
      file: fileName,
      rows: batch.charges.length,
      executions: batch.executions.length,
      visits: batch.visits.length,
      sha256: sha256Hex(Buffer.from(text, 'utf8')),
      distortions: batch.distortions,
    });
  }

  const manifest: StressManifest = {
    generator: 'scripts/gen-stress.ts',
    generated_at: (options.now ?? (() => new Date()))().toISOString(),
    seed: options.seed,
    scale: {
      batches: options.batches,
      rows_per_batch: options.rowsPerBatch,
      total_charge_rows: batchEntries.reduce((sum, item) => sum + item.rows, 0),
      total_executions: batchEntries.reduce((sum, item) => sum + item.executions, 0),
      total_visits: batchEntries.reduce((sum, item) => sum + item.visits, 0),
    },
    categories,
    distortions: totals,
    distortion_semantics: DISTORTION_SEMANTICS,
    batches: batchEntries,
  };
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}

export function defaultStressOptions(cwd = process.cwd(), overrides: Partial<StressOptions> = {}): StressOptions {
  const base: StressOptions = {
    outDir: join(cwd, 'tests', 'stress'),
    batches: 20,
    rowsPerBatch: 800,
    seed: 20261123,
  };
  for (const key of Object.keys(overrides) as Array<keyof StressOptions>) {
    const value = overrides[key];
    if (value !== undefined) (base as unknown as Record<string, unknown>)[key] = value;
  }
  return base;
}

/** 读 manifest（供基准 / 回归使用） */
export function readStressManifest(outDir: string): StressManifest | null {
  const file = join(resolve(outDir), 'manifest.json');
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8')) as StressManifest;
}

export function formatStressSummary(manifest: StressManifest): string[] {
  const scale = manifest.scale;
  return [
    `合成压力集：${scale.batches} 批次 × ${scale.rows_per_batch} 行 = ${scale.total_charge_rows} 条费用行；执行记录 ${scale.total_executions} 条；住院事实 ${scale.total_visits} 条（种子 ${manifest.seed}）`,
    `  · 类别分布：手术类 ${manifest.categories.手术类} / 检查检验类 ${manifest.categories.检查检验类} / 药品医嘱类 ${manifest.categories.药品医嘱类} / 按日计费类 ${manifest.categories.按日计费类}`,
    `  · 畸变合计：${DISTORTION_KEYS.map((key) => `${key}=${manifest.distortions[key]}`).join(' ')}`,
    `  · 提示：合成产物只作压力与鲁棒性回归，不参与通过判定，不得用于声称准确率`,
  ];
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const argv = process.argv.slice(2);
  const flag = (name: string): string | undefined => {
    const index = argv.indexOf(`--${name}`);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const options = defaultStressOptions(process.cwd(), {
    batches: flag('batches') ? Number(flag('batches')) : undefined,
    rowsPerBatch: flag('rows') ? Number(flag('rows')) : undefined,
    seed: flag('seed') ? Number(flag('seed')) : undefined,
    outDir: flag('out') ? resolve(flag('out')!) : undefined,
  });
  try {
    const manifest = generateStressSet(options);
    for (const line of formatStressSummary(manifest)) console.log(line);
    console.log(`  · manifest：${join(resolve(options.outDir), 'manifest.json').replace(/\\/g, '/')}`);
  } catch (error) {
    console.error(`gen:stress 失败：${String((error as Error)?.message ?? error)}`);
    process.exitCode = 1;
  }
}
