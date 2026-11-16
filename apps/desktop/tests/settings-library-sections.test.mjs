import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const components = path.join(here, '..', 'src', 'renderer', 'components');
const settingsPanel = fs.readFileSync(path.join(components, 'SettingsPanel.vue'), 'utf8');
const webdavPanel = fs.readFileSync(path.join(components, 'WebDavSourcesPanel.vue'), 'utf8');
const directoryList = fs.readFileSync(path.join(components, 'DirectoryRootList.vue'), 'utf8');
const saveBar = fs.readFileSync(path.join(components, 'LibrarySaveBar.vue'), 'utf8');

test('设置页拆成音乐、本地视频与 WebDAV 三张来源卡', () => {
  assert.match(settingsPanel, />\s*音乐文件夹\s*</);
  assert.match(settingsPanel, />\s*本地视频文件夹\s*</);
  assert.match(settingsPanel, /<WebDavSourcesPanel/);
  assert.doesNotMatch(settingsPanel, />\s*音乐库\s*</, '旧的“音乐库”总盒标题应移除');
});

test('音频与歌词共用目录列表组件，宽屏两栏、窄屏堆叠', () => {
  assert.equal((settingsPanel.match(/<DirectoryRootList/g) ?? []).length, 3);
  assert.match(settingsPanel, /lg:grid-cols-2/);
  assert.match(settingsPanel, /title="音频文件夹"/);
  assert.match(settingsPanel, /title="歌词文件夹"/);
  assert.match(directoryList, /rounded-lg border/);
  assert.match(directoryList, /aria-label="`移除\$\{title\} \$\{dir\}`"/);
});

test('保存并重建收敛为三张卡之后的单一全局操作条', () => {
  assert.match(settingsPanel, /<LibrarySaveBar/);
  assert.doesNotMatch(settingsPanel, />\s*保存并重建\s*</, '卡内不再保留第二个保存按钮');
  assert.match(saveBar, />\s*库索引\s*</);
  assert.match(saveBar, /保存并重建/);
  assert.match(saveBar, /重建中/);
});

test('WebDAV 面板自身就是独立设置卡片，标题层级与其它来源卡一致', () => {
  assert.match(webdavPanel, /<section class="rounded-\[10px\] border/);
  assert.match(webdavPanel, /<h3[^>]*>WebDAV 视频来源<\/h3>/);
  assert.match(webdavPanel, /添加 WebDAV/);
});
