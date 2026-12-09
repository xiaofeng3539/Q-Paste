import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { ensureStorageLayout, getStorageLayout, isPathInside, writeStorageGuide, type StorageLayout } from './storage-layout'
import { NativeDatabase, openHistoryDatabase, writeDatabaseSnapshot } from './native-database'
import { decodeHistoryImage, existingImageFile, imageFile, imageReference, writeHistoryImage } from './history-images'

interface RootPointer { rootPath?: unknown }

export function readStorageRootPointer(pointerPath: string): string | null {
  try {
    const data = JSON.parse(fs.readFileSync(pointerPath, 'utf8')) as RootPointer
    if (typeof data.rootPath !== 'string' || !data.rootPath.trim() || !path.isAbsolute(data.rootPath)) return null
    const rootPath = path.resolve(data.rootPath)
    return fs.existsSync(rootPath) ? rootPath : null
  } catch {
    return null
  }
}

export function writeStorageRootPointer(pointerPath: string, rootPath: string): void {
  const target = path.resolve(rootPath)
  fs.mkdirSync(path.dirname(pointerPath), { recursive: true })
  writeJsonFile(pointerPath, { rootPath: target })
}

export function writeJsonFile(file: string, value: unknown): void {
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    fs.writeFileSync(temp, JSON.stringify(value, null, 2), { encoding: 'utf8', flush: true })
    fs.renameSync(temp, file)
  } finally {
    try { fs.rmSync(temp, { force: true }) } catch { /* Best-effort staging cleanup. */ }
  }
}

/** Publish a prepared layout without overwriting another installation. */
export async function stageStorageMigration(target: StorageLayout,
  prepare: (staged: StorageLayout) => Promise<void>, commit: () => void): Promise<void> {
  await fs.promises.mkdir(target.rootDir, { recursive: true })
  const stage = await fs.promises.mkdtemp(path.join(target.rootDir, '.qpaste-migration-'))
  const staged = getStorageLayout(stage)
  const moved: string[] = []
  try {
    ensureStorageLayout(staged)
    await prepare(staged)
    const folders = await fs.promises.readdir(stage)
    for (const name of folders) {
      if (fs.existsSync(path.join(target.rootDir, name))) throw new Error(`目标目录已有 ${name}，未覆盖`)
    }
    for (const name of folders) {
      await fs.promises.rename(path.join(stage, name), path.join(target.rootDir, name))
      moved.push(name)
    }
    commit()
  } catch (error) {
    for (const name of moved.reverse()) {
      await fs.promises.rename(path.join(target.rootDir, name), path.join(stage, name))
    }
    throw error
  } finally {
    await fs.promises.rm(stage, { recursive: true, force: true }).catch(() => undefined)
  }
}

function copyFileIfMissing(source: string, target: string): void {
  if (!fs.existsSync(source) || fs.existsSync(target)) return
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.copyFileSync(source, target)
}

function copyDirectoryIfMissing(source: string, target: string): void {
  if (!fs.existsSync(source)) return
  fs.mkdirSync(target, { recursive: true })
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name)
    const to = path.join(target, entry.name)
    if (entry.isDirectory()) copyDirectoryIfMissing(from, to)
    else copyFileIfMissing(from, to)
  }
}

export function resolveLegacyStorageRoot(legacyConfigPath: string, userDataPath: string): string {
  try {
    const parsed = JSON.parse(fs.readFileSync(legacyConfigPath, 'utf8')) as { storagePath?: unknown }
    if (typeof parsed.storagePath === 'string' && parsed.storagePath.trim() && path.isAbsolute(parsed.storagePath)) {
      return path.resolve(parsed.storagePath)
    }
  } catch {}
  return path.resolve(userDataPath)
}

export async function prepareReadableStorage({ pointerPath, legacyConfigPath, userDataPath, downloadsPath }: {
  pointerPath: string
  legacyConfigPath: string
  userDataPath: string
  downloadsPath?: string
}): Promise<StorageLayout> {
  const pointedRoot = readStorageRootPointer(pointerPath)
  const pointed = pointedRoot ? getStorageLayout(pointedRoot) : undefined
  if (pointed && [pointed.configPath, pointed.dbPath, path.join(pointed.rootDir, '存储目录说明.txt')].some(file => fs.existsSync(file))) {
    const layout = pointed
    ensureStorageLayout(layout)
    writeStorageGuide(layout)
    return layout
  }

  const oldRoot = pointedRoot ?? resolveLegacyStorageRoot(legacyConfigPath, userDataPath)
  const old = getStorageLayout(oldRoot, true)
  let root = path.join(oldRoot, 'Q-Paste')
  for (let index = 2; fs.existsSync(root); index++) root = path.join(oldRoot, `Q-Paste (${index})`)
  const target = getStorageLayout(root)
  await stageStorageMigration(target, async (staged) => {
    for (const key of ['textsDir', 'transfersDir', 'exportsDir', 'logsDir', 'syncDir', 'backupsDir', 'floralDir'] as const) {
      if (fs.existsSync(old[key])) await fs.promises.cp(old[key], staged[key], { recursive: true })
    }
    if (fs.existsSync(old.imagesDir)) await fs.promises.cp(old.imagesDir, staged.legacyImagesDir, { recursive: true })
    copyDirectoryIfMissing(path.join(userDataPath, 'logs'), staged.logsDir)
    copyFileIfMissing(path.join(userDataPath, 'cloud-sync-state.json'), staged.syncStatePath)
    for (const parent of [old.rootDir, old.databaseDir]) {
      for (const name of ['q-paste.db.bak', 'q-paste.db.pre-rollback', 'history.db', 'history.bak']) {
        copyFileIfMissing(path.join(parent, name), path.join(staged.backupsDir, name))
      }
    }
    const configPath = [old.configPath, legacyConfigPath, path.join(old.rootDir, 'q-paste-config.json')].find(file => fs.existsSync(file))
    const config = ((configPath && JSON.parse(fs.readFileSync(configPath, 'utf8'))) || {}) as { fileTransferPath?: unknown }
    const olderReceiveDir = typeof config.fileTransferPath === 'string' && path.isAbsolute(config.fileTransferPath.trim())
      ? config.fileTransferPath.trim() : downloadsPath
    writeJsonFile(staged.configPath, { ...config, storagePath: root })
    const source = fs.existsSync(old.dbPath) ? old.dbPath : path.join(old.rootDir, 'q-paste.db')
    if (fs.existsSync(source)) {
      const backup = path.join(staged.backupsDir, '目录升级前.db')
      try {
        writeDatabaseSnapshot(source, backup)
        fs.copyFileSync(backup, staged.dbPath)
      } catch {
        for (const suffix of ['', '-wal', '-shm', '-journal']) {
          copyFileIfMissing(source + suffix, staged.dbPath + suffix)
        }
      }
      if (openHistoryDatabase(staged) === 'damaged') throw new Error('旧数据库无法恢复，原存储和文件已保留')
      fs.writeFileSync(path.join(staged.backupsDir, '原存储位置.txt'), '\uFEFF' + old.rootDir)
    } else {
      openHistoryDatabase(staged)
    }
    copyFileIfMissing(path.join(old.databaseDir, 'pending-inserts.json'), path.join(staged.databaseDir, 'pending-inserts.json'))
    if (fs.existsSync(staged.dbPath)) {
      const db = new NativeDatabase(staged.dbPath)
      try {
        const images = db.prepare("SELECT id, content, created_at FROM items WHERE type = 'image' ORDER BY id")
        db.transaction(() => {
          while (images.step()) {
            const row = images.getAsObject()
            const content = String(row.content)
            const date = String(row.created_at)
            const embedded = decodeHistoryImage(content)
            const referenceInOld = path.isAbsolute(content) && isPathInside(old.imagesDir, content)
              ? 'images/' + path.relative(old.imagesDir, content) : content
            const original = existingImageFile(staged, referenceInOld)
            let reference: string
            if (embedded) {
              reference = writeHistoryImage(staged, embedded.bytes, embedded.extension, date, String(row.id))
            } else if (original && fs.statSync(original).isFile()) {
              reference = imageReference(date, path.extname(original), String(row.id))
              const file = imageFile(staged, reference)!
              fs.mkdirSync(path.dirname(file), { recursive: true })
              fs.copyFileSync(original, file, fs.constants.COPYFILE_EXCL)
            } else continue
            db.run('UPDATE items SET content = :content WHERE id = :id', { ':content': reference, ':id': row.id })
          }
        })
      } finally { db.close() }
    }
    rebaseReceivedFiles(staged, old, target, olderReceiveDir)
    writeStorageGuide(staged)
  }, () => writeStorageRootPointer(pointerPath, root))
  return target
}

/** Rewrite only paths to files that were actually copied. External clipboard files stay linked to their original locations. */
export function rebaseReceivedFiles(staged: StorageLayout, old: StorageLayout, target: StorageLayout, olderReceiveDir?: string): void {
  const rebase = (content: string, preview = ''): string => {
    let files: unknown
    try { files = JSON.parse(content) } catch { return content }
    if (!Array.isArray(files)) return content
    let changed = false
    const updated = files.map(file => {
      if (typeof file !== 'string' || !path.isAbsolute(file)) return file
      let relative: string
      if (isPathInside(old.transfersDir, file)) {
        relative = path.relative(old.transfersDir, file)
      } else if (olderReceiveDir && isPathInside(olderReceiveDir, file) &&
        ['[File] ', '[Video] '].some(label => preview === label + path.basename(file)) &&
        fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
        // Older releases saved to Downloads or a custom path. The history label identifies received files there.
        relative = path.join('旧版接收', path.relative(olderReceiveDir, file))
        copyFileIfMissing(file, path.join(staged.transfersDir, relative))
      } else return file
      if (!fs.existsSync(path.join(staged.transfersDir, relative))) return file
      changed = true
      return path.join(target.transfersDir, relative)
    })
    return changed ? JSON.stringify(updated) : content
  }
  if (fs.existsSync(staged.dbPath)) {
    const db = new NativeDatabase(staged.dbPath)
    try {
      const hasPreview = db.exec('PRAGMA table_info(items)')[0].values.some((column) => column[1] === 'preview')
      const rows = db.prepare(`SELECT id, content${hasPreview ? ', preview' : ''} FROM items WHERE type = 'files'`)
      db.transaction(() => {
        while (rows.step()) {
          const row = rows.getAsObject()
          const content = rebase(String(row.content), String(row.preview ?? ''))
          if (content !== row.content) db.run('UPDATE items SET content = :content WHERE id = :id', { ':content': content, ':id': row.id })
        }
      })
    } finally { db.close() }
  }
  const pending = path.join(staged.databaseDir, 'pending-inserts.json')
  if (fs.existsSync(pending)) {
    const items = JSON.parse(fs.readFileSync(pending, 'utf8')) as Array<{ type: string; content: string; preview?: string }>
    for (const item of items) if (item.type === 'files') item.content = rebase(item.content, item.preview)
    writeJsonFile(pending, items)
  }
}
