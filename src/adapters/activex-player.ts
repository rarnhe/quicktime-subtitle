import type {
  LiveSessionRequest,
  LiveSessionSummary,
  MediaMetadata,
  PlayerPort,
  PlayerSnapshot
} from "../ports/player-port";
import { toWindowsPath } from "../shared/path-utils";

declare const ActiveXObject: any;
declare const WScript: any;

function escapeAscii(text: string): string {
  return String(text).replace(/[^\x00-\x7f]/g, (c) => {
    return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4);
  });
}

function writeDiagnosticLine(line: string): void {
  if (typeof WScript === "undefined") return;
  const fullName = String(WScript.FullName || "");
  if (!/cscript\.exe$/i.test(fullName)) return;
  try {
    WScript.StdErr.WriteLine(line);
  } catch {
    try {
      WScript.StdErr.WriteLine(escapeAscii(line));
    } catch {
      // Ignore console encoding failures.
    }
  }
}

function formatClock(seconds: number): string {
  const safeSeconds = Math.max(0, Number(seconds) || 0);
  const totalMs = Math.round(safeSeconds * 1000);
  const mins = Math.floor(totalMs / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return (
    ("00" + mins).slice(-2) +
    ":" +
    ("00" + secs).slice(-2) +
    "." +
    ("000" + ms).slice(-3)
  );
}

function createWmpComObject(): any {
  if (typeof ActiveXObject === "undefined") {
    throw new Error("Windows ActiveXObject host unavailable");
  }
  try {
    return new ActiveXObject("WMPlayer.OCX");
  } catch (error) {
    let arch = "unknown";
    try {
      const shell = new ActiveXObject("WScript.Shell");
      arch = String(shell.Environment("PROCESS").Item("PROCESSOR_ARCHITECTURE") || "unknown");
    } catch {
      // Ignore environment lookup error.
    }
    const detail =
      error && typeof error === "object" && "message" in error
        ? String((error as { message?: unknown }).message)
        : String(error);
    throw new Error(
      "Unable to create ActiveX COM object WMPlayer.OCX (arch=" +
        arch +
        "): " +
        detail +
        ". Try 32-bit C:\\Windows\\SysWOW64\\cscript.exe or verify Windows Media Player Legacy is enabled."
    );
  }
}

function safeItemInfo(media: any, key: string): string {
  try {
    const val = media.getItemInfo(key);
    return val === undefined || val === null ? "" : String(val);
  } catch {
    return "";
  }
}

/**
 * Windows WSH PlayerPort using WMPlayer.OCX COM object.
 * Note: CreateObject("WMPlayer.OCX") creates an independent background COM
 * instance and cannot attach to an already-open desktop wmplayer.exe window
 * because WMP does not register in the Windows Running Object Table.
 */
export function createActiveXPlayerPort(): PlayerPort {
  return {
    inspectMedia(videoPath: string): MediaMetadata | null {
      const wmp = createWmpComObject();
      try {
        const winPath = toWindowsPath(videoPath);
        const media = wmp.newMedia(winPath);
        const duration = Number(media.duration);
        return {
          engine: "WMPlayer.OCX",
          playerVersion: String(wmp.versionInfo || ""),
          title: safeItemInfo(media, "Title"),
          author: safeItemInfo(media, "Author"),
          album: safeItemInfo(media, "Album"),
          durationSeconds: Number.isFinite(duration) ? duration : 0,
          durationString: String(media.durationString || ""),
          bitrate: safeItemInfo(media, "Bitrate")
        };
      } finally {
        try {
          wmp.close();
        } catch {
          // Ignore COM close error.
        }
      }
    },

    runLiveSession(request: LiveSessionRequest): LiveSessionSummary {
      if (!request.videoPath) {
        throw new Error(
          "Windows WMPlayer.OCX creates an isolated background COM instance and requires a video file path (.mp4/.mov/.m4v); it cannot attach to an existing desktop wmplayer.exe window."
        );
      }

      const wmp = createWmpComObject();
      const winPath = toWindowsPath(request.videoPath);
      let ticks = 0;
      let renders = 0;
      let lastTimeSeconds = 0;
      let stopReason = "stopped";
      let hasStarted = false;
      let playRetried = false;

      try {
        wmp.settings.autoStart = true;
        wmp.URL = winPath;
        try {
          wmp.controls.play();
        } catch {
          // Player may still be transitioning to Ready.
        }

        while (true) {
          const playState = Number(wmp.playState) || 0;
          let snapshot: PlayerSnapshot;

          if (playState === 3 || playState === 2 || playState === 4 || playState === 5) {
            hasStarted = true;
            const currentTime = Number(wmp.controls.currentPosition) || 0;
            lastTimeSeconds = currentTime;
            snapshot = {
              state: "active",
              currentTime,
              playing: playState === 3,
              documentName: winPath
            };
          } else if (playState === 8 || (hasStarted && playState === 1)) {
            snapshot = {
              state: "closed",
              currentTime: lastTimeSeconds,
              playing: false,
              documentName: winPath
            };
          } else {
            if (playState === 10 && !playRetried) {
              playRetried = true;
              try {
                wmp.controls.play();
              } catch {
                // Ignore retry errors.
              }
            }
            snapshot = {
              state: "idle",
              currentTime: 0,
              playing: false,
              documentName: winPath
            };
          }

          ticks++;
          const decision = request.onTick(snapshot);

          if (decision.action === "render") {
            renders++;
            if (decision.visible && decision.text) {
              writeDiagnosticLine(
                "[" + formatClock(snapshot.currentTime) + "] " + decision.text.replace(/\r?\n/g, " | ")
              );
            } else {
              writeDiagnosticLine("[" + formatClock(snapshot.currentTime) + "] <clear>");
            }
          } else if (decision.action === "stop") {
            if (decision.visible && decision.text) {
              renders++;
              writeDiagnosticLine(
                "[" + formatClock(snapshot.currentTime) + "] " + decision.text.replace(/\r?\n/g, " | ")
              );
            }
            stopReason = decision.reason || "stopped";
            break;
          }

          WScript.Sleep(request.pollIntervalMs);
        }
      } finally {
        try {
          wmp.controls.stop();
        } catch {
          // Ignore stop errors during cleanup.
        }
        try {
          wmp.close();
        } catch {
          // Ignore close errors during cleanup.
        }
      }

      return {
        ticks,
        renders,
        lastTimeSeconds,
        stopReason
      };
    }
  };
}
