/** Host-neutral filesystem contract; no Node or Objective-C dependencies. */
export type EntryKind = "file" | "directory" | "symlink" | "other";

export interface FileEntry {
  name: string;
  kind: EntryKind;
}

export interface FilePort {
  stat(path: string): EntryKind | "missing";
  listEntries(path: string): FileEntry[];
  readText(path: string): string;
  cwd(): string;
  getEnv(name: string): string | undefined;
}
