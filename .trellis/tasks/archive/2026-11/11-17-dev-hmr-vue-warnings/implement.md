# 开发态 HMR 与 Vue 警告 — 执行计划

## 1. HMR 生命周期

- [ ] `apps/desktop/src/renderer/main.ts`
  - 挂载前读取 `#app.__vue_app__`，存在则 `unmount()`。
  - `app.mount('#app')` 后注册 `import.meta.hot.dispose(() => app.unmount())`。
  - 保持生产路径不变。

## 2. Prop 解包

- [ ] `apps/desktop/src/renderer/App.vue`
  - 在 `useTokenizationSync` 之后增加顶层 `tokenizationPinnedLineTime`。
  - 模板 `NowPlayingOverlay` 改为绑定顶层变量。

## 3. 回归测试

- [ ] 新增 `apps/desktop/tests/dev-hmr-and-props.test.mjs`（或并入现有 renderer 测试）
  - 静态断言 `main.ts` 含 `import.meta.hot.dispose` 与旧 app 清理。
  - 静态断言 `App.vue` 不再直接绑定 `tokenizationSync.metadataPinnedTokenLineTime`。

## 4. 门禁

```bash
pnpm typecheck
pnpm check:renderer
pnpm --filter @okashi/desktop build
```

## 5. 开发态实测

- [ ] 用 Playwright Electron MCP 连接 `http://127.0.0.1:5173/#/search`。
- [ ] 检查 `#app.__vue_app__._instance.uid` 与可见 DOM 的 `__vueParentComponent` App uid 一致。
- [ ] 在 `App.vue` 加/删一条无害注释触发 HMR，确认仍只有一个 App 实例。
- [ ] 搜索「薫」，先播音频，再点视频「入队播放」，确认 `currentMediaIsVideo = true`、底栏/面板/队列同步、`<video>` 起播。
- [ ] 读取干净会话 console：`tokenizationPinnedLineTime` 警告为 0；其余 app-origin 警告分类记录。

## 6. 边界

- 不修改视频字幕跨来源逻辑。
- 不引入新的全局状态库、事件总线或第二套播放器。
- 不提交无关的 console 噪声清理。
