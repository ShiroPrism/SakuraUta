# ADR-0001: Sudachi 作为日语 NLP 引擎

- **Status:** Superseded by ADR-0008（**引擎选型已被推翻**：Sudachi 于 0.8.0 换成 Lindera / `lindera-nodejs`）
- **Date:** 2026-08-03
- **Supersedes:** kuromoji.js (已在 0.4.0 声称移除但残留死代码，本次彻底清理)

> **修订注记（2026-09-30，ADR-0039）**：本 ADR 的**决策主体（选 Sudachi 作为日语 NLP 引擎）已失效**，被 ADR-0008（Lindera 多语言引擎）取代；`docs/glossary.md` 亦记载「0.8.0 已替换」。此前 38 份 ADR 全部标 `Accepted`、无一标 superseded，导致本条长期误导。按 ADR 冻结纪律，下方 Context / Decision 正文**保留原样**（它记录的是当时的判断与依据），只有本状态行与注记是当前规范。

## Context

okashi 需要对日语歌词进行分词、注音（furigana）和罗马字（romaji）转换。此前使用 `kuromoji.js`，但该库：

- 维护停滞（npm 最后更新 2019 年）
- 词典需单独下载和解析路径解析，跨平台不可靠
- 不支持 WASM，加载方式依赖 Node fs

候选方案：
1. **sudachi**（WASM 绑定 sudachi.rs）— 内置 164MB 词典，跨平台，Mode C 最长切分适合歌词
2. **kuromoji.js** — 旧方案，上述问题
3. **tiny-segmenter** — 纯 JS，词典小，但注音能力弱，不适合 furigana
4. **MeCab 子进程** — 需系统安装 mecab，桌面应用不可接受外部依赖

## Decision

采用 **sudachi**（`sudachi ^0.1.5` npm 包，WASM 绑定）。

- 使用 Mode C（最长切分 + 命名实体），适合歌词中长词和专有名词
- `dictionary_form`（片假名）→ 平假名 作为 `reading`
- `normalized_form` 作为 `base`（词典形，用于搜索匹配）
- 词典内置进 WASM 二进制，无需外部词典文件

## Consequences

**优点：**
- 单依赖，跨平台，词典即装即用
- 分词精度高，注音覆盖面广
- `@okashi/jp-nlp` 保持纯 Node，可 CLI 调用、可单元测试

**代价：**
- WASM 二进制 164MB（内存占用，非磁盘——运行时加载到内存）
- 冷启动 ~6 秒（WASM 模块加载 + 词典初始化）
- `tokenize()` 是同步调用，阻塞事件循环（→ ADR-0002 缓解）

**残留清理：**
- `MecabJpNlpAnalyzer`、`KuromojiJpNlpAnalyzer` 及其辅助函数已在本次彻底删除
- `kuromoji` / `@types/kuromoji` 依赖已从 `package.json` 移除
- `packages/AGENTS.md` 中 Kuromoji 引用已修正
