import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { CapabilityResult, extractProbeResult, mdEscape } from "./test-utils";

const ROOT = process.cwd();
const OUT = path.join(ROOT, "tests", "output");
const REPORT = path.join(ROOT, "test_report.md");
const STATUSES = new Set(["supported", "unavailable", "error", "not_tested"]);

const REQUIRED_MAC_SUPPORTED = [
  "objc.foundation_import",
  "objc.foundation_utf8_srt_roundtrip",
  "objc.process_env_bridge",
  "objc.appkit_import",
  "objc.appkit_window_constants",
  "objc.register_subclass_api",
  "objc.register_subclass_nstimer",
  "automation.application_global",
  "automation.current_application",
  "automation.path_constructor"
];

const REQUIRED_WIN_SUPPORTED = [
  "wsh.engine_info",
  "activex.fso_import",
  "activex.adodb_utf8_srt_roundtrip",
  "activex.shell_env_bridge",
  "dotnet.framework4_winforms_wpf_csc"
];

function run(command: string, args: string[], log: string, timeout = 90_000) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: "utf8",
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true
  });
  const stdout = typeof result.stdout === "string" ? result.stdout : "";
  const stderr = typeof result.stderr === "string" ? result.stderr : "";
  const status = result.error ? -1 : (result.status ?? -1);
  const output = stdout + "\n" + stderr;
  writeFileSync(
    path.join(OUT, log),
    [
      "$ " + [command, ...args].join(" "),
      "exit=" + status,
      "STDOUT:",
      stdout,
      "STDERR:",
      stderr,
      result.error ? "SPAWN ERROR: " + String(result.error) : ""
    ].join("\n"),
    "utf8"
  );
  return { status, output };
}

function environment(): string {
  if (process.platform === "darwin") {
    const result = spawnSync("sw_vers", [], { encoding: "utf8", timeout: 10_000 });
    return (
      (typeof result.stdout === "string" ? result.stdout : "")
        .trim()
        .replace(/\r?\n/g, "; ") || "macOS"
    );
  }
  return process.platform + " " + process.arch;
}

function validCapabilities(data: CapabilityResult): boolean {
  return (
    Object.keys(data.capabilities).length > 0 &&
    Object.values(data.capabilities).every((item) => STATUSES.has(item.status))
  );
}

function main(): number {
  mkdirSync(OUT, { recursive: true });
  const errors: string[] = [];

  const tsxCli = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  const unit = run(
    process.execPath,
    [tsxCli, "--test", "tests/unit.test.ts"],
    "unit-tests.log",
    180_000
  );
  if (unit.status !== 0) {
    errors.push("Node.js TypeScript unit tests failed; see unit-tests.log");
  }

  let nativeProbe: CapabilityResult | undefined;
  let probeLabel = "原生能力探针";
  let probeLog = "native-probe.log";

  if (process.platform === "darwin") {
    probeLabel = "JXA 原生能力探针";
    probeLog = "jxa.log";
    const result = run("osascript", ["-l", "JavaScript", "tests/probe.js"], probeLog);
    if (result.status !== 0) {
      errors.push("JXA probe failed (exit=" + result.status + ")");
    } else {
      try {
        const data = extractProbeResult(result.output);
        if (!validCapabilities(data)) throw new Error("Empty or invalid capability map");
        nativeProbe = data;
        for (const cap of REQUIRED_MAC_SUPPORTED) {
          if (data.capabilities[cap]?.status !== "supported") {
            errors.push(
              "Required JXA capability not supported: " +
                cap +
                " (" +
                (data.capabilities[cap]?.detail ?? "missing") +
                ")"
            );
          }
        }
      } catch (error) {
        errors.push("JXA invalid output: " + String(error));
      }
    }
  } else if (process.platform === "win32") {
    probeLabel = "WSH / ActiveX 原生能力探针";
    probeLog = "wsh.log";
    const sysRoot = process.env.SystemRoot || "C:\\Windows";
    const cscript64 = path.join(sysRoot, "System32", "cscript.exe");
    const cscript32 = path.join(sysRoot, "SysWOW64", "cscript.exe");
    const result = run(cscript64, ["//nologo", "//E:JScript", "tests/probe.wsh.js"], probeLog);
    if (result.status !== 0) {
      errors.push("WSH 64-bit cscript probe failed (exit=" + result.status + ")");
    } else {
      try {
        const data = extractProbeResult(result.output);
        if (!validCapabilities(data)) throw new Error("Empty or invalid capability map");
        nativeProbe = data;
        for (const cap of REQUIRED_WIN_SUPPORTED) {
          if (data.capabilities[cap]?.status !== "supported") {
            errors.push(
              "Required WSH capability not supported: " +
                cap +
                " (" +
                (data.capabilities[cap]?.detail ?? "missing") +
                ")"
            );
          }
        }
      } catch (error) {
        errors.push("WSH invalid output: " + String(error));
      }
    }

    if (existsSync(cscript32)) {
      const wow = run(cscript32, ["//nologo", "//E:JScript", "tests/probe.wsh.js"], "wsh-32bit.log");
      if (wow.status !== 0) {
        errors.push("WSH 32-bit SysWOW64 cscript probe failed (exit=" + wow.status + ")");
      }
    }
  } else {
    errors.push("Unsupported OS for native probe: " + process.platform);
  }

  const globals = nativeProbe?.globals ?? {};
  const capabilities = nativeProbe?.capabilities ?? {};
  const lines = [
    "# QuickTime Subtitle — 跨平台原生能力与单元测试报告 (" + mdEscape(process.platform) + ")",
    "",
    "- 测试时间 (UTC): " + new Date().toISOString(),
    "- 系统: " + mdEscape(environment()),
    "- Node.js: " + mdEscape(process.version),
    "- GitHub SHA: " + mdEscape(process.env.GITHUB_SHA ?? "local"),
    "- GitHub Run: " + mdEscape(process.env.GITHUB_RUN_ID ?? "local"),
    "",
    "## 测试状态",
    "",
    "| 测试 | 结果 | 日志 |",
    "|---|---|---|",
    "| Node.js TypeScript 单元测试 | " +
      (unit.status === 0 ? "PASS" : "FAIL") +
      " | tests/output/unit-tests.log |",
    "| " +
      probeLabel +
      " | " +
      (nativeProbe && errors.length === 0 ? "PASS" : "FAIL") +
      " | tests/output/" +
      probeLog +
      " |",
    "",
    "## 宿主全局接口类型 (typeof)",
    "",
    "| Global | 类型 |",
    "|---|---|"
  ];
  for (const key of Object.keys(globals).sort()) {
    lines.push("| " + mdEscape(key) + " | " + mdEscape(globals[key]) + " |");
  }
  lines.push("", "## 原生能力边界矩阵", "", "| 能力 | 状态 | 详情 |", "|---|---|---|");
  for (const key of Object.keys(capabilities).sort()) {
    lines.push(
      "| " +
        mdEscape(key) +
        " | " +
        mdEscape(capabilities[key].status) +
        " | " +
        mdEscape(capabilities[key].detail) +
        " |"
    );
  }
  lines.push(
    "",
    "## 失败项",
    ""
  );
  lines.push(...(errors.length ? errors.map((error) => "- " + mdEscape(error)) : ["- 无"]));
  lines.push("", "完整 stdout/stderr 见 GitHub Actions 上传的 tests/output/ 日志。", "");
  writeFileSync(REPORT, lines.join("\n"), "utf8");
  console.log(lines.join("\n"));
  return errors.length ? 1 : 0;
}

try {
  process.exitCode = main();
} catch (error) {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(
    REPORT,
    "# QuickTime Subtitle — 能力探测报告\n\n- 结论：**FAIL**\n- Runner exception: " +
      mdEscape(error) +
      "\n",
    "utf8"
  );
  console.error(error);
  process.exitCode = 1;
}
