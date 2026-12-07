import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import {
  ensureWindowContentMounted,
  pinFileTransferPopupWindow,
  refreshWindowSurface,
  waitForWindowContentReady,
  type AlwaysOnTopLevel,
  type RepaintableWindow,
  type TopmostPopupWindow,
} from '../electron/file-transfer/popup-topmost'

function createFakeWindow(initialAlwaysOnTop = false) {
  const emitter = new EventEmitter()
  let alwaysOnTop = initialAlwaysOnTop
  let destroyed = false
  const setAlwaysOnTop = vi.fn((flag: boolean, _level?: AlwaysOnTopLevel) => {
    alwaysOnTop = flag
  })
  const window: TopmostPopupWindow & {
    emit(event: 'blur' | 'hide' | 'minimize' | 'closed'): boolean
    listenerCount(event: string): number
    markDestroyed(): void
  } = {
    isDestroyed: () => destroyed,
    isAlwaysOnTop: () => alwaysOnTop,
    setAlwaysOnTop,
    on: (event, listener) => emitter.on(event, listener),
    removeListener: (event, listener) => emitter.removeListener(event, listener),
    emit: (event) => emitter.emit(event),
    listenerCount: (event) => emitter.listenerCount(event),
    markDestroyed: () => { destroyed = true },
  }
  return { window, setAlwaysOnTop }
}

describe('局域网自动弹窗置顶策略', () => {
  it('自动弹窗后置顶，点击其他窗口失焦（blur）不取消置顶', () => {
    const { window, setAlwaysOnTop } = createFakeWindow()
    pinFileTransferPopupWindow(window, 'win32')

    expect(window.isAlwaysOnTop()).toBe(true)
    expect(setAlwaysOnTop).toHaveBeenCalledWith(true, 'screen-saver')
    expect(window.listenerCount('blur')).toBe(0)

    window.emit('blur')
    expect(window.isAlwaysOnTop()).toBe(true)
  })

  it('主动最小化（minimize）后取消置顶并清理监听', () => {
    const { window, setAlwaysOnTop } = createFakeWindow()
    pinFileTransferPopupWindow(window, 'win32')

    window.emit('minimize')
    expect(window.isAlwaysOnTop()).toBe(false)
    expect(setAlwaysOnTop).toHaveBeenLastCalledWith(false)
    expect(window.listenerCount('hide')).toBe(0)
    expect(window.listenerCount('minimize')).toBe(0)
    expect(window.listenerCount('closed')).toBe(0)
  })

  it('主动关闭隐藏到托盘（hide）后取消置顶，再次自动弹窗重新置顶', () => {
    const { window } = createFakeWindow()
    pinFileTransferPopupWindow(window, 'win32')

    window.emit('hide')
    expect(window.isAlwaysOnTop()).toBe(false)

    pinFileTransferPopupWindow(window, 'win32')
    expect(window.isAlwaysOnTop()).toBe(true)
  })

  it('重复触发自动弹窗不重复绑定监听器', () => {
    const { window, setAlwaysOnTop } = createFakeWindow()
    pinFileTransferPopupWindow(window, 'win32')
    pinFileTransferPopupWindow(window, 'win32')
    pinFileTransferPopupWindow(window, 'win32')

    expect(setAlwaysOnTop).toHaveBeenCalledTimes(1)
    expect(window.listenerCount('hide')).toBe(1)
    expect(window.listenerCount('minimize')).toBe(1)
    expect(window.listenerCount('closed')).toBe(1)
  })

  it('窗口销毁时安全释放且不再调用 setAlwaysOnTop', () => {
    const { window, setAlwaysOnTop } = createFakeWindow()
    pinFileTransferPopupWindow(window, 'darwin')

    expect(setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating')
    window.markDestroyed()
    window.emit('closed')
    expect(setAlwaysOnTop).toHaveBeenCalledTimes(1)
  })
})

describe('局域网弹窗防白屏重绘、就绪等待与 DOM 自愈', () => {
  function createRepaintWindow(options: {
    loading?: boolean
    crashed?: boolean
    url?: string
    executeResult?: boolean
  } = {}) {
    const emitter = new EventEmitter()
    let destroyed = false
    let isLoading = options.loading ?? false
    let crashed = options.crashed ?? false
    let url = options.url ?? 'file:///D:/app/dist/index.html'
    let executeResult = options.executeResult ?? true
    const invalidate = vi.fn()
    const send = vi.fn()
    const window: RepaintableWindow & {
      finishLoad(): void
      stopLoading(): void
      destroy(): void
      setHealthy(): void
      listenerCount(event: string): number
    } = {
      isDestroyed: () => destroyed,
      webContents: {
        isDestroyed: () => destroyed,
        isLoading: () => isLoading,
        isCrashed: () => crashed,
        getURL: () => url,
        executeJavaScript: vi.fn(async () => executeResult as never),
        invalidate,
        send,
        once: (event, listener) => emitter.once(event, listener),
        removeListener: (event, listener) => emitter.removeListener(event, listener),
      },
      finishLoad: () => {
        isLoading = false
        emitter.emit('did-finish-load')
      },
      stopLoading: () => {
        isLoading = false
        emitter.emit('did-stop-loading')
      },
      destroy: () => {
        destroyed = true
      },
      setHealthy: () => {
        crashed = false
        url = 'file:///D:/app/dist/index.html'
        executeResult = true
      },
      listenerCount: (event) => emitter.listenerCount(event),
    }
    return { window, invalidate, send }
  }

  it('收到 did-stop-loading 立即放行且清理全部加载监听（不卡死 3 秒）', async () => {
    const { window } = createRepaintWindow({ loading: true })
    let resolved = false
    const pending = waitForWindowContentReady(window, 3000).then(() => { resolved = true })

    await Promise.resolve()
    expect(resolved).toBe(false)
    window.stopLoading()
    await pending
    expect(resolved).toBe(true)
    expect(window.listenerCount('did-finish-load')).toBe(0)
    expect(window.listenerCount('did-fail-load')).toBe(0)
    expect(window.listenerCount('did-stop-loading')).toBe(0)
  })

  it('未加载完成时等待 did-finish-load 及 readyToShowPromise 完成', async () => {
    const { window } = createRepaintWindow({ loading: true })
    let resolveReady!: () => void
    const readyPromise = new Promise<void>((r) => { resolveReady = r })
    let settled = false
    const pending = waitForWindowContentReady(window, 3000, readyPromise).then(() => { settled = true })

    window.finishLoad()
    await Promise.resolve()
    await Promise.resolve()
    expect(settled).toBe(false)

    resolveReady()
    await pending
    expect(settled).toBe(true)
  })

  it('已加载完成时立即放行不阻塞弹窗', async () => {
    const { window } = createRepaintWindow({ loading: false })
    await expect(waitForWindowContentReady(window, 100)).resolves.toBeUndefined()
  })

  it('唤醒重绘发送 window:repaint 并合并连续定时器，销毁后不再触发', () => {
    vi.useFakeTimers()
    try {
      const { window, invalidate, send } = createRepaintWindow({ loading: false })
      const nudgeNative = vi.fn()

      refreshWindowSurface(window, nudgeNative, 60)
      refreshWindowSurface(window, nudgeNative, 60)
      expect(send).toHaveBeenCalledTimes(2)
      expect(send).toHaveBeenCalledWith('window:repaint')
      expect(invalidate).toHaveBeenCalledTimes(2)
      expect(nudgeNative).toHaveBeenCalledTimes(0)

      vi.advanceTimersByTime(60)
      expect(send).toHaveBeenCalledTimes(3)
      expect(nudgeNative).toHaveBeenCalledTimes(1)

      window.destroy()
      refreshWindowSurface(window, nudgeNative, 60)
      vi.advanceTimersByTime(60)
      expect(nudgeNative).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ensureWindowContentMounted：正常挂载不重载；崩溃/空白页/空根节点触发重载自愈', async () => {
    const healthy = createRepaintWindow({ loading: false, executeResult: true })
    const reloadHealthy = vi.fn(async () => {})
    await expect(ensureWindowContentMounted(healthy.window, reloadHealthy)).resolves.toBe(true)
    expect(reloadHealthy).not.toHaveBeenCalled()

    for (const badCase of [
      { crashed: true, url: 'file:///D:/app/dist/index.html', executeResult: true },
      { crashed: false, url: 'about:blank', executeResult: true },
      { crashed: false, url: 'file:///D:/app/dist/index.html', executeResult: false },
    ]) {
      const broken = createRepaintWindow(badCase)
      const reload = vi.fn(async () => { broken.window.setHealthy() })
      await expect(ensureWindowContentMounted(broken.window, reload, 20)).resolves.toBe(true)
      expect(reload).toHaveBeenCalledTimes(1)
    }
    const broken = createRepaintWindow({ executeResult: false })
    const reloadBroken = vi.fn(async () => {})
    await expect(ensureWindowContentMounted(broken.window, reloadBroken, 20)).resolves.toBe(false)
    expect(reloadBroken).toHaveBeenCalledTimes(1)
  })
})
