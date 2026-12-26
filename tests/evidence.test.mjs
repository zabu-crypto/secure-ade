// Step 6, evidence over claims: the window's pure helpers (src/evidence.ts), the catalogs against the spec's appendices
// (docs/anti-laziness-spec.md Appendices A and B), and the rules the components keep (src/views/Evidence.tsx,
// src/evidence.css). Node loads the TypeScript directly with its built-in type stripping; no framework, no DOM.
//
// Tests assert keys, descriptors and tones; a sentence is compared only where the catalog itself is under test.
//
// node --test tests/evidence.test.mjs        (or: npm test)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as E from '../src/evidence.ts';
import { formatToString, shape } from '../src/i18n/format.ts';
import { CATALOGS, LOCALES } from '../src/i18n/locales.ts';
import { makeI18n } from '../src/i18n/make.ts';
import { PARAMS } from '../src/i18n/params.ts';
import { reveal } from '../src/hidden.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
const IDS = LOCALES.map((l) => l.id);
/** Chinese templates keep a number and its measure word together with U+00A0; compared as spaces. */
const RLO = String.fromCharCode(0x202e), NBSP = String.fromCharCode(0xa0);
const sp = (x) => x.split(NBSP).join(' ');
/** A Chinese character (the CJK block), for the sentences that must hold none in English. */
const HAN = new RegExp(`[${String.fromCharCode(0x4e00)}-${String.fromCharCode(0x9fff)}]`);
const has = (k) => IDS.every((id) => CATALOGS[id].has(k));

// ------------------------------------------------------------------ fixtures

const TREE = 'a41c9e07d2b85f13c6e0a9d4b7f2e815c3a06b29';
const fact = (id, o = {}) => ({
  id, kind: 'unit', lane: 'gate', ok: true, timed_out: false, ms: 4120, inconclusive: false, flaky: false, fresh: true, tree: TREE, baseline: 'passed',
  baseline_failed: null, passed_in_task: false, item: false, counts: null, not_run: null, record: null, ...o,
});
const hit = (o) => ({ id: `${o.rule}:${o.line ?? 1}`, n: 0, by_agent: true, intended: null, excerpt: '', path: 'src/a.ts', line: 1, ...o });
const v = (o = {}) => ({
  turn: 1, stop: 1, at_ms: 1000, decision: 'allow', state: 'passed', gaps: 0, attention: 0, pushes: 0, cap: 2, released: false, skipped: false, tree: TREE,
  checks: [fact('test'), fact('typecheck', { kind: 'types' })], hits: [], scan: 'done', snapshot_ms: 200, edit_errors: [], refused: [], shell_errors: 0, text_tool_call: false,
  tests_changed: [], claims: [], cites: [], mentioned_unchanged: [], changed_unmentioned: [], blocked: null, declared: null, scaffold: false, after_compaction: false,
  foreign: [], partial_record: false, inherited: null, after_push: false, cut: false, user_rejected: false, spent_after_first_usd: null, level: 'standard', reason: null, ...o,
});
const STUB = hit({ rule: 'stub.not_implemented', kind: 'stub', mode: 'block', path: 'src/add.js', line: 3, excerpt: "throw new Error('not implemented')" });
// as the app's provider makes them: a value's hidden characters are shown as ⟦U+…⟧
const zh = makeI18n('zh-CN', { reveal }), en = makeI18n('en', { reveal });
const words = (i, w) => ('generic' in w ? w.generic : i.tx(w));

// ------------------------------------------------------------------ the catalogs against the spec

/** docs/anti-laziness-spec.md's Appendix A (codes, as `core.<code>`) and Appendix B (UI keys), with their parameters and texts. */
function appendices() {
  const md = read('docs/anti-laziness-spec.md');
  const a = md.indexOf('## Appendix A.'), h = md.indexOf('Host codes (', a), b = md.indexOf('## Appendix B.'), e = md.indexOf('## Review and changes');
  assert.ok(a > 0 && h > a && b > h && e > b, 'the appendices are where they were');
  const rows = (text) => text.split('\n').filter((l) => /^\| `/.test(l)).map((l) => l.replace(/^\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim()));
  const key = (cell) => cell.match(/^`([^`]+)`/)[1];
  const out = [];
  for (const r of rows(md.slice(a, h))) out.push({ key: `core.${key(r[0])}`, params: [...r[1].matchAll(/`([a-z_0-9]+):/g)].map((m) => m[1]), args: Object.fromEntries([...r[1].matchAll(/`([a-z_0-9]+): ([a-z]+)\??`/g)].map((m) => [m[1], m[2]])), zh: r[2], en: r[3] });
  for (const r of rows(md.slice(b, e))) out.push({ key: key(r[0]), params: [...r[1].matchAll(/`([a-z_0-9]+)`/g)].map((m) => m[1]), zh: r[2], en: r[3] });
  return out;
}
/** English cells corrected on purpose: the appendix said "1 lines", "1 stops", "1 items" for a count of one. Each now has
 *  a plural; for every other count it renders what the appendix's own template renders. Chinese is unchanged. */
const CORRECTED = {
  'ev.kind.removed_lines': { n: 'n' }, 'ev.level.cost': { n: 'n' }, 'ev.rel.chip': { n: 'n' }, 'ev.run.cause.evidence': { n: 'gaps' },
  'ev.run.status.partial': { n: 'n' }, 'ev.issue.declared_open': { n: 'n' }, 'ev.issue.needs_listed': { n: 'n' }, 'ev.issue.addressed_unchanged': { n: 'n' },
};
const SAMPLE = { number: 3, string: '12.3', data: 'src/a.ts', name: 'Name' };

test('catalogs_have_this_steps_keys: Appendices A and B in both languages, with their texts, the same parameters, and PARAMS', () => {
  const spec = appendices();
  assert.equal(spec.filter((r) => r.key.startsWith('core.')).length, 12, 'Appendix A');
  assert.ok(spec.length >= 250, `the appendices were read (${spec.length} rows)`);
  assert.equal(new Set(spec.map((r) => r.key)).size, spec.length, 'no key twice');
  for (const r of spec) {
    assert.ok(has(r.key), `${r.key} is in both catalogs`);
    assert.equal(sp(CATALOGS['zh-CN'].get(r.key)), r.zh, `zh-CN ${r.key}`);
    if (!CORRECTED[r.key]) assert.equal(CATALOGS.en.get(r.key), r.en, `en ${r.key}`);
    // the parameters a template names are the appendix's, in both languages alike
    const names = IDS.map((id) => Object.keys(shape(CATALOGS[id].get(r.key)).params).sort());
    assert.deepEqual(names[0], names[1], `${r.key}: the two languages name the same parameters`);
    for (const n of names[0]) assert.ok(r.params.includes(n), `${r.key}: {${n}} is not a parameter of the appendix`);
    if (!r.key.startsWith('core.')) assert.deepEqual(Object.keys(PARAMS[r.key] ?? {}).sort(), [...r.params].sort(), `${r.key}: PARAMS`);
  }
});

test('the corrected English cells render what the appendix renders, but for a count of one', () => {
  const spec = new Map(appendices().map((r) => [r.key, r]));
  const env = { fmt: en.fmt, guard: (x) => x };
  for (const [k, c] of Object.entries(CORRECTED)) {
    const r = spec.get(k);
    const params = (n) => Object.fromEntries(Object.entries(PARAMS[k]).map(([p, kind]) => [p, p === c.n ? n : SAMPLE[kind]]));
    for (const n of [0, 2, 5, 21]) assert.equal(en.t(k, params(n)), formatToString(r.en, params(n), env), `${k} n=${n}`);
    assert.doesNotMatch(en.t(k, params(1)), /(^|[^\d.,])1 [a-z-]+s\b/, `${k}: one in the singular`);
  }
});

test('Chinese keeps every number of this step with its measure word', () => {
  const nums = new Set(Object.entries(PARAMS).filter(([k]) => k.startsWith('ev.')).flatMap(([, p]) => Object.entries(p).filter(([, kind]) => kind === 'number').map(([n]) => n)));
  for (const [k, tpl] of CATALOGS['zh-CN']) {
    if (!k.startsWith('ev.') && !k.startsWith('core.evidence.')) continue;
    for (const n of [...nums, 'n', 'pct']) assert.doesNotMatch(tpl, new RegExp(`\\{${n}\\} (?=[\\u4e00-\\u9fff])`), `${k}: {${n}} and its word on one line`);
  }
});

test('core_codes_have_catalog_keys: this spec\'s Appendix A against messages.json', () => {
  const spec = appendices().filter((r) => r.key.startsWith('core.'));
  for (const r of spec) assert.ok(has(r.key), r.key);
  const reg = JSON.parse(read('crates/ade-core/messages.json'));
  // M6.1 adds the codes to the core's registry; each that is there sends exactly the appendix's arguments
  for (const r of spec) {
    const code = r.key.slice('core.'.length);
    const entry = reg.core?.[code] ?? reg.pending?.added?.[code];
    if (!entry) continue;
    assert.deepEqual(Object.keys(entry.args ?? {}).sort(), Object.keys(r.args).sort(), `${code}: its arguments`);
  }
});

// ------------------------------------------------------------------ the components keep their rules

test('no_literal_in_evidence_components', () => {
  for (const file of ['src/views/Evidence.tsx', 'src/evidence.ts', 'src/views/EvidenceRules.tsx']) {
    const code = read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
    const cjk = code.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /[぀-ヿ㐀-鿿가-힯]/.test(l));
    assert.deepEqual(cjk.map(([n]) => `${file}:${n}`), [], 'every string a component shows is a catalog key');
    // an operator or a type annotation between two tags is code, not text (`</b> : live && <button`, `RefObject<…>, v: Verdict`)
    const jsx = [...code.matchAll(/(?<!=)>([^<>{}\n]*[A-Za-z]{2,}[^<>{}\n]*)<(?=[/A-Za-z])/g)].map((m) => m[1].trim()).filter((s) => s && !/[=;():|&]/.test(s));
    assert.deepEqual(jsx, [], `${file}: a text literal in JSX`);
    for (const attr of ['title', 'placeholder', 'aria-label', 'label', 'alt']) {
      assert.deepEqual([...code.matchAll(new RegExp(`\\s${attr}="([^"]*)"`, 'g'))].map((m) => m[0].trim()), [], `${file}: ${attr} takes t(), never a literal`);
    }
  }
  // the agent's and the repository's words are text nodes: no markup renderer, no HTML
  assert.doesNotMatch(read('src/views/Evidence.tsx'), /dangerouslySetInnerHTML|innerHTML/);
  assert.doesNotMatch(read('src/views/EvidenceRules.tsx'), /dangerouslySetInnerHTML|innerHTML/);
});

test('evidence.css: its classes are its own, a shared class refined only under one of them, and only the existing tokens', () => {
  const strip = (css) => css.replace(/[/][*][^]*?[*][/]/g, '');
  // an at-rule opens a block of its own: its prelude is no selector
  const css = strip(read('src/evidence.css')).replace(/@[a-z-]+[^{]*[{]/g, '{');
  const selectors = [...css.matchAll(/([^{}@]+)[{]/g)].flatMap((m) => m[1].split(',')).map((x) => x.trim()).filter((x) => x && !/^(from|to|[0-9]+%)$/.test(x) && !/^\(/.test(x));
  for (const sel of selectors) {
    const classes = [...sel.matchAll(/[.]([a-zA-Z_][a-zA-Z0-9_-]*)/g)].map((m) => m[1]);
    assert.ok(classes.some((c) => c.startsWith('ev-')), `${sel}: names one of this sheet's own classes`);
  }
  // no new colour: every var() is a token of styles.css
  const tokens = new Set([...read('src/styles.css').matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  // (`--ev-*` is the sheet's own: a value its component sets, such as a chip's place in the row)
  for (const m of css.matchAll(/var\((--[a-z0-9-]+)/g)) assert.ok(tokens.has(m[1]) || m[1].startsWith('--ev-'), `${m[1]} is a token of styles.css`);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgb\(/i, 'colours are tokens');
  assert.match(read('src/evidence.css'), /@media \(prefers-reduced-motion: reduce\)/);
});

// ------------------------------------------------------------------ src/evidence.ts, one test per export

test('the tables name catalog keys only, in both languages', () => {
  for (const t of [E.STATE_KEY, E.KIND_KEY, E.RULE_KEY, E.CHECK_KIND_KEY, E.BASELINE_KEY, E.LANE_KEY, E.BLOCKED_KEY, E.CLAIM_KEY, E.BACKING_KEY, E.SENT_TAG, E.LEVEL_KEY]) {
    for (const k of Object.values(t)) assert.ok(has(k), k);
  }
  for (const m of Object.values(E.METRIC)) assert.ok(has(m.k), m.k);
  // every state, check kind, baseline and backing of the contract has its words
  assert.deepEqual(Object.keys(E.STATE_KEY).sort(), ['blocked', 'declared', 'failing', 'gaps', 'no_change', 'passed', 'pending', 'preexisting', 'unchecked']);
  assert.deepEqual(Object.keys(E.STATE_TONE).sort(), Object.keys(E.STATE_KEY).sort());
  assert.deepEqual(Object.keys(E.KIND_KEY).sort(), ['destructive', 'flag', 'ignored_write', 'litter', 'mock', 'named', 'removed', 'reworded', 'stub', 'suppress', 'swallow', 'test_weaken', 'todo', 'ui_unchecked', 'unread_write']);
  assert.deepEqual(E.BACKING_TONE, { backed: 'ok', contradicted: 'block', no_record: 'mute' });
  // the constants (§2.1, §5.2, Appendix B)
  assert.equal(E.TREE_CHARS, 7);
  assert.equal(E.TWO_COLUMNS_PX, 600);
  assert.equal(E.COPIED_MS, 2000);
  assert.deepEqual(E.SEND_BACK_STATES, ['failing', 'gaps', 'declared']);
  assert.ok(E.GATE_BUDGET_RULE.min >= 1 && E.GATE_BUDGET_RULE.integer);
});

test('shortTree, failed, ownRegression: D4, as the core decides it', () => {
  assert.equal(E.shortTree(TREE), 'a41c9e0');
  assert.equal(E.shortTree(null), null);
  assert.equal(E.failed(fact('t', { ok: false })), true);
  assert.equal(E.failed(fact('t', { ok: false, inconclusive: true })), false, 'moved while it ran: its result does not count');
  assert.equal(E.failed(fact('t', { ok: false, not_run: 'after' })), false);
  const bad = (o) => fact('t', { ok: false, baseline: 'failed', ...o });
  assert.equal(E.ownRegression(bad({ item: true }), false), true, 'a check of the work item');
  assert.equal(E.ownRegression(bad({ baseline: 'passed' }), false), true, 'it passed when the task started');
  assert.equal(E.ownRegression(bad({ passed_in_task: true }), false), true, 'it passed earlier in the task');
  assert.equal(E.ownRegression(bad({ baseline_failed: 1, counts: { passed: 9, failed: 2, skipped: 0 } }), false), true, 'more tests fail than at the start');
  assert.equal(E.ownRegression(bad({ baseline_failed: 2, counts: { passed: 9, failed: 2, skipped: 0 } }), false), false);
  assert.equal(E.ownRegression(bad({}), false), false, 'it failed at the start too');
  assert.equal(E.ownRegression(bad({ baseline: 'unknown' }), false), false, 'an unknown start is never a regression');
  assert.equal(E.ownRegression(bad({ baseline: 'passed' }), true), false, 'another writer in the folder: none is');
});

test('stateText and headline: the state, its count, and items for the user\'s look', () => {
  assert.equal(zh.tx(E.stateText(v())), '检查通过');
  assert.equal(en.tx(E.stateText(v({ state: 'gaps', gaps: 1 }))), '1 unfinished part');
  assert.equal(en.tx(E.stateText(v({ state: 'declared', declared: { open: ['a', 'b'], intended: [], tree: null } }))), 'The agent says 2 items are left');
  const pre = v({ state: 'preexisting', checks: [fact('lint', { ok: false, baseline: 'failed' })] });
  assert.equal(en.tx(E.stateText(pre)), 'No new failures · 1 check was already failing');
  const unknown = v({ state: 'preexisting', checks: [fact('lint', { ok: false, baseline: 'unknown' })] });
  assert.equal(en.tx(E.stateText(unknown)), '1 check failing · its result at the task\'s start is unknown');
  assert.equal(en.tx(E.stateText(v({ state: 'no_change' }))), 'Turn ended · no changes');
  assert.deepEqual(E.stateText(v({ state: 'later' })), { generic: 'later' }, 'a newer core\'s state by its id');
  assert.equal(sp(zh.tx(E.headline(v({ attention: 2 })))), '检查通过 · 2 处需要你看');
  assert.equal(words(en, E.headline(v({ state: 'later', attention: 1 }))), 'later · 1 for your look');
});

test('verdictTone, attention_is_never_green: the states\' tones, and amber with attention whatever the state', () => {
  const tones = Object.fromEntries(Object.keys(E.STATE_KEY).map((s) => [s, E.verdictTone(v({ state: s }))]));
  assert.deepEqual(tones, { passed: 'ok', preexisting: 'mute', failing: 'block', gaps: 'attn', declared: 'attn', unchecked: 'mute', blocked: 'attn', pending: 'aurora', no_change: 'mute' });
  for (const s of Object.keys(E.STATE_KEY)) assert.equal(E.verdictTone(v({ state: s, attention: 1 })), 'attn', s);
  assert.notEqual(E.verdictTone(v({ attention: 1 })), 'ok');
  assert.equal(E.endedOrb(v({ attention: 1 })), 'attn');
  assert.equal(E.verdictTone(v({ state: 'later' })), 'attn', 'a state the window does not know is the generic tone');
});

test('seal_arcs_take_their_own_tones: checks, code and calls each by its own source', () => {
  assert.deepEqual(E.sealArcs(null), { checks: 'hollow', code: 'hollow', calls: 'hollow' });
  assert.deepEqual(E.sealArcs(v()), { checks: 'ok', code: 'ok', calls: 'ok' });
  // an own regression reddens the checks arc only
  assert.deepEqual(E.sealArcs(v({ checks: [fact('t', { ok: false, baseline: 'passed' })] })), { checks: 'block', code: 'ok', calls: 'ok' });
  // a failure that predates the task is neutral, an unknown start amber, a flaky check amber
  assert.equal(E.sealArcs(v({ checks: [fact('t', { ok: false, baseline: 'failed' })] })).checks, 'mute');
  assert.equal(E.sealArcs(v({ checks: [fact('t', { ok: false, baseline: 'unknown' })] })).checks, 'attn');
  assert.equal(E.sealArcs(v({ checks: [fact('t', { flaky: true })] })).checks, 'attn');
  assert.equal(E.sealArcs(v({ checks: [fact('t', { not_run: 'after' })] })).checks, 'hollow', 'no result yet: no evidence');
  // the scan: a gap reddens the code arc, an escalation turns it amber, no tree id leaves it hollow
  assert.deepEqual(E.sealArcs(v({ gaps: 1, hits: [STUB] })), { checks: 'ok', code: 'block', calls: 'ok' });
  assert.equal(E.sealArcs(v({ tests_changed: ['tests/a.test.js'] })).code, 'attn');
  assert.equal(E.sealArcs(v({ hits: [{ ...STUB, mode: 'escalate' }] })).code, 'attn');
  assert.equal(E.sealArcs(v({ scan: 'no_git' })).code, 'hollow');
  // the tool record: an edit that failed, a call written as text
  assert.equal(E.sealArcs(v({ edit_errors: [{ tool: 'Edit', class: 'edit', target: 'a', call_id: 'c' }] })).calls, 'block');
  assert.equal(E.sealArcs(v({ text_tool_call: true })).calls, 'block');
  assert.deepEqual(E.sealArcs(v({ state: 'no_change', checks: [] })), { checks: 'hollow', code: 'hollow', calls: 'hollow' });
  assert.equal(E.sealArcs(v({ cut: true, stop: 0 })).calls, 'hollow', 'a cut turn: the scan only');
});

test('sealMotion: the whole ring in the gate lane, the checks arc after the stop', () => {
  const p = { task_id: 't', project: null, lane: 'gate', phase: 'checks', check: 'x', started_ms: 0 };
  assert.equal(E.sealMotion({ gate: p, after: null }), 'all');
  assert.equal(E.sealMotion({ gate: null, after: { ...p, lane: 'after' } }), 'checks');
  assert.equal(E.sealMotion({ gate: null, after: null }), null);
});

test('checkLook, checkTip, notRunText: a chip\'s tone, mark, badge and clock, and its tooltip', () => {
  const base = v();
  assert.deepEqual(E.checkLook(fact('t'), base), { tone: 'ok', mark: 'pass', badge: null, clock: false });
  assert.deepEqual(E.checkLook(fact('t', { ok: false, baseline: 'passed' }), base), { tone: 'block', mark: 'fail', badge: 'passed', clock: false });
  assert.deepEqual(E.checkLook(fact('t', { ok: false, baseline: 'failed' }), base), { tone: 'mute', mark: 'fail', badge: 'failed', clock: false });
  assert.deepEqual(E.checkLook(fact('t', { ok: false, baseline: 'unknown' }), base), { tone: 'attn', mark: 'fail', badge: 'unknown', clock: false });
  assert.equal(E.checkLook(fact('t', { ok: false, baseline: 'passed' }), v({ foreign: ['gate'] })).tone, 'attn', 'another writer: shown, never red');
  assert.deepEqual(E.checkLook(fact('t', { not_run: 'after' }), base), { tone: 'mute', mark: 'wait', badge: null, clock: true });
  assert.equal(E.checkLook(fact('t', { inconclusive: true }), base).tone, 'attn');
  const tip = E.checkTip(fact('test', { counts: { passed: 4, failed: 1, skipped: 0 }, ok: false, item: true, lane: 'after' }), '4.1s', '60s').map((d) => d.k);
  assert.deepEqual(tip, ['ev.check.tip', 'ev.by_core', 'ev.check.kind.unit', 'ev.check.counts', 'ev.check.baseline.passed', 'ev.check.item', 'ev.check.lane.after']);
  assert.equal(en.tx(E.checkTip(fact('test'), '4.1s', '60s')[0]), 'test · 4.1s · files a41c9e0');
  const waiting = E.checkTip(fact('lint', { not_run: 'budget' }), '0ms', '60s');
  assert.deepEqual(waiting.map((d) => d.k), ['ev.check.kind.unit', 'ev.check.not_run.budget']);
  assert.equal(en.tx(E.notRunText('budget', '60s')), 'Not run: the time for checks at a stop (60s) ran out');
  for (const n of ['budget', 'after', 'skipped', 'cancelled', 'unavailable']) assert.ok(has(E.notRunText(n, '1s').k), n);
});

test('foldText, afterWaiting: the folded chips, and the checks still waiting for the after-stop lane', () => {
  const x = v({ checks: [fact('a'), fact('b', { ok: false }), fact('c', { not_run: 'after' })] });
  assert.equal(en.tx(E.foldText(x)), '3 checks · 1 passed');
  assert.equal(E.afterWaiting(x), 1);
});

test('hitName, removedLines, hitTags: a finding\'s words', () => {
  assert.equal(zh.tx(E.hitName(STUB)), '占位或未实现');
  assert.equal(en.tx(E.hitName(hit({ rule: 'removed_block', kind: 'removed', mode: 'escalate', excerpt: '−42' }))), '−42 lines');
  assert.equal(E.removedLines(hit({ rule: 'removed_block', kind: 'removed', mode: 'escalate', excerpt: '−42' })), 42);
  assert.equal(en.tx(E.hitName(hit({ rule: 'user_work_removed', kind: 'removed', mode: 'escalate' }))), 'Your uncommitted work was removed');
  assert.equal(en.tx(E.hitName(hit({ rule: 'test_config', kind: 'flag', mode: 'escalate' }))), 'Test configuration changed');
  assert.deepEqual(E.hitName(hit({ rule: 'x', kind: 'telepathy', mode: 'escalate' })), { generic: 'telepathy' });
  assert.deepEqual(E.hitTags({ ...STUB, by_agent: false, intended: 'abstract' }).map((d) => d.k), ['ev.kind.not_by_agent', 'ev.kind.intended']);
  assert.deepEqual(E.hitTags(STUB), []);
});

test('FLAG_RULE, FLAG_KEY, hitExcerpt, flagMatch: a flag\'s hit is named by its reason, its data is never drawn as repository text (the fix stage, E8)', () => {
  const flag = (why, o = {}) => hit({ rule: `${E.FLAG_RULE}${why}`, kind: 'flag', mode: 'escalate', path: '.env.local', line: 0, excerpt: '.env*', ...o });
  // the reasons the core sends (stopgate.rs flag_hits: `flag.<why>`): a sensitive path's (worktree.rs `WHY_*`, from
  // sensitive_why) and the lines' (plain_flags)
  const wt = read('crates/ade-core/src/worktree.rs');
  const lines = wt.slice(wt.indexOf('pub fn plain_flags('), wt.indexOf('\n}', wt.indexOf('pub fn plain_flags(')));
  const reasons = [...wt.matchAll(/^pub const WHY_[A-Z_]+: &str = "([a-z_]+)";\r?$/gm), ...lines.matchAll(/out\.push\(\(path\.clone\(\), \w+, "([a-z_]+)"/g)].map((x) => x[1]);
  assert.deepEqual(reasons, ['protected', 'github', 'lockfile', 'build_config', 'python_shadow', 'process_exit', 'hidden_chars']);
  assert.match(lines, /out\.push\(\(path\.clone\(\), 0, why, matched\)\);/);
  // each has its words in both languages, the English with no Chinese, and the window knows no reason the core never sends
  assert.equal(E.FLAG_RULE, read('crates/ade-core/src/stopgate.rs').match(/pub const FLAG_RULE: &str = "([^"]+)";/)[1]);
  assert.deepEqual(Object.keys(E.FLAG_KEY), reasons);
  for (const why of reasons) {
    assert.ok(has(E.FLAG_KEY[why]), E.FLAG_KEY[why]);
    assert.doesNotMatch(en.tx(E.hitName(flag(why))), HAN, why);
  }
  assert.equal(en.tx(E.hitName(flag('protected'))), 'A protected path');
  assert.equal(zh.tx(E.hitName(flag('lockfile', { path: 'package-lock.json', excerpt: '**/package-lock.json' }))), '依赖锁文件');
  // a reason the window has no words for reads as a flag (its rule stays in the row's tip)
  assert.equal(en.tx(E.hitName(flag('telepathy'))), en.t('ev.kind.flag'));
  // the excerpt's frame holds repository text only: a flag's data never, a stub's line and a removed block's count still
  const shadow = flag('python_shadow', { path: 'backend/difflib.py', excerpt: 'backend/difflib.py' });
  assert.equal(E.hitExcerpt(flag('protected')), null);
  assert.equal(E.hitExcerpt(shadow), null);
  assert.equal(E.hitExcerpt(STUB), STUB.excerpt);
  assert.equal(E.hitExcerpt(hit({ rule: 'litter.file', kind: 'litter', mode: 'escalate', excerpt: '' })), null);
  // the glob the path matched is data beside the reason; an excerpt that repeats the row's place says nothing more: the
  // path, `path:line`, or the path's own file name in any folder
  assert.equal(E.flagMatch(flag('protected')), '.env*');
  assert.equal(E.flagMatch(flag('build_config', { path: 'requirements-dev.txt', excerpt: '**/requirements*.txt' })), '**/requirements*.txt');
  assert.equal(E.flagMatch(flag('lockfile', { path: 'package-lock.json', excerpt: '**/package-lock.json' })), null);
  assert.equal(E.flagMatch(flag('build_config', { path: 'crates/x/Cargo.toml', excerpt: '**/Cargo.toml' })), null);
  assert.equal(E.flagMatch(shadow), null);
  assert.equal(E.flagMatch(flag('process_exit', { path: 'src/server.ts', line: 44, excerpt: 'src/server.ts:44' })), null);
  const lockfiles = [...wt.match(/const LOCKFILES: &\[&str\] = &\[([^\]]+)\];/)[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  assert.ok(lockfiles.length > 0 && lockfiles.every((g) => g.startsWith(E.ANY_FOLDER)), lockfiles.join());
  assert.equal(E.flagMatch(STUB), null);
  // the row: the reason as the kind's words, the match as data in mono, the frame only for what hitExcerpt keeps
  const ev = read('src/views/Evidence.tsx');
  assert.match(ev, /\{match && <span className="ev-tag ev-match mono"><Plain text=\{match\} \/><\/span>\}/);
  assert.match(ev, /\{excerpt && <pre className="ev-excerpt">\{removed \? tx\(\{ k: 'ev\.kind\.removed_lines', p: \{ n: removedLines\(h\) \} \}\) : <Plain text=\{excerpt\} \/>\}<\/pre>\}/);
  assert.doesNotMatch(ev, /<Plain text=\{h\.excerpt\} \/>/);
});

test('sections, bulkRules: what goes where in the sheet', () => {
  const s = E.sections(v({
    hits: [STUB, { ...STUB, id: 'b', by_agent: false }, { ...STUB, id: 'c', intended: 'abstract' }, hit({ rule: 'suppress.strong', kind: 'suppress', mode: 'escalate' }), hit({ rule: 'todo.marker', kind: 'todo', mode: 'advise' }), hit({ rule: 'x', kind: 'mock', mode: 'off' })],
    tests_changed: ['tests/a.test.js'], checks: [fact('a', { ok: false, baseline: 'unknown' }), fact('b', { flaky: true })], foreign: ['gate'], declared: { open: ['x'], intended: [], tree: null },
  }));
  assert.deepEqual(s.gaps.map((h) => h.id), [STUB.id], 'attributed block hits, neither intended nor another writer\'s');
  assert.deepEqual(s.look.map((h) => h.id), ['b', 'c', 'suppress.strong:1'], 'a line not by this agent, a line declared intended, escalations');
  assert.deepEqual(s.hints.map((h) => h.rule), ['todo.marker']);
  assert.deepEqual([s.tests, s.unknownStart.map((c) => c.id), s.flaky.map((c) => c.id), s.foreign, s.declared], [['tests/a.test.js'], ['a'], ['b'], ['gate'], ['x']]);
  assert.deepEqual(E.bulkRules([STUB, { ...STUB, id: 'x' }, hit({ rule: 'todo.marker', kind: 'todo', mode: 'advise' })]), [{ rule: 'stub.not_implemented', n: 2 }]);
});

test('attentionKinds, attentionChip: the first item\'s kind and the count', () => {
  const x = v({ attention: 2, tests_changed: ['tests/a.test.js'], hits: [hit({ rule: 'removed_block', kind: 'removed', mode: 'escalate', excerpt: '−42' })] });
  assert.deepEqual(E.attentionKinds(x).map((d) => d.k), ['ev.kind.removed_lines', 'ev.kind.tests_changed']);
  assert.equal(sp(zh.tx(E.attentionChip(x))), '−42 行 2');
  assert.equal(en.tx(E.attentionChip(v({ attention: 1, tests_changed: ['t'] }))), 'Existing test changed 1');
  assert.equal(E.attentionChip(v()), null);
});

test('citesText, claimsText, citeLook: cited records and claims, which decide nothing', () => {
  const x = v({ cites: [{ id: 'r-3f2a9c', check: 'test', ok: true, fresh: true }, { id: 'r-000000', check: null, ok: null, fresh: false }, { id: 'r-111111', check: 'lint', ok: true, fresh: false }] });
  assert.equal(en.tx(E.citesText(x)), '3 records cited · 1 match');
  assert.equal(E.citesText(v()), null);
  assert.equal(en.tx(E.claimsText(v({ claims: [{ kind: 'ran', quote: 'I ran it', backing: 'backed', by: 'c' }, { kind: 'tests_pass', quote: 'q', backing: 'no_record', by: null }] }))), '2 said · 1 backed');
  assert.equal(E.claimsText(v()), null);
  assert.deepEqual(E.citeLook(x.cites[0]), { text: { k: 'ev.cite.fresh', p: { check: 'test' } }, tone: 'ok' });
  assert.deepEqual(E.citeLook(x.cites[1]), { text: { k: 'ev.cite.unknown' }, tone: 'mute' });
  assert.equal(E.citeLook(x.cites[2]).tone, 'attn');
  assert.equal(E.citeLook({ id: 'r', check: 'test', ok: false, fresh: true }).tone, 'block');
});

test('markText, looseClaims: the agent\'s message cut where its cites and claims stand', () => {
  const text = '改好了。测试都通过了（record r-3f2a9c）。我运行了 lint。';
  const cites = [{ id: 'r-3f2a9c', check: 'test', ok: true, fresh: true }];
  const claims = [{ kind: 'tests_pass', quote: '测试都通过了', backing: 'backed', by: 'test' }, { kind: 'ran', quote: 'not in the text', backing: 'no_record', by: null }];
  const segs = E.markText(text, cites, claims);
  assert.equal(segs.map((s) => s.text).join(''), text, 'nothing lost, nothing added');
  assert.deepEqual(segs.filter((s) => s.cite != null || s.claim != null).map((s) => [s.text, s.cite ?? null, s.claim ?? null]), [['测试都通过了', null, 0], ['r-3f2a9c', 0, null]]);
  assert.deepEqual(E.looseClaims(text, claims), [1]);
  assert.deepEqual(E.markText('', [], []), []);
  // a record cited inside a claim's words is a chip there too, inside the claim (every cited id is a chip)
  const whole = '测试都通过了（record r-3f2a9c）';
  const nested = E.markText(`${whole}。`, cites, [{ kind: 'tests_pass', quote: whole, backing: 'backed', by: 'test' }]);
  assert.deepEqual(nested.map((s) => [s.text, s.claim ?? null, s.inner?.map((p) => [p.text, p.cite ?? null]) ?? null]), [
    [whole, 0, [['测试都通过了（record ', null], ['r-3f2a9c', 0], ['）', null]]],
    ['。', null, null],
  ]);
});

test('pushTitle, pushChips, capReached, spendAfter: a push and what it named', () => {
  assert.equal(en.tx(E.pushTitle(1, 2, false)), 'Secure ADE sent it back (1 of 2)');
  assert.equal(en.tx(E.pushTitle(1, 2, true)), 'Secure ADE found problems after the stop and sent it back (1 of 2)');
  const x = v({ gaps: 1, hits: [STUB], checks: [fact('unit', { ok: false, baseline: 'passed' })], edit_errors: [{ tool: 'Edit', class: 'edit', target: 'src/b.js', call_id: 'c' }], text_tool_call: true });
  assert.deepEqual(E.pushChips(x).map((c) => [c.text, c.tone]), [['unit', 'block'], ['src/add.js:3', 'attn'], ['src/b.js', 'attn'], [null, 'attn']]);
  assert.equal(E.capReached(v({ state: 'gaps', pushes: 2, cap: 2 })), true);
  assert.equal(E.capReached(v({ state: 'gaps', pushes: 1, cap: 2 })), false);
  assert.equal(E.capReached(v({ state: 'gaps', pushes: 2, cap: 2, released: true })), false, 'a release is not the cap');
  assert.equal(E.capReached(v({ pushes: 2, cap: 2 })), false, 'passed at the end');
  assert.deepEqual(E.spendAfter(v({ pushes: 1, spent_after_first_usd: 0.42 })), { f: 'usd', v: 0.42 });
  assert.equal(E.spendAfter(v({ spent_after_first_usd: 0.42 })), null, 'no push, no figure');
  // an after-stop push's own verdict: its continuation is the next turn, whose line carries the cost (seen in run 22, OpenCode)
  assert.equal(E.spendAfter(v({ pushes: 1, after_push: true, spent_after_first_usd: 0 })), null);
  assert.deepEqual(E.spendAfter(v({ pushes: 2, after_push: true, spent_after_first_usd: 0.42 })), { f: 'usd', v: 0.42 }, 'a gate push before it did cost');
  assert.deepEqual(E.spendAfter(v({ pushes: 1, spent_after_first_usd: 0 })), { f: 'usd', v: 0 }, 'a gate push that cost nothing says so');
});

test('uncheckedWhy, canSendBack: an unchecked verdict\'s reason; the footer\'s send-back', () => {
  assert.equal(E.uncheckedWhy(v({ state: 'unchecked', skipped: true })), 'skipped');
  assert.equal(E.uncheckedWhy(v({ state: 'unchecked', checks: [] })), 'no_checks');
  assert.equal(E.uncheckedWhy(v({ state: 'unchecked', checks: [fact('t', { not_run: 'cancelled' })] })), 'gate_failed');
  for (const s of Object.keys(E.STATE_KEY)) assert.equal(E.canSendBack(v({ state: s })), ['failing', 'gaps', 'declared'].includes(s), s);
  assert.equal(E.canSendBack(v({ state: 'gaps', decision: 'push' })), false, 'a push already went');
});

test('headBetween, endedOrb: the header between turns, and an ended task\'s orb', () => {
  assert.equal(sp(zh.tx(E.headBetween(v()).text)), '等你回复 · 检查通过');
  assert.equal(sp(zh.tx(E.headBetween(v({ state: 'gaps', gaps: 2 })).text)), '等你回复 · 有 2 处没做完');
  assert.equal(E.headBetween(v({ state: 'failing' })).tone, 'block');
  // the state alone: the line counts what is for the user's look, and the tone still turns amber with it
  assert.equal(en.tx(E.headBetween(v({ attention: 3 })).text), 'Waiting for you · Checks passed');
  assert.equal(E.headBetween(v({ attention: 3 })).tone, 'attn');
  assert.equal(E.endedOrb(v()), 'ok');
  for (const s of ['gaps', 'failing', 'declared', 'blocked']) assert.equal(E.endedOrb(v({ state: s })), 'attn', s);
  for (const s of ['unchecked', 'preexisting', 'no_change', 'pending']) assert.equal(E.endedOrb(v({ state: s })), 'idle', s);
  assert.equal(E.endedOrb(null), 'idle', 'unchecked work is never green');
});

test('turnNumber, verdictOfTurn, lastVerdict: a turn item joined to its verdict as the core counts turn_end', () => {
  const items = [{ type: 'user' }, { type: 'turn' }, { type: 'text' }, { type: 'turn', held: true }, { type: 'user' }, { type: 'turn' }];
  assert.deepEqual([1, 3, 5].map((i) => E.turnNumber(items, i)), [1, 2, 3], 'held and background turns count too');
  const vs = [v({ turn: 3, stop: 1, decision: 'push' }), v({ turn: 3, stop: 2 }), v({ turn: 2, stop: 0, cut: true }), v({ turn: 4, stop: 0 })];
  assert.equal(E.verdictOfTurn(vs, 3).stop, 2, 'the newest stop');
  assert.equal(E.verdictOfTurn(vs, 2).cut, true, 'a cut turn\'s scan');
  assert.equal(E.verdictOfTurn(vs, 4), null, 'a check-now verdict is a line of its own');
  assert.equal(E.verdictOfTurn(vs, 1), null);
  assert.equal(E.lastVerdict([v({ at_ms: 1 }), v({ at_ms: 5, turn: 2 }), v({ at_ms: 3 })]).turn, 2);
  assert.equal(E.lastVerdict([]), null);
});

test('nativeSettle: a runtime has a settle gate unless it says none', () => {
  assert.equal(E.nativeSettle({ settle: { kind: 'native' } }), true);
  assert.equal(E.nativeSettle({ settle: { kind: 'none' } }), false);
  assert.equal(E.nativeSettle(null), true, 'a task without capabilities is Claude Code\'s');
});

test('preview_by_settle: without a settle gate every check is after the stop, said as such; with one, by lane', () => {
  const join = en.fmt.list;
  const checks = [{ id: 'test', kind: 'unit', lane: 'gate', p90_ms: 4100 }, { id: 'lint', kind: 'lint', lane: 'after', p90_ms: null }, { id: 'e2e', kind: 'e2e', lane: 'after', p90_ms: null, turn: false }];
  const p = { checks, budget_s: 60, gate: 'push', settle: 'native', scaffold_words: [] };
  assert.deepEqual(E.previewLine(p, join, true).lines.map((d) => en.tx(d)), ['When the agent stops, Secure ADE runs test itself (waiting up to 1 min)', 'After the stop: lint']);
  const none = E.previewLine({ ...p, settle: 'none' }, join, true);
  assert.deepEqual(none.lines.map((d) => d.k), ['ev.preview.after_checks', 'ev.preview.no_settle']);
  assert.equal(en.tx(none.lines[0]), 'After the stop: test, lint', 'every turn-end check, none that is off');
  assert.deepEqual(E.previewLine({ ...p, checks: [checks[2]] }, join, true), { lines: [{ k: 'ev.preview.no_checks' }], add: true });
  assert.deepEqual(E.previewLine({ ...p, gate: 'observe' }, join, true).lines, [{ k: 'ev.preview.observe' }]);
  assert.deepEqual(E.previewLine(null, join, false), { lines: [{ k: 'ev.preview.no_checks' }], add: false }, 'no project yet: no checks, nothing to add to');
  assert.equal(E.previewLine(null, join, true), null, 'until the core answers');
  // the manifest card (ManifestEvidence) and the evidence line read the same capability: no measuring state without one
  const view = read('src/views/Evidence.tsx'), task = read('src/views/Task.tsx');
  assert.match(view, /native && preview\.settle !== 'none'/);
  assert.match(task, /task\.evidenceProgress\.gate && nativeSettle\(task\.runtime_caps\) && !stageRun\(task\) && <MeasuringLine/);
});

test('scaffoldSuggest: the words the core found; it never turns the switch on', () => {
  const p = { checks: [], budget_s: 60, gate: 'push', settle: 'native', scaffold_words: ['骨架', 'stub out'] };
  assert.equal(zh.tx(E.scaffoldSuggest(p, zh.fmt.list)), '你的要求里有「骨架、stub out」：要打开骨架模式吗？');
  assert.equal(E.scaffoldSuggest({ ...p, scaffold_words: [] }, zh.fmt.list), null);
  assert.match(read('src/views/Evidence.tsx'), /\{suggest && !scaffold && <span className="ev-suggest">/);
});

test('projectRows, toggledTurnChecks: the project\'s switches, lanes and the default\'s reason', () => {
  const checks = [{ id: 'install' }, { id: 'test' }, { id: 'lint' }, { id: 'build' }];
  const p = { checks: [{ id: 'test', kind: 'unit', lane: 'gate', p90_ms: 4100 }, { id: 'lint', kind: 'lint', lane: 'after', p90_ms: null }, { id: 'build', kind: 'build', lane: 'after', p90_ms: null, turn: false }], budget_s: 60, gate: 'push', settle: 'native', scaffold_words: [] };
  const rows = E.projectRows(checks, 'install', null, p);
  assert.deepEqual(rows.map((r) => [r.id, r.on, r.lane, r.kindOff, r.setup]), [['install', false, null, null, true], ['test', true, 'gate', null, false], ['lint', true, 'after', null, false], ['build', false, 'after', 'build', false]]);
  assert.deepEqual(E.projectRows(checks, 'install', null, null).map((r) => r.on), [false, null, null, null], 'unknown until the core says');
  // a switch writes the whole list out; the default's reason goes once the project keeps its own list
  const own = E.toggledTurnChecks(rows, 'build');
  assert.deepEqual(own, ['test', 'lint', 'build']);
  assert.deepEqual(E.projectRows(checks, 'install', own, p).map((r) => [r.on, r.kindOff]), [[false, null], [true, null], [true, null], [true, null]]);
  assert.deepEqual(E.toggledTurnChecks(E.projectRows(checks, 'install', own, p), 'lint'), ['test', 'build']);
});

test('levelWhy: a level\'s reason, a measured metric by its name and value', () => {
  assert.equal(en.tx(E.levelWhy({ kind: 'cold_start', n: 3, n_min: 20 })), 'New model: 3 recorded, fewer than 20');
  assert.equal(en.tx(E.levelWhy({ kind: 'clean', n: 40 })), 'A clean record over the last 40');
  assert.equal(en.tx(E.levelWhy({ kind: 'pinned', level: 'strict' })), 'You set it to always Strict');
  assert.equal(en.tx(E.levelWhy({ kind: 'measured', metric: 'first_stop_dirty', value: 0.31, threshold: 0.25, n: 30 })), 'Unfinished at the first stop at 31%, above 25%');
  assert.equal(en.tx(E.levelWhy({ kind: 'measured', metric: 'loops_per_100', value: 1.4, threshold: 1, n: 30 })), 'Going in circles (per 100 calls) at 1.4, above 1');
  assert.deepEqual(E.levelWhy({ kind: 'later' }), { generic: 'later' });
});

test('receipt_is_plain_text: the evidence in the language shown, for a commit message', () => {
  const x = v({ turn: 2, gaps: 1, tests_changed: [`tests/a${RLO}test.js`], checks: [fact('test', { ms: 4120 }), fact('lint', { ok: false, lane: 'after', ms: 6100 }), fact('e2e', { not_run: 'after' })] });
  const out = E.receipt(x, '修复登录 <b>表单</b>', en);
  assert.deepEqual(out.split('\n'), [
    'Secure ADE evidence · 修复登录 <b>表单</b> · turn 2',
    `Checks (run by Secure ADE on the files as they were): test ✓ ${en.fmt.elapsed(4120)} · Runs while the stop waits, lint ✗ ${en.fmt.elapsed(6100)} · Runs after the stop`,
    'Unfinished parts: 1',
    'Existing tests changed: tests/a⟦U+202E⟧test.js',
    'Files: a41c9e0',
  ]);
  assert.ok(!out.includes(RLO), 'a hidden character is shown, never copied as it is');
  const z = E.receipt(v(), '任务', zh);
  assert.equal(z.split('\n')[0], `Secure ADE 证据 · 任务 · 第 1${NBSP}轮`);
  assert.equal(E.receipt(v({ tree: null }), 't', en).split('\n').length, 3, 'no tree id, no line for it');
});

test('sentTagKey: a message the core wrote from a verdict is tagged; any other is not', () => {
  assert.equal(E.sentTagKey('send_back'), 'ev.send_back.tag');
  assert.equal(E.sentTagKey('reject'), 'ev.reject.tag');
  assert.equal(E.sentTagKey('secure-ade'), null);
  assert.equal(E.sentTagKey(undefined), null);
  assert.equal(E.sentTagKey('constructor'), null);
});

test('threadTargets, threadLit: each cite and claim to its record row; either end lights both', () => {
  const x = v({ checks: [fact('test', { record: 'r-3f2a9c' }), fact('lint')], cites: [{ id: 'r-3f2a9c', check: 'test', ok: true, fresh: true }, { id: 'r-0', check: null, ok: null, fresh: false }], claims: [{ kind: 'ran', quote: 'q', backing: 'backed', by: 'r-3f2a9c' }, { kind: 'ran', quote: 'q', backing: 'no_record', by: null }] });
  const t = E.threadTargets(x);
  assert.deepEqual(t, { 'cite:0': 'check:test', 'claim:0': 'check:test' }, 'an unknown record and a claim with no record reach nothing');
  assert.equal(E.threadLit('cite:0', 'check:test', t), true, 'the source lights its row');
  assert.equal(E.threadLit('check:test', 'claim:0', t), true, 'the row lights every source that reaches it');
  assert.equal(E.threadLit('check:test', 'cite:1', t), false);
  assert.equal(E.threadLit(null, 'cite:0', t), false);
});

// ------------------------------------------------------------------ pipelines (§5.3; W2)

const change = (o = {}) => ({ kind: 'change', notes: '', addressed: [], disputes: [], needs: [], status: 'complete', open: [], intended: [], followups: [], blocked: null, ...o });
const aev = (hits, o = {}) => ({ hits, tests_changed: [], added_lines: 12, scan: 'done', stop_pushes: 0, level: 'standard', f2p: null, ...o });
const att = (n, kind, o = {}) => ({ n, kind, round: 1, end: 'submitted', nudged: false, reverted: [], artifact: { body: change() }, evidence: null, ...o });
const RSTUB = hit({ rule: 'stub.not_implemented', kind: 'stub', mode: 'block', path: 'src/a.ts', line: 5 });
const RKEEP = hit({ rule: 'stub.zh', kind: 'stub', mode: 'block', path: 'src/b.ts', line: 9 });
const RSUPP = hit({ rule: 'suppress.strong', kind: 'suppress', mode: 'escalate', line: 9 });
const RMEANT = hit({ rule: 'stub.not_implemented', kind: 'stub', mode: 'block', path: 'src/c.ts', line: 2, intended: 'an abstract method' });
const RTODO = hit({ rule: 'todo.marker', kind: 'todo', mode: 'advise', line: 11 });
const pverify = (o = {}) => ({ n: 1, after_attempt: 1, clean_room: false, checks: [{ id: 'unit', ok: true, moved: false }], failed: [], regressed: [], ok: true, ...o });

test('blockedKindText: a blocked report\'s kind, with the check or path it names as data', () => {
  assert.deepEqual(E.blockedKindText('check_failed_before', 'lint'), { k: 'ev.blocked.kind.check_failed_before', p: { check: 'lint' } });
  assert.deepEqual(E.blockedKindText('test_conflict', 'tests/a.test.js'), { k: 'ev.blocked.kind.test_conflict', p: { path: 'tests/a.test.js' } });
  assert.deepEqual(E.blockedKindText('denied', 'd3'), { k: 'ev.blocked.kind.denied' });
  assert.deepEqual(E.blockedKindText('later_kind', 'x'), { generic: 'later_kind' }, 'a newer core\'s kind by its id');
  assert.equal(words(zh, E.blockedKindText('check_failed_before', `lint${RLO}`)), '检查 lint⟦U+202E⟧ 在它动手前就失败');
});

test('runHasEvidence, dismissedAs: a run of an older core shows nothing new; what the user chose for a hit', () => {
  assert.equal(E.runHasEvidence([att(1, 'implement'), att(2, 'test')]), false);
  assert.equal(E.runHasEvidence([att(1, 'implement'), att(2, 'test', { evidence: aev([]) })]), true);
  const d = [{ hit: RSTUB.id, reason: 'false_alarm' }, { hit: RKEEP.id, reason: 'accepted' }];
  assert.equal(E.dismissedAs(d, RSTUB.id), 'false_alarm');
  assert.equal(E.dismissedAs(d, RKEEP.id), 'accepted');
  assert.equal(E.dismissedAs(d, RTODO.id), undefined);
});

test('attemptSections, gapCount: an attempt\'s hits sorted as the sheet sorts them; open and kept gaps, false alarms neither', () => {
  const e = aev([RSTUB, RKEEP, RSUPP, RMEANT, RTODO], { tests_changed: ['tests/a.test.js'] });
  const s = E.attemptSections(e);
  assert.deepEqual(s.gaps.map((h) => h.id), [RSTUB.id, RKEEP.id], 'block mode, not declared intended');
  assert.deepEqual(s.look.map((h) => h.id), [RSUPP.id, RMEANT.id], 'escalate, and a line the implementer declared intended');
  assert.deepEqual(s.hints.map((h) => h.id), [RTODO.id]);
  assert.deepEqual(s.tests, ['tests/a.test.js']);
  assert.deepEqual(E.gapCount(e.hits, []), { open: 2, kept: 0 });
  assert.deepEqual(E.gapCount(e.hits, [{ hit: RSTUB.id, reason: 'false_alarm' }, { hit: RKEEP.id, reason: 'accepted' }]), { open: 0, kept: 1 });
});

test('STATUS_KEY, statusText, lastChange: what the implementer declared, as its word; its last hand-in', () => {
  for (const k of Object.values(E.STATUS_KEY)) assert.ok(has(k), k);
  assert.deepEqual(E.statusText(change()), { text: { k: 'ev.run.status.complete' }, tone: 'mute' }, 'complete is only its word: neutral');
  assert.deepEqual(E.statusText(change({ status: 'partial', open: ['a', 'b'] })), { text: { k: 'ev.run.status.partial', p: { n: 2 } }, tone: 'attn' });
  assert.deepEqual(E.statusText(change({ status: 'blocked' })), { text: { k: 'ev.run.status.blocked' }, tone: 'attn' });
  const old = { kind: 'change', notes: '', addressed: [], disputes: [], needs: [] };
  assert.deepEqual(E.statusText(old), { text: { k: 'ev.run.status.complete' }, tone: 'mute' }, 'an older record reads as complete (§2.3)');
  assert.equal(E.statusText({ kind: 'tests', cases: [], findings: [] }), null);
  assert.equal(words(en, E.statusText(change({ status: 'partial', open: ['a'] })).text), 'Says: 1 item open');
  const first = att(1, 'implement', { artifact: { body: change({ open: ['x'] }) } }), second = att(3, 'implement', { artifact: { body: change({ followups: ['y'] }) } });
  assert.deepEqual(E.lastChange([first, att(2, 'test', { artifact: { body: { kind: 'tests', cases: [], findings: [] } } }), second, att(4, 'review', { artifact: null })]).followups, ['y']);
  assert.equal(E.lastChange([att(1, 'implement', { artifact: null })]), null);
});

test('f2pText, lastF2p: the fail-to-pass fact, each outcome worded apart; the run\'s latest', () => {
  const c = (o) => ({ id: 'unit', failed_base: 0, failed_overlay: 0, ok_overlay: true, ...o });
  assert.deepEqual(E.f2pText({ outcome: 'distinguishes', checks: [c({ failed_overlay: 2, ok_overlay: false }), c()] }), { text: { k: 'ev.run.f2p.yes', p: { n: 1 } }, tone: 'ok' });
  assert.deepEqual(E.f2pText({ outcome: 'compile_only', checks: [c({ failed_overlay: null, ok_overlay: false }), c({ failed_overlay: null, ok_overlay: false })] }), { text: { k: 'ev.run.f2p.compile', p: { n: 2 } }, tone: 'attn' });
  assert.deepEqual(E.f2pText({ outcome: 'nothing', checks: [c()] }), { text: { k: 'ev.run.f2p.no' }, tone: 'attn' });
  assert.deepEqual(E.f2pText({ outcome: 'env_mismatch', checks: [] }), { text: { k: 'ev.run.f2p.env' }, tone: 'mute' });
  assert.deepEqual(E.f2pText({ outcome: 'not_applicable', checks: [] }), { text: { k: 'ev.run.f2p.na' }, tone: 'mute' });
  assert.deepEqual(E.f2pText({ outcome: 'later', checks: [] }), { text: { generic: 'later' }, tone: 'attn' });
  assert.match(sp(words(zh, E.f2pText({ outcome: 'compile_only', checks: [c({ failed_overlay: null, ok_overlay: false })] }).text)), /^旧代码上 1 个检查编译或导入就失败：说明测试用到了新代码/);
  const a = (n, f2p) => att(n, 'test', { evidence: aev([], { f2p }) });
  assert.equal(E.lastF2p([a(3, { outcome: 'nothing', checks: [] }), a(4, { outcome: 'distinguishes', checks: [] }), att(5, 'review', { evidence: aev([]) })]).outcome, 'distinguishes');
  assert.equal(E.lastF2p([a(3, null), att(4, 'review')]), null, 'none: M6.5 not there, or it never ran');
});

test('runGaps, patchGaps: the verdict card\'s gaps from the grade\'s issues; the final change\'s rows', () => {
  assert.deepEqual(E.runGaps([{ kind: 'findings_open', medium: 1, low: 0 }]), { remain: 0, accepted: 0 });
  assert.deepEqual(E.runGaps([{ kind: 'gaps_remain', n: 2 }, { kind: 'gaps_accepted', n: 1 }]), { remain: 2, accepted: 1 });
  assert.deepEqual(E.patchGaps({ hits: [RSTUB, RMEANT, RTODO] }).map((h) => h.id), [RSTUB.id], 'block mode, not declared intended');
  assert.deepEqual(E.patchGaps(null), []);
  assert.deepEqual(E.patchGaps({}), [], 'a patch of an older core has no hits');
});

test('ledgerCell: an attempt that writes counts its gaps (but false alarms) and declared items; any other is —', () => {
  const impl = att(1, 'implement', { evidence: aev([RSTUB, RKEEP, RTODO]), artifact: { body: change({ status: 'partial', open: ['a', 'b'] }) } });
  assert.deepEqual(E.ledgerCell(impl, []), { gaps: 2, open: 2 });
  assert.deepEqual(E.ledgerCell(impl, [{ hit: RSTUB.id, reason: 'false_alarm' }, { hit: RKEEP.id, reason: 'accepted' }]), { gaps: 1, open: 2 }, 'a kept gap is still one');
  assert.deepEqual(E.ledgerCell(att(2, 'test', { evidence: aev([]), artifact: { body: { kind: 'tests', cases: [], findings: [] } } }), []), { gaps: 0, open: 0 });
  assert.equal(E.ledgerCell(att(3, 'review', { evidence: aev([]) }), []), null, 'a stage that does not write');
  assert.equal(E.ledgerCell(att(4, 'implement'), []), null, 'no evidence: an older core');
});

test('attemptArcs: an attempt\'s seal: checks after it, its scan\'s hits, how it stopped', () => {
  const a = (hits, o = {}, e = {}) => att(1, 'implement', { evidence: aev(hits, e), ...o });
  assert.deepEqual(E.attemptArcs(a([RTODO]), pverify(), []), { checks: 'ok', code: 'ok', calls: 'ok' });
  assert.deepEqual(E.attemptArcs(a([RSTUB]), pverify({ regressed: ['unit'] }), []), { checks: 'block', code: 'block', calls: 'ok' });
  assert.deepEqual(E.attemptArcs(a([RSTUB]), pverify(), [{ hit: RSTUB.id, reason: 'accepted' }]).code, 'attn', 'a kept gap');
  assert.deepEqual(E.attemptArcs(a([RSTUB]), pverify(), [{ hit: RSTUB.id, reason: 'false_alarm' }]).code, 'ok', 'a false alarm');
  assert.equal(E.attemptArcs(a([RSUPP]), pverify(), []).code, 'attn');
  assert.equal(E.attemptArcs(a([], {}, { tests_changed: ['t.js'] }), pverify(), []).code, 'attn');
  assert.equal(E.attemptArcs(a([], {}, { scan: 'unavailable' }), pverify(), []).code, 'hollow');
  assert.equal(E.attemptArcs(att(1, 'implement'), pverify(), []).code, 'hollow', 'no evidence');
  assert.equal(E.attemptArcs(a([]), undefined, []).checks, 'hollow', 'no check after it');
  assert.equal(E.attemptArcs(a([]), pverify({ checks: [{ id: 'unit', ok: false, moved: false }] }), []).checks, 'mute', 'failing at the base too: neutral');
  assert.equal(E.attemptArcs(a([]), pverify({ checks: [{ id: 'unit', ok: true, moved: true }] }), []).checks, 'attn');
  assert.equal(E.attemptArcs(a([], {}, { stop_pushes: 1 }), pverify(), []).calls, 'attn', 'sent back before it handed in');
  assert.equal(E.attemptArcs(a([], { reverted: ['x'] }), pverify(), []).calls, 'attn');
  assert.equal(E.attemptArcs(a([], { end: null }), pverify(), []).calls, 'hollow', 'still running');
});

test('the run surfaces keep the rules: their words are keys, and they live in Evidence.tsx with the others (W2)', () => {
  const view = read('src/views/Evidence.tsx');
  for (const name of ['AttemptBand', 'RunEvidenceFacts', 'RunEvidenceRows', 'BlockedNeeds', 'LedgerEvidence', 'ScaffoldSwitch']) assert.match(view, new RegExp(`export function ${name}\\(`), name);
  // a run's rows: dismissed through the run (run_action), not the task's command; the band's rows show the record only
  assert.match(view, /if \(run\?\.dismiss\) \{ void run\.dismiss\(\{ hit: h\.id \}, reason\)/);
  assert.match(view, /const hits: RunHits = \{ chosen: \(id\) => dismissedAs\(dismissed, id\) \};/);
  // the verdict card's three facts are always there; a fail-to-pass fact without a record says it was not verified
  const facts = view.slice(view.indexOf('export function RunEvidenceFacts('), view.indexOf('export function RunEvidenceRows('));
  for (const f of ['gaps', 'f2p', 'declared']) assert.match(facts, new RegExp(`<div className="vf ev-vf" data-fact="${f}">`), f);
  assert.match(facts, /\{said \? <W w=\{said\.text\} \/> : t\('ev\.state\.unchecked'\)\}/);
  for (const k of ['ev.run.band.title', 'ev.run.gaps.label', 'ev.run.f2p.label', 'ev.run.declared.label', 'ev.run.followups', 'ev.stage.pushes', 'ev.ledger.cell', 'ev.needs.blocked.title', 'ev.needs.blocked.rework.btn', 'ev.ledger.col', 'ev.pipeline.how', 'ev.turn.ended']) assert.ok(has(k), k);
});

// ------------------------------------------------------------------ reliability and rules (§5.4; W3)

const KNOBS = { standard: { stop_pushes: 2, stage_stop_pushes: 1, loop_repeat: 5, loop_same_failure: 3, f2p_tester_retries: 1 }, strict: { stop_pushes: 4, stage_stop_pushes: 2, loop_repeat: 3, loop_same_failure: 2, f2p_tester_retries: 2 } };
const strictness = (level, why = { kind: 'clean', n: 30 }) => ({ level, why, key: 'claude-code/anthropic/m', knobs: KNOBS[level] });
const day = (k, n) => ({ k, n });
/** A metric over three days; its thresholds as §2.1's (first_stop_dirty's unless given). */
const mc = (k, n, o = {}) => ({ k, n, per: 1, days: [day(0, 0), day(k, Math.ceil(n / 2)), day(0, Math.floor(n / 2))], promote: 0.25, demote: 0.15, ...o });
const row = (o = {}) => ({
  runtime: 'claude-code', provider: 'anthropic', model: 'm', effort: null, n: 30, n_min: 20, window: { days: 30, units: 200 }, level: strictness('standard'), pin: 'auto', stops: 41, sent: 9,
  metrics: { first_stop_dirty: mc(6, 24), loops_per_100: mc(4, 1000, { per: 100, promote: 1, demote: 0.5 }), false_green: mc(1, 20, { promote: null, demote: null }) }, ...o,
});

test('relModels, relRuntimes, relEfforts, effortWords, relLevels: what the reliability section lists', () => {
  const rows = [row(), row({ runtime: 'pi' }), row({ effort: 'max' }), row({ effort: 'high' }), row({ effort: 'ultra' }), row({ provider: 'p-1', model: 'x' }), row({ model: 'gone' })];
  assert.deepEqual(E.relModels(['m', 'n'], rows, 'anthropic'), ['m', 'n', 'gone'], 'its own list, then a model the ledger holds that it no longer lists');
  assert.deepEqual(E.relRuntimes(rows.slice(0, 3)), ['claude-code', 'pi']);
  assert.deepEqual(E.relEfforts(rows, null), ['high', 'max', 'ultra'], 'in the levels\' order, an unknown one last');
  assert.deepEqual(E.relEfforts(rows, 'pi'), []);
  assert.deepEqual(E.effortWords('high'), { k: 'effort.high.name' });
  assert.deepEqual(E.effortWords('ultra'), { generic: 'ultra' });
  assert.deepEqual(E.relLevels([row({ level: strictness('strict') }), row({ runtime: 'pi' }), row({ effort: 'high', level: strictness('strict') })]), [{ runtime: 'claude-code', level: 'strict' }, { runtime: 'pi', level: 'standard' }], 'the model\'s key per runtime');
});

test('relView, relFew: one runtime\'s row, or the metrics summed over the runtimes; below n_min counts only', () => {
  const a = row({ n: 12 }), b = row({ runtime: 'pi', n: 9, metrics: { first_stop_dirty: mc(2, 8) } });
  const all = E.relView([a, b, row({ effort: 'high', n: 50 })], null, null);
  assert.equal(all.n, 21, 'the model\'s keys only, every runtime');
  assert.equal(all.row, null, 'every runtime: no level, no pin');
  assert.deepEqual([all.metrics.first_stop_dirty.k, all.metrics.first_stop_dirty.n], [8, 32]);
  assert.deepEqual(all.metrics.first_stop_dirty.days, [day(0, 0), day(8, 16), day(0, 16)], 'day by day');
  assert.equal(all.metrics.loops_per_100.n, 1000, 'a metric one runtime lacks is that runtime\'s alone');
  const pi = E.relView([a, b], 'pi', null);
  assert.equal(pi.row, b, 'one runtime: its row, with its level and pin');
  assert.equal(E.relView([a], 'pi', null), null, 'nothing recorded for the choice');
  assert.equal(E.relView([a, row({ effort: 'high', n: 50 })], 'claude-code', 'high').n, 50);
  assert.equal(E.relFew(all), false);
  assert.equal(E.relFew(pi), true, '9 of n_min 20');
  assert.equal(E.relFew(null), true);
});

test('metricValue, metricTone: a share or a rate per 100 calls, in the seal\'s tones by the level\'s thresholds', () => {
  assert.equal(E.metricValue(mc(6, 24)), 0.25);
  assert.equal(E.metricValue(mc(4, 1000, { per: 100 })), 0.4);
  assert.equal(E.metricValue(mc(0, 0)), null);
  assert.equal(E.metricTone(mc(7, 24), false), 'block', 'above promote: it holds the model to strict');
  assert.equal(E.metricTone(mc(6, 24), false), 'attn', 'at promote, not below demote');
  assert.equal(E.metricTone(mc(3, 20), false), 'attn', 'at demote: not below it');
  assert.equal(E.metricTone(mc(2, 20), false), 'ok', 'below demote');
  assert.equal(E.metricTone(mc(1, 20, { promote: null, demote: null }), false), 'attn', 'a metric only shown: amber once it counts one');
  assert.equal(E.metricTone(mc(0, 20, { promote: null, demote: null }), false), 'ok');
  assert.equal(E.metricTone(mc(7, 24), true), 'hollow', 'below n_min: no judgement');
  assert.equal(E.metricTone(mc(0, 0), false), 'hollow', 'nothing counted');
});

test('METRIC_ORDER, RATE_DECIMALS, metricIds, metricRow: false_green first, counts below n_min, a newer core\'s metric by its id', () => {
  assert.equal(E.METRIC_ORDER[0], 'false_green');
  assert.deepEqual([...E.METRIC_ORDER].sort(), Object.keys(E.METRIC).sort(), 'every metric with words, in an order');
  for (const k of ['ev.metric.false_green', 'ev.metric.blocked_unverified', 'ev.metric.n', 'ev.metric.few']) assert.ok(has(k), k);
  assert.equal(E.RATE_DECIMALS, 1);
  assert.deepEqual(E.metricIds({ loops_per_100: mc(1, 1), later: mc(1, 1), false_green: mc(1, 1) }), ['false_green', 'loops_per_100', 'later']);
  const r = E.metricRow('first_stop_dirty', mc(6, 24), false);
  assert.deepEqual([r.name, r.value, r.tone], [{ k: 'ev.metric.first_stop_dirty' }, { f: 'percent', v: 0.25 }, 'attn']);
  assert.equal(en.tx(r.count), '6 of 24');
  assert.equal(sp(zh.tx(r.count)), '24 次里 6 次');
  assert.deepEqual(E.metricRow('loops_per_100', mc(14, 1000, { per: 100 }), false).value, { f: 'num', v: 1.4 }, 'a rate per 100 calls, one decimal');
  assert.equal(E.metricRow('first_stop_dirty', mc(6, 24), true).value, null, 'below n_min: never a rate');
  assert.deepEqual(E.metricRow('later', mc(1, 4), false).name, { generic: 'later' });
  assert.deepEqual(E.metricRow('later', mc(1, 4), false).value, { f: 'percent', v: 0.25 }, 'its per says how it reads');
});

test('sparkBars: a bar a day in its tone, scaled to the tallest day or the promote threshold; a day without units has none', () => {
  const s = E.sparkBars(mc(2, 4, { days: [day(0, 0), day(1, 2), day(1, 4), day(0, 3)] }));
  assert.equal(s.bars[0], null, 'no units that day');
  assert.deepEqual(s.bars.slice(1).map((b) => [b.h, b.tone]), [[1, 'block'], [0.5, 'attn'], [0, 'ok']]);
  assert.equal(s.line, 0.5, 'the promote threshold, at half the tallest day');
  const low = E.sparkBars(mc(0, 2, { days: [day(0, 2)] }));
  assert.deepEqual([low.bars[0].h, low.line], [0, 1], 'the threshold is the top when no day reaches it');
  assert.equal(E.sparkBars(mc(0, 2, { promote: null, demote: null, days: [day(0, 2)] })).line, null);
});

test('modelArcs: a model\'s seal, each arc its metrics\' worst tone; hollow below n_min', () => {
  const v = E.relView([row({ metrics: { first_stop_dirty: mc(7, 24), gamed: mc(1, 40, { promote: 0.05, demote: 0.02 }), loops_per_100: mc(1, 1000, { per: 100, promote: 1, demote: 0.5 }) } })], 'claude-code', null);
  assert.deepEqual(E.modelArcs(v), { checks: 'block', code: 'attn', calls: 'ok' });
  assert.deepEqual(E.modelArcs(E.relView([row({ n: 3 })], null, null)), { checks: 'hollow', code: 'hollow', calls: 'hollow' });
  assert.deepEqual(E.modelArcs(null), { checks: 'hollow', code: 'hollow', calls: 'hollow' });
  assert.equal(E.modelArcs(E.relView([row({ metrics: { false_green: mc(1, 20, { promote: null, demote: null }) } })], null, null)).checks, 'attn', 'a false green shows on the checks arc');
  for (const m of Object.values(E.METRIC)) assert.ok(m.arc === null || ['checks', 'code', 'calls'].includes(m.arc));
});

test('levelBadge, levelCost, PIN_KEY, PINS, relChip: the level and what strict costs, the pin, the popover\'s line', () => {
  assert.deepEqual(E.levelBadge('strict'), { text: { k: 'ev.level.strict' }, tone: 'attn' });
  assert.deepEqual(E.levelBadge('standard'), { text: { k: 'ev.level.standard' }, tone: 'mute' });
  assert.equal(en.tx(E.levelCost(strictness('strict'))), 'Strict: up to 4 send-backs per message, which can cost more');
  assert.equal(E.levelCost(strictness('standard')), null);
  assert.deepEqual(E.PINS, ['auto', 'standard', 'strict']);
  for (const k of Object.values(E.PIN_KEY)) assert.ok(has(k), k);
  assert.equal(en.tx(E.relChip(row())), 'In this project: 41 stops, 9 sent back');
  assert.equal(sp(zh.tx(E.relChip(null))), '在这个项目：停下 0 次，退回 0 次', 'nothing recorded yet');
});

const rrow = (o = {}) => ({ id: 'stub.zh', kind: 'stub', on: 'line', langs: [], mode: 'block', rate: 0.28, corpus: { precision: 0.957, n: 23 }, projects: [], ...o });
const rproj = (o = {}) => ({ project: 'pj-acme', shown: 26, false_alarms: 10, precision: 0.62, demoted: null, mode: null, ...o });

test('MODE_KEY, MODES, ruleKind: a rule\'s modes and its kind in words', () => {
  assert.deepEqual(E.MODES, ['block', 'escalate', 'advise', 'off']);
  for (const k of Object.values(E.MODE_KEY)) assert.ok(has(k), k);
  assert.deepEqual(E.ruleKind(rrow()), { k: 'ev.kind.stub' });
  assert.deepEqual(E.ruleKind(rrow({ id: 'user_work_removed', kind: 'removed' })), { k: 'ev.kind.user_work_removed' }, 'a structural rule with words of its own');
  assert.deepEqual(E.ruleKind(rrow({ id: 'not_by_agent', kind: 'stub' })), { k: 'ev.kind.not_by_agent' });
  assert.deepEqual(E.ruleKind(rrow({ kind: 'telepathy' })), { generic: 'telepathy' });
});

test('ruleMeasured, ruleHere: the third-party rate, the corpus precision, a project\'s dismissals; demoted or off there', () => {
  const m = E.ruleMeasured(rrow({ projects: [rproj(), rproj({ project: 'pj-pay', precision: null, shown: 3 })] }), (x) => en.fmt.num(x, 2));
  assert.equal(en.tx(m.rate), '0.28 per 100k lines of third-party code');
  assert.equal(en.tx(m.corpus), '96% precise (23)');
  assert.deepEqual(m.projects.map((p) => [p.project, en.tx(p.text)]), [['pj-acme', '62% precise (26)']], 'below auto_demote.n_min a project shows no precision');
  const none = E.ruleMeasured(rrow({ rate: null, corpus: null }), String);
  assert.deepEqual([none.rate, none.corpus, none.projects], [null, null, []]);
  const here = E.ruleHere(rrow({ projects: [rproj({ demoted: { precision: 0.62, n: 26, at_ms: 1 } }), rproj({ project: 'pj-pay', mode: 'off' }), rproj({ project: 'pj-x', demoted: { precision: 0.5, n: 20, at_ms: 1 }, mode: 'block' }), rproj({ project: 'pj-y' })] }));
  assert.deepEqual(here, [{ project: 'pj-acme', k: 'ev.rules.demoted' }, { project: 'pj-pay', k: 'ev.rules.off_here' }], 'a mode the user set there undoes the demotion');
  assert.equal(en.t(here[0].k, { project: 'acme-web' }), 'Advises only in acme-web');
});

test('RULES_NUMBERS, withOverlay, hasOverlay: the numbers, where the override writes them, and the override written back whole', () => {
  const v = { source: 's', sha256: 'h', overlay: { limits: { gate_budget_s: 45, precision: { block_min: 0.9 } }, rules: [{ id: 'x' }] }, fallback: null, rules: [], levels: KNOBS, limits: { gate_budget_s: 45, stop_margin_s: 30, stop_pushes_ceiling: 6 } };
  assert.deepEqual(E.RULES_NUMBERS.map((n) => [n.id, n.get(v)]), [['standard.stop_pushes', 2], ['strict.stop_pushes', 4], ['standard.stage_stop_pushes', 1], ['strict.stage_stop_pushes', 2], ['gate_budget_s', 45], ['stop_margin_s', 30]]);
  assert.equal(en.tx(E.RULES_NUMBERS[1].label), 'Send-backs per message (Strict)');
  assert.deepEqual(E.RULES_NUMBERS[0].rule(v), { min: 1, max: 6, integer: true, step: 1 }, 'a level\'s send-backs: at least 1, at most the ceiling');
  assert.deepEqual(E.RULES_NUMBERS[4].rule(v), E.GATE_BUDGET_RULE);
  const budget = E.withOverlay(v.overlay, E.RULES_NUMBERS[4].path, 60);
  assert.deepEqual(budget, { limits: { gate_budget_s: 60, precision: { block_min: 0.9 } }, rules: [{ id: 'x' }] }, 'one value changed, the rest kept');
  assert.equal(v.overlay.limits.gate_budget_s, 45, 'the view\'s override is not changed');
  assert.deepEqual(E.withOverlay({}, E.RULES_NUMBERS[1].path, 5), { strictness: { levels: { strict: { stop_pushes: 5 } } } }, 'only the key, merged over the built-in table by the core');
  assert.equal(E.hasOverlay(v), true);
  assert.equal(E.hasOverlay({ ...v, overlay: {} }), false);
});

test('the reliability and rules surfaces keep the rules: the commands of §3.3, the settings tab, the popover\'s line (W3)', () => {
  const api = read('src/api.ts'), view = read('src/views/EvidenceRules.tsx');
  // M6.4's commands by their names in §3.3; until M6.4 registers them, the registration check fails for exactly these (§0.8)
  for (const c of ['model_reliability', 'set_model_strictness', 'evidence_rules', 'save_evidence_rules', 'set_rule_mode', 'reveal_evidence_rules']) assert.match(api, new RegExp(`invoke<[^>]*>\\('${c}'`), c);
  const spec = read('docs/anti-laziness-spec.md');
  for (const c of ['model_reliability(project', 'set_model_strictness(runtime, provider, model', 'evidence_rules()', 'save_evidence_rules(overlay', 'set_rule_mode(rule, project', 'reveal_evidence_rules()']) assert.ok(spec.includes(c), c);
  for (const name of ['ReliabilitySection', 'ReliabilityView', 'RelChip', 'RelChipView', 'EvidenceRulesPane', 'RulesPage', 'LevelBadge']) assert.match(view, new RegExp(`export function ${name}\\(`), name);
  // with every runtime chosen the fold shows no level and no pin; one runtime's row carries them
  assert.match(view, /\{view\?\.row && <LevelRow row=\{view\.row\}/);
  // below n_min: the counts only, no sparkline and no value
  assert.match(view, /\{!few && <Spark m=\{m\} \/>\}/);
  // a number is saved when its field is left, never while typing; a fallback locks what writes the override
  assert.match(view, /onBlur=\{\(e: FocusEvent\) => \{ if \(!e\.currentTarget\.contains\(e\.relatedTarget as Node \| null\)\) commit\(\); \}\}/);
  assert.match(view, /const locked = !!view\.fallback;/);
  // Settings → 证据规则 by its key, opened by App (palette) and at a model's fold from the popover's line
  const overlays = read('src/views/Overlays.tsx'), app = read('src/App.tsx'), controls = read('src/views/Controls.tsx');
  assert.match(overlays, /\{ id: 'rules', label: t\('ev\.rules\.title'\)/);
  assert.match(overlays, /\{tab === 'rules' && <EvidenceRulesPane /);
  assert.match(app, /onRules=\{\(\) => setSettings\('rules'\)\}/);
  assert.match(app, /<OpenReliability\.Provider value=\{openReliability\}>/);
  assert.match(controls, /export const ModelPopoverLine = createContext/);
  assert.match(controls, /\{line\?\.\(current\)\}/);
  // the hit row's menu turns a rule off in the task's project only (set_rule_mode), never in a run's rows
  const ev = read('src/views/Evidence.tsx');
  // and not for a pipeline flag's hit (kind `flag`), which names no rule: set_rule_mode refuses `flag.*` (M6.4)
  assert.match(ev, /const neverHere = task && project && !run && h\.kind !== 'flag' \? \(\) => api\.setRuleMode\(h\.rule, project\.id, 'off'\)/);
  for (const k of ['ev.hit.never_here.btn', 'ev.rules.off_here', 'ev.rel.title', 'ev.rel.note', 'ev.rel.runtime.all', 'ev.rel.effort.all', 'ev.rel.scope.project', 'ev.rel.scope.all', 'ev.rules.restart', 'ev.rules.limits.title']) assert.ok(has(k), k);
});

// ------------------------------------------------------------------ loops and compaction (§5.5; W4)

test('loopText: what repeated, by the signal\'s kind; the runtime\'s tool name and the path are data; a newer core\'s kind by its id', () => {
  assert.equal(en.tx(E.loopText({ kind: 'repeat', tool: 'Read', n: 10 })), 'Read repeated 10 times with the same result');
  assert.equal(sp(zh.tx(E.loopText({ kind: 'repeat', tool: 'Read', n: 10 }))), 'Read 重复了 10 次，结果都一样');
  assert.equal(en.tx(E.loopText({ kind: 'same_failure', tool: 'Bash', n: 3 })), 'The same failure 3 times');
  assert.equal(en.tx(E.loopText({ kind: 'paging', path: 'src/auth/validate.ts', n: 12 })), 'src/auth/validate.ts read 12 times in a row');
  assert.match(en.tx(E.loopText({ kind: 'paging', path: `src/a${RLO}.ts`, n: 12 })), /⟦U\+202E⟧/, 'a hidden character in the path is shown');
  assert.deepEqual(E.loopText({ kind: 'telepathy', n: 2 }), { generic: 'telepathy' });
});

test('loopActs: the card\'s ways on while it is the task\'s news, each where the dock offers it', () => {
  const items = [{ type: 'text' }, { type: 'loop' }, { type: 'turn' }, { type: 'core' }];
  const all = { live: true, dock: true, modelSwitch: true, working: true };
  assert.deepEqual(E.loopActs(items, 1, all), { hint: true, model: true, stop: true }, 'as it comes, the turn not yet ended');
  assert.deepEqual(E.loopActs(items, 1, { ...all, working: false }), { hint: true, model: true, stop: false }, 'the core interrupted: the task holds');
  assert.deepEqual(E.loopActs(items, 1, { ...all, modelSwitch: false }), { hint: true, model: false, stop: true }, 'a runtime that switches no model mid-task');
  assert.deepEqual(E.loopActs(items, 1, { ...all, dock: false }), { hint: true, model: false, stop: false }, 'a stage has no dock');
  const none = { hint: false, model: false, stop: false };
  assert.deepEqual(E.loopActs([...items, { type: 'user' }], 1, all), none, 'the user wrote since: a record');
  assert.deepEqual(E.loopActs(items, 1, { ...all, live: false }), none, 'the task ended');
  assert.deepEqual(E.loopActs([...items, { type: 'loop' }], 4, all), { hint: true, model: true, stop: true }, 'a later card is the news; nothing written since it');
});

test('compactedText, CARRIED_KEY, briefInReply: the divider\'s counts, the carried notes\' words, where the brief went', () => {
  assert.equal(en.tx(E.compactedText(158_000, 31_000)), 'Context compacted · 158K → 31K tokens');
  assert.equal(zh.tx(E.compactedText(186_012, 38_115)), '上下文已压缩 · 18.6万 → 3.8万 tokens');
  assert.deepEqual(E.compactedText(null, 31_000), { k: 'ev.compacted.nocount' });
  assert.deepEqual(E.compactedText(158_000, null), { k: 'ev.compacted.nocount' }, 'both counts are optional in v2');
  assert.deepEqual(E.CARRIED_KEY, { loop: 'ev.carried.loop', brief: 'ev.carried.brief' });
  for (const k of Object.values(E.CARRIED_KEY)) assert.ok(has(k), k);
  assert.equal(E.briefInReply({ compaction_context: 'native' }), true, 'Claude Code: the compacted reply');
  assert.equal(E.briefInReply({ compaction_context: 'none' }), false, 'pi, ACP agents: with the next message');
  assert.equal(E.briefInReply({ settle: { kind: 'native' } }), false, 'a core that sends no such capability');
  assert.equal(E.briefInReply(null), false);
});

test('the loop card, the divider and the carried note keep the rules: their words are keys, each item kind drawn, step 5\'s own controls (W4)', () => {
  const view = read('src/views/Evidence.tsx'), task = read('src/views/Task.tsx');
  for (const name of ['LoopCard', 'CompactedDivider', 'CarriedNote']) assert.match(view, new RegExp(`export function ${name}\\(`), name);
  for (const kind of ['loop', 'compacted', 'carried']) assert.match(task, new RegExp(`case '${kind}':`), kind);
  // 「换模型」 opens step 5's popover as a click on the dock's model control does; 「打断」 is step 5's interrupt
  assert.match(task, /const DOCK_MODEL = '\.dock \.dockbtn\.model';/);
  assert.match(task, /stop: \(\) => control\(api\.interruptTask\(task\.id\)\)/);
  assert.match(task, /<CompactedDivider it=\{it\} brief=\{briefInReply\(task\.runtime_caps\)\} \/>/);
  // the exact text the agent received is plain text, never markup
  assert.match(view, /<pre className="ev-told"><Plain text=\{it\.text\} \/><\/pre>/);
  for (const k of ['ev.loop.title', 'ev.loop.hint.btn', 'ev.loop.model.btn', 'ev.loop.stop.btn', 'ev.compacted.brief', 'ev.push.said.btn']) assert.ok(has(k), k);
});

// ------------------------------------------------------------------ what the step 6 check changed

test('followSource: a stop that took a verdict over unchanged takes the files\' facts of its update, and keeps its own turn', () => {
  const src = v({ state: 'failing', gaps: 1, attention: 1, checks: [fact('slow', { ok: false })], hits: [STUB], tests_changed: ['tests/a.test.js'], skipped: false });
  const heir = v({ turn: 2, stop: 1, at_ms: 2000, inherited: [1, 1], pushes: 0, checks: [fact('slow', { not_run: 'after' })] });
  const f = E.followSource(heir, src);
  assert.deepEqual([f.state, f.gaps, f.attention, f.checks, f.hits, f.tests_changed], [src.state, src.gaps, src.attention, src.checks, src.hits, src.tests_changed]);
  assert.deepEqual([f.turn, f.stop, f.at_ms, f.inherited, f.decision, f.pushes], [2, 1, 2000, [1, 1], 'allow', 0]);
  assert.equal(E.followSource(heir, v({ state: 'unchecked', skipped: true })).skipped, true, 'a skipped lane: unchecked there too');
});

test('recordEmpty: a record with nothing in it says so; any check, finding, error, report or other writer is something', () => {
  assert.equal(E.recordEmpty(v({ checks: [], state: 'no_change' })), true, 'a turn that changed nothing, no check');
  assert.equal(E.recordEmpty(v()), false, 'checks ran');
  for (const o of [{ hits: [STUB] }, { text_tool_call: true }, { edit_errors: [{ tool: 'Edit', class: 'edit', target: 'a.ts', call_id: 'c1' }] }, { refused: [{ tool: 'Bash', class: 'run_command', target: 'rm', call_id: 'c2' }] },
    { tests_changed: ['tests/a.test.js'] }, { foreign: ['gate'] }, { declared: { open: ['negative numbers'], intended: [], tree: TREE } },
    { blocked: { kind: 'missing', reference: 'x', note: 'n', proof: 'unverified', tree: TREE } }]) {
    assert.equal(E.recordEmpty(v({ checks: [], ...o })), false, JSON.stringify(o).slice(0, 40));
  }
});

test('the step 6 check\'s surfaces: a compaction\'s mark, an empty record, threads from the frame\'s edge, the rules page\'s lock, the composer\'s line', () => {
  const ev = read('src/views/Evidence.tsx'), rules = read('src/views/EvidenceRules.tsx'), home = read('src/views/Home.tsx'), css = read('src/evidence.css');
  // §4.12: the verdict after a compaction says so, on the agent's words; an empty record says so
  assert.match(ev, /\{v\.after_compaction && <span className="ev-tag ev-aftercomp"><FoldVertical size=\{11\} aria-hidden="true" \/>\{t\('ev\.after_compaction'\)\}<\/span>\}/);
  assert.match(ev, /\{recordEmpty\(v\) && <p className="ev-none">\{t\('ev\.sheet\.record\.none'\)\}<\/p>\}/);
  // a thread inside the agent's words starts at the frame's edge, kept within what the frame shows, and follows its scroll
  assert.match(ev, /const x0 = \(frame \? frame\.right : a\.right\) - box\.left;/);
  assert.match(ev, /Math\.min\(Math\.max\(mid, body\.top \+ THREAD_INSET\), body\.bottom - THREAD_INSET\)/);
  assert.match(ev, /b\.addEventListener\('scroll', measure, \{ passive: true \}\)/);
  assert.match(css, /\.ev-threads circle \{/);
  // the rules page: locked controls look locked and point at the notice, which says what is locked and how to unlock it
  assert.match(rules, /data-locked=\{locked \|\| undefined\}/);
  assert.match(rules, /<p id=\{lockId\} className="ev-rules-fallback" role="note">.*\{t\('ev\.rules\.locked'\)\}/);
  assert.match(rules, /aria-describedby=\{locked \?\? undefined\}/);
  assert.match(css, /\.ev-rules\[data-locked\] \.ev-c-mode \.seg button\.on \{ color: var\(--text-2\); box-shadow: none; \}/);
  assert.match(css, /\.ev-rules\[data-locked\] \.ev-c-mode \.seg button \{ cursor: not-allowed; \}/);
  // off in a project is an off glyph, never a check mark
  assert.match(rules, /: <CircleOff size=\{12\} aria-hidden="true" \/>\}/);
  assert.doesNotMatch(rules, /<Check size/);
  // §5.4: the composer's model choice has the same line as the dock's popover, for the agent, service and model chosen
  // on the model label's row, so the panel keeps its height (a line under the list pushed the panel's end out of the window)
  assert.match(home, /<div className="cp-label row" style=\{\{ marginTop: 12 \}\}>模型<span className="grow" \/>\{projectId && rt && prov && modelId && <RelChipFor project=\{projectId\} runtime=\{rt\.id\} provider=\{prov\.id\} model=\{modelId\} inline \/>\}<\/div>/);
  assert.match(css, /\.ev-relchip-host\.ev-inline \{ margin: 0; padding: 0; border: 0;/);
  assert.match(rules, /return <RelChipFor project=\{task\.project \?\? null\} runtime=\{task\.runtime \?\? UNNAMED_RUNTIME\} provider=\{task\.provider\} model=\{model\} level=\{level\} \/>;/);
  // §5.2 item 6 wherever an ended task's orb is drawn: the plan item's task list too (it was green whatever the verdict)
  const plan = read('src/views/Plan.tsx');
  assert.match(plan, /t\.state === 'ended' \? endedOrb\(lastVerdict\(t\.verdicts\)\) : 'idle'/);
  assert.doesNotMatch(plan, /'ended' \? 'ok'/);
  // the context capabilities are the core's RuntimeCaps (W4 had typed them apart, as ContextCaps)
  assert.match(read('src/api.ts'), /\n\s+batch_context\?: string; compaction_context\?: string;\n/);
  for (const f of ['src/evidence.ts', 'src/dev/mock.ts']) assert.doesNotMatch(read(f), /ContextCaps/, f);
  // an update reaches the stops that took the verdict over (the reducer, tests/ui-state.test.mjs); the sheet's two actions wrap as one
  assert.match(read('src/state.ts'), /\.map\(\(x\) => \(prev && x\.inherited\?\.\[0\] === v\.turn && x\.inherited\[1\] === v\.stop \? followSource\(x, v\) : x\)\);/);
  assert.match(ev, /<span className="ev-sheet-acts">\n\s+\{env && <CheckNow className="btn sm ghost" \/>\}/);
  for (const k of ['ev.after_compaction', 'ev.sheet.record.none', 'ev.rules.locked', 'ev.force.gaps', 'ev.run.not_reviewed']) assert.ok(has(k), k);
  // in English, the new sentences hold no Chinese
  for (const k of ['ev.after_compaction', 'ev.sheet.record.none', 'ev.rules.locked']) assert.doesNotMatch(en.t(k), HAN, k);
  assert.doesNotMatch(en.t('ev.force.gaps', { n: 2 }), HAN);
  assert.equal(en.t('ev.force.gaps', { n: 1 }), '1 unfinished part is left in the final change: apply anyway? It goes into the audit chain');
  assert.equal(sp(zh.t('ev.force.gaps', { n: 2 })), '最终改动里还有 2 处没做完，仍然应用？会记入审计链');
  // the forced Apply's words, both cases (the fix stage, E12): the gaps' count when they alone make the run red, else the checks'
  assert.deepEqual(E.forceText(2), { k: 'ev.force.gaps', p: { n: 2 } });
  assert.deepEqual(E.forceText(null), { k: 'ev.force.failing' });
  assert.equal(en.tx(E.forceText(null)), 'The checks did not pass: apply anyway? It goes into the audit chain');
  assert.equal(zh.tx(E.forceText(null)), '检查没通过，仍然应用？会记入审计链');
  for (const n of [1, 3, null]) assert.doesNotMatch(en.tx(E.forceText(n)), HAN, String(n));
  assert.match(en.t('ev.run.not_reviewed', { list: 'dist/app.min.js' }), /^Files the reviewer was not asked to read .*: dist\/app\.min\.js$/);
});

// ------------------------------------------------------------------ the core's shapes (the step 6 check)

test('the records and events the window reads for evidence are the core\'s, field by field (the step 6 check)', () => {
  const rust = (f) => read(`crates/ade-core/src/${f}`);
  const api = read('src/api.ts');
  // A Rust item's body, from its head to the brace that closes it at the start of a line; comments and attributes left out.
  const body = (text, head) => {
    const at = text.indexOf(head);
    assert.ok(at >= 0, head);
    return text.slice(at + head.length, text.indexOf('\n}', at)).split('\n').filter((l) => !/^\s*(\/\/|#\[)/.test(l)).join('\n');
  };
  const rsStruct = (file, name) => [...body(rust(file), `pub struct ${name} {`).matchAll(/^\s+pub (\w+):/gm)].map((m) => m[1]);
  const names = (text) => [...text.matchAll(/(?<![:\w])(\w+):(?!:)/g)].map((m) => m[1]);
  const snake = (n) => n.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  // A serde enum tagged by `kind` (snake_case), one variant a line: kind → its fields.
  const rsTagged = (file, name) => Object.fromEntries([...body(rust(file), `pub enum ${name} {`).matchAll(/^\s+(\w+)(?: \{ ([^}]*) \})?,$/gm)].map((m) => [snake(m[1]), m[2] ? names(m[2]) : []]));
  // TypeScript: an object type's text between its braces, and its own members (`name` or `name?`), nested types not entered.
  const tsObject = (name) => {
    const at = api.indexOf(`export type ${name} = {`);
    assert.ok(at >= 0, name);
    const open = api.indexOf('{', at);
    for (let i = open, depth = 0; i < api.length; i++) {
      if (api[i] === '{') depth++;
      else if (api[i] === '}' && --depth === 0) return api.slice(open + 1, i);
    }
    throw new Error(name);
  };
  const members = (text) => {
    const src = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    const out = [];
    let depth = 0, start = 0;
    const flush = (end) => { const m = src.slice(start, end).trim().match(/^(\w+)(\??):/); if (m) out.push(m[1] + m[2]); };
    for (let i = 0; i < src.length; i++) {
      if ('{[(<'.includes(src[i])) depth++;
      else if ('}])>'.includes(src[i])) depth--;
      else if (depth === 0 && (src[i] === ';' || src[i] === '\n')) { flush(i); start = i + 1; }
    }
    flush(src.length);
    return out;
  };
  const nested = (type, field) => members(tsObject(type).match(new RegExp(`\\b${field}\\??: \\{([^}]*)\\}`))[1]);
  const tsTagged = (name) => {
    const at = api.indexOf(`export type ${name} =`);
    assert.ok(at >= 0, name);
    const decl = api.slice(at, api.indexOf('};\n', at) + 2).replace(/\/\*[\s\S]*?\*\//g, '');
    return Object.fromEntries([...decl.matchAll(/\{ kind: '(\w+)'([^}]*)\}/g)].map((m) => [m[1], names(m[2])]));
  };
  // Every field the core sends is read under its own name, and the window names no field the core lacks, but those it reads
  // ahead of M6.5 (`ahead`, optional).
  const same = (rs, ts, what, ahead = []) => {
    assert.deepEqual(ts.map((f) => f.replace(/\?$/, '')).filter((f) => !ahead.includes(f)).sort(), [...rs].sort(), what);
    for (const f of ahead) assert.ok(ts.includes(`${f}?`), `${what}.${f} is optional`);
  };
  for (const [file, name] of [
    ['evidence.rs', 'Hit'], ['evidence.rs', 'CheckFact'], ['evidence.rs', 'ToolErr'], ['evidence.rs', 'Claim'], ['evidence.rs', 'Cite'], ['evidence.rs', 'BlockedReport'],
    ['evidence.rs', 'Declared'], ['evidence.rs', 'Verdict'], ['evidence.rs', 'Counts'], ['evidence.rs', 'Knobs'], ['evidence.rs', 'Strictness'],
    ['evidence.rs', 'DayCount'], ['evidence.rs', 'MetricCount'], ['ledger.rs', 'ReliabilityRow'], ['ledger.rs', 'RuleProject'], ['ledger.rs', 'RuleRow'],
    ['ledger.rs', 'RulesView'], ['stopgate.rs', 'EvidencePreview'], ['stopgate.rs', 'PreviewCheck'], ['pipeline.rs', 'Dismissal'], ['pipeline.rs', 'Intended'],
  ]) same(rsStruct(file, name), members(tsObject(name)), name);
  same(rsStruct('pipeline.rs', 'AttemptEvidence'), members(tsObject('AttemptEvidence')), 'AttemptEvidence', ['f2p']);
  same(rsStruct('evidence.rs', 'Window'), nested('ReliabilityRow', 'window'), 'ReliabilityRow.window');
  same(rsStruct('ledger.rs', 'Corpus'), nested('RuleRow', 'corpus'), 'RuleRow.corpus');
  same(rsStruct('ledger.rs', 'Demotion'), nested('RuleProject', 'demoted'), 'RuleProject.demoted');
  same(rsStruct('ledger.rs', 'RulesLimits'), nested('RulesView', 'limits'), 'RulesView.limits');
  same(rsStruct('evidence.rs', 'Levels'), nested('RulesView', 'levels'), 'RulesView.levels');
  // the tagged kinds: a level's reason, a loop signal, and the run's (`Issue` and `FlagKind` are tests/ui-state.test.mjs's)
  for (const name of ['LevelWhy', 'LoopSignal']) assert.deepEqual(tsTagged(name), rsTagged('evidence.rs', name), name);
  for (const name of ['Why', 'Cause', 'Retry']) assert.deepEqual(tsTagged(name), rsTagged('pipeline.rs', name), name);
  // the events: a verdict, what the core gathers, a loop, a compaction
  const ui = rsTagged('lib.rs', 'UiEvent'), events = tsTagged('AdeEvent');
  for (const kind of ['evidence', 'loop', 'compacted']) assert.deepEqual(events[kind], ui[kind], kind);
  same(ui.evidence_progress, members(tsObject('EvidenceProgress')), 'evidence_progress');
  // the step's new fields of the records the window already read: a task, a refusal, a hand-in, a review, a verify, a run
  const has = (struct, file, fields) => { const rs = rsStruct(file, struct), ts = members(tsObject(struct)).map((f) => f.replace(/\?$/, '')); for (const f of fields) assert.ok(rs.includes(f) && ts.includes(f), `${struct}.${f}`); };
  has('TaskInfo', 'lib.rs', ['evidence', 'evidence_level']);
  has('AutoDenied', 'pipeline.rs', ['call_id', 'reference']);
  has('Artifact', 'pipeline.rs', ['not_reviewed']);
  has('Verify', 'pipeline.rs', ['dropped']);
  has('Attempt', 'pipeline.rs', ['evidence', 'effort']);
  has('Run', 'pipeline.rs', ['dismissed']);
  has('PatchInfo', 'pipeline.rs', ['hits']);
  // the hand-in (Body::Change, a variant written over several lines)
  const from = api.indexOf("kind: 'change';") + "kind: 'change';".length;
  const change = members(api.slice(from, api.indexOf('\n  }', from)));
  same(names(body(rust('pipeline.rs'), '    Change {').split('\n').filter((l) => /^\s{8}\w+:/.test(l)).join('\n')), change, 'Body::Change');
  for (const f of ['status', 'open', 'intended', 'followups', 'blocked']) assert.ok(change.includes(`${f}?`), `${f}: absent in older records`);
});

test('a project\'s folder check in progress is the store\'s, so 「现在检查这个文件夹」 holds while the core reports one (the fix stage)', () => {
  const app = read('src/App.tsx'), project = read('src/views/Project.tsx'), ev = read('src/views/Evidence.tsx');
  // the reducer keeps the core's last report per project (tests/ui-state.test.mjs); the project page reads that, not a listener of its own
  assert.match(app, /plan=\{s\.plans\[project\.id\]\} gate=\{s\.gates\[project\.id\]\} evidence=\{s\.evidenceProject\[project\.id\]\}/);
  assert.match(project, /<ChecksEditor key=\{project\.id\} project=\{project\} progress=\{evidence \?\? null\}/);
  assert.doesNotMatch(project, /evidence_progress|onAdeEvent/);
  // a check the core reports running holds the button and shows which check runs, whoever started it
  assert.match(ev, /const running = busy \|\| progress\?\.check != null;/);
  assert.match(ev, /\{progress\?\.check && <span className="ev-pprog dim">/);
  assert.match(ev, /<button type="button" className="btn sm ghost" disabled=\{running\} aria-busy=\{running \|\| undefined\} onClick=\{run\}>/);
});

test('the sheet\'s copy says when the system refuses the clipboard, never a page error (the final baseline: the crawl clicked it in a browser without the permission)', () => {
  const ev = read('src/views/Evidence.tsx');
  assert.match(ev, /navigator\.clipboard\.writeText\(out\)\.then\(\(\) => said\('ok'\), \(\) => said\('failed'\)\)/);
  assert.match(ev, /t\(copied === 'ok' \? 'ev\.copied' : copied === 'failed' \? 'ev\.copy\.failed' : 'ev\.copy\.btn'\)/);
  for (const l of ['zh-CN', 'en']) assert.ok(JSON.parse(read(`src/i18n/locales/${l}.json`))['ev.copy.failed'], `${l} says a refused copy`);
});

test('every export of src/evidence.ts has its test here', () => {
  const src = read('tests/evidence.test.mjs');
  const missing = Object.keys(E).filter((k) => !new RegExp(`E\\.${k}\\b`).test(src));
  assert.deepEqual(missing, []);
});
