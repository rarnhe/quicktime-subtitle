import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createNodeFilePort } from "../src/adapters/node-fs";
import {
  createSubtitleSyncController,
  parsePlayArguments,
  resolveMediaSessions,
  runPlayCli
} from "../src/core/play";
import {
  createSubtitleIndex,
  findActiveCuesAt,
  findActiveCuesFromIndex,
  findSubtitleCueAt,
  findSubtitleTextAt,
  parseSrt,
  parseSrtTimestamp
} from "../src/core/srt";
import type { LiveSessionRequest, PlayerPort } from "../src/ports/player-port";
import { sha256Hex } from "../src/shared/sha256";
import {
  PROBE_PREFIX,
  extractBatchOutput,
  extractProbeResult,
  mdEscape,
  safe
} from "./test-utils";

const ROOT = process.cwd();
const TESTS = path.join(ROOT, "tests");

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(full) : [full];
  });
}

test("probe and batch JSON extractors handle noise and validate schema", () => {
  const probe = { schema: 1, globals: { ObjC: "object" }, capabilities: {} };
  assert.deepEqual(
    extractProbeResult("noise\n>> " + PROBE_PREFIX + JSON.stringify(probe)),
    probe
  );
  assert.throws(() => extractProbeResult("no marker"), /Structured JSON marker/);

  const batch = {
    schema: 1,
    runtime: "JXA",
    mode: "dry-run",
    pollIntervalMs: 120,
    discoveredCount: 1,
    sessionCount: 1,
    sessions: [],
    skippedCount: 0,
    failureCount: 0
  };
  assert.deepEqual(extractBatchOutput("log\n" + JSON.stringify(batch, null, 2)), batch);
  assert.throws(() => extractBatchOutput('{"schema":2}'), /schema/);
  assert.equal(mdEscape("a|b\nc"), "a\\|b c");
  assert.equal(safe("err|fail\nline"), "err/fail line");
});

test("parseSrtTimestamp parses comma, dot, and short millisecond timestamps", () => {
  assert.equal(parseSrtTimestamp("00:01:23,450"), 83.45);
  assert.equal(parseSrtTimestamp("01:00:00.250"), 3600.25);
  assert.equal(parseSrtTimestamp("00:00:05,5"), 5.5);
  assert.throws(() => parseSrtTimestamp("00:75:00,000"), /Invalid SRT timestamp/);
  assert.throws(() => parseSrtTimestamp("bad"), /Invalid SRT timestamp/);
});

test("parseSrt handles BOM, CRLF, HTML/ASS tags, unsorted blocks, and bilingual merge", () => {
  const raw = [
    "\uFEFF2\r",
    "00:00:03,000 --> 00:00:05,000\r",
    "{\\an8}<b>Second</b> line\r",
    "\r",
    "1\r",
    "00:00:01,000 --> 00:00:02,500\r",
    "你好世界\r",
    "\r",
    "3\r",
    "00:00:01,000 --> 00:00:02,500\r",
    "Hello World\r"
  ].join("\n");

  const cues = parseSrt(raw);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].index, 1);
  assert.equal(cues[0].start, 1);
  assert.equal(cues[0].end, 2.5);
  assert.equal(cues[0].text, "你好世界\nHello World");
  assert.equal(cues[1].index, 2);
  assert.equal(cues[1].text, "Second line");
});

test("parseSrt rejects invalid cue ranges and non-SRT text", () => {
  assert.deepEqual(parseSrt("   \n\r\n "), []);
  assert.throws(
    () => parseSrt("1\n00:00:05,000 --> 00:00:02,000\nOops"),
    /end < start/
  );
  assert.throws(
    () => parseSrt("hello world without timing"),
    /no valid subtitle timing blocks/
  );
});

test("binary search subtitle lookup handles boundaries, gaps, nested overlaps, and 5000 cues", () => {
  const cues = parseSrt(
    [
      "1\n00:00:01,000 --> 00:00:02,000\nFirst",
      "2\n00:00:02,000 --> 00:00:03,500\nSecond",
      "3\n00:00:05,000 --> 00:00:06,000\nThird"
    ].join("\n\n")
  );
  assert.equal(findSubtitleCueAt(cues, 0.5), null);
  assert.equal(findSubtitleTextAt(cues, 1.0), "First");
  // Exact boundary transitions cleanly to newly starting cue.
  assert.equal(findSubtitleTextAt(cues, 2.0), "Second");
  assert.equal(findSubtitleTextAt(cues, 3.5), "Second");
  assert.equal(findSubtitleTextAt(cues, 4.0), "");
  assert.equal(findSubtitleTextAt(cues, 5.5), "Third");
  assert.equal(findSubtitleTextAt(cues, 6.1), "");

  // Nested overlapping cue [0, 100] alongside short cues [10, 11], [20, 21]
  const nested = [
    { index: 1, start: 0, end: 100, text: "Banner" },
    { index: 2, start: 10, end: 11, text: "Short A" },
    { index: 3, start: 20, end: 21, text: "Short B" }
  ];
  const nestedIndex = createSubtitleIndex(nested);
  assert.deepEqual(
    findActiveCuesFromIndex(nestedIndex, 20.5).map((c) => c.text),
    ["Banner", "Short B"]
  );
  assert.deepEqual(
    findActiveCuesAt(nested, 15).map((c) => c.text),
    ["Banner"]
  );

  // 5000 cues lookup parity & speed
  const large = Array.from({ length: 5000 }, (_, i) => ({
    index: i + 1,
    start: i * 2,
    end: i * 2 + 1.5,
    text: "Cue " + (i + 1)
  }));
  const largeIndex = createSubtitleIndex(large);
  const t0 = performance.now();
  for (let i = 0; i < 500; i++) {
    const idx = i * 9;
    assert.equal(findActiveCuesFromIndex(largeIndex, idx * 2 + 0.5)[0]?.text, "Cue " + (idx + 1));
  }
  assert.ok(performance.now() - t0 < 500);
});

test("pure TS sha256Hex matches Node crypto createHash across ASCII and CJK UTF-8", () => {
  for (const text of ["", "quicktime-subtitle", "你好，QuickTime 外挂字幕条！🎬"]) {
    const expected = createHash("sha256").update(text, "utf8").digest("hex");
    assert.equal(sha256Hex(text), expected);
  }
});

test("parsePlayArguments validates positional input and flags", () => {
  const parsed = parsePlayArguments([
    "tests/sample.mp4",
    "--srt",
    "tests/sample.srt",
    "--interval-ms",
    "150",
    "--offset-ms",
    "-200",
    "--font-size",
    "32",
    "--opacity",
    "0.85",
    "--click-through",
    "--level",
    "floating",
    "--max-ticks",
    "25",
    "--at",
    "1.25"
  ]);
  assert.equal(parsed.input, "tests/sample.mp4");
  assert.equal(parsed.srtPath, "tests/sample.srt");
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.atSeconds, 1.25);
  assert.equal(parsed.pollIntervalMs, 150);
  assert.equal(parsed.offsetMs, -200);
  assert.equal(parsed.overlay.fontSize, 32);
  assert.equal(parsed.overlay.backgroundOpacity, 0.85);
  assert.equal(parsed.overlay.clickThrough, true);
  assert.equal(parsed.overlay.windowLevel, "floating");
  assert.equal(parsed.maxTicks, 25);

  assert.throws(() => parsePlayArguments([]), /Missing input/);
  assert.throws(() => parsePlayArguments(["a.mp4", "b.mp4"]), /extra argument/);
  assert.throws(() => parsePlayArguments(["a.mp4", "--unknown"]), /Unknown option/);
  assert.throws(() => parsePlayArguments(["a.mp4", "--interval-ms", "20"]), /50 and 1000/);
});

test("resolveMediaSessions resolves relative files, --srt overrides, and recursive folders", () => {
  const port = createNodeFilePort();
  const rel = resolveMediaSessions(parsePlayArguments(["./tests/sample.mp4"]), port);
  assert.equal(rel.sessions.length, 1);
  assert.equal(rel.sessions[0].videoPath, path.join(TESTS, "sample.mp4"));
  assert.equal(rel.sessions[0].srtPath, path.join(TESTS, "sample.srt"));

  const tempDir = mkdtempSync(path.join(os.tmpdir(), "qt-sub-unit-"));
  try {
    mkdirSync(path.join(tempDir, "nested"), { recursive: true });
    const aMp4 = path.join(tempDir, "movie.MP4");
    const aSrt = path.join(tempDir, "movie.SRT");
    const bMp4 = path.join(tempDir, "nested", "lonely.mp4");
    copyFileSync(path.join(TESTS, "sample.mp4"), aMp4);
    copyFileSync(path.join(TESTS, "sample.srt"), aSrt);
    copyFileSync(path.join(TESTS, "sample.mp4"), bMp4);
    writeFileSync(path.join(tempDir, "nested", "notes.txt"), "ignore", "utf8");

    const dirRes = resolveMediaSessions(parsePlayArguments([tempDir]), port);
    assert.equal(dirRes.sessions.length, 1);
    assert.equal(dirRes.sessions[0].videoPath, aMp4);
    assert.equal(dirRes.sessions[0].srtPath, aSrt);
    assert.deepEqual(dirRes.skipped, [{ input: bMp4, reason: "missing_srt" }]);

    // Video without companion .srt fails without --srt, succeeds with --srt
    assert.throws(
      () => resolveMediaSessions(parsePlayArguments([bMp4]), port),
      /Companion \.srt subtitle file not found/
    );
    const overrideRes = resolveMediaSessions(
      parsePlayArguments([bMp4, "--srt", aSrt]),
      port
    );
    assert.equal(overrideRes.sessions[0].srtPath, aSrt);

    // Reject '.' and '/'
    assert.throws(
      () => resolveMediaSessions(parsePlayArguments(["."]), port),
      /root\/current directory/
    );
    assert.throws(
      () => resolveMediaSessions(parsePlayArguments(["/"]), port),
      /root\/current directory/
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("SubtitleSyncController deduplicates renders, applies offset, and stops cleanly", () => {
  const cues = parseSrt(readFileSync(path.join(TESTS, "sample.srt"), "utf8"));
  const controller = createSubtitleSyncController(cues, {
    offsetMs: 500,
    maxTicks: 5
  });

  // 0.0 + 0.5s offset hits Cue 1!
  const d1 = controller.onTick({ state: "active", currentTime: 0.0, playing: true });
  assert.equal(d1.action, "render");
  assert.equal(d1.visible, true);
  assert.match(d1.text, /QuickTime/);

  // Same cue at 0.2s (+0.5 = 0.7s) -> noop
  const d2 = controller.onTick({ state: "active", currentTime: 0.2, playing: true });
  assert.equal(d2.action, "noop");
  assert.equal(d2.visible, true);

  // Gap at 1.6s (+0.5 = 2.1s) -> render hidden
  const d3 = controller.onTick({ state: "active", currentTime: 1.6, playing: true });
  assert.equal(d3.action, "render");
  assert.equal(d3.visible, false);
  assert.equal(d3.text, "");

  // Document closed after being active -> immediate stop
  const d4 = controller.onTick({ state: "idle", currentTime: 0, playing: false });
  assert.equal(d4.action, "stop");
  assert.equal(d4.reason, "document_closed");
});

test("runPlayCli drives mock PlayerPort in live mode and records session summary", () => {
  const calls: LiveSessionRequest[] = [];
  const mockPlayer: PlayerPort = {
    runLiveSession(req) {
      calls.push(req);
      req.onTick({ state: "active", currentTime: 0.1, playing: true });
      req.onTick({ state: "active", currentTime: 1.0, playing: true });
      req.onTick({ state: "closed", currentTime: 1.0, playing: false });
      return {
        ticks: 3,
        renders: 1,
        lastTimeSeconds: 1.0,
        stopReason: "document_closed"
      };
    }
  };

  const result = runPlayCli(
    [path.join(TESTS, "sample.mp4"), "--interval-ms", "100"],
    createNodeFilePort(),
    mockPlayer,
    "Node"
  );
  assert.equal(result.mode, "live");
  assert.equal(result.sessionCount, 1);
  assert.equal(result.failureCount, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pollIntervalMs, 100);
  assert.equal(result.sessions[0].liveSummary?.stopReason, "document_closed");
});

test("hexagonal architecture and repository invariants hold", () => {
  const srcFiles = filesUnder(path.join(ROOT, "src"));
  assert.ok(srcFiles.length > 0);
  assert.ok(srcFiles.every((f) => f.endsWith(".ts")));
  assert.deepEqual(
    filesUnder(TESTS).filter((f) => f.endsWith(".py")),
    []
  );

  for (const coreFile of ["src/core/srt.ts", "src/core/play.ts"]) {
    const content = readFileSync(path.join(ROOT, coreFile), "utf8");
    assert.doesNotMatch(
      content,
      /node:|adapters\/|\bObjC\b|\$\.|\bApplication\(|\bPath\(|\bprocess\./
    );
  }

  const mp4 = readFileSync(path.join(TESTS, "sample.mp4"));
  assert.ok(mp4.length > 1000);
  assert.equal(mp4.subarray(4, 8).toString("ascii"), "ftyp");

  const build = readFileSync(path.join(ROOT, "build.js"), "utf8");
  assert.ok(build.includes("quicktime-subtitle.osascript.js"));
  assert.ok(build.includes("quicktime-subtitle.automator.js"));
  assert.ok(build.includes("function run(input, parameters)"));
  assert.ok(build.includes("return input;"));

  const lock = JSON.parse(readFileSync(path.join(ROOT, "package-lock.json"), "utf8"));
  assert.equal(lock.lockfileVersion, 3);
  assert.ok(lock.packages["node_modules/@esbuild/darwin-arm64"]);
  assert.ok(lock.packages["node_modules/@esbuild/darwin-x64"]);

  const tsconfig = JSON.parse(readFileSync(path.join(ROOT, "tsconfig.json"), "utf8"));
  assert.equal(tsconfig.compilerOptions.module, "Preserve");
  assert.equal(tsconfig.compilerOptions.moduleResolution, "Bundler");
  assert.equal(tsconfig.compilerOptions.ignoreDeprecations, undefined);
});
