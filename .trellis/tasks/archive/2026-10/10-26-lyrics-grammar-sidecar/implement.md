# 歌词语法分析 Sidecar：实施总计划

## Dependency Order

```text
Schema + fixtures
      │
      ├─ external generator contract
      │
      └─ reader types + validation
                 │
                 ├─ HTTP endpoint
                 │
                 └─ UI rendering
                            │
                            └─ validation + end-to-end acceptance
```

## Phase 0 — Contract Freeze

- [ ] 冻结 Sidecar Schema v1。
- [ ] 冻结 `lineId` 输入与 `lrcProjectionHash` 规范化。
- [ ] 冻结五个读取状态。
- [ ] 冻结“LRC 是逐行翻译唯一权威”。
- [ ] 冻结“仅本地音频 LRC；视频/远程 unsupported”。
- [ ] 冻结“无内嵌 HTML”。

Gate: 父任务与四个子任务的 PRD / design 相互无冲突。

## Phase 1 — Generator Child

- [ ] 定义外部 Skill 输入输出契约。
- [ ] 产出 Schema、跨行样例与环境无关 validator 设计。
- [ ] 明确 `lyrics-translator` 黑盒复用边界。
- [ ] 不修改现有 `lyrics-translator`，只产出规划。

Gate: 样例能通过 Schema；样例中的 LRC 译文与 JSON 分析职责分离。

## Phase 2 — Reader Child

- [ ] 共享类型与 Schema 版本进入 `@okashi/core` 或等价共享边界。
- [ ] 新增 `grammarSidecar` service。
- [ ] 只经现有 `resolveTextPath` / `resolveSongMediaKind` 获取路径和媒体类型。
- [ ] 实现 bounded read、JSON parse、Schema validation、projection hash。
- [ ] 实现行、范围、引用与 block/phrase 交叉校验。
- [ ] 新增 HTTP handler，只做 transport。
- [ ] 更新 `apiClient` 与 renderer 类型。

Gate: `ready/missing/unsupported/invalid/stale` 五态由离线测试钉住。

## Phase 3 — UI Child

- [ ] 确定挂载点：现有播放页 / 全屏播放面板歌词区域。
- [ ] 不修改 LRC 歌词与译文显示口径。
- [ ] 渲染语义块、短语、关系、语法说明、学习释义、不确定性。
- [ ] 当前播放行 → 所属块/短语的高亮。
- [ ] 五态（`ready` / `missing` / `unsupported` / `invalid` / `stale`）非阻断展示。
- [ ] 无 HTML 注入。

Gate: 关闭/缺失 sidecar 时原播放与歌词行为逐字不变。

## Phase 4 — Validation Child

- [ ] 建立环境无关夹具：本地音频 + LRC + JSON、双语 LRC、同时间戳多行、重复歌词、跨行长句、多语言混合、emoji / 组合字符、stale / invalid / missing / unsupported。
- [ ] 翻译回归：原有 LRC 译文不变。
- [ ] 播放回归：播放、搜索、单句试听、滚动歌词。
- [ ] 人工质量集：至少 ja / ko / zh / en 各一组。
- [ ] 补充 change-log 与验收记录。

Gate: 全部验收标准通过。

## Validation Commands

```bash
pnpm check:architecture
pnpm typecheck
pnpm test
pnpm check:renderer
pnpm --filter @okashi/desktop build
```

如触及字幕或搜索，再补：

```bash
pnpm check:subtitle-pairing
pnpm check:search-recall
```

但本设计明确不触及视频字幕，原则上不需要字幕门禁；若实现意外触碰，必须回到设计阶段。

## Review Gates

1. Schema 与行身份冻结后才写 reader。
2. reader 的 HTTP 契约冻结后才写 UI。
3. UI 只消费返回类型，不自行重新解释 sidecar。
4. 任何新增解析器、第二套 hash、第二套 JSON 校验都视为架构回归。
5. 不把 sidecar 放进 `song_lyrics` / `song_state` / `lyric_tokens`。

## Rollback

- Sidecar 是纯读取增强；移除入口后原歌词功能应立即恢复。
- 不修改 LRC、不修改数据库 schema、不新增写入路径，因此回滚不需要数据迁移。
- 若 UI 引发回归，先关闭语法面板入口，保留 reader 与服务层测试。
