# 设计：在线歌单删除后刷新搜索结果

## 1. 事件流

```text
DELETE /api/remote-playlists/:id
  → remotePlaylistService.deleteRemotePlaylist()
      → withIndexWriteLock('remote-sync')
      → deleteRemotePlaylistRow()：remote_* + 投影
      → emitLibraryUpdated('remote-delete')
  → main/index.ts：webContents.send('library-index-updated', {revision, reason})
  → preload：window.okashi.onLibraryUpdated
  → useDerivedDataRefresh 统一接收
  → 注入的 refreshSearchAfterRemoteDelete()
  → useSearch 重新执行当前查询
```
只新增 renderer 侧的刷新编排；main / preload / HTTP 契约不变。

## 2. useSearch 请求世代

新增模块内世代号：

```ts
const searchGeneration = ref(0);

function beginSearch(): number {
  searchGeneration.value += 1;
  return searchGeneration.value;
}

function isCurrent(generation: number): boolean {
  return generation === searchGeneration.value;
}
```

所有搜索入口（手动、历史、自动刷新）在发起请求前取新世代；每个 `await` 之后、
写 `results` / `queryMeta` / `isSearching` / 错误之前校验世代。迟到响应直接返回，
不得修改任何可见状态。

## 3. 自动刷新

`useSearch` 暴露 `refreshAfterRemoteDelete(): Promise<void>`：

- 条件：`hasSearched.value === true` 且 `searchQuery.value.trim()` 非空；
- 使用当前 `queryMeta.value?.originalWord ?? searchQuery.value`；
- 不写搜索历史（自动事件不是用户搜索）；
- 成功时整体替换 `results` / `queryMeta`；
- 空结果保留空数组，让既有空态出现；
- 失败时保留旧结果并沿用既有错误提示；
- 与手动搜索共用同一个执行函数，仅用 `trigger` 区分是否写入搜索历史。

## 4. 事件接线

`useDerivedDataRefresh` 已拥有唯一的 `window.okashi.onLibraryUpdated` 订阅。
给它增加可选回调：

```ts
refreshSearchAfterRemoteDelete?: () => void | Promise<void>;
```

在现有回调内：

```ts
if (payload.reason === 'remote-delete') {
  void options.refreshSearchAfterRemoteDelete?.();
}
```

`App.vue` 构造 `useDerivedDataRefresh` 时注入 `search.refreshAfterRemoteDelete`。
不在 `useSearch` 里再注册第二个 IPC 监听，避免 HMR / 多实例重复订阅。

## 5. 可见状态

不引入 `scrollTop` 保存 / 恢复。自动刷新复用既有 `isSearching` 加载态与结果整体替换；
滚动位置让浏览器保持当前值即可（结果变短时自然夹到有效范围），
不新增组件 ref、`defineExpose` 或跨层 props。这样避免为一次低频管理事件扩大搜索面板 API。

## 6. 并发矩阵

| 场景 | 行为 |
| --- | --- |
| 未搜索 / 空查询 | 不请求 |
| 自动刷新成功 | 替换结果 |
| 自动刷新空结果 | 清空并显示空态 |
| 自动刷新失败 | 保留旧结果 + 错误提示 |
| 自动刷新在途，用户手动搜索 | 手动搜索取新世代，自动刷新结果被丢弃 |
| 手动搜索在途，自动刷新 | 自动刷新取新世代，手动结果被丢弃 |
| 连续两次 remote-delete | 每次取新世代，最后一次决定最终结果 |
| 组件卸载 | 事件订阅由 useDerivedDataRefresh 退订；迟到响应被世代丢弃 |

## 7. 测试

- `apps/desktop/tests/search-remote-delete-refresh.test.mjs`：stub fetch / apiClient，
  覆盖替换、空结果、失败保留、迟到响应、不写历史、无查询不请求。
- 事件接线断言：只有 `reason === 'remote-delete'` 触发刷新。
- 既有 `apps/desktop/tests/delete-online-playlist.test.mjs` 与
  `packages/indexer/tests/remote-project.test.ts` 保持全绿。
