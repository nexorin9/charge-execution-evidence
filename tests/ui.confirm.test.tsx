/**
 * 人工确认与写回交互（任务 14）：真实 WorkspaceService + 进程内桥。
 * 4 组断言：确认后状态推进（单条 / 同执行批量）/ 写回前二次确认拦截未确认写回 /
 * 回执号展示 / 失败原因与重试入口。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import { ConnectedApp } from '../src/ui/ConnectedApp';
import { WorkspaceController } from '../src/ui/controller';
import type { FactView } from '../src/shared/contracts';
import { makeRecordingBridge, makeWorkspaceFixture, type WorkspaceFixture } from './helpers/uiWorkspace';

const fixtures: WorkspaceFixture[] = [];
afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()!.cleanup();
});

function newFixture(fetchImpl?: typeof fetch): WorkspaceFixture {
  const fx = makeWorkspaceFixture(fetchImpl ? { fetchImpl } : {});
  fixtures.push(fx);
  return fx;
}

async function preparedController(fx: WorkspaceFixture, options = { toastMs: 0 }): Promise<WorkspaceController> {
  const ctrl = new WorkspaceController(fx.bridge, options);
  await ctrl.init();
  await ctrl.assemble(fx.batchNo);
  return ctrl;
}

function fakeFact(id: string, overrides: Partial<FactView> = {}): FactView {
  return {
    charge_line: {
      charge_line_id: id,
      batch_no: 'B-FAKE',
      visit_no_masked: 'V2***01',
      item_code: '330103001',
      item_name: `项目${id}`,
      amount: 500,
      quantity: 1,
      unit: '次',
      charge_date: '2024-11-05',
      dept_code: 'D01',
      dept_name: '普外科',
      category: '手术类',
      is_daily_billed: false,
      source_row_ref: `fake.xlsx#医疗费用明细#${id}`,
    },
    execution_uid: 'EX-SAME',
    evidence_refs: [],
    is_derived: false,
    bind_state: '已装配',
    confidence: 1,
    matched_by: 'rule:R4',
    basis_clause: '测试依据',
    missing_records: [],
    slices: [],
    ...overrides,
  };
}

describe('ui.confirm · 确认后状态推进', () => {
  it('单条确认：状态从已装配推进到已确认，写入确认人与确认时间，并启用写回入口', async () => {
    const fx = newFixture();
    const ctrl = await preparedController(fx);
    // 未确认时写回入口不可用
    expect(ctrl.getState().facts.filter((fact) => fact.bind_state === '已确认')).toHaveLength(0);
    let html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toMatch(/data-testid="detail-confirm"[^>]*>|<button[^>]*data-testid="detail-confirm"/);
    expect(html).toContain('写回已确认（0）');
    // 未确认时按钮 disabled
    expect(html).toMatch(/data-testid="btn-writeback"[^>]*disabled=""/);

    const ok = await ctrl.confirmLines(['CL-0001']);
    expect(ok).toBe(true);
    const fact = ctrl.getState().facts.find((item) => item.charge_line.charge_line_id === 'CL-0001')!;
    expect(fact.bind_state).toBe('已确认');
    expect(fact.confirm_by).toBe('医保办结算岗');
    expect(fact.confirm_at).toBeTruthy();
    expect(ctrl.getState().toast?.tone).toBe('success');
    expect(ctrl.getState().toast?.message).toContain('已确认 1 条');

    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('chip--confirmed');
    expect(html).toContain('写回已确认（1）');
    expect(html).not.toMatch(/data-testid="btn-writeback"[^>]*disabled=""/);
    // 已确认未写回：可撤回；本行「写回本行」可用
    expect(html).toMatch(/data-testid="detail-writeback"(?![^>]*disabled)/);
    expect(html).toMatch(/data-testid="detail-withdraw"(?![^>]*disabled)/);
    // 重复确认被拒绝（不再可确认）
    const again = await ctrl.confirmLines(['CL-0001']);
    expect(again).toBe(false);
    expect(ctrl.getState().toast?.tone).toBe('error');

    // 撤回：已确认 → 已撤回，随后写回入口再次不可用
    const withdrawn = await ctrl.withdraw('CL-0001');
    expect(withdrawn).toBe(true);
    expect(ctrl.getState().facts.find((item) => item.charge_line.charge_line_id === 'CL-0001')?.bind_state).toBe('已撤回');
    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('写回已确认（0）');
    // 已撤回不能再次确认
    expect(await ctrl.confirmLines(['CL-0001'])).toBe(false);
  });

  it('批量确认同一 execution_uid 的多条费用行：一次 confirm-batch 只带可确认的同执行兄弟', async () => {
    const facts = [
      fakeFact('CL-A'),
      fakeFact('CL-B'),
      fakeFact('CL-C', { bind_state: '已确认', execution_uid: 'EX-SAME' }),
      fakeFact('CL-D', { execution_uid: 'EX-OTHER' }),
    ];
    const calls: Array<{ channel: string; payload: unknown }> = [];
    const bridge = makeRecordingBridge({
      'batches:list': () => [
        { batch_no: 'B-FAKE', status: '已装配', source_origin: 'file-drop', assembled_at: '2026-01-01T00:00:00.000Z', last_pull_at: null, row_count: 4, failed_rows: 0, counts: { 已装配: 3, 已确认: 1 }, total_amount: 2000, pending_count: 0, rejected_count: 0, confirmed_count: 1, written_count: 0 },
      ],
      'runtime:summary': () => ({ app_version: '0.2.0', schema_version: 2, engine_mode: 'deterministic', model_configured: false, writeback_configured: true, inbox_dir: '', out_dir: '', data_dir: '', db_path: '', pull_interval_ms: 300000, last_event: null }),
      'facts:list': () => facts,
      'receipts:list': () => [],
      'facts:slices': () => [],
      'fact:confirm-batch': (payload: { batch_no: string; charge_line_ids: string[]; operator?: string }) => {
        const ids = payload.charge_line_ids;
        return facts.map((fact) => (ids.includes(fact.charge_line.charge_line_id) ? { ...fact, bind_state: '已确认', confirm_by: payload.operator, confirm_at: '2026-01-01T01:00:00.000Z' } : fact));
      },
      'fact:confirm': (payload: { charge_line_id: string }) => ({ ...facts.find((fact) => fact.charge_line.charge_line_id === payload.charge_line_id)!, bind_state: '已确认', confirm_by: '医保办结算岗', confirm_at: '2026-01-01T01:00:00.000Z' }),
    });
    const originalInvoke = bridge.invoke;
    bridge.invoke = async (channel, payload) => {
      calls.push({ channel, payload });
      return originalInvoke(channel, payload);
    };
    const ctrl = new WorkspaceController(bridge, { toastMs: 0 });
    await ctrl.init();
    // 选中 CL-A（存在同执行兄弟 CL-B；CL-C 已确认不再进入批量）
    await ctrl.selectRow('CL-A');
    let html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('批量确认同执行（2 条）');
    const ok = await ctrl.confirmSameExecution('CL-A');
    expect(ok).toBe(true);
    const batchCall = calls.find((call) => call.channel === 'fact:confirm-batch');
    expect(batchCall?.payload).toMatchObject({ batch_no: 'B-FAKE', charge_line_ids: ['CL-A', 'CL-B'], operator: '医保办结算岗' });
    expect(calls.filter((call) => call.channel === 'fact:confirm')).toHaveLength(0);
    expect(ctrl.getState().facts.find((fact) => fact.charge_line.charge_line_id === 'CL-A')?.bind_state).toBe('已确认');
    expect(ctrl.getState().facts.find((fact) => fact.charge_line.charge_line_id === 'CL-B')?.bind_state).toBe('已确认');
    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('写回已确认（3）');
  });
});

describe('ui.confirm · 写回前二次确认', () => {
  it('未确认时写回被拦截；确认后弹出二次确认（条数 / 金额合计 / 端点），确认前不发起写回请求', async () => {
    const fx = newFixture();
    const calls: string[] = [];
    const originalInvoke = fx.bridge.invoke;
    fx.bridge.invoke = async (channel, payload) => {
      calls.push(channel);
      return originalInvoke(channel, payload);
    };
    const ctrl = await preparedController(fx);
    // 1) 未确认：请求写回被拦截
    expect(ctrl.requestWriteback()).toBe(false);
    expect(ctrl.getState().confirmDialog).toBeNull();
    expect(ctrl.getState().toast?.tone).toBe('error');
    expect(ctrl.getState().toast?.message).toContain('未确认的费用行不能写回');
    expect(calls).not.toContain('fact:writeback');
    let html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).not.toContain('data-testid="confirm-dialog"');

    // 2) 确认两条
    await ctrl.confirmLines(['CL-0001', 'CL-0003']);
    const confirmed = ctrl.getState().facts.filter((fact) => fact.bind_state === '已确认');
    expect(confirmed).toHaveLength(2);
    const expectedTotal = confirmed.reduce((sum, fact) => sum + fact.charge_line.amount, 0).toFixed(2);

    // 3) 发起写回：只打开二次确认弹层，不发写回请求
    calls.length = 0;
    expect(ctrl.requestWriteback()).toBe(true);
    const dialog = ctrl.getState().confirmDialog!;
    expect(dialog).toMatchObject({ kind: 'writeback', count: 2, total_amount: expectedTotal });
    expect(dialog.ids.sort()).toEqual(['CL-0001', 'CL-0003']);
    expect(dialog.endpoint_label).toContain('INS_TASK_BASE_URL');
    expect(calls).not.toContain('fact:writeback');
    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-testid="confirm-dialog"');
    expect(html).toContain('确认写回这 2 条费用事实单？');
    expect(html).toContain(`data-total-amount="${expectedTotal}"`);
    expect(html).toContain('data-testid="confirm-dialog-ok"');
    expect(html).toContain('data-testid="confirm-dialog-cancel"');

    // 4) 取消：不写回、状态不变
    ctrl.closeConfirmDialog();
    expect(ctrl.getState().confirmDialog).toBeNull();
    expect(ctrl.getState().facts.filter((fact) => fact.bind_state === '已确认')).toHaveLength(2);
    expect(calls).not.toContain('fact:writeback');

    // 5) 再次发起并确认：此刻才真正调用写回
    ctrl.requestWriteback();
    const ok = await ctrl.confirmDialogOk();
    expect(ok).toBe(true);
    expect(calls).toContain('fact:writeback');
    expect(ctrl.getState().confirmDialog).toBeNull();
    expect(ctrl.getState().facts.filter((fact) => fact.bind_state === '已写回')).toHaveLength(2);
    expect(ctrl.getState().facts.filter((fact) => fact.bind_state === '已确认')).toHaveLength(0);
  });

  it('已确认的写回失败行可以重试；未确认的「已装配」行即使在写回范围里也不会被带入', async () => {
    const fx = newFixture();
    const ctrl = await preparedController(fx);
    await ctrl.confirmLines(['CL-0002']);
    // 仅选择一条未确认的已装配行：不可写回
    expect(ctrl.requestWriteback(['CL-0004'])).toBe(false);
    expect(ctrl.getState().confirmDialog).toBeNull();
    // 全量写回：只带已确认那 1 条
    expect(ctrl.requestWriteback()).toBe(true);
    expect(ctrl.getState().confirmDialog?.ids).toEqual(['CL-0002']);
    expect(ctrl.getState().confirmDialog?.count).toBe(1);
  });
});

describe('ui.confirm · 回执号展示', () => {
  it('写回成功后：弹成功 toast 带全部回执号，详情显示回执号，状态标签变为已写回', async () => {
    const fx = newFixture();
    const ctrl = await preparedController(fx);
    await ctrl.confirmLines(['CL-0001', 'CL-0002']);
    ctrl.requestWriteback();
    await ctrl.confirmDialogOk();
    const state = ctrl.getState();
    expect(state.toast?.tone).toBe('success');
    expect(state.toast?.message).toContain('写回成功 2 条');
    expect(state.toast?.message).toContain('WB-settlement_batch_001-CL-0001');
    expect(state.toast?.message).toContain('WB-settlement_batch_001-CL-0002');
    expect(state.receipts).toHaveLength(2);
    expect(state.receipts.every((receipt) => receipt.state === '已受理')).toBe(true);
    expect(state.receipts.every((receipt) => Boolean(receipt.receipt_no))).toBe(true);
    expect(state.receipts.every((receipt) => receipt.idempotency_key.length === 64)).toBe(true);

    await ctrl.selectRow('CL-0001');
    const html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-testid="receipt-block"');
    expect(html).toContain('data-testid="receipt-no"');
    expect(html).toContain('WB-settlement_batch_001-CL-0001');
    expect(html).toContain('chip--written');
    // 写回成功后不再可写回 / 撤回
    expect(html).toMatch(/data-testid="detail-writeback"[^>]*disabled=""/);
    expect(html).toMatch(/data-testid="detail-withdraw"[^>]*disabled=""/);
  });
});

describe('ui.confirm · 失败原因与重试入口', () => {
  it('写回端点 401：状态标「写回失败」、toast 给失败原因、详情给建议动作与「重试写回」；重试成功显示回执号', async () => {
    let mode: 'fail' | 'ok' = 'fail';
    const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
      if (mode === 'fail') return new Response('unauthorized', { status: 401 });
      const payload = JSON.parse(String(init?.body ?? '{}')) as { batch_no: string; charge_line_id: string };
      return new Response(JSON.stringify({ code: 0, data: { receipt_no: `WB-RETRY-${payload.charge_line_id}`, status: 'accepted' } }), { status: 200 });
    }) as typeof fetch;
    const fx = newFixture(fetchImpl);
    const ctrl = await preparedController(fx);
    await ctrl.confirmLines(['CL-0003']);
    ctrl.requestWriteback(['CL-0003']);
    const ok = await ctrl.confirmDialogOk();
    expect(ok).toBe(false);
    const failedFact = ctrl.getState().facts.find((fact) => fact.charge_line.charge_line_id === 'CL-0003')!;
    expect(failedFact.bind_state).toBe('写回失败');
    expect(ctrl.getState().toast?.tone).toBe('error');
    expect(ctrl.getState().toast?.message).toContain('写回失败 1 条');
    expect(ctrl.getState().toast?.message).toContain('401');
    const receipt = ctrl.receiptOf('CL-0003')!;
    expect(receipt.state).toBe('失败');
    expect(receipt.attempts).toBe(1);
    expect(receipt.last_error).toContain('401');

    await ctrl.selectRow('CL-0003');
    let html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-testid="writeback-failure"');
    expect(html).toContain('写回失败（可重试）');
    expect(html).toContain('data-testid="retry-writeback"');
    expect(html).toContain('INS_TASK_TOKEN');
    expect(html).toContain('chip--failed');
    expect(html).toContain('写回已确认（1）');

    // 重试：仍走二次确认弹层
    mode = 'ok';
    expect(ctrl.retryWriteback('CL-0003')).toBe(true);
    expect(ctrl.getState().confirmDialog?.ids).toEqual(['CL-0003']);
    const retried = await ctrl.confirmDialogOk();
    expect(retried).toBe(true);
    const fixed = ctrl.getState().facts.find((fact) => fact.charge_line.charge_line_id === 'CL-0003')!;
    expect(fixed.bind_state).toBe('已写回');
    expect(fixed.writeback_receipt_no).toBe('WB-RETRY-CL-0003');
    expect(ctrl.receiptOf('CL-0003')?.attempts).toBe(2);
    expect(ctrl.getState().toast?.tone).toBe('success');
    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('WB-RETRY-CL-0003');
    expect(html).toContain('data-testid="receipt-no"');
    expect(html).not.toContain('data-testid="writeback-failure"');
  });
});
