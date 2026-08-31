# 执行计划：五十音页面真实数据改造

设计见 `design.md`，验收口径见 `prd.md`。按阶段顺序执行；每阶段结束跑对应的门禁再继续。

## Stage 0 — 前置

- [ ] `git status` 确认工作区干净度（当前有未提交的 CONTEXT.md 与 skills-lock.json，实现前先与任务无关变更隔离：实现提交只包含本任务文件）
- [ ] 读 `.trellis/spec/frontend/` 相关规范（component-guidelines、state-management、type-safety、quality-guidelines）

## Stage 1 — 数据与类型层（无可感知行为变化）

- [ ] 新增 `src/renderer/data/gojuuon.ts`：`GOJUUON_GRID` 迁移、`HIRAGANA_TO_KATAKANA`（46 项）、`KanaDisplayMode`
- [ ] 新增 `src/types/gojuuon.ts`：`GojuuonWordEntry`、`GojuuonWordLyrics`（引用 `src/types/search.ts` 的 `GroupedSearchResult`）
- [ ] `useShadowReading.ts` 增量扩展：`isShadowPaused` + `pauseShadowReading` + `resumeShadowReading`（cleanup/startPlayback 语义不变）
- [ ] 门禁：`pnpm typecheck`

## Stage 2 — composable 重写

- [ ] 重写 `src/renderer/composables/useGojuuon.ts`：
  - wordStats 全量拉取 + 纯平假名读音过滤 + 生命周期缓存 + 请求序号防竞态
  - `selectedKana / displayMode / selectKana / setDisplayMode`
  - `startsGroup / containsGroup / totalCount` computed（罗马音升序）
  - `expandedWord / toggleWord`（单开）+ 展开时惰性加载 `search(word)` 与 `song-lines`（并行，按词缓存）
  - 暴露收起/切换事件钩子供 App.vue 接停止播放
- [ ] 门禁：`pnpm typecheck`

## Stage 3 — 组件层

- [ ] 手风琴基件：`cd apps/desktop && npx shadcn-vue@latest add accordion`；失败则本地极简实现（记录实际选择）
- [ ] 重写 `KanaTile.vue`（mode/selected props）
- [ ] 新增 `GojuuonWordPanel.vue`、`GojuuonWordItem.vue`（歌词行 = 时间戳+文本+播放按钮，样式对齐 `SearchResultsPanel` 歌词行）
- [ ] 重写 `GojuuonView.vue`（左右两栏、Tabs、空态/引导态、滚动容器）
- [ ] 门禁：`pnpm typecheck`

## Stage 4 — App.vue 接线与旧页面移除（不可逆点，先跑通再接线）

- [ ] App.vue：第二个影子实例（自有 `gojuuonAudioUrl` ref + 同一 `pauseMainAudio` 逻辑）+ `playLine/pauseLine/resumeLine` handler（按设计第 3 节状态机路由）
- [ ] App.vue：`watch(currentView)` 离开 `gojuuon` 时 `stopShadowReading`
- [ ] 移除清单（设计第 7 节）：GojuuonWordListView 文件、types、导航分支、mock 数据、MockBadge、pageTitle 特判
- [ ] 门禁：`pnpm typecheck` + `pnpm --filter @okashi/desktop build` + grep 确认 `gojuuon-words|GojuuonWordList|MOCK_GOJUUON_WORDS` 零残留

## Stage 5 — 运行时验证（桌面端实测）

启动方式：`npm run dev:desktop:clean`，CDP 连接 `http://127.0.0.1:9222`（playwright_electron MCP）。

- [ ] 布局实测：左右两栏、三种模式渲染（DOM 截图 + 像素坐标断言，遵循"UI 验证必须实测 DOM 坐标"）
- [ ] 匹配实测：点「あ」核对开头/包含分组与真实词库一致；点一个空音看空态；未选中看引导态
- [ ] 手风琴实测：单开、展开按歌曲分组、重复展开不重复请求（network 面板）
- [ ] 播放实测：单句播放到句尾自停、切句、暂停/继续、收起/切音/离开页面停止、全局播放被暂停且不自动恢复、最近播放无新增
- [ ] 回归实测：搜词页播放+Anki、歌词统计、正在播放页右键单句播放
- [ ] 控制台无新增报错

## Stage 6 — 收尾

- [ ] `code-review-and-quality` / `trellis-check` 质量检查
- [ ] 更新 `change-log/`（新小版本文件，如 `0.10.1.md`：五十音真实数据化、旧子页面移除）
- [ ] 提交（范围仅本任务文件 + CONTEXT.md；提交信息风格对齐 `feat(desktop): …`）

## 回滚点

- Stage 1-3 均为新增/增量改动，直接 `git checkout` 对应文件即可回退
- Stage 4 移除前确保 Stage 3 门禁全绿；移除后如需回退，`git revert` 该次提交
- 不触碰数据库与索引：无需重建、无数据迁移风险

## 验证命令汇总

```bash
pnpm typecheck
pnpm --filter @okashi/desktop build
npm run dev:desktop:clean   # 运行时实测，CDP 127.0.0.1:9222
```
