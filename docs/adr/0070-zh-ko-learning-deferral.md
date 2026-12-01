# ADR-0070: 中韩学习面暂缓与重开条件

- **状态**：superseded by ADR-0082（2026-12-02；原 accepted 于 2026-11-19）
- **相关**：ADR-0008（Lindera 多语言引擎）、ADR-0057（中韩仅词汇搜索）、
  ADR-0063（词形学习面）、ADR-0064（完整学习面）

## 背景

产品原计划把中文、韩语从“仅词汇搜索”扩展到学习面。调研后确认两者不是同一种缺口：
中文的阻塞主要在分词质量、模式与上游词典版本；韩语的阻塞在词典根本不提供 lemma，
不是换一套词典就能解决。

### 中文：当前分词口径不达标

Lindera 6.2.0 的项目配置对所有语言统一使用 `normal` 模式。该模式对中文并不可靠：

- `研究生命起源` 在 CC-CEDICT + `normal` 下切成 `研究生 / 命 / 起源`；
  切到 `decompose` 才得到 `研究 / 生命 / 起源`。
- 项目 6.2.0 的 Jieba 在两种模式下都仍是 `研究生 / 命 / 起源`；
  Python Jieba 本体则能得到 `研究 / 生命 / 起源`。
- Lindera 主线 v7 已重训 Jieba（UD Chinese GSD，分割 F1 77.3 → 87.7），
  并调整 CC-CEDICT 的未知词成本；但截至 2026-11-19，npm 最新仍为 6.2.0，
  v7 的 Node 绑定与词典资产尚未发布。

即使上游发布 v7，项目仍需按语言选择分词模式、把 mode 纳入缓存口径、
建立中文切分黄金集，并把“搜索候选”和“展示 token”分开。中文不能只靠换词典。

另有一个独立问题：`研究生命起源` 曾出现
`研究生 / 命 / 起源 / 研究 / 生命` 这组片段，来自查询双路候选的并集，
不是一条 token 序列。修好单路分词后，候选与展示 token 仍必须分层。

### 韩语：ko-dic 按设计不提供 lemma

官方 `ko-dic` 格式明确不提供单词原形（original form）。当前输出示例：

```text
만났습니다
만났  VV+EP  expression = 만나/VV/*+았/EP/*
습니다 EF

했어요
했    VV+EP  expression = 하/VV/*+았/EP/*
어요  EF
```

`expression` 能帮助拆出词干和词尾，但不是词典形：`만났` 仍需还原为 `만나다`，
`했어요` 仍需还原为 `하다`，`사랑했어요` 还要把名词 `사랑` 与 `하/XSV` 合并为
`사랑하다`。当前项目的韩语 mapper 直接 `base = surface`，只能服务搜索。

Lindera v7 增加了 `korean_decompound`，可以按 `expression` 拆复合词和活用形，
但仍没有韩语 `base_form` / lemma 过滤器；Lindera 也只有 `ko-dic` 一套韩语词典。
因此韩语学习面不能记成“等 Lindera 更新即可”，需要项目自己的形态层，
或者更换为能提供词典形的分析器。

## 决策

### 1. 暂缓中文与韩语学习面

- 中韩继续保持 `search-only`：允许写入 `lyric_tokens` 并参与词汇搜索，
  不进入词形学习面，也不进入完整学习面。
- 不追加中文/韩语的点击词卡、拼音/罗马音学习、TTS、Anki、词频统计或
  “分词学习”UI。用户可见承诺仍是「仅词汇搜索」。
- 不新增中韩词典选项、不改 schema、不改索引流程、不改 `lyric_tokens` 口径，
  也不要求用户为本次决策执行重建。

### 2. 中文重开条件

以下条件同时满足后才重新评估中文学习面：

1. Lindera 主线 v7 或后续版本已发布可用的 Node 绑定与词典资产；
2. 分词模式按语言配置，中文不再复用日语的全局 `normal`；
3. 选定一套中文词典，并把 mode + 词典 id 纳入 `line_token_cache` 失效口径；
4. 通过中文歌词黄金集，至少覆盖 `研究生命起源`、`研究生物`、
   人名/地名复合词和常见歧义句；
5. 搜索候选与展示 token 分离，候选并集不得渲染成词卡或分词序列。

### 3. 韩语重开条件

以下条件同时满足后才重新评估韩语学习面：

1. 新增韩语形态层：从 `expression` / `type` / `first_pos` / `last_pos` 等字段
   生成词干、词典形、助词/词尾与语法功能；
2. 能正确处理 `VV/VA` 词干、`XSV` 名词合并、敬语与不规则活用，
   例如 `만났습니다 → 만나다`、`했어요 → 하다`、`사랑했어요 → 사랑하다`；
3. 通过人工审核的韩语歌词黄金集；未达到可接受错误率前不开放词卡、词频或 Anki；
4. 如果采用另一套韩语分析器，必须先证明其输出能进入现有 token/学习面契约，
   不能新增一套平行学习链路。

**仅升级 Lindera 或换回 `ko-dic` 不满足韩语重开条件。**

### 4. 现有边界不变

- ADR-0057 的中韩 search-only 边界继续有效。
- 当前 `INDEXED_NLP_LANGUAGES` 仍可包含 `ja/ko/zh/en`；
  `TOKEN_LEARNING_NLP_LANGUAGES` 与 `FULL_LEARNING_NLP_LANGUAGES` 仍只含 `ja/en`。
- 不把本次暂缓实现成临时功能开关；这是产品范围决定，不是隐藏入口。

## 后果

**正面：**

- 不会把 `研究生 / 命 / 起源` 这类切分或 `만났` 这类表面形当作学习答案。
- 中韩词汇搜索继续可用，日英学习面不受影响。
- 中文与韩语的后续工作被拆成两种不同性质的工程，避免再次把“换词典”误当成完整方案。

**代价 / 已知边界：**

- 中韩用户暂时只能搜索，不能获得词卡、注音、释义卡片、TTS、Anki 或词频。
- 中文受上游 v7 发布节奏影响；韩语需要新增形态层，重开成本明显高于中文。
- 韩语当前 search-only 仍是表面形匹配，不能把 `만났습니다` 搜成 `만나다`；
  这是已知边界，不在本次决策内修复。

## 被否决的方案

| 方案 | 否决理由 |
| --- | --- |
| 等 Lindera 更新后同时打开中韩学习面 | 上游更新不会自动给韩语提供 lemma；韩语仍缺形态层。 |
| 现在给中文换 Jieba 并直接上线 | 项目锁定版本仍输出错误的 `研究生 / 命 / 起源`；v7 尚未发布到 Node 绑定。 |
| 现在给中文换 CC-CEDICT + `decompose` 后全量开放 | 目标句能修正，但尚未建立全量黄金集；不能拿单个例句证明所有歌词。 |
| 把韩语 `base` 继续取 surface，只加 UI | 会把活用表面形当成词典形，污染词卡、词频和 Anki。 |
| 为中韩新增一套并行学习链路 | 违反单一口径与单传输边界，且会把搜索层问题复制到学习层。 |
| 直接移除中韩词汇搜索 | 搜索已有实际价值，移除不是本决策的目标。 |

## 证据与后续记录

- 当前全局 mode 默认：`packages/nlp/src/lindera-analyzer.ts:181`；
- 韩语 mapper 的 `base = surface`：`packages/nlp/src/lindera-analyzer.ts:122`；
- 中韩 search-only 边界：`docs/adr/0057-zh-ko-dicts-search-only.md:25`；
- Lindera v7 Jieba 重训说明：
  <https://github.com/lindera/lindera/blob/main/docs/src/migration_v6_to_v7.md#jieba-costs-retrained-on-ud-chinese-gsd>；
- `ko-dic` 不提供单词原形的官方说明：
  <https://github.com/lindera/lindera/blob/main/lindera-ko-dic/README.md>；
- Lindera v7 韩语过滤器清单（含 `korean_decompound`，无韩语 lemma 过滤器）：
  <https://github.com/lindera/lindera/blob/main/docs/src/lindera-analysis/filters.md>。

本 ADR 只记录范围决策；若未来重开中文或韩语学习面，必须另立实现任务，并为对应语言
补充黄金集、缓存失效和验收证据。
