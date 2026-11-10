# 词性语义色板与 5 类展示分类

## Goal

为词性标签建立 5 个语义色相 + 1 个中性色的展示分类：名詞 / 動詞 / 形容詞系 / 修飾 / 付属語 / その他。颜色只挂在词性标签上，词形统一主文字色；不改写原始 `Token.pos`、不改词频统计与搜索召回、不改索引 schema。

## Background

- 现状：词块的词形按 content / particle / other 三档文字色分层；词性标签（10px）与读音共用 `--ok-brand-text` 品牌粉，导致所有词性看起来同色，品牌粉也被稀释。
- 已对齐的方向（2026-11-02）是 8+1 色组；本次按语言学与认知上限重新收敛为 5+中性，8+1 正式废弃。
- 三分类作为阅读层级合理，但 `other` 混合了接続詞・感動詞（自立語）、連体詞（修饰）与記号・unknown（非词），不能作为语义分类着色。
- 颜色只做冗余编码：每个词性标签仍显示原始词性文字，颜色不能单独传义。

## Requirements

- R1. 展示分类固定为 6 类：名詞 / 動詞 / 形容詞系（形容詞・形容動詞・形状詞）/ 修飾（副詞・連体詞）/ 付属語（助詞・助動詞）/ その他（接続詞・感動詞・記号・空白・unknown・接頭/接尾）。
- R2. 颜色只出现在词性标签/徽标上；词形统一 `text-primary`；读音继续品牌色；不把颜色铺到词形、行背景或边框。
- R3. 全应用同一映射：歌词元信息词块、词卡弹窗词性 chip、播放面板分词大卡、分词调试页词表、词频表词性 chip。
- R4. 明暗两套色值；10–11px 词性文字对实际背景的对比度 ≥ 4.5:1；避免红/绿唯一区分；不新增逐类自定义设置。
- R5. 不新增「词性着色」开关：进入分词/词性展示即着色。
- R6. 不改写 `Token.pos`、不改 `PosClass` / `isContentPos` / `isRecallContentPos`、不改统计 SQL、不改召回、不落库、不重建索引。
- R7. 同步设计/术语/规范/change-log 与版本号（root 与 `apps/desktop/package.json`）。

## Non-goals

- 不做 8+1、完整 10–14 色或用户自定义色板。
- 不新增路由、API、IPC、schema 或设置项。
- 不新增全局图例；词性标签文字本身就是图例。
- 不改词卡的 Anki 布局、TTS、词典释义或交互。

## Acceptance Criteria

- [ ] `@okashi/core` 提供并导出 5+中性展示分类派生函数；IPADIC `名詞-形容動詞語幹` 归入形容詞系、`名詞-接尾` / `接頭詞` 归その他、`連体詞` 归修飾；接続詞・感動詞・記号・空白・unknown・空值归その他。
- [ ] 5 处词性标签全部使用同一映射；词块词形统一主文字色；旧三档词形色与 `--ok-token-pos-*` 无残留。
- [ ] 明暗两套 `--ok-pos-*` token 生效；5 类颜色在两种主题下可区分且对比度达标；没有品牌粉词性标签。
- [ ] 不改 raw pos / 统计 / 召回 / schema；`pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm check:theme-tokens`、`pnpm check:renderer`、桌面端 build 通过。
- [ ] 实机验证：歌词元信息分词、词卡弹窗、播放面板分词大卡、分词调试页、词频表五处；双主题、多宽度、无横向溢出、键盘焦点不变；证据为 DOM / `getComputedStyle` 实测值。
- [ ] `DESIGN.md`、`CONTEXT.md`、`docs/glossary.md`、`.trellis/spec/frontend/index.md`、`change-log/0.66.0.md`、root 与桌面端版本号同步完成。

## Notes

- 具体色值、对比度与视觉 QA 细节见 `design.md` 与 `implement.md`。
- 研究证据见 `research/pos-color-evidence.md`。
