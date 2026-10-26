# 歌词语法分析 Sidecar 读取与渲染

## Goal

让 SakuraUta 读取用户**在应用外手动生成**的「歌词语法分析文件（Lyrics Grammar Analysis Sidecar）」，把跨行语义块、短语、语法关系与解释渲染成可随播放定位的学习界面。

应用只负责发现、校验、关联和展示；不生成、不修复、不自动重跑分析文件，也不改写歌词翻译。

## Requirements

- 仅支持本地音频条目的 `.lrc`。视频条目、`.ass` / `.srt` 字幕、`remote:` 远程曲目均不支持。
- Sidecar 与 LRC **同目录、同 basename**；路径由 `text_path` 推导，不由 `songId` 拼接。
- LRC 是逐行翻译的唯一权威；JSON 不含逐行译文，也不得改写 LRC。
- 只分析同时间戳第 1 条正文；译文行不进入语法分析。
- 一行可以属于多个重叠语义块；块是学习呈现单元。
- 短语用 `lineId + start/end + text` 表达，不绑定当前分词结果。
- 允许整块学习释义，不允许逐行译文。
- 语法标签使用命名空间；应用映射常见标签，未知标签原样降级显示。
- Sidecar 是增强层：缺失、损坏或过期不得阻断歌词、翻译和播放。
- 首版只读，支持当前句跟随播放高亮；不做编辑器、筛选工作台、词块点击解释。
- JSON 内容按纯文本与结构化字段渲染，不接受内嵌任意 HTML。
- 分析内容不进入 `song_lyrics` / `song_state` / `lyric_tokens`。

## Acceptance Criteria

- [ ] 本地音频 LRC 旁有合法同名 JSON 时，页面可展示块、短语、关系与解释。
- [ ] 播放推进时，当前句对应的学习内容能定位并高亮。
- [ ] LRC 原文未变、仅译文变化时，sidecar 仍为 `ready`。
- [ ] LRC 原文行、时间戳或顺序变化时，sidecar 返回 `stale`，歌词与播放照常。
- [ ] JSON 不存在、损坏或 Schema 不合法时，原歌词界面零阻断。
- [ ] 视频与远程曲目不会尝试读取 sidecar。
- [ ] 任意 sidecar 文本都不会被当作 HTML 注入。
- [ ] 原翻译文件、LRC、搜索索引和播放行为无回归。
- [ ] 环境无关夹具覆盖跨行、重复行、同时间戳、Unicode 与多语言。
- [ ] 实现阶段 `pnpm check:architecture`、`typecheck`、相关测试与桌面构建通过。

## Notes

### Task Map

| 子任务 | 交付物 | 前置 |
| --- | --- | --- |
| `10-26-grammar-sidecar-generator` | 外部生成 Skill 规划、Schema、跨行样例、离线 validator 设计 | 无 |
| `10-26-grammar-sidecar-reader` | 共享类型、同名文件发现、运行时校验、HTTP 读取接口 | generator 的 Schema 契约 |
| `10-26-grammar-sidecar-ui` | 只读学习界面、播放联动、五态展示 | reader 的 API 契约 |
| `10-26-grammar-sidecar-validation` | 环境无关夹具、多语言质量集、端到端验收 | 前三个子任务 |

### Non-goals

- 不在 SakuraUta 内调用模型生成语法分析。
- 不修改 `lyrics-translator` 的核心翻译行为。
- 不为字幕生成或读取语法分析。
- 不支持远程曲目。
- 不在应用内编辑、修复或回写 JSON。
- 不新增第三方句法分析引擎。
- 不将分析结果送入搜索、词频或翻译显示。

### Implementation Record

- External generator: `make-skills` commit `0ae824f` on
  `codex/lyrics-grammar-sidecar-generator`.
- Reader: `SakuraUta` commit `54335ed` on
  `codex/lyrics-grammar-sidecar-reader`.
- UI: `SakuraUta` commit `adcfd23` on
  `codex/lyrics-grammar-sidecar-ui`.
- Acceptance fixtures/entry: `SakuraUta` commit `f76488d` on
  `codex/lyrics-grammar-sidecar-validation`.
- Runtime evidence / packaged-version fix: `SakuraUta` commit `c86c2e2`.
- The SakuraUta branches are a sequential stack: reader → UI → validation.
  Integrate the validation tip, not the smaller child branches independently.
