# QuickTime Subtitle — macOS & Windows 双轨测试报告

- GitHub Run: 50345708458
- GitHub SHA: 9937c7c340dec1b9439227d294476df83b2daf24

---

# QuickTime Subtitle — 跨平台原生能力与单元测试报告 (darwin)

- 测试时间 (UTC): 2026-12-18T17:12:31.027Z
- 系统: ProductName:		macOS; ProductVersion:		26.7.3; BuildVersion:		25G342
- Node.js: v24.24.0
- GitHub SHA: 9937c7c340dec1b9439227d294476df83b2daf24
- GitHub Run: 50345708458

## 测试状态

| 测试 | 结果 | 日志 |
|---|---|---|
| Node.js TypeScript 单元测试 | PASS | tests/output/unit-tests.log |
| JXA 原生能力探针 | PASS | tests/output/jxa.log |

## 宿主全局接口类型 (typeof)

| Global | 类型 |
|---|---|
| $ | function |
| Application | function |
| Automation | object |
| ObjC | object |
| Path | function |
| delay | function |

## 原生能力边界矩阵

| 能力 | 状态 | 详情 |
|---|---|---|
| automation.application_global | supported | API present; not invoked |
| automation.current_application | supported | current application proxy constructed |
| automation.path_constructor | supported | Path('/tmp/sample.mp4') constructed |
| automation.quicktime_ipc | not_tested | Requires GUI session and TCC Automation permission for QuickTime Player |
| objc.appkit_floating_panel_gui | not_tested | Requires interactive WindowServer session; non-GUI AppKit constants verified |
| objc.appkit_import | supported | AppKit classes available; no GUI window opened |
| objc.appkit_window_constants | supported | selectors=OK; NSWindowStyleMaskBorderless=string, NSBorderlessWindowMask=string, NSWindowStyleMaskNonActivatingPanel=undefined, NSFloatingWindowLevel=string, NSStatusWindowLevel=string, NSWindowCollectionBehaviorCanJoinAllSpaces=string, NSW |
| objc.foundation_import | supported | Foundation NSString available |
| objc.foundation_utf8_srt_roundtrip | supported | NSString UTF-8 SRT write/read success |
| objc.global | supported | API present; not invoked |
| objc.process_env_bridge | supported | NSProcessInfo.environment and cwd available |
| objc.register_subclass_api | supported | API present; not invoked |
| objc.register_subclass_nstimer | supported | ObjC.registerSubclass + NSTimer fired 2 tick(s) |

## 失败项

- 无

完整 stdout/stderr 见 GitHub Actions 上传的 tests/output/ 日志。

## MP4/SRT 与递归目录：Node vs 原生宿主 SHA256 对照 (darwin)

| 测试 | Cue SHA256 | Timeline SHA256 | 结果 |
|---|---|---|---|
| JXA Single sample.mp4 (--dry-run) | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| JXA Single sample.mp4 (--at 1.0) | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | 34b1eddf903b54c5c6620f42fde3b30db7d0c72ba9c24d8a249af3a43697c71f | PASS |
| JXA Relative test.mp4 (--at 4.0) | 45a1f470cb257d87e74db48272db787734c12afc2d0a40a03a4ac4c2563646a4 | e74307ae5f1d6eec1a9359b93c331962eeceb39905c0110b1e95ae7ef4ec98bc | PASS |
| JXA Case-insensitive .SRT + .MP4 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| JXA Recursive folder #1 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| JXA Recursive folder #2 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| Automator single MP4 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| Automator recursive folder | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| Automator Path object MP4 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| Automator Path object folder #1 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| Automator Path object folder #2 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |

- PASS：Node 与当前系统原生宿主（macOS JXA / Automator 或 Windows WSH `cscript.exe`）对 `tests/sample.mp4`、`tests/test.mp4` 与递归目录输出的 `cueDigest`、`timelineDigest` 和匹配字幕文本完全一致。
- PASS：缺失输入与缺少同名 `.srt` 的 `.mp4` 均明确拒绝执行。
- 日志：tests/output/directory-*.log

## CI 最终阶段状态 (macos-latest)

- npm ci: **SUCCESS**
- Doctor: **SUCCESS**
- TypeScript typecheck: **SUCCESS**
- Unit + Native probe: **SUCCESS**
- Node/Native SHA256 parity: **SUCCESS**

## 失败阶段日志摘要

- 无，所有必要阶段通过。

---

# QuickTime Subtitle — 跨平台原生能力与单元测试报告 (win32)

- 测试时间 (UTC): 2026-12-18T17:07:56.250Z
- 系统: win32 x64
- Node.js: v24.24.0
- GitHub SHA: 9937c7c340dec1b9439227d294476df83b2daf24
- GitHub Run: 50345708458

## 测试状态

| 测试 | 结果 | 日志 |
|---|---|---|
| Node.js TypeScript 单元测试 | PASS | tests/output/unit-tests.log |
| WSH / ActiveX 原生能力探针 | PASS | tests/output/wsh.log |

## 宿主全局接口类型 (typeof)

| Global | 类型 |
|---|---|
| ActiveXObject | function |
| Enumerator | function |
| ScriptEngine | function |
| VBArray | function |
| WScript | object |

## 原生能力边界矩阵

| 能力 | 状态 | 详情 |
|---|---|---|
| activex.adodb_utf8_srt_roundtrip | supported | ADODB.Stream + VBArray UTF-8 SRT roundtrip success |
| activex.fso_import | supported | Scripting.FileSystemObject available |
| activex.shell_env_bridge | supported | WScript.Shell CurrentDirectory and PROCESS environment available |
| activex.wmp_rot_attachment | not_tested | WMPlayer.OCX creates an isolated background COM instance and does not attach to desktop wmplayer.exe |
| activex.wmplayer_ocx | supported | WMPlayer.OCX v12.0.26100.33648; audioCount=0; test.mp4 duration=16s |
| dotnet.framework4_winforms_wpf_csc | supported | x64=C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe; x86=C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe |
| wsh.engine_info | supported | JScript 11.0.16384 (arch=AMD64) |

## 失败项

- 无

完整 stdout/stderr 见 GitHub Actions 上传的 tests/output/ 日志。

## MP4/SRT 与递归目录：Node vs 原生宿主 SHA256 对照 (win32)

| 测试 | Cue SHA256 | Timeline SHA256 | 结果 |
|---|---|---|---|
| WSH 64-bit Single sample.mp4 (--dry-run) | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| WSH 64-bit Single sample.mp4 (--at 1.0) | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | 34b1eddf903b54c5c6620f42fde3b30db7d0c72ba9c24d8a249af3a43697c71f | PASS |
| WSH 64-bit Relative test.mp4 (--at 4.0) | 45a1f470cb257d87e74db48272db787734c12afc2d0a40a03a4ac4c2563646a4 | e74307ae5f1d6eec1a9359b93c331962eeceb39905c0110b1e95ae7ef4ec98bc | PASS |
| WSH Outside CWD standalone test.srt (--at 4.0) | 45a1f470cb257d87e74db48272db787734c12afc2d0a40a03a4ac4c2563646a4 | e74307ae5f1d6eec1a9359b93c331962eeceb39905c0110b1e95ae7ef4ec98bc | PASS |
| WSH 64-bit Case-insensitive .SRT + .MP4 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| WSH 64-bit Recursive folder #1 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| WSH 64-bit Recursive folder #2 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| WSH 32-bit SysWOW64 test.mp4 (--at 4.0) | 45a1f470cb257d87e74db48272db787734c12afc2d0a40a03a4ac4c2563646a4 | e74307ae5f1d6eec1a9359b93c331962eeceb39905c0110b1e95ae7ef4ec98bc | PASS |
| WinUI WinForms+WPF (x64 csc.exe --self-test) | - | - | PASS |
| WinUI WinForms+WPF (x86 csc.exe --self-test) | - | - | PASS |

- PASS：Node 与当前系统原生宿主（macOS JXA / Automator 或 Windows WSH `cscript.exe`）对 `tests/sample.mp4`、`tests/test.mp4` 与递归目录输出的 `cueDigest`、`timelineDigest` 和匹配字幕文本完全一致。
- PASS：缺失输入与缺少同名 `.srt` 的 `.mp4` 均明确拒绝执行。
- 日志：tests/output/directory-*.log

## CI 最终阶段状态 (windows-latest)

- npm ci: **SUCCESS**
- Doctor: **SUCCESS**
- TypeScript typecheck: **SUCCESS**
- Unit + Native probe: **SUCCESS**
- Node/Native SHA256 parity: **SUCCESS**

## 失败阶段日志摘要

- 无，所有必要阶段通过。

