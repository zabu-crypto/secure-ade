// Task controls: the pure half (docs/controls-spec.md §8.1). No runtime imports, so Node loads this
// file directly (tests/controls.test.mjs). Everything here returns ids, keys and descriptors
// (`Txt`, `Msg`); no function returns a sentence, and no number is formatted here: an amount
// travels as `{ f: 'usd', v }` and the language's provider writes it (src/i18n). The one exception
// is a plan window's reset time (`resetTime`): the language's formats have no time of day yet.
//
// The types of §2 and §3 that the spec puts in src/api.ts are declared here for now: src/api.ts
// is being rewritten by another step, and milestone M5.4 moves them.
import type { ActionClass, Facets, RegText, TaskInfo } from './api';
import type { Msg, Shown, Txt, UiKey } from './i18n/types.ts';

// ---------------------------------------------------------------- types (to move to src/api.ts)

/** Reasoning effort, lowest first. An id, never shown as it is: its name is `effort.<id>.name`. */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type Thinking = 'adaptive' | 'off';
/** What a new task asks for (`NewTask.controls`). */
export type ControlsReq = { effort: Effort | null; thinking: Thinking | null; fast: boolean; ultracode: boolean };
/** `Manifest.controls`: what the task started with and the limits that hold for its whole life. */
export type Controls = {
  effort?: Effort; max_effort?: Effort; default_effort?: Effort; thinking: Thinking;
  fast: boolean; fast_ok: boolean; ultracode: boolean; max_agents: number;
};
/** USD per million tokens. */
export type Price = { input: number; output: number; cache_read?: number; cache_write?: number; cache_write_1h?: number };
export type CapsSource = 'table' | 'provider' | 'unknown';
/** What a model, on a provider, can be asked for. */
export type ModelCaps = {
  model: string;
  /** Levels the effort control offers. Empty: no effort is sent. */
  efforts: Effort[];
  default_effort: Effort | null;
  /** Choices of the thinking control. Empty: the provider gets no thinking field at all. */
  thinking: Thinking[];
  fast: boolean;
  ultracode: boolean;
  context_window: number | null;
  price: Price | null;
  source: CapsSource;
};
export type Usage = { input: number; output: number; cache_read: number; cache_write: number; cache_write_1h: number };
export type AgentUsage = { agent: string | null; requests: number; tokens: number; usd: number };
/** How a task's meter counts (runtime-spec §7.3; MR.6 controls.rs `MeterMode`): dollars (at the app's prices in
 *  gateway mode, the agent's own on its sign-in), a plan's tokens and windows (an own sign-in on a subscription: nobody
 *  is billed per token), tokens only (no cost reported, or one in another currency), or nothing reported yet. */
export type MeterBasis = 'usd' | 'plan' | 'tokens' | 'none';
/** One of a plan's usage windows (§3.5 `quota`), as the runtime named it: how much of it is used (percent), when it
 *  resets (an instant, as the runtime wrote it). */
export type QuotaWindow = { id: string; status?: string | null; used_percent?: number | null; resets_at?: string | null };
/** An amount the agent reported, in its currency, and whether it said it is an estimate. */
export type MeterCost = { amount: number; currency: string; estimate: boolean };
/** The currency the meter counts dollars in (host.rs `USD`). */
export const USD = 'USD';
/** The meter as the core holds it. */
export type MeterSnapshot = {
  requests: number; usage: Usage; tokens: number; usd: number; unpriced: number; estimated: number; aborted: number; in_flight: number;
  cap_usd: number | null; cap_tokens: number | null; exceeded: boolean;
  /** The main agent first (`agent: null`), then agents by first request; a last row `other`. */
  agents: AgentUsage[];
  /** MR.6 (runtime-spec §7.3): how the meter counts; the dollars are the agent's own report (own login, `agent_cost`), its
   *  estimate (`estimate`); a cost in another currency (`currency`); the runtime's own running total, for the cross-check
   *  line only (`crosscheck`); a plan's windows (`quota`). A core before MR.6 sends none of them, and step 5's views and
   *  tests build meters without them: absent, the meter counts dollars at the app's prices. */
  mode?: MeterBasis; agent_cost?: boolean; estimate?: boolean; currency?: string | null; crosscheck?: MeterCost | null;
  quota?: { windows?: QuotaWindow[] | null; plan?: string | null } | null;
};
/** `op`: one of `CONTROL_OPS`. `to`: an id (the level or `default`, `on`/`off`, the model, the subtask, `""`). */
export type Busy = { id: string; op: string; to: string; late: boolean };
/** The changes that hold a task's control lane while the agent process works on them (taskctl.rs
 *  `begin`): the catalog names each (`ctl.op.<op>`, the busy reason) and says when it failed
 *  (`task.failed.<op>`). */
export const CONTROL_OPS = ['effort', 'fast', 'ultracode', 'model', 'stop_subtask', 'context'] as const;
export type ControlOp = (typeof CONTROL_OPS)[number];
export const isControlOp = (x: unknown): x is ControlOp => typeof x === 'string' && (CONTROL_OPS as readonly string[]).includes(x);
/** The core's record of a task's controls right now. The dock renders this and nothing else. */
export type ControlState = {
  effort: Effort | null; max_effort: Effort | null; ceiling: Effort | null; thinking: Thinking;
  fast: boolean; fast_ok: boolean; fast_why: Msg | null; fast_state: string | null;
  ultracode: boolean; ultracode_ok: boolean; workflows_ok: boolean; max_agents: number;
  model: string; models: string[]; paused: boolean; locked: Msg | null; busy: Busy | null;
  seen_effort: Effort | null; seen_model: string | null; session_efforts: Effort[] | null;
};
/** An agent as the host named it and the core checked it. */
export type AgentRef = { id: string; kind?: string | null };
/** What the core read from a workflow script. Model text. */
export type WorkflowMeta = { name: string | null; description: string | null; bytes: number; sha256: string };
export type OptionView = { label: string; description: string; preview?: string | null };
export type QuestionView = { question: string; header: string; multi: boolean; options: OptionView[] };
export type AnswerReq = { question: string; labels: string[]; other?: string; notes?: string };
/** How the gateway shapes requests for a third-party service, and what it costs. */
export type WireOpts = {
  effort_levels?: Record<string, Effort[]>; thinking?: boolean | null; context_window?: number | null;
  ultracode?: boolean; prices?: Record<string, Price>;
};
/** The fields of a model request's net event (§2.2 `NetEvent::Model`) that the inspector's row
 *  reads. `provider` is the provider's id; the row is given its name. */
export type NetModelEvent = {
  provider: string; model: string | null;
  /** A subagent's or workflow agent's id; null for the main agent; "invalid" when the header did not parse. */
  agent: string | null;
  effort: Effort | null; changed: string[]; usage: Usage | null; usd: number | null; estimated: boolean; aborted: boolean;
};
/** The host's `context` event. */
export type ContextInfo = { used: number; max: number; percent?: number | null; auto_compact_at?: number | null; model?: string | null };
/** The fields of a role this step adds (`Role` in src/api.ts gains them). */
export type RoleControls = { default_effort: Effort | null; max_effort: Effort | null; fast: boolean; ultracode: boolean; max_agents: number };
/** What a role stored before this step loads with (the core's serde defaults, controls-spec §2.5):
 *  no default and no cap, neither mode, two workflow agents at once. `BLANK` of the role editor too. */
export const ROLE_CONTROLS_DEFAULT: RoleControls = { default_effort: null, max_effort: null, fast: false, ultracode: false, max_agents: 2 };
/** A role's five control fields, each the core's default where the role has none. */
export function roleControls(r: Partial<RoleControls>): RoleControls {
  const d = ROLE_CONTROLS_DEFAULT;
  return { default_effort: r.default_effort ?? d.default_effort, max_effort: r.max_effort ?? d.max_effort, fast: r.fast ?? d.fast, ultracode: r.ultracode ?? d.ultracode, max_agents: r.max_agents ?? d.max_agents };
}
/** `Manifest.controls` when the manifest has none: the core leaves it out when every value is its
 *  default (controls-spec §2.2, `Controls::is_default`). */
export const CONTROLS_DEFAULT: Controls = { thinking: 'adaptive', fast: false, fast_ok: false, ultracode: false, max_agents: ROLE_CONTROLS_DEFAULT.max_agents };
/** A call of a subagent or a workflow agent, as the core's own events name it (such calls have no
 *  step of their own, controls-spec §8.3 item 7). `id`: the core's request id. */
/** `action`: how the core classed the call (runtime-spec §8.5), where the row keeps it; a row without one is drawn as `other`. */
export type AgentAct = { id: string; tool: string; target: string; state: 'pending' | 'allow' | 'deny' | 'cancelled'; by: string; reason: Msg | string | null; action?: ActionLike | null };

// ---------------------------------------------------------------- effort

export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
export const isEffort = (x: unknown): x is Effort => typeof x === 'string' && (EFFORTS as readonly string[]).includes(x);
/** 1 … 5. */
export const effortRank = (e: Effort): number => EFFORTS.indexOf(e) + 1;
export const effortNameKey = (e: Effort) => `effort.${e}.name` as const;
/** The name of an effort setting: a level, or "default". */
export const effortName = (e: Effort | null | undefined): Txt => (e ? { k: effortNameKey(e) } : { k: 'ctl.effort.default' });

/** The highest level in `levels` that is not above `e` (after `cap`). null: none fits. */
export function fitEffort(e: Effort, cap: Effort | null, levels: readonly Effort[]): Effort | null {
  const top = Math.min(effortRank(e), cap ? effortRank(cap) : 5);
  let best: Effort | null = null;
  for (const l of levels) if (effortRank(l) <= top && (!best || effortRank(l) > effortRank(best))) best = l;
  return best;
}

/** Mirror of the core's `resolve_effort` (§4.2), for the composer's preview only: the request,
 *  else the role's default; lowered to the role's cap and to a level the model has. null: the
 *  host passes no effort and the model's own default applies. */
export function resolveEffort(requested: Effort | null, roleDefault: Effort | null, roleMax: Effort | null, levels: readonly Effort[]): Effort | null {
  const want = requested ?? roleDefault;
  return want ? fitEffort(want, roleMax, levels) : null;
}

export type EffortWhy =
  | 'ctl.caps.loading.tip' | 'ctl.effort.unsent.tip' | 'ctl.effort.not_offered.tip' | 'ctl.effort.not_listed.tip'
  | 'ctl.effort.above_role.tip' | 'ctl.effort.session.tip' | 'ctl.effort.runtime.tip';
/** One stop of the effort rail. `offered`: it can be chosen. `why`: the key that says why not, or
 *  (with `offered`) the remark the stop carries. `ctl.effort.above_role.tip` takes `role` and
 *  `cap`, `ctl.effort.runtime.tip` the runtime's name, which the component has. */
export type EffortChoice = { level: Effort; offered: boolean; why: EffortWhy | null };

/** `runtime`: the levels the task's runtime takes (runtime-spec §2.4: `effort.levels` ∩ the model's); a level the model
 *  has and the runtime does not is off, and says so. Absent: every level (a runtime that does not say). */
export function effortChoices(caps: ModelCaps | null, maxEffort: Effort | null, sessionEfforts?: readonly Effort[] | null, runtime?: readonly Effort[] | null): EffortChoice[] {
  return EFFORTS.map((level): EffortChoice => {
    if (!caps) return { level, offered: false, why: 'ctl.caps.loading.tip' };
    if (!caps.efforts.length) return { level, offered: false, why: 'ctl.effort.unsent.tip' };
    // a third party lists its levels in the settings; a first-party model either has a level or not
    if (!caps.efforts.includes(level)) return { level, offered: false, why: caps.source === 'provider' ? 'ctl.effort.not_listed.tip' : 'ctl.effort.not_offered.tip' };
    if (runtime && !runtime.includes(level)) return { level, offered: false, why: 'ctl.effort.runtime.tip' };
    if (maxEffort && effortRank(level) > effortRank(maxEffort)) return { level, offered: false, why: 'ctl.effort.above_role.tip' };
    // the session did not report it for its model: dimmed, and it can still be chosen
    if (sessionEfforts && !sessionEfforts.includes(level)) return { level, offered: true, why: 'ctl.effort.session.tip' };
    return { level, offered: true, why: null };
  });
}

/** Why a level above the role's cap cannot be chosen: by the role's saved name when the caller has
 *  it; else the core's own sentence, which names no role (never "the role  allows up to High"). */
export function capReason(roleName: string | null | undefined, cap: Effort): Txt | Msg {
  const name = typeof roleName === 'string' ? roleName.trim() : '';
  return name ? { k: 'ctl.effort.above_role.tip', p: { role: name, cap: effortName(cap) } } : { code: 'task.ctl.effort_above_cap', args: { cap } };
}

/** What the effort control reads: a level's name; "default"; or "default (level)" once the gateway
 *  reported the level a default request really carried. */
export function effortLabel(effort: Effort | null, caps: ModelCaps | null, seenEffort: Effort | null): Txt {
  if (effort) return { k: effortNameKey(effort) };
  if (seenEffort && (!caps || caps.efforts.length > 0)) return { k: 'ctl.effort.default_as', p: { level: { k: effortNameKey(seenEffort) } } };
  return { k: 'ctl.effort.default' };
}

/** The composer's preview line for effort (§8.2 item 5): what the task will run at, and whether
 *  the role's cap lowered what was asked for. `thinkingOff`: the runtime's one knob is at its lowest
 *  level, thinking off (runtime-spec §2.4, pi), and no effort is sent. */
export function effortPreview(requested: Effort | null, role: Pick<RoleControls, 'default_effort' | 'max_effort'> | null, caps: ModelCaps | null, thinkingOff = false): Txt {
  if (thinkingOff) return { k: 'home.preview.effort', p: { level: { k: 'ctl.effort.off' } } };
  const want = requested ?? role?.default_effort ?? null;
  const got = resolveEffort(requested, role?.default_effort ?? null, role?.max_effort ?? null, caps?.efforts ?? []);
  const cap = role?.max_effort ?? null;
  if (want && got && cap && effortRank(want) > effortRank(cap)) return { k: 'home.preview.effort_capped', p: { level: effortName(got), cap: effortName(cap) } };
  return { k: 'home.preview.effort', p: { level: effortName(got) } };
}

/** Why a new task will not run at the level chosen in the composer: the role's cap, a level the model,
 *  the third-party service or the task's runtime lacks, or a service that takes no effort at all. */
export type EffortFitWhy = 'role' | 'model' | 'service' | 'runtime' | 'unsent';
/** The level a new task runs at for the level chosen in the composer (QA F4), by the rule of the
 *  preview (`effortPreview`) and of the core (`resolve_effort`, fitted to the levels the model and the
 *  runtime both take, runtime-spec §2.4): what the chip and the rail show, while the choice itself is
 *  kept (another role, service, model or runtime may take it as it is). `why`: why it differs, null
 *  when it runs as chosen. "default" and capabilities not known yet stay as they are. `runtime`: the
 *  levels the runtime takes; absent, every level. */
export function effortFit(chosen: Effort | null, roleMax: Effort | null, caps: ModelCaps | null, runtime?: readonly Effort[] | null): { runs: Effort | null; why: EffortFitWhy | null } {
  if (!chosen || !caps) return { runs: chosen, why: null };
  if (!caps.efforts.length) return { runs: null, why: 'unsent' };
  const runs = fitEffort(chosen, roleMax, runtime ? caps.efforts.filter((l) => runtime.includes(l)) : caps.efforts);
  if (runs === chosen) return { runs, why: null };
  if (roleMax && effortRank(chosen) > effortRank(roleMax)) return { runs, why: 'role' };
  // the model has the level and the runtime does not: the runtime is why
  return { runs, why: caps.efforts.includes(chosen) ? 'runtime' : caps.source === 'provider' ? 'service' : 'model' };
}
/** What the chip's tooltip and the rail say when the task will not run at the level chosen. `runtime`:
 *  the runtime's name, for a level it does not take. */
export function effortFitTip(chosen: Effort, fit: { runs: Effort | null; why: EffortFitWhy }, roleName: string, runtime = ''): Txt {
  const asked = effortName(chosen), runs = effortName(fit.runs);
  switch (fit.why) {
    case 'role': return { k: 'ctl.effort.adjusted.role', p: { asked, role: roleName, runs } };
    case 'model': return { k: 'ctl.effort.adjusted.model', p: { asked, runs } };
    case 'service': return { k: 'ctl.effort.adjusted.service', p: { asked, runs } };
    case 'runtime': return { k: 'ctl.effort.adjusted.runtime', p: { asked, runtime, runs } };
    case 'unsent': return { k: 'ctl.effort.adjusted.unsent', p: { asked } };
  }
}

// ---------------------------------------------------------------- fast mode, ultracode, cap mode

type RoleLike = { id: string; name: string } & Partial<RoleControls>;

/** Why fast mode cannot be switched on in the composer: the same three core messages a running
 *  task reports in `ControlState.fast_why`, so both say the same thing. null: it can. */
export function fastWhy(role: RoleLike | null, thirdParty: boolean, caps: ModelCaps | null): Msg | null {
  if (role && !role.fast) return { code: 'task.ctl.fast_role', args: { role: role.id } };
  if (thirdParty) return { code: 'task.ctl.fast_first_party' };
  if (caps && !caps.fast) return { code: 'task.ctl.fast_model' };
  return null;
}

/** Whether the model popover says that subagents keep the model the task started with (controls-spec §4.6): the Claude
 *  Code adapter points the models' alias variables at that model for any service but Anthropic, in gateway mode only
 *  (lib.rs `ProviderRef.third_party`; adapters/claude-code `thirdParty`). A task on the runtime's own sign-in (`pi`,
 *  `pi:anthropic`) sets none, and a runtime without subagents has none to keep. A task record without the runtime's
 *  capabilities is today's Claude Code, as `capsView` reads it. */
export function subagentsKeepModel(task: Pick<TaskInfo, 'auth' | 'provider' | 'runtime_caps'>): boolean {
  const subagents = task.runtime_caps ? !!task.runtime_caps.sub_agents?.supported : true;
  return task.auth !== 'own_login' && !!task.provider && task.provider !== 'anthropic' && subagents;
}

/** Why ultracode cannot be chosen in the composer: the first reason that applies. null: it can. */
export function ultracodeWhy(role: RoleLike | null, thirdParty: boolean, caps: ModelCaps | null): Txt | null {
  if (role && !role.ultracode) return { k: 'ctl.ultracode.role.tip', p: { role: role.name } };
  if (caps && !caps.ultracode) return thirdParty ? { k: 'ctl.ultracode.provider.tip' } : { k: 'ctl.ultracode.model.tip' };
  return null;
}

/** What a running task's fast switch says: why it cannot be switched on, else the host's last report. */
export function fastTip(c: Pick<ControlState, 'fast' | 'fast_ok' | 'fast_why' | 'fast_state'>): Txt | Msg {
  if (!c.fast_ok && c.fast_why) return c.fast_why;
  const state = c.fast_state === 'on' || c.fast_state === 'cooldown' || c.fast_state === 'off' ? c.fast_state : c.fast ? 'on' : 'off';
  return { k: `ctl.fast.state.${state}` };
}

/** What the dock's ⚡ shows (§8.3 item 1). `on`: lit. `refused`: switching it on is refused (it is
 *  off and `fast_ok` is false); switching off is never refused, it narrows. `why`: the core's
 *  reason whenever `fast_ok` is false, also while it is still on (after a model switch, until the
 *  core turns it off). `state`: the state line, which is never used as a reason. */
export function fastView(c: Pick<ControlState, 'fast' | 'fast_ok' | 'fast_why' | 'fast_state'>): { on: boolean; refused: boolean; why: Msg | null; state: Txt } {
  const s = c.fast_state === 'on' || c.fast_state === 'cooldown' || c.fast_state === 'off' ? c.fast_state : null;
  const state: Txt = { k: `ctl.fast.state.${c.fast ? (s === 'cooldown' ? 'cooldown' : 'on') : 'off'}` };
  return { on: c.fast, refused: !c.fast && !c.fast_ok, why: c.fast_ok ? null : c.fast_why ?? null, state };
}

/** Refusals of a change that the conversation already says (the core's note of `Controls.failed`):
 *  the control that was refused shows no second message for them. */
export const NOTED_FAILURES: ReadonlySet<string> = new Set(['task.ctl.failed']);

/** The agent process's codes whose error event carries the runtime's or its adapter's own words (`message`): a
 *  model request that failed, "API Error: 529 Overloaded" (QA F1); and runtime-spec Appendix A's codes, whose words
 *  say which protocol, why the program exited, the error itself (its sentence says they follow), which tools could
 *  not be switched off. The window says the code's sentence and shows the words under the runtime's label, as plain
 *  text. */
export const HOST_WORDS: ReadonlySet<string> = new Set(['host.api_error', 'host.protocol_major', 'host.runtime_failed', 'host.runtime_error', 'host.restriction_failed']);

/** What a change the agent process could not apply (`Controls.failed`: the core's `task.ctl.failed
 *  {detail}`) is called, by the change it was (`busy.op` of the record before): "the model switch did
 *  not take effect", the process's own words under it (QA F14). */
export const FAILED_KEYS: Readonly<Record<ControlOp, UiKey>> = {
  effort: 'task.failed.effort', fast: 'task.failed.fast', ultracode: 'task.failed.ultracode', model: 'task.failed.model',
  stop_subtask: 'task.failed.stop_subtask', context: 'task.failed.context',
};
/** null: a change of no known kind, said by the core's own sentence. */
export const failedKey = (op: string | null | undefined): UiKey | null => (isControlOp(op) ? FAILED_KEYS[op] : null);

/** How long the composer waits after the provider or the model changed before it asks what the model
 *  can be asked for (`model_caps`, §8.2): one question for a burst of clicks. */
export const CAPS_DEBOUNCE_MS = 200;

/** Turns a USD budget into a token cap when a model has no price (the core's UNPRICED_TOKENS_PER_USD). */
export const UNPRICED_TOKENS_PER_USD = 1_000_000;
export const tokenCapDefault = (budgetUsd: number): number => Math.round(budgetUsd * UNPRICED_TOKENS_PER_USD);

/** Mirror of §4.1 step 4: a task is capped in USD only when every model it may use has a price:
 *  its own, and the provider's fast (background) model. Otherwise it is capped in tokens. While
 *  the capabilities are still loading the answer is 'usd' (the controls are disabled then). */
export function capMode(caps: ModelCaps | null, fastCaps: ModelCaps | null): 'usd' | 'tokens' {
  if (!caps) return 'usd';
  return caps.price && (!fastCaps || fastCaps.price) ? 'usd' : 'tokens';
}

/** §8.2 item 6: the text would be a slash command or a file mention in Claude Code. Here it is text. */
export const needsPlainHint = (text: string): boolean => text.startsWith('/') || /@\S/.test(text);

/** Limits of the number boxes this step adds (the shape of `NumRule`, src/numfield.ts). */
export const TOKEN_CAP_RULE = { min: 10_000, max: 1_000_000_000, integer: true, step: 100_000 } as const;
export const WINDOW_RULE = { min: 8_000, max: 2_000_000, integer: true, step: 1_000 } as const;
/** Prices keep three decimals ($0.028 per million is a real price; two would round it to $0.03). */
export const PRICE_RULE = { min: 0, max: 10_000, step: 0.001 } as const;
export const AGENTS_RULE = { min: 1, max: 4, integer: true, step: 1 } as const;

// ---------------------------------------------------------------- questions

/** What the user has chosen for one question, as the card holds it. */
export type QPick = { labels: string[]; other: string; notes: string };
export const emptyPick = (): QPick => ({ labels: [], other: '', notes: '' });
const MAX_FREE_TEXT = 1000;
// control characters other than a line break never reach the core
const tidy = (s: string) => Array.from(s.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim()).slice(0, MAX_FREE_TEXT).join('');

/** One click on an option: a single-choice question takes it as its one choice (and drops the free
 *  text, which is its other choice), and a second activation of the chosen option changes nothing,
 *  as a radio button does; a multiple-choice one toggles it. */
export function pickOption(q: QuestionView, pick: QPick, label: string): QPick {
  if (!q.options.some((o) => o.label === label)) return pick;
  if (!q.multi) return pick.labels.length === 1 && pick.labels[0] === label && !pick.other ? pick : { ...pick, labels: [label], other: '' };
  return { ...pick, labels: pick.labels.includes(label) ? pick.labels.filter((l) => l !== label) : [...pick.labels, label] };
}
/** Typing a free answer: in a single-choice question it takes the place of the chosen option. */
export function pickOther(q: QuestionView, pick: QPick, text: string): QPick {
  return { ...pick, other: text, labels: !q.multi && text.trim() ? [] : pick.labels };
}

/** The answers as the core takes them (`answer_question`): labels in the options' order, the free
 *  text and the notes trimmed. A question without a choice and without notes is left out. */
export function answerPayload(questions: readonly QuestionView[], picks: readonly (QPick | undefined)[]): AnswerReq[] {
  const out: AnswerReq[] = [];
  questions.forEach((q, i) => {
    const p = picks[i];
    if (!p) return;
    const all = q.options.map((o) => o.label).filter((l, n, a) => p.labels.includes(l) && a.indexOf(l) === n);
    const labels = q.multi ? all : all.slice(0, 1);
    const other = tidy(p.other), notes = tidy(p.notes);
    if (!labels.length && !other && !notes) return;
    out.push({ question: q.question, labels, ...(other ? { other } : {}), ...(notes ? { notes } : {}) });
  });
  return out;
}
/** At least one question has a choice or a free answer (the core asks for no more). */
export function answerable(questions: readonly QuestionView[], picks: readonly (QPick | undefined)[]): boolean {
  return answerPayload(questions, picks).some((a) => a.labels.length > 0 || !!a.other);
}

// ---------------------------------------------------------------- spend meter, context

const usd = (v: number): Shown => ({ f: 'usd', v });
const compact = (v: number): Shown => ({ f: 'compact', v });
/** The share of the cap at which the meter turns amber and the "near" note is written. */
export const METER_NEAR = 0.8;
/** 4.8 / 6 is 0.7999… in floating point: the line is crossed at 80% as a person reads it. */
const near = (ratio: number) => ratio >= METER_NEAR - 1e-9;

export type MeterMode = 'usd' | 'tokens' | 'nocap';
export const meterMode = (m: MeterSnapshot): MeterMode => (m.cap_usd != null ? 'usd' : m.cap_tokens != null ? 'tokens' : 'nocap');
/** Spent over the cap, 0 to 1 and beyond; null without a cap. A cap of 0 is full once anything is
 *  spent, and empty before. */
export function meterRatio(m: MeterSnapshot): number | null {
  const mode = meterMode(m);
  const of = (spent: number, cap: number) => (cap > 0 ? spent / cap : spent > 0 ? 1 : 0);
  if (mode === 'usd') return of(m.usd, m.cap_usd!);
  if (mode === 'tokens') return of(m.tokens, m.cap_tokens!);
  return null;
}
/** From this share of a token cap the meter reads the spent count finer, rounded down: 1,999,999
 *  of 2,000,000 reads 1.99M, never 2M. */
export const METER_FINE = 0.95;
/** The progress line under the meter: how full, and its tone (amber from 80%, refused when exceeded). */
export function meterBar(m: MeterSnapshot): { ratio: number | null; tone: 'ok' | 'near' | 'over' } {
  const ratio = meterRatio(m);
  return { ratio, tone: m.exceeded ? 'over' : ratio != null && near(ratio) ? 'near' : 'ok' };
}
/** True once, when the meter first passes 80% of its cap (the note `task.note.budget_near`). */
export function budgetNear(before: MeterSnapshot | null | undefined, now: MeterSnapshot): number | null {
  const r = meterRatio(now);
  if (r == null || !near(r)) return null;
  const was = before ? meterRatio(before) : null;
  return was != null && near(was) ? null : Math.min(100, Math.floor(r * 100 + 1e-7));
}

export function meterText(m: MeterSnapshot): Txt {
  const mode = meterMode(m);
  if (mode === 'usd') return { k: 'task.meter.usd', p: { spent: usd(m.usd), cap: { f: 'cap', v: m.cap_usd! } } };
  if (mode === 'tokens') {
    const r = meterRatio(m) ?? 0;
    // just under the cap the count reads finer and rounded down, so it never reads as the cap
    // (below 95% an ordinary rounding cannot reach it: one step of the last digit is under 5%)
    const fine = !m.exceeded && r >= METER_FINE;
    return { k: 'task.meter.tokens', p: { spent: fine ? { f: 'compact', v: m.tokens, d: 2, down: true } : compact(m.tokens), cap: compact(m.cap_tokens!) } };
  }
  // without a cap, and with requests that had no price, dollars would leave those out: the tokens are the whole figure
  if (m.unpriced > 0) return { k: 'task.tokens', p: { n: m.tokens } };
  return { k: 'task.meter.nocap', p: { spent: usd(m.usd) } };
}

const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const AGENT_KIND = /^[A-Za-z0-9_.:-]{1,64}$/;
const tail4 = (id: string) => id.slice(-4);

// ---------------------------------------------------------------- the meter by how it counts (runtime-spec §7.3, §8.4)

/** How a meter counts: as the core says; absent (a core before MR.6), dollars at the app's prices. */
export const meterBasis = (m: MeterSnapshot): MeterBasis => m.mode ?? 'usd';
/** A runtime's usage reports, as its capabilities declare them (§2.1 `usage`): per response, running totals, a cost. */
export type UsageCaps = { per_response?: boolean; totals?: boolean; quota?: boolean; cost?: string };
/** What a task that carries no capabilities reports (a core before MR.5: Claude Code's, every response and the totals). */
export const TODAY_USAGE: UsageCaps = { per_response: true, totals: true };

/** The header's figure (§8.4): dollars over the cap where the meter counts dollars (step 5's `meterText`); tokens on a
 *  plan (nobody is billed per token), where only tokens count, and before anything was reported. */
export const meterFigure = (m: MeterSnapshot): Txt => (meterBasis(m) === 'usd' ? meterText(m) : { k: 'task.tokens', p: { n: m.tokens } });

/** A plan's windows that say how much of them is used, the fullest first (§3.5 `quota`). */
export function planWindows(m: MeterSnapshot): QuotaWindow[] {
  const used = (w: QuotaWindow) => (typeof w.used_percent === 'number' && Number.isFinite(w.used_percent) ? w.used_percent : -1);
  return [...(m.quota?.windows ?? [])].sort((a, b) => used(b) - used(a));
}

/** The 2 px line under the meter (§8.4): in dollars, the share of the spend limit (step 5's `meterBar`); on a plan, the
 *  share of its fullest window, amber from `METER_NEAR` and refused once full; none where only tokens count. */
export function meterLine(m: MeterSnapshot): { ratio: number | null; tone: 'ok' | 'near' | 'over' } {
  const b = meterBasis(m);
  if (b === 'usd') return meterBar(m);
  const top = b === 'plan' ? planWindows(m)[0] : undefined;
  if (typeof top?.used_percent !== 'number' || !Number.isFinite(top.used_percent)) return { ratio: null, tone: 'ok' };
  const ratio = top.used_percent / 100;
  return { ratio, tone: ratio >= 1 ? 'over' : near(ratio) ? 'near' : 'ok' };
}

/** The quiet words beside the figure, the meter's mode said (§8.4): 「估算」 where the dollars are the agent's own
 *  estimate, 「套餐用量」 on a plan, 「只计 token」 where only tokens count. */
export function meterTags(m: MeterSnapshot): UiKey[] {
  const b = meterBasis(m);
  if (b === 'plan') return ['task.meter.plan'];
  if (b === 'tokens') return ['task.meter.tokens_only'];
  return b === 'usd' && m.agent_cost && m.estimate ? ['task.meter.estimate'] : [];
}

/** The meter's tooltip by how it counts (§7.3, §8.4, §10.1 item 11), one descriptor a line: where the figure comes from
 *  (the agent's usage at the app's prices, or the usage and cost the runtime reports); a plan's windows, each with the
 *  time it resets (`f.time`, in the language shown), or that only tokens count, or that the runtime reports no usage; that
 *  the figure moves only at a turn's end (a runtime with totals and no usage per response); the usage; the agents'
 *  shares; the runtime's own total to compare (`f.money`, in its currency); answers whose output is still to come;
 *  models the app has no price for (gateway mode); what the app does at the dollar limit. `runtime`: the runtime's name;
 *  `usage`: its usage capabilities (`TODAY_USAGE` for a task without a capability record). A plan has no dollars, so no
 *  cross-check in dollars either. */
export function runtimeMeterTip(m: MeterSnapshot, o: { runtime: string; usage: UsageCaps; f: { time: (instant: string | null) => string; money: (c: MeterCost) => string } }): Txt[] {
  const b = meterBasis(m);
  const lines: Txt[] = [m.agent_cost ? { k: 'task.meter.tip.source.agent', p: { runtime: o.runtime } } : { k: 'task.meter.tip.source.app_prices' }];
  if (b === 'plan') {
    lines.push({ k: 'task.meter.plan' });
    for (const w of planWindows(m)) lines.push({ k: 'task.meter.window', p: { name: w.id, used: w.used_percent ?? Number.NaN, resets: o.f.time(w.resets_at ?? null) } });
  }
  if (b === 'tokens') lines.push({ k: 'task.meter.tokens_only' });
  const reports = !!(o.usage.per_response || o.usage.totals);
  if (!reports) lines.push({ k: 'task.meter.no_usage' });
  if (o.usage.totals && !o.usage.per_response) lines.push({ k: 'task.meter.turn_end_only' });
  const u = m.usage;
  if (reports) lines.push({ k: 'task.meter.tip.usage', p: { input: compact(u.input), output: compact(u.output), cache_read: compact(u.cache_read), cache_write: compact(u.cache_write) } });
  lines.push(...agentShares(m, b === 'usd' && m.unpriced === 0));
  if (m.crosscheck && b !== 'plan') lines.push({ k: 'task.meter.crosscheck', p: { figure: o.f.money(m.crosscheck) } });
  if (m.estimated > 0) lines.push({ k: 'task.meter.tip.pending', p: { n: m.estimated } });
  if (m.unpriced > 0 && !m.agent_cost) lines.push({ k: 'task.meter.tip.unpriced_runtime', p: { runtime: o.runtime } });
  if (b === 'usd' && m.cap_usd != null) lines.push({ k: 'task.meter.tip.limit_core' });
  return lines;
}

/** The agents' shares of what the meter counted (step 5's tooltip rows): the first five, by dollars (`byUsd`) or tokens;
 *  an id gives only its last four characters, a row that holds the others is named by the catalog. */
function agentShares(m: MeterSnapshot, byUsd: boolean): Txt[] {
  if (m.agents.length < 2) return [];
  const of = (a: AgentUsage) => (byUsd ? a.usd : a.tokens);
  const total = m.agents.reduce((s, a) => s + of(a), 0);
  return m.agents.slice(0, 5).map((a): Txt => {
    const share: Shown = { f: 'percent', v: total > 0 ? of(a) / total : 0 };
    if (a.agent == null) return { k: 'task.meter.tip.agent', p: { who: { k: 'task.meter.tip.main' }, tail: null, share } };
    if (a.agent === 'other') return { k: 'task.meter.tip.agent', p: { who: { k: 'task.meter.tip.other' }, tail: null, share } };
    return { k: 'task.meter.tip.agent', p: { who: { k: 'task.agent.sub' }, tail: AGENT_ID.test(a.agent) ? tail4(a.agent) : null, share } };
  });
}

/** When a plan's window resets (§8.4 "with their reset times"), in the language shown: the time of day when it is today,
 *  else the weekday within `RESET_WEEK_DAYS`, else the date, each with the time; an instant that does not parse is shown
 *  as the runtime wrote it, and none as "—". The window's formats (src/i18n/fmt.ts) have no time of day yet: this is it
 *  until they do, and so it formats here, in local time, from `Intl`. */
export function resetTime(instant: string | null, locale: string, now: number): string {
  if (!instant) return '—';
  const at = Date.parse(instant);
  if (!Number.isFinite(at)) return instant;
  const day = (ms: number) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  const clock = { hour: 'numeric', minute: '2-digit' } as const;
  const how: Intl.DateTimeFormatOptions = days === 0 ? clock : days > 0 && days < RESET_WEEK_DAYS ? { weekday: 'short', ...clock } : { month: 'short', day: 'numeric', ...clock };
  return new Intl.DateTimeFormat(locale, how).format(at);
}
/** Within how many days a reset is named by its weekday rather than its date. */
export const RESET_WEEK_DAYS = 7;

/** The shares of the context window (percent) from which the ring is drawn amber and then red: Claude
 *  Code compacts the conversation near the top (`auto_compact_at`). */
export const CONTEXT_NEAR = 80;
export const CONTEXT_FULL = 90;
/** The ring's tone at a share of the window. */
export const contextTone = (percent: number): 'ok' | 'near' | 'full' => (percent >= CONTEXT_FULL ? 'full' : percent >= CONTEXT_NEAR ? 'near' : 'ok');

/** The context ring: how full (0 to 100) and its tooltip lines. A third party whose window is not
 *  set runs on the size the SDK assumes, and the tooltip says so. null: nothing to show yet. */
export function contextText(ctx: ContextInfo | null | undefined, caps?: ModelCaps | null): { percent: number; tips: Txt[] } | null {
  if (!ctx || !Number.isFinite(ctx.used) || !Number.isFinite(ctx.max) || ctx.max <= 0) return null;
  const raw = typeof ctx.percent === 'number' && Number.isFinite(ctx.percent) ? ctx.percent : (ctx.used / ctx.max) * 100;
  const percent = Math.max(0, Math.min(100, raw));
  const at = ctx.auto_compact_at;
  const tips: Txt[] = [typeof at === 'number' && Number.isFinite(at)
    ? { k: 'ctl.context.tip', p: { used: compact(ctx.used), max: compact(ctx.max), at: compact(at) } }
    : { k: 'ctl.context.noat.tip', p: { used: compact(ctx.used), max: compact(ctx.max) } }];
  if (caps && caps.source === 'provider' && caps.context_window == null) tips.push({ k: 'ctl.context.unset.tip', p: { assumed: compact(ctx.max) } });
  return { percent, tips };
}

// ---------------------------------------------------------------- who asked

/** The tag on a step, an approval card and an inspector row: built from what the core checked
 *  (the agent's kind and the end of its id) and from nothing the model chose. */
/** The kind Claude Code gives a workflow's agents (A4). */
export const WORKFLOW_KIND = 'workflow-subagent';
export function agentLabel(agent: AgentRef): { label: Txt; kind: string | null; tail: string } {
  const kind = typeof agent.kind === 'string' && AGENT_KIND.test(agent.kind) ? agent.kind : null;
  const id = typeof agent.id === 'string' && AGENT_ID.test(agent.id) ? agent.id : '';
  return { label: { k: kind === WORKFLOW_KIND ? 'task.agent.workflow' : 'task.agent.sub' }, kind, tail: tail4(id) };
}

export type DecisionTone = 'ok' | 'block' | 'attn' | 'info' | 'mute';
/** The core's reason on the approval the user answered 「本任务内都允许」 (taskctl.rs
 *  respond_permission_with): the workflow's step reads as allowed for the task (QA F13). */
export const REMEMBERED_REASON = 'task.perm.remembered';
const isRemembered = (reason: Msg | string | null | undefined) => reason === REMEMBERED_REASON || (typeof reason === 'object' && reason?.code === REMEMBERED_REASON);
/** How a decided call reads in a step row and an agent block's row: the label's key and its tone. The
 *  same rules as `decisionLabel` (src/util.tsx), with the decisions this step adds; keys, not words, so
 *  the row reads in the language shown. `by` is the core's id, matched exactly; `reason` the core's. */
export function decisionLook(state: 'pending' | 'allow' | 'deny' | 'cancelled', by: string, reason: Msg | string | null = null): { k: UiKey; tone: DecisionTone } {
  if (state === 'pending') return { k: 'decision.pending', tone: 'attn' };
  if (state === 'cancelled') return { k: 'decision.cancelled', tone: 'mute' };
  const added = decisionKey(by);
  if (added) return { k: added, tone: state === 'allow' ? 'ok' : 'block' };
  if (by === 'user' && state === 'allow' && isRemembered(reason)) return { k: 'decision.task_rule', tone: 'info' };
  if (by === 'user') return state === 'allow' ? { k: 'decision.user_allow', tone: 'info' } : { k: 'decision.user_deny', tone: 'block' };
  if (by === 'unattended') return { k: 'decision.unattended', tone: 'block' };
  if (by === 'tainted') return { k: 'decision.tainted', tone: 'block' };
  if (by === 'sealed') return { k: 'decision.sealed', tone: 'block' };
  return state === 'allow' ? { k: 'decision.policy_allow', tone: 'ok' } : { k: 'decision.policy_deny', tone: 'block' };
}

/** The label of a decision the earlier UI did not know (`PermissionResolved.by`). null: not one of them. */
export function decisionKey(by: string): 'decision.task_rule' | 'decision.skill_shell' | 'decision.paused' | null {
  return by === 'task_rule' ? 'decision.task_rule' : by === 'skill_shell' ? 'decision.skill_shell' : by === 'paused' ? 'decision.paused' : null;
}

/** A call as a step row, a card's head and an agent's row name it (runtime-spec §8.5): its class, its facets, and
 *  the tool map's own name for its tool. */
export type ActionLike = { class: ActionClass; label?: RegText | null; facets?: Facets | null };
/** The app's own tools the catalogs name (`app_tool.<id>`, Appendix B): the ids of the core's app tool catalog
 *  (runtime-spec §1.4, §3.6), whatever a runtime calls them (`mcp__ade__run_check`, `ade_run_check`). */
export const APP_TOOL_IDS: readonly string[] = ['memory_search', 'memory_propose', 'run_check', 'view_changes', 'plan_propose', 'stage_inputs', 'submit_plan', 'submit_change', 'submit_tests', 'submit_review', 'ask_user'];
/** A call's name (§8.5): the tool map's own label (an entry's words, data, Appendix C's `label`); one of the app's
 *  own tools by its name (`app_tool.<id>`); else its class's (`action.<class>.label`). A call without the core's
 *  action is `other` (§8.1). Never built from the tool's name; an id is matched exactly. */
export function toolLabel(a: ActionLike | null | undefined): { k: UiKey } | RegText {
  if (a?.label) return a.label;
  const id = a?.class === 'app_tool' ? a.facets?.id : null;
  if (id && APP_TOOL_IDS.includes(id)) return { k: `app_tool.${id}` as UiKey };
  return { k: `action.${a?.class ?? 'other'}.label` as UiKey };
}
/** A class's verb, the title of a card (§8.5, Appendix B `action.<class>.verb`). */
export const classVerb = (c: ActionClass): UiKey => `action.${c}.verb` as UiKey;

/** What a step row names after its label where its class says more than the core's target (step 5's §8.3 item 7,
 *  by class): the number of questions, the script's size or its name, the skill. A string is the model's text,
 *  shown as data; a descriptor or a number is the app's. null: the row's usual target (src/util.tsx
 *  `stepTarget`); '' : nothing to name. */
export function toolTarget(a: ActionLike | null | undefined): Txt | Shown | string | null {
  const f = a?.facets ?? {};
  switch (a?.class) {
    case 'ask_user': return Array.isArray(f.questions) ? { k: 'inspector.question.count', p: { n: f.questions.length } } : '';
    case 'workflow': return typeof f.script === 'string' ? { f: 'size', v: new TextEncoder().encode(f.script).length } : f.name ?? '';
    case 'skill': return f.name ?? '';
    default: return null;
  }
}

// ---------------------------------------------------------------- background tasks

export type SubtaskAgent = { id: string; label: string; state: string };
/** The host's `subtask` and `subtasks` events as the reducer keeps them; `t` is when each arrived. The
 *  core rebuilds each (lib.rs `host_event`) and sends a field it has no value for as null. */
export type SubtaskEvent =
  | { kind: 'subtask'; state: 'started'; id: string; type: string; description?: string; agent_type?: string | null; workflow?: string | null; tool_use_id?: string | null; background?: boolean | null; t?: number }
  | {
    kind: 'subtask'; state: 'progress'; id: string; description?: string | null; last_tool?: string | null; tokens?: number | null; tool_uses?: number | null; duration_ms?: number | null;
    status?: string | null; agents?: SubtaskAgent[] | null; t?: number;
  }
  | { kind: 'subtask'; state: 'ended'; id: string; status: string; summary?: string; tokens?: number | null; tool_uses?: number | null; duration_ms?: number | null; t?: number }
  | { kind: 'subtasks'; live: string[]; t?: number };
export type SubtaskKind = 'agent' | 'workflow' | 'shell' | 'other';
export type SubtaskStatus = 'running' | 'completed' | 'failed' | 'stopped';
/** One row of the background tray. `text`, `workflow`, `summary` and the agents' labels are the
 *  model's or Claude Code's words: plain text everywhere. */
export type SubtaskRow = {
  id: string; kind: SubtaskKind; live: boolean; status: SubtaskStatus;
  /** A shell row: its command (cut at 60 characters). Otherwise the description. */
  text: string;
  /** `text` is a command, taken from the step with the same tool use id. */
  command: boolean;
  /** The command or description in full, for the expanded row. */
  full: string;
  summary: string | null; lastTool: string | null;
  startedAt: number | null; endedAt: number | null;
  tokens: number | null; toolUses: number | null; durationMs: number | null;
  agents: SubtaskAgent[];
};
type StepLike = { input?: Record<string, unknown> };

/** Cuts at `n` characters (code points) with an ellipsis. */
export function clipText(s: string, n: number): string {
  const cps = Array.from(s);
  return cps.length <= n ? s : cps.slice(0, n).join('') + '…';
}
const kindOf = (type: string): SubtaskKind => (type === 'local_agent' ? 'agent' : type === 'local_workflow' ? 'workflow' : type === 'local_bash' ? 'shell' : 'other');
const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** The tray's rows from the `subtask` and `subtasks` events, by the rule of §4.10: only background
 *  work is listed. A task is a row when it started with `background` not false (a workflow has
 *  none), or later when a `subtasks.live` list names its id; a foreground command that runs a few
 *  seconds never appears. A shell row shows its command, joined from the step with the same tool
 *  use id. Rows keep the order in which they started. */
export function subtaskModel(events: readonly SubtaskEvent[], steps?: Record<string, StepLike | undefined> | null): SubtaskRow[] {
  type Seen = SubtaskRow & { toolUseId: string | null; listed: boolean; description: string };
  const seen = new Map<string, Seen>();
  const textOf = (s: Seen) => {
    const step = s.toolUseId && steps ? steps[s.toolUseId] : undefined;
    const cmd = s.kind === 'shell' && step?.input && typeof step.input.command === 'string' ? step.input.command : null;
    s.command = cmd != null;
    s.full = cmd ?? s.description;
    s.text = clipText(s.full, 60);
  };
  for (const e of events) {
    if (!e || typeof e !== 'object') continue;
    if (e.kind === 'subtasks') {
      if (Array.isArray(e.live)) for (const id of e.live) { const s = seen.get(id); if (s) s.listed = true; }
      continue;
    }
    if (e.kind !== 'subtask' || typeof e.id !== 'string' || !AGENT_ID.test(e.id)) continue;
    if (e.state === 'started') {
      if (seen.has(e.id)) continue;
      const kind = kindOf(String(e.type));
      seen.set(e.id, {
        id: e.id, kind, live: true, status: 'running', text: '', command: false, full: '', summary: null, lastTool: null,
        startedAt: num(e.t), endedAt: null, tokens: null, toolUses: null, durationMs: null, agents: [],
        toolUseId: typeof e.tool_use_id === 'string' ? e.tool_use_id : null, listed: e.background !== false,
        description: String((kind === 'workflow' ? e.workflow ?? e.description : e.description) ?? ''),
      });
      continue;
    }
    const s = seen.get(e.id);
    if (!s) continue;
    if (e.state === 'progress') {
      if (typeof e.description === 'string' && e.description && s.kind !== 'workflow') s.description = e.description;
      if (typeof e.last_tool === 'string') s.lastTool = e.last_tool;
      if (Array.isArray(e.agents)) s.agents = e.agents.filter((a) => a && typeof a.id === 'string' && typeof a.label === 'string').slice(0, 16).map((a) => ({ id: a.id, label: a.label, state: String(a.state ?? '') }));
    } else if (e.state === 'ended') {
      s.live = false;
      s.status = e.status === 'failed' || e.status === 'stopped' ? e.status : 'completed';
      s.endedAt = num(e.t);
      if (typeof e.summary === 'string') s.summary = e.summary;
    } else continue;
    s.tokens = num(e.tokens) ?? s.tokens;
    s.toolUses = num(e.tool_uses) ?? s.toolUses;
    s.durationMs = num(e.duration_ms) ?? s.durationMs;
  }
  const rows: SubtaskRow[] = [];
  for (const s of seen.values()) {
    if (!s.listed) continue;
    textOf(s);
    const { toolUseId: _t, listed: _l, description: _d, ...row } = s;
    rows.push(row);
  }
  return rows;
}

/** How long an ended row stays in the tray. */
export const TRAY_KEEP_MS = 60_000;
/** The tray's width (px) under which a running pill's kind is said by its icon alone, its label kept for a
 *  screen reader (controls.css, `@container bgtray`): the tray stays one row at the 1080 px window (QA F6). */
export const TRAY_NARROW_PX = 560;
/** The rows the tray shows now: live ones, and those that ended in the last 60 seconds. */
export const trayRows = (rows: readonly SubtaskRow[], now: number): SubtaskRow[] =>
  rows.filter((r) => r.live || (r.endedAt != null && now - r.endedAt < TRAY_KEEP_MS));
/** When the tray must draw again by itself: every second while a row is live (its elapsed time
 *  moves), else once when the newest ended row leaves the tray. null: never (nothing is shown, or
 *  only rows whose time is fixed and that stay). Returns milliseconds from `now`. */
export function trayWake(rows: readonly SubtaskRow[], now: number): number | null {
  if (rows.some((r) => r.live)) return 1000;
  let last = -Infinity;
  for (const r of rows) if (r.endedAt != null && r.endedAt > last) last = r.endedAt;
  const left = last + TRAY_KEEP_MS - now;
  return Number.isFinite(left) && left > 0 ? left : null;
}
/** Live subagents and workflows: what an interrupt stops (the two-step Esc names this number). */
export const liveAgents = (rows: readonly SubtaskRow[]): number => rows.filter((r) => r.live && (r.kind === 'agent' || r.kind === 'workflow')).length;
/** Live background commands: what an interrupt leaves running. */
export const liveCommands = (rows: readonly SubtaskRow[]): number => rows.filter((r) => r.live && r.kind === 'shell').length;

// ---------------------------------------------------------------- conversation

type ItemLike = { type: string; by?: string };
/** Who started the turn that ends at `items[index]`: 'user' when a message of the user (or of the
 *  core, for a stage) stands between the previous turn line and this one, and for a task's first
 *  turn; 'auto' when the agent woke by itself (a finished background task, a Monitor line). */
export function turnKind(items: readonly ItemLike[], index: number): 'user' | 'auto' {
  let first = true;
  for (let i = index - 1; i >= 0; i--) {
    const it = items[i];
    if (it.type === 'user') return 'user';
    if (it.type === 'turn') { first = false; break; }
  }
  return first ? 'user' : 'auto';
}

type TurnLike = { type: string; ok?: boolean; subtype?: string; interrupted?: boolean; held?: boolean; terminal_reason?: string };
/** How a turn line is drawn when it is not an ordinary one (§8.3 item 3). null: as before. */
export function turnLineKind(it: TurnLike): 'interrupted' | 'held' | 'budget' | null {
  if (it.type !== 'turn') return null;
  if (it.interrupted) return 'interrupted';
  if (it.held) return 'held';
  if (it.terminal_reason === 'budget_exhausted' || it.subtype === 'error_max_budget_usd') return 'budget';
  return null;
}
/** Consecutive held lines are one line. For the first of a run: how many it stands for; for the
 *  others 0 (drawn by the first); for anything that is not a held line, null. */
export function heldRun(items: readonly TurnLike[], index: number): number | null {
  if (turnLineKind(items[index]) !== 'held') return null;
  if (index > 0 && turnLineKind(items[index - 1]) === 'held') return 0;
  let n = 1;
  while (index + n < items.length && turnLineKind(items[index + n]) === 'held') n++;
  return n;
}

/** What one turn cost (QA F17): a result's `cost` is the session's running total (agent-host/main.ts),
 *  so a turn's own is that less the total at the turn line before it. null: the turn has no figure, or
 *  the total went down (a result the SDK zeroed). */
export function turnSpend(items: readonly { type: string; cost?: number }[], index: number): number | null {
  const it = items[index];
  if (it?.type !== 'turn' || typeof it.cost !== 'number') return null;
  let before = 0;
  for (let i = index - 1; i >= 0; i--) {
    const x = items[i];
    if (x.type === 'turn' && typeof x.cost === 'number') { before = x.cost; break; }
  }
  return it.cost >= before ? it.cost - before : null;
}

/** The notices of the core that say a task was stopped by its spend limit (the refused tone). */
export const BUDGET_NOTICES: ReadonlySet<string> = new Set(['task.notice.budget_usd', 'task.notice.budget_tokens']);
type NoteLike = { type: string; msg?: { code: string } };

/** The hold's note (step 5, §8.3 item 2), and what the core adds to it when the agent runs on its own sign-in (runtime-spec
 *  §7.5, §8.4: the gateway cannot hold that agent's model requests, so a finished background job may still make it answer
 *  once). */
export const HOLD_NOTICE = 'task.notice.paused';
export const OWN_HOLD_NOTICE = 'task.notice.paused_own_login';
/** The own-login addition is said with the hold's note, under it (§8.4 "the hold note adds"), wherever the reducer put the
 *  two: it moves the hold's note under the interrupted turn's line and leaves what came after it. For the hold's note at
 *  `index`: the addition of the same hold (since the user's last message), else null. For the addition: null when a hold's
 *  note of the same hold says it (it is not drawn on its own), else itself. */
export function holdAddition<T extends NoteLike>(items: readonly T[], index: number): T | null {
  let from = index, to = index;
  while (from > 0 && items[from - 1].type !== 'user') from--;
  while (to < items.length - 1 && items[to + 1].type !== 'user') to++;
  const hold = items.slice(from, to + 1);
  const it = items[index];
  const own = hold.find((x) => x.type === 'core' && x.msg?.code === OWN_HOLD_NOTICE) ?? null;
  if (it.msg?.code === HOLD_NOTICE) return own;
  if (it.msg?.code === OWN_HOLD_NOTICE) return hold.some((x) => x.type === 'core' && x.msg?.code === HOLD_NOTICE) ? null : it;
  return null;
}
/** A turn the spend limit ended is said once (QA F8): by the core's notice when it follows the turn
 *  (only notes of the window stand between them), which names what was spent of what. */
export function budgetSaid(items: readonly NoteLike[], index: number): boolean {
  for (let i = index + 1; i < items.length; i++) {
    const x = items[i];
    if (x.type === 'core' && x.msg && BUDGET_NOTICES.has(x.msg.code)) return true;
    if (x.type !== 'ctlnote' && x.type !== 'note') return false;
  }
  return false;
}

/** How a step ended, as its row says it (QA F3, F8). The user's own choices are not errors: a call
 *  taken back by their interrupt or by switching ultracode off (`cancelled`), a question they did not
 *  answer (`outcome`), a step their interrupt cut short (`cut`: its error came during the hold) read
 *  neutral; so does a step whose turn or task ended before it ran (`unrun`). `status`: the row's class
 *  (the colour of its dot); `mark`: the badge after its decision (`error`: 出错), or null. */
export function stepEnd(s: {
  decision: 'pending' | 'allow' | 'deny' | 'cancelled' | null; outcome: 'answered' | 'declined' | 'cancelled' | null;
  result: { is_error: boolean } | null; cut: boolean; unrun: boolean;
}): { status: 'block' | 'err' | 'done' | 'run' | 'cut'; mark: 'error' | 'interrupted' | 'stopped' | null } {
  if (s.decision === 'deny') return { status: 'block', mark: null };
  if (s.decision === 'cancelled') return { status: 'cut', mark: null };
  if (s.outcome) return { status: s.outcome === 'answered' ? 'done' : 'cut', mark: null };
  if (s.result) return s.cut ? { status: 'cut', mark: 'interrupted' } : s.result.is_error ? { status: 'err', mark: 'error' } : { status: 'done', mark: null };
  return s.unrun ? { status: 'cut', mark: 'stopped' } : { status: 'run', mark: null };
}

/** The working line under the conversation while the agent is at work (QA F16): a tool at work by its
 *  label as the window names it (`tool`: the newest step's, null when what happens is no tool),
 *  from the catalog; otherwise the reducer's own word for what happens (`current`) as it is. */
export const workingLine = (current: string, tool: string | null): Txt | string => (tool != null ? { k: 'task.working.tool', p: { tool } } : `${current}…`);

/** The notes an applied change of controls adds to the conversation (§8.3 item 1): made from two
 *  records of the core, never from what the user clicked. `provider`: the task's provider id.
 *  `name`: a model id as the app names it (first-party models have short names); default the id.
 *  A model switch comes first, and what it changed with it says why (QA F14): fast mode off because the
 *  new model has none, an effort the new model has. Allowing workflows for the task and taking that
 *  back are said too (QA F13); ultracode switched off says it of the workflows already. */
export function controlNotes(before: ControlState, after: ControlState, provider: string, name: (id: string) => string = (id) => id): Txt[] {
  const out: Txt[] = [];
  const switched = before.model !== after.model;
  if (switched) out.push({ k: 'task.note.model', p: { from: name(before.model), to: name(after.model) } });
  if (before.effort !== after.effort) {
    out.push(switched
      ? { k: 'task.note.effort_model', p: { from: effortName(before.effort), to: effortName(after.effort), model: name(after.model) } }
      : { k: 'task.note.effort', p: { from: effortName(before.effort), to: effortName(after.effort), when: { k: provider === 'anthropic' ? 'task.note.when.next_turn' : 'task.note.when.next_request' } } });
  }
  if (before.fast !== after.fast) out.push(after.fast ? { k: 'task.note.fast_on' } : switched ? { k: 'task.note.fast_off_model', p: { model: name(after.model) } } : { k: 'task.note.fast_off' });
  if (before.ultracode !== after.ultracode) out.push({ k: after.ultracode ? 'task.note.ultracode_on' : 'task.note.ultracode_off' });
  if (!before.workflows_ok && after.workflows_ok) out.push({ k: 'task.note.workflows_on' });
  if (before.workflows_ok && !after.workflows_ok && after.ultracode) out.push({ k: 'task.note.workflows_off' });
  return out;
}

/** The label key of a workflow agent's state as Claude Code 2.1.353 reports it in `workflow_progress`
 *  (`start`, `progress`, `done`, `error`: seen in the SDK probes and in e2e-controls), by an exact match;
 *  any other state is shown as the id it is. */
export const AGENT_STATES: ReadonlyMap<string, UiKey> = new Map<string, UiKey>([
  ['start', 'task.bg.running'], ['progress', 'task.bg.running'], ['done', 'task.bg.done'], ['error', 'task.bg.failed'],
]);
export const agentStateKey = (state: string): UiKey | null => AGENT_STATES.get(state) ?? null;
/** The colour of a workflow agent's dot in the tray, from its state's label; none for a state the catalog does not know. */
const STATE_TONES: ReadonlyMap<UiKey, 'run' | 'ok' | 'bad'> = new Map<UiKey, 'run' | 'ok' | 'bad'>([['task.bg.running', 'run'], ['task.bg.done', 'ok'], ['task.bg.failed', 'bad']]);
export const agentStateTone = (state: string): 'run' | 'ok' | 'bad' | null => STATE_TONES.get(agentStateKey(state) ?? ('' as UiKey)) ?? null;

// ---------------------------------------------------------------- provider "wire" form

/** The fields of the fold 「能力与价格」 (§8.6). `levels` null: untouched, the protocol's default applies. */
export type WireForm = { levels: Effort[] | null; thinking: boolean; window: number | null; ultracode: boolean; priceIn: number | null; priceOut: number | null };
export type WireField = 'effort_levels' | 'context_window' | 'prices';

export function wireToForm(wire: WireOpts | null | undefined): WireForm {
  const star = wire?.prices?.['*'];
  return {
    levels: wire?.effort_levels && Object.hasOwn(wire.effort_levels, '*') ? [...wire.effort_levels['*']] : null,
    thinking: wire?.thinking !== false,
    window: wire?.context_window ?? null,
    ultracode: !!wire?.ultracode,
    priceIn: star ? star.input : null,
    priceOut: star ? star.output : null,
  };
}

/** The form as `WireOpts`, or the first field that is not valid. It writes the `*` entries only;
 *  entries for single models in `base` are kept as they are. The core validates again. */
export function wireFromForm(form: WireForm, base?: WireOpts | null): { ok: true; wire: WireOpts } | { ok: false; field: WireField } {
  const wire: WireOpts = {};
  const levels: Record<string, Effort[]> = {};
  for (const [k, v] of Object.entries(base?.effort_levels ?? {})) if (k !== '*') levels[k] = v;
  if (form.levels) {
    if (form.levels.some((l) => !isEffort(l))) return { ok: false, field: 'effort_levels' };
    levels['*'] = EFFORTS.filter((l) => form.levels!.includes(l));   // sorted, without repeats
  }
  if (Object.keys(levels).length) wire.effort_levels = levels;
  if (!form.thinking) wire.thinking = false;
  if (form.window != null) {
    if (!Number.isInteger(form.window) || form.window < WINDOW_RULE.min || form.window > WINDOW_RULE.max) return { ok: false, field: 'context_window' };
    wire.context_window = form.window;
  }
  if (form.ultracode) wire.ultracode = true;
  const prices: Record<string, Price> = {};
  for (const [k, v] of Object.entries(base?.prices ?? {})) if (k !== '*') prices[k] = v;
  if (form.priceIn != null || form.priceOut != null) {
    const good = (n: number | null): n is number => n != null && Number.isFinite(n) && n >= PRICE_RULE.min && n <= PRICE_RULE.max;
    if (!good(form.priceIn) || !good(form.priceOut)) return { ok: false, field: 'prices' };
    prices['*'] = { ...(base?.prices?.['*'] ?? {}), input: form.priceIn, output: form.priceOut };
  }
  if (Object.keys(prices).length) wire.prices = prices;
  return { ok: true, wire };
}

// ---------------------------------------------------------------- keyboard rules

/** What has the focus when Esc is pressed, as the interrupt key reads it: the task's message box,
 *  another text field, an interactive control or anything inside a card, the dock or the tray
 *  ('control'), or nothing that takes keys (the page, the conversation's text). */
export type EscFocus = 'message' | 'other-input' | 'control' | 'none';
/** §8.3 item 2: Esc interrupts only from the empty message box, or when the focus is on nothing
 *  that takes keys. On a card's button, in the dock or the tray, Esc is someone backing out of
 *  what they were doing, never "stop the agent" (an interrupt would also retire the card, §4.9). */
export const escInterrupts = (focus: EscFocus, messageEmpty: boolean): boolean => focus === 'none' || (focus === 'message' && messageEmpty);
/** The Esc that would interrupt asks first (the next Esc within the confirm's time interrupts) while
 *  subagents or workflows run, which the interrupt stops too, and when the focus is on nothing only
 *  because what had it went away (`lost`: a card's button once it was answered, the tray's 「停止」 once
 *  its command stopped): the user was in a card or the tray, not on the page (QA F2). */
export const escAsksFirst = (agents: number, lost: boolean): boolean => agents > 0 || lost;

/** Where the focus goes when a popover opens from the keyboard: the first selector, in this order,
 *  that finds something. One query per selector: a single query with a list would return the
 *  first element in the page's order, whichever selector it matched. */
export const POPOVER_FOCUS = ['[data-autofocus]', '[role="radio"][tabindex="0"]', '[role="option"][aria-selected="true"]', '[role="switch"]', 'button:not([aria-disabled="true"])'] as const;
export function pickFocus<T>(query: (selector: string) => T | null, order: readonly string[] = POPOVER_FOCUS): T | null {
  for (const sel of order) { const hit = query(sel); if (hit) return hit; }
  return null;
}

/** Enter in the model filter: picks only a single match that is not the current model. Several
 *  matches: null (the list takes the focus instead); an empty filter: null (Enter does nothing). */
export function filterPick(matches: readonly string[], current: string, query: string): string | null {
  if (!query.trim() || matches.length !== 1) return null;
  return matches[0] === current ? null : matches[0];
}

// ---------------------------------------------------------------- the composer's preview (§8.2 item 5)

export type PreviewLine = { id: 'spend' | 'effort' | 'ultracode' | 'fast' | 'commands'; text: Txt };
/** The lines this step adds to the composer's preview: in "can", the spend line (dollars or tokens,
 *  by `capMode`), the effort line, and the two modes when on; in "cannot", slash commands and
 *  @file mentions. Descriptors only; the composer draws them with its other lines. */
export function previewLines(p: {
  mode: 'usd' | 'tokens'; budget: number; maxTokens: number | null; turns: number;
  /** `caps`: the model's, its effort levels those the runtime takes too (runtime-spec §2.4). */
  effort: Effort | null; role: Pick<RoleControls, 'default_effort' | 'max_effort'> | null; caps: ModelCaps | null;
  ultracode: boolean; fast: boolean;
  /** Fast mode's price factor; null: the core did not say, and the line names no figure. */
  factor: number | null;
  /** The runtime's one knob is at "thinking off" (runtime-spec §2.4, pi). */
  thinkingOff?: boolean;
}): { can: PreviewLine[]; cannot: PreviewLine[] } {
  const can: PreviewLine[] = [
    p.mode === 'tokens'
      ? { id: 'spend', text: { k: 'home.preview.spend_tokens', p: { tokens: { f: 'num', v: p.maxTokens ?? tokenCapDefault(p.budget) }, turns: p.turns } } }
      : { id: 'spend', text: { k: 'home.preview.spend_usd', p: { budget: { f: 'cap', v: p.budget }, turns: p.turns } } },
    { id: 'effort', text: effortPreview(p.effort, p.role, p.caps, p.thinkingOff) },
  ];
  if (p.ultracode) can.push({ id: 'ultracode', text: { k: 'home.preview.ultracode' } });
  if (p.fast) can.push({ id: 'fast', text: p.factor != null ? { k: 'home.preview.fast', p: { factor: p.factor } } : { k: 'home.preview.fast.plain' } });
  return { can, cannot: [{ id: 'commands', text: { k: 'home.preview.no_commands' } }] };
}
