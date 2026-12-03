// 清理构建中间产物。
// dist-electron 必须整体删除：主进程与 database-worker 共享的 chunk 名带内容哈希，
// 增量构建会在 outDir 留下旧哈希文件（例如 history-write-XXXX.js），
// 而 electron-builder 的 files 会把这些残留一并打进 app.asar。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const targets = ['dist', 'dist-electron']

for (const target of targets) {
  const full = path.join(root, target)
  fs.rmSync(full, { recursive: true, force: true })
  console.log(`[clean] removed ${target}`)
}
