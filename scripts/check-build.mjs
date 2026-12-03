// 构建顺序守卫：打包前确认三类产物齐全且引用自洽。
// 单独执行 `vite build` 会清空 dist（连带删除 dist/floral），
// 此时若直接 electron-builder，安装包能打出来但花笺模式会白屏。
// 该脚本把这种静默失败提前为构建失败。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const problems = []

function mustExist(relative) {
  const full = path.join(root, relative)
  if (!fs.existsSync(full)) {
    problems.push(`缺少 ${relative}`)
    return false
  }
  if (fs.statSync(full).size === 0) {
    problems.push(`${relative} 为空文件`)
    return false
  }
  return true
}

// 1. 两个模式的页面入口
mustExist('dist/index.html')
mustExist('dist/floral/index.html')

// 2. 主进程 / preload / 数据库线程
const electronDir = path.join(root, 'dist-electron')
const electronEntries = ['main.js', 'preload.js', 'database-worker.cjs']
for (const entry of electronEntries) mustExist(path.join('dist-electron', entry))

// 3. 主进程产物的相对 require 必须能在同一目录解析（哈希 chunk 不能缺）
if (fs.existsSync(electronDir)) {
  for (const file of fs.readdirSync(electronDir).filter((name) => /\.(?:js|cjs)$/.test(name))) {
    const source = fs.readFileSync(path.join(electronDir, file), 'utf8')
    for (const match of source.matchAll(/require\("\.\/([^"]+)"\)/g)) {
      if (!fs.existsSync(path.join(electronDir, match[1]))) {
        problems.push(`${file} 引用了不存在的模块 ${match[1]}`)
      }
    }
  }
}

// 4. 离线 OCR 资源：主进程 getOcrConfig() 运行时才校验，缺文件只会表现为
//    OCR 功能不可用。这里提前到构建期失败，并与 package.json extraResources
//    的 filter 白名单保持一致。
const ocrFiles = [
  'worker.min.js',
  'chi_sim.traineddata.gz',
  'eng.traineddata.gz',
  'core/tesseract-core-lstm.wasm.js',
  'core/tesseract-core-simd-lstm.wasm.js',
]
for (const file of ocrFiles) mustExist(path.join('build/ocr', file))

if (problems.length) {
  console.error('[check-build] 构建产物不完整：')
  for (const problem of problems) console.error(`  - ${problem}`)
  console.error('[check-build] 先补齐上述产物/资源；页面与主进程产物由 `pnpm build:app` 按顺序生成，不要单独跑 `vite build` 后直接打包。')
  process.exit(1)
}

console.log('[check-build] 产物校验通过：dist、dist/floral、dist-electron、build/ocr')
