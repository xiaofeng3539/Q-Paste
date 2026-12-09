import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { isPathInside, type StorageLayout } from './storage-layout'

export function imageReference(createdAt: string, extension: string, id = randomUUID().toString()): string {
  const stamp = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(createdAt)
  const date = stamp ? `${stamp[1]}-${stamp[2]}-${stamp[3]}` : '日期不详'
  const time = stamp?.[4] ? `_${stamp[4]}-${stamp[5]}-${stamp[6] ?? '00'}` : ''
  const folder = stamp ? `${stamp[1]}/${stamp[2]}` : '日期不详'
  return `images/${folder}/${date}${time}_QP-${id}${extension}`
}

export function isManagedHistoryImage(name: string): boolean {
  return /^(?:\d{4}-\d{2}-\d{2}(?:_\d{2}-\d{2}-\d{2})?|日期不详)_QP-(?:\d+|[a-f0-9-]{36}|[a-f0-9]{64})\.[a-z0-9]+$/i.test(name)
}

export function imageFile(layout: StorageLayout, reference: string): string | null {
  if (!reference || reference.startsWith('data:')) return null
  const relative = reference.replace(/\\/g, '/').replace(/^images\//, '')
  const target = path.resolve(layout.imagesDir, relative)
  return isPathInside(layout.imagesDir, target) ? target : null
}

export function existingImageFile(layout: StorageLayout, reference: string): string | null {
  const file = imageFile(layout, reference)
  if (!file) return null
  if (fs.existsSync(file)) return file
  const legacy = path.join(layout.legacyImagesDir, path.relative(layout.imagesDir, file))
  return fs.existsSync(legacy) ? legacy : null
}

export function decodeHistoryImage(content: string): { bytes: Buffer; extension: string } | null {
  const match = /^data:image\/([a-z0-9][a-z0-9.+-]*);base64,([a-z0-9+/]+={0,2})$/i.exec(content)
  if (!match) return null
  const format = match[1].toLowerCase()
  const extension = format === 'jpeg' ? 'jpg' : format === 'svg+xml' ? 'svg' : format.replace(/^x-/, '')
  if (!/^[a-z0-9]{1,16}$/.test(extension)) return null
  return { bytes: Buffer.from(match[2], 'base64'), extension: '.' + extension }
}

export function writeHistoryImage(layout: StorageLayout, bytes: Buffer, extension: string, createdAt: string, id?: string): string {
  const reference = imageReference(createdAt, extension, id)
  const file = imageFile(layout, reference)!
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    fs.writeFileSync(temp, bytes, { flag: 'wx', flush: true })
    fs.renameSync(temp, file)
  } finally {
    fs.rmSync(temp, { force: true })
  }
  return reference
}
