// 鼠标侧键（后退）不应把花笺窗口退回 Q-Paste 主界面。
// Build first, then: node --test tests/back-navigation-runtime.test.cjs
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')

if (!process.versions.electron) {
  const { test } = require('node:test')
  test('花笺图片预览的侧键返回停在上一级', { timeout: 90000 }, () => {
    const output = fs.mkdtempSync(path.join(os.tmpdir(), 'qpaste-back-nav-'))
    const env = { ...process.env, QPASTE_BACKNAV_OUTPUT: output }
    delete env.ELECTRON_RUN_AS_NODE
    const run = require('node:child_process').spawnSync(require('electron'), [__filename], {
      env, encoding: 'utf8', windowsHide: true, timeout: 85000,
    })
    assert.equal(run.status, 0, `${run.error || ''}\n${run.stdout}\n${run.stderr}`)
  })
} else {
  const { app, BrowserWindow, ipcMain, screen } = require('electron')
  const workspace = path.resolve(__dirname, '..')
  const root = process.env.QPASTE_SMOKE_APP_ROOT || workspace
  const output = process.env.QPASTE_BACKNAV_OUTPUT
  app.setPath('userData', path.join(output, 'profile'))
  app.getAppPath = () => root
  const getPath = app.getPath.bind(app)
  app.getPath = (key) => (key === 'documents' ? output : getPath(key))
  app.setLoginItemSettings = () => {}
  const Module = require('node:module'), load = Module._load
  Module._load = function (id) {
    const result = load.apply(this, arguments)
    return id === 'sql.js'
      ? (options) => result({ ...options, locateFile: (file) => path.join(workspace, 'node_modules/sql.js/dist', file) })
      : result
  }
  const handlers = new Map(), handleOriginal = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (name, fn) => { handlers.set(name, fn); handleOriginal(name, fn) }
  require(path.join(root, 'dist-electron/main.js'))

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  async function until(read, label = 'condition', attempts = 150) {
    for (let i = 0; i < attempts; i++) {
      const value = await Promise.resolve().then(read).catch(() => undefined)
      if (value) return value
      await sleep(100)
    }
    throw new Error(`Timed out waiting for ${label}`)
  }

  app.whenReady().then(async () => {
    try {
      const win = await until(() => BrowserWindow.getAllWindows()[0], 'main window')
      await until(() => !win.webContents.isLoading(), 'first load')
      win.show(); win.focus()
      await sleep(300)

      // 1. 切到花笺（同一个窗口 loadFile 重载，历史里会留下 Q-Paste 页面）
      await handlers.get('app:switch-mode')({ sender: win.webContents }, 'floral')
      await until(() => win.webContents.getURL().includes('/dist/floral/'), 'floral page')
      await until(() => !win.webContents.isLoading(), 'floral load')
      await sleep(600)
      assert.equal(win.webContents.navigationHistory.canGoBack(), false, '模式切换后不应保留可后退的历史')

      const notepadPath = path.join(output, 'probe.png')
      fs.writeFileSync(notepadPath, Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'))

      const invoke = (command, payload) =>
        win.webContents.executeJavaScript(`window.electronAPI.floralInvoke(${JSON.stringify(command)}, ${JSON.stringify(payload)})`)
      const note = await invoke('notes_create', { request: { title: '侧键返回验证', content: '# 侧键返回验证' } })
      const imagePath = await invoke('images_save_from_path', { noteId: note.id, filePath: notepadPath })
      await invoke('notes_update', { id: note.id, request: { title: '侧键返回验证', content: `# 侧键返回验证\n\n![](${imagePath})` } })
      await sleep(800)

      // 2. 打开笔记 → 预览 → 双击图片放大
      await until(() => win.webContents.executeJavaScript(
        `Boolean(document.querySelector('[data-note-id=' + JSON.stringify(${JSON.stringify(note.id)}) + ']'))`), 'note list item')
      await win.webContents.executeJavaScript(`document.querySelector('[data-note-id=' + JSON.stringify(${JSON.stringify(note.id)}) + ']').click()`)
      await sleep(500)
      await win.webContents.executeJavaScript(`(() => {
        const tab = [...document.querySelectorAll('button')].find((el) => /预览|Preview/.test(el.textContent || ''))
        tab?.click()
      })()`)
      await until(() => win.webContents.executeJavaScript(
        `Boolean(document.querySelector('.markdown-selectable img'))`), 'markdown image')
      await win.webContents.executeJavaScript(`(() => {
        const img = document.querySelector('.markdown-selectable img')
        img.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
      })()`)
      await until(() => win.webContents.executeJavaScript(`Boolean(document.querySelector('dialog[open]'))`), 'image viewer dialog')
      const urlBefore = win.webContents.getURL()

      // 3. 模拟鼠标侧键：WM_APPCOMMAND / APPCOMMAND_BROWSER_BACKWARD
      const user32 = require('koffi').load('user32.dll')
      const send = user32.func('intptr_t __stdcall SendMessageW(uintptr_t hWnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)')
      const handle = win.getNativeWindowHandle().readBigUInt64LE()
      const pressBack = () => {
        send(handle, 0x0319, handle, 1 << 16)
      }
      // 渲染层收到的后退事件计数，用于区分“被拦截”和“根本没触发”
      await win.webContents.executeJavaScript(`(() => {
        window.__qpBack = 0
        window.electronAPI.floralListen('back', () => { window.__qpBack += 1 })
      })()`)
      pressBack()
      await sleep(600)

      assert.equal(win.webContents.getURL(), urlBefore, '侧键不应把花笺窗口导航回 Q-Paste 主界面')
      assert.equal(await win.webContents.executeJavaScript(`document.readyState`), 'complete', '页面不应被重新加载')
      const backHits = await win.webContents.executeJavaScript(`window.__qpBack`)
      assert.ok(backHits >= 1, `渲染层应收到后退事件，实际 ${backHits}`)

      // 4. 放大预览应关闭，回到图片所在的笔记
      await until(() => win.webContents.executeJavaScript(`!document.querySelector('dialog[open]')`), 'image viewer closed')
      assert.match(win.webContents.getURL(), /\/dist\/floral\/index\.html/, '关闭预览后仍应停留在花笺')
      assert.equal(win.webContents.navigationHistory.canGoBack(), false, '返回后仍不应积累跨模式历史')

      // 花笺层级返回：设置面板、关于面板、根视图无操作
      await win.webContents.executeJavaScript(`document.querySelector('button[title="设置"]').click()`)
      await until(() => win.webContents.executeJavaScript(`Boolean(document.querySelector('button[title="关闭设置"]'))`), 'floral settings open')
      await sleep(250)
      pressBack()
      await until(() => win.webContents.executeJavaScript(`!document.querySelector('button[title="关闭设置"]')`), 'floral settings closed by side button')

      await win.webContents.executeJavaScript(`document.querySelector('button[title="关于"]').click()`)
      await until(() => win.webContents.executeJavaScript(`Boolean(document.querySelector('button[title="关闭关于"]'))`), 'floral about open')
      await sleep(250)
      await win.webContents.executeJavaScript(`window.dispatchEvent(new MouseEvent('mouseup', { button: 3, bubbles: true, cancelable: true }))`)
      await until(() => win.webContents.executeJavaScript(`!document.querySelector('button[title="关闭关于"]')`), 'floral about closed by DOM mouseup button 3')

      await sleep(250)
      pressBack()
      await sleep(300)
      assert.match(win.webContents.getURL(), /\/dist\/floral\/index\.html/, '花笺根视图按侧键应安全停留')
      assert.equal(win.isVisible(), true)

      // 5. 再次切换模式后侧键依然不会穿越回主界面，并验证 Q-Paste 分层返回、跨来源去重与根边界
      await handlers.get('app:switch-mode')({ sender: win.webContents }, 'clipboard')
      await until(() => win.webContents.getURL().includes('/dist/index.html'), 'clipboard page')
      await until(() => !win.webContents.isLoading(), 'clipboard load')
      await sleep(400)
      assert.equal(win.webContents.navigationHistory.canGoBack(), false, '切回主界面后历史同样应为空')

      // Q-Paste 设置 -> 快捷键录制 -> 侧键取消录制但停留设置 -> 再按侧键返回主视图
      await until(() => win.webContents.executeJavaScript(`Boolean(document.querySelector('button[title="设置"]'))`), 'qpaste settings button')
      await win.webContents.executeJavaScript(`document.querySelector('button[title="设置"]').click()`)
      await until(() => win.webContents.executeJavaScript(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent?.trim() === '快捷键'))`), 'qpaste shortcuts tab')
      await win.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find(b => b.textContent?.trim() === '快捷键').click()`)
      await until(() => win.webContents.executeJavaScript(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Alt+Space'))`), 'global shortcut record button')
      await win.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Alt+Space').click()`)
      await until(() => win.webContents.executeJavaScript(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent?.trim() === '...'))`), 'shortcut recording active')
      await sleep(250)
      pressBack()
      await until(() => win.webContents.executeJavaScript(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Alt+Space'))`), 'shortcut recording cancelled')
      assert.ok(await win.webContents.executeJavaScript(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent?.trim() === '通用'))`), '取消录制应停留在设置页')

      await sleep(250)
      pressBack()
      await until(() => win.webContents.executeJavaScript(`Boolean(document.querySelector('button[title="设置"]') && document.querySelector('input[placeholder="搜索..."]'))`), 'settings exited to main view')

      // 金库 + 搜索：同一物理侧键同时产生 DOM mouseup(button=3) 与 IPC app-command 时，跨来源去重仅退一步（清搜索，不退金库）
      await win.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find(b => b.textContent?.includes('金库常备')).click()`)
      await until(() => win.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find(b => b.textContent?.includes('金库常备'))?.className.includes('text-amber')`), 'vault active')
      await win.webContents.executeJavaScript(`(() => {
        const input = document.querySelector('input[placeholder="搜索..."]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'test');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`)
      await until(() => win.webContents.executeJavaScript(`document.querySelector('input[placeholder="搜索..."]')?.value === 'test'`), 'search query set')
      await sleep(250)
      await win.webContents.executeJavaScript(`window.dispatchEvent(new MouseEvent('mouseup', { button: 3, bubbles: true, cancelable: true }))`)
      pressBack()
      await until(() => win.webContents.executeJavaScript(`document.querySelector('input[placeholder="搜索..."]')?.value === ''`), 'search cleared by deduped side button')
      assert.equal(await win.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find(b => b.textContent?.includes('金库常备'))?.className.includes('text-amber')`), true, '单次按键跨来源去重不能一次连续退回两层')

      // 再次按侧键从金库退回历史记录
      await sleep(250)
      pressBack()
      await until(() => win.webContents.executeJavaScript(`![...document.querySelectorAll('button')].find(b => b.textContent?.includes('金库常备'))?.className.includes('text-amber')`), 'vault exited back to history')

      // 根视图再按侧键安全停留
      await sleep(250)
      pressBack()
      await sleep(300)
      assert.match(win.webContents.getURL(), /\/dist\/index\.html$/, '主界面按侧键不应发生页面跳转')
      assert.equal(win.isVisible(), true)
      assert.equal(win.webContents.navigationHistory.canGoBack(), false)

      fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, backHits }))
      const remaining = BrowserWindow.getAllWindows()
      for (const window of remaining) window.destroy()
      app.exit(0)
    } catch (error) {
      fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: false, error: String(error && error.stack || error) }))
      console.error(error)
      app.exit(1)
    }
  })
}
