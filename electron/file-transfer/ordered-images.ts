import fs from 'node:fs'
import path from 'node:path'

export interface ImageSequence {
  read(): number
  persist(value: number): void
}

const imageExtensions = /\.(?:avif|bmp|gif|hei[cf]|ico|jpe?g|jxl|png|svg|tiff?|webp)$/i
const mimeExtensions: Record<string, string> = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
  'image/gif': '.gif', 'image/heic': '.heic', 'image/heif': '.heif',
  'image/avif': '.avif', 'image/tiff': '.tiff', 'image/svg+xml': '.svg',
}
const numericFileName = /^(\d+)(?:\.[^.]+)?$/

export function reserveImagePath(
  dir: string, sequence: ImageSequence, fileName: string, contentType = '',
): string | undefined {
  if (!contentType.startsWith('image/') && !imageExtensions.test(fileName)) return
  const originalExt = path.extname(fileName)
  const extension = /^\.[a-z0-9]{1,16}$/i.test(originalExt) ? originalExt : (mimeExtensions[contentType] ?? '')
  fs.mkdirSync(dir, { recursive: true })
  let highest = sequence.read()
  for (const name of fs.readdirSync(dir)) {
    const match = numericFileName.exec(name)
    if (match) highest = Math.max(highest, Number(match[1]))
  }
  const number = highest + 1
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('Invalid image sequence')
  sequence.persist(number)
  return path.join(dir, `${number}${extension}`)
}

let moveWithoutReplace: ((source: string, target: string, flags: number) => number) | undefined

async function publishOnSameVolume(source: string, target: string): Promise<void> {
  try {
    await fs.promises.link(source, target)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (process.platform !== 'win32' || !['EPERM', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP'].includes(code ?? '')) throw error
    // Volumes such as exFAT cannot create hard links. Zero flags forbid replacing a target or copying across volumes.
    const koffi = require('koffi') as typeof import('koffi')
    moveWithoutReplace ??= koffi.load('kernel32.dll').func('int __stdcall MoveFileExW(str16 source, str16 target, uint32_t flags)')
    if (!moveWithoutReplace(source, target, 0)) throw error
  }
}

export async function publishNumberedImage(tempPath: string, target: string): Promise<void> {
  const number = Number(path.parse(target).name)
  const entries = await fs.promises.readdir(path.dirname(target))
  if (entries.some(name => Number(numericFileName.exec(name)?.[1]) === number)) {
    throw new Error('Image sequence already exists in the destination folder')
  }
  try {
    await publishOnSameVolume(tempPath, target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
    // Copy outside the destination folder before publishing on the destination volume.
    const stage = await fs.promises.mkdtemp(path.join(path.dirname(path.dirname(target)), '.qpaste-image-'))
    const stagedFile = path.join(stage, 'image')
    try {
      await fs.promises.copyFile(tempPath, stagedFile)
      await publishOnSameVolume(stagedFile, target)
    } finally {
      await fs.promises.rm(stage, { recursive: true, force: true }).catch(console.warn)
    }
  }
  await fs.promises.rm(tempPath, { force: true }).catch(console.warn)
}
