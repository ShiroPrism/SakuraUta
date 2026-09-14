# 设置页 Lindera 分词词典配置（日语四选 + 下载 + 引擎兼容）

> Trellis 任务：`.trellis/tasks/09-14-lindera-dict-config`
> 复杂度：复杂（需 `prd.md` + `design.md` + `implement.md`）
> 目标版本：`0.20.0`（新功能，提升次版本）

## Goal

在设置页新增「**分词词典**」，让用户**自行下载并配置**日语分词用的 Lindera 词典：**IPADIC / IPADIC-NEologd / UniDic / SudachiDict**。

词典是外部资产（不在 npm 包内），下载地址取 **Lindera 官方 GitHub Releases**。因为四套词典的**字段布局与词性体系互不相同**，本任务必须同时把引擎的字段映射从「硬编码 IPADIC 字段位」改为**由词典自身 schema 驱动**，并处理词性体系差异——否则换词典会**静默**产出错位的 `base`/`reading` 与漏统计。

## Background（实测事实，非推测）

以下均由本机探针实测得到，是需求成立的前提：

1. **字段位完全不同**（`details` 是 schema 去掉前 4 个结构字段后的投影，故 `details[i] === fields[i+4]`）：
   - `ipadic`：`base_form`=6、`reading`=7 ← 现有硬编码值
   - `ipadic-neologd`：与 ipadic **逐字段相同**（可零改动换）
   - `unidic`：`reading`=6、`base_form` 实为 `orthographic_base_form`=**10**
   - `sudachidict`：无 `base_form`，只有 `normalized_form`；`reading`=7
   - 实测硬编码映射在 UniDic 下会把 **base 与 reading 整体互换**（`悲しみ` → base=`カナシミ`、read=`悲しみ`）。
2. **词性体系不同**：UniDic/SudachiDict 的 な-形容词是 `形状詞-*`，而 IPADIC 是 `名詞-形容動詞語幹`。现有 `content` 统计口径与前端三级分类都只认 `名詞/動詞/形容詞/形容動詞/副詞`，**`形状詞` 会整体漏掉**（实测 `綺麗`/`静か`/`大切` 三词在 UniDic 下全部落空）。
3. **标点侧反而更规范**：UniDic 对标点给 `補助記号-*`（IPADIC 反而给兜底词性 `名詞-サ変接続`），而 `@okashi/core` 的 `SYMBOL_POS_PREFIXES` 已含 `記号/補助記号/空白`，**ADR-0017 的标点排除在 UniDic 下依然成立**。
4. **词典版本必须与 Node 绑定对齐**：仓库 pin `lindera-nodejs@5.0.1`；npm 上该包最新 **5.3.0**；Rust 已 **v6.0.0**（含 `migration_v5_to_v6`，词典二进制格式破坏性变更）。取「最新」会下到读不了的词典。
5. **SudachiDict 当前不可用（上游阻塞）**：官方预构建资产 `lindera-sudachidict-*.zip` **仅存在于 v6.0.0**，而 npm `lindera-nodejs` **尚无 6.x**（最新 5.3.0）。因此绑定 5.x 下**无法真正加载 SudachiDict**。
6. **词典体积**（v5.0.1 口径）：ipadic 15.1MB、ipadic-neologd **291MB**、unidic 51.9MB。
7. **官方 Releases 不发布校验值**，sha256 必须自行采集后 pin。
8. **重建不清 `line_token_cache`**：`rebuild` 只清 `lyric_tokens`/`song_lyrics`/`song_state`，`line_token_cache` 存活。故换词典后若 key 前缀不含词典标识，会**命中旧词典的分词结果**。

## Requirements

### R1 词典目录（Catalog）

- R1.1 声明 4 套日语词典：`ipadic`（默认）、`ipadic-neologd`、`unidic`、`sudachidict`。
- R1.2 目录项至少含：`id` / 展示名 / Release 资产名 / 目标目录名 / 说明 / 体积 / sha256 pin / 所需最低绑定版本。
- R1.3 下载版本**由运行时绑定版本推导**（`lindera.version()`），UI **不提供版本选择**。
- R1.4 Release 地址模板：`https://github.com/lindera/lindera/releases/download/v<ver>/lindera-<id>-<ver>.zip`（注意 tag 有 `v`、资产名无 `v`）。
- R1.5 `sudachidict` 标注 `minBindingVersion = 6.0.0`；当前绑定 5.0.1 下**可用性由运行时计算为 false**，UI 显示为禁用并给出原因（不得静默隐藏）。绑定升级后**无需改代码自动变为可用**。
- R1.6 既有 `cc-cedict` / `ko-dic` **保持现状**：继续由仓库固定提供、不可配置（本任务不改中/韩链路）。

### R2 词典下载

- R2.1 从官方 Releases 下载 zip，落到 `data/dicts-cache/`，解压到 `data/dicts/lindera-<id>/`（与既有布局一致）。
- R2.2 **sha256 校验**：pin 命中才接受；未 pin 的项首次下载后输出哈希供人工 pin。
- R2.3 **进度可见**：显示已下载字节 / 总字节 / 百分比；开始前校验可用磁盘空间（`ipadic-neologd` 291MB）。
- R2.4 **不做断点续传**：失败即删除半成品，可重试。
- R2.5 解压需跨平台（Windows `Expand-Archive`；Unix `unzip` 回退 `tar`）——沿用既有实现。
- R2.6 落盘用「临时目录 → 原子改名」，避免半成品目录被分析器读到。
- R2.7 已是最新（pin 一致）时**幂等跳过**，UI 显示「已下载」。
- R2.8 下载中禁止并发触发第二个下载。

### R3 引擎字段映射（还 ADR-0008 的债）

- R3.1 字段位改为**由词典目录内 `metadata.json` 的 `dictionary_schema.fields` 定位**，不再硬编码（ADR-0008 明文要求「经 metadata().schema 定位，禁止硬编码」，现状违反）。
- R3.2 定位规则：`details` 索引 = `fields` 索引 − 4（结构字段 `surface/left_context_id/right_context_id/cost` 不进 `details`）。
- R3.3 词性区间 = `part_of_speech` + `part_of_speech_subcategory_1..3` 中实际存在的字段，顺序拼接。
- R3.4 词典形取值优先级：`base_form` → `orthographic_base_form` → `normalized_form`。
  - 不用 UniDic 的 `lexeme`：实测 `バッグ` 的 lexeme 为 `バッグ-bag`（含词源后缀，脏）。
- R3.5 无 reading 字段（或值为 `*`/空）时按现状降级为 `undefined`。
- R3.6 **对 `ipadic` 必须零行为变化**：实测 schema-driven 定位得到 `pos=[0,1,2,3]`、`base=6`、`reading=7`，与现有硬编码值**完全一致**。
- R3.7 schema 读取失败（`metadata.json` 缺失/损坏）时**明确报错**，不得静默回退到硬编码。

### R4 词性体系兼容

- R4.1 `形状詞`（UniDic/SudachiDict 的 な-形容词）必须被「实词」口径接受，与 IPADIC 的 `名詞-形容動詞語幹` 等价。
- R4.2 词性口径必须有**单一来源**，被下列两处共同消费，不得各写一份：
  - 后端统计 SQL（`packages/search` 的 `content`/`noun`/`verb`/`adjective`/`adverb` 条件）
  - 前端词性三级分类（`renderer/utils/tokenDisplay.ts` 的 `classifyPos`）
- R4.3 口径常量落位 `@okashi/core`（与既有 `SYMBOL_POS_PREFIXES`/`isSymbolPos` 同处，沿用 ADR-0017 的既有模式）。
- R4.4 引擎侧 `Token.pos` **保持引擎原始词性**（不改写、不归一化），以保证 ADR-0019「分词调试页直出引擎原始输出」的承诺不被破坏。
- R4.5 加入 `形状詞` 对**既有 IPADIC 口径零影响**（IPADIC 不产出该词性）。

### R5 词典选择的持久化与跨进程一致

- R5.1 选择持久化到 `data/settings.json`（新增字段），**不以 localStorage 为主**：主进程与 CLI 重建子进程都必须能读到。
- R5.2 `saveSettingsJson` 现为「读-合并-写」，新增字段不得被其它保存路径抹掉；改为通用的 `patchSettingsJson(root, patch)` 以承载新字段。
- R5.3 重建由 `pnpm --filter @okashi/cli start rebuild` 子进程执行，**选择必须显式传入**（环境变量），不得依赖子进程自行推断。
- R5.4 读取优先级：显式环境变量 > `data/settings.json` > 默认 `ipadic`（兜底保证旧环境行为不变）。
- R5.5 未下载的词典**不可被选中**（UI 禁用），避免「选了跑不起来」。

### R6 换词典 = 曲库级变更

- R6.1 换词典会改变分词结果，进而改变 `lyric_tokens` 与词频统计，**必须走一次全库重建**。
- R6.2 `line_token_cache` 的 key 前缀**必须纳入词典标识**（该表不被 `rebuild` 清理，否则会复用旧词典的 token）；同时因映射口径变化，前缀版本号一并提升。
- R6.3 选择变更后按 ADR-0018 推进曲库版本并 `emitLibraryUpdated`（重建完成时触发，沿用既有链路）。
- R6.4 UI 明示「切换需重建索引」，并复用既有重建进度展示，不新增第二套进度机制。

### R7 设置页 UI

- R7.1 新增独立 section「**分词词典**」，置于现有「词典」section 之后。
- R7.2 现有「词典」section 改名为「**释义词典**」，其说明文案同步点明与「分词词典」的区别（前者是 Yomitan 释义、后者是分词引擎词典）。
- R7.3 每套词典一行，展示：名称、体积、状态（未下载 / 下载中 xx% / 已下载 / 使用中）、所需绑定版本不足时的禁用原因。
- R7.4 行内动作为**次级/ghost**：下载 / 重下 / 选用。**不使用品牌填充 CTA**——本视图唯一的品牌 CTA 仍是音乐库的「保存并重建」（`DESIGN.md`：每视图最多一个）。
- R7.5 下载进度走**既有范式**（主进程内存态 + renderer 轮询 HTTP），不引入 SSE/WebSocket/IPC 事件流。
- R7.6 文本层级遵守 `DESIGN.md`：section 标题 `h3` 14/600、行标签 13/400、说明 12/400 muted；禁用态用 `--ok-text-disabled`；不使用 emoji（Lucide）。

### R8 分词调试页的候选词典预览

- R8.1 分词调试页可选择「用某套已下载但未启用的词典试跑」，用于在付出全库重建代价前评估候选词典。
- R8.2 预览**零副作用**（ADR-0019 硬约束）：不写库、不推进曲库版本、不写任何缓存、不改持久化选择。
- R8.3 预览态必须**显式标注**「预览：<词典名>，索引未重建」，并有视觉区隔，避免与建库口径混淆。
- R8.4 与生产链路同源：预览同样走 schema-driven 映射，不得为预览另写一份路径。

### R9 兼容性与回归

- R9.1 `ipadic` 下所有既有回归词（`可愛い/かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す/だます`）结果与改动前**逐字段一致**。
- R9.2 用户词典（`data/user-dict/ja.csv`）在四套词典下仍可用——实测各词典 `user_dictionary_schema` 均为 `surface,part_of_speech,reading` 三列，与现有实现一致。
- R9.3 ADR-0017 的「标点不入榜」「署名行不入库」在 UniDic 下依然成立。

### R10 边界（不做）

- R10.1 不升级 `lindera-nodejs` 绑定版本（5.0.1 保持）；不在本任务启用 `sudachidict`。
- R10.2 不改中/韩词典链路（`cc-cedict`/`ko-dic` 保持固定）。
- R10.3 不做用户自定义 URL / 本地 zip 导入 Lindera 词典。
- R10.4 不做 `data/user-dict/*.csv` 的 UI 管理。
- R10.5 不做下载断点续传；不做词典删除/清理 UI。
- R10.6 不改 `DESIGN.md`，不引入新配色；不新增前端依赖。

## Acceptance Criteria

### 功能

- [ ] AC1 设置页出现「分词词典」section，且原「词典」已更名为「释义词典」；改名后 Yomitan 导入/启用/删除功能不变。
- [ ] AC2 四套日语词典均列出；`sudachidict` 显示为禁用并给出「需要 lindera-nodejs ≥ 6.0.0」的原因；其余三套显示真实状态（本机 ipadic 应为「已下载」）。
- [ ] AC3 下载 `unidic`（51.9MB）过程中进度百分比单调递增并最终到 100%；完成后状态变为「已下载」，`data/dicts/lindera-unidic/` 出现完整文件。
- [ ] AC4 sha256 不匹配时下载被拒绝且半成品 zip 被删除，UI 显示错误。
- [ ] AC5 重复点击下载为幂等（pin 一致时跳过，不重新下载）。
- [ ] AC6 未下载的词典「选用」按钮禁用。
- [ ] AC7 选用 `unidic` 后：`data/settings.json` 写入选择；UI 提示需重建；执行「保存并重建」后重建成功。
- [ ] AC8 重建时 CLI 子进程实际使用选中的词典（可通过重建日志/结果验证，而非静默回退 ipadic）。
- [ ] AC9 重建完成推进曲库版本（`library-index-updated` 触发，与既有行为一致）。

### 引擎兼容（核心）

- [ ] AC10 **ipadic 零回归**：`pnpm test`（`packages/jp-nlp`）全绿；回归词 `可愛い/かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す/だます` 的 `surface`/`base`/`pos`/`reading` 与改动前逐字段一致。
- [ ] AC11 **UniDic 正确映射**：`悲しみ` → base=`悲しみ`、reading=`カナシミ`（不得互换）；`走っ` → base=`走る`、reading=`ハシル`。
- [ ] AC12 **形状詞 不再漏统计**：UniDic 下 `綺麗`/`静か`/`大切` 出现在词频统计的默认「实词」口径中；前端三级分类归为「实词」（实底 + 主文本色）。
- [ ] AC13 **标点仍不入榜**：UniDic 下 `(`/`)`/`♪`/`ー`/`々`/`、`/`。` 不出现在实词榜与「全部」口径。
- [ ] AC14 用户词典在 UniDic 下仍生效（`ja.csv` 的词条被正确切出并带指定词性/读音）。
- [ ] AC15 `metadata.json` 缺失或损坏时给出明确错误，不静默产生错位字段。

### 调试页预览

- [ ] AC16 分词调试页可用候选词典试跑；结果与选中后重建的结果同源。
- [ ] AC17 预览前后：`song_lyrics`/`lyric_tokens` 行数不变、曲库版本不前进、`line_token_cache` 行数不变。

### 门禁与副作用

- [ ] AC18 `pnpm typecheck`、`pnpm test`、`pnpm --filter @okashi/desktop build` 全过。
- [ ] AC19 `pnpm fetch:dicts`（无构建前提下）仍可运行，且与 UI 下载共用同一份词典目录数据（无第二份镜像拷贝）。
- [ ] AC20 实机（playwright-electron）走通全流程：进设置页 → 看状态 → 下载 → 选用 → 重建 → 分词调试页预览；控制台无新增 error。
- [ ] AC21 回归：搜索、点击播放、歌词联动、歌词统计页、播放面板分词卡片均与改动前一致。

## Notes

- **SudachiDict 的处置是本任务的显式例外**：用户要求配置四套，但上游（官方无 5.x 预构建资产 + npm 无 6.x 绑定）使其当前不可用。处置为「目录内声明 + 运行时按绑定版本计算可用性 + UI 禁用并说明原因」，绑定升级后自动可用，无需改代码。这不违背需求意图，也不隐藏阻塞。
- 绑定升级 5.0.1 → 5.3.0 是**独立**变更（会改变全库分词口径、需独立回归），另开任务。附带收益：`ipadic-neologd` 体积从 291MB 降到 134MB。
- `renderer/utils/tokenDisplay.ts` 的 `SYMBOL_POS_PATTERN` 为整串精确匹配，`記号-一般` 这类并不命中（实际靠 surface 判定兜住）。本任务**不改**该行为，仅作为已知观察记录。
