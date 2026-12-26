// DEV ONLY: the task controls of the fake backend (docs/controls-spec.md §8.7). The model table and
// model_caps; each task's control record and the commands that change it (applied after
// CONTROL_APPLY_MS, refused with the core's own codes, §4); questions; background tasks; the spend
// meter; the interrupt and the hold after it. src/dev/mock.ts loads it and plays the events.
import { emit } from '@tauri-apps/api/event';
import type {
  AdeEvent, AgentRef, AnswerReq, Controls, ControlsReq, ControlState, Effort, MeterSnapshot, ModelCaps, Msg, Price, ProviderInfo, QuestionView, Role, Usage, WorkflowMeta,
} from '../api';
import { EFFORTS, effortRank, fitEffort, resolveEffort, roleControls } from '../controls';
import table from '../../crates/ade-core/model-table.json' with { type: 'json' };

/** A screenshot hook in the page's address (listed at the end of src/dev/mock.ts). */
const hook = (k: string) => new URLSearchParams(location.search).has(k);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** How long a control takes to come back from the agent process (§8.7: "after 400 ms"). */
export const CONTROL_APPLY_MS = 400;
/** How long an interrupt takes before the turn ends. */
const INTERRUPT_MS = 300;
/** What the interrupted turn adds to the session's running total (USD). */
const INTERRUPT_SPEND = 0.03;
/** The context windows Claude Code 2.1.353 reported in e2e-controls: 400,000 for a first-party model (runs 1, 7, 8:
 *  Opus 5.5 and Sonnet 5.5), and 1,000,000 for a third party's model when the service's 「能力与价格」 sets none
 *  (runs 5, 6, 9; the ring then says the size is assumed). It compacts the conversation this many tokens before
 *  the window's end (367,000 of 400,000, 98,072 of 131,072, 967,000 of 1,000,000). */
const FIRST_PARTY_WINDOW = 400_000;
const ASSUMED_WINDOW = 1_000_000;
const COMPACT_RESERVE = 33_000;
/** What Claude Code gives a call in flight that an interrupt cuts short. */
const CUT_RESULT = '[Request interrupted by user for tool use]';

// ----- the model table: the core's own file (crates/ade-core/model-table.json, §2.3), not a copy ---------------
type TableRow = { id: string; efforts: Effort[]; default_effort: Effort; thinking: ('adaptive' | 'off')[]; fast: boolean; ultracode: boolean; background?: boolean; price: Price };
export const MODEL_TABLE = table as { version: number; source: string; fast_price_factor: number; models: TableRow[] };

/** "kimi-k3[1m]" is "kimi-k3" on the wire (B5). */
const norm = (m: string) => m.replace(/\[[^\]]*\]$/, '');

/** providers::model_caps, by class (§2.3). */
export function modelCaps(p: ProviderInfo, model: string): ModelCaps {
  const m = norm(model);
  if (p.id === 'anthropic') {
    const row = MODEL_TABLE.models.find((r) => r.id === m);
    if (row) return { model, efforts: row.efforts, default_effort: row.default_effort, thinking: row.thinking, fast: row.fast, ultracode: row.ultracode, context_window: null, price: row.price, source: 'table' };
    return { model, efforts: [...EFFORTS], default_effort: null, thinking: ['adaptive'], fast: false, ultracode: false, context_window: null, price: null, source: 'unknown' };
  }
  const w = p.wire ?? {};
  const levels = w.effort_levels?.[m] ?? w.effort_levels?.['*'] ?? (p.protocol === 'anthropic' ? ['high' as Effort] : []);
  return {
    model, efforts: levels, default_effort: fitEffort('high', null, levels),
    thinking: p.protocol === 'openai' ? [] : w.thinking === false ? ['off'] : ['adaptive', 'off'],
    fast: false, ultracode: !!w.ultracode, context_window: w.context_window ?? null, price: w.prices?.[m] ?? w.prices?.['*'] ?? null, source: 'provider',
  };
}

const msg = (code: string, args?: Msg['args']): Msg => (args ? { code, args } : { code });

/** controls::resolve and the start of Task.ctl (§4.1 steps 2 and 10): everything an "and" or a minimum
 *  with the role, so a request can only narrow. */
export function startControls(role: Role, p: ProviderInfo, model: string, req: ControlsReq | undefined, stage: boolean): { manifest: Controls; state: ControlState; caps: ModelCaps } {
  const rc = roleControls(role);
  const caps = modelCaps(p, model);
  const first = p.id === 'anthropic';
  const effort = resolveEffort(req?.effort ?? null, rc.default_effort, rc.max_effort, caps.efforts);
  const thinking = caps.thinking.includes(req?.thinking ?? 'adaptive') ? req?.thinking ?? 'adaptive' : caps.thinking[0] ?? 'adaptive';
  const fastOk = !stage && rc.fast;
  const manifest: Controls = {
    ...(effort ? { effort } : {}), ...(rc.max_effort ? { max_effort: rc.max_effort } : {}), ...(rc.default_effort ? { default_effort: rc.default_effort } : {}),
    thinking, fast: fastOk && !!req?.fast && first && caps.fast, fast_ok: fastOk, ultracode: !stage && !!req?.ultracode && rc.ultracode && caps.ultracode, max_agents: rc.max_agents,
  };
  const state: ControlState = {
    effort, max_effort: rc.max_effort, ceiling: ceiling(effort, caps.default_effort, rc.max_effort), thinking, fast: manifest.fast, fast_ok: fastOk && first && caps.fast,
    fast_why: fastWhy(fastOk, role.id, first, caps), fast_state: manifest.fast ? 'on' : null, ultracode: manifest.ultracode, ultracode_ok: manifest.ultracode, workflows_ok: false,
    max_agents: rc.max_agents, model, models: [...new Set([norm(model), norm(p.fast_model ?? model)])], paused: false, locked: stage ? msg('task.ctl.stage_locked') : null, busy: null,
    // what Claude Code lists for the task's model: the model's levels up to the role's cap (Claude Code applies maxEffortLevel)
    seen_effort: null, seen_model: null, session_efforts: caps.efforts.filter((e) => !rc.max_effort || effortRank(e) <= effortRank(rc.max_effort)),
  };
  return { manifest, state, caps };
}
/** taskctl.rs fast_why: the first reason that applies; the role's and the route's do not depend on the model. */
function fastWhy(roleFast: boolean, role: string, first: boolean, caps: ModelCaps): Msg | null {
  return !roleFast ? msg('task.ctl.fast_role', { role }) : !first ? msg('task.ctl.fast_first_party') : !caps.fast ? msg('task.ctl.fast_model') : null;
}
/** controls::ceiling: the lower of the role's cap and the task's effort ("default" counts as the model's). */
function ceiling(effort: Effort | null, modelDefault: Effort | null, cap: Effort | null): Effort | null {
  const e = effort ?? modelDefault;
  if (!e) return cap;
  return cap && effortRank(cap) < effortRank(e) ? cap : e;
}

// ----- the spend meter -------------------------------------------------------------------------------
const usage = (input: number, output: number, cacheRead: number, cacheWrite: number): Usage => ({ input, output, cache_read: cacheRead, cache_write: cacheWrite, cache_write_1h: 0 });
/** A meter of `requests` answers at about this spend, under the task's dollar cap. */
export function meterOf(usd: number, requests: number, cap: number | null, sub = 0): MeterSnapshot {
  const u = usage(Math.round(usd * 52_000), Math.round(usd * 4_100), Math.round(usd * 380_000), Math.round(usd * 21_000));
  const tokens = u.input + u.output + u.cache_read + u.cache_write;
  const agents = sub > 0
    ? [{ agent: null, requests: requests - 3, tokens: Math.round(tokens * (1 - sub)), usd: usd * (1 - sub) }, { agent: 'a34e876f59dafeb66', requests: 3, tokens: Math.round(tokens * sub), usd: usd * sub }]
    : [{ agent: null, requests, tokens, usd }];
  return { requests, usage: u, tokens, usd, unpriced: 0, estimated: 0, aborted: 0, in_flight: 0, cap_usd: cap, cap_tokens: null, exceeded: cap != null && usd >= cap, agents };
}

// ----- each task's record, and what the commands do to it -------------------------------------------
/** `roleDefault`: the role's default effort as the task started (Manifest.controls.default_effort). `capsOf`: what a model
 *  the task switches to can be asked for (lib.rs `task_model_caps`): its service's table, or on an agent's own sign-in the
 *  runtime's own rows (`ownLogin`). */
type TaskCtl = { state: ControlState; caps: ModelCaps; provider: ProviderInfo; roleDefault: Effort | null; live: () => boolean; capsOf: (model: string) => ModelCaps };
const db = new Map<string, TaskCtl>();
/** Questions that wait, by request id. */
const questions = new Map<string, { task: string; tool_use_id: string; questions: QuestionView[] }>();
/** Background tasks by task id: their kind and whether they still run. */
const subtasks = new Map<string, Map<string, { kind: string; live: boolean }>>();
/** Each task's calls in flight (a tool_use without its result yet), as the events played them. */
const inFlight = new Map<string, Set<string>>();
/** Each task's session total (USD): a result's `cost` is the session's running total (agent-host/main.ts),
 *  and the meter's figure follows it during a turn. */
const totals = new Map<string, number>();
/** Each task's turn: an interrupt ends it, and what the script still had for it does not play (QA F11). */
const turns = new Map<string, number>();
/** ctlfail=1: the next model switch fails in the agent process (Controls.failed). */
let failNext = hook('ctlfail');

export function register(task: string, state: ControlState, caps: ModelCaps, provider: ProviderInfo, roleDefault: Effort | null, live: () => boolean) {
  db.set(task, { state, caps, provider, roleDefault, live, capsOf: (model) => modelCaps(provider, model) });
}
/** A task on its agent's own sign-in (C4): its record as the core made it, and its models' capabilities from the runtime's
 *  own rows, at the start and on a switch. */
export function ownLogin(task: string, state: ControlState, capsOf: (model: string) => ModelCaps) {
  const t = db.get(task)!;
  Object.assign(t, { state: { ...state }, capsOf, caps: capsOf(state.model) });
}
export const recordOf = (task: string) => db.get(task)?.state;
/** A record the script sets (the hold after an interrupt, paused=1): the commands then start from it. */
export const adopt = (task: string, state: ControlState) => { db.get(task)!.state = { ...state }; };

const show = (task: string, failed: Msg | null = null) => emit('ade', { kind: 'controls', task_id: task, controls: { ...db.get(task)!.state }, failed } satisfies AdeEvent);

/** What every control checks first (§4.2 step 1): the task is live and unlocked, and (for a change
 *  sent to the agent process) no change is in flight. */
function gate(task: string, lane = true): TaskCtl {
  const t = db.get(task);
  if (!t || !t.live()) throw msg('task.ctl.ended');
  if (t.state.locked) throw t.state.locked;
  if (lane && t.state.busy) throw msg('task.ctl.busy', { op: t.state.busy.op });
  return t;
}

/** A change in flight: the record shows it busy, and after CONTROL_APPLY_MS the agent process answers. */
function fly(task: string, op: string, to: string, apply: (s: ControlState) => ControlState, mayFail = false): Promise<ControlState> {
  const t = db.get(task)!;
  t.state = { ...t.state, busy: { id: `c-${Math.random().toString(16).slice(2, 10)}`, op, to, late: false } };
  void show(task);
  return new Promise((res, rej) => setTimeout(() => {
    if (mayFail && failNext) {
      failNext = false;
      const failed = msg('task.ctl.failed', { detail: 'set_model: Model "claude-sonnet-5-5" is restricted by your organization\'s settings. Using claude-opus-5-5 instead.' });
      t.state = { ...t.state, busy: null };
      void show(task, failed);
      rej(failed);
      return;
    }
    t.state = { ...apply(t.state), busy: null };
    void show(task);
    res({ ...t.state });
  }, CONTROL_APPLY_MS));
}

export function setEffort(task: string, effort: Effort | null): Promise<ControlState> | ControlState {
  const t = gate(task);
  const s = t.state;
  if (effort && s.max_effort && effortRank(effort) > effortRank(s.max_effort)) throw msg('task.ctl.effort_above_cap', { cap: s.max_effort });
  if (effort && !t.caps.efforts.includes(effort)) throw msg('task.ctl.effort_not_offered', { effort });
  // "default" is the role's default as at start, fitted to the cap and the model's levels, else the model's own
  const next = effort ?? resolveEffort(null, t.roleDefault, s.max_effort, t.caps.efforts);
  if (next === s.effort) return { ...s };
  return fly(task, 'effort', next ?? 'default', (x) => ({ ...x, effort: next, ceiling: ceiling(next, t.caps.default_effort, x.max_effort), seen_effort: null }));
}

export function setFast(task: string, on: boolean): Promise<ControlState> | ControlState {
  const t = gate(task);
  if (on && !t.state.fast_ok) throw t.state.fast_why ?? msg('task.ctl.fast_model');
  if (on === t.state.fast) return { ...t.state };
  return fly(task, 'fast', on ? 'on' : 'off', (x) => ({ ...x, fast: on, fast_state: on ? 'on' : 'off' }));
}

/** Off holds at once (taskctl.rs set_task_ultracode): a workflow approval that waits is retired (`retire`), and
 *  the task's running workflows are stopped with the change. */
export function setUltracode(task: string, on: boolean, retire: () => void): Promise<ControlState> | ControlState {
  const t = gate(task);
  if (!t.state.ultracode_ok) throw msg('task.ctl.ultracode_start_only');
  if (on === t.state.ultracode) return { ...t.state };
  const change = fly(task, 'ultracode', on ? 'on' : 'off', (x) => ({ ...x, ultracode: on, workflows_ok: on && x.workflows_ok }));
  if (!on) {
    t.state = { ...t.state, workflows_ok: false };
    retire();
    const workflows = [...(subtasks.get(task)?.entries() ?? [])].filter(([, s]) => s.live && s.kind === 'local_workflow').map(([id]) => id);
    void wait(CONTROL_APPLY_MS / 2).then(() => Promise.all(workflows.map((id) => stopped(task, id))));
  }
  return change;
}

/** Nothing goes to the agent process: a change in flight does not hold it up (taskctl.rs revoke_workflows). */
export function revokeWorkflows(task: string): ControlState {
  const t = gate(task, false);
  t.state = { ...t.state, workflows_ok: false };
  void show(task);
  return { ...t.state };
}

export function setModel(task: string, model: string): Promise<ControlState> {
  const t = gate(task);
  if (!/^[A-Za-z0-9._:/\[\]-]{1,128}$/.test(model)) throw msg('task.ctl.model_invalid');
  if (norm(model) === norm(t.state.model)) throw msg('task.ctl.model_same');
  // No price is no refusal: the task's limit is Claude Code's own budget, which prices every model
  // (taskctl.rs set_task_model). The session's levels for the new model are not known.
  const next = t.capsOf(model);
  return fly(task, 'model', model, (x) => {
    t.caps = next;
    // the role's and the route's reasons stay; only the model's is asked again (taskctl.rs fast_why)
    const why = x.fast_why && x.fast_why.code !== 'task.ctl.fast_model' ? x.fast_why : next.fast ? null : msg('task.ctl.fast_model');
    const effort = x.effort && next.efforts.includes(x.effort) ? x.effort : x.effort && fitEffort(x.effort, x.max_effort, next.efforts);
    return {
      ...x, model, models: [...new Set([...x.models, norm(model)])], fast_ok: why === null, fast_why: why, fast: x.fast && next.fast,
      effort, ceiling: ceiling(effort, next.default_effort, x.max_effort), session_efforts: null, seen_model: null,
    };
  }, true);
}

/** A call of the task started (`done` false) or got its result (true), as the events played it. */
export function noteStep(task: string, id: string, done: boolean) {
  const s = inFlight.get(task) ?? new Set<string>();
  if (done) s.delete(id); else s.add(id);
  inFlight.set(task, s);
}
/** The session's total as a result or the meter said it (it never goes down). */
export function noteSpend(task: string, usd: number) {
  totals.set(task, Math.max(totals.get(task) ?? 0, usd));
}
/** The session's total once a turn that spends `add` more ends: what its result's `cost` says. */
export const costAfter = (task: string, add: number) => Math.round(((totals.get(task) ?? 0) + add) * 10_000) / 10_000;
/** The task's turn, by number: what was scripted for a turn plays while it is still the task's turn (an
 *  interrupt ends it, `interrupt`). */
export const turnOf = (task: string) => turns.get(task) ?? 0;
/** The context window of the task's model, and where Claude Code compacts it: the service's window
 *  (「能力与价格」), else the size assumed for a third party's model; a first-party model's own. */
export function windowOf(task: string): { max: number; at: number } {
  const p = db.get(task)!.provider;
  const max = p.id === 'anthropic' ? FIRST_PARTY_WINDOW : p.wire?.context_window ?? ASSUMED_WINDOW;
  return { max, at: max - COMPACT_RESERVE };
}

/** The interrupt (§4.9), in the core's order (taskctl.rs interrupt_task, e2e-controls run 8): the hold is set
 *  and shown, every card and question that waits is retired, the agent process confirms (the core's note
 *  says what still runs), the calls in flight end, and then the interrupted turn ends. As Claude Code does
 *  (spec A5), the interrupt stops the task's subagents and workflows and leaves its background commands
 *  running; what the script still had for the turn does not play (QA F11). */
export async function interrupt(task: string, retire: () => string[]): Promise<void> {
  const t = db.get(task);
  if (!t || !t.live()) throw msg('task.ctl.ended');
  if (t.state.locked) throw t.state.locked;
  turns.set(task, turnOf(task) + 1);
  t.state = { ...t.state, paused: true };
  await show(task);
  const cut = retire();
  for (const [rid, q] of questions) {
    if (q.task !== task) continue;
    questions.delete(rid);
    cut.push(q.tool_use_id);
    await emit('ade', { kind: 'question_resolved', task_id: task, request_id: rid, tool_use_id: q.tool_use_id, outcome: 'cancelled' } satisfies AdeEvent);
  }
  await wait(INTERRUPT_MS);
  const live = [...(subtasks.get(task)?.entries() ?? [])].filter(([, s]) => s.live);
  for (const [id] of live.filter(([, s]) => s.kind === 'local_agent' || s.kind === 'local_workflow')) await stopped(task, id);
  const running = live.filter(([, s]) => s.kind === 'local_bash').length;
  await emit('ade', { kind: 'notice', task_id: task, msg: msg('task.notice.paused', { running }) } satisfies AdeEvent);
  // the retired approvals' calls end with the core's answer, every other call in flight with Claude Code's
  for (const id of [...(inFlight.get(task) ?? [])]) {
    noteStep(task, id, true);
    await emit('ade', { kind: 'agent', task_id: task, event: { kind: 'tool_result', tool_use_id: id, is_error: true, preview: cut.includes(id) ? 'Interrupted by the user in Secure ADE.' : CUT_RESULT } } satisfies AdeEvent);
  }
  const cost = costAfter(task, INTERRUPT_SPEND);
  noteSpend(task, cost);
  await emit('ade', { kind: 'agent', task_id: task, event: { kind: 'result', subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_tools', interrupted: true, turns: 7, cost } } satisfies AdeEvent);
}

/** The user's next message lifts the hold (§4.9 step 6). */
export async function resume(task: string) {
  const t = db.get(task);
  if (!t?.state.paused) return;
  t.state = { ...t.state, paused: false };
  await show(task);
}

export function noteSubtask(task: string, id: string, kind: string, live: boolean) {
  const m = subtasks.get(task) ?? new Map();
  m.set(id, { kind, live });
  subtasks.set(task, m);
}
/** A background task Claude Code reports stopped: its end, and the live set without it. */
async function stopped(task: string, sub: string) {
  const s = subtasks.get(task)?.get(sub);
  if (s) s.live = false;
  await emit('ade', { kind: 'agent', task_id: task, event: { kind: 'subtask', state: 'ended', id: sub, status: 'stopped', summary: '' } } satisfies AdeEvent);
  await emit('ade', { kind: 'agent', task_id: task, event: { kind: 'subtasks', live: [...(subtasks.get(task)?.entries() ?? [])].filter(([, v]) => v.live).map(([k]) => k) } } satisfies AdeEvent);
}
/** Holds the control lane while the agent process works (taskctl.rs `begin`), then frees it and shows the record. */
async function lane(task: string, op: string, to: string, work: () => Promise<void>) {
  const t = db.get(task)!;
  t.state = { ...t.state, busy: { id: `c-${Math.random().toString(16).slice(2, 10)}`, op, to, late: false } };
  await show(task);
  await wait(CONTROL_APPLY_MS);
  await work();
  t.state = { ...t.state, busy: null };
  await show(task);
}
/** Only running background work can be stopped (taskctl.rs stop_subtask). */
export function stopSubtask(task: string, sub: string): Promise<void> {
  gate(task);
  const s = subtasks.get(task)?.get(sub);
  if (!s || !s.live) throw msg('task.ctl.subtask_unknown');
  return lane(task, 'stop_subtask', sub, () => stopped(task, sub));
}
/** A context report on request (taskctl.rs refresh_context): the report (made once the task is known to be live),
 *  then the lane is free. */
export function refreshContext(task: string, report: () => AdeEvent): Promise<void> {
  gate(task);
  return lane(task, 'context', '', () => emit('ade', report()));
}

export const noteQuestion = (rid: string, task: string, toolUseId: string, qs: QuestionView[]) => { questions.set(rid, { task, tool_use_id: toolUseId, questions: qs }); };

/** build_answers (§2.1): every answer names a question; its labels are that question's; one label only
 *  when it is not multiple choice; something answered. */
export function takeAnswer(rid: string, answers: AnswerReq[]): { task: string; tool_use_id: string; text: string } {
  const q = questions.get(rid);
  if (!q) throw msg('task.question.gone');
  const fits = answers.length > 0 && answers.some((a) => a.labels.length > 0 || !!a.other) && answers.every((a) => {
    const v = q.questions.find((x) => x.question === a.question);
    return !!v && (v.multi || a.labels.length <= 1) && a.labels.every((l) => v.options.some((o) => o.label === l));
  });
  if (!fits) throw msg('task.question.mismatch');
  questions.delete(rid);
  return { task: q.task, tool_use_id: q.tool_use_id, text: answers.map((a) => `"${a.question}"="${[...a.labels, ...(a.other ? [a.other] : [])].join(', ')}"`).join(', ') };
}
export function dropQuestion(rid: string): { task: string; tool_use_id: string } {
  const q = questions.get(rid);
  if (!q) throw msg('task.question.gone');
  questions.delete(rid);
  return { task: q.task, tool_use_id: q.tool_use_id };
}

/** 「本任务内都允许」 on a workflow approval: the task's record keeps it (§4.5). */
export function allowWorkflows(task: string) {
  const t = db.get(task);
  if (!t) return;
  t.state = { ...t.state, workflows_ok: true };
  void show(task);
}

/** The sample workflow and its script (the model's words: a name, a description). */
export const WF_SCRIPT = (name: string, description: string) =>
  `export const meta = { name: ${JSON.stringify(name)}, description: ${JSON.stringify(description)} }\n\nconst areas = ['security', 'style', 'tests']\nconst found = await Promise.all(areas.map((a) => agent(\`Review src/auth for \${a} issues\`, { label: a })))\nreturn found.join('\\n')\n`;
export const wfMeta = (name: string, description: string): WorkflowMeta => ({ name, description, bytes: new TextEncoder().encode(WF_SCRIPT(name, description)).length, sha256: '9f2c41d07a5b3e18c0d4f7a2b6e1d9c3a5f8e7b0c2d4a6f8e1b3d5c7a9f0e2d4' });
/** The workflow agents' ids, as Claude Code names them. */
export const WF_AGENTS: AgentRef[] = [{ id: 'wf_c201aa61-b0f-1', kind: 'workflow-subagent' }, { id: 'wf_c201aa61-b0f-2', kind: 'workflow-subagent' }];
export const SUB_AGENT: AgentRef = { id: 'a34e876f59dafeb66', kind: 'general-purpose' };
