import type {
  LiveSessionRequest,
  LiveSessionSummary,
  MediaMetadata,
  PlayerPort
} from "../ports/player-port";
import { toWindowsPath } from "../shared/path-utils";
import { encodeBase64Utf8, sha256Hex } from "../shared/sha256";
import { buildWinUiCscArgs, WINUI_CSHARP_SOURCE } from "./activex-winui-source";

declare const ActiveXObject: any;
declare const WScript: any;

interface DotNetToolchain {
  arch: "x64" | "x86";
  cscPath: string;
  wpfDir: string;
}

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

function quoteWinArg(value: string): string {
  const str = String(value);
  if (!/[ \t"]/g.test(str) && str.length > 0) {
    return str;
  }
  return '"' + str.replace(/"/g, '\\"') + '"';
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

function findDotNetToolchains(fso: any, shell: any): DotNetToolchain[] {
  const env = shell.Environment("PROCESS");
  const winDir = String(env.Item("WINDIR") || env.Item("SystemRoot") || "C:\\Windows");
  const procArch = String(env.Item("PROCESSOR_ARCHITECTURE") || "").toLowerCase();

  const candidates: Array<{ arch: "x64" | "x86"; rel: string }> =
    procArch === "x86"
      ? [
          { arch: "x86", rel: "Microsoft.NET\\Framework\\v4.0.30319" },
          { arch: "x64", rel: "Microsoft.NET\\Framework64\\v4.0.30319" }
        ]
      : [
          { arch: "x64", rel: "Microsoft.NET\\Framework64\\v4.0.30319" },
          { arch: "x86", rel: "Microsoft.NET\\Framework\\v4.0.30319" }
        ];

  const found: DotNetToolchain[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const fwDir = String(fso.BuildPath(winDir, candidates[i].rel));
    const cscPath = String(fso.BuildPath(fwDir, "csc.exe"));
    const wpfDir = String(fso.BuildPath(fwDir, "WPF"));
    if (
      fso.FileExists(cscPath) &&
      fso.FileExists(String(fso.BuildPath(wpfDir, "PresentationFramework.dll")))
    ) {
      found.push({ arch: candidates[i].arch, cscPath, wpfDir });
    }
  }
  return found;
}

function ensureFolder(fso: any, folderPath: string): void {
  if (fso.FolderExists(folderPath)) return;
  const parent = String(fso.GetParentFolderName(folderPath));
  if (parent && !fso.FolderExists(parent)) {
    ensureFolder(fso, parent);
  }
  if (!fso.FolderExists(folderPath)) {
    fso.CreateFolder(folderPath);
  }
}

function ensureWinUiExe(
  fso: any,
  shell: any,
  toolchain: DotNetToolchain
): string {
  const env = shell.Environment("PROCESS");
  const localAppData = String(env.Item("LOCALAPPDATA") || "");
  const tempDir = String(env.Item("TEMP") || fso.GetSpecialFolder(2));
  const baseDir = localAppData || tempDir;
  const cacheDir = String(fso.BuildPath(baseDir, "quicktime-subtitle"));
  ensureFolder(fso, cacheDir);

  const hash = sha256Hex(WINUI_CSHARP_SOURCE).slice(0, 16);
  const exePath = String(
    fso.BuildPath(cacheDir, "qtsub-winui-" + toolchain.arch + "-" + hash + ".exe")
  );
  if (fso.FileExists(exePath)) {
    return exePath;
  }

  const stamp = String(new Date().getTime());
  const csPath = String(fso.BuildPath(cacheDir, "qtsub-winui-" + stamp + ".cs"));
  const rspPath = String(fso.BuildPath(cacheDir, "qtsub-winui-" + stamp + ".rsp"));

  try {
    const csFile = fso.CreateTextFile(csPath, true, false);
    try {
      csFile.Write(WINUI_CSHARP_SOURCE);
    } finally {
      csFile.Close();
    }

    const args = buildWinUiCscArgs(toolchain.wpfDir, toolchain.arch, exePath, csPath);
    const rspFile = fso.CreateTextFile(rspPath, true, false);
    try {
      rspFile.Write(args.map(quoteWinArg).join("\r\n"));
    } finally {
      rspFile.Close();
    }

    const compileCmd = quoteWinArg(toolchain.cscPath) + " " + quoteWinArg("@" + rspPath);
    const status = Number(shell.Run(compileCmd, 0, true));
    if (status !== 0 || !fso.FileExists(exePath)) {
      let detail = "";
      try {
        const diagProc = shell.Exec(compileCmd);
        detail = String(diagProc.StdOut.ReadAll() || "") + "\n" + String(diagProc.StdErr.ReadAll() || "");
      } catch {
        // Ignore diagnostic re-run failure.
      }
      throw new Error(
        "Failed to compile Windows .NET 4.x subtitle UI helper (exit=" +
          status +
          "): " +
          detail.slice(-1500)
      );
    }
  } finally {
    try {
      if (fso.FileExists(csPath)) fso.DeleteFile(csPath, true);
    } catch {}
    try {
      if (fso.FileExists(rspPath)) fso.DeleteFile(rspPath, true);
    } catch {}
  }

  return exePath;
}

function makeComNotRegisteredError(message: string): Error {
  const error = new Error(message) as Error & { code?: string };
  error.code = "COM_CLASS_NOT_REGISTERED";
  return error;
}

function runWinUiSessionWithToolchain(
  fso: any,
  shell: any,
  toolchain: DotNetToolchain,
  request: LiveSessionRequest
): LiveSessionSummary {
  const exePath = ensureWinUiExe(fso, shell, toolchain);
  const winPath = toWindowsPath(request.videoPath!);
  const cmd = [
    quoteWinArg(exePath),
    quoteWinArg(winPath),
    String(request.pollIntervalMs),
    String(request.overlay.fontSize),
    String(request.overlay.backgroundOpacity),
    request.overlay.clickThrough ? "1" : "0",
    request.overlay.windowLevel
  ].join(" ");

  const proc = shell.Exec(cmd);
  let ticks = 0;
  let renders = 0;
  let lastTimeSeconds = 0;
  let stopReason = "stopped";

  try {
    while (!proc.StdOut.AtEndOfStream) {
      const rawLine = String(proc.StdOut.ReadLine() || "");
      const line = rawLine.replace(/^[^\x20-\x7e]+/, "").replace(/\r+$/, "");
      if (!line) continue;

      const parts = line.split("\t");
      const kind = parts[0];

      if (kind === "TICK") {
        const state = parts[1] === "active" ? "active" : "idle";
        const currentTime = Number(parts[2]) || 0;
        const playing = parts[3] === "1";
        if (state === "active") {
          lastTimeSeconds = currentTime;
        }
        ticks++;

        const decision = request.onTick({
          state,
          currentTime,
          playing,
          documentName: winPath
        });

        if (decision.action === "render") {
          renders++;
          const b64 =
            decision.visible && decision.text ? encodeBase64Utf8(decision.text) : "";
          proc.StdIn.WriteLine("RENDER\t" + (decision.visible ? "1" : "0") + "\t" + b64);
          if (decision.visible && decision.text) {
            writeDiagnosticLine(
              "[" + formatClock(currentTime) + "] " + decision.text.replace(/\r?\n/g, " | ")
            );
          } else {
            writeDiagnosticLine("[" + formatClock(currentTime) + "] <clear>");
          }
        } else if (decision.action === "stop") {
          if (decision.visible && decision.text) {
            renders++;
            try {
              proc.StdIn.WriteLine("RENDER\t1\t" + encodeBase64Utf8(decision.text));
            } catch {}
            writeDiagnosticLine(
              "[" + formatClock(currentTime) + "] " + decision.text.replace(/\r?\n/g, " | ")
            );
          }
          stopReason = decision.reason || "stopped";
          try {
            proc.StdIn.WriteLine("STOP\t" + stopReason);
          } catch {}
        } else {
          proc.StdIn.WriteLine("NOOP");
        }
      } else if (kind === "CLOSED") {
        stopReason = parts[1] || stopReason || "closed";
        const finalPos = Number(parts[2]);
        if (Number.isFinite(finalPos) && finalPos > 0) {
          lastTimeSeconds = finalPos;
        }
        break;
      } else if (kind === "ERROR") {
        const errCode = parts[1] || "UNKNOWN";
        const errDetail = parts.slice(2).join("\t") || errCode;
        if (errCode === "COM_CLASS_NOT_REGISTERED") {
          throw makeComNotRegisteredError(errDetail);
        }
        throw new Error("Windows UI host error: " + errDetail);
      }
    }

    for (let w = 0; w < 10 && Number(proc.Status) === 0; w++) {
      WScript.Sleep(20);
    }
    if (Number(proc.Status) !== 0 && Number(proc.ExitCode) === 2) {
      throw makeComNotRegisteredError(
        "WMPlayer.OCX COM class not registered for " + toolchain.arch
      );
    }
  } finally {
    try {
      proc.StdIn.Close();
    } catch {}
    for (let wait = 0; wait < 25 && Number(proc.Status) === 0; wait++) {
      WScript.Sleep(40);
    }
    try {
      if (Number(proc.Status) === 0) {
        proc.Terminate();
      }
    } catch {}
  }

  return {
    ticks,
    renders,
    lastTimeSeconds,
    stopReason
  };
}

/**
 * Windows WSH PlayerPort:
 * - inspectMedia: direct WMPlayer.OCX metadata extraction (--media-info)
 * - runLiveSession: foreground WinForms AxHost (WMPlayer.OCX) video window +
 *   WPF AllowsTransparency Topmost floating subtitle window with coupled lifecycle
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
          "Windows WMPlayer.OCX creates an isolated COM instance and requires a video file path (.mp4/.mov/.m4v); it cannot attach to an existing desktop wmplayer.exe window."
        );
      }
      if (typeof ActiveXObject === "undefined") {
        throw new Error("Windows ActiveXObject host unavailable");
      }

      const fso = new ActiveXObject("Scripting.FileSystemObject");
      const shell = new ActiveXObject("WScript.Shell");
      const toolchains = findDotNetToolchains(fso, shell);
      if (toolchains.length === 0) {
        throw new Error(
          ".NET Framework 4.x (csc.exe + WPF PresentationFramework.dll) is required for foreground Windows playback"
        );
      }

      let lastError: unknown;
      for (let i = 0; i < toolchains.length; i++) {
        try {
          return runWinUiSessionWithToolchain(fso, shell, toolchains[i], request);
        } catch (error) {
          lastError = error;
          const errCode =
            error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
          if (errCode === "COM_CLASS_NOT_REGISTERED" && i + 1 < toolchains.length) {
            continue;
          }
          throw error;
        }
      }
      throw lastError;
    }
  };
}
