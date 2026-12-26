// Form inputs: what a typed number means (src/numfield.ts, no runtime imports, loaded with Node's
// built-in type stripping), and three rules the source keeps so that the defects they came from
// do not return:
//
//   1. no <input type="number">: its handlers coerced on every keystroke, and the browser drops
//      full-width digits and changes the value under the mouse wheel. Use NumField (src/ui.tsx).
//   2. a key handler that acts on Enter, Space or Escape first asks whether an input method is
//      composing: choosing a Chinese, Japanese or Korean candidate must not submit or close.
//   3. a control inside a sized field fills the field: its own default width (about 186 px for
//      an <input>) stays out of the sizing, so it cannot push out of the field over its neighbour.
//
// node --test tests/ui-forms.test.mjs        (or: npm test)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkNumber, readNumber, settleNumber, showNumber, stepNumber } from '../src/numfield.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const sources = () => fs.readdirSync(SRC, { recursive: true })
  .filter((f) => /\.tsx?$/.test(f) && !/^dev[\\/]/.test(f))
  .map((f) => ({ file: f.replace(/\\/g, '/'), text: fs.readFileSync(path.join(SRC, f), 'utf8') }));

const USD = { min: 0.1, max: 1000, step: 0.5 };
const TURNS = { min: 1, max: 1000, integer: true, step: 5 };

test('a typed number is read as a person means it', () => {
  assert.equal(readNumber('2'), 2);
  assert.equal(readNumber(' 2.50 '), 2.5);
  assert.equal(readNumber('.5'), 0.5);
  assert.equal(readNumber('3.'), 3, 'a trailing mark while typing');
  assert.equal(readNumber('４０'), 40, 'full-width digits from an input method');
  assert.equal(readNumber('２．５'), 2.5, 'full-width decimal point');
  assert.equal(readNumber('2。5'), 2.5, 'the ideographic full stop a Chinese input method gives for "."');
  assert.equal(readNumber('-1'), -1);
  for (const bad of ['', '  ', 'abc', '1e3', '2..5', '1 000 000x', '--2', '$5', '2,5,1']) assert.equal(readNumber(bad), null, JSON.stringify(bad));
});

test('a grouped number is refused, not guessed; the decimal mark follows the UI language', () => {
  assert.equal(readNumber('1,000'), null, 'a thousand in one language, one in another');
  assert.equal(readNumber('2,5'), null);
  assert.equal(readNumber('2,5', ','), 2.5);
  assert.equal(readNumber('2，5', ','), 2.5, 'full-width comma');
  assert.equal(readNumber('1.000', ','), null);
  assert.equal(showNumber(2.5, ','), '2,5');
});

test('the text is checked against the rule without changing it', () => {
  assert.deepEqual(checkNumber('2', USD), { ok: true, value: 2 });
  assert.deepEqual(checkNumber('', USD), { ok: false, why: 'empty' });
  assert.deepEqual(checkNumber('0', USD), { ok: false, why: 'low' });
  assert.deepEqual(checkNumber('5000', USD), { ok: false, why: 'high' });
  assert.deepEqual(checkNumber('x', USD), { ok: false, why: 'not-a-number' });
  assert.deepEqual(checkNumber('2.5', TURNS), { ok: false, why: 'fraction' });
  assert.deepEqual(checkNumber('0.333333', USD), { ok: true, value: 0.33 }, 'money keeps cents');
});

test('typing towards a value never hands on a wrong one (the old boxes snapped to a default mid-edit)', () => {
  // The user clears "40" and types "125": every intermediate text is either valid as typed or not handed on.
  const seen = [];
  for (const t of ['4', '', '1', '12', '125']) { const c = checkNumber(t, TURNS); if (c.ok) seen.push(c.value); }
  assert.deepEqual(seen, [4, 1, 12, 125]);
  // "0" on the way to "0.5" is not a value, and nothing is coerced
  assert.equal(checkNumber('0', USD).ok, false);
  assert.equal(checkNumber('0.', USD).ok, false);
  assert.deepEqual(checkNumber('0.5', USD), { ok: true, value: 0.5 });
});

test('leaving the box settles it: into range, or back to the last good value', () => {
  assert.equal(settleNumber('5000', USD, 2, 2), 1000);
  assert.equal(settleNumber('0', USD, 2, 2), 0.1);
  assert.equal(settleNumber('abc', USD, 2, 2), 2);
  assert.equal(settleNumber('', USD, 2, 2), 2, 'a required box keeps its last value');
  assert.equal(settleNumber('', USD, 2, null), null, 'an optional box becomes "none"');
  assert.equal(settleNumber('7.6', TURNS, 40, 40), 8, 'whole numbers round');
  assert.equal(settleNumber('0.4', TURNS, 40, 40), 1, 'and stay in range after rounding');
  assert.equal(settleNumber('2.555', USD, 2, 2), 2.56);
});

test('arrow keys step inside the range', () => {
  assert.equal(stepNumber(2, 1, USD), 2.5);
  assert.equal(stepNumber(2, -1, USD), 1.5);
  assert.equal(stepNumber(0.3, -1, USD), 0.1);
  assert.equal(stepNumber(999.9, 1, USD), 1000);
  assert.equal(stepNumber(40, 1, TURNS, true), 90, 'Shift is ten steps');
  assert.equal(stepNumber(null, 1, { min: 0.5, max: 50, step: 0.5 }), 0.5, 'from an empty box, up starts at the minimum');
});

test('the value is shown as plain digits', () => {
  assert.equal(showNumber(2), '2');
  assert.equal(showNumber(2.5), '2.5');
  assert.equal(showNumber(0.1 + 0.2), '0.3');
  assert.equal(showNumber(null), '');
  assert.equal(showNumber(0.0000001), '0', 'never an exponent');
});

test('rule 1: no <input type="number"> in the UI', () => {
  const hits = [];
  for (const { file, text } of sources()) if (file.endsWith('.tsx')) text.split('\n').forEach((l, i) => { if (/type=["']number["']/.test(l)) hits.push(`${file}:${i + 1}`); });
  assert.deepEqual(hits, [], 'use NumField from src/ui.tsx');
});

test('rule 2: handlers that act on Enter, Space or Escape ask about the input method first', () => {
  const hits = [];
  for (const { file, text } of sources()) {
    const lines = text.split('\n');
    lines.forEach((l, i) => {
      if (!/\.key === '(Enter|Escape| )'/.test(l)) return;
      // the guard is on the line, or at the top of the same handler a few lines up
      const around = lines.slice(Math.max(0, i - 6), i + 1).join('\n');
      if (!/composing\(|isComposing|no-ime:/.test(around)) hits.push(`${file}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, [], 'call composing(e) from src/ui.tsx (or mark a handler that is not on a text field with "no-ime: <why>")');
});

test('rule 3: controls in a labelled row fill their field and cannot outgrow it', () => {
  const css = fs.readFileSync(path.join(SRC, 'styles.css'), 'utf8');
  const rule = (start) => { const l = css.split('\n').find((x) => x.startsWith(start)); assert.ok(l, `rule ${start}`); return l; };
  const control = rule('.cp-row input, .cp-row select {');
  assert.match(control, /width:\s*0\b/);
  assert.match(control, /min-width:\s*100%/);
  const field = rule('.cp-row label {');
  assert.match(field, /grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.doesNotMatch(field, /(^|[;{\s])width:\s*\d+px/, 'a fixed field width cannot hold a longer label in another language');
  assert.match(rule('.cp-row {'), /flex-wrap:\s*wrap/);
});
