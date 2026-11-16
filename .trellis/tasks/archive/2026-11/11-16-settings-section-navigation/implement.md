# 设置页分区导航重构 — 实施计划

## 1. 组件拆分

- [ ] 新增 `components/settings/settingsSections.ts`，固化五项 ID / 名称 / 图标 / 顺序。
- [ ] 新增 `components/settings/SettingsSectionNav.vue`，实现右侧导航、活动态、未保存点、折叠态与无障碍名称。
- [ ] 新增 `components/settings/SettingsSectionFrame.vue`，实现分区标题、正文滚动与 footer slot；`SettingsView` 集中调用 `useSettingsSectionScroll` 保存/恢复各分区位置。
- [ ] 从 `SettingsPanel.vue` 提取：
  - [ ] `SettingsLibrarySection.vue`
  - [ ] `SettingsDictionarySection.vue`
  - [ ] `SettingsVoiceSection.vue`
  - [ ] `SettingsAnkiSection.vue`
  - [ ] `SettingsGeneralSection.vue`
- [ ] 确认五分区内容与当前设置能力逐项等价；不改变现有动作、文案语义与保存模型。

## 2. 设置页外壳

- [ ] 重写 `SettingsView.vue` 为固定高度双列布局：内容列 + 右侧导航。
- [ ] 活动分区为本地 `ref('library')`；使用 `KeepAlive` + 条件链实现懒挂载与状态保留。
- [ ] 为每个分区投影最小必要 props；不把全部设置塞进一个无类型对象。
- [ ] 媒体库 footer 固定放置 `LibrarySaveBar`；其余分区不渲染该 CTA。
- [ ] 删除 `SettingsPanel.vue` 与所有引用。

## 3. 未保存状态

- [ ] 在 `useSettings.ts` 增加非持久化 `libraryDraftDirty`。
- [ ] 所有目录增删、WebDAV 更新/移除、仅密码修改均置 dirty。
- [ ] `loadBackendSettings()` 成功与 `applyLibraryPath()` 成功后清 dirty。
- [ ] 在 `useViewBindings.ts` 的 settings case 投影 `libraryDirty`。
- [ ] 在 `SettingsView.vue` props 与模板中完整透传，传给导航与媒体库分区。

## 4. 样式与响应式

- [ ] 外层最大宽度约 1120px，右栏 184px、间距 24px。
- [ ] 在 `useAppNavigation.ts` 收口侧栏 220 / 71px 常量，`App.vue` 输出收起补偿 CSS 变量。
- [ ] `SettingsView` 布局使用 clamp 后的横向补偿，保证宽窗口下内容中心不随侧栏开合变化。
- [ ] `SettingsSectionNav` 改为 `h-fit self-center`，卡片高度贴合五项并垂直居中。
- [ ] 设置视图声明 `container-type: inline-size`；`@container (max-width: 900px)` 折叠为 48px 图标栏。
- [ ] 折叠态隐藏文字、保持 36–40px 点击区域、显示 `title` 与 `aria-label`。
- [ ] 确认亮/暗主题与 hover / active / focus-visible 状态。
- [ ] 确认只有一个纵向滚动容器，导航和媒体库 footer 不随正文滚动。

## 5. 回归测试与文档

- [ ] 更新 `apps/desktop/tests/settings-library-sections.test.mjs` 指向新的媒体库分区文件。
- [ ] 新增结构测试：五项顺序、`KeepAlive` 使用、旧 `SettingsPanel.vue` 不再存在、五分区文件存在。
- [ ] 更新 `CONTEXT.md`、`DESIGN.md`。
- [ ] 新增 `change-log/<version>.md`，同步 root 与 `apps/desktop/package.json` 版本。

## 6. 验证命令

```bash
pnpm --filter @okashi/desktop build
pnpm check:renderer
pnpm check:architecture
pnpm check:app-shell
```

如改动涉及主题 token（本次预期不涉及）再跑：

```bash
pnpm check:theme-tokens
```

## 7. 实机回归

使用 `pnpm dev:desktop` + CDP `127.0.0.1:9222`：

- [ ] 进入设置页，默认媒体库；五个导航项顺序与文案正确。
- [ ] 逐项点击五个分区，对应内容出现、无控制台 error。
- [ ] 词典 / TTS / Anki 首次进入才取数；切出再回不丢状态。
- [ ] 媒体库有唯一“保存并重建”；CJK 与长路径无横向溢出。
- [ ] 媒体库正文滚到中部，切到 Anki 再回，`scrollTop` 误差 ≤ 1px。
- [ ] 切到搜索页再回设置，活动分区与滚动位置保持。
- [ ] 删除一个临时目录或 WebDAV 草案触发未保存点；切分区不弹窗；成功保存后点消失；测试后恢复原配置。
- [ ] 窗口缩到 900×700：导航为约 48px 图标栏，标签隐藏，按钮有 tooltip；内容无横向溢出。
- [ ] 1536px 宽窗口中，全局侧栏展开/收起两种状态下内容中心差值 ≤ 1px；导航卡片高度固定为五项内容高度。
- [ ] 切换亮/暗主题、主题按钮与通用分区设置仍正常。
- [ ] 全局冒烟：启动、搜索、点击命中播放、歌词联动不回归。

## 8. 回滚点

- 分区组件提取完成后先构建；若布局或 props 透传失败，保持旧 `SettingsPanel` 直到新视图通过实机。
- `libraryDraftDirty` 若造成误报且无法在一次修复内收敛，可先移除导航圆点但保留五分区主重构；未保存语义回退为现有显式保存条。

## 9. 完成门禁

- [ ] 所有静态命令通过并保留退出码/关键输出。
- [ ] 实机证据包含五分区、滚动恢复、窄容器、未保存点、控制台与截图。
- [ ] 文档和三处契约（PRD / design / implement）一致，无“TBD”。
