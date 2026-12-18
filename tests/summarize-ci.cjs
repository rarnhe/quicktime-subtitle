#!/usr/bin/env node
"use strict";
// npm ci might fail; this aggregator deliberately has no npm dependencies.
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const report = path.join(root, "test_report.md");

if (process.argv[2] === "--combine" && process.argv[3]) {
  const dir = path.resolve(root, process.argv[3]);
  const parts = [
    "# QuickTime Subtitle — macOS & Windows 双轨测试报告",
    "",
    "- GitHub Run: " + (process.env.GITHUB_RUN_VAL || process.env.GITHUB_RUN_ID || "local"),
    "- GitHub SHA: " + (process.env.GITHUB_SHA_VAL || process.env.GITHUB_SHA || "local"),
    ""
  ];
  for (const label of ["macos-latest", "windows-latest"]) {
    const candidate = path.join(dir, "quicktime-subtitle-validation-" + label, "test_report.md");
    parts.push("---", "");
    if (fs.existsSync(candidate)) {
      parts.push(fs.readFileSync(candidate, "utf8").trim(), "");
    } else {
      parts.push("## " + label + " 测试报告缺失", "", "- FAIL: missing artifact report", "");
    }
  }
  fs.writeFileSync(report, parts.join("\n") + "\n", "utf8");
  process.exit(0);
}

const stages = [
  ["npm ci", "STAGE_DEPS", "npm-install.log"],
  ["Doctor", "STAGE_DOCTOR", "doctor.log"],
  ["TypeScript typecheck", "STAGE_TYPES", "typecheck.log"],
  ["Unit + Native probe", "STAGE_PROBES", "probes-runner.log"],
  ["Node/Native SHA256 parity", "STAGE_DIRECTORY", "directory-runner.log"]
];

const osLabel = process.env.RUNNER_OS_LABEL || process.platform;
if (!fs.existsSync(report)) {
  fs.writeFileSync(
    report,
    "# QuickTime Subtitle 测试报告 (" + osLabel + ")\n\n- FAIL: earlier stages produced no report.\n"
  );
}

const lines = ["", "## CI 最终阶段状态 (" + osLabel + ")", ""];
for (const [name, env] of stages) {
  lines.push("- " + name + ": **" + (process.env[env] || "unknown").toUpperCase() + "**");
}
lines.push("", "## 失败阶段日志摘要", "");

const failed = stages.filter(([, env]) => process.env[env] !== "success");
for (const [name, , log] of failed) {
  const file = path.join(root, "tests/output", log);
  lines.push("### " + name, "");
  if (fs.existsSync(file)) {
    const tail = fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/)
      .slice(-25)
      .map((line) => line.slice(0, 450));
    lines.push("```text", ...tail, "```", "");
  } else {
    lines.push("- 日志不存在（该阶段可能未能启动）。", "");
  }
  if (name === "Unit + Native probe") {
    const unitLog = path.join(root, "tests/output/unit-tests.log");
    if (fs.existsSync(unitLog)) {
      const tail = fs
        .readFileSync(unitLog, "utf8")
        .split(/\r?\n/)
        .slice(-70)
        .map((line) => line.slice(0, 450));
      lines.push("#### Node unit test details", "", "```text", ...tail, "```", "");
    }
  }
}

if (!failed.length) {
  lines.push("- 无，所有必要阶段通过。", "");
}

fs.appendFileSync(report, lines.join("\n") + "\n", "utf8");
if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    fs.readFileSync(report, "utf8"),
    "utf8"
  );
}
console.log(lines.join("\n"));
