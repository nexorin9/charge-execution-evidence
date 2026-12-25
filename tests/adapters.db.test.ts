/**
 * 取数适配层 B：HIS Oracle 只读视图（任务 10）——字段改名 / 权限不足 / 视图不存在 / GBK 解码。
 * 本地无 node-oracledb 与 Oracle 实例：查询执行器用替身（注入 QueryExecutor），
 * 真实驱动路径（createOracleExecutor 动态 import('oracledb')）保持正式协议，未实连范围在报告中注明。
 */
import { describe, expect, it } from 'vitest';
import iconv from 'iconv-lite';
import { AdapterError } from '../src/adapters/errors';
import {
  createOracleExecutor,
  decodeGbkBytes,
  decodeRow,
  oracleConfigFromEnv,
  translateDbError,
  type QueryExecutor,
} from '../src/adapters/db-view/client';
import { OracleViewSource } from '../src/adapters/db-view/oracle';
import { VIEW_SPECS, assertViewColumns, remapViewRow } from '../src/adapters/db-view/schema';
import { fetchAggregated } from '../src/adapters/ports';

const chargeRow = {
  DETAIL_ID: 'CL-D1',
  BATCH_NO: 'B1',
  VISIT_NO: 'V1',
  SETTLE_NO: 'LS1',
  KC22_UID: 'K1',
  ITEM_CODE: '330103001',
  ITEM_NAME: '腹腔镜胆囊切除术',
  AMOUNT: 4200,
  QTY: 1,
  UNIT: '次',
  CHARGE_DATE: '2024-11-05',
  DEPT_CODE: '0301',
  DEPT_NAME: '普外科',
  CATEGORY: '手术类',
  IS_DAILY: '否',
  SRC_ROW: 'v#1',
};

const execRow = {
  EXEC_UID: 'EX-D1',
  VISIT_NO: 'V1',
  EXEC_TYPE: 'surgery',
  EXEC_NAME: '腹腔镜胆囊切除术',
  EXEC_CODE: '330103001',
  EXEC_DATE: '2024-11-05',
  ANST_START_TIME: '',
  ANST_END_TIME: '',
  DEPT_CODE: '0301',
  OPERATOR_NAME: '术者甲',
  OPERATOR_CODE: 'D001',
  ANST_NAME: '',
  NURSE_NAME: '',
  REPORT_REF: '手术记录:OP-1',
  SRC_ROW: 'v#2',
};

const visitRow = {
  VISIT_NO: 'V1',
  ADMIT_DATE: '2024-11-01',
  DISCHARGE_DATE: '2024-11-12',
  IN_DAYS: 11,
  DEPT_CODE: '0301',
  SRC_ROW: 'v#3',
};

function executorWith(rows: Array<Record<string, unknown>>, hook?: (sql: string) => void): QueryExecutor {
  return {
    async query(sql) {
      hook?.(sql);
      return rows;
    },
  };
}

describe('视图契约与字段改名', () => {
  it('三张只读视图契约齐备（v_mip_charge_detail / v_mip_execution_record / v_mip_visit）', () => {
    expect(VIEW_SPECS.charges.name).toBe('v_mip_charge_detail');
    expect(VIEW_SPECS.executions.name).toBe('v_mip_execution_record');
    expect(VIEW_SPECS.visits.name).toBe('v_mip_visit');
    expect(VIEW_SPECS.charges.required).toContain('DETAIL_ID');
    expect(VIEW_SPECS.executions.required).toContain('EXEC_UID');
    expect(VIEW_SPECS.visits.required).toContain('IN_DAYS');
  });

  it('字段改名（缺必需列）→ E_COLUMN_RENAMED，提示期望列名与实际缺失列', () => {
    try {
      assertViewColumns('charges', Object.keys({ ...chargeRow, DETAIL_ID: undefined }).filter((key) => key !== 'DETAIL_ID'));
      expect.unreachable('应当报列缺失');
    } catch (error) {
      expect(error).toBeInstanceOf(AdapterError);
      expect((error as AdapterError).code).toBe('E_COLUMN_RENAMED');
      expect((error as AdapterError).detail.join()).toContain('DETAIL_ID');
      expect((error as AdapterError).detail.join()).toContain('期望列');
    }
    // 大小写不敏感；列齐全则通过
    expect(() => assertViewColumns('visits', Object.keys(visitRow).map((c) => c.toLowerCase()))).not.toThrow();
  });

  it('remapViewRow 只映射契约列，日期时间截断到日期', () => {
    const mapped = remapViewRow('charges', { ...chargeRow, CHARGE_DATE: '2024-11-05 09:10:00', UNRELATED: 'x' });
    expect(mapped.charge_line_id).toBe('CL-D1');
    expect(mapped.charge_date).toBe('2024-11-05');
    expect(mapped.is_daily_billed).toBe('否');
    expect(mapped.UNRELATED).toBeUndefined();
  });
});

describe('Oracle 只读视图来源（本地替身执行器）', () => {
  it('正常取数：三视图并发取回并映射为内部结构；按 visit_no 过滤', async () => {
    const sqls: string[] = [];
    const executor: QueryExecutor = {
      async query(sql) {
        sqls.push(sql);
        const view = /FROM\s+([A-Za-z0-9_]+)/i.exec(sql)?.[1];
        if (view === 'v_mip_charge_detail') return [chargeRow];
        if (view === 'v_mip_execution_record') return [execRow];
        return [visitRow];
      },
    };
    const source = OracleViewSource.fromEnv({ HIS_DB_USER: 'ro', HIS_DB_PASSWORD: 'secret', HIS_DB_CONNECT_STRING: 'db/ORCL' }, executor);
    expect(source.origin).toBe('db-view/oracle');
    const result = await fetchAggregated(source, { batch_no: 'B1', visit_no: 'V1' });
    expect(result.charges).toHaveLength(1);
    expect(result.charges[0]).toMatchObject({ charge_line_id: 'CL-D1', item_name: '腹腔镜胆囊切除术', amount: 4200, charge_date: '2024-11-05', dept_code: '0301' });
    expect(result.executions[0]).toMatchObject({ execution_uid: 'EX-D1', exec_type: 'surgery', operator_name: '术者甲', report_ref: '手术记录:OP-1' });
    expect(result.visits[0]).toMatchObject({ visit_no: 'V1', admit_date: '2024-11-01', actual_inpatient_days: 11 });
    expect(sqls.every((sql) => sql.includes('WHERE'))).toBe(true);
    expect(sqls.some((sql) => sql.includes('AND VISIT_NO = :visitNo'))).toBe(true);
  });

  it('视图返回列缺少必需列（字段改名）：E_COLUMN_RENAMED 原样抛出，不猜列名', async () => {
    const renamed = { ...chargeRow } as Record<string, unknown>;
    delete renamed.DETAIL_ID;
    const source = new OracleViewSource({ user: 'ro', password: 'p', connectString: 'c', executor: executorWith([renamed]) });
    try {
      await source.fetchBatch({ batch_no: 'B1' });
      expect.unreachable('应当报字段改名');
    } catch (error) {
      expect(error).toBeInstanceOf(AdapterError);
      expect((error as AdapterError).code).toBe('E_COLUMN_RENAMED');
      expect((error as AdapterError).detail.join()).toContain('DETAIL_ID');
    }
  });

  it('权限不足 / 视图不存在：错误翻译为 E_DB_PERMISSION / E_VIEW_MISSING', () => {
    expect(translateDbError(new Error('ORA-01031: insufficient privileges')).code).toBe('E_DB_PERMISSION');
    expect(translateDbError(new Error('ORA-00942: table or view does not exist')).code).toBe('E_VIEW_MISSING');
    expect(translateDbError(new Error('ORA-00904: "AMOUNT": invalid identifier')).code).toBe('E_COLUMN_RENAMED');
    expect(translateDbError(new Error('ORA-12541: TNS:no listener')).code).toBe('E_DB_CONNECT');
  });

  it('执行器抛出权限错误时按 E_DB_PERMISSION 透传', async () => {
    const failing: QueryExecutor = {
      async query() {
        throw translateDbError(new Error('ORA-01031: insufficient privileges'));
      },
    };
    const source = new OracleViewSource({ user: 'ro', password: 'p', connectString: 'c', executor: failing });
    await expect(source.fetchBatch({ batch_no: 'B1' })).rejects.toMatchObject({ code: 'E_DB_PERMISSION' });
  });

  it('执行器未知异常 → E_DB_CONNECT（附视图名）', async () => {
    const failing: QueryExecutor = {
      async query() {
        throw new Error('ECONNREFUSED');
      },
    };
    const source = new OracleViewSource({ user: 'ro', password: 'p', connectString: 'c', executor: failing });
    await expect(source.fetchBatch({ batch_no: 'B1' })).rejects.toMatchObject({ code: 'E_DB_CONNECT' });
  });
});

describe('GBK / GB18030 解码与凭据', () => {
  it('GBK 字节解码出生僻字（欧阳𡈽）', () => {
    const text = '患者姓名：欧阳𡈽，项目：腹腔镜胆囊切除术';
    const buffer = iconv.encode(text, 'gb18030');
    expect(decodeGbkBytes(buffer)).toBe(text);
  });

  it('decodeRow 仅把 Buffer 字段按 GB18030 解码，其余原样保留', () => {
    const row = decodeRow({ ITEM_NAME: iconv.encode('血常规检查', 'gb18030'), AMOUNT: 35, NULL_COL: null });
    expect(row.ITEM_NAME).toBe('血常规检查');
    expect(row.AMOUNT).toBe(35);
    expect(row.NULL_COL).toBeNull();
  });

  it('账号 / 密码 / 连接串只从环境变量读；未配置时 createOracleExecutor 给 E_CONFIG_MISSING', async () => {
    const cfg = oracleConfigFromEnv({ HIS_DB_USER: 'u', HIS_DB_PASSWORD: 'p', HIS_DB_CONNECT_STRING: 'dsn' });
    expect(cfg).toEqual({ user: 'u', password: 'p', connectString: 'dsn' });
    const empty = oracleConfigFromEnv({});
    expect(empty).toEqual({ user: '', password: '', connectString: '' });
    const executor = createOracleExecutor(empty);
    await expect(executor.query('SELECT 1', {})).rejects.toMatchObject({ code: 'E_CONFIG_MISSING' });
  });
});
