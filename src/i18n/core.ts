// Core and host messages: a code with arguments, rendered from the catalog (docs/i18n-spec.md §3.3,
// docs/controls-spec.md §3.6 T4). Loaded by Node tests: runtime imports carry their extension.
//
// All of these take `unknown` and never throw: what arrives over the wire is not what the types
// promise. An unknown code is never blank and never mistaken for a sentence of the product.
import { isControlOp } from '../controls.ts';
import { formatToString, type Env, type FormatFmt } from './format.ts';
import { clip } from './guard.ts';

export type RenderCtx = {
  catalog: ReadonlyMap<string, string>;
  fmt: FormatFmt;
  /** The catalog's separators (`sep.list`): how a list of finished names is joined. */
  sep: { list: string };
  /** Applied to every inserted string (guard.ts). Without one, values are only cut to length.
   *  (i18n-spec §3.3 has no such field: there the guard is fixed; here `reveal` is handed in.) */
  guard?: (v: string) => string;
  /** The name of a role id (the arguments `role` and `roles`); without it the id is shown. */
  roleName?: (id: string) => string;
  /** The name of a stage kind (the arguments `stage` and `stages`). */
  stageName?: (kind: string) => string;
};

/** Text that is finished: rendered from the catalog already, so it is inserted without the guard. */
class Done { text: string; constructor(text: string) { this.text = text; } }
const EFFORT_IDS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
const plainGuard = (v: string) => clip(v, 20_000);

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isMsg = (x: unknown): x is { code: string; args?: Record<string, unknown> } =>
  isObject(x) && typeof x.code === 'string' && (x.args === undefined || x.args === null || isObject(x.args));

const envOf = (ctx: RenderCtx): Env => ({
  fmt: ctx.fmt,
  guard: ctx.guard ?? plainGuard,
  render: (v) => (v instanceof Done ? v.text : null),
});

/** Arguments with a fixed meaning are ids the UI names (i18n-spec §3.2): a role, a stage, an
 *  effort level, a control's change. Everything else is shown as sent, guarded when it is inserted. */
function named(name: string, v: string, ctx: RenderCtx): unknown {
  if (name === 'role' || name === 'roles') return ctx.roleName ? ctx.roleName(v) : v;
  if (name === 'stage' || name === 'stages') return ctx.stageName ? ctx.stageName(v) : v;
  if (name === 'effort' || name === 'cap') {
    const t = EFFORT_IDS.has(v) ? ctx.catalog.get(`effort.${v}.name`) : undefined;
    return t === undefined ? v : new Done(t);
  }
  // the change in flight that holds a task's control lane (task.ctl.busy): named, so the reason says what waits
  if (name === 'op') {
    const t = isControlOp(v) ? ctx.catalog.get(`ctl.op.${v}`) : undefined;
    return t === undefined ? v : new Done(t);
  }
  return v;
}

function prepare(args: Record<string, unknown> | null | undefined, ctx: RenderCtx, depth: number): Record<string, unknown> {
  const out: Record<string, unknown> = Object.create(null);
  if (!args) return out;
  for (const [k, v] of Object.entries(args)) {
    if (typeof v === 'number' || v === null) out[k] = v;
    else if (typeof v === 'string') out[k] = named(k, v, ctx);
    else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) {
      const names = v.map((x) => named(k, x as string, ctx));
      // a list of finished names is finished text; a list of plain values stays a list (guarded per entry)
      out[k] = names.some((n) => n instanceof Done) ? new Done(names.map((n) => (n instanceof Done ? n.text : (ctx.guard ?? plainGuard)(String(n)))).join(ctx.sep.list)) : names;
    } else if (Array.isArray(v)) out[k] = new Done(v.map((x) => renderMsg(x, ctx, depth + 1)).join('\n'));
    else if (isMsg(v)) out[k] = new Done(renderMsg(v, ctx, depth + 1));
    else out[k] = new Done(fallbackText(v, depth + 1, ctx.guard));
  }
  return out;
}

/** A core message to text. null → ''. A string → itself, guarded (a sentence stored before the
 *  conversion). A message whose code has a `core.<code>` key → that template. Anything else, an
 *  unknown code and nesting deeper than 4 → `fallbackText`. */
export function renderMsg(x: unknown, ctx: RenderCtx, depth = 0): string {
  if (x === null || x === undefined) return '';
  if (typeof x === 'string') return (ctx.guard ?? plainGuard)(x);
  if (!isMsg(x) || depth > 4) return fallbackText(x, depth, ctx.guard);
  const template = x.code.startsWith('host.') ? undefined : ctx.catalog.get(`core.${x.code}`);
  if (template === undefined) return fallbackText(x, depth, ctx.guard);
  return formatToString(template, prepare(x.args, ctx, depth), envOf(ctx));
}

/** What the agent host said: only an object whose code starts with `host.` and has a key is
 *  rendered, with its string and number arguments; anything else, a bare string included, is
 *  shown through `fallbackText`. */
export function renderHost(x: unknown, ctx: RenderCtx): string {
  if (x === null || x === undefined) return '';
  if (!isMsg(x) || !x.code.startsWith('host.')) return fallbackText(x, 0, ctx.guard);
  const template = ctx.catalog.get(x.code);
  if (template === undefined) return fallbackText(x, 0, ctx.guard);
  const args: Record<string, unknown> = Object.create(null);
  for (const [k, v] of Object.entries(x.args ?? {})) if (typeof v === 'string' || typeof v === 'number') args[k] = v;
  return formatToString(template, args, envOf(ctx));
}

/** The language-free form of anything: for a message, its code and then `(name: value, …)`;
 *  for anything else `String(x)`. Strings are cut at 300 characters, lists at ten entries, the
 *  whole at 2,000. `guard` is applied to every string in it. */
export function fallbackText(x: unknown, depth = 0, guard: (v: string) => string = (v) => v): string {
  const short = (s: string) => guard(clip(s, 300));
  const one = (v: unknown, d: number): string => {
    if (typeof v === 'string') return short(v);
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (Array.isArray(v)) return v.slice(0, 10).map((e) => one(e, d + 1)).join(', ') + (v.length > 10 ? ', …' : '');
    if (isMsg(v)) {
      if (d > 4) return short(v.code) || '?';
      const args = Object.entries(v.args ?? {});
      return (short(v.code) || '?') + (args.length ? ` (${args.map(([k, a]) => `${short(k)}: ${one(a, d + 1)}`).join(', ')})` : '');
    }
    if (v === null || v === undefined) return '';
    let s: string;
    try { s = JSON.stringify(v) ?? String(v); } catch { s = String(v); }
    return short(s);
  };
  return clip(one(x, depth), 2000);
}

/** Core codes one of whose arguments is the agent process's own text (controls-spec §4.15: the
 *  host's error, cut and cleaned by the core, but its words). That argument is never rendered in
 *  the core's voice: `splitHostText` takes it out, and the component shows it in the agent's style
 *  under the label `task.cc_notice.label`. Every other `detail` of Appendix A comes from the core
 *  itself (`task.start.job`: the operating system's error). */
export const HOST_TEXT_ARGS: ReadonlyMap<string, string> = new Map([
  ['task.ctl.failed', 'detail'],
  ['task.ctl.interrupt_failed', 'detail'],
]);

/** A core text whose code carries host text, split in two: `msg` is the message with that
 *  argument set to null (its template's sentence without the host's words, or its `none`
 *  branch), `host` the host's words (null when there are none). Any other text is returned as
 *  it is, with `host` null. Both shapes are read: a message and its code form. */
export function splitHostText(x: unknown): { msg: unknown; host: string | null } {
  const m = typeof x === 'string' ? parseCoreText(x) : isMsg(x) ? x : null;
  const name = m ? HOST_TEXT_ARGS.get(m.code) : undefined;
  if (!m || name === undefined) return { msg: x, host: null };
  const args: Record<string, unknown> = { ...(isObject(m.args) ? m.args : {}) };
  const v = Object.hasOwn(args, name) ? args[name] : undefined;
  args[name] = null;
  const host = typeof v === 'string' ? (v.trim() ? v : null) : v == null ? null : fallbackText(v);
  return { msg: { code: m.code, args }, host };
}

/** The `Display` form of a core message: `code`, or `code {"name":value,…}`. */
const CODE_FORM = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,3}( \{.*\})?$/;

/** Reads a string in code form back into a message. null when it is not one. */
export function parseCoreText(s: string): { code: string; args?: Record<string, unknown> } | null {
  if (typeof s !== 'string' || s.length > 40_000 || !CODE_FORM.test(s)) return null;
  const sp = s.indexOf(' ');
  if (sp < 0) return { code: s };
  try {
    const args: unknown = JSON.parse(s.slice(sp + 1));
    return isObject(args) ? { code: s.slice(0, sp), args } : null;
  } catch { return null; }
}

/** The code of a core text in either shape (a message, or its code form); null for anything else. */
export function codeOf(x: unknown): string | null {
  if (isMsg(x)) return x.code;
  return typeof x === 'string' ? parseCoreText(x)?.code ?? null : null;
}

/** Any core text, whatever its shape (controls-spec §3.6 T4): a message is rendered; a string in
 *  code form whose code has a key is parsed and rendered from the catalog; every other string is
 *  shown as it is (the sentences a core from before the conversion writes). */
export function coreText(x: unknown, ctx: RenderCtx): string {
  if (typeof x === 'string') {
    const m = parseCoreText(x);
    if (m && !m.code.startsWith('host.') && ctx.catalog.has(`core.${m.code}`)) return renderMsg(m, ctx);
    return (ctx.guard ?? plainGuard)(x);
  }
  return renderMsg(x, ctx);
}
