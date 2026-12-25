/**
 * 界面层的视图模型（task 3 骨架）。
 *
 * 界面**不直接依赖内核结构**：ChargeFact → FactRowView 的映射留给后续接线任务，
 * 这样骨架可以先立起来，界面容器也不受内核字段变动影响。
 */
import type { BindState, ChargeCategory } from '../core/types';

/** 主屏状态：灰度骨架 + 七态里的加载 / 空 / 错 */
export type ScreenState = 'skeleton' | 'loading' | 'empty' | 'error' | 'ready';

/** 费用事实单一行的视图模型 */
export interface FactRowView {
  /** 批次内唯一的费用行标识 */
  charge_line_id: string;
  /** 收费项目名称 */
  item_name: string;
  /** 金额（元） */
  amount: number;
  /** 数量 */
  quantity: number;
  /** 单位 */
  unit: string;
  /** 费用发生日期 YYYY-MM-DD */
  charge_date: string;
  /** 执行科室 */
  dept_name: string;
  /** 绑定的执行事实；未装配 / 拒判为 null */
  execution_uid: string | null;
  /** 绑定状态（内核六态） */
  bind_state: BindState;
  /** 依据条款（文件 + 文号 + 条款） */
  basis_clause: string;
  /** 原始行号锚点，可点回源文件 */
  source_row_ref: string;
  /** 费用类别（按日计费等，供界面区分展示） */
  category?: ChargeCategory;
  /** 住院号（已遮蔽） */
  visit_no_masked?: string;
}

/** 左侧批次列表的一行 */
export interface BatchItemView {
  batch_no: string;
  /** 费用行数 */
  row_count: number;
  /** 批次装配状态；未装配为 null */
  bind_state: BindState | null;
  /** 装配完成时间 */
  assembled_at: string | null;
  /** 灰度骨架占位项：只画占位灰条，不出真实字段 */
  placeholder?: boolean;
}

/** 引用链下钻面板的一环 */
export interface EvidenceLinkView {
  /** 环节：费用行 / 执行事实 / 报告 */
  kind: string;
  /** 该环节标识 */
  ref: string;
  /** 可点回的原始行号锚点 */
  source_row_ref: string;
  /** 人读标签（执行时间 / 执行科室 / 报告引用等） */
  label?: string;
  /** 来源（以 viewModel 口径为准） */
  source?: string;
}
