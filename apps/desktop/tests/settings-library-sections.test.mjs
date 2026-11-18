import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const components = path.join(here, '..', 'src', 'renderer', 'components');
const librarySection = fs.readFileSync(path.join(components, 'settings', 'SettingsLibrarySection.vue'), 'utf8');
const webdavPanel = fs.readFileSync(path.join(components, 'WebDavConnectionsPanel.vue'), 'utf8');
const directoryList = fs.readFileSync(path.join(components, 'DirectoryRootList.vue'), 'utf8');
const saveBar = fs.readFileSync(path.join(components, 'LibrarySaveBar.vue'), 'utf8');

test('设置页拆成音乐、本地视频与 WebDAV 三张来源卡', () => {
  assert.match(librarySection, />\s*音乐文件夹\s*</);
  assert.match(librarySection, />\s*本地视频文件夹\s*</);
  assert.match(librarySection, /<WebDavConnectionsPanel/);
  assert.doesNotMatch(librarySection, />\s*音乐库\s*</, '旧的“音乐库”总盒标题应移除');
});

test('音频/歌词/视频/字幕共用目录列表组件，宽屏两栏、窄屏堆叠', () => {
  assert.equal((librarySection.match(/<DirectoryRootList/g) ?? []).length, 4);
  assert.match(librarySection, /lg:grid-cols-2/);
  assert.match(librarySection, /title="音频文件夹"/);
  assert.match(librarySection, /title="歌词文件夹"/);
  assert.match(librarySection, /title="字幕文件夹"/);
  assert.match(directoryList, /rounded-lg border/);
  assert.match(directoryList, /aria-label="`移除\$\{title\} \$\{dir\}`"/);
});

test('保存并索引收敛为媒体库分区底部的单一固定操作条', () => {
  assert.match(librarySection, /<template #footer>/);
  assert.match(librarySection, /<LibrarySaveBar/);
  assert.doesNotMatch(librarySection, />\s*保存并索引\s*</, '卡内不再保留第二个保存按钮');
  assert.doesNotMatch(librarySection, /重建整个曲库索引/, '媒体库不得出现重建入口');
  assert.match(saveBar, />\s*库索引\s*</);
  assert.match(saveBar, /保存并索引/);
  assert.doesNotMatch(saveBar, /保存并重建/);
  assert.match(saveBar, /重建中/);
});

test('WebDAV 面板自身就是独立设置卡片，标题层级与其它来源卡一致', () => {
  assert.match(webdavPanel, /<section class="rounded-\[10px\] border/);
  assert.match(webdavPanel, /<h3[^>]*>WebDAV 连接<\/h3>/);
  assert.match(webdavPanel, /添加 WebDAV/);
  assert.match(webdavPanel, /保存并浏览目录/);
  assert.match(webdavPanel, /目录待保存/);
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
  assert.match(webdavPanel, /还没有选择扫描根/);
});

test('WebDAV 浏览态固定弹窗高度，列表增长不顶穿 footer', () => {
  assert.match(webdavPanel, /h-\[calc\(100vh-2rem\)\] max-h-\[720px\]/);
  assert.match(webdavPanel, /min-h-\[120px\] flex-1 overflow-y-auto/);
});
