# 词性着色：语言学与认知证据

日期：2026-11-10

## 结论

- 3 分类（content / particle / other）作为**阅读层级**合理：对应 自立語 / 付属語 这条最硬的分界，色相预算最低。
- 3 分类作为**词性分类**不合理：`other` 混合了接続詞・感動詞（自立語）、連体詞（修饰）与記号・unknown（非词）；`連体詞` 当前甚至不在 `CONTENT_POS_HEADS`。
- 最终选择 **5 个语义色相 + 1 个中性**：名詞 / 動詞 / 形容詞系 / 修飾 / 付属語 / その他。对应学校文法的職能层级，低于可命名色相上限，保留学习最需要的名词/动词/形容词区分。
- 颜色只挂词性标签，词形统一主文字色：颜色面积最小，正文可读性最好，避免三套颜色系统（词形三档 + 标签 5 色 + 读音品牌粉）。
- 8+1 正式废弃：8 色 + 10px + 明暗两套 + 色盲已到上限；助詞/助動詞、形容詞/形状詞 分色教学收益低。

## 语言学要点

- 学校文法：先分 自立語 / 付属語；自立語按職能分 体言（名詞）、用言（動詞・形容詞・形容動詞）、修飾（副詞・連体詞）、接続詞、感動詞；付属語分 助詞・助動詞。10 品詞是二级标签，不是同级平铺。
- 内容語 / 機能語 = 开放类 / 封闭类：名詞・動詞・形容詞是典型内容語；助詞・助動詞是典型機能語。这是 3 分类骨架成立的依据。
- 形容詞・形容動詞・形状詞 同属形容词性/用言，跨词典同义；IPADIC 把 な-形容词放在 `名詞-形容動詞語幹`，首段是 名詞，只按首段分色会误染成名词色。
- `接続詞` / `感動詞` 是自立語但属话语/独立语层；放中性是展示残差，不是语义断言。`名詞-接尾` / `接頭詞` 是构词成分，不冒充名词。

## 认知/可视化要点

- 分类色相：可命名色相约 8–9 个；Healey 建议 5–10；Adobe Spectrum 建议分类色 <6，>12 很难读。10px 小字比图表更吃色相预算。
- 色盲：约 8% 男性有 CVD；Okabe-Ito 8 色是事实标准；避免红/绿唯一区分，靠明度差兜底。
- 前注意加工：颜色只在目标类是少数时 pop-out；每个 token 都上色会把颜色变成噪声。日语助词占比高，整页上色更吵。
- 颜色不能单独传义（WCAG）；词性文字标签是冗余编码，必须保留。
- 语义联想不稳定：不存在普遍成立的“名词=蓝”；固定映射 + 标签文字比“选一个有意义的色”更重要。
- chip 的实底混色会降低文字对比度；8% 与 surface-2 混色并锚定，实测 ≥4.5:1 再定；hover 不能改变 chip 的有效背景。

## 来源

- [颜色编码](https://m.baike.so.com/doc/27142189-28533164.html)：色调编码最多约 9 色，通常 5 色为宜。
- [可视化色彩设计指南](https://zhuanlan.zhihu.com/p/448581975)：Healey 5–10、Post & Greene 可命名 8、Ware 9、Delta E ≥30。
- [色彩 | 你离用好可视化配色，还要踩几次坑？](https://m.thepaper.cn/rss_newsDetail_7444732)：Adobe Spectrum 分类色 <6，>12 很难理解。
- [Okabe-Ito Colorblind-Safe Palette](https://sci-draw.com/blog/colorblind-safe-palettes-okabe-ito-reference)：8 色色盲安全，约 8% 男性 CVD。
- [品詞 - Wikipedia](https://ja.wikipedia.org/wiki/%E5%93%81%E8%A9%9E)：内容語/機能語、開いた類/閉じた類。
- [日语 - 维基百科](https://zh.wikipedia.org/zh-cn/%E6%97%A5%E8%AF%AD)：学校文法 10 品詞、自立語/付属語、体言/用言。
- [体言 - kotobank](https://kotobank.jp/word/%E4%BD%93%E8%A8%80-91058)：橋本文法的 体言/用言/副用言/感動詞 上位概念。

## 代码事实

- `packages/core/src/pos-taxonomy.ts`：`PosClass = content | particle | other`；`CONTENT_POS_HEADS` 含 名詞/動詞/形容詞/形容動詞/形状詞/副詞；`PARTICLE_POS_HEADS` 含 助詞/助動詞；`isContentPos` 与 `isRecallContentPos` 刻意并存。
- `apps/desktop/src/renderer/components/tokenizer/TokenPillFlow.vue`：词形三档 `text-primary / text-secondary / text-muted`；词性标签 `--ok-token-pos-text` = 品牌粉。
- `App.vue`：`--ok-token-pos-bg: var(--ok-brand-subtle)`、`--ok-token-pos-text: var(--ok-brand-text)`；5 处消费方（TokenPillFlow、WordDetailPopup、TokenizationPanel、TokenTable、WordStatRow）。
- `DESIGN.md` §Lyrics Metadata Tokens 当前写明“词性只用词形文字色三档”；本次要改写。
