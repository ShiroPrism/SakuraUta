/**
 * 音量补偿（Volume Trim）的纯计算：dB 校准系数 → 线性倍数 → 媒体元素电平。
 *
 * 两个平面刻意分开（ADR-0031 修订注记 / ADR-0040）：底栏音量是**会话级主控**（全应用一份、
 * 不持久化，归 `useAudioPlayer`），补偿是**设备级校准**（每源、持久化、单位 dB）。
 * 本文件是那三份计算的**唯一**实现 —— 不要在消费者（`useVideoPlayer` / `useTtsPlayer` /
 * `useShadowReading`）里各乘一次，那正是 ADR-0031 那次 bug 的成因（同一条链路多出第二个写入点）。
 *
 * ⚠️ 单位显形：凡名字里带 `Db` 的都是 **dB**，带 `gain` 的都是**线性倍数**。两者相差一个
 * `10^(x/20)`，混用是静默错误（`1` 在线性下是恒等、在 dB 下是 +1 dB），所以名字不许含糊。
 */

export const VOLUME_TRIM_DB_MIN = -12;
export const VOLUME_TRIM_DB_MAX = 12;
/** 恒等值（0 dB）。校准的默认必须是"不改变任何行为"，预置放大等于把猜测写进产品。 */
export const VOLUME_TRIM_DB_DEFAULT = 0;
export const VOLUME_TRIM_DB_STEP = 0.5;

/** 截断判定的比较容差：吸收 `10^(0/20)` 之类浮点尾差，避免恒等状态被误报成截断。 */
const TRUNCATION_EPSILON = 1e-9;

const clampUnit = (value: number) => Math.min(1, Math.max(0, value));

/**
 * dB（**amplitude**，`20·log10`）→ 线性倍数。锚点：`-12 → 0.2512`、`-6 → 0.5012`、
 * `0 → 1`、`+6 → 1.9953`、`+12 → 3.9811`。
 *
 * 不用 power dB（`10^(db/10)`）：`HTMLMediaElement.volume` 是**幅度**属性，调音台 /
 * `GainNode.gain` / ffmpeg `volume` 滤镜与「6 dB ≈ 响度翻倍」的听感经验也都按 amplitude dB。
 *
 * 非有限回落 `1`（恒等）—— 补偿来自持久化存储，可能被损坏，恒等是校准的安全默认。
 */
export function dbToLinearGain(db: number): number {
  if (!Number.isFinite(db)) {
    return 1;
  }
  return 10 ** (db / 20);
}

/**
 * 补偿值的归一化：越界钳 `±12`、非有限回落恒等 `0`；启动恢复与写入侧共用
 * （形状对齐 `clampSearchHistoryLimit`）。
 */
export function normalizeVolumeTrimDb(value: number): number {
  if (!Number.isFinite(value)) {
    return VOLUME_TRIM_DB_DEFAULT;
  }
  return Math.min(VOLUME_TRIM_DB_MAX, Math.max(VOLUME_TRIM_DB_MIN, value));
}

/**
 * 输出设置主控 × 线性倍数 → 元素电平。**签名与语义都不吃 dB**（那是 `dbToLinearGain` 的事），
 * 所以调用侧必须显式写 `composeVolume(master, dbToLinearGain(db))` —— 少一次转换就会在类型上
 * 看不出来，靠这个命名差异在 review 时拦住。
 *
 * 不变量：返回值恒在 `[0,1]`；`gain === 1` 时返回钳位后的 master（恒等）。
 * 非有限分别回落：master → `0`（来自 range input，一旦非有限只有静音安全）、
 * gain → `1`（恒等）。守卫不是多余的 —— `Math.min(1, Math.max(0, NaN))` 得到 `NaN`，
 * 而 `volume` setter 越界会抛 `IndexSizeError`。
 *
 * 刻意**不重复钳 gain 的值域**（只兜非有限）：`[0.25, 3.98]` 由 `normalizeVolumeTrimDb` 在
 * 写入侧与恢复侧两处保证，在这里再钳一次会把"某处忘了归一"藏起来。
 * 乘积超过 1 时**静默**钳到 1；是否被截断由 `isTrimTruncated` 判定，上限提示依赖它而不是本函数。
 *
 * 刻意**不取整**：`0.2 × 1.99526 = 0.399052...` 原样交给元素（元素不在意、人耳听不出 3e-17），
 * 取整反而有损。代价在测试侧用容差断言吸收。
 */
export function composeVolume(master: number, gain: number): number {
  const level = Number.isFinite(master) ? clampUnit(master) : 0;
  const scale = Number.isFinite(gain) ? gain : 1;
  return clampUnit(level * scale);
}

/**
 * 补偿的一部分是否**确实被上限截掉了** —— 「已到上限」提示的判据。
 *
 * ⚠️ 判据是**截断前的乘积 > 1**，不是 `composeVolume(...) >= 1`。后者会说谎：
 * 主控 `1.0` + 补偿 `0 dB` 时元素也是 `1.0`，但那不是截断，是用户本来就推满了。
 */
export function isTrimTruncated(master: number, trimDb: number): boolean {
  if (!Number.isFinite(master)) {
    return false;
  }
  return clampUnit(master) * dbToLinearGain(trimDb) > 1 + TRUNCATION_EPSILON;
}
