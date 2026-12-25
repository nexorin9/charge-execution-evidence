/**
 * 加载 / 空 / 错三态（task 3 骨架）。
 *
 * 三条纪律：
 *   1. 空态给**下一步动作**，不写「暂无数据」；
 *   2. 错态给「错在哪 + 怎么改」，并给重试入口；
 *   3. 加载态超过 2s 必须给进度文案，不让用户以为窗口卡死。
 */
import { AlertOctagon, Inbox, RefreshCw } from 'lucide-react';
import type { ReactElement } from 'react';

export interface LoadingSkeletonProps {
  /** 进度文案：告诉用户正在做什么 */
  label: string;
  /** 占位条数 */
  lines?: number;
}

/** 加载态：骨架条 + 进度提示 */
export function LoadingSkeleton({ label, lines = 4 }: LoadingSkeletonProps): ReactElement {
  return (
    <div className="state-block state-block--loading" role="status" aria-live="polite" data-testid="state-loading">
      <div className="state-block__progress">
        <span className="spinner" aria-hidden="true" />
        <span className="state-block__label">{label}</span>
      </div>
      <div className="skeleton-lines" aria-hidden="true">
        {Array.from({ length: lines }, (_, index) => (
          <div key={index} className="skeleton-line" />
        ))}
      </div>
    </div>
  );
}

export interface EmptyStateProps {
  title: string;
  /** 下一步动作说明 */
  description: string;
  /** 主动作文案 */
  actionLabel?: string;
  onAction?: () => void;
}

/** 空态：说明 + 下一步动作 */
export function EmptyState({ title, description, actionLabel, onAction }: EmptyStateProps): ReactElement {
  return (
    <div className="state-block state-block--empty" data-testid="state-empty">
      <Inbox className="state-block__icon ui-icon ui-icon--lg" aria-hidden="true" />
      <p className="state-block__title">{title}</p>
      <p className="state-block__desc">{description}</p>
      {actionLabel ? (
        <button type="button" className="btn btn--secondary" onClick={onAction}>
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}

export interface ErrorStateProps {
  /** 错在哪 */
  title: string;
  /** 怎么改 */
  description: string;
  /** 错误码，便于对照错误码矩阵 */
  code?: string;
  /** 重试入口文案 */
  retryLabel?: string;
  onRetry?: () => void;
}

/** 错态：错在哪 + 怎么改 + 重试入口 */
export function ErrorState({ title, description, code, retryLabel, onRetry }: ErrorStateProps): ReactElement {
  return (
    <div className="state-block state-block--error" role="alert" data-testid="state-error">
      <AlertOctagon className="state-block__icon ui-icon ui-icon--lg" aria-hidden="true" />
      <p className="state-block__title">{title}</p>
      <p className="state-block__desc">{description}</p>
      {code ? <code className="state-block__code">{code}</code> : null}
      {retryLabel ? (
        <button type="button" className="btn btn--secondary" onClick={onRetry}>
          <RefreshCw className="ui-icon" aria-hidden="true" />
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}
