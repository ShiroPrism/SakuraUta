# 内容迁移映射（原文 → 新位置）

> 基线：`research/snapshots/` 中的三份原始 AGENTS.md。处置分三类：**逐字**（文本可在新位置全文检索到）、**压缩**（语义保留、表述收紧）、**去重**（由更权威位置承担）。验证条目全部逐字迁移。

## 根 `AGENTS.md`

| 原文 | 新位置 | 处置 |
| --- | --- | --- |
| L1-9 标题 / 产品名 / 内部名 / 版本纪律 | 根 L1-4 + ADR-0047 | 压缩 |
| L10-15 作用域 | 根 L7-10 | 压缩 |
| L16-25 核心边界 | 根 L11-19 | 压缩（全部硬约束保留） |
| L26-32 四条边界 | 根 L20-26 + ADR-0038 | 压缩（细节回退 ADR） |
| L33-39 两条元规则 | 根 L27-32 | 压缩 |
| L40-60 改动入口（18 行） | 根 L33-45（8 组） | 压缩 + 归类 |
| L61-70 仓库结构 | 根 L46-52 | 压缩 |
| L71-84 常用命令 | 根 L53-66 | 保留 |
| L85-93 验证要求 | 根 L67-75 + `.agents/skills/project-verify/SKILL.md` 门禁索引 | 压缩 + 下沉 |
| L94-102 文档索引 | 根 L76-86（新增 skill / guide / ADR-0053） | 扩展 |
| L103-116 文档维护 | 根 L87-93（规则）+ `.trellis/spec/guides/doc-and-artifact-placement.md`（详细说明，逐字） | 压缩 + 迁移 |

## `apps/desktop/AGENTS.md`

| 原文 | 新位置 | 处置 |
| --- | --- | --- |
| L1-8 标题 / 产品名 | 根 AGENTS.md | 去重 |
| L9-17 目标与边界 | desktop §目标与边界 | 压缩 |
| L18-25 与 Trellis Spec 分工 | desktop §目标与边界（合并） | 压缩 |
| L26-40 目录结构 | desktop §目录结构 | 压缩（ownership 与硬约束保留） |
| L41-47 新增 main/ 子模块约束 | desktop 同名章节 | 压缩 |
| L48-56 本地约定 | desktop 同名章节；UI 规则升级为一行 + `ui-component-contract.md` | 压缩 + 升级 |
| L57-65 常用命令 | desktop 同名章节 | 保留 |
| L66 验证重点 heading | desktop §验证重点（路由段） | 压缩 |
| L68 通用改动 | `references/desktop-smoke.md` | 逐字 |
| L69 索引族 / worker / 取消 | `references/desktop-index.md` | 逐字 |
| L70 两层闸门 / 写锁 | `references/desktop-index.md` | 逐字 |
| L71 数据库访问 | `references/desktop-index.md` | 逐字 |
| L72 传输 / handler / apiClient | `references/desktop-smoke.md` | 逐字 |
| L73 曲库路径校验 / 临时夹具 | `references/desktop-index.md` | 逐字 |
| L74 App shell / 路由 | `references/desktop-shell.md` | 逐字 |
| L75 搜索 UI / 召回 | `references/desktop-search.md` | 逐字 |
| L76 跨语言 / 汉字 | `references/desktop-search.md` | 逐字 |
| L77 Anki | `references/desktop-anki.md` | 逐字 |
| L78 歌词 / 播放器 / 队列 | `references/desktop-playback.md` | 逐字 |
| L79 全屏播放面板标题栏 | `references/desktop-shell.md` | 逐字 |
| L80 外壳标题栏 | `references/desktop-shell.md` | 逐字 |
| L81 窗口状态单例 | `references/desktop-shell.md` | 逐字 |
| L82 滚动歌词首屏定位 | `references/desktop-playback.md` | 逐字 |
| L83 曲库路径 / 重建进度 | `references/desktop-index.md` | 逐字 |
| L84 重建提醒 | `references/desktop-index.md` | 逐字 |
| L85 分词调试页 | `references/desktop-tokenizer.md` | 逐字 |
| L86 token 展示口径 | `references/desktop-tokenizer.md` | 逐字 |
| L87 词典弹窗 | `references/desktop-tokenizer.md` | 逐字 |
| L88 TTS / 插曲 / 引擎回收 | `references/desktop-tts.md` | 逐字 |
| L89 分词词典配置 | `references/desktop-tokenizer.md` | 逐字 |
| L90 词典按需下载 | `references/desktop-tokenizer.md` | 逐字 |
| L91 词典 UI CTA | `references/desktop-tokenizer.md` | 逐字 |
| L92 词典试跑 | `references/desktop-tokenizer.md` | 逐字 |
| L93 影子播放 | `references/desktop-playback.md` | 逐字 |
| L94 视频单句试听 | `references/desktop-playback.md` | 逐字 |
| L95 字幕结束时间 | `references/desktop-playback.md` | 逐字 |
| L96 输出设置 / 音量补偿 | `references/desktop-playback.md` | 逐字 |
| L97 译文 / 文本可选性 | `references/desktop-playback.md` | 逐字 |
| L99 外部歌单导入 | `references/desktop-import.md` | 逐字 |
| L100 在线歌单 / 远程曲目 | `references/desktop-online-playlist.md` | 逐字 |
| L102-108 文档索引 | 根 AGENTS.md | 去重 |
| L109-112 文档维护 | 根 AGENTS.md + guide | 去重 |

## `packages/AGENTS.md`

| 原文 | 新位置 | 处置 |
| --- | --- | --- |
| L1-7 标题 / 包版本纪律 | packages L1-6 | 压缩 |
| L8-16 目标与边界 | packages 同名章节 | 压缩 |
| L17-22 与 Trellis Spec 分工 | packages §目标与边界（合并） | 压缩 |
| L23-37 包职责 | packages §包职责 | 压缩（硬规则保留） |
| L38-48 常用命令 | packages 同名章节 | 保留 |
| L49-59 变更要求 | packages 同名章节 | 压缩 |
| L60-75 验证重点（13 条） | `references/packages.md`（L62-74 逐字） | 逐字 |
| L76-82 文档索引 | packages L53-56 | 压缩 |
| L83-87 文档维护 | 根 AGENTS.md + guide | 去重 |

## UI 规则

| 原文 | 新位置 | 处置 |
| --- | --- | --- |
| `apps/desktop/AGENTS.md:53`「UI 组件优先使用现有 shadcn-vue 组件」 | `ui-component-contract.md`（升级为可执行契约）+ desktop 一行约束 + `ui-stack-single` 门禁 + `references/ui-components.md` | 升级 |
| 用户记忆中的「优先复用 reka-ui 组件」 | 考古确认从未存在；不恢复 | 事实澄清 |

## 新增内容

| 文件 | 作用 |
| --- | --- |
| `.agents/skills/project-verify/SKILL.md` + `references/*` | 模块级验证事实源 |
| `.trellis/spec/frontend/ui-component-contract.md` | UI 组件复用契约 |
| `.trellis/spec/guides/doc-and-artifact-placement.md` | 文档维护详细说明 |
| `tests/check-agents-budget.mjs` + `pnpm check:agents-budget` | 体积预算门禁 |
| `tests/check-architecture.mjs` 的 `ui-stack-single` gate | UI 库 / 图标库唯一性 |
| `.github/instructions/*.md` 的指针更新 | 消除第二真相 |
| `.trellis/spec/frontend/index.md` 的指针更新 | 指向 skill references |
| `docs/adr/0053-agent-context-layering.md` | 四层架构与验证派遣决策 |
| `change-log/<next-patch>.md` | 本次工程流程变化 |
