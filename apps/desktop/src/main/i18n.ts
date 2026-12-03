import type { UiLocale } from '@shared/types/locale.js';

export interface MainShellMessages {
  menu: {
    quit: string;
    edit: string;
    undo: string;
    redo: string;
    cut: string;
    copy: string;
    paste: string;
  };
  dialogs: {
    pickLibraryDirectoryTitle: string;
    pickYomitanZipTitle: string;
    yomitanZipFilterName: string;
    allFilesFilterName: string;
  };
}

const MESSAGES: Record<UiLocale, MainShellMessages> = {
  'zh-CN': {
    menu: {
      quit: '退出',
      edit: '编辑',
      undo: '撤销',
      redo: '重做',
      cut: '剪切',
      copy: '复制',
      paste: '粘贴'
    },
    dialogs: {
      pickLibraryDirectoryTitle: '选择音乐库文件夹',
      pickYomitanZipTitle: '选择 Yomitan 词典压缩包',
      yomitanZipFilterName: 'Yomitan 词典压缩包',
      allFilesFilterName: '全部文件'
    }
  },
  en: {
    menu: {
      quit: 'Quit',
      edit: 'Edit',
      undo: 'Undo',
      redo: 'Redo',
      cut: 'Cut',
      copy: 'Copy',
      paste: 'Paste'
    },
    dialogs: {
      pickLibraryDirectoryTitle: 'Select Music Library Folder',
      pickYomitanZipTitle: 'Select Yomitan Dictionary Archive',
      yomitanZipFilterName: 'Yomitan Dictionary Archive',
      allFilesFilterName: 'All Files'
    }
  }
};

export function mainMessages(locale: UiLocale): MainShellMessages {
  return MESSAGES[locale] ?? MESSAGES['zh-CN'];
}
