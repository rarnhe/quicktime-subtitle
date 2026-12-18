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
   - Windows（[src/adapters/activex-player.ts](src/adapters/activex-player.ts)）：通过后台 `WMPlayer.OCX` COM 实例驱动独立播放并在 `cscript.exe` 实时输出带时间戳的同步字幕流。

---

## 内置本地测试素材

仓库 `tests/` 目录自带小于 5 MB 的本地视听与字幕测试素材，克隆仓库后无需额外下载即可开始验证：

| 文件 | 规格与用途 |
|---|---|
| [tests/test.mp4](tests/test.mp4) | 16 秒、1280×720 H.264 + AAC 音频，约 1.9 MB（< 5 MB），适合在 QuickTime Player 与 Windows Media Player 中完整验证画音同步 |
| [tests/test.srt](tests/test.srt) | 配套 6 段中英双语字幕（`00:00:00,500` – `00:00:15,500`），第 4 段包含 `<i>` 与 `{\an8}` 标签用于校验清理效果 |
| [tests/sample.mp4](tests/sample.mp4) / [tests/sample.srt](tests/sample.srt) | 6 秒轻量基准素材（约 2.6 KB），用于快速自动化验证 |

---

## macOS 本地视觉测试指南

适用于 **macOS** 桌面会话（验证 QuickTime Player 实时进度读取与 AppKit 原生全屏悬浮字幕条）。

### 第 1 步：安装软件与依赖包

1. 确认系统自带 `osascript`（JXA）与 **QuickTime Player**，并安装 **Node.js 24+**（仅用于开发、TypeScript 类型检查与构建打包）：
   ```bash
   # 使用 Homebrew 安装 Node.js（也可从 nodejs.org 下载官方安装包）
   brew install node
   node -v        # 应为 v24.x 或更高
   which osascript
   ```
2. 克隆仓库并安装锁定依赖（`esbuild`、`tsx`、`typescript`、`@babel/core`、`acorn` 等，均为开发构建期依赖）：
   ```bash
   git clone https://github.com/rarnhe/quicktime-subtitle.git
   cd quicktime-subtitle
   npm ci         # 若本地修改了 package.json 可改用 npm install
   npm run doctor
   ```
   看到 `[PASS] QuickTime Subtitle dual-platform TypeScript/JXA/WSH checkout is ready.` 即表示依赖就绪。

### 第 2 步：编译 TypeScript 为独立 JXA JS 文件

```bash
npm run typecheck
npm run build
```

构建成功后会在 `dist/` 目录生成两个**零外部运行时依赖**的 macOS JXA 文件（打包后可脱离 Node.js / `node_modules` 独立运行）：
- `dist/quicktime-subtitle.osascript.js`：带 `#!/usr/bin/osascript -l JavaScript` 的命令行可执行脚本。
- `dist/quicktime-subtitle.automator.js`：适配 macOS 自动操作（Automator）「运行 JavaScript」的 Finder 快速操作脚本。

### 第 3 步：播放 MP4 与外挂 SRT

1. **快速自检（不打开播放器，先校验 SRT 解析与时间点匹配）**：
   ```bash
   ./dist/quicktime-subtitle.osascript.js ./tests/test.mp4 --dry-run
   ./dist/quicktime-subtitle.osascript.js ./tests/test.mp4 --at 4.0
   ```
2. **启动真实视觉播放（独立 JXA CLI，自动同名匹配 `tests/test.srt`）**：
   ```bash
   ./dist/quicktime-subtitle.osascript.js ./tests/test.mp4
   ```
3. **常见视觉参数与自定义文件测试**：
   ```bash
   # 指定非同名字幕、开启鼠标穿透、增大字号并调整半透明背景
   ./dist/quicktime-subtitle.osascript.js /path/to/video.mp4 \
     --srt /path/to/subtitles.srt \
     --font-size 34 \
     --opacity 0.80 \
     --click-through \
     --offset-ms 0

   # 窗口层级切换为 floating（默认 status，可保持最高层级悬浮）
   ./dist/quicktime-subtitle.osascript.js ./tests/test.mp4 --level floating

   # Node/tsx 开发模式（在 macOS 上会自动调用 dist/quicktime-subtitle.osascript.js）
   npx --no-install tsx src/hosts/node.ts ./tests/test.mp4
   ```
4. **Finder 右键快速操作（Automator）**：
   - 打开 macOS **自动操作（Automator）** → 新建「快速操作」→ 工作流程接收当前「**文件或文件夹**」（位于「访达」）。
   - 添加「**运行 JavaScript**」操作，**全选删除**默认示例代码，将 `dist/quicktime-subtitle.automator.js` 的**完整内容**粘贴替换并保存（例如命名为 `QuickTime 外挂字幕`）。
   - 在 Finder 中右键单个 `.mp4` / `.mov` / `.m4v`（需同目录存在同名 `.srt`）或 `.srt` 文件即可直接触发播放。

### 第 4 步：视觉验收要点与常见问题排查

- **首次自动化权限授权**：首次运行控制 QuickTime Player 时，macOS 会弹出系统授权提示（“终端 / osascript / Finder 想要控制 QuickTime Player”），点击 **允许**；若此前误点拒绝，可在 **系统设置 → 隐私与安全性 → 自动化** 中重新勾选。
- **悬浮字幕条视觉核对（对应 `tests/test.mp4` + `tests/test.srt`）**：
  - QuickTime Player 自动打开并播放 16 秒测试画面与 440Hz 提示音，屏幕下方约 8% 高度处出现无边框圆角半透明黑色悬浮条，白字带黑边描边居中显示：
    - `0.5s – 3.0s`：显示第 1 段双语字幕（`你好，QuickTime & Windows Media Player 外挂字幕测试！`）；
    - `3.0s – 3.2s`：无字幕间隙自动淡出隐藏；
    - `3.2s – 6.0s` / `6.2s – 9.0s`：依次切换第 2、3 段；
    - `9.2s – 12.0s`：第 4 段应自动去除 `<i>` 与 `{\an8}` 标签，只显示纯文本；
    - `12.2s – 14.0s` / `14.0s – 15.5s`：边界无缝切换第 5、6 段，无闪烁重叠。
- **拖拽与鼠标穿透**：不加 `--click-through` 时，可用鼠标拖动悬浮条调整屏幕位置，字幕更新会保持当前位置；加上 `--click-through` 后点击字幕条会直接穿透到底层视频窗口。
- **原生全屏空间验证**：点击 QuickTime Player 窗口左上角绿色全屏按钮进入 macOS 原生全屏空间，字幕条仍应稳定浮在视频上方（依赖 `NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary` 与 `hidesOnDeactivate = false`）。
- **自动退出**：关闭 QuickTime Player 中的视频文档或退出 QuickTime Player 后，JXA 定时器自动停止并销毁悬浮窗退出进程。

---

## Windows 本地视觉测试指南

适用于 **Windows 10 / 11**（基于 WSH `cscript.exe` / `wscript.exe` 与 `WMPlayer.OCX` COM 组件）。

### 第 1 步：确认系统组件与安装软件包

1. **确认 Windows Media Player（旧版）已启用**：
   - 本工具 Windows 端调用原生 COM 对象 `WMPlayer.OCX`。Windows 10/11 标准版通常默认内置；若使用精简版（N 版）或曾卸载该组件，请打开 **设置 → 系统 → 可选功能 → 更多 Windows 功能**（或「添加可选功能」），确保启用 **Windows Media Player（旧版）**。
2. **安装 Git 与 Node.js 24+**（仅用于开发、类型检查与编译 `dist\quicktime-subtitle.cscript.js`）：
   ```powershell
   # PowerShell 中使用 winget 安装（也可从 nodejs.org 下载官方 .msi 安装包）
   winget install OpenJS.NodeJS.LTS
   node -v        # 应为 v24.x 或更高
   where cscript  # 应输出 C:\Windows\System32\cscript.exe
   ```
3. **克隆仓库并安装依赖包**：
   ```powershell
   git clone https://github.com/rarnhe/quicktime-subtitle.git
   cd quicktime-subtitle
   npm ci
   npm run doctor
   ```
   看到 `[PASS] QuickTime Subtitle dual-platform TypeScript/JXA/WSH checkout is ready.` 即表示环境就绪。

### 第 2 步：编译 TypeScript 为独立 WSH JS 文件

```powershell
npm run typecheck
npm run build
```

`build.js` 会依次通过 TypeScript（ES5）、esbuild（IIFE）、Babel 7（`ie: "6"` 与正则表达式字面量转换）以及 Acorn（`ecmaVersion: 3` 语法树校验），生成纯 ASCII ES3 的独立脚本：
- `dist\quicktime-subtitle.cscript.js`（约 60 KB，不依赖 Node.js，可复制到任意 Windows 机器上直接由系统 `cscript.exe` 运行）。

### 第 3 步：播放 MP4 与外挂 SRT

请在 **CMD** 或 **PowerShell** 中执行以下指令：

1. **先验证 `WMPlayer.OCX` 媒体元数据读取（不播放音频）**：
   ```cmd
   cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4 --media-info
   ```
   输出 JSON 中的 `mediaInfo` 应包含 `engine: "WMPlayer.OCX"`、`playerVersion` 与 `durationSeconds: 16`。

2. **离线校验 SRT 解析与指定时间点字幕文本**：
   ```cmd
   cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4 --dry-run
   cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4 --at 4.0
   ```

3. **启动 `WMPlayer.OCX` 实时播放与字幕同步**：
   ```cmd
   cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4
   ```
   也可指定自定义视频与外挂字幕或调整偏移/轮询周期：
   ```cmd
   cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js D:\Videos\demo.mp4 --srt D:\Videos\demo.srt --offset-ms -150 --interval-ms 120
   ```

4. **若 64 位 `cscript.exe` 报错 `ActiveX 部件不能创建对象`（32 位 COM 组件回退）**：
   ```cmd
   C:\Windows\SysWOW64\cscript.exe //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4 --media-info
   C:\Windows\SysWOW64\cscript.exe //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4
   ```

5. **Node/tsx 开发模式（在 Windows 上会自动调用 64 位 `cscript.exe`，失败时自动回退 32 位 `SysWOW64\cscript.exe`）**：
   ```cmd
   npx --no-install tsx src/hosts/node.ts .\tests\test.mp4 --media-info
   npx --no-install tsx src/hosts/node.ts .\tests\test.mp4
   ```

### 第 4 步：Windows 实测行为与注意事项

- **独立后台 COM 实例限制**：`new ActiveXObject("WMPlayer.OCX")` 创建的是脚本独立的后台播放器实例，**无法读取或劫持桌面已手动打开的 `wmplayer.exe` 窗口进度**（Windows Media Player 默认不向 Running Object Table 注册桌面窗口实例）。测试时请勿提前期待接管外部 `wmplayer.exe` 窗口，而应通过上述命令直接传入视频路径由脚本启动同步。
- **播放与终端同步效果（对应 `tests\test.mp4` + `tests\test.srt`）**：
  - 启动后系统音频输出 16 秒提示音，`StdErr` 按 120ms 轮询精度实时打印时间戳字幕变化，例如：
    ```text
    [00:00.512] 你好，QuickTime & Windows Media Player 外挂字幕测试！ | Hello! Dual-platform external subtitle bar test (00:00.5 - 00:03.0).
    [00:03.012] <clear>
    [00:03.210] 第 2 段：支持 macOS JXA + AppKit 原生悬浮字幕条 | Segment 2: macOS QuickTime Player floating NSPanel overlay.
    ```
  - 当 16 秒播放结束（`playState = 8`）或达到 `--max-ticks` 时自动清理 COM 对象并退出，同时向 `StdOut` 输出包含 `liveSummary`（`ticks`、`renders`、`stopReason`）的完整 JSON 报告。
- **关于中文控制台显示**：`cscript` 输出 JSON 会将非 ASCII 字符转义为标准 `\uXXXX`，以便兼容任意区域设置的 Windows 代码页；`StdErr` 实时字幕优先直接输出 Unicode 字符，若当前命令行代码页（如非 UTF-8 OEM 代码页）拒绝写入则自动切换为 `\uXXXX` 安全输出（可在运行前执行 `chcp 65001` 以直接在终端查看中文）。

---

## 常用参数速查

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
| `--max-ticks <n>` | 无 | 最大轮询 tick 数（适合短时调试退出） |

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

## 双轨自动化测试与 GitHub Actions（`.github/workflows/test.yml`）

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
