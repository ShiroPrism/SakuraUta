import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');
const settingsComponents = path.join(renderer, 'components', 'settings');

const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');
const settingsSections = read(settingsComponents, 'settingsSections.ts');
const settingsView = read(renderer, 'views', 'SettingsView.vue');
const sectionNav = read(settingsComponents, 'SettingsSectionNav.vue');
const sectionFrame = read(settingsComponents, 'SettingsSectionFrame.vue');
const sectionScrollComposable = read(renderer, 'composables', 'useSettingsSectionScroll.ts');
const app = read(renderer, 'App.vue');
const appNavigation = read(renderer, 'composables', 'useAppNavigation.ts');
const sidebarNav = read(renderer, 'components', 'navigation', 'SidebarNav.vue');
const librarySection = read(settingsComponents, 'SettingsLibrarySection.vue');
const dictionarySection = read(settingsComponents, 'SettingsDictionarySection.vue');
const voiceSection = read(settingsComponents, 'SettingsVoiceSection.vue');
const ankiSection = read(settingsComponents, 'SettingsAnkiSection.vue');
const ankiPanel = read(renderer, 'components', 'anki', 'AnkiSettingsPanel.vue');
const generalSection = read(settingsComponents, 'SettingsGeneralSection.vue');
const bindings = read(renderer, 'composables', 'useViewBindings.ts');

const propsOf = (source) => {
  const block = source.match(/interface Props \{([\s\S]*?)\n\}/)?.[1] ?? '';
  return [...block.matchAll(/^\s+([A-Za-z_$][\w$]*)\??:/gm)].map((match) => match[1]);
};

const openingTagOf = (source, tag) => source.match(new RegExp(`<${tag}\\b[\\s\\S]*?>`))?.[0] ?? '';

const toKebabCase = (value) => value.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

test('设置分区顺序、名称与图标只由一份清单维护', () => {
  const ids = [...settingsSections.matchAll(/id: '([^']+)'/g)].map((match) => match[1]);
  const labelKeys = [...settingsSections.matchAll(/labelKey: '([^']+)'/g)].map((match) => match[1]);

  assert.deepEqual(ids, ['library', 'dictionary', 'voice', 'anki', 'general']);
  assert.deepEqual(labelKeys, [
    'settings.sections.library',
    'settings.sections.dictionary',
    'settings.sections.voice',
    'settings.sections.anki',
    'settings.sections.general'
  ]);
  for (const [id, icon] of [
    ['library', 'LibraryBig'],
    ['dictionary', 'BookOpenText'],
    ['voice', 'AudioLines'],
    ['anki', 'Layers'],
    ['general', 'Settings2']
  ]) {
    assert.match(
      settingsSections,
      new RegExp(`id: '${id}', labelKey: 'settings\\.sections\\.${id}', icon: ${icon} \\}`),
      `${id} 的 labelKey 与 icon 必须和清单绑定`
    );
  }
  assert.deepEqual(Object.values(zhCN.settings.sections), ['媒体库', '词典', '语音', 'Anki', '通用']);
  assert.deepEqual(Object.values(en.settings.sections), ['Library', 'Dictionaries', 'Voice', 'Anki', 'General']);
});

test('SettingsView 使用 KeepAlive 与条件链懒挂载五个分区', () => {
  assert.match(settingsView, /<KeepAlive>/);
  assert.match(settingsView, /const activeSection = ref<SettingsSectionId>\('library'\)/);

  const tags = [
    '<SettingsLibrarySection',
    '<SettingsDictionarySection',
    '<SettingsVoiceSection',
    '<SettingsAnkiSection',
    '<SettingsGeneralSection'
  ];
  let previous = -1;
  for (const tag of tags) {
    const index = settingsView.indexOf(tag);
    assert.ok(index > previous, `${tag} 必须按分区顺序出现`);
    previous = index;
  }

  assert.match(settingsView, /v-if="activeSection === 'library'"/);
  assert.match(settingsView, /v-else-if="activeSection === 'dictionary'"/);
  assert.match(settingsView, /v-else-if="activeSection === 'voice'"/);
  assert.match(settingsView, /v-else-if="activeSection === 'anki'"/);
  assert.match(settingsView, /v-else\b/);
  assert.doesNotMatch(settingsView, /overflow-y-auto/, '页面级不得出现第二个纵向滚动容器');
});

test('五个分区组件存在，且旧 SettingsPanel 已移除', () => {
  const files = [
    'SettingsLibrarySection.vue',
    'SettingsDictionarySection.vue',
    'SettingsVoiceSection.vue',
    'SettingsAnkiSection.vue',
    'SettingsGeneralSection.vue'
  ];
  for (const file of files) {
    assert.equal(fs.existsSync(path.join(settingsComponents, file)), true, `${file} 必须存在`);
  }
  assert.equal(fs.existsSync(path.join(renderer, 'components', 'SettingsPanel.vue')), false);
  assert.doesNotMatch(settingsView, /SettingsPanel/);
});

test('滚动位置由 SettingsView 集中保存和恢复，分区外壳只提供唯一滚动容器', () => {
  assert.match(settingsView, /useSettingsSectionScroll\(\{ activeSection, containerRef: contentRef \}\)/);
  assert.match(settingsView, /ref="contentRef"/);
  assert.equal((sectionFrame.match(/overflow-y-auto/g) ?? []).length, 1);
  assert.match(sectionFrame, /data-settings-section-scroll/);
  assert.match(sectionFrame, /<slot name="footer" \/>/);
  assert.match(sectionFrame, /<h2[^>]*text-\[18px\]/);
  assert.match(sectionScrollComposable, /onActivated\(\(\) => \{/);
  assert.match(sectionScrollComposable, /onDeactivated\(\(\) => \{/);
  assert.match(sectionScrollComposable, /onBeforeRouteLeave\(\(\) => \{/);
  assert.match(sectionScrollComposable, /SECTION_SCROLL_SELECTOR/);
});

test('右侧导航固定五项，活动态、未保存提示与折叠态可访问', () => {
  const navOpeningTag = openingTagOf(sectionNav, 'nav');
  assert.match(navOpeningTag, /:aria-label="t\('settings\.nav\.ariaLabel'\)"/);
  assert.match(sectionNav, /v-for="section in SETTINGS_SECTIONS"/);
  assert.match(sectionNav, /:aria-current="activeSection === section\.id \? 'true' : undefined"/);
  assert.match(sectionNav, /:aria-label="sectionAriaLabel\(section\)"/);
  assert.match(sectionNav, /:title="sectionAriaLabel\(section\)"/);
  assert.match(sectionNav, /section\.id === 'library' && libraryDirty/);
  assert.match(sectionNav, /t\('settings\.nav\.unsavedAria', \{ label \}\)/);
  assert.equal(zhCN.settings.nav.ariaLabel, '设置分区');
  assert.equal(zhCN.settings.nav.unsavedAria, '{label}，有未保存修改');
  assert.equal(en.settings.nav.ariaLabel, 'Settings sections');
  assert.equal(en.settings.nav.unsavedAria, '{label}, unsaved changes');
  assert.match(sectionNav, /class="settings-section-nav__dot[^"]*"[\s\S]*?aria-hidden="true"/);
  assert.match(sectionNav, /width: 184px/);
  assert.match(sectionNav, /@container \(max-width: 900px\)/);
  assert.match(sectionNav, /width: 48px/);
  assert.match(sectionNav, /\.settings-section-nav__label\s*\{\s*display: none;/);
});

test('侧栏宽度单源维护，收起补偿经根节点继承给设置页', () => {
  const expandedWidth = Number(appNavigation.match(/SIDEBAR_WIDTH_EXPANDED = (\d+);/)?.[1]);
  const collapsedWidth = Number(appNavigation.match(/SIDEBAR_WIDTH_COLLAPSED = (\d+);/)?.[1]);
  assert.equal(expandedWidth, 220);
  assert.equal(collapsedWidth, 71);
  assert.equal((expandedWidth - collapsedWidth) / 2, 74.5, '收起补偿必须是半宽差 74.5px');
  assert.match(
    appNavigation,
    /export const SIDEBAR_COLLAPSE_SHIFT = \(SIDEBAR_WIDTH_EXPANDED - SIDEBAR_WIDTH_COLLAPSED\) \/ 2;/
  );
  assert.match(sidebarNav, /SIDEBAR_WIDTH_COLLAPSED/);
  assert.match(sidebarNav, /SIDEBAR_WIDTH_EXPANDED/);
  assert.doesNotMatch(sidebarNav, /\bw-\[(?:71|220)px\]/);
  assert.match(
    app,
    /'--ok-sidebar-collapse-shift':\s*sidebarCollapsed\s*\?\s*`\$\{SIDEBAR_COLLAPSE_SHIFT\}px`\s*:\s*'0px'/
  );
});

test('设置布局在宽窗口补偿光学中心，导航卡片按内容高度垂直居中', () => {
  assert.match(settingsView, /class="settings-shell[^"]*"/);
  assert.match(settingsView, /class="settings-layout[^"]*"/);
  assert.doesNotMatch(settingsView, /\[container-type:inline-size\]|@container/);
  assert.match(
    settingsView,
    /\.settings-shell\s*\{[\s\S]*?padding-left:\s*0;[\s\S]*?transition:\s*padding-left var\(--ok-motion-base\) var\(--ok-ease\);/
  );
  assert.match(
    settingsView,
    /@media \(min-width: 1490px\)\s*\{\s*\.settings-shell\s*\{\s*padding-left:\s*calc\(var\(--ok-sidebar-collapse-shift,\s*0px\) \* 2\);\s*\}\s*\}/
  );
  const navOpeningTag = openingTagOf(sectionNav, 'nav');
  assert.match(navOpeningTag, /\bh-fit\b/);
  assert.match(navOpeningTag, /\bself-center\b/);
});

test('侧栏开合光学补偿完全由 CSS 驱动，不保留 JS 计时器', () => {
  assert.doesNotMatch(app, /sidebarMotion|sidebarMotionTimer|SIDEBAR_MOTION_MS|ok-sidebar-motion/);
  assert.doesNotMatch(settingsView, /sidebarMotion|ok-sidebar-motion/);
  assert.match(
    app,
    /const toggleSidebar = \(\) => \{\s*nav\.sidebarCollapsed\.value = !nav\.sidebarCollapsed\.value;\s*\};/
  );
});

test('libraryDirty 从绑定表经 View 同时到达导航与媒体库分区', () => {
  assert.equal((settingsView.match(/:library-dirty="libraryDirty"/g) ?? []).length, 2);
  assert.match(settingsView, /libraryDirty: boolean/);
  assert.match(librarySection, /libraryDirty: boolean/);
  assert.match(librarySection, /v-if="libraryDirty"[^>]*role="status"/);
});

test('View 已声明并用绑定表提供所有分区 props，分区模板不再漏转发', () => {
  const viewProps = new Set(propsOf(settingsView));
  const bindingStart = bindings.indexOf("case 'settings':");
  const bindingEnd = bindings.indexOf('default:', bindingStart);
  assert.ok(bindingStart >= 0 && bindingEnd > bindingStart, 'useViewBindings 必须有 settings case');
  const settingsBinding = bindings.slice(bindingStart, bindingEnd);

  for (const prop of viewProps) {
    assert.match(settingsBinding, new RegExp(`^\\s*['"]?${prop}['"]?\\s*(?::|,)`, 'm'), `settings 绑定表缺少 ${prop}`);
  }

  const sections = [
    ['SettingsLibrarySection', librarySection],
    ['SettingsDictionarySection', dictionarySection],
    ['SettingsVoiceSection', voiceSection],
    ['SettingsAnkiSection', ankiSection],
    ['SettingsGeneralSection', generalSection],
    ['SettingsSectionNav', sectionNav]
  ];
  for (const [tag, source] of sections) {
    const openingTag = openingTagOf(settingsView, tag);
    assert.ok(openingTag, `SettingsView 必须渲染 ${tag}`);
    for (const prop of propsOf(source)) {
      const attribute = toKebabCase(prop);
      const binding = openingTag.match(new RegExp(`:${attribute}\\s*=\\s*["']([A-Za-z_$][\\w$]*)["']`));
      assert.ok(binding, `${tag} 漏传 :${attribute}`);
      const expression = binding[1];
      assert.ok(
        viewProps.has(expression) || new RegExp(`\\b(?:const|let)\\s+${expression}\\b`).test(settingsView),
        `${tag} 的 :${attribute} 引用了未声明符号 ${expression}`
      );
    }
  }
});

test('分区内容保持原有设置归属', () => {
  assert.match(dictionarySection, /<DictionaryManager \/>/);
  assert.match(dictionarySection, /<TokenizerDictionaryPanel\b/);
  assert.match(voiceSection, /<TtsSettingsPanel/);
  assert.match(ankiSection, /<AnkiSettingsPanel/);
  assert.match(ankiSection, /id="anki-connect-url"/);
  assert.match(generalSection, /onUpdateThemeMode/);
  assert.match(generalSection, /t\('settings\.general\.searchHistoryLimit'\)/);
  assert.match(generalSection, /t\('settings\.general\.recordNoResultSearch'\)/);
  assert.match(generalSection, /label:\s*t\('settings\.general\.volumeSongLabel'\)/);
  assert.match(generalSection, /label:\s*t\('settings\.general\.volumeVideoLabel'\)/);
  assert.match(generalSection, /label:\s*t\('settings\.general\.volumeTtsLabel'\)/);
  assert.equal(zhCN.settings.general.volumeSongLabel, '歌曲');
  assert.equal(zhCN.settings.general.volumeVideoLabel, '视频');
  assert.equal(zhCN.settings.general.volumeTtsLabel, '朗读');
  assert.equal(en.settings.general.volumeSongLabel, 'Songs');
  assert.equal(en.settings.general.volumeVideoLabel, 'Videos');
  assert.equal(en.settings.general.volumeTtsLabel, 'Read Aloud');

  for (const [name, source] of [
    ['词典', dictionarySection],
    ['语音', voiceSection],
    ['Anki', ankiSection],
    ['通用', generalSection]
  ]) {
    assert.doesNotMatch(source, /<LibrarySaveBar/, `${name}分区不得出现媒体库保存 CTA`);
  }
});

test('Anki 设置只有单一全局目标，不出现语言 Tab / 双 controller', () => {
  const ankiOpeningTag = openingTagOf(settingsView, 'SettingsAnkiSection');
  assert.match(ankiOpeningTag, /:anki-profile-settings="ankiProfileSettings"/);
  assert.doesNotMatch(
    settingsView,
    /ankiProfileSettingsJa|ankiProfileSettingsEn|anki-profile-settings-ja|anki-profile-settings-en/
  );
  assert.doesNotMatch(ankiSection, /<Tabs|TabsList|语言|Japanese|English/);
});

test('Anki 未连接时先显示状态与连接引导，目标 / 字段配置只在连接后出现', () => {
  assert.match(ankiSection, /role="status"/);
  assert.match(ankiSection, /v-if="!isConnected"/);
  assert.match(ankiSection, /<AnkiSettingsPanel v-else/);
  assert.match(ankiSection, /t\('settings\.anki\.emptyDisconnectedTitle'\)/);
  assert.match(ankiSection, /t\('settings\.anki\.technicalDetails'\)/);
  assert.equal(zhCN.settings.anki.emptyDisconnectedTitle, '无法连接 AnkiConnect');
  assert.equal(en.settings.anki.emptyDisconnectedTitle, 'Unable to connect to AnkiConnect');
  assert.match(ankiSection, /https:\/\/docs\.ankiweb\.net\//);
  assert.match(ankiSection, /https:\/\/apps\.ankiweb\.net\//);
  assert.match(ankiSection, /https:\/\/ankiweb\.net\/shared\/info\/2055492159/);
  assert.doesNotMatch(ankiSection, /foosoft\.net\/projects\/anki-connect/);
  assert.match(ankiPanel, /:disabled="anki\.isLoading"/);
  assert.doesNotMatch(ankiPanel, /刷新 Anki 数据/);
});

test('搜索历史上限失焦自动保存，不再显示应用按钮', () => {
  assert.match(generalSection, /@blur="onApplySearchHistoryLimit"/);
  assert.match(generalSection, /t\('settings\.general\.searchHistoryLimitHint'\)/);
  assert.match(zhCN.settings.general.searchHistoryLimitHint, /失焦自动保存/);
  assert.match(en.settings.general.searchHistoryLimitHint, /blur/i);
  assert.doesNotMatch(generalSection, /@click="onApplySearchHistoryLimit"/);
  assert.doesNotMatch(generalSection, />\s*应用\s*</);
});
