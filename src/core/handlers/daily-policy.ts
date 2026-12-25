/**
 * 按日计费独立判定路径（任务 21）。
 *
 * 按日计费项目（床位费 / 护理费 / 监护费）**不绑定单次执行**，绑定到住院期间聚合事实
 * （execution_uid = visit:<visit_no>）。依据：domain/rules/医保违规负面清单.md §3.3
 * 「按日计费项目收费数量大于实际住院天数」——分母是住院天数，不是某一次执行。
 *
 * 本模块提供独立于候选排序的判定路径与数量比较器，resolver 对该路径显式分流。
 */
import type { ChargeLine, VisitFact } from '../types';
import { DAILY_BILLED_CATEGORY } from '../rules';

export interface DailyComparison {
  /** 收费数量 */
  quantity: number;
  /** 实际住院天数（分母） */
  inpatientDays: number;
  /** 超出天数；未超出为 0 */
  overDays: number;
  /** 是否超标准收费 */
  exceeds: boolean;
  /** 口径说明（可回查依据） */
  rule: 'R3';
}

/** 是否走按日计费排除路径：类别为按日计费类，或显式标了 is_daily_billed */
export function isDailyBilled(charge: ChargeLine): boolean {
  return charge.category === DAILY_BILLED_CATEGORY || charge.is_daily_billed === true;
}

/**
 * R3 数量比较器：收费数量 ≤ 实际住院天数。
 * 边界口径：
 *  - 实际住院天数为 0：任何按日计费数量 > 0 都超标准收费（不进入 0 天住院的按日计费绑定）；
 *  - 跨自然日拆分计量：收费数量按「天」计，以实际住院天数为分母，不按自然月天数；
 *  - 出院当天补记：charge_date 必须仍在住院期间（R1 硬闸门先拦），当日计 1 天含在分母内。
 */
export function compareDailyQuantity(charge: ChargeLine, visit: VisitFact): DailyComparison {
  const inpatientDays = Number.isFinite(visit.actual_inpatient_days) ? visit.actual_inpatient_days : 0;
  const quantity = Number.isFinite(charge.quantity) ? charge.quantity : 0;
  const overDays = Math.max(0, Math.round((quantity - inpatientDays) * 100) / 100);
  return {
    quantity,
    inpatientDays,
    overDays,
    exceeds: quantity > inpatientDays,
    rule: 'R3',
  };
}

/** 住院期间聚合事实标识（派生事实，不对应某一次执行） */
export function dailyAggregateUid(visit: VisitFact): string {
  return `visit:${visit.visit_no}`;
}

/** 按日计费路径不进入候选排序，返回 null 表示由 resolver 走 daily 分支 */
export function dailyCandidateHint(charge: ChargeLine): null {
  return isDailyBilled(charge) ? null : null;
}
