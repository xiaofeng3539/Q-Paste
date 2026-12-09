import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { NativeDatabase } from '../src/main/native-database'
import { prepareReadableStorage, writeStorageRootPointer, readStorageRootPointer } from '../src/main/storage-migration'
import { ensureStorageLayout, getStorageLayout } from '../src/main/storage-layout'
import { prepareTextArchive, refreshTextArchive } from '../src/main/text-archive'
import { runDatabaseTask } from '../src/main/database-tasks'
import { reserveImagePath } from '../electron/file-transfer/ordered-images'

const roots: string[] = []
function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qpaste-readable-'))
  roots.push(root)
  return root
}
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('可读存储', () => {
  it('快照包含 WAL 数据，保留源文件并更新旧图片和接收文件引用', async () => {
    const userDataPath = sandbox()
    const pointerPath = path.join(userDataPath, 'pointer.json')
    const legacyConfigPath = path.join(userDataPath, 'q-paste-config.json')
    for (const dir of ['database', 'images', 'transfers', 'config']) fs.mkdirSync(path.join(userDataPath, dir))
    const sourceDb = path.join(userDataPath, 'database', 'q-paste.db')
    const file = path.join(userDataPath, 'transfers', '20.webp')
    fs.writeFileSync(file, 'received bytes')
    fs.writeFileSync(path.join(userDataPath, 'images', 'old.webp'), 'original image')
    fs.writeFileSync(path.join(userDataPath, 'unknown.txt'), 'keep me')
    fs.writeFileSync(path.join(userDataPath, 'config', 'q-paste-config.json'), '{"fileTransferImageSequence":20}')
    writeStorageRootPointer(pointerPath, userDataPath)
    const db = new NativeDatabase(sourceDb)
    try {
      db.run('CREATE TABLE items (id INTEGER PRIMARY KEY, type TEXT, content TEXT, created_at TEXT)')
      db.run("INSERT INTO items VALUES (1, 'image', 'images/old.webp', '2023-08-21 09:05:00')")
      db.run("INSERT INTO items VALUES (2, 'files', :content, '2023-08-21 09:05:01')", { ':content': JSON.stringify([file]) })
      const options = { userDataPath, pointerPath, legacyConfigPath }
      const layout = await prepareReadableStorage(options)
      expect(path.basename(layout.imagesDir)).toBe('02 图片消息')
      expect(readStorageRootPointer(pointerPath)).toBe(layout.rootDir)
      expect((await prepareReadableStorage(options)).rootDir).toBe(layout.rootDir)
      expect(fs.readFileSync(file, 'utf8')).toBe('received bytes')
      expect(fs.readFileSync(path.join(layout.transfersDir, '20.webp'), 'utf8')).toBe('received bytes')
      expect(fs.readFileSync(path.join(layout.imagesDir, '2023', '08', '2023-08-21_09-05-00_QP-1.webp'), 'utf8')).toBe('original image')
      expect(fs.existsSync(path.join(layout.backupsDir, '目录升级前.db'))).toBe(true)
      expect(fs.readFileSync(path.join(layout.configDir, 'q-paste-config.json'), 'utf8')).toContain('20')
      const reader = new NativeDatabase(layout.dbPath, true)
      try {
        expect(reader.exec('SELECT content FROM items ORDER BY id')[0].values).toEqual([
          ['images/2023/08/2023-08-21_09-05-00_QP-1.webp'], [JSON.stringify([path.join(layout.transfersDir, '20.webp')])],
        ])
      } finally { reader.close() }
      expect(runDatabaseTask({ kind: 'content', layout, id: 1 })).toBe('data:image/webp;base64,' + Buffer.from('original image').toString('base64'))
      let sequence = JSON.parse(fs.readFileSync(layout.configPath, 'utf8')).fileTransferImageSequence as number
      const next = reserveImagePath(layout.transfersDir, { read: () => sequence, persist: value => { sequence = value } }, 'phone.png')
      expect(next).toBe(path.join(layout.transfersDir, '21.png'))
      expect(db.exec('SELECT content FROM items WHERE id=1')[0].values).toEqual([['images/old.webp']])
      expect(fs.readFileSync(path.join(userDataPath, 'unknown.txt'), 'utf8')).toBe('keep me')
    } finally { db.close() }
  })

  it('回填可搜索 TXT，更新旧日期且排除金库内容', () => {
    const layout = getStorageLayout(sandbox())
    ensureStorageLayout(layout)
    const db = new NativeDatabase(layout.dbPath)
    try {
      db.run('CREATE TABLE items (id INTEGER PRIMARY KEY, type TEXT, content TEXT, created_at TEXT, is_sensitive INTEGER DEFAULT 0)')
      const long = 'texts/txt_123_01234567-89ab-cdef.txt'
      fs.writeFileSync(path.join(layout.textsDir, path.basename(long)), '全文关键词')
      db.run("INSERT INTO items VALUES (1,'text',:content,'2024-03-02 12:30:00',0)", { ':content': long })
      db.run("INSERT INTO items VALUES (2,'text','秘密','2024-03-02 12:31:00',1)")
      prepareTextArchive(db)
      refreshTextArchive(db, layout)
      const day = path.join(layout.messagesDir, '2024', '03', '2024-03-02.txt')
      expect(fs.readFileSync(day, 'utf8')).toMatch(/^\uFEFF[\s\S]*12:30:00[\s\S]*全文关键词/)
      expect(fs.readFileSync(day, 'utf8')).not.toContain('秘密')
      db.run("UPDATE items SET created_at = '2024-03-03 12:30:00', content = '已编辑' WHERE id = 1")
      refreshTextArchive(db, layout)
      expect(fs.existsSync(day)).toBe(false)
      const next = path.join(layout.messagesDir, '2024', '03', '2024-03-03.txt')
      expect(fs.readFileSync(next, 'utf8')).toContain('已编辑')
      db.run('UPDATE items SET is_sensitive = 1 WHERE id = 1')
      refreshTextArchive(db, layout)
      expect(fs.existsSync(next)).toBe(false)
    } finally { db.close() }
  })
})
