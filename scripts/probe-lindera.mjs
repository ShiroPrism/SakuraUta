/**
 * Phase 0 probe: inspect lindera-nodejs tokenization output shape.
 * Usage: node scripts/probe-lindera.mjs
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dictsDir = path.resolve(__dirname, '..', 'data', 'dicts');

// lindera-nodejs 是 @okashi/jp-nlp 的依赖，从该包路径解析
const jpNlpRequire = createRequire(path.resolve(__dirname, '..', 'packages', 'jp-nlp', 'package.json'));
const mod = await import(pathToFileURL(jpNlpRequire.resolve('lindera-nodejs')).href);
const api = mod.default ?? mod;

const dict = api.loadDictionary(path.join(dictsDir, 'lindera-ipadic'));
const meta = dict.metadata();
console.log('== dictionary metadata ==');
console.log('name:', meta.name, '| encoding:', meta.encoding);
const obj = meta.toObject();
console.log('toObject keys:', Object.keys(obj).join(','));

console.log('\n== tokenize 昨日美味しいマグロを食べました (normal) ==');
const tokenizer = new api.Tokenizer(dict, 'normal');
for (const t of tokenizer.tokenize('昨日美味しいマグロを食べました')) {
  console.log(JSON.stringify({ surface: t.surface, details: t.details, unknown: t.isUnknown }));
}

console.log('\n== 五词回归 (normal vs decompose) ==');
const decompose = new api.Tokenizer(dict, 'decompose');
for (const word of ['可愛い', 'かわいい', '痛い', '押し寄せる', '仕込む', '騙す', '食べた', 'コーヒーショップ']) {
  const n = tokenizer
    .tokenize(word)
    .map((t) => `${t.surface}[${t.details.join('|')}]`)
    .join(' / ');
  const d = decompose
    .tokenize(word)
    .map((t) => `${t.surface}[${t.details.join('|')}]`)
    .join(' / ');
  console.log(`${word}\n  normal   : ${n}\n  decompose: ${d}`);
}

console.log('\n== 汉字混写 / 非词典词 ==');
for (const text of ['推し活が止まらない', 'I love you 愛してる', '外国人参政権']) {
  const toks = tokenizer
    .tokenize(text)
    .map((t) => `${t.surface}(${t.isUnknown ? '?' : 'd'})`)
    .join(' / ');
  console.log(`${text} → ${toks}`);
}
