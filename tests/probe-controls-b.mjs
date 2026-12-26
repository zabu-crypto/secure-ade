// Probe: task controls, part B. What the Agent SDK puts on the wire and what its session controls do:
// fast mode in the app's own environment, thinking blocks, ultracode and workflow settings, model
// changes, context numbers, session settings, cost and budget, URLs and headers, effort changes and
// CLAUDE_CODE_EXTRA_BODY. Fake model, random key, no network: the proxy is a dead port, or (runs
// with proxy: true) a local listener that records each target and refuses it.
//
//   node tests/probe-controls-b.mjs <empty scratch folder> [RUN,RUN]     (--list prints the run ids)
//
// One JSON line per observation: {"run": id, "obs": kind, ...}. The full records go to
// <scratch>/probe-controls-b-out-*.json and every request body to <scratch>/raw/<run>/.
// A prefix selects a group: F_ fast mode, P_ refused fields, T_ thinking, U_ ultracode, M_ models,
// C_ context, S_ and A_ settings and auto memory, B_ usage and budget, R_ requests, E_ and X_ effort
// and extra body. All 91 runs take about six minutes one at a time.
// PROBE_PARALLEL=n runs n sessions at once (default 1). PROBE_KEEP=1 keeps the per-run folders.
// The session is asked about its settings with q.getSettings() and q.getMemoryDialog(), which exist at
// runtime but are not in the SDK's public typings: use them to observe, not as an interface.
// Results: docs/policy-coverage-probe.md

import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';

import { query } from '../adapters/claude-code/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs';
import { fileURLToPath } from 'node:url';
/** The Claude Code the SDK runs: the test pin the built-in registry entry names as tested (docs/runtime-spec.md
 *  §11.7). The SDK is installed without a binary of its own (MR.1); ADE_CLAUDE_EXE names another program. */
const CLAUDE_EXE = process.env.ADE_CLAUDE_EXE || (() => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const e = JSON.parse(fs.readFileSync(path.join(root, 'crates', 'ade-core', 'runtimes', 'claude-code.json'), 'utf8'));
  return path.join(root, 'tests', 'runtimes', e.id, e.agent.compat.tested[0].version, 'claude.exe');
})();

const CLAUDE = 'claude-opus-5-5';
const TP = 'deepseek-v4-pro';
const TP_FAST = 'deepseek-flash';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 10);
const fwd = (p) => p.replace(/\\/g, '/');
const clip = (v, n = 300) => { const s = typeof v === 'string' ? v : JSON.stringify(v ?? null); return s.length > n ? s.slice(0, n) + `…(+${s.length - n})` : s; };
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout after ${ms} ms: ${what}`)), ms))]);

// ---------------------------------------------------------------- scripted tool calls

const READ = (id, f = 'a.txt') => (d) => ({ id, name: 'Read', input: { file_path: path.join(d.wt, f) } });
const AGENT = (id, prompt, extra = {}) => () => ({ id, name: 'Agent', input: { description: 'probe sub', prompt, subagent_type: 'general-purpose', run_in_background: false, ...extra } });
const WORKFLOW = (id, script, force = false) => () => ({ id, name: 'Workflow', input: { script }, force });
const main = (...turns) => ({ name: 'main', marker: null, turns });
const sub = (name, marker, steps = [], cls = 'sub') => ({ name, marker, cls, turns: [steps] });

const wfScript = (body) => `export const meta = { name: 'probe-wf', description: 'probe workflow' }\n${body}\n`;
const WF_ONE = (marker) => wfScript(`const r = await agent('${marker} do the steps', { label: 'wfa' })\nreturn r`);
const WF_FOUR = wfScript("const rs = await Promise.all([1, 2, 3, 4].map((i) => agent('WF4_PROBE agent ' + i + ' say done', { label: 'wf' + i })))\nreturn rs.join(' ')");
const WF_FOUR_PARALLEL = wfScript("const rs = await parallel([1, 2, 3, 4].map((i) => () => agent('WF4_PROBE agent ' + i + ' say done', { label: 'wf' + i })))\nreturn rs.join(' ')");
/** Four workflow agents whose fake answers take three seconds each, so the fake can count how many are in flight. */
const fourAgents = (script, env) => ({ ...(env ? { env } : {}), options: { settings: { ultracode: true } }, convs: [main([WORKFLOW('wf4', script)]), sub('wf', 'WF4_PROBE', [], 'workflow')], fake: { delay: ({ r }) => (r.cls === 'workflow' ? 3000 : 0) }, waitMs: 40000, idleMs: 5000, show: ['inflight', 'tool_results'] });

// ---------------------------------------------------------------- the fake model server

function toolResults(messages, from = 0) {
  const out = [];
  (messages ?? []).forEach((m, i) => {
    if (i < from || m.role !== 'user' || !Array.isArray(m.content)) return;
    for (const b of m.content) {
      if (b.type !== 'tool_result') continue;
      const text = typeof b.content === 'string' ? b.content : (b.content ?? []).map((c) => c.text ?? `[${c.type}]`).join(' ');
      out.push({ id: b.tool_use_id, is_error: !!b.is_error, text: text.replace(/\s+/g, ' ').slice(0, 400) });
    }
  });
  return out;
}

const userText = (m) => (typeof m.content === 'string' ? m.content : (m.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n'));

/** Which scripted step comes next. Stateless: the main conversation's latest PROBE_TURN_k prompt names
 * the turn, and the tool results after it count the steps already done. */
function pickStep(conv, j, d, names) {
  const msgs = j.messages ?? [];
  let turn = 0;
  let from = 0;
  if (!conv.marker) {
    msgs.forEach((m, i) => {
      if (m.role !== 'user') return;
      const hit = [...userText(m).matchAll(/PROBE_TURN_(\d+)/g)].pop();
      if (hit) { turn = Number(hit[1]) - 1; from = i; }
    });
  }
  const steps = conv.turns?.[turn] ?? [];
  const done = toolResults(msgs, from).length;
  if (done >= steps.length) return null;
  const s = steps[done](d);
  if (s.name === 'Agent' && !names.includes('Agent') && names.includes('Task')) s.name = 'Task';
  return s;
}

function summarize(j, req, names) {
  const sysText = typeof j.system === 'string' ? j.system : (j.system ?? []).map((b) => b.text ?? '').join('\n');
  const msgs = j.messages ?? [];
  const known = ['model', 'messages', 'system', 'tools', 'thinking', 'output_config', 'max_tokens', 'stream', 'metadata', 'speed'];
  const replayed = [];
  msgs.forEach((m, i) => {
    if (m.role !== 'assistant' || !Array.isArray(m.content)) return;
    for (const b of m.content) if (b.type === 'thinking' || b.type === 'redacted_thinking') replayed.push({ msg: i, type: b.type, thinking: clip(b.thinking ?? '', 60), signature: b.signature ?? null });
  });
  const find = (re) => {
    const where = [];
    if (re.test(sysText)) where.push('system');
    if (re.test(JSON.stringify(j.tools ?? []))) where.push('tools');
    msgs.forEach((m, i) => { if (re.test(JSON.stringify(m.content))) where.push(`messages[${i}]`); });
    return where;
  };
  return {
    model: j.model, max_tokens: j.max_tokens, stream: !!j.stream, thinking: j.thinking ?? null, output_config: j.output_config ?? null, speed: j.speed ?? null,
    other: Object.fromEntries(Object.keys(j).filter((k) => !known.includes(k)).map((k) => [k, clip(j[k], 200)])),
    betas: String(req.headers['anthropic-beta'] ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    system_chars: sysText.length, tools_n: names.length, tools_sha: sha(JSON.stringify(j.tools ?? [])), has_workflow_tool: names.includes('Workflow'),
    msg_shape: msgs.map((m) => m.role[0] + ':' + (typeof m.content === 'string' ? 'str' : m.content.map((b) => b.type).join('+'))),
    role_system: msgs.map((m, i) => ({ m, i })).filter((x) => x.m.role === 'system').map((x) => ({ msg: x.i, content: clip(x.m.content, 400) })),
    replayed_thinking: replayed,
    ultracode_in: find(/ultracode/i),
    metadata: j.metadata ?? null,
    first_user: clip(userText(msgs.find((m) => m.role === 'user') ?? { content: '' }).replace(/\s+/g, ' '), 100),
  };
}

function sse(res, model, blocks, stop, n, usage) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'request-id': `req_fake_${n}` });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  ev('message_start', { message: { id: `msg_fake_${n}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: usage.start } });
  blocks.forEach((b, i) => {
    if (b.type === 'thinking') {
      ev('content_block_start', { index: i, content_block: { type: 'thinking', thinking: '', signature: '' } });
      for (const d of b.deltas) ev('content_block_delta', { index: i, delta: { type: 'thinking_delta', ...d } });
      ev('content_block_delta', { index: i, delta: { type: 'signature_delta', signature: b.signature } });
    } else if (b.type === 'text') {
      ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
      ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: b.text } });
    } else {
      ev('content_block_start', { index: i, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } });
      ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    }
    ev('content_block_stop', { index: i });
  });
  ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: usage.delta });
  ev('message_stop', {});
  res.end();
}

function startFake(key, rec, cfg, d) {
  let n = 0;
  const nth = {};
  const inflight = {};
  const json = (res, status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', 'request-id': `req_fake_${n}`, ...headers }); res.end(JSON.stringify(body)); };
  async function handle(req, res, body) {
    n++;
    const my = n;
    rec.last = Date.now();
    const u = new URL(req.url, 'http://fake');
    const headers = { ...req.headers };
    const auth = [];
    if (headers['x-api-key'] !== undefined) { auth.push(headers['x-api-key'] === key ? 'x-api-key ok' : 'x-api-key WRONG'); headers['x-api-key'] = '[key]'; }
    if (headers.authorization !== undefined) { auth.push(headers.authorization === 'Bearer ' + key ? 'authorization ok' : 'authorization WRONG'); headers.authorization = '[key]'; }
    const r = { n: my, t: Date.now() - rec.t0, method: req.method, path: u.pathname, query: u.search, auth: auth.join(', ') || 'none', agent_id: req.headers['x-claude-code-agent-id'] ?? null, headers };
    rec.requests.push(r);
    let j = {};
    try { j = JSON.parse(body); } catch { r.body_not_json = body.length; }
    if (u.pathname === '/v1/messages/count_tokens') { r.cls = 'count_tokens'; r.model = j.model; return json(res, 200, { input_tokens: 42 }); }
    if (u.pathname !== '/v1/messages') { r.cls = 'other'; r.body_keys = Object.keys(j); return json(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'fake: no such path' } }); }
    const names = (Array.isArray(j.tools) ? j.tools : []).map((t) => t.name);
    const first = JSON.stringify(j.messages?.[0] ?? '');
    const conv = names.length ? cfg.convs.find((c) => c.marker && first.includes(c.marker)) ?? cfg.convs.find((c) => !c.marker) : null;
    r.cls = !conv ? 'toolless' : conv.cls ?? (r.agent_id ? 'sub' : 'main');
    r.conv = conv?.name ?? null;
    r.nth = nth[r.cls] = (nth[r.cls] ?? 0) + 1;
    Object.assign(r, summarize(j, req, names));
    if (r.nth === 1) rec.tools[r.cls] = names;
    fs.writeFileSync(path.join(d.raw, `req-${String(my).padStart(3, '0')}-${r.cls}.json`), JSON.stringify(j, null, 1));
    for (const x of toolResults(j.messages)) rec.tool_results[x.id] = { is_error: x.is_error, text: x.text };
    const ctx = { j, req, r, rec, conv, names, d };
    const err = cfg.fake?.error?.(ctx);
    if (err) { r.answered = `error ${err.status}`; return json(res, err.status, err.body, err.headers); }
    let blocks = [{ type: 'text', text: 'ok' }];
    let stop = 'end_turn';
    if (conv) {
      const s = pickStep(conv, j, d, names);
      if (s && (names.includes(s.name) || s.force)) { blocks = [{ type: 'tool_use', id: s.id, name: s.name, input: s.input }]; stop = 'tool_use'; if (!rec.served.includes(s.id)) rec.served.push(s.id); }
      else if (s) { blocks = [{ type: 'text', text: `${conv.name} cannot call ${s.name}` }]; rec.not_offered.push(s.id); }
      else { blocks = [{ type: 'text', text: conv.name + ' done' }]; rec.done[conv.name] = (rec.done[conv.name] ?? 0) + 1; }
    }
    const th = cfg.fake?.thinking?.(ctx);
    if (th) blocks.unshift({ type: 'thinking', ...th });
    const usage = { start: { input_tokens: 25, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, delta: { output_tokens: 12 }, ...(cfg.fake?.usage?.(ctx) ?? {}) };
    r.answered = blocks.map((b) => (b.type === 'tool_use' ? 'tool_use:' + b.name : b.type)).join('+');
    inflight[r.cls] = (inflight[r.cls] ?? 0) + 1;
    r.inflight = { ...inflight };
    rec.inflight_max[r.cls] = Math.max(rec.inflight_max[r.cls] ?? 0, inflight[r.cls]);
    res.on('close', () => { inflight[r.cls]--; r.t_end = Date.now() - rec.t0; rec.last = Date.now(); });
    const delay = cfg.fake?.delay?.(ctx) ?? 0;
    if (delay) await sleep(delay);
    if (j.stream) return sse(res, j.model, blocks, stop, my, usage);
    const content = blocks.filter((b) => b.type !== 'thinking').map((b) => (b.type === 'text' ? b : { type: 'tool_use', id: b.id, name: b.name, input: b.input }));
    json(res, 200, { id: `msg_fake_${my}`, type: 'message', role: 'assistant', model: j.model, content, stop_reason: stop, stop_sequence: null, usage: { ...usage.start, ...usage.delta } });
  }
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => handle(req, res, Buffer.concat(chunks).toString('utf8')).catch((e) => { rec.fake_errors.push(String(e?.stack ?? e).slice(0, 400)); try { res.writeHead(500); res.end(); } catch {} }));
  });
  server.inflight = () => Object.values(inflight).reduce((a, b) => a + b, 0);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** A proxy that lets nothing out: it records what the session tried to reach and answers 403. */
function startRefusingProxy(rec) {
  const server = http.createServer((req, res) => { rec.proxy.push(`${req.method} ${req.url}`); res.writeHead(403, { 'content-type': 'text/plain' }); res.end('probe proxy: refused'); });
  server.on('connect', (req, socket) => { rec.proxy.push(`CONNECT ${req.url}`); socket.on('error', () => {}); socket.end('HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n'); });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// ---------------------------------------------------------------- the session environment

/** The same variables agentEnv() in adapters/claude-code/main.ts builds for a first-party Anthropic provider. */
function appEnv(gatewayUrl, token, proxyUrl, configDir) {
  const pass = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'PATH', 'TEMP', 'TMP', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'CommonProgramFiles', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'USERNAME', 'CLAUDE_CODE_GIT_BASH_PATH'];
  const env = {};
  for (const k of pass) if (process.env[k] !== undefined) env[k] = process.env[k];
  return Object.assign(env, {
    ANTHROPIC_BASE_URL: gatewayUrl,
    ANTHROPIC_API_KEY: token,
    HTTPS_PROXY: proxyUrl, HTTP_PROXY: proxyUrl, https_proxy: proxyUrl, http_proxy: proxyUrl,
    NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
    CLAUDE_CONFIG_DIR: configDir,
    DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_AGENT_SDK_CLIENT_APP: 'secure-ade/0.1.0',
    GIT_TERMINAL_PROMPT: '0',
  });
}

/** What agentEnv() adds for a third-party provider. */
const thirdParty = (model = TP, fast = TP_FAST) => ({ ANTHROPIC_MODEL: model, ANTHROPIC_DEFAULT_OPUS_MODEL: model, ANTHROPIC_DEFAULT_SONNET_MODEL: model, ANTHROPIC_DEFAULT_HAIKU_MODEL: fast, ANTHROPIC_SMALL_FAST_MODEL: fast, CLAUDE_CODE_SUBAGENT_MODEL: model, CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1' });

// ---------------------------------------------------------------- processes this script starts

const started = new Map();
const active = new Set();
function ps(script) {
  return new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, maxBuffer: 8 << 20 }, (e, so) => {
    try { const v = JSON.parse(so || 'null'); resolve(v == null ? [] : Array.isArray(v) ? v : [v]); } catch { resolve([]); }
  }));
}
async function sampleChildren(run) {
  const rows = await ps(`Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid}" | Where-Object { $_.Name -eq 'claude.exe' } | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress`);
  // The command line does not carry the run id; with one session at a time it is that run's process.
  for (const p of rows) if (!started.has(p.ProcessId)) started.set(p.ProcessId, { name: p.Name, run: active.size <= 1 ? run : [...active].join('|'), cmd: String(p.CommandLine ?? '') });
}
async function leftovers() {
  const ids = [...started.keys()];
  if (!ids.length) return [];
  const list = ids.join(',');
  return ps(`Get-CimInstance Win32_Process | Where-Object { @(${list}) -contains $_.ProcessId -or @(${list}) -contains $_.ParentProcessId } | Where-Object { $_.Name -ne 'conhost.exe' } | Select-Object ProcessId,ParentProcessId,Name | ConvertTo-Json -Compress`);
}

// ---------------------------------------------------------------- one run

const trimmed = (m) => JSON.parse(JSON.stringify(m, (key, v) => (typeof v === 'string' && v.length > 300 ? v.slice(0, 300) + '…' : v)));

function noteMessage(rec, m) {
  const k = m.type + (m.subtype ? ':' + m.subtype : '');
  rec.messages[k] = (rec.messages[k] ?? 0) + 1;
  if (rec.order.length < 400) rec.order.push(k);
  if (m.type === 'system' && m.subtype === 'init') {
    rec.inits.push({ n: rec.inits.length + 1, model: m.model, fast_mode_state: m.fast_mode_state ?? null, fast_mode_disabled_reason: m.fast_mode_disabled_reason ?? null, effort: m.effort ?? null, permissionMode: m.permissionMode });
    rec.init = { version: m.claude_code_version, session_id: m.session_id, model: m.model, permissionMode: m.permissionMode, effort: m.effort ?? null, fast_mode_state: m.fast_mode_state ?? null, fast_mode_disabled_reason: m.fast_mode_disabled_reason ?? null, apiKeySource: m.apiKeySource, tools: m.tools, agents: m.agents, skills: m.skills, memory_paths: m.memory_paths ?? null, keys: Object.keys(m), extra: Object.fromEntries(['analytics_disabled', 'product_feedback_disabled', 'served_by_anthropic', 'sandbox_enabled', 'messaging_socket_path', 'per_turn_effort_active', 'ultrathink_available', 'ultrathink_typed_raises', 'output_style', 'capabilities', 'plugins', 'mcp_servers'].map((k) => [k, m[k] ?? null])) };
  } else if (m.type === 'system') {
    if (rec.system.length < 60) rec.system.push(trimmed(m));
  } else if (m.type === 'assistant') {
    rec.assistant.push({
      sub: m.parent_tool_use_id ?? null, model: m.message?.model ?? null, error: m.error ?? null, usage: m.message?.usage ?? null,
      blocks: (m.message?.content ?? []).map((b) => (b.type === 'thinking' ? { type: b.type, thinking: clip(b.thinking ?? '', 80), signature: b.signature ?? null } : b.type === 'tool_use' ? { type: b.type, name: b.name, id: b.id } : b.type === 'text' ? { type: b.type, text: clip(b.text, 120) } : { type: b.type, keys: Object.keys(b) })),
    });
  } else if (m.type === 'stream_event') {
    const e = m.event ?? {};
    const key = e.type + (e.delta?.type ? ':' + e.delta.type : '') + (e.content_block?.type ? ':' + e.content_block.type : '');
    rec.stream[key] = (rec.stream[key] ?? 0) + 1;
    if (e.delta?.type === 'thinking_delta' && rec.stream_samples.length < 4) rec.stream_samples.push(e.delta);
  } else if (m.type === 'result') {
    rec.results.push({ n: rec.results.length + 1, t: Date.now() - rec.t0, subtype: m.subtype, is_error: m.is_error, turns: m.num_turns, total_cost_usd: m.total_cost_usd, usage: m.usage, modelUsage: m.modelUsage, fast_mode_state: m.fast_mode_state ?? null, fast_mode_disabled_reason: m.fast_mode_disabled_reason ?? null, terminal_reason: m.terminal_reason ?? null, errors: m.errors, result: clip(m.result ?? '', 300), permission_denials: (m.permission_denials ?? []).length });
  } else if (rec.other.length < 40) {
    rec.other.push(trimmed(m));
  }
}

function tree(dir, base = dir, out = []) {
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of names) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { out.push(fwd(path.relative(base, p)) + '/'); if (out.length < 200) tree(p, base, out); } else out.push(fwd(path.relative(base, p)));
  }
  return out;
}

async function run(name, root, cfg) {
  const base = path.join(root, 'run-' + name);
  fs.rmSync(base, { recursive: true, force: true });
  const d = { base, wt: path.join(base, 'wt'), outside: path.join(base, 'outside'), cfg: path.join(base, 'config'), raw: path.join(root, 'raw', name) };
  fs.rmSync(d.raw, { recursive: true, force: true });
  for (const k of ['wt', 'outside', 'cfg', 'raw']) fs.mkdirSync(d[k], { recursive: true });
  fs.writeFileSync(path.join(d.wt, 'a.txt'), 'probe file inside\n');
  fs.writeFileSync(path.join(d.outside, 'o.txt'), 'probe file outside\n');

  const key = 'fake-' + randomBytes(24).toString('hex');
  const rec = { run: name, about: cfg.about ?? '', t0: Date.now(), last: Date.now(), requests: [], proxy: [], served: [], not_offered: [], done: {}, tools: {}, tool_results: {}, inflight_max: {}, fake_errors: [], canUseTool: [], hook: [], messages: {}, order: [], inits: [], system: [], other: [], assistant: [], stream: {}, stream_samples: [], results: [], notes: {} };
  const server = await startFake(key, rec, cfg, d);
  const proxy = cfg.proxy ? await startRefusingProxy(rec) : null;
  const proxyUrl = proxy ? `http://127.0.0.1:${proxy.address().port}` : 'http://127.0.0.1:9';
  const env = { ...appEnv(`http://127.0.0.1:${server.address().port}`, key, proxyUrl, d.cfg), ...(cfg.env ?? {}) };
  for (const k of Object.keys(env)) if (env[k] === undefined || env[k] === null) delete env[k];
  rec.env_set = Object.fromEntries(Object.entries(env).filter(([k]) => /^(CLAUDE_|ANTHROPIC_|DISABLE_|MAX_THINKING)/.test(k) && k !== 'ANTHROPIC_API_KEY').map(([k, v]) => [k, k === 'CLAUDE_CONFIG_DIR' || k === 'ANTHROPIC_BASE_URL' ? '(set)' : v]));

  const abort = new AbortController();
  const queue = [];
  let wake = null;
  let ended = false;
  const userMsg = (text, extra) => ({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, ...(extra ?? {}) });
  let sent = 0;
  const send = (text, extra) => { sent++; queue.push(userMsg(text, extra)); if (wake) wake(); };
  const finish = () => { ended = true; if (wake) wake(); };
  async function* prompts() {
    yield userMsg(cfg.prompt ?? 'PROBE_TURN_1 start', cfg.promptExtra);
    while (!ended) {
      const next = queue.shift();
      if (next) { yield next; continue; }
      await new Promise((r) => (wake = r));
      wake = null;
    }
  }
  let q = null;
  const note = async (k, fn) => { try { rec.notes[k] = await withTimeout(fn(), cfg.noteTimeoutMs ?? 20000, k); } catch (e) { rec.notes[k + '_error'] = String(e?.message ?? e).slice(0, 500); } };
  const tools = { get q() { return q; }, rec, send, note, sleep, d };
  const options = {
    pathToClaudeCodeExecutable: CLAUDE_EXE,
    cwd: d.wt,
    model: cfg.model ?? CLAUDE,
    env,
    settingSources: [],
    permissionMode: 'default',
    abortController: abort,
    disallowedTools: ['WebFetch', 'WebSearch'],
    maxTurns: 60,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: `probe ${name} ` },
    stderr: (s) => { rec.stderr = ((rec.stderr ?? '') + s).slice(-3000); },
    canUseTool: async (toolName, input, o) => {
      rec.canUseTool.push({ tool: toolName, toolUseID: o.toolUseID, agentID: o.agentID ?? null });
      return { behavior: 'allow', updatedInput: input };
    },
    ...(cfg.onPreTool ? {
      hooks: {
        PreToolUse: [{
          hooks: [async (input) => {
            rec.hook.push({ tool: input.tool_name, tool_use_id: input.tool_use_id, agent_id: input.agent_id ?? null, agent_type: input.agent_type ?? null, model: input.model ?? null, effort: input.effort ?? null });
            try { await cfg.onPreTool({ ...tools, input }); } catch (e) { rec.notes['hook_' + input.tool_use_id + '_error'] = String(e?.message ?? e).slice(0, 300); }
            return { continue: true };
          }],
        }],
      },
    } : {}),
    ...(cfg.options ?? {}),
  };
  const timer = setTimeout(() => { rec.timeout = true; finish(); setTimeout(() => abort.abort(), 3000); }, cfg.timeoutMs ?? 120000);
  let watching = false;
  const watch = () => {
    if (watching) return;
    watching = true;
    const t0 = Date.now();
    const iv = setInterval(() => {
      const waited = Date.now() - t0;
      const ready = (cfg.waitFor ?? []).every((c) => rec.done[c] >= 1) || waited > (cfg.waitMs ?? 45000);
      if (ready && server.inflight() === 0 && Date.now() - rec.last > (cfg.idleMs ?? 2000)) { clearInterval(iv); finish(); }
    }, 200);
  };
  active.add(name);
  try {
    q = query({ prompt: prompts(), options });
    setTimeout(() => sampleChildren(name), 400);
    for await (const m of q) {
      rec.last = Date.now();
      noteMessage(rec, m);
      if (m.type === 'system' && m.subtype === 'init' && cfg.onInit) await cfg.onInit(tools).catch((e) => { rec.notes.onInit_error = String(e?.message ?? e).slice(0, 300); });
      if (m.type !== 'result') continue;
      const step = cfg.afterResult?.[rec.results.length - 1];
      const queued = sent;
      if (step) {
        try { await step(tools); } catch (e) { rec.notes[`afterResult${rec.results.length}_error`] = String(e?.message ?? e).slice(0, 400); }
      }
      // A step that sent a prompt is answered by another result; anything else ends the scripted flow.
      if (sent === queued) watch();
    }
  } catch (e) {
    rec.error = String(e?.message ?? e).slice(0, 600);
  }
  clearTimeout(timer);
  finish();
  abort.abort();
  active.delete(name);
  rec.ms = Date.now() - rec.t0;
  rec.config_tree = tree(d.cfg).slice(0, 120);
  try { const cj = JSON.parse(fs.readFileSync(path.join(d.cfg, '.claude.json'), 'utf8')); rec.config_json = { keys: Object.keys(cj), userID: cj.userID ?? null, machineID: cj.machineID ?? cj.machineId ?? null, firstStartTime: cj.firstStartTime ?? null }; } catch {}
  if (cfg.atEnd) { try { await cfg.atEnd({ rec, d }); } catch (e) { rec.notes.atEnd_error = String(e?.message ?? e).slice(0, 300); } }
  for (const s of [server, proxy]) if (s) { if (s.closeAllConnections) s.closeAllConnections(); await new Promise((r) => s.close(r)); }
  await sleep(300);
  if (!process.env.PROBE_KEEP) fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  return rec;
}

function report(rec, show = []) {
  const out = (obs, data) => console.log(JSON.stringify({ run: rec.run, obs, ...data }));
  out('run', { about: rec.about, ms: rec.ms, env: rec.env_set, timeout: rec.timeout ?? false, error: rec.error ?? null });
  if (rec.init) out('init', { ...rec.init, tools: show.includes('init') ? rec.init.tools : (rec.init.tools ?? []).length, agents: show.includes('init') ? rec.init.agents : undefined, skills: show.includes('init') ? rec.init.skills : undefined, keys: show.includes('init') ? rec.init.keys : undefined, extra: show.includes('init') ? rec.init.extra : undefined });
  if (rec.inits.length > 1 || show.includes('inits')) out('inits', { each_turn: rec.inits });
  const paths = {};
  for (const r of rec.requests) paths[`${r.method} ${r.path}${r.query ?? ''}`] = (paths[`${r.method} ${r.path}${r.query ?? ''}`] ?? 0) + 1;
  out('http', { paths, auth: [...new Set(rec.requests.map((r) => r.auth))], inflight_max: rec.inflight_max });
  for (const r of rec.requests) {
    if (r.path !== '/v1/messages') continue;
    out('wire', {
      n: r.n, t: r.t, cls: r.cls, nth: r.nth, agent: r.agent_id ? String(r.agent_id).slice(0, 12) : null, model: r.model, thinking: r.thinking, output_config: r.output_config, speed: r.speed, max_tokens: r.max_tokens,
      other: show.includes('other') ? r.other : Object.keys(r.other ?? {}), betas: r.betas, tools_n: r.tools_n, workflow_tool: r.has_workflow_tool, shape: r.msg_shape?.join(' | '), role_system: r.role_system?.length ? r.role_system : undefined,
      replayed_thinking: r.replayed_thinking?.length ? r.replayed_thinking : undefined, ultracode_in: r.ultracode_in?.length ? r.ultracode_in : undefined, answered: r.answered, inflight: show.includes('inflight') ? r.inflight : undefined,
      first_user: r.cls === 'toolless' || show.includes('first_user') ? r.first_user : undefined, metadata: show.includes('metadata') ? r.metadata : undefined,
    });
  }
  if (show.includes('headers')) {
    const seen = new Set();
    for (const r of rec.requests) { const k = r.cls + ' ' + r.path; if (seen.has(k)) continue; seen.add(k); out('headers', { cls: r.cls, path: r.path, headers: r.headers }); }
  }
  if (rec.proxy.length) out('proxy', { refused: [...new Set(rec.proxy)] });
  out('sdk_messages', { counts: rec.messages, stream: Object.keys(rec.stream).length ? rec.stream : undefined, stream_samples: rec.stream_samples.length ? rec.stream_samples : undefined });
  if (show.includes('assistant')) for (const a of rec.assistant) out('assistant', a);
  if (show.includes('system')) for (const s of rec.system) out('system', { message: s });
  if (show.includes('other')) for (const s of rec.other) out('sdk_other', { message: s });
  for (const r of rec.results) out('result', show.includes('usage') ? r : { ...r, usage: undefined, modelUsage: Object.fromEntries(Object.entries(r.modelUsage ?? {}).map(([k, v]) => [k, { in: v.inputTokens, out: v.outputTokens, cost: v.costUSD }])) });
  if (rec.served.length || rec.not_offered.length) out('script', { served: rec.served, not_offered: rec.not_offered, done: rec.done, tool_results: show.includes('tool_results') ? rec.tool_results : Object.fromEntries(Object.entries(rec.tool_results).map(([k, v]) => [k, (v.is_error ? 'error: ' : 'ok: ') + v.text.slice(0, 110)])) });
  if (rec.hook.length && show.includes('hook')) out('hook', { calls: rec.hook });
  for (const [k, v] of Object.entries(rec.notes)) out('note', { key: k, value: v });
  if (show.includes('config')) out('config_dir', { tree: rec.config_tree, claude_json: rec.config_json ?? null });
  if (rec.stderr) out('stderr', { tail: rec.stderr.slice(-600) });
  if (rec.fake_errors.length) out('fake_errors', { errors: rec.fake_errors });
}

// ---------------------------------------------------------------- the runs

const turnThen = (fn, text) => async (t) => { if (fn) await fn(t); t.send(text); };
const flag = (settings, key) => (t) => t.note(key, async () => { await t.q.applyFlagSettings(settings); return 'applied ' + JSON.stringify(settings); });
const apiError = (type, message) => ({ type: 'error', error: { type, message }, request_id: 'req_fake' });
const firstFast = (make) => { let hit = 0; return ({ r }) => (r.cls === 'main' && r.speed === 'fast' && hit++ === 0 ? make() : null); };
const THINK = (text = 'Probe thinking: the file should be read first. <b>not markup</b>') => ({ r }) => (r.cls === 'toolless' ? null : { deltas: [{ thinking: text.slice(0, 20) }, { thinking: text.slice(20) }], signature: 'sig-probe-' + r.n });
const THINK_HIDDEN = ({ r }) => (r.cls === 'toolless' ? null : { deltas: [{ thinking: '', estimated_tokens: 120 }, { thinking: '', estimated_tokens: 480 }], signature: 'sig-hidden-' + r.n });
const modelsNote = (t) => t.note('supportedModels', async () => (await t.q.supportedModels()).map((m) => ({ value: m.value, resolved: m.resolvedModel ?? null, name: m.displayName, effort: m.supportsEffort ?? null, levels: m.supportedEffortLevels ?? null, adaptive: m.supportsAdaptiveThinking ?? null, fast: m.supportsFastMode ?? null, auto: m.supportsAutoMode ?? null })));
const contextNote = (detail) => (t) => t.note('context_' + detail, async () => { const c = await t.q.getContextUsage({ detail }); return { model: c.model, totalTokens: c.totalTokens, maxTokens: c.maxTokens, rawMaxTokens: c.rawMaxTokens, percentage: c.percentage, autoCompactThreshold: c.autoCompactThreshold ?? null, isAutoCompactEnabled: c.isAutoCompactEnabled, categories: (c.categories ?? []).map((x) => `${x.id ?? x.name}=${x.tokens}`), memoryFiles: c.memoryFiles ?? null }; });
const settingsNote = (key = 'getSettings') => (t) => t.note(key, async () => { const s = await t.q.getSettings(); return { keys: Object.keys(s ?? {}), applied: s?.applied ?? null, effective_probe: Object.fromEntries(['fastMode', 'ultracode', 'crossSessionInbound', 'disableSkillShellExecution', 'effortLevel', 'model', 'autoMemoryEnabled', 'workflowSizeGuideline', 'workflowKeywordTriggerEnabled', 'probeUnknownKey'].map((k) => [k, s?.effective?.[k] ?? null])), sources: (s?.sources ?? []).map((x) => ({ source: x.source, keys: Object.keys(x.settings ?? {}) })), errors: s?.errors ?? null }; });
const BIG = { start: { input_tokens: 2000000, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, delta: { output_tokens: 100000 } };
const USAGE_V1 = { start: { input_tokens: 1000, cache_creation_input_tokens: 2000, cache_read_input_tokens: 30000, output_tokens: 3, cache_creation: { ephemeral_5m_input_tokens: 1500, ephemeral_1h_input_tokens: 500 } }, delta: { output_tokens: 700 } };
const USAGE_V2 = { start: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 }, delta: { input_tokens: 1000, cache_creation_input_tokens: 2000, cache_read_input_tokens: 30000, output_tokens: 700 } };
const USAGE_V3 = { start: { input_tokens: 1000, cache_creation_input_tokens: 2000, cache_read_input_tokens: 30000, output_tokens: 3 }, delta: { input_tokens: 5000, cache_creation_input_tokens: 6000, cache_read_input_tokens: 70000, output_tokens: 700 } };
const mainOnly = (u) => ({ r }) => (r.cls === 'main' ? u : null);
const EFFORT_STEPS = {
  convs: [main([READ('r1')], [READ('r2'), READ('r3')], [], [])],
  onPreTool: async ({ input, q, note }) => { if (input.tool_use_id === 'r2') await note('mid_turn_low', async () => { await q.applyFlagSettings({ effortLevel: 'low' }); return 'applied during the r2 hook'; }); },
  afterResult: [turnThen(flag({ effortLevel: 'high' }, 'set_high'), 'PROBE_TURN_2 go'), turnThen(flag({ effortLevel: 'max' }, 'set_max'), 'PROBE_TURN_3 go'), turnThen(flag({ effortLevel: null }, 'set_null'), 'PROBE_TURN_4 go')],
  show: ['hook'],
};
const EXTRA_BODY = JSON.stringify({ output_config: { effort: 'max' }, thinking: { type: 'disabled' }, speed: 'fast', model: 'claude-extra-body-model', max_tokens: 777, probe_marker: { a: 1 }, anthropic_beta: ['probe-beta-2099-01-01'], metadata: { user_id: 'probe-user' } });
const AGENT_MODELS = (prefix) => [
  main([
    AGENT('ag_haiku', `${prefix}_A say done`, { model: 'haiku' }), AGENT('ag_sonnet', `${prefix}_B say done`, { model: 'sonnet' }), AGENT('ag_opus', `${prefix}_C say done`, { model: 'opus' }), AGENT('ag_fable', `${prefix}_D say done`, { model: 'fable' }),
    AGENT('ag_explore', `${prefix}_E say done`, { subagent_type: 'Explore' }), AGENT('ag_plan', `${prefix}_F say done`, { subagent_type: 'Plan' }), AGENT('ag_claude', `${prefix}_G say done`, { subagent_type: 'claude' }),
    AGENT('ag_literal', `${prefix}_H say done`, { model: 'claude-3-opus-20240229' }), AGENT('ag_default', `${prefix}_I say done`),
  ]),
  ...'ABCDEFGHI'.split('').map((c, i) => sub(['haiku', 'sonnet', 'opus', 'fable', 'explore', 'plan', 'claude', 'literal', 'default'][i], `${prefix}_${c}`)),
];
const WF_MODELS = wfScript("const a = await agent('WFM_A say done', { label: 'a', model: 'haiku' })\nconst b = await agent('WFM_B say done', { label: 'b' })\nconst c = await agent('WFM_C say done', { label: 'c', model: 'claude-3-opus-20240229' })\nreturn a + b + c");
const REQUEST_TOUR = {
  convs: [main([READ('r1'), AGENT('ag1', 'SUBR_PROBE do the steps'), WORKFLOW('wf1', WF_ONE('WFR_PROBE'))]), sub('sub', 'SUBR_PROBE', [READ('s_r1')]), sub('wf', 'WFR_PROBE', [READ('w_r1')], 'workflow')],
  waitFor: ['wf'], idleMs: 4000, proxy: true,
  afterResult: [async (t) => { await modelsNote(t); await contextNote('full')(t); }],
  show: ['headers', 'metadata', 'config'],
};

const RUNS = {
  // B1 fast mode
  F_app: { about: 'app env, settings.fastMode true', proxy: true, options: { settings: { fastMode: true } }, convs: [main([READ('r1')], [], [])], afterResult: [turnThen((t) => t.sleep(4000), 'PROBE_TURN_2 go'), turnThen(null, 'PROBE_TURN_3 go')] },
  F_skip: { about: 'app env + CLAUDE_CODE_SKIP_FAST_MODE_NETWORK_ERRORS=1', env: { CLAUDE_CODE_SKIP_FAST_MODE_NETWORK_ERRORS: '1' }, options: { settings: { fastMode: true } }, convs: [main([READ('r1')], [])], afterResult: [turnThen((t) => t.sleep(4000), 'PROBE_TURN_2 go')] },
  F_noness: { about: 'app env without CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: undefined }, proxy: true, options: { settings: { fastMode: true } }, convs: [main([READ('r1')], [])], afterResult: [turnThen((t) => t.sleep(4000), 'PROBE_TURN_2 go')] },
  F_noness_skip: { about: 'same, plus the skip switch', env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: undefined, CLAUDE_CODE_SKIP_FAST_MODE_NETWORK_ERRORS: '1' }, proxy: true, options: { settings: { fastMode: true } }, convs: [main([READ('r1')], [])], afterResult: [turnThen((t) => t.sleep(4000), 'PROBE_TURN_2 go')] },
  F_mid: { about: 'fast mode switched mid-session', convs: [main([], [], [], [])], afterResult: [turnThen(flag({ fastMode: true }, 'on'), 'PROBE_TURN_2 go'), turnThen(flag({ fastMode: false }, 'off'), 'PROBE_TURN_3 go'), turnThen(flag({ fastMode: true }, 'on_again'), 'PROBE_TURN_4 go')] },
  F_sonnet: { about: 'fast mode on a model without it', model: 'claude-sonnet-5-5', options: { settings: { fastMode: true } }, convs: [main([])] },
  F_3p: { about: 'fast mode with a third-party model name', model: TP, env: thirdParty(), options: { settings: { fastMode: true } }, convs: [main([])] },
  F_429_short: { about: '429 with retry-after 2 on the first fast request', options: { settings: { fastMode: true } }, convs: [main([READ('r1')], [])], fake: { error: firstFast(() => ({ status: 429, headers: { 'retry-after': '2' }, body: apiError('rate_limit_error', 'fake: rate limited') })) }, afterResult: [turnThen(null, 'PROBE_TURN_2 go')], timeoutMs: 90000, show: ['system', 'other'] },
  F_429_long: { about: '429 with retry-after 3600 on the first fast request', options: { settings: { fastMode: true } }, convs: [main([READ('r1')], [])], fake: { error: firstFast(() => ({ status: 429, headers: { 'retry-after': '3600' }, body: apiError('rate_limit_error', 'fake: rate limited') })) }, afterResult: [turnThen(null, 'PROBE_TURN_2 go')], timeoutMs: 90000, show: ['system', 'other'] },
  F_429_none: { about: '429 without retry-after on the first fast request', options: { settings: { fastMode: true } }, convs: [main([READ('r1')], [])], fake: { error: firstFast(() => ({ status: 429, body: apiError('rate_limit_error', 'fake: rate limited') })) }, afterResult: [turnThen(null, 'PROBE_TURN_2 go')], timeoutMs: 90000, show: ['system', 'other'] },
  F_400_fast: { about: '400 "Fast mode is not enabled" on the first fast request', options: { settings: { fastMode: true } }, convs: [main([READ('r1')], [])], fake: { error: firstFast(() => ({ status: 400, body: apiError('invalid_request_error', 'Fast mode is not enabled for this organization.') })) }, afterResult: [turnThen(null, 'PROBE_TURN_2 go')], timeoutMs: 90000, show: ['system', 'other'] },
  F_400_extra: { about: '400 "speed: Extra inputs are not permitted" on every fast request', options: { settings: { fastMode: true } }, convs: [main([READ('r1')], [])], fake: { error: ({ r }) => (r.cls === 'main' && r.speed === 'fast' ? { status: 400, body: apiError('invalid_request_error', 'speed: Extra inputs are not permitted') } : null) }, afterResult: [turnThen(null, 'PROBE_TURN_2 go')], timeoutMs: 90000, show: ['system', 'other'] },

  // What the session does when an endpoint refuses a field with a 400 (as a strict third-party endpoint would)
  P_400_ctx: { about: '400 on every request that carries context_management, Claude model', convs: [main([READ('r1')])], fake: { error: ({ j, r }) => (r.cls === 'main' && j.context_management ? { status: 400, body: apiError('invalid_request_error', 'context_management: Extra inputs are not permitted') } : null) }, timeoutMs: 90000, show: ['system', 'other'] },
  P_400_oc_3p: { about: '400 on every request that carries output_config, third-party name', model: TP, env: thirdParty(), convs: [main([READ('r1')])], fake: { error: ({ j, r }) => (r.cls === 'main' && j.output_config ? { status: 400, body: apiError('invalid_request_error', 'output_config: Extra inputs are not permitted') } : null) }, timeoutMs: 90000, show: ['system', 'other'] },
  P_400_role_3p: { about: '400 on every request with a role system message, third-party name', model: TP, env: thirdParty(), convs: [main([READ('r1')])], fake: { error: ({ j, r }) => (r.cls === 'main' && (j.messages ?? []).some((m) => m.role === 'system') ? { status: 400, body: apiError('invalid_request_error', "messages.1.role: Input should be 'user' or 'assistant'") } : null) }, timeoutMs: 90000, show: ['system', 'other'] },

  // B2 thinking
  T_sum: { about: 'adaptive + summarized, thinking block streamed', options: { thinking: { type: 'adaptive', display: 'summarized' } }, convs: [main([READ('r1')])], fake: { thinking: THINK() }, show: ['assistant', 'system'] },
  T_sum_partial: { about: 'same with includePartialMessages', options: { thinking: { type: 'adaptive', display: 'summarized' }, includePartialMessages: true }, convs: [main([READ('r1')])], fake: { thinking: THINK() }, show: ['assistant', 'system'] },
  T_none: { about: 'no thinking option, thinking block streamed', convs: [main([READ('r1')])], fake: { thinking: THINK() }, show: ['assistant', 'system'] },
  T_omit: { about: 'display omitted, empty thinking with estimated_tokens', options: { thinking: { type: 'adaptive', display: 'omitted' } }, convs: [main([READ('r1')])], fake: { thinking: THINK_HIDDEN }, show: ['assistant', 'system'] },
  T_omit_partial: { about: 'same with includePartialMessages', options: { thinking: { type: 'adaptive', display: 'omitted' }, includePartialMessages: true }, convs: [main([READ('r1')])], fake: { thinking: THINK_HIDDEN }, show: ['assistant', 'system'] },
  T_cl_enabled: { about: 'Claude model, enabled with budget 4000', options: { thinking: { type: 'enabled', budgetTokens: 4000 } }, convs: [main([])] },
  T_old_enabled: { about: 'older Claude model, enabled with budget 4000', model: 'claude-sonnet-4-5', options: { thinking: { type: 'enabled', budgetTokens: 4000 } }, convs: [main([])] },
  T_old_disabled: { about: 'older Claude model, disabled', model: 'claude-sonnet-4-5', options: { thinking: { type: 'disabled' } }, convs: [main([])] },
  T_old_none: { about: 'older Claude model, no thinking option', model: 'claude-sonnet-4-5', convs: [main([])] },
  T_3p_disabled: { about: 'third-party name, betas off, disabled', model: TP, env: thirdParty(), options: { thinking: { type: 'disabled' } }, convs: [main([])] },
  T_3p_enabled: { about: 'third-party name, betas off, enabled 4000, thinking streamed', model: TP, env: thirdParty(), options: { thinking: { type: 'enabled', budgetTokens: 4000 } }, convs: [main([READ('r1')])], fake: { thinking: THINK() }, show: ['assistant'] },
  T_3p_sum: { about: 'third-party name, betas off, adaptive + summarized', model: TP, env: thirdParty(), options: { thinking: { type: 'adaptive', display: 'summarized' } }, convs: [main([])] },

  // B3 ultracode and workflow settings
  U_off: { about: 'baseline, Claude model', convs: [main([])] },
  U_on: { about: 'ultracode on, Claude model', options: { settings: { ultracode: true } }, convs: [main([])], onInit: settingsNote() },
  U_3p_off: { about: 'baseline, third-party name', model: TP, env: thirdParty(), convs: [main([])] },
  U_3p: { about: 'ultracode on, third-party name, betas off', model: TP, env: thirdParty(), options: { settings: { ultracode: true } }, convs: [main([])], onInit: settingsNote() },
  U_dis: { about: 'ultracode on, Workflow disallowed', options: { settings: { ultracode: true }, disallowedTools: ['WebFetch', 'WebSearch', 'Workflow'] }, convs: [main([WORKFLOW('wf_blocked', WF_ONE('WFX_PROBE'), true)])], onInit: settingsNote(), show: ['init', 'tool_results'] },
  U_kw: { about: 'keyword in the prompt, no origin', prompt: 'PROBE_TURN_1 ultracode: tidy the project', convs: [main([])] },
  U_kw_h: { about: 'keyword in the prompt, origin human', prompt: 'PROBE_TURN_1 ultracode: tidy the project', promptExtra: { origin: { kind: 'human' } }, convs: [main([])] },
  U_kw_h_off: { about: 'keyword, origin human, trigger disabled', prompt: 'PROBE_TURN_1 ultracode: tidy the project', promptExtra: { origin: { kind: 'human' } }, options: { settings: { workflowKeywordTriggerEnabled: false } }, convs: [main([])] },
  U_kw_off: { about: 'keyword, no origin, trigger disabled', prompt: 'PROBE_TURN_1 ultracode: tidy the project', options: { settings: { workflowKeywordTriggerEnabled: false } }, convs: [main([])] },
  U_sz_small: { about: 'ultracode on, size guideline small', options: { settings: { ultracode: true, workflowSizeGuideline: 'small' } }, convs: [main([])] },
  U_sz_large: { about: 'ultracode on, size guideline large', options: { settings: { ultracode: true, workflowSizeGuideline: 'large' } }, convs: [main([])] },
  U_sz_unres: { about: 'ultracode on, size guideline unrestricted', options: { settings: { ultracode: true, workflowSizeGuideline: 'unrestricted' } }, convs: [main([])] },
  U_sz_small_off: { about: 'ultracode off, size guideline small', options: { settings: { workflowSizeGuideline: 'small' } }, convs: [main([])] },
  U_c0: { about: 'four workflow agents (Promise.all), default concurrency', ...fourAgents(WF_FOUR) },
  U_c0_par: { about: 'four workflow agents (parallel()), default concurrency', ...fourAgents(WF_FOUR_PARALLEL) },
  U_c1: { about: 'four workflow agents, CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS=1', ...fourAgents(WF_FOUR, { CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS: '1' }) },
  U_c2: { about: 'four workflow agents, CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS=2', ...fourAgents(WF_FOUR, { CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS: '2' }) },
  U_c3: { about: 'four workflow agents (parallel()), CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS=3', ...fourAgents(WF_FOUR_PARALLEL, { CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS: '3' }) },
  U_c4: { about: 'four workflow agents, CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS=4', ...fourAgents(WF_FOUR, { CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS: '4' }) },

  // B4 models
  M_set: {
    about: 'setModel mid-turn and between turns',
    convs: [main([READ('r1'), READ('r2')], [], [], [], [])],
    onInit: modelsNote,
    onPreTool: async ({ input, q, note }) => { if (input.tool_use_id === 'r1') await note('mid_turn_setModel', async () => { await q.setModel('claude-sonnet-5-5'); return 'resolved during the r1 hook'; }); },
    afterResult: [turnThen((t) => t.note('set_haiku', async () => { await t.q.setModel('claude-haiku-5-5'); return 'ok'; }), 'PROBE_TURN_2 go'), turnThen((t) => t.note('set_unknown', async () => { await t.q.setModel('gpt-probe-9'); return 'ok'; }), 'PROBE_TURN_3 go'), turnThen((t) => t.note('set_alias', async () => { await t.q.setModel('opus'); return 'ok'; }), 'PROBE_TURN_4 go'), turnThen((t) => t.note('set_default', async () => { await t.q.setModel(); return 'ok'; }), 'PROBE_TURN_5 go')],
    show: ['hook', 'system'],
  },
  M_3p_models: { about: 'supportedModels with a third-party name and the alias variables', model: TP, env: thirdParty(), convs: [main([])], onInit: async (t) => { await modelsNote(t); await settingsNote()(t); } },
  M_3p_noalias: { about: 'supportedModels with a third-party name, no alias variables', model: TP, env: { CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1' }, convs: [main([])], onInit: modelsNote },
  M_agent: { about: 'Agent tool model parameter, Claude model', convs: AGENT_MODELS('SUBM'), timeoutMs: 180000, show: ['tool_results'] },
  M_agent_3p: { about: 'Agent tool model parameter, third-party name with alias variables', model: TP, env: thirdParty(), convs: AGENT_MODELS('SUBM'), timeoutMs: 180000, show: ['tool_results'] },
  M_agent_3p_nosub: { about: 'same without CLAUDE_CODE_SUBAGENT_MODEL', model: TP, env: { ...thirdParty(), CLAUDE_CODE_SUBAGENT_MODEL: undefined }, convs: AGENT_MODELS('SUBM'), timeoutMs: 180000, show: ['tool_results'] },
  M_agent_3p_fable: { about: 'same as M_agent_3p plus ANTHROPIC_DEFAULT_FABLE_MODEL', model: TP, env: { ...thirdParty(), ANTHROPIC_DEFAULT_FABLE_MODEL: TP }, convs: AGENT_MODELS('SUBM'), timeoutMs: 180000, onInit: modelsNote },
  M_agent_3p_force: { about: 'same as M_agent_3p plus CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1', model: TP, env: { ...thirdParty(), CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '1' }, convs: AGENT_MODELS('SUBM'), timeoutMs: 180000 },
  M_wf_3p_pin: { about: 'workflow agent() model option with CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL', model: TP, env: { ...thirdParty(), CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL: TP }, convs: [main([WORKFLOW('wfm', WF_MODELS)]), sub('wf', 'WFM_', [], 'workflow')], waitMs: 30000, idleMs: 5000, show: ['tool_results'] },
  M_wf_3p_avail: { about: 'workflow agent() model option with settings.availableModels', model: TP, env: thirdParty(), options: { settings: { availableModels: [TP, TP_FAST] } }, convs: [main([WORKFLOW('wfm', WF_MODELS), AGENT('ag_fable', 'SUBM_D say done', { model: 'fable' })]), sub('wf', 'WFM_', [], 'workflow'), sub('fable', 'SUBM_D')], waitMs: 30000, idleMs: 5000, onInit: async (t) => { await modelsNote(t); await settingsNote()(t); }, afterResult: [turnThen((t) => t.note('set_unlisted', async () => { await t.q.setModel('gpt-probe-9'); return 'ok'; }), 'PROBE_TURN_2 go')], show: ['tool_results', 'system'] },
  M_wf: { about: 'workflow agent() model option, Claude model', convs: [main([WORKFLOW('wfm', WF_MODELS)]), sub('wf', 'WFM_', [], 'workflow')], waitMs: 30000, idleMs: 5000, show: ['tool_results'] },
  M_wf_3p: { about: 'workflow agent() model option, third-party name', model: TP, env: thirdParty(), convs: [main([WORKFLOW('wfm', WF_MODELS)]), sub('wf', 'WFM_', [], 'workflow')], waitMs: 30000, idleMs: 5000, show: ['tool_results'] },

  // B5 context
  C_cl: { about: 'context usage, Claude model', convs: [main([])], afterResult: [contextNote('summary')] },
  C_cl_max: { about: 'Claude model + CLAUDE_CODE_MAX_CONTEXT_TOKENS', env: { CLAUDE_CODE_MAX_CONTEXT_TOKENS: '131072' }, convs: [main([])], afterResult: [contextNote('summary')] },
  C_3p: { about: 'context usage, third-party name', model: TP, env: thirdParty(), convs: [main([])], afterResult: [contextNote('summary')] },
  C_3p_max: { about: 'third-party + CLAUDE_CODE_MAX_CONTEXT_TOKENS=131072', model: TP, env: { ...thirdParty(), CLAUDE_CODE_MAX_CONTEXT_TOKENS: '131072' }, convs: [main([])], afterResult: [contextNote('summary')] },
  C_3p_acw: { about: 'third-party + CLAUDE_CODE_AUTO_COMPACT_WINDOW=120000', model: TP, env: { ...thirdParty(), CLAUDE_CODE_AUTO_COMPACT_WINDOW: '120000' }, convs: [main([])], afterResult: [contextNote('summary')] },
  C_3p_both: { about: 'third-party + both variables', model: TP, env: { ...thirdParty(), CLAUDE_CODE_MAX_CONTEXT_TOKENS: '131072', CLAUDE_CODE_AUTO_COMPACT_WINDOW: '120000' }, convs: [main([])], afterResult: [contextNote('summary')] },
  C_3p_1m: { about: 'third-party name with [1m]', model: TP + '[1m]', env: thirdParty(TP + '[1m]'), convs: [main([])], afterResult: [contextNote('summary')] },

  // B6 session settings and auto memory
  S_ok: { about: 'crossSessionInbound refuse + disableSkillShellExecution, ultracode as the canary', options: { settings: { ultracode: true, crossSessionInbound: 'refuse', disableSkillShellExecution: true } }, convs: [main([])], onInit: settingsNote(), show: ['init'] },
  S_unknown: { about: 'an unknown key beside the canary', options: { settings: { ultracode: true, probeUnknownKey: { a: 1 } } }, convs: [main([])], onInit: settingsNote() },
  S_badenum: { about: 'a bad enum value beside the canary', options: { settings: { ultracode: true, crossSessionInbound: 'banana' } }, convs: [main([])], onInit: settingsNote() },
  S_badtype: { about: 'a wrong type beside the canary', options: { settings: { ultracode: true, disableSkillShellExecution: 'yes' } }, convs: [main([])], onInit: settingsNote() },
  S_mid: {
    about: 'the same through applyFlagSettings',
    convs: [main([], [], [], [])],
    afterResult: [
      turnThen(async (t) => { await flag({ ultracode: true, crossSessionInbound: 'banana' }, 'bad_enum')(t); await settingsNote('settings_after_bad_enum')(t); }, 'PROBE_TURN_2 go'),
      turnThen(async (t) => { await flag({ ultracode: true, probeUnknownKey: 1 }, 'unknown_key')(t); await settingsNote('settings_after_unknown_key')(t); }, 'PROBE_TURN_3 go'),
      turnThen(async (t) => { await flag({ crossSessionInbound: 'refuse', disableSkillShellExecution: true }, 'good')(t); await settingsNote('settings_after_good')(t); }, 'PROBE_TURN_4 go'),
    ],
  },
  S_mid_badtype: {
    about: 'a wrong type through applyFlagSettings after good settings',
    options: { settings: { ultracode: true } },
    convs: [main([], [])],
    afterResult: [turnThen(async (t) => { await flag({ crossSessionInbound: 'refuse', disableSkillShellExecution: 'yes' }, 'bad_type')(t); await settingsNote('settings_after_bad_type')(t); }, 'PROBE_TURN_2 go')],
  },
  A_def: { about: 'auto memory, default', convs: [main([])], onInit: (t) => t.note('memoryDialog', async () => clip(await t.q.getMemoryDialog(), 1500)), afterResult: [contextNote('summary')], show: ['config', 'init'] },
  A_env: { about: 'CLAUDE_CODE_DISABLE_AUTO_MEMORY=1', env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }, convs: [main([])], onInit: (t) => t.note('memoryDialog', async () => clip(await t.q.getMemoryDialog(), 1500)), afterResult: [contextNote('summary')], show: ['config'] },
  A_set: { about: 'settings.autoMemoryEnabled false', options: { settings: { autoMemoryEnabled: false } }, convs: [main([])], afterResult: [contextNote('summary')], show: ['config'] },

  // B7 usage and budget
  B_v1: { about: 'usage in message_start, output in message_delta', convs: [main([])], fake: { usage: mainOnly(USAGE_V1) }, show: ['usage'] },
  B_v2: { about: 'usage only in message_delta', convs: [main([])], fake: { usage: mainOnly(USAGE_V2) }, show: ['usage'] },
  B_v3: { about: 'different numbers in message_start and message_delta', convs: [main([])], fake: { usage: mainOnly(USAGE_V3) }, show: ['usage'] },
  B_unk: { about: 'same usage as B_v1, third-party name', model: TP, env: thirdParty(), convs: [main([])], fake: { usage: mainOnly(USAGE_V1) }, show: ['usage'] },
  B_bud_cl: { about: 'maxBudgetUsd 1, huge usage, Claude model', options: { maxBudgetUsd: 1 }, convs: [main([READ('r1'), READ('r2'), READ('r3'), READ('r4')], [])], fake: { usage: mainOnly(BIG) }, afterResult: [turnThen(null, 'PROBE_TURN_2 go')] },
  B_bud_3p: { about: 'maxBudgetUsd 1, huge usage, third-party name', model: TP, env: thirdParty(), options: { maxBudgetUsd: 1 }, convs: [main([READ('r1'), READ('r2'), READ('r3'), READ('r4')], [])], fake: { usage: mainOnly(BIG) }, afterResult: [turnThen(null, 'PROBE_TURN_2 go')] },
  B_bud_sub: { about: 'maxBudgetUsd 1, only the subagent reports huge usage', options: { maxBudgetUsd: 1 }, convs: [main([AGENT('ag1', 'SUBB_PROBE do the steps'), READ('r1'), READ('r2')], []), sub('sub', 'SUBB_PROBE', [READ('s_r1'), READ('s_r2')])], fake: { usage: ({ r }) => (r.cls === 'sub' ? BIG : null) }, afterResult: [turnThen(null, 'PROBE_TURN_2 go')] },
  B_bud_wf: { about: 'maxBudgetUsd 1, only the workflow agent reports huge usage', options: { maxBudgetUsd: 1 }, convs: [main([WORKFLOW('wf1', WF_ONE('WFB_PROBE'))], [READ('r1')], []), sub('wf', 'WFB_PROBE', [READ('w_r1'), READ('w_r2')], 'workflow')], fake: { usage: ({ r }) => (r.cls === 'workflow' ? BIG : null) }, waitFor: ['wf'], idleMs: 5000, afterResult: [async (t) => { for (let i = 0; i < 150 && !t.rec.done.wf; i++) await t.sleep(200); await t.sleep(4000); t.send('PROBE_TURN_2 go'); }] },

  // B8 requests
  R_1p: { about: 'paths and headers, app env, first-party', ...REQUEST_TOUR },
  R_3p: { about: 'paths and headers, third-party env', model: TP, env: thirdParty(), ...REQUEST_TOUR },
  R_noness: { about: 'paths and headers without CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: undefined }, ...REQUEST_TOUR },

  // B9 effort changes and CLAUDE_CODE_EXTRA_BODY
  E_cl: { about: 'effort changed mid-session, Claude model', ...EFFORT_STEPS },
  E_cl_nobeta: { about: 'same, Claude model with experimental betas off', env: { CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1' }, ...EFFORT_STEPS },
  E_3p: { about: 'same, third-party name with betas off', model: TP, env: thirdParty(), ...EFFORT_STEPS },
  X_body: { about: 'CLAUDE_CODE_EXTRA_BODY with output_config, thinking, speed, model and more; effort low', env: { CLAUDE_CODE_EXTRA_BODY: EXTRA_BODY }, options: { effort: 'low' }, convs: [main([AGENT('ag1', 'SUBX_PROBE say done')]), sub('sub', 'SUBX_PROBE')], show: ['other', 'metadata'] },
  X_body_tb: { about: 'CLAUDE_CODE_EXTRA_BODY with only output_config.task_budget', env: { CLAUDE_CODE_EXTRA_BODY: JSON.stringify({ output_config: { task_budget: { type: 'tokens', total: 50000 } } }) }, options: { effort: 'low' }, convs: [main([])], show: ['other'] },
  X_body_3p: { about: 'CLAUDE_CODE_EXTRA_BODY, third-party name', model: TP, env: { ...thirdParty(), CLAUDE_CODE_EXTRA_BODY: EXTRA_BODY }, options: { effort: 'low' }, convs: [main([])], show: ['other', 'metadata'] },
};

// ---------------------------------------------------------------- main

if (process.argv[2] === '--list') { for (const [k, v] of Object.entries(RUNS)) console.log(k.padEnd(16), v.about ?? ''); process.exit(0); }
if (!process.argv[2]) { console.error('usage: node probe-controls-b.mjs <empty scratch folder> [RUN,RUN]'); process.exit(2); }
fs.mkdirSync(path.resolve(process.argv[2]), { recursive: true });
// The real (long) path: an 8.3 short path makes the SDK treat files in the working folder as outside it.
const root = fs.realpathSync.native(path.resolve(process.argv[2]));
const want = (process.argv[3] ?? Object.keys(RUNS).join(',')).split(',').flatMap((w) => (RUNS[w] ? [w] : Object.keys(RUNS).filter((k) => w.endsWith('_') && k.startsWith(w))));
if (!want.length) { console.error('no such run; try --list'); process.exit(2); }
const all = {};
const pending = [...want];
const worker = async () => {
  for (let name = pending.shift(); name; name = pending.shift()) {
    const rec = await run(name, root, RUNS[name]);
    all[name] = rec;
    report(rec, RUNS[name].show ?? []);
  }
};
await Promise.all(Array.from({ length: Math.max(1, Number(process.env.PROBE_PARALLEL ?? 1)) }, worker));
const outFile = path.join(root, `probe-controls-b-out-${want[0]}${want.length > 1 ? `-and-${want.length - 1}-more-${sha(want.join(','))}` : ''}.json`);
fs.writeFileSync(outFile, JSON.stringify(all, null, 1));
await sleep(1500);
const left = await leftovers();
for (const p of left) if (started.has(p.ProcessId)) { try { process.kill(p.ProcessId); } catch {} }
console.log(JSON.stringify({ run: '*', obs: 'processes', started: [...started].map(([pid, p]) => ({ pid, name: p.name, run: p.run })), still_running_after_runs: left, out: outFile }));
if (process.env.PROBE_SHOW_ARGV) for (const [pid, p] of started) console.log(JSON.stringify({ run: p.run, obs: 'argv', pid, cmd: p.cmd.replace(/\s+/g, ' ').slice(0, 4000) }));
process.exit(0);
