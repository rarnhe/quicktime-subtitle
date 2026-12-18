/* Pure ASCII ES3 Classic JScript native capability probe for WSH + ActiveX. */
var PREFIX = "WSH_RESULT=";

function esc(s) {
  var out = "";
  var text = String(s);
  for (var i = 0; i < text.length; i++) {
    var ch = text.charAt(i);
    var code = text.charCodeAt(i);
    if (ch === '"' || ch === "\\") out += "\\" + ch;
    else if (ch === "\b") out += "\\b";
    else if (ch === "\f") out += "\\f";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (code < 32 || code > 126) {
      out += "\\u" + ("0000" + code.toString(16)).slice(-4);
    } else {
      out += ch;
    }
  }
  return '"' + out + '"';
}

function toJson(v) {
  if (v === null) return "null";
  var t = typeof v;
  if (t === "string") return esc(v);
  if (t === "number") return isFinite(v) ? String(v) : "null";
  if (t === "boolean") return String(v);
  if (t !== "object") return "null";
  if (Object.prototype.toString.call(v) === "[object Array]") {
    var arr = [];
    for (var i = 0; i < v.length; i++) arr.push(toJson(v[i]));
    return "[" + arr.join(",") + "]";
  }
  var pairs = [];
  for (var k in v) {
    if (Object.prototype.hasOwnProperty.call(v, k)) {
      pairs.push(esc(k) + ":" + toJson(v[k]));
    }
  }
  return "{" + pairs.join(",") + "}";
}

function safeType(fn) {
  try {
    return String(fn());
  } catch (e) {
    return "undefined";
  }
}

function collect() {
  var data = {
    schema: 1,
    globals: {
      WScript: safeType(function () { return typeof WScript; }),
      ActiveXObject: safeType(function () { return typeof ActiveXObject; }),
      Enumerator: safeType(function () { return typeof Enumerator; }),
      VBArray: safeType(function () { return typeof VBArray; }),
      ScriptEngine: safeType(function () { return typeof ScriptEngine; })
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
      var msg = e && e.message ? e.message : String(e);
      data.capabilities[name] = { status: "error", detail: msg };
    }
  }

  check("wsh.engine_info", typeof ScriptEngine === "function", function () {
    var shell = new ActiveXObject("WScript.Shell");
    var arch = String(shell.Environment("PROCESS").Item("PROCESSOR_ARCHITECTURE") || "unknown");
    return (
      String(ScriptEngine()) +
      " " +
      String(ScriptEngineMajorVersion()) +
      "." +
      String(ScriptEngineMinorVersion()) +
      "." +
      String(ScriptEngineBuildVersion()) +
      " (arch=" +
      arch +
      ")"
    );
  });

  check("activex.fso_import", typeof ActiveXObject !== "undefined", function () {
    var fso = new ActiveXObject("Scripting.FileSystemObject");
    if (!fso) throw Error("FSO missing");
    return "Scripting.FileSystemObject available";
  });

  check("activex.adodb_utf8_srt_roundtrip", typeof ActiveXObject !== "undefined", function () {
    var fso = new ActiveXObject("Scripting.FileSystemObject");
    var shell = new ActiveXObject("WScript.Shell");
    var tmpDir = String(shell.Environment("PROCESS").Item("TEMP") || fso.GetSpecialFolder(2));
    var filePath = fso.BuildPath(tmpDir, "QTSubProbe-" + String(new Date().getTime()) + ".srt");
    var sample = "1\n00:00:00,500 --> 00:00:02,000\n\u4f60\u597d\uff0cWSH ActiveX!\n";
    var wrote = false;
    try {
      var writer = new ActiveXObject("ADODB.Stream");
      writer.Type = 2;
      writer.Charset = "utf-8";
      writer.Open();
      try {
        writer.WriteText(sample);
        writer.SaveToFile(filePath, 2);
        wrote = true;
      } finally {
        writer.Close();
      }

      var reader = new ActiveXObject("ADODB.Stream");
      reader.Type = 2;
      reader.Charset = "utf-8";
      reader.Open();
      try {
        reader.LoadFromFile(filePath);
        var readBack = String(reader.ReadText());
        if (readBack.charCodeAt(0) === 0xfeff) {
          readBack = readBack.slice(1);
        }
        if (readBack !== sample) {
          throw Error("UTF-8 SRT readback mismatch");
        }
      } finally {
        reader.Close();
      }

      var bin = new ActiveXObject("ADODB.Stream");
      bin.Type = 1;
      bin.Open();
      try {
        bin.LoadFromFile(filePath);
        var arr = new VBArray(bin.Read(-1)).toArray();
        if (!arr || arr.length < 10) throw Error("VBArray binary read empty");
      } finally {
        bin.Close();
      }
      return "ADODB.Stream + VBArray UTF-8 SRT roundtrip success";
    } finally {
      if (wrote && fso.FileExists(filePath)) {
        fso.DeleteFile(filePath, true);
      }
    }
  });

  check("activex.shell_env_bridge", typeof ActiveXObject !== "undefined", function () {
    var shell = new ActiveXObject("WScript.Shell");
    var cwd = String(shell.CurrentDirectory || "");
    var env = shell.Environment("PROCESS");
    if (!cwd || !env) throw Error("WScript.Shell cwd or env missing");
    return "WScript.Shell CurrentDirectory and PROCESS environment available";
  });

  if (typeof ActiveXObject !== "undefined") {
    try {
      var wmp = new ActiveXObject("WMPlayer.OCX");
      try {
        var ver = String(wmp.versionInfo || "unknown");
        var fso = new ActiveXObject("Scripting.FileSystemObject");
        var samplePath = fso.GetAbsolutePathName("tests\\test.mp4");
        var mediaDetail = "";
        if (fso.FileExists(samplePath)) {
          var media = wmp.newMedia(samplePath);
          mediaDetail = "; test.mp4 duration=" + String(media.duration) + "s";
        }
        var audioCount = Number(wmp.mediaCollection.getByAttribute("MediaType", "audio").count);
        data.capabilities["activex.wmplayer_ocx"] = {
          status: "supported",
          detail: "WMPlayer.OCX v" + ver + "; audioCount=" + String(audioCount) + mediaDetail
        };
      } finally {
        try {
          wmp.close();
        } catch (closeErr) {}
      }
    } catch (e) {
      var wmpMsg = e && e.message ? e.message : String(e);
      data.capabilities["activex.wmplayer_ocx"] = {
        status: "unavailable",
        detail: "WMPlayer.OCX unavailable on this Windows SKU: " + wmpMsg
      };
    }
  } else {
    data.capabilities["activex.wmplayer_ocx"] = {
      status: "unavailable",
      detail: "ActiveXObject unavailable"
    };
  }

  check("dotnet.framework4_winforms_wpf_csc", typeof ActiveXObject !== "undefined", function () {
    var fso = new ActiveXObject("Scripting.FileSystemObject");
    var shell = new ActiveXObject("WScript.Shell");
    var env = shell.Environment("PROCESS");
    var winDir = String(env.Item("WINDIR") || env.Item("SystemRoot") || "C:\\Windows");
    var rels = [
      ["x64", "Microsoft.NET\\Framework64\\v4.0.30319"],
      ["x86", "Microsoft.NET\\Framework\\v4.0.30319"]
    ];
    var found = [];
    for (var i = 0; i < rels.length; i++) {
      var fwDir = fso.BuildPath(winDir, rels[i][1]);
      var csc = fso.BuildPath(fwDir, "csc.exe");
      var wpf = fso.BuildPath(fwDir, "WPF\\PresentationFramework.dll");
      var wf = fso.BuildPath(fwDir, "System.Windows.Forms.dll");
      if (fso.FileExists(csc) && fso.FileExists(wpf) && fso.FileExists(wf)) {
        found.push(rels[i][0] + "=" + csc);
      }
    }
    if (found.length === 0) {
      throw Error("Missing .NET Framework 4.x csc.exe or WPF/WinForms assemblies under " + winDir);
    }
    return found.join("; ");
  });

  data.capabilities["activex.wmp_rot_attachment"] = {
    status: "not_tested",
    detail: "WMPlayer.OCX creates an isolated background COM instance and does not attach to desktop wmplayer.exe"
  };

  return data;
}

WScript.StdOut.WriteLine(PREFIX + toJson(collect()));
