import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INDEXED_NLP_LANGUAGES,
  LEARNING_NLP_LANGUAGE,
  isIndexedNlpLanguage,
  isLearningNlpLanguage
} from '../src/index.js';

test('学习分词语种只有 ja', () => {
  assert.equal(LEARNING_NLP_LANGUAGE, 'ja');
  assert.equal(isLearningNlpLanguage('ja'), true);
  assert.equal(isLearningNlpLanguage('ko'), false);
  assert.equal(isLearningNlpLanguage('zh'), false);
  assert.equal(isLearningNlpLanguage('en'), false);
  assert.equal(isLearningNlpLanguage(null), false);
  assert.equal(isLearningNlpLanguage(undefined), false);
});

test('索引分词语种为 ja / ko / zh', () => {
  assert.deepEqual([...INDEXED_NLP_LANGUAGES], ['ja', 'ko', 'zh']);
  assert.equal(isIndexedNlpLanguage('ja'), true);
  assert.equal(isIndexedNlpLanguage('ko'), true);
  assert.equal(isIndexedNlpLanguage('zh'), true);
  assert.equal(isIndexedNlpLanguage('en'), false);
  assert.equal(isIndexedNlpLanguage(null), false);
  assert.equal(isIndexedNlpLanguage(undefined), false);
  assert.equal(isIndexedNlpLanguage('klingon'), false);
});
