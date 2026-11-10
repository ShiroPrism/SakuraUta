# Implement — 词性语义色板与 5 类展示分类

## 执行顺序

### 1. Core 展示分类

- [ ] `packages/core/src/pos-taxonomy.ts`
  - 新增 `PosCategory` 类型与 `posCategory(pos?)`。
  - 完整词性串先拦截：包含 `形容動詞語幹` → `adjective`；`名詞-接尾` / `接頭詞` / `接頭辞` / `接尾辞` → `other`。
  - 再按 `posHead` 映射 `noun / verb / adjective / modifier / function / other`。
  - 注释说明：展示层专用，不改 `PosClass` / `isContentPos` / `isRecallContentPos`；IPADIC な-形容词首段坍缩的坑。
- [ ] `packages/core/src/index.ts`：导出 `posCategory` 与 `type PosCategory`。
- [ ] `packages/core/tests/pos-category.test.ts`（新文件）
  - 名词：`名詞-一般`、`名詞-普通名詞-一般`、`名詞-固有名詞-人名-一般`、`名詞-サ変接続`。
  - 形容词系：`名詞-形容動詞語幹`、`名詞-非自立-形容動詞語幹`、`形状詞-一般`、`形容詞-自立`。
  - 动词：`動詞-自立`、`動詞-非自立`。
  - 修饰：`副詞-助詞類接続`、`連体詞`。
  - 付属：`助詞-格助詞-一般`、`助動詞-タ`。
  - その他：`名詞-接尾-一般`、`接頭詞-名詞接続`、`接続詞`、`感動詞`、`記号-一般`、`補助記号-句点`、`空白`、`unknown`、`SY`、`''`、`undefined`、`null`。
- [ ] 验证：`pnpm --filter @okashi/core test`、`pnpm --filter @okashi/core typecheck`。

### 2. Renderer 单一映射

- [ ] `apps/desktop/src/renderer/utils/tokenDisplay.ts`
  - 从 `@okashi/core` 引入 `posCategory` / `PosCategory` 并再导出。
  - 新增 `POS_CATEGORY_TEXT_CLASS` / `POS_CATEGORY_CHIP_CLASS`（完整字面量类字符串）。
  - 新增 `posCategoryTextClass(pos)` / `posCategoryChipClass(pos)`。
  - 删除已无消费方的 `classifyPos` / `PosClass` 再导出；保留 `posHead`。
- [ ] `apps/desktop/src/renderer/App.vue`
  - 暗色块新增 `--ok-pos-noun/verb/adjective/modifier/function/other`。
  - 亮色块新增同套 token。
  - 删除 `--ok-token-pos-bg` / `--ok-token-pos-text`（5 处消费方迁移后）。

### 3. 五处消费方

- [ ] `components/tokenizer/TokenPillFlow.vue`：删除 `surfaceClass`；词形统一 `text-[var(--ok-text-primary)]`；词性标签用 `posCategoryTextClass(token.pos)`。
- [ ] `components/WordDetailPopup.vue`：词性 chip 用 `posCategoryChipClass(selectedToken?.pos)`。
- [ ] `components/TokenizationPanel.vue`：POS 徽标用 `posCategoryChipClass(token.pos)`。
- [ ] `components/tokenizer/TokenTable.vue`：词性列 chip 用 `posCategoryChipClass(row.token.pos)`。
- [ ] `components/stats/WordStatRow.vue`：词性 chip 用 `posCategoryChipClass(stat.pos)`。
- [ ] 全仓 grep：`ok-token-pos-`、`classifyPos`、`surfaceClass` 无残留消费方（core 的 `classifyPos` 与测试除外）。

### 4. 文档/规范

- [ ] `DESIGN.md`
  - Colors 增加 Semantic POS Palette：5+中性、只挂词性标签、不是品牌强调色、明暗两套。
  - Lyrics Metadata Tokens：三档词形色改为词形统一主文字色 + 词性标签语义色。
  - 需要时更新 Word Detail Popup 的词性 chip 描述。
- [ ] `CONTEXT.md`：在「单词与读音」增加「词性粗类（PosClass）」「词性展示分类（PosCategory）」。
- [ ] `docs/glossary.md`：增加词性口径与展示分类表（PosClass / PosCategory / 语义色板 / IPADIC 坑）。
- [ ] `.trellis/spec/frontend/index.md`：更新歌词元信息分词契约中的词块视觉描述。
- [ ] `change-log/0.66.0.md`：变化 / 验证 / 已知边界。
- [ ] root `package.json` 与 `apps/desktop/package.json`：0.66.0。

## 验证命令

```bash
pnpm --filter @okashi/core test
pnpm --filter @okashi/core typecheck
pnpm typecheck
pnpm check:architecture
pnpm check:theme-tokens
pnpm check:renderer
pnpm --filter @okashi/desktop build
```

包改动后桌面端走 `dist`：验证 UI 前先 `pnpm build`，并重启 dev 应用（main 不会 HMR）。

## 实机验证（DOM / computed style，不只看截图）

1. 启动 `pnpm dev:desktop`，确认 CDP `127.0.0.1:9222` 可用；窗口置前（hidden 时过渡/rAF 不推进）。
2. 搜索 → 本地命中「入队播放」→ 全屏面板右栏「歌词元信息」→ 开「分词」：
   - 每个词块词形色统一 `text-primary`；词性标签按类别取 `--ok-pos-*`；读音仍为 `--ok-token-reading`。
   - 点词元 → 词卡 POS chip 与词块标签同色；chip 背景为同色 8% + `surface-2` 的实底混色（不随父级 hover 变化），不是品牌粉。
3. 全屏面板左栏「分词」大卡：POS 徽标同映射。
4. 分词调试页：分析一段含名词/动词/形容词/助词/接续词/记号的文本；词块与词表 chip 同映射；`名詞-形容動詞語幹` 的 な-形容词显示形容詞系色。
5. 词频表：POS chip 同映射。
6. 双主题：同时设置 `<html data-theme>` 与根容器 `data-theme`（quality-guidelines 的坑）；测 `getComputedStyle` 的 `color` / `backgroundColor` / `fontSize`。
7. 对比度：对 6 类 × 2 主题计算实际文字/实际背景对比度 ≥ 4.5:1；记录数值。
8. 多宽度：≥1100px 与 900×700 等窄宽；词块换行、无横向溢出、`scrollWidth === clientWidth`。
9. 键盘：Tab 到词块仍有 2px brand focus outline；词卡 Esc/遮罩关闭不变。
10. 旧 token 无残留：`grep -R "ok-token-pos" apps/desktop/src` 为空；`grep -R "surfaceClass" apps/desktop/src` 为空。

## 回退点

- 每个阶段单独可回退：core 分类 → renderer 映射 → 五处消费方 → 文档/版本。
- 纯展示层，无数据迁移；回退 commit 即可。
