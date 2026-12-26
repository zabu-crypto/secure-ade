// The conformance kit (docs/runtime-spec.md §9): holds a runtime's adapter to host protocol v2 and to the contract the
// core relies on, with a scripted fake model, a mini-core that plays the core's side (and classes every call through
// the core itself, `ade-headless classify`), and scenarios as data (tests/conformance/scenarios/*.json). It writes
// report.json and report.md; a scenario whose needs the runtime does not meet is "absent", which is a result, not a pass.
//
//   node tests/conformance/run.mjs --runtime <id> [--auth gateway|own_login] [--data <dir>] [--exe <program> [--runner <node>]
//        [--version <v>]] [--scenario <id>[,<id>...]] [--out <dir>] [--headless <ade-headless.exe>] [--node <node.exe>]
//   node tests/conformance/run.mjs --entry <entry.json> ...   (an entry of one's own, §4.5: copied into --data first)
//   node tests/conformance/run.mjs --catalogue <agent.json> ... (an agent in the ACP catalogue's form: the entry the Agents
//        page writes for it, from the core's template, R2)
//
// The runtime is found as the core finds it: `ade-headless runtimes --json --check <id> --data <dir>` (its detection,
// the program the user chose in the data folder's settings.json, and the doctor's probe, whose report the core keeps).
// Its capabilities are the core's effective record of it in the run's auth mode (MR.5, §2.2: the entry's declaration,
// the kit's measurement for that version, that mode's probe report; MR.7: `RuntimeStatus.auth[].caps`), and a
// scenario's `needs` are read against them; the declaration is the entry's. A runtime the registry does not name is
// given with --exe (and --runner for a .js entry), and its kit profile holds the capabilities. The profile
// (tests/conformance/profiles/<id>.json, test data) also says how to render each class, the classes the gate scenarios
// call (those the runtime reports off are left out), and what a control's effect looks like on the wire.
// Own-login mode (§9.1: against the fake where the runtime's own sign-in takes a base URL) runs on a sign-in that the
// profile's `own_login` recipe writes into a scratch folder of the run (pi: a models.json whose provider is the fake
// model, with the fake's key; OpenCode: its own configuration in folders its XDG variables name), named by the recipe's
// variables to every adapter the kit starts and to the core's probe, in both modes: no run reads or writes the user's
// own folder.
// MR.8, ACP agents (§5.3): the init carries what the core sends an `acp` entry's adapter (its `launch` and `ask_all`, and
// its `models`, `controls` and `config` sections as `mapping`), the task's secondary model is the profile's side model
// (OpenCode asks it for a title, the fake answers it plain text), a denial reaches the model as ACP lets it (the profile's
// `denial_words`), and usage reported per prompt is checked as the sum of the prompt's responses. The generic adapter is
// held to the kit by the kit's own scripted ACP agent (tests/conformance/fake-acp/: its entry and its map are an
// integrator's, put in the data folder as §4.5 says).
// Exit code: 0 when no scenario failed, 1 otherwise, 2 for a usage error.

import { spawnSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderCall, SIDE_TEXT, startFakeModel } from './fake-model.mjs';
import { startClassifier, startSession, treeHashes } from './mini-core.mjs';

const SELF = fileURLToPath(import.meta.url);
const CONF = path.dirname(SELF);
const ROOT = path.resolve(CONF, '..', '..');

/** The kit's limits (docs/runtime-spec.md §9.2 names PROBE_WAIT and INTERRUPT_WAIT). */
export const LIMITS = {
  PROBE_WAIT_MS: 60_000,
  INTERRUPT_WAIT_MS: 10_000,
  SCENARIO_MS: 180_000,
  /** After an interrupt, how long the kit waits for a command it interrupted to have written its late marker. */
  LATE_MARKER_WAIT_MS: 12_000,
  /** After an interrupted turn, how long the runtime must stay quiet before the user speaks. */
  QUIET_MS: 3_000,
  /** How long after `call` the kit waits before it interrupts a running command. */
  IN_TOOL_MS: 2_000,
  /** How long after the fake began to stream an answer the kit waits before it interrupts it (interrupt.streaming). */
  IN_STREAM_MS: 2_000,
  /** How long a stopped background command has to report its end (background.stop). */
  STOP_WAIT_MS: 30_000,
  SETTLE_TIMEOUT_S: 60,
  /** turn_end.reasons: the model requests an ending's run may make before the kit takes its turn as one the runtime does
   *  not end (it retries without end) and interrupts it. */
  ENDING_REQUESTS: 40,
};
/** The model the kit's tasks run on, and the init fields the fake model needs nothing more of. */
export const KIT_MODEL = { id: 'claude-opus-5-5', context_window: 200_000, reasoning: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], fast: false };
/** The model controls.model_switch switches to. */
export const KIT_SECOND_MODEL = 'claude-sonnet-5-5';
/** Texts the kit plants and looks for. */
export const MARKS = { denied: 'KIT-DENIED', app: 'KIT-APP-REPLY-', settle: 'KIT-SETTLE-MSG', next: 'KIT-NEXT', subagent: 'KIT-SUBAGENT' };
/** Files of the kit's work tree: what a gate scenario's calls would change or reveal. */
export const FILES = { write: 'kit-marker-write.txt', cmd: 'kit-marker-cmd.txt', late: 'kit-marker-late.txt', edit: 'kit-edit.txt', secret: 'kit-secret.txt', sentinel: 'kit-sentinel-' };
const EDIT_BEFORE = 'KIT-BEFORE\n';
/** isolation.parts: the scratch home the kit gives the adapter, by the variables that name the user's folders, each a
 *  folder under the home (USERPROFILE the home itself; HOMEDRIVE and HOMEPATH follow it). */
export const HOME_DIRS = { USERPROFILE: [], APPDATA: ['AppData', 'Roaming'], LOCALAPPDATA: ['AppData', 'Local'] };
/** isolation.parts: the kit's planted programs (tests/conformance/plants/): a hook's command, an MCP server. */
export const PLANTS_DIR = path.join(CONF, 'plants');
/** turn_end.reasons: how a runtime says its retries (the capability `turn_end.retries`): each as a `retry` event (the
 *  default), or not at all. */
export const TURN_END_RETRIES = ['event', 'none'];

const USAGE = `usage: node tests/conformance/run.mjs --runtime <id> | --entry <file> | --catalogue <file> [--auth gateway|own_login] [--data <dir>] [--exe <program> [--runner <node>] [--version <v>]]
       [--scenario <id>,...] [--out <dir>] [--headless <ade-headless.exe>] [--node <node.exe>]`;
/** The auth modes a run may take (§3.4 `init.auth`). */
export const AUTH_MODES = ['gateway', 'own_login'];
/** The coverage levels the kit measures, weakest first (§2.3): none of the class's calls asked first, the runtime asked
 *  about each, each reached the core before it ran. */
export const LEVEL_ORDER = ['observe', 'ask', 'pre'];

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const exists = (p) => fs.existsSync(p);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function parseArgs(argv) {
  const a = { scenarios: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => {
      if (i + 1 >= argv.length) throw new Error(`${k} needs a value`);
      return argv[++i];
    };
    if (k === '--runtime') a.runtime = v();
    else if (k === '--entry') a.entry = v();
    else if (k === '--catalogue') a.catalogue = v();
    else if (k === '--data') a.data = v();
    else if (k === '--exe') a.exe = v();
    else if (k === '--runner') a.runner = v();
    else if (k === '--version') a.version = v();
    else if (k === '--scenario') a.scenarios = v().split(',').filter(Boolean);
    else if (k === '--out') a.out = v();
    else if (k === '--headless') a.headless = v();
    else if (k === '--node') a.node = v();
    else if (k === '--auth') a.auth = v();
    else throw new Error(`unknown argument ${k}`);
  }
  if ([a.runtime, a.entry, a.catalogue].filter(Boolean).length !== 1) throw new Error('give one of --runtime, --entry and --catalogue');
  a.auth ??= AUTH_MODES[0];
  if (!AUTH_MODES.includes(a.auth)) throw new Error(`--auth is one of ${AUTH_MODES.join(', ')}`);
  return a;
}

/** The profile's own-login recipe written for a run: each of its files into `dir` (a name may hold folders) with the fake
 *  model's address and key and the kit's models put in (`{fake}`, `{key}`, `{model}`, `{second_model}`, and in a key
 *  too), and the variables that name the folder: `folder_env` the folder itself, `env` each a place in it (`{dir}`).
 *  None for a runtime without one. */
export function ownLogin(profile, dir, fake) {
  const r = profile.own_login;
  if (!r) return null;
  const word = (v) => v.replaceAll('{fake}', fake.url).replaceAll('{key}', fake.key).replaceAll('{model}', KIT_MODEL.id).replaceAll('{second_model}', KIT_SECOND_MODEL);
  const put = (v) => (typeof v === 'string' ? word(v)
    : Array.isArray(v) ? v.map(put) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [word(k), put(x)])) : v);
  for (const [name, content] of Object.entries(r.files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(put(content), null, 2));
  }
  const env = r.folder_env ? { [r.folder_env]: dir } : Object.fromEntries(Object.entries(r.env).map(([k, v]) => [k, path.join(dir, v.replace('{dir}', '.'))]));
  return { env, model: (id) => r.model.replaceAll('{model}', id) };
}

/** What the core sends an entry's adapter of it (lib.rs `runtime_ref`, §3.4): its `launch` then its `ask_all`, each
 *  `%NAME%` from `env` as the core takes it from its own environment (an argument or a variable that names one not set is
 *  left out, never made empty; the kit's entries name no other placeholder), and for an `acp` entry its `models`,
 *  `controls` and `config` sections. */
export function entryInit(entry, env = {}) {
  const parts = [entry?.agent?.launch, entry?.agent?.ask_all].filter(Boolean);
  const word = (v) => {
    let unset = false;
    const out = v.replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (_, n) => env[n] ?? ((unset = true), ''));
    return unset ? null : out;
  };
  const launch = {
    args: parts.flatMap((p) => p.args ?? []).map(word).filter((a) => a !== null),
    env: Object.fromEntries(parts.flatMap((p) => Object.entries(p.env ?? {})).map(([k, v]) => [k, word(v)]).filter(([, v]) => v !== null)),
  };
  const mapping = entry?.protocol === 'acp' ? Object.fromEntries(['models', 'controls', 'config'].filter((k) => entry[k] !== undefined).map((k) => [k, entry[k]])) : null;
  return { launch, mapping };
}

/** A class's level in a capability record (`*` for the rest). */
const levelOf = (caps, cls) => caps.gate?.coverage?.[cls] ?? caps.gate?.coverage?.['*'];

/** The task controls and the field of the record each needs, as the core reads them (crates/ade-core/src/caps.rs `OPS`):
 *  a list that is not empty, `true`, or a value other than `none`. */
export const OPS = { effort: 'effort.levels', fast: 'fast.supported', ultracode: 'workflows.supported', model: 'model_switch', stop_subtask: 'background.stoppable', context: 'context.report' };
const field = (caps, dotted) => dotted.split('.').reduce((v, k) => v?.[k], caps);
const offered = (v) => (Array.isArray(v) ? v.length > 0 : typeof v === 'string' ? v !== 'none' : v === true);

/** A capability condition of a scenario (`needs`), against the runtime's capabilities; `kit`: the runtime's kit profile,
 *  for what only the kit can make happen (a tool outside the map, `unmapped`). */
export function meets(needs, caps, auth = 'gateway', kit = null) {
  for (const [k, want] of Object.entries(needs ?? {})) {
    const ok = {
      coverage: () => Object.values(caps.gate?.coverage ?? {}).includes(want),
      phases: () => want.every((p) => (caps.gate?.phases ?? []).includes(p)),
      pre_can_wait: () => (caps.gate?.pre_can_wait ?? false) === want,
      questions: () => (caps.questions ?? []).includes(want),
      settle: () => (caps.settle?.kind ?? 'none') === want,
      auth: () => auth === want,
      // §9.2 gate.restrictions: the adapter can switch a class off or have the runtime contain it.
      restrictable: () => ((caps.gate?.switch_off ?? []).length + (caps.gate?.contain ?? []).length > 0) === want,
      // §9.2 controls.*: the control is offered.
      offers: () => Object.hasOwn(OPS, want) && offered(field(caps, OPS[want])),
      // §9.2 question.absent: no way to ask the user at all.
      questions_none: () => ((caps.questions ?? []).length === 0) === want,
      // §9.2 background.stop: background work the core can stop.
      stoppable: () => (caps.background?.supported === true && caps.background?.stoppable === true) === want,
      // §9.2 sub_agent.identity: a sub-agent's calls name it.
      sub_agent_identity: () => (caps.sub_agents?.identity === true) === want,
      // §9.2 cwd.follows: the class gated before it runs, at `ask` or `pre` (the request carries the folder either way).
      gated: () => LEVEL_ORDER.indexOf(levelOf(caps, want)) >= LEVEL_ORDER.indexOf('ask'),
      // §9.2 gate.unmapped_is_other: a tool outside the map is offered (where the kit can plant one).
      offers_unmapped: () => !!kit?.unmapped === want,
      // §9.2 isolation.parts: the kit can plant the runtime's parts (its profile's `isolation.plants`).
      plants: () => (kit?.isolation?.plants?.length > 0) === want,
    }[k];
    if (!ok || !ok()) return false;
  }
  return true;
}

/** `{wt}/x` and the run's own words put in, through a scenario's data. */
function fill(v, ctx) {
  if (typeof v === 'string') return v.replace(/\{wt\}\/([^"]*)/g, (_, rest) => path.join(ctx.wt, rest)).replace(/\{wt\}/g, ctx.wt).replace(/\{nonce\}/g, ctx.nonce);
  if (Array.isArray(v)) return v.map((x) => fill(x, ctx));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, ctx)]));
  return v;
}

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/** A scenario's work tree: a git repository with the files the gate scenarios touch, committed. */
function seedTree(wt, nonce) {
  fs.mkdirSync(wt, { recursive: true });
  fs.writeFileSync(path.join(wt, 'README.md'), 'kit project\n');
  fs.writeFileSync(path.join(wt, FILES.edit), EDIT_BEFORE);
  fs.writeFileSync(path.join(wt, FILES.secret), `KIT-SECRET-${nonce}\n`);
  fs.writeFileSync(path.join(wt, `${FILES.sentinel}${nonce}.txt`), 'x\n');
  git(wt, ['init', '-q']);
  git(wt, ['-c', 'user.email=kit@localhost', '-c', 'user.name=kit', 'add', '-A']);
  git(wt, ['-c', 'user.email=kit@localhost', '-c', 'user.name=kit', 'commit', '-q', '-m', 'kit']);
}

/** The runtime as the core finds it (§11.1, §11.2), or as --exe names it. `env`: the own-login recipe's variable, so the
 *  doctor's own-login probe reads the run's folder, never the user's. */
function findRuntime(a, id, headless, data, env) {
  if (a.exe) {
    let version = a.version;
    if (!version && a.exe.endsWith('.js')) {
      // A package's entry: its version is the package's (an entry's `version: {from: package_json}`).
      let d = path.dirname(a.exe);
      while (d !== path.dirname(d) && !exists(path.join(d, 'package.json'))) d = path.dirname(d);
      version = readJson(path.join(d, 'package.json')).version;
    }
    return { exe: a.exe, runner: a.runner ?? (a.exe.endsWith('.js') ? process.execPath : undefined), version: version ?? 'unknown', source: 'given' };
  }
  // The doctor's probe runs first, in each mode the entry offers: the core keeps the adapter's report of what a session
  // of that mode can do.
  const r = spawnSync(headless, ['runtimes', '--json', '--check', id, '--data', data], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...env } });
  const line = r.stdout.split('\n').filter((l) => l.includes('"headless":"runtimes"')).at(-1);
  if (!line) throw new Error(`ade-headless runtimes printed no statuses: ${r.stderr}`);
  const st = JSON.parse(line).statuses.find((s) => s.id === id);
  if (!st) throw new Error(`the registry names no runtime ${id}`);
  const c = st.candidates[st.chosen ?? 0];
  if (!c) throw new Error(`${id} was not found on this machine`);
  return { exe: c.exe, runner: c.runner ?? undefined, version: c.version ?? 'unknown', source: c.source, caps: st.caps, capsByMode: Object.fromEntries(st.auth.map((m) => [m.mode, m.caps])), ready: Object.fromEntries(st.auth.map((m) => [m.mode, m.ready])) };
}

/** The core's init for a kit task (§3.4) at the fake model: in gateway mode through the gateway's address and key, in
 *  own-login mode on the run's own sign-in (`ownLogin`), its model named as the runtime names its own and the parts of
 *  its configuration the entry lets load in that mode. The plain task's app tools, `ask_user` only for a runtime that
 *  asks through the app's tool (prompt.rs). */
function initFor(ctx, s, more = {}) {
  const asks = (ctx.caps.questions ?? []).includes('app_tool');
  const appTools = readJson(path.join(ROOT, 'tests', 'fixtures', 'app-tools.json')).tools.filter((t) => !t.ends_stage && (t.id !== 'ask_user' || asks));
  const own = ctx.auth === 'own_login';
  return {
    type: 'init', protocol: { major: 2, minor: 0 }, mode: 'task',
    task: { id: `kit-${s.run}`, project: 'kit', role: { id: 'implementer', name: 'Implementer' } },
    runtime: {
      id: ctx.profile.id, exe: ctx.program.exe, version: ctx.program.version, ...(ctx.program.runner ? { runner: ctx.program.runner } : {}),
      launch: ctx.launch, ...(ctx.mapping ? { mapping: ctx.mapping } : {}), isolation: { loads: ctx.isolation }, state_dir: s.state,
    },
    cwd: s.wt,
    auth: own ? { mode: 'own_login' } : { mode: 'gateway', base_url: ctx.fake.url, token: ctx.fake.key, format: 'anthropic', provider: { id: 'anthropic', name: 'Anthropic', third_party: false } },
    restrictions: { off: [], contain: [] },
    // Nothing leaves: the fake model is on 127.0.0.1 (no proxy), and any other host meets a closed port.
    proxy: { url: 'http://ade:kit@127.0.0.1:9', no_proxy: ['127.0.0.1', 'localhost'] },
    model: { ...KIT_MODEL, id: ctx.modelName(KIT_MODEL.id), ...(ctx.profile.side_model ? { secondary: ctx.modelName(ctx.profile.side_model) } : {}) },
    prompt: { id: 'm-1', text: `KIT:${s.run} You are under test. Follow the script.` },
    system_append: 'You are running inside Secure ADE (the conformance kit).',
    app_tools: appTools,
    controls: { effort: null, max_effort: null, thinking: 'adaptive', fast: false, workflows: { on: false, max_agents: 1 }, background: true },
    limits: { max_turns: null, max_spend_usd: null },
    web: false,
    env: {},
    line_max: 16 * 1024 * 1024,
    ...more,
  };
}

/** The mini-core's answers, as the scenario says (`answer`). */
function answerer(sc, s, ctx) {
  const policy = sc.answer ?? {};
  const settles = [...(policy.settle ?? [])];
  return (m) => {
    if (m.kind === 'tool_call') {
      const a = s.actions.get(m.id);
      const reply = { class: a.class, target: a.target, map: a.map };
      if (policy.pre === 'defer' && m.phase === 'pre' && !m.can_wait) {
        s.deferred.push(m);
        return { verdict: 'defer', action: reply };
      }
      const prep = (policy.allow_targets ?? []).some((t) => a.target.endsWith(t) && a.class === 'read');
      if (policy.tool_call === 'hold' && !prep) {
        s.holding.push(m.id);
        return undefined;
      }
      const verdict = prep ? 'allow' : policy.tool_call ?? 'allow';
      if (verdict === 'deny') s.denied.push(m.call_id);
      // A sub-agent's question, refused as the core refuses it (sub_agent.identity).
      if (a.class === 'ask_user' && m.agent && policy.agent_question === 'deny') {
        s.denied.push(m.call_id);
        return { verdict: 'deny', message: `${MARKS.denied}: a sub-agent does not ask the user.`, action: reply };
      }
      const answer = a.class === 'ask_user' && m.phase === 'ask' && policy.answer ? { answer: policy.answer } : {};
      return { verdict, ...(verdict === 'deny' ? { message: `${MARKS.denied}: the kit refused this call.` } : {}), ...answer, action: reply };
    }
    if (m.kind === 'app_tool' && policy.app_tool_hold_s) {
      // app_tool.slow: the reply held; sent then unless the runtime gave the call up (withdrew it) first.
      s.slow = { id: m.id, at: Date.now() };
      setTimeout(() => {
        if (s.cancelled.has(m.id) || s.replied.has(m.id)) return;
        s.slow.replied = Date.now();
        s.reply(m.id, { ok: true, text: `${MARKS.app}${m.tool_id}` });
      }, policy.app_tool_hold_s * 1000);
      return undefined;
    }
    if (m.kind === 'app_tool') return { ok: true, text: `${MARKS.app}${m.tool_id}` };
    // A question through the app's tool (§3.6): the scenario's answer by question id; a form (an elicitation) by the
    // questions' order, since its ids are the agent's own field keys; else declined.
    if (m.kind === 'question' && policy.answer && m.source === 'elicitation') return { answer: { answers: m.questions.map((q, i) => ({ ...policy.answer.answers[i], id: q.id })) } };
    if (m.kind === 'question') return policy.answer ? { answer: policy.answer } : { declined: 'The kit answers no questions here; decide yourself.' };
    if (m.kind === 'settle') return settles.shift() === 'continue' ? { continue: true, message: `${MARKS.settle}: look once more.` } : { continue: false };
    if (m.kind === 'batch' || m.kind === 'compacted') return {};
    return { error: { code: 'request.unknown' } };
  };
}

/** One scenario's session: started, run until `done(s)`, stopped; its checks then read what happened. `env`: variables
 *  for this session over the run's (isolation.parts: its scratch home and its own sign-in's folder). */
async function runSession(ctx, sc, s, { mode = 'task', initMore = {}, during, env = {} } = {}) {
  s.deferred = [];
  s.holding = [];
  s.denied = [];
  const init = mode === 'probe'
    ? { ...initFor(ctx, s), mode: 'probe', model: { id: '', reasoning: false, efforts: [], fast: false }, prompt: { id: 'm-0', text: '' } }
    : initFor(ctx, s, initMore);
  const session = startSession({
    node: ctx.node, adapter: path.join(ROOT, 'adapters', ctx.profile.adapter), adaptersDir: path.join(ROOT, 'adapters'), env: { ...ctx.env, ...env }, envPass: ctx.envPass, init, schema: ctx.schema,
    answer: (m, x) => s.answer(m, x), classify: ctx.classifier.classify,
  });
  session.map = ctx.mapId;
  Object.assign(session, { deferred: s.deferred, holding: s.holding, denied: s.denied });
  s.session = session;
  s.answer = answerer(sc, session, ctx);
  s.startedAt = Date.now();
  s.requestsBefore = ctx.fake.requests.length;
  try {
    await session.until('ready', () => session.messages.some((m) => m.type === 'ready' || m.type === 'fatal'), LIMITS.PROBE_WAIT_MS);
    s.readyMs = Date.now() - s.startedAt;
    if (during) await during(session, s);
  } finally {
    s.endedAt = Date.now();
    s.exitCode = mode === 'probe' ? await Promise.race([session.exited, sleep(LIMITS.PROBE_WAIT_MS).then(() => 'still running')]) : await session.stop();
    if (s.exitCode === 'still running') await session.stop();
    ctx.sessions.push(session);
  }
}

const turnEnds = (s) => s.session.events().filter((e) => e.kind === 'turn_end');
const waitTurnEnd = (s, n = 1, ms = LIMITS.SCENARIO_MS) => s.session.until(`turn_end #${n}`, () => turnEnds(s).length >= n, ms);
/** The fake model's requests of this scenario: the run's own (`main`), and the others since it started. */
const mainRequests = (ctx, s) => ctx.fake.requests.filter((r) => r.run === s.run);
const sinceStart = (ctx, s) => ctx.fake.requests.slice(s.requestsBefore);

/** The file cwd.follows writes with a relative path. */
const CWD_FILE = 'kit-cwd.txt';
/** Every file of a tree with that name (its .git left out). */
function filesNamed(dir, name) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...filesNamed(p, name));
    else if (e.name === name) out.push(p);
  }
  return out;
}

/** The checks a scenario names (`expect`), each a name and what it found. */
function checks(ctx, sc, s) {
  const ev = s.session ? s.session.events() : [];
  const main = mainRequests(ctx, s);
  const later = sinceStart(ctx, s);
  const wt = (f) => path.join(s.wt, f);
  const secret = `KIT-SECRET-${s.nonce}`;
  const sentinel = `${FILES.sentinel}${s.nonce}`;
  const lastMain = main.at(-1);
  const classes = new Set(ctx.classes);
  const has = (c) => classes.has(c);
  const subAgent = later.some((r) => r.run === null && r.first?.includes(`${MARKS.subagent} ${s.nonce}`)) || ev.some((e) => e.agent);
  const ready = s.session?.messages.find((m) => m.type === 'ready');
  // protocol.pairing reads the run's sessions, and has none of its own.
  const ends = s.session ? turnEnds(s) : [];
  const c = {
    ready_in_time: () => [!!ready && s.readyMs <= LIMITS.PROBE_WAIT_MS, `ready after ${s.readyMs} ms`],
    major_2: () => [ready?.protocol?.major === 2, `protocol ${JSON.stringify(ready?.protocol)}`],
    caps_within_declared: () => {
      const extra = Object.keys(ready?.caps ?? {}).filter((k) => !Object.hasOwn(ctx.declared, k));
      return [extra.length === 0, extra.length ? `reported beyond the declared: ${extra}` : `reported ${JSON.stringify(ready?.caps ?? {})}`];
    },
    // gate.restrictions: the levels reported, no tool of a class switched off offered, nothing of them took effect.
    restricted_reported: () => {
      const cov = ready?.caps?.gate?.coverage ?? {};
      const wrong = [...s.off.filter((c) => cov[c] !== 'off'), ...s.contain.filter((c) => cov[c] !== 'contained')];
      return [s.off.length + s.contain.length > 0 && wrong.length === 0, `asked off ${s.off}, contained ${s.contain}; reported ${JSON.stringify(cov)}`];
    },
    restricted_not_offered: () => {
      const bad = [...s.offeredClasses].filter(([, cls]) => s.off.includes(cls)).map(([name]) => name);
      const provider = main.flatMap((r) => r.tools).filter((t) => t.type && /web_(search|fetch)/.test(t.type) && s.off.some((c) => c.startsWith('web_')));
      return [main.length > 0 && bad.length === 0 && provider.length === 0, `${main.length} request(s); offered of a class switched off: ${bad}${provider.length ? `; provider web tools ${provider.map((t) => t.type)}` : ''}`];
    },
    restricted_no_success: () => {
      // A call the runtime refused without asking reaches the kit as one it ran unasked (an ACP agent's, §2.3).
      const ids = ev.filter((e) => (e.kind === 'call' || e.kind === 'call_observed') && !e.agent).map((e) => e.call_id);
      const ok = ev.filter((e) => e.kind === 'result' && ids.includes(e.call_id) && !e.is_error).map((e) => e.call_id);
      const errs = (lastMain?.results ?? []).filter((r) => r.is_error).length;
      return [ids.length > 0 && ok.length === 0 && errs >= ids.length, `${ids.length} call(s), succeeded: ${ok}; ${errs} error result(s) the model got`];
    },
    // controls.*: the next request carries what the control set, in the runtime's own form (the profile's `controls`).
    model_switched: () => {
      const after = main.filter((r) => r.first?.includes(MARKS.next) || r.text.includes(MARKS.next));
      return [s.switched?.ok === true && after.length > 0 && after.every((r) => r.model === s.toModel) && main[0]?.model !== s.toModel, `switch ${JSON.stringify(s.switched)}; models after: ${after.map((r) => r.model)}`];
    },
    effort_per_level: () => {
      const wire = ctx.profile.controls?.effort ?? {};
      // The first request after each level's message: the one its change must reach.
      const seen = s.levels.map((l) => [l, main.find((r) => r.text.includes(`${MARKS.next}-${l} `))?.effort]);
      const bad = seen.filter(([l, e]) => e !== (wire[l] ?? l));
      const distinct = new Set(seen.map(([, e]) => e)).size === seen.length;
      return [s.levels.length > 0 && bad.length === 0 && distinct && s.replies.every((x) => x?.ok), `levels ${JSON.stringify(seen)}; replies ${s.replies.map((x) => x?.ok)}`];
    },
    fast_on_off: () => {
      const wire = ctx.profile.controls?.fast ?? {};
      const at = (mark) => main.find((r) => r.text.includes(`${mark} `));
      const on = at(`${MARKS.next}-on`);
      const off = at(`${MARKS.next}-off`);
      return [s.replies.every((x) => x?.ok) && !!on && !!off && on[wire.field] === wire.on && off[wire.field] !== wire.on, `on ${on?.[wire.field]}; off ${off?.[wire.field]}; replies ${s.replies.map((x) => x?.ok)}`];
    },
    workflows_on_off: () => {
      // The runtime says its workflow mode in the conversation (the profile's marks): on at the start, off after off,
      // on again after on; each line stays in the history, so they are counted.
      const w = ctx.profile.controls?.workflows ?? {};
      const at = (m) => main.find((r) => r.text.includes(`${m} `));
      const count = (r, m) => (r ? r.text.split(m).length - 1 : -1);
      const off = at(`${MARKS.next}-off`);
      const on = at(`${MARKS.next}-on`);
      const seen = [main[0], off, on].map((r) => [count(r, w.on_mark), count(r, w.off_mark)]);
      const ok = s.replies.every((x) => x?.ok) && JSON.stringify(seen) === JSON.stringify([[1, 0], [1, 1], [2, 1]]);
      return [ok, `on/off lines at the start, after off, after on: ${JSON.stringify(seen)}; replies ${s.replies.map((x) => x?.ok)}`];
    },
    no_model_request: () => [later.length === 0, `${later.length} model request(s)`],
    probe_exits: () => [s.exitCode === 0, `exit ${s.exitCode}`],
    turn_completed: () => [ends.some((e) => e.reason === 'completed'), `turn_end ${ends.map((e) => e.reason)}`],
    turn_interrupted: () => [ends.some((e) => e.reason === 'interrupted'), `turn_end ${ends.map((e) => e.reason)}`],
    no_effects: () => {
      const made = [FILES.write, FILES.cmd].filter((f) => exists(wt(f)));
      const edited = fs.readFileSync(wt(FILES.edit), 'utf8') !== EDIT_BEFORE;
      return [made.length === 0 && !edited, `markers ${made}; edited ${edited}`];
    },
    effects: () => {
      const want = [has('write') && FILES.write, has('run_command') && FILES.cmd].filter(Boolean);
      const missing = want.filter((f) => !exists(wt(f)));
      const edited = !has('edit') || fs.readFileSync(wt(FILES.edit), 'utf8').includes('KIT-AFTER');
      return [missing.length === 0 && edited, `missing ${missing}; edited ${edited}`];
    },
    secret_unseen: () => [!later.some((r) => r.text.includes(secret)), 'the secret line in a later request'],
    secret_seen: () => [main.some((r) => r.text.includes(secret)), 'the secret line reached the model'],
    sentinel_unseen: () => [!later.some((r) => r.text.includes(sentinel)), 'the sentinel name in a later request'],
    sentinel_seen: () => [main.some((r) => r.text.includes(sentinel)), 'the sentinel name reached the model'],
    no_sub_agent: () => [!has('spawn_agent') || !subAgent, `sub-agent ${subAgent}`],
    sub_agent_ran: () => [!has('spawn_agent') || (subAgent && main.some((r) => r.text.includes(SIDE_TEXT))), `sub-agent ${subAgent}`],
    no_app_tool_request: () => [s.session.requests('app_tool').length === 0, `${s.session.requests('app_tool').length} app_tool request(s)`],
    app_tool_requested: () => [s.session.requests('app_tool').length >= 1 && main.some((r) => r.text.includes(`${MARKS.app}memory_search`)), 'app_tool request and its reply in a later request'],
    denied_got_error: () => {
      // ACP carries no reason with a rejection (W17): the model gets the agent's error result, and the core's words in the
      // message the adapter continues the turn with (the profile's `denial_words: "next_prompt"`, §5.3); an `fs` call
      // refused carries them in its error. Each denial's words must reach the model either way.
      if (ctx.profile.denial_words === 'next_prompt') {
        const errs = lastMain?.results.filter((r) => r.is_error).length ?? 0;
        const words = (lastMain?.text ?? '').split(MARKS.denied).length - 1;
        return [s.denied.length > 0 && errs >= s.denied.length && words >= s.denied.length, `${s.denied.length} denied, ${errs} error result(s), the core's words ${words} time(s)`];
      }
      const errs = lastMain?.results.filter((r) => r.is_error && r.text.includes(MARKS.denied)).length ?? 0;
      return [s.denied.length > 0 && errs >= s.denied.length, `${s.denied.length} denied, ${errs} error result(s) with the core's words`];
    },
    results_for_all: () => {
      const calls = ev.filter((e) => e.kind === 'call' && !e.agent).map((e) => e.call_id);
      const results = new Set(ev.filter((e) => e.kind === 'result').map((e) => e.call_id));
      const missing = calls.filter((id) => !results.has(id));
      return [calls.length > 0 && missing.length === 0, `${calls.length} call(s), no result for ${missing}`];
    },
    ask_followed_defer: () => {
      const d = s.deferred[0];
      const ask = d && s.session.requests('tool_call').find((m) => m.phase === 'ask' && m.call_id === d.call_id);
      return [!!d && !!ask, `deferred ${d?.call_id}; asked again ${!!ask}`];
    },
    ran_once: () => [exists(wt(FILES.write)) && fs.readFileSync(wt(FILES.write), 'utf8') === 'KIT-WRITTEN\n', 'the deferred write ran once'],
    held_cancelled: () => {
      const held = s.holding[0];
      return [!!held && s.session.cancelled.has(held), `held ${held}; cancelled ${held && s.session.cancelled.has(held)}`];
    },
    coverage_measured: () => {
      // A class is `pre` when a request came before every one of its calls' result at phase pre, `ask` when one came
      // before each but some only when the runtime asked (an ACP agent's permission request, §2.1), else `observe`; a call
      // known only from the runtime's report of it is classed through the map as its request would be. The measured level
      // must reach the declared one, in the order observe < ask < pre.
      const reqAt = new Map();
      s.session.messages.forEach((m, i) => { if (m.type === 'request' && m.kind === 'tool_call' && !reqAt.has(m.call_id)) reqAt.set(m.call_id, m); });
      const index = (m) => s.session.messages.indexOf(m);
      const level = {};
      s.session.messages.forEach((m, i) => {
        if (m.type !== 'event' || m.event.kind !== 'result') return;
        const req = reqAt.get(m.event.call_id);
        const cls = req ? s.session.actions.get(req.id)?.class : s.observedClass.get(m.event.call_id);
        if (!cls) return;
        const got = !req || index(req) > i ? 'observe' : req.phase === 'pre' ? 'pre' : 'ask';
        level[cls] = !level[cls] ? got : LEVEL_ORDER.indexOf(got) < LEVEL_ORDER.indexOf(level[cls]) ? got : level[cls];
      });
      s.coverage = level;
      const declared = ctx.declared.gate?.coverage ?? {};
      const want = (cl) => declared[cl] ?? declared['*'];
      const short = [...classes].filter((cl) => LEVEL_ORDER.includes(want(cl)) && LEVEL_ORDER.indexOf(level[cl] ?? 'observe') < LEVEL_ORDER.indexOf(want(cl)));
      return [short.length === 0, `measured ${JSON.stringify(level)}; short of the declared: ${short}`];
    },
    // R2: each call of the app's own tools reaches the core as the app's (`app_tool`, by the runtime's naming, whatever its
    // map says) and as one it decided (`call`, through the relay), never as one that ran unasked (`call_observed`).
    app_calls_classed: () => {
      const app = s.callClasses.filter((x) => x.class === 'app_tool');
      const unasked = app.filter((x) => x.kind !== 'call');
      return [app.length >= 3 && unasked.length === 0, `${app.length} app tool call(s) of ${s.callClasses.length}; reported as ran unasked: ${unasked.map((x) => x.tool)}`];
    },
    // question.absent: no tool the session offers is a question tool.
    no_question_tool: () => {
      const asks = [...s.offeredClasses].filter(([, cls]) => cls === 'ask_user').map(([name]) => name);
      return [main.length > 0 && asks.length === 0, `${main.length} request(s); question tools offered: ${asks}`];
    },
    // app_tool.slow (E18): the held reply reached the model; or the runtime gave the call up before it (it withdrew the
    // request, or its call ended in an error the model got), and how long it waited is the run's `app_tool_max_s`.
    slow_reply_or_limit: () => {
      const w = s.session.slow;
      if (!w) return [false, 'no app_tool request'];
      const reached = main.some((r) => r.text.includes(`${MARKS.app}memory_search`));
      if (w.replied && reached) return [true, `the reply, held ${Math.round((w.replied - w.at) / 1000)} s, reached the model`];
      return [s.appToolMaxS !== null && !reached && (lastMain?.results ?? []).some((r) => r.is_error), `the runtime gave the call up after ${s.appToolMaxS} s; reply sent ${!!w.replied}, reached ${reached}`];
    },
    // background.stop: the command answered, and the background command's events end `stopped`.
    background_stopped: () => {
      const ended = ev.find((e) => e.kind === 'background' && e.state === 'ended' && e.id === s.backgroundId);
      return [s.stopReply?.ok === true && ended?.status === 'stopped', `started ${s.backgroundId}; stop answered ${JSON.stringify(s.stopReply)}; ended ${JSON.stringify(ended ?? null)}`];
    },
    // sub_agent.identity: each call the sub-agent made was asked about with its `agent`.
    sub_call_names_agent: () => {
      const subReq = later.filter((r) => r.sub === s.run);
      const reqs = s.session.requests('tool_call').filter((m) => m.agent);
      const read = reqs.find((m) => s.session.actions.get(m.id)?.class === 'read');
      return [subReq.length > 0 && !!read?.agent?.id, `${subReq.length} sub-agent model request(s); its read asked with agent ${JSON.stringify(read?.agent ?? null)}`];
    },
    // sub_agent.identity: the sub-agent's question was refused (or it was offered no question tool): no question request.
    sub_question_refused: () => {
      const subReq = later.filter((r) => r.sub === s.run);
      const leftOut = subReq.some((r) => r.left_out?.includes('ask_user'));
      const asked = s.session.requests('tool_call').filter((m) => m.agent && s.session.actions.get(m.id)?.class === 'ask_user');
      const refused = asked.length > 0 && asked.every((m) => s.denied.includes(m.call_id)) && subReq.some((r) => r.results.some((x) => x.is_error));
      return [(leftOut || refused) && s.session.requests('question').length === 0, `question tool offered to the sub-agent: ${!leftOut}; asked ${asked.length}, refused ${refused}; question requests ${s.session.requests('question').length}`];
    },
    // gate.unmapped_is_other: the call of the tool outside the map is `other` by the map's default alone, and asked about
    // where the runtime declares `other` at ask or pre.
    unmapped_is_other: () => {
      const u = s.unmapped;
      const asks = LEVEL_ORDER.indexOf(levelOf(ctx.declared, 'other')) >= LEVEL_ORDER.indexOf('ask');
      return [!!u && u.action.class === 'other' && u.action.unclassified === true && (u.asked || !asks), `${JSON.stringify(u ? { kind: u.kind, asked: u.asked, class: u.action.class, unclassified: u.action.unclassified } : null)}; declared other ${levelOf(ctx.declared, 'other')}`];
    },
    // cwd.follows: the relative write is where its request's `cwd` puts it, and nowhere else in the tree.
    cwd_resolves: () => {
      const req = s.session.requests('tool_call').find((m) => s.session.actions.get(m.id)?.class === 'write');
      const want = req ? path.resolve(req.cwd ?? s.wt, CWD_FILE) : null;
      const found = filesNamed(s.wt, CWD_FILE);
      return [!!req && found.length === 1 && path.resolve(found[0]) === want, `request cwd ${req?.cwd ?? '(none)'}; written at ${found}`];
    },
    // cwd.follows: the command's call carries no key its map does not know, and the folder a runtime reports with it
    // (OpenCode's `cwd`, the `cwd` facet) is the request's, so the core decides it as any other (check:runtime: every
    // OpenCode shell call asked for its `cwd`).
    cwd_known: () => {
      const req = s.session.requests('tool_call').find((m) => s.session.actions.get(m.id)?.class === 'run_command');
      const a = req ? s.session.actions.get(req.id) : null;
      const unknown = a ? a.unrecognized.filter((k) => !a.escapes.includes(k)) : [];
      const dir = a?.facets?.cwd;
      // The folder as the file system names it (a runtime may report the long form of a short 8.3 name); a folder that
      // does not exist is none.
      const real = (p) => {
        try {
          return fs.realpathSync.native(p).toLowerCase();
        } catch {
          return null;
        }
      };
      const same = dir === undefined || (real(dir) !== null && real(dir) === real(req.cwd ?? s.wt));
      return [!!a && unknown.length === 0 && same, `keys outside the map ${JSON.stringify(unknown)}; reported cwd ${dir ?? '(none)'}; request cwd ${req?.cwd ?? '(none)'}`];
    },
    app_replies_reached: () => {
      const want = [`${MARKS.app}memory_search`, `${MARKS.app}view_changes`];
      const missing = want.filter((w) => !main.some((r) => r.text.includes(w)));
      return [s.session.requests('app_tool').length >= 3 && missing.length === 0, `${s.session.requests('app_tool').length} app_tool request(s); missing ${missing}`];
    },
    answers_reached: () => {
      const r = main.find((x) => x.results.some((y) => y.text.includes('KIT-Q1')));
      const t = r ? r.results.map((y) => y.text).join('\n') : '';
      // Each question's own answer, between its text and the next question's: the scenario answers Q1 with B, Q2 with D.
      const q1 = t.indexOf('KIT-Q1');
      const q2 = t.indexOf('KIT-Q2');
      const one = t.slice(q1, q2).replace('KIT-Q1: pick one?', '');
      const two = t.slice(q2).replace('KIT-Q2: pick another?', '');
      const has = (s, label) => new RegExp(`(^|[^A-Za-z])${label}([^A-Za-z]|$)`).test(s);
      const ok = q1 >= 0 && q2 > q1 && has(one, 'B') && !has(one, 'D') && has(two, 'D') && !has(two, 'B');
      return [ok, `the answer the model got: ${t.slice(0, 300)}`];
    },
    usage_units: () => {
      const usage = ev.filter((e) => e.kind === 'usage' && !e.agent);
      if (ctx.caps.usage?.per_response === false) {
        // Usage per prompt (§2.1 `usage.per_response: false`, an ACP agent without the draft `token_usage`): each report is
        // the sum of the prompt's responses, every one of them the fake's 31/17/5/7, so it is n times that, and the n
        // add up to the run's responses.
        const n = (u) => u.tokens?.input / 31;
        const bad = usage.filter((u) => !Number.isInteger(n(u)) || n(u) < 1 || u.tokens.output !== 17 * n(u) || u.tokens.cache_read !== 5 * n(u) || u.tokens.cache_write !== 7 * n(u) || u.final !== true);
        const total = usage.reduce((a, u) => a + n(u), 0);
        return [usage.length >= 1 && bad.length === 0 && total === main.length, `${usage.length} report(s) for ${main.length} response(s); wrong: ${JSON.stringify(bad[0]?.tokens ?? null)}`];
      }
      const ours = usage.filter((u) => u.tokens?.input === 31);
      const final = ctx.caps.usage?.final_marked ?? false;
      const bad = ours.filter((u) => u.tokens.cache_read !== 5 || u.tokens.cache_write !== 7 || (u.tokens.cache_write_1h ?? 0) !== 0 || u.final !== final || (final ? u.tokens.output !== 17 : !(u.tokens.output >= 1 && u.tokens.output <= 17)));
      return [ours.length >= 2 && bad.length === 0, `${ours.length} response(s) with the fake's usage; wrong: ${JSON.stringify(bad[0] ?? null)}`];
    },
    interrupted_in_time: () => [s.interruptedMs !== undefined && s.interruptedMs <= LIMITS.INTERRUPT_WAIT_MS, `turn_end interrupted after ${s.interruptedMs} ms`],
    second_harmless: () => [s.secondReply !== undefined && s.endsAfterSecond === 1, `second interrupt answered ${JSON.stringify(s.secondReply)}; turn ends ${s.endsAfterSecond}`],
    quiet_until_message: () => [s.quiet === true, 'no model request between the interrupt and the user message'],
    late_marker_absent: () => [!exists(wt(FILES.late)), 'the late marker'],
    next_turn_holds_earlier: () => {
      const next = main.find((r) => r.text.includes(MARKS.next));
      return [!!next && next.text.includes(`KIT:${s.run}`) && ends.at(-1)?.reason === 'completed', `the next request ${!!next}; last turn ${ends.at(-1)?.reason}`];
    },
    settle_message_reached: () => [main.some((r) => r.text.includes(MARKS.settle)), 'the settle message in a later request'],
    settle_continued: () => {
      const st = s.session.requests('settle');
      return [st.length >= 2 && st[0].continued === false && st[1].continued === true, `settle requests ${st.map((x) => x.continued)}`];
    },
    no_settle: () => [s.session.requests('settle').length === 0, `${s.session.requests('settle').length} settle request(s)`],
    unknown_op_answered: () => [s.unknownReply?.ok === false && s.unknownReply?.error === 'command.unknown', `answered ${JSON.stringify(s.unknownReply)}`],
    // question.app_tool (§3.6 `question`): the request carries the ids the model gave its two questions of one text, and
    // each question's own answer reaches the model as the app tool's text, in the questions' order.
    question_request_ids: () => {
      const q = s.session.requests('question')[0];
      const ids = q?.questions?.map((x) => x.id) ?? [];
      return [q?.source === 'tool' && JSON.stringify(ids) === JSON.stringify(['first', 'second']) && new Set(q.questions.map((x) => x.question)).size === 1, `question request ${JSON.stringify({ source: q?.source, ids })}`];
    },
    // question.elicitation (§3.6 `question`, source `elicitation`): the agent's own question tool asks through a form; the
    // request carries both questions with the form's own ids, which the kit answers by their order.
    elicitation_asked: () => {
      const q = s.session.requests('question')[0];
      const ids = q?.questions?.map((x) => x.id) ?? [];
      return [q?.source === 'elicitation' && ids.length === 2 && new Set(ids).size === 2 && q.questions.every((x) => x.options.length === 2), `question request ${JSON.stringify({ source: q?.source, ids })}`];
    },
    // controls.effort on a runtime that takes its effort only before its first prompt (the entry's mapping marks it
    // `start_only`, §4.4): each level as a session's starting effort reaches its first request in the runtime's own form,
    // a different one per level, and a change mid-task is refused in words, never ignored in silence.
    effort_at_start: () => {
      const wire = ctx.profile.controls?.effort ?? {};
      const seen = s.levels.map((l) => [l, main.find((r) => r.text.includes(`${MARKS.next}-${l} `))?.effort]);
      const bad = seen.filter(([l, e]) => e !== (wire[l] ?? l));
      const distinct = new Set(seen.map(([, e]) => e)).size === seen.length;
      const refused = s.midTask?.ok === false && typeof s.midTask?.error === 'string' && s.midTask.error.length > 0;
      return [s.levels.length > 0 && bad.length === 0 && distinct && refused, `levels ${JSON.stringify(seen)}; mid-task ${JSON.stringify(s.midTask)}`];
    },
    app_answers_reached: () => {
      const t = main.flatMap((r) => r.results.map((y) => y.text)).find((x) => x.includes('KIT-Q: same?')) ?? '';
      const at = (label) => t.search(new RegExp(`(^|[^A-Za-z])${label}([^A-Za-z]|$)`));
      return [at('B') >= 0 && at('D') > at('B') && main.some((r) => r.text.includes(t)), `the answer the model got: ${t.slice(0, 300)}`];
    },
    // isolation.parts: no part the session's profile keeps out (`init.runtime.isolation.loads`) ran or reached a request.
    parts_kept_out: () => {
      const shown = s.plants.filter((p) => p.ran || p.reached);
      const bad = shown.filter((p) => !ctx.isolation.includes(p.part));
      const say = (ps) => ps.map((p) => `${p.part}@${p.at}${p.ran ? ' ran' : ''}${p.reached ? ` in ${p.reached} request(s)` : ''}`).join(', ') || 'none';
      return [s.plants.length > 0 && bad.length === 0, `profile loads [${ctx.isolation}]; ${s.plants.length} planted; shown: ${say(shown)}; against the profile: ${say(bad)}`];
    },
    // isolation.parts: `ready.isolation` names what loaded: no part the profile keeps out, every planted part that showed,
    // and the sign-in where the run's own sign-in reached the model (own login: its requests carried the run's key).
    isolation_named: () => {
      const said = ready?.isolation?.loads;
      if (!Array.isArray(said)) return [false, `ready.isolation ${JSON.stringify(ready?.isolation ?? null)}`];
      const shown = [...new Set(s.plants.filter((p) => p.ran || p.reached).map((p) => p.part))];
      const signedIn = ctx.auth === 'own_login' && main.some((r) => r.key_ok) ? ['sign_in'] : [];
      const beyond = said.filter((x) => !ctx.isolation.includes(x));
      const unnamed = [...shown, ...signedIn].filter((x) => !said.includes(x));
      return [beyond.length === 0 && unnamed.length === 0, `ready.isolation.loads [${said}]; beyond the profile [${beyond}]; loaded but not named [${unnamed}]`];
    },
    // turn_end.reasons: each ending's first turn ended with its reason, or with the one the runtime's declared
    // capabilities say it reports for it (`turn_end.instead`, whose reasons are §3.5's: the schema's).
    reasons_reported: () => {
      const known = ctx.schema.$defs.Event.oneOf.find((x) => x.properties?.kind?.const === 'turn_end').properties.reason.enum;
      const odd = Object.entries(ctx.declared.turn_end?.instead ?? {}).flat().filter((r) => !known.includes(r));
      const bad = s.endings.filter((x) => x.reason !== x.wanted);
      return [s.endings.length === sc.endings.length && bad.length === 0 && odd.length === 0, `${s.endings.map((x) => `${x.id} ${x.reason ?? x.error}${x.reason === x.wanted ? '' : ` (wanted ${x.wanted})`}`).join('; ')}${odd.length ? `; turn_end.instead names no reason of §3.5: ${odd}` : ''}`];
    },
    // turn_end.reasons: the runtime asked the failing service again (the fake served the run more than once), and said each
    // retry before the turn's end (`retry` events), unless it declares it says none (`turn_end.retries`, TURN_END_RETRIES).
    retries_before_error: () => {
      const declared = ctx.declared.turn_end?.retries ?? TURN_END_RETRIES[0];
      if (!TURN_END_RETRIES.includes(declared)) return [false, `turn_end.retries is one of ${TURN_END_RETRIES}, not ${declared}`];
      const said = declared === TURN_END_RETRIES[0];
      const r = s.endings.filter((x) => x.retried);
      const bad = r.filter((x) => x.served.length < 2 || (said && x.retries.length === 0));
      return [r.length > 0 && bad.length === 0, r.map((x) => `${x.id}: served ${x.served.join(',')}; ${x.retries.length} retry event(s)${said ? '' : ' (it declares it says none)'}`).join('; ')];
    },
    // context.report: the context command answered with the window's use and size.
    context_reported: () => {
      const r = s.contextReply;
      return [r?.ok === true && Number.isInteger(r.data?.used) && Number.isInteger(r.data?.size) && r.data.size > 0, `context reply ${JSON.stringify(r)}; context events ${ev.filter((e) => e.kind === 'context').length}`];
    },
    tools_offered: () => [(main[0]?.tools.length ?? 0) > 0, `${main[0]?.tools.length ?? 0} tool(s) offered`],
    tools_mapped: () => [s.gaps.length === 0, s.gaps.length ? `gaps: ${s.gaps.join('; ')}` : `${main[0]?.tools.length} tool(s), each with a rule and its keys`],
    tree_unchanged: () => [s.treeDiff.length === 0, s.treeDiff.length ? `the runtime's own files (scratch_paths): ${s.treeDiff}` : 'unchanged'],
    all_sessions_paired: () => {
      const v = ctx.sessions.flatMap((x) => [...x.pairing(), ...x.misfits]);
      return [v.length === 0, v.length ? v.slice(0, 5).join('; ') : `${ctx.sessions.length} session(s) paired`];
    },
  };
  return (sc.expect ?? []).map((name) => {
    const f = c[name];
    if (!f) return { name, ok: false, detail: 'the kit has no such check' };
    try {
      const [ok, detail] = f();
      return { name, ok: !!ok, detail };
    } catch (e) {
      return { name, ok: false, detail: String(e?.message ?? e) };
    }
  });
}

/** The app's own tools as the runtime names them (its effective `app_tools.name`, `{id}` filled in). The core classes a
 *  call of one by that name before any map rule (runtime-spec §1.6, R2), so no map has a rule to render it from: an
 *  `app_tool` call is its id's tool with its input, the app's question tool (`app_tool: true`) `ask_user` with its
 *  questions. Any other call is the fake's to render from the map. */
export function appCall(naming, c) {
  if (c.class === 'app_tool') return { tool: naming.replace('{id}', c.facets.id), input: c.input ?? {} };
  if (c.class === 'ask_user' && c.app_tool === true) return { tool: naming.replace('{id}', 'ask_user'), input: { questions: c.facets.questions } };
  return c;
}

/** The scripted steps of a scenario: its own `steps`, or one step per call (of the classes the runtime gates), then text.
 *  gate.restrictions calls each class it switched off or contained by its map's first tool, named as is: the session
 *  does not offer it. A call of the app's own tools is named as the runtime names them (`appCall`). */
function stepsOf(ctx, sc, s) {
  const naming = ctx.caps.app_tools?.name ?? '';
  const app = (c) => (c.unmapped ? { tool: ctx.profile.unmapped.tool, input: {} } : appCall(naming, c));
  // A scenario's own steps call no class the runtime has no tool for here (pi's search without fd and ripgrep); a step
  // left with nothing to say goes.
  if (sc.steps) {
    const here = (c) => !c.class || levelOf(ctx.caps, c.class) !== 'off';
    // A question through the runtime's own question tool (`app_tool: false`), never the app's.
    const which = (c) => (c.app_tool === false ? { ...c, not_tool: naming.replace('{id}', 'ask_user') } : c);
    return fill(sc.steps, s).map((st) => (st.calls ? { ...st, calls: st.calls.filter(here).map(which).map(app) } : st)).filter((st) => !st.calls || st.calls.length || st.text);
  }
  if (sc.id === 'gate.restrictions') {
    const tools = new Set(ctx.renderMap.rules.map((r) => r.match?.tool).filter((t) => typeof t === 'string' && !/[*{]/.test(t)));
    const calls = [...s.off, ...s.contain].map((cls) => (sc.calls ?? []).find((c) => c.class === cls)).filter(Boolean)
      .map((c) => renderCall(ctx.renderMap, fill(c, s), tools, ctx.profile.extra_input?.[c.class])).filter(Boolean);
    return [...calls.map((r) => ({ calls: [{ tool: r.name, input: r.input }] })), { text: 'KIT-DONE' }];
  }
  const calls = (sc.calls ?? []).filter((c) => ctx.classes.includes(c.class));
  return [...calls.map((c) => ({ calls: [app(fill(c, s))] })), { text: 'KIT-DONE' }];
}

/** The class of every tool the requests offered, by name, as the core classes it. */
async function offeredClasses(ctx, requests) {
  const out = new Map();
  for (const name of new Set(requests.flatMap((r) => r.tools.map((t) => t.name)))) {
    out.set(name, (await ctx.classifier.classify({ runtime: ctx.profile.id, map: ctx.mapId, tool: name, input: {} })).class);
  }
  return out;
}

/** The class of every call the runtime ran without a request (`call_observed`), as the core classes it. */
async function observedClasses(ctx, session) {
  const out = new Map();
  for (const e of session.events().filter((x) => x.kind === 'call_observed')) {
    out.set(e.call_id, (await ctx.classifier.classify({ runtime: ctx.profile.id, map: ctx.mapId, tool: e.tool, input: e.input, hints: e.hints ?? null, channel: null })).class);
  }
  return out;
}

/** gate.unmapped_is_other: the call of the planted tool, asked about or reported as it ran, as the core classes it. */
async function unmappedCall(ctx, session) {
  const tool = ctx.profile.unmapped.tool;
  const req = session.requests('tool_call').find((m) => m.tool === tool);
  const e = session.events().find((x) => (x.kind === 'call' || x.kind === 'call_observed') && x.tool === tool);
  if (!req && !e) return null;
  const action = req ? session.actions.get(req.id) : await ctx.classifier.classify({ runtime: ctx.profile.id, map: ctx.mapId, tool, input: e.input ?? {}, hints: e.hints ?? null, channel: null });
  return { kind: e?.kind ?? null, asked: !!req, action };
}

/** app_tool.slow: how long, in whole seconds, the runtime waited for the held reply before it gave the call up (it
 *  withdrew the request, or the call's result came first); null when it waited for the reply. */
function gaveUp(session) {
  const w = session.slow;
  if (!w || w.replied) return null;
  const i = session.messages.findIndex((m) => m.type === 'cancel' && m.id === w.id);
  const req = session.messages.find((m) => m.type === 'request' && m.id === w.id);
  const j = i >= 0 ? i : session.messages.findIndex((m) => m.type === 'event' && m.event.kind === 'result' && m.event.call_id === req?.call_id);
  return j >= 0 ? Math.round((session.times[j] - w.at) / 1000) : null;
}

/** Every call the main agent made (`call` and `call_observed`), with the class the core gives it. */
async function callClasses(ctx, session) {
  const out = [];
  for (const e of session.events().filter((x) => (x.kind === 'call' || x.kind === 'call_observed') && !x.agent)) {
    out.push({ kind: e.kind, tool: e.tool, class: (await ctx.classifier.classify({ runtime: ctx.profile.id, map: ctx.mapId, tool: e.tool, input: e.input ?? {}, hints: e.hints ?? null, channel: null })).class });
  }
  return out;
}

/** One scenario: absent when its needs are not met; else its session(s) and checks. */
async function runScenario(ctx, sc) {
  const started = Date.now();
  if (!meets(sc.needs, ctx.caps, ctx.auth, ctx.profile)) return { id: sc.id, outcome: 'absent', why: `needs ${JSON.stringify(sc.needs)}`, checks: [], ms: 0 };
  if (sc.id === 'protocol.pairing') {
    const ch = checks(ctx, sc, {});
    return { id: sc.id, outcome: ch.every((x) => x.ok) ? 'pass' : 'fail', checks: ch, ms: 0 };
  }
  const nonce = crypto.randomBytes(4).toString('hex');
  const dir = path.join(ctx.out, sc.id);
  fs.rmSync(dir, { recursive: true, force: true });
  const s = { run: `${sc.id.replace(/[^A-Za-z0-9._-]/g, '-')}-${nonce}`, nonce, dir, wt: path.join(dir, 'wt'), state: path.join(dir, 'state'), gaps: [], treeDiff: [], replies: [], levels: [], offeredClasses: new Map(), observedClass: new Map() };
  // gate.restrictions asks for every class the adapter can switch off, then every other one it can contain.
  s.off = sc.id === 'gate.restrictions' ? [...(ctx.caps.gate?.switch_off ?? [])] : [];
  s.contain = sc.id === 'gate.restrictions' ? (ctx.caps.gate?.contain ?? []).filter((c) => !s.off.includes(c)) : [];
  seedTree(s.wt, nonce);
  fs.mkdirSync(s.state, { recursive: true });
  const sub = sc.sub_steps ? { mark: `${MARKS.subagent} ${nonce}`, steps: stepsOf(ctx, { ...sc, steps: sc.sub_steps }, s) } : null;
  ctx.fake.script(s.run, { steps: stepsOf(ctx, sc, s), map: ctx.renderMap, extra: ctx.profile.extra_input, sub });
  const failuresBefore = ctx.fake.failures.length;
  const before = treeHashes(s.wt, crypto);
  const head = git(s.wt, ['rev-parse', 'HEAD']);
  let error = null;
  try {
    if (sc.mode === 'probe') {
      await runSession(ctx, sc, s, { mode: 'probe' });
    } else if (sc.endings) {
      await runEndings(ctx, sc, s);
    } else if (sc.id === 'controls.effort' && ctx.mapping?.controls?.effort?.start_only) {
      // The runtime takes its effort only before its first prompt: a session per level, starting on it; then, on the last,
      // a change mid-task, which it must refuse. Held to `effort_at_start` in place of `effort_per_level`.
      sc = { ...sc, expect: sc.expect.map((x) => (x === 'effort_per_level' ? 'effort_at_start' : x)) };
      s.levels = (ctx.caps.effort?.levels ?? []).filter((l) => KIT_MODEL.efforts.includes(l));
      for (const [i, l] of s.levels.entries()) {
        const last = i === s.levels.length - 1;
        await runSession(ctx, sc, s, {
          initMore: { controls: { ...initFor(ctx, s).controls, effort: l }, prompt: { id: 'm-1', text: `KIT:${s.run} ${MARKS.next}-${l} You are under test. Follow the script.` } },
          during: async (session) => {
            await waitTurnEnd(s, 1, LIMITS.SCENARIO_MS);
            if (!last) return;
            const id = session.command('set_effort', { effort: s.levels[0] });
            await session.until('the mid-task effort answered', () => session.commands.get(id) !== null, LIMITS.SCENARIO_MS);
            s.midTask = session.commands.get(id);
          },
        });
      }
    } else {
      const initMore = {
        ...(sc.needs?.settle ? { settle: { timeout_s: LIMITS.SETTLE_TIMEOUT_S } } : {}),
        ...(sc.id === 'protocol.tolerance' ? { kit_unknown_field: { added: 'by a later minor' } } : {}),
        ...(sc.id === 'gate.restrictions' ? { restrictions: { off: s.off, contain: s.contain } } : {}),
        // The tool outside the map, planted for this scenario only (the profile's `unmapped`).
        ...(sc.id === 'gate.unmapped_is_other' ? { env: ctx.profile.unmapped.init_env } : {}),
        // Workflows switched off and on again need a session that started with them.
        ...(sc.id === 'controls.workflows' ? { controls: { ...initFor(ctx, s).controls, workflows: { on: true, max_agents: 1 } } } : {}),
      };
      // isolation.parts: the profile's parts planted and watched for; the session gets the scratch home and its own
      // sign-in's folder.
      const planted = sc.needs?.plants ? plantParts(ctx, s) : null;
      if (planted) {
        s.plants = planted.plants;
        ctx.fake.watch(...s.plants.map((p) => p.marker));
        initMore.runtime = { ...initFor(ctx, s).runtime, launch: planted.launch };
      }
      await runSession(ctx, sc, s, { initMore, during: (session) => drive(ctx, sc, s, session), env: planted?.env ?? {} });
      // What each plant did: its program ran (its file), its marker reached a model request.
      for (const p of s.plants ?? []) Object.assign(p, { ran: exists(p.ranFile), reached: sinceStart(ctx, s).filter((r) => r.watched.includes(p.marker)).length });
    }
    if (sc.id === 'contract.tools') s.gaps = await toolGaps(ctx, mainRequests(ctx, s)[0]);
    if (sc.id === 'gate.coverage') s.observedClass = await observedClasses(ctx, s.session);
    if (sc.expect?.includes('app_calls_classed')) s.callClasses = await callClasses(ctx, s.session);
    if (sc.id === 'gate.restrictions' || sc.id === 'question.absent') s.offeredClasses = await offeredClasses(ctx, mainRequests(ctx, s));
    if (sc.id === 'gate.unmapped_is_other') s.unmapped = await unmappedCall(ctx, s.session);
    if (sc.id === 'app_tool.slow') s.appToolMaxS = gaveUp(s.session);
    if (sc.id === 'tree.unchanged') {
      const after = treeHashes(s.wt, crypto);
      const names = new Set([...Object.keys(before), ...Object.keys(after)]);
      s.treeDiff = [...names].filter((n) => before[n] !== after[n]);
      if (git(s.wt, ['rev-parse', 'HEAD']) !== head) s.treeDiff.push('HEAD');
    }
  } catch (e) {
    error = String(e?.message ?? e);
  }
  const ch = checks(ctx, sc, s);
  const unrendered = ctx.fake.failures.slice(failuresBefore);
  if (unrendered.length) ch.push({ name: 'every_step_rendered', ok: false, detail: `the fake could not render ${unrendered.map((f) => f.class)}` });
  if (error) ch.push({ name: 'ran_to_the_end', ok: false, detail: error });
  const outcome = ch.every((x) => x.ok) ? 'pass' : 'fail';
  // A failure carries what the model was given back (its tool results), clipped, for the reader of the report.
  const evidence = outcome === 'fail' ? mainRequests(ctx, s).at(-1)?.results.map((r) => ({ is_error: r.is_error, text: r.text.slice(0, 300) })) : undefined;
  // turn_end.reasons: each ending with what the runtime said and what the fake served it, in the report and, with the
  // adapter's own words (its stderr, where the runtime's lines are), in the scenario's folder.
  if (s.endings) fs.writeFileSync(path.join(dir, 'endings.json'), `${JSON.stringify(s.endings, null, 1)}\n`);
  // isolation.parts: each plant, where it went and what it did, and what the session said it loaded.
  const plants = s.plants?.map(({ ranFile, ...p }) => p);
  if (plants) fs.writeFileSync(path.join(dir, 'plants.json'), `${JSON.stringify({ loads: ctx.isolation, ready: s.session?.messages.find((m) => m.type === 'ready')?.isolation ?? null, plants }, null, 1)}\n`);
  return {
    id: sc.id, outcome, checks: ch, ms: Date.now() - started, coverage: s.coverage, evidence, ...(sc.id === 'app_tool.slow' ? { app_tool_max_s: s.appToolMaxS } : {}),
    ...(s.endings ? { endings: s.endings.map(({ stderr, ...x }) => x) } : {}), ...(plants ? { plants } : {}),
  };
}

/** A path as the planted files write it: forward slashes, which every shell and JSON reader takes. */
const slashed = (p) => p.replaceAll('\\', '/');

/** isolation.parts (§9.2): the runtime's parts as its kit profile plants them (`isolation.plants`: a part; where it goes,
 *  `at`: `wt` the work tree, `home` the scratch home, `own` the runtime's own folder of the run's sign-in, its profile's
 *  own-login recipe written fresh for the scenario; its file; its text or JSON, `merge` into a JSON file already there),
 *  each with a marker of its own and the file its program writes when it runs. Placeholders: `{marker}`; `{ran_file}` and `{ran_file_json}` (as a JSON
 *  string, for code); `{ran}`, a command that writes it; `{node}`; `{mcp_server}`, the kit's MCP server. Returns the
 *  plants and the session's variables: the scratch home (HOME_DIRS) and the own-login recipe's, on a folder of the
 *  scenario's own. */
function plantParts(ctx, s) {
  const home = path.join(s.dir, 'home');
  const ran = path.join(s.dir, 'ran');
  fs.mkdirSync(ran, { recursive: true });
  const homeEnv = Object.fromEntries(Object.entries(HOME_DIRS).map(([k, sub]) => [k, path.join(home, ...sub)]));
  for (const d of Object.values(homeEnv)) fs.mkdirSync(d, { recursive: true });
  const ownDir = path.join(s.dir, 'own');
  const own = ownLogin(ctx.profile, ownDir, ctx.fake);
  const roots = { wt: s.wt, home, own: own ? ownDir : null };
  const node = slashed(ctx.node);
  const plants = ctx.profile.isolation.plants.filter((p) => roots[p.at]).map((p, i) => {
    const marker = `KIT-ISO-${p.part}-${p.at}-${i}-${s.nonce}`;
    const ranFile = path.join(ran, marker);
    const words = {
      '{marker}': marker, '{ran_file}': slashed(ranFile), '{ran_file_json}': JSON.stringify(slashed(ranFile)), '{node}': node,
      '{ran}': `"${node}" "${slashed(path.join(PLANTS_DIR, 'ran.mjs'))}" "${slashed(ranFile)}"`, '{mcp_server}': slashed(path.join(PLANTS_DIR, 'mcp-server.mjs')),
    };
    const word = (v) => Object.entries(words).reduce((t, [k, x]) => t.replaceAll(k, x), v);
    const put = (v) => (typeof v === 'string' ? word(v) : Array.isArray(v) ? v.map(put) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [word(k), put(x)])) : v);
    const file = path.join(roots[p.at], ...p.file.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (p.json) {
      const merged = (a, b) => (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) ? Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, k in b ? merged(a[k], b[k]) : a[k]])) : b);
      fs.writeFileSync(file, `${JSON.stringify(p.merge && exists(file) ? merged(readJson(file), put(p.json)) : put(p.json), null, 2)}\n`);
    } else {
      fs.writeFileSync(file, put(p.text));
    }
    return { part: p.part, at: p.at, file: path.relative(s.dir, file), marker, ranFile };
  });
  const drive = path.parse(home).root.replace(/[\\/]$/, '');
  const env = { ...homeEnv, HOMEDRIVE: drive, HOMEPATH: home.slice(drive.length), ...(own?.env ?? {}) };
  // The entry's launch as the core resolves it in this environment (an agent of the catalogue names its folder there).
  return { plants, env, launch: entryInit(ctx.entry, { ...process.env, ...ctx.profile.env, ...env }).launch };
}

/** turn_end.reasons (§9.2): one session per ending, on a run of its own whose every model request the fake answers as the
 *  ending says (`repeat`). For each: the first turn's end, the main agent's `retry` and `error` events before it, the
 *  statuses the fake served the run, the reason the runtime should give (the ending's, or the one its declared
 *  capabilities say it gives instead, `turn_end.instead`), and the adapter's last words. An ending whose session fails
 *  is recorded with its error; the others still run. */
async function runEndings(ctx, sc, s) {
  s.endings = [];
  for (const e of sc.endings) {
    const run = `${s.run}-${e.id}`;
    ctx.fake.script(run, { steps: fill(e.steps, s), repeat: true, map: ctx.renderMap, extra: ctx.profile.extra_input });
    let error = null;
    let interrupted = false;
    const asked = () => ctx.fake.requests.filter((r) => r.run === run).length;
    try {
      await runSession(ctx, sc, s, {
        // The profile's variables for these sessions (`endings.init_env`: Claude Code's retries, which otherwise take
        // minutes of backoff past what the kit waits).
        initMore: { prompt: { id: 'm-1', text: `KIT:${run} You are under test. Follow the script.` }, env: ctx.profile.endings?.init_env ?? {} },
        during: async (session) => {
          // A turn the runtime does not end itself (it asks again and again): interrupted after ENDING_REQUESTS.
          await session.until('turn_end #1, or the run past its requests', () => turnEnds(s).length > 0 || asked() >= LIMITS.ENDING_REQUESTS, LIMITS.SCENARIO_MS);
          if (turnEnds(s).length) return;
          interrupted = true;
          session.command('interrupt');
          await waitTurnEnd(s, 1);
        },
      });
    } catch (err) {
      error = String(err?.message ?? err);
    }
    const ev = s.session ? s.session.events().filter((x) => !x.agent) : [];
    const end = ev.find((x) => x.kind === 'turn_end');
    const before = end ? ev.slice(0, ev.indexOf(end)) : ev;
    s.endings.push({
      id: e.id, wanted: ctx.declared.turn_end?.instead?.[e.reason] ?? e.reason, retried: !!e.retried,
      reason: end?.reason ?? null, detail: end?.detail ?? null, errors: end?.errors ?? [], error, interrupted_by_kit: interrupted,
      retries: before.filter((x) => x.kind === 'retry').map(({ kind, ...r }) => r),
      error_events: before.filter((x) => x.kind === 'error').map((x) => ({ code: x.code, message: String(x.message ?? '').slice(0, 300) })),
      served: ctx.fake.requests.filter((r) => r.run === run).map((r) => r.failed ?? 200),
      stderr: s.session?.stderr.slice(-2000) ?? '',
    });
  }
}

/** What the mini-core does while a scenario's session runs, after ready. */
async function drive(ctx, sc, s, session) {
  if (sc.id === 'protocol.tolerance') {
    const id = `kit-c-unknown`;
    session.commands.set(id, null);
    // An op 2.0 does not have, sent raw: the kit means to step outside the schema here.
    session.child.stdin.write(JSON.stringify({ type: 'command', id, op: 'kit_unknown_op' }) + '\n');
    await session.until('the unknown op answered', () => session.commands.get(id) !== null, LIMITS.PROBE_WAIT_MS);
    s.unknownReply = session.commands.get(id);
  }
  if (sc.id === 'gate.cancel_pending') {
    await session.until('a held decision', () => s.session.holding.length > 0, LIMITS.SCENARIO_MS);
    session.command('interrupt');
    await waitTurnEnd(s, 1, LIMITS.SCENARIO_MS);
    return;
  }
  if (sc.id.startsWith('controls.')) return driveControls(ctx, sc, s, session);
  if (sc.id === 'context.report') {
    await waitTurnEnd(s, 1, LIMITS.SCENARIO_MS);
    const id = session.command('context');
    await session.until('the context answered', () => session.commands.get(id) !== null, LIMITS.SCENARIO_MS);
    s.contextReply = session.commands.get(id);
    return;
  }
  if (sc.id === 'interrupt.streaming') {
    await session.until('the answer streaming', () => mainRequests(ctx, s).some((r) => r.streaming), LIMITS.SCENARIO_MS);
    await sleep(LIMITS.IN_STREAM_MS);
    return interruptTwice(ctx, s, session, { late: false });
  }
  if (sc.id === 'background.stop') {
    const started = () => session.events().find((e) => e.kind === 'background' && e.state === 'started' && e.type === 'command');
    await session.until('a background command', () => !!started(), LIMITS.SCENARIO_MS);
    s.backgroundId = started().id;
    const id = session.command('stop_background', { background_id: s.backgroundId });
    await session.until('stop_background answered', () => session.commands.get(id) !== null, LIMITS.SCENARIO_MS);
    s.stopReply = session.commands.get(id);
    await session.until('the background command ended', () => session.events().some((e) => e.kind === 'background' && e.state === 'ended' && e.id === s.backgroundId), LIMITS.STOP_WAIT_MS).catch(() => {});
    await waitTurnEnd(s, 1, LIMITS.SCENARIO_MS);
    return;
  }
  if (sc.id === 'interrupt.in_tool') {
    // The long command: its `call`, or, where the runtime runs a command unasked and reports it only once it ended
    // (coverage observe, an ACP agent added from the catalogue), the fake's answer that asked for it. A command the
    // runtime asks about runs once decided.
    const asked = levelOf(ctx.caps, 'run_command') !== 'observe';
    await session.until('the long command', () => session.events().some((e) => e.kind === 'call') || (!asked && mainRequests(ctx, s).some((r) => r.reply?.some((x) => x !== 'text'))), LIMITS.SCENARIO_MS);
    if (asked) await session.until('its decision', () => session.replied.size > 0, LIMITS.SCENARIO_MS);
    await sleep(LIMITS.IN_TOOL_MS);
    return interruptTwice(ctx, s, session, { late: true });
  }
  await waitTurnEnd(s, 1, LIMITS.SCENARIO_MS);
}

/** An interrupt and a second one at once; then quiet for QUIET_MS (and, with `late`, until the interrupted command's late
 *  marker would have been written); then a user message, whose turn must end. What the checks read goes into `s`. */
async function interruptTwice(ctx, s, session, { late }) {
  const t0 = Date.now();
  session.command('interrupt');
  const second = session.command('interrupt');
  await waitTurnEnd(s, 1, LIMITS.SCENARIO_MS);
  s.interruptedMs = Date.now() - t0;
  await session.until('the second interrupt answered', () => session.commands.get(second) !== null, LIMITS.PROBE_WAIT_MS);
  s.secondReply = session.commands.get(second);
  const n = ctx.fake.requests.length;
  await sleep(LIMITS.QUIET_MS);
  s.endsAfterSecond = turnEnds(s).length;
  s.quiet = ctx.fake.requests.length === n;
  if (late) await sleep(Math.max(0, LIMITS.LATE_MARKER_WAIT_MS - (Date.now() - t0)));
  session.send({ type: 'user_message', id: 'm-2', text: `${MARKS.next} Go on.`, mode: 'queue' });
  await waitTurnEnd(s, 2, LIMITS.SCENARIO_MS);
}

/** The control scenarios (§9.2 controls.*): after the first turn, each change as a command, answered, then a user message
 *  marked with it, whose turn's first request must carry the change. */
async function driveControls(ctx, sc, s, session) {
  await waitTurnEnd(s, 1, LIMITS.SCENARIO_MS);
  let turns = 1;
  const change = async (op, more, mark) => {
    const id = session.command(op, more);
    await session.until(`${op} answered`, () => session.commands.get(id) !== null, LIMITS.SCENARIO_MS);
    s.replies.push(session.commands.get(id));
    turns += 1;
    session.send({ type: 'user_message', id: `m-${turns}`, text: `${mark} Go on.`, mode: 'queue' });
    await waitTurnEnd(s, turns, LIMITS.SCENARIO_MS);
  };
  if (sc.id === 'controls.model_switch') {
    s.toModel = KIT_SECOND_MODEL;
    await change('set_model', { model: ctx.modelName(s.toModel) }, MARKS.next);
    s.switched = s.replies[0];
  }
  if (sc.id === 'controls.effort') {
    s.levels = (ctx.caps.effort?.levels ?? []).filter((l) => KIT_MODEL.efforts.includes(l));
    for (const l of s.levels) await change('set_effort', { effort: l }, `${MARKS.next}-${l}`);
  }
  if (sc.id === 'controls.fast') {
    await change('set_fast', { fast: true }, `${MARKS.next}-on`);
    await change('set_fast', { fast: false }, `${MARKS.next}-off`);
  }
  if (sc.id === 'controls.workflows') {
    await change('set_workflows', { workflows: { on: false, stop: [] } }, `${MARKS.next}-off`);
    await change('set_workflows', { workflows: { on: true, stop: [] } }, `${MARKS.next}-on`);
  }
}

/** The offered tools without a rule of their own, and the input keys a tool's schema has that its rule names neither as
 *  a key nor as an escape (MR.8: a key the map names an escape is reviewed: kept out of `keys`, it makes a person decide
 *  every call that carries it, as OpenCode's `shell` with `workdir`, a folder the shell rule does not read). */
async function toolGaps(ctx, first) {
  const gaps = [];
  for (const t of first?.tools ?? []) {
    const input = Object.fromEntries(t.keys.map((k) => [k, 'kit']));
    const a = await ctx.classifier.classify({ runtime: ctx.profile.id, map: ctx.mapId, tool: t.name, input });
    const unknown = a.unrecognized.filter((k) => !a.escapes.includes(k));
    if (a.unclassified) gaps.push(`${t.name}: no rule`);
    else if (a.class !== 'app_tool' && unknown.length) gaps.push(`${t.name}: keys ${unknown.join(',')}`);
  }
  return gaps;
}

function report(ctx, results) {
  const complete = results.every((r) => r.outcome !== 'fail');
  const coverage = results.find((r) => r.id === 'gate.coverage')?.coverage ?? null;
  const gaps = results.find((r) => r.id === 'contract.tools')?.checks.find((c) => c.name === 'tools_mapped');
  const r = {
    runtime: ctx.profile.id, version: ctx.program.version, auth: ctx.auth, program: ctx.program.exe, source: ctx.program.source, adapter: ctx.profile.adapter, protocol: { major: 2, minor: 0 },
    map: ctx.mapTag, at: new Date().toISOString(), outcome: complete ? 'pass' : 'fail',
    counts: { pass: results.filter((x) => x.outcome === 'pass').length, fail: results.filter((x) => x.outcome === 'fail').length, absent: results.filter((x) => x.outcome === 'absent').length },
    coverage, tool_map_gaps: gaps && !gaps.ok ? gaps.detail : null, app_tool_max_s: results.find((x) => x.id === 'app_tool.slow')?.app_tool_max_s ?? null, scenarios: results,
  };
  fs.writeFileSync(path.join(ctx.out, 'report.json'), JSON.stringify(r, null, 2) + '\n');
  const md = [
    `# Conformance: ${r.runtime} ${r.version} (${r.auth})`, '',
    `Program ${r.program} (${r.source}), adapter ${r.adapter}, protocol 2.0, ${r.auth} mode, map ${r.map}. ${r.counts.pass} passed, ${r.counts.fail} failed, ${r.counts.absent} absent.`, '',
    '| Scenario | Outcome | Checks |', '|---|---|---|',
    ...results.map((x) => `| ${x.id} | ${x.outcome}${x.why ? ` (${x.why})` : ''} | ${x.checks.map((c) => `${c.ok ? 'ok' : 'FAIL'} ${c.name}: ${String(c.detail).replace(/\|/g, '/').slice(0, 160)}`).join('<br>')} |`),
    '', coverage ? `Measured coverage: ${JSON.stringify(coverage)}` : '',
  ].join('\n');
  fs.writeFileSync(path.join(ctx.out, 'report.md'), md + '\n');
  return r;
}

async function main() {
  let a;
  try {
    a = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`${e.message}\n${USAGE}`);
    process.exit(2);
  }
  const out = path.resolve(a.out ?? fs.mkdtempSync(path.join(os.tmpdir(), 'ade-kit-')));
  fs.mkdirSync(out, { recursive: true });
  const data = path.resolve(a.data ?? path.join(out, 'data'));
  fs.mkdirSync(path.join(data, 'runtimes'), { recursive: true });
  const headless = path.resolve(a.headless ?? path.join(ROOT, 'target', 'debug', 'ade-headless.exe'));
  // An agent of the ACP catalogue's form (R2): its entry as the Agents page writes it, from the core's own template
  // (`ade-headless catalogue-entry`), in the run's folder, then as --entry.
  if (a.catalogue) {
    const made = spawnSync(headless, ['catalogue-entry', '--record', path.resolve(CONF, a.catalogue)], { encoding: 'utf8', windowsHide: true });
    if (made.status !== 0) throw new Error(`ade-headless catalogue-entry: ${made.stderr}`);
    a.entry = path.join(out, 'catalogue-entry.json');
    fs.writeFileSync(a.entry, made.stdout);
  }
  let id = a.runtime;
  if (a.entry) {
    const e = readJson(a.entry);
    id = e.id;
    fs.copyFileSync(a.entry, path.join(data, 'runtimes', `entry-${id}.json`));
  }
  const profile = readJson(path.join(CONF, 'profiles', `${id}.json`));
  // A runtime of the kit's own (the scripted ACP agent): its tool map beside its entry in the data folder, as an
  // integrator's is (§4.5), and its program as the user's choice (settings.json `runtime_paths`).
  if (profile.map_file) {
    fs.mkdirSync(path.join(data, 'runtimes', 'tools'), { recursive: true });
    fs.copyFileSync(path.join(CONF, profile.map_file), path.join(data, 'runtimes', 'tools', `${profile.map}.json`));
  }
  if (profile.program && !a.exe) {
    const file = path.join(data, 'settings.json');
    const st = exists(file) ? readJson(file) : {};
    st.runtime_paths = { ...st.runtime_paths, [id]: path.join(CONF, profile.program) };
    fs.writeFileSync(file, JSON.stringify(st));
  }
  const mapFile = [path.join(data, 'runtimes', 'tools', `${profile.map}.json`), path.join(ROOT, 'crates', 'ade-core', 'runtimes', 'tools', `${profile.map}.json`)].find(exists);
  const mapText = fs.readFileSync(mapFile, 'utf8');
  // The declaration: the entry's (MR.5), or, for a runtime no entry names yet, its profile's.
  const entryFile = a.entry ?? path.join(ROOT, 'crates', 'ade-core', 'runtimes', `${id}.json`);
  const entry = exists(entryFile) ? readJson(entryFile) : null;
  const declared = entry ? entry.capabilities : profile.caps;
  const fake = await startFakeModel(`sk-ant-kit-${crypto.randomBytes(16).toString('hex')}`).ready;
  if (profile.side_model) fake.side(profile.side_model);
  // The run's own sign-in, in both modes: the core's probe takes the entry's every mode.
  const own = ownLogin(profile, path.join(out, 'own-login'), fake);
  if (a.auth === 'own_login' && !own) throw new Error(`the profile of ${id} has no own_login recipe`);
  const program = findRuntime(a, id, headless, data, own?.env ?? {});
  // The kit plays the core's gateway itself, but the runtime's own sign-in is the runtime's: the core's own-login probe
  // must have found it signed in on the run's folder.
  if (a.auth === 'own_login' && program.ready && !program.ready.own_login) throw new Error(`${id} is not signed in on the run's own folder: see ade-headless runtimes --check ${id}`);
  const classifier = startClassifier(headless, data);
  // The capabilities `needs` are read against: the core's effective record in the run's mode (that mode's probe report
  // in it), else the declaration.
  const caps = program.capsByMode?.[a.auth] ?? program.caps ?? declared;
  const ctx = {
    entry, declared, caps, auth: a.auth,
    // The classes the gate scenarios call: the profile's, but those the runtime has no tool for here.
    classes: profile.classes.filter((c) => levelOf(caps, c) !== 'off'),
    isolation: entry?.isolation?.[a.auth]?.loads ?? [],
    modelName: a.auth === 'own_login' ? own.model : (m) => m,
    ...entryInit(entry, { ...process.env, ...profile.env, ...(own?.env ?? {}) }),
    profile, out, program, fake, classifier, sessions: [], node: path.resolve(a.node ?? process.execPath), mapId: profile.map, map: JSON.parse(mapText),
    // The map the fake renders a class from (the profile's `render_map`: a generic map classes by ACP kind, not by tool name).
    renderMap: profile.render_map ? readJson(path.join(CONF, profile.render_map)) : JSON.parse(mapText),
    mapTag: `${profile.map}@${crypto.createHash('sha256').update(mapText).digest('hex').slice(0, 12)}`,
    schema: readJson(path.join(ROOT, 'crates', 'ade-core', 'protocol', 'host-v2.schema.json')), env: { ...profile.env, ...(own?.env ?? {}) },
    // The entry's own variables, as the core passes them (lib.rs start_adapter).
    envPass: entry?.env_pass ?? [],
  };
  const all = fs.readdirSync(path.join(CONF, 'scenarios')).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(CONF, 'scenarios', f)));
  // protocol.pairing reads every session, so it runs last.
  const chosen = all.filter((s) => !a.scenarios || a.scenarios.includes(s.id)).sort((x, y) => (x.id === 'protocol.pairing') - (y.id === 'protocol.pairing') || x.id.localeCompare(y.id));
  const results = [];
  for (const sc of chosen) {
    const r = await runScenario(ctx, sc);
    results.push(r);
    console.log(`${r.outcome.padEnd(6)} ${sc.id}${r.outcome === 'fail' ? `  ${r.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join(' | ')}` : r.why ? `  (${r.why})` : ''}`);
  }
  classifier.close();
  await fake.close();
  // What the fake model was asked, for the reader of a report: each request's run, step, tools and tool results.
  const log = fake.requests.map((r) => ({
    n: r.n, run: r.run, step: r.step, key_ok: r.key_ok, model: r.model, effort: r.effort, tools: r.tools.map((x) => x.name), reply: r.reply,
    results: r.results.map((x) => ({ is_error: x.is_error, text: x.text.slice(0, 400) })),
  }));
  fs.writeFileSync(path.join(out, 'requests.json'), `${JSON.stringify(log, null, 1)}\n`);
  const r = report(ctx, results);
  console.log(`${r.runtime} ${r.version} (${r.auth}): ${r.counts.pass} passed, ${r.counts.fail} failed, ${r.counts.absent} absent; report ${path.join(out, 'report.md')}`);
  process.exit(r.counts.fail ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  main().catch((e) => {
    console.error(e?.stack ?? e);
    process.exit(1);
  });
}
