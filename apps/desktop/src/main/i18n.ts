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
    rendererCrashTitle: string;
    rendererCrashMessage: string;
    rendererCrashDetail: string;
    windowUnresponsiveTitle: string;
    windowUnresponsiveMessage: string;
    recoveryReloadButton: string;
    recoveryWaitButton: string;
    recoveryQuitButton: string;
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
      allFilesFilterName: '全部文件',
      rendererCrashTitle: '界面渲染异常',
      rendererCrashMessage: '应用界面多次异常中断，自动恢复未能成功。',
      rendererCrashDetail: '你可以尝试重新加载界面，或先退出应用后再重新打开。',
      windowUnresponsiveTitle: '界面暂时无响应',
      windowUnresponsiveMessage: '应用界面长时间未响应，可能正在处理重负载或显卡上下文需要重置。',
      recoveryReloadButton: '重新加载',
      recoveryWaitButton: '继续等待',
      recoveryQuitButton: '退出应用'
    }
  },
  'zh-TW': {
    menu: {
      quit: '結束',
      edit: '編輯',
      undo: '復原',
      redo: '重做',
      cut: '剪下',
      copy: '複製',
      paste: '貼上'
    },
    dialogs: {
      pickLibraryDirectoryTitle: '選擇音樂庫資料夾',
      pickYomitanZipTitle: '選擇 Yomitan 詞典壓縮檔',
      yomitanZipFilterName: 'Yomitan 詞典壓縮檔',
      allFilesFilterName: '所有檔案',
      rendererCrashTitle: '介面繪製異常',
      rendererCrashMessage: '應用程式介面多次異常中斷，自動恢復未能成功。',
      rendererCrashDetail: '你可以嘗試重新載入介面，或先結束應用程式後再重新開啟。',
      windowUnresponsiveTitle: '介面暫時沒有回應',
      windowUnresponsiveMessage: '應用程式介面長時間未回應，可能正在處理高負載或顯示卡內容需要重設。',
      recoveryReloadButton: '重新載入',
      recoveryWaitButton: '繼續等待',
      recoveryQuitButton: '結束應用程式'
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
      allFilesFilterName: 'All Files',
      rendererCrashTitle: 'Renderer Process Interrupted',
      rendererCrashMessage:
        'The application interface stopped responding repeatedly and could not recover automatically.',
      rendererCrashDetail: 'You can reload the interface or quit the application and reopen it.',
      windowUnresponsiveTitle: 'Window Not Responding',
      windowUnresponsiveMessage:
        'The application interface has stopped responding, possibly due to heavy work or a graphics context reset.',
      recoveryReloadButton: 'Reload',
      recoveryWaitButton: 'Keep Waiting',
      recoveryQuitButton: 'Quit App'
    }
  }
};

export function mainMessages(locale: UiLocale): MainShellMessages {
  return MESSAGES[locale] ?? MESSAGES['zh-CN'];
}
