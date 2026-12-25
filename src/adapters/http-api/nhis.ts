/**
 * 取数适配层 A-1：医保信息平台结算清单接口（XJ-K01-2021 §5.3 / §5.4.1）。
 * 一个批次一次取回结算清单（费用行 + 执行事实 + 住院登记），映射到统一内部结构。
 */
import type { BatchFetchResult, FetchQuery, SettlementSource } from '../ports';
import { AdapterError } from '../errors';
import { mapChargeLine, mapExecution, mapVisit } from '../mappers';
import { HttpJsonClient, httpConfigFromEnv, type HttpClientOptions } from './client';
import {
  checkVersion,
  DEFAULT_NHSA_VERSION,
  remapFields,
  NHIS_FIELD_MAP,
  type SettlementListPayload,
} from './fields';

export class NhisSettlementSource implements SettlementSource {
  readonly origin = 'http-api/nhis';
  private readonly client: HttpJsonClient;
  private readonly version: string;

  constructor(options: HttpClientOptions, version = DEFAULT_NHSA_VERSION) {
    this.client = new HttpJsonClient(options);
    this.version = version;
  }

  static fromEnv(env: NodeJS.ProcessEnv = process.env): NhisSettlementSource {
    return new NhisSettlementSource(httpConfigFromEnv('NHSA', env), env.NHSA_API_VERSION ?? DEFAULT_NHSA_VERSION);
  }

  async fetchBatch(query: FetchQuery): Promise<BatchFetchResult> {
    let payload: SettlementListPayload;
    try {
      const response = await this.client.getJson('/api/v1/settlement-lists', { batch_no: query.batch_no });
      payload = response.body as SettlementListPayload;
      checkVersion(payload, this.version);
    } catch (error) {
      if (error instanceof AdapterError) throw error;
      const code = (error as { code?: string }).code;
      if (code === 'E_VERSION_MISMATCH') throw new AdapterError('E_VERSION_MISMATCH', [String((error as Error).message)]);
      throw new AdapterError('E_HTTP_STATUS', [String((error as Error).message)]);
    }
    const data = payload.data ?? payload;
    const chargeList = data.chargeList ?? [];
    const executionList = data.executionList ?? [];
    const visitList = data.visitList ?? [];
    if (chargeList.length === 0) {
      throw new AdapterError('E_FIELD_MISSING', ['报文缺少 chargeList（结算清单费用明细）']);
    }
    const ctx = { batchNo: query.batch_no, sourceRowPrefix: `nhis:${query.batch_no}` };
    return {
      charges: chargeList.map((raw, index) => mapChargeLine(remapFields(raw, NHIS_FIELD_MAP).mapped, ctx, index)),
      executions: executionList.map((raw, index) => mapExecution(remapFields(raw, NHIS_FIELD_MAP).mapped, ctx, index)),
      visits: visitList.map((raw, index) => mapVisit(remapFields(raw, NHIS_FIELD_MAP).mapped, ctx, index)),
      skipped: [],
    };
  }

  async fetchCharges(query: FetchQuery) {
    const result = await this.fetchBatch(query);
    return { charges: result.charges, skipped: result.skipped };
  }

  async fetchExecutions(query: FetchQuery) {
    return (await this.fetchBatch(query)).executions;
  }

  async fetchVisits(query: FetchQuery) {
    return (await this.fetchBatch(query)).visits;
  }
}
