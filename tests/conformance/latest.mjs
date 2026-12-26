// The conformance kit over a set of runtime versions, and what its reports say about the registry (docs/runtime-spec.md
// §9.2's last paragraph, §9.3, §9.4, §5.1 "Version coupling", §11.7; MR.9).
//
//   node tests/conformance/latest.mjs --pins --scratch <empty dir> [--program <id>=<program>]... [--scenario <id>,...]
//        [--headless <ade-headless.exe>]
//   node tests/conformance/latest.mjs --plan [--runtime <id>,...]
//   node tests/conformance/latest.mjs --ok [--runtime <id>,...] [--scratch <dir>] [--keep] [--retest] [--headless <exe>]
//   node tests/conformance/latest.mjs --self-test
//
// --pins (what tests/conformance/run-all.ps1 runs in every baseline): the kit on every test pin. A runtime is the kit's
//   when it has a built-in entry and a kit profile; its pins are found under PIN_ROOTS by its entry's own detect rules,
//   or given with --program; the kit's own entries (KIT_ENTRIES) run too. Each runs in every auth mode its entry offers
//   that the kit can run (own login needs the profile's recipe). Then one judgment of all the reports, by version.
// --plan: reads each kit runtime's npm tags (a read of the npm registry) and says what --ok would install. Installs nothing.
// --ok: run by hand or scheduled, each time with the owner's OK (§9.4 item 3): installs each kit runtime's newest
//   release, and Claude Code's `stable` tag, with npm into a temporary folder (never globally, never on PATH), runs the
//   kit on each, judges the reports and proposes what the registry may take from them: `tested` lines, notes on `range`,
//   and Claude Code's SDK pin. It changes no file of the project. The installs are removed at the end unless --keep.
// --self-test: the plan, the install commands, the judgment and the proposals on fixtures; no network, no install, no
//   runtime started.
//
// Writes <scratch>/kit.json and kit.md (--pins) or latest.json and latest.md (--ok).
// Exit code: 0; 1 when --pins finds a baseline problem (`baselineProblems`), when --ok saw an install or a run fail, or
// when the self-test fails; 2 for a usage error.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { LEVEL_ORDER, meets } from './run.mjs';

const SELF = fileURLToPath(import.meta.url);
const CONF = path.dirname(SELF);
const ROOT = path.resolve(CONF, '..', '..');
const RUNTIMES = path.join(ROOT, 'crates', 'ade-core', 'runtimes');
const PROFILES = path.join(CONF, 'profiles');
const SCENARIOS = path.join(CONF, 'scenarios');
const HEADLESS = path.join(ROOT, 'target', 'debug', 'ade-headless.exe');

/** The npm tags whose versions --ok installs, per runtime: each runtime's newest release, and for Claude Code also the
 *  `stable` tag, which native installs on the stable channel run (§9.4 item 3, W32). */
export const CHANNELS = { '*': ['latest'], 'claude-code': ['latest', 'stable'] };
/** Claude Code's Agent SDK, pinned in its adapter (§5.1): the package, and the field of its package.json that names the
 *  Claude Code version a release bundles (F10). */
export const CLAUDE_SDK = { runtime: 'claude-code', adapter: path.join(ROOT, 'adapters', 'claude-code'), package: '@anthropic-ai/claude-agent-sdk', bundles: 'claudeCodeVersion' };
/** From this major version npm skips a package's install scripts unless it is told to run them (W31). */
export const NPM_ALLOW_SCRIPTS_FROM = 12;
/** Where the test pins live (§11.7): `tests/runtimes/<id>/<version>/`, and the folder beside the project where the owner
 *  installed pi and OpenCode (`test-runtimes/<id>/`, an npm prefix; docs/runtime-notes.md MR.0). */
export const PIN_ROOTS = [path.join(ROOT, 'tests', 'runtimes'), path.join(ROOT, '..', 'test-runtimes')];
/** Entries of the kit's own, run beside the pins: the scripted ACP agent that holds the generic ACP adapter (MR.8), on its
 *  own entry and map as an integrator writes them (`entry`), and added from the ACP catalogue (`catalogue`: the entry the
 *  Agents page writes for one of its agents, from the core's template, so the generic path is the kit's too, R2).
 *  `leave_out`: the scenarios a run of it does not take, each with why; its report names none of them. */
export const KIT_ENTRIES = [
  { entry: path.join(CONF, 'fake-acp', 'entry.json') },
  {
    catalogue: path.join(CONF, 'fake-acp', 'catalogue.json'),
    leave_out: { 'contract.tools': "the generic map classes a call by the ACP kind it carries, not by its tool's name, so every tool the agent offers is no rule's by construction (and each of its calls asks: its keys are unknown)" },
  },
];
/** §9.2's scenarios, in its table's order. */
export const SPEC_SCENARIOS = [
  'handshake', 'probe.spends_nothing', 'gate.deny_never_runs', 'gate.allow_runs', 'gate.defer_then_ask', 'gate.cancel_pending',
  'gate.coverage', 'gate.restrictions', 'gate.unmapped_is_other', 'app_tool.roundtrip', 'app_tool.slow', 'question.native',
  'question.app_tool', 'question.elicitation', 'question.absent', 'usage.reported', 'interrupt.streaming', 'interrupt.in_tool',
  'turn_end.reasons', 'settle.native', 'settle.absent', 'controls.model_switch', 'controls.effort', 'controls.fast',
  'controls.workflows', 'context.report', 'background.stop', 'isolation.parts', 'tree.unchanged', 'cwd.follows',
  'sub_agent.identity', 'protocol.tolerance', 'protocol.pairing', 'contract.tools',
];
/** Declared capabilities the kit cannot show yet on a runtime, by the scenario that would show them, each with the
 *  reason. The baseline (--pins) lets them stay unshown and fails the day one is shown, so the line goes when its reason
 *  does. A version they leave incomplete is still not proposed for `tested` (§9.3). */
export const NOT_SHOWN_YET = {};
export const LIMITS = {
  /** One npm command (a view, or one version's install). */
  NPM_MS: 15 * 60_000,
  /** SDK releases asked for the Claude Code version they bundle, newest first. */
  SDK_LOOKUPS: 40,
  /** A run's last output lines kept for its verdict when it wrote no report. */
  TAIL_LINES: 12,
};

const USAGE = `usage: node tests/conformance/latest.mjs --pins --scratch <dir> [--program <id>=<program>]... [--scenario <id>,...] [--headless <exe>]
       node tests/conformance/latest.mjs --plan [--runtime <id>,...]
       node tests/conformance/latest.mjs --ok [--runtime <id>,...] [--scratch <dir>] [--keep] [--retest] [--headless <exe>]
       node tests/conformance/latest.mjs --self-test`;
const MODES = ['pins', 'plan', 'ok', 'self-test'];

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const exists = (p) => fs.existsSync(p);
const day = (iso) => iso.slice(0, 10);
const posix = (p) => p.replaceAll('\\', '/');

export function parseArgs(argv) {
  const a = { programs: {}, keep: false, retest: false, scenarios: null, runtimes: null };
  const modes = [];
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => {
      if (i + 1 >= argv.length) throw new Error(`${k} needs a value`);
      return argv[++i];
    };
    if (MODES.includes(k.slice(2)) && k.startsWith('--')) modes.push(k.slice(2));
    else if (k === '--scratch') a.scratch = path.resolve(v());
    else if (k === '--program') {
      const [id, ...rest] = v().split('=');
      if (!id || !rest.length) throw new Error('--program is <id>=<program>');
      a.programs[id] = rest.join('=');
    } else if (k === '--scenario') a.scenarios = v().split(',').filter(Boolean);
    else if (k === '--runtime') a.runtimes = v().split(',').filter(Boolean);
    else if (k === '--headless') a.headless = path.resolve(v());
    else if (k === '--keep') a.keep = true;
    else if (k === '--retest') a.retest = true;
    else throw new Error(`unknown argument ${k}`);
  }
  if (modes.length !== 1) throw new Error(`give one of ${MODES.map((m) => `--${m}`).join(', ')}`);
  a.mode = modes[0];
  if (a.mode === 'pins' && !a.scratch) throw new Error('--pins needs --scratch');
  return a;
}

// ---- The registry and the kit, as data ----

/** A built-in entry (crates/ade-core/runtimes/<id>.json). */
export const builtin = (id) => readJson(path.join(RUNTIMES, `${id}.json`));
/** The runtimes the kit runs: the built-in entries it has a profile for (tests/conformance/profiles/<id>.json). */
export const kitRuntimes = () => fs.readdirSync(PROFILES).map((f) => f.replace(/\.json$/, '')).filter((id) => exists(path.join(RUNTIMES, `${id}.json`))).sort();
/** The kit's scenarios by id (tests/conformance/scenarios/*.json): §9.2's, each in a file of its own (the self-test holds
 *  them to SPEC_SCENARIOS). */
export const scenarioFiles = () => new Map(fs.readdirSync(SCENARIOS).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(SCENARIOS, f))).map((s) => [s.id, s]));
/** The auth modes the kit runs an entry in: those it offers, own login only where the profile has a recipe for it. */
export const kitModes = (entry, profile) => entry.auth.modes.filter((m) => m !== 'own_login' || profile.own_login);

/** The npm package an entry's detect rules name first (an `npm` or `npm_bin` rule, §11.1), else null. */
export function npmPackage(entry) {
  const r = entry.agent.detect.find((x) => x.npm || x.npm_bin);
  return r ? (r.npm ?? r.npm_bin).package : null;
}

/** The program an install folder holds, by the entry's own detect rules (§11.1): in an npm prefix, an `npm` rule's entry
 *  file or an `npm_bin` rule's bin from the package's package.json; else a program file named as an `npm_bin` or
 *  `on_path` rule names the program (`<name>.exe`, the layout of tests/runtimes/claude-code/<version>/). Null when none. */
export function programIn(dir, entry) {
  for (const r of entry.agent.detect.filter((x) => x.npm || x.npm_bin)) {
    const pkg = path.join(dir, 'node_modules', ...(r.npm ?? r.npm_bin).package.split('/'));
    if (!exists(path.join(pkg, 'package.json'))) continue;
    const bin = r.npm ? null : readJson(path.join(pkg, 'package.json')).bin;
    const rel = r.npm ? r.npm.entry : typeof bin === 'string' ? bin : bin?.[r.npm_bin.bin];
    if (rel && exists(path.join(pkg, rel))) return path.join(pkg, rel);
  }
  const names = entry.agent.detect.map((x) => x.npm_bin?.bin ?? x.on_path).filter(Boolean);
  return names.map((n) => path.join(dir, `${n}.exe`)).find(exists) ?? null;
}

/** The test pins (§11.7) of each kit runtime, or the program --program gives for it: under each of PIN_ROOTS, `<id>/`
 *  when it is an npm prefix, else each `<id>/<version>/`. Then the kit's own entries. A runtime with no pin is said,
 *  not skipped. */
export function pinPrograms(given = {}) {
  const ids = kitRuntimes();
  const stray = Object.keys(given).filter((id) => !ids.includes(id));
  if (stray.length) throw new Error(`--program names no runtime of the kit: ${stray} (the kit's: ${ids})`);
  const programs = [];
  const missing = [];
  for (const id of ids) {
    if (given[id]) {
      programs.push({ id, program: path.resolve(given[id]) });
      continue;
    }
    const entry = builtin(id);
    const dirs = PIN_ROOTS.map((r) => path.join(r, id)).filter(exists).flatMap((d) => (exists(path.join(d, 'node_modules'))
      ? [d] : fs.readdirSync(d).map((v) => path.join(d, v)).filter((v) => fs.statSync(v).isDirectory())));
    const found = dirs.map((d) => programIn(d, entry)).filter(Boolean);
    if (!found.length) missing.push(`${id}: no pin under ${PIN_ROOTS.join(' or ')}`);
    programs.push(...found.map((program) => ({ id, program })));
  }
  const own = KIT_ENTRIES.map((k) => ({ id: readJson(k.entry ?? k.catalogue).id, entryFile: k.entry ?? null, catalogueFile: k.catalogue ?? null, leaveOut: k.leave_out ?? {} }));
  return { programs: [...programs, ...own], missing };
}

// ---- Running the kit ----

/** A child process whose output lines are shown indented; resolves with its exit code and its last lines. */
function child(cmd, args, env) {
  return new Promise((resolve) => {
    const c = spawn(cmd, args, { env, windowsHide: true });
    const tail = [];
    const show = (line) => {
      console.log(`  ${line}`);
      tail.push(line);
      if (tail.length > LIMITS.TAIL_LINES) tail.shift();
    };
    readline.createInterface({ input: c.stdout }).on('line', show);
    readline.createInterface({ input: c.stderr }).on('line', show);
    c.on('close', (code) => resolve({ code, tail }));
  });
}

/** The core's view of a run's program, read back from the run's data folder without a probe (`ade-headless runtimes
 *  --json`): the doctor's `version` row (pass: tested; warn: untested; fail: outside the entry's `range`). */
function versionRow(headless, data, id) {
  const r = spawnSync(headless, ['runtimes', '--json', '--data', data], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ADE_DATA_DIR: data } });
  const line = r.stdout.split('\n').filter((l) => l.includes('"headless":"runtimes"')).at(-1);
  const st = line ? JSON.parse(line).statuses.find((s) => s.id === id) : null;
  return st?.checks.find((c) => c.id === 'version') ?? null;
}

/** The kit (run.mjs, a child process each) on each program in each of its modes, one run after another. A run's data
 *  folder names the program as the user's choice (settings.json `runtime_paths`), so the core finds it as it finds a
 *  program the user picked; an entry of the kit's own goes in with --entry. */
export async function runKit(programs, { scratch, headless = HEADLESS, scenarios = null }) {
  const runs = [];
  for (const p of programs) {
    const entry = p.entryFile ? readJson(p.entryFile) : p.catalogueFile ? catalogueEntry(headless, p.catalogueFile) : builtin(p.id);
    const profile = readJson(path.join(PROFILES, `${entry.id}.json`));
    for (const auth of kitModes(entry, profile)) {
      const tag = `${String(runs.length + 1).padStart(2, '0')}-${entry.id}-${auth}`;
      const data = path.join(scratch, `data-${tag}`);
      const out = path.join(scratch, `kit-${tag}`);
      fs.mkdirSync(data, { recursive: true });
      if (p.program) fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ runtime_paths: { [entry.id]: p.program } }));
      const which = p.entryFile ? ['--entry', p.entryFile] : p.catalogueFile ? ['--catalogue', p.catalogueFile] : ['--runtime', entry.id];
      const left = Object.keys(p.leaveOut ?? {});
      const chosen = left.length ? (scenarios ?? [...scenarioFiles().keys()]).filter((id) => !left.includes(id)) : scenarios;
      const args = [path.join(CONF, 'run.mjs'), ...which, '--auth', auth, '--data', data, '--out', out, '--headless', headless, ...(chosen ? ['--scenario', chosen.join(',')] : [])];
      console.log(`kit ${tag}${p.program ? `  ${p.program}` : ''}`);
      const { code, tail } = await child(process.execPath, args, { ...process.env, ADE_DATA_DIR: data });
      const file = path.join(out, 'report.json');
      const report = exists(file) ? readJson(file) : null;
      runs.push({ tag, id: entry.id, auth, entry, profile, kitOwn: !!(p.entryFile || p.catalogueFile), leftOut: p.leaveOut ?? {}, program: p.program ?? null, out, exit: code, tail, report, doctor: report ? versionRow(headless, data, entry.id) : null });
    }
  }
  return runs;
}

/** The entry the Agents page writes for an agent of the ACP catalogue (`ade-headless catalogue-entry`, R2). */
export function catalogueEntry(headless, file) {
  const r = spawnSync(headless, ['catalogue-entry', '--record', file], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`ade-headless catalogue-entry ${file}: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

// ---- The judgment ----

/** Per class, the weakest level any of the measurements has (LEVEL_ORDER, weakest first); null when there is none. */
export function mergeCoverage(list) {
  if (!list.length) return null;
  const out = {};
  for (const c of list) {
    for (const [cls, lvl] of Object.entries(c)) {
      if (out[cls] === undefined || LEVEL_ORDER.indexOf(lvl) < LEVEL_ORDER.indexOf(out[cls])) out[cls] = lvl;
    }
  }
  return out;
}

/** The classes a `tested` line records at a level above the one the kit measured now. */
export function weaker(recorded, measured) {
  if (!measured) return [];
  return Object.entries(measured).filter(([cls, lvl]) => {
    const want = recorded[cls] ?? recorded['*'];
    return LEVEL_ORDER.includes(want) && LEVEL_ORDER.includes(lvl) && LEVEL_ORDER.indexOf(lvl) < LEVEL_ORDER.indexOf(want);
  }).map(([cls, lvl]) => `${cls} tested ${recorded[cls] ?? recorded['*']}, measured ${lvl}`);
}

/** The verdict on each runtime version the runs saw (§9.2's last paragraph, §9.3):
 *  - passed: every run wrote its report, no scenario failed, and the tool map has no gap;
 *  - complete: every scenario whose needs the entry's declared capabilities meet in a run's auth mode passed in at least
 *    one of the version's runs. A declared capability whose scenario was absent, in every mode that needs it, leaves the
 *    version incomplete, which is not a pass; one mode may show what the other's session lacks (pi's model switch in
 *    own login). Not judged for a partial run (--scenario);
 *  - the coverage the kit measured, the weakest of the version's runs per class (what a `tested` line records), and,
 *    against the entry's `tested` line for that version, each class the line records above what the kit measured now.
 *  `known` (NOT_SHOWN_YET) names what may stay unshown (`excused`); one of them that is shown now is `stale`. */
export function judge(runs, { scenarios, known = NOT_SHOWN_YET, partial = false }) {
  const groups = new Map();
  for (const r of runs) {
    const key = `${r.id} ${r.report?.version ?? '?'}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.values()].map((rs) => {
    const { id, entry, kitOwn } = rs[0];
    const version = rs[0].report?.version ?? null;
    const failed = rs.flatMap((r) => (r.report
      ? r.report.scenarios.filter((s) => s.outcome === 'fail').map((s) => `${s.id} (${r.auth})`)
      : [`no report (${r.auth}): ${r.tail.at(-1) ?? `exit ${r.exit}`}`]));
    const gaps = rs.filter((r) => r.report?.tool_map_gaps).map((r) => `${r.report.tool_map_gaps} (${r.auth})`);
    const outcomes = (want) => new Set(rs.flatMap((r) => (r.report?.scenarios ?? []).filter((s) => s.outcome === want).map((s) => s.id)));
    const shown = outcomes('pass');
    const failing = outcomes('fail');
    const needed = new Set(rs.flatMap((r) => (r.report?.scenarios ?? []).filter((s) => scenarios.has(s.id) && meets(scenarios.get(s.id).needs, entry.capabilities, r.auth, r.profile)).map((s) => s.id)));
    // A scenario that failed is a failure already; one that was absent wherever it was needed is not shown.
    const unshown = partial ? [] : [...needed].filter((s) => !shown.has(s) && !failing.has(s)).sort();
    const mine = known[id] ?? {};
    const coverage = mergeCoverage(rs.map((r) => r.report?.coverage).filter(Boolean));
    const tested = entry.agent.compat.tested.find((t) => t.version === version) ?? null;
    const limits = rs.map((r) => r.report?.app_tool_max_s).filter((x) => typeof x === 'number');
    return {
      id, version, modes: rs.map((r) => r.auth), kitOwn, partial,
      passed: failed.length === 0 && gaps.length === 0, failed, gaps,
      complete: partial ? null : unshown.length === 0,
      unshown: unshown.filter((s) => !mine[s]),
      excused: unshown.filter((s) => mine[s]).map((s) => ({ scenario: s, why: mine[s] })),
      stale: partial ? [] : Object.keys(mine).filter((s) => shown.has(s)),
      coverage, tested, weaker: tested && !partial ? weaker(tested.coverage, coverage) : [],
      doctor: rs.map((r) => r.doctor).find(Boolean) ?? null,
      at: rs.map((r) => r.report?.at).filter(Boolean).sort().at(-1) ?? null,
      app_tool_max_s: limits.length ? Math.min(...limits) : null,
    };
  });
}

/** What fails the baseline (--pins): a run without its report or a failed scenario, a tool-map gap, a declared
 *  capability no run showed that NOT_SHOWN_YET does not name, a NOT_SHOWN_YET line whose capability is shown now, and a
 *  `tested` line the kit no longer measures up to. */
export function baselineProblems(verdicts) {
  return verdicts.flatMap((v) => {
    const at = `${v.id} ${v.version ?? '?'}`;
    return [
      ...v.failed.map((x) => `${at}: failed ${x}`),
      ...v.gaps.map((x) => `${at}: tool-map gap ${x}`),
      ...v.unshown.map((x) => `${at}: declares what ${x} shows, and no run showed it`),
      ...v.stale.map((x) => `${at}: ${x} is shown now; take it out of NOT_SHOWN_YET`),
      ...v.weaker.map((x) => `${at}: ${x}`),
    ];
  });
}

/** What the reports support changing in the registry (§9.3: a one-line data change, reviewed like code), per runtime
 *  version, the kit's own entries left out:
 *  - add: a `tested` line, from a complete judgment with no failure and no gap;
 *  - held: passed but incomplete; the reasons, and the line it would add once they are gone;
 *  - refused: something failed;
 *  - tested: the entry's `tested` already names the version.
 *  `range` carries the doctor's words when the version is outside the entry's range (runtime.version_low or _high). */
export function proposals(verdicts) {
  return verdicts.filter((v) => !v.kitOwn && !v.partial && v.version).map((v) => {
    const file = posix(path.relative(ROOT, path.join(RUNTIMES, `${v.id}.json`)));
    const line = { version: v.version, kit: v.at ? day(v.at) : null, coverage: v.coverage ?? {}, app_tool_max_s: v.app_tool_max_s };
    const base = { id: v.id, version: v.version, file, range: v.doctor?.state === 'fail' ? v.doctor.msg : null };
    if (v.tested) return { ...base, kind: 'tested', detail: `compat.tested names it${v.tested.kit ? ` (kit ${v.tested.kit})` : ''}` };
    if (!v.passed) return { ...base, kind: 'refused', detail: [...v.failed, ...v.gaps].join('; ') };
    if (!v.complete) return { ...base, kind: 'held', detail: [...v.unshown.map((s) => `${s} not shown`), ...v.excused.map((x) => `${x.scenario} not shown yet: ${x.why}`)].join('; '), line };
    return { ...base, kind: 'add', line };
  });
}

/** Numeric dotted versions in order (no pre-release: those are left out where versions are listed). */
export function cmpVersion(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

/** The adapter's SDK pin and the Claude Code version that release bundles (adapters/claude-code). */
export function currentSdk() {
  const pin = readJson(path.join(CLAUDE_SDK.adapter, 'package.json')).dependencies[CLAUDE_SDK.package].replace(/^[\^~=]/, '');
  const installed = readJson(path.join(CLAUDE_SDK.adapter, 'node_modules', ...CLAUDE_SDK.package.split('/'), 'package.json'));
  return { pin, bundled: installed[CLAUDE_SDK.bundles] };
}

/** For Claude Code (§5.1, §9.4 item 3): the Agent SDK release that bundles the newest Claude Code version that passed the
 *  kit, when that version is newer than the one the adapter's pin bundles. Looked up on npm: the SDK's releases after the
 *  pin, newest first, each asked for its `claudeCodeVersion` (at most LIMITS.SDK_LOOKUPS). Bumping it is a data and
 *  lockfile change in adapters/claude-code, then MR.1's options inventory (the range's lower bound) and the kit. */
export function sdkProposal(io, verdicts, now = currentSdk()) {
  const cli = verdicts.filter((v) => v.id === CLAUDE_SDK.runtime && v.passed && v.version).map((v) => v.version).sort(cmpVersion).at(-1);
  if (!cli) return { kind: 'none', ...now, detail: 'no Claude Code version passed the kit' };
  if (cmpVersion(cli, now.bundled) <= 0) return { kind: 'kept', ...now, cli, detail: `the pin ${now.pin} bundles ${now.bundled}` };
  const after = (io.view([CLAUDE_SDK.package, 'versions']) ?? []).filter((v) => !v.includes('-') && cmpVersion(v, now.pin) > 0).sort(cmpVersion).reverse().slice(0, LIMITS.SDK_LOOKUPS);
  const sdk = after.find((v) => io.view([`${CLAUDE_SDK.package}@${v}`, CLAUDE_SDK.bundles]) === cli) ?? null;
  return sdk ? { kind: 'bump', ...now, cli, sdk } : { kind: 'none', ...now, cli, detail: `no release of ${CLAUDE_SDK.package} after ${now.pin} bundles ${cli} (${after.length} looked at)` };
}

// ---- The newest releases: plan and install ----

/** npm, as `node npm-cli.js` beside the Node running this script (a .cmd cannot be spawned without a shell, W25). */
export function realNpm() {
  const cli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const run = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', windowsHide: true, timeout: LIMITS.NPM_MS, maxBuffer: 64 * 1024 * 1024 });
  return {
    major: () => Number(run(['--version']).stdout.trim().split('.')[0]),
    view: (args) => {
      const r = run(['view', ...args, '--json']);
      if (r.status !== 0) throw new Error(`npm view ${args.join(' ')}: ${(r.stderr || r.error?.message || '').trim()}`);
      return r.stdout.trim() ? JSON.parse(r.stdout) : null;
    },
    install: (args) => run(args),
  };
}

/** What --ok installs: per kit runtime (or those --runtime names), its entry's npm package and the version each of its
 *  channels' tags names (CHANNELS), one item per version; a version the entry's `tested` names is not installed unless
 *  `retest`. Reads the tags only. */
export function plan(io, { only = null, retest = false } = {}) {
  const items = [];
  const notes = [];
  const stray = (only ?? []).filter((id) => !kitRuntimes().includes(id));
  if (stray.length) throw new Error(`--runtime names no runtime of the kit: ${stray} (the kit's: ${kitRuntimes()})`);
  for (const id of kitRuntimes().filter((x) => !only || only.includes(x))) {
    const entry = builtin(id);
    const pkg = npmPackage(entry);
    if (!pkg) {
      notes.push(`${id}: its detect rules name no npm package`);
      continue;
    }
    const tags = io.view([pkg, 'dist-tags']) ?? {};
    for (const ch of CHANNELS[id] ?? CHANNELS['*']) {
      const version = tags[ch];
      if (!version) {
        notes.push(`${id}: npm has no ${ch} tag for ${pkg}`);
        continue;
      }
      const same = items.find((x) => x.id === id && x.version === version);
      if (same) {
        same.channels.push(ch);
        continue;
      }
      const tested = entry.agent.compat.tested.some((t) => t.version === version);
      items.push({ id, pkg, version, channels: [ch], tested, install: !tested || retest });
    }
  }
  return { items, notes };
}

/** One version's install command (§11.7: into a folder of its own with --prefix). The entry's own npm methods decide
 *  whether the package's install scripts run: pi's says --ignore-scripts; Claude Code and OpenCode put their program in
 *  place in one (W31, W36), which npm 12 and later must be told (W31). */
export function installArgs(entry, pkg, version, dir, npmMajor) {
  const commands = [...entry.agent.install, ...(entry.agent.update ?? [])].map((m) => m.command ?? '').filter((c) => /(^|\s)npm\s/.test(c) && c.includes(pkg));
  const scripts = commands.some((c) => /(^|\s)--ignore-scripts(\s|$)/.test(c)) ? ['--ignore-scripts'] : npmMajor >= NPM_ALLOW_SCRIPTS_FROM ? [`--allow-scripts=${pkg}`] : [];
  return ['install', '--prefix', dir, '--no-save', '--no-package-lock', '--no-audit', '--no-fund', ...scripts, `${pkg}@${version}`];
}

/** Installs the planned versions, each into a folder of its own under `dir`, and finds each one's program by its
 *  entry's rules. Only with the owner's OK for this run (§9.4: each run needs it). */
export function install(io, items, { ok, dir, log = console.log }) {
  if (ok !== true) throw new Error("installing needs the owner's OK for this run (--ok)");
  const major = io.major();
  return items.filter((x) => x.install).map((x) => {
    const entry = builtin(x.id);
    const to = path.join(dir, `${x.id}-${x.version}`);
    fs.mkdirSync(to, { recursive: true });
    const args = installArgs(entry, x.pkg, x.version, to, major);
    log(`npm ${args.join(' ')}`);
    const r = io.install(args);
    const program = r.status === 0 ? programIn(to, entry) : null;
    const error = program ? null : r.status !== 0 ? `npm exit ${r.status}: ${String(r.stderr ?? '').trim().split('\n').slice(-3).join(' / ')}` : `no program in ${to} by the entry's detect rules`;
    return { ...x, dir: to, program, error };
  });
}

// ---- Output ----

const padTable = (rows) => {
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
  return rows.map((r) => `  ${r.map((c, i) => String(c).padEnd(w[i])).join('  ')}`.trimEnd());
};
const runRow = (r) => [r.id, r.report?.version ?? '?', r.auth, r.report ? r.report.outcome : `no report (exit ${r.exit})`, r.report?.counts.pass ?? '', r.report?.counts.fail ?? '', r.report?.counts.absent ?? '', r.report ? path.join(r.out, 'report.md') : ''];
const RUN_HEAD = ['runtime', 'version', 'mode', 'outcome', 'pass', 'fail', 'absent', 'report'];
const classesOf = (runs) => [...new Set(runs.flatMap((r) => Object.keys(r.report?.coverage ?? {})))];

/** A verdict in one line. */
export function verdictLine(v) {
  const head = `${v.id} ${v.version ?? '?'} (${v.modes.join(', ')}): ${v.passed ? 'passed' : `FAILED ${[...v.failed, ...v.gaps].join('; ')}`}`;
  const comp = v.complete === null ? 'completeness not judged (a partial run)'
    : v.complete ? 'complete'
      : `incomplete: ${[...v.unshown.map((s) => `${s} not shown`), ...v.excused.map((x) => `${x.scenario} not shown yet (${x.why})`)].join('; ')}`;
  const extra = [...v.stale.map((s) => `${s} is shown now: NOT_SHOWN_YET must drop it`), ...v.weaker];
  const tested = v.kitOwn ? "the kit's own entry" : v.tested ? 'tested names it' : 'tested does not name it';
  return [head, comp, ...extra, tested].join('; ');
}

const proposalLine = (p) => ({
  tested: `${p.id} ${p.version}: nothing to change (${p.detail})`,
  refused: `${p.id} ${p.version}: no tested line, the kit failed: ${p.detail}`,
  held: `${p.id} ${p.version}: no tested line yet (§9.3 wants a complete report): ${p.detail}. Once they are shown: ${JSON.stringify(p.line)}`,
  add: `${p.id} ${p.version}: add to ${p.file} agent.compat.tested: ${JSON.stringify(p.line)}`,
}[p.kind] + (p.range ? `; outside the entry's range: ${p.range.code} ${JSON.stringify(p.range.args)}` : ''));

const sdkLine = (s) => (s.kind === 'bump'
  ? `Claude Code's SDK pin: ${s.pin} (bundles ${s.bundled}) to ${s.sdk}, which bundles ${s.cli}: in adapters/claude-code, package.json and npm install --omit=optional (the lockfile), then MR.1's options inventory for the range's lower bound, and the kit`
  : `Claude Code's SDK pin stays ${s.pin} (bundles ${s.bundled}): ${s.detail}`);

/** The judgment as Markdown (kit.md, latest.md). */
export function render(title, { runs, verdicts, props = [], sdk = null, missing = [], notes = [], left = [] }) {
  const md = [`# ${title}`, '', `| ${RUN_HEAD.join(' | ')} |`, `|${RUN_HEAD.map(() => '---').join('|')}|`, ...runs.map((r) => `| ${runRow(r).join(' | ')} |`)];
  const classes = classesOf(runs);
  if (classes.length) {
    md.push('', '## Coverage the kit measured (gate.coverage)', '', `| runtime | version | mode | ${classes.join(' | ')} |`, `|---|---|---|${classes.map(() => '---').join('|')}|`);
    for (const r of runs.filter((x) => x.report?.coverage)) md.push(`| ${r.id} | ${r.report.version} | ${r.auth} | ${classes.map((c) => r.report.coverage[c] ?? '').join(' | ')} |`);
  }
  md.push('', '## By version (§9.2, §9.3)', '', ...verdicts.map((v) => `- ${verdictLine(v)}`));
  if (props.length || sdk) md.push('', '## Proposed for the registry (§9.3, §5.1)', '', ...props.map((p) => `- ${proposalLine(p)}`), ...(sdk ? [`- ${sdkLine(sdk)}`] : []));
  if (left.length) md.push('', '## Left out by a kit entry (KIT_ENTRIES leave_out)', '', ...left.map((m) => `- ${m}`));
  if (missing.length || notes.length) md.push('', '## Missing', '', ...[...missing, ...notes].map((m) => `- ${m}`));
  return `${md.join('\n')}\n`;
}

/** The judgment on the console. */
function show({ runs, verdicts, props = [], sdk = null, missing = [], notes = [], left = [] }) {
  console.log('');
  console.log(padTable([RUN_HEAD, ...runs.map(runRow)]).join('\n'));
  const classes = classesOf(runs);
  if (classes.length) {
    console.log('\nCoverage the kit measured (gate.coverage)');
    console.log(padTable([['runtime', 'version', 'mode', ...classes], ...runs.filter((x) => x.report?.coverage).map((r) => [r.id, r.report.version, r.auth, ...classes.map((c) => r.report.coverage[c] ?? '-')])]).join('\n'));
  }
  console.log('\nBy version');
  for (const v of verdicts) console.log(`  ${verdictLine(v)}`);
  if (props.length || sdk) {
    console.log('\nProposed for the registry');
    for (const p of props) console.log(`  ${proposalLine(p)}`);
    if (sdk) console.log(`  ${sdkLine(sdk)}`);
  }
  for (const m of left) console.log(`LEFT OUT  ${m}`);
  for (const m of [...missing, ...notes]) console.log(`MISSING  ${m}`);
}

function write(scratch, name, title, j) {
  const { runs } = j;
  const slim = runs.map(({ entry, profile, tail, report, ...r }) => ({ ...r, version: report?.version ?? null, outcome: report?.outcome ?? null, counts: report?.counts ?? null, coverage: report?.coverage ?? null, tool_map_gaps: report?.tool_map_gaps ?? null }));
  fs.writeFileSync(path.join(scratch, `${name}.json`), `${JSON.stringify({ ...j, runs: slim, at: new Date().toISOString() }, null, 2)}\n`);
  fs.writeFileSync(path.join(scratch, `${name}.md`), render(title, j));
  console.log(`\n${path.join(scratch, `${name}.md`)}`);
}

// ---- The modes ----

async function pinsMode(a) {
  fs.mkdirSync(a.scratch, { recursive: true });
  const { programs, missing } = pinPrograms(a.programs);
  const runs = await runKit(programs, { scratch: a.scratch, headless: a.headless, scenarios: a.scenarios });
  const verdicts = judge(runs, { scenarios: scenarioFiles(), partial: !!a.scenarios });
  // A tested version no run found is said too (§11.7: Claude Code's stable-tag pin, for one, is installed only with the
  // owner's OK).
  for (const id of kitRuntimes()) {
    for (const t of builtin(id).agent.compat.tested) {
      if (!verdicts.some((v) => v.id === id && v.version === t.version)) missing.push(`${id} ${t.version}: tested names it and no pin of it ran`);
    }
  }
  const props = proposals(verdicts).filter((p) => p.kind !== 'tested');
  // What a kit entry's runs leave out (KIT_ENTRIES `leave_out`), said with why.
  const left = [...new Set(runs.flatMap((r) => Object.entries(r.leftOut ?? {}).map(([sc, why]) => `${r.id}: ${sc}: ${why}`)))];
  const j = { mode: 'pins', runs, verdicts, props, missing, left };
  show(j);
  write(a.scratch, 'kit', 'The conformance kit on the test pins', j);
  const problems = baselineProblems(verdicts);
  if (!runs.length) problems.push('no run');
  const ok = runs.filter((r) => r.report?.outcome === 'pass').length;
  const complete = verdicts.filter((v) => v.complete).length;
  const waiting = verdicts.filter((v) => v.complete === false && !v.unshown.length);
  const judged = a.scenarios ? 'completeness not judged (a partial run)'
    : `${complete} complete${waiting.length ? `, ${waiting.length} complete but for NOT_SHOWN_YET (${waiting.map((v) => `${v.id} ${v.version}: ${v.excused.map((x) => x.scenario).join(', ')}`).join('; ')})` : ''}`;
  console.log(`\n${ok}/${runs.length} runs passed; ${verdicts.length} versions, ${judged}`);
  for (const p of problems) console.log(`PROBLEM  ${p}`);
  console.log(problems.length ? `baseline: FAIL (${problems.length})` : 'baseline: pass');
  return problems.length ? 1 : 0;
}

function showPlan({ items, notes }) {
  console.log('The newest releases (npm tags):');
  console.log(padTable([['runtime', 'package', 'version', 'tags', 'state'], ...items.map((x) => [x.id, x.pkg, x.version, x.channels.join(','), x.install ? (x.tested ? 'tested; run again (--retest)' : 'new: install and run the kit') : 'tested: left out (--retest runs it)'])]).join('\n'));
  for (const n of notes) console.log(`NOTE  ${n}`);
}

async function okMode(a, io) {
  const p = plan(io, { only: a.runtimes, retest: a.retest });
  showPlan(p);
  if (!p.items.some((x) => x.install)) {
    console.log('Nothing to install: every newest version is tested.');
    return 0;
  }
  const scratch = a.scratch ?? fs.mkdtempSync(path.join(os.tmpdir(), 'ade-latest-'));
  fs.mkdirSync(scratch, { recursive: true });
  const dir = path.join(scratch, 'install');
  const installed = install(io, p.items, { ok: a.mode === 'ok', dir });
  try {
    if (!a.headless) {
      const b = spawnSync('cargo', ['build', '-q', '-j', '1', '--offline', '-p', 'ade-core', '--bin', 'ade-headless', '--manifest-path', path.join(ROOT, 'Cargo.toml')], { stdio: 'inherit', windowsHide: true });
      if (b.status !== 0) throw new Error('cargo build of ade-headless failed');
    }
    const runs = await runKit(installed.filter((x) => x.program).map((x) => ({ id: x.id, program: x.program })), { scratch, headless: a.headless });
    const verdicts = judge(runs, { scenarios: scenarioFiles() });
    const props = proposals(verdicts);
    const sdk = verdicts.some((v) => v.id === CLAUDE_SDK.runtime) ? sdkProposal(io, verdicts) : null;
    const notes = [...p.notes, ...installed.filter((x) => x.error).map((x) => `${x.id} ${x.version}: install failed: ${x.error}`)];
    const j = { mode: 'ok', plan: p.items, runs, verdicts, props, sdk, notes };
    show(j);
    write(scratch, 'latest', 'The conformance kit on the newest releases', j);
    return installed.some((x) => x.error) || verdicts.some((v) => !v.passed) ? 1 : 0;
  } finally {
    if (!a.keep) fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---- The self-test ----

/** Fixtures only: the plan and the install on a scripted npm, the program search on folders it makes, the judgment, the
 *  proposals and the SDK lookup on scripted reports; and that the kit's own data agree with this file. */
function selfTest() {
  const results = [];
  const check = (name, fn) => {
    try {
      fn();
      results.push([name, null]);
    } catch (e) {
      results.push([name, e?.message ?? String(e)]);
    }
  };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ade-latest-selftest-'));
  // A scripted npm: dist-tags and SDK fields by package; an install writes the package as the registry would put it.
  const fakeNpm = (tags, fields = {}, versions = []) => {
    const calls = [];
    return {
      calls,
      major: () => 11,
      view: (args) => {
        calls.push(['view', ...args]);
        if (args[1] === 'dist-tags') return tags[args[0]] ?? null;
        if (args[1] === 'versions') return versions;
        return fields[args[0]] ?? null;
      },
      install: (args) => {
        calls.push(args);
        const spec = args.at(-1);
        const at = spec.lastIndexOf('@');
        const [pkg, version] = [spec.slice(0, at), spec.slice(at + 1)];
        if (version === 'broken') return { status: 1, stderr: 'E404 not found' };
        const dir = path.join(args[args.indexOf('--prefix') + 1], 'node_modules', ...pkg.split('/'));
        fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'dist', 'bundle'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: pkg, version, bin: { claude: 'bin/claude.exe', opencode: 'bin/opencode.exe' } }));
        for (const f of ['bin/claude.exe', 'bin/opencode.exe', 'dist/bundle/rpc-entry.js']) fs.writeFileSync(path.join(dir, f), '');
        return { status: 0, stderr: '' };
      },
    };
  };
  const installs = (io) => io.calls.filter((c) => c[0] === 'install');

  check('arguments: one mode; --program is id=program; --pins needs a scratch folder', () => {
    assert.equal(parseArgs(['--ok']).mode, 'ok');
    assert.deepEqual(parseArgs(['--pins', '--scratch', tmp, '--program', 'pi=C:/x/a=b.js']).programs, { pi: 'C:/x/a=b.js' });
    assert.throws(() => parseArgs([]), /give one of/);
    assert.throws(() => parseArgs(['--plan', '--ok']), /give one of/);
    assert.throws(() => parseArgs(['--pins']), /needs --scratch/);
    assert.throws(() => parseArgs(['--ok', '--program', 'pi']), /<id>=<program>/);
    assert.throws(() => parseArgs(['--ok', '--yes']), /unknown argument/);
  });

  check("the kit's runtimes and their npm packages come from the entries and the profiles", () => {
    assert.deepEqual(kitRuntimes(), ['claude-code', 'opencode', 'pi']);
    assert.deepEqual(kitRuntimes().map((id) => npmPackage(builtin(id))), ['@anthropic-ai/claude-code', '@opencode/cli', '@earendil-works/pi-coding-agent']);
    assert.equal(npmPackage(builtin('goose')), null);
    assert.ok(!kitRuntimes().includes('gemini'), 'no profile, no kit run (MR.11)');
  });

  check("the kit's data agree with this file: scenario ids, NOT_SHOWN_YET, the kit's own entries", () => {
    const have = scenarioFiles();
    assert.deepEqual([...have.keys()].filter((id) => !SPEC_SCENARIOS.includes(id)), [], 'a scenario §9.2 does not name');
    assert.deepEqual(SPEC_SCENARIOS.filter((id) => !have.has(id)), [], 'a scenario of §9.2 without its file: no run would check it');
    for (const [id, m] of Object.entries(NOT_SHOWN_YET)) {
      assert.ok(kitRuntimes().includes(id), `NOT_SHOWN_YET names ${id}`);
      for (const s of Object.keys(m)) assert.ok(have.has(s), `NOT_SHOWN_YET names no scenario ${s}`);
    }
    for (const k of KIT_ENTRIES) {
      assert.equal([k.entry, k.catalogue].filter(Boolean).length, 1, 'an entry or an agent of the catalogue');
      assert.ok(exists(path.join(PROFILES, `${readJson(k.entry ?? k.catalogue).id}.json`)));
      for (const sc of Object.keys(k.leave_out ?? {})) assert.ok(have.has(sc), `leave_out names no scenario ${sc}`);
    }
  });

  const TAGS = {
    '@anthropic-ai/claude-code': { latest: '2.1.360', stable: '2.1.353', next: '2.1.361' },
    '@earendil-works/pi-coding-agent': { latest: '1.12.0' },
    '@opencode/cli': { latest: '2.6.7' },
  };
  check('the plan: each tag of CHANNELS, tested versions left out, nothing installed', () => {
    const io = fakeNpm(TAGS);
    const p = plan(io);
    assert.deepEqual(p.items.map((x) => [x.id, x.version, x.channels.join(','), x.install]), [
      ['claude-code', '2.1.360', 'latest', true], ['claude-code', '2.1.353', 'stable', false], ['opencode', '2.6.7', 'latest', false], ['pi', '1.12.0', 'latest', true],
    ]);
    assert.deepEqual(installs(io), []);
    assert.ok(plan(fakeNpm(TAGS), { retest: true }).items.every((x) => x.install));
    assert.deepEqual(plan(fakeNpm(TAGS), { only: ['pi'] }).items.map((x) => x.id), ['pi']);
    assert.throws(() => plan(fakeNpm(TAGS), { only: ['gemini'] }), /names no runtime of the kit: gemini/);
  });

  check('the plan: one item for a version two tags name; a missing tag is a note', () => {
    const p = plan(fakeNpm({ ...TAGS, '@anthropic-ai/claude-code': { latest: '2.1.360', stable: '2.1.360' } }), { only: ['claude-code'] });
    assert.deepEqual(p.items.map((x) => x.channels), [['latest', 'stable']]);
    const q = plan(fakeNpm({ ...TAGS, '@anthropic-ai/claude-code': { latest: '2.1.360' } }), { only: ['claude-code'] });
    assert.deepEqual(q.notes, ['claude-code: npm has no stable tag for @anthropic-ai/claude-code']);
  });

  check("nothing is installed without the owner's OK", () => {
    const io = fakeNpm(TAGS);
    assert.throws(() => install(io, plan(io).items, { ok: false, dir: tmp }), /owner's OK/);
    assert.throws(() => install(io, plan(io).items, { dir: tmp }), /owner's OK/);
    assert.deepEqual(installs(io), []);
  });

  check('install commands: a folder of their own; install scripts as the entry says (W31, W36)', () => {
    const cc = builtin('claude-code');
    const pi = builtin('pi');
    const oc = builtin('opencode');
    assert.deepEqual(installArgs(pi, '@earendil-works/pi-coding-agent', '1.12.0', 'D', 11), ['install', '--prefix', 'D', '--no-save', '--no-package-lock', '--no-audit', '--no-fund', '--ignore-scripts', '@earendil-works/pi-coding-agent@1.12.0']);
    assert.deepEqual(installArgs(pi, '@earendil-works/pi-coding-agent', '1.12.0', 'D', 12).filter((x) => x.includes('scripts')), ['--ignore-scripts']);
    assert.deepEqual(installArgs(cc, '@anthropic-ai/claude-code', '2.1.360', 'D', 11).filter((x) => x.includes('scripts')), []);
    assert.deepEqual(installArgs(cc, '@anthropic-ai/claude-code', '2.1.360', 'D', 12).filter((x) => x.includes('scripts')), ['--allow-scripts=@anthropic-ai/claude-code']);
    assert.deepEqual(installArgs(oc, '@opencode/cli', '2.7.0', 'D', 12).filter((x) => x.includes('scripts')), ['--allow-scripts=@opencode/cli']);
  });

  check('with the OK: each version in a folder of its own, its program found by the entry; a failed install is said', () => {
    const io = fakeNpm(TAGS);
    const p = plan(io);
    const dir = path.join(tmp, 'install');
    const got = install(io, [...p.items, { id: 'pi', pkg: '@earendil-works/pi-coding-agent', version: 'broken', channels: ['latest'], install: true }], { ok: true, dir, log: () => {} });
    assert.deepEqual(installs(io).map((c) => c.at(-1)), ['@anthropic-ai/claude-code@2.1.360', '@earendil-works/pi-coding-agent@1.12.0', '@earendil-works/pi-coding-agent@broken']);
    assert.equal(got[0].program, path.join(dir, 'claude-code-2.1.360', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'));
    assert.equal(got[1].program, path.join(dir, 'pi-1.12.0', 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'bundle', 'rpc-entry.js'));
    assert.match(got[2].error, /npm exit 1: E404/);
  });

  check("programs in pin folders: npm_bin's bin, npm's entry, a bare <bin>.exe; none is null", () => {
    const bare = path.join(tmp, 'bare', '2.1.353');
    fs.mkdirSync(bare, { recursive: true });
    fs.writeFileSync(path.join(bare, 'claude.exe'), '');
    assert.equal(programIn(bare, builtin('claude-code')), path.join(bare, 'claude.exe'));
    const pkgAt = (dir, bin, made = true) => {
      const p = path.join(dir, 'node_modules', '@opencode', 'cli');
      fs.mkdirSync(path.join(p, 'bin'), { recursive: true });
      fs.writeFileSync(path.join(p, 'package.json'), JSON.stringify({ bin }));
      if (made) fs.writeFileSync(path.join(p, 'bin', 'opencode.exe'), '');
      return path.join(p, 'bin', 'opencode.exe');
    };
    const oc = path.join(tmp, 'oc');
    assert.equal(programIn(oc, builtin('opencode')), null);
    assert.equal(pkgAt(oc, { opencode: 'bin/opencode.exe' }), programIn(oc, builtin('opencode')));
    const one = path.join(tmp, 'one');
    assert.equal(pkgAt(one, 'bin/opencode.exe'), programIn(one, builtin('opencode')));
    const placeholder = path.join(tmp, 'unfinished');
    pkgAt(placeholder, { opencode: 'bin/opencode.exe' }, false);
    assert.equal(programIn(placeholder, builtin('opencode')), null, 'a bin npm did not put in place');
    assert.equal(programIn(path.join(tmp, 'bare'), builtin('claude-code')), null);
  });

  // The judgment on scripted reports: a runtime that declares native settle and a model switch.
  const SC = new Map([
    ['handshake', { needs: {} }], ['probe.spends_nothing', { needs: { auth: 'gateway' } }], ['settle.native', { needs: { settle: 'native' } }],
    ['settle.absent', { needs: { settle: 'none' } }], ['controls.model_switch', { needs: { offers: 'model' } }], ['gate.coverage', { needs: {} }],
  ]);
  const entry = (tested = []) => ({ capabilities: { settle: { kind: 'native' }, model_switch: 'next_request', gate: { coverage: { '*': 'pre' } } }, agent: { compat: { tested } } });
  const run = (auth, outcomes, more = {}) => ({
    id: more.id ?? 'rt', auth, entry: more.entry ?? entry(), kitOwn: !!more.kitOwn, exit: 0, tail: [], doctor: more.doctor ?? null,
    report: more.noReport ? null : {
      version: more.version ?? '1.0.0', auth, at: `2026-12-25T0${more.hour ?? 6}:00:00.000Z`, coverage: more.coverage ?? null, tool_map_gaps: more.gaps ?? null, app_tool_max_s: null,
      outcome: Object.values(outcomes).includes('fail') ? 'fail' : 'pass', scenarios: Object.entries(outcomes).map(([id, outcome]) => ({ id, outcome })),
      counts: Object.fromEntries(['pass', 'fail', 'absent'].map((k) => [k, Object.values(outcomes).filter((o) => o === k).length])),
    },
  });
  const ALL = { handshake: 'pass', 'probe.spends_nothing': 'pass', 'settle.native': 'pass', 'settle.absent': 'absent', 'controls.model_switch': 'pass', 'gate.coverage': 'pass' };
  const one = (runs, opts = {}) => judge(runs, { scenarios: SC, known: {}, ...opts });

  check('a declared capability whose scenario was absent leaves the version incomplete, and fails the baseline', () => {
    const [v] = one([run('gateway', { ...ALL, 'settle.native': 'absent' })]);
    assert.equal(v.passed, true);
    assert.equal(v.complete, false);
    assert.deepEqual(v.unshown, ['settle.native']);
    assert.match(baselineProblems([v])[0], /declares what settle.native shows/);
  });

  check('NOT_SHOWN_YET excuses it in the baseline, not in a proposal; once shown, the line must go', () => {
    const known = { rt: { 'settle.native': 'no hook yet' } };
    const [v] = one([run('gateway', { ...ALL, 'settle.native': 'absent' })], { known });
    assert.deepEqual([v.unshown, v.excused, v.complete], [[], [{ scenario: 'settle.native', why: 'no hook yet' }], false]);
    assert.deepEqual(baselineProblems([v]), []);
    assert.equal(proposals([v])[0].kind, 'held');
    const [w] = one([run('gateway', ALL)], { known });
    assert.deepEqual(w.stale, ['settle.native']);
    assert.match(baselineProblems([w])[0], /take it out of NOT_SHOWN_YET/);
  });

  check("one mode shows what the other's session lacks; needs read in each run's auth mode", () => {
    const [v] = one([
      run('gateway', { ...ALL, 'controls.model_switch': 'absent' }),
      run('own_login', { ...ALL, 'probe.spends_nothing': 'absent' }),
    ]);
    assert.deepEqual([v.complete, v.unshown, v.modes], [true, [], ['gateway', 'own_login']]);
    const [w] = one([run('own_login', { ...ALL, 'probe.spends_nothing': 'absent' })]);
    assert.equal(w.complete, true, 'probe.spends_nothing needs gateway mode');
    const [x] = one([run('gateway', { ...ALL, 'controls.model_switch': 'absent' })]);
    assert.deepEqual(x.unshown, ['controls.model_switch']);
  });

  check('a failed scenario, a run without its report and a tool-map gap fail; versions are judged apart', () => {
    const vs = one([
      run('gateway', { ...ALL, 'gate.coverage': 'fail' }),
      run('gateway', {}, { version: '1.1.0', noReport: true }),
      run('gateway', ALL, { version: '1.2.0', gaps: 'Foo: no rule' }),
    ]);
    assert.deepEqual(vs.map((v) => [v.version, v.passed]), [['1.0.0', false], [null, false], ['1.2.0', false]]);
    assert.deepEqual(vs[0].failed, ['gate.coverage (gateway)']);
    assert.match(vs[1].failed[0], /^no report \(gateway\): exit 0/);
    assert.deepEqual(vs[2].gaps, ['Foo: no rule (gateway)']);
    assert.equal(baselineProblems(vs).length, 3);
  });

  check("coverage: the weakest of the version's runs per class; a tested line above it fails the baseline", () => {
    const vs = one([
      run('gateway', ALL, { coverage: { read: 'pre', write: 'pre' }, entry: entry([{ version: '1.0.0', kit: '2026-12-24', coverage: { '*': 'pre' } }]) }),
      run('own_login', { ...ALL, 'probe.spends_nothing': 'absent' }, { coverage: { read: 'ask', write: 'pre', list: 'pre' }, entry: entry([{ version: '1.0.0', kit: '2026-12-24', coverage: { '*': 'pre' } }]) }),
    ]);
    assert.deepEqual(vs[0].coverage, { read: 'ask', write: 'pre', list: 'pre' });
    assert.deepEqual(vs[0].weaker, ['read tested pre, measured ask']);
    assert.equal(baselineProblems(vs).length, 1);
    assert.deepEqual(weaker({ read: 'ask', '*': 'pre' }, { read: 'ask', write: 'pre', web_fetch: 'off' }), []);
  });

  check('a partial run (--scenario) judges no completeness', () => {
    const [v] = one([run('gateway', { handshake: 'pass' })], { partial: true, known: { rt: { 'settle.native': 'x' } } });
    assert.deepEqual([v.complete, v.unshown, v.stale, v.passed], [null, [], [], true]);
    assert.deepEqual(proposals([v]), []);
  });

  check('proposals: a tested line only from a complete passing version (§9.3); the range from the doctor', () => {
    const cov = { read: 'pre', write: 'ask' };
    const add = proposals(one([run('gateway', ALL, { coverage: cov, hour: 7 }), run('own_login', { ...ALL, 'probe.spends_nothing': 'absent' }, { coverage: cov })]))[0];
    assert.deepEqual([add.kind, add.file, add.line], ['add', 'crates/ade-core/runtimes/rt.json', { version: '1.0.0', kit: '2026-12-25', coverage: cov, app_tool_max_s: null }]);
    assert.equal(proposals(one([run('gateway', { ...ALL, 'settle.native': 'absent' })]))[0].kind, 'held');
    assert.equal(proposals(one([run('gateway', { ...ALL, handshake: 'fail' })]))[0].kind, 'refused');
    assert.equal(proposals(one([run('gateway', ALL, { entry: entry([{ version: '1.0.0', coverage: {} }]) })]))[0].kind, 'tested');
    assert.deepEqual(proposals(one([run('gateway', ALL, { kitOwn: true })])), []);
    const high = { id: 'version', state: 'fail', msg: { code: 'runtime.version_high', args: { runtime: 'rt', version: '3.0.0', max: '3.0.0' } } };
    assert.deepEqual(proposals(one([run('gateway', ALL, { doctor: high })]))[0].range, high.msg);
    assert.equal(proposals(one([run('gateway', ALL, { doctor: { id: 'version', state: 'warn', msg: { code: 'runtime.version_untested', args: {} } } })]))[0].range, null);
  });

  check("Claude Code's SDK pin: the release bundling the newest passing version, looked up newest first", () => {
    const pkg = CLAUDE_SDK.package;
    const io = fakeNpm({}, { [`${pkg}@0.3.360`]: '2.1.360', [`${pkg}@0.3.355`]: '2.1.355' }, ['0.3.350', '0.3.353', '0.3.355', '0.3.360', '0.3.361-beta.0']);
    const v = (version, passed = true) => ({ id: CLAUDE_SDK.runtime, version, passed });
    const now = { pin: '0.3.353', bundled: '2.1.353' };
    assert.deepEqual(sdkProposal(io, [v('2.1.353'), v('2.1.360'), v('2.1.362', false)], now), { kind: 'bump', ...now, cli: '2.1.360', sdk: '0.3.360' });
    assert.deepEqual(io.calls.map((c) => c.slice(1).join(' ')), [`${pkg} versions`, `${pkg}@0.3.360 ${CLAUDE_SDK.bundles}`]);
    assert.equal(sdkProposal(io, [v('2.1.353')], now).kind, 'kept');
    assert.equal(sdkProposal(io, [v('2.1.370')], now).kind, 'none');
    assert.equal(sdkProposal(io, [v('2.1.360', false)], now).kind, 'none');
    const many = fakeNpm({}, {}, Array.from({ length: LIMITS.SDK_LOOKUPS + 10 }, (_, i) => `0.3.${400 + i}`));
    sdkProposal(many, [v('2.1.999')], now);
    assert.equal(many.calls.length, 1 + LIMITS.SDK_LOOKUPS);
    assert.deepEqual(currentSdk().pin, readJson(path.join(CLAUDE_SDK.adapter, 'package.json')).dependencies[pkg]);
  });

  check('the Markdown holds the runs, the coverage table, the verdicts and what is missing', () => {
    const runs = [run('gateway', ALL, { coverage: { read: 'pre' } })].map((r) => ({ ...r, out: tmp }));
    const md = render('T', { runs, verdicts: one(runs), props: proposals(one(runs)), missing: ['x: no pin'] });
    for (const s of ['| runtime | version | mode | outcome |', '| runtime | version | mode | read |', '| rt | 1.0.0 | gateway | pre |', '## By version', 'add to crates/ade-core/runtimes/rt.json', '- x: no pin']) assert.ok(md.includes(s), s);
  });

  fs.rmSync(tmp, { recursive: true, force: true });
  for (const [name, err] of results) console.log(`${err ? 'FAIL' : 'ok  '}  ${name}${err ? `\n        ${err.split('\n').join('\n        ')}` : ''}`);
  const failed = results.filter(([, e]) => e).length;
  console.log(`self-test: ${results.length - failed}/${results.length} passed`);
  return failed ? 1 : 0;
}

async function main() {
  let a;
  try {
    a = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`${e.message}\n${USAGE}`);
    process.exit(2);
  }
  if (a.mode === 'self-test') process.exit(selfTest());
  if (a.mode === 'pins') process.exit(await pinsMode(a));
  if (a.mode === 'plan') {
    showPlan(plan(realNpm(), { only: a.runtimes, retest: a.retest }));
    console.log('Nothing was installed: --ok installs, with the owner\'s OK for that run.');
    process.exit(0);
  }
  process.exit(await okMode(a, realNpm()));
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  main().catch((e) => {
    console.error(e?.stack ?? e);
    process.exit(1);
  });
}
