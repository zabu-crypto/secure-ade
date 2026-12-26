// What an approval card shows of the call it asks about (docs/runtime-spec.md §8.5): every field of the input the
// core judged (the permission event's own input, not the runtime's copy), drawn by the call's class and facets, the
// neutral description the core computed through the runtime's tool map (§1.3). A file write shows the content it
// writes (and the core's diff against the file, when the core sends one), an edit the text it replaces and the text
// it puts in, a command the whole command; a call that changes several files lists each file with its own parts.
// Every key of the input lands in exactly one part: a facet's part stands for the input keys that hold its value, and
// any other key is shown as a field of its own, under its own name. A key the tool map does not list is marked
// (§1.1). Words the model wrote about its own call are labelled as the model's and never stand in for the input. A
// class the window does not know, or a call without the core's action, is drawn as `other` (§8.1), whose card shows
// every field, whatever the tool is called. Pure; no runtime imports, so Node's tests load it directly.
import type { Action, ActionClass, ActionTarget, EditFacet, Facets, TargetChange } from './api';
import type { Txt } from './i18n/types';

/** The sixteen classes of the action vocabulary (runtime-spec §1.1), in its order. The set is closed in the
 *  core; a newer core's class is one the window does not know. */
export const ACTION_CLASSES: readonly ActionClass[] = ['read', 'write', 'edit', 'run_command', 'search', 'list', 'web_fetch', 'web_search', 'spawn_agent', 'ask_user', 'plan', 'workflow', 'skill', 'app_tool', 'internal', 'other'];
/** A class as the window draws it: one it knows, else `other` (§8.1). Matched exactly, never as what every
 *  object inherits (W7). */
export const actionClass = (c: string): ActionClass => ((ACTION_CLASSES as readonly string[]).includes(c) ? (c as ActionClass) : 'other');
/** The core's action as the window keeps it (src/state.ts): its class one the window knows. */
export type KnownAction = Omit<Action, 'class'> & { class: ActionClass };
export const knownAction = (a: Action): KnownAction => ({ ...a, class: actionClass(a.class) });
/** A call's class as the window draws it: the core's, else `other` (a call the core sent no action with). */
export const classOf = (a: Pick<Action, 'class'> | null | undefined): ActionClass => (a ? actionClass(a.class) : 'other');

/** Classes whose rule reads no facet (§1.1: `plan`, `internal`), checks its own input (`app_tool`) or asks anyway
 *  (`other`): on them every key is the runtime's own, and no key is marked as one the tool map does not list
 *  (action.rs `Class::reads_facets`). */
export const UNMARKED_CLASSES: readonly ActionClass[] = ['plan', 'internal', 'app_tool', 'other'];
/** Classes that can change files (§1.1, its last column; `other` on purpose): a finished step of one refreshes
 *  the task's changes. */
export const CHANGE_CLASSES: readonly ActionClass[] = ['write', 'edit', 'run_command', 'other'];

/** Lines (or characters) a text shows before it folds behind 「展开全部」. Allow waits until every
 *  folded part has been opened: what the user approves is what they could read. */
export const FOLD_LINES = 16;
export const FOLD_CHARS = 1600;
/** Characters one part shows at most, opened. A longer value cannot be read here, so the call
 *  cannot be approved here (the core's own limits on a tool input are far below this). */
export const MAX_SHOWN_CHARS = 400_000;

/** A part's name: a catalog key, or an input key as the runtime named it (data, shown as written). */
export type PartLabel = Txt | { data: string };

export type CallPart =
  /** A file or folder the call names. */
  | { kind: 'path'; key: string; label: PartLabel; value: string; keys: string[] }
  /** Text the call carries, shown whole as plain text: a command, a file's new content, a prompt. `mark`: a key the
   *  tool map does not list (§1.1). */
  | { kind: 'text'; key: string; label: PartLabel; value: string; keys: string[]; mark?: true }
  /** An edit: the text it replaces and the text it puts in. */
  | { kind: 'edit'; key: string; label: PartLabel; before: string; after: string; keys: string[] }
  /** A diff of a write against the file as it is: the core's (sent with the permission event), or the runtime's own. */
  | { kind: 'diff'; key: string; label: PartLabel; text: string; truncated: boolean; keys: string[] }
  /** Words the model wrote about its own call: shown, labelled as the model's. */
  | { kind: 'said'; key: string; label: PartLabel; value: string; keys: string[] }
  /** Any other field; a value that is not a string as JSON. `mark`: a key the tool map does not list (§1.1). */
  | { kind: 'field'; key: string; label: PartLabel; value: string; keys: string[]; mark?: true }
  /** What the call does besides its values, said as a badge: runs in the background, deletes or moves a file. */
  | { kind: 'flag'; key: string; label: PartLabel; keys: string[] }
  /** One file of a call that changes several (§8.5): its path, how it changes and its own parts. */
  | { kind: 'target'; key: string; path: string; change: TargetChange; to: string | null; parts: CallPart[]; keys: string[] };

/** What the core sends with a permission event besides the input (GP-07, core half), and from MR.4 the
 *  call's action (runtime-spec §1.5). */
export type CallExtra = { diff?: string | null; truncated?: boolean; action?: Pick<Action, 'class' | 'facets' | 'unrecognized' | 'escapes'> | null };

const str = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2) ?? String(v));

/** A value longer than this many characters is shown as a block, not on one line beside its name. */
export const FIELD_MAX_CHARS = 120;
/** Fields the model writes to describe its call (the runtime does not act on them). */
export const SAID_KEYS: readonly string[] = ['description'];
/** Fields whose text is long by nature: shown as a block, not on one line. */
export const BLOCK_KEYS: readonly string[] = ['content', 'command', 'new_source', 'prompt', 'script', 'code', 'body', 'text', 'query', 'old_string', 'new_string'];

/** Two JSON values are the same value: the core and the runtime may write an object's keys in another order. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => sameValue(x, (b as unknown[])[i]));
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const k = (key: Txt['k'], p?: Record<string, unknown>): PartLabel => (p ? { k: key, p } : { k: key }) as PartLabel;
const plainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The parts of one call, in the order the card shows them: the parts of its class's facets, then every key of the
 *  input no facet part stands for. */
export function describeCall(input: unknown, extra: CallExtra = {}): CallPart[] {
  // an input that is not an object (the core marks it `malformed: ["input"]`) is shown whole
  if (!plainObject(input)) return [{ kind: 'text', key: '(input)', label: k('approval.raw.input'), value: str(input), keys: [] }];
  const a = extra.action ?? null;
  const cls = classOf(a);
  const f: Facets | null = a?.facets ?? null;
  const unlisted = new Set(a?.unrecognized ?? []);
  const kept = new Set([...unlisted, ...(a?.escapes ?? [])]);
  const used = new Set<string>();
  // the input key that holds a facet's value stands for it; a key the map does not list, or an escape, never does
  const take = (pred: (v: unknown) => boolean): string[] => {
    const key = Object.keys(input).find((x) => !used.has(x) && !kept.has(x) && pred(input[x]));
    if (key === undefined) return [];
    used.add(key);
    return [key];
  };
  const takeEq = (v: unknown): string[] => (v == null ? [] : take((x) => sameValue(x, v)));
  const out: CallPart[] = [];
  const text = (key: string, label: PartLabel, v: string | null | undefined) => { if (v != null) out.push({ kind: 'text', key, label, value: v, keys: takeEq(v) }); };
  const row = (key: string, label: PartLabel, v: string | number | null | undefined, kind: 'path' | 'field' = 'field') => {
    if (v != null) out.push({ kind, key, label, value: String(v), keys: takeEq(v) });
  };
  // a yes/no stands for no key: two keys may both say true, and the one that set it cannot be told from the other
  const flag = (key: string, label: PartLabel, v: boolean | null | undefined) => { if (v === true) out.push({ kind: 'flag', key, label, keys: [] }); };
  if (f) {
    switch (cls) {
      case 'read':
        (f.paths ?? []).forEach((p, i) => row(`@paths.${i}`, k('call.field.path'), p, 'path'));
        break;
      case 'list':
        row('@paths.0', k('call.field.folder'), f.paths?.[0], 'path');
        break;
      case 'write':
      case 'edit': {
        const targets = f.targets ?? [];
        if (targets.length === 1) out.push(...targetParts(targets[0], '@t0', take, extra));
        else {
          // the core's diff of several files is one file after another (approval.rs `view`): each group gets its own
          // section, and a section no target claims is shown before the groups
          const sections = typeof extra.diff === 'string' ? diffSections(extra.diff) : [];
          const claimed = targets.map((t) => sections.find((s) => !s.taken && sameFile(t.path, s.name) && (s.taken = true)));
          const last = sections[sections.length - 1];
          const own = (s: DiffSection | undefined): CallExtra => (s ? { diff: s.text, truncated: !!extra.truncated && s === last } : {});
          sections.filter((s) => !s.taken).forEach((s, i) => out.push({ kind: 'diff', key: `@diff.${i}`, label: k('call.field.diff'), text: s.text, truncated: !!extra.truncated && s === last, keys: [] }));
          targets.forEach((t, i) => {
            const parts = targetParts(t, `@t${i}`, take, own(claimed[i]), sections.length > 0);
            // the group's header says the path and how it changes: those parts are not drawn again inside it, and the
            // group stands for their keys
            const head = parts.filter((p) => p.key === `@t${i}.path` || p.key === `@t${i}.change`);
            out.push({ kind: 'target', key: `@t${i}`, path: t.path, change: t.change, to: t.to, parts: parts.filter((p) => !head.includes(p)), keys: head.flatMap((p) => p.keys) });
          });
        }
        break;
      }
      case 'run_command':
        text('@command', k('call.field.command'), f.command);
        row('@shell', k('call.field.shell'), f.shell);
        row('@timeout', k('call.field.timeout'), f.timeout_ms);
        flag('@background', k('action.background'), f.background);
        break;
      case 'search':
        row('@root', k('call.field.folder'), f.root, 'path');
        row('@name', k('call.field.pattern'), f.name_pattern);
        row('@content', k('call.field.query'), f.content_pattern);
        row('@glob', k('call.field.pattern'), f.file_glob);
        break;
      case 'web_fetch':
        row('@url', k('call.field.url'), f.url);
        break;
      case 'web_search':
        row('@query', k('call.field.query'), f.query);
        break;
      case 'spawn_agent':
        row('@kind', k('call.field.agent_kind'), f.agent_kind);
        text('@prompt', k('call.field.prompt'), f.prompt);
        flag('@background', k('action.background'), f.background);
        break;
    }
  }
  return [...out, ...rest(input, used, cls === 'other' || UNMARKED_CLASSES.includes(cls) ? new Set() : unlisted)];
}

/** One file's section of the core's diff of a call that changes several (approval.rs `view`: `--- a/<name>`,
 *  `+++ b/<name>`, its hunks), by the name its header gives; `taken` once a target claims it. */
type DiffSection = { name: string; text: string; taken: boolean };
/** The sections of a diff that holds one file after another, split where a `--- ` line is followed by a `+++ ` one.
 *  The name is the `+++` line's (`b/` taken off), or the `---` line's where the new side is /dev/null. */
export function diffSections(text: string): DiffSection[] {
  const lines = text.split('\n');
  const starts = lines.flatMap((l, i) => (l.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ') ? [i] : []));
  if (!starts.length) return [{ name: '', text, taken: false }];
  // lines before the first header (a runtime's own `diff --git` line) belong to the first section
  return starts.map((at, n) => {
    const from = n === 0 ? 0 : at;
    const body = lines.slice(from, starts[n + 1] ?? lines.length).join('\n');
    const side = (l: string) => l.slice(4).replace(/\t.*$/, '').replace(/^[ab]\//, '');
    const name = lines[at + 1].startsWith('+++ /dev/null') ? side(lines[at]) : side(lines[at + 1]);
    return { name, text: n < starts.length - 1 ? `${body}\n` : body, taken: false };
  });
}
/** A target's path and a diff's file name are the same file: the name is the path, or the path's end after a folder
 *  (the core names files relative to the worktree), slashes either way, letters in either case (Windows). */
export function sameFile(path: string, name: string): boolean {
  if (!name) return false;
  const p = path.replace(/\\/g, '/').toLowerCase(), n = name.replace(/\\/g, '/').toLowerCase();
  return p === n || p.endsWith(`/${n}`);
}

/** The parts of one file a `write` or `edit` changes (§8.5): its path, a delete or a move, the core's diff against
 *  the file, the content written, each edit, a notebook cell, the runtime's own diff (where the core sent no diff for
 *  the call: it holds the runtime's diff when there is one, `ofCall`). */
function targetParts(t: ActionTarget, at: string, take: (pred: (v: unknown) => boolean) => string[], extra: CallExtra, ofCall = false): CallPart[] {
  const takeEq = (v: unknown): string[] => (v == null ? [] : take((x) => sameValue(x, v)));
  const out: CallPart[] = [{ kind: 'path', key: `${at}.path`, label: k('call.field.path'), value: t.path, keys: takeEq(t.path) }];
  if (t.change === 'delete') out.push({ kind: 'flag', key: `${at}.change`, label: k('action.change.delete'), keys: [] });
  if (t.change === 'move') out.push({ kind: 'flag', key: `${at}.change`, label: k('action.change.move', { to: t.to ?? '' }), keys: takeEq(t.to) });
  const coreDiff = typeof extra.diff === 'string';
  if (coreDiff) out.push({ kind: 'diff', key: `${at}.diff`, label: k('call.field.diff'), text: extra.diff!, truncated: !!extra.truncated, keys: [] });
  if (t.content != null) out.push({ kind: 'text', key: `${at}.content`, label: k('call.field.content'), value: t.content, keys: takeEq(t.content) });
  const edits = t.edits ?? [];
  if (edits.length === 1) {
    const e = edits[0];
    // its "every match" stands for no key, as no yes/no does: that key stays a field of its own
    out.push({ kind: 'edit', key: `${at}.edit`, label: k(e.all ? 'call.field.edit_all' : 'call.field.edit'), before: e.old, after: e.new, keys: [...takeEq(e.old), ...takeEq(e.new)] });
  } else if (edits.length > 1) {
    // a list of edits stands for the one input key that holds exactly these edits, each with nothing more
    const list = take((x) => Array.isArray(x) && x.length === edits.length && x.every((item, i) => editItem(item, edits[i])));
    edits.forEach((e, i) => out.push({ kind: 'edit', key: `${at}.edit.${i}`, label: k('call.field.edit_n', { n: i + 1 }), before: e.old, after: e.new, keys: i === 0 ? list : [] }));
  }
  if (t.cell) {
    const c = t.cell;
    const shown = [c.id, c.kind, c.mode].filter((x): x is string => x != null);
    if (shown.length) out.push({ kind: 'field', key: `${at}.cell`, label: k('call.field.cell'), value: shown.join(' · '), keys: shown.flatMap((x) => takeEq(x)) });
    if (c.source != null) out.push({ kind: 'text', key: `${at}.cell_source`, label: k('call.field.cell_source'), value: c.source, keys: takeEq(c.source) });
  }
  // the runtime's own diff, where the core sent none for the call
  if (t.diff != null && !coreDiff && !ofCall) out.push({ kind: 'diff', key: `${at}.rdiff`, label: k('call.field.diff'), text: t.diff, truncated: false, keys: [] });
  return out;
}

/** An element of a list of edits holds exactly this edit: its old and its new text, its "every match", nothing else. */
function editItem(item: unknown, e: EditFacet): boolean {
  if (!plainObject(item)) return false;
  const vals = Object.values(item);
  return vals.includes(e.old) && vals.includes(e.new) && vals.every((v) => v === e.old || v === e.new || v === e.all);
}

/** Every key of the input no facet part stands for, under its own name. */
function rest(input: Record<string, unknown>, used: Set<string>, marked: Set<string>): CallPart[] {
  return Object.entries(input).filter(([key]) => !used.has(key)).map(([key, v]): CallPart => {
    const label: PartLabel = { data: key };
    if (SAID_KEYS.includes(key) && typeof v === 'string') return { kind: 'said', key, label: k('call.field.said'), value: v, keys: [key] };
    const value = str(v);
    const mark = marked.has(key) ? { mark: true as const } : {};
    // A number, a yes/no or null fits on one line; an object or a list is shown as JSON, whole.
    const nested = v !== null && typeof v === 'object';
    if (BLOCK_KEYS.includes(key) || nested || value.includes('\n') || value.length > FIELD_MAX_CHARS) return { kind: 'text', key, label, value, keys: [key], ...mark };
    return { kind: 'field', key, label, value, keys: [key], ...mark };
  });
}

/** The input keys the parts show: every key of the input (the tests hold this for every class). */
export const coveredKeys = (parts: readonly CallPart[]): Set<string> => new Set(parts.flatMap((p) => (p.kind === 'target' ? [...p.keys, ...coveredKeys(p.parts)] : p.keys)));

/** A part's text, for the fold and the hidden-character warning. */
export const partText = (p: CallPart): string => (p.kind === 'edit' ? `${p.before}\n${p.after}` : p.kind === 'diff' ? p.text : p.kind === 'target' ? p.path : p.kind === 'flag' ? '' : p.value);
/** The parts a card shows, the parts of each file of a call that changes several included. */
export const flatParts = (parts: readonly CallPart[]): CallPart[] => parts.flatMap((p) => (p.kind === 'target' ? [p, ...flatParts(p.parts)] : [p]));
/** Whether a part needs 「展开全部」 before it is read whole. */
export const foldable = (p: CallPart): boolean => (p.kind === 'text' || p.kind === 'said' || p.kind === 'edit' || p.kind === 'diff') && folds(partText(p));

/** The raw call, folded under 「原始调用」 (§8.5): the runtime's tool name, its input as formatted JSON, the map that
 *  classed it and, for an ACP agent, its hints. A second view of what the parts show: Allow never waits for it. */
export type RawCall = { tool: string; input: string; map: string | null; hints: string | null };
export const rawCall = (tool: string, input: unknown, map: string | null | undefined, hints: unknown): RawCall => ({
  tool, input: JSON.stringify(input, null, 2) ?? String(input), map: map ?? null, hints: hints == null ? null : JSON.stringify(hints, null, 2) ?? null,
});

/** A part's text is longer than the card shows before 「展开全部」. */
export function folds(text: string): boolean {
  if (text.length > FOLD_CHARS) return true;
  let n = 0;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) if (++n >= FOLD_LINES) return true;
  return false;
}

/** The start of a folded text: its first FOLD_LINES lines, at most FOLD_CHARS characters. */
export function foldHead(text: string): string {
  const lines = text.split('\n').slice(0, FOLD_LINES).join('\n');
  return lines.length > FOLD_CHARS ? lines.slice(0, FOLD_CHARS) : lines;
}

export const lineCount = (text: string) => text.split('\n').length;

// ---------------------------------------------------------------------------------------------- a step's target

/** Path relative to the worktree when inside it, for compact display. */
export function relPath(path: string, worktree: string) {
  if (!worktree) return path;
  const p = path.replace(/\//g, '\\');
  const w = worktree.replace(/\//g, '\\').replace(/\\+$/, '');
  return p.toLowerCase().startsWith(w.toLowerCase() + '\\') ? p.slice(w.length + 1) : path;
}

/** Classes whose target is a path: a step names it relative to the worktree. */
export const PATH_CLASSES: readonly ActionClass[] = ['read', 'write', 'edit', 'search', 'list'];
/** The app's own tools, by id (the core's app tool catalog names their input keys): what a step of each names. */
const APP_TOOL_TARGET: Readonly<Record<string, (i: Record<string, unknown>) => string>> = {
  memory_propose: (i) => String(i.text ?? ''),
  run_check: (i) => String(i.check ?? ''),
  memory_search: (i) => String(i.query ?? ''),
  view_changes: (i) => String(i.path ?? (i.since === 'stage' ? '这一步的改动' : '全部改动')),
  stage_inputs: () => '',
  submit_plan: (i) => String(i.summary ?? ''),
  submit_change: (i) => String(i.summary ?? ''),
  submit_tests: (i) => String(i.summary ?? ''),
  submit_review: (i) => String(i.summary ?? ''),
};

/** What a step row names after its label, by the call's class (runtime-spec §8.5): a plan's progress, what one of the
 *  app's own tools asks, a sub-agent's description, else the core's short target of the call (`Action::target`), a
 *  path relative to the worktree. A call without the core's action, or with no target, names its first field that is
 *  not the model's own description of the call (that says what the model claims, not what the call does); the card
 *  under a step that waits for you shows every field. */
export function stepTargetOf(a: KnownAction | null | undefined, i: Record<string, unknown>, worktree: string): string {
  if (a?.class === 'plan' && Array.isArray(a.facets?.entries)) {
    const todos = a.facets.entries as { status?: string }[];
    return `${todos.filter((x) => x?.status === 'completed' || x?.status === 'done').length}/${todos.length} 项完成`;
  }
  const id = a?.class === 'app_tool' ? a.facets?.id : null;
  const app = id && Object.hasOwn(APP_TOOL_TARGET, id) ? APP_TOOL_TARGET[id] : undefined;
  if (app) return app(i);
  if (a?.class === 'spawn_agent') return String(i.description ?? a.facets?.prompt ?? '');
  if (a?.target) return PATH_CLASSES.includes(a.class) ? relPath(a.target, worktree) : a.target;
  return String(Object.entries(i).find(([k, v]) => k !== 'description' && typeof v === 'string')?.[1] ?? '');
}
