/**
 * Anki 新词释义草稿：只取主词条的核心释义，不带词典标签、活用表和词典署名。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { extractAnkiDefinitionSources } from '../src/main/services/dictionaryService.ts';

function firstDraft(results) {
  return extractAnkiDefinitionSources(results, {})[0]?.draft ?? '';
}

function lookupResult(dictionaryId, glossary) {
  return {
    dictionaryId,
    dictionaryTitle: dictionaryId,
    priority: 1,
    entries: [
      {
        id: 1,
        dictionaryId,
        expression: '掻き鳴らす',
        reading: 'かきならす',
        definitionTags: [],
        termTags: [],
        rules: [],
        score: 0,
        sequence: 1,
        glossary
      }
    ]
  };
}

test('Jitendex 词典：只取释义列表，不带词性标签、活用表与 JMdict 署名', () => {
  const draft = firstDraft([
    lookupResult('jitendex', [
      {
        type: 'structured-content',
        content: {
          tag: 'span',
          content: [
            {
              tag: 'div',
              content: [
                {
                  tag: 'span',
                  styleClass: 'tag',
                  attributes: { title: "Godan verb with 'su' ending" },
                  content: '5-dan'
                },
                {
                  tag: 'span',
                  styleClass: 'tag',
                  attributes: { title: 'transitive verb' },
                  content: 'transitive'
                },
                {
                  tag: 'div',
                  content: {
                    tag: 'ul',
                    content: [
                      { tag: 'li', content: 'to strum (an instrument)' },
                      { tag: 'li', content: 'to thrum' },
                      { tag: 'li', content: 'to pluck' }
                    ]
                  }
                }
              ]
            },
            {
              tag: 'div',
              content: [
                {
                  tag: 'span',
                  styleClass: 'tag',
                  attributes: { title: 'spelling and reading variants' },
                  content: 'forms'
                },
                {
                  tag: 'ul',
                  content: [
                    { tag: 'li', content: 'かき鳴らす' },
                    { tag: 'li', content: '掻き鳴らす' }
                  ]
                }
              ]
            },
            {
              tag: 'div',
              content: {
                tag: 'a',
                attributes: { href: '?' },
                content: 'JMdict'
              }
            }
          ]
        }
      }
    ])
  ]);

  assert.equal(draft, 'to strum (an instrument)\nto thrum\nto pluck');
  assert.equal(draft.includes('5-dan'), false);
  assert.equal(draft.includes('forms'), false);
  assert.equal(draft.includes('JMdict'), false);
});

test('OALD 词典：只取首个义项的英中释义，不带音标、例句和折叠面板', () => {
  const draft = firstDraft([
    lookupResult('oald', [
      {
        type: 'structured-content',
        content: {
          tag: 'div',
          content: [
            {
              tag: 'div',
              styleClass: 'oald-phonetics',
              content: [{ tag: 'span', styleClass: 'oald-pronunciation-list', content: 'strʌm' }]
            },
            {
              tag: 'div',
              styleClass: 'oald-sense-single',
              content: [
                { tag: 'div', styleClass: 'oald-sense-header', content: 'strum verb' },
                {
                  tag: 'div',
                  styleClass: 'oald-eng',
                  content:
                    'to play a guitar or similar instrument by moving your fingers up and down across the strings'
                },
                { tag: 'div', styleClass: 'oald-chn', content: ['弹奏（吉他等乐器）'] },
                { tag: 'div', styleClass: 'oald-ex-en', content: 'As she sang she strummed on a guitar.' },
                { tag: 'div', styleClass: 'oald-ex-zh', content: '她边唱边弹吉他。' }
              ]
            },
            {
              tag: 'details',
              styleClass: 'oald-panel',
              content: [
                { tag: 'summary', styleClass: 'oald-panel-title', content: 'Word Origin 词源' },
                { tag: 'div', styleClass: 'oald-panel-content', content: 'late 18th cent.' }
              ]
            }
          ]
        }
      }
    ])
  ]);

  assert.equal(
    draft,
    'to play a guitar or similar instrument by moving your fingers up and down across the strings\n弹奏（吉他等乐器）'
  );
  assert.equal(draft.includes('strʌm'), false);
  assert.equal(draft.includes('As she sang'), false);
  assert.equal(draft.includes('Word Origin'), false);
});

test('词典草稿：空结果返回空串，首词条无释义时继续选下一个有释义词条', () => {
  assert.equal(firstDraft([]), '');
  const result = {
    dictionaryId: 'generic',
    dictionaryTitle: 'Generic',
    priority: 1,
    entries: [
      {
        id: 1,
        dictionaryId: 'generic',
        expression: 'next',
        reading: '',
        definitionTags: [],
        termTags: [],
        rules: [],
        score: 0,
        sequence: 1,
        glossary: [{ type: 'structured-content', content: { tag: 'span', styleClass: 'tag', content: 'noun' } }]
      },
      {
        id: 2,
        dictionaryId: 'generic',
        expression: 'next',
        reading: '',
        definitionTags: [],
        termTags: [],
        rules: [],
        score: 0,
        sequence: 2,
        glossary: [{ type: 'text', text: 'valid definition' }]
      }
    ]
  };
  assert.equal(firstDraft([result]), 'valid definition');
});

test('完整释义按词典分组，保留同一词头的所有义项、换行和未能提取草稿的文本', () => {
  const primary = lookupResult('primary', [
    { type: 'structured-content', content: { tag: 'a', content: '弦をはじいて鳴らす' } }
  ]);
  primary.entries.unshift({
    ...primary.entries[0],
    expression: '別の単語',
    glossary: [{ type: 'text', text: 'unrelated' }]
  });
  primary.entries.push({ ...primary.entries[1], glossary: [{ type: 'text', text: '別の意味' }] });
  const secondary = lookupResult('secondary', [
    {
      type: 'structured-content',
      content: { tag: 'div', content: ['to strum', { tag: 'br' }, 'to pluck & play'] }
    }
  ]);
  const sources = extractAnkiDefinitionSources([primary, secondary], { base: '掻き鳴らす' });
  assert.deepEqual(
    sources.map(({ dictionaryId, text }) => [dictionaryId, text]),
    [
      ['primary', '弦をはじいて鳴らす\n\n別の意味'],
      ['secondary', 'to strum\nto pluck & play']
    ]
  );
  secondary.entries[0].glossary = primary.entries[1].glossary;
  assert.equal(extractAnkiDefinitionSources([secondary], {})[0].draft, '');
});
