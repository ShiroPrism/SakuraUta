# Implement — 移除 NowPlayingOverlay 顶部标题并接入 CustomTitleBar

## 执行清单

1. 编辑 `apps/desktop/src/renderer/components/NowPlayingOverlay.vue`
   - 删除 `<div class="flex h-[38px] ..."> ... </div>` 整块（含 ChevronDown 按钮 + 中部文本 + 占位 div）。
   - 删除 `import { ChevronDown } from 'lucide-vue-next';`（如全文件无其它使用）。

2. 编辑 `apps/desktop/src/renderer/App.vue`
   - 修改 `pageTitle` 顶部判断：增加 `if (isNowPlayingOpen.value) return '正在播放';`。
   - 不引入新的 prop / state。

3. 验证
   - `pnpm --filter @okashi/desktop build` 通过。
   - 用 playwright-electron MCP 在 `http://127.0.0.1:9222` 验证：
     - 覆盖层关闭：标题栏中部为当前 view 文案。
     - 覆盖层打开：标题栏中部为「正在播放」。

4. 提交
   - commit message：`fix(desktop): 移除「正在播放」顶部 header，文案并入窗口标题栏中部`

## 验证命令

```bash
pnpm --filter @okashi/desktop build
```

## 回滚点

- commit `fix(desktop): 移除 ...` 直接 revert。
- NowPlayingOverlay 和 App.vue 的改动独立 commit，可单独回滚。
