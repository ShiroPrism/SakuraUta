# Journal - makeinu (Part 2)

> Continuation from `journal-1.md` (archived at ~2000 lines)
> Started: 2026-11-10

---



## Session 68: 当前句学习面紧凑卡片 (0.66.1)
<!-- trellis-session: v=2 fp=1d18d54b105769db -->

**Date**: 2026-11-10
**Task**: 当前句学习面紧凑卡片 (0.66.1)
**Branch**: `main`

### Summary

播放面板左栏当前句学习面从 152px 大卡改为 3 列紧凑卡；词形行内显示 → 辞書形，词元 romaji 移到 tooltip/词卡；只改当前句学习面。

### Main Changes

- TokenizationPanel 3 列紧凑卡：min-h 96、gap 8、POS 间距约 11px；常显 romaji 移除，base 以 → 形式内联。
- tokenTitle 上提到 tokenDisplay，当前句学习面与词元流共用；新增 showBaseForm 与纯派生测试。
- DESIGN/CONTEXT/change-log 与 root+desktop 0.66.1 同步；歌词元信息分词模式/调试页/词性色板不动。

### Git Commits

| Hash | Message |
|------|---------|
| `4d51018` | feat(desktop): 当前句学习面紧凑卡片与辞書形 (0.66.1) |
| `fb589e1` | chore(release): 0.66.1 文档、规范与版本 |

### Testing

- [OK] desktop build；check:renderer 367/366/1 skip；architecture 12/12；theme 4/4。
- [OK] 实机：8 词 3 行，卡片 101.8px，POS 间距 11.2px，集め → 集める；902 3 列 118.3px/高 111.6–119.8，无横向溢出；双主题 base/arrow 色实测。

### Status

[OK] **Completed**


## Session 93: 歌词加载死锁、居中抖动与索引卡顿（v0.86.0）
<!-- trellis-session: v=2 fp=0c86f0a1b2c3d4e5 -->

**Date**: 2026-11-28
**Task**: 歌词加载与索引稳定性修复（父任务 + 3 子任务）
**Branch**: `main`

### Summary

实机 CDP 定位并修复三个缺陷：① 滚动歌词偶发永久空白——三层根因（Chromium 坏 HTTP
缓存条目 + store 层死 pending + WorkerAnalyzer.terminate 不 reject），分别以 `no-store`、
超时重发、reject-then-clear 收口，并新增面板三态；② active 行折行后居中偏移及抖动——
四档重试改为「首档主滚动 + 后续只测再修（>4px 才 120ms 短滚）」，行级 ResizeObserver
120ms 防抖，偏差公式收敛为 `measureRowCenterDelta` 一份；③ 增量索引期间主进程卡顿——
主线程三个写点改走 `runIndexWrite`/`withIndexWriteLock`（try-acquire，busy 不等待），
`openIndexWrite` 设 `timeout: 0`，慢 I/O 移出锁外，`initializeServices` 仅在内容变化时执行。
升级 0.86.0，补 ADR-0038 修订注记与规范，任务已归档。

### Git Commits

| Hash | Message |
|------|---------|
| `d813b94` | fix(desktop): 修复滚动歌词偶发永久空白 |
| `2e88ca5` | fix(desktop): 滚动歌词折行后居中偏移与抖动 |
| `cec9d15` | fix(index): 增量索引期间主进程卡顿 |
| `bde4daa` | docs: ADR-0038 主线程写点修订注记、规范同步与 change-log 0.86.0 |
| `af4c63f` | chore(task): archive 11-28-lyrics-index-stability 与三个子任务 |

### Status

[OK] **Completed**

### Next Steps

- 无；当前句学习面已紧凑化。


## Session 69: 中韩分词词典回归（仅词汇搜索）
<!-- trellis-session: v=2 fp=0732426bab471e7f -->

**Date**: 2026-11-11
**Task**: 中韩分词词典回归（仅词汇搜索）
**Branch**: `main`

### Summary

官方 7 套词典（ja4/zh2/ko1）、设置页三组与中文 2 选 1、韩语安装即生效；中韩 token 仅服务词汇搜索，学习面硬性只读 ja，修复拼音 ruby 泄漏；搜索匹配 ja/ko/zh，词频仍只 ja；缓存键按语言词典 id 隔离；修复 rebuild 阶段一未恢复中韩缓存导致 token 永久丢失（阶段一改为从缓存恢复 ja/ko/zh）；新增 ADR-0057、change-log 0.67.0、版本 0.67.0。门禁 typecheck/test/check:renderer/check:architecture/check:search-recall/desktop build/lint 全绿（indexer 92、desktop 368）。待用户二次 rebuild 后实机验收中韩词汇搜索。

### Git Commits

| Hash | Message |
|------|---------|
| `8bbce93` | feat(dicts): 中韩分词词典回归（仅词汇搜索） |

### Status

[OK] **Completed**


## Session 70: TTS 多引擎：VOICEVOX 连接化与 edge-tts 在线合成
<!-- trellis-session: v=2 fp=84f9fbfc728196e2 -->

**Date**: 2026-11-11
**Task**: TTS 多引擎：VOICEVOX 连接化与 edge-tts 在线合成
**Branch**: `main`

### Summary

VOICEVOX 改纯端口连接并删除 VVM/模型管理与代启动；新增 edge-tts 在线引擎（默认、worker 隔离、MP3、按引擎记忆声音）。设置页收成分段切换 + 当前引擎配置常显：VOICEVOX 端口/检测/官网/GitHub，edge 无连接状态与手动检测、重进设置页刷新；声音选择器按角色分组吸顶，搜索在弹层内。修复隐藏单选撑出双滚动条与切引擎跳底；外部链接交系统浏览器。同步 ADR-0058/0059、change-log 0.68.0、TTS 验证手册；gates 全绿。

### Git Commits

| Hash | Message |
|------|---------|
| `c260d0f` | feat(tts): VOICEVOX 连接化与 edge-tts 在线合成 |

### Status

[OK] **Completed**


## Session 71: Anki profile 引擎、字段模板与设置页重做
<!-- trellis-session: v=2 fp=2945323678395832 -->

**Date**: 2026-11-12
**Task**: Anki profile 引擎、字段模板与设置页重做
**Branch**: `main`

### Summary

完成 Anki 5mdld 高亮修复、内部 note type profile 引擎、自定义字段模板与字段配置弹窗；归档 Anki 任务树。

### Main Changes

- 5mdld SentFurigana 注音/高亮与笔记类型按字段形状发现
- 内部 profile 引擎：字段映射、重复策略、只读校验、内置 5mdld profile
- 受控标记模板 + 字段摘要/弹窗逐字段编辑；同词比对字段可选

### Git Commits

| Hash | Message |
|------|---------|
| `b6bd260` | feat(anki): 笔记类型 profile 与自定义字段模板 |

### Testing

- [OK] pnpm typecheck; pnpm check:renderer 437 tests (436 pass, 1 skip); pnpm check:architecture; desktop build
- [OK] 真实 Anki 手动 E2E：复制等价 + 模板改写 + 临时牌组清理

### Status

[OK] **Completed**

### Next Steps

- 无；Anki 任务树已归档


## Session 72: 多选/听本段播放终点与歌词交互增强
<!-- trellis-session: v=2 fp=b6317cafc4cfa757 -->

**Date**: 2026-11-12
**Task**: 多选/听本段播放终点与歌词交互增强
**Branch**: `main`

### Summary

修复多选连续播放卡顿与听本段末句被切；追加多选手型、段落原文行点击试听（拖选保护/同段换行）与歌词元信息当前播放行高亮。

### Main Changes

- 多选连续行合并为单段，听本段终点放宽到末行可听结束
- 段落原文行点击从该行播到段尾；歌词元信息当前播放行高亮；多选行手型

### Git Commits

| Hash | Message |
|------|---------|
| `d4ae5f0` | fix(desktop): 多选歌词连续播放与听本段末句终点（0.68.1） |
| `45acfcb` | feat(desktop): 歌词元信息当前行高亮、原文行试听与多选手型（0.68.1） |

### Testing

- [OK] check:renderer 447/446 pass/1 skip；playback-interlude 20/20；lyrics-grammar 17/17；typecheck/architecture/build 通过
- [OK] 实机 Clover wish：行级试听/末行播完/拖选保护/当前行高亮/多选共存

### Status

[OK] **Completed**


## Session 73: 网页遗留快捷键收口与队列分页间距
<!-- trellis-session: v=2 fp=f5f497c6f30e2670 -->

**Date**: 2026-11-12
**Task**: 网页遗留快捷键收口与队列分页间距
**Branch**: `main`

### Summary

新增 useWebDefaultsGuard 与 applyWebDefaultsPolicy：Ctrl+A 仅在可编辑元素放行，F11 显式绑定全屏，Ctrl+滚轮缩放、外部导航与文件拖放收口；PlaybackQueueList 曲目模式移除外围留白，分页块与搜词页同构。验证通过 lint、architecture 12/12、check:renderer 447、check:app-shell --cdp 15/15、desktop build，并用 CDP + SendInput 实机覆盖 Ctrl+A、F11、导航、拖放、缩放与队列间距。

### Git Commits

| Hash | Message |
|------|---------|
| `3081a04` | fix(desktop): 禁用网页遗留快捷键并把队列分页间距对齐搜词页（0.68.1） |

### Status

[OK] **Completed**


## Session 74: 删除失效背景设置与设置页冗余注音开关
<!-- trellis-session: v=2 fp=08b44f5f032ac697 -->

**Date**: 2026-11-12
**Task**: 删除失效背景设置与设置页冗余注音开关
**Branch**: `main`

### Summary

设置页删除「背景来源」「背景模糊」「歌词注音」三项：前两项连同整个封面背景图层、BackgroundMode 类型与 localStorage 字段一起删净（图层被侧栏/主区实底完全遮住，任何取值都无可见效果）；注音仅删设置页重复入口，右键菜单与持久化保留。同步清理测试夹具、probe-36 背景层豁免、DESIGN.md 专辑封面例外、type-safety 示例；新增 change-log 0.68.2，双 package.json 升 0.68.2。验证：desktop build 通过、check:architecture 12/12、check:renderer 446 pass/1 skip/0 fail、设置页 DOM 实测三项文本均不存在。

### Git Commits

| Hash | Message |
|------|---------|
| `813ad19` | refactor(desktop): 删除失效背景设置与设置页冗余注音开关（0.68.2） |

### Status

[OK] **Completed**


## Session 75: WebDAV 视频源与媒体来源设置拆分
<!-- trellis-session: v=2 fp=42c92b3ae756f2cc -->

**Date**: 2026-11-16
**Task**: WebDAV 视频源与媒体来源设置拆分
**Branch**: `codex/webdav-video-source`

### Summary

实现原生 WebDAV 视频源、safeStorage 凭据、远短视频扫描/字幕缓存、Main Range 代理与来源移除；拆分设置页媒体来源卡片并补 ADR-0062、0.72.0 文档及回归测试。

### Git Commits

| Hash | Message |
|------|---------|
| `467aa2b` | feat(indexer): 支持原生 WebDAV 视频扫描与远端索引 |
| `2af314e` | feat(desktop): 接入 WebDAV 来源与 Range 播放 |
| `16db217` | feat(desktop): 拆分媒体来源设置卡片 |
| `4404ebd` | docs(release): 发布 0.72.0 WebDAV 视频源 |

### Status

[OK] **Completed**


## Session 76: 设置页分区导航与光学居中
<!-- trellis-session: v=2 fp=2b616b3bdbe09b6e -->

**Date**: 2026-11-16
**Task**: 设置页分区导航与光学居中
**Branch**: `main`

### Summary

完成设置页五分区导航与右侧导航；修复 KeepAlive 分区滚动恢复、媒体库未保存状态、侧栏开合光学居中与纯 CSS 动画同步；版本 0.73.0；构建、renderer 测试、架构、app-shell 与受控渲染压力回归通过。

### Git Commits

| Hash | Message |
|------|---------|
| `042e591` | feat(desktop): 设置页改为分区导航与光学居中 |

### Status

[OK] **Completed**


## Session 77: 英语词形学习与 lemma 搜索
<!-- trellis-session: v=2 fp=b806f9ba2f012c7f -->

**Date**: 2026-11-16
**Task**: 英语词形学习与 lemma 搜索
**Branch**: `main`

### Summary

为 @okashi/nlp 增加 wink + node-lemmatizer 英语分析、UPOS 与上下文屈折 lemma；拆分词形学习/完整学习口径，en 写入 lyric_tokens 并接入 lemma 搜索；桌面端显示英语词卡与词典、隐藏 TTS/Anki。临时夹具 rebuild、构建、typecheck、全量测试、架构/召回/渲染与 AGENTS 预算均通过；版本 0.74.0。桌面实机 UI 冒烟未执行。

### Git Commits

| Hash | Message |
|------|---------|
| `173a58e` | feat: add English token learning and lemma search pipeline |
| `2359aca` | feat(desktop): render English token learning cards |
| `d275b79` | docs: record English token learning and release 0.74.0 |
| `9e80fc6` | test(search): add English lemma recall probes |
| `f2bfdab` | docs(spec): capture token learning surface contract |

### Status

[OK] **Completed**


## Session 78: English full learning surface + per-language TTS
<!-- trellis-session: v=2 fp=a64f222a8ac4240a -->

**Date**: 2026-11-17
**Task**: English full learning surface + per-language TTS
**Branch**: `main`

### Summary

Completed English TTS / Anki / word stats; TTS settings are per-language (ja edge+VOICEVOX, en edge), Anki stays global with built-in deck profile selection, search hits render from raw text to preserve English spacing, and empty Yomitan redirect entries are skipped. Verified typecheck, full tests, renderer tests (511 pass/0 fail/1 skip), desktop build, architecture and search-recall gates. AnkiConnect was not running, so live English/5mdld card writes remain unverified.

### Git Commits

| Hash | Message |
|------|---------|
| `2b80675` | feat: complete English learning surface with per-language TTS |

### Status

[OK] **Completed**


## Session 79: WebDAV 连接/扫描根拆分与设置页重做
<!-- trellis-session: v=2 fp=ff2dc34f5c0f527b -->

**Date**: 2026-11-18
**Task**: WebDAV 连接/扫描根拆分与设置页重做
**Branch**: `codex/webdav-connections`

### Summary

把 WebDAV 配置拆成可独立保存的连接与扫描根；连接立即保存、根走保存并重建；重做选择器、目录浏览、状态与删除；补齐对话框对比度和滚动布局。

### Main Changes

- webdavConnections 取代 webdavSources；connectionId 成为 songId 稳定身份
- 设置页支持已保存连接选择器、立即保存、目录浏览、连接状态、去重与删除清理
- 保持对话框内容/控件表面差，并让已选根使用有上限的内部滚动区

### Git Commits

| Hash | Message |
|------|---------|
| `fab8bf0` | feat(webdav): 拆分连接与扫描根并重做目录浏览 |

### Testing

- [OK] pnpm typecheck；pnpm --filter @okashi/core test；pnpm --filter @okashi/indexer test；pnpm check:renderer；pnpm check:architecture；pnpm --filter @okashi/desktop build
- [OK] 实机验证新建/选择/浏览/草稿/零根/去重/编辑门禁/删除清理；弹窗固定高度与根列表内部滚动

### Status

[OK] **Completed**

### Next Steps

- 发布前在打包产物上补跑索引族增量、重建与取消重建


## Session 80: 媒体库保存改走增量索引
<!-- trellis-session: v=2 fp=0ebc015644602d67 -->

**Date**: 2026-11-18
**Task**: 媒体库保存改走增量索引
**Branch**: `main`

### Summary

保存扫描根改走 index，全量重建收口到词典页；补词典守卫、状态/并发、按钮层级、紧凑 toast 与文档回归。

### Main Changes

- 媒体库保存从 rebuild 改为 index；新增请求模式、索引状态与并发合并
- 全量重建收口到词典页底部；词典待生效时只保存路径并挂起索引
- 新增 quiet 按钮变体并统一设置/列表行动作；全局重建提示改为 420px 单行 toast
- 补 ADR-0068、术语、DESIGN、project-verify 与 change-log 0.78.0

### Git Commits

| Hash | Message |
|------|---------|
| `70e2a8c` | feat(desktop): 媒体库保存改走增量索引 |

### Testing

- [OK] 完整 renderer 570 passed / 1 skipped；indexer 122/122
- [OK] pnpm typecheck、check:architecture、desktop build、library-roots、subtitle-pairing 均 PASS

### Status

[OK] **Completed**

### Next Steps

- 发布前在打包产物上补跑增量 / 重建 / 取消重建与真实 UI 冒烟


## Session 81: ASS 字幕原文/译文解析重构
<!-- trellis-session: v=2 fp=fd8bf4d5940ea8a5 -->

**Date**: 2026-11-18
**Task**: ASS 字幕原文/译文解析重构
**Branch**: `main`

### Summary

重构 ASS 解析：编码兼容、样式角色分层推断、同一事件双语拆行与时间轴配对；真实 969 个 ASS 审计 0 混合行，U149 搜索命中只剩日文。

### Main Changes

- 新增 subtitle decode 入口：UTF-8 / UTF-16 BOM / GB18030 兜底，indexer 与 fileResolver 共用
- 样式角色改为分层推断：显式语言词元、同族样式、脚本统计、事件级 script-pair；未知样式不混合
- 同一事件日文\N中文拆成 text/translation，时间轴精确优先 + 唯一小容差，正文/译文永不合并
- 补 ADR-0066、ADR-0029/0033 注记、change-log 0.76.1 与真实样本审计脚本

### Git Commits

| Hash | Message |
|------|---------|
| `eed8817` | fix(subtitle): 重构 ASS 原文/译文角色推断（0.76.1） |

### Testing

- [OK] lyric-parser 52 pass；indexer subtitle-pairing 22 pass；renderer 523 pass / 1 skip
- [OK] typecheck、pnpm test（串行）、check:architecture、check:subtitle-pairing、desktop build 全绿
- [OK] 真实 969 ASS 审计 0 混合行 / 0 空正文；真实曲库重建 1894 首 0 失败

### Status

[OK] **Completed**

### Next Steps

- 发布前按项目验证 skill 补跑打包态字幕搜索 / 播放 / 字幕联动


## Session 82: 歌词源文件时间轴编辑与段落解析同步
<!-- trellis-session: v=2 fp=8bbb8d1eea6e921e -->

**Date**: 2026-11-19
**Task**: 歌词源文件时间轴编辑与段落解析同步
**Branch**: `main`

### Summary

实现本地 LRC 整体偏移与单行时间编辑、原子写回、冲突检测、一步撤销和增量索引；sidecar 支持时间戳-only 重投影。完善编辑态交互、显示锁定、自动聚焦/失焦关闭、撤销作用域与保存提示。

### Git Commits

| Hash | Message |
|------|---------|
| `7724d3c` | feat(desktop): 支持歌词源文件时间轴编辑与段落解析同步 |

### Status

[OK] **Completed**


## Session 83: 词频统计重构与混合语种统计隔离
<!-- trellis-session: v=2 fp=cf169f7e97004e1a -->

**Date**: 2026-11-20
**Task**: 词频统计重构与混合语种统计隔离
**Branch**: `main`

### Summary

完成词频统计物化、虚拟列表、首字/单次词筛选，并修复日语统计中的拉丁词与 LRC 标题行污染；真实库已重建与 enrich。

### Main Changes

- 新增 word_stats_* 派生表与长驻只读统计 worker，统计页改为 500 条分页虚拟列表
- 新增日/英首字弹窗与单次词筛选，API 收敛为 POST-only，matchedWords 入响应
- 新增 isWordStatsWordForLanguage 统计 cohort、LRC 标题行窄排除与假名标点路由修正

### Git Commits

| Hash | Message |
|------|---------|
| `6d98a52` | feat: 重构词频统计并隔离混合语种拉丁词 |

### Testing

- [OK] pnpm typecheck / pnpm test / pnpm check:renderer（606 项）/ 架构 / 召回 / 语法 / subtitle 门禁
- [OK] 真实库重建 1966 首并 enrich；打包夹具 300 首重建 schema_version=2；Electron 探针 34/34

### Status

[OK] **Completed**

### Next Steps

- 新任务：token 级混合语种工程（日文行内英文进入英语榜、UPOS/lemma/学习面契约）


## Session 84: Token 级混合语种工程
<!-- trellis-session: v=2 fp=a413ff76b3386b8d -->

**Date**: 2026-11-20
**Task**: Token 级混合语种工程
**Branch**: `main`

### Summary

完成 Token.lang 词元级语义、混合脚本英语分析、缓存失效与统计/搜索/学习面重构；真实库重建并验证英语混排行可见。

### Main Changes

- 新增 mixed-script 分段器与 analyzeEnglish 混合语言路径，行路由/forcedLanguage/查询路径保持独立
- line_token_cache v10-mixed + 英语 analyzer id；索引/搜索/词频/词卡/TTS/Anki 契约同步

### Git Commits

| Hash | Message |
|------|---------|
| `bd1ff86` | feat: 支持 token 级混合语种 |

### Testing

- [OK] pnpm typecheck / pnpm test（core 85、nlp 136、lyric-parser 63、indexer 133、search 50）/ check:renderer 609 项
- [OK] 真实库 rebuild 1966 首 + enrich；英语混排行搜索/line-tokens/词频验证；package 与 packaged smoke；Electron probe 34/34

### Status

[OK] **Completed**

### Next Steps

- 后续若继续改 token 级分段，补最新 dev UI 的混排行词卡手动点选与打包夹具 rebuild/取消回归


## Session 85: 歌词语法 Sidecar 内容重锚与生成解耦
<!-- trellis-session: v=2 fp=baada0183b509271 -->

**Date**: 2026-11-21
**Task**: 歌词语法 Sidecar 内容重锚与生成解耦
**Branch**: `codex/lyrics-grammar-content-anchoring`

### Summary

修正标题行投影口径；Sidecar 改为按 NFC 正文 LCS 重锚（exact/retimed/partial/unmatched），hash 降为快路径；允许块内时间倒序并只在完整覆盖时写回；Skill 支持 grammar-only、翻译可选。真实 UI 验证 Agitato ready/exact、Under Pressure ready/retimed。make-skills 提交 e77f3ea。

### Git Commits

| Hash | Message |
|------|---------|
| `ad29220` | feat(lyrics-grammar): 按正文重锚 Sidecar 并解耦翻译工作流 |

### Status

[OK] **Completed**


## Session 86: 统一 LF 与本地质量门禁
<!-- trellis-session: v=2 fp=d0a54dd3e41869e6 -->

**Date**: 2026-11-23
**Task**: 统一 LF 与本地质量门禁
**Branch**: `codex/eol-and-local-gates`

### Summary

仓库文本文件归一为 LF；新增 .editorconfig、Prettier lf、format:check 与 pnpm check；.husky pre-commit/pre-push 入库；远程 CI 暂不启用。

### Main Changes

- 统一 LF：.gitattributes 增加 * text=auto eol=lf，一次性归一 1161 个工作区 CRLF 文件；保留 .bat/.cmd 与 repetition -text 例外。
- 格式化：新增 .editorconfig；Prettier endOfLine=lf；format/format:check 覆盖 tests、app tests、package.json；.trellis 与 tests/fixtures 忽略。
- 本地门禁：.husky/pre-commit 跑 lint-staged --no-stash；.husky/pre-push 跑 pnpm check；.husky/_ 继续忽略。
- 5 个 Prettier 漂移文件以独立 style 提交修复；新增 ADR-0074 与 glossary 词条。

### Git Commits

| Hash | Message |
|------|---------|
| `3870070` | style: apply prettier to existing drift |
| `b7141e0` | chore: enforce LF and local quality gates |

### Testing

- [OK] pnpm check：exit 0（lint + format:check + typecheck + architecture + agents-budget）。
- [OK] pnpm --filter @okashi/nlp test：136/136 pass。
- [OK] pnpm --filter @okashi/desktop build：electron-vite main/preload/renderer 全部 built。
- [OK] git ls-files --eol：leftover_count=0；.husky pre-commit/pre-push tracked，.husky/_/h ignored。

### Status

[OK] **Completed**

### Next Steps

- 修复全量 pnpm test 的并发/OOM（indexer 已验证 --test-concurrency=1 有效）。
- 补 @okashi/cli 真实 smoke test；收敛 Node engines；补 music-import 文档。


## Session 87: Trellis 生成文件 LF 修复
<!-- trellis-session: v=2 fp=014849b43d6abb93 -->

**Date**: 2026-11-23
**Task**: Trellis 生成文件 LF 修复
**Branch**: `codex/eol-and-local-gates`

### Summary

修复 Trellis Python 写入在 Windows 上把换行翻译成 CRLF 的根因；归档任务与 journal/index 不再在每次会话后重新变成 CRLF。

### Main Changes

- common/io.py 的原子写入增加 newline 参数；task_store / developer / task_context / session_context / linear_sync 的直接写入同步补齐。
- 重新归一归档任务与 journal/index 的 6 个 CRLF 文件；索引内容不变，仅工作区行尾收敛。

### Git Commits

| Hash | Message |
|------|---------|
| `dff1d28` | fix(trellis): write generated state with LF |

### Testing

- [OK] git ls-files --eol：leftover_count=0。
- [OK] add_session.py 写入 journal/index 后仍为 LF；git status 干净。

### Status

[OK] **Completed**

### Next Steps

- 后续 Trellis 升级若覆盖 .trellis/scripts，需要重新应用 newline 补丁。


## Session 88: 修复 pnpm test 并发 OOM
<!-- trellis-session: v=2 fp=04cc942cc3697763 -->

**Date**: 2026-11-23
**Task**: 修复 pnpm test 并发 OOM
**Branch**: `codex/test-concurrency-oom`

### Summary

root pnpm test 改为 workspace 串行，8 个包 test 脚本加 --test-concurrency=1；默认并发 6.7s OOM，修复后 99.9s 稳定通过。

### Main Changes

- root test 增加 --workspace-concurrency=1，避免多个包同时跑测试。
- core/dictionary/indexer/lyric-parser/music-import/nlp/search/tts 的 test 脚本统一加 --test-concurrency=1。
- 不删除、不跳过测试；不改产品代码。

### Git Commits

| Hash | Message |
|------|---------|
| `64cb53b` | fix(test): serialize workspace test runs to avoid OOM |

### Testing

- [OK] pnpm test：exit 0，99.9s，无 OOM。
- [OK] indexer 133/133、nlp 136/136、search 50/50。
- [OK] pnpm check：exit 0，46.8s。

### Status

[OK] **Completed**

### Next Steps

- 如果以后想缩短 pnpm test 时间，可评估只对重包串行、轻包并行的混合策略。


## Session 89: 搜词媒体筛选与底栏媒体徽标清理
<!-- trellis-session: v=2 fp=0654a5fb736562bf -->

**Date**: 2026-11-25
**Task**: 搜词媒体筛选与底栏媒体徽标清理
**Branch**: `main`

### Summary

新增全部/音频/视频服务端筛选，覆盖分页与命中队列；底栏移除媒体徽标；完成 0.81.0 实机验证、ADR-0075 与归档。

### Main Changes

- 新增 SearchMediaFilter、HTTP media 参数与 @okashi/search mediaKind 过滤。
- useSearch 自动重搜、命中队列 pager 继承筛选；Select 键盘回焦兜底。
- 底栏移除 MediaKindBadge；全屏/卡片保留；歌手前缀移除一并提交。

### Git Commits

| Hash | Message |
|------|---------|
| `b544de3` | feat(desktop): 搜词媒体筛选与底栏媒体徽标清理 |

### Testing

- [OK] pnpm test、check:renderer 634、check:search-recall、check:architecture、desktop build 全绿。
- [OK] 0.81.0 Electron 实机：筛选、分页、队列、键盘、暗色与最小窗口通过。

### Status

[OK] **Completed**


## Session 90: LRC 外链 YouTube 音源播放、秒播流式优化与官方专辑封面（v0.83.0）
<!-- trellis-session: v=2 fp=bcc1f8d21f016e38 -->

**Date**: 2026-11-26
**Task**: LRC 外链 YouTube 音源播放、秒播流式优化与官方专辑封面（v0.83.0）
**Branch**: `main`

### Summary

落地 ADR-0077 LRC [yt:...] 外链 YouTube 纯 JS 沙箱取流、YTMUSIC 直链+SABR 渐进边下边播与拖动进度条修复、官方 600x600 方形专辑封面解析及同名封面优先级修正；通过全仓门禁与 Electron 实机验证，并内化分级验证门禁规范到 AGENTS.md 与 project-verify。

### Git Commits

| Hash | Message |
|------|---------|
| `e6bd262` | feat(desktop): 支持 LRC 外链 YouTube 音源渐进流式播放与官方专辑封面（v0.83.0） |
| `33c3d26` | docs(agents): 内化分级验证门禁规范到 AGENTS 与 project-verify |

### Status

[OK] **Completed**


## Session 91: Lyrics Grammar Sidecar Schema v3 (ADR-0078)
<!-- trellis-session: v=2 fp=92057da42511eedb -->

**Date**: 2026-11-27
**Task**: Lyrics Grammar Sidecar Schema v3 (ADR-0078)
**Branch**: `main`

### Summary

Upgraded SakuraUta lyrics grammar sidecar to timestamp-free, content-only Schema v3 (ADR-0078), removed legacy v2 anchor write-back paths, aligned desktop reader/UI/tests and cross-repo fixtures with make-skills, and archived the three v3 tasks.

### Git Commits

| Hash | Message |
|------|---------|
| `48ab794` | feat(lyrics-grammar): upgrade sidecar contract to timestamp-free Schema v3 (ADR-0078) |

### Status

[OK] **Completed**


## Session 92: 全仓架构、依赖、质量与文档系统治理（v0.85.0）
<!-- trellis-session: v=2 fp=bd867a751386766d -->

**Date**: 2026-11-27
**Task**: 全仓架构、依赖、质量与文档系统治理（v0.85.0）
**Branch**: `main`

### Summary

完成全仓 4 阶段审计治理并升级至 0.85.0：清理冗余依赖与 fluent-ffmpeg/浏览器开发模式、收敛 4 项第二真相并完成零历史兼容收口、补齐桌面端单测与 CI 离线门禁网、同步全部文档/术语表/Trellis 规范/14 份 ADR 与 change-log，并通过 0.85.0 安装态打包冒烟测试。

### Git Commits

| Hash | Message |
|------|---------|
| `0a1afbc` | chore(audit): 全仓架构、依赖、质量与文档系统治理（v0.85.0） |

### Status

[OK] **Completed**


## Session 94: 实现 .suta 歌词学习包与顶层 audioSources 外链音源 (0.87.0)
<!-- trellis-session: v=2 fp=f3455ab4685181bd -->

**Date**: 2026-11-29
**Task**: 实现 .suta 歌词学习包与顶层 audioSources 外链音源 (0.87.0)
**Branch**: `main`

### Summary

跨仓实现 .suta 单文件歌词学习包容器（取代独立 .json Sidecar）及顶层 audioSources.youtube 结构化外链音源，完成 ADR-0079、核心/索引/桌面端/make-skills 全量门禁验证，并刷新本地 F:\Music\jp 19 份 .suta 学习包。

### Git Commits

| Hash | Message |
|------|---------|
| `549a231` | feat(suta): 引入 .suta 歌词学习包与顶层 audioSources 外链音源 (0.87.0) |

### Status

[OK] **Completed**


## Session 95: 多平台 .suta 网易云外链音源、默认隐藏在线歌单与 make-skills 升级
<!-- trellis-session: v=2 fp=f2196e82bbc64ff4 -->

**Date**: 2026-11-30
**Task**: 多平台 .suta 网易云外链音源、默认隐藏在线歌单与 make-skills 升级
**Branch**: `main`

### Summary

完成 ADR-0080 落地（0.88.0）：SakuraUta 全面退场独立 .lrc [yt:]，支持 .suta 多平台 netease+youtube 外链音源调度与缓存、按系统语言初始化默认首选音源、设置页收口外链与默认隐藏在线歌单；同步升级 make-skills 拒收 [yt:]、新增 --netease/--sources-file 与 sakurauta-netease-source-finder，并完成双档批量执行模式与全仓验证。

### Git Commits

| Hash | Message |
|------|---------|
| `ad64655` | feat(suta): 支持多平台 .suta 网易云外链音源与默认隐藏在线歌单 (0.88.0) |

### Status

[OK] **Completed**


## Session 96: 段落分词视图、GSAP 跨栏飞行动效与文件夹连播修复
<!-- trellis-session: v=2 fp=4f585efccef5cba5 -->

**Date**: 2026-12-02
**Task**: 段落分词视图、GSAP 跨栏飞行动效与文件夹连播修复
**Branch**: `main`

### Summary

新增全局播放面板常驻单行/段落分词切换与段落分词视图（词性下划线与高亮胶囊、整词汉字注音、逐词罗马音、全段统一右侧/下方翻译、当前句居中高亮、逐句 TTS 与试听、脚本感知气口停顿）；实现 GSAP 跨栏逐句飞行与阅读区高度/整段翻译过渡、非段落解析页签一键直达当前段落详情，以及播放面板左右菜单滑动高亮底块；修复文件夹路径或曲名含英文撇号时播完不自动切下一首的问题并发布 0.89.0。

### Git Commits

| Hash | Message |
|------|---------|
| `be37c6e` | fix(desktop): 修复含撇号路径歌曲播完不自动切下一首 |
| `30511c2` | feat(desktop): 新增段落分词视图、GSAP 跨栏飞行与菜单滑动动效 (0.89.0) |

### Status

[OK] **Completed**


## Session 97: 中韩完整学习面与 Lindera 7.2 升级 (0.90.0)
<!-- trellis-session: v=2 fp=42a046e0b140a6c2 -->

**Date**: 2026-12-02
**Task**: 中韩完整学习面与 Lindera 7.2 升级 (0.90.0)
**Branch**: `main`

### Summary

升级 lindera 7.2.0 与 v3 词典，开放中韩完整学习面（中文带调拼音注音、韩语词形归并与修订版罗马字、Yomitan 词典源语种隔离、四语 TTS/Anki/词频统计与召回），按可用性收拢歌词开关、重构右键菜单并规范词频工具栏排序。

### Git Commits

| Hash | Message |
|------|---------|
| `b63d234` | feat(nlp,desktop): 开放中韩完整学习面、升级 Lindera 7.2 与优化播放/词频交互 (0.90.0) |

### Status

[OK] **Completed**


## Session 98: 桌面端中英双语 i18n 运行时与全仓文案治理 (0.91.0)
<!-- trellis-session: v=2 fp=98b43ba858fc2060 -->

**Date**: 2026-12-03
**Task**: 桌面端中英双语 i18n 运行时与全仓文案治理 (0.91.0)
**Branch**: `main`

### Summary

完成 0.91.0 全仓文案治理（Phase 1）、Walküre 随机标语与设置页释义词典布局调整、桌面端 zh-CN/en 双语 i18n 运行时与后端结构化错误码（Phase 2）、修复 SelectItem 切换语言后选中态文案未同步刷新的根因 Bug，补充 ADR-0083 与 change-log/0.91.0.md，并归档 3 个 i18n 任务。

### Git Commits

| Hash | Message |
|------|---------|
| `5570fd6` | feat(desktop): 新增中英双语 i18n 运行时、全仓文案收敛与特制 Walküre 标语 (0.91.0) |

### Status

[OK] **Completed**


## Session 99: Schema v4 紧凑歌词学习包与全库迁移
<!-- trellis-session: v=2 fp=218733454ed7a7e8 -->

**Date**: 2026-12-04
**Task**: Schema v4 紧凑歌词学习包与全库迁移
**Branch**: `main`

### Summary

完成 SakuraUta 与 make-skills 的歌词学习包 Schema v4、双语 v2、半紧凑序列化、离线迁移和回归门禁；全库迁移 1,378 份合法文件，Python 与 App 验收全部通过，9 份既有异常保持原样。

### Main Changes

- SakuraUta 切换到 v4 语法契约、精确正文锚定和半紧凑 .suta 序列化。
- make-skills 落地 v4 Schema、v4lib、配套流水线、迁移工具、黄金向量和技能文档。

### Git Commits

| Hash | Message |
|------|---------|
| `767f0ab` | feat(lyrics): 升级紧凑歌词学习包至 Schema v4 (0.92.0) |
| `e578939` | feat(lyrics-grammar-sidecar): generate and migrate compact v4 bundles |

### Testing

- [OK] 生成器 selftest 31/31；全仓 pnpm test、typecheck、架构门禁、双仓语法门禁和桌面构建通过。
- [OK] 全库 1,378 份迁移后 Python 与 App 全量验收通过；9 份既有异常逐字节保留。

### Status

[OK] **Completed**


## Session 100: 分词面板单行与段落交互收口
<!-- trellis-session: v=2 fp=6444b2109b746dc2 -->

**Date**: 2026-12-05
**Task**: 分词面板单行与段落交互收口
**Branch**: `codex/tokenization-panel-redesign`

### Summary

重构单行与段落共享词元流、按需查词、底栏图标状态与显隐过渡，修复单句重播所有权、切歌清理和段落滚动居中；42 项分词测试、135 项索引器测试、corpus、typecheck、build 与 architecture 均通过。

### Git Commits

| Hash | Message |
|------|---------|
| `2671ee00d6104d6317923e430975dc15003377a0` | feat(desktop): 重构播放面板单行与段落分词交互 (0.93.0) |

### Status

[OK] **Completed**


## Session 101: 完成繁體中文介面與內容轉換 0.94.0
<!-- trellis-session: v=2 fp=7b3dd0a374a410dd -->

**Date**: 2026-12-06
**Task**: 完成繁體中文介面與內容轉換 0.94.0
**Branch**: `codex/traditional-chinese-support`

### Summary

完成 Batch A-D：三語 UI、獨立持久化與併發回滾、外置 LRC 與 SUTA V4 響應式繁中展示投影、OpenCC 離線資源與授權、專項與全量測試、Electron 初始/重啟/原生對話框/打包態實機驗證，並更新 ADR/spec/change-log。任務已歸檔。

### Git Commits

| Hash | Message |
|------|---------|
| `843d101` | feat(desktop): 新增繁體中文介面與內容轉換 (0.94.0) |

### Status

[OK] **Completed**


## Session 102: 修复桌面端休眠/锁屏唤醒白屏与崩溃自愈
<!-- trellis-session: v=2 fp=2502f19ef16ddf8e -->

**Date**: 2026-12-07
**Task**: 修复桌面端休眠/锁屏唤醒白屏与崩溃自愈
**Branch**: `main`

### Summary

新增主进程窗口恢复策略、诊断日志、powerMonitor/GPU 巡检、超限/假死三语原生弹窗与单测，发布 0.94.2。

### Git Commits

| Hash | Message |
|------|---------|
| `1e3f5dd` | fix(desktop): 修复休眠或锁屏唤醒后白屏并补齐主进程崩溃自愈 (0.94.2) |

### Status

[OK] **Completed**


## Session 103: 0.95.0 Portable workspace, multi-root audio, VTT subtitles & library UX
<!-- trellis-session: v=2 fp=5ce0b121f21bf4a5 -->

**Date**: 2026-12-07
**Task**: 0.95.0 Portable workspace, multi-root audio, VTT subtitles & library UX
**Branch**: `main`

### Summary

Implemented portable Windows data layout and empty library roots (ADR-0085), multi-root audio identity and VTT/audio subtitle pairing (ADR-0086), word stats excludeRemote fix, incremental index progress banner, debounced auto-save with removal confirmation dialog, startup reconciliation, and bright red destructive token.

### Git Commits

| Hash | Message |
|------|---------|
| `ead694b` | feat(desktop): 便携安装目录、空目录配置、多根音频与 VTT 字幕及媒体库体验升级 (0.95.0) |

### Status

[OK] **Completed**


## Session 104: 首次启动直达设置与随包 IPADIC
<!-- trellis-session: v=2 fp=d336fde4817ed14c -->

**Date**: 2026-12-11
**Task**: 首次启动直达设置与随包 IPADIC
**Branch**: `main`

### Summary

全新工作区直达设置媒体库，按系统语言初始化并默认亮色。随包提供最小日语词典 IPADIC，词典管理和媒体目录统一在设置页。清理独立首屏遗留，完成桌面与打包态验证。

### Git Commits

| Hash | Message |
|------|---------|
| `9968f23` | feat(desktop): 首次启动直达设置并随包提供只读 IPADIC (ADR-0089) |
| `17e9cd8` | fix(desktop): 增量索引结束后接续后台富化链 |
| `72bccec` | test(desktop): 串行化桌面测试并覆盖系统语言与首启路由 |
| `f42af08` | docs(project): 更新系统语言、首启路由与词典契约 |

### Status

[OK] **Completed**


## Session 105: Anki 制卡链路完善与硬伤修复
<!-- trellis-session: v=2 fp=95cf1604da9f6105 -->

**Date**: 2026-12-17
**Task**: Anki 制卡链路完善与硬伤修复
**Branch**: `codex/anki-lyric-export`

### Summary

完成 Anki 逐句/段落导出、英文空格与多行 ; 分隔、命中行高亮、本地视频截图、词典形单词发音与独立释义、外链未缓存纯文本卡、去重失败保护、HTML 转义及四语契约/回归；归档 12-17-anki-export-video-still。

### Git Commits

| Hash | Message |
|------|---------|
| `4449fdd82a3e6e6719b96521b0cd011062f0f658` | feat(anki): complete paragraph, media, and vocabulary export |

### Status

[OK] **Completed**
