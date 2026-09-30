# 技术设计：批次 A —— 命名规范落地与零 schema 收敛

> 父任务：`.trellis/tasks/09-19-index-schema-naming`
> 规范正文：`docs/adr/0030-index-schema-naming-conventions.md`
> 本文件只写**本批次的具体改动形状**，不复述规范。

## 1. 边界

**碰**：文档（`ADR-0027` / `AGENTS.md` / `glossary.md` / spec guides）、`packages/core`（枚举 + 断言 + 测试）、`packages/indexer`（`StatJob` 字段名、`media_kind` 读取点断言、注释）。

**不碰**：任何 `CREATE TABLE` / `ALTER TABLE` / `PRAGMA` 写操作；`apps/desktop` 的查询语句；`packages/lyric-parser`；`packages/jp-nlp`。

机械验收：`git diff` 中不得出现 SQL DDL 的变化。

## 2. 逐项设计

### 2.1 `StatJob.kind` → `jobKind`（`packages/indexer/src/scanner.ts`）

现状（`:595-598`）：

```ts
interface StatJob {
  ...
  kind: 'lrc' | 'subtitle' | 'audio' | 'video';
```

使用点：`:636`（`kind: candidate.mediaKind === 'video' ? 'subtitle' : 'lrc'`）、`:642`（`'video' : 'audio'`）、
`:648` 的 `mapWithConcurrency(statJobs, ...)` 回调里读取。

改动：定义处与全部读取处改 `jobKind`。取值域与语义**一字不改**。

不合并 `MediaKind` 的理由：`StatJob` 的四个取值里，`'lrc' | 'subtitle'` 表达的是「文本文件是歌词还是字幕」，
`'audio' | 'video'` 表达的是「媒体文件是音频还是视频」—— 同一份 job 数组里两种维度并存。
它是**扫描期的文件分类**，与入库后的媒体身份（`MediaKind`）取值域重合纯属巧合。

### 2.2 `MEDIA_KINDS` + 运行时断言（`packages/core/src/index.ts`）

导出形状（与既有 `VIDEO_SONG_ID_PREFIX` 同风格，纯 TS、无依赖）：

```ts
export const MEDIA_KINDS = ['audio', 'video'] as const;

export function isMediaKind(value: unknown): value is MediaKind;
```

要求：

- `MEDIA_KINDS` 是 `MediaKind` 取值的唯一真源；类型与集合的一致性由测试断言（§2.5），不靠人眼。
- `isMediaKind` 必须是**谓词函数**（`value is MediaKind`），供调用方做类型收窄。
- 不得引入第二个「媒体种类」词汇（如 `mediaType`）—— 全仓已确认 0 命中，保持如此。

### 2.3 读取点断言（`packages/indexer/src/index.ts:825` / `:847`）

现状：`readSongStates` 把 DB 行映射为 `lrcPath` / `audioPath` 等（`media_kind` 亦在其中）。

改动：读出的 `media_kind` 过 `isMediaKind`：

- 合法 → 原样使用；
- 非法 → **按 `'audio'` 兜底 + 告警一次**（每个索引器实例只告警一次，避免刷屏）。

为什么是兜底 + 告警而不是抛错：`media_kind` 是 0.29.0 的后加列，老库缺列时既有代码已按 `'audio'` 兜底
（`search/src/index.ts:108`、`fileResolver.ts:247`）。把这条既有约定改成抛错会让老库直接不可用 —— 超出本批次范围。

为什么必须告警：项目有「静默降级」的历史包袱（见 `docs/glossary.md` 该条目）。非法值不告警 = 又一个静默降级。

### 2.4 文档改动

| 文件 | 改动 |
| --- | --- |
| `docs/adr/0027-media-model-generalization.md` | 在 §3 与「后果 · 后续重构方向」各加一条分叉说明块，指明已被 ADR-0030 取代。**原文一字不删** |
| `AGENTS.md` | 「验证要求」节增一条事实提示（版本号 + 三个 RENAME/DROP 能力 + 「不需要重建」+ 探测式迁移惯例） |
| `docs/glossary.md` | `:122`「媒体 kind 维度」条目加失效标记与指向 ADR-0027 |
| `.trellis/spec/guides/repository-architecture-and-operations.md` | 增一行指针 → ADR-0030 |
| `CONTEXT.md` | **只核对不改**（纯词汇表；无代码标识） |
| `packages/indexer/src/index.ts:1236-1240` | 列旁注释增「目标名见 ADR-0030 §2，改名在批次 B」 |
| `packages/core/src/index.ts:32-36` | `VIDEO_SONG_ID_PREFIX` 注释增「无 `AUDIO_*` 对称常量是有意为之」 |

### 2.5 契约测试（`packages/core/tests/media-kind.test.ts`）

断言集：

1. **前缀往返**：对任意 `x`，`isVideoSongId(VIDEO_SONG_ID_PREFIX + x)` 为真；`stripMediaPrefix(VIDEO_SONG_ID_PREFIX + x) === x`；`mediaKindOfSongId(VIDEO_SONG_ID_PREFIX + x) === 'video'`。
2. **无前缀不变**：`isVideoSongId(x)` 为假；`stripMediaPrefix(x) === x`；`mediaKindOfSongId(x) === 'audio'`。
3. **幂等**：`stripMediaPrefix(stripMediaPrefix(s)) === stripMediaPrefix(s)`（双重剥离不出错）。
4. **枚举一致**：`MEDIA_KINDS` 的每个元素都满足 `isMediaKind`；`isMediaKind` 对非集合值（`'subtitle'` / `''` / `null` / `undefined` / `1`）为假。
5. **不误伤**：`isMediaKind('subtitle')` 为假 —— 明确 `StatJob` 的取值域**不属于** `MediaKind`（防后人合并）。

测试框架：`tsx --test`（`packages/core/package.json` 的 `test` 脚本 = `tsx --test tests/**/*.test.ts`），与既有测试同形。

⚠️ 注意 `packages/search/tests/media-kind.test.ts` **已存在同名文件**（在不同包）。本文件在 `packages/core/tests/` 下，
命名冲突只在阅读时可能造成混淆；如需避免，可命名为 `media-kind-contract.test.ts`。

## 3. 与批次 B 的接口

| 批次 A 交付 | 批次 B 如何使用 |
| --- | --- |
| `MEDIA_KINDS` / `isMediaKind` | B 改列名后，`media_kind` 的取值域不变 → 断言继续有效；B 的「列名清单断言」与它同文件族 |
| `video:` 前缀往返测试 | B **不得**改动前缀行为（前缀是 songId 命名空间的属性，与列名无关）—— 该测试是 B 的防误伤网 |
| `StatJob.jobKind` | B 不得回退或二次改名 |
| ADR-0027 的分叉说明 | B 完成后父任务负责把「后续重构方向」条目标为已实施 |

## 4. 风险

| 风险 | 处置 |
| --- | --- |
| `packages/core` 导出变化后忘了 `pnpm build` → 下游拿到旧 `dist` | 门禁第一步就是 `pnpm build`；记进提交前自查 |
| 断言告警打进 renderer 控制台造成噪声 | 告警只在索引器侧、每实例一次 |
| 改 `scanner.ts` 影响扫描性能/正确性 | 纯字段改名；`StatJob` 是局部接口，不导出 → 影响面封闭在单文件 |
| `glossary.md` 被顺手大改 | 只标 `:122` 一条；其余不动 |
| 误把「CONTEXT.md 加映射」当成待办 | 已在父 prd §决策轮自我修正里明确撤回 |
