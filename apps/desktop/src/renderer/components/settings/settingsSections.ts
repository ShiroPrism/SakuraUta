import { AudioLines, BookOpenText, Layers, LibraryBig, Settings2 } from '@lucide/vue';
import type { LucideIcon } from '@lucide/vue';

export type SettingsSectionId = 'library' | 'dictionary' | 'voice' | 'anki' | 'general';

export interface SettingsSectionDefinition {
  readonly id: SettingsSectionId;
  readonly label: string;
  readonly icon: LucideIcon;
}

/**
 * 设置页分区的唯一清单：顺序、名称与图标只在这里维护。
 * 分区是非路由界面，不进入 router.ts 或侧栏导航。
 */
export const SETTINGS_SECTIONS = [
  { id: 'library', label: '媒体库', icon: LibraryBig },
  { id: 'dictionary', label: '词典', icon: BookOpenText },
  { id: 'voice', label: '语音', icon: AudioLines },
  { id: 'anki', label: 'Anki', icon: Layers },
  { id: 'general', label: '通用', icon: Settings2 }
] as const satisfies readonly SettingsSectionDefinition[];
