/**
 * 重复导入与断点续跑（任务 46）：
 *  - 幂等键 = 批次号 + 费用行标识 + 文件指纹；重复投递识别为同一批，不产生第二份绑定；
 *  - 装配进度按批次持久化（import_progress），中断后重跑跳过已完成行、补完未完成行，
 *    结果与一次跑完逐行一致；
 *  - 同批次号但文件内容变了 → 报「批次内容变更」，要求人工确认，不静默合并。
 */
import { createHash } from 'node:crypto';
import type { ChargeFact, ChargeLine } from '../core/types';
import type { Repository } from './repositories';

export interface ImportResult {
  batch_no: string;
  status: 'completed' | 'paused' | 'duplicate' | 'content_changed';
  fingerprint: string;
  total: number;
  processed: number;
  skipped_completed: number;
  facts: ChargeFact[];
  /** 内容变更时列出与已登记文件的差异条数 */
  changed_lines?: number;
}

export interface ImportOptions {
  /** 模拟中断：处理到第 N 条后暂停（用于断点续跑演练与测试） */
  interruptAfter?: number;
  at?: string;
}

/** 文件指纹：按费用行内容排序后取 sha256（同内容同指纹） */
export function fileFingerprint(charges: ChargeLine[]): string {
  const normalized = charges
    .map((charge) => ({ ...charge }))
    .sort((a, b) => a.charge_line_id.localeCompare(b.charge_line_id));
  return createHash('sha256').update(JSON.stringify(normalized), 'utf8').digest('hex');
}

export function runImportPipeline(
  repo: Repository,
  batchNo: string,
  charges: ChargeLine[],
  assemble: (charge: ChargeLine) => ChargeFact,
  options: ImportOptions = {},
): ImportResult {
  const at = options.at ?? new Date().toISOString();
  const fingerprint = fileFingerprint(charges);
  const progress = repo.getProgress(batchNo);

  // 同批次但文件内容变了：要求人工确认，不静默合并
  if (progress && progress.file_fingerprint && progress.file_fingerprint !== fingerprint) {
    return {
      batch_no: batchNo,
      status: 'content_changed',
      fingerprint,
      total: charges.length,
      processed: 0,
      skipped_completed: 0,
      facts: repo.getFacts(batchNo),
      changed_lines: charges.length,
    };
  }

  // 重复投递且上次已完成：识别为同一批，不重复装配
  if (progress && progress.status === 'done' && progress.file_fingerprint === fingerprint) {
    return {
      batch_no: batchNo,
      status: 'duplicate',
      fingerprint,
      total: charges.length,
      processed: 0,
      skipped_completed: progress.completed_line_ids.length,
      facts: repo.getFacts(batchNo),
    };
  }

  const completed = new Set(progress?.completed_line_ids ?? []);
  const skippedCompleted = completed.size;
  let processed = 0;
  let interrupted = false;

  repo.saveProgress({
    batch_no: batchNo,
    completed_line_ids: [...completed],
    total: charges.length,
    status: 'running',
    file_fingerprint: fingerprint,
    reason: '',
    updated_at: at,
  });

  for (const charge of charges) {
    if (options.interruptAfter !== undefined && processed >= options.interruptAfter) {
      interrupted = true;
      break;
    }
    if (completed.has(charge.charge_line_id)) continue;
    const fact = assemble(charge);
    repo.saveFacts(batchNo, [fact], at);
    completed.add(charge.charge_line_id);
    processed += 1;
    repo.saveProgress({
      batch_no: batchNo,
      completed_line_ids: [...completed],
      total: charges.length,
      status: 'running',
      file_fingerprint: fingerprint,
      reason: '',
      updated_at: at,
    });
  }

  if (interrupted) {
    repo.saveProgress({
      batch_no: batchNo,
      completed_line_ids: [...completed],
      total: charges.length,
      status: 'paused',
      file_fingerprint: fingerprint,
      reason: '模拟中断 / 断电，可续跑',
      updated_at: at,
    });
    return {
      batch_no: batchNo,
      status: 'paused',
      fingerprint,
      total: charges.length,
      processed,
      skipped_completed: skippedCompleted,
      facts: repo.getFacts(batchNo),
    };
  }

  repo.saveProgress({
    batch_no: batchNo,
    completed_line_ids: [...completed],
    total: charges.length,
    status: 'done',
    file_fingerprint: fingerprint,
    reason: '',
    updated_at: at,
  });
  return {
    batch_no: batchNo,
    status: 'completed',
    fingerprint,
    total: charges.length,
    processed,
    skipped_completed: skippedCompleted,
    facts: repo.getFacts(batchNo),
  };
}
