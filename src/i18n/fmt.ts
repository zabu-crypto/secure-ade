// Numbers, money and time spans as the language shown writes them (docs/i18n-spec.md §2.5).
// No imports. This is the subset step 5 calls; step 6 adds dates, relative time and names.
//
// Words come from the language (`id`), digits from the region (`region`, the same tag unless
// Windows names a region of that language). Every helper is total: a value that is not a finite
// number gives "—", and nothing here throws.

export type FmtSpec = {
  id: string;
  region: string;
  /** How `Intl`'s words are set next to digits: the gap between a number and its unit word
   *  (null: what `Intl` puts there) and between the parts of a duration. */
  format: { ago: 'long' | 'short' | 'narrow'; unitGap: string | null; partGap: string };
};
/** Catalog text the helpers need (`sep.list`, `money.under`); the helpers import nothing. */
export type FmtText = { list: string; under(amount: string): string };

export type Fmt = {
  /** Grouped number; at most `frac` fraction digits (default 3, as `Intl` does). */
  num(n: number, frac?: number): string;
  /** Integer without grouping. */
  int(n: number): string;
  /** An amount spent. USD, narrow symbol. Under half a cent (and not 0): "under $0.01".
   *  Under 1: three fraction digits when the third is not 0, else two. From 1: two. */
  usd(n: number): string;
  /** A limit the user set: 0 to 2 fraction digits ("$6", "$1.5"). */
  usdCap(n: number): string;
  /** Bytes, 1024-based, with the fixed symbols B, KB, MB after a no-break space. */
  size(bytes: number): string;
  /** Coarse: seconds under 60 s, minutes under 60 min (rounded), hours and minutes above. */
  duration(ms: number): string;
  /** Precise: milliseconds under 1 s, one fraction digit of seconds under 60 s, minutes and seconds above. */
  elapsed(ms: number): string;
  /** A count read at a glance, such as tokens: compact notation, at most one fraction digit
   *  (`digits` more where a reading must be finer). `down`: rounded toward zero, so 1,999,999 of a
   *  2,000,000 limit never reads as the limit. The exact number goes into the tooltip with `num`. */
  compact(n: number, digits?: number, down?: boolean): string;
  /** A share from 0 to 1, without fraction digits. */
  percent(x: number): string;
  /** Ids and paths: joined with the catalog's `sep.list`. No "and". */
  list(items: readonly string[]): string;
  /** The plural category of `n` in the language shown. */
  plural(n: number): Intl.LDMLPluralRule;
};

const DASH = '—';
const NBSP = '\u00a0';
type Unit = 'millisecond' | 'second' | 'minute' | 'hour';

export function makeFmt(spec: FmtSpec, text: FmtText): Fmt {
  const { id, region } = spec;
  const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
  const grouped = new Map<number, Intl.NumberFormat>();
  const num = (n: number, frac = 3) => {
    if (!fin(n)) return DASH;
    let f = grouped.get(frac);
    if (!f) { f = new Intl.NumberFormat(region, { maximumFractionDigits: frac }); grouped.set(frac, f); }
    return f.format(n);
  };
  const plain = new Intl.NumberFormat(region, { useGrouping: false, maximumFractionDigits: 0 });
  const money = (min: number, max: number) => new Intl.NumberFormat(region, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: min, maximumFractionDigits: max });
  const usd2 = money(2, 2), usd3 = money(3, 3), cap = money(0, 2);
  const compacts = new Map<string, Intl.NumberFormat>();
  const compact = (n: number, digits = 1, down = false) => {
    if (!fin(n)) return DASH;
    const d = Math.max(0, Math.min(3, Math.floor(digits)));
    const k = `${d}${down ? 'd' : ''}`;
    let f = compacts.get(k);
    if (!f) { f = new Intl.NumberFormat(id, { notation: 'compact', maximumFractionDigits: d, roundingMode: down ? 'trunc' : 'halfExpand' }); compacts.set(k, f); }
    return f.format(n);
  };
  const percentF = new Intl.NumberFormat(region, { style: 'percent', maximumFractionDigits: 0 });
  const rules = new Intl.PluralRules(id);
  const units = new Map<Unit, Intl.NumberFormat>();
  /** A number and its unit word: the word and its side from the language, the digits from the region. */
  const unit = (n: number, u: Unit, frac = 0) => {
    let f = units.get(u);
    if (!f) { f = new Intl.NumberFormat(id, { style: 'unit', unit: u, unitDisplay: 'short' }); units.set(u, f); }
    const parts = f.formatToParts(n);
    const word = parts.filter((p) => p.type === 'unit').map((p) => p.value).join('');
    const lit = parts.find((p) => p.type === 'literal')?.value ?? '';
    const gap = spec.format.unitGap ?? lit;
    const wordFirst = parts.findIndex((p) => p.type === 'unit') < parts.findIndex((p) => p.type === 'integer');
    const digits = num(n, frac);
    return wordFirst ? word + gap + digits : digits + gap + word;
  };
  const join = (parts: string[]) => parts.join(spec.format.partGap);

  const usd = (n: number): string => {
    if (!fin(n)) return DASH;
    const a = Math.abs(n);
    if (a !== 0 && a < 0.005) return text.under(usd2.format(0.01));
    if (a < 1 && Math.round(a * 1000) % 10 !== 0) return usd3.format(n);
    return usd2.format(n);
  };

  return {
    num,
    int: (n) => (fin(n) ? plain.format(n) : DASH),
    usd,
    usdCap: (n) => (fin(n) ? cap.format(n) : DASH),
    size: (bytes) => {
      if (!fin(bytes) || bytes < 0) return DASH;
      if (bytes < 1024) return num(bytes, 0) + NBSP + 'B';
      if (bytes < 1024 * 1024) return num(bytes / 1024, 1) + NBSP + 'KB';
      return num(bytes / (1024 * 1024), 1) + NBSP + 'MB';
    },
    duration: (ms) => {
      if (!fin(ms) || ms < 0) return DASH;
      const s = Math.round(ms / 1000);
      if (s < 60) return unit(s, 'second');
      const m = Math.round(s / 60);
      if (m < 60) return unit(m, 'minute');
      const h = Math.floor(m / 60), rest = m % 60;
      return rest ? join([unit(h, 'hour'), unit(rest, 'minute')]) : unit(h, 'hour');
    },
    elapsed: (ms) => {
      if (!fin(ms) || ms < 0) return DASH;
      if (ms < 1000) return unit(Math.round(ms), 'millisecond');
      if (ms < 60_000) return unit(Math.round(ms / 100) / 10, 'second', 1);
      const s = Math.round(ms / 1000);
      return join([unit(Math.floor(s / 60), 'minute'), unit(s % 60, 'second')]);
    },
    compact,
    percent: (x) => (fin(x) ? percentF.format(x) : DASH),
    list: (items) => items.map((x) => (typeof x === 'string' ? x : String(x))).join(text.list),
    plural: (n) => rules.select(n),
  };
}
