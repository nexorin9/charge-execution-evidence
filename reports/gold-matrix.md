# 金标准混淆矩阵（确定性 resolver）

- 金标准：tests/gold/cases.jsonl（60 例，正 30 / 负 30）
- 指标：precision **1.0000** · recall **1.0000** · F1 **1.0000** · accuracy **1.0000** · 逐例精确匹配 **60/60（100.0%）**

| | 预测：已绑定 | 预测：拒判 |
|---|---|---|
| 金标准：应绑定（正） | TP = 30 | FN = 0 |
| 金标准：应拒判（负） | FP = 0 | TN = 30 |

## 拒判原因分桶命中

| 拒判原因 | 金标准条数 | 命中 |
|----------|-----------|------|
| DATE_OUT_OF_STAY | 4 | 4 |
| MISSING_VISIT_FACT | 3 | 3 |
| NO_CANDIDATE | 4 | 4 |
| DEPT_MISMATCH | 4 | 4 |
| SEMANTIC_MISMATCH | 5 | 5 |
| AMBIGUOUS_TIE | 3 | 3 |
| LOW_CONFIDENCE | 3 | 3 |
| DAILY_EXCEEDS_DAYS | 4 | 4 |

## 误判清单

无：60 例逐例与金标准一致（拒判原因码也一致）。
