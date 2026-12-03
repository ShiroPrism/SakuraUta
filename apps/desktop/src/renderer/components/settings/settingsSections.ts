import { AudioLines, BookOpenText, Layers, LibraryBig, Settings2 } from '@lucide/vue';
import type { LucideIcon } from '@lucide/vue';

export type SettingsSectionId = 'library' | 'dictionary' | 'voice' | 'anki' | 'general';

export type SettingsSectionLabelKey =
  | 'settings.sections.library'
  | 'settings.sections.dictionary'
  | 'settings.sections.voice'
  | 'settings.sections.anki'
  | 'settings.sections.general';

export interface SettingsSectionDefinition {
  readonly id: SettingsSectionId;
  readonly labelKey: SettingsSectionLabelKey;
  readonly icon: LucideIcon;
}

/**
 * 设置页分区的唯一清单：顺序、名称键与图标只在这里维护。
 * 分区是非路由界面，不进入 router.ts 或侧栏导航。
 */
export const SETTINGS_SECTIONS = [
  { id: 'library', labelKey: 'settings.sections.library', icon: LibraryBig },
  { id: 'dictionary', labelKey: 'settings.sections.dictionary', icon: BookOpenText },
  { id: 'voice', labelKey: 'settings.sections.voice', icon: AudioLines },
  { id: 'anki', labelKey: 'settings.sections.anki', icon: Layers },
  { id: 'general', labelKey: 'settings.sections.general', icon: Settings2 }
] as const satisfies readonly SettingsSectionDefinition[];
