# 执行计划：移除五十音页面功能

证据与逐处锚点见 `research/survey-remove-gojuuon.md`。

## 批次 0：前置确认

- [ ] `git status --porcelain` 干净（本任务在干净树上开工）。
- [ ] 确认当前侧栏真值：`router.ts` 的 `SIDEBAR_ITEMS` 为 8 项（含「在线歌单」）—— `probe-34` 的 `EXPECTED_SIDEBAR` 是 7 项陈旧值，本次一并纠正（见批次 4）。

## 批次 1：删除页面本体与播放链路（先删，再让编译错误指出所有引用点）

- [ ] 删除 10 个文件（页面 / 组件 / 数据 / 类型 / composable / accordion 四件套 + barrel / 专属测试），清单见 `design.md` §删除清单。
- [ ] `pnpm --filter @okashi/desktop typecheck` —— 收集所有断裂引用（预期：`router.ts`、`useViewBindings.ts`、`App.vue`、`useViewEntryEffects.ts`、`useDerivedDataRefresh.ts`、`types/ui.ts`、`useAppNavigation.ts`）。

## 批次 2：收敛引用（代码）

- [ ] `renderer/router.ts`：删 import、`SIDEBAR_ITEMS` 项、`/gojuuon` 路由、`Grid3x3`。
- [ ] `renderer/types/ui.ts`：`ViewId` 去 `'gojuuon'`。
- [ ] `renderer/composables/useAppNavigation.ts`：`PAGE_TITLES` 去项。
- [ ] `renderer/composables/useViewBindings.ts`：删两个 `import type`、两个 context 字段、两行解构、`case 'gojuuon'`。
- [ ] `renderer/composables/useViewEntryEffects.ts`：删两个选项；按 `design.md` §2 **合并**第一、第三个 watch，并改写注释。
- [ ] `renderer/composables/useDerivedDataRefresh.ts`：删 `loadGojuuonEntries` 选项与 gojuuon 分支；改模块注释。
- [ ] `renderer/App.vue`：删两个 import / 两个实例化 / 三处 `gojuuonLine.stopGojuuonLine()` / 插曲 lane 项 / `useDerivedDataRefresh` 与 `useViewEntryEffects` 的 gojuuon 选项 / `useViewBindings` 的两行 context；删两处 accordion `<style>` 覆写（含 reduced-motion 分支）；更新头部注释与相邻注释。
- [ ] 注释级收敛（无行为变化）：`usePlaybackInterlude.ts`、`useShadowReading.ts`、`useAudioPlayer.ts`、`useVideoPlayer.ts`、`useVolumeTrim.ts`、`utils/audioUrl.ts`、`utils/apiClient.ts`、`shared/types/library.ts`、`main/handlers/mediaHandlers.ts`。
- [ ] `pnpm --filter @okashi/desktop typecheck` 绿。

## 批次 3：门禁脚本与测试

- [ ] `tests/check-app-shell.mjs`：`CORE_VIEWS` 8 → 7；文案「八个」→「七个」/「七页」。
- [ ] `tests/check-playback-interlude.mjs`：夹具 `makeLanes()` 4 → 3（去 `gojuuon`），同步文件头与断言里的 lane 清单文案。
- [ ] `tests/check-prototype-pages-removed.mjs`：
  - `EXPECTED_VIEWS` / `EXPECTED_LABELS` 8 → 7；
  - `DEAD_SYMBOLS` 增 `sym('Gojuuon','View')`、`sym('Gojuuon','Word')`、`sym('use','Gojuuon')`、`sym('use','Gojuuon','LinePlayback')`、`sym('GOJUUON','_GRID')`、`sym('gojuuon')`（含引号变体）、`sym('Grid','3x3')`；保持 `sym()` 片段化，文件里不得出现连续符号串；
  - 更新文件头三个基线 blob 前缀，并按 `design.md` §4 重做**对拍**（两个变异各自红、撤回后绿、`git hash-object` 核对字节一致），把结论写回文件头；
  - 顶部「八个视图」文案改 7。
- [ ] `apps/desktop/tests/corpus-revision.test.mts`：按 `design.md` §3 把场景 7 改写为 `useTokenization`，并给假后端补 `/api/line-tokens` 分支。
- [ ] `tests/check-packaged-desktop.mjs`：期望版本 → `0.52.0`。
- [ ] 运行：`pnpm check:app-shell`、`pnpm check:prototype-pages`、`pnpm check:playback-interlude`、`pnpm check:corpus-revision`、`pnpm check:renderer` 全绿。

## 批次 4：实机探针

- [ ] `scripts/probe-35-window-resize.mjs`：删 AC6 整块（含其辅助函数与文件头说明）。
- [ ] `scripts/probe-36-min-window-size.mjs`：`ROUTES` 去 `/gojuuon`；顶部注释不再点名五十音左栏。
- [ ] `scripts/probe-34-landing-page.mjs`：`EXPECTED_SIDEBAR` → `['搜词','歌曲','文件夹','在线歌单','歌词统计','分词','设置']`；`STALE_HASHES` 增 `'#/gojuuon'`；`STALE_NAV_STORES` 增 `{currentView:'gojuuon'}`；相关注释文案同步。
- [ ] 静态可跑部分先跑：`node --check` 三个脚本（语法级）；实机部分留给 AC11（需 dev 实例）。

## 批次 5：文档与决策留痕

- [ ] `CONTEXT.md`：删「五十音与假名」整节（五十音图 / 假名显示模式 / 对照）与「开头匹配 / 包含匹配」；改写五处引用（产品描述、派生数据示例、单词、读音、插曲作用范围）。
- [ ] `docs/glossary.md`：「派生缓存失效」条目去掉 `useGojuuon`。
- [ ] `DESIGN.md`：删 §6 例外 5 整段（含三条边界）。
- [ ] `apps/desktop/AGENTS.md`：删「五十音取数面」整条；改写「曲库路径/重建」条、「音频单句试听」条、「音量补偿」条（②）中的五十音表述。
- [ ] `.trellis/spec/frontend/index.md`：Key Invariants 的「三路音频」→ 两路；Context Boundaries 相关表述。
- [ ] `.trellis/spec/frontend/hook-guidelines.md`：音量补偿 Convention 里的「两路影子与五十音」→ 影子。
- [ ] `.trellis/spec/frontend/directory-structure.md`：目录清单去掉 `GojuuonView.vue` 与 `useGojuuonLinePlayback.ts`。
- [ ] 新建 `docs/adr/0048-remove-gojuuon-page.md`：记录移除理由、lane 四 → 三、被删能力、将来恢复的落点。
- [ ] ADR-0026 / 0034 / 0040 各追加**修订注记**（正文一字不改）。
- [ ] 冻结历史**不动**：`change-log/*`、`.trellis/tasks/archive/**`、`docs/architecture-audit-2026-09-29.md`。

## 批次 6：版本与 change-log

- [ ] root `package.json` 与 `apps/desktop/package.json` 版本 → `0.52.0`。
- [ ] 全仓确认无其他版本字面量残留（`rg -n "0\.51\.1"`）。
- [ ] 新增 `change-log/0.52.0.md`：删除项（逐文件）、不变量变化（四路 → 三路）、测试与门禁改写、验证结果表。

## 批次 7：全量验证（收网）

```bash
pnpm check:architecture
pnpm typecheck
pnpm check:renderer
pnpm check:app-shell
pnpm check:prototype-pages
pnpm check:playback-interlude
pnpm check:corpus-revision
pnpm --filter @okashi/desktop build
```

- [ ] 全绿。
- [ ] 实机（AC11，需 dev 实例）：启动 / 搜索 / 点命中播放 / 歌词联动；侧栏 7 项无「五十音」；`pnpm check:app-shell -- --cdp` 七页导航控制台零 error；`pnpm probe:landing` 断言陈旧 `#/gojuuon` 自愈到 `#/search`。
- [ ] 可选（推荐）：`pnpm package:desktop` + `pnpm check:packaged-desktop`（版本字面量已同步，跑一次确认）。

## 风险点与回滚

| 风险 | 判据 | 回滚 |
| --- | --- | --- |
| 漏改 `.vue` 里的引用（typecheck 不覆盖 `.vue`） | `pnpm --filter @okashi/desktop build` + 实机七页导航 | 单批 `git revert` |
| 绑定表漏删 case 导致 `default: {}` 返回空 props | `pnpm check:app-shell` 的绑定表覆盖断言 + 实机导航 | 同上 |
| 合并 `useViewEntryEffects` 的 watch 引入行为差异 | 实机：进「分词」页词典选项刷新、进「文件夹」页展开态复位 | 单独 revert 该文件 |
| 对拍基线未更新 ⇒ 门禁自证失效 | `check-prototype-pages` 的两个变异对拍各自红 | 重做对拍 |
| 文档残留「四路 / 两路影子」 | `rg -n "四路\|两路影子\|影子二"` 零命中（冻结历史除外） | 同上 |
