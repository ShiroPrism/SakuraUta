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
 * 详情」是面板内的局部状态。用户从详情页离开再回来时应回到原详情；归属用「分析身份」
 * （songId + projectionHash）判定 —— 换歌 / 换分析文件即失效，回到一级列表。
 *
 * 刻意不写 localStorage：这是同一次会话内的浏览连续性，应用重启后从一级列表开始。
 */
const persistedView = ref<GrammarPanelView>('overview');
const persistedBlockId = ref<string | null>(null);
let persistedIdentity: string | null = null;

/** 读取可恢复的浏览位置；无身份或身份不一致时返回一级列表。 */
export function readGrammarPanelView(identity: string | null): GrammarPanelViewSnapshot {
  if (!identity || identity !== persistedIdentity) {
    return { view: 'overview', blockId: null };
  }
  return { view: persistedView.value, blockId: persistedBlockId.value };
}

/** 写入浏览位置（面板内 view / selectedBlockId 变化时调用）。 */
export function writeGrammarPanelView(identity: string | null, view: GrammarPanelView, blockId: string | null): void {
  persistedIdentity = identity;
  persistedView.value = view;
  persistedBlockId.value = blockId;
}
