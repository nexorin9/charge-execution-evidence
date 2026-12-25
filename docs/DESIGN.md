# 设计系统 · 医保费用执行举证

> 本文件是**界面实现的唯一依据**。颜色、字号、间距、圆角、阴影、动效时长一律取自
> `design-system/default/` 下的令牌文件；代码里出现裸色值、裸字号即视为不合格。

- 硬约束：`uis/UI_BASELINE.md`（令牌先行 / 一屏一个主角 / 七态齐备）
- 选型依据：`docs/ui-stack.md`（渲染栈、图标库、字体栈、动效档位）
- 生成器产物：`design-system/default/MASTER.md`（配色候选与组件清单）
- 机检：`python3 cf_ui_ref.py --audit .`；令牌自检：`npm test -- tokens`

---

## 一、文件结构与使用纪律

| 文件 | 内容 | 允许出现裸值？ |
|------|------|----------------|
| `design-system/default/tokens.css` | **原始层**：全部色值、字号、间距、圆角、阴影、动效时长 | 通过：只有这一份文件允许 |
| `design-system/default/semantic.css` | **语义层 + 组件层**：把原始值翻译成组件能直接用的别名 | 禁止：只允许 `var()` 引用 |
| `design-system/default/tokens.json` | 机器可读令牌（原始层 + 语义层），供工具链与校验脚本消费 | 通过：原始层带 `$value` |

使用方式：渲染进程入口只需 `import '../../design-system/default/semantic.css'`
（`semantic.css` 内部已 `@import "./tokens.css"`，顺序自动保证）。

三条纪律：

1. **原始层唯一**——新增颜色先加进 `tokens.css`，再在 `semantic.css` 起别名；
2. **业务代码零裸值**——`src/**` 除 `0` / `1px` / `100%` 外不得出现裸色值、裸字号、裸间距；
3. **状态色不挪用**——语义四色只表达状态，不得拿来做装饰、渐变或大面积底色。

---

## 二、色板

### 2.1 品牌与中性

| 令牌 | 值 | 用途 |
|------|-----|------|
| `--c-primary` | `#0369A1` | 医保蓝：主按钮、选中态、焦点环 |
| `--c-primary-strong` | `#075985` | 主色按下态 / 悬停态 |
| `--c-primary-soft` | `#E0F2FE` | 主色淡底：选中行、标签底 |
| `--c-primary-ink` | `#0C4A6E` | 正文主色（比纯黑柔和，对白底 9.46:1） |
| `--c-accent` | `#16A34A` | 强调绿：确认写回 |
| `--c-accent-strong` | `#15803D` | 白字按钮底（白字 5.02:1） |
| `--c-bg-page` | `#F7F8F8` | 页面背景（比纯白柔和，长时间看不刺眼） |
| `--c-bg-card` | `#FFFFFF` | 卡片 / 表格背景（靠 hairline 与轻阴影分层，不靠大色块） |
| `--c-bg-subtle` | `#F1F4F5` | 表头 / 分组行 |
| `--c-bg-hover` | `#EEF2F4` | 行悬停 |
| `--c-bg-sunken` | `#EFF3F5` | 下沉区：引用链详情、依据原文 |
| `--c-border` | `#E3E7EA` | 分隔线 1px |
| `--c-border-strong` | `#CBD5DA` | 强分隔线：表头下沿 |
| `--c-text-primary` | `#1A1F24` | 主文字（不用纯黑） |
| `--c-text-secondary` | `#5B6670` | 次要文字：说明、时间、来源 |
| `--c-text-placeholder` | `#98A2AC` | 仅 placeholder 与禁用态 |

### 2.2 语义四色（状态专用）

| 语义 | 令牌 | 值 | 状态场景 |
|------|------|-----|----------|
| 成功 | `--c-success` / `--c-success-text` | `#16A34A` / `#15803D` | 已确认 |
| 警告 | `--c-warning` / `--c-warning-text` | `#B45309` / `#B45309` | **待人工确认**（本产品最重要的状态，视觉权重最高） |
| 错误 | `--c-danger` / `--c-danger-text` | `#DC2626` / `#DC2626` | 无执行证据 / 已拒判 / 写回失败 |
| 信息 | `--c-info` / `--c-info-text` | `#0369A1` / `#0369A1` | 已写回、提示、说明 |

规则：

- **状态永不靠颜色单独承载**——每个状态同时给「颜色 + 文字 + 图标」三重表达（WCAG 1.4.1）。
- **语义色不作装饰**——不拿警告色画图标底、不拿成功色画图表系列。
- **医疗告警语境下红色一律表示危险**，不与金融「红涨绿跌」混在同一屏。
- 超过 5 个语义色的扩展需求一律拒绝。

### 2.3 对比度抽检（WCAG 2.2）

| 组合 | 比值 | 结论 |
|------|------|------|
| `--c-primary-ink` 文字 on 白底 | 9.46:1 | 通过：正文 4.5:1 |
| `--c-primary` 底 + 白字 | 5.93:1 | 通过：按钮文字 |
| `--c-accent-strong` 底 + 白字 | 5.02:1 | 通过：确认按钮文字 |
| `--c-warning-text` on 白底 | 5.05:1 | 通过：待人工确认文字 |
| `--c-danger-text` on 白底 | 4.83:1 | 通过：拒判文字 |
| `--c-text-secondary` on 白底 | 5.61:1 | 通过：次要文字 |
| `--c-ring` 焦点环 on 白底 | 5.93:1 | 通过：焦点环 3:1 |

> 绿色的**填充态**（`--c-success` `#16A34A` 对白底 3.30:1）只用于圆点、色块与图标；
> 需要承载文字时改用 `--c-success-text`（`#15803D`）。

---

## 三、字体与排版

### 3.1 字体栈

```css
--font-sans: -apple-system, BlinkMacSystemFont, "PingFang SC",
             "HarmonyOS Sans SC", "Source Han Sans SC", "Noto Sans CJK SC",
             "Microsoft YaHei", system-ui, sans-serif;
--font-mono: ui-monospace, "SF Mono", Menlo, Consolas, "Microsoft YaHei Mono", monospace;
```

院内网通常出不去，**不引入需要联网加载的中文字体**。Windows 落到微软雅黑，macOS 落到苹方，
Linux 落到 Noto Sans CJK SC。

### 3.2 字号阶梯

界面密度高于内容站，基数是 **14** 而不是 16。单位统一 `rem`（根字号 16px）。

| 令牌 | 值 | 等效 px | 用途 |
|------|-----|---------|------|
| `--text-2xs` | 0.6875rem | 11px | 辅助标记、单位、图表轴标签 |
| `--text-xs` | 0.75rem | 12px | 表头、辅助说明、标签 |
| `--text-sm` | 0.8125rem | 13px | 表格正文、紧凑列表 |
| `--text-base` | 0.875rem | 14px | 正文、表单、按钮 |
| `--text-lg` | 1rem | 16px | 区块标题、强调正文 |
| `--text-xl` | 1.25rem | 20px | 页面内小节标题 |
| `--text-2xl` | 1.625rem | 26px | 页面主标题 |
| `--text-3xl` | 2rem | 32px | 概览数字、大屏标题 |

正文不得小于 12px（表头允许 12）。行高：标题 `1.25`、正文 `1.5`、表格 `1.35`、数字卡片 `1.1`。
字重只用 `400 / 500 / 600`——700 以上在中文里会糊。

### 3.3 数字列对齐

金额、条数、耗时、比率**一律右对齐 + `font-variant-numeric: tabular-nums`**：

```css
font-variant-numeric: var(--table-numeric-feature); /* "tnum" 1 */
```

适用于：费用事实单表的金额列、批次汇总的条数、引用链详情里的执行时间与金额。
这条不做的表格，一眼就能看出是随手写的。

---

## 四、间距、圆角与阴影

### 4.1 间距（4 为基数，8 为主格）

`--space-1` 4px · `--space-2` 8px · `--space-3` 12px · `--space-4` 16px ·
`--space-5` 20px · `--space-6` 24px · `--space-8` 32px · `--space-10` 40px

### 4.2 圆角（三级）

`--radius-xs` 2px · `--radius-sm` 4px · `--radius-md` 6px（按钮默认）·
`--radius-lg` 8px（卡片 / 面板）· `--radius-xl` 12px（模态）· `--radius-full` 999px（状态圆点）

### 4.3 阴影（三级）

`--shadow-card` 卡片（轻）· `--shadow-overlay` 浮层 / toast · `--shadow-modal` 模态。
分层靠 hairline + 轻阴影，不靠大色块。

### 4.4 布局

左侧栏 240px 固定、内容区最大 1280px 居中、顶部标题区 56px、右侧引用链面板 360px。
表格行高 36px（标准）/ 32px（紧凑）/ 44px（可点击），表头 40px。

---

## 五、信息层级（一屏一个主角）

主屏是三栏：**左批次列表 / 中费用事实单主表 / 右引用链下钻面板**。

- **主角 = 中栏费用事实单主表**，占据最大视觉权重与最大面积；
- 左栏是导航、右栏是主表的下钻细节，两者视觉权重必须低于主表；
- 每屏**只保留一个 primary 按钮**：主屏是「确认并写回」；其余一律次级或幽灵按钮；
- 页面标题区固定三段式：标题 + 一句说明 + 主操作。

> 出现两个同权重按钮、两个同等大小的卡片区、三种以上字号竞争时，先合并或降级，再谈美化。

---

## 六、七态清单

核查类产品的真实场景是「数据脏、网络抖、用户点错」，只做默认态等于只做了演示。
每个交互元素必须齐备以下七态：

| 态 | 表现 | 令牌 |
|----|------|------|
| 默认 | 基础底色 / 描边 / 文字 | `--btn-*` / `--input-*` |
| 悬停 | 底色加深一档，过渡 `--motion-hover` 180ms | `--btn-primary-bg-hover` 等 |
| 按下 | 位移 1px 并收紧阴影，过渡 `--motion-press` 120ms | `--c-primary-strong` |
| 焦点可见 | `outline: var(--focus-ring)`，`outline-offset: 2px` | `--focus-ring` |
| 禁用 | 禁用底色 + 禁用文字，**不可点击但保留可读性** | `--btn-disabled-bg` / `--text-disabled` |
| 加载 | 骨架屏或 spinner + 进度文案，超过 2s 给进度条 | `--state-skeleton-bg` |
| 空 / 错 | 空态给下一步动作；错态给「错在哪 + 怎么改」 | `--state-empty-*` / `--state-error-*` |

降级：Web 端必须有 `@media (prefers-reduced-motion: reduce)` 块，把时长降到 0 或只保留透明度变化。

---

## 七、状态色 ↔ 绑定六态映射

界面上的颜色只回答一个问题：**这条费用行现在到哪一步了，还需不需要我管？**

| 绑定状态 | 语义 | 前景色 | 背景 | 圆点 | 界面文案方向 |
|----------|------|--------|------|------|--------------|
| 未装配 | 中性 | `--status-assembled-fg` | `--status-assembled-bg` | — | 尚未装配 |
| 已装配 | 中性 | `--status-assembled-fg` | `--status-assembled-bg` | — | 已装配，待确认 |
| 待人工确认 | 警告 | `--status-pending-fg` | `--status-pending-bg` | `--status-pending-dot` | **需要你看一眼** |
| 已确认 | 成功 | `--status-confirmed-fg` | `--status-confirmed-bg` | `--status-confirmed-dot` | 已确认，可写回 |
| 已写回 | 信息 | `--status-written-fg` | `--status-written-bg` | `--status-written-dot` | 已写回，回执号可见 |
| 已拒判 | 错误 | `--status-rejected-fg` | `--status-rejected-bg` | `--status-rejected-dot` | 无执行证据，缺哪份记录 |

写回失败是「已拒判」之外的独立态（`--status-failed-*`），同样用错误色 + 失败原因文字 + 重试入口表达。

---

## 八、图标方案

- **图标库：Lucide**（版本随 `package.json` 锁死，`lucide-react`），构建期转成 `assets/icons/*.svg` 本地打包，**运行时不联网**；
- 同一套 SVG 在主窗口、托盘菜单与按钮上复用；
- **禁止 emoji 当图标**——这是「像 demo」的最强信号，机检会扫；
- 图标与文字并排留 `--space-2`（4px）；图标尺寸跟字号走：`--icon-sm` 14px / `--icon-md` 16px / `--icon-lg` 20px。

---

## 九、动效

| 令牌 | 值 | 用途 |
|------|-----|------|
| `--dur-1` | 120ms | 按钮、开关、勾选 |
| `--dur-2` | 180ms | 悬停、展开、tooltip |
| `--dur-3` | 240ms | 面板、抽屉、弹窗 |
| `--dur-4` | 320ms | 路由切换、视图过渡 |

缓动：入场 `cubic-bezier(0.2, 0.8, 0.2, 1)`，出场 `cubic-bezier(0.4, 0, 1, 1)`，位移 `ease-in-out`。
位移幅度不超过 24px，配合透明度 0→1，不只做位移。

**动效只保留三处**：按钮按下位移 1px、面板进出 240ms、批次切换 320ms。其余保持静态。
禁止无限循环的装饰性动效、禁止用动效掩盖加载慢、禁止动 `width` / `height` / `top` / `left`。

---

## 十、本轮遗留与后续任务对应

| 项 | 落地位置 | 状态 |
|----|----------|------|
| 令牌 / 语义层 | `design-system/default/{tokens.css,tokens.json,semantic.css}` | 通过：本任务 |
| 主屏三栏灰度骨架与七态 | `src/ui/` | ✅ 任务 3：骨架 + 七态 + 主表规格已落地（真实数据接线见任务 49） |
| 事实单主表接线、引用链下钻 | `src/ui/` | ⏳ 任务 49 |
| 确认与写回二次确认 | `src/ui/` | ⏳ 任务 14 |
| 加载 / 空 / 错三态 + toast + 响应式 | `src/ui/` | ⏳ 任务 15 |
| 托盘图标与应用图标 | `src/main/tray.ts` | ⏳ 任务 13 / 54 |

本轮（任务 2）不改写 `uis/UI_BASELINE.md` 的默认配色：生成器给出的琥珀金主色与医保语境不合，
已按 `docs/ui-stack.md`「令牌改写」节替换为医保蓝主色与本轮锁定的语义四色。
