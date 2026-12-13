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
    unwritableInstallDirTitle: string;
    unwritableInstallDirBody: (dir: string, detail: string) => string;
    backendBootstrapFailedTitle: string;
    backendBootstrapFailedBody: (detail: string, logPath: string) => string;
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
      recoveryQuitButton: '退出应用',
      unwritableInstallDirTitle: 'SakuraUta 无法写入安装目录',
      unwritableInstallDirBody: (dir, detail) =>
        `SakuraUta 将全部配置、词典、索引与缓存保存在安装目录内（不写入系统 C 盘用户目录）。\n\n当前目录不可写：\n${dir}\n\n请将软件安装或解压到有写入权限的目录（例如 D:\\SakuraUta）后再启动。\n\n错误详情：${detail}`,
      backendBootstrapFailedTitle: 'SakuraUta 后台服务启动失败',
      backendBootstrapFailedBody: (detail, logPath) =>
        `应用后台服务未能正常启动，无法加载曲库或歌词功能。\n\n错误详情：${detail}${logPath ? `\n\n诊断日志：${logPath}` : ''}`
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
      recoveryQuitButton: '結束應用程式',
      unwritableInstallDirTitle: 'SakuraUta 無法寫入安裝目錄',
      unwritableInstallDirBody: (dir, detail) =>
        `SakuraUta 會將全部設定、詞典、索引與快取保存在安裝目錄內（不會寫入系統 C 槽使用者目錄）。\n\n目前目錄無法寫入：\n${dir}\n\n請將軟體安裝或解壓縮至具有寫入權限的目錄（例如 D:\\SakuraUta）後再啟動。\n\n錯誤詳情：${detail}`,
      backendBootstrapFailedTitle: 'SakuraUta 背景服務啟動失敗',
      backendBootstrapFailedBody: (detail, logPath) =>
        `應用程式背景服務未能正常啟動，無法載入曲庫或歌詞功能。\n\n錯誤詳情：${detail}${logPath ? `\n\n診斷日誌：${logPath}` : ''}`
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
      recoveryQuitButton: 'Quit App',
      unwritableInstallDirTitle: 'SakuraUta Cannot Write to Installation Directory',
      unwritableInstallDirBody: (dir, detail) =>
        `SakuraUta stores all settings, dictionaries, index data, and caches inside its installation directory (never in C:\\Users AppData).\n\nThe current directory is not writable:\n${dir}\n\nPlease install or extract SakuraUta to a writable location (for example D:\\SakuraUta) and try again.\n\nError detail: ${detail}`,
      backendBootstrapFailedTitle: 'SakuraUta Failed to Start Background Service',
      backendBootstrapFailedBody: (detail, logPath) =>
        `The application background service failed to initialize, so library and lyric features cannot start.\n\nError detail: ${detail}${logPath ? `\n\nDiagnostic log: ${logPath}` : ''}`
    }
  },
  ja: {
    menu: {
      quit: '終了',
      edit: '編集',
      undo: '元に戻す',
      redo: 'やり直し',
      cut: '切り取り',
      copy: 'コピー',
      paste: '貼り付け'
    },
    dialogs: {
      pickLibraryDirectoryTitle: 'ライブラリフォルダーを選択',
      pickYomitanZipTitle: 'Yomitan 辞書アーカイブを選択',
      yomitanZipFilterName: 'Yomitan 辞書アーカイブ',
      allFilesFilterName: 'すべてのファイル',
      rendererCrashTitle: '画面の描画が中断されました',
      rendererCrashMessage: 'アプリ画面で異常終了が繰り返し発生し、自動復旧できませんでした。',
      rendererCrashDetail: '画面を再読み込みするか、アプリを一度終了してから開き直してください。',
      windowUnresponsiveTitle: 'ウィンドウが応答していません',
      windowUnresponsiveMessage:
        'アプリ画面が長時間応答していません。高負荷な処理中か、グラフィックコンテキストのリセットが必要な可能性があります。',
      recoveryReloadButton: '再読み込み',
      recoveryWaitButton: '待機を続ける',
      recoveryQuitButton: 'アプリを終了',
      unwritableInstallDirTitle: 'SakuraUta はインストールフォルダーに書き込めません',
      unwritableInstallDirBody: (dir, detail) =>
        `SakuraUta は設定・辞書・インデックス・キャッシュをすべてインストールフォルダー内に保存します（システムドライブのユーザーフォルダーには書き込みません）。\n\n現在のフォルダーには書き込み権限がありません：\n${dir}\n\n書き込み可能なフォルダー（例：D:\\SakuraUta）にインストールまたは展開してから再起動してください。\n\nエラー詳細：${detail}`,
      backendBootstrapFailedTitle: 'SakuraUta バックグラウンドサービスの起動に失敗しました',
      backendBootstrapFailedBody: (detail, logPath) =>
        `バックグラウンドサービスを正常に起動できなかったため、ライブラリや歌詞機能を開始できません。\n\nエラー詳細：${detail}${logPath ? `\n\n診断ログ：${logPath}` : ''}`
    }
  }
};

export function mainMessages(locale: UiLocale): MainShellMessages {
  return MESSAGES[locale] ?? MESSAGES['zh-CN'];
}
