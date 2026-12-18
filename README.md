# quicktime-subtitle

跨平台 **macOS（QuickTime Player + JXA + Foundation/AppKit）** 与 **Windows（WSH `cscript`/`wscript` + `.NET Framework 4.x` WinForms `WMPlayer.OCX` 前台视频窗 + WPF 透明置顶悬浮字幕窗）** 的实时外挂字幕同步与媒体信息工具。

正式交付物为**零运行时外部依赖的独立原生脚本**：
- macOS CLI：`dist/quicktime-subtitle.osascript.js`（无需 Node.js、npm 或外部播放器）
- macOS Finder 快速操作：`dist/quicktime-subtitle.automator.js`
- Windows WSH Classic JScript：`dist/quicktime-subtitle.cscript.js`（纯 ASCII ES3 单 JS 文件，兼容 64 位与 32 位 `cscript.exe` / `wscript.exe`；实时播放时自动调用系统内置 `.NET Framework 4.x` 弹出 WinForms 视频窗与 WPF 悬浮字幕窗，双向关闭联动退出）

---

## 核心实现原理（3 个模块）

1. **SRT 解析与二分查找（[src/core/srt.ts](src/core/srt.ts)）**
   - macOS 使用 `$.NSString.stringWithContentsOfFileEncodingError` 读取 UTF-8/UTF-16；Windows 使用 `ADODB.Stream` + `VBArray` 读取原始字节并解码 UTF-8 / UTF-16LE / UTF-16BE。
   - 正则将 `00:01:23,450 --> 00:01:26,200` 解析为 `{ index, start, end, text }` 浮点秒数数组，清理 BOM、`CRLF`、HTML/ASS 标签，合并同时间双语字幕。
   - 构建 `prefixMaxEnd` 索引，通过二分查找匹配当前播放时间，复杂度 $O(\log N)$。
2. **播放进度同步（[src/core/play.ts](src/core/play.ts)）**
   - macOS 通过 JXA 原生 IPC 读取 `Application("QuickTime Player")` 的 `currentTime()` 与 `playing()`。
   - Windows `--media-info` 直接通过 `new ActiveXObject("WMPlayer.OCX")` 读取媒体元数据（`versionInfo`、`Title`、`Author`、`Album`、`duration`、`durationString`、`Bitrate`）；实时播放由系统内置 **.NET Framework 4.x** 宿主前景窗口提供 `WMPlayer.OCX` 播放进度与状态，并通过标准输入/输出管道与 `cscript.exe`/`wscript.exe` 锁步同步。
   - 默认以 **120ms**（`--interval-ms 50..1000`）轮询，`SubtitleSyncController` 仅在字幕内容真正变化时触发渲染。
3. **字幕输出与界面渲染**
   - macOS（[src/adapters/cocoa-player.ts](src/adapters/cocoa-player.ts)）：原生 AppKit 无边框 `NSPanel`（`NSWindowStyleMaskBorderless | NSWindowStyleMaskNonActivatingPanel`）+ 圆角半透明 `NSBox` + 描边 `NSTextField`。
   - Windows（[src/adapters/activex-player.ts](src/adapters/activex-player.ts) + [src/adapters/activex-winui-source.ts](src/adapters/activex-winui-source.ts)）：首次运行时调用系统内置 .NET 4.x `csc.exe` 按源码 SHA-256 自动编译并缓存至 `%LOCALAPPDATA%\quicktime-subtitle`，弹出**前台 WinForms `WMPlayer.OCX` 视频窗口**与独立 **WPF 透明圆角顶置悬浮字幕窗**（`AllowsTransparency` + `Topmost`），双窗口生命周期双向绑定（关闭任意窗口即联动退出），同时 `cscript.exe` `StdErr` 实时打印带时间戳的同步日志。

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

## Windows 本地编译与使用指南（Plan B）

适用于 **Windows 10 / 11**：通过 WSH（`cscript.exe` / `wscript.exe`）与系统内置 **.NET Framework 4.x**（WinForms + WPF），在保持**单 JS 文件交付（`dist\quicktime-subtitle.cscript.js`）**的前提下，弹出**前台 `WMPlayer.OCX` 视频窗**与**独立透明置顶 WPF 悬浮字幕窗**，支持双向关闭联动。

### 第 1 步：环境检查与开发依赖安装

1. **确认 Windows Media Player（旧版）与系统内置 .NET Framework 4.x 就绪**：
   - 本工具 Windows 端调用原生 COM 对象 `WMPlayer.OCX` 与系统自带的 **.NET Framework 4.x**（`C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe` 或 `Framework\v4.0.30319\csc.exe` 及 `WPF\PresentationFramework.dll`）。
   - Windows 10/11 标准版默认同时内置以上两项（**无需额外安装 .NET SDK 或 Visual Studio**）；若使用精简版（N 版）或曾卸载播放器组件，请打开 **设置 → 系统 → 可选功能 → 更多 Windows 功能**（或「添加可选功能」），确保启用 **Windows Media Player（旧版）**。
2. **安装 Git 与 Node.js 24+**（仅用于本地源码编译与测试；编译生成的 `dist\quicktime-subtitle.cscript.js` 可在无 Node.js 的机器上独立运行）：
   ```powershell
   winget install OpenJS.NodeJS.LTS
   node -v        # 应为 v24.x 或更高
   ```
3. **验证内置 .NET 4.x / WSH 并克隆仓库安装依赖**（注意 PowerShell 中请使用 `where.exe cscript`，不要用省略后缀的 `where`，因 `where` 在 PowerShell 中是 `Where-Object` 的别名）：
   ```powershell
   where.exe cscript
   Test-Path "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
   Test-Path "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\WPF\PresentationFramework.dll"
   Test-Path "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe"

   git clone https://github.com/rarnhe/simple-subtitle.git
   cd simple-subtitle
   npm ci
   npm run doctor
   ```
   > 若通过旧地址 `https://github.com/rarnhe/quicktime-subtitle.git` 克隆，GitHub 会自动重定向至新仓库；本地目录名随克隆方式为 `simple-subtitle` 或 `quicktime-subtitle`。

   看到 `[PASS] QuickTime Subtitle dual-platform TypeScript/JXA/WSH checkout is ready.` 即表示环境就绪。

### 第 2 步：编译方法与两阶段编译机制

Windows 端采用 **“构建期打包单 JS + 运行期首次自动编译缓存原生 UI”** 两阶段机制：

1. **构建期编译（源码 → 纯 ASCII ES3 单文件 `dist\quicktime-subtitle.cscript.js`）**：
   ```powershell
   npm run typecheck
   npm run build
   ```
   `build.js` 会将 TypeScript 核心逻辑、ActiveX 适配器与内嵌 C# 5.0 源码（[src/adapters/activex-winui-source.ts](src/adapters/activex-winui-source.ts)）依次经过 `tsc`（ES5）→ `esbuild`（IIFE）→ Babel 7（`ie: "6"` + 正则降级）→ Acorn（`ecmaVersion: 3` 校验），生成约 **87 KB** 的单文件交付物：
   - `dist\quicktime-subtitle.cscript.js`

   （可选）在 Windows 本地还可运行原生探针与真机 `csc.exe --self-test` 编译校验：
   ```powershell
   npm run test:probes
   npm run test:directory
   ```

2. **运行期首次自动编译与缓存（无需手动运行 `csc.exe`）**：
   - `--dry-run`、`--at`、`--media-info` **不会**触发 C# 编译。
   - **首次启动实时播放**时，`activex-player.ts` 会自动探测系统内置 `.NET Framework 4.x` 工具链（优先 `Framework64\v4.0.30319\csc.exe`，必要时回退 `Framework\v4.0.30319\csc.exe`），约 0.5–1 秒内静默编译并缓存原生双窗宿主到：
     `%LOCALAPPDATA%\quicktime-subtitle\qtsub-winui-<arch>-<sha256前16位>.exe`（若 `LOCALAPPDATA` 未设置则回退 `%TEMP%\quicktime-subtitle\`）。
   - 后续播放只要内嵌源码未变更，直接复用缓存 `.exe` 秒开，不再重复编译。
   - 查看缓存、手动运行 `--self-test`（应输出 `SELFTEST_OK`）或清理缓存：
     ```powershell
     # PowerShell
     Get-ChildItem "$env:LOCALAPPDATA\quicktime-subtitle"
     & (Get-ChildItem "$env:LOCALAPPDATA\quicktime-subtitle\qtsub-winui-*.exe" | Select-Object -First 1).FullName --self-test
     Remove-Item -Recurse -Force "$env:LOCALAPPDATA\quicktime-subtitle"
     ```
     ```cmd
     rem CMD
     dir "%LOCALAPPDATA%\quicktime-subtitle"
     rmdir /s /q "%LOCALAPPDATA%\quicktime-subtitle"
     ```

### 第 3 步：Windows 使用方法（PowerShell 与 CMD 通用）

以下单行命令在 **PowerShell** 与 **CMD** 中均可直接复制运行（建议先执行 `chcp 65001` 以直接在终端显示 UTF-8 中文日志）：

1. **前台双窗口实时播放（带控制台同步日志与最终 JSON 报告）**：
   ```powershell
   chcp 65001
   cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4
   ```
   - 运行后会同时弹出：居中显示的 **WinForms `WMPlayer.OCX` 前台视频窗** + 屏幕下方的 **WPF 透明圆角置顶悬浮字幕窗**；终端 `StdErr` 按变化实时打印时间戳字幕，`StdOut` 在关闭窗口或播完后输出精简 JSON。

2. **无黑框纯窗口模式（日常观影推荐，仅弹出双窗口不弹控制台黑框）**：
   ```powershell
   wscript //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4
   ```

3. **单文件脱离 Node.js / 脱离仓库独立使用**：
   - 将编译好的 `dist\quicktime-subtitle.cscript.js` 单独复制到任意 Windows 10/11 电脑上即可直接运行（同目录下放置同名 `.srt` 文件会自动配对）：
     ```powershell
     wscript //E:JScript D:\Tools\quicktime-subtitle.cscript.js D:\Videos\movie.mp4
     ```

4. **自定义字幕文件、样式参数、时间轴偏移与目录连续播放**：
   ```powershell
   # 指定非同名字幕、调整字号 34pt、背景透明度 0.80、时间轴提前 150ms、强制置顶并在命令行输出
   cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js D:\Videos\demo.mp4 --srt D:\Subs\demo.zh.srt --font-size 34 --opacity 0.80 --offset-ms -150 --level floating

   # 开启鼠标穿透模式（点击字幕直接穿透到底层视频；此模式下关闭视频窗口即可联动退出）
   cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4 --click-through

   # 传入文件夹路径：按序扫描所有配对的 MP4+SRT，逐集顺序播放（关闭/播完当前集后自动进入下一集）
   cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js D:\Videos\Season01

   # 仅测试前 40 个轮询周期（约 4.8 秒）后自动停止退出
   cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4 --max-ticks 40
   ```

5. **媒体元数据探测、离线校验与 Node/tsx 开发模式**：
   ```powershell
   # 读取媒体时长/标题/比特率等元数据（不弹出播放窗、不播放音频）
   cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4 --media-info

   # 离线校验全部字幕切片、Cue/Timeline SHA-256 及指定秒数文本
   cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4 --dry-run
   cscript //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4 --at 4.0

   # 开发期通过 tsx 直接运行（内部会自动拉起 dist\quicktime-subtitle.cscript.js 并按需回退 32 位 cscript）
   npx --no-install tsx src/hosts/node.ts .\tests\test.mp4 --media-info
   npx --no-install tsx src/hosts/node.ts .\tests\test.mp4
   ```

### 第 4 步：Plan B 双窗口交互、联动关闭与常见问题排查

- **前台 WMP 视频窗操作（WinForms `WmpPlayerForm`）**：
  - 默认 `960×580` 居中打开，提供完整 `WMPlayer.OCX` 控件栏，支持暂停/继续、**进度条拖拽 Seek**（悬浮字幕实时二分查找跳转匹配）、音量调节、窗口缩放与双击全屏。
  - 点击右上角关闭按钮后，`StdOut` 报告 `stopReason: "wmp_window_closed"`，并立刻停止播放同时关闭悬浮字幕窗。
- **独立悬浮字幕窗操作（WPF `SubtitleOverlayWindow`）**：
  - 默认未开启 `--click-through` 时：可**鼠标左键按住拖拽**字幕条任意移动位置；点击右上角 **`×` 按钮**、右键选择 **「关闭字幕与播放器」** 或聚焦字幕条后按 **`Esc`**，均会立即停止视频播放、关闭 WMP 窗口并退出脚本（`stopReason: "subtitle_window_closed"`）。
  - 开启 `--click-through` 后：附加 Win32 `WS_EX_TRANSPARENT | WS_EX_LAYERED`，鼠标点击完全穿透到底层视频，此时关闭 WMP 视频窗口即可联动退出。
- **关于 `WMPlayer.OCX` 独立 COM 实例与 64/32 位回退**：
  - 前台窗内嵌脚本自建的 `WMPlayer.OCX` COM 实例，**不会读取或接管桌面已手动打开的外部 `wmplayer.exe` 窗口进度**（WMP 默认不向系统 Running Object Table 注册独立窗口实例）。
  - 实时播放若遇 64 位 `WMPlayer.OCX` COM 未注册（`0x80040154`），脚本会自动编译并切换 32 位 `.NET 4.x` `qtsub-winui-x86-*.exe`；若仅 `--media-info` 在 64 位 `cscript.exe` 下报 ActiveX 创建失败，可改用 32 位宿主：
    ```powershell
    C:\Windows\SysWOW64\cscript.exe //nologo //E:JScript dist\quicktime-subtitle.cscript.js tests\test.mp4 --media-info
    ```
- **精简报告与中文控制台编码**：
  - `live` 模式 JSON 报告默认省略冗长的 `sampleFrames`（`--dry-run` 与 `--at` 仍保留），仅保留 `liveSummary`（`ticks`、`renders`、`lastTimeSeconds`、`stopReason`），且不再在 `00:00` 静音首帧误输出 `<clear>`。
  - 在 UTF-8（`chcp 65001`）或中文代码页终端下优先直接输出可读中文 JSON 与字幕日志；若系统 OEM 代码页拒绝写入 Unicode，则自动降级为标准 ASCII `\uXXXX` 转义。

---

## 常用参数速查

| 参数 | 默认值 | 说明 |
|---|---|---|
| `--srt <file>` | 自动匹配同名 `.srt` | 手动指定字幕文件（单视频输入有效） |
| `--dry-run` | `false` | 仅解析并计算 `cueDigest` / `timelineDigest` 与 `sampleFrames`，不启动播放器 |
| `--media-info` | `false` | 隐含 `--dry-run`，通过 Windows `WMPlayer.OCX` 提取媒体元数据 |
| `--at <seconds>` | 无 | 隐含 `--dry-run`，查询指定秒数对应的字幕文本 |
| `--interval-ms <50..1000>` | `120` | 播放进度轮询间隔（毫秒） |
| `--offset-ms <ms>` | `0` | 字幕时间轴偏移（正值提前、负值延后） |
| `--font-size <12..96>` | `28` | 悬浮字幕字号（pt，适用于 macOS AppKit 与 Windows WPF 字幕窗） |
| `--opacity <0.1..1.0>` | `0.72` | 悬浮字幕条背景透明度（适用于 macOS AppKit 与 Windows WPF 字幕窗） |
| `--click-through` | `false` | 启用鼠标穿透（默认支持左键拖拽定位；Windows 下附加 `WS_EX_TRANSPARENT`） |
| `--level <floating\|status>` | `status` | 悬浮窗口层级（macOS 支持 `status`/`floating`；Windows 下均为置顶 `Topmost`） |
| `--max-ticks <n>` | 无 | 最大轮询 tick 数（适合短时调试退出） |

---

## 六边形架构

以业务能力划分核心领域，端口与 macOS / Windows / Node 宿主适配器严格隔离：

```text
src/
├── core/
│   ├── srt.ts                  # SRT 解析、标签清理、双语合并与二分查找索引（ES3 兼容）
│   └── play.ts                 # CLI 解析、视频/SRT 配对、同步状态机与摘要报告
├── ports/
│   ├── file-port.ts            # 宿主无关文件系统契约
│   └── player-port.ts          # 宿主无关播放器轮询、字幕渲染与元数据契约
├── adapters/
│   ├── node-fs.ts              # Node.js fs 适配器
│   ├── node-player.ts          # Node 入口对 macOS JXA / Windows WSH 的桥接
│   ├── cocoa-fs.ts             # macOS JXA Foundation 适配器
│   ├── cocoa-player.ts         # macOS QuickTime IPC + AppKit NSPanel + NSTimer
│   ├── activex-fs.ts           # Windows WSH FSO + ADODB.Stream 适配器
│   ├── activex-player.ts       # Windows WSH WMPlayer.OCX 元数据与 WinUI 管道协同适配器
│   └── activex-winui-source.ts # 内嵌 .NET 4.x WinForms AxHost + WPF 悬浮字幕窗 C# 5.0 源码
├── hosts/
│   ├── node.ts                 # Node/tsx CLI 入口
│   ├── jxa.ts                  # macOS JXA 交付入口
│   ├── wsh.ts                  # Windows WSH 交付入口
│   └── wsh-legacy.js           # Classic JScript 5.x ES3 兼容垫片
└── shared/
    ├── path-utils.ts           # POSIX + Windows 盘符/UNC 路径工具
    └── sha256.ts               # 纯 JS UTF-8/UTF-16 解码、Base64 编码与 SHA-256（无 TypedArray 依赖）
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
- **Node.js 单元测试**：SRT 解析、二分查找、同步状态机、Base64 UTF-8 编码、跨平台路径、SHA-256、Babel/Acorn ES3 语法检验，以及在无 `TypedArray`/`JSON`/`Set`/`Map` 的 `node:vm` ES3 沙盒中实测 `dist/quicktime-subtitle.cscript.js`（含 WinForms+WPF 管道协议与 `x64` → `x86` COM 回退）。
- **原生能力探针**：macOS 运行 `tests/probe.js`（Foundation/AppKit/`NSTimer`）；Windows 运行 `tests/probe.wsh.js`（64 位 `System32\cscript.exe` 与 32 位 `SysWOW64\cscript.exe` 的 FSO、`ADODB.Stream`、`WScript.Shell`、`WMPlayer.OCX` 及 `.NET 4.x csc.exe + PresentationFramework.dll` 检测）。
- **Node vs 原生宿主与 WinUI 编译自检**：对比 Node 与 macOS JXA / Automator `Path(...)`、Windows WSH 64 位 / 32 位在 `tests/sample.mp4`、`tests/test.mp4` 与递归目录下的 `cueDigest`、`timelineDigest` 与匹配字幕文本；并在 `windows-latest` 上实机调用 `.NET 4.x csc.exe` 编译 `WINUI_CSHARP_SOURCE`（`x64`/`x86`）执行 `--self-test` 校验 `SELFTEST_OK` 与 `AxHost` 初始化。
- `publish_report` 汇总两平台报告为 `test_report.md` 并回写当前分支。
