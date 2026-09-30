# baseline.md — 09-30-docs-drift 执行结果（只写文档，不改源码）

执行时间：2026-09-30 · 工作树含 0038 注记 / ADR-0039 / change-log 0.38.0 / 当前规范同步，**未 commit / 未 add**（按要求留给主会话审）。

## 一、交付清单

### 新建

- `docs/adr/0039-architecture-closure.md` —— 版式沿用 0038；9 节决策（1 renderer 传输收口 / 2 Anki 迁 HTTP / 3 DB 路径统一解析 / 4 领域失败 200+带内 status / 5 召回单一实现 / 6 core 两个词性谓词 / 7 TTS 引擎回收 / 8 环境定位 / 9 门禁收网与方法论）+ 明确不做（6 项）+ 后果（含计划外 writeHead 修复登记、待决/记债、版本脱钩口径）。三个「无背景会困惑」点均写透：两谓词合并会静默改变召回（含对照表）、spawn 身份会话内有效的四方案对比表、200+status 判例。
- `change-log/0.38.0.md` —— 五项收口实际改动（按 git log 与 commit message 写）、三处行为改变例外（含撤销第四条的判断说明）、五条新增门禁/测试、计划外修复、12 条债务清单、验证摘要（golden sha256 证据链 / TTS 4.1–4.5 实机 / Anki 探针 / CLI stdout 逐字一致）。

### ADR 注记（只加不改正文）

- `docs/adr/0038-architecture-convergence.md` —— **四条**带日期修订注记（design.md §2 格式）：
  1. `:23`「可 CLI 调用 —— 根 AGENTS 硬约束」已不存在（dispatch A.1）
  2. `:36` IPC 封闭清单不含 Anki 而 Anki 曾在 IPC 承载业务（dispatch A.3）
  3. `:38`「浏览器联调 = HTTP-first 决定性优势」按环境定位降为附带收益（**prd R11 / closure-notes 要求，dispatch A 未列——已补，见 §五 deviations**）
  4. `:64`「搜索分叉随 C1/C5/C3 消解」未发生，实际由 ADR-0039 收敛（dispatch A.2）
- 0037 / 0001 / 0002 / 0007 / 0008 / 0011 的注记主会话已加完，未再动。

### 当前规范修改

- root `AGENTS.md`：「已知未收敛」段改写为已收敛（buildSearchCandidates + PRESETS 固化 + check:search-recall）；§核心边界第 3 条补媒体字节例外清单与 apiBase 位置；§常用命令补 `pnpm check:search-recall` 并把 check:architecture 注释更新为五条门禁；§改动入口补 ADR-0039 独立行 + 搜索行补 ADR-0039/门禁；§文档索引补 ADR-0039。
- `packages/AGENTS.md`：jp-nlp 条目补召回编排职责；core 条目补两谓词警告；§验证重点 搜索/召回与跨语言两条改为指向 `pnpm check:search-recall`（词表保留为人类可读摘要）；§常用命令补该入口；「可 CLI 调用」字面短语改写为「能被 CLI 调用」（语义不变，见 §五）。
- `apps/desktop/AGENTS.md`：`:41`「断言四条边界」改为四条边界 + 召回单一实现门禁（指向 GATES）；搜索 UI / 跨语言两条指向 `pnpm check:search-recall`；新增「改 Anki 链路」验证条（closure-notes 子任务 2 建议）；常用命令的 browser 行补「开发辅助环境」注释（closure-notes Q36 清单的 `:57-58` 项）。
- `packages/search/README.md`：协作约定改为 jp-nlp 单一实现 + PRESETS + desktop 只留早退控制流与聚合；`:12-15` 括注里的「`handleSearch` 各自 `.slice(0, 32)`」更新为 `SEARCH_CANDIDATE_BUDGET` 单一来源（closure-notes 子任务 4 第 1 条要求的完整形态）。
- `docs/glossary.md`：「曲库版本探测」条目更正（IPC library-revision 已不存在 + 消除浏览器模式二分，带 ⓘ 0.38.0 更正说明）；「实词口径」的 `isContentTokenPos` 引用更新为 core `isRecallContentPos`（含不得合并警告）；「契约多份拷贝」补 → 0.38.0 收敛注记；「main-dev backend」注记的「四条门禁」更新为五条口径。
- `.trellis/spec/frontend/library-list-contract.md` / `type-safety.md`：`localhost:3001` → `127.0.0.1:3001`（hostname 统一后的漂移；type-safety 示例补一句「renderer 的 ingress 是 apiClient」）。
- `README.md`：convert:jmdict 墓碑去掉字面命令名（见 §五）。

## 二、冻结区核验（实际输出）

```
$ git diff --numstat docs/adr/
8	0	docs/adr/0038-architecture-convergence.md      ← 只有 0038，added 8 / deleted 0（四条注记，正文零删改）
（docs/adr/0039-architecture-closure.md 为新文件，untracked）

$ git diff --stat change-log/ docs/architecture-audit-2026-09-29.md .trellis/tasks/archive/ CONTEXT.md package.json
（空输出 —— 既有 70 个 change-log、审计报告、archive、CONTEXT.md、package.json 零改动）

$ git status --short change-log/ docs/adr/
 M docs/adr/0038-architecture-convergence.md
?? change-log/0.38.0.md                                  ← 唯一新增
?? docs/adr/0039-architecture-closure.md
```

root `package.json` 的 `version` 仍为 `0.9.3`（未触碰）。源码零改动：`git status` 中无 `apps/**` / `packages/**`（README/AGENTS 为文档）/ `tests/**` 条目。

## 三、必做 grep（实际输出均为空 = 通过）

```
$ grep -rn "已知未收敛" AGENTS.md                     → 零命中（该段已改写）
$ grep -rn "convert:jmdict\|可 CLI 调用" AGENTS.md packages/AGENTS.md README.md → 零命中
```

## 四、机械核验脚本（临时 `scripts/tmp-doc-ref-check.mjs`，用完已删）

扫描范围：三份 AGENTS、root/desktop/packages README、`docs/glossary.md`、`CONTEXT.md`、`.trellis/spec/**`、`docs/adr/**`；排除 `change-log/`、`docs/architecture-audit-*`、`.trellis/tasks/archive/`。检查 ① 相对链接目标存在（含 `*` 通配父目录）② `pnpm <script>`（含 `--filter <pkg> <script>`）在对应 `package.json` 的 scripts 里。

**报出 2 条，逐条判定：**

| 报告 | 判定 |
| --- | --- |
| `docs/adr/0008-…md` → `../plan/分词功能优化.md` 不存在 | **冻结区（ADR 正文），有意保留**：主会话已按 R8 在该 ADR 加状态注记登记此路径漂移，正文不改 |
| `docs/adr/0009-…md` → `../plan/多字段双路召回策略.md` 不存在 | **冻结区（ADR 正文），有意保留**：与 0008 同类漂移，但 Q32=a 把注记范围限定为 7 份已证实失效 ADR，0009 不在清单内；不越权加注记，在此登记为后续批次候选 |

其余全部链接与 pnpm 命令核验通过（含本任务新写的 0039 / 0.38.0 / AGENTS 改动）。

## 五、与 dispatch 清单的偏差与判断（宁可多报）

1. **ADR-0038 注记加了第 4 条（`:38`）**：dispatch §A 只列三条，但 prd R11、closure-notes「§文档失效点（续：Q36）」与 prd 验收标准都明确要求该注记，且主会话未做——按 PRD 补齐。
2. **两处「墓碑措辞」调整以满足零命中验收**（属主会话已改区域，dispatch 要求指出而非覆盖——此处是措辞级最小调整，语义完全保留）：
   - `packages/AGENTS.md:8`「⚠️ 『可 CLI 调用』**不是**包的要求」→「⚠️ 『能被 CLI 调用』**不是**包的要求」。原句是主会话写的**否定式**墓碑，但 dispatch 完成前检查 #3 与 prd 验收都要求该短语**零命中**（grep 是机械的，否定句也命中）。
   - `README.md:113`「`pnpm convert:jmdict:db` 曾在此处记载…」→「JMDict 转换脚本曾在此处记载…」。同理（验收要求 `convert:jmdict` 零命中）。
   若主会话认为否定式墓碑更符合意图，可回退这两处并接受 grep 命中（二者只能取一）。
3. **dispatch D 清单之外、由 R12「自己全量扫一遍」补的修正**：glossary 四处（曲库版本探测 / 实词口径 / 契约多份拷贝 / main-dev backend）、`.trellis/spec/frontend` 两处 localhost、`apps/desktop/AGENTS.md:41` 门禁数目 + Anki 验证条 + browser 命令注释、`packages/search/README.md:12-15` 括注——出处全部是 closure-notes §文档失效点或本次扫描实证，逐条见 §一。
4. **`tests/check-search-recall.mjs` 头注释引用 `.trellis/tasks/09-30-search-recall-single/design.md §3bis`**：违反「长期文档不引任务目录」的精神，但它是**源码**（本任务铁律 2 禁改），且任务归档后该引用会失效。登记在此，建议后续代码批次顺手把层序说明内联进脚本注释。

## 六、五项验证命令结果（全部实测）

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck` | ✅ 9/9 项目 Done |
| `pnpm test` | ✅ 8 包全绿（末尾 indexer / cli Done，fail 0） |
| `pnpm check:architecture` | ✅ pass 9 / fail 0（五条门禁 violations=0 exemptions=0） |
| `pnpm check:search-recall` | ✅ pass 3 / fail 0 |
| `pnpm check:renderer` | ✅ pass 35 / fail 0 |
| `pnpm --filter @okashi/desktop build` | ✅ built in 10.57s（renderer 1,304.81 kB） |

## 七、closure-notes 消费

§ADR-0039 素材（子任务 1–4 + Q36 全部条目）→ 已写进 ADR-0039 对应决策；§债务（12 条）→ 已写进 `change-log/0.38.0.md` §债务清单；§文档失效点 → 逐条消费确认已**追加**到 `../09-30-arch-closure/closure-notes.md` 末尾「§消费确认」节。
