/**
 * IPC 通道与渲染层数据契约（任务 48）：通道清单与 src/shared/contracts.ts 一致，
 * 真实 WorkspaceService 挂到假 ipcMain 上走一遍「装配 → 列表 → 切片 → 确认 → 写回 → 导出 → 回读 → 错误归一」。
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  IPC_CHANNELS,
  IPC_CHANNEL_LIST,
  ipcErr,
  ipcOk,
  maskVisitNo,
  type IpcResult,
} from '../src/shared/contracts';
import { registerIpcHandlers } from '../src/main/ipc';
import { WorkspaceService } from '../src/main/workspace';

type Listener = (event: unknown, payload?: unknown) => unknown;

function makeHarness(extraEnv: NodeJS.ProcessEnv = {}, fetchImpl?: typeof fetch) {
  const dir = mkdtempSync(join(tmpdir(), 'ipc-test-'));
  const listeners = new Map<string, Listener>();
  const ipc = { handle: (channel: string, listener: Listener) => listeners.set(channel, listener) };
  const env: NodeJS.ProcessEnv = {
    CHARGE_INBOX_DIR: join(dir, 'inbox'),
    CHARGE_OUT_DIR: join(dir, 'out'),
    CHARGE_DATA_DIR: join(dir, 'data'),
    CHARGE_LOG_DIR: join(dir, 'logs'),
    CHARGE_DB_PATH: join(dir, 'data', 'state.sqlite'),
    ...extraEnv,
  };
  const service = new WorkspaceService({ env, cwd: process.cwd(), memoryDb: true, fetchImpl });
  const registered = registerIpcHandlers(ipc, service);
  const invoke = async <T = unknown>(channel: string, payload: Record<string, unknown> = {}): Promise<IpcResult<T>> =>
    (await listeners.get(channel)!({}, payload)) as IpcResult<T>;
  return { dir, env, listeners, service, registered, invoke };
}

const cleanup = (dir: string) => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows 句柄占用忽略 */
  }
};

describe('通道清单与契约', () => {
  it('15 个通道常量与列表一一对应、无重复；IPC_CHANNELS 键与 IPC_CHANNEL_LIST 同集合', () => {
    expect(IPC_CHANNEL_LIST).toHaveLength(15);
    expect(new Set(IPC_CHANNEL_LIST).size).toBe(15);
    expect(Object.keys(IPC_CHANNELS)).toHaveLength(15);
    expect([...Object.values(IPC_CHANNELS)].sort()).toEqual([...IPC_CHANNEL_LIST].sort());
    expect(IPC_CHANNELS.listBatches).toBe('batches:list');
    expect(IPC_CHANNELS.confirmFact).toBe('fact:confirm');
    expect(IPC_CHANNELS.writebackBatch).toBe('fact:writeback');
  });

  it('registerIpcHandlers 注册的通道与清单逐一相等（不多不少）', () => {
    const { dir, registered, listeners } = makeHarness();
    expect([...registered].sort()).toEqual([...IPC_CHANNEL_LIST].sort());
    expect([...listeners.keys()].sort()).toEqual([...IPC_CHANNEL_LIST].sort());
    cleanup(dir);
  });

  it('契约辅助：ipcOk / ipcErr 形状固定；住院号脱敏后再出主进程', () => {
    expect(ipcOk({ a: 1 })).toEqual({ ok: true, data: { a: 1 } });
    expect(ipcErr('E_X', '出错了', '这样修', ['明细'])).toEqual({ ok: false, error: { code: 'E_X', message: '出错了', action: '这样修', detail: ['明细'] } });
    const masked = maskVisitNo('V2024110001');
    expect(masked).not.toContain('V2024110001');
    expect(masked).toContain('*');
    expect(maskVisitNo('')).toBe('');
  });
});

describe('真实服务走 IPC：装配 → 切片 → 确认 → 写回 → 导出 → 源行回读', () => {
  it('装配样例批次：返回批次视图 / 8 条事实单 / 摘要；事实单不含明文住院号，带 9 个切面', async () => {
    const { dir, invoke } = makeHarness();
    const result = await invoke<{ batch: { batch_no: string; row_count: number }; facts: Array<Record<string, unknown>>; summary: { assembled: number; rejected: number; skipped_rows: number } }>(IPC_CHANNELS.assembleBatch, { batch_no: 'settlement_batch_001' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.batch.row_count).toBe(8);
    expect(result.data.summary).toMatchObject({ assembled: 5, rejected: 3, skipped_rows: 2 });
    expect(result.data.facts).toHaveLength(8);
    const first = result.data.facts[0] as unknown as { charge_line: Record<string, unknown>; slices: Array<{ label: string }>; evidence_refs: unknown[]; bind_state: string };
    expect(first.bind_state).toBe('已装配');
    expect(first.charge_line.visit_no_masked).toBeDefined();
    expect(JSON.stringify(first.charge_line)).not.toContain('V2024110001');
    expect(first.slices).toHaveLength(9);
    expect(first.evidence_refs.length).toBeGreaterThanOrEqual(2);
    // 主进程内部状态（含未脱敏住院号）不直接外泄
    expect(JSON.stringify(result)).not.toContain('"visit_no":"V2024110001"');
    cleanup(dir);
  });

  it('切片 / 拒判 / 运行摘要 / 设置 / 源行回读：字段形状稳定', async () => {
    const { dir, invoke } = makeHarness();
    await invoke(IPC_CHANNELS.assembleBatch, { batch_no: 'settlement_batch_001' });
    const facts = await invoke<Array<{ charge_line: { charge_line_id: string }; bind_state: string }>>(IPC_CHANNELS.listFacts, { batch_no: 'settlement_batch_001' });
    expect(facts.ok).toBe(true);
    if (!facts.ok) return;
    const bound = facts.data.find((fact) => fact.bind_state === '已装配')!;
    const slices = await invoke<Array<{ label: string; value: string; missing: boolean; failed: boolean }>>(IPC_CHANNELS.factSlices, { batch_no: 'settlement_batch_001', charge_line_id: bound.charge_line.charge_line_id });
    expect(slices.ok).toBe(true);
    if (slices.ok) {
      expect(slices.data.map((slice) => slice.label)).toContain('执行时间');
      expect(slices.data.every((slice) => typeof slice.failed === 'boolean')).toBe(true);
    }
    const rejections = await invoke<Array<{ reason_code: string; items: Array<{ source_row_ref: string }> }>>(IPC_CHANNELS.rejections, { batch_no: 'settlement_batch_001' });
    expect(rejections.ok).toBe(true);
    if (rejections.ok) {
      expect(rejections.data).toHaveLength(3);
      expect(rejections.data.every((item) => item.items.length > 0 && item.items[0].source_row_ref.length > 0)).toBe(true);
    }
    const runtime = await invoke<{ schema_version: number; engine_mode: string; writeback_configured: boolean }>(IPC_CHANNELS.runtimeSummary);
    expect(runtime.ok).toBe(true);
    if (runtime.ok) {
      expect(runtime.data.schema_version).toBe(2);
      expect(runtime.data.engine_mode).toBe('deterministic');
      expect(runtime.data.writeback_configured).toBe(false);
    }
    const settings = await invoke<{ credentials: Array<{ key: string; configured: boolean }>; engine: { confidence_threshold: number; tie_policy: string } }>(IPC_CHANNELS.settingsInfo);
    expect(settings.ok).toBe(true);
    if (settings.ok) {
      expect(settings.data.credentials).toHaveLength(12);
      expect(settings.data.engine.confidence_threshold).toBe(0.75);
      expect(settings.data.engine.tie_policy).toContain('同分一律拒判');
    }
    const sourceRow = await invoke<{ available: boolean; values: string[]; row_number: number }>(IPC_CHANNELS.sourceRow, { source_row_ref: 'settlement_batch_001.xlsx#医疗费用明细#4' });
    expect(sourceRow.ok).toBe(true);
    if (sourceRow.ok) {
      expect(sourceRow.data.available).toBe(true);
      expect(sourceRow.data.row_number).toBe(4);
      expect(sourceRow.data.values.join(',')).toContain('CL-0001');
    }
    cleanup(dir);
  });

  it('确认 → 写回（注入替身成功）→ 已写回并带回执号；未确认写回被拒；导出产物落盘', async () => {
    const wbFetch = (async () => new Response(JSON.stringify({ code: 0, data: { receipt_no: 'WB-0001', status: 'accepted' } }), { status: 200 })) as typeof fetch;
    const { dir, invoke, service } = makeHarness({ INS_TASK_BASE_URL: 'http://ins.local', INS_TASK_TOKEN: 'token' }, wbFetch);
    await invoke(IPC_CHANNELS.assembleBatch, { batch_no: 'settlement_batch_001' });

    // 未确认就写回：返回失败分类 BUSINESS，状态不变
    const early = await invoke<{ results: Array<{ ok: boolean; failure?: { category: string } }>; succeeded: number }>(IPC_CHANNELS.writebackBatch, { batch_no: 'settlement_batch_001', charge_line_ids: ['CL-0001'] });
    expect(early.ok).toBe(true);
    if (early.ok) {
      expect(early.data.succeeded).toBe(0);
      expect(early.data.results[0].failure?.category).toBe('BUSINESS');
    }

    const confirmed = await invoke<{ bind_state: string; confirm_by: string }>(IPC_CHANNELS.confirmFact, { batch_no: 'settlement_batch_001', charge_line_id: 'CL-0001', operator: '医保办-张' });
    expect(confirmed.ok).toBe(true);
    if (confirmed.ok) {
      expect(confirmed.data.bind_state).toBe('已确认');
      expect(confirmed.data.confirm_by).toBe('医保办-张');
    }
    const batchConfirm = await invoke<Array<{ charge_line_id: string; bind_state: string }>>(IPC_CHANNELS.confirmBatch, { batch_no: 'settlement_batch_001', charge_line_ids: ['CL-0002'], operator: '医保办-张' });
    expect(batchConfirm.ok).toBe(true);
    if (batchConfirm.ok) expect(batchConfirm.data[0].bind_state).toBe('已确认');

    const written = await invoke<{ results: Array<{ charge_line_id: string; ok: boolean; receipt_no?: string }>; succeeded: number; failed: number; endpoint_host: string }>(IPC_CHANNELS.writebackBatch, { batch_no: 'settlement_batch_001' });
    expect(written.ok).toBe(true);
    if (written.ok) {
      expect(written.data.succeeded).toBe(2);
      expect(written.data.failed).toBe(0);
      expect(written.data.endpoint_host).toBe('ins.local');
      expect(written.data.results.every((item) => item.receipt_no === 'WB-0001')).toBe(true);
    }
    const facts = await invoke<Array<{ charge_line: { charge_line_id: string }; bind_state: string; writeback_receipt_no?: string }>>(IPC_CHANNELS.listFacts, { batch_no: 'settlement_batch_001' });
    if (facts.ok) {
      const line = facts.data.find((fact) => fact.charge_line.charge_line_id === 'CL-0001')!;
      expect(line.bind_state).toBe('已写回');
      expect(line.writeback_receipt_no).toBe('WB-0001');
    }
    const receipts = await invoke<Array<{ charge_line_id: string; state: string; receipt_no: string }>>(IPC_CHANNELS.receipts, { batch_no: 'settlement_batch_001' });
    if (receipts.ok) {
      expect(receipts.data).toHaveLength(2);
      expect(receipts.data[0].state).toBe('已受理');
    }
    const exported = await invoke<{ file_path: string; row_count: number; columns: string[] }>(IPC_CHANNELS.exportEvidence, { batch_no: 'settlement_batch_001' });
    expect(exported.ok).toBe(true);
    if (exported.ok) {
      expect(exported.data.row_count).toBe(8);
      expect(exported.data.columns).toHaveLength(11);
    }
    const audit = await invoke<Array<{ event: string }>>(IPC_CHANNELS.auditList, { batch_no: 'settlement_batch_001' });
    expect(audit.ok).toBe(true);
    if (audit.ok) {
      const events = audit.data.map((item) => item.event);
      expect(events).toContain('batch.assembled');
      expect(events).toContain('fact.confirmed');
      expect(events).toContain('writeback.succeeded');
      expect(events).toContain('evidence.exported');
    }
    expect(service.runtimeSummary().writeback_configured).toBe(true);
    cleanup(dir);
  });

  it('失败路径统一回结构化错误（code / message / action），不泄漏裸异常', async () => {
    const { dir, invoke, env } = makeHarness();
    void env;
    const badConfirm = await invoke(IPC_CHANNELS.confirmFact, { batch_no: 'settlement_batch_001', charge_line_id: 'CL-0001' });
    expect(badConfirm.ok).toBe(false);
    if (!badConfirm.ok) {
      expect(badConfirm.error.message).toContain('绑定不存在');
      expect(badConfirm.error.action.length).toBeGreaterThan(0);
      expect(badConfirm.error.code).toBe('E_INTERNAL');
    }
    await invoke(IPC_CHANNELS.assembleBatch, { batch_no: 'settlement_batch_001' });
    const rejected = await invoke(IPC_CHANNELS.confirmFact, { batch_no: 'settlement_batch_001', charge_line_id: 'CL-0007' });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.error.code).toBe('E_ILLEGAL_TRANSITION');
      expect(rejected.error.action).toContain('先人工确认');
    }
    cleanup(dir);
  });
});
