export type AlwaysOnTopLevel =
  | 'normal'
  | 'floating'
  | 'torn-off-menu'
  | 'modal-panel'
  | 'main-menu'
  | 'status'
  | 'pop-up-menu'
  | 'screen-saver'

export interface TopmostPopupWindow {
  isDestroyed(): boolean
  isAlwaysOnTop(): boolean
  setAlwaysOnTop(flag: boolean, level?: AlwaysOnTopLevel): void
  on(event: 'hide' | 'minimize' | 'closed', listener: () => void): unknown
  removeListener(event: 'hide' | 'minimize' | 'closed', listener: () => void): unknown
}

export interface RepaintableWebContents {
  isDestroyed(): boolean
  isLoading(): boolean
  isCrashed?(): boolean
  invalidate(): void
  send?(channel: string, ...args: unknown[]): void
  getURL?(): string
  executeJavaScript?<T = unknown>(code: string): Promise<T>
  once(event: 'did-stop-loading' | 'did-finish-load' | 'did-fail-load', listener: () => void): unknown
  removeListener(event: 'did-stop-loading' | 'did-finish-load' | 'did-fail-load', listener: () => void): unknown
}

export interface RepaintableWindow {
  isDestroyed(): boolean
  webContents: RepaintableWebContents
}

const pinnedWindows = new WeakSet<TopmostPopupWindow>()
const pendingSurfaceTimers = new WeakMap<RepaintableWindow, ReturnType<typeof setTimeout>>()

/**
 * 局域网自动弹窗后将窗口固定在最上层，点击其他窗口失焦（blur）时不取消置顶；
 * 仅在用户主动缩小（minimize）、关闭/隐藏（hide）或窗口销毁（closed）后解除置顶。
 */
export function pinFileTransferPopupWindow(
  window: TopmostPopupWindow,
  platform: NodeJS.Platform = process.platform,
): void {
  if (window.isDestroyed()) return
  const level: AlwaysOnTopLevel = platform === 'win32' ? 'screen-saver' : 'floating'
  if (pinnedWindows.has(window)) {
    if (!window.isAlwaysOnTop()) window.setAlwaysOnTop(true, level)
    return
  }
  if (window.isAlwaysOnTop()) return

  pinnedWindows.add(window)
  window.setAlwaysOnTop(true, level)

  const releaseTopmost = () => {
    pinnedWindows.delete(window)
    window.removeListener('hide', releaseTopmost)
    window.removeListener('minimize', releaseTopmost)
    window.removeListener('closed', releaseTopmost)
    if (!window.isDestroyed()) window.setAlwaysOnTop(false)
  }

  window.on('hide', releaseTopmost)
  window.on('minimize', releaseTopmost)
  window.on('closed', releaseTopmost)
}

/**
 * 等待页面停止加载并完成首帧 ready-to-show（均带超时兜底），
 * 监听 did-stop-loading 以避免 loadFile() 在 did-finish-load 兑现后仍误等 3 秒。
 */
export async function waitForWindowContentReady(
  window: RepaintableWindow,
  timeoutMs = 3000,
  readyToShowPromise?: Promise<void>,
): Promise<void> {
  if (window.isDestroyed() || window.webContents.isDestroyed()) return
  if (window.webContents.isLoading()) {
    await new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
          window.webContents.removeListener('did-stop-loading', finish)
          window.webContents.removeListener('did-finish-load', finish)
          window.webContents.removeListener('did-fail-load', finish)
        }
        resolve()
      }
      const timer = setTimeout(finish, timeoutMs)
      window.webContents.once('did-stop-loading', finish)
      window.webContents.once('did-finish-load', finish)
      window.webContents.once('did-fail-load', finish)
    })
  }
  if (readyToShowPromise && !window.isDestroyed() && !window.webContents.isDestroyed()) {
    await new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(finish, Math.min(timeoutMs, 1500))
      void readyToShowPromise.then(finish, finish)
    })
  }
}

/**
 * 唤醒/显示窗口后向渲染层发送重绘提示，并合并防抖延迟触发底层合成器微调（DirectComposition 提交新帧）。
 */
export function refreshWindowSurface(
  window: RepaintableWindow,
  nudgeNative?: (win: RepaintableWindow) => unknown,
  delayMs = 60,
): void {
  if (window.isDestroyed() || window.webContents.isDestroyed()) return

  const previousTimer = pendingSurfaceTimers.get(window)
  if (previousTimer) {
    clearTimeout(previousTimer)
    pendingSurfaceTimers.delete(window)
  }

  try { window.webContents.send?.('window:repaint') } catch {}
  try { window.webContents.invalidate() } catch {}

  const commit = () => {
    pendingSurfaceTimers.delete(window)
    if (window.isDestroyed() || window.webContents.isDestroyed()) return
    try { window.webContents.send?.('window:repaint') } catch {}
    try { window.webContents.invalidate() } catch {}
    try {
      Promise.resolve(nudgeNative?.(window)).catch(() => {})
    } catch {}
  }

  if (delayMs > 0) {
    pendingSurfaceTimers.set(window, setTimeout(commit, delayMs))
  } else {
    commit()
  }
}

/**
 * 等到传输界面实际挂载。渲染器异常时重载一次，重载后也必须通过同一检查。
 */
export async function ensureWindowContentMounted(
  window: RepaintableWindow,
  reloadClipboard: () => Promise<void>,
  timeoutMs = 800,
): Promise<boolean> {
  const untilMounted = async () => {
    if (window.isDestroyed() || window.webContents.isDestroyed() || window.webContents.isCrashed?.()) return false
    const contents = window.webContents
    const url = contents.getURL?.()
    if (!url || url === 'about:blank' || !contents.executeJavaScript) return false
    let timer: ReturnType<typeof setTimeout> | undefined
    let expired = false
    const probe = async () => {
      while (!expired && !window.isDestroyed() && !contents.isDestroyed() && !contents.isCrashed?.()) {
        const mounted = await contents.executeJavaScript!<boolean>(
          `(() => {
            const list = document.querySelector('[data-testid="ft-message-list"]')
            return Boolean(list && list.getBoundingClientRect().width)
          })()`,
        ).catch(() => false)
        if (mounted) return true
        if (!expired) await new Promise(resolve => setTimeout(resolve, 50))
      }
      return false
    }
    try {
      return await Promise.race([
        probe(),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => { expired = true; resolve(false) }, timeoutMs)
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  if (await untilMounted()) return true
  if (window.isDestroyed() || window.webContents.isDestroyed()) return false
  await reloadClipboard()
  await waitForWindowContentReady(window)
  return untilMounted()
}
