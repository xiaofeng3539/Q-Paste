import type { AlwaysOnTopLevel } from '../file-transfer/popup-topmost'

export interface ImagePreviewWebContents {
  isDestroyed(): boolean
  send(channel: string, ...args: unknown[]): void
  on(event: 'did-navigate' | 'render-process-gone', listener: (...args: any[]) => void): unknown
  removeListener(event: 'did-navigate' | 'render-process-gone', listener: (...args: any[]) => void): unknown
}

export interface ImagePreviewHostWindow {
  isDestroyed(): boolean
  isVisible(): boolean
  isMinimized(): boolean
  isFocused(): boolean
  isAlwaysOnTop(): boolean
  isMinimizable(): boolean
  show(): void
  restore(): void
  focus(): void
  moveTop(): void
  setAlwaysOnTop(flag: boolean, level?: AlwaysOnTopLevel): void
  setMinimizable(minimizable: boolean): void
  on(event: 'blur' | 'minimize' | 'hide' | 'closed', listener: (...args: any[]) => void): unknown
  removeListener(event: 'blur' | 'minimize' | 'hide' | 'closed', listener: (...args: any[]) => void): unknown
  webContents: ImagePreviewWebContents
}

interface ActivePreviewWindowState {
  previousAlwaysOnTop: boolean
  previousMinimizable: boolean
  cleanupListeners: () => void
}

interface PendingMinimizableRestore {
  timer: ReturnType<typeof setTimeout>
  value: boolean
}

export interface ImagePreviewWindowControllerOptions {
  platform?: NodeJS.Platform
  raiseTopmost?: (window: ImagePreviewHostWindow) => boolean
  blurRestoreDelayMs?: number
}

/**
 * 协调花笺图片大图预览期间的宿主窗口行为：
 * - 进入预览后置顶窗口并禁止最小化，防止点击或焦点切换导致窗口缩小到任务栏或沉到底层；
 * - 窗口失焦（点击软件外部区域）时通知渲染层退出预览并恢复原窗口状态，延迟恢复 minimizable 以避开 Windows 任务栏点击触发最小化；
 * - 窗口导航、隐藏或关闭时自动幂等清理状态与监听。
 */
export function createImagePreviewWindowController(
  options: ImagePreviewWindowControllerOptions = {},
) {
  const platform = options.platform ?? process.platform
  const level: AlwaysOnTopLevel = platform === 'win32' ? 'screen-saver' : 'floating'
  const blurRestoreDelayMs = options.blurRestoreDelayMs ?? 220
  const activeStates = new WeakMap<ImagePreviewHostWindow, ActivePreviewWindowState>()
  const pendingMinimizableRestores = new WeakMap<ImagePreviewHostWindow, PendingMinimizableRestore>()

  const enforcePreviewState = (window: ImagePreviewHostWindow) => {
    if (window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    if (!window.isVisible()) window.show()
    window.setAlwaysOnTop(true, level)
    if (!options.raiseTopmost?.(window)) window.moveTop()
    window.setMinimizable(false)
  }

  const clearPendingMinimizableRestore = (window: ImagePreviewHostWindow): boolean | undefined => {
    const pending = pendingMinimizableRestores.get(window)
    if (!pending) return undefined
    clearTimeout(pending.timer)
    pendingMinimizableRestores.delete(window)
    return pending.value
  }

  const deactivate = (window: ImagePreviewHostWindow, { viaBlur }: { viaBlur: boolean }) => {
    const state = activeStates.get(window)
    if (!state) return
    activeStates.delete(window)
    state.cleanupListeners()

    if (window.isDestroyed()) {
      clearPendingMinimizableRestore(window)
      return
    }

    if (state.previousAlwaysOnTop) {
      window.setAlwaysOnTop(true, level)
    } else {
      window.setAlwaysOnTop(false)
    }

    clearPendingMinimizableRestore(window)
    if (viaBlur && blurRestoreDelayMs > 0) {
      const timer = setTimeout(() => {
        pendingMinimizableRestores.delete(window)
        if (!window.isDestroyed() && !activeStates.has(window)) {
          window.setMinimizable(state.previousMinimizable)
        }
      }, blurRestoreDelayMs)
      pendingMinimizableRestores.set(window, { timer, value: state.previousMinimizable })
    } else {
      window.setMinimizable(state.previousMinimizable)
    }
  }

  const setActive = (window: ImagePreviewHostWindow, active: boolean) => {
    if (!active) {
      deactivate(window, { viaBlur: false })
      return
    }
    if (window.isDestroyed()) return

    const preservedMinimizable = clearPendingMinimizableRestore(window)
    if (activeStates.has(window)) {
      enforcePreviewState(window)
      return
    }

    const previousAlwaysOnTop = window.isAlwaysOnTop()
    const previousMinimizable = preservedMinimizable ?? window.isMinimizable()

    // Attach listeners only after lifting/restoring the window so activation does not emit a false blur.
    enforcePreviewState(window)

    const onBlur = () => {
      if (!activeStates.has(window) || window.isDestroyed() || window.isFocused()) return
      if (!window.webContents.isDestroyed()) {
        window.webContents.send('floral:event:image-preview-close', null)
      }
      deactivate(window, { viaBlur: true })
    }

    const keepPreviewUnminimized = () => {
      if (!activeStates.has(window) || window.isDestroyed()) return
      enforcePreviewState(window)
      window.focus()
    }

    const onMinimize = () => {
      keepPreviewUnminimized()
      setImmediate(keepPreviewUnminimized)
    }

    const onHide = () => {
      if (!activeStates.has(window)) return
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send('floral:event:image-preview-close', null)
      }
      deactivate(window, { viaBlur: false })
    }

    const onExitCleanup = () => {
      deactivate(window, { viaBlur: false })
    }

    const cleanupListeners = () => {
      window.removeListener('blur', onBlur)
      window.removeListener('minimize', onMinimize)
      window.removeListener('hide', onHide)
      window.removeListener('closed', onExitCleanup)
      if (!window.webContents.isDestroyed()) {
        window.webContents.removeListener('did-navigate', onExitCleanup)
        window.webContents.removeListener('render-process-gone', onExitCleanup)
      }
    }

    activeStates.set(window, {
      previousAlwaysOnTop,
      previousMinimizable,
      cleanupListeners,
    })

    window.on('blur', onBlur)
    window.on('minimize', onMinimize)
    window.on('hide', onHide)
    window.on('closed', onExitCleanup)
    if (!window.webContents.isDestroyed()) {
      window.webContents.on('did-navigate', onExitCleanup)
      window.webContents.on('render-process-gone', onExitCleanup)
    }
  }

  const isActive = (window: ImagePreviewHostWindow): boolean => activeStates.has(window)

  return { setActive, isActive }
}
