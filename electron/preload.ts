import { contextBridge, ipcRenderer, webUtils, webFrame } from 'electron'
import type { CloudBackupResult, CloudSyncConfig, CloudSyncStatus, WebDavToggleResult } from '../src/main/sync/types'
import type { StorageFolders, StorageUsage } from '../src/types'

// 隐藏一段时间后释放 Blink 图片/资源缓存；不触发 GC，也不改变窗口状态。
window.addEventListener('DOMContentLoaded', () => {
  let idleCacheTimer: ReturnType<typeof setTimeout> | undefined
  const update = () => {
    clearTimeout(idleCacheTimer)
    idleCacheTimer = document.hidden ? setTimeout(() => webFrame.clearCache(), 30000) : undefined
  }
  document.addEventListener('visibilitychange', update)
  window.addEventListener('unload', () => {
    clearTimeout(idleCacheTimer)
    document.removeEventListener('visibilitychange', update)
  }, { once: true })
  update()
}, { once: true })

export interface FtMessage {
  id: number
  direction: 'in' | 'out'
  msg_type: string
  content: string
  timestamp: number
  sender_id?: string
  sender_name?: string
  file_path?: string
  _preparing?: boolean
  _fileName?: string
}

export interface FtDeviceInfo { id: string; name: string; last_seen: number }
export interface FtStatus { enabled: boolean; port: number; ip: string }
export interface FtSettings {
  enabled: boolean
  port: number
  path: string
  autoOpen: boolean
  autoClose: boolean
  autoCopy: boolean
  bindIp: string
}

contextBridge.exposeInMainWorld('electronAPI', {
  switchAppMode: (mode: 'clipboard' | 'floral', deleteShortcut?: string) =>
    ipcRenderer.invoke('app:switch-mode', mode, deleteShortcut) as Promise<{ success: boolean; error?: string }>,
  getSharedDeleteShortcut: () => ipcRenderer.invoke('app:get-q-paste-delete-shortcut') as Promise<string>,
  floralInvoke: (command: string, args?: unknown, options?: unknown) =>
    ipcRenderer.invoke('floral:invoke', command, args, options),
  floralListen: (name: string, callback: (payload: any) => void) => {
    const handler = (_event: any, payload: any) => callback({ payload })
    const channel = `floral:event:${name}`
    ipcRenderer.on(channel, handler)
    return Promise.resolve(() => ipcRenderer.removeListener(channel, handler))
  },
  floralEmit: (name: string, payload?: unknown) => ipcRenderer.invoke('floral:emit', name, payload),
  floralDialog: (kind: 'open' | 'save' | 'message', options?: unknown) => ipcRenderer.invoke('floral:dialog', kind, options),
  floralClipboard: (kind: 'read' | 'write', text?: string) => ipcRenderer.invoke('floral:clipboard', kind, text),
  floralOpenUrl: (url: string) => ipcRenderer.invoke('floral:open-url', url),
  floralWindow: (method: string, ...args: unknown[]) => ipcRenderer.invoke('floral:window', method, ...args),
  floralVersion: () => ipcRenderer.invoke('app:get-version'),
  floralAssetUrl: (filePath: string) => ipcRenderer.invoke('floral:asset-url', filePath),
  // Database
  getItems: (params: { limit: number; offset: number; search?: string; pinnedOnly?: boolean; summaryOnly?: boolean; ids?: number[] }) =>
    ipcRenderer.invoke('db:get-items', params),
  getHistoryIds: () => ipcRenderer.invoke('db:get-history-ids') as Promise<number[]>,
  searchLocalItems: (ids: number[], query: string) => ipcRenderer.invoke('db:search-local-items', ids, query) as Promise<number[]>,
  getItemContent: (id: number) =>
    ipcRenderer.invoke('db:get-item-content', id) as Promise<string>,
  getItemThumbnail: (id: number) =>
    ipcRenderer.invoke('db:get-item-thumbnail', id) as Promise<string>,
  getOcrConfig: () =>
    ipcRenderer.invoke('ocr:get-config') as Promise<{ langPath: string; workerPath: string; corePath: string }>,
  insertItem: (item: { type: string; content: string; preview: string; charCount: number; storageSize: number; createdAt: string; isSensitive?: boolean; sourceApp?: string }) =>
    ipcRenderer.invoke('db:insert-item', item),
  deleteItem: (id: number) =>
    ipcRenderer.invoke('db:delete-item', id),
  deleteItems: (ids: number[]) =>
    ipcRenderer.invoke('db:delete-items', ids) as Promise<boolean>,
  forceClearData: (type: string) =>
    ipcRenderer.invoke('force-clear-data', type) as Promise<{ success: boolean; error?: string }>,
  updateItem: (params: { id: number; content: string; preview: string; charCount: number; storageSize: number }) =>
    ipcRenderer.invoke('db:update-item', params),
  updateItemMeta: (params: { id: number; isPinned?: boolean; alias?: string; tags?: string; isSensitive?: boolean; ocrText?: string }) =>
    ipcRenderer.invoke('db:update-item-meta', params) as Promise<boolean>,
  reorderItems: (order: number[]) =>
    ipcRenderer.invoke('db:reorder-items', order) as Promise<boolean>,
  vaultReorderItems: (order: number[]) =>
    ipcRenderer.invoke('db:vault-reorder-items', order) as Promise<boolean>,
  getItemCount: () =>
    ipcRenderer.invoke('db:get-item-count'),
  getStorageUsage: () =>
    ipcRenderer.invoke('db:get-storage-usage') as Promise<StorageUsage>,

  // Clipboard
  writeText: (text: string) =>
    ipcRenderer.invoke('clipboard:write-text', text),
  readText: () =>
    ipcRenderer.invoke('clipboard:read-text') as Promise<string>,
  writeImage: (dataUrl: string) =>
    ipcRenderer.invoke('clipboard:write-image', dataUrl),
  writeHtml: (html: string) =>
    ipcRenderer.invoke('clipboard:write-html', html),
  writeFiles: (paths: string[]) =>
    ipcRenderer.invoke('clipboard:write-files', paths),
  pasteToPrevious: () =>
    ipcRenderer.invoke('clipboard:paste-to-previous') as Promise<{ pasted: boolean }>,
  saveToFloral: (payload: {
    mode: 'new' | 'append'
    itemId?: number
    type: string
    title?: string
    alias?: string
    preview?: string
    text?: string
    files?: string[]
  }) =>
    ipcRenderer.invoke('clipboard:save-to-floral', payload) as Promise<{ success: boolean; noteId?: string; title?: string; created?: boolean; error?: string }>,
  openUrl: (url: string) =>
    ipcRenderer.invoke('shell:open-url', url) as Promise<boolean>,
  openFile: (filePath: string) =>
    ipcRenderer.invoke('shell:open-file', filePath) as Promise<boolean>,

  // Listeners
  onClipboardChanged: (callback: (data: any) => void) => {
    const handler = (_event: any, data: any) => callback(data)
    ipcRenderer.on('clipboard-changed', handler)
    return () => ipcRenderer.removeListener('clipboard-changed', handler)
  },

  // Window control (for frameless macOS)
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  maximizeWindow: () => ipcRenderer.invoke('window:maximize'),
  restoreDefaultWindowSize: () => ipcRenderer.invoke('window:restore-default-size') as Promise<boolean>,
  getWindowMaximized: () => ipcRenderer.invoke('window:is-maximized') as Promise<boolean>,
  showWindowSystemMenu: () => ipcRenderer.invoke('window:system-menu') as Promise<boolean>,
  getAppIcon: () => ipcRenderer.invoke('app:get-icon') as Promise<string>,
  insertOversize: (content: string, truncate: boolean) =>
    ipcRenderer.invoke('clipboard:insert-oversize', { content, truncate }) as Promise<{ id: number | null; updated: boolean } | null>,
  getPendingOversize: () =>
    ipcRenderer.invoke('clipboard:get-pending-oversize') as Promise<{ content: string; kb: number } | null>,
  checkDatabase: () =>
    ipcRenderer.invoke('db:check') as Promise<{ ok: boolean; integrity: string; count: number; size: number }>,
  onOversizeConfirm: (callback: (info: { content: string; kb: number }) => void) => {
    const handler = (_event: any, info: { content: string; kb: number }) => callback(info)
    ipcRenderer.on('clipboard:oversize-confirm', handler)
    return () => ipcRenderer.removeListener('clipboard:oversize-confirm', handler)
  },
  onDbIntegrityIssue: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('db:integrity-issue', handler)
    return () => ipcRenderer.removeListener('db:integrity-issue', handler)
  },
  writeTextAsFile: (text: string, name?: string) =>
    ipcRenderer.invoke('clipboard:write-text-as-file', { text, name }) as Promise<{ success: boolean; path?: string; error?: string }>,
  openLogsDir: () => ipcRenderer.invoke('app:open-logs') as Promise<boolean>,
  onWindowMaximizeChanged: (callback: (maximized: boolean) => void) => {
    const handler = (_event: any, maximized: boolean) => callback(maximized)
    ipcRenderer.on('window:maximize-changed', handler)
    return () => ipcRenderer.removeListener('window:maximize-changed', handler)
  },
  onWindowRepaint: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('window:repaint', handler)
    return () => ipcRenderer.removeListener('window:repaint', handler)
  },
  onNavigateBack: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('app:navigate-back', handler)
    return () => ipcRenderer.removeListener('app:navigate-back', handler)
  },
  closeWindow: () => ipcRenderer.invoke('window:close'),

  // Auto-start
  getAutoStart: () =>
    ipcRenderer.invoke('autostart:get') as Promise<{ autoStart: boolean; startMinimized: boolean }>,
  setAutoStart: (settings: { autoStart?: boolean; startMinimized?: boolean }) =>
    ipcRenderer.invoke('autostart:set', settings) as Promise<{ success: boolean }>,

  // Shortcut
  getShortcut: () => ipcRenderer.invoke('shortcut:get'),
  updateShortcut: (newShortcut: string) =>
    ipcRenderer.invoke('shortcut:update', newShortcut),

  // Dialog & Shell
  selectDirectory: () =>
    ipcRenderer.invoke('dialog:select-directory') as Promise<{ canceled: boolean; path: string | null }>,
  openFolder: (dirPath: string) =>
    ipcRenderer.invoke('shell:open-folder', dirPath),
  changeStoragePath: (newPath: string) =>
    ipcRenderer.invoke('storage:change-path', newPath) as Promise<{ success: boolean; error?: string }>,
  getConfigPath: () =>
    ipcRenderer.invoke('config:get-path') as Promise<string>,
  getStorageFolders: () =>
    ipcRenderer.invoke('storage:get-folders') as Promise<StorageFolders>,

  // Retention rules
  getRetention: () =>
    ipcRenderer.invoke('settings:get-retention') as Promise<{ retentionDays: number | 'forever'; maxRecords: number }>,
  setRetention: (settings: { retentionDays?: number | 'forever'; maxRecords?: number }) =>
    ipcRenderer.invoke('settings:set-retention', settings) as Promise<{ success: boolean }>,

  // Capture rules (ignore patterns / dedupe toggle)
  getCaptureRules: () =>
    ipcRenderer.invoke('settings:get-capture-rules') as Promise<{ ignorePatterns: string[]; dedupeOnCapture: boolean }>,
  setCaptureRules: (settings: { ignorePatterns?: string[]; dedupeOnCapture?: boolean }) =>
    ipcRenderer.invoke('settings:set-capture-rules', settings) as Promise<{ success: boolean }>,

  // Cloud sync (WebDAV, multi-device)
  getCloudSyncConfig: () =>
    ipcRenderer.invoke('cloud-sync:get-config') as Promise<CloudSyncConfig>,
  getCloudSyncStatus: () =>
    ipcRenderer.invoke('cloud-sync:get-status') as Promise<CloudSyncStatus>,
  toggleWebDav: (config: Partial<CloudSyncConfig>, state: boolean) =>
    ipcRenderer.invoke('webdav:toggle', config, state) as Promise<WebDavToggleResult>,
  uploadCloudRecords: () => ipcRenderer.invoke('cloud-sync:upload-records') as Promise<CloudBackupResult>,
  downloadCloudRecords: () => ipcRenderer.invoke('cloud-sync:download-records') as Promise<CloudBackupResult>,

  // LAN file transfer (phone ↔ PC, ported from Tiez)
  ftToggle: (enabled: boolean, port?: number) =>
    ipcRenderer.invoke('ft:toggle', enabled, port) as Promise<{ success: boolean; port: number; error?: string }>,
  ftStatus: () => ipcRenderer.invoke('ft:status') as Promise<FtStatus>,
  ftTakeOpenPageRequest: (restoreView = false) => ipcRenderer.invoke('ft:take-open-page-request', restoreView) as Promise<boolean>,
  ftSetChatViewActive: (active: boolean) => ipcRenderer.invoke('ft:set-chat-view-active', active) as Promise<void>,
  onFtOpenPage: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('ft:open-page', handler)
    return () => ipcRenderer.removeListener('ft:open-page', handler)
  },
  ftGetSettings: () => ipcRenderer.invoke('ft:get-settings') as Promise<FtSettings>,
  ftSetSetting: (key: 'fileTransferAutoOpen' | 'fileTransferAutoClose' | 'fileTransferAutoCopy' | 'fileTransferBindIp', value: boolean | string) =>
    ipcRenderer.invoke('ft:set-setting', key, value) as Promise<boolean>,
  ftGetAvailableIps: () => ipcRenderer.invoke('ft:get-available-ips') as Promise<string[]>,
  ftSetDisplayIp: (ip: string) => ipcRenderer.invoke('ft:set-display-ip', ip) as Promise<void>,
  ftGetChatHistory: () => ipcRenderer.invoke('ft:get-chat-history') as Promise<FtMessage[]>,
  ftClearChatHistory: () => ipcRenderer.invoke('ft:clear-chat-history') as Promise<boolean>,
  ftGetOnlineDevices: () => ipcRenderer.invoke('ft:get-online-devices') as Promise<FtDeviceInfo[]>,
  ftSendChatText: (content: string) => ipcRenderer.invoke('ft:send-chat-text', content) as Promise<boolean>,
  ftSendFile: (filePath: string) =>
    ipcRenderer.invoke('ft:send-file', filePath) as Promise<{ success: boolean; error?: string }>,
  ftGetActivePath: () => ipcRenderer.invoke('ft:get-active-path') as Promise<string>,
  ftOpenSaveFolder: () => ipcRenderer.invoke('ft:open-save-folder') as Promise<string>,
  ftChooseSavePath: () =>
    ipcRenderer.invoke('ft:choose-save-path') as Promise<{ canceled: boolean; path?: string }>,
  ftSaveTempImage: (base64Data: string) => ipcRenderer.invoke('ft:save-temp-image', base64Data) as Promise<string>,
  ftGetAppLogo: () => ipcRenderer.invoke('ft:get-app-logo') as Promise<string>,
  ftReadFileDataUrl: (filePath: string) => ipcRenderer.invoke('ft:read-file-data-url', filePath) as Promise<string>,
  ftOpenPath: (target: string) => ipcRenderer.invoke('ft:open-path', target) as Promise<boolean>,
  ftSaveFileCopy: (sourcePath: string, targetPath: string) =>
    ipcRenderer.invoke('ft:save-file-copy', sourcePath, targetPath) as Promise<boolean>,
  ftSaveFileAs: (sourcePath: string, defaultName: string) =>
    ipcRenderer.invoke('ft:save-file-as', sourcePath, defaultName) as Promise<{ canceled: boolean; path?: string }>,
  ftPickFiles: () => ipcRenderer.invoke('ft:pick-files') as Promise<string[]>,
  /** 拖拽的 File 对象 → 磁盘绝对路径（Electron ≥32 移除 File.path 后的唯一途径） */
  ftPathForFile: (file: File) => webUtils.getPathForFile(file),
  onFtStatusChanged: (callback: (status: FtStatus) => void) => {
    const handler = (_event: any, status: FtStatus) => callback(status)
    ipcRenderer.on('ft:status-changed', handler)
    return () => ipcRenderer.removeListener('ft:status-changed', handler)
  },
  onFtDevicesUpdated: (callback: (devices: FtDeviceInfo[]) => void) => {
    const handler = (_event: any, devices: FtDeviceInfo[]) => callback(devices)
    ipcRenderer.on('ft:devices-updated', handler)
    return () => ipcRenderer.removeListener('ft:devices-updated', handler)
  },
  onFtNewMessage: (callback: (reset: boolean) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, reset?: boolean) => callback(reset === true)
    ipcRenderer.on('ft:new-message', handler)
    return () => ipcRenderer.removeListener('ft:new-message', handler)
  },

  // App version
  getVersion: () =>
    ipcRenderer.invoke('app:get-version') as Promise<string>,

  // Auto-update (electron-updater)
  checkUpdate: () =>
    ipcRenderer.invoke('update:check') as Promise<{ success: boolean; error?: string }>,
  getUpdateStatus: () =>
    ipcRenderer.invoke('update:get-status') as Promise<{ status: string; version?: string; percent?: number; message?: string }>,
  installUpdate: () =>
    ipcRenderer.invoke('update:install') as Promise<{ success: boolean; error?: string }>,
  onUpdateStatus: (callback: (status: any) => void) => {
    const handler = (_event: any, status: any) => callback(status)
    ipcRenderer.on('update-status', handler)
    return () => ipcRenderer.removeListener('update-status', handler)
  },

  // Backup / Export
  exportDb: () =>
    ipcRenderer.invoke('data:export-db') as Promise<{ success: boolean; canceled?: boolean; path?: string; imagesCopied?: boolean; error?: string }>,
  exportJson: () =>
    ipcRenderer.invoke('data:export-json') as Promise<{ success: boolean; canceled?: boolean; path?: string; error?: string }>,
  importJson: () =>
    ipcRenderer.invoke('data:import-json') as Promise<{ success: boolean; canceled?: boolean; count?: number; duplicates?: number; error?: string }>,

  // Tray → renderer events
  onOpenSettings: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('open-settings', handler)
    return () => ipcRenderer.removeListener('open-settings', handler)
  },
})
