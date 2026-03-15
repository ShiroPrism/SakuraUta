#!/usr/bin/env node
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function parseArgs(argv) {
  const options = {
    input: 'resource/jmdict-eng-3.6.2.json',
    output: 'data/jmdict-eng-3.6.2.db',
    table: 'jmdict',
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--input' || arg === '-i') {
      options.input = argv[index + 1] ?? options.input;
      index += 1;
      continue;
    }
    if (arg === '--output' || arg === '-o') {
      options.output = argv[index + 1] ?? options.output;
      index += 1;
      continue;
    }
    if (arg === '--table' || arg === '-t') {
      options.table = argv[index + 1] ?? options.table;
      index += 1;
      continue;
    }
  }

  return options;
}

function deriveOutputPath(inputPath, outputPath) {
  if (outputPath) {
    return resolve(outputPath);
  }

  const inputExt = extname(inputPath);
  if (!inputExt) {
    return `${inputPath}.db`;
  }

  return resolve(inputPath.slice(0, -inputExt.length) + '.db');
}

function pickRows(payload) {
  if (payload && typeof payload === 'object' && Array.isArray(payload.words)) {
    return { rows: payload.words, sourceKey: 'words' };
  }

  if (Array.isArray(payload)) {
    return { rows: payload, sourceKey: null };
  }

  if (!payload || typeof payload !== 'object') {
    throw new Error('JSON 顶层不是对象或数组，无法转换。');
  }

  const candidateKey = Object.keys(payload).find((key) => {
    const value = payload[key];
    return Array.isArray(value) && value.length > 0 && typeof value[0] === 'object' && value[0] !== null;
  });

  if (!candidateKey) {
    throw new Error('未找到可转换的对象数组，请确认 JSON 结构。');
  }

  return {
    rows: payload[candidateKey],
    sourceKey: candidateKey,
  };
}

function extractTexts(items) {
  if (!Array.isArray(items)) {
    return [];
  }

  return items
    .map((item) => {
      if (!item || typeof item !== 'object') {
        return '';
      }
      if (typeof item.text === 'string') {
        return item.text.trim();
      }
      return '';
    })
    .filter((text) => text.length > 0);
}

function extractGlosses(senseEntries) {
  if (!Array.isArray(senseEntries)) {
    return [];
  }

  const glosses = [];
  for (const sense of senseEntries) {
    if (!sense || typeof sense !== 'object' || !Array.isArray(sense.gloss)) {
      continue;
    }

    for (const gloss of sense.gloss) {
      if (!gloss || typeof gloss !== 'object') {
        continue;
      }
      const text = typeof gloss.text === 'string' ? gloss.text.trim() : '';
      const lang = typeof gloss.lang === 'string' ? gloss.lang.trim() : '';
      if (text && (!lang || lang === 'eng')) {
        glosses.push(text);
      }
    }
  }

  return glosses;
}

function toRecord(row) {
  if (!row || typeof row !== 'object') {
    return {
      entSeq: null,
      kanji: null,
      kana: null,
      gloss: null,
      jsonText: JSON.stringify(row),
    };
  }

  const kanjiTexts = extractTexts(row.kanji);
  const kanaTexts = extractTexts(row.kana);
  const glossTexts = extractGlosses(row.sense);

  const kanji = kanjiTexts.length > 0 ? [...new Set(kanjiTexts)].join(' | ') : null;
  const kana = kanaTexts.length > 0 ? [...new Set(kanaTexts)].join(' | ') : null;
  const gloss = glossTexts.length > 0 ? [...new Set(glossTexts)].join(' ; ') : null;
  const entSeq = typeof row.id === 'string' || typeof row.id === 'number' ? String(row.id) : null;

  return {
    entSeq,
    kanji,
    kana,
    gloss,
    jsonText: JSON.stringify(row),
  };
}

function quoteIdentifier(name) {
  return `"${String(name).replaceAll('"', '""')}"`;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const inputPath = resolve(options.input);
  const outputPath = deriveOutputPath(inputPath, options.output);
  const tableName = quoteIdentifier(options.table || 'jmdict');

  if (!existsSync(inputPath)) {
    throw new Error(`输入文件不存在: ${inputPath}`);
  }

  mkdirSync(dirname(outputPath), { recursive: true });

  const rawText = readFileSync(inputPath, 'utf8');
  const payload = JSON.parse(rawText);
  const { rows, sourceKey } = pickRows(payload);

  const database = new DatabaseSync(outputPath);
  database.exec('PRAGMA journal_mode = WAL;');
  database.exec('PRAGMA synchronous = NORMAL;');

  database.exec(`
    CREATE TABLE IF NOT EXISTS json_import_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  database.exec(`
    CREATE TABLE IF NOT EXISTS ${tableName} (
      ent_seq TEXT PRIMARY KEY,
      source_index INTEGER NOT NULL,
      kanji TEXT,
      kana TEXT,
      gloss TEXT,
      json_text TEXT NOT NULL
    );
  `);

  database.exec(`DELETE FROM ${tableName};`);

  const insert = database.prepare(`
    INSERT INTO ${tableName} (
      ent_seq,
      source_index,
      kanji,
      kana,
      gloss,
      json_text
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);

  const batchSize = 2000;
  for (let start = 0; start < rows.length; start += batchSize) {
    const chunk = rows
      .slice(start, start + batchSize)
      .map((row, offset) => ({ row, index: start + offset }));
    database.exec('BEGIN;');
    try {
      for (const item of chunk) {
        const record = toRecord(item.row);
        insert.run(
          record.entSeq ?? `row-${item.index}`,
          item.index,
          record.kanji,
          record.kana,
          record.gloss,
          record.jsonText,
        );
      }
      database.exec('COMMIT;');
    } catch (error) {
      database.exec('ROLLBACK;');
      throw error;
    }
  }

  const metaInsert = database.prepare('INSERT OR REPLACE INTO json_import_meta (key, value) VALUES (?, ?)');
  metaInsert.run('input_path', inputPath);
  metaInsert.run('output_path', outputPath);
  metaInsert.run('table_name', options.table || 'jmdict');
  metaInsert.run('row_count', String(rows.length));
  metaInsert.run('imported_at', new Date().toISOString());
  if (sourceKey) {
    metaInsert.run('source_key', sourceKey);
  }
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    for (const [key, value] of Object.entries(payload)) {
      if (!Array.isArray(value)) {
        metaInsert.run(`root_${key}`, typeof value === 'string' ? value : JSON.stringify(value));
      }
    }
  }

  database.exec(`CREATE INDEX IF NOT EXISTS idx_${options.table || 'jmdict'}_kanji ON ${tableName}(kanji);`);
  database.exec(`CREATE INDEX IF NOT EXISTS idx_${options.table || 'jmdict'}_kana ON ${tableName}(kana);`);
  database.exec(`CREATE INDEX IF NOT EXISTS idx_${options.table || 'jmdict'}_gloss ON ${tableName}(gloss);`);

  console.log(`✅ 导入完成: ${rows.length} 条`);
  console.log(`📥 输入: ${inputPath}`);
  console.log(`📤 输出: ${outputPath}`);
  console.log(`🗂️ 表名: ${options.table || 'jmdict'}`);
  if (sourceKey) {
    console.log(`🔎 来源数组字段: ${sourceKey}`);
  }
}

main();
