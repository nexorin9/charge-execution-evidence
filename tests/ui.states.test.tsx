/**
 * UI 状态与打磨（任务 15）：加载 / 空 / 错三态 + toast 三类反馈 + 响应式两档。
 * 三态均走真实控制器状态机；响应式与动效对样式文件做静态断言（配合 cf_ui_ref.py --audit）。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import { ConnectedApp } from '../src/ui/ConnectedApp';
import { WorkspaceController } from '../src/ui/controller';
import type { EvidenceBridge, FactView, IpcResult } from '../src/shared/contracts';
import type { BatchView } from '../src/shared/contracts';
import { makeRecordingBridge, makeWorkspaceFixture, type WorkspaceFixture } from './helpers/uiWorkspace';

const fixtures: WorkspaceFixture[] = [];
afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()!.cleanup();
});

const RUNTIME = {
  app_version: '0.2.0',
  schema_version: 2,
  engine_mode: 'deterministic',
  model_configured: false,
  writeback_configured: true,
  inbox_dir: '',
  out_dir: '',
  data_dir: '',
  db_path: '',
  pull_interval_ms: 300000,
  last_event: null,
};

function batch(partial: Partial<BatchView> = {}): BatchView {
  return {
    batch_no: 'settlement_batch_001',
    status: '未装配',
    source_origin: 'file-drop',
    assembled_at: null,
    last_pull_at: null,
    row_count: 8,
    failed_rows: 0,
    counts: {},
    total_amount: 0,
    pending_count: 0,
    rejected_count: 0,
    confirmed_count: 0,
    written_count: 0,
    ...partial,
  };
}

function fact(id: string, state: FactView['bind_state']): FactView {
  return {
    charge_line: {
      charge_line_id: id,
      batch_no: 'B-1',
      visit_no_masked: 'V2***01',
      item_code: 'C1',
      item_name: `项目${id}`,
      amount: 100,
      quantity: 1,
      unit: '次',
      charge_date: '2024-11-05',
      dept_code: 'D01',
      dept_name: '普外科',
      category: '手术类',
      is_daily_billed: false,
      source_row_ref: `x.xlsx#医疗费用明细#${id}`,
    },
    execution_uid: `EX-${id}`,
    evidence_refs: [{ kind: '费用行', ref: id, source_row_ref: `x.xlsx#医疗费用明细#${id}`, label: '费用行' }],
    is_derived: false,
    bind_state: state,
    confidence: 1,
    matched_by: 'rule:R4',
    basis_clause: '测试依据',
    missing_records: [],
    slices: [],
  };
}

describe('ui.states · 加载 / 空 / 错三态', () => {
  it('加载态：初始进入读批次，骨架 + 进度文案；完成后落到主屏', async () => {
    let release: (() => void) | null = null;
    const bridge: EvidenceBridge = {
      platform: 'test',
      invoke: async <T,>(channel: string): Promise<IpcResult<T>> => {
        if (channel === 'batches:list') {
          await new Promise<void>((resolveFn) => {
            release = resolveFn;
          });
          return { ok: true, data: [batch()] as unknown as T };
        }
        if (channel === 'runtime:summary') return { ok: true, data: RUNTIME as unknown as T };
        return { ok: true, data: [] as unknown as T };
      },
    };
    const ctrl = new WorkspaceController(bridge, { toastMs: 0 });
    const pending = ctrl.init();
    expect(ctrl.getState().phase).toBe('loading');
    expect(ctrl.getState().loadingLabel).toContain('读取批次列表');
    let html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-screen-state="loading"');
    expect(html).toContain('data-testid="state-loading"');
    expect(html).toContain('正在连接主进程，读取批次列表');
    expect(html).toContain('skeleton-line');
    // 加载中主操作禁用
    expect(html).toMatch(/data-testid="btn-assemble"[^>]*disabled=""/);
    release!();
    await pending;
    expect(ctrl.getState().phase).toBe('empty');
    expect(ctrl.getState().emptyKind).toBe('batch-empty');
    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-screen-state="empty"');
  });

  it('空态（无批次）：给下一步动作「从 HIS 拉取」，不写「暂无数据」', async () => {
    const bridge = makeRecordingBridge({
      'batches:list': () => [],
      'runtime:summary': () => RUNTIME,
    });
    const ctrl = new WorkspaceController(bridge, { toastMs: 0 });
    await ctrl.init();
    expect(ctrl.getState()).toMatchObject({ phase: 'empty', emptyKind: 'no-batches', batches: [] });
    const html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-testid="state-empty"');
    expect(html).toContain('还没有待核对的批次');
    expect(html).toContain('从 HIS 拉取');
    expect(html).toContain('settlement-inbox');
    expect(html).not.toContain('暂无数据');
    // 空态点「从 HIS 拉取」：仍为空时给失败 toast 与可执行建议
    await ctrl.pull();
    expect(ctrl.getState().toast?.tone).toBe('error');
    expect(ctrl.getState().toast?.message).toContain('HIS 暂未返回未结批次');
  });

  it('空态（批次未装配）：引导「装配本批次」，装配后进入主屏', async () => {
    const fx = makeWorkspaceFixture();
    fixtures.push(fx);
    const ctrl = new WorkspaceController(fx.bridge, { toastMs: 0 });
    await ctrl.init();
    expect(ctrl.getState().emptyKind).toBe('batch-empty');
    let html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('还没有装配出费用事实单');
    expect(html).toContain('装配本批次');
    expect(html).not.toContain('data-testid="toolbar"');
    await ctrl.assemble(fx.batchNo);
    expect(ctrl.getState().phase).toBe('ready');
    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-screen-state="ready"');
  });

  it('错态：401 凭据失效 → 错在哪 + 怎么改 + 错误码 + 重试入口；修复后重试可恢复', async () => {
    let fail = true;
    const bridge: EvidenceBridge = {
      platform: 'test',
      invoke: async <T,>(channel: string, payload?: unknown): Promise<IpcResult<T>> => {
        if (channel === 'batches:list') {
          if (fail) {
            return { ok: false, error: { code: 'E_HTTP_401', message: 'HIS 返回 401：凭据已失效或被拒', action: '去「设置」更新 HIS_API_TOKEN 后重试；本批次已装配的行不会丢' } };
          }
          return { ok: true, data: [batch({ status: '已装配', assembled_at: '2026-01-01T00:00:00.000Z' })] as unknown as T };
        }
        if (channel === 'runtime:summary') return { ok: true, data: RUNTIME as unknown as T };
        if (channel === 'facts:list') return { ok: true, data: [fact('CL-0001', '已装配')] as unknown as T };
        if (channel === 'receipts:list') return { ok: true, data: [] as unknown as T };
        if (channel === 'batch:assemble') {
          void payload;
          return {
            ok: true,
            data: {
              batch: batch({ status: '已装配', assembled_at: '2026-01-01T00:00:00.000Z', counts: { 已装配: 1 } }),
              facts: [fact('CL-0001', '已装配')],
              summary: { assembled: 1, rejected: 0, pending: 0, skipped_rows: 0, elapsed_ms: 12, source_origin: 'file-drop' },
            } as unknown as T,
          };
        }
        return { ok: true, data: [] as unknown as T };
      },
    };
    const ctrl = new WorkspaceController(bridge, { toastMs: 0 });
    await ctrl.init();
    expect(ctrl.getState().phase).toBe('error');
    expect(ctrl.getState().error?.code).toBe('E_HTTP_401');
    let html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-screen-state="error"');
    expect(html).toContain('data-testid="state-error"');
    expect(html).toContain('装配没跑通：HIS 返回 401：凭据已失效或被拒');
    expect(html).toContain('去「设置」更新 HIS_API_TOKEN 后重试');
    expect(html).toContain('E_HTTP_401');
    expect(html).toContain('重新装配');
    // 模拟修复凭据后点重试
    fail = false;
    await ctrl.assemble('settlement_batch_001');
    expect(ctrl.getState().phase).toBe('ready');
    expect(ctrl.getState().error).toBeNull();
    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-screen-state="ready"');
    expect(html).not.toContain('data-testid="state-error"');
  });
});

describe('ui.states · toast 反馈', () => {
  it('成功 / 失败 / 部分失败三类语气依次可渲染，且可手动关闭', async () => {
    const facts = [fact('CL-1', '已确认'), fact('CL-2', '已确认')];
    const after: FactView[] = [
      { ...facts[0], bind_state: '已写回', writeback_receipt_no: 'WB-CL-1' },
      { ...facts[1], bind_state: '写回失败' },
    ];
    const bridge = makeRecordingBridge({
      'batches:list': () => [batch({ batch_no: 'B-1', status: '已装配', assembled_at: '2026-01-01T00:00:00.000Z', row_count: 2, counts: { 已确认: 2 } })],
      'runtime:summary': () => RUNTIME,
      'facts:list': () => facts,
      'receipts:list': () => [
        { batch_no: 'B-1', charge_line_id: 'CL-1', idempotency_key: 'a'.repeat(64), receipt_no: 'WB-CL-1', state: '已受理', attempts: 1, last_error: null, updated_at: '2026-01-01T00:00:00.000Z' },
        { batch_no: 'B-1', charge_line_id: 'CL-2', idempotency_key: 'b'.repeat(64), receipt_no: null, state: '失败', attempts: 1, last_error: '写回端点返回 503：暂时不可用，可退避重试', updated_at: '2026-01-01T00:00:00.000Z' },
      ],
      'facts:slices': () => [],
      'fact:writeback': () => ({ batch_no: 'B-1', results: [{ charge_line_id: 'CL-1', ok: true, receipt_no: 'WB-CL-1' }, { charge_line_id: 'CL-2', ok: false, failure: { category: 'SERVER', retryable: true, message: '写回端点返回 503：暂时不可用，可退避重试', raw: '' } }], succeeded: 1, failed: 1, endpoint_host: 'ins-task.test', facts: after }),
    });
    const ctrl = new WorkspaceController(bridge, { toastMs: 0 });
    await ctrl.init();

    // 失败：未确认前直接请求写回被拒绝（此处两行已确认，构造另一条路径：对不存在行请求）
    ctrl.requestWriteback(['CL-NOT-EXIST']);
    expect(ctrl.getState().toast?.tone).toBe('error');
    let html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-testid="toast"');
    expect(html).toContain('data-tone="error"');
    expect(html).toContain('toast--error');
    expect(html).toContain('未确认的费用行不能写回');
    ctrl.dismissToast();
    expect(ctrl.getState().toast).toBeNull();
    expect(renderToStaticMarkup(<ConnectedApp controller={ctrl} />)).not.toContain('data-testid="toast"');

    // 部分失败：toast--partial 含失败条数与原因
    ctrl.requestWriteback();
    await ctrl.confirmDialogOk();
    expect(ctrl.getState().toast?.tone).toBe('partial');
    expect(ctrl.getState().toast?.message).toContain('部分写回：成功 1 条，失败 1 条');
    expect(ctrl.getState().toast?.message).toContain('503');
    html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-tone="partial"');
    expect(html).toContain('toast--partial');
    expect(html).toContain('部分失败');
  });

  it('成功写回走 toast--success（真实后端）', async () => {
    const fx = makeWorkspaceFixture();
    fixtures.push(fx);
    const ctrl = new WorkspaceController(fx.bridge, { toastMs: 0 });
    await ctrl.init();
    await ctrl.assemble(fx.batchNo);
    await ctrl.confirmLines(['CL-0001']);
    ctrl.requestWriteback();
    await ctrl.confirmDialogOk();
    expect(ctrl.getState().toast?.tone).toBe('success');
    const html = renderToStaticMarkup(<ConnectedApp controller={ctrl} />);
    expect(html).toContain('data-tone="success"');
    expect(html).toContain('toast--success');
    expect(html).toContain('写回成功 1 条');
    expect(html).toContain('WB-settlement_batch_001-CL-0001');
  });
});

describe('ui.states · 响应式两档与动效纪律', () => {
  const root = process.cwd();
  const connectedCss = readFileSync(resolve(root, 'src/ui/styles/connected.css'), 'utf8');
  const baseCss = readFileSync(resolve(root, 'src/ui/styles/base.css'), 'utf8');
  const statesCss = readFileSync(resolve(root, 'src/ui/styles/states.css'), 'utf8');
  const uiBlob = ['ConnectedApp.tsx', 'components/EvidenceDetail.tsx', 'components/ConfirmDialog.tsx', 'components/SourceRowPanel.tsx', 'components/Toast.tsx', 'controller.ts', 'viewModel.ts']
    .map((file) => readFileSync(resolve(root, 'src/ui', file), 'utf8'))
    .join('\n');

  it('默认 1440 三栏；1024 仍三栏（仅收窄侧栏 / 面板）；低于 1000 折叠右栏为主表让位', () => {
    // 默认三栏
    expect(baseCss).toContain('grid-template-columns: var(--sidebar-width) minmax(0, 1fr) var(--detail-panel-width)');
    // 1280 档：收窄侧栏 / 右栏（1440 与 1024 之间，三栏仍成立）
    const block1280 = connectedCss.slice(connectedCss.indexOf('@media (max-width: 1280px)'), connectedCss.indexOf('@media (max-width: 1100px)'));
    expect(block1280).toContain('--layout-panel-width: 320px');
    expect(block1280).toContain('--layout-sidebar-width: 208px');
    expect(block1280).not.toContain('grid-template-columns');
    // 1100 档：仍不改列定义（不塌）
    const block1100 = connectedCss.slice(connectedCss.indexOf('@media (max-width: 1100px)'), connectedCss.indexOf('@media (max-width: 1000px)'));
    expect(block1100.length).toBeGreaterThan(10);
    expect(block1100).not.toContain('.app-body');
    expect(block1100).not.toContain('var(--detail-panel-width)');
    // 1000 以下：折叠右栏
    const block1000 = connectedCss.slice(connectedCss.indexOf('@media (max-width: 1000px)'), connectedCss.indexOf('@media (max-width: 760px)'));
    expect(block1000).toContain('grid-template-columns: var(--sidebar-width) minmax(0, 1fr)');
    expect(block1000).toContain(".detail-panel[data-testid='evidence-panel']");
    expect(block1000).toContain('display: none');
    // 响应式两档标注齐全
    expect(connectedCss).toContain('max-width: 1280px');
    expect(connectedCss).toContain('max-width: 1100px');
  });

  it('样式只用语义令牌（无裸色值 / 裸字号），动效只走 --motion- panel/hover 且接 prefers-reduced-motion', () => {
    const stripped = connectedCss.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(stripped.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/g) ?? []).toEqual([]);
    expect(stripped.match(/font-size\s*:\s*[^;]*\d\s*px/g) ?? []).toEqual([]);
    const motionUses = [...stripped.matchAll(/var\(--motion-[a-z-]+\)/g)].map((match) => match[0]);
    expect(motionUses.length).toBeGreaterThan(0);
    expect(new Set(motionUses)).toEqual(new Set(['var(--motion-panel)', 'var(--motion-hover)']));
    // 动效只在三处：按钮按下位移 / 面板进出 240ms / 批次切换 320ms（后者由骨架层约束）
    expect(statesCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(statesCss).toContain('--dur-3: 0ms');
    expect(statesCss).toContain('--dur-4: 0ms');
    // 界面代码无 emoji 当图标
    expect(uiBlob.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu) ?? []).toEqual([]);
    // 声明式动画键帧都基于 --motion-panel
    expect(stripped).toContain('animation: cf-toast-in var(--motion-panel)');
    expect(stripped).toContain('animation: cf-dialog-in var(--motion-panel)');
    expect(stripped).toContain('animation: cf-drawer-in var(--motion-panel)');
  });
});
