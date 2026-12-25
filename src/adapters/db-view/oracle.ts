/**
 * 取数适配层 B：HIS Oracle 只读视图取数（v_mip_charge_detail / v_mip_execution_record / v_mip_visit）。
 * 按 visit_no 过滤后聚合（对应源产品 retrieveMetadataFiltered 的按标识过滤 + 并发聚合数据流）。
 */
import type { BatchFetchResult, FetchQuery, SettlementSource } from '../ports';
import { AdapterError } from '../errors';
import { mapChargeLine, mapExecution, mapVisit } from '../mappers';
import { createOracleExecutor, oracleConfigFromEnv, type OracleConfig, type QueryExecutor } from './client';
import { assertViewColumns, remapViewRow, VIEW_SPECS } from './schema';

export class OracleViewSource implements SettlementSource {
  readonly origin = 'db-view/oracle';
  private readonly executor: QueryExecutor;

  constructor(config: OracleConfig) {
    this.executor = createOracleExecutor(config);
  }

  static fromEnv(env: NodeJS.ProcessEnv = process.env, executor?: QueryExecutor): OracleViewSource {
    const config = oracleConfigFromEnv(env);
    return new OracleViewSource(executor ? { ...config, executor } : config);
  }

  private async query(role: keyof typeof VIEW_SPECS, sql: string, binds: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
    try {
      return await this.executor.query(sql, binds);
    } catch (error) {
      if (error instanceof AdapterError) throw error;
      throw new AdapterError('E_DB_CONNECT', [`${VIEW_SPECS[role].name}: ${String((error as Error)?.message ?? error)}`]);
    }
  }

  async fetchBatch(query: FetchQuery): Promise<BatchFetchResult> {
    const visitFilter = query.visit_no ? ' AND VISIT_NO = :visitNo' : '';
    const binds: Record<string, unknown> = { batchNo: query.batch_no };
    if (query.visit_no) binds.visitNo = query.visit_no;

    const chargeRows = await this.query(
      'charges',
      `SELECT * FROM ${VIEW_SPECS.charges.name} WHERE BATCH_NO = :batchNo${visitFilter}`,
      binds,
    );
    if (chargeRows.length === 0) {
      return { charges: [], executions: [], visits: [], skipped: [] };
    }
    // 字段改名检测：有一行即校验返回列（不猜列名）
    assertViewColumns('charges', Object.keys(chargeRows[0]));

    const [execRows, visitRows] = await Promise.all([
      this.query(
        'executions',
        `SELECT * FROM ${VIEW_SPECS.executions.name} WHERE VISIT_NO IN (SELECT VISIT_NO FROM ${VIEW_SPECS.charges.name} WHERE BATCH_NO = :batchNo${visitFilter})`,
        binds,
      ),
      this.query(
        'visits',
        `SELECT * FROM ${VIEW_SPECS.visits.name} WHERE VISIT_NO IN (SELECT VISIT_NO FROM ${VIEW_SPECS.charges.name} WHERE BATCH_NO = :batchNo${visitFilter})`,
        binds,
      ),
    ]);
    if (execRows.length > 0) assertViewColumns('executions', Object.keys(execRows[0]));
    if (visitRows.length > 0) assertViewColumns('visits', Object.keys(visitRows[0]));

    const ctx = { batchNo: query.batch_no, sourceRowPrefix: `db:${query.batch_no}` };
    return {
      charges: chargeRows.map((row, i) => mapChargeLine(remapViewRow('charges', row), ctx, i)),
      executions: execRows.map((row, i) => mapExecution(remapViewRow('executions', row), ctx, i)),
      visits: visitRows.map((row, i) => mapVisit(remapViewRow('visits', row), ctx, i)),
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
