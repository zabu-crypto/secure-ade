// Probe: what the Agent SDK's message stream says about spend, for the task meter (docs/controls-spec.md,
// lean scope of 2026-12-23: the meter is fed by what the SDK reports). The project's own SDK, a fake
// model on loopback, a random key, a dead proxy port; nothing leaves the machine.
//
//   node tests/probe-controls-usage.mjs <empty scratch folder>
//
// Prints one JSON line per observation and writes them to <scratch>/probe-out.jsonl. What it showed
// with SDK 0.3.353 (Claude Code 2.1.353), and what the meter is built on (crates/ade-core/src/controls.rs
// `Meter`, adapters/claude-code/controls.ts `usageEvent`, `usageTotal`):
//  - A response arrives as one assistant message per content block (thinking, text, tool_use), each
//    with the response's id and the usage its stream STARTED with (output_tokens 1): the output only
//    shows in the turn's result. So the meter counts a response once, by id, and its output is in
//    the figures only from the turn's end.
//  - A subagent's assistant messages carry `agent_id`, the same id as its task events and the
//    x-claude-code-agent-id header. A workflow agent's messages are not in the stream at all.
//  - `result.total_cost_usd` and `result.modelUsage` are running totals of the whole session (every
//    agent, workflow agents included), priced with Claude Code's own table: the model table's
//    figures (0.0234 USD a response here, fast mode at twice the price).
//  - `fast_mode_state` is on every init and result; `initializationResult().models` lists each
//    model's effort levels (capped by `maxEffortLevel`); `getSettings()` names the flag layer;
//    `getContextUsage({detail:'summary'})` gives totalTokens, maxTokens, percentage,
//    autoCompactThreshold and model; a subagent started without run_in_background runs in the
//    background (task_started.is_backgrounded true) and its end starts a turn of its own.

import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { query } from '../adapters/claude-code/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs';
import { fileURLToPath } from 'node:url';
/** The Claude Code the SDK runs: the test pin the built-in registry entry names as tested (docs/runtime-spec.md
 *  §11.7). The SDK is installed without a binary of its own (MR.1); ADE_CLAUDE_EXE names another program. */
const CLAUDE_EXE = process.env.ADE_CLAUDE_EXE || (() => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const e = JSON.parse(fs.readFileSync(path.join(root, 'crates', 'ade-core', 'runtimes', 'claude-code.json'), 'utf8'));
  return path.join(root, 'tests', 'runtimes', e.id, e.agent.compat.tested[0].version, 'claude.exe');
})();

const dir = path.resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw new Error('usage: node tests/probe-controls-usage.mjs <empty scratch folder>');
const wt = path.join(dir, 'wt');
fs.mkdirSync(wt, { recursive: true });
fs.writeFileSync(path.join(wt, 'a.txt'), 'INSIDE\n');
const sink = fs.createWriteStream(path.join(dir, 'probe-out.jsonl'));
const log = (o) => {
  const line = JSON.stringify(o);
  sink.write(line + '\n');
  console.log(line);
};

// What every streamed answer reports: at its start, and at its end (the end replaces the output).
const START = { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 3000, cache_creation_input_tokens: 500, cache_creation: { ephemeral_5m_input_tokens: 300, ephemeral_1h_input_tokens: 200 } };
const END = { output_tokens: 200 };
let n = 0;

const textOf = (m) => (typeof m.content === 'string' ? m.content : (m.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n'));
const toolResults = (msgs) => msgs.reduce((k, m) => k + (m.role === 'user' && Array.isArray(m.content) ? m.content.filter((b) => b.type === 'tool_result').length : 0), 0);

function sse(res, model, blocks, stop, fast) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const speed = fast ? { speed: 'fast' } : {};
  ev('message_start', { message: { id: `msg_p_${n}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { ...START, ...speed } } });
  blocks.forEach((b, i) => {
    if (b.type === 'thinking') {
      ev('content_block_start', { index: i, content_block: { type: 'thinking', thinking: '', signature: '' } });
      ev('content_block_delta', { index: i, delta: { type: 'thinking_delta', thinking: b.thinking } });
      ev('content_block_delta', { index: i, delta: { type: 'signature_delta', signature: 'sig-p' } });
    } else if (b.type === 'text') {
      ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
      ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: b.text } });
    } else {
      ev('content_block_start', { index: i, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } });
      ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    }
    ev('content_block_stop', { index: i });
  });
  ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { ...END, ...speed } });
  ev('message_stop', {});
  res.end();
}

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    n++;
    let j = {};
    try { j = JSON.parse(body); } catch {}
    const agent = req.headers['x-claude-code-agent-id'] ?? null;
    if (req.url.startsWith('/v1/messages/count_tokens') || !j.stream) {
      log({ request: n, path: req.url, stream: !!j.stream });
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(req.url.includes('count_tokens') ? '{"input_tokens":1}' : JSON.stringify({ id: `msg_p_${n}`, type: 'message', role: 'assistant', model: j.model, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } }));
    }
    const msgs = j.messages ?? [];
    const k = toolResults(msgs);
    const second = msgs.some((m) => m.role === 'user' && textOf(m).includes('second turn'));
    let blocks;
    let stop = 'end_turn';
    if (!(j.tools ?? []).length || agent || second) blocks = [{ type: 'text', text: agent ? 'agent done' : 'ok' }];
    else if (k === 0) [blocks, stop] = [[{ type: 'thinking', thinking: 'THINK' }, { type: 'text', text: 'reading' }, { type: 'tool_use', id: 'toolu_read', name: 'Read', input: { file_path: path.join(wt, 'a.txt') } }], 'tool_use'];
    else if (k === 1) [blocks, stop] = [[{ type: 'tool_use', id: 'toolu_agent', name: 'Agent', input: { description: 'sub one', prompt: 'SUB-A say hi', subagent_type: 'general-purpose' } }], 'tool_use'];
    else blocks = [{ type: 'text', text: 'phase 0 done' }];
    log({ request: n, agent, model: j.model, speed: j.speed ?? null, effort: j.output_config?.effort ?? null, tool_results: k });
    sse(res, j.model, blocks, stop, j.speed === 'fast');
  });
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const env = {};
for (const k of ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'PATH', 'TEMP', 'TMP', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'USERNAME']) {
  if (process.env[k] !== undefined) env[k] = process.env[k];
}
Object.assign(env, {
  ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, ANTHROPIC_API_KEY: 'sk-ant-probe-' + randomBytes(12).toString('hex'),
  CLAUDE_CONFIG_DIR: path.join(dir, 'config'), DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1,localhost',
});

const inbox = [];
let wake = null;
let closed = false;
async function* prompts() {
  yield { type: 'user', message: { role: 'user', content: 'Run the scripted steps.' }, parent_tool_use_id: null };
  while (!closed) {
    const m = inbox.shift();
    if (m) {
      yield m;
      continue;
    }
    await new Promise((r) => (wake = r));
    wake = null;
  }
}
const q = query({
  prompt: prompts(),
  options: {
    pathToClaudeCodeExecutable: CLAUDE_EXE,
    cwd: wt, model: 'claude-opus-5-5', env, settingSources: [], permissionMode: 'default', effort: 'high',
    thinking: { type: 'adaptive', display: 'summarized' }, settings: { fastMode: true, maxEffortLevel: 'xhigh' }, maxBudgetUsd: 5,
    canUseTool: async (_tool, input) => ({ behavior: 'allow', updatedInput: input }),
  },
});
q.initializationResult().then((r) => log({ init_models: (r.models ?? []).map((m) => ({ value: m.value, resolved: m.resolvedModel, levels: m.supportedEffortLevels, fast: m.supportsFastMode })) }), (e) => log({ init_error: String(e) }));
if (typeof q.getSettings === 'function') q.getSettings().then((s) => log({ settings_sources: (s.sources ?? []).map((x) => x?.source ?? x), errors: s.errors ?? [] }), (e) => log({ settings_error: String(e) }));
let results = 0;
for await (const m of q) {
  const o = { type: m.type, subtype: m.subtype };
  if (m.type === 'assistant') Object.assign(o, { id: m.message?.id, blocks: (m.message?.content ?? []).map((b) => b.type), usage: m.message?.usage, agent_id: m.agent_id ?? null });
  if (m.type === 'result') Object.assign(o, { total_cost_usd: m.total_cost_usd, modelUsage: m.modelUsage, fast_mode_state: m.fast_mode_state });
  if (m.type === 'system' && m.subtype === 'init') Object.assign(o, { model: m.model, fast_mode_state: m.fast_mode_state });
  if (m.type === 'system' && String(m.subtype).startsWith('task_')) Object.assign(o, { task_id: m.task_id, task_type: m.task_type, is_backgrounded: m.is_backgrounded, status: m.status });
  log(o);
  if (m.type === 'result') {
    results++;
    log({ context: await q.getContextUsage({ detail: 'summary' }).then((c) => ({ totalTokens: c.totalTokens, maxTokens: c.maxTokens, percentage: c.percentage, autoCompactThreshold: c.autoCompactThreshold, model: c.model }), (e) => String(e)) });
    if (results === 1) {
      inbox.push({ type: 'user', message: { role: 'user', content: 'second turn' }, parent_tool_use_id: null });
      wake?.();
    } else {
      closed = true;
      wake?.();
      break;
    }
  }
}
sink.end();
server.close();
process.exit(0);
