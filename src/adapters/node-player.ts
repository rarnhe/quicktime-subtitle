import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import type {
  LiveSessionRequest,
  LiveSessionSummary,
  PlayerPort
} from "../ports/player-port";

/**
 * Node host has no Cocoa/AppKit APIs. On macOS, delegate live QuickTime Player
 * playback + floating subtitle panel to the built standalone JXA bundle.
 * On non-macOS hosts, fail cleanly with guidance to pass --dry-run.
 */
export function createNodePlayerPort(rawArgv: readonly string[]): PlayerPort {
  return {
    runLiveSession(request: LiveSessionRequest): LiveSessionSummary {
      if (process.platform !== "darwin") {
        throw new Error(
          "Live QuickTime Player subtitle overlay requires macOS (use --dry-run to inspect and validate subtitles on this OS)."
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
        forwardArgs.length > 0
          ? forwardArgs
          : [request.videoPath ?? request.srtPath];

      const run = spawnSync("osascript", ["-l", "JavaScript", bundle, ...targetArgs], {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024
      });
      if (run.error) throw run.error;
      const output = String(run.stdout || "") + "\n" + String(run.stderr || "");
      if (run.status !== 0) {
        throw new Error("JXA live playback failed: " + output.slice(-4000));
      }

      const firstBrace = output.indexOf("{");
      if (firstBrace < 0) {
        return {
          ticks: 0,
          renders: 0,
          lastTimeSeconds: 0,
          stopReason: "jxa_delegated"
        };
      }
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
      if (jsonEnd < 0) {
        return {
          ticks: 0,
          renders: 0,
          lastTimeSeconds: 0,
          stopReason: "jxa_delegated"
        };
      }

      const parsed = JSON.parse(output.slice(firstBrace, jsonEnd)) as {
        failureCount?: number;
        sessions?: Array<{ liveSummary?: LiveSessionSummary }>;
      };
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
