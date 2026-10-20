# 技术设计：移除五十音页面功能

## 边界与不变量变化

本次唯一动到**架构不变量**的地方是播放互斥与插曲的**路数**：

| 不变量 | 改前 | 改后 | 记载处 |
| --- | --- | --- | --- |
| 独立音频实例 | 主 `<audio>` + 影子一（搜索/歌词单句）+ 影子二（五十音单句） | 主 `<audio>` + 影子（搜索/歌词单句） | `.trellis/spec/frontend/index.md`、ADR-0026 |
| 插曲 lane | 四路（`audio` / `shadow` / `gojuuon` / `video`） | 三路（`audio` / `shadow` / `video`） | ADR-0034、`usePlaybackInterlude.ts` |
| 音量补偿「歌曲路」实例扇出 | 主 `<audio>` + 两路影子 | 主 `<audio>` + 影子 | ADR-0040、`useAudioPlayer.songVolume` 注释 |

**不变的是语义**：任何一路「开始播放」仍须先静默其它路；影子路仍走「探测段 / 提交段」两段式；插曲仍只恢复被本次暂停的那一路。变化只在**路数**。

## 数据流与契约

- **零后端改动**：不新增 / 不删除 HTTP 端点，不改 IPC 原生面，不改 `apiClient`，不改 schema，不触发重建索引。
- **零持久化改动**：无新增 / 删除 localStorage 键。
- **陈旧导航**：`router.ts` 的 `isKnownViewPath` 以 `SIDEBAR_ITEMS` 为白名单，删项即自动拒绝 `#/gojuuon`；`/:pathMatch(.*)*` 兜底落 `/search`。**不写迁移代码。**

## 删除清单

### 代码（删文件）

| 文件 | 说明 |
| --- | --- |
| `apps/desktop/src/renderer/views/GojuuonView.vue` | 页面本体 |
| `apps/desktop/src/renderer/components/gojuuon/KanaTile.vue` | 假名格 |
| `apps/desktop/src/renderer/components/gojuuon/GojuuonWordPanel.vue` | 词面板（手风琴容器） |
| `apps/desktop/src/renderer/components/gojuuon/GojuuonWordItem.vue` | 词条目（手风琴项） |
| `apps/desktop/src/renderer/data/gojuuon.ts` | 46 音静态表 + 平↔片映射 |
| `apps/desktop/src/shared/types/gojuuon.ts` | 该页专属类型 |
| `apps/desktop/src/renderer/composables/useGojuuon.ts` | 取数 / 分组 / 分页 / 歌词缓存 |
| `apps/desktop/src/renderer/composables/useGojuuonLinePlayback.ts` | 第二个影子实例 + 第四条 lane |
| `apps/desktop/src/renderer/components/ui/accordion/{Accordion,AccordionContent,AccordionItem,AccordionTrigger}.vue` + `index.ts` | 唯一使用点随页消失 |
| `apps/desktop/tests/gojuuon-audio-only.test.mjs` | 只测该页取数面 |

### 代码（改文件）

| 文件 | 改动 |
| --- | --- |
| `renderer/router.ts` | 删 `GojuuonView` import、`SIDEBAR_ITEMS` 的 `gojuuon` 项、`/gojuuon` 路由、`Grid3x3` 图标 import |
| `renderer/types/ui.ts` | `ViewId` 去掉 `'gojuuon'`（注释里的历史说明保留、不新增） |
| `renderer/composables/useAppNavigation.ts` | `PAGE_TITLES` 去掉 `gojuuon` |
| `renderer/composables/useViewBindings.ts` | 删两个 `import type`、`ViewBindingContext` 两字段、解构两行、`case 'gojuuon'` 整块 |
| `renderer/App.vue` | 删两个 import 与两个实例化；删三处 `stopOtherPlayback` 里的 `gojuuonLine.stopGojuuonLine()`；删插曲 lane 的 `gojuuon` 项；删 `useDerivedDataRefresh` 的 `loadGojuuonEntries`、`useViewEntryEffects` 的两个 gojuuon 选项、`useViewBindings` 的两行 context；删 `<style>` 里两处 accordion 覆写（含 reduced-motion 分支）；更新头部注释与相邻注释 |
| `renderer/composables/useDerivedDataRefresh.ts` | 删 `loadGojuuonEntries` 选项与 `reloadVisibleDerivedData` 的 gojuuon 分支；改模块注释 |
| `renderer/composables/useViewEntryEffects.ts` | 删 `loadGojuuonEntries` / `stopGojuuonLine` 选项；**合并**第一、第三个 watch（见下） |
| `renderer/composables/usePlaybackInterlude.ts` | 注释四路 → 三路；`InterludeLane.id` 例举去掉 `gojuuon` |
| `renderer/composables/useShadowReading.ts` | 注释「本模块被实例化两次」→ 单实例；`stopOtherPlayback` 注释改为「静默视频播放器」 |
| `renderer/composables/useAudioPlayer.ts` | `stopOtherPlayback` 注释去掉「五十音单句」 |
| `renderer/composables/useVideoPlayer.ts` | 「让另外三路静默（主 `<audio>`、影子一、影子二）」→ 两路 |
| `renderer/composables/useVolumeTrim.ts` | 注释「两路影子（…、五十音单句）」→ 影子 |
| `renderer/utils/audioUrl.ts` | 注释「全局播放 / 单句试听 / 五十音试听」→ 去五十音 |
| `renderer/utils/apiClient.ts` | `songLines` 的注释去掉对已删类型 `GojuuonSongLine` 的指名（历史说明改为不点名的表述） |
| `shared/types/library.ts` | 曲库版本注释里「五十音单词全集」→ 只留词频统计与分词行 |
| `main/handlers/mediaHandlers.ts` | 注释「全局播放 / 单句试听 / 五十音共用」→ 去五十音 |

### 测试与门禁

| 文件 | 改动 |
| --- | --- |
| `tests/check-app-shell.mjs` | `CORE_VIEWS` 8 → 7；「八个顶层视图」/「八页导航」文案改 7 |
| `tests/check-prototype-pages-removed.mjs` | `EXPECTED_VIEWS` / `EXPECTED_LABELS` 8 → 7；`DEAD_SYMBOLS` 增五十音符号（`sym()` 片段化）；更新三处基线 blob 哈希并重做对拍 |
| `tests/check-playback-interlude.mjs` | 夹具 4 → 3 lane；文件头「四路」表述与断言里的 lane 清单同步 |
| `tests/check-packaged-desktop.mjs` | 期望版本 `0.51.1` → `0.52.0` |
| `apps/desktop/tests/corpus-revision.test.mts` | 场景 7 由 `useGojuuon` 改写为 `useTokenization`（见下） |

### 实机探针

| 文件 | 改动 |
| --- | --- |
| `scripts/probe-35-window-resize.mjs` | 删整块 AC6（`#/gojuuon` 全页过渡扫描）及其辅助函数与文档说明 |
| `scripts/probe-36-min-window-size.mjs` | `ROUTES` 去掉 `/gojuuon`；顶部注释里「唯一紧的点是五十音左栏」改为不再点名 |
| `scripts/probe-34-landing-page.mjs` | `EXPECTED_SIDEBAR` 更新为 7 项真值（含「在线歌单」）；`STALE_HASHES` / `STALE_NAV_STORES` 增 `#/gojuuon` 与 `{currentView:'gojuuon'}`；**并移除两个早已失效的「陈旧」夹具** `#/playlists` / `{currentView:'playlists'}`（歌单页 0.41.0 起已合法，该两条断言恒红）；AC9 的固定 `await delay(3500)` 改为**有界轮询**（≤20s，每 250ms 采样一次，命中即返回）——真实库「愛」有 1427 条命中行，固定等待在负载下会假失败 |

## 关键技术取舍

### 1. `useShadowReading` 保留 `stopOtherPlayback` 选项（不删）

删掉第二个实例后，剩下的那个实例仍然需要静默**视频播放器**（`App.vue` 的 `stopOtherPlayback` 里 `video.pauseVideo()`）。所以选项与其语义注释保留，只是「另一个影子」的措辞改成「视频播放器」。删掉选项会破坏「影子起播必须静默其它路」这条不变量。

### 2. `useViewEntryEffects` 合并两个 watch

改前有三个 watch：① 进入 `gojuuon` → 取词；进入 `tokenize` → 刷词典选项；**其余页面** → `stopGojuuonLine()`。③ 进入 `folders` → 复位展开态。注释明确写着「**刻意独立成一个 watch**：并进上面第一个 watch 会让进入 folders 时跳过 `stopGojuuonLine()`（那是一条既有行为，不是顺手能改的）」。

删掉 `stopGojuuonLine` 后这条「行为差异」本身消失（第一个 watch 不再对 `folders` 做任何事），两个 watch 的合并**不再改变任何行为**。故本次合并为一个 watch（`tokenize` → 刷选项；`folders` → 复位展开），并把原注释改写为记录这一收敛——留着一个「为什么刻意拆开」的解释而理由已不存在，正是本仓最忌讳的文档说谎。

### 3. `corpus-revision.test.mts` 场景 7 改写为 `useTokenization`

原场景 7 断言「五十音单词全集（同一类派生缓存）同样按版本作废」。删页后不能整块删掉——它守的是 ADR-0018 的核心断言「**每个**派生消费者各自订阅 `onCorpusChanged` 并就地作废」，只留 `useWordStats` 一个消费者会让这条覆盖面缩水。

改写的等价物是 `useTokenization`：它的 `tokensCache`（键 `songId:time`）在版本前进时清空，且它正是 ADR-0018 里「串味」风险的那一处。断言序列：

1. `fetchLineTokens(songId, time)` → `/api/line-tokens` 请求计数 1；
2. 同参数再调 → 仍 1（命中缓存）；
3. `applyLibraryUpdatedPayload(revision+1)` → 再调 → 2（缓存已作废）。

需要给假后端补一个 `/api/line-tokens` 分支（返回最小 `LineTokensResponse`）。`useTokenization` 的构造只要求传入几个 ref，且 `getCurrentScope()` 为 null 时 `onScopeDispose` 守卫已覆盖（与 `useGojuuon` 在同一测试里的用法同形），不需要拉组件。

### 4. `check-prototype-pages-removed.mjs` 的 `sym()` 纪律与对拍基线

该文件头部有两条硬约定，改它必须遵守：

- **自指陷阱**：文件自己住在 `tests/**` 里，而验收要求全仓检索死符号零命中，故**所有符号用 `sym(...)` 片段拼出**，文件里不得出现连续的符号串（`findHits` 虽跳过 `SELF`，但人工 `rg` 验收不跳）。
- **自证对拍**：文件记录了三个基线 blob 哈希（`router.ts` / `types/ui.ts` / `App.vue`），并写着「改了这三个文件中的任何一个，都要重做对拍并更新这里的基线」。本次三个全改 ⇒ 必须重做对拍。

**对拍动作（必须做，且结论要写回文件头）**：

1. 组 A/C/B（7 项契约）：临时在 `router.ts` 的 `SIDEBAR_ITEMS` 加回一项 `{ id: 'gojuuon', label: '五十音', icon: Grid3x3 }` → 组 A 红（项数、id 序列、label 序列）、组 B 红（多一个 route name）、组 C 红（`ViewId` 未同步）；撤回后变绿。
2. 组 D（死符号）：临时在 `App.vue` 顶部加一行注释 `// import GojuuonView from './views/GojuuonView.vue'` → 组 D 红；撤回后变绿。
3. 撤回后用 `git hash-object` 核对字节一致，并更新文件头的三个基线前缀。

### 5. 不写 ADR-0021 修订注记

ADR-0021 的路由表仍列着 `home` / `import` / `playlists/:playlistId` / `gojuuon`，而前三者早已在 0.34.0 / 0.40.0 / 0.46 被删且**历次都没补注记**。本次沿用先例：只给真正描述**不变量**的三份 ADR（0026 互斥路数 / 0034 插曲 lane / 0040 音量扇出）补注记，不单独给一张已经陈旧的表补一条。

### 6. 删文件不单独 commit

仓库纪律要求「文件夹 / 文件**重命名**必须单独提交一个 Commit（用 `git mv`）」。本次是**删除**（非重命名），故可与内容修改同批；但 `change-log/0.52.0.md` 必须逐项列出被删文件，保障可追溯。

## 兼容性与回滚

- **无数据迁移**：不动数据库、不动 settings.json、不动 localStorage schema。旧用户机器上的 `{hash:'/gojuuon'}` 残留由白名单自愈。
- **回滚形态**：纯代码 + 文档改动，`git revert` 单批即可；无 schema 变更、无索引重建 ⇒ 回滚零成本。
- **唯一「用户可见损失」**：按读音浏览词表的能力消失。已由 R3 记录为「将来若要恢复，落点在歌词统计的浏览模式」，并在 ADR-0048 留痕。
