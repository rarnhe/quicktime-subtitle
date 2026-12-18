/**
 * Core QuickTime / WMP subtitle pairing, playback sync state machine, and
 * deterministic CLI pipeline. Host-neutral: zero Node, Objective-C, or ActiveX deps.
 */
import type { FilePort } from "../ports/file-port";
import type {
  LiveSessionSummary,
  MediaMetadata,
  OverlayStyleOptions,
  PlayerPort,
  PlayerSnapshot,
  TickDecision,
  WindowLevelMode
} from "../ports/player-port";
import {
  basenamePath,
  dirnamePath,
  extnameLower,
  isFilesystemRoot,
  isTemporaryOrHiddenName,
  joinPath,
  resolveFromCwd,
  stripExtension
} from "../shared/path-utils";
import { sha256Hex } from "../shared/sha256";
import {
  createSubtitleIndex,
  findSubtitleTextFromIndex,
  parseSrt,
  type SubtitleCue
} from "./srt";

export const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".m4v"]);
export const SUBTITLE_EXTENSIONS = new Set([".srt"]);

export interface PlayCliOptions {
  input: string;
  srtPath?: string;
  dryRun: boolean;
  includeMediaInfo: boolean;
  atSeconds?: number;
  pollIntervalMs: number;
  offsetMs: number;
  overlay: OverlayStyleOptions;
  maxTicks?: number;
}

export interface MediaSessionPair {
  videoPath: string | null;
  srtPath: string;
}

export interface MediaDiscoveryResult {
  sessions: MediaSessionPair[];
  skipped: Array<{ input: string; reason: string }>;
}

export interface SessionReport {
  videoPath: string | null;
  srtPath: string;
  cueCount: number;
  durationSeconds: number;
  cueDigest: string;
  timelineDigest: string;
  queriedAtSeconds?: number;
  queriedText?: string;
  sampleFrames?: Array<{ timeSeconds: number; text: string; visible: boolean }>;
  mediaInfo?: MediaMetadata;
  liveSummary?: LiveSessionSummary;
}

export interface PlayBatchResult {
  schema: 1;
  runtime: "Node" | "JXA" | "WSH";
  mode: "dry-run" | "live";
  pollIntervalMs: number;
  discoveredCount: number;
  sessionCount: number;
  sessions: SessionReport[];
  skippedCount: number;
  skipped: Array<{ input: string; reason: string }>;
  failureCount: number;
  failures: Array<{ input: string; message: string }>;
}

export interface SubtitleSyncController {
  onTick(snapshot: PlayerSnapshot): TickDecision;
  stats(): { ticks: number; renders: number; lastTimeSeconds: number };
}

function usageMessage(): string {
  return (
    "Usage: <script> INPUT.(mp4|mov|m4v|srt) | INPUT_DIRECTORY " +
    "[--srt FILE.srt] [--dry-run] [--media-info] [--at SECONDS] " +
    "[--interval-ms 50..1000] [--offset-ms MS] [--font-size 12..96] " +
    "[--opacity 0.1..1.0] [--click-through] [--level floating|status] [--max-ticks N]"
  );
}

function readNextValue(argv: readonly string[], index: number, flag: string): string {
  if (index + 1 >= argv.length) {
    throw new Error("Missing value for " + flag + "\n" + usageMessage());
  }
  return String(argv[index + 1]);
}

function parseFiniteNumber(raw: string, flag: string): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    throw new Error("Expected finite number for " + flag + ", got: " + raw);
  }
  return num;
}

export function parsePlayArguments(
  argv: readonly string[],
  envDryRun = false
): PlayCliOptions {
  let input: string | undefined;
  let srtPath: string | undefined;
  let dryRun = envDryRun;
  let includeMediaInfo = false;
  let atSeconds: number | undefined;
  let pollIntervalMs = 120;
  let offsetMs = 0;
  let fontSize = 28;
  let backgroundOpacity = 0.72;
  let clickThrough = false;
  let windowLevel: WindowLevelMode = "status";
  let maxTicks: number | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = String(argv[i]);
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--media-info") {
      includeMediaInfo = true;
      dryRun = true;
    } else if (arg === "--click-through") {
      clickThrough = true;
    } else if (arg === "--srt") {
      srtPath = readNextValue(argv, i++, arg);
    } else if (arg === "--at") {
      const value = parseFiniteNumber(readNextValue(argv, i++, arg), arg);
      if (value < 0) throw new Error("--at must be >= 0");
      atSeconds = value;
      dryRun = true;
    } else if (arg === "--interval-ms") {
      const value = parseFiniteNumber(readNextValue(argv, i++, arg), arg);
      if (value < 50 || value > 1000) {
        throw new Error("--interval-ms must be between 50 and 1000");
      }
      pollIntervalMs = Math.round(value);
    } else if (arg === "--offset-ms") {
      offsetMs = parseFiniteNumber(readNextValue(argv, i++, arg), arg);
    } else if (arg === "--font-size") {
      const value = parseFiniteNumber(readNextValue(argv, i++, arg), arg);
      if (value < 12 || value > 96) {
        throw new Error("--font-size must be between 12 and 96");
      }
      fontSize = value;
    } else if (arg === "--opacity") {
      const value = parseFiniteNumber(readNextValue(argv, i++, arg), arg);
      if (value < 0.1 || value > 1.0) {
        throw new Error("--opacity must be between 0.1 and 1.0");
      }
      backgroundOpacity = value;
    } else if (arg === "--level") {
      const value = readNextValue(argv, i++, arg);
      if (value !== "floating" && value !== "status") {
        throw new Error("--level must be 'floating' or 'status'");
      }
      windowLevel = value;
    } else if (arg === "--max-ticks") {
      const value = parseFiniteNumber(readNextValue(argv, i++, arg), arg);
      if (Math.floor(value) !== value || value <= 0) {
        throw new Error("--max-ticks must be a positive integer");
      }
      maxTicks = value;
    } else if (arg.startsWith("-")) {
      throw new Error("Unknown option: " + arg + "\n" + usageMessage());
    } else {
      if (input !== undefined) {
        throw new Error(
          "Expected exactly one input path, got extra argument: " + arg + "\n" + usageMessage()
        );
      }
      input = arg;
    }
  }

  if (!input) {
    throw new Error("Missing input video, .srt, or directory\n" + usageMessage());
  }

  return {
    input,
    ...(srtPath !== undefined ? { srtPath } : {}),
    dryRun,
    includeMediaInfo,
    ...(atSeconds !== undefined ? { atSeconds } : {}),
    pollIntervalMs,
    offsetMs,
    overlay: {
      fontSize,
      backgroundOpacity,
      clickThrough,
      windowLevel
    },
    ...(maxTicks !== undefined ? { maxTicks } : {})
  };
}

function findCompanionFile(
  directory: string,
  targetStem: string,
  allowedExtensions: Set<string>,
  preferredOrder: readonly string[],
  port: FilePort
): string | null {
  const entries = port
    .listEntries(directory)
    .filter((entry) => entry.kind === "file" && !isTemporaryOrHiddenName(entry.name))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));

  const targetLower = targetStem.toLowerCase();
  const candidates = entries.filter((entry) => {
    const ext = extnameLower(entry.name);
    if (!allowedExtensions.has(ext)) return false;
    return stripExtension(entry.name).toLowerCase() === targetLower;
  });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const aExactStem = stripExtension(a.name) === targetStem ? 0 : 1;
    const bExactStem = stripExtension(b.name) === targetStem ? 0 : 1;
    if (aExactStem !== bExactStem) return aExactStem - bExactStem;

    const aExtIdx = preferredOrder.indexOf(extnameLower(a.name));
    const bExtIdx = preferredOrder.indexOf(extnameLower(b.name));
    if (aExtIdx !== bExtIdx) return aExtIdx - bExtIdx;

    return a.name.localeCompare(b.name);
  });

  return joinPath(directory, candidates[0].name);
}

function walkDirectory(root: string, port: FilePort): { videos: string[]; srts: string[] } {
  const videos: string[] = [];
  const srts: string[] = [];
  const stack = [root];

  while (stack.length > 0) {
    const directory = stack.pop()!;
    const entries = port
      .listEntries(directory)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));

    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      if (
        !entry.name ||
        entry.name === "." ||
        entry.name === ".." ||
        entry.name.includes("/") ||
        entry.name.includes("\\")
      ) {
        throw new Error("Unsafe directory entry: " + entry.name);
      }
      if (isTemporaryOrHiddenName(entry.name)) continue;

      const full = joinPath(directory, entry.name);
      if (entry.kind === "directory") {
        stack.push(full);
      } else if (entry.kind === "file") {
        const ext = extnameLower(entry.name);
        if (VIDEO_EXTENSIONS.has(ext)) {
          videos.push(full);
        } else if (SUBTITLE_EXTENSIONS.has(ext)) {
          srts.push(full);
        }
      }
    }
  }

  videos.sort();
  srts.sort();
  return { videos, srts };
}

export function resolveMediaSessions(
  options: PlayCliOptions,
  port: FilePort
): MediaDiscoveryResult {
  const slashInput = options.input.replace(/\\/g, "/");
  const rawTrimmed =
    slashInput.replace(/\/+$/, "") || (slashInput.startsWith("/") ? "/" : ".");
  if (
    rawTrimmed === "/" ||
    rawTrimmed === "." ||
    rawTrimmed === ".." ||
    rawTrimmed.endsWith("/..") ||
    /^[a-zA-Z]:$/.test(rawTrimmed)
  ) {
    throw new Error("Specify a named file or directory, not filesystem root/current directory");
  }

  const target = resolveFromCwd(port.cwd(), options.input);
  if (isFilesystemRoot(target)) {
    throw new Error("Specify a named file or directory, not filesystem root");
  }

  const kind = port.stat(target);

  if (kind === "file") {
    const ext = extnameLower(target);
    if (VIDEO_EXTENSIONS.has(ext)) {
      let srtPath: string | null = null;
      if (options.srtPath) {
        const resolvedSrt = resolveFromCwd(port.cwd(), options.srtPath);
        if (
          port.stat(resolvedSrt) !== "file" ||
          !SUBTITLE_EXTENSIONS.has(extnameLower(resolvedSrt))
        ) {
          throw new Error("Explicit --srt file missing or not a .srt file: " + resolvedSrt);
        }
        srtPath = resolvedSrt;
      } else {
        const stem = stripExtension(basenamePath(target));
        srtPath = findCompanionFile(
          dirnamePath(target),
          stem,
          SUBTITLE_EXTENSIONS,
          [".srt"],
          port
        );
      }
      if (!srtPath) {
        throw new Error("Companion .srt subtitle file not found for: " + target);
      }
      return { sessions: [{ videoPath: target, srtPath }], skipped: [] };
    }

    if (SUBTITLE_EXTENSIONS.has(ext)) {
      if (options.srtPath) {
        throw new Error("--srt cannot be combined with an .srt input file");
      }
      const stem = stripExtension(basenamePath(target));
      const matchedVideo = findCompanionFile(
        dirnamePath(target),
        stem,
        VIDEO_EXTENSIONS,
        [".mp4", ".m4v", ".mov"],
        port
      );
      return { sessions: [{ videoPath: matchedVideo, srtPath: target }], skipped: [] };
    }

    throw new Error("Unsupported input file (expected .mp4/.mov/.m4v or .srt): " + target);
  }

  if (kind === "directory") {
    if (options.srtPath) {
      throw new Error("--srt cannot be used in directory mode");
    }
    const { videos, srts } = walkDirectory(target, port);
    const sessions: MediaSessionPair[] = [];
    const skipped: Array<{ input: string; reason: string }> = [];

    if (videos.length > 0) {
      for (const videoPath of videos) {
        const stem = stripExtension(basenamePath(videoPath));
        const srtPath = findCompanionFile(
          dirnamePath(videoPath),
          stem,
          SUBTITLE_EXTENSIONS,
          [".srt"],
          port
        );
        if (srtPath) {
          sessions.push({ videoPath, srtPath });
        } else {
          skipped.push({ input: videoPath, reason: "missing_srt" });
        }
      }
    } else {
      for (const srtPath of srts) {
        sessions.push({ videoPath: null, srtPath });
      }
    }

    return { sessions, skipped };
  }

  throw new Error("Input file or directory not found: " + target);
}

export function createSubtitleSyncController(
  cues: readonly SubtitleCue[],
  options?: { offsetMs?: number; maxTicks?: number; maxIdleTicks?: number }
): SubtitleSyncController {
  const index = createSubtitleIndex(cues);
  const offsetSeconds = (options?.offsetMs ?? 0) / 1000;
  const maxTicks = options?.maxTicks;
  const maxIdleTicks = options?.maxIdleTicks ?? 250;

  let ticks = 0;
  let renders = 0;
  let idleTicks = 0;
  let hasSeenDocument = false;
  let lastRenderedText = "";
  let lastTimeSeconds = 0;

  return {
    onTick(snapshot: PlayerSnapshot): TickDecision {
      ticks++;

      if (snapshot.state === "closed") {
        return { action: "stop", text: "", visible: false, reason: "document_closed" };
      }

      if (snapshot.state === "idle") {
        if (hasSeenDocument) {
          return { action: "stop", text: "", visible: false, reason: "document_closed" };
        }
        idleTicks++;
        if (idleTicks > maxIdleTicks) {
          return { action: "stop", text: "", visible: false, reason: "no_document_timeout" };
        }
        if (lastRenderedText !== "") {
          lastRenderedText = "";
          renders++;
          return { action: "render", text: "", visible: false };
        }
        return { action: "noop", text: "", visible: false };
      }

      hasSeenDocument = true;
      idleTicks = 0;
      const effectiveTime = Math.max(0, snapshot.currentTime + offsetSeconds);
      lastTimeSeconds = effectiveTime;

      const text = findSubtitleTextFromIndex(index, effectiveTime);
      const visible = text.length > 0;
      const changed = text !== lastRenderedText;

      if (changed) {
        lastRenderedText = text;
        renders++;
      }

      if (maxTicks !== undefined && ticks >= maxTicks) {
        return { action: "stop", text, visible, reason: "max_ticks_reached" };
      }

      return {
        action: changed ? "render" : "noop",
        text,
        visible
      };
    },
    stats() {
      return { ticks, renders, lastTimeSeconds };
    }
  };
}

function buildProbeTimes(cues: readonly SubtitleCue[], atSeconds?: number): number[] {
  const times = new Set<number>([0]);
  for (const cue of cues) {
    const before = Math.max(0, Math.round((cue.start - 0.001) * 1000) / 1000);
    const start = Math.round(cue.start * 1000) / 1000;
    const mid = Math.round(((cue.start + cue.end) / 2) * 1000) / 1000;
    const end = Math.round(cue.end * 1000) / 1000;
    const after = Math.round((cue.end + 0.001) * 1000) / 1000;
    times.add(before);
    times.add(start);
    times.add(mid);
    times.add(end);
    times.add(after);
  }
  if (atSeconds !== undefined) {
    times.add(Math.round(atSeconds * 1000) / 1000);
  }
  return Array.from(times).sort((a, b) => a - b);
}

export function runPlayCli(
  argv: readonly string[],
  filePort: FilePort,
  playerPort: PlayerPort,
  runtime: "Node" | "JXA" | "WSH"
): PlayBatchResult {
  const envDryRun = filePort.getEnv("QUICKTIME_SUBTITLE_DRY_RUN") === "1";
  const options = parsePlayArguments(argv, envDryRun);
  const discovery = resolveMediaSessions(options, filePort);

  const sessions: SessionReport[] = [];
  const failures: Array<{ input: string; message: string }> = [];

  if (!options.dryRun && discovery.sessions.length === 0) {
    failures.push({
      input: options.input,
      message: "No playable video/srt session found"
    });
  }

  for (const pair of discovery.sessions) {
    try {
      const srtContent = filePort.readText(pair.srtPath);
      const cues = parseSrt(srtContent);
      const cueDigest = sha256Hex(JSON.stringify(cues));
      const durationSeconds = cues.length > 0 ? cues[cues.length - 1].end : 0;

      const probeTimes = buildProbeTimes(cues, options.atSeconds);
      const probeController = createSubtitleSyncController(cues, {
        offsetMs: options.offsetMs
      });

      const timelineFrames = probeTimes.map((timeSeconds) => {
        const decision = probeController.onTick({
          state: "active",
          currentTime: timeSeconds,
          playing: true
        });
        return {
          timeSeconds,
          text: decision.text,
          visible: decision.visible
        };
      });

      const timelineDigest = sha256Hex(JSON.stringify(timelineFrames));
      const sampleFrames = timelineFrames.slice(0, 25);

      let queriedText: string | undefined;
      if (options.atSeconds !== undefined) {
        const queryIndex = createSubtitleIndex(cues);
        const queryTime = Math.max(0, options.atSeconds + options.offsetMs / 1000);
        queriedText = findSubtitleTextFromIndex(queryIndex, queryTime);
      }

      let mediaInfo: MediaMetadata | undefined;
      if (options.includeMediaInfo && pair.videoPath && playerPort.inspectMedia) {
        const inspected = playerPort.inspectMedia(pair.videoPath);
        if (inspected) {
          mediaInfo = inspected;
        }
      }

      let liveSummary: LiveSessionSummary | undefined;
      if (!options.dryRun) {
        const liveController = createSubtitleSyncController(cues, {
          offsetMs: options.offsetMs,
          maxTicks: options.maxTicks
        });
        liveSummary = playerPort.runLiveSession({
          videoPath: pair.videoPath,
          srtPath: pair.srtPath,
          pollIntervalMs: options.pollIntervalMs,
          ...(options.maxTicks !== undefined ? { maxTicks: options.maxTicks } : {}),
          overlay: options.overlay,
          onTick: (snapshot) => liveController.onTick(snapshot)
        });
      }

      sessions.push({
        videoPath: pair.videoPath,
        srtPath: pair.srtPath,
        cueCount: cues.length,
        durationSeconds,
        cueDigest,
        timelineDigest,
        ...(options.atSeconds !== undefined
          ? { queriedAtSeconds: options.atSeconds, queriedText: queriedText ?? "" }
          : {}),
        ...(options.dryRun ? { sampleFrames } : {}),
        ...(mediaInfo ? { mediaInfo } : {}),
        ...(liveSummary ? { liveSummary } : {})
      });
    } catch (error) {
      failures.push({
        input: pair.videoPath ?? pair.srtPath,
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }

  return {
    schema: 1,
    runtime,
    mode: options.dryRun ? "dry-run" : "live",
    pollIntervalMs: options.pollIntervalMs,
    discoveredCount: discovery.sessions.length + discovery.skipped.length,
    sessionCount: sessions.length,
    sessions,
    skippedCount: discovery.skipped.length,
    skipped: discovery.skipped,
    failureCount: failures.length,
    failures
  };
}
