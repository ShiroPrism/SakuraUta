# NLP 包改名迁移设计

## 1. 决策

不新建 `@okashi/en-nlp`。`@okashi/jp-nlp` 事实上已经承担多语言 NLP 职责：

- `language.ts` 负责 ja / ko / zh / en 路由；
- `lindera-analyzer.ts` 已支持日语、中文、韩语；
- 词典目录与安装器覆盖 7 套多语言词典；
- `search-candidates.ts` 编排多语言召回候选；
- worker 协议、读音、罗马音与 Anki 注音辅助也在包内。

新建英语包会迫使共享类型、worker 协议和候选编排再拆一层，增加循环依赖或第二真相。因此选择包改名：

- 目录：`packages/jp-nlp` → `packages/nlp`
- 包名：`@okashi/jp-nlp` → `@okashi/nlp`

## 2. 边界

### 包含

- 当前源码、测试、脚本与构建配置的包名 / 路径引用；
- workspace 依赖、TypeScript path alias、锁文件 importer；
- `dev:cli` 与直接读取包源码的脚本路径；
- 架构门禁、召回 golden、project-verify 与仓库当前文档；
- ADR-0008 的包改名修订注记。

### 不包含

- 任何 NLP 行为、词典选择、搜索排序、缓存键或数据库 schema 变化；
- 历史 ADR / change-log 正文重写；
- 根 `package.json` 现有的 `npm init` 元数据改动；
- 英语 lemma 功能本身；它属于后续独立特性任务。

## 3. 当前引用面

迁移前审计结果：

- 当前代码 / 脚本 / 测试 / tsconfig / root package / lockfile 中共 43 个文件、83 处引用；
- 额外存在当前文档与历史 ADR / change-log 引用；
- 直接源码路径消费者包括 `scripts/fetch-lindera-dicts.mts`、`scripts/bench-tokenize.mjs`、`scripts/build-kanji-map.mjs`、`tests/check-search-recall.mjs`；
- 架构门禁包含硬编码字符串 `@okashi/jp-nlp`；
- workspace 依赖方包括 `apps/desktop`、`@okashi/cli`、`@okashi/indexer`。

## 4. 提交拆分

按仓库重命名纪律拆成两个 commit：

1. **纯目录重命名**
   - 只执行 `git mv packages/jp-nlp packages/nlp`
   - 不修改任何文件内容
   - 该 commit 允许中间态引用暂时失效，路径引用由下一个 commit 修复

2. **包名与引用更新**
   - `package.json` name、所有 import、依赖、alias、锁文件、脚本、测试、门禁与当前文档
   - 历史文档不改正文；ADR-0008 追加改名注记
   - 完成后工作区恢复可构建、可测试

## 5. 运行时风险

- `pnpm-lock.yaml` 的 workspace importer 名称必须同步，否则依赖无法解析。
- `electron-vite` 将依赖 externalize；打包态从 workspace / deploy 的 `node_modules` 解析，包名必须与 package.json 一致。
- `scripts/*` 直接读 `packages/nlp/src/*.ts`，不能只改 import 别名。
- `tests/check-architecture.mjs` 的启发式门禁含旧包名字面量，必须同步。
- 根 `package.json` 已被无关改动污染；只能在变更引用时修改 `dev:cli` 那一行，不能把无关 hunk 带入 commit。

## 6. 回滚

- 无数据库写入、无 schema 变化、无索引变更，回滚不涉及数据。
- 引用更新 commit 可单独 revert；纯目录重命名 commit 可在其后通过反向 `git mv` 回滚。
- 若打包解析异常，先检查 `pnpm-lock.yaml` importer、desktop 依赖与 `.deploy-app/node_modules` 中的包链接。

## 7. 验证

必须运行：

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm check:search-recall
pnpm --filter @okashi/desktop build
```

若环境允许，再运行打包态冒烟：

```bash
pnpm check:packaged-desktop
```

本次不改索引 / schema / 分词口径，因此不需要执行 rebuild。
