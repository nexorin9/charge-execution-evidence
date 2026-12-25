/**
 * 归并口径词典与提示模板版本化（任务 40）：输入哈希可回放。
 */
import { describe, expect, it } from 'vitest';
import {
  PROMPT_TEMPLATE_VERSION,
  ReplayRegistry,
  buildPromptPayload,
  getTemplate,
  hashText,
  listTemplates,
  stableStringify,
} from '../src/model/versioning';
import { LEXICON_VERSION } from '../src/core/semantics/lexicon';
import { makeCharge, makeExec } from './helpers/fixtures';

const charge = makeCharge();
const execs = [makeExec({ execution_uid: 'EX-1' }), makeExec({ execution_uid: 'EX-2', exec_date: '2024-11-06' })];

describe('提示模板版本化', () => {
  it('模板带版本号与生效范围，至少两版（rank-v1 / rank-v2），未知版本抛错', () => {
    const templates = listTemplates();
    expect(templates.map((t) => t.version)).toEqual(expect.arrayContaining(['rank-v1', 'rank-v2']));
    expect(PROMPT_TEMPLATE_VERSION).toBe('rank-v2');
    for (const template of templates) {
      expect(template.scope.length).toBeGreaterThan(4);
      expect(getTemplate(template.version).system.length).toBeGreaterThan(30);
    }
    expect(() => getTemplate('rank-v99')).toThrow('未知提示模板版本');
    expect(getTemplate('rank-v2').system).toContain('硬闸门');
  });

  it('稳定序列化：对象键顺序不影响结果；哈希为 64 位十六进制', () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } })).toBe(stableStringify({ a: { c: [3, { y: 2, z: 1 }], d: 2 }, b: 1 }));
    expect(stableStringify([1, 'x', null])).toBe('[1,"x",null]');
    expect(hashText('abc')).toMatch(/^[0-9a-f]{64}$/);
    expect(hashText('abc')).toBe(hashText('abc'));
    expect(hashText('abc')).not.toBe(hashText('abd'));
  });

  it('同一输入 + 同一模板版本 → 输入哈希与用户消息完全一致', () => {
    const a = buildPromptPayload(charge, execs, 'rank-v2');
    const b = buildPromptPayload({ ...charge }, execs.map((e) => ({ ...e })), 'rank-v2');
    expect(a.inputHash).toBe(b.inputHash);
    expect(a.userMessage).toBe(b.userMessage);
    expect(a.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.userMessage).toContain('内涵词典版本');
    expect(a.userMessage).toContain(LEXICON_VERSION);
  });

  it('输入变化或模板版本变化 → 输入哈希不同', () => {
    const base = buildPromptPayload(charge, execs, 'rank-v2').inputHash;
    const otherCharge = buildPromptPayload(makeCharge({ item_name: '另一项目' }), execs, 'rank-v2').inputHash;
    const otherCandidates = buildPromptPayload(charge, [execs[0]], 'rank-v2').inputHash;
    const v1 = buildPromptPayload(charge, execs, 'rank-v1').inputHash;
    expect(new Set([base, otherCharge, otherCandidates, v1]).size).toBe(4);
  });
});

describe('回放注册表', () => {
  it('同模板版本 + 同输入哈希可回放出同一输出；不同版本互不串扰', () => {
    const registry = new ReplayRegistry();
    const { inputHash } = buildPromptPayload(charge, execs, 'rank-v2');
    const decision = { matched_execution_uid: 'EX-1', confidence: 0.9, reason: '编码一致', evidence_refs: [] };
    registry.record('rank-v2', inputHash, decision);
    expect(registry.replay('rank-v2', inputHash)).toEqual(decision);
    expect(registry.replay('rank-v1', inputHash)).toBeNull();
    expect(registry.replay('rank-v2', '0'.repeat(64))).toBeNull();
    expect(registry.versionsUsed()).toEqual(['rank-v2']);
    expect(registry.size()).toBe(1);

    const v1 = buildPromptPayload(charge, execs, 'rank-v1');
    registry.record('rank-v1', v1.inputHash, { ...decision, reason: 'v1 结果' });
    expect(registry.versionsUsed().sort()).toEqual(['rank-v1', 'rank-v2']);
    expect((registry.replay('rank-v1', v1.inputHash) as { reason: string }).reason).toBe('v1 结果');
    expect(registry.versionMeta()).toEqual({ lexicon: LEXICON_VERSION, lexiconScope: expect.any(String), template: 'rank-v2' });
  });
});
