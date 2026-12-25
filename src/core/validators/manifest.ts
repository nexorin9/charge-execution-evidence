/**
 * 主诊断 / 主手术唯一性与离院方式联动校验器（任务 20）。
 *
 * 依据：《医疗保障基金结算清单字段规范》§3 第 4 条与官方案例 qc-001 / qc-002 / qc-003 / qc-008：
 *  - 主诊断有且只有一个；
 *  - 手术操作不为空时主手术操作有且只有一个；
 *  - 离院方式为 2 或 3 时拟接收机构名称与代码必有值；
 *  - 分区互斥：住院患者不填门诊慢特病诊疗信息，门诊慢特病患者不填住院诊疗信息。
 */
import { basisClause } from '../rules';

export interface ManifestInput {
  /** 主诊断标记数量（primary_diag_flag = 1 的行数） */
  primaryDiagnosisCount: number;
  /** 手术操作条数（不填视为 0） */
  procedureCount?: number;
  /** 主手术操作标记数量 */
  primaryProcedureCount?: number;
  /** 离院方式代码：1 医嘱离院 / 2 医嘱转院 / 3 医嘱转社区 / 4 死亡 / 5 其他 */
  dischargeMode?: string;
  receivingOrgName?: string;
  receivingOrgCode?: string;
  /** 住院诊疗信息是否有值 */
  hasInpatientInfo?: boolean;
  /** 门诊慢特病诊疗信息是否有值 */
  hasOutpatientInfo?: boolean;
  partition?: '住院' | '门诊慢特病';
}

export interface ManifestIssue {
  rule: 'R11' | 'R12';
  code: string;
  field: string;
  message: string;
}

export interface ManifestValidation {
  ok: boolean;
  issues: ManifestIssue[];
  basis: string;
}

const round = (value: number | undefined): number => (Number.isFinite(value) ? Number(value) : 0);

export function validateManifest(input: ManifestInput): ManifestValidation {
  const issues: ManifestIssue[] = [];

  // R11-1 主诊断唯一
  if (round(input.primaryDiagnosisCount) !== 1) {
    issues.push({
      rule: 'R11',
      code: 'E_PRIMARY_DIAG_NOT_UNIQUE',
      field: 'primary_diagnosis_flag',
      message: `主诊断数量为 ${round(input.primaryDiagnosisCount)}，要求有且只有一个（qc-001）`,
    });
  }

  // R11-2 主手术操作唯一（手术操作不为空时）
  const procedureCount = round(input.procedureCount);
  if (procedureCount > 0 && round(input.primaryProcedureCount) !== 1) {
    issues.push({
      rule: 'R11',
      code: 'E_PRIMARY_PROCEDURE_NOT_UNIQUE',
      field: 'primary_procedure_flag',
      message: `手术操作 ${procedureCount} 条，主手术操作数量为 ${round(input.primaryProcedureCount)}，要求有且只有一个（qc-002）`,
    });
  }

  // R11-3 离院方式 2 / 3 时拟接收机构必填
  const mode = (input.dischargeMode ?? '').trim();
  if (mode === '2' || mode === '3') {
    const missing: string[] = [];
    if (!input.receivingOrgName?.trim()) missing.push('拟接收医疗机构名称');
    if (!input.receivingOrgCode?.trim()) missing.push('拟接收医疗机构代码');
    if (missing.length > 0) {
      issues.push({
        rule: 'R11',
        code: 'E_RECEIVING_ORG_REQUIRED',
        field: 'receiving_org_name / receiving_org_code',
        message: `离院方式为 ${mode} 时缺少：${missing.join('、')}（qc-003）`,
      });
    }
  }

  // R12 分区互斥
  if (input.hasInpatientInfo && input.hasOutpatientInfo) {
    issues.push({
      rule: 'R12',
      code: 'E_PARTITION_MUTEX',
      field: 'inpatient_info / outpatient_special_info',
      message: '住院诊疗信息与门诊慢特病诊疗信息同时填报，违反分区互斥（qc-008）',
    });
  }
  if (input.partition === '住院' && input.hasOutpatientInfo) {
    issues.push({
      rule: 'R12',
      code: 'E_PARTITION_MUTEX',
      field: 'outpatient_special_info',
      message: '住院患者不得填写门诊慢特病诊疗信息（qc-008）',
    });
  }
  if (input.partition === '门诊慢特病' && input.hasInpatientInfo) {
    issues.push({
      rule: 'R12',
      code: 'E_PARTITION_MUTEX',
      field: 'inpatient_info',
      message: '门诊慢特病患者不得填写住院诊疗信息（qc-008）',
    });
  }

  const rulesUsed = [...new Set(issues.map((issue) => issue.rule))];
  const basis = rulesUsed.length > 0 ? rulesUsed.map((id) => basisClause(id)).join('；') : basisClause('R11');
  return { ok: issues.length === 0, issues, basis };
}
