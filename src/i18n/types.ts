// Types of the UI catalog and of core messages (docs/i18n-spec.md §2.2, §3.3). Types only.
//
// This is the subset step 5 (task controls) needs. Step 6 extends it: lists, slots and the rich
// `T` component are its work, and so are the other three catalogs.
import type { LOCALES, Source } from './locales.ts';
import type { PARAMS } from './params.ts';

/** Derived from the list: adding a row adds a language everywhere. */
export type LocaleId = (typeof LOCALES)[number]['id'];
/** What is stored: a language, or "follow Windows" (step 6 reads Windows; until then it shows the source). */
export type Choice = LocaleId | 'auto';

/** A core message (crates/ade-core/src/msg.rs): a code and named arguments, never a sentence. */
export type MsgArg = number | string | string[] | Msg | Msg[];
export type Msg = { code: string; args?: Record<string, MsgArg> };
/** A core text as it arrives: a message, its `Display` form (`code {"name":value}`, controls-spec
 *  §3.6 T4), or a sentence a core from before the conversion wrote. */
export type CoreText = Msg | string;
/** What the agent host said, as the core let it through. Never a bare string, never a core code. */
export type HostMsg = { code: `host.${string}`; args?: Record<string, string | number> };

export type Key = keyof Source;
export type CoreKey = Extract<Key, `core.${string}` | `host.${string}`>;
export type UiKey = Exclude<Key, CoreKey>;
export type Catalog = Record<Key, string>;

/** A number a pure module hands on together with the way it is to be shown. The provider formats
 *  it (fmt.ts) at the moment of rendering, so no module without a language ever makes "$1.84".
 *  `d` and `down` are for `compact` only: fraction digits (default 1), and rounding toward zero,
 *  so a count just under a limit never reads as the limit itself. */
export type Shown = { f: 'num' | 'int' | 'usd' | 'cap' | 'compact' | 'percent' | 'duration' | 'size'; v: number; d?: number; down?: boolean };

export type ParamKind =
  | 'string'   // text the UI itself supplies: a formatted amount (or a `Shown` number), a key name
  | 'data'     // model, provider or repository text: a model id, a command. Guarded, never parsed
  | 'number'   // formatted with the language's digits; usable in plural
  | 'name'     // a short name: another key (an effort level) or the user's own name for the thing
  | 'msg';     // a whole message: a core text or a descriptor
/** A trailing `?`: the parameter may be null, and the template tests for it (`select none/other`). */
export type ParamSpec = ParamKind | `${'string' | 'data' | 'name' | 'msg'}?`;

type P = typeof PARAMS;
export type ParamKey = keyof P & UiKey;
type Val<S> =
  S extends `${infer K}?` ? Val<K> | null
  : S extends 'number' ? number
  : S extends 'name' ? Txt | string
  : S extends 'msg' ? Txt | CoreText
  : S extends 'string' ? string | Shown
  : string;
export type ParamsOf<K extends ParamKey> = { [N in keyof P[K]]: Val<P[K][N]> };
/** A descriptor: which message, with which values. Made without a language, rendered with one. */
export type Txt = { [K in UiKey]: K extends ParamKey ? { k: K; p: ParamsOf<K> } : { k: K } }[UiKey];
/** A key with parameters must be called with exactly those; a key without takes none. */
export type TFn = <K extends UiKey>(key: K, ...params: K extends ParamKey ? [ParamsOf<K>] : []) => string;
