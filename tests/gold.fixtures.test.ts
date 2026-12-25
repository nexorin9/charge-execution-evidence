/**
 * 金标准夹具回归（任务 5）：结构、平衡、编号唯一、无患者可识别字段、运行时模块不引用标注答案。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { goldStats, loadGoldCases } from '../scripts/gold-stats';

const cases = loadGoldCases(resolve(process.cwd(), 'tests', 'gold', 'cases.jsonl'));

describe('金标准夹具 · 60 例人工标注', () => {
  it('正负各 30、总 60、正负平衡', () => {
    const stats = goldStats(cases);
    expect(stats.total).toBe(60);
    expect(stats.positive).toBe(30);
    expect(stats.negative).toBe(30);
    expect(stats.balanced).toBe(true);
  });

  it('编号唯一且每例都带可判定的期望与合法费用行', () => {
    const ids = cases.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of cases) {
      expect(item.note.length, item.id).toBeGreaterThan(0);
      expect(['已装配', '待人工确认', '已拒判'], item.id).toContain(item.expected.bind_state);
      expect(typeof item.charge.amount, item.id).toBe('number');
      expect(item.charge.source_row_ref, item.id).toMatch(/^gold\.xlsx#/);
      if (item.expected.bind_state === '已拒判') expect(item.expected.reject_reason, item.id).toBeTruthy();
      else expect(item.expected.execution_uid, item.id).toBeTruthy();
    }
  });

  it('全部为合成脱敏样例：无身份证 / 手机号 / 真实姓名形态', () => {
    const raw = readFileSync(resolve(process.cwd(), 'tests', 'gold', 'cases.jsonl'), 'utf8');
    expect(raw).not.toMatch(/\b\d{17}[\dXx]\b/); // 18 位身份证
    expect(raw).not.toMatch(/\b1[3-9]\d{9}\b/); // 11 位手机号
    expect(raw).toContain('术者甲'); // 人名占位
  });

  it('防泄漏：运行时模块不引用金标准文件，标注答案不进入内核', () => {
    const srcRoot = resolve(process.cwd(), 'src');
    const runtimeFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = resolve(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) runtimeFiles.push(full);
      }
    };
    walk(srcRoot);
    expect(runtimeFiles.length).toBeGreaterThan(20);
    for (const file of runtimeFiles) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toContain('tests/gold');
      expect(text, file).not.toContain('cases.jsonl');
      expect(text, file).not.toContain('loadGoldCases');
    }
  });
});
