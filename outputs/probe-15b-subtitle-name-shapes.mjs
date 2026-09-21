// probe-15b：① 该目录完整结构 ② 全部字幕/视频名单 ③ 与本地 F: 盘对照组比较
import fsp from 'node:fs/promises';
import path from 'node:path';

const Y_ROOT = String.raw`Y:\夸克网盘\アニメ\[DBD-Raws][【我推的孩子】][01-11TV全集+特典映像][1080P][BDRip][HEVC-10bit][简繁日双语外挂][FLAC][MKV]`;
const F_ROOT = String.raw`F:\Videos\[SweetSub&VCB-Studio] Oniichan ha Oshimai! [Ma10p_1080p]`;

async function walk(dir, out = [], depth = 0) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch (e) {
    console.log(`  readdir 失败 ${dir}: ${e.code}`);
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      out.push({ type: 'D', rel: path.relative(dir, full) === e.name ? e.name : full, depth, name: e.name });
      await walk(full, out, depth + 1);
    } else if (e.isFile()) {
      out.push({ type: 'F', path: full, depth, name: e.name });
    }
  }
  return out;
}

console.log('############ Y: 盘（alist 挂载）############');
const yEntries = await walk(Y_ROOT);
// 目录树
for (const e of yEntries) {
  if (e.type === 'D') console.log(`${'  '.repeat(e.depth)}📁 ${e.name}`);
}
console.log('');
console.log('--- 全部字幕文件 ---');
const ySubs = yEntries.filter((e) => e.type === 'F' && /\.(ass|srt|ssa|vtt)$/i.test(e.name));
for (const s of ySubs) console.log(`   ${path.relative(Y_ROOT, s.path)}`);
console.log('');
console.log('--- 全部 .mkv（前 20）---');
const yVideos = yEntries.filter((e) => e.type === 'F' && /\.mkv$/i.test(e.name));
for (const v of yVideos.slice(0, 20)) console.log(`   ${path.relative(Y_ROOT, v.path)}`);
console.log(`   ... 共 ${yVideos.length} 个`);
console.log('');
// 字幕后缀 token 统计
const tokens = new Map();
for (const s of ySubs) {
  const base = s.name.slice(0, -path.extname(s.name).length);
  const parts = base.split('.');
  const tail = parts.length > 1 ? parts[parts.length - 1] : '(无后缀)';
  tokens.set(tail, (tokens.get(tail) ?? 0) + 1);
}
console.log('--- 字幕名的「末位点分 token」分布（白名单只认 chs/cht/sc/tc/zh/ja/jp/jpn/chi/eng）---');
for (const [t, n] of tokens) console.log(`   ${t.padEnd(14)} x${n}`);

console.log('');
console.log('############ F: 盘（本地，对照组）############');
const fEntries = await walk(F_ROOT);
console.log('--- 全部字幕文件 ---');
const fSubs = fEntries.filter((e) => e.type === 'F' && /\.(ass|srt|ssa|vtt)$/i.test(e.name));
for (const s of fSubs.slice(0, 20)) console.log(`   ${path.relative(F_ROOT, s.path)}`);
console.log(`   ... 共 ${fSubs.length} 个`);
console.log('--- 前 5 个 .mkv ---');
const fVideos = fEntries.filter((e) => e.type === 'F' && /\.mkv$/i.test(e.name));
for (const v of fVideos.slice(0, 5)) console.log(`   ${path.relative(F_ROOT, v.path)}`);
