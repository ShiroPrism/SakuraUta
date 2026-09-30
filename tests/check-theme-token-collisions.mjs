/**
 * 回归检查：主题 token 命名不得与 Tailwind 内置命名空间撞名（0.33.4 事故）。
 *
 * 用法：
 *   pnpm check:theme-tokens
 *   node --test "tests/check-theme-token-collisions.mjs"
 *
 * 环境无关：只读两个文本文件（`globals.css` 与 Tailwind 的 `theme.css`），不碰磁盘路径、
 * 不需要运行中的应用。
 *
 * 为什么这几条断言值得单独存在：0.33.4 的事故是**一个字**造成的 ——
 * `@theme inline` 里注册了 `--color-base`，而 `base` 正好是 Tailwind 内置的**字号档位名**
 * （`--text-base`）。Tailwind v4 的 `text-` 工具类同时消费 `--text-*`（字号）与 `--color-*`
 * （颜色），撞名后生成出来的是
 *
 *     .text-base { color: var(--ok-base); }        ← 实测，且**字号版本根本不生成**
 *
 * 也就是「把字涂成页面底色」：亮色 `#FAFAFA`、暗色 `#111113`，两边都和背景同色 ⇒ 文字不可见。
 * 它在亮色模式里**和正常黑字长得一样几乎无法分辨**，只在暗色下暴露，所以极难靠人眼回归。
 * 这一条错法**没有任何运行时错误、typecheck 与 build 也全绿**，只能用静态命名检查兜住。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GLOBALS_CSS = join(ROOT, 'apps/desktop/src/renderer/styles/globals.css');
const TW_THEME_CSS = join(ROOT, 'apps/desktop/node_modules/tailwindcss/theme.css');

/** 注释里会引用 token 名（比如解释这条事故时），必须先剥掉，否则会误报。 */
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

const globals = stripComments(readFileSync(GLOBALS_CSS, 'utf-8'));

/** 取某个 at-rule 块（`@theme inline { … }` / `@layer base { … }`）的正文。 */
const blockBody = (css, header) => {
  const start = css.indexOf(header);
  if (start < 0) return null;
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') {
      depth--;
      if (depth === 0) return css.slice(css.indexOf('{', start) + 1, i);
    }
  }
  return null;
};

const registeredColorNames = () => {
  const body = blockBody(globals, '@theme inline');
  assert.ok(body, 'globals.css 里找不到 @theme inline 块');
  return new Set([...body.matchAll(/--color-([a-z0-9-]+)\s*:/g)].map((m) => m[1]));
};

/** Tailwind 内置字号档位名。真源是它自己的 theme.css；取不到时退回 13 个已知档位。 */
const TAILWIND_TEXT_SCALE_FALLBACK = [
  'xs',
  'sm',
  'base',
  'lg',
  'xl',
  '2xl',
  '3xl',
  '4xl',
  '5xl',
  '6xl',
  '7xl',
  '8xl',
  '9xl'
];
const tailwindTextScale = () => {
  if (!existsSync(TW_THEME_CSS)) return { names: new Set(TAILWIND_TEXT_SCALE_FALLBACK), source: 'fallback' };
  const css = stripComments(readFileSync(TW_THEME_CSS, 'utf-8'));
  return {
    names: new Set([...css.matchAll(/--text-([a-z0-9]+)\s*:/g)].map((m) => m[1])),
    source: 'tailwindcss/theme.css'
  };
};

test('@theme inline 注册的 --color-* 不得与 Tailwind 内置 --text-* 档位名撞名', () => {
  const { names: scale, source } = tailwindTextScale();
  const colors = registeredColorNames();
  const collisions = [...colors].filter((name) => scale.has(name));
  assert.deepEqual(
    collisions,
    [],
    `以下 --color-* 名与 Tailwind 内置字号档位（${source}）撞名：${collisions.join(', ')}；` +
      '撞名会让 `text-<名>` 生成成颜色规则（把字涂成该颜色）而不是字号，见 0.33.4。'
  );
  assert.ok(colors.size > 20, `--color-* 只解析出 ${colors.size} 个，解析逻辑可能已失效`);
});

test('回归：--color-base 不得复活（0.33.4 事故的直接断言）', () => {
  const colors = registeredColorNames();
  assert.equal(colors.has('base'), false, '--color-base 会劫持 `text-base`，把文字涂成页面底色（#FAFAFA / #111113）');
});

test('内置档位清单未静默失效（真源与兜底一致）', () => {
  const { names, source } = tailwindTextScale();
  if (source === 'fallback') return; // 没装依赖时跳过，不误报
  for (const known of TAILWIND_TEXT_SCALE_FALLBACK) {
    assert.ok(names.has(known), `Tailwind 内置档位里没有 ${known}？兜底清单已过期，请更新。`);
  }
});

test('安全网：@layer base 必须给 body 一个基准文字色（0.33.3）', () => {
  const body = blockBody(globals, '@layer base');
  assert.ok(body, 'globals.css 里找不到 @layer base 块');
  const bodyRule = blockBody(body, 'body');
  assert.ok(bodyRule, '@layer base 里缺少 body 规则 —— 少了它就没人拦「漏写颜色类 → 继承到纯黑」');
  assert.match(
    bodyRule,
    /@apply\s+text-foreground|color:\s*var\(--ok-text-primary\)/,
    'body 的基准文字色必须是 text-foreground / --ok-text-primary（0.33.3 补上，注释标了不可删）'
  );
});
