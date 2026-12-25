/**
 * 主屏接线 + 引用链下钻（任务 49）：真实 WorkspaceService 经真实 IPC handler 表驱动控制器。
 * 4 组断言：行数渲染 / 分页保留选中 / 下钻切面与源行回读 / 状态色语义映射。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import { ConnectedApp } from '../src/ui/ConnectedApp';
import { StatusChip } from '../src/ui/components/StatusChip';
import { WorkspaceController } from '../src/ui/controller';
import type { FactView } from '../src/shared/contracts';
import type { BindState } from '../src/core/types';
import { makeRecordingBridge, makeWorkspaceFixture, type WorkspaceFixture } from './helpers/uiWorkspace';

const fixtures: WorkspaceFixture[] = [];
afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()!.cleanup();
});

function newFixture(): WorkspaceFixture {
  const fx = makeWorkspaceFixture();
  fixtures.push(fx);
  return fx;
}

function fakeFact(index: number, overrides: Partial<FactView> = {}): FactView {
  const id = `CL-${String(index).padStart(4, '0')}`;
  return {
    charge_line: {
      charge_line_id: id,
      batch_no: 'B-FAKE',
      visit_no_masked: 'V2***01',
      item_code: 'C101',
      item_name: `检查项目${index}`,
      amount: 100 + index,
      quantity: 1,
      unit: '次',
      charge_date: '2024-11-06',
      dept_code: 'D05',
      dept_name: '影像科',
      category: '检查检验类',
      is_daily_billed: false,
      source_row_ref: `fake.xlsx#医疗费用明细#${index + 1}`,
    },
    execution_uid: `EX-${index}`,
    evidence_refs: [
      { kind: '费用行', ref: id, source_row_ref: `fake.xlsx#医疗费用明细#${index + 1}`, label: '费用行' },
      { kind: '执行事实', ref: `EX-${index}`, source_row_ref: `fake.xlsx#执行记录#${index + 1}`, label: '执行时间：2024-11-06' },
      { kind: '报告', ref: `报告:${id}`, source_row_ref: `fake.xlsx#执行记录#${index + 1}`, label: '报告引用' },
    ],
    is_derived: false,
    bind_state: '已装配',
    confidence: 0.98,
    matched_by: 'rule:R4',
    basis_clause: '医保违规负面清单 §3.6',
    missing_records: [],
    slices: [
      { label: '执行时间', value: '2024-11-06 09:00', missing: false, failed: false, source: '执行事实' },
      { label: '责任主体', value: '—', missing: true, failed: false, source: '执行事实' },
    ],
    ...overrides,
  };
}

describe('ui.factstable · 真实批次渲染', () => {
  it('真实样例批次渲染出主表 8 行（5 已装配 / 3 已拒判）与下钻面板，三栏齐备', async () => {
    const fx = newFixture();
    const ctrl = new WorkspaceController(fx.bridge, { toastMs: 0 });
    await ctrl.init();
    expect(ctrl.getState().phase).toBe('empty');
    await ctrl.assemble(fx.batchNo);
    const state = ctrl.getState();
    expect(state.phase).toBe('ready');
    expect(state.rows).toHaveLength(8);
    expect(state.facts.filter((fact) => fact.bind_state === '已装配')).toHaveLength(5);
    expect(state.facts.filter((fact) => fact.bind_state === '已拒判')).toHaveLength(3);

    const html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-screen-state="ready"');
    expect(html).toContain('data-testid="batch-sidebar"');
    expect(html).toContain('data-testid="fact-table"');
    expect(html).toContain('data-testid="evidence-panel"');
    expect(html).toContain('data-testid="toolbar"');
    for (const id of ['CL-0001', 'CL-0002', 'CL-0003', 'CL-0004', 'CL-0005', 'CL-0006', 'CL-0007', 'CL-0008']) {
      expect(html).toContain(id);
    }
    expect(html).toContain('腹腔镜胆囊切除术');
    // 掩码住院号与脱敏：主屏不出现 visit_no 明文
    expect(html).toContain('V2***01');
    expect(html).not.toContain('V2024110001');
    // 状态栏：批次 / 装配时间 / 费用行
    expect(html).toContain('当前批次 <strong>settlement_batch_001</strong>');
    expect(html).toContain('费用行 <strong>8</strong>');
    // 主表数值列等宽 + 粘性表头仍由既有样式承载
    expect(html).toContain('cell-numeric');
    // 主屏唯一 primary 按钮是「装配本批次」
    const primaryButtons = html.match(/btn btn--primary/g) ?? [];
    expect(primaryButtons).toHaveLength(1);
  });
});

describe('ui.factstable · 分页与选中保留', () => {
  it('超过 200 行分页；切到第 2 页并选中第 205 行后，再翻页 / 重渲染仍保留选中行', async () => {
    const facts = Array.from({ length: 205 }, (_, index) => fakeFact(index + 1));
    const bridge = makeRecordingBridge({
      'batches:list': () => [
        {
          batch_no: 'B-FAKE',
          status: '已装配',
          source_origin: 'file-drop',
          assembled_at: '2026-01-01T00:00:00.000Z',
          last_pull_at: null,
          row_count: 205,
          failed_rows: 0,
          counts: { 已装配: 205 },
          total_amount: 0,
          pending_count: 0,
          rejected_count: 0,
          confirmed_count: 0,
          written_count: 0,
        },
      ],
      'runtime:summary': () => ({ app_version: '0.2.0', schema_version: 2, engine_mode: 'deterministic', model_configured: false, writeback_configured: true, inbox_dir: '', out_dir: '', data_dir: '', db_path: '', pull_interval_ms: 300000, last_event: null }),
      'facts:list': () => facts,
      'receipts:list': () => [],
      'facts:slices': (payload: { charge_line_id: string }) => facts.find((fact) => fact.charge_line.charge_line_id === payload.charge_line_id)!.slices,
    });
    const ctrl = new WorkspaceController(bridge, { toastMs: 0 });
    await ctrl.init();
    expect(ctrl.getState().rows).toHaveLength(205);
    // 第 1 页只渲染前 200 行，分页条出现
    let html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-testid="fact-table-pager"');
    expect(html).toContain('第 1 / 2 页 · 共 205 行');
    expect(html).toContain('CL-0200');
    expect(html).not.toContain('CL-0205');
    // 翻到第 2 页并选中最后一行
    ctrl.setPage(2);
    await ctrl.selectRow('CL-0205');
    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('第 2 / 2 页 · 共 205 行');
    expect(html).toContain('CL-0205');
    expect(html).not.toContain('CL-0200');
    expect(html).toContain('fact-row--selected');
    expect(html).toContain('data-line-id="CL-0205"');
    // 回到第 1 页：选中行不丢（仍为 CL-0205，工具栏 / 详情仍指向它）
    ctrl.setPage(1);
    expect(ctrl.getState().selectedLineId).toBe('CL-0205');
    expect(ctrl.getState().page).toBe(1);
    const state = ctrl.getState();
    expect(state.facts.find((fact) => fact.charge_line.charge_line_id === state.selectedLineId)?.charge_line.charge_line_id).toBe('CL-0205');
    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-testid="toolbar"');
    expect(html).toContain('data-line-id="CL-0205"');
    expect(html).not.toContain('fact-row--selected');
  });
});

describe('ui.factstable · 引用链下钻与源行回读', () => {
  it('选中行展示引用链条、切面取值（缺失项标注）；点回原始行号读到源文件第 4 行字段值', async () => {
    const fx = newFixture();
    const ctrl = new WorkspaceController(fx.bridge, { toastMs: 0 });
    await ctrl.init();
    await ctrl.assemble(fx.batchNo);
    await ctrl.selectRow('CL-0001');
    const fact = ctrl.getState().facts.find((item) => item.charge_line.charge_line_id === 'CL-0001')!;
    expect(fact.slices.length).toBeGreaterThanOrEqual(6);
    const state = ctrl.getState();
    expect(state.selectedLineId).toBe('CL-0001');
    expect(state.links.map((link) => link.kind)).toEqual(['费用行', '执行事实', '报告']);
    expect(state.links.every((link) => link.source_row_ref.length > 0)).toBe(true);

    let html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-testid="evidence-chain"');
    expect(html).toContain('data-testid="slice-list"');
    expect(html).toContain('执行时间');
    expect(html).toContain('责任主体');
    expect(html).toContain('手术执行');
    expect(html).toContain('data-testid="detail-basis"');
    expect(html).toContain('医保违规负面清单');
    // 拒判行：选中 CL-0007 显示拒判原因与补录清单，切面缺失项标「缺失」
    await ctrl.selectRow('CL-0007');
    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-testid="reject-section"');
    expect(html).toContain('NO_CANDIDATE');
    expect(html).toContain('missing-list');
    expect(html).toContain('data-missing="true"');
    expect(html).toContain('slice-item--missing');
    // 点回原始行号：读取源文件定位
    const ref = state.links[0].source_row_ref;
    await ctrl.openSource(ref);
    const view = ctrl.getState().sourceView!;
    expect(view.loading).toBe(false);
    expect(view.row?.available).toBe(true);
    expect(view.row?.row_number).toBe(4);
    expect(view.row?.headers.length).toBeGreaterThan(3);
    expect(view.row?.values.join('|')).toContain('CL-0001');
    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-testid="source-panel"');
    expect(html).toContain('data-testid="source-panel-ref"');
    expect(html).toContain('第 4 行');
    expect(html).toContain('settlement_batch_001.xlsx');
    // 读不到的锚点给可执行提示
    await ctrl.openSource('不存在.xlsx#医疗费用明细#999');
    expect(ctrl.getState().sourceView?.row?.available).toBe(false);
    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-available="false"');
    expect(html).toContain('settlement-inbox');
    ctrl.closeSource();
    expect(ctrl.getState().sourceView).toBeNull();
  });
});

describe('ui.factstable · 状态色语义映射', () => {
  it('已确认成功绿 / 待人工确认警告琥珀 / 无执行证据错误红 / 已写回信息蓝 / 写回失败错误红，均色 + 文 + 图标', () => {
    const expected: Array<[BindState, string, string]> = [
      ['已确认', 'confirmed', '已确认'],
      ['待人工确认', 'pending', '待人工确认'],
      ['已拒判', 'rejected', '无执行证据'],
      ['已写回', 'written', '已写回'],
      ['写回失败', 'failed', '写回失败'],
      ['已装配', 'assembled', '已装配'],
    ];
    for (const [state, tone, label] of expected) {
      const html = renderToStaticMarkup(<StatusChip state={state} />);
      expect(html, state).toContain(`data-tone="${tone}"`);
      expect(html, state).toContain(`chip--${tone}`);
      expect(html, state).toContain(label);
      expect(html, state).toContain('<svg');
    }
  });

  it('真实流程推进后主屏状态标签随数据更新：确认 → 已确认（confirmed），写回 → 已写回（written）并展示回执', async () => {
    const fx = newFixture();
    const ctrl = new WorkspaceController(fx.bridge, { toastMs: 0 });
    await ctrl.init();
    await ctrl.assemble(fx.batchNo);
    await ctrl.confirmLines(['CL-0001']);
    let html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('chip--confirmed');
    expect(ctrl.getState().facts.find((fact) => fact.charge_line.charge_line_id === 'CL-0001')?.bind_state).toBe('已确认');
    ctrl.requestWriteback(['CL-0001']);
    await ctrl.confirmDialogOk();
    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('chip--written');
    expect(html).toContain('data-testid="receipt-no"');
    expect(html).toContain('WB-settlement_batch_001-CL-0001');
    expect(html).toContain('chip--rejected');
  });
});
