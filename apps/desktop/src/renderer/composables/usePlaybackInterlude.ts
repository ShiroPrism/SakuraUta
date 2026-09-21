import { computed, ref } from 'vue';

/**
 * 一路媒体的「插曲式暂停」接口。
 *
 * 四路媒体（主 `<audio>` / 影子一 / 影子二 / 视频播放器）各自形状不同，这里只抽**插曲**
 * 需要的那三个动作，让 `usePlaybackInterlude` 不必认识任何一路的具体 API。
 * 组合根负责把每路的方法按这个形状接进来（ADR-0021/0022 的装配职责）。
 */
export interface InterludeLane {
  /** 稳定标识，用于调试与回归断言（`audio` / `shadow` / `gojuuon` / `video`）。 */
  id: string;
  /**
   * 此刻**真的在响**吗。
   * ⚠️ 不能只看"有没有播放目标"：影子暂停后 `isShadowPlaying` 仍为 `true`，
   * 必须把 paused 那一维一并判掉，否则"暂停两次"会让记录指向一个已经不在响的路。
   */
  isSounding: () => boolean;
  /** 暂停：**保留**播放进度、播放目标身份与句尾边界（可恢复）。 */
  pause: () => void;
  /** 恢复：只在"回到原处"的意义上起播，**不**打断别路。 */
  resume: () => void;
}

interface UsePlaybackInterludeOptions {
  /** 参与插曲的四路媒体（顺序 = 识别顺序；互斥保证至多一路在响）。 */
  lanes: InterludeLane[];
}

/**
 * 「释义暂停」—— 因为某个界面（目前是词典释义弹窗）临时打断播放、之后回到原处。
 *
 * 与 ADR-0026 的**互斥打断**是两件事，别合并：
 *
 * | | 互斥打断 | 释义暂停（本模块） |
 * | --- | --- | --- |
 * | 目的 | 同一时刻只允许一路在响 | 用户暂时离开去看别的 |
 * | 语义 | **终止**（清进度、清身份、不可恢复） | **暂停**（保留一切，可恢复） |
 * | 恢复 | 不存在 | 关闭界面后自动恢复**被本次暂停的那一路** |
 *
 * 四条行为约束（都在下面三个动作里，改编前先读 ADR-0034）：
 *
 * 1. **范围 = 正在响的那一路**，不是白名单。影子可以在播放面板打开时继续响
 *    （`openNowPlaying` 只置标志、不停影子），所以"只处理 audio + video"会漏。
 * 2. **只恢复自己暂停的那一路**。打开时本来就没在播（用户手动暂停中）→ 关闭后保持暂停。
 * 3. **恢复不打断别路**：若收尾时已有另一路在响，说明播放上下文已经变了（用户在插曲期间
 *    点了别的），此时**放弃恢复**而不是把新播放打断。
 * 4. **只有"用户主动关闭"才恢复**。切歌、关面板这类**上下文把界面收走**的路径走
 *    `abandonInterlude()`：不恢复，并清掉记录，免得残留记录在下一次关闭上误触发。
 */
export function usePlaybackInterlude(options: UsePlaybackInterludeOptions) {
  /** 被**本次**插曲暂停的那一路的 id；`null` = 本次没暂停任何东西。 */
  const suspendedLaneId = ref<string | null>(null);

  /** 只读投影：回归探针靠它断言"到底暂停了哪一路"。 */
  const interludeLaneId = computed(() => suspendedLaneId.value);

  const laneById = (id: string | null): InterludeLane | null =>
    id === null ? null : (options.lanes.find((lane) => lane.id === id) ?? null);

  /** 插曲开始（打开释义弹窗）：暂停此刻正在响的那一路。 */
  const beginInterlude = (): void => {
    // 插曲**进行中**再次 begin = 无操作。
    //
    // 插曲由「界面是否开着」定义，不由调用次数定义。现实来源是"点开词卡 A 又点了词卡 B"：
    // 那一刻播放早已被我们暂停，再扫一遍只会"扫不到在响的路"，从而把记录清成 null ——
    // 用户最终关窗时便什么都不恢复。而"记录过期"这种情形由 `abandonInterlude` 承担
    // （切歌 / 面板关闭两条路径都会调它），不需要 begin 顺手清；真漏了也只是恢复一次
    // 无处可恢复的对象（各路的 `resume` 会静默放弃），代价远小于"永不恢复"。
    if (suspendedLaneId.value !== null) {
      return;
    }

    const lane = options.lanes.find((candidate) => candidate.isSounding());
    if (!lane) {
      return;
    }

    lane.pause();
    suspendedLaneId.value = lane.id;
  };

  /** 插曲结束（用户主动关闭释义弹窗）：只恢复被本次暂停的那一路。 */
  const endInterlude = (): void => {
    const lane = laneById(suspendedLaneId.value);
    suspendedLaneId.value = null;
    if (!lane) {
      return;
    }

    // 「回到原处」的前提是原处还空着。已有别路在响 = 播放上下文已变 → 放弃恢复。
    const anotherLaneIsSounding = options.lanes.some((candidate) => candidate.id !== lane.id && candidate.isSounding());
    if (anotherLaneIsSounding) {
      return;
    }

    lane.resume();
  };

  /** 插曲被打断（切歌 / 面板关闭把弹窗收走）：不恢复，并清掉记录。 */
  const abandonInterlude = (): void => {
    suspendedLaneId.value = null;
  };

  return {
    interludeLaneId,
    beginInterlude,
    endInterlude,
    abandonInterlude
  };
}
