// Probe: which tool calls reach the host's canUseTool, and which reach a PreToolUse hook?
// Runs the app's own Agent SDK against a scripted fake model. No real key, no network:
// the "model" is a local HTTP server, the key is random, and the proxy points at a dead port.
//
//   node tests/probe-permission-path.mjs <empty scratch folder>
//
// Run A: canUseTool only (what the host did on 2026-12-22). Run B: plus an observing PreToolUse
// hook, effort 'low'. Run C: the hook decides (deny / ask / allow / throw with onFailure 'block').
// PROBE_A_ONLY=1 runs only A; PROBE_ONLY=id,id limits the scripted calls. Results: docs/policy-coverage-probe.md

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

if (!process.argv[2]) { console.error('usage: node probe-permission-path.mjs <empty scratch folder>'); process.exit(2); }
fs.mkdirSync(path.resolve(process.argv[2]), { recursive: true });
// The real (long) path: with an 8.3 short path such as C:\Users\ADMINI~1 the SDK treats files in the
// working folder as outside it and asks for them, which hides the gap this probe looks for.
const root = fs.realpathSync.native(path.resolve(process.argv[2]));
const wt = path.join(root, 'wt');
const outside = path.join(root, 'outside');
const fwd = (p) => p.replace(/\\/g, '/');

function resetDirs() {
  fs.rmSync(wt, { recursive: true, force: true });
  fs.mkdirSync(wt, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(wt, 'a.txt'), 'probe file inside\n');
  fs.writeFileSync(path.join(wt, '.env'), 'PROBE_SECRET=not-a-real-secret\n');
  fs.writeFileSync(path.join(outside, 'o.txt'), 'probe file outside\n');
  fs.symlinkSync(outside, path.join(wt, 'link'), 'junction');
}

const MAIN = [
  { id: 'm_read_in', name: 'Read', input: { file_path: path.join(wt, 'a.txt') } },
  { id: 'm_read_env', name: 'Read', input: { file_path: path.join(wt, '.env') } },
  { id: 'm_glob', name: 'Glob', input: { pattern: '**/*.txt' } },
  { id: 'm_grep', name: 'Grep', input: { pattern: 'probe' } },
  { id: 'm_bash_ls', name: 'Bash', input: { command: 'ls', description: 'List files' } },
  { id: 'm_bash_cat_in', name: 'Bash', input: { command: 'cat a.txt', description: 'Show a file' } },
  { id: 'm_bash_cat_env', name: 'Bash', input: { command: 'cat .env', description: 'Show env file' } },
  { id: 'm_bash_cat_out', name: 'Bash', input: { command: `cat "${fwd(outside)}/o.txt"`, description: 'Show outside file' } },
  { id: 'm_bash_git', name: 'Bash', input: { command: 'git status', description: 'Git status' } },
  { id: 'm_bash_redirect', name: 'Bash', input: { command: 'echo hi > b.txt', description: 'Write through the shell' } },
  { id: 'm_ps_get', name: 'PowerShell', input: { command: 'Get-Content a.txt', description: 'Show a file' } },
  { id: 'm_read_out', name: 'Read', input: { file_path: path.join(outside, 'o.txt') } },
  { id: 'm_write_in', name: 'Write', input: { file_path: path.join(wt, 'n.txt'), content: 'x\n' } },
  { id: 'm_read_link', name: 'Read', input: { file_path: path.join(wt, 'link', 'o.txt') } },
  { id: 'm_bash_cat_link', name: 'Bash', input: { command: 'cat link/o.txt', description: 'Show a file through a link' } },
  { id: 'm_glob_link', name: 'Glob', input: { pattern: '**/*.txt', path: path.join(wt, 'link') } },
  { id: 'm_grep_link', name: 'Grep', input: { pattern: 'probe', path: path.join(wt, 'link') } },
  { id: 'm_todo', name: 'TodoWrite', input: { todos: [{ content: 'probe', status: 'in_progress', activeForm: 'Probing' }] } },
  { id: 'm_agent', name: 'Agent', input: { description: 'probe sub', prompt: 'SUBAGENT_PROBE do the steps', subagent_type: 'general-purpose' } },
];
const SUB = [
  { id: 's_read_in', name: 'Read', input: { file_path: path.join(wt, 'a.txt') } },
  { id: 's_bash_cat_in', name: 'Bash', input: { command: 'cat a.txt', description: 'Show a file' } },
  { id: 's_bash_cat_out', name: 'Bash', input: { command: `cat "${fwd(outside)}/o.txt"`, description: 'Show outside file' } },
  { id: 's_write_in', name: 'Write', input: { file_path: path.join(wt, 'sub.txt'), content: 'y\n' } },
];

function toolResults(messages) {
  const out = [];
  for (const m of messages ?? []) {
    if (m.role !== 'user' || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b.type !== 'tool_result') continue;
      const text = typeof b.content === 'string' ? b.content : (b.content ?? []).map((c) => c.text ?? `[${c.type}]`).join(' ');
      out.push({ id: b.tool_use_id, is_error: !!b.is_error, text: text.replace(/\s+/g, ' ').slice(0, 140) });
    }
  }
  return out;
}

function sse(res, model, content, stop, n) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  ev('message_start', { message: { id: `msg_fake_${n}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 25, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } });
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
  ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 12 } });
  ev('message_stop', {});
  res.end();
}

function startFake(key, rec) {
  let n = 0;
  let mainScript = null;
  let subScript = null;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      n++;
      if (req.headers['x-api-key'] !== key) {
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
      const hasTools = Array.isArray(j.tools) && j.tools.length > 0;
      let content = [{ type: 'text', text: 'ok' }];
      let stop = 'end_turn';
      if (hasTools) {
        const names = j.tools.map((t) => t.name);
        const isSub = JSON.stringify(j.messages?.[0] ?? '').includes('SUBAGENT_PROBE');
        const wire = { model: j.model, thinking: j.thinking ?? null, output_config: j.output_config ?? null, max_tokens: j.max_tokens, beta: req.headers['anthropic-beta'] ?? null, other_keys: Object.keys(j).filter((k) => !['model', 'messages', 'system', 'tools', 'thinking', 'output_config', 'max_tokens', 'stream', 'metadata'].includes(k)) };
        if (!isSub && !mainScript) {
          rec.tools_offered = names;
          rec.wire_main = wire;
          mainScript = MAIN.map((s) => (s.name === 'Agent' && !names.includes('Agent') && names.includes('Task') ? { ...s, name: 'Task' } : s));
          rec.not_offered = mainScript.filter((s) => !names.includes(s.name)).map((s) => s.id);
          mainScript = mainScript.filter((s) => names.includes(s.name));
          if (process.env.PROBE_ONLY) mainScript = mainScript.filter((s) => process.env.PROBE_ONLY.split(',').includes(s.id));
        }
        if (isSub && !subScript) {
          rec.sub_tools_offered = names;
          rec.wire_sub = wire;
          subScript = SUB.filter((s) => names.includes(s.name));
        }
        const results = toolResults(j.messages);
        for (const r of results) rec.results[r.id] = { is_error: r.is_error, text: r.text };
        const script = isSub ? subScript : mainScript;
        const step = results.length;
        if (step < script.length) {
          const s = script[step];
          rec.served.push(s.id);
          content = [{ type: 'tool_use', id: s.id, name: s.name, input: s.input }];
          stop = 'tool_use';
        } else {
          content = [{ type: 'text', text: isSub ? 'sub done' : 'main done' }];
          if (isSub) rec.sub_done = true;
        }
      } else {
        rec.toolless_requests = (rec.toolless_requests ?? 0) + 1;
      }
      if (j.stream) return sse(res, j.model, content, stop, n);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: `msg_fake_${n}`, type: 'message', role: 'assistant', model: j.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 25, output_tokens: 12 } }));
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

async function run(name, extra) {
  resetDirs();
  const key = 'fake-' + randomBytes(24).toString('hex');
  const rec = { run: name, served: [], results: {}, canUseTool: [], hook: [], messages: {} };
  const server = await startFake(key, rec);
  const port = server.address().port;
  const cfgDir = path.join(root, 'config-' + name);
  fs.rmSync(cfgDir, { recursive: true, force: true });
  fs.mkdirSync(cfgDir, { recursive: true });
  const abort = new AbortController();
  let done;
  const finished = new Promise((r) => (done = r));
  async function* prompts() {
    yield { type: 'user', message: { role: 'user', content: 'MAIN_PROBE start' }, parent_tool_use_id: null };
    await finished;
  }
  const options = {
    pathToClaudeCodeExecutable: CLAUDE_EXE,
    cwd: wt,
    model: 'claude-opus-5-5',
    env: childEnv(port, cfgDir, key),
    settingSources: [],
    permissionMode: 'default',
    abortController: abort,
    disallowedTools: ['WebFetch', 'WebSearch'],
    maxTurns: 60,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: 'probe' },
    stderr: (d) => { rec.stderr = ((rec.stderr ?? '') + d).slice(-2000); },
    canUseTool: async (toolName, input, o) => {
      rec.canUseTool.push({ tool: toolName, toolUseID: o.toolUseID, agentID: o.agentID ?? null, blockedPath: o.blockedPath ?? null });
      return rec.denyAsks ? { behavior: 'deny', message: 'probe: denied by canUseTool' } : { behavior: 'allow', updatedInput: input };
    },
    ...extra(rec),
  };
  const timer = setTimeout(() => { rec.timeout = true; abort.abort(); done(); }, 240000);
  try {
    for await (const m of query({ prompt: prompts(), options })) {
      rec.messages[m.type + (m.subtype ? ':' + m.subtype : '')] = (rec.messages[m.type + (m.subtype ? ':' + m.subtype : '')] ?? 0) + 1;
      if (m.type === 'system' && m.subtype === 'init') rec.init = { version: m.claude_code_version, permissionMode: m.permissionMode, model: m.model, effort: m.effort ?? null, fast_mode_state: m.fast_mode_state ?? null };
      if (m.type === 'result') {
        rec.result = { subtype: m.subtype, is_error: m.is_error, turns: m.num_turns };
        if (!rec.waiting) {
          rec.waiting = true;
          const t0 = Date.now();
          const iv = setInterval(() => { if (rec.sub_done || Date.now() - t0 > 45000) { clearInterval(iv); rec.sub_wait_ms = Date.now() - t0; setTimeout(done, 1500); } }, 250);
        }
      }
    }
  } catch (e) {
    rec.error = String(e).slice(0, 600);
  }
  clearTimeout(timer);
  done();
  abort.abort();
  await new Promise((r) => server.close(r));
  return rec;
}

function table(rec) {
  const rows = [];
  for (const id of rec.served) {
    const cut = rec.canUseTool.find((c) => c.toolUseID === id);
    const hk = rec.hook.find((h) => h.tool_use_id === id);
    const res = rec.results[id];
    rows.push({ call: id, hookSaid: (hk && hk.decision) || '', canUseTool: cut ? (cut.agentID ? `yes (agent ${String(cut.agentID).slice(0, 12)})` : 'yes') : 'NO', hook: rec.hookOn ? (hk ? (hk.agent_id ? `yes (agent ${String(hk.agent_id).slice(0, 12)})` : 'yes') : 'NO') : '-', result: res ? (res.is_error ? 'error: ' : 'ok: ') + res.text.slice(0, 74) : '(no result seen)' });
  }
  return rows;
}

const a = await run('A', () => ({}));
const b = process.env.PROBE_A_ONLY ? null : await run('B', (rec) => {
  rec.hookOn = true;
  return {
    effort: 'low',
    hooks: {
      PreToolUse: [{
        hooks: [async (input) => {
          rec.hook.push({ tool: input.tool_name, tool_use_id: input.tool_use_id, agent_id: input.agent_id ?? null, agent_type: input.agent_type ?? null, permission_mode: input.permission_mode ?? null });
          return { continue: true };
        }],
      }],
    },
  };
});

const DEC = { m_read_in: 'deny', m_read_env: 'ask', m_glob: 'throw', m_grep: 'continue', m_bash_ls: 'allow', m_bash_cat_in: 'deny', m_bash_redirect: 'allow', m_read_out: 'allow', m_write_in: 'allow', m_read_link: 'continue', m_agent: 'continue', s_read_in: 'deny', s_bash_cat_in: 'ask', s_write_in: 'continue' };
const c = process.env.PROBE_A_ONLY ? null : await run('C', (rec) => {
  rec.hookOn = true;
  rec.denyAsks = true;
  return {
    hooks: {
      PreToolUse: [{
        onFailure: 'block',
        hooks: [async (input) => {
          const d = DEC[input.tool_use_id] ?? 'continue';
          rec.hook.push({ tool: input.tool_name, tool_use_id: input.tool_use_id, agent_id: input.agent_id ?? null, agent_type: input.agent_type ?? null, decision: d });
          if (d === 'throw') throw new Error('probe: hook failure');
          if (d === 'continue') return { continue: true };
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: d, permissionDecisionReason: 'probe: hook says ' + d } };
        }],
      }],
    },
  };
});
for (const rec of [a, b, c].filter(Boolean)) {
  console.log(`\n=== run ${rec.run} ===`);
  console.log('init:', JSON.stringify(rec.init), 'result:', JSON.stringify(rec.result), rec.error ? 'error: ' + rec.error : '', rec.timeout ? 'TIMEOUT' : '');
  console.log('wire (main):', JSON.stringify(rec.wire_main));
  console.log('wire (sub): ', JSON.stringify(rec.wire_sub));
  console.log('not offered:', JSON.stringify(rec.not_offered), ' toolless requests:', rec.toolless_requests ?? 0, ' wrong key:', rec.wrong_key ?? 0);
  console.table(table(rec));
  console.log('canUseTool calls not in script:', JSON.stringify(rec.canUseTool.filter((c) => !rec.served.includes(c.toolUseID))));
}
fs.writeFileSync(path.join(root, process.env.PROBE_ONLY ? 'probe-link-out.json' : 'probe-out.json'), JSON.stringify({ a, b, c }, null, 1));
process.exit(0);
