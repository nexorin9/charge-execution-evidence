# Design System Master File

> **LOGIC:** When building a specific page, first check `design-system/pages/[page-name].md`.
> If that file exists, its rules **override** this Master file.
> If not, strictly follow the rules below.

---

**Project:** 医保费用执行举证
**Generated:** 2026-11-23 01:06:18
**Category:** General
**Token files:** `tokens.json` (W3C Design Tokens Community Group JSON).
**CSS variables:** `tokens.css` (`:root` custom properties).
Token files are master-level only; `--page` overrides do not emit tokens.
**Design Dials:** Variance 5/10 (Balanced / Modern) | Motion 4/10 (Standard) | Density 7/10 (Standard)

> **本文件已被改写（2026-11-23，任务 2）**：以上为生成器原始产物。生成器给的琥珀金主色与
> Outfit / Work Sans 联网字体，与 `uis/UI_BASELINE.md`「中文系统字体栈、不引需联网加载的字体」
> 和本轮锁定的医保蓝主色冲突，已按 `docs/ui-stack.md`「令牌改写」节整体替换。
> **权威令牌以 `design-system/default/tokens.css` / `tokens.json` / `semantic.css` 三份文件为准**，
> 文档 `docs/DESIGN.md` 是人读版口径。下文「Global Rules」已同步改写。

---

## Global Rules

### Color Palette

| Role | Hex | CSS Variable |
|------|-----|--------------|
| Primary（医保蓝） | `#0369A1` | `--c-primary` |
| Primary Strong（按下） | `#075985` | `--c-primary-strong` |
| Primary Soft（淡底） | `#E0F2FE` | `--c-primary-soft` |
| Body Text | `#0C4A6E` | `--c-primary-ink` |
| Accent/CTA（强调绿） | `#16A34A` | `--c-accent` |
| Accent Strong（白字按钮底） | `#15803D` | `--c-accent-strong` |
| Background | `#F7F8F8` | `--c-bg-page` |
| Card | `#FFFFFF` | `--c-bg-card` |
| Subtle / 表头底 | `#F1F4F5` | `--c-bg-subtle` |
| Hover | `#EEF2F4` | `--c-bg-hover` |
| Foreground | `#1A1F24` | `--c-text-primary` |
| Muted Foreground | `#5B6670` | `--c-text-secondary` |
| Placeholder | `#98A2AC` | `--c-text-placeholder` |
| Border | `#E3E7EA` | `--c-border` |
| Border Strong | `#CBD5DA` | `--c-border-strong` |
| Success（已确认） | `#16A34A` | `--c-success` |
| Warning（待人工确认） | `#B45309` | `--c-warning` |
| Danger（拒判 / 失败） | `#DC2626` | `--c-danger` |
| Info（已写回） | `#0369A1` | `--c-info` |
| Ring（焦点环） | `#0369A1` | `--c-ring` |

**Color Notes:** 医保蓝主色 + 语义四色（成功 / 警告 / 错误 / 信息）状态专用，不作装饰；
状态一律「颜色 + 文字 + 图标」三重表达，不靠颜色单独承载含义。

### Typography

- **字体栈：** 中文系统字体栈（`--font-sans`），**不引需联网加载的字体**——院内网通常出不去
- **等宽：** `--font-mono`（`ui-monospace` / `SF Mono` / `Menlo` / `Consolas`）
- **字号阶梯：** `--text-2xs` 11px · `--text-xs` 12px · `--text-sm` 13px · `--text-base` 14px ·
  `--text-lg` 16px · `--text-xl` 20px · `--text-2xl` 26px · `--text-3xl` 32px（单位 rem）
- **字重：** 只用 400 / 500 / 600
- **数字列：** 一律右对齐 + `font-variant-numeric: tabular-nums`

```css
--font-sans: -apple-system, BlinkMacSystemFont, "PingFang SC",
             "HarmonyOS Sans SC", "Source Han Sans SC", "Noto Sans CJK SC",
             "Microsoft YaHei", system-ui, sans-serif;
```

### Spacing Variables

*Density: 7/10 — Standard；以 4 为基数，8 为主格*

| Token | Value | Usage |
|-------|-------|-------|
| `--space-1` | `4px` | 图标与文字间距 |
| `--space-2` | `8px` | 相邻控件、紧凑单元格 |
| `--space-3` | `12px` | 表单行内间距 |
| `--space-4` | `16px` | 卡片内边距、常规区块间距 |
| `--space-5` | `20px` | 宽松内边距、页面边距 |
| `--space-6` | `24px` | 区块之间 |
| `--space-8` | `32px` | 大区块之间 |
| `--space-10` | `40px` | 页面顶部留白 |

### Shadow Depths

| Level | Value | Usage |
|-------|-------|-------|
| `--shadow-card` | `0 1px 2px rgba(26,31,36,.06), 0 1px 3px rgba(26,31,36,.04)` | 卡片轻分层 |
| `--shadow-overlay` | `0 4px 12px rgba(26,31,36,.1), 0 2px 4px rgba(26,31,36,.06)` | 浮层 / toast |
| `--shadow-modal` | `0 12px 32px rgba(26,31,36,.16)` | 模态 |

---

## Component Specs

### Buttons

```css
/* Primary Button —— 每屏最多一个 */
.btn-primary {
  background: var(--btn-primary-bg);
  color: var(--btn-primary-fg);
  border: 1px solid var(--btn-primary-border);
  padding: 0 var(--btn-padding-x-md);
  height: var(--btn-height-md);
  border-radius: var(--btn-radius);
  font-size: var(--btn-font-size);
  font-weight: var(--weight-medium);
  transition: var(--btn-transition);
  cursor: pointer;
}

.btn-primary:hover {
  background: var(--btn-primary-bg-hover);
}

.btn-primary:active {
  transform: translateY(1px);
  box-shadow: var(--shadow-none);
}

.btn-primary:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-ring-offset);
}

.btn-primary:disabled {
  background: var(--btn-disabled-bg);
  color: var(--btn-disabled-fg);
  border-color: var(--btn-disabled-border);
  cursor: not-allowed;
}

/* Secondary Button */
.btn-secondary {
  background: var(--btn-secondary-bg);
  color: var(--btn-secondary-fg);
  border: 1px solid var(--btn-secondary-border);
  height: var(--btn-height-md);
  border-radius: var(--btn-radius);
  transition: var(--btn-transition);
  cursor: pointer;
}

.btn-secondary:hover {
  background: var(--btn-secondary-bg-hover);
}
```

### Cards

```css
.card {
  background: var(--panel-bg);
  border: 1px solid var(--panel-border);
  border-radius: var(--panel-radius);
  padding: var(--panel-padding);
  box-shadow: var(--panel-shadow);
}
```

### Inputs

```css
.input {
  height: var(--input-height);
  padding: var(--input-padding-y) var(--input-padding-x);
  border: 1px solid var(--input-border);
  border-radius: var(--input-radius);
  background: var(--input-bg);
  color: var(--input-fg);
  font-size: var(--input-font-size);
  transition: border-color var(--motion-hover) var(--ease-move);
}

.input:focus-visible {
  border-color: var(--input-border-focus);
  outline: var(--focus-ring);
  outline-offset: var(--focus-ring-offset);
}

.input[aria-invalid="true"] {
  border-color: var(--input-border-error);
}
```

### Modals

```css
.modal-overlay {
  background: var(--dialog-backdrop);
}

.modal {
  background: var(--surface-card);
  border-radius: var(--dialog-radius);
  padding: var(--space-6);
  box-shadow: var(--dialog-shadow);
  max-width: var(--dialog-width);
  width: 90%;
}
```

---

## Style Guidelines

**Style:** 中后台核查工作台（不是营销落地页）

**Key Effects:** 轻过渡、hairline 分层、表格优先

### Page Pattern

**Pattern Name:** 三栏核查工作台

- **主角：** 中栏「费用事实单主表」占据最大视觉权重；左栏批次列表是导航、右栏引用链是下钻细节，两者权重低于主表
- **每屏一个 primary：** 主屏唯一主操作是「确认并写回」；其余一律次级或幽灵按钮
- **Section Order:** 顶部标题区（标题 + 一句说明 + 主操作）> 三栏工作区 > 底部状态条（批次汇总 / 耗时）
- **数据密度：** 表格行高 36px，粘性表头，数值列右对齐 + tabular-nums，超过 200 行分页

---

## Motion

**四档时长：** `--dur-1` 120ms（按钮 / 开关 / 勾选）· `--dur-2` 180ms（悬停 / 展开 / tooltip）·
`--dur-3` 240ms（面板 / 抽屉 / 弹窗）· `--dur-4` 320ms（路由切换 / 视图过渡）

**缓动：** 入场 `cubic-bezier(.2,.8,.2,1)`，出场 `cubic-bezier(.4,0,1,1)`，位移 `ease-in-out`

**动效只保留三处：** 按钮按下位移 1px、面板进出 240ms、批次切换 320ms。其余保持静态。

**降级：** 必须有 `@media (prefers-reduced-motion: reduce)` 块，把时长降到 0 或只保留透明度变化。

```css
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

- 不要在密集数据表上用带回弹（back.out）的入场动画，过冲在信息型界面上显得毛躁
- 超过 400ms 的操作必须给即时反馈，超过 2s 给进度条或可取消，超过 10s 给分步日志

---

## Anti-Patterns (Do NOT Use)


### Additional Forbidden Patterns

- ❌ **Emojis as icons** — Use SVG icons (Heroicons, Lucide, Simple Icons)
- ❌ **Missing cursor:pointer** — All clickable elements must have cursor:pointer
- ❌ **Layout-shifting hovers** — Avoid scale transforms that shift layout
- ❌ **Low contrast text** — Maintain 4.5:1 minimum contrast ratio
- ❌ **Instant state changes** — Always use transitions (150-300ms)
- ❌ **Invisible focus states** — Focus states must be visible for a11y

---

## Pre-Delivery Checklist

Before delivering any UI code, verify:

- [ ] No emojis used as icons (use SVG instead)
- [ ] All icons from consistent icon set (Heroicons/Lucide)
- [ ] `cursor-pointer` on all clickable elements
- [ ] Hover states with smooth transitions (150-300ms)
- [ ] Light mode: text contrast 4.5:1 minimum
- [ ] Focus states visible for keyboard navigation
- [ ] `prefers-reduced-motion` respected
- [ ] Responsive: 390px, 768px, 1024px, 1440px（桌面端主用 1440 / 1024）
- [ ] No content hidden behind fixed navbars
- [ ] No horizontal scroll on mobile

---

## 医院场景覆盖（`uis/UI_BASELINE.md` 优先，覆盖上方通用建议）

上面是通用生成结果，进入本项目前按以下条款改写。**逐条确认，不适用的写理由。**

### 必须改写的项

| 项 | 通用生成 | 本项目取值 |
|---|---|---|
| 主色 | 常为 `#2563EB` 这类通用蓝 | 取机构识别色；饱和度控制在 60% 以下；主色只用于主按钮、选中态、关键数据 |
| 强调色 | 常为亮橙 `#EA580C` | 至多保留一个，且不得用于装饰；告警一律走语义四色 |
| 背景 | `#F8FAFC` 冷白 | `#F7F8F8`；卡片 `#FFFFFF`，靠 hairline + 轻阴影分层 |
| 正文色 | `#1E293B` | `#1A1F24`；次要文字 `#5B6670`；占位 `#98A2AC` |
| 字体 | 常见 Fira Code 等技术感字体 | 中文落到 PingFang SC / HarmonyOS Sans / Source Han Sans / Microsoft YaHei；等宽只用于编码与数字列 |
| 语义色 | 单一 destructive | 四色齐全（本轮锁定值，见 `docs/ui-stack.md`）：success `#16A34A`、warning `#B45309`、danger `#DC2626`、info `#0369A1`；其中绿色填充态只用于圆点与图标，承载文字时改用 `#15803D` |
| 字号 | 常见 16px 起 | 界面基数 14px；阶梯 11/12/13/14/16/20/26/32；正文不小于 12px |
| 间距 | 4/8/16/24 | 保留，但表格行高按 36/32/44 三档 |

### 必须补齐的令牌（通用生成常为空）

- `--font-mono`：表格数字列与编码列
- `--radius-sm/md/lg`：4 / 6 / 8（本轮取值）
- `--shadow-card/overlay/modal`：卡片、弹层、模态三级，禁止超过三级
- `--dur-1..4` 与 `--ease-enter/exit/move`：120/180/240/320ms
- `--c-ring`：焦点环颜色，本轮取主色 `#0369A1`，2px + 2px 偏移

### 三条红线

1. 代码里除 `0`、`1px`、`100%` 外不得出现裸值，一律走令牌。
2. 每个可交互元素必须有焦点可见样式，`outline: none` 后必须补替代方案。
3. Web 端必须有 `prefers-reduced-motion` 降级；Qt 端必须有 `theme.qss` 覆盖十类以上控件。

### 验收

```bash
python3 cf_ui_ref.py --audit <项目根>
```

未通过项逐条修，不通过的交付视为未完成。
