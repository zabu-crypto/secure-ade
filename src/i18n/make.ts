// The text functions of one language: what `useI18n()` hands to components (docs/i18n-spec.md §2.6).
// No React and no DOM here, so the Node tests build one directly; react.tsx adds the provider.
import { coreText, renderHost, type RenderCtx } from './core.ts';
import { makeFmt, type Fmt } from './fmt.ts';
import { formatToString, type Env } from './format.ts';
import { makeGuard, type Reveal } from './guard.ts';
import { CATALOGS, LOCALES, SOURCE } from './locales.ts';
import type { CoreText, HostMsg, LocaleId, Shown, TFn, Txt } from './types.ts';

export type I18n = {
  /** The language shown. */
  locale: LocaleId;
  /** A UI key to a string. */
  t: TFn;
  /** A descriptor to a string ('' for null). */
  tx(d: Txt | null | undefined): string;
  /** A core text to a string: a message, its code form, or a sentence of an older core. */
  msg(m: CoreText | null | undefined): string;
  /** What the agent host said. */
  host(m: HostMsg | null | undefined): string;
  /** A rejected command: a message, a string, or anything else. */
  err(e: unknown): string;
  /** A shortcut as text: key ids ('ctrl', 'enter', 'esc') through `key.<id>`, anything else as it is. */
  keys(combo: readonly string[]): string;
  /** A formatted number of a pure module (`Shown`), in this language. */
  shown(n: Shown): string;
  fmt: Fmt;
};

/** Text that is finished (rendered already): inserted without the guard. */
class Done { text: string; constructor(text: string) { this.text = text; } }
const KEY_IDS = new Set(['ctrl', 'shift', 'alt', 'enter', 'esc', 'tab', 'space']);
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export function makeI18n(locale: LocaleId, opts: { reveal?: Reveal | null; roles?: readonly { id: string; name: string }[] } = {}): I18n {
  const info = LOCALES.find((l) => l.id === locale) ?? LOCALES[0];
  const catalog = CATALOGS[info.id];
  const source = CATALOGS[SOURCE];
  /** A key's template: this language's, else the source language's, else the key (never blank). */
  const template = (key: string) => catalog.get(key) ?? source.get(key) ?? key;
  const guard = makeGuard(opts.reveal ?? null);
  const roles = new Map((opts.roles ?? []).map((r) => [r.id, r.name]));

  let env: Env;
  const fmt = makeFmt({ id: info.id, region: info.id, format: info.format }, {
    list: template('sep.list'),
    under: (amount) => formatToString(template('money.under'), { amount: new Done(amount) }, env),
  });
  env = { fmt, guard, render: (v) => (v instanceof Done ? v.text : null) };

  const ctx: RenderCtx = { catalog, fmt, sep: { list: template('sep.list') }, guard, roleName: (id) => roles.get(id) ?? id };
  const shown = (n: Shown): string => {
    switch (n.f) {
      case 'int': return fmt.int(n.v);
      case 'usd': return fmt.usd(n.v);
      case 'cap': return fmt.usdCap(n.v);
      case 'compact': return fmt.compact(n.v, n.d, n.down);
      case 'percent': return fmt.percent(n.v);
      case 'duration': return fmt.duration(n.v);
      case 'size': return fmt.size(n.v);
      default: return fmt.num(n.v);
    }
  };
  const msg = (m: unknown): string => coreText(m, ctx);
  /** Values that are themselves messages are rendered first, then inserted as finished text. */
  const prep = (params: Record<string, unknown> | undefined): Record<string, unknown> => {
    const out: Record<string, unknown> = Object.create(null);
    if (!params) return out;
    for (const [k, v] of Object.entries(params)) {
      if (!isObject(v)) out[k] = v;
      else if (typeof v.k === 'string') out[k] = new Done(render(v.k, v.p as Record<string, unknown> | undefined));
      else if (typeof v.f === 'string' && typeof v.v === 'number') out[k] = new Done(shown(v as Shown));
      else if (typeof v.code === 'string') out[k] = new Done(msg(v));
      else out[k] = v;
    }
    return out;
  };
  const render = (key: string, params?: Record<string, unknown>): string => formatToString(template(key), prep(params), env);

  return {
    locale: info.id,
    t: ((key: string, params?: Record<string, unknown>) => render(key, params)) as TFn,
    tx: (d) => (d ? render(d.k, (d as { p?: Record<string, unknown> }).p) : ''),
    msg,
    host: (m) => renderHost(m, ctx),
    err: (e) => (typeof e === 'string' || (isObject(e) && typeof e.code === 'string') ? msg(e) : guard(String(e))),
    keys: (combo) => combo.map((k) => (KEY_IDS.has(k) ? catalog.get(`key.${k}`) ?? source.get(`key.${k}`) ?? k : k)).join(' '),
    shown,
    fmt,
  };
}
