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
import { extractBatchOutput, mdEscape, safe, type BatchResult } from "./test-utils";

const ROOT = process.cwd();
const TESTS = path.join(ROOT, "tests");
const OUTPUT = path.join(TESTS, "output");
const REPORT = path.join(ROOT, "test_report.md");
const SAMPLE_MP4 = path.join(TESTS, "sample.mp4");
const SAMPLE_SRT = path.join(TESTS, "sample.srt");

function run(
  name: string,
  command: string,
  args: string[],
  extraEnv: Record<string, string> = {}
) {
  const res = spawnSync(command, args, {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, ...extraEnv }
  });
  const stdout = typeof res.stdout === "string" ? res.stdout : "";
  const stderr = typeof res.stderr === "string" ? res.stderr : "";
  const status = res.error ? -1 : (res.status ?? -1);
  writeFileSync(
    path.join(OUTPUT, "directory-" + name + ".log"),
    "$ " +
      [command, ...args].join(" ") +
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
  runtime: "Node" | "JXA",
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
  const build = spawnSync("npm", ["run", "build"], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120_000
  });
  writeFileSync(
    path.join(OUTPUT, "directory-build.log"),
    "exit=" + build.status + "\n" + build.stdout + "\n" + build.stderr
  );
  if (build.status !== 0) {
    throw new Error("JXA build failed: " + safe(build.stderr, 850));
  }

  const cliBundle = path.join(ROOT, "dist", "quicktime-subtitle.osascript.js");
  const automatorBundle = path.join(ROOT, "dist", "quicktime-subtitle.automator.js");

  if (!existsSync(cliBundle) || statSync(cliBundle).size < 10_000) {
    throw new Error("JXA CLI bundle missing");
  }
  if (!existsSync(automatorBundle) || statSync(automatorBundle).size < 10_000) {
    throw new Error("Automator standalone bundle missing");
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
  const node = (name: string, args: string[]) =>
    run(name, "npx", ["--no-install", "tsx", "src/hosts/node.ts", ...args], dryEnv);
  const jxa = (name: string, args: string[]) =>
    run(name, cliBundle, args, dryEnv);

  const lines = [
    "## MP4/SRT 与递归目录：Node / JXA SHA256 对照",
    "",
    "| 测试 | Cue SHA256 | Timeline SHA256 | 结果 |",
    "|---|---|---|---|"
  ];

  const assertParity = (label: string, nodeRes: BatchResult, jxaRes: BatchResult) => {
    if (nodeRes.sessionCount !== jxaRes.sessionCount) {
      throw new Error(label + " sessionCount mismatch");
    }
    for (let i = 0; i < nodeRes.sessions.length; i++) {
      const a = nodeRes.sessions[i];
      const b = jxaRes.sessions[i];
      if (
        a.cueCount !== b.cueCount ||
        a.cueDigest !== b.cueDigest ||
        a.timelineDigest !== b.timelineDigest ||
        a.queriedText !== b.queriedText
      ) {
        throw new Error(
          label +
            " parity mismatch at index " +
            i +
            ": " +
            JSON.stringify({ a, b })
        );
      }
      lines.push(
        "| " +
          mdEscape(label + (nodeRes.sessions.length > 1 ? " #" + (i + 1) : "")) +
          " | " +
          a.cueDigest +
          " | " +
          a.timelineDigest +
          " | PASS |"
      );
    }
  };

  // 1. Single MP4 + SRT (--dry-run and --at)
  const drySingleNode = checkBatch(node("single-dry-node", [SAMPLE_MP4]), "Node", 1);
  const drySingleJxa = checkBatch(jxa("single-dry-jxa", [SAMPLE_MP4]), "JXA", 1);
  assertParity("Single MP4 (--dry-run)", drySingleNode, drySingleJxa);

  const singleNode = checkBatch(
    node("single-node", [SAMPLE_MP4, "--at", "1.0"]),
    "Node",
    1
  );
  const singleJxa = checkBatch(
    jxa("single-jxa", [SAMPLE_MP4, "--at", "1.0"]),
    "JXA",
    1
  );
  if (!singleNode.sessions[0].queriedText?.includes("QuickTime")) {
    throw new Error("Expected matched subtitle text at 1.0s");
  }
  assertParity("Single MP4 (--at 1.0)", singleNode, singleJxa);

  // 2. Direct .srt input & case-insensitive .MP4 / .SRT fixture
  const caseDir = path.join(OUTPUT, "case-fixture");
  rmSync(caseDir, { recursive: true, force: true });
  mkdirSync(path.join(caseDir, "nested", "deep"), { recursive: true });
  const upperMp4 = path.join(caseDir, "clip.MP4");
  const upperSrt = path.join(caseDir, "clip.SRT");
  copyFileSync(SAMPLE_MP4, upperMp4);
  copyFileSync(SAMPLE_SRT, upperSrt);

  const srtNode = checkBatch(node("srt-node", [upperSrt]), "Node", 1);
  const srtJxa = checkBatch(jxa("srt-jxa", [upperSrt]), "JXA", 1);
  assertParity("Case-insensitive .SRT + .MP4", srtNode, srtJxa);

  // 3. Recursive folder with matched, nested, lonely (skipped), and ignored non-media
  copyFileSync(SAMPLE_MP4, path.join(caseDir, "nested", "deep", "copy.MP4"));
  copyFileSync(SAMPLE_SRT, path.join(caseDir, "nested", "deep", "copy.srt"));
  const lonelyMp4 = path.join(caseDir, "nested", "lonely.mp4");
  copyFileSync(SAMPLE_MP4, lonelyMp4);
  writeFileSync(path.join(caseDir, "nested", "ignored.txt"), "not media", "utf8");

  const folderNode = checkBatch(node("folder-node", [caseDir]), "Node", 2, 1);
  const folderJxa = checkBatch(jxa("folder-jxa", [caseDir]), "JXA", 2, 1);
  assertParity("Recursive folder", folderNode, folderJxa);

  // 4. Automator bundle direct execution via osascript (single MP4 & folder)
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
      drySingleJxa.sessions[0].cueDigest +
      " | " +
      drySingleJxa.sessions[0].timelineDigest +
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
      folderJxa.sessions[0].cueDigest +
      " | " +
      folderJxa.sessions[0].timelineDigest +
      " | PASS |"
  );

  // 5. Automator JXA Path(...) object input simulation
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
    run(
      "automator-path-object",
      "osascript",
      ["-l", "JavaScript", objectHarness, upperMp4],
      dryEnv
    ),
    "JXA",
    1
  );
  assertParity("Automator Path object MP4", drySingleNode, objectSingle);

  const objectFolder = checkBatch(
    run(
      "automator-path-folder",
      "osascript",
      ["-l", "JavaScript", objectHarness, caseDir],
      dryEnv
    ),
    "JXA",
    2,
    1
  );
  assertParity("Automator Path object folder", folderNode, objectFolder);

  // 6. Negative tests: missing Finder input & video missing companion .srt must fail
  const invalidNoInput = run(
    "automator-no-input",
    "osascript",
    ["-l", "JavaScript", automatorBundle],
    dryEnv
  );
  if (invalidNoInput.status === 0) {
    throw new Error("Automator accepted missing Finder selection");
  }

  const missingSrtCli = jxa("missing-srt", [lonelyMp4]);
  if (missingSrtCli.status === 0) {
    throw new Error("CLI accepted .mp4 without companion .srt");
  }
  const missingSrtAuto = run(
    "automator-missing-srt",
    "osascript",
    ["-l", "JavaScript", automatorBundle, lonelyMp4],
    dryEnv
  );
  if (missingSrtAuto.status === 0) {
    throw new Error("Automator accepted .mp4 without companion .srt");
  }

  lines.push(
    "",
    "- PASS：Node 与 JXA 对单文件（`.mp4`/`.srt`）及递归目录的 `cueDigest`、`timelineDigest` SHA256 完全一致。",
    "- PASS：Automator 版本顶层定义在 `run(input, parameters)` 之前，兼容 Finder `Path(...)` 对象与递归目录。",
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
