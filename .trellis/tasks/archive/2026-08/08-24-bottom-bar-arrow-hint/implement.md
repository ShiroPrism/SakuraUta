# Implement — BottomPlayerBar 专辑视图向下箭头缓动动画

## 执行清单

1. 编辑 `apps/desktop/src/renderer/components/navigation/BottomPlayerBar.vue`
   - props 中新增 `isNowPlayingOpen: boolean`。
   - 在 `<button class="h-12 w-12 ...">` 上加入 `relative` 类。
   - 在按钮内 `</button>` 之前加入 `<span v-if="isNowPlayingOpen" class="ok-now-playing-hint ...">` 徽标，内放 `<ChevronDown :size="12" />`。
   - 在 `<script setup>` 中新增 `import { ChevronDown } from 'lucide-vue-next';`。
   - 在 `<style scoped>` 块中新增：
     ```css
     @keyframes ok-now-playing-bounce { ... }
     .ok-now-playing-hint { animation: ...; }
     @media (prefers-reduced-motion: reduce) { ... }
     ```

2. 编辑 `apps/desktop/src/renderer/App.vue`
   - 在 `<BottomPlayerBar>` 调用处传入 `:is-now-playing-open="isNowPlayingOpen"`。

3. 验证
   - `pnpm --filter @okashi/desktop build` 通过。
   - playwright-electron MCP 验证：
     - 覆盖层未展开：BottomPlayerBar 专辑封面无箭头。
     - 覆盖层展开：右下 / 右上角出现 ChevronDown 圆形徽标，呈现上下循环动画。
     - 点击专辑按钮：覆盖层关闭、徽标随之消失。

4. 提交
   - commit message：`feat(desktop): BottomPlayerBar 专辑封面在「正在播放」展开时显示向下箭头缓动动画`

## 验证命令

```bash
pnpm --filter @okashi/desktop build
```

## 回滚点

- revert 对应 commit，徽标与 prop 同时回退。
