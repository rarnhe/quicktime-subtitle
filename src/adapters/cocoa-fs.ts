import type { EntryKind, FilePort } from "../ports/file-port";

declare const ObjC: any;
declare const $: any;

function ns(value: string): any {
  return $.NSString.stringWithString(String(value));
}

function unwrap(value: any): string {
  return String(ObjC.unwrap(value));
}

/** JXA Foundation file-system adapter; core never accesses Objective-C directly. */
export function createCocoaFilePort(): FilePort {
  if (typeof ObjC === "undefined") {
    throw new Error("JXA Objective-C bridge unavailable");
  }
  ObjC.import("Foundation");
  const manager = $.NSFileManager.defaultManager;

  function stat(path: string): EntryKind | "missing" {
    const attrs = manager.attributesOfItemAtPathError(ns(path), null);
    if (!attrs) return "missing";
    const properties = ObjC.unwrap(attrs);
    if (properties == null) return "missing";
    const nativeType = properties.NSFileType ?? properties[unwrap($.NSFileType)];
    const type = nativeType ? unwrap(nativeType) : "";
    if (type === unwrap($.NSFileTypeDirectory)) return "directory";
    if (type === unwrap($.NSFileTypeRegular)) return "file";
    if (type === unwrap($.NSFileTypeSymbolicLink)) return "symlink";
    return "other";
  }

  return {
    stat,
    listEntries(path) {
      const entries = manager.contentsOfDirectoryAtPathError(ns(path), null);
      if (!entries) {
        throw new Error("Cannot enumerate directory: " + path);
      }
      const names: unknown = ObjC.unwrap(entries);
      if (!Array.isArray(names)) {
        throw new Error("Unexpected Foundation directory listing: " + path);
      }
      const base = path.replace(/\/+$/, "");
      return names.map((item) => {
        const name = typeof item === "string" ? item : unwrap(item);
        return {
          name,
          kind: stat(base + "/" + name) as EntryKind
        };
      });
    },
    readText(path) {
      if (stat(path) === "missing") {
        throw new Error("Subtitle file not found: " + path);
      }
      let content = $.NSString.stringWithContentsOfFileEncodingError(
        ns(path),
        $.NSUTF8StringEncoding,
        null
      );
      if (!content) {
        content = $.NSString.stringWithContentsOfFileEncodingError(
          ns(path),
          $.NSUTF16StringEncoding,
          null
        );
      }
      if (!content) {
        throw new Error("Foundation could not read text file: " + path);
      }
      const text = ObjC.unwrap(content);
      if (typeof text !== "string") {
        throw new Error("Foundation NSString unwrap returned non-string for: " + path);
      }
      return text;
    },
    cwd() {
      return unwrap(manager.currentDirectoryPath);
    },
    getEnv(name) {
      const rawEnv = ObjC.unwrap($.NSProcessInfo.processInfo.environment);
      if (!rawEnv || typeof rawEnv !== "object") {
        return undefined;
      }
      const value = rawEnv[name];
      if (value === undefined || value === null) {
        return undefined;
      }
      const text = typeof value === "string" ? value : ObjC.unwrap(value);
      return text !== undefined && text !== null ? String(text) : undefined;
    }
  };
}
