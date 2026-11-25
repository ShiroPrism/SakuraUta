/**
 * 分词页「分词流 / 词表」切换是按钮，鼠标悬浮必须是手型。
 * 根因在共享 TabsTrigger 原语，不在 TokenizerView 逐个补 class。
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');

test('TabsTrigger 使用手型光标，分词流 / 词表均复用', async () => {
  const [trigger, view] = await Promise.all([
    readFile(path.join(RENDERER, 'components/ui/tabs/TabsTrigger.vue'), 'utf8'),
    readFile(path.join(RENDERER, 'views/TokenizerView.vue'), 'utf8')
  ]);

  assert.match(trigger, /cursor-pointer/);
  assert.match(view, /<TabsTrigger value="flow">/);
  assert.match(view, /<TabsTrigger value="table">/);
});
