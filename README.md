# quicktime-subtitle

跨平台 **macOS（QuickTime Player + JXA + Foundation/AppKit）** 与 **Windows（Windows Media Player `WMPlayer.OCX` + WSH `cscript`/`wscript` + ActiveX）** 的实时外挂字幕同步与媒体信息工具。

正式交付物为**零运行时外部依赖的独立原生脚本**：
- macOS CLI：`dist/quicktime-subtitle.osascript.js`（无需 Node.js、npm 或外部播放器）
- macOS Finder 快速操作：`dist/quicktime-subtitle.automator.js`
- Windows WSH Classic JScript：`dist/quicktime-subtitle.cscript.js`（兼容 64 位与 32 位 `cscript.exe` / `wscript.exe`，纯 ASCII ES3）

---

## 核心实现原理（3 个模块）

1. **SRT 解析与二分查找（[src/core/srt.ts](src/core/srt.ts)）**
   - macOS 使用 `$.NSString.stringWithContentsOfFileEncodingError` 读取 UTF-8/UTF-16；Windows 使用 `ADODB.Stream` + `VBArray` 读取原始字节并解码 UTF-8 / UTF-16LE / UTF-16BE。
   - 正则将 `00:01:23,450 --> 00:01:26,200` 解析为 `{ index, start, end, text }` 浮点秒数数组，清理 BOM、`CRLF`、HTML/ASS 标签，合并同时间双语字幕。
   - 构建 `prefixMaxEnd` 索引，通过二分查找匹配当前播放时间，复杂度 $O(\log N)$。
2. **播放进度同步（[src/core/play.ts](src/core/play.ts)）**
   - macOS 通过 JXA 原生 IPC 读取 `Application("QuickTime Player")` 的 `currentTime()` 与 `playing()`。
   - Windows 通过 `new ActiveXObject("WMPlayer.OCX")` 读取 `controls.currentPosition` 与 `playState`（同时支持 `--media-info` 提取 `versionInfo`、`Title`、`Author`、`Album`、`duration`、`durationString`、`Bitrate`）。
   - 默认以 **120ms**（`--interval-ms 50..1000`）轮询，`SubtitleSyncController` 仅在字幕内容变化时触发渲染。
3. **字幕输出与界面渲染**
   - macOS（[src/adapters/cocoa-player.ts](src/adapters/cocoa-player.ts)）：原生 AppKit 无边框 `NSPanel`（`NSWindowStyleMaskBorderless | NSWindowStyleMaskNonActivatingPanel`）+ 圆角半透明 `NSBox` + 描边 `NSTextField`。
   - Windows（[src/adapters/activex-player.ts](src/adapters/activex-player.ts)）：通过后台 `WMPlayer.OCX` COM 实例驱动独立播放并在 `cscript.exe` 输出带时间戳同步字幕。

## 平台注意事项

### macOS（QuickTime Player + JXA）
- **全屏播放不被遮挡**：设置 `NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary` 与 `hidesOnDeactivate = false`，即使 QuickTime Player 进入原生全屏空间也能稳定悬浮。
- **JXA 定时器与事件循环**：通过 `ObjC.registerSubclass` 注册代理接收 `NSTimer` 回调，并运行 `NSApp.run` 保持窗口常驻；视频关闭时自动停止定时器并退出。
- **交互与防误触**：默认开启 `movableByWindowBackground = true` 支持拖拽定位；添加 `--click-through` 可切换为 `ignoresMouseEvents = true` 实现鼠标穿透。
- **系统权限**：首次读取 QuickTime Player 进度时，macOS 会弹出“自动化”权限提示，允许后即可正常工作。

### Windows（WSH + `WMPlayer.OCX`）
- **独立后台实例限制**：`CreateObject("WMPlayer.OCX")` / `new ActiveXObject("WMPlayer.OCX")` 创建的是脚本独立的后台 COM 实例，**无法劫持或读取桌面已打开的 `wmplayer.exe` 窗口播放状态**（Windows Media Player 默认不向 Running Object Table 注册其桌面进程）。
- **64 位与 32 位宿主**：默认使用 `C:\Windows\System32\cscript.exe //nologo //E:JScript`。若在 64 位系统遇到 `ActiveX 部件不能创建对象`，可改用 32 位宿主 `C:\Windows\SysWOW64\cscript.exe`（Node 桥接模式会自动检测并回退）。
- **系统组件依赖**：Windows 10/11 精简版（N 版）或未启用“Windows Media Player（旧版）”可选功能的环境会缺少 `WMPlayer.OCX`（`--dry-run` 字幕解析与校验仍可正常运行）。

---

## 六边形架构

以业务能力划分核心领域，端口与 macOS / Windows / Node 宿主适配器严格隔离：

```text
src/
├── core/
│   ├── srt.ts            # SRT 解析、标签清理、双语合并与二分查找索引（ES3 兼容）
│   └── play.ts           # CLI 解析、视频/SRT 配对、同步状态机与摘要报告
├── ports/
│   ├── file-port.ts      # 宿主无关文件系统契约
│   └── player-port.ts    # 宿主无关播放器轮询、字幕渲染与元数据契约
├── adapters/
│   ├── node-fs.ts        # Node.js fs 适配器
│   ├── node-player.ts    # Node 入口对 macOS JXA / Windows WSH 的桥接
│   ├── cocoa-fs.ts       # macOS JXA Foundation 适配器
│   ├── cocoa-player.ts   # macOS QuickTime IPC + AppKit NSPanel + NSTimer
│   ├── activex-fs.ts     # Windows WSH FSO + ADODB.Stream 适配器
│   └── activex-player.ts # Windows WSH WMPlayer.OCX COM 适配器
├── hosts/
│   ├── node.ts           # Node/tsx CLI 入口
│   ├── jxa.ts            # macOS JXA 交付入口
│   ├── wsh.ts            # Windows WSH 交付入口
│   └── wsh-legacy.js     # Classic JScript 5.x ES3 兼容垫片
└── shared/
    ├── path-utils.ts     # POSIX + Windows 盘符/UNC 路径工具
    └── sha256.ts         # 纯 JS UTF-8/UTF-16 解码与 SHA-256（无 TypedArray 依赖）
```

---

## 开发、构建与本地测试素材

仓库 `tests/` 目录自带可直接用于本地验证的测试视频与字幕（`tests/test.mp4` 约 1.9 MB，小于 5 MB）：
- `tests/test.mp4`（16 秒 720p H.264 + AAC）与 `tests/test.srt`（6 段中英双语字幕）
- `tests/sample.mp4`（6 秒最小基准）与 `tests/sample.srt`

开发、构建与 CI 需 Node.js 24+：

```bash
npm ci
npm run doctor
npm run typecheck
npm run build
```

### 运行示例

```bash
# 1. Node/tsx 开发模式（任意系统均可 --dry-run / --at 校验）
npx --no-install tsx src/hosts/node.ts ./tests/test.mp4 --dry-run
npx --no-install tsx src/hosts/node.ts ./tests/test.mp4 --at 4.0

# 2. macOS 独立 JXA CLI（打开 QuickTime Player 并显示悬浮字幕条）
./dist/quicktime-subtitle.osascript.js ./tests/test.mp4
./dist/quicktime-subtitle.osascript.js ./tests/test.mp4 --click-through --font-size 30

# 3. Windows WSH cscript 模式（读取 WMPlayer.OCX 元数据或后台播放同步）
cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4 --media-info
cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4 --dry-run --at 4.0
cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4
# 若 64 位缺少 WMPlayer.OCX，可尝试 32 位宿主：
C:\Windows\SysWOW64\cscript.exe //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4 --media-info
```

### 常用参数

| 参数 | 默认值 | 说明 |
|---|---|---|
| `--srt <file>` | 自动匹配同名 `.srt` | 手动指定字幕文件（单视频输入有效） |
| `--dry-run` | `false` | 仅解析并计算 `cueDigest` / `timelineDigest`，不启动播放器 |
| `--media-info` | `false` | 隐含 `--dry-run`，通过 Windows `WMPlayer.OCX` 提取媒体元数据 |
| `--at <seconds>` | 无 | 隐含 `--dry-run`，查询指定秒数对应的字幕文本 |
| `--interval-ms <50..1000>` | `120` | 播放进度轮询间隔（毫秒） |
| `--offset-ms <ms>` | `0` | 字幕时间轴偏移（正值提前、负值延后） |
| `--font-size <12..96>` | `28` | macOS 悬浮字幕字号（pt） |
| `--opacity <0.1..1.0>` | `0.72` | macOS 悬浮字幕条背景透明度 |
| `--click-through` | `false` | macOS 启用鼠标穿透（默认支持背景拖拽定位） |
| `--level <floating\|status>` | `status` | macOS 悬浮窗口层级 |
| `--max-ticks <n>` | 无 | 最大轮询 tick 数 |

---

## Automator：macOS Finder 快速操作

`npm run build` 同步生成 `dist/quicktime-subtitle.automator.js`（顶层定义 `JxaQuickTimeSubtitle` 引擎，末尾导出 Automator 的 `run(input, parameters)`）。在 Automator 新建接收 Finder **文件或文件夹** 的快速操作，添加「运行 JavaScript」，全选替换为该文件完整内容即可使用。

---

## 双轨测试与 GitHub Actions（`.github/workflows/test.yml`）

```bash
npm run test:unit
npm run test:probes
npm run test:directory
npm test
```

`.github/workflows/test.yml` 在 `macos-latest` 与 `windows-latest` 上并行执行双轨验证：
- **Node.js 单元测试**：SRT 解析、二分查找、同步状态机、跨平台路径、UTF-8/UTF-16 解码与 SHA-256、Babel/Acorn ES3 语法检验，以及在无 `TypedArray`/`JSON`/`Set`/`Map` 的 `node:vm` ES3 沙盒中实测 `dist/quicktime-subtitle.cscript.js`。
- **原生能力探针**：macOS 运行 `tests/probe.js`（Foundation/AppKit/`NSTimer`）；Windows 运行 `tests/probe.wsh.js`（64 位 `System32\cscript.exe` 与 32 位 `SysWOW64\cscript.exe` 的 FSO、`ADODB.Stream`、`WScript.Shell` 及 `WMPlayer.OCX` 检测）。
- **Node vs 原生宿主 SHA-256 一致性校验**：对比 Node 与 macOS JXA / Automator `Path(...)`、Windows WSH 64 位 / 32 位在 `tests/sample.mp4`、`tests/test.mp4` 与递归目录下的 `cueDigest`、`timelineDigest` 与匹配字幕文本。
- `publish_report` 汇总两平台报告为 `test_report.md` 并回写当前分支。
