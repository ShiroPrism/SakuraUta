import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildParagraphTokenLines,
  buildParagraphTokenSegments,
  resolveEffectiveTokenizationView,
  shouldShowTokenFurigana
} from '../src/renderer/utils/paragraphTokenization.ts';
import { computeSlidingTabStyle } from '../src/renderer/composables/useSlidingTabIndicator.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');
const readRenderer = (...parts) => fs.readFileSync(path.join(renderer, ...parts), 'utf8').replace(/\r\n/g, '\n');

test('shouldShowTokenFurigana：仅在全局开启且含汉字与读音时显示整词注音', () => {
  assert.equal(shouldShowTokenFurigana({ surface: '沈む', base: '沈む', reading: 'しずむ' }, true), true);
  assert.equal(shouldShowTokenFurigana({ surface: 'ように', base: 'ように', reading: 'ように' }, true), false);
  assert.equal(shouldShowTokenFurigana({ surface: 'story', base: 'story' }, true), false);
  assert.equal(shouldShowTokenFurigana({ surface: '沈む', base: '沈む', reading: 'しずむ' }, false), false);
  assert.equal(shouldShowTokenFurigana({ surface: '沈む', base: '沈む', reading: '   ' }, true), false);
});

test('buildParagraphTokenSegments：保留标点符号为不可点纯文本，省略分词间多余空白，词元可点且无字符丢失', () => {
  const tokens = [
    { surface: '「', base: '「', pos: '記号-括弧開' },
    { surface: '映画', base: '映画', reading: 'えいが', pos: '名詞-普通名詞-一般', lang: 'ja' },
    { surface: '」', base: '」', pos: '記号-括弧閉' },
    { surface: 'の', base: 'の', reading: 'の', pos: '助詞-格助詞', lang: 'ja' },
    { surface: 'よう', base: 'よう', reading: 'よう', pos: '形状詞-助動詞語幹', lang: 'ja' },
    { surface: 'な', base: 'だ', reading: 'な', pos: '助動詞', lang: 'ja' },
    { surface: '、', base: '、', pos: '記号-読点' },
    { surface: 'story', base: 'story', pos: 'NOUN', lang: 'en' },
    { surface: '！', base: '！', pos: '記号-一般' }
  ];

  const segments = buildParagraphTokenSegments('「映画」のような、 story！', tokens, 'l_001');
  assert.equal(segments.length, 9);
  assert.deepEqual(segments[0], { kind: 'text', text: '「' });
  assert.equal(segments[1].kind, 'token');
  assert.equal(segments[1].token.surface, '映画');
  assert.deepEqual(segments[2], { kind: 'text', text: '」' });
  assert.equal(segments[3].kind, 'token');
  assert.equal(segments[4].kind, 'token');
  assert.equal(segments[5].kind, 'token');
  assert.deepEqual(segments[6], { kind: 'text', text: '、' });
  assert.equal(segments[7].kind, 'token');
  assert.equal(segments[7].token.surface, 'story');
  assert.deepEqual(segments[8], { kind: 'text', text: '！' });

  // English / Latin tokens must not emit standalone space text segments between words
  const englishSegments = buildParagraphTokenSegments(
    'Like the scarlet night',
    [
      { surface: 'Like', base: 'like', pos: 'ADP', lang: 'en' },
      { surface: 'the', base: 'the', pos: 'DET', lang: 'en' },
      { surface: 'scarlet', base: 'scarlet', pos: 'ADJ', lang: 'en' },
      { surface: 'night', base: 'night', pos: 'NOUN', lang: 'en' }
    ],
    'l_en_1'
  );
  assert.equal(englishSegments.length, 4);
  assert.deepEqual(
    englishSegments.map((segment) => (segment.kind === 'token' ? segment.token.surface : segment.text)),
    ['Like', 'the', 'scarlet', 'night']
  );

  // English punctuation stays intact while trimming adjacent inter-word space
  const englishPunct = buildParagraphTokenSegments(
    'Hello, world!',
    [
      { surface: 'Hello', base: 'hello', pos: 'INTJ', lang: 'en' },
      { surface: ',', base: ',', pos: 'PUNCT', lang: 'en' },
      { surface: 'world', base: 'world', pos: 'NOUN', lang: 'en' },
      { surface: '!', base: '!', pos: 'PUNCT', lang: 'en' }
    ],
    'l_en_2'
  );
  assert.deepEqual(
    englishPunct.map((segment) => (segment.kind === 'token' ? segment.token.surface : segment.text)),
    ['Hello', ',', 'world', '!']
  );

  // Verify trailing punctuation is kept when last token is followed by text
  const trailing = buildParagraphTokenSegments(
    '「映画」のような！',
    [
      { surface: '「', base: '「', pos: '記号-括弧開' },
      { surface: '映画', base: '映画', reading: 'えいが', pos: '名詞-普通名詞-一般' },
      { surface: '」', base: '」', pos: '記号-括弧閉' },
      { surface: 'の', base: 'の', pos: '助詞-格助詞' },
      { surface: 'よう', base: 'よう', pos: '形状詞' },
      { surface: 'な', base: 'だ', pos: '助動詞' }
    ],
    'l_002'
  );
  assert.deepEqual(trailing[trailing.length - 1], { kind: 'text', text: '！' });

  // Japanese lyric pause preserves explicit spacer between tokens
  const japanesePause = buildParagraphTokenSegments(
    '流されて 落ちてゆく',
    [
      { surface: '流さ', base: '流す', reading: 'ながさ', pos: '動詞', lang: 'ja' },
      { surface: 'れ', base: 'れる', pos: '助動詞', lang: 'ja' },
      { surface: 'て', base: 'て', pos: '助詞', lang: 'ja' },
      { surface: '落ち', base: '落ちる', reading: 'おち', pos: '動詞', lang: 'ja' },
      { surface: 'て', base: 'て', pos: '助詞', lang: 'ja' },
      { surface: 'ゆく', base: 'ゆく', pos: '動詞', lang: 'ja' }
    ],
    'l_ja_pause'
  );
  assert.deepEqual(
    japanesePause.map((segment) =>
      segment.kind === 'token' ? segment.token.surface : segment.kind === 'spacer' ? '<spacer>' : segment.text
    ),
    ['流さ', 'れ', 'て', '<spacer>', '落ち', 'て', 'ゆく']
  );

  // Mixed English + Japanese collapses English spaces, keeps boundary spacer, keeps Japanese contiguous
  const mixedSegments = buildParagraphTokenSegments(
    'Like a fallen angel 時の風に',
    [
      { surface: 'Like', base: 'like', pos: 'ADP', lang: 'en' },
      { surface: 'a', base: 'a', pos: 'DET', lang: 'en' },
      { surface: 'fallen', base: 'fallen', pos: 'ADJ', lang: 'en' },
      { surface: 'angel', base: 'angel', pos: 'NOUN', lang: 'en' },
      { surface: '時', base: '時', reading: 'とき', pos: '名詞', lang: 'ja' },
      { surface: 'の', base: 'の', pos: '助詞', lang: 'ja' },
      { surface: '風', base: '風', reading: 'かぜ', pos: '名詞', lang: 'ja' },
      { surface: 'に', base: 'に', pos: '助詞', lang: 'ja' }
    ],
    'l_mixed'
  );
  assert.deepEqual(
    mixedSegments.map((segment) =>
      segment.kind === 'token' ? segment.token.surface : segment.kind === 'spacer' ? '<spacer>' : segment.text
    ),
    ['Like', 'a', 'fallen', 'angel', '<spacer>', '時', 'の', '風', 'に']
  );

  // Intentional multi-space or full-width space in English lines is preserved as spacer
  const englishPause = buildParagraphTokenSegments(
    'Like the  scarlet\u3000night',
    [
      { surface: 'Like', base: 'like', pos: 'ADP', lang: 'en' },
      { surface: 'the', base: 'the', pos: 'DET', lang: 'en' },
      { surface: 'scarlet', base: 'scarlet', pos: 'ADJ', lang: 'en' },
      { surface: 'night', base: 'night', pos: 'NOUN', lang: 'en' }
    ],
    'l_en_pause'
  );
  assert.deepEqual(
    englishPause.map((segment) =>
      segment.kind === 'token' ? segment.token.surface : segment.kind === 'spacer' ? '<spacer>' : segment.text
    ),
    ['Like', 'the', '<spacer>', 'scarlet', '<spacer>', 'night']
  );

  // Leading and trailing spaces never emit edge spacers
  const edgeSpaces = buildParagraphTokenSegments(
    ' 流されて ',
    [
      { surface: '流さ', base: '流す', reading: 'ながさ', pos: '動詞', lang: 'ja' },
      { surface: 'れ', base: 'れる', pos: '助動詞', lang: 'ja' },
      { surface: 'て', base: 'て', pos: '助詞', lang: 'ja' }
    ],
    'l_edge_space'
  );
  assert.deepEqual(
    edgeSpaces.map((segment) =>
      segment.kind === 'token' ? segment.token.surface : segment.kind === 'spacer' ? '<spacer>' : segment.text
    ),
    ['流さ', 'れ', 'て']
  );
});

test('buildParagraphTokenSegments：token 为空时退回整句纯文本', () => {
  assert.deepEqual(buildParagraphTokenSegments('沈むように', [], 'l_001'), [{ kind: 'text', text: '沈むように' }]);
  assert.deepEqual(buildParagraphTokenSegments('Like the scarlet night', [], 'l_001'), [
    { kind: 'text', text: 'Like the scarlet night' }
  ]);
  assert.deepEqual(buildParagraphTokenSegments('', [], 'l_001'), []);
});

test('buildParagraphTokenLines：对齐元信息词元、处理中韩降级与当前句状态', () => {
  const block = {
    block: {
      blockId: 'b_1',
      lineIds: ['l_001', 'l_002', 'l_003'],
      meaning: '整段意思',
      labels: [],
      notes: ''
    },
    labels: [],
    sourceLines: [
      { lineId: 'l_001', sourceOrder: 0, time: 10.0, text: '沈むように', segmentText: '沈むように', active: false },
      { lineId: 'l_002', sourceOrder: 1, time: 14.5, text: '사랑해', segmentText: '사랑해', active: true },
      { lineId: 'l_003', sourceOrder: 2, time: 18.0, text: '未索引行', segmentText: '未索引行', active: false }
    ],
    phrases: [],
    notes: [],
    uncertainties: [],
    relations: [],
    repetition: { sharedLineIds: [], otherBlockIds: [] },
    active: true
  };

  const metadataEntries = [
    {
      time: 10.01,
      timestampLabel: '00:10.01',
      rawText: '沈むように',
      language: 'ja',
      romajiText: 'shizumu youni',
      translationText: '如同沉没一般',
      tokens: [
        { surface: '沈む', base: '沈む', reading: 'しずむ', romaji: 'shizumu', pos: '動詞-一般', lang: 'ja' },
        { surface: 'ように', base: 'よう', reading: 'ように', romaji: 'youni', pos: '助動詞', lang: 'ja' }
      ]
    },
    {
      time: 14.5,
      timestampLabel: '00:14.50',
      rawText: '사랑해',
      language: 'ko',
      romajiText: 'saranghae',
      translationText: '我爱你',
      tokens: [{ surface: '사랑해', base: '사랑하다', romaji: 'saranghae', pos: 'VV', lang: 'ko' }]
    },
    {
      time: 20,
      timestampLabel: '00:20.00',
      rawText: '快乐',
      language: 'zh',
      translationText: 'Happy',
      tokens: [{ surface: '快乐', base: '快乐', reading: 'kuài lè', pos: 'a', lang: 'zh' }]
    }
  ];

  const extendedBlock = {
    ...block,
    sourceLines: [
      ...block.sourceLines,
      { lineId: 'l_004', time: 20, text: '快乐', translation: 'Happy', timelineMatched: true }
    ]
  };
  const lines = buildParagraphTokenLines(extendedBlock, metadataEntries, 'l_002');
  assert.equal(lines.length, 4);

  assert.equal(lines[0].hasTokens, true);
  assert.equal(lines[0].hasKanjiReading, true);
  assert.equal(lines[0].hasTokenRomaji, true);
  assert.equal(lines[0].language, 'ja');
  assert.equal(lines[0].active, false);
  assert.equal(lines[0].romajiText, 'shizumu youni');
  assert.equal(lines[0].translationText, '如同沉没一般');

  assert.equal(lines[1].hasTokens, true, '韩语行应进入完整段落分词学习面');
  assert.equal(lines[1].hasKanjiReading, false);
  assert.equal(lines[1].hasTokenRomaji, true);
  assert.equal(lines[1].language, 'ko');
  assert.equal(lines[1].active, true);
  assert.equal(lines[1].translationText, '我爱你');
  assert.equal(lines[1].segments.length, 1);
  assert.equal(lines[1].segments[0].kind, 'token');

  assert.equal(lines[2].hasTokens, false);
  assert.deepEqual(lines[2].segments, [{ kind: 'text', text: '未索引行' }]);

  assert.equal(lines[3].hasTokens, true);
  assert.equal(lines[3].hasKanjiReading, true, '中文拼音注音应点亮 hasKanjiReading');
  assert.equal(lines[3].hasTokenRomaji, false);
});

test('resolveEffectiveTokenizationView：段落列表保持段落分词不隐藏原文，切至队列恢复原文，仅离开段落解析才退回单行', () => {
  assert.deepEqual(
    resolveEffectiveTokenizationView({
      requestedView: 'paragraph',
      isGrammarReady: true,
      isGrammarDetailView: true,
      leftTab: 'tokenization'
    }),
    { effectiveView: 'paragraph', hideGrammarSource: true }
  );

  assert.deepEqual(
    resolveEffectiveTokenizationView({
      requestedView: 'paragraph',
      isGrammarReady: true,
      isGrammarDetailView: false,
      leftTab: 'tokenization'
    }),
    { effectiveView: 'paragraph', hideGrammarSource: false }
  );

  assert.deepEqual(
    resolveEffectiveTokenizationView({
      requestedView: 'paragraph',
      isGrammarReady: true,
      isGrammarDetailView: true,
      leftTab: 'queue'
    }),
    { effectiveView: 'line', hideGrammarSource: false }
  );

  assert.deepEqual(
    resolveEffectiveTokenizationView({
      requestedView: 'paragraph',
      isGrammarReady: false,
      isGrammarDetailView: false,
      leftTab: 'tokenization'
    }),
    { effectiveView: 'line', hideGrammarSource: false }
  );
});

test('主题令牌与静态契约：App.vue 具备对比度令牌，关键组件与偏好保持对齐', () => {
  const appSource = readRenderer('App.vue');
  const prefsSource = readRenderer('composables', 'useUiPreferences.ts');
  const tokenPanelSource = readRenderer('components', 'TokenizationPanel.vue');
  const paragraphViewSource = readRenderer('components', 'ParagraphTokenizationView.vue');
  const playbackFlowSource = readRenderer('components', 'PlaybackTokenFlow.vue');
  const paragraphUtilsSource = readRenderer('utils', 'paragraphTokenization.ts');
  const flightSource = readRenderer('composables', 'useParagraphFlightTransition.ts');
  const detailSource = readRenderer('components', 'GrammarBlockDetailPanel.vue');
  const overlaySource = readRenderer('components', 'NowPlayingOverlay.vue');
  const sidecarSource = readRenderer('components', 'GrammarSidecarPanel.vue');

  assert.match(appSource, /--ok-pos-solid-fg:\s*#111113;/);
  assert.match(appSource, /--ok-pos-solid-fg:\s*#ffffff;/);

  assert.match(prefsSource, /showParagraphTokenTranslation\?:\s*boolean/);
  assert.match(prefsSource, /showParagraphTokenRomaji\?:\s*boolean/);
  assert.match(prefsSource, /parsed\.showParagraphTokenTranslation\s*!==\s*false/);
  assert.match(prefsSource, /parsed\.showParagraphTokenRomaji\s*===\s*true/);

  assert.match(tokenPanelSource, /data-tab-key="line"/);
  assert.match(tokenPanelSource, /data-tab-key="paragraph"/);
  assert.match(tokenPanelSource, /min-h-\[48px\]/);
  assert.match(tokenPanelSource, /ParagraphTokenizationView/);
  assert.match(tokenPanelSource, /data-tab-indicator="token-view"/);
  assert.match(tokenPanelSource, /:disabled="!canSwitchToParagraph"/);
  assert.doesNotMatch(tokenPanelSource, /v-if="canSwitchToParagraph"\s+role="tablist"/);
  assert.match(paragraphViewSource, /PlaybackTokenFlow/);
  assert.match(paragraphViewSource, /data-paragraph-token-line-text/);
  assert.match(paragraphViewSource, /paragraph-translation-disclosure/);
  assert.match(paragraphViewSource, /grid-template-rows/);
  const translationStyle = paragraphViewSource.match(/\.paragraph-translation-disclosure\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(translationStyle, /flex: 1 0 13rem;/);
  assert.match(translationStyle, /min-width: min\(13rem, 100%\);/);
  assert.doesNotMatch(translationStyle, /transition:/);
  assert.doesNotMatch(paragraphViewSource, /flex-basis/);
  assert.match(paragraphViewSource, /centerRowInScroller/);
  assert.match(
    paragraphViewSource,
    /watch\(\s*\[\(\) => props\.lines, \(\) => props\.showTranslation\],[\s\S]*?scheduleCenterAfterLayout\(\);/
  );
  assert.match(
    paragraphViewSource,
    /watch\(\s*\[\(\) => props\.showRomaji, \(\) => props\.furiganaEnabled\],[\s\S]*?suppressLayoutCenterUntil = Date\.now\(\) \+ ROMAJI_LAYOUT_HOLD_MS;/
  );
  assert.match(paragraphViewSource, /useTtsPlayer/);
  assert.match(paragraphViewSource, /onSpeakLine/);
  assert.doesNotMatch(paragraphViewSource, /resolveParagraphSideTranslationLayout/);
  assert.doesNotMatch(paragraphViewSource, /measureLineNaturalWidth/);
  assert.doesNotMatch(paragraphViewSource, /sideLayout/);
  assert.doesNotMatch(paragraphViewSource, /basis-\[190px\]/);
  assert.match(
    playbackFlowSource,
    /Pick<ParagraphTokenLine, 'segments' \| 'hasTokens' \| 'hasKanjiReading' \| 'hasTokenRomaji'>/
  );
  assert.match(playbackFlowSource, /'select-token': \[token: TokenDetail, tokenKey: string, event: MouseEvent\]/);
  assert.match(playbackFlowSource, /size\?: 'line' \| 'paragraph'/);
  assert.match(playbackFlowSource, /aria-pressed/);
  assert.match(playbackFlowSource, /shouldShowTokenFurigana/);
  assert.match(playbackFlowSource, /posCategoryBarClass/);
  assert.match(playbackFlowSource, /posCategorySolidChipClass/);
  assert.match(playbackFlowSource, /segment\.token\.romaji/);
  assert.match(playbackFlowSource, /text-\[22px\]/);
  assert.match(playbackFlowSource, /text-\[24px\]/);
  assert.match(playbackFlowSource, /data-paragraph-token-spacer/);
  assert.match(playbackFlowSource, /grid-template-rows/);
  assert.match(playbackFlowSource, /max-w-full/);
  assert.match(playbackFlowSource, /\[overflow-wrap:anywhere\]/);
  assert.match(playbackFlowSource, /transition-\[height,opacity\]/);
  assert.doesNotMatch(playbackFlowSource, /transition-all/);
  assert.match(playbackFlowSource, /measureDisclosureTarget/);
  assert.match(playbackFlowSource, /const renderedShowFurigana = ref\(props\.furiganaEnabled\)/);
  assert.match(playbackFlowSource, /'is-collapsed': !renderedShowFurigana/);
  assert.match(playbackFlowSource, /const renderedShowRomaji = ref\(props\.showRomaji\)/);
  assert.match(playbackFlowSource, /'is-collapsed': !renderedShowRomaji/);
  assert.match(playbackFlowSource, /if \(!visible\) \{[\s\S]*?options\.setRendered\(false\);/);
  assert.match(playbackFlowSource, /Math\.ceil\(Math\.max\(rect\.width, innerWidth\)\)/);
  assert.match(playbackFlowSource, /height: target\.height, width: target\.width/);
  assert.match(
    playbackFlowSource,
    /nextTimeline\.set\(snapshot\.element,\s*\{\s*clearProps:\s*'height,width'\s*\},\s*spaceEndOffset\)/
  );
  assert.match(playbackFlowSource, /fadeOffset/);
  assert.match(playbackFlowSource, /onComplete:/);
  assert.doesNotMatch(paragraphUtilsSource, /resolveParagraphSideTranslationLayout/);
  assert.match(flightSource, /import gsap from 'gsap'/);
  assert.match(flightSource, /isRectVisibleInContainer/);
  assert.match(flightSource, /animateReadingGridHeight/);
  assert.match(flightSource, /clearProps: 'opacity,transform,width,height,overflow'/);
  assert.match(flightSource, /cancelActiveFlight/);
  assert.match(detailSource, /grammar-reading-grid--meaning-only/);
  assert.match(detailSource, /grammar-source-section/);
  assert.match(overlaySource, /:can-switch-to-paragraph="canSwitchToParagraph"/);
  assert.match(overlaySource, /data-tab-indicator="left"/);
  assert.match(overlaySource, /data-tab-indicator="right"/);
  assert.match(overlaySource, /useSlidingTabIndicator/);
  assert.match(overlaySource, /writeGrammarPanelView\(identity, 'detail', null\)/);
  assert.match(overlaySource, /if \(isVideo \|\| tab !== 'grammar'\)/);
  assert.match(sidecarSource, /inDetailView: view\.value === 'detail'/);
  assert.match(sidecarSource, /sections\.value\[0\]\.block\.block\.blockId/);
  assert.match(sidecarSource, /openActiveBlockDetail/);
  assert.match(sidecarSource, /resolvePlaybackFollowedBlockId/);
});

test('computeSlidingTabStyle：根据标签位置尺寸生成 translate3d 滑动样式', () => {
  assert.deepEqual(computeSlidingTabStyle({ left: 128, top: 8, width: 120, height: 32 }), {
    width: '120px',
    height: '32px',
    transform: 'translate3d(128px, 8px, 0)'
  });
});
