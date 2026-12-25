# 真实运行截图（实测证据）

> 本目录是**实测证据**：每张图都来自真实渲染的界面或真实命令输出。视觉目标稿在 `docs/concepts/visual-target.md`，两者不混用。

- 采集命令：`npm run shot`（先跑金标准闸门：金标准闸门：precision 1.0000 / recall 1.0000 / F1 1.0000（阈值 0.9/0.9/0.9）→ 达标）
- 运行形态：本机 `node_modules/electron/dist` 未下载（外网超时），脚本用 Vite 开发服务器 + Chrome headless 采集真实渲染；界面与桌面壳共用同一份渲染进程代码（`src/ui/ConnectedApp`），数据走复用主进程 IPC handler 的 `/__ws__/invoke` 预览通道与真实 `WorkspaceService`，写回由本地协议替身应答（未连院内系统）。
- 预览库落在 `data/preview/`，首次打开时装配 `settlement_batch_001` 并确认前两条，主屏呈现「已确认 / 已装配 / 已拒判」混合状态。
- 原文另存：`evidence-export-snippet.txt`（CSV 片段）与 `writeback-receipt-output.txt`（写回回执输出）。

| 截图 | 视口 | 触发条件 / 运行命令 | 说明 |
|------|------|---------------------|------|
| `main-ready-1440.png` | 1440×900 | npm run dev 后访问 /，由 npm run shot 采集 | 主屏满数据（1440 档）：样例批次已装配，2 条已确认 / 3 条已装配 / 3 条已拒判 |
| `main-empty-1280.png` | 1280×800 | npm run dev 后访问 /?scenario=empty，由 npm run shot 采集 | 空态：无批次时给下一步动作「从 HIS 拉取」 |
| `main-error-1280.png` | 1280×800 | npm run dev 后访问 /?scenario=error，由 npm run shot 采集 | 错态：HIS 401 凭据失效，给错误码 + 怎么改 + 重新装配 |
| `main-loading-1280.png` | 1280×800 | npm run dev 后访问 /?scenario=loading，由 npm run shot 采集 | 加载态：读批次阶段骨架 + 进度文案，主操作禁用 |
| `main-ready-1024.png` | 1024×768 | npm run dev 后访问 /，由 npm run shot 采集 | 响应式 1024 档：三栏不塌，右栏收窄到 320px |
| `main-ready-960.png` | 960×700 | npm run dev 后访问 /，由 npm run shot 采集 | 响应式 960 档（低于最小宽度 1000）：折叠右栏，主表占满 |
| `evidence-export-snippet.png` | 1440×520 | npm run shot（内部先跑 npm run verify） | 真实导出的举证表 CSV 片段（out/charge-facts.csv 前 5 行） |
| `writeback-receipt-output.png` | 1440×640 | npm run shot（内部先跑 npm run verify） | 一条写回回执的真实终端输出（含 5 个回执号） |

## 复现步骤

```bash
npm run eval:gold        # 金标准回归：precision / recall / F1 达标才出图
npm run shot             # 起 Vite（若未起）→ Chrome headless 截 8 张到 docs/screenshots/ → 写本 README
```

## 对应验收口径

- 主屏满数据 / 空态 / 错态 / 加载态各 1 张，另加 1440 / 1024 / 960 三档视口验证布局不塌（960 档折叠右栏）。
- 另含真实导出的举证表片段与写回回执输出各 1 张。
- 截图前 `npm run eval:gold` 三数：precision 1.0000 / recall 1.0000 / F1 1.0000（60/60 精确匹配）。
