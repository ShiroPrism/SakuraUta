# 歌词源文件时间轴编辑与段落解析同步

## Goal

在「歌词元信息」面板中提供本地 LRC 的持久化时间轴校准能力：支持整份歌词的整体偏移与
单行时间编辑，写回源文件并触发增量索引；当段落解析 sidecar 对旧 LRC 为 `ready` 且只改时间时，
自动做时间戳-only 重投影，否则保留旧 JSON 并显示 `stale`。

## Requirements

- R1 范围：只支持本地音频条目的 `.lrc`；在线歌词、视频条目、ASS/SRT 字幕只读。编辑入口只在
  全屏播放面板右栏的「歌词元信息」页签；搜索命中右栏保持只读。
- R2 编辑单位：身份是时间戳 token。整体偏移作用于全部歌词时间戳 token；行编辑作用于
  「同时间戳组」的主行与译文，同一磁盘行的其它时间戳不动。正值 = 时间戳变大 = 歌词更晚。
- R3 写回语义：编辑态暂存 + 显式保存；字节级最小 diff，保留 BOM、CRLF/LF、原编码字节、
  标签顺序与每行时间戳精度；整体偏移把已有 `[offset:]` 置 0；不生成 `.bak`；保存后提供
  当前会话内一步撤销。
- R4 安全：加载时记录 `mtime + size + sha256`，保存前复核；冲突、只读、负数时间、超过
  LRC 可解析上限时拒绝写入并保留草稿。有未保存改动时切歌 / 切页签 / 关面板 / 关窗口必须提示。
- R5 刷新：保存成功后立即调度增量索引；面板先用新文件内容刷新，滚动歌词 / 分词 / 搜索在
  `catalog` 曲库版本前进后重取。不新增第二套索引入口。
- R6 段落解析：只有编辑前 sidecar 对旧 LRC 为 `ready`、且新旧投影只差时间时才同步生产 JSON。
  重算行时间、行 ID、全部行引用、块起止与 `lrcProjectionHash`；语义字段一律不动。无法证明
  只改时间时保留旧 JSON，段落解析显示 `stale`。
- R7 边界：重投影在 `@okashi/core`，文件 I/O 在 main，renderer 只经 `apiClient.ts`；
  不调用外部生成器，不 spawn CLI；不修改 `.grammar-work/source-projection.json`。

## Acceptance Criteria

- [ ] AC1 全屏播放面板可进入编辑时间轴模式；搜索右栏无编辑入口。
- [ ] AC2 整体偏移 +0.5s 后，LRC 全部时间戳与 sidecar 行/块时间同步 +0.5s，`[offset:]` 为 0，
      正文与语义字段逐字不变。
- [ ] AC3 行编辑移动同时间戳组；译文与正文不脱钩；同一磁盘行其它时间戳不变。
- [ ] AC4 保存前外部改动、负数时间、只读文件均拒绝写入并保留草稿；错误文案可操作。
- [ ] AC5 保存后增量索引入队；曲库版本前进后面板与播放时间轴使用新时间。
- [ ] AC6 sidecar 为 `ready` 且只改时间时仍为 `ready`；`stale` / `invalid` / 缺失时不被写入。
- [ ] AC7 单行编辑造成块内时间倒序时，LRC 保存成功，sidecar 不变并显示 `stale`。
- [ ] AC8 无 `.bak`；一步撤销可恢复保存前的 LRC 与 sidecar。
- [ ] AC9 `pnpm check:architecture`、`pnpm typecheck`、`pnpm test`、
      `pnpm --filter @okashi/desktop build` 通过；`pnpm check:lyrics-grammar` 与
      `pnpm check:renderer` 按改动范围通过。

## Child Task Map

- `11-19-lyrics-timeline-edit-sidecar-retime`：core 时间戳-only 重投影 + main sidecar 写入。
  先落地，供 LRC 保存链调用。
- `11-19-lyrics-timeline-edit-lrc`：LRC 时间戳 token 扫描/写回、API、草稿/冲突/撤销、
  索引刷新与 renderer 编辑 UI。依赖 sidecar 子任务的 core 函数与 main 写入接口。

## Out of Scope

- 编辑歌词正文、译文、标签、署名行。
- 在线歌词、视频字幕、ASS/SRT。
- 应用内重新生成语义分析、调用外部 Python 生成器、生成 `.bak`。
- 搜索命中时间重映射。

## Notes

- 决策与验收锚点见 `docs/adr/0069-lyrics-source-timeline-editing.md`。
- 术语见 `CONTEXT.md` §歌词与播放、`docs/glossary.md` §歌词时间轴编辑。
- 实施时用临时夹具目录验证写盘；不拿真实曲库根做校验类验证。
