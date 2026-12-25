/**
 * 重复导入与断点续跑（任务 46）：同批次重投不重复装配；中断后续跑与一次跑完结果一致；
 * 同批次内容变更不静默合并。
 */
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from '../src/store/sqlite-shim';
import { applyMigrations, closeDatabase } from '../src/store/db';
import { Repository } from '../src/store/repositories';
import { fileFingerprint, runImportPipeline } from '../src/store/importer';
import { resolveCharge } from '../src/core/resolver';
import { makeCharge, makeExec, makeVisit } from './helpers/fixtures';

function setup() {
  const db = new DatabaseSync(':memory:');
  applyMigrations(db);
  const repo = new Repository(db);
  const visit = makeVisit();
  const exec = makeExec({ execution_uid: 'EX-1' });
  const charges = [1, 2, 3, 4, 5].map((n) =>
    makeCharge({
      charge_line_id: `CL-${n}`,
      batch_no: 'B1',
      amount: 100 * n,
      // 奇数行绑定执行，偶数行挖成无候选
      item_code: n % 2 === 1 ? '330103001' : 'NOPE',
      item_name: n % 2 === 1 ? '腹腔镜胆囊切除术' : '无对应项目',
      source_row_ref: `B1.xlsx#医疗费用明细#${n + 3}`,
    }),
  );
  const assemble = (charge: (typeof charges)[number]) => resolveCharge(charge, [exec], visit);
  return { db, repo, charges, assemble };
}

const snapshot = (facts: Array<{ charge_line: { charge_line_id: string }; bind_state: string; execution_uid: string | null; confidence: number }>) =>
  facts.map((fact) => ({ id: fact.charge_line.charge_line_id, state: fact.bind_state, uid: fact.execution_uid, conf: fact.confidence }));

describe('重复导入幂等', () => {
  it('首次装配全部完成；同批次同内容重投识别为 duplicate，绑定数不变、不再装配', () => {
    const { db, repo, charges, assemble } = setup();
    const first = runImportPipeline(repo, 'B1', charges, assemble, { at: '2024-11-05T10:00:00+08:00' });
    expect(first.status).toBe('completed');
    expect(first.total).toBe(5);
    expect(first.processed).toBe(5);
    expect(first.facts).toHaveLength(5);
    expect(repo.getFacts('B1').map((fact) => fact.bind_state)).toEqual(['已装配', '已拒判', '已装配', '已拒判', '已装配']);

    let assembleCalls = 0;
    const second = runImportPipeline(
      repo,
      'B1',
      charges,
      (charge) => {
        assembleCalls += 1;
        return assemble(charge);
      },
      { at: '2024-11-05T10:05:00+08:00' },
    );
    expect(second.status).toBe('duplicate');
    expect(second.processed).toBe(0);
    expect(second.skipped_completed).toBe(5);
    expect(assembleCalls).toBe(0);
    expect(repo.getFacts('B1')).toHaveLength(5);
    expect(snapshot(second.facts)).toEqual(snapshot(first.facts));
    closeDatabase(db);
  });

  it('文件指纹按内容稳定：行顺序无关，内容变则变', () => {
    const { db, charges } = setup();
    const fp1 = fileFingerprint(charges);
    const fp2 = fileFingerprint([...charges].reverse());
    expect(fp1).toBe(fp2);
    expect(fp1).toMatch(/^[0-9a-f]{64}$/);
    const changed = charges.map((charge, index) => (index === 0 ? { ...charge, amount: 1 } : charge));
    expect(fileFingerprint(changed)).not.toBe(fp1);
    closeDatabase(db);
  });

  it('同批次内容变更：返回 content_changed，要求人工确认，不静默覆盖已登记绑定', () => {
    const { db, repo, charges, assemble } = setup();
    const first = runImportPipeline(repo, 'B1', charges, assemble, { at: '2024-11-05T10:00:00+08:00' });
    const before = snapshot(repo.getFacts('B1'));
    const modified = charges.map((charge, index) => (index === 0 ? { ...charge, amount: 999 } : charge));
    const second = runImportPipeline(repo, 'B1', modified, assemble, { at: '2024-11-05T10:10:00+08:00' });
    expect(second.status).toBe('content_changed');
    expect(second.processed).toBe(0);
    expect(second.changed_lines).toBe(modified.length);
    expect(snapshot(repo.getFacts('B1'))).toEqual(before);
    expect(second.facts).toHaveLength(5);
    expect(first.fingerprint).not.toBe(second.fingerprint);
    closeDatabase(db);
  });
});

describe('断点续跑', () => {
  it('处理到第 2 条中断 → paused；续跑跳过已完成 2 条、补完 3 条，最终结果与一次跑完逐行一致', () => {
    const { db, repo, charges, assemble } = setup();
    const paused = runImportPipeline(repo, 'B1', charges, assemble, { at: '2024-11-05T10:00:00+08:00', interruptAfter: 2 });
    expect(paused.status).toBe('paused');
    expect(paused.processed).toBe(2);
    expect(paused.facts).toHaveLength(2);
    const progress = repo.getProgress('B1')!;
    expect(progress.status).toBe('paused');
    expect(progress.completed_line_ids).toEqual(['CL-1', 'CL-2']);
    expect(progress.total).toBe(5);

    let assembleCalls = 0;
    const resumed = runImportPipeline(
      repo,
      'B1',
      charges,
      (charge) => {
        assembleCalls += 1;
        return assemble(charge);
      },
      { at: '2024-11-05T10:01:00+08:00' },
    );
    expect(resumed.status).toBe('completed');
    expect(resumed.skipped_completed).toBe(2);
    expect(resumed.processed).toBe(3);
    expect(assembleCalls).toBe(3);
    expect(resumed.facts).toHaveLength(5);
    expect(repo.getProgress('B1')!.status).toBe('done');

    // 对照组：干净库一次跑完
    const clean = setup();
    const once = runImportPipeline(clean.repo, 'B1', charges, assemble, { at: '2024-11-05T10:00:00+08:00' });
    expect(snapshot(resumed.facts)).toEqual(snapshot(once.facts));
    closeDatabase(clean.db);
    closeDatabase(db);
  });

  it('空批次：直接 completed，不产生绑定', () => {
    const { db, repo, assemble } = setup();
    const result = runImportPipeline(repo, 'B-EMPTY', [], assemble);
    expect(result.status).toBe('completed');
    expect(result.total).toBe(0);
    expect(result.facts).toEqual([]);
    closeDatabase(db);
  });
});
