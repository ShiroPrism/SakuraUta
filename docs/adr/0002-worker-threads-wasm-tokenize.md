# ADR-0002: worker_threads 承载 WASM 分词

- **Status:** Partially superseded by ADR-0008（**WASM 承载部分已失效**；`worker_threads` 隔离部分仍有效）
- **Date:** 2026-08-03
- **Related:** ADR-0001 (sudachi 选型)

> **修订注记（2026-09-30，ADR-0039）**：本 ADR 有两个决策，命运不同 —— ①「用 WASM 跑分词」随 0.8.0 迁移到 Lindera 的 native 绑定而**失效**（见 ADR-0008）；②「用 `worker_threads` 把分词隔离出主线程」**仍然有效**，且被 ADR-0038 决策 1 沿用（索引族在 worker_thread 内直调 `@okashi/indexer`）。读本文时请只把 ② 当作现行约束。正文按冻结纪律保留原样。

## Context

sudachi WASM 的 `tokenize()` 是**同步调用**（`sudachi-analyzer.ts:156`）。`analyzeBatch` 名义 `async`，实际是 `.map()` 串行同步调用——"假 async"。

在千首歌曲入库场景下：
- 1000 首 × ~40 行/首 ≈ 4 万次同步 `tokenize()` 调用
- 全部运行在 Node.js 单线程事件循环上
- CLI 子进程事件循环被阻塞 → stdout 进度标记无法 flush → 桌面端 UI 显示冻结
- 播放路径中 `buildFuriganaHtmlWithFallback` / `buildRomajiTextWithFallback` 在 DB token 缺 reading 时回退到同步 sudachi，阻塞 HTTP 事件循环，导致音频文件请求排队

候选方案：
1. **worker_threads**（Node 内置）— WASM 移到子线程，主线程不阻塞
2. **setImmediate 让出事件循环** — 在 batch 调用间插入 `await setImmediate`，总时长不降但不假死
3. **Electron utilityProcess** — 仅桌面端可用，CLI 不可用
4. **换纯 JS 分词器** — 牺牲精度和注音能力

## Decision

采用 **worker_threads**（单 worker）。

- 新建 `packages/jp-nlp/src/worker.ts`：WASM 在 worker 内加载一次，通过消息协议响应 `warmup` / `analyze` / `analyzeBatch`
- 新建 `packages/jp-nlp/src/worker-analyzer.ts`：`WorkerSudachiAnalyzer implements JpNlpAnalyzer`，主线程包装 + 1000 条 FIFO LRU 缓存
- **单 worker**：WASM 内部单线程，N workers = N × 164MB 词典无并行收益
- worker spawn 失败时回退 `SudachiJpNlpAnalyzer`（同步），但 `analyzeBatch` 间插 `setImmediate` 让出
- 包保持 **Electron-free**：CLI 和桌面端（Node http server）均使用 Node `worker_threads`

## Consequences

**优点：**
- 主线程事件循环完全不阻塞——索引进度回调、IPC、HTTP 请求均正常
- 调用方零改动（`WorkerSudachiAnalyzer implements JpNlpAnalyzer`）
- LRU 缓存使重复播放同曲零 sudachi 调用
- CLI 和桌面端统一方案

**代价：**
- worker 内 WASM 加载仍有 ~6 秒冷启动（但在 worker 内，不阻塞主线程）
- worker 通信有序列化开销（JSON），对单行分词增加 ~1ms，可接受
- 需在 shutdown 时 `terminate()` 释放 worker 内存

**Fallback 保障：**
- worker spawn 失败 → 自动降级到同步 + setImmediate yield，应用仍可用
