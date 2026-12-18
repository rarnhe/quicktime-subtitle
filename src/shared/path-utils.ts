/**
 * Host-neutral POSIX path utilities shared across Node and JXA runtimes.
 */

export function normalizePath(input: string): string {
  const absolute = input.startsWith("/");
  const parts: string[] = [];
  for (const segment of input.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (parts.length && parts[parts.length - 1] !== "..") parts.pop();
      else if (!absolute) parts.push("..");
    } else {
      parts.push(segment);
    }
  }
  return (absolute ? "/" : "") + parts.join("/") || (absolute ? "/" : ".");
}

export function resolveFromCwd(cwd: string, input: string): string {
  if (!input) return normalizePath(cwd || ".");
  if (input.startsWith("/")) return normalizePath(input);
  const base = (cwd || ".").replace(/\/+$/, "");
  return normalizePath((base === "" ? "/" : base + "/") + input);
}

export function joinPath(base: string, name: string): string {
  return normalizePath(base.replace(/\/+$/, "") + "/" + name);
}

export function dirnamePath(filePath: string): string {
  const value = normalizePath(filePath);
  const slash = value.lastIndexOf("/");
  return slash < 0 ? "." : slash === 0 ? "/" : value.slice(0, slash);
}

export function basenamePath(filePath: string): string {
  const value = normalizePath(filePath);
  const slash = value.lastIndexOf("/");
  return slash < 0 ? value : value.slice(slash + 1);
}

export function extnameLower(filePath: string): string {
  const base = basenamePath(filePath);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

export function stripExtension(filePath: string): string {
  const slash = filePath.lastIndexOf("/");
  const dot = filePath.lastIndexOf(".");
  if (dot > slash + 1) return filePath.slice(0, dot);
  return filePath;
}

export function relativePath(parent: string, child: string): string {
  const normParent = normalizePath(parent);
  const normChild = normalizePath(child);
  const prefix = normParent === "/" ? "/" : normParent + "/";
  if (!normChild.startsWith(prefix)) {
    throw new Error("Path is outside input tree: " + child);
  }
  return normChild.slice(prefix.length);
}

export function isTemporaryOrHiddenName(name: string): boolean {
  return name.startsWith(".") || name.startsWith("~$");
}
