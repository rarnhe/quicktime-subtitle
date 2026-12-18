import { createActiveXFilePort } from "../adapters/activex-fs";
import { createActiveXPlayerPort } from "../adapters/activex-player";
import { runPlayCli } from "../core/play";

declare const WScript: any;

function escapeAscii(text: string): string {
  return String(text).replace(/[^\x00-\x7f]/g, (c) => {
    return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4);
  });
}

function isConsoleHost(): boolean {
  return /cscript\.exe$/i.test(String(WScript.FullName || ""));
}

try {
  const args: string[] = [];
  for (let i = 0; i < WScript.Arguments.length; i++) {
    args.push(String(WScript.Arguments.Item(i)));
  }

  const result = runPlayCli(
    args,
    createActiveXFilePort(),
    createActiveXPlayerPort(),
    "WSH"
  );

  // Escape non-ASCII characters inside JSON strings so WScript.StdOut works
  // reliably regardless of Windows OEM/ANSI console codepage.
  const serialized = escapeAscii(JSON.stringify(result, null, 2));
  if (isConsoleHost()) {
    WScript.StdOut.WriteLine(serialized);
  } else {
    WScript.Echo(serialized);
  }

  if (result.failureCount) {
    WScript.Quit(1);
  }
} catch (error) {
  const errObj = error as { message?: string; description?: string } | null;
  const message =
    "WSH QuickTime Subtitle failed: " +
    String((errObj && (errObj.message || errObj.description)) || error);
  const asciiMessage = escapeAscii(message);
  try {
    if (isConsoleHost()) {
      WScript.StdErr.WriteLine(asciiMessage);
    } else {
      WScript.Echo(asciiMessage);
    }
  } catch {
    WScript.Echo(asciiMessage);
  }
  WScript.Quit(1);
}
