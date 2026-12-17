import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ref } from 'vue';
import { useAnki } from '../src/renderer/composables/useAnki.ts';
import { useTtsPlayer } from '../src/renderer/composables/useTtsPlayer.ts';
import { resolveAnkiWordMetadata, resolveAnkiWordPronunciation } from '../src/renderer/utils/ankiWordPronunciation.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));

test('日语制卡按词典形查读音，词形变化时不会朗读活用形或采用其他词条的读音', async () => {
  const reading = await resolveAnkiWordPronunciation('食べる', '食べた', 'タベタ', 'ja', async (word) => {
    assert.equal(word, '食べる');
    return {
      results: [
        {
          entries: [
            { expression: '食べた', reading: 'たべた' },
            { expression: '食べる', reading: 'たべる' }
          ]
        }
      ]
    };
  });
  assert.equal(reading, 'たべる');
});

test('词典形已有对应读音直接沿用；歧义和字典不可用时交给合成引擎朗读词典形', async () => {
  const unexpectedLookup = () => assert.fail('should not need the dictionary');
  assert.equal(await resolveAnkiWordPronunciation('開く', '開く', 'ヒラク', 'ja', unexpectedLookup), 'ヒラク');
  assert.equal(await resolveAnkiWordPronunciation('run', 'ran', '', 'en', unexpectedLookup), 'run');
  assert.equal(
    await resolveAnkiWordPronunciation('開く', '開いた', 'アイタ', 'ja', async () => ({
      results: [
        {
          entries: [
            { expression: '開く', reading: 'あく' },
            { expression: '開く', reading: 'ひらく' }
          ]
        }
      ]
    })),
    '開く'
  );
  assert.equal(
    await resolveAnkiWordPronunciation('食べる', '食べた', 'タベタ', 'ja', async () => {
      throw Error('offline');
    }),
    '食べる'
  );
});

test('单词元数据：同一次查询返回词典形读音、发音文本与独立释义', async () => {
  const metadata = await resolveAnkiWordMetadata('掻き鳴らす', '掻き鳴らせ', 'かきならせ', 'ja', async (word) => {
    assert.equal(word, '掻き鳴らす');
    return {
      results: [
        {
          entries: [
            { expression: '掻き鳴らす', reading: 'かきならす' },
            { expression: 'かき鳴らせ', reading: 'かきならせ' }
          ]
        }
      ],
      previewGlosses: ['弹奏', '奏响（乐器）']
    };
  });

  assert.deepEqual(metadata, {
    reading: 'かきならす',
    pronunciation: 'かきならす',
    definition: '弹奏\n奏响（乐器）'
  });
});

test('单词元数据：活用词无确定词典读音时清空词卡读音，发音与释义仍安全降级', async () => {
  const metadata = await resolveAnkiWordMetadata('走る', '走った', 'はしった', 'ja', async () => {
    throw new Error('dictionary offline');
  });

  assert.deepEqual(metadata, {
    reading: '',
    pronunciation: '走る',
    definition: ''
  });
});

test('英语单词元数据：不写读音，仍取得独立释义', async () => {
  const metadata = await resolveAnkiWordMetadata('run', 'ran', '', 'en', async (word) => {
    assert.equal(word, 'run');
    return {
      results: [],
      previewGlosses: ['to move quickly on foot', 'to operate']
    };
  });

  assert.deepEqual(metadata, {
    reading: '',
    pronunciation: 'run',
    definition: 'to move quickly on foot\nto operate'
  });
});

test('只有勾选附上单词发音的请求才透传单词音频配置', async (context) => {
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (_url, init) => {
    requests.push(JSON.parse(String(init.body)));
    return Response.json({ status: 'added', message: 'ok' });
  });
  const anki = useAnki();
  const request = { baseForm: '食べる', selectedLines: [] };
  await anki.submitCard(request);
  await anki.submitCard({ ...request, wordAudio: { language: 'ja', text: 'たべる' } });
  assert.equal('wordAudio' in requests[0], false);
  assert.deepEqual(requests[1].wordAudio, { language: 'ja', text: 'たべる' });
});

test('单词释义随制卡 payload 透传到 Main', async (context) => {
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (_url, init) => {
    requests.push(JSON.parse(String(init.body)));
    return Response.json({ status: 'added', message: 'ok' });
  });
  const anki = useAnki();
  await anki.submitCard({ baseForm: '食べる', selectedLines: [], wordDefinition: '吃；食用' });
  assert.equal(requests[0].wordDefinition, '吃；食用');
});

test('Anki 弹窗接线：使用元数据中的词典形读音与释义，缺失时给出提示', () => {
  const dialogPath = path.join(HERE, '..', 'src', 'renderer', 'components', 'anki', 'AnkiCardDialog.vue');
  const dialog = fs.readFileSync(dialogPath, 'utf8').replace(/\r\n/g, '\n');

  assert.match(dialog, /resolveAnkiWordMetadata/);
  assert.match(dialog, /data-anki-word-definition-missing/);
  assert.match(dialog, /wordDefinitionUnavailable/);
  assert.match(dialog, /reading: wordMetadata\.value \? wordMetadata\.value\.reading : props\.reading/);
  assert.match(dialog, /wordDefinition: wordMetadata\.value\.definition/);
  assert.match(dialog, /isLoadingWordMetadata/);
});

test('单词试听复用 TTS 播放路径，并将 VOICEVOX 离线状态交给制卡弹窗', async (context) => {
  class SilentAudio extends EventTarget {
    pause() {}
    removeAttribute() {}
    load() {}
  }
  const previousAudio = globalThis.Audio;
  globalThis.Audio = SilentAudio;
  context.after(() => {
    if (previousAudio) globalThis.Audio = previousAudio;
    else delete globalThis.Audio;
  });
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (_url, init) => {
    requests.push(JSON.parse(String(init.body)));
    return Response.json({ error: 'offline', code: 'anki_word_voicevox_offline' }, { status: 503 });
  });
  let feedback;
  let ended = 0;
  const tts = useTtsPlayer({
    volume: ref(1),
    beginInterlude: () => {},
    endInterlude: () => {
      ended += 1;
    },
    abandonInterlude: () => {}
  });
  await tts.speak('たべる', 'anki-word:ja:たべる', 'word', 'ja', {
    purpose: 'anki-word',
    onError: (code) => {
      feedback = code;
    }
  });
  assert.deepEqual(requests[0], { lang: 'ja', text: 'たべる', kind: 'word', purpose: 'anki-word' });
  assert.equal(feedback, 'anki_word_voicevox_offline');
  assert.equal(ended, 1);
  assert.equal(tts.synthesizingKey.value, '');
});
