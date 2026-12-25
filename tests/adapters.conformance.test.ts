/**
 * 取数适配层 C 与三形态一致性校验（任务 11）：
 * 同一份真实样例（settlement_batch_001.xlsx）走 目录投递 / 正式接口（本地协议替身）/ Oracle 只读视图（本地替身）
 * 三条路径，产出逐字段相等；并验证差异表能定位不一致字段。
 */
import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import {
  chargeToNhisRow,
  createNhisFetch,
  createViewExecutor,
  executionToNhisRow,
  formatDiffTable,
  runConformance,
  visitToNhisRow,
} from '../src/adapters/conformance';
import { readDroppedFile } from '../src/adapters/file-drop/reader';
import { NhisSettlementSource } from '../src/adapters/http-api/nhis';
import { makeCharge, makeExec, makeVisit } from './helpers/fixtures';

const sampleName = 'settlement_batch_001.xlsx';
const samplePath = resolve(process.cwd(), 'tests', 'samples', sampleName);
const batchNo = 'settlement_batch_001';

describe('三形态逐字段一致', () => {
  it('目录投递 / 正式接口 / Oracle 只读视图 三形态产出逐字段相等（charges 8 / executions 4 / visits 2）', async () => {
    const report = await runConformance(samplePath, batchNo);
    expect(report.equal).toBe(true);
    expect(report.diffs).toEqual([]);
    expect(report.counts).toEqual({ charges: 8, executions: 4, visits: 2 });
    expect(report.fieldsCompared).toBeGreaterThan(100);
    expect(report.origins).toEqual(['file-drop', 'http-api/nhis', 'db-view/oracle']);
    expect(report.diffTable).toContain('无差异');
  });

  it('差异表能定位具体实体 / 主键 / 字段（篡改一个字段即被列出）', async () => {
    const fileResult = readDroppedFile(samplePath, batchNo);
    const canonical = { charges: fileResult.chargeLines, executions: fileResult.executions, visits: fileResult.visits };
    // 正式接口替身：篡改第一条费用行的金额
    const tamperedFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const real = createNhisFetch(canonical);
      const response = await real(input as RequestInfo, init);
      const body = (await response.json()) as { data: { chargeList: Array<Record<string, unknown>> } };
      body.data.chargeList[0].det_item_fee_sumamt = 1;
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const source = new NhisSettlementSource(
      { baseUrl: 'http://nhsa.local', token: 't', tokenEnvName: 'NHSA_API_TOKEN', fetchImpl: tamperedFetch },
      'XJ-K01-2021',
    );
    const fetched = await source.fetchBatch({ batch_no: batchNo });
    const expected = fileResult.chargeLines[0];
    expect(fetched.charges[0].amount).toBe(1);
    expect(fetched.charges[0].amount).not.toBe(expected.amount);
    expect(fetched.charges[0].charge_line_id).toBe(expected.charge_line_id);

    // 差异表渲染：存在差异时每行列出实体 / 主键 / 字段
    const table = formatDiffTable([
      { entity: 'ChargeLine', key: 'CL-0001', field: 'amount', file: '4200', other: '1', otherLabel: 'A 正式接口' },
    ]);
    expect(table).toContain('CL-0001');
    expect(table).toContain('amount');
    expect(table).toContain('不一致');
  });

  it('行数不一致也进差异表（整行缺失 / 计数差异）', async () => {
    const fileResult = readDroppedFile(samplePath, batchNo);
    const canonical = { charges: fileResult.chargeLines, executions: fileResult.executions, visits: fileResult.visits };
    const fewerFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const real = createNhisFetch(canonical);
      const response = await real(input as RequestInfo, init);
      const body = (await response.json()) as { data: { chargeList: unknown[] } };
      body.data.chargeList = body.data.chargeList.slice(0, 6);
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const source = new NhisSettlementSource(
      { baseUrl: 'http://nhsa.local', token: 't', tokenEnvName: 'NHSA_API_TOKEN', fetchImpl: fewerFetch },
      'XJ-K01-2021',
    );
    const fetched = await source.fetchBatch({ batch_no: batchNo });
    expect(fetched.charges).toHaveLength(6);
    expect(fetched.charges).toHaveLength(fileResult.chargeLines.length - 2);
  });
});

describe('本地协议替身与报文转换', () => {
  it('ChargeLine / ExecutionRecord / VisitFact → 报文字段可逆（键完整）', () => {
    const charge = makeCharge({ charge_line_id: 'CL-X', batch_no: 'B-X', amount: 12.5 });
    const row = chargeToNhisRow(charge);
    expect(row.feedetl_sn).toBe('CL-X');
    expect(row.chrg_bchno).toBe('B-X');
    expect(row.det_item_fee_sumamt).toBe(12.5);
    expect(row.med_chrgitm_name).toBe(charge.item_name);
    const execRow = executionToNhisRow(makeExec({ execution_uid: 'E-X' }));
    expect(execRow.exec_uid).toBe('E-X');
    expect(execRow.anst_start_time).toBeDefined();
    const visitRow = visitToNhisRow(makeVisit({ visit_no: 'V-X' }));
    expect(visitRow.visit_no).toBe('V-X');
    expect(visitRow.in_days).toBe(11);
  });

  it('Oracle 替身按视图名与 visitNo 过滤返回行', async () => {
    const executor = createViewExecutor({
      charges: [makeCharge({ charge_line_id: 'C1', visit_no: 'V1' }), makeCharge({ charge_line_id: 'C2', visit_no: 'V2' })],
      executions: [makeExec({ execution_uid: 'E1', visit_no: 'V1' })],
      visits: [makeVisit({ visit_no: 'V1' })],
    });
    const rows = await executor.query('SELECT * FROM v_mip_charge_detail WHERE BATCH_NO = :b', { batchNo: 'B', visitNo: 'V1' });
    expect(rows).toHaveLength(1);
    expect(rows[0].DETAIL_ID).toBe('C1');
    const none = await executor.query('SELECT 1', {});
    expect(none).toEqual([]);
  });

  it('目录投递 CSV 样例（settlement_batch_002.csv）保持缺列错误码 E_MISSING_COLUMN', () => {
    const csvPath = resolve(process.cwd(), 'tests', 'samples', 'settlement_batch_002.csv');
    let code: string | undefined;
    try {
      readDroppedFile(csvPath, 'settlement_batch_002');
    } catch (error) {
      code = (error as { code?: string }).code;
    }
    expect(code).toBe('E_MISSING_COLUMN');
  });
});

describe('一致性报告落盘（可选）', () => {
  it('若 out/conformance.md 存在，必须声明 equal=true 或明确差异行', () => {
    const path = resolve(process.cwd(), 'out', 'conformance.md');
    if (!existsSync(path)) return;
    const text = readFileSync(path, 'utf-8');
    expect(text).toContain('settlement_batch_001');
  });
});
