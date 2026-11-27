# Cross-Layer Thinking Guide

> **Purpose**: Think through data flow across layers before implementing.

---

## The Problem

**Most bugs happen at layer boundaries**, not within layers.

Common cross-layer bugs:

- API returns format A, frontend expects format B
- Database stores X, service transforms to Y, but loses data
- Multiple layers implement the same logic differently

---

## Before Implementing Cross-Layer Features

### Step 1: Map the Data Flow

Draw out how data moves:

```
Source → Transform → Store → Retrieve → Transform → Display
```

For each arrow, ask:

- What format is the data in?
- What could go wrong?
- Who is responsible for validation?

### Step 2: Identify Boundaries

| Boundary              | Common Issues                     |
| --------------------- | --------------------------------- |
| API ↔ Service         | Type mismatches, missing fields   |
| Service ↔ Database    | Format conversions, null handling |
| Backend ↔ Frontend    | Serialization, date formats       |
| Component ↔ Component | Props shape changes               |

### Step 3: Define Contracts

For each boundary:

- What is the exact input format?
- What is the exact output format?
- What errors can occur?

---

## Common Cross-Layer Mistakes

### Mistake 1: Implicit Format Assumptions

**Bad**: Assuming date format without checking

**Good**: Explicit format conversion at boundaries

### Mistake 2: Scattered Validation

**Bad**: Validating the same thing in multiple layers

**Good**: Validate once at the entry point

### Mistake 3: Leaky Abstractions

**Bad**: Component knows about database schema

**Good**: Each layer only knows its neighbors

### Mistake 4: Every Consumer Parses The Same Payload

**Bad**: A command reads JSONL events and casts fields inline:

```typescript
const thread = (ev as { thread?: string }).thread;
const labels = (ev as { labels?: string[] }).labels;
```

This looks local, but it means every consumer owns a private version of the
event contract. The next field change will update one command and miss another.

**Good**: Decode once at the event boundary, then export typed projections:

```typescript
if (!isThreadEvent(ev)) return false;
return ev.thread === filter.thread;
```

**Rule**: For append-only logs, JSON streams, RPC payloads, or config files,
create one owner for:

- event / payload type definitions
- type guards and normalization from `unknown`
- metadata projections used by UI commands
- reducers that replay state from the source of truth

Rendering code may format fields, but it must not redefine the payload contract.

---

### Mistake 5: Assuming "Not In This Table" Means "Doesn't Exist"

**Symptom**: A field is empty/`undefined` for one class of rows, while the same
field works fine for another class — with no error anywhere.

**Cause**: The read path assumed a *storage* decision that only holds for part of
the data. Real case (ADR-0033 decision 5):

```
ingestion:  parseSubtitle → filter(line => line.role === 'text')   // 译文轨不入库
read path:  SELECT ... FROM song_lyrics  → find the non-kana row   // ← only works for audio
```

Audio worked *by coincidence*: `.lrc` ingestion has no role filter, so bilingual
LRC translation lines happened to land in the table. Video entries could never
work — the data was structurally never there. The rendering code was already
written and simply always received `undefined`.

**Rule**: Before reading a field out of a table, ask **which layer owns it**:

- If ingestion deliberately *excludes* it, it is not a storage-layer fact — it
  lives in the **display layer**, and every display surface must read it from the
  same original source (`fileResolver` → `buildLyricsEntries`), not re-derive it.
- "Just put it in the table" is **not** the fix when the exclusion is a red line
  (e.g. keeping Chinese subtitles out of `lang='ja'` word stats).

**Also applies to discriminators**: when a column is *added later*
(`media_kind`, `end_sec`), every read path must go through the existing guard
(`resolveSongMediaKind` / `hasColumn`), never a raw `SELECT` of that column —
otherwise old databases crash on a path that "couldn't possibly have video rows
anyway".

**Checklist for a "missing field" bug in a read path**:
- [ ] Which layer's decision makes it missing? (look for a `filter(...)` upstream)
- [ ] Is that decision a documented red line, or an oversight?
- [ ] Does another surface already display this field? → reuse *its* read path.
- [ ] Did I add a second implementation of the pairing/derivation logic? (→ no)

---

## Checklist for Cross-Layer Features

Before implementation:

- [ ] Mapped the complete data flow
- [ ] Identified all layer boundaries
- [ ] Defined format at each boundary
- [ ] Decided where validation happens

After implementation:

- [ ] Tested with edge cases (null, empty, invalid)
- [ ] Verified error handling at each boundary
- [ ] Checked data survives round-trip
- [ ] Checked that consumers import shared decoders / projections instead of
      casting payload fields locally
- [ ] Checked that derived state points back to the source event identifier
      (`seq`, `id`, `version`) instead of inventing a second cursor

---

## When to Create Flow Documentation

Create detailed flow docs when:

- Feature spans 3+ layers
- Multiple teams are involved
- Data format is complex
- Feature has caused bugs before
