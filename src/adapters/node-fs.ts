import * as fs from "node:fs";
import type { EntryKind, FilePort } from "../ports/file-port";

function kind(stats: fs.Stats): EntryKind {
  return stats.isSymbolicLink()
    ? "symlink"
    : stats.isDirectory()
      ? "directory"
      : stats.isFile()
        ? "file"
        : "other";
}

export function createNodeFilePort(): FilePort {
  return {
    stat(path) {
      try {
        return kind(fs.lstatSync(path));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return "missing";
        }
        throw error;
      }
    },
    listEntries(path) {
      return fs.readdirSync(path, { withFileTypes: true }).map((entry) => ({
        name: entry.name,
        kind: entry.isSymbolicLink()
          ? "symlink"
          : entry.isDirectory()
            ? "directory"
            : entry.isFile()
              ? "file"
              : "other"
      }));
    },
    readText(path) {
      return fs.readFileSync(path, "utf8");
    },
    cwd() {
      return process.cwd();
    },
    getEnv(name) {
      return process.env[name];
    }
  };
}
