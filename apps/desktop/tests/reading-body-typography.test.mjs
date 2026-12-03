/**
 * 阅读正文（Reading Body）16px / 26px 的静态契约。
 *
 * 段落详情由 grammar-panel.test.mjs 覆盖；本文件钉住 DESIGN.md / CONTEXT.md
 * 的层级定义，以及搜索命中歌词与 Anki 选句歌词两个阅读面。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasAnyTokenReading } from '../src/renderer/utils/tokenDisplay.ts';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');
const repoRoot = path.join(here, '..', '..', '..');

const readText = (filePath) => fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');

function openingTagBefore(source, tagName, needle) {
  const needleAt = source.indexOf(needle);
  assert.ok(needleAt >= 0, `找不到模板片段：${needle}`);
  const tagAt = source.lastIndexOf(`<${tagName}`, needleAt);
  // Attribute values may contain `>` (e.g. `v-if="items.length > 0"`); scan outside quotes.
  let tagEnd = -1;
  let quote = null;
  for (let index = tagAt; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '>') {
      tagEnd = index;
      break;
    }
  }
  assert.ok(tagAt >= 0 && tagEnd > tagAt, `找不到 ${tagName} 开标签：${needle}`);
  return source.slice(tagAt, tagEnd + 1);
}

test('hasAnyTokenReading：读音槽按整个展示行判定', () => {
  const token = (surface, reading) => ({ surface, base: surface, reading });

  assert.equal(
    hasAnyTokenReading([token('I', ''), token("'m", ''), token('starting', ''), token('with', '')]),
    false,
    '英语整行无读音时不得保留空槽'
  );
  assert.equal(
    hasAnyTokenReading([token('Leo', ''), token('need', 'にーど'), token('初音ミク', 'はつねみく')]),
    true,
    '同一行只要有一个词有读音，整行都占槽'
  );
  assert.equal(hasAnyTokenReading([]), false);
  assert.equal(hasAnyTokenReading([token('I', '   ')]), false, '空白读音不算有读音');
});

test('搜索命中歌词使用 16px / 26px 阅读正文', () => {
  const source = readText(path.join(renderer, 'components', 'SongHitsCard.vue'));
  const tag = openingTagBefore(source, 'p', 'hit.matches && hit.matches.length > 0');

  assert.match(tag, /text-\[16px\]/);
  assert.match(tag, /leading-\[26px\]/);
  assert.doesNotMatch(tag, /text-sm\b/);
  assert.doesNotMatch(tag, /leading-\[1\.5\]/);

  // 标题、时间与按钮属于辅助 / 控件层，不得随命中歌词一起升到 16px。
  assert.match(openingTagBefore(source, 'span', '@ {{ formatTime(hit.time) }}'), /text-xs\b/);
  assert.match(openingTagBefore(source, 'div', '{{ displayTitle }}'), /text-sm\b/);
});

test('Anki 选句歌词使用 16px / 26px 阅读正文，译文保持辅助层', () => {
  const source = readText(path.join(renderer, 'components', 'anki', 'AnkiCardDialog.vue'));
  const lyricTag = openingTagBefore(source, 'span', '{{ line.rawText }}');
  const translationTag = openingTagBefore(source, 'div', '{{ line.translationText }}');

  assert.match(lyricTag, /text-\[16px\]/);
  assert.match(lyricTag, /leading-\[26px\]/);
  assert.doesNotMatch(lyricTag, /text-sm\b/);
  assert.match(translationTag, /text-xs/);
  assert.match(translationTag, /leading-5/);

  // 底部表单与状态反馈仍是辅助 / 控件层。
  assert.match(openingTagBefore(source, 'label', "t('anki.card.deckLabel')"), /text-\[10px\]/);
  assert.equal(zhCN.anki.card.deckLabel, '牌组名称');
  assert.equal(en.anki.card.deckLabel, 'Deck Name');
  assert.match(openingTagBefore(source, 'input', 'v-model="localDeckName"'), /text-sm\b/);
});

test('歌词元信息词块与纯文本回退统一 16px / 26px，附加行保持辅助层', () => {
  const tokenFlow = readText(path.join(renderer, 'components', 'tokenizer', 'TokenPillFlow.vue'));
  const wordFormTag = openingTagBefore(tokenFlow, 'span', '{{ token.surface }}');

  assert.match(wordFormTag, /text-\[16px\]/);
  assert.match(wordFormTag, /leading-\[26px\]/);
  assert.doesNotMatch(wordFormTag, /text-\[15px\]/);
  assert.doesNotMatch(wordFormTag, /leading-snug/);
  assert.doesNotMatch(tokenFlow, /text-\[15px\]/);
  assert.doesNotMatch(tokenFlow, /leading-snug/);
  const inlineReadingTag = openingTagBefore(tokenFlow, 'span', "{{ token.reading || '' }}");
  assert.match(inlineReadingTag, /v-if="hasAnyReading"/, '读音槽必须按整行判定');
  assert.match(inlineReadingTag, /block min-h-\[1\.25em\] text-\[10px\] leading-tight/, '有读音时读音槽保持标签层行高');
  assert.match(tokenFlow, /hasAnyTokenReading/, '词块流必须复用整行读音判定');
  assert.match(tokenFlow, /const props = defineProps<Props>\(\)/);
  assert.match(
    tokenFlow,
    /const hasAnyReading = computed\(\(\) => hasAnyTokenReading\(props\.tokens\)\)/,
    '词块流必须按整行 tokens 计算读音槽'
  );
  assert.doesNotMatch(tokenFlow, /v-if="token\.reading"/, '不得退回逐词判定');
  assert.match(openingTagBefore(tokenFlow, 'span', '{{ posLabel(token) }}'), /text-\[10px\]/, '词性保持标签层');

  const tokenizationPanel = readText(path.join(renderer, 'components', 'TokenizationPanel.vue'));
  const compactReadingTag = openingTagBefore(tokenizationPanel, 'div', "{{ token.reading || '' }}");
  assert.match(compactReadingTag, /v-if="hasAnyReading"/, '紧凑词卡读音槽必须按整行判定');
  assert.match(compactReadingTag, /mb-0\.5 h-4 text-xs/, '有读音时紧凑词卡读音槽保持 16px 行盒');
  assert.match(tokenizationPanel, /hasAnyTokenReading/, '紧凑词卡必须复用整行读音判定');
  assert.match(
    tokenizationPanel,
    /const hasAnyReading = computed\(\(\) => hasAnyTokenReading\(displayableTokens\.value\)\)/,
    '紧凑词卡必须按展示词元计算读音槽'
  );
  const compactCardTag = openingTagBefore(tokenizationPanel, 'button', 'v-for="(token, index) in displayableTokens"');
  assert.doesNotMatch(compactCardTag, /\sclass="[^"]*min-h-\[96px\]/, '96px 高度不得是无条件静态类');
  assert.match(
    compactCardTag,
    /:class="hasAnyReading \? 'min-h-\[96px\]' : ''"/,
    '只有整行有读音时才保留 96px 对齐高度'
  );
  assert.match(
    tokenizationPanel,
    /v-if="token\.pos" :class="hasAnyReading \? 'mt-auto pt-1\.5' : 'mt-2'"/,
    '无读音行词性紧跟词形，有读音行仍底部对齐'
  );

  const metadata = readText(path.join(renderer, 'components', 'LyricsMetadataPanel.vue'));
  const fallbackTag = openingTagBefore(metadata, 'p', "{{ entry.rawText || ' ' }}");
  assert.match(fallbackTag, /leading-\[26px\]/);
  assert.doesNotMatch(fallbackTag, /leading-7\b/);
  assert.doesNotMatch(fallbackTag, /text-base\b/);
  assert.doesNotMatch(fallbackTag, /text-\[15px\]/);

  for (const needle of ['{{ entry.romajiText }}', '{{ entry.translationText }}']) {
    const auxiliaryTag = openingTagBefore(metadata, 'p', needle);
    assert.match(auxiliaryTag, /text-sm\b/, `${needle} 保持 14px 辅助层`);
    assert.match(auxiliaryTag, /leading-6\b/, `${needle} 保持辅助行高`);
  }
});

test('DESIGN.md 与 CONTEXT.md 固化阅读正文 / 辅助说明边界', () => {
  const design = readText(path.join(repoRoot, 'DESIGN.md'));
  const context = readText(path.join(repoRoot, 'CONTEXT.md'));

  assert.doesNotMatch(design, /15px、行高 28px/);
  assert.doesNotMatch(design, /15px、行高/, '语法详情原文不得再写 15px 行高');
  assert.match(design, /16px、行高 26px/);
  assert.match(design, /阅读正文/);
  assert.match(design, /辅助说明/);
  assert.match(design, /Supporting Text[^\n]*14px/);
  assert.match(design, /Label \/ Control[^\n]*12px/);
  assert.match(design, /Windows 100% \/ 125% \/ 150% \/ 175% \/ 200%/);
  assert.match(design, /阅读正文不得用 15px/, '必须写明 15px 不得用于阅读正文');
  assert.match(design, /词典结果[\s\S]{0,120}16px \/ 1\.65/, 'DESIGN.md 必须写明词典释义的 16px / 1.65 基础排版');
  assert.match(
    design,
    /Token Block:[^\n]*词形为阅读正文 16px \/ 26px；纯文本回退与词块模式同字号、同行高/,
    'DESIGN.md 必须锁定词块与纯文本回退的统一阅读正文'
  );
  assert.match(design, /Source Lines:[^\n]*1em 悬挂缩进；相邻歌词行使用 8px 组间距/);
  assert.match(
    design,
    /同一展示行只要有一个词有读音，整行词块保留读音槽；整行无读音（如英语歌词）收起，不得强制留白/,
    '读音槽必须按展示行判定，不得恒定占位'
  );
  for (const fragment of ['语法解释', '释义', '备注', '替代理解', '跨行来源', '语法说明', '补充信息', '关系解释']) {
    assert.ok(design.includes(fragment), `DESIGN.md 的 Body Text 条款必须点名「${fragment}」`);
  }

  assert.match(context, /阅读正文（Reading Body）/);
  assert.match(context, /辅助说明（Supporting Text）/);
  assert.match(context, /不等于所有 14px 以上/);
});

test('段落详情不再有 15px 阅读正文，状态列与基线契约保留', () => {
  const source = readText(path.join(renderer, 'components', 'GrammarBlockDetailPanel.vue'));
  const [template] = source.split('<script setup');
  const sourceLineTag = openingTagBefore(template, 'li', 'v-for="line in block.sourceLines"');

  assert.doesNotMatch(template, /text-\[15px\]/, '详情模板不得残留 15px 阅读正文');
  assert.doesNotMatch(template, /leading-7\b/, '详情模板不得残留 28px 行高');
  assert.doesNotMatch(sourceLineTag, /items-center/, '原文行不得退回垂直居中');
  assert.match(
    sourceLineTag,
    /grid-cols-\[minmax\(0,1fr\)_56px\] items-baseline[^"]*text-\[16px\][^"]*leading-\[26px\]/,
    '原文行必须同时是 56px 状态列 + 基线对齐 + 16px / 26px'
  );
  assert.match(
    template,
    /<span class="flex h-4 items-baseline justify-end text-\[12px\] leading-4">/,
    '状态格必须保持 16px 高占位，并用基线对齐'
  );
});
