/**
 * Anki 弹窗命中行目标词高亮：token 词典形匹配、多 token、重复出现、子串兜底与模板契约。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildAnkiHitHighlightSegments } from '../src/renderer/utils/ankiHitHighlight.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIALOG_PATH = path.join(HERE, '..', 'src', 'renderer', 'components', 'anki', 'AnkiCardDialog.vue');

function assertPreservesRawText(rawText, segments) {
  assert.equal(
    segments.map((segment) => segment.text).join(''),
    rawText,
    '高亮片段必须完整保留原文，不得拼造或丢失字符'
  );
}

test('活用形日语：token 的词典形命中目标词时高亮原文中的活用形', () => {
  const rawText = 'かき鳴らせ 叫べ';
  const tokens = [
    { surface: 'かき鳴らせ', base: '掻き鳴らす' },
    { surface: '叫べ', base: '叫ぶ' }
  ];
  const segments = buildAnkiHitHighlightSegments(rawText, tokens, '掻き鳴らす', 'かき鳴らせ');

  assert.deepEqual(segments, [
    { text: 'かき鳴らせ', matched: true },
    { text: ' 叫べ', matched: false }
  ]);
  assertPreservesRawText(rawText, segments);
});

test('多 token：连续 token 的词典形拼接命中时整段高亮原文词形', () => {
  const rawText = '僕は気になっていた';
  const tokens = [
    { surface: '僕', base: '僕' },
    { surface: 'は', base: 'は' },
    { surface: '気', base: '気' },
    { surface: 'に', base: 'に' },
    { surface: 'なって', base: 'なる' },
    { surface: 'いた', base: 'いる' }
  ];
  const segments = buildAnkiHitHighlightSegments(rawText, tokens, '気になる', 'なって');

  assert.deepEqual(segments, [
    { text: '僕は', matched: false },
    { text: '気になって', matched: true },
    { text: 'いた', matched: false }
  ]);
  assertPreservesRawText(rawText, segments);
});

test('重复出现：同一目标词在多处出现时全部高亮', () => {
  const rawText = '猫と猫';
  const tokens = [
    { surface: '猫', base: '猫' },
    { surface: 'と', base: 'と' },
    { surface: '猫', base: '猫' }
  ];
  const segments = buildAnkiHitHighlightSegments(rawText, tokens, '猫', '猫');

  assert.deepEqual(segments, [
    { text: '猫', matched: true },
    { text: 'と', matched: false },
    { text: '猫', matched: true }
  ]);
  assertPreservesRawText(rawText, segments);
});

test('子串兜底：token 未命中时优先使用 pronunciationSource.surface，并高亮所有出现位置', () => {
  const rawText = 'かき鳴らせ、かき鳴らせ';
  const tokens = [{ surface: 'かき鳴らせ', base: '別語' }];
  const segments = buildAnkiHitHighlightSegments(rawText, tokens, '掻き鳴らす', 'かき鳴らせ');

  assert.deepEqual(segments, [
    { text: 'かき鳴らせ', matched: true },
    { text: '、', matched: false },
    { text: 'かき鳴らせ', matched: true }
  ]);
  assertPreservesRawText(rawText, segments);
});

test('子串兜底：pronunciationSource.surface 优先于 baseForm，缺失时再退回 baseForm', () => {
  const rawText = '掻き鳴らす かき鳴らせ';
  const surfaceSegments = buildAnkiHitHighlightSegments(rawText, [], '掻き鳴らす', 'かき鳴らせ');
  assert.deepEqual(surfaceSegments, [
    { text: '掻き鳴らす ', matched: false },
    { text: 'かき鳴らせ', matched: true }
  ]);
  assertPreservesRawText(rawText, surfaceSegments);

  const baseSegments = buildAnkiHitHighlightSegments('掻き鳴らす', [], '掻き鳴らす', 'かき鳴らせ');
  assert.deepEqual(baseSegments, [{ text: '掻き鳴らす', matched: true }]);
  assertPreservesRawText('掻き鳴らす', baseSegments);
});

test('未命中与空文本：原文完整保留为未命中片段，不伪造匹配', () => {
  const rawText = '今日は晴れ';
  const tokens = [
    { surface: '今日', base: '今日' },
    { surface: 'は', base: 'は' },
    { surface: '晴れ', base: '晴れ' }
  ];
  const segments = buildAnkiHitHighlightSegments(rawText, tokens, '茄子', 'なす');

  assert.deepEqual(segments, [{ text: rawText, matched: false }]);
  assertPreservesRawText(rawText, segments);
  assert.deepEqual(buildAnkiHitHighlightSegments('', tokens, '茄子', 'なす'), []);
});

test('原文标点与词间空隙保留，只有目标 token 命中', () => {
  const rawText = '君の名前を呼ぶ。';
  const tokens = [
    { surface: '君', base: '君' },
    { surface: '名前', base: '名前' },
    { surface: '呼ぶ', base: '呼ぶ' }
  ];
  const segments = buildAnkiHitHighlightSegments(rawText, tokens, '名前', 'なまえ');

  assert.deepEqual(segments, [
    { text: '君の', matched: false },
    { text: '名前', matched: true },
    { text: 'を呼ぶ。', matched: false }
  ]);
  assertPreservesRawText(rawText, segments);
});

test('AnkiCardDialog 只为命中行计算并渲染目标词高亮', () => {
  const source = fs.readFileSync(DIALOG_PATH, 'utf8').replace(/\r\n/g, '\n');

  assert.match(source, /import \{ buildAnkiHitHighlightSegments \} from '\.\.\/\.\.\/utils\/ankiHitHighlight\.js'/);

  const computedMatch = source.match(/const hitLyricSegments = computed\(\(\) => \{([\s\S]*?)\n\}\);/);
  assert.ok(computedMatch, '必须定义 hitLyricSegments 计算属性');
  const computedBody = computedMatch[1];
  assert.match(computedBody, /allLines\.value\.find\(\(line\) => isHitLine\(line\.time\)\)/);
  assert.match(computedBody, /buildAnkiHitHighlightSegments\(/);
  assert.match(computedBody, /hitLine\.rawText/);
  assert.match(computedBody, /hitLine\.tokens/);
  assert.match(computedBody, /props\.baseForm/);
  assert.match(computedBody, /props\.pronunciationSource\?\.surface/);

  assert.equal(
    (source.match(/data-anki-hit-word=/g) ?? []).length,
    1,
    'data-anki-hit-word 只允许出现在命中行的目标词片段上'
  );

  const hitBranchStart = source.indexOf('v-if="isHitLine(line.time)"');
  const nonHitBranch = '<template v-else>{{ line.rawText }}</template>';
  const hitBranchEnd = source.indexOf(nonHitBranch);
  assert.ok(hitBranchStart >= 0 && hitBranchEnd > hitBranchStart, '必须保留命中行分段 / 非命中行原文两个分支');
  const hitBranch = source.slice(hitBranchStart, hitBranchEnd);

  assert.match(hitBranch, /v-for="\(segment, segmentIndex\) in hitLyricSegments"/);
  assert.match(hitBranch, /<mark\s+v-if="segment\.matched"\s+data-anki-hit-word="true"\s+class="([^"]+)"/);
  assert.match(hitBranch, />\{\{ segment\.text \}\}<\/mark/);
  assert.match(hitBranch, /<template v-else>\{\{ segment\.text \}\}<\/template>/);

  const hitWordClass = hitBranch.match(/<mark\b[\s\S]*?class="([^"]+)"/)?.[1] ?? '';
  assert.equal(
    hitWordClass,
    'bg-transparent text-[var(--ok-brand-text)]',
    '命中词只改变文字颜色，不加底色、下划线或字重'
  );
});
