// Reading a unified diff the way `git apply` reads it, for every view that shows what will be (or
// was) written: the decision view's patch, a task's changes, the compare view, an approval card.
//
// Hunks are followed by their line counts (`@@ -a,b +c,d @@`), so no line of a file's content is
// ever taken for a header: inside a hunk "++x" is an added line, "--x" a removed one, and "@@",
// "index ", "diff --git " are content. A file's name is matched against the list the core made
// (never the first " b/" of the header). Every line outside a hunk that is not a known header is
// shown as it is: nothing in the text is dropped unseen. Each view then holds what it drew against
// the core's own counts (`patchModel`): a file whose rows do not add up is not "shown".
//
// Node's tests load this file directly (type stripping): its one runtime import, src/hidden.ts, has
// none of its own.

import type { FileStat, PatchFileInfo, PatchFilePage } from './api';
import { reveal, revealLine } from './hidden.ts';

export type DiffLine = { kind: 'add' | 'del' | 'ctx' | 'hunk' | 'meta'; text: string; a?: number; b?: number };

/** What a file's header says about the file as a whole (git's words, kept as they are). */
export type FileHead = {
  newMode?: string; deletedMode?: string; oldMode?: string; modeTo?: string;
  /** Renamed from this path (a task's changes are read with rename detection). */
  from?: string;
  /** The core's own header for an untracked file in a task's changes. */
  untracked?: boolean;
};

export type DiffFile = {
  path: string;
  lines: DiffLine[];
  /** Added and removed rows drawn: what the views hold against the core's counts. */
  adds: number;
  dels: number;
  head: FileHead;
  /** The file's content is binary: the text has its header only (and maybe encoded data). */
  binary: boolean;
  /** Lines of encoded binary data in the text, not drawn. */
  binaryLines: number;
  /** The text ended inside one of its hunks: lines are missing. */
  cut: boolean;
  /** Its names disagree (`diff --git`, `+++ b/`, `rename to`): which file this is, is unclear. */
  odd: boolean;
};

export type ParsedDiff = {
  files: DiffFile[];
  /** Lines before the first `diff --git`: part of no file. */
  stray: string[];
};

/** The patch file shapes (runs.rs PatchView, run_patch_file) live with the other core shapes. */
export type { PatchFileInfo, PatchFilePage };

/** One view of diff text, in KB: the core cuts a task's changes and a compare's diff here, and
 *  serves a stored patch in pages of this size (changes.rs MAX_DIFF). Said in the views' sentences. */
export const VIEW_KB = 512;

// ----- what a diff pane draws at first, and what it keeps for a click --------------------------------

/** Rows a file shows at first and adds with each 「显示后面的行」: a lockfile or a generated file
 *  can have tens of thousands, and every row is part of the page. */
export const ROWS_STEP = 1500;

/** One screen of a diff row, in columns: the decision's diff pane in the default window (1280 x 720,
 *  the inspector tucked away) holds `perLine` columns of code (a character each, a wide one two) on
 *  each of `lines` lines. */
export const ROW_SCREEN = { perLine: 88, lines: 20 } as const;
/** A row longer than this many screens is drawn folded behind 「展开这一行（N 个字符）」: a whole file of
 *  minified code on one line would put what sits at its end screens below its start, where nobody
 *  reads (W10). A folded row counts as not drawn until it is opened, as rows past the first
 *  ROWS_STEP do, so Apply waits for it (decide.ts `undrawn`). */
export const ROW_FOLD_SCREENS = 2;
/** Columns a row may draw before it folds (`drawnChars`). */
export const ROW_FOLD_CHARS = ROW_SCREEN.perLine * ROW_SCREEN.lines * ROW_FOLD_SCREENS;
/** Columns a folded row shows before its 「展开这一行」: one screen. */
export const ROW_FOLD_HEAD = ROW_SCREEN.perLine * ROW_SCREEN.lines;

/** Code point ranges [first, last] a monospace pane draws two columns wide: the East Asian wide and
 *  fullwidth blocks (Hangul, CJK, Yi, the fullwidth forms), after Markus Kuhn's wcwidth table, and
 *  the emoji blocks Unicode added since. */
export const WIDE_CHARS: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f], [0x2329, 0x232a], [0x2e80, 0x303e], [0x3040, 0xa4cf], [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f], [0xff00, 0xff60], [0xffe0, 0xffe6], [0x1f300, 0x1f64f], [0x1f680, 0x1f6ff], [0x1f900, 0x1f9ff], [0x1fa70, 0x1faff],
  [0x20000, 0x2fffd], [0x30000, 0x3fffd],
];
/** The most columns one UTF-16 unit of a row draws as: a hidden character drawn as ⟦U+XXXX⟧
 *  (src/hidden.ts). A row of fewer units than ROW_FOLD_CHARS / this never folds, unmeasured. */
export const COLUMNS_PER_UNIT_MAX = 8;

/** A row's length as the view counts it: in characters (code points), never UTF-16 units. */
export const rowChars = (text: string) => [...text].length;

/** Columns of text as the pane draws it (hidden characters already marked): a wide character
 *  (WIDE_CHARS) two, any other one. */
function columns(shown: string): number {
  let n = 0;
  for (const c of shown) {
    const cp = c.codePointAt(0)!;
    n += WIDE_CHARS.some(([a, b]) => cp >= a && cp <= b) ? 2 : 1;
  }
  return n;
}

/** How many columns a row draws in the pane: its text as DiffRow draws it (revealLine: each hidden
 *  character as ⟦U+XXXX⟧, eight columns or more), a wide character two (AW4-2). */
export const drawnChars = (text: string) => columns(revealLine(text).text);

/** A row that draws more than ROW_FOLD_CHARS columns: drawn folded until it is opened. A row too short
 *  to draw that many whatever it holds (COLUMNS_PER_UNIT_MAX) is not measured at all. */
export const rowFolds = (text: string) => text.length * COLUMNS_PER_UNIT_MAX > ROW_FOLD_CHARS && drawnChars(text) > ROW_FOLD_CHARS;

/** The first characters of a row that draw within `n` columns, never cut inside a surrogate pair:
 *  what a folded row shows (AW4-2). Each character is measured alone (reveal): one whose look depends
 *  on its neighbours (a selector after its emoji, the CR of a CR+LF end) counts as its mark, so the
 *  head ends a little early, never late. */
export function drawnHead(text: string, n: number): string {
  let used = 0;
  let out = '';
  for (const c of text) {
    used += columns(reveal(c)[0]);
    if (used > n) break;
    out += c;
  }
  return out;
}

/** The rows of a file that are drawn folded, by their index in `file.lines`. */
export const foldedRows = (file: DiffFile): number[] => file.lines.flatMap((l, i) => (rowFolds(l.text) ? [i] : []));

/** The file is not drawn whole at first: past its first ROWS_STEP rows, or a row folded. It is on
 *  screen in full only once the view drew it to its last row with every folded row opened. */
export const drawnInParts = (file: DiffFile) => file.lines.length > ROWS_STEP || file.lines.some((l) => rowFolds(l.text));


const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** git's C-style quoting of a name ("a\tb", octal bytes), undone. A name that is not quoted is returned as it is. */
export function unquote(s: string): string {
  if (s.length < 2 || !s.startsWith('"') || !s.endsWith('"')) return s;
  const cps = Array.from(s.slice(1, -1));
  const enc = new TextEncoder();
  const bytes: number[] = [];
  const ESC: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };
  for (let i = 0; i < cps.length; i++) {
    const c = cps[i];
    if (c !== '\\' || i + 1 >= cps.length) { bytes.push(...enc.encode(c)); continue; }
    const n = cps[i + 1];
    const oct = cps.slice(i + 1, i + 4).join('');
    if (n in ESC) { bytes.push(ESC[n]); i++; }
    else if (/^[0-3][0-7]{2}$/.test(oct)) { bytes.push(parseInt(oct, 8)); i += 3; }
    else bytes.push(92);
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** Where a quoted name that starts `s` ends (its closing quote), or -1. */
function quoteEnd(s: string): number {
  for (let i = 1; i < s.length; i++) {
    if (s[i] === '\\') i++;
    else if (s[i] === '"') return i;
  }
  return -1;
}

/** The names a `diff --git <rest>` line can mean, most likely first. Without renames both sides
 *  name the same file, so the line divides in the middle whatever the name holds (a space, " b/");
 *  quoted names are unquoted. Prefixes: a/ and b/ (the core pins them), another letter pair, none. */
export function headerNames(rest: string): string[] {
  const out: string[] = [];
  const add = (p: string | null) => { if (p != null && p !== '' && !out.includes(p)) out.push(p); };
  const strip = (x: string, y: string) => {
    if (/^[a-z]\/./.test(x) && /^[a-z]\/./.test(y) && x.slice(2) === y.slice(2)) add(x.slice(2));
    if (x === y) add(x);
  };
  if (rest.startsWith('"')) {
    const end = quoteEnd(rest);
    if (end > 0 && rest[end + 1] === ' ') strip(unquote(rest.slice(0, end + 1)), unquote(rest.slice(end + 2)));
    return out;
  }
  if (rest.endsWith('"')) {
    // An unquoted first name and a quoted second one: the second starts at its opening quote.
    const at = rest.lastIndexOf(' "');
    if (at > 0) strip(rest.slice(0, at), unquote(rest.slice(at + 1)));
  }
  // "a/" P " b/" P: the line divides at its middle.
  if ((rest.length - 5) % 2 === 0 && rest.length > 5) {
    const n = (rest.length - 5) / 2;
    const x = rest.slice(0, 2 + n), y = rest.slice(3 + n);
    if (rest[2 + n] === ' ') {
      if (x.startsWith('a/') && y.startsWith('b/') && x.slice(2) === y.slice(2)) add(x.slice(2));
      else strip(x, y);
    }
  }
  // No prefix: P " " P.
  if ((rest.length - 1) % 2 === 0 && rest.length > 1) {
    const n = (rest.length - 1) / 2;
    if (rest[n] === ' ' && rest.slice(0, n) === rest.slice(n + 1)) add(rest.slice(0, n));
  }
  return out;
}

/** The name on a `--- ` or `+++ ` line (git adds a tab after a name that holds a space), with and
 *  without its one-letter prefix; null for /dev/null. */
type Side = { raw: string; name: string } | null;
function sideName(rest: string): Side {
  const s = unquote(rest.endsWith('\t') ? rest.slice(0, -1) : rest);
  if (s === '/dev/null') return null;
  return { raw: s, name: /^[a-z]\/./.test(s) ? s.slice(2) : s };
}

type Names = { header: string[]; raw: string; minus?: Side; plus?: Side; renameFrom?: string; renameTo?: string };

const newFile = (): DiffFile => ({ path: '', lines: [], adds: 0, dels: 0, head: {}, binary: false, binaryLines: 0, cut: false, odd: false });

/** Picks the file's name: the core's list decides among the names its lines give. */
function settle(f: DiffFile, n: Names, known: Set<string> | null) {
  const side = (x: Side | undefined) => (x ? (known?.has(x.raw) ? x.raw : x.name) : x);
  const plus = side(n.plus);
  const minus = side(n.minus);
  const candidates = [...n.header, n.renameTo, plus, plus === null ? minus : undefined].filter((x): x is string => !!x);
  const listed = known ? candidates.find((c) => known.has(c)) : undefined;
  f.path = listed ?? n.renameTo ?? plus ?? n.header[0] ?? (plus === null ? minus ?? undefined : undefined) ?? n.raw;
  if (n.renameFrom && n.renameTo) f.head.from = n.renameFrom;
  // Every name the lines give must be this one (a deletion names it on its --- line only).
  const named = [n.renameTo, plus, plus === null ? minus : undefined].filter((x): x is string => !!x);
  if (named.some((x) => x !== f.path) || (!n.renameTo && n.header.length > 0 && !n.header.includes(f.path))) f.odd = true;
}

/** Reads a unified diff (git's output) into files. `known`: the paths the core listed for it. */
export function parsePatch(text: string, known?: readonly string[]): ParsedDiff {
  const set = known ? new Set(known) : null;
  const files: DiffFile[] = [];
  const stray: string[] = [];
  let cur: DiffFile | null = null;
  let names: Names = { header: [], raw: '' };
  let inHead = false;
  let inBinary = false;
  let oldLeft = 0;
  let newLeft = 0;
  let a = 0;
  let b = 0;
  const lines = text.split('\n');
  // A text that ends with its last line's newline: what follows it is not a line.
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const close = () => { if (cur) { if (oldLeft > 0 || newLeft > 0) cur.cut = true; settle(cur, names, set); } };
  for (const line of lines) {
    if (cur && (oldLeft > 0 || newLeft > 0)) {
      // Inside a hunk the first character decides, and nothing else.
      const c = line[0];
      if (c === '+') { cur.lines.push({ kind: 'add', text: line.slice(1), b: b++ }); cur.adds++; newLeft = Math.max(0, newLeft - 1); }
      else if (c === '-') { cur.lines.push({ kind: 'del', text: line.slice(1), a: a++ }); cur.dels++; oldLeft = Math.max(0, oldLeft - 1); }
      else if (c === '\\') cur.lines.push({ kind: 'meta', text: line });
      else {
        // A space, or an empty line (an empty context line, as git apply reads it). Any other first
        // character makes a patch git apply refuses; the line is shown whole.
        cur.lines.push({ kind: 'ctx', text: c === ' ' ? line.slice(1) : line, a: a++, b: b++ });
        oldLeft = Math.max(0, oldLeft - 1);
        newLeft = Math.max(0, newLeft - 1);
      }
      continue;
    }
    if (line.startsWith('diff --git ')) {
      close();
      cur = newFile();
      files.push(cur);
      names = { header: headerNames(line.slice(11)), raw: line.slice(11) };
      inHead = true;
      inBinary = false;
      continue;
    }
    if (!cur) { if (line !== '') stray.push(line); continue; }
    if (inBinary) { cur.binaryLines++; continue; }
    const h = HUNK.exec(line);
    if (h) {
      inHead = false;
      a = Number(h[1]);
      b = Number(h[3]);
      oldLeft = h[2] == null ? 1 : Number(h[2]);
      newLeft = h[4] == null ? 1 : Number(h[4]);
      cur.lines.push({ kind: 'hunk', text: line });
      continue;
    }
    // "\ No newline at end of file" right after a hunk's last line.
    if (line.startsWith('\\')) { cur.lines.push({ kind: 'meta', text: line }); continue; }
    if (inHead) {
      const after = (p: string) => (line.startsWith(p) ? line.slice(p.length) : null);
      let v: string | null;
      if (line.startsWith('index ') || line.startsWith('similarity index ') || line.startsWith('dissimilarity index ')) continue;
      if ((v = after('--- ')) != null) { names.minus = sideName(v); continue; }
      if ((v = after('+++ ')) != null) { names.plus = sideName(v); continue; }
      if ((v = after('new file mode ')) != null) { cur.head.newMode = v; continue; }
      if ((v = after('deleted file mode ')) != null) { cur.head.deletedMode = v; continue; }
      if ((v = after('old mode ')) != null) { cur.head.oldMode = v; continue; }
      if ((v = after('new mode ')) != null) { cur.head.modeTo = v; continue; }
      if ((v = after('rename from ') ?? after('copy from ')) != null) { names.renameFrom = unquote(v); continue; }
      if ((v = after('rename to ') ?? after('copy to ')) != null) { names.renameTo = unquote(v); continue; }
      if (line === 'new file (untracked)') { cur.head.untracked = true; continue; }
      if (line.startsWith('Binary files ') && line.endsWith(' differ')) { cur.binary = true; continue; }
      if (line === 'GIT binary patch') { cur.binary = true; inBinary = true; continue; }
    }
    // An empty line outside a hunk holds nothing; anything else is shown as it is.
    if (line !== '') cur.lines.push({ kind: 'meta', text: line });
  }
  close();
  return { files, stray };
}

/** Sections that name the same file (a file that changed its type has two; pages of one file)
 *  joined into one, in order. */
export function joinFiles(parts: readonly DiffFile[]): DiffFile[] {
  const out = new Map<string, DiffFile>();
  for (const f of parts) {
    const o = out.get(f.path);
    if (!o) { out.set(f.path, { ...f, lines: [...f.lines], head: { ...f.head } }); continue; }
    o.lines.push(...f.lines);
    o.adds += f.adds;
    o.dels += f.dels;
    o.binary ||= f.binary;
    o.binaryLines += f.binaryLines;
    o.cut = f.cut;
    o.odd ||= f.odd;
    o.head = { ...f.head, ...o.head };
  }
  return [...out.values()];
}

/** The files of a diff, one entry per file. `known`: the paths the core listed for it. */
export function parseDiff(text: string, known?: readonly string[]): DiffFile[] {
  return joinFiles(parsePatch(text, known).files);
}

// ----- what a view holds, against the core's counts ----------------------------------------------

/** One file the core listed, as the view holds it.
 *  shown: whole, and its rows add up to the core's counts.
 *  unloaded: its text is not here yet; the decision view can load it (`pages` pages).
 *  cut: the core cut the text inside or before it (a task's changes past one view); not all of it is here.
 *  mismatch: its rows do not add up to the core's counts, or its name is unclear: not shown. */
export type FileView =
  | { state: 'shown'; file: DiffFile }
  | { state: 'unloaded'; pages: number; loaded: number }
  | { state: 'cut'; file?: DiffFile }
  | { state: 'mismatch'; file?: DiffFile; adds: number; dels: number; wantAdds: number; wantDels: number };

export type PatchSource = {
  /** The core's list of files, with its own counts (numstat). */
  list: readonly FileStat[];
  /** The diff text the view opened with. */
  text: string;
  /** The core cut `text` (a task's changes): a file it does not hold is cut, not missing. */
  truncated?: boolean;
  /** Decision view: which files `text` holds whole, and in how many pages the others come. */
  parts?: readonly PatchFileInfo[];
  /** Pages loaded since, per path, in order. */
  pages?: Readonly<Record<string, readonly string[]>>;
};

export type PatchModel = {
  list: readonly FileStat[];
  files: Record<string, FileView>;
  /** Sections whose name the core did not list. */
  extra: DiffFile[];
  /** Lines before the first file. */
  stray: string[];
  /** Listed files whose rows do not add up, or whose name is unclear. */
  mismatched: string[];
  /** Listed files not shown whole yet (not loaded, or cut). */
  unseen: string[];
  /** Every listed file is shown whole, adds up, and nothing else is in the text. */
  complete: boolean;
};

/** Holds every file the view draws against the core's list: what is shown whole and adds up,
 *  what still has to be loaded, and what does not match (which must stop an Apply). */
export function patchModel(src: PatchSource): PatchModel {
  const listed = src.list.map((f) => f.path);
  const parts = new Map((src.parts ?? []).map((p) => [p.path, p]));
  const known = [...new Set([...listed, ...parts.keys()])];
  const first = parsePatch(src.text, known);
  const sections = new Map(joinFiles(first.files).map((f) => [f.path, f]));
  for (const [path, pages] of Object.entries(src.pages ?? {})) {
    if (sections.has(path) || !pages.length) continue;
    const read = pages.map((t) => parsePatch(t, [path]));
    // Lines before a page's header belong to no file: they count against the view like the first text's.
    for (const r of read) first.stray.push(...r.stray);
    const joined = joinFiles(read.flatMap((r) => r.files));
    const mine = joined.find((f) => f.path === path);
    if (mine) sections.set(path, mine);
    // A page that names another file is not this file's text: it is never shown in its place.
    for (const f of joined) if (f.path !== path) first.files.push(f);
  }
  const files: Record<string, FileView> = {};
  const mismatched: string[] = [];
  const unseen: string[] = [];
  for (const l of src.list) {
    const part = parts.get(l.path);
    // The core leaves a binary file's data out of the view and says so in its list: the pane
    // says it is binary, rather than showing a header that reads as an empty change.
    const f0 = sections.get(l.path);
    const f = f0 && part?.binary && !f0.binary ? { ...f0, binary: true } : f0;
    let v: FileView;
    if (part && !part.in_diff) {
      const loaded = src.pages?.[l.path]?.length ?? 0;
      v = loaded >= part.pages && f ? judge(f, l) : { state: 'unloaded', pages: part.pages, loaded };
    } else if (!f) {
      // The core says the text holds it (or the text was not cut): a file with no rows is missing.
      v = src.truncated && !part ? { state: 'cut' } : l.additions + l.deletions === 0 && !part ? { state: 'shown', file: { ...newFile(), path: l.path } } : miss(l);
    } else if (f.cut) v = src.truncated && !part ? { state: 'cut', file: f } : judge(f, l);
    else v = judge(f, l);
    files[l.path] = v;
    if (v.state === 'mismatch') mismatched.push(l.path);
    if (v.state === 'unloaded' || v.state === 'cut') unseen.push(l.path);
  }
  const extra = joinFiles(first.files).filter((f) => !(f.path in files));
  return { list: src.list, files, extra, stray: first.stray, mismatched, unseen, complete: !mismatched.length && !unseen.length && !extra.length && !first.stray.length };
}

const miss = (l: FileStat): FileView => ({ state: 'mismatch', adds: 0, dels: 0, wantAdds: l.additions, wantDels: l.deletions });

/** A whole file: shown when its rows add up to the core's counts and its name is clear. */
function judge(f: DiffFile, l: FileStat): FileView {
  if (f.cut || f.odd || f.adds !== l.additions || f.dels !== l.deletions) {
    return { state: 'mismatch', file: f, adds: f.adds, dels: f.dels, wantAdds: l.additions, wantDels: l.deletions };
  }
  return { state: 'shown', file: f };
}

// ----- two texts as a diff (an edit an approval card shows) -------------------------------------

/** The lines of `before` and `after`: the lines both start and end with as context, the rest as
 *  removed then added. Not a minimal diff, and never one that hides a line. */
export function textDiff(before: string, after: string): DiffLine[] {
  const A = before.split('\n');
  const B = after.split('\n');
  let p = 0;
  while (p < A.length && p < B.length && A[p] === B[p]) p++;
  let s = 0;
  while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++;
  return [
    ...A.slice(0, p).map((text): DiffLine => ({ kind: 'ctx', text })),
    ...A.slice(p, A.length - s).map((text): DiffLine => ({ kind: 'del', text })),
    ...B.slice(p, B.length - s).map((text): DiffLine => ({ kind: 'add', text })),
    ...A.slice(A.length - s).map((text): DiffLine => ({ kind: 'ctx', text })),
  ];
}
