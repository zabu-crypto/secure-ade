// The adapters' side of host protocol v2 (docs/host-protocol-v2.md), against the real Claude Code adapter
// (adapters/claude-code/main.ts) and its parts, and against the pi adapter (adapters/pi/main.ts, MR.3 and MR.7), which
// drives a scripted fake pi that speaks pi's RPC records and hosts the real bridge (adapters/pi/bridge.ts) (the last
// section, with its own list):
//   v2     every message the adapter writes fits the protocol's JSON Schema (crates/ade-core/protocol/
//          host-v2.schema.json; the core's own messages are held to it by host.rs the_cores_messages_fit_the_schema)
//   GP-02  a message from the core is split at "\n" and nowhere else (adapters/shared/framing.ts). U+2028 and U+2029
//          are legal raw inside a JSON string, and the core's init (the user's prompt, the project's memory in the
//          system text) can carry them; node:readline ended a line there too, so the message arrived as two broken
//          halves. A line that is not JSON is never dropped in silence: before init the adapter says so and ends with
//          code 1; after it, the user is told and the adapter goes on.
//   SM-1   a stop the core asked for ends the adapter quietly: no `fatal`, exit code 0.
//   the probe (docs/runtime-spec.md §5.1, §11.2, E2): no prompt, Claude Code's initialize answer and account as
//          `ready`, then the adapter ends, with no request.
//   schema.ts turns every app tool schema the core emits (tests/fixtures/app-tools.json) into zod, unchanged.
// No model is reached: the adapter is stopped as soon as it is ready.
// Run: node --test tests/adapter-framing.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ade = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const adapters = path.join(ade, 'adapters');
const adapterDir = path.join(adapters, 'claude-code');
/** The user's own Claude Code, which the core's detection names in `init.runtime.exe` (docs/runtime-spec.md §11.4): here
 *  the test pin the built-in registry entry names as tested (§11.7). The SDK has no binary of its own. */
const entry = JSON.parse(fs.readFileSync(path.join(ade, 'crates', 'ade-core', 'runtimes', 'claude-code.json'), 'utf8'));
const TESTED = entry.agent.compat.tested[0].version;
const CLAUDE_EXE = path.join(ade, 'tests', 'runtimes', entry.id, TESTED, 'claude.exe');
// Another adapter file in adapters/claude-code/ (an older copy, to show what these tests catch); main.ts by default.
const adapterFile = process.env.ADE_TEST_ADAPTER_FILE || 'main.ts';
const SCHEMA = JSON.parse(fs.readFileSync(path.join(ade, 'crates', 'ade-core', 'protocol', 'host-v2.schema.json'), 'utf8'));
const APP_TOOLS = JSON.parse(fs.readFileSync(new URL('./fixtures/app-tools.json', import.meta.url), 'utf8')).tools;
const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
const NEL = String.fromCharCode(0x85);
const CR = String.fromCharCode(13);

// ----- the schema, checked with the subset it uses (as host.rs `fits` checks the core's side) --------------------

/** null when `v` fits `schema` (resolving `$ref` in SCHEMA), else why not. */
function fits(schema, v, at = '$') {
  if (schema.$ref) return fits(SCHEMA.$defs[schema.$ref.replace('#/$defs/', '')], v, at);
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const is = (t) => ({ object: v !== null && typeof v === 'object' && !Array.isArray(v), array: Array.isArray(v), string: typeof v === 'string', integer: Number.isInteger(v), number: typeof v === 'number', boolean: typeof v === 'boolean', null: v === null })[t];
    if (!types.some(is)) return `${at}: not ${types.join('|')}: ${JSON.stringify(v)}`;
  }
  if ('const' in schema && v !== schema.const) return `${at}: not ${JSON.stringify(schema.const)}: ${JSON.stringify(v)}`;
  if (schema.enum && !schema.enum.includes(v)) return `${at}: not one of ${schema.enum}: ${JSON.stringify(v)}`;
  if (schema.minimum !== undefined && typeof v === 'number' && v < schema.minimum) return `${at}: below ${schema.minimum}`;
  if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of schema.required ?? []) if (!(k in v)) return `${at}: no ${k}`;
    for (const [k, x] of Object.entries(v)) {
      const p = schema.properties?.[k] ?? (schema.additionalProperties && typeof schema.additionalProperties === 'object' ? schema.additionalProperties : null);
      const why = p && fits(p, x, `${at}.${k}`);
      if (why) return why;
    }
  }
  if (schema.items && Array.isArray(v)) for (const [i, x] of v.entries()) { const why = fits(schema.items, x, `${at}[${i}]`); if (why) return why; }
  if (schema.anyOf && !schema.anyOf.some((s) => fits(s, v, at) === null)) return `${at}: none of anyOf: ${JSON.stringify(v)}`;
  if (schema.oneOf) {
    const n = schema.oneOf.filter((s) => fits(s, v, at) === null).length;
    if (n !== 1) return `${at}: ${n} of oneOf: ${JSON.stringify(v).slice(0, 300)}`;
  }
  return null;
}
const adapterMessage = (m) => fits(SCHEMA.$defs.AdapterMessage, m);
const coreMessage = (m) => fits(SCHEMA.$defs.CoreMessage, m);

/** The child's exit code, or 'still running' after `ms`. */
function exitWithin(exited, ms) {
  let timer;
  const late = new Promise((r) => (timer = setTimeout(() => r('still running'), ms)));
  return Promise.race([exited, late]).finally(() => clearTimeout(timer));
}

/** Starts an adapter as the core does (the folder of the adapters as its current folder), collecting what it writes;
 *  every message must fit the schema. `file`: the Claude Code adapter unless another is named; `env`: its environment
 *  (this process's unless given). `h.onMessage`, when set, sees each message as it comes (a test that plays the core's
 *  side answers there). */
function startAdapter(file = path.join(adapterDir, adapterFile), env = process.env) {
  const child = spawn(process.execPath, [file], { cwd: adapters, env, stdio: ['pipe', 'pipe', 'pipe'] });
  const messages = [];
  const misfits = [];
  const h = { child, messages, misfits, onMessage: null, stderr: '' };
  let text = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    text += d;
    let i;
    while ((i = text.indexOf('\n')) >= 0) {
      const line = text.slice(0, i);
      text = text.slice(i + 1);
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        messages.push({ unparsed: line });
        continue;
      }
      messages.push(m);
      const why = adapterMessage(m);
      if (why) misfits.push(why);
      h.onMessage?.(m);
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => (h.stderr = (h.stderr + d).slice(-4000)));
  h.exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  h.until = async (what, ok, ms = 30000) => {
    const end = Date.now() + ms;
    while (!ok()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}; the adapter said ${JSON.stringify(messages)}; its stderr: ${h.stderr}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  h.send = (m) => child.stdin.write(typeof m === 'string' ? m : JSON.stringify(m) + '\n');
  return h;
}

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ade-adapter-framing-'));
  for (const d of ['wt', 'config']) fs.mkdirSync(path.join(dir, d));
  return dir;
}

/** A task's init as the core writes it (lib.rs spawn_adapter): the plain task's app tools of tests/fixtures/app-tools.json. */
function init(dir, more = {}) {
  const m = {
    type: 'init', protocol: { major: 2, minor: 0 }, mode: 'task',
    task: { id: 't-framing', project: 'pj-1', role: { id: 'implementer', name: 'Implementer' } },
    runtime: { id: entry.id, exe: CLAUDE_EXE, version: TESTED, launch: { args: [], env: {} }, isolation: { loads: [] }, state_dir: path.join(dir, 'config') },
    cwd: path.join(dir, 'wt'),
    auth: { mode: 'gateway', base_url: 'http://127.0.0.1:9', token: 'ade_' + '0'.repeat(64), format: 'anthropic', provider: { id: 'anthropic', name: 'Anthropic', third_party: false } },
    restrictions: { off: [], contain: [] },
    proxy: { url: 'http://ade:x@127.0.0.1:9', no_proxy: ['127.0.0.1', 'localhost'] },
    model: { id: 'claude-opus-5-5', reasoning: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], fast: true },
    prompt: { id: 'm-1', text: 'hello' },
    system_append: 'You are running inside Secure ADE.',
    app_tools: APP_TOOLS.filter((t) => !t.ends_stage),
    controls: { effort: null, max_effort: null, thinking: 'adaptive', fast: false, workflows: { on: false, max_agents: 2 }, background: true },
    limits: { max_turns: 1, max_spend_usd: 0.01 },
    web: false,
    env: { GIT_CONFIG_COUNT: '0' },
    line_max: 16 * 1024 * 1024,
    ...more,
  };
  assert.equal(coreMessage(m), null, 'the test\'s init is one the core could write');
  return m;
}

test('an init that carries U+2028, U+2029, U+0085 and a CR starts the task; a stop ends it quietly; every message fits the schema', async () => {
  const dir = scratch();
  const h = startAdapter();
  try {
    const prompt = `first${LS}second${PS}third${NEL}fourth${CR}fifth`;
    const system = `<project_memory>\n  | a handoff line${LS}with a separator${PS}in it\n</project_memory>`;
    // JSON.stringify leaves U+2028 and U+2029 raw, as serde_json did before the core escaped them.
    const line = JSON.stringify(init(dir, { prompt: { id: 'm-1', text: prompt }, system_append: system }));
    assert.ok(line.includes(LS) && line.includes(PS));
    h.send(line + '\n');
    await h.until('ready', () => h.messages.some((m) => m.type === 'ready'));
    const ready = h.messages.find((m) => m.type === 'ready');
    assert.deepEqual(ready.protocol, { major: 2, minor: 0 });
    assert.equal(ready.runtime.id, entry.id);
    assert.ok(['ok', 'unchecked'].includes(ready.applied.controls), JSON.stringify(ready));
    assert.deepEqual(ready.isolation, { loads: [] }, "gateway mode's profile: none of the user's or the repository's parts load (§3.7)");
    // A line that is not a message, after init: said with the adapter's code, and the adapter goes on.
    h.send('{"type": "reply", "id": "x", "text": "cut off\n');
    await h.until('the error event', () => h.messages.some((m) => m.type === 'event' && m.event?.kind === 'error'));
    assert.equal(h.messages.find((m) => m.type === 'event' && m.event?.kind === 'error').event.code, 'host.runtime_error');
    h.send({ type: 'stop' });
    const code = await exitWithin(h.exited, 30000);
    assert.equal(code, 0, `exit code; the adapter said ${JSON.stringify(h.messages)}`);
    assert.ok(!h.messages.some((m) => m.type === 'fatal'), `a requested stop is not a crash: ${JSON.stringify(h.messages)}`);
    assert.ok(!h.messages.some((m) => m.unparsed !== undefined));
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// MR.1, MR.2 (docs/runtime-spec.md §3.3 "A probe", §5.1 "Probe", §11.2, E2): the doctor's probe starts Claude Code with
// no prompt, reads its initialize answer and its account, says them in `ready`, and ends; nothing reaches the model.
test('the probe: no prompt, Claude Code\'s initialize answer and account as ready, then the adapter ends, with no request', async () => {
  const dir = scratch();
  let requests = 0;
  const gateway = http.createServer((req, res) => { requests++; res.writeHead(401, { 'content-type': 'application/json' }); res.end('{}'); });
  gateway.on('connect', (req, socket) => { requests++; socket.destroy(); });
  await new Promise((r) => gateway.listen(0, '127.0.0.1', r));
  const port = gateway.address().port;
  const h = startAdapter();
  try {
    h.send(init(dir, {
      mode: 'probe', task: { id: 'probe-framing' }, app_tools: [], system_append: '', prompt: { id: 'm-p', text: '' },
      auth: { mode: 'gateway', base_url: `http://127.0.0.1:${port}`, token: 'ade_' + '1'.repeat(64), format: 'anthropic', provider: { id: '', name: '', third_party: false } },
      proxy: { url: `http://ade:x@127.0.0.1:${port}`, no_proxy: ['127.0.0.1', 'localhost'] },
    }));
    assert.equal(await exitWithin(h.exited, 60000), 0, JSON.stringify(h.messages));
    assert.deepEqual(h.messages.map((m) => m.type), ['ready']);
    const r = h.messages[0];
    assert.equal(r.runtime.version, TESTED, 'the version of the program it ran');
    assert.ok(r.models.length > 0 && r.models.every((m) => typeof m.id === 'string' && /^claude-/.test(m.id)), JSON.stringify(r));
    assert.equal(new Set(r.models.map((m) => m.id)).size, r.models.length, 'each model once, by the id it stands for');
    assert.deepEqual(r.account, { signed_in: true, kind: 'api_key' }, 'the task token as the API key, from the core; no label leaves the adapter');
    assert.deepEqual(r.isolation, { loads: [] }, 'what a session of this mode loads (§3.7), for the Agents page');
    assert.equal(requests, 0, 'no model request, no connection');
    assert.deepEqual(h.misfits, []);
    // The probe's prompt stream yields nothing (E2). A prompt would start a turn, but the adapter ends Claude Code as soon
    // as it has answered, before a request that turn started could reach the gateway: the stream itself is held here.
    const main = fs.readFileSync(path.join(adapterDir, 'main.ts'), 'utf8');
    const probeFn = main.slice(main.indexOf('async function probe('), main.indexOf('async function run('));
    assert.match(probeFn, /prompt: \(async function\* \(\): AsyncIterable<SDKUserMessage> \{\}\)\(\),/);
    assert.doesNotMatch(probeFn, /\byield\b|userMessage\(/);
  } finally {
    h.child.kill();
    gateway.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a first line that is not an init: the adapter says so with its code and ends with code 1; another major is refused', async () => {
  for (const [first, code] of [['this is not json\n', 'host.bad_config'], ['{"type":"user_message","id":"m","text":"x","mode":"queue"}\n', 'host.bad_config']]) {
    const h = startAdapter();
    try {
      h.send(first);
      assert.equal(await exitWithin(h.exited, 30000), 1);
      const fatal = h.messages.find((m) => m.type === 'fatal');
      assert.equal(fatal?.code, code, JSON.stringify(h.messages));
      assert.deepEqual(h.misfits, []);
    } finally {
      h.child.kill();
    }
  }
  const dir = scratch();
  const h = startAdapter();
  try {
    h.send(init(dir, { protocol: { major: 3, minor: 0 } }));
    assert.equal(await exitWithin(h.exited, 30000), 1);
    assert.deepEqual(h.messages.map((m) => [m.type, m.code]), [['fatal', 'host.protocol_major']], 'refused before anything starts');
  } finally {
    h.child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a command that arrives is answered once, with the SDK error when it fails; an unknown op is command.unknown', async () => {
  const dir = scratch();
  const h = startAdapter();
  try {
    h.send(init(dir));
    await h.until('ready', () => h.messages.some((m) => m.type === 'ready'));
    // Stopping background work the session never had: the SDK refuses, and the core hears why.
    const stop = { type: 'command', id: 'c-00000001', op: 'stop_background', background_id: 'no-such-task' };
    assert.equal(coreMessage(stop), null);
    h.send(stop);
    h.send({ type: 'command', id: 'c-00000002', op: 'explode' });
    await h.until('the answers', () => h.messages.filter((m) => m.type === 'reply').length >= 2, 60000);
    const answers = h.messages.filter((m) => m.type === 'reply');
    assert.deepEqual(answers.map((a) => a.id), ['c-00000001', 'c-00000002'], 'one each, in the order they came');
    assert.equal(typeof answers[0].ok, 'boolean');
    if (!answers[0].ok) assert.ok(typeof answers[0].error === 'string' && answers[0].error.length > 0 && answers[0].error.length <= 300, JSON.stringify(answers[0]));
    assert.deepEqual([answers[1].ok, answers[1].error], [false, 'command.unknown']);
    h.send({ type: 'stop' });
    assert.equal(await exitWithin(h.exited, 30000), 0);
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ----- adapters/shared/ (docs/runtime-spec.md §5.4) ---------------------------------------------------------------

test('the shared framing: lines end at LF only; U+2028 and U+2029 are written as escapes', async () => {
  const { encodeLine, lineSplitter } = await import('../adapters/shared/framing.ts');
  const text = `a${LS}b${PS}c${CR}d${NEL}e`;
  const line = encodeLine({ text });
  assert.ok(line.endsWith('\n') && line.split('\n').length === 2 && !line.includes(LS) && !line.includes(PS));
  assert.ok(line.includes('\\' + 'u2028') && line.includes('\\' + 'u2029'));
  assert.equal(JSON.parse(line).text, text, 'they read back as themselves');
  const got = [];
  const split = lineSplitter((l) => got.push(l));
  split.push(`{"a":"x${LS}y"}\n{"b":`);
  split.push(`"z${CR}w"}\n\n  \n{"c":1}`);
  assert.deepEqual(got, [`{"a":"x${LS}y"}`, `{"b":"z${CR}w"}`], 'split at LF and nowhere else; blank lines skipped');
  split.end();
  assert.deepEqual(got.at(-1), '{"c":1}', 'what is left after the last LF, at the end');
});

test('the shared pairing: a request gets one reply or is withdrawn once; commands answer in order, an interrupt at once', async () => {
  const { Peer } = await import('../adapters/shared/requests.ts');
  const wrote = [];
  const p = new Peer((m) => wrote.push(m), 300);
  const read = { tool: 'Read', input: { file_path: 'a.txt' } };
  const answered = p.request('tool_call', { call_id: 'tu-1', ...read, phase: 'pre', can_wait: false });
  assert.deepEqual(wrote[0], { type: 'request', id: 'r-1', kind: 'tool_call', call_id: 'tu-1', ...read, phase: 'pre', can_wait: false });
  assert.equal(p.reply({ type: 'reply', id: 'r-1', verdict: 'allow' }), true);
  assert.deepEqual(await answered, { verdict: 'allow' });
  assert.equal(p.reply({ type: 'reply', id: 'r-1', verdict: 'deny' }), false, 'a second reply answers nothing');
  // The runtime gives up: one cancel, the caller gets its own answer, a late reply answers nothing.
  const ac = new AbortController();
  const given_up = p.request('tool_call', { call_id: 'tu-2', ...read, phase: 'ask', can_wait: true }, { signal: ac.signal, onAbort: () => ({ verdict: 'deny', message: 'Aborted' }) });
  ac.abort();
  assert.deepEqual(await given_up, { verdict: 'deny', message: 'Aborted' });
  assert.deepEqual(wrote.at(-1), { type: 'cancel', id: 'r-2' });
  assert.equal(p.reply({ type: 'reply', id: 'r-2', verdict: 'allow' }), false);
  // No answer in time: withdrawn too.
  const late = p.request('app_tool', { tool_id: 'memory_search', input: {} }, { waitMs: 20, onTimeout: () => ({ ok: false, text: 'late' }) });
  assert.deepEqual(await late, { ok: false, text: 'late' });
  assert.deepEqual(wrote.at(-1), { type: 'cancel', id: 'r-3' });
  // The task ends: what waits is answered here, nothing goes to the core.
  const waits = p.request('app_tool', { tool_id: 'run_check', input: {} });
  const before = wrote.length;
  p.settleAll((kind) => ({ ok: false, text: `stopped ${kind}` }));
  assert.deepEqual(await waits, { ok: false, text: 'stopped app_tool' });
  assert.equal(wrote.length, before);
  // Commands: one reply each, in order; the interrupt does not wait for the slow one before it.
  const order = [];
  let release;
  const slow = new Promise((r) => (release = r));
  p.command('c-1', false, async () => { await slow; order.push('c-1'); return undefined; });
  p.command('c-2', false, async () => { order.push('c-2'); throw new Error('x'.repeat(400)); });
  p.command('c-3', true, async () => { order.push('c-3'); return { queued: 0 }; });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(order, ['c-3']);
  release();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(order, ['c-3', 'c-1', 'c-2']);
  const replies = wrote.filter((m) => m.type === 'reply');
  assert.deepEqual(replies.map((r) => [r.id, r.ok]), [['c-3', true], ['c-1', true], ['c-2', false]]);
  assert.deepEqual(replies[0].data, { queued: 0 });
  assert.equal(replies[2].error.length, 300, 'the error text is cut');
  for (const m of wrote) assert.equal(adapterMessage(m), null, JSON.stringify(m));
});

// ----- the Claude Code adapter's parts --------------------------------------------------------------------------

// GP-05: the adapter sends with each `turn_end` how many of the session's tasks still run in the background, from the
// SDK's level signal (the whole set each time; watchers do not count).
test('the live background count follows the SDK level signal (GP-05)', async () => {
  const { liveBackground } = await import('../adapters/claude-code/background.ts');
  const changed = (tasks) => ({ type: 'system', subtype: 'background_tasks_changed', tasks, uuid: 'u' });
  let n = 0;
  n = liveBackground({ type: 'assistant', message: {} }, n);
  assert.equal(n, 0);
  n = liveBackground(changed([{ task_id: 'a', task_type: 'local_agent', description: 'look' }, { task_id: 'w', task_type: 'monitor', description: 'watch', ambient: true }]), n);
  assert.equal(n, 1, 'an ambient watcher is not activity');
  n = liveBackground({ type: 'result', subtype: 'success' }, n);
  assert.equal(n, 1, 'other messages leave the count');
  n = liveBackground(changed([{ task_id: 'a', task_type: 'local_agent', description: 'look' }, { task_id: 'b', task_type: 'local_bash', description: 'npm test' }]), n);
  assert.equal(n, 2);
  n = liveBackground(changed([]), n);
  assert.equal(n, 0, 'the set is replaced, not added up');
  // The adapter sends it with the turn's end (main.ts translate).
  const main = fs.readFileSync(path.join(adapterDir, 'main.ts'), 'utf8');
  assert.match(main, /background = liveBackground\(m, background\);/);
  assert.match(main, /errors: msg\.errors, background_live: background,/);
});

// GP-05: a stage's Claude Code runs with background work switched off (probe B5): the core says so in
// init.controls.background. A plain task keeps it. e2e-pipeline check 35 sees it end to end.
test('a pipeline stage runs with background work switched off, a plain task does not (GP-05)', async () => {
  const { STAGE_ENV } = await import('../adapters/claude-code/background.ts');
  assert.deepEqual(STAGE_ENV, { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' });
  const main = fs.readFileSync(path.join(adapterDir, 'main.ts'), 'utf8');
  const at = main.indexOf('function agentEnv(');
  const env = main.slice(at, main.indexOf('return env;', at));
  assert.match(env, /\n  if \(!cfg\.controls\.background\) Object\.assign\(env, STAGE_ENV\);\n/, 'only when the core says no background work');
  assert.equal((main.match(/STAGE_ENV/g) ?? []).length, 3, 'imported, named in a comment, used once');
});

// Item 7 (G-2), MR.2: the adapter builds every app tool from the schema the core sends (init.app_tools), with no
// tool, limit or word of its own. tests/fixtures/app-tools.json is written by the core's test from its own tools.
test('schema.ts turns every schema the core emits into zod that says the same, and holds no limit of its own', async () => {
  const { shapeOf, zodOf } = await import('../adapters/claude-code/schema.ts');
  const { z } = await import('../adapters/claude-code/node_modules/zod/index.js');
  const MAX_SAFE = Number.MAX_SAFE_INTEGER;
  assert.ok(APP_TOOLS.length >= 9 && APP_TOOLS.some((t) => t.ends_stage), 'the core wrote the fixture');
  /** zod's JSON Schema says what the core's says: the same types, limits, enums, required keys, descriptions and
   *  properties in the same order (zod adds its own bound to an integer with none). */
  const same = (core, mine, at) => {
    assert.equal(mine.type, core.type, `${at}: type`);
    for (const k of ['minLength', 'maxLength', 'minimum', 'minItems', 'maxItems', 'description']) assert.equal(mine[k], core[k], `${at}: ${k}`);
    assert.equal(mine.maximum, core.maximum ?? (core.type === 'integer' ? MAX_SAFE : undefined), `${at}: maximum`);
    assert.deepEqual(mine.enum, core.enum, `${at}: enum`);
    if (core.type === 'object') {
      assert.deepEqual(Object.keys(mine.properties), Object.keys(core.properties ?? {}), `${at}: properties in order`);
      assert.deepEqual([...(mine.required ?? [])].sort(), [...(core.required ?? [])].sort(), `${at}: required`);
      for (const [k, p] of Object.entries(core.properties ?? {})) same(p, mine.properties[k], `${at}.${k}`);
    }
    if (core.type === 'array') same(core.items, mine.items, `${at}[]`);
  };
  for (const t of APP_TOOLS) {
    const mine = z.toJSONSchema(z.object(shapeOf(t.input_schema)));
    same(t.input_schema, mine, t.id);
  }
  // zod holds a model to them: a string past its limit, an unknown enum value and a missing required key are refused.
  const submit = APP_TOOLS.find((t) => t.id === 'submit_review');
  const review = z.object(shapeOf(submit.input_schema));
  const finding = { severity: 'low', area: 'code', file: 'a.js', title: 't', detail: 'd' };
  assert.ok(review.safeParse({ verdict: 'approve', summary: 's', findings: [finding] }).success);
  assert.ok(!review.safeParse({ verdict: 'maybe', summary: 's', findings: [] }).success);
  assert.ok(!review.safeParse({ verdict: 'approve', summary: 'x'.repeat(submit.input_schema.properties.summary.maxLength + 1), findings: [] }).success);
  assert.ok(!review.safeParse({ verdict: 'approve', findings: [] }).success);
  // M6.3 (docs/anti-laziness-spec.md §3.2): the implementer's hand-in says how it hands in and what is left, with the
  // core's caps, and they reach the model through schema.ts.
  const change = APP_TOOLS.find((t) => t.id === 'submit_change');
  const props = change.input_schema.properties;
  assert.deepEqual(change.input_schema.required, ['summary', 'status']);
  assert.deepEqual(props.status.enum, ['complete', 'partial', 'blocked']);
  assert.deepEqual(Object.keys(props).slice(-4), ['open', 'intended', 'followups', 'blocked']);
  assert.deepEqual(props.blocked.properties.kind.enum, ['check_failed_before', 'denied', 'test_conflict', 'missing']);
  assert.match(change.description, /status: complete only if nothing the request asked for is left/);
  const handIn = z.object(shapeOf(change.input_schema));
  assert.ok(handIn.safeParse({ summary: 's', status: 'partial', open: [{ what: 'negatives' }], intended: [{ path: 'src/a.js', line: 3, why: 'abstract' }], followups: [{ what: 'a CLI' }] }).success);
  assert.ok(handIn.safeParse({ summary: 's', status: 'blocked', blocked: { kind: 'denied', call: 'd1', note: 'the test needs approval' } }).success);
  assert.ok(!handIn.safeParse({ summary: 's' }).success, 'status is required');
  assert.ok(!handIn.safeParse({ summary: 's', status: 'done' }).success);
  assert.ok(!handIn.safeParse({ summary: 's', status: 'blocked', blocked: { kind: 'tired', note: 'n' } }).success);
  assert.ok(!handIn.safeParse({ summary: 's', status: 'blocked', blocked: { kind: 'missing' } }).success, 'a blocked report has a note');
  assert.ok(!handIn.safeParse({ summary: 's', status: 'complete', intended: [{ path: 'a.js', line: 0, why: 'w' }] }).success);
  assert.ok(!handIn.safeParse({ summary: 's', status: 'partial', open: Array.from({ length: props.open.maxItems + 1 }, (_, i) => ({ what: `o${i}` })) }).success);
  assert.ok(!handIn.safeParse({ summary: 's', status: 'blocked', blocked: { kind: 'denied', call: 'd'.repeat(props.blocked.properties.call.maxLength + 1), note: 'n' } }).success);
  assert.throws(() => zodOf({ type: 'null' }), /not in the subset/);
  // main.ts builds its tools from init.app_tools only, with no schema or limit of its own.
  const main = fs.readFileSync(path.join(adapterDir, 'main.ts'), 'utf8');
  const tools = main.slice(main.indexOf('function appTools('), main.indexOf('\nfunction preview('));
  assert.match(tools, /shapeOf\(t\.input_schema\)/);
  assert.doesNotMatch(tools, /z\.|\.max\(|submit_/, 'no schema, cap or tool name of its own');
  assert.ok(!fs.existsSync(path.join(adapterDir, 'submit-schema.ts')), 'retired: the core emits every schema');
});

// ----- Task controls (docs/controls-spec.md §4.1, lean scope): what init.controls becomes in Claude Code's options, and
// what the SDK reports becomes in v2's events. adapters/claude-code/controls.ts has no imports, so it loads here as it is.

const CONTROLS = { effort: null, max_effort: null, thinking: 'adaptive', fast: false, workflows: { on: false, max_agents: 2 }, background: true };
const eventFits = (e) => fits(SCHEMA.$defs.Event, e);

test("init.controls become Claude Code's options: settings, thinking, tools, environment", async () => {
  const c = await import('../adapters/claude-code/controls.ts');
  assert.deepEqual(c.sdkSettings(CONTROLS), { workflowKeywordTriggerEnabled: false }, 'nothing chosen: only the keyword trigger stays off');
  assert.deepEqual(c.sdkSettings({ ...CONTROLS, workflows: { on: true, max_agents: 2 }, max_effort: 'high', fast: true }), { workflowKeywordTriggerEnabled: false, ultracode: true, maxEffortLevel: 'high', fastMode: true });
  assert.deepEqual(c.thinkingOption(CONTROLS), { type: 'adaptive', display: 'summarized' });
  assert.deepEqual(c.thinkingOption({ ...CONTROLS, thinking: 'off' }), { type: 'disabled' });
  // MR.5: the tools of the classes init.restrictions switches off (runtime-spec §5.1): the web and Workflow as before, and
  // the file and shell tools a read-only or shell-off task asks off; nothing asked, nothing taken off.
  assert.deepEqual(c.disallowedTools(['web_fetch', 'web_search', 'workflow']), ['WebFetch', 'WebSearch', 'Workflow']);
  assert.deepEqual(c.disallowedTools([]), [], 'web access and ultracode: nothing taken off');
  assert.deepEqual(c.disallowedTools(['write', 'edit', 'run_command']), ['Write', 'Edit', 'NotebookEdit', 'Bash', 'PowerShell', 'Monitor']);
  assert.deepEqual(Object.keys(c.CLASS_TOOLS), entry.capabilities.gate.switch_off, 'the classes the entry says the adapter can switch off');
  // What it cannot apply is refused, in words: a class it cannot switch off, anything to contain, a name like a prototype's.
  assert.equal(c.restrictionRefused({ off: ['write', 'web_fetch'], contain: [] }), null);
  assert.match(c.restrictionRefused({ off: ['search'], contain: [] }), /cannot switch off search/);
  assert.match(c.restrictionRefused({ off: ['constructor'], contain: [] }), /cannot switch off constructor/);
  assert.match(c.restrictionRefused({ off: [], contain: ['write'] }), /cannot contain write/);
  // The controls' report narrows the entry: the classes switched off, no step 6 contexts; main.ts's sessionCaps then
  // reports what a task's session does instead: the Stop hook as the settle gate (M6.2), the two contexts (M6.6).
  assert.deepEqual(c.reportedCaps(['write', 'edit']), { gate: { coverage: { write: 'off', edit: 'off' } }, settle: { kind: 'none' }, batch_context: 'none', compaction_context: 'none' });
  assert.deepEqual(c.controlsEnv({ ...CONTROLS, workflows: { on: false, max_agents: 3 } }, false, 'claude-opus-5-5', null), { CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS: '3' });
  assert.deepEqual(c.controlsEnv(CONTROLS, true, 'kimi-k3', 131072), {
    CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS: '2', ANTHROPIC_DEFAULT_FABLE_MODEL: 'kimi-k3', CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL: 'kimi-k3', CLAUDE_CODE_MAX_CONTEXT_TOKENS: '131072',
  });
  assert.ok(!('CLAUDE_CODE_MAX_CONTEXT_TOKENS' in c.controlsEnv(CONTROLS, false, 'claude-opus-5-5', 131072)), 'the window is a third party setting');
  // main.ts passes them all, and sets no effort variable of its own.
  const main = fs.readFileSync(path.join(adapterDir, 'main.ts'), 'utf8');
  for (const use of ['disallowedTools(cfg.restrictions.off)', 'caps: sessionCaps(cfg.restrictions.off, cfg)', 'const caps = reportedCaps(off)', 'delete caps.settle', 'restrictionRefused(init.restrictions)', 'thinking: thinkingOption(cfg.controls)', 'settings: sdkSettings(cfg.controls)', '{ effort: cfg.controls.effort }', 'controlsEnv(cfg.controls,', 'append: cfg.system_append', 'pathToClaudeCodeExecutable: cfg.runtime.exe']) {
    assert.ok(main.includes(use), use);
  }
  assert.doesNotMatch(main, /CLAUDE_CODE_EFFORT_LEVEL|CLAUDE_CODE_EXTRA_BODY/);
});

test('MR.5: the Claude adapter refuses what of init.restrictions it cannot apply, before Claude Code starts (host.restriction_failed)', async () => {
  for (const restrictions of [{ off: ['search'], contain: [] }, { off: [], contain: ['write'] }]) {
    const dir = scratch();
    const h = startAdapter();
    try {
      h.send(init(dir, { restrictions }));
      assert.equal(await exitWithin(h.exited, 30000), 1);
      assert.deepEqual(h.messages.map((m) => [m.type, m.code]), [['fatal', 'host.restriction_failed']], JSON.stringify(h.messages));
      assert.deepEqual(h.misfits, []);
    } finally {
      h.child.kill();
      removeScratch(dir);
    }
  }
});

test('what the SDK reports becomes v2 events: usage, thinking, background work, notices, retries, context', async () => {
  const c = await import('../adapters/claude-code/controls.ts');
  // A response's usage as its first message carries it, with the subagent that made it; not final (Claude Code's
  // output counts arrive whole only in the turn's totals).
  const start = { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 3000, cache_creation_input_tokens: 500, cache_creation: { ephemeral_5m_input_tokens: 300, ephemeral_1h_input_tokens: 200 }, speed: 'fast' };
  const usage = c.usageEvent({ type: 'assistant', message: { id: 'msg_1', model: 'claude-opus-5-5', usage: start }, parent_tool_use_id: 'toolu_1', agent_id: 'a1' });
  assert.deepEqual(usage, {
    kind: 'usage', response_id: 'msg_1', model: 'claude-opus-5-5', agent: { id: 'a1' }, tokens: { input: 1000, output: 1, cache_read: 3000, cache_write: 500, cache_write_1h: 200 }, final: false, fast: true,
  });
  assert.equal(c.usageEvent({ type: 'assistant', message: { id: 'm', content: [] } }), null, 'no usage, no event');
  assert.deepEqual(c.usageEvent({ type: 'assistant', message: { id: 'm', usage: { input_tokens: -5, output_tokens: 'x' } } }).tokens, { input: 0, output: 0, cache_read: 0, cache_write: 0, cache_write_1h: 0 });
  // The SDK's per-model running totals, summed and per model.
  const modelUsage = {
    'claude-opus-5-5': { inputTokens: 4000, outputTokens: 800, cacheReadInputTokens: 12000, cacheCreationInputTokens: 2000, cacheCreationEphemeral1hInputTokens: 800, costUSD: 0.09 },
    'claude-haiku-5-5': { inputTokens: 10, outputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.0001 },
  };
  assert.deepEqual(c.usageTotal(modelUsage), { input: 4010, output: 801, cache_read: 12000, cache_write: 2000, cache_write_1h: 800 });
  assert.deepEqual(c.usageByModel(modelUsage)['claude-haiku-5-5'], { input: 10, output: 1, cache_read: 0, cache_write: 0, cache_write_1h: 0 });
  assert.deepEqual(c.usageTotal(undefined), { input: 0, output: 0, cache_read: 0, cache_write: 0, cache_write_1h: 0 });
  // Thinking: the main agent's, as written; redacted thinking as an empty block; a subagent's not at all.
  const markup = '<b>bold</b> <img src=x onerror=alert(1)>';
  assert.deepEqual(c.thinkingEvents({ message: { content: [{ type: 'thinking', thinking: markup, signature: 's' }] }, parent_tool_use_id: null }), [{ kind: 'thinking', text: markup }]);
  assert.deepEqual(c.thinkingEvents({ message: { content: [{ type: 'redacted_thinking', data: 'x' }] }, parent_tool_use_id: null }), [{ kind: 'thinking', text: '', redacted: true }]);
  assert.deepEqual(c.thinkingEvents({ message: { content: [{ type: 'thinking', thinking: 'sub' }] }, parent_tool_use_id: 'toolu_9' }), []);
  // Background work in v2's names and types.
  const started = c.backgroundEvent({ type: 'system', subtype: 'task_started', task_id: 'b1', task_type: 'local_bash', description: 'bg', tool_use_id: 'toolu_2', is_backgrounded: true });
  assert.deepEqual(JSON.parse(JSON.stringify(started)), { kind: 'background', state: 'started', id: 'b1', type: 'command', label: 'bg', call_id: 'toolu_2', background: true });
  for (const [t, v2] of [['local_agent', 'agent'], ['local_workflow', 'workflow'], ['monitor', 'monitor'], ['remote_agent', 'other']]) {
    assert.equal(c.backgroundEvent({ type: 'system', subtype: 'task_started', task_id: 'x', task_type: t }).type, v2, t);
  }
  const ended = c.backgroundEvent({ type: 'system', subtype: 'task_notification', task_id: 'b1', status: 'completed', summary: 'done', usage: { total_tokens: 7, tool_uses: 1, duration_ms: 50 } });
  assert.deepEqual(ended, { kind: 'background', state: 'ended', id: 'b1', status: 'completed', summary: 'done', tokens: 7, tool_uses: 1, duration_ms: 50 });
  assert.equal(c.backgroundEvent({ type: 'system', subtype: 'task_progress', task_id: 'w1', description: 'wf', usage: { total_tokens: 1, tool_uses: 0, duration_ms: 5 }, workflow_progress: [{ agentId: 'a2', label: 'one', state: 'running' }] }).agents[0].id, 'a2');
  assert.deepEqual(JSON.parse(JSON.stringify(c.backgroundEvent({ type: 'system', subtype: 'task_updated', task_id: 'b1', patch: { status: 'killed' } }))), { kind: 'background', state: 'progress', id: 'b1', status: 'stopped' }, 'an ending in v2 words');
  assert.deepEqual(JSON.parse(JSON.stringify(c.backgroundEvent({ type: 'system', subtype: 'task_updated', task_id: 'b1', patch: { status: 'running' } }))), { kind: 'background', state: 'progress', id: 'b1' }, 'not an ending: none');
  assert.deepEqual(c.backgroundEvent({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1' }, { task_id: 'w', ambient: true }] }), { kind: 'background_live', ids: ['b1'] });
  assert.equal(c.backgroundEvent({ type: 'system', subtype: 'init' }), null);
  assert.deepEqual(c.noticeEvent({ type: 'system', subtype: 'notification', text: 'hi' }), { kind: 'notice', text: 'hi' });
  assert.deepEqual(c.noticeEvent({ type: 'system', subtype: 'informational', content: 'note' }), { kind: 'notice', text: 'note' });
  // A retry is the window's to say (F22): its numbers, never a sentence; a wait for a plan's limit says when it ends.
  assert.deepEqual(c.retryEvent({ type: 'system', subtype: 'api_retry', attempt: 2, max_retries: 10, retry_delay_ms: 500, error_status: 529 }), { kind: 'retry', attempt: 2, max: 10, status: 529, delay_ms: 500 });
  assert.equal(c.retryEvent({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 3, retry_delay_ms: 1, error_status: null, usage_limit: { resets_at: 1767000000 } }).resets_at, new Date(1767000000 * 1000).toISOString());
  assert.deepEqual(c.contextEvent({ totalTokens: 17549, maxTokens: 400000, percentage: 4, autoCompactThreshold: 367000, model: 'claude-opus-5-5', categories: [] }), {
    kind: 'context', used: 17549, size: 400000, percent: 4, compact_at: 367000, model: 'claude-opus-5-5',
  });
  for (const e of [usage, started, ended, c.backgroundEvent({ type: 'system', subtype: 'background_tasks_changed', tasks: [] }), c.noticeEvent({ type: 'system', subtype: 'notification', text: 'n' }), c.retryEvent({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 2, retry_delay_ms: 1, error_status: 500 }), c.contextEvent({ totalTokens: 1, maxTokens: 2, percentage: 3, autoCompactThreshold: 2, model: 'm' })]) {
    assert.equal(eventFits(JSON.parse(JSON.stringify(e))), null, JSON.stringify(e));
  }
  // main.ts sends them under these kinds, and no sentence of its own for a retry.
  const main = fs.readFileSync(path.join(adapterDir, 'main.ts'), 'utf8');
  assert.doesNotMatch(main, /重试|kind: 'status'|kind: 'subtask'|kind: 'tool_use'|kind: 'result', subtype/);
});

// QA F1, F10 (e2e-controls run 8): a request the hold refused comes back from Claude Code as an assistant message it wrote
// itself: model "<synthetic>", `error: "unknown"`, zero usage, and its text "API Error: 400 Secure ADE: …". It is one coded
// error event, never the agent's words, and no request the meter counts.
test("Claude Code's own message for a failed request: one coded error with its words, no text event, no usage", async () => {
  const c = await import('../adapters/claude-code/controls.ts');
  const said = 'API Error: 400 Secure ADE: the user interrupted this task; it continues with their next message';
  const zero = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const synthetic = { type: 'assistant', error: 'unknown', parent_tool_use_id: null, message: { id: 'b1c2', model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: said }], usage: zero } };
  assert.equal(c.SYNTHETIC_MODEL, '<synthetic>');
  assert.deepEqual(c.apiErrorEvent(synthetic), { kind: 'error', code: 'host.api_error', message: said });
  assert.equal(c.usageEvent(synthetic), null, 'no model was asked: no request, no cost');
  const report = { type: 'assistant', parent_tool_use_id: null, message: { id: 'r1', model: '<synthetic>', content: [{ type: 'text', text: '## Context Usage' }], usage: zero } };
  assert.equal(c.usageEvent(report), null);
  assert.equal(c.apiErrorEvent(report), null);
  const real = { type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_1', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'hi' }], usage: { ...zero, input_tokens: 10, output_tokens: 1 } } };
  assert.equal(c.apiErrorEvent(real), null);
  assert.equal(c.usageEvent(real).model, 'claude-opus-5-5');
  assert.deepEqual(c.apiErrorEvent({ ...synthetic, error: 'rate_limit', message: { ...synthetic.message, content: [{ type: 'text', text: 'API Error: 429' }, { type: 'text', text: 'slow down' }] } }).message, 'API Error: 429\nslow down');
  const main = fs.readFileSync(path.join(adapterDir, 'main.ts'), 'utf8');
  assert.match(main, /const failed = apiErrorEvent\(msg\);\n\s+if \(failed\) return \[failed\];/);
  assert.doesNotMatch(main, /模型返回错误/);
});

// docs/runtime-spec.md §5.1 "Events": a result's ending as turn_end.reason, and Claude Code's own word for it in detail.
// Step 6 M6.2 (docs/anti-laziness-spec.md §3.1, §6.1): the Claude Code adapter's settle. Its Stop hook asks the core only
// when init.settle is there, with init.settle.timeout_s as its timeout; the settle request carries the turn's last text,
// the background work in v2's types, stop_hook_active as continued and the message the turn answers; continue keeps the
// turn going with the core's words; a settle Claude Code gives up on (its timeout) is withdrawn and gives no decision.
// The kit's fake model as turn_end.reasons and isolation.parts script it (docs/runtime-spec.md §9.1, §9.2): a step that
// fails serves its failures in order, then the last for every later request of the step, each in Anthropic's error
// shape with the step's headers; a script with `repeat` serves its last step for every later request of its run; every
// request records which of the watched strings its whole body holds.
test("the kit's fake model: scripted failures in Anthropic's error shape, the last again; a repeating script; watched strings", async () => {
  const { startFakeModel, errorAnswer, ERROR_TYPES } = await import('./conformance/fake-model.mjs');
  const key = 'sk-ant-framing-' + Math.random().toString(16).slice(2);
  const fake = await startFakeModel(key).ready;
  const ask = async (run, assistants = 0, extra = '') => {
    const messages = [{ role: 'user', content: `KIT:${run} go${extra}` }];
    for (let i = 0; i < assistants; i++) messages.push({ role: 'assistant', content: [{ type: 'text', text: 'before' }] }, { role: 'user', content: 'again' });
    const r = await fetch(`${fake.url}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key }, body: JSON.stringify({ model: 'm', messages, system: extra }) });
    return { status: r.status, retryAfter: r.headers.get('retry-after'), body: await r.json() };
  };
  try {
    fake.script('framing-fail', { steps: [{ fail: [{ status: 429, headers: { 'retry-after': '0' } }, { status: 500 }] }] });
    const served = [await ask('framing-fail'), await ask('framing-fail'), await ask('framing-fail')];
    assert.deepEqual(served.map((x) => [x.status, x.body.type, x.body.error.type]), [[429, 'error', 'rate_limit_error'], [500, 'error', 'api_error'], [500, 'error', 'api_error']]);
    assert.equal(served[0].retryAfter, '0');
    assert.deepEqual(fake.requests.filter((r) => r.run === 'framing-fail').map((r) => r.failed), [429, 500, 500]);
    assert.deepEqual(errorAnswer({ status: 400, message: 'prompt is too long: 2 tokens > 1 maximum' }).body, { type: 'error', error: { type: 'invalid_request_error', message: 'prompt is too long: 2 tokens > 1 maximum' } });
    assert.equal(errorAnswer({ status: 401 }).body.error.type, ERROR_TYPES[401]);
    // A repeating script serves its last step to every later request of its run; another runs its own steps then KIT-DONE.
    fake.script('framing-repeat', { repeat: true, steps: [{ text: 'FIRST' }, { text: 'CUT', end: 'max_tokens' }] });
    fake.script('framing-once', { steps: [{ text: 'FIRST' }] });
    const texts = async (run) => Promise.all([0, 1, 2, 3].map(async (n) => { const r = await ask(run, n); return [r.body.content[0].text, r.body.stop_reason]; }));
    assert.deepEqual(await texts('framing-repeat'), [['FIRST', 'end_turn'], ['CUT', 'max_tokens'], ['CUT', 'max_tokens'], ['CUT', 'max_tokens']]);
    assert.deepEqual(await texts('framing-once'), [['FIRST', 'end_turn'], ['KIT-DONE', 'end_turn'], ['KIT-DONE', 'end_turn'], ['KIT-DONE', 'end_turn']]);
    // A watched string in any part of a request's body: its system text here.
    fake.watch('FRAMING-MARK-1', 'FRAMING-MARK-2');
    await ask('framing-once', 0, ' FRAMING-MARK-2');
    assert.deepEqual(fake.requests.at(-1).watched, ['FRAMING-MARK-2']);
  } finally {
    await fake.close();
  }
});

// Live, on the pin, against the conformance kit's scripted model (tests/conformance/fake-model.mjs).
test('M6.2: the Stop hook as the settle request: a continue reaches the model, continued follows, an unanswered one is withdrawn', async () => {
  const { startFakeModel } = await import('./conformance/fake-model.mjs');
  const key = 'sk-ant-framing-' + Math.random().toString(16).slice(2);
  const fake = await startFakeModel(key).ready;
  const map = JSON.parse(fs.readFileSync(path.join(ade, 'crates', 'ade-core', 'runtimes', 'tools', 'claude-code.json'), 'utf8'));
  fake.script('framing-settle', { map, steps: [{ text: 'FRAMING-FIRST' }, { text: 'FRAMING-SECOND' }, { text: 'FRAMING-THIRD' }, { text: 'FRAMING-FOURTH' }] });
  const dir = scratch();
  const h = startAdapter();
  const settles = [];
  const PUSH = 'Secure ADE did not accept this stop (1 of 2). FRAMING-PUSH';
  try {
    h.onMessage = (m) => {
      if (m.type === 'request' && m.kind === 'tool_call') h.send({ type: 'reply', id: m.id, verdict: 'allow' });
      if (m.type !== 'request' || m.kind !== 'settle') return;
      settles.push(m);
      // The first stop is pushed, the second allowed; the third is left unanswered (the hook's timeout withdraws it).
      if (settles.length === 1) h.send({ type: 'reply', id: m.id, continue: true, message: PUSH });
      else if (settles.length === 2) h.send({ type: 'reply', id: m.id, continue: false });
    };
    h.send(init(dir, {
      prompt: { id: 'm-1', text: 'KIT:framing-settle Say something.' },
      auth: { mode: 'gateway', base_url: fake.url, token: key, format: 'anthropic', provider: { id: 'anthropic', name: 'Anthropic', third_party: false } },
      limits: { max_turns: 10, max_spend_usd: null },
      settle: { timeout_s: 3 },
    }));
    await h.until('the first turn ends', () => h.messages.some((m) => m.type === 'event' && m.event?.kind === 'turn_end'), 90000);
    assert.equal(settles.length, 2, JSON.stringify(settles));
    assert.deepEqual([settles[0].continued, settles[1].continued], [false, true], 'stop_hook_active as continued');
    assert.deepEqual([settles[0].message_id, settles[1].message_id], ['m-1', 'm-1'], 'the message the turn answers');
    assert.equal(settles[0].last_text, 'FRAMING-FIRST');
    assert.ok(Array.isArray(settles[0].background) && settles[0].background.every((b) => ['agent', 'workflow', 'command', 'monitor', 'other'].includes(b.type)), JSON.stringify(settles[0]));
    assert.equal(typeof settles[0].model, 'string');
    const main = fake.requests.filter((r) => r.run === 'framing-settle');
    assert.ok(main.length >= 2 && main[1].text.includes('FRAMING-PUSH'), 'the continue reached the next model request');
    // A user message held by the turn is the next turn's: a third settle, unanswered, is withdrawn at the hook's timeout,
    // and the stop happens.
    h.send({ type: 'user_message', id: 'm-2', text: 'Once more.', mode: 'queue' });
    await h.until('the withdrawal', () => h.messages.some((m) => m.type === 'cancel'), 60000);
    await h.until('the second turn ends', () => h.messages.filter((m) => m.type === 'event' && m.event?.kind === 'turn_end').length === 2, 60000);
    assert.equal(settles[2].message_id, 'm-2', 'the second turn answers the second message');
    assert.equal(h.messages.find((m) => m.type === 'cancel').id, settles[2].id, 'the unanswered settle is the one withdrawn');
    assert.ok(!h.messages.some((m) => m.type === 'event' && m.event?.kind === 'notice' && /stop hook problem/.test(m.event.text)), 'no terminal hint for a push');
    const ready = h.messages.find((m) => m.type === 'ready');
    assert.deepEqual(ready.caps.settle, { kind: 'native' }, 'the session reports its settle gate, the Stop hook (M6.6: as the canary of §6.5 reads it)');
    assert.deepEqual(h.misfits, []);
    h.send({ type: 'stop' });
    await exitWithin(h.exited, 30000);
  } finally {
    h.child.kill();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // The hook is there only with init.settle, its timeout init.settle.timeout_s, with no onFailure (Claude Code ignores it on
  // Stop, H4); Claude Code's background types become v2's.
  const src = fs.readFileSync(path.join(adapterDir, 'main.ts'), 'utf8');
  for (const piece of [
    "...(cfg.settle ? { Stop: [{ hooks: [settle], timeout: cfg.settle.timeout_s }] } : {})",
    "SETTLE_BACKGROUND: Record<string, string> = { shell: 'command', subagent: 'agent', monitor: 'monitor', workflow: 'workflow' }",
    "{ signal, onAbort: () => ({ continue: false }) });",
    "return r.continue === true ? { decision: 'block' as const, reason: String(r.message ?? '') } : {};",
  ]) {
    assert.ok(src.includes(piece), piece);
  }
  assert.ok(!/Stop: \[\{[^\n]*onFailure/.test(src), 'no onFailure on Stop');
});

// Step 6 M6.6 (docs/anti-laziness-spec.md §3.1, §6.1): the Claude Code adapter's contexts. PostToolBatch is the `batch`
// request: the main agent's calls of one batch as digests of their normalized input and result (a timing and a seed do not
// make two runs of one command differ), each with the class the core's tool_call reply gave it and, for a read only, its
// target as `path`; the reply's context reaches the next model request (H5). SessionStart after a compaction is the
// `compacted` request, whose context reaches the request after it; `system/compact_boundary` is the `compaction` event.
// Live, on the pin, against the conformance kit's scripted model.
test('M6.6: PostToolBatch as the batch request, SessionStart after a compaction as compacted, compact_boundary as compaction', async () => {
  const { startFakeModel } = await import('./conformance/fake-model.mjs');
  const key = 'sk-ant-framing-' + Math.random().toString(16).slice(2);
  const fake = await startFakeModel(key).ready;
  const map = JSON.parse(fs.readFileSync(path.join(ade, 'crates', 'ade-core', 'runtimes', 'tools', 'claude-code.json'), 'utf8'));
  const profile = JSON.parse(fs.readFileSync(new URL('./conformance/profiles/claude-code.json', import.meta.url), 'utf8'));
  const dir = scratch();
  const file = path.join(dir, 'wt', 'a.txt');
  fs.writeFileSync(file, 'hello\n');
  // One batch: a read, and one command twice, which prints a clock and a random number.
  const shell = { class: 'run_command', facets: { command: 'node -e "console.log(process.hrtime.bigint(), Math.random())"' } };
  const summary = { text: '<summary>The user asked for a file read and a command run twice; both were done.</summary>' };
  fake.script('framing-batch', { map, extra: profile.extra_input, steps: [{ calls: [{ class: 'read', facets: { paths: [file] } }, shell, shell] }, { text: 'FRAMING-AFTER-BATCH' }, summary, summary, summary, summary] });
  const NOTE = 'FRAMING-BATCH-NOTE';
  const BRIEF = 'FRAMING-BRIEF';
  const classes = { Read: 'read', Bash: 'run_command', PowerShell: 'run_command' };
  const h = startAdapter();
  try {
    h.onMessage = (m) => {
      if (m.type !== 'request') return;
      if (m.kind === 'tool_call') {
        const cls = classes[m.tool] ?? 'other';
        h.send({ type: 'reply', id: m.id, verdict: 'allow', action: { class: cls, target: cls === 'read' ? m.input.file_path : String(m.input.command ?? ''), map: 'claude-code' } });
      } else if (m.kind === 'batch') h.send({ type: 'reply', id: m.id, context: NOTE });
      else if (m.kind === 'compacted') h.send({ type: 'reply', id: m.id, context: BRIEF });
    };
    h.send(init(dir, {
      prompt: { id: 'm-1', text: 'KIT:framing-batch Read the file and run the command twice.' },
      auth: { mode: 'gateway', base_url: fake.url, token: key, format: 'anthropic', provider: { id: 'anthropic', name: 'Anthropic', third_party: false } },
      limits: { max_turns: 10, max_spend_usd: null },
    }));
    await h.until('the first turn ends', () => h.messages.some((m) => m.type === 'event' && m.event?.kind === 'turn_end'), 120000);
    const calls = h.messages.filter((m) => m.type === 'request' && m.kind === 'batch').flatMap((b) => b.calls);
    const made = h.messages.filter((m) => m.type === 'event' && m.event?.kind === 'call').map((m) => m.event.call_id);
    assert.deepEqual(calls.map((c) => c.call_id).sort(), made.sort(), 'the batch names the calls the session made');
    const read = calls.find((c) => c.class === 'read');
    assert.equal(read.path, file, "a read carries the target the core's reply gave it");
    const runs = calls.filter((c) => c.class === 'run_command');
    assert.ok(runs.length === 2 && runs.every((c) => !('path' in c)), 'only a read names a path: ' + JSON.stringify(calls));
    assert.ok(calls.every((c) => c.error === false && /^[0-9a-f]{64}$/.test(c.input_sha256) && /^[0-9a-f]{64}$/.test(c.result_sha256)), JSON.stringify(calls));
    const printed = h.messages.filter((m) => m.type === 'event' && m.event?.kind === 'result' && runs.some((c) => c.call_id === m.event.call_id)).map((m) => m.event.preview);
    assert.ok(printed.length === 2 && printed[0] !== printed[1], 'the two runs printed different numbers: ' + JSON.stringify(printed));
    assert.deepEqual([runs[0].input_sha256, runs[0].result_sha256], [runs[1].input_sha256, runs[1].result_sha256], 'a timing and a seed do not make them differ');
    assert.notEqual(read.result_sha256, runs[0].result_sha256);
    const main = fake.requests.filter((r) => r.run === 'framing-batch');
    assert.ok(main.length >= 2 && main[1].text.includes(NOTE), "the batch reply's context reached the next model request");
    // A compaction (the user's /compact, E2): compact_boundary as the compaction event, SessionStart as compacted.
    h.send({ type: 'user_message', id: 'm-2', text: '/compact', mode: 'queue' });
    await h.until('the compacted request', () => h.messages.some((m) => m.type === 'request' && m.kind === 'compacted'), 120000);
    await h.until('the compaction event', () => h.messages.some((m) => m.type === 'event' && m.event?.kind === 'compaction'), 30000);
    const compaction = h.messages.find((m) => m.type === 'event' && m.event?.kind === 'compaction').event;
    assert.deepEqual([compaction.phase, compaction.reason, typeof compaction.tokens_before], ['end', 'manual', 'number'], JSON.stringify(compaction));
    const asked = h.messages.find((m) => m.type === 'request' && m.kind === 'compacted');
    assert.ok(asked.tokens_before === undefined || asked.tokens_before === compaction.tokens_before, 'its counts are the compaction\'s, when they came first: ' + JSON.stringify(asked));
    h.send({ type: 'user_message', id: 'm-3', text: 'FRAMING-GO-ON', mode: 'queue' });
    await h.until('a request after the compaction', () => fake.requests.some((r) => r.text.includes('FRAMING-GO-ON')), 120000);
    assert.ok(fake.requests.find((r) => r.text.includes('FRAMING-GO-ON')).text.includes(BRIEF), "the compacted reply's context reached the request after the compaction");
    const ready = h.messages.find((m) => m.type === 'ready');
    assert.deepEqual([ready.caps.batch_context, ready.caps.compaction_context], ['native', 'native'], 'the session reports both contexts: ' + JSON.stringify(ready.caps));
    assert.ok(!('settle' in ready.caps), 'without init.settle, no settle gate of its own');
    assert.deepEqual(h.misfits, []);
    h.send({ type: 'stop' });
    await exitWithin(h.exited, 30000);
  } finally {
    h.child.kill();
    await fake.close();
    // After a failed assertion Claude Code may still hold the folder a moment: retried, so the assertion is what shows.
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
  const src = fs.readFileSync(path.join(adapterDir, 'main.ts'), 'utf8');
  for (const piece of [
    'PostToolBatch: [{ hooks: [batch], timeout: CONTEXT_HOOK_TIMEOUT_S }]',
    "SessionStart: [{ matcher: 'compact', hooks: [compacted], timeout: CONTEXT_HOOK_TIMEOUT_S }]",
    'if (closed || h.agent_id) return {};',
    'delete caps.batch_context;',
    'delete caps.compaction_context;',
  ]) {
    assert.ok(src.includes(piece), piece);
  }
});

// The fix stage (Gatekeeper after M6.6, item 9): the batch hook waits for a result the session has not yielded yet at the
// adapter's named interval, up to its named limit, never at a bare number of milliseconds.
test("the batch hook's wait for a call's result is named", () => {
  const src = fs.readFileSync(path.join(adapterDir, 'main.ts'), 'utf8');
  const from = src.indexOf('async function resultOf(');
  const body = src.slice(from, src.indexOf('\n}\n', from));
  assert.ok(from > 0 && body.includes('setTimeout(r, BATCH_RESULT_POLL_MS)') && body.includes('BATCH_RESULT_WAIT_MS'), body);
  assert.equal(body.match(/setTimeout\([^)]*?\b\d+\s*\)/g), null, 'no bare interval');
  assert.match(src, /export const BATCH_RESULT_POLL_MS = \d+;/);
});

// The digests' normalization is one rule on both sides (step 6 §4.11): the adapter's NORMALIZE (main.ts) is the core's
// evidence::NORMALIZE, pattern for pattern, and JavaScript reads those patterns as the core's tests expect the regex crate to.
test("M6.6: the adapter's NORMALIZE is the core's normalize_output, read alike", () => {
  const ts = fs.readFileSync(path.join(adapterDir, 'main.ts'), 'utf8');
  const rs = fs.readFileSync(path.join(ade, 'crates', 'ade-core', 'src', 'evidence.rs'), 'utf8');
  const adapter = [...ts.matchAll(/\[String\.raw`(.*?)`, '(.*?)'\]/g)].map((x) => [x[1], x[2]]);
  const decl = /pub const NORMALIZE: &\[\(&str, &str\)\] = &\[(.*)\];/.exec(rs)[1];
  const core = [...decl.matchAll(/\(r#"(.*?)"#, "(.*?)"\)|\(r"(.*?)", "(.*?)"\)/g)].map((x) => [x[1] ?? x[3], x[2] ?? x[4]]);
  assert.equal(core.length, 2, decl);
  assert.deepEqual(adapter, core);
  const normalize = (s) => core.reduce((t, [p, to]) => t.replace(new RegExp(p, 'g'), to), s);
  // As evidence.rs normalize_output_cases has them.
  assert.equal(normalize('took 12ms'), 'took #ms');
  assert.equal(normalize('/Templates/x'), '/Templates/x');
  assert.equal(normalize('record r-3f2a9c: check unit failed'), normalize('record r-0b11e7: check unit failed'));
  assert.equal(normalize('{"path":"C:\\\\Users\\\\me\\\\AppData\\\\Local\\\\Temp\\\\jest_k3xz\\\\a.txt"}'), normalize('{"path":"C:\\\\Users\\\\me\\\\AppData\\\\Local\\\\Temp\\\\jest_qwpv\\\\a.txt"}'));
  assert.notEqual(normalize('src/add.js'), normalize('src/sub.js'));
  assert.notEqual(normalize('deadbeef'), normalize('facade'));
});

test("a turn's end: Claude Code's result as v2's reason, its own word in detail", async () => {
  const c = await import('../adapters/claude-code/controls.ts');
  const seen = { lastError: null, resetsAt: null };
  const end = (msg, s = seen) => c.turnEnd(msg, s);
  assert.deepEqual(end({ subtype: 'success', is_error: false, terminal_reason: 'completed' }), { reason: 'completed', is_error: false, detail: 'completed' });
  assert.deepEqual(end({ subtype: 'success', is_error: true, terminal_reason: 'api_error' }), { reason: 'error', is_error: true, detail: 'api_error' });
  assert.equal(end({ subtype: 'success', is_error: true }, { lastError: 'authentication_failed', resetsAt: null }).reason, 'auth');
  assert.deepEqual(end({ subtype: 'success', is_error: true, terminal_reason: 'api_error' }, { lastError: 'rate_limit', resetsAt: '2026-12-25T00:00:00.000Z' }), { reason: 'quota', is_error: true, detail: 'api_error', resets_at: '2026-12-25T00:00:00.000Z' });
  assert.equal(end({ subtype: 'error_max_turns', is_error: true }).reason, 'limit_turns');
  assert.deepEqual(end({ subtype: 'error_max_budget_usd', is_error: true }), { reason: 'limit_budget', is_error: true, detail: 'error_max_budget_usd' });
  assert.deepEqual(end({ subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming' }), { reason: 'interrupted', is_error: true, detail: 'aborted_streaming' });
  assert.equal(end({ subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_tools' }).reason, 'interrupted');
  assert.deepEqual(end({ subtype: 'error_during_execution', is_error: true, terminal_reason: 'model_error' }), { reason: 'error', is_error: true, detail: 'model_error' });
  assert.deepEqual(end({ subtype: 'error_max_structured_output_retries', is_error: true }), { reason: 'error', is_error: true, detail: 'error_max_structured_output_retries' });
  // turn_end.reasons, as Claude Code 2.1.353 ends each (the kit's raw messages, docs/runtime-notes.md "Backstop"): a
  // conversation the window cannot hold is its terminal reason `prompt_too_long`, whatever the last message said.
  assert.deepEqual(end({ subtype: 'success', is_error: true, terminal_reason: 'prompt_too_long' }), { reason: 'limit_context', is_error: true, detail: 'prompt_too_long' });
  assert.equal(end({ subtype: 'success', is_error: true, terminal_reason: 'prompt_too_long' }, { lastError: 'invalid_request', resetsAt: null }).reason, 'limit_context');
  // A refusal: the result's stop reason, whatever the synthetic message's error says; a response cut at its output limit
  // after Claude Code's three recoveries: that message's error.
  const raw = (stop) => ({ subtype: 'success', is_error: true, stop_reason: stop, terminal_reason: 'api_error' });
  assert.deepEqual(end(raw('refusal'), { lastError: 'invalid_request', resetsAt: null }), { reason: 'refused', is_error: true, detail: 'api_error' });
  assert.deepEqual(end(raw('stop_sequence'), { lastError: 'max_output_tokens', resetsAt: null }), { reason: 'limit_tokens', is_error: true, detail: 'api_error' });
  assert.equal(end(raw('stop_sequence'), { lastError: 'server_error', resetsAt: null }).reason, 'error', 'a 5xx past the retries');
  assert.equal(end(raw('stop_sequence'), { lastError: 'authentication_failed', resetsAt: null }).reason, 'auth');
  assert.equal(end({ subtype: 'success', is_error: false, stop_reason: 'refusal' }).reason, 'completed', 'a turn Claude Code ended well is completed');
  for (const [k, v] of Object.entries(c.STOP_REASONS)) assert.equal(end(raw(k)).reason, v, k);
  assert.equal(end({ subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming' }, { lastError: 'authentication_failed', resetsAt: null }).reason, 'interrupted', 'an interrupt before the error it cut short');
  assert.equal(end({ subtype: 'error_max_turns', is_error: true, terminal_reason: 'max_turns' }, { lastError: 'authentication_failed', resetsAt: null }).reason, 'limit_turns', 'a limit before the last error');
  for (const [k, v] of Object.entries(c.TERMINAL_REASONS)) assert.equal(end({ subtype: 'success', is_error: true, terminal_reason: k }).reason, v, k);
  for (const [k, v] of Object.entries(c.ERROR_REASONS)) assert.equal(end({ subtype: 'success', is_error: true, terminal_reason: 'api_error' }, { lastError: k, resetsAt: null }).reason, v, k);
  const main = fs.readFileSync(path.join(adapterDir, 'main.ts'), 'utf8');
  assert.match(main, /kind: 'turn_end', \.\.\.end, model_turns: msg\.num_turns/);
  assert.match(main, /kind: 'usage_total', tokens/);
});

// §4.2 `isolation`, §3.7 `ready.isolation` (CX-12): Claude Code loads the user's and the repository's configuration by
// setting source, each bringing its settings, hooks, MCP servers, skills, commands, context files and rules together; a
// source is given only when every part it brings may load, and the session reports what those bring, with the user's
// sign-in in own-login mode (no folder of the task's own).
test("Claude Code's isolation: setting sources by the parts the profile lets load; ready names what loads", async () => {
  const c = await import('../adapters/claude-code/controls.ts');
  assert.deepEqual(c.isolation([], false), { sources: [], strictMcp: true, loads: [] }, "gateway mode's profile: nothing of the user's or the repository's");
  assert.deepEqual(c.isolation(['sign_in'], true), { sources: [], strictMcp: true, loads: ['sign_in'] }, 'own login: the sign-in, no setting source, no MCP server but the app\'s');
  assert.deepEqual(c.isolation(['sign_in'], false), { sources: [], strictMcp: true, loads: [] }, 'gateway mode reads no sign-in of the user, whatever the profile says');
  const all = [...new Set(Object.values(c.SOURCE_PARTS).flat())];
  assert.deepEqual(c.isolation(all, true), { sources: ['user', 'project', 'local'], strictMcp: false, loads: ['sign_in', ...all] });
  // A source that would bring a part the profile keeps out is not given; one whose every part may load is.
  assert.deepEqual(c.isolation(all.filter((p) => p !== 'skills'), false), { sources: ['local'], strictMcp: false, loads: [...c.SOURCE_PARTS.local] });
  assert.deepEqual(c.isolation(['settings', 'hooks', 'mcp'], false), { sources: [], strictMcp: false, loads: [] }, 'no source brings only these; gateway mode has no servers of the user');
  assert.deepEqual(c.isolation(['sign_in', 'mcp'], true), { sources: [], strictMcp: false, loads: ['sign_in', 'mcp'] }, "own login: the user's own servers, which no source brings");
  for (const [s, parts] of Object.entries(c.SOURCE_PARTS)) assert.deepEqual(c.isolation(parts, false).sources.includes(s), true, s);
  // main.ts gives Claude Code those sources and that switch, in the probe and in a task, and says the parts in `ready`.
  const main = fs.readFileSync(path.join(adapterDir, 'main.ts'), 'utf8');
  assert.equal([...main.matchAll(/settingSources: loadsOf\(cfg\)\.sources,/g)].length, 2);
  assert.equal([...main.matchAll(/strictMcpConfig: loadsOf\(cfg\)\.strictMcp,/g)].length, 2);
  assert.doesNotMatch(main, /settingSources: \[\]/);
  assert.equal([...main.matchAll(/isolation: \{ loads: loadsOf\(cfg\)\.loads \}/g)].length, 2);
  assert.match(main, /const loadsOf = \(cfg: Init\) => isolation\(cfg\.runtime\.isolation\.loads, cfg\.auth\.mode === 'own_login'\);/);
  // The entry's every profile names only parts the catalogs know (Appendix B `isolation.part.*`).
  for (const p of Object.values(entry.isolation)) for (const part of [...p.loads, ...p.skips]) assert.ok([c.SIGN_IN, ...all].includes(part), part);
});

test('the session report: models by the id they stand for, the account without its label, the settings check, the throttle and the end at a limit', async () => {
  const c = await import('../adapters/claude-code/controls.ts');
  assert.deepEqual(c.modelRows([
    { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default', supportsEffort: true, supportedEffortLevels: ['low', 'high'], supportsAdaptiveThinking: true, supportsFastMode: true },
    { value: 'opus', resolvedModel: 'claude-opus-5-5', supportsEffort: true, supportedEffortLevels: ['max'] },
    { value: 'x', supportsEffort: false, supportedEffortLevels: ['low'] },
  ]), [
    { id: 'claude-opus-5-5', name: 'Default', efforts: ['low', 'high'], fast: true },
    { id: 'x', efforts: [] },
  ]);
  assert.deepEqual(c.modelRows(undefined), []);
  assert.deepEqual(c.accountOf({ apiKeySource: 'ANTHROPIC_API_KEY', apiProvider: 'firstParty', email: 'someone@example.com' }), { signed_in: true, kind: 'api_key' });
  assert.deepEqual(c.accountOf({ apiKeySource: 'none', tokenSource: 'claude.ai', subscriptionType: 'max' }), { signed_in: true, kind: 'subscription' });
  assert.deepEqual(c.accountOf({}), { signed_in: false, kind: 'unknown' });
  assert.equal(c.settingsState({ errors: [], sources: [{ source: 'flagSettings' }] }), 'ok');
  assert.equal(c.settingsState({ sources: ['flagSettings'] }), 'ok');
  assert.equal(c.settingsState({ errors: [{ path: 'fastMode' }], sources: [{ source: 'flagSettings' }] }), 'rejected', 'a wrong-typed value');
  assert.equal(c.settingsState({ errors: [], sources: [] }), 'rejected', 'the layer was dropped');
  const t = new c.Throttle(500);
  assert.ok(t.ready('a', 1000) && !t.ready('a', 1400) && t.ready('b', 1400) && t.ready('a', 1500));
  assert.ok(c.limitEnd('error_max_budget_usd', false) && c.limitEnd('error_max_turns', false));
  assert.ok(!c.limitEnd('error_max_budget_usd', true), 'something happened since: a real failure');
  assert.ok(!c.limitEnd('error_during_execution', false) && !c.limitEnd('success', false) && !c.limitEnd(null, false));
});

// ----- Mid-task commands (docs/controls-spec.md §3.1, §4; docs/runtime-spec.md §5.1 "Commands"): the command lane, questions.

test('a command becomes the SDK call that applies it; an interrupt says what still runs; an answer becomes Claude Code\'s', async () => {
  const c = await import('../adapters/claude-code/controls.ts');
  // The effort and fast mode only when they change; ultracode always (an effort change alone turns it off).
  assert.deepEqual(c.flagSettings({ effort: 'low', ultracode: true }), { effortLevel: 'low', ultracode: true });
  assert.deepEqual(c.flagSettings({ effort: null, ultracode: false }), { effortLevel: null, ultracode: false }, 'null: the model default');
  assert.deepEqual(c.flagSettings({ fast: true, ultracode: false }), { fastMode: true, ultracode: false });
  assert.deepEqual(c.flagSettings({ ultracode: true }), { ultracode: true });
  const changed = (tasks) => ({ type: 'system', subtype: 'background_tasks_changed', tasks });
  let live = c.liveTasks(changed([{ task_id: 'b1', task_type: 'local_bash' }, { task_id: 'w', task_type: 'monitor', ambient: true }, { task_id: 'a1', task_type: 'local_agent' }]), []);
  assert.deepEqual(live, [{ task_id: 'b1', task_type: 'local_bash' }, { task_id: 'a1', task_type: 'local_agent' }]);
  assert.equal(c.liveTasks({ type: 'assistant' }, live), live, 'other messages leave it');
  // The receipt in v2's words: only the messages this adapter sent count as queued; only commands as still running.
  const sent = new Set(['u1', 'u2']);
  assert.deepEqual(c.interruptData({ still_queued: ['u1', 'cron-9'] }, sent, live), { queued: 1, running: [{ id: 'b1', type: 'command' }] });
  assert.deepEqual(c.interruptData(undefined, sent, []), { queued: 0, running: [] }, 'an older CLI answers nothing');
  assert.deepEqual(c.contextData({ totalTokens: 10, maxTokens: 100, percentage: 10, autoCompactThreshold: 90, model: 'm' }), { used: 10, size: 100, percent: 10, compact_at: 90, model: 'm' });
  // A question answered: v2's neutral answer (by question position) becomes the questions echoed with the answers keyed by
  // each question's exact text, labels and the user's own words joined with ", ", and the notes as annotations (probe A1).
  const opt = (label) => ({ label, description: 'd' });
  const input = { questions: [{ question: 'Q-ONE: pick?', header: 'Pick', multiSelect: false, options: [opt('A'), opt('B')] }, { question: 'Q-TWO: many?', header: 'Many', multiSelect: true, options: [opt('X'), opt('Y'), opt('Z')] }] };
  const answer = { answers: [{ id: '0', labels: ['B'], notes: 'because' }, { id: '1', labels: ['X', 'Z'], other: 'typed' }] };
  assert.equal(fits(SCHEMA.$defs.Answer, answer), null);
  assert.deepEqual(c.questionAnswer(input, answer), {
    behavior: 'allow',
    updatedInput: { ...input, answers: { 'Q-ONE: pick?': 'B', 'Q-TWO: many?': 'X, Z, typed' }, annotations: { 'Q-ONE: pick?': { notes: 'because' } } },
  });
  assert.deepEqual(c.questionAnswer(input, { answers: [{ id: '0', labels: ['A'] }] }).updatedInput, { ...input, answers: { 'Q-ONE: pick?': 'A' } }, 'no notes, no annotations');
  assert.equal(c.QUESTION_TOOL, 'AskUserQuestion');
  assert.equal(c.ANSWER_JOIN, ', ');
});

test('main.ts runs the commands one at a time, an interrupt at once and a second one harmlessly, and never lets a question through without answers', async () => {
  const main = fs.readFileSync(path.join(adapterDir, 'main.ts'), 'utf8');
  const at = main.indexOf('function onCommand(');
  assert.match(main.slice(at, main.indexOf('\n}\n', at)), /peer\.command\(m\.id, m\.op === 'interrupt', \(\) => runCommand\(m\)\);/);
  const run = main.slice(main.indexOf('async function runCommand('), main.indexOf('/** The doctor\'s probe'));
  for (const call of ['q.applyFlagSettings(flagSettings({ effort: m.effort ?? null, ultracode }))', 'q.applyFlagSettings(flagSettings({ fast: !!m.fast, ultracode }))', 'q.applyFlagSettings(flagSettings({ ultracode }))', 'q.stopTask(id)', 'q.setModel(m.model)', 'interruptData(receipt, sentUuids, live)', 'q.stopTask(String(m.background_id))', "contextData(await q.getContextUsage({ detail: 'summary' }))", 'throw new Error(COMMAND_UNKNOWN)']) {
    assert.ok(run.includes(call), call);
  }
  assert.match(run, /if \(!q\) throw new Error\('not started'\);/);
  assert.match(run, /interrupting \?\?= s\.interrupt\(\)/, 'a second interrupt while one runs answers with the same receipt (§3.4)');
  // A plain allow of a question is refused; an answer answers it with its input.
  assert.match(main, /return r\.answer \? questionAnswer\(input, r\.answer\) : \{ behavior: 'deny', message: NO_ANSWER \};/);
  // Every message carries a uuid the adapter keeps, so an interrupt's receipt can count them.
  assert.match(main, /const uuid = randomUUID\(\);\n  sentUuids\.add\(uuid\);/);
  assert.match(main, /live = liveTasks\(m, live\);/);
  // The two phases of the gate: pre (the hook, cannot wait) and ask (canUseTool); a call given up on is withdrawn.
  assert.match(main, /phase: 'pre', can_wait: false, cwd: h\.cwd/);
  assert.match(main, /phase: 'ask', can_wait: true/);
  assert.match(main, /if \(r\.verdict === 'allow'\) return \{\};/, 'an allow at pre is no decision: Claude Code\'s own checks still run');
  assert.match(main, /if \(r\.verdict === 'defer'\) return \{ hookSpecificOutput: \{ hookEventName: 'PreToolUse' as const, permissionDecision: 'ask' as const \} \};/);
});

// ----- the pi adapter (docs/runtime-spec.md §5.2; MR.3's spike, MR.7's adapter) ------------------------------------
// The adapter drives a scripted fake pi: a program that reads and writes pi's RPC records as pi 1.11.0 does (pi's
// rpc.md, rpc-commands.md, json.md, rpc-extension-ui.md; MR.0's records) and hosts the real bridge through a fake of the
// part of pi's extension API the bridge uses, so the adapter and the bridge are tested together without pi. The fake is
// written into each test's scratch folder from `fakePi` below; its scripted runs are named in the message that starts
// them (`FAKE_PI:<name>`), and it logs what it saw to `fake-pi.jsonl` beside itself. Each adapter runs on an environment
// of its own (`piEnv`): a home, program folders and a PATH of System32 alone, so the searches for bash and for pi's search
// programs see only what a test puts there.
//   gateway    a pi folder of the task's own (the bash the doctor row names in its settings, the search programs in its
//              bin), `ready` (the session's capabilities, its model and whether pi took it, the rows, what loaded)
//   own login  the user's pi folder, pi's model names and prices, a model switch across providers, and models pi
//              resolves otherwise than asked
//   probe      both modes: pi's models with their levels, the account, the rows, no prompt
//   §2.3       restrictions: classes switched off through `-t`, and refusals before pi starts
//   bash       pi's search for it (§5.2 "Bash"), PowerShell in its place with a warn row
//   search     fd and ripgrep, which pi's find and grep run on: the user's, never downloaded; a tool without its program
//              left out, its class off, said in a row of its own
//   questions  the question tool through the gate, then `question`; answers as the tool's text; a decline; an interrupt
//   the entry  crates/ade-core/runtimes/pi.json against the adapter's own constants and MR.0's facts
// tests/probe-runtimes.mjs and the conformance kit run the same adapter on the real pi against a fake model.

const PI_MAIN = path.join(adapters, 'pi', 'main.ts');
const PI_BRIDGE = path.join(adapters, 'pi', 'bridge.ts');
const PI_ENTRY = path.join(ade, 'crates', 'ade-core', 'runtimes', 'pi.json');
const PI_TOKEN = 'ade_' + '7f'.repeat(32);
/** A plain task's app tools, as the core sends them to a runtime that asks through the app's tool (`ask_user` too). */
const PLAIN_TOOLS = APP_TOOLS.filter((t) => !t.ends_stage);
const APP_NAMES = PLAIN_TOOLS.map((t) => 'ade_' + t.id);
/** The classes pi has no tool for in any session (the entry declares them off). */
const PI_NEVER = ['web_fetch', 'web_search', 'spawn_agent', 'workflow', 'skill', 'plan', 'internal'];
/** A session's coverage as pi reports it: every class asked before it runs, but those it has no tool for. */
const piCoverage = (...off) => ({ '*': 'pre', ...Object.fromEntries([...PI_NEVER, ...off].map((c) => [c, 'off'])) });

/** The fake pi. Its source is written to a file of its own, so it uses nothing from this file. */
async function fakePi() {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const LS = String.fromCharCode(0x2028);
  const PS = String.fromCharCode(0x2029);
  const argv = process.argv.slice(2);
  const flag = (f) => {
    const i = argv.indexOf(f);
    return i < 0 ? undefined : argv[i + 1];
  };
  const here = path.dirname(process.argv[1]);
  const log = (ev) => fs.appendFileSync(path.join(here, 'fake-pi.jsonl'), JSON.stringify(ev) + '\n');
  const out = (r) => process.stdout.write(JSON.stringify(r) + '\n');
  const readJson = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);
  const list = (d) => (d && fs.existsSync(d) ? fs.readdirSync(d) : []);
  // pi's folder: the task's own (`--agent-dir`) in gateway mode, the user's (PI_CODING_AGENT_DIR) in own login.
  const agentDir = flag('--agent-dir') ?? process.env.PI_CODING_AGENT_DIR;
  const settingsFile = process.env.ADE_PI_BRIDGE;
  const systemFile = flag('--append-system-prompt');
  log({
    ev: 'start', argv, env: { ...process.env }, cwd: process.cwd(), settings_before: fs.existsSync(settingsFile), system_file: systemFile, system: fs.readFileSync(systemFile, 'utf8'),
    agent_dir: agentDir ?? null, agent_files: list(agentDir), bin: agentDir ? list(path.join(agentDir, 'bin')) : [], settings: agentDir ? readJson(path.join(agentDir, 'settings.json')) : null,
  });

  // The extension API, as much of it as the bridge uses; the bridge is loaded as pi loads `-e`.
  const reg = { providers: [], tools: new Map(), handlers: {} };
  const bridge = await import(pathToFileURL(flag('-e')).href);
  await bridge.default({
    registerProvider: (name, config) => reg.providers.push({ name, config }),
    registerTool: (def) => reg.tools.set(def.name, def),
    on: (event, handler) => (reg.handlers[event] ??= []).push(handler),
  });
  log({
    ev: 'bridge', providers: reg.providers, settings_after: fs.existsSync(settingsFile), handlers: Object.keys(reg.handlers),
    tools: [...reg.tools.values()].map(({ name, label, description, parameters }) => ({ name, label, description, parameters })),
    cache_warming: (reg.handlers.cache_warming_decision ?? []).map((h) => h({ action: 'warm' }, {})),
  });
  // pi's models: the bridge's provider (gateway mode) and the providers of models.json in its folder (own login).
  const own = agentDir ? readJson(path.join(agentDir, 'models.json')) : null;
  const models = [
    ...reg.providers.flatMap((p) => p.config.models.map((m) => ({ ...m, provider: p.name }))),
    ...Object.entries(own?.providers ?? {}).flatMap(([provider, p]) => p.models.map((m) => ({ ...m, provider }))),
  ];
  const find = (provider, id) => models.find((m) => m.provider === provider && m.id === id);
  // `--provider P --model M` as pi 1.11.0 resolves it (seen on the pin): an unknown provider ends pi; an exact id is
  // taken; else a fuzzy match among P's models; else M as a custom id of P's, with a warning.
  const resolve = (provider, id) => {
    const of = models.filter((m) => m.provider === provider);
    if (!of.length) {
      process.stderr.write(`Error: Unknown provider "${provider}". Use --list-models to see available providers/models.\n`);
      process.exit(1);
    }
    const fuzzy = of.find((m) => m.id === id) ?? of.find((m) => m.id.startsWith(id));
    if (fuzzy) return fuzzy;
    process.stderr.write(`Warning: Model "${id}" not found for provider "${provider}". Using custom model id.\n`);
    return { ...of[0], id, name: id };
  };
  let model = flag('--model') ? resolve(flag('--provider'), flag('--model')) : undefined;
  const shell = flag('-t')?.split(',').includes('bash') ? 'bash' : 'powershell';

  // Dialogs (rpc-extension-ui.md): one that a run gives up on ends here without a word to the client (E4).
  let uiSeq = 0;
  const uiWaits = new Map();
  const dialog = (method, title, more, signal) => new Promise((resolve) => {
    const id = `ui-${++uiSeq}`;
    uiWaits.set(id, resolve);
    signal?.addEventListener('abort', () => uiWaits.delete(id) && resolve(undefined), { once: true });
    out({ type: 'extension_ui_request', id, method, title, ...more });
  });
  const ui = { input: (title, placeholder, opts = {}) => dialog('input', title, { placeholder }, opts.signal) };

  const zeroCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: zeroCost };
  let seq = 0;
  /** One assistant message (json.md): its start, its text as deltas, its end with the response's usage and pi's price. */
  const assistant = (content, stopReason, more = {}) => {
    const n = ++seq;
    const usage = { input: 100 * n, output: 10 * n, cacheRead: 3, cacheWrite: 2, cacheWrite1h: 1, reasoning: 4, totalTokens: 110 * n + 5, cost: { ...zeroCost, total: 0.001 * n } };
    const message = { role: 'assistant', content, api: 'anthropic-messages', provider: model?.provider, model: model?.id, responseId: `resp_${n}`, usage, stopReason, timestamp: Date.now(), ...more };
    out({ type: 'message_start', message: { ...message, content: [], stopReason: 'pending' } });
    content.forEach((b, i) => {
      if (b.type === 'text') for (const delta of [b.text.slice(0, 4), b.text.slice(4)]) out({ type: 'message_update', usage: zero, assistantMessageEvent: { type: 'text_delta', contentIndex: i, delta } });
    });
    out({ type: 'message_end', message });
    return message;
  };

  let run = null;
  const queue = { steer: [], followUp: [] };
  /** One tool call as pi runs it (W11): its start, the gate (the bridge's tool_call handler), the tool unless
   *  blocked, its end. A tool of pi's own writes a file in the work tree, so a test sees whether it ran. */
  async function tool(call, abort, fed) {
    out({ type: 'tool_execution_start', toolCallId: call.id, toolName: call.name, args: call.arguments });
    const ctx = { cwd: process.cwd(), signal: abort.signal, ui };
    let blocked = null;
    for (const h of reg.handlers.tool_call ?? []) {
      const r = await h({ type: 'tool_call', toolName: call.name, toolCallId: call.id, input: call.arguments }, ctx);
      if (r?.block) {
        blocked = r.reason;
        break;
      }
    }
    let content;
    let isError = true;
    let ran = false;
    if (abort.signal.aborted) content = [{ type: 'text', text: 'Operation aborted' }];
    else if (blocked !== null) content = [{ type: 'text', text: blocked }];
    else if (reg.tools.has(call.name)) {
      const r = await reg.tools.get(call.name).execute(call.id, call.arguments, abort.signal, undefined, ctx);
      content = r.content;
      isError = r.isError === true;
      ran = true;
    } else {
      fs.writeFileSync(path.join(process.cwd(), call.arguments.path ?? `ran-${call.name}.txt`), String(call.arguments.content ?? call.arguments.command));
      content = [{ type: 'text', text: `ran ${call.name}` }];
      isError = false;
      ran = true;
    }
    log({ ev: 'tool', id: call.id, name: call.name, blocked, ran });
    out({ type: 'tool_execution_end', toolCallId: call.id, toolName: call.name, result: { content, details: {} }, isError });
    fed.push({ tool: call.name, text: content.map((b) => b.text).join(''), isError });
  }
  /** The bridge's settle handlers at a run's end, with the run's outcome: no signal (E8); an abort suppresses the
   *  continue (W12). */
  async function settle(abort, outcome) {
    for (const h of reg.handlers.agent_before_settle ?? []) {
      const r = await h({ type: 'agent_before_settle', entries: [], continue: false, outcome }, { cwd: process.cwd(), ui });
      log({ ev: 'settle', outcome, result: r ?? null, aborted: abort.signal.aborted });
      if (!abort.signal.aborted && r?.continue) return r;
    }
    return null;
  }
  const opt = (label) => ({ label, description: `the ${label.toLowerCase()} part` });
  const SCRIPTS = {
    turn: [
      { id: 'call_w', name: 'write', arguments: { path: 'allowed.txt', content: 'yes\n' } },
      { id: 'call_b', name: shell, arguments: { command: 'echo no > denied.txt' } },
      { id: 'call_m', name: 'ade_memory_search', arguments: { query: 'q' } },
    ],
    ask: [{
      id: 'call_q', name: 'ade_ask_user', arguments: {
        questions: [
          { id: 'scope', question: 'Which part?', header: 'Part', multiSelect: true, options: [opt('Core'), opt('Window')] },
          { question: 'Which part?', header: 'Again', multiSelect: false, options: [opt('Core'), opt('Window')] },
        ],
      },
    }],
    hold: [{ id: 'call_h', name: 'write', arguments: { path: 'held.txt', content: 'x\n' } }],
    appfail: [{ id: 'call_f', name: 'ade_memory_search', arguments: { query: 'fail' } }],
  };
  /** One run (json.md "Event sequence"), from the prompt to agent_settled; queued messages join it, steering first. */
  async function play(text) {
    const abort = new AbortController();
    let done;
    run = { abort, done: new Promise((r) => (done = r)) };
    const script = /FAKE_PI:(\w+)/.exec(text)?.[1] ?? 'plain';
    const fed = [];
    const user = (t) => {
      out({ type: 'message_start', message: { role: 'user', content: t, timestamp: Date.now() } });
      out({ type: 'message_end', message: { role: 'user', content: t, timestamp: Date.now() } });
      fed.push({ user: t });
    };
    log({ ev: 'run', script, text });
    if (script === 'crash') {
      process.stderr.write(`fake pi failed; its key was ${reg.providers[0]?.config.apiKey}`);
      process.exit(3);
    }
    out({ type: 'agent_start' });
    out({ type: 'turn_start' });
    user(text);
    if (script === 'error') assistant([], 'error', { usage: zero, errorMessage: '400 Secure ADE: the user interrupted this task' });
    else {
      if (script === 'dialog') {
        log({ ev: 'foreign', answers: [await dialog('select', 'not the bridge', { options: ['a', 'b'] }), await dialog('confirm', 'not the bridge', { message: 'sure?' })] });
        out({ type: 'extension_ui_request', id: 'ui-notify', method: 'notify', message: 'hello', notifyType: 'info' });
      }
      const calls = SCRIPTS[script] ?? [];
      if (calls.length) {
        const m = assistant([{ type: 'text', text: 'Working on it.' }, ...calls.map((c) => ({ type: 'toolCall', ...c }))], 'toolUse');
        for (const c of calls) await tool(c, abort, fed);
        out({ type: 'turn_end', message: m, toolResults: [] });
      }
      if (abort.signal.aborted) {
        assistant([], 'aborted', { usage: zero, errorMessage: 'This operation was aborted' });
        await settle(abort, 'aborted');
      } else {
        assistant([{ type: 'thinking', thinking: 'Plan: report.' }, { type: 'text', text: `Done${LS}with${PS}separators.` }], 'stop');
        for (let next = queue.steer.shift() ?? queue.followUp.shift(); next !== undefined; next = queue.steer.shift() ?? queue.followUp.shift()) {
          out({ type: 'turn_start' });
          user(next);
          assistant([{ type: 'text', text: 'Follow-up done.' }], 'stop');
        }
        for (let s = await settle(abort, 'completed'); s; s = await settle(abort, 'completed')) {
          fed.push({ settle: s.entries.at(-1) });
          assistant([{ type: 'text', text: 'Checked again.' }], 'stop');
        }
      }
    }
    out({ type: 'agent_end', messages: [], willRetry: false });
    log({ ev: 'fed', fed });
    run = null;
    out({ type: 'agent_settled', aborted: abort.signal.aborted });
    done();
  }

  const reply = (cmd, data) => out({ id: cmd.id, type: 'response', command: cmd.type, success: true, ...(data === undefined ? {} : { data }) });
  const refuse = (cmd, error) => out({ id: cmd.id, type: 'response', command: cmd.type, success: false, error });
  async function onCommand(cmd) {
    log({ ev: 'command', cmd });
    switch (cmd.type) {
      case 'extension_ui_response': {
        const wait = uiWaits.get(cmd.id);
        if (!wait) return log({ ev: 'late_answer', id: cmd.id });
        uiWaits.delete(cmd.id);
        return wait(cmd.cancelled ? undefined : cmd.value);
      }
      case 'get_state':
        return reply(cmd, {
          model, thinkingLevel: flag('--thinking'), isStreaming: run !== null, isCompacting: false, sessionId: 'fake-session', autoCompactionEnabled: true,
          messageCount: 0, pendingMessageCount: queue.steer.length + queue.followUp.length,
        });
      case 'prompt':
        if (/FAKE_PI:refuse/.test(cmd.message)) return refuse(cmd, 'fake pi: no model is selected');
        if (run) {
          if (!cmd.streamingBehavior) return refuse(cmd, 'Agent is already processing.');
          queue[cmd.streamingBehavior].push(cmd.message);
          return reply(cmd, { disposition: 'queued' });
        }
        reply(cmd, { disposition: 'started' });
        return play(cmd.message);
      case 'clear_queue': {
        const cleared = { steering: queue.steer.splice(0), followUp: queue.followUp.splice(0) };
        log({ ev: 'cleared', ...cleared });
        return reply(cmd, cleared);
      }
      case 'abort':
        if (run) {
          run.abort.abort();
          await run.done;
        }
        return reply(cmd);
      case 'get_session_stats':
        return reply(cmd, { sessionId: 'fake-session', userMessages: 1, assistantMessages: seq, contextUsage: { tokens: 4200, contextWindow: model?.contextWindow ?? 128000, percent: 2.1 } });
      case 'get_available_models':
        return reply(cmd, { models });
      case 'get_commands':
        return reply(cmd, { commands: [] });
      case 'set_thinking_level':
        return reply(cmd);
      case 'set_model': {
        const m = find(cmd.provider, cmd.modelId);
        if (!m) return refuse(cmd, `Model not found: ${cmd.provider}/${cmd.modelId}`);
        model = m;
        return reply(cmd, m);
      }
      case 'compact':
        return reply(cmd, { summary: 'What happened so far.', firstKeptEntryId: 'e-1', tokensBefore: 4200, estimatedTokensAfter: 900, details: {} });
      default:
        return refuse(cmd, `fake pi: no command ${cmd.type}`);
    }
  }
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => {
    buf += d;
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (line.trim()) void onCommand(JSON.parse(line));
    }
  });
  // pi's orderly shutdown (rpc.md "Shutdown"): it finishes what runs, then ends.
  process.stdin.on('end', async () => {
    log({ ev: 'stdin_end' });
    await run?.done;
    process.exit(0);
  });
}

const touch = (file) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
  return file;
};
/** A Git Bash, MSYS or Cygwin form of a Windows path (`/c/…`), as pi's settings may hold one. */
const msys = (p) => `/${p[0].toLowerCase()}${p.slice(2).replaceAll(path.win32.sep, '/')}`;
/** Where a scratch folder's pi folders keep the search programs (pi's `bin`): the one PI_CODING_AGENT_DIR names and the
 *  installer's under the home. */
const searchBins = (dir) => [path.join(dir, 'agent', 'bin'), path.join(dir, 'home', '.pi', 'agent', 'bin')];

/** A scratch folder: the work tree, the task's state folder (pi's folder in gateway mode), a home, program folders, the
 *  user's pi folder of own login, and the fake pi. `bash`: a Git Bash where pi looks first (else none: PowerShell);
 *  `search`: fd and ripgrep in the user's pi folders, as pi keeps the ones it downloaded (else none on this machine). */
function piScratch({ bash = false, search = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ade-pi-adapter-'));
  for (const d of ['wt', 'state', 'home', 'pf', 'pf86', 'agent']) fs.mkdirSync(path.join(dir, d));
  fs.writeFileSync(path.join(dir, 'fake-pi.mjs'), `(${fakePi.toString()})().catch((e) => { process.stderr.write(String(e?.stack ?? e)); process.exit(9); });\n`);
  if (bash) touch(path.join(dir, 'pf', 'Git', 'bin', 'bash.exe'));
  if (search) for (const bin of searchBins(dir)) for (const f of ['fd.exe', 'rg.exe']) touch(path.join(bin, f));
  return dir;
}
/** Removes a test's scratch folder. Windows refuses a folder that a process just ending still has as its working folder
 *  (EBUSY), as a fake pi may after a failed test ended its adapter, so the removal is retried as rmSync offers. */
const removeScratch = (dir) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
const piLog = (dir) => {
  const f = path.join(dir, 'fake-pi.jsonl');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};

/** The adapter's environment as the core leaves it (F1): system basics, with the scratch folder's home and program
 *  folders and a PATH of System32 alone (where.exe, and no git.exe, bash.exe, fd.exe or rg.exe), so the searches see only
 *  what a test puts there. */
function piEnv(dir, more = {}) {
  const env = {};
  for (const k of ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'USERNAME']) {
    if (process.env[k] !== undefined) env[k] = process.env[k];
  }
  return { ...env, PATH: path.join(process.env.SystemRoot, 'System32'), USERPROFILE: path.join(dir, 'home'), ProgramFiles: path.join(dir, 'pf'), 'ProgramFiles(x86)': path.join(dir, 'pf86'), ...more };
}
/** The pi adapter on `dir`'s environment. */
const startPi = (dir, more = {}) => startAdapter(PI_MAIN, piEnv(dir, more));

/** A task's init as the core writes it for pi (§3.4, §5.2): the fake pi as the program the core's detection found, on
 *  the Node that runs this test; gateway mode; the plain task's app tools, `ask_user` among them (pi asks through the
 *  app's tool, §2.4). */
function piInit(dir, more = {}) {
  const m = {
    type: 'init', protocol: { major: 2, minor: 0 }, mode: 'task',
    task: { id: 't-pi', project: 'pj-1', role: { id: 'implementer', name: 'Implementer' } },
    runtime: { id: 'pi', exe: path.join(dir, 'fake-pi.mjs'), version: '1.11.0', runner: process.execPath, launch: { args: [], env: {} }, isolation: { loads: [] }, state_dir: path.join(dir, 'state') },
    cwd: path.join(dir, 'wt'),
    auth: { mode: 'gateway', base_url: 'http://127.0.0.1:9', token: PI_TOKEN, format: 'anthropic', provider: { id: 'anthropic', name: 'Anthropic', third_party: false } },
    restrictions: { off: [], contain: [] },
    proxy: { url: `http://ade:${PI_TOKEN}@127.0.0.1:9`, no_proxy: ['127.0.0.1', 'localhost'] },
    model: { id: 'claude-opus-5-5', context_window: 200000, reasoning: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], fast: true },
    prompt: { id: 'm-1', text: 'FAKE_PI:plain hello' },
    system_append: 'You are running inside Secure ADE.',
    app_tools: PLAIN_TOOLS,
    controls: { effort: 'high', max_effort: null, thinking: 'adaptive', fast: false, workflows: { on: false, max_agents: 2 }, background: true },
    limits: { max_turns: null, max_spend_usd: null },
    web: false,
    env: { GIT_CONFIG_COUNT: '0' },
    line_max: 16 * 1024 * 1024,
    ...more,
  };
  assert.equal(coreMessage(m), null, 'the test\'s init is one the core could write');
  return m;
}
/** Own login (§7.2): pi's provider and model as pi names them; the user's folder may load its sign-in and settings. */
const OWN_MODEL = { id: 'fakeprov/fake-pro', context_window: 128000, reasoning: true, efforts: ['low', 'medium', 'high'], fast: false };
function ownInit(dir, more = {}) {
  const base = piInit(dir);
  return piInit(dir, { auth: { mode: 'own_login', provider: 'fakeprov' }, model: OWN_MODEL, runtime: { ...base.runtime, isolation: { loads: ['sign_in', 'settings'] } }, ...more });
}
/** The user's pi folder of own login: two providers of their own in models.json (pi's models-configuration.md). */
function userFolder(dir, settings) {
  const providers = {
    fakeprov: {
      baseUrl: 'http://127.0.0.1:9', api: 'anthropic-messages', apiKey: 'test-key',
      models: [{ id: 'fake-pro', name: 'Fake Pro', reasoning: true, contextWindow: 128000 }, { id: 'fake-mini', reasoning: false, contextWindow: 32000 }],
    },
    other: {
      baseUrl: 'http://127.0.0.1:9', api: 'anthropic-messages', apiKey: 'test-key',
      models: [{ id: 'vendor/deep-1', reasoning: true, contextWindow: 64000, thinkingLevelMap: { low: null, xhigh: 'xhigh', max: null } }],
    },
  };
  fs.writeFileSync(path.join(dir, 'agent', 'models.json'), JSON.stringify({ providers }));
  if (settings) fs.writeFileSync(path.join(dir, 'agent', 'settings.json'), JSON.stringify(settings));
}

/** The core's side: every call allowed but the shell's, which is denied with model text; app tools answered (a search
 *  for "fail" fails); questions answered by `question`; at a turn's end one more look asked for, once (`more`). A request
 *  `hold` names is left waiting. */
const DENIED = 'Denied by the test: no shell here.';
const MORE = 'Check the result once more.';
function coreSide(h, { hold = () => false, question = () => ({ answer: { answers: [] } }), more = true } = {}) {
  h.onMessage = (m) => {
    if (m.type !== 'request' || hold(m)) return;
    if (m.kind === 'tool_call') h.send({ type: 'reply', id: m.id, ...(['bash', 'powershell'].includes(m.tool) ? { verdict: 'deny', message: DENIED } : { verdict: 'allow' }) });
    else if (m.kind === 'app_tool') h.send({ type: 'reply', id: m.id, ok: m.input.query !== 'fail', text: `memory for ${m.input.query}` });
    else if (m.kind === 'question') h.send({ type: 'reply', id: m.id, ...question(m) });
    else if (m.kind === 'settle') h.send({ type: 'reply', id: m.id, ...(more && !m.continued ? { continue: true, message: MORE } : { continue: false }) });
  };
}
const eventsOf = (h) => h.messages.filter((m) => m.type === 'event').map((m) => m.event);
const requestsOf = (h, kind) => h.messages.filter((m) => m.type === 'request' && m.kind === kind);
const withoutTime = ({ duration_ms: _d, ...rest }) => rest;
/** The adapter's input closed: it ends with code 0. */
async function piEnd(h) {
  h.child.stdin.end();
  assert.equal(await exitWithin(h.exited, 30000), 0, h.stderr);
}

test('pi: one scripted turn over v2: a call allowed and one denied, an app tool, text, usage, turn_end; a settle that continues once', async () => {
  const p = await import('../adapters/pi/main.ts');
  const dir = piScratch({ bash: true });
  const h = startPi(dir);
  try {
    const prompt = `FAKE_PI:turn do the steps${LS}now`;
    const init = piInit(dir, { prompt: { id: 'm-1', text: prompt }, settle: { timeout_s: 60 } });
    coreSide(h);
    // JSON.stringify leaves U+2028 raw, as the core's line may carry it; the adapter reads up to the LF.
    h.send(JSON.stringify(init) + '\n');
    await h.until('the context after the turn', () => eventsOf(h).some((e) => e.kind === 'context'));
    const [fd, rg] = ['fd.exe', 'rg.exe'].map((f) => path.join(dir, 'home', '.pi', 'agent', 'bin', f));
    assert.deepEqual(h.messages[0], {
      type: 'ready', protocol: { major: 2, minor: 0 }, runtime: { id: 'pi', version: '1.11.0', session_id: 'fake-session' },
      caps: { gate: { coverage: piCoverage() }, model_switch: 'none' },
      models: [{ id: 'claude-opus-5-5', name: 'claude-opus-5-5', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], thinking_off: true, context_window: 200000 }],
      account: { signed_in: true, kind: 'api_key' },
      applied: { controls: 'ok' },
      checks: [
        { id: 'shell', label: 'doctor.check.shell', state: 'pass', evidence: path.join(dir, 'pf', 'Git', 'bin', 'bash.exe') },
        { id: 'search', label: 'doctor.check.search', state: 'pass', evidence: `${fd}\n${rg}` },
      ],
      isolation: { loads: [] },
    });
    const events = eventsOf(h);
    const requests = h.messages.filter((m) => m.type === 'request');
    assert.ok(APP_NAMES.includes('ade_memory_search') && APP_NAMES.includes('ade_ask_user'), 'the plain task offers memory_search, and ask_user to pi');
    assert.deepEqual(events[0], { kind: 'session', session_id: 'fake-session', model: 'claude-opus-5-5', tools: [...p.BUILTIN_TOOLS, ...APP_NAMES], cwd: init.cwd, version: '1.11.0' });

    // The gate: every call asks the core before it runs (phase pre; pi waits, so a person may answer).
    const gates = requests.filter((r) => r.kind === 'tool_call');
    assert.deepEqual(gates.map((g) => [g.call_id, g.tool, g.phase, g.can_wait, g.cwd]), [
      ['call_w', 'write', 'pre', true, init.cwd], ['call_b', 'bash', 'pre', true, init.cwd], ['call_m', 'ade_memory_search', 'pre', true, init.cwd],
    ]);
    assert.deepEqual(gates.map((g) => g.input), [{ path: 'allowed.txt', content: 'yes\n' }, { command: 'echo no > denied.txt' }, { query: 'q' }]);
    assert.deepEqual(requests.filter((r) => r.kind === 'app_tool').map((r) => [r.call_id, r.tool_id, r.input]), [['call_m', 'memory_search', { query: 'q' }]]);
    const result = (id) => events.find((e) => e.kind === 'result' && e.call_id === id);
    assert.deepEqual(result('call_w'), { kind: 'result', call_id: 'call_w', is_error: false, preview: 'ran write' });
    assert.deepEqual(result('call_b'), { kind: 'result', call_id: 'call_b', is_error: true, preview: DENIED });
    assert.deepEqual(result('call_m'), { kind: 'result', call_id: 'call_m', is_error: false, preview: 'memory for q' });
    // §3.2 "Order": a call, then its request, then its result.
    const at = (ok) => h.messages.findIndex(ok);
    for (const id of ['call_w', 'call_b', 'call_m']) {
      const call = at((m) => m.event?.kind === 'call' && m.event.call_id === id);
      const asked = at((m) => m.kind === 'tool_call' && m.call_id === id);
      const done = at((m) => m.event?.kind === 'result' && m.event.call_id === id);
      assert.ok(call >= 0 && call < asked && asked < done, `${id}: call ${call}, request ${asked}, result ${done}`);
    }

    // Text: drafts, then the whole block under the same id, its separators kept; thinking of the main agent.
    assert.deepEqual(events.filter((e) => e.kind === 'text').map((e) => [e.message_id, e.text]), [['m1:0', 'Working on it.'], ['m2:1', `Done${LS}with${PS}separators.`], ['m3:0', 'Checked again.']]);
    assert.equal(events.filter((e) => e.kind === 'text_delta' && e.message_id === 'm2:1').map((e) => e.text).join(''), `Done${LS}with${PS}separators.`);
    assert.deepEqual(events.filter((e) => e.kind === 'thinking'), [{ kind: 'thinking', text: 'Plan: report.' }]);
    // Usage: one final event per response in v2's units; no price of pi's own in gateway mode (the core prices it).
    const usage = events.filter((e) => e.kind === 'usage');
    assert.deepEqual(usage.map((u) => u.response_id), ['resp_1', 'resp_2', 'resp_3']);
    assert.deepEqual(usage[0], { kind: 'usage', response_id: 'resp_1', model: 'claude-opus-5-5', tokens: { input: 100, output: 10, cache_read: 3, cache_write: 2, cache_write_1h: 1, reasoning: 4 }, final: true });

    // The turn's end: asked at the run's end (continued once, then stopped), then turn_end, then the context's use.
    const settles = requests.filter((r) => r.kind === 'settle');
    assert.deepEqual(settles.map(({ type: _t, id: _i, ...s }) => s), [
      { kind: 'settle', message_id: 'm-1', continued: false, last_text: `Done${LS}with${PS}separators.`, background: [], context_window: 200000, model: 'claude-opus-5-5', effort: 'high' },
      { kind: 'settle', message_id: 'm-1', continued: true, last_text: 'Checked again.', background: [], context_window: 200000, model: 'claude-opus-5-5', effort: 'high' },
    ]);
    const end = events.find((e) => e.kind === 'turn_end');
    assert.deepEqual(withoutTime(end), { kind: 'turn_end', reason: 'completed', is_error: false, model_turns: 3, text: 'Checked again.', background_live: 0 });
    assert.ok(Number.isInteger(end.duration_ms) && end.duration_ms >= 0);
    assert.equal(events.indexOf(end), events.length - 2, 'every event of the turn comes before its end (§3.2)');
    assert.deepEqual(events.at(-1), { kind: 'context', used: 4200, size: 200000, percent: 2.1, model: 'claude-opus-5-5' });

    // What pi did and what it would show the model next: the allowed write ran, the denied shell call did not, the
    // denial's words, the app tool's text and the continue's message reached it.
    await piEnd(h);
    const log = piLog(dir);
    assert.deepEqual(log.filter((e) => e.ev === 'tool').map((e) => [e.name, e.blocked, e.ran]), [['write', null, true], ['bash', DENIED, false], ['ade_memory_search', null, true]]);
    assert.ok(fs.existsSync(path.join(dir, 'wt', 'allowed.txt')) && !fs.existsSync(path.join(dir, 'wt', 'ran-bash.txt')), 'the denied call never ran');
    assert.deepEqual(log.find((e) => e.ev === 'fed').fed, [
      { user: prompt },
      { tool: 'write', text: 'ran write', isError: false },
      { tool: 'bash', text: DENIED, isError: true },
      { tool: 'ade_memory_search', text: 'memory for q', isError: false },
      { settle: { type: 'custom_message', customType: 'ade.settle', content: MORE, display: true } },
    ]);
    assert.ok(log.some((e) => e.ev === 'stdin_end'), 'the core closed the input: pi was asked to end in order');
    assert.deepEqual(h.misfits, []);
    assert.ok(!h.messages.some((m) => m.unparsed !== undefined || m.type === 'fatal'));
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test('pi: launched as §5.2 says: isolation, the bridge, the tools, the system text, the gateway; the bridge reads its settings once; the token only in the proxy', async () => {
  const p = await import('../adapters/pi/main.ts');
  const dir = piScratch({ bash: true });
  const h = startPi(dir);
  try {
    const system = `The core's system text${LS}with a separator.`;
    const init = piInit(dir, { system_append: system, runtime: { ...piInit(dir).runtime, launch: { args: ['--verbose'], env: { PI_ENTRY_VAR: 'from the entry' } } } });
    coreSide(h);
    h.send(init);
    await h.until('the turn end', () => eventsOf(h).some((e) => e.kind === 'turn_end'));
    await piEnd(h);
    const log = piLog(dir);
    const start = log.find((e) => e.ev === 'start');
    const { argv } = start;
    const flag = (f) => argv[argv.indexOf(f) + 1];
    const state = path.join(dir, 'state');
    assert.deepEqual(argv.slice(0, p.ISOLATION_FLAGS.length), [...p.ISOLATION_FLAGS]);
    assert.deepEqual(p.ISOLATION_FLAGS, ['-ne', '-na', '-nc', '-ns', '-np', '--no-mcp', '--no-session']);
    assert.equal(flag('-e'), PI_BRIDGE, 'the one extension: the bridge');
    assert.equal(argv.filter((a) => a === '-e').length, 1);
    assert.equal(flag('--thinking'), 'high', "the task's effort as pi's level");
    assert.deepEqual(flag('-t').split(','), [...p.BUILTIN_TOOLS, ...APP_NAMES]);
    assert.deepEqual(p.BUILTIN_TOOLS, ['read', 'write', 'edit', 'bash', 'grep', 'find', 'ls']);
    assert.equal(flag('--append-system-prompt'), path.join(state, 'secure-ade', 'system-append.md'));
    assert.equal(start.system, system, "the core's system text, as it is");
    assert.equal(flag('--agent-dir'), state, "a pi folder of the task's own");
    assert.ok(argv.includes('--offline'));
    assert.deepEqual([flag('--models'), flag('--provider'), flag('--model')], ['ade/*', 'ade', 'claude-opus-5-5']);
    assert.equal(argv.at(-1), '--verbose', "the entry's launch arguments come after the adapter's");
    assert.equal(fs.realpathSync.native(start.cwd), fs.realpathSync.native(init.cwd));
    // <agent-dir>/SYSTEM.md would replace pi's system prompt, and Windows' file names ignore case.
    assert.ok(start.agent_files.includes('secure-ade') && !start.agent_files.some((f) => ['system.md', 'append_system.md'].includes(f.toLowerCase())), JSON.stringify(start.agent_files));
    // pi's folder holds the search programs of the user's pi folder, where pi looks first (MR.7).
    assert.deepEqual(start.bin, ['fd.exe', 'rg.exe']);

    // The bridge: its settings read once and deleted; the gateway as pi's provider; the core's tools as they are.
    const bridge = log.find((e) => e.ev === 'bridge');
    assert.deepEqual([start.settings_before, bridge.settings_after], [true, false]);
    assert.deepEqual(bridge.providers, [{
      name: 'ade',
      config: {
        name: 'Anthropic', baseUrl: init.auth.base_url, apiKey: PI_TOKEN, api: 'anthropic-messages',
        models: [{
          id: 'claude-opus-5-5', name: 'claude-opus-5-5', reasoning: true, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200000,
          thinkingLevelMap: { minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' }, compat: { forceAdaptiveThinking: true },
        }],
      },
    }]);
    assert.deepEqual(bridge.tools, PLAIN_TOOLS.map((t) => ({ name: 'ade_' + t.id, label: t.id, description: t.description, parameters: t.input_schema })));
    assert.deepEqual(bridge.handlers, ['tool_call', 'cache_warming_decision'], 'no settle handler without init.settle');
    assert.deepEqual(bridge.cache_warming, [{ action: 'stop' }], 'no spend outside a prompt');

    // pi's environment: system basics, the proxy, the core's git settings, the entry's variables, the settings file;
    // and what Node's libuv adds on Windows from the parent's environment when a child's lacks it (its required_vars,
    // src/win/process.c).
    const env = start.env;
    const LIBUV_REQUIRED = ['HOMEDRIVE', 'HOMEPATH', 'LOGONSERVER', 'PATH', 'SYSTEMDRIVE', 'SYSTEMROOT', 'TEMP', 'USERDOMAIN', 'USERNAME', 'USERPROFILE', 'WINDIR'];
    const allowed = new Set([...p.PASS_ENV, ...LIBUV_REQUIRED, 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'GIT_TERMINAL_PROMPT', 'GIT_CONFIG_COUNT', 'PI_ENTRY_VAR', 'ADE_PI_BRIDGE'].map((k) => k.toLowerCase()));
    assert.deepEqual(Object.keys(env).filter((k) => !allowed.has(k.toLowerCase())), [], 'nothing else of the adapter\'s environment');
    assert.equal(env.GIT_CONFIG_COUNT, '0');
    assert.equal(env.PI_ENTRY_VAR, 'from the entry');
    assert.equal(path.dirname(env.ADE_PI_BRIDGE), path.join(state, 'secure-ade'));
    assert.ok(!argv.some((a) => a.includes(PI_TOKEN)), 'the token is not in argv');
    assert.deepEqual(Object.entries(env).filter(([, v]) => v.includes(PI_TOKEN)).map(([k]) => k.toLowerCase()).sort().filter((k, i, a) => a.indexOf(k) === i), ['http_proxy', 'https_proxy'], 'the token only in the proxy URL');
    assert.deepEqual(fs.readdirSync(path.join(state, 'secure-ade')), ['system-append.md'], 'the settings file is gone');
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test('pi: an interrupt while a decision waits: the request is withdrawn, the turn ends interrupted, the call never runs; a second is harmless; the next message starts a turn', async () => {
  const dir = piScratch({ bash: true });
  const h = startPi(dir);
  try {
    coreSide(h, { hold: (m) => m.kind === 'tool_call' && m.call_id === 'call_h' });
    h.send(piInit(dir, { prompt: { id: 'm-1', text: 'FAKE_PI:hold write a file' }, settle: { timeout_s: 60 } }));
    await h.until('the held decision', () => h.messages.some((m) => m.kind === 'tool_call'));
    const held = h.messages.find((m) => m.kind === 'tool_call');
    h.send({ type: 'command', id: 'c-1', op: 'interrupt' });
    h.send({ type: 'command', id: 'c-2', op: 'interrupt' });
    await h.until('the turn end and both answers', () => eventsOf(h).some((e) => e.kind === 'turn_end') && h.messages.filter((m) => m.type === 'reply').length === 2);
    const cancel = h.messages.findIndex((m) => m.type === 'cancel' && m.id === held.id);
    const endAt = h.messages.findIndex((m) => m.event?.kind === 'turn_end');
    assert.ok(cancel >= 0 && cancel < endAt, 'the waiting request is withdrawn before the turn ends');
    assert.deepEqual(withoutTime(h.messages[endAt].event), { kind: 'turn_end', reason: 'interrupted', is_error: true, model_turns: 1, background_live: 0, detail: 'aborted' });
    assert.ok(!h.messages.slice(0, endAt).some((m) => m.kind === 'settle'), 'an aborted run is no turn the core decides the end of');
    assert.deepEqual(h.messages.filter((m) => m.type === 'reply').map((r) => [r.id, r.ok, r.data]), [['c-1', true, { queued: 0, running: [] }], ['c-2', true, { queued: 0, running: [] }]]);
    // A late answer to the withdrawn request changes nothing.
    h.send({ type: 'reply', id: held.id, verdict: 'allow' });
    h.send({ type: 'user_message', id: 'm-2', text: 'FAKE_PI:next go on', mode: 'queue' });
    await h.until('the next turn end', () => eventsOf(h).filter((e) => e.kind === 'turn_end').length === 2);
    assert.equal(eventsOf(h).filter((e) => e.kind === 'turn_end')[1].reason, 'completed');
    await piEnd(h);
    const log = piLog(dir);
    const commands = log.filter((e) => e.ev === 'command').map((e) => e.cmd);
    assert.deepEqual(commands.filter((c) => ['clear_queue', 'abort'].includes(c.type)).map((c) => c.type), ['clear_queue', 'abort'], 'one interrupt reached pi: clear the queue, then abort');
    // pi has the abort before the adapter answers the dialog pi gave up on; pi ignores that answer (E4).
    const abortAt = log.findIndex((e) => e.ev === 'command' && e.cmd.type === 'abort');
    const answers = log.map((e, i) => [e, i]).filter(([e]) => e.ev === 'command' && e.cmd.type === 'extension_ui_response').map(([, i]) => i);
    assert.ok(answers.every((i) => i > abortAt), 'no answer to the held dialog before the abort');
    assert.deepEqual(log.filter((e) => e.ev === 'tool').map((e) => [e.name, e.ran]), [['write', false]]);
    assert.ok(!fs.existsSync(path.join(dir, 'wt', 'held.txt')), 'the held call never ran');
    assert.deepEqual(log.find((e) => e.ev === 'settle'), { ev: 'settle', outcome: 'aborted', result: null, aborted: true }, 'the bridge let the aborted run settle without asking');
    assert.deepEqual(commands.filter((c) => c.type === 'prompt').map((c) => [c.message, c.streamingBehavior]), [['FAKE_PI:hold write a file', 'followUp'], ['FAKE_PI:next go on', 'followUp']]);
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test("pi: a turn's end the core is still deciding when the user interrupts: withdrawn, and answered for pi, which then stops (E8)", async () => {
  const dir = piScratch({ bash: true });
  const h = startPi(dir);
  try {
    coreSide(h, { hold: (m) => m.kind === 'settle' });
    h.send(piInit(dir, { settle: { timeout_s: 60 } }));
    await h.until('the settle request', () => h.messages.some((m) => m.kind === 'settle'));
    const settle = h.messages.find((m) => m.kind === 'settle');
    h.send({ type: 'command', id: 'c-1', op: 'interrupt' });
    await h.until('the turn end', () => eventsOf(h).some((e) => e.kind === 'turn_end') && h.messages.some((m) => m.type === 'reply'));
    assert.ok(h.messages.some((m) => m.type === 'cancel' && m.id === settle.id));
    assert.equal(eventsOf(h).find((e) => e.kind === 'turn_end').reason, 'interrupted');
    assert.deepEqual(h.messages.find((m) => m.type === 'reply'), { type: 'reply', id: 'c-1', ok: true, data: { queued: 0, running: [] } });
    await piEnd(h);
    assert.deepEqual(piLog(dir).filter((e) => e.ev === 'settle').map((e) => [e.result, e.aborted]), [[null, true]], 'the settle handler got no continue');
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test("pi: messages that arrive during a turn join it (steer before the next request, follow-up after), and the turn's one end answers the last", async () => {
  const dir = piScratch({ bash: true });
  const h = startPi(dir);
  try {
    let release = null;
    coreSide(h, {
      hold: (m) => {
        if (m.kind === 'tool_call' && m.call_id === 'call_w' && !release) release = m;
        return m === release;
      },
    });
    h.send(piInit(dir, { prompt: { id: 'm-1', text: 'FAKE_PI:turn do the steps' }, settle: { timeout_s: 60 } }));
    await h.until('the first decision', () => release);
    h.send({ type: 'user_message', id: 'm-2', text: 'also this', mode: 'queue' });
    h.send({ type: 'user_message', id: 'm-3', text: 'and this first', mode: 'steer' });
    await h.until('both messages at pi', () => piLog(dir).filter((e) => e.ev === 'command' && e.cmd.type === 'prompt').length === 3);
    h.send({ type: 'reply', id: release.id, verdict: 'allow' });
    await h.until('the turn end', () => eventsOf(h).some((e) => e.kind === 'turn_end'));
    await piEnd(h);
    const log = piLog(dir);
    assert.deepEqual(log.filter((e) => e.ev === 'command' && e.cmd.type === 'prompt').map((e) => [e.cmd.message, e.cmd.streamingBehavior]), [
      ['FAKE_PI:turn do the steps', 'followUp'], ['also this', 'followUp'], ['and this first', 'steer'],
    ]);
    assert.equal(eventsOf(h).filter((e) => e.kind === 'turn_end').length, 1);
    assert.equal(eventsOf(h).find((e) => e.kind === 'turn_end').model_turns, 5);
    assert.deepEqual(h.messages.filter((m) => m.kind === 'settle').map((s) => s.message_id), ['m-3', 'm-3'], 'the last message pi was given');
    assert.deepEqual(log.find((e) => e.ev === 'fed').fed.filter((f) => f.user).map((f) => f.user), ['FAKE_PI:turn do the steps', 'and this first', 'also this'], 'pi gives steering first');
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test('pi: what the adapter refuses before pi starts (a restriction it cannot apply, another major), a stop, and pi failing in its own words', async () => {
  const refused = [
    [{ restrictions: { off: ['read'], contain: [] } }, 'host.restriction_failed'],
    [{ restrictions: { off: [], contain: ['run_command'] } }, 'host.restriction_failed'],
    [{ protocol: { major: 3, minor: 0 } }, 'host.protocol_major'],
  ];
  for (const [more, code] of refused) {
    const dir = piScratch();
    const h = startPi(dir);
    try {
      h.send(more.protocol ? { ...piInit(dir), ...more } : piInit(dir, more));
      assert.equal(await exitWithin(h.exited, 30000), 1);
      assert.deepEqual(h.messages.map((m) => [m.type, m.code]), [['fatal', code]], JSON.stringify(h.messages));
      assert.deepEqual(piLog(dir), [], 'pi never started');
      assert.deepEqual(h.misfits, []);
    } finally {
      h.child.kill();
      removeScratch(dir);
    }
  }
  // A stop while a decision waits: the adapter ends at once, quietly.
  {
    const dir = piScratch();
    const h = startPi(dir);
    try {
      coreSide(h, { hold: () => true });
      h.send(piInit(dir, { prompt: { id: 'm-1', text: 'FAKE_PI:hold write' } }));
      await h.until('the held decision', () => h.messages.some((m) => m.kind === 'tool_call'));
      h.send({ type: 'stop' });
      assert.equal(await exitWithin(h.exited, 30000), 0);
      assert.ok(!h.messages.some((m) => m.type === 'fatal'));
      assert.deepEqual(h.misfits, []);
    } finally {
      h.child.kill();
      removeScratch(dir);
    }
  }
  // pi ends unasked: its words reach the core as the runtime's, never the task's token.
  {
    const dir = piScratch();
    const h = startPi(dir);
    try {
      h.send(piInit(dir, { prompt: { id: 'm-1', text: 'FAKE_PI:crash' } }));
      assert.equal(await exitWithin(h.exited, 30000), 1);
      const fatal = h.messages.find((m) => m.type === 'fatal');
      assert.equal(fatal.code, 'host.runtime_failed');
      assert.equal(fatal.message, 'fake pi failed; its key was [task-token]');
      // pi's stderr reaches the task's log through the adapter's, scrubbed as well.
      assert.ok(h.stderr.includes('its key was [task-token]') && !h.stderr.includes(PI_TOKEN), h.stderr);
      assert.deepEqual(h.misfits, []);
    } finally {
      h.child.kill();
      removeScratch(dir);
    }
  }
});

test("pi: a message pi refuses, a model service that fails, and dialogs that are not the bridge's", async () => {
  const dir = piScratch({ bash: true });
  const h = startPi(dir);
  try {
    coreSide(h);
    h.send(piInit(dir, { prompt: { id: 'm-1', text: 'FAKE_PI:refuse' } }));
    await h.until('the refused turn', () => eventsOf(h).some((e) => e.kind === 'turn_end'));
    assert.deepEqual(eventsOf(h).filter((e) => e.kind === 'error' || e.kind === 'turn_end'), [
      { kind: 'error', code: 'host.runtime_error', message: 'fake pi: no model is selected' },
      { kind: 'turn_end', reason: 'error', is_error: true, model_turns: 0, duration_ms: 0, errors: ['fake pi: no model is selected'], background_live: 0 },
    ]);
    h.send({ type: 'user_message', id: 'm-2', text: 'FAKE_PI:error', mode: 'queue' });
    await h.until('the failed turn', () => eventsOf(h).filter((e) => e.kind === 'turn_end').length === 2);
    const said = '400 Secure ADE: the user interrupted this task';
    assert.deepEqual(eventsOf(h).filter((e) => e.kind === 'error').at(-1), { kind: 'error', code: 'host.api_error', message: said });
    assert.deepEqual(withoutTime(eventsOf(h).filter((e) => e.kind === 'turn_end')[1]), { kind: 'turn_end', reason: 'error', is_error: true, model_turns: 0, errors: [said], background_live: 0, detail: 'error' });
    assert.ok(!eventsOf(h).some((e) => e.kind === 'usage'), 'a refused request is no response: no usage');
    h.send({ type: 'user_message', id: 'm-3', text: 'FAKE_PI:dialog', mode: 'queue' });
    await h.until('the third turn end', () => eventsOf(h).filter((e) => e.kind === 'turn_end').length === 3);
    assert.equal(eventsOf(h).filter((e) => e.kind === 'turn_end')[2].reason, 'completed');
    // An app tool the core answers as failed is an error for the model.
    h.send({ type: 'user_message', id: 'm-4', text: 'FAKE_PI:appfail', mode: 'queue' });
    await h.until('the fourth turn end', () => eventsOf(h).filter((e) => e.kind === 'turn_end').length === 4);
    assert.deepEqual(eventsOf(h).find((e) => e.kind === 'result' && e.call_id === 'call_f'), { kind: 'result', call_id: 'call_f', is_error: true, preview: 'memory for fail' });
    await piEnd(h);
    const log = piLog(dir);
    assert.deepEqual(log.find((e) => e.ev === 'foreign').answers, [null, null], 'a dialog that is not the bridge\'s is cancelled');
    assert.ok(!log.some((e) => e.ev === 'command' && e.cmd.id === 'ui-notify'), 'a notification gets no answer');
    assert.deepEqual(log.filter((e) => e.ev === 'fed').at(-1).fed.filter((f) => f.tool), [{ tool: 'ade_memory_search', text: 'memory for fail', isError: true }]);
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test("pi: commands become pi's RPC commands: effort and thinking as its level, the context, a compaction; a gateway model switch fails in pi's words; an op pi has nothing for is command.unknown", async () => {
  const dir = piScratch({ bash: true });
  const h = startPi(dir);
  try {
    coreSide(h, { more: false });
    h.send(piInit(dir));
    await h.until('the first turn end', () => eventsOf(h).some((e) => e.kind === 'turn_end'));
    const ops = [
      { id: 'c-1', op: 'set_effort', effort: 'low' },
      { id: 'c-2', op: 'set_thinking', thinking: 'off' },
      { id: 'c-3', op: 'set_thinking', thinking: 'adaptive' },
      { id: 'c-4', op: 'set_effort', effort: null },
      { id: 'c-5', op: 'set_model', model: 'claude-sonnet-5-5' },
      { id: 'c-6', op: 'context' },
      { id: 'c-7', op: 'compact', instructions: 'Keep the plan.' },
      { id: 'c-8', op: 'set_fast', fast: true },
      { id: 'c-9', op: 'stop_background', background_id: 'b-1' },
    ];
    for (const o of ops) {
      const m = { type: 'command', ...o };
      assert.equal(coreMessage(m), null);
      h.send(m);
    }
    await h.until('every answer', () => h.messages.filter((m) => m.type === 'reply').length === ops.length);
    // In gateway mode pi knows the task's model alone (MR.3's finding 1): the session reports no model switch, and a
    // switch sent all the same fails in pi's words, the task staying on its model.
    assert.deepEqual(h.messages.filter((m) => m.type === 'reply').map(({ type: _t, ...r }) => r), [
      { id: 'c-1', ok: true }, { id: 'c-2', ok: true }, { id: 'c-3', ok: true }, { id: 'c-4', ok: true },
      { id: 'c-5', ok: false, error: 'Model not found: ade/claude-sonnet-5-5' },
      { id: 'c-6', ok: true, data: { used: 4200, size: 200000, percent: 2.1, model: 'claude-opus-5-5' } },
      { id: 'c-7', ok: true },
      { id: 'c-8', ok: false, error: 'command.unknown' }, { id: 'c-9', ok: false, error: 'command.unknown' },
    ], 'one answer each, in the order they came');
    assert.equal(h.messages[0].caps.model_switch, 'none');
    await piEnd(h);
    const sent = piLog(dir).filter((e) => e.ev === 'command' && ['set_thinking_level', 'set_model', 'compact'].includes(e.cmd.type)).map(({ cmd: { id: _i, ...c } }) => c);
    assert.deepEqual(sent, [
      { type: 'set_thinking_level', level: 'low' },
      { type: 'set_thinking_level', level: 'off' },
      { type: 'set_thinking_level', level: 'low' },
      { type: 'set_thinking_level', level: 'medium' },
      { type: 'set_model', provider: 'ade', modelId: 'claude-sonnet-5-5' },
      { type: 'compact', customInstructions: 'Keep the plan.' },
    ], "thinking off is pi's off, back on is the effort again; the model's default effort is pi's default level");
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test("pi: the adapter's mapping of pi's records, stop reasons, usage, models and launch; every event fits the schema", async () => {
  const p = await import('../adapters/pi/main.ts');
  // pi-ai's StopReason (1.11.0): an abort is interrupted whatever the message said; length and error end otherwise.
  assert.deepEqual([...p.PI_STOP_REASONS], ['pending', 'stop', 'length', 'toolUse', 'error', 'aborted', 'deferred']);
  assert.deepEqual(p.PI_STOP_REASONS.map((s) => [s, p.turnReason({ stopReason: s }, false), p.turnReason({ stopReason: s }, true)]), [
    ['pending', 'completed', 'interrupted'], ['stop', 'completed', 'interrupted'], ['length', 'limit_tokens', 'interrupted'], ['toolUse', 'completed', 'interrupted'],
    ['error', 'error', 'interrupted'], ['aborted', 'interrupted', 'interrupted'], ['deferred', 'completed', 'interrupted'],
  ]);
  assert.equal(p.turnReason(null, false), 'completed', 'a run with no message');
  // turn_end.reasons: a refusal pi-ai folds into an error stop keeps the service's own stop reason (`rawStopReason`); a
  // failed request names an ending by the status its text starts with (E15), a 401 the sign-in; any other is an error.
  const refusal = { stopReason: 'error', rawStopReason: 'refusal', errorMessage: 'The model refused to complete the request' };
  assert.deepEqual([refusal, { ...refusal, rawStopReason: 'content_filter' }].map((m) => p.turnReason(m, false)), ['refused', 'refused']);
  assert.equal(p.turnReason({ ...refusal, rawStopReason: 'end_turn' }, false), 'error', 'a stop reason that names no ending of its own');
  assert.equal(p.turnReason(refusal, true), 'interrupted');
  const failed = (text) => ({ stopReason: 'error', errorMessage: text });
  assert.deepEqual(['401 {"type":"error","error":{"type":"authentication_error"}}', '429 rate limited', '500 {}', 'prompt is too long: 213462 tokens > 200000 maximum', 'Request was aborted 401'].map((t) => p.turnReason(failed(t), false)), ['auth', 'error', 'error', 'error', 'error']);
  assert.equal(p.turnReason({ stopReason: 'stop', errorMessage: '401 kept from an earlier attempt' }, false), 'completed', 'a status counts on an error stop only');
  const st = p.turnState(false);
  st.last = { role: 'assistant', content: [{ type: 'text', text: 'cut' }], stopReason: 'length' };
  st.turns = 2;
  assert.deepEqual(p.turnEnd(st, false, 12.4), { kind: 'turn_end', reason: 'limit_tokens', is_error: true, model_turns: 2, duration_ms: 12, text: 'cut', background_live: 0, detail: 'length' });
  // The level map: each effort the model has is sent as itself; minimal and the rest are hidden; "off" stays pi's.
  assert.deepEqual(p.levelMap(['low', 'high']), { minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: null });
  assert.deepEqual(p.piModel({ id: 'm', reasoning: false, efforts: [], fast: false }), { id: 'm', name: 'm', reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } });
  assert.deepEqual([p.thinkingLevel('off', 'high'), p.thinkingLevel('adaptive', 'max'), p.thinkingLevel('adaptive', null)], ['off', 'max', p.PI_DEFAULT_LEVEL]);
  // A launch without a runner runs the program itself.
  const dir = piScratch();
  const init = piInit(dir);
  const all = { programs: { find: { file: 'fd.exe', onPath: true }, grep: { file: 'rg.exe', onPath: true } }, looked: {} };
  const plan = p.launchPlan(init, { bash: null, checked: [] }, all);
  const direct = p.piLaunch({ ...init, runtime: { ...init.runtime, runner: undefined, exe: 'C:/pi/pi.exe' } }, { system: 's.md' }, plan);
  assert.equal(direct.command, 'C:/pi/pi.exe');
  assert.equal(direct.args[0], '-ne');
  assert.equal(p.bridgeSettings({ ...init, mode: 'probe', model: { ...init.model, id: '' } }).provider, null);
  assert.equal(p.bridgeSettings({ ...init, settle: { timeout_s: 1 } }).settle, true);
  removeScratch(dir);

  // Records as events: own login names a model as pi does (provider/id) and carries pi's price.
  const s = p.turnState(true);
  const events = [];
  const feed = (r) => events.push(...p.recordEvents(r, s));
  const usage = { input: 7, output: 3, cacheRead: 0, cacheWrite: 0, totalTokens: 10, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.0021, totalFromProvider: true } };
  feed({ type: 'message_start', message: { role: 'user', content: 'hi' } });
  feed({ type: 'message_start', message: { role: 'assistant', content: [] } });
  feed({ type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', contentIndex: 0, delta: 'hm' } });
  feed({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'thinking', thinking: '', redacted: true }, { type: 'text', text: 'a' }], provider: 'acme', model: 'm1', responseId: 'r1', usage, stopReason: 'stop' } });
  feed({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'b' }], provider: 'acme', model: 'm2', usage: { ...usage, cost: { ...usage.cost, totalFromProvider: undefined } }, stopReason: 'stop' } });
  assert.deepEqual(events, [
    { kind: 'thinking', text: '', redacted: true },
    { kind: 'text', message_id: 'm1:1', text: 'a' },
    { kind: 'usage', response_id: 'r1', model: 'acme/m1', tokens: { input: 7, output: 3, cache_read: 0, cache_write: 0 }, cost: { amount: 0.0021, currency: 'USD', estimate: false }, final: true },
    { kind: 'model', model: 'acme/m2' },
    { kind: 'text', message_id: 'm2:0', text: 'b' },
    { kind: 'usage', response_id: 'm2', model: 'acme/m2', tokens: { input: 7, output: 3, cache_read: 0, cache_write: 0 }, cost: { amount: 0.0021, currency: 'USD', estimate: true }, final: true },
  ], 'own login: pi prices the response; its estimate is marked');
  assert.equal(p.usageEvent({ role: 'assistant', content: [], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } } }, 'x', true), null);
  const more = [
    { type: 'auto_retry_start', attempt: 2, maxAttempts: 3, delayMs: 2000, errorMessage: '529 overloaded' },
    { type: 'auto_retry_start', attempt: 1, maxAttempts: 3, delayMs: 10, errorMessage: 'socket hang up' },
    { type: 'compaction_start', reason: 'threshold' },
    { type: 'compaction_end', reason: 'manual', result: { tokensBefore: 150000, estimatedTokensAfter: 32000 }, aborted: false, willRetry: false },
    { type: 'compaction_end', reason: 'overflow', aborted: true, willRetry: false },
    { type: 'extension_error', extensionPath: 'bridge.ts', event: 'tool_call', error: 'boom' },
    { type: 'tool_execution_end', toolCallId: 'c1', toolName: 'read', result: { content: [{ type: 'text', text: 'x'.repeat(p.PREVIEW_CHARS + 5) }] }, isError: false },
    { type: 'queue_update', steering: [], followUp: ['x'] },
  ].flatMap((r) => p.recordEvents(r, s));
  assert.deepEqual(more.slice(0, 6), [
    { kind: 'retry', attempt: 2, max: 3, status: 529, delay_ms: 2000 },
    { kind: 'retry', attempt: 1, max: 3, delay_ms: 10 },
    { kind: 'compaction', phase: 'start', reason: 'auto' },
    { kind: 'compaction', phase: 'end', reason: 'manual', tokens_before: 150000, tokens_after: 32000 },
    { kind: 'compaction', phase: 'end', reason: 'overflow' },
    { kind: 'error', code: 'host.runtime_error', message: 'boom' },
  ]);
  assert.ok(more[6].preview.startsWith('x'.repeat(p.PREVIEW_CHARS) + '\n') && more[6].preview.endsWith('(5 more chars)'));
  assert.equal(more.length, 7, 'a record v2 has no event for gives none');
  assert.deepEqual(p.contextData({ contextUsage: { tokens: null, contextWindow: 100, percent: null } }, 'm'), null, 'pi does not know yet');
  for (const e of [...events, ...more, p.turnEnd(st, true, 1)]) assert.equal(eventFits(e), null, JSON.stringify(e));
});

test("pi: gateway mode: a pi folder of the task's own with the bash and the search programs the doctor rows name; ready reports the session; one turn", async () => {
  const p = await import('../adapters/pi/main.ts');
  const dir = piScratch();
  // The installer writes shellPath to %USERPROFILE%\.pi\agent even when PI_CODING_AGENT_DIR names another folder (W28),
  // in a Git Bash form here; the user's own pi folder names none.
  const bash = touch(path.join(dir, 'tools', 'bash.exe'));
  fs.writeFileSync(path.join(dir, 'home', '.pi', 'agent', 'settings.json'), String.fromCharCode(0xfeff) + JSON.stringify({ shellPath: msys(bash), theme: 'dark' }));
  const h = startPi(dir, { PI_CODING_AGENT_DIR: path.join(dir, 'agent') });
  try {
    coreSide(h, { more: false });
    const init = piInit(dir, { prompt: { id: 'm-1', text: 'FAKE_PI:turn do the steps' } });
    h.send(init);
    await h.until('the context after the turn', () => eventsOf(h).some((e) => e.kind === 'context'));
    const [fd, rg] = ['fd.exe', 'rg.exe'].map((f) => path.join(dir, 'agent', 'bin', f));
    assert.deepEqual(h.messages[0], {
      type: 'ready', protocol: { major: 2, minor: 0 }, runtime: { id: 'pi', version: '1.11.0', session_id: 'fake-session' },
      caps: { gate: { coverage: piCoverage() }, model_switch: 'none' },
      models: [{ id: 'claude-opus-5-5', name: 'claude-opus-5-5', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], thinking_off: true, context_window: 200000 }],
      account: { signed_in: true, kind: 'api_key' },
      applied: { controls: 'ok' },
      checks: [{ id: 'shell', label: 'doctor.check.shell', state: 'pass', evidence: bash }, { id: 'search', label: 'doctor.check.search', state: 'pass', evidence: `${fd}\n${rg}` }],
      isolation: { loads: [] },
    });
    const tools = ['read', 'write', 'edit', 'bash', 'grep', 'find', 'ls', ...APP_NAMES];
    assert.deepEqual(eventsOf(h)[0], { kind: 'session', session_id: 'fake-session', model: 'claude-opus-5-5', tools, cwd: init.cwd, version: '1.11.0' });
    assert.deepEqual(requestsOf(h, 'tool_call').map((r) => [r.call_id, r.tool, r.phase, r.can_wait]), [['call_w', 'write', 'pre', true], ['call_b', 'bash', 'pre', true], ['call_m', 'ade_memory_search', 'pre', true]]);
    assert.equal(eventsOf(h).find((e) => e.kind === 'turn_end').reason, 'completed');
    assert.ok(eventsOf(h).filter((e) => e.kind === 'usage').every((u) => u.model === 'claude-opus-5-5' && !u.cost), 'the core prices gateway usage itself');
    await piEnd(h);

    const log = piLog(dir);
    const start = log.find((e) => e.ev === 'start');
    const argv = start.argv;
    const flag = (f) => argv[argv.indexOf(f) + 1];
    assert.deepEqual(argv.slice(0, p.ISOLATION_FLAGS.length), [...p.ISOLATION_FLAGS]);
    assert.equal(flag('-e'), PI_BRIDGE);
    assert.equal(flag('-t'), tools.join(','));
    assert.equal(flag('--thinking'), 'high');
    assert.deepEqual([flag('--agent-dir'), flag('--models'), flag('--provider'), flag('--model')], [init.runtime.state_dir, 'ade/*', 'ade', 'claude-opus-5-5']);
    assert.ok(argv.includes('--offline'));
    // pi's folder is the task's own: it holds the bash and the search programs the rows name, and nothing of the user's
    // reaches pi.
    assert.deepEqual(start.settings, { shellPath: bash });
    assert.deepEqual(start.bin, ['fd.exe', 'rg.exe']);
    assert.equal(start.agent_dir, init.runtime.state_dir);
    assert.ok(!Object.keys(start.env).some((k) => k.toUpperCase() === 'PI_CODING_AGENT_DIR'), 'the user\'s pi folder is not named to pi in gateway mode');
    assert.deepEqual(log.find((e) => e.ev === 'bridge').providers.map((x) => x.name), ['ade']);
    assert.deepEqual(log.find((e) => e.ev === 'fed').fed.filter((f) => f.tool).map((f) => [f.tool, f.isError]), [['write', false], ['bash', true], ['ade_memory_search', false]]);
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test("pi: own login: the user's pi folder, pi's own model names and prices, a model switch across providers; models pi resolves otherwise than asked", async () => {
  const p = await import('../adapters/pi/main.ts');
  const dir = piScratch();
  const bash = touch(path.join(dir, 'home', 'tools', 'bash.exe'));
  userFolder(dir, { shellPath: '~/tools/bash.exe' });
  const own = { PI_CODING_AGENT_DIR: path.join(dir, 'agent') };
  const h = startPi(dir, own);
  try {
    coreSide(h);
    const init = ownInit(dir, { prompt: { id: 'm-1', text: 'FAKE_PI:turn do the steps' } });
    h.send(init);
    await h.until('the first turn end', () => eventsOf(h).some((e) => e.kind === 'context'));
    const [fd, rg] = ['fd.exe', 'rg.exe'].map((f) => path.join(dir, 'agent', 'bin', f));
    assert.deepEqual(h.messages[0], {
      type: 'ready', protocol: { major: 2, minor: 0 }, runtime: { id: 'pi', version: '1.11.0', session_id: 'fake-session' },
      caps: { gate: { coverage: piCoverage() } },
      models: [{ id: 'fakeprov/fake-pro', name: 'Fake Pro', efforts: ['low', 'medium', 'high'], thinking_off: true, context_window: 128000 }],
      account: { signed_in: true },
      applied: { controls: 'ok' },
      checks: [{ id: 'shell', label: 'doctor.check.shell', state: 'pass', evidence: bash }, { id: 'search', label: 'doctor.check.search', state: 'pass', evidence: `${fd}\n${rg}` }],
      isolation: { loads: ['sign_in', 'settings'] },
    });
    const usage = eventsOf(h).filter((e) => e.kind === 'usage');
    assert.deepEqual(usage[0], { kind: 'usage', response_id: 'resp_1', model: 'fakeprov/fake-pro', tokens: { input: 100, output: 10, cache_read: 3, cache_write: 2, cache_write_1h: 1, reasoning: 4 }, cost: { amount: 0.001, currency: 'USD', estimate: true }, final: true });

    // A model of another of the user's providers, whose id holds a "/"; then one pi does not have.
    h.send({ type: 'command', id: 'c-1', op: 'set_model', model: 'other/vendor/deep-1' });
    h.send({ type: 'user_message', id: 'm-2', text: 'FAKE_PI:plain go on', mode: 'queue' });
    await h.until('the second turn', () => eventsOf(h).filter((e) => e.kind === 'context').length === 2);
    h.send({ type: 'command', id: 'c-2', op: 'set_model', model: 'fakeprov/nope' });
    await h.until('both answers', () => h.messages.filter((m) => m.type === 'reply').length === 2);
    assert.deepEqual(h.messages.filter((m) => m.type === 'reply').map(({ type: _t, ...r }) => r), [{ id: 'c-1', ok: true }, { id: 'c-2', ok: false, error: 'Model not found: fakeprov/nope' }]);
    const second = eventsOf(h).slice(eventsOf(h).findIndex((e) => e.kind === 'turn_end') + 1);
    assert.deepEqual(second.find((e) => e.kind === 'model'), { kind: 'model', model: 'other/vendor/deep-1' });
    assert.equal(second.find((e) => e.kind === 'usage').model, 'other/vendor/deep-1');
    assert.equal(second.filter((e) => e.kind === 'context').at(-1).model, 'other/vendor/deep-1');
    await piEnd(h);

    const log = piLog(dir);
    const start = log.find((e) => e.ev === 'start');
    const flag = (f) => start.argv[start.argv.indexOf(f) + 1];
    assert.ok(!start.argv.includes('--agent-dir') && !start.argv.includes('--models'), 'the user\'s own pi folder, every model of it');
    assert.deepEqual([flag('--provider'), flag('--model')], ['fakeprov', 'fake-pro']);
    assert.ok(start.argv.includes('--offline'), 'no network of pi\'s own beyond its provider');
    assert.equal(start.env.PI_CODING_AGENT_DIR, own.PI_CODING_AGENT_DIR);
    assert.deepEqual(log.find((e) => e.ev === 'bridge').providers, [], 'no provider of the core\'s');
    assert.ok(!fs.existsSync(path.join(dir, 'state', p.SETTINGS_FILE)) && !fs.existsSync(path.join(dir, 'state', p.BIN_DIR)), 'the user\'s folder is pi\'s: nothing written for it');
    assert.deepEqual(log.filter((e) => e.ev === 'command' && e.cmd.type === 'set_model').map((e) => [e.cmd.provider, e.cmd.modelId]), [['other', 'vendor/deep-1'], ['fakeprov', 'nope']]);
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }

  // Models pi resolves otherwise than asked (as the pin does): a prefix it completes to another model is refused before
  // the first request (§3.7 applied); a provider it does not know ends pi in its own words; an id it does not know is
  // pi's custom id of that provider, and runs.
  const cases = [
    { model: 'fakeprov/fake', said: [['ready', 'rejected'], ['fatal', 'host.settings_rejected']], words: 'pi selected fakeprov/fake-pro, not fakeprov/fake', exit: 1 },
    { model: 'nosuch/model-x', said: [['fatal', 'host.runtime_failed']], words: 'Error: Unknown provider "nosuch". Use --list-models to see available providers/models.', exit: 1 },
    { model: 'fakeprov/brand-new', said: [['ready', 'ok'], ['event', 'session']], words: null, exit: 0 },
  ];
  for (const c of cases) {
    const d = piScratch();
    userFolder(d);
    const h2 = startPi(d, { PI_CODING_AGENT_DIR: path.join(d, 'agent') });
    try {
      h2.send(ownInit(d, { model: { ...OWN_MODEL, id: c.model }, prompt: { id: 'm-1', text: 'FAKE_PI:plain hi' } }));
      if (c.exit === 0) {
        await h2.until('the turn end', () => eventsOf(h2).some((e) => e.kind === 'turn_end'));
        assert.equal(h2.messages[0].models[0].id, c.model, 'the custom id, as pi took it');
        await piEnd(h2);
      } else {
        assert.equal(await exitWithin(h2.exited, 30000), 1, c.model);
        assert.ok(!piLog(d).some((e) => e.ev === 'command' && e.cmd.type === 'prompt'), `${c.model}: no prompt was sent`);
      }
      assert.deepEqual(h2.messages.slice(0, 2).map((m) => [m.type, m.applied?.controls ?? m.code ?? m.event?.kind]), c.said, c.model);
      if (c.words) assert.equal(h2.messages.find((m) => m.type === 'fatal').message.trim(), c.words);
      assert.deepEqual(h2.misfits, [], c.model);
    } finally {
      h2.child.kill();
      removeScratch(d);
    }
  }
});

test("pi: the doctor's probe in both modes: pi's handshake without a prompt, its models with their levels, the account, the rows, what loads", async () => {
  const probe = (dir, init) => piInit(dir, {
    ...init, mode: 'probe', task: { id: 'probe-pi' }, app_tools: [], system_append: '', prompt: { id: 'm-p', text: '' },
    model: { id: '', reasoning: false, efforts: [], fast: false },
  });
  const cases = [
    {
      name: 'own login, signed in', own: true, folder: true,
      models: [
        { id: 'fakeprov/fake-pro', name: 'Fake Pro', efforts: ['low', 'medium', 'high'], thinking_off: true, context_window: 128000 },
        { id: 'fakeprov/fake-mini', efforts: [], context_window: 32000 },
        { id: 'other/vendor/deep-1', efforts: ['medium', 'high', 'xhigh'], thinking_off: true, context_window: 64000 },
      ],
      account: { signed_in: true }, loads: ['sign_in', 'settings'], caps: { gate: { coverage: piCoverage() } },
    },
    { name: 'own login, no provider signed in', own: true, folder: false, models: [], account: { signed_in: false }, loads: ['sign_in', 'settings'], caps: { gate: { coverage: piCoverage() } } },
    { name: 'gateway', own: false, folder: true, models: [], account: { signed_in: true, kind: 'api_key' }, loads: [], caps: { gate: { coverage: piCoverage() }, model_switch: 'none' } },
  ];
  for (const c of cases) {
    const dir = piScratch();
    if (c.folder) userFolder(dir);
    const h = startPi(dir, { PI_CODING_AGENT_DIR: path.join(dir, 'agent') });
    try {
      const base = piInit(dir);
      h.send(probe(dir, c.own ? { auth: { mode: 'own_login' }, runtime: { ...base.runtime, isolation: { loads: ['sign_in', 'settings'] } } } : {}));
      assert.equal(await exitWithin(h.exited, 30000), 0, h.stderr);
      // No bash in this machine's program folders or on its PATH: pi would run its commands in PowerShell.
      const checked = [path.join(dir, 'pf', 'Git', 'bin', 'bash.exe'), path.join(dir, 'pf86', 'Git', 'bin', 'bash.exe')];
      const search = ['fd.exe', 'rg.exe'].map((f) => path.join(dir, 'agent', 'bin', f)).join('\n');
      assert.deepEqual(h.messages, [{
        type: 'ready', protocol: { major: 2, minor: 0 }, runtime: { id: 'pi', version: '1.11.0', session_id: 'fake-session' }, caps: c.caps,
        models: c.models, account: c.account,
        checks: [{ id: 'shell', label: 'doctor.check.shell', state: 'warn', evidence: checked.join('\n') }, { id: 'search', label: 'doctor.check.search', state: 'pass', evidence: search }],
        isolation: { loads: c.loads },
      }], c.name);
      const log = piLog(dir);
      assert.deepEqual(log.filter((e) => e.ev === 'command').map((e) => e.cmd.type), ['get_state', 'get_available_models', 'get_commands'], `${c.name}: no prompt`);
      assert.ok(!log.find((e) => e.ev === 'start').argv.includes('--model'), `${c.name}: no model chosen`);
      assert.ok(log.some((e) => e.ev === 'stdin_end'), `${c.name}: then pi was asked to end`);
      assert.deepEqual(h.misfits, [], c.name);
    } finally {
      h.child.kill();
      removeScratch(dir);
    }
  }
  // The gateway probe with the core's model registers the gateway's provider and lists that model.
  const dir = piScratch();
  const h = startPi(dir);
  try {
    h.send({ ...probe(dir, {}), model: { id: 'claude-opus-5-5', context_window: 200000, reasoning: false, efforts: [], fast: false } });
    assert.equal(await exitWithin(h.exited, 30000), 0, h.stderr);
    assert.deepEqual(h.messages[0].models, [{ id: 'claude-opus-5-5', name: 'claude-opus-5-5', efforts: [], context_window: 200000 }]);
    assert.equal(piLog(dir).find((e) => e.ev === 'bridge').providers.length, 1, 'a provider only with a model');
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test('pi: §2.3 restrictions: write, edit, run_command, search and list leave -t and are reported off; what pi cannot switch off or contain refuses the task before pi starts', async () => {
  const p = await import('../adapters/pi/main.ts');
  const dir = piScratch({ bash: true });
  const h = startPi(dir);
  try {
    coreSide(h);
    h.send(piInit(dir, { restrictions: { off: ['write', 'edit', 'run_command', 'search', 'list', 'web_fetch', 'web_search', 'workflow'], contain: [] } }));
    await h.until('the turn end', () => eventsOf(h).some((e) => e.kind === 'turn_end'));
    assert.deepEqual(h.messages[0].caps.gate.coverage, piCoverage('write', 'edit', 'run_command', 'search', 'list'));
    const tools = ['read', ...APP_NAMES];
    assert.deepEqual(eventsOf(h)[0].tools, tools);
    await piEnd(h);
    assert.equal(piLog(dir).find((e) => e.ev === 'start').argv.find((a, i, all) => all[i - 1] === '-t'), tools.join(','));
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
  const refused = [
    [{ off: ['read'], contain: [] }, 'pi cannot switch off read'],
    [{ off: ['write', 'app_tool'], contain: [] }, 'pi cannot switch off app_tool'],
    [{ off: [], contain: ['run_command', 'web_fetch'] }, 'pi cannot switch off run_command'],
  ];
  for (const [restrictions, words] of refused) {
    const d = piScratch();
    const r = startPi(d);
    try {
      r.send(piInit(d, { restrictions }));
      assert.equal(await exitWithin(r.exited, 30000), 1);
      assert.deepEqual(r.messages, [{ type: 'fatal', code: 'host.restriction_failed', message: words }]);
      assert.deepEqual(piLog(d), [], 'pi never started');
    } finally {
      r.child.kill();
      removeScratch(d);
    }
  }
  // The rule itself: a class with no tool in the session cannot occur and needs nothing; PowerShell is run_command.
  const ps = ['read', 'write', 'edit', 'powershell', 'grep', 'find', 'ls', 'ade_memory_search', 'ade_ask_user'];
  assert.deepEqual(p.restrict(ps, { off: ['run_command', 'search'], contain: ['web_search', 'spawn_agent'] }), { tools: ['read', 'write', 'edit', 'ls', 'ade_memory_search', 'ade_ask_user'], off: ['run_command', 'search'], failed: [] });
  assert.deepEqual(p.restrict(ps, { off: ['ask_user'], contain: ['list'] }), { tools: ps, off: [], failed: ['ask_user', 'list'] });
  assert.deepEqual(ps.map(p.toolClass), ['read', 'write', 'edit', 'run_command', 'search', 'search', 'list', 'app_tool', 'ask_user']);
});

test("pi: §5.2 bash: pi's search in its order; a shellPath that names no file; PowerShell in bash's place with a warn row", async () => {
  const p = await import('../adapters/pi/main.ts');
  const files = new Set();
  const asked = [];
  const io = (where = {}, git = {}) => ({
    exists: (f) => files.has(f),
    where: (exe) => (asked.push(exe), where[exe] ?? null),
    gitShell: (g) => git[g] ?? null,
  });
  const env = { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86' };
  const pf = path.win32.join('C:\\PF', 'Git', 'bin', 'bash.exe');
  const pf86 = path.win32.join('C:\\PF86', 'Git', 'bin', 'bash.exe');
  // shellPath first: pi takes it, and looks no further when it names no file.
  files.add('D:\\x\\bash.exe');
  assert.deepEqual(p.findBash('D:\\x\\bash.exe', env, io()), { bash: 'D:\\x\\bash.exe', checked: ['D:\\x\\bash.exe'] });
  assert.deepEqual(p.findBash('D:\\gone\\bash.exe', env, io()), { bash: null, checked: ['D:\\gone\\bash.exe'] });
  assert.deepEqual(asked, [], 'no lookup after a shellPath');
  // The program folders, then the Git of git.exe on PATH, then bash.exe on PATH.
  files.add(pf86);
  assert.deepEqual(p.findBash(null, env, io()), { bash: pf86, checked: [pf, pf86] });
  files.delete(pf86);
  const gitRoot = 'E:\\Tools\\Git';
  files.add(path.win32.join(gitRoot, 'bin', 'bash.exe'));
  assert.deepEqual(p.findBash(null, env, io({ 'git.exe': 'E:\\Tools\\Git\\cmd\\git.exe' }, { 'E:\\Tools\\Git\\cmd\\git.exe': path.win32.join(gitRoot, 'usr', 'bin', 'sh.exe') })), {
    bash: path.win32.join(gitRoot, 'bin', 'bash.exe'), checked: [pf, pf86, path.win32.join(gitRoot, 'bin', 'bash.exe')],
  });
  assert.deepEqual(p.findBash(null, env, io({ 'git.exe': 'F:\\msys\\git.exe', 'bash.exe': 'F:\\msys\\bash.exe' }, { 'F:\\msys\\git.exe': 'F:\\msys\\bin\\sh.exe' })), { bash: 'F:\\msys\\bash.exe', checked: [pf, pf86] }, 'not Git for Windows: bash.exe on PATH');
  assert.deepEqual(p.findBash(null, {}, io()), { bash: null, checked: [] });
  assert.deepEqual(p.shellRow({ bash: null, checked: [] }), { id: 'shell', label: 'doctor.check.shell', state: 'warn' });
  // shellPath as pi reads it: drive paths of Git Bash, WSL and Cygwin, and the home.
  const home = 'C:\\Users\\dev';
  assert.deepEqual(['/c/x/bash.exe', '/mnt/d/a', '/cygdrive/e/b', '~', '~/t/bash.exe', '~\\t\\bash.exe', 'C:\\y\\bash.exe', '//srv/share/bash'].map((s) => p.normalizeShellPath(s, home)), [
    'C:\\x\\bash.exe', 'D:\\a', 'E:\\b', home, 'C:\\Users\\dev\\t\\bash.exe', 'C:\\Users\\dev\\t\\bash.exe', 'C:\\y\\bash.exe', '//srv/share/bash',
  ]);
  const settings = { 'A\\settings.json': '{ broken', 'B\\settings.json': JSON.stringify({ theme: 'x' }), 'C\\settings.json': JSON.stringify({ shellPath: '/c/g/bash.exe' }) };
  assert.equal(p.userShellPath(['A', 'B', 'C'], (f) => settings[f] ?? null, home), 'C:\\g\\bash.exe', 'an unreadable or silent file names none');
  assert.deepEqual(p.settingsDirs({ USERPROFILE: home }, false), [path.join(home, '.pi', 'agent')]);
  assert.deepEqual(p.settingsDirs({ USERPROFILE: home, PI_CODING_AGENT_DIR: 'D:\\pi' }, false), ['D:\\pi', path.join(home, '.pi', 'agent')]);
  assert.deepEqual(p.settingsDirs({ USERPROFILE: home, PI_CODING_AGENT_DIR: 'D:\\pi' }, true), ['D:\\pi'], 'own login: pi reads its own folder only');

  // No bash anywhere: PowerShell takes bash's place, and the row says so.
  const dir = piScratch();
  const h = startPi(dir);
  try {
    coreSide(h);
    h.send(piInit(dir, { prompt: { id: 'm-1', text: 'FAKE_PI:turn do the steps' } }));
    await h.until('the turn end', () => eventsOf(h).some((e) => e.kind === 'turn_end'));
    assert.equal(h.messages[0].checks[0].state, 'warn');
    assert.deepEqual(eventsOf(h)[0].tools.slice(0, 7), ['read', 'write', 'edit', 'powershell', 'grep', 'find', 'ls']);
    assert.deepEqual(requestsOf(h, 'tool_call').map((r) => r.tool), ['write', 'powershell', 'ade_memory_search']);
    await piEnd(h);
    assert.ok(!fs.existsSync(path.join(dir, 'state', p.SETTINGS_FILE)), 'no shellPath to give pi');
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test("pi: fd and ripgrep, which pi's find and grep run on: the user's own, never downloaded; a search tool without its program is left out, its class off, said in the search row", async () => {
  const p = await import('../adapters/pi/main.ts');
  assert.deepEqual(Object.entries(p.SEARCH_PROGRAMS).map(([t, s]) => [t, s.file, [...s.names]]), [['find', 'fd.exe', ['fd.exe', 'fdfind.exe']], ['grep', 'rg.exe', ['rg.exe']]], "pi's names (tools-manager.js)");
  // pi's order: the bin of each pi folder, then PATH by its names.
  const files = new Set(['D:\\pi\\bin\\rg.exe']);
  const asked = [];
  const io = (where = {}) => ({ exists: (f) => files.has(f), where: (n) => (asked.push(n), where[n] ?? null) });
  const both = p.findSearch(['C:\\home\\.pi\\agent', 'D:\\pi'], io({ 'fdfind.exe': 'E:\\bin\\fdfind.exe' }));
  assert.deepEqual(both, { programs: { find: { file: 'E:\\bin\\fdfind.exe', onPath: true }, grep: { file: 'D:\\pi\\bin\\rg.exe', onPath: false } }, looked: {} });
  assert.deepEqual(asked, ['fd.exe', 'fdfind.exe'], 'PATH only after the folders, and no lookup once found');
  assert.deepEqual(p.searchRow(both), { id: 'search', label: 'doctor.check.search', state: 'pass', evidence: 'E:\\bin\\fdfind.exe\nD:\\pi\\bin\\rg.exe' });
  const none = p.findSearch(['D:\\empty'], io());
  assert.deepEqual(none, { programs: { find: null, grep: null }, looked: { find: ['D:\\empty\\bin\\fd.exe', 'PATH fd.exe', 'PATH fdfind.exe'], grep: ['D:\\empty\\bin\\rg.exe', 'PATH rg.exe'] } });
  assert.deepEqual(p.searchRow(none), { id: 'search', label: 'doctor.check.search', state: 'warn', evidence: 'D:\\empty\\bin\\fd.exe\nPATH fd.exe\nPATH fdfind.exe\nD:\\empty\\bin\\rg.exe\nPATH rg.exe' });
  // Only a gateway session's own folder gets copies, of the programs found in a pi folder of the user's.
  const dir = piScratch();
  try {
    const init = piInit(dir);
    assert.deepEqual(p.searchCopies(both, init), [{ from: 'D:\\pi\\bin\\rg.exe', to: path.join(init.runtime.state_dir, 'bin', 'rg.exe') }]);
    assert.deepEqual(p.searchCopies(both, ownInit(dir)), [], "own login: pi's folder is the user's, where pi finds them itself");
    // A tool without its program leaves -t; a class with no tool left is off.
    const shell = { bash: 'C:\\bash.exe', checked: [] };
    assert.deepEqual(p.launchPlan(init, shell, none).tools.slice(0, 5), ['read', 'write', 'edit', 'bash', 'ls']);
    assert.deepEqual(p.launchPlan(init, shell, { ...both, programs: { ...both.programs, find: null } }).tools.slice(0, 6), ['read', 'write', 'edit', 'bash', 'grep', 'ls']);
    assert.deepEqual(p.sessionCaps(['read', 'write', 'edit', 'bash', 'ls'], false), { gate: { coverage: piCoverage('search') } });
    assert.deepEqual(p.sessionCaps(['read', 'grep', 'ls'], true), { gate: { coverage: piCoverage('write', 'edit', 'run_command') }, model_switch: 'none' });
  } finally {
    removeScratch(dir);
  }

  // On a machine with neither: pi is offered no find and no grep, the session and the probe report search off, and the
  // row says where the adapter looked; nothing is copied, and pi is never asked to download.
  for (const mode of ['task', 'probe']) {
    const d = piScratch({ bash: true, search: false });
    const h = startPi(d);
    try {
      coreSide(h);
      h.send(mode === 'task' ? piInit(d) : piInit(d, { mode: 'probe', app_tools: [], prompt: { id: 'm-p', text: '' }, model: { id: '', reasoning: false, efforts: [], fast: false } }));
      await h.until('ready', () => h.messages.some((m) => m.type === 'ready'));
      const ready = h.messages.find((m) => m.type === 'ready');
      assert.equal(ready.caps.gate.coverage.search, 'off', mode);
      const bin = path.join(d, 'home', '.pi', 'agent', 'bin');
      assert.deepEqual(ready.checks[1], { id: 'search', label: 'doctor.check.search', state: 'warn', evidence: [path.join(bin, 'fd.exe'), 'PATH fd.exe', 'PATH fdfind.exe', path.join(bin, 'rg.exe'), 'PATH rg.exe'].join('\n') }, mode);
      if (mode === 'task') {
        await h.until('the turn end', () => eventsOf(h).some((e) => e.kind === 'turn_end'));
        assert.deepEqual(eventsOf(h)[0].tools, ['read', 'write', 'edit', 'bash', 'ls', ...APP_NAMES]);
        await piEnd(h);
        assert.deepEqual(piLog(d).find((e) => e.ev === 'start').bin, [], 'nothing to copy');
      } else {
        assert.equal(await exitWithin(h.exited, 30000), 0, h.stderr);
      }
      assert.deepEqual(h.misfits, [], mode);
    } finally {
      h.child.kill();
      removeScratch(d);
    }
  }
});

test('pi: §3.6 questions: the question tool asks at the gate, then `question` with ids; answers reach the model as text; a decline and a core that asks no one are errors', async () => {
  const dir = piScratch();
  const h = startPi(dir);
  const answers = [
    { answer: { answers: [{ id: 'scope', labels: ['Core', 'Window'], notes: 'both, core first' }, { id: '1', labels: [], other: 'Neither' }] } },
    { declined: 'No one can answer questions in this stage; decide and state your assumption.' },
    { error: { code: 'request.unknown' } },
  ];
  try {
    coreSide(h, { question: () => answers[requestsOf(h, 'question').length - 1] });
    h.send(piInit(dir, { prompt: { id: 'm-1', text: 'FAKE_PI:ask which part' } }));
    for (const n of [1, 2, 3]) {
      if (n > 1) h.send({ type: 'user_message', id: `m-${n}`, text: 'FAKE_PI:ask again', mode: 'queue' });
      await h.until(`turn ${n}`, () => eventsOf(h).filter((e) => e.kind === 'turn_end').length === n);
    }
    const gate = requestsOf(h, 'tool_call');
    assert.deepEqual(gate.map((r) => [r.tool, r.phase]), [['ade_ask_user', 'pre'], ['ade_ask_user', 'pre'], ['ade_ask_user', 'pre']], 'the gate first, every time');
    const q = requestsOf(h, 'question')[0];
    const option = (label) => ({ label, description: `the ${label.toLowerCase()} part` });
    assert.deepEqual({ source: q.source, questions: q.questions }, {
      source: 'tool',
      questions: [
        { id: 'scope', question: 'Which part?', header: 'Part', multi: true, options: [option('Core'), option('Window')] },
        { id: '1', question: 'Which part?', header: 'Again', multi: false, options: [option('Core'), option('Window')] },
      ],
    });
    const results = eventsOf(h).filter((e) => e.kind === 'result');
    assert.deepEqual(results.map((r) => [r.is_error, r.preview]), [
      [false, 'User has answered your questions: "Which part?"="Core, Window" (notes: both, core first), "Which part?"="Neither". You can now continue with the user\'s answers in mind.'],
      [true, answers[1].declined],
      [true, 'Secure ADE could not ask the user this question. Decide yourself and say what you assumed.'],
    ]);
    await piEnd(h);
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }

  // An interrupt while the question waits for a person: withdrawn, and the turn ends interrupted.
  const dir2 = piScratch();
  const h2 = startPi(dir2);
  try {
    coreSide(h2, { hold: (m) => m.kind === 'question' });
    h2.send(piInit(dir2, { prompt: { id: 'm-1', text: 'FAKE_PI:ask which part' } }));
    await h2.until('the question', () => requestsOf(h2, 'question').length === 1);
    h2.send({ type: 'command', id: 'c-1', op: 'interrupt' });
    await h2.until('the turn end', () => eventsOf(h2).some((e) => e.kind === 'turn_end'));
    const asked = requestsOf(h2, 'question')[0];
    assert.ok(h2.messages.some((m) => m.type === 'cancel' && m.id === asked.id), 'the question is withdrawn');
    assert.equal(eventsOf(h2).find((e) => e.kind === 'turn_end').reason, 'interrupted');
    await piEnd(h2);
    assert.deepEqual(h2.misfits, []);
  } finally {
    h2.child.kill();
    removeScratch(dir2);
  }
});

test('pi: an interrupt with messages queued in pi: cleared, then aborted; the receipt counts nothing still queued, and no run starts with them (MR.3 finding 4)', async () => {
  const dir = piScratch();
  const h = startPi(dir);
  try {
    coreSide(h, { hold: (m) => m.kind === 'tool_call' });
    h.send(piInit(dir, { prompt: { id: 'm-1', text: 'FAKE_PI:hold write a file' } }));
    await h.until('the held decision', () => requestsOf(h, 'tool_call').length === 1);
    h.send({ type: 'user_message', id: 'm-2', text: 'and then this', mode: 'queue' });
    h.send({ type: 'user_message', id: 'm-3', text: 'this first', mode: 'steer' });
    await h.until('both at pi', () => piLog(dir).filter((e) => e.ev === 'command' && e.cmd.type === 'prompt').length === 3);
    h.send({ type: 'command', id: 'c-1', op: 'interrupt' });
    await h.until('the turn end and the receipt', () => eventsOf(h).some((e) => e.kind === 'turn_end') && h.messages.some((m) => m.type === 'reply'));
    assert.deepEqual(h.messages.find((m) => m.type === 'reply'), { type: 'reply', id: 'c-1', ok: true, data: { queued: 0, running: [] } });
    assert.equal(eventsOf(h).find((e) => e.kind === 'turn_end').reason, 'interrupted');
    await piEnd(h);
    const log = piLog(dir);
    assert.deepEqual(log.filter((e) => e.ev === 'cleared').map(({ steering, followUp }) => ({ steering, followUp })), [{ steering: ['this first'], followUp: ['and then this'] }]);
    assert.deepEqual(log.filter((e) => e.ev === 'run').map((e) => e.text), ['FAKE_PI:hold write a file'], 'the dropped messages started no run');
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test("pi: the adapter's own mappings: models and their levels, model names, isolation, questions, secrets; every event and row fits the schema", async () => {
  const p = await import('../adapters/pi/main.ts');
  const dir = piScratch();
  try {
    const init = piInit(dir);
    const own = ownInit(dir);
    // Levels: low to high unless hidden, xhigh and max only where mapped; none without reasoning.
    assert.deepEqual(p.modelEfforts({ id: 'a', provider: 'x', reasoning: true }), ['low', 'medium', 'high']);
    assert.deepEqual(p.modelEfforts({ id: 'a', provider: 'x', reasoning: true, thinkingLevelMap: p.levelMap(['low', 'max']) }), ['low', 'max'], 'the bridge\'s own map reads back as the core\'s efforts');
    assert.deepEqual(p.modelEfforts({ id: 'a', provider: 'x', reasoning: false, thinkingLevelMap: { xhigh: 'xhigh' } }), []);
    assert.deepEqual(p.modelRow({ id: 'claude-opus-5-5', provider: 'ade', reasoning: false }, false), { id: 'claude-opus-5-5', efforts: [] });
    assert.deepEqual(p.ownModel('openrouter/anthropic/claude-x'), { provider: 'openrouter', modelId: 'anthropic/claude-x' });
    assert.deepEqual([p.modelName('ade', 'm', false), p.modelName('openrouter', 'a/b', true)], ['m', 'openrouter/a/b']);
    // Whether pi took the model: the provider and the id, exactly.
    assert.deepEqual([
      p.appliedModel({ id: 'claude-opus-5-5', provider: 'ade' }, init), p.appliedModel({ id: 'claude-opus-5-5', provider: 'anthropic' }, init), p.appliedModel(undefined, init),
      p.appliedModel({ id: 'fake-pro', provider: 'fakeprov' }, own), p.appliedModel({ id: 'fake-pro-2', provider: 'fakeprov' }, own),
    ], ['ok', 'rejected', 'rejected', 'ok', 'rejected']);
    // The sign-in a session reports: the core's token in gateway mode; in own login, a model pi selected (§3.7).
    assert.deepEqual([p.account(false, true), p.account(true, true), p.account(true, false)], [{ signed_in: true, kind: 'api_key' }, { signed_in: true }, { signed_in: false }]);
    // Isolation: every flag in gateway mode; pi's folder in own login; a part an entry lets load drops its flag.
    assert.deepEqual(p.isolation(init), { flags: [...p.ISOLATION_FLAGS], loads: [] });
    assert.deepEqual(p.isolation(own), { flags: [...p.ISOLATION_FLAGS], loads: ['sign_in', 'settings'] });
    assert.deepEqual(p.isolation({ ...own, runtime: { ...own.runtime, isolation: { loads: ['sign_in', 'settings', 'skills', 'hooks'] } } }), { flags: ['-ne', '-na', '-nc', '-np', '--no-mcp', '--no-session'], loads: ['sign_in', 'settings', 'skills'] });
    // The task's token never shows: the gateway's key, and the proxy's password in both modes.
    assert.deepEqual([p.secrets(init), p.secrets(own)], [[PI_TOKEN], [PI_TOKEN]]);
    assert.deepEqual(p.piEnv(own, 'b.json', { PI_CODING_AGENT_DIR: 'D:\\pi' }).PI_CODING_AGENT_DIR, 'D:\\pi');
    assert.equal(p.piEnv(init, 'b.json', { PI_CODING_AGENT_DIR: 'D:\\pi' }).PI_CODING_AGENT_DIR, undefined);
    // A launch in own login, with a plan: the user's pi folder, the model as pi names it.
    const all = { programs: { find: { file: 'fd.exe', onPath: true }, grep: { file: 'rg.exe', onPath: true } }, looked: {} };
    const plan = p.launchPlan(own, { bash: null, checked: [] }, all);
    const how = p.piLaunch(own, { system: 's.md' }, plan);
    assert.deepEqual(how.args.slice(how.args.indexOf('s.md')), ['s.md', '--offline', '--provider', 'fakeprov', '--model', 'fake-pro']);
    assert.equal(how.args[how.args.indexOf('-t') + 1], ['read', 'write', 'edit', 'powershell', 'grep', 'find', 'ls', ...APP_NAMES].join(','));
    // Questions: by the model's id or the position; answers by id; the notes after.
    const qs = p.questionViews([{ id: '', question: 'A?', header: 'A', multiSelect: false, options: [{ label: 'x', description: 'd', preview: 'p' }, { label: 'y', description: 'd' }] }]);
    assert.deepEqual(qs, [{ id: '0', question: 'A?', header: 'A', multi: false, options: [{ label: 'x', description: 'd', preview: 'p' }, { label: 'y', description: 'd' }] }]);
    assert.deepEqual(p.questionResult(qs, { answer: { answers: [{ id: '0', labels: ['y'] }] } }), { ok: true, text: 'User has answered your questions: "A?"="y". You can now continue with the user\'s answers in mind.' });
    assert.deepEqual(p.questionResult(qs, { declined: 'no' }), { ok: false, text: 'no' });
    // Own login names models as pi does, in every event.
    const st = p.turnState(true);
    const events = [
      { type: 'message_start', message: { role: 'assistant', content: [] } },
      { type: 'message_end', message: { role: 'assistant', provider: 'fakeprov', model: 'fake-pro', content: [{ type: 'text', text: 'a' }], usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 0.5, totalFromProvider: true } }, stopReason: 'stop' } },
      { type: 'message_end', message: { role: 'assistant', provider: 'other', model: 'vendor/deep-1', content: [], usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 0.1 } }, stopReason: 'stop' } },
    ].flatMap((r) => p.recordEvents(r, st));
    assert.deepEqual(events.map((e) => [e.kind, e.model ?? null, e.cost?.estimate ?? null]), [['text', null, null], ['usage', 'fakeprov/fake-pro', false], ['model', 'other/vendor/deep-1', null], ['usage', 'other/vendor/deep-1', true]]);
    for (const e of [...events, p.turnEnd(st, false, 1)]) assert.equal(eventFits(e), null, JSON.stringify(e));
    const rows = [p.shellRow({ bash: 'C:\\b.exe', checked: [] }), p.shellRow({ bash: null, checked: ['a', 'b'] }), p.searchRow({ programs: { find: null, grep: null }, looked: { find: ['x'], grep: ['y'] } })];
    for (const row of rows) assert.equal(adapterMessage({ type: 'ready', protocol: { major: 2, minor: 0 }, runtime: { id: 'pi', version: '1' }, caps: {}, checks: [row] }), null);
  } finally {
    removeScratch(dir);
  }
});

test("pi: the registry entry (crates/ade-core/runtimes/pi.json): the core's field rules, MR.0's facts, and the capabilities the adapter acts on", async () => {
  const p = await import('../adapters/pi/main.ts');
  const b = await import('../adapters/pi/bridge.ts');
  const e = JSON.parse(fs.readFileSync(PI_ENTRY, 'utf8'));
  // §4.2's field rules as runtimes.rs `check` reads them (the core's own test, `the_pi_entry`, loads it), and MR.4's
  // `tools`.
  assert.equal(e.schema, 1);
  assert.match(e.id, /^[a-z0-9-]{1,40}$/);
  assert.equal(e.protocol, 'v2');
  assert.deepEqual(e.adapter, { command: '{node}', args: ['{adapters}/pi/main.ts'] });
  for (const d of e.agent.detect) {
    assert.equal(['path', 'pointer', 'npm', 'npm_bin', 'on_path'].filter((k) => k in d).length, 1);
    assert.ok(e.agent.runners[d.runner], `runner ${d.runner}`);
  }
  assert.deepEqual(e.agent.runners.node.map((r) => Object.keys(r).filter((k) => k !== 'min')), [['path'], ['on_path'], ['app']], 'pi\'s own Node, then PATH\'s, then the app\'s (§5.2, E5)');
  assert.equal(e.agent.runners.node[1].min, '22.19.0');
  assert.deepEqual(e.agent.version, { from: 'package_json', scheme: 'semver' });
  assert.deepEqual(e.agent.compat.tested.map((t) => t.version), ['1.11.0'], 'the kit passed on the pin in both modes (MR.7)');
  assert.equal(new Set(e.agent.install.map((m) => m.id)).size, e.agent.install.length);
  for (const m of [...e.agent.install, e.agent.login]) assert.ok(m.shell && m.command.trim() && !m.args, JSON.stringify(m));
  assert.ok(e.agent.login.command.includes('{provider}'));
  for (const u of [e.agent.docs, ...e.agent.install.map((m) => m.docs), e.agent.install[0].source]) assert.ok(u.startsWith('https://'), u);
  assert.deepEqual(e.auth.modes, ['gateway', 'own_login']);
  assert.ok(e.auth.prefer.every((m) => e.auth.modes.includes(m)));
  assert.deepEqual(Object.keys(e.isolation), e.auth.modes);
  assert.deepEqual(e.auth.gateway.formats, Object.keys(p.FORMAT_API));
  const map = JSON.parse(fs.readFileSync(path.join(ade, 'crates', 'ade-core', 'runtimes', 'tools', 'pi.json'), 'utf8'));
  assert.equal(e.tools, map.id);
  // MR.0's facts: the providers pi signs in to (E17), as runtime-notes.md lists them.
  const notes = fs.readFileSync(path.join(ade, 'docs', 'runtime-notes.md'), 'utf8');
  const e17 = /the 44 providers it signs in to: (.+?)\. pi checks/.exec(notes)[1].split(', ').map((s) => s.replaceAll('`', ''));
  assert.deepEqual(e.agent.login.providers, e17);
  assert.ok(Object.keys(e.auth.own_login.hosts).every((k) => e17.includes(k)));
  assert.deepEqual(e.env_pass, [p.AGENT_DIR_ENV]);
  // The capabilities the adapter acts on are the ones it declares (§2.1, §2.2: required fields present).
  const c = e.capabilities;
  for (const k of ['gate', 'settle', 'questions', 'interrupt', 'usage', 'app_tools']) assert.ok(c[k] !== undefined, k);
  assert.ok(c.gate.phases.includes('ask') || c.gate.pre_can_wait, 'a card can be shown (§4.2)');
  assert.deepEqual(c.gate.switch_off, [...p.SWITCH_OFF]);
  assert.deepEqual(c.gate.contain, []);
  assert.deepEqual(Object.entries(c.gate.coverage).filter(([, v]) => v === 'off').map(([k]) => k), [...p.NEVER]);
  assert.deepEqual([...p.NEVER], PI_NEVER);
  assert.deepEqual(c.settle.fires_on, [b.SETTLE_ON]);
  assert.deepEqual(c.questions, ['app_tool']);
  assert.equal(c.app_tools.name, `${b.TOOL_PREFIX}{id}`);
  assert.equal(c.app_tools.via, 'bridge');
  assert.deepEqual(c.effort.levels, [...p.EFFORTS]);
  assert.equal(c.model_switch, 'next_request', 'gateway sessions narrow it (GATEWAY_NARROWED)');
  assert.deepEqual(e.isolation.own_login.loads, [...p.FOLDER_PARTS]);
  assert.deepEqual(e.isolation.gateway.loads, []);
  for (const mode of e.auth.modes) assert.deepEqual(e.isolation[mode].skips.filter((s) => e.isolation[mode].loads.includes(s)), [], `${mode}: nothing both loads and is skipped`);
});

// ----- the generic ACP adapter (docs/runtime-spec.md §5.3; MR.8) --------------------------------------------------
// The adapter (adapters/acp/) with its relay (adapters/mcp-relay/) against a scripted fake ACP agent on the ACP
// library's agent side (@agentclientprotocol/sdk 2.16.1, its `unstable` entry, as the adapter uses it), this file playing
// the core's side of host protocol v2. Every message the adapter writes is held to the protocol's JSON Schema; every
// answer the adapter gives the agent is held to ACP's own schema (the library's zod schemas) by the fake.
//   gateway    the injected configuration (the rule that asks, the gateway with the token in a variable, the system
//              text as a file, the relay as the agent's server), ready, one turn: the gate at the agent's permission
//              requests, `fs` calls gated on their call's path, an app tool through the relay, a refusal that ends the
//              agent's prompt and the turn that goes on with the core's words, usage in v2's units, the relay's key
//   own login  the relay and the system text through ACP itself, the session's models, commands as config options, a
//              model the agent switches, calls that ran unasked, per-call usage, notices, compactions
//   probe      both modes, and an agent the user is not signed in to: no prompt
//   §2.3       restrictions as the recipe's refusals, after the rule that asks; what cannot be applied is refused
//   interrupt  `session/cancel`, the held request withdrawn and answered cancelled, a second interrupt harmless
//   questions  forms as the card's questions, a form the card cannot show declined, the question tool via the relay
//   endings    a failed prompt, a sign-in that ended, an agent that dies, a stop while a decision waits
//   mappings   options.ts and client.ts, pure; every event fits the schema
//   entries    crates/ade-core/runtimes/{opencode,gemini,codex,goose}.json, the ACP catalogue and OpenCode's tool map
//              against the core's field rules and the adapter's own constants
// No model is reached and no real agent runs here: the conformance kit runs the adapter on its own scripted ACP agent
// and on the real OpenCode against a fake model (tests/conformance/).

const ACP_MAIN = path.join(adapters, 'acp', 'main.ts');
const RELAY_MAIN = path.join(adapters, 'mcp-relay', 'main.ts');
const SDK_DIR = path.join(adapters, 'acp', 'node_modules', '@agentclientprotocol', 'sdk', 'dist', 'v1', 'unstable');
const ACP_RUNTIMES = path.join(ade, 'crates', 'ade-core', 'runtimes');
const ACP_TOKEN = 'ade_' + '7d'.repeat(32);
/** The core's question tool (§1.1 `ask_user`), in the schema subset of §3.4. */
const ACP_ASK_USER_TOOL = {
  id: 'ask_user', description: 'Ask the user one to four questions, each with two to four options.', read_only: true, slow: false, ends_stage: false,
  input_schema: {
    type: 'object', required: ['questions'],
    properties: {
      questions: {
        type: 'array', minItems: 1, maxItems: 4,
        items: {
          type: 'object', required: ['question', 'header', 'multiSelect', 'options'],
          properties: {
            id: { type: 'string' }, question: { type: 'string' }, header: { type: 'string' }, multiSelect: { type: 'boolean' },
            options: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'object', required: ['label', 'description'], properties: { label: { type: 'string' }, description: { type: 'string' } } } },
          },
        },
      },
    },
  },
};
const ACP_TOOLS = [...APP_TOOLS.filter((t) => !t.ends_stage), ACP_ASK_USER_TOOL];

/** A recipe of the shape OpenCode's entry has (options.ts `Recipe`), for a fake agent whose configuration is JSON in
 *  FAKE_CONFIG: its permission rules (last match wins), a gateway provider, instruction files, MCP servers. */
const ACP_RECIPE = {
  env: 'FAKE_CONFIG',
  base: { update: 'disable' },
  ask_all: { permissions: [{ action: '*', resource: '*', effect: 'ask' }] },
  system: { instructions: ['{system_file}'] },
  relay: { mcp: { servers: { ade: { type: 'local', command: '{relay_argv}', environment: '{relay_env}', codemode: false } } } },
  modes: {
    gateway: {
      env: { FAKE_HOME: '{state_dir}\\home' }, key_env: 'FAKE_KEY',
      config: { model: 'gw/{model}', title: { model: 'gw/{small_model}' }, providers: { gw: { baseURL: '{gateway}/v1', apiKey: '{env:FAKE_KEY}' } } },
    },
    own_login: { config: {} },
  },
  off: {
    write: { permissions: [{ action: 'write', resource: '*', effect: 'deny' }] },
    run_command: { permissions: [{ action: 'shell', resource: '*', effect: 'deny' }] },
  },
  usage: { input: 'without_cache' },
};
/** The effort as OpenCode takes it: only before the first prompt (`start_only`). */
const ACP_EFFORT = { option: { id: 'effort' }, values: { low: 'low', medium: 'medium', high: 'high', default: 'default' } };
const ACP_MAPPING = {
  models: { gateway: { option: { category: 'model' }, value: 'gw/{model}' }, own_login: { source: 'probe', option: { category: 'model' } } },
  controls: { effort: { ...ACP_EFFORT, start_only: true } },
  config: ACP_RECIPE,
};


// ----- the fake ACP agent ----------------------------------------------------------------------------------------
// An ACP v1 agent on the SDK's agent side (`agent()`, its NDJSON stream on stdio). It reads its own settings from
// FAKE_ACP (the entry's launch variables) and the configuration the adapter injects from FAKE_CONFIG; starts the relay
// from that configuration's `mcp.servers.ade`, else from `session/new`'s `mcpServers`, and speaks MCP to it; holds
// every answer the adapter gives it to ACP's schema (the SDK's zod schemas); and logs what it saw to fake-acp.jsonl
// beside itself. Its scripts are named in the prompt (`FAKE_ACP:<name>`). Its source is written to a file of its own,
// so it uses nothing from this file.

async function fakeAcpAgent() {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { spawn } = await import('node:child_process');
  const { Readable, Writable } = await import('node:stream');
  const { pathToFileURL } = await import('node:url');
  const cfg = JSON.parse(process.env.FAKE_ACP);
  const acp = await import(pathToFileURL(path.join(cfg.sdk, 'acp.js')).href);
  const z = await import(pathToFileURL(path.join(cfg.sdk, 'schema', 'zod.gen.js')).href);
  const here = path.dirname(process.argv[1]);
  const log = (ev) => fs.appendFileSync(path.join(here, 'fake-acp.jsonl'), JSON.stringify(ev) + '\n');
  const injected = process.env.FAKE_CONFIG ? JSON.parse(process.env.FAKE_CONFIG) : null;
  log({ ev: 'start', argv: process.argv.slice(2), env: { ...process.env }, cwd: process.cwd(), injected });
  if (cfg.die === 'start') {
    process.stderr.write(`fake agent cannot start: key ${process.env.FAKE_KEY}\n`);
    process.exit(3);
  }
  const check = (name, schema, v) => {
    const r = schema.safeParse(v);
    if (!r.success) log({ ev: 'invalid', name, value: v, issues: r.error.issues.slice(0, 3) });
    return v;
  };

  // The relay, as an MCP client speaks to it over its stdio.
  let relay = null;
  async function startRelay(command, args, env) {
    const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    const waits = new Map();
    let seq = 0;
    let buf = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const m = JSON.parse(line);
        const w = waits.get(m.id);
        if (w) {
          waits.delete(m.id);
          w(m);
        }
      }
    });
    child.stderr.on('data', (d) => log({ ev: 'relay_stderr', text: String(d) }));
    const call = (method, params) => new Promise((resolve) => {
      const id = ++seq;
      waits.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
    const discover = await call('server/discover', {});
    const init = await call('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'fake-acp', version: '0' } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const ping = await call('ping', {});
    const list = await call('tools/list', {});
    log({ ev: 'relay', how: env.ADE_RELAY_PIPE ? 'started' : 'no pipe', discover, init, ping, tools: list.result.tools });
    relay = { child, call };
  }

  let sessionId = null;
  let cwd = null;
  let model = injected?.model ?? cfg.models[0];
  let effort = 'default';
  let cancelled = false;
  const options = () => [
    { type: 'select', id: 'model', name: 'Model', category: 'model', currentValue: model, options: cfg.models.map((v) => ({ value: v, name: v.toUpperCase() })) },
    { type: 'select', id: 'effort', name: 'Effort', category: 'thought_level', currentValue: effort, options: [{ group: 'levels', name: 'Levels', options: cfg.efforts.map((v) => ({ value: v, name: v })) }] },
    { type: 'select', id: 'mode', name: 'Mode', category: 'mode', currentValue: 'build', options: [{ value: 'build', name: 'Build' }, { value: 'plan', name: 'Plan' }] },
  ];
  const OPTIONS = [{ optionId: 'once', name: 'Allow once', kind: 'allow_once' }, { optionId: 'always', name: 'Always allow', kind: 'allow_always' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }];
  const usage = (n) => ({ totalTokens: 100 * n + 40, inputTokens: 100 * n, outputTokens: 40, thoughtTokens: 10, cachedReadTokens: 5, cachedWriteTokens: 7 });

  async function prompt({ params, client }) {
    const text = params.prompt.map((b) => b.text ?? '').join('');
    log({ ev: 'prompt', text });
    cancelled = false;
    const up = (update) => client.notify('session/update', { sessionId, update });
    const say = (t, id) => up({ sessionUpdate: 'agent_message_chunk', ...(id ? { messageId: id } : {}), content: { type: 'text', text: t } });
    const ask = async (toolCall) => {
      const r = check('permission', z.zRequestPermissionResponse, await client.request('session/request_permission', { sessionId, toolCall, options: OPTIONS }));
      log({ ev: 'permission', id: toolCall.toolCallId, outcome: r.outcome });
      return r.outcome.outcome === 'selected' ? r.outcome.optionId : 'cancelled';
    };
    const fsCall = async (method, p, schema) => {
      try {
        return check(method, schema, await client.request(method, { sessionId, ...p }));
      } catch (e) {
        return { error: e.message, code: e.code };
      }
    };
    if (cfg.die === 'prompt') {
      process.stderr.write(`fake agent fell over; its key was ${process.env.FAKE_KEY}\n`);
      process.exit(3);
    }
    if (text.startsWith('Secure ADE refused')) {
      await say('Understood, going on.', 'msg-2');
      return { stopReason: 'end_turn', usage: usage(2) };
    }
    const script = /FAKE_ACP:(\w+)/.exec(text)?.[1] ?? 'plain';
    const a = path.join(cwd, 'a.txt');
    const w = path.join(cwd, 'w.txt');
    switch (script) {
      case 'turn': {
        await up({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking it ' } });
        await up({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'over.' } });
        await say('Working ', 'msg-1');
        await say('on it.', 'msg-1');
        await up({ sessionUpdate: 'plan', entries: [{ content: 'Read', priority: 'high', status: 'completed' }, { content: 'Write', priority: 'medium', status: 'in_progress' }] });
        // A read the agent asks about, marked in_progress before it asks (as OpenCode 2.6.7 does).
        await up({ sessionUpdate: 'tool_call', toolCallId: 'c-read', title: 'Read a.txt', kind: 'read', status: 'pending', locations: [{ path: a }], rawInput: { path: a } });
        await up({ sessionUpdate: 'tool_call_update', toolCallId: 'c-read', status: 'in_progress' });
        const r1 = await ask({ toolCallId: 'c-read', name: 'read', title: 'Read a.txt', kind: 'read', locations: [{ path: a }], rawInput: { path: a } });
        await up({ sessionUpdate: 'tool_call_update', toolCallId: 'c-read', status: r1 === 'once' ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: r1 === 'once' ? fs.readFileSync(a, 'utf8') : 'declined' } }] });
        // A write through the client's fs, on the path of its call: no permission request.
        await up({ sessionUpdate: 'tool_call', toolCallId: 'c-write', title: 'Write w.txt', kind: 'edit', status: 'pending', locations: [{ path: w }], rawInput: { path: w } });
        const wrote = await fsCall('fs/write_text_file', { path: w, content: 'written through fs\n' }, z.zWriteTextFileResponse);
        await up({ sessionUpdate: 'tool_call_update', toolCallId: 'c-write', status: wrote.error ? 'failed' : 'completed' });
        // An fs read of no call of its own.
        const read = await fsCall('fs/read_text_file', { path: path.join(cwd, 'b.txt'), line: 2, limit: 1 }, z.zReadTextFileResponse);
        log({ ev: 'fs', wrote, read });
        // An app tool through the relay, after asking.
        await up({ sessionUpdate: 'tool_call', toolCallId: 'c-app', title: 'ade_memory_search', kind: 'other', status: 'pending', rawInput: { query: 'q1' } });
        const r2 = await ask({ toolCallId: 'c-app', name: 'ade_memory_search', title: 'ade_memory_search', kind: 'other', rawInput: { query: 'q1' } });
        const app = r2 === 'once' ? await relay.call('tools/call', { name: 'memory_search', arguments: { query: 'q1' } }) : null;
        log({ ev: 'app', app });
        await up({ sessionUpdate: 'tool_call_update', toolCallId: 'c-app', status: app ? 'completed' : 'failed', content: app ? [{ type: 'content', content: app.result.content[0] }] : [] });
        // The shell, refused: the agent ends its prompt there, as OpenCode does (E10).
        await up({ sessionUpdate: 'tool_call', toolCallId: 'c-shell', title: 'echo hi', kind: 'execute', status: 'pending', rawInput: { command: 'echo hi' } });
        const r3 = await ask({ toolCallId: 'c-shell', name: 'shell', title: 'echo hi', kind: 'execute', rawInput: { command: 'echo hi' } });
        await up({ sessionUpdate: 'tool_call_update', toolCallId: 'c-shell', status: r3 === 'once' ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: r3 === 'once' ? 'hi' : 'The user declined this tool call' } }] });
        await up({ sessionUpdate: 'usage_update', used: 4200, size: 200000, cost: { amount: 0.25, currency: 'USD' } });
        return { stopReason: r3 === 'once' ? 'end_turn' : 'cancelled', usage: usage(1) };
      }
      case 'observed': {
        // An app tool the agent runs without asking (a generic agent at observe, R2): its call reaches the core through the relay.
        await up({ sessionUpdate: 'tool_call', toolCallId: 'c-rel', title: 'memory_search', kind: 'other', status: 'pending', rawInput: { query: 'q2' } });
        const rel = await relay.call('tools/call', { name: 'memory_search', arguments: { query: 'q2' } });
        await up({ sessionUpdate: 'tool_call_update', toolCallId: 'c-rel', status: 'completed', content: [{ type: 'content', content: rel.result.content[0] }] });
        await up({ sessionUpdate: 'tool_call', toolCallId: 'c-obs', title: 'grep x', kind: 'search', status: 'in_progress', rawInput: { pattern: 'x' } });
        await up({ sessionUpdate: 'tool_call_update', toolCallId: 'c-obs', status: 'completed', rawOutput: { matches: 0 } });
        await up({ sessionUpdate: 'tool_call', toolCallId: 'c-done', title: 'Think', kind: 'think', status: 'completed', content: [{ type: 'diff', path: w, oldText: null, newText: 'x' }] });
        await up({ sessionUpdate: 'notice', severity: 'warning', title: 'Heads up', description: 'the agent says so' });
        await up({ sessionUpdate: 'compaction_update', compactionId: 'k1', status: 'in_progress' });
        await up({ sessionUpdate: 'compaction_update', compactionId: 'k1', status: 'completed' });
        await up({ sessionUpdate: 'token_usage', usage: usage(1), model });
        model = cfg.models[0];
        await up({ sessionUpdate: 'config_option_update', configOptions: options() });
        await up({ sessionUpdate: 'usage_update', used: 900, size: 64000 });
        await say('Done.');
        return { stopReason: 'end_turn', usage: usage(3) };
      }
      case 'hold': {
        await up({ sessionUpdate: 'tool_call', toolCallId: 'c-hold', title: 'Write held.txt', kind: 'edit', status: 'pending', locations: [{ path: path.join(cwd, 'held.txt') }] });
        const r = await ask({ toolCallId: 'c-hold', name: 'write', title: 'Write held.txt', kind: 'edit', locations: [{ path: path.join(cwd, 'held.txt') }], rawInput: { path: 'held.txt' } });
        log({ ev: 'held_answer', r, cancelled });
        if (r === 'once') fs.writeFileSync(path.join(cwd, 'held.txt'), 'x');
        return { stopReason: cancelled ? 'cancelled' : 'end_turn' };
      }
      case 'ask': {
        const q = (id) => ({ ...(id ? { id } : {}), question: 'Which part?', header: 'Part', multiSelect: false, options: [{ label: 'Core', description: 'the core' }, { label: 'Window', description: 'the window' }] });
        const res = await relay.call('tools/call', { name: 'ask_user', arguments: { questions: [q('scope'), q()] } });
        log({ ev: 'ask_result', res });
        await say('Thanks.');
        return { stopReason: 'end_turn' };
      }
      case 'form': {
        const choices = await client.request('elicitation/create', {
          mode: 'form', sessionId, message: 'Pick some things',
          requestedSchema: {
            type: 'object', required: ['color'],
            properties: {
              color: { type: 'string', title: 'Color', description: 'Which color?', oneOf: [{ const: 'r', title: 'Red' }, { const: 'g', title: 'Green', description: 'the green one' }] },
              parts: { type: 'array', title: 'Parts', items: { anyOf: [{ const: 'core', title: 'Core' }, { const: 'ui', title: 'Window' }] } },
              note: { type: 'string', title: 'Note' },
            },
          },
        });
        const free = await client.request('elicitation/create', { mode: 'form', sessionId, message: 'Your name?', requestedSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } } });
        log({ ev: 'forms', choices: check('form', z.zCreateElicitationResponse, choices), free: check('form', z.zCreateElicitationResponse, free) });
        await say('Noted.');
        return { stopReason: 'end_turn' };
      }
      case 'fail':
        throw new acp.RequestError(-32603, 'the model service failed: 500 overloaded', { status: 500 });
      case 'signin':
        throw acp.RequestError.authRequired();
      default:
        await say('Hello.');
        await up({ sessionUpdate: 'usage_update', used: 300, size: 64000 });
        return { stopReason: 'end_turn', usage: usage(1) };
    }
  }

  const app = acp.agent({ name: 'fake-acp' })
    .onRequest('initialize', ({ params }) => {
      log({ ev: 'initialize', params: check('initialize', z.zInitializeRequest, params) });
      return {
        protocolVersion: cfg.version, agentInfo: { name: 'fake-acp', version: '0.0.1' }, authMethods: [],
        agentCapabilities: { loadSession: false, sessionCapabilities: cfg.systemPrompt ? { systemPrompt: {} } : {}, ...(cfg.authStatus ? { auth: { status: {} } } : {}) },
      };
    })
    .onRequest('auth/status', () => ({ state: cfg.authStatus }))
    .onRequest('session/new', async ({ params }) => {
      log({ ev: 'session_new', params: check('session_new', z.zNewSessionRequest, params) });
      if (cfg.authRequired) throw acp.RequestError.authRequired();
      cwd = params.cwd;
      const server = injected?.mcp?.servers?.ade;
      const stdio = params.mcpServers.find((s) => s.name === 'ade');
      if (server) await startRelay(server.command[0], server.command.slice(1), server.environment);
      else if (stdio) await startRelay(stdio.command, stdio.args, Object.fromEntries(stdio.env.map((e) => [e.name, e.value])));
      sessionId = 'fake-session';
      return { sessionId, configOptions: options() };
    })
    .onRequest('session/set_config_option', ({ params }) => {
      log({ ev: 'set_option', params: check('set_option', z.zSetSessionConfigOptionRequest, params) });
      if (params.configId === 'model') model = params.value;
      if (params.configId === 'effort') effort = params.value;
      return { configOptions: options() };
    })
    .onRequest('session/prompt', prompt)
    .onNotification('session/cancel', ({ params }) => {
      log({ ev: 'cancel', params });
      cancelled = true;
    });
  const conn = app.connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
  await conn.closed;
  log({ ev: 'closed' });
  relay?.child.kill();
  process.exit(0);
}

// ----- the harness ---------------------------------------------------------------------------------------------

/** A scratch folder: the work tree (two files to read), the task's state folder, and the fake agent. */
function acpScratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ade-acp-'));
  for (const d of ['wt', 'state']) fs.mkdirSync(path.join(dir, d));
  fs.writeFileSync(path.join(dir, 'wt', 'a.txt'), 'alpha\n');
  fs.writeFileSync(path.join(dir, 'wt', 'b.txt'), 'one\ntwo\nthree\n');
  fs.writeFileSync(path.join(dir, 'fake-acp.mjs'), `(${fakeAcpAgent.toString()})().catch((e) => { process.stderr.write(String(e?.stack ?? e)); process.exit(9); });\n`);
  return dir;
}
const acpAgentLog = (dir) => {
  const f = path.join(dir, 'fake-acp.jsonl');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};

/** The adapter's environment as the core leaves it (F1): system basics. */
function acpAdapterEnv() {
  const env = {};
  for (const k of ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'PATH', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'USERNAME']) {
    if (process.env[k] !== undefined) env[k] = process.env[k];
  }
  return env;
}

/** The adapter, started as the core starts it (the adapters folder as its current folder), collecting what it writes;
 *  `h.onMessage` sees each message as it comes. */
function startAcp() {
  const child = spawn(process.execPath, [ACP_MAIN], { cwd: adapters, env: acpAdapterEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  const messages = [];
  const misfits = [];
  const h = { child, messages, misfits, onMessage: null, stderr: '' };
  let text = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    text += d;
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n')) {
      const line = text.slice(0, i);
      text = text.slice(i + 1);
      const m = JSON.parse(line);
      messages.push(m);
      const why = adapterMessage(m);
      if (why) misfits.push(why);
      h.onMessage?.(m);
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => (h.stderr = (h.stderr + d).slice(-8000)));
  h.exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  h.exit = () => Promise.race([h.exited, new Promise((r) => setTimeout(() => r('still running'), 30000))]);
  h.until = async (what, ok, ms = 30000) => {
    const end = Date.now() + ms;
    while (!ok()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}; the adapter said ${JSON.stringify(messages).slice(0, 4000)}; its stderr: ${h.stderr}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  h.send = (m) => child.stdin.write(JSON.stringify(m) + '\n');
  h.end = async () => {
    child.stdin.end();
    assert.equal(await h.exit(), 0, h.stderr);
  };
  return h;
}
const acpEvents = (h) => h.messages.filter((m) => m.type === 'event').map((m) => m.event);
const acpRequests = (h, kind) => h.messages.filter((m) => m.type === 'request' && m.kind === kind);
const acpReplies = (h) => h.messages.filter((m) => m.type === 'reply').map(({ type: _t, ...r }) => r);

/** A task's init as the core writes it for an ACP entry (§3.4, §5.3): the fake agent as the program detection found,
 *  on the Node that runs this test, with the entry's launch (its settings in FAKE_ACP) and mapping; gateway mode. */
function acpInit(dir, { fake = {}, ...more } = {}) {
  const settings = { sdk: SDK_DIR, version: 1, systemPrompt: false, models: ['gw/claude-opus-5-5', 'gw/other'], efforts: ['low', 'medium', 'high', 'default'], ...fake };
  const m = {
    type: 'init', protocol: { major: 2, minor: 0 }, mode: 'task',
    task: { id: 't-acp next', project: 'pj-1', role: { id: 'implementer', name: 'Implementer' } },
    runtime: {
      id: 'fakeacp', exe: path.join(dir, 'fake-acp.mjs'), version: '0.0.1', runner: process.execPath,
      launch: { args: ['acp'], env: { FAKE_ACP: JSON.stringify(settings) } }, mapping: ACP_MAPPING, isolation: { loads: [] }, state_dir: path.join(dir, 'state'),
    },
    cwd: path.join(dir, 'wt'),
    auth: { mode: 'gateway', base_url: 'http://127.0.0.1:9', token: ACP_TOKEN, format: 'anthropic', provider: { id: 'anthropic', name: 'Anthropic', third_party: false } },
    restrictions: { off: [], contain: [] },
    proxy: { url: `http://ade:${ACP_TOKEN}@127.0.0.1:9`, no_proxy: ['127.0.0.1', 'localhost'] },
    model: { id: 'claude-opus-5-5', secondary: 'claude-haiku-5-5', context_window: 200000, reasoning: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], fast: false },
    prompt: { id: 'm-1', text: 'FAKE_ACP:plain hello' },
    system_append: 'You are running inside Secure ADE.',
    app_tools: ACP_TOOLS,
    controls: { effort: 'high', max_effort: null, thinking: 'adaptive', fast: false, workflows: { on: false, max_agents: 2 }, background: true },
    limits: { max_turns: null, max_spend_usd: null },
    web: false,
    env: { GIT_CONFIG_COUNT: '0' },
    line_max: 16 * 1024 * 1024,
    ...more,
  };
  assert.equal(coreMessage(m), null, 'the test\'s init is one the core could write');
  return m;
}
/** Own login (§7.2): the agent's models as its option names them; no recipe (the agent takes no configuration of the
 *  adapter's: the relay and the system text go through ACP itself). */
function acpOwnInit(dir, { fake = {}, ...more } = {}) {
  const base = acpInit(dir, { fake: { systemPrompt: true, models: ['fake/one', 'fake/two'], ...fake } });
  const mapping = { models: ACP_MAPPING.models, controls: { effort: ACP_EFFORT } };
  return acpInit(dir, {
    fake: { systemPrompt: true, models: ['fake/one', 'fake/two'], ...fake },
    auth: { mode: 'own_login' }, model: { id: 'fake/two', reasoning: true, efforts: ['low', 'medium', 'high'], fast: false },
    runtime: { ...base.runtime, mapping, isolation: { loads: ['sign_in', 'settings'] } }, controls: { ...base.controls, effort: 'medium' }, ...more,
  });
}

/** The core's side: every call allowed but the shell, which is denied with model text; app tools answered; questions
 *  answered by `question`. A request `hold` names is left waiting. */
const ACP_DENIED = 'Denied by the test: no shell here.';
function acpCore(h, { hold = () => false, question = () => ({ answer: { answers: [] } }) } = {}) {
  h.onMessage = (m) => {
    if (m.type !== 'request' || hold(m)) return;
    if (m.kind === 'tool_call') h.send({ type: 'reply', id: m.id, ...(m.tool === 'shell' ? { verdict: 'deny', message: ACP_DENIED } : { verdict: 'allow' }), action: { class: 'other', target: m.tool, map: 'acp@test' } });
    else if (m.kind === 'app_tool') h.send({ type: 'reply', id: m.id, ok: true, text: `memory for ${m.input.query}` });
    else if (m.kind === 'question') h.send({ type: 'reply', id: m.id, ...question(m) });
  };
}

// ----- the tests -------------------------------------------------------------------------------------------------

test('acp: gateway: the injected configuration, ready, and one turn: the gate, fs on its call\'s path, the relay, a refusal the turn goes on after', async () => {
  const dir = acpScratch();
  const h = startAcp();
  try {
    acpCore(h);
    const init = acpInit(dir, { prompt: { id: 'm-1', text: 'FAKE_ACP:turn do the steps' } });
    h.send(init);
    await h.until('the turn end', () => acpEvents(h).some((e) => e.kind === 'turn_end'));
    assert.deepEqual(h.messages[0], {
      type: 'ready', protocol: { major: 2, minor: 0 }, runtime: { id: 'fakeacp', version: '0.0.1', session_id: 'fake-session' },
      caps: { effort: { levels: ['low', 'medium', 'high'] }, system_append: 'native' },
      // MR.8: a task's ready says the account as the probe's does (the core's key in gateway mode).
      models: [{ id: 'claude-opus-5-5', efforts: ['low', 'medium', 'high'] }], applied: { controls: 'ok' }, account: { signed_in: true, kind: 'api_key' }, isolation: { loads: [] },
    });
    assert.deepEqual(acpEvents(h)[0], { kind: 'session', session_id: 'fake-session', model: 'claude-opus-5-5', tools: [], cwd: init.cwd, version: '0.0.1' });

    // The gate: the agent's permission requests at phase "ask", each call's `call` before its request; fs calls at
    // phase "pre" on the call of their path, or a call of their own.
    const gate = acpRequests(h, 'tool_call').map((r) => [r.call_id, r.tool, r.phase, r.can_wait, r.channel ?? null]);
    assert.deepEqual(gate, [
      ['c-read', 'read', 'ask', true, null], ['c-write', 'fs/write_text_file', 'pre', true, 'fs/write_text_file'], ['fs-1', 'fs/read_text_file', 'pre', true, 'fs/read_text_file'],
      ['c-app', 'ade_memory_search', 'ask', true, null], ['c-shell', 'shell', 'ask', true, null],
    ]);
    const read = acpRequests(h, 'tool_call')[0];
    assert.deepEqual([read.input, read.hints, read.cwd], [{ path: path.join(init.cwd, 'a.txt') }, { kind: 'read', title: 'Read a.txt', locations: [{ path: path.join(init.cwd, 'a.txt') }] }, init.cwd]);
    assert.deepEqual(acpRequests(h, 'tool_call')[2].input, { sessionId: 'fake-session', path: path.join(init.cwd, 'b.txt'), line: 2, limit: 1 }, 'ACP\'s own fs fields (C.3)');
    const order = h.messages.flatMap((m) => (m.type === 'event' && ['call', 'call_observed', 'result'].includes(m.event.kind) ? [`${m.event.kind}:${m.event.call_id}`] : m.type === 'request' && m.kind === 'tool_call' ? [`req:${m.call_id}`] : []));
    assert.deepEqual(order, ['call:c-read', 'req:c-read', 'result:c-read', 'call:c-write', 'req:c-write', 'result:c-write', 'req:fs-1', 'call:c-app', 'req:c-app', 'result:c-app', 'call:c-shell', 'req:c-shell', 'result:c-shell']);
    assert.deepEqual(acpRequests(h, 'app_tool').map((r) => [r.tool_id, r.input]), [['memory_search', { query: 'q1' }]]);

    // The events of the turn, in v2's words and units (the recipe counts input without the cache).
    const ev = acpEvents(h);
    const kinds = ev.map((e) => e.kind);
    assert.deepEqual(kinds.slice(1, 6), ['thinking', 'text_delta', 'text_delta', 'text', 'plan']);
    assert.deepEqual(ev[1], { kind: 'thinking', text: 'Thinking it over.' });
    assert.deepEqual(ev.find((e) => e.kind === 'text'), { kind: 'text', message_id: 'msg-1', text: 'Working on it.' });
    assert.deepEqual(ev.find((e) => e.kind === 'plan').entries, [{ text: 'Read', status: 'done' }, { text: 'Write', status: 'in_progress' }]);
    assert.deepEqual(ev.filter((e) => e.kind === 'result').map((e) => [e.call_id, e.is_error, e.preview]), [['c-read', false, 'alpha\n'], ['c-write', false, ''], ['c-app', false, 'memory for q1'], ['c-shell', true, 'The user declined this tool call']]);
    const usage = ev.filter((e) => e.kind === 'usage');
    // Each prompt's usage carries the growth of the agent's running cost during it (MR.8: a meter on the agent's own
    // dollars counts each prompt): the first prompt's report said $0.25, the second said nothing more.
    assert.deepEqual(usage, [
      { kind: 'usage', response_id: 'u1', model: 'claude-opus-5-5', tokens: { input: 100, output: 40, cache_read: 5, cache_write: 7, reasoning: 10 }, final: true, cost: { amount: 0.25, currency: 'USD', estimate: true } },
      { kind: 'usage', response_id: 'u2', model: 'claude-opus-5-5', tokens: { input: 200, output: 40, cache_read: 5, cache_write: 7, reasoning: 10 }, final: true, cost: { amount: 0, currency: 'USD', estimate: true } },
    ]);
    assert.deepEqual(ev.find((e) => e.kind === 'context'), { kind: 'context', used: 4200, size: 200000, percent: 2.1, model: 'claude-opus-5-5' });
    assert.deepEqual(ev.find((e) => e.kind === 'usage_total'), { kind: 'usage_total', cost: { amount: 0.25, currency: 'USD', estimate: true } });
    // The refusal ended the agent's prompt; the turn went on with the core's words, and ends once.
    const ends = ev.filter((e) => e.kind === 'turn_end');
    assert.equal(ends.length, 1);
    assert.deepEqual({ ...ends[0], duration_ms: 0 }, {
      kind: 'turn_end', reason: 'completed', is_error: false, duration_ms: 0, text: 'Understood, going on.', background_live: 0,
      totals: { tokens: { input: 300, output: 80, cache_read: 10, cache_write: 14, reasoning: 20 } },
    });

    // An effort the agent takes only before its first prompt is refused after it, in words; nothing is sent.
    h.send({ type: 'command', id: 'c-1', op: 'set_effort', effort: 'low' });
    await h.until('its answer', () => acpReplies(h).length === 1);
    assert.deepEqual(acpReplies(h), [{ id: 'c-1', ok: false, error: 'this agent takes the effort only before its first prompt' }]);

    // The relay's pipe serves only a client that sends its key first.
    const log = acpAgentLog(dir);
    const start = log.find((e) => e.ev === 'start');
    const server = start.injected.mcp.servers.ade;
    const pipe = server.environment.ADE_RELAY_PIPE;
    assert.match(pipe, /^\\\\\.\\pipe\\ade-t-acp_next-[0-9a-f]{16}$/);
    assert.match(server.environment.ADE_RELAY_KEY, /^[0-9a-f]{48}$/);
    const talk = (key) => new Promise((resolve) => {
      const s = net.connect(pipe);
      let got = '';
      s.setEncoding('utf8');
      s.on('data', (d) => {
        got += d;
        if (got.includes('\n')) s.end();
      });
      s.on('close', () => resolve(got));
      s.on('error', () => resolve(got));
      s.write(JSON.stringify({ key }) + '\n' + JSON.stringify({ id: 7, method: 'tools/list', params: {} }) + '\n');
    });
    assert.equal(await talk('0'.repeat(48)), '', 'a wrong key is cut off unanswered');
    assert.deepEqual(JSON.parse(await talk(server.environment.ADE_RELAY_KEY)).result.tools.map((t) => t.name), ACP_TOOLS.map((t) => t.id));
    await h.end();

    // What the agent was given: the configuration in its variable, in order (later wins; the rule that asks first);
    // the token only in the variable the configuration names; the system text as a file; the relay as its server.
    const system = path.join(init.runtime.state_dir, 'secure-ade', 'system-append.md');
    assert.deepEqual(start.injected, {
      update: 'disable', permissions: [{ action: '*', resource: '*', effect: 'ask' }], instructions: [system],
      mcp: { servers: { ade: { type: 'local', command: [process.execPath, RELAY_MAIN], environment: server.environment, codemode: false } } },
      model: 'gw/claude-opus-5-5', title: { model: 'gw/claude-haiku-5-5' }, providers: { gw: { baseURL: 'http://127.0.0.1:9/v1', apiKey: '{env:FAKE_KEY}' } },
    });
    assert.equal(fs.readFileSync(system, 'utf8'), init.system_append);
    assert.equal(start.env.FAKE_KEY, ACP_TOKEN);
    assert.equal(start.env.FAKE_HOME, `${init.runtime.state_dir}\\home`);
    assert.ok(!start.env.FAKE_CONFIG.includes(ACP_TOKEN) && !start.argv.join(' ').includes(ACP_TOKEN), 'the token is in no argument and not in the configuration');
    assert.deepEqual(start.argv, ['acp']);
    assert.equal(start.env.HTTPS_PROXY, init.proxy.url);
    assert.equal(start.env.GIT_CONFIG_COUNT, '0');
    assert.equal(start.cwd, init.cwd);
    // The handshake as §5.3 says; the session with no ACP server (the recipe names the relay) and no system prompt.
    // (as the SDK parsed it on the agent's side: `terminal` absent reads as false)
    const { terminal, ...offered } = log.find((e) => e.ev === 'initialize').params.clientCapabilities;
    assert.equal(terminal, false, 'no terminal (W18, W25)');
    assert.deepEqual(offered, { fs: { readTextFile: true, writeTextFile: true }, auth: { terminal: true }, elicitation: { form: {} }, session: { notices: {}, compaction: {}, tokenUsage: {} } });
    assert.deepEqual([log.find((e) => e.ev === 'initialize').params.protocolVersion, log.find((e) => e.ev === 'initialize').params.clientInfo], [1, { name: 'secure-ade', version: '0.1.0' }]);
    assert.deepEqual(log.find((e) => e.ev === 'session_new').params, { cwd: init.cwd, mcpServers: [] });
    assert.deepEqual(log.filter((e) => e.ev === 'set_option').map((e) => [e.params.configId, e.params.value]), [['effort', 'high']], 'the model was the injected default; the effort is set');
    // The relay: a newer MCP revision refused, the client's revision taken, every app tool listed with its schema.
    const relay = log.find((e) => e.ev === 'relay');
    assert.equal(relay.discover.error.code, -32601);
    assert.deepEqual(relay.init.result, { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'secure-ade', version: '0.1.0' } });
    assert.deepEqual(relay.tools, ACP_TOOLS.map((t) => ({ name: t.id, description: t.description, inputSchema: t.input_schema })));
    // The agent's answers: one call each time (never the lasting option), the refusal, the fs results.
    assert.deepEqual(log.filter((e) => e.ev === 'permission').map((e) => [e.id, e.outcome.optionId]), [['c-read', 'once'], ['c-app', 'once'], ['c-shell', 'reject']]);
    assert.deepEqual(log.find((e) => e.ev === 'fs'), { ev: 'fs', wrote: {}, read: { content: 'two' } });
    assert.equal(fs.readFileSync(path.join(init.cwd, 'w.txt'), 'utf8'), 'written through fs\n');
    assert.deepEqual(log.find((e) => e.ev === 'app').app.result, { content: [{ type: 'text', text: 'memory for q1' }], isError: false });
    assert.deepEqual(log.filter((e) => e.ev === 'prompt').map((e) => e.text), ['FAKE_ACP:turn do the steps', `Secure ADE refused these tool calls, so they did not run:\n- shell: ${ACP_DENIED}\nContinue the task without them.`]);
    assert.deepEqual(log.filter((e) => e.ev === 'invalid'), [], 'every answer fits ACP\'s schema');
    assert.deepEqual(h.misfits, []);
    assert.ok(!h.stderr.includes(ACP_TOKEN));
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test('acp: own login: the relay and the system text through ACP, the session\'s models, commands as config options, calls that ran unasked, per-call usage', async () => {
  const dir = acpScratch();
  const h = startAcp();
  try {
    acpCore(h);
    const init = acpOwnInit(dir, { prompt: { id: 'm-1', text: 'FAKE_ACP:plain hi' } });
    h.send(init);
    await h.until('the first turn end', () => acpEvents(h).some((e) => e.kind === 'turn_end'));
    assert.deepEqual(h.messages[0], {
      type: 'ready', protocol: { major: 2, minor: 0 }, runtime: { id: 'fakeacp', version: '0.0.1', session_id: 'fake-session' },
      caps: { effort: { levels: ['low', 'medium', 'high'] }, system_append: 'native' },
      // MR.8: the model the session holds first (here the task's, set before ready), and the account: signed in, since the
      // agent says nothing of it and its session lists models (the core ends an own-login task that is not, MR.6).
      models: [{ id: 'fake/two', name: 'FAKE/TWO', efforts: ['low', 'medium', 'high'] }, { id: 'fake/one', name: 'FAKE/ONE', efforts: ['low', 'medium', 'high'] }],
      applied: { controls: 'ok' }, account: { signed_in: true }, isolation: { loads: ['sign_in', 'settings'] },
    });
    // Commands: the model and the effort as config options; the model's default effort; a control the entry does not
    // map; the context the agent last reported; ops this adapter has no form for.
    const commands = [
      { op: 'set_model', model: 'fake/one' }, { op: 'set_effort', effort: 'low' }, { op: 'set_effort', effort: null }, { op: 'set_fast', fast: true },
      { op: 'context' }, { op: 'set_workflows', workflows: { on: true, stop: [] } }, { op: 'stop_background', background_id: 'b1' }, { op: 'compact' },
    ];
    commands.forEach((c, i) => h.send({ type: 'command', id: `c-${i}`, ...c }));
    await h.until('every answer', () => acpReplies(h).length === commands.length);
    assert.deepEqual(acpReplies(h), [
      { id: 'c-0', ok: true }, { id: 'c-1', ok: true }, { id: 'c-2', ok: true }, { id: 'c-3', ok: false, error: 'this agent offers no fast for this choice' },
      { id: 'c-4', ok: true, data: { used: 300, size: 64000, percent: 0.5, model: 'fake/one' } },
      { id: 'c-5', ok: false, error: 'command.unknown' }, { id: 'c-6', ok: false, error: 'command.unknown' }, { id: 'c-7', ok: false, error: 'command.unknown' },
    ]);
    assert.deepEqual(acpEvents(h).filter((e) => e.kind === 'model'), [{ kind: 'model', model: 'fake/one' }], 'the switch the core asked for, said once');
    // A second turn: calls that ran unasked, a notice, a compaction, per-call usage (the prompt's total left out), and a
    // model the agent switched itself.
    h.send({ type: 'user_message', id: 'm-2', text: 'FAKE_ACP:observed look around', mode: 'queue' });
    await h.until('the second turn end', () => acpEvents(h).filter((e) => e.kind === 'turn_end').length === 2);
    const second = acpEvents(h).slice(acpEvents(h).findIndex((e) => e.kind === 'turn_end') + 1);
    // R2: the app tool the agent ran unasked went to the core through the relay: it is a `call`, not one that ran unasked.
    assert.deepEqual(second.filter((e) => ['call', 'call_observed', 'result'].includes(e.kind)).map((e) => [e.kind, e.call_id, e.tool ?? e.preview]), [
      ['call', 'c-rel', 'memory_search'], ['result', 'c-rel', 'memory for q2'],
      ['call_observed', 'c-obs', 'grep x'], ['result', 'c-obs', '{"matches":0}'], ['call_observed', 'c-done', 'Think'], ['result', 'c-done', `[diff ${path.join(init.cwd, 'w.txt')}]`],
    ]);
    assert.deepEqual(second.find((e) => e.kind === 'call_observed').hints, { kind: 'search', title: 'grep x' });
    assert.deepEqual(second.filter((e) => ['notice', 'compaction'].includes(e.kind)), [
      { kind: 'notice', text: 'Heads up: the agent says so' }, { kind: 'compaction', phase: 'start', reason: 'auto' }, { kind: 'compaction', phase: 'end', reason: 'auto' },
    ]);
    // An entry that says nothing of how its agent counts input: ACP's RFD, the cache inside the input (100 - 5 - 7).
    assert.deepEqual(second.filter((e) => e.kind === 'usage'), [{ kind: 'usage', response_id: 'u2', model: 'fake/one', tokens: { input: 88, output: 40, cache_read: 5, cache_write: 7, reasoning: 10 }, final: true }]);
    assert.equal(second.find((e) => e.kind === 'turn_end').reason, 'completed');
    await h.end();

    const log = acpAgentLog(dir);
    const relay = log.find((e) => e.ev === 'relay');
    assert.deepEqual(relay.tools.map((t) => t.name), ACP_TOOLS.map((t) => t.id), 'the relay, started from session/new\'s mcpServers');
    const sessionNew = log.find((e) => e.ev === 'session_new').params;
    assert.deepEqual(sessionNew.mcpServers.map((s) => [s.name, s.command, s.args, s.env.map((e) => e.name)]), [['ade', process.execPath, [RELAY_MAIN], ['ADE_RELAY_PIPE', 'ADE_RELAY_KEY']]]);
    assert.deepEqual(sessionNew.systemPrompt, { mode: 'append', content: [{ type: 'text', text: init.system_append }] });
    assert.equal(log.find((e) => e.ev === 'start').injected, null, 'no recipe: nothing injected');
    assert.deepEqual(log.filter((e) => e.ev === 'set_option').map((e) => [e.params.configId, e.params.value]), [['model', 'fake/two'], ['effort', 'medium'], ['model', 'fake/one'], ['effort', 'low'], ['effort', 'default']]);
    assert.deepEqual(log.filter((e) => e.ev === 'prompt').map((e) => e.text), ['FAKE_ACP:plain hi', 'FAKE_ACP:observed look around']);
    assert.deepEqual(log.filter((e) => e.ev === 'invalid'), []);
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test('acp: the doctor\'s probe in both modes, and an agent the user is not signed in to: models, the account, no prompt', async () => {
  const probe = (dir, init) => ({ ...init, mode: 'probe', task: { id: 'probe-acp' }, app_tools: [], system_append: '', prompt: { id: 'm-p', text: '' }, model: { id: '', reasoning: false, efforts: [], fast: false } });
  const cases = [
    { name: 'gateway', init: (d) => probe(d, acpInit(d)), said: { models: [], account: { signed_in: true, kind: 'api_key' }, session: true } },
    {
      name: 'own login, signed in (auth/status)', init: (d) => probe(d, acpOwnInit(d, { fake: { authStatus: 'authenticated' } })),
      said: { models: [{ id: 'fake/one', name: 'FAKE/ONE', efforts: ['low', 'medium', 'high'] }, { id: 'fake/two', name: 'FAKE/TWO', efforts: ['low', 'medium', 'high'] }], account: { signed_in: true }, session: true },
    },
    { name: 'own login, signed out (auth/status)', init: (d) => probe(d, acpOwnInit(d, { fake: { authStatus: 'unauthenticated' } })), said: { models: [], account: { signed_in: false }, session: false } },
    { name: 'own login, a session that needs a sign-in', init: (d) => probe(d, acpOwnInit(d, { fake: { authRequired: true } })), said: { models: [], account: { signed_in: false }, session: false } },
  ];
  for (const c of cases) {
    const dir = acpScratch();
    const h = startAcp();
    try {
      const init = c.init(dir);
      h.send(init);
      assert.equal(await h.exit(), 0, `${c.name}: ${h.stderr}`);
      assert.equal(h.messages.length, 1, c.name);
      const r = h.messages[0];
      assert.deepEqual([r.type, r.caps, r.models, r.account, r.isolation], ['ready', {}, c.said.models, c.said.account, { loads: init.runtime.isolation.loads }], c.name);
      assert.equal(r.runtime.session_id !== undefined, c.said.session, c.name);
      const log = acpAgentLog(dir);
      assert.ok(!log.some((e) => e.ev === 'prompt'), `${c.name}: no prompt`);
      assert.deepEqual(log.find((e) => e.ev === 'session_new')?.params.mcpServers ?? [], [], `${c.name}: no relay in a probe`);
      assert.ok(!log.some((e) => e.ev === 'set_option'), `${c.name}: nothing set`);
      assert.deepEqual(h.misfits, [], c.name);
    } finally {
      h.child.kill();
      removeScratch(dir);
    }
  }
});

test('acp: §2.3 restrictions: the recipe\'s refusals after the rule that asks, reported off; what cannot be applied, and a mode without a recipe, refuse the task before the agent starts', async () => {
  const dir = acpScratch();
  const h = startAcp();
  try {
    acpCore(h);
    h.send(acpInit(dir, { restrictions: { off: ['write', 'run_command'], contain: [] } }));
    await h.until('the turn end', () => acpEvents(h).some((e) => e.kind === 'turn_end'));
    assert.deepEqual(h.messages[0].caps.gate, { coverage: { write: 'off', run_command: 'off' } });
    await h.end();
    assert.deepEqual(acpAgentLog(dir).find((e) => e.ev === 'start').injected.permissions, [
      { action: '*', resource: '*', effect: 'ask' }, { action: 'write', resource: '*', effect: 'deny' }, { action: 'shell', resource: '*', effect: 'deny' },
    ], 'last match wins: the refusals come after the rule that asks');
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
  const refused = [
    ['a class with no refusal of the recipe\'s', (d) => acpInit(d, { restrictions: { off: ['write', 'web_fetch'], contain: [] } }), { code: 'host.restriction_failed', message: 'this agent cannot switch off web_fetch' }],
    ['a class to contain', (d) => acpInit(d, { restrictions: { off: [], contain: ['edit'] } }), { code: 'host.restriction_failed', message: 'this agent cannot switch off edit' }],
    ['gateway mode without a gateway recipe', (d) => {
      const i = acpInit(d);
      return { ...i, runtime: { ...i.runtime, mapping: { ...ACP_MAPPING, config: { ...ACP_RECIPE, modes: { own_login: {} } } } } };
    }, { code: 'host.bad_config', message: 'fakeacp has no gateway recipe' }],
    ['another major', (d) => ({ ...acpInit(d), protocol: { major: 3, minor: 0 } }), { code: 'host.protocol_major', message: 'this adapter speaks protocol 2, init names 3' }],
  ];
  for (const [name, init, fatal] of refused) {
    const d = acpScratch();
    const r = startAcp();
    try {
      r.send(init(d));
      assert.equal(await r.exit(), 1, name);
      assert.deepEqual(r.messages, [{ type: 'fatal', ...fatal }], name);
      assert.deepEqual(acpAgentLog(d), [], `${name}: the agent never started`);
    } finally {
      r.child.kill();
      removeScratch(d);
    }
  }
});

test('acp: an interrupt while a decision waits: session/cancel, the request withdrawn and answered cancelled, the turn interrupted; a second interrupt is harmless; a held message runs next', async () => {
  const dir = acpScratch();
  const h = startAcp();
  try {
    acpCore(h, { hold: (m) => m.kind === 'tool_call' && m.call_id === 'c-hold' });
    h.send(acpInit(dir, { prompt: { id: 'm-1', text: 'FAKE_ACP:hold write a file' } }));
    await h.until('the held decision', () => acpRequests(h, 'tool_call').length === 1);
    h.send({ type: 'user_message', id: 'm-2', text: 'FAKE_ACP:plain then this', mode: 'queue' });
    await new Promise((r) => setTimeout(r, 200));
    h.send({ type: 'command', id: 'c-1', op: 'interrupt' });
    h.send({ type: 'command', id: 'c-2', op: 'interrupt' });
    await h.until('both receipts and two turn ends', () => acpReplies(h).length === 2 && acpEvents(h).filter((e) => e.kind === 'turn_end').length === 2);
    const held = acpRequests(h, 'tool_call')[0];
    const cancelAt = h.messages.findIndex((m) => m.type === 'cancel' && m.id === held.id);
    const endAt = h.messages.findIndex((m) => m.type === 'event' && m.event.kind === 'turn_end');
    assert.ok(cancelAt >= 0 && cancelAt < endAt, 'the request is withdrawn before the turn ends');
    assert.deepEqual(acpReplies(h), [{ id: 'c-1', ok: true, data: { queued: 1, running: [] } }, { id: 'c-2', ok: true, data: { queued: 1, running: [] } }]);
    const ends = acpEvents(h).filter((e) => e.kind === 'turn_end');
    assert.deepEqual(ends.map((e) => [e.reason, e.detail ?? null]), [['interrupted', 'cancelled'], ['completed', null]]);
    await h.end();
    const log = acpAgentLog(dir);
    assert.equal(log.filter((e) => e.ev === 'cancel').length, 1, 'one session/cancel for two interrupts');
    assert.deepEqual(log.find((e) => e.ev === 'held_answer'), { ev: 'held_answer', r: 'cancelled', cancelled: true }, 'answered cancelled after session/cancel (ACP\'s rule)');
    assert.ok(!fs.existsSync(path.join(dir, 'wt', 'held.txt')), 'the held call never ran');
    assert.deepEqual(log.filter((e) => e.ev === 'prompt').map((e) => e.text), ['FAKE_ACP:hold write a file', 'FAKE_ACP:plain then this'], 'no continuation after an interrupt; the held message next');
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test('acp: §3.6 questions: forms as the card\'s questions, a form the card cannot show declined unasked, the question tool through the relay', async () => {
  const dir = acpScratch();
  const h = startAcp();
  const replies = [
    { answer: { answers: [{ id: 'color', labels: ['Green'] }, { id: 'parts', labels: ['Core', 'Window'] }] } },
    { answer: { answers: [{ id: 'scope', labels: ['Core'], notes: 'core first' }, { id: '1', labels: [], other: 'Neither' }] } },
    { declined: 'No one can answer questions in this stage; decide and state your assumption.' },
  ];
  try {
    acpCore(h, { question: () => replies[acpRequests(h, 'question').length - 1] });
    h.send(acpInit(dir, { prompt: { id: 'm-1', text: 'FAKE_ACP:form pick' } }));
    for (const [n, text] of [[2, 'FAKE_ACP:ask which'], [3, 'FAKE_ACP:ask again']]) {
      await h.until(`turn ${n - 1}`, () => acpEvents(h).filter((e) => e.kind === 'turn_end').length === n - 1);
      h.send({ type: 'user_message', id: `m-${n}`, text, mode: 'queue' });
    }
    await h.until('turn 3', () => acpEvents(h).filter((e) => e.kind === 'turn_end').length === 3);
    const asked = acpRequests(h, 'question').map((r) => ({ source: r.source, questions: r.questions }));
    const part = (label, description) => ({ label, description });
    assert.deepEqual(asked[0], {
      source: 'elicitation',
      questions: [
        { id: 'color', question: 'Which color?', header: 'Color', multi: false, options: [part('Red', ''), part('Green', 'the green one')] },
        { id: 'parts', question: 'Parts', header: 'Parts', multi: true, options: [part('Core', ''), part('Window', '')] },
      ],
    }, 'the optional free-text field is left out');
    assert.deepEqual(asked[1], {
      source: 'tool',
      questions: [
        { id: 'scope', question: 'Which part?', header: 'Part', multi: false, options: [part('Core', 'the core'), part('Window', 'the window')] },
        { id: '1', question: 'Which part?', header: 'Part', multi: false, options: [part('Core', 'the core'), part('Window', 'the window')] },
      ],
    }, 'two questions with the same text stay apart (F31)');
    assert.equal(asked.length, 3, 'the free-text form was not asked');
    await h.end();
    const log = acpAgentLog(dir);
    assert.deepEqual(log.find((e) => e.ev === 'forms'), { ev: 'forms', choices: { action: 'accept', content: { color: 'g', parts: ['core', 'ui'] } }, free: { action: 'decline' } });
    assert.deepEqual(log.filter((e) => e.ev === 'ask_result').map((e) => e.res.result), [
      { content: [{ type: 'text', text: 'User has answered your questions: "Which part?"="Core" (notes: core first), "Which part?"="Neither". You can now continue with the user\'s answers in mind.' }], isError: false },
      { content: [{ type: 'text', text: replies[2].declined }], isError: true },
    ]);
    assert.deepEqual(log.filter((e) => e.ev === 'invalid'), []);
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
});

test('acp: endings: a prompt that fails, a sign-in that ended, an agent that dies (its words scrubbed of the token), a stop while a decision waits', async () => {
  // A prompt the model service failed, then one that needs a sign-in: the turn ends `error` with the agent's words,
  // then `auth`.
  const dir = acpScratch();
  const h = startAcp();
  try {
    acpCore(h);
    h.send(acpInit(dir, { prompt: { id: 'm-1', text: 'FAKE_ACP:fail now' } }));
    await h.until('turn 1', () => acpEvents(h).some((e) => e.kind === 'turn_end'));
    h.send({ type: 'user_message', id: 'm-2', text: 'FAKE_ACP:signin now', mode: 'queue' });
    await h.until('turn 2', () => acpEvents(h).filter((e) => e.kind === 'turn_end').length === 2);
    const ev = acpEvents(h).filter((e) => ['error', 'turn_end'].includes(e.kind)).map((e) => (e.kind === 'error' ? [e.kind, e.code, e.message] : [e.kind, e.reason, e.is_error, e.errors]));
    assert.deepEqual(ev, [
      ['error', 'host.api_error', 'the model service failed: 500 overloaded'], ['turn_end', 'error', true, ['the model service failed: 500 overloaded']],
      ['turn_end', 'auth', true, ['Authentication required']],
    ]);
    await h.end();
    assert.deepEqual(h.misfits, []);
  } finally {
    h.child.kill();
    removeScratch(dir);
  }
  // An agent that dies at the start, and one that dies at its prompt: `fatal host.runtime_failed` with its words, the
  // token scrubbed there and in the adapter's log.
  for (const die of ['start', 'prompt']) {
    const d = acpScratch();
    const r = startAcp();
    try {
      r.send(acpInit(d, { fake: { die } }));
      assert.equal(await r.exit(), 1, die);
      const fatal = r.messages.find((m) => m.type === 'fatal');
      assert.equal(fatal.code, 'host.runtime_failed', die);
      assert.ok(fatal.message.includes('[task-token]') && !fatal.message.includes(ACP_TOKEN), `${die}: ${fatal.message}`);
      assert.ok(!r.stderr.includes(ACP_TOKEN), `${die}: the adapter's log`);
      assert.deepEqual(r.misfits, [], die);
    } finally {
      r.child.kill();
      removeScratch(d);
    }
  }
  // A stop while a decision waits: the adapter ends at once, quietly.
  const d = acpScratch();
  const s = startAcp();
  try {
    acpCore(s, { hold: () => true });
    s.send(acpInit(d, { prompt: { id: 'm-1', text: 'FAKE_ACP:hold' } }));
    await s.until('the held decision', () => acpRequests(s, 'tool_call').length === 1);
    s.send({ type: 'stop' });
    assert.equal(await s.exit(), 0);
    assert.ok(!s.messages.some((m) => m.type === 'fatal'));
    assert.ok(!fs.existsSync(path.join(d, 'wt', 'held.txt')));
  } finally {
    s.child.kill();
    removeScratch(d);
  }
});

test('acp: the adapter\'s own mappings: options.ts and client.ts, pure; every event the ledger makes fits the schema; the relay\'s routing', async () => {
  const o = await import('../adapters/acp/options.ts');
  const c = await import('../adapters/acp/client.ts');
  const m = await import('../adapters/acp/main.ts');
  const r = await import('../adapters/mcp-relay/main.ts');
  const dir = acpScratch();
  try {
    const init = acpInit(dir);
    const own = acpOwnInit(dir);
    // Options: by id or category; groups flattened; the model's value and back; levels the option offers.
    const opts = [
      { type: 'select', id: 'm', name: 'M', category: 'model', currentValue: 'gw/a', options: [{ value: 'gw/a', name: 'A' }, { value: 'gw/b', name: 'B' }] },
      { type: 'select', id: 'effort', name: 'E', category: 'thought_level', currentValue: 'default', options: [{ group: 'g', name: 'G', options: [{ value: 'low', name: 'Low' }, { value: 'default', name: 'D' }] }] },
      { type: 'boolean', id: 'b', name: 'B', currentValue: true },
    ];
    assert.equal(o.findOption(opts, { category: 'model' }).id, 'm');
    assert.equal(o.findOption(opts, { id: 'effort', category: 'model' }).id, 'effort', 'an id wins over a category');
    assert.deepEqual(o.optionValues(opts[1]), [{ value: 'low', name: 'Low' }, { value: 'default', name: 'D' }]);
    assert.deepEqual(o.optionValues(opts[2]), []);
    assert.equal(o.modelValue(ACP_MAPPING.models, 'gateway', 'x-1'), 'gw/x-1');
    assert.deepEqual([o.modelOf(ACP_MAPPING.models, 'gateway', 'gw/x-1'), o.modelOf(ACP_MAPPING.models, 'gateway', 'other/x'), o.modelOf(ACP_MAPPING.models, 'own_login', 'p/q')], ['x-1', 'other/x', 'p/q']);
    assert.deepEqual(o.effortLevels(ACP_MAPPING.controls, opts), ['low']);
    assert.deepEqual(o.controlSetting(ACP_MAPPING, opts, 'effort', { effort: null }), { control: 'effort', configId: 'effort', value: 'default' });
    assert.equal(o.controlSetting(ACP_MAPPING, opts, 'effort', { effort: 'high' }), undefined, 'a level the option does not offer');
    assert.deepEqual([o.modelChoice(ACP_MAPPING, 'gateway', opts, 'a'), o.modelChoice(ACP_MAPPING, 'gateway', opts, 'b'), o.modelChoice(ACP_MAPPING, 'gateway', opts, 'c'), o.modelChoice(ACP_MAPPING, 'gateway', [], 'a')], [
      { applied: 'ok' }, { applied: 'ok', set: { control: 'model', configId: 'm', value: 'gw/b' } }, { applied: 'rejected' }, { applied: 'unchecked' },
    ]);
    // The recipe's placeholders: whole values, inside strings and keys; an agent's own syntax left alone.
    assert.deepEqual(o.fill({ '{model}': ['{relay_argv}', 'k={model}', '{env:X}', '{nope}'], e: '{relay_env}' }, { model: 'm1', relay_argv: ['n', 'r'], relay_env: { A: '1' } }), { m1: [['n', 'r'], 'k=m1', '{env:X}', '{nope}'], e: { A: '1' } });
    assert.deepEqual(o.merge({ a: { b: [1], c: 1 } }, { a: { b: [2], c: 2, d: 3 } }), { a: { b: [1, 2], c: 2, d: 3 } });
    assert.deepEqual(o.restrictionPlan(ACP_RECIPE, { off: ['write', 'read'], contain: ['run_command'] }), { fragments: [ACP_RECIPE.off.write], levels: { write: 'off' }, failed: ['read', 'run_command'] });
    assert.deepEqual(o.injected(own, undefined, {}, []), { config: null, env: {} });
    const inj = o.injected(init, ACP_RECIPE, {}, []);
    assert.deepEqual(Object.keys(inj.env), ['FAKE_HOME', 'FAKE_KEY', 'FAKE_CONFIG']);
    assert.equal(inj.config.instructions, undefined, 'no system file: no system fragment');
    assert.equal(inj.config.mcp, undefined, 'no relay: no relay fragment');
    // Tokens: ACP's RFD counts the cache in the input; an entry may say its agent does not.
    const u = { totalTokens: 160, inputTokens: 112, outputTokens: 48, thoughtTokens: 8, cachedReadTokens: 5, cachedWriteTokens: 7 };
    assert.deepEqual(c.tokensOf(u, true), { input: 100, output: 48, cache_read: 5, cache_write: 7, reasoning: 8 });
    assert.deepEqual(c.tokensOf(u, false), { input: 112, output: 48, cache_read: 5, cache_write: 7, reasoning: 8 });
    assert.deepEqual(c.tokensOf({ totalTokens: 50, outputTokens: 20 }, true), { input: 30, output: 20 });
    // Turn ends, permissions, continuations, fs lines.
    assert.deepEqual(['end_turn', 'max_tokens', 'max_turn_requests', 'refusal', 'cancelled', 'later'].map(c.turnReason), ['completed', 'limit_tokens', 'limit_turns', 'refused', 'interrupted', 'other']);
    const all = [{ optionId: 'o', name: 'o', kind: 'allow_once' }, { optionId: 'a', name: 'a', kind: 'allow_always' }, { optionId: 'r', name: 'r', kind: 'reject_once' }];
    const always = [{ optionId: 'a', name: 'a', kind: 'allow_always' }, { optionId: 'ra', name: 'ra', kind: 'reject_always' }];
    assert.deepEqual([c.permissionAnswer(all, 'allow'), c.permissionAnswer(all, 'deny'), c.permissionAnswer(all.slice(1), 'allow'), c.permissionAnswer(always, 'allow'), c.permissionAnswer(always, 'deny')], [
      { response: { outcome: { outcome: 'selected', optionId: 'o' } }, declined: false }, { response: { outcome: { outcome: 'selected', optionId: 'r' } }, declined: false },
      { response: { outcome: { outcome: 'selected', optionId: 'r' } }, declined: true }, { response: { outcome: { outcome: 'cancelled' } }, declined: true },
      { response: { outcome: { outcome: 'cancelled' } }, declined: false },
    ], 'never a lasting option (D7)');
    assert.equal(c.denialText([{ tool: 'a', message: 'x' }, { tool: 'b', message: 'y' }]), 'Secure ADE refused these tool calls, so they did not run:\n- a: x\n- b: y\nContinue the task without them.');
    assert.deepEqual([c.sliceLines('1\n2\n3', 2, 1), c.sliceLines('1\n2\n3', null, 2), c.sliceLines('1\n2', null, null)], ['2', '1\n2', '1\n2']);
    // Forms: what the card cannot show.
    const enumOf = (n) => ({ type: 'string', enum: Array.from({ length: n }, (_, i) => `v${i}`) });
    assert.equal(c.formQuestions('m', { type: 'object', properties: { a: enumOf(1) } }), null, 'one choice');
    assert.equal(c.formQuestions('m', { type: 'object', properties: { a: enumOf(5) } }), null, 'five choices');
    assert.equal(c.formQuestions('m', { type: 'object', properties: Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((k) => [k, enumOf(2)])) }), null, 'five questions');
    assert.equal(c.formQuestions('m', { type: 'object', properties: { n: { type: 'number' } } }), null, 'nothing to ask');
    assert.equal(c.formQuestions('m', { type: 'object', required: ['ok'], properties: { a: enumOf(2), ok: { type: 'boolean' } } }), null, 'a required yes/no');
    const f = c.formQuestions('Pick', { type: 'object', required: ['a'], properties: { a: enumOf(2), b: enumOf(3) } });
    assert.deepEqual(f.questions.map((q) => [q.id, q.question, q.options.length]), [['a', 'Pick', 2], ['b', 'Pick', 3]]);
    assert.equal(c.formContent(f.fields, ['a'], { answers: [{ id: 'b', labels: ['v1'] }] }), null, 'a required field without a choice');
    assert.deepEqual(c.formContent(f.fields, ['a'], { answers: [{ id: 'a', labels: ['v1'], other: 'mine' }] }), { a: 'v1' });
    // The ledger: every event it makes fits the schema; a call's `call` goes out once, before its request.
    const L = new c.Ledger(true);
    const updates = [
      { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'a' } }, { sessionUpdate: 'agent_message_chunk', content: { type: 'image', data: '', mimeType: 'image/png' } },
      { sessionUpdate: 'agent_message_chunk', messageId: 'x', content: { type: 'text', text: 'b' } },
      { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'T', status: 'pending', locations: [{ path: path.join(dir, 'p.txt') }] },
      { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', content: [{ type: 'terminal', terminalId: 'k' }] },
      { sessionUpdate: 'plan', entries: [{ content: 'p', priority: 'low', status: 'pending' }] },
      { sessionUpdate: 'usage_update', used: 1, size: 0 }, { sessionUpdate: 'usage_update', used: 5, size: 10, cumulativeUsage: { totalTokens: 9, inputTokens: 6, outputTokens: 3 } },
      { sessionUpdate: 'token_usage', usage: { totalTokens: 9 } }, { sessionUpdate: 'available_commands_update', availableCommands: [] },
    ];
    const events = updates.flatMap((x) => L.update(x));
    assert.deepEqual(events.map((e) => e.kind), ['text_delta', 'text', 'text_delta', 'text', 'call_observed', 'result', 'plan', 'context', 'usage_total', 'usage']);
    assert.deepEqual(events.slice(0, 4).map((e) => e.message_id), ['m1', 'm1', 'x', 'x'], 'a new message id ends the message before it');
    assert.deepEqual(events.find((e) => e.kind === 'usage_total'), { kind: 'usage_total', tokens: { input: 6, output: 3 } });
    const fsA = L.fsCall(path.join(dir, 'P.TXT'));
    assert.deepEqual(fsA, { call_id: 'fs-1', events: [] }, 'an ended call takes no fs call');
    L.update({ sessionUpdate: 'tool_call', toolCallId: 't2', title: 'T2', kind: 'edit', status: 'pending', locations: [{ path: path.join(dir, 'q.txt') }] });
    assert.deepEqual(L.update({ sessionUpdate: 'tool_call_update', toolCallId: 't2', status: 'in_progress' }), [], 'running is not yet unasked: OpenCode asks after it');
    const fsB = L.fsCall(path.join(dir, 'Q.TXT'));
    assert.deepEqual([fsB.call_id, fsB.events.map((e) => e.kind)], ['t2', ['call']], 'the call on that path, case aside (Windows)');
    assert.deepEqual(L.gate({ toolCallId: 't2', name: 'write' }).events, [], 'its call already went out');
    // R2: the relay and the agent's updates come on two pipes. A call of an app tool the relay sees before the agent reports
    // it is a request all the same: its `call` goes out as the agent reports it, and its end sends only its result. The
    // relay's call is claimed once: the next call of that tool, which the relay never saw, ran unasked.
    const R = new c.Ledger(true);
    assert.deepEqual(R.relayed('memory_search', { query: 'q' }), []);
    assert.deepEqual(R.update({ sessionUpdate: 'tool_call', toolCallId: 'r1', title: 'memory_search', kind: 'other', status: 'pending', rawInput: { query: 'q' } }).map((e) => [e.kind, e.call_id]), [['call', 'r1']]);
    assert.deepEqual(R.update({ sessionUpdate: 'tool_call_update', toolCallId: 'r1', status: 'completed' }).map((e) => e.kind), ['result']);
    R.update({ sessionUpdate: 'tool_call', toolCallId: 'r2', title: 'memory_search', kind: 'other', status: 'pending', rawInput: { query: 'q' } });
    assert.deepEqual(R.update({ sessionUpdate: 'tool_call_update', toolCallId: 'r2', status: 'completed' }).map((e) => e.kind), ['call_observed', 'result']);
    for (const e of [...events, ...fsB.events, { kind: 'turn_end', reason: 'completed', is_error: false, background_live: 0 }]) assert.equal(eventFits(e), null, JSON.stringify(e));
    // The pure parts of main.ts.
    assert.deepEqual(m.agentLaunch(init), { command: process.execPath, args: [init.runtime.exe, 'acp'], cwd: init.cwd });
    assert.deepEqual(m.agentLaunch({ ...init, runtime: { ...init.runtime, runner: undefined, exe: 'C:\\x\\agent.exe' } }), { command: 'C:\\x\\agent.exe', args: ['acp'], cwd: init.cwd });
    assert.deepEqual(m.secrets(init), [ACP_TOKEN]);
    assert.deepEqual(m.secrets({ ...own, proxy: { url: 'http://127.0.0.1:9', no_proxy: [] } }), []);
    assert.equal(m.firstPrompt('hi', 'SYS'), '[Secure ADE: instructions for this task]\nSYS\n[End of the instructions. The user\'s message follows.]\n\nhi');
    assert.deepEqual(m.sessionCaps({}, { models: ACP_MAPPING.models }, [], 'gateway', false), { model_switch: 'none', system_append: 'first_message' });
    assert.deepEqual(m.addTokens({ input: 1, output: 2, reasoning: 1 }, { input: 1, output: 1, cache_read: 3 }), { input: 2, output: 3, cache_read: 3, reasoning: 1 });
    assert.deepEqual(m.relayServer({ name: 'ade', command: 'n', args: ['r'], env: { A: '1' } }), { name: 'ade', command: 'n', args: ['r'], env: [{ name: 'A', value: '1' }] });
    const env = m.agentEnv(init, { FAKE_CONFIG: '{}' }, { PATH: 'P', SECRET: 's', USERPROFILE: 'U' });
    assert.deepEqual([env.PATH, env.SECRET, env.USERPROFILE, env.FAKE_CONFIG, env.GIT_TERMINAL_PROMPT, env.NO_PROXY], ['P', undefined, 'U', '{}', '0', '127.0.0.1,localhost']);
    // MR.8: on the agent's own sign-in, everything the core passed the adapter reaches the agent (its own list and the
    // entry's env_pass: where the user moved the agent's own folders); in gateway mode none of that does.
    const ownEnv = m.agentEnv(own, {}, { PATH: 'P', XDG_CONFIG_HOME: 'C:\\me\\cfg', USERPROFILE: 'U' });
    assert.deepEqual([ownEnv.PATH, ownEnv.XDG_CONFIG_HOME, ownEnv.USERPROFILE], ['P', 'C:\\me\\cfg', 'U']);
    assert.equal(m.agentEnv(init, {}, { PATH: 'P', XDG_CONFIG_HOME: 'C:\\me\\cfg' }).XDG_CONFIG_HOME, undefined);
    // A prompt's cost: the growth of the agent's running cost during it, in its currency; none without a report, or across
    // a change of currency; never below nothing.
    const usd = (amount) => ({ amount, currency: 'USD' });
    assert.deepEqual([m.promptCost(null, null), m.promptCost(null, usd(0.3)), m.promptCost(usd(0.1), usd(0.35)), m.promptCost(usd(0.5), usd(0.4)), m.promptCost({ amount: 1, currency: 'EUR' }, usd(2))], [
      undefined, { amount: 0.3, currency: 'USD', estimate: true }, { amount: 0.25, currency: 'USD', estimate: true }, { amount: 0, currency: 'USD', estimate: true }, undefined,
    ]);
    // The relay routes: initialize and ping here, the tools to the adapter, a cancel passed on, the rest refused.
    assert.deepEqual(r.route({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }), { answer: { jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'secure-ade', version: '0.1.0' } } } });
    assert.equal(r.initializeResult({ protocolVersion: '2099-01-01' }).protocolVersion, r.MCP_VERSIONS[0]);
    assert.deepEqual([r.route({ id: 2, method: 'tools/call' }), r.route({ method: 'notifications/cancelled' }), r.route({ method: 'notifications/initialized' })], [{ forward: true }, { forward: true }, null]);
    assert.deepEqual(r.route({ id: 3, method: 'resources/list' }), { answer: { jsonrpc: '2.0', id: 3, error: { code: -32601, message: 'Method not found: resources/list' } } });
  } finally {
    removeScratch(dir);
  }
});

test('acp: the entries (crates/ade-core/runtimes/{opencode,gemini,codex,goose}.json) against §4.2\'s field rules and the adapter\'s constants, the ACP catalogue\'s form, OpenCode\'s tool map', async () => {
  const o = await import('../adapters/acp/options.ts');
  const m = await import('../adapters/acp/main.ts');
  const read = (f) => JSON.parse(fs.readFileSync(path.join(ACP_RUNTIMES, f), 'utf8'));
  const acpMap = JSON.parse(fs.readFileSync(path.join(ade, 'crates', 'ade-core', 'runtimes', 'tools', 'acp.json'), 'utf8'));
  const map = read(path.join('tools', 'acp-opencode.json'));
  const classes = ['read', 'write', 'edit', 'run_command', 'search', 'list', 'web_fetch', 'web_search', 'spawn_agent', 'ask_user', 'plan', 'workflow', 'skill', 'app_tool', 'internal', 'other'];
  for (const id of ['opencode', 'gemini', 'codex', 'goose']) {
    const e = read(`${id}.json`);
    assert.equal(e.schema, 1, id);
    assert.equal(e.id, id);
    assert.match(e.id, /^[a-z0-9-]{1,40}$/);
    assert.equal(e.protocol, 'acp', id);
    assert.equal(e.adapter, undefined, `${id}: an acp entry has no adapter (§4.2)`);
    assert.ok(e.name_key && e.glyph?.text && Number.isInteger(e.glyph.hue), id);
    for (const d of e.agent.detect) assert.equal(['path', 'pointer', 'npm', 'npm_bin', 'on_path'].filter((k) => k in d).length, 1, `${id}: one rule kind`);
    assert.ok(e.agent.version.scheme === 'semver' || e.agent.version.scheme === 'opaque', id);
    assert.equal(e.agent.compat.acp_protocol, m.ACP_VERSION, id);
    assert.ok(Array.isArray(e.agent.launch.args), id);
    for (const meth of [...e.agent.install, ...(e.agent.login ? [e.agent.login] : [])]) assert.ok(meth.link || (meth.shell && meth.command.trim()) || Array.isArray(meth.args), `${id}: ${JSON.stringify(meth)}`);
    for (const meth of e.agent.install.filter((x) => x.command)) assert.ok(!/\bnpm\b/.test(meth.command) || meth.shell === 'cmd', `${id}: npm through cmd (W27)`);
    // The install sheet names who publishes each method (its own, else the entry's first, as runtimes.rs `plan_method`
    // reads it), and the version of what it needs (check:runtime: Goose's link had no publisher, OpenCode's and Codex's
    // Node no version).
    for (const meth of e.agent.install) {
      assert.ok((meth.publisher ?? e.agent.install.find((x) => x.publisher)?.publisher)?.trim(), `${id}: ${meth.id} names its publisher`);
      for (const n of meth.needs ?? []) assert.match(n, /^[a-z]+>=\S/, `${id}: ${meth.id} needs ${n}: which version`);
    }
    assert.ok(e.auth.modes.length && e.auth.prefer.every((x) => e.auth.modes.includes(x)), id);
    if (e.auth.modes.includes('gateway')) assert.deepEqual(e.auth.gateway.formats, ['anthropic'], `${id}: a format the gateway serves`);
    assert.deepEqual(Object.keys(e.isolation).sort(), [...e.auth.modes].sort(), id);
    const caps = e.capabilities;
    for (const k of ['gate', 'settle', 'questions', 'interrupt', 'usage', 'app_tools']) assert.ok(caps[k] !== undefined, `${id}: ${k}`);
    assert.ok(caps.gate.phases.includes('ask') || caps.gate.pre_can_wait, `${id}: a card can be shown (§4.2)`);
    assert.deepEqual([caps.settle.kind, caps.interrupt, caps.busy_message], ['none', 'cancel', 'queue'], id);
    for (const c of [...Object.keys(caps.gate.coverage).filter((k) => k !== '*'), ...caps.gate.switch_off, ...caps.gate.contain]) assert.ok(classes.includes(c), `${id}: class ${c}`);
    // The adapter can apply what the entry declares: every class to switch off or contain has the recipe's refusal.
    for (const c of caps.gate.switch_off) assert.ok(e.config?.off?.[c] !== undefined, `${id}: switch_off ${c} has a refusal`);
    for (const c of caps.gate.contain) assert.ok(e.config?.contain?.[c] !== undefined, `${id}: contain ${c} has a refusal`);
    // A tested version only from a kit report (D22): OpenCode 2.6.7's, in both its modes (MR.8).
    assert.deepEqual(e.agent.compat.tested.map((x) => x.version), id === 'opencode' ? ['2.6.7'] : [], id);
    assert.ok(e.tools === 'acp' || e.tools === map.id, id);
    // The recipe uses only the adapter's placeholders.
    const words = JSON.stringify(e.config ?? {}).match(/\{[a-z_]+\}/g) ?? [];
    for (const w of words) assert.ok(o.PLACEHOLDERS.includes(w.slice(1, -1)), `${id}: placeholder ${w}`);
  }
  // turn_end.reasons (the backstop, docs/runtime-spec.md §2.1 `turn_end`): what the generic adapter cannot say is declared
  // as data, by every acp entry and the catalogue's template: a turn whose context no request fits ends as the agent's
  // failed prompt (ACP has no stop reason for it), and the agent's retries reach the core as no event (ACP has no update
  // for them).
  const c = await import('../adapters/acp/client.ts');
  const reachable = new Set([...Object.values(c.STOP_REASONS), 'auth', 'error', 'other']);
  assert.ok(!reachable.has('limit_context'));
  for (const [id, caps] of [...['opencode', 'gemini', 'codex', 'goose'].map((x) => [x, read(`${x}.json`).capabilities]), ['template', read('acp-registry.json').template.capabilities]]) {
    assert.equal(caps.turn_end.instead.limit_context, 'error', id);
    assert.equal(caps.turn_end.retries, 'none', id);
    // What an ending is reported as instead is one the adapter can say.
    for (const [r, as] of Object.entries(caps.turn_end.instead)) assert.ok(reachable.has(as), `${id}: ${r} as ${as}`);
  }
  // OpenCode: what MR.0 measured (E10) and the real runs recorded (MR.8).
  const oc = read('opencode.json');
  assert.deepEqual(oc.auth.modes, ['gateway', 'own_login']);
  assert.equal(oc.config.env, 'OPENCODE_CONFIG_CONTENT');
  assert.deepEqual(oc.config.ask_all.permissions.at(-1), { action: '*', resource: '*', effect: 'ask' });
  assert.ok(oc.config.modes.gateway.key_env && JSON.stringify(oc.config.modes.gateway.config).includes(`{env:${oc.config.modes.gateway.key_env}}`), 'the configuration names the token\'s variable, never the token');
  assert.equal(oc.tools, 'acp-opencode');
  assert.deepEqual(oc.capabilities.app_tools.via, 'mcp_relay');
  // What the real runs on 2.6.7 measured: its effort taken only before the first prompt, its input counted without the
  // cache, OpenCode's `edit` rule taking both `write` and `edit` off (its `write` action takes nothing), web off taking
  // Code Mode (`execute`, whose scripts can fetch) with it, and gateway mode keeping the repository's configuration, the
  // user's folders and OpenCode's own free models out.
  assert.equal(oc.controls.effort.start_only, true);
  assert.equal(oc.config.usage.input, 'without_cache');
  const denied = (c) => oc.config.off[c].permissions.map((r) => [r.action, r.effect]);
  assert.deepEqual([denied('write'), denied('edit'), denied('run_command'), denied('web_fetch'), denied('web_search')], [
    [['edit', 'deny']], [['edit', 'deny']], [['shell', 'deny']], [['webfetch', 'deny'], ['execute', 'deny']], [['websearch', 'deny']],
  ]);
  const gw = oc.config.modes.gateway.env;
  assert.deepEqual([gw.OPENCODE_DISABLE_PROJECT_CONFIG, gw.OPENCODE_DISABLE_FREE_MODELS], ['1', '1']);
  for (const k of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME']) assert.ok(gw[k].startsWith('{state_dir}'), k);
  assert.deepEqual(oc.isolation.gateway.loads, []);
  assert.equal(oc.config.relay.mcp.servers[m.APP_SERVER].codemode, false, 'the app tools as tools of their own, not through Code Mode');
  // The tool map: extends acp, a rule for each tool OpenCode 2.6.7 offers with exactly the keys it declares (as the
  // real run recorded them, and MR.0's E10), the app tools by the relay's names.
  const OPENCODE_TOOLS = {
    read: ['path', 'offset', 'limit'], write: ['path', 'content'], edit: ['path', 'oldString', 'newString', 'replaceAll'], glob: ['pattern', 'path', 'hidden', 'limit'],
    // `cwd`: the folder the command starts in, which OpenCode adds to every shell call it reports (not a key the model
    // sends): a facet the policy holds to the task's folder (policy.rs `command_call`).
    grep: ['pattern', 'path', 'include', 'literal', 'caseSensitive', 'limit'], shell: ['command', 'timeout', 'background', 'cwd'], webfetch: ['url', 'format', 'timeout'],
    websearch: ['query'], question: ['questions'], skill: ['id'], subagent: ['agent', 'description', 'prompt', 'model', 'sessionID'], execute: ['code'],
    // C7: with web off OpenCode offers tools of its own (MR.8 recorded 12): its model list is bookkeeping, its MCP
    // resources and events are reads; its session and worktree tools start or move work, so they have no rule and ask.
    opencode_models: ['query', 'provider', 'type', 'all', 'limit', 'offset'], opencode_list_mcp_resources: ['server'], opencode_list_mcp_events: ['server'],
    opencode_read_mcp_resource: ['server', 'uri'],
  };
  for (const [tool, keys] of Object.entries(OPENCODE_TOOLS)) assert.deepEqual(map.rules.find((x) => x.match.tool === tool)?.keys, keys, tool);
  assert.equal(map.rules.find((x) => x.match.tool === 'shell').facets.cwd, '/input/cwd');
  assert.deepEqual(map.rules.filter((x) => x.match.tool.startsWith('opencode_')).map((x) => [x.match.tool, x.class]), [
    ['opencode_models', 'internal'], ['opencode_list_mcp_resources', 'read'], ['opencode_list_mcp_events', 'read'], ['opencode_read_mcp_resource', 'read'],
  ]);
  // `shell`'s working folder is a folder the shell rule does not read: an escape, so a person decides a call that has it.
  assert.deepEqual(map.rules.find((x) => x.match.tool === 'shell').escapes, ['workdir']);
  assert.equal(map.schema, 1);
  assert.equal(map.extends, acpMap.id);
  for (const rule of map.rules) {
    assert.ok(classes.includes(rule.class), rule.class);
    assert.ok(rule.match.tool, 'rules by tool name');
    assert.ok(rule.keys === null || Array.isArray(rule.keys), rule.match.tool);
  }
  // R2: the app's tools are no map's: the core classes them by the entry's naming (`app_tools.name`) before any rule, as
  // it does for every ACP agent, so the map copies none of them.
  assert.equal(oc.capabilities.app_tools.name, 'ade_{id}');
  assert.deepEqual(map.rules.filter((x) => x.class === 'app_tool' || x.match.tool.startsWith('ade_')).map((x) => x.match.tool), [], 'no rule for the app tools');
  assert.ok(!acpMap.rules.some((x) => x.class === 'app_tool'), 'nor in the generic map');
  // The ACP catalogue: its form, as the core reads it (§4.1, runtimes.rs `catalogue`): an agent a built-in entry stands
  // for names that entry; any other has a distribution; the template is an acp entry's on the generic map.
  const reg = read('acp-registry.json');
  assert.equal(reg.schema, 1);
  assert.ok(reg.source.startsWith('https://'));
  assert.deepEqual([reg.template.tools, reg.template.agent.compat.acp_protocol], ['acp', m.ACP_VERSION]);
  for (const a of reg.agents) {
    assert.match(a.id, /^[a-z0-9-]{1,40}$/);
    assert.ok(a.name && a.website?.startsWith('https://'), a.id);
    if (a.entry) {
      assert.ok(fs.existsSync(path.join(ACP_RUNTIMES, `${a.entry}.json`)), `${a.id}: the built-in entry ${a.entry}`);
      continue;
    }
    const kinds = Object.keys(a.distribution);
    assert.ok(kinds.length && kinds.every((k) => ['npx', 'uvx', 'binary'].includes(k)), a.id);
    for (const k of ['npx', 'uvx']) if (a.distribution[k]) assert.ok(a.distribution[k].package && Array.isArray(a.distribution[k].args), `${a.id} ${k}`);
  }
});

test('a tested line comes from a kit report (runtime-spec §9.3, D22, R18): every built-in entry names the kit\'s date and the classes it measured, never the declaration\'s `*`', () => {
  const ids = fs.readdirSync(ACP_RUNTIMES).filter((f) => f.endsWith('.json') && f !== 'acp-registry.json').map((f) => f.replace(/\.json$/, ''));
  assert.ok(['claude-code', 'pi', 'opencode'].every((id) => ids.includes(id)), String(ids));
  // The levels the kit measures (tests/conformance/run.mjs LEVEL_ORDER).
  const MEASURED = ['observe', 'ask', 'pre'];
  let lines = 0;
  for (const id of ids) {
    const e = JSON.parse(fs.readFileSync(path.join(ACP_RUNTIMES, `${id}.json`), 'utf8'));
    for (const t of e.agent.compat.tested) {
      lines += 1;
      assert.match(t.kit ?? '', /^\d{4}-\d{2}-\d{2}$/, `${id} ${t.version}: the date of the kit report it comes from`);
      const classes = Object.keys(t.coverage ?? {});
      assert.ok(classes.length > 0 && !classes.includes('*'), `${id} ${t.version}: the classes the kit measured, not the declaration's *`);
      for (const [c, level] of Object.entries(t.coverage)) assert.ok(MEASURED.includes(level), `${id} ${t.version} ${c}: ${level}`);
      assert.ok(Object.hasOwn(t, 'app_tool_max_s'), `${id} ${t.version}: the app tool limit the kit measured (null: none seen)`);
    }
  }
  assert.ok(lines >= 3, `${lines} tested line(s)`);
});

// C9, test hygiene: every script that builds the core does so on one job and offline (the machine's rule), and none
// removes a folder with Windows PowerShell's Remove-Item, which stops at its path limit: Claude Code's cache names its
// folders after the working folder, so a suite run twice in one scratch folder could not clean up after the first run.
test('the e2e scripts and the kit build with -j 1 --offline and clean up past the path limit', () => {
  const scripts = [
    ...fs.readdirSync(path.join(ade, 'tests')).filter((f) => /^e2e-.*\.ps1$/.test(f)).map((f) => path.join(ade, 'tests', f)),
    path.join(ade, 'tests', 'conformance', 'run-all.ps1'),
  ];
  assert.ok(scripts.length >= 10, `${scripts.length} scripts`);
  for (const f of scripts) {
    const text = fs.readFileSync(f, 'utf8');
    const builds = text.split('\n').filter((l) => /\bcargo build\b/.test(l) && !l.trim().startsWith('#'));
    assert.ok(builds.length >= 1, `${path.basename(f)} builds the core`);
    for (const l of builds) assert.ok(/ -j 1 /.test(l) && / --offline /.test(l), `${path.basename(f)}: ${l.trim()}`);
    const removes = text.split('\n').filter((l) => /Remove-Item\b.*-Recurse/.test(l) && !l.trim().startsWith('#'));
    assert.deepEqual(removes, [], path.basename(f));
  }
});
