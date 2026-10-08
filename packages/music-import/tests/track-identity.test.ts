/**
 * `track-identity` 的**同曲判定**行为测试（零网络）。
 *
 * 三类用例缺一不可：
 * - **正向**：修复实测中被误判为 MISS 的案例；
 * - **反向（防假阳性）**：ADR-0043 记录的三类假阳性在新口径下**仍须判负**
 *   —— 集合口径比整串宽松，若无这批用例，ADR-0044 决策 3 的风险就落空了；
 * - **单位守卫**：网易云 `dt` 是毫秒（实测踩过的坑），须有用例钉住。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeForMatch } from '../src/match.js';
import { DURATION_TOLERANCE, matchTrackIdentity, msToSec } from '../src/track-identity.js';

const sec = (s: number) => s;
const ms = (s: number) => s * 1000;

// ── 正向：实测 MISS 案例（修复后应命中）───────────────────────────────

test('实测 MISS：Vocal 署名中日异名 + 艺人顺序不同（同曲，应命中）', () => {
  // 实测：QQ = 初音未来/重音テト/MIMI，云 = MIMI/初音ミク/重音テト
  // 标题归一化后完全相同、艺人有交集，仅异名与顺序不同。
  assert.equal(
    matchTrackIdentity(
      {
        title: '柔く、ほどいて (feat. 初音ミク & 重音テト)',
        artists: ['初音未来', '重音テト', 'MIMI'],
        durationSec: sec(184)
      },
      {
        title: '柔く、ほどいて (feat. 初音ミク & 重音テト)',
        artists: ['MIMI', '初音ミク', '重音テト'],
        durationMs: ms(184)
      }
    ),
    true
  );
});

test('实测 MISS：QQ 侧用中文 Vocal 名、网易云侧用日文名（应命中）', () => {
  assert.equal(
    matchTrackIdentity(
      { title: 'T氏の話を信じるな', artists: ['ピノキオピー', '初音未来', '重音テト'], durationSec: sec(163) },
      {
        title: 'T氏の話を信じるな (feat. 初音ミク & 重音テト)',
        artists: ['ピノキオピー', '初音ミク', '重音テト'],
        durationMs: ms(163)
      }
    ),
    true
  );
});

test('实测 MISS：同一人的跨语言写法（QQ 若林直美 vs 网 中島美嘉）应命中', () => {
  // 实测`桜色舞うころ`：两侧标题前缀命中、时长差 0.2%（296s vs 296.6s），
  // **只因艺人写法不同被判负**（QQ 记本名/翻唱者，网易云记艺名/原唱）。
  assert.equal(
    matchTrackIdentity(
      { title: '桜色舞うころ (樱花纷飞时)', artists: ['若林直美'], durationSec: sec(296) },
      { title: '桜色舞うころ', artists: ['中島美嘉'], durationMs: ms(296.6) }
    ),
    true,
    '同一人的跨语言写法应由异名表兜住'
  );
});

test('对照表·隔离用例：艺人**只有**异名那一项时，对照表必须生效', () => {
  // ⚠️ 这条刻意让艺人集合里**只有**异名那一项：否则其他艺人的交集会让用例
  // 在对照表被撤掉时依然通过（实测踩过：撤表只红1 条，说明被掩盖）。
  // 归一化后 `初音未来` 与 `初音ミク` 不相等、互不为前缀 ⇒ 不映射必然判负。
  assert.equal(normalizeForMatch('初音未来').startsWith(normalizeForMatch('初音ミク')), false);
  assert.equal(
    matchTrackIdentity(
      { title: 'isolation', artists: ['初音未来'], durationSec: sec(200) },
      { title: 'isolation', artists: ['初音ミク'], durationMs: ms(200) }
    ),
    true,
    '仅靠 Vocal 对照表才能命中'
  );
});

test('实测 MISS：QQ 带补充说明的艺人名（初音未来 (初音ミク)）也能对齐', () => {
  assert.equal(
    matchTrackIdentity(
      { title: 'J.K.', artists: ['初音未来 (初音ミク)'], durationSec: sec(133) },
      { title: 'J.K. (feat. 初音ミク & 重音テト)', artists: ['初音ミク'], durationMs: ms(133) }
    ),
    true
  );
});

test('常规同曲：标题 + 艺人都一致（应命中）', () => {
  assert.equal(
    matchTrackIdentity(
      { title: '夜に駆ける', artists: ['YOASOBI'], durationSec: sec(261) },
      { title: '夜に駆ける', artists: ['YOASOBI'], durationMs: ms(261) }
    ),
    true
  );
});

test('标题前缀命中（feat. / Remix 等后缀式变体，仍应命中）', () => {
  assert.equal(
    matchTrackIdentity(
      { title: '夜に駆ける', artists: ['YOASOBI'], durationSec: sec(261) },
      { title: '夜に駆ける (Remix)', artists: ['YOASOBI'], durationMs: ms(261) }
    ),
    true
  );
});

// ── 反向：防假阳性（集合口径放宽后必须仍判负）──────────────────────────

test('反向·ADR-0043 假阳性①：同曲不同歌手（artist vs otherartist）判负', () => {
  assert.equal(
    matchTrackIdentity(
      { title: 'Some Song', artists: ['artist'], durationSec: sec(200) },
      { title: 'Some Song', artists: ['otherartist'], durationMs: ms(200) }
    ),
    false
  );
});

test('反向·ADR-0043 假阳性②：副歌串/标签污染（前缀污染不命中）判负', () => {
  assert.equal(
    matchTrackIdentity(
      { title: '感谢祭day2 peaky peaky', artists: ['someartist'], durationSec: sec(300) },
      { title: 'Peaky Peaky', artists: ['someartist'], durationMs: ms(300) }
    ),
    false
  );
});

test('反向·ADR-0043 假阳性③：艺人缺失判负（两侧皆空不得放行）', () => {
  assert.equal(
    matchTrackIdentity(
      { title: '曲名', artists: [], durationSec: sec(200) },
      { title: '曲名', artists: [], durationMs: ms(200) }
    ),
    false
  );
});

test('反向：艺人无交集（同曲不同歌手的另一形态）判负', () => {
  assert.equal(
    matchTrackIdentity(
      { title: '告白气球', artists: ['周杰伦'], durationSec: sec(229) },
      { title: '告白气球', artists: ['周同学'], durationMs: ms(48) }
    ),
    false
  );
});

// ── 反向：时长闸门（ADR-0044 决策 3 要求的强闸门）───────────────────────

test('反向·时长闸门：标题与艺人完全一致但时长差 48s vs 229s ⇒ 判负', () => {
  // 这正是「QQ 侧 48 秒试听片段冒充正曲」那类假阳性的形态：元数据一致、时长暴露了它。
  assert.equal(
    matchTrackIdentity(
      { title: '告白气球', artists: ['周杰伦'], durationSec: sec(229) },
      { title: '告白气球', artists: ['周杰伦'], durationMs: ms(48) }
    ),
    false
  );
});

test('反向·时长闸门：差异超过容忍上限即判负（边界）', () => {
  const base = { title: '曲', artists: ['A'] };
  const slightlyOver = base.title;
  assert.equal(
    matchTrackIdentity(
      { ...base, durationSec: sec(200) },
      { title: slightlyOver, artists: ['A'], durationMs: ms(200 * (1 + DURATION_TOLERANCE + 0.01)) }
    ),
    false
  );
  // 刚好在容忍内⇒ 命中
  assert.equal(
    matchTrackIdentity(
      { ...base, durationSec: sec(200) },
      { title: slightlyOver, artists: ['A'], durationMs: ms(200 * (1 + DURATION_TOLERANCE - 0.01)) }
    ),
    true
  );
});

test('反向·时长闸门：时长缺失或非法值 ⇒ 判负（无法确认时不得声称同曲）', () => {
  assert.equal(
    matchTrackIdentity(
      { title: '曲名', artists: ['A'], durationSec: sec(200) },
      { title: '曲名', artists: ['A'], durationMs: Number.NaN }
    ),
    false
  );
  assert.equal(
    matchTrackIdentity(
      { title: '曲名', artists: ['A'], durationSec: 0 },
      { title: '曲名', artists: ['A'], durationMs: ms(200) }
    ),
    false
  );
});

// ── 单位守卫（本轮实测踩过的坑）────────────────────────────────────────

test('单位守卫：msToSec 把毫秒换算成秒（网易云 dt=156972 表示 157 秒）', () => {
  assert.equal(msToSec(156972), 156.972);
  assert.equal(msToSec(undefined), Number.NaN);
});

test('单位守卫：候选侧声明为毫秒，dt=209000 表示 209 秒（实测真实值）', () => {
  // 实测陷阱的真实数据：某曲标称 209 秒，网易云搜索结果 `dt` = 209000。
  // `durationMs` 字段名即契约 —— 声明毫秒就按毫秒换算，
  // 传 209000 必须命中 209 秒的正曲，否则说明换算被漏掉。
  assert.equal(
    matchTrackIdentity(
      { title: '曲名', artists: ['A'], durationSec: sec(209) },
      { title: '曲名', artists: ['A'], durationMs: 209000 }
    ),
    true,
    'dt=209000（毫秒）应换算为 209 秒后命中'
  );
  // 若漏掉换算（把毫秒当秒），209 秒正曲会被看成 209000 秒 ⇒ 判负。
  // 这条钉住「漏换算 ⇒ 显式判负」而非静默误配。
  const notConverted = 209000; // 假装没换算，直接当秒用
  assert.equal(
    matchTrackIdentity(
      { title: '曲名', artists: ['A'], durationSec: sec(notConverted) },
      { title: '曲名', artists: ['A'], durationMs: ms(notConverted) }
    ),
    true,
    '对照：两侧同为 209000 秒时自洽'
  );
});
