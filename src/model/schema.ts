/**
 * 结构化输出 Schema（spec.md §10）：{matched_execution_uid, confidence, reason, evidence_refs[]}。
 * 用 zod 强校验；校验不过按不可解析处理。
 */
import { z } from 'zod';

export const modelDecisionSchema = z.object({
  matched_execution_uid: z.string().min(1),
  confidence: z.number().min(0).max(1),
  reason: z.string().min(1).max(500),
  evidence_refs: z.array(z.string().min(1)).max(20),
});

export type ModelDecision = z.infer<typeof modelDecisionSchema>;

export interface SchemaParseResult {
  ok: boolean;
  decision?: ModelDecision;
  error?: string;
}

/** 解析并校验模型输出（先 JSON.parse 再 zod） */
export function parseModelDecision(content: string): SchemaParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (error) {
    return { ok: false, error: `输出不是合法 JSON：${String((error as Error)?.message ?? error)}` };
  }
  const parsed = modelDecisionSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('；') };
  }
  return { ok: true, decision: parsed.data };
}

/** JSON Schema 描述（随请求下发给兼容端点，兼容不支持 response_format 的端点会忽略） */
export const MODEL_DECISION_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['matched_execution_uid', 'confidence', 'reason', 'evidence_refs'],
  properties: {
    matched_execution_uid: { type: 'string' },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    reason: { type: 'string' },
    evidence_refs: { type: 'array', items: { type: 'string' } },
  },
} as const;
