# 装配内核四类快照（reports/assembler-snapshots）

> 由 `npm run snapshot:assembler` 调真实 `assembleChargeFacts` 产出，快照不是手写。

## 手术类：绑定 surgery 执行：执行事实 + 报告引用

| 字段 | 值 |
|------|----|
| charge_line_id | SNAP-SURG |
| bind_state | 已装配 |
| execution_uid | SNAP-EX-SURG |
| matched_by | rule:R4 |
| confidence | 1 |
| is_derived | 否 |
| source_row_ref | B-TEST.xlsx#医疗费用明细#4 |
| missing_records | 无 |

引用链：
1. [费用行] SNAP-SURG · 原文 B-TEST.xlsx#医疗费用明细#4 · 收费明细行
2. [执行事实] SNAP-EX-SURG · 原文 B-TEST.xlsx#执行记录#2 · 手术执行 · 术者 术者甲 · 麻醉 2024-11-05 09:10~2024-11-05 11:40
3. [报告] 手术记录:OP-20241105-001 · 原文 B-TEST.xlsx#执行记录#2 · 手术记录 / 报告引用

## 检查检验类：lab 执行：科室一致 + 检验报告引用

| 字段 | 值 |
|------|----|
| charge_line_id | SNAP-EXAM |
| bind_state | 已装配 |
| execution_uid | SNAP-EX-LAB |
| matched_by | rule:R4 |
| confidence | 1 |
| is_derived | 否 |
| source_row_ref | B-TEST.xlsx#医疗费用明细#4 |
| missing_records | 无 |

引用链：
1. [费用行] SNAP-EXAM · 原文 B-TEST.xlsx#医疗费用明细#4 · 收费明细行
2. [执行事实] SNAP-EX-LAB · 原文 snapshot.xlsx#执行记录#3 · 化验执行 · 编码 310101001 · 血常规检查
3. [报告] 检验报告:LAB-001 · 原文 snapshot.xlsx#执行记录#3 · 检查检验报告引用

## 药品医嘱类：order 执行：责任护士 + 医嘱执行引用

| 字段 | 值 |
|------|----|
| charge_line_id | SNAP-ORDER |
| bind_state | 已装配 |
| execution_uid | SNAP-EX-ORD |
| matched_by | rule:R4 |
| confidence | 1 |
| is_derived | 否 |
| source_row_ref | B-TEST.xlsx#医疗费用明细#4 |
| missing_records | 无 |

引用链：
1. [费用行] SNAP-ORDER · 原文 B-TEST.xlsx#医疗费用明细#4 · 收费明细行
2. [执行事实] SNAP-EX-ORD · 原文 B-TEST.xlsx#执行记录#2 · 医嘱执行 · 吡嗪酰胺片 · 责任护士 护士丁
3. [报告] 手术记录:OP-20241105-001 · 原文 B-TEST.xlsx#执行记录#2 · 医嘱执行记录引用

## 按日计费类：绑定 visit:<住院号> 派生聚合事实，不引用单次执行

| 字段 | 值 |
|------|----|
| charge_line_id | SNAP-DAILY |
| bind_state | 已装配 |
| execution_uid | visit:V-TEST |
| matched_by | rule:R3 |
| confidence | 1 |
| is_derived | 是 |
| source_row_ref | B-TEST.xlsx#医疗费用明细#4 |
| missing_records | 无 |

引用链：
1. [费用行] SNAP-DAILY · 原文 B-TEST.xlsx#医疗费用明细#4 · 收费明细行
2. [住院事实] visit:V-TEST · 原文 B-TEST.xlsx#住院登记#2 · 住院期间聚合事实（实际住院 11 天）

