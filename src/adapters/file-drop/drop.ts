/**
 * 取数适配层 C：目录投递（settlement-inbox/<batch_no>/ 下 xlsx / CSV）。
 * 目录不存在或批次未就绪返回 E_DIR_NOT_READY（未就绪状态而非崩溃）；
 * 多文件合并；失败行（脏行）随结果返回，不静默丢弃。
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { BatchFetchResult, ChargeSource, ExecutionSource, FetchQuery, SettlementSource, VisitSource } from '../ports';
import { AdapterError } from '../errors';
import { readDroppedFile, type RejectedRow } from './reader';

export class DirectoryDropSource implements SettlementSource, ChargeSource, ExecutionSource, VisitSource {
  readonly origin = 'file-drop';
  constructor(private readonly inboxDir: string) {}

  /** 列出批次目录下可读的 xlsx / csv */
  listBatchFiles(batchNo: string): string[] {
    const dir = join(this.inboxDir, batchNo);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
    return readdirSync(dir)
      .filter((name) => /\.(xlsx|xls|csv)$/i.test(name))
      .filter((name) => !name.startsWith('~$'))
      .sort()
      .map((name) => join(dir, name));
  }

  async fetchBatch(query: FetchQuery): Promise<BatchFetchResult> {
    const files = this.listBatchFiles(query.batch_no);
    if (files.length === 0) {
      throw new AdapterError('E_DIR_NOT_READY', [`投递目录 ${join(this.inboxDir, query.batch_no)} 不存在或没有 xlsx / CSV`]);
    }
    const merged: BatchFetchResult = { charges: [], executions: [], visits: [], skipped: [] };
    const seen = new Set<string>();
    for (const file of files) {
      const read = readDroppedFile(file, query.batch_no);
      for (const charge of read.chargeLines) {
        const key = `${charge.batch_no}|${charge.charge_line_id}`;
        if (seen.has(key)) continue; // 同批次重复投递按唯一键去重
        seen.add(key);
        merged.charges.push(charge);
      }
      merged.executions.push(...read.executions);
      merged.visits.push(...read.visits);
      merged.skipped.push(...read.rejected);
    }
    if (query.visit_no) {
      merged.charges = merged.charges.filter((charge) => charge.visit_no === query.visit_no);
      merged.executions = merged.executions.filter((exec) => exec.visit_no === query.visit_no);
      merged.visits = merged.visits.filter((visit) => visit.visit_no === query.visit_no);
    }
    return merged;
  }

  async fetchCharges(query: FetchQuery) {
    const result = await this.fetchBatch(query);
    return { charges: result.charges, skipped: result.skipped as RejectedRow[] };
  }

  async fetchExecutions(query: FetchQuery) {
    return (await this.fetchBatch(query)).executions;
  }

  async fetchVisits(query: FetchQuery) {
    return (await this.fetchBatch(query)).visits;
  }
}
