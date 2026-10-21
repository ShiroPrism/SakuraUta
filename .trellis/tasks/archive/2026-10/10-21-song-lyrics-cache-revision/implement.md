# useSongLyrics 版本化缓存：执行计划

1. [ ] 修改 `apps/desktop/src/renderer/composables/useSongLyrics.ts`：
   - 增加 `primarySongId: Ref<string>` 选项。
   - 缓存条目记 `revision`。
   - 加 `cacheEpoch`、版本判断、旧响应丢弃、`onCorpusChanged` 清空与自动重取。
   - 保留 `ensureSongLines` / `getSongLines` 签名与错误语义。
2. [ ] 修改 `apps/desktop/src/renderer/App.vue`：`useSongLyrics({ primarySongId: audio.playingSongId })`。
3. [ ] 扩展 `apps/desktop/tests/corpus-revision.test.mts` 场景 12–14，使用 song-specific gate 与 `effectScope`。
4. [ ] 更新 `docs/adr/0023-search-hit-context-vs-playback-context.md`、`docs/glossary.md`。
5. [ ] 新增 `change-log/0.52.2.md`；版本改为 `0.52.2`。
6. [ ] 运行验证：

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm check:renderer
pnpm check:corpus-revision
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

7. [ ] 实机：播放歌曲 → 版本前进 → 歌词行自动重取；搜索另一首歌的命中上下文仍正常。
8. [ ] 不提交，交给主会话审计与提交。

## 审查门

- 只改 `useSongLyrics`、`App.vue`、`corpus-revision.test.mts` 与文档/版本。
- 不抽通用缓存抽象，不改 API 形状。
- 旧版本响应必须返回 `[]`，不得上屏。
