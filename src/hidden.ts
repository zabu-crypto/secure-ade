// Characters that cannot be seen, or that change how the text around them reads, made visible.
// Untrusted text (agent words, repository content, tool input) is shown as plain text, and every
// character in this set is drawn as ⟦U+XXXX⟧, so nothing in it can hide, reorder or end a line
// unseen. The set is written with numeric escapes and the `u` flag: this file must not itself
// hold the characters it is about. No imports: Node's tests load it directly.
//
// The core decides the patch flag `hidden_chars` with the same tables and rules (`hidden_at` in
// crates/ade-core/src/memory.rs). A core test writes what its `reveal_hidden` shows for a table of
// cases to tests/fixtures/hidden-mirror.json, and tests/hidden.test.mjs holds `reveal` to it.

/** Code point ranges [first, last] drawn as ⟦U+XXXX⟧ wherever untrusted text is shown. TAB and LF
 *  are text; CR is shown unless an LF follows it (a CR+LF line end). */
export const HIDDEN_RANGES: readonly (readonly [number, number])[] = [
  [0x0000, 0x0008], // C0 controls
  [0x000b, 0x000c], // vertical tab, form feed: line breaks in Python, C# and others
  [0x000e, 0x001f], // C0 controls (escape sequences start with U+001B)
  [0x007f, 0x009f], // delete, C1 controls (U+0085 NEXT LINE ends a line in several languages)
  [0x00ad, 0x00ad], // soft hyphen
  [0x034f, 0x034f], // combining grapheme joiner
  [0x061c, 0x061c], // Arabic letter mark (a direction mark)
  [0x115f, 0x1160], // Hangul choseong and jungseong fillers
  [0x17b4, 0x17b5], // Khmer inherent vowels
  [0x180b, 0x180f], // Mongolian free variation selectors and vowel separator
  [0x200b, 0x200f], // zero-width space, non-joiner, joiner; left-to-right and right-to-left marks
  [0x2028, 0x202e], // line and paragraph separators (line ends in JavaScript); embeddings and overrides
  [0x2060, 0x206f], // word joiner, invisible operators, isolates, deprecated format characters
  [0x3164, 0x3164], // Hangul filler
  [0xfeff, 0xfeff], // zero-width no-break space (byte order mark)
  [0xffa0, 0xffa0], // halfwidth Hangul filler
  [0xfff0, 0xfff8], // unassigned specials: they draw as nothing (A2-2)
  [0xfff9, 0xfffb], // interlinear annotation anchors
  [0x1bca0, 0x1bca3], // shorthand format controls
  [0x1d173, 0x1d17a], // musical symbol format controls
  [0xe0000, 0xe0fff], // tags (an invisible copy of ASCII), variation selectors 17-256, reserved
];

/** The variation selectors VS1-VS16 (the supplement, VS17-VS256, is in HIDDEN_RANGES). Where one
 *  stands decides whether it is text (`selectorIsText`): most emoji carry one, and a run of them
 *  carries four bits each that nobody sees (PL-5). */
export const SELECTORS = [0xfe00, 0xfe0f] as const;

/** The characters after which a single presentation selector (U+FE0E, U+FE0F) is text: the bases of
 *  Unicode's emoji variation sequences (emoji-variation-sequences.txt) that draw as text unless told
 *  otherwise (Emoji_Presentation=No), so the selector changes what a reader sees. Taken from the
 *  code points X for which "X U+FE0F" is in Basic_Emoji, read from Node 26.15's ICU 78.3 (Unicode
 *  17.0): 207 code points. After an emoji that already draws as emoji, or any other symbol, a
 *  selector changes nothing anyone sees and is marked (A2-7). The keycap bases (0-9, #, *) are
 *  apart: their selector is text only before U+20E3 (`KEYCAP`). The core holds the same table
 *  (`EMOJI_BASES` in crates/ade-core/src/memory.rs); tests/hidden.test.mjs holds `reveal` to the
 *  core's own `reveal_hidden` (tests/fixtures/hidden-mirror.json). */
export const EMOJI_BASES: readonly (readonly [number, number])[] = [
  [0x00a9, 0x00a9], [0x00ae, 0x00ae], [0x203c, 0x203c], [0x2049, 0x2049], [0x2122, 0x2122], [0x2139, 0x2139],
  [0x2194, 0x2199], [0x21a9, 0x21aa], [0x2328, 0x2328], [0x23cf, 0x23cf], [0x23ed, 0x23ef], [0x23f1, 0x23f2],
  [0x23f8, 0x23fa], [0x24c2, 0x24c2], [0x25aa, 0x25ab], [0x25b6, 0x25b6], [0x25c0, 0x25c0], [0x25fb, 0x25fc],
  [0x2600, 0x2604], [0x260e, 0x260e], [0x2611, 0x2611], [0x2618, 0x2618], [0x261d, 0x261d], [0x2620, 0x2620],
  [0x2622, 0x2623], [0x2626, 0x2626], [0x262a, 0x262a], [0x262e, 0x262f], [0x2638, 0x263a], [0x2640, 0x2640],
  [0x2642, 0x2642], [0x265f, 0x2660], [0x2663, 0x2663], [0x2665, 0x2666], [0x2668, 0x2668], [0x267b, 0x267b],
  [0x267e, 0x267e], [0x2692, 0x2692], [0x2694, 0x2697], [0x2699, 0x2699], [0x269b, 0x269c], [0x26a0, 0x26a0],
  [0x26a7, 0x26a7], [0x26b0, 0x26b1], [0x26c8, 0x26c8], [0x26cf, 0x26cf], [0x26d1, 0x26d1], [0x26d3, 0x26d3],
  [0x26e9, 0x26e9], [0x26f0, 0x26f1], [0x26f4, 0x26f4], [0x26f7, 0x26f9], [0x2702, 0x2702], [0x2708, 0x2709],
  [0x270c, 0x270d], [0x270f, 0x270f], [0x2712, 0x2712], [0x2714, 0x2714], [0x2716, 0x2716], [0x271d, 0x271d],
  [0x2721, 0x2721], [0x2733, 0x2734], [0x2744, 0x2744], [0x2747, 0x2747], [0x2763, 0x2764], [0x27a1, 0x27a1],
  [0x2934, 0x2935], [0x2b05, 0x2b07], [0x3030, 0x3030], [0x303d, 0x303d], [0x3297, 0x3297], [0x3299, 0x3299],
  [0x1f170, 0x1f171], [0x1f17e, 0x1f17f], [0x1f202, 0x1f202], [0x1f237, 0x1f237], [0x1f321, 0x1f321], [0x1f324, 0x1f32c],
  [0x1f336, 0x1f336], [0x1f37d, 0x1f37d], [0x1f396, 0x1f397], [0x1f399, 0x1f39b], [0x1f39e, 0x1f39f], [0x1f3cb, 0x1f3ce],
  [0x1f3d4, 0x1f3df], [0x1f3f3, 0x1f3f3], [0x1f3f5, 0x1f3f5], [0x1f3f7, 0x1f3f7], [0x1f43f, 0x1f43f], [0x1f441, 0x1f441],
  [0x1f4fd, 0x1f4fd], [0x1f549, 0x1f54a], [0x1f56f, 0x1f570], [0x1f573, 0x1f579], [0x1f587, 0x1f587], [0x1f58a, 0x1f58d],
  [0x1f590, 0x1f590], [0x1f5a5, 0x1f5a5], [0x1f5a8, 0x1f5a8], [0x1f5b1, 0x1f5b2], [0x1f5bc, 0x1f5bc], [0x1f5c2, 0x1f5c4],
  [0x1f5d1, 0x1f5d3], [0x1f5dc, 0x1f5de], [0x1f5e1, 0x1f5e1], [0x1f5e3, 0x1f5e3], [0x1f5e8, 0x1f5e8], [0x1f5ef, 0x1f5ef],
  [0x1f5f3, 0x1f5f3], [0x1f5fa, 0x1f5fa], [0x1f6cb, 0x1f6cb], [0x1f6cd, 0x1f6cf], [0x1f6e0, 0x1f6e5], [0x1f6e9, 0x1f6e9],
  [0x1f6f0, 0x1f6f0], [0x1f6f3, 0x1f6f3],
];

/** U+20E3 COMBINING ENCLOSING KEYCAP: `1`, U+FE0F, U+20E3 is the keycap emoji of 1. */
export const KEYCAP = 0x20e3;

const hex = (cp: number) => cp.toString(16).toUpperCase().padStart(4, '0');
const HIDDEN = new RegExp(
  `[${HIDDEN_RANGES.map(([a, b]) => (a === b ? `\\u{${hex(a)}}` : `\\u{${hex(a)}}-\\u{${hex(b)}}`)).join('')}]|\\r(?!\\n)|[\\u{${hex(SELECTORS[0])}}-\\u{${hex(SELECTORS[1])}}]`,
  'gu',
);

/** Whether one code point is drawn as a mark wherever it stands (CR and the variation selectors
 *  aside: those depend on what is around them). */
export const isHidden = (cp: number) => HIDDEN_RANGES.some(([a, b]) => cp >= a && cp <= b);

const isKeycapBase = (cp: number) => (cp >= 0x30 && cp <= 0x39) || cp === 0x23 || cp === 0x2a;

/** The code point that ends just before UTF-16 index `at` of `s`. */
function before(s: string, at: number): number | undefined {
  if (at <= 0) return undefined;
  const lo = s.charCodeAt(at - 1);
  if (at >= 2 && lo >= 0xdc00 && lo <= 0xdfff) {
    const hi = s.charCodeAt(at - 2);
    if (hi >= 0xd800 && hi <= 0xdbff) return s.codePointAt(at - 2);
  }
  return lo;
}

/** A variation selector at index `at` that is ordinary text where it stands: the emoji or text
 *  presentation selector (U+FE0F, U+FE0E) right after a character that takes one, or inside a
 *  keycap sequence. A second selector in a row, VS1-VS14, and a selector after anything else are
 *  marked: they change nothing a reader sees and can spell a message. */
function selectorIsText(s: string, at: number): boolean {
  const c = s.codePointAt(at);
  if (c !== 0xfe0e && c !== 0xfe0f) return false;
  const prev = before(s, at);
  if (prev === undefined) return false;
  if (isKeycapBase(prev)) return s.codePointAt(at + 1) === KEYCAP;
  return EMOJI_BASES.some(([a, b]) => prev >= a && prev <= b);
}

const isSelector = (cp: number) => cp >= SELECTORS[0] && cp <= SELECTORS[1];

/** Makes invisible, direction-changing and line-ending characters visible as ⟦U+XXXX⟧, so an
 *  approval card or a diff row cannot hide part of what it shows (e.g. U+202E RIGHT-TO-LEFT
 *  OVERRIDE, or a lone CR that ends a line where the row shows a comment going on). Returns the
 *  text and whether any were found. */
export function reveal(s: string): [string, boolean] {
  let found = false;
  const out = s.replace(HIDDEN, (c: string, at: number) => {
    const cp = c.codePointAt(0)!;
    if (isSelector(cp) && selectorIsText(s, at)) return c;
    found = true;
    return `⟦U+${hex(cp)}⟧`;
  });
  return [out, found];
}

/** The text without what `reveal` would mark (for a field the user offers to clean). */
export function strip(s: string): string {
  return s.replace(HIDDEN, (c: string, at: number) => (isSelector(c.codePointAt(0)!) && selectorIsText(s, at) ? c : ''));
}

/** One line of a diff (without its LF): a single CR at its end is the line end of a CR+LF file and
 *  is not shown; any other CR, and the rest of the set, is. */
export function revealLine(line: string): { text: string; hidden: boolean; crlf: boolean } {
  const crlf = line.endsWith('\r');
  const [text, hidden] = reveal(crlf ? line.slice(0, -1) : line);
  return { text, hidden, crlf };
}
