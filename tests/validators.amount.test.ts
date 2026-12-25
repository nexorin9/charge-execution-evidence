/**
 * 金额勾稽与 14 类费用分区校验器（任务 18）。
 */
import { describe, expect, it } from 'vitest';
import {
  COST_PARTITIONS,
  MONEY_TOLERANCE,
  aggregatePartitions,
  classifyPartition,
  reconcileAmounts,
} from '../src/core/validators/amount';

const balanced = { total: 1000, pooling: 650, supplementary: 80, assistance: 20, personal: 250, personalOther: 40, personalSelf: 210 };

describe('14 类费用分区', () => {
  it('分区数量为 14 且名称与字段规范一致', () => {
    expect(COST_PARTITIONS).toHaveLength(14);
    expect(COST_PARTITIONS[0]).toBe('床位费');
    expect(COST_PARTITIONS[13]).toBe('其他费');
  });

  it('按项目名归类：床位 / 化验 / 手术 / 护理 / 西药 / 未命中归其他费', () => {
    expect(classifyPartition('床位费')).toBe('床位费');
    expect(classifyPartition('血常规检查')).toBe('化验费');
    expect(classifyPartition('腹腔镜胆囊切除术')).toBe('手术费');
    expect(classifyPartition('一级护理')).toBe('护理费');
    expect(classifyPartition('注射用头孢曲松钠')).toBe('西药费');
    expect(classifyPartition('无法归类的杂项')).toBe('其他费');
  });

  it('分区归集合计等于总额，重复计入会被识别并列出两个分区名', () => {
    const clean = aggregatePartitions([
      { id: 'a', name: '床位费', amount: 550 },
      { id: 'b', name: '血常规检查', amount: 35 },
      { id: 'c', name: '腹腔镜胆囊切除术', amount: 4200 },
    ]);
    expect(clean.total).toBe(4785);
    expect(clean.totals['床位费']).toBe(550);
    expect(clean.totals['化验费']).toBe(35);
    expect(clean.totals['手术费']).toBe(4200);
    expect(clean.duplicates).toEqual([]);

    const dup = aggregatePartitions([
      { id: 'x', name: '耗材', amount: 200, partitions: ['卫生材料费', '手术费'] },
      { id: 'y', name: '耗材', amount: 200, partitions: ['卫生材料费'] },
    ]);
    expect(dup.duplicates).toHaveLength(1);
    expect(dup.duplicates[0].item_id).toBe('x');
    expect(dup.duplicates[0].partitions).toEqual(['卫生材料费', '手术费']);
  });
});

describe('金额勾稽', () => {
  it('勾稽成立：合计 = 统筹 + 补充 + 救助 + 个人，且个人 = 其他支付 + 个人支付', () => {
    const result = reconcileAmounts(balanced);
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.computedTotal).toBe(1000);
    expect(result.computedPersonal).toBe(250);
    expect(result.tolerance).toBe(MONEY_TOLERANCE);
    expect(result.basis).toContain('domain/');
  });

  it('合计不等：报 E_AMOUNT_POOLING_MISMATCH 并给出差额', () => {
    const result = reconcileAmounts({ ...balanced, total: 1012.5 });
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toEqual(['E_AMOUNT_POOLING_MISMATCH']);
    expect(result.issues[0].diff).toBe(12.5);
  });

  it('个人负担拆项不等：报 E_AMOUNT_PERSONAL_MISMATCH', () => {
    const result = reconcileAmounts({ ...balanced, personalSelf: 100 });
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toEqual(['E_AMOUNT_PERSONAL_MISMATCH']);
    expect(result.issues[0].message).toContain('个人负担');
  });

  it('精度边界：0.005 元内视为分位取整误差，0.01 元即失败', () => {
    expect(reconcileAmounts({ ...balanced, total: 1000.004 }).ok).toBe(true);
    expect(reconcileAmounts({ ...balanced, total: 1000.01 }).ok).toBe(false);
    // 浮点表示噪声 0.1 + 0.2 不应误报
    const noisy = reconcileAmounts({ total: 0.3, pooling: 0.1, supplementary: 0.2, assistance: 0, personal: 0 });
    expect(noisy.ok).toBe(true);
  });

  it('不传个人拆项时只校合计', () => {
    const result = reconcileAmounts({ total: 500, pooling: 300, supplementary: 50, assistance: 0, personal: 150 });
    expect(result.ok).toBe(true);
    expect(result.computedPersonal).toBe(150);
  });
});
