/**
 * 测试夹具工厂：只构造结构合法的领域对象，不写死判定结论。
 * 金额/日期/编码为脱敏样例值，人名使用占位（术者甲 / 护士乙）。
 */
import type {
  ChargeCategory,
  ChargeFact,
  ChargeLine,
  ExecType,
  ExecutionRecord,
  VisitFact,
} from '../../src/core/types';
import { basisClause } from '../../src/core/rules';

let seq = 0;
const nextId = (prefix: string) => `${prefix}-${++seq}`;

export function makeCharge(overrides: Partial<ChargeLine> = {}): ChargeLine {
  const id = overrides.charge_line_id ?? nextId('CL');
  const category: ChargeCategory = overrides.category ?? '手术类';
  return {
    charge_line_id: id,
    batch_no: 'B-TEST',
    visit_no: 'V-TEST',
    settlement_uid: 'LS-TEST',
    kc22_uid: 'KC22-1',
    item_code: '330103001',
    item_name: '腹腔镜胆囊切除术',
    amount: 4200,
    quantity: 1,
    unit: '次',
    charge_date: '2024-11-05',
    dept_code: '0301',
    dept_name: '普外科',
    category,
    is_daily_billed: category === '按日计费类',
    source_row_ref: `B-TEST.xlsx#医疗费用明细#4`,
    ...overrides,
  };
}

export function makeExec(overrides: Partial<ExecutionRecord> = {}): ExecutionRecord {
  const uid = overrides.execution_uid ?? nextId('EX');
  return {
    execution_uid: uid,
    visit_no: 'V-TEST',
    exec_type: 'surgery' as ExecType,
    exec_name: '腹腔镜胆囊切除术',
    exec_code: '330103001',
    exec_date: '2024-11-05',
    anesthesia_start: '2024-11-05 09:10',
    anesthesia_end: '2024-11-05 11:40',
    dept_code: '0301',
    operator_name: '术者甲',
    operator_code: 'D001',
    anesthesiologist_name: '麻醉医师乙',
    nurse_name: '',
    report_ref: '手术记录:OP-20241105-001',
    source_row_ref: 'B-TEST.xlsx#执行记录#2',
    ...overrides,
  };
}

export function makeVisit(overrides: Partial<VisitFact> = {}): VisitFact {
  return {
    visit_no: 'V-TEST',
    admit_date: '2024-11-01',
    discharge_date: '2024-11-12',
    actual_inpatient_days: 11,
    dept_code: '0301',
    source_row_ref: 'B-TEST.xlsx#住院登记#2',
    ...overrides,
  };
}

export function makeFact(overrides: Partial<ChargeFact> = {}): ChargeFact {
  const charge = overrides.charge_line ?? makeCharge();
  return {
    charge_line: charge,
    execution_uid: 'EX-1',
    evidence_refs: [
      { kind: '费用行', ref: charge.charge_line_id, source_row_ref: charge.source_row_ref, label: '收费明细行' },
      {
        kind: '执行事实',
        ref: 'EX-1',
        source_row_ref: 'B-TEST.xlsx#执行记录#2',
        label: '执行时间 2024-11-05 · 术者 术者甲 · 责任护士 护士乙',
      },
    ],
    is_derived: false,
    bind_state: '已装配',
    confidence: 0.92,
    matched_by: 'rule:R4',
    basis_clause: basisClause('R4'),
    missing_records: [],
    confirm_by: undefined,
    confirm_at: undefined,
    ...overrides,
  };
}
