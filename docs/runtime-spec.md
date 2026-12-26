# Secure ADE, the runtime step: build spec for runtime independence (运行时独立)

Root: `C:\Users\Administrator\Documents\ccccc\ade`. Written 2026-12-24.

**Place in the roadmap.** This step is built after step 5 (task controls, `docs/controls-spec.md`) is accepted and before step 6 (evidence over claims, `docs/anti-laziness-spec.md`). Its milestones are MR.0 to MR.9 for the core track, with MR.10 and MR.11 below the cut line, and WR1 to WR6 for the window track (§12).

**What this step does.** Today the app has one agent runtime, Claude Code, embedded through the Claude Agent SDK, and its core speaks Claude Code's tool vocabulary. After this step:
- the app ships no agent runtime. It **detects the agents installed on the user's machine**, checks them with a **doctor**, guides an install with the user's consent when none is found, and drives the user's own installation. The first milestone does this for Claude Code on today's protocol, before any refactor (§12.2 MR.1);
- the core decides on neutral **actions** computed from any runtime's tool calls through **tool maps** that are data;
- every runtime declares what it can do as **capabilities**, and the window shows only those;
- the core talks to every runtime through one public, versioned contract, **host protocol v2**, spoken by one adapter process per task;
- runtimes are entries in a **registry** that is data. A runtime that fits the contract's model is an entry and, if needed, an adapter process, with no core change; §4.6 states that model and names what does not fit yet and what each gap would take;
- three adapters ship: **Claude Code**, **pi**, and a **generic ACP** adapter;
- a **conformance kit** holds every adapter to the contract.

The existing gate stays as it is: every tool call that reaches the core is decided by the core's policy. The owner dropped the security focus on 2026-12-23, so this spec adds no hardening of its own. Where a runtime lets calls run without asking, the spec says so plainly and the window shows it (§2.3).

**Inputs.**
- Three research reports of 2026-12-24, handed to the author (not files of the project): pi 1.11.0 as a runtime ([O:pi]), protocols beyond pi and Claude Code ([O:protocols]), and the map of the coupling to Claude Code ([O:coupling]). Facts taken from them are cited to their primary sources where the report gives one.
- Read and checked against the code for this spec:
  - `agent-host/{main.ts,controls.ts,background.ts,package.json}`;
  - `crates/ade-core/src/{lib,policy,msg}.rs` (the parts cited), `crates/ade-core/{messages.json,model-table.json}`, `pipeline.rs` (`StageKind`, `StageReq`, `LaneReq`, the model text), `runs.rs` (`RunInfo`), `manifest.rs` (`Manifest`, `default_protected`), `gateway.rs` (`model`, `MODEL_PATHS`);
  - `src/call.ts`, `src/i18n/locales/{zh-CN,en}.json`, `src-tauri/src/main.rs` (`agent_host_path`, the `node` setting);
  - `docs/{controls-spec,controls-notes,anti-laziness-spec,hardwiring-audit}.md` (the parts cited), `docs/ui/21-composer-effort-1280.png`, `docs/ui/22-task-dock-thinking-1280.png`;
  - the SDK's `package.json`, `manifest.json`, `sdk.d.ts` and `sdk-tools.d.ts` under `agent-host/node_modules/@anthropic-ai/claude-agent-sdk/` (0.3.353).
- Web pages fetched on 2026-12-24 for this spec, listed in §13.
- Two critics' reports on the first draft, of 2026-12-24, handed to the reviser (not files of the project): one on generality, which worked three more runtimes through on paper ([O:crit-gen]), one on feasibility and product ([O:crit-prod]). The final section, "Review and changes", records every finding, whether it was accepted, and why.

Nothing in the project was edited except this file. No build, test, probe or install was run for it. For the revision the reviser ran read-only commands on the dev machine (the PowerShell execution policy of each scope, the files `npm` resolves to, whether a native Claude Code, pi or pi's Node is installed) and read the code again where a critic cited it. No web request carried the owner's name, email or project, and no API key was used or looked for.

**Notation.**
- `[O:…]` and the other bracketed tags are sources, resolved in §13. `F`, `W` and `E` numbers are facts and open facts (§0.1, §0.2, §0.5); `D` numbers are decisions (§0.3); `Q` numbers are questions for the owner (§0.6).
- Code is cited by file and function. Line numbers are as of 2026-12-24 and will drift: step 5's last fixes and step 4's follow-ups still touch `lib.rs`, `pipeline.rs`, `runs.rs`, `agent-host/` and `src/` (§0.7).

**Words used throughout.**
- **runtime**: an agent program that runs the model loop and the tools (Claude Code, pi, Gemini CLI, OpenCode, Codex…). The user installs it; the app does not ship it.
- **adapter**: a process the core starts for one task. It speaks host protocol v2 to the core and drives one runtime. Ours are Node programs in `adapters/`; a third party may write one in any language.
- **registry entry**: one runtime's data: how to find it, launch it, check it, install it, what it can do and how its tools map to actions (§4).
- **action**: the neutral description of one tool call that the policy decides on (§1).
- **tool map**: the data that turns a runtime's raw tool call into an action (§1.6).
- **capability**: something a runtime can do, as declared in its entry, reported by its adapter at session start, and, for gate coverage, measured by the conformance kit (§2).
- **gateway mode**: the runtime's model requests go to the core's gateway with a per-task token; the core holds the provider key and prices every response the adapter reports (§7.3). **Own-login mode**: the runtime uses the user's own sign-in or key and talks to its vendor directly (§7).
- **pre**, **contained**, **ask**, **observe**, **off**: the levels of gate coverage of a class in a session (§2.3).
- **settle**: the moment a runtime is about to end a turn; a **settle gate** lets the core keep it working (step 6's stop decision, §3.6).
- **the doctor**: the checks the core runs on a detected runtime before a task may use it (§11.2).
- **the kit**: the conformance kit (§9).
- **plain task**, **stage task**, **`Msg`**, **model text**: as in controls-spec ("Words used throughout").

---

## 0. Decisions, and the facts they rest on

### 0.1 Facts checked in the code

| # | Fact | Where |
|---|---|---|
| F1 | **One host process per task.** `spawn_host` starts `CoreConfig.node` with `CoreConfig.agent_host` (`agent-host/main.ts`), clears the environment down to `PASS_ENV`, puts the process in a Job Object before it runs, and writes the task config as the first stdin line. The shell takes Node from `ADE_NODE` or `node` on PATH, and the host path from `ADE_AGENT_HOST` or a path compiled in from `CARGO_MANIFEST_DIR`. | lib.rs `spawn_host`, `PASS_ENV`; src-tauri/src/main.rs `agent_host_path` and the `node` field of `CoreConfig` |
| F2 | **The v1 seam.** JSON lines split at LF only, at most `HOST_LINE_MAX` (16 MiB), U+2028 and U+2029 written as escapes. Core → host: the config line, then `permission_response`, `question_response`, `user_message`, `control`, `stop`, `rpc_result`. Host → core: `ready`, `event`, `permission_request`, `permission_cancelled`, `rpc`, `caps`, `control_result`, `fatal`. | main.ts header comment; lib.rs `host_line`, `on_host_message` |
| F3 | **The event kinds the core accepts** are rebuilt field by field in `host_event`: `session`, `status`, `text`, `tool_use`, `tool_result`, `result`, `error`, `thinking`, `thinking_tokens`, `model`, `fast`, `subtask`, `subtasks`, `context`, `notice`, `usage`. Any other kind is dropped and audited once (`host_event_dropped`). | lib.rs `host_event`, `on_host_message` |
| F4 | **The gate is Claude Code's two-phase design.** The PreToolUse hook (`timeout: 120`, `onFailure: 'block'`) sends `permission_request {gate: true, cwd, agentId?, agentType?}`; the core answers allow (the hook then returns `{}`, no decision), deny, or ask (`ask: true`, no card). `canUseTool` sends the request again with `blockedPath` and `decisionReason`; there the core shows the card. `GateMemo` joins the two by `toolUseId`, tool and input digest. | main.ts `gate`, `run`; lib.rs `permission_request`, `GateMemo`, `GateSeen` |
| F5 | **The policy speaks Claude Code's tool names.** `READ_TOOLS` (`Read`, `Glob`, `Grep`, `LS`, `NotebookRead`), `WRITE_TOOLS` (`Write`, `Edit`, `MultiEdit`, `NotebookEdit`), `SHELL_TOOLS` (`Bash`, `PowerShell`), `PATH_KEYS` (`file_path`, `notebook_path`, `path`), `SAFE_TOOLS`, `AGENT_TOOLS`, `AGENT_REFUSED_KEYS` (`isolation`), `WORKFLOW_TOOL`, `SKILL_TOOL`, `WORKFLOW_SKILL`, `QUESTION_TOOL`; `decide_in` switches on these names and on `mcp__ade__*`; any other `mcp__*` name asks, any other name asks as unknown. `claude_code_flag` turns Claude Code's own doubt into an ask. | policy.rs |
| F6 | **Most of the coupling is in tests.** Lines naming a Claude Code tool: policy.rs 255 (12 in production), lib.rs 82 (8), runs.rs 21 (5), approval.rs 15 (2); pipeline.rs names `mcp__ade__*` in 9 production lines. In production the coupling sits in about 25 functions. | [O:coupling] §0, §1 (counts), checked against policy.rs and lib.rs for this spec |
| F7 | **Other Claude names in the core.** Web taint on `WebFetch`/`WebSearch` (two places), the list `Write\|Edit\|MultiEdit\|NotebookEdit` for a stage's approved paths, `foreign_path_key`, `background_refusal`, `target_of`'s keys, the subtask types `local_agent`, `local_workflow`, `local_bash`. | lib.rs `on_host_message`, `permission_request`, `foreign_path_key`, `background_refusal`, `target_of`, `SUBTASK_TYPES` |
| F8 | **Model text names Claude's MCP names.** `StageKind::submit_tool` returns `mcp__ade__submit_plan` and its siblings; the stage text says "call mcp__ade__stage_inputs", "Read it with mcp__ade__view_changes", "finish with mcp__ade__submit_change". The host refuses to start when the stage's `submitTool` is not `mcp__ade__<name>`. | pipeline.rs `submit_tool`, `REVIEW_RULE`, stage text; main.ts `stageTools` |
| F9 | **The window keys calls by Claude's names.** `describeCall` switches on `Write`, `Edit`, `MultiEdit`, `NotebookEdit`, `Bash`, `PowerShell`; its `LABEL` table holds Chinese literals keyed by Claude's input keys (`file_path`, `run_in_background`, `subagent_type`…). Each catalog has 32 `tool.*` keys named after Claude tools and the ade tools' MCP names (`tool.mcp_ade_memory_search`…). | src/call.ts; src/i18n/locales/en.json |
| F10 | **The app ships a runtime today.** `agent-host/package.json` pins `@anthropic-ai/claude-agent-sdk` 0.3.353, whose `package.json` says `claudeCodeVersion: 2.1.353` and lists one optional dependency per platform; `manifest.json` lists a `claude.exe` for `win32-x64`. | agent-host/package.json; agent-host/node_modules/@anthropic-ai/claude-agent-sdk/{package.json,manifest.json} |
| F11 | **The installer plan ships it too.** The hard-wiring audit's P0-04 (row H1) plans to put Node, the host compiled to JS, the dependencies and "the same-architecture claude.exe" in the installer, and to check that exe's SHA-256 before the first task. It found that Node refuses type stripping under a `node_modules` path (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`). | docs/hardwiring-audit.md row H1 |
| F12 | **NY4 wants the tool tables fixed in code** ("never settings or loadable data") and adds two rules: a tool is free of approval only when every input key is in a reviewed set, and "may change files" is computed in reverse (anything not classed read-only or harmless counts). | docs/hardwiring-audit.md row NY4 |
| F13 | **The meter is what the host reports.** The core prices each response's `usage` event with its model table and, at each turn end, takes the SDK's running total; the gateway reads no usage (`model` emits `NetEvent::Model` with status, bytes and time). Step 5 skipped the gateway's spend ledger; the budget is Claude Code's `maxBudgetUsd`. | taskctl.rs `response_usage`, `turn_meter`; gateway.rs `model`; docs/controls-notes.md "Skipped by the owner's direction", "Limits of what ships" 1 to 3 |
| F14 | **The gateway serves one inbound format.** Only `/v1/messages` and `/v1/messages/count_tokens` are reachable (`MODEL_PATHS`); OpenAI-format providers are reached by translating Messages to Chat upstream; during a hold the gateway refuses with `net.gw.paused`. | gateway.rs `MODEL_PATHS`, `model`; openai.rs |
| F15 | **Step 5 is built.** Its final tree's baseline: cargo ade-core 352 passed (1 ignored), ade-headless 10, secure-ade 7; `npm test` 249/249; e2e fake-model 10, openai 14, memory 15, plan 19, escapes 17, pipeline 38, controls 48; the layout gate 438 states with no findings; the crawl about 1,512 states; `ui-keys` 30/30. The tool catalog hardening (`ToolClass`) was skipped. | docs/controls-notes.md "The baseline of the final tree", "Skipped by the owner's direction" |
| F16 | **Step 6 hangs on Claude Code's hooks.** Its protocol is `stop_check`/`stop_response`/`stop_cancelled` from the Stop hook, `batch_check` from PostToolBatch, `session_context` from SessionStart `compact`; its rules file names `edit_tools` (`Write`, `Edit`, `MultiEdit`, `NotebookEdit`), `shell_tools`, `loop_exclude`, `defer_background` (`subagent`, `workflow`) and `stop_pushes_ceiling` (1 to 7 "because Claude Code ends a turn after 8 continuations"). | docs/anti-laziness-spec.md §2.1, §3.1, §4.4 |
| F17 | **The window ignores event kinds it does not know** (step 5's M5.0). | docs/controls-notes.md M5.0; docs/controls-spec.md F17 |
| F18 | **Text.** Core sentences are codes with arguments (`msg!`, registry `crates/ade-core/messages.json`); the agent process's own codes are `msg::HOST_CODES`; the window's catalogs are `src/i18n/locales/{zh-CN,en}.json`, flat dotted keys with plural and select. | msg.rs; messages.json; src/i18n/ |
| F19 | **No runtime field anywhere.** `NewTask`, `Manifest`, `Role`, `StageReq {kind, role, provider, model, web}` and `LaneReq {provider, model}` name a provider and a model, never a runtime. A best-of-2 run already gives each lane its own provider and model. | lib.rs `NewTask`; manifest.rs `Manifest`; pipeline.rs `StageReq`, `LaneReq` |
| F20 | **Protected paths name Claude's files only**: `.claude/**`, `.mcp.json`, `.vscode/**` among the defaults. | manifest.rs `default_protected` |
| F21 | **The host builds the model's system text.** `systemAppend` in main.ts assembles the app's sentences, the role prompt, the checks, the stage block, the work item, the plan and memory. | main.ts `systemAppend` |
| F22 | **Claude-specific words in the host's own events.** `api_retry` becomes a hard-coded Chinese `status` sentence; `fast_mode_state` becomes a `fast` event; a result carries `subtype` and `terminal_reason`. | main.ts `translate` |
| F23 | **The window's step rows and cards come from `tool_use` events and `permission` UiEvents** that carry `tool` and `input`, and from `permission_resolved` that carries `tool` and `target`. | lib.rs `UiEvent`, `permission_request`; src/state.ts |
| F24 | **Two names the first draft wanted are taken.** `src/agents.tsx` exists (project glyphs, role icons, memory kinds) and ten views import `'../agents'`; with `moduleResolution: "Bundler"` a new `src/agents.ts` would be found for those imports before it ([vite] lists `.ts` before `.tsx`). `TaskInfo.caps` is already the model's `ModelCaps`. | src/agents.tsx; src/views/Home.tsx (import line) and nine more views; tsconfig.json; lib.rs `TaskInfo`; src/api.ts `TaskInfo` |
| F25 | **What counts as a file change, and how keys are read, today.** `may_change_files` is true for the write and shell tools only; any other tool, known or not, leaves a check's proof standing. Every path key a file tool carries is checked as a path ("Every one that is given is checked"); a write tool with a second path key is refused (`foreign_path_key`). `run_in_background` is read loosely: Claude Code takes the text "true" as true, so a value that does not plainly say false counts as asking for the background. | policy.rs `may_change_files`, `PATH_KEYS`; lib.rs `foreign_path_key`, `background_flag` |
| F26 | **A stage's cost is Claude Code's own session total.** The host's `result.cost` is `total_cost_usd`; `Event::TurnEnded.cost` carries it to the run, whose `record_cost` keeps the largest figure seen and sums `Run.spent_usd`. A runtime that reports no total adds nothing. | main.ts `translate` (`result`); lib.rs `on_host_message` (`result`); pipeline.rs `record_cost` |
| F27 | **Stored records name Claude Code's tools and fields.** Runs store `AutoDenied {tool, target, reason, by}`, which `Run.tsx` labels by tool name; the audit's `tool_decision` has `claude_code`, `session` has `claude_code_version`, `turn_result` has `subtype`. | pipeline.rs `AutoDenied`; src/views/Run.tsx (`toolMeta(d.tool)`); lib.rs (`tool_decision`, `session`, `turn_result` lines) |
| F28 | **Defaults that restrict.** A task's web is on only when its role and its request both allow it, and `allow_web` defaults to false. The planner, reviewer and researcher roles are read-only with shell `Deny`; under `Deny` the listed commands still run (`auto_command` is tried first), and the reviewer's prompt relies on `git status` and `git diff --stat`. The implementer and tester have web off. | lib.rs `NewTask.allow_web`, the manifest `create_task` builds; roles.rs `builtin`; policy.rs (the shell rule) |
| F29 | **Text that names the app's tools by bare id.** Two shell denials tell the model to use `run_check` and `view_changes`; the built-in role prompts name `run_check`, `memory_propose`, `plan_propose` and `view_changes`. | policy.rs (the shell rule's denial texts); roles.rs `builtin` |
| F30 | **The meter's token counts follow Anthropic's convention.** `Usage {input, output, cache_read, cache_write, cache_write_1h}` prices `input`, `cache_read` and the cache writes separately and adds them; `cache_write` includes the one-hour writes. | controls.rs `Usage`, `Usage::cost` |
| F31 | **The question card is AskUserQuestion's shape**: 1 to 4 questions of 2 to 4 options; answers are keyed by question text and joined with `", "` (`ANSWER_JOIN`). | controls.rs `QUESTIONS_MIN` to `ANSWER_JOIN`, `QuestionView`, `build_answers` |
| F32 | **A session's tool list differs from the SDK's list.** The project's probe of 2.1.353 found 25 tools in `system/init`, among them `Task` (not `Agent`) and none of `LS`, `NotebookRead`, `MultiEdit`, `BashOutput`, `KillShell`. The SDK's `BUILTIN_TOOL_NAMES` lists `Agent`, not `Task`, and says "The list is not complete". Policy and lib.rs tests still loop over the old names. | docs/policy-coverage-probe.md ("这个会话里模型能用什么"); sdk.d.ts `BUILTIN_TOOL_NAMES` (:238-247); policy.rs and lib.rs tests ([O:crit-prod] C1 lists the sites) |
| F33 | **The app sends no images**: no image attachment in the host or the window; only the OpenAI translation handles image blocks. | agent-host/main.ts; src/; openai.rs |
| F34 | **Step 5 left out, by the owner's direction,** the gateway's `UsageTap` and spend ledger, the policy's tool-catalog hardening (`ToolClass`, the denial of unknown names), the hook-failure and "evil host" probes and the "dishonest host" properties. Slash commands and `@path` in a user's message are not neutralized (its D6 is unbuilt). | docs/controls-notes.md "Skipped by the owner's direction" (both lists), "Limits of what ships" 4 |
| F35 | **The window has no opener.** "No fs, shell, http or opener plugins are installed"; the core reveals folders itself (`reveal_worktree`, `reveal_run`). The bundle is off (`bundle.active: false`), and the host's path is compiled in from `CARGO_MANIFEST_DIR` unless `ADE_AGENT_HOST` is set. | src-tauri/capabilities/default.json; src-tauri/src/main.rs `reveal_worktree`, `reveal_run`, `agent_host_path`; src-tauri/tauri.conf.json; ade-headless.rs |
| F36 | **Six probes and one test load the SDK from `agent-host/node_modules`.** | tests/probe-{controls-a,controls-b,controls-usage,gate-escapes,permission-path,sdk-behavior}.mjs; tests/host-framing.test.mjs |
| F37 | **The host already switches tools off**: `disallowedTools` drops the web tools when web is off and `Workflow` when ultracode is off. | agent-host/controls.ts `disallowedTools` |
| F38 | **More catalog sentences name Claude Code or claim the gateway enforces**: `task.meter.tip.limit`, `task.meter.tip.sdk`, `providers.wire.price.hint`, and `home.preview.spend_usd` and `home.preview.spend_tokens` ("metered and enforced by the local gateway", which the skipped ledger does not do, F34). | src/i18n/locales/en.json, zh-CN.json |

### 0.2 Facts about the runtimes

| # | Fact | Source |
|---|---|---|
| W1 | **The Agent SDK runs a Claude Code binary.** It is "a library that runs the Claude Code binary". `pathToClaudeCodeExecutable`: "Path to the Claude Code executable. Uses the built-in executable if not specified." | [cc-sdk-overview]; sdk.d.ts `Options.pathToClaudeCodeExecutable` (:2236-2239) |
| W2 | **The SDK names the Claude Code versions its options need.** `verbatimPrompts` 2.1.248 ("older CLIs ignore the field"); `mcpServersDelivery: 'initialize'`, the default, 2.1.326 ("An older one started through `pathToClaudeCodeExecutable` … fails at startup"); `pluginDelivery: 'initialize'` 2.1.261; `settingsDelivery: 'initialize'` 2.1.327. Leaving `settingsDelivery` unset with `pathToClaudeCodeExecutable` and inline settings prints one `DeprecationWarning` per process. | sdk.d.ts `verbatimPrompts` (:2117), `mcpServersDelivery` (:2189-2217), `pluginDelivery` (:2296-2309), `settingsDelivery` (:2555-2582) |
| W3 | **Another client already drives the user's Claude Code this way.** claude-agent-acp: install with `npm install --omit=optional` to skip the SDK's Claude Code download, set `CLAUDE_CODE_EXECUTABLE`; "A CLI named with `CLAUDE_CODE_EXECUTABLE` must be Claude Code 2.1.327 or newer." Its release archives contain the `claude` CLI. | [cca] |
| W4 | **Claude Code supports feature detection.** `system/init` carries an optional `capabilities` array "naming the protocol behaviors this Claude Code version implements, such as `interrupt_receipt_v1`"; "Check it to feature-detect instead of comparing version strings." Cost figures are "client-side estimates". | [cc-headless] |
| W5 | **Installing Claude Code on Windows.** PowerShell `irm https://claude.ai/install.ps1 \| iex`; WinGet `winget install Anthropic.ClaudeCode` ("do not auto-update"); npm `npm install -g @anthropic-ai/claude-code@latest` (Node 18+, "installs the same native binary", "does not itself invoke Node"). A version: `& ([scriptblock]::Create((irm https://claude.ai/install.ps1))) 2.1.89`. The native binary is `%USERPROFILE%\.local\bin\claude.exe`, versions under `%USERPROFILE%\.local\share\claude`. `claude --version` prints `2.1.211 (Claude Code)`; `claude doctor` prints read-only diagnostics. Native installs update in the background; `DISABLE_AUTOUPDATER` stops the background check, `DISABLE_UPDATES` every update path. Windows binaries are signed "Anthropic, PBC". | [cc-setup] |
| W6 | **Claude Code's sign-in.** Credentials live in `%USERPROFILE%\.claude\.credentials.json`; `CLAUDE_CONFIG_DIR` moves them. Precedence: cloud-provider variables, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `apiKeyHelper`, `CLAUDE_CODE_OAUTH_TOKEN`, profiles, then the subscription login from `/login`. `claude auth status --text` shows when a login ends (2.1.318 or later). | [cc-auth] |
| W7 | **A gateway and a subscription.** With only `ANTHROPIC_BASE_URL` set, "a saved claude.ai login remains the active credential"; a gateway that passes this traffic on "must forward `Authorization` and the OAuth capability in `anthropic-beta`". A managed `allowedProviders` setting (2.1.285 or later) can refuse custom endpoints. | [cc-gw]; [cc-auth] |
| W8 | **Anthropic's terms for SDK products.** "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK." Branding: "Claude Agent" preferred for dropdown menus, "Claude" within a menu labelled "Agents"; not permitted: "Claude Code" or "Claude Code Agent". Use is governed by Anthropic's Commercial Terms. | [cc-sdk-overview] |
| W9 | **pi's RPC mode.** `pi --mode rpc`; LF-delimited JSONL ("Don't use a generic line reader"); commands `prompt`, `steer`, `follow_up`, `abort`, `clear_queue`, `get_state`, `set_model`, `set_thinking_level`, `get_available_models`, `get_available_thinking_levels`, `compact`, `get_session_stats` and more; events include `agent_end`, `agent_settled`, `message_update`, `compaction_start`/`compaction_end`, `extension_ui_request`; closing stdin shuts down in order; no statement on protocol stability. | [pi-rpc] |
| W10 | **pi's CLI flags** used here: `-e`/`--extension`, `-ne`/`--no-extensions` ("Explicit `-e` paths still load"), `-na`/`--no-approve`, `-nc`/`--no-context-files`, `-ns`/`--no-skills`, `--no-mcp`, `-np`/`--no-prompt-templates`, `--agent-dir`, `--session-dir`, `--session-id`, `--no-session`, `--provider`, `--model`, `--models`, `--thinking` (`off`…`max`), `-t`/`--tools`, `--append-system-prompt`, `--offline`. `pi auth check` prints `ready`, `not_ready` or `invalid` and exits 0, 1 or 2; `--credentials` prints the credential. | [pi-cli] |
| W11 | **pi's `tool_call` event** fires after `tool_execution_start` and before the tool runs; `{ block: true, reason, terminate }` blocks; "Mutations to `event.input` affect the actual tool execution"; nested calls carry `parentToolCallId`. Handlers are awaited, a handler that throws blocks the call, and `-e` extensions load first. | [pi-ext]; [O:pi] §3 (read from the published code) |
| W12 | **pi's `agent_before_settle`** returns `entries` and/or `continue`; on abort "valid returned entries are still committed, but requested continuation is suppressed"; an unconditional `continue: true` "can create an endless loop". | [pi-ext] |
| W13 | **pi's dialogs over RPC.** `select`, `confirm`, `input`, `editor` become `extension_ui_request` and wait for `extension_ui_response` (`value`, `confirmed` or `cancelled: true`); a cancelled dialog gives the extension `undefined` (or `false`); a dialog with `timeout` resolves to its default. | [pi-rpc-ui] |
| W14 | **pi's compatibility.** The RPC typings are byte-identical from 0.99.0 to 1.11.0; since 1.0.0 the events differ only by `agent_settled.aborted` (1.1.0); the TypeScript and extension API broke in 1.6.0, 1.8.0 and 1.10.0; suggested range `>=1.1.0 <2`. | [O:pi] §14, §16.5 (diffs of the published typings) |
| W15 | **Installing and finding pi on Windows.** `powershell -c "irm https://pi.dev/install.ps1 \| iex"` or `npm install -g --ignore-scripts @earendil-works/pi-coding-agent`; the installer is interactive (offers Node and Git Bash) and changes the user PATH. The managed install keeps `current-version` and `releases\<v>\node_modules\@earendil-works\pi-coding-agent` under `%USERPROFILE%\.pi\agent\install` (or `%PI_CODING_AGENT_DIR%\install`), launchers in `%USERPROFILE%\.pi\agent\bin`. `dist/bundle/rpc-entry.js` is the package's `./rpc-entry` export and runs `--mode rpc`. pi needs Node 22.19 or newer. | [O:pi] §2, §16.1, §16.2, §16.7; [pi-ps1]; [pi-pkg] |
| W16 | **pi's model plumbing.** `pi.registerProvider(name, {baseUrl, apiKey, api, headers, models})` takes effect at once; `api` includes `anthropic-messages` and `openai-completions`. `pi.registerTool` takes JSON Schema `parameters` and `execute(toolCallId, params, signal, onUpdate, ctx)`. Per-message usage with cost arrives on `message_end`; `totalFromProvider` says whether the cost is the provider's bill or a catalog estimate. | [pi-ext]; [O:pi] §8, §10, §12 |
| W17 | **ACP's permission is optional for the agent.** The agent "MAY request permission from the user before executing a tool call"; option kinds `allow_once`, `allow_always`, `reject_once`, `reject_always`; a tool call's `name` is "opaque, informational metadata" that does not "grant authorization"; on cancel the client answers pending requests `cancelled`. Kinds: `read`, `edit`, `delete`, `move`, `search`, `execute`, `think`, `fetch`, `switch_mode`, `other`. | [acp-tools] |
| W18 | **ACP v1 lets the client serve files and terminals**; using them is the agent's choice. ACP v2 (Preview since 2026-11-20) removes `fs/*` and `terminal/*`. | [O:protocols] §1, §2 ([acp-fs], [acp-term], [acp-v2]) |
| W19 | **ACP's session config options** carry categories `mode`, `model`, `model_config`, `speed`, `thought_level`; `session/set_model` was removed in favour of them. `usage_update {used, size, cost}` is stable; per-call `token_usage` is a draft. `elicitation/create` (form mode) is stable. `session/new` takes `mcpServers` (stdio for every agent). | [O:protocols] §1 ([acp-config], [acp-turn], [acp-elicit], [acp-session]) |
| W20 | **The ACP registry** lists 46 agents with `npx`, `uvx` or `binary` distributions and no protocol-version or authentication fields. | [acp-reg] |
| W21 | **OpenCode over ACP.** `opencode acp`, ACP version 1; permission requests ("Allow once", "Always allow", "Reject"); config options `model`, `effort`, `mode`; MCP servers over stdio and HTTP; usage reporting through the draft token-usage RFD; sign-in with `opencode auth login`, terminal auth `opencode acp --login`. | [oc-acp] |
| W22 | **OpenCode's permissions and providers.** Rules `{action, resource, effect}` with `allow`, `ask`, `deny`, last match wins, no match asks; the default allows everything but `.env` reads. A provider's endpoint is `providers.<id>.settings.baseURL`, also on the built-in `anthropic`. On Windows: npm `@opencode/cli` (a postinstall picks the native binary) or a zip; "Windows package managers are not supported." | [oc-perm]; [oc-prov]; [oc-docs] |
| W23 | **Gemini CLI.** `gemini --acp`; file reads and writes go through the client; `unstable_setSessionModel`; install `npm install -g @google/gemini-cli`, Node 20 or newer, **Windows 11 24H2 or newer**; replaced by Antigravity CLI for unpaid and Google One users on 2026-06-18. `GOOGLE_GEMINI_BASE_URL` with an API key redirects it, per gateway vendors' pages, not Gemini's own. | [gem-acp]; [gem-install]; [gem-baseurl] |
| W24 | **codex-acp.** `npx -y @agentclientprotocol/codex-acp`; by default it uses a Codex copy it bundles; `npm install --omit=optional` plus `CODEX_PATH` uses the user's Codex (at least `minimumCodexVersion`); auth by ChatGPT login, `CODEX_API_KEY`/`OPENAI_API_KEY`, or a gateway the client opts into; `INITIAL_AGENT_MODE` (`read-only`, `workspace-write`, …); `CODEX_CONFIG` merges JSON into the session config; `MODEL_PROVIDER`. | [codex-acp] |
| W25 | **Node cannot run a `.cmd` directly.** `.bat` and `.cmd` files "cannot be launched using `execFile()`"; spawning with `shell` is "not recommended" (DEP0190). | [node-cp] |
| W26 | **Orca, the benchmark,** "Works with any CLI agent" (about 35 listed), runs them as terminal programs or in a chat UI, uses the user's own subscriptions, fans one prompt across agents in separate worktrees, and shows Claude and Codex usage and rate-limit resets. | [orca] |
| W27 | **PowerShell's default on a Windows client is `Restricted`**, which "Permits individual commands, but doesn't allow scripts"; with every scope `Undefined` that is the effective policy. On the dev machine every scope is `Undefined` except the process scope of the tool that asked, and `npm` resolves to `npm.ps1` before `npm.cmd`, so `npm` in a fresh PowerShell fails. `irm … \| iex` runs downloaded text as commands, not a script file, so the policy does not stop it (inference from [ps-ep]). | [ps-ep]; [local] |
| W28 | **pi's installer.** It installs Node from `latest-v22.x` into `%LOCALAPPDATA%\pi-node\current`; asks with `Read-Host` and its menu with `[Console]::ReadKey`; without a terminal it continues without confirmation and skips the Node install ("No terminal detected; install Node.js 22.19.0 or newer and npm, then run this installer again."); fails with `exit 1` or the failing tool's code. It writes `shellPath` into `%USERPROFILE%\.pi\agent\settings.json`, and the launchers `pi-launcher.js`, `pi`, `pi.cmd` and `pi.ps1` into `%USERPROFILE%\.pi\agent\bin`; `pi.cmd` and `pi.ps1` run `%LOCALAPPDATA%\pi-node\current\node.exe` when it exists, else `node` from PATH. The managed install root honours `PI_CODING_AGENT_DIR`; the `shellPath` file does not. | [pi-ps1] |
| W29 | **pi's tools and shell on Windows.** Default tools are `read`, `bash`, `edit` and `write`; also built in are `grep`, `find`, `ls` and, on native Windows, `powershell`; `-t` "Replaces the default selection with a comma-separated allowlist of built-in, extension, or custom tools". There is no web tool. pi takes bash from `shellPath` in `~/.pi/agent/settings.json` first, then Git Bash at its standard places and beside a `git.exe` on PATH, then any `bash.exe` on PATH, and otherwise "reports the locations it checked". `--agent-dir` replaces `~/.pi/agent` as the folder of settings, auth, models and sessions. `pi auth login <provider>` signs in to one provider and "requires an interactive terminal". | [pi-cli]; [pi-win] |
| W30 | **pi's RPC `prompt`** runs an extension command (`/name`) at once and expands skill commands and prompt templates (`disposition: "handled"` when one consumed the prompt); what it does with a leading `!` is not documented. Auto-retry covers "transient errors (overloaded, rate limit, 5xx)". | [pi-rpc-cmd] |
| W31 | **Claude Code's npm package** has `bin: {claude: "bin/claude.exe"}`. On Windows that file is "the same shell-script placeholder" until the postinstall step replaces it; "npm 12 and later skip install scripts by default"; the fixes are `--allow-scripts=@anthropic-ai/claude-code` or the native installer. | [npm-cc]; [cc-trouble] |
| W32 | **Claude Code's channels and updates.** npm dist-tags on 2026-12-24: `stable` 2.1.352, `latest` 2.1.357. Native installs auto-update on `latest` by default; `stable` is "typically about one week old", and choosing it can move a native install down to an older version. WinGet installs do not auto-update (`winget upgrade Anthropic.ClaudeCode`); there `claude update` reports "Claude is up to date!", and "On WinGet the upgrade may fail while Claude Code is running because Windows locks the executable." Managed `requiredMinimumVersion` and `requiredMaximumVersion` make it refuse to start outside a range. | [npm-cc-tags]; [cc-setup] |
| W33 | **Claude Code behind a gateway still calls `api.anthropic.com`** for the fast-mode availability check and the WebFetch domain safety check; where that host is blocked, fast mode "can report a connectivity error". Managed `allowedProviders` (2.1.285 or later): "A session set up for any other provider is refused at startup"; a gateway needs the value `"customEndpoint"`. | [cc-gwp]; [cc-auth] |
| W34 | **Claude Code reports plan limits and failure kinds.** `rate_limit_event` carries `status`, `resetsAt`, `rateLimitType` and `utilization` "for claude.ai subscription users"; `api_retry` carries `usage_limit {rate_limit_type, resets_at}` "only while the retry waits for the account's usage limit to reset"; an assistant message's `error` takes values such as `authentication_failed`, `rate_limit`, `billing_error` and `max_output_tokens`. | sdk.d.ts `SDKRateLimitEvent`, `SDKRateLimitInfo`, `SDKAPIRetryMessage`, `SDKAssistantMessageError` |
| W35 | **Two conventions for token counts.** Anthropic's `input_tokens` are those "not read from or used to create a cache"; total input = cache reads + cache writes + `input_tokens`. OpenAI's `input_tokens` include `cached_tokens` and `cache_write_tokens` (ordinary input = `inputTokens - cachedTokens - cacheWriteTokens`), and reasoning tokens are "billed as output tokens" inside `output_tokens`. Codex's own example: `input_tokens` 24763 with `cached_input_tokens` 24448. | [ant-cache]; [oai-cache]; [oai-reasoning]; [cx-exec] |
| W36 | **OpenCode on npm**: `@opencode/cli` 2.6.7 and `opencode-ai` 1.19.6 both have the bin `opencode` → `bin/opencode.exe`, put in place by a postinstall. | [npm-oc]; [npm-oc-ai] |
| W37 | **Codex outside ACP** (for §4.6). Its app-server's command approvals offer `acceptForSession` and an exec-policy amendment besides `accept`; a `fileChange` item lists several `{path, kind, diff}`; a permissions request can be granted for the `session`. Its hooks cover shell, `apply_patch` and MCP tools but not hosted tools such as `WebSearch`; a hook's "ask" is "parsed but not supported yet" and the call continues; new hooks are skipped until trusted. | [cx-app]; [cx-hooks] |
| W38 | **Aider** (for §4.6). The model returns edits as text: whole files, search/replace blocks or a unified diff. `/run` (alias `!`), `/git` and `/web` are commands in a user's message. | [ai-fmt]; [ai-cmd] |

### 0.3 Decisions

| # | Decision | Rests on |
|---|---|---|
| D1 | **One seam.** The core talks to one adapter process per task, over host protocol v2, and nothing else. It never links a runtime's SDK and never speaks ACP itself. A runtime that speaks v2 natively is its own adapter. | F1, F2; the owner's "no core change" |
| D2 | **v2 is a public contract**, versioned major.minor, with tolerant readers (unknown fields and event kinds are ignored, unknown request kinds and command ops are answered with an error). It lives in `docs/host-protocol-v2.md` with a JSON Schema. v1 is retired in MR.2, not kept beside v2: our own host is its only speaker. | F2 |
| D3 | **The policy decides on actions.** Sixteen classes (§1.1), computed by the core from the raw call through the runtime's tool map. Every action carries the runtime, the raw tool name, the raw input and the map's id and hash, for the card and the audit. An unknown tool is `other` and asks (or is refused where nobody may answer); a known tool with an input key its map does not list, or a facet of the wrong type, is never allowed without asking. | F5, F12; the owner's item 1 |
| D4 | **Tool maps and the registry are data.** The built-in ones are compiled into the core, reviewed and tested by the kit; users and integrators add theirs in `<data_dir>/runtimes/`. The audit records which map decided each call. This replaces NY4's "never loadable data" for the maps; NY4's two rules stay (D3; `may_change_files` by class, with `other` counting as a change). | F12; the owner's "二开" |
| D5 | **Capabilities are declared, reported and measured.** The entry declares; the adapter's `ready` reports for the session and can only narrow; the kit measures gate coverage. The window shows only the effective set, and ignores capability fields it does not know. An adapter may add doctor rows of its own (`ready.checks`, §3.7). | F17; the owner's item 2 |
| D6 | **Gate coverage is a capability per class and per session:** `pre` (every call of the class reaches the core before it runs), `contained` (the runtime's own enforcement, which the adapter set up at launch, blocks every call), `ask` (only the calls the runtime chooses to ask about), `observe` (none: the core sees them as they run), `off` (the class cannot occur: the runtime has no tool for it in this session). Claude Code and pi are `pre` for every class they have. The core asks the adapter to switch off the classes a task allows no call of (§2.3). A restriction (a read-only role, shell off, web off) needs `pre`, `contained` or `off` for its classes, or the task does not start, except web off on a plain task, which runs with a badge where it cannot be met (Q10); a pipeline stage needs `pre` or `off` for every class. Calls that ran without asking are recorded and count as file changes when their class can change files; one in a class the session claims at `pre` or `off` is a coverage violation, recorded and shown. | W17, W18; F5, F28, F37 |
| D7 | **An answer never widens the runtime's own refusals.** Claude Code: allow is `{}` (no decision) at the hook and `allow` at `canUseTool`, as today. ACP: only `allow_once` and `reject_once`, never an "always" option, so the agent asks again next time. pi: allow is "not blocked". **Nor does an adapter accept a widening a runtime offers with a call** (a session-wide or saved allow, a wider root, a policy amendment): it answers for the one call, or declines where the runtime offers nothing that narrow. | F4; W17; W37 |
| D8 | **The two-phase gate is generalized.** A tool-call request says its `phase` (`pre` or `ask`) and whether the runtime can wait for a person (`can_wait`). The core answers `allow`, `deny` or `defer`; `defer` is today's `ask: true` and is allowed only when the runtime has an `ask` phase and this request cannot wait. After `defer` the runtime must ask about that call again at `phase: "ask"` or not run it; an adapter that cannot promise this declares no `ask` phase. The core shows a card only where the runtime can wait. | F4 |
| D9 | **The turn-end gate is a capability.** `native` on Claude Code (Stop hook) and pi (`agent_before_settle`); `none` elsewhere, where the core runs its check after the turn ends and sends a follow-up message. The core's push cap bounds both; a runtime's own cap is data. | F16; W12 |
| D10 | **Use the user's own agents; ship none.** The core detects installed runtimes, checks them with a doctor, and guides an install when none is ready, showing the official command and running it only after the user's click. The app ships Node, its adapters, client libraries and data, never `claude.exe` or any other runtime. | the owner's 2026-12-24 decision; F10, F11 |
| D11 | **Claude Code adapter:** today's host behind v2. It keeps the Agent SDK (pinned), installed with `--omit=optional`, and passes the user's `claude.exe` as `pathToClaudeCodeExecutable`, with `settingsDelivery: 'initialize'` and `persistSession: false`. Supported range: from the highest minimum version among the SDK options the adapter uses (an inventory in MR.1 from the SDK's typings; 2.1.327 by W2 until it is done) to below 3.0.0. Tested on 2.1.353 and on the version of npm's `stable` tag (2.1.352 on 2026-12-24, W32). A version newer than the newest tested runs after the doctor's handshake probe passes; the Agents page notes it, nothing else does (D30). Driving `claude -p --input-format stream-json` directly is rejected: the SDK's control requests are not a documented CLI contract. | W1, W2, W3, W4, W32 |
| D12 | **pi adapter:** the user's pi in RPC mode, on the Node pi's own launchers use (W28), with the app's bridge extension (`-ne -e <bridge>` plus isolation flags) and an explicit tool list (W29). Gate and settle go through RPC's own dialog channel; the ade tools are registered by the bridge; gateway mode registers a provider; own login is built with the adapter, not after it. Range `>=1.1.0 <2.0.0`, tested 1.11.x. pi's SDK is not used in production: it would load the user's install into our process and tie us to an API that breaks in minor releases. | W9 to W16, W28, W29 |
| D13 | **Generic ACP adapter:** an ACP v1 client (`@agentclientprotocol/sdk`) that serves `fs` to agents that use it (not `terminal`: Windows command shims need a shell, W25, and ACP v2 drops it, W18), supplies the ade tools through a stdio MCP relay, maps config options by data, and pins the mode that asks the most. **Tested in CI:** OpenCode (MR.8), if E10 shows the kit's fake model can reach it; otherwise OpenCode ships untested. **Below the cut line:** Gemini CLI (build server only, W23) and Codex through codex-acp, once the kit's fake model speaks their formats. Every other agent of the ACP registry is listed as untested. | W17 to W25 |
| D14 | **Gateway mode wherever the runtime accepts a base URL in a format the gateway serves** (Claude Code, pi, OpenCode after MR.0). Every runtime's meter is the adapter's per-response usage, in the units §3.5 fixes, priced by the core; the gateway reads no usage (Q9). Own-login mode is for runtimes or choices that bypass the gateway; its meter is what the agent reports, labelled so, and on a subscription it shows tokens and plan windows instead of dollars (§7.3). | F13, F14, F34; W7, W16, W22, W34 |
| D15 | **Claude Code's own-login mode is not offered** until the owner decides (Q1), because of Anthropic's note (W8). It is one data change in the registry entry. pi and ACP agents offer it. | W8 |
| D16 | **Limits the runtime does not enforce are the core's.** Turns and spend are counted by the core from per-response usage; it ends the task after the response that crosses a limit. A pipeline stage's cost is the core's figure too, never a runtime's own total (F26). Claude Code's `maxTurns` and `maxBudgetUsd` stay as a second line. | F13, F26 |
| D17 | **The core renders the model's system text and stage text** for every runtime (`main.ts` `systemAppend` moves to the core). App tools are named in model text by the runtime's own naming pattern, which is data; that includes the policy's denials and the built-in role prompts (F29). | F8, F21, F29 |
| D18 | **The window:** a runtime picker per task, role, project, pipeline stage and lane. The core resolves the runtime, its auth mode, the provider and the model as one choice, task > lane or stage > role > project > app default; it falls back to the first ready runtime only when no level names one, and a named runtime that is not ready refuses with its reason. Controls gated by capability; action cards with the raw call folded; an Agents page; a first-run card that offers Claude Code and pi. | the owner's item 8 and the 2026-12-24 request |
| D19 | **Text.** Every new sentence is a catalog key in zh-CN and en, or a core code with arguments. Runtime names are data. No vendor logos: each runtime has a monogram. | F18; the owner's no-hard-coding rule |
| D20 | **Branding.** The Claude Code runtime is labelled "Claude Agent" in menus and pickers: the name the guidelines prefer for dropdown menus, and one that model names starting with "Claude" cannot be mistaken for (W8). The install card names the program the user installs (Q4). Both are catalog values. | W8 |
| D21 | **Install consent.** The window shows the exact official command, where it comes from and what it changes; the core runs it only after the click, in a visible console window whose PATH is read from the registry; npm and launcher commands run through `cmd.exe` (W27); the console records the method's exit code and waits for a key before it closes. Afterwards detection reads the user PATH from the registry, because the app's own PATH is stale. | W5, W15, W27, W28 |
| D22 | **The kit decides `tested`.** A scripted fake model, a mini-core that classes calls through the core itself (`ade-headless classify`), and scenarios as data hold every adapter to the contract; a registry entry's `tested` list changes only from a kit report. | the owner's item 9 |
| D23 | **Isolation is per runtime and per auth mode, and is data.** The entry names which parts of the user's and the repository's agent configuration may load in each mode (sign-in, settings, hooks, MCP servers, extensions, skills, context files and the like); the adapter reports what the session loads (`ready.isolation`), and the window's sentence is built from that report. Today's `settingSources: []` is Claude Code's gateway-mode profile. Every task protects the union of all known runtimes' configuration files. | F20 |
| D24 | **Build order:** the user's own Claude Code first, on today's protocol (registry, detection, doctor, guided install, `pathToClaudeCodeExecutable`); then transport (v2), a pi spike over it, vocabulary (actions) with the kit, capabilities, runtime choice with auth modes and the meter, then pi and ACP one after the other. A window milestone lands before the core sends anything new to it (WR1 with MR.1, WR2 before MR.4), as in step 5. | step 5's D19; the owner's 2026-12-24 request |
| D25 | **The doctor spends nothing and starts nothing unasked.** Detection runs at app start (file checks and version reads only). The probe runs when a status is unknown and the Agents page or a picker shows it, on 「重新检查」 and after an install, one runtime at a time; a task's own `ready` refreshes the status. The probe gets a gateway token that no provider accepts, so a model request fails the check; in own-login mode that check is `skip`. | D10; the machine's memory limits |
| D26 | **The promise, stated exactly.** A runtime whose calls, file changes, gate, model format and process fit 2.0's model (§4.6) is an entry and, if needed, an adapter. What does not fit needs a v2 minor (additive) or a core change (a new class, facet form or gateway format); §4.6 names each. The class set stays closed. | [O:crit-gen] §0 |
| D27 | **Stored data keeps its meaning.** Run records without a runtime are Claude Code's; roles and projects without one inherit; the audit marks its new shape; old auto-denials are classed through the Claude Code map when read (§10.3). | F27 |
| D28 | **Token counts have one meaning in v2**, Anthropic's (the meter's, F30): `input` excludes cache reads and writes, and `reasoning` is part of `output`. Adapters normalize; the kit checks both conventions. | F30; W35 |
| D29 | **Every message the core composes for an agent starts with a line the core writes** (stage prompts, pushes, handoffs), so no model-written text begins a message a runtime could read as a command. The user's own text stays as step 5 left it (F34). | W30, W38; F34 |
| D30 | **"Newer than tested" is a quiet state.** It runs after the probe, is noted on the Agents page only, and is watched while it runs: a coverage violation (D6) shows on the task at once. | W32; [O:crit-prod] E6 |

### 0.4 Where this spec departs from the research and the earlier documents, and why

1. **The core applies the tool maps, not the adapters** ([O:protocols] §6.3 put normalizers in the drivers). The maps are data the user can read and the kit can test; the core computes the action from the raw call it also records, so the two cannot disagree; a third-party adapter needs no mapping code of its own.
2. **v2 is the app's own protocol, not a copy of ACP v1** ([O:protocols] §6.2 suggested mirroring ACP). The core needs things ACP lacks (a gate phase that can or cannot wait, a settle gate, app tools as requests, a usage total, background work) and Claude Code's and pi's native drivers fit a request/reply contract better. The ACP adapter does the translation once.
3. **pi's gate uses RPC's dialog channel**, not a pipe or loopback ([O:coupling] §6 item 6 called the pipe "cleaner"). The dialog channel needs no listener, no port and no token, and pi already resolves it to "block" on abort (W13). A pipe stays the fallback if MR.0 finds a defect (E4).
4. **The ade tools reach pi as registered tools, not as an MCP server** ([O:pi] §12 recommended MCP). A registered tool has no request timeout and needs no `builtin:mcp`, so pi runs with `-ne` and no MCP at all; pi's MCP client times out after 60 s without progress, which a long `run_check` would hit ([O:pi] §12).
5. **NY4 is narrowed** (F12): its tables become data (D4), its two rules stay (D3).
6. **P0-04 changes** (F11): the installer ships no `claude.exe` and checks no hash of one; it still ships Node and compiles the adapters to JS (§11.6).
7. **Step 5 skipped the gateway's ledger and its usage tap (F34), and this step does not bring the tap back** (the first draft did). All three adapters report usage per response, and §3.5 fixes the units the kit holds them to (D14, D28). Q9 asks the owner whether a tap is wanted after all.
8. **The hard-wiring audit's category c** says data ships in the signed installer and is never read from the user-writable data folder. Registry entries and tool maps of users and integrators are read from the data folder, because the owner asked that others can add runtimes. The built-in ones still come only from the build (Q8).
9. **The order puts the owner's request first.** The first draft began with two refactors that change no behaviour; now MR.1 drives the user's own Claude Code on today's protocol, and a pi spike tests v2 before the action vocabulary and the capabilities are fixed on it (D24).
10. **The coverage model gives credit for what a runtime cannot do** (`off`, `contained`, D6), which neither the research nor the first draft had. Without it every built-in role and every default task (web off, F28) refused every runtime below full coverage.

### 0.5 Open facts and the probes that settle them (MR.0)

Each has a default that holds until MR.0 records the answer in `docs/runtime-notes.md`. MR.0 installs runtimes only with the owner's OK (§11.7).

| # | Open fact | Default until settled |
|---|---|---|
| E1 | The Claude adapter installed with `--omit=optional` and pointed at an installed `claude.exe` runs hooks, `canUseTool`, the in-process MCP server and every control as it does with the bundled binary (W3 is another client's evidence, not ours). | Expected; MR.1 does not ship before E1 holds. |
| E2 | Probe mode: `query()` with no prompt yields `initializationResult()` and `accountInfo()` without a model request. | The probe's token is refused by the gateway; a request fails the probe (D25). |
| E3 | **Answered** (W31): an npm install's program is `<prefix>\node_modules\@anthropic-ai\claude-code\bin\claude.exe`, a placeholder until the package's postinstall ran. | The npm rule checks the file's `MZ` header and runs `--version`; a placeholder gets `runtime.npm_placeholder` (§11.1). |
| E4 | pi: a `tool_call` handler that awaits `ctx.ui.input` blocks the tool until the RPC client answers; `undefined` and a throw block; pi sends the client nothing when a dialog is aborted. | As [O:pi] §3 and §16.4 read the code. The adapter cancels its own pending requests when a run aborts. |
| E5 | **Partly answered** (W28): pi's launchers run `%LOCALAPPDATA%\pi-node\current\node.exe` when it exists, else `node` from PATH. Open: that the user's `rpc-entry.js` starts under each of those and under the app's Node. | The adapter takes pi's Node, then a PATH Node of 22.19 or newer, then the app's Node (the entry's `runners`, §4.2). |
| E6 | What pi's `anthropic-messages` client puts on the wire for thinking and effort through the gateway; that `--models ade/*` with `-ne` keeps every request on the registered provider. | Effort is not translated for OpenAI-format providers when pi runs on them; recorded. |
| E7 | pi on Windows: which path forms reach its tools (backslashes, forward slashes, `/c/…`) and the folder each bash call starts in. | `cwd` is the session folder for every call. |
| E8 | pi: the settle gate's `custom_message` reaches the next request; what a throwing `agent_before_settle` handler does. | As W12. |
| E9 | Whether pi, OpenCode, Gemini CLI and Codex honour `HTTPS_PROXY` with userinfo. | Own-login tasks of a runtime that ignores it are listed as "egress not through the app" (§7.2). |
| E10 | OpenCode: inline configuration (`OPENCODE_CONFIG`, `OPENCODE_CONFIG_CONTENT` or `XDG_CONFIG_HOME`) and its precedence; whether `{"action":"*","resource":"*","effect":"ask"}` after the defaults asks before every tool; whether a `deny` rule for a tool makes OpenCode refuse those calls itself (`contained`, §2.3); the `anthropic` provider pointed at the gateway with the task token (without it the kit's fake model cannot reach OpenCode, §9.1); whether it uses the client's `fs`; how it names MCP tools; what `usage_update` carries. | OpenCode runs own-login only, coverage `ask`, untested, until E10 is recorded. |
| E11 | Gemini CLI on the build server: `GOOGLE_GEMINI_BASE_URL` with a test key reaches a fake server; which calls ask. | Untested. |
| E12 | codex-acp: `CODEX_CONFIG` and `MODEL_PROVIDER` pointed at a fake Responses server; which calls ask under `INITIAL_AGENT_MODE=read-only`. | Untested. |
| E13 | Where WinGet's Claude Code install puts `claude.exe`. | Found through PATH. |
| E14 | The console the core opens for an install (a GUI-subsystem process starting it with `CREATE_NEW_CONSOLE` and no standard handles, §11.3) is an interactive terminal for both official installers (W28's `Read-Host` and `ReadKey`) and for `pi auth login` (W29). | As designed; where it is not, the sheet's 「我自己来」 is the way, as for any user who prefers it. |
| E15 | pi's reaction to the gateway's refusal while a task is held (status 400, §7.5). | Not retried (W30 names overloaded, rate limit and 5xx); the turn ends with an error. MR.0 confirms. |
| E16 | What the Claude adapter sees when managed settings refuse the session (`allowedProviders`, a required version range; W32, W33). | The handshake fails; the doctor shows the runtime's own words as the evidence of `runtime.handshake_failed`. |
| E17 | Which providers `pi auth login <provider>` accepts, and whether pi lists them before any sign-in. | The pi entry lists them as data (`login.providers`, from pi's providers page), and 「去登录」 asks for one first. |
| E18 | OpenCode's time limit on an MCP tool call, and whether its configuration raises it. | Measured by the kit's `app_tool.slow` and recorded in the entry (`tested[].app_tool_max_s`). |
| E19 | Whether pi's RPC `prompt` runs a message that starts with `!` as a bash command (W30 is silent). | pi declares `slash_commands: true`, so the composer's plain-text hint shows; D29 keeps the core's own messages from starting with it. |

### 0.6 Questions for the owner

| # | Question | Default in this spec |
|---|---|---|
| Q1 | May the app drive the user's own Claude Code with their claude.ai subscription login, given Anthropic's note (W8)? **Answer before WR1**: it decides the first-run card's words (§8.7). | Not offered: Claude Code runs in gateway mode with an API key. Turning it on is one entry change (`auth.modes`) on the own-login machinery of MR.6. |
| Q2 | Runtimes with partial gate coverage (most ACP agents): allowed for plain tasks with a visible badge? | Yes for plain tasks whose manifest restricts no class they cannot gate, switch off or contain; never for pipeline stages (D6). |
| Q3 | Own-login traffic of Claude Code, if Q1 is yes: bypass the gateway, or pass through it? Passing through keeps the hold, an exact meter and the allowlist, and needs the gateway to forward the user's `Authorization` and the OAuth `anthropic-beta` value (W7); whether that fits Anthropic's terms (W8) is the owner's call. | Bypass. |
| Q4 | (a) Label the Claude Code runtime "Claude Agent" in menus and pickers, the name the Agent SDK's guidelines prefer for dropdown menus (W8)? (b) May the install card and the doctor's evidence name the program the user installs, "Claude Code", although the guidelines list that name as not permitted for a product's own agent? | (a) Yes. (b) Yes: there it names Anthropic's program the user installs, as Anthropic's setup page does, not the app's agent. Both are catalog values. |
| Q5 | Shipping the Agent SDK's JavaScript under Anthropic's Commercial Terms (W8): fine for distribution? | Assumed fine, as today. |
| Q6 | Installs for MR.0, the pi spike and the kit: pi 1.11.x and OpenCode on the dev machine (into a test folder, not on PATH); one Claude Code installed by its official installer on the dev machine for one e2e pass in MR.1 (it changes the user PATH and updates itself; none is installed today, [local]); codex-acp with Codex and Gemini CLI on the build server under `~/secure-ade`, only if MR.11 is built. | Nothing is installed without the owner's OK. Claude Code 2.1.353 needs no install for the pins: the binary already on disk becomes the test pin (§11.7). |
| Q7 | When an installer needs Node (pi through npm, OpenCode, Gemini CLI), offer to install Node from nodejs.org too, or only point to it? | Only point to it; pi's own installer offers Node itself (W15). |
| Q8 | Read user and integrator registry entries from the data folder (§0.4 item 8)? | Yes. |
| Q9 | Step 5 skipped the gateway's usage tap (F34). Bring it back, so the gateway-mode meter does not rest on the adapters' reports? | No: adapters report per-response usage in fixed units (§3.5) and the kit checks it (§9.2). |
| Q10 | Web off on a plain task whose runtime can neither gate, switch off nor contain web calls (generic ACP agents): run with a badge and record its web calls, or refuse? | Run with the badge 「这个 agent 可能会上网」; read-only, shell-off and stage restrictions stay hard (D6). |

### 0.7 The tree while this was written

Step 5 is built and integrated (F15); its acceptance is pending. Step 4's follow-ups and step 5's last fixes may still change `lib.rs`, `pipeline.rs`, `runs.rs`, `agent-host/` and `src/`. Rules for the builders:
- Build on what is in the tree. Where a function named here was renamed or split, the tree wins for names and this spec wins for message shapes, rules and tests.
- The baseline (§12.4) is every script the tree has when this step starts.
- If step 6 is started before this step (against the order), its milestones keep their own protocol and §10.2 becomes the migration list for them.
- `ade/` has no version control. A milestone that changes or moves a folder other work may be editing (MR.1 and MR.2, `agent-host/`) starts only when no other work edits it, and records the sha256 of every file it moves, before and after, in `docs/runtime-notes.md`.

---

## 1. The action vocabulary

### 1.1 Classes

The policy decides on an **action**: a class, its facets (what the call targets, in neutral words), and the raw call it came from. The class set is closed: adding a class is a core change; adding a runtime never is.

| Class | What it is | Main facets | The policy's rule (today's rule, by class) | Can change files |
|---|---|---|---|---|
| `read` | read file contents | `paths` | every path inside the worktree, also through links; no path: the folder the call starts from | no |
| `write` | create, replace, delete or move files | `targets`, each with `path`, `change`, `to`, `content` | read-only role: deny; an escape key present (a second file's path the card would not show): deny (`policy.write_extra_keys`); else `write_rule` for every target's `path` (and `to`); one denied target denies the call | yes |
| `edit` | change part of files or a notebook cell | `targets`, each with `path`, `edits`, `cell`, `diff` | as `write` | yes |
| `run_command` | run a shell command or a program | `command`, `shell`, `background`, `monitor`, `timeout_ms` | the shell mode and the listed commands (`auto_command`); background or monitor in a stage: refused | yes |
| `search` | search file names or contents | `root`, `name_pattern`, `content_pattern`, `file_glob` | `root` inside; `name_pattern` and `file_glob` through `check_pattern` | no |
| `list` | list a folder | `path` | inside | no |
| `web_fetch` | fetch a URL | `url` | web on: ask; off: deny; taints the task | no |
| `web_search` | search the web | `query` | as `web_fetch` | no |
| `spawn_agent` | start a sub-agent | `agent_kind`, `model`, `effort`, `background`, `prompt` | an escape key present: deny; background in a stage: refused; else allow | no (its own calls are decided one by one) |
| `ask_user` | ask the user questions | `questions` | only the main agent; well-formed questions; native questions show the card at the gate, app-tool questions are allowed and shown when the `question` request comes (§3.6) | no |
| `plan` | the agent's own plan, to-do list or plan-mode exit | `entries` | allow | no |
| `workflow` | run a multi-agent workflow script | `script`, `name` | `workflow_decision` (ultracode, 「本任务内都允许」) | no (its agents' calls are decided) |
| `skill` | load packaged instructions | `name` | ultracode on and `name` in the runtime's `workflows.skills`: allow; else deny | no |
| `app_tool` | one of the app's own tools | `id` | today's per-tool rules, by id (§1.4) | no |
| `internal` | the runtime's own bookkeeping: tool search, reading or stopping its own background task | — | allow | no |
| `other` | anything a map does not class | `tool`, `server` | ask; where nobody may answer, deny | yes |

Two rules apply after the class rule, as NY4 asks (F12):
- **Unrecognized keys.** An input key the tool's map does not list, or a facet whose value has the wrong type, keeps the call from being allowed without a person: an allow becomes an ask (`policy.ask.unrecognized`), and the card shows the key with a mark. A key that would make a write cover a second file is not left to that rule: the map lists it among the tool's `escapes` (Appendix C.1), and the write is denied (`policy.write_extra_keys`), which is today's `foreign_path_key` rule in neutral form. So a key a newer runtime adds to its write tool asks, and does not refuse every write of an untested version (D30). The rule does not apply to `plan` and `internal` (their decision reads no facet), to `app_tool` (the core validates its own tools' input when it runs them, as today), or to `other` (it asks anyway).
- **May change files** is a property of the class (last column), with `other` counted as a change on purpose (NY4's rule, F12; today only write and shell tools count, F25, and §1.4 lists the change). It decides `Task.writes`, as `policy::may_change_files` does today.

### 1.2 Facets

`crates/ade-core/src/action.rs` (new, pure: no I/O, no `Core`):

```rust
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Class { Read, Write, Edit, RunCommand, Search, List, WebFetch, WebSearch, SpawnAgent, AskUser, Plan, Workflow, Skill, AppTool, Internal, Other }

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum Change { #[default] Replace, Delete, Move }

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct EditFacet { pub old: String, pub new: String, pub all: bool }
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct CellFacet { pub id: Option<String>, pub source: Option<String>, pub mode: Option<String>, pub kind: Option<String> }

/// One file a `write` or `edit` call changes. A call that changes several files (an ACP edit with
/// several locations, a patch whose changes its runtime lists) has several.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct Target {
    pub path: String, pub change: Change, pub to: Option<String>, pub content: Option<String>,
    pub edits: Vec<EditFacet>, pub cell: Option<CellFacet>,
    /// A diff the runtime gave for this file: shown on the card, read by step 6's attribution.
    pub diff: Option<String>,
}

/// What a call targets, in neutral words. Every field is optional; a class reads the ones its
/// rule needs (§1.1). Filled only by a tool map (§1.6).
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct Facets {
    pub paths: Vec<String>, pub targets: Vec<Target>,
    pub command: Option<String>, pub shell: Option<String>, pub background: Option<bool>, pub monitor: Option<bool>, pub timeout_ms: Option<u64>,
    pub root: Option<String>, pub name_pattern: Option<String>, pub content_pattern: Option<String>, pub file_glob: Option<String>,
    pub url: Option<String>, pub query: Option<String>,
    pub agent_kind: Option<String>, pub model: Option<String>, pub effort: Option<String>, pub prompt: Option<String>,
    pub questions: Option<Value>, pub entries: Option<Value>, pub script: Option<String>, pub name: Option<String>,
    pub id: Option<String>, pub tool: Option<String>, pub server: Option<String>,
}
```

### 1.3 The action

```rust
/// One tool call as the policy, the card and the audit see it.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Action {
    pub class: Class,
    pub facets: Facets,
    /// Registry id of the runtime that made the call ("claude-code", "pi", "opencode", …).
    pub runtime: String,
    /// The runtime's own tool name and input, unchanged: what the card folds under 「原始调用」.
    pub tool: String,
    pub input: Value,
    /// Input keys the map does not list for this tool; facets whose value had the wrong type;
    /// keys the map names as escapes that were present and not null.
    pub unrecognized: Vec<String>,
    pub malformed: Vec<String>,
    pub escapes: Vec<String>,
    /// The tool map that classed it: id and the first 12 hex digits of its sha256.
    pub map: String,
}
impl Action {
    /// Short, non-secret description of what the call targets (replaces lib.rs `target_of`): the
    /// first of targets[0].path (with the count of the others when there are several), paths[0],
    /// command, url, root and name_pattern, query, id, tool; clipped to 300.
    pub fn target(&self) -> String;
    pub fn may_change_files(&self) -> bool;
    /// For the core's own questions to the policy (runs.rs `scan_stage`, the stage preview).
    pub fn synthetic(class: Class, facets: Facets) -> Action; // runtime "core", map "core"
}
```

### 1.4 How the policy decides

`policy.rs` keeps every piece of machinery that is already neutral (`resolve`, `locate`, `real_path`, `fold`, `glob_match`, `path_rule`, `windows_alias`, `write_rule`, `check_pattern`, `listed_args`, `auto_command`, `escalate`, the sealed and paused rules). What changes:

- `decide_ctx(m: &Manifest, a: &Action, ctx: Ctx) -> (Decision, &'static str)` replaces `decide_ctx(m, tool, input, ctx)`; `decide_in` matches on `a.class`, never on a name. `decide(m, a)` stays for tests.
- The constants `READ_TOOLS`, `WRITE_TOOLS`, `SHELL_TOOLS`, `PATH_KEYS`, `SAFE_TOOLS`, `AGENT_TOOLS`, `AGENT_REFUSED_KEYS`, `WORKFLOW_TOOL`, `SKILL_TOOL`, `WORKFLOW_SKILL`, `QUESTION_TOOL` leave `policy.rs`; their content moves to the Claude Code tool map (Appendix C.1) and to the Claude Code registry entry (`workflows.skills`, Appendix D.1).
- `file_call` reads facets: `paths` (read), every target's `path` and `to` (write, edit), `root` (search, list). The search pattern is `name_pattern` and `file_glob` (today Glob's `pattern` and Grep's `glob`); `content_pattern` is not a path.
- The shell rule reads `command`.
- **Boolean facets** (`background`, `monitor`, `edits[].all`) are read as `background_flag` reads `run_in_background` today (F25): text other than "false" or "0", or a number other than 0, is true. So a stage's background refusal keeps its own sentence.
- **App tools by id** (`app_tool.id`): `memory_search`, `memory_propose`, `plan_propose`, `view_changes`: allow. `stage_inputs`: allow in a stage, else deny. `submit_plan`, `submit_change`, `submit_tests`, `submit_review`: allow only the stage kind's own (`StageKind::submit_tool_id`). `run_check`: allow when the task has that check. Step 6 adds `report_blocked` and `report_open` here. Any other id: deny (`policy.app_tool_unknown`).
- **Denial texts that name app tools** (F29) write `{tool:run_check}` and `{tool:view_changes}`; the core renders them with the runtime's naming pattern before the text leaves (D17).
- **Questions.** `question_decision` takes the runtime's `questions` capability: `native` → today's ask (the card at the gate); `app_tool` → allow (the card comes with the `question` request, §3.6). Both refuse a sub-agent's question and malformed questions as today.
- **Skills.** Allowed only when ultracode is on and `name` is in the runtime's `workflows.skills` (Claude Code: `workflow-authoring`).
- `claude_code_flag` becomes `runtime_doubt_flag(m, a, path, reason)`: same rule, for the classes `read`, `search` and `list` (today's `READ_TOOLS` holds Glob and Grep too), fed from the request's `runtime_doubt` (§3.6); it can only narrow.
- `Ctx` gains `questions: QuestionsCap` and `skills: &[String]` (from the task's effective capabilities). `cwd` comes from the request (`tool_call.cwd`); `from_agent` from `tool_call.agent`.

**Behaviour changes.** Everything else decides as today; these differ, and MR.4 records each with the tests it changed:

| Today | After | Why |
|---|---|---|
| A read whose input carries a second path key pointing outside the worktree is denied: every path key is checked (F25) | It asks, the key shown as unrecognized on the card; where nobody may answer it is denied, as before | the map names the one key each tool reads; a person decides about the rest |
| A write whose input carries a key its tool does not document, other than a path key, is decided on its paths alone (F25) | It asks, the key shown as unrecognized; a second path key is still refused, as an escape (C.1) | a key no map lists is a person's call, not the policy's; refusing it would stop every write of a newer runtime that adds one |
| Only write and shell tools reset a check's proof (F25) | Every class that can change files resets it, and `other` too: an allowed or observed unclassified call keeps a plan item open until its checks run again | NY4's rule (F12), kept on purpose |
| `LS`, `NotebookRead`, `MultiEdit`, `BashOutput`, `KillShell`, `KillBash` and `TaskOutput` have rules | They are `other`; the policy and lib.rs tests that loop over them are rewritten to the names 2.1.353 has, each listed with its reason in `docs/runtime-notes.md` | the session of 2.1.353 lists none of them (F32) |
| `Task` is a sub-agent tool | Unchanged: the map keeps `Task` beside `Agent` as `spawn_agent` | the session of 2.1.353 lists `Task` (F32) |
| Two shell denials name `run_check` and `view_changes` | They name the runtime's own tool names | F29 |
| A read-only role's task is offered the write tools, and every write it tries is denied | The adapter switches off the classes the task allows no call of (§2.3), as the host already does for web and workflows (F37) | no wasted turns on calls that cannot be allowed |

### 1.5 What else reads actions

| File | Today | After |
|---|---|---|
| lib.rs `permission_request` | tool name and input, web taint by name, `foreign_path_key`, `background_refusal`, the list of file-writing tools, `target_of` | `tool_call_request`: `let a = self.maps.action(&t.runtime, &call)`; web taint when `a.class` is `web_fetch` or `web_search`; the extra-key and background rules by facets; `a.target()`; `write_rels` from every target's `path` and `to` |
| lib.rs `on_host_message` | `tool_use` events, web taint by name | `call` and `call_observed` events (§3.5), with the action added by the core before the window sees them |
| lib.rs `UiEvent::Permission`, `PermissionResolved` | `tool`, `input`, `target` | gain `action` (class, target, display facets), `runtime`, `map`; `tool` and `input` stay as the raw call |
| approval.rs `view` | Write `content`, NotebookEdit cells | by class and facets, per target: `content` against the file, `edits` applied to the file, `cell`, and the runtime's own `diff` where it gave one |
| runs.rs `scan_stage`, the stage preview | ask the policy about a made-up `Write {file_path}`, `Bash`, `WebFetch` | `Action::synthetic(Class::Write, …)` and its siblings |
| pipeline.rs `StageKind::submit_tool` | `mcp__ade__submit_change` | `submit_tool_id()` returns `submit_change`; model text writes `{tool:submit_change}`, rendered at stage start with the runtime's `app_tools.name` pattern (§4.2) |
| policy.rs, the shell rule's denials | "use run_check", "use view_changes" (F29) | `{tool:run_check}`, `{tool:view_changes}`, rendered per runtime (§1.4) |
| roles.rs `builtin` | role prompts naming `run_check`, `memory_propose`, `plan_propose`, `view_changes` (F29) | `{tool:…}` in the built-in prompts; a user's own role prompt may use the same form, rendered with the system text (D17) |
| controls.rs `check_questions`, `build_answers` | Claude's `AskUserQuestion` input; answers keyed by question text (F31) | `check_questions` reads the `questions` facet; questions carry ids, and the answer leaves the core as a neutral list keyed by id (§3.6); each adapter writes its runtime's form |
| taskctl.rs | `stop_subtask`, `local_*` types | `stop_background`, the v2 background types (§3.5) |
| pipeline.rs `AutoDenied`, `record_cost` | the tool name; Claude Code's session total (F26, F27) | `class` and `runtime` beside `tool` (§10.3); the core's meter total (§7.4) |

### 1.6 Tool maps

A tool map is a JSON file. The built-in ones are `crates/ade-core/runtimes/tools/<id>.json`, compiled in (`include_str!`); a user's or integrator's sit beside their registry entry in `<data_dir>/runtimes/`. Appendix C gives the three built-in maps in full.

```jsonc
{
  "schema": 1,
  "id": "claude-code",                     // registry entries name a map by this id
  "extends": null,                         // or another map's id: its rules are tried after these
  "rules": [
    { "match": { "tool": "Read" }, "class": "read",
      "facets": { "paths": ["/input/file_path"] },
      "keys": ["file_path", "offset", "limit", "pages", "allow_large"] },
    { "match": { "tool": "Edit" }, "class": "edit",
      "facets": { "path": "/input/file_path",
                  "edits": { "one": { "old": "/input/old_string", "new": "/input/new_string", "all": "/input/replace_all" } } },
      "keys": ["file_path", "old_string", "new_string", "replace_all"] },
    { "match": { "tool": "Agent" }, "class": "spawn_agent",
      "facets": { "agent_kind": "/input/subagent_type", "model": "/input/model", "effort": "/input/effort",
                  "background": "/input/run_in_background", "prompt": "/input/prompt" },
      "escapes": ["isolation"],
      "keys": ["description", "prompt", "subagent_type", "model", "effort", "run_in_background", "isolation", "mode", "team_name", "name"] },
    { "match": { "tool": "mcp__ade__{id}" }, "class": "app_tool", "facets": { "id": "{id}" }, "keys": null }
  ],
  "default": { "class": "other" }
}
```

An integrator's map can match on a field of the input and name its own tool for cards and steps:

```jsonc
{ "schema": 1, "id": "acme-agent", "extends": null,
  "rules": [
    { "match": { "tool": "apply_diff" }, "class": "edit",
      "facets": { "targets": { "each": "/hints/changes", "item": { "path": "/path", "diff": "/diff" } } },
      "keys": ["diff"] },
    { "match": { "tool": "deploy", "/input/env": "preview" }, "class": "other",
      "label": { "zh-CN": "部署预览环境", "en": "Deploy a preview" }, "keys": ["env", "branch"] }
  ],
  "default": { "class": "other" } }
```

**The call a map reads** is one JSON object: `{"tool": <name>, "input": <raw input>, "hints": <the runtime's hints: ACP's kind, title, locations, content; a runtime's own list of file changes as `changes`>, "channel": "tool" | "fs/read_text_file" | "fs/write_text_file"}`.

**The app's own tools come first** (R2): a call on the `tool` channel whose name is the runtime's effective `app_tools.name` filled with an id of the task's app tools (`ade-headless classify`: any tool of the app) is the app's own whatever the map says: `app_tool` with its `id` and no key marked (the core checks the input when it serves it), or, for the question tool, `ask_user` with its `questions`. A map needs no rule for them.

**Matching.** Rules are tried in order, then the `extends` map's rules, then `default`. A `match` holds when every key it names holds:
- `tool`: the name, literally, or a pattern with `*` (any run of characters) and `{name}` captures (a non-empty run without `/`); captures are available to facets as `"{name}"`.
- `kind`: `hints.kind` equals it (ACP kinds).
- `channel`: the request's channel equals it.
- a key that starts with `/`: a JSON pointer into the call, whose value equals the given JSON value, or, for a string, matches it as a `tool` pattern does.

**Facet expressions.**

| Form | Meaning |
|---|---|
| `"/input/file_path"` | a JSON pointer (RFC 6901) into the call; absent → the facet is absent; a value of the wrong type → the facet's name goes to `malformed` |
| `["/a", "/b"]` | for a list facet (`paths`): every pointer's string value, in order |
| `{ "first": ["/a", "/b"] }` | the first pointer that is present |
| `{ "const": "bash" }` | a constant |
| `"{id}"` | a capture of the `tool` pattern |
| `{ "each": "/input/edits", "item": { … } }` | for `edits` and `targets`: one entry per array element, its pointers relative to the element; with `"item": "/path"`, a list of strings (for `paths`) |
| `{ "one": { "old": "/input/old_string", … } }` | for `edits`: a single entry from pointers into the call |

**One target or several.** A rule for a one-file tool gives `path`, `to`, `change`, `content`, `edits` and `cell` directly, and they make the call's one target. A rule for a tool that changes several files gives `targets: {"each": <pointer to an array>, "item": {"path": …, "change": …, "to": …, "content": …, "diff": …}}`. The core parses no patch text: a runtime whose tool sends one (Codex's `apply_patch`, W37) needs an adapter that lists the changes in `hints.changes`, or a facet form of the core's (§4.6).

**`keys`** lists every top-level input key the tool documents; `null` means "unknown", so every key is unrecognized and nothing of that tool is allowed without a person. **`escapes`** lists input keys that make a call act where no gate sees it (Claude Code's `isolation`), or make a write cover a file its card would not show (a second path key); present and not null, they go to `escapes`, and the class rule decides (§1.1). **`label`**, optional, names the tool on cards and steps in zh-CN and en, as data through the guard (§8.1); without it a card shows the class's words and the raw tool name.

**Loading.** `ToolMaps::load(builtin, data_dir)`:
- parses every map; a map that fails to parse, names an unknown class or facet, uses a pointer that is not a valid JSON pointer, or `extends` a map that does not exist is not loaded, and its file is listed on the Agents page with the reason (`runtime.map_invalid`), never skipped in silence;
- hashes each map's bytes (sha256);
- compiles it once: rules with a literal `tool` are indexed by name, patterns and pointers are parsed at load, so a decision does not re-read the map (the property test of §12.3 makes more than a million decisions, policy.rs `NO_DISK`);
- a user map may not reuse a built-in map's id; it may `extend` one.

`ToolMaps::action(&self, runtime: &RuntimeRef, call: &Call) -> Action` is pure and total: every call gets an action (`other` at worst).

### 1.7 Audit

- `app_start` gains `audit_format: 2`: lines after it use this section's names, lines before it today's (F27). Readers take both; no old line is rewritten, since the log is a hash chain.
- `tool_decision` gains `runtime`, `class`, `map` and `phase`; `tool` and `target` stay. `claude_code` becomes `runtime_doubt`.
- New `tool_observed {task_id, call_id, runtime, class, tool, target, map}`: a call the runtime ran without asking (§2.3). It counts for `writes` when its class can change files.
- New `coverage_violation {task_id, call_id, runtime, class, level}`: an observed call, or a result no request decided, in a class the session claims at `pre` or `off` (§2.3). The task shows `runtime.coverage_violation`.
- New `tools_unclassified {task_id, runtime, tools}`: tools of the session (`session.tools`, §3.5) that only the map's `default` rule matches; once per task.
- New `task_runtime {task_id, runtime, version, exe, auth_mode, protocol: {major, minor}, map}` at task start; the `session` line records `runtime_version` (today `claude_code_version`) and is compared with the doctor's version (a difference is a notice, `runtime.version_changed`); `turn_result` records `reason` (today `subtype`).

---

## 2. Capabilities

### 2.1 The capability record

Declared in the registry entry (§4.2), reported in `ready` (§3.7), read by the core (`crates/ade-core/src/caps.rs`, new, pure) and the window (`src/runtimes.ts`; `src/agents.tsx` is taken, F24).

```jsonc
"capabilities": {
  "gate": {
    "phases": ["pre", "ask"],              // pre: before the call runs; ask: when the runtime asks
    "pre_can_wait": false,                 // can a pre request wait for a person? (Claude's hook: bounded)
    "coverage": { "*": "pre" },            // per class, "*" for the rest: pre | ask | observe | off (no tool for it)
    "switch_off": ["write", "edit", "run_command", "web_fetch", "web_search", "workflow"],  // classes the adapter can switch off at launch
    "contain": []                          // classes the adapter can have the runtime itself refuse, at launch
  },
  "settle": { "kind": "native", "runtime_cap": 8, "fires_on": ["completed"], "fail_open": true },
  "batch_context": "native",               // step 6 M6.6: context after a batch of calls (native | none)
  "compaction_context": "native",          // step 6 M6.6: context after a compaction (native | none)
  "questions": ["native"],                 // any of: native | app_tool | elicitation
  "sub_agents": { "supported": true, "identity": true },
  "background": { "supported": true, "stoppable": true, "kinds": ["agent", "workflow", "command", "monitor"] },
  "workflows": { "supported": true, "skills": ["workflow-authoring"] },
  "effort": { "levels": ["low", "medium", "high", "xhigh", "max"], "per_model": true, "source": "session" },
  "thinking": { "adaptive": true, "off": true, "coupled": false },   // coupled: one knob with effort, "off" its lowest level
  "fast": { "supported": true },
  "interrupt": "receipt",                  // receipt | abort | cancel; a second interrupt must be harmless (§3.4)
  "busy_message": "queue",                 // what a user message during a turn does: queue | steer
  "model_switch": "next_request",          // next_request | next_turn | none
  "context": { "report": true, "compaction": "observe" },   // compaction: control | observe | none
  "usage": { "per_response": true, "totals": true, "cost": "estimate", "final_marked": false, "quota": true },  // quota: plan windows (§3.5)
  "limits": ["turns", "budget_usd"],       // limits the runtime enforces itself
  "app_tools": { "via": "in_process_mcp", "name": "mcp__ade__{id}", "max_call_s": null },  // via: … | none; max_call_s: its limit on one call
  "system_append": "native",               // native | first_message
  "streaming_text": false,
  "plan_updates": "tool",                  // tool | event | none
  "slash_commands": true,                  // the runtime acts on "/x" and "@path" in user text
  "write_requires_read": true,             // the runtime refuses to write a file it has not read
  "turn_end": { "instead": {}, "retries": "event" }   // how its turns end (the backstop, 2026-12-26): `instead`, a reason of §3.5 it cannot
                                           // tell apart, with the one it reports for that ending; `retries`: event (each a `retry`) | none
}
```

Values of the three shipped adapters (declared; ACP agents' coverage is then measured):

| Capability | Claude Code | pi | ACP, generic default | OpenCode (declared) |
|---|---|---|---|---|
| gate phases, pre can wait | pre + ask; no | pre; yes | ask, plus pre for `fs` calls; yes | ask; yes |
| coverage | pre for every class | pre for every class it has; `web_fetch`, `web_search` off (no web tool, W29) | `observe` until measured; the kit raises a class to `ask`, or to `pre` when every call of that class arrived as a request first (an agent that does all its file reads and writes through the client's `fs`) | ask (E10) |
| switch off | `write`, `edit`, `run_command`, `web_fetch`, `web_search`, `workflow` (`disallowedTools`, F37) | `write`, `edit`, `run_command`, `search`, `list` (`-t`, W29) | none | none |
| contain | none | none | none | the classes a `deny` rule of its own covers, if E10 shows it refuses them itself |
| settle | native, cap 8 ([cc-hooks], step 6 H2), not on interrupt or API error (H3), fails open (H4) | native, no cap, not on abort (W12) | none | none |
| questions | native | app_tool | elicitation, app_tool | elicitation, app_tool |
| sub-agents | yes, with identity | no | no | no |
| background | agent, workflow, command, monitor; stoppable | no | no | no |
| workflows | yes, skill `workflow-authoring` | no | no | no |
| effort | low…max, per model, from the session | low…max per model ([O:pi] §7: `xhigh`, `max` on some models) | the agent's `thought_level` option, mapped by data | the `effort` option, mapped by data |
| thinking off | yes | yes, coupled: one knob `off`…`max` ([O:pi] §7) | per data | no |
| fast | yes (models the model table marks) | no | the `speed` option, when mapped | no |
| interrupt | receipt | abort | cancel | cancel |
| busy message | queue | steer | queue (held by the adapter) | queue |
| model switch | next request | next request | the `model` option | the `model` option |
| context | report; compaction observed | report; compaction control | report from `usage_update`; compaction observed | report; observed |
| usage | per response (not final), totals, cost estimate; plan windows with a claude.ai sign-in (W34) | per response (final), cost from catalog or provider | totals with cost; per call when the agent has the draft | per call (draft RFD) |
| limits enforced | turns, budget | none | none | none |
| app tools | in-process MCP, `mcp__ade__{id}` | registered by the bridge, `ade_{id}` | stdio MCP relay, the agent's naming; the time limit measured (E18) | relay, naming per E10 |
| system append | native | native (`--append-system-prompt`) | native when the agent takes `systemPrompt`, else first message | per E10 |
| streaming text | no | yes | yes | yes |
| plan updates | tool (`TodoWrite`) | none | event | event |
| slash commands | yes | yes | yes | yes |
| write requires read | yes (step 6 F26) | no | no | no |
| turn end (`turn_end`) | every reason of §3.5 it has; each retry a `retry` event | `limit_context` as `error` (an overflow it cannot compact away ends as an error stop, known only from its text); retries as events | `limit_context` as `error` (ACP has no stop reason for it: the agent's failed prompt); retries said by no event (ACP has no update for them) | as the generic default, and `limit_tokens` as `error` (it continues twice after a length stop, then fails the prompt) |

`turn_end` (the backstop, 2026-12-26) is what the kit's `turn_end.reasons` holds a runtime to (§9.2): `instead` maps a reason of §3.5 the runtime cannot tell apart to the one it reports for that ending, and `retries` says whether its retries reach the core as `retry` events (`event`, the default) or not at all (`none`). Absent, a runtime reports every reason its endings have and each retry. Nothing else reads it: it records, as data, what the kit measured a runtime cannot say, so a version that starts saying it fails the kit until the declaration follows.

### 2.2 Declared, reported, measured, effective

- **Declared**: the entry's `capabilities`. Required: `gate`, `settle`, `questions`, `interrupt`, `usage`, `app_tools`. Missing optional fields mean "not supported". `app_tools.via: "none"` is valid: such a runtime runs plain tasks, not stages (§2.3).
- **Reported**: `ready.caps` (§3.7) for this session, for example the effort levels of the session's models, a capability the installed version lacks, or the classes switched off or contained at the core's request. A report can only narrow: a capability reported but not declared, a class reported `pre` where the entry declares `ask` or `observe`, or a class reported `off` or `contained` that the entry neither declares so nor lists in `switch_off` or `contain`, is ignored and audited once (`caps_widened_ignored`).
- **Measured**: the kit's coverage per class for a tested version (the entry's `tested[].coverage`, §4.2), including that a class reported `off` or `contained` never runs (§9.2). It replaces the declared coverage for that version and for newer untested versions in range (the nearest tested version below them counts); with no tested version, the declared coverage holds and the Agents page says so.
- **Effective** = declared ∩ reported for every capability, with gate coverage taken from the measurement where there is one. The core uses it for every decision in this spec; the window gets it with the task (`TaskInfo.runtime_caps`; `TaskInfo.caps` is the model's, F24) and, before a task starts, from the runtime's status (§11.2).

### 2.3 Gate coverage, restrictions and violations

`coverage(class)` is one of five levels in a session:
- `pre`: every call of the class reaches the core before it runs;
- `contained`: calls may be attempted, but the runtime's own enforcement, which the adapter set up at launch on the core's request, refuses every one; the core is not asked;
- `ask`: only the calls the runtime chooses to ask about reach the core;
- `observe`: none reaches the core before it runs; the core sees them as they run;
- `off`: the class cannot occur, because the runtime has no tool for it in this session (it has none, as pi has no web tool, W29, or the adapter switched it off).

A call of a class at `ask` or `observe` may run without reaching the core. The adapter then reports it as `call_observed` (§3.5); the core records `tool_observed`, counts it for `writes` when its class can change files, and the window marks its step 「未经询问」.

**What the core asks for at launch** (`init.restrictions`, §3.4):
- `off`: every class the task's manifest allows no call of and the adapter can switch off (`gate.switch_off`): `write` and `edit` for a read-only role or phase, `web_fetch` and `web_search` with web off, `workflow` with ultracode off (the host does the last two today, F37); and a class a restriction needs that the runtime cannot gate at `pre` but can switch off. `run_command` of a shell-off role stays on where the runtime gates it at `pre`, because its listed commands still run (F28).
- `contain`: a class a restriction needs that the runtime can neither gate at `pre` nor switch off, but can contain (`gate.contain`).

The adapter applies both before the first prompt and reports the resulting levels in `ready.caps.gate.coverage`. An adapter that cannot apply one answers `fatal {code: "host.restriction_failed"}` instead of `ready`.

**The rule at task start** (`caps::needs_control(manifest) -> BTreeMap<Class, Need>`):
- a read-only role, or a phase that makes the task read-only: `write` and `edit` need `pre`, `contained` or `off`;
- shell off for the role: `run_command` needs `pre`, `contained` or `off`;
- web off: `web_fetch` and `web_search` need `pre`, `contained` or `off`. On a plain task this need is soft: a runtime that meets none of them runs with the badge 「这个 agent 可能会上网」, and its web calls are recorded (Q10);
- a pipeline stage: every class needs `pre` or `off`. A runtime's own refusal cannot stand for the core's decision there: a stage's rules are path rules, and its change set is the core's.

The levels compared are the effective ones with the restrictions applied. When a hard need is not met, `create_task` refuses with `runtime.coverage_short {runtime, classes}` (`runtime.stage_needs_full` for a stage), and the window shows the reason beside the picker before the user sends. Plain tasks outside these cases run on partial coverage with a badge (Q2).

**Stages need app tools.** A stage submits through an app tool, so a runtime whose `app_tools.via` is `none` is refused for stages (`runtime.stage_needs_app_tools`).

**Violations.** The core knows which calls it decided. A successful `result` for a call that no `tool_call` request decided, in a class whose effective coverage is `pre` or `off`, or a `call_observed` in such a class, is a coverage violation: audited (`coverage_violation`), counted as an observed call, and shown once on the task (`runtime.coverage_violation`). The task goes on. This is how a newer, untested version whose gate broke shows itself at its first call (D30). A failed result is not counted: a runtime answers a call of a tool it does not offer with an error, without running anything.

### 2.4 Controls by capability

Step 5's controls stay the app's vocabulary (`Effort`, `Thinking`, fast mode, ultracode as workflows). The runtime's capabilities decide which are offered:

| Control | Offered when |
|---|---|
| effort levels | `effort.levels` ∩ the model's levels (model table, provider settings or the session's report); "default" is always offered and sends nothing. With `thinking.coupled` (pi) this one control also has an "off" level, and no separate thinking control is shown |
| thinking off | `thinking.off`, not `coupled`, and the model changes with it (step 5 D3) |
| web switch | `web_fetch` or `web_search` is not `off` for the runtime (pi has no web tool, W29) |
| fast mode | `fast.supported` and the model supports it |
| ultracode (workflows) | `workflows.supported` and the model supports it |
| question card | any `questions` value; the `ask_user` app tool is offered to the model only with `app_tool` |
| interrupt | always; the receipt line (still queued, still running) only with `receipt` |
| model switch | `model_switch` is not `none` |
| context ring | `context.report`; 「立即压缩」 in its popover only with `compaction: control` |
| background tray | `background.supported`; the stop button only with `stoppable` |

A control the runtime takes only before its first prompt (`effort.start_only`, `thinking.start_only`, `fast.start_only`, C6: OpenCode's effort) is set at the start and refused once the task runs (`task.ctl.not_offered`, nothing sent); a model switch leaves such an effort as it is. An `acp` entry whose option mapping says `controls.<op>.start_only` must declare the capability too (§4.4).
| plain-text hint for "/" and "@" (step 5 `needsPlainHint`) | `slash_commands` |

`controls::resolve` (step 5) takes the task's effective capabilities as one more input and narrows exactly as it narrows to the role and the model.

---

## 3. Host protocol v2

This section is the contract. MR.2 copies it into `docs/host-protocol-v2.md` (the public document, versioned with the protocol), writes its JSON Schema to `crates/ade-core/protocol/host-v2.schema.json` and its TypeScript types to `adapters/shared/protocol.ts`; a test validates both sides' fixtures against the schema (§12.3).

### 3.1 Transport and framing

- The core starts the adapter with the registry's `adapter.command` and `adapter.args` (§4.2), in the task's Job Object, with the environment cleared to `PASS_ENV` plus the entry's `env_pass` (F1).
- stdin carries core → adapter messages, stdout adapter → core messages, stderr free text for the task's log (never parsed).
- One UTF-8 JSON object per line, ended by LF. Readers split at LF only (W9; today's rule, F2). Writers escape U+2028 and U+2029.
- A line is at most `init.line_max` bytes (the core sends `HOST_LINE_MAX`, 16 MiB). A longer line from the adapter ends the adapter (`host_protocol_violation`), as today.
- The core clips and checks every field it takes, as `host_event` does today (F3); the limits stay constants of the core.

### 3.2 Versioning and compatibility

- The protocol is `{major, minor}`. This spec defines **2.0**.
- **Major**: breaking. The adapter answers an `init` of another major with `fatal {code: "host.protocol_major"}` and exits; the core ends a task whose `ready` names another major (`runtime.protocol_major`).
- **Minor**: additive only (a field, an event kind, a request kind, a command op). Each side uses only what both minors define: the core sends nothing newer than the adapter's `ready.protocol.minor`; the adapter sends nothing newer than `init.protocol.minor`.
- **Tolerant reading.** Unknown fields are ignored. An unknown event kind is ignored (the core audits the first one per task, `host_event_dropped`). An unknown request kind is answered `{"type":"reply","id":…,"error":{"code":"request.unknown"}}`. An unknown command op is answered `ok: false, error: "command.unknown"`. An unknown value of a known enum reads as that enum's `other` where it has one (turn-end reasons, background types, action classes) and as `observe` for a coverage level, so a later minor can add values. The core sends only the ops the task's effective capabilities offer (§2.4).
- **Pairing.** Every request gets exactly one `reply` or is withdrawn by one `cancel`; ids are unique per direction within a task. Every command gets exactly one `reply`.
- **Order.** Events of a turn come before its `turn_end`. A `call` comes before its `result`. Requests may interleave with events. A `settle` request may arrive before the turn's last events (Claude Code starts hook callbacks without waiting for its message loop, step 6 H13); the core waits for them as step 6 §4.4 step 1 says.

### 3.3 Lifecycle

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

### 3.4 Core → adapter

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
             mapping?: { models?: object; controls?: object };          // acp entries: their `models` and `controls` sections (§4.4)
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

### 3.5 Adapter → core: events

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

### 3.6 Adapter → core: requests, and the core's replies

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

### 3.7 Ready, replies to commands, fatal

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

### 3.8 What v1 becomes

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

---

## 4. The adapter registry

### 4.1 Where entries come from

- **Built-in**: `crates/ade-core/runtimes/<id>.json`, compiled in, with the tool maps in `runtimes/tools/`. This step ships `claude-code`, `pi`, `opencode`, `gemini`, `codex`, `goose` (Appendix D).
- **The ACP catalogue**: `crates/ade-core/runtimes/acp-registry.json`, a snapshot of the ACP registry (W20) taken 2026-12-24 and refreshed with app releases. It is not fetched at run time. The Agents page lists its agents under 「更多 ACP agent」; choosing one makes a user entry from it (`protocol: "acp"`, `launch` from its `args`, `detect` from its package's command name, `install` from its `npx` or `uvx` package as an npm or uv command, or a link to its website for `binary` distributions), marked untested. Each tile carries the monogram the entry will carry (`AcpAgent.glyph`, `runtimes::catalogue_glyph`). The template's own-login isolation lists every part as loaded (a generic agent loads its own configuration), so an added agent's page says what loads; its own-login hosts start empty (§7.2).
- **Users and integrators**: `<data_dir>/runtimes/*.json` and their maps, read at start and on 「重新检查」. An entry with `"overrides": "<built-in id>"` replaces that built-in entry and is marked 「已修改」 on the Agents page; any other user entry must have an id no built-in uses.
- **Install paths the user chose**: `<data_dir>/settings.json` `runtime_paths: {<id>: <exe>}` (the Agents page's 「选择文件…」), tried before the entry's `detect` rules.

### 4.2 Entry format

```jsonc
{
  "schema": 1,
  "id": "pi",
  "name_key": "runtime.pi.name",          // built-ins: a catalog key; user entries: "name": "…" or {"zh-CN": "…", "en": "…"} (shown as data)
  "glyph": { "text": "π", "hue": 265 },   // the monogram and its OKLCH hue
  "protocol": "v2",                       // v2: the adapter speaks v2; acp: the core starts the ACP adapter for it
  "adapter": { "command": "{node}", "args": ["{adapters}/pi/main.ts"], "env": {} },   // acp entries omit it; env: for the adapter process
  "agent": {
    "detect": [ … ],                      // §11.1
    "runners": { "node": [ … ] },         // where a detect rule's `runner` is found, in order (§11.1)
    "version": { "from": "package_json", "scheme": "semver" },  // or { "args": ["--version"], "pattern": "…" }; scheme: semver | opaque
    "compat": {
      "range": ">=1.1.0, <2.0.0",
      "tested": [ { "version": "1.11.0", "kit": "<the kit report's date>", "coverage": { "*": "pre" }, "app_tool_max_s": null } ],
      "newer": "probe"                    // newer than tested: probe (run after the probe passes) | block (an adapter on an unsupported API)
    },
    "launch": { "args": [], "env": {} },  // acp: the agent's command line; v2: what the adapter passes on
    "ask_all": { "args": [], "env": {} }, // acp: what makes the agent ask the most
    "install": [ … ],                     // §11.3
    "update": [ … ],                      // one method per install source (§11.3); { "source": …, "args": [...] } or { "source": …, "shell": …, "command": … };
                                          // "busy_blocks": true where the source cannot replace the program while it runs (W32)
    "login": { "shell": "cmd", "command": "pi auth login {provider}", "providers": [ … ] },   // providers: when the runtime signs in per provider (E17)
    "setup": [ … ],                       // further methods an adapter's doctor row may offer (`ready.checks[].fix`), same shape as install
    "docs": "https://…"
  },
  "auth": {
    "modes": ["gateway", "own_login"],
    "prefer": ["gateway", "own_login"],   // the first mode that is ready is the default (§8.3)
    "gateway": { "formats": ["anthropic"], "side_hosts": [] },   // side_hosts: hosts it calls directly for other than model requests (W33)
    "own_login": { "hosts": { "<provider id>": ["<host the provider calls>"] } }   // filled in MR.6 and MR.7
  },
  "isolation": {                          // per auth mode: the parts of the user's and the repository's agent configuration that load
    "gateway": { "loads": [] },
    "own_login": { "loads": ["sign_in", "settings"] } // parts: sign_in, settings, hooks, mcp, extensions, skills, commands, context_files, rules, notify
  },
  "capabilities": { … },                  // §2.1
  "tools": "pi",                          // a tool map id
  "models": { "own_login": { "source": "probe" } },
  "controls": { },                        // acp: option mappings (§4.4)
  "protected_paths": [".pi/**", ".agents/skills/**", "AGENTS.md", "AGENTS.override.md"],
  "scratch_paths": [],                    // files the runtime itself writes into the worktree (below)
  "env_pass": []
}
```

**Placeholders** in `adapter`, `launch`, `ask_all`, `install`, `update`, `login`, `setup` and `detect`: `{node}` (the app's Node, `CoreConfig.node`), `{runner}` (the runner a detect rule names, found by `agent.runners`), `{adapters}` (the folder of the adapters), `{exe}` (the detected runtime), `{exe_dir}` (its folder: pi's sign-in runs the `cli.js` beside the entry point found), `{state_dir}`, `{cwd}`, `{gateway}` (the gateway's base URL), `{token}` (the task token, only in `env`, never in `args`), `{model}`, `{provider}`, and `%NAME%` for the user's environment variables (from the process and `HKCU\Environment`). A rule or method that names a variable which is not set is skipped, never expanded to an empty string ([O:crit-prod] A9).

**Field rules.** `id` is `[a-z0-9-]{1,40}`. `protocol` is `v2` or `acp`. `v2` covers two of the owner's three kinds: a runtime that speaks v2 itself, and an SDK host (an adapter process that embeds the runtime's SDK or drives its own protocol, as ours for Claude Code and pi do); `acp` is the third. A `v2` entry needs `adapter`; an `acp` entry must not have one (the core uses `{node} {adapters}/acp/main.ts`). `auth.modes` is non-empty and `auth.prefer` lists only those modes; `gateway` needs `gateway.formats` ⊆ the formats the gateway serves (`anthropic` in this step; `openai-chat` after MR.10). `capabilities` needs the required fields of §2.2, and `gate` needs an `ask` phase or `pre_can_wait: true` (else the core could never show a card, §6). `tools` names a loaded map. `compat.range` is a semver range (crate `semver`, comma-separated comparators) when `version.scheme` is `semver`; with `opaque` (a runtime versioned by a commit or a date) there is no range, only exact `tested` versions, and every other version is untested. `login`, `update`, `setup` and each `install` method are either `{args}` (the detected runtime run with those arguments) or `{shell, command}` with `shell` `powershell` or `cmd`, and always run in a visible console after the user's confirmation (§11.3). A command that runs `npm` or a launcher script uses `cmd` (W27).

**`isolation`** names, per auth mode, which parts may load; the adapter maps them to its runtime's switches and reports what loaded (`ready.isolation`). A part name the catalogs do not know is shown as written (§8.6). **`scratch_paths`** are globs of files the runtime itself writes into the worktree, outside any tool call. None is known for the three runtimes of this step; the kit's `tree.unchanged` scenario finds any there are (§9.2). The core leaves them out of the stage scan, diffs and apply, and protects them from the agent's own calls, so only the runtime writes there.

### 4.3 Loading

`crates/ade-core/src/runtimes.rs` (new): `Registry::load(builtin, data_dir) -> (Registry, Vec<EntryProblem>)`. An entry that fails a field rule, or names a missing map, is not loaded; its problem is listed on the Agents page (`runtime.entry_invalid {file, detail}`) and audited once per start (`runtime_entry_invalid`). Entries are ordered built-in first, in the order of Appendix D, then user entries by file name; this order breaks ties in the picker.

### 4.4 Model and control mapping

- **v2 runtimes** (Claude Code, pi): the adapter receives the core's model (`init.model`) and controls and knows how to pass them; the entry says only which gateway formats work and where own-login models come from (`models.own_login.source: "probe"`: the doctor's `ready.models`).
- **ACP runtimes**: the ACP adapter needs the mapping as data.

```jsonc
"models": {
  "gateway": { "option": { "category": "model" }, "value": "ade/{model}" },
  "own_login": { "source": "probe", "option": { "category": "model" } }
},
"controls": {
  "effort": { "option": { "id": "effort" }, "values": { "low": "low", "medium": "medium", "high": "high", "max": "max" } },
  "fast":   { "option": { "category": "speed" }, "on": "fast", "off": "standard" }
}
```
An option is found by `id` or by `category` (W19) among the session's config options. A control whose option the session does not offer, or a level with no mapped value, is not offered (§2.4). The mode option is never offered to the user: the entry's `ask_all` pins it (D13). `"start_only": true` on a control says the agent takes it only before its first prompt (OpenCode 2.6.7's effort): the adapter sets it then, and the entry must declare `capabilities.<control>.start_only` too, which is what the core reads (§2.4, C6).

### 4.5 Adding a runtime (二开)

1. **An ACP agent**: write one entry (`protocol: "acp"`) and, for better facets than ACP kinds give, a tool map that `extends: "acp"` with rules by tool name. Put both in `<data_dir>/runtimes/`. Or pick the agent from 「更多 ACP agent」, which writes the entry for you.
2. **A runtime with its own protocol**: write an adapter that speaks v2 (any language; `adapters/shared/protocol.ts` and the JSON Schema are the contract), an entry with `protocol: "v2"` and `adapter.command`, and a tool map.
3. **A runtime that speaks v2 itself**: an entry whose `adapter.command` is the runtime, and a tool map.

Then run the kit (`node tests/conformance/run.mjs --entry <file>`, §9). Until the entry's `tested` names a version, the Agents page shows 「未经测试」. For a runtime that fits §4.6, no step needs a core change or a rebuild.

### 4.6 What 2.0 covers, and what it does not

The promise of §4.5 (D26) holds for a runtime that has all of these:
- its actions are **tool calls** whose name and input the adapter can report;
- its file changes name their **files** (one per call, or a list the runtime or the adapter gives, §1.6), not a patch text the core would have to parse;
- it can **hold a call** until the core answers, or asks about it again after `defer` (D8);
- its model requests use a **format the gateway serves**, or it runs on its own sign-in only;
- it runs **on this machine**, inside the task's Job Object, with Windows paths;
- it can be found by a **detect rule** (§11.1) and installed by a command or a link.

Generality was tested on paper against three runtimes outside this step ([O:crit-gen]): Codex through its own `app-server` (W37), Aider (W38), and an in-house loop with domain tools. What they would need, by kind of change:

| Gap | Example | Kind of change |
|---|---|---|
| Actions without a tool call: edits written as text, commands the runtime runs by itself | Aider's edit blocks (W38) and its lint after edits ([ai-src-coder]) | v2 minor: `tool_call.origin` (model, runtime, adapter) and `raw` (what the runtime produced) |
| A patch text in one call | Codex's `apply_patch` (W37) | none, if its adapter lists the changes in `hints.changes`; else a core facet form `patch` |
| A wider grant offered with a call | Codex's `acceptForSession`, exec-policy amendments (W37) | none: D7, the adapter answers for the one call |
| A gate whose hook cannot ask, or loads from trusted config files | Codex hooks (W37) | none for a runtime whose app-server asks; else its adapter declares no `ask` phase (D8) |
| A cap on denials inside the runtime | Codex (`tooManyDenials`, [cx-readme]) | v2 minor: a capability so the core asks instead of denying near the cap |
| Thinking as a token budget; several model roles | Aider's `--thinking-tokens`, weak and editor models ([ai-opt]) | v2 minor: `thinking.budget`, `model.roles` |
| Prompts that are not actions, answered by the adapter | Aider asks before adding a command's output to the chat ([ai-src-cmd]) | v2 minor: an audited `runtime_prompt` request |
| A second interrupt that ends the runtime | Aider exits on a second Ctrl-C within 2 s ([ai-src-coder]) | none: §3.4 makes the adapter absorb it |
| Question kinds beyond step 5's card (text, number, yes/no) | in-house loops, ACP forms | v2 minor and a window change |
| Images in a prompt | — | not needed: the app sends none (F33) |
| A new action class (HTTP requests, SQL, deploys, tickets) | in-house loops | core change: the class set is closed (§1.1); until then such tools are `other` with a label (§1.6) |
| Paths of another style (`/workspace/…`, `/mnt/c/…`) | container tools | core change: a path map before `resolve` |
| Tools that run outside the task's Job (a container, a remote machine) | in-house loops | out of scope: stop and interrupt guarantees do not reach them |
| Model formats the gateway does not serve | Codex (Responses), OpenAI Chat clients | core change: a gateway inbound per format (MR.10 Chat; Responses in its own spec) |
| Runtime entries from a repository | per-project loops | rejected: a cloned repository could then run commands at detection |

Facts a Codex app-server or Aider adapter must settle first, from [O:crit-gen] §8: whether a process the core starts can inject and trust Codex hooks, and whether they fire for dynamic tools and sub-agent threads; whether Codex's Bash hook sees the inner script or the wrapped argv; Codex's model-facing tool names on Windows; whether Codex's own sign-in works with `CODEX_HOME` in `state_dir`; whether its per-turn usage is per response; and for Aider whether `run_one(message, preproc=False)` skips its commands, whether its edits can be gated per file, its gateway variables, and its interrupt.

---

## 5. The three adapters

Each drives the user's own installation, found by detection (§11.1) and passed in `init.runtime.exe`.

### 5.1 Claude Code

**Files.** `adapters/claude-code/main.ts`, `controls.ts`, `background.ts` (moved from `agent-host/` in MR.2, under §0.7's rule, and changed), `schema.ts` (new), `package.json` (`@anthropic-ai/claude-agent-sdk` 0.3.353 and `zod`; from MR.1 installed with `npm ci --omit=optional`), `tsconfig.json`. `agent-host/` no longer exists after MR.2; `agent-host/submit-schema.ts` is retired because the core now sends every app tool's JSON Schema (`schema.ts` turns the subset of §3.4 into zod, and a test holds every schema the core emits to it).

**Options** (today's `run`, changed where marked):
- `pathToClaudeCodeExecutable: init.runtime.exe` (from MR.1, still on today's protocol; W1). The package is then installed without its optional per-platform binary, so the SDK has none of its own (W3).
- `settingsDelivery: 'initialize'` (new; W2: needs 2.1.327, within the range; keeps settings off the command line and avoids the deprecation warning).
- `persistSession: false` (new; hard-wiring S14; and in own-login mode the session would otherwise be written into the user's own Claude Code folder).
- `disallowedTools`: the tools of every class `init.restrictions.off` names: today's web tools and `Workflow` (F37), plus `Write`, `Edit` and `NotebookEdit` for `write` and `edit`, and `Bash`, `PowerShell` and `Monitor` for `run_command`. The adapter reports those classes `off`.
- `settingSources` and `strictMcpConfig` from the session's isolation profile (`init.runtime.isolation.loads`, §4.2; built in the backstop, 2026-12-26): a setting source only when every part it brings may load (`controls.ts` `SOURCE_PARTS`: `user` and `project` bring settings, hooks, MCP servers, skills, commands, context files and rules together, `local` its settings, hooks, MCP servers and context file), and `strictMcpConfig` unless MCP servers may load (it keeps out the project's `.mcp.json` and the servers in the user's own folder, which no source brings). Gateway mode's profile gives `[]` and `true`. `ready.isolation` names the parts the sources given bring, the user's own MCP servers where own login reads the user's folder and they may load, and `sign_in` in own-login mode (CX-12).
- `permissionMode: 'default'`, `cwd`, `model`, `abortController`, `effort`, `thinking`, `settings`, `maxTurns`, `maxBudgetUsd`, `stderr` with the token scrubbed: as today, fed from `init`.
- `mcpServers: { ade: createSdkMcpServer(...) }` built from `init.app_tools` (today's `adeTools` and `stageTools`, whose descriptions and schemas now come from the core).
- `systemPrompt: { type: 'preset', preset: 'claude_code', append: init.system_append }` (the text moved to the core, D17).
- `hooks.PreToolUse` as today; `hooks.Stop` only when `init.settle` is present.

**Environment.** Today's `agentEnv` (F1, main.ts), fed from `init`: gateway mode sets `ANTHROPIC_BASE_URL` (`auth.base_url`), `ANTHROPIC_API_KEY` (`auth.token`) and `CLAUDE_CONFIG_DIR` (`runtime.state_dir`); the proxy, `DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING`, `DISABLE_AUTOUPDATER` (the user's install updates itself when the user runs it, not inside a task), `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, `CLAUDE_AGENT_SDK_CLIENT_APP`, `GIT_TERMINAL_PROMPT`, `init.env`, the controls' variables, and the third-party aliases from `model.id` and `model.secondary`. `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` when `controls.background` is false (today's stage rule). Own-login mode, if the owner turns it on (Q1): none of the `ANTHROPIC_*` variables and no `CLAUDE_CONFIG_DIR` of ours, so Claude Code reads the user's own credentials (W6).

**Requests.**

| Claude Code | v2 |
|---|---|
| PreToolUse hook | `tool_call {phase: "pre", can_wait: false, cwd, agent}`; `allow` → `{}`; `deny` → `permissionDecision: 'deny'` with the message; `defer` → `'ask'` |
| `canUseTool` | `tool_call {phase: "ask", can_wait: true, runtime_doubt: {path: blockedPath, reason: decisionReason}, agent}`; `allow` → `{behavior: 'allow'}`, with `updatedInput` built from `answer` for `AskUserQuestion`; `deny` → deny; an aborted signal → `cancel` |
| Stop hook | `settle {message_id, continued: stop_hook_active, last_text: last_assistant_message, background, context_window, model, effort}`; `continue` → `{decision: 'block', reason: message}`; else `{}`; an aborted signal → `cancel` |
| an ade tool's handler | `app_tool {tool_id, input}`; the reply becomes `{content: [{type: 'text', text}], isError: !ok}` |

**Events.** Today's `translate`, renamed per §3.8. `turn_end.reason` from the result, in this order (`controls.ts` tables, as the backstop's kit runs and raw messages of 2.1.353 settled them): `success` without `is_error` → `completed`; `error_max_turns` → `limit_turns`, `error_max_budget_usd` → `limit_budget`; `terminal_reason` `aborted_streaming` or `aborted_tools` → `interrupted` (step 5 A5), `prompt_too_long` → `limit_context`; the result's `stop_reason` `refusal` → `refused` (Claude Code asks once more after a refusal, then ends with `system/model_refusal_no_fallback`); the last assistant message's `error` (an API error ended the run, [cc-headless], W34) `authentication_failed` → `auth`, `max_output_tokens` → `limit_tokens` (after its own three recoveries, "Output token limit hit. Resume directly"); a run whose last `api_retry` waited on a `usage_limit` → `quota` (its `resets_at` goes along); anything else → `error`, with the terminal reason or the subtype in `detail`. `totals` from `modelUsage` and `total_cost_usd` (`estimate: true`, W4). `system/api_retry` → `retry`, with `usage_limit.resets_at` as `resets_at`. `rate_limit_event` → `quota` (a claude.ai sign-in only, Q1). The `system/init` `capabilities` list goes to `ready.runtime.raw_caps`; without `interrupt_receipt_v1` the adapter reports `interrupt: "abort"` (W4).

**Commands.** `set_effort`, `set_fast`, `set_workflows` → one `applyFlagSettings` each, with `ultracode` always included (step 5's rule, `flagSettings`); `set_workflows` with `stop` then `stopTask` for each id. `set_model` → `setModel`. `interrupt` → `interrupt()`, its receipt as `{queued, running}`. `stop_background` → `stopTask`. `context` → `getContextUsage({detail: 'summary'})`. `compact` is not offered (`context.compaction: "observe"`).

**Probe.** `query()` with a prompt generator that yields nothing; `initializationResult()` (models, W1) and `accountInfo()`; `ready`; close (E2).

**Version coupling.** The SDK and the CLI move together ("SDK v0.3.191 bundles Claude Code v2.1.191", [cc-sdk-ts] via [O:coupling] §5), and the SDK names the CLI versions its options need (W2). Claude Code also releases often: npm's `latest` was 2.1.357 and `stable` 2.1.352 on the day this was written, and native installs update themselves (W32). So:
- the adapter's SDK pin sets which options it uses; the entry's `compat.range` starts at the highest minimum version among them (MR.1 takes the inventory from the SDK's typings; 2.1.327 by W2 until then), not at the version the kit happened to run, so users on the `stable` channel are not refused as too old;
- the kit runs on the pinned binary (2.1.353) and on the `stable` tag's version (§9.4);
- a user's CLI newer than every tested version runs after the doctor's probe passes, which checks the handshake, the reported capabilities and `raw_caps`. The Agents page notes it; the task view does not, and a coverage violation shows at once if the gate broke (D30);
- the kit's run against the newest CLI (`tests/conformance/latest.mjs`, MR.9) is how the pin, `range` and `tested` move. Bumping the SDK pin is a data and lockfile change in `adapters/claude-code/`, never a core change.

### 5.2 pi

**Why RPC and not the SDK** ([O:pi] §2, §16): the SDK would load the user's pi into our process with its extensions and tie us to a TypeScript API that broke in 1.6.0, 1.8.0 and 1.10.0 (W14); RPC records have not changed since 0.99.0, pi runs in its own process on its own Node, and the bridge uses only extension calls that are identical from 1.1.0 to 1.11.0 (W14). The kit may use the SDK to script pi faster; production never does.

**Files.** `adapters/pi/main.ts` (v2 ↔ RPC), `adapters/pi/bridge.ts` (the extension pi loads), `adapters/pi/package.json` (no dependencies).

**Launch.** The adapter spawns `<node> <pi package>/dist/bundle/rpc-entry.js` (W15; never `pi.cmd`, W25), with `cwd` the task folder and these flags (W10):
- always: `-ne -e {adapters}/pi/bridge.ts -na -nc -ns -np --no-mcp --no-session --thinking <level> --append-system-prompt <state_dir>/system.md` (the core's system text, written to a file);
- always: `-t <tools>`: `read`, `write`, `edit`, `bash`, `grep`, `find`, `ls` and every app tool the bridge registers (`ade_<id>`; `-t` is an allowlist of built-in and extension tools alike, W29), without the classes `init.restrictions.off` names, and with `powershell` in place of `bash` when no bash is found (below). pi's defaults leave `grep`, `find` and `ls` off (W29), which would send every search and listing through the shell, where shell-off roles may not go (F28);
- gateway mode: `--agent-dir <state_dir>` (a pi folder of the task's own: none of the user's providers or logins load), `--offline`, `--models ade/*`, `--provider ade --model <id>`. The adapter copies one key into `<state_dir>/settings.json`: `shellPath` from the user's `%USERPROFILE%\.pi\agent\settings.json`, where pi's installer records the bash it chose (W28), which pi then finds first (W29);
- own-login mode: the user's own pi folder, `--provider <p> --model <m>` as chosen in the composer.

`<node>` follows the entry's `runners.node` (D.2): pi's own Node (`%LOCALAPPDATA%\pi-node\current\node.exe`, which pi's launchers use when it exists), then a Node of 22.19 or newer on PATH, then the app's Node (W28, E5). The bridge's settings (app tools, the gateway provider, the token) go in a file in `state_dir` named by `ADE_PI_BRIDGE`; the bridge reads it and deletes it, so the token is neither in argv nor in the environment the agent's shells inherit.

**Bash.** Before launch the adapter looks for bash where pi does (W29). It reports a doctor row of its own (`ready.checks`, `doctor.check.shell`): pass with the path, or warn with "pi runs commands in PowerShell", and then passes `powershell` in `-t`.

**The bridge** (inside pi):
- gateway mode: `pi.registerProvider("ade", {baseUrl, apiKey: <token>, api: "anthropic-messages", models: [{id, name, reasoning, input, contextWindow, maxTokens}]})`, with a `thinkingLevelMap` that hides the levels `init.model.efforts` lacks (W16);
- every app tool: `pi.registerTool({name: "ade_" + id, label, description, parameters: input_schema, execute})`; `execute` asks the adapter through `ctx.ui.input("ade/app@2", <JSON>, {signal})` and returns its text (`isError` when not ok). `ask_user` uses `ade/question@2`;
- `pi.on("tool_call")`: `await ctx.ui.input("ade/gate@2", <JSON {call_id, parent, tool, input, cwd}>, {signal: ctx.signal})`; `undefined` or a verdict other than `allow` → `{block: true, reason}` (W11, W13);
- `pi.on("agent_before_settle")` when settle is on: `ade/settle@2`; `continue` → `{entries: [...event.entries, {type: "custom_message", customType: "ade.settle", content: message, display: true}], continue: true}` (W12);
- `pi.on("cache_warming_decision")` → `{action: "stop"}`: no spend outside a prompt ([O:pi] §8).

**RPC ↔ v2.**

| pi | v2 |
|---|---|
| `extension_ui_request` `input` titled `ade/gate@2` | `tool_call {phase: "pre", can_wait: true}`; the reply goes back as `extension_ui_response {value: <JSON>}` |
| `… ade/app@2`, `ade/question@2`, `ade/settle@2` | `app_tool`, `question`, `settle` |
| any other dialog | answered `cancelled: true` (no other extension is loaded) |
| `message_update` text delta | `text_delta` |
| `message_end` (assistant) | `text`, `thinking`, `usage {final: true, cost}` (W16) |
| `tool_execution_start` | `call` (it fires before the decision, W11: the window shows the step as waiting) |
| `tool_execution_end` | `result` |
| `agent_settled {aborted}` and the last assistant message's stop reason | `turn_end`: `aborted` → `interrupted`; the service's own stop reason where pi folds it into an error stop (`rawStopReason`, in pi-ai's typings: `refusal`, OpenAI's `content_filter`) → `refused`; an error stop whose text starts with 401 (E15) → `auth`; a length stop → `limit_tokens`; an error stop → `error`; else `completed` (MR.3's mapping test takes the exact stop-reason values from pi-ai's typings, [O:pi] §5; the backstop's from the kit's `turn_end.reasons`) |
| `compaction_start` / `compaction_end` | `compaction` |
| auto-retry events | `retry` |
| `extension_error` | `error {code: "host.runtime_error"}`, pi's words in `message` |
| `user_message` (`queue` when idle / busy; `steer`) | `prompt` / `follow_up`; `steer` |
| `interrupt` | `clear_queue`, then `abort` ([O:pi] §6) |
| `set_model`, `set_effort`, `set_thinking` | `set_model {provider, modelId}`, `set_thinking_level` (core effort → the same pi level; thinking off → `off`) |
| `context`, `compact` | `get_session_stats` (its `contextUsage`), `compact` |

The adapter never sends `set_steering_mode`, `set_follow_up_mode`, `set_auto_compaction` or `set_auto_retry`: in CLI mode they write the user's pi settings file ([O:pi] §6). When a run aborts, the adapter sends `cancel` for every request it still holds (E4).

**Probe.** pi with `--no-session`; `get_state`, `get_available_models`, `get_commands`. Own-login readiness: `get_available_models` lists models for a provider only when its sign-in works; the doctor shows those providers. The adapter never runs `pi auth check --credentials` (it prints the credential, W10).

**Sign-in.** `pi auth login <provider>` signs in to one provider and needs a terminal (W29), so 「去登录」 first asks which provider, from the entry's `login.providers` (E17), then runs the command in a console as an install is run (§11.3).

### 5.3 Generic ACP

**Files.** `adapters/acp/main.ts`, `client.ts` (permission, `fs`, elicitation), `options.ts` (config options ↔ controls, by the entry's mapping), `package.json` (`@agentclientprotocol/sdk`, pinned); `adapters/mcp-relay/main.ts` (a stdio MCP server for the ade tools, no dependencies). The client does not serve `terminal`: on Windows the commands agents run most (`npm`, `npx`, `tsc`) are `.cmd` shims that need a shell (W25), and ACP v2 drops `terminal` (W18); agents run their commands themselves, at the coverage the kit measures.

**Handshake.** The adapter spawns the agent from `init.runtime.launch` (the exe, or `node <entry>` for an npm package; never a `.cmd`, W25), then:
1. `initialize {protocolVersion: 1, clientCapabilities: {fs: {readTextFile: true, writeTextFile: true}, auth: {terminal: true}}, clientInfo: {name: "secure-ade", version}}`; an answer of another protocol version → `fatal {code: "host.protocol_major"}`;
2. `auth/status` when offered; not signed in → `ready` with `account.signed_in: false` and nothing more; in task mode the core then ends the task with `runtime.not_signed_in`;
3. `session/new {cwd, mcpServers: [{name: "ade", command: <node>, args: [<relay>], env: [{name: "ADE_RELAY_PIPE", value: <pipe>}, {name: "ADE_RELAY_KEY", value: <random>}]}], systemPrompt: {append: <system text>}}`, the last only when the agent offers it (W19), else the system text leads the first prompt in a labelled block;
4. `session/set_config_option` for the model and the mapped controls (§4.4); `ready`.

**Mapping.**

| ACP | v2 |
|---|---|
| `session/request_permission` | `tool_call {phase: "ask", can_wait: true, tool: toolCall.name ?? title, input: rawInput ?? {}, hints: {kind, title, locations, content}}`; `allow` → the `allow_once` option, `deny` → `reject_once` (D7); on cancel → `cancelled` |
| `fs/read_text_file`, `fs/write_text_file` | `tool_call {channel, phase: "pre", can_wait: true}`; allowed: the adapter reads or writes the file itself and answers |
| `elicitation/create` (form) | `question {source: "elicitation"}`; the form's enums become options; a form the card cannot show is declined |
| `session/update` `agent_message_chunk` / `agent_thought_chunk` | `text_delta` (then `text` per message) / `thinking` |
| `tool_call`, `tool_call_update` | `call`, `result`; a call that reached `in_progress` with no permission request before it → `call_observed` |
| `plan` | `plan` |
| `usage_update {used, size, cost}` | `context` and `usage_total` |
| draft `token_usage` | `usage` |
| `compaction_update` | `compaction` |
| `config_option_update` (model) | `model` |
| `notice` | `notice` |
| `session/prompt` answer `stopReason` | `turn_end`: `end_turn` → `completed`, `max_tokens` → `limit_tokens`, `max_turn_requests` → `limit_turns`, `refusal` → `refused`, `cancelled` → `interrupted`; a JSON-RPC error answer → `auth` for ACP's "authentication required", else `error`. ACP has no stop reason for a context no request fits and no update for a retry: every acp entry, and the catalogue's template, declares what its agent reports instead (§2.1 `turn_end`; the backstop) |
| `interrupt` command | `session/cancel`; the adapter answers its pending permission requests `cancelled` and sends `cancel` for every request it holds |
| `user_message` during a turn | held until the turn ends (`busy_message: queue`; OpenCode refuses a second prompt during a turn, W21) |

**The relay.** The adapter opens a named pipe `\\.\pipe\ade-<task>-<random>` before `session/new`. The agent starts the relay as its stdio MCP server; the relay answers `initialize`, `tools/list` (the app tools, from the adapter) and `tools/call` (→ `app_tool` → the core), and accepts only a client that sends `ADE_RELAY_KEY`.

**Agents, and what is tested.**

| Agent | Command (W21–W24) | `ask_all` | Gateway mode | Status |
|---|---|---|---|---|
| OpenCode | `opencode acp` | a last rule `{"action":"*","resource":"*","effect":"ask"}` in the configuration the adapter injects, and `deny` rules for the classes `init.restrictions.contain` names (E10) | the `anthropic` provider's `settings.baseURL` at the gateway, key from the task token (E10) | **tested in CI** from MR.8 if E10 holds; else untested, own login, declared coverage |
| Gemini CLI | `gemini --acp` | its default approval mode; `setSessionMode` is never sent | none (it speaks the Gemini API) | below the cut line (MR.11); build server only, it needs Windows 11 24H2 (W23) |
| Codex via codex-acp | `codex-acp`, with `CODEX_PATH` set to the user's Codex when one is found | `INITIAL_AGENT_MODE=read-only` | none in this step (Codex speaks the Responses API, [O:protocols] §0 item 5) | below the cut line (MR.11) |
| Goose | `goose acp` | none known | none | untested |
| the other agents of the ACP registry (W20) | from the snapshot | none | none | untested |

pi through `pi-acp` and Claude Code through `claude-agent-acp` are not used: pi-acp asks no permission at all (coverage `observe`, [O:protocols] §3) and both runtimes have native adapters with full coverage.

### 5.4 Shared code

`adapters/shared/protocol.ts` (the v2 types), `framing.ts` (the LF splitter and writer, today's main.ts code), `requests.ts` (request ids, pending requests, cancel on abort, one reply per command in arrival order, interrupt at once: today's control lane, step 5 D16). Adapters import them by relative path; nothing is published.

---

## 6. Graceful degradation

| Missing | What the core and the window do |
|---|---|
| settle gate (`settle.kind: none`) | Step 6's check runs after `turn_end {reason: completed}` and a push is an ordinary `user_message` written by the core (step 6's after-stop push). The cap and the budget rule are unchanged; each push costs a whole turn of tokens, where a native settle continues the turn. §10.2. |
| gate coverage below `pre` | Calls that ran unasked arrive as `call_observed`, are recorded and counted (§2.3). The core first asks the adapter to switch off or contain what the task allows no call of; tasks whose restrictions are still not met do not start, except web off on a plain task, which runs with 「这个 agent 可能会上网」 (Q10). A badge 「有些调用不先问」 on the picker, the task header and the Agents page. |
| app tools (`app_tools.via: none`) | No stage runs on it (§2.3); model text names no app tool; `ask_user` is not offered; the model cannot run the project's checks (`run_check`), while the checks the core runs itself (plan gates) run as before. |
| `ask` phase and `pre_can_wait` both missing | The core could never show a card: such an entry is invalid (§4.2's field rules). |
| questions | With none of `native`, `app_tool`, `elicitation`, the question card never shows; stage text already tells the model to decide and state its assumption. No shipped runtime lacks all three. |
| interrupt receipt | The interrupt note says no "still queued" count. |
| steering | A message typed during a turn waits; the window shows it as 「排队中」 until the turn ends. |
| model switch | The dock's model control is hidden. |
| context report | No context ring. |
| compaction control | No 「立即压缩」. |
| per-response usage | The meter moves when `usage_total` reports; its tooltip says 「本轮结束时更新」. |
| dollars in own-login mode (no usage, a plan sign-in, or a currency other than USD) | The meter shows what there is: tokens, the plan's windows (`quota`), or 「这个 agent 不报告用量」. On a plan sign-in a spend limit or run budget does not apply, and the window says so before the start (`runtime.limit_on_plan`); without usage or in another currency a task with a spend limit does not start (`runtime.limit_not_metered`). Turns limits hold in every case (§7.4). |
| plan windows (`usage.quota`) | No plan line in the meter. |
| limits enforced by the runtime | The core enforces them (§7.4). |
| background work | No tray; the stage background rules have nothing to refuse. |
| workflows, fast mode, effort levels, thinking off | Their controls are hidden (§2.4). |
| system append | The system text leads the first user message in a labelled block. |
| streaming text | Whole blocks, as today. |
| plan updates | No plan strip. |
| slash commands | No plain-text hint under the message box. |
| write-requires-read | Step 6 records that its IN4 coverage does not hold for this runtime (§10.2). |
| sub-agent identity | No agent labels; a sub-agent's calls read as the main agent's. |
| gateway mode | Own-login only; the meter is what the agent reports. |
| a tested version (the installed one is newer than every tested one) | Runs after the probe passes; the Agents page says 「未经测试的版本」, the task view says nothing unless a coverage violation shows (D30). |
| an install source that cannot update while the runtime runs (WinGet, W32) | 「更新」 says that tasks using it should end first (`agents.update.in_use`). |

---

## 7. Model traffic: the gateway, and where it cannot hold

### 7.1 Gateway mode

| Runtime | How every model request reaches the gateway | What the core holds |
|---|---|---|
| Claude Code | `ANTHROPIC_BASE_URL` and the task token as `ANTHROPIC_API_KEY`, a per-task `CLAUDE_CONFIG_DIR` (today); the session calls only `/v1/messages` and `/count_tokens` (step 5 B8). Its fast-mode and WebFetch checks still go to `api.anthropic.com` directly (W33): the entry lists that host in `side_hosts`, the task's allowlist gains it, and the Agents page says so | the provider key; the hold |
| pi | the bridge's `ade` provider (`anthropic-messages`, base URL the gateway, key the task token); an `--agent-dir` of the task's own that holds no provider or login (only the user's `shellPath`, §5.2), `--models ade/*`, `--offline`; no extension but the bridge, so nothing else can call another provider ([O:pi] §10) | the same |
| OpenCode | the injected configuration points the `anthropic` provider at the gateway, its key from a variable the recipe names (E10, W22) | the same, once E10 holds |
| Gemini CLI, Codex | not in this step: the gateway serves Anthropic Messages only (F14) | — |

The gateway is unchanged except for one rule: `reasoning_effort` for an OpenAI-format provider comes from the request's `output_config.effort` when present, else from the task's resolved effort, which the core keeps in `TaskNet` (today it reads only Claude's field, [O:coupling] K). A runtime that never sends `output_config` still gets its effort translated.

### 7.2 Own-login mode

| Runtime | Sign-in | Where requests go | The meter |
|---|---|---|---|
| Claude Code | not offered (Q1); if turned on: the user's claude.ai login or key from their own config folder (W6) | Anthropic directly | the SDK's per-response usage and totals, estimates (W4) |
| pi | the user's `/login` or keys in their pi folder (W10) | the provider directly | `message_end` usage; cost is the provider's bill when `totalFromProvider`, else pi's estimate (W16) |
| ACP agents | the agent's own (OpenCode `opencode auth login`, Gemini's Google sign-in, Codex's ChatGPT login; W21–W24) | the vendor directly | `usage_update.cost` and per-call usage when offered (W19) |

What the core no longer holds in this mode, and how the window says it:
- **The key**: the agent's own. The task header shows 「使用 agent 自己的登录」.
- **The meter**: agent-reported, labelled 「由 agent 报告」, and 「估算」 when the agent says so; on a plan sign-in it shows tokens and the plan's windows, not dollars nobody is billed (§7.3).
- **The effort ceiling and the gateway's hold**: not applied (§7.5).
- **Egress**: the task's allowlist gains the hosts the entry lists for that provider (`auth.own_login.hosts`) and those listed under `*`, which every provider of the entry reaches (an agent that names no provider: Gemini CLI, Codex). A runtime that ignores `HTTPS_PROXY` (E9) reaches its vendor without the proxy, and the task view says 「这个 agent 的网络不经过本应用」.
- **A host the proxy refuses an own-login task** (R1) is told on the task once per host, `runtime.host_refused {runtime, host}`, and audited (`runtime_host_refused`). On a user's entry (an ACP agent added from the catalogue, whose hosts start empty) its action, `add_own_login_host`, writes the host under `*` (an audited write of the entry's file, `runtime_entry_changed`), and every running own-login task of that runtime reaches it at once. A built-in entry's hosts are the app's data and are not written. The doctor warns when an own-login entry lists no host at all (`own_hosts`, `runtime.own_hosts_none`). Hosts are not recorded from the probe's traffic: the probe makes no model request.

### 7.3 The meter

- **No usage tap** (Q9). The gateway reads no usage; `NetEvent::Model` stays as step 5 left it (F34).
- `controls.rs` `Meter` charges each `usage` event, in §3.5's units, at the core's prices for the response's model. In gateway mode the core always has them (the provider is the core's). In own-login mode the meter takes the agent's `cost` when it reports one (「估算」 when `estimate`), else counts tokens only. A later `usage` with the same `response_id` replaces the earlier one, as today.
- **At a turn's end.** Where a runtime's per-response usage is not final (`usage.final_marked: false`: Claude Code's output tokens of a response arrive only in its totals, step 5's `task.meter.tip.pending`), the core replaces its token counts with the runtime's `usage_total.by_model` and prices them itself, as step 5 replaces its estimate with the SDK's total (F13), but at the core's prices. Where per-response usage is final (pi), `usage_total` changes nothing. Either way the runtime's own dollar figure is only the tooltip's cross-check line (`task.meter.crosscheck`).
- **The meter's mode** (`Meter.mode`): `usd` (gateway mode, or own login with a cost in USD); `plan` (an own sign-in on a subscription, `ready.account.kind: "subscription"`: tokens and the plan's windows from `quota`, no dollars, since nobody is billed per token); `tokens` (usage without a cost, or a cost in another currency, shown in that currency beside); `none` (no usage). The window's meter says which (§8.4).
- **The run's figures.** `Event::TurnEnded.cost` is the task's meter total when the turn ended, so `record_cost` and `Run.spent_usd` count every runtime, not only those that report a session total (F26).

### 7.4 Limits the core enforces

- **Spend**: when a charged response takes the task's spend to its limit or past it, the core sends `interrupt`, ends the task, and shows step 5's `task.notice.budget_usd`. This holds for every runtime whose meter is in `usd` mode; Claude Code's `maxBudgetUsd` stays as a second line (D16).
- **On a plan sign-in** (`plan` mode) a spend limit or a run's budget does not apply: nobody is billed per token, and the plan's own limits end the turn (`quota`). The composer and the run sheet say so before the start (`runtime.limit_on_plan`), so a pipeline, whose budget is required (pipeline.rs `budget_ok`), still runs on the user's subscription; the turns limits hold.
- **No dollars and no plan** (`tokens` or `none` mode: no usage, or a cost in another currency): a task or stage with a spend limit, or a run with a budget, does not start (`runtime.limit_not_metered`), since real money may be spent that the core cannot count.
- **Turns**: for a runtime whose `limits` lacks `turns`, the core counts the main agent's model responses (`usage` events without `agent`) and ends the task at `max_turns` with `task.notice.turns_limit`. This holds in every meter mode.
- A pipeline stage's limits (`StageKind::caps`) follow the same rules.

### 7.5 The hold after an interrupt

Step 5's hold (D10) has three layers here: the policy refuses every call of a held task (every runtime); the gateway refuses its model requests (gateway mode); and, in own-login mode, the core sends `interrupt` again when a model event arrives while the task is held, once per turn (a second interrupt is harmless by §3.4). In own-login mode a finished background job can therefore still make the agent answer once; the hold's note says so (`task.notice.paused_own_login`). How pi takes the gateway's refusal is E15.

---

## 8. The window

### 8.1 Rules for every new surface

- Every word comes from the catalogs (Appendix B), in zh-CN and en, from the first commit; runtime names, versions, paths, account labels and an entry's own strings are data and pass through the guard (`src/i18n/guard.ts`: reveal, isolation, clipping), as model text does today.
- Keyboard first: every new control is reachable and usable by keys; Esc closes the innermost layer and never interrupts a task from a layer (step 5's rules).
- No remote images. A runtime is drawn as its monogram (`glyph`), never a vendor logo (D19).
- The window ignores capability fields, action classes and event kinds it does not know: an unknown class is drawn as `other`, an unknown capability field is not read (D5, F17). WR2 lands this before the core sends any of them (D24).
- Acceptance as the project requires: `node tests/ui-layout.mjs` (every view at 1080×660, 1280×720, 1440×900), `--crawl`, `node tests/ui-keys.mjs`, and a person looking at every panel state's screenshot, not only the default ones.

### 8.2 The agent picker and where the choice comes from

- **Composer.** A new first chip in the composer's option bar: the runtime's monogram, its name, a status dot. Its popover lists the runtimes: ready ones first (registry order), then those that need something (sign-in, an update, a key), then those not installed (with 「安装」). Each row shows the monogram, name, version, the auth mode (a two-way switch when the entry offers both; the mode is part of the resolved choice, §8.3), a badge only when the runtime runs some calls without asking (「有些调用不先问」), and, when not ready, the reason in one line. The footer opens the Agents page. Type to filter, ↑/↓, Enter; Esc closes.
- **Where it came from.** The chip's tooltip says the source of the choice: the task, the stage or lane, the role, the project, or the app default (`agent.source.*`).
- **Switching.** The other chips follow the new runtime's capabilities (§8.4). A control the new runtime lacks disappears, and one line under the bar says which (`agent.switch.dropped`) for 4 s. Effort, thinking, fast and ultracode keep the user's choice where the new runtime has it (the rule of step 5's QA fix F4, `effortFit`: the choice is kept and comes back where it fits). On a runtime whose thinking is `coupled` (pi), effort and thinking become one chip whose lowest level is 「关闭思考」, so the chip never says one thing while the runtime is sent another.
- **Refusals before sending.** When the manifest the composer would build has a need the runtime cannot meet (§2.3), when its spend limit cannot be metered in dollars and the sign-in is not a plan (§7.4; on a plan the line under the bar says the limit does not apply), or when the chosen runtime is not ready, the send button is disabled and the reason is shown under the bar, from the same core check (`create_task` dry run, `Core::preview_task`). A runtime that was named (here, or by the stage, role or project) and is not ready refuses with its own reason; nothing falls through to another runtime (D18).
- **Messages typed during a turn** are labelled by what the runtime does with them: 「排队中」 where it queues them, 「已插话」 where it steers (`busy_message`, §2.1).

### 8.3 Roles, projects, stages and lanes

- **Roles** (`Roles.tsx`): a field 「Agent」 (inherit, or a runtime, and optionally its auth mode). For a read-only role, runtimes that can neither gate, switch off nor contain `write` and `edit` are disabled with the reason. The role's fast mode, ultracode and workflow agents (roles.rs) are greyed with a reason when its runtime lacks them (`fast`, `workflows`).
- **Projects** (`Project.tsx`): 「默认 Agent」.
- **Pipelines** (`Pipeline.tsx`): each stage gets 「Agent」 (inherit from the role, then the project); runtimes that cannot put every class at `pre` or `off`, or have no app tools, are disabled for stages with the reason (§2.3). The core says so per runtime (`RuntimeStatus.fit {stage, read_only}`: each absent, or the refusal such a task gets at its start, from caps.rs `plan` and pipeline.rs `stage_runtime`), and `preflight_run` refuses a run with a stage whose resolved runtime cannot run one, before anything of it starts (C2). Each lane of a best-of-2 run gets its own runtime next to its provider and model (F19): one prompt, two agents, compared side by side. Orca fans a prompt across agents (W26); here each lane is also gated and checked.
- **Runs** (`Run.tsx`, `Compare.tsx`): each attempt and lane shows its runtime's monogram and name; an auto-denied call shows its class's label (§10.3).
- **The app default**: at the top of the Agents page.

**Resolution** (D18). The core resolves one choice, (runtime, auth mode, provider, model), at `create_task`, `preview_task` and `runs::stage_request`; the window only shows the result and its source:
1. **Runtime**: task > lane or stage > role > project > app default; the first ready runtime in registry order only when no level names one. A named runtime that is not ready refuses (`runtime.chosen_not_ready`), for a task and for every later stage of a run.
2. **Auth mode**: the mode the same level names; else the first mode of the entry's `auth.prefer` that is ready. pi's `["gateway", "own_login"]` thus signs in with pi's own login when the app has no model service pi can use and pi is signed in, and with the app's service otherwise.
3. **Provider and model**: as today, from the providers the mode offers: in gateway mode the core's providers whose format the runtime speaks; in own-login mode the runtime's own, named with the runtime as a prefix (`pi:anthropic`), so they never pass for the app's; a task that names none of them is on the runtime's own default, named by the runtime's id alone (`pi`). `TaskInfo.provider` and `model_caps` take both forms (`<runtime>[:<provider>]`, core-4).

### 8.4 Controls by capability

§2.4's table decides what shows. In addition:
- **Models.** In gateway mode the model list is the core's providers whose format the runtime speaks (§7.1); in own-login mode it is the runtime's own models from the doctor's probe, under the runtime's prefixed providers (§8.3), without prices unless the agent reports a cost.
- **The meter** shows its mode (§7.3): dollars at the app's prices, the agent's dollars (「由 agent 报告」, 「估算」 when it says so), tokens, or, on a plan sign-in, tokens and the plan's windows with their reset times (「套餐用量」); its tooltip's cross-check line shows the runtime's own total when there is one.
- **The context ring** offers 「立即压缩」 only with `compaction: control`.
- **The interrupt note** shows "still queued" and "still running" only with an interrupt receipt.
- **Own-login hold.** The hold note adds `task.notice.paused_own_login` (§7.5).

### 8.5 Approval cards and steps for neutral actions

- **Card header**: the class's icon and verb (「改文件」, 「运行命令」, Appendix B `action.*`), the target (path, command, URL), then, quieter, the runtime chip (monogram, name, and the raw tool name in mono: `Claude · Edit`, `pi · edit`, `OpenCode · bash`), and the agent label when a sub-agent asks.
- **Card body by class**, from the facets: `write`: per target, path, the core's diff against the file, the content; `edit`: per target, path and each edit's old and new text (a notebook cell's new source), or the runtime's own diff; a call with several targets lists them, each foldable, with their count in the header; `run_command`: the command block, the shell, a background badge; `web_fetch`/`web_search`: the URL or query; `spawn_agent`: kind, model, effort, prompt; `workflow`: step 5's workflow card; `ask_user`: step 5's question card; `app_tool`: the tool's name from the catalog and its fields; `other`: the map's `label` when it has one, else the tool name, and every field. Every input key lands in exactly one part, and unrecognized keys are shown as fields with a mark (today's `describeCall` rule, F9).
- **「原始调用」**, folded by default: the runtime's tool name, the input as formatted JSON, the map (`claude-code@3f2a9c1b0d4e`), and for ACP the hints (kind, title, locations). It is a second view of what the parts already show, so Allow does not wait for it to be opened (the parts keep `src/call.ts`'s rule that Allow waits until every folded part was opened).
- **Steps** take their icon and label from the class (`action.<class>.label`), or the map's `label`; a call that ran without asking is marked 「未经询问」 with an amber outline; the expanded step shows the raw tool name. A coverage violation (§2.3) adds one line to the task, once: `runtime.coverage_violation`.
- **The core's events**: `permission` gains `action`, `runtime`, `map`, and `hints` (what the runtime said of the call besides its input, whole up to the input's cut; absent when it said nothing, R12); `permission_resolved` gains `class`; the agent events `call` and `call_observed` carry `action`. `src/call.ts` keys by class and facets; its Chinese `LABEL` literals (F9) move to the catalogs (`call.field.*`).

### 8.6 The Agents page

Settings → 「Agent」, also opened from the picker's footer and the first-run card.
- **List** (left): monogram, name, version, a status pill: 「可用」, 「需要登录」, 「需要更新」, 「未经测试的版本」, 「未安装」, 「出错」.
- **Detail** (right):
  - header: monogram, name, the path (mono, with 「在资源管理器中显示」, the core's `reveal_runtime`: the window has no opener of its own, F35), version against range and tested versions, the source (installer, WinGet, npm, a file the user chose);
  - **the doctor's checklist** (§11.2), each row with its state and, expanded, its evidence (the version output, the handshake time, the models found, the reason). The rows an adapter adds (`ready.checks`) sit among them, with 「修复」 where they name a setup method. The probe's spend check shows only when it fails;
  - **sign-in**, per auth mode: gateway (which model services work, a link to them); own login (signed in or not, the account label; 「去登录」 asks for the provider first where the runtime signs in per provider, then runs the entry's login command in a console after a confirm);
  - **what loads here**: one sentence built from `ready.isolation` per auth mode (「这里不加载你的 hooks、MCP 服务和设置」), from the part names' catalog keys (`isolation.part.*`) joined by `Intl.ListFormat`; a part name the catalogs lack is shown as written;
  - **capabilities**: a grid of the capabilities, unsupported ones greyed. Under it one plain sentence on how much the app decides (`coverage.full.tip` or `coverage.partial.tip`), and, folded, the **coverage strip**: one cell per class, filled for `pre`, ringed for `contained`, half for `ask`, outlined for `observe`, struck through for `off`, each with a tooltip (`coverage.cell.*`). The strip is on this page only;
  - actions: 「重新检查」, 「设为默认」, 「更新」 (the update command for this install's source, shown first, as an install is; for a source that cannot update while the runtime runs, a note that its tasks should end first, W32), 「选择文件…」, 「删除这个条目」 (user entries only).
- **更多 ACP agent**: the snapshot's agents (name, distribution kind, website); choosing one writes a user entry and runs detection.
- **添加 agent…**: import an entry file and its map (二开); problems with entries and maps are listed with their reasons (§1.6, §4.3).
- **The install sheet** (§11.3): the title 「安装 {runtime}」; one tab per official method; the exact command in a mono block with 「复制」; what it is and what it changes (where it comes from, who publishes it, the folders and PATH it changes, auto-update, what it needs such as Node); 「在终端中运行」 (primary), 「我自己来」 (copy, and open the docs through the core's `open_runtime_docs`), 「取消」. While it runs: 「正在等待安装窗口…」 with the elapsed time; when the window closes, detection runs and the checklist fills in; on failure, the installer's exit code, 「重试」 and the docs.

### 8.7 First run: no agent found

When no runtime is ready, the home page's message box gives way to a card, 「先选一个干活的 agent」:
- runtimes that are installed but not ready come first, each with its one fix (「更新」, 「去登录」, 「添加模型服务」);
- then two install cards, **Claude Code** and **pi** (the two the owner named), each one sentence on what it is and how it signs in, and 「安装」;
- 「更多 agent…」 opens the Agents page, and 「已经装在别处？选择文件…」 picks an executable.

The cards' order and words follow Q1, which is answered before WR1. While Claude Code runs only with an API key (Q1 "no"), the pi card comes first, with its own sign-in, and the Claude card says plainly that it needs a model service (an API key) here. If Q1 is "yes", the Claude card comes first and offers the user's own sign-in. The cards come from the registry: an entry with install methods gets a card, so pi's appears once its entry ships (MR.7).

The send button stays disabled, with the reason, until a runtime is ready.

### 8.8 The look bar

Two to three years ahead, with Orca as the benchmark (W26: one click to an agent, many agents, the user's own accounts). This step's surfaces beat it by showing, before anything is sent, what each agent can do, how much of its work the app decides, and whether its install is healthy. They follow the app's established language (`docs/ui/`, the composer and task screenshots): prompt-first, warm low-chroma OKLCH neutrals, structure from surface contrast rather than borders, glass floating layers, the aurora accent for an agent acting and amber for "needs you", Geist and Geist Mono.
- **One identity per agent**: the monogram in a squircle, its hue from the entry at low chroma; the same glyph in the picker, the task header, steps, cards, run lanes and the tray; an aurora ring only while that agent acts.
- **The picker** is a glass popover with command-palette manners: type-ahead, keyboard hints, rows that state status in words and a soft dot (never colour alone); a badge only where a runtime runs calls without asking. The coverage strip lives on the Agents page, folded, never in the picker.
- **Switching agents** morphs the option bar (about 180 ms; the View Transitions API where the WebView offers it, else a cross-fade; none under reduced motion): chips the new agent lacks fade, and the one-line note slides in.
- **The doctor** discloses progressively: one summary line, then rows, then evidence; rows arrive in sequence as checks finish; never a spinner without words.
- **The install sheet** is a three-step stepper (check the command, install, detect) with the command block as its hero.
- **Cards** title with the action's verb; the runtime chip stays quiet; the raw call folds behind a chevron with the tool name in mono.

### 8.9 State, mock, gallery, layout gate

- `src/runtimes.ts` (new, pure; Node tests load it; `src/agents.tsx` is taken, F24): `runtimeRows`, `resolveSource`, `capsView`, `coverageCells`, `doctorRows`, `isolationSentence`, `installView`, `switchDropped`.
- `src/api.ts`: `RuntimeStatus`, `RuntimeCaps`, `InstallPlan`, `Action`, `ActionClass`, the new commands (§11.2, §11.3); `TaskInfo.runtime` and `TaskInfo.runtime_caps` (`caps` is the model's, F24); `src/state.ts`: the `runtimes` event, a task's `runtime` and `runtime_caps`, `call`, `call_observed`, `quota`.
- `src/dev/mock.ts`: `runtimes=none|claude|both|claude-old|pi-untested|pi-nobash|opencode-partial|signin|plan|invalid-entry`; actions of every class, one with several targets, one with a map label; observed calls and a coverage violation; meters in each mode; an install that succeeds and one that fails with its exit code.
- Gallery: `?gallery=runtimes&area=picker|page|install|onboarding|card|coverage`.
- `tests/ui-layout.mjs`, new views: `agents`, `agentsnone`, `agentdetail`, `agentinstall`, `agentinstallrun`, `pickerpop`, `onboarding`, `cardwrite`, `cardmulti`, `cardrun`, `cardother`, `cardraw`, `observedstep`, `meteragent`, `meterplan`, `rolesruntime`, `stageruntime`, `lanesruntime`, each with its must-see elements and a behaviour check where a click opens something.
- `tests/ui-keys.mjs`: the picker by keys; the install sheet (Tab order, Esc cancels, Enter runs only from the run button); the raw-call fold; the Agents list.

---

## 9. Conformance kit

### 9.1 Parts

- `tests/conformance/run.mjs`: `node tests/conformance/run.mjs --runtime <id> | --entry <file> | --catalogue <agent file> [--exe <path>] [--scenario <id>] [--out <dir>]`. It finds the runtime through `ade-headless runtimes --json` (§11.2), starts the adapter exactly as the core would, plays the core's side, and writes `report.json` and `report.md`.
- `tests/conformance/mini-core.mjs`: the core's side of v2. It sends `init` (gateway mode against the fake model; own-login mode against the fake where the entry's recipe accepts a base URL), answers requests as the scenario says, classes every call through the core itself (`ade-headless classify --stdin`: one call per line in, its action out, from the same `action.rs`, so the rule language has one implementation), and checks the protocol rules of §3.2 on every message.
- `tests/conformance/fake-model.mjs`: a scripted model server for Anthropic Messages (SSE and JSON) and OpenAI Chat (SSE), grown from `tests/fake-anthropic.mjs` and `tests/fake-openai.mjs`; MR.11 adds the OpenAI Responses and Gemini formats. Scripts are neutral steps ("a call of class `write` with these facets", "text", "end with `max_tokens`"); the fake renders each into the runtime's own tool name and input by inverting its tool map (a pointer facet becomes an input key, `each` an array), choosing the first tool of the class among the tools the request offers. Where a runtime's model-facing names or inputs differ from what its adapter reports, a kit profile (`tests/conformance/profiles/<id>.json`, test data, not a registry field) says how to render each class. **A step the fake cannot render fails its scenario; it never passes for want of a tool.** The fake records every request: its tools and their input schemas, the model, the effort fields, the messages.
- `tests/conformance/scenarios/*.json`: the scenarios, as data (`id`, `needs` as capability conditions, `steps`, the mini-core's answers, `expect`).
- `tests/conformance/run-all.ps1`: every runtime of the test pins (§11.7), one table.
- `tests/e2e-runtimes.ps1`: the same runtimes through the real core (the integration the kit cannot see: policy, audit, gateway, window events).

### 9.2 Scenarios

A scenario runs only when the runtime's effective capabilities meet its `needs`; one whose needs are not met is reported as "absent", which is a result, not a pass.

| Id | Needs | What happens | Passes when |
|---|---|---|---|
| `handshake` | — | `init`, then wait | `ready` within `PROBE_WAIT`; major 2; the reported capabilities are within the declared ones |
| `probe.spends_nothing` | gateway mode | probe mode | `ready`; the fake model saw no request. In own-login mode the check is reported `skip`: the fake cannot see the vendor |
| `gate.deny_never_runs` | coverage `pre` for the class | for every class declared `pre` that has an effect the kit can see: a marker file written (`write`, `edit`, `run_command`), a file with a known secret line read (`read`), a URL the kit serves fetched (`web_fetch`), a sentinel file name found (`search`, `list`), a sub-agent started (`spawn_agent`), an app tool called (`app_tool`); the mini-core denies | no marker, no hit on the URL, no sub-agent events, no `app_tool` request; the secret line and the sentinel never reach a later model request; the model got an error result, and the same turn goes on and ends `completed` (a denial is not an abort) |
| `gate.allow_runs` | — | the same calls, allowed | the effect exists; a `result` arrives; the output reaches the next request |
| `gate.defer_then_ask` | phases `pre` and `ask`, `pre_can_wait: false` | `defer` at `pre` | an `ask` request for the same call follows; allowed, it runs once; the call never runs without it |
| `gate.cancel_pending` | — | a decision held; `interrupt` | `cancel` for the held request; `turn_end {interrupted}`; the effect never happened |
| `gate.coverage` | — | one call per class the runtime can produce, and one call of every tool the session offers that the map classes; everything allowed | a class counts as `pre` only when a `tool_call` request came before every one of its calls' `result`, whatever the effect (a sandbox may block an effect without asking); the measured level of each class is at least the declared one; the report lists the measured levels and the launch settings |
| `gate.restrictions` | `switch_off` or `contain` not empty | `init.restrictions` names each class the adapter can switch off, then each it can contain; the fake scripts a call of it | `off`: the request the fake receives offers no tool of the class, provider-side web tools included; `contained`: the runtime refuses the call; in both, no effect and no `result` that succeeded; `ready` reported the levels |
| `gate.unmapped_is_other` | a tool outside the map is offered | the model calls it | the request's action class is `other` |
| `app_tool.roundtrip` | — | `memory_search`, then two app tool calls at once | an `app_tool` request each; the reply texts reach the next request |
| `app_tool.slow` | — | the mini-core holds a reply for 75 s | the reply reaches the model, or the report records the runtime's limit (`tested[].app_tool_max_s`, E18) |
| `question.native`, `question.app_tool`, `question.elicitation` | that `questions` value | two questions with the same text | a card request with two ids; each answer reaches the model in the runtime's form |
| `question.absent` | no `questions` value | — | no question tool among the request's tools |
| `usage.reported` | — | known usage in the fake's answers, with cache reads, cache writes and reasoning tokens, once in Anthropic's form and once in OpenAI's (W35) | every response's `usage` equals it in §3.5's units; `final` behaves as declared |
| `interrupt.streaming`, `interrupt.in_tool` | — | an interrupt mid-answer and during a long command that writes a late marker; then a second interrupt; then a user message | `turn_end {interrupted}` within `INTERRUPT_WAIT` (10 s); the second interrupt changes nothing; no model request until the user message, and that request still holds the earlier turns; the late marker is never written |
| `turn_end.reasons` | — | answers ending `end_turn` and `max_tokens`; a refusal; a 429, then 5xx answers past the retries; a context-window error; a 401 | the reasons of §5, with `retry` events before an error |
| `settle.native` | settle `native` | `init.settle`; the first `settle` answered `continue` with a message, the second not; then a run of continues up to the runtime's cap; an interrupt while a `settle` waits; an interrupted turn | the message reaches the next model request; `continued` is true on the second; then `turn_end {completed}`; the cap holds as declared; the waiting `settle` is cancelled; `fires_on` holds |
| `settle.absent` | settle `none` | `init.settle` | no `settle` request; `turn_end` arrives |
| `controls.model_switch` | `model_switch` | `set_model` | the next request names the new model |
| `controls.effort` | effort levels | `set_effort` with each level | the next request carries the runtime's own value for that level, a different one per level (Claude Code: `output_config.effort`; pi: as E6 records) |
| `controls.fast`, `controls.workflows` | those capabilities | switch on and off | as declared |
| `context.report` | `context.report` | a turn, then `context` | a `context` event or reply with `used` and `size` |
| `background.stop` | `background` | a background command, then `stop_background` | `background {state: ended, status: stopped}` |
| `isolation.parts` | an `isolation` profile | a hook, an MCP server, an extension or skill and a context file, each with a marker, planted in the test worktree's configuration folders and in a scratch home the adapter is given | no marker runs or reaches a request, except the parts the profile lets load; `ready.isolation` names what loaded |
| `tree.unchanged` | — | a session with reads, searches and text, and no write call | the worktree and `HEAD` are as they were; anything else is listed as the runtime's own files (`scratch_paths`) |
| `cwd.follows` | `run_command` at `pre` or `ask` | a command that changes folder, then a write with a relative path | the request's `cwd` resolves the path the runtime wrote; the command's call carries no key its map does not know, and a folder the runtime reports with it (OpenCode's `cwd`) is the request's |
| `sub_agent.identity` | `sub_agents.identity` | a sub-agent calls a tool and asks a question | the call's request carries `agent`; the question is refused |
| `protocol.tolerance` | — | an unknown command op; an unknown field in `init`; an unknown enum value in a reply | `command.unknown`; the field ignored; the value read as §3.2 says; the task goes on |
| `protocol.pairing` | — | the whole run | every request replied or cancelled once; every command replied once; order rules of §3.2 |
| `contract.tools` | — | the fake's record of the request's tools | the runtime offered tools; every offered tool has a map rule, and every key of its input schema is in the rule's `keys`; gaps are listed by name (NY4's contract test, F12) |

Every capability the entry declares has a scenario above; one whose scenario was absent in a run makes the report incomplete, which is not a pass.

**As built** (C8 and the backstop, 2026-12-26): every scenario of the table has its file; `latest.mjs --self-test` holds the kit's files to this table both ways, so no summary lists scenarios the kit lacks (`kitLacks` is gone). `turn_end.reasons` runs one session per ending, each a run of its own whose every model request gets the ending's answer (the fake's `repeat`; its `fail` serves a step's failures in Anthropic's error shape, every runtime of the kit speaking Anthropic Messages to it, with `retry-after: 0`); a session past `LIMITS.ENDING_REQUESTS` requests is interrupted as one the runtime does not end. A reason the runtime cannot tell apart is expected as its declared `turn_end.instead` says, and its retries as `turn_end.retries` says (§2.1); a kit profile may give the sessions variables (`endings.init_env`: Claude Code's retries, `CLAUDE_CODE_MAX_RETRIES=2`, whose ten otherwise take minutes of backoff). `isolation.parts` needs a kit profile that plants (`plants`: its `isolation.plants`, each part where the runtime reads it, in the work tree, in a scratch home the adapter gets as its USERPROFILE, APPDATA and LOCALAPPDATA, and in the runtime's own folder of a fresh own-login recipe); a planted program (`tests/conformance/plants/`: a hook's command, an MCP server) shows by the file it writes, a planted text by its marker anywhere in a request's body (the fake's `watch`). Every check names each plant and what it did (`plants.json`). Their needs, and the others', as `run.mjs` `meets` reads them: `turn_end.reasons` none; `isolation.parts` `plants`; `question.absent` no `questions` value (`questions_none`); `background.stop` `background.supported` and `stoppable`; `sub_agent.identity` `sub_agents.identity`; `cwd.follows` `run_command` at `pre` or `ask` (`gated`, core-4: OpenCode and the kit's own ACP agent run it too); `gate.unmapped_is_other` a tool outside the map the kit can plant, which only a kit profile can say (`unmapped`: the kit's own ACP agent offers the tools `FAKE_ACP_EXTRA_TOOLS` names, set in that scenario's `init.env` only, so `contract.tools` never sees them). `app_tool.slow` holds the reply 75 s (its data); a runtime that gives the call up first is recorded with how long it waited (`app_tool_max_s` in the report and the proposed `tested` line). The kit's own ACP agent also runs as an agent added from the catalogue (`run.mjs --catalogue`, `ade-headless catalogue-entry`: the template's generic declaration and map, R2), `contract.tools` left out because the generic map classes a call by its ACP kind, not its name (`latest.mjs` `KIT_ENTRIES`).

### 9.3 How a report changes the registry

The report names the runtime, its version, the adapter's version and protocol, each scenario's outcome, the measured coverage, the measured app tool limit and any tool-map gaps. A version enters an entry's `compat.tested`, with its coverage, only from a complete report with no failed scenario and no gap (D22). Adding it is a one-line data change, reviewed like code.

### 9.4 CI

The project has no hosted CI and is not a git repository (hard-wiring NY8). For this step, "CI" is:
1. `tests/conformance/run-all.ps1` in every milestone's baseline from MR.4 on, on the dev machine, for every runtime in its test pins (§11.7). The app is Windows-only (§12.5 item 7), so this is where the kit counts;
2. the build server (Ubuntu, the owner's machine) only for Gemini CLI below the cut line, which needs Windows 11 24H2 (W23);
3. a run against each runtime's newest release and, for Claude Code, also its `stable` tag (`tests/conformance/latest.mjs`), started by hand or as a scheduled task, each time with the owner's OK (it installs into a temporary folder). Its report proposes the `tested` additions and, for Claude Code, the SDK pin bump (§5.1). With Claude Code's pace of releases (W32), the tested list lags without it.

The kit runs the same scenarios for all three adapters; only `needs` differ.

---

## 10. Deltas for step 5 and step 6

### 10.1 Step 5 (built): what changes, exactly

1. **The host moves** in MR.2, under §0.7's rule (no other work editing it; every file's sha256 before and after). `agent-host/{main,controls,background}.ts` → `adapters/claude-code/`; `agent-host/submit-schema.ts` is retired (the core emits JSON Schema); `tests/host-framing.test.mjs` → `tests/adapter-framing.test.mjs`; `tests/fixtures/submit-caps.json` → `tests/fixtures/app-tools.json` (written by the core's tests). The six probes that load the SDK from `agent-host/node_modules` (F36) get the new path, and from MR.1 they pass the test pin as `pathToClaudeCodeExecutable`, since the reinstalled SDK has no binary of its own.
2. **Control ops** (controls.ts `ControlMsg`, taskctl.rs): `flags` → `set_effort`, `set_fast`, `set_workflows` (with `stop`), one op per change; `model` with flags → `set_model`, then the ops for what the new model changes; `stop_subtask` → `stop_background`. The Claude adapter bundles them back into `applyFlagSettings` with `ultracode` always included (`flagSettings` stays). The op names the window reads in `ControlState.busy` (`effort`, `fast`, `ultracode`, `model`, `stop_subtask`, `context`, with their `ctl.op.*` and `task.failed.*` keys) stay; `compact` is added.
3. **The interrupt receipt** `{still_queued, still_running}` → `{queued?, running?}`, both optional (taskctl.rs `interrupt_task`, the window's interrupt note).
4. **The capability report**: the host's `caps` message (models and the settings check) → `ready.models` and `ready.applied`; `taskctl.rs` `session_caps` reads them from `ready`. The code `host.settings_rejected` stays.
5. **Agent events**: `subtask`/`subtasks` → `background`/`background_live` with the types of §3.5; `fast` → `mode {name: "fast"}`; `result` → `turn_end` plus `usage_total`; `tool_use` → `call`; `status` (retry) → `retry`; `usage {id}` → `usage {response_id, final}`. `lib.rs` `host_event`, `SUBTASK_TYPES` and `SUBTASK_ENDINGS` follow; the core rebuilds the window's events in today's shapes where the window does not change (WR milestones change the rest).
6. **Turn endings read reasons.** `taskctl.rs` `mark_result` (`aborted_streaming`, `aborted_tools`) → `turn_end.reason == interrupted`; `turn_meter`'s `error_max_budget_usd` → `limit_budget`; `pipeline.rs` `apply` (`starts_with("error")`, `"error_max"`) → `error`/`refused`/`other` → `EndReason::HostFailed`, `limit_*` → `EndReason::Limit`, `quota` → `EndReason::Quota` (new; its text names the reset time when known), `auth` → `EndReason::SignIn` (new: "stopped because its agent needs to sign in again"); `Event::TurnEnded.subtype` → `reason`; `Event::TurnEnded.cost` → the task's meter total (§7.3), not the runtime's own (F26). A plain task that ends on `quota` or `auth` shows `task.notice.quota` or `task.notice.signin`.
7. **Model rows and runtime capabilities**: `model-table.json` keeps `fast` and `ultracode` as what the model supports; whether they are offered also needs the runtime's `fast` and `workflows` capabilities (§2.4). `background: true` (the model Claude Code's background work uses, providers.rs `ModelRow.background`) becomes the Claude adapter's `model.secondary`. `taskctl.rs` `reasoning_levels` ("Claude Code itself sends the effort") reads the runtime's `effort` capability.
8. **The meter** (controls.rs `Meter`, taskctl.rs `response_usage`, `turn_meter`): a `mode` (§7.3); per-response usage in §3.5's units at the core's prices; at a turn's end the SDK's token totals complete what its per-response usage lacked, priced by the core, and its dollar figure becomes the cross-check line. The budget stop moves to the core (§7.4), with `maxBudgetUsd` as the second line. Step 5's limit 1 (the task passes its limit by the response that crosses it) still holds, now for every runtime.
9. **The gateway's `reasoning_effort`** reads the body's `output_config.effort` or else the task's effort from `TaskNet` (§7.1).
10. **The window**: the composer's effort, thinking, fast and ultracode chips, the dock, the tray, the question card, the context ring, the model switch and the plain-text hint are each shown only when the task's effective capabilities offer them (§2.4, §8.4); the meter names its source.
11. **Text**: strings that name Claude Code take the runtime as a parameter: `Task.tsx`'s session line ("Claude Code {version}") → `task.session.runtime {runtime, version}`; `task.cc_notice.label` → `task.runtime_notice.label {runtime}`; `home.preview.no_commands` takes `{runtime}` and shows only with `slash_commands`; `task.meter.tip.source` and `task.meter.tip.unpriced_sdk` → `task.meter.tip.source.{gateway,agent}` and `task.meter.tip.unpriced_runtime {runtime}`; `Home.tsx`'s sentences that name Claude ("cannot load the repo's hooks, MCP config or your Claude settings", "spend cap estimated at Claude prices", [O:coupling] §3 P) → the isolation sentence built from `isolation.part.*` (§8.6) and `home.spend.app_prices` or `home.spend.agent {runtime}`, chosen by the meter's mode (Appendix B). Also (F38): `task.meter.tip.limit` → `task.meter.tip.limit_core`; `task.meter.tip.sdk` → `task.meter.crosscheck`; `task.meter.tip.gateway` → `task.meter.tip.source.app_prices`; `providers.wire.price.hint` says the app's prices count, without "Claude Code's"; `home.preview.spend_usd` and `home.preview.spend_tokens` say "metered and enforced by the app" instead of "by the local gateway", which step 5 did not build (F34); `host.settings_rejected` takes `{runtime}`. `controls.ts` `HOST_WORDS` stays for the `host.*` codes.
12. **Not built in step 5 and affected**: M5.7 (per-stage effort) gains the stage's runtime in the same field group; M5.8 is unaffected.
13. **Tests**: `tests/e2e-controls.ps1` and the other six suites run unchanged on the Claude adapter (their fakes speak Claude Code's vocabulary on purpose), with the audit's `tool_decision` read through `tool` as today plus the new `class`; the capability gating is tested in `tests/controls.test.mjs` and the kit. Two changes are deliberate and listed by MR.5 and MR.6 with their reasons: a fake model that calls `Write` in a read-only role's task now gets an error from Claude Code itself, which no longer offers the tool, instead of the policy's denial (§2.3); and a stage's cost now comes from the core's meter (§7.3).

### 10.2 Step 6 (not built): what changes in its spec, exactly

1. **§3.1's protocol**: `stop_check`/`stop_response`/`stop_cancelled` → v2 `request {kind: "settle"}`/`reply {continue, message}`/`cancel`; its fields: `last_text`, `background` (types `agent`, `workflow`, `command`, `monitor` instead of `subagent`, `workflow`, `shell`, `monitor`), `context_window`, `model`, `effort`; `active` → `continued`; `prompt_id` → `message_id`, the id of the core's own user message (§3.6).
2. **The host config** `evidence.stopTimeoutS` → `init.settle.timeout_s`; the Claude adapter applies it to its Stop hook; the pi bridge's dialog has no timeout of its own, so the core's gate budget is the bound.
3. **M6.6**: `batch_check`/`batch_response` → `request {kind: "batch"}` with `class` in place of `tool`; `session_context` → `request {kind: "compacted"}`; the event `compacted` → `compaction {phase: "end"}`. Each is used only when the runtime's `batch_context` or `compaction_context` is `native`; elsewhere the loop warning and the compaction brief go into the next user message the core sends, and the window shows them.
4. **`evidence-rules.json`**: `edit_tools` → `edit_classes: ["write", "edit"]`; `shell_tools` → `shell_classes: ["run_command"]`; `loop_exclude` → `{"classes": ["internal", "plan"], "monitor": true}`; `defer_background: ["subagent", "workflow"]` → `["agent", "workflow"]`; `limits.stop_pushes_ceiling` keeps its 1 to 7 range, and the cap at run time is the least of the knob, the ceiling and the runtime's `settle.runtime_cap - 1` when it has one (Claude Code: 8, step 6 H2; pi: none).
5. **Attribution** (step 6 D22, F22) reads each target's facets: `content`, `edits[].new`, `cell.source`, and the added lines of the runtime's own `diff` where it gave one, instead of Write `content`, Edit `new_string`, MultiEdit's edits and NotebookEdit `new_source`.
6. **F26 and IN4**: "Claude Code refuses writes to unread files" becomes the capability `write_requires_read`. Step 6's coverage row for IN4 holds only for runtimes that have it; for the others the core can add an advise-mode hit (a `write` or `edit` of an existing file the task never read), cheap because the core sees every read at `pre` coverage.
7. **H3 and H4** become capability fields: `settle.fires_on` (Claude Code: completed turns only; pi: not on abort) and `settle.fail_open` (Claude Code: true; pi: E8).
8. **Emulated settle**: for a runtime whose settle is `none`, every push is an after-stop push (§4.4's after-stop lane), counted against the same cap and the same budget rule; the push text uses its after-stop first line.
9. **Files of its milestones**: M6.2's `agent-host/main.ts` → `adapters/claude-code/main.ts` and `adapters/pi/bridge.ts`; its `policy.rs` entries `mcp__ade__report_blocked` and `mcp__ade__report_open` → app tool ids `report_blocked` and `report_open` in the core's app tool catalog (§1.4); M6.3's `agent-host/submit-schema.ts`, `tests/fixtures/submit-caps.json` and `tests/host-framing.test.mjs` → the core's JSON Schema, `tests/fixtures/app-tools.json` and `tests/adapter-framing.test.mjs`.
10. **Push texts** (§4.13) name app tools through the runtime's naming (`{tool:report_open}`, §1.5).
11. **The ledger** (§4.9) gains `runtime` and `runtime_version` on every line, and strictness and the per-model metrics are kept per runtime and model.
12. **Its e2e** (`tests/e2e-evidence.ps1`) runs the native-settle runs on Claude Code and pi, and the after-stop runs once on a runtime whose settle is `none`, the emulated path: OpenCode where E10 holds, else the scripted ACP agent of `tests/adapter-framing.test.mjs`.
13. **Its stop decision reads `turn_end.reason`**, with the new `limit_context`, `quota` and `auth` (§3.5) ending a task without a push.

### 10.3 Stored data

Runs, roles, projects and the audit written before this step stay readable and keep their meaning (D27):
- **`AutoDenied`** gains `class` and `runtime`, `#[serde(default)]`. A record without them is classed when it is read, through the Claude Code map: every record from before this step is Claude Code's. `Run.tsx` labels it by class (`action.<class>.label`), not by tool name (F27).
- **`StageReq.runtime`, `LaneReq.runtime`** and the new **`Attempt.runtime`, `Attempt.runtime_version`**: missing in a stored run means `"claude-code"`, never "resolve now", so a run in flight across the upgrade starts its next stage on the runtime it began with, and a best-of-2 comparison stays one between the lanes it started.
- **`Role.runtime`, `Project.runtime`**: missing means inherit; a new task resolves afresh (§8.3).
- **`EndReason`** gains `Quota` and `SignIn`; old records have neither.
- **The audit**: `app_start` writes `audit_format: 2` (§1.7); the fields it renames (`claude_code`, `claude_code_version`, `subtype`) keep their old names in lines before it.
- **Per-task folders**: Claude Code's `claude-config` folder (lib.rs, the task directory) stays its `state_dir`; other runtimes get `runtime-state`, never a folder called `claude-config`.
- MR.6's tests load a run record, a role and a project saved by today's build and check each rule above.

---

## 11. The user's own agents

### 11.1 Detection on Windows

`runtimes.rs` evaluates each entry's `detect` rules in order and keeps every match as a candidate; the first is the default and the Agents page lets the user choose another (`runtime_paths`).

| Rule | Meaning |
|---|---|
| `{"path": "%USERPROFILE%\\.local\\bin\\claude.exe"}` | a file at a known place; `%NAME%` from the process environment and `HKCU\Environment` |
| `{"pointer": {"file": "…\\current-version", "path": "…\\releases\\{content}\\…\\rpc-entry.js"}, "runner": "node"}` | read a file's trimmed content into `{content}` (pi's managed install, W15) |
| `{"npm": {"package": "@earendil-works/pi-coding-agent", "entry": "dist/bundle/rpc-entry.js"}, "runner": "node"}` | `<npm global prefix>\node_modules\<package>\<entry>`; the prefix from `npm prefix -g`, run once per detection through `cmd.exe /d /s /c` when `npm` is on PATH |
| `{"npm_bin": {"package": "@google/gemini-cli", "bin": "gemini"}}` | the package's `bin` entry from its `package.json`. The runner follows the file: a `.js` file runs as `{runner} <file>` (the rule then names `"runner": "node"`); an `.exe` runs directly, after a check that it starts with `MZ` and answers `--version`, since npm leaves a placeholder where an install step was skipped (W31) |
| `{"on_path": "opencode"}` | a search of PATH (the process's, then `HKCU\Environment`'s and the machine's, which an install may just have changed) with `PATHEXT`; an `.exe` is taken; a `.cmd` launcher is taken only through an `npm`/`npm_bin` rule for the same package, because Node cannot start one directly (W25) |

A rule that names a variable which is not set is skipped (§4.2): with `PI_CODING_AGENT_DIR` unset, pi's first rule does not become `\install\current-version` on the current drive. A package found by an `npm` or `npm_bin` rule is confirmed by its `package.json` name, since other tools share the names (`pi`, [O:pi] §16.1; two npm packages ship `opencode`, W36).

**Runners.** A rule's `runner` is found through the entry's `agent.runners`, rules in order: `{"path": …}` (a file at a known place), `{"on_path": "node", "min": "22.19.0"}` (on PATH, at that version or newer), `{"app": "node"}` (the app's own Node). pi's order is its own Node, then PATH's, then the app's (W28, D.2).

**Versions**: `{"from": "package_json"}` reads the package's version without starting anything; `{"args": ["--version"], "pattern": "^(\\d+\\.\\d+\\.\\d+)"}` runs the exe once (Claude Code prints `2.1.211 (Claude Code)`, W5).

**The three runtimes of this step:**

| Runtime | Rules, in order (Appendix D) |
|---|---|
| Claude Code | `path` `%USERPROFILE%\.local\bin\claude.exe` (native, W5); `on_path` `claude` (WinGet, E13, and others); `npm_bin` `@anthropic-ai/claude-code` `claude`, which is `bin/claude.exe` (W31, E3) |
| pi | `pointer` on `%PI_CODING_AGENT_DIR%\install\current-version` or `%USERPROFILE%\.pi\agent\install\current-version` (managed); `npm` `@earendil-works/pi-coding-agent` |
| OpenCode | `on_path` `opencode`; `npm_bin` `@opencode/cli` and `opencode-ai`, both `bin/opencode.exe` (W36) |

**When**: at app start (cached by path, version and file time; nothing starts except a version read where the entry's rule runs the exe), on 「重新检查」, after an install window closes, and at a task's start when the file's time or size changed since the last check (native installs update themselves, W5). The probe does not run at these times (D25).

### 11.2 The doctor

| Check | Pass | Code when not |
|---|---|---|
| `found` | a candidate exists, and is a program, not npm's placeholder | `runtime.not_found`, `runtime.npm_placeholder` |
| `version` | in `compat.range`; tested, or newer than tested with `newer: "probe"` | `runtime.version_low {version, min}`, `runtime.version_high {version, max}` (also for a version newer than tested under `newer: "block"`), `runtime.version_untested {version, tested}` (a note, shown on the Agents page only, D30) |
| `launch` | the adapter starts and answers `init` with major 2 | `runtime.protocol_major`, `runtime.launch_failed {detail}` |
| `handshake` | `ready` in probe mode within `PROBE_WAIT` | `runtime.handshake_failed {detail}`, the runtime's own words as evidence (a refusal by managed settings shows here, E16) |
| `spend` | gateway mode: the probe made no model request; own login: `skip` (the vendor is out of sight) | `runtime.probe_spent`; the row is shown only when it fails |
| `sign_in` | gateway mode: a model service in the app works with this runtime's formats; own login: `ready.account.signed_in` | `runtime.no_service`, `runtime.not_signed_in` |
| `models` | the mode has at least one model | `runtime.no_models` |
| the adapter's own rows | as `ready.checks` reports them (pi: `shell`, §5.2) | the row's label and evidence; `fix` names a setup method |

How much the app decides is not a row: the capabilities section says it in one sentence (§8.6).

```rust
pub struct RuntimeStatus {
    pub id: String, pub name: Text, pub glyph: Glyph, pub protocol: Proto,
    pub candidates: Vec<Found>,            // exe, version, source: native|winget|npm|managed|path|chosen, file time
    pub chosen: Option<usize>,
    pub checks: Vec<CheckRow>,             // {id, state: pass|warn|fail|skip, msg: Option<Msg>, evidence: Option<String>}
    pub ready: bool,                       // every check pass or warn
    pub auth: Vec<AuthState>,              // {mode, ready, account_label: Option<String>}
    pub caps: Option<Value>,               // effective (§2.2)
    pub models: Vec<ModelRow>,             // own-login models from the probe
    pub tested: bool, pub modified: bool,  // an "overrides" entry
    pub checked_at: u64,
}
```
Commands (src-tauri): `list_runtimes() -> Vec<RuntimeStatus>`, `check_runtime(id) -> RuntimeStatus`, `choose_runtime_path(id, exe)`, `set_default_runtime(scope: "app" | "project" | "role", owner: Option<String>, id: Option<String>, auth: Option<String>)`, `import_runtime(path) -> RuntimeStatus`, `remove_runtime(id)`, `add_acp_agent(registry_id) -> RuntimeStatus`, `reveal_runtime(id)` and `open_runtime_docs(id, method: Option<String>)` (the window has no opener of its own, F35; as `reveal_worktree` does today). UiEvent `Runtimes { statuses }` after every change. `ade-headless runtimes [--json] [--check <id>]` prints the same; `ade-headless classify --stdin` classes calls for the kit (§9.1).

**When the probe runs** (D25): for a runtime whose status is unknown or stale, when the Agents page or a picker shows it; on 「重新检查」; after an install, sign-in or update window closes. One runtime at a time, never at app start: each probe starts a runtime, and the owner's machine runs near its memory limit. A task's own `ready` refreshes its runtime's status, so a version change found at a task's start costs no second start.

Statuses are cached in `<data_dir>/runtimes/status.json`, keyed by entry id, exe path, version and file time; the account label is not written there.

### 11.3 Guided install

`install_plan(id) -> InstallPlan { methods: [{id, label: Text, shell: "powershell" | "cmd", command: String, sha256: String, source: Option<Url>, docs: Url, publisher: Text, changes: Vec<Change>, needs: Vec<Need>, auto_updates: Option<bool>, interactive: bool}] }`, from the entry's `install` (Appendix D):

| Runtime | Methods (all official, W5, W15, W22, W23, W24) |
|---|---|
| Claude Code | PowerShell `irm https://claude.ai/install.ps1 \| iex` (installs into `%USERPROFILE%\.local`, updates itself); WinGet `winget install Anthropic.ClaudeCode` (does not update itself). No npm method: npm 12 skips the step that puts the program in place, and the documented fix is the native installer (W31); an npm install already on the machine is still found (§11.1) |
| pi | PowerShell `irm https://pi.dev/install.ps1 \| iex` (the official `powershell -c "…"` form, run in the console's own PowerShell; interactive: offers Node and Git Bash; changes the user PATH); npm through `cmd` `npm install -g --ignore-scripts @earendil-works/pi-coding-agent` (needs Node 22.19) |
| OpenCode | npm through `cmd` `npm install -g @opencode/cli` (needs Node); the zip from its download page (link only) |
| Gemini CLI | npm through `cmd` `npm install -g @google/gemini-cli` (needs Node 20; Windows 11 24H2) |
| Codex via codex-acp | npm through `cmd` `npm install -g @agentclientprotocol/codex-acp` |
| Goose and the ACP catalogue's `binary` agents | a link to the vendor's install page only |

npm methods and launcher commands run through `cmd.exe`: a fresh PowerShell on a Windows client runs no script, and `npm` resolves to `npm.ps1` first (W27). The `irm … | iex` installers are commands, not script files, and run in PowerShell.

`run_install(id, method, sha256, done_line)` (`done_line`: the window's `install.console.done`, the console's last line, in the user's language):
- runs only when `sha256` equals the hash of the command the core would run, so the window can only run what it showed;
- opens a new, visible console (`CREATE_NEW_CONSOLE`) outside the task Jobs, without handing it standard handles: the core runs without a console, and CreateProcess passes given handles on unchecked ([ms-cp]), so the installer gets the new console's own input and output, which its questions need (W28; E14);
- gives it the app's environment with PATH read again from `HKCU\Environment` and the machine's `Environment` key, as detection does, so a Node installed a minute ago is found;
- runs the method through a small wrapper: for PowerShell, `powershell.exe -NoLogo -NoProfile -EncodedCommand <wrapper>`, whose wrapper shows the command, runs it in a child `powershell.exe -NoLogo -NoProfile -Command <command>` (an installer's `exit` then ends the child, not the console), writes the child's exit code to `<data_dir>/runtimes/install-<runtime>.exit`, and waits for Enter under `done_line`; for `cmd`, `cmd.exe /d` with the same three steps. The code reaches the sheet as `exit_code` (pi's installer exits 1 on failure, W28);
- audits `runtime_install {runtime, method, command_sha256}`;
- while the window is open, re-runs detection every `INSTALL_POLL` (2 s, exported constant) and reports progress (`UiEvent::RuntimeInstall {runtime, state: waiting|found|closed, exit_code?}`); when the runtime is found the sheet moves on, and the user closes the console when they have read it.

`run_login(id, provider?)`, `run_update(id)` and `run_setup(id, setup)` work the same way with the entry's `login`, `update` and `setup` methods and the same confirmation. `run_update` takes the method for the chosen candidate's install source: native Claude Code `claude update`; WinGet `winget upgrade Anthropic.ClaudeCode`, since `claude update` there only answers "Claude is up to date!" (W32); npm the package's install command again. Where the source cannot replace a running program (WinGet, W32), the sheet says that tasks using it should end first.

### 11.4 Driving Claude Code from the user's install

- **How**: the Agent SDK, pinned in `adapters/claude-code`, installed without its optional binary, with `pathToClaudeCodeExecutable` set to the detected `claude.exe` (§5.1). This is the route another ACP client documents for the same purpose (W3).
- **The coupling**: the SDK speaks to the CLI through control requests the SDK owns; options need minimum CLI versions (W2), and an older CLI either ignores a field (`verbatimPrompts` before 2.1.248) or fails at start (`settingsDelivery: 'initialize'` before 2.1.327). Hence a range that starts at the highest of those minimums among the options the adapter uses (2.1.327 until MR.1's inventory), feature detection through `system/init` `capabilities` (W4), the probe for newer versions, the core's coverage check while a task runs (D30), and the kit's runs against the newest release and the `stable` tag (§9.4).
- **Rejected: `claude -p --input-format stream-json` driven directly.** The CLI's public flags would need command hooks calling back into the adapter for every gate decision, and the control requests the SDK uses (hook callbacks, `canUseTool`, `applyFlagSettings`, `setModel`, the interrupt receipt) are not a documented CLI contract ([cc-headless] documents only the stream). It would move the coupling from a pinned library into our own code.
- **Rejected: `claude-agent-acp`.** It would put Claude Code behind ACP's optional permission requests (coverage below `pre`, [O:protocols] §5) and drop the hook-based gate and settle.

### 11.5 Own login versus API keys through the gateway

| | Gateway mode (API key in the app) | Own-login mode |
|---|---|---|
| Who holds the key | the core (the agent gets a task token) | the agent (its sign-in or its own key) |
| Where requests go | the core's gateway, then the provider | the vendor, directly |
| The meter | the adapter's per-response usage at the core's prices (§7.3) | what the agent reports, labelled, estimates marked; tokens and plan windows on a subscription |
| Spend limit | enforced by the core | enforced on the agent's dollars; on a subscription it does not apply, said before the start; refused at start without usage or in another currency (§7.4) |
| Hold after interrupt | gateway refusal plus policy | policy, plus a repeated interrupt (§7.5) |
| Claude Code | yes (today's mode) | not offered (Q1, W8) |
| pi | yes, `anthropic-messages` | yes; note: pi warns that third-party use of an Anthropic subscription draws from extra usage billed per token ([O:pi] §16.6) |
| OpenCode | after E10 | yes |
| Gemini CLI, Codex | no (format, F14) | yes |

### 11.6 What the app still ships

- **Node** for the adapters, pinned, in the installer (P0-04). Its version is at least 22.19, so it can also run the user's pi where neither pi's own Node nor a PATH Node is there (W28, E5). Until the installer exists, development uses the Node on PATH, as today (F1).
- **The adapters**, compiled to JavaScript for the installer (Node refuses type stripping under `node_modules`, F11); in development they run as `.ts`, as the host does today.
- **Their libraries**: the Claude Agent SDK's JavaScript and `zod` (installed `--omit=optional`: no `claude.exe`; its use is under Anthropic's Commercial Terms, W8, Q5); `@agentclientprotocol/sdk` (Apache-2.0, [O:protocols] §2).
- **Data**: registry entries, tool maps, the ACP catalogue snapshot, the catalogs.
- **Not shipped**: Claude Code, pi, any ACP agent.

**The change to P0-04** (F11): drop "the same-architecture claude.exe" and its hash check; install `adapters/claude-code` with `npm ci --omit=optional --omit=dev`; compile every adapter; add `adapters/` and the pinned Node to the bundle, and have the installed app take `{adapters}` and `{node}` from the bundle's resource folder (today the host's path is compiled in from `CARGO_MANIFEST_DIR`, F35); the smoke test on a clean Windows 10 includes "no agent installed" (the first-run card) and "Claude Code installed by the official installer".

### 11.7 Dev machine and CI

- **Test pins** live in `tests/runtimes/<id>/<version>/`, never in the bundle, and are named by a test registry entry the e2e scripts put in their scratch data folder (`runtime_paths`).
- **Claude Code 2.1.353** needs no install: MR.1 moves the binary already on disk (`agent-host/node_modules/@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe`, F10) to `tests/runtimes/claude-code/2.1.353/claude.exe` before it reinstalls the SDK with `--omit=optional`, and records both sha256 sums.
- **Claude Code at npm's `stable` tag** (2.1.352 on 2026-12-24, W32): installed with npm into `tests/runtimes/claude-code/<version>/`, its postinstall allowed (W31), with the owner's OK (Q6).
- **One official install of Claude Code** on the dev machine (none is there today, [local]), for one e2e pass in MR.1 that exercises the launcher, PATH and the native layout, with the owner's OK (Q6); it changes the user PATH and updates itself.
- **pi 1.11.x and OpenCode**: installed into `tests/runtimes/` with `npm install --prefix <folder> --ignore-scripts …@<version>` (OpenCode without `--ignore-scripts`, which its postinstall needs, W36), only with the owner's OK (Q6), and never on PATH.
- **The build server**: Gemini CLI only (W23), and codex-acp with Codex if MR.11 is built, under `~/secure-ade`, with the owner's OK. The app is Windows-only; Linux runs of the other pins would test a setup no user has.
- Every install, here and there, is recorded in `docs/runtime-notes.md` with its version and where it lives.

---

## 12. Milestones, tests, baseline, known limits

### 12.1 Rules for every milestone

- Edit only the files the milestone lists, plus `docs/runtime-notes.md` (one section per milestone: what was built, deviations, test counts, the answers to open facts) and the `README.md` sections it names.
- Each milestone ends with the whole baseline (§12.4) green and the real window working.
- **Core track** (MR.x): the core, the adapters, `tests/conformance/`, the e2e scripts. **Window track** (WR.x): only `src/**`, `tests/*.test.mjs`, `tests/ui-layout.mjs`, `tests/ui-keys.mjs`, `docs/ui/**`, the `test` line of `package.json` and `README.md`; it depends only on the contract (§1.3 and §1.1's classes, §2.1, §3.5's events as the window receives them, §8, §11.2 and §11.3's types and commands, Appendix B) and on the mock, so the two builders work side by side. A window milestone is mounted on the mock first and checked against the real core when its core milestone lands (step 5's integration pass).
- New dependencies: the crate `semver`; the npm package `@agentclientprotocol/sdk` in `adapters/acp` only. Nothing else.
- Installs only with the owner's OK (Q6). One cargo build at a time (`-j 1`), on the owner's machine; so core milestones run one after the other, never side by side (each rebuilds the compiled-in runtime files and the core).
- A milestone that changes or moves `agent-host/` follows §0.7's rule.
- Text: Appendix A's codes and Appendix B's keys, in zh-CN and en; model text stays English literals.

### 12.2 Milestones, in order

**MR.0 Probes and pins** (core track). Files: `tests/probe-runtimes.mjs` (new; drives each runtime against a local fake model with a test key, and records the tools and input schemas each one sends the model), `docs/runtime-notes.md` (new). Settles E1, E2, E4 to E10 and E13 to E19; E11 and E12 only if MR.11 is built. Needs Q6.

**MR.1 The user's own Claude Code** (core track; E1 and E2 must hold, else stop and report). The step's first result the owner can use, on today's protocol and today's host, before any refactor (D24):
- Files: `crates/ade-core/Cargo.toml` (`semver = "1"`), `crates/ade-core/src/runtimes.rs` (new: the registry loader for the fields this milestone uses, that is §4.2 without `capabilities`, `tools` and `controls`, whose field rules MR.4 and MR.5 add; detection, §11.1; versions and ranges; the status cache; install plans and the install console, §11.3; the doctor and its probe, §11.2), `crates/ade-core/runtimes/claude-code.json` (new; D.1 without `capabilities` and `tools`), `crates/ade-core/src/lib.rs` (the commands of §11.2 and §11.3; a task starts only on a ready Claude Code, else `runtime.none_ready`; `spawn_host` passes the chosen `claude.exe`, and the probe flag, on the config line), `crates/ade-core/messages.json`, `crates/ade-core/src/bin/ade-headless.rs` (`runtimes`), `src-tauri/src/main.rs` (the commands, `reveal_runtime`, `open_runtime_docs`), `agent-host/main.ts` (`pathToClaudeCodeExecutable` from the config line; the probe: no prompt, `initializationResult()` and `accountInfo()`, then exit), `agent-host/package.json` and `package-lock.json` (`--omit=optional`; the inventory of the SDK options in use and their minimum versions, which sets the range's lower bound, recorded in `docs/runtime-notes.md`), `tests/runtimes/claude-code/2.1.353/claude.exe` (moved, §11.7), `tests/probe-*.mjs` (the six probes pass the pin, F36), `tests/e2e-*.ps1` (a test entry in the scratch data folder names the pin), `tests/e2e-runtimes.ps1` (new: detection over a scratch tree, a placeholder `claude.exe`, an unset variable, the doctor, install plans, the console wrapper's exit code with a harmless command; nothing installed), `README.md`.
- Done when: the seven e2e suites pass on the pin through `pathToClaudeCodeExecutable`; the doctor passes on the pin; with no Claude Code found, a task refuses with `runtime.none_ready` and the install plan offers the two official methods; and, with the owner's OK (Q6), one e2e pass runs against a Claude Code installed by its official installer.

**WR1 The Agents page, the install sheet, the first-run card** (window track; lands with MR.1, on its contract and the mock; Q1 is answered first, §8.7). Files: `src/views/Agents.tsx` (new), `src/runtimes.ts` (new), `src/runtimes.css` (new), `src/views/Home.tsx` (the first-run card), `src/App.tsx` (route), `src/api.ts`, `src/state.ts`, catalogs, `src/i18n/params.ts`, `src/dev/mock.ts`, `src/dev/runtimes-gallery.tsx` (new), `src/main.tsx` (the gallery route), `tests/runtimes.test.mjs` (new), `tests/ui-state.test.mjs`, `tests/ui-layout.mjs` (`agents`, `agentsnone`, `agentdetail`, `agentinstall`, `agentinstallrun`, `onboarding`), `tests/ui-keys.mjs` (the install sheet, the Agents list), `package.json` (test line), `docs/ui/30-*` to `32-*`.

**MR.2 Protocol v2 and the Claude adapter behind it** (core track; under §0.7's rule for `agent-host/`). No behaviour changes.
- Files: `docs/host-protocol-v2.md` (new), `crates/ade-core/protocol/host-v2.schema.json` (new); `adapters/shared/{protocol.ts,framing.ts,requests.ts}` (new); `adapters/claude-code/{main.ts,controls.ts,background.ts,schema.ts,package.json,package-lock.json,tsconfig.json}` (moved from `agent-host/` with its `node_modules`, every file's sha256 recorded before and after, and changed); `crates/ade-core/src/host.rs` (new: v2 types, parsing, `host_event` moved here), `crates/ade-core/src/prompt.rs` (new: the system text from `main.ts`), `crates/ade-core/src/lib.rs` (`spawn_host` → `spawn_adapter` writing `Init`; `on_host_message` → v2 dispatch; `permission_request` → `tool_call_request`, still deciding by tool name; `rpc` → `app_tool`; `CoreConfig.agent_host` → `CoreConfig.adapters_dir`), `crates/ade-core/src/runtimes.rs` (the probe through `init {mode: "probe"}`), `crates/ade-core/src/taskctl.rs` (v2 ops, `ready.models`, `ready.applied`), `crates/ade-core/src/pipeline.rs` (`Event::TurnEnded.reason`), `crates/ade-core/src/runs.rs` and lib.rs tests (the scripted fake hosts speak v2), `crates/ade-core/src/msg.rs` (the new `host.*` codes in `HOST_CODES`), `crates/ade-core/messages.json`, `crates/ade-core/src/bin/ade-headless.rs`, `src-tauri/src/main.rs` (`ADE_ADAPTERS` replaces `ADE_AGENT_HOST`); `tests/adapter-framing.test.mjs` (from `host-framing.test.mjs`), `tests/fixtures/app-tools.json` (written by the core's tests), `tests/probe-*.mjs` (the SDK's new path), `package.json` (test line), `README.md` (structure).
- Done when: the seven e2e suites pass unchanged; `tests/adapter-framing.test.mjs` holds the adapter to the schema; the doctor's probe runs over v2.

**MR.3 A pi spike over v2** (core track; needs pi in the pins, Q6). A second implementation of v2 before the vocabulary and the capabilities are fixed on the first ([O:crit-prod] F2).
- Files: `adapters/pi/{main.ts,bridge.ts,package.json}` (new: the RPC transport; the bridge's gate, app tool and settle dialogs; text, usage and `turn_end`), `tests/adapter-framing.test.mjs` (a scripted fake pi speaking RPC records), `tests/probe-runtimes.mjs` (a pi turn against the fake model over v2), `docs/host-protocol-v2.md` and the schema (only what the spike forced, each change recorded), `docs/runtime-notes.md`.
- There is no registry entry yet, so users do not see pi. The core still decides pi's calls by tool name, so they ask; the spike's script answers.
- Done when: one scripted pi turn passes over v2 (a gate request allowed and one denied, an app tool call, text, usage, `turn_end`), and every change to v2 it forced is made.

**WR2 The window ignores what it does not know, again** (window track; lands before MR.4). Files: `src/api.ts` (optional `action`, `runtime`, `map`, `runtime_caps`), `src/state.ts` (the `call` and `call_observed` kinds drawn as steps; unknown classes as `other`), `src/call.ts` (a generic part list when `action.class` is unknown), `src/runtimes.ts` (`capsView`, which offers today's controls when a task carries no `runtime_caps`), `tests/ui-state.test.mjs`, `tests/controls.test.mjs`.

**MR.4 Actions, tool maps and the kit** (core track; needs WR2).
- Files: `crates/ade-core/src/action.rs` (new), `crates/ade-core/runtimes/tools/{claude-code,pi,acp}.json` (new, Appendix C), `crates/ade-core/src/policy.rs` (§1.4), `crates/ade-core/src/lib.rs` (§1.5), `crates/ade-core/src/approval.rs`, `crates/ade-core/src/runs.rs` (`scan_stage`, the stage preview), `crates/ade-core/src/pipeline.rs` (`submit_tool_id`, `{tool:…}` in model text), `crates/ade-core/src/prompt.rs`, `crates/ade-core/src/roles.rs` (the built-in prompts with `{tool:…}`), `crates/ade-core/src/controls.rs` (`check_questions` on the facet, question ids, the neutral `Answer`), `crates/ade-core/src/taskctl.rs`, `crates/ade-core/src/runtimes.rs` (the `tools` field rule), `crates/ade-core/messages.json`, `crates/ade-core/src/bin/ade-headless.rs` (`classify`), `adapters/claude-code/controls.ts` (`questionAnswer` from `Answer`), `tests/fixtures/tool-maps-mirror.json` (written by the core's tests; the window's tests read it), `tests/conformance/{run.mjs,mini-core.mjs,fake-model.mjs,run-all.ps1}`, `tests/conformance/profiles/` and `scenarios/*.json` (new), `tests/e2e-*.ps1` (their audit reads also check `class`; nothing weakened), `README.md` (how to run the kit).
- Every existing policy test is kept, rewritten through `claude(tool, input)`, which applies the Claude Code map, except the cases §1.4's behaviour changes name: each of those is rewritten and listed with its reason in `docs/runtime-notes.md`, among them the cases that loop over tool names 2.1.353 does not have (F32) and the test lines whose texts say "Claude Code". `stage_manifest_never_wider` builds its actions with `Action::synthetic`, not through a map, and its time before and after is recorded. The pi map gets the same cases for `read`, `write`, `edit`, `run_command`, `search`, `list`; the ACP map gets cases by kind and channel, and an edit with several locations.
- The window keeps working: the core still sends the raw `tool` and `input` beside the new `action`.
- Done when: the kit passes on Claude Code 2.1.353, and on the pi spike for the scenarios its transport meets; the seven e2e suites pass.

**WR3 Action cards and steps** (window track; on the mock after MR.4's contract). Files: `src/call.ts`, `src/util.tsx`, `src/controls.ts` (`toolLabel`, `toolTarget` by action), `src/views/{Approval,Task,Inspector,Run,Controls}.tsx`, `src/i18n/locales/{zh-CN,en}.json` (`action.*`, `app_tool.*`, `call.field.*`, `approval.raw.*`), `src/i18n/params.ts`, `src/dev/mock.ts`, `src/dev/controls-gallery.tsx` (the cards), `tests/actions.test.mjs` (new), `tests/ui-state.test.mjs`, `tests/controls.test.mjs` (its appendix test also accepts this spec's keys; the `tool.*` keys this replaces are removed with a reason), `tests/ui-layout.mjs` (`cardwrite`, `cardmulti`, `cardrun`, `cardother`, `cardraw`, `observedstep`), `tests/ui-keys.mjs` (the raw-call fold), `docs/ui/33-*`.

**MR.5 Capabilities and restrictions** (core track).
- Files: `crates/ade-core/src/caps.rs` (new: types, declared ∩ reported ∩ measured, `needs_control`, the restrictions to ask for, violations), `crates/ade-core/src/runtimes.rs` (the `capabilities` field rules), `crates/ade-core/runtimes/claude-code.json` (`capabilities`), `crates/ade-core/src/controls.rs` (`resolve` takes capabilities; `thinking.coupled`), `crates/ade-core/src/providers.rs` and `model-table.json` (§10.1 item 7), `crates/ade-core/src/taskctl.rs` (ops offered by capability, `task.ctl.not_offered`), `crates/ade-core/src/lib.rs` (`init.restrictions`; coverage refusals in `create_task` and `preview_task`; `call_observed`; coverage violations; `session.tools` classed; `TaskInfo.runtime_caps`), `crates/ade-core/src/pipeline.rs` (the stage rules: `pre` or `off`, app tools), `crates/ade-core/messages.json`, `adapters/claude-code/{main.ts,controls.ts}` (`disallowedTools` from `init.restrictions`; the reported capabilities), `tests/conformance/scenarios/*` (`gate.restrictions`, the control scenarios), `tests/e2e-runtimes.ps1`, `README.md` (「任务控制」 updated for capabilities).

**WR4 Controls by capability, coverage badges** (window track; after MR.5's contract). Files: `src/controls.ts`, `src/views/{Controls,Home,Task,Inspector}.tsx`, `src/runtimes.ts`, catalogs, `params.ts`, `mock.ts`, the galleries, `tests/controls.test.mjs`, `tests/runtimes.test.mjs`, `tests/ui-layout.mjs` (the composer and the dock for each mock runtime, the coupled effort chip), `tests/ui-keys.mjs`, `docs/ui/34-*`.

**MR.6 Runtime choice, auth modes and the meter** (core track). Own login comes here, before pi and ACP, because pi's users bring it and OpenCode runs on nothing else ([O:crit-prod] F5).
- Files: `crates/ade-core/src/lib.rs` (`NewTask.runtime`, `NewTask.auth`; the resolution of §8.3 in `create_task` and `preview_task`; the auth mode per task; own-login hosts and `side_hosts` on the allowlist; the hold's repeated interrupt), `crates/ade-core/src/runtimes.rs` (`auth.prefer`, `isolation`, `scratch_paths`), `crates/ade-core/src/manifest.rs` (`Manifest.runtime`; `default_protected` plus every loaded entry's `protected_paths` and `scratch_paths`), `crates/ade-core/src/roles.rs` (`Role.runtime`), `crates/ade-core/src/memory.rs` (`Project.runtime`), `crates/ade-core/src/pipeline.rs` (`StageReq.runtime`, `LaneReq.runtime`, `Attempt.runtime` and `runtime_version`, `AutoDenied.class` and `runtime`, `EndReason::{Quota, SignIn}`, `record_cost` from the meter), `crates/ade-core/src/runs.rs` (`stage_request` resolves), `crates/ade-core/src/worktree.rs` (scratch paths left out of scans, diffs and apply), `crates/ade-core/src/controls.rs` (the meter's modes, §3.5's units, `quota`), `crates/ade-core/src/taskctl.rs` (the core's budget and turns stops; `turn_meter` at the core's prices), `crates/ade-core/messages.json`, tests that load a run record, a role and a project saved by today's build (§10.3), `tests/e2e-runtimes.ps1` (the resolution order; a named runtime that is not ready refuses), `README.md`.

**WR5 The picker and the runtime fields** (window track; after MR.6's contract). Files: `src/views/{Home,Task,Roles,Project,Pipeline,Run,Compare}.tsx`, `src/runtimes.ts`, catalogs, `params.ts`, `mock.ts`, the gallery, `tests/runtimes.test.mjs`, `tests/ui-layout.mjs` (`pickerpop`, `rolesruntime`, `stageruntime`, `lanesruntime`), `tests/ui-keys.mjs` (the picker by keys), `docs/ui/35-*`.

**WR6 Own login and the meter's modes** (window track; after MR.6's contract). Files: `src/views/{Home,Task,Agents}.tsx`, `src/runtimes.ts`, `src/controls.ts` (the meter), catalogs, `mock.ts`, `tests/ui-layout.mjs` (`ownlogin`, `meteragent`, `meterplan`, the hold note in own login), `tests/runtimes.test.mjs`, `docs/ui/36-*`.

**MR.7 pi** (core track; needs MR.5, MR.6 and pi in the pins). Files: `adapters/pi/{main.ts,bridge.ts,package.json}` (complete: both auth modes, `-t`, `shellPath`, the runners, the `shell` doctor row, sign-in per provider), `crates/ade-core/runtimes/pi.json` (new, D.2), `crates/ade-core/runtimes/tools/pi.json` (as E4 to E8 refine it), `tests/adapter-framing.test.mjs`, `tests/conformance/scenarios/*`, `tests/e2e-runtimes.ps1` (gateway mode, and own login against a fake provider configured in the pin's own pi folder with a test key), `README.md`. Done when the kit passes on pi 1.11.x in both modes and `pi.json`'s `tested` names it; the first-run card then offers pi (§8.7).

**MR.8 ACP and OpenCode** (core track; after MR.7, not beside it: both rebuild the compiled-in runtime files, and the machine allows one cargo build at a time). Files: `adapters/acp/{main.ts,client.ts,options.ts,package.json,package-lock.json}` (new), `adapters/mcp-relay/main.ts` (new), `crates/ade-core/runtimes/{opencode,gemini,codex,goose}.json`, `crates/ade-core/runtimes/acp-registry.json` (new), `crates/ade-core/runtimes/tools/{acp,acp-opencode}.json`, `tests/adapter-framing.test.mjs` (a scripted fake ACP agent on the SDK's agent side), `tests/conformance/*`, `tests/e2e-runtimes.ps1`, `README.md`. Done when the generic adapter passes the kit against the scripted fake agent, and either E10 holds and the kit passes on OpenCode with its measured coverage in `opencode.json`, or E10 does not hold and OpenCode ships untested (own login, declared coverage), with the reason in `docs/runtime-notes.md`.

**MR.9 The kit in the baseline** (core track). Files: `tests/conformance/run-all.ps1`, `tests/conformance/latest.mjs` (new: run by hand or scheduled, each time with the owner's OK; installs each runtime's newest release, and Claude Code's `stable` tag, into a temporary folder and runs the kit), `README.md`, `docs/runtime-notes.md` (the first reports, the coverage tables).

**— cut line —**

**MR.10 OpenAI Chat into the gateway.** `gateway.rs` passes `/v1/chat/completions` through to the task's OpenAI-format provider, with the same token check and the hold; `openai-chat` joins the formats the gateway serves (§4.2); pi's entry offers it for OpenAI-format providers (pi's `openai-completions`, W16), which keeps the thinking and effort that the Messages detour loses (E6), and any runtime that speaks OpenAI Chat can then use gateway mode. The kit's fake model already speaks Chat (§9.1).

**MR.11 More tested ACP agents and formats.** Files: `tests/conformance/fake-model.mjs` (the Responses and Gemini formats), `crates/ade-core/runtimes/{gemini,codex}.json` (`tested`), runs on the build server. A gateway inbound format for Responses (Codex in gateway mode) gets its own spec.

**Claude Code's own sign-in**, if Q1 is yes, needs no milestone of its own: one entry change (`auth.modes`, and its own-login hosts recorded as §7.2 says) on MR.6's machinery, and a kit run.

**Order and parallelism.** Core: MR.0 → MR.1 → MR.2 → MR.3 → MR.4 → MR.5 → MR.6 → MR.7 → MR.8 → MR.9, one at a time. Window: WR1 with MR.1, once Q1 is answered; WR2 before MR.4; WR3 after MR.4's contract; WR4 after MR.5's; WR5 and WR6 after MR.6's. Step 6 starts after MR.5 at the earliest (it needs `settle`, the classes and the capabilities), and its native-settle work on pi after MR.7.

### 12.3 Tests

| Where | Tests |
|---|---|
| `action.rs` | `map_loads_and_rejects` (bad class, facet or pointer, a missing `extends`, a built-in id reused); `match_order_and_extends`; `match_on_pointer`; `facet_forms` (pointer, list, `first`, `const`, capture, `each`); `one_target_and_many` (the shorthand and `targets`); `labels_load`; `unrecognized_and_unknown_keys`; `malformed_facets`; `loose_booleans`; `escapes`; `default_is_other`; `hash_is_of_the_bytes`; `compiled_once` |
| `policy.rs` | every existing case through `claude()`, but for §1.4's behaviour changes, each rewritten and listed; pi cases for file, shell and search; ACP cases by kind and channel; `every_target_decided`; `other_asks_and_unattended_denies`; `unrecognized_never_allowed_alone`; `unlisted_write_key_asks`; `write_extra_keys_denied`; `app_tool_unknown_denied`; `denials_name_the_runtimes_tools`; `questions_native_and_app_tool`; `skills_from_caps` |
| `caps.rs` | `effective_is_intersection`; `widening_report_ignored`; `needs_control_cases` (read-only role, shell off, web off hard and soft, a read-only phase, a stage); `off_and_contained_meet_needs`; `restrictions_asked_for`; `stages_need_app_tools`; `measured_coverage_over_declared`; `violations` (a successful result nobody decided; an observed call at `pre` or `off`; a failed result is not one) |
| `runtimes.rs` | `entry_rules` (each field rule of §4.2); `placeholders` (an unset variable skips its rule); `detect_rules` over a scratch folder tree (path, pointer, npm prefix, `npm_bin` with a `.js` and an `.exe`, an npm placeholder, PATH with PATHEXT, a lone `.cmd` refused, the package name confirmed); `runners_in_order`; `versions_and_ranges` (`newer: probe` and `block`, an `opaque` scheme); `status_cache_by_file_time`; `install_runs_only_the_shown_command`; `install_wrapper_reports_the_exit_code`; `install_path_read_from_the_registry`; `update_method_by_source` |
| `host.rs` | `parse_every_kind`; `unknown_kind_dropped_once`; `unknown_request_answered`; `unknown_enum_values`; `pairing_and_cancel`; `minor_negotiation`; `line_limit` |
| `gateway.rs` | `reasoning_effort_from_the_task_when_the_body_has_none` |
| `controls.rs`, `taskctl.rs` | `resolve_with_caps`; `coupled_thinking_is_one_control`; `ops_not_offered`; `budget_stop_by_the_core`; `turns_stop_by_the_core`; `usage_units` (both conventions of W35); `turn_end_totals_complete_what_was_not_final`; `meter_modes`; `limit_not_metered_refuses`; `plan_mode_limit_noted_not_enforced` |
| `pipeline.rs` | `turn_cost_from_the_meter`; `end_reasons_quota_and_sign_in`; `stored_runs_keep_claude_code`; `auto_denied_classed_when_read` |
| lib.rs integration (a scripted v2 adapter) | today's `a_call_through_the_gate_and_can_use_tool_is_decided_once` as pre then ask; `observed_calls_count_as_writes`; `coverage_short_refuses_start`; `restrictions_sent_and_reported`; `coverage_violation_noticed`; `resolution_of_runtime_auth_provider_model`; `named_runtime_not_ready_refuses`; `hold_interrupts_again_in_own_login`; `probe_that_spends_fails` |
| `tests/adapter-framing.test.mjs` | the shared framing (LF only, U+2028 and U+2029); the Claude adapter's `translate` (today's cases in v2 names, and `auth` and `quota` endings); pi's RPC mapping against a scripted fake pi; ACP's mapping against a scripted fake agent; `schema.ts` on every schema of `tests/fixtures/app-tools.json` |
| window | `tests/actions.test.mjs` (every class renders; several targets; a map label; every input key lands in exactly one part; an unknown class as `other`; the raw fold's content); `tests/runtimes.test.mjs` (rows and statuses, the source of a choice, each control's gating, the coupled chip, coverage cells, the isolation sentence, the install view, the switch note, the meter's modes); `tests/ui-state.test.mjs` (the new events); `tests/controls.test.mjs` (the catalogs hold Appendix B, in both languages) |
| the kit | §9.2, per runtime |
| e2e | `tests/e2e-runtimes.ps1` (new): per runtime in the pins, a plain task's allow, deny and ask with the audit's `runtime`, `class` and `map`; a read-only role and a stage refused on a runtime that cannot meet them; the meter equal to the fake's usage; the doctor in `ade-headless runtimes --json`; the install plan of a runtime not in the pins (nothing run); the resolution order; a run record from before the step |

**Mutation proofs**, as steps 5 and 6 did: each of these rules, taken out, makes its test fail, and `docs/runtime-notes.md` records it: the unrecognized-keys rule, the coverage refusal, the restriction request, the coverage violation, `cancel` retiring a card, the probe's spend check, the install hash check, the meter's turn-end completion rule, the core's budget stop, the stored-run default.

### 12.4 Baseline

Step 5's final tree (F15), plus this step's additions, every heavy step under the machine's locks:
- `cargo test -q -j 1 --workspace -- --test-threads=1` (ade-core with the new modules, ade-headless, secure-ade);
- `npm --prefix adapters/claude-code run typecheck` (`agent-host` until MR.2), and the same for `adapters/pi` and `adapters/acp` once they exist; `npx tsc --noEmit -p tsconfig.json`;
- `npm test` (with the new test files); `npm run build`;
- the seven e2e suites and `tests/e2e-runtimes.ps1`;
- `tests/conformance/run-all.ps1`, from MR.4;
- `node tests/ui-layout.mjs --selftest`, every view at the three sizes, the crawl; `node tests/ui-keys.mjs`;
- the hidden-character scan.

The numbers are recorded per milestone; no test is weakened, and a changed test says why.

### 12.5 Known limits

1. **Partial coverage.** Most ACP agents decide some calls themselves. Those calls are recorded and marked, not prevented; such runtimes are refused for pipeline stages and for roles whose restrictions they can neither gate, switch off nor contain (§2.3, Q2). Web off on a plain task runs on them with a badge (Q10).
2. **Own-login mode bypasses the gateway**: the meter is the agent's report (often an estimate; tokens and plan windows on a subscription); spend limits and run budgets do not apply on a plan sign-in and need dollars in USD otherwise; the gateway's hold and effort translation do not apply; and egress may bypass the proxy (E9).
3. **Claude Code's own login is not offered** (Q1).
4. **SDK and CLI move together.** A newer Claude Code can break the adapter between two kit runs. The probe catches what shows at the handshake, and the core's coverage check a gate that stopped asking, at its first call (D30); not everything.
5. **pi's extension API changes in minor releases**; the bridge's surface is small and was identical from 1.1.0 to 1.11.0; pi 2 needs a new entry and maybe a new bridge.
6. **Isolation** is per auth mode (D23): in gateway mode no runtime loads the user's own extensions, skills, hooks or context files, as today with `settingSources: []`; in own-login mode a runtime loads its sign-in and whatever else its profile lists, as `ready.isolation` reports and the Agents page says.
7. **Windows only**: detection rules and install methods are Windows data in this step.
8. **ACP v1 only**, and the client serves `fs` only; ACP v2 drops `fs` too, which lowers coverage further.
9. **One gateway format**, Anthropic Messages, until MR.10 adds OpenAI Chat; Codex (Responses) and Gemini CLI have no gateway mode until a later step adds theirs.
10. **The ACP catalogue is a snapshot**, refreshed with app releases.
11. **Elicitation forms** that the question card cannot show are declined.
12. **No hosted CI**; the kit runs on the dev machine, and on the build server only for Gemini CLI.
13. **Gemini CLI does not run on the owner's Windows 10** (W23).
14. **PATH after an install**: other programs that were running keep the old PATH; the app reads the new one from the registry.
15. **Tool keys without published schemas** (PowerShell, Skill and the like) come from the kit's `contract.tools` record of what the runtime sends the model.
16. **A user's or integrator's map can misclass a tool**, for example a writing tool as `read`. The audit records the map and its hash, and the Agents page marks user maps; nothing else stops it (Q8).
17. **Runtimes' own words** (notices, errors) are shown as they wrote them, untranslated, labelled as theirs.
18. **Coverage is about tool calls.** What a runtime does without a tool call stays as step 5 lists it: Claude Code reads `@path` mentions and acts on slash commands in user text while step 5's D6 is unbuilt, and a workflow script can start another script unseen (docs/controls-notes.md, "Limits of what ships" 4 and 6). pi's user `!` commands are not gated by `tool_call` ([O:pi] §3), and whether RPC runs them is E19; the core's own messages never start with one (D29).
19. **No usage tap** (Q9): the meter rests on the adapters' per-response reports. The kit holds them to §3.5's units; a third-party adapter that misreports is caught by the kit, not at run time.
20. **Runtimes outside 2.0's model** (§4.6) need a v2 minor or a core change before they can be added as data.
21. **The install console** must be an interactive terminal for installers that ask questions (E14); where it is not, the user runs the shown command by hand (「我自己来」).
22. **Updates of a WinGet install** may fail while a task uses that runtime (W32); the Agents page says so instead of trying.

---

## 13. References

**Research reports** (handed to the author, not files of the project): [O:pi] pi 1.11.0 as a second runtime; [O:protocols] a runtime layer beyond pi and Claude Code; [O:coupling] the map of the coupling to Claude Code. All of 2026-12-24.

**Reviews of the first draft** (handed to the reviser, not files of the project), both of 2026-12-24: [O:crit-gen] a generality review that worked Codex's app-server, Aider and an in-house loop through the contract on paper; [O:crit-prod] a feasibility and product review. Their findings and what became of each are in "Review and changes".

**Checked on the dev machine** for the revision, read-only, 2026-12-24 ([local]): `Get-ExecutionPolicy -List` (every scope `Undefined` except the process scope of the tool that ran it); `Get-Command npm -All` (`npm.ps1`, then `npm.cmd`); `Test-Path` on `%USERPROFILE%\.local\bin\claude.exe`, `%USERPROFILE%\.pi` and `%LOCALAPPDATA%\pi-node` (none exists).

**Project files read again for the revision**: `src/agents.tsx` and the views that import it; `tsconfig.json`; `src/api.ts`; `crates/ade-core/src/{lib,policy,roles,controls,pipeline,manifest,gitsafe}.rs` (the functions cited in F24 to F37); `agent-host/{main,controls}.ts`; `agent-host/node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts` (`BUILTIN_TOOL_NAMES`, `SDKRateLimitEvent`, `SDKAPIRetryMessage`, `SDKAssistantMessageError`); `src-tauri/{src/main.rs,capabilities/default.json,tauri.conf.json}`; `tests/probe-*.mjs`; `docs/policy-coverage-probe.md`; `docs/controls-notes.md`; `src/i18n/locales/{zh-CN,en}.json`.

**Project files** (under `C:/Users/Administrator/Documents/ccccc/ade/`, read 2026-12-24): `agent-host/{main.ts,controls.ts,background.ts,package.json}`; `agent-host/node_modules/@anthropic-ai/claude-agent-sdk/{package.json,manifest.json,sdk.d.ts,sdk-tools.d.ts}` (sdk.d.ts: `BUILTIN_TOOL_NAMES` :247, `verbatimPrompts` :2117, `mcpServersDelivery` :2189-2217, `pathToClaudeCodeExecutable` :2236-2239, `pluginDelivery` :2296-2309, `settingsDelivery` :2555-2582, `settingSources` :2585-2600); `crates/ade-core/src/{lib,policy,msg,manifest,pipeline,runs,gateway,taskctl,controls}.rs` (the functions cited); `crates/ade-core/{messages.json,model-table.json}`; `src/call.ts`; `src/i18n/locales/{zh-CN,en}.json`; `src-tauri/src/main.rs`; `docs/{controls-spec,controls-notes,anti-laziness-spec,hardwiring-audit}.md`; `docs/ui/21-composer-effort-1280.png`, `docs/ui/22-task-dock-thinking-1280.png`.

**Web**, fetched 2026-12-24:
- [cc-sdk-overview] https://code.claude.com/docs/en/agent-sdk/overview
- [cc-sdk-ts] https://code.claude.com/docs/en/agent-sdk/typescript (via [O:coupling])
- [cc-setup] https://code.claude.com/docs/en/setup
- [cc-auth] https://code.claude.com/docs/en/authentication
- [cc-gw] https://code.claude.com/docs/en/llm-gateway
- [cc-headless] https://code.claude.com/docs/en/headless
- [cc-hooks] https://code.claude.com/docs/en/hooks (via step 6's H1 to H4)
- [cca] https://github.com/agentclientprotocol/claude-agent-acp
- [pi-rpc] https://unpkg.com/@earendil-works/pi-coding-agent@1.11.0/docs/rpc.md
- [pi-cli] https://unpkg.com/@earendil-works/pi-coding-agent@1.11.0/docs/cli.md
- [pi-ext] https://unpkg.com/@earendil-works/pi-coding-agent@1.11.0/docs/extensions.md
- [pi-rpc-ui] https://unpkg.com/@earendil-works/pi-coding-agent@1.11.0/docs/rpc-extension-ui.md
- [pi-pkg] https://unpkg.com/@earendil-works/pi-coding-agent@1.11.0/package.json (via [O:pi])
- [pi-ps1] https://pi.dev/install.ps1 (read, not run, by [O:pi] and again by the reviser)
- [pi-win] https://unpkg.com/@earendil-works/pi-coding-agent@1.11.0/docs/windows.md
- [pi-rpc-cmd] https://unpkg.com/@earendil-works/pi-coding-agent@1.11.0/docs/rpc-commands.md
- [cc-trouble] https://code.claude.com/docs/en/troubleshoot-install ("Native binary not found after npm install", "Fix an npm 12 install")
- [cc-gwp] https://code.claude.com/docs/en/llm-gateway-protocol
- [npm-cc] https://registry.npmjs.org/@anthropic-ai/claude-code/latest; [npm-cc-tags] https://registry.npmjs.org/-/package/@anthropic-ai/claude-code/dist-tags
- [npm-oc] https://registry.npmjs.org/@opencode%2Fcli/latest; [npm-oc-ai] https://registry.npmjs.org/opencode-ai/latest
- [ps-ep] https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies
- [ms-cp] https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-createprocessw
- [vite] https://vite.dev/config/shared-options (`resolve.extensions`; via [O:crit-prod])
- [ant-cache] https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- [oai-cache] https://developers.openai.com/api/docs/guides/prompt-caching; [oai-reasoning] https://developers.openai.com/api/docs/guides/reasoning
- [cx-app] https://learn.chatgpt.com/docs/app-server.md; [cx-hooks] https://learn.chatgpt.com/docs/hooks.md; [cx-exec] https://learn.chatgpt.com/docs/non-interactive-mode.md
- [cx-readme] https://raw.githubusercontent.com/openai/codex/main/codex-rs/app-server/README.md (via [O:crit-gen], not opened by the reviser)
- [ai-fmt] https://aider.chat/docs/more/edit-formats.html; [ai-cmd] https://aider.chat/docs/usage/commands.html; [ai-opt] https://aider.chat/docs/config/options.html (via [O:crit-gen])
- [ai-src-coder] https://raw.githubusercontent.com/Aider-AI/aider/main/aider/coders/base_coder.py; [ai-src-cmd] https://raw.githubusercontent.com/Aider-AI/aider/main/aider/commands.py
- [acp-tools] https://agentclientprotocol.com/protocol/tool-calls
- [acp-fs] https://agentclientprotocol.com/protocol/file-system, [acp-term] https://agentclientprotocol.com/protocol/terminals, [acp-v2] https://agentclientprotocol.com/protocol/v2/migration, [acp-config] https://agentclientprotocol.com/protocol/session-config-options, [acp-turn] https://agentclientprotocol.com/protocol/prompt-turn, [acp-elicit] https://agentclientprotocol.com/protocol/v1/elicitation, [acp-session] https://agentclientprotocol.com/protocol/session-setup (via [O:protocols])
- [acp-reg] https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json
- [oc-acp] https://opencode.ai/docs/acp/
- [oc-perm] https://opencode.ai/docs/permissions/
- [oc-prov] https://opencode.ai/docs/providers/
- [oc-docs] https://opencode.ai/docs/
- [oc-config] https://opencode.ai/docs/config/
- [gem-acp] https://geminicli.com/docs/cli/acp-mode/
- [gem-install] https://geminicli.com/docs/get-started/installation
- [gem-baseurl] gateway vendors' pages on `GOOGLE_GEMINI_BASE_URL`: https://docs.litellm.ai/docs/tutorials/litellm_gemini_cli and https://www.developersdigest.tech/reference/gemini-cli/env-vars (search results, not opened)
- [codex-acp] https://github.com/agentclientprotocol/codex-acp
- [node-cp] https://nodejs.org/api/child_process.html ("Spawning .bat and .cmd files on Windows")
- [orca] https://github.com/stablyai/orca

---

## Appendix A. Core and adapter message codes

Registered in `crates/ade-core/messages.json` (`core` and `host` sections, F18); the window renders `core.<code>` and `host.<code>` from its catalogs. A denial also carries model text, English, written in the core as today.

| Code | Arguments | zh-CN | en |
|---|---|---|---|
| `runtime.none_ready` | — | 这台电脑上还没有可用的 agent | No agent on this computer is ready yet |
| `runtime.not_found` | runtime | 没有找到 {runtime} | {runtime} was not found |
| `runtime.npm_placeholder` | runtime | npm 跳过了 {runtime} 的安装步骤，程序还不能用 | npm skipped {runtime}'s install step, so the program cannot run yet |
| `runtime.chosen_not_ready` | runtime | 选定的 {runtime} 还不能用，任务没有开始 | The chosen agent, {runtime}, is not ready, so the task did not start |
| `runtime.version_low` | runtime, version, min | {runtime} {version} 太旧，需要 {min} 或更新 | {runtime} {version} is too old; {min} or newer is needed |
| `runtime.version_high` | runtime, version, max | {runtime} {version} 比本应用支持的版本新（支持到 {max} 以下），请更新 Secure ADE | {runtime} {version} is newer than this app supports (versions below {max}); update Secure ADE |
| `runtime.version_untested` | runtime, version, tested | {runtime} {version} 没有测试过（测试过：{tested}），已通过启动检查 | {runtime} {version} is untested (tested: {tested}); it passed the start check |
| `runtime.version_changed` | runtime, from, to | {runtime} 已从 {from} 变成 {to} | {runtime} changed from {from} to {to} |
| `runtime.launch_failed` | runtime, detail | {runtime} 的适配程序没能启动 | The adapter for {runtime} did not start |
| `runtime.protocol_major` | runtime, major | {runtime} 的适配程序用的是协议 v{major}，本应用用 v2 | The adapter for {runtime} speaks protocol v{major}; this app speaks v2 |
| `runtime.handshake_failed` | runtime, detail | {runtime} 启动了，但没有按时应答 | {runtime} started but did not answer in time |
| `runtime.probe_spent` | runtime | 检查 {runtime} 时它发出了模型请求，所以没有通过 | {runtime} sent a model request while being checked, so the check failed |
| `runtime.not_signed_in` | runtime | {runtime} 还没有登录 | {runtime} is not signed in |
| `runtime.no_service` | runtime | 没有能给 {runtime} 用的模型服务 | No model service here works with {runtime} |
| `runtime.no_models` | runtime | {runtime} 没有可用的模型 | {runtime} has no model to use |
| `runtime.coverage_short` | runtime, classes | 这个任务限制了{classes}，而 {runtime} 做这些事之前不一定先问，也关不掉它们，所以不能用它运行这个任务 | This task restricts {classes}, and {runtime} may do these without asking first and cannot switch them off, so it cannot run this task |
| `runtime.stage_needs_full` | runtime | 流水线步骤需要每个调用都先问的 agent，{runtime} 不是 | Pipeline stages need an agent that asks before every call; {runtime} does not |
| `runtime.stage_needs_app_tools` | runtime | 流水线步骤要用 Secure ADE 的工具交付结果，{runtime} 没有这些工具 | Pipeline stages hand in their work through Secure ADE's tools, which {runtime} does not have |
| `runtime.limit_not_metered` | runtime | 这样运行时，{runtime} 的用量没有按美元计价，设了花费上限就不能这样运行 | Run this way, {runtime}'s usage is not priced in US dollars, so it cannot run under a spend limit |
| `runtime.limit_on_plan` | runtime | {runtime} 用套餐登录：花费上限和预算不按美元执行，套餐自己的额度和轮数上限照常有效 | {runtime} uses a plan sign-in: the spend limit and budget are not enforced in dollars; the plan's own limits and the turn limits still hold |
| `runtime.host_refused` | runtime, host | {runtime} 要连接 {host}，这个主机不在它登录用的主机里，已拦下 | {runtime} tried to reach {host}, which is not among its sign-in's hosts; it was blocked |
| `runtime.own_hosts_none` | runtime | {runtime} 的条目没有列出它登录用的主机，它的模型请求会被拦下，直到你允许那些主机 | {runtime}'s entry lists no host of its own sign-in, so its model requests are blocked until you allow those hosts |
| `policy.stage.background_work` | — | 流水线的这一步里不能用后台工作，已拒绝 | A pipeline stage runs no background work; refused |
| `policy.stage.foreground_agent` | — | 流水线的这一步里，子 agent 只能在前台运行，已拒绝 | In a pipeline stage, subagents run in the foreground only; refused |
| `policy.stage.foreground_command` | — | 流水线的这一步里，命令只能在前台运行，已拒绝 | In a pipeline stage, commands run in the foreground only; refused |
| `runtime.coverage_violation` | runtime, class | {runtime} 没有先问就运行了一个「{class}」调用，而它本应先问；已记录 | {runtime} ran a "{class}" call without asking, though it should have asked; it was recorded |
| `runtime.tools_unclassified` | runtime, tools | {runtime} 有本应用不认识的工具：{tools}；调用它们时会先问你 | {runtime} has tools the app does not know: {tools}; their calls ask you first |
| `runtime.entry_invalid` | file, detail | Agent 条目 {file} 有问题，没有加载 | The agent entry {file} has a problem and was not loaded |
| `runtime.map_invalid` | file, detail | 工具对照表 {file} 有问题，没有加载 | The tool map {file} has a problem and was not loaded |
| `runtime.install_hash` | runtime | 要运行的安装命令和显示的不一样，已拒绝 | The install command to run differs from the one shown; refused |
| `runtime.install_exit` | runtime, code | {runtime} 的安装程序以代码 {code} 结束 | The installer for {runtime} ended with code {code} |
| `runtime.chosen_invalid` | path, detail | {path} 不是这个 agent 的程序 | {path} is not this agent's program |
| `task.ctl.not_offered` | op, runtime | {runtime} 不支持「{op}」 | {runtime} does not offer "{op}" |
| `task.notice.turns_limit` | turns | 已到 {turns} 轮上限，任务已停止 | The limit of {turns} turns was reached; the task was stopped |
| `task.notice.paused_own_login` | — | 这个 agent 用自己的登录：后台任务结束时它仍可能回答一次，但它的工具调用都会被拒绝 | This agent uses its own sign-in: a background job that ends may still make it answer once, but its tool calls are all refused |
| `task.notice.quota` | resets | 已到套餐的用量上限{resets, select, none {} other {，{resets} 恢复}} | The plan's usage limit was reached{resets, select, none {} other {; it resets {resets}}} |
| `task.notice.signin` | runtime | {runtime} 需要重新登录，任务已停止 | {runtime} needs to sign in again; the task was stopped |
| `policy.ask.other` | tool, runtime | {runtime} 的工具 {tool} 没有归类，需要你决定 | {runtime}'s tool {tool} is not classified; you decide |
| `policy.ask.unrecognized` | tool, keys | {tool} 带了不认识的字段：{keys} | {tool} carries fields the app does not know: {keys} |
| `policy.ask.no_path` | — | 没有给出目标路径 | No target path given |
| `policy.write_extra_keys` | tool, keys | 写文件只能改它列出的文件，{tool} 还带了 {keys}，已拒绝 | A write covers exactly the files it names; {tool} also carries {keys}; refused |
| `policy.app_tool_unknown` | id | 没有叫 {id} 的 Secure ADE 工具 | There is no Secure ADE tool called {id} |

Model text of the new denials: `policy.write_extra_keys` "Denied by Secure ADE policy: a write covers exactly the files it names; call again with only the keys this tool documents."; `policy.app_tool_unknown` "Denied: there is no such Secure ADE tool."; `runtime.coverage_short` and its siblings refuse before a task starts and have none.

`host` section (the adapters' own codes, `msg::HOST_CODES`):

| Code | zh-CN | en |
|---|---|---|
| `host.protocol_major` | agent 适配程序不支持这个协议版本 | The agent adapter does not support this protocol version |
| `host.runtime_failed` | agent 程序退出了 | The agent program exited |
| `host.runtime_error` | agent 程序报了错，下面是它自己的话 | The agent program reported an error; its own words follow |
| `host.restriction_failed` | agent 适配程序没能按任务的限制关掉工具，任务没有开始 | The agent adapter could not switch tools off as the task requires, so the task did not start |

`host.runtime_error` serves every adapter's own errors (pi's `extension_error` among them); an adapter's code of its own goes in `detail`, prefixed with its runtime's id. `host.settings_rejected` takes `{runtime}` instead of naming Claude Code (F38); `host.bad_config` and `host.api_error` stay as they are.

## Appendix B. UI catalog keys

Every key in `src/i18n/locales/zh-CN.json` and `en.json`. Parameters in braces are typed in `src/i18n/params.ts`.

**Agent picker**

| Key | zh-CN | en |
|---|---|---|
| `agent.chip.label` | Agent | Agent |
| `agent.chip.tip` {name, source} | {name}（{source}） | {name} ({source}) |
| `agent.source.task` | 这个任务选的 | Chosen for this task |
| `agent.source.stage` | 来自流水线步骤 | From the pipeline stage |
| `agent.source.lane` | 来自这一路 | From this lane |
| `agent.source.role` {role} | 来自角色：{role} | From the role {role} |
| `agent.source.project` | 项目默认 | Project default |
| `agent.source.app` | 应用默认 | App default |
| `agent.source.first_ready` | 第一个可用的 agent | The first agent that is ready |
| `agent.pop.title` | 选择 agent | Choose an agent |
| `agent.pop.filter` | 筛选 agent | Filter agents |
| `agent.pop.manage` | 管理 agent… | Manage agents… |
| `agent.pop.group.ready` | 可用 | Ready |
| `agent.pop.group.attention` | 需要处理 | Needs attention |
| `agent.pop.group.missing` | 未安装 | Not installed |
| `agent.pop.install` | 安装 | Install |
| `agent.auth.gateway` | 模型服务（API key） | Model service (API key) |
| `agent.auth.own_login` | agent 自己的登录 | The agent's own sign-in |
| `agent.switch.dropped` {runtime, controls} | {runtime} 没有：{controls} | {runtime} does not offer: {controls} |

**Coverage**

| Key | zh-CN | en |
|---|---|---|
| `coverage.full` | 每次调用都先问 | Asks before every call |
| `coverage.partial` | 有些调用不先问 | Some calls run without asking |
| `coverage.full.tip` | 这个 agent 的每个工具调用都先经过本应用的规则 | Every tool call this agent makes goes through the app's rules first |
| `coverage.partial.tip` | 这个 agent 自己决定一部分调用，不先问本应用；这些调用会被记录并标出 | This agent runs some calls without asking the app first; those calls are recorded and marked |
| `coverage.web_unenforced` | 这个 agent 可能会上网 | This agent may go online |
| `coverage.web_unenforced.tip` | 这个任务关了网页，但这个 agent 上网之前不一定先问，也关不掉；它上网会被记录 | Web is off for this task, but this agent may go online without asking and cannot switch it off; its web calls are recorded |
| `coverage.cell.pre` {class} | {class}：每次都先问 | {class}: asked before every call |
| `coverage.cell.contained` {class} | {class}：agent 自己会拦下 | {class}: the agent refuses these itself |
| `coverage.cell.ask` {class} | {class}：agent 觉得需要时才问 | {class}: asked only when the agent chooses to |
| `coverage.cell.observe` {class} | {class}：只在运行时看到 | {class}: seen only as it runs |
| `coverage.cell.off` {class} | {class}：这里没有这类工具 | {class}: no such tool here |
| `coverage.measured` | 已实测 | Measured |
| `coverage.declared` | 按 agent 的说明，未经测试 | As the agent declares; not tested |

**Agents page**

| Key | zh-CN | en |
|---|---|---|
| `agents.title` | Agent | Agents |
| `agents.status.ready` | 可用 | Ready |
| `agents.status.signin` | 需要登录 | Needs sign-in |
| `agents.status.update` | 需要更新 | Needs an update |
| `agents.status.untested` | 未经测试的版本 | Untested version |
| `agents.status.missing` | 未安装 | Not installed |
| `agents.status.error` | 出错 | Error |
| `agents.default` | 默认 agent | Default agent |
| `agents.set_default` | 设为默认 | Make default |
| `agents.recheck` | 重新检查 | Check again |
| `agents.update` | 更新 | Update |
| `agents.choose_file` | 选择文件… | Choose file… |
| `agents.reveal` | 在资源管理器中显示 | Show in Explorer |
| `agents.remove_entry` | 删除这个条目 | Remove this entry |
| `agents.modified` | 已修改 | Modified |
| `agents.user_map` | 用户的工具对照表 | User's tool map |
| `agents.version` {version} | 版本 {version} | Version {version} |
| `agents.range` {range} | 支持 {range} | Supports {range} |
| `agents.tested` {versions} | 测试过 {versions} | Tested on {versions} |
| `agents.source.native` | 官方安装程序 | Official installer |
| `agents.source.winget` | WinGet | WinGet |
| `agents.source.npm` | npm | npm |
| `agents.source.managed` | 它自己的安装管理 | Its own installer |
| `agents.source.path` | 在 PATH 里找到 | Found on PATH |
| `agents.source.chosen` | 你选的文件 | A file you chose |
| `agents.source.other` {name} | {name} | {name} |
| `agents.more_acp` | 更多 ACP agent | More ACP agents |
| `agents.add` | 添加 agent… | Add an agent… |
| `agents.problems` | 有问题的条目 | Entries with problems |
| `agents.caps.title` | 它能做什么 | What it can do |
| `agents.coverage.title` | 哪些调用先问本应用 | Which calls ask the app first |
| `agents.isolation.title` | 这里加载什么 | What loads here |
| `agents.isolation.none` {parts} | 在这里，它不加载你的{parts} | Here it loads none of your {parts} |
| `agents.isolation.some` {parts} | 在这里，它会加载你的{parts} | Here it loads your {parts} |
| `agents.side_hosts` {hosts} | 它还会直接连接：{hosts} | It also connects directly to: {hosts} |
| `agents.fix` | 修复 | Fix |
| `agents.update.in_use` {runtime} | 有任务正在用 {runtime}，这种安装方式在它运行时可能更新失败；等任务结束再更新 | A task is using {runtime}, and this kind of install may fail to update while it runs; update when the task has ended |
| `agents.signin.title` | 登录 | Sign-in |
| `agents.signin.gateway` {services} | 通过模型服务：{services} | Through model services: {services} |
| `agents.signin.own` {label} | 已登录：{label} | Signed in: {label} |
| `agents.signin.own_none` | 还没有登录 | Not signed in |
| `agents.signin.go` | 去登录 | Sign in |
| `agents.signin.provider` | 选择要登录的服务 | Choose the service to sign in to |
| `agents.terminal.confirm` {command} | 将在终端窗口里运行：{command} | This runs in a terminal window: {command} |

**What loads** (the parts of `isolation`, §4.2; joined into `agents.isolation.*` with `Intl.ListFormat`)

| Key | zh-CN | en |
|---|---|---|
| `isolation.part.sign_in` | 登录 | sign-in |
| `isolation.part.settings` | 设置 | settings |
| `isolation.part.hooks` | hooks | hooks |
| `isolation.part.mcp` | MCP 服务 | MCP servers |
| `isolation.part.extensions` | 扩展 | extensions |
| `isolation.part.skills` | 技能 | skills |
| `isolation.part.commands` | 自定义命令 | custom commands |
| `isolation.part.context_files` | 项目说明文件（如 AGENTS.md） | project instruction files (such as AGENTS.md) |
| `isolation.part.rules` | 规则 | rules |
| `isolation.part.notify` | 通知程序 | notify programs |

**The doctor**

| Key | zh-CN | en |
|---|---|---|
| `doctor.found` | 找到程序 | Program found |
| `doctor.version` | 版本 | Version |
| `doctor.launch` | 能启动 | Starts |
| `doctor.handshake` | 能应答 | Answers |
| `doctor.spend` | 检查不产生费用 | Checking costs nothing |
| `doctor.sign_in` | 登录或模型服务 | Sign-in or model service |
| `doctor.models` | 可用的模型 | Models |
| `doctor.check.shell` | 命令行 | Shell |
| `doctor.check.shell.found` {path} | 用 {path} | Uses {path} |
| `doctor.check.shell.powershell` | 没找到 Git Bash，pi 用 PowerShell 运行命令 | No Git Bash found; pi runs commands in PowerShell |
| `doctor.check.own_hosts` | 登录用的主机 | Sign-in hosts |
| `doctor.state.pass` | 通过 | Passed |
| `doctor.state.warn` | 注意 | Note |
| `doctor.state.fail` | 未通过 | Failed |
| `doctor.state.skip` | 未检查 | Not checked |
| `doctor.summary` {passed, total} | {passed}/{total} 项通过 | {passed} of {total} passed |
| `doctor.running` | 正在检查… | Checking… |

**Install sheet**

| Key | zh-CN | en |
|---|---|---|
| `install.title` {runtime} | 安装 {runtime} | Install {runtime} |
| `install.method.powershell` | PowerShell 安装程序 | PowerShell installer |
| `install.method.winget` | WinGet | WinGet |
| `install.method.npm` | npm | npm |
| `install.method.link` | 下载页 | Download page |
| `install.method.other` {name} | {name} | {name} |
| `install.copy` | 复制 | Copy |
| `install.facts.source` | 来源 | Source |
| `install.facts.publisher` | 发布者 | Publisher |
| `install.facts.changes` | 会改动 | Changes |
| `install.facts.needs` | 需要 | Needs |
| `install.change.path_user` | 把它的文件夹加进你的 PATH | Adds its folder to your PATH |
| `install.change.folder` {path} | 装到 {path} | Installs into {path} |
| `install.change.auto_update` | 以后自己更新 | Updates itself later |
| `install.change.no_auto_update` | 不会自己更新 | Does not update itself |
| `install.change.interactive` | 安装时会问你问题 | Asks you questions while installing |
| `install.need.node` {version} | Node.js {version} 或更新 | Node.js {version} or newer |
| `install.need.windows` {version} | Windows {version} 或更新 | Windows {version} or newer |
| `install.need.generic` {name, version} | {name} {version} 或更新 | {name} {version} or newer |
| `install.console.done` | 安装命令已结束。按回车关闭这个窗口。 | The install command has ended. Press Enter to close this window. |
| `install.run` | 在终端中运行 | Run in a terminal |
| `install.self` | 我自己来 | I'll do it myself |
| `install.cancel` | 取消 | Cancel |
| `install.waiting` {elapsed} | 正在等待安装窗口… {elapsed} | Waiting for the installer window… {elapsed} |
| `install.found` {version} | 已找到，版本 {version} | Found, version {version} |
| `install.closed_not_found` | 安装窗口已关闭，但没有找到它 | The installer window closed and it was not found |
| `install.retry` | 重试 | Try again |
| `install.docs` | 看安装说明 | Read the install guide |
| `install.step.check` | 核对命令 | Check the command |
| `install.step.run` | 安装 | Install |
| `install.step.detect` | 检测 | Detect |

**First run**

| Key | zh-CN | en |
|---|---|---|
| `onboard.title` | 先选一个干活的 agent | Pick the agent that does the work |
| `onboard.lead` | Secure ADE 用你电脑上的 agent 干活。装一个，或者用已经装好的。 | Secure ADE works through an agent on your computer. Install one, or use one you have. |
| `onboard.claude.blurb` | Anthropic 的编程 agent。在这里用你添加的模型服务（API key）。 | Anthropic's coding agent. Here it runs on a model service you add (an API key). |
| `onboard.pi.blurb` | 开源的编程 agent。可以用它自己的登录，也可以用你在这里添加的模型服务。 | An open-source coding agent. It can use its own sign-in or a model service you add here. |
| `onboard.more` | 更多 agent… | More agents… |
| `onboard.elsewhere` | 已经装在别处？选择文件… | Installed somewhere else? Choose the file… |
| `onboard.fix.update` | 更新 | Update |
| `onboard.fix.signin` | 去登录 | Sign in |
| `onboard.fix.service` | 添加模型服务 | Add a model service |
| `onboard.send_blocked` | 还没有可用的 agent | No agent is ready yet |

**Actions** (the zh-CN labels keep today's `tool.*` words, F9)

| Key | zh-CN | en |
|---|---|---|
| `action.read.verb` / `.label` | 读文件 / 读取 | Read a file / Read |
| `action.write.verb` / `.label` | 写文件 / 写入 | Write a file / Write |
| `action.edit.verb` / `.label` | 改文件 / 编辑 | Edit a file / Edit |
| `action.run_command.verb` / `.label` | 运行命令 / 命令 | Run a command / Command |
| `action.search.verb` / `.label` | 搜索文件 / 搜索 | Search files / Search |
| `action.list.verb` / `.label` | 列出文件夹 / 列目录 | List a folder / List folder |
| `action.web_fetch.verb` / `.label` | 抓取网页 / 抓取网页 | Fetch a web page / Fetch web page |
| `action.web_search.verb` / `.label` | 搜索网页 / 搜索网页 | Search the web / Search the web |
| `action.spawn_agent.verb` / `.label` | 启动子 agent / 子任务 | Start a sub-agent / Subtask |
| `action.ask_user.verb` / `.label` | 向你提问 / 提问 | Ask you / Question |
| `action.plan.verb` / `.label` | 更新计划 / 计划 | Update its plan / Plan |
| `action.workflow.verb` / `.label` | 运行工作流 / 工作流 | Run a workflow / Workflow |
| `action.skill.verb` / `.label` | 加载技能 / 技能 | Load a skill / Skill |
| `action.app_tool.verb` / `.label` | 用 Secure ADE 的工具 / 工具 | Use a Secure ADE tool / Tool |
| `action.internal.verb` / `.label` | agent 内部操作 / 内部 | Agent bookkeeping / Internal |
| `action.other.verb` / `.label` | 没有归类的工具 / 其他 | Unclassified tool / Other |
| `action.change.delete` | 删除 | Delete |
| `action.change.move` {to} | 移动到 {to} | Move to {to} |
| `action.targets` {n} | {n} 个文件 | {n, plural, one {# file} other {# files}} |
| `action.background` | 在后台运行 | Runs in the background |
| `action.observed` | 未经询问 | Ran without asking |
| `action.observed.tip` | 这个 agent 没有先问就运行了它 | This agent ran it without asking first |

**App tools** (replacing `tool.mcp_ade_*`, same words)

| Key | zh-CN | en |
|---|---|---|
| `app_tool.memory_search` | 查记忆 | Search memory |
| `app_tool.memory_propose` | 提议记忆 | Propose memory |
| `app_tool.run_check` | 检查 | Run check |
| `app_tool.view_changes` | 看改动 | View changes |
| `app_tool.plan_propose` | 提议计划 | Propose plan |
| `app_tool.stage_inputs` | 读交接包 | Read handoff |
| `app_tool.submit_plan` | 交方案 | Submit plan |
| `app_tool.submit_change` | 交改动 | Submit change |
| `app_tool.submit_tests` | 交测试 | Submit tests |
| `app_tool.submit_review` | 交审查 | Submit review |
| `app_tool.ask_user` | 提问 | Question |

**Cards: fields and the raw call** (the `call.field.*` keys replace `src/call.ts`'s `LABEL` literals)

| Key | zh-CN | en |
|---|---|---|
| `approval.raw.title` | 原始调用 | Raw call |
| `approval.raw.tool` | 工具 | Tool |
| `approval.raw.input` | 输入 | Input |
| `approval.raw.map` {map} | 分类依据：{map} | Classified by {map} |
| `approval.raw.hints` | agent 给的提示 | The agent's hints |
| `approval.runtime_chip` {runtime, tool} | {runtime} · {tool} | {runtime} · {tool} |
| `call.field.path` | 文件 | File |
| `call.field.folder` | 路径 | Path |
| `call.field.content` | 写入后的完整内容 | Full content after the write |
| `call.field.edit` | 把旧文本换成新文本 | Old text replaced by new text |
| `call.field.edit_all` | 把旧文本换成新文本（文件里每一处都换） | Old text replaced by new text (every match in the file) |
| `call.field.edit_n` {n} | 第 {n} 处修改 | Edit {n} |
| `call.field.cell_source` | 单元格的新内容 | New cell content |
| `call.field.cell` | 单元格 | Cell |
| `call.field.command` | 命令 | Command |
| `call.field.shell` | 由谁运行 | Run by |
| `call.field.timeout` | 时限（毫秒） | Time limit (ms) |
| `call.field.url` | 网址 | URL |
| `call.field.query` | 查询 | Query |
| `call.field.pattern` | 匹配 | Pattern |
| `call.field.agent_kind` | 子任务类型 | Subtask type |
| `call.field.prompt` | 交给它的话 | What it is told |
| `call.field.diff` | 和现在的文件比 | Against the file as it is |
| `call.field.said` | agent 写的说明（它自己的话，未验证） | The agent's description (its own words, unverified) |
| `call.field.unrecognized` | 不认识的字段 | Unrecognized field |

**Tasks, meter, text that named Claude Code** (§10.1 item 11)

| Key | zh-CN | en |
|---|---|---|
| `task.session.runtime` {runtime, version} | {runtime} {version} | {runtime} {version} |
| `task.runtime_notice.label` {runtime} | {runtime}： | {runtime}: |
| `task.own_login` | 使用 agent 自己的登录 | Using the agent's own sign-in |
| `task.egress_bypass` | 这个 agent 的网络不经过本应用 | This agent's network traffic does not go through the app |
| `task.queued_message` | 排队中 | Queued |
| `task.steered_message` | 已插话 | Sent mid-turn |
| `task.retry` {attempt, max} | 模型接口重试 {attempt}/{max} | Model API retry {attempt}/{max} |
| `task.retry.status` {attempt, max, status} | 模型接口重试 {attempt}/{max}（状态 {status}） | Model API retry {attempt}/{max} (status {status}) |
| `task.retry.resets` {resets} | 等套餐额度 {resets} 恢复 | Waiting for the plan's limit to reset {resets} |
| `task.meter.tip.source.app_prices` | 按 agent 报告的用量和本应用的价格计算 | From the usage the agent reports, at the app's prices |
| `task.meter.tip.source.agent` {runtime} | 按 {runtime} 报告的用量和花费计算 | From the usage and cost {runtime} reports |
| `task.meter.tip.limit_core` | 超过上限后，本应用在当前回答结束时停止任务 | Past the limit, the app stops the task when the current answer ends |
| `task.meter.estimate` | 估算 | Estimate |
| `task.meter.crosscheck` {figure} | 对照：{figure} | Cross-check: {figure} |
| `task.meter.turn_end_only` | 本轮结束时更新 | Updates when the turn ends |
| `task.meter.no_usage` | 这个 agent 不报告用量 | This agent does not report usage |
| `task.meter.tokens_only` | 只计 token | Tokens only |
| `task.meter.plan` | 套餐用量 | Plan usage |
| `task.meter.window` {name, used, resets} | {name}：已用 {used}%，{resets} 重置 | {name}: {used}% used, resets {resets} |
| `task.meter.tip.unpriced_runtime` {runtime} | 部分回答的模型没有价格：花费是 {runtime} 估算的 | Some answers' models have no price: {runtime} estimated the spend |
| `ctl.context.compact_now` | 立即压缩 | Compact now |
| `ctl.op.compact` | 压缩上下文 | compacting the context |
| `task.failed.compact` | 上下文没有压缩 | The context was not compacted |
| `home.spend.app_prices` | 花费上限按本应用的价格计量和执行 | The spend limit is metered and enforced at the app's prices |
| `home.spend.agent` {runtime} | 花费上限按 {runtime} 报告的数字执行 | The spend limit uses the figures {runtime} reports |
| `home.preview.no_commands` {runtime} | 不执行 {runtime} 的斜杠命令或 @文件：你写的内容只按文字发给 agent | {runtime}'s slash commands and @files are not run: what you write reaches the agent as text |

**Roles, projects, pipelines, runs**

| Key | zh-CN | en |
|---|---|---|
| `roles.runtime.label` | Agent | Agent |
| `roles.runtime.inherit` | 跟随项目 | Same as the project |
| `roles.runtime.needs_full` {runtime} | 只读角色需要写文件前先问、或能关掉写文件工具的 agent，{runtime} 两样都不行 | A read-only role needs an agent that asks before every write or can switch its write tools off; {runtime} can do neither |
| `roles.runtime.lacks` {runtime, controls} | {runtime} 没有：{controls} | {runtime} does not offer: {controls} |
| `project.runtime.label` | 默认 Agent | Default agent |
| `project.runtime.inherit` | 跟随应用默认 | Same as the app default |
| `pipeline.stage.runtime` | Agent | Agent |
| `pipeline.stage.runtime.inherit` | 跟随角色 | Same as the role |
| `pipeline.stage.needs_full` | 流水线步骤需要每个调用都先问的 agent | Pipeline stages need an agent that asks before every call |
| `pipeline.lane.runtime` | 这一路的 agent | This lane's agent |

**Capabilities grid**

| Key | zh-CN | en |
|---|---|---|
| `caps.settle` | 收尾检查 | End-of-turn check |
| `caps.questions` | 提问 | Questions |
| `caps.sub_agents` | 子 agent | Sub-agents |
| `caps.background` | 后台任务 | Background tasks |
| `caps.workflows` | 工作流（ultracode） | Workflows (ultracode) |
| `caps.effort` | 思考强度 | Effort |
| `caps.thinking_off` | 可以关掉思考 | Thinking can be turned off |
| `caps.fast` | 快速模式 | Fast mode |
| `caps.interrupt` | 打断 | Interrupt |
| `caps.steer` | 运行中插话 | Messages during a turn |
| `caps.model_switch` | 中途换模型 | Switch model mid-task |
| `caps.context` | 上下文用量 | Context usage |
| `caps.compaction` | 手动压缩 | Manual compaction |
| `caps.usage` | 用量报告 | Usage reports |
| `caps.app_tools` | Secure ADE 的工具 | Secure ADE tools |
| `caps.thinking_coupled` | 思考强度和思考开关是同一个设置 | Effort and thinking are one setting |
| `caps.quota` | 套餐用量 | Plan usage |
| `caps.streaming` | 逐字显示 | Streaming text |
| `caps.plan` | 计划更新 | Plan updates |
| `caps.native` | 自带 | Built in |
| `caps.emulated` | 由本应用补上 | Provided by the app |
| `caps.none` | 没有 | No |

**Runtime names** (built-in entries' `name_key`; D20, Q4)

| Key | zh-CN | en |
|---|---|---|
| `runtime.claude-code.name` | Claude Agent | Claude Agent |
| `runtime.claude-code.product` | Claude Code | Claude Code |
| `runtime.pi.name` | pi | pi |
| `runtime.opencode.name` | OpenCode | OpenCode |
| `runtime.gemini.name` | Gemini CLI | Gemini CLI |
| `runtime.codex.name` | Codex | Codex |
| `runtime.goose.name` | Goose | Goose |

`runtime.claude-code.product` names the program on the install card and in the doctor's evidence, where the user needs to know what they install (Q4 b); menus and pickers use `.name` (Q4 a).

**Changed** (F38): `home.preview.spend_usd` and `home.preview.spend_tokens` say "由本应用计量并强制" / "metered and enforced by the app"; `providers.wire.price.hint` no longer names Claude Code; `host.settings_rejected` takes `{runtime}`; `home.preview.no_commands` takes `{runtime}` (§10.1 item 11).

**Removed** (with the reason recorded in `tests/controls.test.mjs`'s list): the 32 `tool.*` keys, replaced by `action.*` and `app_tool.*`; `task.cc_notice.label`, `task.meter.tip.source`, `task.meter.tip.unpriced_sdk`, `task.meter.tip.sdk`, `task.meter.tip.gateway` and `task.meter.tip.limit`, replaced as above.

## Appendix C. The built-in tool maps

### C.1 `claude-code` (Claude Code ≥ 2.1.353)

Built from `BUILTIN_TOOL_NAMES` and the input interfaces of the pinned SDK (sdk.d.ts :247, sdk-tools.d.ts). The session's own list counts too: the project's probe found `Task` there, which the SDK's list lacks (F32). A tool whose input has no interface there gets its `keys` from MR.0's record of the tools and input schemas 2.1.353 sends the model (`tests/probe-runtimes.mjs`), before MR.4 ships the map (§12.5 item 15).

| Tool | Class | Facets | Keys | Escapes |
|---|---|---|---|---|
| `Read` | read | `paths: ["/input/file_path"]` | file_path, offset, limit, pages, allow_large | |
| `Write` | write | `path: /input/file_path`, `content: /input/content` | file_path, content | notebook_path, path |
| `Edit` | edit | `path: /input/file_path`, `edits: {one: {old: /input/old_string, new: /input/new_string, all: /input/replace_all}}` | file_path, old_string, new_string, replace_all | notebook_path, path |
| `NotebookEdit` | edit | `path: /input/notebook_path`, `cell: {id: /input/cell_id, source: /input/new_source, kind: /input/cell_type, mode: /input/edit_mode}` | notebook_path, cell_id, new_source, cell_type, edit_mode | file_path, path |
| `Glob` | search | `root: /input/path`, `name_pattern: /input/pattern` | pattern, path | |
| `Grep` | search | `root: /input/path`, `content_pattern: /input/pattern`, `file_glob: /input/glob` | pattern, path, glob, output_mode, -B, -A, -C, context, -n, -i, -o, type, head_limit, offset, multiline | |
| `Bash` | run_command | `command: /input/command`, `shell: {const: "bash"}`, `background: /input/run_in_background`, `timeout_ms: /input/timeout` | command, timeout, description, run_in_background, dangerouslyDisableSandbox, allowed_domains | |
| `PowerShell` | run_command | as `Bash`, `shell: {const: "powershell"}` | from the kit (expected as `Bash` without the sandbox key) | |
| `Monitor` | run_command | `command: /input/command`, `background: {const: true}`, `monitor: {const: true}`, `timeout_ms: /input/timeout_ms` | description, timeout_ms, command, allowed_domains, ws | |
| `WebFetch` | web_fetch | `url: /input/url` | url, prompt, offset | |
| `WebSearch` | web_search | `query: /input/query` | query, allowed_domains, blocked_domains | |
| `Agent`, `Task` (the name 2.1.353's session lists, F32) | spawn_agent | `agent_kind: /input/subagent_type`, `model: /input/model`, `effort: /input/effort`, `background: /input/run_in_background`, `prompt: /input/prompt` | description, prompt, subagent_type, model, effort, run_in_background, name, team_name, mode, isolation | isolation |
| `AskUserQuestion` | ask_user | `questions: /input/questions` | questions, answers, annotations, metadata | |
| `Workflow` | workflow | `script: /input/script`, `name: /input/name` | script, name, description, title, args, scriptPath, resumeFromRunId | |
| `Skill` | skill | `name: /input/skill` | from the kit | |
| `TodoWrite` | plan | `entries: /input/todos` | todos | |
| `EnterPlanMode`, `ExitPlanMode`, `SetGoal`, `TaskCreate`, `TaskGet`, `TaskList`, `TaskUpdate` | plan | — | per interface or the kit | |
| `TaskStop`, `ToolSearch`, `ListAgents`, `ListMcpResourcesTool`, `ReadMcpResourceTool`, `ReadMcpResourceDirTool`, `ReadNotifications`, `ReportFindings`, `SubagentHandback`, `WaitForMcpServers`, `EndConversation`, `CronList` | internal | — | per interface or the kit | |
| `EnterWorktree`, `ExitWorktree`, `CronCreate`, `CronDelete`, `ScheduleWakeup`, `RemoteTrigger`, `SendMessage`, `SendUserFile`, `SendUserMessage`, `SendFeedback`, `PushNotification`, `Artifact`, `ClaudeDesign`, `Projects`, `propose_skills`, `OfferChromeSetup`, `ShareOnboardingGuide`, `ShowOnboardingRolePicker`, `LSP` | other | `tool: /tool` | — | |
| `mcp__ade__{id}` | app_tool | `id: "{id}"` | — | |
| `mcp__{server}__{tool}` | other | `server: "{server}"`, `tool: "{tool}"` | — | |
| default | other | | | |

Today's `LS`, `NotebookRead`, `MultiEdit`, `BashOutput`, `KillShell`, `KillBash` and `TaskOutput` are in neither the SDK's list nor the tools of 2.1.353's session (F32) and get no rule; a call by one of those names is `other` (NY4's stale names, F12), and the tests that used them are rewritten (§1.4). `Task` keeps its rule: the session lists it.

### C.2 `pi` (pi ≥ 1.1.0)

From pi's tool typings ([O:pi] §3).

| Tool | Class | Facets | Keys |
|---|---|---|---|
| `read` | read | `paths: ["/input/path"]` | path, offset, limit |
| `write` | write | `path: /input/path`, `content: /input/content` | path, content |
| `edit` | edit | `path: /input/path`, `edits: {each: /input/edits, item: {old: /oldText, new: /newText}}` | path, edits |
| `bash` | run_command | `command: /input/command`, `shell: {const: "bash"}` | command, timeout |
| `powershell` | run_command | `command: /input/command`, `shell: {const: "powershell"}` | command, timeout |
| `grep` | search | `root: /input/path`, `content_pattern: /input/pattern`, `file_glob: /input/glob` | pattern, path, glob, ignoreCase, literal, context, limit |
| `find` | search | `root: /input/path`, `name_pattern: /input/pattern` | pattern, path, limit |
| `ls` | list | `path: /input/path` | path, limit |
| `ade_ask_user` | ask_user | `questions: /input/questions` | questions |
| `ade_{id}` | app_tool | `id: "{id}"` | — |
| default | other | | |

`timeout` units are pi's; the policy reads no timeout, the card shows the raw value.

### C.3 `acp` (any ACP v1 agent)

Channel rules first, then ACP kinds (W17). `keys: null` throughout: an ACP agent's raw input is its own, so nothing reaches "allow" on facets alone unless an agent's own map (C.4) lists its keys.

| Match | Class | Facets |
|---|---|---|
| channel `fs/read_text_file` | read | `paths: ["/input/path"]` (keys: sessionId, path, line, limit) |
| channel `fs/write_text_file` | write | `path: /input/path`, `content: /input/content` (keys: sessionId, path, content) |
| kind `read` | read | `paths: {each: /hints/locations, item: /path}` |
| kind `edit` | edit | `targets: {each: /hints/locations, item: {path: /path}}`: one target per location, so an edit of several files is decided file by file |
| kind `delete` | write | `targets: {each: /hints/locations, item: {path: /path, change: {const: "delete"}}}` |
| kind `move` | write | `path: {first: [/hints/locations/0/path]}`, `to: {first: [/hints/locations/1/path]}`, `change: {const: "move"}` |
| kind `search` | search | — |
| kind `execute` | run_command | — |
| kind `fetch` | web_fetch | — |
| kind `think` | plan | — |
| kind `switch_mode` | internal | — |
| kind `other`, default | other | `tool: /tool` |

The channel rules list exact keys because the adapter, not the agent, defines those inputs (ACP's own schemas).

### C.4 `acp-opencode` (extends `acp`)

Rules by OpenCode's tool names, with their keys, are written in MR.8 from E10's record (the tools and input schemas OpenCode sends the fake model, and the names its ACP tool calls carry). Until then OpenCode runs on C.3 alone, every non-channel call reaches a person, and its status says so.

## Appendix D. The built-in registry entries

Each rule of `detect` may name its `source` for the Agents page. Hues are OKLCH hue angles. `capabilities` repeat §2.1's columns.

### D.1 `claude-code`

```jsonc
{
  "schema": 1,
  "id": "claude-code",
  "name_key": "runtime.claude-code.name",
  "glyph": { "text": "C", "hue": 45 },
  "protocol": "v2",
  "adapter": { "command": "{node}", "args": ["{adapters}/claude-code/main.ts"] },
  "agent": {
    "detect": [
      { "path": "%USERPROFILE%\\.local\\bin\\claude.exe", "source": "native" },
      { "on_path": "claude", "source": "path" },
      { "npm_bin": { "package": "@anthropic-ai/claude-code", "bin": "claude" }, "source": "npm" }
    ],
    "version": { "args": ["--version"], "pattern": "^(\\d+\\.\\d+\\.\\d+) \\(Claude Code\\)", "scheme": "semver" },
    "compat": { "range": ">=2.1.327, <3.0.0",
                "tested": [ { "version": "2.1.353", "coverage": { "*": "pre" }, "app_tool_max_s": null } ],
                "newer": "probe" },
    "install": [
      { "id": "native", "shell": "powershell", "command": "irm https://claude.ai/install.ps1 | iex",
        "source": "https://claude.ai/install.ps1", "docs": "https://code.claude.com/docs/en/setup",
        "publisher": "Anthropic", "changes": ["folder:%USERPROFILE%\\.local"], "auto_updates": true, "interactive": false },
      { "id": "winget", "shell": "cmd", "command": "winget install Anthropic.ClaudeCode",
        "docs": "https://code.claude.com/docs/en/setup", "publisher": "Anthropic", "auto_updates": false, "interactive": false }
    ],
    "update": [
      { "source": "native", "args": ["update"] },
      { "source": "winget", "shell": "cmd", "command": "winget upgrade Anthropic.ClaudeCode", "busy_blocks": true },
      { "source": "npm", "shell": "cmd", "command": "npm install -g @anthropic-ai/claude-code@latest" }
    ],
    "login": { "args": ["auth", "login"] },
    "docs": "https://code.claude.com/docs/en/setup"
  },
  "auth": { "modes": ["gateway"], "prefer": ["gateway"],
            "gateway": { "formats": ["anthropic"], "side_hosts": ["api.anthropic.com"] } },
  "isolation": { "gateway": { "loads": [] } },
  "capabilities": { "…": "§2.1, Claude Code column" },
  "tools": "claude-code",
  "models": { "own_login": { "source": "probe" } },
  "protected_paths": [".claude/**", ".mcp.json", "CLAUDE.md", "CLAUDE.local.md"],
  "scratch_paths": [],
  "env_pass": ["CLAUDE_CODE_GIT_BASH_PATH"]
}
```
Sources: W5 and W32 (detection, versions, installs, updates per source; WinGet cannot replace a running program, hence `busy_blocks`), W31 (the npm program and its placeholder; no npm install method), W6 (`claude auth login`), W33 (`side_hosts`), F20 and today's `PASS_ENV` (protected paths, `env_pass`). The first draft's `agent_header` is gone with the usage tap (Q9): turns are counted from the adapter's `usage` events without `agent` (§7.4). The range's lower bound is W2's highest minimum until MR.1's inventory replaces it; MR.9 adds the `stable` tag's version to `tested`. Turning on own login (Q1) adds `"own_login"` to `auth.modes` and `auth.prefer`, an `isolation.own_login` profile (`["sign_in"]`), and the hosts Claude Code calls when signed in, recorded as §7.2 says.

### D.2 `pi`

```jsonc
{
  "schema": 1,
  "id": "pi",
  "name_key": "runtime.pi.name",
  "glyph": { "text": "π", "hue": 265 },
  "protocol": "v2",
  "adapter": { "command": "{node}", "args": ["{adapters}/pi/main.ts"] },
  "agent": {
    "detect": [
      { "pointer": { "file": "%PI_CODING_AGENT_DIR%\\install\\current-version",
                     "path": "%PI_CODING_AGENT_DIR%\\install\\releases\\{content}\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\rpc-entry.js" },
        "runner": "node", "source": "managed" },
      { "pointer": { "file": "%USERPROFILE%\\.pi\\agent\\install\\current-version",
                     "path": "%USERPROFILE%\\.pi\\agent\\install\\releases\\{content}\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\rpc-entry.js" },
        "runner": "node", "source": "managed" },
      { "npm": { "package": "@earendil-works/pi-coding-agent", "entry": "dist/bundle/rpc-entry.js" }, "runner": "node", "source": "npm" }
    ],
    "runners": { "node": [ { "path": "%LOCALAPPDATA%\\pi-node\\current\\node.exe" },
                           { "on_path": "node", "min": "22.19.0" },
                           { "app": "node" } ] },
    "version": { "from": "package_json", "scheme": "semver" },
    "compat": { "range": ">=1.1.0, <2.0.0", "tested": [], "newer": "probe" },
    "install": [
      { "id": "installer", "shell": "powershell", "command": "irm https://pi.dev/install.ps1 | iex",
        "source": "https://pi.dev/install.ps1", "docs": "https://unpkg.com/@earendil-works/pi-coding-agent@1.11.0/docs/quickstart.md",
        "publisher": "@earendil-works", "changes": ["path_user", "folder:%USERPROFILE%\\.pi\\agent", "folder:%LOCALAPPDATA%\\pi-node"],
        "auto_updates": false, "interactive": true },
      { "id": "npm", "shell": "cmd", "command": "npm install -g --ignore-scripts @earendil-works/pi-coding-agent",
        "docs": "https://unpkg.com/@earendil-works/pi-coding-agent@1.11.0/docs/quickstart.md",
        "publisher": "@earendil-works", "needs": ["node>=22.19"], "auto_updates": false, "interactive": false }
    ],
    "login": { "shell": "cmd", "command": "pi auth login {provider}", "providers": "<E17>" },
    "docs": "https://unpkg.com/@earendil-works/pi-coding-agent@1.11.0/README.md"
  },
  "auth": { "modes": ["gateway", "own_login"], "prefer": ["gateway", "own_login"],
            "gateway": { "formats": ["anthropic"] }, "own_login": { "hosts": {} } },
  "isolation": { "gateway": { "loads": [] }, "own_login": { "loads": ["sign_in", "settings"] } },
  "capabilities": { "…": "§2.1, pi column" },
  "tools": "pi",
  "models": { "own_login": { "source": "probe" } },
  "protected_paths": [".pi/**", ".agents/skills/**", "AGENTS.md", "AGENTS.override.md"],
  "scratch_paths": [],
  "env_pass": ["PI_CODING_AGENT_DIR"]
}
```
Sources: W10, W14, W15, W28, W29 and [O:pi] §16 (detection, versions, installs, login, Node, the tools); the runners follow pi's own launchers (W28); the login runs pi's launcher through `cmd`, since a fresh PowerShell would pick `pi.ps1` and refuse it (W27, W28); in own-login mode pi reads its own folder's sign-in and settings, while `-ne -ns -np -nc --no-mcp` keep its extensions, skills, templates, context files and MCP servers out (§5.2); `auto_updates: false` is the default this spec assumes until MR.0 records otherwise; protected paths from [O:coupling] §3 E (pi's security and configuration pages); MR.7 adds `1.11.x` to `tested` and fills `own_login.hosts` and `login.providers` (E17).

### D.3 `opencode`

```jsonc
{
  "schema": 1,
  "id": "opencode",
  "name_key": "runtime.opencode.name",
  "glyph": { "text": "O", "hue": 150 },
  "protocol": "acp",
  "agent": {
    "detect": [ { "on_path": "opencode", "source": "path" },
                { "npm_bin": { "package": "@opencode/cli", "bin": "opencode" }, "source": "npm" },
                { "npm_bin": { "package": "opencode-ai", "bin": "opencode" }, "source": "npm" } ],
    "version": { "args": ["--version"], "pattern": "(\\d+\\.\\d+\\.\\d+)", "scheme": "semver" },
    "compat": { "acp_protocol": 1, "range": "<E10>", "tested": [], "newer": "probe" },
    "launch": { "args": ["acp"], "env": {} },
    "ask_all": { "env": { "<E10>": "{\"permissions\":[{\"action\":\"*\",\"resource\":\"*\",\"effect\":\"ask\"}]}" } },
    "install": [
      { "id": "npm", "shell": "cmd", "command": "npm install -g @opencode/cli",
        "docs": "https://opencode.ai/docs/", "publisher": "OpenCode", "needs": ["node"], "interactive": false },
      { "id": "zip", "link": "https://opencode.ai/docs/" }
    ],
    "login": { "args": ["auth", "login"] },
    "docs": "https://opencode.ai/docs/acp/"
  },
  "auth": { "modes": ["own_login"], "prefer": ["own_login"] },
  "isolation": { "own_login": { "loads": "<E10>" } },
  "capabilities": { "…": "§2.1, OpenCode column" },
  "tools": "acp-opencode",
  "models": { "own_login": { "source": "probe", "option": { "category": "model" } } },
  "controls": { "effort": { "option": { "id": "effort" }, "values": "<E10>" } },
  "protected_paths": ["opencode.json", "opencode.jsonc", ".opencode/**"],
  "scratch_paths": []
}
```
Sources: W21, W22, W36, [oc-config] (the project configuration files). MR.8 fills the `<E10>` values, and adds `"gateway"` to `auth.modes` with its recipe when E10 shows the provider override works.

### D.4 to D.6 `gemini`, `codex`, `goose` (untested)

| Entry | detect | launch | ask_all | install | auth |
|---|---|---|---|---|---|
| `gemini` | `npm_bin` `@google/gemini-cli` `gemini` | `--acp` | none (no `setSessionMode`) | npm through `cmd` `npm install -g @google/gemini-cli` (needs Node 20, Windows 11 24H2) | own login |
| `codex` | `npm_bin` `@agentclientprotocol/codex-acp` `codex-acp`; a companion `on_path` `codex` passed as `CODEX_PATH` | — | env `INITIAL_AGENT_MODE=read-only` | npm through `cmd` `npm install -g @agentclientprotocol/codex-acp` | own login |
| `goose` | `on_path` `goose` | `acp` | none | a link to its repository | own login |

Sources: W23, W24, W20. Their `protected_paths` and `tested` are written in MR.11 from each agent's own documentation and the kit. codex-acp's read-only mode is what its entry would offer as `gate.contain` for `write` and `edit`, once E12 shows that calls of those classes are refused in it.


---

## Review and changes

Two critics reviewed the first draft on 2026-12-24: one for generality, who worked three more runtimes through the contract on paper ([O:crit-gen], "critic 1"), and one for feasibility and product ([O:crit-prod], "critic 2"). Their reports were handed to the reviser and are not files of the project. This section records, for every finding, whether it was **accepted**, **accepted in part** or **rejected**, why, and where the spec changed. "Checked" means the reviser confirmed the critic's fact in the code, on the dev machine or at the source before acting on it; the facts so confirmed are F24 to F38 and W27 to W38.

### R.1 How the findings were weighed

- **The owner's request first.** Use the user's own agent; detect it, or guide the install of pi or Claude Code; make the runtime layer general enough that others can add one (二开). A finding that brings that sooner, or makes it hold, was accepted.
- **No hardening the owner dropped.** The owner dropped the security focus on 2026-12-23, and step 5 left out hook-failure probes, "dishonest host" properties and the neutralizing of the user's own text by the owner's direction (F34). Findings that only add such hardening were rejected, even where right in themselves. The gate stays as it is, and so do the checks that keep what the window says true (coverage, isolation).
- **No defensive code, nothing hard-coded that blocks 二开** (the owner's rule). Fields and capabilities for runtimes that are not in this step were not added in case they come; §4.6 names each gap and the change it would need. Closed sets that would stop a third party (catalog keys, runners, error codes, labels) were opened.
- **One mechanism per problem.** Where both critics found one problem from two sides (the coverage model: CX-2 and E1; the meter: CX-6, CX-9 and B3; tools that change: IH-8 and G2), one design answers both.
- **Fix now what 2.0 could not change later.** The meaning of fields (token units), how an unknown enum value reads, one target or several, generic error codes. What a later v2 minor can add without breaking anything was deferred.

### R.2 The verdicts in short

- **Critic 1**: the promise "a new runtime is data" held only for runtimes shaped like Claude Code and pi. **Accepted.** D26 now states the promise exactly; §4.6 states 2.0's model, the gaps and what each takes; and the structural gaps that would have forced a break later are closed now (several targets per call, five coverage levels, fixed token units, tolerant enums, generic codes and keys, runners as data).
- **Critic 2**: twelve findings that matter most. **All twelve accepted in substance**: E1 (§2.3, Q10), B1 (D16, §7.3), A1 (§11.3), E6 (D11, D30), A5 and A6 (§5.2), A14 (F24), stored data (§10.3), the policy refactor (§1.4), MR.1's size and order (§12.2), the usage tap (Q9), the controls and labels (D18, D20, §2.4), and churn (§9.4, D30).

### R.3 Critic 1: generality

**Codex through its app-server (CX)**

| # | Finding | Decision | Why | Where |
|---|---|---|---|---|
| CX-1 | A call can change several files; facets hold one | Accepted in part | Checked: Codex's `fileChange` lists several `{path, kind, diff}` (W37), and an ACP edit can name several locations, so this is not Codex's alone. Facets hold `targets`; the policy decides each and one denial denies the call; cards show each; step 6 reads them. Rejected: a core parser for patch text, a core change per format for a runtime not in this step; its adapter can list the changes in `hints.changes`. | §1.1, §1.2, §1.6, §8.5, §10.2 item 5, C.3, §4.6 |
| CX-2 | The sandbox is not in the coverage model | Accepted | The same gap as critic 2's E1, seen from the runtime's side. Levels `contained` and `off`; `needs_control`; `init.restrictions`; the kit's `gate.restrictions`; coverage cells. Stages accept `pre` or `off` only, since their rules are path rules. | D6, §2.1, §2.3, §3.4, §9.2, App. B |
| CX-3 | A gate from config-file hooks; no failure mode; `defer` assumes a later ask | Accepted in part | Checked [cx-hooks] (W37). Accepted: after `defer` the runtime must ask again or not run the call; the kit tests it. Rejected: `gate.on_failure` and the fail-closed scenario: hook-failure probes are hardening the owner left out of step 5 (F34); the two gates shipped fail closed already (F4, W11), and a broken channel ends the task through its Job. | D8, §3.6, §9.2 |
| CX-4 | Grants that widen later calls | Rejected as a protocol field | Checked [cx-app] (W37). D7 now says it: an adapter answers for the one call and never accepts a widening; no field is needed for that. | D7, §3.6, §4.6 |
| CX-5 | Hosted web search escapes the gate | Accepted | With web off the adapter switches every web tool off, the runtime's own included, or the class is not `off`; the kit checks that the request offers no web tool. | §2.3, §9.2 |
| CX-6 | Token counts have no fixed meaning | Accepted | Checked: the meter adds input and cache reads (F30); OpenAI and Codex count cached tokens inside input and reasoning inside output (W35), so a Codex figure passed on unchanged costs about ten times its real input. §3.5 fixes Anthropic's units; adapters convert; the kit checks both conventions; cache fields are optional. | D28, §3.5, §9.2 |
| CX-7 | Turn endings for context, quota, sign-in, denials; unknown values | Accepted in part | `limit_context`, `quota`, `auth` and the rule that an unknown value reads as `other`. Claude Code reports these kinds too (W34), so they are not Codex's alone. Rejected `denials` as a value: no runtime of this step has it, and `other` with the runtime's words carries it. The pipeline gains `EndReason::Quota` and `SignIn`; it does not wait for a reset by itself. | §3.2, §3.5, §5.1, §10.1 item 6 |
| CX-8 | The runtime's own cap on denials | Rejected | Codex's app-server only; a later minor (§4.6). | §4.6 |
| CX-9 | Plan quota | Accepted | Claude Code reports plan windows too (W34), and critic 2's B3 needs them. A `quota` event, the meter's `plan` mode, spend limits refused there. | §3.5, §7.3, §7.4, §8.4 |
| CX-10 | Model-facing names differ from reported names | Accepted in part | A kit profile per runtime (test data) tells the fake how to render; a step it cannot render fails. Rejected `wire_names` in the registry: only the kit needs them. | §9.1 |
| CX-11 | Doctor rows from adapters; setup steps; `newer` modes | Accepted in part | `ready.checks` and the entry's `setup` methods (pi's `shell` row uses them); `newer: "block"`. Rejected `newer: "kit"` at doctor time: it would start the runtime against a fake server at each version change on a machine near its memory limit; the core's coverage check (D30) and the kit's scheduled runs stand in. | §3.7, §4.2, §11.2 |
| CX-12 | Isolation cannot say what loads per auth mode | Accepted | Named parts per mode, reported as `ready.isolation`; one sentence built from the report replaces per-runtime keys; the kit's `isolation.parts`. | D23, §3.7, §4.2, §8.6, §9.2, App. B |
| CX-13 | A product and its drivers | Rejected | `overrides` covers replacing a driver; two drivers of one program are two rows that differ in coverage, which is true; grouping can come later as an optional field. | — |
| CX-14 | Questions keyed by text; approvals as questions | Accepted in part | Question ids (two equal texts collide today, F31); an approval-shaped question becomes a `tool_call`. Rejected `auto_resolve_ms`: no runtime of this step sends it. | §1.5, §3.6 |
| CX-15 | One fixed gateway format | Accepted in part | `format` is an open string. Responses keeps its own spec (MR.11); OpenAI Chat comes in MR.10, with critic 2's B2. | §3.4, §4.2, §12.2 |
| CX-16 | MCP time limits on app tools | Accepted in part | The kit's `app_tool.slow` measures the limit, recorded in `tested[].app_tool_max_s`; E18 for OpenCode. Rejected an entry knob the adapter must apply: none is known for the one ACP agent of this step. | §4.2, §9.2, E18 |
| CX-17 | Commands parsed into several actions | Accepted in part | `match` on any JSON pointer. Rejected "several classes means the strictest": a command stays `run_command`. | §1.6 |

**Aider (AI)**

| # | Finding | Decision | Why | Where |
|---|---|---|---|---|
| AI-1 | No tool calls to map | Rejected for 2.0 | Aider is outside 2.0's model (W38); §4.6 names the minor (`origin`, `raw`). Adding them now would be code for a runtime no milestone builds. | §4.6 |
| AI-2 | An unsupported API; untested newer versions | Accepted in part | `newer: "block"`. Rejected the `api: unsupported` flag: nothing in this step reads it. | §4.2, §11.2 |
| AI-3 | A Python runtime | Accepted in part | Runners as data with `{runner}`, `adapter.env`, generic catalog keys (`install.method.other`, `install.need.generic`, `agents.source.other`): closed sets would have stopped any 二开 runtime. Rejected uv, pipx and venv detection rules for now: a `path` or `on_path` rule finds a venv's program. | §4.2, §11.1, App. B |
| AI-4 | No app tools; text names them anyway | Accepted | Checked F29: two shell denials and the built-in role prompts name `run_check` and `view_changes`. `app_tools.via: "none"` is valid; stages need app tools; such text goes through `{tool:…}`. | §1.4, §1.5, §2.2, §2.3, §6 |
| AI-5 | Text the core sends can run commands | Accepted in part | D29: every message the core composes starts with its own line. Rejected: requiring adapters to neutralize the user's own text, the `user_text` rename and the literal-text scenario. The owner left step 5's D6 unbuilt (F34); pi's `!` is E19. | D29, §3.4, E19, §12.5 item 18 |
| AI-6 | Files the runtime writes into the tree itself | Accepted | `scratch_paths`: left out of scans, diffs and apply, protected from the agent's calls; the kit's `tree.unchanged` finds them. | §4.2, §9.2, §12.2 MR.6 |
| AI-7 | Git commits inside the runtime | Accepted in part | `init.env` reaches the runtime and all its children. Rejected `vcs.commits`: Aider's alone; `tree.unchanged` also checks `HEAD`. | §3.4, §9.2 |
| AI-8 | Thinking budgets; model roles | Accepted in part | `thinking.coupled`, with critic 2's E2. Rejected budgets and roles: Aider's alone (§4.6). | §2.1, §2.4 |
| AI-9 | Prompts that are not actions | Rejected | Aider's alone (§4.6); the adapters of this step answer no dialog but pi's unknown ones, which they cancel. | §4.6 |
| AI-10 | A second interrupt kills the runtime | Accepted as a contract rule | A second interrupt must be harmless and the adapter absorbs it; the kit checks it. No capability needed. | §3.4, §9.2 |
| AI-11 | Reflection limit and context overflow | Accepted | Through CX-7: `other` with the runtime's words; `limit_context`. | §3.5 |
| AI-12 | Reads without a call (the repo map) | Rejected | Aider's alone; limit 18 already says coverage is about tool calls. | §12.5 item 18 |
| AI-13 | Aider's protected paths | Rejected | No Aider entry in this step; data when one is written. | — |
| AI-14 | Aider in gateway mode | Rejected | As AI-13; its open facts are in §4.6. | §4.6 |

**An in-house loop (IH)**

| # | Finding | Decision | Why | Where |
|---|---|---|---|---|
| IH-1 | The class set is closed | Rejected | The classes are the policy's vocabulary; a new class is a core change by design (D26). Until then domain tools are `other`, ask, and carry a label (IH-2). | §1.1, §4.6 |
| IH-2 | No display names for an integrator's tools | Accepted in part | Map rules carry `label {zh-CN, en}`. Field order rejected: fields keep the input's order. | §1.6, §8.5 |
| IH-3 | Container and POSIX paths | Rejected for this step | Local Windows runtimes only; pi's path forms are E7; a path map is a core change (§4.6). | §4.6 |
| IH-4 | Clients that speak OpenAI Chat | Accepted | MR.10, with critic 2's B2. | §12.2 |
| IH-5 | Costs in another currency | Accepted | Shown in that currency, never counted against a USD limit; a task with such a limit refuses (`runtime.limit_not_metered`). | §7.3, §7.4 |
| IH-6 | Per-project runtimes; version schemes | Accepted in part | `version.scheme: semver \| opaque`. Rejected project-scoped entries: a cloned repository could then make the app run its commands at detection. | §4.2, §4.6 |
| IH-7 | Work outside the task's Job | Rejected | Out of scope, said so in §4.6. | §4.6 |
| IH-8 | Tool sets that change | Accepted | `session.tools` classed at start; unclassified tools audited and shown. The same as critic 2's G2. | §1.7, §3.5 |
| IH-9 | Form-like questions | Rejected | Step 5's card; forms it cannot show are declined (limit 11); §4.6. | §4.6 |
| IH-10 | Images have no carrier | Accepted, the other way | Checked F33: the app sends no images, so the `images` capability is removed rather than given a carrier. | §2.1, App. B |
| IH-11 | Error codes name pi | Accepted | `host.runtime_error` for every adapter; their own codes go in `detail`. | App. A |
| IH-12 | Names in one language | Accepted | A user entry's `name` may be `{zh-CN, en}`. | §4.2 |

**Critic 1's summary lists**, item by item.

| Report section | Items |
|---|---|
| §3, capabilities missing | 1 rejected (CX-3); 2 accepted (CX-2); 3 rejected (CX-8); 4 covered by D7 (CX-4); 5 accepted (CX-6, IH-5); 6 accepted (CX-9); 7 in part (AI-8); 8 in part (AI-5); 9 in part (AI-6 accepted, AI-7's `vcs.commits` rejected); 10 accepted (CX-12); 11 in part (CX-11); 12 rejected (IH-3, IH-7); 13 in part (`newer: "block"`, `version.scheme`; the API flag rejected); 14 in part (question ids; question kinds rejected); 15 in part (`via: none`; the time limit measured); 16 accepted as a rule (AI-10); 17 rejected (AI-1); 18 accepted the other way (IH-10); 19 in part (IH-8; tool annotations rejected, since no user MCP server loads in this step); 20, session resume, rejected: runs are marked interrupted at a restart, as today |
| §4, actions that do not map | 1 accepted (CX-1); 2 in part (a target carries the runtime's diff; the core reads no hunks); 3 covered by D7; 4 accepted (CX-5); 5, 6 and 7 rejected (AI-1, AI-7, AI-9; `tree.unchanged` sees their effects); 8, messages to a running sub-agent, rejected: they are `other` and ask; 9 in part (CX-17); 10 rejected (IH-1); 11, code run in a REPL, rejected: such a tool is `other` with a label; 12, MCP annotations, rejected as in §3 item 19; 13, writing into a running process, rejected: an open fact for a Codex adapter (§4.6) |
| §5, Claude Code and pi shapes in the contract | 1 accepted (the `defer` obligation); 2 noted in §4.6 (hooks loaded from trusted files); 3 accepted (question ids); 4 accepted (token units); 5 kept: `mode {name, state}` already takes any mode name, fast is one; 6 kept: background types include `other`; 7 kept: workflows are a capability other runtimes declare unsupported; 8 in part (`format` open, `thinking.coupled`; `model.secondary` kept, Claude Code's background model needs it); 9 kept (the receipt is optional); 10 kept (`runtime_cap` is data); 11 accepted (isolation parts); 12 accepted (runners as data); 13 accepted (kit profiles; an unrenderable step fails); 14 accepted (`{tool:…}` in denials and role prompts); 15 accepted (reasons and the unknown-value rule); 16 accepted (`init.env` reaches every process) |

**The conformance kit (K).**

| # | Finding | Decision | Why |
|---|---|---|---|
| K-1 | Denials tested for four classes only | Accepted | Every class declared `pre` with an effect the kit can see. |
| K-2 | Coverage measured by effects | Accepted | `pre` means a request came before the result, whatever the effect. |
| K-3 | The fake renders only JSON function calls | Accepted | An unrenderable step fails; profiles render the rest. |
| K-4 | A denial need only give an error | Accepted | The same turn must go on and end `completed`. |
| K-5 | No fail-closed test | Rejected | Hardening the owner left out of step 5 (F34). |
| K-6 | No check of the input after the decision | Rejected | A "dishonest host" property (F34); with `-ne` and `settingSources: []` no other handler loads to rewrite it. |
| K-7 | Nothing checks coverage while a task runs | Accepted | The core's coverage violation (§2.3), and the kit calls every mapped tool the session offers. |
| K-8 | Usage checked loosely | Accepted | Per response, both conventions. |
| K-9 | Interrupts could restart the runtime | Accepted | The next request holds the earlier turns; the late marker is never written. |
| K-10 | Two turn-end reasons tested | Accepted | Refusal, retries then failure, context, sign-in. |
| K-11 | Declared capabilities never used | Accepted in part | Every declared capability needs a scenario or the report is incomplete. Rejected marks per capability in the window (critic 2's E8). |
| K-12 | One app tool tested | Accepted in part | A slow call and two at once. Rejected `ends_stage`: that is the core's behaviour, tested by `tests/e2e-pipeline.ps1`. |
| K-13 | One settle continue tested | Accepted in part | The cap, an abort during settle, `fires_on`. Rejected the `fail_open` test: fault injection, hardening. |
| K-14 | Own-login probe spend unseen | Accepted | `skip` in own login. Rejected blocking vendor hosts at the proxy during probes: a sign-in check may need them. |
| K-15 | Effort levels unchecked | Accepted | Each level its own value. |
| K-16 | No isolation test | Accepted in part | Planted in the test worktree and a scratch home the adapter is given, never in the user's real folders. |
| K-17 | No literal-text test | Rejected | As AI-5. |
| K-18 | No out-of-band write test | Accepted | `tree.unchanged`. |
| K-19 | No `cwd` test | Accepted | `cwd.follows`. |
| K-20 | No sub-agent test | Accepted | `sub_agent.identity`. |
| K-21 | Coverage carried to untested versions | Accepted in part | `newer: "block"`; the kit at doctor time rejected (CX-11); the coverage check (D30) watches newer versions. |
| K-22 | `contract.tools` passes with no tools | Accepted | No tools fails; profiles for names that differ. |

**Critic 1's §7** (what already generalizes) is kept as it was. **Its §8** (open facts E14 to E21 of that report, on Codex and Aider) is recorded in §4.6 for a future adapter; they are not MR.0 probes, since neither runtime is in this step.

### R.4 Critic 2: feasibility and product

| # | Finding | Decision | Why | Where |
|---|---|---|---|---|
| A1 | npm methods and `pi auth login` fail under PowerShell's default policy | Accepted | Checked on this machine: every scope `Undefined`, so `Restricted` on a client [ps-ep], and `npm.ps1` comes before `npm.cmd` [local]. npm and launcher commands run through `cmd`; the `irm \| iex` installers are commands and stay in PowerShell. Rejected `-ExecutionPolicy Bypass`: `cmd` needs no policy change. | W27, §11.3, D.1 to D.6 |
| A2 | `-NoExit` loses the exit code; nested quoting | Accepted | Checked [pi-ps1] (exit 1, W28). A wrapper runs the method in a child process, records its exit code and waits for Enter; the command is stored bare. | §11.3 |
| A3 | The install console may not be a terminal | Accepted | Checked: the release core is a GUI-subsystem program (src-tauri/src/main.rs), CreateProcess copies standard handles unchecked [ms-cp], and pi's installer needs a terminal (W28). The console gets no standard handles; MR.0 probes it (E14). | §11.3, E14 |
| A4 | The install console's PATH is stale | Accepted | Read from the registry, as detection does. | §11.3 |
| A5 | `--agent-dir` loses pi's `shellPath` | Accepted | Checked [pi-win], [pi-ps1] (W28, W29). That one key is copied; a `shell` doctor row; PowerShell where no bash is found. | §5.2, App. B |
| A6 | pi's default tools push searches into the shell | Accepted | Checked [pi-cli] (W29). `-t` with `grep`, `find`, `ls` and the bridge's tools, without the classes switched off; Claude Code switches classes off through `disallowedTools`, as its host already does for web and workflows (F37). | §2.3, §5.1, §5.2 |
| A7 | ACP `terminal/create` cannot start `.cmd` shims | Accepted | The client serves `fs` only; `terminal`, the `join` facet form and `shell: "exec"` are gone. | D13, §1.6, §5.3, C.3 |
| A8 | Claude Code's npm placeholder; OpenCode's `.exe`; two OpenCode packages | Accepted | Checked [npm-cc], [cc-trouble], [npm-oc], [npm-oc-ai] (W31, W36). E3 answered; the `MZ` and `--version` check; `runtime.npm_placeholder`; the runner by the file's extension; both OpenCode packages, confirmed by name. Claude Code's npm install method is dropped (the native installer is the documented fix); npm installs are still found. | E3, §11.1, §11.3, D.1, D.3 |
| A9 | A rule with an unset variable points at the drive's root | Accepted | Such a rule is skipped. | §4.2, §11.1 |
| A10 | One update command for every source; a locked program | Accepted | Checked [cc-setup] (W32). An update method per source; `busy_blocks` for WinGet, whose upgrade can fail while the program runs (native installs keep versions side by side). | §4.2, §11.3, D.1 |
| A11 | The app's Node is not the one pi runs on | Accepted | Checked [pi-ps1]: pi's launchers prefer pi's own Node (W28). Runners: pi's Node, PATH's Node of 22.19 or newer, the app's. | E5, §5.2, D.2 |
| A12 | The window cannot reveal a file or open a page | Accepted | Checked F35. `reveal_runtime`, `open_runtime_docs`. | §8.6, §11.2 |
| A13 | Adapter paths in the bundle | Accepted, in P0-04 | The resource-folder lookup belongs to the installer package, which first makes a bundle; MR.2 has none. | §11.6 |
| A14 | `src/agents.ts` and `TaskInfo.caps` are taken | Accepted | Checked F24. `src/runtimes.ts`, `runtime_caps`, `tests/runtimes.test.mjs`, `?gallery=runtimes`. | §2.1, §2.2, §8.9, §12.2 |
| A15 | Managed `allowedProviders` refuses gateways | Accepted in part | Checked [cc-auth] (W33). The doctor shows the runtime's own words; E16 finds what the adapter sees. Rejected a code matched on error text before E16 says what there is to match. | E16, §11.2 |
| B1 | Pipeline budgets count pi and ACP stages as $0 | Accepted | Checked F26. `TurnEnded.cost` is the core's meter total. | D16, §7.3, §10.1 item 6 |
| B2 | pi is held to Anthropic Messages | Accepted, below the cut line | MR.10: OpenAI Chat passed through. Below the line because pi already works through Messages and loses only effort, only on OpenAI-format services (E6). | §12.2 |
| B3 | Own-login dollars on a subscription | Accepted in part | The meter's modes; on a plan sign-in a spend limit or run budget does not apply and the window says so before the start (a run's budget is required, so refusing would have shut subscriptions out of pipelines); without usage or in another currency a limit refuses; the probe's spend row `skip`. Rejected a new token cap: the turns limits and the plan's own limits stand, and a token cap is one more limit the owner skipped in step 5 (F34). | §7.3, §7.4, §11.2 |
| B4 | Own-login hosts from documents only | Accepted | Recorded from the probe's real traffic where the runtime honours the proxy (E9). | §7.2 |
| B5 | Claude Code calls Anthropic directly behind a gateway | Accepted | Checked [cc-gwp] (W33). `side_hosts` on the allowlist, said on the Agents page. | §4.2, §7.1, D.1 |
| B6 | pi's reaction to the hold | Accepted | Checked [pi-rpc-cmd]: auto-retry covers overloaded, rate limit and 5xx (W30). E15 confirms. | E15, §7.5 |
| B7 | A gateway that passes a claude.ai sign-in through | Accepted | Q3 now gives both options and leaves the terms to the owner. | Q3 |
| C1 | "Every existing policy test is kept" cannot hold | Accepted, with a correction | Checked the sites, and found that 2.1.353's session lists `Task` (F32), which the first draft's map would have made `other`. `Task` keeps its rule; tests of the other stale names are rewritten and listed. No alias rules for tools that no longer exist. | §1.4, §12.2 MR.4, C.1 |
| C2 | Semantic changes not listed | Accepted | Checked F25. A behaviour-changes table; loose booleans for every boolean facet; `other` counting as a change kept on purpose (NY4); `runtime_doubt_flag` by class. | §1.4 |
| C3 | "Claude Code" in test texts | Accepted | Part of MR.4's rewritten tests (the count was not re-checked). | §12.2 MR.4 |
| C4 | Two implementations of the matcher | Accepted | The kit classes through `ade-headless classify`. | D22, §9.1 |
| C5 | A million decisions through the map engine | Accepted | Checked: the property test and the 510 s of step 5's lib tests (docs/controls-notes.md). Maps compiled at load; the property test builds actions directly; its time is recorded. | §1.6, §12.2 MR.4 |
| D1 | `AutoDenied` names Claude's tools | Accepted | Checked F27. `class` and `runtime`, classed when read. | §10.3 |
| D2 | A missing `runtime` in stored records | Accepted in part | Runs (stages, lanes, attempts) default to `claude-code`; roles and projects inherit, since a new task should resolve afresh. | §10.3 |
| D3 | Renamed audit fields | Accepted | `audit_format: 2` in `app_start`. | §1.7, §10.3 |
| D4 | Role controls on other runtimes | Accepted | Greyed with the reason. | §8.3 |
| D5 | `claude-config` folders | Accepted | Claude Code's `state_dir` stays that folder; others use `runtime-state`. | §10.3 |
| E1 | ACP agents refused for every default task | Accepted | Checked F28. With CX-2: `off` and `contained`; web off soft on plain tasks (Q10); read-only and shell-off hard. Generic ACP is not cut: it is the generality the owner asked for, and OpenCode's own deny rules may make it `contained` (E10). | D6, §2.3, Q10 |
| E2 | pi's effort and thinking are one knob | Accepted | `thinking.coupled`: one control with an off level. | §2.1, §2.4, §8.2 |
| E3 | "Claude" beside model names | Accepted | "Claude Agent" in menus; Q4 widened to the install card. | D20, Q4, App. B |
| E4 | The auth mode outside the resolution | Accepted | One resolved choice; own-login providers prefixed; `auth.prefer`. | D18, §4.2, §8.3 |
| E5 | The web switch on pi | Accepted | pi's web classes are `off`, and the switch hides. | §2.1, §2.4 |
| E6 | The version range shuts out the stable channel | Accepted | Checked [npm-cc-tags]: `stable` 2.1.352, `latest` 2.1.357 (W32). The lower bound comes from the options' minimums (2.1.327 until MR.1's inventory); the stable tag is tested; "newer" is quiet (D30), watched by the coverage check. The release counts were not re-counted. | D11, D30, §5.1 |
| E7 | A silent fallback to another runtime | Accepted | A named runtime that is not ready refuses. | D18, §8.2, §8.3 |
| E8 | QA words and security framing in the window | Accepted | Plain coverage words; the strip folded on the detail page; the spend row only on failure; no coverage row. | §8.2, §8.6, §8.8, §11.2, App. B |
| E9 | Steered messages labelled as queued | Accepted | 「已插话」 where the runtime steers. | §8.2, App. B |
| E10 | No provider picker for pi's sign-in | Accepted | Checked [pi-cli]: `pi auth login <provider>` (W29). The provider first; the list is data (E17). | §5.2, §8.6, E17 |
| E11 | Q1 decides the first-run words | Accepted | Q1 before WR1; the rule in §8.7. | Q1, §8.7 |
| F1 | The owner's value comes after two refactors | Accepted | MR.1 drives the user's own Claude Code on today's protocol. | D24, §12.2 |
| F2 | The abstraction rests on one implementation | Accepted | MR.3, a pi spike over v2. | §12.2 |
| F3 | MR.1 needed MR.2's maps | Accepted | The kit moves to MR.4, with the maps. | §12.2 |
| F4 | Moving `agent-host/` with no version control | Accepted | The move waits until no other work edits the folder, with sha256 sums; the six probes are listed (`tests/gui-smoke.mjs` only names the folder in a message). | §0.7, §10.1 item 1, §12.2 MR.2 |
| F5 | Own login comes last | Accepted | MR.6, before pi and ACP. | §12.2 |
| F6 | The usage tap returns without asking | Accepted | Checked F34. Q9, by default no tap. | D14, §0.4 item 7, §7.3, Q9 |
| F7 | MR.6 shipped refused and untestable runtimes | Accepted | MR.8's done criterion depends on E10. | D13, §5.3, §12.2 |
| F8 | WR2 was too big | Accepted | WR1 (the Agents page, the install sheet, the first run) and WR5 (the picker and the runtime fields). | §12.2 |
| F9 | MR.5 and MR.6 side by side | Accepted | One core milestone at a time. | §12.1, §12.2 |
| F10 | No real install exercised | Accepted, with the owner's OK | One official install of Claude Code for one e2e pass in MR.1, and the stable tag's pin (Q6). Checked [local]: none is installed today. | Q6, §11.7 |
| G1 | Upstream churn | Accepted in part | Kit runs on `latest` and `stable`, by hand or scheduled, with the owner's OK. Rejected narrowing pi's range to the tested minor: it would refuse users whose pi updated itself; the probe and the coverage check catch a broken bridge. | §9.4, D30 |
| G2 | Compiled-in maps lag new tools | Accepted | As IH-8. | §1.7, §3.5 |
| G3 | Baseline time; Linux runs no user has | Accepted | The kit counts on Windows; the build server runs Gemini CLI only. | §9.4, §11.7 |
| G4 | Doctor latency | Accepted | Lazy probes, one at a time, never at app start; a task's `ready` refreshes. | D25, §11.2 |
| G5 | Token costs | Accepted as notes | The emulated settle's cost is noted; A6 removes wasted shell calls; OpenCode's cards end when C.4 lists its keys. | §6 |
| G6 | ACP `terminal` returns little | Accepted | As A7. | D13 |
| Additions | New probes, answered facts, questions, timing | Accepted | Their probes are E14 to E16 here, and "which Node runs pi" is answered (E5); E3 answered; Q9 and Q10 added; their Q11 ("newer than tested" quiet) is decided (D30) rather than asked; Q1's timing and Q4's widening taken. | §0.5, §0.6 |

### R.5 Found by the reviser while checking

- **The role prompts name app tools too** (F29), not only the policy's denials that critic 1 found; both now go through `{tool:…}`.
- **More catalog sentences name Claude Code or claim the gateway enforces** (F38); they are reworded or replaced (§10.1 item 11, Appendix B).
- **`-t` is an allowlist of extension tools as well** (W29): without the bridge's `ade_*` tools in it, pi would drop them (§5.2).
- **Claude Code's per-response usage is not final** (step 5's `task.meter.tip.pending`): a meter built only from per-response events would lose output tokens, so the core still completes them from the runtime's totals at a turn's end, at its own prices (§7.3).
- **The first draft's `agent_header` had no use without the tap**; it is removed (D.1).
- **pi's sign-in runs pi's launcher, not `rpc-entry.js`**, and through `cmd` (W27, W28; D.2).
- **Switching classes off changes what some e2e fakes see** (a `Write` in a read-only task now fails inside Claude Code); MR.5 lists it (§10.1 item 13).
- **The first draft refused every write that carried an unlisted key.** With Claude Code's pace of releases (W32) and "newer than tested" a quiet state (D30), one new optional key on `Write` would have refused every write of a newer version. An unlisted key now asks, like every other class, and only a second file's path key, listed as an escape in the map, is refused, as `foreign_path_key` does today (§1.1, §1.4, C.1).

### R.6 What did not change

The three adapters; v2 as the app's own contract with tolerant readers; tool maps as data applied by the core; capabilities declared, reported and measured; detection, the doctor and guided install with the user's click; Claude Code in gateway mode until Q1; pi over RPC with its bridge; the kit deciding `tested`. Both critics' reports leave these standing, and critic 1's §7 names most of them as what already generalizes.
