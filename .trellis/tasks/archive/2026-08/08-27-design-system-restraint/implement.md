# 执行计划：设计系统克制化（子任务 A)

前置：确认桌面端开发实例在 9222 调试口运行（用户已启动）。

## 顺序清单

- [ ] 1. 重写根 `DESIGN.md` 骨架：双模式 token 表、8px 网格、圆角、动效三档、Do/Don't、术语表（对比度列先填设计目标值，步骤 7 回填实测）。
- [ ] 2. `App.vue` 全局 style：暗色块 + 亮色覆盖块按 design.md 表重写；删除 `DARK_BACKGROUND`/`LIGHT_BACKGROUND` 光斑与渐变底（保留 `album-cover` 分支与 `--ok-overlay`）。
- [ ] 3. 壳层消费者迁移：`CustomTitleBar.vue`、`NowPlayingOverlay.vue`、`SongListPanel.vue`、`SearchView.vue`、`WordStatsView.vue` 的 `--ok-shell-strong` → 平面 surface + border。
- [ ] 4. 组件去渐变：`SidebarNav.vue` Logo、`AnkiCardModal.vue` 按钮、`TokenizationPanel.vue` 头卡/词条卡。
- [ ] 5. 全局清扫 `--colorCure*` 残留引用，按映射表迁移（`PlaylistListView`、`SearchInputHistoryPanel`、`SettingsPanel` 等）。
- [ ] 6. `pnpm --filter @okashi/desktop build` 通过。
- [ ] 7. 渲染进程实测对比度（browser_evaluate 注入亮度公式），把实测值回填 DESIGN.md；不达标项调色重测。
- [ ] 8. 截图验证：暗/亮模式各一张（激活窗口 + `animations:'disabled'`），确认无渐变/光斑/发光残留，文本可读。
- [ ] 9. 行为抽查：搜索可愛い → 播放 → 歌词联动；右键菜单；设置切换暗/亮模式正常。
- [ ] 10. grep 验收：无 `linear-gradient|radial-gradient` 装饰残留（豁免项见 prd）；无 `colorCure*` 残留。

## 验证命令

```bash
pnpm --filter @okashi/desktop build
grep -rn "colorCurewink\|colorCureidol\|colorCurekyunkyun" apps/desktop/src
grep -rn "linear-gradient\|radial-gradient" apps/desktop/src/renderer
```

## 审阅门

- 步骤 6 后为第一道门：构建绿 + 主要视觉变化可见，再进入对比度实测与清扫。
- 步骤 8 截图需给用户过目（通过会话输出），确认「AI 味」消除。

## 回滚点

- 步骤 2 完成前可随时放弃；步骤 2-5 在同一提交内，整体 revert 即可。

## 完成记录（2026-08-27）

- 10 步清单全部完成；build 绿；双模式截图验证；右键菜单 + 时间偏移累加回归通过（菜单仅在「正在播放」覆盖层内，主屏歌词面板本无右键菜单——子代理中途怀疑的回归系测试目标选错）。
- 实测对比度已回填 DESIGN.md（最弱组合 muted @surface-2 = 4.91:1，全线 ≥4.5:1）。
- **已知过渡态偏差**：prd 验收要求 `colorCure*` 清空，但 `App.vue` 保留了 3 行别名映射（`--colorCurewink → --ok-accent-text` 等）作为给子任务 B 的桥接——PlayerControls.vue 属 B 的文件范围，A 不得触碰。别名与残留渐变（进度条）由子任务 B 重做 PlayerControls 时一并清除。
