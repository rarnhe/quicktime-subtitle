/**
 * Pure TypeScript SRT parser and O(log N) binary-search cue lookup.
 * Host-neutral and ES3-safe: zero Node.js, Objective-C, ActiveX, or TypedArray deps.
 */

export interface SubtitleCue {
  index: number;
  start: number;
  end: number;
  text: string;
}

export interface SubtitleIndex {
  cues: readonly SubtitleCue[];
  prefixMaxEnd: readonly number[];
}

const TIMESTAMP_RE = /^\s*(\d{1,3}):([0-5]\d):([0-5]\d)[,.](\d{1,3})\s*$/;
const TIMING_LINE_RE =
  /^\s*(\d{1,3}:[0-5]\d:[0-5]\d[,.]\d{1,3})\s*-->\s*(\d{1,3}:[0-5]\d:[0-5]\d[,.]\d{1,3})(?:\s+.*)?$/;

const indexCache =
  typeof WeakMap !== "undefined"
    ? new WeakMap<readonly SubtitleCue[], { length: number; index: SubtitleIndex }>()
    : null;

export function parseSrtTimestamp(raw: string): number {
  const match = TIMESTAMP_RE.exec(raw);
  if (!match) {
    throw new Error("Invalid SRT timestamp: " + raw);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number((match[4] + "000").slice(0, 3));
  return (hours * 3600000 + minutes * 60000 + seconds * 1000 + millis) / 1000;
}

export function stripSubtitleFormatting(text: string): string {
  const withoutTags = text
    .replace(/<\/?[a-zA-Z][^>\n]*>/g, "")
    .replace(/\{\\[^}]*\}/g, "");
  return withoutTags
    .split("\n")
    .map((line) => line.replace(/[ \t\r]+$/, ""))
    .join("\n")
    .trim();
}

export function parseSrt(content: string, options?: { stripTags?: boolean }): SubtitleCue[] {
  const stripTags = options?.stripTags !== false;
  const normalized = content
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();

  if (!normalized) {
    return [];
  }

  const blocks = normalized.split(/\n[ \t]*\n+/);
  const parsed: Array<{ start: number; end: number; text: string; order: number }> = [];
  let timingBlocks = 0;

  for (const block of blocks) {
    const lines = block.split("\n");
    let timingLineIndex = -1;

    if (lines.length >= 1 && TIMING_LINE_RE.test(lines[0])) {
      timingLineIndex = 0;
    } else if (
      lines.length >= 2 &&
      /^\s*\d+\s*$/.test(lines[0]) &&
      TIMING_LINE_RE.test(lines[1])
    ) {
      timingLineIndex = 1;
    } else {
      for (const candidate of lines) {
        if (candidate.includes("-->")) {
          throw new Error("Invalid SRT timing line: " + candidate.trim());
        }
      }
      continue;
    }

    const match = TIMING_LINE_RE.exec(lines[timingLineIndex])!;
    const start = parseSrtTimestamp(match[1]);
    const end = parseSrtTimestamp(match[2]);
    if (end < start) {
      throw new Error(
        "Invalid SRT cue range: end < start (" + match[1] + " --> " + match[2] + ")"
      );
    }

    timingBlocks++;
    const rawText = lines.slice(timingLineIndex + 1).join("\n");
    const text = stripTags ? stripSubtitleFormatting(rawText) : rawText.trim();
    if (!text) {
      continue;
    }

    parsed.push({ start, end, text, order: parsed.length });
  }

  if (timingBlocks === 0) {
    throw new Error("Invalid SRT content: no valid subtitle timing blocks found");
  }

  parsed.sort((a, b) => a.start - b.start || a.end - b.end || a.order - b.order);

  const merged: Array<{ start: number; end: number; text: string }> = [];
  for (const item of parsed) {
    const prev = merged.length > 0 ? merged[merged.length - 1] : null;
    if (prev && prev.start === item.start && prev.end === item.end) {
      const existingParts = prev.text.split("\n");
      if (!existingParts.includes(item.text)) {
        prev.text = prev.text + "\n" + item.text;
      }
    } else {
      merged.push({ start: item.start, end: item.end, text: item.text });
    }
  }

  return merged.map((cue, idx) => ({
    index: idx + 1,
    start: cue.start,
    end: cue.end,
    text: cue.text
  }));
}

export function createSubtitleIndex(cues: readonly SubtitleCue[]): SubtitleIndex {
  const prefixMaxEnd: number[] = new Array(cues.length);
  let maxEnd = -Infinity;
  for (let i = 0; i < cues.length; i++) {
    if (cues[i].end > maxEnd) {
      maxEnd = cues[i].end;
    }
    prefixMaxEnd[i] = maxEnd;
  }
  return { cues, prefixMaxEnd };
}

function getOrCreateIndex(cues: readonly SubtitleCue[]): SubtitleIndex {
  if (!indexCache) {
    return createSubtitleIndex(cues);
  }
  const cached = indexCache.get(cues);
  if (cached && cached.length === cues.length) {
    return cached.index;
  }
  const built = createSubtitleIndex(cues);
  indexCache.set(cues, { length: cues.length, index: built });
  return built;
}

function findRightmostStartIndex(cues: readonly SubtitleCue[], timeSeconds: number): number {
  let lo = 0;
  let hi = cues.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= timeSeconds) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export function findActiveCuesFromIndex(
  index: SubtitleIndex,
  timeSeconds: number
): SubtitleCue[] {
  const { cues, prefixMaxEnd } = index;
  if (!Number.isFinite(timeSeconds) || timeSeconds < 0 || cues.length === 0) {
    return [];
  }

  const rightmost = findRightmostStartIndex(cues, timeSeconds);
  if (rightmost < 0) {
    return [];
  }

  const matches: SubtitleCue[] = [];
  for (let i = rightmost; i >= 0 && prefixMaxEnd[i] >= timeSeconds; i--) {
    const cue = cues[i];
    if (cue.start <= timeSeconds && timeSeconds <= cue.end) {
      matches.push(cue);
    }
  }

  if (matches.length <= 1) {
    return matches;
  }

  matches.reverse();

  // When consecutive cues share an exact boundary (prev.end === next.start === t),
  // prefer the newly starting cue so boundary frames transition cleanly.
  const hasNewlyStarting = matches.some(
    (cue) => cue.start === timeSeconds && cue.end > cue.start
  );
  if (!hasNewlyStarting) {
    return matches;
  }
  return matches.filter((cue) => !(cue.end === timeSeconds && cue.start < cue.end));
}

export function findActiveCuesAt(
  cues: readonly SubtitleCue[],
  timeSeconds: number
): SubtitleCue[] {
  return findActiveCuesFromIndex(getOrCreateIndex(cues), timeSeconds);
}

export function findSubtitleCueAt(
  cues: readonly SubtitleCue[],
  timeSeconds: number
): SubtitleCue | null {
  const active = findActiveCuesAt(cues, timeSeconds);
  return active.length > 0 ? active[0] : null;
}

export function findSubtitleTextAt(
  cues: readonly SubtitleCue[],
  timeSeconds: number
): string {
  const active = findActiveCuesAt(cues, timeSeconds);
  if (active.length === 0) return "";
  if (active.length === 1) return active[0].text;
  return active.map((cue) => cue.text).join("\n");
}

export function findSubtitleTextFromIndex(
  index: SubtitleIndex,
  timeSeconds: number
): string {
  const active = findActiveCuesFromIndex(index, timeSeconds);
  if (active.length === 0) return "";
  if (active.length === 1) return active[0].text;
  return active.map((cue) => cue.text).join("\n");
}
