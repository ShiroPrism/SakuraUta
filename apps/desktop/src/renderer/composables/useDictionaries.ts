import { ref } from 'vue';
import { ApiError, apiDelete, apiErrorMessage, apiGet, apiPatch, apiPost } from '../utils/apiClient.js';

/** Mirrors `DictionaryInfo` from `@okashi/dictionary` (format-neutral). */
export interface DictionaryInfo {
  id: string;
  title: string;
  sourceFormat: string;
  revision: string | null;
  sourceLanguage: string | null;
  targetLanguage: string | null;
  priority: number;
  enabled: boolean;
  entryCount: number;
  hasStyles: boolean;
  importedAt: string;
}

export function useDictionaries() {
  const dictionaries = ref<DictionaryInfo[]>([]);
  const isLoading = ref(false);
  const isImporting = ref(false);
  const error = ref('');
  const enabledPending = ref<Record<string, boolean>>({});
  const languagePending = ref<Record<string, boolean>>({});

  const isEnabledPending = (id: string): boolean => enabledPending.value[id] === true;
  const isLanguagePending = (id: string): boolean => languagePending.value[id] === true;

  const load = async (): Promise<void> => {
    isLoading.value = true;
    error.value = '';
    try {
      const payload = await apiGet<{ dictionaries: DictionaryInfo[] }>('/api/dictionaries', '加载词典');
      dictionaries.value = Array.isArray(payload.dictionaries) ? payload.dictionaries : [];
    } catch (loadError) {
      // 收敛前非 2xx 抛固定 `HTTP n`、不读服务端错误体，该语义逐字保留（不展示 ApiError.detail）。
      error.value = `加载词典失败: ${
        loadError instanceof ApiError
          ? `HTTP ${loadError.status}`
          : loadError instanceof Error
            ? loadError.message
            : '未知错误'
      }`;
    } finally {
      isLoading.value = false;
    }
  };

  const importZip = async (zipPath: string): Promise<void> => {
    isImporting.value = true;
    error.value = '';
    try {
      await apiPost('/api/dictionaries/import', '导入词典', { zipPath });
      await load();
    } catch (importError) {
      error.value = `导入失败: ${
        importError instanceof ApiError
          ? apiErrorMessage(importError, '导入失败')
          : importError instanceof Error
            ? importError.message
            : '未知错误'
      }`;
    } finally {
      isImporting.value = false;
    }
  };

  const pickAndImport = async (): Promise<void> => {
    if (!window.okashi?.pickYomitanZipFile) {
      error.value = '当前模式不支持选择文件，请在桌面应用中使用该功能';
      return;
    }

    try {
      const selected = await window.okashi.pickYomitanZipFile();
      if (selected) {
        await importZip(selected);
      }
    } catch (pickError) {
      error.value = `选择文件失败: ${pickError instanceof Error ? pickError.message : '未知错误'}`;
    }
  };

  const setEnabled = async (id: string, enabled: boolean): Promise<void> => {
    const dictionary = dictionaries.value.find((item) => item.id === id);
    if (!dictionary) {
      return;
    }

    // 列表是单行开关：先乐观更新当前行，避免用整表 loading 把盒子压塌再展开。
    const previous = dictionary.enabled;
    dictionary.enabled = enabled;
    enabledPending.value[id] = true;
    error.value = '';
    try {
      await apiPost(`/api/dictionaries/${encodeURIComponent(id)}/enabled`, '更新词典', { enabled });
    } catch (updateError) {
      dictionary.enabled = previous;
      error.value = `更新失败: ${
        updateError instanceof ApiError
          ? apiErrorMessage(updateError, '更新失败')
          : updateError instanceof Error
            ? updateError.message
            : '未知错误'
      }`;
    } finally {
      delete enabledPending.value[id];
    }
  };

  const setSourceLanguage = async (id: string, sourceLanguage: string | null): Promise<void> => {
    const dictionary = dictionaries.value.find((item) => item.id === id);
    if (!dictionary) {
      return;
    }

    const previous = dictionary.sourceLanguage;
    dictionary.sourceLanguage = sourceLanguage;
    languagePending.value[id] = true;
    error.value = '';
    try {
      await apiPatch<{ sourceLanguage: string | null }>(
        `/api/dictionaries/${encodeURIComponent(id)}/language`,
        '更新词典语种',
        { sourceLanguage }
      );
    } catch (updateError) {
      dictionary.sourceLanguage = previous;
      error.value = `更新语种失败: ${
        updateError instanceof ApiError
          ? apiErrorMessage(updateError, '更新语种失败')
          : updateError instanceof Error
            ? updateError.message
            : '未知错误'
      }`;
    } finally {
      delete languagePending.value[id];
    }
  };

  const remove = async (id: string): Promise<void> => {
    error.value = '';
    try {
      await apiDelete(`/api/dictionaries/${encodeURIComponent(id)}`, '删除词典');
      await load();
    } catch (removeError) {
      error.value = `删除失败: ${
        removeError instanceof ApiError
          ? apiErrorMessage(removeError, '删除失败')
          : removeError instanceof Error
            ? removeError.message
            : '未知错误'
      }`;
    }
  };

  return {
    dictionaries,
    isLoading,
    isImporting,
    error,
    isEnabledPending,
    isLanguagePending,
    load,
    importZip,
    pickAndImport,
    setEnabled,
    setSourceLanguage,
    remove
  };
}
