# 执行计划：分词调试页左右分栏

## 步骤

### S1. 结构改造（`apps/desktop/src/renderer/views/TokenizerView.vue`）

- [x] S1.1 外层改为「容器查询壳 + 布局壳」：
  ```html
  <div class="tokenizer-page h-full min-h-0 p-4">
    <div class="tokenizer-layout flex h-full min-h-0 w-full flex-col gap-4">
      <section class="tokenizer-input-card ..." />
      <section class="... flex min-h-0 min-w-0 flex-1 flex-col" />
    </div>
  </div>
  ```
- [x] S1.2 输入卡片：
  - 去掉旧的内层 `max-w-[1080px] mx-auto`。
  - 左栏 `flex min-h-0 flex-col`；宽容器下 `width: 360px; flex-shrink: 0`。
  - 标题行：左侧标题 + Info 说明图标（悬停/键盘聚焦显示 260px 浮层），右侧「分词词典」标签 + 下拉（只列一个当前项，触发器显示所选词典名）。
  - 计数/字符移到标题下方（11px meta）；文本域 `flex-1 min-h-[160px] resize-none`（窄容器下保持 `flex: none` + `min-h-[160px]`）。
  - footer 只放动作行：填入示例 / 清空（Secondary）+ 分析（品牌填充，`ml-auto`）。
- [x] S1.3 结果卡片：保留现有 toolbar / summary / banner / content 结构；确保 `min-h-0 min-w-0 flex-1`，内部 `overflow-y-auto` 正常。
- [x] S1.4 `components/tokenizer/TokenLineFlow.vue`：词块容器的 `items-start` 改为 `items-end`，同一行词块按底边对齐（无读音词块不上浮）。
- [x] S1.5 右栏顶部「隐藏符号/未知词」「复制 JSON」：ghost → secondary；隐藏激活/复制成功用 `brandStateClass` 加品牌弱底与边框，文案同步变化。

### S2. 容器查询样式（`<style scoped>`）

```css
.tokenizer-page { container-type: inline-size; }

@container (min-width: 1100px) {
  .tokenizer-layout { flex-direction: row; }
  .tokenizer-input-card { width: 360px; flex-shrink: 0; }
  .tokenizer-textarea { flex: 1 1 auto; height: auto; }
}
```

- 默认（窄容器）：`flex-direction: column`，文本域固定高度。
- 不引入新 token / 颜色 / 阴影。

### S3. 验证

- [x] `pnpm --filter @okashi/desktop build`
- [x] `pnpm typecheck`
- [x] `pnpm check:renderer`
- [x] 实机 CDP（dev 实例，端口 9222）：
  - 1920×1080：截图；读取 `.tokenizer-layout` 的 boundingRect 与 `flex-direction`；确认 `document.scrollingElement` 无纵向滚动。
  - 1200×800：切窗口尺寸后截图；确认无横向溢出（`scrollWidth <= clientWidth`）。
  - 900×700：堆叠截图；确认文本域与结果区可用。
  - Tab 顺序检查：textarea → 词典 select → 填入示例 → 清空 → 分析。
  - 功能回归：填入示例 → 分析 → 四行 `ja`；切词表 → 行可点击弹词。

## 审查门

- 只有 `TokenizerView.vue` 的模板/样式改动；不改 `useTokenizer`、API、组件契约。
- 页面级不滚动，滚动只发生在右栏内容、文本域与弹层。
- 窄容器不得横向溢出或压缩按钮文字。

## 回滚点

- 两个渲染层文件的样式改动；回滚它们即可恢复上下布局与顶部对齐。
