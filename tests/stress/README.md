# 合成压力集（tests/stress/）

本目录的 `batch_001.json … batch_020.json` 与 `manifest.json` 由 `npm run gen:stress` 生成，
用于**压力与鲁棒性回归**（例如 800 行逐行耗时、内存回归），**不是证据样本**。

> 纪律：合成产物**不参与任何通过判定**，也不得被拿来声称准确率、召回率或拒判率。
> 判定质量只看 `tests/gold/`（人工标注金标准）与 `tests/samples/`（脱敏样例）上的结果。

## 规模（默认参数）

| 项 | 数值 |
|----|------|
| 批次 | 20 个（`STRESS_B001 … STRESS_B020`） |
| 每批费用行 | 800 行 |
| 费用行合计 | 16000 条 |
| 执行记录合计 | 4000 条（每批 200 条，覆盖 surgery / exam / lab / order / nursing / bed） |
| 住院事实合计 | 2000 条（每批 100 条） |
| 类别分布 | 手术类 3200 / 检查检验类 4800 / 药品医嘱类 4800 / 按日计费类 3200 |
| 默认种子 | `20261123`（同参数两次生成逐字节一致） |

## 确定性畸变

| 畸变 | 注入方式 | 每批约 |
|------|----------|--------|
| `duplicate_row` 重复行 | 整行与上一行相同，仅费用行标识 / 结算流水 / 原始行号不同 | 17 |
| `same_name_diff_exec` 同名不同次 | 两条执行同名同编码，执行日期差一天 | 7 |
| `one_to_many_candidates` 一对多候选 | 两条执行同编码同科室同日，执行标识不同 | 7 |
| `missing_exec_record` 缺执行记录 | 项目名改成执行表中不存在的项目 | 11 |
| `date_out_of_stay` 费用日期越界 | 收费日期晚于出院日期 3 天 | 9 |
| `gb18030_rare_char` GB18030 生僻字 | 项目名称混入 龘 / 犇 / 骉 / 羴 / 猋 / 鱻 / 麤 / 龑 | 10 |
| `overlong_field` 超长字段 | 项目名称拼接至 140 字符 | 9 |
| `empty_value` 空值 | 单位与执行科室名称为空串 | 9 |

每批的具体计数在 `manifest.json` 的 `batches[].distortions` 与顶层 `distortions` 中；两者之和一致。

## 生成与清理

```bash
npm run gen:stress                       # 生成 20 批次 16000 行 + manifest.json
npm run gen:stress -- --batches 2 --rows 50 --seed 7   # 小规模调试（不覆盖默认规模时请配合 --out）
```

生成物约 9 MB 体积，可由 `npm run clean` 一并清理后重新生成；`README.md` 与生成脚本永远保留。
