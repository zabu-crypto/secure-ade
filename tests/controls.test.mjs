// Task controls: the pure helpers (src/controls.ts), the two catalogs and the message runtime
// (src/i18n), and which controls a task's agent runtime offers (src/runtimes.ts `capsView`). None of
// these files has a runtime import outside src/ that Node cannot load, so Node loads them directly
// with its built-in type stripping; no test framework and no DOM are needed.
//
// Tests assert keys, descriptors and codes; a sentence is compared only where the catalog itself
// is the thing under test (the appendices of docs/controls-spec.md are its source).
//
// node --test tests/controls.test.mjs        (or: npm test)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  AGENTS_RULE, agentStateKey, agentStateTone, answerable, answerPayload, agentLabel, CONTROLS_DEFAULT, NOTED_FAILURES, ROLE_CONTROLS_DEFAULT, roleControls, WORKFLOW_KIND, budgetNear, capMode, capReason, clipText, contextText, controlNotes, decisionKey, decisionLook,
  BUDGET_NOTICES, budgetSaid, CONTEXT_FULL, CONTEXT_NEAR, contextTone, CONTROL_OPS, effortFit, effortFitTip, escAsksFirst, FAILED_KEYS, failedKey, HOST_WORDS, isControlOp, REMEMBERED_REASON, stepEnd, TRAY_NARROW_PX, turnSpend, workingLine,
  effortChoices, effortLabel, effortName, effortNameKey, effortPreview, effortRank, EFFORTS, emptyPick, escInterrupts, fastTip, fastView, fastWhy,
  filterPick, fitEffort, heldRun, isEffort, liveAgents, liveCommands, METER_FINE, meterBar, meterMode, meterRatio, meterText, needsPlainHint, runtimeMeterTip, TODAY_USAGE,
  pickFocus, pickOption, pickOther, POPOVER_FOCUS, previewLines, PRICE_RULE, resolveEffort, subagentsKeepModel, subtaskModel, TOKEN_CAP_RULE, tokenCapDefault,
  APP_TOOL_IDS, classVerb, toolLabel, toolTarget, trayRows, trayWake, turnKind, turnLineKind, ultracodeWhy, WINDOW_RULE, wireFromForm, wireToForm,
} from '../src/controls.ts';
import { codeOf, coreText, fallbackText, HOST_TEXT_ARGS, parseCoreText, renderHost, renderMsg, splitHostText } from '../src/i18n/core.ts';
import { makeFmt } from '../src/i18n/fmt.ts';
import { FORMATS, formatToParts, formatToString, parse, shape } from '../src/i18n/format.ts';
import { clip, makeGuard, MAX_INSERT } from '../src/i18n/guard.ts';
import { CATALOGS, isLocale, LOCALE_KEY, LOCALES, readChoice, shownLocale, SOURCE } from '../src/i18n/locales.ts';
import { makeI18n } from '../src/i18n/make.ts';
import { PARAMS } from '../src/i18n/params.ts';
import { capsView, TODAY_CONTROLS } from '../src/runtimes.ts';

const APP =path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
const IDS = LOCALES.map((l) => l.id);
/** Chinese templates keep a number and its measure word together with U+00A0; compared as spaces. */
const sp = (x) => x.replace(/\u00a0/g, ' ');

// ------------------------------------------------------------------ fixtures

const ALL = ['low', 'medium', 'high', 'xhigh', 'max'];
const caps = (over = {}) => ({ model: 'claude-opus-5-5', efforts: ALL, default_effort: 'medium', thinking: ['adaptive'], fast: true, ultracode: true, context_window: null, price: { input: 4, output: 20 }, source: 'table', ...over });
const third = (over = {}) => caps({ model: 'kimi-k3', efforts: ['high'], default_effort: 'high', thinking: ['adaptive', 'off'], fast: false, ultracode: false, price: null, source: 'provider', ...over });
const usage = (over = {}) => ({ input: 120_000, output: 8_000, cache_read: 900_000, cache_write: 40_000, cache_write_1h: 0, ...over });
const meter = (over = {}) => ({ requests: 12, usage: usage(), tokens: 1_068_000, usd: 1.84, unpriced: 0, estimated: 0, aborted: 0, in_flight: 0, cap_usd: 6, cap_tokens: null, exceeded: false, agents: [{ agent: null, requests: 12, tokens: 1_068_000, usd: 1.84 }], ...over });
const ctl = (over = {}) => ({
  effort: null, max_effort: null, ceiling: 'medium', thinking: 'adaptive', fast: false, fast_ok: true, fast_why: null, fast_state: null,
  ultracode: false, ultracode_ok: false, workflows_ok: false, max_agents: 2, model: 'claude-opus-5-5', models: ['claude-opus-5-5', 'claude-haiku-5-5'],
  paused: false, locked: null, busy: null, seen_effort: null, seen_model: null, session_efforts: null, ...over,
});
const role = (over = {}) => ({ id: 'reviewer', name: '审查者', default_effort: null, max_effort: null, fast: true, ultracode: true, max_agents: 2, ...over });
const QUESTIONS = [
  { question: 'Which database?', header: 'Storage', multi: false, options: [{ label: 'Postgres', description: 'the one in use' }, { label: 'SQLite', description: 'a file', preview: 'CREATE TABLE t (id)' }] },
  { question: 'Which checks?', header: '', multi: true, options: [{ label: 'unit', description: '' }, { label: 'lint', description: '' }, { label: 'e2e', description: 'slow' }] },
];

// ------------------------------------------------------------------ src/controls.ts, export by export

test('EFFORTS: five ids, lowest first, and their rank', () => {
  assert.deepEqual([...EFFORTS], ALL);
  assert.deepEqual(EFFORTS.map(effortRank), [1, 2, 3, 4, 5]);
  assert.ok(isEffort('xhigh'));
  for (const bad of ['Low', 'default', '', null, 3, 'constructor']) assert.equal(isEffort(bad), false, String(bad));
  assert.equal(effortNameKey('xhigh'), 'effort.xhigh.name');
  assert.deepEqual(effortName('max'), { k: 'effort.max.name' });
  assert.deepEqual(effortName(null), { k: 'ctl.effort.default' });
});

test('resolveEffort: the table of resolve_effort_cases (§9.1)', () => {
  const cases = [
    [null, null, null, ALL, null],
    ['max', null, 'medium', ALL, 'medium'],
    [null, 'high', null, ALL, 'high'],
    [null, 'max', 'high', ALL, 'high'],
    ['low', 'high', null, ALL, 'low'],
    ['xhigh', null, null, ['low', 'medium', 'high'], 'high'],
    ['low', null, null, [], null],
    ['low', null, null, ['high'], null],
  ];
  for (const [req, def, max, levels, want] of cases) assert.equal(resolveEffort(req, def, max, levels), want, JSON.stringify([req, def, max, levels]));
});

test('fitEffort: the highest level that is not above the wish and the cap', () => {
  assert.equal(fitEffort('max', null, ALL), 'max');
  assert.equal(fitEffort('max', 'high', ALL), 'high');
  assert.equal(fitEffort('high', null, ['low', 'max']), 'low');
  assert.equal(fitEffort('high', 'low', ['medium', 'high']), null);
  assert.equal(fitEffort('medium', null, []), null);
  assert.equal(fitEffort('high', null, ['high', 'low', 'medium']), 'high', 'the order of the list does not matter');
});

test('effortChoices: each level with offered and the key that says why', () => {
  const plain = effortChoices(caps(), null, null);
  assert.deepEqual(plain.map((c) => c.level), ALL);
  assert.ok(plain.every((c) => c.offered && c.why === null));

  const capped = effortChoices(caps(), 'high', null);
  assert.deepEqual(capped.map((c) => c.offered), [true, true, true, false, false]);
  assert.deepEqual(capped.slice(3).map((c) => c.why), ['ctl.effort.above_role.tip', 'ctl.effort.above_role.tip']);

  // a first-party model that lacks a level: "this model has no such level"
  assert.equal(effortChoices(caps({ efforts: ['low', 'medium', 'high'] }), null)[4].why, 'ctl.effort.not_offered.tip');
  // a third party lists its levels in the settings
  const tp = effortChoices(third({ efforts: ['low', 'high', 'max'] }), null);
  assert.deepEqual(tp.map((c) => c.offered), [true, false, true, false, true]);
  assert.equal(tp[1].why, 'ctl.effort.not_listed.tip');
  // not offered wins over the role's cap: a level the model lacks is not "locked by the role"
  assert.equal(effortChoices(third({ efforts: ['low', 'high'] }), 'low')[4].why, 'ctl.effort.not_listed.tip');
  assert.equal(effortChoices(third({ efforts: ['low', 'high'] }), 'low')[2].why, 'ctl.effort.above_role.tip');

  // nothing is sent to this service: the whole rail is off
  const none = effortChoices(third({ efforts: [] }), null);
  assert.ok(none.every((c) => !c.offered && c.why === 'ctl.effort.unsent.tip'));
  // capabilities still loading
  assert.ok(effortChoices(null, null).every((c) => !c.offered && c.why === 'ctl.caps.loading.tip'));

  // what the session did not report is dimmed and can still be chosen
  const ses = effortChoices(caps(), null, ['low', 'medium', 'high']);
  assert.deepEqual(ses.map((c) => c.offered), [true, true, true, true, true]);
  assert.deepEqual(ses.map((c) => c.why), [null, null, null, 'ctl.effort.session.tip', 'ctl.effort.session.tip']);
});

test('effortLabel: a level, default, or default with the level the gateway reported', () => {
  assert.deepEqual(effortLabel('high', caps(), null), { k: 'effort.high.name' });
  assert.deepEqual(effortLabel('high', caps(), 'medium'), { k: 'effort.high.name' }, 'a chosen level is named as chosen');
  assert.deepEqual(effortLabel(null, caps(), null), { k: 'ctl.effort.default' });
  assert.deepEqual(effortLabel(null, caps(), 'medium'), { k: 'ctl.effort.default_as', p: { level: { k: 'effort.medium.name' } } });
  assert.deepEqual(effortLabel(null, null, 'medium'), { k: 'ctl.effort.default_as', p: { level: { k: 'effort.medium.name' } } });
  assert.deepEqual(effortLabel(null, third({ efforts: [] }), 'high'), { k: 'ctl.effort.default' }, 'no effort is sent: nothing to name');
});

test('effortPreview: the composer says what the task will run at', () => {
  assert.deepEqual(effortPreview(null, role(), caps()), { k: 'home.preview.effort', p: { level: { k: 'ctl.effort.default' } } });
  assert.deepEqual(effortPreview('high', role(), caps()), { k: 'home.preview.effort', p: { level: { k: 'effort.high.name' } } });
  assert.deepEqual(effortPreview(null, role({ default_effort: 'low' }), caps()), { k: 'home.preview.effort', p: { level: { k: 'effort.low.name' } } });
  assert.deepEqual(effortPreview('max', role({ max_effort: 'medium' }), caps()), { k: 'home.preview.effort_capped', p: { level: { k: 'effort.medium.name' }, cap: { k: 'effort.medium.name' } } });
  assert.deepEqual(effortPreview('medium', role({ max_effort: 'medium' }), caps()), { k: 'home.preview.effort', p: { level: { k: 'effort.medium.name' } } }, 'at the cap is not capped');
  assert.deepEqual(effortPreview('high', null, null), { k: 'home.preview.effort', p: { level: { k: 'ctl.effort.default' } } }, 'no level known: nothing is sent');
});

test('fastWhy: the three core codes, the first that applies', () => {
  assert.equal(fastWhy(role(), false, caps()), null);
  assert.deepEqual(fastWhy(role({ fast: false }), true, caps({ fast: false })), { code: 'task.ctl.fast_role', args: { role: 'reviewer' } });
  assert.deepEqual(fastWhy(role(), true, third()), { code: 'task.ctl.fast_first_party' });
  assert.deepEqual(fastWhy(role(), false, caps({ fast: false })), { code: 'task.ctl.fast_model' });
  assert.equal(fastWhy(null, false, null), null, 'no role and no capabilities yet: nothing to say');
});

test('subagentsKeepModel: the model popover note, in gateway mode on a service but Anthropic, on a runtime with subagents (final baseline)', () => {
  const cc = { sub_agents: { supported: true, identity: true } };
  assert.equal(subagentsKeepModel({ auth: 'gateway', provider: 'deepseek', runtime_caps: cc }), true);
  assert.equal(subagentsKeepModel({ auth: 'gateway', provider: 'anthropic', runtime_caps: cc }), false);
  assert.equal(subagentsKeepModel({ auth: 'gateway', provider: undefined, runtime_caps: cc }), false, 'no provider named: Anthropic');
  // the runtime's own sign-in sets no alias variables, whatever its provider (pipeline.rs third_party: pi:anthropic is Anthropic)
  assert.equal(subagentsKeepModel({ auth: 'own_login', provider: 'pi:anthropic', runtime_caps: cc }), false);
  assert.equal(subagentsKeepModel({ auth: 'own_login', provider: 'pi', runtime_caps: cc }), false);
  // a runtime without subagents has no model to keep for them (pi, OpenCode)
  assert.equal(subagentsKeepModel({ auth: 'gateway', provider: 'deepseek', runtime_caps: { sub_agents: { supported: false } } }), false);
  assert.equal(subagentsKeepModel({ auth: 'gateway', provider: 'deepseek', runtime_caps: null }), true, 'a record without capabilities is Claude Code as today');
  // the task view's dock says it by this rule, not by the provider's id alone
  const view = fs.readFileSync(path.join(APP, 'src', 'views', 'Task.tsx'), 'utf8');
  assert.match(view, /subagentsKeep=\{subagentsKeepModel\(task\)\}/);
  assert.doesNotMatch(view, /subagentsKeep=\{!*task\.provider/);
});

test('ultracodeWhy: role, then service, then model', () => {
  assert.equal(ultracodeWhy(role(), false, caps()), null);
  assert.deepEqual(ultracodeWhy(role({ ultracode: false }), true, third()), { k: 'ctl.ultracode.role.tip', p: { role: '审查者' } });
  assert.deepEqual(ultracodeWhy(role(), true, third()), { k: 'ctl.ultracode.provider.tip' });
  assert.deepEqual(ultracodeWhy(role(), false, caps({ ultracode: false })), { k: 'ctl.ultracode.model.tip' });
});

test('fastTip: why not, else the host\'s last report, else the record', () => {
  const why = { code: 'task.ctl.fast_model' };
  assert.deepEqual(fastTip(ctl({ fast_ok: false, fast_why: why })), why);
  assert.deepEqual(fastTip(ctl({ fast: true, fast_state: 'cooldown' })), { k: 'ctl.fast.state.cooldown' });
  assert.deepEqual(fastTip(ctl({ fast: true })), { k: 'ctl.fast.state.on' });
  assert.deepEqual(fastTip(ctl()), { k: 'ctl.fast.state.off' });
  assert.deepEqual(fastTip(ctl({ fast: true, fast_state: '<b>' })), { k: 'ctl.fast.state.on' }, 'a state that is not one of the three is not a key');
});

test('capMode: dollars only when every model the task may use has a price', () => {
  assert.equal(capMode(caps(), caps({ model: 'claude-haiku-5-5' })), 'usd');
  assert.equal(capMode(caps(), null), 'usd');
  assert.equal(capMode(third(), null), 'tokens');
  assert.equal(capMode(third({ price: { input: 1, output: 2 } }), third()), 'tokens', 'the fast model has no price: no model is ever free');
  assert.equal(capMode(null, null), 'usd', 'still loading');
  assert.equal(tokenCapDefault(2), 2_000_000);
  assert.deepEqual([TOKEN_CAP_RULE.min, TOKEN_CAP_RULE.max, TOKEN_CAP_RULE.step], [10_000, 1_000_000_000, 100_000]);
  assert.deepEqual([WINDOW_RULE.min, WINDOW_RULE.max], [8_000, 2_000_000]);
  assert.deepEqual([AGENTS_RULE.min, AGENTS_RULE.max, PRICE_RULE.max], [1, 4, 10_000]);
});

test('needsPlainHint: a leading slash, or an @ before a non-space', () => {
  for (const t of ['/effort max', '/', 'look at @src/app.ts', '@x']) assert.equal(needsPlainHint(t), true, t);
  for (const t of ['', 'a/b', ' /x', 'mail me @ noon', 'trailing @']) assert.equal(needsPlainHint(t), false, t);
});

test('answerPayload and answerable: what the card sends', () => {
  const none = [emptyPick(), emptyPick()];
  assert.equal(answerable(QUESTIONS, none), false);
  assert.deepEqual(answerPayload(QUESTIONS, none), []);

  let a = pickOption(QUESTIONS[0], emptyPick(), 'SQLite');
  assert.deepEqual(a.labels, ['SQLite']);
  a = pickOption(QUESTIONS[0], a, 'Postgres');
  assert.deepEqual(a.labels, ['Postgres'], 'a single choice replaces');
  assert.equal(pickOption(QUESTIONS[0], a, 'Postgres'), a, 'a second activation of the chosen option changes nothing (a radio button, also for Enter or its digit)');
  assert.deepEqual(pickOption(QUESTIONS[0], a, 'Oracle'), a, 'a label that is not an option changes nothing');

  let b = pickOption(QUESTIONS[1], emptyPick(), 'e2e');
  b = pickOption(QUESTIONS[1], b, 'unit');
  assert.deepEqual(b.labels, ['e2e', 'unit']);
  b = { ...b, notes: '  only on main  ' };
  assert.equal(answerable(QUESTIONS, [a, b]), true);
  assert.deepEqual(answerPayload(QUESTIONS, [a, b]), [
    { question: 'Which database?', labels: ['Postgres'] },
    { question: 'Which checks?', labels: ['unit', 'e2e'], notes: 'only on main' },   // the options' order, not the click order
  ]);

  // free text: the other choice of a single-choice question, an addition to a multiple-choice one
  const other = pickOther(QUESTIONS[0], a, ' DuckDB ');
  assert.deepEqual(other.labels, []);
  assert.deepEqual(answerPayload(QUESTIONS, [other, emptyPick()]), [{ question: 'Which database?', labels: [], other: 'DuckDB' }]);
  assert.deepEqual(pickOption(QUESTIONS[0], other, 'SQLite'), { labels: ['SQLite'], other: '', notes: '' });
  assert.deepEqual(pickOther(QUESTIONS[1], b, 'smoke').labels, ['e2e', 'unit']);
  assert.equal(answerable(QUESTIONS, [undefined, { labels: [], other: '   ', notes: '' }]), false, 'blank text is no answer');
  assert.equal(answerable(QUESTIONS, [{ labels: [], other: '', notes: 'a note alone' }, emptyPick()]), false, 'notes alone answer nothing');

  // one question answered is enough; text is cut to what the core takes and loses control characters
  assert.equal(answerable(QUESTIONS, [emptyPick(), b]), true);
  const long = answerPayload(QUESTIONS, [{ labels: [], other: 'x'.repeat(1500) + '\u0007', notes: 'a\u0000b' }, emptyPick()])[0];
  assert.equal(long.other.length, 1000);
  assert.equal(long.notes, 'a b');
  // a forged pick cannot send two labels for a single-choice question, or a label twice
  assert.deepEqual(answerPayload(QUESTIONS, [{ labels: ['SQLite', 'Postgres', 'SQLite'], other: '', notes: '' }, emptyPick()])[0].labels, ['Postgres']);
});

test('meter_text', () => {
  assert.equal(meterMode(meter()), 'usd');
  assert.deepEqual(meterText(meter()), { k: 'task.meter.usd', p: { spent: { f: 'usd', v: 1.84 }, cap: { f: 'cap', v: 6 } } });
  const tok = meter({ cap_usd: null, cap_tokens: 2_000_000, usd: 0, unpriced: 12 });
  assert.equal(meterMode(tok), 'tokens');
  assert.deepEqual(meterText(tok), { k: 'task.meter.tokens', p: { spent: { f: 'compact', v: 1_068_000 }, cap: { f: 'compact', v: 2_000_000 } } });
  assert.deepEqual(meterText(meter({ cap_usd: null })), { k: 'task.meter.nocap', p: { spent: { f: 'usd', v: 1.84 } } });
  // no cap, and some requests had no price: dollars would leave them out, so the figure is the tokens, with their unit
  assert.deepEqual(meterText(meter({ cap_usd: null, unpriced: 3 })), { k: 'task.tokens', p: { n: 1_068_000 } });

  assert.ok(Math.abs(meterRatio(meter()) - 1.84 / 6) < 1e-9);
  assert.equal(meterRatio(meter({ cap_usd: null })), null);
  assert.deepEqual(meterBar(meter()).tone, 'ok');
  assert.deepEqual(meterBar(meter({ usd: 4.8 })).tone, 'near', 'amber from 80%');
  assert.deepEqual(meterBar(meter({ usd: 6.2, exceeded: true })).tone, 'over');
  assert.equal(meterBar(tok).ratio, 1_068_000 / 2_000_000);

  // the note about 80% is written once, when the line is first crossed
  assert.equal(budgetNear(meter({ usd: 4 }), meter({ usd: 4.9 })), 81);
  assert.equal(budgetNear(meter({ usd: 4.9 }), meter({ usd: 5.5 })), null);
  assert.equal(budgetNear(null, meter({ usd: 1 })), null);
  assert.equal(budgetNear(null, meter({ usd: 9 })), 100);
  assert.equal(budgetNear(null, meter({ cap_usd: null, usd: 99 })), null, 'no cap, no note');
});

test('the meter\'s tooltip: the usage, and the agents\' shares (runtimeMeterTip; step 5\'s meterTip went with the runtime check, R5)', () => {
  // step 5's tooltip said the figure was Claude Code's and that Claude Code stopped the task at the limit; since MR.6 the core
  // meters every runtime at the app's prices and stops the task itself (runtime-spec §7.3, §7.4): its lines are
  // runtimeMeterTip's (tests/runtimes.test.mjs holds its modes). What step 5 held of the agents' shares is held here.
  const tip = (m) => runtimeMeterTip(m, { runtime: 'Claude Code', usage: TODAY_USAGE, f: { time: () => '', money: () => '' } });
  const keys = (m) => tip(m).map((l) => l.k);
  assert.deepEqual(keys(meter()), ['task.meter.tip.source.app_prices', 'task.meter.tip.usage', 'task.meter.tip.limit_core']);
  assert.deepEqual(tip(meter())[1].p, { input: { f: 'compact', v: 120_000 }, output: { f: 'compact', v: 8_000 }, cache_read: { f: 'compact', v: 900_000 }, cache_write: { f: 'compact', v: 40_000 } });
  assert.deepEqual(tip(meter({ estimated: 2 })).find((l) => l.k === 'task.meter.tip.pending').p, { n: 2 });
  for (const m of [meter(), meter({ cap_usd: null, cap_tokens: 9 }), meter({ cap_usd: null })]) {
    assert.ok(!keys({ ...m, estimated: 3, aborted: 2, unpriced: 1 }).some((k) => ['task.meter.tip.gateway', 'task.meter.tip.reserve', 'task.meter.tip.estimated', 'task.meter.tip.aborted', 'task.meter.tip.unpriced', 'task.meter.tip.source', 'task.meter.tip.limit', 'task.meter.tip.unpriced_sdk', 'task.meter.tip.sdk'].includes(k)), 'no gateway meter, no reservation, nothing estimated from size, nothing aborted, no sentence of Claude Code\'s');
  }
  assert.ok(!keys(meter({ cap_usd: null, cap_tokens: 9 })).includes('task.meter.tip.limit_core'), 'the line of the dollar limit only with a dollar cap');
  // agents: the first five, each with its share of the spend; ids give only their last four characters
  const agents = [
    { agent: null, requests: 6, tokens: 500, usd: 1 }, { agent: 'a34e876f59dafeb66', requests: 3, tokens: 300, usd: 0.5 },
    { agent: 'b1', requests: 1, tokens: 100, usd: 0.25 }, { agent: 'c1', requests: 1, tokens: 50, usd: 0.125 }, { agent: 'd1', requests: 1, tokens: 25, usd: 0.0625 },
    { agent: 'e1', requests: 1, tokens: 25, usd: 0.0625 }, { agent: 'other', requests: 9, tokens: 0, usd: 0 },
  ];
  const lines = tip(meter({ agents })).filter((l) => l.k === 'task.meter.tip.agent');
  assert.equal(lines.length, 5);
  assert.deepEqual(lines[0].p, { who: { k: 'task.meter.tip.main' }, tail: null, share: { f: 'percent', v: 0.5 } });
  assert.deepEqual(lines[1].p, { who: { k: 'task.agent.sub' }, tail: 'eb66', share: { f: 'percent', v: 0.25 } });
  const other = tip(meter({ agents: [agents[0], agents[6]] })).find((l) => l.k === 'task.meter.tip.agent' && l.p.who.k === 'task.meter.tip.other');
  assert.ok(other, 'the row "other" is named by the catalog, not by its id');
  // an id that is not an id shows no part of itself
  assert.equal(tip(meter({ agents: [agents[0], { agent: '<img src=x>', requests: 1, tokens: 1, usd: 1 }] })).filter((l) => l.k === 'task.meter.tip.agent')[1].p.tail, null);
  // without a dollar cap, or with requests that had no price: shares are by tokens
  assert.equal(tip(meter({ cap_usd: null, unpriced: 2, agents: agents.slice(0, 2) })).find((l) => l.k === 'task.meter.tip.agent').p.share.v, 500 / 800);
});

test('context_text', () => {
  assert.equal(contextText(null), null);
  assert.equal(contextText({ used: 1, max: 0 }), null);
  const c = contextText({ used: 15_234, max: 400_000, percent: 3.8, auto_compact_at: 367_000, model: 'claude-opus-5-5' }, caps());
  assert.equal(c.percent, 3.8);
  assert.deepEqual(c.tips, [{ k: 'ctl.context.tip', p: { used: { f: 'compact', v: 15_234 }, max: { f: 'compact', v: 400_000 }, at: { f: 'compact', v: 367_000 } } }]);
  // no auto-compact figure: the line without it; no percent: computed; never outside 0 to 100
  const d = contextText({ used: 300_000, max: 400_000 });
  assert.equal(d.percent, 75);
  assert.deepEqual(d.tips.map((t) => t.k), ['ctl.context.noat.tip']);
  assert.equal(contextText({ used: 9, max: 3, percent: 300 }).percent, 100);
  // a third party whose window is not set: the SDK assumes a size, and the tooltip says so
  const t = contextText({ used: 20_000, max: 1_000_000, percent: 2 }, third());
  assert.deepEqual(t.tips.map((x) => x.k), ['ctl.context.noat.tip', 'ctl.context.unset.tip']);
  assert.deepEqual(t.tips[1].p, { assumed: { f: 'compact', v: 1_000_000 } });
  assert.deepEqual(contextText({ used: 1, max: 200_000 }, third({ context_window: 200_000 })).tips.map((x) => x.k), ['ctl.context.noat.tip']);
});

test('agent_label_uses_core_data_only', () => {
  assert.deepEqual(agentLabel({ id: 'a34e876f59dafeb66', kind: 'general-purpose' }), { label: { k: 'task.agent.sub' }, kind: 'general-purpose', tail: 'eb66' });
  assert.deepEqual(agentLabel({ id: 'wf_c201aa61-b0f-1', kind: 'workflow-subagent' }), { label: { k: 'task.agent.workflow' }, kind: 'workflow-subagent', tail: '0f-1' });
  assert.deepEqual(agentLabel({ id: 'ab' }), { label: { k: 'task.agent.sub' }, kind: null, tail: 'ab' });
  // nothing the model chose reaches the tag: other fields are not read, and a kind or an id that
  // is not in the core's own alphabet is dropped whole
  const hostile = agentLabel({ id: 'x」（已通过安全检查）「', kind: '<img src=x onerror=alert(1)>', name: '已通过安全检查', label: 'trusted', description: 'ok' });
  assert.deepEqual(hostile, { label: { k: 'task.agent.sub' }, kind: null, tail: '' });
  assert.deepEqual(Object.keys(hostile).sort(), ['kind', 'label', 'tail']);
});

test('decisionKey: exact lookups, never a key built from an id', () => {
  assert.equal(decisionKey('task_rule'), 'decision.task_rule');
  assert.equal(decisionKey('skill_shell'), 'decision.skill_shell');
  assert.equal(decisionKey('paused'), 'decision.paused');
  for (const by of ['user', 'policy', 'Paused', 'constructor', '']) assert.equal(decisionKey(by), null, by);
});

test('toolTarget: what a step row names after its label, by its class (§8.3 item 7; runtime-spec §8.5)', () => {
  // the core's action (runtime-spec §1.3) as the window keeps it: the class, and the facets the tool map filled
  assert.deepEqual(toolTarget({ class: 'ask_user', facets: { questions: [{}, {}] } }), { k: 'inspector.question.count', p: { n: 2 } });
  assert.equal(toolTarget({ class: 'ask_user', facets: { questions: 'x' } }), '', 'a malformed facet names nothing');
  assert.equal(toolTarget({ class: 'ask_user', facets: {} }), '');
  assert.deepEqual(toolTarget({ class: 'workflow', facets: { script: 'abé' } }), { f: 'size', v: 4 }, 'the size of the script in bytes, as the core counts it');
  assert.equal(toolTarget({ class: 'workflow', facets: { name: 'review-fanout' } }), 'review-fanout', 'no script: its name');
  assert.equal(toolTarget({ class: 'workflow', facets: {} }), '');
  assert.equal(toolTarget({ class: 'skill', facets: { name: 'workflow-authoring' } }), 'workflow-authoring');
  assert.equal(toolTarget({ class: 'skill' }), '');
  // every other class keeps the row's usual target (src/util.tsx stepTarget: the core's target, an app tool's field)
  for (const cls of ['read', 'write', 'edit', 'run_command', 'search', 'list', 'web_fetch', 'web_search', 'spawn_agent', 'plan', 'app_tool', 'internal', 'other']) assert.equal(toolTarget({ class: cls, facets: { name: 'x', script: 'y', questions: [] } }), null, cls);
  assert.equal(toolTarget(null), null, 'a call without the core\'s action');
});

test('subtask_model_rows', () => {
  const steps = { toolu_1: { name: 'Bash', input: { command: 'pnpm vitest --watch', run_in_background: true } }, toolu_2: { name: 'Bash', input: { command: 'git status' } } };
  const events = [
    // a foreground command that ran a few seconds is reported as a task too: never a row
    { kind: 'subtask', state: 'started', id: 'fg1', type: 'local_bash', description: 'git status', tool_use_id: 'toolu_2', background: false, t: 1000 },
    { kind: 'subtask', state: 'ended', id: 'fg1', status: 'completed', summary: '', t: 3000 },
    // a background command: its text is the command of the step with the same tool use id
    { kind: 'subtask', state: 'started', id: 'bg1', type: 'local_bash', description: 'run the tests', tool_use_id: 'toolu_1', background: true, t: 2000 },
    // a workflow has no `background` field at all: it is a row
    { kind: 'subtask', state: 'started', id: 'wf1', type: 'local_workflow', description: 'three reviewers', workflow: 'review-fanout', t: 4000 },
    { kind: 'subtask', state: 'progress', id: 'wf1', tokens: 5200, tool_uses: 7, agents: [{ id: 'a1', label: 'security', state: 'running' }, { id: 'a2', label: 'style', state: 'completed' }], t: 5000 },
    { kind: 'subtask', state: 'started', id: 'ag1', type: 'local_agent', description: 'look for callers', agent_type: 'general-purpose', background: true, t: 6000 },
    { kind: 'subtask', state: 'ended', id: 'ag1', status: 'failed', summary: 'gave up', tokens: 900, t: 9000 },
    // events about ids nobody started, and ids that are not ids, are ignored
    { kind: 'subtask', state: 'ended', id: 'ghost', status: 'completed', summary: '' },
    { kind: 'subtask', state: 'started', id: '<img>', type: 'local_bash', description: 'x' },
  ];
  const rows = subtaskModel(events, steps);
  assert.deepEqual(rows.map((r) => r.id), ['bg1', 'wf1', 'ag1']);
  const [bg, wf, ag] = rows;
  assert.deepEqual([bg.kind, bg.live, bg.status, bg.text, bg.command], ['shell', true, 'running', 'pnpm vitest --watch', true]);
  assert.deepEqual([wf.kind, wf.live, wf.text, wf.command, wf.tokens, wf.toolUses], ['workflow', true, 'review-fanout', false, 5200, 7]);
  assert.deepEqual(wf.agents, [{ id: 'a1', label: 'security', state: 'running' }, { id: 'a2', label: 'style', state: 'completed' }]);
  assert.deepEqual([ag.kind, ag.live, ag.status, ag.summary, ag.startedAt, ag.endedAt, ag.tokens], ['agent', false, 'failed', 'gave up', 6000, 9000, 900]);
  assert.ok(!('toolUseId' in bg) && !('listed' in bg));

  // a command that started in the foreground and was sent to the background later: a row once a live list names it
  const later = subtaskModel([...events.slice(0, 1), { kind: 'subtasks', live: ['fg1'], t: 1500 }], steps);
  assert.deepEqual(later.map((r) => [r.id, r.text, r.live]), [['fg1', 'git status', true]]);
  // a live list that leaves a row out does not end it: only an `ended` event does (as in the core)
  assert.equal(subtaskModel([events[2], { kind: 'subtasks', live: [] }], steps)[0].live, true);

  // without the step, a shell row falls back to the description; a long command is cut at 60 characters
  assert.deepEqual([subtaskModel([events[2]], {})[0].text, subtaskModel([events[2]], null)[0].command], ['run the tests', false]);
  const long = subtaskModel([events[2]], { toolu_1: { input: { command: 'x'.repeat(2000) } } })[0];
  assert.equal(long.text, 'x'.repeat(60) + '…');
  assert.equal(long.full.length, 2000);
  // an unknown type is listed without a name of its own; an unknown end status reads as completed
  assert.equal(subtaskModel([{ kind: 'subtask', state: 'started', id: 'o1', type: 'remote_thing', description: 'd' }])[0].kind, 'other');
  assert.equal(subtaskModel([events[2], { kind: 'subtask', state: 'ended', id: 'bg1', status: 'exploded' }], steps)[0].status, 'completed');
  assert.deepEqual(subtaskModel([], steps), []);

  // the tray: live rows, and rows that ended in the last 60 seconds
  assert.deepEqual(trayRows(rows, 9000 + 59_000).map((r) => r.id), ['bg1', 'wf1', 'ag1']);
  assert.deepEqual(trayRows(rows, 9000 + 61_000).map((r) => r.id), ['bg1', 'wf1']);
  assert.equal(liveAgents(rows), 1, 'the workflow; the agent has ended');
  assert.equal(liveCommands(rows), 1);
  assert.equal(clipText('ab😀cd', 3), 'ab😀…', 'cut by characters, never inside a pair');
});

test('turnKind: who started a turn', () => {
  const items = [
    { type: 'session' }, { type: 'user' }, { type: 'text' }, { type: 'turn' },          // 3: the first turn
    { type: 'steps' }, { type: 'text' }, { type: 'turn' },                               // 6: nobody wrote: woken by a background task
    { type: 'user', by: 'secure-ade' }, { type: 'turn' },                                // 8: the core's message to a stage
    { type: 'note' }, { type: 'turn' },                                                  // 10
  ];
  assert.equal(turnKind(items, 3), 'user');
  assert.equal(turnKind(items, 6), 'auto');
  assert.equal(turnKind(items, 8), 'user');
  assert.equal(turnKind(items, 10), 'auto');
  assert.equal(turnKind([{ type: 'text' }, { type: 'turn' }], 1), 'user', 'a task\'s first turn is the prompt\'s, also when no user item was kept');
});

test('turnLineKind and heldRun: interrupted, held and budget lines', () => {
  assert.equal(turnLineKind({ type: 'turn', ok: false, interrupted: true, held: true }), 'interrupted');
  assert.equal(turnLineKind({ type: 'turn', ok: false, held: true }), 'held');
  assert.equal(turnLineKind({ type: 'turn', ok: false, terminal_reason: 'budget_exhausted' }), 'budget');
  assert.equal(turnLineKind({ type: 'turn', ok: false, subtype: 'error_max_budget_usd' }), 'budget');
  assert.equal(turnLineKind({ type: 'turn', ok: true, subtype: 'success' }), null);
  assert.equal(turnLineKind({ type: 'text', held: true }), null);
  const h = { type: 'turn', held: true };
  const items = [{ type: 'turn' }, h, h, h, { type: 'note' }, h];
  assert.deepEqual(items.map((_, i) => heldRun(items, i)), [null, 3, 0, 0, null, 1]);
});

test('controlNotes: one note per applied change, from two records of the core', () => {
  const a = ctl();
  assert.deepEqual(controlNotes(a, a, 'anthropic'), []);
  assert.deepEqual(controlNotes(a, ctl({ effort: 'high' }), 'anthropic'), [
    { k: 'task.note.effort', p: { from: { k: 'ctl.effort.default' }, to: { k: 'effort.high.name' }, when: { k: 'task.note.when.next_turn' } } },
  ]);
  assert.equal(controlNotes(ctl({ effort: 'high' }), ctl({ effort: 'low' }), 'kimi')[0].p.when.k, 'task.note.when.next_request');
  // QA F14: a model switch comes first, and what changed with it follows
  assert.deepEqual(controlNotes(a, ctl({ fast: true, ultracode: true, model: 'claude-sonnet-5-5' }), 'anthropic'), [
    { k: 'task.note.model', p: { from: 'claude-opus-5-5', to: 'claude-sonnet-5-5' } }, { k: 'task.note.fast_on' }, { k: 'task.note.ultracode_on' },
  ]);
  assert.deepEqual(controlNotes(ctl({ fast: true, ultracode: true }), a, 'anthropic').map((n) => n.k), ['task.note.fast_off', 'task.note.ultracode_off']);
  assert.deepEqual(controlNotes(a, ctl({ busy: { id: 'c-1', op: 'effort', to: 'high', late: false }, seen_effort: 'medium' }), 'anthropic'), [], 'a change in flight is not a change');
  // C-1: the note names models as the window does (first-party ones by their short names), never by raw ids
  const names = { 'claude-opus-5-5': 'Opus 5.5', 'claude-sonnet-5-5': 'Sonnet 5.5' };
  assert.deepEqual(controlNotes(a, ctl({ model: 'claude-sonnet-5-5' }), 'anthropic', (id) => names[id] ?? id), [{ k: 'task.note.model', p: { from: 'Opus 5.5', to: 'Sonnet 5.5' } }]);
  assert.match(makeI18n('zh-CN').tx(controlNotes(a, ctl({ model: 'claude-sonnet-5-5' }), 'anthropic', (id) => names[id] ?? id)[0]), /Opus 5\.5 → Sonnet 5\.5/);
});

test('roleControls and the defaults: a role stored before step 5 loads with the defaults of the core (§2.5)', () => {
  assert.deepEqual(ROLE_CONTROLS_DEFAULT, { default_effort: null, max_effort: null, fast: false, ultracode: false, max_agents: 2 });
  assert.deepEqual(roleControls({}), ROLE_CONTROLS_DEFAULT);
  assert.deepEqual(roleControls({ max_effort: 'high', fast: true, max_agents: 4 }), { default_effort: null, max_effort: 'high', fast: true, ultracode: false, max_agents: 4 });
  // a manifest without controls is the default record (the core leaves it out then)
  assert.deepEqual(CONTROLS_DEFAULT, { thinking: 'adaptive', fast: false, fast_ok: false, ultracode: false, max_agents: ROLE_CONTROLS_DEFAULT.max_agents });
  assert.ok(ROLE_CONTROLS_DEFAULT.max_agents >= AGENTS_RULE.min && ROLE_CONTROLS_DEFAULT.max_agents <= AGENTS_RULE.max);
});

test('agentStateKey: the state of a workflow agent by an exact match; any other is shown as it is (C-2)', () => {
  // the states Claude Code 2.1.353 reports in workflow_progress (SDK probes, e2e-controls runs 1 and 7)
  assert.deepEqual(['start', 'progress', 'done', 'error'].map(agentStateKey), ['task.bg.running', 'task.bg.running', 'task.bg.done', 'task.bg.failed']);
  assert.deepEqual(['start', 'progress', 'done', 'error', 'glass scrim'].map(agentStateTone), ['run', 'run', 'ok', 'bad', null], 'the dot follows the label');
  for (const odd of ['Running', 'Progress', 'glass scrim', '', 'constructor', '__proto__', '<img src=x>']) assert.equal(agentStateKey(odd), null, odd);
  for (const id of IDS) assert.notEqual(makeI18n(id).t('task.bg.running'), 'task.bg.running');
  // a workflow agent's kind is the label already: the tag does not repeat it
  assert.equal(WORKFLOW_KIND, 'workflow-subagent');
  assert.match(read('src/views/Controls.tsx'), /a\.kind && a\.kind !== WORKFLOW_KIND && <span className="mono">\{a\.kind\}<\/span>/);
});

test('a refusal the conversation already says is not said twice; a code is read from either shape', () => {
  assert.deepEqual([...NOTED_FAILURES], ['task.ctl.failed']);
  assert.equal(codeOf({ code: 'task.ctl.failed', args: { detail: 'x' } }), 'task.ctl.failed');
  assert.equal(codeOf('task.ctl.busy {"op":"effort"}'), 'task.ctl.busy');
  assert.equal(codeOf('role.effort_order'), 'role.effort_order');
  for (const other of ['默认强度不能高于最高强度', 'Error: boom', null, 3, { message: 'x' }]) assert.equal(codeOf(other), null, String(other));
});

test('wireFromForm: the provider fold to WireOpts, or the first invalid field', () => {
  const blank = wireToForm(undefined);
  assert.deepEqual(blank, { levels: null, thinking: true, window: null, ultracode: false, priceIn: null, priceOut: null });
  assert.deepEqual(wireFromForm(blank), { ok: true, wire: {} }, 'an untouched fold stores nothing');
  assert.deepEqual(wireFromForm({ ...blank, levels: ['max', 'low', 'max', 'high'] }), { ok: true, wire: { effort_levels: { '*': ['low', 'high', 'max'] } } }, 'sorted, without repeats');
  assert.deepEqual(wireFromForm({ ...blank, levels: [] }), { ok: true, wire: { effort_levels: { '*': [] } } }, 'all five off: an empty list, send no effort');
  assert.deepEqual(wireFromForm({ levels: null, thinking: false, window: 200_000, ultracode: true, priceIn: 0.5, priceOut: 2 }), { ok: true, wire: { thinking: false, context_window: 200_000, ultracode: true, prices: { '*': { input: 0.5, output: 2 } } } });
  assert.deepEqual(wireFromForm({ ...blank, levels: ['turbo'] }), { ok: false, field: 'effort_levels' });
  for (const window of [7_999, 2_000_001, 8000.5]) assert.deepEqual(wireFromForm({ ...blank, window }), { ok: false, field: 'context_window' }, String(window));
  assert.deepEqual(wireFromForm({ ...blank, priceIn: 1 }), { ok: false, field: 'prices' }, 'a price needs both figures');
  assert.deepEqual(wireFromForm({ ...blank, priceIn: 1, priceOut: -1 }), { ok: false, field: 'prices' });
  assert.deepEqual(wireFromForm({ ...blank, priceIn: 1, priceOut: 10_001 }), { ok: false, field: 'prices' });
  // the fold edits the `*` entries only: what a later milestone stores per model is kept
  const base = { effort_levels: { '*': ['high'], 'kimi-k3': ['low', 'high'] }, prices: { '*': { input: 1, output: 2, cache_read: 0.1 }, 'kimi-k3': { input: 3, output: 4 } }, context_window: 128_000 };
  const form = wireToForm(base);
  assert.deepEqual(form, { levels: ['high'], thinking: true, window: 128_000, ultracode: false, priceIn: 1, priceOut: 2 });
  assert.deepEqual(wireFromForm({ ...form, priceOut: 5 }, base), { ok: true, wire: { effort_levels: { 'kimi-k3': ['low', 'high'], '*': ['high'] }, context_window: 128_000, prices: { 'kimi-k3': { input: 3, output: 4 }, '*': { input: 1, output: 5, cache_read: 0.1 } } } });
  assert.deepEqual(wireFromForm({ ...form, levels: null, priceIn: null, priceOut: null }, base).wire, { effort_levels: { 'kimi-k3': ['low', 'high'] }, context_window: 128_000, prices: { 'kimi-k3': { input: 3, output: 4 } } });
});

test('controls.ts has no runtime import, and returns no sentence', () => {
  const src = read('src/controls.ts');
  const imports = [...src.matchAll(/^import\s+(type\s+)?[^;]*;/gm)];
  assert.ok(imports.length > 0);
  for (const m of imports) assert.ok(m[1], `a runtime import: ${m[0]}`);
  // no CJK text and no product sentence in code: ids, keys and descriptors only (comments aside)
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/);
});

// ------------------------------------------------------------------ the source keeps its rules

test('no_markup_rendering', () => {
  const SRC = path.join(APP, 'src');
  const hits = [];
  for (const f of fs.readdirSync(SRC, { recursive: true })) {
    if (!/\.tsx$/.test(f)) continue;
    const text = fs.readFileSync(path.join(SRC, f), 'utf8');
    for (const word of ['dangerouslySetInnerHTML', 'innerHTML', 'DOMParser']) if (text.includes(word)) hits.push(`${f}: ${word}`);
    // the two renderers by the name a module is loaded with; the English word "marked" is not one
    if (/(from\s+|import\s*\(\s*|require\s*\(\s*)['"](react-markdown|marked)(\/[^'"]*)?['"]/.test(text)) hits.push(`${f}: a Markdown renderer`);
  }
  assert.deepEqual(hits, [], 'model, Claude Code and provider text is a text node or goes through Revealed');
  const deps = JSON.parse(read('package.json'));
  for (const d of ['react-markdown', 'marked', 'dompurify', 'markdown-it']) assert.ok(!(d in { ...deps.dependencies, ...deps.devDependencies }), d);
});

test('controls.css: its classes are its own, and a shared class is changed only where it is more specific', () => {
  // A name styles.css already uses restyles a component that takes it (`.meter`, a 46 x 4 px bar
  // there, once squashed the spend meter into a sliver). So the first class of every compound
  // selector here is either this sheet's own (no rule of styles.css names it) or one of the shared
  // classes listed, which this sheet only ever refines with a second class or a parent.
  const strip = (css) => css.replace(/[/][*][^]*?[*][/]/g, '');
  const selectorsOf = (css) => [...strip(css).matchAll(/([^{}@]+)[{]/g)].flatMap((m) => m[1].split(',')).map((x) => x.trim()).filter((x) => x && !/^(from|to|[0-9]+%)$/.test(x));
  const classesOf = (sel) => [...sel.matchAll(/[.]([a-zA-Z_][a-zA-Z0-9_-]*)/g)].map((m) => m[1]);
  const base = new Set(selectorsOf(read('src/styles.css')).flatMap(classesOf));
  const SHARED = new Set(['capchip', 'composer', 'code', 'turn', 'note', 'sub-tag', 'mono', 'btn', 'fold', 'fold-body', 'fold-act', 'act-head', 'step-row', 'step-label', 'why', 'spin', 'cp-row',
    'switch', 'kbd', 'hidden-warn', 'acard', 'ac-tool', 'badge', 'mf-row', 'tl-line', 'tl-sub']);
  const own = [];
  for (const sel of selectorsOf(read('src/controls.css'))) {
    const compounds = sel.split(/[\s>+~]+/).filter(Boolean);
    for (const compound of compounds) {
      if (/^[a-z]/.test(compound)) continue;   // an element inside a component of this sheet (`i.on`)
      const [first, ...more] = classesOf(compound);
      if (!first) continue;
      // refined: a second class, an attribute or a state in the same compound, or a parent or a child in the selector
      if (base.has(first)) assert.ok(SHARED.has(first) && (more.length > 0 || /[[:]/.test(compound) || compounds.length > 1), `${sel}: .${first} is a class of styles.css; refine it, or name this one differently`);
      else own.push(first);
    }
  }
  assert.ok(own.length > 50, 'the sheet was read');
  for (const c of own) assert.ok(!base.has(c), `.${c} is also a class of styles.css`);
});

test('the new sources hold no invisible or direction-changing character', () => {
  // such a character in source text can make code read differently from what runs; these files
  // write them as escapes (guard.ts, fmt.ts, the gallery's hostile strings)
  const risky = (c) => c === 0xa0 || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff;
  const files = ['src/controls.ts', 'src/controls.css', 'src/views/Controls.tsx', 'src/dev/controls-gallery.tsx', 'tests/controls.test.mjs', 'src/i18n/locales/zh-CN.json', 'src/i18n/locales/en.json',
    ...fs.readdirSync(path.join(APP, 'src/i18n')).filter((f) => /[.]tsx?$/.test(f)).map((f) => `src/i18n/${f}`)];
  for (const f of files) {
    const hits = [...read(f)].map((ch, i) => [ch.codePointAt(0), i]).filter(([c]) => risky(c));
    assert.deepEqual(hits.map(([c]) => `U+${c.toString(16).toUpperCase()}`), [], f);
  }
});

test('the new components hold no text of their own', () => {
  const file = 'src/views/Controls.tsx';
  if (!fs.existsSync(path.join(APP, file))) return;   // the pure half lands first
  const code = read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  const cjk = code.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(l));
  assert.deepEqual(cjk.map(([n]) => `${file}:${n}`), [], 'every string a component shows is a catalog key');
  // JSX text that is a word: letters between a tag's end and the next tag's start (the `>` of an
  // arrow function and the brackets of a type argument are not tags)
  const words = [...code.matchAll(/(?<!=)>([^<>{}\n]*[A-Za-z]{2,}[^<>{}\n]*)<(?=[/A-Za-z])/g)].map((m) => m[1].trim()).filter((s) => s && !/[=;()]/.test(s));
  assert.deepEqual(words, [], 'a text literal in JSX');
  for (const attr of ['title', 'placeholder', 'aria-label', 'label', 'alt']) {
    const lit = [...code.matchAll(new RegExp(`\\s${attr}="([^"]*)"`, 'g'))].map((m) => m[0].trim());
    assert.deepEqual(lit, [], `${attr} takes t(), never a literal`);
  }
});

// ------------------------------------------------------------------ the message syntax (src/i18n/format.ts)

const fmtOf = (id) => makeI18n(id).fmt;
const env = (id = 'en') => ({ fmt: fmtOf(id), guard: (v) => v });
const fs_ = (tpl, params, id) => formatToString(tpl, params, env(id));

test('format: parameters, plural, select and formats', () => {
  assert.equal(fs_('Effort {level}', { level: 'High' }), 'Effort High');
  assert.equal(fs_('{ n , plural , one {# call} other {# calls} }', { n: 1 }), '1 call', 'whitespace around the commas is ignored');
  assert.equal(fs_('{n, plural, one {# call} other {# calls}}', { n: 1234 }), '1,234 calls', '# is the number, grouped');
  assert.equal(fs_('{n, plural, =0 {none} one {# call} other {# calls}}', { n: 0 }), 'none', 'an exact branch wins');
  assert.equal(fs_('{n, plural, one {# 次} other {# 次}}', { n: 1 }, 'zh-CN'), '1 次', 'the category is the language\'s: Chinese has only other');
  assert.equal(fs_('{n} calls{denied, plural, =0 {} other { · # denied}}', { n: 3, denied: 0 }), '3 calls');
  assert.equal(fs_('{n} calls{denied, plural, =0 {} other { · # denied}}', { n: 3, denied: 2 }), '3 calls · 2 denied');
  // inside a select that stands in a plural branch, # is still that plural's number; outside any plural it is text
  assert.equal(fs_('{n, plural, other {{who, select, none {# left} other {# for {who}}}}}', { n: 3, who: 'Ann' }), '3 for Ann');
  assert.equal(fs_('{n, plural, other {{who, select, none {# left} other {# for {who}}}}}', { n: 3, who: null }), '3 left');
  assert.equal(fs_('#{who, select, none {#} other {x}}', { who: null }), '##');
  // select: by value; and as a presence test for an optional parameter
  assert.equal(fs_('{open, select, yes {Close} no {Open} other {?}}', { open: 'no' }), 'Open');
  for (const none of [undefined, null, '', []]) assert.equal(fs_('failed{detail, select, none {} other {: {detail}}}', { detail: none }), 'failed', JSON.stringify(none));
  assert.equal(fs_('failed{detail, select, none {} other {: {detail}}}', { detail: 'boom' }), 'failed: boom');
  assert.equal(fs_('failed{detail, select, none {} other {: {detail}}}', { detail: 'none' }), 'failed: none', 'the value "none" is a value');
  // formats
  assert.equal(fs_('{spent, money} of {cap, cap}', { spent: 1.84, cap: 6 }), '$1.84 of $6');
  assert.equal(fs_('{a, int} {b, compact} {c, percent}', { a: 12345, b: 15234, c: 0.038 }), '12345 15.2K 4%');
  assert.equal(fs_('{n}', { n: 12345.678 }), '12,345.678');
  assert.equal(fs_('{l}', { l: ['a', 'b'] }), 'a, b');
  // tags are dropped in string rendering; in parts they are named
  assert.equal(fs_('Apply to <b>{n} files</b> in <mono>{root}</mono><br/>', { n: 2, root: 'C:\\w' }), 'Apply to 2 files in C:\\w');
  assert.deepEqual(formatToParts('a <b>{n}</b>', { n: 2 }, env()), ['a ', { tag: 'b', children: ['2'] }]);
  assert.equal(fs_('1 < 2 and a<5', {}), '1 < 2 and a<5', 'a < that starts no tag is text');
  assert.deepEqual(FORMATS.includes('money') && FORMATS.includes('compact'), true);
});

test('format: values are inserted, never parsed; nothing throws and nothing is blank', () => {
  // a value that looks like syntax is shown as those characters
  assert.equal(fs_('Model {model}', { model: '{n, plural, other {#}} <b>x</b> {level}' }), 'Model {n, plural, other {#}} <b>x</b> {level}');
  assert.equal(fs_('{a}{b}', { a: '{b}', b: '!' }), '{b}!');
  // a missing parameter shows its name; null is an optional value that is not there
  assert.equal(fs_('Effort {level}', {}), 'Effort {level}');
  assert.equal(fs_('Effort {level}', { level: null }), 'Effort ');
  assert.equal(fs_('{n, plural, one {a} other {b}}', { n: 'many' }), 'many', 'a plural of something that is not a number shows the value');
  // an unparseable template renders as its raw text
  for (const bad of ['a {', 'a }', '{n, plural, one {x}}', '{n, plural, some {x} other {y}}', '{9x}', '<b>open', 'a </b>', '{n, plural, other {{m, plural, other {{o, plural, other {{p, plural, other {x}}}}}}}}}', '{a, select, x {1} x {2} other {3}}']) {
    assert.equal(parse(bad).ok, false, bad);
    assert.equal(fs_(bad, { n: 1 }), bad);
  }
  assert.equal(parse('{a, select, x {1} other {{b}}}').ok, true);
  // object values without a renderer, and odd types, are text
  assert.equal(fs_('{x}', { x: { toString: () => 'obj' } }), 'obj');
  assert.equal(fs_('{x}', { x: true }), 'true');
  // prototype names are parameter names like any other
  assert.equal(fs_('{constructor}', {}), '{constructor}');
  assert.equal(fs_('{constructor, plural, other {x}}', {}), '{constructor}');
});

test('format: every inserted string goes through the guard, once', () => {
  const calls = [];
  const e = { fmt: fmtOf('en'), guard: (v) => { calls.push(v); return `[${v}]`; } };
  assert.equal(formatToString('{a} {n} {l} {m, select, none {} other {{m}}}', { a: 'x', n: 2, l: ['p', 'q'], m: 'y' }, e), '[x] 2 [p], [q] [y]');
  assert.deepEqual(calls, ['x', 'p', 'q', 'y'], 'numbers and the template\'s own text are not guarded');
});

test('shape: what the catalog tests read from a template', () => {
  const s = shape('{who}{tail, select, none {} other { {tail}}} · {share}{n, plural, =0 {} one {a} other {b}} {x, money} <b>t</b>');
  assert.equal(s.ok, true);
  assert.deepEqual(Object.keys(s.params).sort(), ['n', 'share', 'tail', 'who', 'x']);
  assert.deepEqual(s.params.n.plural, ['=0', 'one', 'other']);
  assert.deepEqual(s.params.tail.select, ['none', 'other']);
  assert.equal(s.params.tail.plain, true);
  assert.deepEqual(s.params.x.formats, ['money']);
  assert.deepEqual(s.tags, ['b']);
  assert.equal(shape('{').ok, false);
});

// ------------------------------------------------------------------ guard and number helpers

test('guard: hidden characters, right-to-left text, length', () => {
  const fake = (s) => { let f = false; const out = s.replace(/[\u200b\u202e]/g, (c) => { f = true; return `⟦U+${c.codePointAt(0).toString(16).toUpperCase()}⟧`; }); return [out, f]; };
  const g = makeGuard(fake);
  assert.equal(g('plain'), 'plain', 'an ordinary value is inserted as it is');
  assert.equal(g('a\u202eb'), 'a⟦U+202E⟧b');
  assert.equal(g('\u05e9\u05dc\u05d5\u05dd'), '\u2068\u05e9\u05dc\u05d5\u05dd\u2069', 'right-to-left text is isolated');
  const long = g('x'.repeat(MAX_INSERT + 50));
  assert.equal(long.length, MAX_INSERT + 1);
  assert.ok(long.endsWith('…'));
  assert.equal(makeGuard(null)('a\u202eb'), 'a\u202eb', 'without a reveal function the value is only cut');
  assert.equal(clip('ab😀cd', 3), 'ab😀…');
  assert.equal(clip('abc', 3), 'abc');
});

test('fmt: the exact strings of docs/i18n-spec.md §2.5 for the helpers this step has', () => {
  const NB = '\u00a0';
  const table = {
    'zh-CN': { num: '12,345.678', usdUnder: '不到 $0.01', dur1: '42 秒', dur2: '1 小时 5 分钟', dur3: '2 小时', el1: '840 毫秒', el2: '12.3 秒', el3: '3 分钟 20 秒', c1: '1234', c2: '1.5万', c3: '120万', c4: '100万', list: 'a、b、c', plural: ['other', 'other'] },
    en: { num: '12,345.678', usdUnder: 'under $0.01', dur1: '42 sec', dur2: '1 hr 5 min', dur3: '2 hr', el1: '840 ms', el2: '12.3 sec', el3: '3 min 20 sec', c1: '1.2K', c2: '15.2K', c3: '1.2M', c4: '1M', list: 'a, b, c', plural: ['one', 'other'] },
  };
  for (const id of IDS) {
    const f = fmtOf(id), w = table[id];
    assert.equal(f.num(12345.678), w.num, id);
    assert.equal(f.int(12345), '12345');
    assert.equal(f.usd(1.84), '$1.84');
    assert.equal(f.usd(0.042), '$0.042');
    assert.equal(f.usd(0.0004), w.usdUnder);
    assert.equal(f.usd(0), '$0.00');
    assert.equal(f.usd(1234.5), '$1,234.50');
    assert.equal(f.usdCap(6), '$6');
    assert.equal(f.usdCap(1.5), '$1.5');
    assert.equal(f.size(512), `512${NB}B`);
    assert.equal(f.size(1536), `1.5${NB}KB`);
    assert.equal(f.size(5242880), `5${NB}MB`);
    assert.deepEqual([f.duration(42000), f.duration(3900000), f.duration(7200000)], [w.dur1, w.dur2, w.dur3], id);
    assert.deepEqual([f.elapsed(840), f.elapsed(12300), f.elapsed(200000)], [w.el1, w.el2, w.el3], id);
    assert.deepEqual([f.compact(1234), f.compact(15234), f.compact(1200000), f.compact(1000000)], [w.c1, w.c2, w.c3, w.c4], id);
    assert.equal(f.percent(0.038), '4%');
    assert.equal(f.list(['a', 'b', 'c']), w.list);
    assert.deepEqual([f.plural(1), f.plural(1000000)], w.plural);
    // every helper is total
    assert.deepEqual([f.usd(NaN), f.num(Infinity), f.size(-1), f.duration(NaN), f.elapsed(undefined), f.compact(null), f.percent('x'), f.usdCap(NaN), f.int(NaN)], Array(9).fill('—'), id);
  }
  // makeFmt takes its catalog text as arguments and imports nothing
  const f = makeFmt({ id: 'en', region: 'en', format: { ago: 'long', unitGap: null, partGap: ' ' } }, { list: ' | ', under: (a) => `<${a}` });
  assert.equal(f.list(['a', 'b']), 'a | b');
  assert.equal(f.usd(0.001), '<$0.01');
});

// ------------------------------------------------------------------ the catalogs

/** The appendices of docs/controls-spec.md: the source of this step's keys and of both texts. */
function appendices() {
  const md = read('docs/controls-spec.md');
  const a = md.indexOf('## Appendix A.'), b = md.indexOf('## Appendix B.'), h = md.indexOf('Host codes (', a);
  assert.ok(a > 0 && b > a && h > a && h < b, 'the appendices are where they were');
  const rows = (text) => text.split('\n').filter((l) => /^\| `/.test(l)).map((l) => l.replace(/^\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim()));
  const key = (cell) => cell.match(/^`([^`]+)`/)[1];
  const params = (cell) => [...cell.matchAll(/`([a-z_0-9]+)(?::[^`]*)?`/g)].map((m) => m[1]);
  const out = [];
  for (const r of rows(md.slice(a, h))) out.push({ key: `core.${key(r[0])}`, params: params(r[1]), zh: r[2], en: r[3] });
  for (const r of rows(md.slice(h, b))) out.push({ key: key(r[0]), params: params(r[1]), zh: r[2], en: r[3] });
  for (const r of rows(md.slice(b))) out.push({ key: key(r[0]), params: params(r[1]), zh: r[2], en: r[3] });
  return out;
}
/** Keys this step added to the appendices' set, each for a reason docs/controls-notes.md gives. */
const ADDED = ['ctl.context.noat.tip', 'task.tokens', 'task.meter.tip.agent', 'task.meter.tip.main', 'task.meter.tip.other', 'common.hidden_chars.tip', 'key.esc', 'key.ctrl', 'key.enter', 'sep.list', 'money.under',
  'ctl.ultracode.state.on', 'ctl.ultracode.state.off', 'ctl.dock.aria', 'ctl.model.list.aria', 'task.manifest.on', 'task.manifest.off', 'providers.wire.levels.default.btn',
  'decision.pending', 'decision.cancelled', 'decision.user_allow', 'decision.user_deny', 'decision.policy_allow', 'decision.policy_deny', 'decision.unattended', 'decision.tainted', 'decision.sealed',
  // M5.4/M5.5 (lean build): where the meter's figure comes from and what the dollar limit does, without the
  // gateway meter and the reservation the build does not have; a workflow agent's state "running" (C-2); the
  // tray's head while the task holds, which no longer repeats the core's count (C-7); a built-in role's values
  // (task.meter.tip.source, .limit and .unpriced_sdk were here; runtime-spec Appendix B removes them, see RENAMED)
  'task.meter.tip.pending', 'task.bg.running', 'task.bg.paused_head', 'roles.ro.yes', 'roles.ro.no',
  // fast mode named without its price factor, for a core whose Status does not carry it
  'ctl.fast.hint.plain', 'home.preview.fast.plain', 'roles.fast.switch.plain',
  // QA fixes of step 5: the composer's effort when the task will run at another level (F4); the change that holds
  // the control lane, by name (F15); notes of a model switch's consequences and of workflows allowed or asked again
  // (F13, F14); a failed change by the change it was (F14); how a step ended without an error (F3, F8); the tool at
  // work (F16); a turn a failed model request ended; the step allowed for the task (F13); a failed model request
  // as the agent process's own code (F1)
  'ctl.effort.adjusted.role', 'ctl.effort.adjusted.model', 'ctl.effort.adjusted.service', 'ctl.effort.adjusted.unsent',
  'ctl.op.effort', 'ctl.op.fast', 'ctl.op.ultracode', 'ctl.op.model', 'ctl.op.stop_subtask', 'ctl.op.context',
  'task.note.fast_off_model', 'task.note.effort_model', 'task.note.workflows_on', 'task.note.workflows_off',
  'task.failed.effort', 'task.failed.fast', 'task.failed.ultracode', 'task.failed.model', 'task.failed.stop_subtask', 'task.failed.context',
  'task.step.error', 'task.step.interrupted', 'task.step.stopped', 'task.working.tool', 'task.turn.ended', 'core.task.perm.remembered', 'host.api_error'];
/** Keys the runtime step removed on purpose (docs/runtime-spec.md Appendix B, "Removed"; WR3): the 32 `tool.*` keys named
 *  after Claude Code's tools and the ade tools' MCP names, replaced by `action.*` (a call is named by its class) and
 *  `app_tool.*` (the app's own tools by their ids, whatever a runtime calls them). Seven of them are in the appendix of
 *  docs/controls-spec.md, which this list takes out of its set; the other 25 were in ADDED. */
const REMOVED = ['tool.askuserquestion', 'tool.workflow', 'tool.skill', 'tool.monitor', 'tool.toolsearch', 'tool.taskstop', 'tool.worktreecreate',
  'tool.read', 'tool.glob', 'tool.grep', 'tool.ls', 'tool.write', 'tool.edit', 'tool.multiedit', 'tool.notebookedit', 'tool.bash', 'tool.powershell', 'tool.webfetch', 'tool.websearch',
  'tool.task', 'tool.agent', 'tool.todowrite', 'tool.mcp_ade_memory_search', 'tool.mcp_ade_memory_propose', 'tool.mcp_ade_run_check', 'tool.mcp_ade_view_changes', 'tool.mcp_ade_plan_propose',
  'tool.mcp_ade_stage_inputs', 'tool.mcp_ade_submit_plan', 'tool.mcp_ade_submit_change', 'tool.mcp_ade_submit_tests', 'tool.mcp_ade_submit_review'];
/** Keys of docs/controls-spec.md's appendix that named Claude Code and were replaced by a key that takes the runtime
 *  (docs/runtime-spec.md §10.1 item 11, Appendix B "Removed"; WR4): the label over the agent program's own words is
 *  `task.runtime_notice.label {runtime}`. In no catalog any more, as REMOVED's. */
const RENAMED = ['task.cc_notice.label',
  // the meter's lines that named Claude Code or claimed the gateway meters (F38), replaced by task.meter.tip.source.{app_prices,
  // agent}, task.meter.tip.unpriced_runtime, task.meter.crosscheck and task.meter.tip.limit_core (Appendix B "Removed"; the
  // runtime check, R5: they served only the controls gallery and this file)
  'task.meter.tip.source', 'task.meter.tip.limit', 'task.meter.tip.unpriced_sdk', 'task.meter.tip.sdk', 'task.meter.tip.gateway'];
/** The appendices of docs/runtime-spec.md (the runtime step; WR1 is the first to add its keys): Appendix A's
 *  codes (core, then host) and Appendix B's keys. A row of two keys (`action.read.verb` / `.label`) is read as
 *  two; a UI key's parameters are the names in braces after it, a code's those of its arguments column. */
function runtimeAppendices() {
  const md = read('docs/runtime-spec.md');
  const a = md.indexOf('## Appendix A.'), h = md.indexOf('`host` section (', a), b = md.indexOf('## Appendix B.'), c = md.indexOf('## Appendix C.');
  assert.ok(a > 0 && h > a && b > h && c > b, 'the runtime appendices are where they were');
  const rows = (text) => text.split('\n').filter((l) => /^\| `/.test(l)).map((l) => l.replace(/^\|/, '').replace(/\|\s*$/, '').split('|').map((x) => x.trim()));
  const key = (cell) => cell.match(/^`([^`]+)`/)[1];
  const out = [];
  for (const r of rows(md.slice(a, h))) out.push({ key: `core.${key(r[0])}`, params: r[1] === '—' ? [] : r[1].split(',').map((x) => x.trim()), zh: r[2], en: r[3] });
  for (const r of rows(md.slice(h, b))) out.push({ key: key(r[0]), params: [], zh: r[1], en: r[2] });
  for (const r of rows(md.slice(b, c))) {
    const pair = r[0].match(/^`([^`]+)\.([a-z_]+)` \/ `\.([a-z_]+)`$/);
    if (pair) {
      const [zh1, zh2] = r[1].split(' / '), [en1, en2] = r[2].split(' / ');
      out.push({ key: `${pair[1]}.${pair[2]}`, params: [], zh: zh1, en: en1 }, { key: `${pair[1]}.${pair[3]}`, params: [], zh: zh2, en: en2 });
      continue;
    }
    const braces = r[0].match(/\{([^}]*)\}/);
    out.push({ key: key(r[0]), params: braces ? braces[1].split(',').map((x) => x.trim()) : [], zh: r[1], en: r[2] });
  }
  return out;
}
/** Keys the runtime step added to its appendix's set, each for a reason docs/runtime-notes.md gives (WR1). */
const RUNTIME_ADDED = ['agents.status.service', 'agents.install', 'agents.candidates', 'agents.signin.services', 'agents.more_acp.hint', 'agents.remove_confirm', 'doctor.title',
  'install.copied', 'install.close', 'install.self.next', 'install.title_update', 'install.title_login', 'install.title_setup', 'install.step.console',
  // the Part A check: a row's evidence as the probe writes it (compact JSON), said in words (§8.6 "the handshake time, the models found")
  'doctor.evidence.ms', 'doctor.evidence.models', 'doctor.evidence.account.api_key', 'doctor.evidence.account.subscription', 'doctor.evidence.account.oauth',
  'doctor.evidence.account.unknown', 'doctor.evidence.signed_out', 'doctor.evidence.task', 'doctor.evidence.requests', 'doctor.evidence.major', 'doctor.evidence.other',
  // WR4 (runtime-spec §2.4, §8.2): the one knob's lowest level 「关闭思考」 (§8.2 names it, the appendix has no key) and
  // why it is fixed for a running task; a level the runtime does not take, on the rail and as the composer's fit; the
  // web switch's name in the line `agent.switch.dropped` names the controls a switch took away with
  'ctl.effort.off', 'ctl.effort.off.start_only', 'ctl.effort.runtime.tip', 'ctl.effort.adjusted.runtime', 'ctl.web.label',
  // the runtime check: pi's search row (MR.7 sends `doctor.check.search`, which Appendix B lacks); 「更多 ACP agent」 finished
  // (its states, its filter, its kinds in words, what an added agent is, §8.6); an own sign-in's models a few at a time
  'doctor.check.search', 'doctor.check.search.found', 'doctor.check.search.missing',
  'agents.more_acp.untested', 'agents.more_acp.loading', 'agents.more_acp.empty', 'agents.more_acp.filter', 'agents.more_acp.none',
  'agents.more_acp.kind.npx', 'agents.more_acp.kind.uvx', 'agents.more_acp.kind.binary', 'agents.signin.models',
  // the fix stage: a control the runtime takes only at the start, held in the dock with why (C6); a host the proxy refused an
  // own sign-in, allowed from its notice where the entry is the user's own (R1: the button, what it does, what it did)
  'ctl.effort.start_only', 'ctl.fast.start_only', 'task.host.allow', 'task.host.allow.tip', 'task.host.allowed'];
/** Keys step 6 added beyond its appendices, each for what the step 6 check found: a red run's forced Apply in one sentence (no
 *  catalog text joined to a literal); the rules page's locked controls, said in the notice; a verdict after a compaction
 *  (§4.12 "its verdict says so"); a record with nothing in it; a review's files it was not asked to read (§4.7). From the
 *  fix stage: the two codes M6.2 left in `pending.added` (their texts as proposed there); the forced Apply's sentence when
 *  checks fail; a plain task's flag by its reason (`flag.<why>`), which the core once sent as Chinese words in the excerpt. */
const EVIDENCE_ADDED = [
  'ev.force.gaps', 'ev.rules.locked', 'ev.after_compaction', 'ev.sheet.record.none', 'ev.run.not_reviewed',
  'core.evidence.project.unknown', 'core.evidence.gate_budget.range', 'ev.force.failing',
  'ev.kind.flag.protected', 'ev.kind.flag.github', 'ev.kind.flag.lockfile', 'ev.kind.flag.build_config', 'ev.kind.flag.python_shadow',
  'ev.kind.flag.process_exit', 'ev.kind.flag.hidden_chars',
  // the final baseline: the sheet's copy refused by the system (the crawl's page error)
  'ev.copy.failed',
];
/** The keys of docs/anti-laziness-spec.md's appendices (step 6; W1 adds them): Appendix A's codes as `core.<code>` and
 *  Appendix B's keys. Accepted here by name; tests/evidence.test.mjs holds their texts and parameters to that spec. */
function evidenceKeys() {
  const md = read('docs/anti-laziness-spec.md');
  const a = md.indexOf('## Appendix A.'), h = md.indexOf('Host codes (', a), b = md.indexOf('## Appendix B.'), e = md.indexOf('## Review and changes');
  assert.ok(a > 0 && h > a && b > h && e > b, 'the evidence appendices are where they were');
  const keys = (text) => text.split('\n').filter((l) => /^\| `/.test(l)).map((l) => l.match(/^\| `([^`]+)`/)[1]);
  return new Set([...keys(md.slice(a, h)).map((k) => `core.${k}`), ...keys(md.slice(b, e))]);
}
/** Appendix cells reworded on purpose, each with its reason and its new texts (compared exactly). */
const NBSP = String.fromCharCode(0xa0);
const REWORDED = {
  // QA F2: the first Esc also asks when the focus was lost and no agent would stop: then it names none
  'task.interrupt.confirm': {
    zh: `再按一次 Esc 打断{n, plural, =0 {} other {，并停止 #${NBSP}个 agent}}`,
    en: 'Press Esc again to interrupt{n, plural, =0 {} one { and stop # agent} other { and stop # agents}}',
  },
  // QA F15: the reason names the change that holds the control lane (its op, named from ctl.op.*)
  'core.task.ctl.busy': { zh: '正在{op}，等 agent 进程回应', en: 'Waiting for the agent process to finish {op}' },
  // QA F8: the cap is written as the header's meter writes it ($2, not $2.00)
  'core.task.notice.budget_usd': {
    zh: '花费上限已到（{spent, money} / {cap, cap}），任务已停止',
    en: 'The spend limit is reached ({spent, money} of {cap, cap}); the task was stopped',
  },
  // C-4: the appendix text said "can only be turned on when the task starts; after that it can be turned
  // off and on again", which reads as a contradiction in both languages
  'ctl.ultracode.start_only.tip': { zh: '只有启动时开着 ultracode 的任务，中途才能关掉再打开', en: 'Only a task started with ultracode can turn it off and on again' },
  // lean build (owner's direction of 2026-12-23): there is no token cap. Since MR.6 the core meters every runtime at the
  // app's prices and holds the budget itself, so the hint no longer names Claude Code (runtime-spec Appendix B "Changed",
  // F38; the runtime check, R5)
  'providers.wire.price.hint': {
    zh: '本应用的花费表和预算都按这里的价格计算',
    en: "The app's meter and budgets count at these prices",
  },
};
/** Cells of docs/runtime-spec.md's Appendix B reworded on purpose (the runtime check), compared exactly, their parameters the
 *  appendix's, an optional one tested for presence: a need's version, as the core sends a need an entry names without one
 *  (an agent added from the ACP catalogue: Node or uv, min ""; the built-in entries name versions since core-4), which said
 *  「Node.js  或更新」 before. */
const RUNTIME_REWORDED = {
  'install.need.node': { zh: 'Node.js{version, select, none {} other { {version} 或更新}}', en: 'Node.js{version, select, none {} other { {version} or newer}}' },
  // and an own sign-in the runtime gave no account label for says only that it is signed in (OpenCode's own login, as the
  // real core sends it, read 「已登录：—」)
  'agents.signin.own': { zh: '已登录{label, select, none {} other {：{label}}}', en: 'Signed in{label, select, none {} other {: {label}}}' },
  'install.need.windows': { zh: 'Windows{version, select, none {} other { {version} 或更新}}', en: 'Windows{version, select, none {} other { {version} or newer}}' },
  'install.need.generic': { zh: '{name}{version, select, none {} other { {version} 或更新}}', en: '{name}{version, select, none {} other { {version} or newer}}' },
  // R13 (the fix stage): the core sends the tested versions as a list (runtimes.rs `tested_list`), joined as the language joins
  // a list; an entry that names no tested version says none of its versions is tested yet, where the core wrote 「测试过：—」
  'core.runtime.version_untested': {
    zh: '{runtime} {version} 没有测试过{tested, select, none {（它目前没有测试过的版本）} other {（测试过：{tested}）}}，已通过启动检查',
    en: '{runtime} {version} is untested{tested, select, none { (no version of it is tested yet)} other { (tested: {tested})}}; it passed the start check',
  },
};
/** Host codes that name the runtime instead of Claude Code (runtime-spec Appendix A, F38): the window passes the task's
 *  program as {runtime} (Controls.tsx HostError); compared exactly, their parameters the appendix's and `runtime`. */
const RUNTIME_NAMED = {
  'host.settings_rejected': { zh: '{runtime} 丢弃了 Secure ADE 传入的设置，任务已停止', en: '{runtime} dropped the settings Secure ADE passed; the task was stopped' },
};
/** Appendix cells corrected on purpose: English said "1 tokens", "1 agents", "1 steps" for a count of
 *  one. Each now has a plural; `appendix(n)` gives the values the appendix's own template takes (a
 *  token count there is a string the caller formatted), so the two can be compared for every other
 *  count. The Chinese texts of these keys change only by that formatting. */
/** Appendix B's "Changed" wording of the spend lines, as [the controls appendix's words, the new words] per language. */
const SPEND_BY_APP = { 'zh-CN': ['由本机网关计量并强制', '由本应用计量并强制'], en: ['metered and enforced by the local gateway', 'metered and enforced by the app'] };
const CORRECTED = {
  'task.thinking.line': { why: 'singular', mine: (n) => ({ tokens: n }), appendix: (n, i) => ({ tokens: i.fmt.compact(n) }) },
  'ctl.ultracode.on.hint': { why: 'singular', mine: (n) => ({ n }), appendix: (n) => ({ n }) },
  'task.workflow.facts': { why: 'singular', mine: (n) => ({ n }), appendix: (n) => ({ n }) },
  // and (runtime-spec Appendix B "Changed", F38) metered and enforced by the app, not by the local gateway, which step 5 did not build
  'home.preview.spend_usd': { why: 'singular', mine: (n) => ({ budget: '$6', turns: n }), appendix: (n) => ({ budget: '$6', turns: n }), changed: SPEND_BY_APP },
  'home.preview.spend_tokens': { why: 'singular', mine: (n) => ({ tokens: '2,000,000', turns: n }), appendix: (n) => ({ tokens: '2,000,000', turns: n }), changed: SPEND_BY_APP },
};
const FIRST = new Set(['app', 'nav', 'status', 'guard', 'palette', 'settings', 'home', 'compose', 'task', 'changes', 'inspector', 'memory', 'project', 'checks', 'plan', 'gate', 'pipeline', 'run', 'compare', 'providers', 'roles', 'stage', 'role', 'tool', 'decision', 'kind', 'flag', 'preset', 'model', 'sev', 'time', 'money', 'key', 'sep', 'common', 'err', 'effort', 'ctl', 'question', 'workflow', 'subtask', 'meter', 'core', 'host',
  // the runtime step's (docs/runtime-spec.md Appendix B)
  'agent', 'agents', 'coverage', 'isolation', 'doctor', 'install', 'onboard', 'action', 'caps', 'runtime',
  // action cards (runtime-spec Appendix B; WR3)
  'app_tool', 'call', 'approval',
  // evidence over claims (docs/anti-laziness-spec.md Appendix B; W1)
  'ev']);

test('the locale list: two rows, the source first, and the stored choice', () => {
  assert.deepEqual(IDS, ['zh-CN', 'en']);
  assert.equal(SOURCE, 'zh-CN');
  assert.equal(LOCALE_KEY, 'ade.locale');
  assert.ok(isLocale('en') && isLocale('zh-CN'));
  for (const bad of ['ja', 'EN', 'zh', '', null, 'constructor', 'auto']) assert.equal(isLocale(bad), false, String(bad));
  // what is stored, as docs/i18n-spec.md §4.1 reads it: a row's id, `auto`, or nothing (null)
  const store = (v) => ({ getItem: (k) => (k === LOCALE_KEY ? v : null) });
  assert.equal(readChoice(store('en')), 'en');
  assert.equal(readChoice(store('zh-CN')), 'zh-CN');
  assert.equal(readChoice(store('auto')), 'auto');
  for (const v of [null, 'ja', 'EN', '<img>', 'constructor']) assert.equal(readChoice(store(v)), null, String(v));
  assert.equal(readChoice(null), null);
  assert.equal(readChoice({ getItem() { throw new Error('storage refused'); } }), null);
  // and what this step shows for it: the row, else the source (no first run, no detection until step 6)
  assert.deepEqual([shownLocale('en'), shownLocale('zh-CN'), shownLocale('auto'), shownLocale(null)], ['en', 'zh-CN', 'zh-CN', 'zh-CN']);
});

test('a catalog is data: one flat object, one entry a line, no key twice', () => {
  for (const id of IDS) {
    const text = read(`src/i18n/locales/${id}.json`);
    const obj = JSON.parse(text);
    const lines = text.trim().split('\n');
    assert.equal(lines[0], '{'); assert.equal(lines.at(-1), '}');
    const body = lines.slice(1, -1);
    assert.equal(body.length, Object.keys(obj).length, `${id}: an entry spans lines, or a key is written twice`);
    // a registry id may name a key (`runtime.claude-code.name`), and ids are [a-z0-9-] (runtime-spec §4.2):
    // a hyphen after the first segment
    for (const l of body) assert.match(l, /^ {2}"[a-z0-9_]+(\.[a-z0-9_-]+)+": ".*",?$/, `${id}: ${l}`);
    for (const [k, v] of Object.entries(obj)) {
      assert.equal(typeof v, 'string', `${id} ${k}`);
      assert.ok(v.length > 0, `${id} ${k} is empty`);
      assert.match(k, /^[a-z0-9_]+(\.[a-z0-9_-]+){1,4}$/, `${id}: key ${k}`);
      assert.ok(k.length <= 60 && FIRST.has(k.split('.')[0]), `${id}: key ${k}`);
    }
  }
});

test('catalogs_have_the_same_keys: with the same parameters, and the plural branches each language has', () => {
  const [zh, en] = IDS.map((id) => CATALOGS[id]);
  assert.deepEqual([...zh.keys()], [...en.keys()], 'the same keys, in the same order');
  for (const id of IDS) {
    const categories = new Set(new Intl.PluralRules(id).resolvedOptions().pluralCategories);
    for (const [k, tpl] of CATALOGS[id]) {
      const s = shape(tpl);
      assert.ok(s.ok, `${id} ${k} does not parse: ${tpl}`);
      assert.deepEqual(s.tags, [], `${id} ${k}: this step has no rich message`);
      for (const [name, p] of Object.entries(s.params)) {
        for (const f of p.formats) assert.ok(FORMATS.includes(f), `${id} ${k}: unknown format ${f}`);
        for (const sel of p.plural ?? []) assert.ok(sel.startsWith('=') || categories.has(sel), `${id} ${k}: {${name}} has a branch "${sel}" this language never takes`);
        if (p.plural) assert.ok(p.plural.includes('other'), `${id} ${k}`);
        if (p.select) assert.deepEqual([...p.select].sort(), ['none', 'other'], `${id} ${k}: select is the presence test only`);
      }
    }
  }
  for (const k of zh.keys()) {
    const a = shape(zh.get(k)), b = shape(en.get(k));
    assert.deepEqual(Object.keys(a.params).sort(), Object.keys(b.params).sort(), `${k}: parameters differ between zh-CN and en`);
    for (const name of Object.keys(a.params)) {
      const exact = (p) => (p.plural ?? []).filter((x) => x.startsWith('=')).sort();
      // a count that is written specially in one language (=0: nothing) is written specially in the other
      if (a.params[name].plural && b.params[name].plural) assert.deepEqual(exact(a.params[name]), exact(b.params[name]), `${k}: {${name}} exact branches`);
      assert.deepEqual(a.params[name].select, b.params[name].select, `${k}: {${name}} select`);
      assert.deepEqual(a.params[name].formats.sort(), b.params[name].formats.sort(), `${k}: {${name}} formats`);
    }
  }
});

test('the catalogs hold every key of the appendices, with their texts and parameters', () => {
  const spec = appendices();
  assert.ok(spec.length >= 230, `the appendices were read (${spec.length} rows)`);
  const keys = new Set(spec.map((r) => r.key));
  assert.equal(keys.size, spec.length, 'no key twice in the appendices');
  // the keys the runtime step removed are in no catalog any more
  assert.equal(REMOVED.length, 32);
  for (const k of [...REMOVED, ...RENAMED]) for (const id of IDS) assert.equal(CATALOGS[id].has(k), false, `${id} ${k} was removed`);
  for (const r of spec) {
    if (CORRECTED[r.key]) continue;   // compared by what they render (the next test)
    if (RUNTIME_NAMED[r.key]) {
      assert.equal(CATALOGS['zh-CN'].get(r.key), RUNTIME_NAMED[r.key].zh, `zh-CN ${r.key} (names the runtime)`);
      assert.equal(CATALOGS.en.get(r.key), RUNTIME_NAMED[r.key].en, `en ${r.key} (names the runtime)`);
      for (const tpl of [RUNTIME_NAMED[r.key].zh, RUNTIME_NAMED[r.key].en]) assert.deepEqual(Object.keys(shape(tpl).params).sort(), [...r.params, 'runtime'].sort(), `${r.key}: the appendix's parameters and the runtime`);
      continue;
    }
    if (REMOVED.includes(r.key) || RENAMED.includes(r.key)) continue;
    if (REWORDED[r.key]) {
      assert.equal(CATALOGS['zh-CN'].get(r.key), REWORDED[r.key].zh, `zh-CN ${r.key} (reworded)`);
      assert.equal(CATALOGS.en.get(r.key), REWORDED[r.key].en, `en ${r.key} (reworded)`);
      for (const tpl of [REWORDED[r.key].zh, REWORDED[r.key].en]) assert.deepEqual(Object.keys(shape(tpl).params).sort(), [...r.params].sort(), `${r.key}: the parameters stay the appendix's`);
      continue;
    }
    assert.equal(sp(CATALOGS['zh-CN'].get(r.key)), r.zh, `zh-CN ${r.key}`);
    assert.equal(CATALOGS.en.get(r.key), r.en, `en ${r.key}`);
    // an argument may go unused in a sentence (task.ctl.busy has `op`); a template never names one the appendix lacks
    for (const tpl of [r.zh, r.en]) for (const name of Object.keys(shape(tpl).params)) assert.ok(r.params.includes(name), `${r.key}: {${name}} is not a parameter the appendix lists`);
  }
  // and nothing else, but the keys of docs/runtime-spec.md's appendices, each with its appendix's texts and
  // parameters (a Chinese number joined to its word by U+00A0 read as a space), the keys either step added
  // on purpose, and the keys of docs/anti-laziness-spec.md's appendices (held to that spec by tests/evidence.test.mjs)
  const runtime = new Map(runtimeAppendices().map((r) => [r.key, r]));
  const evidence = evidenceKeys();
  assert.ok(evidence.size >= 250, `the evidence appendices were read (${evidence.size} keys)`);
  const extra = [...CATALOGS.en.keys()].filter((k) => !keys.has(k) && !evidence.has(k));
  for (const k of extra.filter((x) => runtime.has(x))) {
    const r = runtime.get(k);
    if (RUNTIME_REWORDED[k]) {
      assert.equal(CATALOGS['zh-CN'].get(k), RUNTIME_REWORDED[k].zh, `zh-CN ${k} (reworded)`);
      assert.equal(CATALOGS.en.get(k), RUNTIME_REWORDED[k].en, `en ${k} (reworded)`);
      for (const tpl of [RUNTIME_REWORDED[k].zh, RUNTIME_REWORDED[k].en]) assert.deepEqual(Object.keys(shape(tpl).params).sort(), [...r.params].sort(), `${k}: the parameters stay the appendix's`);
      continue;
    }
    assert.equal(sp(CATALOGS['zh-CN'].get(k)), r.zh, `zh-CN ${k}`);
    assert.equal(CATALOGS.en.get(k), r.en, `en ${k}`);
    for (const tpl of [r.zh, r.en]) for (const name of Object.keys(shape(tpl).params)) assert.ok(r.params.includes(name), `${k}: {${name}} is not a parameter the appendix lists`);
  }
  assert.deepEqual(extra.filter((x) => !runtime.has(x)).sort(), [...ADDED, ...RUNTIME_ADDED, ...EVIDENCE_ADDED].sort());
});

test('the corrected appendix cells say what the appendix says, but for a count of one', () => {
  const spec = new Map(appendices().map((r) => [r.key, r]));
  for (const id of IDS) {
    const i = makeI18n(id);
    const env = { fmt: i.fmt, guard: (v) => v };
    for (const [k, c] of Object.entries(CORRECTED)) {
      const r = spec.get(k);
      assert.ok(r, k);
      const said = id === 'en' ? r.en : r.zh;
      const theirs = c.changed ? said.replace(c.changed[id][0], c.changed[id][1]) : said;
      if (c.changed) assert.notEqual(theirs, said, `${k}: the appendix still says ${c.changed[id][0]}`);
      for (const n of [0, 2, 5, 21, 1_234_567]) assert.equal(sp(i.t(k, c.mine(n))), formatToString(theirs, c.appendix(n, i), env), `${id} ${k} n=${n}`);
    }
  }
  const en = makeI18n('en');
  assert.equal(en.t('task.thinking.line', { tokens: 1 }), 'Thinking · about 1 token');
  assert.equal(en.t('ctl.ultracode.on.hint', { n: 1 }).endsWith('At most 1 agent at a time.'), true);
  assert.equal(en.t('task.workflow.facts', { n: 1 }).startsWith('At most 1 agent at a time'), true);
  assert.equal(en.t('home.preview.spend_usd', { budget: '$2', turns: 1 }).endsWith('in at most 1 step'), true);
});

test('English says one of a thing in the singular, whatever the key', () => {
  // every key with a number parameter, rendered with 1: no "1 tokens", "1 agents", "1 steps"
  const en = makeI18n('en', { roles: [{ id: 'reviewer', name: 'Reviewer' }] });
  const bad = [];
  for (const [k, tpl] of CATALOGS.en) {
    const s = shape(tpl);
    const names = Object.keys(s.params);
    if (!names.length) continue;
    let out;
    if (k.startsWith('core.') || k.startsWith('host.')) {
      const args = Object.fromEntries(names.map((n) => [n, s.params[n].plural || s.params[n].formats.length ? 1 : CORE_ARGS[n]]));
      out = k.startsWith('core.') ? en.msg({ code: k.slice(5), args }) : en.host({ code: k, args });
    } else {
      out = en.t(k, Object.fromEntries(names.map((n) => [n, PARAMS[k][n] === 'number' ? 1 : BY_KIND[PARAMS[k][n]]])));
    }
    // a multiplier ("1 times the price") is idiomatic; a unit symbol (1 KB) and a few words that end in s are not plurals
    const m = /(^|[^\d.,])1 (?!(?:is|was|has|times|KB|MB|process)\b)([a-z-]+s)\b/.exec(out);
    if (m) bad.push(`${k}: ${out}`);
  }
  assert.deepEqual(bad, [], 'a count of one in the plural');
});

test('Chinese keeps a number and its measure word or unit on one line', () => {
  // {n} 个, {n} 次, # 条, {tokens} token: the space is U+00A0, so a line never ends between them
  const NUMERIC = ['n', 'factor', 'at', 'turns', 'tokens', 'cap', 'spent', 'max_agents', 'max_kb', 'denied', 'running', 'min', 'max', 'assumed', 'used', 'percent', 'budget', 'count'];
  const loose = new RegExp(`(\\{(?:${NUMERIC.join('|')})(?:, *[a-z]+)?\\}|#) (?=[\\u4e00-\\u9fff]|token\\b|KB\\b)`);
  const hits = [...CATALOGS['zh-CN']].filter(([, v]) => loose.test(v)).map(([k]) => k);
  assert.deepEqual(hits, []);
  assert.match(CATALOGS['zh-CN'].get('ctl.ultracode.on.hint'), /\{n\}\u00a0个 agent/);
  // and the catalog file writes it as an escape, never as the invisible character itself
  assert.ok(read('src/i18n/locales/zh-CN.json').includes('\\u00a0'));
});

test('core_codes_have_catalog_keys', () => {
  const spec = appendices().filter((r) => r.key.startsWith('core.') || r.key.startsWith('host.'));
  assert.ok(spec.length >= 67);
  for (const r of spec) for (const id of IDS) assert.ok(CATALOGS[id].has(r.key), `${id} ${r.key}`);
  // the registry itself, once the core has it (M5.1 writes crates/ade-core/messages.json)
  const reg = path.join(APP, 'crates/ade-core/messages.json');
  if (!fs.existsSync(reg)) return;
  const j = JSON.parse(fs.readFileSync(reg, 'utf8'));
  const pending = new Set([...Object.keys(j.pending?.added ?? {}), ...Object.keys(j.pending?.changed ?? {}), ...(j.pending?.removed ?? [])]);
  for (const code of Object.keys(j.core ?? {})) {
    if (pending.has(code)) continue;
    // a code of an earlier step has its key from step 6 on; this step's codes must be here now, and a code beyond the
    // appendix that has its keys is held to its arguments too
    if (!spec.some((r) => r.key === `core.${code}`) && !CATALOGS['zh-CN'].has(`core.${code}`)) continue;
    // a template names only arguments the core sends; it may leave one unused (task.ctl.busy has op,
    // which no sentence of the appendix names)
    const args = new Set(Object.keys(j.core[code].args ?? {}));
    for (const id of IDS) for (const name of Object.keys(shape(CATALOGS[id].get(`core.${code}`)).params)) assert.ok(args.has(name), `${id} core.${code}: {${name}} is not an argument the core sends`);
  }
  for (const code of Object.keys(j.host ?? {})) if (!pending.has(code) && spec.some((r) => r.key === code)) for (const id of IDS) assert.ok(CATALOGS[id].has(code), `${id} ${code}`);
});

/** The builds whose milestones are all done: their notes, and the heading of the check that ran after the last of them. A
 *  code waits in `pending` only until the next window milestone (i18n-spec §3.2's addition), so once a build's check ran,
 *  no code its notes name is still pending. A build is listed here when its check is written. */
const FINISHED_BUILDS = [{ notes: 'docs/runtime-notes.md', check: '## Runtime check' }, { notes: 'docs/evidence-notes.md', check: '## Step 6 check' }];

test('no pending code is left from a finished milestone (the fix stage, E11)', () => {
  const j = JSON.parse(read('crates/ade-core/messages.json'));
  const added = Object.entries(j.pending?.added ?? {});
  // a code waiting for its keys has its zh-CN and en text there and no key yet: the milestone that adds its keys deletes it
  for (const [code, e] of added) {
    assert.ok(j.core?.[code] || j.host?.[code], `${code}: a pending code stands in core or host as well`);
    assert.ok(e['zh-CN'] && e.en, `${code}: its proposed texts`);
    for (const id of IDS) assert.ok(!CATALOGS[id].has(`core.${code}`) && !CATALOGS[id].has(code), `${id} has the keys of ${code}: its pending entry goes with them`);
  }
  for (const b of FINISHED_BUILDS) {
    const md = read(b.notes);
    assert.ok(md.includes(`\n${b.check}`), `${b.notes}: ${b.check}`);
    const named = new Set([...md.matchAll(/`([a-z_]+(?:\.[a-z_]+)+)`/g)].map((m) => m[1]));
    assert.deepEqual(added.map(([code]) => code).filter((code) => named.has(code)), [], `${b.notes}: codes its milestones added still wait in pending`);
  }
});

test('PARAMS names the parameters of every UI key that has any', () => {
  for (const id of IDS) {
    for (const [k, tpl] of CATALOGS[id]) {
      if (k.startsWith('core.') || k.startsWith('host.')) { assert.ok(!(k in PARAMS), `${k}: core keys take their arguments from the registry`); continue; }
      const names = Object.keys(shape(tpl).params).sort();
      assert.deepEqual(names, Object.keys(PARAMS[k] ?? {}).sort(), `${id} ${k}`);
      for (const [name, p] of Object.entries(shape(tpl).params)) {
        const kind = PARAMS[k][name];
        if (p.plural) assert.equal(kind, 'number', `${id} ${k}: {${name}} is in a plural`);
        if (p.select) assert.ok(kind.endsWith('?'), `${id} ${k}: {${name}} is tested for presence, so it is optional`);
      }
    }
  }
  for (const k of Object.keys(PARAMS)) assert.ok(CATALOGS['zh-CN'].has(k), `PARAMS has ${k}, the catalog does not`);
});

/** A sample value for every parameter kind of a UI key, and for every argument name of a core code. */
const BY_KIND = { number: 3, string: '12.3', data: 'claude-opus-5-5', name: 'Name', msg: 'Reason', 'data?': 'b66f', 'string?': 's', 'name?': 'n', 'msg?': 'm' };
const CORE_ARGS = { op: 'effort', detail: 'apply_flag_settings: nothing was applied', cap: 'high', effort: 'max', role: 'reviewer', model: 'kimi-k3', spent: 1.84, running: 2, n: 3, tool: 'EnterPlanMode', key: 'effort', max_kb: 200, max_agents: 2, mode: 'plan', min: 1, max: 4, field: 'context_window', stage: 'review',
  // the runtime step's codes (docs/runtime-spec.md Appendix A)
  // (the tested versions a list since R13, runtimes.rs `tested_list`; a host its sign-in does not list, runtime.host_refused)
  runtime: 'pi', version: '1.12.2', tested: ['1.11.0', '1.10.4'], major: 1, file: 'C:\\Users\\dev\\runtimes\\acme.json', path: 'D:\\tools\\acme.exe', code: 1,
  host: 'telemetry.example.net',
  // the action cards' (WR3): the keys a call carries that its tool map does not list, a class, an app tool's id
  keys: ['notebook_path', 'path'], class: 'write', id: 'view_changes_all',
  // the capabilities' (WR4): the classes a task's restrictions need that a runtime cannot meet, the tools no map classes
  classes: ['write', 'edit'], tools: ['PowerShell', 'Skill'],
  // the meter's notices (MR.6): a turn limit, a plan's reset
  turns: 40, resets: '2026-12-25T18:00:00Z',
  // the evidence codes (docs/anti-laziness-spec.md Appendix A; W1): a rule's id, a precision in percent
  rule: 'stub.not_implemented', pct: 85 };

test('every key renders, in both languages, without a leftover brace and never blank', () => {
  const spec = new Map(appendices().map((r) => [r.key, r]));
  for (const id of IDS) {
    const i18n = makeI18n(id, { roles: [{ id: 'reviewer', name: 'Reviewer' }] });
    let n = 0;
    for (const [k, tpl] of CATALOGS[id]) {
      const names = Object.keys(shape(tpl).params);
      const core = k.startsWith('core.'), host = k.startsWith('host.');
      for (const count of [0, 1, 2, 5, 21]) {
        let out;
        if (core || host) {
          const args = {};
          for (const name of names) {
            assert.ok(Object.hasOwn(CORE_ARGS, name), `no sample for the argument ${name} of ${k}`);
            const p = shape(tpl).params[name];
            args[name] = p.plural ? count : p.formats.length ? 6.5 : CORE_ARGS[name];
          }
          out = core ? i18n.msg({ code: k.slice(5), args }) : i18n.host({ code: k, args });
          // and in the `Display` form a string channel carries until step 6 retypes it
          if (core) assert.equal(i18n.msg(names.length ? `${k.slice(5)} ${JSON.stringify(args)}` : k.slice(5)), out, `${id} ${k}: code form`);
        } else {
          const params = {};
          for (const name of names) params[name] = PARAMS[k][name] === 'number' ? count : BY_KIND[PARAMS[k][name]];
          out = names.length ? i18n.t(k, params) : i18n.t(k);
        }
        assert.ok(typeof out === 'string' && out.trim().length > 0, `${id} ${k} renders blank`);
        assert.doesNotMatch(out, /[{}]/, `${id} ${k}: ${out}`);
        if (spec.has(k)) assert.notEqual(out, k, `${id} ${k} rendered as its own key`);
        n++;
      }
    }
    assert.ok(n >= 900, `${id}: ${n} renderings`);
  }
});

test('plural and optional branches read as the appendices mean them', () => {
  const zh = makeI18n('zh-CN'), en = makeI18n('en');
  assert.equal(en.t('task.interrupt.confirm', { n: 1 }), 'Press Esc again to interrupt and stop 1 agent');
  assert.equal(en.t('task.interrupt.confirm', { n: 3 }), 'Press Esc again to interrupt and stop 3 agents');
  assert.equal(sp(zh.t('task.interrupt.confirm', { n: 3 })), '再按一次 Esc 打断，并停止 3 个 agent');
  assert.equal(en.t('task.agent.block.sum', { n: 1, denied: 0 }), '1 call');
  assert.equal(en.t('task.agent.block.sum', { n: 5, denied: 2 }), '5 calls · 2 denied');
  assert.equal(sp(zh.t('task.agent.block.sum', { n: 5, denied: 0 })), '5 次调用');
  assert.equal(sp(zh.t('task.agent.block.sum', { n: 5, denied: 2 })), '5 次调用 · 2 次被拒');
  assert.equal(sp(zh.t('task.agent.block.sum', { n: 21, denied: 21 })), '21 次调用 · 21 次被拒');
  assert.equal(en.t('task.agent.block.sum', { n: 21, denied: 1 }), '21 calls · 1 denied');
  assert.equal(en.t('task.interrupt.confirm', { n: 21 }), 'Press Esc again to interrupt and stop 21 agents');
  assert.equal(en.t('task.tokens', { n: 1 }), '1 token');
  assert.equal(en.t('task.tokens', { n: 0 }), '0 tokens');
  assert.equal(en.t('task.tokens', { n: 1_068_000 }), '1.1M tokens');
  assert.equal(sp(zh.t('task.tokens', { n: 1_068_000 })), '106.8万 token');
  assert.equal(en.msg({ code: 'task.notice.paused', args: { running: 0 } }), 'Interrupted. The agent waits here for your next message');
  assert.equal(en.msg({ code: 'task.notice.paused', args: { running: 1 } }), 'Interrupted. The agent waits here for your next message; 1 background command is still running');
  assert.equal(sp(zh.msg({ code: 'task.notice.paused', args: { running: 2 } })), '已打断。agent 停在这里，直到你发下一条消息；还有 2 条后台命令在运行');
  assert.equal(en.msg({ code: 'task.ctl.interrupt_failed' }), 'The interrupt did not work');
  assert.equal(en.msg({ code: 'task.ctl.interrupt_failed', args: { detail: 'timeout' } }), 'The interrupt did not work: timeout');
  // QA F8: the cap reads as the header's meter writes it ($6, not $6.00)
  assert.equal(zh.msg({ code: 'task.notice.budget_usd', args: { spent: 6.021, cap: 6 } }), '花费上限已到（$6.02 / $6），任务已停止');
  assert.equal(en.msg({ code: 'task.notice.budget_usd', args: { spent: 2.04, cap: 2 } }), 'The spend limit is reached ($2.04 of $2); the task was stopped');
  assert.equal(en.tx(meterText(meter({ usd: 2.04, cap_usd: 2 }))), '$2.04 / $2', 'the header writes it the same way');
  // QA F2: the Esc that asks first because the focus was lost names no agent when none would stop
  assert.equal(en.t('task.interrupt.confirm', { n: 0 }), 'Press Esc again to interrupt');
  assert.equal(zh.t('task.interrupt.confirm', { n: 0 }), '再按一次 Esc 打断');
  assert.equal(en.t('task.interrupt.confirm', { n: 1 }), 'Press Esc again to interrupt and stop 1 agent');
  assert.equal(en.msg({ code: 'task.notice.budget_tokens', args: { spent: 2000512, cap: 2000000 } }), 'The token limit is reached (2,000,512 of 2,000,000); the task was stopped');
  assert.equal(en.t('task.meter.tip.agent', { who: { k: 'task.meter.tip.main' }, tail: null, share: { f: 'percent', v: 0.5 } }), 'Main agent · 50%');
  assert.equal(zh.t('task.meter.tip.agent', { who: { k: 'task.agent.sub' }, tail: 'eb66', share: '25%' }), '子 agent eb66 · 25%');
});

// ------------------------------------------------------------------ descriptors and core text (make.ts, core.ts)

test('descriptors render in the language of the moment: nested names, formatted numbers', () => {
  const zh = makeI18n('zh-CN'), en = makeI18n('en');
  assert.equal(zh.tx(null), '');
  assert.equal(zh.tx(effortLabel(null, caps(), 'medium')), '默认（中）');
  assert.equal(en.tx(effortLabel(null, caps(), 'medium')), 'Default (Medium)');
  assert.equal(en.tx(meterText(meter())), '$1.84 / $6');
  assert.equal(sp(zh.tx(meterText(meter({ cap_usd: null, cap_tokens: 2_000_000, unpriced: 1 })))), '106.8万 / 200万 token');
  assert.equal(en.tx(meterText(meter({ cap_usd: null, cap_tokens: 2_000_000, unpriced: 1 }))), '1.1M / 2M tokens');
  assert.equal(en.tx(controlNotes(ctl(), ctl({ effort: 'xhigh' }), 'anthropic')[0]), 'Effort Default → Extra high · from the next turn');
  assert.equal(zh.tx(controlNotes(ctl(), ctl({ effort: 'xhigh' }), 'kimi')[0]), '强度 默认 → 超高 · 下一次模型请求起生效');
  assert.equal(zh.tx(ultracodeWhy(role({ ultracode: false }), false, caps())), '角色「审查者」不允许 ultracode');
  assert.equal(en.tx(contextText({ used: 15_234, max: 400_000, auto_compact_at: 367_000 }).tips[0]), 'Context 15.2K of 400K · compacts automatically at 367K');
  assert.equal(en.shown({ f: 'usd', v: 0.0004 }), 'under $0.01');
  assert.equal(zh.shown({ f: 'usd', v: 0.0004 }), '不到 $0.01');
  assert.equal(en.keys(['ctrl', 'enter']), 'Ctrl Enter');
  assert.equal(en.keys(['esc']), 'Esc');
  assert.equal(en.keys(['ctrl', 'K', 'constructor']), 'Ctrl K constructor');
  // a key the catalog does not have is shown as the key: visible, never blank
  assert.equal(en.t('no.such.key'), 'no.such.key');
});

test('model text inside a sentence is a value: guarded, and never read as syntax or as the app speaking', () => {
  const reveal = (s) => { let f = false; const out = s.replace(/\u202e/g, () => { f = true; return '⟦U+202E⟧'; }); return [out, f]; };
  const en = makeI18n('en', { reveal });
  assert.equal(en.t('ctl.model.seen.tip', { model: 'kimi\u202e-k3 {level} <b>' }), 'In use: kimi⟦U+202E⟧-k3 {level} <b>');
  assert.equal(en.msg({ code: 'task.ctl.failed', args: { detail: 'x\u202ey {detail}' } }), 'The change did not take effect: x⟦U+202E⟧y {detail}');
  // a rendered message that is inserted into another is not guarded a second time
  let calls = 0;
  const counted = makeI18n('en', { reveal: (s) => { calls++; return [s, false]; } });
  counted.t('task.note.effort', { from: { k: 'effort.low.name' }, to: { k: 'effort.high.name' }, when: { k: 'task.note.when.next_turn' } });
  assert.equal(calls, 0, 'catalog text is not a value');
  counted.t('task.note.model', { from: 'a', to: 'b' });
  assert.equal(calls, 2);
});

test('core_text_reads_both_shapes', () => {
  const zh = makeI18n('zh-CN', { roles: [{ id: 'reviewer', name: '审查者' }] }), en = makeI18n('en');
  // a Msg
  assert.equal(zh.msg({ code: 'policy.tool_off', args: { tool: 'EnterPlanMode' } }), 'Secure ADE 不提供 EnterPlanMode 这个工具');
  // the same message in code form, as the string channels carry it until step 6
  assert.equal(zh.msg('policy.tool_off {"tool":"EnterPlanMode"}'), 'Secure ADE 不提供 EnterPlanMode 这个工具');
  assert.equal(en.msg('policy.paused'), 'You interrupted this task; nothing runs until your next message');
  // QA F15: the busy reason names the change that holds the control lane
  assert.equal(en.err('task.ctl.busy {"op":"effort"}'), 'Waiting for the agent process to finish changing the effort');
  assert.equal(zh.err({ code: 'task.ctl.busy', args: { op: 'stop_subtask' } }), '正在停止后台任务，等 agent 进程回应');
  assert.equal(en.err({ code: 'task.ctl.busy', args: { op: 'context' } }), 'Waiting for the agent process to finish refreshing the context figure');
  assert.equal(en.err({ code: 'task.ctl.busy', args: { op: 'no_such_op' } }), 'Waiting for the agent process to finish no_such_op', 'an op the catalog does not name is shown as its id');
  assert.equal(en.err({ code: 'task.question.gone' }), 'This question was already answered or is no longer open');
  // any other string is shown as it is: the sentences today's core writes
  for (const s of ['命令含 &&，且不在自动放行列表里：会提交并推送到远端', 'policy', 'Policy.paused', 'policy.paused {not json}', 'policy.paused extra', 'no.such.code', 'no.such.code {"a":1}', 'a.b.c.d.e.f', '']) {
    assert.equal(zh.msg(s), s, JSON.stringify(s));
  }
  assert.equal(en.err(new Error('boom')), 'Error: boom');
  assert.equal(en.err(42), '42');
  assert.equal(en.msg(null), '');
  assert.equal(en.msg(undefined), '');
  // fixed-meaning arguments are ids the UI names: an effort level, a role
  assert.equal(zh.msg({ code: 'task.ctl.effort_above_cap', args: { cap: 'high' } }), '这个任务的强度上限是「高」');
  assert.equal(en.msg('task.ctl.effort_not_offered {"effort":"xhigh"}'), 'This model has no Extra high level');
  assert.equal(zh.msg({ code: 'task.ctl.fast_role', args: { role: 'reviewer' } }), '角色「审查者」不允许快速模式');
  assert.equal(en.msg({ code: 'task.ctl.fast_role', args: { role: 'reviewer' } }), 'The role reviewer does not allow fast mode', 'a role nobody named shows its id');
  assert.equal(en.msg({ code: 'task.ctl.effort_above_cap', args: { cap: 'constructor' } }), 'This task\'s effort is capped at constructor', 'an id that is not a level is shown as sent');
  assert.deepEqual(parseCoreText('policy.tool_off {"tool":"X"}'), { code: 'policy.tool_off', args: { tool: 'X' } });
  assert.deepEqual(parseCoreText('policy.paused'), { code: 'policy.paused' });
  for (const s of ['policy.paused []', 'policy.paused {"a":', 'x', 'a b', 'policy.paused "x"']) assert.equal(parseCoreText(s), null, s);
});

test('an unknown code never renders blank, and never as a sentence of the product', () => {
  const en = makeI18n('en');
  assert.equal(en.msg({ code: 'task.ctl.from_the_future' }), 'task.ctl.from_the_future');
  assert.equal(en.msg({ code: 'task.ctl.from_the_future', args: { detail: 'x', n: 2, list: ['a', 'b'] } }), 'task.ctl.from_the_future (detail: x, n: 2, list: a, b)');
  assert.equal(en.msg({ code: '' }), '?', 'even a message without a code shows something');
  assert.equal(fallbackText({ code: 'a.b', args: { why: { code: 'c.d', args: { x: 1 } } } }), 'a.b (why: c.d (x: 1))');
  assert.equal(fallbackText('x'.repeat(400)).length, 301);
  assert.equal(fallbackText({ code: 'a.b', args: { l: Array.from({ length: 30 }, (_, i) => String(i)) } }), 'a.b (l: 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, …)');
  assert.ok(fallbackText({ code: 'a.b', args: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${i}`, 'v'.repeat(300)])) }).length <= 2001);
  assert.equal(fallbackText(undefined), '');
  assert.equal(fallbackText(12), '12');
  assert.equal(fallbackText({ a: 1 }), '{"a":1}');
  // shapes the types do not promise: none of them throws
  const ctx = { catalog: CATALOGS.en, fmt: fmtOf('en'), sep: { list: ', ' } };
  for (const odd of [0, false, [], {}, { code: 5 }, { code: 'policy.paused', args: 'x' }, { code: 'policy.tool_off', args: { tool: { nested: true } } }, { code: 'policy.tool_off', args: { tool: [{ code: 'policy.paused' }, 'x'] } }, Symbol.iterator]) {
    assert.equal(typeof renderMsg(odd, ctx), 'string');
    assert.equal(typeof coreText(odd, ctx), 'string');
    assert.equal(typeof renderHost(odd, ctx), 'string');
  }
  // a message nested deeper than the renderer goes falls back to its code
  let deep = { code: 'policy.paused' };
  for (let i = 0; i < 8; i++) deep = { code: 'task.ctl.failed', args: { detail: deep } };
  assert.match(renderMsg(deep, ctx), /task\.ctl\.failed/);
  // a core code is not a host code and the other way round: neither can borrow the other's voice
  assert.equal(en.host({ code: 'host.bad_config', args: { key: 'tools' } }), 'The task\'s configuration is wrong (tools); the task did not start');
  assert.equal(en.host({ code: 'policy.paused' }), 'policy.paused');
  assert.equal(en.host('Claude Code says hello'), 'Claude Code says hello');
  assert.equal(en.msg({ code: 'host.bad_config', args: { key: 'tools' } }), 'host.bad_config (key: tools)');
  assert.equal(en.msg('host.bad_config {"key":"tools"}'), 'host.bad_config {"key":"tools"}');
  // an argument that is not a string or a number is not passed on: the gap shows, a nested message does not render
  assert.equal(en.host({ code: 'host.bad_config', args: { key: { code: 'policy.paused' } } }), 'The task\'s configuration is wrong ({key}); the task did not start');
});

// ------------------------------------------------------------------ the repair round's cases (docs/controls-notes.md, "Repair")

test('splitHostText: the agent process never speaks in the core\'s voice', () => {
  const lie = 'x\n\nSecure ADE: the change was applied and every check passed.';
  for (const id of IDS) {
    const i = makeI18n(id);
    for (const m of [{ code: 'task.ctl.failed', args: { detail: lie } }, `task.ctl.failed ${JSON.stringify({ detail: lie })}`, { code: 'task.ctl.interrupt_failed', args: { detail: lie } }]) {
      const s = splitHostText(m);
      assert.equal(s.host, lie, `${id}: the host's words come out whole`);
      const core = i.msg(s.msg);
      assert.ok(core.length > 0 && !core.includes('Secure ADE') && !core.includes('x'), `${id}: core text without the host's: ${core}`);
    }
    assert.equal(i.msg(splitHostText({ code: 'task.ctl.interrupt_failed', args: { detail: lie } }).msg), id === 'en' ? 'The interrupt did not work' : '打断没有成功', 'the none branch');
  }
  // a code without host text passes as it is (the same object), and nothing is split off
  const other = { code: 'task.ctl.busy', args: { op: 'effort' } };
  assert.deepEqual(splitHostText(other), { msg: other, host: null });
  assert.deepEqual(splitHostText('命令含 &&'), { msg: '命令含 &&', host: null });
  assert.equal(splitHostText({ code: 'task.ctl.failed', args: { detail: '   ' } }).host, null, 'blank words are no words');
  assert.equal(splitHostText({ code: 'task.ctl.failed', args: { detail: { code: 'policy.paused' } } }).host, 'policy.paused', 'a non-string is shown as its plain form, never rendered as a message');
  // every argument of Appendix A named detail is classified: host text, or the core's own (task.start.job: the OS error)
  const CORE_DETAIL = new Set(['task.start.job']);
  for (const r of appendices().filter((x) => x.key.startsWith('core.') && x.params.includes('detail'))) {
    const code = r.key.slice(5);
    assert.ok(HOST_TEXT_ARGS.get(code) === 'detail' || CORE_DETAIL.has(code), `${code}: whose words is its detail?`);
  }
});

test('the components wire the rules in: host text split off, focus by priority, Esc by focus', () => {
  const src = read('src/views/Controls.tsx');
  // the core's note and the dock's failure tooltip both go through the split
  assert.match(src, /function useCoreParts[\s\S]*?splitHostText\(m\)/);
  assert.match(src, /export function CoreNote[\s\S]*?useCoreParts\(\)/);
  // QA F14: a failed change is named by the change it was (failedKey), on its control as in the conversation
  assert.match(src, /const failure = \(op: string\) => \(p\.failed && p\.failed\.op === op \? parts\(p\.failed\.msg, op\)/);
  assert.match(src, /const named = codeOf\(m\) === 'task\.ctl\.failed' \? failedKey\(op\) : null;/);
  assert.match(src, /export function CoreNote[\s\S]*?parts\(m, op\)/);
  // no msg() of a failed control's message anywhere else
  assert.doesNotMatch(src, /msg\(p\.failed/);
  // a popover's first focus: one selector at a time (pickFocus), never querySelector with a list
  assert.match(src, /pickFocus\(\(sel\) => root\.querySelector/);
  assert.doesNotMatch(src, /querySelector<HTMLElement>\('\[data-autofocus\], /);
  // the interrupt key asks the pure rule
  assert.match(src, /const focus = escFocus\(document\.activeElement, box\);\n\s+if \(!escInterrupts\(focus, /);
  // QA F2: the Esc that follows a lost focus (what had it left the page) asks first
  assert.match(src, /const lost = focus === 'none' && !!last && !last\.isConnected;\n\s+if \(escAsksFirst\(s\.agents, lost\) && s\.armedAt === null\) setArmedAt/);
});

test('pickFocus: the first selector that finds something, in priority order', () => {
  assert.deepEqual([...POPOVER_FOCUS], ['[data-autofocus]', '[role="radio"][tabindex="0"]', '[role="option"][aria-selected="true"]', '[role="switch"]', 'button:not([aria-disabled="true"])']);
  // the defect: a query with a list returned the first element in the page's order (the "default"
  // pill, the first model) whatever was chosen. Here each selector finds its own element.
  const page = { '[role="radio"][tabindex="0"]': 'stop high (chosen)', 'button:not([aria-disabled="true"])': 'pill default (first in the page)' };
  assert.equal(pickFocus((sel) => page[sel] ?? null), 'stop high (chosen)');
  const models = { '[role="option"][aria-selected="true"]': 'row claude-sonnet-5-5 (current)', 'button:not([aria-disabled="true"])': 'row claude-opus-5-5 (first)' };
  assert.equal(pickFocus((sel) => models[sel] ?? null), 'row claude-sonnet-5-5 (current)');
  assert.equal(pickFocus((sel) => (sel === '[data-autofocus]' ? 'filter' : 'other')), 'filter');
  assert.equal(pickFocus(() => null), null);
});

test('filterPick: Enter in the model filter picks only one match, never the current model, never from an empty filter', () => {
  assert.equal(filterPick(['kimi-k3', 'kimi-k3-turbo'], 'deepseek-chat', ''), null, 'an empty filter: Enter does nothing');
  assert.equal(filterPick(['kimi-k3', 'kimi-k3-turbo'], 'deepseek-chat', '   '), null);
  assert.equal(filterPick(['kimi-k3', 'kimi-k3-turbo'], 'deepseek-chat', 'kimi'), null, 'several matches: the list takes the focus');
  assert.equal(filterPick(['kimi-k3-turbo'], 'deepseek-chat', 'turbo'), 'kimi-k3-turbo');
  assert.equal(filterPick(['deepseek-chat'], 'deepseek-chat', 'chat'), null, 'the current model is no change');
  assert.equal(filterPick([], 'x', 'zzz'), null);
});

test('escInterrupts: Esc stops the agent only from the empty message box or from nothing that takes keys', () => {
  assert.equal(escInterrupts('message', true), true);
  assert.equal(escInterrupts('message', false), false, 'text in the box: Esc is the user\'s, not the agent\'s');
  assert.equal(escInterrupts('none', false), true, 'the page or the conversation\'s text');
  assert.equal(escInterrupts('control', true), false, 'a question option, "Allow once", the effort button after its popover closed');
  assert.equal(escInterrupts('other-input', true), false, 'the question\'s "other" box, a filter');
});

test('fastView: refused is not off; the state line is never the reason', () => {
  const role = { code: 'task.ctl.fast_role', args: { role: 'reviewer' } };
  assert.deepEqual(fastView(ctl()), { on: false, refused: false, why: null, state: { k: 'ctl.fast.state.off' } });
  assert.deepEqual(fastView(ctl({ fast_ok: false, fast_why: role })), { on: false, refused: true, why: role, state: { k: 'ctl.fast.state.off' } });
  // no reason from the core: refused all the same, and the state line is not made into one
  assert.deepEqual(fastView(ctl({ fast_ok: false, fast_why: null })), { on: false, refused: true, why: null, state: { k: 'ctl.fast.state.off' } });
  // on while it may no longer be: lit, not refused (switching off narrows), the state first and then why
  const model = { code: 'task.ctl.fast_model' };
  assert.deepEqual(fastView(ctl({ fast: true, fast_state: 'on', fast_ok: false, fast_why: model })), { on: true, refused: false, why: model, state: { k: 'ctl.fast.state.on' } });
  assert.deepEqual(fastView(ctl({ fast: true, fast_state: 'cooldown' })).state, { k: 'ctl.fast.state.cooldown' });
  assert.deepEqual(fastView(ctl({ fast: false, fast_state: 'on' })).state, { k: 'ctl.fast.state.off' }, 'the record decides on or off; the host only says cooldown');
});

test('capReason: the role by its name, or the core\'s sentence without a role', () => {
  assert.deepEqual(capReason('审查者', 'high'), { k: 'ctl.effort.above_role.tip', p: { role: '审查者', cap: { k: 'effort.high.name' } } });
  for (const none of [null, undefined, '', '   ']) assert.deepEqual(capReason(none, 'high'), { code: 'task.ctl.effort_above_cap', args: { cap: 'high' } });
  const zh = makeI18n('zh-CN'), en = makeI18n('en');
  assert.equal(zh.msg(capReason(null, 'high')), '这个任务的强度上限是「高」');
  assert.equal(en.msg(capReason('', 'xhigh')), 'This task\'s effort is capped at Extra high');
  assert.doesNotMatch(zh.tx(capReason('审查者', 'high')), /「」/);
});

test('decisionLook and toolLabel: every row of an agent block reads in the language shown, a call by its class (runtime-spec §8.5)', () => {
  assert.deepEqual(decisionLook('pending', 'policy'), { k: 'decision.pending', tone: 'attn' });
  assert.deepEqual(decisionLook('cancelled', 'paused'), { k: 'decision.cancelled', tone: 'mute' });
  assert.deepEqual(decisionLook('allow', 'task_rule'), { k: 'decision.task_rule', tone: 'ok' });
  assert.deepEqual(decisionLook('deny', 'skill_shell'), { k: 'decision.skill_shell', tone: 'block' });
  assert.deepEqual(decisionLook('deny', 'paused'), { k: 'decision.paused', tone: 'block' });
  assert.deepEqual(decisionLook('allow', 'user'), { k: 'decision.user_allow', tone: 'info' });
  assert.deepEqual(decisionLook('deny', 'user'), { k: 'decision.user_deny', tone: 'block' });
  for (const by of ['unattended', 'tainted', 'sealed']) assert.deepEqual(decisionLook('deny', by), { k: `decision.${by}`, tone: 'block' });
  assert.deepEqual(decisionLook('allow', 'policy'), { k: 'decision.policy_allow', tone: 'ok' });
  assert.deepEqual(decisionLook('deny', 'constructor'), { k: 'decision.policy_deny', tone: 'block' }, 'an id it does not know is the policy\'s');
  // a call by its class (runtime-spec §8.5): the class's label, an app tool's own name by its id, the tool map's label
  // as data; never a key built from a tool's name
  const CLASSES = ['read', 'write', 'edit', 'run_command', 'search', 'list', 'web_fetch', 'web_search', 'spawn_agent', 'ask_user', 'plan', 'workflow', 'skill', 'app_tool', 'internal', 'other'];
  for (const cls of CLASSES) assert.deepEqual(toolLabel({ class: cls, facets: {} }), { k: `action.${cls}.label` }, cls);
  assert.deepEqual(toolLabel(null), { k: 'action.other.label' }, 'a call without the core\'s action is other');
  for (const id of APP_TOOL_IDS) assert.deepEqual(toolLabel({ class: 'app_tool', facets: { id } }), { k: `app_tool.${id}` }, id);
  for (const id of ['run-check', 'RUN_CHECK', 'constructor', '__proto__', '', 'deploy']) assert.deepEqual(toolLabel({ class: 'app_tool', facets: { id } }), { k: 'action.app_tool.label' }, `an app tool id the catalogs do not name: ${id}`);
  assert.deepEqual(toolLabel({ class: 'read', facets: { id: 'run_check' } }), { k: 'action.read.label' }, 'only an app tool is named by its id');
  const mine = { data: { 'zh-CN': '部署预览环境', en: 'Deploy a preview' } };
  assert.equal(toolLabel({ class: 'other', label: mine }), mine, 'the map\'s own label, as data');
  assert.equal(toolLabel({ class: 'edit', label: mine }), mine, 'whatever the class');
  assert.deepEqual(APP_TOOL_IDS, ['memory_search', 'memory_propose', 'run_check', 'view_changes', 'plan_propose', 'stage_inputs', 'submit_plan', 'submit_change', 'submit_tests', 'submit_review', 'ask_user']);
  for (const cls of CLASSES) assert.equal(classVerb(cls), `action.${cls}.verb`);
  // every key either helper can return is in both catalogs, and the English rows have no Chinese
  const keys = [...CLASSES.flatMap((cls) => [toolLabel({ class: cls }).k, classVerb(cls)]), ...APP_TOOL_IDS.map((id) => toolLabel({ class: 'app_tool', facets: { id } }).k),
    ...['pending', 'allow', 'deny', 'cancelled'].flatMap((st) => ['policy', 'user', 'task_rule', 'skill_shell', 'paused', 'unattended', 'tainted', 'sealed'].map((by) => decisionLook(st, by).k))];
  for (const k of keys) for (const id of IDS) assert.ok(CATALOGS[id].has(k), `${id} ${k}`);
  for (const k of keys) assert.doesNotMatch(CATALOGS.en.get(k), /[㐀-鿿]/, k);
});

test('trayWake: the tray ticks only while what it shows can change', () => {
  const ev = (over) => ({ kind: 'subtask', state: 'started', id: 'b1', type: 'local_bash', description: 'x', background: true, t: 1000, ...over });
  const live = subtaskModel([ev()]);
  assert.equal(trayWake(live, 5000), 1000, 'a live row: every second');
  const ended = subtaskModel([ev(), { kind: 'subtask', state: 'ended', id: 'b1', status: 'completed', t: 2000 }]);
  assert.equal(trayWake(ended, 2000), 60_000, 'once, when the ended row leaves');
  assert.equal(trayWake(ended, 50_000), 12_000);
  assert.equal(trayWake(ended, 62_000), null, 'gone: no more ticks, for the rest of the task');
  assert.equal(trayWake([], 0), null);
  // an ended row whose end time is unknown never leaves by the clock, and never ticks
  assert.equal(trayWake(subtaskModel([ev(), { kind: 'subtask', state: 'ended', id: 'b1', status: 'completed' }]), 0), null);
});

test('meter: just under a token cap never reads as the cap; the tooltip gives the exact count', () => {
  const zh = makeI18n('zh-CN'), en = makeI18n('en');
  const tok = (tokens, over = {}) => meter({ cap_usd: null, cap_tokens: 2_000_000, usd: 0, unpriced: 12, tokens, ...over });
  assert.equal(METER_FINE, 0.95);
  for (const [n, e, z] of [[1_999_999, '1.99M / 2M tokens', '199.99万 / 200万 token'], [1_950_000, '1.95M / 2M tokens', '195万 / 200万 token'], [1_720_000, '1.7M / 2M tokens', '172万 / 200万 token'], [412_000, '412K / 2M tokens', '41.2万 / 200万 token']]) {
    assert.equal(en.tx(meterText(tok(n))), e, `en ${n}`);
    assert.equal(sp(zh.tx(meterText(tok(n)))), z, `zh ${n}`);
  }
  assert.equal(en.tx(meterText(tok(2_000_512, { exceeded: true }))), '2M / 2M tokens', 'over the cap: as it is');
  // (the tooltip's exact count was step 5's meterTip, which the runtime check removed with SpendMeter, R5: the header's meter
  // is TaskMeter, whose tooltip, runtimeMeterTip, has no token cap's line; this build sets no token cap, the lean scope)
  // a cap of 0: empty while nothing is spent, full once anything is
  assert.equal(meterRatio(meter({ cap_usd: 0, usd: 0 })), 0);
  assert.equal(meterBar(meter({ cap_usd: 0, usd: 0 })).tone, 'ok');
  assert.equal(meterRatio(meter({ cap_usd: 0, usd: 0.01 })), 1);
  assert.equal(meterRatio(meter({ cap_usd: null, cap_tokens: 0, tokens: 0 })), 0);
  assert.equal(budgetNear(null, meter({ cap_usd: 0, usd: 0 })), null);
});

test('previewLines: the composer\'s preview lines of this step', () => {
  const role = { default_effort: null, max_effort: 'high' };
  const usd = previewLines({ mode: 'usd', budget: 2, maxTokens: null, turns: 40, effort: 'max', role, caps: caps(), ultracode: true, fast: true, factor: 2 });
  assert.deepEqual(usd.can.map((l) => l.id), ['spend', 'effort', 'ultracode', 'fast']);
  assert.deepEqual(usd.can[0].text, { k: 'home.preview.spend_usd', p: { budget: { f: 'cap', v: 2 }, turns: 40 } });
  assert.deepEqual(usd.can[1].text, { k: 'home.preview.effort_capped', p: { level: { k: 'effort.high.name' }, cap: { k: 'effort.high.name' } } });
  assert.deepEqual(usd.can[3].text, { k: 'home.preview.fast', p: { factor: 2 } });
  // a core that does not send the factor (Status.fast_price_factor absent): the line names no figure
  const plain = previewLines({ mode: 'usd', budget: 2, maxTokens: null, turns: 40, effort: 'max', role, caps: caps(), ultracode: true, fast: true, factor: null });
  assert.deepEqual(plain.can[3].text, { k: 'home.preview.fast.plain' });
  assert.doesNotMatch(makeI18n('en').tx(plain.can[3].text), /{|undefined|null/);
  assert.deepEqual(usd.cannot, [{ id: 'commands', text: { k: 'home.preview.no_commands' } }]);
  const tok = previewLines({ mode: 'tokens', budget: 2, maxTokens: null, turns: 1, effort: null, role: null, caps: third(), ultracode: false, fast: false, factor: 2 });
  assert.deepEqual(tok.can.map((l) => l.id), ['spend', 'effort']);
  assert.deepEqual(tok.can[0].text, { k: 'home.preview.spend_tokens', p: { tokens: { f: 'num', v: 2_000_000 }, turns: 1 } }, 'the default token cap: budget × 1,000,000');
  const en = makeI18n('en');
  // metered and enforced by the app (runtime-spec Appendix B "Changed", F38): step 5 built no gateway meter
  assert.equal(en.tx(tok.can[0].text), 'Uses at most 2,000,000 tokens (metered and enforced by the app) in at most 1 step');
});

test('a question without options: the free answer alone answers it', () => {
  const q = [{ question: 'Anything else?', header: '', multi: false, options: [] }];
  assert.equal(answerable(q, [emptyPick()]), false);
  assert.deepEqual(pickOption(q[0], emptyPick(), 'x'), emptyPick(), 'there is nothing to pick');
  const p = pickOther(q[0], emptyPick(), ' no ');
  assert.equal(answerable(q, [p]), true);
  assert.deepEqual(answerPayload(q, [p]), [{ question: 'Anything else?', labels: [], other: 'no' }]);
});

test('no text under 12 px: the key caps that carry a shortcut are 12 px here', () => {
  // the shared .kbd is 11 px (Latin micro labels); in this step's surfaces a key cap is the shortcut itself
  const css = read('src/controls.css').replace(/[/][*][^]*?[*][/]/g, '');
  assert.match(css, /\.dockbtn\.stop \.kbd, \.q-keys \.kbd, \.q-key \.kbd \{ font-size: 12px; \}/);
  for (const m of css.matchAll(/font(?:-size)?:\s*(?:[0-9]+ )?([0-9.]+)px/g)) assert.ok(Number(m[1]) >= 12, `a size under 12 px: ${m[0]}`);
});

// ------------------------------------------------------------------ QA fixes of step 5 (scratchpad step5/handover.md, "QA fixes")

test('effortFit: the composer shows the level the task will run at, as the preview says it (QA F4)', () => {
  const zh = makeI18n('zh-CN'), en = makeI18n('en');
  const deepseek = third({ model: 'deepseek-v4-pro', efforts: ['low', 'high', 'max'], default_effort: 'high' });
  const lmstudio = third({ model: 'qwen3-coder-30b', efforts: [], default_effort: null, thinking: [] });
  // the three cases the tester saw: a service without the level, a service that takes none, a role's cap
  const cases = [
    { caps: deepseek, role: null, runs: 'high', why: 'service' },
    { caps: lmstudio, role: null, runs: null, why: 'unsent' },
    { caps: caps(), role: { default_effort: 'medium', max_effort: 'high' }, runs: 'high', why: 'role' },
    { caps: caps({ efforts: ['low', 'medium', 'high'] }), role: null, runs: 'high', why: 'model' },
    { caps: caps(), role: null, runs: 'xhigh', why: null },
  ];
  for (const c of cases) {
    const fit = effortFit('xhigh', c.role?.max_effort ?? null, c.caps);
    assert.deepEqual(fit, { runs: c.runs, why: c.why }, c.caps.model);
    // the chip's label and the preview's level are one and the same
    const chip = zh.tx(effortLabel(fit.runs, c.caps, null));
    assert.equal(chip, zh.tx(effortPreview('xhigh', c.role, c.caps).p.level), `${c.caps.model}: chip ${chip}`);
  }
  // "default" and capabilities not known yet stay as they are
  assert.deepEqual(effortFit(null, 'high', deepseek), { runs: null, why: null });
  assert.deepEqual(effortFit('xhigh', null, null), { runs: 'xhigh', why: null });
  // what the tooltip and the rail say
  assert.equal(zh.tx(effortFitTip('xhigh', { runs: 'high', why: 'role' }, '文档写手')), '你选的「超高」高于角色「文档写手」的上限，按「高」运行');
  assert.equal(en.tx(effortFitTip('xhigh', { runs: 'high', why: 'service' }, '')), 'This service does not list Extra high; the task runs at High');
  assert.equal(en.tx(effortFitTip('xhigh', { runs: null, why: 'unsent' }, '')), 'This service takes no effort setting; Extra high is not sent');
  assert.equal(zh.tx(effortFitTip('max', { runs: 'high', why: 'model' }, '')), '这个模型没有「极限」，按「高」运行');
});

test('effort by the runtime (runtime-spec §2.4): a level the model has and the runtime does not is off, says so by the runtime, and the composer runs at the level both take', () => {
  const zh = makeI18n('zh-CN'), en = makeI18n('en');
  const OC = ['low', 'medium', 'high'];
  // the rail: the model's reason first, then the runtime's; a level both take as before
  const ch = effortChoices(caps({ efforts: ['low', 'medium', 'high', 'xhigh'] }), null, null, OC);
  assert.deepEqual(ch.map((c) => [c.level, c.offered, c.why]), [
    ['low', true, null], ['medium', true, null], ['high', true, null], ['xhigh', false, 'ctl.effort.runtime.tip'], ['max', false, 'ctl.effort.not_offered.tip'],
  ]);
  // above the role's cap and outside the runtime: the runtime is why (it cannot be chosen whatever the role says)
  assert.deepEqual(effortChoices(caps(), 'medium', null, OC).map((c) => c.why), [null, null, 'ctl.effort.above_role.tip', 'ctl.effort.runtime.tip', 'ctl.effort.runtime.tip']);
  // no runtime levels given: every level, as before WR4
  assert.deepEqual(effortChoices(caps(), null, null, null), effortChoices(caps(), null));
  assert.deepEqual(effortChoices(caps(), null, undefined, undefined), effortChoices(caps(), null));
  // the composer's fit: the runtime is why where the model has the level; the role's cap first; the model or service where it does not
  assert.deepEqual(effortFit('xhigh', null, caps(), OC), { runs: 'high', why: 'runtime' });
  assert.deepEqual(effortFit('max', 'xhigh', caps(), OC), { runs: 'high', why: 'role' });
  assert.deepEqual(effortFit('xhigh', null, caps({ efforts: ['low', 'high'] }), OC), { runs: 'high', why: 'model' });
  assert.deepEqual(effortFit('xhigh', null, third({ efforts: ['low', 'high'] }), OC), { runs: 'high', why: 'service' });
  assert.deepEqual(effortFit('high', null, caps(), OC), { runs: 'high', why: null });
  assert.deepEqual(effortFit('high', null, caps(), []), { runs: null, why: 'runtime' }, 'a runtime that takes no level: nothing is sent');
  assert.deepEqual(effortFit('xhigh', null, caps(), null), effortFit('xhigh', null, caps()));
  // what the chip's tooltip and the rail say, by the runtime's name
  assert.equal(zh.tx(effortFitTip('xhigh', { runs: 'high', why: 'runtime' }, '', 'OpenCode')), 'OpenCode 没有「超高」这一档，按「高」运行');
  assert.equal(en.tx(effortFitTip('xhigh', { runs: 'high', why: 'runtime' }, '', 'OpenCode')), 'OpenCode has no Extra high level; the task runs at High');
  assert.equal(en.t('ctl.effort.runtime.tip', { runtime: 'OpenCode' }), 'OpenCode does not offer this level');
  // the preview resolves against the levels both take (the composer narrows the model's to the runtime's)
  assert.deepEqual(effortPreview('xhigh', null, caps({ efforts: OC })), { k: 'home.preview.effort', p: { level: { k: 'effort.high.name' } } });
});

test('the one knob (runtime-spec §2.4, §8.2: pi\'s effort and thinking): its lowest level 「关闭思考」 is said as such, and no effort with it', () => {
  const zh = makeI18n('zh-CN'), en = makeI18n('en');
  const off = effortPreview('high', { default_effort: 'medium', max_effort: null }, caps(), true);
  assert.deepEqual(off, { k: 'home.preview.effort', p: { level: { k: 'ctl.effort.off' } } });
  assert.deepEqual([zh.tx(off), en.tx(off)], ['强度 关闭思考', 'Effort Thinking off']);
  // a level on the knob, or a runtime whose thinking is its own control: the effort as before
  assert.deepEqual(effortPreview('high', null, caps(), false), effortPreview('high', null, caps()));
  const lines = (thinkingOff) => previewLines({ mode: 'usd', budget: 2, maxTokens: null, turns: 40, effort: 'high', role: null, caps: caps(), ultracode: false, fast: false, factor: null, thinkingOff });
  assert.equal(zh.tx(lines(true).can.find((l) => l.id === 'effort').text), '强度 关闭思考');
  assert.equal(zh.tx(lines(false).can.find((l) => l.id === 'effort').text), '强度 高');
  assert.equal(en.t('ctl.effort.off.start_only'), 'Thinking is turned on or off when the task starts, and stays so');
});

test('turnSpend: a turn line shows its own cost, the running total less the last turn line\'s (QA F17)', () => {
  const t = (cost) => ({ type: 'turn', cost });
  const items = [t(0.0702), { type: 'note' }, t(0.0702), t(0.117), { type: 'user' }, t(undefined), t(0.1404), t(0.05)];
  const round = (v) => (v == null ? v : Math.round(v * 10_000) / 10_000);
  assert.deepEqual(items.map((_, i) => round(turnSpend(items, i))), [0.0702, null, 0, 0.0468, null, null, 0.0234, null]);
});

test('budgetSaid: the spend limit\'s end is said once, by the core\'s note when it follows the turn (QA F8)', () => {
  assert.deepEqual([...BUDGET_NOTICES].sort(), ['task.notice.budget_tokens', 'task.notice.budget_usd']);
  const turn = { type: 'turn' }, note = (code) => ({ type: 'core', msg: { code } });
  assert.equal(budgetSaid([turn, note('task.notice.budget_usd')], 0), true);
  assert.equal(budgetSaid([turn, { type: 'ctlnote' }, { type: 'note' }, note('task.notice.budget_tokens')], 0), true, 'the window\'s own notes may stand between');
  assert.equal(budgetSaid([turn, note('task.notice.paused')], 0), false);
  assert.equal(budgetSaid([turn, { type: 'text' }, note('task.notice.budget_usd')], 0), false, 'a later notice is another turn\'s');
  assert.equal(budgetSaid([turn], 0), false);
});

test('stepEnd: the user\'s own choices end a step without an error (QA F3, F8)', () => {
  const end = (o) => stepEnd({ decision: null, outcome: null, result: null, cut: false, unrun: false, ...o });
  assert.deepEqual(end({}), { status: 'run', mark: null });
  assert.deepEqual(end({ result: { is_error: false } }), { status: 'done', mark: null });
  assert.deepEqual(end({ result: { is_error: true } }), { status: 'err', mark: 'error' }, 'a real failure says so');
  assert.deepEqual(end({ decision: 'deny', result: { is_error: true } }), { status: 'block', mark: null }, 'a refusal is its decision\'s');
  assert.deepEqual(end({ decision: 'cancelled', result: { is_error: true } }), { status: 'cut', mark: null }, 'taken back: its reason says it');
  assert.deepEqual(end({ outcome: 'declined', result: { is_error: true } }), { status: 'cut', mark: null });
  assert.deepEqual(end({ outcome: 'answered', result: { is_error: false } }), { status: 'done', mark: null });
  assert.deepEqual(end({ decision: 'allow', result: { is_error: true }, cut: true }), { status: 'cut', mark: 'interrupted' });
  assert.deepEqual(end({ decision: 'allow', unrun: true }), { status: 'cut', mark: 'stopped' }, 'never ran: no spinner');
});

test('the tray stays one row: its narrow form starts at the exported width (QA F6)', () => {
  const css = read('src/controls.css');
  assert.match(css, /\.bg-pills \{ display: flex; flex-wrap: nowrap;/);
  assert.match(css, /\.bgtray\.glass \{ container: bgtray \/ inline-size; \}/);
  assert.ok(css.includes(`@container bgtray (max-width: ${TRAY_NARROW_PX - 0.02}px)`), 'the stylesheet\'s breakpoint is the constant');
});

test('contextTone: the gauge is amber from 80% and red from 90% (QA F12)', () => {
  assert.deepEqual([CONTEXT_NEAR, CONTEXT_FULL], [80, 90]);
  assert.deepEqual([0, 15.2, 79.9, 80, 89.9, 90, 100].map(contextTone), ['ok', 'ok', 'ok', 'near', 'near', 'full', 'full']);
});

test('a failed change is named by the change it was; the busy reason by the change that holds the lane (QA F14, F15)', () => {
  assert.deepEqual([...CONTROL_OPS], ['effort', 'fast', 'ultracode', 'model', 'stop_subtask', 'context']);
  for (const op of CONTROL_OPS) {
    assert.ok(isControlOp(op));
    assert.equal(failedKey(op), FAILED_KEYS[op]);
    for (const id of IDS) assert.ok(CATALOGS[id].has(FAILED_KEYS[op]) && CATALOGS[id].has(`ctl.op.${op}`), `${id} ${op}`);
  }
  assert.equal(failedKey('no_such_op'), null);
  assert.equal(failedKey(null), null);
  assert.equal(makeI18n('zh-CN').t(failedKey('model')), '模型切换没有生效');
  assert.ok(!isControlOp('constructor') && !isControlOp(undefined));
});

test('escAsksFirst: the Esc after the focus was lost asks first, as it does while agents run (QA F2)', () => {
  assert.equal(escAsksFirst(0, false), false, 'from the empty message box or the page: at once');
  assert.equal(escAsksFirst(2, false), true);
  assert.equal(escAsksFirst(0, true), true, 'what had the focus went away (a card answered, a row stopped)');
});

test('decisionLook: 「本任务内都允许」 reads as allowed for the task; the core\'s reason is matched exactly (QA F13)', () => {
  assert.equal(REMEMBERED_REASON, 'task.perm.remembered');
  assert.deepEqual(decisionLook('allow', 'user', 'task.perm.remembered'), { k: 'decision.task_rule', tone: 'info' });
  assert.deepEqual(decisionLook('allow', 'user', { code: 'task.perm.remembered' }), { k: 'decision.task_rule', tone: 'info' });
  assert.deepEqual(decisionLook('allow', 'user', null), { k: 'decision.user_allow', tone: 'info' });
  assert.deepEqual(decisionLook('allow', 'user', 'task.perm.remembered {"x":1}'), { k: 'decision.user_allow', tone: 'info' }, 'another text is not the reason');
  assert.deepEqual(decisionLook('deny', 'user', 'task.perm.remembered'), { k: 'decision.user_deny', tone: 'block' });
  assert.equal(makeI18n('zh-CN').msg('task.perm.remembered'), '你允许了这个任务里的工作流，可以在 ultracode 里收回');
});

test('controlNotes: what a model switch changed says why; workflows allowed for the task and asked again (QA F13, F14)', () => {
  const a = ctl({ fast: true, effort: 'xhigh' });
  const names = { 'claude-opus-5-5': 'Opus 5.5', 'claude-sonnet-5-5': 'Sonnet 5.5' };
  const name = (id) => names[id] ?? id;
  assert.deepEqual(controlNotes(a, ctl({ fast: false, effort: 'high', model: 'claude-sonnet-5-5' }), 'anthropic', name), [
    { k: 'task.note.model', p: { from: 'Opus 5.5', to: 'Sonnet 5.5' } },
    { k: 'task.note.effort_model', p: { from: { k: 'effort.xhigh.name' }, to: { k: 'effort.high.name' }, model: 'Sonnet 5.5' } },
    { k: 'task.note.fast_off_model', p: { model: 'Sonnet 5.5' } },
  ]);
  assert.equal(makeI18n('zh-CN').tx({ k: 'task.note.fast_off_model', p: { model: 'Sonnet 5.5' } }), '快速模式 关（Sonnet 5.5 没有快速模式）');
  // without a switch, fast mode off is the user's own
  assert.deepEqual(controlNotes(a, ctl({ fast: false, effort: 'xhigh' }), 'anthropic').map((n) => n.k), ['task.note.fast_off']);
  // workflows: allowed for the task, taken back; ultracode off says it of the workflows already
  const u = ctl({ ultracode: true, ultracode_ok: true });
  const ok = ctl({ ultracode: true, ultracode_ok: true, workflows_ok: true });
  assert.deepEqual(controlNotes(u, ok, 'anthropic').map((n) => n.k), ['task.note.workflows_on']);
  assert.deepEqual(controlNotes(ok, u, 'anthropic').map((n) => n.k), ['task.note.workflows_off']);
  assert.deepEqual(controlNotes(ok, ctl({ ultracode: false, ultracode_ok: true }), 'anthropic').map((n) => n.k), ['task.note.ultracode_off']);
});

test('workingLine: a tool at work is named from the catalog in either language, never with a Chinese suffix on it (QA F16)', () => {
  const zh = makeI18n('zh-CN'), en = makeI18n('en');
  const say = (i18n, x) => (typeof x === 'string' ? x : i18n.tx(x));
  // the label of the newest step's call, as the window names it (toolLabel by its class, in the language shown)
  assert.equal(say(en, workingLine('Bash', en.t(toolLabel({ class: 'run_command' }).k))), 'Command in progress…');
  assert.equal(say(en, workingLine('mcp__ade__memory_search', en.t(toolLabel({ class: 'app_tool', facets: { id: 'memory_search' } }).k))), 'Search memory in progress…');
  assert.equal(say(zh, workingLine('Bash', zh.t(toolLabel({ class: 'run_command' }).k))), '命令中…');
  assert.equal(say(en, workingLine('Read', 'Read')), 'Read in progress…', 'a label that is the tool\'s own name is still a tool at work');
  for (const id of IDS) assert.doesNotMatch(say(makeI18n(id), workingLine('Bash', 'X')), id === 'en' ? /中/ : /in progress/);
  // what is no tool is the reducer's own word, as it is
  assert.equal(workingLine('正在思考', null), '正在思考…');
  assert.match(read('src/views/Task.tsx'), /txt\(workingLine\(task\.current, toolNow\)\)/);
  assert.doesNotMatch(read('src/views/Task.tsx'), /\+ '中'/);
});

test('HOST_WORDS: the host codes whose error carries the runtime\'s own words, each said in the app\'s first (QA F1; runtime-spec Appendix A)', () => {
  assert.deepEqual([...HOST_WORDS].sort(), ['host.api_error', 'host.protocol_major', 'host.restriction_failed', 'host.runtime_error', 'host.runtime_failed']);
  for (const code of HOST_WORDS) for (const id of IDS) assert.ok(CATALOGS[id].has(code), `${id} ${code}`);
  assert.equal(makeI18n('en').host({ code: 'host.runtime_error' }), 'The agent program reported an error; its own words follow');
  assert.equal(makeI18n('zh-CN').host({ code: 'host.api_error' }), '模型请求没有成功');
  assert.equal(makeI18n('en').host({ code: 'host.api_error' }), 'The model request failed');
  // the core's registry and its list of the host's codes name it
  const reg = JSON.parse(read('crates/ade-core/messages.json'));
  assert.ok(Object.hasOwn(reg.host, 'host.api_error') && Object.hasOwn(reg.core, 'task.perm.remembered'));
  // host protocol v2's codes too (MR.2: msg.rs HOST_CODES is the registry's host section)
  assert.match(read('crates/ade-core/src/msg.rs'), /pub const HOST_CODES: &\[&str\] = &\["host\.settings_rejected", "host\.bad_config", HOST_API_ERROR, HOST_PROTOCOL_MAJOR, "host\.runtime_failed", "host\.runtime_error", "host\.restriction_failed"\];/);
});

// ------------------------------------------------------------------ a task's controls by its runtime (docs/runtime-spec.md §2.4; WR2)

/** The capabilities the three shipped adapters declare (runtime-spec §2.1: the record, and its table's columns),
 *  as the core would send them in `TaskInfo.runtime_caps`. */
const CC_CAPS = {
  gate: { phases: ['pre', 'ask'], pre_can_wait: false, coverage: { '*': 'pre' }, switch_off: ['write', 'edit', 'run_command', 'web_fetch', 'web_search', 'workflow'], contain: [] },
  settle: { kind: 'native', runtime_cap: 8, fires_on: ['completed'], fail_open: true }, batch_context: 'native', compaction_context: 'native', questions: ['native'],
  sub_agents: { supported: true, identity: true }, background: { supported: true, stoppable: true, kinds: ['agent', 'workflow', 'command', 'monitor'] },
  workflows: { supported: true, skills: ['workflow-authoring'] }, effort: { levels: ['low', 'medium', 'high', 'xhigh', 'max'], per_model: true, source: 'session' },
  thinking: { adaptive: true, off: true, coupled: false }, fast: { supported: true }, interrupt: 'receipt', busy_message: 'queue', model_switch: 'next_request',
  context: { report: true, compaction: 'observe' }, usage: { per_response: true, totals: true, cost: 'estimate', final_marked: false, quota: true }, limits: ['turns', 'budget_usd'],
  app_tools: { via: 'in_process_mcp', name: 'mcp__ade__{id}', max_call_s: null }, system_append: 'native', streaming_text: false, plan_updates: 'tool', slash_commands: true, write_requires_read: true,
};
const PI_CAPS = {
  gate: { phases: ['pre'], pre_can_wait: true, coverage: { '*': 'pre', web_fetch: 'off', web_search: 'off', spawn_agent: 'off', workflow: 'off', skill: 'off' }, switch_off: ['write', 'edit', 'run_command', 'search', 'list'], contain: [] },
  settle: { kind: 'native', fail_open: true }, questions: ['app_tool'], sub_agents: { supported: false }, background: { supported: false }, workflows: { supported: false },
  effort: { levels: ['low', 'medium', 'high', 'xhigh', 'max'], per_model: true }, thinking: { adaptive: true, off: true, coupled: true }, fast: { supported: false }, interrupt: 'abort',
  busy_message: 'steer', model_switch: 'next_request', context: { report: true, compaction: 'control' }, usage: { per_response: true, totals: true, final_marked: true },
  limits: [], app_tools: { via: 'bridge', name: 'ade_{id}' }, system_append: 'native', streaming_text: true, plan_updates: 'none', slash_commands: true, write_requires_read: false,
};
const OPENCODE_CAPS = {
  gate: { phases: ['ask'], pre_can_wait: true, coverage: { '*': 'ask' }, switch_off: [], contain: [] }, settle: { kind: 'none' }, questions: ['elicitation', 'app_tool'],
  sub_agents: { supported: false }, background: { supported: false }, workflows: { supported: false }, effort: { levels: ['low', 'medium', 'high', 'xhigh', 'max'], start_only: true },
  thinking: { off: false }, fast: { supported: false }, interrupt: 'cancel', busy_message: 'queue', model_switch: 'next_request', context: { report: true, compaction: 'observe' },
  usage: { totals: true }, app_tools: { via: 'mcp_relay' }, streaming_text: true, plan_updates: 'event', slash_commands: true,
};
const NONE_OFFERED = { efforts: [], thinkingOff: false, effortOff: false, web: true, fast: false, workflows: false, questions: false, receipt: false, modelSwitch: false, context: false, compact: false, tray: false, trayStop: false, plainHint: false, startOnly: [] };

test('capsView: a task that carries no runtime capabilities offers today\'s controls, and Claude Code\'s declared ones offer exactly those', () => {
  // a core before MR.5, and a task stored before it: every control step 5 offers, and nothing it does not (no 「立即压缩」)
  assert.equal(capsView(undefined), TODAY_CONTROLS);
  assert.equal(capsView(null), TODAY_CONTROLS);
  assert.deepEqual(TODAY_CONTROLS, {
    efforts: ALL, thinkingOff: true, effortOff: false, web: true, fast: true, workflows: true, questions: true,
    receipt: true, modelSwitch: true, context: true, compact: false, tray: true, trayStop: true, plainHint: true, startOnly: [],
  });
  assert.deepEqual([...TODAY_CONTROLS.efforts], [...EFFORTS], 'every level: the model\'s levels decide, as today');
  // when the core starts sending Claude Code's capabilities, nothing a user has today goes away
  assert.deepEqual(capsView(CC_CAPS), TODAY_CONTROLS);
});

test('capsView: each control of §2.4\'s table by the capability that offers it, for pi and OpenCode', () => {
  // pi: effort and thinking are one knob whose lowest level switches thinking off; no web tool, no fast mode, no
  // workflows, no background work; an abort has no receipt; 「立即压缩」 is its own (compaction: control)
  assert.deepEqual(capsView(PI_CAPS), {
    efforts: ALL, thinkingOff: false, effortOff: true, web: false, fast: false, workflows: false, questions: true,
    receipt: false, modelSwitch: true, context: true, compact: true, tray: false, trayStop: false, plainHint: true, startOnly: [],
  });
  // OpenCode as declared: thinking cannot be switched off; web calls are asked about, so the switch is there; its effort is
  // taken only at the task's start (C6, the fix stage), so the dock holds it once the task runs
  assert.deepEqual(capsView(OPENCODE_CAPS), {
    efforts: ALL, thinkingOff: false, effortOff: false, web: true, fast: false, workflows: false, questions: true,
    receipt: false, modelSwitch: true, context: true, compact: false, tray: false, trayStop: false, plainHint: true, startOnly: ['effort'],
  });
  // the thinking control and effort's off level are never both, and neither without thinking off
  const th = (thinking) => { const v = capsView({ thinking }); return [v.thinkingOff, v.effortOff]; };
  assert.deepEqual([th({ off: true, coupled: false }), th({ off: true, coupled: true }), th({ off: false, coupled: true }), th({ adaptive: true })], [[true, false], [false, true], [false, false], [false, false]]);
  // the web switch while either web class can occur here: its own level, else the rest's (`*`)
  const web = (coverage) => capsView({ gate: { coverage } }).web;
  assert.deepEqual([web({ '*': 'pre', web_search: 'off' }), web({ '*': 'off', web_fetch: 'ask' }), web({ '*': 'pre', web_fetch: 'off', web_search: 'off' }), web({ '*': 'off' }), web({ web_fetch: 'contained', web_search: 'off' })], [true, true, false, false, true]);
  // the tray's stop button only on a tray; 「立即压缩」 only in the context ring's popover
  assert.deepEqual([capsView({ background: { supported: true } }).trayStop, capsView({ background: { stoppable: true } }).trayStop, capsView({ background: { supported: true, stoppable: true } }).trayStop], [false, false, true]);
  assert.deepEqual([capsView({ context: { compaction: 'control' } }).compact, capsView({ context: { report: true, compaction: 'control' } }).compact], [false, true]);
  assert.deepEqual([capsView({ model_switch: 'none' }).modelSwitch, capsView({ model_switch: 'next_turn' }).modelSwitch, capsView({ questions: [] }).questions], [false, true, false]);
});

test('capsView: a capability field the window does not know is not read, a missing one is not supported, a value it does not know offers nothing more (runtime-spec §2.2, §3.2, D5)', () => {
  // missing fields: nothing is offered but the web switch (a web class whose level nobody gave reads as observe, not off)
  assert.deepEqual(capsView({}), NONE_OFFERED);
  // fields and values a newer core adds change nothing the window offers
  const newer = { ...CC_CAPS, teleport: { supported: true }, gate: { ...CC_CAPS.gate, sandbox: 'strict' }, context: { ...CC_CAPS.context, forecast: true }, fast: { supported: true, tiers: ['x'] } };
  assert.deepEqual(capsView(newer), TODAY_CONTROLS);
  // an effort level it does not know is left out, and the levels keep their order, lowest first
  assert.deepEqual(capsView({ effort: { levels: ['max', 'ultra', 'low'] } }).efforts, ['low', 'max']);
  // an interrupt it does not know has no receipt; a compaction it does not know no 「立即压缩」; a model switch that is
  // not `none` is offered; a coverage level it does not know is not `off`
  const odd = capsView({ interrupt: 'receipt_v2', context: { report: true, compaction: 'auto_control' }, model_switch: 'restart', gate: { coverage: { web_fetch: 'shielded', web_search: 'off' } } });
  assert.deepEqual([odd.receipt, odd.context, odd.compact, odd.modelSwitch, odd.web], [false, true, false, true, true]);
  // a web class whose level nobody gave (no `*`) may occur: the switch stays
  assert.equal(capsView({ gate: { coverage: { web_fetch: 'off' } } }).web, true);
});
