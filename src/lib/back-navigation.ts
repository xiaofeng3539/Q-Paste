import { useEffect, useRef } from 'react'

export const BACK_PRIORITY = {
  MODAL: 100,
  BLOCKING_OVERLAY: 95,
  OCR_SELECT: 90,
  LIGHTBOX: 85,
  FULLSCREEN_EDITOR: 80,
  POPOVER_MENU: 75,
  SHORTCUT_RECORDING: 70,
  INLINE_EDIT: 60,
  PAGE: 50,
  PANEL: 40,
  VIEW_STATE: 30,
} as const

export type BackTriggerSource = 'dom' | 'ipc'
export type BackHandler = () => boolean | void

interface RegisteredHandler {
  id: number
  priority: number
  handler: BackHandler
}

/**
 * 分层“返回上一级”栈式调度器：
 * - 按 priority 降序、同优先级按 LIFO（后注册先触发）逐层尝试；
 * - 处理器返回 false 时向下一层透传；全部返回 false 时作为根界面安全空操作；
 * - 同一物理侧键在 Windows 上可能同时产生 DOM mouseup(button=3) 与 Electron app-command，
 *   通过跨来源短时间去重窗口折叠为单步返回，同来源连点不吞事件。
 */
export function createBackNavigationManager(
  options: { dedupeWindowMs?: number; now?: () => number } = {},
) {
  const dedupeWindowMs = options.dedupeWindowMs ?? 200
  const now = options.now ?? (() => Date.now())
  let nextId = 1
  let entries: RegisteredHandler[] = []
  let lastSource: BackTriggerSource | null = null
  let lastAt = -Infinity

  const register = (priority: number, handler: BackHandler): (() => void) => {
    const id = nextId++
    entries.push({ id, priority, handler })
    let active = true
    return () => {
      if (!active) return
      active = false
      entries = entries.filter((entry) => entry.id !== id)
    }
  }

  const dispatch = (source: BackTriggerSource): boolean => {
    const currentNow = now()
    if (lastSource !== null && source !== lastSource && currentNow - lastAt < dedupeWindowMs) {
      return false
    }
    lastSource = source
    lastAt = currentNow

    const ordered = [...entries].sort((a, b) => b.priority - a.priority || b.id - a.id)
    for (const entry of ordered) {
      if (entry.handler() !== false) return true
    }
    return false
  }

  const reset = () => {
    nextId = 1
    entries = []
    lastSource = null
    lastAt = -Infinity
  }

  return { register, dispatch, reset }
}

export const backNavigation = createBackNavigationManager()

let listenersInstalled = false

export function installQPasteBackListeners(): void {
  if (typeof window === 'undefined' || listenersInstalled) return
  listenersInstalled = true

  const onMouseDown = (event: MouseEvent) => {
    if (event.button === 3 || event.button === 4) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  const onMouseUp = (event: MouseEvent) => {
    if (event.button === 3) {
      event.preventDefault()
      event.stopPropagation()
      backNavigation.dispatch('dom')
    } else if (event.button === 4) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  const onAuxClick = (event: MouseEvent) => {
    if (event.button === 3 || event.button === 4) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  window.addEventListener('mousedown', onMouseDown, true)
  window.addEventListener('mouseup', onMouseUp, true)
  window.addEventListener('auxclick', onAuxClick, true)
  window.electronAPI?.onNavigateBack?.(() => {
    backNavigation.dispatch('ipc')
  })
}

export function useBackHandler(enabled: boolean, handler: BackHandler, priority: number): void {
  const handlerRef = useRef(handler)
  handlerRef.current = handler

  useEffect(() => {
    if (!enabled) return
    installQPasteBackListeners()
    return backNavigation.register(priority, () => handlerRef.current())
  }, [enabled, priority])
}
