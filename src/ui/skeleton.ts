/**
 * 灰度骨架的占位数据（task 3）。
 *
 * 只画「东西在哪儿」的灰条与容器，**不填任何业务字段**：
 * 不造批次号、不造费用行标识、不造金额，避免占位数据被误当成真实数据引用。
 * 真实数据由后续接线任务（task 49）从主进程经 IPC 传入。
 */
import type { BatchItemView } from './types';

/** 主表占位行数（与视觉目标卡「表头 + 6 行占位灰条」一致） */
export const SKELETON_ROW_COUNT = 6;

/** 左侧批次栏占位条数 */
export const SKELETON_BATCH_COUNT = 3;

/** 左侧批次栏的占位项 */
export const SKELETON_BATCHES: BatchItemView[] = Array.from({ length: SKELETON_BATCH_COUNT }, () => ({
  batch_no: '',
  row_count: 0,
  bind_state: null,
  assembled_at: null,
  placeholder: true,
}));
