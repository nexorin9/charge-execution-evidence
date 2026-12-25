/**
 * 金额勾稽与 14 类费用分区校验器（任务 18，确定性核心）。
 *
 * 依据：《医疗保障基金结算清单字段规范》§1 十四类费用分区；
 * 苏医保办发〔2021〕38号 二、金额勾稽关系：
 *   金额合计 = 医保统筹基金支付 + 补充医疗保险支付 + 医疗救助支付 + 个人负担
 *   个人负担 = 其他支付 + 个人支付
 * 容差按分取整误差：0.005 元。
 */
import { basisClause } from '../rules';

export const COST_PARTITIONS = [
  '床位费',
  '诊察费',
  '检查费',
  '化验费',
  '治疗费',
  '手术费',
  '护理费',
  '卫生材料费',
  '西药费',
  '中药饮片费',
  '中成药费',
  '一般诊疗费',
  '挂号费',
  '其他费',
] as const;

export type CostPartition = (typeof COST_PARTITIONS)[number];

export const MONEY_TOLERANCE = 0.005;

const PARTITION_KEYWORDS: Array<{ partition: CostPartition; keywords: string[] }> = [
  { partition: '床位费', keywords: ['床位', '床费'] },
  { partition: '诊察费', keywords: ['诊察', '查体'] },
  { partition: '化验费', keywords: ['血常规', '尿常规', '生化', '化验', '检验', '培养', '凝血', '血气'] },
  { partition: '检查费', keywords: ['CT', '磁共振', 'MRI', '彩超', '超声', 'X线', 'DR', '内镜', '检查'] },
  { partition: '西药费', keywords: ['注射用', '片', '胶囊', '注射液', '氯化钠', '葡萄糖'] },
  { partition: '中药饮片费', keywords: ['饮片', '中药'] },
  { partition: '中成药费', keywords: ['中成药', '颗粒', '口服液', '丸'] },
  { partition: '治疗费', keywords: ['输液', '注射', '换药', '吸氧', '雾化', '理疗', '治疗', '监护'] },
  { partition: '手术费', keywords: ['手术', '切除', '置入', '置换', '麻醉', '吻合'] },
  { partition: '护理费', keywords: ['护理'] },
  { partition: '卫生材料费', keywords: ['耗材', '材料', '支架', '导管', '敷料', '缝线'] },
  { partition: '一般诊疗费', keywords: ['一般诊疗', '门诊诊查'] },
  { partition: '挂号费', keywords: ['挂号'] },
  { partition: '其他费', keywords: [] },
];

/** 14 类费用分区识别（按项目名关键词；未命中归其他费） */
export function classifyPartition(itemName: string): CostPartition {
  const name = itemName.trim();
  for (const entry of PARTITION_KEYWORDS) {
    if (entry.keywords.some((keyword) => name.includes(keyword))) return entry.partition;
  }
  return '其他费';
}

export interface PartitionItem {
  id: string;
  name: string;
  amount: number;
  /** 显式分区（可多个，用于检测重复计入） */
  partitions?: CostPartition[];
}

export interface PartitionAggregation {
  totals: Record<string, number>;
  duplicates: Array<{ item_id: string; partitions: CostPartition[] }>;
  total: number;
}

/** 分区金额归集 + 重复计入检测：同一笔金额被计入两个分区时报冲突并指出两个分区名 */
export function aggregatePartitions(items: PartitionItem[]): PartitionAggregation {
  const totals: Record<string, number> = {};
  const seen = new Map<string, CostPartition[]>();
  const duplicates: Array<{ item_id: string; partitions: CostPartition[] }> = [];

  for (const item of items) {
    const partitions = item.partitions && item.partitions.length > 0 ? item.partitions : [classifyPartition(item.name)];
    const prior = seen.get(item.id) ?? [];
    const merged = [...new Set([...prior, ...partitions])];
    if (merged.length > 1) {
      const existing = duplicates.find((entry) => entry.item_id === item.id);
      if (existing) existing.partitions = merged;
      else duplicates.push({ item_id: item.id, partitions: merged });
    }
    seen.set(item.id, merged);
    for (const partition of partitions) {
      totals[partition] = Math.round(((totals[partition] ?? 0) + item.amount) * 100) / 100;
    }
  }
  const total = Math.round(items.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
  return { totals, duplicates, total };
}

export interface FundSplit {
  total: number;
  /** 医保统筹基金支付 */
  pooling: number;
  /** 补充医疗保险支付 */
  supplementary: number;
  /** 医疗救助支付 */
  assistance: number;
  /** 个人负担 */
  personal: number;
  /** 个人负担拆项（可选）：其他支付 / 个人支付 */
  personalOther?: number;
  personalSelf?: number;
}

export interface AmountIssue {
  code: 'E_AMOUNT_POOLING_MISMATCH' | 'E_AMOUNT_PERSONAL_MISMATCH' | 'E_PARTITION_DUPLICATE';
  message: string;
  diff: number;
}

export interface AmountReconciliation {
  ok: boolean;
  issues: AmountIssue[];
  computedTotal: number;
  computedPersonal: number;
  tolerance: number;
  basis: string;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** 勾稽等式校验 */
export function reconcileAmounts(split: FundSplit): AmountReconciliation {
  const issues: AmountIssue[] = [];
  const computedTotal = round2(split.pooling + split.supplementary + split.assistance + split.personal);
  const totalDiff = round2(split.total - computedTotal);
  if (Math.abs(totalDiff) > MONEY_TOLERANCE) {
    issues.push({
      code: 'E_AMOUNT_POOLING_MISMATCH',
      message: `金额合计 ${split.total.toFixed(2)} ≠ 统筹 ${split.pooling.toFixed(2)} + 补充 ${split.supplementary.toFixed(2)} + 救助 ${split.assistance.toFixed(2)} + 个人负担 ${split.personal.toFixed(2)}（差 ${totalDiff.toFixed(2)}）`,
      diff: totalDiff,
    });
  }
  let computedPersonal = split.personal;
  if (split.personalOther !== undefined && split.personalSelf !== undefined) {
    computedPersonal = round2(split.personalOther + split.personalSelf);
    const personalDiff = round2(split.personal - computedPersonal);
    if (Math.abs(personalDiff) > MONEY_TOLERANCE) {
      issues.push({
        code: 'E_AMOUNT_PERSONAL_MISMATCH',
        message: `个人负担 ${split.personal.toFixed(2)} ≠ 其他支付 ${split.personalOther.toFixed(2)} + 个人支付 ${split.personalSelf.toFixed(2)}（差 ${personalDiff.toFixed(2)}）`,
        diff: personalDiff,
      });
    }
  }
  return {
    ok: issues.length === 0,
    issues,
    computedTotal,
    computedPersonal,
    tolerance: MONEY_TOLERANCE,
    basis: `${basisClause('R8')}；十四类分区依据《医疗保障基金结算清单字段规范》§1`,
  };
}
