import { ref } from 'vue';
import { VOLUME_TRIM_DB_DEFAULT, normalizeVolumeTrimDb } from '../utils/volumeTrim.js';

/**
 * 音量补偿（Volume Trim）：歌曲 / 视频 / 朗读三路的持久化校准系数（单位 **dB**）。
 *
 * 只持有状态，不碰 localStorage —— 读写与旧格式归一见 `useUiPreferences`
 * （⚠️ 新增一个偏好要同步改 5 处，漏 `watch` = 值改了但从不落盘，漏 `restore` = 刷新后悄悄回默认）。
 * 与「输出设置」是两个平面：底栏音量是会话级主控（归 `useAudioPlayer`、刻意不持久化），补偿是设备级
 * 校准。本文件**不注册任何 watcher**，也不做相乘 —— 相乘的唯一实现在 `utils/volumeTrim.ts`（ADR-0040）。
 *
 * ⚠️ 两路影子（搜索/歌词单句试听、五十音单句）**没有独立旋钮**：它们播的是同一首歌的片段，
 * 所以由组合根共享 `useAudioPlayer` 导出的**同一个** `songVolume` computed（ADR-0040 决策 4）。
 * 所有名字都带 `Db` 后缀：存着的 `1` 在倍数下是恒等、在 dB 下是 +1 dB，**同名不同单位是静默错误**。
 */
export function useVolumeTrim() {
  const songVolumeTrimDb = ref(VOLUME_TRIM_DB_DEFAULT);
  const videoVolumeTrimDb = ref(VOLUME_TRIM_DB_DEFAULT);
  const ttsVolumeTrimDb = ref(VOLUME_TRIM_DB_DEFAULT);

  const setSongVolumeTrimDb = (value: number) => {
    songVolumeTrimDb.value = normalizeVolumeTrimDb(value);
  };

  const setVideoVolumeTrimDb = (value: number) => {
    videoVolumeTrimDb.value = normalizeVolumeTrimDb(value);
  };

  const setTtsVolumeTrimDb = (value: number) => {
    ttsVolumeTrimDb.value = normalizeVolumeTrimDb(value);
  };

  return {
    songVolumeTrimDb,
    videoVolumeTrimDb,
    ttsVolumeTrimDb,
    setSongVolumeTrimDb,
    setVideoVolumeTrimDb,
    setTtsVolumeTrimDb
  };
}
