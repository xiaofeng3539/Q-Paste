const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')

if (!process.versions.electron) {
  const { test } = require('node:test')
  for (const name of ['alias', 'floral']) test(`图片功能：${name}`, { timeout: 40000 }, () => {
    const output = fs.mkdtempSync(path.join(os.tmpdir(), `qpaste-image-${name}-`))
    const env = { ...process.env, QPASTE_IMAGE_OUTPUT: output, QPASTE_IMAGE_CASE: name }
    delete env.ELECTRON_RUN_AS_NODE
    const run = require('node:child_process').spawnSync(require('electron'), [__filename], { env, encoding: 'utf8', windowsHide: true, timeout: 35000 })
    assert.equal(run.status, 0, `${run.error || ''}\n${run.stdout}\n${run.stderr}`)
    console.log(`Image evidence: ${output}`)
  })
} else {
  const { app, BrowserWindow, nativeImage } = require('electron')
  const workspace = path.resolve(__dirname, '..'), root = process.env.QPASTE_SMOKE_APP_ROOT || workspace
  const output = process.env.QPASTE_IMAGE_OUTPUT
  app.setPath('userData', path.join(output, 'profile'))
  app.getAppPath = () => root
  const getPath = app.getPath.bind(app)
  app.getPath = (key) => key === 'documents' ? output : getPath(key)
  app.setLoginItemSettings = () => {}
  const Module = require('node:module'), load = Module._load
  Module._load = function (id) {
    const value = load.apply(this, arguments)
    return id === 'sql.js' ? (options) => value({ ...options, locateFile: (file) => path.join(workspace, 'node_modules/sql.js/dist', file) }) : value
  }
  require(path.join(root, 'dist-electron/main.js'))
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  async function until(fn) {
    for (let i = 0; i < 120; i++) { const value = await fn(); if (value) return value; await sleep(50) }
    throw new Error('Timed out waiting for image UI')
  }
  app.whenReady().then(async () => {
    try {
      const window = await until(() => BrowserWindow.getAllWindows()[0])
      const js = (code) => window.webContents.executeJavaScript(`(async () => (${code}))()`)
      await until(() => !window.webContents.isLoading())
      await until(() => js('Boolean(window.electronAPI)'))
      window.show(); window.focus()
      const bitmap = Buffer.alloc(64 * 40 * 4)
      for (let i = 0; i < bitmap.length; i += 4) {
        bitmap[i] = 180; bitmap[i + 1] = 130; bitmap[i + 2] = 40; bitmap[i + 3] = 255
      }
      const png = nativeImage.createFromBitmap(bitmap, { width: 64, height: 40 }).toPNG()
      if (process.env.QPASTE_IMAGE_CASE === 'alias') {
        const item = await js(`window.electronAPI.insertItem({type:'image',content:${JSON.stringify('data:image/png;base64,' + png.toString('base64'))},preview:'图片测试',charCount:0,storageSize:${png.length},createdAt:'2026-11-16 12:00:00'})`)
        const select = async () => {
          await until(() => js(`Boolean(document.querySelector('[data-id="${item.id}"] button'))`))
          await js(`document.querySelector('[data-id="${item.id}"] button').click()`)
          await sleep(100)
        }
        await window.reload(); await until(() => !window.webContents.isLoading()); await select()
        assert.ok(await js(`Boolean(document.querySelector('button[title="设置别名..."]'))`), '图片详情必须提供设置别名入口')
        await js(`document.querySelector('button[title="设置别名..."]').click()`)
        await js(`(() => {const el=document.querySelector('input[placeholder="设置别名..."]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'考试安排图片');el.dispatchEvent(new Event('input',{bubbles:true}));})()`)
        await sleep(50)
        await js(`document.querySelector('input[placeholder="设置别名..."]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`)
        await until(() => js(`(await window.electronAPI.getItems({ids:[${item.id}],limit:1,offset:0,summaryOnly:true}))[0].alias==='考试安排图片'`))
        await window.reload(); await until(() => !window.webContents.isLoading()); await select()
        assert.equal(await js(`document.querySelector('button[title="设置别名..."]').textContent`), '考试安排图片')
        assert.ok(await js(`document.querySelector('[data-id="${item.id}"]').textContent.includes('考试安排图片')`))
        assert.equal(await js(`(await window.electronAPI.getItems({search:'考试安排图片',limit:10,offset:0})).length`), 1)
        fs.writeFileSync(path.join(output, 'alias.png'), (await window.webContents.capturePage()).toPNG())
        const openOcr = () => js(`document.querySelector('button[title="OCR 文字提取"]').click()`)
        await openOcr()
        const surface = `document.querySelector('[aria-label="OCR selection"]')`
        const confirm = `[...document.querySelectorAll('button')].find(button => button.textContent.trim() === '识别选区')`
        const bounds = await until(() => js(`(() => { const img = ${surface}?.querySelector('img'); return img?.naturalWidth && img.getBoundingClientRect().toJSON() })()`))
        const x = Math.round(bounds.left + 4), y = Math.round(bounds.top + 4)
        const send = (type, px, py) => window.webContents.sendInputEvent({ type, x: px, y: py, button: 'left', clickCount: 1 })
        send('mouseMove', x, y)
        send('mouseDown', x, y)
        send('mouseUp', x, y)
        await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))')
        assert.ok(await js(`Boolean(${surface})`), '单击不应提交选区')
        window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
        await until(() => js(`!${surface}`))
        await openOcr()
        await until(() => js(`Boolean(${surface}?.querySelector('img')?.naturalWidth)`))
        // 等待 onLoad 里的 setSize 提交：PointerDown 处理函数在 size 为 0 时会直接返回
        await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))')
        send('mouseDown', x, y)
        send('mouseMove', x + 30, y + 20)
        await until(() => js(`Boolean(${surface}?.querySelector('[data-testid="ocr-drag-box"]'))`))
        assert.equal(await js(`Boolean(${confirm})`), false)
        send('mouseUp', x + 30, y + 20)
        await until(() => js(`!${surface}`))
        await until(() => js(`document.body.textContent.includes('未识别到文字')`))
      } else {
        await js(`window.electronAPI.floralInvoke('config_save',{config:{defaultViewMode:'edit',noteAutoSave:true}})`)
        const note = await js(`window.electronAPI.floralInvoke('notes_create',{request:{title:'图片粘贴测试',content:'',category:''}})`)
        await window.loadFile(path.join(root, 'dist/floral/index.html'))
        await until(() => js(`Boolean(document.querySelector('[data-note-id="${note.id}"]'))`))
        await js(`document.querySelector('[data-note-id="${note.id}"]').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`)
        await until(() => js(`Boolean(document.querySelector('textarea:not([disabled])'))`))
        assert.equal(await js(`(() => {const el=document.querySelector('textarea:not([disabled])');const dt=new DataTransfer();dt.setData('text/plain','普通文字');return el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));})()`), true, '普通文字粘贴不能被图片处理拦截')
        assert.equal(await js(`Boolean(document.querySelector('.markdown-selectable'))`), false, '普通文字粘贴不能切换编辑模式')
        await js(`(() => {const el=document.querySelector('textarea:not([disabled])');el.focus();const dt=new DataTransfer();for(let i=0;i<2;i++)dt.items.add(new File([Uint8Array.from(${JSON.stringify([...png])})],'fixture'+i+'.png',{type:'image/png'}));el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));})()`)
        await until(() => js(`document.querySelector('textarea')?.value.includes('![](images/')`))
        await sleep(1200)
        const visible = () => js(`[...document.querySelectorAll('.markdown-selectable img')].filter(img=>img.complete&&img.naturalWidth===64).length===2`)
        const automatic = await visible()
        if (!automatic) {
          await js(`[...document.querySelectorAll('button')].find(el=>el.textContent.trim()==='分栏').click()`)
          await until(visible)
        }
        await until(() => js(`(await window.electronAPI.floralInvoke('notes_get',{id:${JSON.stringify(note.id)}})).content.split('![](images/').length===3`))
        await sleep(150)
        fs.writeFileSync(path.join(output, 'preview.png'), (await window.webContents.capturePage()).toPNG())
        assert.ok(automatic, '粘贴后必须直接显示图片预览，不能只留下 Markdown 地址（手动分栏可以加载图片）')
        const thumbnailWidth = await js(`document.querySelector('.markdown-selectable img').getBoundingClientRect().width`)
        await js(`document.querySelector('.markdown-selectable img').dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}))`)
        assert.ok(await js(`Boolean(document.querySelector('dialog[open]'))`), '双击预览图片必须打开大图')
        await until(() => js(`Boolean(document.querySelector('dialog[open] img')?.complete)`))
        await until(() => window.isAlwaysOnTop() && !window.isMinimizable())
        assert.equal(window.isAlwaysOnTop(), true, '图片预览期间窗口必须置顶')
        assert.equal(window.isMinimizable(), false, '图片预览期间应禁止最小化')
        await js(`window.electronAPI.floralWindow('minimize')`)
        await sleep(100)
        assert.equal(window.isMinimized(), false, '图片预览期间最小化调用不能隐藏到任务栏')
        assert.equal(window.isVisible(), true)
        if (process.platform === 'win32') {
          const user32 = require('koffi').load('user32.dll')
          const send = user32.func('intptr_t __stdcall SendMessageW(uintptr_t hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)')
          const hwnd = window.getNativeWindowHandle().readBigUInt64LE()
          const cb = window.getContentBounds()
          const pt = require('electron').screen.dipToScreenPoint({ x: cb.x + 290, y: cb.y + 18 })
          const hit = Number(send(hwnd, 0x0084, 0, (pt.x & 0xffff) | ((pt.y & 0xffff) << 16)))
          assert.equal(hit, 1, '图片预览顶栏必须保留 HTCLIENT 供点击关闭，不能被窗口拖拽区域吞掉')
        }
        assert.ok(await js(`document.querySelector('dialog[open] img').getBoundingClientRect().width > ${thumbnailWidth}`), '大图必须比缩略图更大')
        assert.equal(await js(`document.querySelector('dialog[open] img').naturalWidth`), 64)
        const initialWidth = await js(`document.querySelector('dialog[open] img').getBoundingClientRect().width`)
        await js(`document.querySelector('dialog[open]').dispatchEvent(new WheelEvent('wheel',{deltaY:-100,clientX:700,clientY:400,bubbles:true,cancelable:true}))`)
        await until(() => js(`document.querySelector('dialog[open]').textContent.includes('110%')`))
        assert.ok(await js(`Math.abs(document.querySelector('dialog[open] img').getBoundingClientRect().width / ${initialWidth} - 1.1) < 0.01`), '滚轮必须实际放大图片')
        await js(`document.querySelector('dialog[open] img').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))`)
        await sleep(60)
        assert.ok(await js(`Boolean(document.querySelector('dialog[open]'))`), '单击图片本身不应退出预览')
        assert.ok(await js(`document.querySelector('dialog[open]').textContent.includes('110%')`), '单击图片不应重置缩放')
        const beforeDrag = await js(`document.querySelector('dialog[open] img').getBoundingClientRect().x`)
        await js(`document.querySelector('dialog[open] img').dispatchEvent(new MouseEvent('mousedown',{button:0,clientX:500,clientY:400,bubbles:true,cancelable:true}))`)
        await js(`(() => {window.dispatchEvent(new MouseEvent('mousemove',{clientX:580,clientY:440}));document.querySelector('dialog[open]').dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true}));document.querySelector('dialog[open]').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));})()`)
        await sleep(60)
        assert.ok(await js(`Boolean(document.querySelector('dialog[open]'))`), '拖拽图片后在空白处松手不应误退出预览')
        assert.ok(await js(`Math.abs(document.querySelector('dialog[open] img').getBoundingClientRect().x - ${beforeDrag} - 80)<1`), '拖拽必须平移图片')
        fs.writeFileSync(path.join(output, 'pan-zoom.png'), (await window.webContents.capturePage()).toPNG())
        await js(`document.querySelector('dialog[open] img').dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}))`)
        await until(() => js(`document.querySelector('dialog[open]').textContent.includes('100%')`))
        assert.equal(await js(`document.querySelector('dialog[open] img').style.transform`), 'translate(calc(-50% + 0px), calc(-50% + 0px)) scale(1)')
        await js(`document.querySelector('dialog[open]').dispatchEvent(new WheelEvent('wheel',{deltaY:100,bubbles:true,cancelable:true}))`)
        await until(() => js(`document.querySelector('dialog[open]').textContent.includes('90%')`))
        await js(`document.querySelector('dialog[open] button[title="重置"]').click()`)
        await until(() => js(`document.querySelector('dialog[open]').textContent.includes('100%')`))
        await js(`document.querySelector('dialog[open] button[aria-label="关闭图片预览"]').click()`)
        await until(() => js(`!document.querySelector('dialog[open]')`))
        await until(() => !window.isAlwaysOnTop() && window.isMinimizable())
        await js(`document.querySelector('.markdown-selectable img').dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}))`)
        await until(() => js(`Boolean(document.querySelector('dialog[open]'))`))
        fs.writeFileSync(path.join(output, 'enlarged.png'), (await window.webContents.capturePage()).toPNG())
        window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'})
        window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'})
        await until(() => js(`!document.querySelector('dialog[open]')`))
        await js(`document.querySelector('.markdown-selectable img').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`)
        await until(() => js(`Boolean(document.querySelector('dialog[open]'))`))
        await js(`document.querySelector('dialog[open]').click()`)
        await until(() => js(`!document.querySelector('dialog[open]')`))
        await until(() => !window.isAlwaysOnTop() && window.isMinimizable())

        // 竖长图空白区单击立即退出 + 点击软件窗口外部失焦退出（且不最小化）
        const tallBitmap = Buffer.alloc(32 * 120 * 4)
        for (let i = 0; i < tallBitmap.length; i += 4) {
          tallBitmap[i] = 40; tallBitmap[i + 1] = 160; tallBitmap[i + 2] = 220; tallBitmap[i + 3] = 255
        }
        const tallPng = nativeImage.createFromBitmap(tallBitmap, { width: 32, height: 120 }).toPNG()
        await js(`(() => {const el=document.querySelector('textarea:not([disabled])');el.focus();const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(${JSON.stringify([...tallPng])})],'tall.png',{type:'image/png'}));el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));})()`)
        await until(() => js(`[...document.querySelectorAll('.markdown-selectable img')].some(img => img.complete && img.naturalWidth === 32)`))
        await js(`[...document.querySelectorAll('.markdown-selectable img')].find(img => img.naturalWidth === 32).dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}))`)
        await until(() => js(`Boolean(document.querySelector('dialog[open] img')?.naturalWidth === 32)`))
        const blankPoint = await js(`(() => {
          const dlg = document.querySelector('dialog[open]').getBoundingClientRect();
          const img = document.querySelector('dialog[open] img').getBoundingClientRect();
          const x = Math.max(20, Math.floor(img.left / 2));
          const y = Math.round(dlg.height / 2);
          return { dlgWidth: dlg.width, imgWidth: img.width, x, y, hitDialog: document.elementFromPoint(x, y) === document.querySelector('dialog[open]') };
        })()`)
        assert.ok(blankPoint.imgWidth < blankPoint.dlgWidth * 0.5, '竖长图预览框宽度应按原图比例收窄以留出两侧空白')
        assert.equal(blankPoint.hitDialog, true, '竖长图两侧黑边空白必须由 dialog 直接承接命中')
        window.webContents.sendInputEvent({ type: 'mouseDown', x: blankPoint.x, y: blankPoint.y, button: 'left', clickCount: 1 })
        window.webContents.sendInputEvent({ type: 'mouseUp', x: blankPoint.x, y: blankPoint.y, button: 'left', clickCount: 1 })
        await until(() => js(`!document.querySelector('dialog[open]')`))
        await until(() => !window.isAlwaysOnTop() && window.isMinimizable())

        await js(`[...document.querySelectorAll('.markdown-selectable img')].find(img => img.naturalWidth === 32).dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}))`)
        await until(() => js(`Boolean(document.querySelector('dialog[open]'))`))
        await until(() => window.isAlwaysOnTop() && !window.isMinimizable())
        const { BrowserWindow: OtherWin } = require('electron')
        const other = new OtherWin({ width: 240, height: 180, show: true })
        try {
          await other.loadURL('about:blank')
          other.show()
          other.focus()
          await until(() => js(`!document.querySelector('dialog[open]')`))
          assert.equal(window.isVisible(), true, '点击软件外部退出预览时主窗口不应隐藏')
          assert.equal(window.isMinimized(), false, '点击软件外部退出预览时主窗口不应最小化到任务栏')
          await sleep(300)
          assert.equal(window.isAlwaysOnTop(), false, '退出预览后应解除临时置顶')
          assert.equal(window.isMinimizable(), true, '退出预览后应恢复可最小化属性')
        } finally {
          if (!other.isDestroyed()) other.destroy()
        }
        window.show(); window.focus()
        await window.reload(); await until(() => !window.webContents.isLoading())
        await until(() => js(`Boolean([...document.querySelectorAll('button')].find(el=>el.textContent.trim()==='预览'))`))
        await js(`[...document.querySelectorAll('button')].find(el=>el.textContent.trim()==='预览').click()`)
        await until(visible)
      }
      fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true }))
      app.exit(0)
    } catch (error) { console.error(error); app.exit(1) }
  })
}
