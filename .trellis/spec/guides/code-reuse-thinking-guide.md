# Code Reuse Thinking Guide

> **Purpose**: Stop and think before creating new code - does it already exist?

---

## The Problem

**Duplicated code is the #1 source of inconsistency bugs.**

When you copy-paste or rewrite existing logic:
- Bug fixes don't propagate
- Behavior diverges over time
- Codebase becomes harder to understand

---

## Before Writing New Code

### Step 1: Search First

```bash
# Search for similar function names
grep -r "functionName" .

# Search for similar logic
grep -r "keyword" .
```

### Step 2: Ask These Questions

| Question | If Yes... |
|----------|-----------|
| Does a similar function exist? | Use or extend it |
| Is this pattern used elsewhere? | Follow the existing pattern |
| Could this be a shared utility? | Create it in the right place |
| Am I copying code from another file? | **STOP** - extract to shared |

---

## Common Duplication Patterns

### Pattern 1: Copy-Paste Functions

**Bad**: Copying a validation function to another file

**Good**: Extract to shared utilities, import where needed

### Pattern 2: Similar Components

**Bad**: Creating a new component that's 80% similar to existing

**Good**: Extend existing component with props/variants

### Pattern 3: Repeated Constants

**Bad**: Defining the same constant in multiple files

**Good**: Single source of truth, import everywhere

### Pattern 4: Repeated Payload Field Extraction

**Bad**: Multiple consumers cast the same JSON/event fields locally:

```typescript
const description = (ev as { description?: string }).description;
const context = (ev as { context?: ContextEntry[] }).context;
```

This is duplicated contract logic even when the code is only two lines. Each
consumer now has its own definition of what a valid payload means.

**Good**: Put the decoder, type guard, or projection next to the data owner:

```typescript
if (isThreadEvent(ev)) {
  renderThreadEvent(ev);
}
```

**Rule**: If the same untyped payload field is read in 2+ places, create a
shared type guard / normalizer / projection before adding a third reader.

### Pattern 5 (counter-example): Two Same-Named Conventions That Are *Deliberately* Different Sources

**Not every duplicate is duplication.** Before "unifying" two implementations that
produce the same *kind* of output, check whether they were split on purpose.

This repo has three live examples:

| Same name | Two sources | Decided by |
| --- | --- | --- |
| 歌词文字判定 | ingestion (`isLyricToken`, `@okashi/core`) vs display (`isDisplayableToken`, `utils/tokenDisplay.ts`) | ADR-0017 |
| 语言角色判定 | ingestion (subtitle style family) vs display (contains-kana) | ADR-0029 §3 |
| 句级罗马音分段 | per-kana-unit (`formatKanaAsSpacedRomaji`, scrolling lyrics) vs per-token (`buildPerTokenRomajiText`, tokenization panel) | ADR-0033 |

**Bad**: "these two do the same thing, let me merge them behind a `mode` flag"

```typescript
// The two conversion *functions* differ (per-mora vs whole-word wanakana),
// so a mode flag would just be two implementations wearing one name.
export function formatKanaAsSpacedRomaji(kana: string, mode: 'mora' | 'token') { ... }
```

**Good**: keep them separate, and make the split legible from both sides

```typescript
// 逐假名单位：滚动歌词的罗马音行
export function formatKanaAsSpacedRomaji(kanaText: string): string | undefined { ... }

// 逐分词：分词面板的句级串（⚠️ 与上一条刻意不同源，ADR-0033）
export function buildPerTokenRomajiText(tokens: DisplayToken[]): string | undefined { ... }
```

**The test for "deliberate"**: each side's consumer has a *different reason* for
wanting its own output. Scrolling lyrics want per-beat readability; the
tokenization panel wants visible word boundaries. Both are legitimate.

**Rule**: A deliberate split must be recorded in an ADR **and** cross-referenced
by comments on *both* implementations — at least one with a `⚠️ 刻意不同源`
marker naming the other. An unrecorded split is indistinguishable from an
accident, and the next reader will "fix" it.

**But**: the split must stop at the boundary it was made for. The two romaji
conventions may differ *per panel*; the **pairing logic underneath them (which
translation belongs to which line) must still have exactly one implementation**
(`buildLyricsEntries`). Different *rendering of the same fact* is fine; two
opinions about *what the fact is* is a bug.

---

## When to Abstract

**Abstract when**:
- Same code appears 3+ times
- Logic is complex enough to have bugs
- Multiple people might need this

**Don't abstract when**:
- Only used once
- Trivial one-liner
- Abstraction would be more complex than duplication

---

## After Batch Modifications

When you've made similar changes to multiple files:

1. **Review**: Did you catch all instances?
2. **Search**: Run grep to find any missed
3. **Consider**: Should this be abstracted?

### Reducers Should Use Exhaustive Structure

When state is derived from action-like values (`action`, `kind`, `status`,
`phase`), prefer a reducer with one `switch` over scattered `if/else` updates.

```typescript
// BAD - action-specific state transitions are hard to audit
if (action === "opened") { ... }
else if (action === "comment") { ... }
else if (action === "status") { ... }

// GOOD - one reducer owns the transition table
switch (event.action) {
  case "opened":
    ...
    return;
  case "comment":
    ...
    return;
}
```

This matters when the event log is the source of truth. A reducer is the
documented replay model; display code and commands should not duplicate pieces
of that replay model.

---

## Checklist Before Commit

- [ ] Searched for existing similar code
- [ ] No copy-pasted logic that should be shared
- [ ] No repeated untyped payload field extraction outside a shared decoder
- [ ] Constants defined in one place
- [ ] Similar patterns follow same structure
- [ ] Reducer/action transitions live in one reducer or command dispatcher
