/**
 * 主诊断 / 主手术唯一性与离院方式联动校验器（任务 20），对照官方案例 qc-001 / qc-002 / qc-003 / qc-008。
 */
import { describe, expect, it } from 'vitest';
import { validateManifest } from '../src/core/validators/manifest';

const valid = {
  primaryDiagnosisCount: 1,
  procedureCount: 2,
  primaryProcedureCount: 1,
  dischargeMode: '1',
  hasInpatientInfo: true,
  hasOutpatientInfo: false,
  partition: '住院' as const,
};

describe('清单主诊断 / 主手术 / 离院方式联动', () => {
  it('合法清单：无问题，依据回填规则 R11', () => {
    const result = validateManifest(valid);
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.basis).toContain('domain/');
  });

  it('qc-001 主诊断不唯一（0 个或多个）均报 E_PRIMARY_DIAG_NOT_UNIQUE', () => {
    for (const count of [0, 2, 3]) {
      const result = validateManifest({ ...valid, primaryDiagnosisCount: count });
      expect(result.ok).toBe(false);
      expect(result.issues.map((issue) => issue.code)).toContain('E_PRIMARY_DIAG_NOT_UNIQUE');
      expect(result.issues[0].rule).toBe('R11');
    }
  });

  it('qc-002 有手术操作但主手术不唯一报错；无手术操作时不要求主手术', () => {
    const bad = validateManifest({ ...valid, procedureCount: 2, primaryProcedureCount: 0 });
    expect(bad.ok).toBe(false);
    expect(bad.issues.map((issue) => issue.code)).toEqual(['E_PRIMARY_PROCEDURE_NOT_UNIQUE']);
    expect(bad.issues[0].message).toContain('qc-002');

    const noProcedure = validateManifest({ ...valid, procedureCount: 0, primaryProcedureCount: 0 });
    expect(noProcedure.ok).toBe(true);
    const omitted = validateManifest({ primaryDiagnosisCount: 1, hasInpatientInfo: true, hasOutpatientInfo: false });
    expect(omitted.ok).toBe(true);
  });

  it('qc-003 离院方式 2 / 3 时必须填拟接收机构名称与代码', () => {
    const missingBoth = validateManifest({ ...valid, dischargeMode: '2' });
    expect(missingBoth.ok).toBe(false);
    expect(missingBoth.issues.map((issue) => issue.code)).toContain('E_RECEIVING_ORG_REQUIRED');
    expect(missingBoth.issues[0].message).toContain('拟接收医疗机构名称');
    expect(missingBoth.issues[0].message).toContain('拟接收医疗机构代码');

    const onlyName = validateManifest({ ...valid, dischargeMode: '3', receivingOrgName: '某社区卫生服务中心' });
    expect(onlyName.issues[0].message).toContain('代码');
    expect(onlyName.issues[0].message).not.toContain('名称');

    const complete = validateManifest({
      ...valid,
      dischargeMode: '2',
      receivingOrgName: '某三级医院',
      receivingOrgCode: 'H0001',
    });
    expect(complete.ok).toBe(true);
    // 离院方式 1 不要求
    expect(validateManifest({ ...valid, dischargeMode: '1' }).ok).toBe(true);
  });

  it('qc-008 分区互斥：住院与门诊慢特病两区信息不得同时填报', () => {
    const both = validateManifest({ ...valid, hasOutpatientInfo: true });
    expect(both.ok).toBe(false);
    expect(both.issues.map((issue) => issue.code)).toContain('E_PARTITION_MUTEX');
    expect(both.basis).toContain('门诊慢特病');

    const outpatientWithInpatient = validateManifest({
      primaryDiagnosisCount: 1,
      procedureCount: 0,
      dischargeMode: '1',
      partition: '门诊慢特病',
      hasInpatientInfo: true,
      hasOutpatientInfo: true,
    });
    expect(outpatientWithInpatient.issues.filter((issue) => issue.code === 'E_PARTITION_MUTEX').length).toBeGreaterThanOrEqual(2);
  });

  it('多个问题同时存在时全部列出（不因第一条失败短路）', () => {
    const result = validateManifest({
      primaryDiagnosisCount: 2,
      procedureCount: 1,
      primaryProcedureCount: 1,
      dischargeMode: '3',
      hasInpatientInfo: true,
      hasOutpatientInfo: true,
    });
    expect(result.issues.map((issue) => issue.code).sort()).toEqual(
      ['E_PRIMARY_DIAG_NOT_UNIQUE', 'E_PARTITION_MUTEX', 'E_RECEIVING_ORG_REQUIRED'].sort(),
    );
    expect(result.basis).toContain('主诊断有且只有一个');
    expect(result.basis).toContain('门诊慢特病');
  });
});
