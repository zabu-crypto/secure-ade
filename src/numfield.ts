// What a number typed into a box means. No runtime imports, so the tests load it without a DOM.
//
// The boxes used to be <input type="number"> whose handlers coerced on every keystroke
// (`Number(v) || 0`): clearing a box to retype snapped it to a default in the middle of typing,
// and typing on gave "010" or "125". Browsers also drop full-width digits from an IME there and
// change the value under the mouse wheel. NumField (src/ui.tsx) keeps the text as typed, hands
// on every valid value at once, and settles the box when the user leaves it.

export interface NumRule {
  min: number;
  max: number;
  /** Whole numbers only. */
  integer?: boolean;
  /** One press of an arrow key. Also sets how many decimals are kept. Default 1. */
  step?: number;
}

/** Reads what a person typed: full-width digits and marks from an IME, a trailing mark while typing.
 *  `decimal` is the decimal mark of the UI language; the other of '.' and ',' is a grouping mark,
 *  and a grouped number is refused instead of guessed ("1,000" is a thousand in one language and
 *  one in another). null when the text is not one plain number. */
export function readNumber(text: string, decimal: '.' | ',' = '.'): number | null {
  const t = text.normalize('NFKC').replace(/。/g, '.').replace(/\s+/g, '');
  if (!t) return null;
  const mark = decimal === ',' ? ',' : '\\.';
  if (!new RegExp(`^[+-]?(\\d+(${mark}\\d*)?|${mark}\\d+)$`).test(t)) return null;
  const n = Number(decimal === ',' ? t.replace(',', '.') : t);
  return Number.isFinite(n) ? n : null;
}

const decimalsOf = (rule: NumRule) => {
  if (rule.integer) return 0;
  const s = String(rule.step ?? 1);
  const frac = s.includes('.') ? s.length - s.indexOf('.') - 1 : 0;
  return Math.max(2, frac);   // money is typed to the cent whatever the step
};
const tidy = (n: number, rule: NumRule) => { const k = 10 ** decimalsOf(rule); return Math.round(n * k) / k; };

export type NumCheck = { ok: true; value: number } | { ok: false; why: 'empty' | 'not-a-number' | 'low' | 'high' | 'fraction' };

/** Is the text, as it stands, a value the rule accepts? */
export function checkNumber(text: string, rule: NumRule, decimal: '.' | ',' = '.'): NumCheck {
  if (!text.trim()) return { ok: false, why: 'empty' };
  const n = readNumber(text, decimal);
  if (n == null) return { ok: false, why: 'not-a-number' };
  if (rule.integer && !Number.isInteger(n)) return { ok: false, why: 'fraction' };
  if (n < rule.min) return { ok: false, why: 'low' };
  if (n > rule.max) return { ok: false, why: 'high' };
  return { ok: true, value: tidy(n, rule) };
}

/** What the box settles on when the user leaves it: the typed number pulled into range, or the
 *  last good value when the text is not a number. An empty box gives `empty` (null where the
 *  field is optional, the last good value where it is not). */
export function settleNumber(text: string, rule: NumRule, last: number | null, empty: number | null, decimal: '.' | ',' = '.'): number | null {
  if (!text.trim()) return empty;
  const n = readNumber(text, decimal);
  if (n == null) return last;
  const v = Math.min(rule.max, Math.max(rule.min, rule.integer ? Math.round(n) : n));
  return tidy(v, rule);
}

/** One arrow-key press from `value` (from the nearer end of the range when the box is empty). */
export function stepNumber(value: number | null, dir: 1 | -1, rule: NumRule, big = false): number {
  const step = (rule.step ?? 1) * (big ? 10 : 1);
  const from = value ?? (dir > 0 ? rule.min - step : rule.min + step);
  return tidy(Math.min(rule.max, Math.max(rule.min, from + dir * step)), rule);
}

/** The value as text for the box: plain digits, never an exponent, no trailing zeros. */
export function showNumber(n: number | null, decimal: '.' | ',' = '.'): string {
  if (n == null || !Number.isFinite(n)) return '';
  const s = String(Math.round(n * 1e6) / 1e6);
  const plain = /e/i.test(s) ? n.toFixed(6).replace(/\.?0+$/, '') : s;
  return decimal === ',' ? plain.replace('.', ',') : plain;
}
