/**
 * Splitting a block's text into pieces without breaking Roam markup: never inside
 * [[links]], ((refs)), `code`, **bold**, $$math$$ or [text](url).
 */
const PROTECTED = /\[\[[^\]]*\]\]|\(\([^)]*\)\)|`[^`]*`|\*\*[^*]*\*\*|\$\$[^$]*\$\$|\[[^\]]*\]\([^)]*\)|#\[\[[^\]]*\]\]/g;
const ABBREVIATIONS = /\b(?:e\.g|i\.e|etc|vs|Dr|Mr|Mrs|Ms|Prof|Fig|No|St|approx|cf|al)\.$/i;

function protectedRanges(text: string): [number, number][] {
  return [...text.matchAll(PROTECTED)].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
}

const inside = (i: number, ranges: [number, number][]) => ranges.some(([a, b]) => i > a && i < b);

export function splitSentences(text: string): string[] {
  const ranges = protectedRanges(text);
  const pieces: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inside(i, ranges)) continue;
    const cjk = "。！？".includes(ch);
    if (!cjk && !".!?".includes(ch)) continue;
    // swallow closing quotes/brackets and repeated punctuation
    let end = i + 1;
    while (end < text.length && /[.!?。！？"'”’)\]]/.test(text[end])) end++;
    if (!cjk) {
      if (end < text.length && !/\s/.test(text[end])) continue; // 3.5, example.com
      if (ch === "." && ABBREVIATIONS.test(text.slice(start, i + 1))) continue;
      if (ch === "." && /\b[A-Z]\.$/.test(text.slice(start, i + 1)) && /^\s+[A-Z]\./.test(text.slice(end))) continue; // J. R. R.
    }
    const piece = text.slice(start, end).trim();
    if (piece) pieces.push(piece);
    start = end;
    i = end - 1;
  }
  const rest = text.slice(start).trim();
  if (rest) pieces.push(rest);
  return pieces.length ? pieces : [text.trim()].filter(Boolean);
}

export function splitLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export function splitDelimiter(text: string, delimiter: string): string[] {
  if (!delimiter) return [text.trim()].filter(Boolean);
  const ranges = protectedRanges(text);
  const pieces: string[] = [];
  let start = 0;
  let index = text.indexOf(delimiter);
  while (index >= 0) {
    if (!inside(index, ranges)) {
      pieces.push(text.slice(start, index));
      start = index + delimiter.length;
    }
    index = text.indexOf(delimiter, index + delimiter.length);
  }
  pieces.push(text.slice(start));
  return pieces.map((p) => p.trim()).filter(Boolean);
}

export type SplitMode = "lines" | "sentences" | "comma" | "semicolon" | "custom";

export function split(text: string, mode: SplitMode, custom = ""): string[] {
  switch (mode) {
    case "lines":
      return splitLines(text);
    case "sentences":
      return splitLines(text).flatMap(splitSentences);
    case "comma":
      return splitDelimiter(text, /，/.test(text) && !/,/.test(text) ? "，" : ",");
    case "semicolon":
      return splitDelimiter(text, /；/.test(text) && !/;/.test(text) ? "；" : ";");
    case "custom":
      return splitDelimiter(text, custom);
  }
}
