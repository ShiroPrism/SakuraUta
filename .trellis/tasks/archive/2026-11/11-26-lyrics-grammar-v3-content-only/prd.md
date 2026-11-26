# Lyrics Grammar Sidecar v3 纯内容无时间轴规范与全链路改造

## Goal

落地 [ADR-0078](../../../docs/adr/0078-lyrics-grammar-v3-content-only.md) 确立的 Schema v3 纯内容无时间轴规范：统筹 `make-skills` 生成链无时间轴化改造（按 `/skill-creator` 规范执行）与 `SakuraUta` 桌面端纯正文锚定只读改造，实现跨翻唱（Cover）零成本复用与端到端只读解耦。

## Requirements

1. **Schema v3-only 纯内容持久化契约**：
   - 生产 Sidecar JSON 升级为 `schemaVersion: 3`，彻底删除磁盘 JSON 中的行/块时间轴与歌曲/文件名绑定字段。
   - 应用端与生成端均只接受 Schema v3，不做 v2 双读；v1/v2 返回 `unsupported-schema-version`。
   - 提供纯确定性离线迁移工具（`v2 → v3`），无损剥离时间轴与标题块，无需重跑 LLM。
2. **统一歌词正文口径与按歌词匹配一级规范**：
   - 语法投影与播放、索引、搜索统一采用 ADR-0017 单一歌词正文口径（排除「标题 - 艺人」首行、署名行、空行与无时间戳标签），取消 `b_meta` 元数据块。
   - 读取端以当前 LRC 的 NFC 正文按快路径 + 保序 LCS 精确锚定，内存注入运行时时间戳供高亮、跟随与试听；Cover 翻唱可直接改同名复用且不弹降级提示。
   - `GrammarAlignment` 收敛为 `full | partial`（加顶层 `unmatched`）；面板块列表按块首行 `sourceOrder` 排序。
3. **废除时间轴编辑写回例外**：
   - 正式废除 ADR-0069 决策 5，歌词元信息时间轴编辑保存只写 `.lrc`，Sidecar 恢复 100% 只读。
4. **生成链全链路无时间轴化**：
   - `lyrics-grammar-sidecar` 唯一标准输入改为无时间轴纯双语文件 `<workdir>/bilingual-lyrics.json` 与 `<workdir>/blocks-plan.json`。
   - `sakurauta-lyrics-workflow` 保持 `.tmp.txt` 纯文本翻译体验，仲裁后确定性导出 `bilingual-lyrics.json`；保留薄 `.lrc` 适配层以兼容外部双语 `.lrc`（无 `blocks-plan.json` 时由 Grammar Child 补齐）。
   - `make-skills` 仓改造须遵循 `/skill-creator`（`f:\make-skills\.agents\skills\skill-creator\SKILL.md`）与 `f:\make-skills\AGENTS.md` 规范。

## Constraints

- 严格执行顺序：**Child 1 (`make-skills-grammar-v3`) 必须先于 Child 2 (`sakurauta-grammar-v3`) 完成**，确保 Schema v3 JSON Schema 与 `golden-vectors.json` 作为跨仓单一事实源先行锁定。
- `SakuraUta` 仓文档遵守 LF 换行（ADR-0074）；`make-skills` 仓 Markdown 遵守 Prettier 单行段落规范（`npm run format:md && npm run check:md`）。
- 不允许模糊匹配，不允许运行时自动改写磁盘 Sidecar JSON。

## Child Task Map

| 顺序 | 子任务目录 | 归属仓库 | 独立可验证交付物 |
| --- | --- | --- | --- |
| 1 | `11-26-make-skills-grammar-v3` | `f:\make-skills` | `schema/v3/*`、全链路无时间轴脚本、`migrate_v2_to_v3.py`、更新后的 `SKILL.md` / `references/`、v3 `fixtures` + `golden-vectors.json`、`selftest.py` 与 `/skill-creator` evals |
| 2 | `11-26-sakurauta-grammar-v3` | `f:\SakuraUta` | `@okashi/core` v3 契约与运行时水合、main 只读服务与去写回改造、renderer `full/partial` 与 `sourceOrder` 排序、v3 夹具与测试、更新前端契约文档 |

## Cross-Child Acceptance Criteria

- [ ] Child 1（`make-skills-grammar-v3`）与 Child 2（`sakurauta-grammar-v3`）均已通过各自仓的全部独立验收与质检门禁。
- [ ] `SakuraUta` 仓执行 `pnpm check:lyrics-grammar --generator-dir F:/make-skills/skills/lyrics-grammar-sidecar` 通过，证明两仓 Schema v3、内容摘要公式、`l_001` 标识与黄金向量字节级一致。
- [ ] 使用 `migrate_v2_to_v3.py` 转换真实存量 v2 Sidecar 后，可在 `SakuraUta` 桌面端直接加载为 `ready / full`，并在 Cover 翻唱（同正文不同时间轴/艺人）及 LRC 时间轴编辑后保持可用且磁盘 `.json` 零改动。
- [ ] 全仓门禁在 `SakuraUta` 通过：`pnpm typecheck`、`pnpm test`、`pnpm check:renderer`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build`。
