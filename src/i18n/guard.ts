// What is done to a value before it is inserted into a message (docs/i18n-spec.md §2.4). No imports.
//
// `reveal` (the function that makes invisible and direction-changing characters visible) lives in
// src/api.ts today and step 6 moves it here. Until then it is handed in, so there is one copy of
// it: the React provider passes the real one, a Node test passes its own.

export type Reveal = (s: string) => [string, boolean];

/** A value longer than this is cut, with an ellipsis. */
export const MAX_INSERT = 20_000;

/** A character of a right-to-left script (Hebrew, Arabic, Syriac, Thaana, N'Ko and their
 *  presentation forms): such a value is isolated so the sentence around it keeps its order.
 *  Written as escapes: this file must not itself hold the characters it is about. */
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
/** FIRST STRONG ISOLATE and POP DIRECTIONAL ISOLATE. */
const FSI = '\u2068', PDI = '\u2069';

/** Cuts at `max` code points (never inside a surrogate pair) and says so with an ellipsis. */
export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cps = Array.from(s);
  return cps.length <= max ? s : cps.slice(0, max).join('') + '…';
}

/** 1. hidden and direction characters become ⟦U+XXXX⟧; 2. right-to-left text is wrapped in
 *  U+2068 and U+2069; 3. a value over 20,000 characters is cut. A rendered message is never
 *  passed through this again: the isolates of step 2 would be marked. */
export function makeGuard(reveal: Reveal | null): (v: string) => string {
  return (v) => {
    let s = typeof v === 'string' ? v : String(v);
    if (s.length > MAX_INSERT * 2) s = s.slice(0, MAX_INSERT * 2);   // bound the work before the scan
    if (reveal) s = reveal(s)[0];
    s = clip(s, MAX_INSERT);
    return RTL.test(s) ? FSI + s + PDI : s;
  };
}
