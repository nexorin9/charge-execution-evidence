/**
 * 写回前二次确认弹层（任务 14）：列清条数、金额合计、目标端点（脱敏）与逐条明细，
 * 只有点「确认写回」才真正发起写回请求；否则取消。
 */
import { ShieldCheck, X } from 'lucide-react';
import type { ReactElement } from 'react';

import type { ConfirmDialogState } from '../controller';
import { StatusChip } from './StatusChip';

export interface ConfirmDialogProps {
  dialog: ConfirmDialogState | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({ dialog, busy = false, onCancel, onConfirm }: ConfirmDialogProps): ReactElement | null {
  if (!dialog) return null;
  return (
    <div className="modal-backdrop" data-testid="confirm-dialog-backdrop">
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        data-testid="confirm-dialog"
        data-count={dialog.count}
        data-total-amount={dialog.total_amount}
      >
        <header className="modal__head">
          <h2 id="confirm-dialog-title" className="modal__title">
            <ShieldCheck className="ui-icon" aria-hidden="true" />
            确认写回这 {dialog.count} 条费用事实单？
          </h2>
          <button type="button" className="modal__close" onClick={onCancel} aria-label="取消并关闭" title="取消并关闭">
            <X className="ui-icon" aria-hidden="true" />
          </button>
        </header>

        <p className="modal__summary">
          将写回 <strong data-testid="confirm-dialog-count">{dialog.count}</strong> 条，金额合计{' '}
          <strong data-testid="confirm-dialog-amount">¥ {dialog.total_amount}</strong>
        </p>
        <p className="modal__endpoint">
          目标端点：<span data-testid="confirm-dialog-endpoint">{dialog.endpoint_label}</span>
        </p>

        <div className="modal__lines-wrap">
          <table className="modal__table" aria-label="将写回的费用事实单">
            <thead>
              <tr>
                <th scope="col">费用行</th>
                <th scope="col">项目名称</th>
                <th scope="col" className="cell-numeric">金额</th>
                <th scope="col">当前状态</th>
              </tr>
            </thead>
            <tbody>
              {dialog.lines.map((line) => (
                <tr key={line.charge_line_id}>
                  <td className="cell-mono">{line.charge_line_id}</td>
                  <td>{line.item_name}</td>
                  <td className="cell-numeric">{line.amount}</td>
                  <td>
                    <StatusChip state={line.bind_state} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="modal__note">
          写回后状态推进为「已写回」并返回回执号；同一费用行重复写回按幂等键去重，不会多出一份绑定。
        </p>

        <footer className="modal__actions">
          <button type="button" className="btn btn--secondary" onClick={onCancel} data-testid="confirm-dialog-cancel">
            取消
          </button>
          <button type="button" className="btn btn--primary" onClick={onConfirm} disabled={busy} data-testid="confirm-dialog-ok">
            {busy ? '写回中…' : '确认写回'}
          </button>
        </footer>
      </section>
    </div>
  );
}
