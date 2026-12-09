import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { htmlToText } from './history-write'
import type { NativeDatabase } from './native-database'
import type { StorageLayout } from './storage-layout'

const datePattern = '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
const archiveDate = (prefix: string) =>
  `CASE WHEN substr(${prefix}created_at, 1, 10) GLOB '${datePattern}' THEN substr(${prefix}created_at, 1, 10) ELSE '日期不详' END`
const visibleText = (prefix: string) =>
  `${prefix}type IN ('text', 'url', 'html') AND COALESCE(${prefix}is_sensitive, 0) = 0`
const mark = (row: string) => `
  INSERT INTO text_archive_pending(day, revision)
  SELECT ${archiveDate(row)}, 1 WHERE ${visibleText(row)}
  ON CONFLICT(day) DO UPDATE SET revision = revision + 1;
`

export function prepareTextArchive(db: NativeDatabase): void {
  const alreadyInstalled = db.exec("SELECT name FROM sqlite_master WHERE name = 'text_archive_pending'")[0].values.length > 0
  db.run(`
    CREATE TABLE IF NOT EXISTS text_archive_pending (day TEXT PRIMARY KEY, revision INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS text_archive_insert AFTER INSERT ON items BEGIN ${mark('new.')} END;
    CREATE TRIGGER IF NOT EXISTS text_archive_update AFTER UPDATE OF content, created_at, type, is_sensitive ON items
      BEGIN ${mark('old.')} ${mark('new.')} END;
    CREATE TRIGGER IF NOT EXISTS text_archive_delete AFTER DELETE ON items BEGIN ${mark('old.')} END;
  `)
  if (!alreadyInstalled) db.run(`
    INSERT INTO text_archive_pending
      SELECT DISTINCT ${archiveDate('')}, 1 FROM items WHERE ${visibleText('')}
  `)
}

export function isStoredTextReference(content: string): boolean {
  return /^texts\/txt_\d+_[\da-f-]+\.txt$/i.test(content)
}

/** Rebuild complete days from SQLite. A newer change invalidates any in-flight export of that day. */
export function refreshTextArchive(db: NativeDatabase, layout: StorageLayout, itemId?: number): boolean {
  const pending = db.prepare(itemId === undefined
    ? 'SELECT day, revision FROM text_archive_pending ORDER BY day DESC LIMIT 9'
    : `SELECT day, revision FROM text_archive_pending WHERE day = (SELECT ${archiveDate('')} FROM items WHERE id = :id)`)
  if (itemId !== undefined) pending.bind({ ':id': itemId })
  for (let index = 0; index < 8 && pending.step(); index++) {
    const change = pending.getAsObject()
    const day = String(change.day)
    const dated = /^\d{4}-\d{2}-\d{2}$/.test(day)
    const folder = dated ? path.join(layout.messagesDir, day.slice(0, 4), day.slice(5, 7)) : layout.messagesDir
    const file = path.join(folder, dated ? `${day}.txt` : '日期不详.txt')
    const rows = db.prepare(`SELECT id, type, content, created_at FROM items WHERE ${visibleText('')} AND
      ${dated ? 'created_at >= :day AND created_at < :end' : `${archiveDate('')} = :day`}
      ORDER BY created_at, id`)
    rows.bind(dated ? { ':day': day, ':end': day + '\uffff' } : { ':day': '日期不详' })
    const temp = `${file}.${randomUUID()}.tmp`
    let descriptor: number | undefined
    try {
      while (rows.step()) {
        const row = rows.getAsObject()
        let content = String(row.content ?? '')
        if (isStoredTextReference(content)) {
          const stored = path.join(layout.textsDir, path.basename(content))
          // The archive must still show other messages from a day with an already damaged reference.
          try { content = fs.readFileSync(stored, 'utf8') }
          catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
            content = '（原文文件缺失，请在 Q-Paste 中检查此记录）'
          }
        }
        if (row.type === 'html') content = htmlToText(content)
        if (descriptor === undefined) {
          fs.mkdirSync(folder, { recursive: true })
          descriptor = fs.openSync(temp, 'wx')
          fs.writeFileSync(descriptor, `\uFEFF${day} · Q-Paste 文字消息\r\n\r\n`, 'utf8')
        }
        fs.writeFileSync(descriptor, `【${row.created_at}】\r\n${content.replace(/\r?\n/g, '\r\n')}\r\n\r\n`, 'utf8')
      }
      if (descriptor !== undefined) {
        fs.closeSync(descriptor)
        descriptor = undefined
      }
      db.transaction(() => {
        const check = db.prepare('SELECT revision FROM text_archive_pending WHERE day = :day')
        check.bind({ ':day': day })
        if (!check.step() || check.getAsObject().revision !== change.revision) return
        if (fs.existsSync(temp)) fs.renameSync(temp, file)
        else fs.rmSync(file, { force: true })
        db.run('DELETE FROM text_archive_pending WHERE day = :day', { ':day': day })
      })
    } finally {
      if (descriptor !== undefined) fs.closeSync(descriptor)
      fs.rmSync(temp, { force: true })
    }
  }
  return pending.step()
}
