/**
 * 编码结构与字典映射校验器（任务 19）：ICD-10 / ICD-9-CM-3。
 */
import { describe, expect, it } from 'vitest';
import {
  ICD10_DICTIONARY,
  ICD9CM3_DICTIONARY,
  checkDiagnosisProcedurePair,
  dictionaryStats,
  validateCode,
  validateExecutionCode,
} from '../src/core/validators/coding';

describe('编码结构 + 字典两层校验', () => {
  it('ICD-10：结构合法且字典命中 → ok + 字典名 + 依据引用', () => {
    const result = validateCode('K80.201', 'icd10');
    expect(result.structure).toBe('ok');
    expect(result.dictionary).toBe('found');
    expect(result.dictionaryName).toContain('胆囊');
    expect(result.ok).toBe(true);
    expect(result.basis).toContain('医保编码规则');
  });

  it('结构非法：长度不足 / 字符集不符分别识别为 bad_length / bad_charset', () => {
    expect(validateCode('K8', 'icd10').structure).toBe('bad_length');
    expect(validateCode('K80.2011', 'icd10').structure).toBe('bad_length');
    expect(validateCode('8801', 'icd10').structure).toBe('bad_charset');
    expect(validateCode('AB12', 'icd10').structure).toBe('bad_charset');
    expect(validateCode('K80.201', 'icd10').ok).toBe(true);
    expect(validateCode('88', 'icd9cm3').structure).toBe('bad_length');
    expect(validateCode('AB01', 'icd9cm3').structure).toBe('bad_charset');
  });

  it('结构合法但字典未收录：不判错，标 unknown 供人工核对', () => {
    const result = validateCode('Z99.9', 'icd10');
    expect(result.structure).toBe('ok');
    expect(result.dictionary).toBe('unknown');
    expect(result.ok).toBe(true);
    expect(result.business).toBe('skipped');
    // 字典未收录的 ICD-9-CM-3
    expect(validateExecutionCode('99.99').dictionary).toBe('unknown');
  });

  it('诊断 / 手术配对被交换（字母码填到手术、数字码填到诊断）判 mismatch', () => {
    const good = checkDiagnosisProcedurePair('K80.201', '51.2301');
    expect(good.pairOk).toBe(true);
    expect(good.business).toBe('ok');
    expect(good.ok).toBe(true);

    const swapped = checkDiagnosisProcedurePair('51.2301', 'K80.201');
    expect(swapped.pairOk).toBe(false);
    expect(swapped.business).toBe('mismatch');
    expect(swapped.ok).toBe(false);
  });

  it('执行编码校验默认按 ICD-9-CM-3，可切 ICD-10；字典规模可查', () => {
    const surgery = validateExecutionCode('51.2301');
    expect(surgery.kind).toBe('icd9cm3');
    expect(surgery.dictionary).toBe('found');
    expect(surgery.dictionaryName).toContain('胆囊');

    const diag = validateExecutionCode('K80.201', 'icd10');
    expect(diag.kind).toBe('icd10');
    expect(diag.dictionary).toBe('found');

    const stats = dictionaryStats();
    expect(stats.icd10).toBe(ICD10_DICTIONARY.size);
    expect(stats.icd9cm3).toBe(ICD9CM3_DICTIONARY.size);
    expect(stats.icd10).toBeGreaterThan(0);
    expect(stats.icd9cm3).toBeGreaterThan(0);
  });
});
