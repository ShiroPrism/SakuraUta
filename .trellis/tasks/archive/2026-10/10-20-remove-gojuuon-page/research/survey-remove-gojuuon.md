# 调研：五十音页面在全仓的引用面

调查日期 2026-10-20，基线 `main@aed9b80`。所有锚点均为改动前（移除前）的行号。

## 1. 页面本体与专属资产（删）

| 文件 | 关键锚点 |
| --- | --- |
| `apps/desktop/src/renderer/views/GojuuonView.vue` | 左栏图 + 右栏词面板；`:3` 注释「左栏：五十音图（三种假名显示模式）」 |
| `apps/desktop/src/renderer/components/gojuuon/KanaTile.vue` | `:17` 引 `data/gojuuon.ts` 的 `HIRAGANA_TO_KATAKANA` |
| `apps/desktop/src/renderer/components/gojuuon/GojuuonWordPanel.vue` | `:10` 引导文案；`:25` `<Accordion>`；`:91` 引 accordion |
| `apps/desktop/src/renderer/components/gojuuon/GojuuonWordItem.vue` | `:2-61` `AccordionItem/Trigger/Content`；`:66` 引 accordion |
| `apps/desktop/src/renderer/data/gojuuon.ts` | `:7` `GOJUUON_GRID`（46 音）；`:20` `HIRAGANA_TO_KATAKANA` |
| `apps/desktop/src/shared/types/gojuuon.ts` | `GojuuonWordEntry` / `GojuuonSongLine` / `GojuuonWordLyrics` / `GojuuonLinePlayState` / `GojuuonLinePlayPayload` |
| `apps/desktop/src/renderer/composables/useGojuuon.ts` | `:156` `fetchWordLyrics`（音频条目过滤）；`:16` 纯平假名过滤；分页 `PAGE_SIZE` |
| `apps/desktop/src/renderer/composables/useGojuuonLinePlayback.ts` | `:20` 第二个 `useShadowReading` 实例；`:61-62` `pauseGojuuonLine` / `resumeGojuuonLine` |

## 2. 入口与接线（改）

| 位置 | 锚点 |
| --- | --- |
| `renderer/router.ts` | `:3` `Grid3x3` import；`:9` View import；`:36` 侧栏项；`:54` 路由 |
| `renderer/types/ui.ts` | `:16` `ViewId` 含 `'gojuuon'` |
| `renderer/composables/useAppNavigation.ts` | `:20` `PAGE_TITLES.gojuuon` |
| `renderer/composables/useViewBindings.ts` | `:11-12` 两个 import type；`:56-57` context 字段；`:138-139` 解构；`:417-443` `case 'gojuuon'` |
| `renderer/App.vue` | `:213` 头部注释；`:236-237` import；`:318-321` 实例化；`:400-407` / `:469-479` / `:527-536` 三处 `stopOtherPlayback`；`:482-490` 实例化；`:662-667` 插曲 lane；`:789` / `:795` / `:797` 选项；`:1253-1254` context；`:1458-1483` accordion `<style>` 覆写（含 reduced-motion 分支） |
| `renderer/composables/useDerivedDataRefresh.ts` | `:8` / `:12` 注释；`:23` 选项；`:74-75` gojuuon 分支 |
| `renderer/composables/useViewEntryEffects.ts` | `:6` / `:8` 选项；`:21-37` 第一 watch；`:49-55` 第三 watch 与「勿改」注释 |

## 3. 注释级引用（改措辞，无行为变化）

| 位置 | 锚点 | 内容 |
| --- | --- | --- |
| `composables/usePlaybackInterlude.ts` | `:6` / `:11` / `:26` | 「四路媒体（主 `<audio>` / 影子一 / 影子二 / 视频播放器）」；lane id 例举含该页 |
| `composables/useShadowReading.ts` | `:23-24` | 「本模块被实例化两次（…、五十音单句）」 |
| `composables/useAudioPlayer.ts` | `:31` | 「影子播放的各个实例：搜索/歌词面板的单句播放、五十音单句」 |
| `composables/useVideoPlayer.ts` | `:19` / `:22` | 「让另外三路静默（主 `<audio>`、影子一、影子二）」 |
| `composables/useVolumeTrim.ts` | `:12` | 「两路影子（搜索/歌词单句试听、五十音单句）」 |
| `renderer/utils/audioUrl.ts` | `:9` | 「全局播放 / 单句试听 / 五十音试听」 |
| `renderer/utils/apiClient.ts` | `:164-167` | 解释 `songLines` 返回宽类型的注释点名已删类型 |
| `shared/types/library.ts` | `:6` | 「词频统计、五十音单词全集、按 songId 缓存的分词行」 |
| `main/handlers/mediaHandlers.ts` | `:558` | 「全局播放 / 单句试听 / 五十音共用」 |

## 4. 门禁脚本与测试

| 位置 | 锚点 | 现状 |
| --- | --- | --- |
| `tests/check-app-shell.mjs` | `:32` `CORE_VIEWS` 8 项；`:9` / `:31` / `:82` / `:201` 「八个」文案 | 静态三方同源 + `--cdp` 八页导航 |
| `tests/check-prototype-pages-removed.mjs` | `:91-92` `EXPECTED_VIEWS` / `EXPECTED_LABELS`；`:191` 「这 8 个」；`:45-58` 自证对拍与三个基线 blob；`sym()` 自指陷阱约定 | 组 A/B/C 契约 + 组 D 死符号 + 组 E 禁区 |
| `tests/check-playback-interlude.mjs` | `:62-67` `makeLanes()` 四路含该页；`:84` / `:113` lane 清单 | 插曲 owner 契约 |
| `apps/desktop/tests/corpus-revision.test.mts` | `:78` import 该页 composable；`:162-175` 场景 7 | 派生缓存按版本作废 |
| `apps/desktop/tests/gojuuon-audio-only.test.mjs` | 全文 | 只测该页取数面（删） |
| `tests/check-packaged-desktop.mjs` | `:156` 期望版本字面量 `'0.51.1'` | 版本升级时必改 |

## 5. 实机探针

| 位置 | 锚点 | 现状 |
| --- | --- | --- |
| `scripts/probe-34-landing-page.mjs` | `:39` `EXPECTED_SIDEBAR` 7 项（**已陈旧**：缺「在线歌单」） | 路由/导航契约（陈旧 hash 自愈） |
| `scripts/probe-35-window-resize.mjs` | `:26` / `:30` / `:676-806` AC6 整块 | 「`#/gojuuon` 全页过渡扫描」（靠点开手风琴渲染词卡） |
| `scripts/probe-36-min-window-size.mjs` | `:6` 注释「唯一紧的点：五十音页左栏 `w-[420px]`」；`:79` `ROUTES` 含 `/gojuuon` | 最小窗口尺寸 900×700 |

## 6. 文档

| 位置 | 锚点 |
| --- | --- |
| `CONTEXT.md` | `:7` 产品描述含「五十音浏览」；`:54` 派生数据示例；`:141-152` 「五十音与假名」整节；`:157` 单词；`:160-162` 读音；`:164-169` 开头/包含匹配；`:231` 插曲作用范围「四路」 |
| `docs/glossary.md` | `:113` 「派生缓存失效」条目点名该页 composable |
| `DESIGN.md` | `:172-183` §6 例外 5（手风琴内容开合 + 三条边界） |
| `apps/desktop/AGENTS.md` | `:83` 曲库路径/重建条；`:92` 影子播放条；`:93` **「五十音取数面」整条**；`:96` 音量补偿条 ② |
| `.trellis/spec/frontend/index.md` | `:43-44` 「同一时刻只允许一个音频在响」的**三路**表述 |
| `.trellis/spec/frontend/hook-guidelines.md` | `:137` / `:164` 「两路影子与五十音」 |
| `.trellis/spec/frontend/directory-structure.md` | `:19` `GojuuonView.vue`；`:56` 该页播放 composable |
| ADR | `0021:34` 路由表行（**已陈旧**，见 design §5）；`0022:13` / `:40` / `:67`；`0026:10-13` / `:30` / `:94-119`；`0034:29` / `:127` / `:153-154` / `:195`；`0040:62` / `:81` / `:156` / `:175` / `:185`；`0042:11` / `:24` / `:58` / `:94` |
| 冻结历史（不动） | `change-log/0.10.x`–`0.51.1`、`.trellis/tasks/archive/**`、`docs/architecture-audit-2026-09-29.md:114` / `:120` / `:205` |

## 7. 零影响面（显式确认）

- **后端**：`/api/word-stats`（词频统计页在用）、`/api/search`（搜索页）、`/api/song-lines`（`useSongLyrics`）、`/api/audio-file`（全局播放与影子）全部另有消费者 ⇒ 无端点可删。
- **schema / 索引**：无 `packages/*` 改动，无 `main/**` 改动（仅注释）⇒ 无需重建。
- **localStorage**：无该页相关键（UI 偏好清单里没有五十音项）。
- **`wanakana` 依赖**：与五十音页无关（renderer 的 IME 输入 + `jp-nlp` 归一），保留。
- **`tw-animate-css` 依赖**：dialog / select / dropdown 仍用 `animate-in` / `animate-spin` 等，保留。
