import type { Locale as _Locale } from '@koda/i18n'

declare global {
  namespace Koda {
    type BuildTarget = 'desktop' | 'web'

    type ClientType = 'desktop' | 'web' | 'mobile'

    type Locale = _Locale

    interface IPCActionBase<A> {
      action: A
    }
    interface IPCActionData<A, D> extends IPCActionBase<A> {
      data: D
    }
    type IPCAction<A, D = undefined> = D extends undefined ? IPCActionBase<A> : IPCActionData<A, D>

    type IPCActionFuncNoParams<A, Res = undefined> = Res extends undefined
      ? (action: IPCActionBase<A>) => Promise<void>
      : (action: IPCActionBase<A>) => Promise<Res>
    type IPCActionFunc<A, D, Res = undefined> = Res extends undefined
      ? (action: IPCActionData<A, D>) => Promise<void>
      : (action: IPCActionData<A, D>) => Promise<Res>

    type IPCRestAction<A, D extends unknown[]> = IPCActionData<A, D>

    interface FileFilter {
      // Docs: https://electronjs.org/docs/api/structures/file-filter
      extensions: string[]
      name: string
    }
    interface OpenDialogOptions {
      modalTitle?: string
      title: string
      defaultPath?: string
      buttonLabel?: string
      filters?: FileFilter[]
      /** Contains which features the dialog should use. The following values are supported: */
      properties?: Array<
        | 'openFile'
        | 'openDirectory'
        | 'multiSelections'
        | 'showHiddenFiles'
        | 'createDirectory'
        | 'promptToCreate'
        | 'noResolveAliases'
        | 'treatPackageAsDirectory'
        | 'dontAddToRecent'
      >
    }
    interface OpenDialogResult {
      canceled: boolean
      filePaths: string[]
    }
    interface SaveDialogOptions {
      modalTitle?: string
      title: string
      defaultPath?: string
      defaultFileName?: string
      buttonLabel?: string
      filters?: FileFilter[]
      properties?: Array<
        'showHiddenFiles' | 'createDirectory' | 'treatPackageAsDirectory' | 'showOverwriteConfirmation' | 'dontAddToRecent'
      >
      selectFolder?: boolean
    }
    interface SaveDialogResult {
      canceled: boolean
      filePath: string
    }

    interface LoginDevice {
      clientId: string
      accountId?: string
      timestamp: number
      lastActive: number
      userAgent: string
      ip: string
    }

    interface ResourceCacheItem {
      key: string
      trackKey?: string
      musicId?: string
      name: string
      singer: string
      source: string
      quality: string
      ext: string
      size: number
      status: 'partial' | 'complete' | 'failed'
      lastAccess: number
      active: boolean
      hasAudio?: boolean
      hasCover?: boolean
      hasLyric?: boolean
      hasComments?: boolean
      commentCount?: number
    }

    interface ResourceCacheDetail {
      totalSize: number
      quotaBytes: number
      audioSize: number
      audioCount: number
      legacySize: number
      legacyCount: number
      trackCount?: number
      coverCount?: number
      lyricCount?: number
      commentTrackCount?: number
      urlCount?: number
      items: ResourceCacheItem[]
    }

    interface CurrentVersionInfo {
      version: string
      commit: string
      commitDate: number
      newVersion: UpdateInfo | null
      isUnknown: boolean
      isLatest: boolean
      reCheck: boolean
      status: UpdateStatus
      ignoreVersion: string | null
      progress: DownloadProgressInfo | null
    }
    type UpdateStatus = 'downloaded' | 'downloading' | 'error' | 'checking' | 'idle'
    interface DownloadProgressInfo {
      total: number
      delta: number
      transferred: number
      percent: number
      bytesPerSecond: number
    }
    interface VersionInfo {
      version: string
      desc: string
      time: string
    }
    interface UpdateInfo extends VersionInfo {
      history: VersionInfo[]
      beta?: VersionInfo[]
      // isForce: boolean
      // url: string
    }
    interface LastStartInfo {
      time: number
      version: string
    }

    interface Logger {
      debug: (message: unknown, ...args: unknown[]) => void
      info: (message: unknown, ...args: unknown[]) => void
      warn: (message: unknown, ...args: unknown[]) => void
      error: (message: unknown, ...args: unknown[]) => void
    }

    type BackupType = 'songlist' | 'settings' | 'txt' | 'txt_all' | 'csv' | 'csv_all'
    interface SongListBackupData {
      version: number
      data: Partial<List.ListDataFull>
    }
    interface SettingsBackupData {
      version: number
      data: AppSetting
    }
    interface BackupData {
      songlist: SongListBackupData
      settings: SettingsBackupData
    }
    type MergeMode =
      | 'merge_local_remote'
      | 'merge_remote_local'
      | 'overwrite_local_remote'
      | 'overwrite_remote_local'
      | 'cancel'
    type ListMergeMode = MergeMode | 'overwrite_local_remote_full' | 'overwrite_remote_local_full'

    type LogType = 'App' | 'ExtensionService' | 'ProxyService'
    interface LogItem {
      log: string
      type: LogType
    }
    interface LogInfo {
      type: 'debug' | 'info' | 'warn' | 'error'
      logType: LogType
      timestamp: number
      message: string
    }
  }
}
