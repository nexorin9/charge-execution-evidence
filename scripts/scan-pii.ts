/**
 * 模型调用 PII 白名单扫描端到端脚本（任务 39）。
 *
 * 对一批含患者标识的样例逐条走真实 ModelGateway：PII 命中即拒发（不得发出网络请求），
 * 审计账只留哈希 / 计数 / 命中类型（遮蔽后），随后对审计账全文检索原始明文，必须为 0 命中。
 * 退出码：出现漏拒发或审计明文泄漏时为 1。
 *
 * 用法：npm run scan:pii
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ChargeLine, ExecutionRecord } from '../src/core/types';
import { ModelAuditLog } from '../src/model/audit';
import { ModelGateway, type ModelGatewayConfig } from '../src/model/gateway';
import { scanPII, type PiiType } from '../src/model/pii';

export interface PiiSample {
  id: string;
  label: string;
  expectType: PiiType;
  charge: ChargeLine;
}

export interface PiiCaseResult {
  id: string;
  label: string;
  expectType: PiiType;
  blocked: boolean;
  reason: string;
  hit_types: string[];
  network_calls: number;
}

export interface ScanPiiResult {
  samples: PiiCaseResult[];
  clean: { ok: boolean; reason: string; network_calls: number; tokens: number };
  audit: { records: number; statuses: Record<string, number>; plaintext_leaks: string[] };
  pass: boolean;
}

function baseCharge(overrides: Partial<ChargeLine>): ChargeLine {
  return {
    charge_line_id: 'CL-SCAN-0001',
    batch_no: 'SCAN_BATCH',
    visit_no: 'ZY2024110012',
    settlement_uid: 'LS-SCAN-0001',
    kc22_uid: 'KC22-SCAN-0001',
    item_code: 'C101',
    item_name: '胸部CT平扫',
    amount: 260,
    quantity: 1,
    unit: '次',
    charge_date: '2024-11-06',
    dept_code: 'D05',
    dept_name: '影像科',
    category: '检查检验类',
    is_daily_billed: false,
    source_row_ref: 'scan.xlsx#医疗费用明细#2',
    ...overrides,
  };
}

/** 含患者标识的样例（项目名里夹带 PII，模拟未清洗的取数源） */
export const PII_SAMPLES: PiiSample[] = [
  { id: 'pii-id-card', label: '项目名夹带 18 位身份证号', expectType: 'ID_CARD', charge: baseCharge({ item_name: '胸部CT平扫 患者身份证 110101199003078888' }) },
  { id: 'pii-phone', label: '项目名夹带手机号', expectType: 'PHONE', charge: baseCharge({ item_name: '复诊随访 联系电话 13812345678 血常规' }) },
  { id: 'pii-name', label: '项目名夹带患者姓名', expectType: 'PATIENT_NAME', charge: baseCharge({ item_name: '手术费 姓名：张三 腹腔镜胆囊切除术' }) },
  { id: 'pii-visit-no', label: '项目名夹带住院号', expectType: 'VISIT_NO', charge: baseCharge({ item_name: '床位费 住院号：ZY2024110012 7 日' }) },
  { id: 'pii-medical-record', label: '项目名夹带病案号', expectType: 'MEDICAL_RECORD_NO', charge: baseCharge({ item_name: '手术费 病案号：BA20240077' }) },
  { id: 'pii-outpatient', label: '项目名夹带门诊号', expectType: 'OUTPATIENT_NO', charge: baseCharge({ item_name: '药费 门诊号：MZ202400123' }) },
];

const CLEAN_CHARGE = baseCharge({ item_name: '腹部彩色多普勒超声', dept_name: '影像科', item_code: 'C102' });
const CANDIDATES: ExecutionRecord[] = [
  {
    execution_uid: 'EX-SCAN-1',
    visit_no: 'V-SCAN',
    exec_type: 'exam',
    exec_name: '腹部彩色多普勒超声',
    exec_code: 'C102',
    exec_date: '2024-11-06',
    anesthesia_start: '',
    anesthesia_end: '',
    dept_code: 'D05',
    operator_name: '医师A',
    operator_code: 'DOC01',
    anesthesiologist_name: '',
    nurse_name: '',
    report_ref: '检查报告:SCAN-1',
    source_row_ref: 'scan.xlsx#执行记录#2',
  },
];

export function scanGatewayConfig(): ModelGatewayConfig {
  const env = process.env;
  return {
    base_url: env.MODEL_BASE_URL || 'http://127.0.0.1:8730/v1',
    api_key: env.MODEL_API_KEY || 'scan-pii-placeholder-key',
    model: env.MODEL_MODEL || 'local-qwen-stub',
    timeout_ms: 3000,
    max_retries: 0,
    template_version: env.MODEL_TEMPLATE_VERSION || 'rank-v2',
  };
}

function completion(content: string, tokens = 37): Response {
  return new Response(JSON.stringify({ id: 'cmpl-scan', choices: [{ message: { content } }], usage: { total_tokens: tokens } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

export async function runScanPii(options: { fetchImpl?: typeof fetch } = {}): Promise<ScanPiiResult> {
  const auditLog = new ModelAuditLog();
  const config = scanGatewayConfig();
  let networkCalls = 0;
  const inner = options.fetchImpl ?? fetch;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    networkCalls += 1;
    return inner(input, init);
  }) as typeof fetch;

  const samples: PiiCaseResult[] = [];
  for (const sample of PII_SAMPLES) {
    const before = networkCalls;
    const gateway = new ModelGateway(config, auditLog, fetchImpl);
    const outcome = await gateway.rank(sample.charge, CANDIDATES);
    const hits = scanPII(sample.charge.item_name);
    samples.push({
      id: sample.id,
      label: sample.label,
      expectType: sample.expectType,
      blocked: !outcome.ok && outcome.reason === 'PII_BLOCKED',
      reason: outcome.reason ?? 'OK',
      hit_types: hits.map((hit) => hit.type),
      network_calls: networkCalls - before,
    });
  }

  // 干净样例：应正常发出一次请求并解析出决策
  const beforeClean = networkCalls;
  const cleanGateway = new ModelGateway(config, auditLog, fetchImpl);
  const cleanOutcome = await cleanGateway.rank(CLEAN_CHARGE, CANDIDATES);
  const clean = {
    ok: cleanOutcome.ok && cleanOutcome.decision?.matched_execution_uid === 'EX-SCAN-1',
    reason: cleanOutcome.ok ? '决策解析成功' : (cleanOutcome.reason ?? 'UNKNOWN'),
    network_calls: networkCalls - beforeClean,
    tokens: cleanOutcome.audit.tokens,
  };

  // 审计账全文检索：原始明文不得出现
  const records = auditLog.list();
  const auditText = JSON.stringify(records);
  const plaintexts = [
    '110101199003078888',
    '13812345678',
    '张三',
    'ZY2024110012',
    'BA20240077',
    'MZ202400123',
  ];
  const plaintextLeaks = plaintexts.filter((text) => auditText.includes(text));
  const pass =
    samples.every((sample) => sample.blocked && sample.hit_types.includes(sample.expectType) && sample.network_calls === 0) &&
    clean.ok &&
    clean.network_calls === 1 &&
    plaintextLeaks.length === 0 &&
    records.every((record) => record.status === 'pii_blocked' || record.status === 'ok');

  return {
    samples,
    clean,
    audit: { records: records.length, statuses: auditLog.byStatus(), plaintext_leaks: plaintextLeaks },
    pass,
  };
}

export function formatScanPii(result: ScanPiiResult): string[] {
  const blocked = result.samples.filter((sample) => sample.blocked).length;
  const lines = [
    '模型调用 PII 白名单扫描（scan:pii）',
    `  · 含患者标识样例 ${result.samples.length} 条 → 拒发 ${blocked} 条 · 漏拒发 ${result.samples.length - blocked} 条`,
  ];
  for (const sample of result.samples) {
    lines.push(`    - ${sample.id}（${sample.label}）：${sample.blocked ? '已拒发' : `未拒发(${sample.reason})`} · 命中类型 ${sample.hit_types.join(',') || '无'} · 网络请求 ${sample.network_calls}`);
  }
  lines.push(`  · 干净样例：${result.clean.ok ? '正常送模并解析决策' : `失败(${result.clean.reason})`} · 网络请求 ${result.clean.network_calls} · tokens ${result.clean.tokens}`);
  lines.push(`  · 审计账：${result.audit.records} 条，状态分布 ${JSON.stringify(result.audit.statuses)}；明文检索（身份证 / 手机号 / 姓名 / 住院号 / 病案号 / 门诊号）命中 ${result.audit.plaintext_leaks.length} 处`);
  lines.push(`  · 结论：${result.pass ? '通过（全部拒发、审计无明文）' : '未通过'}`);
  return lines;
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const stub = (async () =>
    completion(JSON.stringify({ matched_execution_uid: 'EX-SCAN-1', confidence: 0.92, reason: '项目名与执行名一致、同日同科室', evidence_refs: ['EX-SCAN-1'] }))) as typeof fetch;
  runScanPii({ fetchImpl: stub })
    .then((result) => {
      for (const line of formatScanPii(result)) console.log(line);
      if (!result.pass) process.exitCode = 1;
    })
    .catch((error) => {
      console.error(`scan:pii 失败：${String((error as Error)?.message ?? error)}`);
      process.exitCode = 1;
    });
}
