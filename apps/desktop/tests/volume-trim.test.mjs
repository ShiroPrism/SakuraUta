/**
 * 音量补偿（Volume Trim）的纯函数契约 —— `renderer/utils/volumeTrim.ts`。
 *
 * **环境无关**：不连 dev 实例、不挂 Vue、不碰 localStorage。钉住四件事：
 * dB→线性换算的锚点、`composeVolume` 的钳位/恒等/非有限回落、
 * 「已到上限」判据**不说谎**、`normalizeVolumeTrimDb` 的恢复侧安全默认。
 * 放在 `apps/desktop/tests/` 而非仓库根 `tests/`：要 import 渲染层模块，必须解析到同一份实例。
 * 运行：`pnpm check:renderer`（根入口）或 `pnpm --filter @okashi/desktop test:renderer`。
 *
 * ⚠️ **断言一律用容差**：`0.2 × 10^(6/20)` 不是浮点精确值。只有刻意挑中的锚点用 `equal`。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VOLUME_TRIM_DB_DEFAULT,
  VOLUME_TRIM_DB_MAX,
  VOLUME_TRIM_DB_MIN,
  VOLUME_TRIM_DB_STEP,
  composeVolume,
  dbToLinearGain,
  isTrimTruncated,
  normalizeVolumeTrimDb
} from '../src/renderer/utils/volumeTrim.ts';

const EPSILON = 1e-9;

/** 容差断言：本模块刻意不取整，浮点尾差是预期行为而非缺陷。 */
const near = (actual, expected, message) => {
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) < EPSILON,
    `${message ?? ''} 期望 ≈${expected}，实得 ${actual}`
  );
};

/** 管线恒等：0 dB 经换算后就是线性 1。所有"不改变行为"的断言都走它，而不是硬写 1。 */
const IDENTITY_GAIN = dbToLinearGain(VOLUME_TRIM_DB_DEFAULT);

// ------------------------------------------------------------------ dB → 线性（amplitude dB）

test('dbToLinearGain: 0 dB 是恒等（精确等于 1）', () => {
  assert.equal(IDENTITY_GAIN, 1);
  assert.equal(dbToLinearGain(0), 1);
});

test('dbToLinearGain: 锚点值（amplitude dB，20·log10，不是 10·log10）', () => {
  near(dbToLinearGain(6), 1.9952623149688795, '+6 dB');
  near(dbToLinearGain(-6), 0.5011872336272722, '-6 dB');
  near(dbToLinearGain(12), 3.9810717055349722, '+12 dB');
  near(dbToLinearGain(-12), 0.251188643150958, '-12 dB');
  // 反证：写成 power dB（10^(db/10)）会得到 +6 dB → 3.981，整整差一倍
  assert.ok(Math.abs(dbToLinearGain(6) - 10 ** (6 / 10)) > 1, '不得退化成 power dB 口径');
});

test('dbToLinearGain: 范围端点把 V1 的倍数区间包在里面', () => {
  near(dbToLinearGain(VOLUME_TRIM_DB_MIN), 0.2511886432, '下限 -12 dB');
  near(dbToLinearGain(VOLUME_TRIM_DB_MAX), 3.9810717055, '上限 +12 dB');
  // 线性 0.5× ≈ -6 dB、4.0× ≈ +12.04 dB ⇒ -12..+12 覆盖了 V1 的 0.5..4.0 且下限更低
  assert.ok(dbToLinearGain(VOLUME_TRIM_DB_MIN) < 0.5, '必须能压到 V1 下限之下（歌曲要能压低）');
  assert.ok(dbToLinearGain(VOLUME_TRIM_DB_MAX) > 3.9, '上限至少不比 V1 弱');
});

test('dbToLinearGain: 非有限回落恒等 1', () => {
  assert.equal(dbToLinearGain(Number.NaN), 1);
  assert.equal(dbToLinearGain(Number.POSITIVE_INFINITY), 1);
  assert.equal(dbToLinearGain(Number.NEGATIVE_INFINITY), 1);
});

// ------------------------------------------------------------------ composeVolume 不变量 2：恒等

test('composeVolume: gain 为恒等时返回钳位后的 master（补偿默认不改变任何行为）', () => {
  assert.equal(composeVolume(0.2, IDENTITY_GAIN), 0.2); // ×1 浮点精确
  assert.equal(composeVolume(0, IDENTITY_GAIN), 0);
  assert.equal(composeVolume(1, IDENTITY_GAIN), 1);
  near(composeVolume(0.7, IDENTITY_GAIN), 0.7);
  near(composeVolume(0.13, IDENTITY_GAIN), 0.13);
});

// ------------------------------------------------------------------ 正常相乘

test('composeVolume: 主控 × gain', () => {
  assert.equal(composeVolume(0.2, 2), 0.4); // 浮点精确，可直接 equal
  near(composeVolume(0.2, 1.5), 0.3);
  near(composeVolume(0.2, dbToLinearGain(12)), 0.7962143411, '默认主控推到 +12 dB 仍有 headroom');
  near(composeVolume(0.2, dbToLinearGain(-6)), 0.1002374467, 'V2 实机 A′ 那一格');
  near(composeVolume(0.2, dbToLinearGain(6)), 0.399052463, 'V2 实机 B′ 那一格');
  near(composeVolume(0.25, dbToLinearGain(3)), 0.3531343862, '+3 dB ≈ 1.41254×');
  near(composeVolume(0.1, 0.5), 0.05, '负向补偿');
});

test('composeVolume: 0.2 × 1.5 确实不等于 0.3 —— 这就是断言必须用容差的原因', () => {
  assert.notEqual(0.2 * 1.5, 0.3);
  assert.equal(0.2 * 1.5, 0.30000000000000004);
  near(composeVolume(0.2, 1.5), 0.3);
});

// ------------------------------------------------------------------ 不变量 1a：上限钳位（静默饱和）

test('composeVolume: 乘积超过 1 时静默钳到 1', () => {
  assert.equal(composeVolume(0.5, 2), 1);
  assert.equal(composeVolume(1, dbToLinearGain(VOLUME_TRIM_DB_MAX)), 1);
  assert.equal(composeVolume(0.8, 3), 1);
  assert.equal(composeVolume(0.34, 4), 1);
  assert.equal(composeVolume(0.5, dbToLinearGain(12)), 1, 'V2 实机 D′：0.5 × +12 dB 撞上限');
});

// ------------------------------------------------------------------ 不变量 1b：下限钳位

test('composeVolume: 任一侧触零即为零；master 越界先被钳进 [0,1]', () => {
  assert.equal(composeVolume(0, 4), 0);
  assert.equal(composeVolume(0.2, 0), 0);
  assert.equal(composeVolume(-1, 2), 0);
  assert.equal(composeVolume(2, 1), 1);
  assert.equal(composeVolume(2, 0.5), 0.5); // 先钳 master 再相乘：1 × 0.5，不是 2 × 0.5
});

// ------------------------------------------------------------------ 不变量 3：非有限回落

test('composeVolume: master 非有限 → 静音（0）', () => {
  assert.equal(composeVolume(Number.NaN, 2), 0);
  assert.equal(composeVolume(Number.POSITIVE_INFINITY, 2), 0);
  assert.equal(composeVolume(Number.NEGATIVE_INFINITY, 2), 0);
});

test('composeVolume: gain 非有限 → 恒等（1），回落成"不补偿"而不是静音或爆音', () => {
  near(composeVolume(0.2, Number.NaN), 0.2);
  near(composeVolume(0.2, Number.POSITIVE_INFINITY), 0.2);
  near(composeVolume(0.2, Number.NEGATIVE_INFINITY), 0.2);
});

test('composeVolume: 任何输入组合都不产出 NaN 且恒在 [0,1] —— 否则 volume setter 抛 IndexSizeError', () => {
  // Math.min(1, Math.max(0, NaN)) 得到的是 NaN，这正是那两条守卫存在的理由。
  const nasty = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0, 0, 1, -1, 2, 0.2];
  for (const master of nasty) {
    for (const gain of nasty) {
      const value = composeVolume(master, gain);
      assert.ok(Number.isFinite(value), `composeVolume(${master}, ${gain}) 产出非有限值 ${value}`);
      assert.ok(value >= 0 && value <= 1, `composeVolume(${master}, ${gain}) = ${value} 越出 [0,1]`);
    }
  }
});

test('composeVolume: 不重复钳 gain 的值域（越界 gain 会原样参与相乘，由上限钳位兜住）', () => {
  // 值域归一是 normalizeVolumeTrimDb 在写入侧与恢复侧的事；这里重复钳会把"忘了归一"的 bug 藏起来。
  assert.equal(composeVolume(0.2, 99), 1); // 若此处再钳到 3.981，结果会是 0.796 而不是 1
});

// ------------------------------------------------------------------ isTrimTruncated（不说谎）

test('isTrimTruncated: 说谎反例 —— master 推满 + 0 dB 不是截断', () => {
  assert.equal(composeVolume(1, IDENTITY_GAIN), 1); // 元素确实是 1
  assert.equal(isTrimTruncated(1, VOLUME_TRIM_DB_DEFAULT), false); // 但没有截断 ⇒ 不能提示
});

test('isTrimTruncated: 判据是截断前的乘积 > 1', () => {
  assert.equal(isTrimTruncated(0.5, 12), true, '0.5 × 3.981 = 1.99 > 1');
  assert.equal(isTrimTruncated(0.2, 12), false, '0.2 × 3.981 = 0.796 未截断（默认主控下的常态）');
  assert.equal(isTrimTruncated(0.26, 12), true, '0.26 × 3.981 = 1.035 > 1');
  assert.equal(isTrimTruncated(0.25, 12), false, '0.25 × 3.981 = 0.995 差一点点没截断');
  assert.equal(isTrimTruncated(0, 12), false, '静音谈不上截断');
});

test('isTrimTruncated: 乘积恰好等于 1 不算截断（ε 的语义）', () => {
  // master 取 gain 的倒数 ⇒ 乘积 = 1，属于"刚好推满"，不是"被切掉"
  const gain = dbToLinearGain(9);
  assert.equal(isTrimTruncated(1 / gain, 9), false);
  assert.equal(isTrimTruncated(1 / gain + 0.01, 9), true);
});

test('isTrimTruncated: 负补偿永不截断；master > 1 先钳位', () => {
  assert.equal(isTrimTruncated(1, -12), false);
  assert.equal(isTrimTruncated(1, VOLUME_TRIM_DB_MIN), false);
  assert.equal(isTrimTruncated(2, 0), false, 'master 钳到 1 后乘积 = 1，非截断');
  assert.equal(isTrimTruncated(2, 6), true, 'master 钳到 1 后 × 1.995 > 1');
});

test('isTrimTruncated: 非有限输入一律 false（恒等回落，无从截断）且不抛', () => {
  assert.equal(isTrimTruncated(Number.NaN, 12), false);
  assert.equal(isTrimTruncated(Number.POSITIVE_INFINITY, 12), false);
  assert.equal(isTrimTruncated(0.5, Number.NaN), false, 'dB 非有限 → gain 恒等 1 → 未截断');
});

test('isTrimTruncated 与 composeVolume 必须自洽（防止提示与钳位各说各话）', () => {
  const masters = [0, 0.05, 0.2, 0.25, 0.3, 0.5, 0.7, 1];
  const dbs = [VOLUME_TRIM_DB_MIN, -6, -0.5, 0, 0.5, 3, 6, 9, VOLUME_TRIM_DB_MAX];
  for (const master of masters) {
    for (const db of dbs) {
      const composed = composeVolume(master, dbToLinearGain(db));
      const truncated = isTrimTruncated(master, db);
      if (truncated) {
        assert.equal(composed, 1, `截断却未满 1：master=${master} db=${db} → ${composed}`);
      } else {
        assert.ok(
          master * dbToLinearGain(db) <= 1 + EPSILON,
          `未报截断但乘积已越界：master=${master} db=${db} 乘积=${master * dbToLinearGain(db)}`
        );
      }
    }
  }
});

// ------------------------------------------------------------------ normalizeVolumeTrimDb

test('normalizeVolumeTrimDb: 范围内的值原样通过', () => {
  assert.equal(normalizeVolumeTrimDb(VOLUME_TRIM_DB_DEFAULT), 0);
  assert.equal(normalizeVolumeTrimDb(VOLUME_TRIM_DB_MIN), VOLUME_TRIM_DB_MIN);
  assert.equal(normalizeVolumeTrimDb(VOLUME_TRIM_DB_MAX), VOLUME_TRIM_DB_MAX);
  near(normalizeVolumeTrimDb(2.5), 2.5);
  near(normalizeVolumeTrimDb(-0.5), -0.5);
});

test('normalizeVolumeTrimDb: 越界钳到 ±12', () => {
  assert.equal(normalizeVolumeTrimDb(-99), VOLUME_TRIM_DB_MIN);
  assert.equal(normalizeVolumeTrimDb(-12.5), VOLUME_TRIM_DB_MIN);
  assert.equal(normalizeVolumeTrimDb(99), VOLUME_TRIM_DB_MAX);
  assert.equal(normalizeVolumeTrimDb(12.5), VOLUME_TRIM_DB_MAX);
});

test('normalizeVolumeTrimDb: 非有限回落恒等 0 —— 覆盖 localStorage 被写坏 / 缺字段 / 非数值路径', () => {
  assert.equal(normalizeVolumeTrimDb(Number.NaN), VOLUME_TRIM_DB_DEFAULT);
  assert.equal(normalizeVolumeTrimDb(Number.POSITIVE_INFINITY), VOLUME_TRIM_DB_DEFAULT);
  assert.equal(normalizeVolumeTrimDb(Number.NEGATIVE_INFINITY), VOLUME_TRIM_DB_DEFAULT);
  // 恢复侧实际写的是 normalizeVolumeTrimDb(Number(parsed.x ?? 0))：
  assert.equal(normalizeVolumeTrimDb(Number('abc')), VOLUME_TRIM_DB_DEFAULT); // 存了字符串
  assert.equal(normalizeVolumeTrimDb(Number(undefined)), VOLUME_TRIM_DB_DEFAULT);
  assert.equal(normalizeVolumeTrimDb(Number(null)), VOLUME_TRIM_DB_DEFAULT, 'Number(null)=0，本就是恒等');
});

test('normalizeVolumeTrimDb: 旧版"倍数"残值不会被当 dB 用错（单位显形的实证）', () => {
  // V1 存的 videoVolumeTrim: 1 是「1 倍 = 恒等」，若被当 dB 读就是 +1 dB（提升 12%）。
  // 本版靠字段改名规避（prd C10），这里只钉住"两者不可互换解读"这一事实。
  assert.notEqual(dbToLinearGain(1), 1, '1 dB ≠ 1 倍 ⇒ 同名不同单位必然是静默错误');
  near(dbToLinearGain(1), 1.1220184543, '+1 dB ≈ 1.12×');
});

// ------------------------------------------------------------------ 常量与步进自洽

test('常量自洽：MIN < DEFAULT < MAX，DEFAULT 是恒等，步进能整除区间', () => {
  assert.ok(VOLUME_TRIM_DB_MIN < VOLUME_TRIM_DB_DEFAULT);
  assert.ok(VOLUME_TRIM_DB_DEFAULT < VOLUME_TRIM_DB_MAX);
  assert.equal(VOLUME_TRIM_DB_DEFAULT, 0);
  assert.equal(VOLUME_TRIM_DB_STEP, 0.5);
  assert.equal(dbToLinearGain(VOLUME_TRIM_DB_DEFAULT), 1);
  // 区间对称 ⇒ 0 落在滑杆正中（V1 的 1.00x 在 14.3% 处，很难回零）
  assert.equal(VOLUME_TRIM_DB_MIN + VOLUME_TRIM_DB_MAX, 0);
  // 步进 0.5 能从 0 走到两个端点（DOM range 的 step 从 min 起算：-12 + 0.5k 覆盖 0）
  const steps = (VOLUME_TRIM_DB_MAX - VOLUME_TRIM_DB_MIN) / VOLUME_TRIM_DB_STEP;
  assert.equal(steps % 1, 0, '区间必须被步进整除');
  assert.equal((0 - VOLUME_TRIM_DB_MIN) % VOLUME_TRIM_DB_STEP, 0, '0 必须正好落在某个档位上');
});

// ------------------------------------------------------------------ 归一 → 换算 → 相乘 的往返

test('完整管线：越界与非有限的补偿值都不会把元素电平顶到意外位置', () => {
  near(composeVolume(0.2, dbToLinearGain(normalizeVolumeTrimDb(99))), 0.7962143411, '99 → 12 dB → 0.796');
  near(composeVolume(0.2, dbToLinearGain(normalizeVolumeTrimDb(-99))), 0.0502377286, '-99 → -12 dB → 0.0502');
  assert.equal(
    composeVolume(0.2, dbToLinearGain(normalizeVolumeTrimDb(Number.NaN))),
    0.2,
    'NaN → 0 dB → 恒等（×1 精确）'
  );
  assert.equal(isTrimTruncated(0.2, normalizeVolumeTrimDb(99)), false, '钳到 12 dB 后仍不该报截断');
});
