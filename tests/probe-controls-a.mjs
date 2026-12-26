// Probe: task controls, part A. Permissions and the tool surface, against the app's own Agent SDK
// and a scripted fake model. Random key, no network (the proxy points at a dead port).
//
//   node tests/probe-controls-a.mjs <empty scratch folder> [RUN,RUN]
//
// Prints one JSON line per observation: {run, t (ms since the run started), kind, ...}, and writes
// everything to <scratch folder>/probe5a-out-<runs>.json. Runs:
//   Q1 Q2          AskUserQuestion: answers through canUseTool, and through the PreToolUse hook
//   S1..S11        skills: listing, ways to remove them, typed /name, PreSkillShellCommand,
//                  and what a leading "/" in user text does (S10). The skill runs use a scratch git repository.
//   T0..T4         tool surface: today's, `tools` allowlist, `disallowedTools` denylist
//   G1             what the gate can know: full hook inputs and canUseTool options
//   I1..I6         interrupt(): mid-stream, pending approval, subagents, workflow, background command
//   B1..B4         background work: Bash, subagent, workflow, Monitor; stopTask()
//   B5, B5c        the same requests with CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1, and without it
// PROBE_SKILLS=name,name limits S6/S7. PROBE_KEEP=1 keeps the scratch config and worktree folders.
// Results: docs/policy-coverage-probe.md

import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';

import { query, createSdkMcpServer, tool } from '../adapters/claude-code/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs';
import { fileURLToPath } from 'node:url';
/** The Claude Code the SDK runs: the test pin the built-in registry entry names as tested (docs/runtime-spec.md
 *  §11.7). The SDK is installed without a binary of its own (MR.1); ADE_CLAUDE_EXE names another program. */
const CLAUDE_EXE = process.env.ADE_CLAUDE_EXE || (() => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const e = JSON.parse(fs.readFileSync(path.join(root, 'crates', 'ade-core', 'runtimes', 'claude-code.json'), 'utf8'));
  return path.join(root, 'tests', 'runtimes', e.id, e.agent.compat.tested[0].version, 'claude.exe');
})();
import { z } from '../adapters/claude-code/node_modules/zod/index.js';

if (!process.argv[2]) { console.error('usage: node probe-controls-a.mjs <empty scratch folder> [RUN,RUN]'); process.exit(2); }
fs.mkdirSync(path.resolve(process.argv[2]), { recursive: true });
// The real (long) path: an 8.3 short path makes the SDK treat files in the working folder as outside it.
const root = fs.realpathSync.native(path.resolve(process.argv[2]));
const wt = path.join(root, 'wt');
const outside = path.join(root, 'outside');
const fwd = (p) => p.replace(/\\/g, '/');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function resetDirs(git) {
  fs.rmSync(wt, { recursive: true, force: true });
  fs.mkdirSync(wt, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(wt, 'a.txt'), 'probe file inside\n');
  fs.writeFileSync(path.join(outside, 'o.txt'), 'probe file outside\n');
  if (!git) return;
  // Some skills only do their work inside a git repository: one commit, one uncommitted change.
  const g = (...args) => execFileSync('git', ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: wt, stdio: 'ignore', windowsHide: true });
  g('init', '-q', '-b', 'main');
  g('add', 'a.txt');
  g('commit', '-q', '-m', 'probe: first commit');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'probe file inside\nchanged line\n');
}

/** Deep copy with long strings cut, so one observation stays one readable line. */
function clip(v, max = 700, depth = 0) {
  if (typeof v === 'string') return v.length > max ? v.slice(0, max) + `…[+${v.length - max}]` : v;
  if (v === null || typeof v !== 'object') return typeof v === 'function' ? '[function]' : v;
  if (typeof AbortSignal !== 'undefined' && v instanceof AbortSignal) return { aborted: v.aborted };
  if (depth > 8) return '[deep]';
  if (Array.isArray(v)) return v.slice(0, 120).map((x) => clip(x, max, depth + 1));
  const o = {};
  for (const [k, x] of Object.entries(v)) o[k] = clip(x, max, depth + 1);
  return o;
}

// ---- scripted calls -------------------------------------------------------------------------

const READ_IN = (id) => ({ id, name: 'Read', input: { file_path: path.join(wt, 'a.txt') } });
const CAT_IN = (id) => ({ id, name: 'Bash', input: { command: 'cat a.txt', description: 'Show a file' } });
const CAT_OUT = (id) => ({ id, name: 'Bash', input: { command: `cat "${fwd(outside)}/o.txt"`, description: 'Show outside file' } });
const WRITE_IN = (id, f) => ({ id, name: 'Write', input: { file_path: path.join(wt, f), content: 'x\n' } });
const BASH = (id, command, extra = {}) => ({ id, name: 'Bash', input: { command, description: 'Probe command', ...extra } });
const AGENT = (id, extra = {}) => ({ id, name: 'Agent', input: { description: 'probe sub', prompt: 'SUBAGENT_PROBE do the steps', subagent_type: 'general-purpose', ...extra } });
const WF_SCRIPT = "export const meta = { name: 'probe-wf', description: 'probe workflow' }\nconst r = await agent('WF_AGENT_PROBE do the steps', { label: 'wfa' })\nreturn r\n";
const WF_SCRIPT_2 = "export const meta = { name: 'probe-wf2', description: 'probe workflow with two agents' }\nconst a = await agent('WF_AGENT_PROBE first agent', { label: 'one' })\nconst b = await agent('WF_AGENT_PROBE second agent', { label: 'two' })\nreturn [a, b]\n";
const WORKFLOW = (id, script = WF_SCRIPT) => ({ id, name: 'Workflow', input: { script } });
const MCP = (id) => ({ id, name: 'mcp__ade__memory_search', input: { query: 'probe' } });
const QQ = (question, header, labels, multiSelect = false) => ({ question, header, options: labels.map((l) => ({ label: l, description: 'option ' + l })), multiSelect });
const ASK = (id, questions) => ({ id, name: 'AskUserQuestion', input: { questions } });
const SECOND = (h) => h.userText.includes('SECOND');
const THIRD = (h) => h.userText.includes('THIRD');
const FOURTH = (h) => h.userText.includes('FOURTH');

/** A stand-in for the app's in-process server (adapters/claude-code/main.ts adeTools): same name, tools always loaded. */
const adeServer = () => createSdkMcpServer({
  name: 'ade', version: '0.0.1',
  tools: [tool('memory_search', 'Search project memory (probe stand-in)', { query: z.string() }, async () => ({ content: [{ type: 'text', text: 'no entries' }] }), { alwaysLoad: true })],
});

// ---- fake model -----------------------------------------------------------------------------

function flat(content) {
  if (typeof content === 'string') return content;
  return (content ?? []).map((c) => c.text ?? (c.type === 'tool_reference' ? `[tool_reference:${c.tool_name}]` : `[${c.type}]`)).join(' ');
}

/** What the conversation so far holds: which scripted calls were made, and all text. */
function history(j) {
  const used = new Set();
  const results = [];
  const asst = [];
  const user = [];
  for (const m of j.messages ?? []) {
    const content = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content ?? []);
    for (const b of content) {
      if (m.role === 'assistant') {
        if (b.type === 'tool_use') used.add(b.id);
        if (b.type === 'text') asst.push(b.text);
      } else {
        if (b.type === 'text') user.push(b.text);
        if (b.type === 'tool_result') results.push({ id: b.tool_use_id, is_error: !!b.is_error, text: flat(b.content) });
      }
    }
  }
  return { used, results, asstText: asst.join('\n'), userText: user.join('\n') };
}

/** The messages after the last assistant message: what the model is seeing for the first time. */
function tailOf(j, max) {
  const ms = j.messages ?? [];
  let i = ms.length - 1;
  while (i >= 0 && ms[i].role !== 'assistant') i--;
  return ms.slice(i + 1).map((m) => {
    const content = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content ?? []);
    return content.map((b) => (b.type === 'text' ? { text: clip(b.text, max) } : b.type === 'tool_result' ? { tool_result: b.tool_use_id, is_error: !!b.is_error, text: clip(flat(b.content), max) } : { type: b.type }));
  }).flat();
}

/** The names in "The following skills are available for use with the Skill tool", or null if there is no such list. */
function skillListing(j) {
  const texts = [];
  const walk = (v) => { if (typeof v === 'string') texts.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(j.system);
  walk(j.messages);
  const t = texts.find((x) => x.includes('skills are available for use with the Skill tool'));
  if (!t) return null;
  const part = t.slice(t.indexOf('skills are available for use with the Skill tool')).split('</system-reminder>')[0];
  return [...part.matchAll(/^- ([^:\n]+):/gm)].map((m) => m[1]);
}

function sseHead(res, model, n) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  ev('message_start', { message: { id: `msg_fake_${n}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 25, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } });
  return ev;
}
function sseEnd(ev, res, stop) {
  ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 12 } });
  ev('message_stop', {});
  res.end();
}
function sse(res, model, content, stop, n) {
  const ev = sseHead(res, model, n);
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
  sseEnd(ev, res, stop);
}
/** A text answer that arrives a little at a time, so there is something to interrupt. */
function sseSlow(res, model, step, n, onChunk, onClosed) {
  const ev = sseHead(res, model, n);
  ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
  let i = 0;
  let finished = false;
  const iv = setInterval(() => {
    if (i >= step.slow.chunks) {
      clearInterval(iv);
      finished = true;
      ev('content_block_stop', { index: 0 });
      return sseEnd(ev, res, 'end_turn');
    }
    ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: `${step.tag} chunk ${i} ` } });
    onChunk(++i);
  }, step.slow.intervalMs);
  res.on('close', () => { if (!finished) { clearInterval(iv); onClosed(i); } });
}

const WATCH = ['EnterPlanMode', 'ExitPlanMode', 'EnterWorktree', 'ExitWorktree', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', 'SendMessage', 'ListAgents', 'Skill', 'Workflow', 'Monitor', 'TaskStop', 'NotebookEdit', 'ReportFindings', 'PowerShell', 'TodoWrite', 'WebFetch', 'WebSearch'];

function startFake(key, ctx, cfg) {
  const { rec, obs } = ctx;
  let n = 0;
  const seenConv = new Map();
  const seenResults = new Set();
  const main = cfg.convs.find((c) => !c.marker);
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const my = ++n;
      if (req.headers['x-api-key'] !== key && req.headers.authorization !== 'Bearer ' + key) {
        rec.wrong_key = (rec.wrong_key ?? 0) + 1;
        res.writeHead(401, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'fake: wrong key' } }));
      }
      let j = {};
      try { j = JSON.parse(body); } catch {}
      if (req.url.startsWith('/v1/messages/count_tokens')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ input_tokens: 42 }));
      }
      const plain = (text) => {
        const content = [{ type: 'text', text }];
        if (j.stream) return sse(res, j.model, content, 'end_turn', my);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: `msg_fake_${my}`, type: 'message', role: 'assistant', model: j.model, content, stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 25, output_tokens: 12 } }));
      };
      if (!Array.isArray(j.tools) || j.tools.length === 0) { rec.toolless++; return plain('ok'); }

      const agentId = req.headers['x-claude-code-agent-id'] ?? null;
      const names = j.tools.map((t) => t.name);
      const first = JSON.stringify(j.messages?.[0] ?? '');
      // Subagent and workflow-agent requests carry x-claude-code-agent-id; the marker says which script.
      let conv = cfg.convs.find((c) => c.marker && first.includes(c.marker));
      if (!conv) conv = agentId ? { name: 'agent-other', steps: [] } : first.includes('MAIN_PROBE') ? main : { name: 'unknown', steps: [] };
      const convKey = conv.name + (agentId ? ':' + agentId : '');
      const h = history(j);
      for (const r of h.results) {
        const rk = convKey + '/' + r.id;
        if (seenResults.has(rk)) continue;
        seenResults.add(rk);
        rec.results[r.id] = { is_error: r.is_error, text: r.text.slice(0, 6000) };
        obs('tool_result', { conv: conv.name, agent: agentId, id: r.id, is_error: r.is_error, text: r.text }, cfg.resultClip ?? 900);
      }
      const hints = Object.fromEntries(Object.entries(req.headers).filter(([k]) => k.startsWith('x-claude-code')));
      if (!seenConv.has(convKey)) {
        seenConv.set(convKey, names);
        rec.firstTools[convKey] = names;
        obs('first_request', {
          conv: conv.name, agent: agentId, model: j.model, effort: j.output_config?.effort ?? null, thinking: j.thinking ?? null, tools_n: names.length, tools: names,
          defer_loading: j.tools.filter((t) => t.defer_loading).map((t) => t.name),
          names_in_body: WATCH.filter((w) => new RegExp('\\b' + w + '\\b').test(body)), hint_headers: hints,
        }, 300);
        if (conv === main) obs('skill_listing_for_model', { names: skillListing(j) }, 200);
        if (conv === main) for (const needle of cfg.contexts ?? []) {
          const at = body.indexOf(needle);
          obs('body_context', { needle, found: at >= 0, context: at >= 0 ? body.slice(Math.max(0, at - 300), at + 500) : null }, 900);
        }
        if (conv.name === 'unknown' || conv.name === 'agent-other') obs('unscripted_request', { conv: conv.name, agent: agentId, first: first }, 400);
      } else {
        const before = seenConv.get(convKey);
        const added = names.filter((x) => !before.includes(x));
        const removed = before.filter((x) => !names.includes(x));
        if (added.length || removed.length) { seenConv.set(convKey, names); obs('tools_changed', { conv: conv.name, agent: agentId, added, removed }); }
      }

      // The next scripted step: the first one not yet in the conversation whose condition holds.
      const sid = (s) => (conv.perAgent && agentId ? `${s.id}__${String(agentId).slice(-6)}` : s.id);
      let step = null;
      for (const s of conv.steps) {
        if (s.name ? h.used.has(sid(s)) : h.asstText.includes(s.tag ?? s.text)) continue;
        if (s.when && !s.when(h)) continue;
        if (s.name && !names.includes(s.name) && !s.force) { if (!rec.skipped.includes(s.id)) { rec.skipped.push(s.id); obs('step_skipped_tool_not_offered', { conv: conv.name, id: s.id, tool: s.name }); } continue; }
        step = s;
        break;
      }
      const label = step ? (step.name ? sid(step) : step.tag ?? step.text) : conv.name + ' done';
      const t = Date.now() - ctx.t0;
      rec.reqs.push({ n: my, t, conv: conv.name, agent: agentId, step: label });
      if (step?.name && !rec.served.includes(sid(step))) rec.served.push(sid(step));
      if (cfg.showReqs) obs('model_request', { n: my, conv: conv.name, agent: agentId, model: j.model, effort: j.output_config?.effort ?? null, serve: label, tail: tailOf(j, cfg.tailClip ?? 300) }, 4000);
      if (cfg.keepTails) rec.tails[`${my}:${label}`] = tailOf(j, 30000);

      const respond = () => {
        if (res.destroyed) return obs('request_closed_before_response', { n: my, conv: conv.name, serve: label });
        if (!step) { rec.done[conv.name] = (rec.done[conv.name] ?? 0) + 1; return plain(conv.name + ' done'); }
        if (step.slow) {
          return sseSlow(res, j.model, step, my,
            (i) => { rec.chunks[step.tag] = i; },
            (i) => obs('stream_closed_by_client', { n: my, conv: conv.name, tag: step.tag, after_chunks: i }));
        }
        if (!step.name) return plain(step.text);
        sse(res, j.model, [{ type: 'tool_use', id: sid(step), name: step.name, input: step.input }], 'tool_use', my);
      };
      if (step?.delayMs) setTimeout(respond, step.delayMs);
      else respond();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function childEnv(port, cfgDir, key) {
  const pass = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'PATH', 'TEMP', 'TMP', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'CommonProgramFiles', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'USERNAME', 'CLAUDE_CODE_GIT_BASH_PATH'];
  const env = {};
  for (const k of pass) if (process.env[k] !== undefined) env[k] = process.env[k];
  return Object.assign(env, {
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
    ANTHROPIC_API_KEY: key,
    HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', http_proxy: 'http://127.0.0.1:9',
    NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
    CLAUDE_CONFIG_DIR: cfgDir,
    DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    GIT_TERMINAL_PROMPT: '0',
  });
}

// ---- processes this script started (for the end-of-run check; never by name) ------------------

function processes() {
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_Process | ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.ProcessId,$_.ParentProcessId,$_.Name,$_.CreationDate.Ticks }"], { encoding: 'utf8', timeout: 40000, windowsHide: true });
    return out.split(/\r?\n/).filter(Boolean).map((l) => { const [pid, ppid, name, born] = l.split('|'); return { pid: +pid, ppid: +ppid, name, born }; });
  } catch { return null; }
}
function descendants(all, rootPid) {
  const out = [];
  const queue = [all.find((p) => p.pid === rootPid)].filter(Boolean);
  const seen = new Set([rootPid]);
  const ticks = (p) => { try { return BigInt(p.born || 0); } catch { return 0n; } };
  while (queue.length) {
    const parent = queue.shift();
    for (const p of all) {
      // A child is born after its parent; this keeps a reused pid from adopting strangers.
      if (p.ppid !== parent.pid || seen.has(p.pid) || ticks(p) < ticks(parent)) continue;
      // The process list itself comes from a PowerShell child of this script: not part of the probe.
      if (parent.pid === rootPid && p.name.toLowerCase() === 'powershell.exe') continue;
      seen.add(p.pid);
      out.push(p);
      queue.push(p);
    }
  }
  return out;
}
const alive = (all, list) => list.filter((p) => all.some((a) => a.pid === p.pid && a.born === p.born));

// ---- one session ----------------------------------------------------------------------------

function summarize(m) {
  const blocks = (content) => (typeof content === 'string' ? [{ text: clip(content, 200) }] : (content ?? []).map((b) => (b.type === 'text' ? { text: clip(b.text, 200) } : b.type === 'tool_use' ? { tool_use: b.name, id: b.id } : b.type === 'tool_result' ? { tool_result: b.tool_use_id, is_error: !!b.is_error, text: clip(flat(b.content), 200) } : { type: b.type })));
  if (m.type === 'assistant') return { parent_tool_use_id: m.parent_tool_use_id ?? null, stop_reason: m.message?.stop_reason ?? null, error: m.error ?? null, content: blocks(m.message?.content) };
  if (m.type === 'user') return { parent_tool_use_id: m.parent_tool_use_id ?? null, isSynthetic: m.isSynthetic ?? null, isReplay: m.isReplay ?? null, keys: Object.keys(m), content: blocks(m.message?.content) };
  if (m.type === 'result') {
    // The fields a host would act on; `keys` lists everything else the message carries.
    const pick = ['subtype', 'is_error', 'num_turns', 'stop_reason', 'terminal_reason', 'result', 'errors', 'api_error_status', 'queued_turn_count', 'result_index', 'safety_stops'];
    return { ...Object.fromEntries(pick.filter((k) => k in m).map((k) => [k, m[k]])), permission_denials: (m.permission_denials ?? []).map((d) => d.tool_name + ':' + d.tool_use_id), subagent_stats: m.subagent_stats ? { spawned: m.subagent_stats.spawned, completed: m.subagent_stats.completed, failed: m.subagent_stats.failed, killed: m.subagent_stats.killed } : undefined, keys: Object.keys(m) };
  }
  const { uuid, session_id, ...rest } = m;
  return rest;
}

async function run(name, cfg) {
  resetDirs(cfg.git);
  const key = 'fake-' + randomBytes(24).toString('hex');
  const rec = { run: name, obs: [], counts: {}, reqs: [], served: [], skipped: [], results: {}, done: {}, chunks: {}, tails: {}, firstTools: {}, canUseTool: [], hook: [], tasks: [], resultCount: 0, toolless: 0 };
  const ctx = { rec, t0: Date.now(), state: {}, q: null };
  ctx.obs = (kind, data = {}, max = 700) => { const o = { run: name, t: Date.now() - ctx.t0, kind, ...clip(data, max) }; rec.obs.push(o); console.log(JSON.stringify(o)); };
  const obs = ctx.obs;
  ctx.waitFor = async (pred, ms, label) => {
    const until = Date.now() + ms;
    while (Date.now() < until) { const v = pred(); if (v) return v; await sleep(50); }
    obs('wait_timed_out', { label, ms });
    return null;
  };
  ctx.subRequests = (conv, sinceT = -1) => rec.reqs.filter((r) => r.conv === conv && r.t > sinceT).length;
  ctx.task = (type) => rec.tasks.find((m) => m.subtype === 'task_started' && m.task_type === type);

  const server = await startFake(key, ctx, cfg);
  const port = server.address().port;
  const cfgDir = path.join(root, 'config-' + name);
  fs.rmSync(cfgDir, { recursive: true, force: true });
  fs.mkdirSync(cfgDir, { recursive: true });
  const abort = new AbortController();
  const queue = [];
  let wake = null;
  let ended = false;
  ctx.send = (text) => { obs('host_sends_user_message', { text }); queue.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null }); if (wake) wake(); };
  const finish = () => { ended = true; if (wake) wake(); };
  // Streaming input that stays open: mid-session calls (interrupt, stopTask, applyFlagSettings) need it.
  async function* prompts() {
    yield { type: 'user', message: { role: 'user', content: cfg.prompt ?? 'MAIN_PROBE start' }, parent_tool_use_id: null };
    while (!ended) {
      const next = queue.shift();
      if (next) { yield next; continue; }
      await new Promise((r) => (wake = r));
      wake = null;
    }
  }
  const options = {
    pathToClaudeCodeExecutable: CLAUDE_EXE,
    cwd: wt,
    model: 'claude-opus-5-5',
    env: { ...childEnv(port, cfgDir, key), ...(cfg.env ?? {}) },
    settingSources: [],
    permissionMode: 'default',
    abortController: abort,
    disallowedTools: ['WebFetch', 'WebSearch'],
    maxTurns: 100,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: 'probe' },
    stderr: (d) => { rec.stderr = ((rec.stderr ?? '') + d).slice(-1500); },
    canUseTool: async (toolName, input, o) => {
      const entry = { tool: toolName, toolUseID: o.toolUseID, agentID: o.agentID ?? null };
      rec.canUseTool.push(entry);
      obs('canUseTool', { ...entry, option_keys: Object.keys(o), ...(cfg.fullCanUse ? { input, options: o } : {}) }, 2500);
      const r = (cfg.canUse ? await cfg.canUse(toolName, input, o, ctx) : null) ?? { behavior: 'allow', updatedInput: input };
      if (cfg.fullCanUse) obs('canUseTool_returns', { toolUseID: o.toolUseID, result: r }, 1500);
      return r;
    },
    ...(cfg.hooks ? { hooks: cfg.hooks(ctx) } : {}),
    ...(typeof cfg.options === 'function' ? cfg.options(ctx) : cfg.options ?? {}),
  };
  let timedOut = false;
  const q = query({ prompt: prompts(), options });
  ctx.q = q;
  const loop = (async () => {
    try {
      for await (const m of q) {
        const k = m.type + (m.subtype ? ':' + m.subtype : '');
        rec.counts[k] = (rec.counts[k] ?? 0) + 1;
        if (k === 'system:init') {
          if (!rec.init) {
            rec.init = { session_id: m.session_id, version: m.claude_code_version, permissionMode: m.permissionMode, model: m.model, tools: m.tools, mcp: m.mcp_servers, agents: m.agents, skills: m.skills, slash_commands: m.slash_commands, capabilities: m.capabilities, keys: Object.keys(m) };
            obs('init', { ...rec.init, slash_commands_n: (m.slash_commands ?? []).length, tools_n: (m.tools ?? []).length, ...(cfg.showSlash ? {} : { slash_commands: undefined }) }, 300);
          }
          continue;
        }
        if (m.type === 'system' && (/^task_/.test(m.subtype) || m.subtype === 'background_tasks_changed')) {
          rec.tasks.push(m);
          obs('msg_' + m.subtype, { message: summarize(m) }, 500);
          continue;
        }
        if (m.type === 'result') { rec.resultCount++; obs('msg_result', { n: rec.resultCount, message: summarize(m) }, 500); continue; }
        if (m.type === 'assistant' || m.type === 'user') { if (cfg.showMsgs) obs('msg_' + m.type, { message: summarize(m) }, 400); continue; }
        if (m.type === 'stream_event') continue;
        obs('msg_' + k.replace(':', '_'), { message: summarize(m) }, 400);
      }
    } catch (e) {
      rec.error = String(e).slice(0, 600);
      obs('query_threw', { error: rec.error });
    }
    rec.loopEnded = true;
  })();
  const timer = setTimeout(() => { timedOut = true; obs('run_timed_out', {}); }, cfg.timeoutMs ?? 180000);
  const flow = cfg.flow ?? (async (c) => {
    await c.waitFor(() => rec.resultCount >= 1 || rec.loopEnded, 90000, 'first result');
    await c.waitFor(() => (cfg.waitFor ?? []).every((x) => rec.done[x]) || rec.loopEnded, cfg.waitMs ?? 60000, 'scripted conversations done');
    await sleep(cfg.settleMs ?? 1500);
  });
  try {
    await Promise.race([flow(ctx), (async () => { while (!timedOut) await sleep(200); })()]);
  } catch (e) {
    obs('flow_threw', { error: String(e?.stack ?? e).slice(0, 600) });
  }
  clearTimeout(timer);

  // End the session, then make sure nothing this run started is left behind.
  const before = processes();
  const mine = before ? descendants(before, process.pid) : [];
  finish();
  await Promise.race([loop, sleep(8000)]);
  abort.abort();
  await Promise.race([loop, sleep(5000)]);
  if (server.closeAllConnections) server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await sleep(1200);
  let after = processes();
  let left = after ? alive(after, mine) : [];
  for (const p of left) { try { process.kill(p.pid); } catch {} }
  if (left.length) { await sleep(1500); after = processes(); }
  // Claude Code keeps background-task output under %TEMP%/claude/<project>/<session id>: remove this session's folder.
  const temp = [...new Set(rec.tasks.map((m) => m.output_file).filter(Boolean).map((f) => path.dirname(path.dirname(f))))].filter((d) => rec.init?.session_id && path.basename(d) === rec.init.session_id);
  if (!process.env.PROBE_KEEP) for (const d of temp) { try { fs.rmSync(d, { recursive: true, force: true }); fs.rmdirSync(path.dirname(d)); } catch {} }
  rec.session_temp_removed = temp;
  rec.processes = { started: mine.map((p) => `${p.name}:${p.pid}`), left_after_close: left.map((p) => `${p.name}:${p.pid}`), left_after_kill_by_pid: after ? alive(after, mine).map((p) => `${p.name}:${p.pid}`) : null };
  obs('run_end', { counts: rec.counts, served: rec.served, skipped: rec.skipped, done: rec.done, toolless: rec.toolless, wrong_key: rec.wrong_key ?? 0, error: rec.error ?? null, processes: rec.processes, stderr_tail: (rec.stderr ?? '').slice(-300) }, 400);
  return rec;
}

// ---- hooks ----------------------------------------------------------------------------------

/** The gate: a PreToolUse hook that records every call and returns what `decide` says. */
const gate = (ctx, decide, opts = {}) => [{
  onFailure: 'block',
  timeout: 120,
  hooks: [async (input, _id, { signal }) => {
    const who = input.agent_id ? (input.agent_type === 'workflow-subagent' ? 'workflow_agent' : 'subagent') : 'main';
    const seen = (ctx.state.fullSeen ??= {});
    if (opts.full && !seen[who + (opts.fullKey?.(input) ?? '')]) { seen[who + (opts.fullKey?.(input) ?? '')] = true; ctx.obs('hook_input_full', { who, keys: Object.keys(input), input }, 3000); }
    let d = decide ? await decide(input, signal, ctx) : 'continue';
    if (d == null || typeof d === 'string') d = { decision: d ?? 'continue' };
    ctx.rec.hook.push({ tool: input.tool_name, tool_use_id: input.tool_use_id, agent_id: input.agent_id ?? null, agent_type: input.agent_type ?? null, decision: d.decision });
    ctx.obs('hook_pretooluse', { tool: input.tool_name, id: input.tool_use_id, who, agent_id: input.agent_id ?? null, agent_type: input.agent_type ?? null, effort: input.effort ?? null, model: input.model ?? null, decision: d.decision, ...(opts.showInput ? { tool_input: input.tool_input } : {}) }, 500);
    if (d.decision === 'continue') return { continue: true };
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: d.decision, permissionDecisionReason: d.reason ?? 'probe: hook says ' + d.decision, ...(d.updatedInput ? { updatedInput: d.updatedInput } : {}) } };
  }],
}];
const watch = (ctx, event) => [{ hooks: [async (input) => { ctx.obs('hook_' + event, { keys: Object.keys(input), input }, 600); return { continue: true }; }] }];
const skillShell = (ctx, mode) => [{
  onFailure: 'block',
  hooks: [async (input) => {
    ctx.obs('hook_PreSkillShellCommand', { said: mode, keys: Object.keys(input), input: { ...input, transcript_path: undefined } }, 1200);
    if (mode === 'deny') return { hookSpecificOutput: { hookEventName: 'PreSkillShellCommand', permissionDecision: 'deny', permissionDecisionReason: 'probe: skill shell command denied' } };
    return { continue: true };
  }],
}];

// ---- runs -----------------------------------------------------------------------------------

const allow = (updatedInput) => ({ behavior: 'allow', updatedInput });
const ALLOWLIST = ['Read', 'Glob', 'Grep', 'Bash', 'Edit', 'Write', 'NotebookEdit', 'Agent', 'TaskStop', 'ToolSearch', 'AskUserQuestion', 'Monitor'];
const DENYLIST = ['EnterPlanMode', 'ExitPlanMode', 'EnterWorktree', 'ExitWorktree', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', 'SendMessage', 'ListAgents', 'Skill', 'Workflow'];
const SELECT_REMOVED = 'select:EnterPlanMode,ExitPlanMode,EnterWorktree,ExitWorktree,CronCreate,CronDelete,CronList,ScheduleWakeup,SendMessage,ListAgents,Skill,Workflow';
const skillsFile = path.join(root, 'skills-seen.json');
const knownSkills = () => { try { return JSON.parse(fs.readFileSync(skillsFile, 'utf8')); } catch { return { skills: ['simplify', 'loop', 'batch', 'update-config'], slash: [] }; } };
const skillId = (s) => 'sk_' + s.replace(/[^a-zA-Z0-9]/g, '_');

/** Steps that poke at the tool surface: load removed tools through ToolSearch, then call them anyway. */
const surfaceSteps = (p, withSub, withWf) => [
  MCP(p + '_mcp'),
  { id: p + '_ts_select_removed', name: 'ToolSearch', input: { query: SELECT_REMOVED, max_results: 20 } },
  { id: p + '_ts_keywords', name: 'ToolSearch', input: { query: 'plan mode worktree cron schedule wakeup message agents skill workflow', max_results: 20 } },
  { id: p + '_ts_select_kept', name: 'ToolSearch', input: { query: 'select:Monitor,TaskStop,NotebookEdit', max_results: 10 } },
  { id: p + '_forced_CronList', name: 'CronList', input: {}, force: true },
  { id: p + '_forced_ListAgents', name: 'ListAgents', input: {}, force: true },
  { id: p + '_forced_Skill', name: 'Skill', input: { skill: 'simplify' }, force: true },
  ...(withSub ? [AGENT(p + '_agent')] : []),
  ...(withWf ? [{ ...WORKFLOW(p + '_workflow'), force: true }] : []),
  { id: p + '_forced_EnterPlanMode', name: 'EnterPlanMode', input: {}, force: true },
];
const agentSurface = (p) => [
  { id: p + '_ts_select_removed', name: 'ToolSearch', input: { query: SELECT_REMOVED, max_results: 20 } },
  { id: p + '_forced_CronList', name: 'CronList', input: {}, force: true },
  READ_IN(p + '_read_in'),
];
const surfaceRun = (options, withWf) => () => ({
  convs: [
    { name: 'main', steps: surfaceSteps('m', true, withWf) },
    { name: 'sub', marker: 'SUBAGENT_PROBE', steps: agentSurface('s') },
    { name: 'wf', marker: 'WF_AGENT_PROBE', steps: agentSurface('w') },
  ],
  hooks: (ctx) => ({ PreToolUse: gate(ctx) }),
  options: { mcpServers: { ade: adeServer() }, ...options },
  contexts: ['EnterPlanMode', 'CronCreate'],
  waitFor: withWf ? ['sub', 'wf'] : ['sub'],
  waitMs: 60000,
});
const slowReads = (p, n, delayMs) => Array.from({ length: n }, (_, i) => ({ ...READ_IN(`${p}_read_${i + 1}`), delayMs }));

const RUNS = {
  // A1. The hook says "ask" (as the app's gate does for calls that need the user); canUseTool answers.
  Q1: () => {
    const cases = {
      q_single: { qs: [QQ('Q-single: pick one?', 'Single', ['A', 'B'])], reply: (i) => allow({ ...i, answers: { 'Q-single: pick one?': 'A' } }) },
      q_no_answers: { qs: [QQ('Q-noanswers: pick one?', 'NoAns', ['A', 'B'])], reply: (i) => allow(i) },
      q_no_updated_input: { qs: [QQ('Q-noupdated: pick one?', 'NoUpd', ['A', 'B'])], reply: () => ({ behavior: 'allow' }) },
      q_empty_answers: { qs: [QQ('Q-empty: pick one?', 'Empty', ['A', 'B'])], reply: (i) => allow({ ...i, answers: {} }) },
      q_deny: { qs: [QQ('Q-deny: pick one?', 'Deny', ['A', 'B'])], reply: () => ({ behavior: 'deny', message: 'probe: the user declined to answer' }) },
      q_multi: { qs: [QQ('Q-multi: which features?', 'Multi', ['X', 'Y', 'Z'], true)], reply: (i) => allow({ ...i, answers: { 'Q-multi: which features?': 'X, Y' } }) },
      q_multi_array: { qs: [QQ('Q-multiarr: which features?', 'MultiArr', ['X', 'Y', 'Z'], true)], reply: (i) => allow({ ...i, answers: { 'Q-multiarr: which features?': ['X', 'Y'] } }) },
      q_other: { qs: [QQ('Q-other: pick one?', 'Other', ['A', 'B'])], reply: (i) => allow({ ...i, answers: { 'Q-other: pick one?': 'my own free text, not an option' } }) },
      q_notes: { qs: [QQ('Q-notes: pick one?', 'Notes', ['A', 'B'])], reply: (i) => allow({ ...i, answers: { 'Q-notes: pick one?': 'B' }, annotations: { 'Q-notes: pick one?': { notes: 'because it is simpler' } } }) },
      q_two: { qs: [QQ('Q-two-a: pick one?', 'TwoA', ['A', 'B']), QQ('Q-two-b: pick one?', 'TwoB', ['C', 'D'])], reply: (i) => allow({ ...i, answers: { 'Q-two-a: pick one?': 'A', 'Q-two-b: pick one?': 'D' } }) },
      q_partial: { qs: [QQ('Q-part-a: pick one?', 'PartA', ['A', 'B']), QQ('Q-part-b: pick one?', 'PartB', ['C', 'D'])], reply: (i) => allow({ ...i, answers: { 'Q-part-a: pick one?': 'B' } }) },
      q_skipped: { qs: [QQ('Q-skipped: pick one?', 'Skipped', ['A', 'B'])], reply: (i) => allow({ ...i, answers: {}, annotations: { 'Q-skipped: pick one?': { unanswered: 'skipped' } } }) },
      q_header_key: { qs: [QQ('Q-headerkey: pick one?', 'HdrKey', ['A', 'B'])], reply: (i) => allow({ ...i, answers: { HdrKey: 'A' } }) },
      q_only_answers: { qs: [QQ('Q-onlyanswers: pick one?', 'OnlyAns', ['A', 'B'])], reply: () => allow({ answers: { 'Q-onlyanswers: pick one?': 'A' } }) },
    };
    return {
      convs: [{ name: 'main', steps: Object.entries(cases).map(([id, c]) => ASK(id, c.qs)) }],
      hooks: (ctx) => ({ PreToolUse: gate(ctx, () => 'ask') }),
      canUse: (_t, input, o) => cases[o.toolUseID]?.reply(input),
      fullCanUse: true,
      resultClip: 1500,
    };
  },
  // A1. What the hook alone can do: allow (canUseTool is skipped), with and without answers of its own.
  Q2: () => {
    const q = (tag) => [QQ(`H-${tag}: pick one?`, tag, ['A', 'B'])];
    const ans = (tag, v = 'A') => ({ [`H-${tag}: pick one?`]: v });
    const hookSays = {
      h_allow: () => 'allow',
      h_allow_answers: (i) => ({ decision: 'allow', updatedInput: { ...i.tool_input, answers: ans('allowans') } }),
      h_ask_answers: (i) => ({ decision: 'ask', updatedInput: { ...i.tool_input, answers: ans('askans') } }),
      h_ask_answers_host_plain: (i) => ({ decision: 'ask', updatedInput: { ...i.tool_input, answers: ans('askplain') } }),
      h_continue: () => 'continue',
      h_deny: () => ({ decision: 'deny', reason: 'probe: nobody is here to answer; decide yourself' }),
    };
    const hostSays = {
      h_ask_answers: (i) => allow(i),
      h_ask_answers_host_plain: () => ({ behavior: 'allow' }),
      h_continue: (i) => allow({ ...i, answers: ans('continue', 'B') }),
    };
    return {
      convs: [{ name: 'main', steps: [ASK('h_allow', q('allow')), ASK('h_allow_answers', q('allowans')), ASK('h_ask_answers', q('askans')), ASK('h_ask_answers_host_plain', q('askplain')), ASK('h_continue', q('continue')), ASK('h_deny', q('deny'))] }],
      hooks: (ctx) => ({ PreToolUse: gate(ctx, (input) => hookSays[input.tool_use_id]?.(input)) }),
      canUse: (_t, input, o) => hostSays[o.toolUseID]?.(input),
      fullCanUse: true,
      resultClip: 1500,
    };
  },

  // A2. What the session reports, what the model is told, and a typed /name.
  S1: () => ({
    convs: [{ name: 'main', steps: [] }],
    hooks: (ctx) => ({ PreToolUse: gate(ctx), PreSkillShellCommand: skillShell(ctx, 'observe'), UserPromptExpansion: watch(ctx, 'UserPromptExpansion') }),
    contexts: ['skills are available', '"name":"Skill"'],
    showSlash: true, showReqs: true, tailClip: 500, keepTails: true,
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.rec.resultCount >= 1, 90000, 'first result');
      try {
        const cmds = await ctx.q.supportedCommands();
        ctx.obs('supportedCommands', { n: cmds.length, commands: cmds.map((c) => `${c.name}${c.builtin ? ' [builtin]' : ''}${c.aliases?.length ? ' aka ' + c.aliases.join('/') : ''}`) }, 200);
        ctx.rec.commands = cmds;
      } catch (e) { ctx.obs('supportedCommands_failed', { error: String(e) }); }
      fs.writeFileSync(skillsFile, JSON.stringify({ skills: ctx.rec.init.skills, slash: ctx.rec.init.slash_commands }));
      for (const s of (ctx.rec.init.skills ?? []).slice(0, 2)) {
        const base = ctx.rec.resultCount;
        ctx.send('/' + s);
        await ctx.waitFor(() => ctx.rec.resultCount > base, 30000, 'result after /' + s);
      }
    },
  }),
  // Ways to take skills away. Each run: the session's lists, the listing the model reads, the model
  // calling Skill anyway (a bundled skill, and the built-in command that holds shell commands), and
  // the user typing /name. Shell commands inside skill text are denied by the hook unless noted.
  S2: () => skillVariant({ settings: { disableBundledSkills: true } }),
  S3: () => skillVariant({}, { CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1' }),
  S4: () => skillVariant({ skills: [] }),
  S5: () => skillVariant({ disallowedTools: ['WebFetch', 'WebSearch', 'Skill'] }),
  // Every bundled skill, and some built-in commands, through the Skill tool. S6 denies embedded
  // shell commands (so they are seen before any of them runs), S7 lets them run.
  S6: () => skillRun('deny'),
  S7: () => skillRun('observe'),
  S8: () => skillVariant({}),
  // disableSkillShellExecution is documented for user, project and plugin skills: does it reach built-in ones?
  S9: () => skillVariant({ settings: { disableSkillShellExecution: true } }, {}, 'observe'),

  // Text the user types goes to Claude Code as it is: what does a leading "/" do to the session?
  S10: () => ({
    convs: [{ name: 'main', steps: [] }],
    hooks: (ctx) => ({ PreToolUse: gate(ctx), PreSkillShellCommand: skillShell(ctx, 'deny'), UserPromptExpansion: watch(ctx, 'UserPromptExpansion') }),
    git: true,
    showReqs: true, tailClip: 200,
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.rec.resultCount >= 1, 90000, 'first result');
      for (const text of [' /simplify', '/effort high', 'plain text one', '/model claude-sonnet-5-5', 'plain text two', '/no-such-command', '/clear', 'plain text three']) {
        const base = ctx.rec.resultCount;
        const reqs = ctx.rec.reqs.length;
        ctx.send(text);
        const end = Date.now() + 5000;
        while (Date.now() < end && ctx.rec.resultCount === base) await sleep(50);
        await sleep(300);
        ctx.obs('after_user_text', { text, got_result: ctx.rec.resultCount > base, new_model_requests: ctx.rec.reqs.length - reqs });
      }
    },
  }),
  // Skills only the user can start, typed; and the one listed skill S6 did not cover. Hook denying.
  S11: () => ({
    convs: [{ name: 'main', steps: [{ id: 'sk_keybindings_help', name: 'Skill', input: { skill: 'keybindings-help' } }] }],
    hooks: (ctx) => ({ PreToolUse: gate(ctx), PreSkillShellCommand: skillShell(ctx, 'deny'), UserPromptExpansion: watch(ctx, 'UserPromptExpansion') }),
    git: true,
    showReqs: true, tailClip: 160,
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.rec.resultCount >= 1, 90000, 'first result');
      for (const name of ['verify', 'debug', 'batch', 'doctor', 'run-skill-generator', 'deep-research', 'init', 'keybindings-help']) {
        const base = ctx.rec.resultCount;
        ctx.send('/' + name);
        await ctx.waitFor(() => ctx.rec.resultCount > base, 15000, 'result after /' + name);
      }
    },
  }),

  // A3. T0 is the host today. T1/T2 are the two candidate ways to pin the surface; T3/T4 keep
  // Workflow so that workflow agents can be looked at too.
  T0: surfaceRun({}, true),
  T1: surfaceRun({ tools: ALLOWLIST }, false),
  T2: surfaceRun({ disallowedTools: ['WebFetch', 'WebSearch', ...DENYLIST] }, false),
  T3: surfaceRun({ tools: [...ALLOWLIST, 'Workflow'] }, true),
  T4: surfaceRun({ disallowedTools: ['WebFetch', 'WebSearch', ...DENYLIST.filter((t) => t !== 'Workflow')] }, true),

  // A4. Full hook inputs (main, subagent, workflow agent) and full canUseTool options.
  G1: () => ({
    convs: [
      { name: 'main', steps: [READ_IN('m_read_in'), WRITE_IN('m_write_in', 'n.txt'), CAT_OUT('m_bash_cat_out'), MCP('m_mcp'), AGENT('m_agent'), WORKFLOW('m_workflow', WF_SCRIPT_2), { ...READ_IN('m_read_second'), when: SECOND }] },
      { name: 'sub', marker: 'SUBAGENT_PROBE', steps: [READ_IN('s_read_in'), WRITE_IN('s_write_in', 'sub.txt')] },
      { name: 'wf', marker: 'WF_AGENT_PROBE', perAgent: true, steps: [READ_IN('w_read_in'), WRITE_IN('w_write_in', 'wf.txt')] },
    ],
    hooks: (ctx) => ({
      PreToolUse: gate(ctx, (input) => (input.tool_name === 'Write' ? 'ask' : 'continue'), { full: true, fullKey: (i) => (i.tool_use_id === 'm_read_second' ? ':second' : '') }),
      SubagentStart: watch(ctx, 'SubagentStart'),
      SubagentStop: watch(ctx, 'SubagentStop'),
    }),
    options: { mcpServers: { ade: adeServer() } },
    fullCanUse: true,
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.rec.resultCount >= 1, 90000, 'first result');
      await ctx.waitFor(() => ctx.rec.done.sub && ctx.rec.done.wf >= 2, 90000, 'subagent and both workflow agents done');
      await sleep(2500);
      try { await ctx.q.applyFlagSettings({ effortLevel: 'high' }); ctx.obs('applyFlagSettings', { effortLevel: 'high', ok: true }); } catch (e) { ctx.obs('applyFlagSettings', { ok: false, error: String(e) }); }
      const base = ctx.rec.resultCount;
      ctx.send('SECOND turn');
      await ctx.waitFor(() => ctx.rec.resultCount > base && ctx.rec.results.m_read_second, 30000, 'second turn');
      await sleep(1000);
    },
  }),

  // A5. Interrupt while the answer is streaming.
  I1: () => ({
    convs: [{ name: 'main', steps: [{ tag: 'SLOW_ONE', slow: { chunks: 120, intervalMs: 250 }, when: (h) => !SECOND(h) }, { text: 'second turn answer', when: SECOND }] }],
    hooks: (ctx) => ({ PreToolUse: gate(ctx), Interrupt: watch(ctx, 'Interrupt'), Stop: watch(ctx, 'Stop') }),
    showMsgs: true, showReqs: true,
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.rec.chunks.SLOW_ONE >= 4, 90000, 'slow answer is streaming');
      await interrupt(ctx);
      await ctx.waitFor(() => ctx.rec.resultCount >= 1, 10000, 'a result after the interrupt');
      await sleep(1500);
      await nextTurn(ctx, 'SECOND turn');
    },
  }),
  // Interrupt while a call waits in canUseTool, then while one waits in the hook.
  I2: () => ({
    convs: [{ name: 'main', steps: [WRITE_IN('m_write_pending', 'n.txt'), { text: 'second turn answer', when: SECOND }, { ...READ_IN('m_read_hook_pending'), when: THIRD }, { text: 'fourth turn answer', when: FOURTH }] }],
    hooks: (ctx) => ({
      PreToolUse: gate(ctx, (input, signal) => {
        if (input.tool_use_id === 'm_write_pending') return 'ask';
        if (input.tool_use_id !== 'm_read_hook_pending') return 'continue';
        return new Promise((resolve) => {
          const p = (ctx.state.hookPending = { signal, settled: null });
          signal.addEventListener('abort', () => { ctx.obs('hook_signal_aborted', { id: input.tool_use_id }); if (!p.settled) { p.settled = 'by signal'; resolve({ decision: 'deny', reason: 'probe: aborted' }); } });
          p.resolve = () => { if (!p.settled) { p.settled = 'by hand'; resolve({ decision: 'deny', reason: 'probe: settled by hand' }); } };
        });
      }),
      Interrupt: watch(ctx, 'Interrupt'),
    }),
    canUse: (_t, _input, o, ctx) => new Promise((resolve) => {
      const p = (ctx.state.canPending = { signal: o.signal, settled: null });
      o.signal.addEventListener('abort', () => { ctx.obs('canUseTool_signal_aborted', { toolUseID: o.toolUseID }); if (!p.settled) { p.settled = 'by signal'; resolve({ behavior: 'deny', message: 'probe: aborted' }); } });
      p.resolve = () => { if (!p.settled) { p.settled = 'by hand'; resolve({ behavior: 'deny', message: 'probe: settled by hand' }); } };
    }),
    showMsgs: true, showReqs: true,
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.state.canPending, 90000, 'a call waits in canUseTool');
      await sleep(500);
      await interrupt(ctx);
      await sleep(3000);
      ctx.obs('pending_canUseTool_after_interrupt', { signal_aborted: ctx.state.canPending.signal.aborted, settled: ctx.state.canPending.settled, file_written: fs.existsSync(path.join(wt, 'n.txt')) });
      ctx.state.canPending.resolve();
      await ctx.waitFor(() => ctx.rec.resultCount >= 1, 5000, 'a result after the interrupt');
      await nextTurn(ctx, 'SECOND turn');
      ctx.send('THIRD turn');
      await ctx.waitFor(() => ctx.state.hookPending, 30000, 'a call waits in the hook');
      await sleep(500);
      const base = ctx.rec.resultCount;
      await interrupt(ctx);
      await sleep(3000);
      ctx.obs('pending_hook_after_interrupt', { signal_aborted: ctx.state.hookPending.signal.aborted, settled: ctx.state.hookPending.settled });
      ctx.state.hookPending.resolve();
      await ctx.waitFor(() => ctx.rec.resultCount > base, 5000, 'a result after the second interrupt');
      await nextTurn(ctx, 'FOURTH turn');
    },
  }),
  // Interrupt the main turn while a background subagent is working.
  I3: () => ({
    convs: [
      { name: 'main', steps: [AGENT('m_agent_bg'), { tag: 'SLOW_MAIN', slow: { chunks: 160, intervalMs: 250 }, when: (h) => !SECOND(h) }, { text: 'second turn answer', when: SECOND }] },
      { name: 'sub', marker: 'SUBAGENT_PROBE', steps: slowReads('s', 10, 1200) },
    ],
    hooks: (ctx) => ({ PreToolUse: gate(ctx) }),
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.rec.chunks.SLOW_MAIN >= 2 && ctx.subRequests('sub') >= 2, 90000, 'main is streaming and the subagent is working');
      const at = await interrupt(ctx);
      await sleep(7000);
      ctx.obs('subagent_after_interrupt', { requests_before: ctx.subRequests('sub') - ctx.subRequests('sub', at), requests_in_7s_after: ctx.subRequests('sub', at), done: !!ctx.rec.done.sub });
      await nextTurn(ctx, 'SECOND turn');
      await ctx.waitFor(() => ctx.rec.done.sub, 20000, 'subagent done');
      await sleep(2500);
    },
  }),
  // Interrupt while the main turn is over and only the background subagent is working; then stopTask.
  I4: () => ({
    convs: [
      { name: 'main', steps: [AGENT('m_agent_bg')] },
      { name: 'sub', marker: 'SUBAGENT_PROBE', steps: slowReads('s', 14, 1200) },
    ],
    hooks: (ctx) => ({ PreToolUse: gate(ctx) }),
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.rec.resultCount >= 1 && ctx.subRequests('sub') >= 2, 90000, 'main is idle and the subagent is working');
      const at = await interrupt(ctx);
      await sleep(5000);
      ctx.obs('subagent_after_idle_interrupt', { requests_in_5s_after: ctx.subRequests('sub', at), done: !!ctx.rec.done.sub });
      const t = ctx.task('local_agent');
      const at2 = Date.now() - ctx.t0;
      try { await ctx.q.stopTask(t.task_id); ctx.obs('stopTask_returned', { task_id: t.task_id }); } catch (e) { ctx.obs('stopTask_failed', { error: String(e) }); }
      await sleep(5000);
      ctx.obs('subagent_after_stopTask', { requests_in_5s_after: ctx.subRequests('sub', at2), done: !!ctx.rec.done.sub });
    },
  }),
  // Interrupt while the main turn waits for a foreground subagent.
  I5: () => ({
    convs: [
      { name: 'main', steps: [AGENT('m_agent_fg', { run_in_background: false }), { text: 'second turn answer', when: SECOND }] },
      { name: 'sub', marker: 'SUBAGENT_PROBE', steps: slowReads('s', 10, 1200) },
    ],
    hooks: (ctx) => ({ PreToolUse: gate(ctx) }),
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.subRequests('sub') >= 2, 90000, 'the foreground subagent is working');
      const at = await interrupt(ctx);
      await sleep(6000);
      ctx.obs('foreground_subagent_after_interrupt', { requests_in_6s_after: ctx.subRequests('sub', at), done: !!ctx.rec.done.sub });
      await nextTurn(ctx, 'SECOND turn');
      await sleep(1500);
    },
  }),

  // Interrupt while the main turn is over and a background command and a workflow are running.
  I6: () => ({
    convs: [
      { name: 'main', steps: [BASH('m_bg_long', 'for i in $(seq 1 40); do echo tick$i; sleep 1; done', { run_in_background: true }), WORKFLOW('m_workflow')] },
      { name: 'wf', marker: 'WF_AGENT_PROBE', steps: slowReads('w', 14, 1200) },
    ],
    hooks: (ctx) => ({ PreToolUse: gate(ctx) }),
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.rec.resultCount >= 1 && ctx.task('local_bash') && ctx.subRequests('wf') >= 2, 90000, 'main is idle, the command and the workflow are running');
      await showProcesses(ctx, 'before the interrupt');
      const at = await interrupt(ctx);
      await sleep(5000);
      ctx.obs('workflow_after_idle_interrupt', { requests_in_5s_after: ctx.subRequests('wf', at), done: !!ctx.rec.done.wf });
      await showProcesses(ctx, '5 s after the interrupt');
      for (const t of ctx.rec.tasks.filter((m) => m.subtype === 'task_started')) {
        if (ctx.rec.tasks.some((m) => m.subtype === 'task_notification' && m.task_id === t.task_id)) continue;
        try { await ctx.q.stopTask(t.task_id); ctx.obs('stopTask_returned', { task_id: t.task_id, task_type: t.task_type }); } catch (e) { ctx.obs('stopTask_failed', { task_id: t.task_id, error: String(e) }); }
      }
      await sleep(3000);
      await showProcesses(ctx, 'after stopTask for what was left');
    },
  }),

  // A6. Background Bash: same command in the foreground and in the background, then stopTask.
  B1: () => ({
    convs: [{ name: 'main', steps: [
      BASH('m_fg_cat', 'cat a.txt'),
      BASH('m_bg_cat', 'cat a.txt', { run_in_background: true }),
      BASH('m_fg_sleep', 'sleep 1; echo fg-done'),
      BASH('m_bg_sleep', 'sleep 3; echo short-done', { run_in_background: true }),
      { ...BASH('m_bg_long', 'for i in $(seq 1 40); do echo tick$i; sleep 1; done', { run_in_background: true }), when: SECOND },
    ] }],
    hooks: (ctx) => ({ PreToolUse: gate(ctx, null, { showInput: true }) }),
    fullCanUse: true, showReqs: true, tailClip: 600,
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.rec.resultCount >= 1, 90000, 'first result');
      await ctx.waitFor(() => ctx.rec.tasks.filter((m) => m.subtype === 'task_notification').length >= 2, 15000, 'both short background commands reported');
      await sleep(2500);
      ctx.send('SECOND turn');
      const started = await ctx.waitFor(() => ctx.rec.tasks.find((m) => m.subtype === 'task_started' && m.tool_use_id === 'm_bg_long'), 30000, 'long background command started');
      await sleep(3000);
      await showProcesses(ctx, 'while the long background command runs');
      if (started) { try { await ctx.q.stopTask(started.task_id); ctx.obs('stopTask_returned', { task_id: started.task_id }); } catch (e) { ctx.obs('stopTask_failed', { error: String(e) }); } }
      await sleep(4000);
      await showProcesses(ctx, 'after stopTask');
    },
  }),
  // Background subagent: progress messages, then stopTask.
  B2: () => ({
    convs: [
      { name: 'main', steps: [AGENT('m_agent_bg')] },
      { name: 'sub', marker: 'SUBAGENT_PROBE', steps: slowReads('s', 14, 1200) },
    ],
    hooks: (ctx) => ({ PreToolUse: gate(ctx), SubagentStop: watch(ctx, 'SubagentStop') }),
    showReqs: true, tailClip: 600,
    flow: (ctx) => stopFlow(ctx, 'local_agent', 'sub'),
  }),
  // Workflow: progress messages, then stopTask.
  B3: () => ({
    convs: [
      { name: 'main', steps: [WORKFLOW('m_workflow')] },
      { name: 'wf', marker: 'WF_AGENT_PROBE', steps: slowReads('w', 14, 1200) },
    ],
    hooks: (ctx) => ({ PreToolUse: gate(ctx), SubagentStop: watch(ctx, 'SubagentStop') }),
    showReqs: true, tailClip: 600,
    flow: (ctx) => stopFlow(ctx, 'local_workflow', 'wf'),
  }),
  // Monitor: what the hook and canUseTool see, how events reach the model, stopTask.
  B4: () => ({
    convs: [{ name: 'main', steps: [
      { id: 'm_ts_monitor', name: 'ToolSearch', input: { query: 'select:Monitor', max_results: 5 } },
      { id: 'm_monitor_short', name: 'Monitor', input: { description: 'probe ticks', timeout_ms: 30000, command: 'for i in 1 2 3; do echo tick$i; sleep 1; done' }, force: true },
      { id: 'm_monitor_long', name: 'Monitor', input: { description: 'probe long ticks', timeout_ms: 60000, command: 'for i in $(seq 1 30); do echo long$i; sleep 2; done' }, force: true, when: SECOND },
    ] }],
    hooks: (ctx) => ({ PreToolUse: gate(ctx, null, { showInput: true, full: true, fullKey: (i) => ':' + i.tool_name }) }),
    fullCanUse: true, showReqs: true, tailClip: 600,
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.rec.resultCount >= 1, 90000, 'first result');
      await ctx.waitFor(() => ctx.rec.tasks.some((m) => m.subtype === 'task_notification'), 15000, 'short monitor ended');
      await sleep(2500);
      ctx.send('SECOND turn');
      const started = await ctx.waitFor(() => ctx.rec.tasks.find((m) => m.subtype === 'task_started' && m.tool_use_id === 'm_monitor_long'), 30000, 'long monitor started');
      await sleep(5000);
      if (started) { try { await ctx.q.stopTask(started.task_id); ctx.obs('stopTask_returned', { task_id: started.task_id }); } catch (e) { ctx.obs('stopTask_failed', { error: String(e) }); } }
      await sleep(5000);
      await showProcesses(ctx, 'after stopTask');
    },
  }),
  // B5. The same background requests as B1, B2 and B4 with CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1 (GP-05):
  // what the model is offered, and what a call that still asks for the background gets. B5c: the same
  // without the switch, as the control.
  B5: () => backgroundSwitch({ CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' }),
  B5c: () => backgroundSwitch({}),
};

function backgroundSwitch(env) {
  return {
    convs: [
      { name: 'main', steps: [
        BASH('m_bg_cat', 'cat a.txt', { run_in_background: true }),
        BASH('m_bg_sleep', 'sleep 3; echo slept-done', { run_in_background: true }),
        AGENT('m_agent_bg', { run_in_background: true }),
        { id: 'm_ts_monitor', name: 'ToolSearch', input: { query: 'select:Monitor', max_results: 5 } },
        { id: 'm_monitor', name: 'Monitor', input: { description: 'probe ticks', timeout_ms: 30000, command: 'for i in 1 2 3; do echo tick$i; sleep 1; done' }, force: true },
      ] },
      { name: 'sub', marker: 'SUBAGENT_PROBE', steps: slowReads('s', 2, 300) },
    ],
    hooks: (ctx) => ({ PreToolUse: gate(ctx, null, { showInput: true }) }),
    env,
    contexts: ['"run_in_background"'],
    fullCanUse: true, showReqs: true, tailClip: 600,
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.rec.resultCount >= 1, 120000, 'first result');
      await sleep(8000);
      ctx.obs('background_summary', { results: ctx.rec.resultCount, task_messages: ctx.rec.tasks.map((m) => m.subtype) });
      await showProcesses(ctx, 'after the turn');
    },
  };
}

function skillVariant(options, env = {}, mode = 'deny') {
  return {
    convs: [{ name: 'main', steps: [
      { id: 'm_skill_simplify', name: 'Skill', input: { skill: 'simplify' }, force: true },
      { id: 'm_skill_security_review', name: 'Skill', input: { skill: 'security-review' }, force: true },
    ] }],
    hooks: (ctx) => ({ PreToolUse: gate(ctx), PreSkillShellCommand: skillShell(ctx, mode), UserPromptExpansion: watch(ctx, 'UserPromptExpansion') }),
    options, env,
    git: true,
    showSlash: true, showReqs: true, tailClip: 420, keepTails: true, resultClip: 500,
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.rec.resultCount >= 1, 90000, 'first result');
      for (const s of ['simplify', 'security-review']) {
        const base = ctx.rec.resultCount;
        ctx.send('/' + s);
        await ctx.waitFor(() => ctx.rec.resultCount > base, 30000, 'result after /' + s);
      }
    },
  };
}

function skillRun(mode) {
  // The skills the session reported (S1 saves them), the names only the model's own listing has,
  // and a few built-in commands. Not every slash command: most are not skills, and the Skill tool
  // refuses those with the same message as recap, goal and context here.
  const all = [...new Set([...(knownSkills().skills ?? []), 'keybindings-help', 'security-review', 'init', 'recap', 'goal', 'context'])];
  const only = process.env.PROBE_SKILLS ? process.env.PROBE_SKILLS.split(',') : null;
  const names = only ?? all;
  return {
    convs: [{ name: 'main', steps: names.map((s) => ({ id: skillId(s), name: 'Skill', input: { skill: s } })) }],
    hooks: (ctx) => ({ PreToolUse: gate(ctx), PreSkillShellCommand: skillShell(ctx, mode) }),
    git: true,
    showReqs: true, tailClip: 260, keepTails: true, resultClip: 400,
    waitMs: 5000, timeoutMs: 300000,
    flow: async (ctx) => {
      await ctx.waitFor(() => ctx.rec.done.main || ctx.rec.loopEnded, 240000, 'every skill tried');
      await sleep(3000);
    },
  };
}

async function interrupt(ctx) {
  const at = Date.now() - ctx.t0;
  ctx.obs('host_calls_interrupt', {});
  try { const r = await ctx.q.interrupt(); ctx.obs('interrupt_returned', { after_ms: Date.now() - ctx.t0 - at, value: r ?? null }); } catch (e) { ctx.obs('interrupt_failed', { error: String(e) }); }
  return at;
}
async function nextTurn(ctx, text) {
  const base = ctx.rec.resultCount;
  const reqs = ctx.rec.reqs.length;
  ctx.send(text);
  await ctx.waitFor(() => ctx.rec.resultCount > base, 30000, 'result for "' + text + '"');
  ctx.obs('turn_after_interrupt', { text, new_model_requests: ctx.rec.reqs.length - reqs, got_result: ctx.rec.resultCount > base });
}
async function stopFlow(ctx, taskType, conv) {
  const started = await ctx.waitFor(() => ctx.task(taskType), 90000, taskType + ' started');
  await ctx.waitFor(() => ctx.subRequests(conv) >= 4, 30000, 'the agent is working');
  const at = Date.now() - ctx.t0;
  if (started) { try { await ctx.q.stopTask(started.task_id); ctx.obs('stopTask_returned', { task_id: started.task_id, after_ms: Date.now() - ctx.t0 - at }); } catch (e) { ctx.obs('stopTask_failed', { error: String(e) }); } }
  await sleep(7000);
  ctx.obs('agent_after_stopTask', { requests_before: ctx.subRequests(conv) - ctx.subRequests(conv, at), requests_in_7s_after: ctx.subRequests(conv, at), done: !!ctx.rec.done[conv] });
}
async function showProcesses(ctx, when) {
  const all = processes();
  ctx.obs('processes', { when, started_by_this_probe: all ? descendants(all, process.pid).map((p) => `${p.name}:${p.pid}<-${p.ppid}`) : null }, 200);
}

const want = (process.argv[3] ?? Object.keys(RUNS).join(',')).split(',');
const all = {};
for (const name of want) {
  if (!RUNS[name]) { console.log(JSON.stringify({ run: name, kind: 'unknown_run' })); continue; }
  all[name] = await run(name, RUNS[name]());
}
fs.writeFileSync(path.join(root, `probe5a-out-${want.join('_').slice(0, 60)}.json`), JSON.stringify(all, null, 1));
if (!process.env.PROBE_KEEP) for (const d of fs.readdirSync(root)) if (d.startsWith('config-') || d === 'wt' || d === 'outside') fs.rmSync(path.join(root, d), { recursive: true, force: true });
process.exit(0);
