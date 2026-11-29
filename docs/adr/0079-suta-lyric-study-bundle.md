# ADR-0079: `.suta` 歌词学习包（Lyric Study Bundle）单文件容器规范

- **状态**：accepted（2026-11-29；**同日由 ADR-0080 修订**：`audioSources` 扩展至 `"netease"` + `"youtube"`，独立 `.lrc` `[yt:]` 退场，`make-skills` 改为拒收 `[yt:]` 并通过 `--sources-file` / `--netease` 注入）
- **相关**：ADR-0017（歌词文字 / 署名行）、ADR-0038（单一路径收口）、ADR-0069（源文件时间轴编辑）、
  ADR-0077（LRC 外链音源）、ADR-0078（Schema v3 纯内容 `grammar` 与正文锚定）、`CONTEXT.md` §歌词与播放

## 背景

ADR-0078 将语法分析去时间轴化为纯内容 Schema v3 `.json`，解决了时间轴调整与翻唱复用的耦合问题，但「`<song>.lrc` + `<song>.json`」的双文件形态仍带来三项现实痛点：

1. **分发与入门门槛高**：面向使用外链音源（ADR-0077）的纯流媒体语言学习者做授权歌曲解析仓库分发时，用户需要同时下载并对齐维护两个文件，任何一侧遗漏都会破坏体验。
2. **文件维护与目录配对脆弱**：本地曲库中同时维护两份同名文件增加误删、改名失配与同步心智负担。
3. **翻译输入边界受限与标签泄露**：纯流媒体用户往往拿到的是带时间轴的普通文本文件而非 `.lrc` 扩展名；同时当前 `lyrics-translator` 的 `lrc_strip.py` 未剥离 `[yt:...]` 标签，会将其混入翻译草稿。

为此，需要将时间轴歌词与纯内容 Schema v3 语法分析收敛为一个自包含的单文件资产，同时完整保留 ADR-0078「歌词与语法分析在语义与时间轴上解耦」的收益。

## 决策

### 1. `.suta` 歌词学习包容器与全面取代独立 `.json` Sidecar

- 新增产品级扩展名 **`.suta`**，领域术语为 **歌词学习包（Lyric Study Bundle）**。
- 容器采用 UTF-8 纯文本 JSON，顶层必含 4 个字段，并支持 1 个可选字段（`formatVersion` 仍为 `1`，`audioSources` 作为可选顶层字段原位扩展）：
  - `schema`: `"sakurauta.lyric-study-bundle"`
  - `formatVersion`: `1`
  - `audioSources`（可选）: `Record<string, string[]>`，按平台键分组存放规范化外链 URL 数组（首期仅消费 `"youtube"`，如 `["https://youtu.be/Y_I_NOHVwzI"]`）。Skill 生成端在无外链音源时省略该字段；读取端同时宽容缺失、空对象 `{}` 或空数组，并忽略未知未来平台键实现前向兼容。
  - `lrc`: `string[]`（原始 LRC 按行数组存储，行内不含 `\r` / `\n`，便于 Git 仓库逐行 diff 审校与原位时间轴更新；**不得内嵌 `[yt:...]` / `[youtube:...]` 标签**）
  - `grammar`: 完整复用 ADR-0078 的无时间轴纯内容 Schema v3 对象（与 `lrc` 继续保持正交，仅通过 NFC 正文锚定关联）
- **单一路径收口（取代独立 `.json` Sidecar）**：SakuraUta 移除同目录同名 `.json` Sidecar 的发现与读取路径，仅识别普通 `.lrc` 与 `.suta` 两种音频歌词文件，避免长期并存两套发现逻辑与三方优先级冲突。

### 2. 扫描优先级、外链音源与故障隔离

- **无条件优先且不静默回退**：同一歌词扫描根下同基准名（`songId` 不含扩展名）同时存在 `.suta` 与 `.lrc` 时，扫描器无条件优先使用 `.suta` 并忽略 `.lrc`（仅记 info 日志，UI 保持极简只展示 `.suta` 来源路径）。
- **两层故障隔离**：
  - **外层容器故障**（JSON 解析失败、`formatVersion` 不支持、字段缺失或 `lrc` 无效、超过 **6 MiB** 读取上限、符号链接）：扫描期直接跳过该曲目并记 warn，**绝不静默回退读取同名 `.lrc`**。
  - **内嵌 `grammar` 故障**（Schema v1/v2 或非法、或与内嵌 `lrc` 无法按正文对齐）：扫描与索引仅消费外层校验通过的 `lrc`，歌曲正常入库与播放；`grammarSidecar.ts` 在读取语法分析时返回 `invalid` 或 `unmatched`，由段落解析面板显式提示，不阻断播放。
- **外链音源严格单一真相**：沿用本地音频优先、无本地音频走外链音源入库（ADR-0077），无本地音频且无有效音源声明时作为孤儿跳过。但 `.suta` 与 `.lrc` 的外链音源来源彻底正交、绝不交叉回退：
  - 普通独立 `.lrc` 仍按 ADR-0077 解析首部 `[yt:...]` / `[youtube:...]` 标签；
  - `.suta` 的内嵌 `lrc` 严禁携带 `[yt:...]` / `[youtube:...]` 标签（Skill `validate_suta_bundle` 直接拒绝，应用读取端也绝不从 `.suta` 内嵌 `lrc` 扫描音源标签），**仅从顶层 `audioSources.youtube` 读取外链音源**：
    - `scanner.ts` 顺序扫描 `audioSources.youtube`，对每项调用 `normalizeYoutubeVideoId`（接受任意有效 YouTube 链接或 11 位 ID），**取首条有效条目**入库（遇到无效项记 warn 并跳过；全无效或为空时作为孤儿跳过）。
    - `fileResolver.ts`（`readLyricsMetadataFile`）屏蔽内嵌 `lrc` 中任何残留的 `yt`/`youtube` 元数据行，并把 `audioSources.youtube` 中的**全部有效条目**规范渲染为可点击 `YouTube 音源` 元信息行。

### 3. 应用内时间轴编辑（ADR-0069 延续）

- `.suta` 在歌词元信息面板享有与 `.lrc` 同等的源文件时间轴编辑（整体偏移与行时间）与一步撤销能力。
- 写回时仅原子更新 `.suta` 内的 `lrc` 字符串数组，**原封不动保留 `audioSources` 与 `grammar`**，也**不写回同目录被忽略的 `.lrc`**；读取端按 ADR-0078 在内存中按正文重锚注入新时间戳。

### 4. `make-skills` 生成契约与输入放宽

- **放宽输入并强校验时间轴**：`sakurauta-lyrics-workflow` 与 `lyrics-grammar-sidecar` 接受 `.lrc` 以及任意带 `[mm:ss.xx]` 时间轴的纯文本文件（如 `.txt`）；无时间轴纯文本直接明确报错中止；首期不支持将 `.suta` 作为输入重跑。
- **结构化外链音源提取与归一化**：`lyrics-translator` 的 `lrc_strip.py` 剥离 `[yt:...]` / `[youtube:...]` 标签，避免其进入翻译/审校/仲裁草稿；`lrc_merge.py` 将 `yt|youtube` 纳入元数据保留规则，确保合成 LRC 与保留的 `.lrc` 文件原样留存 `[yt:...]`。随后 `lyrics-grammar-sidecar` 在 `finalize` 阶段从合成 LRC 中抽离 `[yt:...]` / `[youtube:...]` 行（不保留在 `.suta` 的 `lrc` 数组中）并合并可选 `--youtube` 参数，通过归一化去重为洁净短链接 `"https://youtu.be/<11位id>"`（移除 `?si=` / `&list=` / `&t=` 等参数）写入顶层 `audioSources.youtube`（无外链时省略 `audioSources`；任一候选无效直接报错）。
- **统一产出 `.suta` 与原文件处置**：`lyrics-grammar-sidecar` 工作区内部仍维持无时间轴 v3 审计链，最终 `finalize` 阶段直接将洁净双语 LRC、可选 `audioSources` 与冻结候选 `grammar` 封包为 `<song>.suta`（不保留孤立 `.json`，且 `validate_suta_bundle` 拒绝内嵌 `lrc` 残留 `[yt:]`）。全部校验通过后：
  - 输入为 `.lrc`：原地更新并默认保留双语 `.lrc`（仅传 `--no-keep-lrc` 时删除）；
  - 输入为非 `.lrc` 带时间轴文件：自动删除原非 `.lrc` 文件，不额外留存 `.lrc`。

## 被否决的方案

| 备选 | 否决理由 |
| --- | --- |
| 长期并存 `.suta` 与独立 `.lrc + .json` | 违背 ADR-0038「单一路径」原则，带来三方优先级与双份测试维护成本；存量双文件可通过一次性合并脚本升级。 |
| `lrc` 在 JSON 内用单字符串（`\n` 转义）存储 | Git diff 审校时整首 LRC 挤成单行，修改一行时间轴或译文导致整行冲突与标红，不利于仓库协作分发。 |
| 使用 ZIP 归档作为 `.suta` 容器 | 二进制文件无法在 Git 仓库中进行文本 diff 与 PR 审校，且会引入解压依赖与归档安全面。 |
| `.suta` 损坏时自动回退读同目录 `.lrc` | 构成静默降级，会掩盖学习包损坏并在用户编辑或分发时产生「明明改了 `.suta` 却播旧歌词」的错觉。 |
| 保留独立 `.json` 与 `.suta` 内的 `meta` 授权死字段 | 当前尚无应用内消费授权字段的需求，先由分发仓库 `LICENSE` / 索引承载；未来需要时再作为可选字段兼容扩展。 |
| 顶层平铺 `YouTube` 字段或继续留在 `lrc` 内 `[yt:...]` | 平铺语言/平台专用字段不利于多平台演进；留在 `lrc` 内需靠文本正则解析、无法清晰承载多链接，改由顶层 `audioSources: Record<string, string[]>`（首期 `youtube`）统一承接且与 `.lrc` `[yt:...]` 严格互不交叉。 |

## 后果

**正面**：

- 面向纯流媒体学习者的仓库分发与日常本地管理收敛为单文件 `.suta`，`songId` 不含扩展名使 `.lrc` → `.suta` 增量切换零重复条目。
- `lrc: string[]` 让 Git 仓库文本 diff 与逐行审校清晰可读，同时完整继承 ADR-0078 内部无时间轴 `grammar` v3 与独立语义审计链。
- 治本修复 `[yt:...]` 在翻译阶段的泄漏，并让无 `.lrc` 知识背景的流媒体用户可以直接用带时间轴文本生成 `.suta`。

**代价 / 风险**：

- 存量独立 `.lrc + .json` 需通过一次性迁移脚本合并为 `.suta`，未合并的 `.json` 不再被 SakuraUta 读取。
- 桌面端首期不提供内置的 `.suta` 拆解/导出 `.lrc` 或替换内嵌 LRC UI，对应低频运维通过脚本工具完成。
- 改动跨 `SakuraUta`（core / indexer / desktop / docs / tests）与 `make-skills`（`lyrics-translator` / `lyrics-grammar-sidecar` / `sakurauta-lyrics-workflow`）两个仓库，需同步验证黄金契约。

## 验收锚点

- `packages/core`：`parseSutaContainer` / `serializeSutaBundle` 通过容器契约单测，外层校验故意不阻断内嵌 `grammar` 故障。
- `packages/indexer`：同目录 `.suta` 无条件覆盖 `.lrc` 且损坏 `.suta` 不回退 `.lrc`；`.suta` 从顶层 `audioSources.youtube` 取首条有效外链入库（多链接与部分无效回退均有覆盖），且内嵌 `lrc` 单独携带 `[yt:...]` 时不入库；`.lrc` 切换为同名 `.suta` 保持 `songId` 不变。
- `apps/desktop`：`.suta` 段落解析正常展示、高光、随播与试听；独立 `.json` Sidecar 不再被读取；元信息面板展示 `.suta` 顶层 `audioSources.youtube` 全部有效链接并屏蔽内嵌 `lrc` 残留 `[yt:]`；时间轴编辑原子写回 `.suta` 且不改 `audioSources` 与 `grammar`；`pnpm check`、`pnpm check:lyrics-grammar`、`pnpm test`、`pnpm --filter @okashi/desktop build` 全部通过。
- `make-skills`：`selftest.py` 全过，涵盖 `[yt:...]` 提取至 `audioSources.youtube`（洁净短链 `https://youtu.be/<id>`）、`--youtube` 追加、拒收内嵌 `[yt:]`、`.lrc` 默认保留（含原 `[yt:...]`）vs `--no-keep-lrc`、带时间轴 `.txt` 产出 `.suta` 后删除原文件、无时间轴与 `.suta` 输入拒收，以及 `npm run check:md` 通过。
