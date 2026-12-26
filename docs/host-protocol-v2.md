# Secure ADE host protocol v2

This document is the contract between the Secure ADE core and an agent adapter, protocol **2.0**. It is docs/runtime-spec.md §3, copied when the protocol was built (milestone MR.2) and versioned with the protocol from now on; section numbers (§…), fact ids (F…, W…) and decisions (D…) refer to docs/runtime-spec.md. The JSON Schema of every message is `crates/ade-core/protocol/host-v2.schema.json`, the TypeScript types are `adapters/shared/protocol.ts`; the core holds its own messages to the schema (`crates/ade-core/src/host.rs`, `the_cores_messages_fit_the_schema`) and `tests/adapter-framing.test.mjs` holds the Claude Code adapter's to it. The last section says what 2.0 is as built: which parts the core and the Claude Code adapter use today.

## 3.1 Transport and framing

- The core starts the adapter with the registry's `adapter.command` and `adapter.args` (§4.2), in the task's Job Object, with the environment cleared to `PASS_ENV` plus the entry's `env_pass` (F1).
- stdin carries core → adapter messages, stdout adapter → core messages, stderr free text for the task's log (never parsed).
- One UTF-8 JSON object per line, ended by LF. Readers split at LF only (W9; today's rule, F2). Writers escape U+2028 and U+2029.
- A line is at most `init.line_max` bytes (the core sends `HOST_LINE_MAX`, 16 MiB). A longer line from the adapter ends the adapter (`host_protocol_violation`), as today.
- The core clips and checks every field it takes, as `host_event` does today (F3); the limits stay constants of the core.

## 3.2 Versioning and compatibility

- The protocol is `{major, minor}`. This spec defines **2.0**.
- **Major**: breaking. The adapter answers an `init` of another major with `fatal {code: "host.protocol_major"}` and exits; the core ends a task whose `ready` names another major (`runtime.protocol_major`).
- **Minor**: additive only (a field, an event kind, a request kind, a command op). Each side uses only what both minors define: the core sends nothing newer than the adapter's `ready.protocol.minor`; the adapter sends nothing newer than `init.protocol.minor`.
- **Tolerant reading.** Unknown fields are ignored. An unknown event kind is ignored (the core audits the first one per task, `host_event_dropped`). An unknown request kind is answered `{"type":"reply","id":…,"error":{"code":"request.unknown"}}`. An unknown command op is answered `ok: false, error: "command.unknown"`. An unknown value of a known enum reads as that enum's `other` where it has one (turn-end reasons, background types, action classes) and as `observe` for a coverage level, so a later minor can add values. The core sends only the ops the task's effective capabilities offer (§2.4).
- **Pairing.** Every request gets exactly one `reply` or is withdrawn by one `cancel`; ids are unique per direction within a task. Every command gets exactly one `reply`.
- **Order.** Events of a turn come before its `turn_end`. A `call` comes before its `result`. Requests may interleave with events. A `settle` request may arrive before the turn's last events (Claude Code starts hook callbacks without waiting for its message loop, step 6 H13); the core waits for them as step 6 §4.4 step 1 says.

## 3.3 Lifecycle

**A task.**
1. Core → `init {mode: "task", …}`.
2. The adapter starts the runtime, does its handshake, opens the session.
3. Adapter → `ready {protocol, runtime, caps, models?, account?, applied?, checks?, isolation?}`, after it applied `init.restrictions` (or `fatal {code: "host.restriction_failed"}` when it could not, §2.3). The core marks the task running (today's `ready`). No `ready` within `HOST_READY_WAIT`: the task ends with a reason, as today.
4. The adapter sends the first prompt (`init.prompt`) itself, after any check it must make first (Claude Code's settings check, step 5 P11).
5. Events, requests and replies; commands and user messages from the core.
6. Core → `stop` (end now) or closing stdin (finish what is running, then exit). The core's Job ends whatever is left, as today.

**A probe** (the doctor, §11.2).
1. Core → `init {mode: "probe", …}` with a probe token no provider accepts.
2. The adapter starts the runtime and does its handshake without sending a prompt.
3. Adapter → `ready {…, models, account}`, then exits 0.
4. The core fails the probe if the gateway saw a model request with the probe token, or if no `ready` came within `PROBE_WAIT` (exported constant, 60 s).

## 3.4 Core → adapter

```ts
type Effort = "low" | "medium" | "high" | "xhigh" | "max";

interface Init {
  type: "init";
  protocol: { major: 2; minor: 0 };
  mode: "task" | "probe";
  task: { id: string; project?: string; role?: { id: string; name: string };
          stage?: { run: string; attempt: number; kind: string; round: number; max_rounds: number; inputs: number } };
  runtime: { id: string; exe: string; version: string;
             runner?: string;                                           // what runs `exe` when the matched detect rule names a runner (§11.1, `agent.runners`)
             launch: { args: string[]; env: Record<string, string> };   // the entry's launch, ask_all and gateway recipe, placeholders resolved
             mapping?: { models?: object; controls?: object; config?: object };  // acp entries: their `models`, `controls` and `config` sections (§4.4)
             isolation: { loads: string[] };                            // the parts of the user's and the repository's agent
                                                                         // configuration this session may load (§4.2 `isolation`)
             state_dir: string };                                       // a per-task folder for the runtime's own state
  cwd: string;
  auth: { mode: "gateway"; base_url: string; token: string; format: string;   // a format the gateway serves: "anthropic" in this step
          provider: { id: string; name: string; third_party: boolean } }
      | { mode: "own_login"; provider?: string };
  restrictions: { off: string[]; contain: string[] };   // classes to switch off and to contain before the first prompt (§2.3)
  proxy: { url: string; no_proxy: string[] };
  model: { id: string; secondary?: string; context_window?: number; reasoning: boolean; efforts: Effort[]; fast: boolean };
  prompt: { id: string; text: string };
  system_append: string;                     // model text, rendered by the core (D17)
  app_tools: AppTool[];
  controls: { effort: Effort | null; max_effort: Effort | null; thinking: "adaptive" | "off"; fast: boolean;
              workflows: { on: boolean; max_agents: number }; background: boolean };
  limits: { max_turns: number | null; max_spend_usd: number | null };
  web: boolean;
  env: Record<string, string>;               // for the runtime process and every process it starts: today's git settings (gitsafe::agent_env)
  settle?: { timeout_s: number };            // present only when the core decides settle requests (step 6)
  line_max: number;
}

interface AppTool {
  id: string;                                // "memory_search", "submit_change", "ask_user", …
  description: string;                       // model text
  input_schema: object;                      // JSON Schema 2020-12 subset: type, properties, required, enum,
                                             // minLength, maxLength, minimum, maximum, minItems, maxItems, items, description
  read_only: boolean;
  slow: boolean;                             // may run minutes (run_check): no timeout below the check's own
  ends_stage: boolean;                       // a submit tool
}

interface UserMessage { type: "user_message"; id: string; text: string; mode: "queue" | "steer" }

interface Command {
  type: "command"; id: string;
  op: "set_model" | "set_effort" | "set_thinking" | "set_fast" | "set_workflows"
    | "interrupt" | "stop_background" | "context" | "compact";
  model?: string; effort?: Effort | null; thinking?: "adaptive" | "off"; fast?: boolean;
  workflows?: { on: boolean; stop: string[] };   // ids of running workflows to stop when turning off
  background_id?: string; instructions?: string;
}

interface Stop { type: "stop" }

// The core's answer to an adapter request (§3.6).
interface Reply { type: "reply"; id: string; [field: string]: unknown }
```

`user_message.mode`: `steer` is sent only to a runtime whose `busy_message` is `steer`; otherwise the adapter queues the message until the turn ends, as Claude Code does today (step 5 `still_queued`).

`user_message.text` and `init.prompt.text` are either the user's own words or a message the core composed. A message the core composes (a stage prompt, a push, a handoff) starts with a line the core writes, never with model-written text, so no runtime reads the start of it as a command (`/`, `!`, `@`; W30, W38; D29). The user's own text reaches the runtime as the user typed it, as today (F34).

`command {op: "interrupt"}` may arrive again while an interrupt is under way (the own-login hold sends it once per turn, §7.5). The adapter makes a second one harmless: while the runtime is still stopping from the first, it does not pass the second on.

## 3.5 Adapter → core: events

`{"type":"event","event":{"kind": …}}`. `agent` is `{id, kind?}` for a sub-agent's or workflow agent's event, absent for the main agent.

| Kind | Fields | Notes |
|---|---|---|
| `session` | `session_id`, `model`, `tools[]`, `cwd`, `version` | first one per task; later ones name a changed model only. The core classes `tools[]` through the map at once and records the ones only `default` matches (§1.7) |
| `text` | `message_id?`, `text`, `agent?` | a whole text block |
| `text_delta` | `message_id`, `text`, `agent?` | only with `streaming_text`; the `text` of the same `message_id` replaces the drafts |
| `thinking` | `text`, `redacted?` | main agent only, as today |
| `thinking_tokens` | `tokens` | running estimate |
| `call` | `call_id`, `tool`, `input`, `hints?`, `agent?` | a tool call the model made; the core adds the action before the window sees it |
| `call_observed` | as `call` | a call that ran without a request (§2.3) |
| `result` | `call_id`, `is_error`, `preview` | |
| `usage` | `response_id`, `model`, `agent?`, `tokens {input, output, cache_read?, cache_write?, cache_write_1h?, reasoning?}`, `cost? {amount, currency, estimate}`, `final`, `fast?` | one model response, in the units below; a later event with the same `response_id` replaces an earlier one (today's Meter rule) |
| `usage_total` | `tokens?`, `cost? {amount, currency, estimate}`, `by_model?` | the session's running total, replaces the last one; the meter's cross-check only (§7.3) |
| `quota` | `windows [{id, status?, used_percent?, resets_at?}]`, `plan?` | a plan's usage windows on an own sign-in (Claude Code's `rate_limit_event`, W34); replaces the last one |
| `context` | `used`, `size`, `percent?`, `compact_at?`, `model?` | |
| `compaction` | `phase: "start" \| "end"`, `reason: "auto" \| "manual" \| "overflow"`, `tokens_before?`, `tokens_after?` | |
| `plan` | `entries [{text, status: "pending" \| "in_progress" \| "done"}]` | from `plan_updates` |
| `background` | `id`, `state: "started" \| "progress" \| "ended"`, `type: "agent" \| "workflow" \| "command" \| "monitor" \| "other"`, `label?`, `workflow?`, `agent_kind?`, `call_id?`, `background?`, `status?: "completed" \| "failed" \| "stopped"`, `summary?`, `last_tool?`, `tokens?`, `tool_uses?`, `duration_ms?`, `agents? [{id, label, state}]` | today's `subtask` |
| `background_live` | `ids[]` | today's `subtasks` |
| `model` | `model` | a later turn runs on another model |
| `mode` | `name: "fast"`, `state: "on" \| "cooldown" \| "off"` | today's `fast` |
| `retry` | `attempt`, `max`, `status?`, `delay_ms?`, `resets_at?` | replaces the host's hard-coded `status` sentence (F22); the window says it from the catalog; `resets_at` while the runtime waits for a plan's limit to reset (W34) |
| `notice` | `text` | the runtime's own words, shown labelled as the runtime's |
| `error` | `code`, `message?` | `code` from Appendix A's `host` section; `message` is the runtime's words |
| `turn_end` | `reason`, `is_error`, `model_turns?`, `duration_ms?`, `text?`, `errors[]?`, `background_live`, `totals? {tokens?, cost?}`, `resets_at?`, `detail?` | replaces `result` |

`turn_end.reason`: `completed`, `interrupted`, `limit_turns`, `limit_budget`, `limit_tokens`, `limit_context` (the conversation no longer fits the model's window), `quota` (a plan's usage limit; `resets_at` when known), `auth` (the runtime's sign-in failed or ended), `refused`, `error`, `other`. Each adapter maps its runtime's ending (§5); a runtime's own limit with no value of its own (a reflection limit, a cap on denials) is `other` with the runtime's words in `detail`. The pipeline and the meter read `reason`, never a runtime's subtype (§10.1).

**Units of `tokens`** (D28), the meter's own (F30), which every adapter converts to:
- `input`: input tokens neither read from nor written to a cache (Anthropic's `input_tokens`; OpenAI's `input_tokens` minus `cached_tokens` minus `cache_write_tokens`, W35);
- `cache_read`: input tokens read from a cache; `cache_write`: input tokens written to a cache, of every duration; `cache_write_1h`: the part of `cache_write` kept for one hour. All three are disjoint from `input`; absent means 0;
- `output`: every output token, reasoning included; `reasoning`: the part of `output` spent on reasoning, for display only, never added again.

## 3.6 Adapter → core: requests, and the core's replies

`{"type":"request","id":…,"kind":…}`; the core answers `{"type":"reply","id":…,…}`. `{"type":"cancel","id":…}` withdraws a request the runtime gave up on (an abort, an ended turn): the core retires its card and replies nothing.

**`tool_call`**
```ts
{ kind: "tool_call", call_id: string, tool: string, input: object,
  hints?: object,                          // the runtime's own description; `changes: [{path, kind, diff?}]` for a call that changes several files
  channel?: "tool" | "fs/read_text_file" | "fs/write_text_file",
  phase: "pre" | "ask", can_wait: boolean, agent?: { id: string; kind?: string }, cwd?: string,
  runtime_doubt?: { path?: string; reason?: string } }
// reply
{ verdict: "allow" | "deny" | "defer", message?: string, answer?: Answer,
  action: { class: string; target: string; map: string } }   // how the core classed the call (§1.3), for the adapter's log and the kit
```
- `defer` only when `can_wait` is false and the runtime's phases include `ask` (D8); the core then expects the same call again at `phase: "ask"` and joins the two by `call_id`, tool and input digest (today's `GateMemo`). After `defer` the adapter either sends that `ask` request or makes sure the call does not run.
- An allow covers the one call (D7): where the runtime offers a wider grant with it (for the session, saved, a wider root), the adapter picks the answer for this call only.
- `message` on a denial is model text (English), as today.
- `answer` comes with `allow` only for an `ask_user` action on a runtime whose questions are `native`.
- A runtime's question that is really an approval of a call (its choices are allow, decline, cancel) reaches the core as a `tool_call`, not as a `question`.

**`app_tool`**
```ts
{ kind: "app_tool", call_id?: string, tool_id: string, input: object }
// reply
{ ok: boolean, text: string }
```
Today's `rpc`. The core answers only the ids of its app tool catalog (today's `Rpc::ALL`, extended by `ask_user` when the runtime's questions include `app_tool`).

**`question`**
```ts
{ kind: "question", source: "tool" | "elicitation", questions: QuestionView[] }  // step 5's QuestionView, with an `id` per question
// reply
{ answer: Answer } | { declined: string }       // declined: model text
type Answer = { answers: { id: string; labels: string[]; other?: string; notes?: string }[] };
```
The core shows step 5's question card, or declines where nobody may answer (unattended or tainted stages: the model text of today's `UNATTENDED_QUESTION` and `TAINTED_QUESTION`). A question's `id` is the runtime's own where it has one, else its position; answers are keyed by it, so two questions with the same text stay apart (F31). Each adapter writes the answer in its runtime's form: Claude Code's `updatedInput.answers` map keyed by question text and joined with `", "` (step 5 A1), a text block for an app tool, an ACP elicitation `accept` with content.

**`settle`** (only when `init.settle` was sent)
```ts
{ kind: "settle", message_id?: string, continued: boolean, last_text?: string,
  background: { type: string; status: string }[], context_window?: number, model?: string, effort?: Effort }
// reply
{ continue: boolean, message?: string }        // message: model text, shown to the user as a push
```
`message_id` is the id of the core's `user_message` (or `init.prompt.id`) the turn answers, as the adapter tracks it; it replaces Claude Code's `prompt_id` in step 6 (§10.2). `continued`: this stop follows a continue the core asked for (Claude Code's `stop_hook_active`).

**`batch`** and **`compacted`** (step 6 M6.6; only when the runtime's `batch_context` or `compaction_context` is `native`)
```ts
{ kind: "batch", calls: { call_id: string; class: string; path?: string; input_sha256: string; result_sha256: string; error: boolean }[] }
{ kind: "compacted", tokens_before?: number, tokens_after?: number }
// reply to either
{ context?: string }                            // model text added before the next model call
```

## 3.7 Ready, replies to commands, fatal

```ts
interface Ready {
  type: "ready";
  protocol: { major: 2; minor: number };
  runtime: { id: string; version: string; session_id?: string; raw_caps?: string[] };  // raw_caps: Claude Code's system/init capabilities (W4)
  caps: object;                                   // reported capabilities (§2.2), same shape as the entry's
  models?: { id: string; name?: string; efforts?: Effort[]; thinking_off?: boolean; fast?: boolean; context_window?: number }[];
  account?: { signed_in: boolean; kind?: "subscription" | "api_key" | "oauth" | "unknown"; label?: string };
  applied?: { controls: "ok" | "rejected" | "unchecked" };
  checks?: { id: string; state: "pass" | "warn" | "fail"; label: string | { "zh-CN": string; en: string };
             evidence?: string; fix?: string }[];   // the adapter's own doctor rows (§11.2); fix: an id of the entry's `setup`
  isolation?: { loads: string[] };                  // what this session loaded of the user's and the repository's configuration
}
// the adapter's answer to a command
{ type: "reply", id: string, ok: boolean, data?: object, error?: string }
// interrupt's data: { queued?: number, running?: { id: string; type: string }[] }; context's data: the context event's fields
{ type: "fatal", code: string, message?: string }
```
`account.label` (an email, an account name) is display only: the Agents page shows it, the audit never stores it. `applied.controls: "rejected"` ends the task before its first model request, as step 5's settings check does (`host.settings_rejected`). `checks[].label` is a catalog key (`doctor.check.<id>`) for the built-in adapters and data in both languages for others, shown through the guard (§8.1); a row with `fix` offers that `setup` method of the entry through the install sheet (§11.3). `isolation.loads` lists parts by the names of §4.2's `isolation`; the window's sentence is built from it (§8.6).

## 3.8 What v1 becomes

| v1 (F2, F3) | v2 |
|---|---|
| config line | `init` |
| the config line's `probe` and `exe` (added in MR.1, §12.2) | `init {mode: "probe"}`, `init.runtime.exe` |
| `ready` (sent right after `query()`) | `ready` after the handshake, with `caps`, `models`, `applied` (absorbs `caps`) |
| `permission_request {gate: true}` / without `gate` | `request {kind: "tool_call", phase: "pre" \| "ask"}` |
| `permission_response {allow, ask, message}` | `reply {verdict: "allow" \| "deny" \| "defer", message}` |
| `permission_cancelled` | `cancel` |
| `question_response` | `reply {answer}` to the `tool_call` (native) or to `question` |
| `rpc` / `rpc_result` | `request {kind: "app_tool"}` / `reply {ok, text}` |
| `control {op: flags}` | `command {op: set_effort \| set_fast \| set_workflows}`, one op per change |
| `control {op: model, flags}` | `command {op: set_model}`, then the ops for what the new model changes |
| `control {op: stop_subtask}` | `command {op: stop_background}` |
| `control {op: interrupt \| context}` | the same ops |
| `control_result` | `reply` to the command |
| event `tool_use` | `call` |
| event `tool_result` | `result` |
| event `result` | `turn_end` (+ `usage_total` from `usage_total` and `cost`) |
| event `subtask` / `subtasks` | `background` / `background_live` (`local_agent` → `agent`, `local_workflow` → `workflow`, `local_bash` → `command`) |
| event `fast` | `mode {name: "fast"}` |
| event `status` (retry sentence) | `retry` |
| event `usage {id}` | `usage {response_id, final}` |
| other events | same kind, same fields |
| `stop` | `stop` |
| `fatal` | `fatal` |

## 3.9 2.0 as built (MR.2)

Everything above is the contract. This is what the two sides use of it today; the rest arrives with the milestones named, without a change of protocol (a part a side does not use yet is answered as §3.2 says).

**The core** (`crates/ade-core/src/host.rs` holds the types, the reading and the limits; `lib.rs`, `taskctl.rs` act on them):
- starts the adapter the registry entry names (`adapter`, `{node} {adapters}/claude-code/main.ts` for Claude Code; `{adapters}` is `CoreConfig.adapters_dir`, `ADE_ADAPTERS` in the desktop app, `--adapters` in `ade-headless`), in the task's Job Object, with the environment cleared to `PASS_ENV`, the entry's `env_pass` and the adapter's own `env`;
- sends `init` in both modes. A task's `init` carries the system text (`prompt.rs` `system_append`, word for word what the agent host wrote before) and the app tools with their schemas (`prompt.rs` `app_tools`: memory, changes, checks, plans, a stage's inputs and its one submit tool, whose limits are `pipeline::submit_caps`). `restrictions` is empty, `settle` is absent and `auth.mode` is `gateway` until the milestones that use them (MR.4, step 6, MR.6). The probe's `init` has no app tools and an empty prompt;
- sends `user_message` with `mode: "queue"`; `command` with `set_model`, `set_effort`, `set_fast`, `set_workflows`, `stop_background`, `interrupt` and `context` (`set_thinking` and `compact` are not offered yet). A model switch that also turns fast mode off or fits the effort is one control of the window and several commands: `set_model`, then `set_fast`, then `set_effort`, each sent when the one before it was answered `ok`, under the ids `<id>`, `<id>-2`, `<id>-3`; the control is answered (and audited, `task_control_result`) once, with the last answer or the first failure;
- replies to `tool_call` with `verdict` and `message`, and `answer` for Claude Code's question tool (`AskUserQuestion`, a `native` question); `action` comes with MR.4's action vocabulary. `defer` only to a `pre` request that cannot wait. To `app_tool` with `{ok, text}`, for the ids it offers only, and not at all to a request the adapter withdrew (`cancel`). To `settle` with `{continue: false}` (the core decides nothing at a stop before step 6), to `batch` and `compacted` with `{}`, and to `question` and every other kind with `{error: {code: "request.unknown"}}` (questions as requests come with MR.4);
- reads `ready` (another major ends the task, `runtime.protocol_major`; `models` and `applied` are the session's report the dock shows and the audit records), the events of §3.5, and `reply` and `fatal`. `text_delta`, `usage_total`, `quota`, `compaction` and `plan` are read and not used yet; an unknown kind is dropped and audited once per task (`host_event_dropped`). The code of an `error` event or a `fatal` reaches the window only when the window says it in its own words (`host::WINDOW_HOST_CODES`, its catalogs' `host.*` keys); another host code reaches it as the error it shows today, the runtime's words alone;
- turns the events the window shows into today's shapes, so the window did not change: `call` is `tool_use`, `result` `tool_result`, `background` `subtask` (`agent` → `local_agent`, `workflow` → `local_workflow`, `command` → `local_bash`, any other → `other`), `background_live` `subtasks`, `mode` `fast`, `context` keeps its fields under today's names (`size` is `max`, `compact_at` `auto_compact_at`), and `turn_end` is `result`: its `subtype` from `host::WINDOW_TURN` by `reason` (`completed`, `auth`, `quota` → `success`; `interrupted`, `error` → `error_during_execution`; `limit_turns` → `error_max_turns`; `limit_budget` → `error_max_budget_usd`; a reason not listed, which the Claude Code adapter never sends, is its own name), `terminal_reason` = `detail`, `cost` = `totals.cost.amount` in USD, `background` = `background_live`. A `retry` reaches the window as `retry` with its numbers (the window draws it from the catalog with the runtime work, Appendix B `task.retry`; until then it shows no sentence for it, where the agent host wrote a hard-coded one);
- decides a pipeline stage's end by `turn_end.reason` (`pipeline::Event::TurnEnded`): `limit_*` is a limit, any other reason but `completed` and `other` the agent's failure; `other` is a failure only with `is_error`, as an unknown subtype was.

**The Claude Code adapter** (`adapters/claude-code/main.ts`; `controls.ts` maps the SDK's messages, `schema.ts` turns the core's schemas into zod; `adapters/shared/` frames lines and pairs requests):
- answers an `init` of another major with `fatal {code: "host.protocol_major"}` and a first line that is no `init` with `fatal {code: "host.bad_config"}`, and exits 1; a later line that is not JSON is an `error` event (`host.runtime_error`), and the adapter goes on;
- sends `ready` after Claude Code's initialize answer (its models, by the id each stands for) and its settings check (`applied.controls`; `rejected` is followed by `fatal {code: "host.settings_rejected"}` before the first model request), within `SETTINGS_CHECK_MS` each; `caps` is `{}` (the entry's declared capabilities are the core's, §2.2). `raw_caps` is not sent: Claude Code's `system/init` comes only with the first turn. In a probe: no prompt, `ready` with the models and `account` (`signed_in`, `kind`; the label never leaves the adapter), then exit 0;
- asks at two phases: the PreToolUse hook is `phase: "pre", can_wait: false` (`allow` gives no decision, so Claude Code's own checks still run; `defer` is the hook's `ask`; `deny` denies), canUseTool is `phase: "ask", can_wait: true` with Claude Code's `blockedPath` and `decisionReason` as `runtime_doubt`; a call Claude Code gives up on is withdrawn (`cancel`). An app tool waits for the core at most `APP_TOOL_WAIT_MS`, a slow one (`run_check`) as long as the core takes;
- runs the commands one at a time in the order they come, an `interrupt` at once; a second `interrupt` while one is under way answers with the same receipt. `set_effort`, `set_fast` and `set_workflows` are `applyFlagSettings` with ultracode as the session has it (`set_workflows` sets it first); the interrupt's `data` is `{queued, running}` (the messages this adapter sent that Claude Code still holds, the background commands still running);
- maps a result to `turn_end` (§5.1): `success` → `completed`, or with `is_error` `auth` (the last assistant message's error was `authentication_failed`), `quota` (the last retry waited for a plan's limit, `resets_at`) or `error`; `error_max_turns` → `limit_turns`; `error_max_budget_usd` → `limit_budget`; `error_during_execution` with `aborted_streaming` or `aborted_tools` → `interrupted`; any other → `error`. `detail` is Claude Code's terminal reason when it gives one, else the subtype when it is not `success`. A `usage_total` with the SDK's running totals comes right before each `turn_end`;
- answers Claude Code's question tool from the core's `answer` only (§3.6): the questions echoed with `answers` keyed by each question's text, labels and the user's own words joined with `", "`, the notes as `annotations`; an `allow` without an `answer` is a denial (`No answer was given.`).
