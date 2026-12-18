/* Classic JScript 5.x compatibility layer; no eval, external engine, or DOM. */
(function (g) {
  var A = Array.prototype;
  var S = String.prototype;
  var O = Object.prototype;
  var own = function (o, k) {
    return O.hasOwnProperty.call(o, k);
  };

  if (!Array.isArray) {
    Array.isArray = function (x) {
      return O.toString.call(x) === "[object Array]";
    };
  }
  if (!A.indexOf) {
    A.indexOf = function (x, start) {
      var i = start ? Math.max(0, start) : 0;
      for (; i < this.length; i++) {
        if (i in this && this[i] === x) return i;
      }
      return -1;
    };
  }
  if (!A.forEach) {
    A.forEach = function (fn, that) {
      for (var i = 0; i < this.length; i++) {
        if (i in this) fn.call(that, this[i], i, this);
      }
    };
  }
  if (!A.map) {
    A.map = function (fn, that) {
      var a = new Array(this.length);
      for (var i = 0; i < this.length; i++) {
        if (i in this) a[i] = fn.call(that, this[i], i, this);
      }
      return a;
    };
  }
  if (!A.filter) {
    A.filter = function (fn, that) {
      var a = [];
      for (var i = 0; i < this.length; i++) {
        if (i in this && fn.call(that, this[i], i, this)) a.push(this[i]);
      }
      return a;
    };
  }
  if (!A.some) {
    A.some = function (fn, that) {
      for (var i = 0; i < this.length; i++) {
        if (i in this && fn.call(that, this[i], i, this)) return true;
      }
      return false;
    };
  }
  if (!A.every) {
    A.every = function (fn, that) {
      for (var i = 0; i < this.length; i++) {
        if (i in this && !fn.call(that, this[i], i, this)) return false;
      }
      return true;
    };
  }
  if (!A.find) {
    A.find = function (fn, that) {
      for (var i = 0; i < this.length; i++) {
        if (i in this && fn.call(that, this[i], i, this)) return this[i];
      }
      return void 0;
    };
  }
  if (!A.findIndex) {
    A.findIndex = function (fn, that) {
      for (var i = 0; i < this.length; i++) {
        if (i in this && fn.call(that, this[i], i, this)) return i;
      }
      return -1;
    };
  }
  if (!A.includes) {
    A.includes = function (x) {
      return this.indexOf(x) >= 0;
    };
  }
  if (!A.reduce) {
    A.reduce = function (fn, value) {
      var i = 0;
      if (arguments.length < 2) {
        if (!this.length) throw Error("Empty reduce");
        value = this[i++];
      }
      for (; i < this.length; i++) {
        if (i in this) value = fn(value, this[i], i, this);
      }
      return value;
    };
  }
  if (!A.flatMap) {
    A.flatMap = function (fn, that) {
      var out = [];
      for (var i = 0; i < this.length; i++) {
        if (i in this) {
          var v = fn.call(that, this[i], i, this);
          out = out.concat(v);
        }
      }
      return out;
    };
  }
  if (!Array.from) {
    Array.from = function (v) {
      if (v && Array.isArray(v._values)) {
        return v._values.slice();
      }
      var out = [];
      for (var i = 0; i < v.length; i++) {
        out.push(v[i]);
      }
      return out;
    };
  }

  if (!S.trim) {
    S.trim = function () {
      return this.replace(/^\s+|\s+$/g, "");
    };
  }
  if (!S.trimStart) {
    S.trimStart = function () {
      return this.replace(/^\s+/, "");
    };
  }
  if (!S.trimEnd) {
    S.trimEnd = function () {
      return this.replace(/\s+$/, "");
    };
  }
  if (!S.startsWith) {
    S.startsWith = function (x, pos) {
      var p = pos || 0;
      return this.slice(p, p + x.length) === x;
    };
  }
  if (!S.endsWith) {
    S.endsWith = function (x, len) {
      var l = len === void 0 ? this.length : len;
      return this.slice(l - x.length, l) === x;
    };
  }
  if (!S.includes) {
    S.includes = function (x, pos) {
      return this.indexOf(x, pos || 0) >= 0;
    };
  }
  if (!S.replaceAll) {
    S.replaceAll = function (a, b) {
      return this.split(a).join(b);
    };
  }
  if (!S.padStart) {
    S.padStart = function (n, s) {
      var t = String(this);
      var fill = String(s === void 0 ? " " : s);
      if (!fill) return t;
      while (t.length < n) {
        t = fill.slice(0, Math.min(fill.length, n - t.length)) + t;
      }
      return t;
    };
  }
  if (!S.padEnd) {
    S.padEnd = function (n, s) {
      var t = String(this);
      var fill = String(s === void 0 ? " " : s);
      if (!fill) return t;
      while (t.length < n) {
        t = t + fill.slice(0, Math.min(fill.length, n - t.length));
      }
      return t;
    };
  }
  if (!S.localeCompare) {
    S.localeCompare = function (other) {
      var a = String(this);
      var b = String(other);
      return a < b ? -1 : a > b ? 1 : 0;
    };
  }

  if (!Object.keys) {
    Object.keys = function (o) {
      var a = [];
      for (var k in o) {
        if (own(o, k)) a.push(k);
      }
      return a;
    };
  }
  if (!Object.getOwnPropertyNames) {
    Object.getOwnPropertyNames = Object.keys;
  }
  if (!Object.assign) {
    Object.assign = function (o) {
      for (var i = 1; i < arguments.length; i++) {
        var x = arguments[i];
        if (x == null) continue;
        for (var k in x) {
          if (own(x, k)) o[k] = x[k];
        }
      }
      return o;
    };
  }
  if (!Object.entries) {
    Object.entries = function (o) {
      return Object.keys(o).map(function (k) {
        return [k, o[k]];
      });
    };
  }
  if (!Object.fromEntries) {
    Object.fromEntries = function (a) {
      var o = {};
      for (var i = 0; i < a.length; i++) o[a[i][0]] = a[i][1];
      return o;
    };
  }
  if (!Object.create) {
    Object.create = function (p) {
      if (p === null) return {};
      function F() {}
      F.prototype = p;
      return new F();
    };
  }
  if (!Object.defineProperty) {
    Object.defineProperty = function (o, k, d) {
      o[k] = own(d, "value") ? d.value : d.get();
      return o;
    };
  }
  if (!Object.getOwnPropertyDescriptor) {
    Object.getOwnPropertyDescriptor = function (o, k) {
      return own(o, k)
        ? { value: o[k], enumerable: true, configurable: true, writable: true }
        : void 0;
    };
  }

  if (!Number.isFinite) {
    Number.isFinite = function (n) {
      return typeof n === "number" && isFinite(n);
    };
  }
  if (!Number.isNaN) {
    Number.isNaN = function (n) {
      return typeof n === "number" && isNaN(n);
    };
  }
  if (!Number.isInteger) {
    Number.isInteger = function (n) {
      return typeof n === "number" && isFinite(n) && Math.floor(n) === n;
    };
  }
  if (!Number.isSafeInteger) {
    Number.isSafeInteger = function (n) {
      return (
        Number.isFinite(n) &&
        Math.floor(n) === n &&
        Math.abs(n) <= 9007199254740991
      );
    };
  }

  if (!Date.now) {
    Date.now = function () {
      return new Date().getTime();
    };
  }
  if (!Date.prototype.toISOString) {
    Date.prototype.toISOString = function () {
      function p(v, n) {
        return ("0000" + v).slice(-n);
      }
      return (
        p(this.getUTCFullYear(), 4) +
        "-" +
        p(this.getUTCMonth() + 1, 2) +
        "-" +
        p(this.getUTCDate(), 2) +
        "T" +
        p(this.getUTCHours(), 2) +
        ":" +
        p(this.getUTCMinutes(), 2) +
        ":" +
        p(this.getUTCSeconds(), 2) +
        "." +
        p(this.getUTCMilliseconds(), 3) +
        "Z"
      );
    };
  }

  if (typeof g.Map === "undefined") {
    g.Map = function (init) {
      this._keys = [];
      this._values = [];
      if (init && typeof init.length === "number") {
        for (var i = 0; i < init.length; i++) {
          this.set(init[i][0], init[i][1]);
        }
      }
    };
    g.Map.prototype.get = function (k) {
      var i = this._keys.indexOf(k);
      return i < 0 ? void 0 : this._values[i];
    };
    g.Map.prototype.has = function (k) {
      return this._keys.indexOf(k) >= 0;
    };
    g.Map.prototype.set = function (k, v) {
      var i = this._keys.indexOf(k);
      if (i < 0) {
        this._keys.push(k);
        this._values.push(v);
      } else {
        this._values[i] = v;
      }
      return this;
    };
    g.Map.prototype.values = function () {
      return this._values.slice();
    };
    g.Map.prototype.forEach = function (fn, that) {
      for (var i = 0; i < this._keys.length; i++) {
        fn.call(that, this._values[i], this._keys[i], this);
      }
    };
  }

  if (typeof g.Set === "undefined") {
    g.Set = function (init) {
      this._values = [];
      this.size = 0;
      if (init && Array.isArray(init._values)) {
        for (var j = 0; j < init._values.length; j++) {
          this.add(init._values[j]);
        }
      } else if (init && typeof init.length === "number") {
        for (var i = 0; i < init.length; i++) {
          this.add(init[i]);
        }
      }
    };
    g.Set.prototype.has = function (k) {
      return this._values.indexOf(k) >= 0;
    };
    g.Set.prototype.add = function (k) {
      if (!this.has(k)) {
        this._values.push(k);
        this.size = this._values.length;
      }
      return this;
    };
    g.Set.prototype.values = function () {
      return this._values.slice();
    };
  }

  if (typeof g.console === "undefined") {
    g.console = { log: function () {}, warn: function () {}, error: function () {} };
  }

  if (typeof g.JSON === "undefined") {
    function quote(s) {
      return (
        '"' +
        String(s).replace(/["\\\x00-\x1f\u2028\u2029]/g, function (c) {
          if (c === '"' || c === "\\") return "\\" + c;
          if (c === "\b") return "\\b";
          if (c === "\f") return "\\f";
          if (c === "\n") return "\\n";
          if (c === "\r") return "\\r";
          if (c === "\t") return "\\t";
          return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4);
        }) +
        '"'
      );
    }
    function stringify(v, unused, space) {
      var indent =
        typeof space === "number" ? new Array(Math.min(10, space) + 1).join(" ") : "";
      function enc(x, depth) {
        if (x === null) return "null";
        var t = typeof x;
        if (t === "string") return quote(x);
        if (t === "number") return isFinite(x) ? String(x) : "null";
        if (t === "boolean") return String(x);
        if (t !== "object") return void 0;
        var ar = Array.isArray(x);
        var a = [];
        var i;
        var k;
        var z;
        var pad = new Array(depth + 2).join(indent);
        var prev = new Array(depth + 1).join(indent);
        if (ar) {
          for (i = 0; i < x.length; i++) {
            z = enc(x[i], depth + 1);
            a.push(z === void 0 ? "null" : z);
          }
        } else {
          for (k in x) {
            if (own(x, k)) {
              z = enc(x[k], depth + 1);
              if (z !== void 0) a.push(quote(k) + (indent ? ": " : ":") + z);
            }
          }
        }
        return (
          (ar ? "[" : "{") +
          (a.length && indent ? "\n" + pad : "") +
          a.join(indent ? ",\n" + pad : ",") +
          (a.length && indent ? "\n" + prev : "") +
          (ar ? "]" : "}")
        );
      }
      return enc(v, 0);
    }
    function parse(text) {
      var s = String(text);
      var i = 0;
      function ws() {
        while (/[\t\n\r ]/.test(s.charAt(i)) && i < s.length) i++;
      }
      function fail() {
        throw Error("Invalid JSON at " + i);
      }
      function str() {
        var out = "";
        var c;
        if (s.charAt(i++) !== '"') fail();
        while (i < s.length) {
          c = s.charAt(i++);
          if (c === '"') return out;
          if (c === "\\") {
            c = s.charAt(i++);
            if (c === "u") {
              var h = s.slice(i, i + 4);
              if (!/^[a-f0-9]{4}$/i.test(h)) fail();
              out += String.fromCharCode(parseInt(h, 16));
              i += 4;
            } else {
              var m = {
                '"': '"',
                "\\": "\\",
                "/": "/",
                b: "\b",
                f: "\f",
                n: "\n",
                r: "\r",
                t: "\t"
              };
              if (!own(m, c)) fail();
              out += m[c];
            }
          } else {
            if (c.charCodeAt(0) < 32) fail();
            out += c;
          }
        }
        fail();
      }
      function val(depth) {
        if (depth > 256) fail();
        ws();
        var c = s.charAt(i);
        var v;
        var k;
        var m;
        if (c === '"') return str();
        if (c === "[") {
          i++;
          v = [];
          ws();
          if (s.charAt(i) === "]") {
            i++;
            return v;
          }
          for (;;) {
            v.push(val(depth + 1));
            ws();
            c = s.charAt(i++);
            if (c === "]") return v;
            if (c !== ",") fail();
          }
        }
        if (c === "{") {
          i++;
          v = {};
          ws();
          if (s.charAt(i) === "}") {
            i++;
            return v;
          }
          for (;;) {
            ws();
            k = str();
            if (k === "__proto__") fail();
            ws();
            if (s.charAt(i++) !== ":") fail();
            v[k] = val(depth + 1);
            ws();
            c = s.charAt(i++);
            if (c === "}") return v;
            if (c !== ",") fail();
          }
        }
        if (s.slice(i, i + 4) === "null") {
          i += 4;
          return null;
        }
        if (s.slice(i, i + 4) === "true") {
          i += 4;
          return true;
        }
        if (s.slice(i, i + 5) === "false") {
          i += 5;
          return false;
        }
        m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(s.slice(i));
        if (!m) fail();
        i += m[0].length;
        return Number(m[0]);
      }
      var value = val(0);
      ws();
      if (i !== s.length) fail();
      return value;
    }
    g.JSON = { parse: parse, stringify: stringify };
  }
})(this);
