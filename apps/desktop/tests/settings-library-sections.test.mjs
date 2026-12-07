import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const components = path.join(here, '..', 'src', 'renderer', 'components');
const librarySection = fs.readFileSync(path.join(components, 'settings', 'SettingsLibrarySection.vue'), 'utf8');
const webdavPanel = fs.readFileSync(path.join(components, 'WebDavConnectionsPanel.vue'), 'utf8');
const directoryList = fs.readFileSync(path.join(components, 'DirectoryRootList.vue'), 'utf8');
const saveBar = fs.readFileSync(path.join(components, 'LibrarySaveBar.vue'), 'utf8');

test('设置页拆成音乐、本地视频与 WebDAV 三张来源卡', () => {
  assert.match(librarySection, /t\('settings\.library\.musicTitle'\)/);
  assert.match(librarySection, /t\('settings\.library\.videoTitle'\)/);
  assert.match(librarySection, /<WebDavConnectionsPanel/);
  assert.doesNotMatch(librarySection, />\s*音乐库\s*</, '旧的“音乐库”总盒标题应移除');
  assert.equal(zhCN.settings.library.musicTitle, '本地音频文件夹');
  assert.equal(zhCN.settings.library.videoTitle, '本地视频文件夹');
  assert.equal(zhCN.settings.library.videoDirsDesc, '存放本地视频文件的文件夹。');
  assert.equal(en.settings.library.musicTitle, 'Local Audio Folders');
  assert.equal(en.settings.library.videoTitle, 'Local Video Folders');
  assert.match(zhCN.settings.library.musicDesc, /\.vtt/);
  assert.match(en.settings.library.musicDesc, /\.vtt/);
  assert.doesNotMatch(zhCN.settings.library.lyricsDirsDesc, /\.vtt/);
  assert.doesNotMatch(en.settings.library.lyricsDirsDesc, /\.vtt/);
});

test('音频/歌词/视频/字幕共用目录列表组件，宽屏两栏、窄屏堆叠', () => {
  assert.equal((librarySection.match(/<DirectoryRootList/g) ?? []).length, 4);
  assert.match(librarySection, /lg:grid-cols-2/);
  assert.match(librarySection, /:title="t\('settings\.library\.audioDirsTitle'\)"/);
  assert.match(librarySection, /:title="t\('settings\.library\.lyricsDirsTitle'\)"/);
  assert.match(librarySection, /:title="t\('settings\.library\.subtitleDirsTitle'\)"/);
  assert.match(directoryList, /rounded-lg border/);
  assert.match(directoryList, /:aria-label="t\('settings\.library\.removeDirAria', \{ title, dir \}\)"/);
  assert.match(directoryList, /<Dialog\b/);
  assert.match(directoryList, /:open="removeDialogOpen"/);
  assert.match(directoryList, /t\('settings\.library\.removeDirConfirmTitle'\)/);
  assert.match(directoryList, /t\('settings\.library\.removeDirConfirmButton'\)/);
  assert.doesNotMatch(directoryList, /@click="onRemove\(index\)"/);
  assert.equal(zhCN.settings.library.audioDirsTitle, '音频文件夹');
  assert.equal(zhCN.settings.library.lyricsDirsTitle, '歌词文件夹');
  assert.equal(zhCN.settings.library.subtitleDirsTitle, '字幕文件夹');
  assert.equal(en.settings.library.audioDirsTitle, 'Audio Folders');
});

test('保存并索引收敛为媒体库分区底部的单一固定操作条', () => {
  assert.match(librarySection, /<template #footer>/);
  assert.match(librarySection, /<LibrarySaveBar/);
  assert.doesNotMatch(librarySection, />\s*保存并索引\s*</, '卡内不再保留第二个保存按钮');
  assert.doesNotMatch(librarySection, /重建整个曲库索引/, '媒体库不得出现重建入口');
  assert.match(saveBar, /common\.librarySave\.title/);
  assert.match(saveBar, /common\.librarySave\.buttonSave/);
  assert.doesNotMatch(saveBar, /保存并重建/);
  assert.match(saveBar, /common\.librarySave\.buttonRebuilding/);
  assert.equal(zhCN.common.librarySave.title, '曲库索引');
  assert.equal(zhCN.common.librarySave.buttonSave, '保存并索引');
  assert.match(zhCN.common.librarySave.buttonRebuilding, /重建中/);
  assert.equal(en.common.librarySave.buttonSave, 'Save & Index');
});

test('WebDAV 面板自身就是独立设置卡片，标题层级与其它来源卡一致', () => {
  assert.match(webdavPanel, /<section class="rounded-\[10px\] border/);
  assert.match(webdavPanel, /<h3[^>]*>\{\{ t\('webdav\.title'\) \}\}<\/h3>/);
  assert.match(webdavPanel, /t\('webdav\.addButton'\)/);
  assert.match(webdavPanel, /t\('webdav\.dialogs\.saveAndBrowseButton'\)/);
  assert.match(webdavPanel, /t\('webdav\.draftBadge'\)/);
  assert.equal(zhCN.webdav.title, 'WebDAV 连接');
  assert.equal(en.webdav.title, 'WebDAV Connections');
});

test('已选扫描根有上限滚动区，长路径吃余量而不是固定 260px 截断', () => {
  assert.match(
    webdavPanel,
    /v-if="selectedRoots\.length > 0"[\s\S]{0,180}max-h-\[min\(18vh,160px\)\][\s\S]{0,80}overflow-y-auto/
  );
  assert.match(webdavPanel, /class="flex w-full min-w-0 items-center gap-2/);
  assert.match(webdavPanel, /class="min-w-0 flex-1 truncate"/);
  assert.doesNotMatch(webdavPanel, /max-w-\[260px\]/);
  assert.doesNotMatch(webdavPanel, /当前：\{\{ currentPath \}\}/);
  assert.match(webdavPanel, /t\('webdav\.browse\.emptyRoots'\)/);
});

test('WebDAV 浏览态固定弹窗高度，列表增长不顶穿 footer', () => {
  assert.match(webdavPanel, /h-\[calc\(100vh-2rem\)\] max-h-\[720px\]/);
  assert.match(webdavPanel, /min-h-\[120px\] flex-1 overflow-y-auto/);
});
