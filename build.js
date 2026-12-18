#!/usr/bin/env node
"use strict";
/*
 * Three standalone native deliverables, sharing one TypeScript core:
 * - macOS osascript: CLI run(argv), executable shebang
 * - macOS Automator: top-level JXA bundle followed by run(input, parameters)
 * - Windows cscript: Classic JScript / ASCII, ES3 validated for WSH
 * Build-time Node/esbuild/TypeScript/Babel/Acorn only; zero runtime Node deps.
 */
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");
const ts = require("typescript");
const babel = require("@babel/core");
const { parse } = require("acorn");

const root = __dirname;

/**
 * Modeled on rarnhe/faci-not-fancy:
 * esbuild links modules; Babel transforms the entire WSH bundle (including
 * generated helpers and wsh-legacy.js) into Classic JScript 5.8 ASCII.
 */
function lowerClassicJScript(source) {
  const regexes = [];
  const legacyRegex = () => ({
    visitor: {
      RegExpLiteral: {
        exit(babelPath) {
          const { pattern, flags } = babelPath.node;
          if (/[^gim]/.test(flags) || /\(\?<|\\[pP]\{/.test(pattern)) {
            throw new Error("Unsupported classic JScript regular expression: " + pattern);
          }
          regexes.push([pattern, flags]);
          // Do not leave regex literals for the legacy lexer; construct RegExp dynamically.
          babelPath.replaceWith(
            babel.types.newExpression(babel.types.identifier("RegExp"), [
              babel.types.stringLiteral(pattern),
              babel.types.stringLiteral(flags)
            ])
          );
        }
      }
    }
  });

  const result = babel.transformSync(source, {
    babelrc: false,
    configFile: false,
    sourceType: "script",
    comments: false,
    compact: false,
    presets: [
      [
        "@babel/preset-env",
        {
          targets: { ie: "6" },
          modules: false,
          loose: true,
          useBuiltIns: false
        }
      ]
    ],
    plugins: [
      legacyRegex,
      "@babel/plugin-transform-property-literals",
      "@babel/plugin-transform-member-expression-literals",
      "@babel/plugin-transform-reserved-words"
    ],
    generatorOpts: {
      jsescOption: { minimal: false }
    }
  });

  if (!result || !result.code) {
    throw new Error("Babel classic JScript output missing");
  }

  // Convert any remaining non-ASCII characters so script works regardless of Windows ANSI CP.
  const code = result.code.replace(
    /[^\x00-\x7f]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")
  );
  return { code, regexes };
}

function validateClassicJScript(code) {
  if (/[^\x00-\x7f]/.test(code)) {
    throw new Error("Classic JScript must be ASCII");
  }
  const ast = parse(code, {
    ecmaVersion: 3,
    sourceType: "script",
    allowReserved: false
  });
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) visit(value[i]);
      return;
    }
    if (value.type === "Literal" && value.regex) {
      throw new Error("Unconverted JScript regex literal");
    }
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i++) {
      visit(value[keys[i]]);
    }
  };
  visit(ast);
}

async function buildAll(options = {}) {
  const outDir = options.outputDir || path.join(root, "dist");
  fs.mkdirSync(outDir, { recursive: true });

  const jxaCommon = {
    absWorkingDir: root,
    entryPoints: [path.join(root, "src", "hosts", "jxa.ts")],
    bundle: true,
    platform: "neutral",
    format: "iife",
    globalName: "JxaQuickTimeSubtitle",
    target: "es2020",
    logLevel: options.logLevel || "info"
  };

  const cli = path.join(outDir, "quicktime-subtitle.osascript.js");
  const automator = path.join(outDir, "quicktime-subtitle.automator.js");
  const cscript = path.join(outDir, "quicktime-subtitle.cscript.js");

  await esbuild.build({
    ...jxaCommon,
    outfile: cli,
    banner: { js: "#!/usr/bin/osascript -l JavaScript" },
    footer: { js: "\nfunction run(argv) { return JxaQuickTimeSubtitle.run(argv); }\n" }
  });
  if (process.platform !== "win32") {
    fs.chmodSync(cli, 0o755);
  }

  await esbuild.build({
    ...jxaCommon,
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

  const legacy = fs.readFileSync(path.join(root, "src", "hosts", "wsh-legacy.js"), "utf8");
  const linked = await esbuild.build({
    absWorkingDir: root,
    entryPoints: [path.join(root, "src", "hosts", "wsh.ts")],
    bundle: true,
    platform: "neutral",
    format: "iife",
    target: "es5",
    charset: "ascii",
    write: false,
    logLevel: options.logLevel || "info",
    plugins: [
      {
        name: "legacy-jscript",
        setup(api) {
          api.onLoad({ filter: /\.ts$/ }, (args) => {
            const source = fs.readFileSync(args.path, "utf8");
            const transpiled = ts.transpileModule(source, {
              compilerOptions: {
                target: ts.ScriptTarget.ES5,
                module: ts.ModuleKind.ESNext
              }
            });
            return { contents: transpiled.outputText, loader: "js" };
          });
        }
      }
    ]
  });

  const lowered = lowerClassicJScript(legacy + "\n" + linked.outputFiles[0].text);
  const patterns = JSON.stringify(lowered.regexes).replace(
    /[^\x00-\x7f]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")
  );
  const probe =
    "(function(){var p=" +
    patterns +
    ";for(var i=0;i<p.length;i++)new RegExp(p[i][0],p[i][1]);})();\n";
  const cscriptCode =
    "/* Classic JScript / ASCII, ES3 checked */\n" +
    probe +
    lowered.code +
    "\n";

  validateClassicJScript(cscriptCode);
  fs.writeFileSync(cscript, cscriptCode.replace(/\r?\n/g, "\r\n"), "ascii");

  const summary = {
    artifacts: [
      "dist/quicktime-subtitle.osascript.js",
      "dist/quicktime-subtitle.automator.js",
      "dist/quicktime-subtitle.cscript.js"
    ],
    bundleBytes: {
      osascript: fs.statSync(cli).size,
      automator: fs.statSync(automator).size,
      cscript: fs.statSync(cscript).size
    },
    jsc: false,
    runtimeDependencies: []
  };
  return summary;
}

module.exports = {
  lowerClassicJScript,
  validateClassicJScript,
  buildAll
};

if (require.main === module) {
  buildAll().then(
    (summary) => console.log(JSON.stringify(summary)),
    (error) => {
      console.error(error);
      process.exitCode = 1;
    }
  );
}
