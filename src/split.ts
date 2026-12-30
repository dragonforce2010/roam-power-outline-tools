/**
 * Splitting a block's text into pieces without breaking Roam markup: never inside code
 * blocks, {{components}}, [[links]], ((refs)), `code`, **bold**, $$math$$ or [text](url).
 */
const FENCE = /```[\s\S]*?(?:```|$)/y;
const INLINE = /\(\([^)]*\)\)|`[^`]*`|\*\*[^*]*\*\*|\$\$[^$]*\$\$|\[[^\]]*\]\([^)]*\)/y;
/** Inline markup whose exact text matters; the words in **bold** and [text](url) are ordinary words. */
const EXACT = /\(\([^)]*\)\)|`[^`]*`|\$\$[^$]*\$\$/y;
/** A bare address up to its closing punctuation; a comma or semicolon right before the next address ends it. */
const URL = /https?:\/\/(?:(?![,;]https?:\/\/)[^\s，；。])*(?<![.,;:!?)\]'"])/g;
/** A number with thousands separators such as 1,200 or 1,200,300, not a list such as 1,200,3. */
const GROUPED_NUMBER = /(?<![\d.]|\d,)[1-9]\d{0,2}(?:,\d{3})+(?!,?\d)/g;
const ABBREVIATIONS = /\b(?:e\.g|i\.e|etc|vs|Dr|Mr|Mrs|Ms|Prof|Fig|No|St|approx|cf|al)\.$/i;

/** End of the `[[…]]` starting at `open`, counting nested links; -1 when it is never closed. */
function linkEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length - 1; i++) {
    const pair = text.slice(i, i + 2);
    if (pair !== "[[" && pair !== "]]") continue;
    depth += pair === "[[" ? 1 : -1;
    i++;
    if (depth === 0) return i + 1;
  }
  return -1;
}

/** End of the `{{…}}` starting at `open`, counting nested braces; -1 when it is never closed. */
function componentEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return i + 1;
  }
  return -1;
}

/** Code blocks and components, plus [[links]] and the given inline markup unless `inline` is null. */
function protectedRanges(text: string, inline: RegExp | null = INLINE): [number, number][] {
  const ranges: [number, number][] = [];
  const endAt = (pattern: RegExp, i: number) => {
    pattern.lastIndex = i;
    return pattern.test(text) ? pattern.lastIndex : -1;
  };
  for (let i = 0; i < text.length; ) {
    let end = endAt(FENCE, i);
    if (end < 0 && text.startsWith("{{", i)) end = componentEnd(text, i);
    if (end < 0 && inline) end = text.startsWith("[[", i) ? linkEnd(text, i) : endAt(inline, i);
    if (end > i) ranges.push([i, end]);
    i = end > i ? end : i + 1;
  }
  return ranges;
}

/** Code, components, math, [[links]] and ((refs)): text where case and spacing matter. */
export const exactRanges = (text: string) => protectedRanges(text, EXACT);

const matches = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m): [number, number] => [m.index, m.index + m[0].length]);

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
  return splitAt(text, "\n", protectedRanges(text, null));
}

export function splitDelimiter(text: string, delimiter: string): string[] {
  if (!delimiter) return [text.trim()].filter(Boolean);
  return splitAt(text, delimiter, [...protectedRanges(text), ...matches(text, URL), ...matches(text, GROUPED_NUMBER)]);
}

function splitAt(text: string, delimiter: string, ranges: [number, number][]): string[] {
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
