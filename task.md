## 目标
 macOS 自带的 **QuickTime Player**（你提到的 quickplay 应该是指它）原生暴露了完整的 Apple Events 接口，配合 JXA 调用 Cocoa (`AppKit`)，完全可以在**零第三方依赖**的前提下实现一个轻量的实时外挂字幕条。

## 核心实现原理（3 个模块）

1. **SRT 解析（纯 JS）**
用 `$.NSString.stringWithContentsOfFileEncodingError` 读取 `.srt` 文件（自动处理 UTF-8），通过正则将 `00:01:23,450 --> 00:01:26,200` 解析为 `{ start, end, text }` 浮点秒数数组。播放时用二分查找匹配当前时间，开销几乎为零。
2. **播放进度同步（JXA 原生 IPC）**
QuickTime Player 支持直接读取当前播放时间戳和状态：
* `Application('QuickTime Player').documents[0].currentTime()`：返回当前精确播放秒数（浮点数）。
* `Application('QuickTime Player').documents[0].playing()`：返回是否正在播放。
通过 `NSTimer` 每 **100ms–150ms** 轮询一次即可做到肉眼无延迟的字幕同步，CPU 占用极低。


3. **悬浮长条渲染（原生 AppKit）**
* 使用无边框 `NSPanel`（`NSWindowStyleMaskBorderless`），开启圆角半透明背景，窗口层级设为 `NSFloatingWindowLevel` 或 `NSStatusWindowLevel`。
* 内部放置 `NSTextField`（关闭编辑与边框、开启多行换行），字体、字号、描边或配色完全自由控制。


## 实际落地需要注意的 4 个细节

* **全屏播放不被遮挡**：如果 QuickTime Player 进入原生全屏模式，普通悬浮窗会被留在原桌面空间。必须给字幕窗口加上 `NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary` 属性，才能稳定浮在全屏视频上方。
* **JXA 的定时器与事件循环**：`osascript` 默认跑完脚本就退出，需要通过 `ObjC.registerSubclass` 注册一个极简的 ObjC 代理类来接收 `NSTimer` 回调，并在末尾调用 `NSApp.run()` 维持窗口常驻。
* **交互与防误触**：可以设置 `movableByWindowBackground = true` 方便用鼠标随时把字幕条拖到顺眼的位置；如果不需要拖动，设为 `ignoresMouseEvents = true` 即可实现鼠标完全穿透。
* **系统权限**：首次运行查询 QuickTime 进度时，macOS 会弹出一次“自动化”权限提示（允许脚本控制 QuickTime Player），点击允许后以后就不再打扰。

## 参考架构设计

使用nodejs完成开发工作，架构参考六边形架构，分层设计可以参考：
```code
.github/workflows
src
├─adapters
├─core
├─hosts
├─ports
└─shared
tests
.gitignore
README.md
build.js
package-lock.json
package.json
test_report.md
tsconfig.json
```
架构设计需要你参考公开仓库https://github.com/rarnhe/AnydocVisionExportMarkdown，它使用nodejs进行开发。

macOS 下基于 TypeScript、JXA、Objective-C Foundation 、quicktime的mp4播放工具。正式运行交付物是**独立 JXA JavaScript**，无需 Node、npm、JSC 子进程。




## 开发与构建

要求 macOS、Node.js 24+（仅开发和 CI）：

```bash
npm ci
npm run doctor
npm run typecheck
npm run build
```

Node 开发模式与 JXA 运行模式采用同一个 `src/core/play.ts` ：

```bash
npm install --save-dev esbuild 
npx --no-install tsx src/hosts/node.ts ./tests.mp4
./dist/anydoc-wasm.osascript.js ./tests.mpt
```

## 架构，以功能作为分隔而不是以库名称

```text
src/
├── core/
│   ├── srt.ts         # srt解析
│   └── play.ts      # MP4播放
├── ports/file-port.ts    # 宿主无关的文件系统接口
├── adapters/
│   ├── node-fs.ts        # Node FS
│   └── cocoa-fs.ts       # JXA Foundation
├── hosts/
│   ├── node.ts           # Node/tsx 入口
│   └── jxa.ts            # JXA 交付入口
└── shared/               # base64、运行时 polyfills(如果需要)
```

## 测试与 GitHub Actions

```bash
npm run test:unit
npm run test:probes
npm run test:directory
npm test
```

GitHub Actions 在 `macos-latest` 上运行双轨测试。**无论成功或失败**，均生成 `test_report.md`、上传日志 Artifact；push 时自动回写当前分支，忽略报告路径以避免循环触发。测试失败仍会令 Actions job 失败。报告汇总采用纯 JavaScript `tests/summarize-ci.cjs`，不依赖 Python。

## Automator：Finder 快速操作（无需外部子进程）

`npm run build` 现在生成两个独立、内嵌同一 WASM 的 JXA 文件：

- `dist/anydoc-wasm.osascript.js`：保留命令行 `run(argv)`，支持 `./dist/anydoc-wasm.osascript.js ./reports`。
- `dist/anydoc-wasm.automator.js`：适配 Automator「运行 JavaScript」的 `run(input, parameters)`，用于直接粘贴。

在 Automator 新建「快速操作」，工作流程接收 Finder 中的**文件或文件夹**，添加「运行 JavaScript」，将 `anydoc-wasm.automator.js` 的**完整内容**替换默认脚本（不要粘贴进已有的 `run` 函数内），保存。Finder 右键选择快速操作时，**只选择一个 PDF 或一个文件夹**。成功后脚本返回原始 `input`，供后续操作继续使用；有转换失败则抛出错误。

Automator 版本不需要命令行 shebang，也不启动 `osascript` 子进程。文件较大是因为内嵌 WASM；建议在 Automator 编辑器中粘贴前确认内存和响应情况。构建和 CI 使用 Node；部署后的两个脚本均不依赖 Node。实际 Finder 对象桥接仍需在 Automator UI 中验收。

## TypeScript 模块配置

`tsconfig.json` 使用 `"module": "Preserve"` 和 `"moduleResolution": "Bundler"`，消除 TypeScript 6 的 `node10` 弃用提示；不使用 `ignoreDeprecations` 掩盖问题。类型检查与真实 macOS JXA 测试在 GitHub Actions 中验证。

### Automator 模板与 macOS CI

`dist/*.automator.js` 先在**顶层**定义完整的 AnyDoc/WASM 引擎，最后才定义轻量的 `function run(input, parameters)` 适配入口，成功时 `return input;`。Automator 的「运行 JavaScript」操作需要**全选替换**默认示例，粘贴整个生成文件；不要将其放进默认 `run` 函数内部。

`tests/run-directory.ts` 在 macOS CI 中通过 `osascript -l JavaScript` 直接执行 Automator 版本，检查单 PDF、递归文件夹、第二次运行编号、SHA256 与 CLI 一致，以及缺失输入时拒绝执行；同时检查打包后的 WASM 引擎定义位于 `run(input, parameters)` 之前。**这验证 JXA 代码和转换结果，不等于在真实 Finder/Automator 图形会话中验证了 Apple Events 授权与对象桥接**，后者仍需在本机 Finder 中验收。

### Automator 对象输入的独立 CI 验证

macOS CI 除了直接以 `osascript` 执行 Automator 脚本外，还通过临时测试包装器向**同一个打包后的 `run(input, parameters)` 函数**传入 `Path(...)` 对象，模拟 Finder 风格的 JXA 文件对象。该测试不启动 Automator 图形界面，也不替代 Finder/TCC 授权验收。


