/**
 * 视频当前媒体的展示身份（离线）。
 *
 * 判别性要求：旧路径把视频 basename 交给音频 `artist - title` 兜底时，
 * 无分隔符的文件名会把完整 basename 误当成歌手；新路径必须无歌手且标题不拆分。
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { stripMediaPrefix } from '@okashi/core';
import { parseSongIdFallback, parseVideoSongIdFallback } from '../src/renderer/utils/songId.ts';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');
const read = (relativePath) => readFile(path.join(RENDERER, relativePath), 'utf8');

test('视频身份不派生歌手：音频兜底返回占位歌手 `-`，视频投影为空字符串', () => {
  const songId = 'video:[Subs] Episode 01 [1080p]';
  const audioFallback = parseSongIdFallback(stripMediaPrefix(songId));

  assert.equal(audioFallback.artist, '-', '音频兜底对无分隔符串给占位 `-`');
  assert.equal(audioFallback.title, '[Subs] Episode 01 [1080p]');
  assert.deepEqual(parseVideoSongIdFallback(songId), {
    artist: '',
    title: '[Subs] Episode 01 [1080p]'
  });
});

test('视频标题保留目录后的完整 basename，不按 ` - ` 拆分', () => {
  const songId = 'video:Season 1/[Subs] Series - Episode 02 - Director Cut [1080p]';
  assert.deepEqual(parseVideoSongIdFallback(songId), {
    artist: '',
    title: '[Subs] Series - Episode 02 - Director Cut [1080p]'
  });
});

test('视频 basename 同时接受 `/` 与 `\\`，且空路径不会伪造歌手', () => {
  assert.deepEqual(parseVideoSongIdFallback('video:Season 1\\Episode 03'), {
    artist: '',
    title: 'Episode 03'
  });
  assert.deepEqual(parseVideoSongIdFallback('video:'), {
    artist: '',
    title: ''
  });
});

test('音频 songId 兜底解析经 @okashi/core 收敛：无分隔符时使用占位歌手 `-`', () => {
  assert.deepEqual(parseSongIdFallback('Artist - Song - Director Cut'), {
    artist: 'Artist',
    title: 'Song - Director Cut'
  });
  assert.deepEqual(parseSongIdFallback('Unsplit audio'), {
    artist: '-',
    title: 'Unsplit audio'
  });
});

test('底栏只让视频走两行标题，并把完整标题放进原生 tooltip', async () => {
  const [source, app, projection] = await Promise.all([
    read('components/navigation/BottomPlayerBar.vue'),
    read('App.vue'),
    read('composables/usePlaybackDisplayProjection.ts')
  ]);

  assert.match(source, /mediaKind === 'video' \? Video : Music/);
  assert.doesNotMatch(source, /MediaKindBadge/);
  assert.match(source, /line-clamp-2 whitespace-normal \[overflow-wrap:anywhere\]/);
  assert.match(source, /:title="mediaKind === 'video' \? title : undefined"/);
  assert.match(source, /<div class="flex min-w-0 items-start gap-1\.5">/);
  assert.match(source, /<p v-if="artist"/);
  assert.doesNotMatch(source, /break-all/);
  assert.match(projection, /import \{ parseVideoSongIdFallback \} from '\.\.\/utils\/songId\.js';/);
  assert.match(projection, /videoDisplayIdentity\.value\?\.artist \?\? ''/);
  assert.match(projection, /videoDisplayIdentity\.value\?\.title \|\| t\('player\.playback\.idleTitle'\)/);
  assert.equal(zhCN.player.playback.idleTitle, '未开始播放');
  assert.equal(en.player.playback.idleTitle, 'Not playing');
  assert.doesNotMatch(app, /parseSongIdFallback\(stripMediaPrefix\(video\.currentVideoSongId/);
  assert.doesNotMatch(projection, /parseSongIdFallback\(stripMediaPrefix\(video\.currentVideoSongId/);
});

test('全屏标题栏保持 38px 单行且不显示媒体类型徽标，空 artist 不渲染分隔点与值', async () => {
  const source = await read('components/NowPlayingTitleBar.vue');

  assert.doesNotMatch(source, /MediaKindBadge/);
  assert.match(source, /<AudioSourceBadge v-if="mediaKind !== 'video'" :audio-source="audioSource" \/>/);
  assert.match(source, /class="ok-np-chrome flex h-\[38px\][^"]*items-center/);
  assert.match(source, /<template v-if="artist">/);
  assert.match(source, /&middot;/);
  assert.match(source, /truncate text-xs/);
});

test('底栏封面打开/关闭态的下拉上拉提示对称，仅悬浮或键盘聚焦时显示', async () => {
  const source = await read('components/navigation/BottomPlayerBar.vue');

  assert.match(source, /const showCoverHint = computed\(\(\) => isCoverHovered\.value \|\| isCoverFocused\.value\);/);
  assert.match(source, /v-if="showCoverHint"/);
  assert.match(source, /<ChevronDown v-if="isNowPlayingOpen"/);
  assert.match(source, /<ChevronUp v-else/);
  assert.doesNotMatch(source, /v-else-if="isNowPlayingOpen"/);
});
