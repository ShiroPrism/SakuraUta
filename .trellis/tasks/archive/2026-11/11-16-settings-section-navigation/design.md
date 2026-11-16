# 设置页分区导航重构 — 技术设计

## 1. 现状与约束

- `apps/desktop/src/renderer/views/SettingsView.vue` 是 `/settings` 顶层视图，已被 `App.vue` 的 `KeepAlive` 缓存。
- 当前 `apps/desktop/src/renderer/components/SettingsPanel.vue` 把九张设置卡纵向串联，`SettingsView` 只有一个页面级滚动容器。
- 词典、TTS、Anki 子面板各自在挂载或 activated 时取数；直接 `v-if` 销毁会丢失局部状态并触发重复请求。
- 设置目录、WebDAV 与自定义映射已有明确的草稿/提交语义；“保存并重建”不能因切页自动触发。
- `docs/glossary.md` 与 `CONTEXT.md` 已把设置页内子区块归为“非路由界面”，本次不改变该边界。

## 2. 分区模型

新增唯一分区配置 `apps/desktop/src/renderer/components/settings/settingsSections.ts`：

```ts
type SettingsSectionId = 'library' | 'dictionary' | 'voice' | 'anki' | 'general';

const SETTINGS_SECTIONS = [
  { id: 'library', label: '媒体库', icon: LibraryBig },
  { id: 'dictionary', label: '词典', icon: BookOpenText },
  { id: 'voice', label: '语音', icon: AudioLines },
  { id: 'anki', label: 'Anki', icon: Layers },
  { id: 'general', label: '通用', icon: Settings2 }
] as const;
```

- 分区顺序、ID、名称与图标只在此处维护。
- `SettingsView`、`SettingsSectionNav` 与结构测试共用这份配置，不复制第二份列表。
- `activeSection` 是 `SettingsView` 的本地 `ref<SettingsSectionId>('library')`；不写入路由或 localStorage。

## 3. 组件边界

### `views/SettingsView.vue`

只负责：

- 持有活动分区状态。
- 组装右侧导航与当前分区组件。
- 把既有 props/回调按分区投影给子组件。
- 提供固定高度布局与内容/导航两列。

### `components/settings/SettingsSectionNav.vue`

- 使用 `<nav aria-label="设置分区">` 和普通按钮，不把设置分区伪装成路由页签。
- 根据 `SETTINGS_SECTIONS` 渲染五项；活动项使用 `aria-current="true"`。
- 视觉沿用 `SidebarNav` 的激活形制：品牌弱底、品牌文字、`--ok-brand-muted` 边。
- 接收 `libraryDirty`；媒体库项显示 6px 品牌圆点，并让按钮可访问名称包含“有未保存修改”。
- 宽容器显示图标 + 文字；容器宽度不足时由 CSS container query 折叠为 48px 图标栏，保留 `title`、`aria-label` 与焦点态。

### `components/settings/SettingsSectionFrame.vue`

- 为五个分区提供一致的分区标题、说明、可滚动正文和可选固定 footer。
- 分区滚动位置由 `SettingsView` 的 `useSettingsSectionScroll` 集中保存/恢复；`SettingsSectionFrame` 只提供带
  `data-settings-section-scroll` 的唯一正文滚动元素。切换前保存旧分区，切换后恢复新分区；顶层视图失活/返回
  也在 `SettingsView`（KeepAlive 直接缓存层）保存/恢复。不要把这对钩子挂到滚动容器子组件上。
  顶层路由离开用 `onBeforeRouteLeave` 在 DOM 隐藏前保存；`onDeactivated` 只做兜底，不能用它覆盖已有位置。
- 分区标题使用 `h2`（约 18px semibold），说明 13px muted；卡片内标题继续使用 `h3`。
- footer 不进入滚动区，保证媒体库“保存并重建”始终可见。

### 五个分区组件

- `SettingsLibrarySection.vue`：音乐文件夹、本地视频文件夹、WebDAV、`LibrarySaveBar`。
- `SettingsDictionarySection.vue`：释义词典卡、分词词典卡。
- `SettingsVoiceSection.vue`：语音合成卡与 `TtsSettingsPanel`。
- `SettingsAnkiSection.vue`：AnkiConnect 输入与现有 `AnkiSettingsPanel`。
- `SettingsGeneralSection.vue`：主题、搜索历史、记录无结果搜索、完整音量补偿。

旧 `components/SettingsPanel.vue` 在内容迁移完成后删除，避免第二份设置布局真相。

## 4. 布局与响应式

```text
SettingsView (h-full, overflow-hidden)
└─ inner (max-w 1120, flex, gap 24, px/py 16)
   ├─ content column (min-w-0, flex-1, min-h-0)
   │  └─ KeepAlive → active SettingsSectionFrame
   │     ├─ fixed section header
   │     ├─ single scroll container
   │     └─ optional fixed footer (media save bar)
   └─ SettingsSectionNav (shrink-0, width 184, h-fit, self-center)
```

- 内容列最大区域随外层 `1120px` 限宽；默认窗口下媒体卡仍保留足够宽度。
- 全局侧栏 220px / 71px 的宽度常量收口在 `useAppNavigation.ts`；`App.vue` 把
  `74.5px` 的收起补偿写入根节点 CSS 变量 `--ok-sidebar-collapse-shift`。
- 设置布局以 `translateX(clamp(0px, var(--ok-sidebar-collapse-shift), max(0px, (100cqw - 1120px) / 2)))`
  做光学补偿：空间足够时收起侧栏不改变内容中心；空间不足时最多位移到布局边缘，不产生横向溢出。
- 右侧导航使用 `h-fit self-center`，只占自身五项高度并在设置可用高度内垂直居中；不再被 flex 拉伸成整列。
- 设置视图自身 `container-type: inline-size`。`@container (max-width: 900px)` 时导航宽 48px，按钮居中、标签折叠、间距归零。
- 页面外层不滚动；只有当前分区正文滚动。媒体库 footer 固定于分区底部。
- 分区切换不改变导航位置，导航始终在右侧。

## 5. 懒挂载、缓存与滚动

- 使用 `KeepAlive` 包住 `v-if / v-else-if` 分区组件链；只有首次选中的分区被挂载。
- 分区切换触发旧组件 deactivate、新组件 activate；组件实例、表单、请求结果与滚动位置保留。
- 切到其他顶层视图时，顶层 `KeepAlive` 会使整个设置视图 deactivate；返回时仍是上次活动分区。
- 每个分区正文由 `SettingsSectionFrame` 独立保存 scrollTop；首次进入为顶部，返回时恢复。
- 词典 `onMounted`、Anki `onMounted`、TTS `onActivated` 的既有取数语义保留；懒挂载只会把首次请求延后到首次选中该分区。

## 6. 媒体库未保存状态

- 在 `useSettings.ts` 增加非持久化 `libraryDraftDirty = ref(false)`。
- 以下动作置 true：添加/移除音频目录、歌词目录、视频目录；新增/修改 WebDAV 来源（含只改密码）；移除 WebDAV 来源。
- `loadBackendSettings()` 成功读取后端配置后置 false；`applyLibraryPath()` 保存成功后置 false；保存失败保持 true。
- 通过 `useViewBindings.ts` 投影到 `SettingsView`，再传给 `SettingsSectionNav` 与媒体库分区。
- 这是“有未保存操作”的 UI 标记，不参与后端请求判断；即使净变化为零，也允许在保存成功后清除。
- 不新增确认弹窗、beforeunload 拦截或自动保存。

## 7. 样式与可访问性

- 只使用 `--ok-*` tokens 与现有 Tailwind 体系；不新增全局样式或第二套组件库。
- 图标只用 `@lucide/vue`；使用 canonical 名称。
- 导航按钮为原生 `<button type="button">`，有 hover、active、focus-visible 与 active 状态。
- 折叠态标签不可见但按钮仍有 `aria-label` 与 `title`；未保存圆点 `aria-hidden`，状态进入按钮名称。
- 分区标题与导航项均自带文字颜色类，不依赖继承。

## 8. 替代方案与取舍

| 备选 | 否决理由 |
| --- | --- |
| 五个嵌套路由 / `?section=` | 设置分区仍是非路由界面；增加历史记录、启动恢复与深链语义超出本次范围。 |
| 所有分区一次性 `v-show` | 会立刻挂载并请求所有子面板，违背按需加载；隐藏面也增加维护面。 |
| 直接 `v-if` 无 KeepAlive | 切分区丢滚动、草稿与运行时状态，并重复请求。 |
| 把音量补偿按来源拆开 | 三路配平是一个整体，拆开破坏 ADR-0040 的心智模型。 |
| 切分区弹窗确认或自动保存 | 阻塞浏览；自动保存会隐式触发重建，代价过高。 |
| 用 `ui/tabs` 伪装设置页签 | 本交互是分区导航，不是同一面板内的 tab 内容；普通按钮 + `nav` 语义更准确，且更容易与 KeepAlive 组合。 |

## 9. 风险与缓解

- **嵌套 KeepAlive 的滚动恢复**：实现后用 DOM `scrollTop` 实测“分区切换”和“顶层切页”两条路径；必要时把 `useScrollRestore` 的适用范围注释从“路由顶层视图”更新为“KeepAlive 子树”。
- **多文件 props 透传**：新增 `libraryDirty` 时一次改齐 `useSettings`、绑定表、`SettingsView` props、模板与导航；实机逐分区检查，不能只依赖 build。
- **布局回归**：在默认 1200 窗口与最小 900×700 窗口分别测导航宽度、内容无横向溢出、单滚动条。
- **TTS 重新激活刷新**：TTS 在每次回到语音分区可能重新拉取引擎状态；这是现有 `onActivated` 语义，保留，不另造缓存。
- **未保存标记粒度较粗**：净零编辑仍可能显示未保存，直到保存或重载；这是刻意选择，避免为目录/密码深比较造第二份真相。

## 10. 文档更新

- `CONTEXT.md` §界面导航：新增“设置分区（Settings Section）”，明确它不是顶层视图、不参与路由，五个分区为媒体库 / 词典 / 语音 / Anki / 通用。
- `DESIGN.md` §Settings Page：替换单列拓扑为右侧导航 + 单分区滚动；补充窄容器、分区标题、未保存标记、媒体库固定 CTA。
- `change-log/<version>.md`：记录分区导航、状态保留、未保存标记、布局与验证。
- root 与 `apps/desktop/package.json` 按行为变化升修订后的次版本。
