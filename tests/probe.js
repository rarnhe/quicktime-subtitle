/* Pure JXA native capability probe for QuickTime Subtitle (macOS). */
var PREFIX = "JXA_RESULT=";

function safeType(value) {
  try {
    return typeof value;
  } catch (e) {
    return "error:" + String(e);
  }
}

function collect() {
  var data = {
    schema: 1,
    globals: {
      ObjC: safeType(typeof ObjC !== "undefined" ? ObjC : undefined),
      $: safeType(typeof $ !== "undefined" ? $ : undefined),
      Application: safeType(typeof Application !== "undefined" ? Application : undefined),
      Path: safeType(typeof Path !== "undefined" ? Path : undefined),
      Automation: safeType(typeof Automation !== "undefined" ? Automation : undefined),
      delay: safeType(typeof delay !== "undefined" ? delay : undefined)
    },
    capabilities: {}
  };

  function check(name, pre, fn) {
    if (!pre) {
      data.capabilities[name] = { status: "unavailable", detail: "API not exposed" };
      return;
    }
    try {
      data.capabilities[name] = { status: "supported", detail: String(fn()) };
    } catch (e) {
      data.capabilities[name] = { status: "error", detail: String(e) };
    }
  }

  function presence(name, ok) {
    data.capabilities[name] = ok
      ? { status: "supported", detail: "API present; not invoked" }
      : { status: "unavailable", detail: "API not exposed" };
  }

  presence("objc.global", typeof ObjC !== "undefined");

  check(
    "objc.foundation_import",
    typeof ObjC !== "undefined" && typeof ObjC.import === "function",
    function () {
      ObjC.import("Foundation");
      if (typeof $ === "undefined" || typeof $.NSString === "undefined") {
        throw Error("NSString missing");
      }
      return "Foundation NSString available";
    }
  );

  check(
    "objc.foundation_utf8_srt_roundtrip",
    typeof ObjC !== "undefined" && typeof ObjC.import === "function",
    function () {
      ObjC.import("Foundation");
      var dir = ObjC.unwrap($.NSTemporaryDirectory()).replace(/\/$/, "");
      var path = dir + "/QuickTimeSubtitle-Probe-" + String(Date.now()) + ".srt";
      var manager = $.NSFileManager.defaultManager;
      var sample =
        "1\n00:00:00,500 --> 00:00:02,000\n你好，QuickTime 外挂字幕条！\nHello!\n";
      var nsText = $.NSString.stringWithString(sample);
      var wrote = false;
      try {
        wrote = nsText.writeToFileAtomicallyEncodingError(
          $.NSString.stringWithString(path),
          true,
          $.NSUTF8StringEncoding,
          null
        );
        if (!wrote) throw Error("NSString UTF-8 write failed");
        var read = $.NSString.stringWithContentsOfFileEncodingError(
          $.NSString.stringWithString(path),
          $.NSUTF8StringEncoding,
          null
        );
        if (ObjC.unwrap(read) !== sample) throw Error("UTF-8 SRT readback mismatch");
        return "NSString UTF-8 SRT write/read success";
      } finally {
        if (wrote) {
          manager.removeItemAtPathError($.NSString.stringWithString(path), null);
        }
      }
    }
  );

  check(
    "objc.process_env_bridge",
    typeof ObjC !== "undefined" && typeof ObjC.import === "function",
    function () {
      ObjC.import("Foundation");
      var env = ObjC.unwrap($.NSProcessInfo.processInfo.environment);
      if (!env || typeof env !== "object") {
        throw Error("NSProcessInfo environment bridge failed");
      }
      var cwd = ObjC.unwrap($.NSFileManager.defaultManager.currentDirectoryPath);
      if (typeof cwd !== "string" || !cwd) {
        throw Error("NSFileManager currentDirectoryPath missing");
      }
      return "NSProcessInfo.environment and cwd available";
    }
  );

  check(
    "objc.appkit_import",
    typeof ObjC !== "undefined" && typeof ObjC.import === "function",
    function () {
      ObjC.import("AppKit");
      var required = [
        "NSApplication",
        "NSPanel",
        "NSTextField",
        "NSBox",
        "NSColor",
        "NSFont",
        "NSAttributedString",
        "NSScreen"
      ];
      for (var i = 0; i < required.length; i++) {
        if (typeof $[required[i]] === "undefined") {
          throw Error("Missing AppKit symbol: " + required[i]);
        }
      }
      return "AppKit classes available; no GUI window opened";
    }
  );

  check(
    "objc.appkit_window_constants",
    typeof ObjC !== "undefined" && typeof ObjC.import === "function",
    function () {
      ObjC.import("AppKit");
      var requiredSelectors = [
        [$.NSApplication, "run"],
        [$.NSApplication, "stop:"],
        [$.NSPanel, "setLevel:"],
        [$.NSPanel, "setCollectionBehavior:"],
        [$.NSPanel, "setIgnoresMouseEvents:"],
        [$.NSPanel, "setMovableByWindowBackground:"],
        [$.NSPanel, "orderFrontRegardless"],
        [$.NSPanel, "close"],
        [$.NSTimer, "invalidate"]
      ];
      for (var s = 0; s < requiredSelectors.length; s++) {
        var cls = requiredSelectors[s][0];
        var sel = requiredSelectors[s][1];
        if (!cls.instancesRespondToSelector(sel)) {
          throw Error("Missing AppKit/Foundation selector: " + sel);
        }
      }
      var names = [
        "NSWindowStyleMaskBorderless",
        "NSBorderlessWindowMask",
        "NSWindowStyleMaskNonActivatingPanel",
        "NSFloatingWindowLevel",
        "NSStatusWindowLevel",
        "NSWindowCollectionBehaviorCanJoinAllSpaces",
        "NSWindowCollectionBehaviorFullScreenAuxiliary"
      ];
      var values = [];
      for (var i = 0; i < names.length; i++) {
        var val = $[names[i]];
        values.push(names[i] + "=" + (typeof val === "number" ? String(val) : typeof val));
      }
      return "selectors=OK; " + values.join(", ");
    }
  );

  presence(
    "objc.register_subclass_api",
    typeof ObjC !== "undefined" && typeof ObjC.registerSubclass === "function"
  );

  check(
    "objc.register_subclass_nstimer",
    typeof ObjC !== "undefined" && typeof ObjC.registerSubclass === "function",
    function () {
      ObjC.import("Foundation");
      var ticks = 0;
      var className = "QTSubtitleProbeTimer_" + String(Date.now());
      ObjC.registerSubclass({
        name: className,
        superclass: "NSObject",
        methods: {
          "onProbeTick:": {
            types: ["void", ["id"]],
            implementation: function () {
              ticks++;
            }
          }
        }
      });
      var target = $[className].alloc.init;
      var timer = $.NSTimer.scheduledTimerWithTimeIntervalTargetSelectorUserInfoRepeats(
        0.02,
        target,
        "onProbeTick:",
        null,
        true
      );
      try {
        $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.12));
      } finally {
        timer.invalidate;
      }
      if (ticks < 1) {
        throw Error("NSTimer fired 0 times");
      }
      return "ObjC.registerSubclass + NSTimer fired " + String(ticks) + " tick(s)";
    }
  );

  presence("automation.application_global", typeof Application === "function");

  check(
    "automation.current_application",
    typeof Application === "function" &&
      typeof Application.currentApplication === "function",
    function () {
      if (!Application.currentApplication()) throw Error("No proxy");
      return "current application proxy constructed";
    }
  );

  check(
    "automation.path_constructor",
    typeof Path === "function",
    function () {
      var p = Path("/tmp/sample.mp4");
      if (!p || String(p.toString()) !== "/tmp/sample.mp4") {
        throw Error("Path roundtrip mismatch");
      }
      return "Path('/tmp/sample.mp4') constructed";
    }
  );

  data.capabilities["automation.quicktime_ipc"] = {
    status: "not_tested",
    detail: "Requires GUI session and TCC Automation permission for QuickTime Player"
  };
  data.capabilities["objc.appkit_floating_panel_gui"] = {
    status: "not_tested",
    detail: "Requires interactive WindowServer session; non-GUI AppKit constants verified"
  };

  return data;
}

function run() {
  return PREFIX + JSON.stringify(collect());
}
