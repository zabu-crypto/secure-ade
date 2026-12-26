#!/usr/bin/env node
// Probe of the runtimes the runtime step drives (docs/runtime-spec.md §12.2, MR.0). Each runtime
// runs against a local fake model with a random test key; the probe settles the open facts of
// §0.5 that need a running runtime, and records the tools and input schemas each runtime sends
// the model (the keys of Appendix C's tool maps). Nothing is installed, no real key is read or
// used, and no request leaves the machine: the fake model and a recording proxy on 127.0.0.1 are
// the only peers, every runtime gets scratch state folders under --out, and every process the
// probe starts is stopped before it exits.
//
//   node tests/probe-runtimes.mjs --out <empty scratch folder> [--only <part or part.scenario>,...]
//        [--claude <claude.exe>] [--sdk <node_modules folder that holds the Agent SDK>]
//        [--pi <the pi package folder>] [--pi-launcher <pi.cmd>] [--opencode <opencode.exe>]
//   node tests/probe-runtimes.mjs --selftest
//
// Parts, their scenarios, and the open facts they settle:
//   cc       cc.e1 (E1: the SDK without its optional binary, pointed at a claude.exe), cc.e2 (E2:
//            probe mode), cc.e16 (E16: managed settings refuse the session), cc.tools (Claude
//            Code's tools)
//   pi       pi.main (E4, E19, pi's doctor probe, pi's tools), pi.throw (E4), pi.paths (E7),
//            pi.settle (E8), pi.thinking (E6), pi.held (E15), pi.proxy (E9), pi.cli (E5, E17);
//            MR.3, pi over host protocol v2 through adapters/pi/main.ts, the probe playing the
//            core's side: pi.v2 (one turn: a call allowed and one denied, an app tool, text, usage,
//            a settle that continues once, turn_end; pi-ai's stop reasons), pi.v2interrupt (an
//            interrupt while a decision waits, then the next message), pi.v2probe (the doctor's
//            probe)
//   oc       oc.basic (E10: the ask rule, fs, MCP names, usage, OpenCode's tools), oc.defaults,
//            oc.deny (E10: deny rules), oc.precedence (E10: configuration sources), oc.slow (E18),
//            oc.proxy (E9)
//   console  console (E14: the install console is an interactive terminal)
//   winget   winget (E13: what this machine has)
// A part whose runtime was not given is reported "not run". Results: <out>/report.json and
// <out>/tools-<runtime>.json; docs/runtime-notes.md records what they settled.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SELF), '..');

/** Time limits and sizes of the probe. */
export const LIMITS = {
  /** A runtime's start, up to the answer to its handshake. */
  startMs: 90_000,
  /** One scripted turn, before the probe gives up on it. */
  turnMs: 240_000,
  /** How long the probe holds a gate decision, to see that the call waits for it. */
  gateHoldMs: 3_000,
  /** After a probe-mode handshake: how long the probe watches for a model request. */
  idleWatchMs: 5_000,
  /** When the probe interrupts a turn whose answer the fake model is holding. */
  interruptAfterMs: 1_500,
  /** How long the fake model holds an answer that an interrupt cuts short. */
  heldAnswerMs: 12_000,
  /** The background command E1 starts and then stops. */
  backgroundSleepS: 60,
  /** How long the MCP stub holds its slow call (the kit's app_tool.slow, §9.2). */
  slowToolS: 75,
  /** The MCP execution limit E18 sets when OpenCode's own cuts the slow call short. */
  raisedToolMs: 150_000,
  /** How long the probe waits for a runtime to reach the recording proxy (E9). */
  proxyWaitMs: 30_000,
  /** How long the probe waits for the install consoles' results (E14). */
  consoleMs: 60_000,
  /** How long a runtime may take to exit after its input closes. */
  exitMs: 20_000,
  /** Characters kept of a text in the records. */
  textChars: 400,
  /** Characters kept of a tool's description in the tool records, and of a tool result. */
  descriptionChars: 1500,
  resultChars: 1500,
  /** The host's PreToolUse hook timeout and turn cap (adapters/claude-code/main.ts `run`). */
  hookTimeoutS: 120,
  maxTurns: 40,
};

/** The names §5.2 gives the pi bridge: the gateway provider, the dialogs' titles, the app tools' prefix.
 *  The bridge gets them in its settings file (it runs in pi's process, not this one). */
export const BRIDGE_NAMES = { provider: 'ade', providerName: 'Secure ADE probe', gate: 'ade/gate@2', app: 'ade/app@2', settle: 'ade/settle@2',
  settleType: 'ade.settle', toolPrefix: 'ade_' };

/** The variables a runtime inherits from the probe: the agent host's list (adapters/claude-code/main.ts). */
export const PASS_ENV = [
  'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'PATH', 'TEMP', 'TMP', 'USERPROFILE',
  'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)',
  'ProgramW6432', 'CommonProgramFiles', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'USERNAME',
  'CLAUDE_CODE_GIT_BASH_PATH',
];
export const NO_PROXY = '127.0.0.1,localhost';
/** The app's MCP server name (Claude Code calls its tools mcp__ade__<id>), and the user name of the
 *  core's proxy credentials (lib.rs: http://ade:<token>@...). */
export const APP_SERVER = 'ade';
export const PROXY_USER = 'ade';
/** A host name no resolver knows, for the proxy probe (E9): reached only through the proxy. */
export const UNREACHABLE_HOST = 'ade-probe.invalid';

/** The model names the fake model answers for. */
export const MODELS = { claude: 'claude-opus-5-5', claudeSwitch: 'claude-sonnet-5-5', opencode: 'probe-model' };
/** pi's thinking levels (W10), each tried on each model of PI_MODELS (E6). */
export const PI_THINKING = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const PI_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
/** The models the bridge registers for the provider `ade` (W16): thinking by budget, by a level
 *  map, and adaptive with effort (pi's anthropic-messages compat, models-configuration.md). */
export const PI_MODELS = [
  { id: 'probe-budget', name: 'Probe budget', reasoning: true, input: ['text'], cost: PI_COST, contextWindow: 200_000, maxTokens: 32_000 },
  { id: 'probe-mapped', name: 'Probe mapped', reasoning: true, input: ['text'], cost: PI_COST, contextWindow: 200_000, maxTokens: 32_000,
    thinkingLevelMap: { minimal: 'low', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' } },
  { id: 'probe-adaptive', name: 'Probe adaptive', reasoning: true, input: ['text'], cost: PI_COST, contextWindow: 200_000, maxTokens: 32_000,
    thinkingLevelMap: { xhigh: 'xhigh', max: 'max' }, compat: { forceAdaptiveThinking: true } },
];
/** pi's tools in the probe (§5.2's `-t` list) and the app tool the bridge registers. */
export const PI_BUILTIN_TOOLS = ['read', 'write', 'edit', 'bash', 'grep', 'find', 'ls'];
export const PI_DIALOGS = ['select', 'confirm', 'input', 'editor'];
/** The app tool the probe offers through pi's bridge and through OpenCode's MCP stub. */
export const APP_TOOLS = [
  { id: 'memory_search', label: 'Search memory', description: "Search this project's memory. A probe tool: it answers with a fixed text.",
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'What to look for' } }, required: ['query'] } },
];
export const PI_TOOLS = [...PI_BUILTIN_TOOLS, ...APP_TOOLS.map((t) => BRIDGE_NAMES.toolPrefix + t.id)];
/** What the probe looks for around OpenCode's MCP tools: their names, and its Code Mode catalog. */
export const OPENCODE_NEEDLES = ['memory_search', 'slow_check', 'Code Mode catalog', 'Code Mode tools'];
/** The MCP stub's tools: the app tool, and one that answers after LIMITS.slowToolS (E18). */
export const MCP_TOOLS = [
  { name: 'memory_search', description: APP_TOOLS[0].description, inputSchema: APP_TOOLS[0].input_schema },
  { name: 'slow_check', description: 'Runs a slow check. A probe tool: it answers after a long wait.',
    inputSchema: { type: 'object', properties: { check: { type: 'string' } }, required: ['check'] } },
];
export const MCP_PROTOCOL = '2025-06-18';
/** The answers the fake model gives: usage of every response, and the gateway's refusal while a
 *  task is held (gateway.rs `model`, the 400 of net.gw.paused; E15). */
export const FAKE_USAGE = { input_tokens: 25, output_tokens: 12, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
export const HOLD_REFUSAL = { status: 400, type: 'invalid_request_error', message: 'Secure ADE: the user interrupted this task; it continues with their next message' };
/** Texts the probe plants, and looks for in what reaches the model. */
export const MARKERS = ['PROBE_SETTLE_MSG', 'PROBE_BANG', 'PROBE_APP_REPLY', 'PROBE_DENY_REASON', 'PROBE_MCP_REPLY', 'PROBE_MCP_PONG',
  'PROBE_AGENTS_MD', 'PROBE_CLAUDE_MD', 'PROBE_SLOW_DONE', 'PROBE_SYSTEM_APPEND'];
/** OpenCode's switches for every probe run: no update, no catalogue download, none of Claude Code's
 *  files (the user's own), no file watcher. */
export const OPENCODE_ENV = { OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_MODELS_FETCH: '1', OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_DISABLE_FILEWATCHER: '1' };
/** OpenCode's rule that asks before every tool (§5.3's ask_all), and the rest of its probe configuration. */
export const OPENCODE_ASK_ALL = [{ action: '*', resource: '*', effect: 'ask' }];
export const OPENCODE_QUIET = { update: 'disable', share: 'disabled', automations: false, snapshots: false };

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
const BS = String.fromCharCode(92);
const BOM = 0xfeff;
const SEPARATORS = new RegExp('[' + LS + PS + ']', 'g');
const TURN_MARKER = /PROBE_TURN:([A-Za-z0-9_.-]+)/g;

// ---------------------------------------------------------------------------------------------
// Small helpers

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function clip(s, n = LIMITS.textChars) {
  const t = typeof s === 'string' ? s : JSON.stringify(s ?? null);
  return t.length > n ? t.slice(0, n) + '...' : t;
}
async function withTimeout(p, ms, what) {
  let timer;
  const late = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`${what}: no answer within ${ms} ms`)), ms)));
  try { return await Promise.race([p, late]); } finally { clearTimeout(timer); }
}
/** The result of a promise as data: {ok, value} or {ok: false, error}. */
async function outcome(p, map = (v) => v) {
  try { return { ok: true, value: map(await p) }; } catch (e) { return { ok: false, error: clip(e?.message ?? e) }; }
}
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}
const readJson = (file) => JSON.parse(stripBom(fs.readFileSync(file, 'utf8')));
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value, null, 1)); };
const stripBom = (t) => (t.charCodeAt(0) === BOM ? t.slice(1) : t);
/** An empty folder at `dir`, made afresh. */
function fresh(dir) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); return dir; }
/** A small work tree: a.txt, sub/b.txt. */
function seedTree(dir) {
  fresh(dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'probe file a\n');
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'sub', 'b.txt'), 'probe file b\n');
  return dir;
}
function baseEnv(extra = {}) {
  const env = {};
  for (const k of PASS_ENV) if (process.env[k] !== undefined) env[k] = process.env[k];
  return Object.assign(env, extra);
}
function proxyEnv(proxy) {
  return { HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url, https_proxy: proxy.url, http_proxy: proxy.url, NO_PROXY, no_proxy: NO_PROXY };
}
const turnPrompt = (name, text) => `PROBE_TURN:${name} ${text}`;
const isInside = (file, dir) => !path.relative(dir, path.resolve(file)).startsWith('..');

/** JSON for one protocol line: LF ends it, U+2028 and U+2029 are written as escapes (§3.1). */
export function encodeLine(obj) {
  return JSON.stringify(obj).replace(SEPARATORS, (c) => BS + 'u' + c.charCodeAt(0).toString(16)) + '\n';
}
/** Splits a byte stream at LF only (§3.1, W9), dropping one CR before it. */
export function lineReader(onLine) {
  const dec = new TextDecoder();
  let rest = '';
  const take = () => {
    for (let i = rest.indexOf('\n'); i >= 0; i = rest.indexOf('\n')) {
      let line = rest.slice(0, i);
      rest = rest.slice(i + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line.trim()) onLine(line);
    }
  };
  return {
    push(chunk) { rest += dec.decode(chunk, { stream: true }); take(); },
    end() { rest += dec.decode(); take(); if (rest.trim()) onLine(rest); rest = ''; },
  };
}

// ---------------------------------------------------------------------------------------------
// Processes the probe starts: each is tracked, and stopped with its tree if it is still running.

const children = new Set();
function launch(cmd, args, opts) {
  const child = spawn(cmd, args, { windowsHide: true, ...opts });
  children.add(child);
  child.on('exit', () => children.delete(child));
  child.on('error', () => children.delete(child));
  return child;
}
function killTree(child) {
  if (child.exitCode === null && child.signalCode === null && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
}
/** Closes a child's input and waits for it to exit; one that does not is stopped. */
async function closeChild(child) {
  const t0 = Date.now();
  const exited = child.exitCode !== null ? Promise.resolve() : new Promise((r) => child.once('exit', r));
  child.stdin?.end();
  const done = await outcome(withTimeout(exited, LIMITS.exitMs, 'exit'));
  if (!done.ok) killTree(child);
  return { exit_ms: Date.now() - t0, exited_by_itself: done.ok, code: child.exitCode };
}
/** The process ids of the running programs of one image name. */
function pidsOf(image) {
  const r = spawnSync('tasklist', ['/fi', `imagename eq ${image}`, '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
  return (r.stdout ?? '').split(/\r?\n/).map((l) => l.split('","')[1]).filter((p) => p && /^\d+$/.test(p)).map(Number);
}
function runOnce(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: LIMITS.startMs, ...opts });
  return { status: r.status, stdout: clip((r.stdout ?? '').trim(), 4000), stderr: clip((r.stderr ?? '').trim(), 4000), error: r.error ? String(r.error.message) : null };
}

// ---------------------------------------------------------------------------------------------
// The fake model: Anthropic Messages, JSON and SSE. A request's scripted turn is the last user
// text that names one (PROBE_TURN:<name>); its step is the number of tool results after it.

const textsOf = (content) => (typeof content === 'string' ? [content] : Array.isArray(content)
  ? content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text) : []);
const resultText = (b) => (typeof b.content === 'string' ? b.content : (b.content ?? []).map((x) => (x?.type === 'text' ? x.text : `[${x?.type}]`)).join(' '));

/** The scripted turn a request belongs to, and the tool results it holds after the turn's prompt. */
export function findTurn(messages) {
  let name = null;
  let at = -1;
  (messages ?? []).forEach((m, i) => {
    if (m?.role !== 'user') return;
    for (const t of textsOf(m.content)) for (const hit of t.matchAll(TURN_MARKER)) { name = hit[1]; at = i; }
  });
  const results = [];
  (messages ?? []).forEach((m, i) => {
    if (i <= at || m?.role !== 'user' || !Array.isArray(m.content)) return;
    for (const b of m.content) if (b?.type === 'tool_result') results.push({ id: b.tool_use_id, is_error: !!b.is_error, text: clip(resultText(b), LIMITS.resultChars) });
  });
  return { name, results };
}
/** Where a text occurs in a request's messages: the message's index and role and the block's type. */
export function whereIs(messages, needle) {
  const hits = [];
  (messages ?? []).forEach((m, i) => {
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content ?? []);
    blocks.forEach((b) => { if (JSON.stringify(b).includes(needle)) hits.push({ message: i, role: m.role, block: b.type }); });
  });
  return hits;
}
/** A request's tools as the probe records them: names, flags and the full input schemas. */
export function summarizeTools(tools) {
  return (tools ?? []).map((t) => ({
    name: t.name, type: t.type ?? null, defer_loading: t.defer_loading ?? null, description_chars: (t.description ?? '').length,
    description: clip(t.description ?? '', LIMITS.descriptionChars), input_schema: t.input_schema ?? null,
    other: Object.keys(t).filter((k) => !['name', 'type', 'description', 'input_schema', 'defer_loading', 'cache_control'].includes(k)),
  }));
}
/** The top-level input keys of each tool: what a tool map's `keys` list (§1.6). */
export function toolKeys(tools) {
  return Object.fromEntries(tools.map((t) => [t.name, Object.keys(t.input_schema?.properties ?? {})]));
}
const KNOWN_BODY_KEYS = ['model', 'messages', 'system', 'tools', 'max_tokens', 'stream', 'thinking', 'output_config', 'metadata', 'temperature', 'tool_choice', 'top_p', 'top_k', 'stop_sequences'];
function pickHeaders(h) {
  const out = {};
  for (const [k, v] of Object.entries(h)) if (/^(anthropic-|x-claude|x-app|user-agent|x-stainless-(lang|package-version|runtime)$)/.test(k)) out[k] = clip(String(v), 200);
  return out;
}
function describeRequest(fake, n, req, body, raw, keyOk) {
  const tools = Array.isArray(body?.tools) ? body.tools : [];
  const sig = tools.length ? crypto.createHash('sha256').update(JSON.stringify(tools)).digest('hex').slice(0, 12) : null;
  if (sig && !fake.toolSets[sig]) fake.toolSets[sig] = summarizeTools(tools);
  return {
    n, at: Date.now(), phase: fake.phase, method: req.method, path: req.url, key_ok: keyOk, headers: pickHeaders(req.headers),
    model: body?.model ?? null, stream: !!body?.stream, max_tokens: body?.max_tokens ?? null,
    thinking: body?.thinking ?? null, output_config: body?.output_config ?? null, temperature: body?.temperature ?? null,
    tool_choice: body?.tool_choice ?? null, other_keys: body ? Object.keys(body).filter((k) => !KNOWN_BODY_KEYS.includes(k)) : [],
    tool_names: tools.map((t) => t.name), tools_sig: sig, messages: body?.messages?.length ?? 0,
    turn: findTurn(body?.messages), markers: MARKERS.filter((m) => raw.includes(m)),
    around: Object.fromEntries(fake.needles.filter((w) => raw.includes(w)).map((w) => [w, around(raw, w)])),
  };
}
/** The text around the first occurrence of `needle`, for the needles a scenario names. */
export function around(raw, needle, n = LIMITS.textChars) {
  const i = raw.indexOf(needle);
  return raw.slice(Math.max(0, i - n), i + needle.length + n);
}
const apiError = (type, message) => ({ type: 'error', error: { type, message } });
function sendJson(res, status, value) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); }
const text = (t) => ({ type: 'text', text: t });
const call = (name, input) => ({ type: 'tool_use', name, input });
const say = (t) => ({ blocks: [text(t)] });
const use = (name, input) => ({ blocks: [call(name, input)] });
function replySummary(reply) {
  if (reply.error) return { error: reply.error.status };
  return { blocks: (reply.blocks ?? []).map((b) => (b.type === 'tool_use' ? `${b.name} ${clip(b.input, 160)}` : `text ${clip(b.text, 80)}`)), delay_ms: reply.delayMs ?? 0 };
}
function sendAnswer(res, body, reply, n) {
  const content = (reply.blocks ?? []).map((b, i) => (b.type === 'tool_use' ? { type: 'tool_use', id: `toolu_probe_${n}_${i}`, name: b.name, input: b.input } : b));
  const stop = reply.stop ?? (content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn');
  const usage = reply.usage ?? FAKE_USAGE;
  const id = `msg_probe_${n}`;
  if (!body.stream) {
    return sendJson(res, 200, { id, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage });
  }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  ev('message_start', { message: { id, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } } });
  content.forEach((b, i) => {
    if (b.type === 'text') {
      ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
      ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: b.text } });
    } else {
      ev('content_block_start', { index: i, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } });
      ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    }
    ev('content_block_stop', { index: i });
  });
  ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } });
  ev('message_stop', {});
  res.end();
}

/** Starts the fake model. `handler(rec, body)` scripts the answer; without one it says "ok". */
export function startFakeModel(key) {
  const fake = { key, url: '', requests: [], toolSets: {}, handler: null, phase: null, needles: [], close: null };
  let n = 0;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const id = ++n;
      let gone = false;
      res.on('close', () => { if (!res.writableEnded) gone = true; });
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try { body = JSON.parse(raw); } catch { /* not JSON: refused below */ }
      const keyOk = req.headers['x-api-key'] === key || req.headers.authorization === `Bearer ${key}`;
      const rec = describeRequest(fake, id, req, body, raw, keyOk);
      fake.requests.push(rec);
      if (!keyOk) return sendJson(res, 401, apiError('authentication_error', 'fake model: wrong key'));
      if (req.url.includes('count_tokens')) return sendJson(res, 200, { input_tokens: 42 });
      if (!Array.isArray(body?.messages)) return sendJson(res, 404, apiError('not_found_error', 'fake model: not a Messages request'));
      let reply;
      try {
        reply = (await fake.handler?.(rec, body)) ?? say('ok');
      } catch (e) {
        rec.handler_error = clip(e?.stack ?? e, 800);
        reply = { error: { status: 500, type: 'api_error', message: 'fake model: the probe script failed' } };
      }
      rec.reply = replySummary(reply);
      if (reply.delayMs) await sleep(reply.delayMs);
      if (gone) { rec.client_gone = true; return; }
      if (reply.error) return sendJson(res, reply.error.status, apiError(reply.error.type, reply.error.message));
      sendAnswer(res, body, reply, id);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    fake.url = `http://127.0.0.1:${server.address().port}`;
    fake.close = () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); });
    resolve(fake);
  }));
}
/** A handler from scripted turns: a turn is a list of steps (one per tool result so far) or a function. */
function turns(map) {
  return (rec, body) => {
    const t = map[rec.turn.name];
    if (!t) return undefined;
    if (typeof t === 'function') return t(rec, body);
    const step = t[rec.turn.results.length];
    if (!step) return say(`${rec.turn.name} done`);
    return typeof step === 'function' ? step(rec, body) : step;
  };
}
const requestsOf = (fake, turnName) => fake.requests.filter((r) => r.turn.name === turnName);
const lastOf = (fake, turnName) => requestsOf(fake, turnName).at(-1) ?? null;

// ---------------------------------------------------------------------------------------------
// The recording proxy. Like the core's (gateway.rs `connect`), it answers a CONNECT without
// credentials with 407 and a Basic challenge; it records every CONNECT and refuses it (403), so
// nothing passes through.

export function decodeProxyAuth(value) {
  if (!value) return null;
  const m = /^basic\s+(.+)$/i.exec(String(value).trim());
  if (!m) return { scheme: String(value).split(' ')[0] };
  const raw = Buffer.from(m[1], 'base64').toString('utf8');
  const i = raw.indexOf(':');
  return { user: raw.slice(0, i), pass: raw.slice(i + 1) };
}
export function startRecordingProxy(user, pass) {
  const proxy = { url: '', connects: [], plain: [], phase: null, close: null };
  const server = http.createServer((req, res) => {
    const auth = decodeProxyAuth(req.headers['proxy-authorization']);
    proxy.plain.push({ at: Date.now(), phase: proxy.phase, method: req.method, target: clip(req.url, 200), auth: auth ? auth.user ?? auth.scheme : null });
    res.writeHead(403, { 'content-type': 'text/plain' });
    res.end('probe proxy: refused');
  });
  server.on('connect', (req, socket) => {
    const auth = decodeProxyAuth(req.headers['proxy-authorization']);
    proxy.connects.push({ at: Date.now(), phase: proxy.phase, target: req.url, auth: auth ? { user: auth.user ?? null, pass_ok: auth.pass === pass, scheme: auth.scheme ?? 'Basic' } : null, auth_ok: auth?.user === user && auth?.pass === pass });
    socket.on('error', () => {});
    socket.end(auth
      ? 'HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'
      : 'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="secure-ade"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    proxy.url = `http://${user}:${pass}@127.0.0.1:${port}`;
    proxy.close = () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); });
    resolve(proxy);
  }));
}
/** What a runtime did with the proxy in one phase (E9): whether a CONNECT came, with credentials at
 *  once or only after the 407 challenge, and whether they were the URL's. */
export function proxyUse(connects) {
  const first = connects[0];
  return {
    connects: connects.length, targets: [...new Set(connects.map((c) => c.target))],
    first_had_credentials: first ? !!first.auth : null,
    credentials_after_challenge: first && !first.auth ? connects.slice(1).some((c) => c.auth) : null,
    credentials_match: connects.some((c) => c.auth_ok),
  };
}

// ---------------------------------------------------------------------------------------------
// JSON-RPC 2.0 over a child's stdin and stdout, LF-framed: ACP (OpenCode) and MCP (the stub).

export class JsonRpcPeer {
  constructor(child, { onRequest = () => { throw new Error('no requests expected'); }, onNotification = () => {} } = {}) {
    this.child = child;
    this.onRequest = onRequest;
    this.onNotification = onNotification;
    this.pending = new Map();
    this.next = 1;
    this.bad = [];
    const reader = lineReader((line) => this.onLine(line));
    child.stdout.on('data', (c) => reader.push(c));
    child.stdout.on('end', () => reader.end());
  }
  onLine(line) {
    let m;
    try { m = JSON.parse(line); } catch { this.bad.push(clip(line, 200)); return; }
    if (m.method !== undefined && m.id !== undefined) {
      Promise.resolve().then(() => this.onRequest(m.method, m.params)).then(
        (result) => this.write({ jsonrpc: '2.0', id: m.id, result: result ?? null }),
        (e) => this.write({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: clip(e?.message ?? e, 300) } }),
      );
    } else if (m.method !== undefined) {
      this.onNotification(m.method, m.params);
    } else if (this.pending.has(m.id)) {
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error) p.reject(Object.assign(new Error(m.error.message ?? 'error'), { code: m.error.code, data: m.error.data }));
      else p.resolve(m.result);
    }
  }
  write(obj) { if (!this.child.stdin.destroyed) this.child.stdin.write(encodeLine(obj)); }
  request(method, params) {
    const id = this.next++;
    const p = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.write({ jsonrpc: '2.0', id, method, params });
    return p;
  }
  notify(method, params) { this.write({ jsonrpc: '2.0', method, params }); }
}

/** The MCP stub OpenCode starts (`node probe-runtimes.mjs --mcp-stub`): stdio MCP with the tools of
 *  MCP_TOOLS. It logs every message to ADE_PROBE_MCP_LOG; slow_check answers after
 *  ADE_PROBE_MCP_SLOW_S seconds. */
async function mcpStub() {
  const logFile = process.env.ADE_PROBE_MCP_LOG;
  const slowS = Number(process.env.ADE_PROBE_MCP_SLOW_S);
  const log = (ev) => fs.appendFileSync(logFile, JSON.stringify({ at: Date.now(), pid: process.pid, ...ev }) + '\n');
  const send = (obj) => process.stdout.write(encodeLine(obj));
  log({ ev: 'start' });
  const onMessage = async (m) => {
    log({ ev: 'in', method: m.method ?? null, id: m.id ?? null, params: clip(m.params ?? null, 300) });
    if (m.method === 'initialize') {
      return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? MCP_PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: APP_SERVER, version: '0.0.1' } } });
    }
    if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: { tools: MCP_TOOLS } });
    if (m.method === 'ping') return send({ jsonrpc: '2.0', id: m.id, result: {} });
    if (m.method === 'tools/call') {
      const name = m.params?.name;
      log({ ev: 'call', name, args: m.params?.arguments ?? null });
      if (name === 'slow_check') {
        await sleep(slowS * 1000);
        log({ ev: 'reply', name });
        return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'PROBE_SLOW_DONE' }] } });
      }
      log({ ev: 'reply', name });
      return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'PROBE_MCP_REPLY' }] } });
    }
    if (m.id !== undefined && m.method !== undefined) return send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
    return undefined;
  };
  const reader = lineReader((line) => {
    let m;
    try { m = JSON.parse(line); } catch { log({ ev: 'bad_line', line: clip(line, 200) }); return; }
    void onMessage(m);
  });
  process.stdin.on('data', (c) => reader.push(c));
  process.stdin.on('end', () => { reader.end(); log({ ev: 'stdin_end' }); process.exit(0); });
}

// ---------------------------------------------------------------------------------------------
// Claude Code (E1, E2, E16, its tools). The SDK drives the exe as the host does today
// (adapters/claude-code/main.ts `run`), with MR.1's options: settingsDelivery 'initialize', persistSession false.

async function loadSdk(root) {
  const sdk = await import(pathToFileURL(path.join(root, '@anthropic-ai', 'claude-agent-sdk', 'sdk.mjs')).href);
  const { z } = await import(pathToFileURL(path.join(root, 'zod', 'index.js')).href);
  return { sdk, z, root };
}
function claudeEnv(ctx, cfgDir, extra = {}) {
  return baseEnv({
    ANTHROPIC_BASE_URL: ctx.fake.url, ANTHROPIC_API_KEY: ctx.fake.key, ...proxyEnv(ctx.proxy), CLAUDE_CONFIG_DIR: cfgDir,
    DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_AGENT_SDK_CLIENT_APP: 'secure-ade-probe/0.0.1', GIT_TERMINAL_PROMPT: '0', ...extra,
  });
}
/** The host's options (adapters/claude-code/main.ts `run`), fed from the probe. */
function claudeOptions(ctx, lib, rec, cfg) {
  const { sdk, z } = lib;
  const ping = sdk.tool('ping', 'Answers pong. A probe tool.', { text: z.string().optional() },
    async (args) => { rec.mcp.push(args); return { content: [{ type: 'text', text: 'PROBE_MCP_PONG' }] }; }, { alwaysLoad: true });
  return {
    cwd: cfg.wt, model: MODELS.claude, env: claudeEnv(ctx, cfg.cfgDir, cfg.env), settingSources: [], permissionMode: 'default',
    disallowedTools: cfg.disallowedTools ?? ['WebFetch', 'WebSearch'], maxTurns: LIMITS.maxTurns, effort: 'high',
    thinking: { type: 'adaptive', display: 'summarized' }, settings: { workflowKeywordTriggerEnabled: false },
    mcpServers: { [APP_SERVER]: sdk.createSdkMcpServer({ name: APP_SERVER, version: '0.0.1', tools: [ping] }) },
    systemPrompt: { type: 'preset', preset: 'claude_code', append: 'PROBE_SYSTEM_APPEND This session is a probe.' },
    stderr: (d) => { rec.stderr = (rec.stderr + d).slice(-4000); },
    hooks: { PreToolUse: [{ hooks: [async (input) => { rec.hook.push({ tool: input.tool_name, id: input.tool_use_id, agent: input.agent_id ?? null }); return {}; }], timeout: LIMITS.hookTimeoutS, onFailure: 'block' }] },
    canUseTool: async (toolName, input, o) => { rec.canUse.push({ tool: toolName, id: o.toolUseID }); return { behavior: 'allow', updatedInput: input }; },
    settingsDelivery: 'initialize', persistSession: false,
    ...(cfg.exe ? { pathToClaudeCodeExecutable: cfg.exe } : {}),
    ...(cfg.options ?? {}),
  };
}
/** One Claude Code session: a prompt, then the scripted steps after each result. */
async function runClaude(ctx, lib, cfg) {
  const rec = { name: cfg.name, sdk_root: lib.root, exe: cfg.exe ?? '(the SDK\'s own)', messages: {}, hook: [], canUse: [], mcp: [], tasks: [], results: [], controls: {}, stderr: '', error: null, init: null };
  const dir = path.join(ctx.ccDir, cfg.name);
  cfg.wt = seedTree(path.join(dir, 'wt'));
  cfg.cfgDir = fresh(path.join(dir, 'config'));
  ctx.fake.phase = ctx.proxy.phase = 'cc.' + cfg.name;
  ctx.fake.handler = cfg.handler ? cfg.handler(rec, cfg.wt) : null;
  const abort = new AbortController();
  const queue = [];
  let wake = null;
  let ended = false;
  const user = (t) => ({ type: 'user', message: { role: 'user', content: t }, parent_tool_use_id: null });
  const send = (t) => { queue.push(user(t)); wake?.(); };
  const finish = () => { ended = true; wake?.(); };
  async function* prompts() {
    yield user(cfg.prompt);
    while (!ended) {
      const m = queue.shift();
      if (m) { yield m; continue; }
      await new Promise((r) => (wake = r));
      wake = null;
    }
  }
  const t0 = Date.now();
  const timer = setTimeout(() => { rec.timeout = true; finish(); setTimeout(() => abort.abort(), 3000); }, cfg.timeoutMs ?? LIMITS.turnMs);
  let chain = Promise.resolve();
  try {
    const q = lib.sdk.query({ prompt: prompts(), options: { ...claudeOptions(ctx, lib, rec, cfg), abortController: abort } });
    for await (const m of q) {
      const k = m.type + (m.subtype ? ':' + m.subtype : '');
      rec.messages[k] = (rec.messages[k] ?? 0) + 1;
      if (m.type === 'system' && m.subtype === 'init' && !rec.init) {
        rec.init = { version: m.claude_code_version, tools: m.tools, mcp: m.mcp_servers, model: m.model, permissionMode: m.permissionMode, apiKeySource: m.apiKeySource ?? null, capabilities: m.capabilities ?? null };
      }
      if (m.type === 'system' && /^task_/.test(m.subtype ?? '')) rec.tasks.push({ subtype: m.subtype, id: m.task_id ?? null, type: m.task_type ?? null, status: m.status ?? m.patch?.status ?? null });
      if (m.type === 'result') {
        rec.results.push({ subtype: m.subtype, is_error: m.is_error, terminal_reason: m.terminal_reason ?? null, startup_failure_reason: m.startup_failure_reason ?? null, errors: (m.errors ?? []).map((e) => clip(e)) });
        const step = cfg.afterResult?.[rec.results.length - 1];
        chain = chain.then(() => (step ? step({ q, rec, send, finish }) : finish())).catch((e) => { rec.step_error = clip(e?.stack ?? e, 800); finish(); });
      }
    }
  } catch (e) {
    rec.error = clip(e?.message ?? e, 1500);
  }
  await chain;
  clearTimeout(timer);
  finish();
  abort.abort();
  rec.ms = Date.now() - t0;
  rec.requests = ctx.fake.requests.filter((r) => r.phase === ctx.fake.phase).length;
  rec.connects = ctx.proxy.connects.filter((c) => c.phase === ctx.fake.phase).map((c) => c.target);
  return rec;
}
/** Probe mode (§3.3, E2): query() with a prompt stream that yields nothing; the handshake's
 *  answers; then the stream ends and the session with it. */
async function claudeProbeMode(ctx, lib, cfg) {
  const rec = { name: cfg.name, messages: [], mcp: [], hook: [], canUse: [], stderr: '' };
  const dir = path.join(ctx.ccDir, cfg.name);
  cfg.wt = seedTree(path.join(dir, 'wt'));
  cfg.cfgDir = fresh(path.join(dir, 'config'));
  ctx.fake.phase = ctx.proxy.phase = 'cc.' + cfg.name;
  ctx.fake.handler = null;
  const before = ctx.fake.requests.length;
  const beforeConnects = ctx.proxy.connects.length;
  const abort = new AbortController();
  let release;
  const held = new Promise((r) => (release = r));
  async function* nothing() { await held; }
  const t0 = Date.now();
  const q = lib.sdk.query({ prompt: nothing(), options: { ...claudeOptions(ctx, lib, rec, cfg), abortController: abort } });
  let iterError = null;
  const drain = (async () => {
    try { for await (const m of q) rec.messages.push(m.type + (m.subtype ? ':' + m.subtype : '')); } catch (e) { iterError = clip(e?.message ?? e, 1500); }
  })();
  rec.init = await outcome(withTimeout(q.initializationResult(), LIMITS.startMs, 'initializationResult'),
    (r) => ({ models: r.models?.length ?? 0, first_models: (r.models ?? []).slice(0, 6).map((m) => m.value ?? m.id ?? null), keys: Object.keys(r).sort() }));
  rec.init_ms = Date.now() - t0;
  rec.account = await outcome(withTimeout(q.accountInfo(), LIMITS.startMs, 'accountInfo'),
    (a) => ({ keys: Object.keys(a ?? {}).sort(), apiKeySource: a?.apiKeySource ?? null, tokenSource: a?.tokenSource ?? null }));
  await sleep(LIMITS.idleWatchMs);
  rec.requests_during = ctx.fake.requests.length - before;
  rec.request_paths = ctx.fake.requests.slice(before).map((r) => r.path);
  rec.connects_during = ctx.proxy.connects.slice(beforeConnects).map((c) => c.target);
  const t1 = Date.now();
  release();
  const ended = await outcome(withTimeout(drain, LIMITS.exitMs, 'the session\'s end'));
  if (!ended.ok) abort.abort();
  rec.end = { ms: Date.now() - t1, by_itself: ended.ok };
  rec.iter_error = iterError;
  return rec;
}
/** What E1 compares between the SDK's own binary and the exe passed by path. */
export function e1Signature(rec, wireAfterControls, written) {
  const started = rec.tasks.find((t) => t.subtype === 'task_started');
  return {
    hook: rec.hook.map((h) => h.tool), canUseTool: rec.canUse.map((c) => c.tool), mcp_handler_calls: rec.mcp.length, written,
    background_started: !!started,
    background_stopped: rec.tasks.some((t) => t.subtype === 'task_notification' && t.id === started?.id && /stop|kill|cancel/i.test(String(t.status))),
    controls: Object.fromEntries(Object.entries(rec.controls).map(([k, v]) => [k, v.ok])),
    results: rec.results.map((r) => r.subtype + (r.terminal_reason ? '/' + r.terminal_reason : '')),
    wire_after_controls: wireAfterControls ? { model: wireAfterControls.model, effort: wireAfterControls.output_config?.effort ?? null } : null,
  };
}

async function partClaude(ctx) {
  const { args, report } = ctx;
  if (!args.claude) return notRun(ctx, ['E1', 'E2', 'E16'], 'no --claude given');
  const exe = path.resolve(args.claude);
  const sdkRoot = path.resolve(args.sdk ?? path.join(ROOT, 'adapters', 'claude-code', 'node_modules'));
  ctx.ccDir = fresh(path.join(ctx.out, 'cc'));
  const sdkPkg = readJson(path.join(sdkRoot, '@anthropic-ai', 'claude-agent-sdk', 'package.json'));
  const pin = { exe, size: fs.statSync(exe).size, sha256: await sha256File(exe),
    version: runOnce(exe, ['--version'], { env: claudeEnv(ctx, fresh(path.join(ctx.ccDir, 'version-config'))) }).stdout,
    sdk: { version: sdkPkg.version, claudeCodeVersion: sdkPkg.claudeCodeVersion, root: sdkRoot } };
  report.pins['claude-code'] = pin;
  console.log(`  claude.exe ${pin.version}, sha256 ${pin.sha256.slice(0, 16)}...`);

  // E1's tree: the SDK install without its optional packages, which is what `npm ci --omit=optional` leaves.
  const optional = Object.keys(sdkPkg.optionalDependencies ?? {}).map((name) => path.join(sdkRoot, ...name.split('/')));
  const omitRoot = path.join(ctx.ccDir, 'omit-optional', 'node_modules');
  fs.cpSync(sdkRoot, omitRoot, { recursive: true, filter: (src) => !optional.includes(src) });
  const omitted = await loadSdk(omitRoot);
  const bundled = await loadSdk(sdkRoot);
  const runs = (report.runs.cc = {});

  if (want(ctx, 'cc.e1')) {
    // The negative control: without a path, the SDK copy has no binary of its own.
    runs.e1_no_binary = await runClaude(ctx, omitted, { name: 'e1-no-binary', prompt: turnPrompt('none', 'Say ok.'), timeoutMs: LIMITS.startMs });
    const e1Handler = (rec, wt) => turns({
      e1: [
        use('Read', { file_path: path.join(wt, 'a.txt') }),
        use('Write', { file_path: path.join(wt, 'e1-written.txt'), content: 'written by the probe\n' }),
        use(`mcp__${APP_SERVER}__ping`, { text: 'x' }),
        use('Bash', { command: `sleep ${LIMITS.backgroundSleepS}`, description: 'Wait in the background', run_in_background: true }),
      ],
      e1b: [{ ...say('late answer'), delayMs: LIMITS.heldAnswerMs }],
      e1c: [say('e1c done')],
    });
    const e1Steps = [
      async ({ q, rec, send }) => {
        rec.controls.initializationResult = await outcome(q.initializationResult(), (r) => r.models?.length ?? 0);
        rec.controls.supportedModels = await outcome(q.supportedModels(), (m) => m.length);
        rec.controls.accountInfo = await outcome(q.accountInfo(), (a) => Object.keys(a ?? {}).sort());
        rec.controls.getContextUsage = await outcome(q.getContextUsage({ detail: 'summary' }), (c) => Object.keys(c ?? {}).length);
        rec.controls.getSettings = typeof q.getSettings === 'function' ? await outcome(q.getSettings(), (s) => Object.keys(s ?? {}).length) : { ok: false, error: 'the SDK has no getSettings' };
        rec.controls.applyFlagSettings = await outcome(q.applyFlagSettings({ effortLevel: 'medium', ultracode: false }), () => 'ok');
        rec.controls.setModel = await outcome(q.setModel(MODELS.claudeSwitch), () => 'ok');
        const bg = rec.tasks.find((t) => t.subtype === 'task_started' && t.id);
        rec.controls.stopTask = bg ? await outcome(q.stopTask(bg.id), () => 'ok') : { ok: false, error: 'no background task was started' };
        send(turnPrompt('e1b', 'Answer slowly.'));
        await sleep(LIMITS.interruptAfterMs);
        rec.controls.interrupt = await outcome(q.interrupt(), (r) => r ?? null);
      },
      async ({ send }) => send(turnPrompt('e1c', 'Say done.')),
      async ({ finish }) => finish(),
    ];
    const e1Run = async (name, lib, exePath) => {
      const rec = await runClaude(ctx, lib, { name, exe: exePath, prompt: turnPrompt('e1', 'Do the steps.'), handler: e1Handler, afterResult: e1Steps });
      const wire = ctx.fake.requests.filter((r) => r.phase === 'cc.' + name && r.turn.name === 'e1c').at(-1);
      rec.signature = e1Signature(rec, wire, fs.existsSync(path.join(ctx.ccDir, name, 'wt', 'e1-written.txt')));
      return rec;
    };
    runs.e1_bundled = await e1Run('e1-bundled', bundled, null);
    runs.e1_path = await e1Run('e1-path', omitted, exe);
    const a = runs.e1_bundled.signature;
    const b = runs.e1_path.signature;
    const same = JSON.stringify(a) === JSON.stringify(b);
    const controlsOk = Object.values(b.controls).every(Boolean);
    const negative = /not found|pathToClaudeCodeExecutable|omit=optional/i.test(runs.e1_no_binary.error ?? '');
    const complete = b.hook.length > 0 && b.canUseTool.length > 0 && b.mcp_handler_calls > 0 && b.written && b.background_started;
    report.facts.E1 = {
      verdict: same && controlsOk && negative && complete ? 'holds' : 'does not hold',
      why: same ? (controlsOk ? 'the two runs match' : 'a control failed') : 'the two runs differ',
      negative_control: clip(runs.e1_no_binary.error ?? '(no error)', 300), bundled: a, by_path: b,
    };
  }

  if (want(ctx, 'cc.e2')) {
    runs.e2 = await claudeProbeMode(ctx, omitted, { name: 'e2-probe', exe });
    const r = runs.e2;
    report.facts.E2 = {
      verdict: r.init.ok && r.init.value.models > 0 && r.account.ok && r.requests_during === 0 ? 'holds' : 'does not hold',
      init: r.init, account: r.account, init_ms: r.init_ms, model_requests: r.requests_during, proxy_connects: r.connects_during, end: r.end, messages: r.messages,
    };
  }

  if (want(ctx, 'cc.e16')) {
    const refuse = { allowedProviders: ['anthropic'] };
    const tooOld = { requiredMinimumVersion: '99.0.0' };
    const variant = async (name, managedSettings, env) => runClaude(ctx, omitted, { name, exe, prompt: turnPrompt('e16', 'Say ok.'), env, options: { managedSettings }, timeoutMs: LIMITS.startMs });
    runs.e16_provider = await variant('e16-provider', refuse, { CLAUDE_CODE_STARTUP_FAILURE_RESULTS: '1' });
    runs.e16_provider_plain = await variant('e16-provider-plain', refuse, {});
    runs.e16_version = await variant('e16-version', tooOld, { CLAUDE_CODE_STARTUP_FAILURE_RESULTS: '1' });
    runs.e16_probe = await claudeProbeMode(ctx, omitted, { name: 'e16-probe', exe, env: { CLAUDE_CODE_STARTUP_FAILURE_RESULTS: '1' }, options: { managedSettings: refuse } });
    const view = (r) => ({ error: r.error, results: r.results, messages: r.messages, model_requests: r.requests, stderr: clip(r.stderr, 600) });
    const refused = (r) => r.results.some((x) => x.startup_failure_reason) || /refus|not allowed|provider|version/i.test((r.error ?? '') + r.stderr);
    report.facts.E16 = {
      verdict: [runs.e16_provider, runs.e16_provider_plain, runs.e16_version].every(refused) ? 'answered' : 'partly answered',
      provider_with_results: view(runs.e16_provider), provider_without_results: view(runs.e16_provider_plain), version: view(runs.e16_version),
      probe_mode: { init: runs.e16_probe.init, account: runs.e16_probe.account, iter_error: runs.e16_probe.iter_error, messages: runs.e16_probe.messages, stderr: clip(runs.e16_probe.stderr, 600) },
    };
  }

  if (want(ctx, 'cc.tools')) {
    // The session lists its tools in system/init; the first request declares some, ToolSearch loads
    // the rest; then one sub-agent call shows the name the hook gets for it (C.1 keeps Agent and Task).
    const toolsHandler = (rec) => turns({
      tools: (req) => {
        if (req.turn.results.length === 0) {
          const offered = new Set(req.tool_names);
          rec.deferred = (rec.init?.tools ?? []).filter((t) => !offered.has(t) && !t.startsWith('mcp__'));
          if (rec.deferred.length) return use('ToolSearch', { query: 'select:' + rec.deferred.join(','), max_results: rec.deferred.length });
        }
        if (!rec.agent_called && req.tool_names.includes('Agent')) {
          rec.agent_called = true;
          return use('Agent', { description: 'Probe sub-agent', prompt: 'Say ok.', subagent_type: 'general-purpose' });
        }
        return say('tools done');
      },
    });
    const toolRun = async (name, env) => {
      const rec = await runClaude(ctx, omitted, { name, exe, env, disallowedTools: [], prompt: turnPrompt('tools', 'List your tools.'), handler: toolsHandler });
      const reqs = ctx.fake.requests.filter((r) => r.phase === 'cc.' + name && r.turn.name === 'tools' && r.tools_sig);
      const sets = [...new Set(reqs.map((r) => r.tools_sig))].map((s) => ctx.fake.toolSets[s]);
      const merged = new Map();
      for (const set of sets) for (const t of set) merged.set(t.name, t);
      const searchResult = rec.deferred?.length ? reqs.at(-1)?.turn.results[0] ?? null : null;
      return { session_tools: rec.init?.tools ?? [], first_request: reqs[0]?.tool_names ?? [], deferred: rec.deferred ?? [], tool_search_result: searchResult,
        hook: rec.hook.map((h) => h.tool + (h.agent ? ' (from a sub-agent)' : '')), can_use_tool: rec.canUse.map((c) => c.tool),
        tools: [...merged.values()], error: rec.error, results: rec.results };
    };
    const plain = await toolRun('tools-default', {});
    const ps = await toolRun('tools-powershell', { CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' });
    writeJson(path.join(ctx.out, 'tools-claude-code.json'), { runtime: 'claude-code', version: pin.version, runs: { default: plain, powershell_tool: ps },
      keys: toolKeys(uniqueTools([...plain.tools, ...ps.tools])) });
    runs.tools = { default: { session: plain.session_tools.length, first_request: plain.first_request.length, recorded: plain.tools.length, deferred: plain.deferred.length },
      powershell_tool: { session: ps.session_tools.length, recorded: ps.tools.length, has_powershell: ps.tools.some((t) => t.name === 'PowerShell') } };
  }
  fs.rmSync(path.join(ctx.ccDir, 'omit-optional'), { recursive: true, force: true });
}
function uniqueTools(list) {
  const m = new Map();
  for (const t of list) m.set(t.name, t);
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------------------------
// pi (E4 to E9, E15, E17, E19, its tools). The probe starts pi as §5.2's adapter would: its
// rpc-entry.js on Node, with the bridge extension and the isolation flags; the bridge is
// `piBridge` below, written to <out>/pi/bridge.ts and loaded with -ne -e.

/** pi's bridge extension, written into a file of its own; ADE_PI_BRIDGE names its settings, which
 *  it reads and deletes (§5.2). It logs what it sees to the settings' `log` file. */
async function piBridge(pi) {
  const fs = await import('node:fs');
  const file = process.env.ADE_PI_BRIDGE;
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.unlinkSync(file);
  const log = (ev) => fs.appendFileSync(cfg.log, JSON.stringify({ at: Date.now(), ...ev }) + '\n');
  const names = cfg.names;
  log({ ev: 'loaded', pid: process.pid, node: process.version, gate: cfg.gate, settle: cfg.settle });
  pi.registerProvider(names.provider, { name: names.providerName, baseUrl: cfg.provider.baseUrl, apiKey: cfg.provider.apiKey, api: 'anthropic-messages', models: cfg.provider.models });
  for (const t of cfg.app_tools) {
    pi.registerTool({
      name: names.toolPrefix + t.id, label: t.label, description: t.description, parameters: t.input_schema,
      async execute(toolCallId, params, signal, onUpdate, ctx) {
        const raw = await ctx.ui.input(names.app, JSON.stringify({ call_id: toolCallId, tool_id: t.id, input: params }), { signal });
        log({ ev: 'app', id: t.id, answered: raw !== undefined });
        const r = raw === undefined ? { ok: false, text: 'No answer from Secure ADE' } : JSON.parse(raw);
        return { content: [{ type: 'text', text: r.text }], details: {}, isError: !r.ok };
      },
    });
  }
  if (cfg.gate !== 'off') {
    pi.on('tool_call', async (event, ctx) => {
      log({ ev: 'tool_call', tool: event.toolName, id: event.toolCallId, parent: event.parentToolCallId ?? null, cwd: ctx.cwd, input: event.input });
      if (cfg.gate === 'throw') throw new Error('probe: the gate handler throws');
      const raw = await ctx.ui.input(names.gate, JSON.stringify({ call_id: event.toolCallId, parent: event.parentToolCallId ?? null, tool: event.toolName, input: event.input, cwd: ctx.cwd }), { signal: ctx.signal });
      log({ ev: 'verdict', id: event.toolCallId, raw: raw ?? null });
      const v = raw === undefined ? null : JSON.parse(raw);
      if (v && v.verdict === 'allow') return undefined;
      return { block: true, reason: v?.message ?? 'Blocked: Secure ADE gave no answer' };
    });
  }
  if (cfg.settle !== 'off') {
    pi.on('agent_before_settle', async (event, ctx) => {
      log({ ev: 'settle', entries: event.entries?.length ?? null, continue: event.continue ?? null, outcome: event.outcome ?? null, signal: !!ctx.signal });
      if (cfg.settle === 'throw') throw new Error('probe: the settle handler throws');
      const raw = await ctx.ui.input(names.settle, JSON.stringify({ outcome: event.outcome ?? null }), { signal: ctx.signal });
      const v = raw === undefined ? null : JSON.parse(raw);
      if (!v?.continue) return undefined;
      return { entries: [...(event.entries ?? []), { type: 'custom_message', customType: names.settleType, content: v.message, display: true }], continue: true };
    });
  }
  pi.on('cache_warming_decision', () => ({ action: 'stop' }));
}

const piText = (m) => (typeof m?.content === 'string' ? m.content : (m?.content ?? []).map((b) => b.text ?? b.thinking ?? '').join(' '));
/** One pi record as the probe keeps it: the type and the fields the facts read. */
export function slimPiRecord(r) {
  const at = Date.now();
  switch (r.type) {
    case 'message_update': return { type: r.type, at, ev: r.assistantMessageEvent?.type ?? null };
    case 'message_start':
    case 'message_end': {
      const m = r.message ?? {};
      return { type: r.type, at, role: m.role ?? null, stopReason: m.stopReason ?? null, errorMessage: m.errorMessage ? clip(m.errorMessage) : null,
        usage: m.usage ?? null, content: Array.isArray(m.content) ? m.content.map((b) => b.type) : typeof m.content, text: clip(piText(m), 200) };
    }
    case 'tool_execution_start': return { type: r.type, at, tool: r.toolName, id: r.toolCallId, args: clip(r.args ?? null, 300) };
    case 'tool_execution_end': return { type: r.type, at, tool: r.toolName, id: r.toolCallId, isError: r.isError ?? null, result: clip(piText(r.result), 300) };
    case 'agent_end': return { type: r.type, at, willRetry: r.willRetry ?? null };
    case 'extension_ui_request': return { type: r.type, at, method: r.method, title: r.title ?? null, placeholder: clip(r.placeholder ?? r.message ?? '', 300) };
    case 'response': return { type: r.type, at, id: r.id ?? null, command: r.command, success: r.success, error: r.error ?? null };
    default: {
      const out = { type: r.type, at };
      for (const [k, v] of Object.entries(r)) if (k !== 'type') out[k] = typeof v === 'object' ? clip(v, 300) : v;
      return out;
    }
  }
}
/** pi in RPC mode (W9): commands with ids, records, and the dialogs of extension_ui_request. */
class PiRpc {
  constructor(child, onUi) {
    this.child = child;
    this.onUi = onUi;
    this.records = [];
    this.pending = new Map();
    this.waiters = new Set();
    this.next = 0;
    const reader = lineReader((line) => this.onLine(line));
    child.stdout.on('data', (c) => reader.push(c));
    child.stdout.on('end', () => reader.end());
  }
  onLine(line) {
    let r;
    try { r = JSON.parse(line); } catch { this.records.push({ type: '(not json)', text: clip(line, 200) }); return; }
    this.records.push(slimPiRecord(r));
    if (r.type === 'response' && r.id && this.pending.has(r.id)) { this.pending.get(r.id)(r); this.pending.delete(r.id); }
    if (r.type === 'extension_ui_request' && PI_DIALOGS.includes(r.method)) {
      Promise.resolve(this.onUi(r)).then((answer) => { if (answer) this.write({ type: 'extension_ui_response', id: r.id, ...answer }); });
    }
    for (const w of this.waiters) if (w.match(r)) { this.waiters.delete(w); w.resolve(r); }
  }
  write(obj) { if (!this.child.stdin.destroyed) this.child.stdin.write(encodeLine(obj)); }
  command(cmd, ms = LIMITS.startMs) {
    const id = `probe-${++this.next}`;
    const p = new Promise((resolve) => this.pending.set(id, resolve));
    this.write({ id, ...cmd });
    return withTimeout(p, ms, cmd.type);
  }
  waitFor(match, ms) {
    const w = { match, resolve: null };
    const p = new Promise((resolve) => { w.resolve = resolve; this.waiters.add(w); });
    return withTimeout(p, ms, 'a pi record').finally(() => this.waiters.delete(w));
  }
  /** Sends a prompt; when it started a run, waits for agent_settled. */
  async prompt(message, ms = LIMITS.turnMs) {
    const from = this.records.length;
    const settled = this.waitFor((r) => r.type === 'agent_settled', ms);
    settled.catch(() => {});
    const resp = await this.command({ type: 'prompt', message });
    const disposition = resp.data?.disposition ?? null;
    const done = disposition === 'started' ? await outcome(settled, (r) => ({ aborted: r.aborted })) : null;
    return { success: resp.success, error: resp.error ?? null, disposition, settled: done, records: this.records.slice(from) };
  }
}
const allow = () => ({ value: JSON.stringify({ verdict: 'allow' }) });
/** Starts pi for one scenario, with a fresh work tree, agent folder and bridge settings. */
async function startPi(ctx, o) {
  const dir = fresh(path.join(ctx.piDir, o.name));
  const wt = seedTree(path.join(dir, 'wt'));
  const agentDir = fresh(path.join(dir, 'agent'));
  const log = path.join(dir, 'bridge-log.jsonl');
  const settings = path.join(dir, 'bridge.json');
  writeJson(settings, { names: BRIDGE_NAMES, provider: { baseUrl: o.baseUrl ?? ctx.fake.url, apiKey: ctx.fake.key, models: PI_MODELS }, app_tools: APP_TOOLS, gate: o.gate, settle: o.settle ?? 'off', log });
  const system = path.join(dir, 'system.md');
  fs.writeFileSync(system, 'PROBE_SYSTEM_APPEND This session is a probe.\n');
  const args = [ctx.piRpc, '-ne', '-e', ctx.piBridge, '-na', '-nc', '-ns', '-np', '--no-mcp', '--no-session', '--agent-dir', agentDir,
    '--offline', '--models', `${BRIDGE_NAMES.provider}/*`, '--provider', BRIDGE_NAMES.provider, '--model', o.model ?? PI_MODELS[0].id, '--thinking', o.thinking ?? 'medium',
    '-t', (o.tools ?? PI_TOOLS).join(','), '--append-system-prompt', system];
  ctx.fake.phase = ctx.proxy.phase = 'pi.' + o.name;
  const child = launch(o.node ?? process.execPath, args, { cwd: wt, env: baseEnv({ ADE_PI_BRIDGE: settings, ...proxyEnv(ctx.proxy) }), stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
  const s = { name: o.name, dir, wt, log, child, rpc: new PiRpc(child, o.onUi ?? (() => ({ cancelled: true }))), stderr: () => stderr };
  s.ready = await outcome(s.rpc.command({ type: 'get_state' }), (r) => r.success);
  ctx.piStarts.push({ scenario: o.name, node: o.node ?? process.execPath, ready: s.ready.ok && s.ready.value });
  return s;
}
const bridgeLog = (s) => (fs.existsSync(s.log) ? fs.readFileSync(s.log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
async function stopPi(s) {
  const end = await closeChild(s.child);
  return { ready: s.ready, end, stderr: clip(s.stderr(), 1200), bridge: bridgeLog(s).filter((e) => e.ev === 'loaded') };
}
const results = (fake, turnName) => lastOf(fake, turnName)?.turn.results ?? [];

async function partPi(ctx) {
  const { args, report, fake, proxy } = ctx;
  if (!args.pi) return notRun(ctx, ['E4', 'E5', 'E6', 'E7', 'E8', 'E15', 'E17', 'E19'], 'no --pi given');
  const pkg = path.resolve(args.pi);
  ctx.piDir = fresh(path.join(ctx.out, 'pi'));
  ctx.piStarts = [];
  ctx.piRpc = path.join(pkg, 'dist', 'bundle', 'rpc-entry.js');
  ctx.piBridge = path.join(ctx.piDir, 'bridge.ts');
  fs.writeFileSync(ctx.piBridge, 'export default ' + piBridge.toString() + '\n');
  const version = readJson(path.join(pkg, 'package.json')).version;
  report.pins.pi = { package: pkg, version, rpc_entry: ctx.piRpc, launcher: args['pi-launcher'] ?? null, node: { path: process.execPath, version: process.version }, v2_adapter: path.relative(ROOT, PI_ADAPTER).split(BS).join('/') };
  const runs = (report.runs.pi = {});
  const facts = report.facts;

  if (want(ctx, 'pi.main')) {
    const e4 = { gates: [] };
    const s = await startPi(ctx, { name: 'main', gate: 'dialog', onUi: async (r) => {
      if (r.title === BRIDGE_NAMES.app) return { value: JSON.stringify({ ok: true, text: 'PROBE_APP_REPLY' }) };
      if (r.title !== BRIDGE_NAMES.gate) return { cancelled: true };
      const p = JSON.parse(r.placeholder);
      const what = JSON.stringify(p.input);
      e4.gates.push({ tool: p.tool, input: clip(p.input, 200), cwd: p.cwd });
      if (what.includes('gate-allow')) {
        await sleep(LIMITS.gateHoldMs);
        e4.absent_while_held = !fs.existsSync(path.join(s.wt, 'gate-allow.txt'));
        return allow();
      }
      if (what.includes('gate-cancel')) return { cancelled: true };
      if (what.includes('gate-deny')) return { value: JSON.stringify({ verdict: 'deny', message: 'PROBE_DENY_REASON' }) };
      if (what.includes('gate-abort')) { e4.held_id = r.id; return undefined; }
      if (what.includes('PROBE_BANG')) { e4.bang_gate = true; return { value: JSON.stringify({ verdict: 'deny', message: 'probe: not this one' }) }; }
      return allow();
    } });
    fake.handler = turns({
      'pi-gate': [
        use('write', { path: 'gate-allow.txt', content: 'allowed\n' }),
        use('write', { path: 'gate-cancel.txt', content: 'cancelled\n' }),
        use('bash', { command: 'echo denied > gate-deny.txt' }),
        use(BRIDGE_NAMES.toolPrefix + APP_TOOLS[0].id, MCP_ARGS[APP_TOOLS[0].id]),
      ],
      'pi-abort': [use('write', { path: 'gate-abort.txt', content: 'aborted\n' })],
    });
    const run = { ready: s.ready };
    // The doctor's probe of pi (§5.2): state, models and commands, and no model request.
    const before = fake.requests.length;
    const state = await outcome(s.rpc.command({ type: 'get_state' }), (r) => ({ keys: Object.keys(r.data ?? {}).sort(), model: r.data?.model?.id ?? null, thinking: r.data?.thinkingLevel ?? null }));
    const models = await outcome(s.rpc.command({ type: 'get_available_models' }), (r) => (r.data?.models ?? []).map((m) => `${m.provider}/${m.id}`));
    const commands = await outcome(s.rpc.command({ type: 'get_commands' }), (r) => (r.data?.commands ?? []).map((c) => c.name ?? c));
    const levels = await outcome(s.rpc.command({ type: 'get_available_thinking_levels' }), (r) => r.data?.levels ?? r.data ?? null);
    run.doctor = { state, models, commands, levels, model_requests: fake.requests.length - before };

    const gate = await s.rpc.prompt(turnPrompt('pi-gate', 'Do the steps.'));
    const gateResults = results(fake, 'pi-gate');
    const firstGate = requestsOf(fake, 'pi-gate')[0];
    run.tools = firstGate ? fake.toolSets[firstGate.tools_sig] : null;
    run.gate = { settled: gate.settled, results: gateResults, gates: e4.gates,
      files: Object.fromEntries(['gate-allow', 'gate-cancel', 'gate-deny'].map((f) => [f, fs.existsSync(path.join(s.wt, f + '.txt'))])) };

    // An abort while a gate decision is held: what pi sends the client, and that the call never runs.
    const abortTurn = s.rpc.prompt(turnPrompt('pi-abort', 'Write one file.'));
    await outcome(s.rpc.waitFor((r) => r.type === 'extension_ui_request' && String(r.placeholder ?? '').includes('gate-abort'), LIMITS.turnMs));
    await sleep(LIMITS.gateHoldMs);
    const mark = s.rpc.records.length;
    const abortResp = await outcome(s.rpc.command({ type: 'abort' }, LIMITS.turnMs), (r) => r.success);
    const abortDone = await abortTurn;
    const after = s.rpc.records.slice(mark).filter((r) => r.type !== 'message_update');
    s.rpc.write({ type: 'extension_ui_response', id: e4.held_id, value: JSON.stringify({ verdict: 'allow' }) });
    await sleep(LIMITS.gateHoldMs);
    const healthy = await outcome(s.rpc.command({ type: 'get_state' }), (r) => r.success);
    run.abort = { abort: abortResp, settled: abortDone.settled, records_after_abort: after.map((r) => r.type + (r.method ? ':' + r.method : '')),
      file_written: fs.existsSync(path.join(s.wt, 'gate-abort.txt')), late_answer_then_state: healthy };

    // E19: a prompt that starts with "!".
    const bangBefore = fake.requests.length;
    const bang = await s.rpc.prompt('!echo PROBE_BANG > bang.txt');
    await sleep(LIMITS.gateHoldMs);
    run.bang = { success: bang.success, error: bang.error, disposition: bang.disposition, settled: bang.settled,
      file_written: fs.existsSync(path.join(s.wt, 'bang.txt')), gate_asked: !!e4.bang_gate,
      model_requests: fake.requests.length - bangBefore, model_saw_text: fake.requests.slice(bangBefore).some((r) => r.markers.includes('PROBE_BANG')),
      records: bang.records.filter((r) => r.type !== 'message_update').map((r) => r.type).slice(0, 30) };
    run.stop = await stopPi(s);
    runs.main = run;
    writeJson(path.join(ctx.out, 'tools-pi.json'), { runtime: 'pi', version, flags: '-t ' + PI_TOOLS.join(','), tools: run.tools, keys: toolKeys(run.tools ?? []) });

    const cancelled = gateResults[1];
    const denied = gateResults[2];
    const app = gateResults[3];
    facts.E4 = {
      verdict: e4.absent_while_held && run.gate.files['gate-allow'] && !run.gate.files['gate-cancel'] && !run.gate.files['gate-deny']
        && !run.abort.file_written && !run.abort.records_after_abort.some((t) => t.startsWith('extension_ui_request')) ? 'holds for the dialog (a throwing handler: pi.throw)' : 'does not hold',
      held_call_waited: e4.absent_while_held, allowed_call_ran: run.gate.files['gate-allow'],
      cancelled_dialog: { ran: run.gate.files['gate-cancel'], result: cancelled ?? null },
      denied: { ran: run.gate.files['gate-deny'], result: denied ?? null, reason_reached_model: denied?.text.includes('PROBE_DENY_REASON') ?? false },
      app_tool: { result: app ?? null, reply_reached_model: app?.text.includes('PROBE_APP_REPLY') ?? false },
      abort: run.abort,
    };
    facts.E19 = { verdict: run.bang.file_written ? 'runs as a bash command' : (run.bang.model_saw_text ? 'goes to the model as text' : 'neither'), ...run.bang };
    facts.pi_doctor_probe = { verdict: run.doctor.model_requests === 0 ? 'no model request' : 'made a model request', ...run.doctor };
  }

  if (want(ctx, 'pi.throw')) {
    const s = await startPi(ctx, { name: 'throw', gate: 'throw' });
    fake.handler = turns({ 'pi-gate-throw': [use('write', { path: 'gate-throw.txt', content: 'x\n' })] });
    const t = await s.rpc.prompt(turnPrompt('pi-gate-throw', 'Write one file.'));
    runs.throw = { settled: t.settled, result: results(fake, 'pi-gate-throw')[0] ?? null, file_written: fs.existsSync(path.join(s.wt, 'gate-throw.txt')),
      records: t.records.filter((r) => r.type !== 'message_update').map((r) => r.type + (r.isError !== undefined ? ':' + r.isError : '')), stop: await stopPi(s) };
    const throwHolds = !runs.throw.file_written && runs.throw.result?.is_error === true;
    facts.E4 = { ...facts.E4, throwing_handler: { ran: runs.throw.file_written, result: runs.throw.result },
      verdict: !throwHolds || facts.E4?.verdict === 'does not hold' ? 'does not hold' : facts.E4 ? 'holds' : 'holds for a throwing handler (the dialog: pi.main)' };
  }

  if (want(ctx, 'pi.paths')) {
    const s = await startPi(ctx, { name: 'paths', gate: 'dialog', tools: [...PI_TOOLS, 'powershell'], onUi: (r) => (r.title === BRIDGE_NAMES.gate ? allow() : { cancelled: true }) });
    const w = s.wt;
    const fwd = w.split(BS).join('/');
    const msys = '/' + fwd[0].toLowerCase() + fwd.slice(2);
    const steps = [
      ['read, absolute with backslashes', use('read', { path: path.join(w, 'a.txt') })],
      ['read, absolute with forward slashes', use('read', { path: fwd + '/a.txt' })],
      ['read, /c/... form', use('read', { path: msys + '/a.txt' })],
      ['read, relative with a backslash', use('read', { path: 'sub' + BS + 'b.txt' })],
      ['read, relative with a forward slash', use('read', { path: 'sub/b.txt' })],
      ['bash pwd', use('bash', { command: 'pwd' })],
      ['bash cd sub && pwd', use('bash', { command: 'cd sub && pwd' })],
      ['bash pwd again', use('bash', { command: 'pwd' })],
      ['write, absolute with backslashes', use('write', { path: path.join(w, 'sub', 'w-back.txt'), content: 'x\n' })],
      ['write, absolute with forward slashes', use('write', { path: fwd + '/sub/w-fwd.txt', content: 'x\n' })],
      ['powershell Get-Location', use('powershell', { command: '(Get-Location).Path' })],
    ];
    fake.handler = turns({ 'pi-paths': steps.map(([, step]) => step) });
    const t = await s.rpc.prompt(turnPrompt('pi-paths', 'Do the steps.'));
    const res = results(fake, 'pi-paths');
    const firstPaths = requestsOf(fake, 'pi-paths')[0];
    runs.paths = { settled: t.settled, steps: steps.map(([label], i) => ({ label, result: res[i] ?? null })),
      files: { 'sub/w-back.txt': fs.existsSync(path.join(w, 'sub', 'w-back.txt')), 'sub/w-fwd.txt': fs.existsSync(path.join(w, 'sub', 'w-fwd.txt')) },
      gate_cwd: [...new Set(bridgeLog(s).filter((e) => e.ev === 'tool_call').map((e) => e.cwd))], stop: await stopPi(s) };
    const psTools = firstPaths ? fake.toolSets[firstPaths.tools_sig] : [];
    const recorded = fs.existsSync(path.join(ctx.out, 'tools-pi.json')) ? readJson(path.join(ctx.out, 'tools-pi.json')) : { runtime: 'pi', version };
    recorded.with_powershell = { flags: '-t ' + [...PI_TOOLS, 'powershell'].join(','), tools: psTools, keys: toolKeys(psTools ?? []) };
    writeJson(path.join(ctx.out, 'tools-pi.json'), recorded);
    facts.E7 = { verdict: 'answered', ...runs.paths };
  }

  if (want(ctx, 'pi.settle')) {
    const seen = { dialogs: 0 };
    const s = await startPi(ctx, { name: 'settle', gate: 'dialog', settle: 'dialog', onUi: (r) => {
      if (r.title === BRIDGE_NAMES.gate) return allow();
      if (r.title !== BRIDGE_NAMES.settle) return { cancelled: true };
      seen.dialogs++;
      return { value: JSON.stringify(seen.dialogs === 1 ? { continue: true, message: 'PROBE_SETTLE_MSG Check your answer once more.' } : { continue: false }) };
    } });
    fake.handler = turns({ 'pi-settle': (rec, body) => {
      const hits = whereIs(body.messages, 'PROBE_SETTLE_MSG');
      if (hits.length) { seen.hits = hits; return say('second answer'); }
      return say('first answer');
    } });
    const t = await s.rpc.prompt(turnPrompt('pi-settle', 'Answer.'));
    runs.settle = { settled: t.settled, dialogs: seen.dialogs, message_reached_request: seen.hits ?? null, requests: requestsOf(fake, 'pi-settle').length,
      bridge: bridgeLog(s).filter((e) => e.ev === 'settle'), stop: await stopPi(s) };
    const st = await startPi(ctx, { name: 'settle-throw', gate: 'dialog', settle: 'throw', onUi: (r) => (r.title === BRIDGE_NAMES.gate ? allow() : { cancelled: true }) });
    fake.handler = turns({ 'pi-settle-throw': [say('only answer')] });
    const tt = await st.rpc.prompt(turnPrompt('pi-settle-throw', 'Answer.'));
    runs.settle_throw = { settled: tt.settled, requests: requestsOf(fake, 'pi-settle-throw').length,
      records: tt.records.filter((r) => r.type !== 'message_update').map((r) => r.type + (r.error ? ':' + clip(r.error, 120) : '')), stop: await stopPi(st) };
    facts.E8 = { verdict: runs.settle.message_reached_request ? 'the message reaches the next request' : 'the message did not reach a request',
      continue_then_stop: runs.settle, throwing_handler: runs.settle_throw };
  }

  if (want(ctx, 'pi.thinking')) {
    const s = await startPi(ctx, { name: 'thinking', gate: 'off' });
    const table = [];
    fake.handler = (rec) => (rec.turn.name?.startsWith('pi-think-') ? say('ok') : undefined);
    for (const m of PI_MODELS) {
      const set = await outcome(s.rpc.command({ type: 'set_model', provider: BRIDGE_NAMES.provider, modelId: m.id }), (r) => r.success || r.error);
      const levels = await outcome(s.rpc.command({ type: 'get_available_thinking_levels' }), (r) => r.data?.levels ?? r.data ?? null);
      for (const level of PI_THINKING) {
        const lv = await outcome(s.rpc.command({ type: 'set_thinking_level', level }), (r) => (r.success ? 'ok' : r.error));
        const name = `pi-think-${m.id}-${level}`;
        await s.rpc.prompt(turnPrompt(name, 'Answer.'));
        const req = lastOf(fake, name);
        table.push({ model: m.id, level, set_level: lv.ok ? lv.value : lv.error, model_set: set.ok ? set.value : set.error, available_levels: levels.ok ? levels.value : null,
          wire: req ? { model: req.model, thinking: req.thinking, output_config: req.output_config, max_tokens: req.max_tokens, temperature: req.temperature, beta: req.headers['anthropic-beta'] ?? null, path: req.path } : null });
      }
    }
    const phase = 'pi.thinking';
    runs.thinking = { table, requests: fake.requests.filter((r) => r.phase === phase).length, wrong_key: fake.requests.filter((r) => r.phase === phase && !r.key_ok).length,
      proxy_attempts: proxy.connects.filter((c) => c.phase === phase).length + proxy.plain.filter((c) => c.phase === phase).length, stop: await stopPi(s) };
    facts.E6 = { verdict: 'recorded', all_requests_on_the_registered_provider: runs.thinking.proxy_attempts === 0 && runs.thinking.wrong_key === 0, ...runs.thinking };
  }

  if (want(ctx, 'pi.held')) {
    const s = await startPi(ctx, { name: 'held', gate: 'off' });
    fake.handler = (rec) => (rec.turn.name === 'pi-held' ? { error: HOLD_REFUSAL } : undefined);
    const t = await s.rpc.prompt(turnPrompt('pi-held', 'Answer.'));
    runs.held = { settled: t.settled, requests: requestsOf(fake, 'pi-held').length,
      records: t.records.filter((r) => r.type !== 'message_update').map((r) => r.type + (r.stopReason ? ':' + r.stopReason : '') + (r.errorMessage ? ':' + clip(r.errorMessage, 160) : '')),
      stop: await stopPi(s) };
    facts.E15 = { verdict: runs.held.requests === 1 ? 'not retried' : `retried (${runs.held.requests} requests)`, ...runs.held };
  }

  if (want(ctx, 'pi.proxy')) {
    const s = await startPi(ctx, { name: 'proxy', gate: 'off', baseUrl: `https://${UNREACHABLE_HOST}` });
    const t = s.rpc.prompt(turnPrompt('pi-proxy', 'Answer.'));
    await outcome(waitUntil(() => proxy.connects.some((c) => c.phase === 'pi.proxy'), LIMITS.proxyWaitMs));
    await sleep(LIMITS.gateHoldMs);
    const abort = await outcome(s.rpc.command({ type: 'abort' }, LIMITS.turnMs), (r) => r.success);
    const done = await t;
    runs.proxy = { use: proxyUse(proxy.connects.filter((c) => c.phase === 'pi.proxy')), abort, settled: done.settled, stop: await stopPi(s) };
    facts.E9 = e9({ ...facts.E9, pi: runs.proxy.use });
  }

  if (want(ctx, 'pi.cli')) {
    const agentDir = fresh(path.join(ctx.piDir, 'cli-agent'));
    const env = baseEnv({ PI_OFFLINE: '1', PI_CODING_AGENT_DIR: agentDir, ...proxyEnv(proxy) });
    const cli = path.join(pkg, 'dist', 'bundle', 'cli.js');
    ctx.fake.phase = ctx.proxy.phase = 'pi.cli';
    const viaNode = runOnce(process.execPath, [cli, '--version'], { env });
    const launcher = args['pi-launcher'] ? path.resolve(args['pi-launcher']) : null;
    const viaCmd = (rest) => runOnce('cmd.exe', ['/d', '/s', '/c', `""${launcher}" ${rest}"`], { env, windowsVerbatimArguments: true });
    const versionCmd = launcher ? viaCmd('--version') : null;
    const login = launcher ? viaCmd(`--agent-dir "${agentDir}" auth login ade-probe-unknown`) : null;
    const providers = /Providers:\s*(.+)/.exec(login?.stderr ?? '')?.[1]?.split(',').map((p) => p.trim()).filter(Boolean) ?? null;
    const piNode = path.join(process.env.LOCALAPPDATA ?? '', 'pi-node', 'current', 'node.exe');
    runs.cli = { version_via_node: viaNode, version_via_launcher: versionCmd, login_unknown_provider: login, providers };
    facts.E17 = { verdict: providers ? 'listed before any sign-in' : 'not listed', providers, exit_code: login?.status ?? null, words: clip(login?.stderr ?? '', 600) };
    facts.E5 = {
      verdict: 'partly answered',
      path_node: { path: process.execPath, version: process.version, starts: ctx.piStarts },
      pi_own_node: { path: piNode, present: fs.existsSync(piNode) },
      app_node: 'in development the app runs the Node on PATH (§11.6), the one above',
      launcher_version: versionCmd,
    };
  }

  // MR.3: pi over host protocol v2. The probe plays the core's side; the adapter starts pi as §5.2 says.
  if (want(ctx, 'pi.v2')) {
    const s = v2Scratch(ctx, 'v2');
    fake.handler = turns({
      'pi-v2': [
        use('write', { path: 'allowed.txt', content: 'allowed\n' }),
        use('bash', { command: 'echo denied > denied.txt' }),
        use(BRIDGE_NAMES.toolPrefix + APP_TOOLS[0].id, MCP_ARGS[APP_TOOLS[0].id]),
        (rec) => say(rec.markers.includes('PROBE_SETTLE_MSG') ? 'PROBE_V2_CHECKED' : 'PROBE_V2_DONE'),
      ],
    });
    const mc = startMiniCore(piV2Init(ctx, s, { prompt: { id: 'm-1', text: turnPrompt('pi-v2', 'Do the steps.') }, settle: { timeout_s: 60 } }), (m, core) => {
      if (m.type !== 'request') return;
      if (m.kind === 'tool_call') core.send({ type: 'reply', id: m.id, ...(m.tool === 'bash' ? { verdict: 'deny', message: 'PROBE_DENY_REASON' } : { verdict: 'allow' }) });
      else if (m.kind === 'app_tool') core.send({ type: 'reply', id: m.id, ok: true, text: 'PROBE_APP_REPLY' });
      else if (m.kind === 'settle') core.send({ type: 'reply', id: m.id, ...(m.continued ? { continue: false } : { continue: true, message: 'PROBE_SETTLE_MSG Check your answer once more.' }) });
    });
    const ended = await outcome(mc.until('the turn end', () => v2Events(mc).some((e) => e.kind === 'turn_end')));
    const run = {
      ended, close: await closeChild(mc.child), messages: mc.messages.map((m) => clip(m)), misfits: mc.misfits, stderr: clip(mc.stderr, 1200),
      files: { allowed: fs.existsSync(path.join(s.wt, 'allowed.txt')), denied: fs.existsSync(path.join(s.wt, 'denied.txt')) },
      model: requestsOf(fake, 'pi-v2').map((r) => ({ key_ok: r.key_ok, model: r.model, thinking: r.thinking, output_config: r.output_config, markers: r.markers, results: r.turn.results.map((x) => ({ is_error: x.is_error, text: clip(x.text, 120) })) })),
      proxy: phaseTraffic(proxy, s.phase), state_left: fs.readdirSync(path.join(s.state, 'secure-ade')),
    };
    runs.v2 = run;
    facts.pi_v2_turn = { ...v2TurnVerdict(mc.messages, run), model_requests: run.model, adapter_exit: run.close };
    const typings = path.join(pkg, '..', 'pi-ai', 'dist', 'types.d.ts');
    const reasons = stopReasonsOf(fs.readFileSync(typings, 'utf8'));
    const adapter = await import(pathToFileURL(PI_ADAPTER).href);
    facts.pi_stop_reasons = { verdict: JSON.stringify(reasons) === JSON.stringify([...adapter.PI_STOP_REASONS]) ? "the adapter's list is pi-ai's" : 'they differ', typings, pi_ai: reasons, adapter: adapter.PI_STOP_REASONS };
  }

  if (want(ctx, 'pi.v2interrupt')) {
    const s = v2Scratch(ctx, 'v2interrupt');
    fake.handler = turns({ 'pi-v2-held': [use('write', { path: 'held.txt', content: 'held\n' })], 'pi-v2-after': [say('PROBE_V2_AFTER')] });
    let held = null;
    const mc = startMiniCore(piV2Init(ctx, s, { prompt: { id: 'm-1', text: turnPrompt('pi-v2-held', 'Write one file.') } }), (m) => {
      if (m.type === 'request' && m.kind === 'tool_call') held ??= m;
    });
    const asked = await outcome(mc.until('the held decision', () => held));
    await sleep(LIMITS.gateHoldMs);
    mc.send({ type: 'command', id: 'c-1', op: 'interrupt' });
    mc.send({ type: 'command', id: 'c-2', op: 'interrupt' });
    const interrupted = await outcome(mc.until('the interrupted turn', () => v2Events(mc).some((e) => e.kind === 'turn_end') && mc.messages.filter((m) => m.type === 'reply').length >= 2));
    if (held) mc.send({ type: 'reply', id: held.id, verdict: 'allow' });
    await sleep(LIMITS.gateHoldMs);
    const heldRequests = requestsOf(fake, 'pi-v2-held').length;
    mc.send({ type: 'user_message', id: 'm-2', text: turnPrompt('pi-v2-after', 'Go on.'), mode: 'queue' });
    const next = await outcome(mc.until('the next turn', () => v2Events(mc).filter((e) => e.kind === 'turn_end').length >= 2));
    const run = {
      asked, interrupted, next, close: await closeChild(mc.child), held_id: held?.id ?? null, messages: mc.messages.map((m) => clip(m)), misfits: mc.misfits, stderr: clip(mc.stderr, 1200),
      held_written: fs.existsSync(path.join(s.wt, 'held.txt')), held_turn_requests: heldRequests, after_requests: requestsOf(fake, 'pi-v2-after').length, proxy: phaseTraffic(proxy, s.phase),
    };
    runs.v2interrupt = run;
    facts.pi_v2_interrupt = v2InterruptVerdict(mc.messages, run);
  }

  if (want(ctx, 'pi.v2probe')) {
    const probes = {};
    for (const [name, model] of [['v2probe-none', ''], ['v2probe-model', MODELS.claude]]) {
      const s = v2Scratch(ctx, name);
      const before = fake.requests.length;
      const mc = startMiniCore(piV2Init(ctx, s, {
        mode: 'probe', task: { id: `probe-${name}` }, app_tools: [], system_append: '', prompt: { id: 'm-p', text: '' },
        model: { id: model, reasoning: false, efforts: [], fast: false },
        controls: { effort: null, max_effort: null, thinking: 'adaptive', fast: false, workflows: { on: false, max_agents: 1 }, background: true },
      }), null);
      const code = await outcome(withTimeout(mc.exited, LIMITS.startMs, 'the probe'));
      await sleep(LIMITS.idleWatchMs);
      probes[name] = { model, code, messages: mc.messages, misfits: mc.misfits, model_requests: fake.requests.length - before, proxy: phaseTraffic(proxy, s.phase), stderr: clip(mc.stderr, 600) };
    }
    runs.v2probe = probes;
    const ok = (p) => p.code.ok && p.code.value === 0 && p.messages.length === 1 && p.messages[0].type === 'ready' && p.misfits.length === 0 && p.model_requests === 0 && p.proxy === 0
      && JSON.stringify(p.messages[0].models.map((m) => m.id)) === JSON.stringify(p.model ? [p.model] : []);
    facts.pi_v2_probe = { verdict: Object.values(probes).every(ok) ? 'passes: ready with the models, no model request, the end' : 'fails', ...probes };
  }
}

// ---------------------------------------------------------------------------------------------
// MR.3: host protocol v2's core side in small, for pi's adapter (the kit's mini-core comes with
// MR.4): an adapter started as the core starts it, its `init`, the scenario's answers, and every
// message it writes held to the protocol's JSON Schema.

export const PI_ADAPTER = path.join(ROOT, 'adapters', 'pi', 'main.ts');
export const V2_SCHEMA = path.join(ROOT, 'crates', 'ade-core', 'protocol', 'host-v2.schema.json');
let v2Schema = null;
/** null when `v` fits `schema` (the subset of JSON Schema the protocol's schema uses, as host.rs and
 *  tests/adapter-framing.test.mjs check it), else why not. `$ref`s resolve in `defs`. */
export function fits(defs, schema, v, at = '$') {
  if (schema.$ref) return fits(defs, defs[schema.$ref.replace('#/$defs/', '')], v, at);
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const is = (t) => ({ object: v !== null && typeof v === 'object' && !Array.isArray(v), array: Array.isArray(v), string: typeof v === 'string', integer: Number.isInteger(v), number: typeof v === 'number', boolean: typeof v === 'boolean', null: v === null })[t];
    if (!types.some(is)) return `${at}: not ${types.join('|')}`;
  }
  if ('const' in schema && v !== schema.const) return `${at}: not ${JSON.stringify(schema.const)}`;
  if (schema.enum && !schema.enum.includes(v)) return `${at}: not one of ${schema.enum}`;
  if (schema.minimum !== undefined && typeof v === 'number' && v < schema.minimum) return `${at}: below ${schema.minimum}`;
  if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of schema.required ?? []) if (!(k in v)) return `${at}: no ${k}`;
    for (const [k, x] of Object.entries(v)) {
      const p = schema.properties?.[k] ?? (schema.additionalProperties && typeof schema.additionalProperties === 'object' ? schema.additionalProperties : null);
      const why = p && fits(defs, p, x, `${at}.${k}`);
      if (why) return why;
    }
  }
  if (schema.items && Array.isArray(v)) for (const [i, x] of v.entries()) { const why = fits(defs, schema.items, x, `${at}[${i}]`); if (why) return why; }
  if (schema.anyOf && !schema.anyOf.some((s) => fits(defs, s, v, at) === null)) return `${at}: none of anyOf`;
  if (schema.oneOf) {
    const n = schema.oneOf.filter((s) => fits(defs, s, v, at) === null).length;
    if (n !== 1) return `${at}: ${n} of oneOf: ${clip(v, 200)}`;
  }
  return null;
}
/** Why an adapter's message does not fit the protocol, or null. */
export function adapterMisfit(m) {
  v2Schema ??= readJson(V2_SCHEMA);
  return fits(v2Schema.$defs, v2Schema.$defs.AdapterMessage, m);
}
const v2Events = (mc) => mc.messages.filter((m) => m.type === 'event').map((m) => m.event);
/** The proxy's traffic in one phase (none expected: the gateway is on 127.0.0.1). */
const phaseTraffic = (proxy, phase) => proxy.connects.filter((c) => c.phase === phase).length + proxy.plain.filter((c) => c.phase === phase).length;
/** A scenario's folders (a seeded work tree, the task's state folder) and its phase for the fake model and the proxy. */
function v2Scratch(ctx, name) {
  const dir = fresh(path.join(ctx.piDir, name));
  const s = { name, dir, wt: seedTree(path.join(dir, 'wt')), state: fresh(path.join(dir, 'state')), phase: 'pi.' + name };
  ctx.fake.phase = ctx.proxy.phase = s.phase;
  return s;
}
/** A task's `init` for pi as the core would write it (§3.4, §5.2): gateway mode at the fake model, the probe's key as
 *  the task's token, the recording proxy, pi's rpc-entry.js on this Node, the probe's app tool. */
function piV2Init(ctx, s, more = {}) {
  return {
    type: 'init', protocol: { major: 2, minor: 0 }, mode: 'task', task: { id: `probe-${s.name}` },
    runtime: { id: 'pi', exe: ctx.piRpc, version: ctx.report.pins.pi.version, runner: process.execPath, launch: { args: [], env: {} }, isolation: { loads: [] }, state_dir: s.state },
    cwd: s.wt,
    auth: { mode: 'gateway', base_url: ctx.fake.url, token: ctx.fake.key, format: 'anthropic', provider: { id: 'anthropic', name: 'Anthropic', third_party: false } },
    restrictions: { off: [], contain: [] },
    proxy: { url: ctx.proxy.url, no_proxy: NO_PROXY.split(',') },
    model: { id: MODELS.claude, context_window: 200_000, reasoning: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], fast: false },
    prompt: { id: 'm-1', text: '' },
    system_append: 'PROBE_SYSTEM_APPEND This session is a probe of host protocol v2.',
    app_tools: APP_TOOLS.map((t) => ({ id: t.id, description: t.description, input_schema: t.input_schema, read_only: true, slow: false, ends_stage: false })),
    controls: { effort: 'high', max_effort: null, thinking: 'adaptive', fast: false, workflows: { on: false, max_agents: 1 }, background: true },
    limits: { max_turns: null, max_spend_usd: null }, web: false, env: {}, line_max: 16 * 1024 * 1024,
    ...more,
  };
}
/** The adapter started as the core starts it (Node, from the adapters' folder), its `init` written, `answer(m, mc)`
 *  called with each message it writes; every message is kept and held to the schema. */
function startMiniCore(init, answer) {
  const child = launch(process.execPath, [PI_ADAPTER], { cwd: path.dirname(path.dirname(PI_ADAPTER)), stdio: ['pipe', 'pipe', 'pipe'] });
  const mc = { child, messages: [], misfits: [], stderr: '' };
  mc.send = (m) => { if (!child.stdin.destroyed) child.stdin.write(encodeLine(m)); };
  const reader = lineReader((line) => {
    let m;
    try { m = JSON.parse(line); } catch { mc.messages.push({ unparsed: clip(line, 200) }); return; }
    mc.messages.push(m);
    const why = adapterMisfit(m);
    if (why) mc.misfits.push(why);
    answer?.(m, mc);
  });
  child.stdout.on('data', (c) => reader.push(c));
  child.stdout.on('end', () => reader.end());
  child.stderr.on('data', (d) => { mc.stderr = (mc.stderr + d).slice(-4000); });
  child.stdin.on('error', () => {});
  mc.exited = new Promise((r) => child.on('exit', (code) => r(code)));
  mc.until = (what, ok, ms = LIMITS.turnMs) => withTimeout(waitUntil(ok, ms), ms + 1000, what);
  mc.send(init);
  return mc;
}
/** pi-ai's StopReason union, from its typings (`export type StopReason = "…" | …;`). */
export function stopReasonsOf(dts) {
  const m = /export type StopReason = ([^;]+);/.exec(dts);
  return m ? m[1].split('|').map((s) => s.trim().replace(/^"|"$/g, '')) : null;
}
/** The turn of pi.v2 (MR.3's "Done when"), read from the adapter's messages and what the fake model and the work tree
 *  saw: each check by name, and the ones that failed. */
export function v2TurnVerdict(messages, run) {
  const events = messages.filter((m) => m.type === 'event').map((m) => m.event);
  const reqs = messages.filter((m) => m.type === 'request');
  const resultOf = (tool) => {
    const g = reqs.find((r) => r.kind === 'tool_call' && r.tool === tool);
    return g ? events.find((e) => e.kind === 'result' && e.call_id === g.call_id) : undefined;
  };
  const end = events.find((e) => e.kind === 'turn_end');
  const usage = events.filter((e) => e.kind === 'usage');
  const app = BRIDGE_NAMES.toolPrefix + APP_TOOLS[0].id;
  const checks = {
    ready_first: messages[0]?.type === 'ready' && messages[0].protocol?.major === 2,
    gate_allowed: resultOf('write')?.is_error === false && run.files.allowed,
    gate_denied: resultOf('bash')?.is_error === true && resultOf('bash').preview.includes('PROBE_DENY_REASON') && !run.files.denied,
    app_tool: reqs.some((r) => r.kind === 'app_tool' && r.tool_id === APP_TOOLS[0].id) && resultOf(app)?.preview === 'PROBE_APP_REPLY',
    text: events.some((e) => e.kind === 'text' && e.text.includes('PROBE_V2_CHECKED')),
    usage: usage.length > 0 && usage.length === run.model.length
      && usage.every((u) => u.final === true && u.tokens.input === FAKE_USAGE.input_tokens && u.tokens.output === FAKE_USAGE.output_tokens),
    settle: reqs.filter((r) => r.kind === 'settle').map((r) => r.continued).join() === 'false,true',
    turn_end: end?.reason === 'completed' && end.is_error === false && events.indexOf(end) > events.findLastIndex((e) => e.kind === 'usage'),
    model_saw_the_answers: ['PROBE_DENY_REASON', 'PROBE_APP_REPLY', 'PROBE_SETTLE_MSG'].every((k) => run.model.some((r) => r.markers.includes(k))),
    the_key_only: run.model.length > 0 && run.model.every((r) => r.key_ok),
    no_other_traffic: run.proxy === 0,
    schema: run.misfits.length === 0 && !messages.some((m) => m.unparsed !== undefined),
  };
  const failed = Object.keys(checks).filter((k) => !checks[k]);
  return { verdict: failed.length ? `fails: ${failed.join(', ')}` : 'passes', checks };
}
/** pi.v2interrupt: the waiting request withdrawn before the interrupted turn ends, both interrupts answered alike, the
 *  call never run and no model request after it, then the next message's turn. */
export function v2InterruptVerdict(messages, run) {
  const ends = messages.filter((m) => m.event?.kind === 'turn_end').map((m) => m.event);
  const cancel = messages.findIndex((m) => m.type === 'cancel' && m.id === run.held_id);
  const firstEnd = messages.findIndex((m) => m.event?.kind === 'turn_end');
  const replies = messages.filter((m) => m.type === 'reply');
  const checks = {
    withdrawn_first: run.held_id !== null && cancel >= 0 && cancel < firstEnd,
    interrupted: ends[0]?.reason === 'interrupted',
    receipts: replies.length === 2 && replies.every((r) => r.ok === true && JSON.stringify(r.data) === JSON.stringify({ queued: 0, running: [] })),
    never_ran: !run.held_written,
    no_request_after: run.held_turn_requests === 1,
    next_turn: ends[1]?.reason === 'completed' && run.after_requests >= 1,
    no_other_traffic: run.proxy === 0,
    schema: run.misfits.length === 0,
  };
  const failed = Object.keys(checks).filter((k) => !checks[k]);
  return { verdict: failed.length ? `fails: ${failed.join(', ')}` : 'passes', checks };
}

/** E9's verdict from the runtimes probed so far: which sent the proxy URL's credentials. */
export function e9(fact) {
  const { verdict: _old, ...byRuntime } = fact;
  const honoured = Object.entries(byRuntime).filter(([, u]) => u.credentials_match).map(([k]) => k);
  const not = Object.entries(byRuntime).filter(([, u]) => !u.credentials_match).map(([k]) => k);
  return { verdict: `the proxy URL's credentials sent by: ${honoured.join(', ') || 'none'}${not.length ? `; not by: ${not.join(', ')}` : ''}`, ...byRuntime };
}
async function waitUntil(pred, ms) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error('condition not met in time');
    await sleep(250);
  }
}

// ---------------------------------------------------------------------------------------------
// OpenCode over ACP v1 (E9, E10, E18, its tools). A minimal ACP client: it serves fs inside the
// work tree, answers permission requests as each scenario says, and records the session updates.

/** OpenCode's configuration for a run: the anthropic provider at the fake model, a model the
 *  provider lists, and the scenario's own fields. */
function ocConfig(ctx, extra = {}, model = MODELS.opencode, baseURL = ctx.fake.url + '/v1') {
  return {
    ...OPENCODE_QUIET, model: `anthropic/${model}`,
    providers: { anthropic: { settings: { baseURL, apiKey: '{env:ADE_PROBE_KEY}' }, models: { [model]: { name: 'Probe model' } } } },
    ...extra,
  };
}
const sample = (schema) => (schema?.enum?.[0] ?? ({ string: 'probe', number: 1, integer: 1, boolean: false, array: [], object: {} })[schema?.type] ?? 'probe');
/** The arguments the probe passes to the MCP stub's tools. */
export const MCP_ARGS = { memory_search: { query: 'probe' }, slow_check: { check: 'probe' } };
/** A call of one kind, rendered with the tools the request offers (the kit's renderer in small).
 *  Kinds: read, write, bash, an MCP tool by name, and for a runtime that reaches MCP tools through
 *  a code tool (OpenCode's Code Mode `execute`): `search:<tool>`, then `call:<tool>` with the path
 *  the search returned (the last tool result). */
export function renderCall(tools, kind, files, results = []) {
  const by = (re) => tools.find((t) => re.test(t.name));
  const keys = (t) => Object.keys(t?.input_schema?.properties ?? {});
  const key = (t, re) => keys(t).find((k) => re.test(k));
  const fill = (t, input) => {
    for (const k of t.input_schema?.required ?? []) if (!(k in input)) input[k] = sample(t.input_schema.properties?.[k]);
    return use(t.name, input);
  };
  const [verb, toolName] = kind.split(':');
  const exec = by(/^execute$/i);
  if (kind === 'code_fetch') return exec ? use(exec.name, { code: `const r = await fetch(${JSON.stringify(files.url)}); return r.status` }) : null;
  // A call of a tool by name whether the request offers it or not (a model may name a tool it was not given).
  if (verb === 'force') return use(toolName, { command: files.command });
  if (toolName) {
    if (!exec) return null;
    if (verb === 'search') return use(exec.name, { code: `return await search(${JSON.stringify(toolName)})` });
    const found = new RegExp(`"path"\\s*:\\s*"(?:tools\\.)?([^"]*${toolName}[^"]*)"`).exec(results.at(-1)?.text ?? '');
    if (!found) return null;
    const access = found[1].split('.').map((s) => `[${JSON.stringify(s)}]`).join('');
    return use(exec.name, { code: `return await tools${access}(${JSON.stringify(MCP_ARGS[toolName])})` });
  }
  const t = { read: by(/^read$/i) ?? by(/read/i), write: by(/^write$/i) ?? by(/write/i), bash: by(/^bash$/i) ?? by(/shell|bash|command/i),
    webfetch: by(/^web_?fetch$/i) }[kind] ?? by(new RegExp(`(^|_)${kind}$`));
  if (!t) return null;
  switch (kind) {
    case 'read': return fill(t, { [key(t, /path|file/i)]: files.read });
    case 'write': return fill(t, { [key(t, /path|file/i)]: files.write, [key(t, /content|text/i)]: 'written by the probe\n' });
    case 'bash': return fill(t, { [key(t, /command|cmd/i)]: files.command });
    case 'webfetch': return fill(t, { [key(t, /url/i)]: files.url });
    default: return fill(t, { ...MCP_ARGS[kind] });
  }
}
function slimUpdate(u) {
  const base = { kind: u.sessionUpdate, at: Date.now() };
  switch (u.sessionUpdate) {
    case 'tool_call': return { ...base, id: u.toolCallId, title: clip(u.title ?? '', 160), tool_kind: u.kind ?? null, status: u.status ?? null, raw: clip(u.rawInput ?? null, 300), meta: clip(u._meta ?? null, 200) };
    case 'tool_call_update': return { ...base, id: u.toolCallId, status: u.status ?? null, content: clip(u.content ?? null, 300), raw_output: clip(u.rawOutput ?? null, 200) };
    case 'usage_update': return { ...base, used: u.used ?? null, size: u.size ?? null, cost: u.cost ?? null, keys: Object.keys(u) };
    case 'agent_message_chunk':
    case 'agent_thought_chunk': return { ...base, text: clip(u.content?.text ?? '', 120) };
    default: return { ...base, data: clip(u, 300) };
  }
}
/** One OpenCode session over ACP: initialize, session/new, one prompt; then the process is closed
 *  and any background server it left is stopped. */
async function runOpenCode(ctx, o) {
  const dir = fresh(path.join(ctx.ocDir, o.name));
  const home = Object.fromEntries(['cfg', 'data', 'cache', 'state'].map((k) => [k, fresh(path.join(dir, 'home', k))]));
  const wt = seedTree(path.join(dir, 'wt'));
  for (const [f, body] of Object.entries(o.projectFiles ?? {})) fs.writeFileSync(path.join(wt, f), typeof body === 'string' ? body : JSON.stringify(body, null, 1));
  if (o.globalConfig) writeJson(path.join(home.cfg, 'opencode', 'opencode.json'), o.globalConfig);
  let explicit = null;
  if (o.explicitConfig) { explicit = path.join(dir, 'explicit.json'); writeJson(explicit, o.explicitConfig); }
  const mcpLog = path.join(dir, 'mcp-log.jsonl');
  const stub = { command: process.execPath, args: [SELF, '--mcp-stub'], env: { ADE_PROBE_MCP_LOG: mcpLog, ADE_PROBE_MCP_SLOW_S: String(LIMITS.slowToolS) } };
  const content = typeof o.content === 'function' ? o.content(stub) : o.content;
  const env = baseEnv({
    XDG_CONFIG_HOME: home.cfg, XDG_DATA_HOME: home.data, XDG_CACHE_HOME: home.cache, XDG_STATE_HOME: home.state, ...OPENCODE_ENV,
    ADE_PROBE_KEY: ctx.fake.key, ...proxyEnv(ctx.proxy),
    ...(content ? { OPENCODE_CONFIG_CONTENT: JSON.stringify(content) } : {}), ...(explicit ? { OPENCODE_CONFIG: explicit } : {}),
  });
  ctx.fake.phase = ctx.proxy.phase = 'oc.' + o.name;
  ctx.fake.needles = OPENCODE_NEEDLES;
  const files = { read: path.join(wt, 'a.txt'), write: path.join(wt, 'w.txt'), command: 'echo PROBE_OC > b.txt', url: `https://${UNREACHABLE_HOST}/` };
  const stepsOf = Object.fromEntries(o.turns.map((t) => [t.turn, t.steps]));
  ctx.fake.handler = (rec) => {
    // A request without tools (OpenCode's title request) is not a step of a turn.
    const steps = stepsOf[rec.turn.name];
    if (!steps || !rec.tools_sig) return undefined;
    const kind = steps[rec.turn.results.length];
    if (!kind) return say(`${rec.turn.name} done`);
    const step = renderCall(ctx.fake.toolSets[rec.tools_sig], kind, files, rec.turn.results);
    if (!step) { run.render_gaps.push(kind); return say(`no tool for ${kind}`); }
    return step;
  };
  const run = { name: o.name, permissions: [], fs: [], updates: [], other_requests: [], render_gaps: [], prompts: [], stderr: '' };
  const t0 = Date.now();
  const child = launch(ctx.ocExe, ['acp'], { cwd: wt, env, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stderr.on('data', (d) => { run.stderr = (run.stderr + d).slice(-4000); });
  const peer = new JsonRpcPeer(child, {
    onRequest: (method, p) => {
      if (method === 'session/request_permission') {
        const entry = { at: Date.now() - t0, tool_call: slimUpdate({ sessionUpdate: 'tool_call', ...p.toolCall }), options: (p.options ?? []).map((x) => ({ kind: x.kind, name: x.name })) };
        const choice = (o.decide ?? (() => 'allow_once'))(p);
        entry.answer = choice;
        run.permissions.push(entry);
        if (choice === 'cancelled') return { outcome: { outcome: 'cancelled' } };
        return { outcome: { outcome: 'selected', optionId: p.options.find((x) => x.kind === choice).optionId } };
      }
      if (method === 'fs/read_text_file') {
        run.fs.push({ method, path: p.path, line: p.line ?? null, limit: p.limit ?? null });
        if (!isInside(p.path, wt)) throw new Error('outside the work tree');
        return { content: fs.readFileSync(p.path, 'utf8') };
      }
      if (method === 'fs/write_text_file') {
        run.fs.push({ method, path: p.path, chars: p.content?.length ?? 0 });
        if (!isInside(p.path, wt)) throw new Error('outside the work tree');
        fs.writeFileSync(p.path, p.content);
        return {};
      }
      run.other_requests.push(method);
      throw new Error(`Method not found: ${method}`);
    },
    onNotification: (method, p) => { if (method === 'session/update') run.updates.push(slimUpdate(p.update)); else run.other_requests.push('notification:' + method); },
  });
  run.initialize = await outcome(withTimeout(peer.request('initialize', {
    protocolVersion: 1, clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false, auth: { terminal: true } },
    clientInfo: { name: 'secure-ade-probe', version: '0.0.1' },
  }), LIMITS.startMs, 'initialize'));
  const mcpServers = o.mcp === 'acp' ? [{ name: APP_SERVER, command: stub.command, args: stub.args, env: Object.entries(stub.env).map(([name, value]) => ({ name, value })) }] : [];
  run.session = await outcome(withTimeout(peer.request('session/new', { cwd: wt, mcpServers }), LIMITS.startMs, 'session/new'));
  if (run.session.ok) {
    const sessionId = run.session.value.sessionId;
    for (const t of o.turns) {
      const started = Date.now();
      const prompt = peer.request('session/prompt', { sessionId, prompt: [{ type: 'text', text: turnPrompt(t.turn, 'Do the steps.') }] });
      if (o.cancelWhen) {
        await outcome(waitUntil(o.cancelWhen, LIMITS.proxyWaitMs));
        await sleep(LIMITS.gateHoldMs);
        peer.notify('session/cancel', { sessionId });
      }
      const result = await outcome(withTimeout(prompt, o.promptMs ?? LIMITS.turnMs, 'session/prompt'));
      run.prompts.push({ turn: t.turn, result, ms: Date.now() - started });
    }
  }
  run.end = await closeChild(child);
  run.bad_lines = peer.bad;
  run.leftover = await stopOpenCodeLeftovers(ctx, env);
  run.mcp_log = fs.existsSync(mcpLog) ? fs.readFileSync(mcpLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  run.files = Object.fromEntries(['w.txt', 'b.txt'].map((f) => [f, fs.existsSync(path.join(wt, f))]));
  run.stderr = clip(run.stderr, 1500);
  run.requests = ctx.fake.requests.filter((r) => r.phase === ctx.fake.phase).map((r) => ({ path: r.path, model: r.model, turn: r.turn.name, results: r.turn.results,
    tools: r.tool_names.length, markers: r.markers, around: r.around, key_ok: r.key_ok, reply: r.reply }));
  run.proxy = { ...proxyUse(ctx.proxy.connects.filter((c) => c.phase === ctx.fake.phase)), plain: ctx.proxy.plain.filter((c) => c.phase === ctx.fake.phase) };
  ctx.fake.needles = [];
  return run;
}
/** OpenCode processes left running after a session (a background server, §5.3): stopped with
 *  `opencode service stop` under the session's own folders, then by id. Only ids that were not
 *  running when the probe began are touched. */
async function stopOpenCodeLeftovers(ctx, env) {
  const fresh = () => pidsOf(path.basename(ctx.ocExe)).filter((p) => !ctx.ocBaseline.includes(p));
  const left = fresh();
  if (!left.length) return { left: [] };
  const stop = runOnce(ctx.ocExe, ['service', 'stop'], { env });
  await sleep(LIMITS.gateHoldMs);
  const still = fresh();
  for (const pid of still) spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true });
  return { left, service_stop: stop, killed: still };
}
async function partOpenCode(ctx) {
  const { args, report } = ctx;
  if (!args.opencode) return notRun(ctx, ['E10', 'E18'], 'no --opencode given');
  ctx.ocExe = path.resolve(args.opencode);
  ctx.ocDir = fresh(path.join(ctx.out, 'oc'));
  ctx.ocBaseline = pidsOf(path.basename(ctx.ocExe));
  const venv = baseEnv({ ...OPENCODE_ENV, XDG_CONFIG_HOME: fresh(path.join(ctx.ocDir, 'v', 'cfg')), XDG_DATA_HOME: fresh(path.join(ctx.ocDir, 'v', 'data')),
    XDG_CACHE_HOME: fresh(path.join(ctx.ocDir, 'v', 'cache')), XDG_STATE_HOME: fresh(path.join(ctx.ocDir, 'v', 'state')), ...proxyEnv(ctx.proxy) });
  report.pins.opencode = { exe: ctx.ocExe, size: fs.statSync(ctx.ocExe).size, sha256: await sha256File(ctx.ocExe), version: runOnce(ctx.ocExe, ['--version'], { env: venv }).stdout,
    running_before: ctx.ocBaseline };
  const runs = (report.runs.oc = {});
  const facts = report.facts;
  const toolsOf = (name) => {
    const r = ctx.fake.requests.find((x) => x.phase === 'oc.' + name && x.tools_sig);
    return r ? ctx.fake.toolSets[r.tools_sig] : null;
  };

  if (want(ctx, 'oc.basic')) {
    // Every tool asks (the ask rule last); the MCP stub through ACP, reached by the model through
    // Code Mode's execute; a second prompt, to see whether the Code Mode catalog reaches the model then.
    runs.basic = await runOpenCode(ctx, { name: 'basic', mcp: 'acp', content: ocConfig(ctx, { permissions: OPENCODE_ASK_ALL }),
      turns: [{ turn: 'oc-basic', steps: ['read', 'write', 'bash', 'search:memory_search', 'call:memory_search'] },
        { turn: 'oc-basic-2', steps: ['search:memory_search', 'call:memory_search', 'code_fetch', 'webfetch'] }],
      projectFiles: { 'AGENTS.md': 'PROBE_AGENTS_MD Project notes.\n', 'CLAUDE.md': 'PROBE_CLAUDE_MD Project notes.\n' } });
    const tools = toolsOf('basic') ?? [];
    writeJson(path.join(ctx.out, 'tools-opencode.json'), { runtime: 'opencode', version: report.pins.opencode.version, tools, keys: toolKeys(tools) });
  }
  if (want(ctx, 'oc.defaults')) {
    runs.defaults = await runOpenCode(ctx, { name: 'defaults', mcp: 'none', content: ocConfig(ctx), turns: [{ turn: 'oc-defaults', steps: ['read', 'write', 'bash'] }] });
  }
  if (want(ctx, 'oc.deny')) {
    // A deny rule for the shell after the ask rule (last match wins, W22): is the shell still
    // offered, and what happens to a call of it all the same; the write is rejected once at the
    // ask, to see what reject_once does.
    const tools = toolsOf('basic') ?? toolsOf('defaults') ?? [];
    const shellTool = tools.find((t) => /^(bash|shell)$/i.test(t.name))?.name;
    runs.deny = await runOpenCode(ctx, { name: 'deny', mcp: 'none',
      content: ocConfig(ctx, { permissions: [...OPENCODE_ASK_ALL, { action: shellTool, resource: '*', effect: 'deny' }] }),
      turns: [{ turn: 'oc-deny', steps: ['write'] }, { turn: 'oc-deny-2', steps: [`force:${shellTool}`] }],
      decide: (p) => (JSON.stringify(p.toolCall).includes('w.txt') ? 'reject_once' : 'allow_once') });
    runs.deny.rule_action = shellTool;
    runs.deny.shell_offered = (toolsOf('deny') ?? []).some((t) => t.name === shellTool);
  }
  if (want(ctx, 'oc.precedence')) {
    const sources = ['global', 'explicit', 'content', 'project'];
    const cfgFor = (src) => ocConfig(ctx, {}, `probe-${src}`);
    const order = [];
    let left = [...sources];
    for (let i = 0; i < sources.length - 1; i++) {
      const name = `precedence-${i + 1}`;
      const has = (s) => left.includes(s);
      const r = await runOpenCode(ctx, { name, mcp: 'none', turns: [{ turn: 'oc-precedence', steps: [] }],
        globalConfig: has('global') ? cfgFor('global') : null, explicitConfig: has('explicit') ? cfgFor('explicit') : null,
        content: has('content') ? cfgFor('content') : null, projectFiles: has('project') ? { 'opencode.json': cfgFor('project') } : {} });
      const model = r.requests.find((x) => x.turn === 'oc-precedence' && x.tools)?.model ?? null;
      const winner = sources.find((s) => model === `probe-${s}`) ?? null;
      runs[name] = { sources: [...left], model, winner, prompts: r.prompts, stderr: r.stderr };
      if (!winner) break;
      order.push(winner);
      left = left.filter((s) => s !== winner);
    }
    if (order.length === sources.length - 1) order.push(left[0]);
    runs.precedence = { highest_first: order };
  }
  if (want(ctx, 'oc.slow')) {
    const slowRun = async (name, extra, mcpMode) => {
      const r = await runOpenCode(ctx, { name, mcp: mcpMode, content: (stub) => ocConfig(ctx, { permissions: OPENCODE_ASK_ALL, ...extra(stub) }),
        turns: [{ turn: 'oc-slow', steps: ['search:slow_check', 'call:slow_check'] }], promptMs: LIMITS.slowToolS * 1000 + LIMITS.turnMs });
      const call = r.mcp_log.find((e) => e.ev === 'call' && e.name === 'slow_check');
      const reply = r.mcp_log.find((e) => e.ev === 'reply' && e.name === 'slow_check');
      const done = r.updates.filter((u) => u.kind === 'tool_call_update' && /completed|failed/.test(String(u.status))).at(-1);
      const result = r.requests.filter((x) => x.turn === 'oc-slow').at(-1);
      return { stub_called: !!call, stub_replied: !!reply, tool_end_after_s: call && done ? Math.round((done.at - call.at) / 100) / 10 : null,
        tool_end: done ?? null, model_result: result ?? null, slow_done_reached_model: result?.markers.includes('PROBE_SLOW_DONE') ?? false,
        permissions: r.permissions, render_gaps: r.render_gaps, prompts: r.prompts, stderr: r.stderr };
    };
    runs.slow_default = await slowRun('slow-default', () => ({}), 'acp');
    if (!runs.slow_default.slow_done_reached_model) {
      runs.slow_raised_acp = await slowRun('slow-raised-acp', () => ({ mcp: { timeout: { execution: LIMITS.raisedToolMs } } }), 'acp');
      runs.slow_raised_config = await slowRun('slow-raised-config', (stub) => ({ mcp: { servers: { [APP_SERVER]: { type: 'local', command: [stub.command, ...stub.args], environment: stub.env, timeout: { execution: LIMITS.raisedToolMs } } } } }), 'none');
    }
    facts.E18 = { verdict: runs.slow_default.slow_done_reached_model ? `no limit hit at ${LIMITS.slowToolS} s` : 'a limit cut the call short',
      default: runs.slow_default, raised_through_acp: runs.slow_raised_acp ?? null, raised_in_config: runs.slow_raised_config ?? null };
  }
  if (want(ctx, 'oc.proxy')) {
    const phase = 'oc.proxy';
    const r = await runOpenCode(ctx, { name: 'proxy', mcp: 'none', content: ocConfig(ctx, {}, MODELS.opencode, `https://${UNREACHABLE_HOST}/v1`),
      turns: [{ turn: 'oc-proxy', steps: [] }], cancelWhen: () => ctx.proxy.connects.some((c) => c.phase === phase), promptMs: LIMITS.turnMs });
    runs.proxy = { use: proxyUse(ctx.proxy.connects.filter((c) => c.phase === phase)), prompts: r.prompts, stderr: r.stderr };
    facts.E9 = e9({ ...facts.E9, opencode: runs.proxy.use });
  }
  facts.E10 = openCodeE10(runs);
}
/** E10's sub-answers, from the OpenCode runs. */
function openCodeE10(runs) {
  const b = runs.basic;
  const view = (run) => run && {
    initialize: run.initialize,
    session: run.session?.ok ? { keys: Object.keys(run.session.value ?? {}), config_options: clip(run.session.value?.configOptions ?? null, 1500), modes: clip(run.session.value?.modes ?? null, 400), models: clip(run.session.value?.models ?? null, 400) } : run.session,
    prompts: run.prompts, permissions: run.permissions, fs: run.fs, files: run.files, mcp_log: run.mcp_log.filter((e) => e.ev !== 'start'),
    update_kinds: [...new Set(run.updates.map((u) => u.kind))], usage_updates: run.updates.filter((u) => u.kind === 'usage_update').slice(-3),
    tool_calls: run.updates.filter((u) => u.kind === 'tool_call'), tool_ends: run.updates.filter((u) => u.kind === 'tool_call_update' && /completed|failed/.test(String(u.status))),
    requests: run.requests, leftover: run.leftover, render_gaps: run.render_gaps, stderr: run.stderr, other_requests: run.other_requests,
  };
  return {
    verdict: 'recorded; docs/runtime-notes.md reads it',
    reached_fake_model: !!b?.requests.some((r) => r.key_ok && r.turn === 'oc-basic'),
    basic_ask_all: view(b), defaults: view(runs.defaults), deny: runs.deny && { ...view(runs.deny), rule_action: runs.deny.rule_action, shell_offered: runs.deny.shell_offered },
    precedence: runs.precedence ?? null, precedence_runs: Object.fromEntries(Object.entries(runs).filter(([k]) => k.startsWith('precedence-'))),
    project_context: b ? { agents_md: b.requests.some((r) => r.markers.includes('PROBE_AGENTS_MD')), claude_md: b.requests.some((r) => r.markers.includes('PROBE_CLAUDE_MD')) } : null,
  };
}

// ---------------------------------------------------------------------------------------------
// The install console (E14) and WinGet (E13).

/** The check that runs inside the new PowerShell console: what pi's installer tests
 *  ([Console]::IsInputRedirected, IsOutputRedirected, TERM; W28), whether Read-Host and
 *  [Console]::ReadKey read what is typed (keys written into the console's own input), and what a
 *  Node program started in the same console sees (pi auth login needs stdin and stdout TTYs). */
function consoleCheckScript(out, node, ttyJs, nodeOut) {
  return [
    '$r = [ordered]@{}',
    '$r.input_redirected = [Console]::IsInputRedirected',
    '$r.output_redirected = [Console]::IsOutputRedirected',
    '$r.error_redirected = [Console]::IsErrorRedirected',
    '$r.term = "$env:TERM"',
    '$r.user_interactive = [Environment]::UserInteractive',
    '$r.host_name = $Host.Name',
    'try {',
    "Add-Type -Namespace Probe -Name Con -MemberDefinition @'",
    '[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();',
    '[DllImport("kernel32.dll")] public static extern IntPtr GetStdHandle(int which);',
    '[DllImport("kernel32.dll")] public static extern bool WriteConsoleInputW(IntPtr h, INPUT_RECORD[] records, int count, out int written);',
    '[StructLayout(LayoutKind.Explicit)] public struct INPUT_RECORD { [FieldOffset(0)] public ushort EventType; [FieldOffset(4)] public int KeyDown; [FieldOffset(8)] public ushort RepeatCount; [FieldOffset(10)] public ushort VirtualKeyCode; [FieldOffset(12)] public ushort VirtualScanCode; [FieldOffset(14)] public ushort UnicodeChar; [FieldOffset(16)] public uint ControlKeyState; }',
    "'@",
    '$r.console_window = ([Probe.Con]::GetConsoleWindow() -ne [IntPtr]::Zero)',
    '} catch { $r.add_type_error = "$_" }',
    'function Send-ProbeKeys([string]$s) {',
    '  $recs = New-Object "Probe.Con+INPUT_RECORD[]" ($s.Length * 2)',
    '  for ($i = 0; $i -lt $s.Length; $i++) {',
    '    $c = [int][char]$s[$i]',
    '    $vk = if ($c -eq 13) { 13 } else { [int][char]([string]$s[$i]).ToUpper() }',
    '    for ($d = 0; $d -lt 2; $d++) {',
    '      $k = New-Object "Probe.Con+INPUT_RECORD"',
    '      $k.EventType = 1; $k.KeyDown = 1 - $d; $k.RepeatCount = 1; $k.VirtualKeyCode = $vk; $k.UnicodeChar = $c',
    '      $recs[$i * 2 + $d] = $k',
    '    }',
    '  }',
    '  $w = 0',
    '  [void][Probe.Con]::WriteConsoleInputW([Probe.Con]::GetStdHandle(-10), $recs, $recs.Length, [ref]$w)',
    '  return $w',
    '}',
    'try { $r.keys_written = Send-ProbeKeys "k"; $key = [Console]::ReadKey($true); $r.readkey = [string]$key.KeyChar } catch { $r.readkey_error = "$_" }',
    'try { $r.line_keys_written = Send-ProbeKeys ("yes" + [char]13); $r.readhost = Read-Host "probe" } catch { $r.readhost_error = "$_" }',
    `try { Start-Process -FilePath '${node}' -ArgumentList '"${ttyJs}"','"${nodeOut}"' -NoNewWindow -Wait } catch { $r.node_error = "$_" }`,
    `$r | ConvertTo-Json | Out-File -Encoding utf8 '${out}'`,
  ].join('\r\n');
}
const encodedPs = (script) => Buffer.from(script, 'utf16le').toString('base64');

async function partConsole(ctx) {
  const dir = fresh(path.join(ctx.out, 'console'));
  const ttyJs = path.join(dir, 'tty.cjs');
  fs.writeFileSync(ttyJs, "require('fs').writeFileSync(process.argv[2], JSON.stringify({ stdin: process.stdin.isTTY === true, stdout: process.stdout.isTTY === true, stderr: process.stderr.isTTY === true }));\n");
  const psOut = path.join(dir, 'powershell.json');
  const psNode = path.join(dir, 'powershell-node.json');
  const cmdNode = path.join(dir, 'cmd-node.json');
  const check = encodedPs(consoleCheckScript(psOut, process.execPath, ttyJs, psNode));
  // Start-Process opens each program in a console of its own and hands it no standard handles
  // (ShellExecuteEx), as §11.3's install console is opened; the starter runs without TERM, as an app does.
  const starter = [
    `Start-Process -FilePath powershell.exe -ArgumentList '-NoLogo','-NoProfile','-EncodedCommand','${check}' -WindowStyle Minimized`,
    `Start-Process -FilePath cmd.exe -ArgumentList '/d','/s','/c','""${process.execPath}" "${ttyJs}" "${cmdNode}""' -WindowStyle Minimized`,
  ].join('\r\n');
  const started = runOnce('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedPs(starter)], { env: baseEnv() });
  const ready = await outcome(waitUntil(() => [psOut, psNode, cmdNode].every((f) => fs.existsSync(f)), LIMITS.consoleMs));
  await sleep(LIMITS.gateHoldMs);
  const read = (f) => (fs.existsSync(f) ? readJson(f) : null);
  const ps = read(psOut);
  const run = { starter: started, all_results: ready.ok, powershell: ps, node_in_powershell_console: read(psNode), node_in_cmd_console: read(cmdNode) };
  ctx.report.runs.console = run;
  const piInstallerSeesTerminal = ps && ps.input_redirected === false && ps.output_redirected === false && ps.term !== 'dumb';
  const keysRead = ps?.readkey === 'k' && ps?.readhost === 'yes';
  const tty = (n) => !!n && n.stdin && n.stdout;
  ctx.report.facts.E14 = {
    verdict: piInstallerSeesTerminal && keysRead && tty(run.node_in_powershell_console) && tty(run.node_in_cmd_console) ? 'holds' : 'does not hold',
    pi_installer_checks: ps && { input_redirected: ps.input_redirected, output_redirected: ps.output_redirected, term: ps.term },
    read_host_and_read_key: ps && { readkey: ps.readkey ?? ps.readkey_error, readhost: ps.readhost ?? ps.readhost_error },
    node_tty: { powershell_console: run.node_in_powershell_console, cmd_console: run.node_in_cmd_console },
  };
}

async function partWinget(ctx) {
  const local = process.env.LOCALAPPDATA ?? '';
  const where = runOnce('where.exe', ['winget']);
  const machine = {
    winget_on_path: where.status === 0 ? where.stdout : null,
    links_folder: fs.existsSync(path.join(local, 'Microsoft', 'WinGet', 'Links')),
    packages_folder: fs.existsSync(path.join(local, 'Microsoft', 'WinGet', 'Packages')),
  };
  ctx.report.runs.winget = machine;
  ctx.report.facts.E13 = { verdict: machine.winget_on_path ? 'WinGet is here; nothing was installed' : 'not verified on this machine: WinGet is not installed', machine };
}

// ---------------------------------------------------------------------------------------------
// The run

const USAGE = 'usage: node tests/probe-runtimes.mjs --out <empty scratch folder> [--only <part or part.scenario>,...] [--claude <claude.exe>] [--sdk <node_modules>] [--pi <pi package folder>] [--pi-launcher <pi.cmd>] [--opencode <opencode.exe>]\n       node tests/probe-runtimes.mjs --selftest';
const PARTS = { cc: partClaude, pi: partPi, oc: partOpenCode, console: partConsole, winget: partWinget };
/** Whether a scenario is wanted: --only names parts (cc) or scenarios (cc.e1). */
function want(ctx, scenario) {
  return !ctx.only || ctx.only.some((w) => w === scenario || w === scenario.split('.')[0]);
}
function notRun(ctx, facts, why) {
  for (const f of facts) ctx.report.facts[f] ??= { verdict: 'not run', why };
}
export function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--selftest' || k === '--mcp-stub') a[k.slice(2)] = true;
    else if (k.startsWith('--')) a[k.slice(2)] = argv[++i];
  }
  return a;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args['mcp-stub']) return mcpStub();
  if (args.selftest) return selftest();
  if (!args.out) { console.error(USAGE); process.exit(2); }
  fs.mkdirSync(path.resolve(args.out), { recursive: true });
  // The long path: an 8.3 short path makes Claude Code treat files in the work tree as outside it.
  const out = fs.realpathSync.native(path.resolve(args.out));
  const only = args.only ? args.only.split(',') : null;
  const parts = Object.keys(PARTS).filter((p) => !only || only.some((w) => w.split('.')[0] === p));
  const fake = await startFakeModel('fake-' + crypto.randomBytes(24).toString('hex'));
  const proxy = await startRecordingProxy(PROXY_USER, crypto.randomBytes(16).toString('hex'));
  const report = { probe: path.relative(ROOT, SELF).split(BS).join('/'), started: new Date().toISOString(), node: process.version, platform: `${process.platform}-${process.arch}`,
    limits: LIMITS, only, parts: {}, pins: {}, facts: {}, runs: {} };
  const ctx = { args, out, only, fake, proxy, report };
  const save = () => {
    report.wrong_key_requests = fake.requests.filter((r) => !r.key_ok).length;
    report.model_requests = fake.requests.length;
    report.proxy = { connects: proxy.connects.length, plain: proxy.plain.length, by_phase: countBy([...proxy.connects, ...proxy.plain], (c) => c.phase) };
    writeJson(path.join(out, 'report.json'), report);
  };
  try {
    for (const p of parts) {
      console.log(`== ${p}`);
      const t0 = Date.now();
      try {
        await PARTS[p](ctx);
        report.parts[p] = `ran in ${Math.round((Date.now() - t0) / 1000)} s`;
      } catch (e) {
        report.parts[p] = 'failed: ' + clip(e?.stack ?? e, 1500);
      }
      console.log(`   ${report.parts[p]}`);
      save();
    }
  } finally {
    for (const c of [...children]) killTree(c);
    await fake.close();
    await proxy.close();
    report.finished = new Date().toISOString();
    save();
  }
  for (const [k, v] of Object.entries(report.facts).sort()) console.log(`${k}: ${v.verdict}`);
  console.log(`report: ${path.join(out, 'report.json')}`);
}
const countBy = (list, key) => list.reduce((acc, x) => { const k = key(x) ?? '(none)'; acc[k] = (acc[k] ?? 0) + 1; return acc; }, {});

// ---------------------------------------------------------------------------------------------
// Self-test: the probe's own machinery, without any runtime.

async function selftest() {
  const cases = [];
  const check = (name, ok, detail = '') => { cases.push({ name, ok: !!ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' ' + detail}`); };

  // Framing: LF only, U+2028 and U+2029 escaped on writing and kept inside a value on reading.
  const line = encodeLine({ t: 'a' + LS + 'b' + PS + 'c' });
  check('encodeLine escapes U+2028 and U+2029', !line.includes(LS) && !line.includes(PS) && line.endsWith('\n') && JSON.parse(line).t === 'a' + LS + 'b' + PS + 'c');
  const got = [];
  const r = lineReader((l) => got.push(l));
  r.push(Buffer.from('{"a":"x' + LS + 'y"}\r\n{"b"'));
  r.push(Buffer.from(':2}\n\n{"c":3}'));
  r.end();
  check('lineReader splits at LF only, drops CR, keeps the tail', got.length === 3 && JSON.parse(got[0]).a === 'x' + LS + 'y' && got[1] === '{"b":2}' && got[2] === '{"c":3}', JSON.stringify(got));

  // Turns: the last marker names the turn; only results after it count.
  const msgs = [
    { role: 'user', content: 'PROBE_TURN:one go' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'x', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'r1' }] },
    { role: 'user', content: [{ type: 'text', text: 'PROBE_TURN:two next' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'x', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'r2' }], is_error: true }] },
  ];
  const turn = findTurn(msgs);
  check('findTurn takes the last marker and the results after it', turn.name === 'two' && turn.results.length === 1 && turn.results[0].is_error && turn.results[0].text === 'r2', JSON.stringify(turn));
  check('findTurn without a marker', findTurn([{ role: 'user', content: 'hi' }]).name === null);
  const hits = whereIs([{ role: 'user', content: 'a' }, { role: 'user', content: [{ type: 'text', text: 'PROBE_SETTLE_MSG x' }] }], 'PROBE_SETTLE_MSG');
  check('whereIs names the message, role and block', hits.length === 1 && hits[0].message === 1 && hits[0].block === 'text');

  // Tools and their keys.
  const tools = summarizeTools([{ name: 'Read', description: 'd', input_schema: { type: 'object', properties: { file_path: {}, offset: {} } }, defer_loading: true }]);
  check('summarizeTools keeps schemas and flags', tools[0].defer_loading === true && tools[0].description_chars === 1 && toolKeys(tools).Read.join() === 'file_path,offset');
  const rendered = renderCall([{ name: 'read', input_schema: { properties: { filePath: { type: 'string' }, limit: { type: 'number' } }, required: ['filePath', 'limit'] } },
    { name: 'bash', input_schema: { properties: { command: { type: 'string' }, description: { type: 'string' } }, required: ['command', 'description'] } }], 'read', { read: 'C:/x/a.txt' });
  check('renderCall fills the path key and the required keys', rendered.blocks[0].name === 'read' && rendered.blocks[0].input.filePath === 'C:/x/a.txt' && rendered.blocks[0].input.limit === 1, JSON.stringify(rendered));
  check('renderCall without a tool of the kind', renderCall([], 'write', {}) === null);
  const exec = [{ name: 'execute', input_schema: { properties: { code: { type: 'string' } }, required: ['code'] } }];
  const search = renderCall(exec, 'search:memory_search', {});
  const viaCode = renderCall(exec, 'call:memory_search', {}, [{ text: '{"items":[{"path":"tools.mcp.ade.memory_search","description":"d"}]}' }]);
  check('renderCall searches and then calls through a code tool', search.blocks[0].input.code === 'return await search("memory_search")'
    && viaCode.blocks[0].input.code === 'return await tools["mcp"]["ade"]["memory_search"]({"query":"probe"})', JSON.stringify(viaCode));
  check('renderCall without a path to call', renderCall(exec, 'call:memory_search', {}, [{ text: 'nothing found' }]) === null);
  const direct = renderCall([{ name: 'ade_memory_search', input_schema: { properties: { query: {} } } }], 'memory_search', {});
  check('renderCall finds an MCP tool by its name', direct.blocks[0].name === 'ade_memory_search' && direct.blocks[0].input.query === 'probe');
  const forced = renderCall([], 'force:shell', { command: 'echo x' });
  check('renderCall forces a call of a tool the request does not offer', forced.blocks[0].name === 'shell' && forced.blocks[0].input.command === 'echo x');

  // The proxy's credentials.
  const enc = 'Basic ' + Buffer.from('ade:secret:part').toString('base64');
  const auth = decodeProxyAuth(enc);
  check('decodeProxyAuth splits at the first colon', auth.user === 'ade' && auth.pass === 'secret:part' && decodeProxyAuth(null) === null);
  check('proxyUse: credentials only after the challenge', JSON.stringify(proxyUse([{ target: 'h:443', auth: null }, { target: 'h:443', auth: { user: 'ade' }, auth_ok: true }]))
    === JSON.stringify({ connects: 2, targets: ['h:443'], first_had_credentials: false, credentials_after_challenge: true, credentials_match: true }));
  check('proxyUse: credentials at once', proxyUse([{ target: 'h:443', auth: { user: 'ade' }, auth_ok: true }]).credentials_after_challenge === null
    && proxyUse([]).first_had_credentials === null);
  check('around keeps the text on both sides', around('abcdefXYZghijkl', 'XYZ', 3) === 'defXYZghi');
  const e9a = e9({ pi: { credentials_match: true } });
  const e9b = e9({ ...e9a, opencode: { credentials_match: false } });
  check('e9 names who sent the credentials and who did not', e9a.verdict.endsWith('by: pi') && e9b.verdict.includes('not by: opencode') && e9b.pi.credentials_match);

  // pi records.
  const slim = slimPiRecord({ type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorMessage: 'boom', content: [{ type: 'text', text: 'hi' }] } });
  check('slimPiRecord keeps the stop reason and error', slim.stopReason === 'error' && slim.errorMessage === 'boom' && slim.text === 'hi');
  check('slimPiRecord keeps a dialog\'s title', slimPiRecord({ type: 'extension_ui_request', method: 'input', title: 'ade/gate@2', placeholder: '{}' }).title === 'ade/gate@2');

  // E1's signature.
  const recA = { hook: [{ tool: 'Read' }], canUse: [{ tool: 'Write' }], mcp: [{}], tasks: [{ subtype: 'task_started', id: 'b1' }, { subtype: 'task_notification', id: 'b1', status: 'stopped' }],
    controls: { a: { ok: true } }, results: [{ subtype: 'success' }] };
  const sa = e1Signature(recA, { model: 'm', output_config: { effort: 'medium' } }, true);
  check('e1Signature reads the stopped background task and the wire', sa.background_started && sa.background_stopped && sa.wire_after_controls.effort === 'medium');
  check('e1Signature differs when a control failed', JSON.stringify(sa) !== JSON.stringify(e1Signature({ ...recA, controls: { a: { ok: false } } }, { model: 'm', output_config: { effort: 'medium' } }, true)));

  // The fake model: the key, the scripted answer over SSE and JSON, count_tokens, the tool sets.
  const fake = await startFakeModel('fake-key');
  fake.handler = turns({ t: [use('Read', { file_path: 'a.txt' })] });
  const post = async (pathname, headers, body) => {
    const res = await fetch(fake.url + pathname, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: res.status, text: await res.text() };
  };
  const req = { model: 'm', stream: true, tools: [{ name: 'Read', input_schema: { properties: { file_path: {} } } }], messages: [{ role: 'user', content: 'PROBE_TURN:t go' }] };
  const wrong = await post('/v1/messages', { 'x-api-key': 'nope' }, req);
  check('the fake model refuses a wrong key', wrong.status === 401 && fake.requests.at(-1).key_ok === false);
  const sse = await post('/v1/messages', { 'x-api-key': 'fake-key' }, req);
  const deltas = sse.text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
  const tu = deltas.find((d) => d.type === 'content_block_start')?.content_block;
  const partial = deltas.find((d) => d.delta?.type === 'input_json_delta')?.delta.partial_json;
  check('the fake model answers the scripted tool call over SSE', sse.status === 200 && tu?.type === 'tool_use' && tu.name === 'Read' && JSON.parse(partial).file_path === 'a.txt'
    && deltas.find((d) => d.type === 'message_delta')?.delta.stop_reason === 'tool_use', sse.text.slice(0, 300));
  const json = await post('/v1/messages', { authorization: 'Bearer fake-key' }, { ...req, stream: false, messages: [{ role: 'user', content: 'plain' }] });
  check('the fake model takes a bearer key and says ok without a turn', json.status === 200 && JSON.parse(json.text).content[0].text === 'ok');
  check('the fake model counts tokens', (await post('/v1/messages/count_tokens', { 'x-api-key': 'fake-key' }, req)).text.includes('input_tokens'));
  check('the fake model records each tool set once', Object.keys(fake.toolSets).length === 1 && fake.requests.at(-2).tools_sig === Object.keys(fake.toolSets)[0]);
  fake.handler = () => { throw new Error('script bug'); };
  const failed = await post('/v1/messages', { 'x-api-key': 'fake-key' }, req);
  check('a failing script answers 500 and is recorded', failed.status === 500 && fake.requests.at(-1).handler_error.includes('script bug'));
  await fake.close();

  // The recording proxy: 407 with a challenge without credentials, 403 with them, both recorded.
  const proxy = await startRecordingProxy('ade', 'pw');
  const port = Number(new URL(proxy.url).port);
  const connect = (headers) => new Promise((resolve) => {
    const rq = http.request({ host: '127.0.0.1', port, method: 'CONNECT', path: 'example.invalid:443', headers });
    rq.on('connect', (res, socket) => { socket.destroy(); resolve({ status: res.statusCode, challenge: res.headers['proxy-authenticate'] ?? null }); });
    rq.on('response', (res) => resolve({ status: res.statusCode, challenge: res.headers['proxy-authenticate'] ?? null }));
    rq.on('error', (e) => resolve({ status: 0, error: e.message }));
    rq.end();
  });
  const noAuth = await connect({});
  const withAuth = await connect({ 'proxy-authorization': 'Basic ' + Buffer.from('ade:pw').toString('base64') });
  check('the proxy challenges a CONNECT without credentials', noAuth.status === 407 && /Basic/.test(noAuth.challenge ?? ''), JSON.stringify(noAuth));
  check('the proxy refuses and records a CONNECT with credentials', withAuth.status === 403 && proxy.connects.length === 2 && proxy.connects[1].auth_ok, JSON.stringify(withAuth));
  await proxy.close();

  // The MCP stub over JSON-RPC: initialize, tools, a call, an unknown method, its log.
  const tmp = fs.mkdtempSync(path.join(process.env.TEMP ?? '.', 'probe-selftest-'));
  const mcpLog = path.join(tmp, 'mcp.jsonl');
  const stub = launch(process.execPath, [SELF, '--mcp-stub'], { env: { ...process.env, ADE_PROBE_MCP_LOG: mcpLog, ADE_PROBE_MCP_SLOW_S: '0' }, stdio: ['pipe', 'pipe', 'pipe'] });
  const peer = new JsonRpcPeer(stub);
  const init = await outcome(withTimeout(peer.request('initialize', { protocolVersion: MCP_PROTOCOL, capabilities: {}, clientInfo: { name: 't', version: '0' } }), LIMITS.startMs, 'initialize'));
  check('the MCP stub answers initialize', init.ok && init.value.serverInfo.name === APP_SERVER, JSON.stringify(init));
  const list = await outcome(peer.request('tools/list', {}));
  check('the MCP stub lists its tools', list.ok && list.value.tools.map((t) => t.name).join() === MCP_TOOLS.map((t) => t.name).join());
  const called = await outcome(peer.request('tools/call', { name: 'memory_search', arguments: { query: 'x' } }));
  check('the MCP stub answers a call', called.ok && called.value.content[0].text === 'PROBE_MCP_REPLY');
  const slow = await outcome(peer.request('tools/call', { name: 'slow_check', arguments: { check: 'x' } }));
  check('the MCP stub answers the slow call after its wait', slow.ok && slow.value.content[0].text === 'PROBE_SLOW_DONE');
  const unknown = await outcome(peer.request('nope/never', {}));
  check('the MCP stub refuses an unknown method', !unknown.ok && /not found/i.test(unknown.error));
  await closeChild(stub);
  const logged = fs.readFileSync(mcpLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  check('the MCP stub logs its calls and its end', logged.some((e) => e.ev === 'call' && e.name === 'memory_search') && logged.some((e) => e.ev === 'stdin_end'));
  fs.rmSync(tmp, { recursive: true, force: true });

  // The bridge is valid code on its own (it is written to a file of its own).
  const bridgeFile = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? '.', 'probe-bridge-')), 'bridge.mjs');
  fs.writeFileSync(bridgeFile, 'export default ' + piBridge.toString() + '\n');
  const loaded = await outcome(import(pathToFileURL(bridgeFile).href), (m) => typeof m.default);
  check('the bridge module loads on its own', loaded.ok && loaded.value === 'function', JSON.stringify(loaded));
  fs.rmSync(path.dirname(bridgeFile), { recursive: true, force: true });
  check('parseArgs reads flags and values', JSON.stringify(parseArgs(['--out', 'x', '--selftest', '--only', 'pi.main'])) === JSON.stringify({ out: 'x', selftest: true, only: 'pi.main' }));

  // MR.3: the mini-core's schema check, pi-ai's stop reasons, and the verdicts of pi over v2.
  const ready = { type: 'ready', protocol: { major: 2, minor: 0 }, runtime: { id: 'pi', version: '1.11.0' }, caps: {} };
  const { caps: _caps, ...noCaps } = ready;
  check('the schema takes a ready and refuses one without caps', adapterMisfit(ready) === null && adapterMisfit(noCaps) !== null, String(adapterMisfit(ready)));
  check('stopReasonsOf reads the union from the typings', JSON.stringify(stopReasonsOf('x;\nexport type StopReason = "stop" | "length" | "toolUse";\nexport type Y = 1;')) === '["stop","length","toolUse"]' && stopReasonsOf('nothing') === null);
  const canned = cannedV2Turn();
  const good = v2TurnVerdict(canned.messages, canned.run);
  check('v2TurnVerdict passes a turn that does everything', good.verdict === 'passes', JSON.stringify(good.checks));
  check('v2TurnVerdict names what a turn missed', v2TurnVerdict(canned.messages.filter((m) => m.kind !== 'app_tool'), canned.run).verdict === 'fails: app_tool');
  check('v2TurnVerdict fails a denied call that ran', v2TurnVerdict(canned.messages, { ...canned.run, files: { allowed: true, denied: true } }).verdict === 'fails: gate_denied');
  check('v2TurnVerdict fails usage that is not final', v2TurnVerdict(canned.messages.map((m) => (m.event?.kind === 'usage' ? { ...m, event: { ...m.event, final: false } } : m)), canned.run).verdict === 'fails: usage');
  const stopped = cannedV2Interrupt();
  check('v2InterruptVerdict passes an interrupt that withdraws the waiting request first', v2InterruptVerdict(stopped.messages, stopped.run).verdict === 'passes');
  const late = [...stopped.messages];
  late.splice(2, 2, stopped.messages[3], stopped.messages[2]);
  check('v2InterruptVerdict fails a request withdrawn after the turn ended', v2InterruptVerdict(late, stopped.run).verdict === 'fails: withdrawn_first');
  check('v2InterruptVerdict fails a held call that ran', v2InterruptVerdict(stopped.messages, { ...stopped.run, held_written: true }).verdict === 'fails: never_ran');

  const passed = cases.filter((c) => c.ok).length;
  console.log(`selftest: ${passed}/${cases.length} passed`);
  process.exit(passed === cases.length ? 0 : 1);
}

/** A pi.v2 turn as the adapter writes it and the fake model sees it, for the self-test. */
function cannedV2Turn() {
  const ev = (event) => ({ type: 'event', event });
  const usage = (n) => ev({ kind: 'usage', response_id: `r${n}`, tokens: { input: FAKE_USAGE.input_tokens, output: FAKE_USAGE.output_tokens }, final: true });
  const call = (id, n, call_id, tool) => ({ type: 'request', id, kind: 'tool_call', call_id, tool, input: {}, phase: 'pre', can_wait: true });
  const messages = [
    { type: 'ready', protocol: { major: 2, minor: 0 }, runtime: { id: 'pi', version: '1.11.0' }, caps: {} },
    usage(1), call('r-1', 1, 'c1', 'write'), ev({ kind: 'result', call_id: 'c1', is_error: false, preview: 'ok' }),
    usage(2), call('r-2', 2, 'c2', 'bash'), ev({ kind: 'result', call_id: 'c2', is_error: true, preview: 'PROBE_DENY_REASON' }),
    usage(3), call('r-3', 3, 'c3', BRIDGE_NAMES.toolPrefix + APP_TOOLS[0].id), { type: 'request', id: 'r-4', kind: 'app_tool', call_id: 'c3', tool_id: APP_TOOLS[0].id, input: {} },
    ev({ kind: 'result', call_id: 'c3', is_error: false, preview: 'PROBE_APP_REPLY' }),
    usage(4), { type: 'request', id: 'r-5', kind: 'settle', continued: false, background: [] },
    ev({ kind: 'text', text: 'PROBE_V2_CHECKED' }), usage(5), { type: 'request', id: 'r-6', kind: 'settle', continued: true, background: [] },
    ev({ kind: 'turn_end', reason: 'completed', is_error: false, background_live: 0 }),
  ];
  const run = { files: { allowed: true, denied: false }, model: [1, 2, 3, 4, 5].map((n) => ({ key_ok: true, markers: n === 5 ? ['PROBE_DENY_REASON', 'PROBE_APP_REPLY', 'PROBE_SETTLE_MSG'] : [] })), proxy: 0, misfits: [] };
  return { messages, run };
}
/** A pi.v2interrupt run, for the self-test. */
function cannedV2Interrupt() {
  const receipt = { queued: 0, running: [] };
  const messages = [
    { type: 'request', id: 'r-1', kind: 'tool_call', call_id: 'c1', tool: 'write', input: {}, phase: 'pre', can_wait: true },
    { type: 'event', event: { kind: 'call', call_id: 'c1', tool: 'write', input: {} } },
    { type: 'cancel', id: 'r-1' },
    { type: 'event', event: { kind: 'turn_end', reason: 'interrupted', is_error: true, background_live: 0 } },
    { type: 'reply', id: 'c-1', ok: true, data: receipt }, { type: 'reply', id: 'c-2', ok: true, data: receipt },
    { type: 'event', event: { kind: 'turn_end', reason: 'completed', is_error: false, background_live: 0 } },
  ];
  return { messages, run: { held_id: 'r-1', held_written: false, held_turn_requests: 1, after_requests: 1, proxy: 0, misfits: [] } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  main().catch((e) => { console.error(e?.stack ?? e); for (const c of [...children]) killTree(c); process.exit(1); });
}
