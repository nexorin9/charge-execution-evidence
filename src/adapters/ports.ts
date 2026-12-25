/**
 * 取数端口契约（任务 35）：三形态取数适配器共用同一组端口接口与返回结构。
 * 实现：http-api/nhis.ts、http-api/his.ts、db-view/oracle.ts、file-drop/drop.ts。
 */
import type { ChargeLine, ExecutionRecord, VisitFact } from '../core/types';

export interface FetchQuery {
  batch_no: string;
  /** 限定就诊号（可选） */
  visit_no?: string;
}

/** 被跳过的行（失败行不得静默丢失） */
export interface SkippedRow {
  sheet: string;
  rowNumber: number;
  reason: string;
  raw: string;
  source_row_ref: string;
}

export interface ChargeSource {
  readonly origin: string;
  fetchCharges(query: FetchQuery): Promise<{ charges: ChargeLine[]; skipped: SkippedRow[] }>;
}

export interface ExecutionSource {
  readonly origin: string;
  fetchExecutions(query: FetchQuery): Promise<ExecutionRecord[]>;
}

export interface VisitSource {
  readonly origin: string;
  fetchVisits(query: FetchQuery): Promise<VisitFact[]>;
}

/** 一次装配取数的完整结果（三形态同构） */
export interface BatchFetchResult {
  charges: ChargeLine[];
  executions: ExecutionRecord[];
  visits: VisitFact[];
  skipped: SkippedRow[];
}

/** 取数端口聚合：三形态都实现此接口 */
export interface SettlementSource extends ChargeSource, ExecutionSource, VisitSource {
  fetchBatch(query: FetchQuery): Promise<BatchFetchResult>;
}

/** 统一取数入口：按 visit_no 过滤后并发聚合（对应源产品 Promise.all 聚合语义） */
export async function fetchAggregated(
  source: SettlementSource,
  query: FetchQuery,
): Promise<BatchFetchResult> {
  const [chargeResult, executions, visits] = await Promise.all([
    source.fetchCharges(query),
    source.fetchExecutions(query),
    source.fetchVisits(query),
  ]);
  const visitFilter = query.visit_no;
  return {
    charges: visitFilter ? chargeResult.charges.filter((c) => c.visit_no === visitFilter) : chargeResult.charges,
    executions: visitFilter ? executions.filter((e) => e.visit_no === visitFilter) : executions,
    visits: visitFilter ? visits.filter((v) => v.visit_no === visitFilter) : visits,
    skipped: chargeResult.skipped,
  };
}
