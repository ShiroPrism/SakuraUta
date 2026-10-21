# 清理 Q7 死代码与历史债务

## Goal

清偿 2026-10-21 盘点的五项 Q7 债务：零引用 UI 组件、无消费者的播放器 provide/inject、词频页第二份词详情取数、歌词元信息缓存未挂曲库版本、`/api/line-tokens` 在目标时间偏离歌词行时间戳时返回 404。

本项目是个人项目、尚未发布、没有真实用户；本次以**最小可验证改动**为准，不引入新抽象、不新增端点、不改 schema、不要求重建索引。

## Requirements

- R1：删除 `apps/desktop/src/renderer/components/ui/dropdown-menu/**`。该目录在业务代码中零引用，删除后不保留替代实现。
- R2：删除 `AudioPlayerState` / `AudioPlayerActions` 两个类型、`AudioPlayerStateKey` / `AudioPlayerActionsKey` 两个 `InjectionKey`，以及 `App.vue` 中对应的两段 `provide`。全仓没有 `inject` 消费者；不保留“未来可能用到”的空 API。
- R3：`useWordStats` 的词详情弹窗状态与取数迁移到 `useWordDetailPopup`。迁移后 `useWordStats` 对外字段名保持不变：`detailToken`、`wordDetail`、`isLoadingWordDetail`、`isWordDetailVisible`、`wordDetailPosition`、`openWordDetail`、`closeWordDetail`。共享 popup 必须补“在途请求作废”的世代守卫，避免快速换词时旧响应覆盖新响应。
- R4：`useLyricsMetadata` 的 songId 缓存必须携带曲库版本。版本前进时清空元信息、加载态、错误态与在途请求；对当前 `primarySongId` 自动重新取数。旧版本发起、版本变化后才返回的响应不得写入缓存或上屏。
- R5：`/api/line-tokens` 不再因为 `time` 偏离歌词行时间戳超过 ±0.05s 而返回 404。匹配规则为：先按现有时间容差找行；找不到时退到**时间上最近的歌词行**。定位到目标行时间后，仍按该时间戳取同组的日文行与译文行，保持现有译文归并口径。
- R6：行为变化写入 `change-log/0.52.1.md`，root 与 `apps/desktop/package.json` 版本同步为 `0.52.1`，`tests/check-packaged-desktop.mjs` 的期望版本同步。

## Non-Goals

- 不修 `useSongLyrics` 的缓存版本问题；它与 R4 同源但会影响播放链路，另开任务。
- 不改 `/api/line-tokens` 的响应形状、URL 或 HTTP 状态码语义（只有“找不到任何歌词行”才返回 404）。
- 不改搜索召回、分词口径、索引 schema、播放互斥、TTS、在线歌单。
- 不删除 `ui/dialog`：它在在线歌单弹窗中仍有消费者。
- 不新增依赖、不新增 IPC、不新增 HTTP 端点。

## Acceptance Criteria

- [ ] AC1：全仓 `rg` 对 `AudioPlayerStateKey|AudioPlayerActionsKey|AudioPlayerState|AudioPlayerActions` 零命中；`App.vue` 不再 import/provide 这两个 key。
- [ ] AC2：全仓业务代码对 `components/ui/dropdown-menu` 零 import；目录已删除；`reka-ui` 仍被其它 UI 组件使用，依赖不删。
- [ ] AC3：词频统计页点单词 → 词典弹窗打开、加载、关闭行为不变；快速连续点两个单词时，最终显示第二个词的详情；关闭后迟到响应不再上屏。
- [ ] AC4：`useLyricsMetadata` 在曲库版本前进后清空旧缓存并自动重取当前播放歌曲的元信息；旧版本在途响应不写入缓存。
- [ ] AC5：`/api/line-tokens` 对 `time` 落在两行之间（例如 162.8，最近行为 163.815）返回最近行的 token，而不是 404；同时间戳的日文行与译文行仍正确配对；整首歌没有任何歌词行时仍返回 404。
- [ ] AC6：`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm check:renderer`、`pnpm check:corpus-revision`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build` 全部通过。
- [ ] AC7：实机路径至少覆盖：词频统计页打开词详情并快速切换；歌词元信息面板在非整秒时间点触发分词请求；控制台无新增 error。

## Notes

- 这是轻量到中等复杂度任务；需要 `design.md` 与 `implement.md`，因为 R3/R4/R5 涉及竞态与缓存语义。
- `landing` 导入、schema 兼容兜底、安全基线四缺、音量默认值等 Q7 之外的债务不在本任务范围。
