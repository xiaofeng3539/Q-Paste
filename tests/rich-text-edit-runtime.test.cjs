// 富文本条目必须能像普通文本一样就地编辑并落库。
// Build first, then: node --test tests/rich-text-edit-runtime.test.cjs
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')

if (!process.versions.electron) {
  const { test } = require('node:test')
  test('富文本双击进入普通编辑框，支持全选、取消与保存', { timeout: 120000 }, () => {
    const output = fs.mkdtempSync(path.join(os.tmpdir(), 'qpaste-rich-edit-'))
    const env = { ...process.env, QPASTE_RICH_EDIT_OUTPUT: output }
    delete env.ELECTRON_RUN_AS_NODE
    const run = require('node:child_process').spawnSync(require('electron'), [__filename], {
      env, encoding: 'utf8', windowsHide: true, timeout: 110000,
    })
    assert.equal(run.status, 0, `${run.error || ''}\n${run.stdout}\n${run.stderr}`)
  })
} else {
  const { app, BrowserWindow } = require('electron')
  // 本机当前渲染进程沙箱无法初始化（renderer exitCode=5，连最小页面都崩），
  // 运行时用例统一关闭沙箱与硬件加速，仅用于本地验证，不影响打包产物。
  app.commandLine.appendSwitch('no-sandbox')
  app.disableHardwareAcceleration()
  const workspace = path.resolve(__dirname, '..')
  const root = process.env.QPASTE_SMOKE_APP_ROOT || workspace
  const output = process.env.QPASTE_RICH_EDIT_OUTPUT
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
      const js = (code) => win.webContents.executeJavaScript(`(async () => (${code}))()`)

      await until(() => js(`Boolean(document.querySelector('button[title="设置"]'))`), 'app ready')
      const inserted = await js(`window.electronAPI.insertItem({
        type: 'html',
        content: '<p><strong>RT-EDIT</strong> 原文</p>',
        preview: 'RT-EDIT 原文',
        charCount: 10,
        storageSize: 24,
        createdAt: new Date().toLocaleString('sv-SE').replace('T', ' ').slice(0, 19),
        sourceApp: 'rich-edit-test',
      })`)
      const id = inserted?.id ?? (await js(`(await window.electronAPI.getItems({ limit: 5, offset: 0 })).find((it) => it.preview.includes('RT-EDIT'))?.id`))
      assert.ok(id, '富文本记录应已写入数据库')
      // 主进程通知渲染层刷新列表（与真实剪贴板捕获同一条通道）
      win.webContents.send('clipboard-changed', {
        id, type: 'html', preview: 'RT-EDIT 原文', charCount: 10, storageSize: 24,
        createdAt: new Date().toLocaleString('sv-SE').replace('T', ' ').slice(0, 19),
        sourceApp: 'rich-edit-test', fromCapture: true,
      })

      // 选中记录后默认只显示富文本预览，双击才挂载普通文本编辑框。
      await until(() => js('Boolean(document.querySelector(' + JSON.stringify('[data-id="' + id + '"] button') + '))'), 'list item')
      await js('document.querySelector(' + JSON.stringify('[data-id="' + id + '"] button') + ').click()')
      const frame = 'document.querySelector(\'iframe[title="rich-text-preview"]\')'
      const area = 'document.querySelector("textarea")'
      await until(() => js('Boolean(' + frame + ')'), 'rich preview')
      assert.equal(await js('Boolean(' + area + ')'), false)

      const protocol = win.webContents.debugger
      protocol.attach('1.3')
      let editorSession
      protocol.on('message', (_event, method, params) => {
        if (method === 'Target.attachedToTarget' && params.targetInfo.type === 'iframe') {
          editorSession = params.sessionId
        }
      })
      await protocol.sendCommand('Target.setAutoAttach', {
        autoAttach: true, waitForDebuggerOnStart: false, flatten: true,
      })
      const open = async () => {
        await until(async () => {
          if (await js('Boolean(' + area + ') && document.activeElement === ' + area)) return true
          if (!editorSession) return false
          await protocol.sendCommand('Runtime.evaluate', {
            expression: 'if (document.readyState === "complete" && document.body?.innerText.includes("RT-EDIT")) { document.body.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })) }',
          }, editorSession)
          return false
        }, 'focused plain editor')
      }
      const change = (value) => js('(() => { const editor = ' + area
        + '; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(editor, '
        + JSON.stringify(value) + '); editor.dispatchEvent(new Event("input", { bubbles: true })); })()')
      const key = (value, ctrl = false) => js(area + '.dispatchEvent(new KeyboardEvent("keydown", { key: '
        + JSON.stringify(value) + ', ctrlKey: ' + ctrl + ', bubbles: true, cancelable: true }))')
      const readContent = () => js('window.electronAPI.getItemContent(' + Number(id) + ')')

      await open()
      assert.equal(await js(area + '.value'), 'RT-EDIT 原文')
      assert.equal(await js(area + '.selectionStart'), 0)
      assert.equal(await js(area + '.selectionEnd'), 'RT-EDIT 原文'.length)
      await change('取消此修改')
      await key('Escape')
      await until(() => js('Boolean(' + frame + ')'), 'cancel returns to rich preview')
      assert.equal(await readContent(), '<p><strong>RT-EDIT</strong> 原文</p>')

      await open()
      await change('RT-EDIT 新文 <b> &\n下一行')
      await key('s', true)
      const saved = await until(async () => {
        const content = await readContent()
        return content.includes('下一行') ? content : null
      }, 'saved plain edit')
      assert.match(saved, /&lt;b&gt; &amp;<br>下一行/)
      await until(() => js('Boolean(' + frame + ')'), 'save returns to rich preview')
      const row = await js('(await window.electronAPI.getItems({ limit: 20, offset: 0 })).find(it => it.id === ' + Number(id) + ')')
      assert.equal(row.preview, 'RT-EDIT 新文 <b> &\n下一行')

      await open()
      assert.equal(await js(area + '.value'), 'RT-EDIT 新文 <b> &\n下一行')
      await change('RT-EDIT 失焦保存')
      await js(area + '.blur()')
      await until(async () => (await readContent()).includes('失焦保存'), 'save on blur')
      fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, id }))
      for (const window of BrowserWindow.getAllWindows()) window.destroy()
      app.exit(0)
    } catch (error) {
      fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: false, error: String((error && error.stack) || error) }))
      console.error(error)
      app.exit(1)
    }
  })
}
