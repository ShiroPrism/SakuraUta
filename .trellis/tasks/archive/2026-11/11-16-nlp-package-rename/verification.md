# Verification

## Commits

- `50d340f` `chore(package): move jp-nlp directory`
  - 31 files changed, 0 insertions, 0 deletions
  - 全部 `R100`（纯文件移动）
- `bc2fa46` `chore(package): rename @okashi/jp-nlp to @okashi/nlp`
  - 52 files changed, 156 insertions, 154 deletions
  - 根 `package.json` 只包含 `dev:cli` filter 迁移；无关未提交元数据未纳入

## Commands

| Command | Result | Evidence |
| --- | --- | --- |
| `pnpm build` | PASS | Scope 9 of 11；全部包构建成功 |
| `pnpm typecheck` | PASS | Scope 10 of 11；全部包与 desktop typecheck 成功 |
| `pnpm test` | PASS | core 65 / tts 30 / lyric-parser 31 / search 38 / indexer 105 等；fail 0 |
| `pnpm check:architecture` | PASS | 8 个门禁 violations=0，12 tests pass |
| `pnpm check:search-recall` | PASS | desktop / cli golden 均通过，3 tests pass |
| `pnpm --filter @okashi/desktop build` | PASS | main / preload / renderer 全部构建成功 |
| `pnpm check:agents-budget` | PASS | 三份 AGENTS 均在预算内 |
| 暂存文件 ESLint | PASS | `pnpm exec eslint <changed files>` exit 0 |

## Notes

- 全仓 `pnpm lint` 仍会扫描 `.trellis/.backup-2026-11-14T12-45-21` 下的未跟踪备份脚本并报大量既有错误；与本次改名无关，未修改该目录。
- `pnpm check:packaged-desktop` 未执行：现有 `apps/desktop/release/win-unpacked/SakuraUta.exe` 是旧 0.72.0 产物，需先完整重新打包才具备验证意义。
- 本次不改索引、schema、分词口径或缓存键，因此不需要 rebuild。
