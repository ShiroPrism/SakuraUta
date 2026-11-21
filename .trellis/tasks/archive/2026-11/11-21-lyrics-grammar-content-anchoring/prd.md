# 歌词语法 Sidecar 内容重锚与生成解耦

## Goal

让歌词语法分析 Sidecar 在“同一份歌词正文、不同时间轴/不同分发来源”的情况下继续可用，同时保留生成链的审计 provenance；修正 App 与生成器标题行投影口径不一致导致的整份 `stale`。

## Background / Confirmed Facts

- `Agitato` 的 JSON 与当前 LRC 正文一致，但 App 读出 `stale`：App 的 `parseLrcWithStats` 剔除 `[00:00.00]Agitato - 初星学園` 标题行，生成器 `parse_lrc_rows` 保留该行；同一 LRC 因此是 56 行 / `dea15f…` 对 57 行 / `e0d641…`。把生成器的 57 行投影喂给 `buildLrcTextProjection` 可精确复现 JSON 的 hash。取证见 `research/projection-divergence.md`。
- 2026-11-21 的 token 优化提交只新增 `scaffold_draft.py` / `audit_summary.py`，未改投影哈希或 LRC 解析；中断/重启不是本次 Agitato 过期的根因。
- 当前 `stale` 不阻断歌词、译文、搜索和播放，只阻断「段落解析」内容；用户看到的是分析面板不可用，不是歌词消失。
- 现有 `source.lrcProjectionHash` 覆盖正文顺序、毫秒时间、同时间戳序号与 NFC 原文；任何时间轴变化都会整份失效。该行为对“带行级外键的注释层”过于粗糙。
- 现有 schema 还要求块内成员行时间非递减；这使单行时间校准（例如 Under Pressure 的 `Why` 行）在重投影时被拒绝。

## Requirements

### R1. 标题行投影对齐

- App 的语法投影必须与生成器一致：保留 timed「标题 - 艺人」行；署名行、空行、无时间戳标签仍排除。
- 播放/搜索/索引的显示投影继续按 ADR-0017 排除标题行与署名行，不因本任务改变歌词展示。
- 现有包含标题行的 sidecar 无需重新生成即可对同一 LRC 返回 `ready`。

### R2. 内容锚定取代整份 hash 门槛

- `lrcProjectionHash` 保留为精确快路径和生成链 provenance，不再作为唯一显示门槛。
- 读取时按 NFC 正文文本、source order 做有序匹配；时间戳差异忽略；当前 LRC 允许比 sidecar 多出未分析行；重复文本按顺序匹配。
- 全部 sidecar 行匹配时为 `ready/retimed`；部分行缺失时只保留所有引用行都能匹配的块，返回 `ready/partial`；一个块都保留不了时返回 `unmatched`。
- 不做模糊文本匹配，不按数组下标或裸时间戳强行贴附。

### R3. 状态与 UI

- `ready` 增加 `alignment: 'exact' | 'retimed' | 'partial'`；`stale` 改为 `unmatched`（仅表示完全无法锚定）。
- `ready`、`invalid`、`unmatched` 仍可见段落解析入口；`missing`、`unsupported` 不增加入口。
- `retimed` 显示“已按当前歌词自动对齐时间轴”；`partial` 显示“部分段落无法与当前歌词对齐，仅显示可用段落”；`unmatched` 显示“无法匹配当前歌词”。不得展示内部 hash。
- 任何分析状态都不得阻断歌词、译文、搜索或播放。

### R4. 读时只内存，写回受控

- 读取 Sidecar 时只在内存生成重锚后的分析，不自动改写用户 JSON。
- 源文件时间轴保存仍可写回时间戳-only 重投影；仅当 sidecar 覆盖当前全部正文行时写回，否则保留旧 JSON 并由下次读取重锚。
- 本任务不新增“同步分析文件”按钮；显式同步留作后续能力。

### R5. 非单调块时间

- 块的 `lineIds` 仍必须按 `sourceOrder` 单调；成员行 `timeMs` 不再要求单调。
- 块 `startTimeMs` / `endTimeMs` 取成员行时间最小/最大；重投影不再因块内时间倒序拒绝。
- App 与生成器的验证器对“源顺序单调、时间可倒序”的块保持一致。

### R6. 生成链解耦

- `lyrics-grammar-sidecar` 接受任意来源的已验收双语 LRC，不要求先运行 `lyrics-translator`。
- `sakurauta-lyrics-workflow` 增加 grammar-only 路径：已有可接受双语 LRC 时跳过翻译；没有双语 LRC 时停止并提示先翻译，不允许凭空生成语义。
- `translation-manifest.json` / 译文快照 hash 只服务生成链审计与语义审计；最终生产 JSON 自包含，分发只需要同正文的 LRC + JSON。

### R7. 文档与 Skill

- 新增 ADR-0073，记录内容重锚、状态模型、非单调块、生成解耦与标题行口径。
- ADR-0069 标注相关决策被 ADR-0073 部分取代。
- 更新 `CONTEXT.md`、`docs/glossary.md`、`.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md`、`change-log/0.80.6.md`。
- 更新 `F:/make-skills` 的 `lyrics-grammar-sidecar`、`sakurauta-lyrics-workflow`、`README.md`；`lyrics-translator` 保持字节级不变。

### R8. 验证

- 覆盖标题行 parity、时间戳-only 重锚、额外当前行、缺失行 partial、无可用块 unmatched、社区 songId/basename 不同但正文一致、非单调块、读时文件字节不变。
- 运行 `pnpm typecheck`、`pnpm test`、`pnpm check:lyrics-grammar`、`pnpm check:renderer`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build`。
- 运行 `F:/make-skills` 的 `python skills/lyrics-grammar-sidecar/scripts/selftest.py`，并确认 `git diff --exit-code -- skills/lyrics-translator`。

## Acceptance Criteria

- [ ] Agitato 这类带 `[00:00.00]<title> - <artist>` 的 LRC 与现有 sidecar 通过 App 读取返回 `ready/exact`，无需重生成 JSON。
- [ ] 仅修改 LRC 时间戳时返回 `ready/retimed`；行 ID、块起止与所有引用在内存中按新时间更新，Sidecar 文件字节不变。
- [ ] 当前 LRC 多出未分析行时，sidecar 引用行全部匹配即返回 `ready/retimed`；多出的行不出现在块中。
- [ ] sidecar 引用的某行在当前 LRC 缺失时，只保留可完整对齐的块并返回 `ready/partial`；一个块都无法保留时返回 `unmatched`。
- [ ] 正文文本改变的行不会被强行匹配；不会出现语法内容挂到错误歌词行的结果。
- [ ] 块内时间倒序但 sourceOrder 单调时，schema 校验通过，重投影返回 `retimed`；时间轴保存可写回新 JSON。
- [ ] 读取路径不修改 Sidecar 文件；时间轴保存仅在完整覆盖时写回。
- [ ] 社区分发的 JSON 在 `source.songId` / `source.lrcFile` 与本地不同、但正文顺序与 NFC 文本一致时返回 `ready/retimed`。
- [ ] `retimed` / `partial` / `unmatched` 的 UI 文案与非阻断行为符合 R3；歌词、译文、搜索、播放不受影响。
- [ ] grammar-only 文档路径明确：已有双语 LRC 不调用 `lyrics-translator`；无双语 LRC 时停止。
- [ ] 所有 R8 命令通过；`lyrics-translator` 无 diff。

## Out of Scope

- 不做 Schema v3，不把行身份改成纯内容 ID。
- 不做模糊匹配或按时间戳/数组下标强行对齐。
- 不在读取时自动改写用户 JSON。
- 不为社区分发新增签名、信任链或在线仓库。
- 不改变播放/搜索/索引对标题行与署名行的现有展示口径。
- 不重新生成用户现有全部 sidecar；兼容由 App 读取端完成。

## Risks / Deferred

- 正文被用户改写后，部分块可能被丢弃；这是有意的安全降级，避免错误语义贴附。
- 额外当前行没有 sidecar 语言标注时，重锚使用 `source.sourceLanguages[0]`；混语种额外行可能缺少 `languageSpans`。
- 显式“同步分析文件”与部分覆盖 JSON 的写回未在本任务实现。
- 行身份仍含时间；每次时间变化都需要内存重算行 ID 与引用，暂不引入 Schema v3。

## Open Questions

- 无阻塞问题。
