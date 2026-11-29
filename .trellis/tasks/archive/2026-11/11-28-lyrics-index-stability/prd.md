# 歌词加载与索引稳定性修复（父任务）

## Goal

一次性收口三个用户报告的缺陷。它们根因互不重叠，但问题 1 的第三层（NLP worker 被
`initializeServices()` 切断）与问题 3 共享同一条索引收尾链，因此由父任务持有源需求、
子任务映射与跨子任务的集成验收。

## 源需求（用户原话，2026-11-28）

1. 滚动歌词加载不出来；歌词元信息能正常加载；**时而**出现。本地 dev 复现曲目：
   `1結束バンド - 青春コンプレックス`（`audioSource = youtube` 的外链音源曲目）。
2. 滚动歌词 active 行坐标问题：如果 active 的某行歌词换行了，下一行歌词的滚动坐标会往上而不是居中。
3. 已添加的本地文件夹里文件有变动时，自动触发的增量索引歌词入库会影响主进程；索引过程中操作卡顿无反应，直到索引完成。

## 子任务映射

| 子任务 | 交付物 | 独立验收 |
| --- | --- | --- |
| `11-28-lyrics-load-deadlock` | 滚动歌词加载死锁三层修复 + 面板空态 | 单测：store 层超时/重发、`terminate()` reject、`request()` 禁缓存；实机：坏缓存条目场景下面板可自愈 |
| `11-28-lyrics-center-timing` | active 行居中时机 + 行级 ResizeObserver | 单测：过渡前后两套尺寸下最终居中用过渡后尺寸；实机：折行长行作 active 时下一行居中 |
| `11-28-index-main-thread-stall` | 主线程写路径全部 try-acquire + `initializeServices` 条件化 | 单测：worker 持锁时主线程写路径 ≤100ms 返回 busy；实机：增量索引期间切歌/滚动不卡 |

## 跨子任务约束

- **不得引入第二份真相**：歌词行缓存仍只有 `useSongLyrics` 一份；索引库写锁仍只走
  `@okashi/indexer` 的 `withIndexWriteLock`；renderer 业务传输仍只有 `apiClient.ts`。
- **不得引入无 ADR 依据的抽象**：不加新的 JobRegistry / 事件总线 / 通用重试框架。
  超时与重发逻辑留在各 store 内部，`sendRequest` 超时留在 `WorkerAnalyzer` 内部。
- **顺序**：三个子任务可并行实施；`lyrics-load-deadlock` 的 L3（`terminate()` reject）
  与 `index-main-thread-stall` 都触碰索引收尾链，但文件不重叠（前者在 `packages/nlp`，
  后者在 `apps/desktop/src/main/services`），无合并冲突。

## 跨子任务验收（父任务直接持有）

- [x] 三个子任务各自验收通过并归档。
- [x] 集成回归：在 dev 环境触发一次增量索引（改动一个 `.lrc` 文件），索引进行中
  切歌到 youtube 外链曲目，滚动歌词面板在索引结束后 ≤ 10s 内显示完整歌词，不空白。
- [x] `pnpm check:architecture` 通过（三个子任务合批后跑一次）。
- [x] `change-log/0.86.0.md` 一份文件记录三项修复（子任务不各自写 change-log，由父任务统一写）。
- [x] `CONTEXT.md` / ADR 不需要新增术语或决策（见各子任务 design 的「不做 ADR」说明）。

## 非目标

- 不改 `enrich` 的事务结构（写锁跨 `await` 的窗口）——单独立项。
- 不改 `startMetadataBackfill` 把 fallback 值写回的语义——登记为子任务可选项，由实施时决定。
- 不重构滚动歌词的视觉（active 行放大 4px 保留）。
