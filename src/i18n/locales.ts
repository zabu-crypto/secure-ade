// The languages of the UI and their catalogs (docs/i18n-spec.md §2.1).
//
// A catalog is data: one JSON object, one "key": "template" entry per line. Step 5 ships two rows
// (controls-spec §11.1); step 6 adds ja, ko and es as three more imports and three more rows, and
// the language menu, the first-run choice and the fonts per language with them.
import zhCN from './locales/zh-CN.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };
import type { Catalog, Choice, LocaleId } from './types.ts';

export type Source = typeof zhCN;
export type LocaleInfo = {
  id: string;
  /** Its own name, shown as written in every language. */
  name: string;
  /** The tag whose `Intl.DisplayNames` entry is this language's name in another language. */
  nameTag: string;
  messages: Catalog;
  /** How `Intl`'s words are set next to digits in this language (fmt.ts). */
  format: { ago: 'long' | 'short' | 'narrow'; unitGap: string | null; partGap: string };
  /** Font families that may draw this language's own script (step 6, §5.1). null: Latin script. */
  fonts: { ok: readonly string[]; poor: readonly string[]; probe: string } | null;
};

/** The languages, in menu order. Another language is one more import and one more row. */
export const LOCALES = [
  { id: 'zh-CN', name: '简体中文', nameTag: 'zh-Hans', messages: zhCN, format: { ago: 'long', unitGap: ' ', partGap: ' ' },
    fonts: { ok: ['Microsoft YaHei UI', 'Microsoft YaHei'], poor: [], probe: '简体中文' } },
  { id: 'en', name: 'English', nameTag: 'en', messages: en satisfies Catalog, format: { ago: 'long', unitGap: null, partGap: ' ' }, fonts: null },
] as const satisfies readonly LocaleInfo[];

/** The source language: what is shown until a stored choice names another row. */
export const SOURCE = 'zh-CN' satisfies LocaleId;
/** Step 6: the language for a system whose languages match no row. */
export const FALLBACK = 'en' satisfies LocaleId;
export const LOCALE_KEY = 'ade.locale';

/** Lookups go through a Map, so a key such as `constructor` is simply not there. */
export const CATALOGS = Object.fromEntries(
  LOCALES.map((l) => [l.id, new Map(Object.entries(l.messages))]),
) as unknown as Record<LocaleId, ReadonlyMap<string, string>>;

export function isLocale(x: unknown, list: readonly { id: string }[] = LOCALES): x is LocaleId {
  return typeof x === 'string' && list.some((l) => l.id === x);
}

/** Where the choice is kept (`window.localStorage`; a test passes its own). */
export type LocaleStore = { getItem(key: string): string | null };

/** What is stored (docs/i18n-spec.md §4.1): `auto`, or the id of a row; anything else, nothing
 *  stored and a store that throws read as null (never chosen). */
export function readChoice(store: LocaleStore | null | undefined, list: readonly { id: string }[] = LOCALES): Choice | null {
  let v: string | null = null;
  try { v = store?.getItem(LOCALE_KEY) ?? null; } catch { /* storage refused: as if nothing were stored */ }
  return v === 'auto' || isLocale(v, list) ? v : null;
}

/** The language step 5 shows for a choice: the chosen row; the source when nothing is chosen, and
 *  for `auto` (step 6 asks Windows there; this step has no first run and no detection). */
export const shownLocale = (c: Choice | null): LocaleId => (c && c !== 'auto' ? c : SOURCE);
