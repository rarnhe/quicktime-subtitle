/**
 * Pure TypeScript UTF-8/UTF-16 codec and FIPS 180-4 SHA-256 implementation.
 * ES3-safe (no TypedArrays, DataView, or TextDecoder) so Node V8, macOS JXA,
 * and Windows WSH Classic JScript compute identical digests.
 */

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

const SHA256_INIT = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
];

export function encodeUtf8(input: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        const cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
        i++;
      } else {
        bytes.push(0xef, 0xbf, 0xbd);
      }
    } else if (code >= 0xd800 && code <= 0xdfff) {
      bytes.push(0xef, 0xbf, 0xbd);
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return bytes;
}

export function decodeUtf8(data: ArrayLike<number>, startOffset = 0): string {
  const limit = data.length;
  const pieces: string[] = [];
  let s = "";
  for (let i = startOffset; i < limit; ) {
    const a = data[i++] & 0xff;
    let code = a;
    let n = 0;
    let min = 0;
    if (a >= 0xf0 && a <= 0xf4) {
      code = a & 7;
      n = 3;
      min = 0x10000;
    } else if (a >= 0xe0 && a <= 0xef) {
      code = a & 15;
      n = 2;
      min = 0x800;
    } else if (a >= 0xc2 && a <= 0xdf) {
      code = a & 31;
      n = 1;
      min = 0x80;
    } else if (a >= 0x80) {
      throw new Error("Invalid UTF-8 byte sequence");
    }
    for (let j = 0; j < n; j++) {
      if (i >= limit) {
        throw new Error("Invalid UTF-8 continuation");
      }
      const b = data[i++] & 0xff;
      if ((b & 0xc0) !== 0x80) {
        throw new Error("Invalid UTF-8 continuation");
      }
      code = (code << 6) | (b & 0x3f);
    }
    if (code < min || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      throw new Error("Invalid Unicode scalar value");
    }
    if (code > 0xffff) {
      code -= 0x10000;
      s += String.fromCharCode(0xd800 + (code >>> 10), 0xdc00 + (code & 1023));
    } else {
      s += String.fromCharCode(code);
    }
    if (s.length >= 8192) {
      pieces.push(s);
      s = "";
    }
  }
  pieces.push(s);
  return pieces.join("");
}

export function decodeTextBytes(data: ArrayLike<number>): string {
  if (data.length >= 2) {
    const b0 = data[0] & 0xff;
    const b1 = data[1] & 0xff;
    if (b0 === 0xff && b1 === 0xfe) {
      const pieces: string[] = [];
      let s = "";
      for (let i = 2; i + 1 < data.length; i += 2) {
        s += String.fromCharCode((data[i] & 0xff) | ((data[i + 1] & 0xff) << 8));
        if (s.length >= 8192) {
          pieces.push(s);
          s = "";
        }
      }
      pieces.push(s);
      return pieces.join("");
    }
    if (b0 === 0xfe && b1 === 0xff) {
      const pieces: string[] = [];
      let s = "";
      for (let i = 2; i + 1 < data.length; i += 2) {
        s += String.fromCharCode(((data[i] & 0xff) << 8) | (data[i + 1] & 0xff));
        if (s.length >= 8192) {
          pieces.push(s);
          s = "";
        }
      }
      pieces.push(s);
      return pieces.join("");
    }
  }
  return decodeUtf8(data, 0);
}

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Bytes(data: ArrayLike<number>): string {
  const len = data.length;
  const end = Math.ceil((len + 9) / 64) * 64;
  const bits = len * 8;
  const at = (i: number): number =>
    i < len
      ? data[i] & 0xff
      : i === len
        ? 0x80
        : i >= end - 8
          ? Math.floor(bits / Math.pow(256, end - 1 - i)) & 0xff
          : 0;

  const hash = SHA256_INIT.slice();
  const w: number[] = new Array(64);

  for (let offset = 0; offset < end; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] = (at(j) << 24) | (at(j + 1) << 16) | (at(j + 2) << 8) | at(j + 3);
    }
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15];
      const b = w[i - 2];
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }

    let a = hash[0];
    let b = hash[1];
    let c = hash[2];
    let d = hash[3];
    let e = hash[4];
    let f = hash[5];
    let g = hash[6];
    let z = hash[7];

    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (z + s1 + ch + SHA256_K[i] + w[i]) | 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) | 0;

      z = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }

    const v = [a, b, c, d, e, f, g, z];
    for (let i = 0; i < 8; i++) {
      hash[i] = (hash[i] + v[i]) | 0;
    }
  }

  let hex = "";
  for (let i = 0; i < 8; i++) {
    hex += ("00000000" + (hash[i] >>> 0).toString(16)).slice(-8);
  }
  return hex;
}

export function sha256Hex(input: string): string {
  return sha256Bytes(encodeUtf8(input));
}

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function encodeBase64Bytes(data: ArrayLike<number>): string {
  const out: string[] = [];
  const len = data.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = data[i] & 0xff;
    const hasB1 = i + 1 < len;
    const hasB2 = i + 2 < len;
    const b1 = hasB1 ? data[i + 1] & 0xff : 0;
    const b2 = hasB2 ? data[i + 2] & 0xff : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out.push(
      BASE64_ALPHABET.charAt((triple >>> 18) & 63),
      BASE64_ALPHABET.charAt((triple >>> 12) & 63),
      hasB1 ? BASE64_ALPHABET.charAt((triple >>> 6) & 63) : "=",
      hasB2 ? BASE64_ALPHABET.charAt(triple & 63) : "="
    );
  }
  return out.join("");
}

export function encodeBase64Utf8(input: string): string {
  return encodeBase64Bytes(encodeUtf8(input));
}
