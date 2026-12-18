import { createNodeFilePort } from "../adapters/node-fs";
import { createNodePlayerPort } from "../adapters/node-player";
import { runPlayCli } from "../core/play";

try {
  const args = process.argv.slice(2);
  const result = runPlayCli(
    args,
    createNodeFilePort(),
    createNodePlayerPort(args),
    "Node"
  );
  console.log(JSON.stringify(result, null, 2));
  if (result.failureCount) {
    process.exitCode = 1;
  }
} catch (error) {
  console.error("Node QuickTime Subtitle failed:", error);
  process.exitCode = 1;
}
