// Typed wrappers over the Tauri command surface (src-tauri/src/main.rs) and the event stream.
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AgentRef, AnswerReq, ContextInfo, Controls, ControlsReq, ControlState, Effort, MeterSnapshot, ModelCaps, QuestionView, SubtaskEvent, Usage, WireOpts, WorkflowMeta,
} from './controls';
import type { Msg } from './i18n/types';

// Task controls (docs/controls-spec.md §2, §3): the types live in src/controls.ts, which Node loads
// without the Tauri runtime; the command surface names them too, so a view imports one module.
export type {
  AgentRef, AgentUsage, AnswerReq, CapsSource, ContextInfo, Controls, ControlsReq, ControlState, Busy, Effort, MeterSnapshot, ModelCaps, OptionView, Price,
  QuestionView, SubtaskEvent, Thinking, Usage, WireOpts, WorkflowMeta,
} from './controls';
export type { Msg } from './i18n/types';

export type Status = {
  api_key_set: boolean;
  sandbox: string;
  gateway_port: number;
  audit_entries: number;
  audit_head: string;
  data_dir: string;
  default_hosts: string[];
  default_model: string;
  default_provider: string;
  default_role: string;
  /** Runs whose record did not load at start: their tree and ref are kept (P0-11). */
  unloaded_runs: UnloadedRun[];
  /** What fast mode costs, as a multiple of the standard price: the model table's factor (controls-spec §2.3). */
  fast_price_factor: number;
  /** The app's default agent runtime (runtime-spec §8.3, `set_default_runtime` scope "app"): a registry
   *  id, or null when none is set (the first ready runtime then runs a task). */
  default_runtime: string | null;
  /** The auth mode set with it (`set_default_runtime`), or null for the runtime's own order (§8.3; C1). */
  default_runtime_auth: string | null;
};

/** A run folder whose record did not load (unreadable, set aside, of a newer format, missing):
 *  `folder` is runs/<id> in the data folder, `tree` its worktree while it exists, `patch` its
 *  stored patch when it has one. */
export type UnloadedRun = { id: string; folder: string; tree: string | null; patch: string | null };

/** Wire format of the model service: Anthropic Messages (passed through) or OpenAI Chat
 *  Completions (translated by the gateway). */
export type Protocol = 'anthropic' | 'openai';
export type Provider = {
  id: string;
  name: string;
  protocol: Protocol;
  base_url: string;
  auth: 'x_api_key' | 'bearer';
  models: string[];
  fast_model: string | null;
  /** Runs on this machine or LAN: allows http and private addresses. */
  local: boolean;
  /** OpenAI format only: send max_completion_tokens instead of max_tokens. */
  max_completion_tokens: boolean;
  /** Capabilities and prices of a third-party service (controls-spec §2.2): the effort levels it
   *  takes, thinking, its context window, ultracode, prices. Ignored for "anthropic". */
  wire?: WireOpts;
};
export type ProviderInfo = Provider & { has_key: boolean; ready: boolean };

/** A fixed command the agent may run as a tool (命令即工具); the core runs it. */
export type Check = { id: string; name: string; command: string; timeout_s: number };
export type Project = {
  id: string; name: string; root: string; created_ms: number; checks: Check[];
  /** The check that prepares a fresh pipeline worktree (installs dependencies); one of `checks`. */
  setup?: string | null;
  /** Step 6 (docs/anti-laziness-spec.md §2.3, memory.rs `Project`): the checks the core runs when an agent stops; null or
   *  absent: every check but the setup one and those of kind build or e2e (the core decides, `evidence_preview` says). */
  turn_checks?: string[] | null;
  /** `push` (default): unfinished work goes back to the agent; `observe`: recorded only, and no stop waits for checks. */
  stop_gate?: StopGate;
  /** Seconds a stop may wait for checks in all; null or absent: the rules' `limits.gate_budget_s`. */
  gate_budget_s?: number | null;
  /** runtime-spec §8.3 (from MR.6): the project's 「默认 Agent」, or null (inherit the app default). */
  runtime?: RuntimeChoice | null;
};

export type MemoryKind = 'command' | 'convention' | 'decision' | 'fact' | 'pitfall' | 'preference' | 'handoff';
export type CheckRun = { id: string; ok: boolean; exit_code: number | null; ms: number; timed_out: boolean };
export type Handoff = {
  state: string; turns: number | null; cost_usd: number | null; role: string | null; files: string[]; checks: CheckRun[]; denied: number;
  /** The agent's own words (a plain task's closing message, a run's last implementer's summary):
   *  unverified, and in no prompt and no memory search until the user confirms them. Empty for a
   *  discarded run. */
  summary: string;
  /** The user read `summary` and let later tasks see it (confirm_handoff). Older records: false. */
  confirmed: boolean;
  /** What else the core recorded, in words for a model (a run's last review verdict): core facts. */
  facts?: string | null;
  /** Written for a pipeline run (its id) rather than a single task. */
  run?: string;
};
export type Memory = {
  id: string;
  /** null: personal, applies to every project */
  project: string | null;
  kind: MemoryKind;
  text: string;
  status: 'pending' | 'active' | 'rejected';
  source: { by: 'user' | 'agent' | 'system'; task_id?: string; task_name?: string };
  /** why it needs a careful look: after_web, command, url (computed by the core) */
  flags: string[];
  no_third_party: boolean;
  created_ms: number;
  verified_ms: number | null;
  used: number;
  last_used_ms: number | null;
  handoff?: Handoff;
};
export type MemoryInput = { id?: string; project?: string | null; kind: MemoryKind; text: string; no_third_party: boolean };

export type EditMode = 'auto' | 'ask' | 'none';
export type ShellMode = 'ask' | 'deny';
export type Role = {
  id: string; name: string; icon: string; summary: string; prompt: string;
  edit: EditMode; writable: string[]; protect: string[]; web: boolean; shell: ShellMode; propose_memory: boolean; propose_plan?: boolean;
  provider: string | null; model: string | null; builtin: boolean;
  /** Task controls (controls-spec §2.2): the default and the highest effort, whether its tasks may
   *  use fast mode and ultracode, and how many workflow agents run at once. Read them through
   *  `roleControls` (src/controls.ts), which gives a role stored before step 5 the core's defaults. */
  default_effort?: Effort | null; max_effort?: Effort | null; fast?: boolean; ultracode?: boolean; max_agents?: number;
  /** runtime-spec §8.3 (from MR.6): the role's 「Agent」, or null (inherit the project's, then the app default). */
  runtime?: RuntimeChoice | null;
};

export type PhaseStatus = 'pending' | 'active' | 'done';
export type ItemStatus = 'todo' | 'doing' | 'done';
export type PhaseRules = { edit: EditMode | null; protect: string[]; roles: string[]; web: boolean };
export type GateRun = { at_ms: number; checks: CheckRun[]; items_open: number; ok: boolean };
export type Gate = { checks: string[]; items_done: boolean; note: string; last: GateRun | null };
export type PlanItem = {
  id: string; title: string; detail: string; role: string | null; start: string; end: string; status: ItemStatus;
  after: string[]; checks: string[]; tasks: string[]; done_by: string | null;
  /** Pipeline runs started on this item, newest last (kept by the core; a saved plan cannot change it). */
  runs?: string[];
};
export type Phase = {
  id: string; name: string; goal: string; start: string; end: string; status: PhaseStatus;
  rules: PhaseRules; gate: Gate; items: PlanItem[]; passed_ms: number | null; forced: boolean;
};
export type Plan = { phases: Phase[]; updated_ms: number };
/** `base`: the core's fingerprint of the plan the planner was shown (opaque to the UI). */
export type PlanProposal = { id: string; plan: Plan; summary: string; task_id: string; task_name: string; created_ms: number; after_web: boolean; base?: string | null };
/** `proposal_stale`: the plan changed after the pending proposal's planner read it, so accepting
 *  would overwrite those changes; the core then accepts only with `overwrite`. */
export type PlanState = { project: string; plan: Plan | null; proposal: PlanProposal | null; proposal_stale?: boolean };

export type Manifest = {
  task: string;
  project?: string;
  role?: string;
  provider: string;
  model: string;
  /** deny: never written, whatever else allows it (pipeline stages: .git, ignore files, another role's files). */
  filesystem: { worktree: string; protected_paths: string[]; writable?: string[]; deny?: string[] };
  network: { allow: string[] };
  /** unattended / tainted: what would ask the user is refused instead (pipeline stages). */
  tools: { auto_edit: boolean; allow_commands: string[]; web: boolean; read_only?: boolean; shell?: ShellMode; unattended?: boolean; tainted?: boolean };
  /** max_tokens: a token cap (controls-spec §2.2), when the task has one. */
  limits: { max_spend_usd: number | null; max_turns: number | null; max_tokens?: number | null };
  /** What the task started with (effort, thinking, fast mode, ultracode) and the role's limits on
   *  them. Absent when every value is its default (the core leaves it out then). */
  controls?: Controls;
  memory?: string[];
  checks?: Check[];
  phase?: string;
  item?: string;
  /** The phase's rules as the task got them at its start. */
  phase_rules?: PhaseRules;
  /** Set by the core only: the pipeline run and stage this task is. */
  stage?: StageRef;
  /** Step 6 (§2.3): the strictness frozen at the task's start (M6.4), and scaffold mode at its start. */
  evidence?: Strictness | null;
  scaffold?: boolean;
};

export type TaskInfo = {
  id: string; name: string; worktree: string; project?: string | null; role?: string | null; provider?: string; model: string; state: string;
  manifest_yaml: string; manifest?: Manifest;
  /** The pipeline run and stage this task is; null for a plain task. */
  stage?: StageRef | null;
  /** Task controls (controls-spec §2.2): the core's record of the task's controls, its spend meter,
   *  and what its current model can be asked for. A core from before step 5 sends none of them: the
   *  dock, the meter and the context ring are then not shown. */
  controls?: ControlState; meter?: MeterSnapshot; caps?: ModelCaps;
  /** runtime-spec §2.2, §8.9 (from MR.5 and MR.6): the registry id of the runtime the task runs on, and its
   *  effective capabilities (`caps` is the model's, F24). A core that sends none, and a task stored before
   *  them: the task offers today's controls (src/runtimes.ts `capsView`). */
  runtime?: string | null; runtime_caps?: RuntimeCaps | null;
  /** runtime-spec §8.3 (from MR.6): the version it runs, its auth mode, and where the choice came from. */
  runtime_version?: string | null; auth?: string | null; runtime_source?: ChoiceSource | null;
  /** Step 6 (docs/anti-laziness-spec.md §2.3, §3.4): the task's last verdict, and its strictness. A core before M6.2 sends
   *  neither: the evidence surfaces are not shown (§5.1). */
  evidence?: Verdict | null; evidence_level?: Strictness | null;
};

export type FileChange = { path: string; status: string; additions: number; deletions: number };
/** reason: set when the core did not run git (no git, or repository config it refuses).
 *  truncated: `diff` is not all of it (cut, or files listed without their text: those have no
 *  text in `diff`). more_untracked: at least this many untracked files are not in `files`. */
export type Changes = { git: boolean; branch: string | null; files: FileChange[]; diff: string; truncated: boolean; more_untracked: number; reason?: string };

export type NewTask = {
  name: string;
  project?: string;
  role?: string;
  item?: string;
  worktree: string;
  prompt: string;
  allow_hosts: string[];
  provider?: string;
  model?: string;
  auto_edit: boolean;
  allow_web: boolean;
  max_spend_usd?: number;
  max_turns?: number;
  /** Effort, thinking, fast mode and ultracode as asked for; the core narrows them to the role and
   *  the model (controls-spec §4.1). */
  controls?: ControlsReq;
  /** Scaffold mode (docs/anti-laziness-spec.md D15): placeholder code only advises. Off when absent. */
  scaffold?: boolean;
  /** runtime-spec §8.3 (from MR.6): the runtime this task names and its auth mode (the task level of the choice); absent
   *  or null leaves it to the role, the project and the app default. In own-login mode `provider` is left out. */
  runtime?: string | null; auth?: string | null;
};

/** What `create_task` would make of a request, without starting anything (runtime-spec §8.2; lib.rs `TaskPreview`): the
 *  composer's send button and the line under its bar come from the same check. `refused`: the core's reason as
 *  `create_task` gives it (a code form, said with `err()`); else the runtime, its capabilities with the task's restrictions
 *  applied, the restrictions asked of the adapter, and the classes of a soft need it does not meet (`soft`: web off where
 *  it may go online anyway). `notes`: what is said before the start without refusing it (`runtime.limit_on_plan`). */
export type TaskPreview = {
  refused: string | null; runtime: string | null; runtime_caps: RuntimeCaps | null; restrictions: { off: string[]; contain: string[] } | null;
  soft: string[]; auth: string | null; source: ChoiceSource | null; provider: string | null; model: string | null; notes: Msg[];
};

/** A turn that ended (the SDK's `result`). `cost` is the SDK's running total for the task (what its spend
 *  limit is measured against). The core adds `interrupted` (the turn the user's interrupt ended) and `held`
 *  (a turn that started by itself during the hold after an interrupt and was refused); the host cannot set
 *  them (controls-spec §3.4). `metered_usd` of the spec is not sent: the meter is the SDK's (lean scope). */
export type ResultEvent = {
  kind: 'result'; subtype: string; is_error: boolean; turns?: number; cost?: number; duration_ms?: number; text?: string; errors?: string[];
  terminal_reason?: string; interrupted?: boolean; held?: boolean;
};

export type AgentEvent =
  /** by "secure-ade": the core wrote this message to a pipeline stage (「流水线指令」), not the user. by "send_back" or
   *  "reject" (step 6, §4.5): the message the core wrote from a verdict when the user chose 「退回给 agent」 or 「其实没好」;
   *  `note` is the user's own note, quoted in `text`, the exact text the agent received. */
  | { kind: 'user'; text: string; by?: string; note?: string | null }
  | { kind: 'session'; model: string; tools: string[]; cwd: string; version: string }
  | { kind: 'text'; text: string; sub?: boolean }
  | { kind: 'tool_use'; id: string; name: string; input: Record<string, unknown>; sub?: boolean }
  /** runtime-spec §3.5 (from MR.4): a call, or one that ran without a request. Drawn as steps, as `tool_use` is. */
  | CallEvent
  | { kind: 'tool_result'; tool_use_id: string; is_error: boolean; preview: string }
  | ResultEvent
  /** runtime-spec §3.5 `retry` (host protocol 2.0, from MR.2): the runtime asks the model service again after a
   *  failed request, attempt `attempt` of `max`; `status` is the failed request's HTTP status, `delay_ms` the wait
   *  before the next one, `resets_at` when a plan's limit resets (own login only). Said from the catalog; it replaces
   *  the agent host's own sentence (F22). */
  | RetryEvent
  /** `code`: one of the host's own codes (msg.rs HOST_CODES, e.g. host.settings_rejected), said from the catalog. */
  | { kind: 'error'; message: string; code?: `host.${string}` }
  /** the approved memory the core gave this task at start */
  | { kind: 'memory'; items: { id: string; kind: MemoryKind; by: string; text: string }[]; withheld: number; project: string }
  // Task controls (controls-spec §3.2). Every text here is the model's or Claude Code's: plain text.
  /** The main agent's thinking: summarized text, or nothing (`redacted`, or an empty block). */
  | { kind: 'thinking'; text: string; redacted?: boolean }
  /** The running estimate of the thinking block being written. */
  | { kind: 'thinking_tokens'; tokens: number }
  /** The session moved to another model (a later init). */
  | { kind: 'model'; model: string }
  /** Fast mode's state as Claude Code reports it. */
  | { kind: 'fast'; state: 'on' | 'cooldown' | 'off' }
  /** Background work: a subagent, a workflow or a command (SubtaskEvent, src/controls.ts; the reducer
   *  stamps `t`, when it arrived). */
  | SubtaskEvent
  /** How full the context window is. */
  | ({ kind: 'context' } & ContextInfo)
  /** Claude Code's own notice (system/notification, system/informational). */
  | { kind: 'notice'; text: string }
  /** Step 6 (docs/anti-laziness-spec.md §3.4): a stage task's stop push, made by the core (an adapter cannot): push n of
   *  cap, and `reason`, the exact model text the stage received. */
  | { kind: 'pushed'; n: number; cap: number; reason: string }
  /** Step 6 (M6.6, drawn by W4): a loop note or a compaction brief that went with the core's message just before it, on a
   *  runtime without batch or compaction context. `text`: the exact model text. */
  | { kind: 'carried'; what: 'loop' | 'brief'; text: string };

/** A tool call the model made (`call`), or one that ran without a request (`call_observed`: its class is not
 *  gated before it runs in this session, §2.3), as the core sends them from MR.4 (runtime-spec §3.5, §8.5): the
 *  raw call (`tool`, `input`) under the runtime's own id for it (`call_id`), with the core's action, the runtime
 *  and the tool map beside it. `agent`: the sub-agent that made it (absent for the main agent). `hints`: the
 *  runtime's own description of the call (ACP's kind, title and locations). Its result comes as `tool_result`
 *  with the call id as `tool_use_id`, and its decision as today's `permission` and `permission_resolved`. */
export type CallEvent = {
  kind: 'call' | 'call_observed'; call_id: string; tool: string; input: Record<string, unknown>;
  agent?: AgentRef | null; hints?: Record<string, unknown> | null; action?: Action | null; runtime?: string | null; map?: string | null;
};
/** A model request the runtime retries (host.rs `window_event`: the numbers checked, a missing one null). */
export type RetryEvent = { kind: 'retry'; attempt: number; max: number; status?: number | null; delay_ms?: number | null; resets_at?: string | null };

export type NetEvent =
  | { kind: 'connect'; task_id: string | null; host: string; port: number; decision: string; reason: string | null }
  | {
    kind: 'model'; task_id: string; provider?: string; method: string; path: string; status: number; bytes_up: number; bytes_down: number; ms: number;
    /** controls-spec §2.2, when the core sends them: the model and the effort the request went out
     *  with, the agent that sent it (null: the main agent), its usage and cost, what the gateway
     *  changed, and whether its usage was estimated or the response cut short. A core that does not
     *  read the request leaves them out, and the row says what it said before. */
    model?: string | null; agent?: string | null; effort?: Effort | null; changed?: string[]; usage?: Usage | null; usd?: number | null; estimated?: boolean; aborted?: boolean;
  }
  | { kind: 'rejected'; task_id: string | null; what: string; reason: string };

/** An approval card (lib.rs UiEvent::Permission). request_id: the core's own id (answer with it).
 *  input: the whole input the core decided on. paths: every worktree path an approval lets a
 *  pipeline stage keep (empty for a plain task). diff: what a Write or NotebookEdit changes in the
 *  file as it is now (null for a new file, a file that is not text, and other tools); truncated:
 *  the diff was cut (approval.rs DIFF_MAX_BYTES). */
export type PermissionEvent = {
  kind: 'permission'; task_id: string; request_id: string; tool_use_id: string | null; tool: string; input: Record<string, unknown>; reason: string;
  paths: string[]; diff: string | null; truncated: boolean;
  /** controls-spec §3.4: who asked (a subagent or a workflow agent, checked by the core; absent or
   *  null for the main agent); `offer` "workflows": the card may offer 「本任务内都允许」; `workflow`:
   *  what the core read from a Workflow call's script (the model's words). */
  agent?: AgentRef | null; offer?: string | null; workflow?: WorkflowMeta | null;
  /** runtime-spec §1.5, §8.5 (from MR.4): how the core classed the call (`tool` and `input` stay the raw call),
   *  the registry id of the runtime that made it, and the tool map that classed it (`claude-code@3f2a9c1b0d4e`). */
  action?: Action | null; runtime?: string | null; map?: string | null;
  /** §8.5: an ACP agent's own description of the call (kind, title, locations), for the raw fold: the core puts it on the
   *  permission event, cut as the input is (lib.rs `UiEvent::Permission.hints`, R12). */
  hints?: Record<string, unknown> | null;
};
/** by: "policy", "user", or for pipeline stages "unattended" / "tainted" (would have asked, refused
 *  instead) and "sealed" (the stage had already submitted); "task_rule" (workflows allowed for the
 *  task), "skill_shell", "paused" (the hold after an interrupt) and "system" (retired). */
export type ResolvedEvent = {
  kind: 'permission_resolved'; task_id: string; request_id: string; tool_use_id: string | null; tool: string; target: string; decision: string; by: string; reason: string | null;
  agent?: AgentRef | null;
  /** runtime-spec §1.5, §8.5 (from MR.4), as on the permission event: §8.5's `class` is `action.class`. */
  action?: Action | null; runtime?: string | null; map?: string | null;
};
/** An AskUserQuestion call waits for the user's answer (controls-spec §3.4): the questions as the
 *  core checked them. Answered with answer_question, declined with decline_question. */
export type QuestionEvent = { kind: 'question'; task_id: string; request_id: string; tool_use_id: string | null; questions: QuestionView[] };
export type QuestionOutcome = 'answered' | 'declined' | 'cancelled';

export type AdeEvent =
  | { kind: 'agent'; task_id: string; event: AgentEvent }
  | PermissionEvent
  | ResolvedEvent
  | QuestionEvent
  | { kind: 'question_resolved'; task_id: string; request_id: string; tool_use_id: string | null; outcome: QuestionOutcome }
  /** The core's record of a task's controls; `failed`: the change that just failed, else null. */
  | { kind: 'controls'; task_id: string; controls: ControlState; failed: Msg | null }
  /** The task's spend meter after a model request. */
  | { kind: 'meter'; task_id: string; meter: MeterSnapshot }
  /** Something the core itself tells the user about a task (a spend limit reached, an interrupt that
   *  holds). The agent host cannot produce this event. */
  | { kind: 'notice'; task_id: string; msg: Msg }
  | { kind: 'net'; event: NetEvent }
  | { kind: 'task_state'; task_id: string; state: string; detail: string | null }
  | { kind: 'memory'; memory: Memory }
  | { kind: 'memory_removed'; id: string }
  | { kind: 'plan'; state: PlanState }
  | { kind: 'gate_progress'; project: string; phase: string; check: string | null }
  /** A pipeline run after a transition: the whole record. */
  | { kind: 'run'; run: Run }
  | { kind: 'run_removed'; id: string }
  /** What the core is doing for a run right now (not persisted); null when idle. */
  | { kind: 'run_activity'; run: string; text: string | null }
  /** Every runtime's status after any change: detection, a check's row, a choice, an import (§11.2). */
  | { kind: 'runtimes'; statuses: RuntimeStatus[] }
  /** A console the core opened for a runtime (install, update, sign-in, setup): waiting for it, the
   *  runtime found while it is open, or the console closed with the command's exit code (§11.3). */
  | { kind: 'runtime_install'; runtime: string; state: InstallState; exit_code?: number | null }
  /** runtime-spec §2.2 (MR.5 `UiEvent::RuntimeCaps`): a running task's capabilities, narrowed by its session's report. */
  | { kind: 'runtime_caps'; task_id: string; runtime_caps: RuntimeCaps }
  /** Step 6 (docs/anti-laziness-spec.md §3.4): the core's account of a stop (every stop, check now, a cut turn); the
   *  after-stop lane sends the same (turn, stop) again, which replaces it. */
  | { kind: 'evidence'; task_id: string; verdict: Verdict }
  /** What the core gathers now, for a task's stop (lane gate or after) or a project's folder check (`project`). */
  | EvidenceProgressEvent
  /** M6.6 (drawn by W4): the second loop signal, and a compaction (`pre`, `post`: token counts, null when the runtime gave none). */
  | { kind: 'loop'; task_id: string; signal: LoopSignal }
  | { kind: 'compacted'; task_id: string; trigger: string; pre: number | null; post: number | null };

export type VerifyReport = { ok: boolean; entries: number; head: string; broken_at_line: number | null; problem: string | null };

// ----- pipelines (流水线): mirrors crates/ade-core/src/pipeline.rs and runs.rs -----------------
// Agent statements (artifact summaries, findings, plan steps, notes) are untrusted data: plain text only.

export type StageKind = 'plan' | 'implement' | 'test' | 'review';
export type StageRef = { run: string; attempt: number; kind: StageKind; round: number };
/** A call an unattended or tainted stage would have had to ask about, refused by the core instead. */
export type AutoDenied = {
  tool: string; target: string; reason: string; /** "unattended" or "tainted" */ by: string;
  /** Step 6 (§2.3): the runtime's call id, and the denial's reference ("d3") a blocked report can name. */
  call_id?: string | null; reference?: string;
  /** runtime-spec §10.3 (from MR.6): the call's class and the runtime that made it (a stored record's, classed when read). */
  class?: string; runtime?: string;
};
/** tail: end of a failing check's output, written by repository code: untrusted text. */
export type CheckOut = CheckRun & { tail: string; moved: boolean; baseline_ok: boolean | null; /** step 6: the runner's test counts */ counts?: Counts | null };
export type FileStat = { path: string; status: string; additions: number; deletions: number };
export type WorktreeInfo = {
  path: string; git_dir: string; common_dir: string; gitfile: string; base: string; base_tree: string; head: string;
  config_fp: string; config_files: Record<string, string>; ignored_dirs: string[];
};
export type FlagKind =
  | { kind: 'sensitive'; reason: string }
  | { kind: 'existing_test_changed' }
  | { kind: 'symlink' }
  | { kind: 'binary' }
  /** Added lines (numbered in the new file) holding zero-width or direction characters. */
  | { kind: 'hidden_chars'; lines: number[] }
  /** The file's diff (`bytes` of text) does not fit one view: it is read page by page (run_patch_file). */
  | { kind: 'large_diff'; bytes: number }
  /** Added lines (numbered in the new file) that end the process or put another program in its
   *  place, in test files too but for what a test runner catches (worktree.rs CAUGHT_IN_TESTS):
   *  code that ends its own run makes a check report success whatever its tests say (GP-01). */
  | { kind: 'process_exit'; lines: number[] }
  /** Added lines (numbered in the new file) too long to read in one look, or holding a long run of
   *  characters that draw as blank: what sits at their end is easy to miss. */
  | { kind: 'wide_line'; lines: number[] }
  /** Step 6 (anti-laziness-spec §2.3, §4.3): the final patch's escalate-mode hits, one flag per path: their rule ids and
   *  the lines of the new file they name (an `intended` line among them, with the implementer's reason on its hit). */
  | { kind: 'evidence'; rules: string[]; lines: number[] };
export type PatchFlag = { path: string } & FlagKind;
/** too_large: the patch is over the core's limit (pipeline.rs MAX_PATCH_BYTES): nothing was stored
 *  (`sha256` is empty), it cannot be applied, only kept as a branch. */
export type PatchInfo = {
  sha256: string; base: string; head: string; bytes: number; files: FileStat[]; additions: number; deletions: number; flags: PatchFlag[]; too_large: boolean;
  /** Step 6 (§2.3): the block- and advise-mode hits of the final patch (escalate ones are flags). */
  hits?: Hit[];
};

export type StageSpec = {
  kind: StageKind; role: string; provider: string; model: string; web: boolean;
  max_turns: number; max_usd: number; max_minutes: number;
  /** Review only: its provider differs from the implement stage's. */
  other_vendor: boolean | null;
  third_party: boolean;
  /** Step 6 (§2.3): the strictness frozen at the stage's start (M6.4), and the run's scaffold switch. */
  evidence?: Strictness | null; scaffold?: boolean;
  /** runtime-spec §8.3 (from MR.6): the stage's 「Agent」 (null: inherit the role's, then the project's); `runtime_from_lane`:
   *  it is lane B's own (best-of-2). A record without the field is from before the step: Claude Code's (D27). */
  runtime?: RuntimeChoice | null; runtime_from_lane?: boolean;
};
export type CheckReq = { id: string; must_pass: boolean };
export type Spec = {
  stages: StageSpec[]; checks: CheckReq[]; setup: string | null; max_rounds: number; budget_usd: number;
  unattended: boolean; plan_approval: boolean; require_other_vendor: boolean; allow_hosts: string[];
};
export type StageReq = { kind: StageKind; role?: string | null; provider?: string | null; model?: string | null; web?: boolean; runtime?: RuntimeChoice | null };
export type LaneReq = { provider?: string | null; model?: string | null; runtime?: RuntimeChoice | null };
export type NewRun = {
  name: string; project: string; item?: string | null; goal: string; stages: StageReq[];
  /** null: every project check but the setup one; the item's checks always must pass. */
  checks?: CheckReq[] | null;
  max_rounds: number; budget_usd: number; unattended: boolean; plan_approval: boolean; require_other_vendor: boolean;
  allow_hosts: string[];
  /** Best-of-2 (M4.9). */
  lane_b?: LaneReq | null;
  /** Step 6 (D15): the run's scaffold switch. */
  scaffold?: boolean;
};

export type Severity = 'high' | 'medium' | 'low';
export type Finding = {
  id: string; severity: Severity; area: 'code' | 'tests'; file: string; line: number | null; title: string; detail: string; suggestion: string;
  /** Set by the core: the file and line exist in the tree the stage submitted. */
  anchored: boolean;
};
export type PlanStep = { title: string; detail: string; files: string[] };
export type Body =
  | { kind: 'plan'; steps: PlanStep[]; risks: string[] }
  | {
    kind: 'change'; notes: string; addressed: { finding: string; response: string }[]; disputes: { test_file: string; reason: string }[]; needs: string[];
    /** Step 6 (§2.3): absent in older records (read as complete). Agent text: open items, intended lines, follow-ups. */
    status?: ChangeStatus; open?: string[]; intended?: Intended[]; followups?: string[]; blocked?: BlockedReport | null;
  }
  | { kind: 'tests'; cases: { file: string; name: string; behaviour: string }[]; findings: Finding[] }
  | { kind: 'review'; verdict: 'approve' | 'request_changes'; findings: Finding[] };
/** A stage's submission: the agent's statement, validated for shape but never for truth. */
export type Artifact = {
  summary: string; body: Body; after_web: boolean; saw_private: boolean; sha256: string; at_ms: number;
  /** Step 6 (§4.7), a review's: the changed files no reading was asked of (generated, binary or over `review_file_max_kb`),
   *  listed as not reviewed. A core fact; absent when none. */
  not_reviewed?: string[];
};

export type EndReason = 'submitted' | 'no_submission' | 'limit' | 'timeout' | 'host_failed' | 'user_stopped' | 'interrupted' | 'start_failed';
export type Attempt = {
  n: number; stage: number; kind: StageKind; round: number; task_id: string; role: string; provider: string; model: string;
  unattended: boolean; tainted_in: boolean; private_in: boolean; inputs: string[]; inputs_sha256: string;
  end: EndReason | null; exit: string | null; cost_usd: number; turns: number | null; nudged: boolean;
  /** The spend cap the stage task started with (0 in older records). */
  cap_usd: number;
  /** Its last turn ended with a result, so cost_usd covers all it spent. */
  settled: boolean;
  /** cost_usd is the core's estimate (the stage ended in the middle of a turn), not a figure the agent reported. */
  cost_estimated: boolean;
  commit_before: string; commit_after: string | null; files: FileStat[]; reverted: string[]; auto_denied: AutoDenied[]; denied: number;
  used_web: boolean; artifact: Artifact | null; audit_head: string | null; started_ms: number; ended_ms: number | null;
  /** Step 6 (§2.3): what the core found in the attempt's change; the effort its task ran with; what started it (M6.5). */
  evidence?: AttemptEvidence | null; effort?: Effort | null; cause?: Cause | F2pCause | null;
  /** runtime-spec §10.3 (from MR.6): the runtime it ran on ('' until its stage starts; absent: a record from before the
   *  step, Claude Code's) and its version (src/runtimes.ts `attemptRuntime`). */
  runtime?: string; runtime_version?: string | null;
};
export type Verify = {
  n: number; after_attempt: number | null; commit: string; clean_room: boolean; setup_ok: boolean | null;
  checks: CheckOut[]; failed: string[]; regressed: string[]; ok: boolean; at_ms: number;
  /** Step 6 (§4.8): must-pass checks whose runner counted fewer tests than at the base (the run's `test_count_dropped`);
   *  absent when none. */
  dropped?: string[];
};
/** Why a check's baseline says nothing about the base (pipeline.rs Unknown, BaselineGap). */
export type BaselineGap = { id: string; reason: 'timed_out' | 'not_run' | 'moved'; ms: number };
/** plan_approval with a `retry` (stage): the plan stage handed in nothing; Resume asks for it again,
 *  approve_plan goes on without one or with the user's own steps. apply_failed: Apply did not happen
 *  and it was not a conflict; `damaged` names the files the core could not put back (empty: the
 *  project folder is as it was). baseline_unknown: Prepare finished but these checks' baselines
 *  are unknown (retry: prepare). */
export type Why =
  | { kind: 'plan_approval' } | { kind: 'interrupted' } | { kind: 'stopped' } | { kind: 'host_failed' } | { kind: 'budget' }
  | { kind: 'start_failed'; error: string } | { kind: 'setup_failed'; error: string } | { kind: 'verify_failed'; error: string }
  | { kind: 'keep_failed'; error: string } | { kind: 'invariant'; detail: string }
  | { kind: 'git_config_changed'; files: string[] } | { kind: 'apply_conflict'; files: string[] }
  | { kind: 'apply_failed'; error: string; damaged: string[] }
  | { kind: 'baseline_unknown'; checks: BaselineGap[] }
  /** A stage-end scan failed in a way a later try can fix (a file held open for a while): Resume scans again. */
  | { kind: 'scan_failed'; error: string }
  /** Step 6 (§2.3, §4.6): the implementer reported it is blocked (retry `after_stage`). Its kind is the field `blocked`,
   *  since `Why` is tagged by `kind`; `proof` is the core's. */
  | { kind: 'blocked'; attempt: number; blocked: BlockedKind; proof: Proof };
export type Retry =
  | { kind: 'prepare' } | { kind: 'stage'; idx: number } | { kind: 'verify'; clean_room: boolean } | { kind: 'after_stage'; attempt: number }
  /** Scan the ended attempt's tree again (Why scan_failed). */
  | { kind: 'scan'; attempt: number };
export type Issue =
  | { kind: 'checks_failed'; ids: string[] } | { kind: 'regressed'; ids: string[] } | { kind: 'clean_room_failed'; ids: string[] }
  | { kind: 'clean_room_setup_failed' } | { kind: 'review_blocking'; high: number; medium: number } | { kind: 'review_missing' }
  /** The latest review asked for changes, and the changes after it were never reviewed (red). */
  | { kind: 'review_stale'; high: number; medium: number }
  | { kind: 'findings_open'; medium: number; low: number } | { kind: 'rounds_exhausted' } | { kind: 'budget_exhausted' }
  | { kind: 'attempt_cap' } | { kind: 'no_checks' } | { kind: 'plan_skipped' } | { kind: 'disputes'; n: number }
  | { kind: 'no_changes' } | { kind: 'tainted' }
  /** The patch is over `limit_bytes`: it cannot be applied, only kept as a branch. */
  | { kind: 'patch_too_large'; limit_bytes: number }
  /** Checks the user chose to run without because their baseline was unknown (amber). */
  | { kind: 'checks_dropped'; ids: string[] }
  /** Files that decide how the checks run (a runner's settings, an interpreter's search path) changed
   *  while the run worked, outside what the patch shows (red). `files` names them, full paths
   *  (outside.rs ANCESTOR_FILES and PROFILE_FILES). */
  | { kind: 'check_env_changed'; files: string[] }
  // Step 6 (§2.3): unfinished parts left in the final change (red); the rest amber.
  | { kind: 'gaps_remain'; n: number } | { kind: 'gaps_accepted'; n: number } | { kind: 'declared_open'; n: number } | { kind: 'needs_listed'; n: number }
  | { kind: 'blocked_reported'; blocked: BlockedKind } | { kind: 'unanchored_high'; n: number } | { kind: 'addressed_unchanged'; n: number }
  | { kind: 'test_count_dropped'; ids: string[] };
export type Grade = 'green' | 'amber' | 'red' | 'empty';
export type Outcome =
  | { kind: 'applied'; files: number; forced: boolean; patch_sha256: string }
  | { kind: 'kept_branch'; branch: string; commit: string }
  /** by: "user" or "sibling:<run>" */
  | { kind: 'discarded'; by: string };
export type RunState =
  | { kind: 'preparing' }
  | { kind: 'stage'; idx: number; attempt: number; task: string; submitted: boolean; nudged: boolean; end: EndReason | null }
  | { kind: 'verifying'; clean_room: boolean }
  | { kind: 'needs_you'; why: Why; retry?: Retry }
  | { kind: 'awaiting_decision' } | { kind: 'applying' } | { kind: 'closing' } | { kind: 'closed' };
export type Cause =
  | { kind: 'checks'; verify: number; after: StageKind; round: number }
  | { kind: 'review'; attempt: number; high: number; medium: number }
  /** note: the user's own text */
  | { kind: 'user'; note: string; attended: boolean; extra_usd: number }
  /** Step 6 (§4.6): the implementer handed in unfinished work (`gaps` unfinished lines, `open` items it declared). */
  | { kind: 'evidence'; attempt: number; gaps: number; open: number };
export type Run = {
  id: string; project: string; item: string | null; name: string; goal: string; goal_sha256: string;
  group: string | null; lane: number; spec: Spec; wt: WorktreeInfo | null; baseline: CheckOut[];
  /** Prepare finished: the baseline and the folders setup filled are on record. */
  prepared: boolean;
  /** Checks the user chose to run without after their baseline came out unknown (no longer in spec.checks). */
  dropped_checks: string[];
  state: RunState;
  round: number; epoch: number; tester_ran: boolean;
  plan_endorsed: { attempt: number; edited_steps: string[] | null; at_ms: number } | null;
  attempts: Attempt[]; verifies: Verify[]; loops: { from_round: number; to_round: number; cause: Cause; at_ms: number }[];
  patch: PatchInfo | null; grade: Grade | null; issues: Issue[]; apply_conflict: string[]; tainted: boolean;
  /** pipeline.rs Run.env_changed (F1): tool configuration outside the tree seen added, changed or
   *  removed since the run started (full paths, in path order), and when the first was seen. Absent
   *  while nothing changed; once set it stays. The window shows it through Issue check_env_changed. */
  env_changed?: { files: string[]; first_ms: number };
  spent_usd: number; extra_usd: number; outcome: Outcome | null; cleanup_pending: boolean; created_ms: number; updated_ms: number;
  /** Step 6 (§2.3): the hits the user dismissed (a false alarm, or kept), and the tester's retries (M6.5). */
  dismissed?: Dismissal[]; tester_retries?: number;
};
export type RunAction =
  | { action: 'stop' }
  | { action: 'resume'; extra_usd?: number | null }
  | { action: 'finish' }
  | { action: 'approve_plan'; steps?: string[] | null }
  | { action: 'reject_plan' }
  | { action: 'rework'; note: string; attended?: boolean; extra_usd?: number | null }
  /** ack: the flagged paths the user ticked, and `head:<sha>` when the project folder is not at the run's base. */
  | { action: 'apply'; patch_sha256: string; force?: boolean; confirm_taint?: boolean; ack?: string[] }
  | { action: 'keep' }
  | { action: 'discard' }
  /** At the decision, when the clean room of the head did not pass: run it again on the same head. */
  | { action: 'reverify' }
  /** The repository's git config changed since the run's tree was made: accept it as shown (PatchView.config.fp). */
  | { action: 'accept_config'; fp: string }
  /** After baseline_unknown: run without exactly the checks named there. */
  | { action: 'continue_without'; checks: string[] }
  /** Step 6 (§3.3): a hit, or every current hit of a rule, dismissed as a false alarm or kept; the run is graded again. */
  | ({ action: 'dismiss_evidence'; reason: DismissReason } & DismissTarget);

/** What a stage may do, as the real policy decides it on the manifest the stage would get.
 *  auto_deny: it would ask, but nobody is watching (or the input read the web): refused. */
export type Duty = 'yes' | 'ask' | 'auto_deny' | 'no';
export type Duties = { edit_impl: Duty; edit_tests: Duty; shell: Duty; web: Duty; network: string[] };
export type StagePreview = {
  kind: StageKind; role: string; role_name: string;
  /** Other roles that fit this stage. */
  fits: string[];
  provider: string; provider_name: string; model: string;
  /** Where the stage's model traffic goes: who receives the code. */
  host: string; third_party: boolean; other_vendor: boolean | null; duties: Duties;
};
export type CheckPreview = { id: string; name: string; must_pass: boolean; locked: boolean };
export type BaseInfo = { commit: string; short: string; branch: string | null; dirty: number };
/** The single source for refusing a run and for the composer's preview. */
export type Preflight = {
  ok: boolean; errors: string[]; warnings: string[]; base: BaseInfo | null;
  lanes: StagePreview[][]; checks: CheckPreview[]; budget_usd: number; max_rounds: number; unattended: boolean;
};
/** One file of the stored patch (worktree.rs PatchFileInfo): bytes of its diff as text, binary data
 *  left out; pages run_patch_file serves it in; in_diff: its whole diff is in PatchView.diff. */
export type PatchFileInfo = { path: string; bytes: number; binary: boolean; pages: number; in_diff: boolean };
/** One page (0-based) of one file's diff: it starts with the file's header lines, and a page that
 *  begins inside a hunk with a made hunk header. */
export type PatchFilePage = { path: string; page: number; pages: number; diff: string; binary: boolean };
/** The repository's git config, hooks or attributes changed since the run's tree was made. fp: the
 *  fingerprint as it is now (what accept_config must name); files: relative to the git dir. */
export type ConfigChange = { fp: string; files: string[] };
/** run_patch: `diff` holds whole files only, in patch order, at most 512 KB (`truncated`: not every
 *  file); `files` lists every file; `project_head` is the commit the project folder is at now (null:
 *  unreadable); `config` is set when the git config changed and Apply waits for accept_config. */
export type PatchView = {
  info: PatchInfo; diff: string; truncated: boolean; files: PatchFileInfo[]; project_head: string | null; config: ConfigChange | null;
};
/** A stage's service; other_vendor (review only): not the same vendor as this lane's implementer. */
export type StageUse = { provider: string; model: string; other_vendor: boolean | null };
/** The clean-room checks of the head compared. failed: must-pass checks that failed, then guards that regressed. */
export type CleanRoom = { ok: boolean; setup_ok: boolean | null; passed: number; total: number; failed: string[] };
export type Severities = { high: number; medium: number; low: number };
/** One lane of a best-of-2 group, from the core's records only: no agent text, no ranking. */
export type RunFacts = {
  run: string; lane: number; state: RunState['kind']; grade: Grade | null; outcome: Outcome | null;
  implement: StageUse | null; review: StageUse | null; clean_room: CleanRoom | null;
  files: number; additions: number; deletions: number; spent_usd: number; elapsed_ms: number; rounds: number; attempts: number;
  verdict: 'approve' | 'request_changes' | null; findings: Severities; reverted: number; auto_denied: number; denied: number;
  flags: number; tainted: boolean; issues: Issue[]; base: string | null; head: string | null;
};
/** Both lanes side by side (compare_runs). diff: head A → head B for the path asked for. */
/** runs.rs RuleMatch (GP-11): what a path rule matches in the project folder now, or the sentence
 *  saving refuses the rule with. `files`: the tracked and the untracked (not ignored) files it
 *  matches. `ignored`: what git ignores that it matches, each counted once: an ignored file, or a
 *  folder git ignores whole in which a real file matches (the core walks it until the first one).
 *  Both are null when the rule is refused. `scan_capped`: the core's limits on that walk stopped it
 *  before it found such a file in some folder, so `ignored` is what it found before it stopped. */
export type RuleMatch = { rule: string; files: number | null; ignored: number | null; scan_capped: boolean; error: string | null };

export type Compare = {
  a: RunFacts; b: RunFacts; same_base: boolean; both: string[]; only_a: string[]; only_b: string[];
  diff: Changes | null; notes: string[];
};
/** What one attempt was handed (its stage_inputs). text: the exact bytes, shown only when they
 *  match the sha256 the run recorded at the stage's start; null when they were not kept. */
export type InputsView = { attempt: number; ids: string[]; text: string | null; sha256: string };

// ----- agent runtimes: mirrors crates/ade-core/src/runtimes.rs (docs/runtime-spec.md §2.1, §11.2, §11.3) ------
// Names, paths, versions, account labels, commands and an entry's own words are data: they go through
// the guard (src/i18n/guard.ts) as model text does. The fields below the §11.2 struct are what the Agents
// page and the first-run card read beyond it (docs/runtime-notes.md, WR1).

/** A text of the registry: a catalog key of a built-in entry (`runtime.pi.name`), or the words of a
 *  user's or an integrator's entry, in one language or per language (shown as data). */
export type RegText = { key: string } | { data: string | Record<string, string> };
/** A runtime's monogram in its squircle, and the OKLCH hue of the squircle (no vendor logos, D19). */
export type Glyph = { text: string; hue: number };
export type RuntimeProtocol = 'v2' | 'acp';
/** One program detection found (§11.1). `source`: native, winget, npm, managed, path, chosen, or a
 *  user entry's own word (shown as written). `file_ms`: the program file's time. `runner`: what runs it when it is a
 *  script (§11.1 "Runners": pi's Node), as the core starts it; null for a program that runs itself (MR.7). */
export type Found = { exe: string; version: string | null; source: string; file_ms: number; runner: string | null };
export type CheckState = 'pass' | 'warn' | 'fail' | 'skip';
/** A row of the doctor (§11.2). The built-in rows (found, version, launch, handshake, spend, sign_in,
 *  models) are named by id; a row an adapter adds (`ready.checks`, §3.7) carries its `label` and may
 *  name a setup method of its entry (`fix`). `msg`: why it did not pass (Appendix A). `evidence`: what
 *  the check saw (a version's output, a time, the runtime's own words): data. */
export type CheckRow = { id: string; state: CheckState; msg: Msg | null; evidence: string | null; label?: RegText | null; fix?: string | null };
export type AuthMode = 'gateway' | 'own_login';
/** One way the runtime gets its model (§11.5). `services`: in gateway mode, the ids of the app's model
 *  services this runtime can use; `account_label`: in own-login mode, who is signed in (display only). `caps`: what a
 *  task in this mode can do (MR.7 runtimes.rs `AuthState.caps`: pi's gateway sessions report no model switch, its own
 *  login's do); src/runtimes.ts `modeCaps` reads it, else the runtime's record. */
export type AuthState = { mode: string; ready: boolean; account_label: string | null; services: string[]; caps?: RuntimeCaps | null };
/** A runtime that one level of the choice names (§8.3; runtimes.rs `Choice`): a task's, a stage's or a lane's, a role's or
 *  a project's 「Agent」, the app default; with the auth mode it runs in, or none (the first of its entry's order that is
 *  ready). */
export type RuntimeChoice = { id: string; auth?: string | null };
/** Where a task's runtime came from (§8.2 `agent.source.*`; runtimes.rs `Source`). */
export type ChoiceSource = 'task' | 'lane' | 'stage' | 'role' | 'project' | 'app' | 'first_ready';
/** A model the runtime's own sign-in offers (own-login mode, from the probe). */
export type ModelRow = { id: string; name: string | null };
/** What of the user's and the repository's agent configuration loads in one auth mode (D23): the
 *  parts by their §4.2 names, those that load and those of this runtime that do not. */
export type IsolationView = { mode: string; loads: string[]; skips: string[] };

/** The sixteen classes of the action vocabulary (§1.1). The set is closed in the core; the window
 *  draws a class it does not know as `other` (§8.1). */
export type ActionClass = 'read' | 'write' | 'edit' | 'run_command' | 'search' | 'list' | 'web_fetch' | 'web_search' | 'spawn_agent' | 'ask_user'
  | 'plan' | 'workflow' | 'skill' | 'app_tool' | 'internal' | 'other';
/** How a `write` or `edit` target changes its file (§1.2 `Change`). */
export type TargetChange = 'replace' | 'delete' | 'move';
/** One replacement an `edit` call makes (§1.2 `EditFacet`): the text it replaces, the text it puts in, every
 *  occurrence or the one. */
export type EditFacet = { old: string; new: string; all: boolean };
/** A notebook cell an `edit` call changes (§1.2 `CellFacet`). */
export type CellFacet = { id: string | null; source: string | null; mode: string | null; kind: string | null };
/** One file a `write` or `edit` call changes (§1.2 `Target`); a call that changes several files has several.
 *  `diff`: the runtime's own diff for this file, where it gave one. */
export type ActionTarget = { path: string; change: TargetChange; to: string | null; content: string | null; edits: EditFacet[]; cell: CellFacet | null; diff: string | null };
/** What a call targets, in neutral words (§1.2 `Facets`): every field optional, and a class has the ones its rule
 *  reads (§1.1). `questions` and `entries` keep the runtime's own shapes. */
export type Facets = {
  paths?: string[]; targets?: ActionTarget[];
  command?: string | null; shell?: string | null; background?: boolean | null; monitor?: boolean | null; timeout_ms?: number | null;
  root?: string | null; name_pattern?: string | null; content_pattern?: string | null; file_glob?: string | null;
  url?: string | null; query?: string | null;
  agent_kind?: string | null; model?: string | null; effort?: string | null; prompt?: string | null;
  questions?: unknown; entries?: unknown; script?: string | null; name?: string | null;
  id?: string | null; tool?: string | null; server?: string | null;
};
/** One tool call in the action vocabulary's neutral words (§1.3), as the core sends it beside the raw call from
 *  MR.4: with an approval card, a decision and a step. `class`: one of the sixteen, or a newer core's, which the
 *  window keeps and draws as `other` (§8.1; src/call.ts `actionClass`). `target`: the core's short description of
 *  what the call targets (`Action::target`). `facets`: what a card draws by class (§8.5). `unrecognized`,
 *  `malformed`, `escapes`: the input keys the card marks (§1.1). `label`: the tool map's own name for the tool
 *  (§1.6), an entry's words shown as data. Every field but `class` may be absent, and a field the window does
 *  not know is not read (D5). */
export type Action = {
  class: string; target?: string; facets?: Facets;
  unrecognized?: string[]; malformed?: string[]; escapes?: string[];
  label?: RegText | null;
};
/** How much of a class reaches the core before it runs (D6, §2.3). */
export type Coverage = 'pre' | 'contained' | 'ask' | 'observe' | 'off';
/** The capability record (§2.1), as the window reads it: every field optional, and a field it does
 *  not know is not read (D5). Effective capabilities: declared ∩ reported, coverage measured where
 *  the kit measured it (§2.2). */
export type RuntimeCaps = {
  gate?: { phases?: string[]; pre_can_wait?: boolean; coverage?: Record<string, string>; switch_off?: string[]; contain?: string[] };
  settle?: { kind?: string };
  questions?: string[];
  sub_agents?: { supported?: boolean; identity?: boolean };
  background?: { supported?: boolean; stoppable?: boolean };
  workflows?: { supported?: boolean };
  /** `start_only` (§2.4, C6): the runtime takes the control only before the task's first prompt (OpenCode 2.6.7's effort);
   *  the core refuses a change once the task runs (`task.ctl.not_offered`), so the dock holds it with the reason. */
  effort?: { levels?: string[]; start_only?: boolean };
  thinking?: { adaptive?: boolean; off?: boolean; coupled?: boolean; start_only?: boolean };
  fast?: { supported?: boolean; start_only?: boolean };
  interrupt?: string;
  busy_message?: string;
  model_switch?: string;
  context?: { report?: boolean; compaction?: string };
  usage?: { per_response?: boolean; totals?: boolean; quota?: boolean };
  app_tools?: { via?: string };
  streaming_text?: boolean;
  plan_updates?: string;
  /** Step 6 (anti-laziness-spec §4.11, §4.12; M6.6): the runtime takes the core's context in its reply after a batch of calls, or
   *  after a compaction (`native`); else (`none`) the core's note or brief waits for the next message the core composes. */
  batch_context?: string; compaction_context?: string;
  /** The runtime acts on "/x" and "@path" in the user's text (§2.1): the composer's plain-text hint shows (§2.4). */
  slash_commands?: boolean;
};

/** One runtime as the core knows it: the registry entry, what detection found, the doctor's rows. */
export type RuntimeStatus = {
  id: string; name: RegText; glyph: Glyph; protocol: RuntimeProtocol;
  /** Every program detection found, in the order of the entry's rules; `chosen` is the one in use. */
  candidates: Found[]; chosen: number | null;
  checks: CheckRow[];
  /** Every check passed or warned. */
  ready: boolean;
  auth: AuthState[];
  /** Effective capabilities (§2.2); null until the core has them (MR.5). */
  caps: RuntimeCaps | null;
  models: ModelRow[];
  /** The version in use is one the kit tested. */
  tested: boolean;
  /** A user entry replaces this built-in one (`overrides`): marked 「已修改」. */
  modified: boolean;
  checked_at: number;
  /** The entry's supported range (semver, or null for an opaque scheme) and the versions the kit tested. */
  compat: { range: string | null; tested: string[] };
  /** The entry has install methods (§11.3): a first-run card and 「安装」 are offered. */
  installable: boolean;
  /** The chosen program's install source has an update method; `busy_blocks`: that source cannot
   *  replace the program while a task runs it (WinGet, W32). */
  update: { busy_blocks: boolean } | null;
  /** The entry's sign-in command (own login); `providers`: the services it signs in to one at a time (E17). */
  login: { providers: string[] } | null;
  isolation: IsolationView[];
  /** Hosts it calls directly for other than model requests (W33), said on the Agents page. */
  side_hosts: string[];
  /** A user's or an integrator's entry from the data folder: it can be removed, and a host its own sign-in was refused can be
   *  added to it (`add_own_login_host`, R1). */
  user_entry: boolean;
  /** Whether it can run the tasks whose needs do not hang on the request (caps.rs `fit`, C2): a pipeline stage, a read-only
   *  role's task. Each is absent, or the refusal such a task gets at its start. */
  fit: RuntimeFit;
};
export type RuntimeFit = { stage?: Msg; read_only?: Msg };

/** A change an install method makes (§11.3), as the core read it from the entry, placeholders expanded. */
export type InstallChange = { kind: 'path_user' } | { kind: 'folder'; path: string };
/** What a method needs first: `node`, `windows`, or another program by its name, at least `min`. */
export type InstallNeed = { name: string; min: string };
type MethodBase = { id: string; label: RegText; docs: string; publisher: RegText };
/** An official way to install, update, sign in or set up (§11.3). `sha256` is the hash of the exact
 *  command: run_* runs only the command the window showed. A link method only points to a page. */
export type InstallMethod =
  | (MethodBase & {
    kind: 'command'; shell: 'powershell' | 'cmd'; command: string; sha256: string; source: string | null;
    changes: InstallChange[]; needs: InstallNeed[]; auto_updates: boolean | null; interactive: boolean;
  })
  | (MethodBase & { kind: 'link'; link: string });
export type InstallPlan = { methods: InstallMethod[] };
/** What a console the core opened for an install, update, sign-in or setup is doing (§11.3). */
export type InstallState = 'waiting' | 'found' | 'closed';
/** An agent of the ACP catalogue snapshot (§4.1): choosing one writes a user entry. `distribution`: npx, uvx or binary
 *  (runtimes.rs `CatalogueAgent::kind`). `glyph`: the monogram its entry gets (§8.8, one identity per agent; lib.rs
 *  `AcpAgent.glyph`, R8). */
export type AcpAgent = { id: string; name: string; distribution: string; website: string | null; glyph: Glyph };

// ----- evidence over claims: mirrors crates/ade-core/src/evidence.rs (docs/anti-laziness-spec.md §2.2, §2.3, §3.3, §3.4) -----
// The core's records and the agent's words side by side: every excerpt, quote, note, open item and reason is agent or
// repository text, shown as plain text only. Kinds and ids are named by the catalog (ev.*); one the window has no words
// for is drawn generically (W0). New fields of the core's records are optional: an older core sends none (§5.1).

/** What a rule does with a hit (§2.1 `mode`). */
export type EvMode = 'block' | 'escalate' | 'advise' | 'off';
/** A hit's kind (§2.2 `RuleKind`): the line rules' kinds and the structural rules' own. */
export type RuleKind = 'stub' | 'todo' | 'mock' | 'swallow' | 'suppress' | 'test_weaken' | 'litter' | 'destructive' | 'removed' | 'reworded'
  | 'ignored_write' | 'named' | 'ui_unchecked' | 'unread_write' | 'flag';
/** A finding (§2.2 `Hit`). `id` is stable across rounds (a dismissal holds); `by_agent`: the agent's own edits wrote the
 *  line (D22); `excerpt`: the line clipped, a destructive command, or "−N" for a removed block (repository text, data);
 *  `intended`: the agent declared the line intended, with its reason (agent text). */
export type Hit = {
  id: string; rule: string; kind: string; mode: EvMode; path: string; line: number; n: number; by_agent: boolean; excerpt: string;
  intended: string | null;
};
/** `unavailable`: the snapshot or the diff failed; `no_git`: no tree id (a folder without git over its file limit). */
export type ScanState = 'done' | 'partial' | 'no_git' | 'unavailable';
export type CheckKind = 'unit' | 'lint' | 'types' | 'build' | 'e2e';
/** The gate lane runs while the stop waits; the after-stop lane right after it (D2). */
export type Lane = 'gate' | 'after';
export type Baseline = 'passed' | 'failed' | 'unknown';
/** Why a check has no result: `after` waits for the after-stop lane; `cancelled`: a new message, turn or interrupt came first. */
export type NotRun = 'budget' | 'unavailable' | 'after' | 'skipped' | 'cancelled';
export type Counts = { passed: number; failed: number; skipped: number };
/** One turn-end check as the verdict holds it (§2.2 `CheckFact`): run by the core, by tree id. */
export type CheckFact = {
  id: string; kind: CheckKind; lane: Lane; ok: boolean; timed_out: boolean; ms: number;
  /** Tracked files changed while it ran, and again on the rerun: its result does not count. */
  inconclusive: boolean;
  /** Failed, then passed on a rerun on the same tree. */
  flaky: boolean;
  /** Ran on the tree the verdict is about. */
  fresh: boolean; tree: string | null; baseline: Baseline;
  /** The start's failed-test count, when its runner reported one. */
  baseline_failed: number | null; passed_in_task: boolean;
  /** A check of the task's work item. */
  item: boolean; counts: Counts | null; not_run: NotRun | null;
  /** The record id `run_check` returned for this result, when the agent ran it. */
  record: string | null;
};
/** A tool error or a refused call (§2.2 `ToolErr`): `tool` the runtime's own tool name, `class` and `target` the action's. */
export type ToolErr = { tool: string; class: string; target: string; call_id: string };
/** A verdict's state (§2.2 `State`). `preexisting`: checks fail and none is the task's own; `declared`: the agent reported
 *  open items. */
export type EvState = 'passed' | 'preexisting' | 'failing' | 'gaps' | 'declared' | 'unchecked' | 'blocked' | 'pending' | 'no_change';
export type StopDecision = 'allow' | 'push';
export type ClaimKind = 'tests_pass' | 'ran';
export type Backing = 'backed' | 'contradicted' | 'no_record';
/** A claim found in the agent's text (D16): `quote` is agent text; `by` the check, record or tool its backing rests on. */
export type Claim = { kind: ClaimKind; quote: string; backing: Backing; by: string | null };
/** A record id the agent cited: `check` and `ok` are null when the core issued no such id in this task. */
export type Cite = { id: string; check: string | null; ok: boolean | null; fresh: boolean };
export type BlockedKind = 'check_failed_before' | 'denied' | 'test_conflict' | 'missing';
export type Proof = 'verified' | 'unverified';
/** `report_blocked` (§3.2): `reference` a check id, a path or a denial reference; `note` agent text; bound to `tree`. */
export type BlockedReport = { kind: BlockedKind; reference: string; note: string; proof: Proof; tree: string | null };
/** `report_open` in a plain task: open items and intended lines [hit id, why] (agent text), bound to `tree`. */
export type Declared = { open: string[]; intended: [string, string][]; tree: string | null };
export type Level = 'standard' | 'strict';
export type Pin = 'auto' | 'standard' | 'strict';
export type LevelWhy =
  | { kind: 'cold_start'; n: number; n_min: number }
  | { kind: 'measured'; metric: string; value: number; threshold: number; n: number }
  | { kind: 'clean'; n: number }
  | { kind: 'pinned'; level: Level };
/** The knobs a level sets (§2.1 `strictness.levels`). */
export type Knobs = { stop_pushes: number; stage_stop_pushes: number; loop_repeat: number; loop_same_failure: number; f2p_tester_retries: number };
/** §2.2 `Strictness`: `key` is "runtime/provider/model[/effort]". */
export type Strictness = { level: Level; why: LevelWhy; key: string; knobs: Knobs };

/** The core's account of one stop of a plain task (§2.2 `Verdict`, §4.4). `stop` 0: made by 「现在检查」 or after a turn
 *  that did not end completed (`cut`). The after-stop lane sends the same (turn, stop) again, and it replaces this one. */
export type Verdict = {
  /** 1 + the turns the task ended before this stop: the window counts its turn items the same way and joins on it. A cut
   *  turn's verdict names that turn; one made by 「现在检查」 names the next. */
  turn: number; stop: number; at_ms: number; decision: StopDecision; state: EvState;
  /** Attributed block-mode hits neither dismissed nor declared intended: the headline's n. */
  gaps: number;
  /** Items for the user's look: escalate hits, tests changed, failures with an unknown start, flaky checks. */
  attention: number;
  pushes: number; cap: number; released: boolean; skipped: boolean; tree: string | null;
  checks: CheckFact[]; hits: Hit[]; scan: ScanState; snapshot_ms: number;
  edit_errors: ToolErr[]; refused: ToolErr[]; shell_errors: number; text_tool_call: boolean;
  tests_changed: string[];
  claims: Claim[]; cites: Cite[]; mentioned_unchanged: string[]; changed_unmentioned: string[];
  blocked: BlockedReport | null; declared: Declared | null; scaffold: boolean; after_compaction: boolean;
  /** Other writers of the folder during the unit: task ids, "gate", "apply". */
  foreign: string[];
  partial_record: boolean;
  /** Taken from an earlier verdict on the same tree: its [turn, stop]. */
  inherited: [number, number] | null;
  /** The after-stop lane sent a push (on a runtime without a settle gate, every push is one). */
  after_push: boolean;
  cut: boolean;
  user_rejected: boolean;
  spent_after_first_usd: number | null;
  level: Level;
  /** A push: the exact model text the agent received (core-written English): shown in mono, never as markup. */
  reason: string | null;
};
/** What the core gathers now (§3.4 `UiEvent::EvidenceProgress`): a task's stop, or a project's folder check. */
export type EvidenceProgress = { task_id: string | null; project: string | null; lane: Lane; phase: string; check: string | null; started_ms: number };
export type EvidenceProgressEvent = { kind: 'evidence_progress' } & EvidenceProgress;
/** M6.6 (W4 draws it): the loop's second signal (evidence.rs `LoopSignal`); `tool` is the runtime's own tool name. A newer
 *  core's kind is drawn by its id (W0). */
export type LoopSignal = { kind: 'repeat'; tool: string; n: number } | { kind: 'same_failure'; tool: string; n: number } | { kind: 'paging'; path: string; n: number };

/** One check of the project as `evidence_preview` gives it: its kind, the lane it runs in at a stop (from its recorded
 *  90th percentile against the gate budget; `after` when never timed, and for every check on a runtime without a settle
 *  gate), and `turn: false` for a check that is not a turn-end check (absent: one). The setup check is not listed. */
export type PreviewCheck = { id: string; kind: CheckKind; lane: Lane; p90_ms: number | null; turn?: boolean };
/** The gate mode of a project (§2.3 memory.rs `StopGate`). */
export type StopGate = 'push' | 'observe';
/** `evidence_preview` (§3.3): the composer's line, the project's lane column and the manifest card. `settle` echoes the
 *  runtime's settle (`native` or `none`), so the window applies no rule of its own; `scaffold_words`: the scaffold words
 *  in the text (evidence::scaffold_hint). */
export type EvidencePreview = { checks: PreviewCheck[]; budget_s: number; gate: StopGate; settle: string; scaffold_words: string[] };
export type DismissReason = 'false_alarm' | 'accepted';
/** What `dismiss_evidence` dismisses: one hit, or every current hit of a rule. */
export type DismissTarget = { hit: string } | { rule: string };

// pipelines (§2.3): the run record's new parts, drawn by W2
export type ChangeStatus = 'complete' | 'partial' | 'blocked';
export type Intended = { path: string; line: number; why: string };
export type F2pOutcome = 'distinguishes' | 'compile_only' | 'nothing' | 'env_mismatch' | 'not_applicable';
export type F2pCheck = { id: string; failed_base: number | null; failed_overlay: number | null; ok_overlay: boolean };
export type F2p = { checks: F2pCheck[]; outcome: F2pOutcome };
export type AttemptEvidence = { hits: Hit[]; tests_changed: string[]; added_lines: number; scan: ScanState; stop_pushes: number; level: Level; f2p?: F2p | null };
export type Dismissal = { hit: string; reason: DismissReason };
// Step 6's kinds of the run record (§2.3) are in the core's unions above (`Why` blocked, `Cause` evidence, the new `Issue`s,
// `FlagKind` evidence), as pipeline.rs has them (tests/ui-state.test.mjs and tests/evidence.test.mjs hold them to it).
/** The blocked `Why` (the NeedsYou card's). */
export type BlockedWhy = Extract<Why, { kind: 'blocked' }>;
// M6.5 (fail-to-pass, below the cut line, §4.8): kinds no core sends yet, worded ahead (W2); a core without them never
// carries one.
/** The tester's new tests also pass on the old code: what started the tester again (`Attempt.cause`). */
export type F2pCause = { kind: 'tests_dont_fail'; attempt: number };
/** After the tester's reruns no new test tells the old code from the new (Amber). */
export type F2pIssue = { kind: 'tests_dont_distinguish' };

// reliability and rules (§3.3, §4.9, §4.10, §5.4): M6.4's records, drawn by W3
/** One day of a metric's window, oldest first: `k` of `n` (units, or calls for the rates per 100 calls). */
export type DayCount = { k: number; n: number };
/** A metric over a key's window (§4.9): `k` of `n`; its value is `per` × k / n (`per` 1: a share; 100: per 100 calls).
 *  `days`: the window day by day, for the sparkline. `promote` and `demote`: the thresholds the level reads, null for the
 *  metrics that are only shown (`false_green`, `blocked_unverified`). */
export type MetricCount = { k: number; n: number; per: number; days: DayCount[]; promote: number | null; demote: number | null };
/** `model_reliability(project)` (§3.3): one row per key the ledger holds in the window, or that the user pinned. `effort`
 *  null is the model's key (runtime/provider/model), else that effort's key. `n`: units in the window; below `n_min` a row
 *  shows counts only, never a rate (§4.9). `level`: the level a task of the key would start with now (`level.key` names
 *  the key that decided it); `pin`: the model's pin in this runtime. `stops` and `sent`: the stops judged and the
 *  send-backs in the window (the model popover's line). */
export type ReliabilityRow = {
  runtime: string; provider: string; model: string; effort: string | null;
  n: number; n_min: number; window: { days: number; units: number };
  metrics: Record<string, MetricCount>;
  level: Strictness; pin: Pin; stops: number; sent: number;
};
/** A project's record of a rule (§4.10 online): unique hits shown in `auto_demote.window_days` and those marked a false
 *  alarm (`precision` null below `auto_demote.n_min`); `demoted`: since the core made it advise here, with its precision
 *  and n then; `mode`: what the user set here with `set_rule_mode` (`off`: never in this project). */
export type RuleProject = {
  project: string; shown: number; false_alarms: number; precision: number | null;
  demoted: { precision: number; n: number; at_ms: number } | null; mode: EvMode | null;
};
/** A rule as the rules page shows it: a data rule (`on`: `line`, `new_file`, `command`) or a structural one
 *  (`structural`, §4.3). `mode` is the effective table's. `rate`: its hits per 100 k code-class lines of third-party code,
 *  the highest corpus's (§4.10, measured at M6.1); `corpus`: its precision on the labeled corpus and its hits there;
 *  null where not measured. */
export type RuleRow = {
  id: string; kind: string; on: string; langs: string[]; mode: EvMode;
  rate: number | null; corpus: { precision: number; n: number } | null;
  projects: RuleProject[];
};
/** `evidence_rules()` (§3.3): the effective rules. `overlay`: the data folder's override as it stands (`{}` when there is
 *  none; the numbers write it back whole, one value changed); `fallback`: the override was not used, and why
 *  (`evidence.rules.fallback`). `levels` and `limits`: the numbers the page edits, as the effective table has them. */
export type RulesView = {
  source: string; sha256: string; overlay: Record<string, unknown>; fallback: Msg | null;
  rules: RuleRow[];
  levels: { standard: Knobs; strict: Knobs };
  limits: { gate_budget_s: number; stop_margin_s: number; stop_pushes_ceiling: number };
};

// Stage order, names and default roles live with the other pure run helpers.
export { STAGE_KINDS, STAGE_NAME, STAGE_ROLE } from './runinfo';

export const api = {
  status: () => invoke<Status>('status'),
  listTasks: () => invoke<TaskInfo[]>('list_tasks'),
  createTask: (req: NewTask) => invoke<TaskInfo>('create_task', { req }),
  /** runtime-spec §8.2: what `create_task` would make of the request, without starting anything. */
  previewTask: (req: NewTask) => invoke<TaskPreview>('preview_task', { req }),
  sendMessage: (taskId: string, text: string) => invoke<void>('send_message', { taskId, text }),
  /** `remember`: 「本任务内都允许」, only on an approval the core offered it for (`offer: "workflows"`). */
  respond: (taskId: string, requestId: string, allow: boolean, remember = false) => invoke<void>('respond_permission', { taskId, requestId, allow, ...(remember ? { remember } : {}) }),
  // Task controls (controls-spec §3.3). A refusal is a core message (`Msg`); `err()` of useI18n reads it.
  /** What a model on a service can be asked for: effort levels, thinking, fast mode, ultracode, price. */
  modelCaps: (provider: string, model: string) => invoke<ModelCaps>('model_caps', { provider, model }),
  /** null: the model's default (the role's default first). */
  setTaskEffort: (taskId: string, effort: Effort | null) => invoke<ControlState>('set_task_effort', { taskId, effort }),
  setTaskFast: (taskId: string, on: boolean) => invoke<ControlState>('set_task_fast', { taskId, on }),
  setTaskUltracode: (taskId: string, on: boolean) => invoke<ControlState>('set_task_ultracode', { taskId, on }),
  /** Takes back 「本任务内都允许」: the next workflow asks again. */
  revokeWorkflows: (taskId: string) => invoke<ControlState>('revoke_workflows', { taskId }),
  setTaskModel: (taskId: string, model: string) => invoke<ControlState>('set_task_model', { taskId, model }),
  /** Stops the turn; the task then waits for the user's next message (controls-spec §4.9). */
  interruptTask: (taskId: string) => invoke<void>('interrupt_task', { taskId }),
  stopSubtask: (taskId: string, sub: string) => invoke<void>('stop_subtask', { taskId, sub }),
  /** Asks for a fresh `context` event. */
  refreshContext: (taskId: string) => invoke<void>('refresh_context', { taskId }),
  answerQuestion: (taskId: string, requestId: string, answers: AnswerReq[]) => invoke<void>('answer_question', { taskId, requestId, answers }),
  declineQuestion: (taskId: string, requestId: string) => invoke<void>('decline_question', { taskId, requestId }),
  stopTask: (taskId: string) => invoke<void>('stop_task', { taskId }),
  taskChanges: (taskId: string) => invoke<Changes>('task_changes', { taskId }),
  revealWorktree: (taskId: string) => invoke<void>('reveal_worktree', { taskId }),
  listProviders: () => invoke<ProviderInfo[]>('list_providers'),
  saveProvider: (provider: Provider) => invoke<ProviderInfo>('save_provider', { provider }),
  deleteProvider: (id: string) => invoke<void>('delete_provider', { id }),
  /** The key goes to DPAPI storage in the core and is never read back. */
  setProviderKey: (id: string, key: string) => invoke<void>('set_provider_key', { id, key }),
  clearProviderKey: (id: string) => invoke<void>('clear_provider_key', { id }),
  providerModels: (id: string) => invoke<string[]>('provider_models', { id }),
  listProjects: () => invoke<Project[]>('list_projects'),
  saveProject: (project: Project) => invoke<Project>('save_project', { project }),
  /** Forgets the project and its memory; the folder is not touched. */
  deleteProject: (id: string) => invoke<void>('delete_project', { id }),
  suggestChecks: (root: string) => invoke<Check[]>('suggest_checks', { root }),
  listMemories: () => invoke<Memory[]>('list_memories'),
  saveMemory: (input: MemoryInput) => invoke<Memory>('save_memory', { input }),
  decideMemory: (id: string, approve: boolean, text?: string) => invoke<Memory>('decide_memory', { id, approve, text: text ?? null }),
  reconfirmMemory: (id: string) => invoke<Memory>('reconfirm_memory', { id }),
  /** The user read a handoff's agent words and lets later tasks see them (audited). */
  confirmHandoff: (id: string) => invoke<Memory>('confirm_handoff', { id }),
  deleteMemory: (id: string) => invoke<void>('delete_memory', { id }),
  listRoles: () => invoke<Role[]>('list_roles'),
  saveRole: (role: Role) => invoke<Role>('save_role', { role }),
  deleteRole: (id: string) => invoke<void>('delete_role', { id }),
  listPlans: () => invoke<PlanState[]>('list_plans'),
  savePlan: (project: string, plan: Plan | null) => invoke<PlanState>('save_plan', { project, plan }),
  /** `proposal` is the id of the proposal the user reviewed. `overwrite`: the user confirmed
   *  replacing a plan that changed after the planner read it (`PlanState.proposal_stale`). */
  decidePlan: (project: string, proposal: string, approve: boolean, start?: string, overwrite = false) =>
    invoke<PlanState>('decide_plan', { project, proposal, approve, start: start ?? null, overwrite }),
  runGate: (project: string, phase: string) => invoke<void>('run_gate', { project, phase }),
  passGate: (project: string, phase: string, force: boolean) => invoke<PlanState>('pass_gate', { project, phase, force }),
  /** Pipelines. preflight_run is read-only: the composer calls it as options change. */
  preflightRun: (req: NewRun) => invoke<Preflight>('preflight_run', { req }),
  startRun: (req: NewRun) => invoke<Run[]>('start_run', { req }),
  listRuns: () => invoke<Run[]>('list_runs'),
  runAction: (runId: string, action: RunAction) => invoke<Run>('run_action', { runId, action }),
  runPatch: (runId: string) => invoke<PatchView>('run_patch', { runId }),
  /** One page of one file of the stored patch; the core checks `patchSha256` (the patch the view holds) first. */
  runPatchFile: (runId: string, patchSha256: string, path: string, page: number) => invoke<PatchFilePage>('run_patch_file', { runId, patchSha256, path, page }),
  runInputs: (runId: string, attempt: number) => invoke<InputsView>('run_inputs', { runId, attempt }),
  /** Best-of-2: lanes a and b of one group; path: also the difference between their heads for that file. */
  compareRuns: (a: string, b: string, path?: string | null) => invoke<Compare>('compare_runs', { a, b, path: path ?? null }),
  /** GP-11: what each path rule matches in the project now (the role and phase editors show it). */
  ruleMatches: (projectId: string, rules: string[]) => invoke<RuleMatch[]>('rule_matches', { projectId, rules }),
  revealRun: (runId: string) => invoke<void>('reveal_run', { runId }),
  /** Opens the tree (else the record's folder) of a run whose record did not load. */
  revealUnloadedRun: (id: string) => invoke<void>('reveal_unloaded_run', { id }),
  // Agent runtimes (runtime-spec §11.2, §11.3). A refusal is a core message (`Msg`), said with `err()`.
  listRuntimes: () => invoke<RuntimeStatus[]>('list_runtimes'),
  /** Entries and tool maps that did not load, each `runtime.entry_invalid` or `runtime.map_invalid` (§4.3). */
  listRuntimeProblems: () => invoke<Msg[]>('list_runtime_problems'),
  /** Detection again and the doctor's probe, one runtime at a time; rows arrive as `runtimes` events. */
  checkRuntime: (id: string) => invoke<RuntimeStatus>('check_runtime', { id }),
  /** The program the user picked (「选择文件…」), tried before the entry's detect rules; the new status
   *  comes as a `runtimes` event (§11.2: one after every change). */
  chooseRuntimePath: (id: string, exe: string) => invoke<void>('choose_runtime_path', { id, exe }),
  setDefaultRuntime: (scope: 'app' | 'project' | 'role', owner: string | null, id: string | null, auth: string | null) => invoke<void>('set_default_runtime', { scope, owner, id, auth }),
  importRuntime: (path: string) => invoke<RuntimeStatus>('import_runtime', { path }),
  removeRuntime: (id: string) => invoke<void>('remove_runtime', { id }),
  listAcpAgents: () => invoke<AcpAgent[]>('list_acp_agents'),
  addAcpAgent: (registryId: string) => invoke<RuntimeStatus>('add_acp_agent', { registryId }),
  /** A host the proxy refused an own-login task (`runtime.host_refused`, R1), written into the user entry's own sign-in
   *  hosts; the core answers with the runtime's new status, and refuses a built-in entry (`runtime.not_found`). */
  addOwnLoginHost: (runtime: string, host: string) => invoke<RuntimeStatus>('add_own_login_host', { runtime, host }),
  /** The window has no opener of its own (F35): the core shows the program in Explorer and opens docs. */
  revealRuntime: (id: string) => invoke<void>('reveal_runtime', { id }),
  openRuntimeDocs: (id: string, method: string | null) => invoke<void>('open_runtime_docs', { id, method }),
  installPlan: (id: string) => invoke<InstallPlan>('install_plan', { id }),
  updatePlan: (id: string) => invoke<InstallPlan>('update_plan', { id }),
  loginPlan: (id: string, provider: string | null) => invoke<InstallPlan>('login_plan', { id, provider }),
  setupPlan: (id: string, setup: string) => invoke<InstallPlan>('setup_plan', { id, setup }),
  /** Each runs the method's command in a visible console, only when `sha256` is the hash of the command
   *  the core would run; `doneLine` is the console's last line (`install.console.done`). */
  runInstall: (id: string, method: string, sha256: string, doneLine: string) => invoke<void>('run_install', { id, method, sha256, doneLine }),
  runUpdate: (id: string, sha256: string, doneLine: string) => invoke<void>('run_update', { id, sha256, doneLine }),
  runLogin: (id: string, provider: string | null, sha256: string, doneLine: string) => invoke<void>('run_login', { id, provider, sha256, doneLine }),
  runSetup: (id: string, setup: string, sha256: string, doneLine: string) => invoke<void>('run_setup', { id, setup, sha256, doneLine }),
  verifyAudit: () => invoke<VerifyReport>('verify_audit'),
  setPrivacy: (on: boolean) => invoke<boolean>('set_privacy', { on }),
  privacy: () => invoke<boolean>('privacy'),
  // Evidence over claims (docs/anti-laziness-spec.md §3.3; M6.2 registers them). A refusal is a core message, said with err().
  /** While either lane runs: the stop is allowed now, the running check stopped and the rest not started. */
  skipStopChecks: (taskId: string) => invoke<void>('skip_stop_checks', { taskId }),
  /** The current message gets no more pushes, in either lane. */
  releasePush: (taskId: string) => invoke<void>('release_push', { taskId }),
  /** A verdict without a stop (stop 0), also after the task ended; it comes as an `evidence` event. */
  evidenceCheckNow: (taskId: string) => invoke<void>('evidence_check_now', { taskId }),
  /** The project's turn-end checks on its folder as it is, outside any task: the next task's baselines. */
  evidenceCheckProject: (projectId: string) => invoke<void>('evidence_check_project', { projectId }),
  /** `runtime`: the registry id the composer chose; null: the core resolves it as create_task would. */
  evidencePreview: (projectId: string, text: string | null, runtime: string | null) => invoke<EvidencePreview>('evidence_preview', { projectId, text, runtime }),
  /** 「退回给 agent」 (`rejected` false) or 「其实没好」 (true): the core writes the next message from the verdict, the note quoted. */
  sendEvidenceBack: (taskId: string, note: string | null, rejected: boolean) => invoke<void>('send_evidence_back', { taskId, note, rejected }),
  dismissEvidence: (scope: 'task' | 'run', id: string, target: DismissTarget, reason: DismissReason) => invoke<void>('dismiss_evidence', { scope, id, target, reason }),
  setScaffold: (taskId: string, on: boolean) => invoke<void>('set_scaffold', { taskId, on }),
  // Reliability and rules (docs/anti-laziness-spec.md §3.3; M6.4 registers them). After a change the window reads again.
  /** `project` null: over all projects. */
  modelReliability: (project: string | null) => invoke<ReliabilityRow[]>('model_reliability', { project }),
  /** A model's level in one runtime, pinned or back to automatic; nothing lower than standard exists. */
  setModelStrictness: (runtime: string, provider: string, model: string, pin: Pin) => invoke<void>('set_model_strictness', { runtime, provider, model, pin }),
  evidenceRules: () => invoke<RulesView>('evidence_rules'),
  /** The whole override, examples checked; a refusal is `evidence.rules.invalid {detail}`. */
  saveEvidenceRules: (overlay: Record<string, unknown>) => invoke<RulesView>('save_evidence_rules', { overlay }),
  /** `project` null: the override's mode for the rule; a project: its own (`off`, never there; the rule's mode, undone). */
  setRuleMode: (rule: string, project: string | null, mode: EvMode) => invoke<void>('set_rule_mode', { rule, project, mode }),
  /** Shows the data folder's override file in Explorer, written as `{}` first when there is none. */
  revealEvidenceRules: () => invoke<void>('reveal_evidence_rules'),
};

export function onAdeEvent(cb: (e: AdeEvent) => void): Promise<UnlistenFn> {
  return listen<AdeEvent>('ade', (e) => cb(e.payload));
}

/** Makes invisible / direction-changing characters visible, so an approval card cannot hide
 *  part of a command (e.g. U+202E RIGHT-TO-LEFT OVERRIDE). Returns the text and whether any were
 *  found. The set lives in src/hidden.ts (no imports, so the tests load it directly). */
export { reveal } from './hidden';

/** The one field a call is about (src/target.ts: no imports, so the reducer uses it too). */
export { targetOf } from './target';
