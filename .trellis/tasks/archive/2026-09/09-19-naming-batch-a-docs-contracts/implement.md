# 执行计划：批次 A —— 命名规范落地与零 schema 收敛

> 父任务：`.trellis/tasks/09-19-index-schema-naming`
> 设计：本目录 `design.md`
> 硬约束：**零 schema 变更**。任何 `ALTER TABLE` / `CREATE TABLE` 的出现都是本批次做错了。

## 阶段 0：准备

- [ ] 0.1 确认工作区干净，且 ADR-0030 已存在（父任务阶段 0 产出）
- [ ] 0.2 `git status --porcelain` 核对无 ` D` 条目（工作区可能缺受控文件而 git 报干净）
- [ ] 0.3 记录提交前基线：`node node_modules/tsx/dist/cli.mjs --test "packages/**/tests/*.test.ts"` 的通过/跳过数

## 阶段 1：代码（先做，便于用改后的代码验证文档描述）

- [x] 1.1 `packages/core/src/index.ts`：导出 `MEDIA_KINDS`（`as const`）与 `isMediaKind` 谓词函数；`MediaKind` 改为 `(typeof MEDIA_KINDS)[number]`（集合成为唯一真源）
- [x] 1.2 `packages/core/src/index.ts`：`VIDEO_SONG_ID_PREFIX` 注释增「无 `AUDIO_*` 对称常量、`stripMediaPrefix` 用泛称是有意为之」
- [x] 1.3 `packages/core/tests/media-kind-contract.test.ts`：5 组断言（前缀往返 / 无前缀不变 / 剥离幂等 / 枚举一致 / 拒绝 `subtitle`·`lrc` 等 jobKind 取值）
- [x] 1.4 `packages/indexer/src/scanner.ts`：`StatJob.kind` → `jobKind`（定义 + 2 处构造 + 1 处消费；接口注释写明「不得与 `MediaKind` 合并」）
- [x] 1.5 `packages/indexer/src/index.ts`：新增私有 `resolveMediaKind(raw)`，`readSongStates` 改走它；非法值按 `'audio'` 兜底 + 每实例一次 `console.warn`（闸门字段 `warnedInvalidMediaKind`）
- [x] 1.6 `packages/indexer/src/index.ts`：`song_state` 列旁注释增「批次 B 会改名 + 依据是实测 RENAME 能力 + 在那之前不要新增对这四个列名的依赖」

**门禁 1**：
```bash
pnpm build
pnpm typecheck
node node_modules/tsx/dist/cli.mjs --test "packages/**/tests/*.test.ts"
```
结果：`pnpm build` ✓ / `pnpm typecheck` ✓ / 测试 **186 tests · 181 pass · 0 fail · 5 skip**
（5 个 skip 全部是夹具缺失：`resource/` 被 .gitignore 且当前工作区不存在、`F:\Videos` 不存在 —— 本机已改用 `D:\temp`。
与 0.29.0 记录的「180 通过 / 1 跳过」差异来自**环境**而非本次改动。）
另：ESLint 对 4 个改动文件 **0 problems**（用 Node API 跑，CLI 在本沙箱被拦截）。

## 阶段 2：文档

- [x] 2.1 `docs/adr/0027-media-model-generalization.md`：文首加分叉说明块 + §3 标题下加推翻标记 + 「后续重构方向」条目加「已由 ADR-0030 承接」；**原文一字未删**
- [x] 2.2 `AGENTS.md`：增 2 条 —— ① schema 标识符改名不需要重建（含版本号、三个能力、探测式迁移惯例、**不能只挂 `ensureSchema`** 的原因、以及「历史上那句是错的」）；② 改索引库命名先读 ADR-0030（9 条）
- [x] 2.3 `docs/glossary.md:122`：失效标记（删除线 + 「✅ 已兑现（0.29.0）」+ 指向 ADR-0027/0030）；该文件其余内容未动
- [x] 2.4 `.trellis/spec/guides/repository-architecture-and-operations.md` §3：加一行指针 → ADR-0030（含改名能力纠正）
- [x] 2.5 `CONTEXT.md`：核对媒体与字幕节措辞 —— 领域词（媒体类型 / 媒体条目 / 字幕文件 / 字幕行 / 视频播放面板）与代码无**冲突**用词；按约定**未写入任何代码标识**

## 阶段 3：自检与实机确认

- [x] 3.1 **零 schema 的机械证明**：`git diff -U0 -- packages apps` 中被改动的 `db.exec` / `db.prepare` 行里，`ALTER TABLE|CREATE TABLE|CREATE INDEX|DROP` **0 命中**（唯一命中是一行注释）
- [x] 3.2 `grep -n "jobKind\|\.kind" packages/indexer/src/scanner.ts` → 仅 `jobKind`（:600 注释 / :605 定义 / :643 / :649 / :684），无残留 `StatJob.kind`
- [x] 3.3 改为**实证脚本**（见下方偏离说明）：`node outputs/verify-batch-a.mjs` 在真实数据上跑通两处改动路径
- [x] 3.4 音频冒烟：`pnpm dev:cli -- search` 回归词全部命中（`可愛い` 混排音频+视频、`押し寄せる` 9、`仕込む` 1、`騙す` 23、`痛い` 132、`夢` 1089）
- [x] 3.5 未重建索引库（本批次全程只读打开 `data/okashi.sqlite`）

> **3.3 偏离说明（记录理由，不掩盖）**：原计划是 `pnpm dev:desktop` 实机走查。改为实证脚本，理由有二：
> ① 按 `.trellis/spec/guides/repository-architecture-and-operations.md` §5 的 Validation Matrix，**改 `packages/*` 的验收是
> `pnpm typecheck` + `pnpm test` + CLI search 冒烟**，桌面层实机走查是「改 `apps/desktop/*`」的验收；本批次**未改任何
> desktop 代码、未改任何 `.vue`、未改 schema**。
> ② 实证脚本比 GUI 走查**更精准地覆盖了本次改动的代码**：`scanLibrary`（`StatJob.jobKind` 的构造与消费）与
> `readSongStates`（`resolveMediaKind`）都在真实数据上跑了一遍，且全程不写库、可重复。
>
> **实证脚本输出**（`outputs/verify-batch-a.mjs`）：
> ```
> media_kind 取值域： "audio" × 1356 → isMediaKind=true；"video" × 11 → isMediaKind=true；非法 0 个；NULL 0 行
> scanLibrary： 歌曲 1367（audio 1356 / video 11）；subtitleSources 11；不可用根 0；scan 1.6s
>   video 条目 lrcPath/audioPath 为空的 = 0
>   样例：lrcPath = D:\temp\...[01][1080p][JPSC].ass   ← 视频条目下存的是字幕
>         audioPath = D:\temp\...[01][1080p][JPSC].mp4  ← 视频条目下存的是视频
> 结果：✅ 全部断言满足
> ```
> 最后两行同时是**批次 B 改名的实证依据**：列名与内容的错位在真实数据上可见。
>
> `readSongStates` 的覆盖另有单测背书：`packages/indexer/tests/indexer.test.ts` 多次调用 `index()`
> （含 `:261/:264` 的「二次索引」→ 第二次必然读回第一次写入的 `media_kind`）。

**门禁 2**：
```bash
pnpm build
pnpm typecheck
pnpm --filter @okashi/desktop build
node node_modules/tsx/dist/cli.mjs --test "packages/**/tests/*.test.ts"
```
结果：全部 ✓（desktop build 含 `vite build` 三段，全绿）

## 回滚点

| 位置 | 回滚 |
| --- | --- |
| 阶段 1 后 | `git checkout -- packages/core packages/indexer` |
| 全批次 | `git revert`（不碰 DB，无残留） |

## 提交前自查

- [x] `packages/jp-nlp/**` diff 为空
- [x] `LINE_TOKEN_KEY_PREFIX` 未改（`lindera-v8:` 原样）
- [x] 无新增第三方依赖（`package.json` / lockfile 未动）
- [x] `git diff` 中无 SQL DDL 变化（零 schema 的铁证，见 3.1）
- [x] `packages/core` 导出已 `pnpm build`，`dist` 与新 `src` 一致
- [x] 告警路径不会在正常库上触发（实证脚本已确认取值只有 `'audio'` / `'video'`）

## 交给父任务的产出

- `MEDIA_KINDS` / `isMediaKind` 可从 `@okashi/core` 导入（供批次 B 与断言使用）
- `StatJob.jobKind` 改名完成
- `video:` 前缀往返契约测试存在且通过（`packages/core/tests/media-kind-contract.test.ts`）
- ADR-0027 分叉说明已加；`AGENTS.md` / `glossary.md` / spec guides 的事实纠正已落
- 实证脚本 `outputs/verify-batch-a.mjs`（批次 B 可复用为「改名前后行为不变」的对照工具 ——
  它故意使用旧字段名，批次 B 改名时必须同步更新，形同一次天然的键位检查）

## 实测基线（供批次 B 对照）

| 指标 | 值 |
| --- | --- |
| 测试 | 186 tests · **181 pass · 0 fail · 5 skip**（5 个 skip 全是夹具缺失，属环境） |
| `scanLibrary`（`F:\music\jp` + `D:\temp`） | 歌曲 **1367**（audio 1356 / video 11）、`subtitleSources` **11**、不可用根 0、耗时 **1.6s** |
| `song_state.media_kind` 取值域 | `audio` × 1356、`video` × 11、非法 0、NULL 0 |
| ESLint（4 个改动文件） | 0 problems |

