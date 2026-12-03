import { describe, expect, it, vi } from 'vitest'
import { resolveBackNavigationChannel } from '../electron/back-navigation'
import { BACK_PRIORITY, createBackNavigationManager } from '../src/lib/back-navigation'

describe('鼠标侧键返回上一级路由与调度器', () => {
  it('按当前页面 URL 将后退通道路由到对应模式页面', () => {
    expect(resolveBackNavigationChannel('file:///D:/app/dist/floral/index.html')).toBe('floral:event:back')
    expect(resolveBackNavigationChannel('file:///D:/app/dist/floral/index.html?view=notepad')).toBe('floral:event:back')
    expect(resolveBackNavigationChannel('file:///D:/app/dist/index.html')).toBe('app:navigate-back')
    expect(resolveBackNavigationChannel('http://localhost:5173/')).toBe('app:navigate-back')
  })

  it('按优先级降序与同级 LIFO 执行，并仅对返回 false 的处理器透传', () => {
    let clock = 1000
    const manager = createBackNavigationManager({ dedupeWindowMs: 200, now: () => clock })
    const log: string[] = []

    const unregPage = manager.register(BACK_PRIORITY.PAGE, () => {
      log.push('page')
    })
    const unregFirstModal = manager.register(BACK_PRIORITY.MODAL, () => {
      log.push('modal-1')
    })
    const unregSecondModal = manager.register(BACK_PRIORITY.MODAL, () => {
      log.push('modal-2')
      return false
    })

    // modal-2 返回 false 时透传给同优先级上一个活跃的 modal-1，不会直接穿到 page
    expect(manager.dispatch('dom')).toBe(true)
    expect(log).toEqual(['modal-2', 'modal-1'])

    unregFirstModal()
    unregSecondModal()
    clock += 300
    expect(manager.dispatch('ipc')).toBe(true)
    expect(log).toEqual(['modal-2', 'modal-1', 'page'])

    unregPage()
    clock += 300
    // 根界面全部返回 false 或无处理器时安全无动作
    manager.register(BACK_PRIORITY.VIEW_STATE, () => false)
    expect(manager.dispatch('dom')).toBe(false)
  })

  it('跨来源（dom vs ipc）在去重窗口内折叠为一次返回，同来源连点不吞事件', () => {
    let clock = 5000
    const manager = createBackNavigationManager({ dedupeWindowMs: 200, now: () => clock })
    const spy = vi.fn()
    manager.register(BACK_PRIORITY.PANEL, spy)

    expect(manager.dispatch('dom')).toBe(true)
    clock += 40
    expect(manager.dispatch('ipc')).toBe(false)
    expect(spy).toHaveBeenCalledTimes(1)

    // 同来源连续点击允许连续返回，不受跨来源去重影响
    clock += 40
    expect(manager.dispatch('dom')).toBe(true)
    clock += 40
    expect(manager.dispatch('dom')).toBe(true)
    expect(spy).toHaveBeenCalledTimes(3)

    // 超过 200ms 窗口后，其他来源可再次触发并保持反向跨来源去重
    clock += 200
    expect(manager.dispatch('ipc')).toBe(true)
    clock += 40
    expect(manager.dispatch('dom')).toBe(false)
    clock += 40
    expect(manager.dispatch('ipc')).toBe(true)
    expect(spy).toHaveBeenCalledTimes(5)
  })

  it('注销函数具备幂等性，重复调用不影响其余层', () => {
    const manager = createBackNavigationManager()
    const outer = vi.fn()
    const inner = vi.fn()
    manager.register(BACK_PRIORITY.PAGE, outer)
    const unregInner = manager.register(BACK_PRIORITY.MODAL, inner)

    unregInner()
    unregInner()

    expect(manager.dispatch('dom')).toBe(true)
    expect(inner).not.toHaveBeenCalled()
    expect(outer).toHaveBeenCalledTimes(1)
  })
})
