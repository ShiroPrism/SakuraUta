import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');
const readTemplate = (relativePath) =>
  fs.readFileSync(path.join(renderer, relativePath), 'utf8').split('<script setup')[0];

const viewTemplate = readTemplate('views/PlaylistView.vue');
const headerTemplate = readTemplate('components/playlists/OnlinePlaylistPageHeader.vue');
const taskTemplate = readTemplate('components/playlists/OnlinePlaylistTaskStatus.vue');
const taskSource = fs.readFileSync(
  path.join(renderer, 'components', 'playlists', 'OnlinePlaylistTaskStatus.vue'),
  'utf8'
);
const dialogTemplate = readTemplate('components/playlists/AddOnlinePlaylistDialog.vue');
const loginDialogTemplate = readTemplate('components/playlists/NeteaseLoginDialog.vue');
const listTemplate = readTemplate('components/PlaylistListPanel.vue');
const viewSource = fs.readFileSync(path.join(renderer, 'views/PlaylistView.vue'), 'utf8');
const listSource = fs.readFileSync(path.join(renderer, 'components/PlaylistListPanel.vue'), 'utf8');
const songListSource = fs.readFileSync(path.join(renderer, 'components/SongListPanel.vue'), 'utf8');

test('在线歌单页不再渲染独立全宽页头或占据布局高度的任务条', () => {
  assert.equal(viewTemplate.includes('OnlinePlaylistPageHeader'), true, '紧凑页头仍需存在');
  assert.equal(viewTemplate.includes('<OnlinePlaylistTaskStatus'), true, '任务状态组件仍需挂载');

  const topLayout = viewTemplate.match(/<div class="([^"]*flex h-full min-h-0[^"]*)">/)?.[1] ?? '';
  assert.equal(
    topLayout.split(/\s+/).includes('flex-col'),
    false,
    '顶层应为左右两栏，不再用纵向堆叠制造全宽页头/状态条'
  );

  // 模板里 `<section` 与 `class` 分两行（Prettier 排版），匹配需容忍换行。
  const detailSection = viewTemplate.match(
    /<section\s+class="[^"]*\bflex\b[^"]*\bmin-h-0\b[^"]*\bmin-w-0\b[^"]*\bflex-1\b[^"]*\bflex-col\b[^"]*"\s*>([\s\S]*?)<\/section>/
  )?.[1];
  assert.ok(detailSection, '找不到右栏内容壳');
  assert.ok(
    detailSection.indexOf('OnlinePlaylistPageHeader') < detailSection.indexOf('SongListPanel'),
    '页头应在右栏内容壳内、曲目列表之前，而不是占满整个视图宽度'
  );
  assert.match(
    detailSection,
    /<OnlinePlaylistPageHeader[\s\S]*?class="[^"]*\bh-10\b[^"]*"/,
    '紧凑页头应固定为 40px 高'
  );
});

test('任务状态是 Teleport 到 body 的固定浮层，不进入页面文档流', () => {
  assert.match(taskTemplate, /<Teleport to="body">/, '任务状态应 Teleport 到 body');
  const marker = taskTemplate.indexOf('data-online-playlist-task-toast');
  const toastStart = taskTemplate.lastIndexOf('<section', marker);
  const toast = taskTemplate.slice(toastStart, marker);
  const toastClasses = toast.match(/class="([^"]*)"/)?.[1].split(/\s+/) ?? [];
  for (const cls of ['fixed', 'right-4', 'bottom-[100px]', 'z-20']) {
    assert.ok(toastClasses.includes(cls), `固定浮层缺少 ${cls}`);
  }
  assert.equal(/\bbottom-0\b/.test(toast), false, '浮层必须坐在 84px 播放条上方，而不是贴窗口底边');
});

test('两个弹窗职责分离：登录承载账号与账号歌单，导入承载链接', () => {
  assert.match(loginDialogTemplate, /NeteaseAccountPanel/, '登录弹窗应使用账号面板');
  assert.match(loginDialogTemplate, /NeteaseAccountPlaylists/, '登录弹窗应承载账号歌单');
  assert.match(
    loginDialogTemplate,
    /@import-started="\$emit\('import-started'\)"/,
    '登录弹窗内的账号歌单导入必须向页面转发 import-started'
  );
  assert.match(
    viewTemplate,
    /<NeteaseLoginDialog[\s\S]*?@import-started="onAccountImportStarted"/,
    '页面必须接住登录弹窗的账号歌单导入事件'
  );
  assert.equal(loginDialogTemplate.includes('OnlinePlaylistLinkImport'), false, '登录弹窗不得承载链接导入');
  assert.match(dialogTemplate, /OnlinePlaylistLinkImport/, '导入弹窗应承载链接导入');
  assert.equal(
    dialogTemplate.includes('NeteaseAccountPanel'),
    false,
    '导入弹窗不得再嵌完整账号面板（登录动作属于登录弹窗）'
  );
  assert.equal(dialogTemplate.includes('NeteaseAccountPlaylists'), false, '账号歌单不得在导入弹窗重复出现');
  assert.match(dialogTemplate, /request-login/, '未登录时导入弹窗应给出跳转登录的引导');
});

test('任务状态在仅有错误、没有进度对象时仍使用危险态', () => {
  assert.match(taskSource, /props\.progress\?\.state === 'failed' \|\| \(props\.error && !props\.progress\)/);
});

test('添加弹窗：外层不滚动，头部固定，仅内容区纵向滚动', () => {
  const dialogTag = dialogTemplate.match(/<DialogScrollContent[\s\S]*?>/)?.[0] ?? '';
  assert.match(dialogTag, /\boverflow-hidden\b/, '弹窗外壳不能整体滚动');
  assert.match(dialogTag, /max-h-\[calc\(100vh-2rem\)\]/, '弹窗高度应受视口约束');
  assert.match(dialogTag, /\bmy-0\b/, '弹窗最大高度已预留视口边距，外层不得再叠加滚动 margin');

  const bodyTag = dialogTemplate.match(/<div[\s\S]*?data-online-playlist-dialog-body[\s\S]*?>/)?.[0] ?? '';
  assert.match(bodyTag, /\boverflow-y-auto\b/, '弹窗内容区应有内部纵向滚动');
  assert.match(bodyTag, /\boverflow-x-hidden\b/, '弹窗内容区不得出现横向滚动条');
  assert.match(bodyTag, /\bmin-h-0\b/, '内容区必须能在 flex 列内收缩');
});

test('在线歌单页与左栏采用紧凑的封面/行距，不保留 128px hero 与 32px 封面缩进', () => {
  assert.equal(viewTemplate.includes('h-32 w-32'), false, '右栏 hero 不应保留 128px 封面');
  assert.match(viewTemplate, /h-16 w-16/, '右栏封面应使用紧凑尺寸');
  assert.equal(listTemplate.includes('gap-3 rounded-lg px-2 py-2'), false, '左栏行距应已收紧');
  assert.equal(listTemplate.includes('h-10 w-10'), true, '左栏仍保留可辨识的缩略封面');
});

test('最小窗口宽度下详情头部允许动作换到下一行，不与标题硬挤', () => {
  const detailHeader = viewTemplate.match(/<div[\s\S]*?class="playlist-detail-header[^"]*"[\s\S]*?>/)?.[0] ?? '';
  assert.match(detailHeader, /\bflex-wrap\b/, '详情头部应在窄容器内换行');
  assert.match(viewTemplate, /class="playlist-detail-actions flex shrink-0 items-center gap-2"/);
});

test('最小窗口宽度下左栏收窄、详情动作整行换位、远程表收起专辑列', () => {
  assert.match(
    listSource,
    /\.playlist-rail\s*\{[\s\S]*?width:\s*clamp\(220px,\s*24vw,\s*280px\)/,
    '左栏必须在窄视口收窄到 220px'
  );
  assert.match(viewSource, /\.playlist-detail-shell\s*\{[\s\S]*?container-type:\s*inline-size/);
  assert.match(
    viewSource,
    /@container \(max-width: 620px\)[\s\S]*?\.playlist-detail-actions\s*\{[\s\S]*?width:\s*100%/,
    '详情动作必须在窄容器里整行换位'
  );
  assert.match(songListSource, /\.song-list-panel\s*\{[\s\S]*?container-type:\s*inline-size/);
  assert.match(
    songListSource,
    /@container \(max-width: 620px\)[\s\S]*?\.remote-grid\s*\{[\s\S]*?grid-template-columns:\s*40px minmax\(0, 1fr\) 52px 64px/,
    '远程表在窄容器里必须使用精简列网格'
  );
  assert.match(songListSource, /\.remote-grid \.album-col\s*\{[\s\S]*?display:\s*none/, '专辑列在窄容器里必须收起');
});

test('在线歌单只保留歌词列；VIP 标识在歌曲列歌手名前，缓存列已移除', () => {
  assert.match(songListSource, /<span class="text-center">\{\{ t\('library\.columns\.lyrics'\) \}\}<\/span>/);
  assert.equal(zhCN.library.columns.lyrics, '歌词');
  assert.equal(en.library.columns.lyrics, 'Lyrics');
  assert.doesNotMatch(
    songListSource,
    /<span class="text-center">\{\{ t\('library\.columns\.audio'\) \}\}<\/span>/,
    '音频列必须移除'
  );
  assert.doesNotMatch(songListSource, /cache-col/, '缓存列必须移除');
  assert.match(
    songListSource,
    /song\.remote\?\.audio === 'restricted'[\s\S]*?remoteAudioLabel[\s\S]*?song\.artist/,
    'VIP 标识必须位于歌手信息之前'
  );
});

test('歌单详情动作使用真实 Button 组件（漏 import 会退化成原生按钮，图标竖排）', () => {
  assert.match(
    viewSource,
    /import \{ Button \} from '\.\.\/components\/ui\/button'/,
    'PlaylistView 必须显式引入 Button；否则 <Button> 会被当成原生元素渲染'
  );
  const detailActions = viewTemplate.match(/<div class="playlist-detail-actions[\s\S]*?<\/div>/)?.[0] ?? '';
  assert.equal((detailActions.match(/<Button\b/g) ?? []).length, 2, '同步 / 删除都应使用 Button 组件');
  assert.match(detailActions, /playlists\.deleteAction/, '详情动作区应提供删除入口');
  assert.equal(zhCN.playlists.deleteAction, '删除');
});

test('任务浮层只在所有弹窗都关闭时显示', () => {
  assert.match(viewSource, /NeteaseLoginDialog/);
  assert.match(viewSource, /importDialogOpen/);
  assert.match(viewSource, /loginDialogOpen/);
  assert.match(viewSource, /deleteDialogOpen/);
  assert.match(
    viewSource,
    /:progress="onlineProgress"[\s\S]*?:error="importError"/,
    '浮层仍消费弹窗关闭后才可见的投影'
  );
  assert.equal(viewTemplate.includes(':online-progress="dialogProgress"'), true, '导入弹窗必须消费弹窗内专用进度投影');
});

test('紧凑页头保留页面身份、账号状态和唯一 CTA', () => {
  assert.match(headerTemplate, /t\('playlists\.pageTitle'\)/, '页头必须保留页面身份');
  assert.equal(zhCN.playlists.pageTitle, '在线歌单');
  assert.equal(en.playlists.pageTitle, 'Online Playlists');
  assert.match(headerTemplate, /accountButtonLabel/, '页头必须保留账号状态');
  assert.match(headerTemplate, /t\('playlists\.addOnlinePlaylist'\)/, '页头必须保留唯一新增入口');
  assert.equal(zhCN.playlists.addOnlinePlaylist, '添加在线歌单');
  assert.match(headerTemplate, /@click="\$emit\('open-login'\)"/, '账号 chip 应只打开登录弹窗');
  assert.match(headerTemplate, /@click="\$emit\('open-import'\)"/, '主按钮应只打开导入弹窗');
  assert.equal((headerTemplate.match(/<Button\b/g) ?? []).length, 1, '页头只应有一个品牌 CTA');
});

test('紧凑页头在窄内容区不换行：说明文案与账号文字按容器宽度让位', () => {
  const headerSource = fs.readFileSync(
    path.join(renderer, 'components', 'playlists', 'OnlinePlaylistPageHeader.vue'),
    'utf8'
  );
  const rootTag = headerSource.match(/<header class="([^"]*)"/)?.[1] ?? '';
  assert.equal(rootTag.split(/\s+/).includes('flex-wrap'), false, '固定 40px 页头不得换行溢出');
  assert.doesNotMatch(headerSource, /page-description/);
  assert.match(headerSource, /@container \(max-width: 430px\)[\s\S]*?\.account-label\s*\{[\s\S]*?display:\s*none/);
});
