import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import path from "node:path";
import { buildWinUiCscArgs, WINUI_CSHARP_SOURCE } from "../src/adapters/activex-winui-source";
import { extractBatchOutput, mdEscape, safe, type BatchResult } from "./test-utils";

const ROOT = process.cwd();
const TESTS = path.join(ROOT, "tests");
const OUTPUT = path.join(TESTS, "output");
const REPORT = path.join(ROOT, "test_report.md");
const SAMPLE_MP4 = path.join(TESTS, "sample.mp4");
const SAMPLE_SRT = path.join(TESTS, "sample.srt");
const TEST_MP4 = path.join(TESTS, "test.mp4");
const TEST_SRT = path.join(TESTS, "test.srt");

function run(
  name: string,
  command: string,
  args: string[],
  extraEnv: Record<string, string> = {},
  cwd = ROOT
) {
  const res = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, ...extraEnv }
  });
  const stdout = typeof res.stdout === "string" ? res.stdout : "";
  const stderr = typeof res.stderr === "string" ? res.stderr : "";
  const status = res.error ? -1 : (res.status ?? -1);
  writeFileSync(
    path.join(OUTPUT, "directory-" + name + ".log"),
    "$ " +
      [command, ...args].join(" ") +
      "\ncwd=" +
      cwd +
      "\nexit=" +
      status +
      "\nSTDOUT:\n" +
      stdout +
      "\nSTDERR:\n" +
      stderr +
      (res.error ? "\nERROR: " + String(res.error) : ""),
    "utf8"
  );
  return { status, stdout, stderr, output: stdout + "\n" + stderr };
}

function checkBatch(
  res: ReturnType<typeof run>,
  runtime: "Node" | "JXA" | "WSH",
  expectedSessions: number,
  expectedSkipped = 0
): BatchResult {
  if (res.status !== 0) {
    throw new Error(runtime + " failed: " + safe(res.stderr || res.stdout, 900));
  }
  const data = extractBatchOutput(res.output);
  if (data.runtime !== runtime || data.mode !== "dry-run") {
    throw new Error("Unexpected runtime/mode: " + JSON.stringify(data));
  }
  if (
    data.sessionCount !== expectedSessions ||
    data.sessions.length !== expectedSessions ||
    data.skippedCount !== expectedSkipped ||
    data.failureCount !== 0
  ) {
    throw new Error("Unexpected session counts: " + JSON.stringify(data));
  }
  return data;
}

function main(): string[] {
  mkdirSync(OUTPUT, { recursive: true });
  const build = spawnSync(process.execPath, [path.join(ROOT, "build.js")], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120_000,
    windowsHide: true
  });
  writeFileSync(
    path.join(OUTPUT, "directory-build.log"),
    "exit=" + build.status + "\n" + build.stdout + "\n" + build.stderr
  );
  if (build.status !== 0) {
    throw new Error("Build failed: " + safe(build.stderr, 850));
  }

  const cliBundle = path.join(ROOT, "dist", "quicktime-subtitle.osascript.js");
  const automatorBundle = path.join(ROOT, "dist", "quicktime-subtitle.automator.js");
  const wshBundle = path.join(ROOT, "dist", "quicktime-subtitle.cscript.js");

  for (const [label, bundlePath] of [
    ["JXA CLI", cliBundle],
    ["Automator", automatorBundle],
    ["WSH cscript", wshBundle]
  ] as const) {
    if (!existsSync(bundlePath) || statSync(bundlePath).size < 10_000) {
      throw new Error(label + " bundle missing: " + bundlePath);
    }
  }

  const automatorSource = readFileSync(automatorBundle, "utf8");
  const engineIndex = automatorSource.indexOf("var JxaQuickTimeSubtitle");
  const adapterIndex = automatorSource.indexOf("function run(input, parameters)");
  if (
    automatorSource.startsWith("#!") ||
    engineIndex < 0 ||
    adapterIndex <= engineIndex ||
    !automatorSource.includes("JxaQuickTimeSubtitle.run([posixPath])")
  ) {
    throw new Error("Automator bundle must define core engine before its run adapter");
  }

  const dryEnv = { QUICKTIME_SUBTITLE_DRY_RUN: "1" };
  const tsxCli = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  const node = (name: string, args: string[], cwd = ROOT) =>
    run(name, process.execPath, [tsxCli, path.join(ROOT, "src", "hosts", "node.ts"), ...args], dryEnv, cwd);

  const lines = [
    "## MP4/SRT 与递归目录：Node vs 原生宿主 SHA256 对照 (" + mdEscape(process.platform) + ")",
    "",
    "| 测试 | Cue SHA256 | Timeline SHA256 | 结果 |",
    "|---|---|---|---|"
  ];

  const assertParity = (label: string, aRes: BatchResult, bRes: BatchResult) => {
    if (aRes.sessionCount !== bRes.sessionCount) {
      throw new Error(label + " sessionCount mismatch");
    }
    for (let i = 0; i < aRes.sessions.length; i++) {
      const a = aRes.sessions[i];
      const b = bRes.sessions[i];
      if (
        a.cueCount !== b.cueCount ||
        a.cueDigest !== b.cueDigest ||
        a.timelineDigest !== b.timelineDigest ||
        a.queriedText !== b.queriedText
      ) {
        throw new Error(
          label + " parity mismatch at index " + i + ": " + JSON.stringify({ a, b })
        );
      }
      lines.push(
        "| " +
          mdEscape(label + (aRes.sessions.length > 1 ? " #" + (i + 1) : "")) +
          " | " +
          a.cueDigest +
          " | " +
          a.timelineDigest +
          " | PASS |"
      );
    }
  };

  const caseDir = path.join(OUTPUT, "case-fixture");
  rmSync(caseDir, { recursive: true, force: true });
  mkdirSync(path.join(caseDir, "nested", "deep"), { recursive: true });
  const upperMp4 = path.join(caseDir, "clip.MP4");
  const upperSrt = path.join(caseDir, "clip.SRT");
  copyFileSync(SAMPLE_MP4, upperMp4);
  copyFileSync(SAMPLE_SRT, upperSrt);
  copyFileSync(SAMPLE_MP4, path.join(caseDir, "nested", "deep", "copy.MP4"));
  copyFileSync(SAMPLE_SRT, path.join(caseDir, "nested", "deep", "copy.srt"));
  const lonelyMp4 = path.join(caseDir, "nested", "lonely.mp4");
  copyFileSync(SAMPLE_MP4, lonelyMp4);
  writeFileSync(path.join(caseDir, "nested", "ignored.txt"), "not media", "utf8");

  const nodeSampleDry = checkBatch(node("sample-dry-node", [SAMPLE_MP4]), "Node", 1);
  const nodeSampleAt = checkBatch(node("sample-at-node", [SAMPLE_MP4, "--at", "1.0"]), "Node", 1);
  if (!nodeSampleAt.sessions[0].queriedText?.includes("QuickTime")) {
    throw new Error("Expected matched sample.srt text at 1.0s");
  }
  const nodeTestAt = checkBatch(node("test-at-node", [TEST_MP4, "--at", "4.0"]), "Node", 1);
  if (!nodeTestAt.sessions[0].queriedText?.includes("NSPanel")) {
    throw new Error("Expected matched test.srt text at 4.0s");
  }
  const nodeSrt = checkBatch(node("srt-node", [upperSrt]), "Node", 1);
  const nodeFolder = checkBatch(node("folder-node", [caseDir]), "Node", 2, 1);

  const isMac = process.platform === "darwin";
  const isWin = process.platform === "win32";
  if (!isMac && !isWin) {
    throw new Error("Native parity runner requires macOS or Windows");
  }

  if (isMac) {
    const jxa = (name: string, args: string[], cwd = ROOT) =>
      run(name, cliBundle, args, dryEnv, cwd);

    const jxaSampleDry = checkBatch(jxa("sample-dry-jxa", [SAMPLE_MP4]), "JXA", 1);
    assertParity("JXA Single sample.mp4 (--dry-run)", nodeSampleDry, jxaSampleDry);

    const jxaSampleAt = checkBatch(jxa("sample-at-jxa", [SAMPLE_MP4, "--at", "1.0"]), "JXA", 1);
    assertParity("JXA Single sample.mp4 (--at 1.0)", nodeSampleAt, jxaSampleAt);

    const jxaTestAt = checkBatch(
      jxa("test-at-jxa", ["tests/test.mp4", "--at", "4.0"], ROOT),
      "JXA",
      1
    );
    assertParity("JXA Relative test.mp4 (--at 4.0)", nodeTestAt, jxaTestAt);

    const jxaSrt = checkBatch(jxa("srt-jxa", [upperSrt]), "JXA", 1);
    assertParity("JXA Case-insensitive .SRT + .MP4", nodeSrt, jxaSrt);

    const jxaFolder = checkBatch(jxa("folder-jxa", [caseDir]), "JXA", 2, 1);
    assertParity("JXA Recursive folder", nodeFolder, jxaFolder);

    const autoSingle = run(
      "automator-single",
      "osascript",
      ["-l", "JavaScript", automatorBundle, upperMp4],
      dryEnv
    );
    if (autoSingle.status !== 0) {
      throw new Error("Automator single MP4 failed: " + safe(autoSingle.output, 900));
    }
    lines.push(
      "| Automator single MP4 | " +
        jxaSampleDry.sessions[0].cueDigest +
        " | " +
        jxaSampleDry.sessions[0].timelineDigest +
        " | PASS |"
    );

    const autoFolder = run(
      "automator-folder",
      "osascript",
      ["-l", "JavaScript", automatorBundle, caseDir],
      dryEnv
    );
    if (autoFolder.status !== 0) {
      throw new Error("Automator folder failed: " + safe(autoFolder.output, 900));
    }
    lines.push(
      "| Automator recursive folder | " +
        jxaFolder.sessions[0].cueDigest +
        " | " +
        jxaFolder.sessions[0].timelineDigest +
        " | PASS |"
    );

    const objectHarness = path.join(OUTPUT, "automator-path-harness.js");
    writeFileSync(
      objectHarness,
      automatorSource +
        "\nvar __automatorOriginalRun = run;\n" +
        "run = function(argv) {\n" +
        "  var returned = __automatorOriginalRun([Path(argv[0])], {});\n" +
        "  if (!returned || returned.length !== 1) throw new Error('Automator did not return input');\n" +
        "  return JxaQuickTimeSubtitle.run([ObjC.unwrap($.NSURL.fileURLWithPath(returned[0].toString()).path)]);\n" +
        "};\n",
      "utf8"
    );

    const objectSingle = checkBatch(
      run("automator-path-object", "osascript", ["-l", "JavaScript", objectHarness, upperMp4], dryEnv),
      "JXA",
      1
    );
    assertParity("Automator Path object MP4", nodeSampleDry, objectSingle);

    const objectFolder = checkBatch(
      run("automator-path-folder", "osascript", ["-l", "JavaScript", objectHarness, caseDir], dryEnv),
      "JXA",
      2,
      1
    );
    assertParity("Automator Path object folder", nodeFolder, objectFolder);

    const invalidNoInput = run(
      "automator-no-input",
      "osascript",
      ["-l", "JavaScript", automatorBundle],
      dryEnv
    );
    if (invalidNoInput.status === 0) throw new Error("Automator accepted missing Finder selection");

    if (jxa("missing-srt", [lonelyMp4]).status === 0) {
      throw new Error("JXA CLI accepted .mp4 without companion .srt");
    }
    if (
      run("automator-missing-srt", "osascript", ["-l", "JavaScript", automatorBundle, lonelyMp4], dryEnv)
        .status === 0
    ) {
      throw new Error("Automator accepted .mp4 without companion .srt");
    }
  }

  if (isWin) {
    const sysRoot = process.env.SystemRoot || "C:\\Windows";
    const cscript64 = path.join(sysRoot, "System32", "cscript.exe");
    const cscript32 = path.join(sysRoot, "SysWOW64", "cscript.exe");
    const wsh = (name: string, args: string[], exe = cscript64, cwd = ROOT) =>
      run(name, exe, ["//nologo", "//E:JScript", wshBundle, ...args], dryEnv, cwd);

    const wshSampleDry = checkBatch(wsh("sample-dry-wsh", [SAMPLE_MP4]), "WSH", 1);
    assertParity("WSH 64-bit Single sample.mp4 (--dry-run)", nodeSampleDry, wshSampleDry);

    const wshSampleAt = checkBatch(wsh("sample-at-wsh", [SAMPLE_MP4, "--at", "1.0"]), "WSH", 1);
    assertParity("WSH 64-bit Single sample.mp4 (--at 1.0)", nodeSampleAt, wshSampleAt);

    const wshTestAt = checkBatch(
      wsh("test-at-wsh", ["tests\\test.mp4", "--at", "4.0"], cscript64, ROOT),
      "WSH",
      1
    );
    assertParity("WSH 64-bit Relative test.mp4 (--at 4.0)", nodeTestAt, wshTestAt);

    // Also test standalone execution from an external working directory
    const outsideDir = path.join(OUTPUT, "outside-cwd");
    mkdirSync(outsideDir, { recursive: true });
    const isolatedScript = path.join(outsideDir, "quicktime-subtitle.cscript.js");
    copyFileSync(wshBundle, isolatedScript);
    const outsideRun = checkBatch(
      run(
        "outside-wsh",
        cscript64,
        ["//nologo", "//E:JScript", isolatedScript, TEST_SRT, "--at", "4.0"],
        dryEnv,
        outsideDir
      ),
      "WSH",
      1
    );
    assertParity("WSH Outside CWD standalone test.srt (--at 4.0)", nodeTestAt, outsideRun);

    const wshSrt = checkBatch(wsh("srt-wsh", [upperSrt]), "WSH", 1);
    assertParity("WSH 64-bit Case-insensitive .SRT + .MP4", nodeSrt, wshSrt);

    const wshFolder = checkBatch(wsh("folder-wsh", [caseDir]), "WSH", 2, 1);
    assertParity("WSH 64-bit Recursive folder", nodeFolder, wshFolder);

    if (existsSync(cscript32)) {
      const wsh32 = checkBatch(
        wsh("test-at-wsh32", [TEST_MP4, "--at", "4.0"], cscript32),
        "WSH",
        1
      );
      assertParity("WSH 32-bit SysWOW64 test.mp4 (--at 4.0)", nodeTestAt, wsh32);
    }

    if (wsh("missing-input-wsh", []).status === 0) {
      throw new Error("WSH CLI accepted missing input");
    }
    if (wsh("missing-srt-wsh", [lonelyMp4]).status === 0) {
      throw new Error("WSH CLI accepted .mp4 without companion .srt");
    }

    // Real .NET Framework 4.x csc.exe compilation and --self-test of WinForms WMP + WPF overlay helper
    const winDir = process.env.WINDIR || sysRoot;
    const csFile = path.join(OUTPUT, "qtsub-winui-test.cs");
    writeFileSync(csFile, WINUI_CSHARP_SOURCE, "ascii");
    const targets: Array<{ arch: "x64" | "x86"; dir: string }> = [
      { arch: "x64", dir: path.join(winDir, "Microsoft.NET", "Framework64", "v4.0.30319") },
      { arch: "x86", dir: path.join(winDir, "Microsoft.NET", "Framework", "v4.0.30319") }
    ];
    let compiledWinUiCount = 0;
    for (const target of targets) {
      const csc = path.join(target.dir, "csc.exe");
      const wpfDir = path.join(target.dir, "WPF");
      if (!existsSync(csc) || !existsSync(path.join(wpfDir, "PresentationFramework.dll"))) {
        continue;
      }
      const outExe = path.join(OUTPUT, "qtsub-winui-test-" + target.arch + ".exe");
      const cscArgs = buildWinUiCscArgs(wpfDir, target.arch, outExe, csFile);
      const compile = run("winui-csc-" + target.arch, csc, cscArgs);
      if (compile.status !== 0 || !existsSync(outExe)) {
        throw new Error(
          "WinUI csc.exe compilation failed (" + target.arch + "): " + safe(compile.output, 900)
        );
      }
      const selfTest = run("winui-selftest-" + target.arch, outExe, ["--self-test"]);
      if (selfTest.status !== 0 || !selfTest.output.includes("SELFTEST_OK")) {
        throw new Error(
          "WinUI --self-test failed (" + target.arch + "): " + safe(selfTest.output, 900)
        );
      }
      compiledWinUiCount++;
      lines.push(
        "| WinUI WinForms+WPF (" + target.arch + " csc.exe --self-test) | - | - | PASS |"
      );
    }
    if (compiledWinUiCount === 0) {
      throw new Error("No .NET Framework 4.x csc.exe found for WinUI verification");
    }
  }

  lines.push(
    "",
    "- PASS：Node 与当前系统原生宿主（macOS JXA / Automator 或 Windows WSH `cscript.exe`）对 `tests/sample.mp4`、`tests/test.mp4` 与递归目录输出的 `cueDigest`、`timelineDigest` 和匹配字幕文本完全一致。",
    "- PASS：缺失输入与缺少同名 `.srt` 的 `.mp4` 均明确拒绝执行。",
    "- 日志：tests/output/directory-*.log"
  );
  return lines;
}

try {
  const lines = main();
  writeFileSync(REPORT, "\n" + lines.join("\n") + "\n", { flag: "a" });
  console.log(lines.join("\n"));
} catch (error) {
  mkdirSync(OUTPUT, { recursive: true });
  const message = "FAIL: " + safe(error, 1100);
  writeFileSync(
    REPORT,
    "\n## MP4/SRT 与递归目录验证\n\n- **FAIL**：" + message + "\n",
    { flag: "a" }
  );
  console.error(message);
  process.exitCode = 1;
}
