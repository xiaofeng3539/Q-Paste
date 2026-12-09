import fs from 'node:fs'
import path from 'node:path'

export interface StorageLayout {
  rootDir: string
  databaseDir: string
  dbPath: string
  backupsDir: string
  imagesDir: string
  legacyImagesDir: string
  messagesDir: string
  textsDir: string
  transfersDir: string
  exportsDir: string
  logsDir: string
  syncDir: string
  syncStatePath: string
  floralDir: string
  tempDir: string
  configDir: string
  configPath: string
}

export function getStorageLayout(rootDir: string, legacy = false): StorageLayout {
  const root = path.resolve(rootDir)
  const appData = legacy ? root : path.join(root, '05 软件数据（请勿删除）')
  const serviceFiles = path.join(root, '07 日志与备份')
  const databaseDir = path.join(appData, legacy ? 'database' : '数据库')
  const syncDir = path.join(appData, legacy ? 'sync' : '同步')
  const configDir = path.join(appData, legacy ? 'config' : '配置')
  return {
    rootDir: root,
    databaseDir,
    dbPath: path.join(databaseDir, 'q-paste.db'),
    backupsDir: legacy ? path.join(databaseDir, 'backups') : path.join(serviceFiles, '数据库备份'),
    imagesDir: path.join(root, legacy ? 'images' : '02 图片消息'),
    legacyImagesDir: path.join(appData, '旧版图片'),
    messagesDir: path.join(root, '01 文字消息'),
    textsDir: path.join(appData, legacy ? 'texts' : '长文本'),
    transfersDir: legacy ? path.join(root, 'transfers') : path.join(root, '03 接收的文件', '手机传到电脑'),
    exportsDir: legacy ? path.join(root, 'exports') : path.join(serviceFiles, '手动导出'),
    logsDir: legacy ? path.join(root, 'logs') : path.join(serviceFiles, '运行日志'),
    syncDir,
    syncStatePath: path.join(syncDir, 'cloud-sync-state.json'),
    floralDir: path.join(appData, legacy ? 'floral' : '花笺'),
    tempDir: path.join(root, legacy ? 'temp' : '06 缓存（可清理）'),
    configDir,
    configPath: path.join(configDir, 'q-paste-config.json'),
  }
}

export function ensureStorageLayout(layout: StorageLayout): void {
  for (const dir of [
    layout.rootDir, layout.databaseDir, layout.backupsDir, layout.imagesDir,
    layout.messagesDir, layout.textsDir, layout.transfersDir, layout.exportsDir, layout.logsDir, layout.syncDir,
    layout.tempDir, layout.configDir, layout.floralDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true })
  }
}

export function writeStorageGuide(layout: StorageLayout): void {
  const file = path.join(layout.rootDir, '存储目录说明.txt')
  if (fs.existsSync(file)) return
  const guide = [
    'Q-Paste 存储目录说明',
    '',
    '01 文字消息：按年份、月份找每天的 TXT，用记事本阅读。可以在资源管理器搜索框输入「内容:关键词」。若未启用内容索引，可在资源管理器的搜索选项中开启文件内容搜索。',
    '文字 TXT 随软件历史更新，仅供查看和搜索。编辑 TXT 不会修改软件历史。标记为敏感的文字不会写入这些 TXT。',
    '02 图片消息：按年份、月份找剪贴板和历史中的图片。图片文件名带日期和时间，可以切换到大图标查看缩略图。',
    '03 接收的文件：进入「手机传到电脑」找局域网接收的图片、视频和文件。图片仍按发送顺序用数字命名。清空聊天不会删除文件。',
    '05 软件数据（请勿删除）：软件继续读取这里的数据库、配置和其他数据。请勿手动移动或删除。',
    '06 缓存（可清理）：传输中的临时文件。请退出 Q-Paste 并确认没有传输任务后再清理。',
    '07 日志与备份：运行日志、手动导出和数据库备份。换盘或卸载前先备份重要文件。',
  ]
  fs.writeFileSync(file, '\uFEFF' + guide.join('\r\n'), { flag: 'wx' })
}

export function isPathInside(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate)
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}
