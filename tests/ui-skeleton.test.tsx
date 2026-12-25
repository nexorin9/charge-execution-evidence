/**
 * 主屏灰度骨架自检（任务 3）。
 *
 * 断言口径：
 *   1. 三栏齐备：左批次列表 / 中费用事实单主表 / 右引用链下钻面板；
 *   2. 主表规格：粘性表头、数值列右对齐 + tabular-nums、超过 200 行分页；
 *   3. 七态齐备：默认 / 悬停 / 按下 / 焦点可见 / 禁用 / 加载 / 空与错；
 *   4. 动效降级：prefers-reduced-motion 块存在且把时长归零；
 *   5. 界面代码零裸色值、零 emoji 当图标。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';

import { App } from '../src/ui/App';
import { FactTable } from '../src/ui/components/FactTable';
import { PAGE_SIZE, paginate } from '../src/ui/pagination';
import { SKELETON_ROW_COUNT } from '../src/ui/skeleton';
import type { FactRowView } from '../src/ui/types';

const ROOT = process.cwd();
const UI_DIR = resolve(ROOT, 'src', 'ui');

function listFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      listFiles(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

/** 界面样式文件拼成一大坨，供静态断言用 */
const styleBlob = listFiles(resolve(UI_DIR, 'styles'))
  .filter((file) => file.endsWith('.css'))
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');

const uiCodeBlob = listFiles(UI_DIR)
  .filter((file) => /\.(ts|tsx|css)$/.test(file))
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');

/** 造一批结构完整的行：只用于本测试的渲染断言，不落成任何夹具 */
function makeRows(count: number): FactRowView[] {
  return Array.from({ length: count }, (_, index) => ({
    charge_line_id: `CL-${String(index + 1).padStart(4, '0')}`,
    item_name: '测试收费项目',
    amount: 100 + index,
    quantity: 1,
    unit: '次',
    charge_date: '2024-11-05',
    dept_name: '测试科室',
    execution_uid: `EX-${String(index + 1).padStart(4, '0')}`,
    bind_state: '已装配' as const,
    basis_clause: '测试依据条款',
    source_row_ref: 'test-sample.csv#1',
  }));
}

describe('主屏骨架 · 三栏布局', () => {
  const html = renderToStaticMarkup(<App />);

  it('左栏批次列表、中栏主表、右栏引用链面板同时在场', () => {
    expect(html).toContain('data-testid="batch-sidebar"');
    expect(html).toContain('data-testid="fact-table"');
    expect(html).toContain('data-testid="evidence-panel"');
    expect(html).toContain('data-testid="app-main"');
  });

  it('默认落在灰度骨架态：主表出表头与 6 行占位灰条，不出业务字段', () => {
    expect(html).toContain('data-screen-state="skeleton"');
    expect(html).toContain('<thead>');
    expect((html.match(/fact-row--placeholder/g) ?? []).length).toBe(SKELETON_ROW_COUNT);
    // 占位行里只有灰条，没有费用行标识
    expect(html).not.toContain('CL-0001');
  });

  it('右栏未选中行时给空态文案与下一步说明', () => {
    expect(html).toContain('data-testid="evidence-empty"');
    expect(html).toContain('选中一行费用');
  });

  it('页头只有一个 primary 主动作（装配本批次）', () => {
    expect((html.match(/btn--primary/g) ?? []).length).toBe(1);
    expect(html).toContain('装配本批次');
  });
});

describe('主屏骨架 · 七态齐备', () => {
  it('加载态：骨架条 + 进度文案', () => {
    const html = renderToStaticMarkup(<App state="loading" />);
    expect(html).toContain('data-testid="state-loading"');
    expect(html).toContain('正在装配本批次');
    expect(html).toContain('skeleton-line');
  });

  it('空态：给下一步动作，不写「暂无数据」', () => {
    const html = renderToStaticMarkup(<App state="empty" />);
    expect(html).toContain('data-testid="state-empty"');
    expect(html).toContain('settlement-inbox');
    expect(html).not.toContain('暂无数据');
  });

  it('错态：说清错在哪 + 怎么改 + 错误码 + 重试入口', () => {
    const html = renderToStaticMarkup(<App state="error" />);
    expect(html).toContain('data-testid="state-error"');
    expect(html).toContain('E_HTTP_401');
    expect(html).toContain('重新装配');
  });

  it('禁用态：分页按钮在首页 / 末页被禁用', () => {
    const rows = makeRows(PAGE_SIZE + 1);
    const first = renderToStaticMarkup(<FactTable rows={rows} page={1} />);
    expect(first).toContain('data-testid="fact-table-pager"');
    expect(first).toContain('disabled=""');
  });

  it('样式层：悬停 / 按下 / 焦点可见 / 禁用四态规则齐备', () => {
    expect(styleBlob).toContain('.btn--primary:hover');
    expect(styleBlob).toContain('.btn--secondary:hover');
    expect(styleBlob).toContain('.batch-item:hover');
    expect(styleBlob).toContain('.fact-row:hover');
    expect(styleBlob).toContain('.btn:active');
    expect(styleBlob).toContain(':focus-visible');
    expect(styleBlob).toContain('.btn:disabled');
  });

  it('样式层：加载骨架 / 空态 / 错态三类容器齐备', () => {
    expect(styleBlob).toContain('.state-block--loading');
    expect(styleBlob).toContain('.state-block--empty');
    expect(styleBlob).toContain('.state-block--error');
    expect(styleBlob).toContain('.skeleton-line');
  });
});

describe('主屏骨架 · 主表规格', () => {
  it('表头粘性固定 + 数值列右对齐 + tabular-nums', () => {
    expect(styleBlob).toContain('position: sticky');
    expect(styleBlob).toContain('text-align: right');
    expect(styleBlob).toContain('font-variant-numeric: tabular-nums');
  });

  it('行渲染带状态标签与可点回的原始行号', () => {
    const html = renderToStaticMarkup(<FactTable rows={makeRows(3)} />);
    expect(html).toContain('class="chip chip--assembled"');
    expect(html).toContain('CL-0001');
    expect(html).toContain('test-sample.csv#1');
  });

  it('超过 200 行才出分页条，未超时不出现', () => {
    const small = renderToStaticMarkup(<FactTable rows={makeRows(10)} />);
    expect(small).not.toContain('data-testid="fact-table-pager"');

    const big = renderToStaticMarkup(<FactTable rows={makeRows(PAGE_SIZE + 1)} />);
    expect(big).toContain('data-testid="fact-table-pager"');
    expect(big).toContain('共 201 行');
  });
});

describe('分页口径', () => {
  it('页码越界回落到最后一页，不抛错', () => {
    const rows = makeRows(201);
    expect(paginate(rows, 1).page).toBe(1);
    expect(paginate(rows, 99).page).toBe(2);
    expect(paginate(rows, 0).page).toBe(1);
    expect(paginate([], 1).pageCount).toBe(1);
  });

  it('单页最多 200 行', () => {
    const slice = paginate(makeRows(201), 1);
    expect(slice.rows.length).toBe(PAGE_SIZE);
    expect(paginate(makeRows(201), 2).rows.length).toBe(1);
  });
});

describe('界面代码 · 令牌纪律与动效降级', () => {
  it('prefers-reduced-motion 降级块存在且把时长归零', () => {
    expect(styleBlob).toContain('prefers-reduced-motion');
    expect(styleBlob).toContain('--dur-1: 0ms');
    expect(styleBlob).toContain('--dur-4: 0ms');
  });

  it('界面代码零裸色值', () => {
    const literals = uiCodeBlob.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/g) ?? [];
    expect(literals).toEqual([]);
  });

  it('界面代码零裸字号（font-size 一律走令牌）', () => {
    expect(uiCodeBlob.match(/font-size\s*:\s*[^;]*\d\s*px/g) ?? []).toEqual([]);
  });

  it('界面代码零 emoji 当图标', () => {
    const emoji = uiCodeBlob.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2B00}-\u{2BFF}]/u) ?? [];
    expect(emoji).toEqual([]);
  });
});
