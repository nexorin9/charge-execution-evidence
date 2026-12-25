/**
 * IPC 通道注册（任务 48）：窗口与主进程只经这组窄接口通信，业务逻辑只在主进程侧。
 * 通道失败一律回结构化错误（错误码 + 文案 + 建议动作），不回裸异常；渲染层拿不到凭据。
 */
import {
  IPC_CHANNELS,
  ipcErr,
  ipcOk,
  type ConfirmBatchRequest,
  type ConfirmFactRequest,
  type ExportEvidenceRequest,
  type IpcResult,
  type ListFactsRequest,
  type SourceRowRequest,
  type WritebackBatchRequest,
  type AssembleBatchRequest,
} from '../shared/contracts';
import { WorkspaceService } from './workspace';

export interface IpcMainLike {
  handle(channel: string, listener: (event: unknown, payload?: unknown) => unknown): void;
}

type Handler = (payload: Record<string, unknown>) => unknown;

/** 注册全部通道；返回注册的通道清单（便于测试断言与契约核对） */
export function registerIpcHandlers(ipc: IpcMainLike, service: WorkspaceService): string[] {
  const wrapped = (fn: Handler) => async (_event: unknown, payload?: unknown): Promise<IpcResult<unknown>> => {
    try {
      return ipcOk(await fn((payload ?? {}) as Record<string, unknown>));
    } catch (error) {
      const err = WorkspaceService.toStructuredError(error);
      return ipcErr(err.code, err.message, err.action, err.detail);
    }
  };

  const handlers: Record<string, Handler> = {
    [IPC_CHANNELS.listBatches]: () => service.listBatches(),
    [IPC_CHANNELS.assembleBatch]: (payload) => service.assembleBatch(String((payload as unknown as AssembleBatchRequest).batch_no ?? '')),
    [IPC_CHANNELS.listFacts]: (payload) => service.listFacts(String((payload as unknown as ListFactsRequest).batch_no ?? '')),
    [IPC_CHANNELS.factSlices]: (payload) => {
      const batchNo = String(payload.batch_no ?? '');
      const lineId = String(payload.charge_line_id ?? '');
      const fact = service.listFacts(batchNo).find((item) => item.charge_line.charge_line_id === lineId);
      if (!fact) throw new Error(`费用行不存在：${batchNo}｜${lineId}`);
      return fact.slices;
    },
    [IPC_CHANNELS.confirmFact]: (payload) => {
      const req = payload as unknown as ConfirmFactRequest;
      return service.confirmFact(String(req.batch_no), String(req.charge_line_id), req.operator ?? '医保办结算岗');
    },
    [IPC_CHANNELS.confirmBatch]: (payload) => {
      const req = payload as unknown as ConfirmBatchRequest;
      return service.confirmBatch(String(req.batch_no), req.charge_line_ids ?? [], req.operator ?? '医保办结算岗');
    },
    [IPC_CHANNELS.writebackBatch]: (payload) => {
      const req = payload as unknown as WritebackBatchRequest;
      return service.writebackBatch(String(req.batch_no), req.charge_line_ids);
    },
    [IPC_CHANNELS.withdrawFact]: (payload) => service.withdrawFact(String(payload.batch_no), String(payload.charge_line_id), String(payload.operator ?? '医保办结算岗')),
    [IPC_CHANNELS.exportEvidence]: (payload) => {
      const req = payload as unknown as ExportEvidenceRequest;
      return service.exportEvidence(String(req.batch_no));
    },
    [IPC_CHANNELS.rejections]: (payload) => service.rejections(String(payload.batch_no ?? '')),
    [IPC_CHANNELS.runtimeSummary]: () => service.runtimeSummary(),
    [IPC_CHANNELS.settingsInfo]: () => service.settingsInfo(),
    [IPC_CHANNELS.sourceRow]: (payload) => {
      const req = payload as unknown as SourceRowRequest;
      return service.getSourceRow(String(req.source_row_ref ?? ''));
    },
    [IPC_CHANNELS.auditList]: (payload) => service.auditList(String(payload.batch_no ?? '')),
    [IPC_CHANNELS.receipts]: (payload) => service.receiptsList(String(payload.batch_no ?? '')),
  };

  const registered: string[] = [];
  for (const [channel, handler] of Object.entries(handlers)) {
    ipc.handle(channel, wrapped(handler));
    registered.push(channel);
  }
  return registered;
}
