/**
 * 归并口径词典与提示模板版本化（任务 40）：输入哈希可回放。
 * 模板带版本号与生效范围；同一输入哈希 + 同一模板版本必须得到同一输出。
 */
import { createHash } from 'node:crypto';
import type { ChargeLine, ExecutionRecord } from '../core/types';
import { LEXICON_SCOPE, LEXICON_VERSION } from '../core/semantics/lexicon';
import { whitelistCandidate, whitelistCharge } from './pii';

export const PROMPT_TEMPLATE_VERSION = 'rank-v2';

export interface PromptTemplate {
  version: string;
  scope: string;
  system: string;
  /** 用户消息构造：只包含白名单字段 */
  buildUser: (payload: PromptPayload) => string;
}

export interface PromptPayload {
  charge: ReturnType<typeof whitelistCharge>;
  candidates: Array<ReturnType<typeof whitelistCandidate>>;
  ruleSummary: string;
  lexicon_version: string;
}

const TEMPLATES: Record<string, PromptTemplate> = {
  'rank-v1': {
    version: 'rank-v1',
    scope: '候选执行语义排序（首版）',
    system:
      '你是医保费用执行举证的候选排序器。只能在给定候选 execution_uid 中选择一个；' +
      '若无法确定必须给出低置信度。只输出 JSON：{"matched_execution_uid":"...","confidence":0-1,"reason":"...","evidence_refs":["..."]}。',
    buildUser: (payload) => `请按项目内涵与时间邻近度对候选排序：\n${JSON.stringify(payload)}`,
  },
  'rank-v2': {
    version: 'rank-v2',
    scope: '候选执行语义排序（硬闸门候选 + 内涵词典版本留痕）',
    system:
      '你是医保费用执行举证的候选排序器。输入只含去标识后的收费项目与执行记录字段。' +
      '硬闸门（住院期间、执行科室一致）已由确定性引擎先行过滤，你无权引入候选集之外的执行。' +
      '按项目内涵语义匹配度与时间邻近度给出 top-1 与 confidence（0–1）。' +
      '同分或不确定时给低置信度，不得编造。只输出 JSON：' +
      '{"matched_execution_uid":"...","confidence":0-1,"reason":"...","evidence_refs":["..."]}。',
    buildUser: (payload) =>
      `规则口径：${payload.ruleSummary}\n内涵词典版本：${payload.lexicon_version}\n费用行与候选：\n${JSON.stringify({
        charge: payload.charge,
        candidates: payload.candidates,
      })}`,
  },
};

export function getTemplate(version: string): PromptTemplate {
  const template = TEMPLATES[version];
  if (!template) throw new Error(`未知提示模板版本：${version}`);
  return template;
}

export function listTemplates(): Array<{ version: string; scope: string }> {
  return Object.values(TEMPLATES).map((template) => ({ version: template.version, scope: template.scope }));
}

/** 稳定序列化（对象键排序，保证同输入同哈希） */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
}

export function hashText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** 构造带版本与白名单的提示载荷 */
export function buildPromptPayload(
  charge: ChargeLine,
  candidates: ExecutionRecord[],
  templateVersion: string,
): { template: PromptTemplate; payload: PromptPayload; inputHash: string; userMessage: string } {
  const template = getTemplate(templateVersion);
  const payload: PromptPayload = {
    charge: whitelistCharge(charge),
    candidates: candidates.map((execution) => whitelistCandidate(execution)),
    ruleSummary: 'R1 费用日期在住院期间（硬闸门）；R2 执行科室一致（硬闸门）；R3 语义与时间邻近度排序；confidence<0.75 拒判',
    lexicon_version: LEXICON_VERSION,
  };
  const inputHash = hashText(stableStringify({ templateVersion, payload }));
  return { template, payload, inputHash, userMessage: template.buildUser(payload) };
}

/** 回放注册表：同一输入哈希 + 同一模板版本返回同一输出；旧版本仍可按版本号回放 */
export class ReplayRegistry {
  private readonly records = new Map<string, { decision: unknown; templateVersion: string; inputHash: string }>();

  private key(templateVersion: string, inputHash: string): string {
    return `${templateVersion}|${inputHash}`;
  }

  record(templateVersion: string, inputHash: string, decision: unknown): void {
    this.records.set(this.key(templateVersion, inputHash), { decision, templateVersion, inputHash });
  }

  replay(templateVersion: string, inputHash: string): unknown | null {
    return this.records.get(this.key(templateVersion, inputHash))?.decision ?? null;
  }

  versionsUsed(): string[] {
    return [...new Set([...this.records.values()].map((record) => record.templateVersion))];
  }

  versionMeta(): { lexicon: string; lexiconScope: string; template: string } {
    return { lexicon: LEXICON_VERSION, lexiconScope: LEXICON_SCOPE, template: PROMPT_TEMPLATE_VERSION };
  }

  size(): number {
    return this.records.size;
  }
}
