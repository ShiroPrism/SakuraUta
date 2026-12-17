/**
 * 本地视频截图制卡 UI 契约：命中行优先/最早回退、开关默认与隔离、可选 HTTP 字段、四语文案。
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildDisplayLyricLines } from '../src/renderer/utils/lyricLines.ts';
import { getAnkiVideoStillTimeSec } from '../src/renderer/utils/ankiAudioRange.ts';
import { useAnki } from '../src/renderer/composables/useAnki.ts';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import zhTW from '../src/renderer/i18n/locales/zh-TW.ts';
import en from '../src/renderer/i18n/locales/en.ts';
import ja from '../src/renderer/i18n/locales/ja.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');

function readRendererSource(...segments) {
  return fs.readFileSync(path.join(RENDERER, ...segments), 'utf8').replace(/\r\n/g, '\n');
}

afterEach(() => {
  delete globalThis.fetch;
});

test('截图时间优先选中的命中行（无论选择顺序），缺少命中行时防御性回退最早保留行', () => {
  const display = buildDisplayLyricLines([
    { time: 10, rawText: 'A', endTime: null },
    { time: 20, rawText: 'B', endTime: null },
    { time: 30, rawText: 'C', endTime: null }
  ]);

  assert.equal(
    getAnkiVideoStillTimeSec(
      [
        { time: 30, rawText: 'C' },
        { time: 10, rawText: 'A' },
        { time: 20, rawText: 'B' }
      ],
      display,
      20
    ),
    24.9
  );
  assert.equal(
    getAnkiVideoStillTimeSec(
      [
        { time: 30, rawText: 'C' },
        { time: 10, rawText: 'A' }
      ],
      display,
      20
    ),
    14.9
  );
});

test('useAnki 原样转发可选的 videoStillTimeSec，旧消息不带该字段时保持兼容', async () => {
  let requestBody = null;
  globalThis.fetch = async (_input, init) => {
    requestBody = JSON.parse(String(init?.body ?? '{}'));
    return new Response(JSON.stringify({ status: 'added', message: 'ok', noteId: 1 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  const anki = useAnki();
  const payload = {
    baseForm: '猫',
    reading: 'ねこ',
    songId: 'video:clip.mkv',
    selectedLines: [{ time: 20, rawText: '猫' }],
    deckName: 'Deck',
    noteType: 'Model',
    ankiConnectUrl: 'http://127.0.0.1:8765',
    audioFilePath: 'F:/video/clip.mkv',
    audioStartSec: 20,
    audioEndSec: 29.8,
    songVolumeGain: 0.5
  };

  await anki.submitCard({ ...payload, videoStillTimeSec: 24.9 });
  assert.equal(requestBody.videoStillTimeSec, 24.9);

  await anki.submitCard(payload);
  assert.equal('videoStillTimeSec' in requestBody, false);
});

test('弹窗只为本地视频且有图片映射时提供默认附图的开关，开关独立于例句音频', () => {
  const dialog = readRendererSource('components', 'anki', 'AnkiCardDialog.vue');

  assert.match(dialog, /import \{ isVideoSongId, isWebDavVideoSongId \} from '@okashi\/core'/);
  assert.match(dialog, /import\s*\{[^}]*\bgetConfiguredImageFields\b[^}]*\}\s*from '@shared\/types\/ankiProfile\.js'/);
  assert.match(
    dialog,
    /import \{ getAnkiAudioRange, getAnkiVideoStillTimeSec \} from '\.\.\/\.\.\/utils\/ankiAudioRange\.js'/
  );
  assert.match(
    dialog,
    /const isLocalVideo = computed\(\(\) => isVideoSongId\(props\.songId\) && !isWebDavVideoSongId\(props\.songId\)\)/
  );
  assert.match(
    dialog,
    /const hasImageMapping = computed\(\(\) => \{[\s\S]*?getConfiguredImageFields\(profile\)\.length > 0/
  );
  assert.match(
    dialog,
    /const shouldOfferVideoStill = computed\(\(\) => isLocalVideo\.value && hasImageMapping\.value\)/
  );
  assert.match(
    dialog,
    /const showVideoStillMappingHint = computed\(\(\) => isLocalVideo\.value && !hasImageMapping\.value\)/
  );

  assert.match(dialog, /v-if="shouldOfferVideoStill"[\s\S]*?data-anki-video-still-toggle/);
  assert.match(dialog, /v-model="videoStillEnabled"[\s\S]*?data-anki-video-still-checkbox[\s\S]*?type="checkbox"/);
  assert.match(dialog, /v-else-if="showVideoStillMappingHint"[\s\S]*?data-anki-video-still-hint/);
  assert.doesNotMatch(dialog, /:disabled="[^"]*videoStillEnabled/);

  assert.match(
    dialog,
    /shouldOfferVideoStill\.value && videoStillEnabled\.value[\s\S]*?getAnkiVideoStillTimeSec\(sorted, timingDisplayLines\.value, props\.hitTime\)/
  );
  assert.match(dialog, /\.\.\.\(videoStillTimeSec !== null \? \{ videoStillTimeSec \} : \{\}\)/);
  assert.match(dialog, /audioStartSec: range\.startSec,\s*audioEndSec: range\.endSec/);
  assert.match(
    readRendererSource('App.vue'),
    /:song-volume-gain="isVideoSongId\(currentAnkiTarget\.songId\) \? videoVolume : songVolume"/
  );
});

test('截图开关在关闭和更换目标时重置，不泄漏到下一次弹窗', () => {
  const dialog = readRendererSource('components', 'anki', 'AnkiCardDialog.vue');

  assert.match(
    dialog,
    /function resetVideoStillState\(\) \{\s*videoStillEnabled\.value = shouldOfferVideoStill\.value;\s*\}/
  );
  assert.match(dialog, /function handleClose\(\) \{[\s\S]*?videoStillEnabled\.value = false;[\s\S]*?emit\('close'\)/);
  assert.match(dialog, /if \(!visible\) \{[\s\S]*?resetParagraphState\(\);[\s\S]*?videoStillEnabled\.value = false;/);
  assert.match(
    dialog,
    /const targetChanged =[\s\S]*?localDeckName\.value = props\.ankiDeckName;[\s\S]*?isSubmitting\.value = false;[\s\S]*?resetVideoStillState\(\);[\s\S]*?void loadLyrics\(\)/
  );
});

test('四种界面语言均补齐视频截图开关与映射提示', () => {
  const required = ['videoStillLabel', 'videoStillHint', 'videoStillMappingHint'];
  for (const [locale, messages] of [
    ['zh-CN', zhCN],
    ['zh-TW', zhTW],
    ['en', en],
    ['ja', ja]
  ]) {
    for (const key of required) {
      assert.equal(typeof messages.anki.card[key], 'string', `${locale} 缺少 anki.card.${key}`);
      assert.ok(messages.anki.card[key].trim(), `${locale} 的 anki.card.${key} 不得为空`);
    }
  }
});

test('四种界面语言覆盖视频截图领域错误码，并保留 Main 返回的 detail 参数', () => {
  const required = [
    'anki_video_remote_unsupported',
    'anki_video_still_requires_video',
    'anki_video_still_time_invalid',
    'anki_video_source_unavailable',
    'anki_video_still_mapping_missing',
    'anki_video_still_unrenderable',
    'anki_video_still_not_appendable',
    'anki_video_still_failed',
    'anki_video_audio_failed',
    'anki_image_store_failed'
  ];
  for (const [locale, messages] of [
    ['zh-CN', zhCN],
    ['zh-TW', zhTW],
    ['en', en],
    ['ja', ja]
  ]) {
    for (const code of required) {
      assert.equal(typeof messages.errors[code], 'string', `${locale} 缺少 errors.${code}`);
      assert.ok(messages.errors[code].trim(), `${locale} 的 errors.${code} 不得为空`);
    }
    assert.match(messages.errors.anki_video_still_failed, /\{detail\}/, `${locale} 必须透出截图失败详情`);
    assert.match(messages.errors.anki_video_audio_failed, /\{detail\}/, `${locale} 必须透出音轨截取失败详情`);
    assert.match(messages.errors.anki_image_store_failed, /\{detail\}/, `${locale} 必须透出图片登记失败详情`);
  }
});
