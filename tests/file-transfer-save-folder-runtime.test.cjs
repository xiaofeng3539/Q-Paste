const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

if (!process.versions.electron) {
  require('node:test').test('局域网保存路径支持打开、复制、错误提示和存储迁移', { timeout: 35000 }, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qpaste-save-folder-'))
    for (const phase of ['initial', 'migrated']) {
      const env = { ...process.env, QPASTE_FOLDER_ROOT: root, QPASTE_FOLDER_PHASE: phase }
      delete env.ELECTRON_RUN_AS_NODE
      const run = require('node:child_process').spawnSync(require('electron'), [__filename], {
        env,
        encoding: 'utf8', windowsHide: true, timeout: 16000,
      })
      assert.equal(run.status, 0, String(run.error ?? '') + run.stdout + run.stderr)
      console.log(run.stdout.split('\n').filter(line => line.startsWith('Save folder verified:')).join('\n'))
    }
    assert.ok(fs.existsSync(path.join(root, 'migrated-ok')))
  })
} else {
  const { app, BrowserWindow, clipboard, shell } = require('electron')
  const root = process.env.QPASTE_FOLDER_ROOT
  const migrated = process.env.QPASTE_FOLDER_PHASE === 'migrated'
  const target = path.join(root, '新 位置 (测试) & 保存')
  const workspace = process.env.QPASTE_SMOKE_APP_ROOT || path.resolve(__dirname, '..')
  const opened = []
  let copied = ''
  let shellFailure = false
  app.setPath('userData', path.join(root, '测试 & 用户'))
  app.getAppPath = () => workspace
  const getPath = app.getPath.bind(app)
  app.getPath = key => key === 'documents' ? root : getPath(key)
  app.setLoginItemSettings = () => {}
  app.relaunch = () => {}
  clipboard.writeText = text => { copied = text }
  const openPath = shell.openPath.bind(shell)
  shell.openPath = async (folder) => {
    assert.ok(fs.statSync(folder).isDirectory())
    const error = shellFailure ? 'Access denied' : process.env.QPASTE_TEST_OPEN_EXPLORER ? await openPath(folder) : ''
    opened.push({ folder, error })
    return error
  }
  require(path.join(workspace, 'dist-electron/main.js'))

  async function until(read, label) {
    for (let i = 0; i < 100; i++) {
      if (await read()) return
      await new Promise(resolve => setTimeout(resolve, 45))
    }
    throw new Error('Timed out: ' + label)
  }
  app.whenReady().then(async () => {
    try {
      await until(() => BrowserWindow.getAllWindows()[0], 'main window')
      const { webContents } = BrowserWindow.getAllWindows()[0]
      const pc = code => webContents.executeJavaScript(`(async () => (${code}))()`)
      const click = selector => pc(`document.querySelector(${JSON.stringify(selector)}).click()`)
      const pathButton = '[data-testid="ft-save-path"]'
      const folderButton = 'button[aria-label="打开保存文件夹"]'
      const copyButton = 'button[aria-label="复制路径"]'
      await until(() => pc('Boolean(document.querySelector(\'button[title="设置"]\'))').catch(() => false), 'settings button')
      await click('button[title="设置"]')
      await pc(`[...document.querySelectorAll('button')].find(button => button.textContent.trim() === '局域网文件传输').click()`)
      const folder = await pc('window.electronAPI.ftGetActivePath()')
      assert.equal(path.basename(folder), '手机传到电脑')
      if (migrated) assert.equal(folder, path.join(target, '03 接收的文件', '手机传到电脑'))
      await until(() => pc(`document.querySelector(${JSON.stringify(pathButton)})?.textContent === ${JSON.stringify(folder)}`), 'show the active save path')
      fs.rmdirSync(folder)
      await click(pathButton)
      await until(() => opened.length === 1, 'open path text')
      assert.deepEqual(opened[0], { folder, error: '' })
      assert.ok(fs.statSync(folder).isDirectory())
      await click(folderButton)
      await until(() => opened.length === 2, 'open the folder icon')
      assert.deepEqual(opened[1], { folder, error: '' })
      await click(copyButton)
      await until(() => copied === folder, 'copy the complete path')
      if (!migrated) {
        fs.rmdirSync(folder)
        fs.writeFileSync(folder, 'keep this file')
        await click(folderButton)
        await until(() => pc(`document.querySelector('[role="alert"]')?.textContent.includes('无法打开保存文件夹')`), 'show inaccessible target')
        assert.equal(opened.length, 2)
        assert.equal(fs.readFileSync(folder, 'utf8'), 'keep this file')
        fs.unlinkSync(folder)
        fs.mkdirSync(folder)
        shellFailure = true
        await click(folderButton)
        await until(() => opened.length === 3, 'attempt to open before a shell error')
        await until(() => pc(`document.querySelector('[role="alert"]')?.textContent.includes('无法打开保存文件夹')`), 'report shell error')
        console.log('Save folder verified: ' + folder)
        const migration = await pc(`window.electronAPI.changeStoragePath(${JSON.stringify(target)})`).catch(error => {
          if (!String(error).includes('Render frame was disposed before the request completed')) throw error
          const pointer = path.join(app.getPath('userData'), 'q-paste-storage-root.json')
          assert.equal(JSON.parse(fs.readFileSync(pointer, 'utf8')).rootPath, target)
          return { success: true }
        })
        assert.equal(migration.success, true, migration.error)
        return
      }
      console.log('Save folder verified: ' + folder)
      fs.writeFileSync(path.join(root, 'migrated-ok'), 'ok')
      app.quit()
    } catch (error) {
      console.error(error)
      app.exit(1)
    }
  })
}
