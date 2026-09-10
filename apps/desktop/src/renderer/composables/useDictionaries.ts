import { ref } from 'vue';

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

  const load = async (): Promise<void> => {
    isLoading.value = true;
    error.value = '';
    try {
      const response = await fetch('http://localhost:3001/api/dictionaries');
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const payload = (await response.json()) as { dictionaries: DictionaryInfo[] };
      dictionaries.value = Array.isArray(payload.dictionaries) ? payload.dictionaries : [];
    } catch (loadError) {
      error.value = `加载词典失败: ${loadError instanceof Error ? loadError.message : '未知错误'}`;
    } finally {
      isLoading.value = false;
    }
  };

  const importZip = async (zipPath: string): Promise<void> => {
    isImporting.value = true;
    error.value = '';
    try {
      const response = await fetch('http://localhost:3001/api/dictionaries/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zipPath })
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || '导入失败');
      }
      await load();
    } catch (importError) {
      error.value = `导入失败: ${importError instanceof Error ? importError.message : '未知错误'}`;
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
    error.value = '';
    try {
      const response = await fetch(`http://localhost:3001/api/dictionaries/${encodeURIComponent(id)}/enabled`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled })
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || '更新失败');
      }
      await load();
    } catch (updateError) {
      error.value = `更新失败: ${updateError instanceof Error ? updateError.message : '未知错误'}`;
    }
  };

  const remove = async (id: string): Promise<void> => {
    error.value = '';
    try {
      const response = await fetch(`http://localhost:3001/api/dictionaries/${encodeURIComponent(id)}`, {
        method: 'DELETE'
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || '删除失败');
      }
      await load();
    } catch (removeError) {
      error.value = `删除失败: ${removeError instanceof Error ? removeError.message : '未知错误'}`;
    }
  };

  return {
    dictionaries,
    isLoading,
    isImporting,
    error,
    load,
    importZip,
    pickAndImport,
    setEnabled,
    remove
  };
}
