// The agent runtimes as the window shows them (src/runtimes.ts; docs/runtime-spec.md §8.2 to §8.9, WR1 to WR5): the
// list's pills and each runtime's one fix, the doctor's rows, what loads, the capabilities grid and the coverage
// strip, the install sheet's facts and steps, the first-run card's order (Q1), a task's controls by its runtime, the
// choice of a runtime (where it came from, the picker's rows, what a stage and a read-only role need), the catalogs
// holding every key these surfaces say, and the views and their stylesheet keeping to the app's rules. runtimes.ts imports only
// src/i18n and src/own.ts at run time, so Node loads it directly with its type stripping.
//
// node --test tests/runtimes.test.mjs        (or: npm test)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as rt from '../src/runtimes.ts';
import { holdAddition, meterFigure, meterLine, meterTags, RESET_WEEK_DAYS, resetTime, runtimeMeterTip, TODAY_USAGE } from '../src/controls.ts';
import { CATALOGS, LOCALES } from '../src/i18n/locales.ts';
import { makeI18n } from '../src/i18n/make.ts';

const src = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const row = (id, state, msg = null, extra = {}) => ({ id, state, msg, evidence: null, ...extra });
const m = (code, args = {}) => ({ code, args });
const PROBED = [row('found', 'pass'), row('version', 'pass'), row('launch', 'pass'), row('handshake', 'pass'), row('sign_in', 'pass'), row('models', 'pass')];
const status = (o = {}) => ({
  id: 'claude-code', name: { key: 'runtime.claude-code.name' }, glyph: { text: 'C', hue: 45 }, protocol: 'v2',
  candidates: [{ exe: 'C:\\Users\\dev\\.local\\bin\\claude.exe', version: '2.1.353', source: 'native', file_ms: 0 }], chosen: 0,
  checks: PROBED, ready: true, auth: [{ mode: 'gateway', ready: true, account_label: null, services: ['anthropic'] }], caps: null, models: [], tested: true, modified: false, checked_at: 0,
  compat: { range: '>=2.1.327, <3.0.0', tested: ['2.1.353'] }, installable: true, update: { busy_blocks: false }, login: null,
  isolation: [{ mode: 'gateway', loads: [], skips: ['settings', 'hooks'] }], side_hosts: ['api.anthropic.com'], user_entry: false, ...o,
});
const pi = (o = {}) => status({
  id: 'pi', name: { key: 'runtime.pi.name' }, glyph: { text: 'π', hue: 265 },
  auth: [{ mode: 'gateway', ready: true, account_label: null, services: ['anthropic'] }, { mode: 'own_login', ready: false, account_label: null, services: [] }],
  login: { providers: ['anthropic'] }, compat: { range: '>=1.1.0, <2.0.0', tested: ['1.11.0'] }, ...o,
});
const missing = (s) => ({ ...s, candidates: [], chosen: null, checks: [row('found', 'fail', m('runtime.not_found', { runtime: s.id }))], ready: false, update: null });
const failing = (s, r) => ({ ...s, checks: [...s.checks.filter((c) => c.id !== r.id), r], ready: false });

test('regLabel: a catalog key, an entry\'s own words in the language shown, a key the catalogs lack as written', () => {
  assert.deepEqual(rt.regLabel({ key: 'runtime.pi.name' }, 'en'), { k: 'runtime.pi.name' });
  assert.deepEqual(rt.regLabel({ key: 'runtime.acme.name' }, 'en'), { data: 'runtime.acme.name' });
  assert.deepEqual(rt.regLabel({ data: 'Acme' }, 'zh-CN'), { data: 'Acme' });
  const both = { data: { 'zh-CN': 'Acme 代理', en: 'Acme Agent' } };
  assert.deepEqual([rt.regLabel(both, 'zh-CN'), rt.regLabel(both, 'en')], [{ data: 'Acme 代理' }, { data: 'Acme Agent' }]);
  // a language the entry lacks: English, else the first it has
  assert.deepEqual(rt.regLabel({ data: { en: 'Only English' } }, 'zh-CN'), { data: 'Only English' });
  assert.deepEqual(rt.regLabel({ data: { 'zh-CN': '只有中文' } }, 'en'), { data: '只有中文' });
});

test('names: 「Claude Agent」 in lists and menus, the program 「Claude Code」 where the user installs it (D20, Q4)', () => {
  const zh = makeI18n('zh-CN'), en = makeI18n('en');
  const say = (i, l) => ('k' in l ? i.t(l.k) : l.data);
  assert.deepEqual([say(en, rt.nameLabel(status(), 'en')), say(en, rt.productLabel(status(), 'en'))], ['Claude Agent', 'Claude Code']);
  assert.deepEqual([say(zh, rt.nameLabel(status(), 'zh-CN')), say(zh, rt.productLabel(status(), 'zh-CN'))], ['Claude Agent', 'Claude Code']);
  // a runtime the catalogs name once is named so everywhere; a user entry by its own words
  assert.deepEqual(rt.productLabel(pi(), 'en'), { k: 'runtime.pi.name' });
  assert.deepEqual(rt.productLabel(status({ id: 'acme', name: { data: 'Acme' } }), 'en'), { data: 'Acme' });
  // a core message says the name, not the registry id
  assert.deepEqual(rt.withRuntimeName(m('runtime.not_found', { runtime: 'claude-code' }), 'Claude Code'), m('runtime.not_found', { runtime: 'Claude Code' }));
  const none = m('runtime.none_ready');
  assert.equal(rt.withRuntimeName(none, 'x'), none);
  assert.equal(en.msg(rt.withRuntimeName(m('runtime.version_low', { runtime: 'claude-code', version: '2.1.300', min: '2.1.327' }), 'Claude Code')), 'Claude Code 2.1.300 is too old; 2.1.327 or newer is needed');
});

test('pillOf and fixOf: each state of the list in words, and the one fix an installed runtime that is not ready gets', () => {
  const cases = [
    ['ready', status(), 'ready', null],
    ['untested: a note, still ready (D30)', status({ checks: PROBED.map((c) => (c.id === 'version' ? row('version', 'warn', m('runtime.version_untested', { runtime: 'claude-code', version: '2.1.360', tested: '2.1.353' })) : c)) }), 'untested', null],
    ['not installed, installable', missing(status()), 'missing', 'install'],
    ['not installed, nothing to install it with', { ...missing(status()), installable: false }, 'missing', null],
    ['too old, with an update', failing(status(), row('version', 'fail', m('runtime.version_low'))), 'update', 'update'],
    ['too old, no update for its source', failing(status({ update: null }), row('version', 'fail', m('runtime.version_low'))), 'error', null],
    ['npm left a placeholder: install it properly', failing(status(), row('found', 'fail', m('runtime.npm_placeholder'))), 'error', 'install'],
    ['own sign-in not done', failing(pi(), row('sign_in', 'fail', m('runtime.not_signed_in'))), 'signin', 'signin'],
    ['no model service, and no sign-in of its own (Q1 "no")', failing(status(), row('sign_in', 'fail', m('runtime.no_service'))), 'service', 'service'],
    ['a launch that failed has no fix here', failing(status(), row('launch', 'fail', m('runtime.launch_failed'))), 'error', null],
    ['too old and not signed in: the update first', failing(failing(pi(), row('version', 'fail', m('runtime.version_low'))), row('sign_in', 'fail', m('runtime.not_signed_in'))), 'update', 'update'],
  ];
  for (const [what, s, pill, fix] of cases) {
    assert.equal(rt.pillOf(s), pill, `pill: ${what}`);
    assert.equal(rt.fixOf(s), fix, `fix: ${what}`);
  }
  // every pill has a key and a tone; none is told by colour alone (the view draws the word)
  for (const p of Object.values(rt.PILLS)) assert.ok(CATALOGS.en.has(p.key) && ['ok', 'info', 'attn', 'block', 'mute'].includes(p.tone));
  assert.equal(rt.reasonOf(failing(status(), row('launch', 'fail', m('runtime.launch_failed', { runtime: 'claude-code' })))).code, 'runtime.launch_failed');
  assert.equal(rt.reasonOf(status()), null);
});

test('the list keeps registry order; the default is the one set, else the first ready one, and a default that is not ready stays', () => {
  const list = [missing(status()), pi(), status({ id: 'acme', name: { data: 'Acme' } })];
  assert.deepEqual(rt.runtimeRows(list, 'acme').map((r) => [r.id, r.pill, r.version, r.isDefault]), [['claude-code', 'missing', null, false], ['pi', 'ready', '2.1.353', false], ['acme', 'ready', '2.1.353', true]]);
  assert.equal(rt.defaultRuntime(list, null).id, 'pi');
  assert.equal(rt.defaultRuntime(list, 'claude-code').id, 'claude-code', 'named and not ready: it refuses with its reason, nothing falls through (D18)');
  assert.equal(rt.defaultRuntime([missing(status())], null), null);
  assert.equal(rt.noneReady([missing(status()), missing(pi())]), true);
  assert.equal(rt.noneReady(list), false);
});

test('the header\'s facts: version, range, tested versions in the language\'s list, and where the program came from', () => {
  const en = makeI18n('en');
  assert.deepEqual(rt.versionFacts(status({ compat: { range: '>=2.1.327, <3.0.0', tested: ['2.1.352', '2.1.353'] } }), en.fmt.list).map((d) => en.tx(d)),
    ['Version 2.1.353', 'Supports >=2.1.327, <3.0.0', 'Tested on 2.1.352, 2.1.353', 'Official installer']);
  assert.deepEqual(rt.versionFacts(missing(status()), en.fmt.list).map((d) => en.tx(d)), ['Supports >=2.1.327, <3.0.0', 'Tested on 2.1.353']);
  // a source a user's entry names is shown as written
  assert.equal(en.tx(rt.sourceTxt('scoop')), 'scoop');
  for (const k of Object.values(rt.SOURCE_KEYS)) assert.ok(CATALOGS['zh-CN'].has(k), k);
});

test('doctorRows: the built-in checks by id, an adapter\'s rows by their own label, the spend row only when it failed, and the summary', () => {
  const s = status({
    checks: [row('found', 'pass'), row('version', 'warn', m('runtime.version_untested')), row('launch', 'pass'), row('handshake', 'pass'), row('spend', 'pass'),
      row('shell', 'warn', null, { label: { key: 'doctor.check.shell' } }), row('tls', 'fail', null, { label: { data: { en: 'Certificate', 'zh-CN': '证书' } }, fix: 'tls' }), row('odd', 'skip'), row('sign_in', 'pass')],
  });
  const d = rt.doctorRows(s, 'en');
  assert.deepEqual(d.rows.map((r) => r.id), ['found', 'version', 'launch', 'handshake', 'shell', 'tls', 'odd', 'sign_in'], 'the spend row passed: not shown (§11.2)');
  assert.deepEqual(d.rows.map((r) => r.label), [{ k: 'doctor.found' }, { k: 'doctor.version' }, { k: 'doctor.launch' }, { k: 'doctor.handshake' }, { k: 'doctor.check.shell' }, { data: 'Certificate' }, { data: 'odd' }, { k: 'doctor.sign_in' }]);
  assert.deepEqual([d.passed, d.total], [6, 7], 'pass and warn passed; a skipped row did not run');
  assert.equal(d.worst, 'fail', 'the summary takes the tone of its worst row');
  assert.equal(rt.doctorRows(status({ checks: [row('found', 'pass'), row('shell', 'warn'), row('odd', 'skip')] }), 'en').worst, 'warn');
  assert.equal(rt.doctorRows(status({ checks: [row('found', 'pass'), row('odd', 'skip')] }), 'en').worst, 'pass', 'a skipped row did not run');
  assert.equal(d.rows.find((r) => r.id === 'tls').fix, 'tls');
  const spent = rt.doctorRows(failing(status(), row('spend', 'fail', m('runtime.probe_spent'))), 'en');
  assert.ok(spent.rows.some((r) => r.id === 'spend'), 'the spend row shows when it failed');
  // pi's shell row says its line: the bash it uses, or PowerShell
  const en = makeI18n('en');
  const shell = (state, evidence) => rt.doctorRows(status({ checks: [row('shell', state, null, { evidence, label: { key: 'doctor.check.shell' } })] }), 'en').rows[0].line;
  assert.equal(en.tx(shell('pass', 'C:\\Program Files\\Git\\bin\\bash.exe')), 'Uses C:\\Program Files\\Git\\bin\\bash.exe');
  assert.equal(en.tx(shell('warn', null)), 'No Git Bash found; pi runs commands in PowerShell');
  assert.equal(shell('fail', null), null);
  // the probe has not run for the program in use: the page asks for it when it shows the runtime (D25)
  assert.equal(rt.needsProbe(status({ checks: [row('found', 'pass'), row('version', 'pass')] })), true);
  assert.equal(rt.needsProbe(status()), false);
  assert.equal(rt.needsProbe(missing(status())), false);
});

// ----- the Part A check: what the real core sends (docs/runtime-notes.md, "Part A check") ------------------------

test('evidenceView: the probe\'s facts as the core writes them are said in words; words stay as written (§8.6)', () => {
  const zh = makeI18n('zh-CN'), en = makeI18n('en');
  const say = (i, e) => { const v = rt.evidenceView(e, { list: i.fmt.list, elapsed: i.fmt.elapsed }); return 'text' in v ? v : v.facts.map((d) => i.tx(d)); };
  // the doctor on the pin, as the real core wrote it (tests/e2e-runtimes.ps1, the handshake row's evidence)
  const real = '{"account":{"kind":"api_key","signed_in":true},"models":["claude-opus-5-5","claude-fable-5-2","claude-sonnet-5-5","claude-haiku-5-5"],"ms":323,"version":"2.1.353"}';
  assert.deepEqual(say(en, real), ['Version 2.1.353', `Took ${en.fmt.elapsed(323)}`, '4 models: claude-opus-5-5, claude-fable-5-2, claude-sonnet-5-5, claude-haiku-5-5', 'Account: an API key']);
  assert.deepEqual(say(zh, real), ['版本 2.1.353', `用时 ${zh.fmt.elapsed(323)}`, `4${String.fromCharCode(0xa0)}个模型：${zh.fmt.list(['claude-opus-5-5', 'claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5'])}`, '账号：API key']);
  assert.deepEqual(say(en, '{"ms":129}'), [`Took ${en.fmt.elapsed(129)}`], 'the launch row');
  // a task's own start answered (lib.rs handshake_rows); the probe spent; another protocol major
  assert.deepEqual(say(en, '{"task":"t1798117044-a1b2c3"}'), ['Answered when task t1798117044-a1b2c3 started']);
  assert.deepEqual([say(en, '{"model_requests":1}'), say(en, '{"model_requests":3}'), say(zh, '{"model_requests":3}')], [['1 model request sent'], ['3 model requests sent'], [`发出了 3${String.fromCharCode(0xa0)}个模型请求`]]);
  assert.deepEqual(say(en, '{"major":3}'), ['Protocol major version 3']);
  // the account: signed out, or a kind the protocol names; any other kind, or none, of an unknown kind
  assert.deepEqual([say(en, '{"account":{"signed_in":false,"kind":"api_key"}}'), say(en, '{"account":{"signed_in":true,"kind":"subscription"}}'), say(en, '{"account":{"signed_in":true,"kind":"team"}}'), say(en, '{"account":{"signed_in":null,"kind":null}}')],
    [['Not signed in'], ['Account: a subscription'], ['Account: of an unknown kind'], ['Account: of an unknown kind']]);
  // a fact with no value says nothing; nor does a handshake that lists no models (the runtime check: the real probes of pi
  // and OpenCode in gateway mode list none, and their models row names the services' models); a model id that is no string
  // is left out; facts in their order
  assert.deepEqual(say(en, '{"version":null,"models":[],"ms":41}'), [`Took ${en.fmt.elapsed(41)}`]);
  assert.deepEqual(say(zh, '{"models":[],"ms":41}'), [`用时 ${zh.fmt.elapsed(41)}`]);
  assert.deepEqual(say(en, '{"models":["a",7,null]}'), ['1 model: a']);
  // a field the window does not know, and a known one of another kind, said as their names and values (data)
  assert.deepEqual(say(en, '{"zeta":{"x":1},"ms":"slow","version":"1.0"}'), ['Version 1.0', 'ms: slow', 'zeta: {"x":1}']);
  // words stay words: a path, a version's output, a runtime's refusal, words that start with a brace, a list
  for (const words of ['C:\\Users\\dev\\.local\\bin\\claude.exe', '2.1.353 (Claude Code)', 'Error: provider not allowed', '{not json', '{"a":1} and more', '[1,2]', 'null']) assert.deepEqual(say(en, words), { text: words }, words);
  // every key the facts are said with is in both catalogs, and none renders with a brace left
  for (const id of LOCALES.map((l) => l.id)) {
    for (const k of [...Object.values(rt.ACCOUNT_KEYS), 'doctor.evidence.ms', 'doctor.evidence.models', 'doctor.evidence.signed_out', 'doctor.evidence.task', 'doctor.evidence.requests', 'doctor.evidence.major', 'doctor.evidence.other']) assert.ok(CATALOGS[id].has(k), `${id} ${k}`);
  }
  // the view draws them so: the facts as a list, words in a block of their own, never the raw JSON
  assert.match(src('src/views/Agents.tsx'), /\{r\.evidence && open\.has\(r\.id\) && <Evidence text=\{r\.evidence\} \/>\}/);
  assert.match(src('src/views/Agents.tsx'), /const v = evidenceView\(text, \{ list: fmt\.list, elapsed: fmt\.elapsed \}\);/);
});

test('what loads here: the parts by their catalog names, a part the catalogs lack as written, per auth mode', () => {
  const lines = rt.isolationLines(pi({ isolation: [{ mode: 'gateway', loads: [], skips: ['settings', 'extensions'] }, { mode: 'own_login', loads: ['sign_in', 'tokens'], skips: ['mcp'] }] }));
  assert.deepEqual(lines, [
    { mode: 'gateway', loads: [], skips: [{ k: 'isolation.part.settings' }, { k: 'isolation.part.extensions' }] },
    { mode: 'own_login', loads: [{ k: 'isolation.part.sign_in' }, { data: 'tokens' }], skips: [{ k: 'isolation.part.mcp' }] },
  ]);
  assert.deepEqual([rt.authLabel('gateway'), rt.authLabel('own_login'), rt.authLabel('sso')], [{ k: 'agent.auth.gateway' }, { k: 'agent.auth.own_login' }, { data: 'sso' }]);
  // every part §4.2 names has its words in both languages
  for (const p of ['sign_in', 'settings', 'hooks', 'mcp', 'extensions', 'skills', 'commands', 'context_files', 'rules', 'notify']) assert.ok('k' in rt.partLabel(p), p);
  // joined as the language joins a list (§8.6)
  const en = makeI18n('en');
  const parts = rt.isolationLines(status()).flatMap((l) => l.skips).map((l) => en.t(l.k));
  assert.equal(en.t('agents.isolation.none', { parts: new Intl.ListFormat('en', { type: 'conjunction' }).format(parts) }), 'Here it loads none of your settings and hooks');
});

test('coverage: one cell per class, the rest by *, a level the window does not know drawn as the least; full is pre or off everywhere', () => {
  assert.equal(rt.CLASSES.length, 16);
  const cells = rt.coverageCells({ gate: { coverage: { '*': 'pre', web_fetch: 'off', web_search: 'off', write: 'contained' } } });
  assert.deepEqual(cells.map((c) => c.level), ['pre', 'contained', 'pre', 'pre', 'pre', 'pre', 'off', 'off', 'pre', 'pre', 'pre', 'pre', 'pre', 'pre', 'pre', 'pre']);
  assert.equal(rt.coverageFull(cells), false, 'refused by the agent itself is not the app deciding');
  assert.equal(rt.coverageFull(rt.coverageCells({ gate: { coverage: { '*': 'pre', web_fetch: 'off' } } })), true);
  assert.deepEqual(rt.coverageCells({ gate: { coverage: { '*': 'ask', read: 'sometimes' } } }).slice(0, 2).map((c) => c.level), ['observe', 'ask']);
  assert.deepEqual(new Set(rt.coverageCells({}).map((c) => c.level)), new Set(['observe']));
  const en = makeI18n('en');
  assert.equal(en.t(rt.CELL_KEYS.contained, { class: { k: rt.classKey('write') } }), 'Write: the agent refuses these itself');
  for (const c of rt.CLASSES) assert.ok(CATALOGS['zh-CN'].has(rt.classKey(c)) && CATALOGS.en.has(rt.classKey(c)), c);
});

test('capsGrid: built in, provided by the app, or not there; effort and thinking that are one knob are one row', () => {
  const v = (caps) => Object.fromEntries(rt.capsGrid(caps).map((g) => [g.id, g.value]));
  const cc = v({ settle: { kind: 'native' }, questions: ['native'], sub_agents: { supported: true }, thinking: { off: true, coupled: false }, interrupt: 'receipt', busy_message: 'queue', model_switch: 'next_request', app_tools: { via: 'in_process_mcp' }, plan_updates: 'tool' });
  assert.deepEqual([cc.settle, cc.questions, cc.sub_agents, cc.thinking_off, cc.interrupt, cc.steer, cc.model_switch, cc.app_tools, cc.plan], ['native', 'native', 'native', 'native', 'native', 'none', 'native', 'native', 'native']);
  assert.equal('thinking_coupled' in cc, false);
  const p = v({ settle: { kind: 'native' }, questions: ['app_tool'], thinking: { off: true, coupled: true }, busy_message: 'steer', model_switch: 'none', app_tools: { via: 'none' }, plan_updates: 'none' });
  assert.deepEqual([p.questions, p.thinking_coupled, p.steer, p.model_switch, p.app_tools, p.plan], ['emulated', 'native', 'native', 'none', 'none', 'none']);
  assert.equal('thinking_off' in p, false, 'one knob, one row (§2.4)');
  assert.equal(v({ settle: { kind: 'none' } }).settle, 'none');
  for (const g of rt.capsGrid({})) assert.ok(CATALOGS['zh-CN'].has(g.key) && CATALOGS.en.has(g.key), g.key);
  for (const k of Object.values(rt.CAP_VALUE_KEYS)) assert.ok(CATALOGS.en.has(k), k);
});

// ------------------------------------------- a task's controls and its coverage by its runtime (WR4: §2.3, §2.4, §8.2)
// The three shipped adapters' records as their entries declare them (§2.1's table): the fields these rules read.
const CC = {
  gate: { coverage: { '*': 'pre' }, switch_off: ['write', 'edit', 'run_command', 'web_fetch', 'web_search', 'workflow'], contain: [] }, questions: ['native'],
  background: { supported: true, stoppable: true }, workflows: { supported: true }, effort: { levels: ['low', 'medium', 'high', 'xhigh', 'max'] },
  thinking: { adaptive: true, off: true, coupled: false }, fast: { supported: true }, interrupt: 'receipt', model_switch: 'next_request', context: { report: true, compaction: 'observe' },
};
const PI = {
  gate: { coverage: { '*': 'pre', web_fetch: 'off', web_search: 'off', spawn_agent: 'off', workflow: 'off', skill: 'off' }, switch_off: ['write', 'edit', 'run_command', 'search', 'list'], contain: [] },
  questions: ['app_tool'], background: { supported: false }, workflows: { supported: false }, effort: { levels: ['low', 'medium', 'high', 'xhigh', 'max'] },
  thinking: { adaptive: true, off: true, coupled: true }, fast: { supported: false }, interrupt: 'abort', model_switch: 'next_request', context: { report: true, compaction: 'control' },
};
const OC = {
  gate: { coverage: { '*': 'ask', read: 'observe', search: 'observe', list: 'observe', workflow: 'off', skill: 'off' }, switch_off: [], contain: [] }, questions: ['elicitation', 'app_tool'],
  background: { supported: false }, workflows: { supported: false }, effort: { levels: ['low', 'medium', 'high'] }, thinking: { off: false }, fast: { supported: false },
  interrupt: 'cancel', model_switch: 'next_turn', context: { report: true, compaction: 'observe' },
};

test('switchDropped: a switch of agent names the controls it takes off the bar; one that was not there, or thinking as effort\'s lowest level, is not named (§8.2)', () => {
  // the bar as a role that allows the web and ultracode, on a model that can turn thinking off, has it
  const all = { thinkingChoice: true, ultracode: true, web: true };
  const dropped = (from, to, ctx = all) => rt.switchDropped(rt.capsView(from), rt.capsView(to), ctx);
  assert.deepEqual(dropped(CC, PI), ['ctl.fast.label', 'ctl.ultracode.chip', 'ctl.web.label']);
  assert.deepEqual(dropped(CC, OC), ['ctl.thinking.label', 'ctl.fast.label', 'ctl.ultracode.chip']);
  assert.deepEqual(dropped(PI, OC), ['ctl.thinking.label']);
  // nothing taken away: a switch to an agent that offers more says nothing
  assert.deepEqual([dropped(PI, CC), dropped(OC, CC), dropped(CC, CC)], [[], [], []]);
  // a control the bar did not show is not named: a role without the web or ultracode, a model without a thinking choice
  assert.deepEqual(dropped(CC, PI, { thinkingChoice: false, ultracode: false, web: false }), ['ctl.fast.label']);
  assert.deepEqual(dropped(CC, OC, { thinkingChoice: false, ultracode: true, web: true }), ['ctl.fast.label', 'ctl.ultracode.chip']);
  // an agent that takes no effort level; one that declares nothing at all (web may still occur there)
  assert.deepEqual(dropped(CC, { ...CC, effort: { levels: [] } }), ['ctl.effort.label']);
  assert.deepEqual(dropped(null, {}), ['ctl.effort.label', 'ctl.thinking.label', 'ctl.fast.label', 'ctl.ultracode.chip']);
  assert.equal(rt.SWITCH_NOTE_MS, 4000);
  // the line says them by their names, in both languages
  for (const id of ['zh-CN', 'en']) {
    for (const c of rt.COMPOSER_CONTROLS) assert.ok(CATALOGS[id].has(c.key), `${id} ${c.key}`);
    // joined as the view joins them: the language's own list, as the Agents page joins the parts that load (§8.6)
    const i = makeI18n(id), and = new Intl.ListFormat(id, { type: 'conjunction' });
    const line = i.t('agent.switch.dropped', { runtime: 'pi', controls: and.format(dropped(CC, PI).map((k) => i.t(k))) });
    assert.equal(line, id === 'en' ? 'pi does not offer: Fast mode, ultracode, and Web tools' : 'pi 没有：快速模式、ultracode和网页工具');
  }
});

test('coverageShort: what a plain task\'s restrictions need of its agent\'s gate, before it starts and while it runs (§2.3, Q2, Q10)', () => {
  const all = { readOnly: true, shellOff: true, webOff: true };
  const none = { readOnly: false, shellOff: false, webOff: false };
  // Claude Code gates every class first and can switch the restricted ones off; pi has no web tool, switches its writes
  // off, and its commands reach the app first: nothing short
  assert.deepEqual([rt.coverageShort(CC, all), rt.coverageShort(PI, all)], [{ hard: [], soft: [] }, { hard: [], soft: [] }]);
  // OpenCode asks only when it chooses to and switches nothing off: a read-only role and shell off refuse the task,
  // web off runs it with the badge
  assert.deepEqual(rt.coverageShort(OC, all), { hard: ['write', 'edit', 'run_command'], soft: ['web_fetch', 'web_search'] });
  assert.deepEqual(rt.coverageShort(OC, { ...none, webOff: true }), { hard: [], soft: ['web_fetch', 'web_search'] });
  assert.deepEqual(rt.coverageShort(OC, none), { hard: [], soft: [] });
  // a class the agent can have its runtime refuse, or switch off, meets the need before the start (the core asks for it)
  assert.deepEqual(rt.coverageShort({ ...OC, gate: { ...OC.gate, contain: ['write', 'edit'], switch_off: ['web_fetch', 'web_search'] } }, all), { hard: ['run_command'], soft: [] });
  // a running task's record has the restrictions applied: its levels alone count, what it could switch off no more
  assert.deepEqual(rt.coverageShort({ ...OC, gate: { ...OC.gate, switch_off: ['web_fetch', 'web_search'] } }, { ...none, webOff: true }, true), { hard: [], soft: ['web_fetch', 'web_search'] });
  assert.deepEqual(rt.coverageShort({ gate: { coverage: { '*': 'pre', web_fetch: 'off', web_search: 'contained' } } }, all, true), { hard: [], soft: [] });
  // a level the window does not know reads as observe: short; no capabilities at all (a core that sends none): today's
  assert.deepEqual(rt.coverageShort({ gate: { coverage: { '*': 'pre', run_command: 'sandboxed' } } }, all), { hard: ['run_command'], soft: [] });
  assert.deepEqual([rt.coverageShort(null, all), rt.coverageShort(undefined, all)], [{ hard: [], soft: [] }, { hard: [], soft: [] }]);
  assert.deepEqual(rt.RESTRICTED, ['pre', 'contained', 'off']);
  // the core's reason, said with the classes by their names in the language shown
  for (const id of ['zh-CN', 'en']) {
    const i = makeI18n(id), and = new Intl.ListFormat(id, { type: 'conjunction' });
    const classes = and.format(rt.coverageShort(OC, all).hard.map((c) => i.t(rt.classKey(c))));
    const said = i.msg({ code: 'runtime.coverage_short', args: { runtime: 'OpenCode', classes } });
    assert.equal(said, id === 'en'
      ? 'This task restricts Write, Edit, and Command, and OpenCode may do these without asking first and cannot switch them off, so it cannot run this task'
      : '这个任务限制了写入、编辑和命令，而 OpenCode 做这些事之前不一定先问，也关不掉它们，所以不能用它运行这个任务');
  }
});

test('runsUnasked: the badge 「有些调用不先问」 where a class is at ask or observe; contained and off calls never run unasked', () => {
  const unasked = (c) => rt.runsUnasked(rt.coverageCells(c));
  assert.deepEqual([unasked(CC), unasked(PI), unasked(OC)], [false, false, true]);
  assert.equal(unasked({ gate: { coverage: { '*': 'pre', write: 'contained', web_fetch: 'off' } } }), false);
  assert.equal(unasked({ gate: { coverage: { '*': 'pre', read: 'observe' } } }), true);
  assert.equal(unasked({}), true, 'a record that names no coverage: every class may run unasked');
});

test('programLabel: a task\'s program by the name the user installed, else the runtime\'s, else its id; a task that names none is Claude Code\'s (Q4 b, D27)', () => {
  assert.deepEqual(rt.programLabel('claude-code'), { k: 'runtime.claude-code.product' });
  assert.deepEqual(rt.programLabel('pi'), { k: 'runtime.pi.name' });
  assert.deepEqual(rt.programLabel('acme-agent'), { data: 'acme-agent' });
  assert.equal(rt.UNNAMED_RUNTIME, 'claude-code');
  // the label over the program's own words reads as before for Claude Code, and names pi's
  for (const id of ['zh-CN', 'en']) {
    const i = makeI18n(id);
    assert.equal(i.t('task.runtime_notice.label', { runtime: i.t('runtime.claude-code.product') }), id === 'en' ? 'Claude Code:' : 'Claude Code：');
    assert.equal(i.t('task.session.runtime', { runtime: i.t('runtime.pi.name'), version: '1.11.0' }), 'pi 1.11.0');
  }
});

test('the composer, the dock, the tray and the task\'s header follow the runtime\'s capabilities (§2.4, §10.1 item 10)', () => {
  const home = src('src/views/Home.tsx'), task = src('src/views/Task.tsx'), ctl = src('src/views/Controls.tsx');
  // the composer: the agent a task from it runs on, and what that agent offers
  assert.match(home, /const rt = res\?\.s \?\? null;\s*const view = capsView\(rt\?\.caps\);/);
  for (const re of [/const fastOn = fast && !fastNo && view\.fast;/, /const ultraOn = ultra && !ultraNo && view\.workflows;/, /const webSwitch = !!role\?\.web && !phaseNoWeb && view\.web;/,
    /\{view\.fast && <div className="cp-fast">/, /\(rc\.ultracode \|\| ultraSeen\) && view\.workflows && <UltracodeChip/, /\{\(view\.efforts\.length > 0 \|\| view\.effortOff\) && \(\s*<EffortChip/,
    /thinking=\{view\.thinkingOff \? \{ value: thinking, onChange: setThinking \} : null\}/, /disabled=\{!!missing \|\| !!refused \|\| busy\}/]) assert.match(home, re);
  // the running task: the dock and the tray by the task's own record, its badges in the header
  assert.match(task, /const view = capsView\(task\.runtime_caps\);/);
  assert.match(task, /\{isLive\(task\.state\) && view\.tray && \(\s*<BgTray [\s\S]*?stoppable=\{view\.trayStop\} \/>/);
  assert.match(task, /<ControlDock\s+controls=\{c\} caps=\{caps\} subagentsKeep=\{[^}]+\} view=\{view\} runtimeName=\{runtimeName\}/);
  assert.match(task, /<TaskRuntime\.Provider value=\{task\.runtime \?\? UNNAMED_RUNTIME\}>/);
  // a core note that names classes (MR.5: a task ended because its session's levels fall short) says them by their labels
  assert.match(task, /\.\.\.\(classes \? \{ classes: classes\.map\(label\) \} : \{\}\)/);
  // a control the runtime does not offer is refused by the core with the runtime's id: the toast says its name
  assert.match(task, /onError\(err\(named\(e\)\)\)/);
  for (const re of [/\{\(v\.efforts\.length > 0 \|\| v\.effortOff\) && \(/, /\{v\.fast && \(/, /\{v\.context && <ContextRing/, /\{v\.modelSwitch && <ChevronDown/,
    /const modelWhy = waits\('model'\) \?\? \(v\.modelSwitch \? null : notOffered\('model'\)\);/, /\{openRow\.live && stoppable && \(/]) assert.match(ctl, re);
  // the agent program's own words and its version name the program, never Claude Code by a literal
  assert.doesNotMatch(task + ctl, /task\.cc_notice\.label|Claude Code \{it\.version\}/);
});

// ------------------------------------------------------------------------ the choice of a runtime (WR5)

const lv = (...xs) => xs;
const oc = (o = {}) => status({
  id: 'opencode', name: { key: 'runtime.opencode.name' }, glyph: { text: 'O', hue: 150 }, protocol: 'acp',
  auth: [{ mode: 'own_login', ready: true, account_label: 'GitHub Copilot', services: [] }],
  caps: { gate: { phases: ['ask'], coverage: { '*': 'ask', read: 'observe', workflow: 'off' }, switch_off: [], contain: [] }, app_tools: { via: 'relay' }, fast: { supported: false }, workflows: { supported: false } }, ...o,
});
const CC_CAPS = { gate: { phases: ['pre', 'ask'], coverage: { '*': 'pre' }, switch_off: ['write', 'edit', 'run_command', 'web_fetch', 'web_search', 'workflow'], contain: [] }, app_tools: { via: 'in_process_mcp' }, fast: { supported: true }, workflows: { supported: true } };
const PI_CAPS = { gate: { phases: ['pre'], coverage: { '*': 'pre', web_fetch: 'off', web_search: 'off', spawn_agent: 'off', workflow: 'off', skill: 'off' }, switch_off: ['write', 'edit', 'run_command', 'search', 'list'], contain: [] }, app_tools: { via: 'registered' }, fast: { supported: false }, workflows: { supported: false } };

test('resolveChoice: the source of a choice is the first level that names a runtime, else the first ready one; a named one that is not ready refuses with its own reason (§8.3, D18)', () => {
  const cc = status({ caps: CC_CAPS }), p = pi({ caps: PI_CAPS });
  const list = [cc, p, oc()];
  const pick = (levels) => { const r = rt.resolveChoice(levels, list); return [r.id, r.auth, r.source, r.refused?.code ?? null]; };
  // nothing named: the first ready runtime in registry order, in its first ready mode
  assert.deepEqual(pick(lv()), ['claude-code', 'gateway', 'first_ready', null]);
  assert.deepEqual(pick(lv(['task', null], ['role', null], ['project', null], ['app', null])), ['claude-code', 'gateway', 'first_ready', null]);
  // task > role > project > app: each level, when the ones above name none
  const app = ['app', { id: 'opencode' }], project = ['project', { id: 'pi' }], role = ['role', { id: 'claude-code' }], task = ['task', { id: 'pi', auth: 'gateway' }];
  assert.deepEqual(pick(lv(['task', null], ['role', null], ['project', null], app)), ['opencode', 'own_login', 'app', null]);
  assert.deepEqual(pick(lv(['task', null], ['role', null], project, app)), ['pi', 'gateway', 'project', null]);
  assert.deepEqual(pick(lv(['task', null], role, project, app)), ['claude-code', 'gateway', 'role', null]);
  assert.deepEqual(pick(lv(task, role, project, app)), ['pi', 'gateway', 'task', null]);
  // a stage's and a lane's level say so
  assert.deepEqual(pick(lv(['lane', { id: 'pi' }], ['stage', { id: 'claude-code' }])), ['pi', 'gateway', 'lane', null]);
  assert.deepEqual(pick(lv(['lane', null], ['stage', { id: 'opencode' }])), ['opencode', 'own_login', 'stage', null]);
  // a named runtime that is not ready refuses with its own reason; nothing falls through to Claude Code, which is ready
  const tooOld = failing(pi(), row('version', 'fail', m('runtime.version_low', { runtime: 'pi', version: '1.0.2', min: '1.1.0' })));
  const r = rt.resolveChoice(lv(['task', null], ['role', { id: 'pi' }]), [cc, tooOld]);
  assert.deepEqual([r.id, r.s?.id, r.source, r.refused], ['pi', 'pi', 'role', m('runtime.version_low', { runtime: 'pi', version: '1.0.2', min: '1.1.0' })]);
  // not ready with no row that says why: the core's own refusal
  assert.deepEqual(rt.resolveChoice(lv(['task', { id: 'pi' }]), [cc, { ...pi(), ready: false }]).refused, m('runtime.chosen_not_ready', { runtime: 'pi' }));
  // a mode that is not ready says what it lacks: pi's own sign-in, or a model service for the gateway
  assert.deepEqual(rt.resolveChoice(lv(['task', { id: 'pi', auth: 'own_login' }]), list).refused, m('runtime.not_signed_in', { runtime: 'pi' }));
  const noService = pi({ auth: [{ mode: 'gateway', ready: false, account_label: null, services: [] }, { mode: 'own_login', ready: true, account_label: 'a', services: [] }] });
  assert.deepEqual(rt.resolveChoice(lv(['project', { id: 'pi', auth: 'gateway' }]), [noService]).refused, m('runtime.no_service', { runtime: 'pi' }));
  // unnamed, the first mode of the entry's order that is ready (§8.3 step 2): pi's own sign-in when no model service works
  assert.equal(rt.resolveChoice(lv(['task', { id: 'pi' }]), [noService]).auth, 'own_login');
  assert.equal(rt.authOf(noService, null), 'own_login');
  assert.equal(rt.authOf(pi(), 'own_login'), 'own_login');
  // an id the registry lacks (a user entry removed), and nothing ready at all
  assert.deepEqual(rt.resolveChoice(lv(['role', { id: 'acme' }]), list), { id: 'acme', s: null, auth: null, source: 'role', refused: m('runtime.not_found', { runtime: 'acme' }) });
  assert.deepEqual(rt.resolveChoice(lv(), [missing(status()), missing(pi())]).refused, { code: 'runtime.none_ready' });
  // a runtime that is ready but not in a ready mode is not the first ready one
  const notInMode = pi({ auth: [{ mode: 'gateway', ready: false, account_label: null, services: [] }] });
  assert.equal(rt.resolveChoice(lv(), [notInMode, cc]).id, 'claude-code');
});

test('where a choice came from, in words (§8.2 agent.source.*, agent.chip.tip), in both languages', () => {
  const zh = makeI18n('zh-CN'), en = makeI18n('en');
  const say = (i, s, role = '') => i.tx(rt.choiceSourceTxt(s, role));
  assert.deepEqual(['task', 'stage', 'lane', 'project', 'app', 'first_ready'].map((x) => say(en, x)), ['Chosen for this task', 'From the pipeline stage', 'From this lane', 'Project default', 'App default', 'The first agent that is ready']);
  assert.equal(say(en, 'role', 'Reviewer'), 'From the role Reviewer');
  assert.equal(say(zh, 'role', '审查员'), '来自角色：审查员');
  assert.equal(zh.t('agent.chip.tip', { name: 'pi', source: say(zh, 'task') }), 'pi（这个任务选的）');
  assert.equal(en.t('agent.chip.tip', { name: 'pi', source: say(en, 'project') }), 'pi (Project default)');
  for (const k of Object.values(rt.CHOICE_SOURCE_KEYS)) for (const id of ['zh-CN', 'en']) assert.ok(CATALOGS[id].has(k), `${id} ${k}`);
});

test('pickerRows: ready ones first, then those that need something, then those not installed, each in registry order; the filter by name or id; the badge only where calls run unasked (§8.2)', () => {
  const gem = failing(oc({ id: 'gemini', name: { key: 'runtime.gemini.name' } }), row('sign_in', 'fail', m('runtime.not_signed_in', { runtime: 'gemini' })));
  const list = [missing(status({ caps: CC_CAPS })), oc(), gem, pi({ caps: PI_CAPS }), missing(oc({ id: 'goose', name: { key: 'runtime.goose.name' } }))];
  const all = rt.pickerRows(list, () => true);
  assert.deepEqual(all.map((g) => [g.group, g.rows.map((r) => r.s.id)]), [['ready', ['opencode', 'pi']], ['attention', ['gemini']], ['missing', ['claude-code', 'goose']]]);
  assert.deepEqual(rt.PICKER_GROUPS.map((g) => g.key), ['agent.pop.group.ready', 'agent.pop.group.attention', 'agent.pop.group.missing']);
  const byId = Object.fromEntries(all.flatMap((g) => g.rows).map((r) => [r.s.id, r]));
  // OpenCode decides some calls itself: the badge; pi and Claude Code ask before every call: none
  assert.deepEqual(['opencode', 'pi', 'claude-code'].map((id) => byId[id].unasked), [true, false, false]);
  // pi's two auth modes in its entry's order; the version in use; why one is not ready (and none for one that is)
  assert.deepEqual([byId.pi.modes, byId.pi.version, byId.pi.reason], [['gateway', 'own_login'], '2.1.353', null]);
  assert.deepEqual(byId.gemini.reason, m('runtime.not_signed_in', { runtime: 'gemini' }));
  // a group with no row is left out
  assert.deepEqual(rt.pickerRows(list, (s) => s.id === 'pi').map((g) => g.group), ['ready']);
  // the filter: the name shown or the id, whatever its case; blank keeps every one
  assert.equal(rt.pickerMatch('', 'Claude Agent', 'claude-code'), true);
  assert.equal(rt.pickerMatch('  AGENT ', 'Claude Agent', 'claude-code'), true);
  assert.equal(rt.pickerMatch('code', 'Claude Agent', 'claude-code'), true, 'by the id');
  assert.equal(rt.pickerMatch('π', 'pi', 'pi'), false);
  assert.equal(rt.pickerMatch('pi', 'OpenCode', 'opencode'), false);
});

/** The shipped entries as the mock and the core read them: the declared capabilities with the coverage the kit measured for
 *  the tested version laid over them (§2.2). */
const ENTRY_IDS = ['claude-code', 'pi', 'opencode', 'gemini', 'codex', 'goose'];
const entryOf = (id) => JSON.parse(src(`crates/ade-core/runtimes/${id}.json`));
const entryCaps = (e) => ({ ...e.capabilities, gate: { ...e.capabilities.gate, coverage: { ...e.capabilities.gate.coverage, ...(e.agent.compat.tested[0]?.coverage ?? {}) } } });

test('fit: whether a runtime can run a stage or a read-only role\'s task is the core\'s answer (RuntimeStatus.fit, C2); the mock works it out as caps.rs fit does, and the window keeps no copy', async () => {
  const { fitOf, STAGE_LEVELS } = await import('../src/dev/core-rules.ts');
  const stage = (caps) => fitOf('x', caps).stage?.code ?? null;
  assert.equal(stage(CC_CAPS), null);
  assert.equal(stage(PI_CAPS), null, 'pre, or off where pi has no tool');
  assert.equal(stage(oc().caps), 'runtime.stage_needs_full');
  // a class only asked about, which the adapter can switch off, is met by switching it off (caps.rs plan_for)
  assert.equal(stage({ ...PI_CAPS, gate: { ...PI_CAPS.gate, coverage: { '*': 'pre', web_fetch: 'ask' }, switch_off: ['web_fetch'] } }), null);
  // a runtime's own refusal (contained) does not stand for the core's decision in a stage
  assert.equal(stage({ ...PI_CAPS, gate: { ...PI_CAPS.gate, coverage: { '*': 'pre', write: 'contained' }, switch_off: [], contain: ['write'] } }), 'runtime.stage_needs_full');
  // a stage runs with ultracode off: its workflow class is switched off where the adapter can, whatever the stage's needs
  assert.equal(stage({ ...CC_CAPS, gate: { ...CC_CAPS.gate, coverage: { '*': 'pre', workflow: 'observe' } } }), null);
  // no app tools to hand the work in with, said first
  assert.equal(stage({ ...CC_CAPS, app_tools: { via: 'none' } }), 'runtime.stage_needs_app_tools');
  assert.equal(stage({ ...CC_CAPS, app_tools: {} }), 'runtime.stage_needs_app_tools');
  assert.equal(stage({ ...oc().caps, app_tools: { via: 'none' } }), 'runtime.stage_needs_app_tools');
  assert.deepEqual(fitOf('opencode', oc().caps).stage, m('runtime.stage_needs_full', { runtime: 'opencode' }));
  assert.deepEqual(STAGE_LEVELS, ['pre', 'off']);
  // a read-only role: writes gated, switched off or contained are held; OpenCode's here are only asked about when it chooses
  assert.deepEqual([CC_CAPS, PI_CAPS].map((caps) => fitOf('x', caps).read_only ?? null), [null, null]);
  assert.deepEqual(fitOf('opencode', oc().caps).read_only, m('runtime.coverage_short', { runtime: 'opencode', classes: ['write', 'edit'] }));
  assert.equal(fitOf('x', { ...oc().caps, gate: { ...oc().caps.gate, contain: ['write', 'edit'] } }).read_only, undefined, 'the runtime refuses them itself');
  assert.equal(fitOf('x', { ...oc().caps, gate: { ...oc().caps.gate, switch_off: ['write', 'edit'] } }).read_only, undefined, 'the adapter switches them off');
  // the shipped entries: Claude Code and pi fit both; OpenCode switches its writes off for a read-only role but only asks about
  // its other calls, so no stage; Gemini CLI, Codex and Goose observe every class and switch none off: neither
  const fits = Object.fromEntries(ENTRY_IDS.map((id) => [id, fitOf(id, entryCaps(entryOf(id)))]));
  assert.deepEqual(fits['claude-code'], {});
  assert.deepEqual(fits.pi, {});
  assert.deepEqual(fits.opencode, { stage: m('runtime.stage_needs_full', { runtime: 'opencode' }) });
  for (const id of ['gemini', 'codex', 'goose']) assert.deepEqual(fits[id], { stage: m('runtime.stage_needs_full', { runtime: id }), read_only: m('runtime.coverage_short', { runtime: id, classes: ['write', 'edit'] }) }, id);
  // the window keeps no copy of these rules (the gatekeeper after MR.9): runtimes.ts has none, the views read the core's answer
  for (const gone of ['stageUnfit', 'readOnlyUnfit', 'STAGE_LEVELS', 'ownModelCaps']) assert.equal(rt[gone], undefined, gone);
  assert.match(src('src/api.ts'), /\n {2}fit: RuntimeFit;\n\};\nexport type RuntimeFit = \{ stage\?: Msg; read_only\?: Msg \};/);
  assert.match(src('crates/ade-core/src/runtimes.rs'), /pub fit: crate::caps::Fit,\n\}/);
  // every status leaves the mock through one door, with fit; the galleries' statuses carry it; the mock's preflight refuses a
  // stage its runtime cannot run, in the code form the core lists (runs.rs preflight_run)
  const mock = src('src/dev/mock.ts');
  assert.match(mock, /const rtCopy = \(s: RuntimeStatus\): RuntimeStatus => \(\{ \.\.\.\(JSON\.parse\(JSON\.stringify\(s\)\) as RuntimeStatus\), fit: fitOf\(s\.id, s\.caps!\) \}\);/);
  assert.equal([...mock.matchAll(/statuses: rts\.map\(rtCopy\)/g)].length, 4, 'every runtimes event, the replay\'s too');
  assert.doesNotMatch(mock, /statuses: rts[,\s}]|return rts;|statuses: x\.statuses/);
  assert.match(mock, /const unfit = r\.s && fitOf\(r\.s\.id, r\.s\.caps!\)\.stage;\n\s+const why = error \?\? \(unfit \? `\$\{unfit\.code\} \$\{JSON\.stringify\(unfit\.args\)\}` : null\);/);
  assert.match(src('src/dev/runtimes-gallery.tsx'), /const withFit = \(s: RuntimeStatus\): RuntimeStatus => \(\{ \.\.\.s, fit: fitOf\(s\.id, s\.caps!\) \}\);/);
  // what a role turns on that its runtime lacks, by the names the line says them with
  assert.deepEqual(rt.roleLacks({ caps: PI_CAPS }, { fast: true, ultracode: true }), ['ctl.fast.label', 'ctl.ultracode.chip']);
  assert.deepEqual(rt.roleLacks({ caps: PI_CAPS }, { fast: false, ultracode: true }), ['ctl.ultracode.chip']);
  assert.deepEqual(rt.roleLacks({ caps: CC_CAPS }, { fast: true, ultracode: true }), []);
  const zh = makeI18n('zh-CN'), en = makeI18n('en');
  assert.equal(en.t('roles.runtime.lacks', { runtime: 'pi', controls: 'Fast mode and ultracode' }), 'pi does not offer: Fast mode and ultracode');
  assert.match(zh.t('roles.runtime.needs_full', { runtime: 'OpenCode' }), /^只读角色.*OpenCode 两样都不行$/);
  assert.equal(en.msg(rt.withRuntimeName(m('runtime.stage_needs_full', { runtime: 'opencode' }), 'OpenCode')), 'Pipeline stages need an agent that asks before every call; OpenCode does not');
});

test('an attempt\'s and a lane\'s agent (§8.3, §10.3): a record from before the runtime step is Claude Code\'s; one not started yet names none', () => {
  assert.equal(rt.attemptRuntime({}), 'claude-code', 'no field: from before the step (D27)');
  assert.equal(rt.attemptRuntime({ runtime: '' }), null, 'its stage names none and has not started');
  assert.equal(rt.attemptRuntime({ runtime: 'pi', runtime_version: '1.11.0' }), 'pi');
  const run = (attempts, runtime = null) => ({ attempts, spec: { stages: [{ kind: 'plan' }, { kind: 'implement', runtime }] } });
  assert.equal(rt.laneAgent(run([{ kind: 'plan', runtime: 'claude-code' }, { kind: 'implement', runtime: 'pi' }, { kind: 'implement', runtime: 'opencode' }])), 'opencode', 'the latest implement attempt');
  assert.equal(rt.laneAgent(run([{ kind: 'plan', runtime: 'claude-code' }], { id: 'pi' })), 'pi', 'before it starts: the one the stage names');
  assert.equal(rt.laneAgent(run([{ kind: 'implement', runtime: '' }], { id: 'pi' })), 'pi');
  assert.equal(rt.laneAgent(run([])), null);
  assert.equal(rt.laneAgent(run([{ kind: 'implement' }])), 'claude-code');
});

test('busyMessages: a message typed during a turn is queued until the turns before it end, or taken into the turn under way (§8.2 busy_message)', () => {
  const u = (id, by) => ({ id, type: 'user', ...(by ? { by } : {}) }), turn = (id) => ({ id, type: 'turn' }), text = (id) => ({ id, type: 'text' });
  const items = [u(1), text(2), u(3), u(4), turn(5)];
  // Claude Code queues: 3 and 4 wait for the turns before them; when turn 5 ends, 3 starts and only 4 still waits
  const q = rt.busyMessages(items, 'queue');
  assert.deepEqual([[...q.queued], [...q.steered]], [[4], []]);
  assert.deepEqual([...rt.busyMessages(items.slice(0, 4), 'queue').queued], [3, 4], 'both wait while the first turn goes on');
  assert.deepEqual([...rt.busyMessages([...items, turn(6), turn(7)], 'queue').queued], [], 'each ran in its own turn');
  // a task whose core sends no capabilities is Claude Code's, which queues
  assert.deepEqual([...rt.busyMessages(items.slice(0, 4), undefined).queued], [3, 4]);
  // pi steers: both join the turn under way, and stay said so
  const st = rt.busyMessages(items, 'steer');
  assert.deepEqual([[...st.queued], [...st.steered]], [[], [3, 4]]);
  // a message after the turn ended is a new turn; the core's own message to a stage is not the user's
  assert.deepEqual([...rt.busyMessages([u(1), turn(2), u(3)], 'queue').queued], []);
  assert.deepEqual([...rt.busyMessages([u(1, 'secure-ade'), u(2)], 'steer').steered], []);
  assert.deepEqual(Object.values(rt.BUSY_KEYS), ['task.queued_message', 'task.steered_message']);
  assert.deepEqual(Object.values(rt.BUSY_KEYS).map((k) => makeI18n('zh-CN').t(k)), ['排队中', '已插话']);
  assert.match(src('src/views/Task.tsx'), /const busy = busyMessages\(task\.items, task\.runtime_caps\?\.busy_message\);/);
});

test('the views choose and say a runtime as the core resolves it (§8.2, §8.3, §10.3)', () => {
  const home = src('src/views/Home.tsx'), pipe = src('src/views/Pipeline.tsx'), roles = src('src/views/Roles.tsx'), project = src('src/views/Project.tsx');
  const run = src('src/views/Run.tsx'), cmp = src('src/views/Compare.tsx'), task = src('src/views/Task.tsx');
  // the composer: the levels in the core's order, the picker first on the bar, a request that names only the task's own pick
  // the app level with the auth mode set with it (lib.rs `Status.default_runtime_auth`, C1; the fix stage), as the core's
  // `runtime_levels` reads it: before C1 the window resolved the app default in the runtime's own order
  assert.match(home, /resolveChoice\(\[\s*\['task', pick\], \['role', [^\]]+\?\.runtime\], \['project', [^\]]+\?\.runtime\],\s*\['app', status\?\.default_runtime \? \{ id: status\.default_runtime, auth: status\.default_runtime_auth \} : null\],\s*\], runtimes\)/);
  assert.match(pipe, /\['app', status\?\.default_runtime \? \{ id: status\.default_runtime, auth: status\.default_runtime_auth \} : null\],/);
  assert.match(src('crates/ade-core/src/lib.rs'), /pub default_runtime_auth: Option<runtimes::Mode>,\n\}/);
  assert.match(src('src/api.ts'), /\n {2}default_runtime: string \| null;\n(?: {2}\/\*\*[^\n]*\*\/\n)? {2}default_runtime_auth: string \| null;\n/);
  assert.match(home, /<div className="capbar">\s*\{\/\*[^*]*\*\/\}\s*\{res\?\.id && runtimes && !onboard && \(\s*<AgentPicker/);
  assert.match(home, /runtime: pick\?\.id \?\? null, auth: pick\?\.auth \?\? null,/);
  // a named agent that is not ready holds the send button with its reason, before the coverage refusal: the window's
  // reading, said at once; the core's dry run (`preview_task`) for the same request replaces it once it answers (R6)
  assert.match(home, /const ownRefusal = notReadyWhy \?\? \(short\.hard\.length \?/);
  assert.match(home, /const refused = core \? \(core\.refused \? coreRefusal\(core\.refused\) : null\) : ownRefusal;/);
  assert.match(home, /disabled=\{!!missing \|\| !!refused \|\| busy\}/);
  // own login: the app's service is not sent; the model is the agent's own (WR6, §8.4), which the core takes
  assert.match(home, /provider: ownLogin \? undefined : prov\?\.id, model: ownLogin \? ownModelId \?\? undefined : modelId/);
  // the pipeline: each stage's 「Agent」 and lane B's in the request; a stage's agent that is not ready or cannot run a stage holds the start
  assert.match(pipe, /web: k === 'plan' && webPossible && planWeb, runtime: stages\[k\]\.runtime,/);
  assert.match(pipe, /lane_b: best2 \? \{ provider: bReq\.provider, model: bReq\.model, runtime: laneB\.runtime \} : null,/);
  assert.match(pipe, /resolveChoice\(\[\.\.\.\(li \? \[\['lane', laneB\.runtime\] as const\] : \[\]\), \['stage', stages\[k\]\.runtime\], \.\.\.below\(k\)\], runtimes\)/);
  assert.match(pipe, /const why = r\?\.refused \?\? r\?\.s\?\.fit\.stage \?\? null;/);
  assert.match(pipe, /const unfit = \(s: RuntimeStatus\) => \(s\.fit\.stage \? say\(s\.fit\.stage\) : null\);/);
  assert.match(pipe, /\{runtimes\.some\(\(s\) => s\.fit\.stage\) && <div className="cp-sub">\{t\('pipeline\.stage\.needs_full'\)\}<\/div>\}/);
  assert.match(pipe, /tooLong \? [^:]+ : stageWhy \?\? \(errors\.length/);
  assert.match(pipe, /\{errors\.map\(\(e, i\) => <div key=\{i\} className="pf-line err"><OctagonAlert size=\{14\} \/><span>\{say\(e\)\}<\/span>/);
  // a role: read-only roles cannot name an agent that cannot hold writes; built-in roles inherit
  assert.match(roles, /unfit=\{\(s\) => \(r\.edit === 'none' && s\.fit\.read_only \? t\('roles\.runtime\.needs_full'/);
  assert.match(roles, /\{!ro && roleRuntime && r\.edit === 'none' && roleRuntime\.fit\.read_only && \(/);
  assert.match(roles, /\{ro \|\| !runtimes \? <div className="ro-val">\{t\('roles\.runtime\.inherit'\)\}<\/div>/);
  // a project: the core's command for its default
  assert.match(project, /api\.setDefaultRuntime\('project', project\.id, c\?\.id \?\? null, c\?\.auth \?\? null\)/);
  // runs: a stage that did not start says the core's reason from the catalog; each attempt and lane shows its agent
  assert.match(run, /if \(w\.kind !== 'start_failed' \|\| !parseCoreText\(w\.error\)\) return parts;/);
  assert.match(run, /<AttemptAgent a=\{a\} version \/>/);
  assert.match(cmp, /const whyText = \(w: Why, retry\?: Retry\) => \(w\.kind === 'start_failed' && parseCoreText\(w\.error\) \? say\(w\.error\) : whyLine\(w, retry\)\);/);
  assert.match(cmp, /\{agent && <><RuntimeName id=\{agent\}/);
  // the task's header: its agent and where the choice came from
  assert.match(task, /<TaskAgent id=\{task\.runtime \?\? UNNAMED_RUNTIME\} source=\{task\.runtime_source \?\? null\}/);
  // no view keeps a list of runtimes of its own: they read the core's (Home's from the app, the others through useRuntimes)
  for (const v of [roles, project, run, cmp]) assert.match(v, /useRuntimes\(\)/);
});

// ---------------------------------------------------------------- own login and the meter's modes (WR6)

/** A runtime whose own sign-in is the mode a task takes by default (its first ready one), so the doctor's rows are about
 *  it; its sign-in row's evidence is the account's kind (runtimes.rs `rows`). */
const ownRows = (kind) => [row('found', 'pass'), row('version', 'pass'), row('launch', 'pass'), row('handshake', 'pass'), row('sign_in', 'pass', null, { evidence: kind }), row('models', 'pass')];
const usageCaps = (cost) => ({ usage: { per_response: true, ...(cost ? { cost } : {}) } });
const ownPi = (o = {}) => pi({ auth: [{ mode: 'gateway', ready: false, account_label: null, services: [] }, { mode: 'own_login', ready: true, account_label: 'me', services: [] }], ...o });

test('spendPlan: the spend limit by the mode the agent runs in (§7.4; lib.rs meter_start): the app\'s prices, the agent\'s dollars, a plan noted, no dollars refused', () => {
  // gateway mode: the app's prices, whatever the agent reports
  assert.deepEqual(rt.spendPlan(pi({ caps: usageCaps(null) }), 'gateway', 2), { basis: 'app', refused: null, note: null });
  // a plan: the limit is noted, never refused; without a limit there is nothing to note
  const plan = ownPi({ checks: ownRows('subscription'), caps: usageCaps('estimate') });
  assert.equal(rt.ownAccountKind(plan), rt.PLAN_ACCOUNT);
  assert.deepEqual(rt.spendPlan(plan, 'own_login', 2), { basis: 'plan', refused: null, note: m('runtime.limit_on_plan', { runtime: 'pi' }) });
  assert.equal(rt.spendPlan(plan, 'own_login', null).note, null);
  // the agent's own dollars where it reports a cost
  assert.deepEqual(rt.spendPlan(ownPi({ checks: ownRows('api_key'), caps: usageCaps('estimate') }), 'own_login', 2), { basis: 'agent', refused: null, note: null });
  // no cost (`none`, none declared, no record): a limit cannot stand; without one the task may start
  for (const caps of [usageCaps(rt.NO_COST), usageCaps(null), null]) {
    const s = ownPi({ checks: ownRows('api_key'), caps });
    assert.deepEqual(rt.spendPlan(s, 'own_login', 2), { basis: 'tokens', refused: m('runtime.limit_not_metered', { runtime: 'pi' }), note: null }, JSON.stringify(caps));
    assert.deepEqual(rt.spendPlan(s, 'own_login', null), { basis: 'tokens', refused: null, note: null });
  }
  // the mode's own record wins over the runtime's (MR.7 AuthState.caps)
  const byMode = ownPi({ checks: ownRows('api_key'), caps: usageCaps(null) });
  byMode.auth = [byMode.auth[0], { ...byMode.auth[1], caps: usageCaps('billed') }];
  assert.equal(rt.spendPlan(byMode, 'own_login', 2).basis, 'agent');
  // rows about the gateway say nothing of the own sign-in's account: a plan is found when the task starts (the core's note)
  const both = pi({ auth: [{ mode: 'gateway', ready: true, account_label: null, services: ['anthropic'] }, { mode: 'own_login', ready: true, account_label: 'me', services: [] }], checks: ownRows('subscription'), caps: usageCaps('estimate') });
  assert.equal(rt.ownAccountKind(both), null);
  assert.equal(rt.spendPlan(both, 'own_login', 2).basis, 'agent');
});

test('ownModel: the agent\'s own model, the one chosen while the agent offers it, else its first; none without models (§8.4; lib.rs task_model)', () => {
  const s = pi({ models: [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }, { id: 'claude-haiku-5-5', name: null }] });
  assert.equal(rt.ownModel(s, null), 'claude-opus-5-5');
  assert.equal(rt.ownModel(s, 'claude-haiku-5-5'), 'claude-haiku-5-5');
  assert.equal(rt.ownModel(s, 'a model it no longer offers'), 'claude-opus-5-5');
  assert.equal(rt.ownModel(pi({ models: [] }), 'claude-opus-5-5'), null);
});

test('an own model\'s controls are the core\'s answer from the runtime\'s own probe (model_caps <runtime>[:<provider>], C4): the composer asks, the mock answers as lib.rs own_model_caps does', async () => {
  const { ownModelCaps, unknownCaps, ownRuntimeOf, ownProviderId, OWN_PROVIDER_SEP } = await import('../src/dev/core-rules.ts');
  const rows = [{ id: 'acme-large', efforts: ['low', 'high'], thinking_off: true, context_window: 1000 }, { id: 'acme-small' }];
  assert.deepEqual(ownModelCaps(rows, 'acme-large'), {
    model: 'acme-large', efforts: ['low', 'high'], default_effort: null, thinking: ['adaptive', 'off'], fast: false, ultracode: false, context_window: 1000, price: null, source: 'provider',
  });
  assert.deepEqual(ownModelCaps(rows, 'acme-small'), { ...unknownCaps('acme-small'), source: 'provider' }, 'a row that says nothing offers nothing');
  assert.deepEqual(ownModelCaps(rows, 'not-listed'), unknownCaps('not-listed'), 'a model the probe did not list is unknown');
  // an own-login task's provider is the runtime's id for its default provider, `<runtime>:<provider>` for one it names; both
  // forms name the runtime (runtimes.rs own_provider_id, taskctl.rs model_caps; runtime-spec §8.3 step 3)
  assert.equal(OWN_PROVIDER_SEP, ':');
  assert.deepEqual([ownProviderId('pi', null), ownProviderId('pi', 'pi:anthropic'), ownProviderId('pi', 'anthropic'), ownProviderId('pi', 'pi:')], ['pi', 'pi:anthropic', 'pi', 'pi']);
  assert.deepEqual([ownRuntimeOf('pi'), ownRuntimeOf('pi:anthropic')], ['pi', 'pi']);
  // the composer asks the core under the runtime's own provider, nothing in its place while it reads (ownModelCaps is gone)
  const home = src('src/views/Home.tsx');
  assert.match(home, /const capsOf = ownLogin \? \{ provider: rt!\.id, model: ownModelId \} : \{ provider: prov\?\.id \?\? null, model: modelId \};\n\s+useEffect\(\(\) => \{\n\s+const \{ provider, model: m \} = capsOf;\n\s+setCaps\(null\);/);
  assert.doesNotMatch(home, /ownModelCaps/);
  // the mock answers an own provider in either form from the runtime's own rows, a provider of neither kind as unknown; its
  // own-login tasks name their provider and list the runtime's own models as the core does
  const mock = src('src/dev/mock.ts');
  assert.match(mock, /const runtime = ownRuntimeOf\(String\(p\.provider\)\);\n\s+return rts\.some\(\(s\) => s\.id === runtime && s\.auth\.some\(\(a\) => a\.mode === 'own_login'\)\) \? ownModelCaps\(OWN_ROWS\[runtime\] \?\? \[\], String\(p\.model\)\) : unknownCaps\(String\(p\.model\)\);/);
  assert.match(mock, /t\.provider = ownProviderId\(runtime, provider\);/);
  assert.match(mock, /t\.controls = \{ \.\.\.t\.controls!, model: t\.model, models: \[t\.model, \.\.\.ids\.filter\(\(m\) => m !== t\.model\)\] \};/);
  assert.match(mock, /ctl\.ownLogin\(t\.id, t\.controls, \(m\) => ownModelCaps\(rows, m\)\);/);
  assert.match(src('src/dev/mock-controls.ts'), /const next = t\.capsOf\(model\);/);
});

const usageOf = (o = {}) => ({ input: 1000, output: 200, cache_read: 5000, cache_write: 300, cache_write_1h: 0, ...o });
const meterSnap = (o = {}) => ({
  requests: 4, usage: usageOf(), tokens: 6500, usd: 1.84, unpriced: 0, estimated: 0, aborted: 0, in_flight: 0, cap_usd: 6, cap_tokens: null, exceeded: false,
  agents: [{ agent: null, requests: 4, tokens: 6500, usd: 1.84 }], mode: 'usd', agent_cost: false, estimate: false, currency: null, crosscheck: null, quota: null, ...o,
});
const TIP_F = { time: (at) => `T(${at})`, money: (c) => `${c.currency} ${c.amount}` };
const tipOf = (mt, usage = TODAY_USAGE) => runtimeMeterTip(mt, { runtime: 'pi', usage, f: TIP_F });

test('the meter by how it counts (§7.3, §8.4, §10.1 item 11): the figure, the line, the words beside it and the tooltip of each mode', () => {
  const k = (lines) => lines.map((l) => l.k);
  // gateway: dollars over the cap at the app's prices, and the limit the app enforces (no longer Claude Code's)
  assert.deepEqual(meterFigure(meterSnap()), { k: 'task.meter.usd', p: { spent: { f: 'usd', v: 1.84 }, cap: { f: 'cap', v: 6 } } });
  assert.deepEqual(meterTags(meterSnap()), []);
  assert.deepEqual(k(tipOf(meterSnap())), ['task.meter.tip.source.app_prices', 'task.meter.tip.usage', 'task.meter.tip.limit_core']);
  // a model the app has no price for: the runtime's estimate stands, the runtime named; no limit line without a limit
  assert.deepEqual(tipOf(meterSnap({ unpriced: 2, cap_usd: null })).at(-1), { k: 'task.meter.tip.unpriced_runtime', p: { runtime: 'pi' } });
  // a core before MR.6 sends no mode: dollars at the app's prices
  assert.deepEqual(meterFigure(meterSnap({ mode: undefined })), meterFigure(meterSnap()));
  // the agent's own dollars: its report, its estimate said beside the figure, its own total to compare
  const agent = meterSnap({ agent_cost: true, estimate: true, crosscheck: { amount: 1.95, currency: 'USD', estimate: true } });
  assert.deepEqual(meterTags(agent), ['task.meter.estimate']);
  assert.deepEqual(tipOf(agent), [
    { k: 'task.meter.tip.source.agent', p: { runtime: 'pi' } },
    { k: 'task.meter.tip.usage', p: { input: { f: 'compact', v: 1000 }, output: { f: 'compact', v: 200 }, cache_read: { f: 'compact', v: 5000 }, cache_write: { f: 'compact', v: 300 } } },
    { k: 'task.meter.crosscheck', p: { figure: 'USD 1.95' } }, { k: 'task.meter.tip.limit_core' },
  ]);
  // a plan: tokens, no dollars (nor a cross-check in dollars), the windows fullest first with their resets, the line the fullest's
  const plan = meterSnap({
    mode: 'plan', agent_cost: true, usd: 0, cap_usd: 2, crosscheck: { amount: 3, currency: 'USD', estimate: true },
    quota: { plan: 'max', windows: [{ id: 'seven_day', used_percent: 18, resets_at: 'B' }, { id: 'five_hour', used_percent: 84, resets_at: 'A' }, { id: 'opus', resets_at: null }] },
  });
  assert.deepEqual(meterFigure(plan), { k: 'task.tokens', p: { n: 6500 } });
  assert.deepEqual(meterTags(plan), ['task.meter.plan']);
  assert.deepEqual(meterLine(plan), { ratio: 0.84, tone: 'near' });
  assert.equal(meterLine(meterSnap({ mode: 'plan', quota: { windows: [{ id: 'w', used_percent: 100 }] } })).tone, 'over');
  assert.deepEqual(meterLine(meterSnap({ mode: 'plan', quota: null })), { ratio: null, tone: 'ok' });
  const lines = tipOf(plan);
  assert.deepEqual(k(lines), ['task.meter.tip.source.agent', 'task.meter.plan', 'task.meter.window', 'task.meter.window', 'task.meter.window', 'task.meter.tip.usage']);
  assert.deepEqual(lines.slice(2, 4).map((l) => l.p), [{ name: 'five_hour', used: 84, resets: 'T(A)' }, { name: 'seven_day', used: 18, resets: 'T(B)' }]);
  // tokens only: a cost in another currency is not added up; the agent's own total to compare, in its currency; no dollar limit
  const tok = meterSnap({ mode: 'tokens', agent_cost: true, usd: 0, currency: 'EUR', crosscheck: { amount: 1.52, currency: 'EUR', estimate: false } });
  assert.deepEqual([meterFigure(tok), meterTags(tok), meterLine(tok)], [{ k: 'task.tokens', p: { n: 6500 } }, ['task.meter.tokens_only'], { ratio: null, tone: 'ok' }]);
  assert.deepEqual(k(tipOf(tok)), ['task.meter.tip.source.agent', 'task.meter.tokens_only', 'task.meter.tip.usage', 'task.meter.crosscheck']);
  // a runtime that reports no usage says so, and has no usage line; one with totals only moves when a turn ends
  assert.deepEqual(k(tipOf(meterSnap({ mode: 'none', agent_cost: true, cap_usd: null }), {})), ['task.meter.tip.source.agent', 'task.meter.no_usage']);
  assert.deepEqual(k(tipOf(meterSnap({ cap_usd: null }), { totals: true })), ['task.meter.tip.source.app_prices', 'task.meter.turn_end_only', 'task.meter.tip.usage']);
  // in words, in both languages
  const en = makeI18n('en'), zh = makeI18n('zh-CN');
  assert.equal(en.tx(tipOf(agent)[0]), 'From the usage and cost pi reports');
  assert.equal(en.tx(lines[2]), 'five_hour: 84% used, resets T(A)');
  assert.equal(zh.tx(lines[2]), 'five_hour：已用 84%，T(A) 重置');
  assert.equal(en.tx(lines[4]), 'opus: —% used, resets T(null)', 'a window that says no share');
  assert.equal(zh.tx({ k: 'task.meter.crosscheck', p: { figure: '€1.52' } }), '对照：€1.52');
  assert.deepEqual([zh.t('task.meter.plan'), en.t('task.meter.estimate'), en.t('task.meter.tokens_only')], ['套餐用量', 'Estimate', 'Tokens only']);
});

test('the hold\'s note on an agent\'s own sign-in says what the core adds, under it, wherever the reducer put the two (§7.5, §8.4)', () => {
  const core = (code) => ({ type: 'core', msg: { code } });
  // the reducer moved the hold's note under the interrupted turn's line (state.ts aboveHold); the addition stayed above
  const items = [{ type: 'user' }, core('task.notice.paused_own_login'), { type: 'turn' }, core('task.notice.paused'), { type: 'user' }, core('task.notice.paused_own_login')];
  assert.equal(holdAddition(items, 3), items[1], 'the hold\'s note says the addition of its own hold');
  assert.equal(holdAddition(items, 1), null, 'which is then not drawn on its own');
  assert.equal(holdAddition(items, 5), items[5], 'an addition no hold\'s note says is drawn where it is');
  assert.equal(holdAddition([core('task.notice.paused')], 0), null, 'a hold through the gateway adds nothing');
  assert.equal(holdAddition(items, 2), null);
});

test('resetTime: when a plan\'s window resets, a time of day in the language shown; the weekday within a week, else the date (§8.4)', () => {
  // local times, so the test reads the same in any time zone; 2026-12-26 is a Saturday
  const now = new Date(2026, 11, 25, 15, 20).getTime();
  const at = (days, h, min = 0) => new Date(2026, 11, 25 + days, h, min).toISOString();
  assert.equal(resetTime(at(0, 18), 'zh-CN', now), '18:00');
  assert.match(resetTime(at(0, 18), 'en', now), /^6:00\sPM$/);
  assert.equal(resetTime(at(1, 9), 'zh-CN', now), '周六09:00');
  assert.match(resetTime(at(1, 9), 'en', now), /^Sat 9:00\sAM$/);
  assert.match(resetTime(at(RESET_WEEK_DAYS - 1, 9), 'en', now), /^[A-Z][a-z]{2} 9:00\sAM$/, 'the last day named by its weekday');
  assert.match(resetTime(at(RESET_WEEK_DAYS, 9), 'en', now), /^Jan 1, 9:00\sAM$/, 'a week on, the date');
  assert.equal(resetTime(at(15, 9, 5), 'zh-CN', now), '1月9日 9:05');
  assert.match(resetTime(at(-1, 9), 'en', now), /^Dec 24, 9:00\sAM$/, 'a reset that has passed, by its date');
  // as the runtime wrote it when it does not parse; none, a dash
  assert.equal(resetTime('after the weekend', 'en', now), 'after the weekend');
  assert.equal(resetTime(null, 'zh-CN', now), '—');
});

test('the task view, the composer and the Agents page say own login and the meter\'s modes (§7.2 to §7.4, §8.4; WR6)', () => {
  const home = src('src/views/Home.tsx'), task = src('src/views/Task.tsx'), agents = src('src/views/Agents.tsx'), controls = src('src/views/Controls.tsx');
  // the header's meter by how it counts, with the runtime's usage capabilities and each window's reset in the language
  // shown (Controls.tsx's TaskMeter, which the controls gallery draws too); step 5's tooltip and meter, which named Claude
  // Code, are gone (the runtime check, R5)
  assert.match(task, /<TaskMeter meter=\{task\.meter\} usage=\{rc \? \(rc\.usage \?\? \{\}\) as UsageCaps : TODAY_USAGE\} \/>/);
  assert.match(controls, /runtimeMeterTip\(meter, \{ runtime: program, usage, f: \{ time: \(at\) => resetTime\(at, locale, Date\.now\(\)\), money \} \}\)/);
  assert.doesNotMatch(task, /SpendMeter|meterTip\(|meterText\(/);
  assert.doesNotMatch(controls + src('src/controls.ts') + src('src/dev/controls-gallery.tsx'), /SpendMeter|meterTip\(/);
  // own login in the header; its model is the agent's own, under no service of the app's
  assert.match(task, /\{ownLogin && <span className="th-own"><LogIn size=\{12\} aria-hidden="true" \/>\{t\('task\.own_login'\)\}<\/span>\}/);
  assert.match(task, /const service = !ownLogin && task\.provider/);
  // the composer: the spend limit by the mode, its refusal after the coverage one, the plan's note, the box emptied where
  // no dollars are reported, the app's key only in gateway mode, no sentence of Claude's prices
  assert.match(home, /const spend = rt && res\?\.auth \? spendPlan\(rt, res\.auth, limit\) : null;/);
  assert.match(home, /: null\)\s*\?\? \(spend\?\.refused \? named\(spend\.refused\) : null\)/);
  assert.match(home, /max_spend_usd: limit \?\? undefined/);
  assert.match(home, /optional=\{spend\?\.basis === 'tokens'\}/);
  assert.match(home, /note=\{spendNote\}/);
  assert.match(home, /\{!ownLogin && <Cap icon=\{<KeyRound size=\{15\} \/>\} tone="block">/);
  assert.doesNotMatch(home, /Claude 定价/);
  // its own models, from the probe; their controls the core's answer for the runtime's own provider (C4)
  assert.match(home, /const capsOf = ownLogin \? \{ provider: rt!\.id, model: ownModelId \}/);
  assert.match(home, /rt\.models\.map\(\(m\) => \(\s*<button type="button" key=\{m\.id\} aria-pressed=\{m\.id === ownModelId\}/);
  // the Agents page: what the own sign-in offers
  assert.match(agents, /a\.mode === 'own_login' && a\.ready && s\.models\.length > 0/);
});

test('every core code that can reach the window has its sentence in both catalogs (the gatekeeper after MR.6)', () => {
  const reg = JSON.parse(src('crates/ade-core/messages.json'));
  const pending = new Set([...Object.keys(reg.pending?.added ?? {}), ...Object.keys(reg.pending?.changed ?? {}), ...(reg.pending?.removed ?? [])]);
  const missing = Object.keys(reg.core ?? {}).filter((c) => !pending.has(c) && LOCALES.some((l) => !CATALOGS[l.id].has(`core.${c}`)));
  assert.deepEqual(missing, []);
  // a plan's reset is optional (`str?`): without it the sentence ends at the limit
  assert.equal(makeI18n('en').msg({ code: 'task.notice.quota' }), 'The plan\'s usage limit was reached');
  assert.equal(makeI18n('en').msg(m('task.notice.turns_limit', { turns: 40 })), 'The limit of 40 turns was reached; the task was stopped');
  // WR6's: the runtime said by the name the view gives it
  const en = makeI18n('en'), zh = makeI18n('zh-CN');
  assert.equal(en.msg(m('runtime.limit_on_plan', { runtime: 'pi' })), "pi uses a plan sign-in: the spend limit and budget are not enforced in dollars; the plan's own limits and the turn limits still hold");
  assert.equal(zh.msg(m('runtime.limit_not_metered', { runtime: 'OpenCode' })), '这样运行时，OpenCode 的用量没有按美元计价，设了花费上限就不能这样运行');
  assert.equal(zh.msg(m('task.notice.signin', { runtime: 'pi' })), 'pi 需要重新登录，任务已停止');
  assert.equal(en.msg({ code: 'task.notice.paused_own_login' }), 'This agent uses its own sign-in: a background job that ends may still make it answer once, but its tool calls are all refused');
});

test('R13: the tested versions come as a list the language joins, and an entry that names none says no version of it is tested yet (the fix stage)', () => {
  assert.equal(JSON.parse(src('crates/ade-core/messages.json')).core['runtime.version_untested'].args.tested, 'list');
  const en = makeI18n('en'), zh = makeI18n('zh-CN');
  const untested = (tested) => m('runtime.version_untested', { runtime: 'pi', version: '1.12.2', tested });
  assert.equal(en.msg(untested([])), 'pi 1.12.2 is untested (no version of it is tested yet); it passed the start check');
  assert.equal(en.msg(untested(['1.11.0', '1.10.4'])), 'pi 1.12.2 is untested (tested: 1.11.0, 1.10.4); it passed the start check');
  assert.equal(zh.msg(untested([])), 'pi 1.12.2 没有测试过（它目前没有测试过的版本），已通过启动检查');
  assert.equal(zh.msg(untested(['1.11.0', '1.10.4'])), 'pi 1.12.2 没有测试过（测试过：1.11.0、1.10.4），已通过启动检查');
  // no display mark and no English join from anyone: the mock and the gallery send the core's list
  assert.match(src('src/dev/mock.ts'), /const testedList = \(e: MockEntry\): string\[\] => e\.agent\.compat\.tested\.map\(\(x\) => x\.version\);/);
  for (const f of ['src/dev/mock.ts', 'src/dev/runtimes-gallery.tsx']) assert.doesNotMatch(src(f), /tested: '/, f);
});

test('installFacts: what a method changes and needs, in words; a change of a kind the window does not know is not drawn', () => {
  const en = makeI18n('en');
  const method = (o) => ({ kind: 'command', id: 'x', label: { key: 'install.method.npm' }, shell: 'cmd', command: 'x', sha256: 's', source: null, docs: 'd', publisher: { data: 'p' }, changes: [], needs: [], auto_updates: null, interactive: false, ...o });
  const f = rt.installFacts(method({ changes: [{ kind: 'path_user' }, { kind: 'folder', path: 'C:\\Users\\dev\\.pi\\agent' }, { kind: 'registry', key: 'HKCU' }], auto_updates: false, interactive: true, needs: [{ name: 'node', min: '22.19' }, { name: 'windows', min: '11 24H2' }, { name: 'git', min: '2.40' }] }));
  assert.deepEqual(f.changes.map((d) => en.tx(d)), ['Adds its folder to your PATH', 'Installs into C:\\Users\\dev\\.pi\\agent', 'Does not update itself', 'Asks you questions while installing']);
  assert.deepEqual(f.needs.map((d) => en.tx(d)), ['Node.js 22.19 or newer', 'Windows 11 24H2 or newer', 'git 2.40 or newer']);
  assert.deepEqual(rt.installFacts(method({ auto_updates: true })).changes.map((d) => en.tx(d)), ['Updates itself later']);
  assert.deepEqual(rt.installFacts(method({})).changes, [], 'auto_updates unknown: nothing said about it');
});

test('installView: the three steps and the failure, from what the console did', () => {
  const v = (o) => rt.installView({ op: 'install', started: true, self: false, progress: null, found: false, ...o });
  assert.deepEqual(v({ started: false }), { step: 'check' });
  assert.deepEqual(v({ progress: null }), { step: 'run' }, 'run_install answered, nothing heard yet');
  assert.deepEqual(v({ progress: { state: 'waiting', exit_code: null } }), { step: 'run' });
  assert.deepEqual(v({ progress: { state: 'found', exit_code: null }, found: true }), { step: 'detect', self: false }, 'found while the console is open: the sheet moves on');
  assert.deepEqual(v({ progress: { state: 'closed', exit_code: 1 }, found: false }), { step: 'failed', code: 1 });
  assert.deepEqual(v({ progress: { state: 'closed', exit_code: 0 }, found: false }), { step: 'failed', code: 0 }, 'an install that found nothing failed, whatever its code');
  assert.deepEqual(v({ progress: { state: 'closed', exit_code: 3010 }, found: true }), { step: 'detect', self: false }, 'the program is there: the doctor says the rest');
  assert.deepEqual(v({ op: 'update', progress: { state: 'closed', exit_code: 0 }, found: true }), { step: 'detect', self: false });
  assert.deepEqual(v({ op: 'update', progress: { state: 'closed', exit_code: 2 }, found: true }), { step: 'failed', code: 2 }, 'an update or a sign-in is judged by its code');
  assert.deepEqual(v({ op: 'login', progress: { state: 'closed', exit_code: null }, found: true }), { step: 'failed', code: null });
  assert.deepEqual(v({ started: false, self: true }), { step: 'detect', self: true }, '我自己来');
  assert.deepEqual(rt.SHEET_STEPS.map((s) => s.id), ['check', 'run', 'detect']);
  for (const k of [...Object.values(rt.SHEET_TITLE), ...rt.SHEET_STEPS.map((s) => s.key)]) assert.ok(CATALOGS.en.has(k), k);
});

test('the sheet names its middle step and its facts by what it runs: an update or a sign-in is no install', () => {
  assert.deepEqual(rt.sheetSteps('install').map((s) => s.key), ['install.step.check', 'install.step.run', 'install.step.detect']);
  for (const op of ['update', 'login', 'setup']) assert.deepEqual(rt.sheetSteps(op).map((s) => s.key), ['install.step.check', 'install.step.console', 'install.step.detect'], op);
  const m = { kind: 'command', id: 'x', label: { key: 'install.method.npm' }, shell: 'cmd', command: 'x', sha256: 's', source: null, docs: 'd', publisher: { data: 'p' },
    changes: [{ kind: 'path_user' }], needs: [{ name: 'node', min: '22.19' }], auto_updates: false, interactive: true };
  assert.equal(rt.sheetFacts('install', m).changes.length, 3);
  assert.deepEqual(rt.sheetFacts('login', m), { changes: [], needs: rt.installFacts(m).needs });
  assert.deepEqual(rt.sheetFacts('update', m).changes, []);
});

test('onboardView: the first-run card puts what needs a fix first, then the install cards in Q1\'s order, from data', () => {
  // Q1 "no": Claude Code runs on an API key only; pi offers its own sign-in, so it comes first (§8.7)
  const none = rt.onboardView([missing(status()), missing(pi())]);
  assert.deepEqual(none.installs.map((x) => [x.s.id, x.blurb]), [['pi', 'onboard.pi.blurb'], ['claude-code', 'onboard.claude.blurb']]);
  assert.deepEqual(none.fixes, []);
  // were Q1 "yes" (Claude Code's own sign-in in its entry), registry order puts Claude Code first: one entry change
  const yes = rt.onboardView([missing(status({ auth: [{ mode: 'gateway', ready: true, account_label: null, services: [] }, { mode: 'own_login', ready: false, account_label: null, services: [] }] })), missing(pi())]);
  assert.deepEqual(yes.installs.map((x) => x.s.id), ['claude-code', 'pi']);
  // installed but not ready: each with its one fix and the reason
  const fixes = rt.onboardView([failing(status(), row('version', 'fail', m('runtime.version_low', { runtime: 'claude-code' }))), failing(pi(), row('sign_in', 'fail', m('runtime.not_signed_in', { runtime: 'pi' })))]);
  assert.deepEqual(fixes.fixes.map((x) => [x.s.id, x.fix, x.why.code]), [['claude-code', 'update', 'runtime.version_low'], ['pi', 'signin', 'runtime.not_signed_in']]);
  assert.deepEqual(fixes.installs, []);
  // a runtime the card does not offer (no sentence for it) is on the Agents page only; one that cannot be installed gets no card
  const other = rt.onboardView([missing(status({ id: 'opencode', name: { key: 'runtime.opencode.name' } })), { ...missing(pi()), installable: false }]);
  assert.deepEqual(other.installs, []);
  for (const k of [...Object.values(rt.ONBOARD_BLURB), ...Object.values(rt.FIX_KEYS)]) assert.ok(CATALOGS['zh-CN'].has(k) && CATALOGS.en.has(k), k);
  // the sentences say what the owner's answer to Q1 says: Claude Code on a model service (an API key), pi with its own sign-in too
  assert.match(CATALOGS.en.get('onboard.claude.blurb'), /model service you add \(an API key\)/);
  assert.match(CATALOGS.en.get('onboard.pi.blurb'), /its own sign-in/);
});

/** Every catalog key the Agents view names by a literal (t('…'), {k: '…'}), and the tables of runtimes.ts. */
function keysNamed() {
  const code = ['Agents', 'Home', 'Task', 'Roles', 'Project', 'Pipeline', 'Run', 'Compare'].map((v) => src(`src/views/${v}.tsx`)).join('\n') + src('src/App.tsx');
  // (a core code is no UI key: `code: 'runtime.…'` is rendered through `core.runtime.…`, checked below)
  const literal = [...code.matchAll(/\bt\('([a-z0-9_.-]+)'/g), ...code.matchAll(/\bk: '([a-z0-9_.-]+)'/g), ...code.matchAll(/(?<!code: )'((?:agents|install|onboard|doctor|coverage|agent|caps)\.[a-z0-9_.-]+)'/g)].map((x) => x[1]);
  const tables = [rt.PILLS, rt.DOCTOR_LABEL, rt.STATE_KEYS, rt.AUTH_KEYS, rt.CELL_KEYS, rt.CAP_VALUE_KEYS, rt.NEED_KEYS, rt.SHEET_TITLE, rt.ONBOARD_BLURB, rt.FIX_KEYS, rt.SOURCE_KEYS, rt.CHOICE_SOURCE_KEYS, rt.PICKER_GROUPS, rt.BUSY_KEYS]
    .flatMap((t) => Object.values(t).map((v) => (typeof v === 'string' ? v : v.key)));
  const lines = Object.values(rt.ROW_LINES).flatMap((r) => Object.values(r).map((x) => x.key));
  return [...new Set([...literal, ...tables, ...lines, ...['install', 'update'].flatMap((op) => rt.sheetSteps(op).map((s) => s.key))])];
}

test('the catalogs hold every key these surfaces say, in both languages, and every parameter they take renders', () => {
  const keys = keysNamed();
  assert.ok(keys.length > 90, `${keys.length} keys`);
  for (const id of LOCALES.map((l) => l.id)) for (const k of keys) assert.ok(CATALOGS[id].has(k), `${id} lacks ${k}`);
  // and the core's codes these surfaces render (Appendix A)
  for (const code of ['none_ready', 'not_found', 'npm_placeholder', 'version_low', 'version_high', 'version_untested', 'launch_failed', 'protocol_major', 'handshake_failed', 'probe_spent',
    'not_signed_in', 'no_service', 'no_models', 'entry_invalid', 'map_invalid', 'install_hash', 'install_exit', 'chosen_invalid', 'chosen_not_ready', 'stage_needs_full', 'stage_needs_app_tools']) {
    for (const id of LOCALES.map((l) => l.id)) assert.ok(CATALOGS[id].has(`core.runtime.${code}`), `${id} core.runtime.${code}`);
  }
  const zh = makeI18n('zh-CN');
  assert.equal(zh.t('doctor.summary', { passed: 6, total: 7 }), `6/7${String.fromCharCode(0xa0)}项通过`, 'a number and its measure word on one line');
  assert.equal(zh.t('install.title', { runtime: { k: 'runtime.claude-code.product' } }), '安装 Claude Code');
  assert.equal(makeI18n('en').t('agents.candidates', { n: 1 }), '1 program found');
});

test('the views say no word of their own and draw no model text as markup', () => {
  for (const f of ['src/views/Agents.tsx', 'src/runtimes.ts']) {
    const code = src(f).split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*\*)/.test(l)).join('\n');
    assert.doesNotMatch(code, /[\u3400-\u9fff]/, `${f}: Chinese text belongs in the catalogs`);
    assert.doesNotMatch(code, /dangerouslySetInnerHTML|innerHTML\s*=/, `${f}: model text is text`);
    // JSX text between tags with a word in it (an attribute value or an expression is not text)
    const words = [...code.matchAll(/(?<!=)>([^<>{}\n]*[A-Za-z]{2,}[^<>{}\n]*)<(?=[/A-Za-z])/g)].map((x) => x[1].trim()).filter((s) => s && !/[=;()]/.test(s));
    assert.deepEqual(words, [], `${f}: words in markup`);
  }
});

test('runtimes.css: its classes are its own, and its text is 12px or more but for the stepper\'s digits', () => {
  // comments out, and an at-rule's prelude (@media, @supports, @keyframes) left as its block
  const css = src('src/runtimes.css').replace(/\/\*[\s\S]*?\*\//g, '').replace(/@[^{]+\{/g, '{');
  const selectors = [...css.matchAll(/([^{}]+)\{/g)].flatMap((x) => x[1].split(',')).map((x) => x.trim()).filter((x) => x && !/^(from|to|\d+%)$/.test(x));
  // the first class of every selector is this sheet's (an element may qualify it: button.rt-check-row)
  const foreign = selectors.filter((sel) => { const first = /\.([a-z][a-z0-9-]*)/.exec(sel); return !first || !/^(rt-|ob-|ob$)/.test(first[1]); });
  assert.deepEqual(foreign, [], 'a rule starts at a class of this sheet, so it cannot change another view');
  const small = [...css.matchAll(/font(?:-size)?\s*:\s*([^;}]+)/g)].map((x) => x[1]).filter((v) => [...v.matchAll(/(^|[^/\d.])(\d+(?:\.\d+)?)px/g)].some((p) => Number(p[2]) < 12));
  assert.deepEqual(small, []);
  assert.equal([...css.matchAll(/var\(--fs-micro\)/g)].length, 1, 'only the stepper\'s digits are micro labels');
  // the motion this sheet adds stops under reduced motion
  assert.match(src('src/runtimes.css'), /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.rt-check, \.rt-sheet \{ animation: none; \}\s*\.rt-wait-ring::before \{ animation: none; \}/);
});

// ---------------------------------------------------------------- the runtime check (the real core against the window)

test('every built-in adapter\'s own doctor row has its words in both catalogs, and the lines its states say (R3; MR.7)', () => {
  // the adapters name their rows' ids and catalog keys as exported constants (`*_CHECK = { id, label }`); the core wraps the
  // label as `{key: label}` (runtimes.rs, a built-in entry's adapter)
  const checks = [];
  for (const dir of fs.readdirSync(new URL('../adapters/', import.meta.url))) {
    const file = new URL(`../adapters/${dir}/main.ts`, import.meta.url);
    if (!fs.existsSync(file)) continue;
    for (const x of fs.readFileSync(file, 'utf8').matchAll(/export const \w+_CHECK = \{ id: '([a-z_]+)', label: '([a-z_.]+)' \}/g)) checks.push({ id: x[1], label: x[2] });
  }
  assert.deepEqual(checks.map((c) => c.id).sort(), ['search', 'shell'], 'pi\'s shell and search rows');
  for (const c of checks) {
    assert.equal(c.label, `doctor.check.${c.id}`);
    for (const l of LOCALES) assert.ok(CATALOGS[l.id].has(c.label), `${l.id} ${c.label}`);
    // what each state says, from the catalogs, the evidence (the paths found or looked at) on demand
    for (const st of ['pass', 'warn']) {
      const line = rt.ROW_LINES[c.id]?.[st];
      assert.ok(line, `${c.id} ${st}`);
      for (const l of LOCALES) assert.ok(CATALOGS[l.id].has(line.key), `${l.id} ${line.key}`);
    }
  }
  // the search row as the real core sent it (ade-headless runtimes --check pi, on a machine without fd and ripgrep)
  const looked = 'C:\\Users\\me\\.pi\\agent\\bin\\fd.exe\nPATH fd.exe\nPATH fdfind.exe\nC:\\Users\\me\\.pi\\agent\\bin\\rg.exe\nPATH rg.exe';
  const s = pi({ checks: [...PROBED, row('shell', 'pass', null, { evidence: 'C:\\Program Files\\Git\\bin\\bash.exe', label: { key: 'doctor.check.shell' } }), row('search', 'warn', null, { evidence: looked, label: { key: 'doctor.check.search' } })] });
  const r = rt.doctorRows(s, 'en').rows.find((x) => x.id === 'search');
  assert.deepEqual([r.label, r.line, r.evidence], [{ k: 'doctor.check.search' }, { k: 'doctor.check.search.missing' }, looked]);
  const en = makeI18n('en');
  assert.equal(en.t('doctor.check.search'), 'File search');
  assert.doesNotMatch(en.t(r.line.k), /doctor\.check/);
});

test('an own-login-only runtime whose entry has no sign-in command needs signing in, with no fix here (Gemini CLI, as the real core sends it)', () => {
  // gemini.json: auth own_login only, no login command (RuntimeStatus.login null); found, not signed in
  const gemini = status({
    id: 'gemini', ready: false, login: null, auth: [{ mode: 'own_login', ready: false, account_label: null, services: [] }],
    checks: [row('found', 'pass'), row('version', 'warn', m('runtime.version_untested', { runtime: 'gemini', version: '0.31.0', tested: '—' })), row('sign_in', 'fail', m('runtime.not_signed_in', { runtime: 'gemini' }))],
  });
  assert.equal(rt.fixOf(gemini), null, 'no fix the app can run');
  assert.equal(rt.pillOf(gemini), 'signin', 'it needs signing in, never a model service it does not take');
  // with a sign-in command: its own sign-in; a runtime on the app's services alone: a model service (Claude Code under Q1 "no")
  assert.equal(rt.fixOf({ ...gemini, login: { providers: [] } }), 'signin');
  const cc = status({ ready: false, checks: [...PROBED.slice(0, 4), row('sign_in', 'fail', m('runtime.no_service', { runtime: 'claude-code' }))], auth: [{ mode: 'gateway', ready: false, account_label: null, services: [] }] });
  assert.deepEqual([rt.fixOf(cc), rt.pillOf(cc)], ['service', 'service']);
});

test('quietPill: outside the Agents list and detail an untested version reads as ready (D11, D30, §8.2; R4)', () => {
  const untested = pi({ checks: [row('found', 'pass'), row('version', 'warn', m('runtime.version_untested', { runtime: 'pi', version: '1.12.2', tested: '1.11.0' })), ...PROBED.slice(2)] });
  assert.equal(rt.pillOf(untested), 'untested', 'the Agents page notes it');
  assert.equal(rt.quietPill(untested), 'ready');
  // anything louder stays what it is
  for (const s of [status({ chosen: null, candidates: [] }), pi({ ready: false, checks: [row('found', 'pass'), row('version', 'fail', m('runtime.version_low', { runtime: 'pi', version: '1.0.0', min: '1.1.0' }))] })]) {
    assert.equal(rt.quietPill(s), rt.pillOf(s));
  }
  // the picker, the status bar and the first-run card's fix rows say it quietly; the list and the detail say it
  const home = src('src/views/Home.tsx'), agents = src('src/views/Agents.tsx');
  assert.match(home, /const pill = quietPill\(r\.s\);/);
  assert.doesNotMatch(home, /pillOf\(/);
  assert.match(agents, /<PillTag pill=\{quietPill\(s\)\} \/>/);
  assert.match(agents, /const pill = quietPill\(d\);/);
  assert.match(agents, /<PillTag pill=\{r\.pill\} \/>/);
  assert.match(agents, /<PillTag pill=\{pillOf\(s\)\} \/>\n\s*\{isDefault/);
});

test('an own sign-in\'s models, named a few at a time, and one name for an own model wherever it is named (§8.4; R16)', () => {
  const models = Array.from({ length: 31 }, (_, i) => ({ id: `opencode/m${i}`, name: i % 2 ? `OpenCode / M${i}` : null }));
  assert.deepEqual(rt.modelsLine(models), { n: 31, named: ['opencode/m0', 'OpenCode / M1', 'opencode/m2', 'OpenCode / M3'], more: 31 - rt.MODELS_NAMED });
  assert.deepEqual(rt.modelsLine(models.slice(0, 2)), { n: 2, named: ['opencode/m0', 'OpenCode / M1'], more: 0 });
  for (const l of LOCALES) {
    const i = makeI18n(l.id);
    const line = i.t('agents.signin.models', { n: 31, models: i.fmt.list(['A', 'B', 'C', 'D']), more: 27 });
    assert.match(line, /27/);
    assert.doesNotMatch(i.t('agents.signin.models', { n: 2, models: i.fmt.list(['A', 'B']), more: 0 }), /0/);
  }
  // one name: the probe's, else the id; the header, the dock and the session line take it from the same namer
  const list = [pi({ models: [{ id: 'checkown/fake-pro', name: 'Fake Pro' }, { id: 'x/y', name: null }] })];
  assert.equal(rt.ownModelName(list, 'pi', 'checkown/fake-pro'), 'Fake Pro');
  assert.equal(rt.ownModelName(list, 'pi', 'x/y'), 'x/y');
  assert.equal(rt.ownModelName(null, 'pi', 'checkown/fake-pro'), 'checkown/fake-pro');
  const task = src('src/views/Task.tsx'), home = src('src/views/Home.tsx');
  // an own sign-in's model is named by the task's runtime, never by its provider, which the core writes `pi` or `pi:anthropic`
  // (runtime-spec §8.3 step 3, core-4): both forms name the same models
  assert.match(task, /if \(task\.auth !== 'own_login'\) return \{ name: modelNamer\(task\.provider\) \};\n\s+const id = task\.runtime \?\? UNNAMED_RUNTIME;\n\s+return \{ name: \(m\) => ownModelName\(runtimes, id, m\) \};/);
  // read once by the task view (its header), handed down to the session lines, the control notes and the dock
  assert.equal([...task.matchAll(/taskModels\(task, runtimes\)/g)].length, 1);
  assert.equal([...task.matchAll(/useContext\(TaskModels\)/g)].length, 2, 'the conversation\'s items and the dock');
  assert.match(task, /controlNotes\(it\.before, it\.after, task\.provider \?\? 'anthropic', modelName\)/);
  // and the dock offers an own sign-in's own models to switch to, as the task's record lists them (ControlState.models, core-4)
  assert.match(task, /models=\{task\.auth === 'own_login' \? c\.models : provider\?\.models\.length \? provider\.models : \[c\.model\]\}/);
  assert.doesNotMatch(task, /\bown\.length\b|own: runtimes/);
  assert.match(home, /const ownName = ownModelId && rt \? reveal\(ownModelName\(runtimes, rt\.id, ownModelId\)\)\[0\] : null;/);
  // a plan sign-in: no dollar limit is sent, its box is greyed with the reason, the turn limit stays (§7.4)
  assert.match(home, /const limit = onPlan \|\| \(ownLogin && capOff\) \? null : budget;/);
  assert.match(home, /disabled=\{onPlan\} aria-describedby=\{onPlan \? planWhyId : undefined\}/);
  assert.match(home, /\{onPlan && rt && <p id=\{planWhyId\} className="rt-limit-why">\{named\(\{ code: 'runtime\.limit_on_plan', args: \{ runtime: rt\.id \} \}\)\}<\/p>\}/);
});

test('the ACP catalogue pane: its kinds in words, the filter, loading, empty, and what an added agent is (§4.1, §8.6; R8)', () => {
  for (const k of ['npx', 'uvx', 'binary']) {
    assert.deepEqual(rt.acpKindLabel(k), { k: `agents.more_acp.kind.${k}` });
    for (const l of LOCALES) assert.ok(CATALOGS[l.id].has(`agents.more_acp.kind.${k}`), `${l.id} ${k}`);
  }
  assert.deepEqual(rt.acpKindLabel('wasm'), { data: 'wasm' }, 'a kind the window does not know, as written');
  const list = [{ id: 'qwen-code', name: 'Qwen Code' }, { id: 'kimi-cli', name: 'Kimi CLI (Legacy)' }, { id: 'stakpak', name: 'Stakpak' }];
  assert.deepEqual(rt.acpRows(list, '').map((a) => a.id), ['qwen-code', 'kimi-cli', 'stakpak']);
  assert.deepEqual(rt.acpRows(list, 'KIMI').map((a) => a.id), ['kimi-cli']);
  assert.deepEqual(rt.acpRows(list, 'qwen-').map((a) => a.id), ['qwen-code'], 'by its id too');
  assert.deepEqual(rt.acpRows(list, 'zzz'), []);
  for (const k of ['agents.more_acp.loading', 'agents.more_acp.empty', 'agents.more_acp.filter', 'agents.more_acp.none', 'agents.more_acp.untested']) {
    for (const l of LOCALES) assert.ok(CATALOGS[l.id].has(k), `${l.id} ${k}`);
  }
  const agents = src('src/views/Agents.tsx');
  const pane = agents.slice(agents.indexOf('export function AcpPane('), agents.indexOf('// ------------------------------------------------------------------------------------ the sheet'));
  assert.match(pane, /\{list == null \? \(\s*<p className="rt-acp-state" role="status"><span className="spin sm" aria-hidden="true" \/>\{t\('agents\.more_acp\.loading'\)\}<\/p>/);
  assert.match(pane, /: list\.length === 0 \? \(\s*<p className="rt-acp-state" role="status"><CircleCheck size=\{15\} aria-hidden="true" \/>\{t\('agents\.more_acp\.empty'\)\}<\/p>/);
  // the core sends every tile's monogram (lib.rs AcpAgent.glyph, R8): each is drawn, no tile without one
  assert.match(pane, /<li key=\{a\.id\} style=\{\{ '--rh': a\.glyph\.hue \} as CSSProperties\}>/);
  assert.match(pane, /\n\s+<RuntimeGlyph glyph=\{a\.glyph\} size=\{30\} \/>\n/);
  assert.doesNotMatch(pane, /a\.glyph &&|a\.glyph \?/);
  assert.match(src('src/api.ts'), /export type AcpAgent = \{ id: string; name: string; distribution: string; website: string \| null; glyph: Glyph \};/);
  assert.match(src('crates/ade-core/src/lib.rs'), /pub struct AcpAgent \{[^}]*\n {4}pub glyph: runtimes::Glyph,\n\}/);
  assert.match(pane, /<span className="rt-acp-kind">\{text\(acpKindLabel\(a\.distribution\)\)\}<\/span>/);
  assert.doesNotMatch(pane, /\(list \?\? \[\]\)\.map/, 'no list drawn as if it were empty while it loads');
  // a name of any length takes two lines at most, so one long name cannot stretch its row of tiles (the gallery's hostile one)
  assert.match(src('src/runtimes.css'), /\.rt-acp-name \{[^}]*-webkit-line-clamp: 2; overflow: hidden; \}/);
  // an install method's publisher the entry left empty is not drawn (Goose's link method, as the core sends it)
  assert.match(agents, /\{text\(regLabel\(m\.publisher, locale\)\) && <><dt>\{t\('install\.facts\.publisher'\)\}<\/dt>/);
});

test('install needs say a program without a version when its entry names none (an agent added from the ACP catalogue: Node or uv; every built-in entry names one)', () => {
  const m = (needs) => ({ kind: 'command', changes: [], needs, auto_updates: null, interactive: false });
  assert.deepEqual(rt.installFacts(m([{ name: 'node', min: '' }])).needs, [{ k: 'install.need.node', p: { version: '' } }]);
  for (const l of LOCALES) {
    const i = makeI18n(l.id);
    assert.equal(i.t('install.need.node', { version: '' }), 'Node.js', l.id);
    assert.match(i.t('install.need.node', { version: '22.19' }), /^Node\.js 22\.19 /);
    assert.equal(i.t('install.need.generic', { name: 'uv', version: '' }), 'uv', l.id);
    assert.match(i.t('install.need.windows', { version: '11 24H2' }), /^Windows 11 24H2 /);
  }
});

// ------------------------------------------------------------------------------------------- the fix stage (window-2)

test('the install plans the mock serves are the core\'s, made from the shipped entries (runtimes.rs plan_method; core-4: OpenCode\'s Node 14.14, Codex\'s 20, Goose\'s publisher)', async () => {
  const { installMethods, METHOD_LABELS, LINK_LABEL } = await import('../src/dev/core-rules.ts');
  const HOME = 'C:\\Users\\dev';
  const vars = { USERPROFILE: HOME, LOCALAPPDATA: `${HOME}\\AppData\\Local` };
  const plan = (id) => installMethods(entryOf(id).agent, vars, (c) => `sha:${c}`);
  const npm = (id) => plan(id).find((x) => x.id === 'npm');
  assert.deepEqual(npm('opencode').needs, [{ name: 'node', min: '14.14' }]);
  assert.deepEqual(npm('codex').needs, [{ name: 'node', min: '20' }]);
  assert.deepEqual(npm('gemini').needs, [{ name: 'node', min: '20' }, { name: 'windows', min: '11 24H2' }]);
  assert.deepEqual(plan('goose'), [{ kind: 'link', label: { key: LINK_LABEL }, link: 'https://github.com/block/goose', id: 'repository', docs: 'https://github.com/block/goose', publisher: { data: 'Block' } }]);
  // a link that names no publisher or docs takes the entry's first publisher and its docs
  assert.deepEqual(plan('opencode').find((x) => x.kind === 'link'), { kind: 'link', label: { key: LINK_LABEL }, link: 'https://opencode.ai/docs/', id: 'zip', docs: entryOf('opencode').agent.docs, publisher: { data: 'OpenCode' } });
  // a command: its label by its id, its changes with the user's folders filled in, its source, its hash
  const native = plan('claude-code')[0], installer = plan('pi')[0];
  assert.deepEqual([native.label, native.shell, native.source, native.sha256, native.changes, native.auto_updates, native.interactive],
    [{ key: METHOD_LABELS.native }, 'powershell', 'https://claude.ai/install.ps1', 'sha:irm https://claude.ai/install.ps1 | iex', [{ kind: 'folder', path: `${HOME}\\.local` }], true, false]);
  assert.deepEqual(installer.changes, [{ kind: 'path_user' }, { kind: 'folder', path: `${HOME}\\.pi\\agent` }, { kind: 'folder', path: `${HOME}\\AppData\\Local\\pi-node` }]);
  assert.equal(plan('gemini')[0].auto_updates, null, 'the entry says nothing of updates');
  // a variable this machine does not have skips the method, as its command would
  assert.deepEqual(installMethods({ docs: 'https://x.example', install: [{ id: 'a', shell: 'cmd', command: 'run %NOPE%\\x' }] }, vars, String), []);
  // every built-in entry's need names a version now: a need without one comes only from the ACP catalogue's npx and uvx agents
  for (const id of ENTRY_IDS) for (const m of plan(id)) if (m.kind === 'command') for (const n of m.needs) assert.notEqual(n.min, '', `${id} ${m.id} ${n.name}`);
  // the mock serves these, and its own copy of the plans is gone
  const mock = src('src/dev/mock.ts');
  assert.match(mock, /const INSTALL_PLANS: Record<string, InstallMethod\[\]> = Object\.fromEntries\(Object\.values\(ENTRIES\)\.map\(\(e\) => \[e\.id, installMethods\(e\.agent, SYS_VARS, fakeSha\)\]\)\);/);
  assert.doesNotMatch(mock, /needs: \[\{ name: 'node', min: '' \}\]|publisher: \{ data: '' \}/);
});

test('a range every version meets says nothing: the core sends none, and the mock\'s statuses neither (runtimes.rs admits_every_version, core-4)', async () => {
  const { admitsEveryVersion } = await import('../src/dev/core-rules.ts');
  for (const r of ['>=0.0.0', '>= 0.0.0', '>=0', '>=0.0', '>=0.0.0, >=0']) assert.equal(admitsEveryVersion(r), true, r);
  for (const r of ['>=0.0.1', '>=1.1.0, <2.0.0', '>=0.0.0, <1.0.0', '<1.0.0', '>=0.0.0-rc.1', '']) assert.equal(admitsEveryVersion(r), false, r);
  for (const id of ['gemini', 'codex', 'goose']) assert.equal(admitsEveryVersion(entryOf(id).agent.compat.range), true, id);
  for (const id of ['claude-code', 'pi', 'opencode']) assert.equal(admitsEveryVersion(entryOf(id).agent.compat.range), false, id);
  assert.match(src('src/dev/mock.ts'), /compat: \{ range: e\.agent\.compat\.range != null && !admitsEveryVersion\(e\.agent\.compat\.range\) \? e\.agent\.compat\.range : null,/);
  // the header's facts then say no range for such an entry
  assert.deepEqual(rt.versionFacts(missing(status({ id: 'gemini', compat: { range: null, tested: [] } })), (xs) => xs.join(', ')), []);
});

test('C6: a control the runtime takes only at the start is held in the dock once the task runs, with why; the mock refuses it as the core does', () => {
  const caps = (o) => rt.capsView({ effort: { levels: ['low', 'high'] }, fast: { supported: true }, ...o });
  assert.deepEqual(caps({}).startOnly, []);
  assert.deepEqual(caps({ effort: { levels: ['low', 'high'], start_only: true } }).startOnly, ['effort']);
  assert.deepEqual(caps({ effort: { levels: ['low'], start_only: true }, thinking: { off: true, start_only: true }, fast: { supported: true, start_only: true } }).startOnly, ['effort', 'thinking', 'fast']);
  assert.deepEqual(caps({ effort: { levels: ['low'], start_only: false } }).startOnly, [], 'only a true says so');
  assert.deepEqual(rt.TODAY_CONTROLS.startOnly, []);
  assert.deepEqual(rt.START_ONLY_OPS, ['effort', 'thinking', 'fast'], 'caps.rs START_ONLY');
  assert.match(src('crates/ade-core/src/caps.rs'), /pub const START_ONLY: &\[\(&str, &str\)\] = &\[\("effort", "effort\.start_only"\), \("thinking", "thinking\.start_only"\), \("fast", "fast\.start_only"\)\];/);
  // OpenCode 2.6.7 declares its effort so
  assert.deepEqual(rt.capsView(entryCaps(entryOf('opencode'))).startOnly, ['effort']);
  assert.deepEqual(rt.capsView(entryCaps(entryOf('pi'))).startOnly, []);
  // the reason, naming the runtime, in both languages
  for (const l of LOCALES) {
    const i = makeI18n(l.id);
    for (const k of Object.values(rt.START_ONLY_KEYS)) assert.match(i.t(k, { runtime: 'OpenCode' }), /^OpenCode /, `${l.id} ${k}`);
  }
  assert.equal(makeI18n('en').t('ctl.effort.start_only', { runtime: 'OpenCode' }), 'OpenCode takes the effort only when a task starts; it stays as the task started');
  // the dock: the effort control and the fast switch wait on it as on a lock (aria-disabled, the tooltip says why)
  const ctl = src('src/views/Controls.tsx');
  assert.match(ctl, /const startOnly = \(op: keyof typeof START_ONLY_KEYS\) => \(v\.startOnly\.includes\(op\) \? t\(START_ONLY_KEYS\[op\], \{ runtime: p\.runtimeName \?\? '' \}\) : null\);/);
  assert.match(ctl, /const effortWhy = waits\('effort'\) \?\? \(thinkingOff \? offStart : null\) \?\? startOnly\('effort'\);/);
  assert.match(ctl, /const fastWait = waits\('fast'\) \?\? startOnly\('fast'\);/);
  // the mock refuses such a change once the task runs (taskctl.rs ctl_task: task.ctl.not_offered)
  assert.match(src('src/dev/mock.ts'), /const startOnly = START_ONLY_OPS\.some\(\(op\) => op === o\.op && r\.caps\[op\]\?\.start_only === true\);\n\s+if \(!o\.offered\(r\.caps\) \|\| startOnly\) throw \{ code: 'task\.ctl\.not_offered'/);
});

test('R1: a host the proxy refused an own sign-in can be allowed from its notice, where the runtime\'s entry is the user\'s own; a built-in one offers nothing', () => {
  const refused = m(rt.HOST_REFUSED, { runtime: 'acme', host: 'api.vendor.example' });
  const list = [{ id: 'acme', user_entry: true }, { id: 'pi', user_entry: false }];
  assert.deepEqual(rt.hostToAllow(refused, list), { runtime: 'acme', host: 'api.vendor.example' });
  assert.equal(rt.hostToAllow(m(rt.HOST_REFUSED, { runtime: 'pi', host: 'api.vendor.example' }), list), null, 'a built-in entry: the core writes none');
  assert.equal(rt.hostToAllow(refused, null), null, 'the list not read yet');
  assert.equal(rt.hostToAllow(m('runtime.coverage_violation', { runtime: 'acme', class: 'write' }), list), null, 'another notice');
  assert.equal(rt.HOST_REFUSED, 'runtime.host_refused');
  assert.deepEqual(JSON.parse(src('crates/ade-core/messages.json')).core['runtime.host_refused'].args, { runtime: 'str', host: 'str' });
  // the words: the core's notice, the button, what it does, what it did; the runtime named, the host as data
  for (const l of LOCALES) {
    const i = makeI18n(l.id);
    assert.ok(i.t('task.host.allow'), l.id);
    assert.match(i.t('task.host.allow.tip', { host: 'api.vendor.example', runtime: 'Acme' }), /api\.vendor\.example.*Acme|Acme.*api\.vendor\.example/);
    assert.match(i.t('task.host.allowed', { runtime: 'Acme' }), /Acme/);
  }
  // the notice in the conversation: the action only where hostToAllow offers it; the core's command, its refusal said
  const task = src('src/views/Task.tsx'), ctl = src('src/views/Controls.tsx');
  assert.match(task, /const allow = hostToAllow\(it\.msg, runtimes\);\n\s+if \(allow\) return <HostAllow msg=\{it\.msg\} allow=\{allow\} onError=\{onError\} \/>;/);
  assert.match(task, /api\.addOwnLoginHost\(allow\.runtime, allow\.host\)\.then\(\(\) => setState\('done'\)\)\.catch\(\(e\) => \{ setState\('offer'\); onError\(err\(e\)\); \}\);/);
  assert.match(ctl, /data-act="allow-host" disabled=\{state === 'busy'\}/);
  assert.match(src('src/api.ts'), /addOwnLoginHost: \(runtime: string, host: string\) => invoke<RuntimeStatus>\('add_own_login_host', \{ runtime, host \}\),/);
  assert.match(src('src-tauri/src/main.rs'), /fn add_own_login_host\(app: State<'_, App>, runtime: String, host: String\) -> Result<RuntimeStatus, Msg>/);
  // the mock writes a user entry only, as the core does
  assert.match(src('src/dev/mock.ts'), /const s = rts\.find\(\(x\) => x\.id === p\.runtime && x\.user_entry\);\n\s+if \(!s\) throw \{ code: 'runtime\.not_found'/);
});

test('R12: an ACP agent\'s card carries the call\'s hints, as the core\'s permission event does; the raw fold reads them from there', () => {
  // the core puts them on the event, cut as the input is (lib.rs UiEvent::Permission.hints)
  assert.match(src('crates/ade-core/src/lib.rs'), /Permission \{[^}]*\bhints: Option<Value>,/);
  assert.match(src('src/views/Approval.tsx'), /rawCall\(p\.tool, p\.input, p\.map, p\.hints\)/);
  // the mock's cards of a runtime's own tools and of the card= hooks carry them as the call does, never dropped
  const mock = src('src/dev/mock.ts');
  assert.match(mock, /const \{ tool, input, hints, \.\.\.c \} = ownCall\(e\.task_id, e\.tool, e\.input\);\n\s+callActs\.set\(e\.request_id, c\);\n\s+return \{ \.\.\.e, tool, input, \.\.\.\(hints \? \{ hints \} : \{\}\), \.\.\.c \};/);
  assert.match(mock, /kind: 'permission', task_id: id, request_id: `req-\$\{cid\}-\$\{id\.slice\(-6\)\}`, tool_use_id: cid, tool, input, reason, paths: \[\], diff: null, truncated: false, \.\.\.\(hints \? \{ hints \} : \{\}\),/);
  assert.doesNotMatch(mock, /hints: _h/);
});
