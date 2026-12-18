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
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import vm from "node:vm";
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
import {
  basenamePath,
  dirnamePath,
  isAbsolutePath,
  isFilesystemRoot,
  joinPath,
  normalizePath,
  relativePath,
  resolveFromCwd,
  toWindowsPath
} from "../src/shared/path-utils";
import {
  decodeTextBytes,
  decodeUtf8,
  encodeBase64Utf8,
  sha256Hex
} from "../src/shared/sha256";
import {
  JXA_PROBE_PREFIX,
  PROBE_PREFIX,
  WSH_PROBE_PREFIX,
  extractBatchOutput,
  extractProbeResult,
  mdEscape,
  safe
} from "./test-utils";

const ROOT = process.cwd();
const TESTS = path.join(ROOT, "tests");
const require = createRequire(import.meta.url);
const buildMod = require("../build.js") as {
  lowerClassicJScript: (source: string) => { code: string; regexes: [string, string][] };
  validateClassicJScript: (code: string) => void;
  buildAll: (options?: { outputDir?: string; logLevel?: string }) => Promise<{
    artifacts: string[];
    bundleBytes: Record<string, number>;
  }>;
};

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(full) : [full];
  });
}

test("probe and batch JSON extractors handle noise and validate JXA/WSH schemas", () => {
  const probe = { schema: 1, globals: { ObjC: "object" }, capabilities: {} };
  assert.deepEqual(
    extractProbeResult("noise\n>> " + JXA_PROBE_PREFIX + JSON.stringify(probe)),
    probe
  );
  assert.deepEqual(
    extractProbeResult("noise\n" + WSH_PROBE_PREFIX + JSON.stringify(probe)),
    probe
  );
  assert.equal(PROBE_PREFIX, JXA_PROBE_PREFIX);
  assert.throws(() => extractProbeResult("no marker"), /Structured JSON marker/);

  for (const runtime of ["JXA", "WSH", "Node"] as const) {
    const batch = {
      schema: 1,
      runtime,
      mode: "dry-run",
      pollIntervalMs: 120,
      discoveredCount: 1,
      sessionCount: 1,
      sessions: [],
      skippedCount: 0,
      failureCount: 0
    };
    assert.deepEqual(extractBatchOutput("log\n" + JSON.stringify(batch, null, 2)), batch);
  }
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
  assert.equal(findSubtitleTextAt(cues, 2.0), "Second");
  assert.equal(findSubtitleTextAt(cues, 3.5), "Second");
  assert.equal(findSubtitleTextAt(cues, 4.0), "");
  assert.equal(findSubtitleTextAt(cues, 5.5), "Third");
  assert.equal(findSubtitleTextAt(cues, 6.1), "");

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
    assert.equal(
      findActiveCuesFromIndex(largeIndex, idx * 2 + 0.5)[0]?.text,
      "Cue " + (idx + 1)
    );
  }
  assert.ok(performance.now() - t0 < 500);
});

test("ES3 sha256Hex, encodeBase64Utf8, decodeUtf8, and decodeTextBytes match Node crypto and handle BOMs", () => {
  for (const text of ["", "quicktime-subtitle", "你好，QuickTime 外挂字幕条！🎬"]) {
    const expected = createHash("sha256").update(text, "utf8").digest("hex");
    assert.equal(sha256Hex(text), expected);
    assert.equal(decodeUtf8(Buffer.from(text, "utf8")), text);
    assert.equal(encodeBase64Utf8(text), Buffer.from(text, "utf8").toString("base64"));
  }

  // UTF-16LE BOM
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("你好WMP", "utf16le")]);
  assert.equal(decodeTextBytes(le), "你好WMP");

  // UTF-16BE BOM
  const beBody = Buffer.from("你好WMP", "utf16le");
  for (let i = 0; i < beBody.length; i += 2) {
    const tmp = beBody[i];
    beBody[i] = beBody[i + 1];
    beBody[i + 1] = tmp;
  }
  assert.equal(decodeTextBytes(Buffer.concat([Buffer.from([0xfe, 0xff]), beBody])), "你好WMP");

  assert.throws(() => decodeUtf8([0x80]), /Invalid UTF-8/);
  assert.throws(() => decodeUtf8([0xe4, 0xbd]), /continuation/);
});

test("cross-platform path-utils handles POSIX, Windows drive, and UNC paths", () => {
  assert.equal(isAbsolutePath("C:\\Users\\demo\\test.mp4"), true);
  assert.equal(isAbsolutePath("\\\\server\\share\\video.mp4"), true);
  assert.equal(isAbsolutePath("tests\\test.mp4"), false);

  assert.equal(normalizePath("c:\\Users\\demo\\..\\clip.mp4"), "C:/Users/clip.mp4");
  assert.equal(normalizePath("C:\\"), "C:/");
  assert.equal(normalizePath("\\\\srv\\share\\sub\\a.srt"), "//srv/share/sub/a.srt");
  assert.equal(isFilesystemRoot("/"), true);
  assert.equal(isFilesystemRoot("C:\\"), true);
  assert.equal(isFilesystemRoot("//srv/share/"), true);
  assert.equal(isFilesystemRoot("C:\\videos"), false);

  assert.equal(dirnamePath("C:\\test.mp4"), "C:/");
  assert.equal(dirnamePath("C:/dir/test.mp4"), "C:/dir");
  assert.equal(basenamePath("C:\\dir\\test.mp4"), "test.mp4");
  assert.equal(joinPath("C:\\", "tests\\test.mp4"), "C:/tests/test.mp4");
  assert.equal(resolveFromCwd("D:\\work", "tests\\test.mp4"), "D:/work/tests/test.mp4");
  assert.equal(relativePath("D:\\work", "D:/work/sub/a.mp4"), "sub/a.mp4");
  assert.equal(toWindowsPath("C:/work/tests/test.mp4"), "C:\\work\\tests\\test.mp4");
});

test("parsePlayArguments validates positional input and flags including --media-info", () => {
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
    "1.25",
    "--media-info"
  ]);
  assert.equal(parsed.input, "tests/sample.mp4");
  assert.equal(parsed.srtPath, "tests/sample.srt");
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.includeMediaInfo, true);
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
  assert.equal(rel.sessions[0].videoPath, normalizePath(path.join(TESTS, "sample.mp4")));
  assert.equal(rel.sessions[0].srtPath, normalizePath(path.join(TESTS, "sample.srt")));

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
    assert.equal(dirRes.sessions[0].videoPath, normalizePath(aMp4));
    assert.equal(dirRes.sessions[0].srtPath, normalizePath(aSrt));
    assert.deepEqual(dirRes.skipped, [
      { input: normalizePath(bMp4), reason: "missing_srt" }
    ]);

    assert.throws(
      () => resolveMediaSessions(parsePlayArguments([bMp4]), port),
      /Companion \.srt subtitle file not found/
    );
    const overrideRes = resolveMediaSessions(
      parsePlayArguments([bMp4, "--srt", aSrt]),
      port
    );
    assert.equal(overrideRes.sessions[0].srtPath, normalizePath(aSrt));

    assert.throws(
      () => resolveMediaSessions(parsePlayArguments(["."]), port),
      /root\/current directory/
    );
    assert.throws(
      () => resolveMediaSessions(parsePlayArguments(["/"]), port),
      /root\/current directory/
    );
    assert.throws(
      () => resolveMediaSessions(parsePlayArguments(["C:\\"]), port),
      /filesystem root/
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("SubtitleSyncController avoids spurious initial <clear>, deduplicates renders, and stops cleanly", () => {
  const cues = parseSrt(readFileSync(path.join(TESTS, "sample.srt"), "utf8"));
  const silentFirst = createSubtitleSyncController(cues, { maxTicks: 5 });
  const d0 = silentFirst.onTick({ state: "active", currentTime: 0.0, playing: true });
  assert.equal(d0.action, "noop");
  assert.equal(d0.visible, false);

  const controller = createSubtitleSyncController(cues, {
    offsetMs: 500,
    maxTicks: 5
  });

  const d1 = controller.onTick({ state: "active", currentTime: 0.0, playing: true });
  assert.equal(d1.action, "render");
  assert.equal(d1.visible, true);
  assert.match(d1.text, /QuickTime/);

  const d2 = controller.onTick({ state: "active", currentTime: 0.2, playing: true });
  assert.equal(d2.action, "noop");
  assert.equal(d2.visible, true);

  const d3 = controller.onTick({ state: "active", currentTime: 1.6, playing: true });
  assert.equal(d3.action, "render");
  assert.equal(d3.visible, false);
  assert.equal(d3.text, "");

  const d4 = controller.onTick({ state: "idle", currentTime: 0, playing: false });
  assert.equal(d4.action, "stop");
  assert.equal(d4.reason, "document_closed");
});

test("runPlayCli drives mock PlayerPort in live and --media-info modes", () => {
  const calls: LiveSessionRequest[] = [];
  const mockPlayer: PlayerPort = {
    inspectMedia(videoPath) {
      return {
        engine: "WMPlayer.OCX",
        playerVersion: "12.0.22621.1",
        title: path.basename(videoPath),
        author: "QuickTimeSubtitle",
        album: "Tests",
        durationSeconds: 16,
        durationString: "00:16",
        bitrate: "963149"
      };
    },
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

  const liveResult = runPlayCli(
    [path.join(TESTS, "sample.mp4"), "--interval-ms", "100"],
    createNodeFilePort(),
    mockPlayer,
    "Node"
  );
  assert.equal(liveResult.mode, "live");
  assert.equal(liveResult.sessionCount, 1);
  assert.equal(liveResult.failureCount, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pollIntervalMs, 100);
  assert.equal(liveResult.sessions[0].sampleFrames, undefined);
  assert.equal(liveResult.sessions[0].liveSummary?.stopReason, "document_closed");

  const infoResult = runPlayCli(
    [path.join(TESTS, "test.mp4"), "--media-info"],
    createNodeFilePort(),
    mockPlayer,
    "Node"
  );
  assert.equal(infoResult.mode, "dry-run");
  assert.ok(Array.isArray(infoResult.sessions[0].sampleFrames));
  assert.equal(infoResult.sessions[0].mediaInfo?.engine, "WMPlayer.OCX");
  assert.equal(infoResult.sessions[0].mediaInfo?.durationSeconds, 16);
});

test("Classic JScript compiler lowers ES6/regexes to valid ASCII ES3 and validates probe.wsh.js", () => {
  const sample = "const o = { default: 1 }; const fn = (x) => o.default + x; const re = /[\\/](a)/gi;";
  const { code, regexes } = buildMod.lowerClassicJScript(sample);
  buildMod.validateClassicJScript(code);
  assert.equal(regexes.length, 1);
  assert.match(code, /new RegExp/);
  assert.throws(() => buildMod.validateClassicJScript("const x = () => 1;"));
  assert.throws(() => buildMod.validateClassicJScript("var r = /x/;"));
  assert.throws(() => buildMod.lowerClassicJScript("var r = /(?<=a)b/;"));

  const probeWsh = readFileSync(path.join(TESTS, "probe.wsh.js"), "ascii");
  buildMod.validateClassicJScript(probeWsh);
});

test("built WSH cscript bundle executes cleanly in ES3 VM sandbox and exercises WinForms+WPF pipe protocol", async () => {
  const tempOut = mkdtempSync(path.join(os.tmpdir(), "qt-sub-wsh-vm-"));
  try {
    await buildMod.buildAll({ outputDir: tempOut, logLevel: "silent" });
    const cscriptCode = readFileSync(
      path.join(tempOut, "quicktime-subtitle.cscript.js"),
      "ascii"
    );
    buildMod.validateClassicJScript(cscriptCode);

    const nodeExpected = runPlayCli(
      [path.join(TESTS, "test.mp4"), "--at", "4.0"],
      createNodeFilePort(),
      {
        runLiveSession() {
          throw new Error("Unexpected live call");
        }
      },
      "Node"
    );

    const runInWshVm = (
      argv: string[],
      simOptions: { failX64Com?: boolean; closeReason?: string } = {}
    ) => {
      const stdoutLines: string[] = [];
      const stderrLines: string[] = [];
      const virtualFiles = new Map<string, string>();
      const virtualDirs = new Set<string>([
        "c:\\users\\demo\\appdata\\local",
        "c:\\windows\\temp"
      ]);
      const receivedPipeCommands: string[] = [];
      const launchedExes: string[] = [];

      const sysFiles = new Set([
        "c:\\windows\\microsoft.net\\framework64\\v4.0.30319\\csc.exe",
        "c:\\windows\\microsoft.net\\framework64\\v4.0.30319\\wpf\\presentationframework.dll",
        "c:\\windows\\microsoft.net\\framework\\v4.0.30319\\csc.exe",
        "c:\\windows\\microsoft.net\\framework\\v4.0.30319\\wpf\\presentationframework.dll"
      ]);

      const context = vm.createContext({
        WScript: {
          FullName: "C:\\Windows\\System32\\cscript.exe",
          Arguments: {
            length: argv.length,
            Item(i: number) {
              return argv[i];
            }
          },
          StdOut: {
            WriteLine(line: string) {
              stdoutLines.push(line);
            }
          },
          StdErr: {
            WriteLine(line: string) {
              stderrLines.push(line);
            }
          },
          Echo(line: string) {
            stdoutLines.push(line);
          },
          Sleep() {},
          Quit(code: number) {
            throw new Error("WScript.Quit:" + code);
          }
        },
        Enumerator: class {
          private idx = 0;
          private items: unknown[];
          constructor(col: unknown[]) {
            this.items = col;
          }
          atEnd() {
            return this.idx >= this.items.length;
          }
          moveNext() {
            this.idx++;
          }
          item() {
            return this.items[this.idx];
          }
        },
        VBArray: class {
          private arr: number[];
          constructor(bytes: number[]) {
            this.arr = bytes;
          }
          toArray() {
            return this.arr;
          }
        },
        ActiveXObject: class {
          constructor(progId: string) {
            if (progId === "Scripting.FileSystemObject") {
              const mapPath = (p: string) => {
                if (/^[a-zA-Z]:/.test(p)) {
                  return path.resolve(ROOT, p.slice(3).replace(/\\/g, "/"));
                }
                return path.resolve(ROOT, p.replace(/\\/g, "/"));
              };
              const normWin = (p: string) => p.replace(/\//g, "\\").toLowerCase();
              return {
                FileExists(p: string) {
                  const key = normWin(p);
                  if (sysFiles.has(key) || virtualFiles.has(key)) return true;
                  try {
                    return statSync(mapPath(p)).isFile();
                  } catch {
                    return false;
                  }
                },
                FolderExists(p: string) {
                  const key = normWin(p);
                  if (virtualDirs.has(key)) return true;
                  try {
                    return statSync(mapPath(p)).isDirectory();
                  } catch {
                    return false;
                  }
                },
                GetParentFolderName(p: string) {
                  const win = p.replace(/\//g, "\\").replace(/\\+$/, "");
                  const idx = win.lastIndexOf("\\");
                  return idx >= 0 ? win.slice(0, idx) : "";
                },
                CreateFolder(p: string) {
                  virtualDirs.add(normWin(p));
                },
                CreateTextFile(p: string) {
                  let content = "";
                  const key = normWin(p);
                  return {
                    Write(chunk: string) {
                      content += chunk;
                    },
                    Close() {
                      virtualFiles.set(key, content);
                    }
                  };
                },
                DeleteFile(p: string) {
                  virtualFiles.delete(normWin(p));
                },
                GetFile(p: string) {
                  const s = statSync(mapPath(p));
                  return { Attributes: 0, Size: s.size };
                },
                GetFolder(p: string) {
                  const real = mapPath(p);
                  const entries = readdirSync(real, { withFileTypes: true });
                  return {
                    Attributes: 0,
                    Files: entries.filter((e) => e.isFile()).map((e) => ({ Name: e.name })),
                    SubFolders: entries
                      .filter((e) => e.isDirectory())
                      .map((e) => ({ Name: e.name }))
                  };
                },
                BuildPath(base: string, name: string) {
                  return base.replace(/[\\/]+$/, "") + "\\" + name;
                }
              };
            }
            if (progId === "WScript.Shell") {
              return {
                CurrentDirectory: "C:\\",
                Environment() {
                  return {
                    Item(key: string) {
                      if (key === "PROCESSOR_ARCHITECTURE") return "AMD64";
                      if (key === "WINDIR" || key === "SystemRoot") return "C:\\Windows";
                      if (key === "LOCALAPPDATA") return "C:\\Users\\Demo\\AppData\\Local";
                      if (key === "TEMP") return "C:\\Windows\\Temp";
                      return "";
                    }
                  };
                },
                Run(cmd: string) {
                  const rspMatch = /(?:"@([^"]+)"|@"([^"]+)"|@(\S+))/.exec(cmd);
                  if (rspMatch) {
                    const rspKey = (rspMatch[1] || rspMatch[2] || rspMatch[3]).toLowerCase();
                    const rspBody = virtualFiles.get(rspKey) || "";
                    const outMatch = /^"?\/out:(.*)$/m.exec(rspBody);
                    if (outMatch) {
                      virtualFiles.set(outMatch[1].replace(/^"|"$/g, "").toLowerCase(), "PE_EXE");
                    }
                  }
                  return 0;
                },
                Exec(cmd: string) {
                  launchedExes.push(cmd);
                  const isX64 = cmd.toLowerCase().includes("qtsub-winui-x64-");
                  const outLines =
                    isX64 && simOptions.failX64Com
                      ? ["ERROR\tCOM_CLASS_NOT_REGISTERED\tClass not registered (0x80040154)"]
                      : [
                          "TICK\tactive\t0.2\t1",
                          "TICK\tactive\t4.0\t1",
                          "TICK\tactive\t14.5\t1",
                          "CLOSED\t" + (simOptions.closeReason || "subtitle_window_closed") + "\t14.5"
                        ];
                  let idx = 0;
                  return {
                    Status: 1,
                    ExitCode: isX64 && simOptions.failX64Com ? 2 : 0,
                    StdOut: {
                      get AtEndOfStream() {
                        return idx >= outLines.length;
                      },
                      ReadLine() {
                        return outLines[idx++] || "";
                      },
                      ReadAll() {
                        return outLines.join("\n");
                      }
                    },
                    StdIn: {
                      WriteLine(line: string) {
                        receivedPipeCommands.push(line);
                      },
                      Close() {}
                    },
                    Terminate() {}
                  };
                }
              };
            }
            if (progId === "ADODB.Stream") {
              let bytes: number[] = [];
              const stream = {
                Type: 1,
                Size: 0,
                Open() {},
                LoadFromFile(p: string) {
                  const real = /^[a-zA-Z]:/.test(p)
                    ? path.resolve(ROOT, p.slice(3).replace(/\\/g, "/"))
                    : path.resolve(ROOT, p.replace(/\\/g, "/"));
                  bytes = Array.from(readFileSync(real));
                  stream.Size = bytes.length;
                },
                Read() {
                  return bytes;
                },
                Close() {}
              };
              return stream;
            }
            if (progId === "WMPlayer.OCX") {
              return {
                versionInfo: "12.0.22621.1",
                newMedia(p: string) {
                  return {
                    duration: 16.0,
                    durationString: "00:16",
                    getItemInfo(k: string) {
                      if (k === "Title") return path.basename(p);
                      if (k === "Bitrate") return "963149";
                      return "";
                    }
                  };
                },
                close() {}
              };
            }
            throw new Error("Unsupported ProgID: " + progId);
          }
        }
      });

      // Strip modern globals inside the VM context so wsh-legacy.js polyfills run.
      vm.runInContext(
        [
          "delete globalThis.JSON;",
          "delete globalThis.Map;",
          "delete globalThis.Set;",
          "delete globalThis.Uint8Array;",
          "delete globalThis.Float64Array;",
          "delete globalThis.DataView;",
          "delete globalThis.TextDecoder;",
          "delete globalThis.TextEncoder;",
          "delete Array.isArray;",
          "delete Array.from;",
          "delete Array.prototype.includes;",
          "delete Array.prototype.map;",
          "delete Array.prototype.filter;",
          "delete Array.prototype.some;",
          "delete String.prototype.trim;",
          "delete String.prototype.startsWith;",
          "delete String.prototype.endsWith;",
          "delete String.prototype.includes;",
          "delete String.prototype.padStart;",
          "delete Number.isFinite;",
          "delete Number.isInteger;"
        ].join("\n"),
        context
      );

      vm.runInContext(cscriptCode, context);
      return {
        stdout: stdoutLines.join("\n"),
        stderr: stderrLines.join("\n"),
        receivedPipeCommands,
        launchedExes
      };
    };

    const dry = runInWshVm(["tests\\test.mp4", "--at", "4.0"]);
    const dryJson = JSON.parse(dry.stdout) as {
      runtime: string;
      sessions: Array<{
        cueDigest: string;
        timelineDigest: string;
        queriedText: string;
        sampleFrames?: unknown[];
      }>;
    };
    assert.equal(dryJson.runtime, "WSH");
    assert.equal(dryJson.sessions[0].cueDigest, nodeExpected.sessions[0].cueDigest);
    assert.equal(dryJson.sessions[0].timelineDigest, nodeExpected.sessions[0].timelineDigest);
    assert.equal(dryJson.sessions[0].queriedText, nodeExpected.sessions[0].queriedText);
    assert.ok(Array.isArray(dryJson.sessions[0].sampleFrames));

    const info = runInWshVm(["tests\\test.mp4", "--media-info"]);
    const infoJson = JSON.parse(info.stdout) as {
      sessions: Array<{ mediaInfo?: { engine: string; durationSeconds: number } }>;
    };
    assert.equal(infoJson.sessions[0].mediaInfo?.engine, "WMPlayer.OCX");
    assert.equal(infoJson.sessions[0].mediaInfo?.durationSeconds, 16);

    const live = runInWshVm(["tests\\test.mp4", "--interval-ms", "100"], {
      closeReason: "subtitle_window_closed"
    });
    const liveJson = JSON.parse(live.stdout) as {
      mode: string;
      sessions: Array<{
        sampleFrames?: unknown[];
        liveSummary?: { ticks: number; renders: number; stopReason: string };
      }>;
    };
    assert.equal(liveJson.mode, "live");
    assert.equal(liveJson.sessions[0].sampleFrames, undefined);
    assert.equal(liveJson.sessions[0].liveSummary?.stopReason, "subtitle_window_closed");
    assert.equal(liveJson.sessions[0].liveSummary?.renders, 2);
    assert.equal(live.receivedPipeCommands[0], "NOOP");
    assert.ok(live.receivedPipeCommands[1].startsWith("RENDER\t1\t"));
    const decodedCue2 = Buffer.from(
      live.receivedPipeCommands[1].split("\t")[2],
      "base64"
    ).toString("utf8");
    assert.match(decodedCue2, /NSPanel/);
    assert.match(live.stderr, /\[00:04\.000\]/);
    assert.doesNotMatch(live.stderr, /\[00:00\.200\] <clear>/);

    // Verify x64 COM_CLASS_NOT_REGISTERED automatically retries x86 helper
    const fallback = runInWshVm(["tests\\test.mp4"], {
      failX64Com: true,
      closeReason: "wmp_window_closed"
    });
    const fallbackJson = JSON.parse(fallback.stdout) as {
      sessions: Array<{ liveSummary?: { stopReason: string } }>;
    };
    assert.equal(fallback.launchedExes.length, 2);
    assert.match(fallback.launchedExes[0], /qtsub-winui-x64-/i);
    assert.match(fallback.launchedExes[1], /qtsub-winui-x86-/i);
    assert.equal(fallbackJson.sessions[0].liveSummary?.stopReason, "wmp_window_closed");
  } finally {
    rmSync(tempOut, { recursive: true, force: true });
  }
});

test("hexagonal architecture, test.mp4 (<5MB), and repository invariants hold", () => {
  const srcFiles = filesUnder(path.join(ROOT, "src")).map((f) =>
    path.relative(ROOT, f).replace(/\\/g, "/")
  );
  assert.ok(srcFiles.length > 0);
  assert.ok(
    srcFiles.every((f) => f.endsWith(".ts") || f === "src/hosts/wsh-legacy.js")
  );
  const adapterFiles = readdirSync(path.join(ROOT, "src", "adapters"));
  assert.ok(adapterFiles.every((name) => /^(?:activex|cocoa|node)-/.test(name)));
  assert.deepEqual(
    filesUnder(TESTS).filter((f) => f.endsWith(".py")),
    []
  );

  for (const coreFile of ["src/core/srt.ts", "src/core/play.ts"]) {
    const content = readFileSync(path.join(ROOT, coreFile), "utf8");
    assert.doesNotMatch(
      content,
      /node:|adapters\/|\bObjC\b|\$\.|\bApplication\(|\bPath\(|\bActiveXObject\b|\bWScript\b|\bprocess\./
    );
  }

  for (const mp4Name of ["sample.mp4", "test.mp4"]) {
    const mp4 = readFileSync(path.join(TESTS, mp4Name));
    assert.ok(mp4.length > 1000 && mp4.length < 5 * 1024 * 1024, mp4Name);
    assert.equal(mp4.subarray(4, 8).toString("ascii"), "ftyp", mp4Name);
  }
  const testCues = parseSrt(readFileSync(path.join(TESTS, "test.srt"), "utf8"));
  assert.equal(testCues.length, 6);

  const build = readFileSync(path.join(ROOT, "build.js"), "utf8");
  assert.ok(build.includes("quicktime-subtitle.osascript.js"));
  assert.ok(build.includes("quicktime-subtitle.automator.js"));
  assert.ok(build.includes("quicktime-subtitle.cscript.js"));
  assert.ok(build.includes("function run(input, parameters)"));
  assert.ok(build.includes("return input;"));

  const lock = JSON.parse(readFileSync(path.join(ROOT, "package-lock.json"), "utf8"));
  assert.equal(lock.lockfileVersion, 3);
  assert.ok(lock.packages["node_modules/@esbuild/darwin-arm64"]);
  assert.ok(lock.packages["node_modules/@esbuild/darwin-x64"]);
  assert.ok(lock.packages["node_modules/@esbuild/win32-x64"]);

  const tsconfig = JSON.parse(readFileSync(path.join(ROOT, "tsconfig.json"), "utf8"));
  assert.equal(tsconfig.compilerOptions.module, "Preserve");
  assert.equal(tsconfig.compilerOptions.moduleResolution, "Bundler");
  assert.equal(tsconfig.compilerOptions.ignoreDeprecations, undefined);
});
