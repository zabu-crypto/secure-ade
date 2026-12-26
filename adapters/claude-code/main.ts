// Secure ADE's Claude Code adapter: runs one task, or the doctor's probe, on the user's own Claude Code through the
// Claude Agent SDK, and speaks host protocol v2 with the core (docs/host-protocol-v2.md; docs/runtime-spec.md §5.1).
//
// Untrusted side of the boundary. It never holds the real API key: the core gives it a per-task token that only the
// core's gateway accepts. Every tool call goes back to the core for a policy decision; this process only relays. A
// PreToolUse hook (the gate) asks first (`tool_call`, phase "pre"), because Claude Code runs some calls without ever
// calling canUseTool (project reads, read-only shell commands such as `git diff`, subagents). The gate never forces
// a call through: when the core allows it, the hook gives no decision, so Claude Code's own checks still run, and
// whatever Claude Code then wants to ask arrives at canUseTool (`tool_call`, phase "ask") and is decided by the core
// again.
//
// Protocol v2 (JSON lines split at LF only, ../shared/framing.ts):
//   core -> adapter  init (first line; mode "task" or "probe"), then user_message, command, reply, stop
//   adapter -> core  ready, event, request (tool_call, app_tool, settle, batch, compacted), cancel, reply (to a command), fatal
// Step 6 (docs/anti-laziness-spec.md §3.1): the Stop hook is the `settle` request; PostToolBatch is `batch` (the main
// agent's calls of a batch, as digests) and SessionStart after a compaction is `compacted`, whose replies' context Claude
// Code adds before its next model call; `system/compact_boundary` is the `compaction` event.
// The task's controls (effort, thinking, fast mode, workflows) come with `init` and are set when the session starts
// (controls.ts); while it runs the core changes them with commands, answered one at a time (an interrupt at once).
//
// Secure ADE's own tools (`init.app_tools`: memory, checks, diffs, plans, a stage's inputs and its submit tool) are
// in-process MCP tools whose handlers only forward to the core (`app_tool`): their descriptions and schemas are the
// core's (schema.ts turns them into zod), memory lives in the core, checks and diffs are run by the core, and a
// submission is validated and acted on only by the core. The model's system text is the core's (`system_append`).

import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import type {
  HookCallback, PermissionResult, PostToolBatchHookInput, PreToolUseHookInput, Query, SdkMcpToolDefinition, SDKMessage, SDKUserMessage, StopHookInput,
} from '@anthropic-ai/claude-agent-sdk';
import { createHash, randomUUID } from 'node:crypto';
import { encodeLine, readLines } from '../shared/framing.ts';
import type { AppTool, Command, Init, ToolCallReply } from '../shared/protocol.ts';
import { COMMAND_UNKNOWN, HOST, PROTOCOL } from '../shared/protocol.ts';
import { Peer } from '../shared/requests.ts';
import { liveBackground, STAGE_ENV } from './background.ts';
import {
  accountOf, apiErrorEvent, backgroundEvent, CONTEXT_REFRESH_MS, contextData, contextEvent, CONTROL_ERROR_CHARS, controlsEnv, disallowedTools, flagSettings,
  interruptData, isolation, limitEnd, liveTasks, modelRows, NO_ANSWER, noticeEvent, QUESTION_TOOL, questionAnswer, reportedCaps, restrictionRefused, retryEvent, sdkSettings,
  SETTINGS_CHECK_MS, settingsState, SUBTASK_PROGRESS_MS, thinkingEvents, thinkingOption, THINKING_TOKENS_MS, Throttle, turnEnd, usageByModel, usageEvent, usageTotal,
  type LiveTask, type TurnSeen,
} from './controls.ts';
import { shapeOf } from './schema.ts';

/** Claude Code's environment in the probe, besides a task's: a refusal at startup (managed settings, an unsupported
 *  version) comes as Claude Code's own words, the doctor's evidence (E16). */
const PROBE_ENV = { CLAUDE_CODE_STARTUP_FAILURE_RESULTS: '1' };

/** What the task's session loads of the user's and the repository's configuration (controls.ts `isolation`): the
 *  setting sources it is given, and the parts `ready.isolation` names. */
const loadsOf = (cfg: Init) => isolation(cfg.runtime.isolation.loads, cfg.auth.mode === 'own_login');

/** The in-process MCP server of the core's app tools; Claude Code names them `mcp__<server>__<id>`. */
const APP_SERVER = 'ade';
const APP_SERVER_VERSION = '0.1.0';
/** How the adapter introduces itself to Claude Code (CLAUDE_AGENT_SDK_CLIENT_APP). */
const CLIENT_APP = 'secure-ade/0.1.0';

/** Claude Code's background task types (its Stop input's `background_tasks`) as v2's (step 6 §3.1); any other is `other`. */
export const SETTLE_BACKGROUND: Record<string, string> = { shell: 'command', subagent: 'agent', monitor: 'monitor', workflow: 'workflow' };
/** The notifications Claude Code yields for what the core does on purpose: every settle push makes it say "stop hook problem
 *  · ctrl+o to see", a terminal hint (step 6 M6.0, E1). They are not passed on as the runtime's notices. */
export const DROPPED_NOTIFICATIONS: readonly string[] = ['stop-hook-error'];

/** What a `batch` request's digests replace before hashing (step 6 §4.11), in order, as (pattern, replacement): a
 *  temporary folder's first name below it, then every run of hex digits that holds a decimal digit (timings, seeds, hex
 *  ids). The core's `evidence::NORMALIZE`, which tests/adapter-framing.test.mjs holds this list to: plain patterns that
 *  JavaScript and the core's regex crate read alike. */
export const NORMALIZE: readonly (readonly [string, string])[] = [
  [String.raw`[\\/][Tt][Ee]?[Mm][Pp][\\/]+[^\\/\s"']+`, '/tmp/<tmp>'],
  [String.raw`[0-9A-Fa-f]*[0-9][0-9A-Fa-f]*`, '#'],
];
const NORMALIZERS = NORMALIZE.map(([p, to]) => [new RegExp(p, 'g'), to] as const);
/** A call's input or result as the loop rules compare them (step 6 §4.11): sha256 of its normalized JSON. */
export function digestOf(v: unknown): string {
  const text = NORMALIZERS.reduce((s, [re, to]) => s.replace(re, to), JSON.stringify(v ?? null));
  return createHash('sha256').update(text).digest('hex');
}
/** The PostToolBatch and SessionStart hooks' timeout (step 6 §3.1): the core answers both at once. */
export const CONTEXT_HOOK_TIMEOUT_S = 10;
/** A main-agent call whose `tool_call` reply named no `action` (optional in v2's reply): in its batch, the action
 *  vocabulary's catch-all class, with no target. */
export const UNCLASSED = { class: 'other', target: '' } as const;
/** How long the batch hook waits for a call's result the session has not yielded yet (a hook may run before the host has
 *  seen the batch's last events, step 6 H13). */
export const BATCH_RESULT_WAIT_MS = 2000;
/** How often `resultOf` looks for a result the session has not yielded yet (the session yields results on its own loop). */
export const BATCH_RESULT_POLL_MS = 25;

/** How long an app tool's call may wait for the core before the tool reports an error to the model, so no tool call
 *  can hang for ever (GP-02). The core answers its own tools at once, except a slow one (a check), which has no limit
 *  here below the core's own (the check's time limit, which the core enforces). */
const APP_TOOL_WAIT_MS = 10 * 60 * 1000;

const out = (msg: object) => process.stdout.write(encodeLine(msg));
const emit = (event: object) => out({ type: 'event', event });
const peer = new Peer(out, CONTROL_ERROR_CHARS);

// Anything the SDK or its dependencies print must not corrupt the protocol stream.
console.log = (...a: unknown[]) => process.stderr.write(a.map(String).join(' ') + '\n');
console.info = console.log;

let init: Init | null = null;
let closed = false;
const abort = new AbortController();
/** The session, once started: the core's commands act on it. */
let q: Query | null = null;
/** User messages for Claude Code, and the wake-up of the prompt stream that waits for them. */
const inbox: SDKUserMessage[] = [];
let wake: (() => void) | null = null;
/** The uuid of every message sent to Claude Code: an interrupt's receipt counts the ones it still holds
 *  (controls.ts `interruptData`). */
const sentUuids = new Set<string>();
/** The session's live background tasks (its level signal), for an interrupt's answer. */
let live: LiveTask[] = [];
/** Whether workflows (ultracode) are on: every flag change carries it (controls.ts `flagSettings`). */
let ultracode = false;
/** An interrupt on its way to Claude Code: a second one while it is answers with the same receipt (§3.4). */
let interrupting: Promise<object> | null = null;

function userMessage(text: string): SDKUserMessage {
  const uuid = randomUUID();
  sentUuids.add(uuid);
  return { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, uuid };
}

/** The core message the current (or next) turn answers (v2 `settle.message_id`, step 6 §4.4 step 0): `init.prompt.id` first.
 *  Claude Code holds a message sent while a turn runs until the turn ends (E1), then takes the held ones one per turn in
 *  order; one sent while it is idle starts a turn at once. A turn that background work starts answers no new message. */
let answering = '';
const held: string[] = [];
let inTurn = true;

/** A core message reached the adapter: it is the next turn's, now or once the running turn ends. */
function messageSent(id: string) {
  if (inTurn) held.push(id);
  else {
    answering = id;
    inTurn = true;
  }
}

/** A turn ended (its `result`): Claude Code takes the next held message, if any. */
function turnOver() {
  const next = held.shift();
  inTurn = next !== undefined;
  if (next !== undefined) answering = next;
}

/** For the `batch` request (step 6 §3.1): the class and target the core gave each main-agent call at the gate (its
 *  `tool_call` reply's `action`), and each main-agent result as the session yielded it, until its batch is sent. */
const callActions = new Map<string, { class: string; target: string }>();
const callResults = new Map<string, { is_error: boolean; content: unknown }>();
/** For the `compacted` request: the token counts of the last compaction the session reported (`system/compact_boundary`),
 *  until its request takes them; how many compactions it reported, and how many `compacted` requests went (a request
 *  that went before its compaction's report takes no counts, and a late report is not kept for the next). */
let boundary: { tokens_before?: number; tokens_after?: number } | null = null;
let compactions = 0;
let compactedAsked = 0;

/** The subtype of the session's last result, and whether the user or the model has said anything since: Claude Code
 *  ends the session at a limit with a result and then an exception (limitEnd). */
let lastResult: string | null = null;
let activitySince = false;

/** Settled once the settings check has an outcome (it has its own time limit): the first prompt waits for it, so a
 *  task whose settings Claude Code dropped makes no model request. */
let settingsChecked: () => void = () => {};
const checked = new Promise<void>((r) => (settingsChecked = r));

async function* prompts(first: string): AsyncIterable<SDKUserMessage> {
  await checked;
  yield userMessage(first);
  while (!closed) {
    const next = inbox.shift();
    if (next) {
      activitySince = true;
      yield next;
      continue;
    }
    await new Promise<void>((r) => (wake = r));
    wake = null;
  }
}

/** The task ends: every request that waits for the core is answered here, as a refusal. */
function finish() {
  closed = true;
  peer.settleAll((kind) => (kind === 'tool_call' ? { verdict: 'deny', message: 'Task stopped' } : { ok: false, text: 'Task stopped' }));
  wake?.();
}

/** A stop the core asked for: the adapter then ends quietly, whatever the SDK throws on its way out (it reports the
 *  abort it was asked for as an error; that is not a crash, SM-1). */
let stopRequested = false;

/** One line from the core. A line that is not a message is never dropped in silence (GP-02): before `init` the task
 *  cannot start, so the adapter says so and ends; after it, the user is told, and a call waiting for an answer that
 *  was lost ends at its own time limit. */
function onLine(line: string) {
  let m: any;
  try {
    m = JSON.parse(line);
  } catch {
    if (!init) {
      out({ type: 'fatal', code: HOST.badConfig, message: `the first line is not JSON (${line.length} characters)` });
      process.exit(1);
    }
    emit({ kind: 'error', code: HOST.runtimeError, message: `a line from the core is not JSON (${line.length} characters); it was skipped` });
    return;
  }
  if (!init) {
    if (m?.type !== 'init' || (m.mode !== 'task' && m.mode !== 'probe')) {
      out({ type: 'fatal', code: HOST.badConfig, message: 'the first line is not an init message' });
      process.exit(1);
    }
    if (m.protocol?.major !== PROTOCOL.major) {
      out({ type: 'fatal', code: HOST.protocolMajor, message: `this adapter speaks protocol ${PROTOCOL.major}, init names ${String(m.protocol?.major)}` });
      process.exit(1);
    }
    init = m as Init;
    ultracode = init.controls.workflows.on;
    answering = init.prompt.id;
    if (init.mode === 'probe') {
      void probe(init);
      return;
    }
    // What the task asks to switch off or contain before the first prompt: applied, or the task does not start (§2.3).
    const refused = restrictionRefused(init.restrictions);
    if (refused) {
      out({ type: 'fatal', code: HOST.restrictionFailed, message: refused });
      process.exit(1);
    }
    run(init).catch((e) => {
      // A stop the core asked for, or the end Claude Code chose at a limit (the task's budget or turns): not a crash.
      if (stopRequested || abort.signal.aborted || limitEnd(lastResult, activitySince)) process.exit(0);
      process.stderr.write(String(e?.stack ?? e) + '\n');
      out({ type: 'fatal', code: HOST.runtimeFailed, message: String(e?.message ?? e) });
      process.exit(1);
    });
    return;
  }
  switch (m.type) {
    case 'reply':
      peer.reply(m);
      return;
    case 'command':
      onCommand(m as Command);
      return;
    case 'user_message':
      messageSent(String(m.id ?? ''));
      inbox.push(userMessage(String(m.text ?? '')));
      wake?.();
      return;
    case 'stop':
      stopRequested = true;
      finish();
      abort.abort();
      return;
  }
}

readLines(process.stdin, onLine, () => {
  finish();
  abort.abort();
});

/** Environment for the Claude Code process: system basics only, plus the gateway and the proxy. */
function agentEnv(cfg: Init): Record<string, string> {
  const pass = [
    'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'PATH', 'TEMP', 'TMP', 'USERPROFILE',
    'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)',
    'ProgramW6432', 'CommonProgramFiles', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'USERNAME',
    'CLAUDE_CODE_GIT_BASH_PATH',
  ];
  const env: Record<string, string> = {};
  for (const k of pass) {
    const v = process.env[k];
    if (v !== undefined) env[k] = v;
  }
  const noProxy = cfg.proxy.no_proxy.join(',');
  Object.assign(env, {
    // Everything else: the core's egress proxy, authenticated with the task's token.
    HTTPS_PROXY: cfg.proxy.url,
    HTTP_PROXY: cfg.proxy.url,
    https_proxy: cfg.proxy.url,
    http_proxy: cfg.proxy.url,
    NO_PROXY: noProxy,
    no_proxy: noProxy,
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    // The user's install updates itself when the user runs it, not inside a task.
    DISABLE_AUTOUPDATER: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_AGENT_SDK_CLIENT_APP: CLIENT_APP,
    GIT_TERMINAL_PROMPT: '0',
  });
  if (cfg.auth.mode === 'gateway') {
    Object.assign(env, {
      // Model traffic: the core's gateway, with a task token in place of the API key.
      ANTHROPIC_BASE_URL: cfg.auth.base_url,
      ANTHROPIC_API_KEY: cfg.auth.token,
      // Claude Code's state of this task only: no user login, settings, hooks, MCP servers or memory.
      CLAUDE_CONFIG_DIR: cfg.runtime.state_dir,
    });
  }
  // A pipeline stage does its work in its turn: no background work (background.ts STAGE_ENV).
  if (!cfg.controls.background) Object.assign(env, STAGE_ENV);
  // The core's settings for the processes the agent starts (its git settings).
  Object.assign(env, cfg.env);
  const thirdParty = cfg.auth.mode === 'gateway' && cfg.auth.provider.third_party;
  // The task's controls: how many workflow agents run at once; for a third party, its model for the aliases subagents
  // and workflow agents name, and its context window (controls.ts).
  Object.assign(env, controlsEnv(cfg.controls, thirdParty, cfg.model.id, cfg.model.context_window));
  if (thirdParty) {
    // Every model alias Claude Code uses (opus / sonnet / haiku, subagents, background work) must resolve to this
    // provider's models, or it would ask the provider for a Claude model.
    const secondary = cfg.model.secondary || cfg.model.id;
    Object.assign(env, {
      ANTHROPIC_MODEL: cfg.model.id,
      ANTHROPIC_DEFAULT_OPUS_MODEL: cfg.model.id,
      ANTHROPIC_DEFAULT_SONNET_MODEL: cfg.model.id,
      ANTHROPIC_DEFAULT_HAIKU_MODEL: secondary,
      ANTHROPIC_SMALL_FAST_MODEL: secondary,
      CLAUDE_CODE_SUBAGENT_MODEL: cfg.model.id,
      // Anthropic-only beta headers can make compatible endpoints reject requests.
      CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
    });
  }
  return env;
}

const asResult = (r: Record<string, unknown>) => ({ content: [{ type: 'text' as const, text: String(r.text ?? '') }], isError: r.ok !== true });

/** The core's app tools as the in-process MCP server: each handler asks the core (`app_tool`) and returns its text. */
function appTools(tools: AppTool[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const defs: SdkMcpToolDefinition<any>[] = tools.map((t) =>
    tool(
      t.id,
      t.description,
      shapeOf(t.input_schema),
      async (input) => {
        if (closed) return asResult({ ok: false, text: 'Task stopped' });
        const late = () => ({ ok: false, text: `Secure ADE did not answer this ${t.id} call within ${Math.round(APP_TOOL_WAIT_MS / 60000)} minutes, so it was given up. Try again later or continue without it.` });
        return asResult(await peer.request('app_tool', { tool_id: t.id, input }, t.slow ? {} : { waitMs: APP_TOOL_WAIT_MS, onTimeout: late }));
      },
      { alwaysLoad: true },
    ),
  );
  return createSdkMcpServer({ name: APP_SERVER, version: APP_SERVER_VERSION, tools: defs });
}

function preview(content: unknown, max = 1500): string {
  let s: string;
  if (typeof content === 'string') s = content;
  else if (Array.isArray(content)) s = content.map((b: any) => (b?.type === 'text' ? b.text : `[${b?.type}]`)).join('\n');
  else s = JSON.stringify(content ?? '');
  return s.length > max ? s.slice(0, max) + `\n… (${s.length - max} more chars)` : s;
}

/** What the session has said so far that later messages are compared with: the first `init` is the session, a later
 *  one names a model only when it changed; the fast-mode state only when it changed. */
let sessionSent = false;
let lastModel: string | null = null;
let lastFast: string | null = null;
const progress = new Throttle(SUBTASK_PROGRESS_MS);
/** What the turn's messages said that its result does not (controls.ts `turnEnd`). */
const turnSeen: TurnSeen = { lastError: null, resetsAt: null };

function fastEvents(state: unknown): object[] {
  if (typeof state !== 'string' || state === lastFast) return [];
  lastFast = state;
  return [{ kind: 'mode', name: 'fast', state }];
}

/** The running thinking-token estimate, passed on at most every THINKING_TOKENS_MS; the last one is always sent,
 *  before any other event. */
let tokensPending: number | null = null;
let tokensSentAt = 0;
let tokensTimer: ReturnType<typeof setTimeout> | null = null;
function thinkingTokens(n: number) {
  tokensPending = n;
  const wait = THINKING_TOKENS_MS - (Date.now() - tokensSentAt);
  if (wait <= 0) flushTokens();
  else tokensTimer ??= setTimeout(flushTokens, wait);
}
function flushTokens() {
  if (tokensTimer) clearTimeout(tokensTimer);
  tokensTimer = null;
  if (tokensPending === null) return;
  emit({ kind: 'thinking_tokens', tokens: tokensPending });
  tokensPending = null;
  tokensSentAt = Date.now();
}

/** A sub-agent's message names its agent (v2 `agent`); the main agent's do not. */
const agentOf = (msg: any) => (msg.parent_tool_use_id ? { agent: { id: String(msg.agent_id ?? msg.parent_tool_use_id) } } : {});

/** One SDK message as v2 events. `background`: the session's live background tasks at this point (background.ts),
 *  sent with each `turn_end` so the core can tell a stage that waits for its own work from one that is idle (GP-05). */
function translate(m: SDKMessage, background: number): object[] {
  const msg = m as any;
  switch (msg.type) {
    case 'system': {
      if (msg.subtype === 'init') {
        const events: object[] = [];
        if (!sessionSent) events.push({ kind: 'session', session_id: msg.session_id, model: msg.model, tools: msg.tools, cwd: msg.cwd, version: msg.claude_code_version });
        else if (msg.model !== lastModel) events.push({ kind: 'model', model: msg.model });
        sessionSent = true;
        lastModel = msg.model;
        return [...events, ...fastEvents(msg.fast_mode_state)];
      }
      // A compaction's end (step 6 §3.1, H8): v2's `compaction`, its counts kept for the `compacted` request.
      if (msg.subtype === 'compact_boundary') {
        const meta = msg.compact_metadata ?? {};
        const counts = { ...(typeof meta.pre_tokens === 'number' ? { tokens_before: meta.pre_tokens } : {}), ...(typeof meta.post_tokens === 'number' ? { tokens_after: meta.post_tokens } : {}) };
        compactions++;
        boundary = compactions > compactedAsked ? counts : null;
        return [{ kind: 'compaction', phase: 'end', reason: meta.trigger, ...counts }];
      }
      const retry = retryEvent(msg);
      if (retry) {
        turnSeen.resetsAt = (retry as { resets_at?: string }).resets_at ?? null;
        return [retry];
      }
      if (msg.subtype === 'thinking_tokens') {
        thinkingTokens(msg.estimated_tokens);
        return [];
      }
      const task: any = backgroundEvent(msg);
      if (task) return task.state === 'progress' && !progress.ready(String(task.id), Date.now()) ? [] : [task];
      if (msg.subtype === 'notification' && DROPPED_NOTIFICATIONS.includes(msg.key)) return [];
      const notice = noticeEvent(msg);
      return notice ? [notice] : [];
    }
    case 'assistant': {
      activitySince = true;
      turnSeen.lastError = typeof msg.error === 'string' ? msg.error : null;
      // Claude Code's own message for a request that failed: one error event (controls.ts apiErrorEvent).
      const failed = apiErrorEvent(msg);
      if (failed) return [failed];
      const events: object[] = [...thinkingEvents(msg)];
      const agent = agentOf(msg);
      for (const b of msg.message?.content ?? []) {
        if (b.type === 'text' && b.text) events.push({ kind: 'text', message_id: msg.message?.id, text: b.text, ...agent });
        else if (b.type === 'tool_use') events.push({ kind: 'call', call_id: b.id, tool: b.name, input: b.input, ...agent });
      }
      // For the meter: the core counts each response once (controls.ts usageEvent).
      const usage = usageEvent(msg);
      if (usage) events.push(usage);
      return events;
    }
    case 'user': {
      const c = msg.message?.content;
      if (!Array.isArray(c)) return [];
      const results = c.filter((b: any) => b.type === 'tool_result');
      // The main agent's results, whole, for its batch's digests (step 6 §3.1).
      if (!msg.parent_tool_use_id) for (const b of results) callResults.set(b.tool_use_id, { is_error: !!b.is_error, content: b.content });
      return results.map((b: any) => ({ kind: 'result', call_id: b.tool_use_id, is_error: !!b.is_error, preview: preview(b.content) }));
    }
    case 'result': {
      turnOver();
      lastResult = typeof msg.subtype === 'string' ? msg.subtype : null;
      activitySince = false;
      // The session's running totals (cumulative across turns): its tokens per model and Claude Code's cost estimate.
      const tokens = usageTotal(msg.modelUsage);
      const cost = typeof msg.total_cost_usd === 'number' ? { amount: msg.total_cost_usd, currency: 'USD', estimate: true } : undefined;
      const end = turnEnd(msg, turnSeen);
      turnSeen.lastError = null;
      turnSeen.resetsAt = null;
      return [
        { kind: 'usage_total', tokens, ...(cost ? { cost } : {}), by_model: usageByModel(msg.modelUsage) },
        {
          kind: 'turn_end', ...end, model_turns: msg.num_turns, duration_ms: msg.duration_ms, text: typeof msg.result === 'string' ? msg.result : undefined,
          errors: msg.errors, background_live: background, totals: { tokens, ...(cost ? { cost } : {}) },
        },
        ...fastEvents(msg.fast_mode_state),
      ];
    }
    default:
      return [];
  }
}

/**
 * Every tool call, before Claude Code's own permission logic. The core's deny is final. Its defer goes on to
 * canUseTool ('ask'), where waiting for the user is not bound by a hook timeout. Its allow is NOT turned into the hook
 * decision "allow": that would skip Claude Code's own checks (a path that leaves the project through a link, a command
 * that reads outside it). The hook returns an empty output instead, which is "no decision": every field of
 * SyncHookJSONOutput is optional, and so is permissionDecision in PreToolUseHookSpecificOutput. Probed with
 * tests/probe-gate-escapes.mjs (GATE=pass) and a copy of it that returns {}: either way Claude Code goes on as if there
 * were no hook, and asks canUseTool, and so the core, whenever it has a doubt of its own. A hook that fails still
 * blocks the call (onFailure: 'block'). The hook also tells the core the folder the call starts from (the shell may
 * have moved): Claude Code reads relative paths from there, so the core must too.
 */
const gate: HookCallback = async (input, _toolUseID, { signal }) => {
  const deny = (message: string) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: message } });
  if (closed) return deny('Task stopped');
  const h = input as PreToolUseHookInput;
  // Who makes the call: a subagent or a workflow agent names itself and its kind; the main agent names neither.
  const agent = h.agent_id ? { agent: { id: h.agent_id, ...(h.agent_type ? { kind: h.agent_type } : {}) } } : {};
  const r = (await peer.request('tool_call', { call_id: h.tool_use_id, tool: h.tool_name, input: h.tool_input, phase: 'pre', can_wait: false, cwd: h.cwd, ...agent }, {
    signal, onAbort: () => ({ verdict: 'deny', message: 'Aborted' }),
  })) as ToolCallReply;
  // How the core classed a main-agent call, for its batch (step 6 §3.1); v2's reply may leave `action` out.
  if (!h.agent_id) callActions.set(h.tool_use_id, r.action ? { class: r.action.class, target: r.action.target } : UNCLASSED);
  if (r.verdict === 'allow') return {};
  if (r.verdict === 'defer') return { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'ask' as const } };
  return deny(r.message || 'Denied by Secure ADE policy');
};

/**
 * The turn's stop, when the core decides turn ends (`init.settle`, step 6 §3.1): Claude Code's Stop hook asks the core
 * (`settle`) with what its Stop input says (the last text, the background work in v2's types, `stop_hook_active` as
 * `continued`, the model, its effort and context window) and the message the turn answers. `continue` keeps Claude Code
 * working with the core's words (`decision: 'block'`); anything else gives no decision, so the stop happens. A hook
 * Claude Code gives up on (its timeout, an interrupt) withdraws the request (`cancel`) and gives no decision, as
 * canUseTool's abort does.
 */
export const settle: HookCallback = async (input, _toolUseID, { signal }) => {
  if (closed) return {};
  const h = input as StopHookInput;
  const background = (h.background_tasks ?? []).map((b) => ({ type: SETTLE_BACKGROUND[b.type] ?? 'other', status: String(b.status ?? '') }));
  const r = await peer.request('settle', {
    message_id: answering, continued: h.stop_hook_active === true, background,
    ...(typeof h.last_assistant_message === 'string' ? { last_text: h.last_assistant_message } : {}),
    ...(typeof h.context_window?.context_window_size === 'number' ? { context_window: h.context_window.context_window_size } : {}),
    ...(typeof h.model === 'string' ? { model: h.model } : {}),
    ...(typeof h.effort?.level === 'string' ? { effort: h.effort.level } : {}),
  }, { signal, onAbort: () => ({ continue: false }) });
  return r.continue === true ? { decision: 'block' as const, reason: String(r.message ?? '') } : {};
};

/** A main-agent call's result as the session yielded it; one not yielded yet is waited for, at most BATCH_RESULT_WAIT_MS. */
async function resultOf(id: string, signal: AbortSignal): Promise<{ is_error: boolean; content: unknown } | undefined> {
  const end = Date.now() + BATCH_RESULT_WAIT_MS;
  while (!callResults.has(id) && Date.now() < end && !signal.aborted) await new Promise((r) => setTimeout(r, BATCH_RESULT_POLL_MS));
  return callResults.get(id);
}

/**
 * A batch of the main agent's calls (step 6 §3.1, §4.11): PostToolBatch asks the core (`batch`) with each call's digests
 * (its whole input and result, normalized), whether it failed, the class the core gave it at the gate, and its target for
 * a read. The reply's `context`, a loop note, is added before the next model call (H5). A sub-agent's batch is not sent:
 * the loop rules read the main agent's calls.
 */
export const batch: HookCallback = async (input, _toolUseID, { signal }) => {
  const h = input as PostToolBatchHookInput;
  if (closed || h.agent_id) return {};
  const calls: object[] = [];
  for (const c of h.tool_calls ?? []) {
    const action = callActions.get(c.tool_use_id);
    if (!action) continue;
    const seen = await resultOf(c.tool_use_id, signal);
    calls.push({
      call_id: c.tool_use_id, class: action.class, ...(action.class === 'read' ? { path: action.target } : {}),
      input_sha256: digestOf(c.tool_input), result_sha256: digestOf(c.tool_response ?? seen?.content), error: seen?.is_error === true,
    });
    callActions.delete(c.tool_use_id);
    callResults.delete(c.tool_use_id);
  }
  if (!calls.length) return {};
  const r = await peer.request('batch', { calls }, { signal, onAbort: () => ({}) });
  return typeof r.context === 'string' && r.context ? { hookSpecificOutput: { hookEventName: 'PostToolBatch' as const, additionalContext: r.context } } : {};
};

/**
 * The session started again after a compaction (SessionStart, source `compact`; step 6 §3.1, §4.12): the core is asked
 * (`compacted`, with the compaction's counts when its report came first), and its reply's `context`, the core's brief, is
 * added before the next model call.
 */
export const compacted: HookCallback = async (_input, _toolUseID, { signal }) => {
  if (closed) return {};
  compactedAsked++;
  const counts = compactions >= compactedAsked ? boundary : null;
  boundary = null;
  const r = await peer.request('compacted', { ...(counts ?? {}) }, { signal, onAbort: () => ({}) });
  return typeof r.context === 'string' && r.context ? { hookSpecificOutput: { hookEventName: 'SessionStart' as const, additionalContext: r.context } } : {};
};

/** The capabilities this session reports (`ready.caps`): the controls' report, but for what step 6 builds here, which a
 *  task's session reports as it does it (M6.2, M6.6): its settle gate is the Stop hook where the core decides turn ends
 *  (`init.settle`), and PostToolBatch and SessionStart give the contexts after a batch and after a compaction in every
 *  task. The doctor's probe (no `cfg`) starts no session hooks and narrows none of them. */
function sessionCaps(off: readonly string[], cfg?: Init): object {
  const caps = reportedCaps(off) as Record<string, unknown>;
  delete caps.settle;
  delete caps.batch_context;
  delete caps.compaction_context;
  if (!cfg) return caps;
  return { ...caps, ...(cfg.settle ? { settle: { kind: 'native' } } : {}), batch_context: 'native', compaction_context: 'native' };
}

/** canUseTool's answer to the core's reply. A question is answered only with the user's answers (`answer`), never by
 *  a plain allow. */
function permissionOf(toolName: string, input: Record<string, unknown>, r: ToolCallReply): PermissionResult {
  if (r.verdict !== 'allow') return { behavior: 'deny', message: r.message || 'Denied by Secure ADE policy' };
  if (toolName !== QUESTION_TOOL) return { behavior: 'allow' };
  return r.answer ? questionAnswer(input, r.answer) : { behavior: 'deny', message: NO_ANSWER };
}

/** Races `p` against `ms`; a promise that does not settle in time rejects. */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('no answer in time')), ms)));
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** The session's handshake (§3.3): what it can be asked for (its initialize answer) and whether Claude Code took the
 *  task's settings, as `ready`. A task whose settings were dropped would run without the controls it was started
 *  with: it ends before its first model request (`host.settings_rejected`). A runtime without `getSettings` (not in
 *  the SDK's typings), or one that does not answer in time, is `unchecked`, and the task goes on. */
async function ready(cfg: Init, q: Query) {
  let models: unknown = [];
  let version = cfg.runtime.version;
  try {
    const initialized = await within(q.initializationResult(), SETTINGS_CHECK_MS);
    models = initialized.models;
    version = (initialized as { claude_code_version?: string }).claude_code_version ?? version;
  } catch {
    // An initialize answer that does not come lists no models; the task goes on.
  }
  let applied: 'ok' | 'rejected' | 'unchecked' = 'unchecked';
  const getSettings = (q as any).getSettings;
  if (typeof getSettings === 'function') {
    try {
      applied = settingsState(await within(getSettings.call(q), SETTINGS_CHECK_MS));
    } catch {
      // No answer: unchecked.
    }
  }
  out({
    type: 'ready', protocol: PROTOCOL, runtime: { id: cfg.runtime.id, version }, caps: sessionCaps(cfg.restrictions.off, cfg), models: modelRows(models), applied: { controls: applied },
    isolation: { loads: loadsOf(cfg).loads },
  });
  if (applied === 'rejected') {
    out({ type: 'fatal', code: HOST.settingsRejected, message: HOST.settingsRejected });
    abort.abort();
    process.exit(1);
  }
  settingsChecked();
}

/** The context window's use (no model request), after each turn and, while a turn runs, at most every
 *  CONTEXT_REFRESH_MS; a failure is not reported. */
let contextAt = 0;
function reportContext(q: Query) {
  contextAt = Date.now();
  q.getContextUsage({ detail: 'summary' }).then((c) => emit(contextEvent(c)), () => {});
}

/** The core's commands run one at a time, in the order they arrive; an interrupt does not wait for them (shared
 *  requests.ts). Each is answered with one `reply`: its data, or the SDK's error. */
function onCommand(m: Command) {
  peer.command(m.id, m.op === 'interrupt', () => runCommand(m));
}

async function runCommand(m: Command): Promise<object | undefined> {
  if (!q) throw new Error('not started');
  switch (m.op) {
    case 'set_effort':
      await q.applyFlagSettings(flagSettings({ effort: m.effort ?? null, ultracode }));
      return undefined;
    case 'set_fast':
      await q.applyFlagSettings(flagSettings({ fast: !!m.fast, ultracode }));
      return undefined;
    case 'set_workflows': {
      // The policy holds the core's word at once; the session's flags follow it from now on.
      ultracode = !!m.workflows?.on;
      await q.applyFlagSettings(flagSettings({ ultracode }));
      // Workflows off: the ones that run stop with them.
      for (const id of m.workflows?.stop ?? []) await q.stopTask(id);
      return undefined;
    }
    case 'set_model':
      // Claude Code checks the model with a request of its own first, then uses it from the next request.
      await q.setModel(m.model);
      return undefined;
    case 'interrupt': {
      const s = q;
      interrupting ??= s.interrupt().then((receipt) => interruptData(receipt, sentUuids, live)).finally(() => (interrupting = null));
      return interrupting;
    }
    case 'stop_background':
      await q.stopTask(String(m.background_id));
      return undefined;
    case 'context':
      return contextData(await q.getContextUsage({ detail: 'summary' }));
    default:
      throw new Error(COMMAND_UNKNOWN);
  }
}

/** The doctor's probe (docs/runtime-spec.md §5.1 "Probe", §11.2; E2): Claude Code started with a prompt stream that
 *  yields nothing, so no model request is made; its initialize answer (the version and its models, W1) and the account
 *  it would use, as `ready`, then the adapter exits. A failure is said in Claude Code's own words: the doctor shows
 *  them. */
async function probe(cfg: Init) {
  try {
    const session = query({
      prompt: (async function* (): AsyncIterable<SDKUserMessage> {})(),
      options: {
        cwd: cfg.cwd,
        env: { ...agentEnv(cfg), ...PROBE_ENV },
        pathToClaudeCodeExecutable: cfg.runtime.exe,
        settingsDelivery: 'initialize',
        persistSession: false,
        settingSources: loadsOf(cfg).sources,
        strictMcpConfig: loadsOf(cfg).strictMcp,
        permissionMode: 'default',
        abortController: abort,
        stderr: (data: string) => process.stderr.write(cfg.auth.mode === 'gateway' ? data.replaceAll(cfg.auth.token, '[task-token]') : data),
      },
    });
    const initialized = await session.initializationResult();
    const account = await session.accountInfo();
    out({
      type: 'ready', protocol: PROTOCOL,
      runtime: { id: cfg.runtime.id, version: (initialized as { claude_code_version?: string }).claude_code_version ?? cfg.runtime.version },
      caps: sessionCaps([]), models: modelRows(initialized.models), account: accountOf(account), isolation: { loads: loadsOf(cfg).loads },
    });
    abort.abort();
    process.exit(0);
  } catch (e: any) {
    const said = String(e?.message ?? e);
    out({ type: 'fatal', code: HOST.runtimeFailed, message: cfg.auth.mode === 'gateway' ? said.replaceAll(cfg.auth.token, '[task-token]') : said });
    process.exit(1);
  }
}

async function run(cfg: Init) {
  const scrub = (data: string) => (cfg.auth.mode === 'gateway' ? data.replaceAll(cfg.auth.token, '[task-token]') : data);
  const session = query({
    prompt: prompts(cfg.prompt.text),
    options: {
      cwd: cfg.cwd,
      model: cfg.model.id,
      env: agentEnv(cfg),
      // The user's own Claude Code (the SDK is installed without its optional binary, §11.4), its settings over stdin
      // (W2: no settings on the command line, no deprecation warning), and no session written to disk (hard-wiring
      // S14).
      pathToClaudeCodeExecutable: cfg.runtime.exe,
      settingsDelivery: 'initialize',
      persistSession: false,
      // Only the setting sources the task's profile lets load whole (§4.2 `isolation`; none in gateway mode): a
      // repository's .claude/settings.json can run commands through hooks without asking. Project memory comes from the
      // core instead (the system text, memory_search).
      settingSources: loadsOf(cfg).sources,
      // MCP servers but the app's own only where the profile lets them load (the project's .mcp.json, the user's).
      strictMcpConfig: loadsOf(cfg).strictMcp,
      permissionMode: 'default',
      abortController: abort,
      // The tools of every class the core asked to switch off (init.restrictions): the web tools without web access,
      // Workflow without ultracode, the file tools in a read-only task (controls.ts CLASS_TOOLS).
      disallowedTools: disallowedTools(cfg.restrictions.off),
      // The task's controls as the core resolved them: effort (none: the model's default), summarized thinking or none,
      // and the inline settings layer (ultracode, the role's effort cap, fast mode).
      ...(cfg.controls.effort ? { effort: cfg.controls.effort } : {}),
      thinking: thinkingOption(cfg.controls),
      settings: sdkSettings(cfg.controls),
      maxTurns: cfg.limits.max_turns ?? undefined,
      maxBudgetUsd: cfg.limits.max_spend_usd ?? undefined,
      // Only Secure ADE's own tools; no user or repository MCP servers are loaded.
      mcpServers: { [APP_SERVER]: appTools(cfg.app_tools) },
      systemPrompt: { type: 'preset', preset: 'claude_code', append: cfg.system_append },
      stderr: (data: string) => process.stderr.write(scrub(data)),
      // 'block': if the hook fails (throws, times out), the call is refused, never let through. The Stop hook only when the
      // core decides turn ends, with its timeout (no onFailure: Claude Code ignores it on Stop, a failed Stop hook lets the
      // stop happen, H4). The context after a batch and after a compaction (step 6 M6.6): a hook that fails adds nothing.
      hooks: {
        PreToolUse: [{ hooks: [gate], timeout: 120, onFailure: 'block' }],
        ...(cfg.settle ? { Stop: [{ hooks: [settle], timeout: cfg.settle.timeout_s }] } : {}),
        PostToolBatch: [{ hooks: [batch], timeout: CONTEXT_HOOK_TIMEOUT_S }],
        SessionStart: [{ matcher: 'compact', hooks: [compacted], timeout: CONTEXT_HOOK_TIMEOUT_S }],
      },
      // What Claude Code itself wants an answer for. Its own reasons (a blocked path, why it asks) go to the core too:
      // they can only make the core's answer narrower. A call Claude Code gives up on (a stopped subagent, an ended
      // turn) is withdrawn (`cancel`), and the core takes its card down.
      canUseTool: async (toolName, input, { signal, blockedPath, decisionReason, toolUseID, agentID }) => {
        if (closed) return { behavior: 'deny', message: 'Task stopped' };
        const doubt = blockedPath !== undefined || decisionReason !== undefined ? { runtime_doubt: { ...(blockedPath !== undefined ? { path: blockedPath } : {}), ...(decisionReason !== undefined ? { reason: decisionReason } : {}) } } : {};
        const r = (await peer.request('tool_call', { call_id: toolUseID, tool: toolName, input, phase: 'ask', can_wait: true, ...doubt, ...(agentID ? { agent: { id: agentID } } : {}) }, {
          signal, onAbort: () => ({ verdict: 'deny', message: 'Aborted' }),
        })) as ToolCallReply;
        return permissionOf(toolName, input, r);
      },
    },
  });
  q = session;
  void ready(cfg, session);
  let background = 0;
  for await (const m of session) {
    background = liveBackground(m, background);
    live = liveTasks(m, live);
    const events = translate(m, background);
    if (events.length) flushTokens();
    for (const ev of events) emit(ev);
    if (m.type === 'result' || (m.type === 'assistant' && Date.now() - contextAt > CONTEXT_REFRESH_MS)) reportContext(session);
  }
  process.exit(0);
}
