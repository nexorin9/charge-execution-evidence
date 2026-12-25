/**
 * 模型调用审计与 PII 白名单扫描（任务 39）。
 */
import { describe, expect, it } from 'vitest';
import {
  MODEL_WHITELIST_FIELDS,
  enforceWhitelist,
  isPiiFree,
  maskFragment,
  scanPII,
  whitelistCandidate,
  whitelistCharge,
} from '../src/model/pii';
import { buildPromptPayload } from '../src/model/versioning';
import { makeCharge, makeExec } from './helpers/fixtures';

const dirtyCharge = makeCharge({
  charge_line_id: 'CL-PII',
  visit_no: 'V2024110001',
  settlement_uid: 'LS2024110001',
  patient_name: '张三',
  item_name: '患者姓名：张三 腹腔镜胆囊切除术',
} as never);

describe('PII 模式扫描', () => {
  it('识别身份证 / 手机号 / 患者姓名 / 住院号 / 病案号 / 门诊号 六类', () => {
    const cases: Array<[string, string]> = [
      ['身份证 11010519491231002X 结束', 'ID_CARD'],
      ['联系电话 13812345678 备用', 'PHONE'],
      ['患者姓名：李四 男', 'PATIENT_NAME'],
      ['住院号：V2024110001 本次', 'VISIT_NO'],
      ['病案号：BA20241101', 'MEDICAL_RECORD_NO'],
      ['门诊号：MZ20241101', 'OUTPATIENT_NO'],
    ];
    for (const [text, type] of cases) {
      const hits = scanPII(text);
      expect(hits.map((hit) => hit.type)).toContain(type);
      // 命中片段必须已遮蔽，不得保留原文
      for (const hit of hits) {
        expect(hit.masked).toMatch(/\*/);
      }
    }
    expect(isPiiFree('腹腔镜胆囊切除术 / 330103001 / 2024-11-05 / 普外科')).toBe(true);
    expect(scanPII('')).toEqual([]);
  });

  it('maskFragment 保留首尾并遮蔽中间', () => {
    expect(maskFragment('张三')).toBe('**');
    expect(maskFragment('11010519491231002X')).toBe('11**************2X');
    expect(maskFragment('13812345678')).toBe('13*******78');
  });
});

describe('白名单投影：患者标识不入模', () => {
  it('费用行只保留 4 个白名单字段；执行记录只保留 6 个白名单字段', () => {
    expect([...MODEL_WHITELIST_FIELDS]).toEqual(
      expect.arrayContaining(['item_name', 'item_code', 'dept_name', 'charge_date', 'exec_name', 'exec_code', 'exec_date', 'exec_type']),
    );
    const projected = whitelistCharge(dirtyCharge as never) as unknown as Record<string, unknown>;
    expect(Object.keys(projected).sort()).toEqual(['charge_date', 'dept_name', 'item_code', 'item_name']);
    expect(projected).not.toHaveProperty('visit_no');
    expect(projected).not.toHaveProperty('patient_name');
    expect(projected).not.toHaveProperty('amount');
    expect(projected).not.toHaveProperty('settlement_uid');

    const exec = makeExec({ execution_uid: 'EX-1', visit_no: 'V2024110001', operator_name: '术者甲', nurse_name: '护士乙' });
    const execProjected = whitelistCandidate(exec) as unknown as Record<string, unknown>;
    expect(Object.keys(execProjected).sort()).toEqual(['dept_name', 'exec_code', 'exec_date', 'exec_name', 'exec_type', 'execution_uid']);
    expect(execProjected).not.toHaveProperty('operator_name');
    expect(execProjected).not.toHaveProperty('visit_no');
  });

  it('enforceWhitelist 把越界字段（visit_no / patient_name / operator_name）直接剔除，只留白名单键', () => {
    const filtered = enforceWhitelist({ item_name: 'x', item_code: 'y', visit_no: 'V1', patient_name: '张三', operator_name: '术者甲' });
    expect(filtered).toEqual({ item_name: 'x', item_code: 'y' });
    expect(filtered).not.toHaveProperty('visit_no');
    expect(filtered).not.toHaveProperty('patient_name');
  });

  it('提示载荷（含系统模板构造的用户消息）整体 PII 扫描通过；消毒后的样例全量无命中', () => {
    const cleanCharge = makeCharge({ item_name: '腹腔镜胆囊切除术', item_code: '330103001' });
    const { userMessage, payload } = buildPromptPayload(cleanCharge, [makeExec({ execution_uid: 'EX-1' })], 'rank-v2');
    expect(scanPII(userMessage)).toEqual([]);
    expect(JSON.stringify(payload)).not.toContain('V-TEST');
    expect(userMessage).not.toContain('V-TEST');
    expect(userMessage).not.toContain('术者甲');
  });
});
