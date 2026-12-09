import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { getStorageLayout } from '../src/main/storage-layout'
import { prepareReadableStorage, readStorageRootPointer, stageStorageMigration, writeStorageRootPointer } from '../src/main/storage-migration'
import { NativeDatabase } from '../src/main/native-database'

const roots: string[] = []
function tempRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'q-paste-storage-'))
  roots.push(root)
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('旧版存储迁移', () => {
  it('迁移无指针的平面旧库、已知下载文件、日志和同步状态', async () => {
    const sandbox = tempRoot()
    const legacyRoot = path.join(sandbox, 'legacy')
    const legacyUserData = path.join(sandbox, 'user-data')
    const downloadsPath = path.join(sandbox, 'Downloads')
    fs.mkdirSync(path.join(legacyRoot, 'images'), { recursive: true })
    fs.mkdirSync(path.join(legacyUserData, 'logs'), { recursive: true })
    fs.mkdirSync(downloadsPath)
    const receivePath = path.join(downloadsPath, 'phone.pdf')
    fs.writeFileSync(receivePath, 'received')
    fs.writeFileSync(path.join(downloadsPath, 'personal.txt'), 'unrelated')
    const source = new NativeDatabase(path.join(legacyRoot, 'q-paste.db'))
    source.run('CREATE TABLE items (id INTEGER PRIMARY KEY, type TEXT, content TEXT, preview TEXT, created_at TEXT)')
    source.run("INSERT INTO items VALUES (1, 'files', :content, '[File] phone.pdf', '2023-03-05 12:31:00')",
      { ':content': JSON.stringify([receivePath]) })
    source.close()
    fs.writeFileSync(path.join(legacyRoot, 'images', 'a.png'), 'image')
    const legacyConfigPath = path.join(legacyUserData, 'q-paste-config.json')
    fs.writeFileSync(legacyConfigPath, JSON.stringify({ storagePath: legacyRoot }))
    fs.writeFileSync(path.join(legacyUserData, 'logs', 'main.log'), 'log')
    fs.writeFileSync(path.join(legacyUserData, 'cloud-sync-state.json'), '{"cursor":1}')

    const pointerPath = path.join(legacyUserData, 'pointer.json')
    const layout = await prepareReadableStorage({ userDataPath: legacyUserData, legacyConfigPath, pointerPath, downloadsPath })

    expect(fs.readFileSync(path.join(layout.legacyImagesDir, 'a.png'), 'utf8')).toBe('image')
    expect(fs.readFileSync(layout.configPath, 'utf8')).toContain('storagePath')
    expect(fs.readFileSync(path.join(layout.logsDir, 'main.log'), 'utf8')).toBe('log')
    expect(fs.readFileSync(layout.syncStatePath, 'utf8')).toContain('cursor')
    expect(fs.existsSync(path.join(legacyRoot, 'q-paste.db'))).toBe(true)
    expect(fs.existsSync(path.join(legacyRoot, 'images', 'a.png'))).toBe(true)
    const received = path.join(layout.transfersDir, '旧版接收', 'phone.pdf')
    expect(fs.readFileSync(received, 'utf8')).toBe('received')
    expect(fs.readdirSync(path.dirname(received))).toEqual(['phone.pdf'])
    expect(fs.readFileSync(receivePath, 'utf8')).toBe('received')
    const migrated = new NativeDatabase(layout.dbPath, true)
    try { expect(migrated.exec('SELECT content FROM items')[0].values).toEqual([[JSON.stringify([received])]]) }
    finally { migrated.close() }
  })

  it('无法迁移时保留旧指针、损坏数据库与文件', async () => {
    const userDataPath = tempRoot()
    const old = getStorageLayout(userDataPath, true)
    fs.mkdirSync(old.databaseDir)
    fs.mkdirSync(old.transfersDir)
    fs.writeFileSync(old.dbPath, 'invalid SQLite database')
    fs.writeFileSync(path.join(old.transfersDir, '20.webp'), 'original')
    const pointerPath = path.join(userDataPath, 'pointer.json')
    writeStorageRootPointer(pointerPath, userDataPath)
    await expect(prepareReadableStorage({ userDataPath, pointerPath, legacyConfigPath: old.configPath })).rejects.toThrow()
    expect(readStorageRootPointer(pointerPath)).toBe(userDataPath)
    expect(fs.readFileSync(old.dbPath, 'utf8')).toBe('invalid SQLite database')
    expect(fs.readFileSync(path.join(old.transfersDir, '20.webp'), 'utf8')).toBe('original')
  })

  it('只读取有效的绝对路径指针并以原子方式保存', () => {
    const sandbox = tempRoot()
    const root = path.join(sandbox, 'root')
    const pointer = path.join(sandbox, 'q-paste-storage-root.json')
    fs.mkdirSync(root)

    writeStorageRootPointer(pointer, root)
    expect(readStorageRootPointer(pointer)).toBe(root)
    fs.writeFileSync(pointer, '{"rootPath":"relative"}')
    expect(readStorageRootPointer(pointer)).toBeNull()
  })

  it('removes an unpublished layout on failure and leaves other files alone', async () => {
    const layout = getStorageLayout(tempRoot())
    fs.writeFileSync(path.join(layout.rootDir, 'keep.txt'), 'original')
    const prepare = async (stage: ReturnType<typeof getStorageLayout>) => { fs.writeFileSync(stage.dbPath, 'new') }
    await expect(stageStorageMigration(layout, prepare, () => { throw new Error('pointer failed') })).rejects.toThrow('pointer failed')
    expect(fs.readdirSync(layout.rootDir)).toEqual(['keep.txt'])
    await stageStorageMigration(layout, prepare, () => expect(fs.readFileSync(layout.dbPath, 'utf8')).toBe('new'))
    expect(fs.readFileSync(path.join(layout.rootDir, 'keep.txt'), 'utf8')).toBe('original')
  })
})
