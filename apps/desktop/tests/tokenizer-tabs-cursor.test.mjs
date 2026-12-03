/**
 * 分词页「分词流 / 词表」切换是按钮，鼠标悬浮必须是手型。
 * 根因在共享 TabsTrigger 原语，不在 TokenizerView 逐个补 class。
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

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

test('globals.css 在 @layer base 恢复非禁用按钮与 role=button 的手型基准', async () => {
  const globals = await readFile(path.join(RENDERER, 'styles/globals.css'), 'utf8');

  assert.match(
    globals,
    /@layer base\s*\{[\s\S]*button:not\(:disabled\),[\s\S]*\[role='button'\]:not\(\[aria-disabled='true'\]\)\s*\{\s*cursor:\s*pointer;\s*\}/
  );
});

test('定位当前播放歌曲按钮与下拉选项使用手型光标', async () => {
  const [songList, queueList, selectItem, voicePicker] = await Promise.all([
    readFile(path.join(RENDERER, 'components/SongListPanel.vue'), 'utf8'),
    readFile(path.join(RENDERER, 'components/PlaybackQueueList.vue'), 'utf8'),
    readFile(path.join(RENDERER, 'components/ui/select/SelectItem.vue'), 'utf8'),
    readFile(path.join(RENDERER, 'components/TtsVoicePicker.vue'), 'utf8')
  ]);

  assert.match(
    songList,
    /class="[^"]*cursor-pointer[^"]*disabled:cursor-not-allowed[^"]*"[\s\S]*?'library\.locateCurrent'/
  );
  assert.equal(zhCN.library.locateCurrent, '定位当前播放歌曲');
  assert.ok(en.library.locateCurrent.length > 0);
  assert.match(
    queueList,
    /class="[^"]*cursor-pointer[^"]*disabled:cursor-not-allowed[^"]*"[\s\S]*?'player\.queue\.locateCurrent'/
  );
  assert.equal(zhCN.player.queue.locateCurrent, '定位当前播放项');
  assert.match(selectItem, /cursor-pointer/);
  assert.doesNotMatch(selectItem, /cursor-default/);
  assert.match(voicePicker, /cursor-pointer/);
  assert.doesNotMatch(voicePicker, /cursor-default/);
});
