/**
 * SUTA v4 traditional-Chinese display projection regressions.
 *
 * The sidecar remains the source of truth. These tests exercise only the
 * immutable renderer projection and the reactive panel wiring.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { anchorGrammarAnalysisToLrc, buildLrcContentProjection } from '@okashi/core';
import { parseLrcWithStats } from '@okashi/lyric-parser';
import { buildGrammarPanelPresentation } from '../src/renderer/utils/grammarPanel.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const rendererRoot = path.join(here, '..', 'src', 'renderer');
const repoRoot = path.join(here, '..', '..', '..');

function readJsonFixture(...segments) {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests', 'fixtures', ...segments), 'utf8'));
}

function readRendererSource(...segments) {
  return fs.readFileSync(path.join(rendererRoot, ...segments), 'utf8').replace(/\r\n/g, '\n');
}

async function loadJaCrossLineFixture() {
  const raw = readJsonFixture('lyrics-grammar', 'ja-cross-line', 'sidecar.json');
  const lrc = fs.readFileSync(
    path.join(repoRoot, 'tests', 'fixtures', 'lyrics-grammar', 'ja-cross-line', 'source.lrc'),
    'utf8'
  );
  const projection = await buildLrcContentProjection(parseLrcWithStats(lrc, 'ja-cross-line').lines);
  const anchored = await anchorGrammarAnalysisToLrc({ analysis: raw, projection });
  assert.equal(anchored.status, 'ready');

  const displayLines = anchored.analysis.lines.map((entry) => ({
    time: entry.timeMs / 1000,
    rawText: entry.text,
    endTime: null
  }));
  return { analysis: anchored.analysis, displayLines };
}

function blockById(presentation, blockId) {
  const block = presentation.blocks.find((entry) => entry.block.blockId === blockId);
  assert.ok(block, `missing projected block ${blockId}`);
  return block;
}

test('ja-cross-line：zh-CN 学习文案按展示投影转繁中，原始 hydrate 与锚点不变', async () => {
  const { analysis, displayLines } = await loadJaCrossLineFixture();
  const before = structuredClone(analysis);
  const presentation = buildGrammarPanelPresentation(analysis, displayLines, -1, true);
  const sentence = blockById(presentation, 'b_sentence');
  const memory = blockById(presentation, 'b_memory');
  const promise = sentence.phrases.find((entry) => entry.phrase.phraseId === 'p_promise');
  const remember = sentence.phrases.find((entry) => entry.phrase.phraseId === 'p_remember');
  assert.ok(promise);
  assert.ok(remember);

  assert.equal(sentence.block.meaning, '你給我的那個小小約定，我至今仍記得。');
  assert.equal(memory.block.meaning, '記憶狀態從過去持續到現在。');
  assert.equal(promise.phrase.explanation, '「君がくれた」修飾跨行出現的「小さな約束」。');
  assert.equal(promise.phrase.gloss, '你給我的小小約定');
  assert.equal(remember.phrase.explanation, '持續體表達記憶狀態仍在延續。');
  assert.equal(remember.phrase.gloss, '至今仍記得');
  assert.equal(sentence.notes[0].explanation, '「覚えている」表示記憶狀態持續。');
  assert.equal(sentence.uncertainties[0].message, '日語省略了主語。');
  assert.deepEqual(sentence.uncertainties[0].alternatives, ['我', '說話者', '未明示主體']);
  assert.equal(sentence.relations[0].relation.explanation, '「覚えている」的物件是前面的約定。');

  const rawPromise = analysis.phrases.find((entry) => entry.phraseId === 'p_promise');
  assert.ok(rawPromise);
  assert.equal(promise.phrase.phraseId, rawPromise.phraseId);
  assert.equal(promise.phrase.surface, rawPromise.surface);
  assert.equal(promise.surfaceSegments[0].text, rawPromise.surface);
  assert.deepEqual(promise.phrase.sourceSegments, rawPromise.occurrences[0].sourceSegments);
  assert.deepEqual(
    promise.sourceLines.map((line) => line.segmentText),
    rawPromise.occurrences[0].sourceSegments.map((segment) => segment.text)
  );
  assert.equal(sentence.relations[0].fromSurface, '今でも覚えている');
  assert.equal(sentence.relations[0].toSurface, '君がくれた小さな約束');
  assert.deepEqual(analysis, before, 'hydrated analysis must remain structurally unchanged');
});

test('组合 meaning 在 occurrence override 与 textBefore 后只转换一次，并保护重叠引用并集', async () => {
  const { analysis, displayLines } = await loadJaCrossLineFixture();
  const sentenceUnit = analysis.meaningUnits.find((unit) => unit.meaningUnitId === 'mu_sentence');
  const sentenceOccurrence = sentenceUnit?.occurrences.find((entry) => entry.blockId === 'b_sentence');
  const sentenceBlock = analysis.blocks.find((entry) => entry.blockId === 'b_sentence');
  const promise = analysis.phrases.find((entry) => entry.phraseId === 'p_promise');
  const repeat = analysis.phrases.find((entry) => entry.phraseId === 'p_repeat');
  const note = analysis.grammarNotes.find((entry) => entry.noteId === 'g_te_iru');
  const uncertainty = analysis.uncertainties.find((entry) => entry.uncertaintyId === 'u_subject');
  assert.ok(sentenceUnit);
  assert.ok(sentenceOccurrence);
  assert.ok(sentenceBlock);
  assert.ok(promise);
  assert.ok(repeat);
  assert.ok(note);
  assert.ok(uncertainty);

  sentenceUnit.text = '件';
  sentenceOccurrence.semanticOverride = {
    text: '件',
    reason: '组合 override 仅在校验数据中存在，不应出现在展示对象。'
  };
  sentenceBlock.meaning = { parts: [{ meaningUnitOccurrenceId: sentenceOccurrence.occurrenceId, textBefore: '软' }] };
  sentenceBlock.labels = [{ namespace: 'grammar', key: 'custom', display: '这个标签' }];

  promise.notes = '国を守る';
  promise.alternatives = ['这表示另一种理解', '国を守る', '記憶'];
  repeat.surface = '国」表';
  repeat.explanation = '「这国」表说明这个话题。';
  note.labels = [{ namespace: 'grammar', key: 'custom-note', display: '这个说明标签' }];
  uncertainty.kind = 'ambiguity';
  uncertainty.alternatives = ['未明示主体', '国を守る'];
  const before = structuredClone(analysis);

  const presentation = buildGrammarPanelPresentation(analysis, displayLines, -1, true);
  const sentence = blockById(presentation, 'b_sentence');
  const projectedPromise = sentence.phrases.find((entry) => entry.phrase.phraseId === 'p_promise');
  const projectedRepeat = sentence.phrases.find((entry) => entry.phrase.phraseId === 'p_repeat');
  assert.ok(projectedPromise);
  assert.ok(projectedRepeat);

  assert.equal(sentence.block.meaning, '軟體', '软件 must be converted after parts are assembled');
  assert.equal(projectedRepeat.phrase.explanation, '「这国」表說明這個話題。');
  assert.equal(projectedPromise.phrase.notes, '国を守る', 'unquoted kana-bearing ambiguity stays raw');
  assert.deepEqual(projectedPromise.phrase.alternatives, ['這表示另一種理解', '国を守る', '記憶']);
  assert.equal(sentence.labels[0].text, '這個標籤');
  assert.equal(sentence.labels[0].visibleInUi, true);
  assert.equal(sentence.labels[0].reason, 'explicit-display');
  assert.equal(sentence.notes[0].labels[0].namespace, note.labels[0].namespace);
  assert.equal(sentence.notes[0].labels[0].key, note.labels[0].key);
  assert.deepEqual(sentence.uncertainties[0].alternatives, ['未明示主體', '国を守る']);
  assert.equal(JSON.stringify(presentation).includes(sentenceOccurrence.semanticOverride.reason), false);
  assert.deepEqual(analysis, before, 'display-only mutations by the projector are forbidden');
});

test('转换门禁：关闭、zh-TW、en 均保持原展示；重复活跃行变化不污染原始分析', async () => {
  const { analysis, displayLines } = await loadJaCrossLineFixture();
  const before = structuredClone(analysis);

  for (const learnerLanguage of ['zh-TW', 'en']) {
    const localized = structuredClone(analysis);
    localized.extensions.learnerLanguage = learnerLanguage;
    const enabled = buildGrammarPanelPresentation(localized, displayLines, 2, true);
    const disabledAtSameLine = buildGrammarPanelPresentation(localized, displayLines, 2, false);
    assert.deepEqual(enabled, disabledAtSameLine);
    assert.equal(blockById(enabled, 'b_sentence').block.meaning, '你给我的那个小小约定，我至今仍记得。');
  }

  const inactive = buildGrammarPanelPresentation(analysis, displayLines, -1, true);
  const active = buildGrammarPanelPresentation(analysis, displayLines, 2, true);
  const inactiveAgain = buildGrammarPanelPresentation(analysis, displayLines, -1, true);
  assert.equal(blockById(inactive, 'b_sentence').block.meaning, blockById(active, 'b_sentence').block.meaning);
  assert.deepEqual(inactiveAgain, inactive);
  assert.deepEqual(analysis, before);

  const identityAnalysis = structuredClone(analysis);
  const identityPhrase = identityAnalysis.phrases.find((entry) => entry.phraseId === 'p_remember');
  assert.ok(identityPhrase);
  identityPhrase.alternatives = ['source candidate'];
  identityPhrase.labels = [];
  const disabled = buildGrammarPanelPresentation(identityAnalysis, displayLines, -1, false);
  const projectedPhrase = blockById(disabled, 'b_sentence').phrases.find(
    (entry) => entry.phrase.phraseId === 'p_remember'
  );
  assert.ok(projectedPhrase);
  assert.strictEqual(projectedPhrase.phrase.alternatives, identityPhrase.alternatives);
  assert.strictEqual(projectedPhrase.phrase.labels, identityPhrase.labels);
});

test('GrammarSidecarPanel 将有效 i18n computed 接入 presentation，投影缓存按 analysis 弱引用隔离', () => {
  const panelSource = readRendererSource('components', 'GrammarSidecarPanel.vue');
  const grammarSource = readRendererSource('utils', 'grammarPanel.ts');

  assert.match(panelSource, /import \{ shouldConvertSimplifiedContent \} from '..\/i18n\/index\.js';/);
  assert.match(panelSource, /buildGrammarPanelPresentation\([\s\S]*?shouldConvertSimplifiedContent\.value[\s\S]*?\)/);
  assert.match(grammarSource, /const grammarTextProjectorByAnalysis = new WeakMap</);
  assert.match(grammarSource, /const MAX_CACHED_GRAMMAR_PROJECTED_TEXT = 512;/);
  assert.match(grammarSource, /from '\.\/traditionalChinese\.js';/);
});
