/**
 * 绑定状态标签（task 3 骨架）。
 *
 * 状态**永不靠颜色单独承载**：颜色 + 文字 + 图标三重表达（WCAG 1.4.1），
 * 色盲用户与黑白打印同样可读。色值全部来自语义层令牌。
 */
import { AlertTriangle, CheckCircle2, CircleDashed, Info, ShieldAlert, XCircle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactElement } from 'react';

import type { BindState } from '../../core/types';

/** 状态的视觉语气（对应语义层的六组状态别名） */
export type StatusTone = 'assembled' | 'pending' | 'confirmed' | 'rejected' | 'written' | 'failed';

interface StatusView {
  /** 界面文案：说清楚「到哪一步了、还需不需要我管」 */
  label: string;
  tone: StatusTone;
  Icon: LucideIcon;
}

const STATUS_VIEW: Record<BindState, StatusView> = {
  未装配: { label: '未装配', tone: 'assembled', Icon: CircleDashed },
  已装配: { label: '已装配', tone: 'assembled', Icon: CircleDashed },
  待人工确认: { label: '待人工确认', tone: 'pending', Icon: AlertTriangle },
  已确认: { label: '已确认', tone: 'confirmed', Icon: CheckCircle2 },
  已写回: { label: '已写回', tone: 'written', Icon: Info },
  写回失败: { label: '写回失败', tone: 'failed', Icon: ShieldAlert },
  已拒判: { label: '无执行证据', tone: 'rejected', Icon: XCircle },
  已撤回: { label: '已撤回', tone: 'assembled', Icon: CircleDashed },
};

/** 写回失败是六态之外的独立态（同样是错误色 + 失败原因文字） */
export const WRITE_BACK_FAILED_VIEW: StatusView = {
  label: '写回失败',
  tone: 'failed',
  Icon: ShieldAlert,
};

export interface StatusChipProps {
  state: BindState;
  /** 覆盖默认文案（例如拒判时补「缺哪份记录」的短说明） */
  label?: string;
}

/** 状态标签 */
export function StatusChip({ state, label }: StatusChipProps): ReactElement {
  const view = STATUS_VIEW[state];
  const { Icon } = view;
  return (
    <span className={`chip chip--${view.tone}`} data-tone={view.tone}>
      <Icon className="ui-icon" aria-hidden="true" />
      <span className="chip__text">{label ?? view.label}</span>
    </span>
  );
}
