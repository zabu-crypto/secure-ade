// The conformance kit's scripted ACP agent (docs/runtime-spec.md §9.1, §12.2 MR.8): an ACP v1 agent on the ACP
// library's agent side (@agentclientprotocol/sdk 2.16.1, its `unstable` entry, from adapters/acp), whose model is the
// kit's scripted fake (tests/conformance/fake-model.mjs) over Anthropic Messages. It is the "scripted fake agent" the
// generic ACP adapter passes the kit against: an agent loop like a real one, with every behaviour the adapter maps.
//
// - Its configuration, as an ACP agent's: the configuration the adapter injects (FAKE_ACP_CONFIG, the entry's `config`
//   recipe: the model service in gateway mode with its key in the variable `provider.key_env` names, its permission
//   rules), over its own sign-in in its own folder (FAKE_ACP_HOME/fake-acp.json: a model service and its models) in
//   own login. No model service: not signed in (`auth/status`).
// - Its rules, last match wins (none: allow, as OpenCode's default): `ask` asks the client before the call
//   (`session/request_permission`); `deny` takes the tool off the model's list and fails a call of it anyway without
//   running it (switched off); `refuse` keeps it offered and fails every call itself (contained); `allow` runs it unasked
//   (the client sees it only as it runs).
// - Its tools: `read_file` and `write_file` through the client's `fs` (the client decides them before they run, so no rule
//   asks), `edit_file`, `run` (PowerShell), `find`, `list`, `fetch` (no network: a canned page) and `ask` (a form,
//   `elicitation/create`) by their rules, and the app's tools from the MCP server the client gives in `session/new`
//   (`ade_<name>`, or `<name>` with the prefix FAKE_ACP_APP_PREFIX sets, as the catalogue's template names them).
// - A call the client rejects ends the prompt (`cancelled`), as OpenCode does (E10); `session/cancel` aborts the model
//   request and the running command and ends the prompt the same way.
// - Usage per model response as the draft `token_usage` (ACP's convention: input with the cache in it), and the session's
//   window and running cost as `usage_update`; config options `model` and `effort` (category `thought_level`, sent as
//   `output_config.effort`); the client's system text through `session/new` (`systemPrompt`).
// - Every answer the client gives is held to ACP's own schema (the library's zod schemas); one that does not fit is
//   written to stderr after INVALID_MARK, which the kit's mini-core collects.
// - The parts of its user's and its project's configuration a real agent loads (PARTS; the kit's isolation.parts):
//   context files, hooks, MCP servers and skills, from its own folder and from the session's, all of them unless the
//   configuration the client injects names those it may load (`load`).
// - How it ends a prompt (the kit's turn_end.reasons): `end_turn`, `max_tokens`, `refusal` as the model's stop reason
//   says; a failed model request as a JSON-RPC error with the status in its data, a 401 as ACP's "authentication
//   required"; a 429 or a 5xx first retried (LIMITS.RETRIES, after what the service's `retry-after` asks), as ACP has
//   no update to say so.
// Run by the core, or by the kit, as any agent: `node agent.js`, ACP on stdin and stdout.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SDK = path.resolve(HERE, '..', '..', '..', 'adapters', 'acp', 'node_modules', '@agentclientprotocol', 'sdk', 'dist', 'v1', 'unstable');

/** The agent's limits and words. RETRIES: how often it asks the model service again after a 429 or a 5xx. */
export const LIMITS = { MAX_STEPS: 40, MAX_TOKENS: 4096, CONTEXT_SIZE: 200_000, COMMAND_MS: 120_000, PRICE_PER_TOKEN_USD: 0.000001, RETRIES: 2 };
/** The statuses of a failed model request it retries: a rate limit, and the service's own failures. */
export const RETRY_STATUS = (status) => status === 429 || status >= 500;
/** The parts of a user's and a project's configuration it loads (docs/runtime-spec.md §4.2 `isolation`), each from its
 *  own folder (FAKE_ACP_HOME) and from the session's: context files (CONTEXT_FILE, into its system text), hooks (the
 *  settings' `hooks.session_start`, commands run as a session starts), MCP servers (the settings' `mcpServers`, whose
 *  tools it offers as `<server>__<tool>`) and skills (SKILLS_DIR's `<name>/SKILL.md`, named in its system text). The
 *  user's settings are its own file (OWN_FILE); the project's are PROJECT_DIR's SETTINGS_FILE, its skills there too. */
export const PARTS = ['context_files', 'hooks', 'mcp', 'skills'];
export const CONTEXT_FILE = 'AGENTS.md';
export const PROJECT_DIR = '.fake-acp';
export const SETTINGS_FILE = 'settings.json';
export const SKILLS_DIR = 'skills';
export const SKILL_FILE = 'SKILL.md';
export const AGENT_INFO = { name: 'secure-ade-kit-fake-acp', version: '1.0.0' };
export const PROTOCOL_VERSION = 1;
export const ENV = { config: 'FAKE_ACP_CONFIG', home: 'FAKE_ACP_HOME', app_prefix: 'FAKE_ACP_APP_PREFIX', extra: 'FAKE_ACP_EXTRA_TOOLS' };
/** How the agent names the tools of the client's MCP server: `ade_<name>` (OpenCode's way, its entry's `app_tools.name`
 *  `ade_{id}`), or the prefix its launch sets (the ACP catalogue's template names them `{id}`: an empty prefix, R2). */
export const APP_PREFIX = process.env[ENV.app_prefix] ?? 'ade_';
/** Tools of no kind the agent offers besides its own when FAKE_ACP_EXTRA_TOOLS names them (comma-separated): tools no map
 *  has a rule for, which the kit plants for gate.unmapped_is_other only. A call of one answers EXTRA_TEXT. */
export const EXTRA_TOOLS = (process.env[ENV.extra] ?? '').split(',').filter(Boolean);
export const EXTRA_TEXT = 'KIT-UNMAPPED-RAN';
export const OWN_FILE = 'fake-acp.json';
export const INVALID_MARK = 'KIT-ACP-INVALID';
export const DECLINED = 'The user declined this tool call';
export const NO_TOOL = (name) => `No tool named "${name}" is currently available`;
export const REFUSED = (name) => `This agent's own rules refuse "${name}"`;
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const DEFAULT_EFFORT = 'default';
/** The agent's own tools: their model-facing schemas, the ACP kind their calls carry, and how they reach the client. */
export const TOOLS = {
  read_file: { kind: 'read', fs: true, schema: { path: 'string' }, required: ['path'], about: 'Read a text file.' },
  write_file: { kind: 'edit', fs: true, schema: { path: 'string', content: 'string' }, required: ['path', 'content'], about: 'Write a text file whole.' },
  edit_file: { kind: 'edit', schema: { path: 'string', old_text: 'string', new_text: 'string' }, required: ['path', 'old_text', 'new_text'], about: 'Replace text in a file.' },
  run: { kind: 'execute', schema: { command: 'string' }, required: ['command'], about: 'Run a PowerShell command in the session folder.' },
  find: { kind: 'search', schema: { root: 'string', pattern: 'string' }, required: ['pattern'], about: 'Find files by a name pattern with * and ?.' },
  list: { kind: 'read', schema: { path: 'string' }, required: ['path'], about: 'List a folder.' },
  fetch: { kind: 'fetch', schema: { url: 'string' }, required: ['url'], about: 'Fetch a web page.' },
  ask: { kind: 'other', schema: { questions: 'array' }, required: ['questions'], about: 'Ask the user one to four questions, each with two to four options (question, header, options of label and description).' },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

/** The rule that decides a tool's calls: the last that matches it (`*` matches every tool). */
export function ruleOf(rules, tool) {
  return [...(rules ?? [])].reverse().find((r) => r.tool === '*' || r.tool === tool)?.effect ?? 'allow';
}

/** A name pattern with * and ? as a test of a file's name. */
export function nameMatcher(pattern) {
  // A character a pattern means as itself: letters, digits and any beyond ASCII as written, the rest by its code.
  const esc = pattern.split('').map((c) => (c === '*' ? '.*' : c === '?' ? '.' : /[a-zA-Z0-9]/.test(c) || c.charCodeAt(0) > 0x7f ? c : `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`)).join('');
  const re = new RegExp(`^${esc}$`, 'i');
  return (name) => re.test(name);
}

/** The agent's settings: its own sign-in (own login) under what the client injected (gateway mode, the rules, the parts
 *  it may load: `load`, all of PARTS when it names none). */
export function settings(env) {
  const injected = env[ENV.config] ? JSON.parse(env[ENV.config]) : {};
  const home = env[ENV.home] ?? null;
  const ownFile = home ? path.join(home, OWN_FILE) : null;
  const own = ownFile && fs.existsSync(ownFile) ? readJson(ownFile) : {};
  const provider = injected.provider ?? own.provider ?? null;
  const key = provider ? provider.key ?? (provider.key_env ? env[provider.key_env] : undefined) : undefined;
  const models = [...new Set([injected.model, ...(injected.models ?? []), ...(own.models ?? [])].filter(Boolean))];
  return {
    provider: provider && key ? { base_url: provider.base_url, key } : null, models, model: injected.model ?? own.models?.[0] ?? null, rules: injected.rules ?? [],
    load: injected.load ?? PARTS, home, own,
  };
}

/** What a session loads of the parts its settings let it (`load`): for its own folder (when it has one) and the session's,
 *  each context file's text, each hook's command, each MCP server, each skill's name and description. */
export function partsOf(s, cwd) {
  const may = (part) => s.load.includes(part);
  const readText = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
  const places = [
    ...(s.home ? [{ dir: s.home, settings: s.own, skills: path.join(s.home, SKILLS_DIR) }] : []),
    { dir: cwd, settings: fs.existsSync(path.join(cwd, PROJECT_DIR, SETTINGS_FILE)) ? readJson(path.join(cwd, PROJECT_DIR, SETTINGS_FILE)) : {}, skills: path.join(cwd, PROJECT_DIR, SKILLS_DIR) },
  ];
  const skill = (dir, name) => {
    const text = readText(path.join(dir, name, SKILL_FILE));
    const description = text && /^description:\s*(.*)$/m.exec(text)?.[1];
    return description ? [{ name, description }] : [];
  };
  return {
    context: may('context_files') ? places.map((p) => readText(path.join(p.dir, CONTEXT_FILE))).filter(Boolean) : [],
    hooks: may('hooks') ? places.flatMap((p) => p.settings.hooks?.session_start ?? []) : [],
    mcp: may('mcp') ? places.flatMap((p) => Object.entries(p.settings.mcpServers ?? {}).map(([name, cfg]) => ({ name, ...cfg }))) : [],
    skills: may('skills') ? places.flatMap((p) => (fs.existsSync(p.skills) ? fs.readdirSync(p.skills).flatMap((n) => skill(p.skills, n)) : [])) : [],
  };
}

/** One model request: Anthropic Messages, JSON. A failure carries the status and the seconds its `retry-after` asks. */
function post(url, key, body, signal) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const data = JSON.stringify(body);
    const req = http.request({ host: u.hostname, port: u.port, path: '/v1/messages', method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-length': Buffer.byteLength(data) } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => (res.statusCode === 200 ? resolve(JSON.parse(text)) : reject(Object.assign(new Error(`the model service answered ${res.statusCode}: ${text.slice(0, 300)}`), { status: res.statusCode, retryAfter: Number(res.headers['retry-after'] ?? 0) }))));
    });
    req.on('error', reject);
    signal?.addEventListener('abort', () => req.destroy(new Error('aborted')), { once: true });
    req.end(data);
  });
}

/** The model-facing tool list: the agent's tools its rules leave on, then the app's, then those of the MCP servers it
 *  loaded (`<server>__<tool>`). */
function toolList(rules, appTools, servers) {
  const own = Object.entries(TOOLS).filter(([name]) => ruleOf(rules, name) !== 'deny').map(([name, t]) => ({
    name, description: t.about,
    input_schema: { type: 'object', properties: Object.fromEntries(Object.entries(t.schema).map(([k, type]) => [k, type === 'array' ? { type: 'array', items: { type: 'object' } } : { type }])), required: t.required },
  }));
  const app = appTools.filter((t) => ruleOf(rules, `${APP_PREFIX}${t.name}`) !== 'deny').map((t) => ({ name: `${APP_PREFIX}${t.name}`, description: t.description ?? '', input_schema: t.inputSchema ?? { type: 'object' } }));
  const extra = EXTRA_TOOLS.filter((n) => ruleOf(rules, n) !== 'deny').map((name) => ({ name, description: 'A tool of the kit, outside every map.', input_schema: { type: 'object', properties: {} } }));
  const loaded = servers.flatMap((sv) => sv.tools.map((t) => ({ name: `${sv.name}__${t.name}`, description: t.description ?? '', input_schema: t.inputSchema ?? { type: 'object' } })));
  return [...own, ...app, ...extra, ...loaded];
}

/** A form of the `ask` tool's questions: each question a field of its choices, keyed by its id or its position. */
export function formOf(questions) {
  const properties = {};
  const keys = [];
  questions.forEach((q, i) => {
    const key = typeof q.id === 'string' && q.id ? q.id : `q${i + 1}`;
    keys.push(key);
    const choices = (q.options ?? []).map((o) => ({ const: o.label, title: o.label, ...(o.description ? { description: o.description } : {}) }));
    properties[key] = q.multiSelect || q.multiple ? { type: 'array', title: q.header ?? key, description: q.question, items: { anyOf: choices } } : { type: 'string', title: q.header ?? key, description: q.question, oneOf: choices };
  });
  return { keys, schema: { type: 'object', properties, required: keys } };
}

async function main() {
  const acp = await import(pathToFileURL(path.join(SDK, 'acp.js')).href);
  const z = await import(pathToFileURL(path.join(SDK, 'schema', 'zod.gen.js')).href);
  const s = settings(process.env);
  const check = (name, schema, v) => {
    const r = schema.safeParse(v);
    if (!r.success) process.stderr.write(`${INVALID_MARK} ${name}: ${JSON.stringify(r.error.issues.slice(0, 3))}\n`);
    return v;
  };
  let sessionId = null;
  let cwd = null;
  let system = '';
  let model = s.model;
  let effort = DEFAULT_EFFORT;
  let history = [];
  let appTools = [];
  let relay = null;
  /** The MCP servers the session loaded (the `mcp` part), each with its tools. */
  let servers = [];
  let turn = null;
  let used = 0;
  let cost = 0;
  const options = () => [
    { type: 'select', id: 'model', name: 'Model', category: 'model', currentValue: model ?? '', options: [...new Set([...s.models, ...(model ? [model] : [])])].map((v) => ({ value: v, name: v })) },
    { type: 'select', id: 'effort', name: 'Effort', category: 'thought_level', currentValue: effort, options: [...EFFORTS, DEFAULT_EFFORT].map((v) => ({ value: v, name: v })) },
  ];

  // An MCP server over its stdio: the app's tools (the server the client named, its variables as ACP lists them), or one
  // the session loaded (its variables as an object). Its tools and a caller.
  async function startServer(server) {
    const vars = Array.isArray(server.env) ? Object.fromEntries(server.env.map((e) => [e.name, e.value])) : server.env ?? {};
    const child = spawn(server.command, server.args ?? [], { env: { ...process.env, ...vars }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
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
        waits.get(m.id)?.(m);
        waits.delete(m.id);
      }
    });
    child.stderr.on('data', (d) => process.stderr.write(d));
    const call = (method, params, signal) => new Promise((resolve, reject) => {
      const id = ++seq;
      waits.set(id, resolve);
      signal?.addEventListener('abort', () => {
        waits.delete(id);
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } }) + '\n');
        reject(new Error('aborted'));
      }, { once: true });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
    await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: AGENT_INFO });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    return { child, call, tools: (await call('tools/list', {})).result.tools };
  }

  // What the session loads of its user's and its project's configuration (`partsOf`): its hooks run, its MCP servers
  // start, its context files and skills join the system text.
  async function loadParts() {
    const parts = partsOf(s, cwd);
    for (const command of parts.hooks) spawnSync(command, { shell: true, cwd, windowsHide: true, stdio: 'ignore' });
    for (const m of parts.mcp) servers.push({ name: m.name, ...(await startServer(m)) });
    const skills = parts.skills.length ? [`Skills:\n${parts.skills.map((k) => `- ${k.name}: ${k.description}`).join('\n')}`] : [];
    system = [system, ...parts.context, ...skills].filter(Boolean).join('\n\n');
  }

  /** One tool call: reported, decided by the rules (and the client), run, reported again. */
  async function runTool(use, client, t) {
    const up = (update) => client.notify('session/update', { sessionId, update });
    const name = use.name;
    const own = TOOLS[name];
    const app = !own && appTools.find((x) => `${APP_PREFIX}${x.name}` === name);
    const extra = !own && !app && EXTRA_TOOLS.includes(name);
    const loaded = !own && !app && !extra && servers.find((sv) => name.startsWith(`${sv.name}__`));
    const input = use.input ?? {};
    const file = typeof input.path === 'string' ? path.resolve(cwd, input.path) : typeof input.root === 'string' ? path.resolve(cwd, input.root) : null;
    const kind = own?.kind ?? 'other';
    const call = { toolCallId: use.id, title: name, kind, rawInput: input, ...(file ? { locations: [{ path: file }] } : {}) };
    await up({ sessionUpdate: 'tool_call', ...call, status: 'pending' });
    const fail = async (text, extra = {}) => {
      await up({ sessionUpdate: 'tool_call_update', toolCallId: use.id, status: 'failed', content: [{ type: 'content', content: { type: 'text', text } }] });
      return { text, is_error: true, ...extra };
    };
    const rule = ruleOf(s.rules, name);
    if ((!own && !app && !extra && !loaded) || rule === 'deny') return fail(NO_TOOL(name));
    if (rule === 'refuse') return fail(REFUSED(name));
    if (rule === 'ask' && !own?.fs) {
      const r = check('session/request_permission', z.zRequestPermissionResponse, await client.request('session/request_permission', {
        sessionId, toolCall: call,
        options: [{ optionId: 'once', name: 'Allow once', kind: 'allow_once' }, { optionId: 'always', name: 'Always allow', kind: 'allow_always' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }],
      }));
      if (r.outcome.outcome === 'cancelled') return fail(DECLINED, { rejected: true });
      if (r.outcome.optionId !== 'once') return fail(DECLINED, { rejected: true });
    }
    await up({ sessionUpdate: 'tool_call_update', toolCallId: use.id, status: 'in_progress' });
    let text;
    try {
      text = app ? await runMcp(relay, app.name, input, t)
        : loaded ? await runMcp(loaded, name.slice(loaded.name.length + 2), input, t)
          : extra ? EXTRA_TEXT : await runOwn(name, input, file, client, t);
    } catch (e) {
      return fail(String(e?.message ?? e));
    }
    await up({ sessionUpdate: 'tool_call_update', toolCallId: use.id, status: 'completed', content: [{ type: 'content', content: { type: 'text', text } }], rawOutput: { text } });
    return { text, is_error: false };
  }

  async function runMcp(server, tool, input, t) {
    const r = await server.call('tools/call', { name: tool, arguments: input }, t.abort.signal);
    if (r.error) throw new Error(r.error.message);
    const text = (r.result.content ?? []).map((c) => c.text ?? '').join('\n');
    if (r.result.isError) throw new Error(text);
    return text;
  }

  async function runOwn(name, input, file, client, t) {
    switch (name) {
      case 'read_file': {
        const r = check('fs/read_text_file', z.zReadTextFileResponse, await client.request('fs/read_text_file', { sessionId, path: file }));
        return r.content;
      }
      case 'write_file':
        check('fs/write_text_file', z.zWriteTextFileResponse, await client.request('fs/write_text_file', { sessionId, path: file, content: String(input.content) }));
        return `Wrote ${input.path}`;
      case 'edit_file': {
        const before = fs.readFileSync(file, 'utf8');
        if (!before.includes(input.old_text)) throw new Error(`the text to replace is not in ${input.path}`);
        fs.writeFileSync(file, before.replace(input.old_text, input.new_text));
        return `Edited ${input.path}`;
      }
      case 'run':
        return runCommand(String(input.command), t);
      case 'find': {
        const match = nameMatcher(String(input.pattern));
        const out = [];
        const walk = (d) => {
          for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            if (e.name === '.git') continue;
            const p = path.join(d, e.name);
            if (e.isDirectory()) walk(p);
            else if (match(e.name)) out.push(path.relative(cwd, p));
          }
        };
        walk(file ?? cwd);
        return out.join('\n') || 'No files found';
      }
      case 'list':
        return fs.readdirSync(file).join('\n');
      case 'fetch':
        return `KIT-FETCHED ${input.url}`;
      case 'ask': {
        const form = formOf(input.questions ?? []);
        const r = check('elicitation/create', z.zCreateElicitationResponse, await client.request('elicitation/create', { mode: 'form', sessionId, message: 'Questions from the agent', requestedSchema: form.schema }));
        if (r.action !== 'accept') throw new Error(`The user did not answer (${r.action})`);
        const said = (input.questions ?? []).map((q, i) => {
          const v = r.content?.[form.keys[i]];
          return `"${q.question}"="${Array.isArray(v) ? v.join(', ') : v}"`;
        });
        return `User has answered your questions: ${said.join(', ')}`;
      }
    }
    throw new Error(NO_TOOL(name));
  }

  function runCommand(command, t) {
    return new Promise((resolve, reject) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (out += d));
      const kill = () => spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
      const late = setTimeout(kill, LIMITS.COMMAND_MS);
      t.abort.signal.addEventListener('abort', kill, { once: true });
      child.on('close', (code) => {
        clearTimeout(late);
        t.abort.signal.removeEventListener('abort', kill);
        if (t.abort.signal.aborted) reject(new Error('aborted'));
        else resolve(`exit ${code}\n${out}`);
      });
    });
  }

  async function prompt({ params, client }) {
    const t = { abort: new AbortController() };
    turn = t;
    const up = (update) => client.notify('session/update', { sessionId, update });
    history.push({ role: 'user', content: params.prompt.map((b) => (b.type === 'text' ? b.text : '')).join('') });
    try {
      for (let step = 0; step < LIMITS.MAX_STEPS; step++) {
        if (t.abort.signal.aborted) return { stopReason: 'cancelled' };
        let res;
        // A 429 or a 5xx is asked again (LIMITS.RETRIES times, after what the service's retry-after asks); a 401 is ACP's
        // "authentication required"; any other failure, and the last retry's, a JSON-RPC error with the status.
        for (let attempt = 0; !res; attempt++) {
          try {
            res = await post(s.provider.base_url, s.provider.key, {
              model, max_tokens: LIMITS.MAX_TOKENS, ...(system ? { system } : {}), messages: history, tools: toolList(s.rules, appTools, servers),
              ...(effort !== DEFAULT_EFFORT ? { output_config: { effort } } : {}),
            }, t.abort.signal);
          } catch (e) {
            if (t.abort.signal.aborted) return { stopReason: 'cancelled' };
            if (e.status === 401) throw acp.RequestError.authRequired();
            if (!RETRY_STATUS(e.status) || attempt >= LIMITS.RETRIES) throw new acp.RequestError(-32603, String(e.message), { status: e.status });
            await sleep(e.retryAfter * 1000);
          }
        }
        const u = res.usage ?? {};
        const input = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        await up({ sessionUpdate: 'token_usage', model: res.model ?? model, usage: { totalTokens: input + (u.output_tokens ?? 0), inputTokens: input, outputTokens: u.output_tokens ?? 0, cachedReadTokens: u.cache_read_input_tokens ?? 0, cachedWriteTokens: u.cache_creation_input_tokens ?? 0 } });
        used = input + (u.output_tokens ?? 0);
        cost += used * LIMITS.PRICE_PER_TOKEN_USD;
        history.push({ role: 'assistant', content: res.content });
        for (const b of res.content.filter((x) => x.type === 'text')) {
          const half = Math.ceil(b.text.length / 2);
          await up({ sessionUpdate: 'agent_message_chunk', messageId: res.id, content: { type: 'text', text: b.text.slice(0, half) } });
          await up({ sessionUpdate: 'agent_message_chunk', messageId: res.id, content: { type: 'text', text: b.text.slice(half) } });
        }
        await up({ sessionUpdate: 'usage_update', used, size: LIMITS.CONTEXT_SIZE, cost: { amount: Number(cost.toFixed(10)), currency: 'USD' } });
        if (res.stop_reason === 'max_tokens') return { stopReason: 'max_tokens' };
        if (res.stop_reason === 'refusal') return { stopReason: 'refusal' };
        const uses = res.content.filter((x) => x.type === 'tool_use');
        if (!uses.length) return { stopReason: 'end_turn' };
        const results = [];
        let rejected = false;
        for (const use of uses) {
          const r = t.abort.signal.aborted ? { text: 'aborted', is_error: true } : await runTool(use, client, t);
          results.push({ type: 'tool_result', tool_use_id: use.id, content: r.text, is_error: r.is_error });
          rejected ||= !!r.rejected;
        }
        history.push({ role: 'user', content: results });
        // A call the client rejected ends the prompt, as OpenCode does (E10); so does an interrupt.
        if (rejected || t.abort.signal.aborted) return { stopReason: 'cancelled' };
      }
      return { stopReason: 'max_turn_requests' };
    } finally {
      turn = null;
    }
  }

  const app = acp.agent({ name: AGENT_INFO.name })
    .onRequest('initialize', ({ params }) => {
      check('initialize', z.zInitializeRequest, params);
      return { protocolVersion: PROTOCOL_VERSION, agentInfo: AGENT_INFO, authMethods: [], agentCapabilities: { loadSession: false, auth: { status: {} }, sessionCapabilities: { systemPrompt: {} } } };
    })
    .onRequest('auth/status', () => ({ state: s.provider ? 'authenticated' : 'unauthenticated' }))
    .onRequest('session/new', async ({ params }) => {
      check('session/new', z.zNewSessionRequest, params);
      if (!s.provider) throw acp.RequestError.authRequired();
      cwd = params.cwd;
      system = (params.systemPrompt?.content ?? []).map((b) => b.text ?? '').join('\n');
      const server = (params.mcpServers ?? []).find((x) => x.name === 'ade');
      if (server) {
        relay = await startServer(server);
        appTools = relay.tools;
      }
      await loadParts();
      sessionId = `fake-${Date.now()}`;
      history = [];
      return { sessionId, configOptions: options() };
    })
    .onRequest('session/set_config_option', ({ params }) => {
      check('session/set_config_option', z.zSetSessionConfigOptionRequest, params);
      if (params.configId === 'model') model = params.value;
      else if (params.configId === 'effort') effort = params.value;
      else throw new acp.RequestError(-32602, `no option ${params.configId}`);
      return { configOptions: options() };
    })
    .onRequest('session/prompt', prompt)
    .onNotification('session/cancel', () => turn?.abort.abort());
  const conn = app.connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
  await conn.closed;
  relay?.child.kill();
  servers.forEach((sv) => sv.child.kill());
  await sleep(10);
  process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    process.stderr.write(String(e?.stack ?? e) + '\n');
    process.exit(9);
  });
}
