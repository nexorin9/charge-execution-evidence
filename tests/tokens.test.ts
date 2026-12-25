/**
 * 设计令牌自检（任务 2）。
 *
 * 断言口径：
 *   1. 四个令牌产物齐备：tokens.css / tokens.json / semantic.css / docs/DESIGN.md；
 *   2. tokens.css 是**唯一**允许出现裸色值的文件 —— 裸色值只允许落在 PRIMITIVES 区块内；
 *   3. semantic.css 只允许 var() 引用：零裸色值、零裸字号，且每个 var(--x) 都能在
 *      tokens.css 或 semantic.css 里找到定义（无悬空引用）；
 *   4. 主色 + 语义四色齐备，字号阶梯 8 档、8px 间距栅格 8 档、动效四档时长齐备；
 *   5. tokens.json 可解析，每条 {组.键} 别名引用都能解析到真实原始令牌，
 *      且原始层取值与 tokens.css 逐条一致（防止两份令牌漂移）；
 *   6. 业务代码 src/** 里没有裸色值 / 裸字号；
 *   7. 界面面（design-system + src）里没有 emoji 当图标。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';

const ROOT = process.cwd();
const DESIGN_DIR = resolve(ROOT, 'design-system', 'default');

const tokensCss = readFileSync(resolve(DESIGN_DIR, 'tokens.css'), 'utf8');
const semanticCss = readFileSync(resolve(DESIGN_DIR, 'semantic.css'), 'utf8');
const tokensJsonRaw = readFileSync(resolve(DESIGN_DIR, 'tokens.json'), 'utf8');
const designDoc = readFileSync(resolve(ROOT, 'docs', 'DESIGN.md'), 'utf8');

/** 裸色值：十六进制 / rgb() / rgba() / hsl() / hsla() */
const COLOR_LITERAL = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/g;
/** CSS 具名颜色关键字（语义层里一个都不该出现） */
const NAMED_COLOR =
  /\b(?:transparent|white|black|red|green|blue|yellow|orange|purple|pink|cyan|magenta|gray|grey|silver|navy|teal|olive|maroon|lime|aqua|fuchsia)\b/i;
/** emoji（界面面禁止 emoji 当图标） */
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2B00}-\u{2BFF}]/u;

function cssTokens(css: string): Map<string, string> {
  const map = new Map<string, string>();
  const re = /--([a-zA-Z0-9-]+)\s*:\s*([^;]+);/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css)) !== null) {
    map.set(m[1], m[2].trim());
  }
  return map;
}

/** 去掉注释，避免注释里的说明文字被当成实际声明 */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

const primitivesBlock = (() => {
  const start = tokensCss.indexOf('PRIMITIVES ——');
  const end = tokensCss.indexOf('END PRIMITIVES');
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return { start, end };
})();

const primitives = cssTokens(stripComments(tokensCss.slice(primitivesBlock.start, primitivesBlock.end)));
const semantic = cssTokens(stripComments(semanticCss));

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

describe('设计令牌 · 产物齐备', () => {
  it('四个产物文件都在', () => {
    for (const rel of [
      'design-system/default/tokens.css',
      'design-system/default/tokens.json',
      'design-system/default/semantic.css',
      'docs/DESIGN.md',
    ]) {
      expect(readFileSync(resolve(ROOT, rel), 'utf8').length).toBeGreaterThan(0);
    }
  });

  it('docs/DESIGN.md 覆盖色板 / 字体栈 / 数字对齐 / 七态 / 图标方案', () => {
    for (const kw of ['色板', 'PingFang SC', 'tabular-nums', '七态', 'Lucide', '语义四色']) {
      expect(designDoc).toContain(kw);
    }
  });
});

describe('设计令牌 · 裸值纪律', () => {
  it('tokens.css 的裸色值只出现在 PRIMITIVES 区块内', () => {
    const outside = stripComments(
      tokensCss.slice(0, primitivesBlock.start) + tokensCss.slice(primitivesBlock.end),
    );
    const hits = outside.match(COLOR_LITERAL);
    expect(hits ?? []).toEqual([]);
  });

  it('semantic.css 零裸色值、零具名颜色', () => {
    const body = stripComments(semanticCss);
    expect(body.match(COLOR_LITERAL) ?? []).toEqual([]);
    // 具名颜色只在**声明值**里查（var() 引用的令牌名本身允许出现 transparent 之类的词）
    for (const [name, value] of semantic) {
      const literal = value.replace(/var\(--[a-zA-Z0-9-]+\)/g, '');
      expect(literal.match(NAMED_COLOR) ?? [], name).toEqual([]);
    }
  });

  it('semantic.css 里所有 font-size 走 var()，无裸字号', () => {
    const body = stripComments(semanticCss);
    const declarations = body.match(/font-size\s*:\s*[^;]+;/g) ?? [];
    for (const decl of declarations) {
      expect(decl).toMatch(/var\(--/);
    }
    // 不允许出现 px 单位的 font-size
    expect(body.match(/font-size\s*:\s*[^;]*\d\s*px/g) ?? []).toEqual([]);
  });

  it('semantic.css 无悬空 var() 引用', () => {
    const refs = new Set<string>();
    const re = /var\(--([a-zA-Z0-9-]+)\)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(semanticCss)) !== null) {
      refs.add(m[1]);
    }
    expect(refs.size).toBeGreaterThan(30);
    for (const ref of refs) {
      expect(primitives.has(ref) || semantic.has(ref)).toBe(true);
    }
  });

  it('业务代码 src/** 没有裸色值与裸字号', () => {
    const srcFiles = listFiles(resolve(ROOT, 'src')).filter((f) => /\.(ts|tsx|css)$/.test(f));
    for (const file of srcFiles) {
      const body = stripComments(readFileSync(file, 'utf8'));
      expect(body.match(COLOR_LITERAL) ?? [], file).toEqual([]);
      expect(body.match(/font-size\s*:\s*[^;]*\d\s*px/g) ?? [], file).toEqual([]);
    }
  });
});

describe('设计令牌 · 主色与语义四色', () => {
  it('tokens.css 主色与语义四色齐备', () => {
    expect(primitives.get('c-primary')).toBe('#0369A1');
    expect(primitives.get('c-success')).toBe('#16A34A');
    expect(primitives.get('c-warning')).toBe('#B45309');
    expect(primitives.get('c-danger')).toBe('#DC2626');
    expect(primitives.get('c-info')).toBe('#0369A1');
  });

  it('语义层给出六态状态色别名（颜色 + 文字双表达）', () => {
    for (const key of [
      'status-pending-fg',
      'status-pending-bg',
      'status-pending-dot',
      'status-confirmed-fg',
      'status-confirmed-bg',
      'status-rejected-fg',
      'status-rejected-bg',
      'status-written-fg',
      'status-written-bg',
    ]) {
      expect(semantic.has(key), key).toBe(true);
    }
  });

  it('焦点环令牌齐备（每个可交互元素都要有焦点可见）', () => {
    expect(semantic.get('focus-ring')).toContain('var(--c-ring)');
    expect(semantic.get('focus-ring-offset')).toBe('2px');
  });
});

describe('设计令牌 · 字号 / 间距 / 动效三组阶梯', () => {
  it('字号阶梯 8 档且单位为 rem', () => {
    const steps = ['2xs', 'xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl'];
    for (const step of steps) {
      const value = primitives.get(`text-${step}`);
      expect(value, step).toBeDefined();
      expect(value, step).toMatch(/rem$/);
    }
  });

  it('间距栅格以 8px 为主格（8 档）', () => {
    for (const step of ['1', '2', '3', '4', '5', '6', '8', '10']) {
      expect(primitives.get(`space-${step}`), step).toBeDefined();
    }
    expect(primitives.get('space-2')).toBe('8px');
    expect(primitives.get('space-4')).toBe('16px');
  });

  it('动效四档时长齐备', () => {
    expect(primitives.get('dur-1')).toBe('120ms');
    expect(primitives.get('dur-2')).toBe('180ms');
    expect(primitives.get('dur-3')).toBe('240ms');
    expect(primitives.get('dur-4')).toBe('320ms');
  });

  it('中文系统字体栈落到 PingFang SC / 微软雅黑，且不引联网字体', () => {
    const fontSans = primitives.get('font-sans') ?? '';
    expect(fontSans).toContain('PingFang SC');
    expect(fontSans).toContain('Microsoft YaHei');
    expect(fontSans).not.toMatch(/https?:|@import/);
  });
});

describe('设计令牌 · tokens.json 与 tokens.css 不漂移', () => {
  const tokensJson = JSON.parse(tokensJsonRaw);

  it('JSON 可解析且含原始层与语义层', () => {
    expect(tokensJson.color).toBeDefined();
    expect(tokensJson.semantic).toBeDefined();
    expect(tokensJson.$description).toContain('医保费用执行举证');
  });

  it('每条 {组.键} 别名引用都能解析到真实原始令牌', () => {
    const resolveRef = (ref: string): unknown => {
      const path = ref.replace(/^\{|\}$/g, '').split('.');
      let cursor: Record<string, unknown> | undefined = tokensJson;
      for (const key of path) {
        cursor = cursor?.[key] as Record<string, unknown> | undefined;
        if (!cursor) return undefined;
      }
      return (cursor as { $value?: unknown }).$value ?? cursor;
    };

    const refs: string[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      if (node && typeof node === 'object') {
        for (const [key, value] of Object.entries(node)) {
          if (key === '$value' && typeof value === 'string' && value.startsWith('{')) {
            refs.push(value);
          } else {
            walk(value);
          }
        }
      }
    };
    walk(tokensJson.semantic);

    expect(refs.length).toBeGreaterThan(40);
    for (const ref of refs) {
      const resolved = resolveRef(ref);
      expect(resolved, ref).toBeDefined();
    }
  });

  it('原始层关键取值与 tokens.css 逐条一致', () => {
    const pairs: Array<[string, string]> = [
      ['color.primary', '#0369A1'],
      ['color.accent', '#16A34A'],
      ['color.warning', '#B45309'],
      ['color.danger', '#DC2626'],
      ['color.info', '#0369A1'],
      ['color.primary-ink', '#0C4A6E'],
      ['color.bg-page', '#F7F8F8'],
      ['color.text-secondary', '#5B6670'],
      ['duration.1', '120ms'],
      ['duration.3', '240ms'],
      ['duration.4', '320ms'],
      ['space.4', '16px'],
      ['radius.md', '6px'],
    ];
    for (const [path, expected] of pairs) {
      const [group, key] = path.split('.');
      const node = (tokensJson as Record<string, Record<string, { $value: string }>>)[group];
      expect(node[key].$value, path).toBe(expected);
    }
  });
});

describe('设计令牌 · 界面面不用 emoji 当图标', () => {
  it('design-system/ 与 src/ 的代码面里没有 emoji 字符', () => {
    const files = [
      ...listFiles(resolve(ROOT, 'design-system')),
      ...listFiles(resolve(ROOT, 'src')),
    ];
    for (const file of files) {
      // 规则针对**会被渲染出来的界面面**：代码与样式文件；生成器产出的说明文档不在此列
      if (!/\.(ts|tsx|css|json)$/.test(file)) continue;
      const body = readFileSync(file, 'utf8');
      expect(body.match(EMOJI) ?? [], file).toEqual([]);
    }
  });
});
