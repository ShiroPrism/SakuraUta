import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import zhTW from '../src/renderer/i18n/locales/zh-TW.ts';
import en from '../src/renderer/i18n/locales/en.ts';
import ja from '../src/renderer/i18n/locales/ja.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.join(here, '..');
const renderer = path.join(desktop, 'src', 'renderer');
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');

const app = read(renderer, 'App.vue');
const settingsView = read(renderer, 'views', 'SettingsView.vue');
const mainIndex = read(desktop, 'src', 'main', 'index.ts');
const mainWindow = read(desktop, 'src', 'main', 'windows', 'mainWindow.ts');
const apiServer = read(desktop, 'src', 'main', 'server', 'apiServer.ts');
const settingsHandlers = read(desktop, 'src', 'main', 'handlers', 'settingsHandlers.ts');
const workspaceConfig = read(desktop, 'src', 'main', 'services', 'workspaceConfig.ts');
const previewScript = read(desktop, '..', '..', 'scripts', 'dev-desktop-setup.mjs');
const electronViteConfig = read(desktop, 'electron.vite.config.ts');

test('首启不再有独立配置页、启动门或 renderer 首启 composable', () => {
  for (const relative of [
    ['src', 'renderer', 'components', 'FirstLaunchSetupView.vue'],
    ['src', 'renderer', 'components', 'FirstLaunchGate.vue'],
    ['src', 'renderer', 'components', 'FirstLaunchReminder.vue'],
    ['src', 'renderer', 'composables', 'useFirstLaunchSetup.ts']
  ]) {
    assert.equal(fs.existsSync(path.join(desktop, ...relative)), false, `${relative.join('/')} 必须删除`);
  }

  assert.doesNotMatch(app, /FirstLaunch|firstLaunch|first-launch/i);
  assert.match(app, /<RebuildBanner\b/);
  assert.doesNotMatch(app, /<template v-else>[\s\S]*<RebuildBanner/);
});

test('主进程在系统语言设置初始化后才决定一次性打开 /settings', () => {
  const bootstrapCall = mainIndex.indexOf('await bootstrapBackend();');
  const localeCall = mainIndex.indexOf('initialLocale = await workspaceConfig.initOrReadUiLocale();');
  const decisionCall = mainIndex.indexOf('await workspaceConfig.shouldOpenSettingsOnFirstLaunch()');
  const createCall = mainIndex.indexOf('createMainWindow(windowOptions);');
  const completeCall = mainIndex.indexOf('void workspaceConfig.completeFirstLaunch();');

  assert.ok(bootstrapCall >= 0);
  assert.ok(localeCall > bootstrapCall);
  assert.ok(decisionCall > localeCall);
  assert.ok(createCall > decisionCall);
  assert.ok(completeCall > createCall);
  assert.match(mainIndex, /initialRoute = '\/settings'/);
  assert.match(mainIndex, /\.\.\.\(initialRoute \? \{ initialRoute \} : \{\}\)/);
});

test('首启状态只由主进程读取，HTTP 路由与 renderer API 调用均已移除', () => {
  assert.doesNotMatch(apiServer, /settings\/first-launch|SettingsFirstLaunch|getFirstLaunchStatus/i);
  assert.doesNotMatch(settingsHandlers, /settings\/first-launch|SettingsFirstLaunch|FirstLaunchStatus/i);
  assert.doesNotMatch(read(renderer, 'utils', 'apiClient.ts'), /first-launch/i);
  assert.doesNotMatch(workspaceConfig, /FirstLaunchStatus|getFirstLaunchStatus/);
  assert.match(workspaceConfig, /shouldOpenSettingsOnFirstLaunch/);
  assert.doesNotMatch(workspaceConfig, /firstLaunchPreviewCompletedThisProcess/);
});

test('标记写失败不阻塞窗口，正常重启继续使用既有路由恢复', () => {
  assert.match(
    workspaceConfig,
    /catch \(error\) \{\s*console\.error\('Unable to mark first launch complete:', error\);/
  );
  assert.match(
    mainWindow,
    /const baseUrl = appendApiPortQuery\(devRendererUrl \?\? getRendererEntryUrl\(\), options\.apiPort\)/
  );
  assert.match(mainWindow, /const startUrl = appendInitialRouteHash\(baseUrl, options\.initialRoute\)/);
  assert.match(mainWindow, /getStartUrl: \(\) => baseUrl/);
});

test('设置页仍默认打开媒体库分区，没有首启分区跳转或提醒状态', () => {
  assert.match(settingsView, /const activeSection = ref<SettingsSectionId>\('library'\)/);
  assert.doesNotMatch(settingsView, /settingsSectionRequest|firstLaunch/i);
  assert.doesNotMatch(app, /navigateToSettingsSection|reminderSections|dismissReminder/i);
});

test('四套翻译已删除首启页、加载、错误与完成动作文案', () => {
  for (const locale of [zhCN, zhTW, en, ja]) {
    assert.equal('firstLaunch' in locale, false);
  }
  assert.equal(zhCN.settings.sections.library, '媒体库');
  assert.equal(zhTW.settings.sections.library, '媒體庫');
  assert.equal(en.settings.sections.library, 'Library');
  assert.equal(ja.settings.sections.library, 'ライブラリ');
});

test('dev 预览继续强制全新路由并隔离工作区、API、renderer 与 CDP 端口', () => {
  assert.match(previewScript, /OKASHI_DEV_FIRST_LAUNCH: '1'/);
  assert.match(previewScript, /OKASHI_TEST_USER_DATA_DIR: path\.join\(previewProfile, 'user-data'\)/);
  assert.match(previewScript, /OKASHI_APP_ROOT: path\.join\(previewProfile, 'workspace'\)/);
  assert.match(previewScript, /OKASHI_DEBUG_PORT: process\.env\.OKASHI_SETUP_DEBUG_PORT \|\| '9223'/);
  assert.match(electronViteConfig, /OKASHI_DEV_FIRST_LAUNCH === '1'/);
  assert.match(electronViteConfig, /FIRST_LAUNCH_PREVIEW_API_PORT/);
  assert.match(electronViteConfig, /FIRST_LAUNCH_PREVIEW_RENDERER_PORT/);
  assert.match(electronViteConfig, /strictPort: firstLaunchPreview/);
});
