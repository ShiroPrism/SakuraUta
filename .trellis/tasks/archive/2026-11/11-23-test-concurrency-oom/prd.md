# 修复 pnpm test 并发 OOM

## Goal

让 root `pnpm test` 在 Windows 本机稳定跑完：不再因为 workspace 包之间或包内测试文件之间的并发峰值触发 OOM，同时保持测试覆盖与产品行为不变。

## Background / Confirmed Facts

- root `test` 当前是 `pnpm -r --filter "@okashi/*" run test`：多个包会被同时调度。
- 各包的 test 是 `tsx --test tests/**/*.test.ts`：Node test runner 默认会并行跑多个测试文件。
- `@okashi/indexer` 在默认测试并发下 solo 也会 OOM；加 `--test-concurrency=1` 后 133/133 通过。
- root `pnpm test` 还出现过 `packages/search` OOM 与 `packages/core` 原生崩溃，说明包间并发也会叠加峰值。
- `pnpm check` 不包含 `pnpm test`；修这个不会让 pre-push 变慢。

## Requirements

### R1. 包间串行

- root `test` 增加 `--workspace-concurrency=1`，避免多个包同时跑测试。

### R2. 包内测试文件串行

- 所有真实测试包的 `test` 脚本统一加 `--test-concurrency=1`，让 Node test runner 一次只跑一个测试文件。
- 包列表：`core`、`dictionary`、`indexer`、`lyric-parser`、`music-import`、`nlp`、`search`、`tts`。
- `@okashi/cli` 仍是 no-op test，不在本任务范围内。

### R3. 覆盖不变

- 不删除、不跳过任何测试。
- 不改变测试断言、夹具或产品代码。
- `pnpm check` 与 pre-push 的行为不变。

### R4. 可验证

- root `pnpm test` 退出码 0，无 OOM。
- 至少记录 indexer / nlp / search 的测试数作为抽样证据。
- `pnpm check` 仍通过。

## Acceptance Criteria

- [x] `pnpm test` 在本机稳定跑完，exit 0，无 `heap out of memory` / `Committing semi space failed`。
- [x] `@okashi/indexer`、`@okashi/nlp`、`@okashi/search` 的测试数与修复前一致（至少抽样记录）。
- [x] `pnpm check` exit 0。
- [x] 没有测试内容或产品行为改动。
- [x] 提交后 `git status` 干净。

## Out of Scope

- `@okashi/cli` 的 no-op test 修复。
- Node engines 收敛、远程 CI 恢复、内存泄漏专项调查。
- 为了提速而重新并行化或拆分测试。
