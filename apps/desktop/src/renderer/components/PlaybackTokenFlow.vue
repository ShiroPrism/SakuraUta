<template>
  <div class="w-full min-w-0">
    <div ref="flowRef" class="flex max-w-full flex-wrap items-end" :class="line.hasTokens ? 'gap-x-1.5 gap-y-2' : ''">
      <span
        v-if="!line.hasTokens && fallbackHtml"
        class="max-w-full min-w-0 whitespace-pre-wrap text-[var(--ok-text-primary)] [overflow-wrap:anywhere]"
        :class="textSegmentClass"
        v-html="fallbackHtml"
      ></span>
      <template v-else>
        <template v-for="(segment, segIndex) in line.segments" :key="segmentKey(segment, segIndex)">
          <button
            v-if="segment.kind === 'token'"
            type="button"
            class="inline-flex min-w-0 max-w-full shrink-0 cursor-pointer flex-col items-center rounded-md text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
            :title="tokenTitle(segment.token)"
            :aria-pressed="size === 'line' ? activeTokenKey === segment.tokenKey : undefined"
            @mouseenter="hoveredTokenKey = segment.tokenKey"
            @mouseleave="clearHoveredToken(segment.tokenKey)"
            @focus="hoveredTokenKey = segment.tokenKey"
            @blur="clearHoveredToken(segment.tokenKey)"
            @click="(event) => emit('select-token', segment.token, segment.tokenKey, event)"
          >
            <span
              class="flex w-full min-w-0 max-w-full flex-col items-center rounded-t-[6px] px-1.5 pt-0.5 pb-1 transition-colors duration-[var(--ok-motion-quick)]"
              :class="isTokenHighlighted(segment.tokenKey) ? posCategoryActiveSurfaceClass(segment.token.pos) : ''"
            >
              <span
                v-if="line.hasKanjiReading"
                class="playback-token-disclosure"
                data-playback-token-furigana
                :class="{ 'is-collapsed': !renderedShowFurigana }"
                :aria-hidden="renderedShowFurigana ? undefined : 'true'"
              >
                <span
                  class="block min-h-[16px] max-w-full min-w-0 text-center text-[12px] leading-[16px] text-[var(--ok-token-reading)] [overflow-wrap:anywhere]"
                  :class="size === 'line' ? 'min-h-[18px] text-[13px] leading-[18px]' : ''"
                >
                  {{ shouldShowTokenFurigana(segment.token, true) ? segment.token.reading : '' }}
                </span>
              </span>

              <span
                class="block max-w-full min-w-0 text-center text-[var(--ok-text-primary)] [overflow-wrap:anywhere]"
                data-playback-token-surface
                :class="
                  size === 'line' ? 'text-[24px] leading-[34px] font-medium' : 'text-[22px] leading-[30px] font-medium'
                "
              >
                {{ segment.token.surface }}
              </span>

              <span
                v-if="line.hasTokenRomaji"
                class="playback-token-romaji"
                data-playback-token-romaji
                :class="{ 'is-collapsed': !renderedShowRomaji }"
                :aria-hidden="renderedShowRomaji ? undefined : 'true'"
              >
                <span
                  class="block min-h-[16px] max-w-full min-w-0 text-center text-[12px] leading-[16px] tracking-wide text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
                  :class="size === 'line' ? 'min-h-[18px] text-[13px] leading-[18px]' : ''"
                >
                  {{ segment.token.romaji || '' }}
                </span>
              </span>
            </span>

            <span class="flex h-[3px] w-full items-center" aria-hidden="true">
              <span
                class="w-full rounded-full transition-[height,opacity] duration-[var(--ok-motion-quick)]"
                :class="[
                  posCategoryBarClass(segment.token.pos),
                  isTokenHighlighted(segment.tokenKey) ? 'h-[3px] opacity-100' : 'h-[2px] opacity-75'
                ]"
              ></span>
            </span>

            <span
              v-if="tokenPosLabel(segment.token)"
              class="mt-1 inline-block max-w-full min-w-0 rounded-full px-2.5 py-0.5 text-center text-[11px] leading-[16px] font-medium [overflow-wrap:anywhere] transition-colors duration-[var(--ok-motion-quick)]"
              data-playback-token-pos
              :class="
                isTokenHighlighted(segment.tokenKey)
                  ? posCategorySolidChipClass(segment.token.pos)
                  : posCategoryChipClass(segment.token.pos)
              "
            >
              {{ tokenPosLabel(segment.token) }}
            </span>
          </button>

          <span
            v-else-if="segment.kind === 'spacer'"
            aria-hidden="true"
            data-paragraph-token-spacer
            class="inline-block h-1 w-2.5 shrink-0"
          ></span>

          <span
            v-else
            class="max-w-full min-w-0 whitespace-pre-wrap text-[var(--ok-text-primary)] [overflow-wrap:anywhere]"
            :class="textSegmentClass"
          >
            {{ segment.text }}
          </span>
        </template>
      </template>
    </div>

    <div
      v-if="fallbackRomaji && !line.hasTokenRomaji"
      class="playback-line-romaji mt-1"
      :class="{ 'is-collapsed': !showRomaji }"
      :aria-hidden="showRomaji ? undefined : 'true'"
    >
      <p
        class="min-h-[16px] text-[12px] leading-[16px] tracking-wide text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
        :class="size === 'line' ? 'min-h-[18px] text-[13px] leading-[18px]' : ''"
      >
        {{ fallbackRomaji }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import gsap from 'gsap';
import type { TokenDetail } from '@shared/types/tokenization.js';
import {
  formatPosLabel,
  posCategoryActiveSurfaceClass,
  posCategoryBarClass,
  posCategoryChipClass,
  posCategorySolidChipClass,
  posHead,
  tokenTitle
} from '../utils/tokenDisplay.js';
import {
  shouldShowTokenFurigana,
  type ParagraphTokenLine,
  type ParagraphTokenSegment
} from '../utils/paragraphTokenization.js';

interface Props {
  line: Pick<ParagraphTokenLine, 'segments' | 'hasTokens' | 'hasKanjiReading' | 'hasTokenRomaji'>;
  furiganaEnabled: boolean;
  showRomaji: boolean;
  activeTokenKey: string | null;
  /** Server-generated ruby HTML fallback when a line has no displayable tokens. */
  fallbackHtml?: string;
  /** Sentence-level romaji fallback when no token carries word-level romaji. */
  fallbackRomaji?: string;
  size?: 'line' | 'paragraph';
}

const props = withDefaults(defineProps<Props>(), {
  size: 'paragraph'
});

const emit = defineEmits<{
  'select-token': [token: TokenDetail, tokenKey: string, event: MouseEvent];
}>();

const flowRef = ref<HTMLElement | null>(null);
const hoveredTokenKey = ref<string | null>(null);
// 控制 `.is-collapsed` 的本地渲染态：关闭时先等 GSAP 完成淡出与空间收缩，再切为折叠态以免瞬间被 `0fr` 压没。
const renderedShowFurigana = ref(props.furiganaEnabled);
const renderedShowRomaji = ref(props.showRomaji);

const tokenPosLabel = (token: TokenDetail): string =>
  token.lang ? formatPosLabel(token.pos, token.lang) : posHead(token.pos);

const textSegmentClass = computed(() => {
  if (!props.line.hasTokens) {
    return props.size === 'line'
      ? 'text-[24px] leading-[34px] [overflow-wrap:anywhere]'
      : 'text-[18px] leading-[28px] [overflow-wrap:anywhere]';
  }

  const hasRomaji = renderedShowRomaji.value && props.line.hasTokenRomaji;
  if (props.size === 'line') {
    return hasRomaji ? 'mb-[51px] px-0.5 text-[24px] leading-[34px]' : 'mb-[35px] px-0.5 text-[24px] leading-[34px]';
  }
  return hasRomaji ? 'mb-[47px] px-0.5 text-[22px] leading-[30px]' : 'mb-[31px] px-0.5 text-[22px] leading-[30px]';
});

function segmentKey(segment: ParagraphTokenSegment, index: number): string {
  return segment.kind === 'token' ? segment.tokenKey : `${segment.kind}-${index}`;
}

function isTokenHighlighted(tokenKey: string): boolean {
  return props.activeTokenKey === tokenKey || hoveredTokenKey.value === tokenKey;
}

function clearHoveredToken(tokenKey: string): void {
  if (hoveredTokenKey.value === tokenKey) {
    hoveredTokenKey.value = null;
  }
}

interface DisclosureMotionSnapshot {
  element: HTMLElement;
  surface: HTMLElement | null;
  position: HTMLElement | null;
  height: number;
  width: number;
  opacity: number;
  elementY: number;
  surfaceY: number;
  positionY: number;
}

interface DisclosureMotionOptions {
  selector: string;
  revealOffsetY: number;
  surfaceShiftSign: number;
  positionShiftSign: number;
  getRendered: () => boolean;
  setRendered: (visible: boolean) => void;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function readMotionBaseSeconds(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--ok-motion-base').trim();
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) {
    return 0.2;
  }
  return raw.endsWith('ms') ? value / 1000 : value;
}

function measureDisclosureTarget(element: HTMLElement): { height: number; width: number } {
  const rect = element.getBoundingClientRect();
  const inner = element.firstElementChild instanceof HTMLElement ? element.firstElementChild : null;
  const innerWidth = inner ? inner.scrollWidth : 0;
  return {
    height: Math.ceil(rect.height),
    width: Math.ceil(Math.max(rect.width, innerWidth))
  };
}

function createTokenDisclosureMotion(options: DisclosureMotionOptions) {
  let timeline: gsap.core.Timeline | null = null;
  let motionToken = 0;

  const captureSnapshots = (): DisclosureMotionSnapshot[] => {
    const flow = flowRef.value;
    if (!flow) {
      return [];
    }
    return [...flow.querySelectorAll<HTMLElement>(options.selector)].map((element) => {
      const rect = element.getBoundingClientRect();
      const button = element.closest('button');
      const surface =
        options.surfaceShiftSign !== 0
          ? (button?.querySelector<HTMLElement>('[data-playback-token-surface]') ?? null)
          : null;
      const position =
        options.positionShiftSign !== 0
          ? (button?.querySelector<HTMLElement>('[data-playback-token-pos]') ?? null)
          : null;
      const elementY = Number(gsap.getProperty(element, 'y')) || 0;
      const surfaceY = surface ? Number(gsap.getProperty(surface, 'y')) || 0 : 0;
      const positionY = position ? Number(gsap.getProperty(position, 'y')) || 0 : 0;
      return {
        element,
        surface,
        position,
        height: Math.ceil(rect.height),
        width: Math.ceil(rect.width),
        opacity: Number.parseFloat(getComputedStyle(element).opacity) || 0,
        elementY,
        surfaceY,
        positionY
      };
    });
  };

  const clearSnapshots = (snapshots: readonly DisclosureMotionSnapshot[]): void => {
    for (const snapshot of snapshots) {
      const targets = [snapshot.element, snapshot.surface, snapshot.position].filter(Boolean);
      gsap.killTweensOf(targets);
      gsap.set(snapshot.element, { clearProps: 'height,width,opacity,transform,will-change' });
      if (snapshot.surface) {
        gsap.set(snapshot.surface, { clearProps: 'transform,will-change' });
      }
      if (snapshot.position) {
        gsap.set(snapshot.position, { clearProps: 'transform,will-change' });
      }
    }
  };

  const animateVisibility = async (visible: boolean): Promise<void> => {
    const token = ++motionToken;
    timeline?.kill();
    timeline = null;

    const snapshots = captureSnapshots();
    if (snapshots.length === 0) {
      options.setRendered(visible);
      return;
    }

    if (prefersReducedMotion()) {
      options.setRendered(visible);
      await nextTick();
      if (token !== motionToken) {
        return;
      }
      clearSnapshots(snapshots);
      return;
    }

    if (visible) {
      // 打开时先摘掉 `.is-collapsed`，让 Grid 恢复 `1fr` 再统一测量自然尺寸。
      options.setRendered(true);
      await nextTick();
      if (token !== motionToken) {
        return;
      }
    }

    // Batch Read：打开时先统一清除内联宽高再一次性测量所有目标尺寸，避免循环内读写交错及小数像素裁切。
    let targets: Array<{ height: number; width: number }>;
    if (visible) {
      gsap.set(
        snapshots.map((snapshot) => snapshot.element),
        { clearProps: 'height,width,opacity,transform' }
      );
      targets = snapshots.map((snapshot) => measureDisclosureTarget(snapshot.element));
    } else {
      targets = snapshots.map(() => ({ height: 0, width: 0 }));
    }

    const baseDuration = readMotionBaseSeconds();
    const motionDuration = Math.max(0.08, Math.min(0.14, baseDuration * 0.6));
    const spaceDuration = Math.max(0.14, Math.min(0.22, baseDuration * 0.9));
    const fadeDuration = Math.max(0.09, Math.min(0.16, baseDuration * 0.7));
    const outDuration = Math.max(0.14, Math.min(0.18, fadeDuration));
    const spaceOffset = motionDuration * 0.55;
    const spaceEndOffset = spaceOffset + spaceDuration;
    const fadeOffset = spaceEndOffset + 0.01;
    const verticalShift = props.size === 'line' ? 4 : 3;

    const nextTimeline = gsap.timeline({
      onComplete: () => {
        if (token !== motionToken) {
          return;
        }
        timeline = null;
        if (!visible) {
          // 先切换为 `.is-collapsed`，等下一拍 DOM 落定后再清理内联样式，避免闪回 1 帧。
          options.setRendered(false);
          void nextTick(() => {
            if (token === motionToken) {
              clearSnapshots(snapshots);
            }
          });
          return;
        }
        clearSnapshots(snapshots);
      }
    });
    timeline = nextTimeline;

    for (let index = 0; index < snapshots.length; index += 1) {
      const snapshot = snapshots[index];
      const target = targets[index];
      const startElementY = visible
        ? snapshot.opacity > 0
          ? snapshot.elementY
          : options.revealOffsetY
        : snapshot.elementY;
      gsap.set(snapshot.element, {
        height: snapshot.height,
        width: snapshot.width,
        opacity: snapshot.opacity,
        y: startElementY,
        willChange: 'height, width, opacity, transform'
      });
      if (snapshot.surface) {
        gsap.set(snapshot.surface, { y: snapshot.surfaceY, willChange: 'transform' });
      }
      if (snapshot.position) {
        gsap.set(snapshot.position, { y: snapshot.positionY, willChange: 'transform' });
      }

      if (visible) {
        if (snapshot.surface) {
          nextTimeline.to(
            snapshot.surface,
            { y: verticalShift * options.surfaceShiftSign, duration: motionDuration, ease: 'power2.out' },
            0
          );
        }
        if (snapshot.position) {
          nextTimeline.to(
            snapshot.position,
            { y: verticalShift * options.positionShiftSign, duration: motionDuration, ease: 'power2.out' },
            0
          );
        }
        nextTimeline.to(
          snapshot.element,
          { height: target.height, width: target.width, duration: spaceDuration, ease: 'power2.out' },
          spaceOffset
        );
        // 空间展开结束即释放宽高锁，让随后的淡入在自然 max-content 宽度下完成，避免末尾字符被裁。
        nextTimeline.set(snapshot.element, { clearProps: 'height,width' }, spaceEndOffset);
        if (snapshot.surface) {
          nextTimeline.to(snapshot.surface, { y: 0, duration: spaceDuration, ease: 'power2.out' }, spaceOffset);
        }
        if (snapshot.position) {
          nextTimeline.to(snapshot.position, { y: 0, duration: spaceDuration, ease: 'power2.out' }, spaceOffset);
        }
        nextTimeline.to(snapshot.element, { opacity: 1, y: 0, duration: fadeDuration, ease: 'power2.out' }, fadeOffset);
      } else {
        const hideMotionOffset = outDuration;
        const hideSpaceOffset = hideMotionOffset + motionDuration * 0.55;
        nextTimeline.to(
          snapshot.element,
          { opacity: 0, y: options.revealOffsetY, duration: outDuration, ease: 'power2.in' },
          0
        );
        if (snapshot.surface) {
          nextTimeline.to(
            snapshot.surface,
            { y: verticalShift * options.surfaceShiftSign, duration: motionDuration, ease: 'power2.out' },
            hideMotionOffset
          );
        }
        if (snapshot.position) {
          nextTimeline.to(
            snapshot.position,
            { y: verticalShift * options.positionShiftSign, duration: motionDuration, ease: 'power2.out' },
            hideMotionOffset
          );
        }
        nextTimeline.to(
          snapshot.element,
          { height: 0, width: 0, duration: spaceDuration, ease: 'power2.inOut' },
          hideSpaceOffset
        );
        if (snapshot.surface) {
          nextTimeline.to(snapshot.surface, { y: 0, duration: spaceDuration, ease: 'power2.inOut' }, hideSpaceOffset);
        }
        if (snapshot.position) {
          nextTimeline.to(snapshot.position, { y: 0, duration: spaceDuration, ease: 'power2.inOut' }, hideSpaceOffset);
        }
      }
    }
  };

  const reset = (nextVisible: boolean): void => {
    motionToken += 1;
    timeline?.kill();
    timeline = null;
    options.setRendered(nextVisible);
    clearSnapshots(captureSnapshots());
  };

  return { animateVisibility, reset, getRendered: options.getRendered };
}

const furiganaMotion = createTokenDisclosureMotion({
  selector: '[data-playback-token-furigana]',
  revealOffsetY: 3,
  surfaceShiftSign: 0,
  positionShiftSign: 0,
  getRendered: () => renderedShowFurigana.value,
  setRendered: (visible) => {
    renderedShowFurigana.value = visible;
  }
});

const romajiMotion = createTokenDisclosureMotion({
  selector: '[data-playback-token-romaji]',
  revealOffsetY: -3,
  surfaceShiftSign: -1,
  positionShiftSign: 1,
  getRendered: () => renderedShowRomaji.value,
  setRendered: (visible) => {
    renderedShowRomaji.value = visible;
  }
});

const animateFuriganaVisibility = (visible: boolean) => furiganaMotion.animateVisibility(visible);
const resetFuriganaMotion = () => furiganaMotion.reset(props.furiganaEnabled);
const animateRomajiVisibility = (visible: boolean) => romajiMotion.animateVisibility(visible);
const resetRomajiMotion = () => romajiMotion.reset(props.showRomaji);

watch(
  () => props.furiganaEnabled,
  (visible) => {
    void animateFuriganaVisibility(visible);
  }
);

watch(
  () => props.showRomaji,
  (visible) => {
    void animateRomajiVisibility(visible);
  }
);

watch(
  () => props.line.segments,
  () => {
    resetFuriganaMotion();
    resetRomajiMotion();
  }
);

onBeforeUnmount(() => {
  resetFuriganaMotion();
  resetRomajiMotion();
});
</script>

<style scoped>
.playback-token-disclosure {
  display: grid;
  grid-template-rows: 1fr;
  width: max-content;
  max-width: 100%;
  opacity: 1;
  overflow: hidden;
}

.playback-token-disclosure.is-collapsed {
  grid-template-rows: 0fr;
  width: 0;
  opacity: 0;
}

.playback-token-disclosure > span {
  min-height: 0;
  overflow: hidden;
}

.playback-token-romaji {
  display: grid;
  grid-template-rows: 1fr;
  width: max-content;
  max-width: 100%;
  opacity: 1;
  overflow: hidden;
}

.playback-token-romaji.is-collapsed {
  grid-template-rows: 0fr;
  width: 0;
  opacity: 0;
}

.playback-token-romaji > span {
  min-height: 0;
  overflow: hidden;
}

.playback-line-romaji {
  display: grid;
  grid-template-rows: 1fr;
  overflow: hidden;
  opacity: 1;
  transition:
    grid-template-rows var(--ok-motion-base) var(--ok-ease),
    opacity var(--ok-motion-base) var(--ok-ease);
}

.playback-line-romaji.is-collapsed {
  grid-template-rows: 0fr;
  opacity: 0;
}

.playback-line-romaji > p {
  min-height: 0;
  overflow: hidden;
}

@media (prefers-reduced-motion: reduce) {
  .playback-line-romaji {
    transition: none;
  }
}
</style>
