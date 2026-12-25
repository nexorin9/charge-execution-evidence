/**
 * 取数适配层 A-2：本院 HIS HTTP 接口（收费明细 / 执行记录 / 就诊登记三个端点并发聚合）。
 * 凭据走 $HIS_API_TOKEN，端点走 $HIS_API_BASE_URL。
 */
import type { BatchFetchResult, FetchQuery, SettlementSource } from '../ports';
import { AdapterError } from '../errors';
import { mapChargeLine, mapExecution, mapVisit } from '../mappers';
import { HttpJsonClient, httpConfigFromEnv, type HttpClientOptions } from './client';
import { HIS_FIELD_MAP, remapFields } from './fields';

interface ListPayload {
  code?: string | number;
  data?: { list?: Array<Record<string, unknown>> };
  list?: Array<Record<string, unknown>>;
}

function rowsOf(payload: ListPayload): Array<Record<string, unknown>> {
  return payload.data?.list ?? payload.list ?? [];
}

export class HisHttpSource implements SettlementSource {
  readonly origin = 'http-api/his';
  private readonly client: HttpJsonClient;

  constructor(options: HttpClientOptions) {
    this.client = new HttpJsonClient(options);
  }

  static fromEnv(env: NodeJS.ProcessEnv = process.env): HisHttpSource {
    return new HisHttpSource(httpConfigFromEnv('HIS', env));
  }

  async fetchBatch(query: FetchQuery): Promise<BatchFetchResult> {
    const ctx = { batchNo: query.batch_no, sourceRowPrefix: `his:${query.batch_no}` };
    const [chargeRes, execRes, visitRes] = await Promise.all([
      this.client.getJson('/api/v1/charge-detail', { batch_no: query.batch_no }),
      this.client.getJson('/api/v1/execution-record', { batch_no: query.batch_no }),
      this.client.getJson('/api/v1/visit', { batch_no: query.batch_no }),
    ]);
    const chargeRows = rowsOf(chargeRes.body as ListPayload);
    if (chargeRows.length === 0) {
      throw new AdapterError('E_FIELD_MISSING', ['HIS 收费明细接口未返回 list']);
    }
    return {
      charges: chargeRows.map((raw, i) => mapChargeLine(remapFields(raw, HIS_FIELD_MAP).mapped, ctx, i)),
      executions: rowsOf(execRes.body as ListPayload).map((raw, i) => mapExecution(remapFields(raw, HIS_FIELD_MAP).mapped, ctx, i)),
      visits: rowsOf(visitRes.body as ListPayload).map((raw, i) => mapVisit(remapFields(raw, HIS_FIELD_MAP).mapped, ctx, i)),
      skipped: [],
    };
  }

  async fetchCharges(query: FetchQuery) {
    const response = await this.client.getJson('/api/v1/charge-detail', { batch_no: query.batch_no });
    const ctx = { batchNo: query.batch_no, sourceRowPrefix: `his:${query.batch_no}` };
    const rows = rowsOf(response.body as ListPayload);
    return {
      charges: rows.map((raw, i) => mapChargeLine(remapFields(raw, HIS_FIELD_MAP).mapped, ctx, i)),
      skipped: [],
    };
  }

  async fetchExecutions(query: FetchQuery) {
    const response = await this.client.getJson('/api/v1/execution-record', { batch_no: query.batch_no });
    const ctx = { batchNo: query.batch_no, sourceRowPrefix: `his:${query.batch_no}` };
    return rowsOf(response.body as ListPayload).map((raw, i) => mapExecution(remapFields(raw, HIS_FIELD_MAP).mapped, ctx, i));
  }

  async fetchVisits(query: FetchQuery) {
    const response = await this.client.getJson('/api/v1/visit', { batch_no: query.batch_no });
    const ctx = { batchNo: query.batch_no, sourceRowPrefix: `his:${query.batch_no}` };
    return rowsOf(response.body as ListPayload).map((raw, i) => mapVisit(remapFields(raw, HIS_FIELD_MAP).mapped, ctx, i));
  }
}
