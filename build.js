#!/usr/bin/env node
"use strict";
/*
 * Two standalone macOS JXA deliverables, sharing one TypeScript core:
 * - osascript: CLI run(argv), executable shebang
 * - Automator: top-level JXA bundle followed by run(input, parameters)
 * Build-time Node/esbuild only; no runtime Node, JSC or subprocess.
 */
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");

const root = __dirname;
const outDir = path.join(root, "dist");
fs.mkdirSync(outDir, { recursive: true });

const common = {
  entryPoints: [path.join(root, "src", "hosts", "jxa.ts")],
  bundle: true,
  platform: "neutral",
  format: "iife",
  globalName: "JxaQuickTimeSubtitle",
  target: "es2020",
  logLevel: "info"
};

const cli = path.join(outDir, "quicktime-subtitle.osascript.js");
const automator = path.join(outDir, "quicktime-subtitle.automator.js");

esbuild.buildSync({
  ...common,
  outfile: cli,
  banner: { js: "#!/usr/bin/osascript -l JavaScript" },
  footer: { js: "\nfunction run(argv) { return JxaQuickTimeSubtitle.run(argv); }\n" }
});
fs.chmodSync(cli, 0o755);

// The self-contained engine is defined at top level, outside Automator's
// entrypoint. Automator's run() is a thin adapter for a single Finder selection.
esbuild.buildSync({
  ...common,
  outfile: automator,
  footer: {
    js: `
function run(input, parameters) {
  ObjC.import("Foundation");
  if (!input || input.length !== 1) {
    throw new Error("Select exactly one video (.mp4/.mov/.m4v), one .srt file, or one folder in Finder.");
  }
  var item = input[0];
  var posixPath;
  if (typeof item === "string") {
    posixPath = item;
  } else {
    var raw = item.toString();
    posixPath = ObjC.unwrap($.NSURL.fileURLWithPath(raw).path);
  }
  if (typeof posixPath !== "string" || !posixPath) {
    throw new Error("Automator did not supply a valid POSIX path.");
  }
  var response = JxaQuickTimeSubtitle.run([posixPath]);
  var result = JSON.parse(response);
  if (result.failureCount) {
    throw new Error("QuickTime Subtitle failed (" + result.failureCount + "): " +
      JSON.stringify(result.failures));
  }
  return input;
}
`
  }
});

console.log(JSON.stringify({
  artifacts: [
    "dist/quicktime-subtitle.osascript.js",
    "dist/quicktime-subtitle.automator.js"
  ],
  bundleBytes: {
    osascript: fs.statSync(cli).size,
    automator: fs.statSync(automator).size
  },
  jsc: false,
  runtimeDependencies: []
}));
