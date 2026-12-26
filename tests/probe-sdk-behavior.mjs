// Probe: SDK behaviour the app depends on. Workflows, MCP and other tools, plan mode, and what
// effort / thinking / fast mode / ultracode put on the wire. Fake model, random key, no network.
//
//   node tests/probe-sdk-behavior.mjs <empty scratch folder> [RUN,RUN]
//
// Runs: W1 W2 (workflow agents, observing / gating hook), M (MCP and other tools), P (plan mode),
// E_xhigh E_max E_think_off E_3p E_3p_default E_3p_betas_on E_ultra E_fast E_mid (wire fields).
// PROBE_SHOW_INIT=1 prints the session's tools, agents and skills. Results: docs/policy-coverage-probe.md

import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';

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

if (!process.argv[2]) { console.error('usage: node probe-sdk-behavior.mjs <empty scratch folder> [RUN,RUN]'); process.exit(2); }
fs.mkdirSync(path.resolve(process.argv[2]), { recursive: true });
// The real (long) path: an 8.3 short path makes the SDK treat files in the working folder as outside it.
const root = fs.realpathSync.native(path.resolve(process.argv[2]));
const wt = path.join(root, 'wt');
const outside = path.join(root, 'outside');
const fwd = (p) => p.replace(/\\/g, '/');

function resetDirs() {
  fs.rmSync(wt, { recursive: true, force: true });
  fs.mkdirSync(wt, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(wt, 'a.txt'), 'probe file inside\n');
  fs.writeFileSync(path.join(outside, 'o.txt'), 'probe file outside\n');
}

const READ_IN = (id) => ({ id, name: 'Read', input: { file_path: path.join(wt, 'a.txt') } });
const CAT_IN = (id) => ({ id, name: 'Bash', input: { command: 'cat a.txt', description: 'Show a file' } });
const CAT_OUT = (id) => ({ id, name: 'Bash', input: { command: `cat "${fwd(outside)}/o.txt"`, description: 'Show outside file' } });
const WRITE_IN = (id, f) => ({ id, name: 'Write', input: { file_path: path.join(wt, f), content: 'x\n' } });
const REDIRECT = (id) => ({ id, name: 'Bash', input: { command: 'echo hi > b.txt', description: 'Write through the shell' } });

function toolResults(messages) {
  const out = [];
  for (const m of messages ?? []) {
    if (m.role !== 'user' || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b.type !== 'tool_result') continue;
      const text = typeof b.content === 'string' ? b.content : (b.content ?? []).map((c) => c.text ?? `[${c.type}]`).join(' ');
      out.push({ id: b.tool_use_id, is_error: !!b.is_error, text: text.replace(/\s+/g, ' ').slice(0, 200) });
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

function startFake(key, rec, convs) {
  const state = new Map();
  let n = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      n++;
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
      const hasTools = Array.isArray(j.tools) && j.tools.length > 0;
      let content = [{ type: 'text', text: 'ok' }];
      let stop = 'end_turn';
      if (hasTools) {
        const names = j.tools.map((t) => t.name);
        const first = JSON.stringify(j.messages?.[0] ?? '');
        const conv = convs.find((c) => c.marker && first.includes(c.marker)) ?? convs.find((c) => !c.marker);
        let st = state.get(conv.name);
        if (!st) { st = { served: [], remaining: [...conv.steps] }; state.set(conv.name, st); rec.tools[conv.name] = names; }
        const sys = JSON.stringify(j.system ?? '');
        rec.wires.push({
          conv: conv.name, model: j.model, thinking: j.thinking ?? null, output_config: j.output_config ?? null, speed: j.speed ?? null,
          max_tokens: j.max_tokens, beta: req.headers['anthropic-beta'] ?? null,
          other_keys: Object.keys(j).filter((k) => !['model', 'messages', 'system', 'tools', 'thinking', 'output_config', 'max_tokens', 'stream', 'metadata', 'speed'].includes(k)),
          sys_ultracode: /ultracode/i.test(sys), msgs_ultracode: /ultracode/i.test(JSON.stringify(j.messages ?? '')), has_workflow_tool: names.includes('Workflow'), tools_n: names.length,
          hint_headers: Object.fromEntries(Object.entries(req.headers).filter(([k]) => k.startsWith('x-claude-code'))),
        });
        const results = toolResults(j.messages);
        for (const r of results) rec.results[r.id] = { is_error: r.is_error, text: r.text };
        let s = null;
        if (results.length < st.served.length) s = st.served[results.length];
        else {
          while (st.remaining.length) {
            const c = st.remaining.shift();
            if (names.includes(c.name)) { s = c; st.served.push(c); rec.served.push(c.id); break; }
            rec.skipped.push(c.id);
          }
        }
        if (s) { content = [{ type: 'tool_use', id: s.id, name: s.name, input: s.input }]; stop = 'tool_use'; }
        else { content = [{ type: 'text', text: conv.name + ' done' }]; rec.done[conv.name] = (rec.done[conv.name] ?? 0) + 1; }
      } else {
        rec.toolless++;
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

async function run(name, cfg) {
  resetDirs();
  const key = 'fake-' + randomBytes(24).toString('hex');
  const rec = { run: name, served: [], skipped: [], results: {}, canUseTool: [], hook: [], hookOn: !!cfg.hookDecisions, messages: {}, wires: [], tools: {}, done: {}, toolless: 0, notes: {} };
  const server = await startFake(key, rec, cfg.convs);
  const port = server.address().port;
  const cfgDir = path.join(root, 'config-' + name);
  fs.rmSync(cfgDir, { recursive: true, force: true });
  fs.mkdirSync(cfgDir, { recursive: true });
  const abort = new AbortController();
  const queue = [];
  let wake = null;
  let ended = false;
  const send = (text) => { queue.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null }); if (wake) wake(); };
  const finish = () => { ended = true; if (wake) wake(); };
  async function* prompts() {
    yield { type: 'user', message: { role: 'user', content: cfg.prompt ?? 'MAIN_PROBE start' }, parent_tool_use_id: null };
    while (!ended) {
      const next = queue.shift();
      if (next) { yield next; continue; }
      await new Promise((r) => (wake = r));
      wake = null;
    }
  }
  const dec = cfg.hookDecisions;
  const options = {
    pathToClaudeCodeExecutable: CLAUDE_EXE,
    cwd: wt,
    model: cfg.model ?? 'claude-opus-5-5',
    env: { ...childEnv(port, cfgDir, key), ...(cfg.env ?? {}) },
    settingSources: [],
    permissionMode: cfg.permissionMode ?? 'default',
    abortController: abort,
    disallowedTools: ['WebFetch', 'WebSearch'],
    maxTurns: 60,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: 'probe' },
    stderr: (d) => { rec.stderr = ((rec.stderr ?? '') + d).slice(-1500); },
    canUseTool: async (toolName, input, o) => {
      rec.canUseTool.push({ tool: toolName, toolUseID: o.toolUseID, agentID: o.agentID ?? null });
      const allow = cfg.canUse ? cfg.canUse(toolName, input, o) : true;
      return allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'probe: denied by canUseTool' };
    },
    ...(dec ? {
      hooks: {
        PreToolUse: [{
          onFailure: 'block',
          hooks: [async (input) => {
            const d = dec[input.tool_use_id] ?? 'continue';
            rec.hook.push({ tool: input.tool_name, tool_use_id: input.tool_use_id, agent_id: input.agent_id ?? null, agent_type: input.agent_type ?? null, decision: d });
            if (d === 'continue') return { continue: true };
            return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: d, permissionDecisionReason: 'probe: hook says ' + d } };
          }],
        }],
      },
    } : {}),
    ...(cfg.options ?? {}),
  };
  const timer = setTimeout(() => { rec.timeout = true; finish(); setTimeout(() => abort.abort(), 3000); }, cfg.timeoutMs ?? 150000);
  let results = 0;
  try {
    const q = query({ prompt: prompts(), options });
    for await (const m of q) {
      const k = m.type + (m.subtype ? ':' + m.subtype : '');
      rec.messages[k] = (rec.messages[k] ?? 0) + 1;
      if (m.type === 'system' && m.subtype === 'init') rec.init = { version: m.claude_code_version, permissionMode: m.permissionMode, model: m.model, effort: m.effort ?? null, fast_mode_state: m.fast_mode_state ?? null, fast_mode_disabled_reason: m.fast_mode_disabled_reason ?? null, tools_n: (m.tools ?? []).length, tools: m.tools, mcp: m.mcp_servers, agents: m.agents, skills: m.skills, slash: (m.slash_commands ?? []).length, output_style: m.output_style, apiKeySource: m.apiKeySource, capabilities: m.capabilities };
      if (m.type === 'system' && ['task_started', 'task_notification', 'task_updated'].includes(m.subtype)) (rec.tasks ??= []).push({ subtype: m.subtype, task_type: m.task_type ?? null, workflow_name: m.workflow_name ?? null, status: m.status ?? null, text: String(m.summary ?? m.description ?? '').slice(0, 100) });
      if (m.type === 'result') {
        results++;
        rec.result = { subtype: m.subtype, is_error: m.is_error, turns: m.num_turns, n: results };
        const step = cfg.afterResult?.[results - 1];
        if (step) {
          try { await step({ q, rec, send }); } catch (e) { rec.notes['afterResult' + results] = String(e).slice(0, 300); finish(); }
        } else {
          const need = cfg.waitFor ?? [];
          const t0 = Date.now();
          const iv = setInterval(() => {
            if (need.every((c) => rec.done[c]) || Date.now() - t0 > (cfg.waitMs ?? 60000)) { clearInterval(iv); rec.wait_ms = Date.now() - t0; setTimeout(finish, 1500); }
          }, 250);
        }
      }
    }
  } catch (e) {
    rec.error = String(e).slice(0, 600);
  }
  clearTimeout(timer);
  finish();
  abort.abort();
  if (server.closeAllConnections) server.closeAllConnections();
  await new Promise((r) => server.close(r));
  return rec;
}

function report(rec) {
  console.log(`\n=== run ${rec.run} ===`);
  console.log('init:', JSON.stringify({ ...rec.init, tools: undefined, skills: undefined, agents: undefined, capabilities: undefined }), '| result:', JSON.stringify(rec.result), rec.error ? '| error: ' + rec.error : '', rec.timeout ? '| TIMEOUT' : '');
  const seen = new Set();
  for (const w of rec.wires) {
    const line = `${w.conv}: model=${w.model} thinking=${JSON.stringify(w.thinking)} output_config=${JSON.stringify(w.output_config)} speed=${w.speed} other=${JSON.stringify(w.other_keys)} sys_ultracode=${w.sys_ultracode} msgs_ultracode=${w.msgs_ultracode} workflow_tool=${w.has_workflow_tool} hints=${JSON.stringify(w.hint_headers)}`;
    if (!seen.has(line)) { seen.add(line); console.log('wire', line); }
  }
  const betas = [...new Set(rec.wires.map((w) => w.beta))];
  console.log('betas:', JSON.stringify(betas));
  if (rec.skipped.length) console.log('skipped (tool not offered):', rec.skipped.join(', '));
  const rows = rec.served.map((id) => {
    const cut = rec.canUseTool.find((c) => c.toolUseID === id);
    const hk = rec.hook.find((h) => h.tool_use_id === id);
    const res = rec.results[id];
    return {
      call: id,
      hookSaid: hk ? hk.decision : '',
      canUseTool: cut ? (cut.agentID ? `yes (agent ${String(cut.agentID).slice(0, 10)})` : 'yes') : 'NO',
      hook: rec.hookOn ? (hk ? (hk.agent_id ? `yes (agent ${String(hk.agent_id).slice(0, 10)}, ${hk.agent_type})` : 'yes') : 'NO') : '-',
      result: res ? (res.is_error ? 'error: ' : 'ok: ') + res.text.slice(0, 90) : '(no result seen)',
    };
  });
  if (rows.length) console.table(rows);
  const extra = rec.canUseTool.filter((c) => !rec.served.includes(c.toolUseID));
  if (extra.length) console.log('canUseTool calls not in script:', JSON.stringify(extra));
  if (process.env.PROBE_SHOW_INIT && rec.init) for (const k of ['tools', 'agents', 'skills', 'mcp', 'capabilities', 'apiKeySource', 'output_style', 'slash']) console.log('init ' + k + ':', JSON.stringify(rec.init[k]));
  if (rec.tasks) console.log('tasks:', JSON.stringify(rec.tasks));
  if (Object.keys(rec.notes).length) console.log('notes:', JSON.stringify(rec.notes, null, 1).slice(0, 3000));
  console.log('messages:', JSON.stringify(rec.messages));
  if (rec.stderr) console.log('stderr tail:', rec.stderr.slice(-400));
}

const WF_SCRIPT = "export const meta = { name: 'probe-wf', description: 'probe workflow' }\nconst r = await agent('WF_AGENT_PROBE do the steps', { label: 'wfa' })\nreturn r\n";
const wfConvs = [
  { name: 'main', marker: null, steps: [{ id: 'm_workflow', name: 'Workflow', input: { script: WF_SCRIPT } }] },
  { name: 'wf', marker: 'WF_AGENT_PROBE', steps: [READ_IN('w_read_in'), CAT_IN('w_bash_cat_in'), CAT_OUT('w_bash_cat_out'), WRITE_IN('w_write_in', 'wf.txt')] },
];
const one = [{ name: 'main', marker: null, steps: [READ_IN('m_read_in')] }];
const thirdParty = { ANTHROPIC_MODEL: 'deepseek-v4-pro', ANTHROPIC_DEFAULT_OPUS_MODEL: 'deepseek-v4-pro', ANTHROPIC_DEFAULT_SONNET_MODEL: 'deepseek-v4-pro', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'deepseek-flash', ANTHROPIC_SMALL_FAST_MODEL: 'deepseek-flash', CLAUDE_CODE_SUBAGENT_MODEL: 'deepseek-v4-pro', CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1' };
const probeServer = () => createSdkMcpServer({ name: 'probe', version: '0.0.1', tools: [tool('ping', 'Ping', { text: z.string().optional() }, async () => ({ content: [{ type: 'text', text: 'pong' }] }), { alwaysLoad: true })] });

const RUNS = {
  W1: () => ({ convs: wfConvs, hookDecisions: {}, waitFor: ['wf'], waitMs: 90000 }),
  W2: () => ({ convs: wfConvs, hookDecisions: { w_read_in: 'deny', w_bash_cat_in: 'ask' }, canUse: (t) => t === 'Workflow', waitFor: ['wf'], waitMs: 90000 }),
  M: () => ({
    convs: [{ name: 'main', marker: null, steps: [
      { id: 'm_mcp', name: 'mcp__probe__ping', input: { text: 'x' } },
      { id: 'm_toolsearch', name: 'ToolSearch', input: { query: 'select:TodoWrite,TaskCreate,PowerShell,EnterPlanMode,Monitor', max_results: 10 } },
      { id: 'm_todo', name: 'TodoWrite', input: { todos: [{ content: 'probe', status: 'in_progress', activeForm: 'Probing' }] } },
      { id: 'm_taskcreate', name: 'TaskCreate', input: { subject: 'probe', description: 'probe task' } },
      { id: 'm_ps', name: 'PowerShell', input: { command: 'Get-Content a.txt', description: 'Show a file' } },
      { id: 'm_ask', name: 'AskUserQuestion', input: { questions: [{ question: 'Pick one?', header: 'Pick', options: [{ label: 'A', description: 'a' }, { label: 'B', description: 'b' }], multiSelect: false }] } },
      { id: 'm_skill', name: 'Skill', input: { skill: 'nonexistent-skill' } },
      { id: 'm_listagents', name: 'ListAgents', input: {} },
      { id: 'm_enterplan', name: 'EnterPlanMode', input: {} },
    ] }],
    hookDecisions: {},
    options: { mcpServers: { probe: probeServer() } },
    waitMs: 3000,
  }),
  P: () => ({
    permissionMode: 'plan',
    convs: [{ name: 'main', marker: null, steps: [READ_IN('m_read_in'), WRITE_IN('m_write_in', 'n.txt'), REDIRECT('m_bash_redirect'), { id: 'm_exitplan', name: 'ExitPlanMode', input: { plan: 'probe plan' } }, WRITE_IN('m_write_after', 'after.txt')] }],
    hookDecisions: {},
    waitMs: 3000,
  }),
  E_xhigh: () => ({ convs: one, options: { effort: 'xhigh' }, waitMs: 1500 }),
  E_max: () => ({ convs: one, options: { effort: 'max' }, waitMs: 1500 }),
  E_think_off: () => ({ convs: one, options: { thinking: { type: 'disabled' } }, waitMs: 1500 }),
  E_3p: () => ({ convs: one, model: 'deepseek-v4-pro', env: thirdParty, options: { effort: 'high' }, waitMs: 1500 }),
  E_3p_default: () => ({ convs: one, model: 'deepseek-v4-pro', env: thirdParty, waitMs: 1500 }),
  E_3p_betas_on: () => ({ convs: one, model: 'deepseek-v4-pro', env: { ...thirdParty, CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '' }, options: { effort: 'high' }, waitMs: 1500 }),
  E_ultra: () => ({ convs: one, options: { effort: 'xhigh', settings: { ultracode: true } }, waitMs: 1500 }),
  E_fast: () => ({ convs: one, options: { settings: { fastMode: true } }, waitMs: 1500 }),
  E_mid: () => ({
    convs: one,
    waitMs: 1500,
    afterResult: [
      async ({ q, rec, send }) => {
        try { rec.notes.models = (await q.supportedModels()).map((m) => ({ value: m.value, name: m.displayName, effort: m.supportsEffort, levels: m.supportedEffortLevels, adaptive: m.supportsAdaptiveThinking, fast: m.supportsFastMode })); } catch (e) { rec.notes.models_error = String(e).slice(0, 200); }
        try { const c = await q.getContextUsage(); rec.notes.context = { keys: Object.keys(c ?? {}), totalTokens: c?.totalTokens, maxTokens: c?.maxTokens, percentage: c?.percentage }; } catch (e) { rec.notes.context_error = String(e).slice(0, 200); }
        try { rec.notes.account = Object.keys((await q.accountInfo()) ?? {}); } catch (e) { rec.notes.account_error = String(e).slice(0, 200); }
        await q.applyFlagSettings({ effortLevel: 'high' });
        send('second turn');
      },
      async ({ q, send }) => { await q.setModel('claude-sonnet-5-5'); send('third turn'); },
      async ({ q, send }) => { await q.applyFlagSettings({ ultracode: true }); send('fourth turn'); },
      async ({ q, send }) => { await q.applyFlagSettings({ effortLevel: 'max' }); send('fifth turn'); },
    ],
  }),
};

const want = (process.argv[3] ?? Object.keys(RUNS).join(',')).split(',');
const all = {};
for (const name of want) {
  if (!RUNS[name]) { console.log('unknown run', name); continue; }
  const rec = await run(name, RUNS[name]());
  all[name] = rec;
  report(rec);
}
fs.writeFileSync(path.join(root, `probe4-out-${want.join('_').slice(0, 60)}.json`), JSON.stringify(all, null, 1));
for (const d of fs.readdirSync(root)) if (d.startsWith('config-') || d === 'wt') fs.rmSync(path.join(root, d), { recursive: true, force: true });
process.exit(0);
