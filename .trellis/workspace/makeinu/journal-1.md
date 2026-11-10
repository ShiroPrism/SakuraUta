# Journal - makeinu (Part 1)

> AI development session journal
> Started: 2026-08-09

---



## Session 1: 多文件夹音乐库重构 + 播放延迟优化 + LRC解析修复

**Date**: 2026-08-09
**Task**: 多文件夹音乐库重构 + 播放延迟优化 + LRC解析修复
**Branch**: `main`

### Summary

Phase A-D: indexer/cli/main-dev/settingsHandlers 多目录扫描+settings.json持久化+watcher多文件夹; SettingsPanel/useSettings/App.vue 多文件夹UI+localStorage迁移; fileResolver持久化DB连接+路径缓存; handleSongMetadata懒缓存到song_state; fetchSongLines提前并行; lyric-parser修复\r换行LRC解析为0行bug

### Git Commits

| Hash | Message |
|------|---------|
| `7d01682` | (see git log) |
| `0cfb539` | (see git log) |

### Status

[OK] **Completed**

---

## Session 2: 在线音乐平台 Provider 集成（后端）

**Date**: 2026-08-09
**Task**: 08-09-online-music-providers
**Branch**: `main`

### Summary

参考 listen1 开源实现，新建 `packages/online-music` 能力层，集成 netease/qq/kuwo/migu 四平台的搜索/歌单广场/榜单/播放URL/歌词。统一 Promise 化 `MusicProvider` 契约；netease weapi/eapi 用 node:crypto+BigInt 复刻（零新增依赖）；kuwo token+Secret 头；migu 无签名端点+播放降档；qq vkey 128k。自动换源（kuwo→qq→migu 撞库）默认开启；内存 cookie jar / LRU / URL TTL / 曲目备忘录；在线歌词 lyric-parser 时间轴 + jp-nlp 实时注音罗马音（不落库）。后端独立路由族 `/api/online/*`（onlineHandlers.ts + main-dev.ts 接线），CLI `online search/url/lyric/playlist` 子命令族。在线曲目不入索引、不落库，本地搜索零改动。

四平台真实网络冒烟全通过（netease 320k / kuwo / migu / qq-smartbox），VIP/版权正确置灰走换源。33 单测全绿，全仓 typecheck/test/desktop build 全绿，本地搜索基线无回归。

### 决策记录

- ADR-0012 已成文（含三轮 grill-with-docs 拷问决策）
- glossary 新增"在线音乐集成"节（7 术语）
- change-log/0.10.0.md；全仓版本 0.9.3 → 0.10.0

### Status

[OK] **Completed**（代码未提交，待用户确认）


## Session 2: Okashi 桌面端 UI 重构原型框架收尾

**Date**: 2026-08-19
**Task**: Okashi 桌面端 UI 重构原型框架收尾
**Branch**: `main`

### Summary

完成桌面端 Spotify/Apple Music 风格三栏 UI 重构原型：安装 shadcn-vue（new-york）并接入 Tailwind CSS v4 与 @lucide/vue；新增 SidebarNav、BottomPlayerBar、多视图路由、单词统计、五十音、导入等视图与组合式函数；修复 defineEmits 语法、未使用变量与 .tmp-esm-test lint 报错；通过 pnpm lint、typecheck、build；版本号提至 0.10.0。

### Git Commits

| Hash | Message |
|------|---------|
| `16bc6d7` | (see git log) |

### Status

[OK] **Completed**


## Session 3: 播放器 UI 修复：歌词跟随、正在播放覆盖层、页面标题 (0.10.1)

**Date**: 2026-08-23
**Task**: 播放器 UI 修复：歌词跟随、正在播放覆盖层、页面标题 (0.10.1)
**Branch**: `main`

### Summary

修复三个 0.10.0 遗留 bug：(1) 搜词页歌词不随播放滚动——根因是 v-for 内联函数 ref 失效、Electron 渲染进程忽略 smooth scrollTo 且 requestAnimationFrame 从不触发，新增 setTimeout 驱动的 smoothScroll 工具并重排容器 ref；(2) 正在播放覆盖层分词可见性改为受控 leftTab、动画改 CSS keyframes 状态机、播放栏 Teleport z-50 压住覆盖层；(3) 移除全部 PageHeader，标题栏中间显示页面标题。平台限制沉淀到 frontend/quality-guidelines.md。

### Git Commits

| Hash | Message |
|------|---------|
| `c2c389d` | (see git log) |

### Status

[OK] **Completed**


## Session 4: 设计系统克制化 + 播放栏补全 + 播放队列面板（0.11.0）

**Date**: 2026-08-28
**Task**: 设计系统克制化 + 播放栏补全 + 播放队列面板（0.11.0）
**Branch**: `main`

### Summary

父任务+三子任务落地：按克制化原则重写 DESIGN.md 与 --ok-* 主题（去装饰渐变/光斑，WCAG AA，ADR-0012）；恢复底栏倍速/音量控件并修复 0.10.2 引入的样式异常；新增播放队列右侧滑出面板（队列自有化、条目移除与索引修正、三种关闭路径）。CDP 实测回归通过，变更日志 0.11.0 完成。

### Git Commits

| Hash | Message |
|------|---------|
| `6b078ec` | (see git log) |
| `abe612a` | (see git log) |
| `47bd9df` | (see git log) |
| `685839e` | (see git log) |

### Status

[OK] **Completed**


## Session 5: 歌词统计功能——真实词频 + 词性/罗马音列 + 点击跳转搜词（0.12.0）

**Date**: 2026-08-28
**Task**: 歌词统计功能：真实词频 + 词性/罗马音列 + 点击跳转搜词
**Branch**: `main`

### Summary

把只有 mock UI 的歌词统计页接到真实数据：`SqliteSearchService.wordStats()` 聚合 `lyric_tokens`（实词口径、base_form 归并、众数读音/词性，ADR-0013），新增 `/api/word-stats` 端点与 `word-stats` IPC 通道（三端点同步），前端双范围（整个曲库/当前播放列表，后者取运行时播放队列去重 songIds）+ 词性筛选 + 每页 200 加载更多，点击单词 `runSearchFromHistory` 直达搜词。无 schema 变更、不需要 rebuild。调试发现并修复原型遗留隐性 bug：`App.vue` 用连字符形式 `@update-scope` 监听组件冒号形式 `emit('update:scope')`，Vue 3 不做该方向回退导致下拉一直无效。CDP 实测回归：筛选切换总数 202885/14180 → 69136/3335、空队列空态、点击跳转与历史写入、返回状态保留、可愛い/痛い 搜索回归均通过；typecheck（7 项目）/ 全部测试（含 5 个新增）/ desktop build 全绿。

### Git Commits

| Hash | Message |
|------|---------|
| `07da718` | (see git log) |

### Status

[OK] **Completed**


## Session 6: 歌词统计修正——JMdict 原型读音 + 列序调整 + 词典查看/搜词列（0.12.1）

**Date**: 2026-08-28
**Task**: 歌词统计修正：JMdict 原型读音修复 + 列序调整 + 词典查看/搜词列
**Branch**: `main`

### Summary

修复 0.12.0 变形词读音错误：众数读音常来自活用形表层（知る：知ら 335 > 知る 63 → しら）。`SqliteSearchService` 新增 JMdict 读音索引（懒加载全表流式遍历，多值单元格 ' | ' 拆分，众数在候选中保留、否则取词典首候选、无匹配保留、词典缺失失败开放；留存 ~36MB）。列调整：读音→平假名、罗马音移到词性前、末列新增搜词图标列；行点击改为复用 WordDetailPopup + /api/word-detail 的词典弹窗，原跳转搜词移到搜词列（@click.stop）。CDP 实测：知る→しる/行く→いく/見る→みる/君→きみ保留/てる 保留；弹窗开关、搜词跳转、筛选/加载更多/搜索回归全部通过；61 测试与 7 项目 typecheck、desktop build 全绿。

### Git Commits

| Hash | Message |
|------|---------|
| `6288c07` | (see git log) |

### Status

[OK] **Completed**

---

## Session 7: UI 视觉重构——CureIdol Pink 品牌色系统与中性深色底（0.13.0）

**Date**: 2026-08-28
**Task**: 父任务 08-28-ui-brand-color-system + 子任务 A/B/C/D（全部归档）
**Branch**: `main`

### Summary

按用户品牌决策把 0.11.0「紫夜自习室」反转为「中性深色音乐播放器 + CureIdol Pink」：#ED2D7A 成为唯一品牌色（填充锁定原值，文本语义用提亮变体保 AA），中性锌色板取代紫底，中性高对比 CTA 退役并入品牌。ADR-0014 取代/修订 ADR-0012 决策 1-2（保留无渐变/AA/8px/动效三档）。四阶段：A 契约修订 + --ok-accent*→--ok-brand* 全库改名（106 处）+ globals.css 对齐；B 外壳侧栏导航六状态；C 播放键/进度条/当前行品牌落位（顺带修复条件类级联失效）；D shadcn 原语状态补齐 + 页面收尾 + 全局兜底焦点环。DESIGN.md §8 对比度 37 组实测回填全达标。CDP 自动化回归：播放 50/50、歌词联动 21/21、六状态实测、双模式全视图截图。红线全过：品牌实心填充全应用仅 5 处。

### Git Commits

| Hash | Message |
|------|---------|
| `a906276` | feat(desktop): 品牌色系统重建——中性锌底 + CureIdol Pink #ED2D7A |
| `1fc78e8` | feat(desktop): 外壳与侧栏接入新品牌色系统——导航六状态补齐 |
| `ac45639` | feat(desktop): 歌曲列表与播放栏品牌色落位——播放键六状态、当前行仅标题染色 |
| `466cd4b` | feat(desktop): 基础组件状态补齐与页面收尾——品牌色重构完成 (0.13.0) |
| `c022b33` | docs: 0.13.0 变更日志——CureIdol Pink 品牌色系统与中性深色底 |

### Notes

- 两处对用户基准值的推导修正（均按其「可读性优先」条款）：三级文本 #71717A→#8F8F98（原值 3.6:1 不达 AA）；默认边框取最弱档 #27272A（避免全卡片明显边框）。
- 遗留人工项：歌词字号抖动、真实右键体感、进度拖动手感、有翻译数据歌曲的互斥展示；设置页两个「应用」强调按钮按严口径是否降级由设计师裁定。
- 验证教训：重复启动第二实例会因端口/用户目录冲突半死，停止时可能连带清理既有实例——已写入项目记忆。

### Status

[OK] **Completed**


## Session 5: 侧边栏收起展开与顶部菜单栏重构 (0.14.0)

**Date**: 2026-08-30
**Task**: 侧边栏收起展开与顶部菜单栏重构 (0.14.0)
**Branch**: `main`

### Summary

侧边栏提升为全窗口高度并支持收起/展开（71px/220px，localStorage 持久化），顶部菜单栏缩减到内容区且标题居中，切换入口置于菜单栏左侧。收起动画文字经 max-width 渐进遮盖，图标全程零位移、两态内边距一致（各 13px）。全程用 Playwright Electron 实测 DOM 坐标验证。附带修复 .gitignore 的 .*/ 规则，.trellis/ 归档与日志纳入版本控制。

### Git Commits

| Hash | Message |
|------|---------|
| `6f7f13a` | (see git log) |

### Status

[OK] **Completed**


## Session 6: 歌曲库全量虚拟列表重构

**Date**: 2026-08-31
**Task**: 歌曲库全量虚拟列表重构
**Branch**: `main`

### Summary

重构歌曲库为全量数据载荷与虚拟化列表，补齐批量元数据、总大小、当前播放定位、表格对齐与排序菜单连续选择；修复 Electron 开发态 IPv4 Vite 监听。

### Git Commits

| Hash | Message |
|------|---------|
| `a808db9` | (see git log) |

### Status

[OK] **Completed**


## Session 7: 五十音页面真实数据改造

**Date**: 2026-09-01
**Task**: 09-01-gojuuon-real-data
**Branch**: `main`

### Summary

五十音页面从 mock 原型改造为真实功能：左图（平假名/片假名/对照三模式）右词（读音开头/包含匹配、罗马音排序、每组 50 条分页加载），单开手风琴惰性加载歌词句并复用影子播放做局部单句播放（增量扩展暂停/继续，不破坏既有语义）；移除旧「X 开头的单词」子页面。附带修复 .gitignore 未锚定 `data/` 误伤 renderer/data 源码目录（mockData.ts 首次入库），新增领域术语表 CONTEXT.md。

### Git Commits

| Hash | Message |
|------|---------|
| `4a7c555` | (see git log) |
| `5e90e8a` | (see git log) |

### Status

[OK] **Completed**


## Session 7: indexer 两阶段扫描重构（ADR-0016）

**Date**: 2026-09-12
**Task**: indexer 两阶段扫描重构（ADR-0016）
**Branch**: `main`

### Summary

基于 SPlayer-Next scanner 模型重构 indexer 扫描链路：新增 scanner.ts（串行遍历+根去重+受限 stat 池），index/rebuild 增加不可用目录删除豁免，audio 增量判据加 size，scanConcurrency/processConcurrency 分职；18 测试全绿，真实 F 盘掉线场景实测无误删。

### Git Commits

(No commits - planning session)

### Status

[OK] **Completed**


## Session 8: 查询路径串行化与曲库自动刷新（ADR-0016 第三轮）

**Date**: 2026-09-12
**Task**: 查询路径串行化与曲库自动刷新（ADR-0016 第三轮）
**Branch**: `main`

### Summary

修复歌曲库刷新掉盘：/api/songs 秒回+后台串行 metadata 补全、runExclusivePerDrive 每驱动器互斥（封面+metadata 共享队列）、cover-file max-age 缓存、libraryEvents IPC 自动刷新链路。实测 63ms 秒回、1356 首补全全程盘在线、fetch 计数器验证无操作自动刷新。

### Git Commits

(No commits - planning session)

### Status

[OK] **Completed**


## Session 9: 新增 Lindera 分词调试页（0.19.0）

**Date**: 2026-09-14
**Task**: 新增 Lindera 分词调试页（0.19.0）
**Branch**: `main`

### Summary

侧栏新增「分词」页：手动粘贴文本 → 实时调用 @okashi/jp-nlp（Lindera）分词，以「分かち書き」词块流与「词表」双视图展示，可点击查词典、复制 JSON。新增 POST /api/tokenize；抽出 token 展示判定与词典弹窗的共用实现；零副作用（不写库、不推进曲库版本）。

### Main Changes

- 新增 POST /api/tokenize：服务端切行后单次 analyzeBatch；行语种取该行首个 token 的 lang 而不重算 detectLanguage；罗马音在主进程算；错误契约为 20 万字符上限 413 / text 非字符串 400 / 非法 JSON 400
- 新增 views/TokenizerView.vue、composables/useTokenizer.ts、components/tokenizer/{TokenLineFlow,TokenTable}.vue、shared/types/tokenize.ts，以及侧栏入口（ViewId=tokenize）
- 默认直出引擎原始输出（含 記号/補助記号/空白/unknown），过滤降级为默认关闭的开关；调试页可见 token 是播放面板的超集（ADR-0019）
- 受控重构：renderer/utils/tokenDisplay.ts（播放面板改用，消除内联的第二份判定）；renderer/composables/useWordDetailPopup.ts（useTokenization 内部改用，对外字段名不变，点词块暂停播放语义保留）；main/handlers/httpBody.ts（合并 settingsHandlers 与 dictionaryHandlers 里两份逐字相同的 parseJsonBody）
- TokenDetail 新增可选 lang；文档：docs/adr/0019-tokenizer-debug-page.md、change-log/0.19.0.md、CONTEXT.md 三个词条、apps/desktop/AGENTS.md 回归项

### Git Commits

| Hash | Message |
|------|---------|
| `2f7ac57` | (see git log) |

### Testing

- [OK] playwright-electron 接管 dev 实例跑完 18 条验收：多行与空行行号对齐、纯符号行显示「该行无 token」、语种徽标 ja/en/zh、隐藏符号开关、点词块与表格行弹出词典、复制 JSON、Ctrl+Enter 提交
- [OK] 回归：播放面板分词卡片渲染 + 点卡片弹词典（含暂停播放、切歌关闭弹窗）；歌词统计页 200 行渲染 + 行点击查词
- [OK] 搜索矩阵 可愛い/かわいい/痛い/押し寄せる/仕込む/騙す/だます 与 梦→夢、铁/鐵→鉄、愛/風 全过；pnpm --filter @okashi/desktop build 通过
- [OK] 副作用 A/B：连续 15 次 tokenize 前后 song_state/song_lyrics/lyric_tokens 行数不变，/api/library-revision 恒为 0
- [OK] 运行期抓到并修掉两处：TokenLineFlow.vue 相对导入写错一级（tsc 不检查 .vue，类型检查放行、运行时 500）；剪贴板在窗口无焦点时抛 NotAllowedError，已加 execCommand 兜底

### Status

[OK] **Completed**

### Next Steps

- 重启应用后复核「非法 JSON 返回 400」——该处主进程改动提交时尚未重启生效
- 遗留债：useWordStats.ts 仍是 /api/word-detail 的第二份实现，可另开任务迁移到 useWordDetailPopup


## Session 10: 分词词典配置落地（0.20.0）与 git 历史复原

**Date**: 2026-09-14
**Task**: 分词词典配置落地（0.20.0）与 git 历史复原
**Branch**: `main`

### Summary

完成 0.20.0 分词词典配置：设置页日语四选（IPADIC/NEologd/UniDic/SudachiDict，SudachiDict 因绑定 5.x 禁用）、官方 Releases 下载（进度+sha256+原子落盘）、schema-driven 字段映射（补 ADR-0008，IPADIC 零回归由等价性测试锁定）、形状詞 计入实词口径、ja/effectiveJa 双值防查询与索引错配、line_token_cache 键升 v8、调试页词典试跑（零副作用）。期间发生 git gc 事故（stash 被 SIGTERM 打断炸掉 refs+松散对象）：经远端 HTTPS fetch 恢复 9 个提交，其余 4 个按 reflog+change-log/ADR 重建（内容经 WorkBuddy file-history 快照哈希/重放校验，字节级恢复；0.19.0 统计 23 files +1296/−131 与日志记录一致）。已设 gc.auto 0。

### Git Commits

| Hash | Message |
|------|---------|
| `b31b068` | (see git log) |
| `2973cb0` | (see git log) |

### Status

[OK] **Completed**


## Session 11: 搜索命中上下文与播放上下文分离（ADR-0023 / 0.23.0）

**Date**: 2026-09-16
**Task**: 搜索命中上下文与播放上下文分离（ADR-0023 / 0.23.0）
**Branch**: `main`

### Summary

把搜索页右栏从「跟随全局播放的实时歌词」改为「由选中搜索命中驱动的静态上下文」，右栏完整复用 LyricsMetadataPanel（定位+高亮命中句）；「全局播放」下移到每个搜索结果条目并自动打开全屏学习面板；修掉点击播放卡住与右栏定位不稳两个缺陷。

### Main Changes

- SearchView 删除 5 项播放派生投影，右栏只由选中命中+结果集驱动；实测播放推进 8s 搜索页内容逐字不变
- 右栏复用 LyricsMetadataPanel（新增可选 selectedEntryTime/selectedEntryLabel），删右栏标题条与 HitContextPanel 方案
- 「全局播放」下移到搜索结果条目：装队列→落游标→定位播放→记最近播放→自动打开全屏面板
- useSongLyrics / useLyricsMetadata 改造为 songId 键缓存；展示行构造、罗马音查表、音频 URL、DisplayLyricLine 各收敛为单一来源
- useShadowReading 播放目标改必填 songId；引入 playbackGeneration 世代号消除 play() 竞态
- LyricsMetadataPanel 定位改有界重试 + 打断飞行动画 + 只在定位目标变化时重置手动滚动意图
- 删除 SimpleLyricsPanel.vue 与 useSearch.onSearchCompleted；不新增第三套歌词状态

### Git Commits

| Hash | Message |
|------|---------|
| `0cc228c` | (see git log) |

### Testing

- [OK] pnpm typecheck 0 error；pnpm test 6 包 fail=0；pnpm --filter @okashi/desktop build 通过
- [OK] dev 态 + CDP 实机逐条核对 AC1–AC34：试听 0 次 play 拒绝、极限连点收敛到最后一次命中、定位精确居中、手动滚动不被拽回、搜索页不跟随播放

### Status

[OK] **Completed**

### Next Steps

- 遗留：/api/line-tokens 在 pinned/影子时间不落在 song_lyrics.timestamp ±0.05s 时返回 404（既有缺陷，未修）
- 遗留：useLyricsMetadata 缓存未挂曲库版本（ADR-0018 要求 songId 键派生缓存订阅 useLibraryRevision）
- 遗留：useWordStats.ts 自带第二份词详情弹窗状态与取数


## Session 12: 全屏播放面板左栏换播放队列 + 歌级播放入口与滚动纪律 + playResult 世代号修复（0.27.0）

**Date**: 2026-09-18
**Task**: 全屏播放面板左栏换播放队列 + 歌级播放入口与滚动纪律 + playResult 世代号修复（0.27.0）
**Branch**: `main`

### Summary

面板左栏「专辑图」→「播放队列」：队列按歌分组、卡片复用搜索结果单点实现（SongHitsCard），面板内点行=从该行播到曲末；新增歌级播放按钮 ▶（两处，从 0 秒起播，搜索页顺带装队列）；列表滚动纪律改为「只有非用户在列表内点击的触发才滚动居中」；修 useAudioPlayer.playResult 缺世代号导致的陈旧写回与假错误。文档：ADR-0024/0025、CONTEXT.md 词条、DESIGN.md §7/§11、frontend spec invariants、change-log 0.27.0。

### Git Commits

| Hash | Message |
|------|---------|
| `3352b38` | (see git log) |

### Status

[OK] **Completed**


## Session 13: 图标依赖统一：lucide-vue-next → @lucide/vue（0.28.0）

**Date**: 2026-09-18
**Task**: 图标依赖统一：lucide-vue-next → @lucide/vue（0.28.0）
**Branch**: `main`

### Summary

用户原始诉求方向是反的：实测 `lucide-vue-next@1.0.0` 被官方标记 deprecated 且 v1 文档写明它被改名为 @lucide/vue，经用户确认改为反向迁移。31 个 renderer 文件换 import 来源；4 组符号改 canonical 名（Home→House、Loader2→LoaderCircle、Filter→Funnel、BarChart3→ChartColumn，两包图标本体相同故零视觉变化）；types/ui.ts 的 LucideIcon 只换包名；移除旧包依赖（lockfile 0 增/13 删，仅涉及该包），@lucide/vue 按用户决定锁 ^1.32.0 不升到 1.47.0（升级会额外重绘 Table2/VolumeX，另开任务）。验证：typecheck/lint/test/build 全绿，产物 1,210,002→1,212,341 B(+0.19%)、旧包字样 0 次；因 AGENTS.md 要求的 outputs/verify-app-shell.mjs 仓库内不存在，改用浏览器连 5173 逐页采集实际渲染的 svg.lucide 类名做冒烟。规划期自判「新包未导出 LucideIcon」被实现子代理以 tsc 探针证伪（错因：export\{ 正则匹配不到 export type {），prd/design/research 已同步改正。遗留：升级 1.47.x 需重跑几何比对；ui/dialog 与 ui/dropdown-menu 共 5 个组件在全 renderer 零引用方（死代码，未处理）。

### Git Commits

| Hash | Message |
|------|---------|
| `703cd46` | (see git log) |

### Status

[OK] **Completed**


## Session 14: ASS/SRT 字幕解析与视频播放支持（0.29.0）

**Date**: 2026-09-19
**Task**: ASS/SRT 字幕解析与视频播放支持（0.29.0）
**Branch**: `main`

### Summary

新增 ASS/SRT 字幕解析入库与视频播放：媒体模型泛化（media_kind + video: 命名空间）、视频目录扫描与字幕配对、/api/video-file Range 端点与 useVideoPlayer 内置播放器（四路互斥）、VideoPlaybackPanel 上视频下字幕与媒体类型徽标；视频直放不转码（实测 Electron 42 能解 HEVC mkv）。真数据 12 集入库（4361 行、22432 token 全 ja、零丢行），门禁全绿。新增 ADR-0027/0028/0029。

### Git Commits

| Hash | Message |
|------|---------|
| `7e9341e` | (see git log) |
| `5caaffc` | (see git log) |
| `40699bf` | (see git log) |
| `efdb98d` | (see git log) |

### Status

[OK] **Completed**


## Session 15: 视频命名债审计 + 批次 A：命名规范落地与零 schema 收敛

**Date**: 2026-09-19
**Task**: 视频命名债审计 + 批次 A：命名规范落地与零 schema 收敛
**Branch**: `main`

### Summary

审计 0.29.0 视频功能的命名技术债（10 条），推翻「SQLite 改名要重建」这一错误前提（实测 3.53.4 的 RENAME COLUMN 保留数据、自动改写依赖视图/索引）；产出 ADR-0030（9 条索引库命名规范 + 目标名总表 + 探测式迁移设计）与两批次计划，并建 Trellis 任务树（父 index-schema-naming + 批次 A/B）。批次 A 已完成并合入：MEDIA_KINDS 成为媒体类型唯一真源、StatJob.kind→jobKind 消歧、readSongStates 抽 resolveMediaKind（非法值兜底+告警一次）、ADR-0027 加分叉说明、AGENTS.md 纠正改名能力、glossary 标失效；零 schema 变更，门禁全绿，测试 186·181 pass·0 fail，实证脚本在真实数据上跑通 scanLibrary 与 media_kind 取值域。

### Git Commits

| Hash | Message |
|------|---------|
| `122e0df` | (see git log) |
| `840386f` | (see git log) |

### Status

[OK] **Completed**


## Session 16: 批次 B：schema 标识符改名与幂等迁移（0.30.0）

**Date**: 2026-09-19
**Task**: 批次 B：schema 标识符改名与幂等迁移（0.30.0）
**Branch**: `main`

### Summary

按 ADR-0030 完成批次 B：song_state 四列改名（lrc_path/audio_path→text_path/media_path 及两个 mtime）、subtitle_source→song_subtitles（video_song_id/path→song_id/subtitle_path）、TS 全链路换名。迁移做成单点实现放 @okashi/core（schema-migration.ts，结构化类型避免 core 依赖 better-sqlite3），三层落点=写路径权威点 indexer.ensureSchema 第一行 + 读路径自愈点 songLibraryService.ensureSongStateSchema + 只读双名兜底 resolveIndexColumn；硬约束是迁移必须在任何 CREATE TABLE IF NOT EXISTS 之前（否则新表先建成空表、旧数据被留下），已有专门测试覆盖。新增 schema-identifiers.test.ts 5 用例；191 tests·186 pass·0 fail。MCP 接入运行中的 dev 实例实测 M1–M5 全过：真库由读路径自愈点迁移、未触发重建、逐表行数与基线一致；点命中行起播（2.8s 内 currentTime +2.82s、error null、1920×1080）、全局播放右栏整体替换、四路互斥成立、底栏进度跟随、全页无 video: 前缀、字幕当前行跟随（341 行中恰好一行 opacity:1/font-size:32px，与库中 timestamp≤t 的最大一行完全对应）、console 0 errors、integrity_check ok。另查明启动报 EADDRINUSE 3001 是多 dev 实例叠加的端口冲突（与本次改动无关），仓库自带 pnpm dev:desktop:clean 可解。产出 change-log/0.30.0.md（含升级注意：回滚不能只 git revert）。

### Git Commits

| Hash | Message |
|------|---------|
| `e7e0b28` | (see git log) |
| `9957957` | (see git log) |

### Status

[OK] **Completed**


## Session 17: 视频播放接入底栏输出设置（音量/倍速，0.30.1）

**Date**: 2026-09-19
**Task**: 视频播放接入底栏输出设置（音量/倍速，0.30.1）
**Branch**: `main`

### Summary

底栏音量/倍速对视频无效的根因不是绑定失效，而是控制面从未接上第四路：这两个值归 useAudioPlayer，四个写入点只写隐藏的 audio 元素，useVideoPlayer 无对应状态。按 ADR-0031 把 video 当作被同一份 ref 扇出的第四个媒体实例（与两路影子实例同形）：新增两个必填 Ref 注入 + 三个落值点（watcher / attachVideoElement 回填 / loadedmetadata 重断言），其中 attach 回填不可省（视频有两个宿主，开关全屏面板会销毁并新建元素）。实机验过两种宿主、宿主切换回填、音频侧无回归与四路互斥，门禁两次通过，纯 renderer 无需重建索引。顺带定性一条差点误判的控制台噪声：Maximum recursive updates in VideoPlaybackPanel 与 Invalid watch source undefined at App 是同一次 HMR 混合态的产物（Vite 已推新 useVideoPlayer.js，浏览器里还是旧 App.vue），重载后同路径 0 条复现。

### Main Changes

- useVideoPlayer.ts：UseVideoPlayerOptions 新增必填 volume / playbackRate（Ref<number>）、applyOutputSettings、三个落值点与 ref(1)/ref(1) 兜底
- App.vue：装配处传 audio.volume / audio.playbackRate，与两路影子同形；底栏绑定、PlayerControls 与音频写入路径一行未改
- 文档：ADR-0031、change-log/0.30.1.md、CONTEXT.md 两条词条（当前媒体 / 输出设置）、AGENTS.md 一条验证要求

### Git Commits

| Hash | Message |
|------|---------|
| `fadb7c0` | (see git log) |

### Testing

- [OK] pnpm --filter @okashi/desktop build 两次通过（tsc --noEmit + 2593 modules，两次产物 hash 一致）
- [OK] CDP 实机：新挂载 video 的 volume=0.2（元素默认 1.0，该数字即 attach 回填生效的证据）；拖滑杆 0.2→0.55→0.28、倍速 1.5→0.7→0.6→1.9 逐次同步；滚轮路径同步；宿主切换后 0.28/0.9 → 音频会话改 0.6 后切回 0.6/0.9；音频侧回归正常；四路互斥 playing 元素数=1

### Status

[OK] **Completed**

### Next Steps

- 视频首次播放沿用音频那份输出设置（音量默认 0.2，该默认值在本仓无文档解释）→ 视频初始偏轻；若要上调是同时影响音频的独立决策
- 输出设置仍不持久化（与音频侧现状一致）


## Session 18: 视频命中行单句试听（字幕结束时间落库）+ 按钮改名 + 移除视频面板次级入口（0.31.0）

**Date**: 2026-09-20
**Task**: 视频命中行单句试听（字幕结束时间落库）+ 按钮改名 + 移除视频面板次级入口（0.31.0）
**Branch**: `main`

### Summary

视频命中行点行改为只播一句（previewVideoLine + 句尾边界生命周期），地基是字幕自带结束时间落库（song_lyrics.end_sec → /api/song-lines endTime）；命中条目按钮「全局播放」→「入队播放」；删除视频面板「在全屏播放面板中打开」。新增 ADR-0032 与 change-log 0.31.0。门禁全绿 + 实机（用户实例 CDP）AC2–AC9 全部通过。

### Git Commits

| Hash | Message |
|------|---------|
| `7c48e9d` | (see git log) |

### Status

[OK] **Completed**


## Session 19: 视频面板译文开关与正文禁选、分词面板罗马音/译文口径与卡片显隐、字幕跟随修复

**Date**: 2026-09-20
**Task**: 视频面板译文开关与正文禁选、分词面板罗马音/译文口径与卡片显隐、字幕跟随修复
**Branch**: `main`

### Summary

五项功能 + 两个 bug 修复，同一批提交（0.32.0，ADR-0033）。① 视频字幕面板新增独立「翻译」开关（showSubtitleTranslation，默认显示，刻意不共享音频侧 showLyricTranslation）；② 滚动歌词/视频字幕正文禁选禁复制（只落滚动容器 select-none，元信息页签与视频报错块用 select-text 保全）；③ 分词面板句级罗马音改按分词（jp-nlp 新增 buildPerTokenRomajiText），滚动歌词保持逐假名单位；④ 修复视频条目分词面板无译文（根因：译文轨按 ADR-0029 §4 不入库，handleLineTokens 却从库里找 —— 改走展示层读原字幕文件）；⑤ 分词面板「当前行卡片」改居中文本控件 + grid-template-rows 折叠动效（DESIGN.md §6 新增动效例外 2）。两个 bug：⑥ 视频条目分词面板译文缺失（同上④）；⑦ 字幕列表被手动滚动后自动跟随永久失效（无时限 isFollowingSuppressed → 850ms 稳定窗 + 窗口后按 follow && (isPlaying || 窗内当前行变过) 回中）。实证：门禁全绿（core 15 / jp-nlp 78 / lyric-parser 30 / dictionary 15 / search 16 / indexer 46，fail 0）；用户实机实例经 CDP 完成 AC1–AC15 全量回归（含三轮滚动回中 Δ=0、连续拖动 1.8s 不被打断、暂停态 seek 补回中、搜索页静态面不追播），控制台零 error/warning。无需重建索引。

### Git Commits

| Hash | Message |
|------|---------|
| `efcc491` | (see git log) |

### Status

[OK] **Completed**


## Session 20: 视频外挂字幕复合语言后缀 scjp/tcjp 配对修复

**Date**: 2026-09-21
**Task**: 视频外挂字幕复合语言后缀 scjp/tcjp 配对修复
**Branch**: `main`

### Summary

修复 scanner.ts 字幕配对的后缀判定：从「枚举白名单」改为「末位 token 可由原子码完全切分」（最长优先+回溯），仍只剥一层；首选排序由标量改为向量（ja > scjp > tcjp > chs > cht > 无后缀 > eng）。真实目录验收 11 集条目/22 份字幕，旧行为对拍 4 项 FAIL。无 schema 迁移，需重建索引。另记录：提交时 lint-staged 失败导致 63 个已跟踪文件被删（已从 index 恢复）+ 15 个未跟踪文件永久丢失。

### Git Commits

| Hash | Message |
|------|---------|
| `0a8b6a2` | (see git log) |

### Status

[OK] **Completed**


## Session 21: 退役 outputs 目录：工具与检查脚本归位

**Date**: 2026-09-21
**Task**: 退役 outputs 目录：工具与检查脚本归位
**Branch**: `main`

### Summary

outputs/ 从当前树退役（不重写历史）：9 个文件 git mv 归位（工具与历史验收脚本→scripts/、事故档案与命名债审计→docs/），3 个跟踪文件+2 个日志删除；probe-15 重写为 tests/video-subtitle-pairing-check.mjs（默认自造合成夹具、--root 接真实根、退出码 0/1/2），对拍证明不是空过（降级 dist → 11 项全 FAIL）；.gitignore 登记 outputs/；新增 package.json 入口与 change-log/0.32.4.md；AGENTS.md 新增产物放置纪律。零行为变更。

### Git Commits

| Hash | Message |
|------|---------|
| `2fdc2a7` | (see git log) |
| `2cd45ad` | (see git log) |

### Status

[OK] **Completed**


## Session 22: 释义弹窗的播放插曲：打开暂停、关闭只恢复被暂停的那一路

**Date**: 2026-09-22
**Task**: 释义弹窗的播放插曲：打开暂停、关闭只恢复被暂停的那一路
**Branch**: `main`

### Summary

修掉「点词卡查释义」里音乐与视频不一致的两个毛病：视频完全不暂停、音频只暂停不恢复。统一为暂停「此刻正在响的那一路」，用户主动关闭后只恢复被本次暂停的那一路；切歌/关面板等上下文收走路径不恢复；收尾时别路在响则放弃恢复。新增 usePlaybackInterlude 与四路 lane 装配，补 pauseAudio/resumeAudio/resumeVideo，新增环境无关回归检查 check:playback-interlude（11 条断言，含 5 处旧行为对拍全部变红）。正本 ADR-0034 与 change-log/0.32.5.md。实机九宫格由用户验收通过。

### Git Commits

| Hash | Message |
|------|---------|
| `929b303` | (see git log) |

### Status

[OK] **Completed**


## Session 23: 文件夹视图：规划 → 实现 → 实机复核 → 建 renderer 测试入口

**Date**: 2026-09-22
**Task**: 文件夹视图：规划 → 实现 → 实机复核 → 建 renderer 测试入口
**Branch**: `main`

### Summary

新增顶层视图「文件夹」按已入库目录浏览曲库（左栏曲库目录树 + 右栏递归口径歌曲列表，点行即播）。/api/songs 纯新增 roots 与 rootPath/relativeDir/dirPath，不新增端点、不需要重建索引。建树基准用 media_path 相对音频根而非 songId（ADR-0035）。实机 CDP 复核 AC1–AC10 可测项全通过，AC3 独立对拍 11/11，切目录零请求。新建 apps/desktop/tests/ 前端回归入口（根 node_modules 无 vue 故必须落此）与 scripts/cdp-eval.mjs。

### Git Commits

| Hash | Message |
|------|---------|
| `9a7f29b` | (see git log) |
| `a55f5ba` | (see git log) |

### Status

[OK] **Completed**


## Session 24: 文件夹视图 UI 优化：左右层级 / 左栏字号 / 一键展开合上

**Date**: 2026-09-22
**Task**: 文件夹视图 UI 优化：左右层级 / 左栏字号 / 一键展开合上
**Branch**: `main`

### Summary

三项表现层优化：左栏由裸内容变为有边界的导航面（surface-1 + 1px 边框 + 10px 圆角，宽 280），右栏刻意不套壳以避开卡片套卡片；目录名 12→14px、计数 11→12px；右栏目录名升 16px semibold 建立内容为主的主次档差；左栏头部新增全部展开/合上（次级 ghost，不占唯一 CTA 名额），useLibraryFolders 新增 expandAll/collapseAll。check:renderer 9/9 含两条退化对拍，实机 CDP 取证亮暗双色表面 token、展开 7 行=独立节点总数、右栏与路由全程未变。

### Git Commits

| Hash | Message |
|------|---------|
| `fc8f8b9` | (see git log) |

### Status

[OK] **Completed**


## Session 25: 移除首页/歌单/导入三个原型页，搜词成为落地页

**Date**: 2026-09-23
**Task**: 移除首页/歌单/导入三个原型页，搜词成为落地页
**Branch**: `main`

### Summary

删掉三个 PROTOTYPE-MOCK 页面（首页=最近播放 / 歌单 / 导入）及其路由·侧栏项·composable·mock 数据·类型（11 文件）；/ 改 redirect 到 /search，搜词成为落地页，侧栏 10→7 项；启动路由恢复加白名单校验，陈旧 hash 不再被种进 URL。刻意不动词频统计的 scope='playlist'（那是播放队列）与 packages/online-music。新增 tests/check-prototype-pages-removed.mjs（5 组断言 + 旧行为对拍）与 scripts/probe-34-landing-page.mjs（实机 CDP 32/32）。

### Git Commits

| Hash | Message |
|------|---------|
| `ac6cc3f` | (see git log) |

### Status

[OK] **Completed**


## Session 26: 0.34.1 补上搜索页命中行的选中态（既有缺口）

**Date**: 2026-09-23
**Task**: 0.34.1 补上搜索页命中行的选中态（既有缺口）
**Branch**: `main`

### Summary

SongHitsCard 的 activeHitTime 全仓只有 PlaybackQueueList（播放上下文）传过，SearchResultsPanel/SearchView 从未传 ⇒ 搜索页命中行恒无选中态（aria-current / 洗层底 / Volume2 非颜色线索三样一起缺席），而 DESIGN.md §7 与 spec/frontend/index.md 都承诺了它们 —— 契约已写、接线漏了。修法：SearchResultsPanel 新增 prop activeHitTime 透传、SearchView 传 hitEntryTime（同一份事实的第二个消费者，零新状态；ADR-0023 不破）。探针把原信息项升级成硬断言并新增 --shot 截图，实机 33/33。

### Git Commits

| Hash | Message |
|------|---------|
| `28aec86` | (see git log) |

### Status

[OK] **Completed**


## Session 27: 窗口缩放残余抖动收口 + 最小尺寸取证 (0.35.1)

**Date**: 2026-09-28
**Task**: 窗口缩放残余抖动收口 + 最小尺寸取证 (0.35.1)
**Branch**: `main`

### Summary

并入并归档 09-23 两个遗留任务后完成 09-28-resize-jank-cleanup：4 条 resize/RO 链路 rAF 合帧（歌词 spacer/虚拟列表/视频字幕居中/搜索历史），全仓 transition-all 清零（button/AccordionTrigger 收窄），AccordionContent 动画接入 motion token + reduced-motion 归零并登记 DESIGN.md §6 例外 5（例外 1 扩写）。probe-35 新增 AC6 gojuuon 全页扫描（对拍红→绿，--window-toggle 下 16/16 全绿）；新增 probe-36 最小尺寸探针，900×700 全绿未复现缺陷（修掉探针自身 3 个假阳性/残留缺陷）。playwright_electron MCP 实机走查：歌词 spacer 三档视口精确等于理论值、活动行居中 ≤0.6px；歌曲列表虚拟窗口跟随且 scrollTop 保持；视频单句试听自停+字幕行居中 ≤1px；历史面板两档零溢出；trigger 与父容器宽差 0px；reduced-motion 下 animation:none；7 路由控制台零错误。缓动观感留人工前台复核。经验入 spec：rAF 合帧惯例（hook-guidelines）、窗口遮挡不产帧与 Playwright viewport 钉死陷阱（quality-guidelines）。

### Git Commits

| Hash | Message |
|------|---------|
| `28d197b` | (see git log) |
| `393e285` | (see git log) |

### Status

[OK] **Completed**


## Session 28: 单词/整句 TTS 朗读（VOICEVOX）+ VVM 模型管理 (0.36.0/0.36.1)

**Date**: 2026-09-28
**Task**: 单词/整句 TTS 朗读（VOICEVOX）+ VVM 模型管理 (0.36.0/0.36.1)
**Branch**: `main`

### Summary

grill-with-docs 17 问定案后落地：一期只做 VOICEVOX（LunaTranslator 调研证实 A.I.VOICE/VoiceRoid 是 C++ 子进程直驱专有 SDK DLL、无 HTTP API，单独立项），新增 packages/tts（HTTP 客户端 audio_query 注入 speedScale → synthesis、磁盘缓存、引擎生命周期 手填>注册表>默认路径 + spawn vv-engine/run.exe + --enable_mock、VVM 管理），desktop 侧 ttsService + /api/tts/* 九端点 + /api/settings/tts + pick-vvm-model-file IPC，renderer useTtsPlayer（音量注入全局输出设置同一份 ref、语速独立）+ 设置页「语音合成」section + 释义弹窗朗读单词（文本 = token reading 假名，听到的音 = 页面注的音）+ 分词面板当前行朗读整句，CLI 增 tts 子命令。朗读是插曲（ADR-0034）的第二个触发源而非第五条 lane，为此把 usePlaybackInterlude 升级为 owner 引用计数（begin/end/abandon 带 owner，全部松手才恢复）—— 修掉实机复现的「弹窗仍开着、朗读播完就把音乐恢复」。VVM 验收踩到真事故：清单取 releases/latest 把需要 core ≥0.16.2 的 n0.vvm 装到 core 0.16.0 引擎上，/speakers 直接 500（/version 仍 200），移出即恢复；根因修复为按 GET /core_versions 匹配 release tag（vvm 仓库 tag 即 core 版本）+ 仅 404 才回落 latest，并加「我们执行的重启必须做 /speakers 健康检查、失败自动移入 data/tts-models/quarantine/ 并二次重启」；Q17=A 后本地已存在的模型一律 installed（引擎自带构建与仓库 asset 字节不同是常态，实测 s0.vvm），update_available 状态整体移除，只补缺不覆盖；离线（core 未知）时下载按钮禁用并给原因。缓存键统一为 sha256("voicevox:<引擎版本>"|speakerId|speed|text) 并收敛到 voicevoxCacheKey()（此前 desktop 用 speakerUuid、CLI 用引擎版本，同一段音频落两份）。另修 SettingsView 漏透传 4 个 TTS props 导致子组件渲染异常连坐整个 RouterView（搜索页整页空白，typecheck/build 都抓不到）。实机（CDP，引擎 0.25.2 @ D:\VOICEVOX）逐条验收：弹窗/整句/换词/切歌/手动暂停/影子一 六类插曲场景、离线置灰 + 代启动 ~1s 上线、语速 1.0x=0.50s vs 1.5x=0.33s、缓存命中 27ms、n0.vvm 下载 73MB sha256 一致 + 导入不兼容模型触发 rolled_back + 二次重启恢复 43 角色。质量闸：tts 54 过/1 skip、check:renderer 16/16、check:playback-interlude 18/18（新增 7 条 owner 断言）、typecheck/desktop build/CLI 冒烟全绿。经验入 spec 四处：View 透传壳三层同改（component-guidelines）、owner 引用计数契约（hook-guidelines）、外部资产清单按运行时绑定版本选 + 装后功能端点健康检查与 quarantine 回滚（repository-architecture-and-operations）、electron-vite dev 只 HMR renderer 故改 main/packages 必须手动重启且 HMR 会留下陈旧单例装配（quality-guidelines）。ADR-0037 + change-log 0.36.0/0.36.1 + 两份 AGENTS 回归项同步。

### Git Commits

| Hash | Message |
|------|---------|
| `ae18424` | (see git log) |

### Status

[OK] **Completed**


## Session 29: 外部歌单导入（0.40.0）

**Date**: 2026-10-03
**Task**: 外部歌单导入（0.40.0）
**Branch**: `main`

### Summary

ADR-0041 定案（Meting 内核 / 仅网易云输入+自动换源 / 平台歌词+LRCLIB 兜底 / 落盘布局）；新增 @okashi/music-import（49 单测）与桌面接线、导入视图、两条架构门禁、probe/CLI；真实歌单 8208416759 端到端自测全绿；顺带修复 fresh-DB 漏补列与 songId 回退解析两个既有缺陷。

### Git Commits

| Hash | Message |
|------|---------|
| `52bf655` | (see git log) |
| `f7dff06` | (see git log) |
| `72e63e8` | (see git log) |
| `fea5e79` | (see git log) |
| `b13018c` | (see git log) |

### Status

[OK] **Completed**


## Session 30: 在线歌单与远程曲目（0.41.0）

**Date**: 2026-10-04
**Task**: 在线歌单与远程曲目（0.41.0）
**Branch**: `main`

### Summary

ADR-0042 全案落地：双模式导入、歌词投影入搜索、动态直链播放、音频/封面缓存、同步、下载为本地；两批端到端自测全绿；同版内修复在线歌词元信息与底栏标题两个 bug。

### Main Changes

- ADR-0042 + 设计定稿包 + Trellis 任务（prd/design/implement）
- core remote: 命名空间；indexer 远程三表 + 投影/重投影/下载退役
- music-import online-runner + playback 运行时解析
- desktop：worker 三 mode + remote 服务/端点 + 音频与封面缓存
- renderer：歌单中心第 9 视图 + 导入双模式 + 展示元数据接入
- 修复：在线歌词元信息（lyrics-metadata 远程分支）与底栏标题（song-metadata 远程分支）

### Git Commits

| Hash | Message |
|------|---------|
| `5d34a8b` | (see git log) |
| `b74ab95` | (see git log) |
| `c176331` | (see git log) |
| `649fd15` | (see git log) |
| `d701e07` | (see git log) |
| `bc89020` | (see git log) |
| `67597de` | (see git log) |
| `aa3cdc4` | (see git log) |
| `8e3f5fa` | (see git log) |

### Testing

- [OK] pnpm typecheck / pnpm test / check:architecture / check:renderer 77 / check:app-shell（静态 5 + 实机 17/17）
- [OK] 真实网络 E2E：71 首导入、搜索命中远程曲目、Range 206、封面 200、reproject 70/70 再生
- [OK] 批 2 E2E：缓存命中、同步只补缺、下载真实落盘 9.6MB + 5.7KB 且投影退役

### Status

[OK] **Completed**

### Next Steps

- 提交未推送（如需推送远端请确认）；后续可统一 landing 模式的在线记录与 PlaylistView 事件级刷新


## Session 31: lindera 6.2.0 引擎升级（SudachiDict 落地）+ 分词词典面板重建后就地刷新

**Date**: 2026-10-05
**Task**: lindera 6.2.0 引擎升级（SudachiDict 落地）+ 分词词典面板重建后就地刷新
**Branch**: `main`

### Summary

Session summary was not supplied.

### Main Changes

- jp-nlp 依赖 lindera-nodejs@5.0.1 → lindera@6.2.0（官方 v6.0.0 起改名）；六套词典按 6.2.0 重新下载并更新 sha256 pin，sudachidict 实采 pin 且实测可用（base=normalized_form）
- v6 未知词长度梯默认开启：line_token_cache 前缀升 lindera-v9:，需一次全库重建；dict-install 必需文件改 v2 五件套
- 分词词典面板订阅 library-updated('rebuild')：重建完成就地刷新，不再需要重进设置页（0.44.1）

### Git Commits

| Hash | Message |
|------|---------|
| `4f48423` | (see git log) |
| `8e2cdae` | (see git log) |

### Testing

- [OK] pnpm typecheck 10/10；pnpm test 全包 fail 0（jp-nlp 80）；check:search-recall golden 逐位不变；check:architecture 七门禁 0 违规；check:renderer 79/79；desktop build 通过；CLI 冒烟命中；Electron 42.8（Node 24.18）运行时探针通过

### Status

[OK] **Completed**

### Next Steps

- 执行一次全库重建（分词口径已变，line_token_cache 升 v9）


## Session 32: 非网易云歌单匿名导入落地（ADR-0044）

**Date**: 2026-10-08
**Task**: 非网易云歌单匿名导入落地（ADR-0044）
**Branch**: `main`

### Summary

实现酷我/QQ 歌单匿名读与音源路由网易云；修 match.ts 的 Vocal 异名与艺人顺序缺口并叠加时长闸门。实机验收抓出 RoutedTrack 未重写曲目身份的缺口（离线测不出）。酷我真机通；QQ 已按抓包对齐并通过对照验证，但读歌单被服务端限制（参考项目同样 10006）。

### Git Commits

| Hash | Message |
|------|---------|
| `c489786` | (see git log) |

### Status

[OK] **Completed**


## Session 33: 修复网易云扫码登录设备会话指纹
<!-- trellis-session: v=2 fp=a3e79d0b1be8c8a1 -->

**Date**: 2026-10-18
**Task**: 修复网易云扫码登录设备会话指纹
**Branch**: `main`

### Summary

稳定网易云会话客户端的 52 位设备 ID，并统一 eapi body header 与 Cookie 的 PC 设备指纹；真实手机扫码登录成功。VIP 账号下实测未缓存曲目 remote:netease:592650 经 netease-session 通道完整播放至 255.493 秒，无播放错误。

### Git Commits

| Hash | Message |
|------|---------|
| `ba843e0` | fix(netease): 稳定扫码登录设备会话指纹（0.48.2） |

### Status

[OK] **Completed**


## Session 34: 清理本地 Trellis 脚本的 Git 跟踪
<!-- trellis-session: v=2 fp=7030a394bee4ed56 -->

**Date**: 2026-10-18
**Task**: 清理本地 Trellis 脚本的 Git 跟踪
**Branch**: `main`

### Summary

将 .trellis/scripts/ 从本地项目历史中移除并加入锚定忽略规则，保留根 scripts/ 的 16 个业务工具；记录 filter-repo 删除工作树、备份标签失效与未提交差异不可恢复的事故，并说明旧 origin/main 与 Codex turn-diff refs 的剩余边界。

### Main Changes

- 新增 /.trellis/scripts/ 忽略规则，双向验证根 scripts/ 不受影响
- 用 git filter-repo 重写本地历史，本地分支与标签的脚本路径残留为 0
- 从全局 Trellis 0.6.17 模板恢复本地脚本，Trellis 命令可运行；未推送远端

### Git Commits

| Hash | Message |
|------|---------|
| `27ef942` | chore(trellis): 停止跟踪本地脚本（0.48.3） |
| `ddaefab` | chore(task): archive 10-18-trellis-scripts-untrack |

### Testing

- [OK] git check-ignore 双向验证通过；git ls-files .trellis/scripts 为空
- [OK] git rev-list main --objects 与本地 refs/heads、refs/tags 树检查均为 0
- [OK] pnpm check:architecture：11/11 通过，七门禁 0 违规
- [OK] task.py validate / list 通过；任务已归档

### Status

[OK] **Completed**

### Next Steps

- 若要在远端也清除脚本历史，需用户明确确认后 force-push；当前 origin/main 仍是旧基线
- 评估 .trellis/.version 0.6.14 与恢复模板 0.6.17 的版本迁移，不要直接完整 update


## Session 35: 复验 Trellis 脚本历史清理与仓库压缩
<!-- trellis-session: v=2 fp=8c42b1c848aff47b -->

**Date**: 2026-10-18
**Task**: 复验 Trellis 脚本历史清理与仓库压缩
**Branch**: `main`

### Summary

复验本地 main、refs/heads 与 refs/tags 均无 .trellis/scripts/ 路径；清理 filter-repo 留下的悬空对象并压缩 Git 仓库。原未提交脚本差异不可恢复，远端仍保留旧历史。

### Main Changes

- git fsck 发现的悬空对象已通过 reflog expire + git gc 清理，对象包由约 9.00 MiB 降至约 4.97 MiB

### Git Commits

| Hash | Message |
|------|---------|
| `e5709a8` | chore: record journal |

### Testing

- [OK] git rev-list main --objects 与本地分支/标签树检查残留为 0
- [OK] git check-ignore 命中 /.trellis/scripts/，根 scripts/ 16 个文件继续跟踪
- [OK] pnpm check:architecture 11/11 通过；任务归档与 journal 已完成

### Status

[OK] **Completed**

### Next Steps

- 远端同步需要显式 force-push；本任务未执行
- 另行评估 .trellis/.version 0.6.14 与恢复模板 0.6.17 的迁移


## Session 36: 在线歌单统一入口与双弹窗收尾
<!-- trellis-session: v=2 fp=17553847528ace66 -->

**Date**: 2026-10-18
**Task**: 在线歌单统一入口与双弹窗收尾
**Branch**: `codex/unified-online-playlist-entry`

### Summary

将独立导入页收敛到在线歌单页：登录弹窗承载网易云账号与账号歌单，添加弹窗仅承载链接导入；页面常驻账号状态与唯一 CTA，导入任务改为右下固定浮层。修复头像查询串 404、导入锁缓存冻结与重启后无法再次导入，补网易云单平台输入门禁、完成自动选中与单一账号 owner 回归。已通过 typecheck、package tests、check:renderer 122/122、check:architecture 11/11、check:app-shell 5/5、check:prototype-pages 5/5 与 desktop build；任务已归档。

### Git Commits

| Hash | Message |
|------|---------|
| `109e626` | docs: 收敛在线歌单入口并记录 ADR-0046 |
| `8f1535f` | feat(desktop): 统一网易云账号状态并修复导入锁自愈 |
| `30f72f9` | feat(desktop): 在线歌单页接入账号与导入弹窗 |
| `26d0247` | refactor(desktop): 删除独立导入页与旧导航入口 |

### Status

[OK] **Completed**


## Session 37: 删除在线歌单（0.50.0）
<!-- trellis-session: v=2 fp=702d643ef62816cd -->

**Date**: 2026-10-18
**Task**: 删除在线歌单（0.50.0）
**Branch**: `main`

### Summary

在线歌单详情新增删除入口与确认弹窗，按本次失去全部引用且未下载的范围清理远程曲目与歌词投影；补齐 main 短写 + 唯一写锁、忙/锁错误矩阵与相邻选中收敛。前端按容器宽度收起远程表次要列并压缩左栏，修复最小窗口动作挤压。package tests 72/72、renderer 138/138、architecture 11/11、typecheck/test/build 与实机接口验收通过。

### Main Changes

- indexer 新增 deleteRemotePlaylistRow，唯一 SQL 实现
- main 新增 remotePlaylistService + DELETE /api/remote-playlists
- renderer 删除确认弹窗、忙碌态与相邻选中/空态收敛
- 窄窗口布局适配与结构守卫测试

### Git Commits

| Hash | Message |
|------|---------|
| `3231947` | feat(desktop): 支持删除在线歌单并适配窄窗口 |

### Testing

- [OK] pnpm --filter @okashi/indexer test 72/72
- [OK] pnpm check:renderer 138/138
- [OK] pnpm check:architecture 11/11、typecheck、test、desktop build 通过

### Status

[OK] **Completed**

### Next Steps

- 可执行 /finish-work 完成归档收尾


## Session 38: SakuraUta 产品身份与 0.51.1 版本收敛
<!-- trellis-session: v=2 fp=a8fb56e8b0753448 -->

**Date**: 2026-10-20
**Task**: SakuraUta 产品身份与 0.51.1 版本收敛
**Branch**: `main`

### Summary

将用户可见产品身份统一为 SakuraUta，保留 okashi 作为内部技术名；收敛产品版本到 0.51.1，移除内部私有包 version；分离 dev/packaged userData，并修复 Windows 打包目录锁导致的发布阻塞。

### Main Changes

- 打包身份统一为 SakuraUta：productName、appId、安装包与 exe 均为 SakuraUta 口径
- dev userData 固定 SakuraUta-dev，packaged userData 固定 SakuraUta；测试目录派生独立 workspace
- root 与 desktop 版本统一 0.51.1；9 个 private packages 删除 version，恢复完整 monorepo root 清单
- 打包脚本支持 release.prev 被 Windows 文件句柄占用时的原子轮换，避免 EBUSY 阻塞
- README、CONTEXT、glossary、AGENTS、ADR-0047 与 change-log/0.51.1 同步产品名和版本纪律

### Git Commits

| Hash | Message |
|------|---------|
| `c377809` | feat: 统一 SakuraUta 产品身份与 0.51.1 版本 |
| `c1aa12a` | docs: 记录产品身份、版本纪律与 0.51.1 |

### Testing

- [OK] pnpm check:architecture 11/11
- [OK] pnpm typecheck、pnpm test、pnpm check:renderer 138/138 均通过
- [OK] pnpm package:desktop 生成 SakuraUta-0.51.1-setup-x64.exe 与 SakuraUta.exe
- [OK] pnpm check:packaged-desktop 通过，/api/info 返回 0.51.1 且资源白名单无个人数据
- [OK] pnpm check:app-shell 5/5、git diff --check 通过

### Status

[OK] **Completed**

### Next Steps

- 可运行 manifest 或安装包进行人工 UI 验收；未执行手动 UI 交互
- 旧 %APPDATA%\@okashi\desktop 与 release.prev-* 历史目录可由用户按需手动清理


## Session 39: 移除五十音页面（0.52.0）
<!-- trellis-session: v=2 fp=e56718b8b91fbfba -->

**Date**: 2026-10-20
**Task**: 移除五十音页面（0.52.0）
**Branch**: `main`

### Summary

移除桌面端五十音页面及其专属播放链路：删 GojuuonView + 3 个组件 + 静态数据 + 专属类型 + useGojuuon + useGojuuonLinePlayback（第二个影子实例），插曲 lane 四路收敛为三路、独立音频实例三路收敛为两路；孤儿 accordion 组件族与 DESIGN 例外 5 一并删除。同步收敛 router/ViewId/绑定表/组合根接线、门禁脚本（含修复 SCAN_ROOTS 的 'test'→'tests' 死符号扫描盲区）、corpus-revision 场景 7 改写为 useTokenization、三处实机探针（含修 probe-34 两条恒红的陈旧夹具与 AC9 固定等待假失败）。新建 ADR-0048，ADR-0026/0034/0040 纯追加修订注记，版本升至 0.52.0。

### Main Changes

- 五十音页整体移除；插曲 lane 4→3；独立音频实例 3→2；DEAD_SYMBOLS 增五十音符号；probe-34 陈旧夹具与 AC9 有界轮询

### Git Commits

| Hash | Message |
|------|---------|
| `7a856c8` | docs: 记录五十音移除与 0.52.0 |

### Testing

- [OK] check:architecture 11/11、check:app-shell 5/5 + 实机 15/15、check:prototype-pages 5/5、check:playback-interlude 18/18、check:corpus-revision 9 场景、check:renderer 134/134、typecheck/build 通过、probe:landing 连续两次 34/34

### Status

[OK] **Completed**

### Next Steps

- 可另行处理 pnpm lint 在 .agents/skills 与 .github/skills 的 2235 条既有基线错误


## Session 40: 清理 Q7 死代码与历史债务（0.52.1）
<!-- trellis-session: v=2 fp=5f28790caafc3a36 -->

**Date**: 2026-10-21
**Task**: 清理 Q7 死代码与历史债务（0.52.1）
**Branch**: `codex/q7-dead-code-and-legacy-debt`

### Summary

清偿 2026-10-21 盘点的五项 Q7 债务：删除零引用的 ui/dropdown-menu；移除无 inject 消费者的 AudioPlayerState/AudioPlayerActions 与两段 provide，组合根收敛为装配/模板绑定/挂载引导；useWordStats 词详情迁入 useWordDetailPopup 并补请求世代守卫；useLyricsMetadata 增加曲库版本缓存、换库清空与 primarySongId 自动重取，旧 epoch 响应不写缓存；/api/line-tokens 改为精确优先+最近行兜底，视频译文使用解析后的 lineTime。新增 word-stats-popup 与 line-token-lookup 测试，扩展 corpus-revision 场景 10/11；同步 ADR-0019/0022/0023、glossary、前端 spec、change-log/0.52.1 与版本号。另有独立 lint 提交：eslint.config.mjs 忽略本地代理/工具资产目录。验证：lint、typecheck、test、check:renderer 142/142、check:corpus-revision 1–11、check:architecture 11/11、desktop build 均通过；实机验证词频页快速换词、歌词元信息换库自动重取、time=162.8→最近行 163.03（200）、不存在歌曲仍 404，采样期内 0 个 4xx/5xx。残留：useSongLyrics 仍未挂曲库版本；视频 line-tokens 分支仍每次解析字幕文件。

### Git Commits

| Hash | Message |
|------|---------|
| `6bcf17d` | chore(lint): 忽略本地代理与工具资产目录 |
| `42b86dc` | feat(desktop): 清理 Q7 死代码与历史债务 (0.52.1) |
| `097676e` | docs: 记录 Q7 清偿与 0.52.1 |

### Status

[OK] **Completed**


## Session 41: 修复 useSongLyrics 曲库版本缓存（0.52.2）
<!-- trellis-session: v=2 fp=ddf7c4578500f30f -->

**Date**: 2026-10-21
**Task**: 修复 useSongLyrics 曲库版本缓存（0.52.2）
**Branch**: `codex/song-lyrics-cache-revision`

### Summary

修复 useSongLyrics 的 songId 歌词行缓存未挂曲库版本：缓存条目改为 {lines, revision}，命中要求 songId 与 getCorpusRevision() 同时一致；请求记录 requestRevision + cacheEpoch，旧版本响应返回 [] 且不写缓存；订阅 onCorpusChanged 清空缓存与 pending 并自动重取 primarySongId；旧请求收尾不删同 songId 新登记；后台自动重取失败静默，新增场景 15 钉住未处理 rejection（降级对拍：移除 catch 后变红，恢复后转绿）。App.vue 在 audio 之后注入 primarySongId，播放与搜索命中上下文继续共享缓存。同步 ADR-0023、glossary、change-log/0.52.2 与版本号。验证：lint、typecheck、test、check:renderer 142/142、check:corpus-revision 1–15、check:architecture 11/11、desktop build 全绿；实机播放中版本 1→2 自动重取 song-lines（请求 2→3）、歌词正常且音频不中断，换库后搜索命中上下文正常，13 个 API 请求 0 错误。

### Git Commits

| Hash | Message |
|------|---------|
| `03c9aaf` | fix(desktop): 歌词行缓存挂曲库版本 (0.52.2) |
| `48ab4b7` | docs: 记录歌词行缓存修复与 0.52.2 |

### Status

[OK] **Completed**


## Session 42: 播放队列双模式与来源快照（0.53.0）
<!-- trellis-session: v=2 fp=cf0bba752f4b0a5e -->

**Date**: 2026-10-22
**Task**: 播放队列双模式与来源快照（0.53.0）
**Branch**: `main`

### Summary

将播放队列提升为单一活动队列的 hits / tracks 双模式：搜索命中队列保持逐句手动推进；歌曲、文件夹、在线歌单点击时按当前可见列表（筛选+排序）生成来源快照，逐曲推进并在自然结束后自动下一首。两个呈现面按模式分支，曲目队列复用歌曲表形制（72px 行、40px 封面、歌名、歌手、专辑、时长），当前行统一显著品牌活跃态，全屏曲目队列新增定位当前播放按钮。新增应用级可关闭播放错误提示，并修复删除当前项之后条目时游标跳转、虚拟列表重复 songId 行复用、全屏当前行背景被普通 surface 覆盖等问题。同步 ADR-0049、CONTEXT、DESIGN、前端 spec、桌面回归清单、glossary、change-log/0.53.0 与双版本文件。

### Main Changes

- 新增 PlaybackQueue 判别联合、来源元数据与 tracks 曲目快照；单一 queue owner 同时服务两个呈现面、游标与词频 songIds 投影。
- SongListPanel play 载荷携带点击时 filteredSongs；Library/Folders/Playlist 完整透传；曲目队列统一从 0:00 播放。
- 全屏与底栏曲目队列渲染来源、封面/歌名/歌手/专辑/时长；当前行使用主题化品牌洗层、3px 状态条、Volume2 与 aria-current；全屏新增 Crosshair 定位按钮。
- 主 audio 的 ended 仅对 tracks 自动推进，带当前源/身份守卫；命中队列不自动前进；失败与不可取源停住并显示跨页面错误提示。
- 新增 playback-queue-modes 与 song-list-play-payload 回归，覆盖双模式游标、移除保护、快照载荷、定位判据、当前行样式与错误提示接线。

### Git Commits

| Hash | Message |
|------|---------|
| `1ecf40a` | feat: 添加播放队列双模式与来源快照 |
| `ee548a9` | docs: 记录播放队列双模式与来源快照 |

### Testing

- [OK] pnpm lint、desktop typecheck、pnpm check:renderer 160/160、pnpm check:architecture 11/11、pnpm check:theme-tokens 4/4、pnpm check:app-shell 静态 5/5 与实机 15/15、desktop build、git diff --check 全部通过。
- [OK] 实机验证曲库 1360 首/筛选 46 首、文件夹递归快照、在线歌单 169 首、命中队列 148 条与移除保护、自动下一首、双主题当前行、定位偏差约 1.4px、不可取源错误可见、控制台零 error。

### Status

[OK] **Completed**

### Next Steps

- 分支代码已快进合并到 main 并删除 codex/playback-queue-sources；main 尚未推送远端。


## Session 43: 修复登录态 VIP 曲目被队列守卫误拦
<!-- trellis-session: v=2 fp=70b2145943e0f8ef -->

**Date**: 2026-10-22
**Task**: 修复登录态 VIP 曲目被队列守卫误拦
**Branch**: `main`

### Summary

定位远程曲目 playable=false 被 renderer 误当永久不可播的问题；改为四态展示并把播放裁决交给运行时取源，补齐测试、语义文档与实机验收。

### Main Changes

- 新增 local/restricted/online/unavailable 四态映射；VIP 文案不再显示不可取源
- 队列条目仅在 unavailable 时拦截；App.vue 保持单一守卫
- 补充受限态/匿名回退语义到 ADR-0045、术语表与前端规范

### Git Commits

| Hash | Message |
|------|---------|
| `ba6085d` | fix(desktop): 修复 VIP 曲目被队列守卫误拦 (0.53.1) |
| `bc8c6bb` | docs: 记录 VIP 受限态与运行时取源语义 (0.53.1) |

### Testing

- [OK] pnpm check:renderer 161/161
- [OK] pnpm check:architecture 11/11，零违规零豁免
- [OK] pnpm typecheck、pnpm lint、desktop build 通过
- [OK] 实机验证：VIP 已缓存/未缓存播放、上下首、队列切换、自然结束自动推进、退出登录后匿名 gdstudio 回退

### Status

[OK] **Completed**

### Next Steps

- 如需使用登录态能力，重新扫码登录；缓存按 songId 保留，不会因退出登录删除
- 后续若要改变匿名可播语义，需新 ADR 明确账号级缓存与未登录播放门禁


## Session 44: 修复视频底栏伪歌手并支持两行标题
<!-- trellis-session: v=2 fp=e13a07ab20e2bf87 -->

**Date**: 2026-10-22
**Task**: 修复视频底栏伪歌手并支持两行标题
**Branch**: `main`

### Summary

修复视频作为当前媒体时把完整文件名误当歌手的问题。视频展示身份改为单一 basename 派生（无 artist、不拆  - ），底栏最多两行并带完整 tooltip，全屏标题栏保持 38px 单行；无封面图标按媒体类型切换，音频展示零回归。新增离线回归测试并补齐 CONTEXT、前端规范、change-log 与 0.53.2 版本记录。

### Git Commits

| Hash | Message |
|------|---------|
| `072c904` | fix(desktop): 修复视频底栏伪歌手并支持两行标题 (0.53.2) |
| `0d4b07f` | docs: 记录视频展示身份与两行标题口径 (0.53.2) |

### Status

[OK] **Completed**


## Session 45: 在线歌单停止永久下载与产品定位收口 (0.54.0)
<!-- trellis-session: v=2 fp=4ed33e3de7fffc5d -->

**Date**: 2026-10-23
**Task**: 在线歌单停止永久下载与产品定位收口 (0.54.0)
**Branch**: `codex/online-playlist-no-permanent-downloads`

### Summary

移除在线歌单永久下载能力与全部后端入口，保留自动播放缓存；以 ADR-0050 收口产品定位并修订 ADR-0042/0045/0046。

### Main Changes

- 删除 PlaylistView 下载入口、renderer API、remoteDownloadService、三个下载 HTTP 路由与 worker download-remote；索引族回到六类。
- 保留 remoteAudioCacheService、/api/remote-audio、local_song_id 历史守卫、landing 导入与 music-import 底层下载原语。
- 新增 ADR-0050；更新 CONTEXT、glossary、AGENTS 与 frontend specs；版本提升到 0.54.0。

### Git Commits

| Hash | Message |
|------|---------|
| `0dca9b0` | feat(desktop): 移除在线歌单永久下载并保留播放缓存 (0.54.0) |

### Testing

- [OK] pnpm check:architecture 11/11；pnpm typecheck 全 workspace；pnpm check:renderer 167/167；pnpm test；pnpm --filter @okashi/indexer test 72/72。
- [OK] 实机：旧三个下载端点均 404；在线歌单详情仅同步/删除且无下载文案；缓存列正常；remote:netease:3429055084 Range 返回 206。

### Status

[OK] **Completed**

### Next Steps

- 发布前在打包产物复跑一次在线播放 + 缓存冒烟。
- 如后续要移除 gdstudio 在线取源，另立 ADR；本版仅切断永久落盘。


## Session 46: 歌词统计三范围与长队列修复
<!-- trellis-session: v=2 fp=725c15f7a19fbdc9 -->

**Date**: 2026-10-24
**Task**: 歌词统计三范围与长队列修复
**Branch**: `codex/word-stats-three-scopes`

### Summary

将歌词统计扩展为曲库/播放队列/当前歌曲三范围，新增歌曲数与 token 次数双指标、分页与独立只读 worker；修复长播放队列因 GET URL 过长导致的 Failed to fetch。已完成类型检查、lint、包测试、renderer 192/192、架构门禁、缓存回归、desktop build，并在真实曲库与运行中 Electron 上验证。

### Main Changes

- 新增 library/playlist/media 三范围，media 跟随 currentMediaSongId
- 新增 songCount/tokenCount 双指标、两种排序、200 条分页与歌曲数/次数/词数汇总
- 新增独立只读 wordStatsWorker/wordStatsRuntime，不占用索引族互斥、不取写锁
- playlist 长 songIds 改走 POST 请求体，修复 Failed to fetch；加载更多失败保留已有列表

### Git Commits

| Hash | Message |
|------|---------|
| `deb811d` | feat(desktop): 歌词统计支持曲库/队列/当前歌曲三范围 (0.55.0) |
| `46824f0` | docs(spec): 记录只读 SQLite 与动态集合传输约束 |
| `891e420` | chore(task): 更新歌词统计任务标题与描述 |

### Testing

- [OK] pnpm typecheck / lint / test / check:architecture / check:corpus-revision / desktop build 通过
- [OK] pnpm check:renderer 192/192 通过
- [OK] 真实曲库全库分页约 1.6s（worker 内）；真实长队列 POST 返回 200；运行中 Electron 验证统计页正常

### Status

[OK] **Completed**

### Next Steps

- 如需发布，补一次打包产物上的三范围与切歌实机冒烟


## Session 47: 歌词语法分析 Sidecar (0.56.0)
<!-- trellis-session: v=2 fp=ecae39edd3dc1f37 -->

**Date**: 2026-10-26
**Task**: 歌词语法分析 Sidecar (0.56.0)
**Branch**: `codex/lyrics-grammar-sidecar-validation`

### Summary

在 make-skills 新增独立歌词语法 Sidecar 生成 Skill 与 JSON Schema，在 SakuraUta 完成本地 LRC 同名 JSON 的五态读取校验、只读学习面板与播放行联动；LRC 仍是逐行译文唯一真源，外部 sidecar 缺失/损坏/过期均不阻断原有歌词与播放。

### Main Changes

- make-skills 新增 lyrics-grammar-sidecar：保持 lyrics-translator 字节级不变，提供翻译冻结、投影/行身份、独立生成上下文校验、Schema v1、离线 validator/finalizer 与 ja/ko/zh/en/edge/stale/invalid 夹具。
- SakuraUta 新增 @okashi/core 共享契约与服务端读取器：同名 JSON 从 text_path 派生，五态 200 结果，2 MiB/4 MiB 上限、UTF-8、符号链接/逃逸、Schema 与引用/Unicode 范围校验。
- 新增 GET /api/lyric-grammar、语法学习只读页签、重叠块/跨行短语/关系/语法说明/不确定性渲染；活跃行仅按唯一 (timeMs, rawText) 命中，面板关闭清缓存，外部 JSON 重新读取。
- 夹具覆盖跨行、一行多块、重复歌词、同时间戳正文/译文、NFC/NFD、emoji、HTML-like 文本、译文变更不 stale、源行物理顺序变更 stale；版本提升 0.56.0 并固化前端 sidecar 契约。

### Git Commits

| Hash | Message |
|------|---------|
| `0ae824f` | feat(skill): add lyrics grammar sidecar generator |
| `54335ed` | feat(lyrics): read and validate grammar sidecars |
| `adcfd23` | feat(lyrics): add grammar learning panel |
| `f76488d` | test(lyrics): add grammar sidecar acceptance coverage |
| `c86c2e2` | test(lyrics): record grammar sidecar runtime smoke |
| `06bcf6d` | fix(lyrics): harden grammar sidecar identity and cache |
| `68c0f2f` | docs(task): record lyrics grammar sidecar design and acceptance |
| `24a83a6` | docs(spec): capture lyrics grammar sidecar contract |
| `c646ec0` | test(lyrics): record packaged grammar sidecar smoke |

### Testing

- [OK] make-skills selftest 29/29；SakuraUta check:lyrics-grammar 13/13；core 46/46；renderer 230 通过 + 1 Windows symlink skip；全仓 test/typecheck/architecture 11/11/build 通过。
- [OK] 真实 dev Electron 与 0.56.0 打包版均验证 ready/missing/invalid/stale；重叠块 b_sentence+b_memory 与跨行短语高亮正常，移除 JSON 后入口消失且歌词/播放可用，恢复后 ready；无 v-html。
- [OK] pnpm package:desktop 生成 Windows NSIS/unpacked；pnpm check:packaged-desktop 验证 packaged 模式、版本与资源、无用户数据泄漏。

### Status

[OK] **Completed**

### Next Steps

- 将 make-skills 分支 codex/lyrics-grammar-sidecar-generator 与 SakuraUta 顺序栈 tip codex/lyrics-grammar-sidecar-validation 推送并按需创建 PR；不要单独合并 reader/UI 子分支。
- 若后续改动该契约，继续跑 pnpm check:lyrics-grammar 与打包态冒烟；Windows symlink 用例在无权限环境仍会条件跳过。


## Session 48: 歌词语法工作流：主 Skill 与双子 Skill
<!-- trellis-session: v=2 fp=73f30c429b0369b5 -->

**Date**: 2026-10-26
**Task**: 歌词语法工作流：主 Skill 与双子 Skill
**Branch**: `codex/lyrics-grammar-sidecar-validation`

### Summary

在 make-skills 补上 SakuraUta 歌词语法主工作流，显式编排翻译与语法分析两个子 Skill；翻译冻结、独立上下文门禁和确定性 finalizer 形成 fail-closed 链路，原有 lyrics-translator 与生成器契约保持不变。

### Main Changes

- 新增 sakurauta-lyrics-workflow 主入口，声明 Harness 能力探测、无独立上下文即拒绝、阶段顺序和最终验收。
- 新增 lyrics-translation-handoff 子 Skill：仅调用现有 lyrics-translator 并冻结已验收双语 LRC；新增 lyrics-grammar-analysis 子 Skill：仅生成 semantic-draft 与隔离证明。
- 新增 preflight/check_phase 脚本复用 sidecarlib 的投影、冻结、隔离证明和 Schema 校验；drafted 阶段现在同时验证草稿与真实独立上下文证明。
- README 将主 Skill 标为唯一发现入口，明确两个子 Skill、确定性生成器和隔离限制；现有 lyrics-grammar-sidecar 保留为底层生成器。

### Git Commits

| Hash | Message |
|------|---------|
| `2765d4c` | feat(skills): split SakuraUta lyrics workflow into orchestrator and children |
| `282489c` | chore(task): archive 10-26-lyrics-workflow-orchestration |

### Testing

- [OK] orchestration selftest 6/6；lyrics-grammar-sidecar selftest 29/29；lyrics-translator git diff 为空。
- [OK] 端到端临时夹具走通 prepared→frozen→drafted→finalized，validate_all 通过；新产物经 SakuraUta core 校验为 ready（4 行、2 块、3 短语）。

### Status

[OK] **Completed**

### Next Steps

- 推送 make-skills 分支或创建 PR；用真实 subagent/CLI 会话在用户歌曲上复验一次，不要用同一上下文模拟独立证明。


## Session 49: 歌词语法 Skill：收敛为自包含工作流
<!-- trellis-session: v=2 fp=27b46584837baaa4 -->

**Date**: 2026-10-26
**Task**: 歌词语法 Skill：收敛为自包含工作流
**Branch**: `codex/lyrics-grammar-sidecar-validation`

### Summary

删除多余的翻译包装 Skill 与独立分析 Skill，主 Skill 直接委派原 lyrics-translator 和自包含语法 Skill；Schema 移入语法 Skill，修复复制后无法运行的问题。

### Main Changes

- 翻译子 Agent 直接读取不可变的 lyrics-translator；不再经过 lyrics-translation-handoff 包装。
- 语法子 Agent 直接读取自包含 lyrics-grammar-sidecar；删除独立 lyrics-grammar-analysis Skill 和主 Skill 的冗余状态脚本。
- Schema 从仓库根移动到 skills/lyrics-grammar-sidecar/schema/v1，sidecarlib 只按 Skill 自身位置解析，不再依赖 repo root。

### Git Commits

| Hash | Message |
|------|---------|
| `28dcac6` | refactor(skills): make lyrics workflow self-contained |
| `086fdf0` | chore(task): archive 10-26-lyrics-workflow-self-contained |

### Testing

- [OK] 将主 Skill、lyrics-translator、lyrics-grammar-sidecar 复制到全新临时目录后，语法 Skill selftest 29/29 通过。
- [OK] lyrics-translator 字节级未改动；仓库根 schema 不存在；相关 Skill 目录只剩三个。

### Status

[OK] **Completed**

### Next Steps

- 用真实 subagent/CLI 会话在用户歌曲上跑一次完整翻译与语法流程。


## Session 50: 歌词语法 Sidecar：学习文案语言约束
<!-- trellis-session: v=2 fp=e87fd0069d5fe614 -->

**Date**: 2026-10-27
**Task**: 歌词语法 Sidecar：学习文案语言约束
**Branch**: `codex/lyrics-grammar-sidecar-validation`

### Summary

修复显式指定中文时 gloss 仍漂移为英语的问题：目标语言贯穿翻译与语法阶段，Sidecar 用 extensions.learnerLanguage 记录意图，finalizer/validator 以保守规则拒绝语言不一致或明显英语化学习文案，同时保留旧 v1 文件读取兼容。

### Main Changes

- 主 Skill 与语法 Skill 明确所有学习者可见自由文本使用同一目标语言；稳定标识仍可保持英语。
- finalizer 新增必填 --learner-language；validate/validate_all 同步支持；extensions.learnerLanguage 进入新草稿契约。
- 加入确定性的语言元数据、全英语文本与源 surface 白名单检查，避免误伤专有名词和原文 token。
- 四语言夹具加入 learnerLanguage；中文目标夹具的 gloss 改为中文，旧无 extensions 文件仍兼容。

### Git Commits

| Hash | Message |
|------|---------|
| `74368cc` | fix(skills): enforce learner-language prose in grammar sidecars |
| `67a4840` | chore(task): archive 10-27-lyrics-grammar-learner-language |

### Testing

- [OK] sidecar selftest 31/31 通过；lyrics-translator 零改动。
- [OK] 真实用户 JSON 通过 SakuraUta core Schema；新生成中文样例含 learnerLanguage=zh-CN 且 gloss 为中文，finalize 与 validate_all 均通过。

### Status

[OK] **Completed**

### Next Steps

- 如需修复这份旧 JSON，用中文目标重跑语法分析子 Agent并重新 finalize；不要自动批量改写已有 Sidecar。


## Session 51: 全屏播放面板闪屏与语法页签回跳修复
<!-- trellis-session: v=2 fp=9639a5448f45802e -->

**Date**: 2026-10-27
**Task**: 全屏播放面板闪屏与语法页签回跳修复
**Branch**: `codex/lyrics-grammar-sidecar-validation`

### Summary

把曲库版本拆成 catalog / token 两域并给事件加 impact；零变化索引、空 backfill、空 enrich、零写回 metadata 不再广播；renderer 按影响类型失效缓存，metadata/enrich 不再清空歌词与语法；语法页签在加载/错误期间保持，仅在 missing/unsupported 时回退；catalog 仍硬失效以守跨库隔离。

### Git Commits

| Hash | Message |
|------|---------|
| `c142240` | fix(desktop): stop no-op library events from resetting study panel |

### Status

[OK] **Completed**


## Session 52: Grammar study paragraph overview/detail redesign
<!-- trellis-session: v=2 fp=e6cb409dd64aee69 -->

**Date**: 2026-10-28
**Task**: Grammar study paragraph overview/detail redesign
**Branch**: `codex/grammar-study-demand-driven-ux`

### Summary

Reworked the grammar-study sidecar into a compact paragraph overview plus dedicated detail view. Added semantic block rows, full lyrics/meaning reading layout, direct grammar sections, playback-followed detail switching, real-time per-line sync with shadow playback, stable status slots, and updated renderer contracts/tests. Verified renderer, typecheck, build, architecture, lyrics grammar, playback interlude, and Electron geometry/interaction checks.

### Git Commits

| Hash | Message |
|------|---------|
| `c4b0529` | feat(desktop): redesign grammar study as paragraph overview and detail |

### Status

[OK] **Completed**


## Session 53: Player progress lyric preview
<!-- trellis-session: v=2 fp=367fdc59b634b92f -->

**Date**: 2026-10-29
**Task**: Player progress lyric preview
**Branch**: `codex/shadowing-segment-tail-lyric-sync`

### Summary

Added a compact progress-bar chapter marker that previews the current audio lyric or video subtitle at the hovered/dragged time, with original-text-only display, two-line clamping, measured edge clamping, stale-media refresh, pointercancel cleanup, focused renderer tests, DESIGN/context/spec updates, and version 0.58.0. Verified renderer tests, desktop build, architecture gates, theme tokens, and live light/dark audio/video behavior.

### Git Commits

| Hash | Message |
|------|---------|
| `97ed5d6` | feat(desktop): preview lyrics on player progress hover |
| `a858600` | chore(task): track progress bar lyric preview |

### Status

[OK] **Completed**


## Session 54: 歌词语法 Sidecar v2：重复复用与独立语义审计
<!-- trellis-session: v=2 fp=0fa1e8974e52593e -->

**Date**: 2026-10-30
**Task**: 歌词语法 Sidecar v2：重复复用与独立语义审计
**Branch**: `codex/lyrics-grammar-sidecar-v2`

### Summary

将歌词语法 Sidecar 升级为 v2-only：精确重复组、canonical occurrence、组合式 meaning、独立语义审计与完整哈希链；SakuraUta core/main/renderer 同步支持 v2 并拒绝 v1。

### Main Changes

- make-skills 新增 v2 Schema、重复候选、candidate freeze、semantic audit 与阶段隔离证明
- SakuraUta 只接受 Schema v2；v1 返回 unsupported-schema-version 且不阻断歌词播放
- 段落总览/详情增加块级共享行提示，不增加逐项复用徽标
- 真实 ときめきエモーション 已通过 grammar→audit→finalize 并升级为 v2

### Git Commits

| Hash | Message |
|------|---------|
| `883df79` | chore(skills): rename grammar sidecar schema to v2 |
| `21e8bca` | feat(skills): add v2 repetition reuse and semantic audit |
| `f797bc7` | fix(skills): clean tokimeki fixture punctuation |
| `a83b630` | feat(core): accept lyrics grammar sidecar v2 |
| `ff79883` | feat(desktop): show block-level shared lyric cues |
| `8348fa6` | docs(lyrics): document sidecar v2 and release 0.59.0 |

### Testing

- [OK] generator selftest 39/39；translator diff clean
- [OK] check:lyrics-grammar 17/17；core 50/50；renderer 281 passed/1 skipped
- [OK] typecheck、check:architecture 11/11、desktop build 通过
- [OK] 1920×1030 与 900×700、亮暗主题、共享提示、双栏/堆叠、听本段实机通过

### Status

[OK] **Completed**


## Session 55: 歌词语法 Sidecar 测试夹具瘦身
<!-- trellis-session: v=2 fp=876edac236ac3fed -->

**Date**: 2026-10-30
**Task**: 歌词语法 Sidecar 测试夹具瘦身
**Branch**: `codex/lyrics-grammar-fixture-cleanup`

### Summary

将带具体曲名的 tokimeki 夹具改为中性 repetition 夹具，移除可由临时测试生成的完整派生链，保留三段共享副歌、变化尾部、override、审计和哈希链覆盖。

### Main Changes

- 生成器 repetition fixture 收敛为 source/translated/semantic draft/sidecar 五个文件
- SakuraUta 仅保留 source/translated/sidecar；完整 prepare→audit→finalize 在临时目录重建
- 同步 README、ACCEPTANCE、catalog、golden vectors 与测试 JSONL 引用

### Git Commits

| Hash | Message |
|------|---------|
| `d5eec77` | chore(skills): rename repetition fixture |
| `1176d26` | refactor(skills): shrink repetition fixture |
| `3c41a01` | chore(test): rename repetition fixture |
| `5702932` | test: shrink repetition grammar fixture |

### Testing

- [OK] generator selftest 39/39
- [OK] check:lyrics-grammar 17/17（含 external generator）
- [OK] core 50/50；renderer 281 passed / 1 skip；typecheck、architecture、build 通过

### Status

[OK] **Completed**


## Session 56: make-skills Markdown 格式规范
<!-- trellis-session: v=2 fp=b402f8f1a749fa69 -->

**Date**: 2026-10-30
**Task**: make-skills Markdown 格式规范
**Branch**: `codex/make-skills-markdown-formatting`

### Summary

为 make-skills 建立 Prettier Markdown 规范：自然段落不按固定宽度硬换行，新增 AGENTS/CLAUDE、npm 格式化脚本和 lockfile，并统一全部 Markdown 排版。

### Main Changes

- 新增 prettier.config.cjs、package.json、package-lock.json、.gitattributes、AGENTS.md、CLAUDE.md
- 全仓 38 个 Markdown 文件统一格式化，仅改变排版与 Markdown 等价结构
- lyrics-translator 仅发生 Prettier 排版变化，指令含义、链接、Frontmatter 与代码块内容不变

### Git Commits

| Hash | Message |
|------|---------|
| `7096ae6` | chore: add Markdown formatting tooling |
| `3cdf889` | style(markdown): normalize prose wrapping |

### Testing

- [OK] npm run format:md：通过且幂等
- [OK] npm run check:md：通过
- [OK] git diff --check、npm ci --dry-run、git check-ignore：通过
- [OK] 38 个 Markdown：0 Frontmatter/代码块语义差异；正文、表格、链接结构对比通过

### Status

[OK] **Completed**


## Session 57: 分词词典按需下载、本地删除与 dialog 重构
<!-- trellis-session: v=2 fp=b728114a0a7c295b -->

**Date**: 2026-11-02
**Task**: 分词词典按需下载、本地删除与 dialog 重构
**Branch**: `main`

### Summary

完成分词词典按需下载：设置页六套下载/删除（日语可选，ko/zh 仅下载）、缺词典 enrich 跳过且不写缓存、下载后串行重载并补 enrich；安装包移除内置词典。新增删除确认弹窗、--ok-danger-strong、共享 reka-ui dialog 视觉/动效/手型；版本 0.60.0 + ADR-0052。typecheck/test/check:renderer/check:architecture/check:search-recall/package/packaged smoke 全绿；打包态 E2E 验证下载/删除/恢复。

### Git Commits

| Hash | Message |
|------|---------|
| `b7dda54` | feat(dictionary): 分词词典按需下载与本地删除 |

### Status

[OK] **Completed**


## Session 58: AGENTS 分层与项目验证 skill
<!-- trellis-session: v=2 fp=2fa58f7e05f3eedb -->

**Date**: 2026-11-02
**Task**: AGENTS 分层与项目验证 skill
**Branch**: `main`

### Summary

完成 AGENTS 上下文分层：三份 AGENTS 合计 14,105→3,995 token；验证清单迁入 project-verify skill（12 references）并经 gitignore 窄例外入库；新增 UI 组件契约与 ui-stack-single 门禁、check:agents-budget；删除 .github/instructions 两个重复文件；修复 root typecheck/test/build 的 --filter 空转；补 ADR-0053 与 change-log 0.60.1。

### Git Commits

| Hash | Message |
|------|---------|
| `77416d1` | docs(agents): 收敛 AGENTS 上下文并新增项目验证 skill |

### Status

[OK] **Completed**


## Session 59: 分词调试页：词典即语种
<!-- trellis-session: v=2 fp=d4651d0b65dff684 -->

**Date**: 2026-11-03
**Task**: 分词调试页：词典即语种
**Branch**: `main`

### Summary

修复 /api/tokenize 未传语种上下文导致纯汉字行必判 zh：LanguageContext 新增 forcedLanguage（仅调试页注入），整段按所选词典语种强制路由；下拉放开已安装的中/韩词典；engine 增 dictionary/language。验证：typecheck/architecture/renderer/build 全过，520 tests / 519 pass / 1 skip / 0 fail；实机 Sudachi 示例四行全 ja、金輪際=こんりんざい/名詞，IPADIC 试跑提示、CC-CEDICT/ko-dic 整段 zh/ko、零副作用均实测通过。

### Git Commits

| Hash | Message |
|------|---------|
| `044e4e9` | fix(tokenizer): 词典即语种，修复纯汉字行误判中文 |

### Status

[OK] **Completed**


## Session 60: 分词调试页：左右分栏与左栏控件细化
<!-- trellis-session: v=2 fp=53b15f2f8cffd20c -->

**Date**: 2026-11-03
**Task**: 分词调试页：左右分栏与左栏控件细化
**Branch**: `main`

### Summary

分词调试页改为宽容器左右分栏（≥1100px，左栏 360px + 右栏 flex），窄容器堆叠；左栏词典置顶不换行、说明收进 Info tooltip、计数移到标题下方、动作行只用 Secondary；右栏页签改 surface-2 + 中文「分词流/词表」，顶部两个动作改 Secondary 并带品牌弱态，分词流词块底边对齐。验证：typecheck/architecture/renderer/build 全过；1536/1920/1280/1230/1130/900 多档 CDP 几何、词表、弹窗、焦点顺序与词块 bottom 实测通过；无页面滚动。

### Git Commits

| Hash | Message |
|------|---------|
| `7fa0b86` | feat(tokenizer): 分词调试页左右分栏与左栏控件细化 |

### Status

[OK] **Completed**


## Session 61: 日语专用 NLP 与全语言原文搜索
<!-- trellis-session: v=2 fp=79b6802c27ca0670 -->

**Date**: 2026-11-04
**Task**: 日语专用 NLP 与全语言原文搜索
**Branch**: `main`

### Summary

官方 NLP 收敛为日语：非 ja 行只保存原文，不生成 token / 缓存；新增独立原文搜索、双模式 UI、查询形态排序、历史 v2 与设置页官方词典口径；补 ADR-0054、术语与 change-log 0.62.0；包测试 539 / 537 pass / 2 skip，渲染测试 322 / 321 pass / 1 skip，架构与召回 golden 通过。

### Git Commits

| Hash | Message |
|------|---------|
| `5aa24d7` | feat(search): 日语专用 NLP 与全语言原文搜索 (0.62.0) |

### Status

[OK] **Completed**


## Session 62: 搜索结果后端分页与命中队列按需续页
<!-- trellis-session: v=2 fp=4077b9ac16f9710e -->

**Date**: 2026-11-05
**Task**: 搜索结果后端分页与命中队列按需续页
**Branch**: `main`

### Summary

实现 @okashi/search 组粒度分页（searchPage/searchRawPage、cursor、仅当前页 token 水合）；搜词页后端翻页并保持返回滚动/选中；命中队列自持游标、整页续取、DOM 整页揭示与底部「显示更多」网络入口。门禁：typecheck、544 包测试、349 renderer、architecture 12/12、search-recall 3/3、桌面 build；桌面冒烟验证 の/君翻页、队列 252→458 与底部加载更多。

### Git Commits

| Hash | Message |
|------|---------|
| `cce3a7e` | feat(search): 搜索结果后端分页与命中队列按需续页 (0.63.0) |

### Status

[OK] **Completed**


## Session 63: 顶层视图状态保留与滚动恢复
<!-- trellis-session: v=2 fp=cdd4194054bfc51e -->

**Date**: 2026-11-05
**Task**: 顶层视图状态保留与滚动恢复
**Branch**: `main`

### Summary

全量 KeepAlive 缓存 7 个顶层视图；新增 useScrollRestore（激活时同步恢复 + 有界重试）接入列表/目录树/词频/设置/分词/右栏歌词与视频；移除进入 folders 的展开态复位；全屏队列列表按 queueRevision+mode 记忆 scrollTop/renderLimit。切页矩阵与右栏 3000、队列 500、关闭重开面板均实测保持。门禁：typecheck、544 包测试、352 renderer、architecture 12/12、search-recall 3/3、桌面 build。

### Git Commits

| Hash | Message |
|------|---------|
| `5868d93` | feat(desktop): 顶层视图状态保留与滚动恢复 (0.64.0) |

### Status

[OK] **Completed**


## Session 64: Anki 音频切片：媒体注册、区间对齐与所听即得导出
<!-- trellis-session: v=2 fp=655012535b004dd6 -->

**Date**: 2026-11-09
**Task**: Anki 音频切片：媒体注册、区间对齐与所听即得导出
**Branch**: `main`

### Summary

修复 mediaPath 留空时静默不出音频：切片经 AnkiConnect storeMediaFile 登记媒体库，删除手填 collection.media 设置；音频成为制卡必经步骤。切片区间复用 getDisplayLineEndTime，与影子跟读同起止（ffprobe 2.038s/0.731s，无 padding）。导出按 audio.songVolume（主控×歌曲补偿，钳位 0..1）缩放，volumedetect 实测 gain=1/0.1 差 20 dB。真实 Anki E2E：added+appended、媒体 dirty=1、临时笔记/媒体/牌组已清理。门禁：typecheck/architecture/check:renderer 359/358/1、build 全绿；版本 0.64.1。

### Git Commits

| Hash | Message |
|------|---------|
| `98899fc` | fix(desktop): Anki 制卡音频切片注册与所听即得导出 (0.64.1) |

### Status

[OK] **Completed**


## Session 65: Anki 弹窗重构：共享 Dialog、选行与列表精修
<!-- trellis-session: v=2 fp=87e2f68af9cde9eb -->

**Date**: 2026-11-09
**Task**: Anki 弹窗重构：共享 Dialog、选行与列表精修
**Branch**: `main`

### Summary

AnkiCardDialog 迁入 components/anki 并复用 DialogScrollContent：overlay 覆盖底栏、200ms 入场、focus trap/Esc/外点关闭、焦点归还；打开自动定位命中行。后续 0.64.3：±N 快选改为替换（selectRangeTimes + 4 例单测）；删除 Back 预览并将空间还给列表（403→486 / 621→703），列表项 8px 卡片、选中 brand token、命中徽标、译文同列、已选行数；修复搜索历史隐藏测量副本导致的搜词页横向滚动（overflow-clip）。验证：typecheck/architecture/check:renderer 363/362/1/build 全绿；Electron 1920 证据。

### Git Commits

| Hash | Message |
|------|---------|
| `0c8b18f` | refactor(desktop): 抽离 AnkiCardDialog 到 feature 目录 |
| `a919536` | fix(desktop): Anki 弹窗复用共享 Dialog 并定位命中行 (0.64.2) |
| `be1fb85` | fix(desktop): Anki 弹窗选行与列表精修、搜索横向滚动修复 (0.64.3) |

### Status

[OK] **Completed**


## Session 66: 0.65.0 歌词元信息分词与词卡制卡
<!-- trellis-session: v=2 fp=37b72664ef2e434c -->

**Date**: 2026-11-10
**Task**: 0.65.0 歌词元信息分词与词卡制卡
**Branch**: `main`

### Summary

0.65.0：/api/lyrics-metadata 输出 songId+tokens；歌词元信息分词模式（统一 surface-2 词块、surface-1 纸面）；词卡弹窗内 Anki（最终在词性行右侧、头部只留圆形音频图标、无关闭 X）；词卡层级 z-60/70、行内操作条图标化。门禁：metadata 5/5、interlude 20/20、renderer 364 pass/1 skip、theme 4/4、architecture 12/12、desktop build 通过。

### Git Commits

| Hash | Message |
|------|---------|
| `533fc51` | feat(desktop): 歌词元信息词元数据层 (0.65.0) |
| `bc05a48` | feat(desktop): 歌词元信息分词、词卡制卡与弹窗重排 (0.65.0) |
| `4fab9e7` | chore(release): 0.65.0 文档、规范与版本 |

### Status

[OK] **Completed**


## Session 67: 词性语义色板与 5 类展示分类 (0.66.0)
<!-- trellis-session: v=2 fp=91ca01f710a4a49f -->

**Date**: 2026-11-10
**Task**: 词性语义色板与 5 类展示分类 (0.66.0)
**Branch**: `main`

### Summary

为词性标签建立 5+中性语义色板与 PosCategory 展示层；五处消费方统一映射；8+1 废弃；不改 raw pos/统计/召回。

### Main Changes

- 新增 @okashi/core PosCategory：名詞/動詞/形容詞系/修飾/付属語/その他；IPADIC な-形容词、接尾/接頭辞边界已覆盖。
- 五处词性标签统一 5+中性映射；chip 背景锚定 surface-2 8% 实底，双主题对比度 ≥4.5:1。
- DESIGN/CONTEXT/glossary/前端规范/change-log 与 root+desktop 0.66.0 同步。

### Git Commits

| Hash | Message |
|------|---------|
| `b74a3f4` | feat(desktop): 词性语义色板与 5 类展示分类 (0.66.0) |
| `8452f2a` | chore(release): 0.66.0 文档、规范与版本 |

### Testing

- [OK] core 58/58；typecheck；pnpm test fail 0；architecture 12/12；theme 4/4；renderer 365/364/1 skip；desktop build。
- [OK] 实机双主题 6 类色/词形统一/读音品牌色；1536/1202/902 无横向溢出；词卡、词表、词频表、歌词元信息、播放面板均实测。

### Status

[OK] **Completed**

### Next Steps

- 当前句学习面密度与辞書形：紧凑 3 列卡、base 行、罗马音 hover；待建任务/实现。
