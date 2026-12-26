// The React side of the catalog (docs/i18n-spec.md §2.6): the provider and the hook.
// The only file here that imports React. Step 6 adds the stored choice with its menu, `T` for rich
// messages, `MsgText` and `Keys`; the shape of what `useI18n()` returns stays.
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { reveal } from '../api';
import { readChoice, shownLocale } from './locales.ts';
import { makeI18n, type I18n } from './make.ts';
import type { LocaleId } from './types.ts';

export type { I18n } from './make.ts';

/** The roles the app holds, so a core message can name a role by the name the user gave it.
 *  Without it a role shows its id. */
export const RoleNames = createContext<readonly { id: string; name: string }[]>([]);

const Locale = createContext<LocaleId | null>(null);

function stored(): LocaleId {
  let store: Storage | null = null;
  try { store = window.localStorage; } catch { /* storage refused */ }
  return shownLocale(readChoice(store));
}

/** `locale` fixes the language (the development gallery's `?lang=`); without it the stored
 *  `ade.locale` decides, and zh-CN when it names none of the catalogs. No language menu yet. */
export function I18nProvider({ locale, children }: { locale?: LocaleId; children: ReactNode }) {
  const id = useMemo(() => locale ?? stored(), [locale]);
  useEffect(() => { document.documentElement.lang = id; }, [id]);
  return <Locale.Provider value={id}>{children}</Locale.Provider>;
}

/** One instance per language and roles list: `t`, `msg` and the helpers are new objects only
 *  when one of the two changes, so a memo that builds text can list them in its dependencies. */
let last: { locale: LocaleId; roles: readonly { id: string; name: string }[]; i18n: I18n } | null = null;

export function useI18n(): I18n {
  const locale = useContext(Locale) ?? stored();
  const roles = useContext(RoleNames);
  return useMemo(() => {
    if (!last || last.locale !== locale || last.roles !== roles) last = { locale, roles, i18n: makeI18n(locale, { reveal, roles }) };
    return last.i18n;
  }, [locale, roles]);
}
