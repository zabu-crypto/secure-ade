// The window's `reveal` (src/hidden.ts) held to the core's `reveal_hidden` (memory.rs), case by
// case (A2-8). The core test `the_windows_reveal_is_held_to_the_cores` writes what the core shows
// for each case to tests/fixtures/hidden-mirror.json; after a change on the core's side, run
// cargo test before this file. The fixture is printable ASCII: the characters it is about are JSON
// escapes.
// Run: node --test tests/hidden.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const { reveal, EMOJI_BASES, HIDDEN_RANGES, KEYCAP } = await import('../src/hidden.ts');
const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/hidden-mirror.json', import.meta.url), 'utf8'));
const cps = (s) => [...s].map((c) => c.codePointAt(0).toString(16)).join(' ');
const ch = (...points) => String.fromCodePoint(...points);
const VS15 = 0xfe0e;
const VS16 = 0xfe0f;

test('the window shows every case as the core does: the same text, the same answer (A2-8)', () => {
  assert.ok(fixture.cases.length > 4000, `${fixture.cases.length} cases`);
  const differ = [];
  for (const [text, shown, found] of fixture.cases) {
    const [out, hit] = reveal(text);
    if (out !== shown || hit !== found) differ.push(`${cps(text)}: core ${JSON.stringify(shown)} ${found}, window ${JSON.stringify(out)} ${hit}`);
  }
  assert.deepEqual(differ.slice(0, 20), [], `${differ.length} cases differ`);
});

test("the cases hold every Default_Ignorable code point after a letter, by this engine's own Unicode data, each one marked", () => {
  const byText = new Map(fixture.cases.map(([text, shown, found]) => [text, { shown, found }]));
  const missing = [];
  const unmarked = [];
  for (let cp = 0; cp < 0x110000; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    if (!/^\p{Default_Ignorable_Code_Point}$/u.test(ch(cp))) continue;
    const row = byText.get('a' + ch(cp) + 'b');
    if (!row) missing.push(cp.toString(16));
    else if (!row.found || row.shown !== `a⟦U+${cp.toString(16).toUpperCase().padStart(4, '0')}⟧b`) unmarked.push(cp.toString(16));
  }
  assert.deepEqual(missing, [], 'cases the core test does not write');
  assert.deepEqual(unmarked, [], 'drawn as nothing and not marked');
  // U+FFF0-FFF8 draw as nothing (A2-2): in the table.
  assert.ok(HIDDEN_RANGES.some(([a, b]) => a <= 0xfff0 && b >= 0xfff8));
});

test('a selector is text only after a base that draws as text and takes one, or in a keycap (A2-7)', () => {
  const inTable = (cp) => EMOJI_BASES.some(([a, b]) => cp >= a && cp <= b);
  const keycapBase = (cp) => cp === 0x23 || cp === 0x2a || (cp >= 0x30 && cp <= 0x39);
  const wrong = [];
  for (let cp = 0; cp < 0x110000; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    const takes = /^\p{Basic_Emoji}$/v.test(ch(cp, VS16)) && !keycapBase(cp);
    if (takes !== inTable(cp)) wrong.push(cp.toString(16));
  }
  assert.deepEqual(wrong, [], 'EMOJI_BASES is the set of code points X with X U+FE0F in Basic_Emoji');
  for (const [a, b] of EMOJI_BASES) {
    for (const cp of [a, b]) assert.ok(!/\p{Emoji_Presentation}/u.test(ch(cp)), `${cp.toString(16)} draws as text by default`);
  }
  // What the review named: symbols that take no selector, and an emoji that is one already.
  for (const base of [0x2610, 0x2700, 0x1f000, 0x2b50, 0x1f600]) {
    assert.deepEqual(reveal(ch(base, VS16)), [ch(base) + '⟦U+FE0F⟧', true], base.toString(16));
  }
  assert.deepEqual(reveal(ch(0x2764, VS16)), [ch(0x2764, VS16), false]);
  assert.deepEqual(reveal(ch(0x2714, VS15)), [ch(0x2714, VS15), false]);
  assert.deepEqual(reveal(ch(0x31, VS16, KEYCAP)), [ch(0x31, VS16, KEYCAP), false]);
  // A lone CR is marked on both sides; the CR of a CR+LF line end is not.
  assert.deepEqual(reveal('a' + ch(0x0d) + 'b'), ['a⟦U+000D⟧b', true]);
  assert.deepEqual(reveal('a' + ch(0x0d, 0x0a) + 'b'), ['a' + ch(0x0d, 0x0a) + 'b', false]);
});

test('the fixture holds none of the characters it is about', () => {
  const raw = fs.readFileSync(new URL('./fixtures/hidden-mirror.json', import.meta.url), 'utf8');
  // Printable ASCII and the one line end: everything else is a JSON escape.
  assert.ok([...raw].every((c) => (c.codePointAt(0) >= 0x20 && c.codePointAt(0) < 0x7f) || c === '\n'), 'printable ASCII only');
});
