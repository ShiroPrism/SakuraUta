import { ref } from 'vue';

export type GrammarPanelView = 'overview' | 'detail';

export interface GrammarPanelViewSnapshot {
  view: GrammarPanelView;
  blockId: string | null;
}

/**
 * 段落解析面板的浏览位置（跨卸载保留）。
 *
 * 右栏页签切换与播放面板关闭都会卸载 `GrammarSidecarPanel`（父级 `v-if`），而「一级列表 /
 * 详情」是面板内的局部状态。用户从详情页离开再回来时应回到原详情；切换歌曲时保持
 * 「一级列表 / 详情」视图形态（详情态清除旧 `blockId`，由目标曲目落到第 1 段）。
 *
 * 刻意不写 localStorage：这是同一次会话内的浏览连续性，应用重启后从一级列表开始。
 */
const persistedView = ref<GrammarPanelView>('overview');
const persistedBlockId = ref<string | null>(null);
let persistedIdentity: string | null = null;

/** 读取可恢复的浏览位置；同曲恢复原块，换曲保留视图态并置空 `blockId` 以便目标曲目从第 1 段开始。 */
export function readGrammarPanelView(identity: string | null): GrammarPanelViewSnapshot {
  if (!identity) {
    return { view: 'overview', blockId: null };
  }
  if (identity !== persistedIdentity) {
    return { view: persistedView.value, blockId: null };
  }
  return { view: persistedView.value, blockId: persistedBlockId.value };
}

/** 写入浏览位置（面板内 view / selectedBlockId 变化时调用）。 */
export function writeGrammarPanelView(identity: string | null, view: GrammarPanelView, blockId: string | null): void {
  persistedIdentity = identity;
  persistedView.value = view;
  persistedBlockId.value = blockId;
}
