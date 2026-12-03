import { ref } from 'vue';
import { t } from '../i18n/index.js';
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, formatActionError } from '../utils/apiClient.js';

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
      const payload = await apiGet<{ dictionaries: DictionaryInfo[] }>(
        '/api/dictionaries',
        t('dictionary.yomitan.loadRequest')
      );
      dictionaries.value = Array.isArray(payload.dictionaries) ? payload.dictionaries : [];
    } catch (loadError) {
      // 收敛前非 2xx 抛固定 `HTTP n`、不读服务端错误体。
      error.value = t('dictionary.yomitan.loadFailed', {
        detail:
          loadError instanceof ApiError
            ? `HTTP ${loadError.status}`
            : loadError instanceof Error
              ? loadError.message
              : t('tts.unknownError')
      });
    } finally {
      isLoading.value = false;
    }
  };

  const importZip = async (zipPath: string): Promise<void> => {
    isImporting.value = true;
    error.value = '';
    try {
      await apiPost('/api/dictionaries/import', t('dictionary.yomitan.importRequest'), { zipPath });
      await load();
    } catch (importError) {
      error.value = formatActionError(t('dictionary.yomitan.importFailed'), importError);
    } finally {
      isImporting.value = false;
    }
  };

  const pickAndImport = async (): Promise<void> => {
    if (!window.okashi?.pickYomitanZipFile) {
      error.value = t('dictionary.yomitan.filePickerUnsupported');
      return;
    }

    try {
      const selected = await window.okashi.pickYomitanZipFile();
      if (selected) {
        await importZip(selected);
      }
    } catch (pickError) {
      error.value = t('dictionary.yomitan.pickFileFailed', {
        detail: pickError instanceof Error ? pickError.message : t('tts.unknownError')
      });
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
      await apiPost(`/api/dictionaries/${encodeURIComponent(id)}/enabled`, t('dictionary.yomitan.updateRequest'), {
        enabled
      });
    } catch (updateError) {
      dictionary.enabled = previous;
      error.value = formatActionError(t('dictionary.yomitan.updateFailed'), updateError);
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
        t('dictionary.yomitan.updateLangRequest'),
        { sourceLanguage }
      );
    } catch (updateError) {
      dictionary.sourceLanguage = previous;
      error.value = formatActionError(t('dictionary.yomitan.updateLangFailed'), updateError);
    } finally {
      delete languagePending.value[id];
    }
  };

  const remove = async (id: string): Promise<void> => {
    error.value = '';
    try {
      await apiDelete(`/api/dictionaries/${encodeURIComponent(id)}`, t('dictionary.yomitan.deleteRequest'));
      await load();
    } catch (removeError) {
      error.value = formatActionError(t('dictionary.yomitan.deleteFailed'), removeError);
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
