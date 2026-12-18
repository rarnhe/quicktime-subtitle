import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import type {
  LiveSessionRequest,
  LiveSessionSummary,
  MediaMetadata,
  PlayerPort
} from "../ports/player-port";

function parseJsonObject(output: string): Record<string, unknown> | null {
  const firstBrace = output.indexOf("{");
  if (firstBrace < 0) return null;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  let jsonEnd = -1;
  for (let i = firstBrace; i < output.length; i++) {
    const c = output[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') {
      quoted = true;
    } else if (c === "{") {
      depth++;
    } else if (c === "}" && --depth === 0) {
      jsonEnd = i + 1;
      break;
    }
  }
  if (jsonEnd < 0) return null;
  return JSON.parse(output.slice(firstBrace, jsonEnd)) as Record<string, unknown>;
}

function runWindowsCscript(bundle: string, args: readonly string[]): Record<string, unknown> {
  const sysRoot = process.env.SystemRoot || "C:\\Windows";
  const cscript64 = path.join(sysRoot, "System32", "cscript.exe");
  const cscript32 = path.join(sysRoot, "SysWOW64", "cscript.exe");

  const execCscript = (exe: string) =>
    spawnSync(exe, ["//nologo", "//E:JScript", bundle, ...args], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true
    });

  let run = execCscript(cscript64);
  if (run.error) throw run.error;
  let output = String(run.stdout || "") + "\n" + String(run.stderr || "");
  if (
    run.status !== 0 &&
    /WMPlayer\.OCX|ActiveX/i.test(output) &&
    existsSync(cscript32)
  ) {
    run = execCscript(cscript32);
    if (run.error) throw run.error;
    output = String(run.stdout || "") + "\n" + String(run.stderr || "");
  }

  if (run.status !== 0) {
    throw new Error("WSH cscript failed: " + output.slice(-4000));
  }
  const parsed = parseJsonObject(output);
  if (!parsed) {
    throw new Error("WSH cscript returned no JSON output");
  }
  return parsed;
}

/**
 * Node host bridges native playback and metadata inspection to the built
 * platform script:
 * - macOS: dist/quicktime-subtitle.osascript.js
 * - Windows: dist/quicktime-subtitle.cscript.js (System32 with SysWOW64 fallback)
 * - Linux/other: throws guidance to use --dry-run
 */
export function createNodePlayerPort(rawArgv: readonly string[]): PlayerPort {
  return {
    inspectMedia(videoPath: string): MediaMetadata | null {
      if (process.platform !== "win32") {
        return null;
      }
      const bundle = path.resolve(process.cwd(), "dist/quicktime-subtitle.cscript.js");
      if (!existsSync(bundle)) {
        throw new Error(
          "Windows WMPlayer.OCX inspection from Node requires the WSH bundle; run npm run build first"
        );
      }
      const forwardArgs = rawArgv.filter((arg) => arg !== "--dry-run" && arg !== "--media-info");
      const targetArgs =
        forwardArgs.length > 0 ? [...forwardArgs, "--media-info"] : [videoPath, "--media-info"];
      const parsed = runWindowsCscript(bundle, targetArgs) as {
        sessions?: Array<{ mediaInfo?: MediaMetadata }>;
      };
      return parsed.sessions?.[0]?.mediaInfo ?? null;
    },

    runLiveSession(request: LiveSessionRequest): LiveSessionSummary {
      if (process.platform === "win32") {
        const bundle = path.resolve(process.cwd(), "dist/quicktime-subtitle.cscript.js");
        if (!existsSync(bundle)) {
          throw new Error(
            "Live playback from Node on Windows requires the WSH bundle; run npm run build first"
          );
        }
        const forwardArgs = rawArgv.filter((arg) => arg !== "--dry-run");
        const targetArgs =
          forwardArgs.length > 0 ? forwardArgs : [request.videoPath ?? request.srtPath];
        const parsed = runWindowsCscript(bundle, targetArgs) as {
          failureCount?: number;
          sessions?: Array<{ liveSummary?: LiveSessionSummary }>;
        };
        if (parsed.failureCount) {
          throw new Error("WSH live playback reported failures: " + JSON.stringify(parsed));
        }
        return (
          parsed.sessions?.[0]?.liveSummary ?? {
            ticks: 0,
            renders: 0,
            lastTimeSeconds: 0,
            stopReason: "wsh_delegated"
          }
        );
      }

      if (process.platform !== "darwin") {
        throw new Error(
          "Live player subtitle overlay requires macOS or Windows (use --dry-run to inspect and validate subtitles on this OS)."
        );
      }

      const bundle = path.resolve(process.cwd(), "dist/quicktime-subtitle.osascript.js");
      if (!existsSync(bundle)) {
        throw new Error(
          "Live playback from Node on macOS requires the JXA bundle; run npm run build first"
        );
      }

      const forwardArgs = rawArgv.filter((arg) => arg !== "--dry-run");
      const targetArgs =
        forwardArgs.length > 0 ? forwardArgs : [request.videoPath ?? request.srtPath];

      const run = spawnSync("osascript", ["-l", "JavaScript", bundle, ...targetArgs], {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024
      });
      if (run.error) throw run.error;
      const output = String(run.stdout || "") + "\n" + String(run.stderr || "");
      if (run.status !== 0) {
        throw new Error("JXA live playback failed: " + output.slice(-4000));
      }

      const parsed = parseJsonObject(output) as {
        failureCount?: number;
        sessions?: Array<{ liveSummary?: LiveSessionSummary }>;
      } | null;
      if (!parsed) {
        return {
          ticks: 0,
          renders: 0,
          lastTimeSeconds: 0,
          stopReason: "jxa_delegated"
        };
      }
      if (parsed.failureCount) {
        throw new Error("JXA live playback reported failures: " + output.slice(-2000));
      }
      return (
        parsed.sessions?.[0]?.liveSummary ?? {
          ticks: 0,
          renders: 0,
          lastTimeSeconds: 0,
          stopReason: "jxa_delegated"
        }
      );
    }
  };
}
