import { ref, computed } from 'vue';
import type { Playlist, ImportPlatform } from '../types/ui.js';
import { MOCK_IMPORT_PLATFORMS, MOCK_IMPORT_RESULT } from '../data/mockData.js';

export function useImport() {
  const platforms = ref<ImportPlatform[]>(MOCK_IMPORT_PLATFORMS);
  const selectedPlatform = ref<string>(MOCK_IMPORT_PLATFORMS[0].id);
  const url = ref('');
  const isParsing = ref(false);
  const parseError = ref('');

  const currentPlatform = computed(() => platforms.value.find((p) => p.id === selectedPlatform.value));

  const selectPlatform = (platformId: string) => {
    selectedPlatform.value = platformId;
    parseError.value = '';
  };

  const parsePlaylist = async (): Promise<Playlist | null> => {
    if (!url.value.trim()) {
      parseError.value = '请输入歌单链接';
      return null;
    }

    isParsing.value = true;
    parseError.value = '';

    // PROTOTYPE-MOCK: Simulate network delay and return mock result
    await new Promise((resolve) => setTimeout(resolve, 800));

    isParsing.value = false;
    url.value = '';
    return {
      ...MOCK_IMPORT_RESULT,
      id: `imported-${Date.now()}`,
      name: `${currentPlatform.value?.name ?? '外部'}导入歌单`,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
  };

  return {
    platforms,
    selectedPlatform,
    url,
    isParsing,
    parseError,
    currentPlatform,
    selectPlatform,
    parsePlaylist
  };
}
