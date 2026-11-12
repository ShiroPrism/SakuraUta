# 删除失效的背景设置与设置页冗余注音开关

## Goal

删除设置页「界面外观」分区中的「背景来源」「背景模糊」「歌词注音」三项。前两项连同整个背景图层一起删除（图层被实底侧栏与主区完全遮住，任何取值都无可见效果）；注音只删设置页的重复入口，歌词区右键菜单与持久化保留。

## Requirements

- 设置页「界面外观」只保留「界面主题」；删除「背景来源」「背景模糊」「歌词注音」三行及其 props / 事件 / 视图绑定接线。
- 背景能力整体移除：App.vue 的背景图层（封面图 + blur + 遮罩）、`useAppearance` 的 `backgroundMode` / `backgroundBlur` / 图层样式 / 图层 key、`BackgroundMode` 类型全部删除；应用背景固定为 `--ok-base` 主题底色。
- `useAppearance` 只剩主题职责，不再需要 `playingSongId` 入参。
- 歌词注音保持活的：`useLyricsDisplay.furiganaEnabled`、右键「显示日语注音」切换、`okashi:desktop-settings` 持久化（默认 true）原样保留；仅删除设置页复选框。
- localStorage 中遗留的 `backgroundMode` / `backgroundBlur` 不写迁移或清理代码——`persistUiSettings` 全量重写会在下次落盘时自动丢弃（与音量补偿 V1 键的既有口径一致）。
- 测试夹具（`apps/desktop/tests/anki-settings-note-type.test.mjs`）去掉已删除的选项字段，其余断言不变。
- DESIGN.md 删除「专辑封面模式可以使用真实图片背景」例外；历史 ADR（ADR-0012 等）冻结不改。
- 版本：root 与 `apps/desktop/package.json` 升 0.68.2，新增 `change-log/0.68.2.md` 记录行为变化。

## Acceptance Criteria

- [x] 设置页「界面外观」分区只剩界面主题，无背景/注音控件。
- [x] 全仓 grep `backgroundMode` / `backgroundBlur` / `BackgroundMode` / `backgroundLayer` 在源码、测试、活文档中无残留（历史 ADR / change-log / 归档任务除外）。
- [x] 歌词区右键「显示日语注音」仍可切换，刷新后保持选择。
- [x] `pnpm --filter @okashi/desktop build` 通过。
- [x] `pnpm check:architecture` 通过。
- [x] 相关 node 测试通过（`apps/desktop/tests/anki-settings-note-type.test.mjs`）。
- [x] 启动桌面端：设置页渲染正常、无控制台 error；播放歌曲时背景为主题纯色，与改动前视觉一致。

## Notes

- 影响文件：`SettingsPanel.vue`、`SettingsView.vue`、`useViewBindings.ts`、`useAppearance.ts`、`useUiPreferences.ts`、`App.vue`、测试夹具、`DESIGN.md`、`change-log/0.68.2.md`、两份 `package.json`。
- 不新增 ADR：这是既有功能的删除，不引入新抽象；ADR-0012 的 Album-Cover 例外条款属于历史记录，保持原样。
