# quicktime-subtitle

macOS 下基于 TypeScript、JXA、Objective-C `Foundation` / `AppKit` 与 Apple Events 的 QuickTime Player 实时外挂字幕条与 MP4 播放工具。

正式运行交付物为**独立 JXA JavaScript**（`dist/quicktime-subtitle.osascript.js` 与 `dist/quicktime-subtitle.automator.js`），无需运行时安装 Node.js、npm、第三方视频播放器或外部字幕进程。

---

## 核心实现原理（3 个模块）

1. **SRT 解析与二分查找（[src/core/srt.ts](src/core/srt.ts)）**
   - 宿主通过 `$.NSString.stringWithContentsOfFileEncodingError`（UTF-8，自动兼容 UTF-16）或 `node:fs` 读取 `.srt` 文件。
   - 正则解析 `00:01:23,450 --> 00:01:26,200` 为 `{ index, start, end, text }` 浮点秒数数组，清理 UTF-8 BOM、`CRLF`、HTML/ASS 标签，并合并同时间双语字幕。
   - 构建 `prefixMaxEnd` 索引，播放时通过二分查找匹配当前时间戳，复杂度 $O(\log N)$。
2. **播放进度同步（[src/core/play.ts](src/core/play.ts) + [src/adapters/cocoa-player.ts](src/adapters/cocoa-player.ts)）**
   - 通过 JXA 原生 IPC 访问 `Application("QuickTime Player")` 的 `currentTime()` 与 `playing()`。
   - 默认以 **120ms**（支持 `--interval-ms 50..1000`）轮询进度，`SubtitleSyncController` 仅在字幕文本变化时触发渲染，避免无意义重绘。
3. **悬浮长条渲染（原生 AppKit `NSPanel` + `NSBox` + `NSTextField`）**
   - 无边框非抢占焦点面板 `NSPanel`（`NSWindowStyleMaskBorderless | NSWindowStyleMaskNonActivatingPanel`），支持圆角半透明深色背景与白字黑边高对比度描边。
   - 默认窗口层级为 `NSStatusWindowLevel`（可通过 `--level floating` 切换为 `NSFloatingWindowLevel`）。

## macOS 工程细节

- **全屏播放不被遮挡**：字幕面板配置 `NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary` 与 `hidesOnDeactivate = false`，即使 QuickTime Player 进入原生全屏桌面空间也能稳定悬浮。
- **JXA 定时器与事件循环**：通过 `ObjC.registerSubclass` 注册唯一 `NSObject` 代理接收 `NSTimer` 回调（挂载到 `NSRunLoopCommonModes`），并调用 `NSApp.run()` 保持字幕条常驻；当视频关闭或达到 `--max-ticks` 时自动退出事件循环。
- **交互与防误触**：默认开启 `movableByWindowBackground = true` 方便鼠标拖拽字幕位置；传入 `--click-through` 可切换为 `ignoresMouseEvents = true` 实现完全鼠标穿透。
- **系统权限**：首次控制 QuickTime Player 获取播放进度时，macOS 会弹出一次“自动化”授权提示，允许后即可正常同步。

---

## 六边形架构

以业务能力划分核心领域，端口与宿主适配器严格隔离：

```text
src/
├── core/
│   ├── srt.ts            # SRT 解析、标签清理、双语合并与二分查找索引
│   └── play.ts           # CLI 参数解析、视频/SRT 自动配对、同步状态机与摘要报告
├── ports/
│   ├── file-port.ts      # 宿主无关文件系统契约
│   └── player-port.ts    # 宿主无关播放器轮询与悬浮字幕渲染契约
├── adapters/
│   ├── node-fs.ts        # Node.js fs 适配器
│   ├── node-player.ts    # Node 开发入口对 macOS JXA 播放器的桥接
│   ├── cocoa-fs.ts       # JXA Foundation NSFileManager / NSString 适配器
│   └── cocoa-player.ts   # JXA QuickTime IPC + AppKit NSPanel + NSTimer 适配器
├── hosts/
│   ├── node.ts           # Node/tsx CLI 入口
│   └── jxa.ts            # JXA 交付入口
└── shared/
    ├── path-utils.ts     # 跨宿主 POSIX 路径工具
    └── sha256.ts         # 纯 TypeScript UTF-8 / SHA-256（无外部依赖）
```

---

## 开发与构建

要求 macOS（完整运行）、Node.js 24+（仅开发、构建与 CI）：

```bash
npm ci
npm run doctor
npm run typecheck
npm run build
```

Node 开发模式与 JXA 运行模式共用同一份 `src/core/play.ts` 与 `src/core/srt.ts`：

```bash
# Node/tsx 模式（支持 --dry-run / --at 在任意系统校验字幕与时间轴摘要）
npx --no-install tsx src/hosts/node.ts ./tests/sample.mp4 --dry-run
npx --no-install tsx src/hosts/node.ts ./tests/sample.mp4 --at 1.0

# 独立 JXA CLI 模式（在 macOS 上打开 QuickTime Player 并显示悬浮字幕条）
./dist/quicktime-subtitle.osascript.js ./tests/sample.mp4
./dist/quicktime-subtitle.osascript.js ./video.mp4 --srt ./custom.srt --click-through --font-size 30
```

### 常用参数

| 参数 | 默认值 | 说明 |
|---|---|---|
| `--srt <file>` | 自动匹配同名 `.srt` | 手动指定字幕文件（单视频输入有效） |
| `--dry-run` | `false` | 仅解析并计算 `cueDigest` / `timelineDigest`，不启动 QuickTime |
| `--at <seconds>` | 无 | 隐含 `--dry-run`，查询指定秒数对应的字幕文本 |
| `--interval-ms <50..1000>` | `120` | QuickTime 播放进度轮询间隔（毫秒） |
| `--offset-ms <ms>` | `0` | 字幕时间轴微调偏移（正值提前、负值延后） |
| `--font-size <12..96>` | `28` | 字幕字号（pt） |
| `--opacity <0.1..1.0>` | `0.72` | 悬浮字幕条背景透明度 |
| `--click-through` | `false` | 启用鼠标穿透（默认支持背景拖拽定位） |
| `--level <floating\|status>` | `status` | 悬浮窗口层级 |
| `--max-ticks <n>` | 无 | 最大轮询 tick 数（用于定时退出或调试） |

---

## Automator：Finder 快速操作（无需外部子进程）

`npm run build` 会同时生成两个独立 JXA 脚本：

- `dist/quicktime-subtitle.osascript.js`：保留命令行 `run(argv)`，带 `#!/usr/bin/osascript -l JavaScript`。
- `dist/quicktime-subtitle.automator.js`：先在顶层定义完整的 `JxaQuickTimeSubtitle` 模块，末尾提供适配 Automator「运行 JavaScript」的 `function run(input, parameters)`。

使用方法：
1. 在 macOS **自动操作（Automator）** 中新建「快速操作」，工作流程接收 Finder 中的**文件或文件夹**。
2. 添加「运行 JavaScript」操作，**全选替换**默认脚本，粘贴 `dist/quicktime-subtitle.automator.js` 的完整内容并保存（不要粘贴进已有 `run` 函数内）。
3. 在 Finder 中右键单个 `.mp4` / `.mov` / `.m4v`、`.srt` 或文件夹运行快速操作；脚本执行成功后返回原始 `input`，失败时抛出异常。

---

## 测试与 GitHub Actions

```bash
npm run test:unit
npm run test:probes
npm run test:directory
npm test
```

GitHub Actions（`.github/workflows/test_macos.yml`）在 `macos-latest` 上执行验证：
- Node.js TypeScript 单元测试（SRT 解析、二分查找、同步状态机、纯 TS SHA-256、六边形架构边界校验）
- JXA 原生能力探针（Foundation UTF-8 SRT 读写、AppKit 窗口/全屏常量、`ObjC.registerSubclass` + `NSTimer` 实测）
- Node 与 JXA CLI / Automator `Path(...)` 对象在真实 `tests/sample.mp4`、`tests/sample.srt` 及递归目录上的 SHA-256 一致性校验
- 无论成功或失败均由纯 JS `tests/summarize-ci.cjs` 生成 `test_report.md`、上传日志 Artifact，并在 `push` 时回写当前分支。
