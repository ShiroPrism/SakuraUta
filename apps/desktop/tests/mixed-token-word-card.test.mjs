/**
 * 混合行英文 token 的学习面（prd AC6）：词卡/词级 TTS/Anki 以 token.lang 为准，
 * 例句上下文仍来自原日文行的 origin（songId + lineTime）。
 *
 * 环境无关：stub 全局 fetch，导入真实 composable，不启动 Electron。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const detailRequests = [];

globalThis.window = { okashi: {} };
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  if (!url.pathname.endsWith('/api/word-detail')) {
    throw new Error(`unexpected fetch: ${url}`);
  }
  detailRequests.push(url);
  return new Response(
    JSON.stringify({
      term: url.searchParams.get('surface') ?? '',
      surface: url.searchParams.get('surface') ?? '',
      base: url.searchParams.get('base') ?? '',
      previewGlosses: [],
      results: []
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
};

const { useWordDetailPopup } = await import('../src/renderer/composables/useWordDetailPopup.ts');

const makeEvent = (left = 10, bottom = 20) => ({
  currentTarget: {
    getBoundingClientRect: () => ({ left, bottom })
  }
});

test('混合行英文 token：词卡用英语 surface/base，无日语读音；Anki 保留原日文行 origin', async () => {
  detailRequests.length = 0;
  const cards = [];
  const popup = useWordDetailPopup({ onCreateCard: (target) => cards.push(target) });

  const token = { surface: 'built', base: 'build', pos: 'VERB', lang: 'en' };
  await popup.openWordPopup(token, makeEvent(), { songId: 'song-ja', lineTime: 12.5 });

  assert.equal(popup.selectedToken.value?.lang, 'en');
  assert.equal(popup.canCreateCard.value, true, 'en 属于完整学习面');
  assert.equal(detailRequests.length, 1);
  assert.equal(detailRequests[0].searchParams.get('surface'), 'built');
  assert.equal(detailRequests[0].searchParams.get('base'), 'build');
  assert.equal(detailRequests[0].searchParams.get('reading'), null, '英语 token 不得带日语读音');

  await popup.createCard();
  assert.deepEqual(cards, [
    {
      baseForm: 'build',
      reading: '',
      pronunciationSource: { language: 'en', surface: 'built' },
      songId: 'song-ja',
      hitTime: 12.5,
      pos: 'VERB'
    }
  ]);
});

test('同一混合行的日文 token：仍按日语读音/base 走词卡与制卡', async () => {
  detailRequests.length = 0;
  const cards = [];
  const popup = useWordDetailPopup({ onCreateCard: (target) => cards.push(target) });

  const token = { surface: 'ありがとう', base: 'ありがとう', reading: 'ありがとう', pos: '感動詞', lang: 'ja' };
  await popup.openWordPopup(token, makeEvent(), { songId: 'song-ja', lineTime: 12.5 });

  assert.equal(detailRequests[0].searchParams.get('surface'), 'ありがとう');
  assert.equal(detailRequests[0].searchParams.get('reading'), 'ありがとう');

  await popup.createCard();
  assert.deepEqual(cards, [
    {
      baseForm: 'ありがとう',
      reading: 'ありがとう',
      pronunciationSource: { language: 'ja', surface: 'ありがとう' },
      songId: 'song-ja',
      hitTime: 12.5,
      pos: '感動詞'
    }
  ]);
});
