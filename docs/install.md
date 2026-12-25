# 院内安装说明（桌面端）

> 适用对象：医保办信息岗 / 科室办公机维护人员。桌面端是**装好即用**的常驻托盘程序，不需要用户装 Node.js 或源码仓库。
> 本文覆盖：装什么 → 装在哪 → 首次启动 → 配置环境变量 → 验证 → 升级 → 卸载与数据清理。

## 1. 装什么（安装包来源）

| 目标平台 | 安装包形态 | 产物名（由 `electron-builder.yml` 生成） | 来源 |
|----------|------------|------------------------------------------|------|
| Windows（主） | NSIS 安装向导 | `charge-execution-evidence-0.2.0-win-x64.exe` | 院内打包机执行 `npm run pack` 产出到 `dist/installers/` |
| macOS | DMG | `charge-execution-evidence-0.2.0-mac-x64.dmg` / `-arm64.dmg` | 同上（需在 macOS 上打包） |
| Linux | AppImage / deb | `charge-execution-evidence-0.2.0-linux-x86_64.AppImage` / `.deb` | 同上 |

打包命令（打包机需安装 Node ≥ 20、能访问 npm 源与 Electron 运行时下载源）：

```bash
npm install
npm run build     # 类型检查 + 构建桌面壳（dist/main）与渲染进程（dist/renderer）
npm run pack      # electron-builder --config electron-builder.yml → dist/installers/
```

> **本轮实测边界（如实记录）**：当前开发机处于离线环境，`electron-builder` 未安装、`node_modules/electron/dist` 也未下载成功（外网超时），因此安装包**实打未在本机执行**；本机已验证 `npm run build` 能产出 `dist/main/index.js`、`dist/main/preload.cjs` 与 `dist/renderer/`，并用 `tests/electron.shell.test.ts` 对托盘菜单、目录监听、定时拉取退避与主进程接线做了替身验证。打包机联网后按上面三条命令即可出包；若 `npm run pack` 报缺少二进制，请在打包机重跑 `node node_modules/electron/install.js` 后再打包。

## 2. 安装

1. 双击 `charge-execution-evidence-<版本>-win-x64.exe`，语言选「中文（简体）」。
2. 安装向导默认按当前用户安装（无需管理员权限，`perMachine: false`），可改安装目录，点击「安装」。
3. 安装完成后自动创建桌面快捷方式与开始菜单快捷方式「医保费用执行举证」。
4. macOS：打开 DMG，把应用拖入「应用程序」；首次打开若提示未签名，右键 → 打开 → 仍要打开（`identity: null` 表示内部分发不签名）。
5. Linux：`chmod +x charge-execution-evidence-*.AppImage && ./charge-execution-evidence-*.AppImage`；或 `sudo dpkg -i charge-execution-evidence-*-linux-x64.deb`。

安装目录只读即可运行；安装包内已打入 `dist/main`、`dist/renderer`、图标与 `docs/`，不依赖本机 Node.js。

## 3. 首次启动

1. 从桌面快捷方式启动。首次启动会展示主窗口，之后关闭窗口默认**最小化到系统托盘**（不退出）。
2. 托盘图标（蓝色盾形对勾，`assets/tray.png`）右键菜单：
   - 「打开主窗口」：重新显示主屏；
   - 「立即装配当前批次」：对当前未装配批次直接装配；
   - 「打开投递目录」：打开 `settlement-inbox`；
   - 「退出」：若还有待人工确认 / 写回失败的绑定，会弹出二次确认（「仍然退出」才真正退出）。
3. 安装版默认落盘位置（未显式配置环境变量时由主进程自动补默认值，窗口底栏 / 设置接口 `runtime:summary` 可见实际路径）：

| 用途 | Windows 默认位置 | 环境变量 |
|------|------------------|----------|
| 数据库与状态 | `%APPDATA%\医保费用执行举证\data\charge-evidence.sqlite` | `CHARGE_DB_PATH` / `CHARGE_DATA_DIR` |
| 投递目录 | `文档\医保费用执行举证\settlement-inbox\` | `CHARGE_INBOX_DIR` |
| 导出件（举证表 / 失败行） | `文档\医保费用执行举证\导出件\` | `CHARGE_OUT_DIR` |
| 日志 | `%APPDATA%\医保费用执行举证\logs\` | `CHARGE_LOG_DIR` |

目录在首次运行时自动创建；也可把投递目录指到院内共享盘（例如 `\\his-share\settlement-inbox`）。

## 4. 配置环境变量

凭据只从环境变量读取，不写进配置文件、不进日志。两种方式任选：

**方式 A：系统环境变量（推荐，安装后一次性配置）**

```powershell
# 管理员 PowerShell 或「系统属性 → 高级 → 环境变量」
setx NHSA_API_BASE_URL "https://nhsa.hospital.local/portal"
setx NHSA_API_TOKEN "<向医保办信息岗申领>"
setx HIS_API_BASE_URL "http://his.hospital.local/api"
setx HIS_API_TOKEN "<向 HIS 运维申领>"
setx INS_TASK_BASE_URL "http://ins-task.hospital.local"
setx INS_TASK_TOKEN "<向院内医保任务系统管理员申领>"
setx CHARGE_INBOX_DIR "D:\ChargeEvidence\settlement-inbox"
setx CHARGE_OUT_DIR "D:\ChargeEvidence\out"
setx CHARGE_PULL_INTERVAL_MS "300000"
```

**方式 B：启动脚本**

```bat
@echo off
set NHSA_API_BASE_URL=https://nhsa.hospital.local/portal
set NHSA_API_TOKEN=...
set HIS_API_BASE_URL=http://his.hospital.local/api
set HIS_API_TOKEN=...
set INS_TASK_BASE_URL=http://ins-task.hospital.local
set INS_TASK_TOKEN=...
start "" "%LOCALAPPDATA%\Programs\charge-execution-evidence\医保费用执行举证.exe"
```

配置项全量清单见仓库根 `.env.example`（12 个凭据位分四组：正式接口 / 数据库只读视图 / 写回 / 模型；值一律留空）。可选配置：

| 变量 | 作用 | 默认 |
|------|------|------|
| `NHSA_API_BASE_URL` / `NHSA_API_TOKEN` | 医保信息平台医药机构接口（取数适配层 A） | 留空则该路不启用 |
| `HIS_API_BASE_URL` / `HIS_API_TOKEN` | 本院 HIS HTTP 接口（取数适配层 A） | 留空则该路不启用 |
| `HIS_DB_USER` / `HIS_DB_PASSWORD` / `HIS_DB_CONNECT_STRING` | HIS Oracle 只读视图（取数适配层 B） | 留空则该路不启用 |
| `INS_TASK_BASE_URL` / `INS_TASK_TOKEN` | 写回端点（`POST /api/v1/charge-fact-bindings`） | 未配置时写回提示 `E_CONFIG_MISSING` |
| `MODEL_BASE_URL` / `MODEL_API_KEY` / `MODEL_MODEL` | OpenAI-compatible 模型（可选） | 留空走确定性引擎 |
| `CHARGE_PULL_INTERVAL_MS` | 定时拉取间隔（毫秒，≥1000） | `300000` |
| `CHARGE_START_MINIMIZED` | 设为 `1` 启动即最小化到托盘 | 首次展示主窗口 |

凭据缺失不会静默用空值：`npm run cli -- doctor`（开发机）或主屏错态会逐组给出「缺什么 → 去哪配」。

## 5. 验证（装完怎么确认能用）

1. 启动应用，确认托盘出现蓝色盾形对勾图标，主窗口三栏（批次 / 费用事实单 / 引用链）可见。
2. 把一份结算清单（xlsx 或 GB18030 CSV）放进投递目录 `settlement-inbox\<批次号>\`（例如 `settlement_batch_001\settlement_batch_001.xlsx`）。
3. 约 0.3 秒防抖后应用自动装配该批次，或点右上角「装配本批次」；主表出现费用行与状态标签（已装配 / 已拒判），点任一行右栏展开引用链与切面取值，点 `source_row_ref` 可回读源文件行号。
4. 点「确认所选」完成人工确认（状态变绿「已确认」），点「写回已确认（N）」→ 二次确认弹层列清条数 / 金额合计 / 端点 → 确认写回，成功时 toast 与右栏显示回执号；失败时状态标「写回失败（可重试）」并给重试入口。
5. 点「导出举证表」，在导出目录得到 `evidence-<批次号>.csv`（11 列，带原始行号）。
6. 开发机等价验证：`npm run verify` 一条命令走完「读样例 → 装配 → 确认 → 写回（本地协议替身）→ 导出」，产出 `out/charge-facts.csv`；`npm run cli -- doctor` 做环境与凭据体检。

## 6. 升级

1. 退出正在运行的托盘程序（托盘右键 → 退出；有待确认时会二次确认）。
2. 数据库 schema 带顺序迁移（`schema_meta` 记录已执行迁移版本），直接覆盖安装新版本即可；业务数据保留在 `%APPDATA%\医保费用执行举证\data\`（或 `CHARGE_DATA_DIR`），安装包不覆盖该目录。
3. 覆盖安装新 exe 或运行新版本安装包，完成后核对：关于 / 底栏显示的版本号与 schema 版本（当前 `0.2.0` / `v2`）；`runtime:summary` 可见 `schema_version`。
4. 升级前建议备份 `data\charge-evidence.sqlite` 与 `导出件\` 目录；回退时安装旧版安装包并用备份替换数据库即可（迁移只向前，不回滚）。

## 7. 卸载与数据清理

1. 「设置 → 应用 → 已安装的应用」找到「医保费用执行举证」→ 卸载，或运行安装目录下 `Uninstall 医保费用执行举证.exe`。卸载器不会主动删除用户数据（`deleteAppDataOnUninstall: false`）。
2. 手动清理业务数据（确认已导出举证表并留档后再做）：
   - `%APPDATA%\医保费用执行举证\`（数据库、日志）；
   - `文档\医保费用执行举证\`（投递目录；导出件请先归档）；
   - 如自定义过 `CHARGE_DATA_DIR` / `CHARGE_INBOX_DIR` / `CHARGE_OUT_DIR` / `CHARGE_DB_PATH`，按实际路径清理；
   - 清理系统环境变量里的 `NHSA_*` / `HIS_*` / `INS_TASK_*` / `MODEL_*` 凭据位（卸载不会自动删除，避免残留）。
3. 卸载后若仍见托盘图标：在任务管理器结束残留的 `医保费用执行举证.exe` 进程后重新登录。

## 8. 常见问题

| 现象 | 原因 | 处理 |
|------|------|------|
| 点击快捷方式无窗口 | 上次退出时窗口被最小化到托盘，单实例锁拦截了第二次启动 | 看系统托盘，双击图标或右键「打开主窗口」 |
| 主屏错态 `E_HTTP_401` | HIS / 任务系统凭据失效 | 更新对应环境变量后重启应用，或直接点「重新装配」 |
| 写回失败提示未配置 | 缺 `INS_TASK_BASE_URL` 或 `INS_TASK_TOKEN` | 按 `.env.example` 配好后点右栏「重试写回」，幂等键保证不会重复写回 |
| 装配提示批次未就绪 `E_DIR_NOT_READY` | 投递目录下没有 `<批次号>` 子目录或其中无 xlsx / csv | 确认文件已放进 `settlement-inbox\<批次号>\` |
| 导出目录为空 / 无写权限 | `CHARGE_OUT_DIR` 指向只读目录（如安装目录） | 改到用户可写目录或共享盘 |
