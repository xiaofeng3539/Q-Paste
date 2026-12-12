// Build first: node --test tests/file-transfer-history-runtime.test.cjs
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')

if (!process.versions.electron) {
  require('node:test').test('双端独立清除聊天记录，手机快捷方式打开电脑传输页', { timeout: 60000 }, () => {
    const output = fs.mkdtempSync(path.join(os.tmpdir(), 'qpaste-chat-history-'))
    const env = { ...process.env, QPASTE_HISTORY_OUTPUT: output }
    delete env.ELECTRON_RUN_AS_NODE
    const run = require('node:child_process').spawnSync(require('electron'), [__filename], {
      env, encoding: 'utf8', windowsHide: true, timeout: 55000,
    })
    assert.equal(run.status, 0, `${run.error || ''}\n${run.stdout}\n${run.stderr}`)
    console.log(run.stdout.split('\n').filter(line => line.startsWith('LAN HTTP verified:')).join('\n'))
    assert.equal(JSON.parse(fs.readFileSync(path.join(output, 'result.json'))).passed, true)
    if (process.platform === 'win32') {
      const restart = require('node:child_process').spawnSync(require('electron'), [__filename], {
        env: { ...env, QPASTE_HISTORY_RESTART: '1' }, encoding: 'utf8', windowsHide: true, timeout: 20000,
      })
      assert.equal(restart.status, 0, `${restart.error || ''}\n${restart.stdout}\n${restart.stderr}`)
      assert.equal(fs.readFileSync(path.join(output, 'sequence-after-restart.txt'), 'utf8'), '21.png')
    }
    console.log(`History UI evidence: ${output}`)
  })
} else {
  const { app, BrowserWindow } = require('electron')
  const workspace = path.resolve(__dirname, '..')
  const root = process.env.QPASTE_SMOKE_APP_ROOT || workspace
  const output = process.env.QPASTE_HISTORY_OUTPUT
  app.setPath('userData', path.join(output, 'profile'))
  app.getAppPath = () => root
  const getPath = app.getPath.bind(app)
  app.getPath = (key) => key === 'documents' ? output : getPath(key)
  app.setLoginItemSettings = () => {}
  const Module = require('node:module'), load = Module._load
  Module._load = function (id) {
    const result = load.apply(this, arguments)
    return id === 'sql.js' ? (options) => result({ ...options, locateFile: (file) => path.join(workspace, 'node_modules/sql.js/dist', file) }) : result
  }
  require(path.join(root, 'dist-electron/main.js'))
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  async function until(read) {
    for (let i = 0; i < 150; i++) {
      const value = await read()
      if (value) return value
      await sleep(50)
    }
    throw new Error('Timed out waiting for history UI')
  }
  const evaluate = (window, code) => window.webContents.executeJavaScript(`(async () => (${code}))()`)
  app.whenReady().then(async () => {
    try {
      const main = await until(() => BrowserWindow.getAllWindows()[0])
      const pc = (code) => evaluate(main, code)
      await until(() => !main.webContents.isLoading())
      main.show()
      await until(() => pc(`Boolean(document.querySelector('button[title="设置"]'))`))
      const status = await pc(`window.electronAPI.ftToggle(true, 18879)`)
      assert.equal(status.success, true)
      const lan = await pc(`window.electronAPI.ftStatus()`)
      const ips = await pc(`window.electronAPI.ftGetAvailableIps()`)
      assert.ok(ips.includes(lan.ip), '二维码主机地址必须来自当前可用网卡')
      const response = await fetch(`http://${lan.ip}:${lan.port}/`)
      assert.equal(response.status, 200)
      console.log(`LAN HTTP verified: http://${lan.ip}:${lan.port}/; candidates: ${ips.join(', ')}`)
      if (process.env.QPASTE_HISTORY_RESTART === '1') {
        const directory = await pc('window.electronAPI.ftGetActivePath()')
        const bytes = fs.readFileSync(path.join(directory, '20.png'))
        fs.unlinkSync(path.join(directory, '20.png'))
        const form = new FormData()
        form.append('file', new Blob([bytes], { type: 'image/png' }), 'original.png')
        const upload = await fetch(`http://${lan.ip}:${lan.port}/upload`, { method: 'POST', body: form })
        assert.equal(upload.status, 200)
        assert.deepEqual(fs.readFileSync(path.join(directory, '21.png')), bytes)
        assert.equal(fs.existsSync(path.join(directory, '20.png')), false)
        fs.writeFileSync(path.join(output, 'sequence-after-restart.txt'), '21.png')
        app.exit(0)
        return
      }
      await pc(`window.electronAPI.ftSendChatText('打开前的旧消息')`)
      await pc(`document.querySelector('button[title="设置"]').click()`)
      await until(() => pc(`Boolean([...document.querySelectorAll('button')].find(el=>el.textContent.trim()==='局域网文件传输'))`))
      await pc(`[...document.querySelectorAll('button')].find(el=>el.textContent.trim()==='局域网文件传输').click()`)
      await until(() => pc(`document.querySelector('[data-testid="ft-message-list"]')?.textContent.includes('打开前的旧消息')`))
      await pc(`window.electronAPI.ftSendChatText('电脑历史消息')`)
      const oldId = await pc(`(await window.electronAPI.ftGetChatHistory()).at(-1).id`)
      await until(() => pc(`document.querySelector('[data-testid="ft-message-list"]')?.textContent.includes('电脑历史消息')`))
      // Message-specific actions must survive event bubbling to the list menu.
      await pc(`document.querySelector('[data-testid="ft-message-list"] .select-text').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:300,clientY:200}))`)
      assert.ok(await pc(`document.querySelector('[role="menu"]').textContent.includes('复制文本')`))
      assert.ok(await pc(`document.querySelector('[role="menu"]').textContent.includes('清除历史记录')`))
      await pc(`document.querySelector('[data-testid="ft-message-list"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:innerWidth-2,clientY:innerHeight-2}))`)
      const menu = await pc(`(() => {const r=document.querySelector('[role="menu"]').getBoundingClientRect();return {right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight};})()`)
      assert.ok(menu.right <= menu.width && menu.bottom <= menu.height)
      await sleep(150)
      fs.writeFileSync(path.join(output, 'desktop-menu.png'), (await main.webContents.capturePage()).toPNG())
      await pc(`document.querySelector('[role="menuitem"]').click()`)
      await until(() => pc(`(await window.electronAPI.ftGetChatHistory()).length === 0 && !document.querySelector('[data-testid="ft-message-list"]').textContent.includes('电脑历史消息')`))
      await pc(`[...document.querySelectorAll('button')].find(el=>el.textContent.trim()==='通用').click()`)
      await pc(`[...document.querySelectorAll('button')].find(el=>el.textContent.trim()==='局域网文件传输').click()`)
      assert.equal(await pc(`(await window.electronAPI.ftGetChatHistory()).length`), 0)
      const mobile = new BrowserWindow({ width: 430, height: 850, show: false })
      const phone = (code) => evaluate(mobile, code)
      await mobile.loadURL(`http://${lan.ip}:${lan.port}/`)
      mobile.showInactive()
      assert.equal((await fetch(`http://${lan.ip}:${lan.port}/poll`)).status, 200)
      await until(() => phone(`typeof socket !== 'undefined' && socket.readyState === 1`))
      await pc(`window.electronAPI.ftSendChatText('手机待清除消息')`)
      await until(() => phone(`chatBox.textContent.includes('手机待清除消息')`))
      assert.ok(await pc(`(await window.electronAPI.ftGetChatHistory()).at(-1).id`) > oldId)
      // Scrolling cancels a long press rather than unexpectedly showing a menu.
      await phone(`(() => {chatBox.dispatchEvent(new PointerEvent('pointerdown',{pointerType:'touch',isPrimary:true,clientX:12,clientY:200,bubbles:true}));chatBox.dispatchEvent(new PointerEvent('pointermove',{pointerType:'touch',clientX:12,clientY:250,bubbles:true}));})()`)
      await sleep(650)
      assert.equal(await phone(`document.getElementById('chat-history-menu').hidden`), true)
      await phone(`document.querySelector('.bubble').dispatchEvent(new PointerEvent('pointerdown',{pointerType:'touch',isPrimary:true,clientX:12,clientY:200,bubbles:true}))`)
      await sleep(650)
      assert.equal(await phone(`document.getElementById('chat-history-menu').hidden`), true)
      await phone(`chatBox.dispatchEvent(new PointerEvent('pointerdown',{pointerType:'touch',isPrimary:true,clientX:12,clientY:200,bubbles:true}))`)
      await until(() => phone(`!document.getElementById('chat-history-menu').hidden`))
      await phone(`chatBox.dispatchEvent(new PointerEvent('pointerup',{pointerType:'touch',bubbles:true}))`)
      await sleep(150)
      fs.writeFileSync(path.join(output, 'mobile-menu.png'), (await mobile.webContents.capturePage()).toPNG())
      await phone(`document.getElementById('clear-chat-history').click()`)
      assert.equal(await phone(`chatBox.children.length`), 0)
      assert.ok(await pc(`(await window.electronAPI.ftGetChatHistory()).some(msg=>msg.content==='手机待清除消息')`))
      await pc(`window.electronAPI.ftSendChatText('清空后继续通信')`)
      await until(() => phone(`chatBox.textContent.includes('清空后继续通信')`))
      await pc(`window.electronAPI.ftClearChatHistory()`)
      assert.ok(await phone(`chatBox.textContent.includes('清空后继续通信')`))

      const transferUrl = `http://${lan.ip}:${lan.port}/`
      const transferVisible = async () => main.isVisible() && !main.isMinimized()
        && await pc(`Boolean(document.querySelector('[data-testid="ft-message-list"]'))`)
      const transferAtBottom = () => pc(`(() => {
        const panel = document.querySelector('[data-testid="ft-message-list"]')?.parentElement.closest('.overflow-y-auto');
        return Boolean(panel && panel.scrollTop > 0 && panel.scrollHeight - panel.clientHeight - panel.scrollTop <= 1);
      })()`)
      await pc(`[...document.querySelectorAll('button')].find(el => el.textContent.trim() === '通用').click()`)
      main.hide()
      assert.equal(main.isVisible(), false)
      mobile.show()
      await mobile.loadURL(transferUrl)
      await until(transferVisible)
      assert.ok(await transferAtBottom(), '手机唤起应滚到桌面传输页底部')
      assert.equal(await pc(`document.body.textContent.includes('手机桌面快捷方式')`), false)

      await pc(`document.querySelector('[data-testid="ft-message-list"]').parentElement.closest('.overflow-y-auto').scrollTop = 0`)
      mobile.hide()
      await until(() => phone(`document.visibilityState === 'hidden'`))
      main.minimize()
      assert.equal(main.isMinimized(), true)
      mobile.show()
      await until(transferVisible)
      assert.equal(main.isMinimized(), false)
      await until(transferAtBottom)

      await pc(`[...document.querySelectorAll('button')].find(el => el.textContent.trim() === '通用').click()`)
      // Cover the desktop window without letting Windows occlusion hide the simulated phone page.
      await mobile.loadURL('about:blank')
      mobile.focus()
      assert.equal(main.isFocused(), false)
      const wakeResponse = await fetch(new URL('/api/open-desktop', transferUrl), {
        method: 'POST', headers: { Origin: new URL(transferUrl).origin },
      })
      assert.equal(wakeResponse.status, 204)
      await until(transferVisible)

      if (process.platform === 'win32') {
        const user32 = require('koffi').load('user32.dll')
        const GetWindow = user32.func('uintptr_t __stdcall GetWindow(uintptr_t hwnd, uint32_t command)')
        const handle = window => {
          const nativeHandle = window.getNativeWindowHandle()
          return nativeHandle.length === 8 ? nativeHandle.readBigUInt64LE() : BigInt(nativeHandle.readUInt32LE())
        }
        const isAbove = (window, other) => {
          // GW_HWNDPREV walks toward the top of the actual Windows Z order.
          for (let hwnd = BigInt(GetWindow(handle(other), 3)); hwnd; hwnd = BigInt(GetWindow(hwnd, 3))) {
            if (hwnd === handle(window)) return true
          }
          return false
        }
        const wake = async () => {
          const response = await fetch(new URL('/api/open-desktop', transferUrl), {
            method: 'POST', headers: { Origin: new URL(transferUrl).origin },
          })
          assert.equal(response.status, 204)
        }
        const { focus, show } = main
        main.focus = () => {}
        main.show = () => main.showInactive()
        try {
          mobile.focus()
          await until(() => mobile.isFocused() && !main.isFocused())
          await wake()
          await until(() => main.isAlwaysOnTop() && isAbove(main, mobile))
          await sleep(2800)
          assert.ok(main.isAlwaysOnTop() && isAbove(main, mobile), 'Transfer window must stay visible if Windows does not grant focus')

          mobile.setAlwaysOnTop(true, 'screen-saver')
          await until(() => isAbove(mobile, main))
          await wake()
          await until(() => isAbove(main, mobile))
          main.minimize()
          await until(() => main.isMinimized() && !main.isAlwaysOnTop())
        } finally {
          Object.assign(main, { focus, show })
          mobile.setAlwaysOnTop(false)
        }
        await wake()
        await until(transferVisible)
        assert.equal(main.isAlwaysOnTop(), true, 'Restoring from minimized must also enable topmost')
        main.focus()
        await until(() => main.isFocused())
        mobile.focus()
        await until(() => !main.isFocused() && main.isAlwaysOnTop())
        main.hide()
        await until(() => !main.isVisible() && !main.isAlwaysOnTop())
        await wake()
        await until(transferVisible)
        const snap = await main.webContents.capturePage()
        const bmp = snap.toBitmap()
        let nonBlank = 0
        for (let i = 0; i < bmp.length; i += 16) {
          if (bmp[i] !== 250 || bmp[i + 1] !== 250 || bmp[i + 2] !== 250) nonBlank++
        }
        assert.ok(nonBlank > 100, 'LAN auto-popup must render content instead of blank #fafafa surface')
      }

      // 回归场景 1：已打开过旧局域网标签页（未刷新、未经过 /shortcut/），切回前台触发 visibilitychange 唤起隐藏中的电脑端
      await mobile.loadURL(transferUrl)
      await until(transferVisible)
      // 手机刚打开传输页时会把设置菜单强制切到“局域网文件传输”，
      // 等这次请求落地再点“通用”，否则菜单会被异步效果切回去。
      await sleep(900)
      await pc(`[...document.querySelectorAll('button')].find(el => el.textContent.trim() === '通用').click()`)
      await until(() => pc(`!document.querySelector('[data-testid="ft-message-list"]')`), 'general settings instead of transfer list')
      mobile.hide()
      await until(() => phone(`document.visibilityState === 'hidden'`))
      main.hide()
      await until(() => !main.isVisible() && !main.isAlwaysOnTop())
      mobile.show()
      await until(transferVisible)
      await until(transferAtBottom)
      assert.equal(main.isAlwaysOnTop(), true, 'Resuming existing LAN browser tab must wake and pin desktop window')
      const resumeSnap = await main.webContents.capturePage()
      const resumeBmp = resumeSnap.toBitmap()
      let resumeNonBlank = 0
      for (let i = 0; i < resumeBmp.length; i += 16) {
        if (resumeBmp[i] !== 250 || resumeBmp[i + 1] !== 250 || resumeBmp[i + 2] !== 250) resumeNonBlank++
      }
      assert.ok(resumeNonBlank > 100, 'Resuming existing LAN tab must not render blank #fafafa surface')
      if (process.platform === 'win32') {
        await sleep(150)
        const koffi = require('koffi')
        const user32 = koffi.load('user32.dll')
        const gdi32 = koffi.load('gdi32.dll')
        const GetWindowRect = user32.func('int __stdcall GetWindowRect(uintptr_t hwnd, _Out_ int32_t* lpRect)')
        const GetDC = user32.func('uintptr_t __stdcall GetDC(uintptr_t hwnd)')
        const ReleaseDC = user32.func('int __stdcall ReleaseDC(uintptr_t hwnd, uintptr_t hdc)')
        const PrintWindow = user32.func('int __stdcall PrintWindow(uintptr_t hwnd, uintptr_t hdc, uint32_t flags)')
        const CreateCompatibleDC = gdi32.func('uintptr_t __stdcall CreateCompatibleDC(uintptr_t hdc)')
        const CreateCompatibleBitmap = gdi32.func('uintptr_t __stdcall CreateCompatibleBitmap(uintptr_t hdc, int w, int h)')
        const SelectObject = gdi32.func('uintptr_t __stdcall SelectObject(uintptr_t hdc, uintptr_t obj)')
        const GetPixel = gdi32.func('uint32_t __stdcall GetPixel(uintptr_t hdc, int x, int y)')
        const DeleteObject = gdi32.func('int __stdcall DeleteObject(uintptr_t obj)')
        const DeleteDC = gdi32.func('int __stdcall DeleteDC(uintptr_t hdc)')
        const nativeHandle = main.getNativeWindowHandle()
        const hwnd = nativeHandle.length === 8 ? nativeHandle.readBigUInt64LE() : BigInt(nativeHandle.readInt32LE())
        const rect = new Int32Array(4)
        assert.ok(GetWindowRect(hwnd, rect))
        const pwW = Math.max(1, rect[2] - rect[0])
        const pwH = Math.max(1, rect[3] - rect[1])
        const screenDc = GetDC(0)
        const memDc = CreateCompatibleDC(screenDc)
        const hbm = CreateCompatibleBitmap(screenDc, pwW, pwH)
        const old = SelectObject(memDc, hbm)
        try {
          assert.ok(PrintWindow(hwnd, memDc, 2), 'Win32 PrintWindow(PW_RENDERFULLCONTENT) must succeed')
          let pwNonBlank = 0
          for (let y = 60; y < pwH - 60; y += 60) {
            for (let x = 60; x < pwW - 60; x += 60) {
              const bgr = GetPixel(memDc, x, y)
              if (bgr !== 0x00fafafa) pwNonBlank++
            }
          }
          assert.ok(pwNonBlank > 10, 'Native Win32 DWM surface must contain non-#FAFAFA rendered UI pixels')
        } finally {
          SelectObject(memDc, old)
          DeleteObject(hbm)
          DeleteDC(memDc)
          ReleaseDC(0, screenDc)
        }
      }

      // 回归场景 2：旧标签页从 bfcache 恢复触发 pageshow(persisted=true) 时，唤醒隐藏中的电脑端
      main.hide()
      await until(() => !main.isVisible() && !main.isAlwaysOnTop())
      await phone(`window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))`)
      await until(transferVisible)
      assert.equal(main.isAlwaysOnTop(), true, 'bfcache pageshow resume must wake and pin desktop window')

      // Reproduce a hidden clipboard renderer with a valid URL but no rendered UI.
      await mobile.loadURL('about:blank')
      main.hide()
      await pc(`document.getElementById('root').replaceChildren()`)
      const loadFile = main.loadFile.bind(main)
      let recovering = false
      let allowReload
      const reloadGate = new Promise(resolve => { allowReload = resolve })
      main.loadFile = async (...args) => {
        recovering = true
        await reloadGate
        return loadFile(...args)
      }
      try {
        const response = await fetch(new URL('/api/open-desktop', transferUrl), {
          method: 'POST', headers: { Origin: new URL(transferUrl).origin },
        })
        assert.equal(response.status, 204)
        await until(() => recovering)
        if (main.isVisible()) {
          const screenshot = await main.webContents.capturePage()
          fs.writeFileSync(path.join(output, 'blank-popup.png'), screenshot.toPNG())
        }
        assert.equal(main.isVisible(), false, 'A window without rendered content must stay hidden while it reloads')
      } finally {
        main.loadFile = loadFile
        allowReload()
      }
      await until(transferVisible)
      await pc(`window.electronAPI.ftSetSetting('fileTransferAutoCopy', false)`)
      await mobile.loadURL(transferUrl)
      await until(() => phone(`typeof socket !== 'undefined' && socket.readyState === 1`))
      await pc(`window.electronAPI.ftSendChatText('白窗恢复后电脑发出的消息')`)
      await until(() => phone(`chatBox.textContent.includes('白窗恢复后电脑发出的消息')`))
      await phone(`(() => { textInput.value = '白窗恢复后手机发出的消息'; sendBtn.click() })()`)
      await until(() => pc(`document.querySelector('[data-testid="ft-message-list"]')?.textContent.includes('白窗恢复后手机发出的消息')`))
      fs.writeFileSync(path.join(output, 'recovered-popup.png'), (await main.webContents.capturePage()).toPNG())

      const chatHistory = () => pc('window.electronAPI.ftGetChatHistory()')
      const postUpload = (chunkIndex, content) => {
        const body = new FormData()
        body.append('file', new Blob([content]))
        body.append('metadata', JSON.stringify({
          upload_id: 'chat-session-file', chunk_index: chunkIndex, total_chunks: 2, file_name: 'session.txt',
          sender_id: 'session-test', sender_name: 'Phone', total_size: 6,
        }))
        return fetch(new URL('/upload-chunk', transferUrl), { method: 'POST', body })
      }
      assert.equal((await postUpload(0, 'abc')).status, 200)
      main.hide()
      const reopen = () => fetch(new URL('/api/open-desktop', transferUrl), {
        method: 'POST', headers: { Origin: new URL(transferUrl).origin },
      })
      const startPhoneSession = () => phone(`document.getElementById('start-session').click()`)
      await startPhoneSession()
      await until(async () => await transferVisible() && (await chatHistory()).length === 0)
      assert.equal((await postUpload(1, 'def')).status, 200)
      const file = await until(async () => (await chatHistory()).find(message => message.upload_id === 'chat-session-file'))
      assert.equal(fs.readFileSync(file.file_path, 'utf8'), 'abcdef')
      await until(() => pc(`document.querySelector('[data-testid="ft-message-list"]')?.textContent.includes('session.txt')`))

      // Renderer reload and a phone page reconnect must preserve the same open chat.
      main.reload()
      await until(() => !main.webContents.isLoading())
      await until(transferVisible)
      await until(() => pc(`document.querySelector('[data-testid="ft-message-list"]')?.textContent.includes('session.txt')`))
      await mobile.reload()
      await until(() => phone(`typeof socket !== 'undefined' && socket.readyState === 1`))
      assert.equal((await reopen()).status, 204)
      assert.ok((await chatHistory()).some(message => message.id === file.id))
      await phone(`socket.close()`)
      await until(() => phone(`socket.readyState === 1`))
      assert.ok((await chatHistory()).some(message => message.id === file.id))
      await pc(`window.electronAPI.ftSendChatText('本次会话继续发送')`)
      await until(() => pc(`document.querySelector('[data-testid="ft-message-list"]')?.textContent.includes('本次会话继续发送')`))
      main.minimize()
      main.restore()
      await until(transferVisible)
      assert.ok((await chatHistory()).some(message => message.id === file.id))
      assert.equal(fs.readFileSync(file.file_path, 'utf8'), 'abcdef')
      assert.equal(await (await fetch(new URL(file.content, transferUrl))).text(), 'abcdef')

      // The switch replaces the renderer that initiated it. Wait for the new page instead of its IPC reply.
      void pc(`window.electronAPI.switchAppMode('floral')`).catch(() => {})
      await until(() => main.webContents.getURL().includes('/dist/floral/index.html') && !main.webContents.isLoading())
      main.hide()
      await until(() => !main.isVisible())
      mobile.show()
      const wakeFromFloralStart = Date.now()
      await mobile.loadURL(`${transferUrl}shortcut/${'a'.repeat(32)}`)
      await until(transferVisible)
      const wakeFromFloralMs = Date.now() - wakeFromFloralStart
      assert.ok(wakeFromFloralMs < 2500, `Waking from hidden floral mode took ${wakeFromFloralMs}ms (expected < 2500ms without did-stop-loading stall)`)
      await until(transferAtBottom)
      assert.equal(mobile.webContents.getURL(), transferUrl)

      if (process.platform === 'win32') {
        const expected = await phone(`(async () => {
          const formats = [['jpg', 'image/jpeg'], ['png', 'image/png'], ['webp', 'image/webp']]
          const files = []
          const names = []
          for (let i = 0; i < 20; i++) {
            const [extension, mime] = formats[i % formats.length]
            const canvas = document.createElement('canvas')
            canvas.width = 100 + i * 23
            canvas.height = 40 + (i * 17) % 100
            const context = canvas.getContext('2d')
            context.fillStyle = 'hsl(' + i * 17 + ' 70% 45%)'
            context.fillRect(0, 0, canvas.width, canvas.height)
            context.fillStyle = 'white'
            context.fillText(String(i + 1), 10, 20)
            const blob = await new Promise(resolve => canvas.toBlob(resolve, mime))
            if (blob.type !== mime) throw new Error('Unexpected canvas image format')
            files.push(new File([blob], 'phone-photo-' + (20 - i) + '.' + extension, { type: mime, lastModified: Date.UTC(2010 + (i * 7) % 13, 1) }))
            names.push((i + 1) + '.' + extension)
          }
          uploadQueue.enqueue(files.slice(0, 12))
          uploadQueue.enqueue(files.slice(12))
          return names
        })()`)
        await until(() => phone(`uploadQueue.tasks.length === 20 && uploadQueue.tasks.every(task => task.status === 'success')`))
        const directory = await pc('window.electronAPI.ftGetActivePath()')
        const names = fs.readdirSync(directory).filter(name => /^\d+\.(jpg|png|webp)$/.test(name))
        assert.deepEqual(names.sort(new Intl.Collator('en', { numeric: true }).compare), expected)
        const folders = await pc('window.electronAPI.getStorageFolders()')
        assert.equal(directory, path.join(folders.transfers, '手机传到电脑'))
        const stored = JSON.parse(fs.readFileSync(path.join(folders.data, '配置', 'q-paste-config.json'), 'utf8'))
        assert.equal(stored.fileTransferImageSequence, 20)
        await until(() => pc(`[...document.querySelectorAll('[data-testid="ft-message-list"] img')].some(img => img.src.startsWith('ft-file:') && img.complete && img.naturalWidth > 0)`))
        main.close()
        assert.equal(main.isVisible(), false)
        main.show()
        await until(transferVisible)
        assert.equal((await chatHistory()).filter(message => message.msg_type === 'image').length, 20)
        await pc(`[...document.querySelectorAll('button')].find(el => el.textContent.trim() === '通用').click()`)
        await pc(`[...document.querySelectorAll('button')].find(el => el.textContent.trim() === '局域网文件传输').click()`)
        await until(transferVisible)
        assert.equal((await chatHistory()).filter(message => message.msg_type === 'image').length, 20)

        // A click starts a session even with the desktop chat visible. The immediate send waits for the reset acknowledgment.
        await phone(`(() => {
          document.getElementById('start-session').click()
          textInput.value = '清理后立即发送'
          sendBtn.click()
        })()`)
        await until(async () => (await chatHistory()).some(message => message.content === '清理后立即发送'))
        assert.deepEqual((await chatHistory()).map(message => message.content), ['清理后立即发送'])
        await until(() => pc(`document.querySelector('[data-testid="ft-message-list"] img[src^="ft-file:"]') === null`))
        for (const name of expected) assert.equal(fs.existsSync(path.join(directory, name)), true)
        console.log(`Image order verified: ${directory}`)
      }

      fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, appRoot: root }))
      app.exit(0)
    } catch (error) { console.error(error); app.exit(1) }
  })
}
