# Thinking Guides

> **Purpose**: Expand your thinking to catch things you might not have considered.

---

## Why Thinking Guides?

**Most bugs and tech debt come from "didn't think of that"**, not from lack of skill:

- Didn't think about what happens at layer boundaries → cross-layer bugs
- Didn't think about code patterns repeating → duplicated code everywhere
- Didn't think about edge cases → runtime errors
- Didn't think about future maintainers → unreadable code

These guides help you **ask the right questions before coding**.

---

## Available Guides

| Guide | Purpose | When to Use |
|-------|---------|-------------|
| [Repository Architecture and Operations Guide](./repository-architecture-and-operations.md) | Operational invariants with no other home (CDP port / graceful restart / leftover TODO) + pointers to the authoritative AGENTS / ADR rules | Before cross-layer work, search/index/NLP changes, or architecture-sensitive edits |
| [Doc and Artifact Placement Guide](./doc-and-artifact-placement.md) | File placement rules across `tests/` vs `scripts/`, docs, ADRs, change-logs, and Trellis tasks | Before adding scripts, tests, docs, or versioned changelogs |
| [Code Reuse Thinking Guide](./code-reuse-thinking-guide.md) | Identify patterns and reduce duplication | When you notice repeated patterns |
| [Cross-Layer Thinking Guide](./cross-layer-thinking-guide.md) | Think through data flow across layers | Features spanning multiple layers |

---

## Quick Reference: Thinking Triggers

### When to Think About Cross-Layer Issues

- [ ] Feature touches 3+ layers (API, Service, Component, Database)
- [ ] Data format changes between layers
- [ ] Multiple consumers need the same data
- [ ] You're not sure where to put some logic
- [ ] You are adding an event kind, JSONL record, RPC payload, or config field
- [ ] UI / command code starts casting raw payload fields directly

→ Read [Cross-Layer Thinking Guide](./cross-layer-thinking-guide.md)

### When to Think About Code Reuse

- [ ] You're writing similar code to something that exists
- [ ] You see the same pattern repeated 3+ times
- [ ] You're adding a new field to multiple places
- [ ] **You're modifying any constant or config**
- [ ] **You're creating a new utility/helper function** ← Search first!
- [ ] Two files read the same untyped payload field with local casts
- [ ] Multiple branches update the same derived state from `kind` / `action`

→ Read [Code Reuse Thinking Guide](./code-reuse-thinking-guide.md)

### When Verifying AI Cross-Review Results

- [ ] Reviewer claims "user input can be malicious" → Check the actual data source (internal manifest? user config? external API?)
- [ ] Reviewer flags "missing validation" → Is the data from a trusted internal source?
- [ ] Reviewer says "behavior change" → Read the code comments — is it intentional design?
- [ ] Reviewer identifies a "bug" in test → Mentally delete the feature being tested — does the test still pass? If yes → tautological test

**Common AI reviewer false-positive patterns**:
1. **Trust boundary confusion**: Treating internal data (bundled JSON manifests) as untrusted external input
2. **Ignoring design comments**: Flagging intentional behavior documented in code comments as bugs
3. **Variable misreading**: Not tracing a variable to its actual definition (e.g., Map keyed by path vs name)

**Verification rule**: Every CRITICAL/WARNING finding must be verified against the actual code before prioritizing. Budget ~35% false-positive rate for AI reviews.

### When a Defect's Symptom Names a Layer You Haven't Measured

- [ ] 故障被归因到某个**组件**（"网络盘解析不到" / "缓存坏了" / "并发冲突" / "驱动有 bug"）→ **先量那一层**，再采信这个归因
- [ ] 同一个组件上**有的数据正常、有的不正常** → 变量在**数据形态**，不在组件
- [ ] 现象只出现在"刚引入的东西"上 → 先找**新旧之间的命名 / 格式 / 编码差异**，别先怀疑基础设施

> **实例（`change-log/0.32.3.md`）**：报"Windows 上 alist 网络挂载盘解析不到视频字幕、搜不到"。
> 实测该盘 `stat` 1ms、13 次 `readdir` **0 失败**、`Dirent` **0 个无法判型**、抽样 `stat` 全部 0–1ms —— 盘完全健康。
> 真因是字幕后缀的**命名形态**（`.scjp.ass` / `.tcjp.ass` 复合语言后缀不在判定集合内）。
> **先量文件系统层（readdir 失败数 / 无法判型条目数 / stat 耗时），再怀疑盘。** 取证脚本 `tests/video-subtitle-pairing-check.mjs`（`--root <dir>` 接真实根，无参数则自造夹具）。

### When You Write a "Guardrail Reason" into a Plan, Comment, or ADR

- [ ] 写「X 被 A / B / C **共用**，所以不能改」之前，先 `grep` 出**真实调用点**
- [ ] 「共用」是**推断**还是**实测**？—— 函数被 `export` ≠ 它被谁调用
- [ ] 结论对、理由错，也要改：**错的理由会让下一个人基于它做出错误决策**

> **实例（`change-log/0.32.3.md`）**：规划件里写了「`pickPrimarySubtitle` 被音频侧共用，重写比较器必须保住音频侧行为」。
> `grep` 后：该函数仓内唯一调用点在**视频**字幕归组，音频侧按 baseKey 相等配对、**根本不经过它**。
> 结论（不得破坏既有排序行为）依然成立，但理由应是「**对外导出的公开 API 向后兼容**」。
> 由 `trellis-check` 发现，5 处文档（`prd.md` / `design.md` / 两个 `jsonl` / `change-log`）全量更正。

---

## Pre-Modification Rule (CRITICAL)

> **Before changing ANY value, ALWAYS search first!**

```bash
# Search for the value you're about to change
grep -r "value_to_change" .
```

This single habit prevents most "forgot to update X" bugs.

---

## How to Use This Directory

1. **Before coding**: Skim the relevant thinking guide
2. **During coding**: If something feels repetitive or complex, check the guides
3. **After bugs**: Add new insights to the relevant guide (learn from mistakes)

---

## Contributing

Found a new "didn't think of that" moment? Add it to the relevant guide.

---

**Core Principle**: 30 minutes of thinking saves 3 hours of debugging.
