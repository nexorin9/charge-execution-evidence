# 医保费用执行举证

> 医保办把一批出院费用明细放进桌面窗口，当场拿到每笔钱对应哪一次诊疗执行的费用事实单；挂不上的当场标出缺哪份记录，人工逐条确认后一次幂等写回院内医保任务系统。

医保办每月要把一批出院费用明细核对成「这笔服务到底做没做」。现在靠翻纸质医嘱、护理记录和报告，一条费用行约 20 分钟；医保局退费问询时还要把同样的结论重写一遍。

本产品把这一段接管下来：**读费用明细 → 装配成带执行引用链的费用事实单 → 人工逐条确认 → 幂等写回院内医保任务系统 → 导出可带走的举证表**。每条结论都能点开看到依据条款与原始行号，挂不上的行直接告诉你缺哪份记录，不用再猜一次。

- 界面形态：Electron 桌面常驻托盘程序（三栏主屏），另有运维旁路 CLI 与一条命令无头验证入口。
- 数据形态：目录投递（xlsx / CSV / GB18030）、院内接口（医保平台结算清单 + HIS HTTP）、HIS Oracle 只读视图三种取数形态产出同一份内部结构。
- 确定性优先：规则表 R1–R14 + 四类费用 handler + 绑定六态状态机；模型只做候选排序，不可达时自动降级，任何路径都不能把事实单推进到「已确认 / 已写回」。

---

## 适用场景 / 目标岗位

| 岗位 | 什么时候用 | 得到什么 |
|------|------------|----------|
| 医保办结算岗 | 月度结算批次核对（周频 / 月频），一批几百行费用明细 | 每条费用行对应的执行事实单，带依据条款；挂不上的当场标出缺哪份记录 |
| 医保办审核岗 | 医保局退费 / 拒付问询答复（事件驱动） | 可直接带走的举证表：每行带原始行号，能点回源文件 |
| 临床科室执行岗 | 事实单被标「缺执行证据」后补录 | 一份具体到字段的补录清单（缺执行时间 / 缺术者 / 缺报告引用），不用反复电话核对 |

> 本产品只产出**可被引用的绑定事实与举证表**，不代改上报的结算清单，不做诊断或治疗建议，不自动签名。

---

## 能力要点

- **一条费用行当场找到对应执行**：按项目编码、执行科室、执行日期逐层收敛，命中的执行事实带麻醉起止时间、术者、护士、报告引用，不是只给一个项目名。
- **四类费用各走各自路径**：手术类（surgery）、检查检验类（lab / exam）、药品医嘱类（order / nursing）、按日计费类（visit 聚合派生），类别分派后由各自 handler 收敛候选并生成引用链。
- **按日计费不硬绑某一次执行**：床位费、护理费这类按日计费项目绑到住院期间聚合事实 `visit:<住院号>`，并核对「收费数量 ≤ 实际住院天数」，超出直接标出超了多少天。
- **挂不上的当场说清缺什么**：费用日期越出住院期间、执行科室对不上、找不到执行记录、候选同分并列、低置信度——每种情况都给出拒判原因码、具体到字段的补录清单与原文锚点，不写「未找到」。
- **每条结论都带原文锚点**：依据条款写到文件、文号、条款号与原文摘录；原始行号写成形如 `结算批次.xlsx#手术及操作#2`，点一下回读源文件那一行并逐字段比对（防伪复核）。
- **脏行不静默丢**：金额为空、费用行标识缺失这类行按行跳过并计数，写入 `out/rejected-rows.csv`，行数与失败计数始终对得上。
- **人工确认才推进状态**：六态绑定状态机（未装配 → 已装配 → 待人工确认 → 已确认 → 已写回，另加已拒判），非法迁移直接拦截并留审计记录，已确认未写回可撤回。
- **同批次重投不产生第二份**：导入按批次号与费用行标识幂等；写回带 `Idempotency-Key = sha256(批次号｜费用行标识)`，与确认人、时间戳、重试次数无关，重复投递、断点续跑、失败重试都不会多出一份绑定。
- **跨批次同一执行去重**：同一个 `execution_uid` 跨批次只装配一份事实单、记引用计数，证据变更只提示不改已确认绑定。
- **模型不可达不影响确定性结论**：模型仅对硬闸门通过的候选做排序，同分一律拒判；端点不可达时降级为「待人工确认 / 唯一候选待确认」，审计账记下模型名、端点主机、tokens、耗时、请求号与输入输出哈希。
- **PII 入模前拦截**：项目名等字段入模前按白名单过滤并扫描身份证 / 手机号 / 姓名 / 住院号 / 病案号 / 门诊号，命中即拒发；视图层对住院号引用统一掩码（`visit:V2***01`）。

---

## 界面预览

主屏一屏三栏：左栏批次列表（状态与行数），中栏费用事实单主表（每条费用行的绑定状态、执行事实标识、金额与依据），右栏引用链下钻面板（切面取值、执行引用链、拒判缺录清单、回执与写回重试），顶部工具栏是装配 / 确认 / 写回 / 导出与操作反馈。

![主屏满数据（1440×900）](docs/screenshots/main-ready-1440.png)

| 截图 | 视口 | 触发条件 | 看什么 |
|------|------|----------|--------|
| `docs/screenshots/main-ready-1440.png` | 1440×900 | `/` | 满数据：样例批次已装配，2 条已确认 / 3 条已装配 / 3 条已拒判，右栏显示选中行的引用链与拒判清单 |
| `docs/screenshots/main-empty-1280.png` | 1280×800 | `/?scenario=empty` | 空态：无批次时给下一步动作「把批次文件放进 settlement-inbox/ 或从 HIS 拉取」 |
| `docs/screenshots/main-error-1280.png` | 1280×800 | `/?scenario=error` | 错态：HIS 返回 401 凭据失效，给错误码 + 怎么改 + 重新装配入口 |
| `docs/screenshots/main-loading-1280.png` | 1280×800 | `/?scenario=loading` | 加载态：读批次阶段骨架 + 进度文案，主操作禁用 |
| `docs/screenshots/main-ready-1024.png` | 1024×768 | `/` | 响应式 1024 档：三栏不塌，右栏收窄到 320px |
| `docs/screenshots/main-ready-960.png` | 960×700 | `/` | 响应式 960 档（低于最小宽度 1000）：折叠右栏，主表占满 |
| `docs/screenshots/evidence-export-snippet.png` | 1440×520 | `npm run shot` | 真实导出的举证表 CSV 片段（`out/charge-facts.csv` 前 5 行） |
| `docs/screenshots/writeback-receipt-output.png` | 1440×640 | `npm run shot` | 一条写回回执的真实终端输出（5 个回执号） |

空态、错态与加载态：

![空态](docs/screenshots/main-empty-1280.png)

![错态：HIS 401 凭据失效](docs/screenshots/main-error-1280.png)

![加载态：读批次骨架](docs/screenshots/main-loading-1280.png)

响应式两档（1024 收窄右栏 / 960 折叠右栏）：

![1024 档](docs/screenshots/main-ready-1024.png)

![960 档](docs/screenshots/main-ready-960.png)

> 采集方式与逐张命令见 `docs/screenshots/README.md`。八张图均为真实渲染 / 真实命令输出，视觉目标稿在 `docs/concepts/visual-target.md`，两者不混用。

---

## 快速开始

### 依赖

- **Node.js ≥ 22.5**（使用内置 `node:sqlite`，不依赖原生 SQLite 编译；实测 Node v22.23.4）
- **npm ≥ 10**
- 操作系统：Windows / macOS / Linux 均可跑测试与 CLI；桌面窗口与托盘以 Windows 为主，macOS / Linux 打包目标已写入 `electron-builder.yml`
- 桌面窗口需要 Electron 运行时（`npm install` 时由 `electron` 包下载二进制）；打安装包需要 `electron-builder`（`npm run pack` 时使用）
- 截图脚本 `npm run shot` 需要本机 Chrome（自动探测常见安装路径，或设 `CHROME_PATH` 环境变量）

### 安装

```bash
cd charge-execution-evidence
npm install
```

> 零配置即可用仓内脱敏样例跑通全部验证命令。`.env.example` 只是**键名与默认值清单**（12 个凭据位分四组），程序不自动读取 `.env`，凭据一律从进程环境变量读取。
>
> 若所在网络访问不了 GitHub（Electron 安装脚本会去下载运行时二进制并超时），用 `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci` 先跳过二进制下载：测试、CLI、`npm run build` 与浏览器内界面联调都不需要它，只有拉起真实桌面窗口 `npm run dev:electron` 时才需要（联网后执行 `node node_modules/electron/install.js` 补下）。

### 启动桌面应用与第一次装配

开发态需要两个终端（主进程开发态加载 Vite 开发服务器 `http://localhost:5180`）：

```bash
# 终端 A：起渲染层开发服务器
npm run dev

# 终端 B：打包主进程（esbuild → dist/main）并拉起 Electron 窗口
npm run dev:electron
```

窗口出现后：左栏是批次列表，中栏是费用事实单主表，右栏是引用链下钻面板；首次启动没有批次时主屏是空态，托盘出现蓝色盾形对勾图标。

把一个批次放进投递目录再装配（也可用托盘菜单「立即装配当前批次」）：

```bash
mkdir -p settlement-inbox/settlement_batch_002
cp tests/samples/settlement_batch_002.csv settlement-inbox/settlement_batch_002/
# 约 0.3 秒防抖后自动装配；或在窗口点「装配本批次」，或：
npm run cli -- batch run --batch settlement_batch_002
```

> 装好的桌面程序不需要 Node.js 与源码：安装包来源、安装步骤、落盘位置、升级与卸载见 **`docs/install.md`**。

### 一条命令全链路验证（无头）

```bash
npm run verify
```

从干净状态走完「投递样例 → 装配 → 人工确认 → 幂等写回（本地协议替身）→ 导出举证表」，并落盘 `out/charge-facts.csv`、`out/rejected-rows.csv`、`out/evidence-settlement_batch_001.csv`。实测输出：

```text
验收批次：settlement_batch_001（从干净状态一条命令跑完）
  1. 读样例 / 列批次：投递目录发现 1 个批次；样例 settlement_batch_001.xlsx 已放入 …/settlement-inbox/settlement_batch_001
  2. 装配费用事实单：费用行 8 条 → 已装配 5 · 待人工确认 0 · 已拒判 3；跳过脏行 2；耗时 839ms
  3. 人工确认：确认 5 条（CL-0001、CL-0002、CL-0003、CL-0004、CL-0005）
  4. 幂等写回（本地协议替身）：成功 5 · 失败 0 · 端点 ins-task.verify.local（替身应答，未连真实院内系统）
  5. 导出举证表：evidence-settlement_batch_001.csv（8 行 · 列 11 个）
  6. 落盘：out/charge-facts.csv（8 行）· out/rejected-rows.csv（2 行）· evidence-settlement_batch_001.csv
回执号：WB-settlement_batch_001-CL-0001、…、WB-settlement_batch_001-CL-0005
状态汇总：已写回 5 · 已确认 0 · 已装配 0 · 已拒判 3 · 回执 5 · 金额合计 12404.50
结论：通过（装配 → 确认 → 写回 → 导出 全链路走通）
```

### 构建、打包与清理

```bash
npm run build            # tsc 类型检查 + esbuild 主进程 → dist/main + vite 构建渲染层 → dist/renderer
npm run pack             # electron-builder --config electron-builder.yml → dist/installers/（需打包机联网安装 electron-builder 与 Electron 二进制）
npm run clean -- --dry-run   # 预览会删哪些运行期产物
npm run clean            # 清理 out/ data/ logs/ dist/ settlement-inbox/ .cache/ coverage/ *.log *.tmp 与 tests/stress 生成物
npm run clean -- --deep  # 额外清理 node_modules（发布前用）
```

打包配置见 `electron-builder.yml`（Windows NSIS、macOS DMG、Linux AppImage / deb；应用图标 `assets/icon.png`，托盘图标 `assets/tray.png`），院内安装、升级与卸载步骤见 **`docs/install.md`**。

### 配置

程序读取**进程环境变量**（Windows 用 `setx` / 启动脚本 set；Linux、macOS 用 `export`）。下表是 12 个凭据 / 端点位，留空即对应能力不可用并给出明确提示，不会用空值冒充已配置：

| 分组 | 环境变量 | 默认值 | 未配置时行为 |
|------|----------|--------|--------------|
| 取数 · 正式接口 | `NHSA_API_BASE_URL` / `NHSA_API_TOKEN` | 空 | 医保平台结算清单接口不可用，报 `E_CONFIG_MISSING` |
| 取数 · 正式接口 | `HIS_API_BASE_URL` / `HIS_API_TOKEN` | 空 | HIS HTTP 接口不可用，报 `E_CONFIG_MISSING` |
| 取数 · 正式接口 | `NHSA_API_VERSION` | `XJ-K01-2021` | 报文版本与此不一致时报 `E_VERSION_MISMATCH` |
| 取数 · 只读视图 | `HIS_DB_USER` / `HIS_DB_PASSWORD` / `HIS_DB_CONNECT_STRING` | 空 | Oracle 只读视图来源不可用，`doctor` 给出缺少项 |
| 写回 · 任务系统 | `INS_TASK_BASE_URL` / `INS_TASK_TOKEN` | 空 | 写回报 `E_CONFIG_MISSING`，已确认结论仍留在本地台账，可稍后重试 |
| 模型网关（可选） | `MODEL_BASE_URL` / `MODEL_API_KEY` / `MODEL_MODEL` | 空 | 自动走确定性降级，不产出「已确认 / 已写回」 |

运行参数（均可选）：

| 环境变量 | 默认值 | 说明 |
|----------|--------|------|
| `CHARGE_INBOX_DIR` | `./settlement-inbox` | 批次投递目录，按批次号分子目录 |
| `CHARGE_OUT_DIR` | `./out` | 举证表、事实单与失败行的落盘目录 |
| `CHARGE_DATA_DIR` | `./data` | SQLite 库与状态数据目录 |
| `CHARGE_LOG_DIR` | `./logs` | 日志目录 |
| `CHARGE_DB_PATH` | `<data>/charge-evidence.sqlite` | 数据库文件路径 |
| `CHARGE_PULL_INTERVAL_MS` | `300000` | 定时从 HIS 拉取未结批次的周期（毫秒） |
| `CHARGE_ENABLE_SCHEDULED_PULL` | `0` | 是否开启定时拉取（`1` 开启） |
| `NHSA_TIMEOUT_MS` / `HIS_TIMEOUT_MS` / `INS_TASK_TIMEOUT_MS` / `MODEL_TIMEOUT_MS` | `8000` | 各客户端超时 |
| `MODEL_MAX_RETRIES` | `1` | 模型调用重试次数（0–5） |
| `MODEL_TEMPLATE_VERSION` | `rank-v2` | 提示模板版本（进审计账，可回放） |
| `CHARGE_START_MINIMIZED` | 空 | 设为 `1` 时打包态启动即最小化到托盘 |

---

## 命令与接口说明

### 主命令速查

| 命令 | 用途 | 关键参数 / 产物 |
|------|------|-----------------|
| `npm run dev` | 起渲染层 Vite 开发服务器 | `http://localhost:5180`，`?scenario=empty\|error\|loading` 可看三态 |
| `npm run dev:electron` | 打包主进程并拉起 Electron 窗口 | 需先起 `npm run dev` |
| `npm run verify` | 干净状态全链路验收 | `out/charge-facts.csv`、`out/rejected-rows.csv`、`out/evidence-settlement_batch_001.csv` |
| `npm run slice -- --batch <批次号>` | 装配一个批次并落事实单 | `--inbox` / `--out` 可覆盖目录 |
| `npm run cli -- doctor` | 环境与凭据体检 | 逐项结论 + 建议动作；`--write-docs` 同步 `docs/errors.md` |
| `npm run cli -- batch run --batch <批次号>` | 无头跑批：装配 → 事实单 → 举证表 | `--no-export` 可跳过导出 |
| `npm run cli -- export --batch <批次号>` | 导出举证表 CSV | `--stdout` 直接打印 CSV |
| `npm test` | 串行全量回归（单个 fork 顺序执行） | 当前 49 个测试文件 / 367 条用例 |
| `npm run build` | 类型检查 + 主进程打包 + 渲染层构建 | `dist/main/index.js`、`dist/main/preload.cjs`、`dist/renderer/` |
| `npm run pack` | 打桌面安装包 | 产物到 `dist/installers/`（打包机联网执行） |
| `npm run shot` | 金标准闸门 + Chrome headless 实拍 8 张截图 | 写入 `docs/screenshots/` 与 `docs/screenshots/README.md` |
| `npm run eval:gold` | 金标准评估（60 例） | `reports/gold-matrix.json` / `.md` |
| `npm run gold -- --stats` | 金标准夹具分布 | 正 30 / 负 30 / 总 60 |
| `npm run basis -- --check` | 规则表 R1–R14 依据锚点自检 | 覆盖率 100%、缺依据 0 |
| `npm run snapshot:assembler` | 四类 handler 装配快照 | `reports/assembler-snapshots.json` / `.md` |
| `npm run compare:baseline` | 弱键拼接基线 vs 本产品对拍 | `reports/baseline-compare.json` / `.md` |
| `npm run compare:degrade` | 模型可达 / 不可达降级对拍 | `reports/degrade-compare.json` / `.md` |
| `npm run benchmark` | 800 行批次逐行耗时与内存基准 | `reports/benchmark.json` / `.md` |
| `npm run fetch:official` | 抓取 / 降级官方式样与案例集 | `tests/samples/official/manifest.json`（`--offline`、`--check`） |
| `npm run gen:stress` | 生成 20 批合成压力集 | `tests/stress/batch_001..020.json` + `manifest.json` |
| `npm run scan:pii` | 模型入模 PII 白名单端到端扫描 | 6 条含患者标识样例全部拒发、审计无明文 |
| `npm run scan:secrets` | 全仓硬编码密钥扫描 | 0 命中，显式豁免 7 处合成占位串 |
| `npm run make:sample` | 重新生成真实形态样例夹具 | `tests/samples/settlement_batch_001.xlsx` / `_002.csv` |
| `npm run replay -- --batch <批次号>` | 按批次重放绑定与写回链 | 重放前后库内行数不变，口径差异可逐条定位 |
| `npm run clean` | 清理运行期产物 | `--dry-run` 预览，`--deep` 连 `node_modules` 一起清 |

### 运维旁路 CLI（doctor / batch run / export）

CLI 只作运维、排障与无头跑批入口，不是日常主入口；退出码 `0` 成功、`1` 业务失败、`2` 参数错误。

```bash
npm run cli -- doctor
npm run cli -- batch run --batch settlement_batch_001
npm run cli -- export --batch settlement_batch_001
```

`npm run cli -- doctor` 实测摘要（凭据只报「已配置 / 未配置」，绝不打印值）：

```text
[通过] 投递目录 / 导出目录 / 数据目录 / 日志目录
[通过] SQLite schema：版本 v2（data/charge-evidence.sqlite）
[提示] 凭据 NHSA_API_TOKEN：未配置 · 医保信息平台医药机构接口令牌；未配置时正式接口取数报 E_CONFIG_MISSING
…（12 个凭据位逐项）…
[通过] 配置项：默认值与覆盖项均合法
[通过] 磁盘空间：导出目录可用 419192.9 MB
[通过] 脱敏样例：tests/samples/settlement_batch_001.xlsx 在位
[通过] 内核能力：R1–R14 规则表 / 四类 handler / 六态状态机 / 幂等写回客户端就绪
结论：本机可离线跑通「读样例 → 装配 → 事实单 → 导出举证表」；院内正式接口 / 写回 / 模型需按上方提示配置环境变量。
```

### IPC 通道（渲染层 ↔ 主进程）

渲染层不直接碰文件系统与数据库，只通过 `window.evidenceAPI.invoke(channel, payload)` 走预加载桥；15 个通道定义在 `src/shared/contracts.ts`，响应中不含任何凭据字段：

| 通道 | 用途 |
|------|------|
| `batches:list` | 列出投递目录与库内批次（行数、状态计数、金额合计） |
| `batch:assemble` | 装配指定批次（导入 → 判定 → 落库，重复导入幂等） |
| `facts:list` | 主表分页读取费用事实单（单页最多 200 行） |
| `facts:slices` | 右栏切面取值：引用链各字段 + 缺失标记 + 借据占位 |
| `fact:confirm` | 单条人工确认（仅已装配 / 待人工确认可确认） |
| `fact:confirm-batch` | 批量确认本批次可确认行 |
| `fact:writeback` | 幂等写回（单条或批量，返回回执号或失败原因） |
| `fact:withdraw` | 撤回已确认但未写回的绑定（回已装配） |
| `evidence:export` | 导出举证表 CSV（11 列，含复核标记） |
| `rejections:list` | 拒判原因分组统计与逐条清单 |
| `runtime:summary` | 运行状态：落盘路径、schema 版本、写回 / 模型配置状态 |
| `settings:info` | 设置信息：凭据键是否已配置、默认目录、版本 |
| `source:row` | 按 `source_row_ref` 回读源文件原始行并逐字段复核 |
| `audit:list` | 只增不改审计账查询（按批次 / 事件类型） |
| `receipts:list` | 写回回执查询（状态、回执号、失败原因） |

### 接口端点与写回协议

| 方向 | 方法与路径 | 对端 | 鉴权 / 幂等 | 本轮验证方式 |
|------|------------|------|-------------|--------------|
| 取数 | `GET {NHSA_API_BASE_URL}/api/v1/settlement-lists?batch_no=` | 医保信息平台结算清单接口（`XJ-K01-2021`） | `Authorization: Bearer $NHSA_API_TOKEN` | `tests/adapters.http.test.ts`（打桩 fetch） |
| 取数 | `GET {HIS_API_BASE_URL}/api/v1/charge-detail`、`/execution-record`、`/visit`（并发） | 本院 HIS HTTP 接口 | `Authorization: Bearer $HIS_API_TOKEN` | 同上 |
| 取数 | 只读视图 `v_mip_charge_detail` / `v_mip_execution_record` / `v_mip_visit` | HIS Oracle 只读账号 | 连接串 / 账号密码 / 口令均走环境变量 | `tests/adapters.db.test.ts`（本地替身执行器） |
| 写回 | `POST {INS_TASK_BASE_URL}/api/v1/charge-fact-bindings` | 院内医保任务系统 | `Authorization: Bearer $INS_TASK_TOKEN`；`Idempotency-Key: sha256(batch_no｜charge_line_id)` | `tests/writeback.client.test.ts` + `npm run verify` 本地协议替身 |

写回请求体（`ChargeFactBinding`）：`batch_no`、`charge_line_id`、`execution_uid`、`evidence_refs[]`（引用链文本）、`basis_clause`、`confirmed_by`、`confirmed_at`。幂等键只由批次号与费用行标识决定，重试、换确认人、换时间戳都不会改变键值；401 / 403 不重试，网络失败按 2 倍指数退避（封顶 10 倍间隔）。

### 错误与降级

全部 17 类错误码及其分类、用户文案、建议动作、可重试标记见 `docs/errors.md`（由 `src/adapters/errors.ts` 的 `errorMatrixMarkdown()` 生成，与文档同步有测试守护）。摘录高频场景：

| 场景 | 错误码 | 表现 | 处理方式 |
|------|--------|------|----------|
| 批次目录未就绪或没有文件 | `E_DIR_NOT_READY` | 空态 + 下一步动作 | 把 xlsx / CSV 放进 `settlement-inbox/<批次号>/` 再装配 |
| 接口连不上 / 超时 | `E_CONNECT_FAILED` | 错态给「检查网络与端点地址后重试」 | 可重试；定时拉取按退避重试 |
| HIS / 医保平台 401 | `E_HTTP_401` | 错态给「去设置更新对应令牌后重启」 | 不重试；已装配数据不丢 |
| 缺必填列 | `E_MISSING_COLUMN` | 列出缺哪些列 | 按提示补列后重投；不猜列名、不静默补空 |
| 表头识别不出 | `E_MULTI_HEADER` / `E_HEADER_NOT_FOUND` | 提示至少一行需含 3 个以上已知列名 | 核对导出文件列名 |
| 合并单元格 | `E_MERGED_CELL` | 警告：已按向下填充策略读取 | 若列值错位，取消合并后重新导出 |
| 行级脏数据（金额空、标识缺） | `E_DIRTY_ROW` | 该行跳过并计数，写入 `out/rejected-rows.csv` | 按行号回查补录；失败行随导出件一起交出 |
| 编码无法解码 | `E_ENCODING_ERROR` | 明确报哪段内容不能按声明编码解码 | 确认为 UTF-8 / GB18030 / GBK；生僻字按 GB18030 自动解码 |
| 视图字段改名 / 权限不足 | `E_COLUMN_RENAMED` / `E_DB_PERMISSION` | 提示期望列名或所需的 SELECT 授权 | 按提示改视图别名或联系信息科授权 |
| 写回凭据缺失 | `E_CONFIG_MISSING` | 右栏写回失败卡 + 重试入口 | 配 `INS_TASK_BASE_URL` / `INS_TASK_TOKEN` 后点「重试写回」 |
| 模型端点不可达 | 降级（不报错） | 候选改判「待人工确认」，界面显示降级提示 | 配置模型后重跑候选排序；硬闸门结论不受影响 |

---

## 对接现有系统

### 三种取数形态

| 形态 | 对端与协议 | 凭据来源 | 本轮落地与验证 |
|------|------------|----------|----------------|
| 正式接口 | 医保平台结算清单（`XJ-K01-2021`）+ HIS HTTP（三个端点并发） | `NHSA_API_BASE_URL` / `NHSA_API_TOKEN`、`HIS_API_BASE_URL` / `HIS_API_TOKEN` | 适配器与字段映射已实现；正常报文与 401 / 403 / 超时 / 版本不匹配 / 字段缺失等失败路径用打桩 fetch 验证，**未连真实院内接口** |
| 数据库只读视图 | 本院 HIS 只读视图 `v_mip_charge_detail` / `v_mip_execution_record` / `v_mip_visit` | `HIS_DB_USER` / `HIS_DB_PASSWORD` / `HIS_DB_CONNECT_STRING` | 视图契约、字段改名检测、权限错误翻译、GBK 解码已实现并用本地替身执行器验证，**未连真实 Oracle** |
| 目录投递 | `settlement-inbox/<批次号>/` 下的 xlsx / CSV（UTF-8 或 GB18030） | 无（本地目录） | **已全链路实跑**：多表头、合并单元格、缺列、GB18030 生僻字、脏行跳过并计数 |

三形态共用 `src/adapters/field-registry.ts` 的字段映射与 `src/adapters/ports.ts` 的端口契约，产出同一份内部结构（`ChargeLine` / `ExecutionRecord` / `VisitFact`）；一致性校验用同一份样例对三形态逐字段比对并输出差异表（`tests/adapters.conformance.test.ts` 断言逐字段相等、篡改任一字段即进差异表）。

### 写回协议与幂等键

- 写回目标固定为院内医保任务系统：`POST {INS_TASK_BASE_URL}/api/v1/charge-fact-bindings`，令牌为 `Authorization: Bearer $INS_TASK_TOKEN`。
- 请求体为 `ChargeFactBinding`（见上节），请求头带 `Idempotency-Key = sha256(batch_no + "｜" + charge_line_id)`；同一批次同一费用行无论调用多少次，键值字节一致。
- 回执状态机：`提交中 → 已受理 → 已完成`，失败进 `失败` 并可退避重试；失败重试时先回到提交中再受理，不允许从失败直接跳到完成。回执原文与失败原因保留在库中，主屏右栏显示回执号或重试入口。
- 审计账只增不改：装配、确认、撤回、写回请求、回执、降级晋升等事件逐条落库，不提供更新与删除接口；导出前可回放校验。

### 替身边界（本轮未实连的部分）

本轮执行环境无院内网络与真实凭据，**凡对外网络端点一律用协议替身验证**，替身与被测代码之间只替换传输层：

| 依赖 | 本轮实际状态 | 已做的验证 | 接真时需要做的 |
|------|--------------|------------|----------------|
| 院内医保任务系统写回端点 | 未实连 | `npm run verify` 用本地替身应答（端点 `ins-task.verify.local`，按请求体返回 `WB-<批次>-<费用行>`）；幂等键、重试、回执状态机在单测覆盖 | 配 `INS_TASK_BASE_URL` / `INS_TASK_TOKEN`，同一 `WritebackClient` 直接切真端点 |
| 医保平台结算清单接口与 HIS HTTP | 未实连 | 打桩 fetch：正常报文映射、401 / 403 / 超时 / 非 JSON / 业务码失败 / 版本不匹配 / 字段缺失 | 配 `NHSA_*` / `HIS_*`；按院内实际字段别名维护 `field-registry.ts` |
| HIS Oracle 只读视图 | 未实连 | 本地替身执行器：三视图取回、字段改名、权限不足、视图不存在、GBK 解码 | 安装 Oracle 驱动并在 `createOracleExecutor` 注入，配 `HIS_DB_*` |
| 模型网关（OpenAI-compatible） | 未连真实模型 | 本地协议替身：成功路径、四条降级路径、同分拒判、审计账、PII 拒绝发送、模板版本回放 | 配 `MODEL_BASE_URL` / `MODEL_API_KEY` / `MODEL_MODEL`，不配则保持确定性降级 |
| Electron 运行时二进制 | `node_modules/electron/dist` 未下载（外网超时） | `npm run build` 产出 `dist/main/index.js`（esbuild 打包）与 `dist/renderer/`；主进程接线、托盘菜单、目录监听、拉取退避用替身测试；界面用 Vite 开发服务器 + 同源 IPC 复用 + Chrome headless 实拍 | 联网执行 `node node_modules/electron/install.js` 后 `npm run dev:electron` |
| electron-builder | 未安装 | `electron-builder.yml` 写好三平台目标与图标；`docs/install.md` 覆盖安装 / 配置 / 验证 / 升级 / 卸载 | 打包机联网 `npm install -D electron-builder` 后 `npm run pack` |
| `domain/` 规范原文 | 本轮断链（可达 0/5） | 依据条款按 `spec.md §4` 内联在规则表中，`npm run basis -- --check` 覆盖率 100% | 把规范原文放回 `domain/` 后按文件逐条复核 |

---

## 典型场景

### 场景 1：医保办结算岗核对一批出院费用

1. 医保平台或信息科把批次文件放进投递目录 `settlement-inbox/<批次号>/`（或由「从 HIS 拉取」定时入库）。
2. 应用自动装配（或点「装配本批次」）：读费用明细 → 逐行收敛执行事实 → 落费用事实单。
3. 主表逐行看「执行事实标识 / 依据条款 / 原始行号」；右栏看引用链切面（费用行 → 执行事实 → 报告）与拒判缺录清单。
4. 勾选已装配行点「确认所选」，状态变绿「已确认」；标「已拒判」的行把缺录清单转给临床科室。

```bash
npm run cli -- batch run --batch settlement_batch_001
# 批次 settlement_batch_001 装配完成（来源：file-drop，耗时 … ms）
# 费用行 8 · 已装配 5 · 待人工确认 0 · 已拒判 3 · 失败行 2（已确认 / 已写回过的行保持原状态）
# 拒判分布：按日计费数量超出实际住院天数 1 / 无对应执行记录 1 / 费用日期越出住院期间 1
```

### 场景 2：医保局退费问询，要一份能交出去的举证表

1. 选定批次并确认、写回（写回失败的保留重试入口，不回滚已确认结论）。
2. 点「导出举证表」，得到 `out/evidence-<批次号>.csv`（11 列：费用行标识、项目名称、金额、执行事实标识、执行时间、执行科室、责任人、依据条款、原始行号、复核标记、绑定状态）。
3. 每行 `source_row_ref` 可回读源文件原始行并逐字段比对（复核标记 `reverified`）；按原始行号回查源文件，逐条核对后附上回复。

```bash
npm run cli -- export --batch settlement_batch_001
# 已导出举证表：out/evidence-settlement_batch_001.csv
# 行数 8 · 列 charge_line_id, item_name, amount, execution_uid, exec_time, exec_dept, responsible, basis_clause, source_row_ref, reverified, bind_state
```

### 场景 3：临床科室补录缺的那份执行记录

1. 事实单标「已拒判」，`missing_records` 写明缺哪一类记录（缺执行记录 / 执行科室不一致 / 数量超住院天数 / 缺住院登记）。
2. 科室补录后把更正后的文件重新投入同一批次目录：重复投递不会产生第二份事实单或第二份绑定；文件内容变更会触发人工确认，不静默覆盖已确认结论。
3. 断点续跑与一次跑完结果逐行一致。

```bash
grep '已拒判' out/charge-facts.csv | cut -d, -f1,14,21   # 哪些行没挂上（id / 状态 / 缺什么）
```

### 场景 4：模型候选排序不可达时的降级

1. 配置了模型端点时，模型只对硬闸门通过的候选做排序，输出只能把结论推进到「待人工确认」；同分候选一律拒判并列出完整候选清单。
2. 模型端点不可达 / 超时 / 401：自动降级为「待人工确认 / 唯一候选待确认」，硬闸门结论（拒判）数量不变，界面上以 toast 与降级提示告知，不静默假装模型成功。
3. 模型调用前 PII 扫描命中即拒发，审计账只记哈希与元数据。

```bash
npm run compare:degrade   # 可达 / 不可达逐条对拍，越权计数 0
npm run scan:pii          # 6 条含患者标识样例全部拒发，审计账明文命中 0
```

---

## 输出样例

### 费用事实单（`out/charge-facts.csv`）

21 列：`charge_line_id, batch_no, visit_no, item_code, item_name, amount, quantity, unit, charge_date, dept_code, dept_name, category, execution_uid, bind_state, confidence, matched_by, is_derived, evidence_refs, basis_clause, source_row_ref, missing_records`。首行（`npm run verify` 实跑产物，`evidence_refs` 与 `basis_clause` 中间以 ` … ` 省略）：

```csv
charge_line_id,batch_no,visit_no,item_code,item_name,amount,quantity,unit,charge_date,dept_code,dept_name,category,execution_uid,bind_state,confidence,matched_by,is_derived,evidence_refs,basis_clause,source_row_ref,missing_records
CL-0001,settlement_batch_001,V2024110001,330103001,腹腔镜胆囊切除术,4200.00,1,次,2024-11-05,0301,普外科,手术类,LS2024110001｜1,已写回,1,rule:R4,否,费用行:CL-0001@settlement_batch_001.xlsx#医疗费用明细#4 | 执行事实:LS2024110001｜1@settlement_batch_001.xlsx#手术及操作#2 | 报告:手术记录:OP-20241105-001@settlement_batch_001.xlsx#手术及操作#2,domain/rules/医保违规负面清单.md｜文号 国务院令第735号（医疗保障基金使用监督管理条例）｜条款 §4 智能审核规则条目 第 6 条｜原文「费用日期不在住院期间：费用发生日期超出住院日期范围，或一次性补传费用明细」； … ,settlement_batch_001.xlsx#医疗费用明细#4,
```

拒判行同样出现在事实单里，并写明缺什么（`execution_uid` 为空，`missing_records` 给出超出天数；界面视图层另把住院号引用掩码为 `V2***01`）：

```csv
CL-0006,settlement_batch_001,V2024110001,310103001,护理费,650.00,13,天,2024-11-09,0301,普外科,按日计费类,,已拒判,0,rule:R3,否,费用行:CL-0006@settlement_batch_001.xlsx#医疗费用明细#9 | 住院事实:visit:V2024110001@settlement_batch_001.xlsx#住院登记#2,domain/rules/医保违规负面清单.md｜文号 国务院令第735号（医疗保障基金使用监督管理条例）｜条款 §3.3 重复收费 / 超标准收费 / 分解项目收费｜原文「按日计费项目收费数量大于实际住院天数」,settlement_batch_001.xlsx#医疗费用明细#9,按日计费数量核对：收费 13 天，实际住院 11 天，超出 2 天
```

### 举证表（`out/evidence-<批次号>.csv`）

11 列，逐行带 `source_row_ref` 与复核标记 `reverified`：

```csv
charge_line_id,item_name,amount,execution_uid,exec_time,exec_dept,responsible,basis_clause,source_row_ref,reverified,bind_state
CL-0001,腹腔镜胆囊切除术,4200.00,LS2024110001｜1,手术执行 · 术者 术者甲 · 麻醉 2024-11-05 09:10~2024-11-05 11:40,普外科（0301）,术者甲,domain/rules/医保违规负面清单.md｜文号 …｜条款 §4 …；…,settlement_batch_001.xlsx#医疗费用明细#4,true,已写回
CL-0002,血常规检查,35.00,LS2024110001｜2,化验执行 · 编码 310101001 · 血常规检查,检验科（0302）,未填,domain/rules/医保违规负面清单.md｜文号 …｜条款 §4 …；…,settlement_batch_001.xlsx#医疗费用明细#5,true,已写回
```

### 失败行（`out/rejected-rows.csv`）

脏行不静默丢，行号、原因与原始文本一并落盘：

```csv
sheet,row_number,reason,source_row_ref,raw
医疗费用明细,12,金额不是数值：「」,settlement_batch_001.xlsx#医疗费用明细#12,CL-0009 | V2024110001 | LS2024110001 | 310104001 | 输血费 | 1 | 次 |  | 2024-11-06 | 0301 | 普外科 | 手术类
医疗费用明细,13,缺少必填字段：费用行标识,settlement_batch_001.xlsx#医疗费用明细#13, | V2024110001 | LS2024110001 | 310105001 | 会诊费 | 1 | 次 | 50 | 2024-11-07 | 0301 | 普外科 | 药品医嘱类
```

### 终端运行输出

`npm run slice -- --batch settlement_batch_001` 的摘要形如：

```text
批次      : settlement_batch_001
源文件    : …/settlement-inbox/settlement_batch_001/settlement_batch_001.xlsx（投递目录 …/settlement-inbox/settlement_batch_001）
编码      : utf-8(内嵌)
读入      : 费用行 8 / 执行记录 4 / 住院登记 2
装配      : 已装配 5（其中按日计费派生 1）/ 已拒判 3
失败行    : 2（见 …/out/rejected-rows.csv）
举证表    : …/out/charge-facts.csv（8 行）
  表「医疗费用明细」角色=charges 表头行=3 数据行=10
  表「手术及操作」角色=executions 表头行=1 数据行=4
  表「住院登记」角色=visits 表头行=1 数据行=2
```

---

## 概念 / 实测对照

### 视觉目标

视觉目标卡见 `docs/concepts/visual-target.md`（结构化卡片：起始态 / 首个可用瞬间 / 成形态三态与配色、字号、栅格约束）。**本环境不具备图像生成能力，因此不伪造概念图**；设计系统口径与令牌见 `docs/DESIGN.md` 与 `design-system/default/`（`tokens.css` 是唯一允许出现裸色值与裸字号的文件，`semantic.css` 与组件层一律 `var()` 引用，`tokens.test.ts` 自检）。

设计基调：**一屏一张主表**——左侧批次栏、中间费用事实单主表、右侧引用链下钻面板；四个语义色区分状态（已确认绿 / 待人工确认琥珀 / 无执行证据红 / 已写回蓝），其余一律灰阶；图标统一 Lucide，不用 emoji 当图标；状态标签同时用颜色 + 文字 + 图标三重表达。

### 实测截图（本仓库真实渲染）

`docs/screenshots/` 下 8 张图全部来自真实渲染与真实命令输出（采集脚本 `scripts/screenshot.ts` 先过金标准闸门再截图）：

```bash
npm run eval:gold   # 三数达标才出图：precision 1.0000 / recall 1.0000 / F1 1.0000
npm run shot        # 起 Vite（若未起）→ Chrome headless 截 8 张 → 重写 docs/screenshots/README.md
```

采集链路：`scripts/preview-plugin.ts` 在 Vite 开发服务器上挂 `/__ws__/invoke`，把渲染层的请求转给真实的 `registerIpcHandlers` + 真实 `WorkspaceService`（预览库 `data/preview/`，写回由本地协议替身应答）；生产构建里不包含这条预览通道，渲染层直接走 `window.evidenceAPI`。

---

## 架构与数据流

```text
┌───────────────────────────── 取数三形态（同一内部结构）─────────────────────────────┐
│  目录投递 xlsx/CSV/GB18030     医保平台结算清单 + HIS HTTP       HIS Oracle 只读视图  │
│  src/adapters/file-drop        src/adapters/http-api             src/adapters/db-view │
│        │                              │                                │              │
│        └──────────────┬───────────────┴────────────────┬───────────────┘              │
│                       ▼                                ▼                              │
│           字段映射注册表 field-registry.ts   端口契约 ports.ts   错误矩阵 errors.ts     │
│                       │                                                               │
│                       ▼   统一内部结构：ChargeLine / ExecutionRecord / VisitFact        │
│  ┌────────────────────┴──────────── 装配内核 src/core ────────────────────────────┐   │
│  │  类别分派 → 四类 handler（surgery / exam+lab / order+nursing / daily）           │   │
│  │  规则求值引擎 R1–R14 → 硬闸门 + 语义×时间邻近打分 + 拒判原因码 + 依据锚点回填      │   │
│  │  模型候选排序（可选，仅硬闸门之上）→ 不可达降级；同分一律拒判                      │   │
│  │  切面取值 slices / 原始行号回读复核 reverify / 跨批次去重 multibatch / 排序        │   │
│  └───────────────────────────┬─────────────────────────────────────────────────────┘   │
│                              ▼                                                         │
│         费用事实单 ChargeFact（带 execution_uid / evidence_refs / basis_clause /        │
│                               source_row_ref / missing_records）                       │
│       ┌──────────────────────┼─────────────────────────┐                               │
│       ▼                      ▼                         ▼                               │
│  人工逐条确认            拒判行（缺哪份记录）         SQLite 六表（批次 / 费用行 /       │
│  六态状态机              拒判原因分桶 + 缺录清单        绑定 / 回执 / 写回 / 审计）      │
│       │                      │                         │                               │
│       ▼                      ▼                         ▼                               │
│  幂等写回客户端          导出失败行 / 证清单         只增审计账 + 事件广播 + 回放        │
│  Idempotency-Key → 院内医保任务系统（POST /api/v1/charge-fact-bindings）                │
│       │                                                                                │
│       ▼                                                                                │
│  out/charge-facts.csv · out/evidence-<批次>.csv · out/rejected-rows.csv                 │
└────────────────────────────────────────────────────────────────────────────────────────┘
  界面层：Electron 主进程（窗口 / 托盘 / 目录监听 / 定时拉取 / IPC 15 通道）
          └ 预加载窄桥 window.evidenceAPI
          └ 渲染层 React：App 灰度骨架 / ConnectedApp 接线（viewModel → controller → 组件）
```

### 分层模块

| 层 | 目录 | 职责 | 关键文件 |
|----|------|------|----------|
| 内核 | `src/core/` | 纯函数判定、装配、校验、状态机、导出与复核；不依赖 React / Electron / 数据库 | `assembler.ts`、`resolver.ts`、`rules/engine.ts`、`handlers/*`、`validators/*`、`evidence/*`、`stateMachine.ts`、`multibatch.ts`、`sorting.ts` |
| 取数 | `src/adapters/` | 三形态适配器、字段注册表、缓存、一致性校验、错误矩阵 | `file-drop/`、`http-api/`、`db-view/`、`field-registry.ts`、`ports.ts`、`cache.ts`、`conformance.ts`、`errors.ts` |
| 模型 | `src/model/` | 单一 OpenAI-compatible 网关、候选排序、降级、PII 白名单、审计、模板版本化 | `gateway.ts`、`degrade.ts`、`pii.ts`、`audit.ts`、`versioning.ts` |
| 存储 | `src/store/` | SQLite（`node:sqlite`）schema 与顺序迁移、六表仓库、幂等导入 | `db.ts`、`repositories.ts`、`importer.ts` |
| 写回 | `src/writeback/` | 幂等写回客户端、回执状态机、退避重试队列 | `client.ts`、`receipt.ts`、`retry.ts` |
| 审计 | `src/audit/` | 只增不改审计账、事件广播 | `ledger.ts`、`events.ts` |
| 主进程 | `src/main/` | 窗口、托盘菜单、目录监听、定时拉取、工作区服务、IPC 注册、落盘路径 | `index.ts`、`tray.ts`、`tray-menu.ts`、`watcher.ts`、`scheduler.ts`、`workspace.ts`、`ipc.ts`、`preload.ts`、`paths.ts` |
| 渲染层 | `src/ui/`、`src/renderer/` | 三栏界面、视图模型映射、控制器、加载 / 空 / 错三态、toast、确认弹层 | `App.tsx`、`ConnectedApp.tsx`、`viewModel.ts`、`controller.ts`、`components/*`、`styles/*` |
| 共享契约 | `src/shared/` | IPC 通道清单、视图脱敏（住院号引用掩码）、类型 | `contracts.ts` |

### 关键不变量

- **幂等键与重试无关**：`Idempotency-Key = sha256(batch_no｜charge_line_id)`，同批次同费用行无论重投、重试、换确认人字节一致；写回客户端单测断言两次调用键值相同，`verify` 重复执行回执号不变、不重复写回。
- **并发重放防护**：导入按批次号 + 费用行标识幂等（重复导入行数不变）；写回前检查绑定状态与已有回执，已写回直接返回原回执；重放脚本只读比对、不改动库内绑定与回执行数。
- **状态校验**：六态状态机只允许合法迁移（未装配 → 已装配 → 待人工确认 → 已确认 → 已写回，任一前态可到已拒判），非法迁移抛错并写审计；模型、写回、导入任何路径都不能绕过状态机把绑定推进到「已确认 / 已写回」。
- **失败不静默改数据**：脏行按行跳过并计数、随 `out/rejected-rows.csv` 交出，行数与失败计数相等；写回失败保留失败原因与回执原文、不回滚已确认结论；模型不可达只降级不改写确定性结论；PII 命中直接拒发且不回落明文。
- **引用链可回读**：每条依据写到文件 + 文号 + 条款 + 原文摘录；每条引用带 `source_row_ref`，`source:row` 回读源文件逐字段复核，失效行在举证表 `reverified` 列标出并可定位。

---

## 安全与合规边界

- 本产品**不做诊断与治疗建议**，只做文书与台账层面的缺项、矛盾与时间序提示，业务判断由医务人员人工复核。
- **不代签、不自动签名**：状态只能由人工确认事件推进到「已确认」与「已写回」；模型输出最多推进到「待人工确认」。
- **不接真实患者明细入模**：入模前按字段白名单过滤并扫描身份证 / 手机号 / 姓名 / 住院号 / 病案号 / 门诊号，命中即拒发；审计账只存哈希与元数据，不存明文；视图层对住院号引用做掩码（`visit:<掩码>`）。
- **凭据只从环境变量读**，不落代码、不写日志、不进 IPC 响应；仓库有 `npm run scan:secrets` 守护，`.env.example` 覆盖 12 个凭据位且值一律留空。
- **写回目标限定为院内医保任务系统**，不回写 HIS 收费表，不自动删除或改写源文件；所有导出件落用户指定目录。
- 仓库内样例与金标准全部为合成脱敏数据（人名用「术者甲 / 护士丙」等占位），`tests/samples` 与 `tests/stress` 生成物可随时重建。

---

## 验收与自检

| 验收项 | 命令 | 实测结果 |
|--------|------|----------|
| 类型检查与构建 | `npm run build` | 通过：`tsc --noEmit` 0 错，`dist/main/index.js`、`dist/main/preload.cjs`、`dist/renderer/`（199 KB JS / 31.8 KB CSS）产出 |
| 全量测试 | `npm test` | 49 个测试文件 / 367 条用例全部通过（串行单 fork） |
| 端到端全链路 | `npm run verify` | 通过：费用行 8 → 已装配 5 / 已拒判 3，脏行 2，确认 5，写回成功 5，导出 11 列 8 行，金额合计 12404.50 |
| 金标准回归 | `npm run gold -- --stats` / `npm run eval:gold` | 正 30 / 负 30 / 总 60；precision 1.0000 / recall 1.0000 / F1 1.0000，逐例精确匹配 60/60 |
| 规则依据锚点 | `npm run basis -- --check` | R1–R14 依据完整 14 / 14，覆盖率 100%，缺依据 0（R13 / R14 如实标「判不了」） |
| 基线对拍 | `npm run compare:baseline` | 弱键拼接基线 precision 0.6154 / recall 0.8000；本产品 1.0000 / 1.0000；逐例差异表 60 行 |
| 降级对拍 | `npm run compare:degrade` | 确定性 {已装配 30, 已拒判 30}；模型可达 / 不可达均 {待人工确认 30, 已装配 6, 已拒判 24}；越权计数 0 |
| 性能基准 | `npm run benchmark` | 800 行批次单轮中位 44.0 ms、0.055 ms/行、18167 行/秒，堆 +8.89 MB |
| 压力集 | `npm run gen:stress` | 20 批 × 800 行 = 16000 费用行 + 4000 执行 + 2000 住院事实，8 类畸变；同种子两次 sha256 一致 |
| 官方式样 | `npm run fetch:official` | 20 条目标（2 文档 + 8 qc 案例 + 10 fraud 案例），字段清单 193 项 5 分区；断网降级退出码 0 并标 fallback |
| PII 扫描 | `npm run scan:pii` | 6 条含患者标识样例全部拒发、漏拒发 0；审计账 7 条（6 拒发 + 1 正常），明文检索命中 0 |
| 密钥扫描 | `npm run scan:secrets` | 全仓 0 命中，显式豁免 7 处合成占位串 |
| 运维 CLI | `npm run cli -- doctor` / `batch run` / `export` | doctor 逐项结论 + 建议动作；batch run 产出举证表；export 11 列 |
| 界面截图 | `npm run shot` | 金标准闸门达标后 Chrome headless 实拍 8 张到 `docs/screenshots/` |
| 客户端渲染 | `npm run dev` + `?scenario=empty\|error\|loading` | 三栏不塌；1440 / 1024 三栏、960 折叠右栏；加载 / 空 / 错三态齐全 |

### 质量报告（实测数字）

- **金标准（60 例）**：precision 1.0000 · recall 1.0000 · F1 1.0000 · accuracy 1.0000 · 逐例精确匹配 60/60；八类拒判原因全部命中（DATE_OUT_OF_STAY 4、MISSING_VISIT_FACT 3、NO_CANDIDATE 4、DEPT_MISMATCH 4、SEMANTIC_MISMATCH 5、AMBIGUOUS_TIE 3、LOW_CONFIDENCE 3、DAILY_EXCEEDS_DAYS 4）。
- **基线差异**：弱键拼接基线（只按同住院号 + 同科室取第一条执行）precision 0.6154 / recall 0.8000 / 精确匹配 65.0%；本产品三项 +0.3846 / +0.2000 / +35.0pp，差异清单 60 行可逐条复核（`reports/baseline-compare.md`）。
- **降级不越权**：模型可达与不可达两条路径的「已确认 / 已写回」计数均为 0，降级只改变待人工确认的数量。
- **规模**：样例 800 行批次（40 执行记录、1 住院登记、四类 handler + 按日计费路径），单轮中位 44.0 ms，逐行 0.055 ms；10 轮重复装配耗时增幅与堆占用增幅在测试预算内（`tests/perf.regression.test.ts`）。

### 未实连依赖与替身范围

| 项 | 状态 | 说明 |
|----|------|------|
| 真实院内数据 | 未接入 | 仓内只有合成脱敏样例与压力集；`fetch:official` 抓取的是公开式样与案例集，只作字段结构与规则层回归，不参与判定通过 |
| 医保平台 / HIS HTTP / Oracle / 写回 / 模型端点 | 未实连 | 全部走协议替身或打桩 fetch，详见「对接现有系统 → 替身边界」 |
| Electron 窗口 | 未在本机拉起 | Electron 二进制未下载；主进程用 esbuild 打包并通过替身测试，界面用 Vite 开发服务器 + 真实 IPC handler 在 Chrome 中渲染截图 |
| electron-builder 安装包 | 未实打 | 配置与安装文档就绪，需在联网打包机执行 `npm run pack` |
| `cf_ui_ref.py --audit` | 无法运行 | round 根目录的 `cf_ui_ref.py` 是指向外部路径的占位文件（59 字节），不是可执行脚本；界面令牌与无 emoji 图标由 `tests/tokens.test.ts` 与 `tests/ui.*.test.tsx` 代偿校验 |
| `domain/` 规范原文 | 断链 | round 根的 `domain` 同为占位文件，规范原文不可达；依据条款内联在规则表并通过 `basis -- --check` |

---

## 项目结构

```text
charge-execution-evidence/
├── package.json                 # 依赖与脚本（dev / dev:electron / build / test / verify / shot / pack / clean 等）
├── package-lock.json            # 锁定依赖版本
├── tsconfig.json                # TypeScript 严格模式配置
├── vite.config.ts               # Vite + Vitest 配置；开发态挂预览 IPC 中间件，alias node:sqlite → shim
├── index.html                   # 渲染进程页面入口（挂载点 #root）
├── electron-builder.yml         # 桌面打包配置：win nsis / mac dmg / linux AppImage+deb、图标、产物目录
├── .env.example                 # 12 个凭据位 + 运行参数清单模板（值留空，程序不自动读取 .env）
├── .gitignore                   # 排除 .env / node_modules / dist / out / data / logs / coverage 等
├── README.md                    # 本文件
├── qrcode.jpg                   # 关注区块引用的公众号二维码
├── assets/                      # 应用图标与托盘图标（icon.svg / icon.png / tray.png / tray@2x.png）
├── design-system/default/       # 设计令牌：tokens.css（唯一裸值层）/ tokens.json / semantic.css / MASTER.md
├── docs/
│   ├── DESIGN.md                # 设计系统口径：色板 / 字体栈 / 信息层级 / 七态 / 图标方案
│   ├── install.md               # 院内安装说明：装什么 / 安装 / 首次启动 / 配环境变量 / 验证 / 升级 / 卸载
│   ├── errors.md                # 取数失败分类与错误码矩阵（17 类，自动生成并与测试同步）
│   ├── concepts/visual-target.md# 视觉目标卡（结构化，不伪造概念图）
│   └── screenshots/             # 8 张真实运行截图 + README.md（逐张触发条件与命令）+ 原文 txt
├── reports/                     # 实测证据：gold-matrix、baseline-compare、degrade-compare、benchmark、assembler-snapshots
├── src/
│   ├── core/                    # 纯内核：类型、规则表 R1–R14、求值引擎、resolver、装配器、四类 handler、
│   │                            #   拒绝原因、校验器（金额 / 编码 / 清单）、词典、排序、状态机、多批次、证据导出与复核
│   ├── adapters/                # 三形态取数：file-drop（xlsx/CSV/GB18030）、http-api（医保 + HIS）、db-view（Oracle 只读视图）、
│   │                            #   field-registry、ports、cache、conformance、errors、mappers
│   ├── model/                   # OpenAI-compatible 网关、降级、PII 白名单、审计、模板版本化
│   ├── store/                   # node:sqlite schema 与迁移、六表仓库、幂等导入、vite shim
│   ├── writeback/               # 幂等写回客户端、回执状态机、退避重试队列
│   ├── audit/                   # 只增不改审计账、事件广播
│   ├── shared/contracts.ts      # IPC 通道清单 + 视图脱敏（住院号引用掩码）
│   ├── main/                    # Electron 主进程：index / tray / tray-menu / watcher / scheduler / workspace / ipc / preload / paths
│   ├── ui/                      # 渲染层：App 骨架、ConnectedApp 接线、viewModel、controller、components、styles
│   ├── renderer/                # 渲染进程入口：挂载 ConnectedApp，开发态用 HTTP 预览桥
│   └── cli.ts                   # 运维旁路 CLI：doctor / batch run / export
├── scripts/                     # 入口与工具链：slice / verify / fetch-official / gen-stress / scan-pii / scan-secrets /
│                                #   eval-gold / gold-stats / check-basis / snapshot:assembler / compare-baseline / compare-degrade /
│                                #   benchmark / replay-batch / screenshot / preview-plugin / build-main / clean / make-sample
├── tests/                       # 49 个测试文件（内核 / 适配器 / 存储 / 写回 / 审计 / 模型 / UI / 桌面壳 / 工具链）
│   ├── gold/                    # 金标准 60 例（cases.jsonl）+ README（标注人角色与防泄漏声明）
│   ├── samples/                 # 脱敏样例：xlsx / GB18030 csv / 官方式样与案例集复制件
│   ├── stress/                  # 压力集生成物（npm run gen:stress 可重建；清理时清空）+ README
│   └── helpers/                 # 夹具工厂与 UI 测试工作区辅助
├── out/                         # 运行期产物（verify / slice 生成；已被 .gitignore 排除）
└── data/  logs/  dist/  settlement-inbox/  # 运行期目录与构建产物（已被 .gitignore 排除）
```

---

## License

MIT

---

## 关注我们

欢迎扫码关注公众号，获取项目更新与交流加群：

![关注我们](qrcode.jpg)