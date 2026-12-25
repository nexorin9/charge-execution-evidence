/**
 * 三形态一致性校验（任务 11）：同一份脱敏样例走 A（正式接口）/ B（Oracle 只读视图）/
 * C（目录投递）三条取数路径，产出 ChargeLine[] / ExecutionRecord[] / VisitFact[] 逐字段比对，
 * 输出逐字段差异表。测试里 A / B 的传输层用本地协议替身（test double），产品代码保留真实协议。
 */
import type { ChargeLine, ExecutionRecord, VisitFact } from '../core/types';
import { readDroppedFile } from './file-drop/reader';
import { NhisSettlementSource } from './http-api/nhis';
import { OracleViewSource } from './db-view/oracle';
import type { QueryExecutor } from './db-view/client';
import type { ViewSpec } from './db-view/schema';

export interface ConformanceDiff {
  entity: 'ChargeLine' | 'ExecutionRecord' | 'VisitFact';
  key: string;
  field: string;
  file: string;
  other: string;
  otherLabel: string;
}

export interface ConformanceReport {
  batchNo: string;
  equal: boolean;
  counts: { charges: number; executions: number; visits: number };
  fieldsCompared: number;
  diffs: ConformanceDiff[];
  diffTable: string;
  origins: string[];
}

/** 内部 ChargeLine → XJ-K01-2021 结算清单报文字段 */
export function chargeToNhisRow(charge: ChargeLine): Record<string, unknown> {
  return {
    feedetl_sn: charge.charge_line_id,
    chrg_bchno: charge.batch_no,
    visit_no: charge.visit_no,
    setl_no: charge.settlement_uid,
    kc22_uid: charge.kc22_uid,
    med_chrgitm_code: charge.item_code,
    med_chrgitm_name: charge.item_name,
    det_item_fee_sumamt: charge.amount,
    cnt: charge.quantity,
    pric_ut: charge.unit,
    fee_ocr_time: charge.charge_date,
    dept_code: charge.dept_code,
    dept_name: charge.dept_name,
    category: charge.category,
    is_daily_billed: charge.is_daily_billed,
    source_row_ref: charge.source_row_ref,
  };
}

export function executionToNhisRow(execution: ExecutionRecord): Record<string, unknown> {
  return {
    exec_uid: execution.execution_uid,
    visit_no: execution.visit_no,
    exec_type: execution.exec_type,
    exec_name: execution.exec_name,
    exec_code: execution.exec_code,
    exec_date: execution.exec_date,
    anst_start_time: execution.anesthesia_start,
    anst_end_time: execution.anesthesia_end,
    dept_code: execution.dept_code,
    operator_name: execution.operator_name,
    operator_code: execution.operator_code,
    anst_name: execution.anesthesiologist_name,
    nurse_name: execution.nurse_name,
    report_ref: execution.report_ref,
    source_row_ref: execution.source_row_ref,
  };
}

export function visitToNhisRow(visit: VisitFact): Record<string, unknown> {
  return {
    visit_no: visit.visit_no,
    adm_date: visit.admit_date,
    dscg_date: visit.discharge_date,
    in_days: visit.actual_inpatient_days,
    dept_code: visit.dept_code,
    source_row_ref: visit.source_row_ref ?? '',
  };
}

function chargeToViewRow(charge: ChargeLine): Record<string, unknown> {
  return {
    DETAIL_ID: charge.charge_line_id,
    BATCH_NO: charge.batch_no,
    VISIT_NO: charge.visit_no,
    SETTLE_NO: charge.settlement_uid,
    KC22_UID: charge.kc22_uid,
    ITEM_CODE: charge.item_code,
    ITEM_NAME: charge.item_name,
    AMOUNT: charge.amount,
    QTY: charge.quantity,
    UNIT: charge.unit,
    CHARGE_DATE: charge.charge_date,
    DEPT_CODE: charge.dept_code,
    DEPT_NAME: charge.dept_name,
    CATEGORY: charge.category,
    IS_DAILY: charge.is_daily_billed ? '是' : '否',
    SRC_ROW: charge.source_row_ref,
  };
}

function executionToViewRow(execution: ExecutionRecord): Record<string, unknown> {
  return {
    EXEC_UID: execution.execution_uid,
    VISIT_NO: execution.visit_no,
    EXEC_TYPE: execution.exec_type,
    EXEC_NAME: execution.exec_name,
    EXEC_CODE: execution.exec_code,
    EXEC_DATE: execution.exec_date,
    ANST_START_TIME: execution.anesthesia_start,
    ANST_END_TIME: execution.anesthesia_end,
    DEPT_CODE: execution.dept_code,
    OPERATOR_NAME: execution.operator_name,
    OPERATOR_CODE: execution.operator_code,
    ANST_NAME: execution.anesthesiologist_name,
    NURSE_NAME: execution.nurse_name,
    REPORT_REF: execution.report_ref,
    SRC_ROW: execution.source_row_ref,
  };
}

function visitToViewRow(visit: VisitFact): Record<string, unknown> {
  return {
    VISIT_NO: visit.visit_no,
    ADMIT_DATE: visit.admit_date,
    DISCHARGE_DATE: visit.discharge_date,
    IN_DAYS: visit.actual_inpatient_days,
    DEPT_CODE: visit.dept_code,
    SRC_ROW: visit.source_row_ref ?? '',
  };
}

/** 本地协议替身：按视图名返回对应表数据（仅测试与一致性对拍用） */
export function createViewExecutor(data: {
  charges: ChargeLine[];
  executions: ExecutionRecord[];
  visits: VisitFact[];
}): QueryExecutor {
  const specNames: Record<string, keyof typeof data> = {
    v_mip_charge_detail: 'charges',
    v_mip_execution_record: 'executions',
    v_mip_visit: 'visits',
  };
  return {
    async query(sql, binds) {
      const fromMatch = /FROM\s+([A-Za-z0-9_]+)/i.exec(sql);
      const viewName = fromMatch ? fromMatch[1].toLowerCase() : Object.keys(specNames).find((name) => sql.includes(name));
      if (!viewName) return [];
      const rows = data[specNames[viewName]].map((row) =>
        viewName === 'v_mip_charge_detail'
          ? chargeToViewRow(row as ChargeLine)
          : viewName === 'v_mip_execution_record'
            ? executionToViewRow(row as ExecutionRecord)
            : visitToViewRow(row as VisitFact),
      );
      if (binds.visitNo) {
        return rows.filter((row) => row.VISIT_NO === binds.visitNo);
      }
      return rows;
    },
  };
}

/** 本地协议替身：NHIS 结算清单接口响应（仅测试与一致性对拍用） */
export function createNhisFetch(data: {
  charges: ChargeLine[];
  executions: ExecutionRecord[];
  visits: VisitFact[];
}): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.includes('/api/v1/settlement-lists')) {
      return new Response(JSON.stringify({ code: '404', message: 'not found' }), { status: 404 });
    }
    const payload = {
      code: '0',
      message: '成功',
      version: 'XJ-K01-2021',
      data: {
        chargeList: data.charges.map(chargeToNhisRow),
        executionList: data.executions.map(executionToNhisRow),
        visitList: data.visits.map(visitToNhisRow),
      },
    };
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

type AnyRecord = Record<string, unknown>;

function compareEntities<T extends object>(
  entity: ConformanceDiff['entity'],
  fileRows: T[],
  otherRows: T[],
  keyField: keyof T,
  otherLabel: string,
  diffs: ConformanceDiff[],
): number {
  let compared = 0;
  const keyOf = (row: T): string => String((row as AnyRecord)[keyField as string]);
  const sortedFile = [...fileRows].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
  const otherMap = new Map(otherRows.map((row) => [keyOf(row), row]));
  for (const fileRow of sortedFile) {
    const key = keyOf(fileRow);
    const other = otherMap.get(key);
    if (!other) {
      diffs.push({ entity, key, field: '(整行)', file: '存在', other: '缺失', otherLabel });
      continue;
    }
    const fields = Object.keys(fileRow as AnyRecord);
    for (const field of fields) {
      compared += 1;
      const a = (fileRow as AnyRecord)[field];
      const b = (other as AnyRecord)[field];
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        diffs.push({ entity, key, field, file: JSON.stringify(a), other: JSON.stringify(b), otherLabel });
      }
    }
  }
  if (otherRows.length !== fileRows.length) {
    diffs.push({ entity, key: '(行数)', field: 'count', file: String(fileRows.length), other: String(otherRows.length), otherLabel });
  }
  return compared;
}

export function formatDiffTable(diffs: ConformanceDiff[]): string {
  const lines = [
    '| 实体 | 主键 | 字段 | 目录投递 | 对照形态 | 差异 |',
    '|------|------|------|----------|----------|------|',
  ];
  if (diffs.length === 0) {
    lines.push('| — | — | — | — | — | 无差异 |');
  } else {
    for (const diff of diffs) {
      lines.push(`| ${diff.entity} | ${diff.key} | ${diff.field} | ${diff.file} | ${diff.otherLabel}=${diff.other} | 不一致 |`);
    }
  }
  return lines.join('\n');
}

/** 跑三形态一致性对拍 */
export async function runConformance(samplePath: string, batchNo: string): Promise<ConformanceReport> {
  const fileResult = readDroppedFile(samplePath, batchNo);
  const canonical = {
    charges: fileResult.chargeLines,
    executions: fileResult.executions,
    visits: fileResult.visits,
  };

  const nhis = new NhisSettlementSource(
    { baseUrl: 'http://nhsa.local', token: 'conformance-token', tokenEnvName: 'NHSA_API_TOKEN', fetchImpl: createNhisFetch(canonical) },
    'XJ-K01-2021',
  );
  const nhisResult = await nhis.fetchBatch({ batch_no: batchNo });

  const oracle = new OracleViewSource({
    user: 'readonly',
    password: 'conformance-secret',
    connectString: 'localhost/ORCL',
    executor: createViewExecutor(canonical),
  });
  const oracleResult = await oracle.fetchBatch({ batch_no: batchNo });

  const diffs: ConformanceDiff[] = [];
  let compared = 0;
  compared += compareEntities('ChargeLine', fileResult.chargeLines, nhisResult.charges, 'charge_line_id', 'A 正式接口', diffs);
  compared += compareEntities('ChargeLine', fileResult.chargeLines, oracleResult.charges, 'charge_line_id', 'B Oracle 视图', diffs);
  compared += compareEntities('ExecutionRecord', fileResult.executions, nhisResult.executions, 'execution_uid', 'A 正式接口', diffs);
  compared += compareEntities('ExecutionRecord', fileResult.executions, oracleResult.executions, 'execution_uid', 'B Oracle 视图', diffs);
  compared += compareEntities('VisitFact', fileResult.visits, nhisResult.visits, 'visit_no', 'A 正式接口', diffs);
  compared += compareEntities('VisitFact', fileResult.visits, oracleResult.visits, 'visit_no', 'B Oracle 视图', diffs);

  return {
    batchNo,
    equal: diffs.length === 0,
    counts: {
      charges: fileResult.chargeLines.length,
      executions: fileResult.executions.length,
      visits: fileResult.visits.length,
    },
    fieldsCompared: compared,
    diffs,
    diffTable: formatDiffTable(diffs),
    origins: ['file-drop', 'http-api/nhis', 'db-view/oracle'],
  };
}

/** 视图契约类型出口（供测试断言视图列） */
export type { ViewSpec };
