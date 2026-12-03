// 运行时回归测试入口：自动收集 tests/*.test.cjs（除安装包检查外）。
// 显式列文件名容易漏，新加的 .cjs 运行时测试只要放在 tests/ 下就会被执行。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testsDir = path.join(root, 'tests')
// installer-packaging.test.cjs 依赖 release/win-unpacked，只能在打包后运行。
const EXCLUDED = new Set(['installer-packaging.test.cjs'])

const files = fs.readdirSync(testsDir)
  .filter((name) => name.endsWith('.test.cjs') && !EXCLUDED.has(name))
  .sort()

if (!files.length) {
  console.error('[test-runtime] tests/ 下没有可执行的 .test.cjs 运行时测试')
  process.exit(1)
}

console.log(`[test-runtime] 执行 ${files.length} 个运行时测试（串行，避免单实例锁与端口冲突）：\n${files.map((f) => `  - ${f}`).join('\n')}`)
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...files.map((f) => path.join('tests', f))], {
  cwd: root,
  stdio: 'inherit',
})
process.exit(result.status ?? 1)
