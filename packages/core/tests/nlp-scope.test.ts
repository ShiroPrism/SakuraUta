import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ROUTE_LANGUAGE,
  FULL_LEARNING_NLP_LANGUAGES,
  INDEXED_NLP_LANGUAGES,
  JAPANESE_READING_LANGUAGE,
  TOKEN_LEARNING_NLP_LANGUAGES,
  isFullLearningNlpLanguage,
  isIndexedNlpLanguage,
  isTokenLearningNlpLanguage
} from '../src/index.js';

test('词形学习面与完整学习面均覆盖 ja / en / zh / ko', () => {
  assert.deepEqual([...TOKEN_LEARNING_NLP_LANGUAGES], ['ja', 'en', 'zh', 'ko']);
  assert.deepEqual([...FULL_LEARNING_NLP_LANGUAGES], ['ja', 'en', 'zh', 'ko']);
  assert.equal(DEFAULT_ROUTE_LANGUAGE, 'ja');
  assert.equal(JAPANESE_READING_LANGUAGE, 'ja');
  for (const lang of ['ja', 'en', 'zh', 'ko'] as const) {
    assert.equal(isTokenLearningNlpLanguage(lang), true);
    assert.equal(isFullLearningNlpLanguage(lang), true);
  }
  assert.equal(isTokenLearningNlpLanguage(null), false);
  assert.equal(isTokenLearningNlpLanguage(undefined), false);
  assert.equal(isFullLearningNlpLanguage(null), false);
  assert.equal(isFullLearningNlpLanguage('klingon'), false);
});

test('索引分词语种为 ja / ko / zh / en', () => {
  assert.deepEqual([...INDEXED_NLP_LANGUAGES], ['ja', 'ko', 'zh', 'en']);
  assert.equal(isIndexedNlpLanguage('ja'), true);
  assert.equal(isIndexedNlpLanguage('ko'), true);
  assert.equal(isIndexedNlpLanguage('zh'), true);
  assert.equal(isIndexedNlpLanguage('en'), true);
  assert.equal(isIndexedNlpLanguage(null), false);
  assert.equal(isIndexedNlpLanguage(undefined), false);
  assert.equal(isIndexedNlpLanguage('klingon'), false);
});
