/**
 * Host-neutral path utilities supporting POSIX, Windows drive letters, and UNC
 * paths across Node, macOS JXA, and Windows WSH runtimes.
 */

export function isAbsolutePath(input: string): boolean {
  return /^(?:\/|[a-zA-Z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/.test(input);
}

export function normalizePath(input: string): string {
  const slash = String(input).replace(/\\/g, "/");
  let root = "";
  let rest = slash;

  const driveMatch = /^([a-zA-Z]:)\/(.*)$/.exec(slash);
  const uncMatch = /^(\/\/[^/]+\/[^/]+)(?:\/(.*))?$/.exec(slash);

  if (driveMatch) {
    root = driveMatch[1].toUpperCase() + "/";
    rest = driveMatch[2];
  } else if (uncMatch) {
    root = uncMatch[1] + "/";
    rest = uncMatch[2] || "";
  } else if (slash.charAt(0) === "/") {
    root = "/";
    rest = slash.slice(1);
  }

  const parts: string[] = [];
  for (const segment of rest.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (parts.length && parts[parts.length - 1] !== "..") {
        parts.pop();
      } else if (!root) {
        parts.push("..");
      }
    } else {
      parts.push(segment);
    }
  }

  if (root) {
    return root + parts.join("/");
  }
  return parts.join("/") || ".";
}

export function isFilesystemRoot(filePath: string): boolean {
  const norm = normalizePath(filePath);
  return norm === "/" || /^[A-Z]:\/$/.test(norm) || /^\/\/[^/]+\/[^/]+\/$/.test(norm);
}

export function resolveFromCwd(cwd: string, input: string): string {
  if (!input) return normalizePath(cwd || ".");
  if (isAbsolutePath(input)) return normalizePath(input);

  const driveRelative = /^([a-zA-Z]):([^\\/].*)$/.exec(input);
  if (driveRelative) {
    const drive = driveRelative[1].toUpperCase();
    const normCwd = normalizePath(cwd || ".");
    if (normCwd.slice(0, 2).toUpperCase() === drive + ":") {
      return normalizePath(
        (normCwd.slice(-1) === "/" ? normCwd : normCwd + "/") + driveRelative[2]
      );
    }
    return normalizePath(drive + ":/" + driveRelative[2]);
  }

  const base = normalizePath(cwd || ".");
  return normalizePath((base.slice(-1) === "/" ? base : base + "/") + input);
}

export function joinPath(base: string, name: string): string {
  const normBase = normalizePath(base);
  const cleanedName = String(name).replace(/\\/g, "/");
  return normalizePath((normBase.slice(-1) === "/" ? normBase : normBase + "/") + cleanedName);
}

export function dirnamePath(filePath: string): string {
  const value = normalizePath(filePath);
  if (isFilesystemRoot(value)) return value;
  const slash = value.lastIndexOf("/");
  if (slash < 0) return ".";
  if (slash === 0) return "/";
  const candidateWithSlash = value.slice(0, slash + 1);
  if (isFilesystemRoot(candidateWithSlash)) {
    return candidateWithSlash;
  }
  return value.slice(0, slash);
}

export function basenamePath(filePath: string): string {
  const value = normalizePath(filePath);
  if (isFilesystemRoot(value)) return "";
  const slash = value.lastIndexOf("/");
  return slash < 0 ? value : value.slice(slash + 1);
}

export function extnameLower(filePath: string): string {
  const base = basenamePath(filePath);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

export function stripExtension(filePath: string): string {
  const normalized = normalizePath(filePath);
  const slash = normalized.lastIndexOf("/");
  const dot = normalized.lastIndexOf(".");
  if (dot > slash + 1) return normalized.slice(0, dot);
  return normalized;
}

export function relativePath(parent: string, child: string): string {
  const normParent = normalizePath(parent);
  const normChild = normalizePath(child);
  const prefix = normParent.slice(-1) === "/" ? normParent : normParent + "/";
  if (!normChild.startsWith(prefix)) {
    throw new Error("Path is outside input tree: " + child);
  }
  return normChild.slice(prefix.length);
}

export function isTemporaryOrHiddenName(name: string): boolean {
  return name.startsWith(".") || name.startsWith("~$");
}

export function toWindowsPath(filePath: string): string {
  return normalizePath(filePath).replace(/\//g, "\\");
}
