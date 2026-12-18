import type { EntryKind, FileEntry, FilePort } from "../ports/file-port";
import { normalizePath, toWindowsPath } from "../shared/path-utils";
import { decodeTextBytes } from "../shared/sha256";

declare const ActiveXObject: any;
declare const Enumerator: any;
declare const VBArray: any;

const MAX_SRT_BYTES = 32 * 1024 * 1024;

/**
 * Windows WSH FilePort using Scripting.FileSystemObject, ADODB.Stream, and
 * WScript.Shell; core never touches ActiveX directly.
 */
export function createActiveXFilePort(): FilePort {
  if (typeof ActiveXObject === "undefined") {
    throw new Error("Windows ActiveXObject host unavailable");
  }
  const fso = new ActiveXObject("Scripting.FileSystemObject");
  const shell = new ActiveXObject("WScript.Shell");
  const env = shell.Environment("PROCESS");

  function stat(filePath: string): EntryKind | "missing" {
    const win = toWindowsPath(filePath);
    if (fso.FileExists(win)) {
      return Number(fso.GetFile(win).Attributes) & 1024 ? "symlink" : "file";
    }
    if (fso.FolderExists(win)) {
      return Number(fso.GetFolder(win).Attributes) & 1024 ? "symlink" : "directory";
    }
    return "missing";
  }

  return {
    stat,
    listEntries(dirPath: string): FileEntry[] {
      const win = toWindowsPath(dirPath);
      if (!fso.FolderExists(win)) {
        throw new Error("Cannot enumerate directory: " + dirPath);
      }
      const folder = fso.GetFolder(win);
      const found: FileEntry[] = [];
      const append = (collection: any) => {
        const iter = new Enumerator(collection);
        for (; !iter.atEnd(); iter.moveNext()) {
          const item = iter.item();
          const name = String(item.Name);
          const childWin = String(fso.BuildPath(win, name));
          const childKind = stat(childWin);
          found.push({ name, kind: childKind === "missing" ? "other" : childKind });
        }
      };
      append(folder.Files);
      append(folder.SubFolders);
      return found;
    },
    readText(filePath: string): string {
      const kind = stat(filePath);
      if (kind !== "file") {
        throw new Error("Subtitle file not found: " + filePath);
      }
      const win = toWindowsPath(filePath);
      const fileSize = Number(fso.GetFile(win).Size);
      if (fileSize > MAX_SRT_BYTES) {
        throw new Error("Subtitle file exceeds 32MB limit: " + filePath);
      }
      if (fileSize === 0) {
        return "";
      }
      const stream = new ActiveXObject("ADODB.Stream");
      stream.Type = 1;
      stream.Open();
      try {
        stream.LoadFromFile(win);
        if (Number(stream.Size) === 0) {
          return "";
        }
        const bytes = new VBArray(stream.Read(-1)).toArray() as number[];
        return decodeTextBytes(bytes);
      } finally {
        stream.Close();
      }
    },
    cwd(): string {
      return normalizePath(String(shell.CurrentDirectory));
    },
    getEnv(name: string): string | undefined {
      const value = String(env.Item(name) || "");
      return value ? value : undefined;
    }
  };
}
