/**
 * 真实库只读对比：旧口径（仅 SQL 白名单） vs 新口径（+ 歌词文字判定，ADR-0017）。
 * 只读打开 data/okashi.sqlite，不做任何写入。
 */
import { createRequire } from 'node:module';
import { SqliteSearchService } from '../packages/search/src/index.js';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

const DB_PATH = 'data/okashi.sqlite';

const WORDISH = /[\p{L}\p{N}]/u;
const IGNORABLE = /[\u3005\u309d\u309e\u30fb\u30fc\u30fd\u30fe]/gu;
const isWordish = (s: string): boolean => WORDISH.test(s.replace(IGNORABLE, ''));

const CONTENT = "(lt.pos LIKE '名詞%' OR lt.pos LIKE '動詞%' OR lt.pos LIKE '形容詞%' OR lt.pos LIKE '副詞%')";
const BASE = "lt.lang = 'ja' AND lt.pos != 'unknown' AND lt.base_form != ''";

function legacyAggregate(): { totalCount: number; totalWords: number; top: Array<{ w: string; c: number }> } {
  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
  try {
    const rows = db
      .prepare(
        `SELECT lt.base_form AS w, SUM(c) AS c FROM (
           SELECT base_form, COUNT(*) AS c FROM lyric_tokens lt
           WHERE ${BASE} AND ${CONTENT}
           GROUP BY base_form, pos, COALESCE(NULLIF(reading,'*'), surface)
         ) lt GROUP BY lt.base_form ORDER BY c DESC`
      )
      .all() as Array<{ w: string; c: number }>;
    let totalCount = 0;
    for (const row of rows) {
      totalCount += Number(row.c);
    }
    return { totalCount, totalWords: rows.length, top: rows.slice(0, 20).map((r) => ({ w: r.w, c: Number(r.c) })) };
  } finally {
    db.close();
  }
}

function countRemainingLinePollution(): Array<{ w: string; c: number }> {
  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
  try {
    return (
      db
        .prepare(
          `SELECT lt.base_form AS w, COUNT(*) AS c
           FROM lyric_tokens lt JOIN song_lyrics sl ON sl.id = lt.lyric_id
           WHERE sl.original_text LIKE '%：%' AND lt.lang = 'ja'
           GROUP BY lt.base_form ORDER BY c DESC LIMIT 8`
        )
        .all() as Array<{ w: string; c: number }>
    ).map((r) => ({ w: r.w, c: Number(r.c) }));
  } finally {
    db.close();
  }
}

async function main(): Promise<void> {
  const legacy = legacyAggregate();
  const service = new SqliteSearchService({ dbPath: DB_PATH });
  const content = await service.wordStats({ posFilter: 'content', limit: 0 });
  const all = await service.wordStats({ posFilter: 'all', limit: 0 });

  console.log('== 旧口径（仅词性白名单）==');
  console.log('去重词条', legacy.totalWords, '| token 总数', legacy.totalCount);
  console.log('top20:', legacy.top.map((e) => `${e.w}(${e.c})`).join(' '));

  console.log('\n== 新口径（+ 歌词文字判定）==');
  console.log('实词去重词条', content.totalWords, '| token 总数', content.totalCount);
  console.log('top20:', content.entries.slice(0, 20).map((e) => `${e.word}(${e.count})`).join(' '));
  console.log('「全部」去重词条', all.totalWords, '| token 总数', all.totalCount);
  console.log('全部口径 top20:', all.entries.slice(0, 20).map((e) => `${e.word}(${e.count})`).join(' '));

  const removedEntries = legacy.totalWords - content.totalWords;
  const removedTokens = legacy.totalCount - content.totalCount;
  console.log(`\n剔除条目 ${removedEntries} 个 / token ${removedTokens} 次`);
  console.log('新榜 top60 残留非词条:', content.entries.slice(0, 60).filter((e) => !isWordish(e.word)).length);
  console.log('新「全部」榜残留记号类词性条目:', all.entries.filter((e) => e.pos.startsWith('記号')).length);

  console.log('\n== 存量库中仍来自署名行的 token（需 rebuild 才消失）==');
  console.log(countRemainingLinePollution().map((e) => `${e.w}(${e.c})`).join(' '));
}

void main();

