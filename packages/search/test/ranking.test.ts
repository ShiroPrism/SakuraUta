/**
 * ADR：搜索相关性排序（0.9.1）回归测试。
 *
 * 用临时 SQLite 库构造三类命中，验证 searchAny 的相关性排序：
 *   强度 2 = 干净整词 token 命中（某 token 的 base_form == primaryTerm）
 *   强度 1 = 原文包含 primaryTerm 但被拆词（无单 token 等于它）
 *   强度 0 = 仅子词/变体命中
 * 期望顺序：强度 2 → 强度 1 → 强度 0。
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { SqliteSearchService } from "../src/index.js";

const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");

function setupDb(dbPath: string): void {
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE song_lyrics (
      id INTEGER PRIMARY KEY,
      song_id TEXT NOT NULL,
      timestamp REAL NOT NULL,
      original_text TEXT NOT NULL
    );
    CREATE TABLE lyric_tokens (
      lyric_id INTEGER NOT NULL,
      token_index INTEGER NOT NULL,
      surface TEXT NOT NULL,
      reading TEXT,
      base_form TEXT NOT NULL,
      pos TEXT,
      lang TEXT NOT NULL DEFAULT 'ja',
      PRIMARY KEY (lyric_id, token_index)
    );
  `);

  const insertLyric = db.prepare(
    "INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES (?, ?, ?, ?)"
  );
  const insertToken = db.prepare(
    "INSERT INTO lyric_tokens (lyric_id, token_index, surface, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?)"
  );

  // 强度 2：干净整词 token 命中（金輪際 作为单个 token）
  insertLyric.run(1, "song-whole", 40.0, "もう金輪際");
  insertToken.run(1, 0, "もう", "もう", "副詞", "ja");
  insertToken.run(1, 1, "金輪際", "金輪際", "名詞", "ja");

  // 强度 1：原文含 金輪際 但被拆成 金/輪/際（模拟 zh 路由拆词）
  insertLyric.run(2, "song-split", 59.0, "金輪際 get you");
  insertToken.run(2, 0, "金", "金", "名詞", "zh");
  insertToken.run(2, 1, "輪", "輪", "名詞", "zh");
  insertToken.run(2, 2, "際", "際", "名詞", "zh");

  // 强度 0：仅子词 輪 命中
  insertLyric.run(3, "song-partial", 33.0, "しあわせの輪が");
  insertToken.run(3, 0, "しあわせ", "しあわせ", "名詞", "ja");
  insertToken.run(3, 1, "の", "の", "助詞", "ja");
  insertToken.run(3, 2, "輪", "輪", "名詞", "ja");
  insertToken.run(3, 3, "が", "が", "助詞", "ja");

  db.close();
}

test("searchAny: 整词命中强度排序（干净整词 > 原文含词拆词 > 子词）", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "okashi-search-rank-"));
  const dbPath = path.join(dir, "rank.sqlite");
  try {
    setupDb(dbPath);
    const service = new SqliteSearchService({ dbPath, jmdictDbPath: path.join(dir, "missing-jmdict.db") });

    return service
      .searchAny?.(["金輪際", "金", "輪", "際"], { primaryTerm: "金輪際" })
      .then((hits) => {
        assert.ok(hits && hits.length === 3, `expected 3 hits, got ${hits?.length}`);
        const order = hits!.map((h) => h.songId);
        assert.deepEqual(
          order,
          ["song-whole", "song-split", "song-partial"],
          `排序应为 干净整词→拆词含原文→子词，实际 ${order.join(",")}`
        );
        // 干净整词命中的行应有 matched 的 金輪際 token
        const wholeHit = hits![0];
        assert.ok(wholeHit.tokens.some((t) => t.base === "金輪際" && t.matched));
      });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("searchAny: 无 primaryTerm 时退回匹配词数排序（不报错）", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "okashi-search-rank-"));
  const dbPath = path.join(dir, "rank.sqlite");
  try {
    setupDb(dbPath);
    const service = new SqliteSearchService({ dbPath, jmdictDbPath: path.join(dir, "missing-jmdict.db") });

    return service.searchAny?.(["金", "輪", "際"]).then((hits) => {
      // 只搜子词、无 金輪際 整词候选：整词行（token=金輪際）不命中，仅拆词行与子词行命中。
      assert.ok(hits && hits.length === 2, `expected 2 hits, got ${hits?.length}`);
      // 无 primaryTerm：全部强度 0，按匹配词数降序。拆词行命中 金/輪/際 3 词，应居首。
      assert.equal(hits![0].songId, "song-split");
      assert.equal(hits![1].songId, "song-partial");
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
