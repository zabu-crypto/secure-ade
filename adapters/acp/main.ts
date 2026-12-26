// Secure ADE's generic ACP adapter: runs one task, or the doctor's probe, on the user's own ACP v1 agent (OpenCode,
// Gemini CLI, codex-acp, Goose, any agent of the ACP registry), and speaks host protocol v2 with the core
// (docs/host-protocol-v2.md; docs/runtime-spec.md §5.3). MR.8's adapter (built ahead in a side folder, moved in by MR.8), on
// @agentclientprotocol/sdk 2.16.1 (its `unstable` entry, for the draft `token_usage`; never its MCP entries).
//
// The agent is data: the core sends the entry's launch (init.runtime.launch: its `launch` and `ask_all`, placeholders
// filled) and its `models`, `controls` and `config` sections (init.runtime.mapping). From them this adapter
// - injects the agent's configuration (options.ts `injected`): the rule that makes it ask before its tools run, the
//   gateway as its model provider with the task's token in a variable, the refusals that switch off the classes the
//   core restricts, the relay as its MCP server, the core's system text as a file;
// - maps the session's config options to the core's model and controls (§4.4);
// - and nothing else names an agent.
//
// The gate (§2.3, D7, D8): the agent's permission requests become `tool_call {phase: "ask", can_wait: true}` and the
// core's verdict goes back as the one-call option (`allow_once`, `reject_once`); its `fs` calls become
// `tool_call {channel, phase: "pre"}` and the adapter reads or writes the file itself once allowed. A call that ran
// without a request is reported `call_observed`. The client serves no terminal: agents run their commands
// themselves (W18, W25). When the agent ends a prompt at a call the core refused (OpenCode does, E10), the same turn
// goes on with the core's words (client.ts `denialText`), as other runtimes give a refusal back to the model.
//
// The app's tools reach the agent through the relay (adapters/mcp-relay/main.ts), a stdio MCP server the agent
// starts; it talks to this adapter over a named pipe opened before `session/new`, and only after sending the key this
// adapter gave it.
//
// ACP side: JSON-RPC 2.0 over the agent's stdin and stdout (the SDK's NDJSON stream, LF-framed). core side (v2,
// ../shared/): init, then user_message, command, reply, stop; ready, event, request, cancel, reply, fatal.

import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  client, ndJsonStream, RequestError,
  type ClientCapabilities, type ClientContext, type ClientConnection, type CreateElicitationRequest, type CreateElicitationResponse, type ElicitationSchema,
  type Implementation, type McpServer,
  type ReadTextFileRequest, type RequestPermissionRequest, type RequestPermissionResponse, type SessionConfigOption,
  type SessionNotification, type WriteTextFileRequest,
} from '@agentclientprotocol/sdk/unstable';
import { encodeLine, lineSplitter, readLines } from '../shared/framing.ts';
import type { AgentEvent, Answer, AppTool, Command, Effort, Init, Ready, Tokens } from '../shared/protocol.ts';
import { COMMAND_UNKNOWN, HOST, PROTOCOL } from '../shared/protocol.ts';
import { Peer } from '../shared/requests.ts';
import { ENV as RELAY_ENV, INVALID_PARAMS } from '../mcp-relay/main.ts';
import {
  ASK_USER, Ledger, callFields, denialText, formContent, formQuestions, NO_ONCE, permissionAnswer, questionResult, questionViews,
  sliceLines, tokensOf, turnReason, type ToolQuestion,
} from './client.ts';
import {
  controlSetting, effortLevels, injected, modelChoice, modelOf, modelOption, modelValue, restrictionPlan, sessionModels,
  type Mapping, type Mode, type Recipe, type Relay, type Setting,
} from './options.ts';

/** The ACP version this adapter speaks (§12.5 item 8: ACP v1 only). */
export const ACP_VERSION = 1;
export const CLIENT_INFO: Implementation = { name: 'secure-ade', version: '0.1.0' };
/** What the client offers the agent (§5.3 "Handshake"): `fs` (never `terminal`), terminal sign-in, forms, and the
 *  session updates it reads (notices, compactions, the draft per-call token usage). */
export const CLIENT_CAPABILITIES: ClientCapabilities = {
  fs: { readTextFile: true, writeTextFile: true },
  auth: { terminal: true },
  elicitation: { form: {} },
  session: { notices: {}, compaction: {}, tokenUsage: {} },
};
/** The relay: the program the agent starts, and the name the agent knows the app's tools by (its MCP server). */
export const RELAY = fileURLToPath(new URL('../mcp-relay/main.ts', import.meta.url));
export const APP_SERVER = 'ade';
/** The relay's pipe: `\\.\pipe\ade-<task>-<random>` (§5.3); the task's id with only these characters. */
export const PIPE_PREFIX = '\\\\.\\pipe\\ade-';
export const PIPE_ID_CHARS = /[^A-Za-z0-9_-]/g;
/** Bytes of the relay's key, and of the pipe's random part. */
export const KEY_BYTES = 24;
export const PIPE_RANDOM_BYTES = 8;
/** ACP's error code for "authentication required" (the SDK's `RequestError.authRequired`). */
export const AUTH_REQUIRED = -32000;
/** The error an `fs` call the core refused gets: the core's words, as JSON-RPC's internal error. */
export const FS_REFUSED = -32603;
/** `auth/status` states that mean the user must sign in first; `unknown` and any state ACP adds say nothing. */
export const SIGNED_OUT = ['unauthenticated'] as const;
export const SIGNED_IN = ['authenticated', 'not_required'] as const;
/** The adapter's own files in the task's state folder. */
export const STATE_FILES = { folder: 'secure-ade', system: 'system-append.md' } as const;
/** Model text: the core's system text where the agent takes none (§5.3 step 3, §6): it leads the first prompt between
 *  lines of ours, so the prompt starts with a line the adapter writes (§3.4). */
export const SYSTEM_HEAD = '[Secure ADE: instructions for this task]';
export const SYSTEM_TAIL = '[End of the instructions. The user\'s message follows.]';
/** The variables the agent inherits from the adapter (the core already cleared the adapter's own to its list, F1):
 *  system basics only, as the other adapters pass them. */
export const PASS_ENV = [
  'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'PATH', 'TEMP', 'TMP', 'USERPROFILE',
  'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)',
  'ProgramW6432', 'CommonProgramFiles', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'USERNAME',
] as const;
/** Characters of a failed command's error text, and of the agent's last words kept for a `fatal`. */
export const ERROR_CHARS = 300;
export const STDERR_CHARS = 4000;
/** How long an app tool's call may wait for the core before the model is told it was given up; a slow tool (run_check)
 *  and a question wait as long as the core takes. */
export const APP_TOOL_WAIT_MS = 10 * 60 * 1000;
/** How long the agent may take to end after its input closes before the adapter ends it. */
export const EXIT_WAIT_MS = 15_000;
/** What stands in the agent's words, and in the adapter's log, for the task's token. */
export const TOKEN_MARK = '[task-token]';
/** Model text: a request given up, a task that is ending, a refusal the core gave no words for. */
export const ABORTED = 'Aborted';
export const STOPPED = 'Task stopped';
export const NO_REASON = 'Secure ADE did not allow this call.';

// ----------------------------------------------------------------------------- pure parts (the tests read them)

/** The agent's environment: system basics (in own-login mode, everything the core passed the adapter: its own list and
 *  the entry's `env_pass`, where the user moved the agent's own folders, D23; in gateway mode none of that loads), the
 *  core's egress proxy, the core's settings for the processes the agent starts (its git settings), the entry's launch
 *  variables, then the recipe's (the mode's variables, the token's variable, the injected configuration). */
export function agentEnv(init: Init, recipeEnv: Record<string, string>, from: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of init.auth.mode === 'own_login' ? Object.keys(from) : PASS_ENV) {
    const v = from[k];
    if (v !== undefined) env[k] = v;
  }
  const noProxy = init.proxy.no_proxy.join(',');
  Object.assign(env, {
    HTTPS_PROXY: init.proxy.url, HTTP_PROXY: init.proxy.url, https_proxy: init.proxy.url, http_proxy: init.proxy.url,
    NO_PROXY: noProxy, no_proxy: noProxy, GIT_TERMINAL_PROMPT: '0',
  });
  return Object.assign(env, init.env, init.runtime.launch.env, recipeEnv);
}

/** How the agent starts (§5.3): the program detection found (with its runner for an npm package's entry, never a
 *  `.cmd`, W25) and the entry's arguments, in the work tree. */
export function agentLaunch(init: Init): { command: string; args: string[]; cwd: string } {
  const args = [init.runtime.exe, ...init.runtime.launch.args];
  return init.runtime.runner ? { command: init.runtime.runner, args, cwd: init.cwd } : { command: args[0], args: args.slice(1), cwd: init.cwd };
}

/** The relay as `session/new` names it (an ACP stdio MCP server), when the recipe does not name it itself. */
export function relayServer(r: Relay): McpServer {
  return { name: r.name, command: r.command, args: r.args, env: Object.entries(r.env).map(([name, value]) => ({ name, value })) };
}

/** The app's tools as the relay lists them (MCP `tools/list`). */
export function relayTools(tools: readonly AppTool[]): object[] {
  return tools.map((t) => ({ name: t.id, description: t.description, inputSchema: t.input_schema }));
}

/** The first prompt's text: the core's system text first when the agent takes it no other way. */
export function firstPrompt(text: string, system: string | null): string {
  return system === null ? text : `${SYSTEM_HEAD}\n${system}\n${SYSTEM_TAIL}\n\n${text}`;
}

/** The capabilities a session reports (§2.2: only narrowing): the classes switched off or contained, no model switch
 *  without a model option, the effort levels the session offers, and whether the system text is native. */
export function sessionCaps(levels: Record<string, string>, m: Mapping, options: readonly SessionConfigOption[], mode: Mode, systemNative: boolean): object {
  return {
    ...(Object.keys(levels).length ? { gate: { coverage: levels } } : {}),
    ...(modelOption(m, mode, options) ? {} : { model_switch: 'none' }),
    ...(m.controls?.effort ? { effort: { levels: effortLevels(m.controls, options) } } : {}),
    system_append: systemNative ? 'native' : 'first_message',
  };
}

/** Decimal places of a cost the adapter works out itself (a prompt's growth of the agent's running cost). */
export const COST_PLACES = 10;

/** A prompt's cost, for an agent that reports its usage per prompt (§3.5 `usage.cost`, an estimate as ACP's
 *  `usage_update.cost` is): the growth of the session's running cost the agent reported during the prompt, in its
 *  currency. None when it reported none, or changed its currency. */
export function promptCost(before: { amount: number; currency: string } | null, now: { amount: number; currency: string } | null): { amount: number; currency: string; estimate: true } | undefined {
  if (!now || (before && before.currency !== now.currency)) return undefined;
  const grown = Math.max(0, now.amount - (before?.amount ?? 0));
  return { amount: Number(grown.toFixed(COST_PLACES)), currency: now.currency, estimate: true };
}

/** Two token counts in v2's units added up (a turn of several prompts). */
export function addTokens(a: Tokens | null, b: Tokens): Tokens {
  if (!a) return b;
  const sum = (k: keyof Tokens) => (a[k] ?? 0) + (b[k] ?? 0);
  const opt = (k: 'cache_read' | 'cache_write' | 'cache_write_1h' | 'reasoning') => (a[k] !== undefined || b[k] !== undefined ? { [k]: sum(k) } : {});
  return { input: sum('input'), output: sum('output'), ...opt('cache_read'), ...opt('cache_write'), ...opt('cache_write_1h'), ...opt('reasoning') };
}

/** The task's secrets that the agent's words and the adapter's log never show: the gateway's key, and the proxy's
 *  password, which is the task's token in both modes. */
export function secrets(init: Init): string[] {
  const proxy = new URL(init.proxy.url).password;
  return [...new Set([...(init.auth.mode === 'gateway' ? [init.auth.token] : []), ...(proxy ? [proxy] : [])])];
}

/** Why the adapter cannot run `init`, or null: a restriction the recipe cannot apply (§2.3: said instead of `ready`),
 *  or gateway mode for an entry without a gateway recipe. */
export function refusal(init: Init, recipe: Recipe | undefined, failed: readonly string[]): { code: string; message: string } | null {
  if (failed.length) return { code: HOST.restrictionFailed, message: `this agent cannot switch off ${failed.join(', ')}` };
  if (init.auth.mode === 'gateway' && !recipe?.modes?.gateway) return { code: HOST.badConfig, message: `${init.runtime.id} has no gateway recipe` };
  return null;
}

// ----------------------------------------------------------------------------- the process

const out = (msg: object) => process.stdout.write(encodeLine(msg));
const emit = (event: AgentEvent) => out({ type: 'event', event });
const peer = new Peer(out, ERROR_CHARS);

let init: Init | null = null;
let mapping: Mapping = {};
let mode: Mode = 'gateway';
let child: ChildProcess | null = null;
let conn: ClientConnection | null = null;
let agent: ClientContext | null = null;
let relayListener: net.Server | null = null;
let agentWords = '';
let hidden: string[] = [];
let sessionId = '';
let options: SessionConfigOption[] = [];
let ledger = new Ledger(true);
/** The core's model id the session runs on, and the controls as the core last set them. */
let modelNow = '';
let effortNow: Effort | null = null;
let thinkingNow: 'adaptive' | 'off' = 'adaptive';
let fastNow = false;
let lastContext: object | null = null;
/** The session's running cost as the agent last said it (`usage_update.cost`): a prompt's own usage carries its growth
 *  (`promptCost`), so a meter on the agent's own dollars counts each prompt (§7.3). */
let costSeen: { amount: number; currency: string } | null = null;
/** No request reaches the core any more (the task is ending): what the agent asks is answered here. */
let closed = false;
/** The agent's end is expected (a stop, the core's input closed, a probe done). */
let ending = false;
/** The turn under way: its message, start, the core's refusals the agent may end a prompt at, its tokens. And the
 *  requests of the turn: an interrupt withdraws them. */
type Turn = { id: string; started: number; interrupted: boolean; denials: { tool: string; message: string }[]; tokens: Tokens | null; done: Promise<void> };
let turn: Turn | null = null;
let requests = new AbortController();
const held: { id: string; text: string }[] = [];
let interrupting: Promise<object> | null = null;
let systemInPrompt: string | null = null;
/** The session's first prompt went out: a control the agent takes only before it is fixed from then on. */
let prompted = false;
let markStarted: () => void = () => {};
const started = new Promise<void>((r) => (markStarted = r));

const scrub = (s: string) => hidden.reduce((t, x) => t.replaceAll(x, TOKEN_MARK), s);
const recipe = (): Recipe | undefined => mapping.config;
const inputWithCache = (r: Recipe | undefined) => r?.usage?.input !== 'without_cache';

/** What the agent asks while the task ends, answered here: a refusal, no app answer, no question. */
const endingAnswer = (kind: string): Record<string, unknown> =>
  kind === 'tool_call' ? { verdict: 'deny', message: STOPPED } : kind === 'question' ? { declined: STOPPED } : { ok: false, text: STOPPED };

function finish() {
  closed = true;
  peer.settleAll(endingAnswer);
}

function exit(code: number): never {
  relayListener?.close();
  process.exit(code);
}

function fatal(code: string, message: string): never {
  out({ type: 'fatal', code, message: scrub(message) });
  ending = true;
  child?.kill();
  exit(1);
}

/** The agent's end: closes its input and waits for it, then ends it. */
async function endAgent(): Promise<void> {
  ending = true;
  const c = child;
  if (!c || c.exitCode !== null) return;
  const gone = new Promise<void>((r) => c.once('exit', () => r()));
  c.stdin?.end();
  const late = setTimeout(() => c.kill(), EXIT_WAIT_MS);
  await gone;
  clearTimeout(late);
}

/** An event with the model the core knows: a context's model is the session's, a usage's the core's name for it. */
function withModel(e: AgentEvent): AgentEvent {
  if (e.kind === 'context') {
    const c = { ...e, model: modelNow };
    lastContext = { used: c.used, size: c.size, ...(c.percent !== undefined ? { percent: c.percent } : {}), model: modelNow };
    return c;
  }
  if (e.kind === 'usage') return { ...e, model: e.model ? modelOf(mapping.models, mode, e.model) : modelNow };
  return e;
}

/** The session's options changed: a model the core did not set is a later turn on another model (`model`). */
function onOptions(next: SessionConfigOption[]) {
  options = next;
  const o = modelOption(mapping, mode, next);
  if (o?.type !== 'select') return;
  const model = modelOf(mapping.models, mode, o.currentValue);
  if (model !== modelNow) {
    modelNow = model;
    emit({ kind: 'model', model });
  }
}

function onUpdate(n: SessionNotification) {
  // Only the task's session: a sub-agent's session would need `subagents`, which the client does not offer.
  if (n.sessionId !== sessionId) return;
  if (n.update.sessionUpdate === 'config_option_update') return onOptions(n.update.configOptions);
  if (n.update.sessionUpdate === 'usage_update' && n.update.cost) costSeen = { amount: n.update.cost.amount, currency: n.update.cost.currency };
  for (const e of ledger.update(n.update)) emit(withModel(e));
}

/** The agent asks before a call (§5.3): its `call` goes out, then `tool_call` at phase "ask"; the core's verdict is
 *  the one-call option. An interrupt, or the agent giving the request up, withdraws it (`cancel`) and answers the
 *  agent `cancelled` (ACP's rule after `session/cancel`). A refusal is kept for the turn (`denialText`). */
async function onPermission(p: RequestPermissionRequest, signal: AbortSignal): Promise<RequestPermissionResponse> {
  const { call, events } = ledger.gate(p.toolCall);
  events.forEach(emit);
  const f = callFields(call);
  if (closed) return permissionAnswer(p.options, 'deny').response;
  const cfg = init as Init;
  const r = await peer.request('tool_call', { ...f, phase: 'ask', can_wait: true, cwd: cfg.cwd }, { signal: AbortSignal.any([signal, requests.signal]), onAbort: () => ({ verdict: null }) });
  if (r.verdict === null) return { outcome: { outcome: 'cancelled' } };
  const a = permissionAnswer(p.options, r.verdict);
  if (r.verdict !== 'allow' || a.declined) turn?.denials.push({ tool: f.tool, message: a.declined ? NO_ONCE : typeof r.message === 'string' ? r.message : NO_REASON });
  return a.response;
}

/** An `fs` call (§5.3, C.3's channel rules): `tool_call {channel, phase: "pre"}` with ACP's own fields as the input;
 *  allowed, the adapter does it; refused, the agent gets the core's words as the call's error. */
async function gateFs(channel: 'fs/read_text_file' | 'fs/write_text_file', file: string, input: object, signal: AbortSignal): Promise<void> {
  const { call_id, events } = ledger.fsCall(file);
  events.forEach(emit);
  if (closed) throw new RequestError(FS_REFUSED, STOPPED);
  const cfg = init as Init;
  const r = await peer.request('tool_call', { call_id, tool: channel, input, channel, phase: 'pre', can_wait: true, cwd: cfg.cwd }, {
    signal: AbortSignal.any([signal, requests.signal]), onAbort: () => ({ verdict: 'deny', message: ABORTED }),
  });
  if (r.verdict !== 'allow') throw new RequestError(FS_REFUSED, typeof r.message === 'string' ? r.message : NO_REASON);
}

async function onRead(p: ReadTextFileRequest, signal: AbortSignal) {
  await gateFs('fs/read_text_file', p.path, { sessionId: p.sessionId, path: p.path, ...(p.line != null ? { line: p.line } : {}), ...(p.limit != null ? { limit: p.limit } : {}) }, signal);
  return { content: sliceLines(fs.readFileSync(p.path, 'utf8'), p.line, p.limit) };
}

async function onWrite(p: WriteTextFileRequest, signal: AbortSignal) {
  await gateFs('fs/write_text_file', p.path, { sessionId: p.sessionId, path: p.path, content: p.content }, signal);
  fs.mkdirSync(path.dirname(p.path), { recursive: true });
  fs.writeFileSync(p.path, p.content);
  return {};
}

/** A form (§5.3): its fields of choices as the card's questions (`question {source: "elicitation"}`); the answer as
 *  the form's content. A form the card cannot show, or one nobody may answer, is declined; an interrupt cancels it. */
async function onElicit(p: CreateElicitationRequest, signal: AbortSignal): Promise<CreateElicitationResponse> {
  const schema = p.mode === 'form' ? (p as { requestedSchema?: ElicitationSchema }).requestedSchema : undefined;
  const form = schema ? formQuestions(p.message, schema) : null;
  if (!form || closed) return { action: 'decline' };
  const r = await peer.request('question', { source: 'elicitation', questions: form.questions }, { signal: AbortSignal.any([signal, requests.signal]), onAbort: () => ({ cancelled: true }) });
  if (r.cancelled) return { action: 'cancel' };
  const content = r.answer ? formContent(form.fields, schema?.required ?? [], r.answer as Answer) : null;
  return content ? { action: 'accept', content } : { action: 'decline' };
}

/** One request of the relay's (MCP over the pipe): the app's tools; a call is `app_tool` to the core, or `question`
 *  for the question tool. `calls` holds the relay connection's calls under way, which the agent may give up. */
async function relayRequest(m: { id?: string | number; method?: string; params?: Record<string, unknown> }, calls: Map<unknown, AbortController>): Promise<object | null> {
  const cfg = init as Init;
  if (m.method === 'notifications/cancelled') {
    calls.get(m.params?.requestId)?.abort();
    return null;
  }
  if (m.method === 'tools/list') return { id: m.id, result: { tools: relayTools(cfg.app_tools) } };
  const name = String(m.params?.name ?? '');
  const tool = cfg.app_tools.find((t) => t.id === name);
  if (!tool) return { id: m.id, error: { code: INVALID_PARAMS, message: `Secure ADE has no tool ${name}` } };
  const input = (m.params?.arguments ?? {}) as Record<string, unknown>;
  const text = (t: { ok: boolean; text: string }) => ({ id: m.id, result: { content: [{ type: 'text', text: t.text }], isError: !t.ok } });
  if (closed) return text({ ok: false, text: STOPPED });
  // The agent's call of this tool reached the core through the relay: it goes out as `call`, never as one that ran
  // unasked (R2).
  ledger.relayed(name, input).forEach(emit);
  const gaveUp = new AbortController();
  calls.set(m.id, gaveUp);
  const signal = AbortSignal.any([gaveUp.signal, requests.signal]);
  try {
    if (name === ASK_USER) {
      // A question waits for a person, as long as the core keeps it open (§3.6).
      const questions = questionViews(input.questions as ToolQuestion[]);
      return text(questionResult(questions, await peer.request('question', { source: 'tool', questions }, { signal, onAbort: () => ({ declined: ABORTED }) })));
    }
    const late = () => ({ ok: false, text: `Secure ADE did not answer this ${name} call within ${Math.round(APP_TOOL_WAIT_MS / 60000)} minutes, so it was given up. Try again later or continue without it.` });
    const r = await peer.request('app_tool', { tool_id: name, input }, { signal, onAbort: () => ({ ok: false, text: ABORTED }), ...(tool.slow ? {} : { waitMs: APP_TOOL_WAIT_MS, onTimeout: late }) });
    return text({ ok: r.ok === true, text: String(r.text ?? '') });
  } finally {
    calls.delete(m.id);
  }
}

/** The relay's pipe (§5.3): a client is served only after its first line carries the key. */
function startRelay(cfg: Init): Promise<Relay> {
  const key = randomBytes(KEY_BYTES).toString('hex');
  const pipe = `${PIPE_PREFIX}${cfg.task.id.replace(PIPE_ID_CHARS, '_')}-${randomBytes(PIPE_RANDOM_BYTES).toString('hex')}`;
  const want = Buffer.from(key);
  const server = net.createServer((sock) => {
    let trusted = false;
    const calls = new Map<unknown, AbortController>();
    const lines = lineSplitter((line) => {
      let m: { key?: unknown; id?: string | number; method?: string; params?: Record<string, unknown> };
      try {
        m = JSON.parse(line);
      } catch {
        sock.destroy();
        return;
      }
      if (!trusted) {
        const got = Buffer.from(String(m.key ?? ''));
        trusted = got.length === want.length && timingSafeEqual(got, want);
        if (!trusted) sock.destroy();
        return;
      }
      void relayRequest(m, calls).then(
        (reply) => reply && !sock.destroyed && sock.write(encodeLine(reply)),
        (e) => !sock.destroyed && sock.write(encodeLine({ id: m.id, error: { code: INVALID_PARAMS, message: String((e as Error).message) } })),
      );
    });
    sock.setEncoding('utf8');
    sock.on('data', (d: string) => lines.push(d));
    sock.on('error', () => {});
    // The agent stopped its server: what it still waited for is given up.
    sock.on('close', () => calls.forEach((c) => c.abort()));
  });
  relayListener = server;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(pipe, () => resolve({ name: APP_SERVER, command: process.execPath, args: [RELAY], env: { [RELAY_ENV.pipe]: pipe, [RELAY_ENV.key]: key } }));
  });
}

/** One setting of a config option; the agent answers with the session's options, which then stand. */
async function setOption(s: Setting): Promise<void> {
  const r = await (agent as ClientContext).request('session/set_config_option', { sessionId, configId: s.configId, value: s.value });
  onOptions(r.configOptions);
}

/** One message to the agent as a v2 turn: one `session/prompt`, and more when the agent ended a prompt at the core's
 *  refusals (the turn goes on with the core's words). The turn ends with the last prompt. */
async function runTurn(id: string, text: string): Promise<void> {
  let release: () => void = () => {};
  const t: Turn = { id, started: Date.now(), interrupted: false, denials: [], tokens: null, done: new Promise<void>((r) => (release = r)) };
  turn = t;
  let blocks = systemInPrompt === null ? text : firstPrompt(text, systemInPrompt);
  systemInPrompt = null;
  prompted = true;
  let end: AgentEvent;
  for (;;) {
    ledger.tokenUsages = 0;
    const costBefore = costSeen;
    let res: { stopReason: string; usage?: Parameters<typeof tokensOf>[0] | null };
    try {
      res = await (agent as ClientContext).request('session/prompt', { sessionId, prompt: [{ type: 'text', text: blocks }] }) as typeof res;
    } catch (e) {
      ledger.flush().forEach((x) => emit(withModel(x)));
      const err = e as { code?: number; message?: string; data?: { status?: unknown } };
      const words = scrub(String(err.message ?? e));
      if (err.code !== AUTH_REQUIRED) emit({ kind: 'error', code: typeof err.data?.status === 'number' ? HOST.apiError : HOST.runtimeError, message: words });
      end = { kind: 'turn_end', reason: err.code === AUTH_REQUIRED ? 'auth' : 'error', is_error: true, duration_ms: Date.now() - t.started, errors: [words], background_live: 0 };
      break;
    }
    ledger.flush().forEach((x) => emit(withModel(x)));
    // The prompt's own total (the agent's, when it sent no per-call usage): one usage for the prompt.
    if (res.usage && ledger.tokenUsages === 0) {
      const tokens = tokensOf(res.usage, inputWithCache(recipe()));
      const cost = promptCost(costBefore, costSeen);
      emit({ kind: 'usage', response_id: ledger.responseId(), model: modelNow, tokens, final: true, ...(cost ? { cost } : {}) });
      t.tokens = addTokens(t.tokens, tokens);
    }
    if (res.stopReason === 'cancelled' && !t.interrupted && !closed && t.denials.length) {
      blocks = denialText(t.denials);
      t.denials = [];
      continue;
    }
    const reason = turnReason(res.stopReason);
    end = {
      kind: 'turn_end', reason, is_error: reason !== 'completed', duration_ms: Date.now() - t.started,
      ...(ledger.lastText ? { text: ledger.lastText } : {}), background_live: 0, ...(t.tokens ? { totals: { tokens: t.tokens } } : {}),
      ...(res.stopReason !== 'end_turn' ? { detail: res.stopReason } : {}),
    };
    break;
  }
  emit(end);
  turn = null;
  release();
  const next = held.shift();
  if (next) void runTurn(next.id, next.text);
}

/** A message from the core: a turn now, or held until the turn under way ends (`busy_message: queue`; OpenCode
 *  refuses a second prompt during a turn, W21). */
async function send(id: string, text: string) {
  await started;
  if (turn || closed) return void held.push({ id, text });
  void runTurn(id, text);
}

/** The interrupt (§5.3): `session/cancel`, then every request of the turn withdrawn (`cancel`) and answered here (the
 *  agent's permission requests `cancelled`, as ACP asks of the client). The turn ends when the agent answers the
 *  prompt. A second interrupt while this one runs gets the same answer (§3.4). Held messages stay held: they start
 *  the next turn. */
async function interrupt(): Promise<object> {
  const t = turn;
  const queued = held.length;
  if (t) {
    t.interrupted = true;
    await (agent as ClientContext).notify('session/cancel', { sessionId });
    requests.abort();
    requests = new AbortController();
    await t.done;
  }
  return { queued, running: [] };
}

async function runCommand(m: Command): Promise<object | undefined> {
  if (!agent) throw new Error('not started');
  switch (m.op) {
    case 'interrupt':
      return (interrupting ??= interrupt().finally(() => (interrupting = null)));
    case 'set_model': {
      const o = modelOption(mapping, mode, options);
      const value = modelValue(mapping.models, mode, String(m.model));
      if (!o || value === undefined) throw new Error('this agent offers no model choice');
      await setOption({ control: 'model', configId: o.id, value });
      return undefined;
    }
    case 'set_effort':
    case 'set_thinking':
    case 'set_fast': {
      if (m.op === 'set_effort') effortNow = m.effort ?? null;
      if (m.op === 'set_thinking') thinkingNow = m.thinking === 'off' ? 'off' : 'adaptive';
      if (m.op === 'set_fast') fastNow = m.fast === true;
      const control = m.op === 'set_effort' ? 'effort' : m.op === 'set_thinking' ? 'thinking' : 'fast';
      if (prompted && mapping.controls?.[control]?.start_only) throw new Error(`this agent takes the ${control} only before its first prompt`);
      const s = controlSetting(mapping, options, control, { effort: effortNow, thinking: thinkingNow, fast: fastNow });
      if (!s) throw new Error(`this agent offers no ${control} for this choice`);
      await setOption(s);
      return undefined;
    }
    case 'context':
      // The agent's last report (ACP has no request for it), on the session's model now.
      if (!lastContext) throw new Error('the agent has not said how full its context is yet');
      return { ...lastContext, model: modelNow };
    default:
      throw new Error(COMMAND_UNKNOWN);
  }
}

/** A start that failed: in the agent's own words when it ended (its `close` says them), else the error's. */
function failedStart(e: unknown): void {
  if (conn?.signal.aborted) return;
  fatal(HOST.runtimeFailed, String((e as Error).message));
}

/** Starts the agent with its configuration, and its ACP connection. */
function startAgent(cfg: Init, recipeEnv: Record<string, string>): ClientContext {
  const how = agentLaunch(cfg);
  const c = spawn(how.command, how.args, { cwd: how.cwd, env: agentEnv(cfg, recipeEnv, process.env), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  child = c;
  c.stderr?.setEncoding('utf8');
  c.stderr?.on('data', (d: string) => {
    const said = scrub(d);
    agentWords = (agentWords + said).slice(-STDERR_CHARS);
    process.stderr.write(said);
  });
  c.stdin?.on('error', () => {});
  const failed = (words: string) => {
    if (ending) exit(0);
    fatal(HOST.runtimeFailed, words);
  };
  c.on('error', (e) => failed(String(e.message)));
  // `close`: its output streams are read to the end, so its last words are all here.
  c.on('close', (code) => failed(agentWords.trim() || `the agent ended with code ${code}`));
  const stream = ndJsonStream(Writable.toWeb(c.stdin as Writable) as WritableStream<Uint8Array>, Readable.toWeb(c.stdout as Readable) as ReadableStream<Uint8Array>);
  const app = client({ name: CLIENT_INFO.name })
    .onRequest('session/request_permission', (x) => onPermission(x.params, x.signal))
    .onRequest('fs/read_text_file', (x) => onRead(x.params, x.signal))
    .onRequest('fs/write_text_file', (x) => onWrite(x.params, x.signal))
    .onRequest('elicitation/create', (x) => onElicit(x.params, x.signal))
    .onNotification('session/update', (x) => onUpdate(x.params));
  conn = app.connect(stream);
  agent = conn.agent;
  return agent;
}

/** The handshake (§5.3 steps 1 and 2): `initialize`, then the sign-in where the agent says it. `signedIn`: true,
 *  false, or null when the agent does not say. */
async function handshake(a: ClientContext): Promise<{ systemPrompt: boolean; signedIn: boolean | null }> {
  const hello = await a.request('initialize', { protocolVersion: ACP_VERSION, clientCapabilities: CLIENT_CAPABILITIES, clientInfo: CLIENT_INFO });
  if (hello.protocolVersion !== ACP_VERSION) fatal(HOST.protocolMajor, `this adapter speaks ACP ${ACP_VERSION}, the agent ${hello.protocolVersion}`);
  let signedIn: boolean | null = null;
  if (hello.agentCapabilities?.auth?.status) {
    const s = await a.request('auth/status', {});
    signedIn = (SIGNED_OUT as readonly string[]).includes(s.state) ? false : (SIGNED_IN as readonly string[]).includes(s.state) ? true : null;
  }
  return { systemPrompt: !!hello.agentCapabilities?.sessionCapabilities?.systemPrompt, signedIn };
}

/** The ready of an agent the user is not signed in to (§5.3 step 2): nothing more; in a task the core ends it
 *  (`runtime.not_signed_in`), a probe ends here. */
function notSignedIn(cfg: Init): void {
  out({ type: 'ready', protocol: PROTOCOL, runtime: { id: cfg.runtime.id, version: cfg.runtime.version }, caps: {}, models: [], account: { signed_in: false }, isolation: { loads: cfg.runtime.isolation.loads } } satisfies Ready);
  if (cfg.mode === 'probe') void endAgent().then(() => exit(0));
}

const isAuthError = (e: unknown) => (e as { code?: number })?.code === AUTH_REQUIRED;

/** The account a session reports (§3.7), in the probe and in a task alike (the core ends an own-login task whose `ready`
 *  says no sign-in, MR.6): gateway mode runs on the core's key; on its own sign-in the agent is signed in when it says
 *  so, or, where it does not say, when its session lists a model to use (as for pi). */
function account(signedIn: boolean | null, models: number): { signed_in: boolean; kind?: 'api_key' } {
  return mode === 'gateway' ? { signed_in: true, kind: 'api_key' } : { signed_in: signedIn ?? models > 0 };
}

/** The doctor's probe (§3.3, §5.3): the handshake and a session without a prompt (its options name the models),
 *  `ready` with the models and the account, then the end. In own login a sign-in is a model to use where the agent
 *  does not say (as for pi); in gateway mode the key is the core's token. */
async function probe(cfg: Init, recipeEnv: Record<string, string>) {
  const a = startAgent(cfg, recipeEnv);
  try {
    const h = await handshake(a);
    if (h.signedIn === false) return notSignedIn(cfg);
    let res;
    try {
      res = await a.request('session/new', { cwd: cfg.cwd, mcpServers: [] });
    } catch (e) {
      if (isAuthError(e)) return notSignedIn(cfg);
      throw e;
    }
    sessionId = res.sessionId;
    const models = sessionModels(mapping, cfg, res.configOptions);
    out({
      type: 'ready', protocol: PROTOCOL, runtime: { id: cfg.runtime.id, version: cfg.runtime.version, session_id: res.sessionId }, caps: {}, models,
      account: account(h.signedIn, models.length), isolation: { loads: cfg.runtime.isolation.loads },
    } satisfies Ready);
    await endAgent();
    exit(0);
  } catch (e) {
    failedStart(e);
  }
}

/** A task (§3.3, §5.3): the relay, the agent with its configuration, the handshake, the session with the relay and the
 *  system text, the model and controls as config options, `ready`, then the first prompt. */
async function run(cfg: Init, files: { system_file?: string }, levels: Record<string, string>, fragments: Parameters<typeof injected>[3]) {
  const r = recipe();
  let res;
  try {
    const relay = cfg.app_tools.length ? await startRelay(cfg) : undefined;
    const a = startAgent(cfg, injected(cfg, r, { ...files, relay }, fragments).env);
    const h = await handshake(a);
    if (h.signedIn === false) return notSignedIn(cfg);
    const systemNative = !!files.system_file || h.systemPrompt;
    try {
      res = await a.request('session/new', {
        cwd: cfg.cwd, mcpServers: relay && !r?.relay ? [relayServer(relay)] : [],
        ...(!files.system_file && h.systemPrompt && cfg.system_append ? { systemPrompt: { mode: 'append', content: [{ type: 'text', text: cfg.system_append }] } } : {}),
      });
    } catch (e) {
      if (isAuthError(e)) return notSignedIn(cfg);
      throw e;
    }
    sessionId = res.sessionId;
    options = res.configOptions ?? [];
    modelNow = cfg.model.id;
    effortNow = cfg.controls.effort;
    thinkingNow = cfg.controls.thinking;
    fastNow = cfg.controls.fast;
    const choice = modelChoice(mapping, mode, options, cfg.model.id);
    if (choice.set) await setOption(choice.set);
    if (choice.applied !== 'rejected') {
      for (const control of ['effort', 'thinking', 'fast'] as const) {
        const s = controlSetting(mapping, options, control, { effort: effortNow, thinking: thinkingNow, fast: fastNow });
        const now = options.find((o) => o.id === s?.configId)?.currentValue;
        if (s && now !== s.value) await setOption(s);
      }
    }
    const models = sessionModels(mapping, cfg, options);
    out({
      type: 'ready', protocol: PROTOCOL, runtime: { id: cfg.runtime.id, version: cfg.runtime.version, session_id: sessionId },
      caps: sessionCaps(levels, mapping, options, mode, systemNative), models, applied: { controls: choice.applied },
      account: account(h.signedIn, models.length), isolation: { loads: cfg.runtime.isolation.loads },
    } satisfies Ready);
    if (choice.applied === 'rejected') fatal(HOST.settingsRejected, `the agent does not offer the model ${cfg.model.id}`);
    systemInPrompt = systemNative || !cfg.system_append ? null : cfg.system_append;
  } catch (e) {
    failedStart(e);
  }
  emit({ kind: 'session', session_id: sessionId, model: modelNow, tools: [], cwd: cfg.cwd, version: cfg.runtime.version });
  markStarted();
  await send(cfg.prompt.id, cfg.prompt.text);
}

/** One line from the core. A line that is not a message is never dropped in silence (GP-02): before `init` the task
 *  cannot start, so the adapter says so and ends; after it, the user is told and the adapter goes on. */
function onLine(line: string) {
  let m: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    m = JSON.parse(line);
  } catch {
    if (!init) {
      out({ type: 'fatal', code: HOST.badConfig, message: `the first line is not JSON (${line.length} characters)` });
      exit(1);
    }
    emit({ kind: 'error', code: HOST.runtimeError, message: `a line from the core is not JSON (${line.length} characters); it was skipped` });
    return;
  }
  if (!init) {
    if (m?.type !== 'init' || (m.mode !== 'task' && m.mode !== 'probe')) {
      out({ type: 'fatal', code: HOST.badConfig, message: 'the first line is not an init message' });
      exit(1);
    }
    if (m.protocol?.major !== PROTOCOL.major) {
      out({ type: 'fatal', code: HOST.protocolMajor, message: `this adapter speaks protocol ${PROTOCOL.major}, init names ${String(m.protocol?.major)}` });
      exit(1);
    }
    const cfg = m as Init;
    init = cfg;
    mapping = (cfg.runtime.mapping ?? {}) as Mapping;
    mode = cfg.auth.mode;
    hidden = secrets(cfg);
    ledger = new Ledger(inputWithCache(recipe()));
    const plan = restrictionPlan(recipe(), cfg.restrictions);
    const no = refusal(cfg, recipe(), plan.failed);
    if (no) {
      out({ type: 'fatal', ...no });
      exit(1);
    }
    const dir = path.join(cfg.runtime.state_dir, STATE_FILES.folder);
    fs.mkdirSync(dir, { recursive: true });
    if (cfg.mode === 'probe') return void probe(cfg, injected(cfg, recipe(), {}, plan.fragments).env);
    let systemFile: string | undefined;
    if (recipe()?.system && cfg.system_append) {
      systemFile = path.join(dir, STATE_FILES.system);
      fs.writeFileSync(systemFile, cfg.system_append);
    }
    void run(cfg, systemFile ? { system_file: systemFile } : {}, plan.levels, plan.fragments);
    return;
  }
  switch (m.type) {
    case 'reply':
      peer.reply(m);
      return;
    case 'command':
      peer.command(String(m.id), m.op === 'interrupt', () => runCommand(m as Command));
      return;
    case 'user_message':
      // `steer` is sent only to a runtime whose busy message is `steer` (§3.4); here every message waits its turn.
      void send(String(m.id), String(m.text ?? ''));
      return;
    case 'stop':
      // End now: nothing more reaches the core, the agent is ended, the core's Job ends what is left.
      finish();
      ending = true;
      child?.kill();
      exit(0);
  }
}

if (import.meta.main) {
  // Anything a library prints must not corrupt the protocol stream.
  console.log = (...a: unknown[]) => process.stderr.write(a.map(String).join(' ') + '\n');
  console.info = console.log;
  readLines(process.stdin, onLine, () => {
    // The core closed the input: what the agent still asks is answered here, the turn under way finishes, then the
    // agent and the adapter end.
    finish();
    void (turn?.done ?? Promise.resolve()).then(endAgent).then(() => exit(0));
  });
}
