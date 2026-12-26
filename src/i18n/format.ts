// The message syntax of docs/i18n-spec.md §2.4: parameters, plural, select, formats, tags.
// No imports: the language's helpers and the guard for inserted text are handed in (`Env`).
//
//   message  = { text | arg | tag }
//   arg      = "{" name "}" | "{" name "," format "}"
//            | "{" name "," "plural" "," { pselector "{" message "}" } "}"
//            | "{" name "," "select" "," { key "{" message "}" } "}"
//   tag      = "<" name ">" message "</" name ">" | "<" name "/>"
//
// `{` and `}` are always syntax and there is no escape. Values are inserted into the parsed tree,
// never into the template text, and are never parsed: a value that holds `{x}` or `<b>` is shown
// as those characters. Nothing here throws and nothing renders blank: a missing parameter shows
// as `{name}`, an unparseable template as its raw text (both are test failures, not crashes).

export type Node =
  | { t: 'text'; v: string }
  | { t: 'arg'; name: string; format: string | null }
  | { t: 'plural'; name: string; branches: Record<string, Node[]> }
  | { t: 'select'; name: string; branches: Record<string, Node[]> }
  | { t: 'tag'; name: string; children: Node[] }
  | { t: 'hash' };

/** The formats a template may name after a parameter. */
export const FORMATS = ['int', 'money', 'cap', 'compact', 'percent', 'duration', 'size'] as const;
const PLURAL_KEYS = /^(=\d+|zero|one|two|few|many|other)$/;
const NAME = /^[a-z][a-z0-9_]*/;
const MAX_DEPTH = 3;

class Bad extends Error {}

function parseMessage(s: string, at: number, depth: number, inPlural: boolean, closing: string | null): [Node[], number] {
  const out: Node[] = [];
  let text = '';
  const flush = () => { if (text) { out.push({ t: 'text', v: text }); text = ''; } };
  let i = at;
  while (i < s.length) {
    const c = s[i];
    if (c === '}') { if (depth === 0) throw new Bad('stray }'); break; }
    if (c === '{') {
      flush();
      const [node, next] = parseArg(s, i + 1, depth, inPlural);
      out.push(node); i = next;
    } else if (c === '#' && inPlural) {
      flush(); out.push({ t: 'hash' }); i++;
    } else if (c === '<' && /[a-z/]/.test(s[i + 1] ?? '')) {
      if (s[i + 1] === '/') {
        const m = NAME.exec(s.slice(i + 2));
        if (!m || s[i + 2 + m[0].length] !== '>' || m[0] !== closing) throw new Bad('closing tag');
        flush();
        return [out, i + 2 + m[0].length + 1];
      }
      const m = NAME.exec(s.slice(i + 1))!;
      const after = i + 1 + m[0].length;
      flush();
      if (s.startsWith('/>', after)) { out.push({ t: 'tag', name: m[0], children: [] }); i = after + 2; }
      else if (s[after] === '>') {
        const [children, next] = parseMessage(s, after + 1, depth, inPlural, m[0]);
        out.push({ t: 'tag', name: m[0], children }); i = next;
      } else throw new Bad('tag');
    } else { text += c; i++; }
  }
  if (closing) throw new Bad(`<${closing}> is not closed`);
  flush();
  return [out, i];
}

const skipWs = (s: string, i: number) => { while (i < s.length && /\s/.test(s[i])) i++; return i; };

/** `inPlural`: a `#` inside a select that stands in a plural branch is still that plural's number. */
function parseArg(s: string, at: number, depth: number, inPlural: boolean): [Node, number] {
  let i = skipWs(s, at);
  const m = NAME.exec(s.slice(i));
  if (!m) throw new Bad('parameter name');
  const name = m[0];
  i = skipWs(s, i + name.length);
  if (s[i] === '}') return [{ t: 'arg', name, format: null }, i + 1];
  if (s[i] !== ',') throw new Bad('after the name');
  i = skipWs(s, i + 1);
  const w = NAME.exec(s.slice(i));
  if (!w) throw new Bad('format');
  const word = w[0];
  i = skipWs(s, i + word.length);
  if (word !== 'plural' && word !== 'select') {
    if (s[i] !== '}') throw new Bad('after the format');
    return [{ t: 'arg', name, format: word }, i + 1];
  }
  if (s[i] !== ',') throw new Bad(`after ${word}`);
  if (depth >= MAX_DEPTH) throw new Bad('nested too deep');
  i = skipWs(s, i + 1);
  const branches: Record<string, Node[]> = Object.create(null);
  while (i < s.length && s[i] !== '}') {
    const k = /^(=\d+|[a-z][a-z0-9_]*)/.exec(s.slice(i));
    if (!k) throw new Bad('selector');
    if (word === 'plural' && !PLURAL_KEYS.test(k[0])) throw new Bad(`plural selector ${k[0]}`);
    if (k[0] in branches) throw new Bad(`selector ${k[0]} twice`);
    i = skipWs(s, i + k[0].length);
    if (s[i] !== '{') throw new Bad('branch');
    const [nodes, next] = parseMessage(s, i + 1, depth + 1, inPlural || word === 'plural', null);
    if (s[next] !== '}') throw new Bad('branch is not closed');
    branches[k[0]] = nodes;
    i = skipWs(s, next + 1);
  }
  if (s[i] !== '}') throw new Bad('argument is not closed');
  if (!('other' in branches)) throw new Bad(`${word} without other`);
  return [{ t: word === 'plural' ? 'plural' : 'select', name, branches }, i + 1];
}

const cache = new Map<string, { nodes: Node[]; ok: boolean }>();

/** The parsed template. `ok` is false when it does not parse: its raw text is then the one node. */
export function parse(template: string): { nodes: Node[]; ok: boolean } {
  let hit = cache.get(template);
  if (hit) return hit;
  try {
    const [nodes, end] = parseMessage(template, 0, 0, false, null);
    if (end !== template.length) throw new Bad('trailing text');
    hit = { nodes, ok: true };
  } catch {
    hit = { nodes: [{ t: 'text', v: template }], ok: false };
  }
  if (cache.size > 4000) cache.clear();
  cache.set(template, hit);
  return hit;
}

/** What a template is made of, for the catalog tests: its parameters and how each is used, the
 *  selectors of every plural and select, the formats and the tags it names. */
export type Shape = {
  ok: boolean;
  params: Record<string, { plain: boolean; formats: string[]; plural: string[] | null; select: string[] | null }>;
  tags: string[];
};
export function shape(template: string): Shape {
  const { nodes, ok } = parse(template);
  const out: Shape = { ok, params: Object.create(null), tags: [] };
  const param = (name: string) => (out.params[name] ??= { plain: false, formats: [], plural: null, select: null });
  const walk = (list: Node[]) => {
    for (const n of list) {
      if (n.t === 'arg') { const p = param(n.name); if (n.format) { if (!p.formats.includes(n.format)) p.formats.push(n.format); } else p.plain = true; }
      else if (n.t === 'plural' || n.t === 'select') {
        const p = param(n.name);
        const keys = Object.keys(n.branches);
        if (n.t === 'plural') p.plural = [...new Set([...(p.plural ?? []), ...keys])]; else p.select = [...new Set([...(p.select ?? []), ...keys])];
        for (const k of keys) walk(n.branches[k]);
      } else if (n.t === 'tag') { if (!out.tags.includes(n.name)) out.tags.push(n.name); walk(n.children); }
    }
  };
  walk(nodes);
  return out;
}

/** The helpers a template's formats call. A subset of `Fmt` (fmt.ts), so format.ts imports nothing. */
export type FormatFmt = {
  num(n: number): string; int(n: number): string; usd(n: number): string; usdCap(n: number): string;
  compact(n: number, digits?: number, down?: boolean): string; percent(x: number): string; duration(ms: number): string; size(bytes: number): string;
  list(items: readonly string[]): string; plural(n: number): string;
};
export type Env = {
  fmt: FormatFmt;
  /** Applied to every string and every list entry at the moment it is inserted (guard.ts). */
  guard(v: string): string;
  /** A value that is neither a string, a number nor a list (a descriptor, a core message): its
   *  finished text, or null when this is not one. */
  render?(v: unknown): string | null;
};
export type Part = string | { tag: string; children: Part[] };

/** A parameter's value: an own property only, so a name such as `constructor` finds nothing. */
const valueOf = (params: Record<string, unknown>, name: string): unknown => (Object.hasOwn(params, name) ? params[name] : undefined);
const absent = (v: unknown) => v == null || v === '' || (Array.isArray(v) && v.length === 0);

function insert(v: unknown, format: string | null, name: string, env: Env): string {
  if (v === undefined) return `{${name}}`;
  if (v === null) return '';
  if (typeof v === 'number') {
    const f = env.fmt;
    switch (format) {
      case 'int': return f.int(v);
      case 'money': return f.usd(v);
      case 'cap': return f.usdCap(v);
      case 'compact': return f.compact(v);
      case 'percent': return f.percent(v);
      case 'duration': return f.duration(v);
      case 'size': return f.size(v);
      default: return f.num(v);
    }
  }
  if (typeof v === 'string') return env.guard(v);
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return env.fmt.list(v.map((x) => env.guard(x)));
  const done = env.render?.(v);
  return done != null ? done : env.guard(String(v));
}

function walkParts(nodes: Node[], params: Record<string, unknown>, env: Env, hash: number | null): Part[] {
  const out: Part[] = [];
  for (const n of nodes) {
    switch (n.t) {
      case 'text': out.push(n.v); break;
      case 'hash': out.push(hash == null ? '#' : env.fmt.num(hash)); break;
      case 'arg': out.push(insert(valueOf(params, n.name), n.format, n.name, env)); break;
      case 'plural': {
        const v = valueOf(params, n.name);
        if (typeof v !== 'number' || !Number.isFinite(v)) { out.push(insert(v, null, n.name, env)); break; }
        const branch = n.branches[`=${v}`] ?? n.branches[env.fmt.plural(v)] ?? n.branches.other;
        out.push(...walkParts(branch, params, env, v));
        break;
      }
      case 'select': {
        const v = valueOf(params, n.name);
        const branch = absent(v) && 'none' in n.branches ? n.branches.none
          : typeof v === 'string' && v in n.branches && v !== 'none' ? n.branches[v]
          : n.branches.other;
        out.push(...walkParts(branch, params, env, hash));
        break;
      }
      case 'tag': out.push({ tag: n.name, children: walkParts(n.children, params, env, hash) }); break;
    }
  }
  return out;
}

/** The message as parts: strings, and tags a rich renderer fills by name. */
export function formatToParts(template: string, params: Record<string, unknown> | undefined, env: Env): Part[] {
  return walkParts(parse(template).nodes, params ?? {}, env, null);
}

const flat = (parts: Part[]): string => parts.map((p) => (typeof p === 'string' ? p : flat(p.children))).join('');

/** The message as one string: tags are dropped, their inner text is kept. */
export function formatToString(template: string, params: Record<string, unknown> | undefined, env: Env): string {
  return flat(formatToParts(template, params, env));
}
