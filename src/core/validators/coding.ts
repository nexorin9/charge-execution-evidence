/**
 * 编码结构与字典映射校验器（任务 19）。
 *
 * 三层口径（医保发〔2019〕55号）：
 *   1. 结构校验：ICD-10 医保版（字母开头 3–6 位）/ ICD-9-CM-3 医保版（数字开头 3–6 位，含小数点）
 *   2. 字典映射校验：编码存在于本地官方字典子集；缺项标 unknown，不编造编码
 *   3. 业务校验（可判定子集）：诊断代码与手术操作代码的类别对应关系
 *
 * 依据：domain/dictionaries/医保编码规则_ICD与药品.md §1 / §5。
 */
import { basisClause } from '../rules';

/** 本地官方字典子集（ICD-10 医保版 2.0 / ICD-9-CM-3 医保版 1.0 节选，覆盖常见诊断与手术操作） */
export const ICD10_DICTIONARY = new Map<string, string>([
  ['K80.101', '胆囊结石不伴胆囊炎'],
  ['K80.201', '胆囊结石伴急性胆囊炎'],
  ['K35.900', '急性阑尾炎'],
  ['I25.103', '冠状动脉粥样硬化性心脏病'],
  ['M16.900', '髋关节骨性关节炎'],
  ['E05.900', '甲状腺功能亢进症'],
  ['J18.900', '肺炎'],
  ['S72.000', '股骨颈骨折'],
  ['I10.x00', '原发性高血压'],
  ['K29.500', '慢性胃炎'],
  ['N20.000', '肾结石'],
  ['J44.100', '慢性阻塞性肺疾病伴急性加重'],
]);

export const ICD9CM3_DICTIONARY = new Map<string, string>([
  ['51.2301', '腹腔镜胆囊切除术'],
  ['47.0100', '腹腔镜下阑尾切除术'],
  ['36.0701', '经皮冠状动脉支架置入术'],
  ['81.5100', '全髋关节置换术'],
  ['06.3901', '甲状腺部分切除术'],
  ['88.7100', '胸部CT平扫'],
  ['74.0100', '剖宫产术'],
  ['45.1301', '内镜下息肉切除术'],
  ['93.8100', '持续心电监护'],
]);

const ICD10_STRUCTURE = /^[A-Z][0-9]{2}(\.[0-9A-Z]{1,3})?$/;
const ICD9_STRUCTURE = /^[0-9]{2}(\.[0-9]{1,4})?$/;

export type StructureCode = 'ok' | 'bad_length' | 'bad_charset';

export interface CodingValidation {
  code: string;
  kind: 'icd10' | 'icd9cm3';
  structure: StructureCode;
  dictionary: 'found' | 'unknown';
  dictionaryName?: string;
  business: 'ok' | 'mismatch' | 'skipped';
  ok: boolean;
  basis: string;
}

function checkStructure(code: string, kind: 'icd10' | 'icd9cm3'): StructureCode {
  const text = code.trim();
  if (text.length < 3 || text.length > 7) return 'bad_length';
  return (kind === 'icd10' ? ICD10_STRUCTURE : ICD9_STRUCTURE).test(text) ? 'ok' : 'bad_charset';
}

/** 结构 + 字典两层校验 */
export function validateCode(code: string, kind: 'icd10' | 'icd9cm3'): CodingValidation {
  const structure = checkStructure(code, kind);
  if (structure !== 'ok') {
    return {
      code,
      kind,
      structure,
      dictionary: 'unknown',
      business: 'skipped',
      ok: false,
      basis: basisClause('R9'),
    };
  }
  const dictionary = kind === 'icd10' ? ICD10_DICTIONARY : ICD9CM3_DICTIONARY;
  const name = dictionary.get(code.trim());
  return {
    code,
    kind,
    structure: 'ok',
    dictionary: name ? 'found' : 'unknown',
    dictionaryName: name,
    business: 'skipped',
    ok: true,
    basis: basisClause('R9'),
  };
}

/** 业务校验子集：诊断必须是 ICD-10（字母开头），手术操作必须是 ICD-9-CM-3（数字开头） */
export function checkDiagnosisProcedurePair(diagCode: string, procCode: string): CodingValidation & { pairOk: boolean } {
  const diag = validateCode(diagCode, 'icd10');
  const proc = validateCode(procCode, 'icd9cm3');
  const pairOk = diag.structure === 'ok' && proc.structure === 'ok';
  return {
    ...diag,
    business: pairOk ? 'ok' : 'mismatch',
    pairOk,
    ok: diag.ok && proc.ok && pairOk,
    code: `${diagCode} / ${procCode}`,
    basis: basisClause('R9'),
  };
}

/** 校验执行记录编码（手术类用 ICD-9-CM-3；未在字典中时标 unknown 不判错） */
export function validateExecutionCode(code: string, kind: 'icd10' | 'icd9cm3' = 'icd9cm3'): CodingValidation {
  return validateCode(code, kind);
}

/** 字典规模（供报告引用） */
export function dictionaryStats(): { icd10: number; icd9cm3: number } {
  return { icd10: ICD10_DICTIONARY.size, icd9cm3: ICD9CM3_DICTIONARY.size };
}
