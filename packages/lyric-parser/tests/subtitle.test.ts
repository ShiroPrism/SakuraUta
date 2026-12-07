import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectSubtitleFormat, parseSubtitle } from '../src/index.js';

/**
 * 字幕解析单测（C1 prd R2 / AC1–AC3）。
 *
 * 夹具是仓库根 `resource/` 下那两份**真实字幕**。注意 `resource/` 被 `.gitignore`
 * 忽略（它同时装着词典等本地资产），所以真实文件断言在缺文件时**显式跳过**并给出原因，
 * 而结构性规则另有合成夹具兜底（不依赖本地资源）。
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const RESOURCE_DIR = path.join(REPO_ROOT, 'resource');
const ASS_FIXTURE_NAME = '[SweetSub&VCB-Studio] Oniichan ha Oshimai! [01][Ma10p_1080p][x265_flac_2ac3].chs.ass';
const SRT_FIXTURE_NAME = '[NanakoRaws] Onii-chan wa Oshimai! - 01v2 (1080p).srt';

function readFixture(fileName: string): string | null {
  try {
    return readFileSync(path.join(RESOURCE_DIR, fileName), 'utf8');
  } catch {
    return null;
  }
}

const MISSING_FIXTURE_HINT = `夹具缺失：resource/ 被 .gitignore 忽略，${ASS_FIXTURE_NAME} / ${SRT_FIXTURE_NAME} 只存在于本地工作区`;

const assContent = readFixture(ASS_FIXTURE_NAME);
const srtContent = readFixture(SRT_FIXTURE_NAME);

/**
 * 真数据夹具：那 12 集 BDRip 的外挂字幕（只存在于作者本地；缺失则跳过）。
 * 它锁的是「非台词样式黑名单的覆盖面」—— 真机入库时漏出 `Note` / 大写 `RUBY`
 * 就是靠这个目录发现的（见 ADR-0029 §2）。
 */
const VIDEO_DIR = 'F:\\Videos\\[SweetSub&VCB-Studio] Oniichan ha Oshimai! [Ma10p_1080p]';

const VIDEO_EPISODE_FILES: string[] = (() => {
  try {
    return readdirSync(VIDEO_DIR).filter((name) => name.endsWith('.chs.ass'));
  } catch {
    return [];
  }
})();

const MISSING_VIDEO_HINT = `夹具缺失：${VIDEO_DIR} 只存在于作者本地，跳过 12 集回归`;

/** 把 ASS 内容里的字段顺序整体打乱（格式行与事件行同步重排，语义不变）。 */
function permuteAssEventsFormat(content: string): string {
  const lines = content.split(/\r\n|\n|\r/);
  let inEvents = false;
  let formatNames: string[] | null = null;
  const permuted: string[] = [];

  // 反转除 Text 外的字段顺序（Text 在 ASS 规范里必须是最后一个逗号字段）
  const permuteNames = (names: string[]): string[] => {
    const textIndex = names.indexOf('Text');
    const others = names.filter((_, index) => index !== textIndex);
    const reversed = [...others].reverse();
    if (textIndex < 0) {
      return reversed;
    }
    const result = [...reversed];
    result.splice(textIndex, 0, 'Text');
    return result;
  };

  for (const line of lines) {
    const sectionMatch = /^\[([^\]]+)\]$/.exec(line.trim());
    if (sectionMatch) {
      inEvents = sectionMatch[1].trim().toLowerCase() === 'events';
      permuted.push(line);
      continue;
    }

    if (!inEvents) {
      permuted.push(line);
      continue;
    }

    const formatMatch = /^Format:(.*)$/.exec(line);
    if (formatMatch) {
      const names = formatMatch[1].split(',').map((name) => name.trim());
      formatNames = names;
      permuted.push(`Format: ${permuteNames(names).join(', ')}`);
      continue;
    }

    const eventMatch = /^(Dialogue|Comment):(.*)$/.exec(line);
    if (!eventMatch || !formatNames) {
      permuted.push(line);
      continue;
    }

    const names = formatNames;
    const textAt = names.indexOf('Text');
    const parts = eventMatch[2].split(',');
    const values: string[] = new Array(names.length).fill('');
    for (let index = 0; index < names.length; index += 1) {
      if (index === textAt) {
        values[index] = parts.slice(textAt).join(',');
      } else {
        values[index] = parts[index] ?? '';
      }
    }

    const order = permuteNames(names);
    const reordered = order.map((name) => values[names.indexOf(name)]);
    permuted.push(`${eventMatch[1]}:${reordered.join(',')}`);
  }

  return permuted.join('\n');
}

test('detectSubtitleFormat：按扩展名探测，大小写不敏感，其他文件返回 null', () => {
  assert.equal(detectSubtitleFormat('a.ass'), 'ass');
  assert.equal(detectSubtitleFormat('A.ASS'), 'ass');
  assert.equal(detectSubtitleFormat('dir/b.srt'), 'srt');
  assert.equal(detectSubtitleFormat('dir/c.vtt'), 'vtt');
  assert.equal(detectSubtitleFormat('dir/C.VTT'), 'vtt');
  assert.equal(detectSubtitleFormat('c.lrc'), null);
  assert.equal(detectSubtitleFormat('d.txt'), null);
});

test('timedCandidates：同时间戳译文轨先出现时，候选顺序仍把 text 排在前', () => {
  const content = [
    '[Script Info]',
    'ScriptType: v4.00+',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: CN,Noto Sans,48,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1',
    'Style: JP,Noto Sans,48,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:02.00,CN,,0,0,0,,中文译文',
    'Dialogue: 0,0:00:01.00,0:00:02.00,JP,,0,0,0,,日本語'
  ].join('\n');

  const result = parseSubtitle(content, 'ass');
  const group = result.timedCandidates.filter((candidate) => candidate.time === 1);
  assert.deepEqual(
    group.map((candidate) => candidate.role),
    ['text', 'translation'],
    '候选顺序必须正文在前，展示层才能按第 1 条取正文'
  );
  assert.deepEqual(
    group.map((candidate) => candidate.order),
    [0, 1],
    'order 必须是展示顺序；下游按 order 挑主行，保留文件序会把译文翻回主行位'
  );
});

test(
  '真实 ASS：只取 Dialogue，Comment/Sign/Credit 全排除，文本/译文轨行数符合文件实际',
  { skip: assContent === null ? MISSING_FIXTURE_HINT : false },
  () => {
    const result = parseSubtitle(assContent as string, 'ass');

    // 文件实际：578 Dialogue + 21 Comment = 599 行事件
    assert.equal(result.lines.length, 599);
    assert.equal(result.counts.invalid, 0);

    // 21 条 Comment（制作声明与章节标记）
    const comments = result.lines.filter((line) => line.excludedReason === 'comment');
    assert.equal(comments.length, 21);
    assert.ok(comments.every((line) => line.role === 'excluded'));

    // 18 条 Sign（片头卡/标题/片尾署名卡），其中 3 条 Name=Credit
    const signs = result.lines.filter((line) => line.styleName === 'Sign');
    assert.equal(signs.length, 18);
    assert.ok(signs.every((line) => line.role === 'excluded' && line.excludedReason === 'style'));

    // 排除总数 = 21 Comment + 18 Sign
    assert.equal(result.counts.excluded, 39);

    // 样式族判定：CN 族 → translation，JP 族 → text（不靠「含假名」）
    const textByStyle = new Map<string, number>();
    const translationByStyle = new Map<string, number>();
    for (const line of result.lines) {
      if (line.role === 'text') {
        textByStyle.set(line.styleName ?? '', (textByStyle.get(line.styleName ?? '') ?? 0) + 1);
      } else if (line.role === 'translation') {
        translationByStyle.set(line.styleName ?? '', (translationByStyle.get(line.styleName ?? '') ?? 0) + 1);
      }
    }
    assert.deepEqual([...textByStyle.entries()].sort(), [
      ['EDJP', 35],
      ['OPJP', 23],
      ['Text - JP', 222]
    ]);
    assert.deepEqual([...translationByStyle.entries()].sort(), [
      ['EDCN', 35],
      ['OPCN', 23],
      ['Text - CN', 222]
    ]);
    assert.equal(result.counts.text, 280);
    assert.equal(result.counts.translation, 280);

    // 译文轨不参与展示候选之外的事情：timedCandidates = text + translation
    assert.equal(result.timedCandidates.length, 560);
    assert.ok(
      result.timedCandidates.every((candidate) => candidate.role === 'text' || candidate.role === 'translation')
    );

    // CN 轨独有串不得出现在正文轨（结构上不可能：它只活在 translation 里）
    const textOnly = result.lines.filter((line) => line.role === 'text').map((line) => line.rawText);
    assert.ok(textOnly.every((text) => !text.includes('有吧') && !text.includes('没吧') && !text.includes('带把')));
    assert.ok(result.lines.filter((line) => line.role === 'translation').some((line) => line.rawText.includes('有吧')));
  }
);

test(
  '真实 ASS：清洗后没有任何 rawText 含 `{` 或字面 `\\N`',
  { skip: assContent === null ? MISSING_FIXTURE_HINT : false },
  () => {
    const result = parseSubtitle(assContent as string, 'ass');
    const offenders = result.lines.filter((line) => line.rawText.includes('{') || line.rawText.includes('\\N'));
    assert.deepEqual(
      offenders.map((line) => line.rawText),
      []
    );
    // 覆写标签里的关键形态也不能残留
    assert.ok(result.lines.every((line) => !line.rawText.includes('\\pos(') && !line.rawText.includes('\\clip(')));
    // 保留行内换行：真实文件里有 \N 硬换行
    assert.ok(result.timedCandidates.some((candidate) => candidate.rawText.includes('\n')));
    // 时间换算：0:05:16.17 = 316.17 秒（厘秒，不是毫秒）
    assert.ok(result.timedCandidates.some((candidate) => Math.abs(candidate.time - 316.17) < 1e-9));
  }
);

test(
  '真实 ASS：`Format:` 字段顺序打乱后解析结果不变（证明行驱动而非列序写死）',
  { skip: assContent === null ? MISSING_FIXTURE_HINT : false },
  () => {
    const original = parseSubtitle(assContent as string, 'ass');
    const permuted = parseSubtitle(permuteAssEventsFormat(assContent as string), 'ass');
    assert.deepEqual(permuted, original);
  }
);

test(
  '真实 SRT：BOM 已剥、条数正确、多行 cue 合并、`(まひろ)` 保留',
  { skip: srtContent === null ? MISSING_FIXTURE_HINT : false },
  () => {
    const result = parseSubtitle(srtContent as string, 'srt');

    assert.equal(result.counts.text, 304);
    assert.equal(result.counts.translation, 0);
    assert.equal(result.counts.excluded, 0);
    assert.equal(result.counts.invalid, 0);

    // 首行原文是 `\uFEFF1` 的 BOM 必须已剥（首条 rawText 不能带 BOM）
    const first = result.timedCandidates[0];
    assert.equal(first.rawText, '(目覚まし時計のｱﾗｰﾑ)');
    assert.ok(!first.rawText.startsWith('\uFEFF'));
    assert.equal(first.time, 2.39);

    // 多行 cue 合并成含 \n 的单条
    const multiline = result.timedCandidates.filter((candidate) => candidate.rawText.includes('\n'));
    assert.equal(multiline.length, 98);
    assert.ok(multiline.some((candidate) => candidate.rawText === 'ｵﾚの手…\nこんなに小さかったっけ…｡'));

    // 说话人括号属于文本内容，保留原样
    const mahiro = result.timedCandidates.filter((candidate) => candidate.rawText.includes('(まひろ)'));
    assert.equal(mahiro.length, 2);
    assert.equal(mahiro[0].rawText, '(まひろ)ん ん…｡');
  }
);

const SYNTHETIC_ASS = [
  '[Script Info]',
  'ScriptType: v4.00+',
  '',
  '[V4+ Styles]',
  'Format: Name, Fontname, Fontsize',
  'Style: Text - JP,Arial,60',
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:00:01.05,0:00:03.10,Text - JP,,0,0,0,,こんにちは',
  'Dialogue: 0,0:00:01.05,0:00:03.10,Text - CN,,0,0,0,,你好',
  'Dialogue: 0,0:00:03.10,0:00:04.00,Ruby,,0,0,0,,{\\ruby}かんじ',
  'Dialogue: 0,0:00:04.00,0:00:05.00,Sign,Credit,0,0,0,,{\\an2\\fs36\\pos(960,1063)}翻译：某人',
  'Dialogue: 0,0:00:05.00,0:00:06.00,Sign,,0,0,0,,{\\pos(0,0)\\clip(m 0 0 1 1)}标题卡',
  'Dialogue: 0,0:00:06.00,0:00:07.00,Text - JP,,0,0,0,,{\\an8}',
  'Comment: 0,0:00:07.00,0:00:08.00,Text - JP,,0,0,0,,~Opening~',
  'Dialogue: 0,0:00:08.50,0:00:10.00,Text - JP,,0,0,0,,{\\fnX}行内\\N换行\\n软换行',
  'Dialogue: 0,0:00:10.00,0:00:11.00,Text - JP,,0,0,0,,全角　空格\u00A0与  连续空格',
  ''
].join('\r\n');

test('合成 ASS：Comment / Ruby / Sign / Name=Credit 全排除，空文本记 excluded(empty)', () => {
  const result = parseSubtitle(SYNTHETIC_ASS, 'ass');

  const excluded = result.lines.filter((line) => line.role === 'excluded');
  assert.deepEqual(
    excluded.map((line) => [line.styleName, line.excludedReason]),
    [
      ['Ruby', 'style'],
      ['Sign', 'style'],
      ['Sign', 'style'],
      ['Text - JP', 'empty'],
      ['Text - JP', 'comment']
    ]
  );

  assert.deepEqual(result.counts, { text: 3, translation: 1, excluded: 5, invalid: 0, ambiguous: 0 });

  // 毫秒/厘秒换算是硬要求：1.05 秒是 1050ms 不是 105ms
  assert.equal(result.lines[0].time, 1.05);
  assert.equal(result.lines[0].endTime, 3.1);

  // 覆写标签剥掉、\N 与 \n 归一成行内换行、NBSP 与全角空格压成半角空格
  const rawTexts = result.lines.map((line) => line.rawText);
  assert.ok(rawTexts.includes('行内\n换行\n软换行'));
  assert.ok(rawTexts.includes('全角 空格 与 连续空格'));
  assert.ok(rawTexts.every((text) => !text.includes('{') && !text.includes('\\N') && !text.includes('\\n')));
});

test('合成 ASS：同一时间戳的两条正文轨合并成一条（ADR-0029 §7），译文轨不参与合并', () => {
  const content = [
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:10.00,0:00:11.50,Text - JP,,0,0,0,,同时说话A',
    'Dialogue: 0,0:00:10.00,0:00:12.00,Text - JP,,0,0,0,,同时说话B',
    'Dialogue: 0,0:00:10.00,0:00:12.00,Text - CN,,0,0,0,,中文译文'
  ].join('\n');
  const result = parseSubtitle(content, 'ass');

  const textLines = result.lines.filter((line) => line.role === 'text');
  assert.equal(textLines.length, 1);
  assert.equal(textLines[0].rawText, '同时说话A\n同时说话B');
  assert.equal(textLines[0].time, 10);
  // endTime 取最大值（11.5 与 12.0 之间）
  assert.equal(textLines[0].endTime, 12);
  assert.equal(result.counts.text, 1);

  // 译文轨单独保留，不并入正文轨
  assert.equal(result.counts.translation, 1);
  assert.deepEqual(
    result.timedCandidates.map((candidate) => [candidate.role, candidate.rawText]),
    [
      ['text', '同时说话A\n同时说话B'],
      ['translation', '中文译文']
    ]
  );
});

test('合成 SRT：同一时间戳的两条 cue 也合并成一条', () => {
  const content = [
    '1',
    '00:00:10,000 --> 00:00:12,000',
    '同时A',
    '',
    '2',
    '00:00:10,000 --> 00:00:13,000',
    '同时B',
    ''
  ].join('\n');
  const result = parseSubtitle(content, 'srt');
  assert.equal(result.counts.text, 1);
  assert.equal(result.timedCandidates[0].rawText, '同时A\n同时B');
  assert.equal(result.lines[0].endTime, 13);
});

test('合成 ASS：Text 写在中间（非末位）也能按 Format 行定位', () => {
  const content = [
    '[Events]',
    'Format: Text, Start, End, Style, Name',
    'Dialogue: こんにちは, 0:00:01.00, 0:00:02.50, Text - JP, '
  ].join('\n');
  const result = parseSubtitle(content, 'ass');
  assert.equal(result.counts.text, 1);
  assert.equal(result.timedCandidates[0].rawText, 'こんにちは');
  assert.equal(result.timedCandidates[0].time, 1);
  assert.equal(result.lines[0].endTime, 2.5);
});

test('合成 ASS：同一文件两条 Format 行时以后出现的为准；Formt 行字段不足记 invalid', () => {
  const laterWins = [
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Text - JP,,0,0,0,,旧映射',
    'Format: Start, End, Style, Name, Text',
    'Dialogue: 0:00:03.00,0:00:04.00,OPCN,,后出现的映射'
  ].join('\n');
  const result = parseSubtitle(laterWins, 'ass');
  assert.deepEqual(
    result.lines.map((line) => [line.rawText, line.role]),
    [
      ['旧映射', 'text'],
      ['后出现的映射', 'translation']
    ]
  );

  const brokenFormat = ['[Events]', 'Format: Layer, Something', 'Dialogue: 0,0:00:01.00,0:00:02.00'].join('\n');
  const broken = parseSubtitle(brokenFormat, 'ass');
  assert.equal(broken.counts.invalid, 2, 'Format 行 + 无法定位字段的事件行各记一次');
  assert.equal(broken.lines.length, 0);
});

test('合成 ASS：无 [Events] 段返回空结果且 invalid 记 1', () => {
  const result = parseSubtitle('[Script Info]\nScriptType: v4.00+\n', 'ass');
  assert.deepEqual(result.counts, { text: 0, translation: 0, excluded: 0, invalid: 1, ambiguous: 0 });
  assert.deepEqual(result.lines, []);
  assert.deepEqual(result.timedCandidates, []);
});

const SYNTHETIC_SRT =
  '\uFEFF1\n00:00:01,000 --> 00:00:03,500\n一行目\n\n2\n00:00:04,000 --> 00:00:06,000\n二行目\n三行目\n';

test('合成 SRT：剥 BOM、毫秒换算、多行 cue 合并为含 \\n 的单条', () => {
  const result = parseSubtitle(SYNTHETIC_SRT, 'srt');
  assert.deepEqual(result.counts, { text: 2, translation: 0, excluded: 0, invalid: 0, ambiguous: 0 });
  assert.equal(result.timedCandidates[0].rawText, '一行目');
  assert.equal(result.timedCandidates[0].time, 1);
  assert.equal(result.lines[0].endTime, 3.5);
  assert.equal(result.timedCandidates[1].rawText, '二行目\n三行目');
});

test('合成 SRT：时间行畸形记 invalid（该 cue 文本一并丢弃），空文本 cue 记 excluded(empty)', () => {
  const content = ['1', '00:00:01,000 --> 00:00:02,000', '', '2', '00:00:0X,000 --> 00:00:04,000', '正文', ''].join(
    '\n'
  );
  const result = parseSubtitle(content, 'srt');
  // 时间行解析失败 → 该 cue 的文本无处安放，一并丢弃（只把时间行记 invalid）
  assert.deepEqual(result.counts, { text: 0, translation: 0, excluded: 1, invalid: 1, ambiguous: 0 });
  assert.deepEqual(
    result.lines.map((line) => [line.role, line.excludedReason, line.time]),
    [['excluded', 'empty', 1]]
  );
});

test('parseSubtitle 是纯函数：同一输入重复调用结果一致，且不修改入参语义', () => {
  const first = parseSubtitle(SYNTHETIC_ASS, 'ass');
  const second = parseSubtitle(SYNTHETIC_ASS, 'ass');
  assert.deepEqual(second, first);
});

// ─────────────────────────────────────────────────────────────────────────────
// 非台词样式黑名单的大小写与覆盖面（ADR-0029 §2）
// 背景：真机入库时第 5/6/8 集漏出 `Note` 与大写 `RUBY`，其中 Note 里混着 `{\p1}` 的
// 矢量绘图坐标串 —— 会变成可搜索的「词」。以下用例锁死这两条。
// ─────────────────────────────────────────────────────────────────────────────

/** 复刻真实文件的漏网形态：大写 RUBY、Note（注释 + 绘图坐标）、Title。 */
const LEAKY_STYLE_ASS = [
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:00:01.00,0:00:02.00,RUBY,,0,0,0,,{\\fs40\\pos(932,965)}♂',
  'Dialogue: 0,0:00:02.00,0:00:03.00,RUBY,,0,0,0,,{\\fs40\\pos(960,965)}※辣妹语',
  'Dialogue: 0,0:00:03.00,0:00:04.00,Note,,0,0,0,,{\\fad(500,500)}日本有在少女初潮时吃红豆饭庆祝的传统\\N红豆饭多以糯米与红豆做成',
  'Dialogue: 0,0:00:04.00,0:00:05.00,Note,,0,0,0,,{\\p1\\c&HF0F0F0&}m 20 30 l 810 30 810 160 20 160',
  'Dialogue: 0,0:00:05.00,0:00:06.00,Note,,0,0,0,,{\\p1}m 235 460 l 719 460 b 733 46',
  'Dialogue: 0,0:00:06.00,0:00:07.00,Title,,0,0,0,,第 5 话 标题卡',
  'Dialogue: 0,0:00:07.00,0:00:08.00,Design,,0,0,0,,设计样式不该被 sign 误伤',
  'Dialogue: 0,0:00:08.00,0:00:09.00,Text - JP,,0,0,0,,台词本体',
  ''
].join('\r\n');

test('合成 ASS：大写 RUBY / Note / Title 也排除（黑名单大小写不敏感 + 词元匹配）', () => {
  const result = parseSubtitle(LEAKY_STYLE_ASS, 'ass');
  const byStyle = new Map(result.lines.map((line) => [line.styleName, line]));

  for (const style of ['RUBY', 'Note', 'Title']) {
    assert.equal(byStyle.get(style)?.role, 'excluded', `${style} 应被排除`);
    assert.equal(byStyle.get(style)?.excludedReason, 'style');
  }

  // 反例保护：`Design` 含 `sign` 子串，但词元是 design ≠ sign，不得被误伤
  assert.equal(byStyle.get('Design')?.role, 'text');
  assert.equal(byStyle.get('Text - JP')?.role, 'text');
});

test('合成 ASS：矢量绘图坐标串按内容兜底排除（excludedReason=drawing）', () => {
  const content = [
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Custom,,0,0,0,,{\\p1}m 20 30 l 810 30 810 160 20 160',
    'Dialogue: 0,0:00:02.00,0:00:03.00,Custom,,0,0,0,,m 235 460 l 719 460',
    // 含坐标形态但只有一次命令 + 数字：不算绘图（避免误伤正常台词）
    'Dialogue: 0,0:00:03.00,0:00:04.00,Custom,,0,0,0,,ん… ふぁ ああ～｡',
    ''
  ].join('\r\n');
  const result = parseSubtitle(content, 'ass');

  const drawings = result.lines.filter((line) => line.excludedReason === 'drawing');
  assert.equal(drawings.length, 2, '两条坐标串都应按内容兜底排除');
  assert.ok(drawings.every((line) => line.role === 'excluded'));

  // 正常台词不受影响
  assert.equal(result.counts.text, 1);
  assert.equal(result.counts.excluded, 2);
  assert.equal(result.counts.invalid, 0);
});

test(
  '真实 12 集（Videos 目录，缺失则跳过）：正文/译文轨里没有任何绘图坐标或非台词样式',
  { skip: VIDEO_EPISODE_FILES.length === 0 ? MISSING_VIDEO_HINT : false },
  () => {
    let drawingExcludedTotal = 0;

    for (const file of VIDEO_EPISODE_FILES) {
      const content = readFileSync(path.join(VIDEO_DIR, file), 'utf8');
      const result = parseSubtitle(content, 'ass');

      const textLines = result.lines.filter((line) => line.role === 'text');
      const translationLines = result.lines.filter((line) => line.role === 'translation');
      assert.ok(textLines.length > 0, `${file} 应有正文轨`);

      // 入库候选（正文轨 + 译文轨）里都不许出现绘图坐标 —— 坐标串绝不能变成可搜索的「词」。
      // 注意：绘图行是**允许存在**的，但必须落在 excluded 里（第 10 集就有一条挂在 `Text - CN` 下）。
      for (const line of [...textLines, ...translationLines]) {
        assert.ok(
          !/[mnlbspc]\s+-?\d+(?:\.\d+)?/i.test(line.rawText),
          `${file} 的 ${line.role} 轨混入疑似绘图坐标：${line.rawText.slice(0, 60)}`
        );
      }

      // 正文轨不许来自非台词样式（Note / RUBY / Sign / Title …）
      for (const line of textLines) {
        const style = (line.styleName ?? '').toLowerCase();
        assert.ok(
          !/(^|[^a-z])(note|ruby|sign|title|screen|typeset|typesetting|staff|credit|credits|logo)([^a-z]|$)/.test(
            style
          ),
          `${file} 的正文轨混入非台词样式：${line.styleName}`
        );
      }

      drawingExcludedTotal += result.lines.filter((line) => line.excludedReason === 'drawing').length;
    }

    // 内容兜底确实在真数据上工作过（第 10 集有 1 条），但数量应该很小；
    // 若这个数字暴涨，说明出现了一批黑名单覆盖不到的样式，需要回头补样式表。
    assert.ok(
      drawingExcludedTotal <= 5,
      `按内容兜底排除的绘图行偏多（${drawingExcludedTotal}），可能有一批样式未被黑名单覆盖`
    );
  }
);

test('WebVTT：WEBVTT 头、NOTE/STYLE/REGION、cue settings、MM:SS.mmm 与 HH:MM:SS.mmm、行内标签与实体', () => {
  const vtt = [
    '\uFEFFWEBVTT - ASMR Track 01',
    'Kind: captions',
    'Language: ja',
    '',
    'NOTE',
    'This multi-line comment block',
    'must be completely ignored.',
    '',
    'STYLE',
    '::cue { color: white; }',
    '',
    'REGION',
    'id:top',
    '',
    '1',
    '00:01.250 --> 00:04.500 align:start position:10%',
    '<v Speaker><c.whisper>ねえ、</c>聞こえてる？</v>',
    '',
    '00:05.000 --> 00:08.000',
    '<i>ささやき</i> &amp; &lt;吐息&gt; <00:06.100>テスト',
    '',
    'cue-hour',
    '01:02:03.400 --> 01:02:05.900 line:90%',
    '一行目',
    '二行目',
    '',
    'bad --> cue',
    'ignored invalid text',
    '',
    '00:10.000 --> 00:11.000',
    '<v 空></v>',
    ''
  ].join('\n');

  const result = parseSubtitle(vtt, 'vtt', { sourcePath: 'Track01.ja.vtt' });
  assert.equal(result.format, 'vtt');
  assert.equal(result.counts.invalid, 1);
  assert.equal(result.counts.excluded, 1);
  assert.equal(result.counts.text, 3);

  assert.deepEqual(
    result.lines
      .filter((line) => line.role === 'text')
      .map((line) => ({ time: line.time, endTime: line.endTime, rawText: line.rawText })),
    [
      { time: 1.25, endTime: 4.5, rawText: 'ねえ、聞こえてる？' },
      { time: 5, endTime: 8, rawText: 'ささやき & <吐息> テスト' },
      { time: 3723.4, endTime: 3725.9, rawText: '一行目\n二行目' }
    ]
  );
  assert.equal(result.timedCandidates.length, 3);
});
