/**
 * 跨批次同一执行的去重与多批次引用一致性（任务 53，核心差异化）。
 *
 * 同一次执行会被多个结算批次引用（跨月补报、跨统筹区拆分、复查重录）。
 * 口径：
 *  - 同一 execution_uid 只保留一份规范事实单，各批次各自持有引用；
 *  - 引用计数与依据版本可查；
 *  - 依据 / 映射版本变化时只出影响提示（列出受影响的其他批次与当前绑定状态），不自动改写；
 *  - 一个批次的证据变化不得静默作废另一个批次已确认 / 已写回的绑定。
 */
import type { BindState, ChargeFact } from './types';

export interface BatchReference {
  batch_no: string;
  charge_line_id: string;
  bind_state: BindState;
  basis_version: string;
  added_at: string;
}

export interface ExecutionEntry {
  execution_uid: string;
  /** 规范事实单（首个注册的批次提供） */
  canonical: ChargeFact;
  /** 当前依据 / 映射版本 */
  basis_version: string;
  references: BatchReference[];
}

export interface ImpactNotice {
  execution_uid: string;
  changed_at: string;
  from_version: string;
  to_version: string;
  affected: Array<{ batch_no: string; charge_line_id: string; bind_state: BindState; auto_rewritten: false }>;
  auto_rewritten: false;
  requires_manual_review: boolean;
}

export class MultiBatchLedger {
  private readonly entries = new Map<string, ExecutionEntry>();
  private readonly notices: ImpactNotice[] = [];

  /** 注册某批次装配出的事实单：同一 execution_uid 只建一份规范事实，追加引用 */
  register(batchNo: string, facts: ChargeFact[], basisVersion = '2024.11-v1', at = new Date().toISOString()): void {
    for (const fact of facts) {
      const uid = fact.execution_uid;
      if (!uid) continue;
      let entry = this.entries.get(uid);
      if (!entry) {
        entry = {
          execution_uid: uid,
          canonical: fact,
          basis_version: fact.lexicon_version ?? basisVersion,
          references: [],
        };
        this.entries.set(uid, entry);
      }
      const exists = entry.references.some(
        (ref) => ref.batch_no === batchNo && ref.charge_line_id === fact.charge_line.charge_line_id,
      );
      if (!exists) {
        entry.references.push({
          batch_no: batchNo,
          charge_line_id: fact.charge_line.charge_line_id,
          bind_state: fact.bind_state,
          basis_version: fact.lexicon_version ?? basisVersion,
          added_at: at,
        });
      }
    }
  }

  /** 更新某引用的绑定状态（仅该引用自身变化，不影响其他批次） */
  updateReferenceState(batchNo: string, chargeLineId: string, state: BindState): void {
    for (const entry of this.entries.values()) {
      const ref = entry.references.find((item) => item.batch_no === batchNo && item.charge_line_id === chargeLineId);
      if (ref) ref.bind_state = state;
    }
  }

  getExecution(executionUid: string): ExecutionEntry | undefined {
    return this.entries.get(executionUid);
  }

  /** 引用计数：跨批次引用总数 */
  referenceCount(executionUid: string): number {
    return this.entries.get(executionUid)?.references.length ?? 0;
  }

  /** 列出引用到的批次（去重） */
  referencedBatches(executionUid: string): string[] {
    const entry = this.entries.get(executionUid);
    if (!entry) return [];
    return [...new Set(entry.references.map((ref) => ref.batch_no))];
  }

  /** 候选依据版本变更：只出影响提示，不改任何绑定状态 */
  recordBasisChange(executionUid: string, newVersion: string, at = new Date().toISOString()): ImpactNotice {
    const entry = this.entries.get(executionUid);
    if (!entry) {
      throw new Error(`未注册的执行事实：${executionUid}`);
    }
    const fromVersion = entry.basis_version;
    const affected = entry.references
      .filter((ref) => ref.basis_version !== newVersion)
      .map((ref) => ({
        batch_no: ref.batch_no,
        charge_line_id: ref.charge_line_id,
        bind_state: ref.bind_state,
        auto_rewritten: false as const,
      }));
    const notice: ImpactNotice = {
      execution_uid: executionUid,
      changed_at: at,
      from_version: fromVersion,
      to_version: newVersion,
      affected,
      auto_rewritten: false,
      requires_manual_review: affected.some((item) => item.bind_state === '已确认' || item.bind_state === '已写回' || item.bind_state === '写回失败'),
    };
    entry.basis_version = newVersion;
    this.notices.push(notice);
    return notice;
  }

  noticesFor(executionUid?: string): ImpactNotice[] {
    return executionUid ? this.notices.filter((notice) => notice.execution_uid === executionUid) : [...this.notices];
  }

  size(): number {
    return this.entries.size;
  }
}
