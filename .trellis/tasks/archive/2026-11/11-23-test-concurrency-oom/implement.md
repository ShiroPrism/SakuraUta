# 实施清单

> 状态：全部完成。验证证据见 `verification.md`。

## 0. 准备

- [ ] 确认分支为 `codex/test-concurrency-oom`，`git status` 干净。
- [ ] 阅读 `prd.md`。

## 1. 复现与定位

- [ ] 运行 root `pnpm test`，记录失败包与错误类型。
- [ ] 单独运行 `pnpm --filter @okashi/indexer test`，确认默认并发 OOM。
- [ ] 运行 `pnpm --filter @okashi/indexer exec tsx --test --test-concurrency=1 "tests/**/*.test.ts"`，确认串行通过。
- [ ] 记录 indexer / nlp / search 的测试数。

## 2. 修改测试入口

- [ ] root `package.json` 的 `test` 增加 `--workspace-concurrency=1`。
- [ ] 8 个真实测试包的 `test` 脚本统一加 `--test-concurrency=1`。
- [ ] `@okashi/cli` 保持 no-op，不改。
- [ ] 不修改任何测试文件或产品代码。

## 3. 验证

```bash
pnpm test
pnpm --filter @okashi/indexer test
pnpm --filter @okashi/nlp test
pnpm --filter @okashi/search test
pnpm check
```

- [ ] `pnpm test` exit 0，无 OOM。
- [ ] indexer / nlp / search 的测试数与修复前一致。
- [ ] `pnpm check` exit 0。
- [ ] 记录 `pnpm test` 的实际耗时。

## 4. 提交

- [ ] `fix(test): serialize workspace test runs to avoid OOM`。
- [ ] 更新任务验收项与验证记录。
- [ ] 归档任务并记录 journal。

## 5. 回滚

- 如果串行后仍有 OOM，先保留 root 串行，再按包定位；不要直接加 `--max-old-space-size` 掩盖问题。

## 验证结果

- 修改前 `pnpm test`：exit 1，6.7s，`packages/nlp` 的 `dict-schema.test.ts` 原生崩溃 / OOM。
- 修改后 `pnpm test`：exit 0，99.9s，9 个有 test 脚本的 workspace 包全部执行。
- `@okashi/indexer`：133 / 133 pass，38.2s。
- `@okashi/nlp`：136 / 136 pass，19.7s。
- `@okashi/search`：50 / 50 pass，22.0s。
- `pnpm check`：exit 0，46.8s（lint 17.6s + format:check 15.3s + typecheck 14.6s + architecture/agents-budget）。
- 改动范围：仅 root + 8 个包的 `test` 脚本；没有测试文件或产品代码改动。
