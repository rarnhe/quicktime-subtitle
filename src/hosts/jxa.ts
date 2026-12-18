import { createCocoaFilePort } from "../adapters/cocoa-fs";
import { createCocoaPlayerPort } from "../adapters/cocoa-player";
import { runPlayCli } from "../core/play";

export function run(argv: string[] = []): string {
  const result = runPlayCli(
    Array.from(argv),
    createCocoaFilePort(),
    createCocoaPlayerPort(),
    "JXA"
  );
  return JSON.stringify(result, null, 2);
}
