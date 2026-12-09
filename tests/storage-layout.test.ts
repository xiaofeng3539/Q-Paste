import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { getStorageLayout, isPathInside } from '../src/main/storage-layout'

describe('统一存储布局', () => {
  it('将每种数据放入固定子目录', () => {
    const root = path.resolve('D:\\Q-Paste 数据')
    const layout = getStorageLayout(root)

    const applicationData = path.join(root, '05 软件数据（请勿删除）')
    const maintenance = path.join(root, '07 日志与备份')
    expect(layout.dbPath).toBe(path.join(applicationData, '数据库', 'q-paste.db'))
    expect(layout.backupsDir).toBe(path.join(maintenance, '数据库备份'))
    expect(layout.messagesDir).toBe(path.join(root, '01 文字消息'))
    expect(layout.imagesDir).toBe(path.join(root, '02 图片消息'))
    expect(layout.textsDir).toBe(path.join(applicationData, '长文本'))
    expect(layout.transfersDir).toBe(path.join(root, '03 接收的文件', '手机传到电脑'))
    expect(layout.exportsDir).toBe(path.join(maintenance, '手动导出'))
    expect(layout.logsDir).toBe(path.join(maintenance, '运行日志'))
    expect(layout.syncStatePath).toBe(path.join(applicationData, '同步', 'cloud-sync-state.json'))
    expect(layout.tempDir).toBe(path.join(root, '06 缓存（可清理）'))
    expect(layout.configPath).toBe(path.join(applicationData, '配置', 'q-paste-config.json'))
  })

  it('仅接受目录内部的路径', () => {
    const root = path.resolve('D:\\Q-Paste 数据', 'temp')
    expect(isPathInside(root, path.join(root, 'upload-a'))).toBe(true)
    expect(isPathInside(root, path.resolve(root, '..', 'outside.txt'))).toBe(false)
  })
})
