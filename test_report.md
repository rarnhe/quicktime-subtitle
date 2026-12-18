# QuickTime Subtitle — macOS JXA 能力与单元测试报告

- 测试时间 (UTC): 2026-12-18T07:01:12.853Z
- 系统: ProductName:		macOS; ProductVersion:		26.7.3; BuildVersion:		25G342
- Node.js: v24.24.0
- GitHub SHA: bb145cce67002778125b5fd5d0ec748f7ad67051
- GitHub Run: 50244573842

## 测试状态

| 测试 | 结果 | 日志 |
|---|---|---|
| Node.js TypeScript 单元测试 | PASS | tests/output/unit-tests.log |
| JXA 原生能力探针 | FAIL | tests/output/jxa.log |

## JXA 全局接口类型 (typeof)

| Global | JXA |
|---|---|
| $ | function |
| Application | function |
| Automation | object |
| ObjC | object |
| Path | function |
| delay | function |

## JXA 能力边界矩阵

| 能力 | 状态 | 详情 |
|---|---|---|
| automation.application_global | supported | API present; not invoked |
| automation.current_application | supported | current application proxy constructed |
| automation.path_constructor | supported | Path('/tmp/sample.mp4') constructed |
| automation.quicktime_ipc | not_tested | Requires GUI session and TCC Automation permission for QuickTime Player |
| objc.appkit_floating_panel_gui | not_tested | Requires interactive WindowServer session; non-GUI AppKit constants verified |
| objc.appkit_import | supported | AppKit classes available; no GUI window opened |
| objc.appkit_window_constants | error | Error: Missing numeric AppKit constant: NSWindowStyleMaskBorderless |
| objc.foundation_import | supported | Foundation NSString available |
| objc.foundation_utf8_srt_roundtrip | supported | NSString UTF-8 SRT write/read success |
| objc.global | supported | API present; not invoked |
| objc.process_env_bridge | supported | NSProcessInfo.environment and cwd available |
| objc.register_subclass_api | supported | API present; not invoked |
| objc.register_subclass_nstimer | error | TypeError: timer.invalidate is not a function. (In 'timer.invalidate()', 'timer.invalidate' is undefined) |

## 测量限制

- Foundation UTF-8 SRT 读写探针在临时目录写入、回读并清理测试文件。
- `ObjC.registerSubclass` + `NSTimer` 探针通过 `NSRunLoop` 实际触发定时回调。
- `AppKit` 探针验证窗口常量与类符号存在，不在无头 CI 中强行拉起图形窗口。
- QuickTime Player 跨应用 IPC 需交互式图形会话与 TCC 自动化授权，本机 GUI 验收。

## 失败项

- Required JXA capability not supported: objc.appkit_window_constants (Error: Missing numeric AppKit constant: NSWindowStyleMaskBorderless)
- Required JXA capability not supported: objc.register_subclass_nstimer (TypeError: timer.invalidate is not a function. (In 'timer.invalidate()', 'timer.invalidate' is undefined))

完整 stdout/stderr 见 GitHub Actions 上传的 tests/output/ 日志。

## MP4/SRT 与递归目录：Node / JXA SHA256 对照

| 测试 | Cue SHA256 | Timeline SHA256 | 结果 |
|---|---|---|---|
| Single MP4 (--dry-run) | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| Single MP4 (--at 1.0) | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | 34b1eddf903b54c5c6620f42fde3b30db7d0c72ba9c24d8a249af3a43697c71f | PASS |
| Case-insensitive .SRT + .MP4 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| Recursive folder #1 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| Recursive folder #2 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| Automator single MP4 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| Automator recursive folder | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| Automator Path object MP4 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| Automator Path object folder #1 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |
| Automator Path object folder #2 | 81c86cfea4aa7e54a260556ee41ff90b27e832c9c11afee3287c2cf5e494d0b5 | cccc317da372fd969d49083783035ccfea59efd2eef02959ebab52394768ad2d | PASS |

- PASS：Node 与 JXA 对单文件（`.mp4`/`.srt`）及递归目录的 `cueDigest`、`timelineDigest` SHA256 完全一致。
- PASS：Automator 版本顶层定义在 `run(input, parameters)` 之前，兼容 Finder `Path(...)` 对象与递归目录。
- PASS：缺失输入与缺少同名 `.srt` 的 `.mp4` 均明确拒绝执行。
- 日志：tests/output/directory-*.log

## CI 最终阶段状态

- npm ci: **SUCCESS**
- Doctor: **SUCCESS**
- TypeScript typecheck: **SUCCESS**
- Unit + JXA probe: **FAILURE**
- Node/JXA directory & Automator SHA256: **SUCCESS**

## 失败阶段日志摘要

### Unit + JXA probe

```text
| objc.appkit_floating_panel_gui | not_tested | Requires interactive WindowServer session; non-GUI AppKit constants verified |
| objc.appkit_import | supported | AppKit classes available; no GUI window opened |
| objc.appkit_window_constants | error | Error: Missing numeric AppKit constant: NSWindowStyleMaskBorderless |
| objc.foundation_import | supported | Foundation NSString available |
| objc.foundation_utf8_srt_roundtrip | supported | NSString UTF-8 SRT write/read success |
| objc.global | supported | API present; not invoked |
| objc.process_env_bridge | supported | NSProcessInfo.environment and cwd available |
| objc.register_subclass_api | supported | API present; not invoked |
| objc.register_subclass_nstimer | error | TypeError: timer.invalidate is not a function. (In 'timer.invalidate()', 'timer.invalidate' is undefined) |

## 测量限制

- Foundation UTF-8 SRT 读写探针在临时目录写入、回读并清理测试文件。
- `ObjC.registerSubclass` + `NSTimer` 探针通过 `NSRunLoop` 实际触发定时回调。
- `AppKit` 探针验证窗口常量与类符号存在，不在无头 CI 中强行拉起图形窗口。
- QuickTime Player 跨应用 IPC 需交互式图形会话与 TCC 自动化授权，本机 GUI 验收。

## 失败项

- Required JXA capability not supported: objc.appkit_window_constants (Error: Missing numeric AppKit constant: NSWindowStyleMaskBorderless)
- Required JXA capability not supported: objc.register_subclass_nstimer (TypeError: timer.invalidate is not a function. (In 'timer.invalidate()', 'timer.invalidate' is undefined))

完整 stdout/stderr 见 GitHub Actions 上传的 tests/output/ 日志。


```

#### Node unit test details

```text
$ npm run test:unit
exit=0
STDOUT:

> quicktime-subtitle@1.0.0 test:unit
> tsx --test tests/unit.test.ts

✔ probe and batch JSON extractors handle noise and validate schema (5.425416ms)
✔ parseSrtTimestamp parses comma, dot, and short millisecond timestamps (1.554208ms)
✔ parseSrt handles BOM, CRLF, HTML/ASS tags, unsorted blocks, and bilingual merge (2.883958ms)
✔ parseSrt rejects invalid cue ranges and non-SRT text (0.238083ms)
✔ binary search subtitle lookup handles boundaries, gaps, nested overlaps, and 5000 cues (5.27575ms)
✔ pure TS sha256Hex matches Node crypto createHash across ASCII and CJK UTF-8 (1.992042ms)
✔ parsePlayArguments validates positional input and flags (1.164375ms)
✔ resolveMediaSessions resolves relative files, --srt overrides, and recursive folders (29.630334ms)
✔ SubtitleSyncController deduplicates renders, applies offset, and stops cleanly (0.676ms)
✔ runPlayCli drives mock PlayerPort in live mode and records session summary (3.958833ms)
✔ hexagonal architecture and repository invariants hold (5.392166ms)
ℹ tests 11
ℹ suites 0
ℹ pass 11
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 370.488709

STDERR:


```

