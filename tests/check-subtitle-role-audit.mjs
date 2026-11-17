#!/usr/bin/env node
/**
 * 手工字幕角色审计（ADR-0066）。
 *
 * 默认：跑内置合成夹具，环境无关。
 * 真实样本：node --import tsx tests/check-subtitle-role-audit.mjs --root F:\Videos
 *
 * 真实样本模式只把「没有任何正文行」判为失败；混合行可能是卡拉 OK
 * （本期明确不处理），只报告数量与样本，不判失败。
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { decodeSubtitleBuffer } from '../packages/lyric-parser/src/subtitle/decode.ts';
import { parseSubtitle } from '../packages/lyric-parser/src/subtitle/index.ts';

const SAMPLE = [
  '[Script Info]',
  'ScriptType: v4.00+',
  '[V4+ Styles]',
  'Format: Name, Fontname, Fontsize',
  'Style: Dial-JP,Arial,48',
  'Style: Dial-CH,Arial,48',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:13:00.22,0:13:02.93,Dial-JP,,0,0,0,,さては私に一目ぼれしたロリコンね',
  'Dialogue: 0,0:13:00.22,0:13:02.93,Dial-CH,,0,0,0,,想必是对我一见钟情的萝莉控吧'
].join('\n');

function collectAssFiles(root) {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      let stat;
      try {
        stat = statSync(path);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        walk(path);
      } else if (name.toLowerCase().endsWith('.ass')) {
        files.push(path);
      }
    }
  };
  walk(root);
  return files;
}

function mixedTextLines(result) {
  return result.lines.filter((line) => {
    if (line.role !== 'text' || !line.rawText.includes('\n')) {
      return false;
    }
    // 已知日文行里的纯汉字续行（`鼓動` / `人魚？`）是日文歌词本身，
    // 不是「中文译文混入」。只审计语言未知或非日文的正文行。
    if (line.language === 'ja') {
      return false;
    }
    const segments = line.rawText.split('\n');
    // 卡拉 OK 会把单个汉字拆成一行（`の\nの\n名`）；那不是「中文译文混入」。
    // 只有「整段中文短语」（≥2 个汉字且无假名）才算可疑混合。
    const hanPhrase = (segment) =>
      !/[\u3040-\u30ff]/.test(segment) && (segment.match(/[\u4e00-\u9fff]/g) ?? []).length >= 2;
    return (
      segments.some((segment) => /[\u3040-\u30ff]/.test(segment)) && segments.some((segment) => hanPhrase(segment))
    );
  });
}

function runSample() {
  const result = parseSubtitle(SAMPLE, 'ass');
  const text = result.lines.find((line) => line.role === 'text');
  const translation = result.lines.find((line) => line.role === 'translation');
  if (text?.rawText !== 'さては私に一目ぼれしたロリコンね') {
    throw new Error(`synthetic text mismatch: ${text?.rawText}`);
  }
  if (translation?.rawText !== '想必是对我一见钟情的萝莉控吧') {
    throw new Error(`synthetic translation mismatch: ${translation?.rawText}`);
  }
  console.log('synthetic subtitle role audit: PASS');
  console.log(result.counts);
}

function runRoot(root) {
  const files = collectAssFiles(root);
  let parsed = 0;
  let failed = 0;
  let textZero = 0;
  let mixedFiles = 0;
  let mixedLines = 0;
  const textZeroSamples = [];
  const mixedSamples = [];

  for (const path of files) {
    try {
      const decoded = decodeSubtitleBuffer(readFileSync(path));
      const result = parseSubtitle(decoded.text, 'ass', { sourcePath: path });
      parsed += 1;
      if (result.counts.text === 0) {
        textZero += 1;
        if (textZeroSamples.length < 10) {
          textZeroSamples.push({ path, counts: result.counts });
        }
      }
      const mixed = mixedTextLines(result);
      if (mixed.length > 0) {
        mixedFiles += 1;
        mixedLines += mixed.length;
        if (mixedSamples.length < 10) {
          mixedSamples.push({ path, count: mixed.length, sample: mixed[0].rawText.slice(0, 100) });
        }
      }
    } catch (error) {
      failed += 1;
      if (textZeroSamples.length < 10) {
        textZeroSamples.push({ path, error: String(error) });
      }
    }
  }

  console.log(`subtitle role audit: root=${root}`);
  console.log({ files: files.length, parsed, failed, textZero, mixedFiles, mixedLines });
  if (textZeroSamples.length > 0) {
    console.log('text-zero / failures:', textZeroSamples);
  }
  if (mixedSamples.length > 0) {
    console.log('mixed samples (karaoke may be expected):', mixedSamples);
  }
  if (failed > 0 || textZero > 0) {
    process.exitCode = 1;
  }
}

const rootIndex = process.argv.indexOf('--root');
if (rootIndex >= 0 && process.argv[rootIndex + 1]) {
  runRoot(process.argv[rootIndex + 1]);
} else {
  runSample();
}
