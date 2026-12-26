// App state: tasks with their conversation, tool "steps" (with timing and policy decisions),
// pending approvals and network activity. Pure reducer over core events.
import type {
  AdeEvent, AgentRef, CallEvent, ContextInfo, ControlState, DismissReason, EvidenceProgress, LoopSignal, Memory, MemoryKind, Msg, NetEvent, PermissionEvent, Plan, PlanState, QuestionEvent,
  QuestionOutcome, RetryEvent, Run, RuntimeStatus, SubtaskEvent, TaskInfo, Verdict,
} from './api';
import { knownAction, type KnownAction } from './call.ts';
import { BUDGET_NOTICES, budgetNear, controlNotes, type AgentAct } from './controls.ts';
import { reveal } from './hidden.ts';
import type { Txt } from './i18n/types';
import { own } from './own.ts';
import type { InstallProgress } from './runtimes';
import { followSource } from './evidence.ts';
import { targetOf } from './target.ts';

/** `agent`: the subagent or workflow agent that made the call, as the core checked it (null: the main agent). */
export type Decision = { state: 'pending' | 'allow' | 'deny' | 'cancelled'; by: string; reason: string | null; requestId?: string; agent?: AgentRef | null };

export type Step = {
  toolUseId: string;
  name: string;
  input: Record<string, unknown>;
  sub: boolean;
  startedAt: number;
  endedAt?: number;
  result?: { is_error: boolean; preview: string };
  /** Its error came while the task held after the user's interrupt: the interrupt cut it short (QA F3). */
  cut?: true;
  /** Its turn (a main-agent step) or its task ended before its result came: it never finished (QA F8). */
  unrun?: true;
  /** How the core classed the call (a `call` event's action, runtime-spec §1.3, from MR.4), its class one the
   *  window knows: any other is `other` (§8.1). Absent for a `tool_use`, and for a core that sends none. */
  action?: KnownAction;
  /** The call ran without a request (`call_observed`, §2.3): its step is marked 「未经询问」 (§8.5). */
  observed?: true;
};
/** An approval that waits, as the window keeps it: the core's event, its action's class one the window knows. */
export type Approval = Omit<PermissionEvent, 'action'> & { action?: KnownAction | null; t: number };

export type Item =
  /** by "secure-ade": written by the core to a pipeline stage, not by the user; "send_back", "reject": the core wrote it
   *  from a verdict at the user's word, `note` the user's own (step 6, §4.5) */
  | { id: number; type: 'user'; text: string; t: number; by?: string; note?: string | null }
  | { id: number; type: 'text'; text: string; sub: boolean; t: number }
  | { id: number; type: 'steps'; stepIds: string[] }
  | { id: number; type: 'session'; model: string; version: string; tools: number }
  /** interrupted, held: set by the core (controls-spec §3.4); terminal_reason: the SDK's; cost: the SDK's running total. */
  | { id: number; type: 'turn'; ok: boolean; subtype: string; turns?: number; cost?: number; duration_ms?: number; errors?: string[]; terminal_reason?: string; interrupted?: boolean; held?: boolean }
  /** `code`: the agent process's own code (host.*), said from the catalog instead of `text`. */
  | { id: number; type: 'note'; tone: 'info' | 'error' | 'state'; text: string; detail?: string | null; code?: `host.${string}` }
  | { id: number; type: 'memory'; items: { id: string; kind: MemoryKind; by: string; text: string }[]; withheld: number; project: string }
  // Task controls (controls-spec §8.3)
  /** The main agent's thinking: consecutive thinking events are one block. `done`: the tokens of the
   *  blocks merged into it already; `tokens`: the running estimate of the one being written (null:
   *  none came); `open`: thinking tokens arrive and no text has closed it yet. */
  | { id: number; type: 'thinking'; text: string; redacted: boolean; done: number; tokens: number | null; open: boolean }
  /** The calls of a subagent or workflow agent that have no step: their rows are `agentActs[agent.id]`. */
  | { id: number; type: 'agent_block'; agent: AgentRef }
  /** The core's own voice: a notice about the task, or a change of controls that failed (`op`: the
   *  change it was, `busy.op` of the record before, which names it). */
  | { id: number; type: 'core'; msg: Msg; tone: 'info' | 'block'; op?: string | null }
  /** What Claude Code said (a host `notice` event): the agent's words. */
  | { id: number; type: 'cc'; text: string }
  /** A change of controls the core applied: the notes are made from the two records when drawn. */
  | { id: number; type: 'ctl'; before: ControlState; after: ControlState }
  /** A note of the window's own (the meter near its cap, fast mode cooling down). */
  | { id: number; type: 'ctlnote'; note: Txt }
  /** Step 6 (§5.2 item 3): a push, where it happened. A plain task's names its verdict (turn, stop), which says what
   *  went back; a stage task's (the `pushed` event) has none. `after`: an after-stop push; `reason`: the exact model text. */
  | { id: number; type: 'push'; turn: number | null; stop: number | null; n: number; cap: number; after: boolean; reason: string | null }
  /** Step 6: a verdict made without a stop (「现在检查」), where it came: drawn as its own evidence line. */
  | { id: number; type: 'evidence'; turn: number; stop: number }
  /** Step 6 (§4.11, §5.5): the loop's second signal, where it came: a card (the core interrupts the turn with it). */
  | { id: number; type: 'loop'; signal: LoopSignal }
  /** Step 6 (§4.12, §5.5): a compaction the runtime reported, as a divider: its trigger, and the token counts before and
   *  after it (null where the runtime gave none). */
  | { id: number; type: 'compacted'; trigger: string; pre: number | null; post: number | null }
  /** Step 6 (§3.4, §5.5): a loop note or the core's brief that went with a message the core composed, on a runtime without
   *  batch or compaction context: drawn under that message. `text`: the exact model text. */
  | { id: number; type: 'carried'; what: 'loop' | 'brief'; text: string };

/** The calls of one subagent or workflow agent that have no step: the newest rows, and counts of all. */
export type AgentActs = { agent: AgentRef; rows: AgentAct[]; total: number; denied: number };
/** A question that waits for the user, with when it arrived. */
export type QuestionWait = QuestionEvent & { t: number };

export type TaskView = TaskInfo & {
  items: Item[];
  steps: Record<string, Step>;
  stepOrder: string[];
  decisions: Record<string, Decision>;
  costUsd: number;
  createdAt: number;
  lastAt: number;
  /** what the agent is doing right now, for the ambient status line */
  current: string | null;
  // Task controls (controls-spec §8.7). `controls`, `meter` and `caps` are TaskInfo's: absent from a
  // core that sends none, and then kept current by the core's events.
  /** The change that failed last and the control it was (the operation in flight), until the next change. */
  failed: { op: string | null; msg: Msg } | null;
  /** Questions that wait for the user's answer. */
  questions: QuestionWait[];
  /** How each settled question ended, by its tool use id (its request id when it has none). */
  answered: Record<string, QuestionOutcome>;
  /** The host's background-task events in order, stamped with when they arrived; one progress event per task. */
  subtasks: SubtaskEvent[];
  /** How full the context window is, as last reported. */
  context: ContextInfo | null;
  /** Calls of subagents and workflow agents that have no step, by agent id. */
  agentActs: Record<string, AgentActs>;
  /** Step 6 (§5.7): the core's verdicts by turn and stop, in the order they came; one with the same (turn, stop) replaces the
   *  earlier (the after-stop lane's update). `TaskInfo.evidence`, the last one, keeps the core's name. */
  verdicts: Verdict[];
  /** What the core gathers for a stop now, by lane: the gate lane until the decision, the after-stop lane until its checks end. */
  evidenceProgress: { gate: EvidenceProgress | null; after: EvidenceProgress | null };
};

export type NetRow = NetEvent & { id: number; t: number };
export type State = {
  tasks: Record<string, TaskView>; order: string[]; approvals: Approval[]; net: NetRow[];
  /** AskUserQuestion calls that wait for the user, every task's (the inspector and the attention counts). */
  questions: QuestionWait[];
  /** project memory, kept current by the core's memory events */
  memories: Record<string, Memory>;
  /** project plans and proposals, by project id */
  plans: Record<string, PlanState>;
  /** gate runs in progress: project id -> phase and the check running now */
  gates: Record<string, { phase: string; check: string | null }>;
  /** pipeline runs, kept current by the core's run events (whole records) */
  runs: Record<string, Run>;
  /** what the core is doing for a run right now (RunActivity); absent when idle */
  activity: Record<string, string>;
  /** The agent runtimes in registry order, kept current by the core's `runtimes` events (runtime-spec
   *  §11.2); null until the core has answered list_runtimes (a core without it leaves it null). */
  runtimes: RuntimeStatus[] | null;
  /** Entries and tool maps that did not load, as the core said them (§4.3). */
  problems: Msg[];
  /** The console the core opened for each runtime (install, update, sign-in, setup), by runtime id. */
  installs: Record<string, InstallProgress>;
  /** Step 6: a project's folder check in progress (「现在检查这个文件夹」), its newest progress, by project id. */
  evidenceProject: Record<string, EvidenceProgress>;
};
export type Action = { type: 'event'; e: AdeEvent } | { type: 'task'; info: TaskInfo } | { type: 'memories'; list: Memory[] } | { type: 'memory'; m: Memory }
  | { type: 'plans'; list: PlanState[] } | { type: 'plan'; st: PlanState } | { type: 'gate_started'; project: string; phase: string }
  | { type: 'runs'; list: Run[] } | { type: 'run'; run: Run }
  /** list_runtimes' answer; one runtime's status (check_runtime, choose_runtime_path, an import); the problems */
  | { type: 'runtimes'; list: RuntimeStatus[] } | { type: 'runtime'; status: RuntimeStatus } | { type: 'runtime_removed'; id: string } | { type: 'problems'; list: Msg[] }
  /** the window asked the core to open a console for this runtime: it waits for it; the core refused to
   *  open it (the command's hash no longer matches, or the console could not start): there is none */
  | { type: 'console_started'; runtime: string } | { type: 'console_refused'; runtime: string };

export const initialState: State = { tasks: {}, order: [], approvals: [], net: [], questions: [], memories: {}, plans: {}, gates: {}, runs: {}, activity: {}, runtimes: null, problems: [], installs: {}, evidenceProject: {} };

/** A runtime's status put in its place in the list (a new entry goes at the end, as the core orders
 *  user entries after the built-in ones). */
function withRuntime(list: RuntimeStatus[] | null, st: RuntimeStatus): RuntimeStatus[] {
  const at = (list ?? []).findIndex((x) => x.id === st.id);
  return at < 0 ? [...(list ?? []), st] : list!.map((x, i) => (i === at ? st : x));
}

/** Network rows the window keeps for the inspector's 网络 tab, newest first (the audit chain keeps them all). */
export const NET_ROWS_KEPT = 500;
/** Rows an agent block keeps, newest last; older calls are folded into its counts (controls-spec §8.3 item 7). */
export const AGENT_ROWS_KEPT = 50;
/** The kinds of network event the 网络 tab draws; one of another kind (a newer core's) is not listed. */
export const NET_KINDS: ReadonlySet<string> = new Set(['connect', 'model', 'rejected']);
/** Core notices that say the task was stopped (by its spend limit): drawn in the refused tone. */
export const STOP_NOTICES: ReadonlySet<string> = BUDGET_NOTICES;
/** Core notices that say how an interrupt left the task (it holds, or queued messages run now). The core sends one
 *  when the agent process confirms the interrupt, before the interrupted turn ends (e2e-controls run 8): that
 *  turn's line is put above it, so the conversation reads in the order things mean. */
export const HOLD_NOTICES: ReadonlySet<string> = new Set(['task.notice.paused', 'task.notice.queued']);

let seq = 0;
const now = () => Date.now();

function created(id: string) {
  const m = /^t(\d+)-/.exec(id);
  return m ? Number(m[1]) * 1000 : now();
}

function blank(id: string): TaskView {
  return {
    id, name: id, worktree: '', model: '', state: 'starting', manifest_yaml: '',
    items: [], steps: {}, stepOrder: [], decisions: {}, costUsd: 0, createdAt: created(id), lastAt: now(), current: '正在启动',
    failed: null, questions: [], answered: {}, subtasks: [], context: null, agentActs: {}, verdicts: [], evidenceProgress: { gate: null, after: null },
  };
}

/** A call of a subagent or workflow agent without a step of its own (a workflow agent's calls never
 *  have one): a new row of its block, or the row of the same request decided. The first call of an
 *  agent puts its block into the conversation. */
function withAct(t: TaskView, agent: AgentRef, row: AgentAct): TaskView {
  const had = t.agentActs[agent.id];
  // a decision of a call that waited is the same call: its row changes, the count does not
  const at = had ? had.rows.findIndex((r) => r.id === row.id) : -1;
  const rows = at >= 0 ? had!.rows.map((r, i) => (i === at ? row : r)) : [...(had?.rows ?? []), row].slice(-AGENT_ROWS_KEPT);
  const acts: AgentActs = {
    agent: had?.agent ?? agent, rows,
    total: (had?.total ?? 0) + (at >= 0 ? 0 : 1),
    denied: (had?.denied ?? 0) + (row.state === 'deny' ? 1 : 0),
  };
  const items = had ? t.items : [...t.items, { id: ++seq, type: 'agent_block' as const, agent }];
  return { ...t, items, agentActs: { ...t.agentActs, [agent.id]: acts } };
}
/** The call has a step (the main agent's, a subagent's): its decision goes on the step; else it is an agent's row. */
const hasStep = (t: TaskView, toolUseId: string | null) => !!toolUseId && !!t.steps[toolUseId];

/** A call the agent made, as a step: in the run of steps that ends the conversation, or a new run. */
function withStep(t: TaskView, step: Step): TaskView {
  const last = t.items[t.items.length - 1];
  const items = last?.type === 'steps'
    ? [...t.items.slice(0, -1), { ...last, stepIds: [...last.stepIds, step.toolUseId] }]
    : [...t.items, { id: ++seq, type: 'steps' as const, stepIds: [step.toolUseId] }];
  return { ...t, items, steps: { ...t.steps, [step.toolUseId]: step }, stepOrder: [...t.stepOrder, step.toolUseId], current: step.name };
}
/** A `call` or `call_observed` (runtime-spec §3.5) is a step as a `tool_use` is, under its call id; a sub-agent's
 *  is a sub-agent's step. A `call_observed` for a call whose step is there marks that step. The runtime names the
 *  call: only a step of that name answers, never what every object inherits (W7). */
function withCall(t: TaskView, ev: CallEvent): TaskView {
  const action = ev.action ? { action: knownAction(ev.action) } : {};
  const observed = ev.kind === 'call_observed' ? { observed: true as const } : {};
  const had = own(t.steps, ev.call_id);
  if (had && ev.kind === 'call_observed') return { ...t, steps: { ...t.steps, [ev.call_id]: { ...had, ...action, ...observed } } };
  return withStep(t, { toolUseId: ev.call_id, name: ev.tool, input: ev.input, sub: !!ev.agent, startedAt: now(), ...action, ...observed });
}

/** The keys a retry is said with (Appendix B): with the failed request's status when the runtime gave one. */
export const RETRY_KEYS: ReadonlySet<string> = new Set(['task.retry', 'task.retry.status']);
/** A model request the runtime retries (runtime-spec §3.5 `retry`), said from the catalog: one quiet line for a run
 *  of retries, the newest attempt's, so a service that is slow to answer does not fill the conversation. */
function withRetry(t: TaskView, ev: RetryEvent): TaskView {
  const note: Txt = typeof ev.status === 'number'
    ? { k: 'task.retry.status', p: { attempt: ev.attempt, max: ev.max, status: ev.status } }
    : { k: 'task.retry', p: { attempt: ev.attempt, max: ev.max } };
  const last = t.items[t.items.length - 1];
  if (last?.type === 'ctlnote' && RETRY_KEYS.has(last.note.k)) return { ...t, items: [...t.items.slice(0, -1), { ...last, note }] };
  return { ...t, items: [...t.items, { id: ++seq, type: 'ctlnote', note }] };
}

/** A thinking event, or thinking tokens: merged into the thinking block that ends the conversation. */
function withThinking(t: TaskView, f: (b: Extract<Item, { type: 'thinking' }> | null) => Extract<Item, { type: 'thinking' }>): TaskView {
  const last = t.items[t.items.length - 1];
  const open = last?.type === 'thinking' ? last : null;
  const next = f(open);
  return { ...t, items: open ? [...t.items.slice(0, -1), next] : [...t.items, next] };
}

/** One progress event per background task: a later one is laid over the earlier (what it does not
 *  carry, an agent list, stays: the core sends a field it has no value for as null). Started and ended
 *  events are kept as they came. */
function withSubtask(list: SubtaskEvent[], e: SubtaskEvent): SubtaskEvent[] {
  if (e.kind === 'subtask' && e.state === 'progress') {
    const at = list.findIndex((x) => x.kind === 'subtask' && x.state === 'progress' && x.id === e.id);
    const given = Object.fromEntries(Object.entries(e).filter(([, v]) => v != null));
    if (at >= 0) return list.map((x, i) => (i === at ? { ...x, ...given } as SubtaskEvent : x));
  }
  return [...list, e];
}

/** Steps without a result when their turn ended (`mainOnly`: the main agent's; a background
 *  subagent's work goes on after the turn) or their task did: they never finished, and say so
 *  instead of spinning on (QA F8). A result that still comes takes over. */
function endSteps(steps: Record<string, Step>, mainOnly: boolean): Record<string, Step> {
  const at = now();
  let out = steps;
  for (const [id, st] of Object.entries(steps)) {
    if (st.result || st.unrun || (mainOnly && st.sub)) continue;
    if (out === steps) out = { ...steps };
    out[id] = { ...st, endedAt: at, unrun: true };
  }
  return out;
}

/** An interrupted turn's line goes above the hold's note: the core sends the note when the agent
 *  process confirms the interrupt, before the turn ends, and the agent's last words may come in
 *  between (e2e-controls run 8, QA F9). The newest such note since the user's last message moves
 *  under the line; anything else keeps its place. */
function aboveHold(items: Item[], turn: Item): Item[] {
  for (let j = items.length - 1; j >= 0; j--) {
    const x = items[j];
    if (x.type === 'user') break;
    if (x.type === 'core' && HOLD_NOTICES.has(x.msg.code)) return [...items.slice(0, j), ...items.slice(j + 1), turn, x];
  }
  return [...items, turn];
}

/** A verdict of the core (step 6, §3.4, §5.7): it replaces the one of the same turn and stop (the after-stop lane's
 *  update), else it joins the task's list. A push goes into the conversation where it happened: the gate lane's when its
 *  stop is decided, an after-stop push when the update says it went. A verdict made without a stop (「现在检查」) is a line
 *  of its own where it came; a turn's own verdicts are drawn on its turn item. The gate lane ends with the decision, the
 *  after-stop lane when no check waits for it any more. */
function withVerdict(t: TaskView, v: Verdict): TaskView {
  const at = t.verdicts.findIndex((x) => x.turn === v.turn && x.stop === v.stop);
  const prev = at >= 0 ? t.verdicts[at] : null;
  // an update reaches the later stops that took this verdict over unchanged (`inherited`): the after-stop lane's result can come
  // after the next stop (seen in e2e run 19b), and those stops' files are the same
  const verdicts = (prev ? t.verdicts.map((x, i) => (i === at ? v : x)) : [...t.verdicts, v])
    .map((x) => (prev && x.inherited?.[0] === v.turn && x.inherited[1] === v.stop ? followSource(x, v) : x));
  const items: Item[] = [...t.items];
  const push = (after: boolean): Item => ({ id: ++seq, type: 'push', turn: v.turn, stop: v.stop, n: v.pushes, cap: v.cap, after, reason: v.reason });
  if (!prev && v.decision === 'push') items.push(push(false));
  if (v.after_push && !prev?.after_push) items.push(push(true));
  if (!prev && v.stop === 0 && !v.cut) items.push({ id: ++seq, type: 'evidence', turn: v.turn, stop: v.stop });
  const waiting = v.checks.some((c) => c.not_run === 'after');
  return { ...t, verdicts, items, evidenceProgress: { gate: null, after: waiting ? t.evidenceProgress.after : null } };
}

/** A message the core composed for the agent (step 6, §4.11): a push (the gate lane's, an after-stop one, a stage's), or a
 *  user message the core wrote (`by`: a send-back, 「其实没好」, a stage's instruction). Never the user's own message. */
const coreMessage = (it: Item): boolean => it.type === 'push' || (it.type === 'user' && !!it.by);
/** A loop note or the core's brief went with the core's message just before it (§3.4, §4.11, §4.12): it lands under that
 *  message, after a note that went with it already, whatever came between them (the agent's next words). */
function withCarried(t: TaskView, what: 'loop' | 'brief', text: string): TaskView {
  let at = t.items.length;
  for (let j = t.items.length - 1; j >= 0; j--) if (coreMessage(t.items[j])) { at = j + 1; break; }
  while (at < t.items.length && t.items[at].type === 'carried') at++;
  return { ...t, items: [...t.items.slice(0, at), { id: ++seq, type: 'carried', what, text }, ...t.items.slice(at)] };
}
/** What a carried note at `index` is drawn under (§5.5): a push's stitch, or a user message the core wrote; null when no
 *  message the core composed stands right above its notes. */
export function carrierOf(items: readonly Item[], index: number): 'push' | 'user' | null {
  let j = index - 1;
  while (j >= 0 && items[j].type === 'carried') j--;
  const m = j >= 0 ? items[j] : null;
  return m && coreMessage(m) ? (m.type === 'push' ? 'push' : 'user') : null;
}

/** The dismissals the user made, per task and hit, kept while the app runs (step 6, §5.2 item 4): the core leaves a
 *  dismissed hit out of later verdicts, and the row it was dismissed on says what was chosen. */
const dismissedHits = new Map<string, DismissReason>();
export const dismissals = {
  get: (task: string, hit: string): DismissReason | undefined => dismissedHits.get(`${task}|${hit}`),
  set: (task: string, hits: readonly string[], reason: DismissReason) => { for (const h of hits) dismissedHits.set(`${task}|${h}`, reason); },
};

function withTask(s: State, id: string, f: (t: TaskView) => TaskView): State {
  const t = f(s.tasks[id] ?? blank(id));
  return { ...s, tasks: { ...s.tasks, [id]: { ...t, lastAt: now() } }, order: s.order.includes(id) ? s.order : [id, ...s.order] };
}

export const STATE_LABEL: Record<string, string> = {
  starting: '启动中', running: '运行中', stopping: '正在停止', stopped: '已停止', ended: '已结束', failed: '出错退出',
};
export const isLive = (state: string) => state === 'starting' || state === 'running' || state === 'stopping';
/** A plain task whose turn has finished: its agent waits for the user's next message (SM-6). The
 *  core keeps such a task 'running': its host is alive and it still holds its folder and project.
 *  The window says that nothing is being done right now. */
export const betweenTurns = (t: TaskView) => t.state === 'running' && t.current === null;
/** A task doing something now: live, and not waiting for the user's next message. */
export const isBusy = (t: TaskView) => isLive(t.state) && !betweenTurns(t);
/** The word for a task's state as the window shows it. */
export const taskWord = (t: TaskView) => (betweenTurns(t) ? '等你回复' : STATE_LABEL[t.state] ?? t.state);
/** The status bar's words for what is being worked on now (SM-7): plain tasks in a turn and
 *  pipeline runs that work, each said in its own sentence. */
export function workText(tasks: number, runs: number): string {
  if (tasks && runs) return `${tasks} 个任务和 ${runs} 个流水线在运行`;
  if (runs) return `${runs} 个流水线在运行`;
  if (tasks) return `${tasks} 个任务运行中`;
  return '空闲';
}
/** The pipeline run a task is a stage of (set by the core only), if any. */
export const stageRun = (t: TaskInfo) => t.stage?.run ?? t.manifest?.stage?.run;

/** A run record replaces the one held only when it is not older: a list_runs answer can arrive
 *  after the events that followed it. epoch is bumped by every user action and restart. */
function withRun(runs: Record<string, Run>, r: Run): Record<string, Run> {
  const old = runs[r.id];
  if (old && (old.epoch > r.epoch || (old.epoch === r.epoch && old.updated_ms > r.updated_ms))) return runs;
  return { ...runs, [r.id]: r };
}

export function reducer(s: State, a: Action): State {
  if (a.type === 'memories') return { ...s, memories: Object.fromEntries(a.list.map((m) => [m.id, m])) };
  if (a.type === 'memory') return { ...s, memories: { ...s.memories, [a.m.id]: a.m } };
  if (a.type === 'plans') return { ...s, plans: Object.fromEntries(a.list.map((p) => [p.project, p])) };
  if (a.type === 'plan') return { ...s, plans: { ...s.plans, [a.st.project]: a.st } };
  if (a.type === 'gate_started') return { ...s, gates: { ...s.gates, [a.project]: { phase: a.phase, check: null } } };
  if (a.type === 'runs') return { ...s, runs: a.list.reduce(withRun, s.runs) };
  if (a.type === 'run') return { ...s, runs: withRun(s.runs, a.run) };
  if (a.type === 'runtimes') return { ...s, runtimes: a.list };
  if (a.type === 'runtime') return { ...s, runtimes: withRuntime(s.runtimes, a.status) };
  if (a.type === 'runtime_removed') return { ...s, runtimes: (s.runtimes ?? []).filter((x) => x.id !== a.id) };
  if (a.type === 'problems') return { ...s, problems: a.list };
  if (a.type === 'console_started') return { ...s, installs: { ...s.installs, [a.runtime]: { state: 'waiting', exit_code: null } } };
  if (a.type === 'console_refused') return { ...s, installs: Object.fromEntries(Object.entries(s.installs).filter(([id]) => id !== a.runtime)) };
  if (a.type === 'task') {
    // the core's events since are newer than a record asked for earlier: they keep what they set
    return withTask(s, a.info.id, (t) => ({
      ...t, ...a.info, state: t.state !== 'starting' ? t.state : a.info.state,
      controls: t.controls ?? a.info.controls, meter: t.meter ?? a.info.meter, caps: t.caps ?? a.info.caps,
      // the record's last verdict, until the core's events say more (step 6)
      verdicts: t.verdicts.length || !a.info.evidence ? t.verdicts : [a.info.evidence],
    }));
  }
  const e = a.e;
  switch (e.kind) {
    case 'agent':
      return withTask(s, e.task_id, (t) => {
        const ev = e.event;
        switch (ev.kind) {
          case 'user':
            return { ...t, items: [...t.items, { id: ++seq, type: 'user', text: ev.text, t: now(), by: ev.by, ...(ev.note != null ? { note: ev.note } : {}) }], current: '正在思考' };
          // a stage task's stop push (step 6, §3.4): the core's, where it happened
          case 'pushed':
            return { ...t, items: [...t.items, { id: ++seq, type: 'push', turn: null, stop: null, n: ev.n, cap: ev.cap, after: false, reason: ev.reason }] };
          // a loop note or the core's brief that went with the core's message (step 6, §3.4): under that message
          case 'carried':
            return withCarried(t, ev.what, ev.text);
          case 'text':
            return { ...t, items: [...t.items, { id: ++seq, type: 'text', text: ev.text, sub: !!ev.sub, t: now() }], current: '正在思考' };
          case 'tool_use':
            return withStep(t, { toolUseId: ev.id, name: ev.name, input: ev.input ?? {}, sub: !!ev.sub, startedAt: now() });
          // runtime-spec §3.5, §8.5 (from MR.4): the calls of every runtime, with the core's action
          case 'call':
          case 'call_observed':
            return withCall(t, ev);
          case 'tool_result': {
            const st = t.steps[ev.tool_use_id];
            if (!st) return t;
            // an error that comes while the task holds after an interrupt is the interrupt's doing, not the tool's
            const { unrun: _late, ...step } = st;
            const cut = ev.is_error && !!t.controls?.paused ? { cut: true as const } : {};
            return { ...t, steps: { ...t.steps, [ev.tool_use_id]: { ...step, endedAt: now(), result: { is_error: ev.is_error, preview: ev.preview }, ...cut } }, current: '正在思考' };
          }
          case 'session':
            return { ...t, items: [...t.items, { id: ++seq, type: 'session', model: ev.model, version: ev.version, tools: ev.tools?.length ?? 0 }] };
          case 'result': {
            const turn: Item = {
              id: ++seq, type: 'turn', ok: !ev.is_error, subtype: ev.subtype, turns: ev.turns, cost: ev.cost, duration_ms: ev.duration_ms, errors: ev.errors,
              terminal_reason: ev.terminal_reason, interrupted: ev.interrupted, held: ev.held,
            };
            const items = ev.interrupted ? aboveHold(t.items, turn) : [...t.items, turn];
            // the turn ended: no stop of it waits on the gate lane any more (step 6)
            const evidenceProgress = { ...t.evidenceProgress, gate: null };
            return { ...t, items, steps: endSteps(t.steps, true), costUsd: typeof ev.cost === 'number' ? ev.cost : t.costUsd, current: null, evidenceProgress };
          }
          case 'retry':
            return withRetry(t, ev);
          case 'error':
            return { ...t, items: [...t.items, { id: ++seq, type: 'note', tone: 'error', text: ev.message, code: ev.code }] };
          case 'memory':
            return { ...t, items: [...t.items, { id: ++seq, type: 'memory', items: ev.items, withheld: ev.withheld, project: ev.project }] };
          // Task controls (controls-spec §3.2, §8.3)
          case 'thinking_tokens':
            // the running estimate of the block being written: a block after a closed one in the same run opens again
            return withThinking(t, (b) => (b
              ? { ...b, done: b.open ? b.done : b.done + (b.tokens ?? 0), tokens: ev.tokens, open: true }
              : { id: ++seq, type: 'thinking', text: '', redacted: false, done: 0, tokens: ev.tokens, open: true }));
          case 'thinking':
            // its text closes the block; consecutive thinking is one block
            // (a merged block is "redacted" only while none of it has text to show)
            return withThinking(t, (b) => {
              if (!b) return { id: ++seq, type: 'thinking', text: ev.text, redacted: !!ev.redacted, done: 0, tokens: null, open: false };
              const text = b.text && ev.text ? `${b.text}\n\n${ev.text}` : b.text || ev.text;
              return { ...b, text, redacted: !text && (b.redacted || !!ev.redacted), open: false };
            });
          case 'subtask':
          case 'subtasks':
            return { ...t, subtasks: withSubtask(t.subtasks, { ...ev, t: now() }) };
          case 'context':
            return { ...t, context: { used: ev.used, max: ev.max, percent: ev.percent, auto_compact_at: ev.auto_compact_at, model: ev.model } };
          case 'notice':
            return { ...t, items: [...t.items, { id: ++seq, type: 'cc', text: ev.text }] };
          case 'fast':
            return ev.state === 'cooldown' ? { ...t, items: [...t.items, { id: ++seq, type: 'ctlnote', note: { k: 'task.note.fast_cooldown' } }] } : t;
        }
        return t;
      });
    case 'permission': {
      const { action, ...rest } = e;
      const s2 = { ...s, approvals: [...s.approvals, { ...rest, ...(action ? { action: knownAction(action) } : {}), t: now() }] };
      const agent = e.agent ?? null;
      const known = s.tasks[e.task_id];
      // a call of an agent without a step (a workflow agent's): a row of the agent's block
      if (agent && !(known && hasStep(known, e.tool_use_id))) {
        return withTask(s2, e.task_id, (t) => ({ ...withAct(t, agent, { id: e.request_id, tool: e.tool, target: targetOf(e.input), state: 'pending', by: 'policy', reason: e.reason, action: action ? knownAction(action) : null }), current: '等待你审批' }));
      }
      if (!e.tool_use_id) return s2;
      return withTask(s2, e.task_id, (t) => ({
        ...t,
        decisions: { ...t.decisions, [e.tool_use_id!]: { state: 'pending', by: 'policy', reason: e.reason, requestId: e.request_id, agent } },
        current: '等待你审批',
      }));
    }
    case 'permission_resolved': {
      const s2 = { ...s, approvals: s.approvals.filter((p) => p.request_id !== e.request_id) };
      const state = (['allow', 'deny', 'cancelled'].includes(e.decision) ? e.decision : 'deny') as Decision['state'];
      const agent = e.agent ?? null;
      return withTask(s2, e.task_id, (t) => {
        if (agent && !hasStep(t, e.tool_use_id)) return withAct(t, agent, { id: e.request_id, tool: e.tool, target: e.target, state, by: e.by, reason: e.reason, action: e.action ? knownAction(e.action) : null });
        if (e.tool_use_id) return { ...t, decisions: { ...t.decisions, [e.tool_use_id]: { state, by: e.by, reason: e.reason, agent } } };
        return { ...t, items: [...t.items, { id: ++seq, type: 'note', tone: state === 'allow' ? 'info' : 'error', text: `${e.tool} ${e.target}：${state === 'allow' ? '已允许' : '已拒绝'}${e.reason ? `（${e.reason}）` : ''}` }] };
      });
    }
    case 'question': {
      const q: QuestionWait = { ...e, t: now() };
      return withTask({ ...s, questions: [...s.questions, q] }, e.task_id, (t) => ({ ...t, questions: [...t.questions, q] }));
    }
    case 'question_resolved': {
      const s2 = { ...s, questions: s.questions.filter((q) => q.request_id !== e.request_id) };
      return withTask(s2, e.task_id, (t) => ({
        ...t, questions: t.questions.filter((q) => q.request_id !== e.request_id), answered: { ...t.answered, [e.tool_use_id ?? e.request_id]: e.outcome },
      }));
    }
    case 'controls':
      return withTask(s, e.task_id, (t) => {
        const before = t.controls;
        // an applied change: its notes are made from the two records when they are drawn
        const applied = !!before && controlNotes(before, e.controls, '').length > 0;
        const items: Item[] = [...t.items];
        if (applied) items.push({ id: ++seq, type: 'ctl', before: before!, after: e.controls });
        if (e.failed) items.push({ id: ++seq, type: 'core', msg: e.failed, tone: 'block', op: before?.busy?.op ?? null });
        // a failure stays on its control until the next change is sent or applied
        const failed = e.failed ? { op: before?.busy?.op ?? null, msg: e.failed } : applied || (e.controls.busy && e.controls.busy.id !== before?.busy?.id) ? null : t.failed;
        return { ...t, controls: e.controls, items, failed };
      });
    case 'meter':
      return withTask(s, e.task_id, (t) => {
        const percent = budgetNear(t.meter, e.meter);
        return { ...t, meter: e.meter, items: percent == null ? t.items : [...t.items, { id: ++seq, type: 'ctlnote', note: { k: 'task.note.budget_near', p: { percent } } }] };
      });
    case 'notice':
      return withTask(s, e.task_id, (t) => ({ ...t, items: [...t.items, { id: ++seq, type: 'core', msg: e.msg, tone: STOP_NOTICES.has(e.msg.code) ? 'block' : 'info' }] }));
    case 'net':
      return { ...s, net: [{ ...e.event, id: ++seq, t: now() }, ...s.net].slice(0, NET_ROWS_KEPT) };
    case 'memory':
      return { ...s, memories: { ...s.memories, [e.memory.id]: e.memory } };
    case 'plan':
      return { ...s, plans: { ...s.plans, [e.state.project]: e.state } };
    case 'gate_progress': {
      if (e.check) return { ...s, gates: { ...s.gates, [e.project]: { phase: e.phase, check: e.check } } };
      const { [e.project]: _done, ...gates } = s.gates;
      return { ...s, gates };
    }
    case 'memory_removed': {
      const { [e.id]: _gone, ...rest } = s.memories;
      return { ...s, memories: rest };
    }
    case 'run':
      return { ...s, runs: withRun(s.runs, e.run) };
    case 'run_removed': {
      const { [e.id]: _gone, ...runs } = s.runs;
      const { [e.id]: _idle, ...activity } = s.activity;
      return { ...s, runs, activity };
    }
    case 'run_activity': {
      if (e.text) return { ...s, activity: { ...s.activity, [e.run]: e.text } };
      const { [e.run]: _idle, ...activity } = s.activity;
      return { ...s, activity };
    }
    // agent runtimes (runtime-spec §11.2, §11.3): every status after a change; a console's progress
    case 'runtimes':
      return { ...s, runtimes: e.statuses };
    case 'runtime_install':
      return { ...s, installs: { ...s.installs, [e.runtime]: { state: e.state, exit_code: e.exit_code ?? null } } };
    // a running task's capabilities, narrowed by its session's report (runtime-spec §2.2; MR.5): its controls and badges follow
    case 'runtime_caps':
      return withTask(s, e.task_id, (t) => ({ ...t, runtime_caps: e.runtime_caps }));
    // step 6 (docs/anti-laziness-spec.md §3.4, §5.7): a stop's verdict, and what the core gathers now
    case 'evidence':
      return withTask(s, e.task_id, (t) => withVerdict(t, e.verdict));
    case 'evidence_progress': {
      const { kind: _k, ...p } = e;
      if (p.task_id) return withTask(s, p.task_id, (t) => ({ ...t, evidenceProgress: { ...t.evidenceProgress, [p.lane]: p } }));
      return p.project ? { ...s, evidenceProject: { ...s.evidenceProject, [p.project]: p } } : s;
    }
    // the loop's second signal (§4.11) and a compaction (§4.12): where they came
    case 'loop':
      return withTask(s, e.task_id, (t) => ({ ...t, items: [...t.items, { id: ++seq, type: 'loop', signal: e.signal }] }));
    case 'compacted':
      return withTask(s, e.task_id, (t) => ({ ...t, items: [...t.items, { id: ++seq, type: 'compacted', trigger: e.trigger, pre: e.pre, post: e.post }] }));
    case 'task_state':
      return withTask(s, e.task_id, (t) => ({
        ...t,
        state: e.state,
        steps: isLive(e.state) ? t.steps : endSteps(t.steps, false),
        current: e.state === 'running' ? t.current : isLive(e.state) ? STATE_LABEL[e.state] : null,
        items: e.state === 'running' ? t.items : [...t.items, { id: ++seq, type: 'note', tone: e.state === 'failed' ? 'error' : 'state', text: `任务${STATE_LABEL[e.state] ?? e.state}`, detail: e.detail }],
      }));
    // M5.0: a kind of event this window does not know (a newer core's) changes nothing
    default:
      return s;
  }
}

export function taskStats(t: TaskView) {
  const decisions = Object.values(t.decisions);
  return {
    steps: t.stepOrder.length,
    blocked: decisions.filter((d) => d.state === 'deny').length,
    pending: decisions.filter((d) => d.state === 'pending').length,
    errors: t.stepOrder.filter((id) => t.steps[id]?.result?.is_error).length,
  };
}

/** What a task waits on the user for right now: its tool approvals and its questions (an agent is
 *  stopped on each). The sidebar's badge and the task's own attention state count both. */
export const waitsOn = (s: Pick<State, 'approvals' | 'questions'>, taskId: string) =>
  s.approvals.filter((a) => a.task_id === taskId).length + s.questions.filter((q) => q.task_id === taskId).length;

/** Pending proposals (and pending handoffs of tasks that used the web) wait on the user. */
export const pendingMemories = (s: State) => Object.values(s.memories).filter((m) => m.status === 'pending').sort((a, b) => b.created_ms - a.created_ms);

/** What the main pane shows. */
export type Nav =
  /** mode: which composer opens (流水线 when arriving with 「用流水线开始」) */
  | { t: 'home'; project?: string; item?: string; role?: string; prompt?: string; n?: number; mode?: ComposeMode }
  /** card: opened from what says a card waits (the inspector's 「去回答」, the status bar): the view goes to
   *  the task's first waiting card and focuses it; a new number each time (QA F5, F18). */
  | { t: 'task'; id: string; card?: number }
  | { t: 'project'; id: string; tab?: 'overview' | 'plan' | 'memory' | 'checks'; item?: string }
  | { t: 'run'; id: string; view?: 'live' | 'decide' }
  /** Best-of-2: both lanes of a group side by side (对比). */
  | { t: 'group'; id: string }
  /** The Agents page (runtime-spec §8.6), on one runtime (`n`: a new number for each arrival). */
  | { t: 'agents'; id?: string; n?: number };
/** best2: 二选一, the pipeline in two lanes with different implementers. */
export type ComposeMode = 'agent' | 'pipeline' | 'best2';

/** The composer Home opens with. Arriving from a button (a plan's 「让规划师拟一份」, an item's
 *  「让…开始」 or 「用流水线开始」): the mode that button names, and one agent when it names none;
 *  only a plain visit keeps the mode last used (UI-12). */
export const arrivalMode = (initial: { mode?: ComposeMode } | undefined, last: ComposeMode): ComposeMode => (initial ? initial.mode ?? 'agent' : last);

/** Plan proposals waiting for the user's review. */
export const pendingPlans = (s: State) => Object.values(s.plans).filter((p) => p.proposal);

/** Work items in progress: not done, with tasks or runs on them (plan.rs items_in_progress).
 *  Accepting a proposal replaces every item, so these lose their tasks' and runs' links (X-A). */
export const itemsInProgress = (plan: Plan | null | undefined): number =>
  (plan?.phases ?? []).flatMap((p) => p.items).filter((i) => i.status !== 'done' && (i.tasks.length > 0 || (i.runs?.length ?? 0) > 0)).length;

/** A proposed plan as the board shows it while it is reviewed: every text the planner wrote, with
 *  its invisible and direction-changing characters marked (src/hidden.ts), and how many texts held
 *  any (UI-06: wherever a plan is approved, they are visible). */
export function revealPlan(plan: Plan): { plan: Plan; hidden: number } {
  let hidden = 0;
  const r = (s: string) => { const [t, h] = reveal(s); if (h) hidden++; return t; };
  const out: Plan = {
    ...plan,
    phases: plan.phases.map((ph) => ({ ...ph, name: r(ph.name), goal: r(ph.goal), gate: { ...ph.gate, note: r(ph.gate.note) }, items: ph.items.map((it) => ({ ...it, title: r(it.title), detail: r(it.detail) })) })),
  };
  return { plan: out, hidden };
}

/** What accepting the pending proposal would cost, as lib.rs decide_plan asks about it: changes made
 *  after the planner read the plan (`stale`) and work items in progress (`busy`). With either, the
 *  core accepts only with `overwrite`, which the view sends after a second click; `ask` is the
 *  question that click answers. */
export function proposalRisk(st: PlanState): { stale: boolean; busy: number; warn: string | null; ask: string | null } {
  const stale = !!st.proposal_stale;
  const busy = st.proposal ? itemsInProgress(st.plan) : 0;
  // One statement of what is lost, shown before 采纳; the second click asks it again as a question.
  const warn = stale && busy ? `计划在规划师读过之后又改过了（你的编辑，或已完成的工作项、闸门结果），而且有 ${busy} 个工作项正在进行：采纳会覆盖这些改动，并丢掉这些工作项和它们的任务、流水线的关联。`
    : busy ? `现在的计划里有 ${busy} 个工作项正在进行（上面有任务或流水线）：采纳会丢掉这些工作项和它们的任务、流水线的关联。`
      : stale ? '规划师读过计划之后，计划又改过了（你的编辑，或已完成的工作项、闸门结果）：采纳会覆盖这些改动。'
        : null;
  return { stale, busy, warn, ask: warn ? `${warn}仍然采纳？` : null };
}

/** What the user typed or ticked in a run's 你决定 (the rework note, edited plan steps, ticks, an
 *  open confirmation), kept per run while the app runs: the decision view unmounts when the user
 *  looks at 流程 or another view, and coming back must lose nothing (UI-10). A value that belongs
 *  to one patch has the patch's sha256 in its key, so a new patch starts with nothing ticked.
 *  The run's values are dropped when it closes. */
const kept = new Map<string, unknown>();
const keptKey = (run: string, key: string) => `${run}|${key}`;
export const drafts = {
  has: (run: string, key: string) => kept.has(keptKey(run, key)),
  get: <T>(run: string, key: string): T | undefined => kept.get(keptKey(run, key)) as T | undefined,
  set: (run: string, key: string, value: unknown) => { kept.set(keptKey(run, key), value); },
  forget: (run: string) => { for (const k of [...kept.keys()]) if (k.startsWith(`${run}|`)) kept.delete(k); },
};
