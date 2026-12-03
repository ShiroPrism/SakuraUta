export interface BrandSlogan {
  readonly character: string;
  readonly slogan: string;
  readonly color: string;
}

/**
 * Walküre 启动品牌副标题与窗口 Slogan 彩蛋。
 * 每次启动桌面应用随机选取一条，保留日语原文与角色官方主题色。
 */
export const WALKURE_SLOGANS: readonly BrandSlogan[] = [
  {
    character: '美雲・ギンヌメール',
    slogan: '歌は神秘。',
    color: '#9B51E0'
  },
  {
    character: 'フレイア・ヴィオン',
    slogan: '歌は元気！',
    color: '#FF3366'
  },
  {
    character: 'カナメ・バッカニア',
    slogan: '歌は命。',
    color: '#F5A623'
  },
  {
    character: 'マキナ・中島',
    slogan: '歌は希望。',
    color: '#FF6584'
  },
  {
    character: 'レイナ・プラウラー',
    slogan: '歌は愛。',
    color: '#2ED573'
  }
] as const;

export function pickRandomBrandSlogan(random: () => number = Math.random): BrandSlogan {
  const index = Math.min(WALKURE_SLOGANS.length - 1, Math.max(0, Math.floor(random() * WALKURE_SLOGANS.length)));
  return WALKURE_SLOGANS[index]!;
}

/** 从剩余语录中随机挑选与当前不同的一条。 */
export function pickNextBrandSlogan(current: BrandSlogan, random: () => number = Math.random): BrandSlogan {
  const candidates = WALKURE_SLOGANS.filter((entry) => entry.slogan !== current.slogan);
  if (candidates.length === 0) {
    return current;
  }
  const index = Math.min(candidates.length - 1, Math.max(0, Math.floor(random() * candidates.length)));
  return candidates[index]!;
}

/** 初始展示的启动随机语录。 */
export const STARTUP_BRAND_SLOGAN: BrandSlogan = pickRandomBrandSlogan();
