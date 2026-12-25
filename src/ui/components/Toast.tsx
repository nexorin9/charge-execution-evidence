/**
 * 全局 toast（任务 15）：成功 / 失败 / 部分失败 / 信息四类语气，
 * 图标 + 文案 + 底色三重表达，支持手动关闭与自动消失（时长由控制器控制）。
 */
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ReactElement } from 'react';

import type { ToastView } from '../controller';

export interface ToastProps {
  toast: ToastView | null;
  onDismiss: () => void;
}

const TONE_ICON = {
  success: CheckCircle2,
  error: XCircle,
  partial: AlertTriangle,
  info: Info,
} as const;

const TONE_LABEL = {
  success: '成功',
  error: '失败',
  partial: '部分失败',
  info: '提示',
} as const;

export function Toast({ toast, onDismiss }: ToastProps): ReactElement | null {
  if (!toast) return null;
  const Icon = TONE_ICON[toast.tone];
  return (
    <div className={`toast toast--${toast.tone}`} role="status" aria-live="polite" data-testid="toast" data-tone={toast.tone}>
      <Icon className="ui-icon toast__icon" aria-hidden="true" />
      <span className="toast__label">{TONE_LABEL[toast.tone]}</span>
      <span className="toast__message">{toast.message}</span>
      <button type="button" className="toast__close" onClick={onDismiss} aria-label="关闭提示" title="关闭提示">
        <X className="ui-icon ui-icon--sm" aria-hidden="true" />
      </button>
    </div>
  );
}
