/**
 * 通用 profile 草稿的纯函数测试：不触 DOM / 网络，只钉住字段别名推断。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { draftProfileFromModel } from '../src/renderer/composables/useAnkiProfileSettings.ts';

test('通用草稿：Okashi 单槽模型映射 Word/Reading/Sentences/Audio', () => {
  const profile = draftProfileFromModel('Okashi', ['Word', 'Reading', 'Sentences', 'Source', 'Audio'], 'TestDeck');

  assert.equal(profile.id, 'custom');
  assert.equal(profile.displayName, '自定义映射');
  assert.deepEqual(profile.roles.word, { field: 'Word' });
  assert.deepEqual(profile.roles.wordReading, { field: 'Reading' });
  assert.deepEqual(profile.roles.sentence, { field: 'Sentences' });
  assert.deepEqual(profile.roles.sentenceAudio, { field: 'Audio' });
  assert.equal(profile.roles.sentenceReading, undefined);
  assert.deepEqual(profile.highlight, { target: 'sentence', syntax: 'bold', wrap: 'b' });
  assert.deepEqual(profile.duplicate, { policy: 'skip' });
  assert.equal(profile.defaultDeck, 'TestDeck');
  assert.equal(profile.templates.Word, '{word}');
  assert.equal(profile.templates.Reading, '{reading}');
  assert.equal(profile.templates.Sentences, '{sentenceFurigana}');
  assert.equal(profile.templates.Audio, '{audio}');
});

test('通用草稿：Sent* 家族优先选 SentKanji 而不是 SentType', () => {
  const profile = draftProfileFromModel(
    'SentModel',
    [
      'NoteID',
      'VocabKanji',
      'VocabPitch',
      'VocabPoS',
      'VocabFurigana',
      'VocabDefSC',
      'SentType1',
      'SentKanji1',
      'SentFurigana1',
      'SentDefSC1',
      'SentAudio1'
    ],
    ''
  );

  assert.deepEqual(profile.roles.word, { field: 'VocabKanji' });
  assert.deepEqual(profile.roles.wordReading, { field: 'VocabFurigana' });
  assert.deepEqual(profile.roles.sentence, { field: 'SentKanji1' });
  assert.deepEqual(profile.roles.sentenceTranslation, { field: 'SentDefSC1' });
  assert.deepEqual(profile.roles.sentenceAudio, { field: 'SentAudio1' });
  assert.equal(profile.defaultDeck, undefined);
  assert.equal(profile.templates.VocabKanji, '{word}');
  assert.equal(profile.templates.VocabFurigana, '{reading}');
  assert.equal(profile.templates.SentKanji1, '{sentenceFurigana}');
});

test('通用草稿：没有可识别例句字段时仍给出合法 requiredFields', () => {
  const profile = draftProfileFromModel('BasicClone', ['Front', 'Back'], '');

  assert.deepEqual(profile.roles.word, { field: 'Front' });
  assert.deepEqual(profile.roles.sentence, { field: 'Back' });
  assert.deepEqual(profile.match?.requiredFields, ['Front', 'Back']);
  assert.equal(profile.templates.Front, '{word}');
  assert.equal(profile.templates.Back, '{sentenceFurigana}');
});
