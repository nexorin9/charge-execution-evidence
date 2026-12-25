/**
 * 右栏：引用链下钻面板（任务 49 接真实数据）。
 *
 * 选中一行费用事实单后展示：
 *   - 三级引用链（费用行 → 执行事实 / 住院期间聚合事实 → 报告 / 住院事实），每环可点回原始行号；
 *   - 切面取值（执行时间 / 执行科室 / 责任主体 / 报告引用 / 依据条款 / 原始行号…），缺失项标「缺失」；
 *   - 状态与依据条款、置信度、匹配方式；
 *   - 拒判原因 + 缺哪份记录的补录清单；
 *   - 写回回执号 / 写回失败原因与「重试写回」入口；
 *   - 本行可执行的下一步：确认本行、确认同执行全部、写回本行、撤回。
 */
import { AlertTriangle, CheckCircle2, FileText, Link2, MousePointerClick, RotateCcw, ShieldCheck, Undo2 } from 'lucide-react';
import type { ReactElement } from 'react';

import type { FactView, ReceiptView } from '../../shared/contracts';
import { displaySlice, failureAdvice, isConfirmable, isWithdrawable, isWriteable, receiptForLine } from '../viewModel';
import { StatusChip } from './StatusChip';

export interface EvidenceDetailProps {
  fact: FactView | null;
  receipts: ReceiptView[];
  busy?: boolean;
  /** 同一执行下仍可确认的兄弟费用行数量 */
  sameExecutionPending?: number;
  onConfirm?: (chargeLineId: string) => void;
  onConfirmSameExecution?: (chargeLineId: string) => void;
  onWriteback?: (chargeLineId: string) => void;
  onWithdraw?: (chargeLineId: string) => void;
  onOpenSource?: (sourceRowRef: string) => void;
  onRetry?: (chargeLineId: string) => void;
}

export function EvidenceDetail({
  fact,
  receipts,
  busy = false,
  sameExecutionPending = 0,
  onConfirm,
  onConfirmSameExecution,
  onWriteback,
  onWithdraw,
  onOpenSource,
  onRetry,
}: EvidenceDetailProps): ReactElement {
  if (!fact) {
    return (
      <aside className="detail-panel" data-testid="evidence-panel" aria-label="引用链下钻">
        <div className="detail-panel__head">
          <h2 className="detail-panel__title">
            <Link2 className="ui-icon" aria-hidden="true" />
            引用链
          </h2>
        </div>
        <div className="detail-panel__placeholder" data-testid="evidence-empty">
          <MousePointerClick className="state-block__icon ui-icon ui-icon--lg" aria-hidden="true" />
          <p className="detail-panel__empty-title">选中一行费用，看它的执行依据</p>
          <p className="detail-panel__empty-desc">
            右侧会展开「费用行 → 执行事实 → 报告」三级链条，每一环都带可点回的原始行号；挂不上的行会写清缺哪份记录。
          </p>
        </div>
      </aside>
    );
  }

  const line = fact.charge_line;
  const lineId = line.charge_line_id;
  const receipt = receiptForLine(receipts, lineId);
  const confirmable = isConfirmable(fact.bind_state);
  const writeable = isWriteable(fact.bind_state);
  const withdrawable = isWithdrawable(fact.bind_state);
  const failed = fact.bind_state === '写回失败';
  const rejected = fact.bind_state === '已拒判';

  return (
    <aside className="detail-panel" data-testid="evidence-panel" data-line-id={lineId} data-bind-state={fact.bind_state} aria-label="引用链下钻">
      <div className="detail-panel__head">
        <h2 className="detail-panel__title">
          <Link2 className="ui-icon" aria-hidden="true" />
          引用链
        </h2>
        <StatusChip state={fact.bind_state} />
      </div>

      <div className="detail-panel__body">
        <section className="detail-section" aria-label="费用行概要">
          <p className="detail-section__eyebrow">
            <span className="cell-mono">{lineId}</span>
            <span className="detail-dot" aria-hidden="true">·</span>
            <span>{line.category}</span>
            {fact.is_derived ? <span className="tag tag--info">住院期间聚合事实</span> : null}
          </p>
          <p className="detail-section__title" title={line.item_name}>
            {line.item_name}
          </p>
          <p className="detail-section__meta">
            ¥ {line.amount.toFixed(2)} · {line.quantity}
            {line.unit || '—'} · 收费日期 {line.charge_date} · {line.dept_name || '—'}（{line.dept_code || '—'}） · 住院号 {line.visit_no_masked || '—'}
          </p>
        </section>

        <section className="detail-section" aria-label="引用链">
          <h3 className="detail-section__heading">引用链（费用行 → 执行事实 → 报告）</h3>
          {fact.evidence_refs.length > 0 ? (
            <ol className="evidence-chain" data-testid="evidence-chain">
              {fact.evidence_refs.map((ref, index) => (
                <li key={`${ref.kind}-${ref.ref}-${index}`} className="evidence-chain__item">
                  <span className="evidence-chain__kind">{ref.kind}</span>
                  <span className="evidence-chain__ref" title={ref.label || ref.ref}>
                    {ref.ref}
                  </span>
                  <button
                    type="button"
                    className="link-btn link-btn--sm"
                    data-testid="evidence-source-link"
                    onClick={() => onOpenSource?.(ref.source_row_ref)}
                    title={`打开源文件定位：${ref.source_row_ref}`}
                  >
                    {ref.source_row_ref}
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="detail-section__empty" data-testid="evidence-chain-empty">
              这条费用行没有挂上执行事实，因而没有可展开的引用链。
            </p>
          )}
        </section>

        <section className="detail-section" aria-label="判定依据">
          <h3 className="detail-section__heading">判定依据</h3>
          <dl className="detail-kv">
            <div>
              <dt>依据条款</dt>
              <dd data-testid="detail-basis">{fact.basis_clause || '—'}</dd>
            </div>
            <div>
              <dt>匹配方式</dt>
              <dd>
                <span className="cell-mono">{fact.matched_by || '—'}</span> · 置信度 <span className="cell-mono">{fact.confidence.toFixed(2)}</span>
              </dd>
            </div>
            <div>
              <dt>执行事实</dt>
              <dd className="cell-mono" data-testid="detail-execution-uid">{fact.execution_uid ?? '未绑定'}</dd>
            </div>
            {fact.lexicon_version || fact.template_version ? (
              <div>
                <dt>版本</dt>
                <dd className="cell-mono">
                  {fact.lexicon_version ? `词典 ${fact.lexicon_version}` : ''} {fact.template_version ? `· 模板 ${fact.template_version}` : ''}
                </dd>
              </div>
            ) : null}
            {fact.confirm_by ? (
              <div>
                <dt>人工确认</dt>
                <dd>
                  {fact.confirm_by} · <span className="cell-mono">{fact.confirm_at ?? '—'}</span>
                </dd>
              </div>
            ) : null}
          </dl>
        </section>

        <section className="detail-section" aria-label="切面取值">
          <h3 className="detail-section__heading">切面取值（缺失项显示默认值并标注）</h3>
          <dl className="slice-list" data-testid="slice-list">
            {fact.slices.map((slice) => {
              const view = displaySlice(slice);
              return (
                <div key={slice.label} className={`slice-item${view.missing ? ' slice-item--missing' : ''}`} data-missing={view.missing ? 'true' : 'false'}>
                  <dt className="slice-item__label">{slice.label}</dt>
                  <dd className="slice-item__value" title={view.missing ? '缺失：取不到该切面值' : view.text}>
                    <span>{view.text}</span>
                    {view.missing ? <span className="tag tag--warn">缺失</span> : null}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>

        {rejected || fact.missing_records.length > 0 ? (
          <section className="detail-section detail-section--reject" aria-label="拒判原因与补录清单" data-testid="reject-section">
            <h3 className="detail-section__heading">
              <AlertTriangle className="ui-icon ui-icon--sm" aria-hidden="true" />
              {rejected ? '拒判原因与缺哪份记录' : '待补录记录'}
            </h3>
            <p className="detail-section__reject-reason">
              {rejected ? `拒判原因：${fact.reject_reason ?? 'NO_CANDIDATE'}` : '以下记录缺失，补齐后可重新装配：'}
            </p>
            <ul className="missing-list">
              {fact.missing_records.map((record) => (
                <li key={record}>{record}</li>
              ))}
            </ul>
            <p className="detail-section__hint">补齐后把更新后的清单放回投递目录，重新点「装配本批次」；已有锁定状态的行不会被覆盖。</p>
          </section>
        ) : null}

        <section className="detail-section" aria-label="写回回执">
          <h3 className="detail-section__heading">
            <FileText className="ui-icon ui-icon--sm" aria-hidden="true" />
            写回回执
          </h3>
          {fact.writeback_receipt_no ? (
            <p className="receipt-line" data-testid="receipt-block">
              <CheckCircle2 className="ui-icon ui-icon--sm" aria-hidden="true" />
              回执号 <strong className="cell-mono" data-testid="receipt-no">{fact.writeback_receipt_no}</strong>
            </p>
          ) : failed ? (
            <div className="failure-block" data-testid="writeback-failure" role="alert">
              <p className="failure-block__title">写回失败（可重试）</p>
              <p className="failure-block__reason">{receipt?.last_error ?? '写回端点未返回成功回执'}</p>
              <p className="failure-block__advice">{failureAdvice(receipt)}</p>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                data-testid="retry-writeback"
                disabled={busy}
                onClick={() => onRetry?.(lineId)}
              >
                <RotateCcw className="ui-icon ui-icon--sm" aria-hidden="true" />
                重试写回
              </button>
            </div>
          ) : (
            <p className="detail-section__empty" data-testid="receipt-empty">
              {writeable ? '已确认，待写回。点“写回本行”或工具栏“写回已确认”发起；写回前会二次确认条数与金额。' : '写回成功后这里显示回执号。'}
            </p>
          )}
        </section>
      </div>

      <footer className="detail-actions" aria-label="本行操作">
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          data-testid="detail-confirm"
          disabled={!confirmable || busy}
          onClick={() => onConfirm?.(lineId)}
        >
          <ShieldCheck className="ui-icon ui-icon--sm" aria-hidden="true" />
          确认本行
        </button>
        {sameExecutionPending > 0 && confirmable ? (
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            data-testid="detail-confirm-same"
            disabled={busy}
            onClick={() => onConfirmSameExecution?.(lineId)}
          >
            确认同执行全部（+{sameExecutionPending}）
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          data-testid="detail-writeback"
          disabled={!writeable || busy}
          onClick={() => onWriteback?.(lineId)}
        >
          {failed ? '重试写回' : '写回本行'}
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          data-testid="detail-withdraw"
          disabled={!withdrawable || busy}
          onClick={() => onWithdraw?.(lineId)}
        >
          <Undo2 className="ui-icon ui-icon--sm" aria-hidden="true" />
          撤回
        </button>
      </footer>
    </aside>
  );
}
