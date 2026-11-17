# 开发态 HMR 与 Vue 警告 — 技术设计

## 1. 问题边界

本任务只修开发态：

- Vite HMR 重新执行 renderer 入口后可能留下旧 App 实例；
- `App.vue → NowPlayingOverlay` 把嵌套 ref 直接当 prop 传，触发 Vue 类型警告。

不改变生产构建行为、播放队列、视频播放器或搜索上下文。

## 2. HMR 单实例生命周期

### 现状

`apps/desktop/src/renderer/main.ts` 只有：

```ts
const app = createApp(App);
app.use(router);
app.mount('#app');
```

没有 `import.meta.hot.dispose`。开发窗口在连续 HMR 后出现两个 App 实例：

- `#app.__vue_app__._instance` 指向新实例；
- 可见 DOM 的 `__vueParentComponent` 链仍指向旧实例；
- 事件处理器、搜索状态与可见 DOM 分叉。

### 设计

1. 挂载前清理容器上已存在的 Vue app：

```ts
const container = document.querySelector('#app');
const existing = (
  container as (HTMLElement & { __vue_app__?: { unmount: () => void } }) | null
)?.__vue_app__;
existing?.unmount();
```

2. 新 app 挂载后注册 HMR dispose：

```ts
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    app.unmount();
  });
}
```

这样即使入口模块被 HMR 重新执行，也先清旧 app、再挂新 app；生产构建中 `import.meta.hot` 为假，行为不变。

> 访问 `__vue_app__` 是 Vue 在挂载容器上写入的内部字段，只用于开发态兜底清理；不要把它扩散到组件层。

### 根组件 HMR

`App.vue` 本身是根组件。Vue 的根组件 HMR 会重建 setup 状态，但旧根实例的 DOM/副作用
可能继续存在，形成“可见 DOM 属于新根、`#app.__vue_app__._instance` 仍是旧根”的分叉。
因此 `App.vue` 增加一个普通 `<script>` 块，注册 HMR accept 后直接
`window.location.reload()`：根组件编辑走一次受控整页刷新，保证开发态只有一套状态。

这与“用户手动整页 reload”不同：编辑保存后自动完成，不需要用户判断何时该刷新。

## 3. `tokenizationPinnedLineTime` 解包

### 根因

`useTokenizationSync()` 返回一个普通对象，其中：

```ts
const metadataPinnedTokenLineTime = ref<number | null>(null);
return { ..., metadataPinnedTokenLineTime };
```

`App.vue` 模板直接绑定：

```vue
:tokenization-pinned-line-time="tokenizationSync.metadataPinnedTokenLineTime"
```

Vue 模板只自动解包**顶层** setup ref；嵌套在普通对象里的 ref 不会被解包，因此传给 `NowPlayingOverlay` 的是 `Ref` 对象，而 prop 声明是 `number | null`。

### 设计

在 `App.vue` 增加一个顶层 ref：

```ts
const tokenizationPinnedLineTime = tokenizationSync.metadataPinnedTokenLineTime;
```

模板改为：

```vue
:tokenization-pinned-line-time="tokenizationPinnedLineTime"
```

顶层 ref 由模板自动解包，prop 类型恢复为 `number | null`。不改变 `useTokenizationSync` 的内部契约。

## 4. Vue 警告审计

修复后重新加载开发窗口，读取干净会话的 console：

- app-origin 警告必须为 0；
- 第三方/浏览器噪声记录来源与原因；
- 不把“隐藏 console”作为修复。

## 5. 回归

- 静态回归：`main.ts` 必须含 HMR dispose；`App.vue` 必须绑定顶层 `tokenizationPinnedLineTime`。
- 开发态实测：连续 HMR 后只存在一个 App 实例；先播音频再点视频「入队播放」仍能切换当前媒体。
- 常规门禁：`pnpm typecheck`、`pnpm check:renderer`、`pnpm --filter @okashi/desktop build`。

## 6. 风险

- `existing.unmount()` 可能清理掉正在挂载的旧 app；只在入口重新执行时发生，生产无影响。
- HMR dispose 与手动清理同时执行时必须是幂等的：`unmount()` 重复调用不得抛错；若实际不幂等，用一次性 guard。
- 不要把 ref 解包修复变成全局 `toValue()` 重构；只修这一条 prop 链。
