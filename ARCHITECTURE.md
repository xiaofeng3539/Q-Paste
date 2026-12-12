# Q-Paste 架构

本文件描述 `main` 的桌面实现。Android 分支状态见 [ROADMAP.md](ROADMAP.md)。

## 入口与进程

| 层 | 入口 | 职责 |
| --- | --- | --- |
| Electron 主进程 | [electron/main.ts](electron/main.ts) | 单实例、启动与退出、托盘、全局快捷键、窗口和模式、IPC、更新与各服务编排 |
| Preload | [electron/preload.ts](electron/preload.ts)、[src/types.ts](src/types.ts) | 通过 `electronAPI` 暴露最小 IPC 能力及渲染层类型 |
| 剪贴板界面 | [src/main.tsx](src/main.tsx)、[src/App.tsx](src/App.tsx)、[src/components/](src/components/) | 历史、金库、搜索、详情、设置、OCR 和电脑端传输聊天 |
| 花笺界面 | [vendor/floral-notepaper/](vendor/floral-notepaper/) | 集成笔记前端，Vite 输出 `dist/floral/`，桌面运行时通过 Electron shim 对接宿主 |
| 数据库后台任务 | [electron/database-client.ts](electron/database-client.ts)、[electron/database-worker.ts](electron/database-worker.ts)、[src/main/database-tasks.ts](src/main/database-tasks.ts) | 恢复、备份、导入导出及云备份等重操作，经 worker 执行 |

## 数据与功能流

| 流向 | 实现与约束 |
| --- | --- |
| 系统剪贴板 → 历史 → 界面 | [electron/system-clipboard.ts](electron/system-clipboard.ts) 读取系统剪贴板，Windows 支持原生变化通知，其他路径保留轮询降级。主进程通过 [clipboard-capture.ts](src/main/clipboard-capture.ts) 与 [history-write.ts](src/main/history-write.ts) 处理类型、去重和写入。历史优先加载摘要，详情按 ID 取正文。 |
| 历史 → 数据目录 | [native-database.ts](src/main/native-database.ts) 用 `node:sqlite` 打开 SQLite，写模式使用 WAL。数据库保存元数据、正文及文件引用。[storage-layout.ts](src/main/storage-layout.ts) 定义中文目录，[history-images.ts](src/main/history-images.ts) 按年月保存图片，并解析逻辑引用 `images/…`。[text-archive.ts](src/main/text-archive.ts) 记录受变更影响的日期，数据库线程按天重建可读 TXT。长文本引用沿用 `texts/…`。 |
| 手机网页 ↔ 电脑 | [electron/file-transfer/server.ts](electron/file-transfer/server.ts) 提供 HTTP、上传下载、轮询与 WebSocket，加载 [mobile-page.html](electron/file-transfer/mobile-page.html)。手机快捷入口请求主进程唤起窗口，主进程通过 IPC 切换到传输页，确认聊天列表挂载后显示窗口。[popup-topmost.ts](electron/file-transfer/popup-topmost.ts) 负责就绪、恢复和置顶。接收内容按设置保存、录入历史或复制。 |
| 本地历史 ↔ WebDAV | [SyncEngine.ts](src/main/sync/SyncEngine.ts) 编排同步、游标和删除墓碑，[WebDavService.ts](src/main/sync/WebDavService.ts) 发网络请求，[types.ts](src/main/sync/types.ts) 定义协议与配置。云端全量备份是数据库后台任务，和增量同步分开。 |
| 历史 → 花笺 | 主进程切换主窗口页面，通过 `floral:invoke` 接入 [electron/floral/](electron/floral/)，其中笔记持久化由 `notes-store.ts` 管理，剪贴板导入通过宿主桥接。Tauri 源码保留在上游目录，当前 Q-Paste 安装包使用 Electron。 |
| 图片 → OCR → 文本 | [OcrRegionSelector.tsx](src/components/OcrRegionSelector.tsx) 选择图片区域，[ocr.ts](src/lib/ocr.ts) 管裁剪与识别 worker。主进程提供本地模型路径，打包资源来自 [build/ocr/](build/ocr/)。识别结果可复制、保存或写入图片搜索索引。 |

Windows 接收手机图片时，[ordered-images.ts](electron/file-transfer/ordered-images.ts) 在首块建立上传会话时预留文件名，并通过主进程把序号写进现有配置。手机网页复用串行上传队列。图片先写临时文件，完成后发布到传输目录。

桌面聊天是否打开由主进程记录，窗口打开、切换和恢复时保留当前记录。手机网页的「开始新会话」通过同源请求携带会话 ID。服务端同步去重并清理聊天，再唤起电脑，桌面渲染层释放旧预览缓存。手机新发送等待会话请求确认，已开始的上传和下载令牌继续有效。

局域网设置通过 `ft:open-save-folder` 请求主进程打开保存目录。主进程使用接收服务的同一存储路径，创建缺失的目录后交给系统打开。

升级时，[storage-migration.ts](src/main/storage-migration.ts) 保留旧源，复制旧版目录并用 SQLite 快照读取 WAL 中的数据。在暂存目录更新历史图片引用和已复制的接收文件路径，成功后切换根目录指针。旧版图片引用仍可从软件数据中的副本读取。手动换目录复用暂存流程及接收文件路径更新。局域网序号仍由配置持久化，传输协议沿用现有实现。

## 改动前重点核对

- **剪贴板与窗口**。核对 Windows 通知、直接粘贴、前台焦点、隐藏到托盘、最小化恢复和模式切换。Windows 原生接口集中在 [direct-paste.ts](electron/direct-paste.ts) 与系统适配层。测试覆盖 DOM 与实际 Windows 窗口表面。
- **持久化与同步**。保留旧库、数据目录指针、序列化格式、同步标识、敏感条目规则和失败恢复。更改文件引用时同时核对备份、导入、迁移与清理。
- **IPC、局域网与富文本**。核对调用方、来源检查和消息格式。富文本预览使用 sandbox 和 CSP，手机网页与文件服务边界保持现有请求校验。
- **花笺和打包**。核对 [上游基线与许可](vendor/floral-notepaper/UPSTREAM.md)、宿主 shim、花笺数据迁移及两个模式入口。根 Vite 构建会清理 `dist`，先主界面再花笺。

## 构建与配置

[package.json](package.json) 定义版本、脚本和 NSIS 资源，[pnpm-workspace.yaml](pnpm-workspace.yaml) 与 [pnpm-lock.yaml](pnpm-lock.yaml) 定义工作区和依赖。[vite.config.ts](vite.config.ts) 生成桌面界面、主进程、preload 和数据库线程。[scripts/build-app.mjs](scripts/build-app.mjs) 协调两种界面编译与产物检查。[README.md](README.md#本地开发与打包) 提供运行与本地打包命令。
