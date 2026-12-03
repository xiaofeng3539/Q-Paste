import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createImagePreviewWindowController,
  type ImagePreviewHostWindow,
} from '../electron/floral/image-preview-window'

function createFakeHostWindow(initial: { alwaysOnTop?: boolean; minimizable?: boolean } = {}) {
  const windowEmitter = new EventEmitter()
  const webContentsEmitter = new EventEmitter()
  let destroyed = false
  let visible = true
  let minimized = false
  let focused = true
  let alwaysOnTop = initial.alwaysOnTop ?? false
  let minimizable = initial.minimizable ?? true

  const setAlwaysOnTop = vi.fn((flag: boolean) => {
    alwaysOnTop = flag
  })
  const setMinimizable = vi.fn((flag: boolean) => {
    minimizable = flag
  })
  const restore = vi.fn(() => {
    minimized = false
  })
  const show = vi.fn(() => {
    visible = true
  })
  const focus = vi.fn(() => {
    focused = true
  })
  const moveTop = vi.fn()
  const send = vi.fn()

  const hostWindow: ImagePreviewHostWindow & {
    emitWindow(event: 'blur' | 'minimize' | 'hide' | 'closed'): void
    emitWebContents(event: 'did-navigate' | 'render-process-gone'): void
    setFocused(value: boolean): void
    setMinimizedState(value: boolean): void
    setVisibleState(value: boolean): void
    markDestroyed(): void
    windowListenerCount(event: string): number
    webContentsListenerCount(event: string): number
  } = {
    isDestroyed: () => destroyed,
    isVisible: () => visible,
    isMinimized: () => minimized,
    isFocused: () => focused,
    isAlwaysOnTop: () => alwaysOnTop,
    isMinimizable: () => minimizable,
    show,
    restore,
    focus,
    moveTop,
    setAlwaysOnTop,
    setMinimizable,
    on: (event, listener) => windowEmitter.on(event, listener),
    removeListener: (event, listener) => windowEmitter.removeListener(event, listener),
    emitWindow: (event) => {
      windowEmitter.emit(event)
    },
    emitWebContents: (event) => {
      webContentsEmitter.emit(event)
    },
    setFocused: (value) => {
      focused = value
    },
    setMinimizedState: (value) => {
      minimized = value
    },
    setVisibleState: (value) => {
      visible = value
    },
    markDestroyed: () => {
      destroyed = true
    },
    windowListenerCount: (event) => windowEmitter.listenerCount(event),
    webContentsListenerCount: (event) => webContentsEmitter.listenerCount(event),
    webContents: {
      isDestroyed: () => destroyed,
      send,
      on: (event, listener) => webContentsEmitter.on(event, listener),
      removeListener: (event, listener) => webContentsEmitter.removeListener(event, listener),
    },
  }

  return {
    hostWindow,
    setAlwaysOnTop,
    setMinimizable,
    restore,
    show,
    focus,
    moveTop,
    send,
  }
}

describe('花笺图片预览宿主窗口控制器', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('进入预览置顶并禁止最小化，主动关闭预览后立即恢复原状态并清理监听', () => {
    const raiseTopmost = vi.fn(() => true)
    const controller = createImagePreviewWindowController({
      platform: 'win32',
      raiseTopmost,
    })
    const { hostWindow, setAlwaysOnTop, setMinimizable } = createFakeHostWindow()

    controller.setActive(hostWindow, true)
    expect(controller.isActive(hostWindow)).toBe(true)
    expect(hostWindow.isAlwaysOnTop()).toBe(true)
    expect(setAlwaysOnTop).toHaveBeenLastCalledWith(true, 'screen-saver')
    expect(raiseTopmost).toHaveBeenCalledTimes(1)
    expect(hostWindow.isMinimizable()).toBe(false)
    expect(setMinimizable).toHaveBeenLastCalledWith(false)

    controller.setActive(hostWindow, false)
    expect(controller.isActive(hostWindow)).toBe(false)
    expect(hostWindow.isAlwaysOnTop()).toBe(false)
    expect(hostWindow.isMinimizable()).toBe(true)
    expect(hostWindow.windowListenerCount('blur')).toBe(0)
    expect(hostWindow.windowListenerCount('minimize')).toBe(0)
    expect(hostWindow.windowListenerCount('hide')).toBe(0)
    expect(hostWindow.windowListenerCount('closed')).toBe(0)
    expect(hostWindow.webContentsListenerCount('did-navigate')).toBe(0)
    expect(hostWindow.webContentsListenerCount('render-process-gone')).toBe(0)
  })

  it('原先已置顶（如钉屏便签/磁贴）的窗口退出预览后仍保留置顶', () => {
    const controller = createImagePreviewWindowController({ platform: 'win32' })
    const { hostWindow } = createFakeHostWindow({ alwaysOnTop: true, minimizable: false })

    controller.setActive(hostWindow, true)
    expect(hostWindow.isAlwaysOnTop()).toBe(true)

    controller.setActive(hostWindow, false)
    expect(hostWindow.isAlwaysOnTop()).toBe(true)
    expect(hostWindow.isMinimizable()).toBe(false)
  })

  it('预览期间若系统或代码触发 minimize，会立即还原并保持置顶', () => {
    const controller = createImagePreviewWindowController({ platform: 'win32' })
    const { hostWindow, restore, show, focus } = createFakeHostWindow()

    controller.setActive(hostWindow, true)
    hostWindow.setMinimizedState(true)
    hostWindow.setVisibleState(false)
    hostWindow.emitWindow('minimize')

    expect(restore).toHaveBeenCalled()
    expect(show).toHaveBeenCalled()
    expect(focus).toHaveBeenCalled()
    expect(hostWindow.isMinimized()).toBe(false)
    expect(hostWindow.isAlwaysOnTop()).toBe(true)
  })

  it('窗口失焦（点击软件外部区域）时通知渲染层关闭预览，并延迟恢复 minimizable', () => {
    vi.useFakeTimers()
    const controller = createImagePreviewWindowController({
      platform: 'win32',
      blurRestoreDelayMs: 220,
    })
    const { hostWindow, send } = createFakeHostWindow({ alwaysOnTop: false, minimizable: true })

    controller.setActive(hostWindow, true)
    hostWindow.setFocused(false)
    hostWindow.emitWindow('blur')

    expect(send).toHaveBeenCalledWith('floral:event:image-preview-close', null)
    expect(controller.isActive(hostWindow)).toBe(false)
    expect(hostWindow.isAlwaysOnTop()).toBe(false)
    expect(hostWindow.isMinimizable()).toBe(false)

    vi.advanceTimersByTime(220)
    expect(hostWindow.isMinimizable()).toBe(true)
  })

  it('失焦后 220ms 内再次进入预览并正常退出，不会丢失原始 minimizable=true 状态', () => {
    vi.useFakeTimers()
    const controller = createImagePreviewWindowController({
      platform: 'win32',
      blurRestoreDelayMs: 220,
    })
    const { hostWindow } = createFakeHostWindow({ alwaysOnTop: false, minimizable: true })

    controller.setActive(hostWindow, true)
    hostWindow.setFocused(false)
    hostWindow.emitWindow('blur')
    expect(hostWindow.isMinimizable()).toBe(false)

    hostWindow.setFocused(true)
    controller.setActive(hostWindow, true)
    vi.advanceTimersByTime(300)
    expect(hostWindow.isMinimizable()).toBe(false)

    controller.setActive(hostWindow, false)
    expect(hostWindow.isMinimizable()).toBe(true)
  })

  it('页面导航、窗口隐藏及销毁都会安全停用预览并清理监听器', () => {
    const controller = createImagePreviewWindowController({ platform: 'darwin' })
    const { hostWindow, send } = createFakeHostWindow()

    controller.setActive(hostWindow, true)
    hostWindow.emitWebContents('did-navigate')
    expect(controller.isActive(hostWindow)).toBe(false)
    expect(hostWindow.isAlwaysOnTop()).toBe(false)

    controller.setActive(hostWindow, true)
    hostWindow.emitWindow('hide')
    expect(send).toHaveBeenCalledWith('floral:event:image-preview-close', null)
    expect(controller.isActive(hostWindow)).toBe(false)

    controller.setActive(hostWindow, true)
    hostWindow.markDestroyed()
    hostWindow.emitWindow('closed')
    expect(controller.isActive(hostWindow)).toBe(false)
  })
})
