// Task controls and what Claude Code reports, the Claude adapter's side (docs/controls-spec.md §2.4, §3.2, §4.1;
// docs/runtime-spec.md §5.1). The core resolves a task's effort, thinking, fast mode and workflows when the task
// starts (crates/ade-core/src/controls.rs) and sends them in `init.controls`; this file turns them into Claude Code's
// options, and turns what the SDK reports (thinking, background tasks, usage, a turn's end, the capability report)
// into host protocol v2 events (docs/host-protocol-v2.md). No imports: tests load it directly
// (tests/adapter-framing.test.mjs).

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** `init.controls` (lib.rs `spawn_adapter`). */
export type Controls = {
  /** null: no effort option, the model's own default. */
  effort: Effort | null;
  /** The role's cap: Claude Code keeps every request of the task at or below it. */
  max_effort: Effort | null;
  thinking: 'adaptive' | 'off';
  fast: boolean;
  /** Ultracode, and how many workflow agents may be in flight at once. */
  workflows: { on: boolean; max_agents: number };
  /** Background work may outlive a turn (false in a pipeline stage, background.ts STAGE_ENV). */
  background: boolean;
};

/** How often a running thinking-token estimate is passed on, at most (ms). */
export const THINKING_TOKENS_MS = 250;
/** How often one background task's progress is passed on, at most (ms). */
export const SUBTASK_PROGRESS_MS = 500;
/** A context report after an assistant message when the last one is older than this (ms). */
export const CONTEXT_REFRESH_MS = 20_000;
/** How long the settings check may take before the task goes on without its answer (ms). */
export const SETTINGS_CHECK_MS = 10_000;

/** The inline settings layer (Options.settings): what the task's controls say, and nothing else. */
export function sdkSettings(c: Controls) {
  return {
    // Ultracode is a choice made when the task starts, never a keyword in a message.
    workflowKeywordTriggerEnabled: false,
    ...(c.workflows.on ? { ultracode: true } : {}),
    ...(c.max_effort ? { maxEffortLevel: c.max_effort } : {}),
    ...(c.fast ? { fastMode: true } : {}),
  };
}

/** Options.thinking: summarized thinking, or none. */
export function thinkingOption(c: Controls): { type: 'adaptive'; display: 'summarized' } | { type: 'disabled' } {
  return c.thinking === 'off' ? { type: 'disabled' } : { type: 'adaptive', display: 'summarized' };
}

/** Claude Code's tools of each class this adapter can switch off at launch (docs/runtime-spec.md §5.1; the entry's
 *  `gate.switch_off`, Appendix D.1): the classes `init.restrictions.off` names leave the session's tool surface. */
export const CLASS_TOOLS: Readonly<Record<string, readonly string[]>> = {
  write: ['Write'],
  edit: ['Edit', 'NotebookEdit'],
  run_command: ['Bash', 'PowerShell', 'Monitor'],
  web_fetch: ['WebFetch'],
  web_search: ['WebSearch'],
  workflow: ['Workflow'],
};

/** `init.restrictions` (docs/runtime-spec.md §3.4). */
export type Restrictions = { off: string[]; contain: string[] };

/** Options.disallowedTools: the tools of every class the core asked to switch off (today's web tools without web
 *  access and `Workflow` without ultracode, F37, among them). */
export function disallowedTools(off: readonly string[]): string[] {
  return off.flatMap((c) => (Object.hasOwn(CLASS_TOOLS, c) ? CLASS_TOOLS[c] : []));
}

/** What of `init.restrictions` this adapter cannot apply, in words, or null: a class it cannot switch off, or anything to
 *  contain (Claude Code refuses no class by itself). The task then does not start (`host.restriction_failed`, §2.3). */
export function restrictionRefused(r: Restrictions): string | null {
  const cannot = r.off.filter((c) => !Object.hasOwn(CLASS_TOOLS, c));
  if (cannot.length) return `this adapter cannot switch off ${cannot.join(', ')}`;
  if (r.contain.length) return `this adapter cannot contain ${r.contain.join(', ')}`;
  return null;
}

/** The session's capabilities as `ready.caps` reports them (docs/runtime-spec.md §2.2: a report only narrows the
 *  entry's): the classes switched off at the core's request, and what this adapter does not do yet: no Stop hook, no
 *  context after a batch of calls or a compaction (step 6). */
export function reportedCaps(off: readonly string[]): object {
  return {
    gate: { coverage: Object.fromEntries(off.map((c) => [c, 'off'])) },
    settle: { kind: 'none' },
    batch_context: 'none',
    compaction_context: 'none',
  };
}

/** The environment the controls add to Claude Code's. A third party (`thirdParty`) also gets its model for the
 *  aliases subagents and workflow agents name, and its context window. */
export function controlsEnv(c: Controls, thirdParty: boolean, model: string, contextWindow: number | null | undefined): Record<string, string> {
  return {
    CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS: String(c.workflows.max_agents),
    ...(thirdParty ? { ANTHROPIC_DEFAULT_FABLE_MODEL: model, CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL: model } : {}),
    ...(thirdParty && contextWindow ? { CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(contextWindow) } : {}),
  };
}

const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0);
const str = (x: unknown): string | undefined => (typeof x === 'string' ? x : undefined);

/** Token counts in v2's units (docs/host-protocol-v2.md "Units of tokens"): Anthropic's, which Claude Code reports. */
export type Tokens = { input: number; output: number; cache_read: number; cache_write: number; cache_write_1h: number };

/** The model Claude Code names on the assistant messages it writes itself, which no model answered: an API error
 *  ("API Error: 400 …"), a command's report (the SDK's bridge, `Qr="<synthetic>"`). */
export const SYNTHETIC_MODEL = '<synthetic>';

/** One response's usage, from an assistant message of the SDK (a response arrives as one message per content block,
 *  each with its id and the usage its stream started with; the core counts it once by `response_id`). Claude Code's
 *  per-response output counts are not final: they arrive whole only in the turn's totals. null when the message
 *  carries no usage, and for a message Claude Code wrote itself (`SYNTHETIC_MODEL`): no model was asked, so it is no
 *  request and costs nothing. */
export function usageEvent(m: any): object | null {
  const u = m?.message?.usage;
  const id = str(m?.message?.id);
  if (!u || typeof u !== 'object' || !id || m.message.model === SYNTHETIC_MODEL) return null;
  const agent = str(m.agent_id);
  return {
    kind: 'usage',
    response_id: id,
    ...(str(m.message.model) ? { model: m.message.model } : {}),
    // A subagent's messages name it; the main agent's do not.
    ...(agent ? { agent: { id: agent } } : {}),
    tokens: {
      input: num(u.input_tokens), output: num(u.output_tokens), cache_read: num(u.cache_read_input_tokens),
      cache_write: num(u.cache_creation_input_tokens), cache_write_1h: num(u.cache_creation?.ephemeral_1h_input_tokens),
    },
    final: false,
    fast: u.speed === 'fast',
  };
}

/** One model's running totals of a result's `modelUsage`. */
function tokensOf(m: any): Tokens {
  return {
    input: num(m?.inputTokens), output: num(m?.outputTokens), cache_read: num(m?.cacheReadInputTokens),
    cache_write: num(m?.cacheCreationInputTokens), cache_write_1h: num(m?.cacheCreationEphemeral1hInputTokens),
  };
}

/** The SDK's running totals of every model the session used (a result's `modelUsage`), summed. */
export function usageTotal(modelUsage: unknown): Tokens {
  const t: Tokens = { input: 0, output: 0, cache_read: 0, cache_write: 0, cache_write_1h: 0 };
  for (const m of Object.values(modelUsage && typeof modelUsage === 'object' ? modelUsage : {})) {
    const x = tokensOf(m);
    for (const k of Object.keys(t) as (keyof Tokens)[]) t[k] += x[k];
  }
  return t;
}

/** The same totals per model. */
export function usageByModel(modelUsage: unknown): Record<string, Tokens> {
  return Object.fromEntries(Object.entries(modelUsage && typeof modelUsage === 'object' ? modelUsage : {}).map(([model, m]) => [model, tokensOf(m)]));
}

/** The adapter's code for a model request that failed: the window says it in its words (catalog key
 *  `host.api_error`), with Claude Code's own words under it. */
export const API_ERROR_CODE = 'host.api_error';

/** Claude Code's message for a model request that failed (the SDK marks it with `error`, its SDKAssistantMessageError):
 *  one `error` event, the adapter's code and Claude Code's words (its text, "API Error: 400 …"), in place of a text
 *  event that would read as the agent's own words. null: not such a message. */
export function apiErrorEvent(m: any): object | null {
  if (m?.type !== 'assistant' || typeof m.error !== 'string') return null;
  const said = (m.message?.content ?? []).filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text as string);
  return { kind: 'error', code: API_ERROR_CODE, message: said.join('\n') };
}

/** The thinking of the main agent in an assistant message: one event per block, its text as the model wrote it (the
 *  window shows it as plain text). A subagent's thinking is not shown. */
export function thinkingEvents(m: any): object[] {
  if (m?.parent_tool_use_id) return [];
  const out: object[] = [];
  for (const b of m?.message?.content ?? []) {
    if (b?.type === 'thinking') out.push({ kind: 'thinking', text: str(b.thinking) ?? '' });
    else if (b?.type === 'redacted_thinking') out.push({ kind: 'thinking', text: '', redacted: true });
  }
  return out;
}

/** Claude Code's kinds of background task in v2's (docs/host-protocol-v2.md `background`); any other is `other`. */
export const BACKGROUND_TYPES: Readonly<Record<string, string>> = { local_agent: 'agent', local_workflow: 'workflow', local_bash: 'command', monitor: 'monitor' };
/** How a background task ended, from a `task_updated` patch's status: the ones that are an ending. */
export const BACKGROUND_ENDINGS: Readonly<Record<string, string>> = { completed: 'completed', failed: 'failed', killed: 'stopped' };

const backgroundType = (t: unknown): string => BACKGROUND_TYPES[String(t)] ?? 'other';

/** A background task's events (`task_started`, `task_progress`, `task_updated`, `task_notification`,
 *  `background_tasks_changed`) as v2's `background` and `background_live`. null: not one of them. */
export function backgroundEvent(m: any): object | null {
  if (m?.type !== 'system') return null;
  const u = m.usage && typeof m.usage === 'object' ? m.usage : null;
  const counts = u ? { tokens: u.total_tokens, tool_uses: u.tool_uses, duration_ms: u.duration_ms } : {};
  switch (m.subtype) {
    case 'task_started':
      return {
        kind: 'background', state: 'started', id: m.task_id, type: backgroundType(m.task_type), label: m.description ?? '',
        agent_kind: m.subagent_type, workflow: m.workflow_name, call_id: m.tool_use_id, background: m.is_backgrounded,
      };
    case 'task_progress':
      return {
        kind: 'background', state: 'progress', id: m.task_id, label: m.description, last_tool: m.last_tool_name, ...counts,
        // A workflow's agents, when Claude Code reports them (not in the SDK's typings).
        ...(Array.isArray(m.workflow_progress) ? { agents: m.workflow_progress.map((a: any) => ({ id: a?.agentId, label: a?.label, state: a?.state })) } : {}),
      };
    case 'task_updated': {
      const ending = BACKGROUND_ENDINGS[String(m.patch?.status)];
      return { kind: 'background', state: 'progress', id: m.task_id, label: m.patch?.description, ...(ending ? { status: ending } : {}) };
    }
    case 'task_notification':
      return { kind: 'background', state: 'ended', id: m.task_id, status: m.status, summary: m.summary ?? '', ...counts };
    case 'background_tasks_changed':
      return { kind: 'background_live', ids: (m.tasks ?? []).filter((t: any) => !t?.ambient).map((t: any) => t?.task_id) };
    default:
      return null;
  }
}

/** A message Claude Code itself shows the user (`notification`, `informational`). */
export function noticeEvent(m: any): object | null {
  if (m?.type !== 'system') return null;
  if (m.subtype === 'notification') return { kind: 'notice', text: str(m.text) ?? '' };
  if (m.subtype === 'informational') return { kind: 'notice', text: str(m.content) ?? '' };
  return null;
}

/** Claude Code's `api_retry` as v2's `retry`; `resets_at` (ISO 8601) while it waits for an account's usage limit. */
export function retryEvent(m: any): object | null {
  if (m?.type !== 'system' || m.subtype !== 'api_retry') return null;
  const resets = m.usage_limit?.resets_at;
  return {
    kind: 'retry', attempt: m.attempt, max: m.max_retries,
    ...(typeof m.error_status === 'number' ? { status: m.error_status } : {}),
    ...(typeof m.retry_delay_ms === 'number' ? { delay_ms: m.retry_delay_ms } : {}),
    ...(typeof resets === 'number' ? { resets_at: new Date(resets * 1000).toISOString() } : {}),
  };
}

/** `getContextUsage({ detail: 'summary' })` as v2's `context` event. */
export function contextEvent(c: any): object {
  return { kind: 'context', used: c?.totalTokens, size: c?.maxTokens, percent: c?.percentage, compact_at: c?.autoCompactThreshold, model: c?.model };
}

/** The settings layer Claude Code applied, by its own account (`getSettings()`): 'ok' when it took the inline layer
 *  without an error, else 'rejected'. */
export function settingsState(s: any): 'ok' | 'rejected' {
  const sources: unknown[] = Array.isArray(s?.sources) ? s.sources : [];
  const flag = sources.some((x: any) => x === 'flagSettings' || x?.source === 'flagSettings');
  const errors = Array.isArray(s?.errors) && s.errors.length > 0;
  return flag && !errors ? 'ok' : 'rejected';
}

/** The models of the session's initialize answer as `ready.models`: each by the model id it stands for (an alias
 *  such as "opus" by the id it resolves to), once. */
export function modelRows(models: unknown): object[] {
  const out: { id: string; name?: string; efforts: string[]; fast?: boolean }[] = [];
  for (const m of Array.isArray(models) ? models : []) {
    const id = str(m?.resolvedModel) ?? str(m?.value);
    if (!id || out.some((r) => r.id === id)) continue;
    out.push({
      id, ...(str(m?.displayName) ? { name: m.displayName } : {}),
      efforts: m?.supportsEffort ? m?.supportedEffortLevels ?? [] : [],
      ...(typeof m?.supportsFastMode === 'boolean' ? { fast: m.supportsFastMode } : {}),
    });
  }
  return out;
}

/** The account the session would use (`accountInfo()`), as `ready.account`; its label (an email) never leaves the
 *  adapter. */
export function accountOf(a: any): { signed_in: boolean; kind: 'subscription' | 'api_key' | 'oauth' | 'unknown' } {
  const key = typeof a?.apiKeySource === 'string' && a.apiKeySource !== 'none';
  const token = typeof a?.tokenSource === 'string' && a.tokenSource !== 'none';
  return { signed_in: key || token, kind: key ? 'api_key' : token ? (a?.subscriptionType ? 'subscription' : 'oauth') : 'unknown' };
}

/** At most one event per key every `ms` (a running estimate, a task's progress). */
export class Throttle {
  ms: number;
  last = new Map<string, number>();
  constructor(ms: number) {
    this.ms = ms;
  }
  /** True when an event for `key` may go out at `now`, which then counts as its last. */
  ready(key: string, now: number): boolean {
    const at = this.last.get(key);
    if (at !== undefined && now - at < this.ms) return false;
    this.last.set(key, now);
    return true;
  }
}

/** Whether the SDK's iterator ending with an exception is the end Claude Code chose: after a result that stopped the
 *  session at a limit (`error_max_turns`, `error_max_budget_usd`), with no message from the user or the model since,
 *  the iterator throws (B7); that is no crash. */
export function limitEnd(lastResult: string | null, activitySince: boolean): boolean {
  return !activitySince && typeof lastResult === 'string' && lastResult.startsWith('error_max');
}

// ----- What a session loads of the user's and the repository's configuration (docs/runtime-spec.md §4.2, §3.7) -----

/** Claude Code's setting sources (the SDK's `SettingSource`). */
export type SettingSource = 'user' | 'project' | 'local';
/** Each setting source (the SDK's `settingSources`) and the parts of §4.2's `isolation` it brings: a source loads its
 *  settings with the hooks, MCP servers, skills, custom commands, context files (CLAUDE.md) and rules they name or sit
 *  beside, all together. */
export const SOURCE_PARTS: Readonly<Record<SettingSource, readonly string[]>> = {
  user: ['settings', 'hooks', 'mcp', 'skills', 'commands', 'context_files', 'rules'],
  project: ['settings', 'hooks', 'mcp', 'skills', 'commands', 'context_files', 'rules'],
  local: ['settings', 'hooks', 'mcp', 'context_files'],
};
/** The part the user's own sign-in is: Claude Code reads it where the adapter gives it no folder of the task's own, which
 *  is own-login mode (§5.1 "Environment": `CLAUDE_CONFIG_DIR` in gateway mode only). */
export const SIGN_IN = 'sign_in';
/** The part Claude Code's other switch keeps out, `strictMcpConfig`: every MCP server but the session's own (the app's
 *  tools), the project's `.mcp.json` and the servers in the user's own folder (~/.claude.json), which no setting source
 *  brings and which load with the user's folder in own-login mode (the SDK's typings). */
export const MCP = 'mcp';

/** What a session loads (§4.2 `isolation`, `ready.isolation`): each setting source whose every part the profile lets load
 *  (`init.runtime.isolation.loads`; a source cannot load part of what it brings), and the parts those bring; MCP servers
 *  but the session's own only where the profile lets them load (`strictMcp` otherwise), the user's own with the user's
 *  folder; the user's sign-in in own-login mode. */
export function isolation(loads: readonly string[], ownLogin: boolean): { sources: SettingSource[]; strictMcp: boolean; loads: string[] } {
  const sources = (Object.keys(SOURCE_PARTS) as SettingSource[]).filter((s) => SOURCE_PARTS[s].every((p) => loads.includes(p)));
  const strictMcp = !loads.includes(MCP);
  const parts = new Set(sources.flatMap((s) => SOURCE_PARTS[s]));
  if (ownLogin && !strictMcp) parts.add(MCP);
  return { sources, strictMcp, loads: [...(ownLogin ? [SIGN_IN] : []), ...parts] };
}

// ----- A turn's end (docs/runtime-spec.md §5.1 "Events") ----------------------------------------------------------

/** The result subtypes that name a turn's end of their own: the limits Claude Code enforces (§5.1). */
export const SUBTYPE_REASONS: Readonly<Record<string, string>> = { error_max_turns: 'limit_turns', error_max_budget_usd: 'limit_budget' };
/** Claude Code's terminal reasons (the result's `terminal_reason`, the SDK's `TerminalReason`) that name a turn's end:
 *  the user's interrupt (step 5 A5), and a conversation the model's window cannot hold (its compaction could not help:
 *  turn_end.reasons). */
export const TERMINAL_REASONS: Readonly<Record<string, string>> = { aborted_streaming: 'interrupted', aborted_tools: 'interrupted', prompt_too_long: 'limit_context' };
/** The stop reason of the turn's last response, as the result gives it (`stop_reason`), that names a turn's end: the
 *  model refused (Claude Code asks once more, then ends the turn with it and `system/model_refusal_no_fallback`). */
export const STOP_REASONS: Readonly<Record<string, string>> = { refusal: 'refused' };
/** The last assistant message's `error` (the SDK's `SDKAssistantMessageError`) that names the end of a turn an API error
 *  ended: the sign-in failed or ended; the model's answers stopped at their output limit after Claude Code's own
 *  recoveries ("Output token limit hit. Resume directly", three times). */
export const ERROR_REASONS: Readonly<Record<string, string>> = { authentication_failed: 'auth', max_output_tokens: 'limit_tokens' };

/** What the turn's messages said that its result does not: the last assistant message's `error`, and whether the last
 *  `api_retry` waited for an account's usage limit (when it ends, as ISO 8601). */
export type TurnSeen = { lastError: string | null; resetsAt: string | null };

/** A result as v2's `turn_end` (without `background_live`, `totals`, which the caller adds). `reason` by §5.1:
 *  `success` without `is_error` → completed; a limit's subtype (SUBTYPE_REASONS); a terminal reason that names the
 *  ending (TERMINAL_REASONS: an interrupt, the context window); the last response's stop reason (STOP_REASONS: a
 *  refusal); the last assistant message's error (ERROR_REASONS: the sign-in, the output limit); a retry that waited
 *  for an account's usage limit → quota (its `resets_at` goes along); anything else error. `detail` is Claude Code's own word for the ending: its terminal reason when it gives one (aborted_streaming,
 *  api_error, max_turns, …), else its subtype when that is not `success`; the window's turn line reads it as today's
 *  terminal reason. */
export function turnEnd(msg: any, seen: TurnSeen): { reason: string; is_error: boolean; detail?: string; resets_at?: string } {
  const subtype = String(msg?.subtype ?? '');
  const isError = !!msg?.is_error;
  const terminal = str(msg?.terminal_reason);
  const stop = str(msg?.stop_reason);
  let reason: string;
  let resets: string | null = null;
  if (subtype === 'success' && !isError) reason = 'completed';
  else if (SUBTYPE_REASONS[subtype]) reason = SUBTYPE_REASONS[subtype];
  else if (terminal && TERMINAL_REASONS[terminal]) reason = TERMINAL_REASONS[terminal];
  else if (stop && STOP_REASONS[stop]) reason = STOP_REASONS[stop];
  else if (seen.lastError && ERROR_REASONS[seen.lastError]) reason = ERROR_REASONS[seen.lastError];
  else if (seen.resetsAt) {
    reason = 'quota';
    resets = seen.resetsAt;
  } else reason = 'error';
  const detail = terminal ?? (subtype && subtype !== 'success' ? subtype : undefined);
  return { reason, is_error: isError, ...(detail ? { detail } : {}), ...(resets ? { resets_at: resets } : {}) };
}

// ----- Mid-task commands (docs/controls-spec.md §3.1, §4; docs/runtime-spec.md §5.1 "Commands") -----------------

/** Characters of the SDK's error text a failed command sends back (the core cuts it further). */
export const CONTROL_ERROR_CHARS = 300;

/** A change of the session's flag settings: the effort only when it changes (null: the model's default), fast mode
 *  only when it changes, ultracode always. */
export type FlagsMsg = { effort?: Effort | null; fast?: boolean; ultracode: boolean };

/** The flag settings for `applyFlagSettings`. `ultracode` always goes with them: an effort change sent without it
 *  turns ultracode off (sdk.d.ts, `applyFlagSettings`). */
export function flagSettings(m: FlagsMsg): { effortLevel?: Effort | null; fastMode?: boolean; ultracode: boolean } {
  return { ...(m.effort !== undefined ? { effortLevel: m.effort } : {}), ...(m.fast !== undefined ? { fastMode: m.fast } : {}), ultracode: m.ultracode };
}

/** One live background task as `background_tasks_changed` lists it. */
export type LiveTask = { task_id: string; task_type: string; ambient?: boolean };

/** The live background tasks after message `m` (the SDK sends the whole set each time). */
export function liveTasks(m: any, before: readonly LiveTask[]): LiveTask[] {
  if (m?.type !== 'system' || m.subtype !== 'background_tasks_changed') return before as LiveTask[];
  return (m.tasks ?? []).filter((t: any) => !t?.ambient && typeof t?.task_id === 'string').map((t: any) => ({ task_id: t.task_id, task_type: String(t.task_type ?? '') }));
}

/** The answer to an interrupt (v2 `{queued, running}`): how many messages this adapter sent that Claude Code still
 *  holds (it runs them next; uuids it reports that this adapter never sent are not counted), and the background
 *  commands that still run (an interrupt does not stop them, A5). */
export function interruptData(receipt: unknown, sent: ReadonlySet<string>, live: readonly LiveTask[]): { queued: number; running: { id: string; type: string }[] } {
  const queued = (receipt as { still_queued?: unknown })?.still_queued;
  return {
    queued: Array.isArray(queued) ? queued.filter((u) => typeof u === 'string' && sent.has(u)).length : 0,
    running: live.filter((t) => backgroundType(t.task_type) === 'command').map((t) => ({ id: t.task_id, type: 'command' })),
  };
}

/** `getContextUsage({ detail: 'summary' })` as a command's answer: the context event's fields. */
export function contextData(c: any): object {
  const { kind: _kind, ...data } = contextEvent(c) as { kind: string };
  return data;
}

/** Claude Code's tool that asks the user; the adapter never lets it run without answers. */
export const QUESTION_TOOL = 'AskUserQuestion';
/** What the model reads when a question was allowed without answers (never through Secure ADE). */
export const NO_ANSWER = 'No answer was given.';
/** How Claude Code joins the choices of one question in its answer (probe A1). */
export const ANSWER_JOIN = ', ';

/** The longest id of its own a question may carry (the core's `controls::QUESTION_ID_CHARS`). */
export const QUESTION_ID_CHARS = 100;

/** A question's id as the core reads it (runtime-spec §3.6, `controls::check_questions`): its own, a string of 1 to
 *  `QUESTION_ID_CHARS` characters without control characters, where it carries one; else its position. */
export function questionId(q: unknown, i: number): string {
  const own = (q as { id?: unknown } | null)?.id;
  const ok = typeof own === 'string' && own.length > 0 && [...own].length <= QUESTION_ID_CHARS && !/[\p{Cc}]/u.test(own);
  return ok ? own : String(i);
}

/** The core's answer (v2 `Answer`: by question id, which for Claude Code is the question's position unless a question
 *  carries an id of its own) in the form canUseTool gives back to `AskUserQuestion`: the questions echoed with
 *  `answers` keyed by each question's exact text, its labels and the user's own words joined with ", ", and the notes
 *  as `annotations` (probe A1). Claude Code knows a question by its text only, so the answers of two questions with one
 *  text (which only questions with ids of their own may have) are joined under it. */
export function questionAnswer(input: Record<string, unknown>, answer: { answers: { id: string; labels: string[]; other?: string; notes?: string }[] }) {
  const questions = Array.isArray(input.questions) ? input.questions : [];
  const answers: Record<string, string> = {};
  const annotations: Record<string, { notes: string }> = {};
  for (const a of answer.answers) {
    const at = questions.findIndex((q, i) => questionId(q, i) === a.id);
    const text = (questions[at] as { question?: unknown } | undefined)?.question;
    if (typeof text !== 'string') continue;
    const parts = [...a.labels, ...(a.other ? [a.other] : [])];
    if (parts.length) answers[text] = [...(Object.hasOwn(answers, text) ? [answers[text]] : []), ...parts].join(ANSWER_JOIN);
    if (a.notes) annotations[text] = { notes: Object.hasOwn(annotations, text) ? `${annotations[text].notes}${ANSWER_JOIN}${a.notes}` : a.notes };
  }
  return { behavior: 'allow' as const, updatedInput: { ...input, answers, ...(Object.keys(annotations).length ? { annotations } : {}) } };
}
