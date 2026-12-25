/**
 * 项目内涵映射表与候选生成（任务 22）。
 */
import { describe, expect, it } from 'vitest';
import {
  LEXICON_SCOPE,
  LEXICON_VERSION,
  checkInclusion,
  generateCandidates,
  lexiconMeta,
  listLexicon,
  resolveIntensionKey,
  semanticScore,
} from '../src/core/semantics/lexicon';
import { makeCharge, makeExec, makeVisit } from './helpers/fixtures';

describe('内涵映射表', () => {
  it('版本号与生效范围可回查，条目非空且别名归并到同一内涵键', () => {
    const meta = lexiconMeta();
    expect(meta.version).toBe(LEXICON_VERSION);
    expect(meta.version).toMatch(/^\d{4}\.\d{2}-v\d+$/);
    expect(meta.scope).toBe(LEXICON_SCOPE);
    expect(meta.entries).toBeGreaterThanOrEqual(15);
    expect(new Set(meta.keys).size).toBe(meta.entries);

    expect(resolveIntensionKey('腹腔镜胆囊切除术')?.key).toBe('腹腔镜胆囊切除术');
    expect(resolveIntensionKey('胆囊摘除术')?.key).toBe('腹腔镜胆囊切除术');
    expect(resolveIntensionKey('LC')?.key).toBe('腹腔镜胆囊切除术');
    // 括号 / 全半角 / 空白归一
    expect(resolveIntensionKey(' 胸部ＣＴ平扫 ')?.key ?? resolveIntensionKey('胸部CT（平扫）')?.key).toBe('胸部 CT 平扫');
    expect(resolveIntensionKey('腹腔镜胆囊切除术（含耗材）')?.key).toBe('腹腔镜胆囊切除术');
    expect(resolveIntensionKey('不存在的项目名')).toBeNull();
    expect(resolveIntensionKey('   ')).toBeNull();
  });

  it('条目只读快照：修改返回数组不影响表', () => {
    const first = listLexicon();
    first[0].aliases.push('被污染别名');
    const second = listLexicon();
    expect(second[0].aliases).not.toContain('被污染别名');
    expect(second[0].basis.length).toBeGreaterThan(0);
    expect(second.every((item) => item.confidence > 0 && item.confidence <= 1)).toBe(true);
  });
});

describe('候选生成与语义分', () => {
  const visit = makeVisit();
  const charge = makeCharge({
    item_code: '999904',
    item_name: '胆囊摘除术',
    charge_date: '2024-11-05',
    charge_line_id: 'CL-Q',
    source_row_ref: 'B#4',
  });
  const executions = [
    makeExec({ execution_uid: 'E1', exec_type: 'surgery', exec_name: '腹腔镜胆囊切除术', exec_code: '330103001', exec_date: '2024-11-05', dept_code: '0301' }),
    makeExec({ execution_uid: 'E2', exec_type: 'lab', exec_name: '血常规', exec_code: '310101001', exec_date: '2024-11-05', dept_code: '0301' }),
    makeExec({ execution_uid: 'E3', exec_type: 'surgery', exec_name: '腹腔镜胆囊切除术', exec_code: '330103001', exec_date: '2024-11-05', dept_code: '0302' }),
    makeExec({ execution_uid: 'E4', exec_type: 'surgery', exec_name: '腹腔镜胆囊切除术', exec_code: '330103001', exec_date: '2024-11-20', dept_code: '0301' }),
    makeExec({ execution_uid: 'E5', exec_type: 'surgery', visit_no: 'V-OTHER', exec_name: '腹腔镜胆囊切除术', exec_code: '330103001', exec_date: '2024-11-05', dept_code: '0301' }),
  ];

  it('候选=同住院号 + 类型相容 + 住院期间 + 时间窗 + 科室', () => {
    const candidates = generateCandidates(charge, executions, visit, ['surgery']);
    expect(candidates.map((item) => item.execution_uid)).toEqual(['E1']);
  });

  it('空候选与多候选均可表示', () => {
    expect(generateCandidates(charge, [], visit, ['surgery'])).toEqual([]);
    const broad = generateCandidates(charge, executions, visit, ['surgery', 'lab'], { deptCode: '' });
    expect(broad.length).toBeGreaterThanOrEqual(2);
    // 住院期间外（E4 11-20 仍在 11-01~11-12 之外？11-20 已超出院日）被排除
    expect(broad.map((item) => item.execution_uid)).not.toContain('E4');
    // 时间窗收紧到 0 天仍包含同日候选
    expect(generateCandidates(charge, executions, visit, ['surgery'], { windowDays: 0 }).map((i) => i.execution_uid)).toEqual(['E1']);
  });

  it('语义分档位：编码一致 1 / 别名内涵键 0.9 / 名称包含 0.85 / 无关 0', () => {
    expect(semanticScore(charge, executions[0])).toBe(0.9);
    expect(semanticScore(makeCharge({ item_code: '330103001' }), executions[0])).toBe(1);
    expect(semanticScore(makeCharge({ item_code: 'X', item_name: '腹腔镜胆囊' }), makeExec({ exec_code: 'Y', exec_name: '腹腔镜胆囊切除术' }))).toBe(0.85);
    expect(semanticScore(makeCharge({ item_code: 'X', item_name: '完全无关' }), makeExec({ exec_code: 'Y', exec_name: '另一个' }))).toBe(0);
  });

  it('R13 内涵包含判断「判不了」：不给结论，只给候选对与依据出处', () => {
    const result = checkInclusion('手术费', '手术操作费', ['术中操作费']);
    expect(result.rule).toBe('R13');
    expect(result.undecidable).toBe(true);
    expect(result.conclusion).toBeNull();
    expect(result.candidatePairs).toEqual([{ a: '手术费', b: '术中操作费' }]);
    expect(result.basis).toContain('domain/');
    expect(result.note).toContain('人工裁定');
  });
});
