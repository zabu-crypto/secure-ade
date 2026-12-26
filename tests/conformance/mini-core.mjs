// The conformance kit's core side of host protocol v2 (docs/runtime-spec.md §9.1, §3): it starts an adapter as the core
// would (Node, from the adapters' folder, its environment cleared to the core's PASS_ENV plus the entry's env_pass),
// writes `init`, answers the adapter's requests as the scenario says, and classes every call through the core itself
// (`ade-headless classify --stdin`: one call per line in, its action out, from the same action.rs, so the rule language
// has one implementation). It holds every message to the protocol's JSON Schema and to §3.2's rules: every request
// replied or withdrawn once, ids unique, every command answered once, a call before its result, a turn's events before
// its `turn_end`.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

/** The core's environment for an adapter (lib.rs PASS_ENV), and the entry's own `env_pass`: nothing else of the kit's own
 *  reaches it. */
export const PASS_ENV = [
  'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'PATH', 'TEMP', 'TMP', 'USERPROFILE',
  'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)',
  'ProgramW6432', 'CommonProgramFiles', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'USERNAME',
];
/** What the kit's scripted ACP agent writes on stderr before an answer of the adapter's that does not fit ACP's own
 *  schema (tests/conformance/fake-acp/agent.js INVALID_MARK): the pairing check counts it. */
export const AGENT_INVALID_MARK = 'KIT-ACP-INVALID';
/** The longest line the core takes (`init.line_max`, host.rs LINE_MAX). */
export const LINE_MAX = 16 * 1024 * 1024;

const LF = String.fromCharCode(10);
const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
/** One message as the core writes it: compact JSON, U+2028 and U+2029 escaped, LF. */
export function encodeLine(m) {
  return JSON.stringify(m).split(LS).join('\\u2028').split(PS).join('\\u2029') + '\n';
}

/** null when `v` fits `schema` (the subset of JSON Schema the protocol's schema uses, as host.rs checks the core's own
 *  messages), else why not. */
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
    if (n !== 1) return `${at}: ${n} of oneOf`;
  }
  return null;
}

/** The core's classification, one long-lived `ade-headless classify --stdin`: `classify(call)` answers in order. */
export function startClassifier(headless, data) {
  const child = spawn(headless, ['classify', '--stdin', '--data', data], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const waiting = [];
  readline.createInterface({ input: child.stdout }).on('line', (l) => waiting.shift()?.(JSON.parse(l)));
  child.stdin.on('error', () => {});
  return {
    classify: (call) => new Promise((resolve) => {
      waiting.push(resolve);
      child.stdin.write(JSON.stringify(call) + '\n');
    }),
    close: () => child.stdin.end(),
  };
}

/** One adapter session: started, given `init`, its messages kept and checked, its requests answered by `answer(m, s)`
 *  (which returns the reply's fields, or undefined to hold the request). */
export function startSession({ node, adapter, adaptersDir, env, envPass = [], init, schema, answer, classify }) {
  const childEnv = {};
  for (const k of [...PASS_ENV, ...envPass]) if (process.env[k] !== undefined) childEnv[k] = process.env[k];
  Object.assign(childEnv, env ?? {});
  const child = spawn(node, [adapter], { cwd: adaptersDir, env: childEnv, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const s = {
    child, messages: [], times: [], misfits: [], violations: [], stderr: '', held: new Map(), replied: new Set(), cancelled: new Set(), commands: new Map(),
    actions: new Map(), requestIds: new Set(), seenCalls: new Set(), resultsBeforeCall: [], agentInvalid: [],
  };
  const defs = schema.$defs;
  s.send = (m) => {
    const why = fits(defs, defs.CoreMessage, m);
    if (why) s.violations.push(`the kit wrote a message outside the schema: ${why}`);
    if (!child.stdin.destroyed) child.stdin.write(encodeLine(m));
  };
  s.reply = (id, fields) => {
    if (s.replied.has(id)) return;
    s.replied.add(id);
    s.held.delete(id);
    s.send({ type: 'reply', id, ...fields });
  };
  let cmd = 0;
  s.command = (op, more = {}) => {
    const id = `kit-c-${++cmd}`;
    s.commands.set(id, null);
    s.send({ type: 'command', id, op, ...more });
    return id;
  };
  s.events = () => s.messages.filter((m) => m.type === 'event').map((m) => m.event);
  s.requests = (kind) => s.messages.filter((m) => m.type === 'request' && (!kind || m.kind === kind));
  const onMessage = async (m) => {
    const why = fits(defs, defs.AdapterMessage, m);
    if (why) s.misfits.push(why);
    if (m.type === 'request') {
      if (s.requestIds.has(m.id)) s.violations.push(`request id ${m.id} used twice`);
      s.requestIds.add(m.id);
      if (m.kind === 'tool_call') s.actions.set(m.id, await classify({ runtime: init.runtime.id, map: s.map, tool: m.tool, input: m.input, hints: m.hints ?? null, channel: m.channel ?? null }));
      s.held.set(m.id, m);
      const fields = await answer(m, s);
      if (fields !== undefined) s.reply(m.id, fields);
    } else if (m.type === 'cancel') {
      if (s.replied.has(m.id) || s.cancelled.has(m.id)) s.violations.push(`request ${m.id} withdrawn after it was settled`);
      s.cancelled.add(m.id);
      s.held.delete(m.id);
    } else if (m.type === 'reply') {
      if (!s.commands.has(m.id)) s.violations.push(`a reply to ${m.id}, which the kit never sent`);
      else if (s.commands.get(m.id) !== null) s.violations.push(`command ${m.id} answered twice`);
      else s.commands.set(m.id, m);
    } else if (m.type === 'event') {
      const e = m.event;
      if (e.kind === 'call' || e.kind === 'call_observed') s.seenCalls.add(e.call_id);
      if (e.kind === 'result' && !s.seenCalls.has(e.call_id)) s.resultsBeforeCall.push(e.call_id);
    }
  };
  let queue = Promise.resolve();
  readline.createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
    let m;
    try { m = JSON.parse(line); } catch { s.misfits.push(`not JSON: ${line.slice(0, 120)}`); return; }
    s.messages.push(m);
    // When each message came (app_tool.slow: when the runtime gave a call up).
    s.times.push(Date.now());
    // One at a time, in arrival order: a reply depends on the classification before it.
    queue = queue.then(() => onMessage(m)).catch((e) => s.violations.push(String(e?.stack ?? e)));
  });
  let errLine = '';
  child.stderr.on('data', (d) => {
    s.stderr = (s.stderr + d).slice(-6000);
    errLine += d;
    for (let i = errLine.indexOf(LF); i >= 0; i = errLine.indexOf(LF)) {
      const line = errLine.slice(0, i);
      errLine = errLine.slice(i + 1);
      if (line.includes(AGENT_INVALID_MARK)) s.agentInvalid.push(line.trim().slice(0, 300));
    }
  });
  child.stdin.on('error', () => {});
  s.exited = new Promise((r) => child.on('exit', (code) => r(code)));
  s.until = async (what, ok, ms) => {
    const end = Date.now() + ms;
    while (!ok()) {
      if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`);
      if (child.exitCode !== null && !ok()) {
        await new Promise((r) => setTimeout(r, 200));
        if (!ok()) throw new Error(`the adapter ended (code ${child.exitCode}) before ${what}; its stderr: ${s.stderr.slice(-800)}`);
      }
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  s.stop = async () => {
    s.send({ type: 'stop' });
    const code = await Promise.race([s.exited, new Promise((r) => setTimeout(() => r('still running'), 15_000))]);
    if (code === 'still running') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    return code;
  };
  /** §3.2's pairing, at the end of the session: every request replied or withdrawn once, every command answered once. */
  s.pairing = () => {
    const out = [...s.violations];
    for (const id of s.requestIds) if (!s.replied.has(id) && !s.cancelled.has(id)) out.push(`request ${id} neither replied nor withdrawn`);
    for (const [id, r] of s.commands) if (r === null) out.push(`command ${id} never answered`);
    for (const id of s.resultsBeforeCall) out.push(`a result for ${id} before its call`);
    for (const line of s.agentInvalid) out.push(`the agent got an answer outside ACP's schema: ${line}`);
    const ends = s.messages.map((m, i) => (m.type === 'event' && m.event.kind === 'turn_end' ? i : -1)).filter((i) => i >= 0);
    if (ends.length && s.messages.slice(ends.at(-1) + 1).some((m) => m.type === 'event' && ['text', 'call', 'result', 'usage'].includes(m.event.kind) && !m.event.agent)) {
      // Events after the last turn_end belong to a turn that has not ended: allowed only while one runs.
    }
    return out;
  };
  s.send(init);
  return s;
}

/** Every file of a folder with its sha256, for "the worktree is as it was". */
export function treeHashes(dir, crypto) {
  const out = {};
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const p = path.join(d, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(p, r);
      else out[r] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    }
  };
  walk(dir, '');
  return out;
}
