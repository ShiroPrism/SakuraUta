# LRC 时间轴编辑写回与索引刷新

## Goal

实现本地 LRC 时间戳的持久化编辑：整体偏移、同时间戳组行编辑、字节级最小写回、冲突检测、
一步撤销、保存后增量索引，以及全屏播放面板的编辑 UI。

## Requirements

- R1 `@okashi/lyric-parser` 增加时间戳 token 扫描与字节级替换：物理行索引 + 行内序号引用；
  保留 BOM、CRLF/LF、非 ASCII 正文字节与每行小数位数；只替换时间戳 token。
- R2 整体偏移作用于全部歌词时间戳 token；已有 `[offset:*]` 值置 0；行编辑作用于同时间戳组，
  正文与译文一起移动，同一磁盘行其它时间戳不动。
- R3 main 新增编辑服务：路径校验（仅本地 `.lrc`）、`mtime + size + sha256` 冲突检测、
  负数/上限拒绝、原子写、sidecar 重投影调用、增量索引调度、当前会话一步撤销。
- R4 API：`POST /api/lyrics-timeline` 与 `POST /api/lyrics-timeline/undo`；handler 只做
  transport 与状态映射，业务在 main service。
- R5 metadata API 返回本地 LRC 的 `sourceFingerprint` 与每个条目的 `editGroup`；
  远程/字幕不填充编辑引用。
- R6 renderer：只在全屏播放面板的「歌词元信息」页签显示编辑入口；搜索右栏只读。
  整体偏移输入（秒、毫秒精度）+ 快捷按钮；行时间内联输入 + 取当前播放时间；草稿/保存/放弃/
  撤销/错误态；脏草稿时切歌/切页签/关面板/关窗口提示。
- R7 保存后 `useLyricsMetadata` 立即刷新面板；滚动歌词/分词/搜索依赖 `catalog` 曲库版本前进。
  不新增第二份歌词缓存或第二套索引入口。

## Acceptance Criteria

- [ ] AC1 整体偏移 +0.5s：LRC 时间戳全部变化，`[offset:]` 为 0，正文与无关字节不变。
- [ ] AC2 行编辑：同时间戳组主行+译文一起移动；同一磁盘行其它时间戳不变。
- [ ] AC3 保存前外部改动、只读文件、负数时间：409/400，草稿保留。
- [ ] AC4 保存成功后 metadata 面板立即显示新时间；增量索引入队；曲库版本前进后播放时间轴更新。
- [ ] AC5 保存后一步撤销恢复旧 LRC 与旧 sidecar（若被重投影），并再次触发索引。
- [ ] AC6 搜索右栏无编辑入口；全屏播放面板可编辑；脏草稿时切歌/关面板/关窗口被拦截。
- [ ] AC7 `pnpm --filter @okashi/lyric-parser test`、`pnpm typecheck`、`pnpm test`、
      `pnpm check:renderer`、`pnpm check:architecture`、desktop build 通过。

## Dependency

- 依赖 `11-19-lyrics-timeline-edit-sidecar-retime` 的 core 重投影函数与 main sidecar 写入接口。
  在该子任务完成前，保存链可以以 `sidecar.status='skipped'` 降级，但不得删除接口。

## Notes

- 契约与决策见 `docs/adr/0069-lyrics-source-timeline-editing.md`。
- 词元/罗马音缓存仍以 `songId` + 曲库版本归属；不新开第二份。
