import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const panelPath = path.join(here, '..', 'src', 'renderer', 'components', 'NeteaseAccountPanel.vue');
const source = fs.readFileSync(panelPath, 'utf8');
const [template] = source.split('<script setup');
const playlistsPath = path.join(
  here,
  '..',
  'src',
  'renderer',
  'components',
  'playlists',
  'NeteaseAccountPlaylists.vue'
);
const playlistsSource = fs.readFileSync(playlistsPath, 'utf8');
const [playlistsTemplate] = playlistsSource.split('<script setup');

test('账号面板模板消费显式投影值，不直接读取嵌套 Ref 对象属性', () => {
  assert.equal(
    /\baccount\.(?:status|playlists|liked|qr|error|isLoggedIn|avatarSrc|isLoadingStatus|isLoadingPlaylists|isLoggingOut|importingId)\b/.test(
      template
    ),
    false,
    '模板里的 account 属性不会自动深层解包，必须经 script 中的 computed 投影'
  );
});

test('账号面板的二维码与登录态有独立投影', () => {
  assert.match(source, /const status = computed/);
  assert.match(source, /const qr = computed/);
  assert.match(source, /const isLoggedIn = computed/);
});

test('账号面板只承载登录动作，账号歌单由登录弹窗组合', () => {
  assert.equal(template.includes('我的歌单'), false, '账号面板自身不直接渲染歌单列表');
  assert.equal(template.includes('onImportPlaylist'), false);
  assert.match(playlistsTemplate, /我的歌单|我喜欢的音乐/, '账号歌单区块应保留两处入口');
  assert.match(playlistsSource, /from '\.\.\/ui\/button'/, '账号歌单区块应复用既有 Button');
  const loginDialogPath = path.join(here, '..', 'src', 'renderer', 'components', 'playlists', 'NeteaseLoginDialog.vue');
  const loginDialogSource = fs.readFileSync(loginDialogPath, 'utf8');
  const [loginDialogTemplate] = loginDialogSource.split('<script setup');
  assert.match(loginDialogTemplate, /NeteaseAccountPanel/, '登录弹窗仍承载账号状态与登录动作');
  assert.match(loginDialogTemplate, /NeteaseAccountPlaylists/, '账号歌单应归入登录弹窗');
});

test('账号歌单区块同样只用显式投影，不直接读嵌套 Ref', () => {
  assert.equal(
    /\baccount\.(?:status|playlists|liked|qr|error|isLoggedIn|avatarSrc|isLoadingStatus|isLoadingPlaylists|isLoggingOut|importingId)\b/.test(
      playlistsTemplate
    ),
    false,
    '模板里的嵌套 ref 不会自动解包'
  );
});
