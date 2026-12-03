// 唯一构建入口：clean → 主类型检查 → 主渲染层 → 花笺类型检查 → 花笺页面 → 产物校验 →（可选）打安装包。
// 存在的意义是消除“先 vite build 再 build:floral”的顺序陷阱：
// 根 vite build 会清空 dist，花笺必须在其后构建，任何环节失败都立即停止。
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = new Set(process.argv.slice(2))
const pkg = args.has('--package')
const win = args.has('--win')
const web = args.has('--web')

const node = process.execPath
const steps = [
  ['清理 dist / dist-electron', [node, ['scripts/clean.mjs']]],
  ['主进程与渲染层类型检查', [node, ['node_modules/typescript/bin/tsc']]],
  ['构建渲染层与主进程', [node, ['node_modules/vite/bin/vite.js', 'build']]],
  ['花笺类型检查', [node, ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'vendor/floral-notepaper/tsconfig.json']]],
  ['构建花笺页面', [node, ['node_modules/vite/bin/vite.js', 'build', '--config', 'vendor/floral-notepaper/vite.config.ts']]],
  ['校验构建产物', [node, ['scripts/check-build.mjs']]],
]

for (const [label, [command, commandArgs]] of steps) {
  console.log(`\n[build] ${label}`)
  const result = spawnSync(command, commandArgs, { cwd: root, stdio: 'inherit' })
  if (result.status !== 0) {
    console.error(`\n[build] 失败：${label}`)
    process.exit(result.status ?? 1)
  }
}

if (pkg) {
  const packageArgs = ['node_modules/electron-builder/cli.js']
  if (win) packageArgs.push('--win')
  if (web) packageArgs.push('--win', 'nsis-web', '--x64', '--publish', 'never', '--config.directories.output=release/web-installer')
  console.log('\n[build] 生成安装包')
  const result = spawnSync(node, packageArgs, { cwd: root, stdio: 'inherit' })
  if (result.status !== 0) {
    console.error('\n[build] 失败：electron-builder')
    process.exit(result.status ?? 1)
  }
}

console.log('\n[build] 完成')
