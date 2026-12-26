# Secure ADE: build spec for workflows (工作流)

Root: `C:/Users/Administrator/Documents/ccccc/ade`. Written 2026-12-25; reviewed that night through five lenses (facts, the owner's rules, the engine, the flows, the window) and revised on 2026-12-26: the last section (R.1) answers every finding, and R.2 records the gatekeeper's review of the same day (D23). The owner answered Q1 to Q12 the same day: every default (§0.8). Not built.

**What this step does.** Secure ADE has two ways today to put more than one agent on a piece of work. **Pipelines** (step 4) are the product's own: fixed stages (plan, implement, test, review), one at a time, or two lanes compared (二选一). **"Workflows"** are Claude Code's own Workflow tool, offered as the ultracode switch (C§D4): the model writes a script inside one task, its agents run inside one `claude.exe`, and the core decides each of their calls but sees none of their results. Since the runtime layer, the product drives Claude Code, pi and ACP agents through one general layer, so a workflow that only Claude Code can run, and whose agents step 6 cannot see, is a gap. This step builds the product's own workflow on the pipeline and run engine. After it:
- a planner on any runtime that serves the app's tools proposes a workflow as data (a small graph of steps); the core fills in every agent, model, cap and check the plan leaves open, and the user reads, edits and approves exactly that in one plan sheet, with its worst-case spend, its typical spend and its memory need beside it;
- every agent in it is a first-class task: its role's manifest and never wider, step 6's gate, loop rules and verdict, its own spend cap inside a budget the core reserves, the audit, the policy;
- every pipeline stage, standalone ones too, gets step 6's loop note and compaction brief, and an attempt that loops on is ended, never paused (D23);
- reading steps fan out over lists and run on any runtime that can run a read-only task (Claude Code, pi, OpenCode); changing steps are pipeline runs in their own trees, all made at the workflow's base, each owning paths no other writer owns, merged by the core and verified in a clean room; best-of-N picks by core facts first and by blind judges only among equals;
- how many agents run at once follows measured free memory, not a fixed number: the first unit in the queue starts whenever nothing else the core started is running (unless Windows could not even commit its memory), and a second one only when memory allows (with the built-in figures about 1.6 GB available for two Claude Code agents; this machine has read between 0.3 and 2.3 GB);
- ultracode stays what it is: Claude Code's native path inside one task, now named as Claude Code's in every text that mentions it.

**Inputs.**
- The owner's request (2026-12-25): "Write the spec" for the direction proposed after the question whether the product has workflows and why it does not build its own.
- Three reader maps of 2026-12-25 in the session's scratch folder (not files of the project): the field [M:field] (`map-field.md`), the pipeline and run engine [M:engine] (`map-engine.md`) and the runtime layer and controls [M:runtime] (`map-runtime.md`). Facts taken from them are re-read in the tree where §0.1 says so, or marked as theirs.
- Read for this spec between 22:40 and 23:30: `crates/ade-core/src/{pipeline,runs,lib,prompt,policy,caps,controls,job,checks,checkq,worktree,plan,runtimes}.rs` (the parts cited), `crates/ade-core/{Cargo.toml,evidence-rules.json,messages.json}`, `crates/ade-core/runtimes/*.json` (the `workflows` lines), the catalogs, `tests/controls.test.mjs` (`FIRST`), `src/views/{Pipeline,Run,Chrome,Home,Plan,Controls}.tsx` and `src/runinfo.ts` (the parts cited), `docs/{pipeline-spec,controls-spec,i18n-spec,anti-laziness-spec,document-projects-spec}.md` (the parts cited), and windows-sys 0.59.0 in the local cargo registry (`GlobalMemoryStatusEx`, `JOBOBJECT_EXTENDED_LIMIT_INFORMATION`).
- The review of 2026-12-25: 32 high findings, each checked by two skeptics, and 109 medium and low ones. For the revision of 2026-12-26 the reviser re-read the parts its findings rest on: `crates/ade-core/src/{lib,policy,msg,ledger,roles,prompt,host,manifest,caps,taskctl}.rs` (the lines cited), `crates/ade-core/{evidence-rules.json,messages.json,runtimes/opencode.json}`, both catalogs (every key that names a workflow), `tests/controls.test.mjs`, `tests/e2e-pipeline.ps1`, `tests/ui-layout.mjs`, `src/runtimes.ts` and `docs/i18n-spec.md` (§3.8, §7.5).
- The gatekeeper's review of 2026-12-26 (R.2, D23): the reviser re-read step 6's loop rules and compaction brief (`crates/ade-core/src/{evidence,stopgate,taskctl,lib}.rs`, `evidence-rules.json`, the runtimes' `batch_context` and `compaction_context`, the hooks of `adapters/claude-code/main.ts`), the run engine's stage ends, causes and texts (`crates/ade-core/src/{pipeline,runs}.rs`), the stage map's causes (`src/runinfo.ts`, `src/api.ts`), the compaction divider (`src/views/Evidence.tsx`), `tests/fake-pipeline.mjs`, `docs/i18n-spec.md` (§2.7) and S6§4.11, §4.12, §5.3, §5.5 and §8 (F45, F46). After two verifiers read that edit, the reviser re-read `pipeline.rs`'s `route`, `after_stage`, `start`, `rework`, `select_inputs`, `EndReason::text`, `stage_block`, `first_message` and `block_path`, stopgate.rs's `batch_request`, `compacted_request` and `new_message`, lib.rs's request dispatch and `send_message`, the runtimes' `system_append`, the `END_TEXT` call sites (`src/views/Run.tsx`, `src/views/Compare.tsx`) and S6§4.9 (R.2).

Nothing in the project was edited except this file. No build, test, probe or browser was run for it; node one-liners read this machine's memory, the catalogs and the message registry.

**Notation.**
- F numbers are facts checked in the code (§0.1), H facts about this machine (§0.2), M facts from the field (§0.3); D decisions (§0.5); P probes (§0.7); Q questions for the owner (§0.8). R.1 names the review's findings by their own ids; R.2 records the gatekeeper's review.
- `PS§` is `docs/pipeline-spec.md`, `C§` `docs/controls-spec.md`, `R§` `docs/runtime-spec.md`, `S6§` `docs/anti-laziness-spec.md`, `DP§` `docs/document-projects-spec.md`, `I§` `docs/i18n-spec.md`.
- A dagger (†) marks a citation into a file the paused fix stage of step 6 wrote after 20:00 on 2026-12-25 (§0.9): `lib.rs`, `runs.rs`, `policy.rs`, `caps.rs`, `runtimes.rs`, `stopgate.rs`, `evidence.rs`, `manifest.rs`, `host.rs`, `taskctl.rs`, `action.rs`, `bin/ade-headless.rs`, `runtimes/*.json`, `evidence-rules.json`, `messages.json`, `src/api.ts`, `src/views/{Run,Pipeline,Home,Controls,Task}.tsx`, the catalogs, `adapters/claude-code/main.ts` and step 6's spec `docs/anti-laziness-spec.md`. Its line numbers may move and its content may be a half-finished fix; the tree wins for names (§0.9). A double dagger (‡) marks a citation into `tests/controls.test.mjs`, which changed again while this revision was written (2026-12-26, 03:21); its line numbers are that version's.

**Words used throughout.**
- **workflow** (工作流): the product feature of this spec. In code it is a **flow** (`flow.rs`, `Flow`, `flow_*`), because `workflow` already names Claude Code's tool in the code, the protocol and the catalogs (F23). Claude Code's own feature is called **Claude Code workflow** (Claude Code 工作流) in every text, or **native workflow** (原生工作流) where a text speaks of any runtime's (Appendix B.6).
- **plan**: a workflow's steps as data, a `FlowPlan` (§2.2). A **node** is one step of the plan; its **kind** is one of nine (§2.3). A **proposal** is a plan waiting for the user's decision. The **resolved plan** is the plan with every runtime, provider, model, effort, cap, check and host the plan left out filled in by the core (D22); it is what the user approves and what runs.
- **instance**: one execution of a node: a node runs once, a `map` once per item, a `best_of` once per lane, a `judge` once per judge.
- **worker**: the agent task of an instance. A **reader** is a worker that changes no file (kinds `read`, `judge`, and their map bodies). A **writer** is a pipeline run the flow started for a `write` node (or a `map` body or a `best_of` lane); the flow **holds** it: the run stops at its decision and the flow decides it. A **brief** is the text the flow renders for a held run (its item and its inputs); step 6's text after a compaction is always called the **compaction brief** (S6§4.12, D23).
- **output**: what an instance hands on: one of six kinds an agent hands in through its submit tool (`list`, `findings`, `report`, `refutation`, `ranking`, `criteria`) or two the core makes (`patch`, `checks`) (§2.4).
- **owns**: the paths a writer may change, files or folders written `dir/**`; a map's writer owns its item's paths; a writer with no other writer beside it may own the whole tree (no `owns`). Owned paths narrow a role's writable globs, never replace them (D8).
- **read tree**: the flow's own read-only copy of the project at its base commit, shared by its readers.
- **unit**: anything the admission counts: a worker task, a stage task of any run, a batch of core checks (§2.6). Its **owner** is the flow (its workers and its held runs) or the standalone run it belongs to; owners take turns. **Estimate**: the memory a unit is expected to take at its peak. **Reserve**: physical memory kept free on top of what is already in use, for Windows' cache and for the window's and the core's growth while a flow runs (what they already hold is outside available memory). **Commit left**: what Windows can still promise; a start past it fails outright (H3). **Headroom**: what is left to admit with.
- **cap**: a unit's spend limit; a **reservation** holds a running unit's cap against the budget.
- **verdict** (green, amber, red, and unchecked for a report): the core's judgement of an instance from its evidence; **grade**: the flow's, at its end (§4.9).
- **plain task**, **stage task**, **stop**, **push**, **tree id**: as in step 6 (S6, "Words used throughout").

---

## 0. Decisions, and the facts they rest on

### 0.1 Facts checked in the code

"Checked: yes" means read in the tree for this spec (22:40 to 23:30) or for its revision (2026-12-26, F31 to F44 and the corrections of R.1), or for the gatekeeper's review (2026-12-26, F45 and F46, R.2); "map" means taken from a reader map and not read again.

| # | Fact | Where | Checked |
|---|---|---|---|
| F1 | **The pipeline's shape is closed.** `StageKind` is Plan, Implement, Test, Review, in that order; `shape_error` requires implement, each kind at most once, in order. Per-kind caps (turns, USD, minutes) are match arms: Plan (30, 1.5, 30), Implement (60, 3.0, 60), Test (40, 1.5, 40), Review (30, 1.0, 30). PS§ lists as deferred: templates, arbitrary DAGs, parallel stages within a run, more than 2 lanes, a judge between lanes, planner-proposed pipelines. | pipeline.rs:174-183, :242-249, :1562; pipeline-spec.md:74 | yes |
| F2 | **A run has one live stage task and one tree.** `RunState::Stage {idx, attempt, task, ...}` holds one task; the property test `never_two_live_stage_tasks` holds it over 4,000 random runs; S10 says stages are strictly sequential. The stage-end scan takes the tree's head as its parent and resets the tree, so it assumes one writer. | pipeline.rs:1076, :7004; pipeline-spec.md:902; [M:engine] §3.2 | yes (scan: map) |
| F3 | **Every stage is a first-class task.** `start_stage` builds a `StageCtx` and calls `create_task_inner(req, Some(&ctx))`, the path of every task; `stage_request` sets `max_spend_usd` to the stage's cap, `max_turns`, `ControlsReq::default()` (no fast mode, no ultracode, the role's default effort) and leaves the runtime to the context. `Manifest::within` refuses a stage wider than its role. | runs.rs:1258-1264†, :3104-3127†; lib.rs:701-730†, :1983†; [M:engine] §1.4 | yes (`within`: map) |
| F4 | **A stage's cap is `min(stage max_usd, budget left)` at its start**, and `budget_left = budget + extra - spent`. With N stages starting at once, each would see the same `left`. | pipeline.rs:3606, :2614 | yes |
| F5 | **Which runtimes can run what.** A stage needs every class at `STAGE_LEVELS = [Pre, Off]` and the app's tools (`stage_runtime`); any other task needs only its hard needs met (`caps::meets` decides by `m.stage.is_some()`). Claude Code and pi meet the stage grade; OpenCode (`ask`, can switch off write, edit and run_command) meets the plain rule for a read-only, shell-off task; the ACP agents declared `observe` meet neither. | pipeline.rs:1538-1548; caps.rs:21-29†, :410†, :477-492†; [M:runtime] §5 | yes (per-runtime levels: map) |
| F6 | **Concurrency today counts runs, not memory.** `MAX_OPEN_RUNS = 4`, checked when a transition puts a run back to work and at `start_run`; its refusal is a Chinese literal. Plain tasks have no cap. Nothing in the core reads free memory or a process's memory: no `GlobalMemoryStatusEx`, no `PeakJobMemoryUsed` anywhere in `crates/ade-core/src`. | pipeline.rs:44; runs.rs:915-924†, :2588-2592†; grep | yes |
| F7 | **The Windows calls are already compiled in.** windows-sys 0.59 with `Win32_System_JobObjects` and `Win32_System_SystemInformation` is a dependency; the registry's copy has `GlobalMemoryStatusEx` (`MEMORYSTATUSEX.ullAvailPhys` and, in the same struct, `ullAvailPageFile`, the commit left) and `JOBOBJECT_EXTENDED_LIMIT_INFORMATION.PeakJobMemoryUsed`. No crate and no feature is to be added. | Cargo.toml:21-30; windows-sys-0.59.0 `System/SystemInformation/mod.rs:43, :534-544`, `System/JobObjects/mod.rs:228` | yes |
| F8 | **Every task and every check runs in its own Job.** A task's Job kills its tree on close; a check is started suspended and adopted into a Job before it runs. `job.rs` queries only basic accounting (the process count). | job.rs:21-22, :58-63; checks.rs:215-232 | yes |
| F9 | **Checks run one at a time per folder**, because "this machine runs one build at a time"; a run's setup, baseline, verify and clean room go through `one_check` (which takes a `cancelled` predicate), tagged `ChecksFor::Run {run, purpose, attempt}`. Two runs' trees are two folders, so their checks can run at once. | checkq.rs:3-5; runs.rs:1028†, :1108†, :1139†, :1384†, :1589-1607†; lib.rs:762-766† | yes |
| F10 | **A stage start runs inside its run's effect batch.** Effects of one run run in order on one thread holding the run's effect lock; `start_stage` checks first that the state still names its task ("A Stop or Discard may have come first"); the watchdog's deadline starts when its effect runs, after the start. | runs.rs:974-986†, :1180-1199†, :1309-1325† | yes |
| F11 | **Best-of-2 is two runs in one group.** `NewRun.lane_b: Option<LaneReq {provider, model, runtime}>`; `validate_new_run` counts the lanes and names them A or B, and the lane loop of `start_run` makes one run per lane; the window names lanes A and B only and colours only those two; the group's Apply guard and `CloseSiblings` work by group, so a group keeps at most one lane. | pipeline.rs:545-554, :585, :1723, :1873-1888; runs.rs:430-438†, :2583-2620†; src/runinfo.ts:925; styles.css:2186-2187 | yes |
| F12 | **Inputs between stages are core-rendered.** `select_inputs` picks earlier attempts and verifies; `render_inputs` quotes agent text with `quote_into` (the tag words of memory.rs's `PROMPT_TAGS` neutralized, hidden characters revealed, each line prefixed by two spaces and a bar) under `HOW_TO_READ`, clipped at `INPUTS_MAX_CHARS` 24,000. `quote_into`, `user_line` and `HOW_TO_READ` are private; `PROMPT_TAGS` is pinned by a test. | pipeline.rs:50, :2693, :2772, :2824-2840, :3167; memory.rs:569, :1038 | yes |
| F13 | **The stage gate's pure parts are generic, with one constant inside.** `stage_stop(sealed, submits, deferring, pushes, cap)`; `submission_gate` (kind, count, inputs read); both compare the submit count with the constant `MAX_SUBMITS` (10), not a parameter. `submission_gates` returns `GateRefusal {gate, missing, text}` (review coverage, tester change); push and nudge texts per kind. A stage's reads and pages are kept on its Task (`StageRecord`). | pipeline.rs:36, :2088-2110, :2342-2347, :3316, :3329-3331, :3420; runs.rs:60-72† | yes |
| F14 | **App tools and their schemas.** `AppTool {id, description, input_schema, read_only, slow, ends_stage}`; the schema subset is built in code (`Schema.kind: &'static str`, one JSON type per value, `minimum` and `maximum` as `usize`); a submit tool per `StageKind`; `Rpc::ALL` is a fixed list plus the stage submit tools. Nothing parses a schema given as data. Claude Code's adapter turns each schema into one zod type: a value of another type is refused and an undeclared key dropped before the core sees the call. | prompt.rs:16-45, :75, :268, :486-592; lib.rs:1105-1145†; adapters/claude-code/schema.ts:13-41; adapters/claude-code/main.ts:337† | yes |
| F15 | **The policy decides app tools by id.** `stage_inputs` only in a stage; a submit tool only of the stage's own kind (`StageRef.kind`); `run_check` only for a check of the manifest; `report_blocked` and `report_open` only outside stages; `plan_propose` is allowed and its handler checks the task's `can_plan`; refusals are a Chinese literal and an English model text. | policy.rs:769-800† | yes |
| F16 | **A stage does no background work.** A Workflow call, a monitored command, background subagents and commands are refused in a stage, with English model text that names "a pipeline stage" (one text for background work, one for subagents outside the foreground). | lib.rs:494-516† | yes |
| F17 | **Worktree names start with `r-`.** `check_name` accepts `r-` plus lower-case letters, digits and dashes, at most 48 bytes; a run id has no dash after `r-`, so a suffixed tree name never equals a run id. `recover_runs` keeps the trees of runs not closed and of run records that did not load, and collects the rest; `create` refuses a folder that exists. | worktree.rs:214-218, :1133-1136; runs.rs:451†, :3064-3075† | yes |
| F18 | **A plan proposal has a lifecycle to copy.** `Proposal {id, plan, summary, task_id, task_name, created_ms, after_web, base}`, `proposal_stale` when the plan changed after the planner read it, `validate` (dependency cycles), `merge_user_edit`, `from_proposal` parsing the tool input. Its `plan` is a project plan. | plan.rs:171-180, :209, :413, :522, :613 | yes |
| F19 | **Ultracode today.** `controls::resolve` turns it on only when `!stage && req.ultracode && role.ultracode && caps.ultracode && rt.workflows`; `max_agents` is 1 to 4, default 2; `workflow_decision` asks until 「本任务内都允许」, denies when ultracode is off; only `claude-code.json` declares `workflows.supported`. The script checks of C§5.2 were skipped by the owner's direction; their four codes sit unused. | controls.rs:67-70, :327, :340; policy.rs:398-403†; runtimes/claude-code.json:58†, pi.json:106†, opencode.json:70†, codex.json:30†; messages.json:53-58†; [M:runtime] §2 | yes (skip: map) |
| F20 | **Ultracode's agents are opaque.** They run in-process; the core decides each call but receives no call, result or per-response usage; their spend appears only in the turn's totals; step 6 defers its checks while a workflow runs and caps pushes at 1. | evidence-rules.json:133†, :176†; [M:runtime] §3 | partly (data lines: yes; the rest: map) |
| F21 | **"Workflow" already names Claude Code's feature, in 22 keys of each catalog**: 14 window keys (among them the card `task.workflow.title` 「运行工作流」, the chip `ctl.workflows.allowed`, `task.agent.workflow`, the ultracode hint, Home's preview, the three task notes, the background-work label, the manifest's and the role editor's agent counts, the action class's label and verb, the capability) and 8 core codes, four of which (the script checks, F19) no core path sends. A 23rd text names the skill id `workflow-authoring`. Tests pin some of them: `tests/controls.test.mjs` (the appendices' texts, `task.perm.remembered`) and `tests/ui-layout.mjs` (`/工作流\|Workflow/`). | zh-CN.json and en.json (node scan, 919 keys); src/views/Controls.tsx:459†, :1501†, :1667†, :1759†; Roles.tsx:275; controls.ts:583, :845-847, :962; tests/controls.test.mjs:1642‡; tests/ui-layout.mjs:1284, :1315, :1317, :1322 | yes |
| F22 | **Catalogs and codes.** 919 keys in each catalog; 120 core codes, one of them under `run.`; `FIRST` in `tests/controls.test.mjs` holds `workflow` but neither `flow` nor `admit`. | catalogs; messages.json†; tests/controls.test.mjs:876‡ | yes |
| F23 | **`workflow` is taken in the code and protocol too**: the action class `workflow`, the capability `workflows {supported, skills}`, `init.controls.workflows`, `set_workflows`, the background type `workflow`, `OFFER_WORKFLOWS`, `workflows_ok`, `revoke_workflows`. | taskctl.rs:44†, :859†; [M:runtime] §9 | partly (taskctl: yes) |
| F24 | **Protocol v2.0 carries a worker as it is**: start, runtime, model, effort, restrictions, limits, background off, no nesting, interrupt, stop, settle, usage, turn ends. `init.task.stage` is informational; no adapter reads it. A structured result is an app tool with `ends_stage`; Claude's `outputFormat` is Claude-only. Several stage behaviours of `init` are decided from the start context, not from the task: background off, `{tool:…}` names rendered in the first message, no plan or report tools. | [M:runtime] §6; lib.rs:2542-2555† | map; the `init` lines: yes |
| F25 | **Runtime differences a worker meets are data or adapter code**: settle (native on Claude Code, cap 8; native on pi; none on OpenCode and ACP, so a push costs a turn), interrupt, usage granularity, effort at start only on OpenCode, the app tools' naming. | [M:runtime] §5 | map |
| F26 | **Where a task's runtime comes from**: `runtimes::Source` is Task, Lane, Stage, Role, Project, App, first ready; the window maps a source to words from a closed list. | runtimes.rs:543-552†; src/api.ts:721†; src/runtimes.ts:435-438 | yes |
| F27 | **The engine's sentences are Chinese literals** (`shape_error`, the open-run cap, `role_fits`, `validate_new_run`, `Rejected.reason`); the language build's 6.C3b converts `pipeline.rs` and `runs.rs` (`role_fits` and `validate_new_run` return messages, `Rejected` carries one), 6.U4 converts Pipeline, Compare, Run and Plan. | pipeline.rs:1500-1503, :1514-1533, :1565, :1768-1851; runs.rs:919†; i18n-spec.md:426, :431, :1397 | yes |
| F28 | **The window's run surfaces**: the composer's modes are Home.tsx's `ModeBar` (type `ComposeMode` in state.ts), which picks the agent composer or `PipelineComposer` and hands the latter the bar as a prop; `RunPane`, `StageMap`, `DecideView`, `CustodyLedger`, two-lane `Compare`, the sidebar's `RunRow` and `GroupRow`, Home's 「等你决定」 strip, the plan item's 「用流水线开始」 (wired App.tsx → Project.tsx → Plan.tsx), the proposal banner. | src/views/Home.tsx:49-70†, :383†, :999†; src/state.ts:619; src/views/Pipeline.tsx:67-73†; Run.tsx:142†, :425†, :1009†, :1342†; Chrome.tsx:146, :171; App.tsx:340; Project.tsx:27, :68; Plan.tsx:80, :494, :552, :634, :687 | yes |
| F29 | **`NewTask.purpose`** (`survey`) arrives with the document-projects build's MD.6; this spec adds a value to it. | document-projects-spec.md:1355 | yes |
| F30 | **The build plans already in place**: step 6's M6.5 (fail-to-pass, below its cut line) edits `pipeline.rs`, `runs.rs`, `evidence.rs`; the document-projects build's MD.8 (below its cut line) edits `worktree.rs`, `runs.rs`, `pipeline.rs`, `prompt.rs`, `lib.rs`, `main.rs`; the language build places both after its 6.C3b and lets nothing below a running build's cut line run beside it. | anti-laziness-spec.md:1831†; document-projects-spec.md:2268; i18n-spec.md:263 | yes |
| F31 | **Read ranges are recorded per tool map, for two maps only.** `read_range` lists `claude-code` and `pi`; `read_span` looks up the exact id of the map whose rule matched and returns nothing for an unlisted map, so `stage_read` records no line for OpenCode (`acp-opencode`) or an ACP agent (`acp`). OpenCode 2.6.7's `read` takes `path, offset, limit`; ACP's `fs/read_text_file` counts `line` from 1. | evidence-rules.json:134-137†; pipeline.rs:2171-2176; runs.rs:2299-2304†; action.rs:1344-1379†; runtime-notes.md:118; adapters/acp/client.ts:280-285 | yes |
| F32 | **A read asked at a runtime's own `ask` phase is the runtime's doubt.** `runtime_doubt_flag` makes every asked read, search or listing a doubt; the core turns the policy's allow into a question, which an unattended task meets as a denial. OpenCode's injected rule asks before every call (its tested coverage is `ask` for every class), so an unattended OpenCode task can read nothing today. | lib.rs:3086-3097†; policy.rs:851-860†, :899-907†; runtimes/opencode.json:15†, :60†, :98† | yes |
| F33 | **The built-in planner role plans projects.** `planner` has `propose_plan: true` and its prompt says to submit with `{tool:plan_propose}`; a plain task of that role gets the project plan's summary block, is offered `plan_propose` and may call it, and the handler replaces a pending project-plan proposal. A pipeline stage of the same role avoids both with `can_plan` false and one line in its block. | roles.rs:123-131; lib.rs:2043†, :2091†, :2239†, :2549†, :3772-3793†; prompt.rs:312; policy.rs:775; pipeline.rs:3353-3354 | yes |
| F34 | **A stage is held to its role by string containment.** `Manifest::within` counts `filesystem.writable` as widened unless the stage's globs are a string subset of the role's; a test stage's role must write test files only (`role_fits`, `TEST_GLOBS`); the tester's writable globs are `TEST_GLOBS`, the other built-ins' empty (every path). | manifest.rs:687-689†, :724-725†; pipeline.rs:236, :1514-1522; roles.rs:22, :110, :133-134; lib.rs:2074-2080† | yes |
| F35 | **A run's tree is made at the project's HEAD when its Prepare runs.** `prepare` calls `worktree::create(..., &f.head, true)`; `create` takes any commit; neither `NewRun` nor `Spec` names a base, so a run prepared later starts from a later HEAD. | runs.rs:1081-1084†; worktree.rs:1119; pipeline.rs:510, :563-590 | yes |
| F36 | **A run's user actions and its ways forward.** `RunAction` has Apply, Keep, Discard, Stop, Resume, Rework {note, attended, extra_usd}, Finish, Reverify, AcceptConfig, ContinueWithout, DismissEvidence, ApprovePlan and RejectPlan. Rework is accepted at the decision and in NeedsYou (stopped, budget, blocked), adds `extra_usd` and clears the patch; Reverify reruns the clean room on the same head; Stop leaves a run in `NeedsYou(Stopped)`; `BaselineUnknown` (with its gaps), `VerifyFailed`, `KeepFailed` and a changed git config each have their own way forward. The window offers Rework and Reverify at every decision. | pipeline.rs:938-960, :1236-1287, :3871-3874, :4166-4176, :4203-4213, :4249-4278, :4299-4329, :4623-4631; src/runinfo.ts:495, :501 | yes |
| F37 | **A run reaches the network only through its request's hosts.** `NewRun.allow_hosts` defaults to empty; setup, the clean room's setup and the implement and test stages use `spec.allow_hosts` through the gateway, which refuses every host when the list is empty; both composers fill it from `Status.default_hosts`. | pipeline.rs:582-583, :1949-1961; runs.rs:1108†, :1589†, :3115†; gateway.rs:336; manifest.rs:192†, :629-632†; src/views/Pipeline.tsx:127† | yes |
| F38 | **Task controls and step 6's plain gate decide by `t.stage`.** A manifest is locked only with `stage`; a cap stops a plain task through `stop_task` after recording `Task.limited`; every plain-gate hook returns early only for stages, `plain_task` and `evidence_check_now` accept any non-stage task, and `foreign_of` counts every other live non-stage task on the folder. | taskctl.rs:259†, :334†, :357-365†, :398-416†, :624-637†; stopgate.rs:762†, :1214†, :1253-1255†, :1814†, :2240†, :2276† | yes |
| F39 | **The window tells pipeline tasks and waiting runs by stage and state.** `stageRun` reads `stage`; the sidebar, the running count, Home's recent tasks and the task pane's dock, verdict and measuring line use it; `isWaiting` (a run at its decision or needing the user) feeds Home's strip, the inspector's list, the title-bar count and the status bar; `isWorking` draws the aurora icon. | src/state.ts:363; Chrome.tsx:152, :213-216; App.tsx:216-218, :227, :280, :350, :372, :380; src/views/Task.tsx:375†, :472†, :566†; src/runinfo.ts:58-66, :100, :102 | yes |
| F40 | **The run view's decision pieces are private and built for one run.** `RunPane` is Run.tsx's only export; `DecideView`, `VerdictCard` (the flag ticks), `CustodyLedger` and `ActionBar` take a `Run`, read its patch by its id, keep their state per run id and name `ade/<run>`. | src/views/Run.tsx:142†, :1009-1131†, :1225-1336†, :1342†, :1538-1702† | yes |
| F41 | **`tests/e2e-pipeline.ps1` drives `ade-headless` with fixed arguments in fresh data folders**, kills it after 420 s, and its check 30 needs both best-of-2 lanes' first stages live at once; `Start-Process` passes the caller's environment to the driver. | tests/e2e-pipeline.ps1:57-100, :285-299, :460-466, :506 | yes |
| F42 | **The message registry and the catalog tests.** Argument kinds are `str`, `int`, `num`, `list`, `msg`, `msgs`, `id`, and every argument name needs a sample; lists go as `list` and the window joins them per language. `tests/controls.test.mjs` holds the catalogs to an exact key set, reads step 6's appendices between `## Appendix A.`, `Host codes (`, `## Appendix B.` and `## Review and changes`, and compares reworded keys exactly. | msg.rs:248; messages.json†; tests/controls.test.mjs:806-815‡, :999‡, :1081‡ | yes |
| F43 | **Checks the core runs and their Jobs.** `checks::run` has three callers (a task's `run_check`, the phase and project checks, step 6's stop gate); a stage's `run_check` runs outside the folder queue in a Job of its own, not the stage task's; a task's Job is owned by its `Task`, and `Job` is not `Clone`. | lib.rs:568†, :3488†, :3556†; stopgate.rs:656†; checks.rs:215-235; job.rs:9 | yes |
| F44 | **A stage's attempt is stamped before its task exists.** The pure step pushes the attempt (`started_ms: now`) and sets `Stage` before `StartStage` runs; `Event::StageRuntime` reports the task once it started; a stage the user stopped mid-turn is charged from `started_ms`. `create_task_inner` has five callers (two outside tests); `build_manifest` is also called from runs.rs. | pipeline.rs:1380, :3500-3513, :3607-3650, :4516; lib.rs:1776†; runs.rs:1264†, :2527†, :4568† | yes |
| F45 | **Step 6's loop rules and compaction brief are plain tasks' only, and a loop's second signal is answered by an interrupt.** `loop_step` reads a call as (class, input digest, result digest) with its tool and a read's path, against the task's strictness (`Knobs.loop_repeat` and `loop_same_failure`: 5 and 3 at standard, 3 and 2 at strict), `limits.loop_paging` (12) and `loop_exclude` (`internal`, `plan`, monitor polls), and returns a `LoopSignal` (`repeat`, `same_failure` or `paging`, with its tool or path and `n`, the like calls in a row). The plain gate keeps each call's view in `CallRec` (`record_call`, `same_key`), feeds the rules from `batch` requests where `batch_context` is native and from `result` events elsewhere (the main agent's calls only), audits each signal (`loop_detected`), gives the first of a message the note (`loop_note`, whose `repeat` and `same_failure` notes end "…try a different approach, read something else, or ask the user.") and answers a later one with `loop_pause`: `UiEvent::Loop` (the card) and `interrupt_as(…, By::Loop)`, audited `task_control {by: core, loop}`. The note goes in the `batch` reply where native, else waits in `TaskEvidence.carry` for the next text the core composes, and is then shown (`carried`) and audited (`note_carried`); the compaction brief (`brief_text`: the evidence sentence, the last verdict's open items, the user's first and latest messages) goes in the `compacted` reply where `compaction_context` is native, else the same way. Claude Code's adapter sends `batch` and `compacted` for every session; Claude Code declares both contexts native, pi and OpenCode neither. Each of these paths skips a stage task, and `interrupt_as` passes `ctl_task`, which refuses a locked task (`task.ctl.stage_locked`); S6§4.11 and S6§8 limit 22 leave stage loops as a design of their own. | evidence.rs:464-470†, :2899-2933†, :2954-3023†, :3027-3069†; evidence-rules.json:132†, :191-192†, :200-203†; stopgate.rs:100-119†, :257-262†, :398-406†, :561-566†, :786-850†, :931-1099†; taskctl.rs:259†, :615-618†, :624-630†, :990-1000†; lib.rs:205-208†, :2079†, :2685-2686†, :2853-2854†, :2974†; runtimes/claude-code.json:53-54†, pi.json:101-102†, opencode.json:65-66†; adapters/claude-code/main.ts:760-764†; anti-laziness-spec.md:1408†, :1859†, :1862† | yes |
| F46 | **A run's rounds carry a cause, and a stage's end is a fieldless enum.** `Cause` is Checks, Review, User or Evidence, each kept in a `Loop {from_round, to_round, cause, at_ms}` and audited `run_loop`; `rework` starts the next round's implement, or at `max_rounds` adds `RoundsExhausted` and goes to the decision; `start` stops at `MAX_ATTEMPTS` (`AttemptCap`) and at the budget; `cause_text` gives the next round's `stage_block` the line "Recorded by Secure ADE: this is rework round {round} because …". `EndReason` (Submitted to SignIn) is `Copy`; `StageTimeout` sets the live stage's end and stops its task; `after_stage` routes by the end, and a plan attempt without a hand-in goes to `PlanSkipped` or to the user's plan approval. A stage's push and nudge are runs.rs's own texts (`stage_stop_push`, `nudge`), and its ledger unit writes `loops: 0`. The window's stage map draws each cause on an edge from the attempt it names to the next round's implement, step 6's causes in amber (`causeText`, `EVIDENCE_CAUSES`). | pipeline.rs:34, :753-768, :1121-1159, :1376, :3267-3304, :3378-3381, :3520-3524, :3566-3577, :3697-3722, :3825-3884, :4527-4537; runs.rs:950-951†, :1327-1347†, :1536†, :2323-2366†; src/runinfo.ts:752, :760-763, :891-918 | yes |

### 0.2 Facts about this machine

| # | Fact | Source |
|---|---|---|
| H1 | 4,096 MB of physical memory, 4 CPUs; 779 MB available at 23:20 (node `os.freemem`, which reads `ullAvailPhys`); 556 MB available and 2.4 GB of commit left at 22:30 ([M:runtime] §8); 0.88 GB at 22:20 ([M:engine] §4). The review read 309, 858, 1,510 to 1,971 and 2,315 MB available at other moments, and 3,275 MB of commit left of 11,703. | read for this spec and its review; the maps |
| H2 | Claude Code CLI processes of the assistant's own sessions held 363 to 539 MB private each; the Claude desktop app about 1.5 GB working set. No product worker has been measured: not the adapters' node, pi's process or `opencode.exe` in a task. | [M:runtime] §8 |
| H3 | Memory already causes failures here: rustc aborted with about 1.4 GB of physical memory free; a process could not be created and OpenCode's server exited with code 9; probes run one at a time; step 6's fix stage was paused for memory. The failures fit the commit limit, not physical memory alone. | docs/runtime-notes.md:2131; docs/evidence-notes.md:748; [M:engine] §4 |
| H4 | The owner's estimate for this machine: about two runtime processes in parallel. | the task brief |

### 0.3 Facts from the field (as [M:field] found them)

| # | Fact | Source |
|---|---|---|
| M1 | **Orca** (MIT, Electron) runs 40+ of the user's own CLI agents, a worktree each, with a "Needs you" view, phone push and a usage and reset display. Its orchestration (Run, Task, Dispatch, decision gates) is experimental and CLI-only, and a worker's `worker_done succeeded` is its own report, "finished work with bad results" included. | [M:field] §1.1 |
| M2 | **Claude Code workflows** (JavaScript) and **Devin dynamic workflows** (Python) are nearly one design: `agent()`, `pipeline()` without barriers, `parallel()` as a barrier, schema-typed results, phases, resume by replaying recorded calls (so scripts may not read the clock, randomness or the network). Claude's limits: 16 concurrent agents by CPU, 1,000 agents per run, a warning past 25 agents or 1.5M tokens, no input mid-run; its workers are Claude sessions only. | [M:field] §1.9, §1.13 |
| M3 | **No product gates each worker on evidence its harness gathers.** Completion is the worker's word or schema-valid output; verifiers are more models; Imbue's Vet cannot be made mandatory from inside the agent. | [M:field] §0 item 4 |
| M4 | **Patterns with evidence**: fan-out and fan-in, pipelines without barriers, map over typed lists, best-of-N only with an objective oracle (sampling plateaus without verifiers), judge panels across model families (less self-preference), pairwise rather than absolute scoring, refuters that keep "unverified" apart from "refuted", loops until two quiet rounds, completeness critics, "slice first" (try a fan-out on a few items). | [M:field] §2, §5.6 |
| M5 | **Failure modes**: cost runaway (about 15x the tokens of a chat; Claude capped subagents after runaway fleets; $2,000+ in two days on Cursor's cloud), overwrites in shared trees, merge conflicts that survive worktrees (27.67% of agent PRs had textual conflicts), coordination loss (two cooperating agents about 30% worse than one), flaky or starved checks, claims of work not done. | [M:field] §3 |
| M6 | **Memory on small machines**: Claude Code 110 to 700 MB per idle session and leaks to several GB; Orca 1.4 GB with no agents; Cursor admits no cap and no shedding. Only GNU parallel (`--memfree`) and Bazel-style schedulers admit work by memory; a Bazel-style scheduler lets one oversized job run when nothing else holds resources. Windows gives available memory, commit left, Job peak memory and low-memory signals. | [M:field] §4 |
| M7 | **Shells with nothing of their own died** in 2026 (Crystal, Vibe Kanban, Factory Missions, Jules); value has to sit where one vendor will not build it: across runtimes, with evidence. | [M:field] §0, §3.9 |

### 0.4 The problem, and what this step does about it

| Gap | Today | This step |
|---|---|---|
| 1. Workflows run on Claude Code only, and step 6 cannot see their agents | F19, F20 | A workflow any runtime can plan and run (D3, D16); every agent a task with step 6's gate, loop rules and compaction brief (D4, D6, D23); ultracode unchanged beside it, named as Claude Code's (D2) |
| 2. Pipelines have fixed shapes | One stage at a time, four kinds, two lanes (F1, F2, F11) | Nine node kinds as data: fan-out over lists, readers, judges, writers, best-of-N, merge, verify, a decision mid-way (D1, §2.3); pipelines stay as the writer node (D15) |
| 3. Nothing knows how much the machine can run | A run count, no memory figure (F6) | One admission for what the core starts on its own, from measured peaks, available memory and commit left (D10) |
| 4. Spend across parallel work | Each stage caps itself against the same `left` (F4) | One budget, a reservation per running unit, a forecast before approval (D11) |

### 0.5 Decisions

| # | Decision | Reason |
|---|---|---|
| D1 | **The plan is data, not code.** A workflow is a `FlowPlan` JSON document (§2.2) of nodes from a closed set of nine kinds, with parameters; the core validates it, resolves it (D22), forecasts it, shows it, runs it with its own pure state machine, and binds the approval to its sha256. No script a model wrote runs in the core, in an adapter or in a runtime on the workflow's behalf. Dynamic fan-out stays possible within approved bounds: a `map` over a list a reader produced, capped by `max_items`. | A graph can be read by a person in under a minute, edited in place, forecast for money and memory, checked statically for overlapping writers and missing verification, written by any model through one JSON schema with one type per value (F14), and resumed without replay traps (M2: Claude makes the clock throw, Devin forbids time, randomness and the network). A script is opaque to all five and runtime-specific. |
| D2 | **One feature named 工作流 / Workflow; `flow` in code; ultracode stays Claude Code's native path.** The window calls this step's feature 「工作流」 / "Workflow"; the code, codes and keys use `flow` (F23). Ultracode keeps its switch, card and rules (C§D4). Every text that names Claude Code's Workflow tool (22 keys, F21) says 「Claude Code 工作流」 / "Claude Code workflow", or 「原生工作流」 / "native workflow" where it is drawn for any runtime (the action class, the capability), and the card gains one hint line that tells the two apart (Appendix B.6); a catalog test holds every later text to that rule. A workflow never contains ultracode: every worker starts with ultracode off and the `workflow` class switched off, as stages do (D19). | The owner asked about "workflows": the product's own answer should carry that name, and a user on Claude Code meets both. Retitling only the card would leave nineteen texts calling Claude Code's tool by the new feature's name on the same screens (the ultracode hint beside the new composer tab, the role editor, the Agents page). Reusing `workflow` in code would collide with the action class, the capability, the protocol fields and the card's keys (F21, F23). Two approval objects (a script card, a plan sheet) can never stack, because a worker cannot start ultracode. |
| D3 | **Built on the run engine.** A writer is a pipeline run the flow starts and holds (§4.7): its own tree (made at the flow's base), setup, stages, the stage gate, verify after writes, rework rounds, the clean room, the patch and its flags, restart handling, all as they are. Readers are flow worker tasks started through the body `create_task_inner` runs for every task, with a flow context beside `StageCtx` (§2.7). Merge and verify are core effects that reuse the run engine's trees, checks, clean room, patch builder and apply. | The run engine already makes a stage a gated first-class task (F3) and owns everything that is hard about writing in parallel (trees, scans, patches, apply). Generalizing it in place would break its one-live-stage invariant (F2) and collide with three planned milestones in the same files (F30). |
| D4 | **Every worker is a first-class task.** A worker is started through the body `create_task_inner` runs for every task, gets its role's manifest narrowed by its node and never wider (`Manifest::within`), runs unattended (asks become denials, as in stages), with its controls locked as a stage's are, background work and ultracode off, a spend cap, a turn cap and a minutes watchdog, its own Job, token and audit lines. Step 6's plain-task gate is off for it: its gate is the reader gate (§4.9), and step 6's loop rules and compaction brief reach it through the flow's own code (D23). | The owner's requirement; F3. Unattended, because several workers asking at once is unanswerable and an approved plan is the approval (D12). A worker left to the plain-task paths of `taskctl.rs` and `stopgate.rs` would have changeable controls and two gates (F38). |
| D5 | **Outputs are typed by the core.** A node's planner picks one of six output kinds; the core builds each kind's schema and submit tool from `flow-rules.json` limits, parses it with typed code, and stores it with its sha256. No schema is taken from the plan. Agent words inside an output are always quoted when shown or passed on. | No JSON Schema validator exists (F14), and a schema from a model would be one more thing to trust. Fixed kinds let the core act on outputs (fan out over a list, refute findings by anchor, rank candidates) and let the window render them in both languages. |
| D6 | **Evidence for every worker; the outcome is the core's verdict.** A reader passes the reader gate (§4.9): it must hand in through its submit tool (stop pushes, one nudge), every finding's anchor must resolve in its tree and must have been read (read ranges are recorded for every tool map a reader can run on, F31), every listed path must match a file, a judge must have read every candidate. A report holds nothing the core can check but its hand-in and its inputs read, so a report with no amber or red cause is **unchecked**: drawn neutral, never green, never an issue. A writer gets step 6 as a stage does. Each instance gets a verdict from these facts and a step-6 ledger unit (kinds `flow_read` and `flow_judge`, which the reliability metrics leave out); a `map` counts its items by verdict (the completeness critic). | Step 6's rule (S6:D1): evidence over claims, and it never draws unchecked work green. M3: no product does this per worker; M5: claims of work not done. A reader's units never change files, so counting them would skew the metrics step 6 keeps per runtime and model. |
| D7 | **Core facts first; judges break ties; the user decides.** `best_of` ranks lanes by the core: grade, then must-pass checks in the clean room (or, where the clean room was skipped, in the lane's verify after writes). A judge ranks only lanes tied at the top, blind (letters in an order rotated per judge so positions balance; no runtime, model, role or author), as a panel of different vendors when they are ready; a split or absent judge leaves the choice to the user, who may also choose against the ranking until something uses the choice. A rubric failure makes the flow amber, never red. | M4: best-of-N needs an objective oracle; models favour their own outputs and their first-shown candidate; panels across families agree better with people. Step 6's D11: a model's opinion routes nothing the core can measure. |
| D8 | **Writers are isolated by tree and by owned paths; readers share one read tree.** Every writer has its run's own tree, made at the flow's base. Owned paths are a second list a write must also match (`Filesystem.only`), never a replacement of the role's writable globs (F34). No two writers own the same path: every pair whose patches meet in one merge, map items included (checked statically, and at a map's instantiation for item paths); a writer alone in its plan may leave `owns` out and own the whole tree within its role. No writer builds on another writer's change until MW.6: every writer starts at the base, so a writer that depends on another is refused (`flow.plan.chain`). The policy refuses a write outside `owns` and the stage-end scan reverts one. Readers share one read tree per flow at its base, never scanned, because their grade refuses every write (§4.17). | M5: overwrites in shared trees. Disjoint ownership makes the merge free of textual conflicts by construction (D9). Owned paths that replaced a role's globs would make every test stage wider than its role (F34). A tree per reader would cost a checkout each for nothing. |
| D9 | **Merge is the core's, of disjoint patches from one base, and is always verified.** `merge` applies its inputs' patches (each `flow.base..head`, sha-checked) in plan order onto a fresh tree at the flow's base and commits them; a `verify` must follow before the decision (validation refuses otherwise); a writer whose patch goes to a merge, or that a `verify` stands on, skips its own clean room (its verify after writes still runs). `best_of` selects, it never merges. | One clean room for the combined change instead of N; semantic conflicts surface as failing checks there. A textual conflict cannot happen under D8, so v1 has no agent resolver (deferred, §1.2). |
| D10 | **One memory-aware admission for what the core starts on its own.** Units are flow workers, the stage tasks of every run (flow-held or not) and the core's check batches of runs and flows (setup, baseline, verify, clean room); a stage's or worker's own `run_check` is charged to its unit. A unit starts when two rules hold: available physical memory, minus the reserve, minus every running unit's remaining growth (`max(0, estimate - peak so far)`), covers its estimate (the guard against paging); and commit left, minus its own reserve and the same growth, covers it too (the guard against failing, H3). The head of the queue starts whenever no admitted unit runs, even short of physical memory (`admit.alone`, Q11), never short of commit. Owners take turns, each unit in order, without overtaking. Estimates are the 90th percentile of the last ten measured peaks of the unit's key (per runtime and kind of task; per check), else a cold-start figure from data. Outside the admission: tasks the user starts and everything inside them (their `run_check`, step 6's checks at their stops), and the document-projects item runner's tasks (a batch the user started, bounded by its own `running_items_max`); their memory counts through what is free, and their peaks are measured and shown. The user may start a waiting unit anyway. No shedding in v1. | H1 to H4, M6: a fixed number is wrong on both ends; measured peaks per runtime are the only figure that follows the machine. Stage tasks and core checks are the largest consumers (H3), so leaving them out would admit workers into memory a pipeline's build is about to take. A rule without the lone start admits nothing at H1's readings (556 to 880 MB against 900 MB or more for one unit); physical shortage only pages, commit shortage fails, so only commit may hold a lone unit back (M6: Bazel-style schedulers do the same). Making the user wait for a task they asked for, or for its checks, would surprise them (Q3). |
| D11 | **One budget, reserved per unit, forecast before approval.** The plan's `budget_usd` (at most `plan.budget_usd_max`) is the flow's cap. A unit reserves its cap when it is queued: a reader its cap, or what is left when that is at least its kind's minimum cap (as a stage takes `min(cap, left)`); a writer run its whole run budget. A reservation is taken only when the reservations held plus it fit in `budget + extra - spent`; a unit that cannot reserve waits, and the flow asks the user when nothing else runs. The core's meter enforces each task's cap as it does today; a unit that still spends past its reservation (a response counted after it happened, an interrupted turn charged its cap) is recorded as it is, makes the flow amber (`OverCap`) and holds new reservations until the user adds budget. The plan sheet shows the enforced worst case and, once history exists, the typical spend. | F4: N starts against the same `left` overspend by up to N-1 caps. M5: almost no one forecasts cost before approval. Spend is never clamped to look within budget. |
| D12 | **What the approval covers ahead.** Approving a plan approves the resolved plan (D22): every start within it, with each worker's runtime, provider, model, effort and caps, each writer's stages and network hosts, every map item up to `max_items`, lanes and judges, unattended. Not ahead: the final Apply (sha-bound, flags ticked, as runs), raising the budget or one worker's caps, starting a unit past the memory rule (beside running units, or short of commit; a lone start under `admit.alone: start` is the rule itself, Q11), a `decide` node, dropping checks after a baseline gap, a changed plan (a new approval). | Per-step approvals inside an approved plan are noise (M4, review fatigue); Apply is the one irreversible step for the user's checkout and stays as step 4 built it. |
| D13 | **What a role may run without asking** is exactly its role's Allow set narrowed by the node (§4.17): writers write only in their tree, inside their role's writable globs and inside `owns`, run commands as their role's shell rule allows there, and reach the plan's hosts for setup, implement and test only; readers and judges read and search, call `flow_inputs`, `memory_search` and their one submit tool, no shell, no writes, web only where both the node and the role allow it; nobody may start ultracode, background work or a workflow. The plan can narrow a role, never widen it. | The policy and the manifest already decide this per task (F3, F15); an unattended worker gets denials where a plain task would ask. Readers without shell keep the shared read tree unwritten (D8). Without hosts a writer's setup could not install (F37). |
| D14 | **Restart and resume.** The flow record is written atomically after every transition, before its effects, as runs are. A restart turns running reader instances and a merge or verify in progress into interrupted ones (a half-made tree is removed) and the flow into 「等你」 with Resume; done instances keep their stored outputs; held runs recover through the run engine, and the flow's Resume also resumes the held runs the restart stopped. Resume reruns only interrupted or failed instances. | PS§'s rule: no automatic resume, one click. Replaying an edited plan with reuse by content keys is deferred (MW.7). |
| D15 | **Pipelines and best-of-2 stay as they are in v1** (D23 adds step 6's loop rules to every stage). A `write` node is a pipeline run with the stages it names (implement, optionally test and review, each stage with its own role); `best_of` widens best-of-2 to N lanes inside workflows, each lane its own agent. The composer's 流水线 and 二选一 keep their own path; with Q3's default their stages and checks wait for memory like a workflow's, and with D23 their stages count their calls with step 6's loop rules and get its compaction brief: a second loop signal ends the attempt `Looped` (after an implement attempt, a new round with the cause `loop`). Moving them onto the workflow engine is MW.8, below the cut line, after the language build's 6.C3b, step 6's M6.5 and the document-projects MD.8 have landed in those files. | The pipeline engine is the best-tested part of the product (38 e2e checks, property tests, a mirror fixture); moving it gains the user nothing in v1 and collides with three planned milestones (F30). A built-in `pipeline` template beside the 流水线 mode would show one word for two behaviours (no plan step, the flow's budget and Apply), so v1 has none. |
| D16 | **A planner on any runtime proposes through one app tool.** The composer's 工作流 mode starts a planner task (role `planner`, purpose `flow_plan`) on any runtime that can run a read-only task with the app's tools. For that purpose the task's copy of the role neither plans projects nor proposes memory, and the planner block takes the place of the role's prompt (F33). Its `flow_propose` call is validated and its problems go back as English model text; a valid plan is stored as a proposal with the base commit it read and waits for the user, who opens the plan sheet from the planner's task, Home's strip or the status bar. Templates are plan files with blanks, built in and saved by the user, and open the same sheet. | F18's lifecycle, without replacing a whole project plan; F14's app tools reach every runtime. A sheet that opened by itself would take the keyboard while the user types elsewhere, where Ctrl+Enter would approve. Cross-vendor planning and judging is ground no single vendor builds (M7). |
| D17 | **Nothing is hard-coded.** Every limit, default, cold-start figure and reserve is in `crates/ade-core/flow-rules.json`, compiled in, with an override in the data folder merged over it as step 6's rules are and checked at load (§2.1); the ranges the data may take are exported named constants of `flowrules.rs` (§2.10); a role id or a tag the code needs is a named constant. Every sentence for a person is a core code or a catalog key in zh-CN and en; model text is English beside the code. | The owner's standing rules. |
| D18 | **The build runs in two lanes, after step 6's fix stage and the document-projects build;** after the language build (Q1: the owner chose the default, 2026-12-26). New files first; each shared file is edited by one milestone at a time (§0.9). | §0.9; F30. |
| D19 | **No nesting.** No workflow inside a workflow, no `map` inside a `map` body, no worker that starts a workflow, no ultracode in a worker (background work is refused as in a stage, F16), no writer that builds on another writer (D8). | M5 runaway structure; D2. |
| D20 | **Folders without git run readers only.** The read tree is then the project folder itself; `write`, `best_of`, `merge` and `verify` are refused at validation (`flow.plan.needs_git`). | Runs need git (DP§F19). Document projects (DP§) gain parallel reviewers this way. |
| D21 | **Mutation proofs are automated** with debug-only switches (§6.4). | The practice of every earlier step. |
| D22 | **The approved plan is the resolved plan.** `flow_validate` fills every field the plan left out, from the role, the project, the app and the rules: each agent's runtime, provider, model and effort, each writer stage's role and agent, each lane's agent, every cap, each writer's and verify's checks, the hosts, and the judges' providers. The plan sheet shows the result, its sha256 covers it, and every start uses exactly it. An agent that is no longer ready when its turn comes ends `StartFailed` with the reason; nothing is substituted. | D12 says what an approval covers; without resolution a flow could run hours later on agents, caps or checks the user never saw (a rules override, a role or project changed since). |
| D23 | **Step 6's loop rules and compaction brief reach every worker and every stage; a second loop signal ends, it never interrupts.** Readers, judges and refuters (MW.3): the flow's own code counts each worker's calls with step 6's loop rules at the worker's strictness (the data plain tasks use: `loop_repeat`, `loop_same_failure`, the paging rule, `loop_exclude`); the plain gate stays off (D4). The first signal's note goes as step 6 sends it: in the `batch` reply where the runtime takes batch context, else with the next text the core composes for the worker (its stop push or the nudge), shown as a carried note. At the second signal the core stops the worker (as `StopInst` does, audited as the core's, naming the loop) and the instance ends `Looped`: failed, red, its cause the rule and the count as core facts; then its node's `on_fail` applies. The first message of the next attempt (a Retry, or a Resume that reruns the instance) says, as a core fact, that the earlier attempt looped and on what. After a compaction the worker gets its compaction brief, sent as step 6 sends its brief: the task a compaction can drop (its first message, the node's prompt and item, quoted and clipped as step 6 clips the user's request), then its worker block restated. Every pipeline stage, held by a flow or standalone (MW.4, lifting S6§8 limit 22): the same rules, note and compaction brief (the run's goal and the round's note, then its stage block restated), in the run engine's own code; the second signal ends the attempt `Looped`. After a looped implement attempt the run starts a new round with the cause `loop` (the rule and the count), which the next round's stage block names; rounds, `MAX_ATTEMPTS` and the run's budget bound it as they bound any cause. A looped plan, test or review attempt routes as one of its kind that handed in nothing, because a new round restarts at implement, whose agent has nothing to redo for another stage's loop. Loop counts are not kept across a restart. | Unattended workers are where a loop burns a cap unseen (M5: cost runaway). The owner's requirement (every worker gets step 6's gate) includes the loop rules. Step 6 left stage loops as a design of its own (S6§8 limit 22), and the flow engine and the run engine already decide a worker's end and a run's next round, so the answer is an end and an attempt cause rather than an interrupt, which a locked task refuses anyway (F45, F46). |

### 0.6 Where this spec departs from the research, and why

1. **No `refute`, `gather` or `native` kind** [M:field §5.2]. Refuting is a template: a `map` over a `findings` output (a read of findings, or a map of such reads, whose items it takes flattened, §4.8) with a `read` body whose output is `refutation`. Gathering is implicit: a node that reads a map's output waits for the whole map. Ultracode is never a node (D2, D19).
2. **Writers are pipeline runs**, not bare workers with a worktree [M:field §5.7]: the run brings verify, rework, the clean room and apply (D3).
3. **Readers share one read tree** instead of one read-only snapshot each (D8).
4. **No `loop` nodes, chained writers or merge resolver in v1** (MW.6; step 6's loop rules ship, D23); **no rerun with an edited plan and no resume preview** (MW.7); **no shedding** of running workers under low memory (MW.9). Each is below the cut line, so v1 stays buildable in one pass.
5. **The memory figures live in `flow-rules.json`** keyed by runtime id with a `*` default, and the measured peaks in the data folder, not in the runtime registry [M:runtime §7]: the registry's files are mid-edit and belong to the runtime layer. The two facts a reader needs from a runtime's entry (its read ranges, whether it asks before every call) are data in step 6's and the registry's files (F31, F32).
6. **No low-memory notification** (`CreateMemoryResourceNotification`) in v1: the rule reads available memory and commit left at every decision and every `poll_ms`.
7. **The forecast is caps and our own history**, not tokens per node kind from a model of the field: only what this machine and these runtimes did is shown as typical.

### 0.7 Open facts and the probes that settle them

Each has a default; none blocks MW.0. The probes are in `tests/probe-flow.mjs` (new) and run one at a time, with nothing else running, under the build's machine lock (§0.9); results go to `docs/flow-notes.md` (new) as E1 to E5.

| Probe | Question | Default until known |
|---|---|---|
| P1 | Peak Job memory (`PeakJobMemoryUsed`) of a task on each runtime, idle and through the fake e2e task, one at a time: Claude Code 2.1.353, pi 1.11.0, OpenCode as MR.8 recorded it; and Secure ADE's own growth while a flow runs (the window's and the core's working set at the busiest moment, minus idle). No check is measured here: checks are each project's own and learn their figures from the ledger the first time they run; the project's full suites are measured once, at the end baseline, as an appendix to E1. (MW.0) | `admit.cold_task_mb` claude-code 700, pi 400, opencode 800, `*` 900; `cold_check_mb` 1,500, a generic figure for any project's first check (§2.1). P1 writes each runtime's figure as the larger of its fake-task peak and the real sessions of H2 (plus the adapter), and records both in E1. |
| P2 | OpenCode as a reader: with write, edit and run_command switched off, do its sub-agents (`spawn_agent: observe`) write nothing; does it call `flow_submit_*` reliably through Code Mode's `execute`; how long may one app tool call wait; does every read and search reach the core as an asked call carrying its path, `offset` and `limit`; from which line does `offset` count (a ranged read of a known line). (MW.3) | OpenCode readers allowed (Q4), with `read_range` for `acp-opencode` counting from line 1 and the entry's `asks_every_call` true (F31, F32); P2 writes the offset's base into the data. If P2 shows a sub-agent writing, `workers.reader_grade` is set to `stage`, which leaves Claude Code and pi as readers, and §8 says so. |
| P3 | Two Claude Code workers at once (a `CLAUDE_CONFIG_DIR` each) and two pi workers in gateway mode: no shared state, both submit. Run with nothing else running; available memory and commit left are recorded before each start, beside each exit reason. (MW.3) | Expected yes ([M:runtime] §10). A failure while memory was below the two estimates is recorded as a memory failure, not as shared state, and changes no data; otherwise `admit.max_parallel_per_runtime` is set to 1 for that runtime. |
| P4 | Does `PeakJobMemoryUsed` (committed memory) predict what the next start needs better than the working set; how fast do `ullAvailPhys` and `ullAvailPageFile` fall after a start; how much do the window and the core grow while a flow runs. (MW.0) | The peak; the rule of D10 counts a running unit's remaining growth as `estimate - peak so far`; `reserve_mb` 200 and `commit_reserve_mb` 500 until P4 sets them from that growth. |
| P5 | Two disjoint patches applied in turn onto a fresh tree with git's autocrlf setting on and a `.gitattributes` of `text=auto`: `apply --check` passes, and the combined patch's flags are the union of theirs. (MW.4) | Expected yes: both patches were built by the same builder from trees `worktree::create` made at the flow's base. |

### 0.8 Questions for the owner

None blocks the build; each has the default this spec uses. **The owner's answer (2026-12-26): every default.** The spec's default text is therefore the decided text; the other choices stay in the table only as the record of what was asked.

| # | Question | Default |
|---|---|---|
| Q1 | **Order**: build workflows after the zh-CN/en build (default), or before it? Before: workflows arrive about 78 to 84 hours sooner (the language build's estimate with the first part of its 6.P), and the language build starts about 80 to 100 hours later (§1.1). This build ships every code and key in both languages and maps every run-engine refusal it shows to codes of its own (§4.3), but until 6.C3b the run engine's sentences stay literals: the held-run refusal then travels in `Rejected.reason` as its code's text form, which the window parses; until 6.U2 the run view draws a looped end through `endText` beside `END_TEXT`'s eight literal ends (§5.6); and the language build's §0.6.5 gains one line. After: the build edits files the language build has converted (`Rejected` and `validate_new_run` carry messages, F27), and the approved order stays as it is. | After. |
| Q2 | **Naming**: this feature is 「工作流」 / "Workflow", and every text that names Claude Code's tool says 「Claude Code 工作流」, or 「原生工作流」 where it is drawn for any runtime (22 keys and their test entries, D2, B.6); or another name for this feature (for example 「编排」 / "Orchestration"), which leaves those 22 as they are? | 工作流 for this feature. |
| Q3 | **Pipelines wait for memory too**: the stage tasks and check batches of standalone pipelines go through the same admission (D10), so on this machine best-of-2's lanes take turns when memory is short and the run view says so (§5.6); or only workflows'? | Pipelines too. |
| Q4 | **Readers on OpenCode** (`ask` coverage, shown with its badge): allowed (default) once MW.3's two data facts are in (its read ranges and its asks-every-call fact, F31, F32), or readers held to the stage grade (Claude Code and pi only)? | Allowed, pending P2. |
| Q5 | **One vendor ready**: judges of the same vendor as what they judge run marked amber (step 4 only warns at preflight about a same-vendor review; a workflow goes further and records `SameVendor`), or judge nodes are refused? | Run, marked amber. |
| Q6 | **The memory rule**: keep the reserve (200 MB until P4) and no count cap, or also cap at two agents at once whatever memory says? | Memory only. |
| Q7 | **Templates started by name**: always through the plan sheet, pre-filled (default), or may a saved template start without it, as Claude Code's "don't ask again" does? | Always the sheet. |
| Q8 | **A subscription's usage limit** stops a worker: ask (default; the blocked card shows when the limit resets), or wait for the reset and go on by itself? | Ask. |
| Q9 | **Pipelines as templates**: keep 流水线 and 二选一 on their own engine in this build (default, D15), or move them onto workflows now (about 8 more hours, MW.8, and a wait for 6.C3b, M6.5 and MD.8)? | Keep, move in MW.8. |
| Q10 | **Plan items**: an item may have one open pipeline or workflow at a time (default), or a workflow and a pipeline side by side? | One. |
| Q11 | **A lone unit short of memory**: when nothing the core started is running, the head of the queue starts even when available memory is below its estimate (default, `admit.alone: start`: it may page, and it is marked and audited), or it waits until the user starts it (`ask`)? A unit short of commit waits either way. | Start. |
| Q12 | **OpenCode's asked reads in plain tasks**: the asks-every-call fact (F32) lets an OpenCode worker's in-tree reads go by the policy alone; should plain OpenCode tasks follow (fewer question cards), or keep asking the user before every read as today? | Workers only. |

### 0.9 The tree and the build

- **Step 6's paused fix stage.** The fix stage of step 6 was paused at the owner's request on 2026-12-25 (about 20:45) because memory ran short; the files marked † hold half-finished fixes. This build starts only after that stage is resumed in a new fix and final workflow, finished, and step 6 accepted. Where a † citation names a function that has since been renamed or split, the tree wins for names; this spec wins for shapes, rules and tests.
- **When.** After step 6 is accepted and the document-projects build's milestones above its cut line (MD.7, WD.5) are accepted. Then, by Q1:
  - **after the language build** (default): this build starts when 6.V is accepted. The language build's 6.C1 has made `RunActivity` a message, 6.C2 command errors messages, 6.C3b the run engine's sentences codes, 6.C4 `Status.limits`, 6.U4 the run views keys; M6.5 and MD.8 have landed after 6.C3b (I§0.6.5). Nothing of theirs runs beside this build.
  - **before the language build**: this build runs between the document-projects build and the language build's 6.0, and lands whole before 6.0. M6.5 and MD.8 then come after it, inside the language build where I§0.6.5 places them. The language build's §0.6.5 gains the line "the workflow build lands before 6.0".
- **Overlaps with the document-projects build's MD.8** (below its cut line: `worktree.rs`, `runs.rs`, `pipeline.rs`, `prompt.rs`, `lib.rs`, `main.rs`): MD.8 never runs beside this build. With the default order it has landed before; with "before", it lands after this build, inside the language build after 6.C3b.
- **Overlaps with the language build.** M6.5 (step 6, `pipeline.rs`, `runs.rs`, `evidence.rs`) and the 6.C milestones touch this build's files: 6.C1 (`lib.rs` events, `RunActivity`), 6.C2 (`lib.rs`, `taskctl.rs`, `bin/ade-headless.rs` command errors), 6.C3a (`worktree.rs`), 6.C3b (`pipeline.rs`, `runs.rs`, `tests/e2e-pipeline.ps1`), 6.C4 (`roles.rs`, `Status.limits`); in the window 6.U2 (`runinfo.ts`, `state.ts`), 6.U3a (`Chrome.tsx`, `App.tsx`), 6.U3b (`Home.tsx`), 6.U4a (`Pipeline.tsx`, `Compare.tsx`), 6.U4b (`Run.tsx`), 6.U4c (`Plan.tsx`), and its glossary (I§7.5), which holds one concept 工作流 / workflow for Claude Code's feature and which WW.2 splits (B.6). Under either order the two builds never run side by side; the later one edits the files as the earlier one left them, and the tree wins for names and parameters. This build writes no literal and ships every code and key in both languages, so with the order "before" it adds nothing to extract or translate: the language build's 6.0 merges its codes into the registry as they are.
- **Two lanes, side by side in one tree**, as steps 5 and 6 ran:
  - **the core lane** builds MW.0 to MW.5 (MW.6 to MW.9 below the cut line) and edits `crates/**` (step 6's `evidence-rules.json` and `evidence.rs` and the registry's `runtimes/opencode.json` in MW.3 only), step 6's spec `docs/anti-laziness-spec.md` (its §4.9 metric line, §4.11, §5.3, §5.5 and §8 limits 19 and 22, in MW.4 only, D23), `src-tauri/**`, `tests/e2e-flow.ps1`, `tests/fake-flow.mjs`, `tests/probe-flow.mjs`, `tests/fixtures/flow/**`, `tests/adapter-framing.test.mjs` (MW.2's schema case), and the fixtures the core's tests write: `tests/fixtures/flow-mirror.json`, `tests/fixtures/app-tools.json`, `tests/fixtures/pipeline-mirror.json`;
  - **the window lane** builds WW.1, WW.2, WW.3a and WW.3 (WW.4 below the cut line) and edits `src/**`, the window's tests, `tests/ui-layout.mjs`, `tests/ui-keys.mjs`, `docs/ui/**` and, with the default order, the language build's glossary (`docs/i18n/glossary.md`, `tests/i18n/glossary.json`).
- **Order across the lanes.** A window milestone is built on the mock against this spec's contract (§2, §3, Appendices A and B) before its core milestone lands; its `src/api.ts` wrappers call the commands that core milestone registers:

  | Window milestone | Its core milestones |
  |---|---|
  | WW.1 Composer and plan sheet | MW.2 |
  | WW.2 The flow view with readers | MW.1, MW.3 |
  | WW.3a The decision, shared | none (window only, nothing visible changes) |
  | WW.3 Writers, lanes, the decision | MW.4, MW.5 |

  Until then the registration check of `tests/run-info.test.mjs` fails for exactly those names; each item in between records that as expected, and the core milestone ends with it green.
- **New files first.** MW.0 to MW.2 add new modules (`flowrules.rs`, `admit.rs`, `flow.rs`), a data file and templates, with thin hooks. The shared files are touched by one milestone at a time, with `Core` methods in `flows.rs` so that `lib.rs` gains dispatch lines, not bodies: in the core `lib.rs`, `runs.rs`, `pipeline.rs`, `prompt.rs`, `policy.rs`, `caps.rs`, `manifest.rs`, `runtimes.rs`, `worktree.rs`, `job.rs`, `checks.rs`, `plan.rs`, `taskctl.rs`, `stopgate.rs`, `evidence.rs`, `memory.rs`, `ledger.rs`, `host.rs`, `bin/ade-headless.rs`, `src-tauri/src/main.rs`; in the window `api.ts`, `state.ts`, `runinfo.ts`, `runtimes.ts`, `layout.ts`, `App.tsx`, `Pipeline.tsx`, `Run.tsx`, `Compare.tsx`, `Chrome.tsx`, `Home.tsx`, `Project.tsx`, `Plan.tsx`, `Task.tsx`, `Evidence.tsx`, `Inspector.tsx`, `Controls.tsx`, the catalogs.
- **Struct literals.** The types this build grows, and where their literals are:
  - `ToolsIn` (host.rs:961, :964†; lib.rs:2090†, :2548†, :4854†; prompt.rs's tests) gains `flow_plan` in MW.2 and `flow` in MW.3; host.rs's test counts every app tool, so both milestones list it.
  - `Manifest` and `Filesystem` (caps.rs:598-600†, lib.rs:787-793†, manifest.rs:846-852†, policy.rs:982-988†, taskctl.rs:1235†, :1267†): MW.2 adds `Manifest.flow`, `Manifest.flow_plan` and `Filesystem.only` together and edits every one of those literals; the rules that read them come later.
  - `Spec` (pipeline.rs:1952 `build_spec`), `Run` (pipeline.rs:1968 `new_run`; the tests of runs.rs and ade-headless call it), `NewRun` (pipeline.rs:5012 test `req`; runs.rs test `request`; bin/ade-headless.rs:414 `new_run`) and `Attempt` (pipeline.rs:3607): `Attempt.waited_ms` in MW.1, the rest in MW.4. Each milestone lists those files; no `Default` step is needed.
- **Files of the other lane** are never edited. The files both lanes may touch (the catalogs, `README.md`, `docs/flow-notes.md`, `messages.json`'s `pending`) are edited in place, never written whole, and read again just before each edit.
- **Machine rules.** One cargo build at a time, `-j 1`, `--offline`; one fake model per run; one browser. The two lanes' heavy steps (a cargo build or test, an e2e or probe run, a layout or keys gate run, the dev server) take one machine lock and run one at a time, as the browser lock does; a lane starts a heavy step only while available memory is above the figure P1 records in `docs/flow-notes.md`, and below it the lanes work one after the other. The e2e runs feed the admission fixed figures, so their results do not depend on what else runs: `tests/e2e-flow.ps1` passes `--admit-fake` with ample memory to every run but run 5 (which feeds its own series) and sets `admit.max_parallel` 2 in its rules override; `tests/e2e-pipeline.ps1` runs unchanged with `ADE_ADMIT_FAKE` (the same JSON, read by debug builds only) set to ample memory in the caller's environment, which `Start-Process` passes on (F41). The real figures are covered by `peak_bytes_grows_with_the_job`, P1, P4 and one informational pass of `tests/e2e-pipeline.ps1` with the built-in rules (MW.1).

---

## 1. Scope

### 1.1 Ships

| M | Lane | Content | Needs |
|---|---|---|---|
| **MW.0 Rules and measuring** | core | `flow-rules.json`, its loader and its range constants; `Job::peak_bytes`; available memory and commit left; every task's (by kind) and every check's peak written to the ledger at its end, through one new argument of `checks::run`; Appendix A's codes with their kinds and samples; P1 and P4 | step 6 accepted; §0.9's order |
| **MW.1 Admission** | core | `admit.rs` (the two rules, the lone start, owners' turns, estimates, the service, tickets held on the task until it exits); runs' stage starts and check batches admitted; a stage's `run_check` charged to its ticket; an attempt stamped when its task starts; `admission`, `admit_force`; `UiEvent::Admission`; `--admit-fake` and `ADE_ADMIT_FAKE` | MW.0 |
| **MW.2 The plan as data** | core | `flow.rs` types, reading in steps, resolution, validation, forecast; five built-in templates; proposals (`FlowProposal`); `flow_propose` with its one-object schema and the planner block; the planner task's role copy; `Manifest.flow`, `Manifest.flow_plan`, `Filesystem.only`; `flow_validate`, `flow_plan_start`, `flow_from_template`, `flow_proposals`, `flow_proposal_decide` (reject and revise); the note for a planner that handed in nothing; e2e run 1 | MW.1 |
| **WW.1 Composer and plan sheet** | window | The 工作流 tab in Home's mode bar and the flow composer; the plan sheet, opened by the user, with the graph, the node editor per stage and lane, forecast and risks, raw view; its host and status-bar item in App; the item's 「用工作流开始」 | MW.2's contract |
| **MW.3 The engine with readers** | core | The flow record and `step`; `flows.rs`; the flow worker context; locked controls and no plain gate for workers; step 6's loop rules and compaction brief in the flow's own code, a second loop signal ending the instance `Looped` (D23); `flow_inputs`, the six submit tools, the reader gate with read ranges on every reader runtime, verdicts (reports unchecked); `items`, `read`, `map` (of readers, and over a map), `judge` (of reports and lists), `decide`; the read tree; budget reservations; restart; stop, discard, close; templates saved; e2e runs 2, 5 to 7, 8a, 8b, 9, 10, 11a to 11c | MW.2 |
| **WW.2 The flow view** | window | The board, memory lane, spend bar, node cards and detail, the decide card, needs-you, the result page of a flow without a patch; workers in the sidebar and their task pane; a looped worker's end and cause on its card, in its detail and in needs-you, and its pane's carried notes and compaction divider (D23); flows counted once in Home's strip, the inspector, the title-bar count and the status bar; a run's memory wait in the run view and the sidebar; the 22 retitled ultracode texts; template save and the template list | WW.1, MW.3's contract |
| **MW.4 Writers, merge, verify, the decision** | core | Held runs (`Run.flow`, the brief, owned paths as `Filesystem.only`, the tree at the flow's base, the flow's baseline once a writer is ready, the clean room skipped before a merge or a verify); the held run's actions; `write` (a role per stage), `map` of writers, `merge`, `verify`; the flow's patch, grade, Reverify, Continue without, Accept config, Apply, Keep, Discard, Stop with held runs, item done; step 6's loop rules and compaction brief for every pipeline stage in the run engine's own code, a second loop signal ending the attempt `Looped`, after an implement attempt with a new round of the cause `loop` (D23; step 6's spec rewritten where D23 changes it); e2e runs 3, 7c, 8c to 8e, 11d | MW.3 |
| **MW.5 Best-of-N and judging changes** | core | N lanes in one group, each its own agent; ranking by core facts; the inline judge (blind, rotated, panel, Borda); Choose; losing lanes discarded; e2e run 4 | MW.4 |
| **WW.3a The decision, shared** | window | The run view's patch decision moved into one component (`PatchDecision`), nothing visible changed | WW.2 |
| **WW.3 Writers, lanes, the decision** | window | Write, best-of, merge and verify cards; the decision on a patch through `PatchDecision`, with the walkthrough and the flow's ledger; held runs in the run view, Compare and every list; lanes A to N; a looped attempt's end with its cause in the ledger, the run view and Compare, and the stage map's `loop` cause (D23) | WW.3a, MW.4's and MW.5's contracts |
| — **cut line** — | | | |
| **MW.6 Loops and chains** | core | `loop` (until rounds with no new anchored findings, or checks pass); `write.from` (a writer starts at another's head, through `Spec.at`); a fixer writer at a failed verify | MW.5 |
| **MW.7 Rerun with an edited plan** | core | Replay keys by content; a new flow from an edited plan reuses unchanged instances; the resume preview's data | MW.6 |
| **MW.8 Pipelines and best-of-2 as templates** | core | The composer's 流水线 and 二选一 through the flow engine; `tests/e2e-pipeline.ps1` through that path | MW.7; 6.C3b, M6.5, MD.8 landed |
| **MW.9 Shedding** | core | Under the low-memory signal, pause the youngest reader at its next turn end and resume it when memory returns | MW.5 |
| **WW.4 Compare N, resume preview, templates in settings** | window | N-lane compare, the resume preview, the templates list in the project's settings | WW.3, MW.7 |

**The cut line.** Everything above it ships, and every requirement of the owner is met there: runtime-neutral workflows planned by any runtime and approved as data (MW.2, WW.1), every worker a first-class task with step 6's gate (its loop rules and compaction brief included, D23), budget, audit and policy (MW.3, MW.4), concurrency that follows free memory and never stops at zero (MW.0, MW.1), merging and best-of-N on the run engine (MW.4, MW.5), ultracode kept and named in every text (WW.2), nothing hard-coded (MW.0), both languages, the window's bar (WW.1 to WW.3).

**The estimate.** Core: MW.0 5, MW.1 8, MW.2 10, MW.3 18, MW.4 19, MW.5 6: about 66 builder-hours. Window: WW.1 9, WW.2 12.5, WW.3a 3, WW.3 8.5: about 33. Gatekeeping half an hour per milestone (5) and the final baseline with its fixes (about 5). About 109 agent-hours above the cut line, about 31 below it (MW.6 8, MW.7 6, MW.8 8, MW.9 4, WW.4 5); the first version said 74, before the review added the files and behaviours R.1 lists, and the gatekeeper's D23 added 6 (MW.3 2, MW.4 3, WW.2 and WW.3 half an hour each, R.2). Wall-clock on this machine: the core lane is the critical path (about 74 hours with its gatekeeping and the final baseline: one cargo build at a time, `-j 1`, ade-core's tests alone 16 to 35 minutes per full run, the e2e runs three runtimes one at a time), and the machine lock (§0.9) makes the window lane's heavy steps wait for the core's, so about 80 to 100 hours from the start to the accepted final baseline, by the method DP§1.1 used (about 67 builder-hours gave it 60 to 80).

**If time runs short** (the owner decides; nothing moves without that), these slip first, in this order, each to just below the cut line with the loss named: (1) user-saved templates (the five built-in ones stay); (2) judge panels (one judge per judge node); (3) `decide` nodes (a list is trimmed on the plan sheet when it is static; a discovered list runs whole up to `max_items`); (4) the typical spend in the forecast (caps only); (5) `best_of` above two lanes, and lanes with agents of their own (every lane the body's agent); (6) readers on OpenCode (`reader_grade: stage`). The admission with its lone start, the reader gate, step 6's loop rules for workers and stages (D23), typed outputs, held writers with owned paths at the flow's base, merge with verify, the resolved and sha-bound approval and restart do not slip.

### 1.2 Deferred (decided)

- **`loop` nodes (a body repeated until it goes quiet; not D23's loop rules), chained writers, an agent that fixes a failed verify** (MW.6). Until then no writer builds on another's change (`flow.plan.chain`); a failed verify can be run again on the same head (`Reverify`), and otherwise the user keeps, discards, or starts a new flow from the result.
- **Rerun with an edited plan, reuse by content, the resume preview** (MW.7). Until then Resume reruns interrupted and failed instances only; an edited plan is a new flow.
- **Pipelines and best-of-2 on the flow engine** (MW.8, Q9).
- **Shedding** running workers under memory pressure (MW.9). Until then the admission only stops admitting, and the memory lane turns amber.
- **N-lane compare** (WW.4). Until then a best_of's detail lists every lane with its facts, and any two open side by side in the existing Compare.
- **Agent resolvers for merge conflicts**: none can happen under D8; a failing `apply --check` stops the merge with its files (§4.8).
- **Citations in reports**: a report stays unchecked (D6); sections that cite read lines or input items, with a gate of their own, are a later step.
- **Reader evidence in step 6's metrics**: reader units are kept out of the per-runtime and per-model metrics (D6) until a metric is designed for them.
- **A phone companion, bots, schedules**: Orca has them [M:field §1.1]; out of scope. The window asks Windows for attention when a flow needs the user (§5.6).
- **A script runtime** for plans (JavaScript or Python), and workflows that start workflows: never in this design (D1, D19).

### 1.3 Coverage

| Requirement | Mechanism | Section | Milestone | Tests |
|---|---|---|---|---|
| Runtime-neutral workflows | Workers as tasks on any runtime that meets the node's grade, with read ranges and the asks-every-call fact as data; planner through an app tool | §4.2, §4.6, §4.9, §4.17 | MW.2, MW.3 | e2e 1 and 2 on Claude Code, pi and the ACP leg (OpenCode's entry) |
| Built on the pipeline and run engine | Writers are held runs at the flow's base; merge, verify and apply reuse the engine | §4.7, §4.8, §4.13 | MW.4, MW.5 | e2e 3, 4; `e2e-pipeline.ps1` unchanged |
| Every worker a first-class task with step 6's gate, budget, audit, policy | A flow context into every task's start path (`create_flow_task`); locked controls; the reader gate; step 6's loop rules and compaction brief in the flow's and the run engine's own code, a second signal ending a worker and a stage's attempt `Looped` (D23); caps reserved; audit lines; policy rules | §4.6, §4.7, §4.9, §4.10, §3.6 | MW.3, MW.4 | `worker_never_wider_than_role`, `worker_controls_locked`, `worker_no_plain_gate`, `reader_gate_*`, `worker_loop_note_then_end`, `worker_compaction_brief`, `stage_loop_ends_attempt`; e2e 2, 8, 9, 11 |
| The plan as data a planner proposes and the user approves | `FlowPlan`, resolution, validation, forecast, proposals, the plan sheet, sha binding | §2.2, §4.2 to §4.4, §5.3 | MW.2, WW.1 | `validate_cases`, `resolve_cases`, `flow_planner_tools`; e2e 1 |
| Concurrency that follows free memory | Measured peaks, the two rules, the lone start, owners' turns, every core-started unit | §2.6, §4.5 | MW.0, MW.1 | `admit_decide_cases`; e2e 5 |
| Ultracode stays Claude Code's native path | Workers start with it off; every text names Claude Code's | §4.16, B.6 | MW.3, WW.2 | e2e 9; `ultracode_texts_name_claude_code` |
| Nothing hard-coded | `flow-rules.json` with named range constants and an override | §2.1, §2.10 | MW.0 | `rules_load_and_overlay` |
| zh-CN and en | Codes and keys in both catalogs | §3.7, Appendices | all | the catalog tests |
| The look bar | Plan sheet, board, memory lane, walkthrough; workflows counted once in every list | §5 | WW.1 to WW.3 | the layout gate with MUST_SEE for every view, `ui-keys`, screenshots 50 to 57 |
| No conflict with the other builds | Order, lanes, new files first, the machine lock | §0.9 | all | — |

---

## 2. Data model

### 2.1 `crates/ade-core/flow-rules.json` (new; data)

Compiled in with `include_bytes!`. The data folder's `flow-rules.json` is merged over it as step 6's rules are (evidence.rs's merge): objects key by key at every depth, anything else replaced, so an override `{"admit": {"cold_task_mb": {"opencode": 1200}}}` changes OpenCode's figure and keeps every other. An invalid override gives the built-in rules plus a reason, audited (`flow_rules_unreadable`) and shown (`flow.rules.fallback`, with `flow.rules.syntax`, `flow.rules.type`, `flow.rules.unknown` or `flow.rules.range` as the reason). Unknown keys are refused. JSON has no comments: the fields are documented here. The numbers are initial values; P1 and P4 set the memory figures.

```jsonc
{
  "version": 1,
  "source": "Secure ADE built-in workflow rules, 2026-12-26",
  "plan": {
    "nodes_max": 24, "id_chars": 32, "name_chars": 100, "goal_chars": 4000, "prompt_chars": 4000,
    "items_max": 50,               // a static list, and a map's max_items
    "lanes_max": 4, "judges_max": 3, "rubric_max": 12, "criterion_chars": 300,
    "owns_max": 20, "path_bytes": 120,
    "budget_usd_max": 50.0, "budget_usd_default": 5.0,
    "concurrency_max": 8,          // the most a plan's own concurrency may say
    "flows_open_max": 2,           // workflows at work at once (runs keep MAX_OPEN_RUNS)
    "flows_kept": 200,             // closed workflows kept; older ones pruned first
    "proposals_per_task": 3, "propose_calls_per_task": 20, "proposals_kept": 20,
    "templates_max": 50, "template_name_chars": 40,
    "large_agents": 25,            // a risk past this many agents at most
    "slice_items": 3               // the plan sheet's "try N items first"
  },
  // Per agent kind: [min, default, max] of a unit's caps. A plan's value outside its range is refused.
  // A writer's stages keep the run engine's own turn and minute caps and their role's effort (F1, F3).
  "caps": {
    "read":  { "max_usd": [0.05, 0.6, 5.0], "max_turns": [5, 30, 100], "max_minutes": [2, 20, 120] },
    "judge": { "max_usd": [0.05, 0.4, 3.0], "max_turns": [5, 20, 60],  "max_minutes": [2, 15, 60] },
    "write": { "max_usd": [0.1, 2.0, 10.0], "max_rounds": [1, 2, 3] }
  },
  "outputs": {
    "list":       { "items_max": 50, "key_chars": 40, "title_chars": 120, "detail_chars": 1000, "paths_max": 20 },
    "findings":   { "items_max": 40, "key_chars": 40, "title_chars": 160, "detail_chars": 1500 },
    "report":     { "summary_chars": 2000, "sections_max": 12, "section_chars": 6000 },
    "refutation": { "reason_chars": 1500 },
    "ranking":    { "reason_chars": 1500 },
    "criteria":   { "reason_chars": 600 },
    "open_max": 8, "open_item_chars": 300, "blocked_chars": 600
  },
  "workers": {
    "reader_grade": "task",        // task: the plain rule for a read-only, shell-off task; stage: STAGE_LEVELS (F5)
    "submits_max": 10, "inputs_chars": 24000, "page_chars": 30000,
    "host_retries": 1              // automatic retries of a worker whose host failed before it handed in; 0: none
  },
  "judge": { "other_vendor": "prefer" },   // prefer or require
  "admit": {
    "reserve_mb": 200,             // physical memory kept free on top of what is in use (P4)
    "commit_reserve_mb": 500,      // commit kept free (P4)
    "alone": "start",              // start or ask: the head of the queue when no admitted unit runs (Q11)
    "max_parallel": 0,             // 0: memory decides alone
    "max_parallel_per_runtime": {},// runtime id to a count; a runtime not named: memory decides (P3)
    "poll_ms": 2000, "samples": 10, "percentile": 90,
    "cold_task_mb": { "claude-code": 700, "pi": 400, "opencode": 800, "*": 900 },
    "cold_check_mb": 1500
  },
  "forecast": { "min_samples": 3, "history": 200 }
}
```

### 2.2 The plan (`FlowPlan`)

A plan is JSON; the window and the planner write the same shape, and the planner's tool declares it with one JSON type per value (F14). Ids are `[a-z0-9_-]{1,plan.id_chars}`. Every text a model reads (`goal`, `prompt`, items, rubric) is English model text by convention, except `goal`, which is the user's words and is quoted to every agent. A built-in template's `{goal}` blanks are filled from the composer, its name from the goal's first line. Example (the built-in `migrate` template, filled; what it leaves out is resolved, §4.3):

```jsonc
{
  "version": 1, "name": "Move logging to the new API", "goal": "<the user's words>", "budget_usd": 6.0,
  "nodes": [
    { "id": "find", "kind": "read", "agent": { "role": "researcher", "prompt": "List every module that still calls the old logger. One item per module; paths are the module's folder as dir/**." }, "output": "list" },
    { "id": "pick", "kind": "decide", "on": "find" },
    { "id": "move", "kind": "map", "over": "pick", "max_items": 8,
      "body": { "kind": "write", "agent": { "role": "implementer", "prompt": "Move this module to the new logging API. Change nothing else.", "max_usd": 0.8 },
                "stages": [ { "kind": "implement" } ] } },
    { "id": "join", "kind": "merge", "inputs": ["move"] },
    { "id": "check", "kind": "verify", "on": "join" }
  ]
}
```

The plan is read in three steps: the JSON value; a check of each node's keys against its kind's field table (`flow.plan.unknown_key`), its kind (`flow.plan.kind`) and the plan's version (`flow.plan.version`); then the typed parse, whose errors name the JSON path of the value (`flow.plan.type`). serde's `deny_unknown_fields` cannot be combined with the flattened `kind`, and the same field table builds `flow_propose`'s schema (§3.2). Claude Code's adapter refuses a value of the wrong type and drops undeclared keys before the core sees them (F14), so `flow.plan.unknown_key` judges what reaches the core whole: plans from the window, templates, and runtimes that pass keys on unchanged.

```rust
// flow.rs (pure).
pub struct FlowPlan { pub version: u32, pub name: String, pub goal: String, pub budget_usd: f64,
                      #[serde(default)] pub concurrency: Option<u32> /* the user's own cap, 1 to plan.concurrency_max */,
                      #[serde(default = "crate::manifest::default_hosts")] pub allow_hosts: Vec<String> /* writers' setup, implement and test */,
                      pub nodes: Vec<Node> }
pub struct Node { pub id: String, #[serde(flatten)] pub kind: NodeKind,
                  #[serde(default)] pub on_fail: OnFail /* read, judge, write and a map's body only */ }
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NodeKind {
    Items { items: Vec<ListItem> },
    Read { agent: Agent, output: OutputKind /* list, findings, report, refutation */, #[serde(default)] inputs: Vec<String>,
           #[serde(default)] tree: Option<String> /* None: the read tree; a write, best_of or merge node: its head */ },
    Judge { agent: Agent, candidates: Vec<String> /* at most 26 */, #[serde(default)] judges: Option<u8>, #[serde(default)] rubric: Vec<Criterion> },
    Write { agent: Agent /* its implement stage; no effort, max_turns, max_minutes or web */, #[serde(default)] inputs: Vec<String>,
            #[serde(default)] stages: Vec<WriterStage> /* default [implement] */,
            #[serde(default)] owns: Vec<String> /* empty: the whole tree, for a writer alone (§4.3); never named in a map's body */,
            #[serde(default)] checks: Option<Vec<CheckPick>> /* None: the project's (§4.3) */, #[serde(default)] max_rounds: Option<u8> },
    Map { over: String, max_items: u32, body: Box<NodeKind> /* Read or Write */ },
    BestOf { lanes: Vec<LaneAgent> /* 2 to lanes_max */, body: Box<NodeKind> /* Write */, #[serde(default)] judge: Option<JudgeSpec> },
    Merge { inputs: Vec<String> },
    Verify { on: String, #[serde(default)] checks: Option<Vec<CheckPick>> },
    Decide { on: String },
}
pub struct Agent { pub role: String, pub prompt: String, #[serde(default)] pub runtime: Option<String>,
                   #[serde(default)] pub provider: Option<String>, #[serde(default)] pub model: Option<String>,
                   #[serde(default)] pub effort: Option<Effort>, #[serde(default)] pub web: bool,
                   #[serde(default)] pub max_usd: Option<f64>, #[serde(default)] pub max_turns: Option<u32>, #[serde(default)] pub max_minutes: Option<u32> }
pub struct WriterStage { pub kind: StageKind, #[serde(default)] pub role: Option<String>, #[serde(default)] pub runtime: Option<String>,
                         #[serde(default)] pub provider: Option<String>, #[serde(default)] pub model: Option<String> }
pub struct LaneAgent { #[serde(default)] pub runtime: Option<String>, #[serde(default)] pub provider: Option<String>,
                       #[serde(default)] pub model: Option<String> }
pub struct CheckPick { pub id: String, #[serde(default = "yes")] pub must_pass: bool /* false: a guard that must not get worse than at the base */ }
pub struct ListItem { pub key: String, pub title: String, #[serde(default)] pub detail: String, #[serde(default)] pub paths: Vec<String> }
pub struct Criterion { pub key: String, pub text: String }
pub struct JudgeSpec { pub agent: Agent, #[serde(default)] pub judges: Option<u8>, #[serde(default)] pub rubric: Vec<Criterion> }
pub enum OnFail { #[default] Ask, Skip }
```

`stages` of a writer: implement first, then test, then review, each at most once (`flow.plan.stages`); never plan, because the node's prompt and brief stand for the plan (§4.7). The implement stage takes the node's `agent` and names no role or agent of its own; test and review take theirs, or `StageKind::default_role()` (tester, reviewer) and a runtime, provider and model chosen as a pipeline stage's are (review from another vendor first, test on the fast model). A writer's `agent` gives its run's goal (`prompt`), budget (`max_usd`), runtime, provider and model; its stages keep the run engine's turn and minute caps and their role's default effort (F1, F3), and the run engine refuses web outside a plan stage and on unattended runs, so `effort`, `max_turns`, `max_minutes` and `web` on a writer are refused (`flow.plan.writer_field`). Caps left out take the kind's default (§2.1); every field left out is resolved at validation (D22, §4.3), with the node as a source level (`runtimes::Source::Node`, §2.7).

### 2.3 Node kinds

| Kind | Runs | Takes | Hands on | Grade (who may run it) |
|---|---|---|---|---|
| `items` | nothing (the plan's own list, which the user approved) | `items` | `list` | — |
| `read` | one reader | `inputs` (any outputs), `tree` | `list`, `findings`, `report` or `refutation` (`output`) | `workers.reader_grade`; a `findings` or `refutation` reader also needs a runtime whose tool map records read lines (F31) |
| `judge` | `judges` readers (1 to `judges_max`), blind | `candidates`: two to 26 nodes of one output kind among `list`, `findings`, `report` (ranking), or one node that hands on a `patch` (with a `rubric`: criteria) | `ranking` or `criteria`, aggregated by the core | reader grade |
| `write` | one held pipeline run | `inputs` (rendered into its brief, §4.7), `stages` (each with its role), `owns`, `checks` | `patch` and the run's grade | stage grade for every stage (F5): Claude Code, pi |
| `map` | its `body` once per item | `over`: an `items`; a `read` of `list` or `findings`; a `map` whose body is such a `read` (its items flattened, §4.8); or a `decide` on one of these | the per-item results as one output, of its body's kind (§4.8) | the body's |
| `best_of` | one held run of its `body` per lane (2 to `lanes_max`, each lane its own agent) in one group, and its `judge` when lanes tie | as `write`, and `lanes` | the chosen lane's `patch` | stage grade; its judge: reader grade |
| `merge` | the core | `inputs`: `write`, `map` of writes, or `best_of` nodes | `patch` (base..merge head) | — |
| `verify` | the core | `on`: a `write`, `best_of` or `merge` node; `checks` | `checks` | — |
| `decide` | the user | `on`: an `items` or a `read` of `list` (items may be unticked), or any other node (continue or stop) | what `on` handed on, trimmed | — |

A map's output kind is its body's (for `flow.plan.input_kind`), and it counts for `over` only: `judge.candidates` refuses a map, and a `read` takes a map's results as one input. A map over a map runs after that map; it is not nesting (D19). A **refuter** is a `map` over a findings output (a `read` of findings, or a map of such reads) with a `read` body whose output is `refutation`; the item is one finding. A **synthesizer** of words is a `read` whose `inputs` name several nodes (a map's results among them) and whose output is a `report`; the synthesizer of changes is the core's `merge`. The built-in templates `audit` and `research` use both.

### 2.4 Outputs

The core builds each submit tool's schema (prompt.rs `Schema`) from `outputs` in §2.1, and parses submissions with typed code (`flow::parse_output`). Every agent output also carries `open` (at most `outputs.open_max` items, step 6's declared open items) and `blocked` (a sentence, when the work could not be done).

| Kind | Fields | Checked by the core at submit |
|---|---|---|
| `list` | `items: [{key, title, detail, paths}]` | keys unique, shapes and lengths; every path matches a file or folder in the worker's tree (`paths` gate): a folder is stored as `dir/**`, and a path that matches nothing or holds another wildcard is dropped |
| `findings` | `items: [{key, title, severity: high\|medium\|low, path, line, detail}]` | keys unique, shapes and lengths; every `path:line` exists in the worker's tree (`anchors` gate) and was read by the worker (`unread` gate) |
| `report` | `summary`, `sections: [{title, text}]` | lengths; nothing else in it is anything the core can check, so short of an amber or red cause its verdict is `unchecked` (§4.9) |
| `refutation` | `outcome: confirmed\|refuted\|unverified`, `reason`, `path?`, `line?` | `refuted` and `confirmed` need an anchor: one that does not resolve is refused once (`anchors`) and then stored as `unverified`; one the worker did not read is refused until it is read (`unread`) or `submits_max` is reached; with no anchor the outcome is stored as `unverified`; the gate facts say which |
| `ranking` | `order: [letter]` (every candidate once), `reason` | every candidate read in full (`candidates` gate) |
| `criteria` | `results: [{key, pass, reason}]` (every rubric key once) | every candidate read in full |
| `patch` (core) | `PatchInfo` (`sha256, base, head, files, flags, hits, too_large`) plus an optional `run` | built by the core |
| `checks` (core) | the verify's `CheckOut` records, against the flow's baseline (`pipeline::compare_checks`) | run by the core |

Stored as `<data>/flows/<id>/out-<node>-<inst>.json` with its sha256 in the instance record; written before the event that records it.

### 2.5 The flow record (`<data>/flows/<id>/flow.json`) and the proposal

```rust
pub struct Flow {
    pub id: String /* "f-" + 6 hex */, pub project: String, #[serde(default)] pub item: Option<String>,
    pub plan: FlowPlan /* resolved (D22) */, pub plan_sha256: String, pub proposal: String, pub template: Option<String>,
    pub base: String /* the project's HEAD at start; "" without git */, pub git: bool,
    #[serde(default)] pub baseline: Vec<CheckOut> /* every check a writer or verify names, at base, taken once one of them is ready */,
    #[serde(default)] pub dropped_checks: Vec<String> /* ContinueWithout */,
    pub state: FlowState, pub epoch: u32, pub nodes: Vec<NodeRun> /* one per plan node, plan order */,
    pub spent_usd: f64, pub reserved_usd: f64, pub extra_usd: f64,
    #[serde(default)] pub tainted: bool /* the proposal or a worker read the web */,
    #[serde(default)] pub patch: Option<PatchInfo> /* the final patch, from a merge */, #[serde(default)] pub final_run: Option<String>,
    #[serde(default)] pub grade: Option<(Grade, Vec<FlowIssue>)>, #[serde(default)] pub outcome: Option<FlowOutcome>,
    #[serde(default)] pub cleanup_pending: bool, pub created_ms: u64, pub updated_ms: u64,
}
pub struct NodeRun { pub id: String, pub insts: Vec<Inst>, #[serde(default)] pub cut: Vec<String> /* item keys beyond max_items or unticked */,
                     #[serde(default)] pub out: Option<OutRef> /* a map's, judge's, best_of's, merge's or verify's own output */ }
pub struct Inst { pub n: u32, #[serde(default)] pub item: Option<String>, #[serde(default)] pub lane: Option<u8>, #[serde(default)] pub judge: Option<u8>,
                  pub state: InstState, pub attempts: Vec<WorkAttempt>, #[serde(default)] pub run: Option<String>,
                  #[serde(default)] pub out: Option<OutRef>, #[serde(default)] pub verdict: Option<Verdict>,
                  #[serde(default)] pub letters: Vec<(char, u32)> /* a judge's order: letter to candidate */ }
pub enum InstState { Pending, Ready, Starting { task: String }, Running { task: String }, Core { since_ms: u64 } /* a merge or verify at work */,
                     Done, Blocked { why: Block }, Skipped, Cancelled }
pub enum Block { Failed { end: WorkEnd }, Decide, Choose, Overlap { with: Vec<String> /* a node, or node/key */ }, Owns { why: Msg }, Run { run: String } }
pub struct WorkAttempt { pub n: u32, pub task_id: String, pub role: String, pub runtime: String, pub runtime_version: Option<String>,
                         pub provider: String, pub model: String, pub effort: Option<Effort>, pub cap_usd: f64, pub cost_usd: f64, pub estimated: bool,
                         pub end: Option<WorkEnd>, pub inputs_sha256: Option<String>, pub pushes: u32, pub submits: u32,
                         pub gate: Option<GateFacts>, pub peak_mb: Option<u32>, pub forced: bool, pub alone: bool, pub used_web: bool,
                         pub audit_head: Option<u64>, pub queued_ms: u64, pub started_ms: Option<u64> /* at WorkerStarted */, pub ended_ms: Option<u64> }
pub enum WorkEnd { Submitted, NoSubmission, HostFailed, Limit, Quota { resets_at: Option<u64> }, SignIn, Timeout, Stopped, Interrupted, StartFailed { why: Msg },
                   Looped { signal: evidence::LoopSignal } /* stopped at the second loop signal (D23): the rule, the count, the tool or path */ }
pub struct GateFacts { pub anchors: u32, pub unresolved: u32, pub unread: u32, pub paths_unmatched: u32, pub candidates_unread: u32,
                       pub open: u32, pub blocked: bool, pub refused: Vec<String> /* gates that refused a submit once */ }
pub struct OutRef { pub kind: OutKind /* the six, Patch, Checks */, pub sha256: String, pub items: u32 }
pub enum Verdict { Green, Amber, Red, Unchecked /* a report: handed in, nothing in it the core can check */ }
pub enum FlowState { Preparing, Running, NeedsYou { why: FlowWhy }, AwaitingDecision, Done, Applying, Closing, Closed }
pub enum FlowWhy { Budget { left_usd: f64, need_usd: f64 }, Memory /* only units the memory rule holds could move */, Interrupted,
                   Blocked /* instances blocked, nothing else can move */, SetupFailed { detail: String },
                   BaselineUnknown { checks: Vec<BaselineGap> }, VerifyFailed { node: String, detail: String },
                   MergeFailed { node: String, files: Vec<String> }, ApplyConflict { files: Vec<String> },
                   ApplyFailed { detail: String, damaged: Vec<String> }, KeepFailed { detail: String } }
pub enum FlowOutcome { Applied, KeptBranch, Discarded, Done, Stopped }
pub enum FlowIssue { VerifyFailed { node: String }, VerifySetupFailed { node: String }, RunRed { node: String },
                     WorkerAmber { node: String, n: u32 }, WorkerRed { node: String, n: u32 }, ItemsNotDone { node: String, n: u32 },
                     JudgeSplit { node: String }, SameVendor { node: String }, Unverified { node: String, n: u32 },
                     OutsideOwns { node: String, n: u32 }, OverCap { node: String, n: u32 }, ChecksDropped { ids: Vec<String> },
                     Skipped { node: String } }
pub enum FlowAction { Stop, Resume, Discard, Close, AddBudget { usd: f64 },
                      Retry { node: String, n: u32, max_usd: Option<f64>, max_turns: Option<u32>, max_minutes: Option<u32> },
                      Skip { node: String, n: u32 }, StopInst { node: String, n: u32 },
                      Decide { node: String, keep: Option<Vec<String>>, go: bool }, Choose { node: String, lane: u8 },
                      ExtendRun { run: String, usd: f64 }, ContinueWithout { checks: Vec<String> }, Reverify { node: String },
                      AcceptConfig { fp: String }, Apply { patch_sha256: String, force: bool, confirm_taint: bool, ack: Vec<String> }, Keep }

pub struct FlowProposal { pub id: String /* "fp-" + 6 hex */, pub project: String, #[serde(default)] pub item: Option<String>,
                          pub plan: FlowPlan /* as proposed */, pub summary: String, pub source: ProposalSource,
                          pub goal: String, pub budget_usd: f64, pub base: String, pub tainted: bool,
                          pub risks: Vec<Msg>, pub state: ProposalState, pub created_ms: u64, #[serde(default)] pub decided_ms: Option<u64> }
pub enum ProposalSource { Planner { task: String, planner: AgentPick }, Template { slug: String } }
pub enum ProposalState { Pending, Approved { flow: String }, Rejected, Superseded { by: String } }
pub struct AgentPick { pub runtime: String, #[serde(default)] pub provider: Option<String>, #[serde(default)] pub model: Option<String>,
                       #[serde(default)] pub effort: Option<Effort> }
```

A newer proposal from the same planner task supersedes its older pending one; at most `plan.proposals_kept` are kept per project, the oldest decided first.

The pure machine is `flow::step(&Flow, Event, now) -> Result<(Flow, Vec<Effect>), Rejected>`, modelled on `pipeline::step` (pipeline.rs:4717): state before effects, task ids assigned before a task exists, an epoch bumped by every user action, `Restarted` and every result that replaces a tree, and events of a task that is not the live one ignored. Events: `Prepared`, `BaselineTaken`, `WorkerStarted`, `WorkerStartFailed`, `WorkerSubmitted`, `WorkerTurnEnded {reason}`, `WorkerLooped {signal}` (the second loop signal, D23; nothing once the worker handed in or its attempt has an end, such as a `StopInst`'s, while its task stops), `WorkerTimeout`, `WorkerExited`, `RunChanged {node, n, run: RunFacts}`, `Merged`, `Verified`, `VerifyFailed`, `ConfigAccepted`, `Applied`, `Kept`, `KeepFailed`, `CleanedUp`, `Restarted`, `User(FlowAction)`. Effects: `Prepare`, `TakeBaseline`, `StartWorker`, `StopWorker` (after `WorkerLooped`, the core's stop naming the loop, §3.6), `Nudge`, `Watchdog` (emitted on `WorkerStarted`, never beside `StartWorker`, so time spent waiting for memory never counts against `max_minutes`), `StartRun`, `RunDecide {run, action}`, `Merge`, `Verify`, `Apply`, `RecoverApply`, `KeepBranch`, `Cleanup`, `MarkItemDone`.

The flow's state is computed from its instances after each event, in this order: `Applying`, `Closing` and `Closed` as recorded; else `AwaitingDecision` when the terminal patch exists (§4.13) and no instance is starting, running or at the core's work; else `Running` when an instance is running or at the core's work, starting and not held by the memory rule (a lone unit under `alone: ask`, or a unit short of commit with nothing else running), or ready and able to reserve; else `NeedsYou(Blocked)` when an instance is blocked; else `NeedsYou(Budget)` (what is left, and what the next instance needs) when a ready instance cannot reserve; else `NeedsYou(Memory)` when the only units that could move are held by the memory rule; else `Done`, when every terminal node is done or skipped and none hands on a patch (a flow whose terminal producers were all skipped ends `Done` with their `Skipped` issues). The window shows a running flow whose every live instance waits in the admission as 「等内存」 (§5.4).

### 2.6 Admission (`crates/ade-core/src/admit.rs`, new)

```rust
pub enum UnitKind { Worker { flow: String, node: String, n: u32 }, Stage { run: String, attempt: u32 }, Checks { owner: String, purpose: String } }
pub struct Unit { pub id: u64, pub kind: UnitKind, pub owner: String /* a flow (its workers and held runs), or a standalone run */,
                  pub key: String /* "task:<runtime>:worker", "task:<runtime>:stage" or "check:<project>/<check>" */, pub est_mb: u32,
                  pub queued_ms: u64, pub forced: bool, pub alone: bool }
pub struct AdmissionView { pub avail_mb: u32, pub commit_mb: u32, pub reserve_mb: u32, pub commit_reserve_mb: u32,
                           pub running: Vec<(Unit, u32 /* peak so far */)>,
                           pub waiting: Vec<(Unit, Msg /* admit.waiting, admit.alone, admit.commit, admit.count or admit.runtime_count */)> }
/// Pure: which waiting units start now, in turn order, each with whether it starts alone.
pub fn decide(v: &AdmissionView, rules: &AdmitRules) -> Vec<(u64, bool)>;
/// I/O: blocks until admitted or `cancelled()` holds (polled every `poll_ms`); the ticket's drop releases the unit.
pub fn wait(&self, kind: UnitKind, owner: &str, key: String, cancelled: &dyn Fn() -> bool) -> Option<Ticket>;
impl Ticket { pub fn attach(&self, job: Arc<Job>); }   // a Job of the unit, read for its peak so far: a task's, and its run_check's
```

**The rule** (D10). With `growth` the sum over running units of `max(0, est_mb - peak_so_far)` (a unit's peak so far is the sum of its attached Jobs' peaks), a waiting unit starts when:
- **physical**: `avail_mb - reserve_mb - growth ≥ est_mb`. When no admitted unit runs, the unit whose turn it is skips this rule under `admit.alone: start`: it starts alone (`alone` is recorded, audited with `admit_grant`, and noted on the memory lane with `admit.alone_started`); under `ask` it waits with `admit.alone` until `admit_force`. A unit beside running ones that misses it waits with `admit.waiting`;
- **commit**: `commit_mb - commit_reserve_mb - growth ≥ est_mb`, always: a unit short of commit waits with `admit.commit`, alone or not, until commit frees or the user forces it;
- **counts**: fewer than `max_parallel` run, when that is above 0 (`admit.count`), and fewer than `max_parallel_per_runtime[runtime]` of its runtime, when that is set (`admit.runtime_count`).

**Order.** Owners take turns: each owner's units wait in their own order, the queue serves owners round-robin, one unit per turn, and the unit whose turn it is, if it does not fit, stops the ones behind it (no overtaking: a large unit is never starved). A run's next stage or batch therefore waits at most one round of owners, not the whole queue. `admit_force` starts a waiting unit at once (`forced`, audited `admit_forced`).

**Estimates.** The `admit.percentile` of the last `admit.samples` peaks of the unit's key in the ledger, else `cold_task_mb[runtime]`, else `cold_task_mb["*"]`, or `cold_check_mb`; a batch of checks takes the largest of its checks' estimates; a stage or worker whose manifest names checks adds the largest of those checks' estimates, because its `run_check` runs inside its unit (§2.7 lib.rs). A stage's runtime is resolved before it waits, so its key names a real runtime. Plain tasks' peaks go to the ledger under `task:<runtime>:plain`, for display only; no estimate reads them.

**Readings.** `GlobalMemoryStatusEx()`: `ullAvailPhys` (available) and `ullAvailPageFile` (commit left), both read at every decision and every `poll_ms`. A ticket lives on its task (`Task.ticket`) from the start until `on_host_exit` has read the task's peak; a check batch's ticket lives for the batch.

### 2.7 Changes to existing types and call sites

| File | Change |
|---|---|
| `job.rs` | `Job::peak_bytes() -> u64`: `QueryInformationJobObject(JobObjectExtendedLimitInformation)`'s `PeakJobMemoryUsed` |
| `checks.rs` | `checks::run` gains one argument, `acct: &admit::Acct` (the peaks ledger, the check's key, an optional ticket): the check's Job is attached to the ticket when there is one, and at the check's end its peak goes to the ledger under `check:<project>/<check>` (MW.0 adds the argument with no ticket at all three callers; MW.1 passes the tickets) |
| `lib.rs`† | `Task.flow: Option<FlowCtx>` beside `Task.stage`; `FlowCtx {flow, node, n, attempt, task_id, tree, output: OutputKind, unattended: true, tainted_in, private_in, runtime, runtime_source, evidence, block, inputs, inputs_count, letters}`; `Task::plain()` (neither stage nor flow), used by every branch that means "a plain task"; `Task.ticket: Mutex<Option<admit::Ticket>>`, filled with the task's Job attached right after a stage or worker starts and dropped in `on_host_exit` after its peaks are read; `Task.job` becomes `Option<Arc<Job>>`; `create_task_inner` keeps its signature and its five callers; it and a new `create_flow_task(req, &FlowCtx)` share one body that takes `WorkCtx` (`Stage(&StageCtx)` or `Flow(&FlowCtx)`); `build_manifest`'s branch for a flow context (read-only, shell off, no checks, web as the node and role allow, the tree as the worktree, `Manifest.flow`) and, in its stage branch, `StageCtx.only` copied into `filesystem.only`; for purpose `flow_plan`, the task's copy of its role has `propose_plan` and `propose_memory` off and its prompt replaced by the planner block, so the plan block, the offered tools, `Task.can_plan`, the init's tools and the document-mode planner paragraph all follow (D16); the `init` of a flow worker: `background: false`, the first message's `{tool:…}` names rendered, no plan, memory or report tools (the lines built from the start context take the flow context too, F24); `Rpc::FlowPropose`, `Rpc::FlowInputs`, `Rpc::FlowSubmit(OutputKind)` and their dispatch; the branches that take `t.stage.is_some()` for stage behaviour (tainted marking, the read record, settle routing, the background refusals, `on_host_exit`) also take a flow context and route to `flows.rs`; a worker's quota and sign-in turn ends go to `flows.rs` as `WorkerTurnEnded {reason}` (with the reset time); the asked-read rule: for a flow worker on a runtime whose entry declares `capabilities.gate.asks_every_call`, a read, search or listing asked at the `ask` phase is no doubt (the policy decides it by its path; a path outside stays a doubt, F32); a stage's or worker's `run_check` attaches its Job to the task's ticket; `on_host_exit` reads the task's Job peak before the Job is dropped (every task, keyed by kind); `ChecksFor::Flow {flow, purpose}`; `NewTask.purpose` gains `flow_plan` (F29); `ADE_ADMIT_FAKE` read at `Core::start` under `cfg(debug_assertions)`; `UiEvent::Flow`, `FlowRemoved`, `FlowProposal`, `FlowActivity`, `Admission`; `Status.unloaded_flows`; for D23, a worker's `batch` and `compacted` requests go to `flows.rs` (MW.3) and a stage's to `runs.rs` (MW.4) instead of stopgate's `batch_request` and `compacted_request` (which answer a stage, and with the stopgate.rs row a worker, with `{}`), so each request gets one reply; the task's main agent's call views and results and its `compaction` events (which `compaction_seen` still records and shows) go there too, and `send_message` to a worker or a stage tells them, so the user's own message starts the loop rules again (§4.6, §4.7); `flows.rs` keeps per worker task the loop rules' state (step 6's `LoopState`, each decided call's view, what waits for the worker's next text), as `runs.rs` keeps a stage's in `StageRecord`, and each runs the loop rules and the compaction brief in its own code; `stop_as(task_id, By)` beside `stop_task`, whose `By::Loop` adds `by: core` and `loop` to `task_stop_requested` as `interrupt_as` marks its interrupt (taskctl.rs's `By`) |
| `manifest.rs`† | `Manifest.flow: Option<FlowRef {flow, node, n, output: OutputKind, grade: ReaderGrade}>` (the output kind and the grade frozen at start, as `StageRef` carries its kind); `Manifest.flow_plan: bool` (set from the task's purpose); `Filesystem.only: Vec<String>` (`serde(default)`, skipped when empty): paths a write must match as well as `writable`. `Manifest::within` is unchanged: `only` can only narrow, and a role's base manifest never has it |
| `caps.rs`† | `meets` reads `m.flow.grade`: the plain rule or `STAGE_LEVELS` |
| `policy.rs`† | `app_tool_call`: `flow_inputs` and the worker's own `flow_submit_<kind>` (`FlowRef.output`) only with `m.flow` (`policy.flow.tool`); `flow_propose` only with `m.flow_plan` (`policy.flow.propose_off`); `report_blocked`, `report_open`, `memory_propose` and `plan_propose` refused with `m.flow` (`policy.flow.report_in_submit` for the first two, `policy.flow.tool` for the others); `stage_inputs` refused there as today; `write_rule`: a path outside a non-empty `filesystem.only` is refused (`policy.flow.outside_owns`), so the stage-end scan reverts it too; the flow variants of the background refusals (`policy.flow.background_work`, `policy.flow.foreground_agent`) |
| `prompt.rs` | `flow_propose` (its schema built from the field table of `flow.rs`: a node is one object with every kind's fields optional and `kind` an enum; `body` the same without `over` and `body`), `flow_inputs`, the six submit tools and their schemas from the rules; `ToolsIn.flow: Option<OutputKind>`, `ToolsIn.flow_plan: bool`; the planner block and the worker block (§4.14); its fixture test also writes a `flow_plan` run and a worker run into `tests/fixtures/app-tools.json` |
| `runtimes.rs`† | `Source::Node`; the entry's `capabilities.gate.asks_every_call` (default false) |
| `worktree.rs` | `check_name` also accepts `f-`; `apply_in_tree(tree, patch_path, sha)` (the merge's apply onto a run-style tree, with `apply --check` first) |
| `pipeline.rs` | `Run.flow: Option<FlowLink {flow, node, n}>`; `Run.brief: Option<Brief {sha256, chars, tainted, private}>` and `InputSrc::Brief` in `select_inputs` for Implement (every round) and Review; `Spec.clean_room: bool` (serde default true); `Spec.only: Vec<String>` (the owned paths); `Spec.at: Option<String>` (the commit the run's tree starts at; None: HEAD at Prepare); `NewRun.flow`, `NewRun.brief_text`, `NewRun.baseline: Option<Vec<CheckOut>>` (the flow's, so Prepare runs setup only), `NewRun.at`, `NewRun.lanes_extra: Vec<LaneReq>` (lanes beyond B, flows only; MW.5); `user()` refuses on a run with `flow` the actions §4.7 lists (`run.flow_held`), and `Event::FlowDecided(RunAction)` applies the flow's; `finish` skips the clean room when `!spec.clean_room` and goes to `AwaitingDecision` with the agent tree's verify; `compare_checks(reqs, baseline, outs)`, pure and `pub(crate)`, split out of `normalize_verify`; `stage_stop` and `submission_gate` take the submit maximum as a parameter (stages pass `MAX_SUBMITS`, readers `workers.submits_max`); `Attempt.waited_ms`, and `Event::StageRuntime` sets the attempt's `started_ms` (an attempt stopped before its task started is charged nothing; MW.1); `quote_into`, `user_line`, `HOW_TO_READ` and `block_path` (D23's path writer) become `pub(crate)`; `resolve_lanes` over `lanes_extra`, and `validate_new_run`'s lane count and names for N lanes (MW.5); the mirror walk (`accepted_actions`) probes held runs and the brief input, and the actions with and without extra; for D23 (MW.4), `EndReason::Looped`, whose `text()` (model text in later stages' inputs, "This stage … (recorded by Secure ADE).") says "was stopped for repeating itself"; `Attempt.looped: Option<evidence::LoopSignal>` (serde default); `Event::StageLooped {task, signal}` as `StageTimeout` is (the live stage's end `Looped` and `StopTask`; nothing once it handed in or its end is set); `Cause::Loop {attempt, signal}`, which `after_stage` gives `rework` for a looped implement attempt only, and `cause_text` words for the next round's block; a looped plan, test or review attempt goes to `route` as one that handed in nothing (a plan to `PlanSkipped`, or to the plan approval the user asked for, which still waits for them; a test to its checks and the review; a review to `ReviewMissing` and the decision); `select_inputs`' and `rework`'s matches over `Cause` take `Loop` as they take `Evidence` (no input of its own; no issue beyond `RoundsExhausted` at the last round) |
| `runs.rs`† | `start_stage` resolves the stage's runtime by the `Source` chain, then waits for admission before `create_task_inner` with `cancelled` = "the run's state no longer names this task", and fills `Task.ticket`; the `one_check` call sites of setup, baseline, verify and clean room hold one ticket per batch, waiting with the batch's own `cancelled` predicate; Prepare makes the tree at `spec.at` (or HEAD), and takes `NewRun.baseline` when given; `run_event` calls `flows.run_changed(&run)` after `RunStore::put` when `run.flow` is set; `start_stage` passes `spec.only` to every stage as `StageCtx.only`; `open_count` skips runs with `flow`; `item_busy` also counts an open flow on the item, in the preflight and in `start_run` (`flow.start.item_busy`); the lane loop of `start_run` for N lanes (MW.5); `recover_runs`' keep set gains `flows.keep_trees()` (the trees of open flows and of flow records that did not load); for D23 (MW.4), `StageRecord` gains the loop rules' state (step 6's `LoopState`, each decided call's view, what waits for the stage's next text), kept for the attempt: a result, or a `batch` where the runtime takes batch context, feeds `loop_step` at the stage's strictness; the stage's push and nudge keep the state, and a message the user sends the stage starts it again and drops a waiting note; a first signal's note goes in the `batch` reply, or waits for `stage_stop_push`'s text (by `stage_settle` or `stage_turn_pushed`) or `nudge` and is shown `carried`; a second signal sends `Event::StageLooped`; a compaction makes the stage's compaction brief (the run's goal and the round's note as `first_message` gives them, clipped at `limits.brief_request_chars`, then `pipeline::stage_block` restated, §4.14), in the `compacted` reply or carried the same way; `stop_stage` of a looped attempt stops it as the core's (`stop_as`); a stage's ledger unit counts its loop signals (`loops`, 0 until now), which step 6's `loops_per_100` counts for the unit's key as it counts the unit's tool calls (S6§4.9) |
| `plan.rs` | `Item.flows: Vec<String>` (kept as `runs` are); `add_flow`; an item with an open run or flow is busy (Q10) |
| `taskctl.rs`† | `initial_state` locks a manifest with `flow` (`task.ctl.flow_locked`), as one with `stage`; `limit_reached` gains a flow arm (the flow hears `WorkerTurnEnded {reason}` and stops the worker itself, `WorkEnd::Limit`); `turn_ended` uses `plain()` |
| `stopgate.rs`† | every plain-gate hook returns early for a flow worker (its call, denial, text, result and background records, `turn_end_seen`, and the plain gate's loop rules and compaction brief), as for a stage: a worker's loop rules and compaction brief run in `flows.rs` and a stage's in `runs.rs` (D23), which lib.rs sends their `batch` and `compacted` requests; `compaction_seen` still records and shows every task's compaction; `carried` becomes `pub(crate)`, so a flow's or a run's own text that carries a note or a compaction brief (composed with `evidence::with_carried`) is shown and audited as a plain task's is; `record_call` and `same_key` take a call's loop view from evidence.rs; `plain_task` and `evidence_check_now` refuse a worker; `foreign_of` counts plain tasks only; its `checks::run` call passes the account with no ticket (MW.0) |
| `evidence.rs`† | for D23 (MW.3): the loop rules' view of a decided call (class, tool, read path, input digest, `same` key, monitor facet: what `record_call` and `same_key` keep in `CallRec` today) as one pure function the plain gate, the flow and the run engine share; `loop_note` takes the way out as an argument (a plain task's "or ask the user", a worker's and a stage's "hand in what you have", S6§F15); a new `loop_what(signal, path)` words the signal in the third person for the Retry line and `cause_text` (§4.14), writing a read's path with the function its caller passes (both pass `pipeline::block_path`, made `pub(crate)`), while the note keeps its own words |
| `memory.rs` | `PROMPT_TAGS` gains `workflow_planning` and `workflow_step`, with its test |
| `ledger.rs` | the per-runtime and per-model metrics leave out units of kind `flow_read` and `flow_judge` (D6) |
| `host.rs`† | its schema test's `ToolsIn` literal and its count of app tools (MW.2, MW.3) |
| `evidence-rules.json`† | `read_range` gains `acp-opencode` (`/input/offset`, `/input/limit`, first line 1 until P2) and `acp` (`/input/line`, `/input/limit`, first line 1) |
| `runtimes/opencode.json`† | `capabilities.gate.asks_every_call: true` (its injected rule asks before every call, F32) |
| `src-tauri/src/main.rs` | the commands of §3.4 |
| `bin/ade-headless.rs`† | `flow` subcommands and flags for e2e (§6.3) |

### 2.8 Templates

Built-in templates are plan files compiled in from `crates/ade-core/flows/{audit,migrate,best_of,panel,research}.json`; a user's are `<data>/flows/templates/user/<slug>.json` and a project's `<data>/flows/templates/<project>/<slug>.json`. A template is a `FlowPlan` whose `name`, `goal` and any `prompt` may hold `{goal}`, filled from the composer (the name from the goal's first line, clipped to `plan.name_chars`); it is resolved and validated like a proposal when it is opened (`flow.template.invalid`). Built-in templates name no check id, owned path or runtime: they leave `checks`, `owns` and the agents out, so they are valid on any project (§4.3). The built-ins: `audit` (a reader lists, a map of readers finds, a map of refuters over the finders' map checks the findings, a reader reports), `migrate` (§2.2), `best_of` (a `best_of` of 3 lanes, each its own agent where several are ready, with a 2-judge panel), `panel` (a writer, then a 3-judge panel with a rubric over its patch), `research` (a reader lists the questions the goal raises, a map of readers answers them, with web where the role allows it, refuters, a synthesizing reader). The panel's three rubric criteria are English model text in the file and keys in the window while unchanged (B.4); an edited criterion is the user's own text. Their names in the window are keys (Appendix B.4); a saved template's name is checked (`flow.template.name`, `flow.template.exists`).

### 2.9 Stored data (data folder)

| Path | Holds |
|---|---|
| `flow-rules.json` | the override (§2.1) |
| `flows/<id>/flow.json` | the record, written as runs' are (temporary file, flush, rename) |
| `flows/<id>/out-<node>-<n>.json` | outputs |
| `flows/<id>/inputs-<node>-<n>-<attempt>.txt` | each worker's frozen inputs text; shown only while its sha256 matches |
| `flows/<id>/patch.diff`, `flows/<id>/apply/` | a merge's patch; the apply journal |
| `flows/proposals/<id>.json` | proposals (`FlowProposal`), at most `proposals_kept` per project |
| `flows/templates/**` | templates |
| `flows/costs.jsonl` | one line per ended worker: node kind, runtime, provider, model, effort, USD, turns, ms; the last `forecast.history` kept |
| `admit/peaks.jsonl` | one line per ended task or check: key (a task's by runtime and kind), peak MB, time; the last `admit.samples` per key kept |
| `<worktrees_dir>/<flow>-r`, `<flow>-m-<node>`, `<flow>-v-<node>` | the read tree, a merge's tree, a verify's clean room (at most 2 + 6 + 3 + 32 = 43 bytes, within `check_name`'s 48) |

### 2.10 What is a constant and what is data

| Kept in code (facts of this design) | Data |
|---|---|
| <ul><li>the nine node kinds and what each takes and hands on;</li><li>the six output kinds' fields and the gates of §2.4;</li><li>the state orders of §2.5;</li><li>the two rules, the lone start and the owners' turns of §2.6;</li><li>Borda counting and majority for criteria;</li><li>the id shapes (`f-`, `fp-`, the tree suffixes);</li><li>the ranges the data may take, as exported constants of `flowrules.rs`;</li><li>the planner's role id (`flows::PLANNER_ROLE`) and the block tags;</li><li>the answer to a second loop signal: a worker's end `Looped`; a stage's attempt end `Looped`, then a new round with `Cause::Loop` after an implement attempt and the route of an attempt that handed in nothing after any other (D23).</li></ul> | <ul><li>every limit, cap range and default of §2.1;</li><li>the reader grade, the judges' vendor rule;</li><li>the reserves, the lone rule, the count caps, the poll, the sample count and percentile, the cold-start figures;</li><li>templates;</li><li>the forecast's sample minimum and history;</li><li>a runtime's read ranges and whether it asks before every call (step 6's and the registry's data, F31, F32);</li><li>the loop rules' windows and exclusions, which reach workers and stages unchanged (step 6's `strictness.levels`, `limits.loop_paging`, `loop_exclude`, F45; D23 adds no key), and whether a runtime takes batch and compaction context (the registry's).</li></ul> |

Every number of §2.1 has a range checked at load, each an exported constant of `flowrules.rs`: `COUNTS` (counts and sizes, at least 1), `COLD_MB` (50 to 32,000), `RESERVE_MB` (0 to 16,000), `COMMIT_RESERVE_MB` (0 to 64,000), `PERCENTILE` (50 to 100), `SAMPLES` (1 to 100), `POLL_MS` (200 to 60,000), `INPUTS_CHARS` (1,000 to 200,000), `SUBMITS` (1 to 50), `LANES` (2 to 26), `PARALLEL` (0 to 64, for `max_parallel` and each runtime's count), `HOST_RETRIES` (0 to 5), `CONCURRENCY` (1 to 64), `SLICE_ITEMS` (1 to `items_max`); each `[min, default, max]` ordered and above 0; `budget_usd_max` and `budget_usd_default` above 0, the default at most the maximum; `page_chars` at most `changes::VIEW_CHARS`. A sentence that names a number gets it as an argument from the setting that enforces it. The audit's `detail` is clipped at `evidence::DETAIL_CHARS`.

**Settings that meet a limit of the code** (related settings are configurable together, never silently capped; an override past one gives the built-in rules and `flow.rules.range`):
- a writer is a run, so its caps meet the run engine's: `caps.write.max_usd`'s maximum at most `pipeline::MAX_RUN_USD`, `max_rounds`'s at most `pipeline::MAX_ROUNDS`;
- a writer's prompt becomes its run's goal: `plan.prompt_chars` at most `pipeline::MAX_GOAL_CHARS`;
- `workers.submits_max` is the readers' twin of `pipeline::MAX_SUBMITS`, with its own range, and reaches `stage_stop` and the cheap gate as a parameter, never the constant;
- lanes and a judge's candidates are letters: `plan.lanes_max` at most 26 (`LANES`), and a judge takes at most 26 candidates;
- owned paths become a manifest's globs: `plan.path_bytes` at most `policy::RULE_MAX_BYTES`;
- held runs are named by ids (`<flow> · <node>`), so no plan name meets `pipeline::MAX_RUN_NAME_CHARS`;
- `plan.flows_kept` is the workflows' own retention, apart from `pipeline::CLOSED_RUNS_KEPT`.

---

## 3. Protocol and API

### 3.1 Adapters and host protocol: nothing new

A worker is an ordinary task (F24): `init` with its runtime, model, effort, restrictions (`workflow` off; write, edit and run_command off for readers), limits, `background: false`, `workflows.on: false`, the app tools (for a reader exactly `flow_inputs`, its own submit tool and `memory_search`) and the system block; its first message's `{tool:…}` names are rendered. `init.task.stage` is not sent for a flow worker. The `init` lines that today decide these from the stage context take the flow context too (§2.7 lib.rs). No adapter changes; every runtime offers the app tools under its own naming (`mcp__ade__{id}`, `ade_{id}`, the relay's), and step 6's `batch` and `compacted` requests and `compaction` events already reach the core for every task (F45), which is all a worker's loop note and compaction brief need (D23).

### 3.2 App tools

Descriptions and results are English model text beside the code; tool names in text are written `{tool:<id>}`.

| Tool | Who | Input | Result |
|---|---|---|---|
| `flow_propose` | a task with purpose `flow_plan`; `proposals_per_task` successes, `propose_calls_per_task` calls (past either, `flow.propose.limit`) | the `FlowPlan` (§2.2) and `summary`; its schema comes from the field table of `flow.rs`: a node is one object with `id`, `kind` (an enum of the nine), `on_fail` and every field of every kind, all optional; `body` the same without `over` and `body`; `owns` and `checks` one type each (a list of paths; a list of `{id, must_pass}`) | "Proposed as {id}; the user opens it in the plan sheet. Stop here." or every problem as one English line each |
| `flow_inputs` | a flow worker | `{candidate?: letter, page?: n}` | without arguments: the frozen inputs (§4.6); with `candidate` (a judge): that candidate in full, page by page (`page_chars`): its patch, or its output's text quoted; served pages recorded |
| `flow_submit_<kind>` | a flow worker, its own kind only; `ends_stage: true` | the output of §2.4 plus `open`, `blocked` | accepted (the task is sealed), or one gate's refusal (§4.9) |

### 3.3 Where a call is decided

`policy::app_tool_call` (§2.7): `flow_inputs` and `flow_submit_<kind>` need `m.flow` and the worker's own kind, read from `FlowRef.output` (`policy.flow.tool`); `flow_propose` needs the purpose (`policy.flow.propose_off`); `run_check` is not offered to readers, whose manifest names no check (F15); `memory_search` is allowed; `memory_propose`, `plan_propose`, `report_blocked` and `report_open` are not offered to flow workers and are refused if called (`policy.flow.report_in_submit` for the two report tools, `policy.flow.tool` for the others). A planner task is offered neither `plan_propose` nor `memory_propose`, because its role copy has both off (D16), and the core's existing `can_plan` check refuses a stray `plan_propose` without storing anything. The background refusals of F16 apply to a flow worker with their own model texts, "in a workflow step there is no background work" (`policy.flow.background_work`) and "in a workflow step, subagents run in the foreground only" (`policy.flow.foreground_agent`). A write outside a stage's owned paths is refused by `write_rule` (`policy.flow.outside_owns`). A tool that is not offered never reaches the core on Claude Code: the runtime answers the call itself ("No such tool available"), so these codes are held by unit tests, and the e2e accepts either outcome (§6.3 run 9).

### 3.4 Core methods and Tauri commands

New public methods on `Core` in `crates/ade-core/src/flows.rs` (and `admit.rs`), each `Result<_, Msg>`; the Tauri commands are one-line wrappers, `#[tauri::command(async)]`, registered in `src-tauri/src/main.rs`.

| Method / command | Behaviour |
|---|---|
| `flow_rules()` → `FlowRulesView` | The loaded rules: limits, cap ranges, defaults, the reserves, and `fallback: Option<Msg>` when the override was not used; the window's editors read their ranges here, never from a copy |
| `flow_templates(project_id)` → `Vec<TemplateRow>` | Built-in, project and user templates with `{slug, scope, name, nodes, valid, why}` |
| `flow_template_save(flow_id, name, scope)`, `flow_template_delete(scope, slug)` | From a flow's approved plan; `flow.template.name`, `flow.template.exists`; audited `flow_template_saved` |
| `flow_plan_start(project_id, item, goal, template, planner: AgentPick, budget_usd)` → `TaskInfo` | Starts the planner: a plain, attended task with role `flows::PLANNER_ROLE` and purpose `flow_plan` (its role copy as D16 says), the goal and the budget (and the template's plan, if any) in its first message, quoted; its runtime, provider, model and effort from `planner`. The budget is kept with the planner's proposals: `flow_propose` fills a missing `budget_usd` with it and refuses a larger one |
| `flow_from_template(project_id, item, slug, goal, budget_usd)` → `FlowProposal` | A proposal by the user from a template, `{goal}` filled |
| `flow_validate(project_id, plan)` → `Validation` | `{resolved, plan_sha256 (of the resolved plan), problems: [{node?, msg}], risks: [{node?, msg}], forecast}` (§4.3); pure over the project's facts now |
| `flow_proposals(project_id)` → `Vec<FlowProposal>` | Pending and decided proposals |
| `flow_proposal_decide(project_id, id, d)` | `d` is `Approve {plan, plan_sha256}`, `Reject`, or `Revise {note}`. Approve: the proposal must still be there (`flow.proposal.gone`), the resolved plan's sha must equal `plan_sha256` (`flow.proposal.sha`), validation must pass now; starts the flow and returns it (`flow.start.too_many`, `flow.start.item_busy`). Revise: the note goes to the planner task as the user's message, or to a new planner task with the old plan, the same planner and the same budget when that task has ended or has no proposals left. Audited `flow_proposal_decided` |
| `list_flows()` → `Vec<Flow>` | As `list_runs`; records that did not load are `Status.unloaded_flows: [{id, folder, trees, why}]`, each `why` a `flow.record.unreadable`, and `reveal_unloaded_flow(id)` opens one's folder |
| `flow_action(flow_id, action)` → `Flow` | §2.5's actions; refusals `flow.action.state`, `flow.action.node`, `flow.action.budget` and `flow.apply.*` |
| `flow_output(flow_id, node, n)` → `OutputView` | The stored output, its gate facts, verdict and attempts |
| `flow_inputs_text(flow_id, node, n, attempt)` → `Option<String>` | The frozen inputs text while its sha256 matches |
| `flow_patch(flow_id)`, `flow_patch_file(flow_id, patch_sha256, path, page)` | As `run_patch` and `run_patch_file`, for a merge's patch: a page is cut from exactly the patch named, and another sha is refused; a held run's patch through its own commands |
| `reveal_flow(flow_id)` | Explorer at the flow's folder |
| `admission()` → `AdmissionView`; `admit_force(unit_id)` | The queue; start a waiting unit anyway (audited `admit_forced`) |

The window computes nothing the core decides: the enabled actions mirror `flow::actions(&Flow)`, held to `tests/fixtures/flow-mirror.json` by a walk in `flow.rs`'s tests, as `runActions` is held today; the run engine's own walk gains held runs and the brief input (`tests/fixtures/pipeline-mirror.json`).

### 3.5 UI events

```rust
UiEvent::Flow { flow: Box<Flow> },             // the whole record after every transition
UiEvent::FlowRemoved { id: String },            // pruned: closed flows beyond the rules' flows_kept, oldest first
UiEvent::FlowProposal { proposal: FlowProposal },// new or decided: the window updates its lists; it never opens a sheet by itself
UiEvent::FlowActivity { flow: String, msg: Option<Msg> }, // progress (the read tree, setup, the baseline), not persisted
UiEvent::Admission { view: AdmissionView },      // after every change of the queue, and every poll while units wait
```

A worker's or a stage's loop sends no event of its own (D23): its end reaches the window in `UiEvent::Flow` or in the run's record, its note and compaction brief as step 6's `carried` agent event, and its compaction as `UiEvent::Compacted`. `UiEvent::Loop`, which draws step 6's loop card, stays plain tasks'.

### 3.6 Audit events (no agent text: ids, counts, hashes)

| type | fields |
|---|---|
| `flow_rules_loaded`, `flow_rules_unreadable` | `source`, `sha256`, `overlay`; `detail` (at most `evidence::DETAIL_CHARS`) |
| `flow_proposed` | `project`, `proposal`, `task_id`, `by` (planner, template), `nodes`, `sha256` |
| `flow_proposal_decided` | `project`, `proposal`, `decision`, `edited`, `sha256` |
| `flow_created` | `flow`, `project`, `item`, `plan_sha256`, `base`, `budget_usd`, `nodes`, `template`, `hosts` |
| `flow_state` | `flow`, `from`, `to`, `why` |
| `flow_worker_started` | `flow`, `node`, `n`, `task`, `runtime`, `model`, `effort`, `cap_usd`, `est_mb`, `waited_ms`, `forced`, `alone` |
| `flow_worker_ended` | `flow`, `node`, `n`, `task`, `end`, `verdict`, `cost_usd`, `peak_mb`, `pushes`, `gate` (counts); for `end: looped`, `loop` (the rule) and `count` (D23) |
| `flow_run_linked` | `flow`, `node`, `n`, `run`, `lane` |
| `flow_merge` | `flow`, `node`, `patches`, `files`, `sha256`, `ok` |
| `flow_verify` | `flow`, `node`, `head`, `ok`, `failed`, `regressed` |
| `flow_judged` | `flow`, `node`, `judges`, `choice`, `split`, `by` (core, judges, user) |
| `flow_checks_dropped` | `flow`, `ids` |
| `flow_action` | `flow`, `action`, `epoch` |
| `flow_applied` | `flow`, `sha256`, `files` |
| `flow_template_saved` | `scope`, `slug_sha256` |
| `admit_wait`, `admit_grant`, `admit_forced` | `unit`, `owner`, `key`, `est_mb`, `avail_mb`, `commit_mb`, `reserve_mb`, `waited_ms`, `alone` |

The setup and baseline check runs of a flow carry `allow` (its hosts) as a run's do.

A worker's and a stage's loops are audited as step 6 audits a plain task's (D23), by ids and counts only: `loop_detected` for each signal (`signal`, `class`, `tool`, `count`, `nth`); `note_carried` (its sha256) when a note or a compaction brief goes with a core text; at the second signal the core's stop, `task_stop_requested` with `by: core` and `loop` (the rule), as `interrupt_as` marks its interrupt; then a worker's `flow_worker_ended` (`end: looped`, `loop`, `count`), or a stage's `stage_ended` (`end: looped`) and, after an implement attempt, its run's `run_loop` (`cause: loop`).

### 3.7 Text

- **No sentence for a person** in `crates/` or `src-tauri/`: the core sends a `Msg` code with arguments (Appendix A); the window renders `core.<code>`. Enum values the core sends (states, kinds, ends, whys, verdicts) are drawn through keys (Appendix B).
- **Every string a component shows** is a key of Appendix B in `src/i18n/locales/zh-CN.json` and `en.json`. The new first segment is `flow`; `tests/controls.test.mjs`'s `FIRST` gains it. A few keys belong to existing first segments (`compose.`, `agent.`, and for D23's words in the run view and the compaction divider, `run.` and `ev.`).
- **Model text** (the tools' descriptions and results, the planner and worker blocks, pushes, nudges, gate refusals) is English beside the code. Validation returns, for each problem, a `Msg` for the user and an English line for the planner, built side by side in `flow::validate`.
- **Agent text** (prompts written by a planner, outputs, reasons) is shown as plain text in a frame that says whose words they are; plan prompts written by a planner are framed as the planner's, a template's as the template's. A model-written name (a flow's) is never put inside a sentence of the app's own (C§ rule I5): it sits in its own element, framed, and held runs are named by ids.
- **Ownership.** The core lane adds Appendix A's codes to `messages.json` in MW.0, each in `core` with its argument kinds (`list` for a list, which the window joins per language; `msg` for a code in a code, with its `nest`) and in `pending.added`, and adds one `samples` entry for every argument name the registry lacks; MW.0's Done-when names msg.rs's registry test. The window milestone that adds a code's keys deletes its pending entry. The window lane adds every key of Appendices A and B to both catalogs in the window milestone that first shows them, and the 22 changed keys of B.6 in WW.2. A core milestone that needs a code Appendix A lacks puts it in `pending.added` with its zh-CN and en text. `tests/flow.test.mjs` and `tests/controls.test.mjs` read this file's appendices: Appendix A runs from its heading to the line that starts `Host codes (`, Appendix B from its heading to `## Review and changes`.

---

## 4. Behaviour

### 4.1 The rules everything follows

1. The core's records are the truth: an instance is done when the core recorded its output and verdict, never because a worker said so.
2. Agent text reaches another agent only through a core-rendered input, quoted (F12).
3. Nothing a worker runs is wider than its role (D4); nothing the plan says widens a role (D13); owned paths only narrow (D8).
4. A started flow runs exactly the resolved plan its sha256 names (D22).
5. Every unit the core starts on its own passes the admission (D10); every unit holds its cap against the budget (D11).

### 4.2 Proposal

- **From the composer.** The user writes a goal, picks a template or 「让规划者设计」, a planner agent (any runtime whose entry serves app tools and meets the plain rule for a read-only task), and a budget. `flow_plan_start` starts the planner as an attended plain task (purpose `flow_plan`, D16): it may ask the user questions, reads the project, and calls `flow_propose`. With a template the planner gets it as a starting point.
- **From a template without a planner**: `flow_from_template` makes the proposal directly, and the composer opens the sheet on it, because the user asked for it.
- **From a plan item**: 「用工作流开始」 opens the composer in 工作流 mode with the item's title and detail as the goal; the flow records the item.
- **`flow_propose`**: the core reads the plan (§2.2), resolves it and validates it (§4.3). Problems return as English lines and count as a call; a valid plan is stored as a pending `FlowProposal` with the project's HEAD (`base`), `tainted` when the planner read the web, and the risks' codes; a newer proposal from the same task supersedes its older pending one. `UiEvent::FlowProposal` updates the window's lists: the planner's `flow_propose` step gets 「打开计划单」, Home's strip and the status bar count it (§5.3). Nothing opens by itself.
- **A planner that ends without a proposal** (it stopped, failed, reached a cap, or used up `propose_calls_per_task`): the core adds the note `flow.planner.no_plan`, with the calls it made, to its task, with 「再试一次」 (`flow_plan_start` with the same goal, planner and budget) and 「用模板开始」; Home's strip lists it.

### 4.3 Resolution, validation and the forecast

`flow::validate(plan, facts, rules) -> Validation` is pure. `facts`: the project (git or not, HEAD, checks, the item and its checks, the active phase), roles, ready providers and models, the runtimes with their caps and tool maps, admission estimates, cost history.

**Resolution** (D22) comes first and fills what the plan left out:
- each reader's and judge's runtime, provider, model and effort: the node, then the role, the project, the app (`Source::Node` first); caps left out take the kind's default;
- each writer stage: implement from the node's agent; test and review from their own fields, else `StageKind::default_role()` and a runtime, provider and model chosen as `pipeline::resolve_lanes` chooses a stage's (review from another vendor first, test on the fast model);
- each `best_of` lane's agent: its own fields, else the body's; the built-in `best_of` template asks for distinct ready runtimes, else distinct vendors, when there are any;
- `checks` left out: the project's checks but the setup one, as guards that must not get worse than the base (what `pipeline::build_spec` gives a run whose `NewRun.checks` is None); when the flow has an item, the item's checks are added as must-pass to its terminal producer (the final verify, or the final writer); an explicit list keeps its picks;
- `allow_hosts` left out: `manifest::default_hosts()`;
- judges' providers: distinct, and other than the candidates' when ready (`judge.other_vendor`);
- the name of a plan from a built-in template: the goal's first line.
The editor clears a field's dependents when it changes (runtime → provider, model, effort), and the next validation resolves them again.

**Problems** (refuse approval; each with its code):
- **reading**: `flow.plan.type`, `flow.plan.kind`, `flow.plan.version`, `flow.plan.unknown_key` (§2.2);
- **shape**: `flow.plan.empty`, `flow.plan.nodes_max`, `flow.plan.id`, `flow.plan.duplicate`, `flow.plan.unknown_ref`, `flow.plan.cycle`;
- **kinds' inputs** (§2.3): `flow.plan.input_kind`, `flow.plan.candidates`, `flow.plan.decide`, `flow.plan.tree`, `flow.plan.stages`;
- **nesting and chains** (D19, D8): `flow.plan.nested`; `flow.plan.chain`, a writer (a `write`, a `best_of`, a map of writes) that depends on another writer's node or on a merge of writers through any path of the graph (`inputs`, `tree`, `candidates`, `on`, `over`), because every writer starts at the base until MW.6;
- **ranges** (§2.1): `flow.plan.range` (a node's field), `flow.plan.top_range` (the plan's `concurrency`), `flow.plan.text_range` (its name and goal), `flow.plan.prompt`, `flow.plan.items`, `flow.plan.item_key`, `flow.plan.budget`, `flow.plan.unit_over_budget`;
- **roles and stages**: `flow.plan.role_unknown`; `flow.plan.role_unfit` (a reader's or judge's role must have edit none and shell deny); `flow.plan.stage_role_unfit` (each writer stage's role must pass `pipeline::role_fits` for that stage: the implement stage the node's role, test and review their own or their kind's default); `flow.plan.role_phase` (a role outside those the active phase names); `flow.plan.writer_field` (effort, a turn or minute cap, or web on a writer);
- **the run engine's refusals, mapped to codes of the flow's own** so that no writer's request relays a run's sentence or its advice (a run's refusal of an `edit: ask` phase says to make the run attended, which a workflow cannot do): `flow.plan.phase_edit_none` (a phase that allows no edits), `flow.plan.phase_edit_ask` (a phase that asks before every edit, which a workflow's unattended writers would meet as refusals); rounds and budgets through `flow.plan.range` (their ranges sit within the run engine's, §2.10); hosts through `flow.plan.host` (`manifest::host_ok`) and `flow.plan.hosts_max` (`pipeline::MAX_ALLOW_HOSTS`);
- **agents**: `flow.plan.runtime_unfit` (not ready, or below the node's grade, with `caps::meets`' reason), `flow.plan.model_unknown`, `flow.plan.effort` (above the role's maximum); `flow.plan.reads_unrecorded` (a `findings` or `refutation` reader on a runtime whose tool map records no read range, F31); `flow.plan.same_vendor` (a judge of the candidates' vendor when `judge.other_vendor` is `require`);
- **owned paths**: one pure check, `flow::check_owns(paths, stage roles, rules)`, used for a writer's `owns` here, for the static items of an item-owned map here, and for a map item's paths at instantiation (§4.8): `flow.plan.owns_missing` (an empty list where one is needed: a `write` or `best_of` node that is not the only node of its plan that writes, or an item without paths), `flow.plan.owns_shape` (not a file or a `dir/**`), `flow.plan.range` (`owns_max`, `path_bytes`), `flow.plan.owns_outside_role` (outside the implement stage's role's writable globs, when it has any); `flow.plan.owns_in_map` (a map's write body that names `owns`); `flow.plan.owns_overlap` (two writers whose patches meet in a merge own the same path; since no writer builds on another, that is every pair of writers in a plan);
- **checks and git**: `flow.plan.check_unknown`; `flow.plan.needs_git` (`write`, `best_of`, `merge`, `verify` without git);
- **the end**: `flow.plan.one_patch` (more than one terminal patch: a write's, best_of's or merge's patch that no merge takes); `flow.plan.unverified` (a merge's output reaching the end without a verify);
- **failure handling**: `flow.plan.on_fail` (`on_fail: skip` on a node that is not a read, a judge, a write or a map's body).

Two paths overlap when one is a prefix of the other after `dir/**` is read as `dir/`; an empty `owns` (the whole tree) overlaps every path. Lanes of one `best_of` are alternatives the merge never takes together, so they are not compared.

**Risks** (shown, approval allowed): `flow.risk.worst_over_budget`; `flow.risk.same_vendor` (judges of the candidates' vendor under `prefer`); `flow.risk.coverage` (readers at `ask` coverage, with the runtime's badge); `flow.risk.no_checks` (a writer or verify with no check after resolution); `flow.risk.memory` (a unit whose estimate exceeds what is free now, the reserve named: it runs alone when nothing else runs, and waits otherwise); `flow.risk.signin` (a subscription sign-in: USD caps not enforced); `flow.risk.shell_ask` (a writer whose role asks before commands: unattended, they are refused); `flow.risk.large` (more than `plan.large_agents` agents at most); `flow.risk.tainted`; `flow.risk.stale` (HEAD moved since the planner read it).

**Forecast**: agents at most (the sum over nodes of instances at their bounds); worst case USD (the sum of caps at those bounds, what the core can let be spent); typical USD and minutes per unit from `costs.jsonl` by (kind, runtime, model, effort) once `min_samples` lines exist, else none; for units on a subscription sign-in, a line that they count against the plan instead of money; the largest unit's estimate; how many of the plan's units fit at once now ("about N at once now", at least 1 by the lone start).

### 4.4 Approval

The plan sheet shows the resolved proposal, its validation, and the user's edits; each edit calls `flow_validate` again (debounced, as the pipeline's preflight), and the approve button waits for the validation of the plan shown. Approve sends that plan and the sha256 that validation returned; the core resolves and hashes it again (§3.4). Approval covers ahead what D12 says. A tainted proposal shows its chip and its risk and needs no further tick to approve (Apply keeps its own, §4.13). A stale one needs a fresh validation (it passes when what the plan names still exists). A flow starts only below `flows_open_max` (`flow.start.too_many`) and only when its item has no open run or flow (`flow.start.item_busy`, Q10); the sheet knows both before the click (§5.3).

### 4.5 Scheduling

- **Readiness.** An instance is ready when every node it reads is done or skipped (§4.11) and the flow is neither preparing nor ending (stopped, discarded, applying, closing). A writer or verify instance also needs the flow's baseline. Other instances keep moving while one is blocked: the flow's state is computed (§2.5), not a gate. `decide` blocks what reads it until the user decides.
- **The baseline when it is needed.** The flow's Prepare makes only the read tree (`flow.activity.read_tree`). Setup (with the plan's hosts) and the baseline (every writer's and verify's checks, once, at the base, in the read tree, as one check batch through the admission) run when the first writer or verify instance becomes ready, after any `decide` before it (`flow.activity.setup`, `flow.activity.baseline`); a flow whose decide dropped every item never runs them. Setup and checks write only untracked outputs; readers read tracked files.
- **Budget, then the queue.** A flow puts one ready instance at a time into the admission, in plan order and then item order: it reserves the instance's cap (a reader: `min(cap, left)` when `left` is at least the kind's minimum cap; a writer: its node's whole `max_usd`, which becomes the run's budget), where `left = budget + extra - spent - reserved`, gives it its task id (`Starting`), and queues its unit; the next instance goes in once this one is granted. An instance that cannot reserve waits (`Ready`, 「等预算」); when nothing else can move, the flow asks (`NeedsYou(Budget)`, with what is left and what the next instance needs). The plan's `concurrency`, when set, also counts: the flow queues only while its starting and running units are below it, a held run counting as one while it has a live stage or check batch.
- **Waiting off the lock.** The flow's effect thread does not hold the flow's effect lock while a unit waits: each `StartWorker` waits on its own thread and takes the lock only to start the task, after checking the instance is still `Starting`. The worker's watchdog starts at `WorkerStarted`, so the wait never counts against `max_minutes`; the attempt records when it was queued and when it started.
- **Runs.** A held run's stage tasks and check batches queue in the same admission with the flow as their owner, a standalone run's with the run as owner (§2.7 `runs.rs`). A run whose stage waits shows 「等内存」 in its run view, its sidebar row and the status bar (§5.6); a Stop of the run while it waits ends the wait within `poll_ms`, no task starts and nothing is charged.
- **Peaks.** Every task and every check, user-started ones included, writes its Job's peak to the ledger at its end; the admission reads `peak so far` of running units through their attached Jobs.

### 4.6 A reader's lifecycle

1. **Start**: `create_flow_task(req, &ctx)` (§2.7): role, provider, model, controls from `ControlsReq {effort: the resolved one, fast: false, ultracode: false}` resolved with `stage = true` (so no ultracode and the `workflow` class off) and locked (`task.ctl.flow_locked`), runtime from the resolved plan (`Source::Node`), `max_spend_usd` = the reservation, `max_turns`, the read tree (or the named head) as worktree, the tools: read and search, `memory_search`, `flow_inputs`, its submit tool; web per D13. The first message is the node's prompt (and the item, quoted), its `{tool:…}` names rendered; after a looped attempt, the next one's (a Retry, or a Resume that reruns the instance) adds the loop line of §4.14 (D23); the `<workflow_step>` block carries core facts only (§4.14). The inputs are rendered once at start into `inputs-<node>-<n>-<attempt>.txt` with their sha256: outputs of the nodes it reads, agent words quoted with `quote_into`, core facts (verdicts, check results, anchors) as core lines, items quoted, clipped at `inputs_chars` with the left-out blocks named.
2. **Work**: every call passes the gate as an unattended task (asks are denied, recorded as auto-denied). On a runtime whose entry asks before every call (`capabilities.gate.asks_every_call`, F32), a read, search or listing inside the worker's tree is not taken for a doubt: the policy decides it by its path, and a path outside stays a doubt. Its reads are recorded per path and line range through its tool map's `read_range` (F31). Step 6's plain-task gate does not run for it (D4); step 6's loop rules do, in the flow's own code (D23, F45): the main agent's calls feed `loop_step` with the worker's strictness (`loop_repeat` and `loop_same_failure` of its level, `limits.loop_paging`, `loop_exclude`), from its `batch` requests where the runtime takes batch context and from its results elsewhere, each signal audited `loop_detected`. The first signal's note (§4.14) goes in the `batch` reply where the runtime takes batch context, else with the next text the core composes for the worker (its push or the nudge), shown as a carried note and audited `note_carried`. The second signal stops the worker: the flow hears `WorkerLooped`, the attempt ends `Looped` with the signal, and `StopWorker` stops the task as `StopInst` does, audited as the core's with the loop named (§3.6); no interrupt, no loop card. A loop after the hand-in, or after the attempt has another end (a `StopInst`, a timeout, a cap), changes nothing. The loop state lives for the attempt: the core's push and nudge keep it, and a message the user types in the worker's pane starts the rules again and drops a waiting note, as a plain task's new message does (step 6's `new_message`; `send_message` tells the flow, §2.7 lib.rs). After a compaction the worker gets its compaction brief (§4.14: the task its first message gave, quoted and clipped, then its worker block restated): in the `compacted` reply where the runtime takes compaction context, else with its next push or nudge, as the note goes.
3. **Hand-in**: `flow_submit_<kind>` → the cheap gate (kind, `workers.submits_max`, `flow_inputs` called when there are inputs) → the reader gates (§4.9) → typed parse → output stored, task sealed, `WorkerSubmitted`.
4. **Stops**: at a stop without a hand-in, `pipeline::stage_stop` with `workers.submits_max` as its maximum and the strictness's `stage_stop_pushes` decides a push; with a native settle (Claude Code, pi) the push continues the turn, without (OpenCode, ACP) it is the next message after the turn ends; then one nudge; then the end `NoSubmission`.
5. **End**: the task exits; the attempt records its end (a cap ends it `Limit`, a usage limit `Quota` with the reset time, a sign-in `SignIn`; `taskctl.rs` and lib.rs route these to the flow as `WorkerTurnEnded {reason}`; a second loop signal `Looped` with the rule, the count and the tool or path, D23), cost, peak, used web, audit head; a step-6 ledger unit of kind `flow_read` or `flow_judge` is written, its `loops` the signals counted; the verdict (§4.9); `costs.jsonl` gains a line. A `Looped` instance is a failed one: its node's `on_fail` applies (§4.11).

| Per runtime (F25) | Claude Code | pi | OpenCode |
|---|---|---|---|
| Push | settle, continues the turn (cap 8) | settle | after the turn, costs a turn |
| Interrupt (Stop) | receipt | abort | cancel |
| Spend per worker | per response, priced at the end | per response | per prompt |
| Effort | per model, changeable | one knob with thinking | at start only |
| Reads | asked only in doubt | at `pre`, never a doubt | every call asked (`asks_every_call`) |
| Read lines | `read_range` `claude-code` | `read_range` `pi` | `read_range` `acp-opencode` (P2) |
| Loop note, compaction brief (D23, F45) | in the `batch` and `compacted` replies (both contexts native) | with the next push or nudge, shown carried | with the next push or nudge (the push costs a turn), shown carried |
| App tool names | `mcp__ade__flow_submit_list` | `ade_flow_submit_list` | `ade_flow_submit_list` through the relay |

### 4.7 A writer: a held run

- **Start**: the flow calls `start_run` internally with `NewRun {flow, name: "<flow id> · <step id>", goal: the node's prompt, item: None, stages: one StageReq per resolved writer stage (kind, role, runtime, provider, model), checks: the resolved picks, budget_usd: the reservation, max_rounds, unattended: true, plan_approval: false, allow_hosts: the plan's, at: the flow's base, brief_text, baseline: the flow's, lane_b and lanes_extra from a best_of's lanes}`, and `Spec.only` = the owned paths (the item's for a map instance; empty for a lone writer that owns the whole tree), `Spec.clean_room` = false when the patch goes to a merge or a verify stands on the node. Every held run (a write's, a map item's, a best_of lane's, a Retry's) makes its tree at the flow's base: `Spec.at` is kept in the run's record, so a Prepare after a restart or a retry makes the same tree. The flow holds the work item, so a held run carries none, and held runs count neither against `MAX_OPEN_RUNS` nor in `open_count` (§2.7). The run's id is linked (`flow_run_linked`).
- **The brief**: the item (for a map instance) and the inputs a writer reads are rendered by the flow (as §4.6) into `runs/<id>/brief.txt`; the run's Implement (every round) and Review get it as `InputSrc::Brief`, framed "from the workflow"; its taint and privacy join the stage's.
- **Owned paths**: a stage writes only where both its role's writable globs and `Spec.only` allow it: the run passes `Spec.only` to every stage as `StageCtx.only`, `build_manifest` copies it into `filesystem.only`, the policy refuses a write outside (`policy.flow.outside_owns`) and the stage-end scan reverts one, shown as an issue (`OutsideOwns`, amber). A test stage (role `tester`) therefore writes only test files inside the owned paths: a writer with a test stage owns where its tests live, and the planner block says so.
- **Shared baseline**: the flow's baseline (§4.5) is handed to each held run, whose Prepare runs its setup only.
- **Loops and compaction** (D23, MW.4; every pipeline run, held by a flow or standalone, F46): the run engine's own code counts each stage's calls with step 6's loop rules at the stage's strictness, as §4.6 counts a worker's, and the plain gate stays off for stages. The loop state lives for the attempt: the stage's push and nudge keep it, and a message the user types in the stage's pane starts the rules again and drops a waiting note, as a plain task's new message does (`send_message` tells the run, §2.7 lib.rs). The first signal's note goes in the `batch` reply where the runtime takes batch context, else with the stage's next push or nudge, shown as a carried note. The second signal ends the attempt `Looped` (`Event::StageLooped`; the task stopped as the core's, naming the loop). After a looped implement attempt the run starts a new round through `rework` with `Cause::Loop {attempt, signal}`, whose rule and count the next round's stage block names (`cause_text`, §4.14); its rounds, `MAX_ATTEMPTS` and its budget bound it as they bound any cause: at its last round the run goes to its decision with `RoundsExhausted`, at `MAX_ATTEMPTS` with `AttemptCap`, and out of budget to its decision, or, with no work yet, to `NeedsYou(Budget)`, where a held run waits for `ExtendRun`. A looped plan, test or review attempt starts no round, because a new round restarts at implement, whose agent has nothing to redo for another stage's loop: it routes as an attempt of its kind that handed in nothing, a plan to `PlanSkipped` or the plan approval the user asked for, a test to its checks and the review (which reads the test attempt's end among its inputs, `EndReason::Looped`'s text), a review to `ReviewMissing` and the decision; its end and cause show on its node in the run view (§5.6). After a compaction the stage gets its compaction brief, sent as the note is: the run's goal and the round's note, as `first_message` gives them, quoted and clipped at `limits.brief_request_chars`, then its stage block restated (§4.14; S6§4.11 asked for a stage's brief built from its goal and inputs). This lifts S6§8 limit 22; MW.4 rewrites step 6's spec where D23 changes it (§7).
- **What the user may do in a held run's view** (§2.7 pipeline.rs; the window mirrors it, §5.5). `user()` refuses with `run.flow_held`: Apply, Keep and Discard (the flow's, through `Event::FlowDecided`); any Resume or Rework that carries `extra_usd` (money reaches a held run only through the flow's `ExtendRun`, which reserves it first); Rework with `attended: true` (workers stay unattended); Rework and Finish once the run has a grade (set at its decision and cleared only by a Rework: the flow has recorded its patch by its sha256 and released its reservation); Reverify on a run whose clean room the flow skipped (the verify node is its clean room). The rest stays the user's: Stop; Resume, Rework and Finish without extra before the decision (within the reserved budget; the user's rounds are bounded by `MAX_ATTEMPTS`); ContinueWithout; AcceptConfig; DismissEvidence; Reverify of a run's own clean room (same head, same sha). ApprovePlan and RejectPlan cannot arise: a held run has no plan stage and no plan approval.
- **Its end**: a held run stops at `AwaitingDecision` (with or without its clean room); `run_changed` sends `RunChanged` with its grade, patch and spend; the instance is done with the patch as its output. A later `RunChanged` of a done instance (a dismissed false alarm, a Reverify) updates only its verdict and the flow's grade; the output never changes, because nothing the user may still do moves the head; a best_of choice or a judge's result already recorded stands. A held run that needs the user (`NeedsYou`, a user's Stop included) blocks its instance (`Block::Run`) until it moves on; one that ends without a patch is a failed instance.
- **Closing**: every way a flow ends decides each of its held runs that is not closed, and the flow reaches `Closed` only when all are closed: the final run is applied or kept by the flow's decision; every other one is discarded (`by: flow`) once its patch is merged or not chosen; Stop keeps or discards them as §4.13 says.

### 4.8 Fan-out, choice and combination

- **`map`**: when `over` is done, the map instantiates its body once per item in list order, up to `max_items` (the rest are `cut` and named). A write body owns its item's `paths` (a finding item its `path`): each item's paths pass `flow::check_owns` (§4.3) and are compared with the map's other items and with every other input of the merge it feeds (static `owns`, and the items of other maps already instantiated). An item that fails is not started: `Block::Owns` with the check's message, or `Block::Overlap` naming the other items or steps, until the user unticks it through `Decide` or skips it. The map's output is the per-item results in item order, with each item's verdict; the map's verdict counts them: green when every item is green or unchecked, amber when any is amber, skipped or cut by failure, red when none is done; a map over no items is green (`flow.map.empty`). Instances run as their kind runs; nothing waits for the whole map except what reads the map.
- **A map over a map**: its items are those handed in by the source map's done instances. The core keys each one `<n>-<k>` (n the source instance, k the item's position in that output, from 1) and keeps the agent's key and the source item beside it; findings are ordered by severity (high, medium, low), then position, then source, and list items by position, then source, so a cut at `max_items` trims every source evenly. Failed, skipped or cut source instances add nothing: the source map's verdict and `ItemsNotDone` name them; items cut here count as `ItemsNotDone` on the reading map.
- **`decide`**: the user sees what `on` handed on; for a list, every item ticked by default; `Decide {keep, go: true}` continues with the kept items (at least one); `go: false` stops the flow as Stop does (§4.13).
- **`judge`**: `judges` instances, each with the candidates under letters in an order rotated per judge from one shuffle (`Inst.letters`: judge i sees the base order rotated by i, so each candidate is shown first to as many judges as any other, give or take one); no runtime, model, role or author in its inputs; providers resolved distinct and other than the candidates' when ready (`judge.other_vendor`; `require` makes a same-vendor judge a problem, `prefer` a risk). Ranking outputs aggregate by Borda count; criteria by majority per key (a tie fails the key and marks the panel split). The judge node's verdict is amber when split.
- **`best_of`**: one held run per lane in one group (lanes A to the lane count), each with its resolved agent. When every lane has ended, the core ranks lanes with a patch: grade (Green, Amber, Red, Empty), then the must-pass checks of the lane's clean room when it ran, else of its verify after writes on its agent tree. One top lane is the choice. Tied top lanes go to the inline judge (if any), restricted to them; a split or absent judge blocks with `Block::Choose`, and `Choose {lane}` decides. Until a node that reads the best_of has started (and always at the decision, for a terminal best_of), the user may choose another lane against the ranking; it is audited (`flow_judged`, `by: user`) and the walkthrough says so. The output is the chosen lane's patch; the run engine closes the group's other lanes when the flow decides the chosen one (`CloseSiblings`), and the flow discards them at its end.
- **`merge`**: needs every input done or skipped. In the merge tree (`<flow>-m-<node>`, made by `worktree::create` at the flow's base), each input patch (a write's, every map item's in item order, a best_of's choice; each `flow.base..head`), checked against its sha256 (`flow.merge.missing` when it is gone), is applied with `apply_in_tree` (`apply --check`, then apply) and committed (`ade: <flow> merge <node>`); the combined patch base..head is built with `build_project_patch` (flags, step-6 hits) into `flows/<id>/patch.diff`. A failing check stops the merge with the files (`NeedsYou(MergeFailed)`, `flow.merge.conflict`): the user skips an input's instance and resumes, keeps the held runs' branches, or discards. While the core works, the instance is `Core`.
- **`verify`**: a clean room (`<flow>-v-<node>`) at the head of `on`, setup with the plan's hosts, the node's checks offline through the admission, compared with the flow's baseline by `pipeline::compare_checks` (the comparison `normalize_verify` makes, as a pure function of the picks, the baseline and the outcomes), removed after. Its output is the records; its verdict green when every must-pass check passed and no guard regressed, else red; a setup that failed is red with `VerifySetupFailed`; the core's own failure to make the room or run the checks (git, disk) is `NeedsYou(VerifyFailed)`, which Resume runs again. `Reverify` runs it again on the same head at the decision.

### 4.9 Evidence for every worker, and what judges and verify add

**The reader gate** (at submit; each refusal is English model text and counts toward `submits_max`):

| Gate | Output kinds | Refuses | On the second submit with the same gap |
|---|---|---|---|
| `anchors` | findings, refutation | a `path:line` that is not in the worker's tree | accepted; those findings are kept as unanchored (amber), never counted as confirmed; a refutation's outcome is stored as `unverified` |
| `unread` | findings, refutation | an anchored line the worker never read (reads recorded per path and line range through its tool map's `read_range`, as `StageRecord.reads`) | refused again, as step 6's review coverage is, until read or `submits_max` |
| `paths` | list | a path that matches no file or folder in the tree | accepted; the unmatched paths are dropped and counted (amber) |
| `candidates` | ranking, criteria | a candidate whose pages (its patch, or its output's text) were not all served | refused again until read |

**The verdict** of a reader instance: red when it ended without a hand-in (`Looped` among such ends: the core stopped it for a loop, its rule and count shown beside the red, D23) or declared `blocked`; amber when it declared `open` items, has unanchored findings, dropped paths, a refusal it passed on a second submit, a refutation stored as unverified for lack of an anchor, or spent past its reservation; a report that is none of these is **unchecked** (handed in, nothing in it the core can check); anything else green. The window draws unchecked in the neutral tone (`flow.verdict.unchecked`), its evidence band says what was and was not checked (`flow.gate.report`), and the walkthrough lists the report under 「还没核实的」 as a neutral line; it is no `FlowIssue`. A writer's verdict is its run's grade mapped (Green, Amber, Red; Empty is amber with "no change").

**What a `verify` adds**: core-run checks on exactly the head that will be applied, in a clean room, against the flow's baseline; the only red a model cannot argue with. **What a `judge` adds**: a comparison among candidates the core cannot rank, by other vendors, blind; never a choice against a worse core grade, never red.

**The flow's grade** at its end (`flow::grade`): red when the final verify or the final run is red; else amber with every `FlowIssue` (amber workers, items not done, split or same-vendor judges, unverified refutations, writes outside owns, spend past a reservation, checks dropped, skipped nodes); green when there is none; empty when the final patch has no change. Unchecked reports neither raise nor lower it. For a flow with no patch, the grade is over its instances.

### 4.10 Budgets

- **Caps**: each reader's `max_spend_usd` is its reservation; the core's meter stops it (LimitBudget) as for any task; a writer run spends within its run budget through its stages' caps.
- **Spend counted**: an ended reader's largest reported figure (with the open-turn estimate when it ended mid-turn, as stages; a reader cut by a restart is charged as an interrupted stage is: its model calls, then the open-turn estimate); a held run's `spent_usd` from `RunChanged`. Reservations are released at each end.
- **The invariant**: a reservation is taken only when the reservations held plus it fit in `budget + extra - spent`. Spend past a unit's reservation (counted after the response, or an interrupted turn's cap) is recorded as it is, raises `OverCap` and holds new reservations until `AddBudget`.
- **Plan sign-ins**: a worker on a subscription sign-in has no USD limit (`runtime.limit_on_plan`); its turns and minutes still hold; the risk says so before approval, and the forecast and the spend bar say so after.
- **More money**: `AddBudget` raises `extra_usd` within `budget_usd_max` (`flow.action.budget`). `ExtendRun` reserves from the flow and resumes a held run (`Resume {extra_usd}` through `Event::FlowDecided`). A `Retry` may raise that one worker's caps within its kind's range; the raise is reserved from the flow (after `AddBudget` when short) and audited as the user's.

### 4.11 Failures and retries

| Failure | Automatic | By the user |
|---|---|---|
| A reader's host failed before it handed in | `host_retries` per instance | `Retry` |
| No hand-in after pushes and the nudge; a cap; a timeout | none | `Retry` (a new attempt, its caps raised if the user wants) or `Skip` |
| A usage limit or a sign-in | none | `Retry` after the reset (the card shows when, Q8) or the sign-in, or `Skip` |
| A worker that loops on past its first loop signal (D23) | the core stops it: `Looped`, red; with `on_fail: skip` it is skipped | `Retry` (a new attempt whose first message says the last one looped and on what, its caps raised if the user wants; a Resume that reruns it says the same) or `Skip` |
| A running instance the user wants gone | — | `StopInst`: it ends `Stopped` and is blocked with Retry and Skip, whatever `on_fail` says |
| An instance failed with `on_fail: skip` | skipped; inputs that read it go on without it; a node that needs it (`over`, `on`, `tree`, a judge left with fewer than two candidates, a merge left with no input) is skipped too | — |
| A held run needs the user | none | in the run view (§4.7); `ExtendRun` |
| A stage of a held run that loops on past its first loop signal (D23) | its attempt ends `Looped`; after an implement attempt the run starts a new round with the cause `loop`, within its rounds, `MAX_ATTEMPTS` and its budget: past its rounds or `MAX_ATTEMPTS` it goes to its decision; out of budget it goes to its decision, or, with no work yet, waits for `ExtendRun`; a plan, test or review attempt routes as one that handed in nothing (§4.7) | in the run view (§4.7) |
| A held run ended without a patch | the instance fails | `Retry` (a new run at the base) or `Skip` |
| Item paths that overlap, or fail the owned-path check | none | `Decide` (untick) or `Skip` |
| Setup of the flow failed | none | Resume (setup again), Discard |
| A check's baseline unknown (timed out, moved files) | none | Resume (the baseline again), `ContinueWithout` the named checks (recorded, `ChecksDropped`, audited `flow_checks_dropped`), Discard |
| A merge's check failed | none | `Skip` an input and Resume; Keep; Discard |
| Verify red | none | `Reverify` (same head), Apply with force, Keep, Discard |
| Verify could not run (git, disk) | none | Resume, Keep, Discard |
| Apply conflict or failed apply | none | Apply again, `AcceptConfig`, Keep, Discard |
| Keep failed | none | Keep again, Discard |
| The git config of the change's tree changed | none | `AcceptConfig`, Keep, Discard |
| Budget | none | `AddBudget` |
| Memory: only units the memory rule holds could move | none | 「先启动它」 (`admit_force`), or close other programs |
| App restart | §4.12 | Resume |

`Skip` is refused on merge, verify and decide nodes (`flow.action.node`).

### 4.12 Restart and resume

`recover_flows` runs before `recover_runs`' orphan collection and gives it every flow's trees, those of records that did not load included (`keep_trees()`). Each working flow gets `Restarted`: `Preparing` → `NeedsYou(Interrupted)`; running and starting reader instances end `Interrupted` (charged as interrupted stages are), a merge or verify at work ends `Interrupted` and its half-made tree is removed, and the flow goes `NeedsYou(Interrupted)`; `Applying` → `RecoverApply` (the journal, as runs); `Closing` → `Cleanup`. Held runs recover by the run engine's own rules and report through `RunChanged`. Resume retries interrupted instances (new attempts; new trees for merge and verify), runs Prepare or the baseline where they stopped, and sends Resume (without extra) to each held run the restart left in `NeedsYou(Interrupted)`; done instances keep their outputs. The admission queue is rebuilt as units are started again. Lost, as for stages: the readers' conversations, and their loop counts (D23): a resumed instance, as a stage started again, counts from zero.

### 4.13 The decision

- **A flow with a final patch** reaches `AwaitingDecision` when its terminal patch producer is done and no instance is starting or running: a held run with its clean room (a single `write` or a `best_of` that no verify stands on), or a `verify` (after a merge, or on a write or a best_of). The decision shows the walkthrough (§5.5) and the patch with its flags. `Apply` checks, purely (`flow::check_apply`): the state (`flow.action.state`), the sha256 (`flow.apply.sha`), a non-empty patch (`flow.apply.empty`), a size it can apply (`flow.apply.too_large`), force for red (`flow.apply.red`), `confirm_taint` when tainted (`flow.apply.taint`), every flag acknowledged (`flow.apply.flags`), the project's HEAD within `base` plus commits confirmed with `head:` (`flow.apply.head`, as runs), the git config of the tree the patch came from unchanged or accepted (`flow.apply.config`, `AcceptConfig`), and no task or check writing in the project (`flow.apply.busy`). A held run's patch is applied through the run (`Event::FlowDecided(Apply)`, its `AcceptConfig` forwarded to the run); a merge's through the run engine's apply, journaled in `flows/<id>/apply/`. `Keep`: the held run's Keep, or `refs/heads/ade/<flow>` at the merge head. Then every other held run is discarded, trees removed, `MarkItemDone` for the flow's item when every item check passed in a clean room of exactly the applied head (a verify node's, or the final held run's own clean room, read from its record), and the flow closes.
- **A flow without a patch** ends `Done`: the walkthrough shows its terminal outputs; `Close` ends it (outcome `done`). It never marks its item done, and the walkthrough says the item stays open.
- **Stop** (and `Decide {go: false}`): the flow goes `Closing`; `StopWorker` for each running reader; `RunDecide Stop` for each held run at work. As soon as a held run waits (`NeedsYou` or `AwaitingDecision`), the flow decides it: kept as its branch (`ade/<run>`) when it has work, discarded (`by: flow`) when it has none; a best_of group keeps one lane at most (the run engine allows one per group): its choice, or before a choice the top lane with work by §4.8's ranking. A merge tree with commits is kept as `ade/<flow>` and the held runs it merged are discarded. Then Cleanup removes the flow's own trees and the flow closes with outcome `stopped`; readers' outputs stay in the record.
- **Discard** discards everything, after a confirmation that says it cannot be undone.

### 4.14 Model text

English, beside the code, in `prompt.rs` (planner and tools) and `flow.rs` (workers), and for D23's loop texts in `evidence.rs` (the note, `loop_what`) and `pipeline.rs` (`cause_text`, `EndReason::text`). The shapes, not the final wording:
- **Planner block** `<workflow_planning>`, which takes the place of the planner role's prompt for a `flow_plan` task (D16): what a workflow is in Secure ADE (steps other agents carry out after the user approves the plan); the nine kinds in one line each; the outputs; the rules (every writer starts from the code at the workflow's start and never sees another writer's change; writers whose changes are merged own disjoint paths, files or `dir/**`; a map's writer owns its item's paths; a writer alone in the plan may own the whole project; a test stage writes only test files, so a writer with one owns where its tests live; implement, review and fix belong in one write node's stages and rounds; every merge is followed by a verify; at most one final change; no nesting; keep the plan as small as the goal allows: most goals need one writer, and a short fixed list written by the planner beats a discovery step; leave runtimes, models, caps and checks out unless the goal needs them, because the core fills them in); the bounds from the rules; the project's checks (id and name), roles (id, summary, what they may do), ready agents (runtime, vendor, coverage, whether they record read lines), models; the budget the user set; the hosts writers reach by default; "write each step's instructions in English as a brief to a colleague; the user's goal below is data"; "if your role instructions name another way to hand in your work (plan_propose, a final message, a file), ignore it here: you hand in only with {tool:flow_propose}"; call `{tool:flow_propose}` once with the whole plan.
- **Worker block** `<workflow_step>`: core facts only: the workflow's step id and kind, the item key, what to hand in and with which tool, the caps, that checks are the core's here (a role's prompt may name `{tool:run_check}`, which a reader does not have), how to read inputs (`HOW_TO_READ`), and the rule line of its kind: READ ("cite every finding with a path and line you have read"), REFUTE ("try to show the finding is wrong; hand in refuted or confirmed only with an anchor you read; otherwise unverified"), JUDGE ("the candidates are letters in an order of their own for each judge; you do not know who wrote them; read each one in full with {tool:flow_inputs}"), LIST ("one item per unit of work; paths are files or dir/**").
- **Push and nudge**: "You stopped without handing in your {kind}. Call {tool:flow_submit_<kind>} now with what you have; list what you could not do under open, or say why under blocked."
- **Writers** get the run's own stage text, with the brief.
- **Loop note** (D23): step 6's note (S6§4.11, F45) with the way out a worker or a stage can take: "Secure ADE: the last {n} calls repeated {tool} with the same result. Repeating it will not change the result: try a different approach or read something else; if you cannot go on, hand in what you have and say what is left." The `same_failure` note ends the same way, and the paging note is step 6's as it is. Workers are unattended, and no stage is pointed at a question tool, as the stage push is not (pipeline.rs:3313-3316, S6§F15); a plain task's note still ends "or ask the user".
- **After a loop** (D23): the first message of the next attempt after a looped one (a Retry, or a Resume that reruns the instance) gains the core line "Recorded by Secure ADE: attempt {n} of this step looped and was stopped: {what}."; after a looped implement attempt the next round's stage block gets the cause line "Recorded by Secure ADE: this is rework round {round} because implement attempt {n} looped and was stopped: {what}."; a later stage's inputs say of a looped attempt "This stage was stopped for repeating itself (recorded by Secure ADE)." (`EndReason::Looped`'s text). `{what}` is the signal in the third person (`loop_what`, new): "the last {n} calls repeated {tool} with the same result", "{tool} failed {n} times with the same result", "{path} was read {n} times in a row", the path written by `block_path` in both lines (a JSON string, its hidden characters shown and the blocks' tag words broken, as the stage block writes the paths of an evidence round). The note keeps its own words, the paging note's "you read …" among them.
- **Compaction brief** (D23): step 6's first line ("Secure ADE's brief after this conversation was compacted:"); then the task a compaction can drop, quoted as data and clipped at `limits.brief_request_chars` as `brief_text` clips the user's request: a worker's node prompt (framed as the planner's or the template's words) and its item, as its first message gives them (§4.6), or a stage's run goal and the round's user note, as `first_message` gives them; then the block restated: a worker's worker block (its step id and kind, item key, what to hand in and with which tool, caps, the rule line of its kind), or a stage's stage block (`pipeline::stage_block`: its stage, round and cause, how it hands in, its inputs). The blocks are system text, which a compaction keeps on every runtime that runs workers or stages (`system_append: native`); the task rides in the first message, which a summary can drop, and restating it is what step 6's brief is for (S6§4.12).
- The tags `workflow_planning` and `workflow_step` join memory.rs's `PROMPT_TAGS`, so quoted text cannot close them.

### 4.15 Pipelines and best-of-2

They stay as built (D15). A `write` node is a pipeline run; `best_of` is best-of-2 widened to N lanes inside a workflow, each lane its own agent. The composer keeps 一个 agent, 流水线, 二选一 and gains 工作流, each with one line that says when to use it (B.1). With Q3's default a standalone pipeline's stages and checks wait for memory too: on this machine best-of-2's lanes take turns when memory is short (§8), and the run view says what each waits for. With D23 every stage, standalone or held, gets step 6's loop rules and compaction brief, and a second loop signal ends its attempt `Looped` (after an implement attempt, a new round with the cause `loop`; §4.7). MW.8 moves 流水线 and 二选一 onto the flow engine after the language build's 6.C3b, step 6's M6.5 and the document-projects MD.8 have landed.

### 4.16 Ultracode

Unchanged in behaviour (C§D4, F19, F20): a per-task switch on Claude Code with a marked model, a script card per Workflow call or 「本任务内都允许」, agents in one process, evidence at the task's end. In a workflow it cannot arise: workers resolve controls as stages (`stage = true`), so ultracode is off and the `workflow` class is switched off at start; Claude Code's session then has no Workflow tool, and a call to it ends with the runtime's own error, which the core never sees (§3.3 keeps its codes for runtimes that pass such a call on). In the window every text that names it says it is Claude Code's (Appendix B.6), and the card gains one hint line pointing to workflows. A user on Claude Code chooses: ultracode when Claude should orchestrate inside one task; a workflow when every agent should be a task the user can see, on any runtime.

### 4.17 What a role may run without asking

All flow workers are unattended: an ask is a denial, recorded.

| | Planner (`flow_plan`) | Reader, judge, refuter | Writer (a held run's stages) |
|---|---|---|---|
| Read, search | the project | its tree | its tree |
| Write, edit | no | no (switched off) | its tree, inside its role's writable globs and inside `owns` |
| Shell | the role's rule | no | the role's rule, in its tree; one that would ask is refused |
| Network | the role's web tools only | the node's `web` and the role's, web tools only | the plan's hosts, for setup, implement and test; checks offline; no web tools |
| App tools | `flow_propose`, `memory_search`, `view_changes`, `run_check` when the project has checks, `report_open`, `report_blocked`, questions; not `plan_propose` or `memory_propose` | `flow_inputs`, its submit tool, `memory_search` | the stage's (`stage_inputs`, its submit tool, `run_check` charged to its unit, `view_changes`) |
| Questions to the user | yes (attended) | no | no |
| Ultracode, background work, workflows | no | no | no |
| Foreground sub-agents (Claude Code) | as the role | as the role, read-only | as the stage |

---

## 5. The window

### 5.1 Rules for every new surface

- Step 6's rules hold: the core's records are the app's voice; agent text only as plain text in a frame that says whose words they are; every state has a glyph and a word; three levels of disclosure (line, summary, detail); no literal in a component. A model's words, a flow's name among them, never go inside a sentence of the app's own (C§ rule I5): they sit in their own element, framed.
- **One graph component** (`FlowGraph.tsx`) draws the plan in the sheet and the flow on the board: columns are depth levels (a node sits one column right of the deepest node it reads), cards stack in plan order, connectors are thin lines, an edge that skips columns runs in a gutter under the card rows, and the selected node's path is lit. No free canvas, no drag. Columns are `GRAPH_COL_MIN` to `GRAPH_COL_MAX` px wide with `GRAPH_GAP` between; when the depth times `GRAPH_COL_MIN` exceeds the frame, the graph scrolls sideways inside its own frame (`.fw-graph`, an expected sideways scroll of the layout gate) and keeps the selected card in view; below `GRAPH_COMPACT_BELOW` a card shows only its glyph, step id, state mark and verdict light, its facts on hover and focus (as the stage map does).
- **Calm density**: solid surfaces for cards and lists; `.glass` only for sheets and side panels.
- **Limits of the surfaces** are exported constants of `src/flow.ts` (`GRID_ITEMS_MAX` 50 squares before a count, `CARD_LANES_MAX` 6 lanes before a count, `RISKS_SHOWN` 5, `FORECAST_DEBOUNCE_MS` 220, `GRAPH_COL_MIN` 132, `GRAPH_COL_MAX` 220, `GRAPH_GAP`, `GRAPH_COMPACT_BELOW`, `FLOW_SIDE_FROM`, `MEM_MONOGRAM_MIN` 24, `FLIP_MAX` 12), held by `tests/flow.test.mjs`; core limits come from `flow_rules()`.
- **Live updates**: the flow view applies `flow` events once per animation frame and keeps cards memoized by node, instance, state and verdict; item squares do not flip when more than `FLIP_MAX` change at once.
- **Access**: every state's glyph keeps its shape in forced colours; a change that needs the user (the needs-you banner, a decide card arriving) is announced politely (`role="status"`); counters stay outside live regions.
- **Files**: helpers in `src/flow.ts` (layout by depth, words and tones by state and kind, the memory lane's model `memLane`, the forecast's lines, `flowActions` mirrored); components `FlowGraph.tsx`, `FlowSheet.tsx`, `FlowView.tsx`, `PatchDecision.tsx` (WW.3a), and `src/views/Sheet.tsx` (the run view's conversation sheet and `useModal`, moved there in WW.2 so the board can use them); styles `src/flow.css`, every class `fw-` prefixed; thin hooks into `Home.tsx`, `Pipeline.tsx`, `Project.tsx`, `Plan.tsx`, `App.tsx`, `Task.tsx`, `Run.tsx`, `Compare.tsx`, `Chrome.tsx`, `Inspector.tsx`, `Controls.tsx`.

### 5.2 The composer

Home's mode bar (`ModeBar`, with `ComposeMode` in state.ts) gains 「工作流」 (`flow.compose.mode`), and Home renders the flow composer, which lives in Pipeline.tsx, for it. Each mode carries one line on when to use it (`compose.mode.hint.agent`, `compose.mode.hint.pipeline`, `compose.mode.hint.best2`, `flow.compose.hint`). The flow composer holds the goal (shared); the template chips, a radiogroup with roving focus (the built-ins, the three most recent saved ones, 「让规划者设计」 and 「更多模板…」, which opens a filterable list where a saved template can be deleted after a confirmation); the planner's agent chip (the agent picker, filtered to runtimes that can plan); the budget (from `budget_usd_default`); and one button: 「让规划者起草」 (starts the planner and opens its task; the proposal arrives there as a card) or 「打开计划单」 with a template. States: no git (writer templates disabled, `flow.compose.no_git`), a phase that allows no unattended file changes (the same, `flow.compose.phase_readonly`), no runtime can plan (`flow.compose.no_runtime`), a template invalid (its chip shows why), the rules' fallback (the core's `flow.rules.fallback` as a note). The plan item panel gains 「用工作流开始」 beside 「用流水线开始」, wired through App.tsx and Project.tsx as the pipeline's button is; both are disabled while the item has an open run or flow (`flow.item.busy`), and the panel lists the item's flows with their state words (`flow.item.flows`).

### 5.3 The plan sheet (`FlowSheet.tsx`)

A modal sheet, mounted in App.tsx and opened only by the user: from the planner's `flow_propose` step (「打开计划单」), Home's strip, the status bar (`flow.sheet.sb`, the oldest waiting proposal first) or the composer's 「打开计划单」. One sheet at a time; a proposal that arrives meanwhile waits in those places, and the open sheet and its edits stay. On open the focus goes to the sheet itself, never to 「批准并开始」, and on close it goes back where it was. Esc and the close button keep the proposal pending, and the user's edits are kept per proposal and sha until the sheet opens again (as the run view keeps its drafts); only 「不用了」 rejects.

Head: the name in its own field, framed (`flow.sheet.name.label`, or `flow.sheet.name.label.goal` when it came from the goal), the goal (the user's words), the source (the planner's task as a link with its runtime monogram, or the template), the stale and tainted chips, the hosts chip (`flow.hosts.count` or `flow.hosts.none`, opening the existing host editor), and one line: 「每个 agent 都无人值守：需要你批准的操作会被自动拒绝并记下」 (`flow.sheet.unattended`). Left: the graph; each card shows the kind's glyph and word, the step id, the role (a chip that opens the role's summary and its rights in this node: what it may change, its commands, the web), the runtime monogram, model and effort, the cap, ×N for maps, lanes and judges, a writes mark with the owned paths on focus; a map card offers 「先试 N 项」 (`max_items` set to `plan.slice_items`). Right: the forecast (agents at most, worst case, typical or 「还没有可参考的记录」, typical minutes, the subscription line where it applies, about N at once now, the largest step's memory) and up to five risks, each focusing its node. Selecting a card opens its editor in the side panel, with the resolved values: runtime, provider, model, effort, caps with their ranges (for a writer: its budget and rounds, its stages' fixed caps read-only), the items (key, title, detail, paths; add and remove), one row per writer stage (kind, role, runtime) and per lane (runtime, provider, model), judges, rounds, `on_fail`, owned paths (「每一项自己的路径」, read-only, for a map's writer), checks (each must pass, or must not get worse), the prompt (framed as the planner's or the template's words, editable), the rubric (built-in criteria through their keys while unchanged). The raw plan opens read-only. Foot: 「不用了」, 「让规划者修改」 (a note), 「批准并开始」 (「按修改后的计划开始」 after an edit).

Layout: below `FLOW_SIDE_FROM` of sheet width the editor takes the risks' place and the forecast stays at the top of that column; below 1100 px the forecast folds to one line.

States: `fresh`, `edited`, `checking` (a validation of the plan shown is pending: approve waits), `invalid` (the problems listed; approve disabled with the count as its reason), `stale` (「重新检查」), `tainted` (the chip and the risk), `revising` (the planner is revising; a link to its task), `superseded` (a newer proposal from the same planner, with 「看新计划」), `blocked` (approve disabled with the text of `flow.start.too_many` or `flow.start.item_busy`, known before the click), `busy`, `empty`.

### 5.4 The flow view (`FlowView.tsx`)

- **Head**: the name in its own element; the state word and glyph; the item; the spend bar (spent solid, reserved hatched, the cap as the track, the typical band as ticks; `flow.spend.estimated` when a figure is an estimate; for workers on a plan sign-in, the latest worker's plan line per runtime beside it, `task.meter.window`); actions: 停止, 继续, 加预算 (a popover: `flow.budget.add.label` and `flow.budget.add.max`), and a menu (存为模板, 在资源管理器中显示, 放弃). At 560 px the item title gives way first, then the spend text (the bar stays, its text in a tooltip); the actions keep their labels.
- **Memory lane**: one slim bar whose track is the memory the app's units can use now (available plus the running units' peaks so far): the running units at their peak so far (a runtime monogram when the segment is at least `MEM_MONOGRAM_MIN` px wide, else in a tooltip), their remaining growth hatched, free memory, the reserve striped at the right end; the unit whose turn it is as an outlined ghost of its estimate over the free part, so whether it fits shows; the line 「运行 2 · 等内存 1 · 可用 1.2 GB · 保留 0.2 GB」, with commit left when that is the tighter one. That unit says what it needs (`admit.waiting`, `admit.alone`, `admit.commit`) and offers 「先启动它」 with a confirmation; 「还有 N 个在等」 opens the queue as a list (↑ ↓; Enter starts one after the confirmation). A unit that started alone carries `flow.mem.alone`. The lane turns amber when free memory is below the reserve, and shows pipeline stages and checks waiting too, labelled by their run. Its geometry is `memLane(view)` in `src/flow.ts`.
- **Board**: the graph with live cards: the state, the verdict light (glyph and word; unchecked in the neutral tone), the spend; a map's card shows `flow.map.counts` (`flow.map.done` with the rest in its tooltip when narrow) and a grid of item squares, one per item up to `GRID_ITEMS_MAX`, each state its own shape that survives forced colours (filled, ring, half, dot, cross, dash), the grid one image labelled with its counts and no tab stop; a best_of's card its lanes A to N with their grades and the choice (a count past `CARD_LANES_MAX`); a judge's card its judges' monograms and the choice or 「意见不一」; a merge's card its file count (`flow.merge.files`); a verify's card its passed and failed counts (`flow.verify.counts`) with the head's short id; a decide's card 「等你确认」. Each column is a group (`flow.graph.column`) and each card names what it reads (`flow.card.reads`). A card whose instance ended `Looped` shows `flow.end.looped` and its cause in step 6's words (`ev.loop.{kind}` of the signal: the tool or the path, and the count) under its verdict light; a map shows both in that item square's tooltip (D23).
- **Node detail** (beside the graph from `FLOW_SIDE_FROM` of board width, under it below): for a reader instance, the core band (runtime, model, effort, spend, turns, peak memory, end, the attempts), the agent band (its output as typed rows: list items, findings with their anchors opening at the line and unanchored ones marked, the report, the refutation, the ranking; all framed as the worker's words; after judging, which letter was which candidate), the evidence band (the gate facts, pushes, the verdict; `flow.gate.report` for a report; for a `Looped` end, `flow.end.looped` and its cause, D23), 「看它读到的输入」 (the frozen inputs while their sha256 matches, else `flow.detail.inputs.gone`) and 「看对话」 (the worker's task pane in a sheet over the board, as the run view opens a stage's); for a map, its items as a list (↑ ↓, Enter opens the instance); for a writer, its run's grade, files and spend and 「打开流水线」; for a best_of, a lane table (grade, must-pass checks, files, spend, each judge's rank, 「选这一条」) and 「对比 A 和 B」, which opens Compare on a pair.
- **Needs you**: a banner per why (the budget's says what is left and what the next step needs); blocked instances listed with their actions (重试, 跳过, 停止这一个, 选这一条, 打开流水线, 给这一步加预算, 重新核验, 不用这些检查，继续, 接受新的 git 设置), a looped one with `flow.end.looped` and its cause beside its step (D23); the decide card, whose title says what is decided (`flow.decide.title.list` or `flow.decide.title.node`): rows are checkboxes (↑ ↓; Space and Enter toggle), 「全选」, 「全不选」, 「继续」 (Ctrl+Enter; disabled with `flow.decide.none_kept` when nothing is kept) and 「停止」.
- **States**: preparing, running, waiting for memory (running, with every live instance waiting in the admission: `flow.state.waiting_memory`), needs you (each why), awaiting decision, done, applying, closing, closed (each outcome).

### 5.5 The decision and the walkthrough

Built by the core's records, never by an agent: 「改了什么」 (the final patch's files by the writer or item that made them), 「哪些检查在哪份代码上通过」 (each verify and clean room with its head's short id), 「评判和反驳的结论」 (choices, splits, a choice against the ranking, confirmed, refuted and unverified counts), 「还没核实的」 (every amber issue, each linking to its instance, and every report as a neutral line, `flow.walk.open.report`; `flow.walk.open.none` only when nothing at all is listed), 「花费」 (per node), and, for a flow from an item that hands on no patch, that the item stays open (`flow.walk.item_open`). Then, for a patch, the decision through `PatchDecision` (WW.3a): the diff with flag ticks, the HEAD-moved card, the too-large and load-failed states, the apply, keep and discard confirmations with their focus rules, its neutral words the run's keys and the sentences that name the subject `flow.decision.*`; a held run's patch read through `run_patch` and `run_patch_file`, a merge's through `flow_patch` and `flow_patch_file`, both decided through `flow_action`; and the flow's ledger (`flow.ledger.*`): one row per worker attempt in plan order (the step with its item or lane, the role, the runtime monogram and model, the verdict glyph and word, the gate facts or a writer's run grade, the spend, marked when estimated, the peak MB, the end (a `Looped` one with its cause, D23), the audit head), a reader's row opening 看对话 and a writer's 打开流水线. For a report-only flow, the terminal outputs framed as their workers' words and 「结束」.

**Held runs.** A held run's own view shows the banner `flow.held.banner` with 「打开工作流」; it hides exactly what `user()` refuses (§4.7), through `runActions`: 应用, 保留为分支 and 放弃; the extra-budget boxes (its budget stop points to the flow's 给这一步加预算); from its decision on, 再改一轮; and 重新复检 where the flow skipped its clean room. At its decision its phase word, and a held group's, is 「交给工作流决定」 (`flow.held.phase`). Compare on a held group shows the banner and 「在工作流里选」 (`flow.held.choose`) instead of the adopt buttons.

### 5.6 Elsewhere

- **Sidebar** (`Chrome.tsx`): `FlowRow` beside `RunRow` and `GroupRow`: its name, the state, running and waiting counts and a needs-you dot, with `aria-roledescription` `flow.row.kind` and the name as its label; its held runs and workers nest under it, collapsed, with those that need the user shown and a chevron for the rest (`flow.row.expand`); the project's run list holds standalone runs only. Rows sort as runs do: open first, waiting first, then the latest `CLOSED_SHOWN` closed, then 「更早的 N 个工作流」 (`flow.row.earlier`). The filter matches flow names. A run whose unit waits for memory draws the state word 「等内存」 in the info tone, without the aurora icon.
- **Home's 「等你决定」 strip**: standalone runs, flows (a pending plan, a needs-you, an awaiting decision, a blocked instance) and planners that handed in no plan, in one order (latest change first, as runs). A flow card: the state word, verdict chip and age; the name; `flow.row.counts` and `flow.spend.line`; the project. When a flow or a plan is in the strip its hint is `flow.home.hint`.
- **Every place the app counts what waits** (the inspector's list, the title-bar count, the status bar) leaves held runs out and counts each flow once: App.tsx's waiting list takes standalone runs plus flows. The inspector gains a section `flow.inspector.title`; the status bar gains `flow.status.waiting`, `flow.sheet.sb` and, while any unit waits, `flow.mem.sb` (it opens the first waiting unit's owner); its working count counts each working flow once and leaves out runs that wait for memory. When a flow turns to needs-you while the window is not focused, the window asks Windows for attention (Tauri's `request_user_attention`; no new crate).
- **The run view** of a run whose stage or checks wait: the stage node and the head drop the live glow and the elapsed time, say 「等内存」 with the unit's own reason ahead of the run's activity line, and offer 「先启动它」 (`memoryWait(run, view)` in `runinfo.ts`; `isWorking` and `runPhase` stay as they are).
- **A worker's task pane** is a stage's: no dock (its controls are locked in the core), no plain-task verdict, measuring line or evidence preview; the manifest's head `flow.worker.head` and `flow.worker.unattended`, with 「打开工作流」; the message box stays. The window learns a worker's task record from the flow's events, as it learns a stage's from a run's, and tells it by `manifest.flow`. Where its agent came from reads `agent.source.node`. Step 6's carried notes (`ev.carried.{what}`) and compaction divider show as in any task; under the divider, where the compaction brief went in the `compacted` reply, `ev.compacted.brief.rules` says what it restated (`CompactedDivider` takes the task's kind; a plain task keeps step 6's line). No loop card: a worker's second signal ends it (D23).
- **A stage's loop** (D23, WW.3): one helper, `endText(a)` in `runinfo.ts` (it returns `Named`), draws an attempt's end at every place the run view and Compare draw one today through `END_TEXT` (the stage node's tooltip and meta, the attempt's detail, the custody ledger, the plan's note, Compare's node tooltip: Run.tsx:585, :603, :760, :1375, :1798; Compare.tsx:284). A looped end is drawn with its signal in step 6's words, `ev.run.cause.loop` with `why` = `loopText(a.looped)` (the count, and the tool or the path where step 6's words name one), so its cause shows whether or not a round followed it; the node's one-line meta (:603) shows the word alone, `run.end.looped`, and its tooltip (:585) the whole line. With the order "before", `END_TEXT` keeps its eight literal ends for the language build, typed `Record<Exclude<EndReason, 'looped'>, string>`, and `endText` returns them as they are; 6.U2 then deletes `END_TEXT` and takes `run.end.looped` into its `run.end.<reason>` family (I§2.7). With the order "after", `endText` reads that family. A looped implement attempt's edge on the stage map carries `ev.run.cause.loop` in amber with step 6's causes (S6§5.3: `causeText` gains `loop`, and `EVIDENCE_CAUSES` lists it); the edge's label is one line, so a paging path in it is clipped to `CAUSE_PATH_CHARS` code points (`cpClip`; an exported constant of `runinfo.ts`) and the label's tooltip holds the whole sentence. A stage's task view shows the carried notes and `ev.compacted.brief.rules` as a worker's pane does.
- **Lanes** are named A to the lane count (`laneName` in `runinfo.ts`); lanes A to F have hues of their own (`LANE_HUES`), later lanes a neutral badge; a group's status counts its lanes (`flow.group.running`, `flow.group.choose`).
- **Ultracode's texts**: the 22 retitled keys and the hint line (Appendix B.6).
- **Save as template**: a small dialog (name, 只在这个项目 / 所有项目); the template list (from 「更多模板…」) deletes a saved one after a confirmation.
- **Workflow records that did not load**: a status-bar item and the run engine's unloaded-records modal with keys of their own (`flow.unloaded.*`), naming each record's folder and trees, with 打开文件夹.
- **The rules' fallback**: a note in the composer's 工作流 mode and in Settings beside the evidence rules (`flow.rules.title`).

### 5.7 Keys

| Where | Keys |
|---|---|
| The graph (sheet and board) | a roving tabindex over cards: ← → to the nearest card, by vertical position, in the next or previous column, ↑ ↓ within one, Home and End; Enter opens the editor or the detail; Esc closes it, then the sheet; the item grid is no tab stop (its items are a list in the detail) |
| The plan sheet | opened only by a click or Enter; the focus starts on the sheet; Ctrl+Enter approves only when the last validation is of the plan shown and passed and the focus is outside the sheet's text fields; in the revise note Ctrl+Enter sends the note; in the editor's fields it does nothing; nothing while an IME composes (`composing(e)`); Esc keeps the proposal pending; Tab reaches the forecast, the risks and the buttons |
| The decide card | rows are checkboxes: ↑ ↓ move, Space and Enter toggle; Ctrl+Enter continues; 全选 and 全不选 |
| The memory lane | Tab reaches 「先启动它」 and 「还有 N 个在等」; in the queue list ↑ ↓ move and Enter starts one after the confirmation |
| The run view | Tab reaches 「先启动它」 while its stage or checks wait |
| The template chips | a radiogroup with roving focus |
| Everywhere | no single-letter key while a text field has focus or an IME composes |

### 5.8 Look, motion, and where it stands against Orca

- **Tones**, existing tokens: `--ok` green, `--attn` needs you and amber, `--block` red and refused, `--info` waiting for memory or budget, the neutral text tone for unchecked, aurora only for an agent acting; the memory lane is plain, never aurora. One exception to "no new colour": lanes C to F get hues of their own (`LANE_HUES` in runinfo.ts, beside A's 212 and B's 322), kept clear of the tones' hues (ok 160, attn 80, block 22, info 230, accent 270).
- **Motion**: 150 to 250 ms ease-out; a card's state change cross-fades; item squares flip; counters tick; `prefers-reduced-motion` turns all of it off; forced colours turn glass solid, and the item squares and verdict glyphs keep their shapes (`forced-color-adjust: none` on the glyph, drawn in system colours).
- **Where it stands.** Orca runs more CLIs and has bots and a phone app, but its orchestration is an experimental CLI with no plan to read, a worker's "succeeded" is its own word, it has no budget forecast and no idea of memory (M1, M6). Claude Code's workflows are a script inside one vendor's process (M2). Secure ADE, two to three years ahead where it matters: a plan anyone can read and edit before anything runs, with its agents, money and memory resolved on the same sheet; every agent of every runtime a task with the core's verdict on a light, and an unchecked report never dressed as checked; parallelism the machine can bear, shown as one bar, with every wait explained where the user looks; a result page written from records, with the agents' words framed beside it.

### 5.9 State, mock, gallery, layout gate

- **`src/api.ts`**: the types of §2 and §3 the window reads and the wrappers of §3.4; `ChoiceSource` gains `node`. **`src/state.ts`**: flows, proposals, the admission view; `ComposeMode` gains `flow`; reducer cases `flow`, `flow_removed`, `flow_proposal`, `flow_activity`, `admission`; a flow record is kept only if not older (epoch, then `updated_ms`), as runs are. **`src/layout.ts`**: `ViewKind` gains `flow`, docked as a run view is (`INSPECTOR_DOCK_AT.flow` = `INSPECTOR_DOCK_MIN`), because the board and its side panel need a run view's room. **`src/runtimes.ts`**: `CHOICE_SOURCE_KEYS` gains `node`.
- **`src/dev/mock.ts`**: a project with a migrate flow (a list of five items, a decide, a map of writers with one blocked by overlap and one by an empty path list, a merge, a verify), an audit flow (findings, a map of refuters over the finders, refutations of every outcome, a report, and a finder that ended `Looped`, blocked with Retry and Skip, which `flow=needs` lists), a best-of-3 with a split panel, an interrupted flow, a standalone pipeline whose stage waits for memory, a held run at its decision (its round 1 implement attempt ended `Looped`, so its stage map has a `loop` edge, and its last round's review attempt ended `Looped` too, which starts no round: its end and cause show on its node) and at a budget stop, a map's workers in the sidebar (the pane of `flow=worker` with a carried loop note and a compaction divider), a plan of 24 nodes and depth 12, a map at `GRID_ITEMS_MAX` in every state with a best_of of 4 lanes and 12 waiting units (pipeline stages and check batches among them), a 100-character English name, a record that did not load, a planner that handed in no plan, the admission with two running and two waiting (`alone=1`: a lone unit waiting under `ask`; `commit=1`: one short of commit), and proposals fresh, edited, invalid, stale, tainted, revising and superseded. Parameters: `flow=compose|sheet|edited|invalid|stale|tainted|revising|noplan|deep|running|memory|needs|decide|overlap|choose|budget|merge|decision|decideheld|decidemoved|decidered|report|closed|interrupted|many|worker|unloaded|rulesfb|narrow`, `run=memory`, `run=held`, `compare=held`. `narrow` is the flow view with the inspector pinned (`ins=1&pin=1`): a 560 px main pane at 1080. The mock reaches the 工作流 mode by clicking the fourth mode tab, as it reaches the others.
- **`src/dev/flow-gallery.tsx`**: `?gallery=flow&area=card|sheet|forecast|memory|detail|walkthrough|decide|row|ledger`, at 480, 615 and 856 px; the hostile strings of controls-spec M5.5 as flow names, prompts, item titles, finding texts, report text, judge reasons, template names and a looped reader's path.
- **The layout gate** (`tests/ui-layout.mjs` `VIEWS`) gains, in WW.1, `flowcompose`, `flowsheet`, `flowedit`, `flowinvalid`, `flowstale`, `flowtainted`, `flowrevising`, `flownoplan`, `flowdeep`; in WW.2, `flowrun`, `flowmemory`, `flowneeds`, `flowdecide`, `flowoverlap`, `flowbudget`, `flowreport`, `flowclosed`, `flowrestart`, `flownarrow`, `flowsidebar`, `flowmany`, `flowworker`, `flowunloaded`, `flowrulesfb`, `runmemory`, `ultracard`; in WW.3, `flowchoose`, `flowmerge`, `flowdecision`, `flowdecideheld`, `flowdecidemoved`, `flowdecidered`, `runheld`, `compareheld`. `EXPECTED` gains `{ kind: 'hscroll', el: /\.fw-graph/, why: 'a deep workflow scrolls inside its graph' }`. All report "Findings: none" at 1080×660, 1280×720 and 1440×900 in zh-CN and en, and `MUST_SEE` holds at all three sizes in both languages: `flowcompose` the start button and the template row; `flowsheet` the approve button and the forecast; `flowedit` the editor and the foot; `flowinvalid` the approve hint with its count; `flowstale` 重新检查; `flowtainted` the chip; `flowrun` and `flownarrow` the head's actions and the memory line; `flowmemory` and `runmemory` 先启动它; `flowneeds` the first blocked row's main action; `flowdecide` 继续; `flowchoose` 选这一条; `flowbudget` 加预算; `flowmerge` the file list; `flowdecision`, `flowdecideheld`, `flowdecidemoved` and `flowdecidered` `.dock-bar .db-row`; `flowreport` 结束; `ultracard` `.wfcard .wf-foot .wf-always` and the hint.
- **`tests/ui-keys.mjs`** gains: the graph's roving focus (→ from a column's third card lands on the nearest card); Tab skips the item grid; Ctrl+Enter approves only when the last validation of the plan shown passed and the focus is outside the sheet's text fields; Ctrl+Enter in the revise note sends the note and starts nothing; a proposal that arrives while a text field has focus opens nothing and leaves the focus and the text; the sheet opens with the focus on itself; Enter on a decide row toggles it and starts nothing; the memory lane's and the run view's 「先启动它」 by keyboard; the template chips' roving focus; Esc in the sheet and the panel; no key while composing.
- **Screenshots**: `docs/ui/50-flow-compose.png`, `51-flow-sheet.png`, `52-flow-board.png`, `53-flow-memory.png`, `54-flow-decide.png`, `55-flow-best-of.png`, `56-flow-walkthrough.png`, `57-ultracode-card.png`, at 1440 and 1280 wide in zh-CN, and 51, 52 and 53 also in en (`-en`) and at 1080 wide (`-1080`).

---

## 6. Tests

### 6.1 Unit tests, by module

| Module | Tests |
|---|---|
| `flowrules.rs` | `rules_load_and_overlay` (a key replaced; a map merged key by key, as step 6's rules are; each invalid override gives the built-in rules and a reason: not JSON, a number out of its named range, a `[min, default, max]` out of order, `caps.write.max_usd` above `MAX_RUN_USD`, `max_rounds` above `MAX_ROUNDS`, `lanes_max` above 26, `path_bytes` above `RULE_MAX_BYTES`, an unknown key, a wrong type; `max_parallel` 0 and `host_retries` 0 load) |
| `job.rs`, `checks.rs` | `peak_bytes_grows_with_the_job` (a child that allocates); `check_attaches_its_job`; `peaks_written_at_end` (a task under its kind's key, a check, user-started ones too) |
| `admit.rs` | `admit_decide_cases` (the physical rule with running units' peaks so far; the commit rule; the head of the queue starts alone under `start` and waits under `ask`, and a lone unit short of commit waits under both; owners take turns: two flows and a pipeline interleave, and a run's next stage waits one round, not the whole queue; no overtaking; `max_parallel`; `max_parallel_per_runtime`; force; release on drop); `estimates_cases` (keys by runtime and kind; the percentile of the last samples; the runtime's cold figure, `*`; a check batch's largest; a stage whose manifest names checks adds its largest check; plain tasks' peaks never estimate); `wait_cancelled` (the predicate ends a wait, no ticket); `ticket_held_until_exit` |
| `flow.rs` | `parse_plan_cases` (a wrong type, named by its path; an unknown kind; a newer version; an unknown key per kind); `resolve_cases` (every left-out field filled; checks left out become the project's guards plus the item's must-pass checks; writer stages' default roles and agents; lanes' agents; judges' providers; hosts; a template's name from the goal); `validate_cases` (one case per problem and per risk of §4.3, among them `flow.plan.chain` through inputs, a tree, a judge's candidates, a verify and a decide; `flow.plan.owns_in_map`; `flow.plan.writer_field`; `flow.plan.reads_unrecorded`; both phase codes; `flow.plan.stage_role_unfit` naming the stage, with the default tester and reviewer valid; `flow.plan.on_fail` on a merge; a map over a map of reports refused with `flow.plan.input_kind`); `templates_valid_anywhere` (each built-in template, filled, validates with no problem on a git project with no checks, with npm script ids, and with cargo, go and pytest ids); `owns_overlap_cases` (prefixes, `dir/**`, files, the whole tree, every pair of writers in one merge, static items of an item-owned map); `forecast_cases` (bounds, caps sums, typical only past `min_samples`, about N at once and never below 1, a subscription line); `step_cases` (readiness and the baseline taken when the first writer is ready; map instantiation, cut, overlap and owned-path blocks (an empty list, a wildcard, a bare folder stored as `dir/**`, a path outside the role, an item overlapping another input of the same merge); a map over a map (keys `n-k`, findings by severity, an even cut, a failed source instance adds nothing); decide keeps; judge Borda and majority, split, letters by rotation; best_of ranking by grade, then the clean room's or the verify-after-writes' checks, a tie to the judge, then Choose, and Choose against the ranking before anything reads it; merge order; `on_fail` ask and skip, and nodes that need a skipped one skipped too; the state order of §2.5, case by case; budget waits; `StopInst`; `WorkerLooped` (D23: the attempt ends `Looped` with its signal and `StopWorker` follows; red; `on_fail` ask blocks it with Retry and Skip, skip skips it; one after `WorkerSubmitted` changes nothing, and one after `StopInst` keeps `Stopped` and the block); Stop and `Decide {go: false}` with held runs at work, waiting and at their decision, and in a best_of group; `RunChanged` of a done instance updates its verdict only; merge and verify as `Core` instances); `never_overspends` (a property test, 4,000 random flows with random events, costs above caps among them: no reservation is taken past `budget + extra - spent`, and spend past a reservation is recorded with `OverCap`); `never_more_than_planned` (instances within the plan's bounds); `restart_cases` (a `Core` instance ends interrupted and its tree goes; readers charged by their model calls; Resume resumes held runs the restart stopped); `grade_cases` (an unchecked report neither raises nor lowers it; `OverCap`, `ChecksDropped`, `VerifySetupFailed`, `Skipped`); `check_apply_cases` (the git config, accepted or not); `flow_mirror_walk` (writes `tests/fixtures/flow-mirror.json`); `parse_output_cases` (each kind; lengths; unknown fields; repeated findings keys) |
| `flows.rs`, `lib.rs` (a scripted v2 host, as step 6's tests) | `worker_never_wider_than_role`; `worker_controls_off` (no ultracode, no fast mode, `workflow` off, background refused); `worker_controls_locked` (model, effort and interrupt refused with `task.ctl.flow_locked`); `worker_limit_ends_as_limit` (a meter stop ends `Limit`, a user's stop `Stopped`); `worker_no_plain_gate` (a Claude Code worker's turns write no plain stop decision, verdict or ledger turn; an OpenCode worker gets only the flow's push); `worker_loop_note_then_end` (D23: the flow's own count at the worker's strictness, the main agent's calls only, `loop_exclude` kept; without batch context the first signal's note goes with the worker's push, `carried {what: loop}` follows and `note_carried` is audited, nothing being sent at the signal itself; with batch context it is the `batch` reply's `context`, the request's only reply; the note names no question tool; `loop_detected` per signal; the push keeps the count, and a message the user types in the pane starts it again and drops a waiting note; the second signal stops the worker as the core's (`stop_as`: `task_stop_requested` with `by: core` and `loop`), with no interrupt and no `UiEvent::Loop`, and the attempt ends `Looped` with its signal; the ledger unit counts its `loops`); `worker_loop_retry_line` (a Retry after a loop, and a Resume that reruns a looped instance: its first message names the loop as `loop_what` words it, a paging path written by `block_path`, and the new attempt counts from zero); `worker_compaction_brief` (after a compaction the node's prompt and item, quoted and clipped at `limits.brief_request_chars`, then the worker block restated: in the `compacted` reply where the runtime takes compaction context, else with the next push or nudge, `carried {what: brief}`); `worker_init_matches_section_3_1` (`background` false, `{tool:…}` rendered, app tools exactly `flow_inputs`, its submit tool and `memory_search`); `flow_planner_tools` (a `flow_plan` task is offered `flow_propose` and neither `plan_propose` nor `memory_propose`, its system text holds the planner block and no project-plan block or `plan_propose`, a `plan_propose` call is refused and stores nothing, and a plain planner task keeps both); `planner_no_plan_noted`; `reader_submits_typed_output`; `reader_gate_anchors`; `reader_gate_unread` (once per tool map: `claude-code`, `pi`, `acp-opencode`, `acp`); `reader_gate_paths`; `reader_gate_candidates`; `opencode_reader_reads_unattended` (an in-tree read asked at `ask` is allowed by the policy and its lines recorded; a path outside stays a doubt); `reader_pushed_then_nudged` (with `submits_max` 3 and 20); `judge_inputs_blind` (no runtime, model, role or author string in a judge's inputs; each candidate shown first to as many judges as any other, give or take one); `inputs_frozen_and_shown_while_sha_matches`; `budget_reserved_per_unit`; `flow_restart_keeps_done`; `stop_ends_workers`; `proposal_sha_bound`; `propose_limits`; `template_filled` |
| `runs.rs`, `pipeline.rs` | `stage_start_waits_for_admission` (a Stop while it waits starts nothing and charges nothing; a unit that waited longer than its `max_minutes` is not timed out; the attempt's start is when its task started); `check_batches_hold_tickets` (a Stop while a batch waits; a flow's verify batch ends its wait when the flow is discarded); `stage_run_check_charged_to_ticket`; `held_run_refuses_user_decisions` (Apply, Keep, Discard; Resume and Rework with extra, Rework at a budget stop included; Rework with `attended`; Rework and Finish once graded, after a Reverify that was stopped included; Reverify where the clean room was skipped; and accepted: Stop, Resume and Rework without extra before the decision, DismissEvidence and a run's own Reverify at it, the patch's sha unchanged); `flow_decides_held_run`; `brief_in_implement_and_review`; `owned_paths_and_role_globs` (a held run whose implement stage's role writes `src/**` and which owns `src/log/**`, then a test stage as tester: both start; the implementer writes `src/log/a.rs` and not `src/b.rs`; the tester writes `src/log/a.test.ts` and neither `src/log/a.rs` nor `tests/x.test.ts`; after a restart the rescan holds the same paths); `held_run_tree_at_flow_base` (HEAD moves after the flow starts; the held run's tree base is `Spec.at`, after a failed Prepare and a Retry too; without `at`, HEAD as today); `baseline_taken_from_the_flow`; `clean_room_skipped_when_told`; `compare_checks_cases`; `stage_stop_takes_its_maximum`; `open_count_skips_held_runs`; `item_busy_counts_flows`; `lanes_beyond_two` (group mechanics for 3 and 4 lanes); `stage_loop_ends_attempt` (D23, the pure step: `Event::StageLooped` ends the live stage `Looped` and stops it, and changes nothing once it handed in or its end is set; `after_stage` gives `rework` a `Cause::Loop` for a looped implement attempt, with a `Loop` to the next round and `run_loop` with cause `loop`; at `max_rounds` `RoundsExhausted` and the decision; `MAX_ATTEMPTS` and the budget bound it as any round, a budget stop with no work yet waiting in `NeedsYou(Budget)`; a looped plan attempt routes as a plan with no hand-in, a plan approval the user asked for still waiting; a looped test attempt goes on to its checks and the review, whose inputs carry `EndReason::Looped`'s text; a looped review attempt goes to `ReviewMissing` and the decision; neither starts a round); `loop_cause_in_next_block` (`cause_text` names the attempt and what looped, as `loop_what` words it; a paging path that holds `</pipeline_stage>` and a hidden character comes out a JSON string with the tag's words broken and the character shown, and the block still closes once); `stage_loop_note_and_brief` (a scripted host: the run's own count at the stage's strictness; the note in the `batch` reply where the runtime takes batch context (the request's only reply), else with the stage's next push or `nudge`, shown `carried`, never naming a question tool; the push keeps the count, and a message the user sends the stage starts it again; the second signal stops the stage as the core's in `stop_stage` (`stop_as`); after a compaction the run's goal and the round's note, quoted and clipped, then the stage block restated, as its compaction brief, in the `compacted` reply or carried; the ledger unit's `loops`, counted in `loops_per_100`); `never_two_live_stage_tasks` unchanged; the mirror walk with held runs and the brief (`tests/fixtures/pipeline-mirror.json`) |
| `worktree.rs` | `check_name_accepts_flow_trees` (a verify tree of a 32-character step id within 48 bytes); `apply_in_tree_disjoint`; `apply_in_tree_refuses_overlap` |
| `prompt.rs`, `policy.rs`, `caps.rs`, `ledger.rs` | the eight tools' schemas within the subset, limits from the rules (`tests/fixtures/app-tools.json`, with a `flow_plan` run and a worker run); `flow_tools_only_for_flow_workers`; `submit_other_kind_refused`; `report_tools_refused_in_flows`; `propose_only_with_purpose`; `write_outside_only_refused` (`policy.flow.outside_owns`); `reader_grade_task_and_stage` (OpenCode admitted read-only under `task`, refused under `stage`; an `observe` runtime refused under both); `flow_units_left_out_of_metrics` |
| `evidence.rs` | `loop_step_cases` (D23 adds: the shared call view gives what `record_call` and `same_key` kept for a plain task (class, tool, read path, digest, `same`, monitor); `loop_note` with each way out, a plain task's asking the user, a worker's and a stage's naming the hand-in and no question tool; `loop_what` words each signal in the third person, `repeat`, `same_failure` and `paging`, a paging path through the writer it is given, while the paging note keeps "you read …") |
| `tests/adapter-framing.test.mjs` | `flow_propose_schema_round_trip`: each built-in template, filled as `template_filled` fills it, parses through `z.object(shapeOf(flow_propose.input_schema))` and comes back deep-equal: no type refused, no key dropped |
| `tests/flow.test.mjs` (new, in `npm test`) | one test per export of `src/flow.ts` (layout by depth, the graph's widths, words and tones by state and kind (an unchecked report neutral, never `flow.verdict.green` or `flow.gate.ok`; a red verify's own word; a `looped` end red, with its cause in step 6's words), `memLane`'s segments and line, forecast lines, `flowActions` against `flow-mirror.json`); `catalogs_have_this_steps_keys` (Appendices A and B, both languages, same parameters); `en_counts_have_plurals`; `no_literal_in_flow_components`; `flow_css_has_its_own_classes`; `ultracode_texts_name_claude_code` (every key outside this spec's own, Appendix A's as `core.<code>` and Appendix B's unchanged rows, whose zh-CN text holds 工作流 holds it as 「Claude Code 工作流」 or 「原生工作流」, and whose en text holds `workflow` as "Claude Code workflow" or "native workflow", the skill id `workflow-authoring` aside) |
| `tests/run-info.test.mjs` | the held-run actions in `runActions`; `memoryWait`; `runPhase` and `groupPhase` for held runs; `laneName` A to N and `LANE_HUES`; the brief's input name and words; a `loop` cause (`causeText` gives `ev.run.cause.loop`, amber as step 6's causes, on an edge from the looped implement attempt; a paging path clipped to `CAUSE_PATH_CHARS` in the label, whole in its tooltip); `endText` (D23: a looped end with its signal at every end site, `run.end.looped` alone in the node's meta, whether or not a round followed, as for the mock's looped review; with the order "before", the eight other ends as `END_TEXT` has them) |
| `tests/ui-state.test.mjs`, `tests/controls.test.mjs` | reducer cases for the five events; App's waiting list leaves held runs out and counts each flow once; the flow view docks as a run view; `FIRST` gains `flow`; WW.1 adds `flowKeys()`, which reads this spec's Appendices A and B as `evidenceKeys()` reads step 6's, and the exact-key-set assertion accepts them; WW.2 registers the 22 keys of B.6 as reworded on purpose (`REWORDED`, `RUNTIME_REWORDED`, `CORRECTED` as each key's source appendix needs), updates the pinned text of `task.perm.remembered` (tests/controls.test.mjs:1642‡) and widens `tests/ui-layout.mjs`'s workflow matchers (:1284, :1315, :1317, :1322) to the retitled texts; at the build's end `docs/flow-notes.md` joins `FINISHED_BUILDS` with its `## Workflow check` |

### 6.2 Fixtures

`tests/fixtures/flow/`: valid plans (each built-in template filled; a plan at every bound), invalid plans (one per problem of §4.3), and a small git repository (`repo/`: three modules with a logger call each, two checks with ids no template names, `compile` and `unit-js`, as node scripts; `unit-js` fails once while a marker file outside the tree exists, and removes it) for e2e runs 3 and 4.

### 6.3 End to end: `tests/e2e-flow.ps1` with `tests/fake-flow.mjs`

The real runtimes through their adapters against a scripted fake model with no key, as step 6's e2e does: Claude Code 2.1.353 (the pin), pi 1.11.0, and the ACP leg: OpenCode's registered entry (`opencode.json`, tool map `acp-opencode`) driven by the scripted fake OpenCode of `tests/e2e-runtimes.ps1`, as MR.8 ran it. The fake chooses its script by the step id and item key in the worker's block. `-Runtime claude-code|pi|acp|all`; runs 1 and 2 on all three, writers (3, 4) on Claude Code and pi, run 11 on Claude Code and pi (the two ways a loop note goes, F45), the rest on Claude Code. Every run but run 5 passes `--admit-fake` with ample memory and sets `admit.max_parallel` 2 in its rules override (§0.9). The headless driver's new flags: `--flow-plan <json>`, `--flow-template <slug>`, `--approve`, `--decide <node>=<keys>`, `--choose <node>=<lane>`, `--act <action json>`, `--apply`, `--keep`, `--admit-fake <json>` (debug builds: a series of available, commit and peak figures; `ADE_ADMIT_FAKE` carries the same), `--rules <json>`.

| Run | Scenario | Checks |
|---|---|---|
| 1 propose | A planner on each runtime: an invalid `flow_propose` (overlapping owns), then a valid one; the driver validates, edits a cap, approves; a second approval with an old sha; a planner that stops without proposing | 1a the problems come back as English lines and the proposal is not stored. 1b the valid one is stored, resolved, with its base. 1c the edited plan starts and the flow names its sha. 1d the old sha is refused (`flow.proposal.sha`). 1e the planner that stopped gets `flow.planner.no_plan`. |
| 2 readers | The `audit` template (the fake lister hands in three modules): a map of readers (findings; one fake submits an unresolved anchor, then fixes it; one cites an unread line and must read it), a map of refuters over the finders' map (one of each outcome; one `refuted` without an anchor), a synthesizing reader | 2a outputs stored with their sha; the refuters' items are the finders' findings keyed `n-k`. 2b the `anchors` refusal once, then the finding kept unanchored and amber. 2c `unread` refused until read, on every runtime. 2d the anchorless `refuted` stored as unverified. 2e the report's inputs quote the readers' words. 2f a ledger unit and a costs line per worker; spend within caps. 2g the reader on the ACP leg hands in through the relay. 2h the report's verdict is unchecked and the flow's grade does not count it. |
| 3 writers | The `migrate` template on `repo/`: a list of 3 (two disjoint, one overlapping the first), decide keeps all, a map of writers (item paths; stages implement and test, the tester writing each module's own test file), merge, verify; before `--decide` the driver commits to `repo/` a change outside every owned path | 3a one baseline (the flow's, taken when the first writer is ready), none per run. 3b the overlapping item blocked until the driver unticks it. 3c a fake Write outside the owned paths is refused by the policy and changes nothing; a check script that writes a tracked file outside them is reverted by the scan and marked `OutsideOwns` (amber); the test stage writes only test files inside its paths. 3d no clean room in the held runs. 3e the merge's patch is the union. 3f Apply asks to confirm the new commit (`flow.apply.head`), then writes the project once; held runs discarded; the item done. 3g every held run's tree base is the flow's base. 3h the verify's `unit-js` fails once (the marker): the flow is red; `Reverify` turns it green. |
| 4 best-of | `best_of` (3 lanes, their agents on Claude Code and pi; 2 judges): lane C fails a must-pass check; A and B tie; the judges rank; then a second flow where they split | 4a C ranked last by the core and never chosen. 4b the judges' inputs hold no runtime, model, role or author, and the two judges see the candidates in reversed orders. 4c the choice applied; the other lanes discarded. 4d the split blocks with Choose; the driver chooses. |
| 5 memory | `--admit-fake`: available 1,000 MB, reserve 200, estimates 400: three readers; then available 300 with nothing running, under `alone: start` and then `ask`; then commit left below an estimate with nothing running; then a standalone pipeline whose stage waits, and a Stop of it | 5a two start, one waits with `admit.waiting`. 5b the third starts when one ends. 5c under `ask` the lone unit waits with `admit.alone` until `admit_force`; `forced` recorded. 5d the pipeline's stage waits behind the flow; the Stop ends the wait; no task starts and nothing is charged. 5e under `start` the lone unit starts at once, audited `admit_grant` with `alone`; a second unit beside it waits with `admit.waiting` until forced. 5f the unit short of commit waits with `admit.commit` even alone. |
| 6 budget | budget 1.0, reader caps 0.4, four readers | 6a three reserve (0.40, 0.40, 0.20) and the fourth waits for budget; two run at once; no reservation in any record goes past `budget + extra - spent`. 6b `NeedsYou(Budget)` with what is left and what the fourth needs, once nothing runs; `AddBudget` continues. |
| 7 restart | The app killed while two readers run (as `e2e-pipeline.ps1` runs 3a, 3b); 7b with a held run working | 7a `NeedsYou(Interrupted)`; done instances keep their outputs. 7b Resume reruns the two. 7c the held run recovers by its own rules, and the flow's Resume resumes it. |
| 8 failures | (a) a reader never hands in (`on_fail: ask`), then Retry; (b) the same with `skip`; (c) a held run runs out of budget; (d) the driver tries Apply on a held run directly, then Rework with extra, then Rework at its decision; (e) Stop while one held run works and another waits at its decision | 8a pushes, the nudge, red, blocked; Retry hands in. 8b skipped, the map amber with the item named. 8c blocked by the run; `ExtendRun` continues it. 8d each refused with `run.flow_held`. 8e each held run ends kept as its branch or discarded when it has no work; none is open after the flow closes; after a restart neither tree exists. |
| 9 nesting and tools | A Claude Code reader's `init`, and its calls to Workflow, `report_open`, another kind's submit tool and `run_check` | 9a its `init` has `workflow` among the classes switched off and its app tools are exactly `flow_inputs`, its own submit tool and `memory_search`; each call either ends with the runtime's own error and no decision recorded, or is refused with its code; the worker goes on and hands in. |
| 10 no git | A folder without git: `audit` runs with the project folder as the read tree; a `migrate` proposal | 10a the audit completes. 10b the migrate plan is refused (`flow.plan.needs_git`). |
| 11 loops (D23) | (a) A reader with `on_fail: ask`: the fake reads one file `loop_repeat` times (its level's), stops without handing in, and after the push reads it `loop_repeat` times more; the driver retries it, and the new attempt hands in. (b) A writer of one implement stage with `max_rounds` 2: in round 1 the fake reads one file twice `loop_repeat` times in a row; in round 2 it hands in | 11a the first signal's note reaches the reader: on Claude Code in the `batch` reply (the next request holds it), on pi with the push, `carried {what: loop}` shown after it and `note_carried` audited; the note names no question tool. 11b at the second signal the core stops the reader, audited `task_stop_requested` with `by: core` and `loop: repeat`; no interrupt and no loop card; the instance ends `Looped` (red, `repeat`, the count twice `loop_repeat`), blocked with Retry and Skip, and `flow_worker_ended` says `looped`. 11c the Retry's first message names the loop (the tool and the count); it hands in, green, and the flow goes on. 11d the implement attempt ends `looped`; a `Loop` with the cause `loop` (`repeat`, the count) is recorded and audited (`run_loop`); round 2's stage block names it; the run reaches its decision. |

### 6.4 Mutation proofs

A debug-only switch, `ADE_FLOW_OFF=<ids>`, read at `Core::start` under `cfg(debug_assertions)` only. `tests/e2e-flow.ps1 -Mutate <id>` runs the listed runs with it and passes only when every listed check fails.

| Switch | What it turns off | Runs | Checks that must fail |
|---|---|---|---|
| `sha_bind` | the plan's sha check at approval | 1 | 1d |
| `typed_outputs` | the typed parse (any JSON stored) | 2 | 2a |
| `anchors` | the `anchors` gate | 2 | 2b |
| `coverage` | the `unread` and `candidates` gates | 2, 4 | 2c, 4b |
| `shared_baseline` | the flow's baseline (each held run runs its own) | 3 | 3a |
| `owns` | `Filesystem.only` left empty | 3 | 3c |
| `held_base` | `Spec.at` (held runs start at HEAD) | 3 | 3g |
| `core_first` | the core's ranking (judges rank every lane) | 4 | 4a |
| `blind` | the judges' shuffle and withholding | 4 | 4b |
| `admit` | the admission (every unit granted at once) | 5 | 5a, 5d |
| `lone` | the lone start (a lone unit waits) | 5 | 5e |
| `commit` | the commit rule | 5 | 5f |
| `reserve` | reservations (each start takes `min(cap, budget + extra - spent)`, blind to what running units hold) | 6 | 6a |
| `held` | the held-run refusals | 8 | 8d |
| `stop_decides` | the decision of held runs at Stop (they stay open) | 8 | 8e |
| `worker_loop` | the flow's loop rules (a worker's calls are not counted) | 11 | 11a, 11b |
| `stage_loop` | the run's loop rules (a stage's calls are not counted) | 11 | 11d |

At unit level, `never_overspends` fails when reservations are removed, and `admit_decide_cases` when the peaks so far are ignored.

### 6.5 Baseline

Each milestone runs its own tests; the whole baseline runs once, at the end of the build (the owner's decision of 2026-12-25). A milestone ends with the unit tests of the modules it touched (`cargo test -p ade-core <filter>`, with debug info off where memory is short), its own e2e runs and `-Mutate` for each switch it added, for a window milestone `npm test`, the typechecks and its own views at three sizes in both languages, and the hidden-character scan; its Done-when names these. The end of the build runs once, on a machine with nothing else building or browsing, until green:
- the final baselines of step 6, the document-projects build and (with the default order) the language build, as their notes record them, `tests/e2e-pipeline.ps1` among them unchanged, run with `ADE_ADMIT_FAKE` set to ample memory (pipelines pass through the admission and the held-run changes);
- `npm test` (with `tests/flow.test.mjs`);
- `cargo test -q -j 1 --offline --workspace -- --test-threads=1`;
- `node tests/ui-layout.mjs` with the new views; `node tests/ui-keys.mjs`;
- `node tests/probe-flow.mjs` (P1, P4 replayed with the recorded figures), and the project's full suites' peaks recorded once as an appendix to E1;
- `powershell -File tests/e2e-flow.ps1 -Scratch <dir>` with every run and every `-Mutate`;
- `tests/gui-smoke.ps1`;
- the hidden-character scan of `ade/`: 0.

---

## 7. Milestones, in order

**Rules for every milestone.**
- Edit only the files listed for it, in its lane (§0.9); the shared files in place only.
- New fields of stored records are optional (`serde(default)`); old runs, tasks and plans load.
- No new crate and no new feature (F7); nothing is downloaded.
- Text follows §3.7; constants follow §2.10.
- Heavy steps take the machine lock (§0.9).
- Record what was built, the deviations, the test counts and the probes' answers in `docs/flow-notes.md`, one section per milestone.
- A window milestone is done when its views of `tests/ui-layout.mjs` report "Findings: none" with their `MUST_SEE` at 1080×660, 1280×720 and 1440×900 in zh-CN and en, `tests/flow.test.mjs` and its `tests/ui-keys.mjs` cases are green, every surface was checked by keyboard only with the hostile strings, and its screenshots exist.

**MW.0 Rules and measuring (core lane).**
- Files: `crates/ade-core/flow-rules.json` (new), `crates/ade-core/src/flowrules.rs` (new: the loader, the merge, the range constants), `crates/ade-core/src/job.rs` (`peak_bytes`), `crates/ade-core/src/checks.rs` (the account argument; the peak at a check's end), `crates/ade-core/src/admit.rs` (new: available memory, commit left and the peaks ledger only), `crates/ade-core/src/lib.rs` (`pub mod flowrules; pub mod admit;`, loading at start, the audit lines, the peak read in `on_host_exit` by kind, the account at its two `checks::run` calls), `crates/ade-core/src/stopgate.rs` (the account at its `checks::run` call, no ticket), `crates/ade-core/messages.json` (Appendix A in `core` with its kinds and `nest`, in `pending.added`, and the new samples), `src-tauri/src/main.rs` (`flow_rules`), `tests/probe-flow.mjs` (new), `docs/flow-notes.md` (new).
- Done when: `rules_load_and_overlay`, `peak_bytes_grows_with_the_job`, `check_attaches_its_job` (its ledger half), `peaks_written_at_end` and msg.rs's registry tests pass; P1 and P4 are recorded as E1 and E4 and their figures written into `flow-rules.json`, with the machine lock's memory figure in `docs/flow-notes.md`.

**MW.1 Admission (core lane).**
- Files: `crates/ade-core/src/admit.rs` (the two rules, the lone start, owners' turns, estimates, the service, `wait`, `Ticket::attach`), `crates/ade-core/src/checks.rs` (attach), `crates/ade-core/src/runs.rs` (the runtime resolved and the wait in `start_stage`; `Task.ticket` filled; tickets around the check batches of Prepare, verify and the clean room, with their `cancelled`), `crates/ade-core/src/pipeline.rs` (`Attempt.waited_ms`; `Event::StageRuntime` stamps `started_ms`; a stage stopped before it started is charged nothing; its tests' `Attempt` literals), `crates/ade-core/src/lib.rs` (`UiEvent::Admission`, `admission`, `admit_force`, `Task.ticket`, `Task.job` as `Arc<Job>`, a stage's `run_check` attached to its ticket, `ADE_ADMIT_FAKE`), `src-tauri/src/main.rs`, `crates/ade-core/src/bin/ade-headless.rs` (`--admit-fake`), `docs/flow-notes.md`.
- Done when: `admit_decide_cases`, `estimates_cases`, `wait_cancelled`, `ticket_held_until_exit`, `check_attaches_its_job`, `stage_start_waits_for_admission`, `stage_run_check_charged_to_ticket` and `check_batches_hold_tickets` pass; `tests/e2e-pipeline.ps1` passes unchanged with `ADE_ADMIT_FAKE` set to ample memory; one more pass of it with the built-in rules and the real readings is recorded in `docs/flow-notes.md` (its waits and lone starts; information only, its check 30 may fail there).

**MW.2 The plan as data (core lane).**
- Files: `crates/ade-core/src/flow.rs` (new: types, the field table, reading in steps, `resolve`, `validate`, `check_owns`, `forecast`, `parse_output`), `crates/ade-core/flows/*.json` (new: five templates), `crates/ade-core/src/flows.rs` (new: `FlowProposal`, templates, `PLANNER_ROLE`, `flow_validate`, `flow_plan_start`, `flow_from_template`, `flow_proposals`, `flow_proposal_decide` for reject and revise, the no-plan note), `crates/ade-core/src/prompt.rs` (`flow_propose` and its schema, the planner block, `ToolsIn.flow_plan`, the fixture's `flow_plan` run), `crates/ade-core/src/policy.rs` (`flow_propose`; the `Filesystem` literal), `crates/ade-core/src/manifest.rs` (`Manifest.flow`, `Manifest.flow_plan`, `Filesystem.only`, its literals), `crates/ade-core/src/caps.rs`, `crates/ade-core/src/taskctl.rs` (their `Manifest` literals only), `crates/ade-core/src/memory.rs` (`PROMPT_TAGS`), `crates/ade-core/src/host.rs` (its `ToolsIn` literal and tool count), `crates/ade-core/src/lib.rs` (`Rpc::FlowPropose`, `NewTask.purpose` `flow_plan`, the planner's role copy, `UiEvent::FlowProposal`, its `Manifest` literal), `src-tauri/src/main.rs`, `crates/ade-core/src/bin/ade-headless.rs`, `tests/fixtures/flow/**`, `tests/fixtures/app-tools.json`, `tests/adapter-framing.test.mjs` (the schema case), `tests/fake-flow.mjs` (new), `tests/e2e-flow.ps1` (new: run 1 without its start), `docs/flow-notes.md`.
- Done when: `parse_plan_cases`, `resolve_cases`, `validate_cases`, `templates_valid_anywhere`, `owns_overlap_cases`, `forecast_cases`, `parse_output_cases`, `propose_only_with_purpose`, `propose_limits`, `flow_planner_tools`, `planner_no_plan_noted`, `template_filled` and `flow_propose_schema_round_trip` pass; run 1 (1a, 1b, 1e) passes on three runtimes; the registration check is green for WW.1's wrappers.

**WW.1 Composer and plan sheet (window lane).**
- Files: `src/flow.ts` (new), `src/flow.css` (new), `src/views/FlowGraph.tsx` (new), `src/views/FlowSheet.tsx` (new), `src/views/Home.tsx` (the fourth mode tab and the composer switch), `src/views/Pipeline.tsx` (the flow composer), `src/views/Plan.tsx` (「用工作流开始」, the busy rule, the item's flows: a prop to `ItemPanel` and the button), `src/views/Project.tsx` (passes `onStartItemFlow`), `src/App.tsx` (`onStartItemFlow`, with `project` and `n` set as the pipeline's route sets them; the sheet's host; its status-bar item), `src/views/Task.tsx` (the planner step's 「打开计划单」 and the no-plan note's actions), `src/api.ts`, `src/state.ts` (`ComposeMode`), catalogs, `src/i18n/params.ts`, `src/dev/mock.ts`, `src/dev/flow-gallery.tsx` (new), `src/main.tsx` (the gallery route), `tests/flow.test.mjs` (new), `tests/controls.test.mjs` (`FIRST`, `flowKeys()`), `tests/ui-state.test.mjs`, `tests/ui-layout.mjs`, `tests/ui-keys.mjs`, `package.json` (`test`), `docs/ui/50`, `51`.
- Done when: the views `flowcompose`, `flowsheet`, `flowedit`, `flowinvalid`, `flowstale`, `flowtainted`, `flowrevising`, `flownoplan`, `flowdeep` meet the window rule; the graph's and the sheet's key cases pass; `docs/ui/50` and `51` exist.

**MW.3 The engine with readers (core lane).**
- Files: `crates/ade-core/src/flow.rs` (`step`, states, `grade` for reports, actions, `flow_mirror_walk`), `crates/ade-core/src/flows.rs` (the store, the driver, effects, workers, inputs, the reader gate, verdicts, the read tree and Prepare, `recover_flows` and `keep_trees`, the commands of §3.4 but those of patches and apply; a worker's loop rules with its loop state per task, its `Looped` end and its compaction brief, D23), `crates/ade-core/src/lib.rs` (`FlowCtx`, `WorkCtx`, `Task::plain()`, `build_manifest`'s branch, the worker's `init`, `Rpc::FlowInputs`, `Rpc::FlowSubmit`, the branches of §2.7, the asked-read rule, the flow UI events, `Status.unloaded_flows`; a worker's `batch` and `compacted` requests sent to the flow instead of stopgate, with its call views, results, compaction events and the user's messages to it, `stop_as`), `crates/ade-core/src/taskctl.rs` (the lock, the flow arm of `limit_reached`, `plain()`), `crates/ade-core/src/stopgate.rs` (the plain gate off for workers, `foreign_of`; `carried` shared, the call view taken from evidence.rs), `crates/ade-core/src/evidence.rs` (the call view, `loop_note`'s way out, `loop_what`, and their cases), `crates/ade-core/src/caps.rs` (the reader grade), `crates/ade-core/src/policy.rs` (§3.3), `crates/ade-core/src/prompt.rs` (`flow_inputs`, the six submit tools, the worker block, `ToolsIn.flow`, the fixture's worker run), `crates/ade-core/src/host.rs` (its literal and count), `crates/ade-core/src/runtimes.rs` (`Source::Node`, `asks_every_call`), `crates/ade-core/src/pipeline.rs` (`quote_into`, `user_line`, `HOW_TO_READ`, `block_path` `pub(crate)`; `stage_stop` and `submission_gate` take their maximum), `crates/ade-core/src/ledger.rs` (flow units out of the metrics), `crates/ade-core/src/worktree.rs` (`check_name`), `crates/ade-core/src/runs.rs` (`recover_runs`' keep set from `flows.keep_trees()` only), `crates/ade-core/evidence-rules.json` (`read_range` only), `crates/ade-core/runtimes/opencode.json` (`asks_every_call` only), `src-tauri/src/main.rs`, `crates/ade-core/src/bin/ade-headless.rs`, `tests/fake-flow.mjs`, `tests/e2e-flow.ps1`, `tests/fixtures/app-tools.json`, `tests/fixtures/flow-mirror.json`, `docs/flow-notes.md`.
- Done when: `step_cases` (reader parts), `never_overspends`, `never_more_than_planned`, `restart_cases`, `grade_cases` (reader parts), `flow_mirror_walk`, `check_name_accepts_flow_trees`, `stage_stop_takes_its_maximum` and the `flows.rs`, `lib.rs`, `prompt.rs`, `policy.rs`, `caps.rs`, `ledger.rs` and `evidence.rs` rows of §6.1 pass (`judge_inputs_blind` on report candidates); e2e runs 1 (whole), 2, 5, 6, 7 (7a, 7b), 8a, 8b, 9, 10 and 11 (11a to 11c) pass on the runtimes named; P2 and P3 recorded; the mutations `sha_bind`, `typed_outputs`, `anchors`, `coverage` (its run 2 part), `admit`, `lone`, `commit`, `reserve` and `worker_loop` are killed.

**WW.2 The flow view (window lane).**
- Files: `src/views/FlowView.tsx` (new), `src/views/Sheet.tsx` (new: the conversation sheet and `useModal` moved from Run.tsx), `src/flow.ts`, `src/flow.css`, `src/views/FlowGraph.tsx`, `src/views/Chrome.tsx` (`FlowRow`, nested workers and held runs, `runsOf`, the memory-wait tone), `src/views/Home.tsx` (the strip), `src/views/Inspector.tsx` (the flows section), `src/views/Task.tsx` (a worker's pane, the task's kind given to its compaction divider), `src/views/Evidence.tsx` (`CompactedDivider`'s line for a worker's compaction brief, D23), `src/views/Run.tsx` (the memory wait on the stage node and the head; the moved sheet), `src/views/Controls.tsx` (the hint line), `src/App.tsx` (the route; the waiting list; the counts; the status-bar items; learning workers' task records; the attention request), `src/layout.ts` (`ViewKind` `flow`), `src/runinfo.ts` (`memoryWait`), `src/runtimes.ts` (`CHOICE_SOURCE_KEYS`), `src/api.ts` (`ChoiceSource`; `WorkEnd` `looped` with its signal), `src/state.ts`, catalogs (with the 22 keys of B.6), `params.ts`, `mock.ts`, the gallery, tests (`tests/controls.test.mjs`'s registrations and pinned text, `tests/run-info.test.mjs`), `tests/ui-layout.mjs` (the views and the workflow matchers), `tests/ui-keys.mjs`, the glossary (`docs/i18n/glossary.md`, `tests/i18n/glossary.json`; with the order "before", the line goes to I§7.5's table instead), `docs/ui/52`, `53`, `54`, `57`.
- Done when: the views `flowrun`, `flowmemory`, `flowneeds`, `flowdecide`, `flowoverlap`, `flowbudget`, `flowreport`, `flowclosed`, `flowrestart`, `flownarrow`, `flowsidebar`, `flowmany`, `flowworker`, `flowunloaded`, `flowrulesfb`, `runmemory`, `ultracard` meet the window rule, `flowneeds` with the looped finder's end and cause and `flowworker` with its carried loop note (D23); the board's, the decide card's, the memory lane's and the run view's key cases pass; `ultracode_texts_name_claude_code` passes; `docs/ui/52`, `53`, `54`, `57` exist.

**MW.4 Writers, merge, verify, the decision (core lane).**
- Files: `crates/ade-core/src/pipeline.rs` (§2.7's row but MW.1's and MW.5's parts; its tests' literals; the mirror walk), `crates/ade-core/src/runs.rs` (§2.7's row but MW.1's and MW.5's parts; its tests' literals), `crates/ade-core/src/policy.rs` (`write_rule` and `filesystem.only`), `crates/ade-core/src/worktree.rs` (`apply_in_tree`), `crates/ade-core/src/flow.rs` (writers, map of writers, merge, verify, `grade`, `check_apply`, Stop's decisions), `crates/ade-core/src/flows.rs` (held runs, `run_changed`, the baseline, merge, verify, apply, keep, discard, `flow_patch`, `flow_patch_file`), `crates/ade-core/src/plan.rs` (`Item.flows`, busy), `crates/ade-core/src/lib.rs` (`ChecksFor::Flow`; `StageCtx.only` into the manifest; a stage's `batch` and `compacted` requests sent to the run instead of stopgate, with its call views, results, compaction events and the user's messages to it, D23), `src-tauri/src/main.rs`, `crates/ade-core/src/bin/ade-headless.rs` (its tests' literals; the flags), `tests/fixtures/flow/repo/**`, `tests/fixtures/pipeline-mirror.json`, `tests/fake-flow.mjs`, `tests/e2e-flow.ps1`, `README.md` (a section on workflows), `docs/anti-laziness-spec.md` (rewritten where D23 changes it, to say what D23 built: S6§4.9's `loops_per_100` line, which now counts stages' loops; §4.11's "Plain tasks only"; §5.3's cause kinds, which gain `loop`; §5.5's divider line, which a worker and a stage draw with `ev.compacted.brief.rules`; §8 limit 19's interrupt, which a worker and a stage meet as an end; §8 limit 22), `docs/flow-notes.md`.
- Done when: the `runs.rs` and `pipeline.rs` rows of §6.1 but `lanes_beyond_two`, `apply_in_tree_disjoint`, `apply_in_tree_refuses_overlap`, `write_outside_only_refused`, `step_cases`' writer parts, `grade_cases` and `check_apply_cases` pass; e2e runs 3, 7c, 8c to 8e and 11d pass on the runtimes named; P5 recorded; `tests/e2e-pipeline.ps1` passes unchanged with `ADE_ADMIT_FAKE` set to ample memory; those passages of step 6's spec say what D23 built; the mutations `shared_baseline`, `owns`, `held_base`, `held`, `stop_decides` and `stage_loop` are killed.

**MW.5 Best-of-N and judging changes (core lane).**
- Files: `crates/ade-core/src/pipeline.rs` (`resolve_lanes` over `lanes_extra`; `validate_new_run`'s lane count and names), `crates/ade-core/src/runs.rs` (the lane loop of `start_run`), `crates/ade-core/src/flow.rs` (ranking, the inline judge, Choose), `crates/ade-core/src/flows.rs` (candidates' pages, the rotation, the panel), `tests/e2e-flow.ps1`, `tests/fake-flow.mjs`, `docs/flow-notes.md`.
- Done when: `lanes_beyond_two`, `judge_inputs_blind` and `step_cases`' best-of parts pass; e2e run 4 passes; the mutations `core_first`, `blind` and `coverage` (its run 4 part) are killed.

**WW.3a The decision, shared (window lane).**
- Files: `src/views/PatchDecision.tsx` (new: the patch read with its race guard and pages, the HEAD-moved card, the too-large and load-failed states, the flag ticks, the apply, keep and discard dock with its force and taint ticks and focus rules; props for the source of the patch, the actions, the branch, the drafts' key and the sentences that name the subject, and a slot for what only a run has: rework, reverify, the lane label, the config card), `src/views/Run.tsx` (`DecideView`, `VerdictCard` and `ActionBar` draw `PatchDecision`, nothing visible changed), the assertions of `tests/run-info.test.mjs` and `tests/ui-state.test.mjs` that read that code in Run.tsx (re-pointed to the new file).
- Done when: every `rv=decide` view of `tests/ui-layout.mjs` reports "Findings: none" unchanged, and `tests/run-info.test.mjs` and `tests/ui-state.test.mjs` pass.

**WW.3 Writers, lanes, the decision (window lane).**
- Files: `src/views/FlowView.tsx` (write, best-of, merge and verify cards; the lane table; the decision through `PatchDecision`; the walkthrough and the ledger, a looped attempt's end with its cause), `src/views/Run.tsx` (the held-run banner and the hidden actions: one hook; an attempt's end through `endText` at its five `END_TEXT` sites, and the `loop` edge's clipped path and tooltip, D23), `src/views/Task.tsx` (a stage's compaction divider told its kind, D23), `src/runinfo.ts` (`laneName` A to N, `LANE_HUES`; the held-run actions in `runActions`; held words in `runPhase` and `groupPhase`; the brief's input name and words; `causeText` and `EVIDENCE_CAUSES` gain `loop`, and `endText` and `CAUSE_PATH_CHARS` are new, with `END_TEXT` typed `Record<Exclude<EndReason, 'looped'>, string>` under the order "before", D23), `src/views/Compare.tsx` (lane letters from `laneName`; a held group's banner; an attempt's end through `endText`, D23), `src/views/Chrome.tsx` (held groups), `src/flow.ts`, `src/flow.css`, `src/api.ts` (`Cause` `loop`, `EndReason` `looped`, `Attempt.looped`), `src/state.ts`, catalogs, `params.ts`, `mock.ts`, the gallery, tests, `tests/ui-layout.mjs`, `tests/ui-keys.mjs`, `docs/ui/55`, `56`.
- Done when: the views `flowchoose`, `flowmerge`, `flowdecision`, `flowdecideheld`, `flowdecidemoved`, `flowdecidered`, `runheld`, `compareheld` meet the window rule, `runheld` with its `loop` edge and its looped review's end and cause (D23); `tests/run-info.test.mjs` passes with the held-run actions, the `loop` cause and `endText`; `docs/ui/55` and `56` exist.

**— cut line —**

**MW.6 Loops and chains (core lane).** `flow.rs`, `flows.rs`, `pipeline.rs`: `loop {body, until: quiet_rounds|checks_pass, max_rounds}`; `write.from` (`Spec.at` set to another writer's head, and the chain rule of §4.3 relaxed for exactly that writer); a fixer writer at a failed verify's head.

**MW.7 Rerun with an edited plan (core lane).** `flow.rs`, `flows.rs`: an instance's key is the sha256 of its resolved node, item, inputs' sha256s, tree commit, role definition, runtime, model and effort; `flow_rerun(id, plan, sha)` copies outputs whose key is unchanged; `flow_rerun_preview` lists reused and rerun instances with the worst-case difference.

**MW.8 Pipelines and best-of-2 as templates (core lane).** `runs.rs`, `pipeline.rs`, `flows.rs`: `start_run` from the composer becomes a one-writer flow (or a two-lane `best_of`); `tests/e2e-pipeline.ps1` passes through that path.

**MW.9 Shedding (core lane).** `admit.rs` (`CreateMemoryResourceNotification`, feature `Win32_System_Memory`), `flows.rs`: under the low signal, interrupt the youngest reader at its turn end and hold it; resume it when the high signal comes.

**WW.4 Compare N, resume preview, templates in settings (window lane).** `Compare.tsx` over N lanes; the resume preview sheet; a templates list in the project's settings.

---

## 8. Known limits and open items

**Limits of what ships**

1. **Writers need git and the stage grade**: Claude Code and pi today (F5); readers also run on OpenCode, once its read ranges and its asks-every-call fact are data (F31, F32).
2. **Each writer installs its own tree** (its run's setup, with the plan's hosts); N writers are N installs, which the admission serializes on this machine.
3. **Memory estimates are per runtime and kind of task**, not per version, model or project; the first runs use the cold-start figures; a unit that grows past its estimate is not stopped (no shedding until MW.9).
4. **"Peak so far" is not current use**: a unit that shrank is assumed to have less room to grow than it may take (P4).
5. **What the user starts never waits**: their tasks and everything inside them (their `run_check`, step 6's checks at their stops) and the document-projects item runner's tasks; starting them during a flow can take memory below the reserve, which the memory lane shows.
6. **On this machine, one unit at a time is the steady state**: with the built-in figures a second Claude Code unit needs about 1.6 GB available, which readings here reach only at times (H1); a lone unit starts short of physical memory (`admit.alone: start`) and may page; best-of-2's lanes take turns when memory is short (Q3).
7. **Merging needs disjoint owned paths**: a change every writer needs (a lockfile) belongs to one writer; semantic conflicts show only as failing checks in the verify; a writer with a test stage writes tests only inside its owned paths.
8. **No writer builds on another's change** until MW.6: every writer starts at the flow's base.
9. **Judges are models**: they choose only among candidates of the best core grade; a rubric failure is amber.
10. **Reports are unchecked**: the core checks that a report was handed in and that its writer read its inputs, nothing it says; citations in reports are a later step.
11. **Readers' trees are not rescanned**: the reader grade refuses writes on every admitted runtime; OpenCode's sub-agents depend on P2.
12. **Workers are unattended**: no question reaches the user mid-run; the planner alone is attended.
13. **Writers' stages keep the run engine's caps**: their turns and minutes are the kind's, their effort the role's default; a writer's agent sets its budget, rounds, runtime and model.
14. **The typical spend needs history** (`forecast.min_samples` workers of the same kind, runtime, model and effort); until then only the worst case shows.
15. **Subscription sign-ins** cap turns and minutes, not money.
16. **Resume reruns interrupted workers from the start**; their conversations and their loop counts are lost, as stages' are (D23).
17. **One final change per flow.**
18. **No `loop` nodes, chains or fixers until MW.6; no rerun with edits until MW.7.** (Step 6's loop rules are D23's and ship above the cut line.)
19. **Two lanes at a time in Compare** until WW.4; a best_of's detail lists every lane.
20. **ACP agents declared `observe`** (Codex, Gemini, Goose) can run no worker until their entries change.
21. **Reader units are left out of step 6's reliability metrics.**
22. **A loop is told once, then ended** (D23): a worker or a stage that loops gets step 6's note at the first signal and is ended at the second, never paused for the user. On a runtime without batch context (pi, OpenCode) the note waits for the next push or nudge, so a loop inside one long turn ends without the note having reached it (as S6§8 limit 19 says for plain tasks). The paging rule ends a worker or a stage that reads one file twice `limits.loop_paging` times in a row (24 with step 6's built-in rules), however long the file; its note at the first signal tells it to search instead. `same_failure` ends a stage that runs one check or command `2 × loop_same_failure` times with the same failing output, other calls in between included (6 at step 6's standard level, 4 at strict), where a plain task would get a card. A looped tester or reviewer is not tried again: its run goes on as after any attempt of its kind that handed in nothing (§4.7).

**Open items for the build** (each recorded in `docs/flow-notes.md`)

- P1 to P5 (§0.7); P1's and P4's figures replace the cold-start data and the reserves.
- With the default order, 6.C4's `Status.limits` exists: `flow_rules()` stays the window's source for flow limits; `Status.limits` may carry them later.
- Step 6's fix stage and the names it leaves in the † files (§0.9).

---

## 9. References

**Reader maps** (the session's scratch folder `C:/Users/ADMINI~1/AppData/Local/Temp/claude/s/164978556719/scratchpad/wfspec/`, not files of the project): [M:field] `map-field.md` (products, patterns, failure modes, small machines; sources tagged verified, secondary or uncertain); [M:engine] `map-engine.md` (the pipeline and run engine as built, its limits, its extension points); [M:runtime] `map-runtime.md` (what a worker needs from the runtime layer and the controls; ultracode end to end).

**Web sources the field map read** (2026-12-25; as it records them):
- Orca: https://orca.dev/docs/cli/orchestration ; https://github.com/stablyai/orca
- Claude Code: https://code.claude.com/docs/en/workflows.md ; https://code.claude.com/docs/en/agents.md ; https://claude.dev/blog/a-harness-for-every-task-dynamic-workflows-in-claude-code/
- Devin: https://docs.devin.ai/work-with-devin/dynamic-workflows ; Cognition, https://cognition.com/blog/multi-agents-working
- Patterns and failures: https://arxiv.org/abs/2407.21787 (repeated sampling), https://arxiv.org/abs/2404.18796 (judge panels), https://arxiv.org/abs/2404.13076 (self-preference), https://arxiv.org/abs/2601.13295 (CooperBench), https://arxiv.org/html/2604.03551v2 (AgenticFlict), https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents
- Memory: https://manpages.debian.org/testing/parallel/parallel.1.en.html (`--memfree`); https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-jobobject_extended_limit_information ; https://learn.microsoft.com/en-us/windows/win32/api/memoryapi/nf-memoryapi-creatememoryresourcenotification

**Project documents**: `docs/pipeline-spec.md` (PS), `docs/controls-spec.md` (C), `docs/runtime-spec.md` (R), `docs/anti-laziness-spec.md` (S6), `docs/document-projects-spec.md` (DP), `docs/i18n-spec.md` (I), `docs/host-protocol-v2.md`.

---

## Appendix A. Core message codes

Every code this step adds to `crates/ade-core/messages.json` (`core`), with its arguments, its zh-CN text and its en text. Argument kinds: `str` and `int`; `list`, a list the window joins in the user's language; `msg`, another code rendered in its place (the registry's `nest` names the codes it may hold). The window's key is `core.` and the code. `node`, `ref`, `a`, `b`, `id`, `key`, `path`, `role`, `runtime`, `model`, `check`, `name`, `head`, `host`, `value`, `at`, `detail`, `budget`, `worst`, `min`, `max` of ranges given as text, and `money` amounts are data, shown as plain text; `want`, `got` are output-kind ids shown through `flow.output.<id>.name`; `kind` a node-kind id shown through `flow.node.kind.<id>`; `stage` a stage-kind id shown through `flow.stage.<id>`; `field` a field id shown through `flow.field.<id>`. MW.0 adds one `samples` entry for every argument name the registry lacks (today `why`, `node`, `ref`, `list`, `want`, `got`, `budget`, `kind`, `a`, `b`, `check`, `worst`, `need`, `free`, `reserve`, `commit`, `head`, `name`, `value`, `at`, `calls`). An en text that counts things uses an ICU plural. In zh-CN a number and its measure word are joined by a no-break space in the catalogs; the table shows a plain space.

| Code | Arguments | zh-CN | en |
|---|---|---|---|
| `flow.rules.fallback` | `why: msg` (nest: `flow.rules.syntax`, `flow.rules.type`, `flow.rules.unknown`, `flow.rules.range`) | 数据目录里的工作流规则没有用上，使用内置规则：{why} | The workflow rules in the data folder were not used; the built-in rules apply: {why} |
| `flow.rules.syntax` | `detail: str` | 不是有效的 JSON：{detail} | It is not valid JSON: {detail} |
| `flow.rules.range` | `key: str`, `min: str`, `max: str` | 「{key}」要在 {min} 到 {max} 之间 | {key} must lie between {min} and {max} |
| `flow.rules.type` | `key: str` | 「{key}」的类型不对 | {key} has the wrong type |
| `flow.rules.unknown` | `key: str` | 不认识「{key}」这一项 | {key} is not a known setting |
| `flow.plan.empty` | | 计划里没有步骤 | The plan has no steps |
| `flow.plan.nodes_max` | `n: int`, `max: int` | 计划有 {n} 步，最多 {max} 步 | The plan has {n, plural, one {# step} other {# steps}}; at most {max, plural, one {# is} other {# are}} allowed |
| `flow.plan.version` | `version: int`, `max: int` | 计划的版本是 {version}，这一版最多认识到 {max} | The plan is version {version}; this version reads up to {max} |
| `flow.plan.type` | `at: str` | 计划里「{at}」的类型不对 | {at} in the plan has the wrong type |
| `flow.plan.kind` | `node: str`, `value: str` | 步骤「{node}」的类型「{value}」不存在 | Step {node} has the kind {value}, which does not exist |
| `flow.plan.id` | `id: str`, `max: int` | 步骤名「{id}」只能用小写字母、数字、- 和 _，最多 {max} 个字符 | The step name {id} may hold only lower-case letters, digits, - and _, at most {max, plural, one {# character} other {# characters}} |
| `flow.plan.duplicate` | `id: str` | 有两个步骤都叫「{id}」 | Two steps are named {id} |
| `flow.plan.unknown_key` | `node: str`, `key: str` | 步骤「{node}」里有不认识的「{key}」 | Step {node} has an unknown field {key} |
| `flow.plan.unknown_ref` | `node: str`, `ref: str` | 步骤「{node}」引用的「{ref}」不存在 | Step {node} refers to {ref}, which does not exist |
| `flow.plan.cycle` | `list: list` | 这几步互相等待，永远开始不了：{list} | These steps wait for each other and can never start: {list} |
| `flow.plan.input_kind` | `node: str`, `ref: str`, `want: str`, `got: str` | 步骤「{node}」需要{want}，但「{ref}」交出的是{got} | Step {node} needs {want}, but {ref} hands on {got} |
| `flow.plan.nested` | `node: str` | 步骤「{node}」在逐项里又套了逐项，这一版不支持 | Step {node} puts a for-each inside a for-each, which this version does not support |
| `flow.plan.chain` | `node: str`, `ref: str` | 步骤「{node}」要接着「{ref}」的改动做，但这一版里每个改代码的步骤都从工作流开始时的代码做起，看不到别的步骤的改动：让一个步骤把两件事都做了，或者让它们各改各的路径、最后合并 | Step {node} builds on the change of {ref}, but in this version every step that changes code starts from the code at the workflow's start and never sees another step's change: let one step do both, or let each change its own paths and merge them |
| `flow.plan.range` | `node: str`, `field: str`, `min: str`, `max: str` | 步骤「{node}」的{field}要在 {min} 到 {max} 之间 | In step {node}, {field} must lie between {min} and {max} |
| `flow.plan.top_range` | `field: str`, `min: str`, `max: str` | 计划的{field}要在 {min} 到 {max} 之间 | The plan's {field} must lie between {min} and {max} |
| `flow.plan.text_range` | `field: str`, `max: int` | 计划的{field}要有 1 到 {max} 个字符 | The plan's {field} needs 1 to {max, plural, one {# character} other {# characters}} |
| `flow.plan.budget` | `budget: str`, `max: str` | 预算上限 {budget} 超过了允许的 {max} | The budget cap {budget} is above the allowed {max} |
| `flow.plan.unit_over_budget` | `node: str` | 步骤「{node}」一个 agent 的花费上限就超过了整个预算 | One agent of step {node} may spend more than the whole budget |
| `flow.plan.role_unknown` | `node: str`, `role: str` | 步骤「{node}」的角色「{role}」不存在 | Step {node} names the role {role}, which does not exist |
| `flow.plan.role_unfit` | `node: str`, `role: str`, `kind: str` | 角色「{role}」不适合「{kind}」这一类步骤（步骤「{node}」） | The role {role} does not fit a {kind} step (step {node}) |
| `flow.plan.stage_role_unfit` | `node: str`, `stage: str`, `role: str` | 步骤「{node}」里，角色「{role}」做不了这一步：{stage} | In step {node}, the role {role} cannot do this stage: {stage} |
| `flow.plan.role_phase` | `node: str`, `role: str` | 当前阶段不允许角色「{role}」（步骤「{node}」） | The current phase does not allow the role {role} (step {node}) |
| `flow.plan.writer_field` | `node: str`, `field: str` | 步骤「{node}」是一条流水线，不能在计划里设置「{field}」：它的每一步自己决定 | Step {node} is a pipeline, and {field} cannot be set for it in the plan: each of its stages decides it |
| `flow.plan.phase_edit_none` | `node: str` | 当前阶段不允许改文件，而步骤「{node}」会改代码 | The current phase allows no file changes, and step {node} changes code |
| `flow.plan.phase_edit_ask` | `node: str` | 当前阶段每次改文件都要你批准，而工作流里改代码的步骤无人值守：步骤「{node}」的修改都会被拒绝 | The current phase asks you before every file change, and a workflow's changing steps run unattended: every change of step {node} would be refused |
| `flow.plan.host` | `host: str` | 联网白名单里的「{host}」不是有效的域名 | {host} in the network list is not a valid host name |
| `flow.plan.hosts_max` | `max: int` | 联网白名单最多 {max} 个域名 | The network list holds at most {max, plural, one {# host} other {# hosts}} |
| `flow.plan.runtime_unfit` | `node: str`, `runtime: str`, `why: msg` (nest: the codes `caps::meets` returns) | 步骤「{node}」不能用 {runtime}：{why} | Step {node} cannot run on {runtime}: {why} |
| `flow.plan.model_unknown` | `node: str`, `model: str` | 步骤「{node}」的模型 {model} 现在不能用 | Step {node} names the model {model}, which is not ready |
| `flow.plan.effort` | `node: str` | 步骤「{node}」要的思考强度高于它的角色允许的 | Step {node} asks for more effort than its role allows |
| `flow.plan.reads_unrecorded` | `node: str`, `runtime: str` | 步骤「{node}」要引用读过的行，但 Secure ADE 记不下 {runtime} 读了哪些行：换一个 agent | Step {node} must cite lines it has read, but Secure ADE cannot record which lines {runtime} reads: choose another agent |
| `flow.plan.same_vendor` | `node: str` | 评判「{node}」和被评判的出自同一家，而规则要求换一家 | Judge {node} is the same vendor as what it judges, and the rules require another |
| `flow.plan.owns_missing` | `node: str` | 步骤「{node}」会改代码，要写明它只能改哪些路径 | Step {node} changes code and must name the paths it may change |
| `flow.plan.owns_shape` | `node: str`, `path: str` | 「{path}」要么是一个文件，要么是以 /** 结尾的目录（步骤「{node}」） | {path} must be a file or a folder ending in /** (step {node}) |
| `flow.plan.owns_overlap` | `a: str`, `b: str`, `path: str` | 步骤「{a}」和「{b}」都可能修改「{path}」，而它们的改动要合在一起 | Steps {a} and {b} may both change {path}, and their changes are combined |
| `flow.plan.owns_outside_role` | `node: str`, `path: str` | 步骤「{node}」的角色不能改「{path}」 | The role of step {node} may not change {path} |
| `flow.plan.owns_in_map` | `node: str` | 步骤「{node}」是逐项修改：每一项只能改它自己的路径，这里不能另写路径 | Step {node} changes each item: each one may change only its item's own paths, so the step names none of its own |
| `flow.plan.check_unknown` | `node: str`, `check: str` | 步骤「{node}」用的检查「{check}」项目里没有 | Step {node} uses the check {check}, which the project does not have |
| `flow.plan.needs_git` | `node: str` | 这个文件夹没有 git：步骤「{node}」要改代码或合并，需要 git | This folder has no git: step {node} changes or merges code, which needs git |
| `flow.plan.one_patch` | `list: list` | 一个工作流最后只能交出一份改动，这几步都会交出：{list} | A workflow ends with one change at most; each of these steps ends with one: {list} |
| `flow.plan.unverified` | `node: str` | 合并「{node}」之后要有一步核验 | The merge {node} must be followed by a verify step |
| `flow.plan.tree` | `node: str`, `ref: str` | 步骤「{node}」要读「{ref}」的代码，但「{ref}」没有代码可读 | Step {node} reads the code of {ref}, which has no code to read |
| `flow.plan.prompt` | `node: str`, `max: int` | 步骤「{node}」缺少给 agent 的说明，或者超过 {max} 个字符 | Step {node} has no instructions for its agent, or they exceed {max, plural, one {# character} other {# characters}} |
| `flow.plan.items` | `node: str`, `max: int` | 步骤「{node}」的清单是空的，或者超过 {max} 项 | The list of step {node} is empty or holds more than {max, plural, one {# item} other {# items}} |
| `flow.plan.item_key` | `node: str`, `key: str` | 步骤「{node}」的清单里「{key}」重复了，或者写法不对 | In the list of step {node}, the key {key} is repeated or malformed |
| `flow.plan.stages` | `node: str` | 步骤「{node}」的流水线步骤不对：先「实现」，后面可以加测试和评审 | The stages of step {node} are wrong: implement first; test and review may follow |
| `flow.plan.candidates` | `node: str`, `max: int` | 评判「{node}」的候选不对：要么 2 到 {max} 个同类的结果，要么一份改动 | The candidates of judge {node} are wrong: 2 to {max} results of one kind, or one change |
| `flow.plan.decide` | `node: str` | 「{node}」要你确认的东西还不存在 | What {node} asks you to check does not exist |
| `flow.plan.on_fail` | `node: str` | 步骤「{node}」不能设成失败时跳过 | Step {node} cannot be set to skip when it fails |
| `flow.risk.worst_over_budget` | `worst: str`, `budget: str` | 最坏情况会花 {worst}，超过预算 {budget}：后面的步骤可能要等你加预算 | At worst this spends {worst}, above the budget of {budget}: later steps may wait for more budget |
| `flow.risk.same_vendor` | `node: str` | 评判「{node}」和被评判的出自同一家的模型，可能偏向自己 | Judge {node} uses the same vendor as what it judges and may favour it |
| `flow.risk.coverage` | `node: str`, `runtime: str` | 步骤「{node}」用的 {runtime} 只在它自己要问时才让 Secure ADE 先过目 | On {runtime}, step {node} lets Secure ADE see a call first only when the agent asks |
| `flow.risk.no_checks` | `node: str` | 步骤「{node}」没有检查来判断它的结果 | Step {node} has no check to judge its result |
| `flow.risk.memory` | `node: str`, `need: int`, `free: int`, `reserve: int` | 步骤「{node}」约需 {need} MB 内存；现在可用 {free} MB，其中 {reserve} MB 要留着：别的都不运行时它会单独运行，否则会等内存 | Step {node} needs about {need} MB of memory; {free} MB is free now and {reserve} MB is kept free: it runs alone when nothing else runs, and waits for memory otherwise |
| `flow.risk.signin` | `node: str`, `runtime: str` | 步骤「{node}」的 {runtime} 用订阅登录：金额上限不生效，只限轮数和时间 | Step {node} runs {runtime} signed in with a subscription: the money cap does not apply, only turns and time |
| `flow.risk.shell_ask` | `node: str` | 步骤「{node}」的角色运行命令前要问你，而工作流里没人回答：它的命令都会被拒绝 | The role of step {node} asks before running commands, and nobody answers in a workflow: its commands will be refused |
| `flow.risk.large` | `n: int` | 这个工作流最多会起 {n} 个 agent | This workflow may start up to {n, plural, one {# agent} other {# agents}} |
| `flow.risk.tainted` | | 规划者读过网页内容 | The planner read web content |
| `flow.risk.stale` | | 规划者读过之后，项目又有了变化 | The project changed after the planner read it |
| `flow.proposal.gone` | | 这份计划已经不在了 | This plan is no longer there |
| `flow.proposal.sha` | | 你看到的计划和要开始的不是同一份：请重新检查 | The plan you saw is not the plan that would start: check it again |
| `flow.propose.limit` | `max: int` | 这个规划者已经提交过 {max} 次计划，不能再提交 | This planner has proposed {max, plural, one {# time} other {# times}} and cannot propose again |
| `flow.planner.no_plan` | `calls: int` | 规划者没有交出能用的计划（提交了 {calls} 次） | The planner handed in no usable plan ({calls, plural, one {# try} other {# tries}}) |
| `flow.start.too_many` | `max: int` | 最多同时运行 {max} 个工作流：请等一个结束 | At most {max, plural, one {# workflow runs} other {# workflows run}} at once: wait for one to end |
| `flow.start.item_busy` | | 这个工作项已经有一个流水线或工作流在进行 | This work item already has a pipeline or a workflow in progress |
| `flow.action.state` | | 现在不能这样做 | That cannot be done now |
| `flow.action.node` | `node: str` | 没有「{node}」这一步，或者它现在不能这样处理 | There is no step {node}, or it cannot be handled that way now |
| `flow.action.budget` | `max: str` | 加了以后，总预算会超过 {max} | The total budget would exceed {max} |
| `run.flow_held` | | 这条流水线属于一个工作流：请在工作流里处理 | This pipeline belongs to a workflow: act on it there |
| `flow.apply.sha` | | 要应用的改动和你看到的不是同一份 | The change to apply is not the one you saw |
| `flow.apply.flags` | `list: list` | 还有标记没有确认：{list} | Some flags are not ticked yet: {list} |
| `flow.apply.head` | `head: str` | 工作流开始后，项目多了提交 {head}：确认后才能应用 | The project gained commit {head} after the workflow started: confirm it before applying |
| `flow.apply.red` | | 结果是红色的：要应用，请明确确认 | The result is red: confirm explicitly to apply it |
| `flow.apply.taint` | | 这份改动受过网页内容的影响：请确认后再应用 | This change was influenced by web content: confirm before applying |
| `flow.apply.empty` | | 没有改动可以应用 | There is no change to apply |
| `flow.apply.too_large` | | 改动太大，只能留成分支 | The change is too large to apply: keep it as a branch |
| `flow.apply.busy` | | 项目里还有任务在改文件，或者有检查在运行 | A task is still changing files in the project, or a check is running |
| `flow.apply.config` | `list: list` | 生成这份改动的工作树里，git 设置变了：{list}；接受之后才能应用 | The git settings of the tree this change came from changed: {list}; accept them before applying |
| `flow.merge.conflict` | `node: str`, `list: list` | 合并「{node}」时，这些文件对不上：{list} | Merging {node}, these files did not apply: {list} |
| `flow.merge.missing` | `node: str` | 合并「{node}」需要的一份改动已经不在了 | A change that {node} needs is gone |
| `flow.record.unreadable` | `detail: str` | 记录读不出来：{detail} | The record could not be read: {detail} |
| `flow.activity.read_tree` | | 正在准备只读的代码副本 | Preparing the read-only copy of the code |
| `flow.activity.setup` | | 正在运行准备命令 | Running the setup |
| `flow.activity.baseline` | `check: str` | 正在开始时的代码上运行检查「{check}」 | Running the check {check} on the code at the start |
| `admit.waiting` | `need: int`, `free: int`, `reserve: int` | 约需 {need} MB，现在可用 {free} MB（留出 {reserve} MB） | Needs about {need} MB; {free} MB free now ({reserve} MB kept free) |
| `admit.alone` | `need: int`, `free: int`, `reserve: int` | 就算别的都不运行，可用的 {free} MB 留出 {reserve} MB 后也不够它的 {need} MB：可以关掉别的程序，或者先启动它 | Even with nothing else running, {free} MB is free and {reserve} MB is kept free, short of its {need} MB: close other programs, or start it anyway |
| `admit.alone_started` | `need: int`, `free: int` | 别的都没有在运行，所以它在内存不够时单独启动了（约需 {need} MB，当时可用 {free} MB）：可能会慢 | It started alone, short of memory, because nothing else was running (it needs about {need} MB; {free} MB was free): it may run slowly |
| `admit.commit` | `need: int`, `commit: int`, `reserve: int` | 系统还能提交的内存只剩 {commit} MB，其中 {reserve} MB 要留着，不够它的 {need} MB：现在启动它很可能直接失败 | Only {commit} MB of commit is left and {reserve} MB of it is kept, short of its {need} MB: starting it now would likely fail outright |
| `admit.count` | `max: int` | 已经有 {max} 个在同时运行 | {max, plural, one {# is} other {# are}} already running at once |
| `admit.runtime_count` | `runtime: str`, `max: int` | {runtime} 已经有 {max} 个在同时运行 | {max, plural, one {# agent} other {# agents}} of {runtime} already run at once |
| `flow.template.name` | `max: int` | 模板名要有 1 到 {max} 个字符 | A template name needs 1 to {max, plural, one {# character} other {# characters}} |
| `flow.template.exists` | `name: str` | 已经有叫「{name}」的模板 | A template named {name} already exists |
| `flow.template.invalid` | `name: str`, `why: msg` (nest: the `flow.plan.*` codes) | 模板「{name}」用不了：{why} | The template {name} cannot be used: {why} |
| `task.ctl.flow_locked` | | 工作流的步骤在批准计划时就定好了，运行中不能改 | A workflow step's settings were fixed when its plan was approved and cannot change while it runs |
| `policy.flow.tool` | | 只有工作流里的这一步能用这个工具 | Only this step of a workflow may use this tool |
| `policy.flow.report_in_submit` | | 工作流里的一步用它的提交工具交代结果 | A workflow step hands in with its submit tool |
| `policy.flow.propose_off` | | 只有起草工作流的规划者能提交计划 | Only a workflow planner may propose a plan |
| `policy.flow.background_work` | | 工作流里的一步不在后台做事 | A workflow step does no background work |
| `policy.flow.foreground_agent` | | 工作流里的一步只能在前台用子 agent | In a workflow step, subagents run in the foreground only |
| `policy.flow.outside_owns` | `path: str` | 工作流的这一步只能改它自己的路径，「{path}」不在其中 | This workflow step may change only its own paths, and {path} is not one of them |

Host codes (none in this step).

## Appendix B. UI catalog keys

Every key this step's components use, with its parameters, its zh-CN text and its en text.
- Numbers: `n`, `k`, `done`, `running`, `waiting`, `passed`, `failed`, `mb`, `max`. An en text that counts things with one of them uses an ICU plural; state counts such as `{running} running` are listed with their reason in the test's allow list.
- Names (the text of another key, a core message, or a saved name): `node`, `task`, `name`, `lane`, `a`, `b`, `runtime`, `kind`, `why`.
- Data, shown as plain text: `path`, `detail`, `id`, `letter`, `branch`. `list` is a list the window joins in the user's language. `money`, `spent`, `reserved`, `budget`, `worst`, `typical`, `left`, `need` are preformatted amounts; `free`, `reserve` and `commit` preformatted sizes (`1.2 GB`); `time` a preformatted time or duration.

### B.1 The composer and the plan item

| Key | Parameters | zh-CN | en |
|---|---|---|---|
| `flow.compose.mode` | | 工作流 | Workflow |
| `flow.compose.hint` | | 规划者先起草一份计划，你批准后，每个 agent 都作为一个看得见的任务运行：适合要分成很多份、或者要多方核对的事。 | A planner drafts a plan; once you approve it, every agent runs as a task you can see: for work that splits into many parts or needs cross-checking. |
| `compose.mode.hint.agent` | | 一个 agent 在一个任务里做完：适合目标清楚、范围小的事。 | One agent does it in one task: for a clear, small goal. |
| `compose.mode.hint.pipeline` | | 先出方案，再实现、测试、评审，每一步一个 agent：适合想把好关的一处改动。 | A plan, then implement, test and review, one agent per stage: for one change you want checked. |
| `compose.mode.hint.best2` | | 两个 agent 各做一遍，你留下好的那份：适合拿不准哪种做法更好的时候。 | Two agents each do it, and you keep the better one: for when you are unsure which approach is best. |
| `flow.compose.template.label` | | 模板 | Template |
| `flow.compose.template.blank` | | 让规划者设计 | Let a planner design it |
| `flow.compose.planner.label` | | 规划者 | Planner |
| `flow.compose.budget.label` | | 预算上限 | Budget cap |
| `flow.compose.start.planner` | | 让规划者起草 | Ask a planner to draft |
| `flow.compose.start.template` | | 打开计划单 | Open the workflow plan |
| `flow.compose.no_git` | | 这个文件夹没有 git：工作流里只能有只读的 agent。 | This folder has no git: a workflow here can hold read-only agents only. |
| `flow.compose.phase_readonly` | | 当前阶段不允许无人值守地改文件：工作流里只能有只读的 agent。 | The current phase allows no unattended file changes: a workflow here can hold read-only agents only. |
| `flow.compose.no_runtime` | | 没有能当规划者的 agent：它要能用 Secure ADE 的工具，并能只读地运行。 | No agent can be the planner: it must use Secure ADE's tools and run read-only. |
| `flow.compose.template.invalid` | | 这个模板现在用不了 | This template cannot be used now |
| `flow.template.more` | | 更多模板… | More templates… |
| `flow.item.start` | | 用工作流开始 | Start with a workflow |
| `flow.item.busy` | | 这个工作项已经有一个流水线或工作流在进行 | This item already has a pipeline or workflow in progress |
| `flow.item.flows` | `n` | 工作流 · {n} | Workflows · {n} |
| `flow.planner.retry` | | 再试一次 | Try again |
| `flow.planner.from_template` | | 用模板开始 | Start from a template |

### B.2 The plan sheet

| Key | Parameters | zh-CN | en |
|---|---|---|---|
| `flow.sheet.title` | | 工作流计划单 | Workflow plan |
| `flow.sheet.open` | | 打开计划单 | Open the workflow plan |
| `flow.sheet.sb` | `n` | {n} 份工作流计划等你批准 | {n, plural, one {# workflow plan waits} other {# workflow plans wait}} for your approval |
| `flow.sheet.source.planner` | `task` | 规划者：{task} | Planner: {task} |
| `flow.sheet.source.template` | `name` | 模板：{name} | Template: {name} |
| `flow.sheet.name.label` | | 名字（规划者起的，可以改） | Name (the planner's; you can change it) |
| `flow.sheet.name.label.goal` | | 名字（取自你的目标，可以改） | Name (from your goal; you can change it) |
| `flow.sheet.goal.label` | | 目标（你的话） | Goal (your words) |
| `flow.sheet.prompt.label` | | 给 agent 的说明（规划者写的） | Instructions for the agent (written by the planner) |
| `flow.sheet.prompt.label.template` | | 给 agent 的说明（模板写的） | Instructions for the agent (written by the template) |
| `flow.sheet.raw` | | 查看原始计划 | View raw plan |
| `flow.sheet.unattended` | | 每个 agent 都无人值守：需要你批准的操作会被自动拒绝并记下 | Every agent runs unattended: anything that would ask you is refused and recorded |
| `flow.sheet.approve` | | 批准并开始 | Approve and start |
| `flow.sheet.approve_edited` | | 按修改后的计划开始 | Start with my changes |
| `flow.sheet.revise` | | 让规划者修改 | Ask the planner to revise |
| `flow.sheet.revise.placeholder` | | 告诉规划者要改什么 | Tell the planner what to change |
| `flow.sheet.cancel` | | 不用了 | Reject plan |
| `flow.sheet.invalid` | `n` | 这份计划还不能开始：有 {n} 处要改 | This plan cannot start yet: {n, plural, one {# thing} other {# things}} to fix |
| `flow.sheet.stale` | | 规划者读过之后项目变了：重新检查一下，或者让规划者修改。 | The project changed after the planner read it: check again, or ask the planner to revise. |
| `flow.sheet.recheck` | | 重新检查 | Check again |
| `flow.sheet.tainted` | | 规划者读过网页内容：开始前，看一下计划有没有照网页里的要求多做事。 | The planner read web content: before starting, check the plan does nothing extra that a page asked for. |
| `flow.sheet.checking` | | 正在检查… | Checking… |
| `flow.sheet.revising` | | 规划者在修改：新的计划到了，这里会告诉你。 | The planner is revising; you will see it here when the new plan arrives. |
| `flow.sheet.superseded` | | 规划者交了一份新的计划 | The planner proposed a newer plan |
| `flow.sheet.superseded.open` | | 看新计划 | Open the new plan |
| `flow.sheet.empty` | | 计划里没有步骤 | The plan has no steps |
| `flow.sheet.busy` | | 正在开始… | Starting… |
| `flow.forecast.title` | | 预计 | Forecast |
| `flow.forecast.units` | `n` | 最多 {n} 个 agent | At most {n, plural, one {# agent} other {# agents}} |
| `flow.forecast.worst` | `money` | 最多花 {money} | Spends at most {money} |
| `flow.forecast.typical` | `money` | 通常 {money} | Typically {money} |
| `flow.forecast.typical.none` | | 还没有可参考的记录 | No history yet |
| `flow.forecast.minutes` | `time` | 通常约 {time} | Typically about {time} |
| `flow.forecast.plan` | | 用订阅登录的 agent 按额度计，不按金额 | Agents signed in with a subscription count against the plan, not money |
| `flow.forecast.parallel` | `n` | 现在的内存够同时跑 {n} 个 | Memory allows {n, plural, one {# agent} other {# agents}} at once now |
| `flow.forecast.parallel.none` | | 现在的内存不够最大的一步：别的都不运行时它会单独运行 | Not enough memory for the largest step now: it runs alone when nothing else runs |
| `flow.forecast.largest` | `mb` | 最大的一步约 {mb} MB | Largest step about {mb} MB |
| `flow.risks.title` | | 风险 | Risks |
| `flow.risks.more` | `n` | 还有 {n} 条 | {n, plural, one {# more risk} other {# more risks}} |
| `flow.slice` | `n` | 先试 {n} 项 | Try {n, plural, one {# item} other {# items}} first |
| `flow.rights.title` | | 这一步不用问就能做的 | What this step may do without asking |
| `flow.rights.writes` | `list` | 只能改：{list} | May change only: {list} |
| `flow.rights.writes.all` | | 能改整个项目（在角色允许的范围内） | May change the whole project, within its role |
| `flow.rights.writes.none` | | 不改文件 | Changes no file |
| `flow.rights.shell.role` | | 命令：按角色的规则；要问你的都会被拒绝 | Commands: as its role allows; any that would ask you are refused |
| `flow.rights.shell.none` | | 不运行命令 | Runs no command |
| `flow.rights.web.yes` | | 可以上网 | May use the web |
| `flow.rights.web.no` | | 不上网 | No web |
| `flow.hosts.count` | `n` | {n} 个域名 | {n, plural, one {# host} other {# hosts}} |
| `flow.hosts.none` | | 不联网 | Offline |
| `flow.node.kind.items` | | 清单 | List |
| `flow.node.kind.read` | | 阅读 | Read |
| `flow.node.kind.judge` | | 评判 | Judge |
| `flow.node.kind.write` | | 修改 | Change |
| `flow.node.kind.map` | | 逐项 | For each |
| `flow.node.kind.best_of` | | 多选一 | Best of |
| `flow.node.kind.merge` | | 合并 | Merge |
| `flow.node.kind.verify` | | 核验 | Verify |
| `flow.node.kind.decide` | | 你确认 | Your check |
| `flow.output.list.name` | | 清单 | a list |
| `flow.output.findings.name` | | 发现 | findings |
| `flow.output.report.name` | | 报告 | a report |
| `flow.output.refutation.name` | | 反驳结论 | a refutation |
| `flow.output.ranking.name` | | 排名 | a ranking |
| `flow.output.criteria.name` | | 逐条评分 | criteria results |
| `flow.output.patch.name` | | 一份改动 | a change |
| `flow.output.checks.name` | | 检查结果 | check results |
| `flow.stage.implement` | | 实现 | Implement |
| `flow.stage.test` | | 测试 | Test |
| `flow.stage.review` | | 评审 | Review |
| `flow.field.name` | | 名字 | Name |
| `flow.field.goal` | | 目标 | Goal |
| `flow.field.role` | | 角色 | Role |
| `flow.field.runtime` | | agent | Agent |
| `flow.field.provider` | | 模型服务 | Model service |
| `flow.field.model` | | 模型 | Model |
| `flow.field.effort` | | 思考强度 | Effort |
| `flow.field.max_usd` | | 花费上限 | Spend cap |
| `flow.field.max_turns` | | 轮数上限 | Turn cap |
| `flow.field.max_minutes` | | 时间上限（分钟） | Time cap (minutes) |
| `flow.field.max_items` | | 最多几项 | At most how many items |
| `flow.field.lanes` | | 几条线路 | Lanes |
| `flow.field.judges` | | 几位评判 | Judges |
| `flow.field.rubric` | | 评分标准 | Rubric |
| `flow.field.criterion` | | 一条标准 | Criterion |
| `flow.field.max_rounds` | | 返工轮数上限 | Rework rounds |
| `flow.field.owns` | | 只能改这些路径 | May change only these paths |
| `flow.field.owns.item` | | 每一项自己的路径 | Each item's own paths |
| `flow.field.path` | | 路径 | Path |
| `flow.field.checks` | | 用来判断的检查 | Checks that judge it |
| `flow.field.must_pass` | | 必须通过 | Must pass |
| `flow.field.guard` | | 不能变差 | Must not get worse |
| `flow.field.stages` | | 流水线步骤 | Stages |
| `flow.field.tree` | | 读哪一份代码 | Which code it reads |
| `flow.field.web` | | 可以上网 | May use the web |
| `flow.field.hosts` | | 联网白名单 | Network hosts |
| `flow.field.on_fail` | | 失败时 | If it fails |
| `flow.field.concurrency` | | 同时最多几个 | At most at once |
| `flow.field.budget` | | 预算上限 | Budget cap |
| `flow.items.key` | | 键 | Key |
| `flow.items.title` | | 标题 | Title |
| `flow.items.detail` | | 说明 | Detail |
| `flow.items.paths` | | 路径 | Paths |
| `flow.items.add` | | 加一项 | Add an item |
| `flow.items.remove` | | 删掉这一项 | Remove this item |
| `flow.tree.base` | | 开始时的代码 | The code at the start |
| `flow.on_fail.ask` | | 停下等你 | Wait for you |
| `flow.on_fail.skip` | | 跳过，接着做 | Skip it and go on |

### B.3 The flow view

| Key | Parameters | zh-CN | en |
|---|---|---|---|
| `flow.state.preparing` | | 准备中 | Preparing |
| `flow.state.running` | | 进行中 | Running |
| `flow.state.waiting_memory` | | 等内存 | Waiting for memory |
| `flow.state.needs_you` | | 等你 | Needs you |
| `flow.state.awaiting` | | 等你决定 | Awaiting your decision |
| `flow.state.done` | | 完成 | Done |
| `flow.state.applying` | | 应用中 | Applying |
| `flow.state.closing` | | 收尾中 | Closing |
| `flow.state.closed` | | 已结束 | Closed |
| `flow.outcome.applied` | | 已应用 | Applied |
| `flow.outcome.kept` | | 已保留为分支 | Kept as a branch |
| `flow.outcome.discarded` | | 已放弃 | Discarded |
| `flow.outcome.done` | | 已完成 | Done |
| `flow.outcome.stopped` | | 已停止 | Stopped |
| `flow.inst.pending` | | 未开始 | Not started |
| `flow.inst.ready` | | 等预算 | Waiting for budget |
| `flow.inst.queued` | | 排队中 | Queued |
| `flow.inst.starting` | | 启动中 | Starting |
| `flow.inst.waiting_memory` | | 等内存 | Waiting for memory |
| `flow.inst.running` | | 进行中 | Running |
| `flow.inst.done` | | 完成 | Done |
| `flow.inst.blocked` | | 等你 | Needs you |
| `flow.inst.skipped` | | 已跳过 | Skipped |
| `flow.inst.cancelled` | | 已取消 | Cancelled |
| `flow.end.submitted` | | 已交付 | Handed in |
| `flow.end.no_submission` | | 没有交付 | Did not hand in |
| `flow.end.host_failed` | | agent 出错退出 | The agent failed |
| `flow.end.limit` | | 到了上限 | Reached a cap |
| `flow.end.quota` | | 用量到顶 | Usage limit reached |
| `flow.end.quota.resets` | `time` | 用量到顶，{time} 恢复 | Usage limit reached; it resets {time} |
| `flow.end.sign_in` | | 需要重新登录 | Needs signing in again |
| `flow.end.timeout` | | 超时 | Timed out |
| `flow.end.stopped` | | 被停止 | Stopped |
| `flow.end.interrupted` | | 被重启打断 | Interrupted by a restart |
| `flow.end.start_failed` | | 没能启动 | Could not start |
| `flow.end.looped` | | 原地打转，被停止 | Stopped for going in circles |
| `flow.verdict.green` | | 有证据 | Backed by evidence |
| `flow.verdict.amber` | | 有缺口 | Has gaps |
| `flow.verdict.red` | | 没有交付 | Not delivered |
| `flow.verdict.red.verify` | | 检查没通过 | Checks failed |
| `flow.verdict.unchecked` | | 已交付 · 内容未核实 | Handed in · not checked |
| `flow.grade.empty` | | 没有改动 | No change |
| `flow.map.counts` | `done`, `n`, `running`, `waiting`, `failed` | {done}/{n} 完成 · {running} 进行中 · {waiting} 等待 · {failed} 失败 | {done}/{n} done · {running} running · {waiting} waiting · {failed} failed |
| `flow.map.done` | `done`, `n` | {done}/{n} 完成 | {done}/{n} done |
| `flow.map.cut` | `n` | 超出上限没做：{n} 项 | Not done, over the limit: {n, plural, one {# item} other {# items}} |
| `flow.map.empty` | | 清单是空的：没有要逐项做的 | The list is empty: nothing to do item by item |
| `flow.verify.counts` | `passed`, `failed` | {passed} 项通过 · {failed} 项失败 | {passed} passed · {failed} failed |
| `flow.merge.files` | `n` | {n} 个文件 | {n, plural, one {# file} other {# files}} |
| `flow.mem.title` | | 内存 | Memory |
| `flow.mem.line` | `running`, `waiting`, `free`, `reserve` | 运行 {running} · 等内存 {waiting} · 可用 {free} · 保留 {reserve} | {running} running · {waiting} waiting for memory · {free} free · {reserve} kept free |
| `flow.mem.commit` | `commit` | 可提交 {commit} | {commit} of commit left |
| `flow.mem.low` | | 可用内存低于保留量：不再启动新的 agent | Free memory is below the reserve: no new agent starts |
| `flow.mem.force` | | 先启动它 | Start it anyway |
| `flow.mem.force.confirm` | | 内存不够时启动，可能让电脑变慢，甚至让别的程序退出。仍然启动？ | Starting without enough memory can slow the computer or make other programs quit. Start anyway? |
| `flow.mem.forced` | | 已强制启动 | Started anyway |
| `flow.mem.alone` | | 单独运行：内存不够它的估计，可能会慢 | Running alone, short of its estimate: it may be slow |
| `flow.mem.more` | `n` | 还有 {n} 个在等 | {n, plural, one {# more waits} other {# more wait}} |
| `flow.mem.sb` | `n` | {n} 个在等内存 | {n, plural, one {# waits} other {# wait}} for memory |
| `flow.mem.unit.stage` | | 流水线的一步 | A pipeline stage |
| `flow.mem.unit.checks` | | 检查 | Checks |
| `flow.mem.unit.worker` | `node`, `n` | 步骤「{node}」的第 {n} 个 | Step {node}, #{n} |
| `flow.spend.line` | `spent`, `reserved`, `budget` | 已花 {spent} · 预留 {reserved} · 上限 {budget} | {spent} spent · {reserved} reserved · {budget} cap |
| `flow.spend.estimated` | | 含估算 | includes estimates |
| `flow.budget.add.label` | | 加多少 | Amount to add |
| `flow.budget.add.max` | `money` | 最多还能加 {money} | Up to {money} more |
| `flow.action.stop.label` | | 停止 | Stop |
| `flow.action.stop.confirm` | | 停止后，正在运行的 agent 都会停下；已经完成的结果会留着，已经做出的改动各留成一个分支。 | Stopping ends every running agent; finished results stay, and changes made so far are each kept as a branch. |
| `flow.action.resume.label` | | 继续 | Resume |
| `flow.action.discard.label` | | 放弃 | Discard |
| `flow.action.discard.confirm` | | 放弃这个工作流？所有工作区和它们的改动都会删除，不能恢复；记录和审计链会留下。 | Discard this workflow? Every worktree and its changes are deleted and cannot be restored; the record and the audit chain stay. |
| `flow.action.close.label` | | 结束 | Close |
| `flow.action.add_budget.label` | | 加预算 | Add budget |
| `flow.action.retry.label` | | 重试 | Retry |
| `flow.action.skip.label` | | 跳过 | Skip |
| `flow.action.stop_one.label` | | 停止这一个 | Stop this one |
| `flow.action.choose.label` | | 选这一条 | Choose this lane |
| `flow.action.extend_run.label` | | 给这一步加预算 | Add budget to this step |
| `flow.action.reverify.label` | | 重新核验 | Verify again |
| `flow.action.continue_without.label` | | 不用这些检查，继续 | Continue without these checks |
| `flow.action.accept_config.label` | | 接受新的 git 设置 | Accept the new git settings |
| `flow.action.apply.label` | | 应用 | Apply |
| `flow.action.keep.label` | | 保留为分支 | Keep as a branch |
| `flow.action.reveal.label` | | 在资源管理器中显示 | Show in Explorer |
| `flow.why.budget` | `left`, `need` | 剩 {left}，下一步要预留 {need} | {left} left; the next step needs {need} reserved |
| `flow.why.memory` | | 内存不够：下一步在等，可以关掉别的程序，或者先启动它 | Not enough memory: the next step waits; close other programs, or start it anyway |
| `flow.why.interrupted` | | 应用重启了，正在运行的步骤停了 | The app restarted and the running steps stopped |
| `flow.why.blocked` | `n` | 有 {n} 处等你处理 | {n, plural, one {# thing needs} other {# things need}} you |
| `flow.why.setup_failed` | `detail` | 准备环境失败：{detail} | Setting up failed: {detail} |
| `flow.why.baseline_unknown` | `list` | 开始时这些检查的结果不明：{list} | These checks gave no clear result at the start: {list} |
| `flow.why.verify_failed` | `node`, `detail` | 核验「{node}」没能运行：{detail} | The verify {node} could not run: {detail} |
| `flow.why.merge_failed` | `node`, `list` | 合并「{node}」失败：{list} | Merging {node} failed: {list} |
| `flow.why.apply_conflict` | `list` | 应用时冲突：{list} | The apply conflicted: {list} |
| `flow.why.apply_failed` | `detail` | 应用失败：{detail} | The apply failed: {detail} |
| `flow.why.apply_damaged` | `list` | 这些文件可能只写了一半：{list} | These files may be half written: {list} |
| `flow.why.keep_failed` | `detail` | 没能留成分支：{detail} | Keeping the branch failed: {detail} |
| `flow.block.failed` | `node` | 「{node}」没有完成 | {node} did not finish |
| `flow.block.decide` | `node` | 「{node}」等你确认 | {node} waits for you to check it |
| `flow.block.choose` | `node` | 「{node}」的几条线路一样好：请你选一条 | The lanes of {node} tie: choose one |
| `flow.block.overlap` | `list` | 这几项要改的路径重叠了，不能同时做：{list} | These items would change the same paths and cannot run together: {list} |
| `flow.block.owns` | `why` | 这一项的路径不能用：{why} | This item's paths cannot be used: {why} |
| `flow.block.run` | `node` | 「{node}」里的流水线等你 | The pipeline in {node} needs you |
| `flow.decide.title.list` | | 开始逐项处理前，先看一下清单 | Check the list before each item starts |
| `flow.decide.title.node` | `node` | 继续之前，先看一下「{node}」交出的东西 | Look at what {node} handed on before going on |
| `flow.decide.keep` | `k`, `n` | 保留 {k}/{n} 项 | Keep {k} of {n, plural, one {# item} other {# items}} |
| `flow.decide.all` | | 全选 | Select all |
| `flow.decide.none` | | 全不选 | Select none |
| `flow.decide.none_kept` | | 没有保留的项：要停下，按「停止」 | Nothing kept: to end here, press Stop |
| `flow.decide.go` | | 继续 | Continue |
| `flow.decide.stop` | | 停止 | Stop |
| `flow.detail.core` | | 内核记录 | Core record |
| `flow.detail.agent` | | agent 的话 | The agent's words |
| `flow.detail.evidence` | | 证据 | Evidence |
| `flow.detail.convo` | | 看对话 | Open the conversation |
| `flow.detail.run` | | 打开流水线 | Open the pipeline |
| `flow.detail.peak` | `mb` | 内存峰值 {mb} MB | Peak memory {mb} MB |
| `flow.detail.spent` | `money` | 花费 {money} | Spent {money} |
| `flow.detail.turns` | `n` | {n} 轮 | {n, plural, one {# turn} other {# turns}} |
| `flow.detail.attempt` | `n` | 第 {n} 次尝试 | Attempt {n} |
| `flow.detail.inputs` | | 看它读到的输入 | View its inputs |
| `flow.detail.inputs.gone` | | 输入已经变了，不再显示 | The inputs changed and are no longer shown |
| `flow.detail.forced` | | 内存不够时强制启动的 | Started without enough memory |
| `flow.gate.anchors` | `n` | {n} 条发现的位置对不上 | {n, plural, one {# finding points} other {# findings point}} at no real line |
| `flow.gate.unread` | `n` | {n} 处引用没有读过 | {n, plural, one {# cited place was} other {# cited places were}} not read |
| `flow.gate.paths` | `n` | {n} 个路径找不到文件 | {n, plural, one {# path matches} other {# paths match}} no file |
| `flow.gate.candidates` | `n` | {n} 个候选没有看完 | {n, plural, one {# candidate was} other {# candidates were}} not read in full |
| `flow.gate.pushes` | `n` | 被推回 {n} 次 | Pushed back {n, plural, one {once} other {# times}} |
| `flow.gate.open` | `n` | 自己说还有 {n} 项没做 | Says {n, plural, one {# thing is} other {# things are}} left open |
| `flow.gate.blocked` | | 自己说做不下去 | Says it could not go on |
| `flow.gate.ok` | | 引用都对得上，也都读过 | Every citation resolves and was read |
| `flow.gate.report` | | 报告里没有 Secure ADE 能核对的内容：只核对了它交付了、读过它的输入 | A report holds nothing Secure ADE can check: only that it was handed in and its inputs were read |
| `flow.sev.high` | | 高 | High |
| `flow.sev.medium` | | 中 | Medium |
| `flow.sev.low` | | 低 | Low |
| `flow.refute.confirmed` | | 站得住 | Confirmed |
| `flow.refute.refuted` | | 被驳倒 | Refuted |
| `flow.refute.unverified` | | 未核实 | Unverified |
| `flow.finding.unanchored` | | 位置对不上 | No matching line |
| `flow.judge.choice` | `lane` | 评判选了 {lane} | The judges chose {lane} |
| `flow.judge.split` | | 评判意见不一 | The judges split |
| `flow.judge.same_vendor` | | 和被评判的同一家 | Same vendor as what it judges |
| `flow.judge.blind` | | 评判看不到是谁写的 | Judges do not see who wrote what |
| `flow.judge.letters` | `letter`, `name` | {letter} 是「{name}」 | {letter} was {name} |
| `flow.judge.against` | | 你选了和内核排名不同的一条 | You chose against the core's ranking |
| `flow.criteria.pass` | | 通过 | Pass |
| `flow.criteria.fail` | | 没通过 | Fail |
| `flow.lane.name` | `lane` | 线路 {lane} | Lane {lane} |
| `flow.lane.compare` | `a`, `b` | 对比 {a} 和 {b} | Compare {a} and {b} |
| `flow.lanes.col.grade` | | 结果 | Grade |
| `flow.lanes.col.checks` | | 必须通过的检查 | Must-pass checks |
| `flow.lanes.col.files` | | 文件 | Files |
| `flow.lanes.col.spend` | | 花费 | Spend |
| `flow.lanes.col.rank` | | 评判名次 | Judges' rank |
| `flow.group.running` | `n` | {n} 条线路进行中 | {n, plural, one {# lane} other {# lanes}} in progress |
| `flow.group.choose` | `n` | 等你从 {n} 条里选一条 | Choose one of {n} lanes |
| `flow.row.kind` | | 工作流 | Workflow |
| `flow.row.counts` | `running`, `waiting` | {running} 进行中 · {waiting} 等待 | {running} running · {waiting} waiting |
| `flow.row.expand` | `n` | 展开 {n} 个 agent 的任务 | Show {n, plural, one {# agent task} other {# agent tasks}} |
| `flow.row.earlier` | `n` | 更早的 {n} 个工作流 | {n, plural, one {# earlier workflow} other {# earlier workflows}} |
| `flow.home.kind` | | 工作流 | Workflow |
| `flow.home.sheet` | | 计划单等你批准 | A plan waits for your approval |
| `flow.home.hint` | | 流水线或工作流停下来要你拿主意，或者有计划单等你批准 | A pipeline or workflow needs your decision, or a plan waits for your approval |
| `flow.inspector.title` | `n` | 工作流 · {n} | Workflows · {n} |
| `flow.status.waiting` | `n` | {n} 个工作流等你 | {n, plural, one {# workflow needs} other {# workflows need}} you |
| `flow.worker.head` | `node`, `n` | 工作流的一步 · {node} · 第 {n} 个 | Workflow step · {node} · #{n} |
| `flow.worker.unattended` | | 无人值守：提问会被拒绝，结果由内核检查 | Unattended: questions are refused, and the core checks the result |
| `ev.compacted.brief.rules` | | Secure ADE 重新给了这一步的任务和规则 | Secure ADE restated this step's task and rules |
| `flow.graph.column` | `k` | 第 {k} 列 | Column {k} |
| `flow.card.reads` | `list` | 读取：{list} | Reads: {list} |
| `flow.unloaded.title` | `n` | 有 {n} 个工作流的记录读不出来 | {n, plural, one {# workflow record} other {# workflow records}} could not be read |
| `flow.unloaded.lede` | | 它们的文件夹和工作区都还在：打开文件夹看看，或者删掉它们。 | Their folders and worktrees are still there: open a folder to look, or delete them. |
| `flow.unloaded.trees` | | 工作区 | Worktrees |
| `flow.unloaded.reveal` | | 打开文件夹 | Open the folder |
| `flow.rules.title` | | 工作流规则 | Workflow rules |
| `agent.source.node` | | 工作流的这一步指定的 | Set by the workflow step |

### B.4 Templates

| Key | Parameters | zh-CN | en |
|---|---|---|---|
| `flow.template.title` | | 存为模板 | Save as template |
| `flow.template.name.label` | | 名字 | Name |
| `flow.template.scope.project` | | 只在这个项目 | This project only |
| `flow.template.scope.user` | | 所有项目 | All projects |
| `flow.template.save` | | 保存 | Save |
| `flow.template.delete` | | 删除 | Delete |
| `flow.template.delete.confirm` | `name` | 删除模板「{name}」？删除后不能恢复。 | Delete the template {name}? It cannot be restored. |
| `flow.template.builtin.audit` | | 逐项审查 | Audit a list |
| `flow.template.builtin.migrate` | | 逐项修改 | Change a list |
| `flow.template.builtin.best_of` | | 三条线路 + 评判 | Three lanes, judged |
| `flow.template.builtin.panel` | | 评审团 | Review panel |
| `flow.template.builtin.research` | | 交叉核实的调研 | Cross-checked research |
| `flow.template.panel.criterion.correct` | | 改得对：做到了目标要的 | Correct: it does what the goal asks |
| `flow.template.panel.criterion.minimal` | | 只改需要改的 | Minimal: it changes only what is needed |
| `flow.template.panel.criterion.tested` | | 有测试覆盖这次改动 | Tested: tests cover the change |

### B.5 The decision and the walkthrough

| Key | Parameters | zh-CN | en |
|---|---|---|---|
| `flow.walk.title` | | 结果 | Result |
| `flow.walk.changed` | | 改了什么 | What changed |
| `flow.walk.checks` | | 哪些检查在哪份代码上通过 | Which checks passed on which code |
| `flow.walk.judged` | | 评判和反驳的结论 | What judges and refuters concluded |
| `flow.walk.open` | | 还没核实的 | Not yet verified |
| `flow.walk.open.none` | | 没有：能核对的每一步都有证据 | Nothing: every step that can be checked is backed by evidence |
| `flow.walk.open.report` | `node` | 「{node}」的报告是 agent 的话，Secure ADE 没有核对其中的说法 | {node}'s report is the agent's words; Secure ADE did not check what it says |
| `flow.walk.spend` | | 花费 | Spend |
| `flow.walk.words` | | 下面是各个 agent 的原话 | Below are the agents' own words |
| `flow.walk.report.label` | `node` | 「{node}」的报告（agent 的话） | {node}'s report (the agent's words) |
| `flow.walk.by` | `node` | 来自「{node}」 | From {node} |
| `flow.walk.item_open` | | 工作项仍然没有完成：这个工作流没有交出改动 | The work item stays open: this workflow handed in no change |
| `flow.issue.verify_failed` | `node` | 核验「{node}」没通过 | The verify {node} failed |
| `flow.issue.verify_setup_failed` | `node` | 核验「{node}」的准备命令失败了，检查没有跑 | The setup of the verify {node} failed, so its checks did not run |
| `flow.issue.run_red` | `node` | 「{node}」的结果是红色 | {node} is red |
| `flow.issue.worker_amber` | `node`, `n` | 「{node}」有 {n} 个 agent 有缺口 | {n, plural, one {# agent} other {# agents}} of {node} have gaps |
| `flow.issue.worker_red` | `node`, `n` | 「{node}」有 {n} 个 agent 没有交付 | {n, plural, one {# agent} other {# agents}} of {node} did not hand in |
| `flow.issue.items_not_done` | `node`, `n` | 「{node}」有 {n} 项没做完 | {n, plural, one {# item} other {# items}} of {node} not done |
| `flow.issue.judge_split` | `node` | 评判「{node}」意见不一 | The judges of {node} split |
| `flow.issue.same_vendor` | `node` | 评判「{node}」和被评判的同一家 | Judge {node} is the same vendor as what it judged |
| `flow.issue.unverified` | `node`, `n` | 「{node}」有 {n} 条发现未核实 | {n, plural, one {# finding} other {# findings}} of {node} unverified |
| `flow.issue.outside_owns` | `node`, `n` | 「{node}」有 {n} 处越界的修改被撤回 | {n, plural, one {# change} other {# changes}} of {node} outside its paths were reverted |
| `flow.issue.over_cap` | `node`, `n` | 「{node}」有 {n} 个 agent 花得比预留的多 | {n, plural, one {# agent} other {# agents}} of {node} spent more than reserved |
| `flow.issue.checks_dropped` | `list` | 你让工作流不用这些检查：{list} | You let the workflow go on without these checks: {list} |
| `flow.issue.skipped` | `node` | 「{node}」被跳过了 | {node} was skipped |
| `flow.held.banner` | | 这条流水线属于一个工作流：应用、留存和放弃都在工作流里决定。 | This pipeline belongs to a workflow: applying, keeping and discarding are decided there. |
| `flow.held.open` | | 打开工作流 | Open the workflow |
| `flow.held.phase` | | 交给工作流决定 | Decided in the workflow |
| `flow.held.choose` | | 在工作流里选 | Choose in the workflow |
| `run.end.looped` | | 原地打转，被停止 | Stopped for going in circles |
| `ev.run.cause.loop` | `why` | 原地打转，被停止：{why} | Stopped for going in circles: {why} |
| `flow.decision.head_moved` | | 这份改动基于工作流开始时的代码，之后项目又有了提交 | This change is based on the code at the workflow's start, and the project has gained commits since |
| `flow.decision.apply_summary` | `n` | 把 {n} 个文件的改动写进项目；工作流里其余的流水线都会放弃 | Write the changes of {n, plural, one {# file} other {# files}} into the project; the workflow's other pipelines are discarded |
| `flow.decision.taint_tick` | | 这份改动受过网页内容的影响，我看过了 | This change was influenced by web content, and I have checked it |
| `flow.decision.keep_summary` | `branch` | 把改动留在分支 {branch}，以后可以用 git merge {branch} 合并 | Keep the change on the branch {branch}; merge it later with git merge {branch} |
| `flow.ledger.title` | | 每个 agent 的记录 | Each agent's record |
| `flow.ledger.col.step` | | 步骤 | Step |
| `flow.ledger.col.agent` | | agent | Agent |
| `flow.ledger.col.verdict` | | 结论 | Verdict |
| `flow.ledger.col.gate` | | 证据 | Evidence |
| `flow.ledger.col.spend` | | 花费 | Spend |
| `flow.ledger.col.peak` | | 内存峰值 | Peak memory |
| `flow.ledger.col.end` | | 结束 | End |
| `flow.ledger.col.audit` | | 审计 | Audit |

### B.6 Ultracode, retitled and new

Changed texts of existing keys (F21, D2), and one new key. The rule: every 工作流 / "workflow" that names Claude Code's Workflow tool becomes 「Claude Code 工作流」 / "Claude Code workflow", or 「原生工作流」 / "native workflow" where the text is drawn for any runtime (the action class, the capability); texts that also name ultracode keep it. With the default order the rule applies to the texts the language build left, and the tree wins for key names and parameters (that build gives `policy.ask.workflow` a `name` argument and renames `policy.workflow_size`, I§3.8); the rows below are today's 22 keys, the worked list. Four of them (`policy.workflow_inline_only`, `policy.workflow_size`, `policy.workflow_isolation`, `policy.workflow_nested`) are codes no core path sends (F19); they follow the rule so the catalog test needs no exceptions. The language build's glossary (I§7.5) splits its concept 工作流 / workflow in two: 工作流 / workflow for this step's feature, and Claude Code 工作流, 原生工作流 / Claude Code workflow, native workflow for the runtime's own.

| Key | Parameters | zh-CN | en |
|---|---|---|---|
| `task.workflow.title` (changed) | | 运行 Claude Code 工作流 | Run a Claude Code workflow |
| `ctl.workflows.allowed` (changed) | | Claude Code 工作流：本任务内已允许 | Claude Code workflows: allowed for this task |
| `task.agent.workflow` (changed) | | Claude Code 工作流 agent | Claude Code workflow agent |
| `ctl.ultracode.on.hint` (changed) | `n` | 多个 agent 并行工作，花费明显增加；第一次启动 Claude Code 工作流会先问你。同时最多 {n} 个 agent。 | Several agents work in parallel and spend clearly more; the first Claude Code workflow asks you first. At most {n, plural, one {# agent} other {# agents}} at a time. |
| `home.preview.ultracode` (changed) | | 可以启动 Claude Code 工作流：多个 agent 并行，每个 agent 的操作仍逐个经过策略 | May start Claude Code workflows: several agents in parallel, each agent's actions still checked one by one |
| `task.note.ultracode_off` (changed) | | ultracode 关 · 之后的 Claude Code 工作流调用会被拒绝，正在运行的 Claude Code 工作流已停止 | Ultracode off · later Claude Code workflow calls are refused and running Claude Code workflows were stopped |
| `task.note.workflows_on` (changed) | | Claude Code 工作流：本任务内都允许，可以在 ultracode 里收回 | Claude Code workflows: allowed for the rest of this task; take it back under ultracode |
| `task.note.workflows_off` (changed) | | Claude Code 工作流：以后每次都问 | Claude Code workflows: you will be asked again each time |
| `task.bg.workflow` (changed) | | Claude Code 工作流 | Claude Code workflow |
| `task.manifest.agents` (changed) | | Claude Code 工作流并发 | Claude Code workflow agents at once |
| `roles.agents.label` (changed) | `n` | Claude Code 工作流同时最多 {n} 个 agent | Claude Code workflow: {n, plural, one {# agent} other {# agents}} at once |
| `action.workflow.label` (changed) | | 原生工作流 | Native workflow |
| `action.workflow.verb` (changed) | | 运行原生工作流 | Run a native workflow |
| `caps.workflows` (changed) | | 原生工作流（ultracode） | Native workflows (ultracode) |
| `core.task.perm.remembered` (changed) | | 你允许了这个任务里的 Claude Code 工作流，可以在 ultracode 里收回 | You allowed Claude Code workflows for this task; take it back under ultracode |
| `core.policy.workflow_off` (changed) | | 这个任务没有打开 ultracode，不能运行 Claude Code 工作流 | Ultracode is off for this task, so it cannot run Claude Code workflows |
| `core.policy.ask.workflow` (changed) | `max_agents` | 运行 Claude Code 工作流：多个 agent 并行，同时最多 {max_agents} 个 | Run a Claude Code workflow: several agents in parallel, at most {max_agents} at a time |
| `core.policy.workflow_inline_only` (changed) | | 只接受内联脚本的 Claude Code 工作流，不接受预定义名称或脚本文件 | Only a Claude Code workflow given as an inline script is accepted, not a predefined name or a script file |
| `core.policy.workflow_size` (changed) | `max_kb` | Claude Code 工作流脚本为空，或者超过 {max_kb} KB | The Claude Code workflow script is empty or larger than {max_kb} KB |
| `core.policy.workflow_isolation` (changed) | | Claude Code 工作流脚本要求独立工作区（isolation），这里不提供 | The Claude Code workflow script asks for an isolated worktree, which is not offered here |
| `core.policy.workflow_nested` (changed) | | Claude Code 工作流脚本又调用了另一个 Claude Code 工作流，这里只运行提交上来的这一份脚本 | The Claude Code workflow script starts another Claude Code workflow; only the submitted script itself runs here |
| `core.role.max_agents_range` (changed) | `min`, `max` | Claude Code 工作流并发要在 {min} 到 {max} 之间 | Claude Code workflow agents at once must be between {min} and {max} |
| `task.workflow.native.hint` | | 这是 Claude Code 自己的工作流：它的 agent 在这个任务里运行，Secure ADE 逐个检查它们的操作，但看不到它们各自的结果。要让每个 agent 都成为看得见的任务，用 Secure ADE 的工作流。 | This is Claude Code's own workflow: its agents run inside this task, and Secure ADE checks their actions one by one but cannot see each one's results. To have every agent run as a task you can see, use a Secure ADE workflow. |


## Review and changes

### R.1 Review (2026-12-25)

**How the findings were weighed.** The review read this spec through five lenses: facts (what the tree says), the owner's rules, the run engine, the flows a user lives through, and the window. Its 32 high findings were each checked by two skeptics against the tree; none came back refuted, and where a skeptic found a narrower or a more exact fix, the revision took that one and says so below. Each of the 109 medium and low findings was checked against the spec and, where it cited the tree, against the lines cited (the revision re-read them: §0.1's F31 to F44 and the corrected rows come from that). Ids repeat across lenses (the owner's and the flows' both start at WF-01), so a row names its lens. "Merged" means one change answers several findings; the row of the first one says what changed.

**What the revision changed overall.** The admission can no longer stop at zero (the lone start, Q11) and also guards commit; the e2e runs feed it fixed figures; the plan is resolved before approval (D22); owned paths narrow a role instead of replacing its globs; every held run starts at the flow's base; a writer never builds on another; the held run's actions, Stop and the run engine's ways forward are complete; readers work on OpenCode once two facts are data; a report is unchecked, never green; the planner neither plans projects nor opens a sheet by itself; every text that names Claude Code's workflow says so; the window gains the run's memory wait, workers and held runs in every list, a shared patch decision (WW.3a), and states, keys and layouts for everything it shows. The estimate rose from 74 to about 103 agent-hours (§1.1).

**Changes of the reviser's own**, made while applying the findings: `flow.plan.writer` is gone (no refusal of the run engine is relayed); `flow.proposal.taint`, `flow.sheet.tainted.confirm`, `flow.row.aria`, `flow.home.item` and `flow.template.builtin.pipeline` are gone, and `flow.row.kind`, `flow.home.kind` take two of their places; checks in a plan are picks with `must_pass`, so a guard and a must-pass check can both be named; the planner's role id is a named constant; the dagger list names the window files and catalogs the review saw change; F9, F11, F12, F13, F14, F21, F22, F24, F26, F27, F28 and F30 were corrected or widened; Appendix A now ends at "Host codes (" and Appendix B at "Review and changes", the delimiters the catalog tests read.

| Id | Lens | Severity | Decision | What changed and where, or why not |
|---|---|---|---|---|
| WF-R01 | facts | high | applied, the skeptics' fix | The lone start (`admit.alone`, default `start`, Q11) in D10, §2.1, §2.6; the e2e runs' figures pinned (`--admit-fake` with ample memory in e2e-flow, `ADE_ADMIT_FAKE` for the unchanged e2e-pipeline) in §0.9, §6.3, §6.5, MW.1, MW.4; run 5c under `ask`, new 5e and 5f; `admit.alone` reworded and `admit.alone_started` added; the introduction's "one or two" restated from the figures. The alternative "reserve as a share of free memory" not taken: a cold check batch still would not fit. |
| WF-R02 | facts | high | applied, the skeptics' fix | `read_range` for `acp-opencode` and `acp` (F31, §2.7 evidence-rules.json, MW.3); P2 asks the offset's base; the ACP leg named (OpenCode's entry, §6.3); a findings or refutation reader on a map without read ranges is refused at validation (`flow.plan.reads_unrecorded`); `reader_gate_unread` once per map. No interim `reader_grade` switch: nothing is built yet, and the grade has no per-kind form. |
| WF-R03 | facts | high | applied, the smaller fix | For purpose `flow_plan` the task's copy of the planner role has `propose_plan` and `propose_memory` off and the planner block in place of its prompt (D16, F33, §2.7 lib.rs); the block carries the stage's "ignore other hand-ins" line (§4.14); §4.17's planner column corrected; test `flow_planner_tools`. No policy branch and no new code: the existing `can_plan` check refuses a stray call. |
| WF-R04 | facts | high | applied | `owns` one type (a list; empty is the whole tree for a lone writer; a map's writer names none, `flow.plan.owns_in_map`), `checks` a list of `{id, must_pass}`, `stages` objects only (§2.2); the plan read in three steps with one field table that also builds `flow_propose`'s schema (§2.2, §3.2; `flow.plan.type`, `flow.plan.kind`, `flow.plan.version`); what `flow.plan.unknown_key` can judge stated; `flow_propose_schema_round_trip` in `tests/adapter-framing.test.mjs` (§6.1, MW.2). |
| WF-01 | owner | high | applied, merged with WF-R01, E01 and flows WF-06 | As WF-R01. Best-of-2's lanes taking turns on this machine is stated in Q3, §4.15 and §8 rather than admitted as one group unit; `reserve_mb` redefined (growth, not the window's working set) and set to 200 until P4. |
| WF-02 | owner | high | applied, the neutral-verdict fix | `Verdict::Unchecked` for reports (D6, §2.4, §2.5, §4.9): neutral, never green, no `FlowIssue`, ignored by the grade; `flow.verdict.unchecked`, `flow.gate.report`, `flow.walk.open.report`, and `flow.walk.open.none` reworded; e2e 2h; a words-and-tones case in `tests/flow.test.mjs`. Section citations not taken now (§1.2): a cited section can still misstate what it cites, so it would still not be evidence. |
| WF-03 | owner | high | applied | Built-in templates name no check, path or runtime (§2.8): checks left out resolve to the project's checks as guards plus the item's must-pass checks (§4.3); a lone writer may leave `owns` out (the whole tree); `templates_valid_anywhere`; the fixture's checks renamed `compile` and `unit-js` (§6.2); the §2.2 example is the built-in `migrate` with nothing project-specific. |
| WF-04 | owner | high | applied, merged with W-H7, WF-R14 and flows WF-19 | All 22 keys in B.6 under one rule (「Claude Code 工作流」, or 「原生工作流」 for runtime-generic texts); F21, D2 and Q2 count them; the sweep `ultracode_texts_name_claude_code`, exempting this spec's own keys; the tests' registrations, the pinned text, the layout gate's matchers and the glossary split (§6.1, WW.2). |
| E01 | engine | high | applied, merged with WF-R01 | As WF-R01, with the lone start a data choice (Q11); D12 says what stays outside an approval; one informational pass of e2e-pipeline with the real rules is recorded (MW.1). |
| E02 | engine | high | applied | `Filesystem.only`, a second list a write must also match (D8; §2.7 manifest.rs, policy.rs, lib.rs, runs.rs; §4.7); `policy.flow.outside_owns`; `Manifest::within` unchanged (only narrows); a test stage writes tests inside the owned paths (§4.7, §4.14); `owned_paths_and_role_globs`; the `owns` mutation now leaves `only` empty. |
| E03 | engine | high | applied | `NewRun.at` and `Spec.at`, kept in the run's record (§2.7 pipeline.rs, runs.rs; §4.7), moved above the cut line into MW.4; D3, D9 and P5's premise; `held_run_tree_at_flow_base`; e2e 3 commits before `--decide` (3f, 3g); mutation `held_base`. |
| E04 | engine | high | applied, merged with flows WF-03, WF-R10 and W-H3 | The held run's actions in terms of the run's own state (§4.7, §2.7 pipeline.rs): extra money, an attended Rework, Rework and Finish once graded, and Reverify where the flow skipped the clean room are refused; Reverify of its own clean room, AcceptConfig and DismissEvidence stay; `RunChanged` of a done instance updates its verdict only. Not taken: refusing DismissEvidence or Reverify outright (step 6's dismissal and a flaky clean room's retry would be lost), and a sha guard on `RunChanged` (no allowed action moves the head). |
| E05 | engine | high | applied | One `flow::check_owns` for static `owns`, static items and discovered items (§4.3, §4.8); `Block::Owns`; an item without paths is blocked; the paths gate stores a folder as `dir/**` and drops other globs (§2.4); item paths compared with every other input of the merge; `path_bytes` 120, within `policy::RULE_MAX_BYTES` (§2.1, §2.10). A protected-path check not added: §4.3 never had one, and the policy still asks (and so refuses) a protected write. |
| E06 | engine | high | applied, the stricter fix | A writer that depends on another writer, through any edge of the graph, is refused until MW.6 (`flow.plan.chain`; §4.3, D8, D19); every pair of writers in a merge owns disjoint paths; "terminal patch" defined (§4.3); cases in `owns_overlap_cases` and `validate_cases`; MW.6 relaxes the rule for `write.from` only. Merging chained writers (the finding's second rule) not taken: the later writer's own checks would still run without the earlier change. |
| E07 | engine | high | applied | `over` may name a map whose body is a read of `list` or `findings` (§2.3); flattening with keys `n-k`, findings by severity and an even cut (§4.8); findings keys unique with `outputs.findings.key_chars` (§2.1, §2.4); §0.6 item 1; cases in `validate_cases`, `step_cases`, `parse_output_cases`; e2e 2a. |
| E08 | engine | high | applied, the skeptics' fix | The real cause stated (F32): asked reads are doubts, refused unattended. `capabilities.gate.asks_every_call` on OpenCode's entry lets a worker's in-tree reads go by the policy (§2.7 lib.rs, runtimes.rs, opencode.json; §4.6), for workers only, with Q12 for plain tasks; the read ranges as WF-R02; P2's questions; `opencode_reader_reads_unattended`. The `record_observed` change not taken: OpenCode's reads are asked, not observed. |
| WF-01 | flows | high | applied, merged with WF-R03 and owner WF-08 | As WF-R03; the role id is `flows::PLANNER_ROLE`. A built-in `flow-planner` role not added: it would join every role picker and need names in both languages, for what a role copy does. |
| WF-02 | flows | high | applied | `stages` are `WriterStage {kind, role?, runtime?, provider?, model?}` (§2.2); implement takes the node's agent, test and review their own or their kind's default role (§2.2, §4.3, §4.7); `flow.plan.stage_role_unfit` names the stage (`flow.stage.*`); the editor's per-stage rows (§5.3). A full `Agent` per stage not taken: a run has one goal and one budget. |
| WF-03 | flows | high | applied, merged with E04 | As E04; §4.7's "a held run the user stopped is a failed instance" corrected (it blocks its instance); §5.5 hides exactly the refused set. |
| WF-04 | flows | high | applied | Stop and `Decide {go: false}` decide every held run: kept as its branch when it has work, discarded when not; a best_of group keeps one lane at most; a merge tree with commits is kept (§4.13, §4.7); `flow.action.stop.confirm` reworded; a flow closes only with all its runs closed; `step_cases`, e2e 8e, mutation `stop_decides`. Lifting `run.flow_held` after the flow closes not taken: under this rule no held run outlives its flow. |
| WF-05 | flows | high | applied, merged with E23 | `ContinueWithout`, `Reverify`, `AcceptConfig` (§2.5, §4.11, §4.13); `FlowWhy::BaselineUnknown {checks}`, `VerifyFailed`, `KeepFailed`, `ApplyFailed.damaged`; `FlowIssue::ChecksDropped`, `VerifySetupFailed`; `flow.apply.config`; e2e 3h. Not taken: `FlowWhy::GitConfigChanged` and DismissEvidence on a merged patch (no state needs them), and a verify whose setup failed becoming NeedsYou (it stays red, as a run's clean room does). |
| WF-06 | flows | high | applied, merged with WF-R01 | The reserve redefined (the words, P1, P4: room on top of what is in use, 200 MB until P4); the commit rule (as owner WF-05); the lone start; e2e figures pinned with `--admit-fake` and `ADE_ADMIT_FAKE`. A reserve-0 override for the e2e not taken: real peaks would still decide check 30 and run 7. |
| WF-07 | flows | high | applied, merged with W-H2 | A run's memory wait in its run view (stage node, head, 「先启动它」), its sidebar row and the status bar (`flow.mem.sb`), through `memoryWait` (§5.6; WW.2 gains Run.tsx and runinfo.ts); view `runmemory`. `isWorking` stays as it is (W-H2's skeptics: it drives the map's ghosts, group phases and Compare). |
| WF-08 | flows | high | applied | `taskctl.rs` and `stopgate.rs` in §2.7 and MW.3: worker controls locked (`task.ctl.flow_locked`), the flow arm of `limit_reached`, the plain gate off for workers, `foreign_of` counting plain tasks only, `Task::plain()` (D4, F38); `worker_controls_locked`, `worker_limit_ends_as_limit`, `worker_no_plain_gate`. Dropped from the finding: fast mode (already refused for workers) and readers as each other's foreign writers (the plain gate no longer runs for them). |
| WF-09 | flows | high | applied | `FlowPlan.allow_hosts` (default `manifest::default_hosts()`), checked (`flow.plan.host`, `flow.plan.hosts_max`), given to every held run, to the flow's setup in the read tree and to each verify's clean room; checks stay offline (D12, D13, §2.2, §4.5, §4.7, §4.8, §4.17); the sheet's hosts chip; `resolve_cases`, `validate_cases`. |
| W-H1 | window | high | applied | The sheet opens only on the user's action (D16, §3.5, §4.2, §5.3); the focus starts on the sheet; Ctrl+Enter scoped (§5.7); one sheet at a time, edits kept; `flow.sheet.sb`, `flow.sheet.open`; WW.1 gains App.tsx and Task.tsx; ui-keys cases. |
| W-H2 | window | high | applied, merged with WF-07 | As WF-07; the status-bar item opens the waiting unit's owner instead of a popover, since every owner's view now shows its wait. |
| W-H3 | window | high | applied | Held runs left out of App's waiting list and the project's run list; each flow counted once in the strip, the inspector, the badge and the status bar (§5.6); `flow.held.phase`, `flow.held.choose`; §5.5 hides the refused set; views `runheld`, `compareheld`. `isWaiting` unchanged: the held run's own view still needs it. |
| W-H4 | window | high | applied, merged with flows WF-18 | Workers nest under `FlowRow`, leave Home's recent list and the running count, and get a stage's pane (§5.6); the window learns their records from flow events and tells them by `manifest.flow` (no `TaskInfo.flow`: the manifest already travels); Task.tsx, App.tsx and a shared `Sheet.tsx` in WW.2; the lock in the core (as WF-08); view `flowworker`. The message box stays, as a stage's does. |
| W-H5 | window | high | applied | New milestone WW.3a moves the decision into `PatchDecision.tsx` with nothing visible changed (§1.1, §7); the flow's ledger defined (§5.5); sentences naming the subject as `flow.decision.*`, neutral words the run's keys; `flow_patch_file` takes the sha (§3.4); views `flowdecideheld`, `flowdecidemoved`, `flowdecidered`; the estimate raised. |
| W-H6 | window | high | applied, merged with WF-R09 | F28 and §5.2 corrected (Home's `ModeBar`, `ComposeMode`); WW.1 gains Home.tsx, Project.tsx and App.tsx (with `n` in the item's route); `ViewKind` `flow` docked as a run view (§5.9; layout.ts in WW.2). |
| W-H7 | window | high | applied, merged with WF-04 | As WF-04, with 「原生工作流」 for the action class and the capability that every runtime's page draws. |
| WF-R05 | facts | medium | applied | The worker's `init` lines that read the start context (background, `{tool:…}` rendering, no plan, memory or report tools) take the flow context (F24, §2.7 lib.rs, §3.1); `worker_init_matches_section_3_1`. |
| WF-R06 | facts | medium | applied | Appendix A's kinds: `msg` with its `nest` for every `why`, `list` for lists (the window's `list` parameters joined per language); MW.0 adds the missing samples and names msg.rs's registry tests. |
| WF-R07 | facts | medium | applied | `flowKeys()` reads this spec's appendices with step 6's delimiters, now in this file; the B.6 keys registered as reworded; `docs/flow-notes.md` joins `FINISHED_BUILDS` (§3.7, §6.1). |
| WF-R08 | facts | medium | applied | §0.9's struct-literal bullet rewritten with the real literals; `ToolsIn` and host.rs's count in MW.2 and MW.3; `Manifest.flow`, `Manifest.flow_plan` and `Filesystem.only` added together in MW.2 with every literal file; stopgate.rs in MW.0 for `checks::run`'s new argument (MW.1 needs none there: plain tasks' checks hold no ticket). |
| WF-R09 | facts | medium | applied, merged with W-H6 | As W-H6. |
| WF-R10 | facts | medium | applied, merged with E04 | As E04. |
| WF-R11 | facts | medium | applied | `FlowRef {flow, node, n, output, grade}` (§2.7 manifest.rs), read by `app_tool_call` and `meets`; `submit_other_kind_refused`. |
| WF-R12 | facts | medium | applied | `stage_stop` and `submission_gate` take the submit maximum as a parameter (§2.7 pipeline.rs, §2.10, MW.3); `stage_stop_takes_its_maximum`; `reader_pushed_then_nudged` with 3 and 20. |
| WF-R13 | facts | medium | applied | `pipeline::compare_checks` split out of `normalize_verify` (§2.7, §4.8); checks are `{id, must_pass}` picks, left-out checks resolved to guards (§2.2, §4.3). |
| WF-R14 | facts | medium | applied, merged with WF-04 | As WF-04. |
| WF-R15 | facts | medium | applied | `ChoiceSource` `node` and `agent.source.node` (WW.2); the brief's input name and words in runinfo.ts (WW.3); the run engine's mirror walk covers held runs and the brief, and `pipeline-mirror.json` is in the core lane (§0.9, §3.4, MW.4). |
| WF-R16 | facts | medium | applied, merged with flows WF-22 | Run 9 restated (§6.3); §3.3 and §4.16 say a Workflow call cannot reach the core on Claude Code; the codes are held by unit tests. |
| WF-R17 | facts | medium | applied | Q1 says what "before" costs; every run-engine refusal a writer could meet is mapped to the flow's own codes (§4.3), so nothing relays a run's sentence and `flow.plan.writer` is gone. |
| WF-R18 | facts | low | applied | `PROMPT_TAGS` gains both block tags (memory.rs in MW.2); `HOW_TO_READ` `pub(crate)` (MW.3); `app-tools.json` and `pipeline-mirror.json` in the core lane's list (§0.9). |
| WF-R19 | facts | low | applied | `open_count` skips held runs; `item_busy` counts open flows in the preflight and `start_run` (§2.7 runs.rs); validation no longer calls `validate_new_run` for writers (§4.3). |
| WF-R20 | facts | low | applied | `start_lanes` replaced by the lane loop of `start_run` and `validate_new_run`'s lane count (F11, §2.7, MW.5); five callers of `create_task_inner` and runs.rs's `build_manifest` calls (F44); F30 cites :1825; `ChecksFor::Run {run, purpose, attempt}` (F9); `PatchInfo` plus an optional run (§2.4); `AgentPick` defined (§2.5). |
| WF-R21 | facts | low | applied | `list_flows()` returns `Vec<Flow>`, with `Status.unloaded_flows` and `reveal_unloaded_flow`; `flow_patch_file` takes the patch's sha (§3.4). |
| WF-R22 | facts | low | applied | The flow's input to a held run is a brief everywhere (`Run.brief`, `InputSrc::Brief`, `NewRun.brief_text`, `runs/<id>/brief.txt`, `brief_in_implement_and_review`). |
| WF-R23 | facts | low | applied | §2.1 now says step 6's merge (objects key by key at every depth), with an example; `rules_load_and_overlay` merges a map key by key. |
| WF-R24 | facts | low | applied | Q5 reworded: step 4 warns at preflight; a workflow records `SameVendor`. |
| WF-R25 | facts | low | applied | The slug is `best_of` (§2.8, B.4). |
| WF-R26 | facts | low | applied | `Ticket::attach(Arc<Job>)`, `Task.job` an `Option<Arc<Job>>` (§2.6, §2.7, MW.1). |
| WF-R27 | facts | low | applied, merged with owner WF-19 | The ACP leg named: OpenCode's registered entry with the scripted fake OpenCode of e2e-runtimes (§6.3). |
| WF-R28 | facts | low | applied, the narrowing | D10 says "what the core starts on its own" and names what stays outside (the user's tasks and their checks, step 6's stop-gate checks, the item runner); §8 item 5. |
| WF-R29 | facts | low | applied | Ledger unit kinds `flow_read` and `flow_judge`, left out of the reliability metrics (D6; §2.7 ledger.rs; §4.6; MW.3); §1.2 and §8. |
| WF-05 | owner | medium | applied, merged with E19 | The commit rule beside the physical one (D10; `commit_reserve_mb`, §2.1; §2.6; `admit.commit`); P4 records both; the memory lane shows the tighter one. |
| WF-06 | owner | medium | applied | P1 measures tasks and Secure ADE's growth only; `cold_check_mb` stays generic; the full suites' peaks are recorded once at the end baseline as an appendix to E1 (§0.7, §6.5, MW.0). |
| WF-07 | owner | medium | applied | A built-in template's flow is named from the goal's first line (§2.2, §2.8); `research` has no static list (a reader lists); the panel's criteria are keys while unchanged (B.4); `flow.sheet.prompt.label.template`. |
| WF-08 | owner | medium | applied, merged with WF-R03 | As WF-R03, with `flows::PLANNER_ROLE`. A `flow-planner` role and a policy refusal not taken (as flows WF-01). |
| WF-09 | owner | medium | applied, merged with WF-R17 | As WF-R17. |
| WF-10 | owner | medium | applied | Codes `flow.plan.text_range`, `flow.plan.top_range`, `flow.plan.same_vendor`, `flow.propose.limit`, `flow.rules.syntax`; keys `flow.field.name`, `.goal`, `.rubric`, `.criterion`, `.path`, `flow.verify.counts`, `flow.merge.files`, `flow.detail.turns`, `flow.grade.empty`, `flow.mem.unit.worker`. `catalogs_have_this_steps_keys` already holds every rendered key to the appendices. |
| WF-11 | owner | medium | applied, merged with flows WF-34 | Load ranges are exported constants of `flowrules.rs` (§2.10, D17); `max_parallel` and `host_retries` range from 0; `plan.flows_kept` (§2.1); the audit's detail clipped at `evidence::DETAIL_CHARS` (§3.6). |
| WF-12 | owner | medium | applied, the narrowing | D10 names what stays outside the admission and why; §8 item 5. Admitting step 6's plain-task checks or the item runner's tasks not taken: both are work the user started, which never waits (Q3's reason). |
| WF-13 | owner | medium | applied | One machine lock for both lanes' heavy steps, with a memory floor from P1 (§0.9, §7's rules, MW.0). |
| WF-14 | owner | low | applied | A batch's ticket waits with the batch's own `cancelled`; a flow's batches end when it stops or is discarded (§2.7 runs.rs, §4.5); `check_batches_hold_tickets`. |
| WF-15 | owner | low | applied | `confirm_taint` dropped from Approve, with `flow.proposal.taint`, `flow.sheet.tainted.confirm` and the old e2e 1e; the chip and the risk stay; Apply keeps its tick (§3.4, §4.4). |
| WF-16 | owner | low | applied | `lanes_max` 2 to 26 (`LANES`), a judge's candidates at most 26 (`flow.plan.candidates` takes `max`); a lane count past `CARD_LANES_MAX` (§2.10, §5.4). |
| WF-17 | owner | low | applied | P3 runs alone and records memory beside each exit; a memory failure changes no data (§0.7). |
| WF-18 | owner | low | applied | `judge.aggregate` dropped from the data; Borda stays a fact of the code (§2.1, §2.10). |
| WF-19 | owner | low | applied, merged with WF-R27 | As WF-R27. |
| E09 | engine | medium | applied | The state order of §2.5: AwaitingDecision only with nothing running, `NeedsYou(Memory)`, the budget's left and need, skipped terminals end Done with issues; `flow.why.memory`; `step_cases`. |
| E10 | engine | medium | applied in part | A stage's or worker's `run_check` is charged to its own ticket and its estimate adds its largest check (§2.6, §2.7 lib.rs, MW.1; `stage_run_check_charged_to_ticket`). Routing step 6's plain-task lanes through the admission not taken: they belong to a task the user started (D10, §8). |
| E11 | engine | medium | applied | Owners take turns round-robin, in order within an owner, no overtaking; a flow queues one worker at a time (§2.6, §4.5); `admit_decide_cases` with two flows and a pipeline. |
| E12 | engine | medium | applied | `Task.ticket` held from the start until `on_host_exit` has read the peak (§2.6, §2.7); `ticket_held_until_exit`. |
| E13 | engine | medium | applied | The flow's watchdog on `WorkerStarted`; the attempt's queued and started times (§2.5, §4.5); for runs `Event::StageRuntime` stamps `started_ms`, `waited_ms` is kept and nothing is charged before the task started (§2.7 pipeline.rs, MW.1); cases in `stage_start_waits_for_admission`. |
| E14 | engine | medium | applied, its option (b) | Writers take no effort, turn or minute caps (`flow.plan.writer_field`); `caps.write` keeps budget and rounds; the editor shows stage caps read-only (§2.1, §2.2, §5.3, §8). Carrying them through `StageReq` not taken: the run engine's per-kind caps and role effort are tested behaviour of step 4. |
| E15 | engine | medium | applied | D22: the plan is resolved at validation and its sha covers the resolved plan; an agent not ready at its start ends `StartFailed` (§4.3, §3.4). |
| E16 | engine | medium | applied | The invariant restated and `OverCap` (D11, §4.10, §2.5); `never_overspends` feeds costs above caps; e2e 6a's arithmetic corrected. |
| E17 | engine | medium | applied | `InstState::Core`; a restart ends it interrupted and removes its tree; readers charged by model calls (§2.5, §4.12); `restart_cases`. |
| E18 | engine | medium | applied, merged with WF-R04 | As WF-R04, with `flow.plan.type`, `flow.plan.kind`, `flow.plan.version`. |
| E19 | engine | medium | applied, merged with owner WF-05 | As owner WF-05. |
| E20 | engine | medium | applied | Peaks keyed by kind (`task:<runtime>:worker`, `:stage`, `:plain`); plain tasks' for display only (§2.6, §2.9). |
| E21 | engine | medium | applied | A best_of ranks by its clean room's checks when it ran, else by its verify after writes (D7, §4.8). |
| E22 | engine | medium | applied | `plan.concurrency_max` and `flow.plan.top_range`; the flow keeps the count, a held run counting one while it has a live stage or batch (§2.1, §4.3, §4.5). |
| E23 | engine | medium | applied, merged with flows WF-05 | As flows WF-05. |
| E24 | engine | medium | applied, merged with owner WF-03 | A lone writer may own the whole tree (empty `owns`), which overlaps every path, so it is refused beside any other writer (§2.2, §4.3). |
| E25 | engine | medium | applied | Trees named per node, `<flow>-m-<node>` and `<flow>-v-<node>`, within 48 bytes (§2.9, §4.8); `check_name_accepts_flow_trees`. |
| E26 | engine | low | applied | `keep_trees()` includes records that did not load (§2.7 runs.rs, §4.12). |
| E27 | engine | low | applied, merged with flows WF-25 | The flow's Resume resumes held runs the restart stopped (D14, §4.12); e2e 7c. |
| E28 | engine | low | applied another way | Held runs are named `<flow id> · <step id>` (as W-M12 asks), so no plan name can pass `MAX_RUN_NAME_CHARS` (§2.10, §4.7). |
| E29 | engine | low | applied | `start_stage` resolves the runtime before it waits (§2.6, §2.7 runs.rs). |
| E30 | engine | low | applied | `admit.max_parallel_per_runtime` is data now, with `admit.runtime_count` (§2.1, §2.6, P3). |
| WF-10 | flows | medium | applied, merged with E14 | As E14. |
| WF-11 | flows | medium | applied | `BestOf.lanes: Vec<LaneAgent>` (§2.2), each lane resolved and checked (§4.3); the built-in template asks for distinct runtimes or vendors; `lane_b` and `lanes_extra` filled from the lanes (§4.7); per-lane rows on the sheet. |
| WF-12 | flows | medium | applied | `flow_plan_start(..., budget_usd)`; the budget kept with the planner's proposals and enforced by `flow_propose` (§3.4). |
| WF-13 | flows | medium | applied in part | The note for a planner that ends without a proposal, its two actions and Home's card (as W-M11, §4.2); Revise starts a new planner task when the old one has ended or has no proposals left (§3.4). A push at the planner's stop not taken: it needs step 6's stop path in MW.2, and the planner is attended, so the note gives the way on. |
| WF-14 | flows | medium | applied | `FlowProposal`, `ProposalSource`, `ProposalState`, `AgentPick` defined, with supersession and keeping (§2.5). |
| WF-15 | flows | medium | applied | `FlowAction::StopInst`; a user's stop is never skipped automatically (§2.5, §4.11); `flow.action.stop_one.label`; `step_cases`. |
| WF-16 | flows | medium | applied | `Retry` may raise that worker's caps within its kind's range, reserved and audited (§2.5, §4.10, §4.11); `WorkEnd::Quota {resets_at}` and `flow.end.quota.resets`. |
| WF-17 | flows | medium | applied | Choose against the ranking until something reads the best_of, and always at the decision for a terminal one; audited `by: user`; the walkthrough says so (D7, §4.8, §5.5). |
| WF-18 | flows | medium | applied, merged with W-H4 | As W-H4. |
| WF-19 | flows | medium | applied, merged with WF-04 | As WF-04. |
| WF-20 | flows | medium | applied | `reserve` in `admit.alone` and `flow.risk.memory` (Appendix A). |
| WF-21 | flows | medium | applied as E10 | A stage's `run_check` is charged to its ticket rather than queued: queued behind units that wait for the stage's own memory, it would deadlock. |
| WF-22 | flows | medium | applied, merged with WF-R16 | As WF-R16. |
| WF-23 | flows | medium | applied | Letters by rotation from one shuffle; position balance tested (§4.8, `judge_inputs_blind`, e2e 4b). |
| WF-24 | flows | medium | applied, merged with E16 | As E16. |
| WF-25 | flows | medium | applied, merged with E27 | As E27. |
| WF-26 | flows | medium | applied | Prepare makes only the read tree; setup and the baseline run when the first writer or verify is ready (§4.5; `TakeBaseline`, `BaselineTaken` in §2.5). |
| WF-27 | flows | medium | applied, merged with WF-R17 | The run engine's refusals mapped to the flow's codes (`flow.plan.phase_edit_none`, `flow.plan.phase_edit_ask`, `flow.plan.stage_role_unfit`, hosts, ranges); the composer's `flow.compose.phase_readonly` (§4.3, §5.2). |
| WF-28 | flows | medium | applied | Cold task figures are the larger of P1's fake-task peaks and H2's real sessions, both recorded in E1; `cold_check_mb` generic (§0.7). |
| WF-29 | flows | medium | applied | `on_fail` only on reads, judges, writes and map bodies (`flow.plan.on_fail`); Skip refused on merge, verify and decide; dependents skipped; skipped terminals end Done with issues (§2.5, §4.3, §4.11). |
| WF-30 | flows | medium | applied | The sheet's unattended line, the role chip's rights (`flow.rights.*`), `flow.risk.shell_ask` (§4.3, §5.3, B.2). |
| WF-31 | flows | medium | applied | The item's checks join the terminal producer as must-pass at resolution (§4.3); a flow without a patch never marks its item done and says so (§4.13, `flow.walk.item_open`). |
| WF-32 | flows | medium | applied | The `pipeline` template dropped from v1 (D15, §2.8); `best_of` named 「三条线路 + 评判」; a hint per mode (B.1); the equivalence claim removed (D15, §4.15). |
| WF-33 | flows | medium | applied | The estimate restated per milestone with a 75-to-95-hour wall-clock range (§1.1); Q1 gives both sides. |
| WF-34 | flows | low | applied, merged with owner WF-11 | As owner WF-11. |
| WF-35 | flows | low | applied | Ranking without a clean room (as E21); a held run's clean room skipped when a verify stands on it (D9, §4.7); trees per node (as E25). |
| WF-36 | flows | low | applied | `policy.flow.foreground_agent` with its model text (§3.3, Appendix A). |
| WF-37 | flows | low | applied | e2e 3c restated: a Write refused by the policy, a check's output reverted by the scan (§6.3). |
| W-M1 | window | medium | applied | The graph's widths (`GRAPH_COL_MIN`, `GRAPH_COL_MAX`, `GRAPH_GAP`, `GRAPH_COMPACT_BELOW`, `FLOW_SIDE_FROM`), its own sideways scroll (an `EXPECTED` entry), gutter edges, the sheet's narrow layout, the head's order of giving way at 560 px, compact map counts (§5.1, §5.3, §5.4, §5.9); view `flowdeep`. |
| W-M2 | window | medium | applied | `MUST_SEE` for every view at all sizes in both languages, `narrow` defined, the new mock states and views, screenshots in en and at 1080 (§5.9, §7). |
| W-M3 | window | medium | applied | Decide rows are checkboxes: Space and Enter toggle, Ctrl+Enter continues; select all and none; nothing kept disables 继续 (§5.4, §5.7, B.3). |
| W-M4 | window | medium | applied | Sheet states `checking`, `revising`, `superseded`, `blocked`; Esc keeps the proposal pending with the edits kept; only 不用了 rejects, "Reject plan" in en (§5.3, B.2). |
| W-M5 | window | medium | applied | One order in the strip; `flow.home.hint`; the flow card's lines; flows in the inspector, the badge and the status bar; the working count counts each flow once (§5.6). |
| W-M6 | window | medium | applied | `flow.why.budget {left, need}`; the add-budget popover's keys; "this step"; estimated marks and the plan line on the spend bar; the forecast's subscription line (§4.3, §5.4, B.2, B.3). |
| W-M7 | window | medium | applied | `LANE_HUES` for lanes A to F, named in §5.8 as the one new colour; group texts for N lanes; the lane table and 「对比 A 和 B」 (§5.4, §5.6, B.3). |
| W-M8 | window | medium | applied | Item squares by shape in forced colours, the grid one image, the items a list in the detail; column groups and `flow.card.reads`; ← → to the nearest card; polite announcements (§5.1, §5.4, §5.7, §5.8). |
| W-M9 | window | medium | applied | The memory lane shows the unit whose turn it is and a list for the rest; template chips as a radiogroup with 「更多模板…」 and delete; FlowRows sorted with older ones folded; nested rows collapsed; the filter matches flows (§5.2, §5.4, §5.6). WW.4 keeps only the settings list. |
| W-M10 | window | medium | applied | The lane's track is available memory plus the running peaks, with growth hatched and the next unit's ghost (`memLane`, §5.4). |
| W-M11 | window | medium | applied | `flow.planner.no_plan` with 再试一次 and 用模板开始, a strip card, view `flownoplan` (§4.2, §5.6). |
| W-M12 | window | medium | applied | No name in an app sentence: `run.flow_held`, `flow.held.banner`, `flow.home.sheet` and `flow.mem.unit.*` carry none; `flow.row.kind` as role description; the name field framed; held runs named by ids; hostile names in the gallery (§3.7, §5.1, §5.3, §5.9). |
| W-M13 | window | medium | applied | The item panel's busy rule covers flows (`flow.item.busy`) and lists its flows; runs.rs's `item_busy` counts flows (`flow.start.item_busy`) (§2.7, §5.2). |
| W-M14 | window | medium | applied | Verdict words by kind (`flow.verdict.red.verify`; a writer uses its run's grade words); two decide titles; a map over no items is green (`flow.map.empty`) (§4.8, B.3). |
| W-M15 | window | medium | applied | `flow.action.discard.confirm`; the run's words 放弃 and 保留为分支 (B.3). |
| W-M16 | window | medium | applied | `Status.unloaded_flows`, `reveal_unloaded_flow`, `flow.unloaded.*`; `FlowRulesView.fallback` shown in the composer and in Settings; views `flowunloaded`, `flowrulesfb` (§3.4, §5.6). |
| W-M17 | window | medium | applied | Keys for the items editor, the provider, turns, attempts, inputs, criteria words, letters and unanchored findings; activity codes; `flow.state.waiting_memory` with its rule (§5.4, Appendices A and B). `flow.field.inherit` not added: nothing is left to inherit once the plan is resolved (D22). |
| W-L1 | window | low | applied | The plurals and words it lists (Appendices A and B). |
| W-L2 | window | low | applied | Typical minutes, `flow.risk.large` (`plan.large_agents`), 「先试 N 项」 (`plan.slice_items`), Windows' attention request, per-frame updates with `FLIP_MAX` (§2.1, §4.3, §5.1, §5.3, §5.6). |

**Refuted highs**: none. Every high was kept by both of its skeptics; where they narrowed a high's claim (the admission stalls at the readings H1 records, not at every moment; fast mode was already off for workers; OpenCode's reads are asked, not observed), the revision follows the narrower claim and the fix that goes with it.

**Rejected**, in short (each row above gives the reason): the reserve as a share of free memory (WF-R01); an interim reader grade (WF-R02); a policy refusal, a new code or a `flow-planner` role for the planner (WF-R03, owner WF-08, flows WF-01); section citations in reports, for now (owner WF-02); refusing DismissEvidence or a run's own Reverify on held runs, and a sha guard on `RunChanged` (E04); merging chained writers (E06); `record_observed` for OpenCode (E08); a full `Agent` per writer stage (flows WF-02); `FlowWhy::GitConfigChanged`, DismissEvidence on a merged patch, and a failed verify setup as NeedsYou (flows WF-05); a reserve-0 e2e override (flows WF-06); changing `isWorking` (flows WF-07); admitting step 6's plain-task checks and the item runner (E10, owner WF-12); carrying writer turns, minutes and effort into `StageReq` (E14); a push at the planner's stop (flows WF-13); queueing a stage's `run_check` (flows WF-21); `flow.field.inherit` (W-M17).

### R.2 Gatekeeper review (2026-12-26)

**What the gatekeeper found.** The spec turned step 6's plain-task gate off for workers and counted the loop rules and the compaction brief among the hooks that return early (§2.7's stopgate.rs row), while step 6's fix stage had left loops and the compaction brief to plain tasks (S6§4.11 "Plain tasks only", S6§8 limit 22), because a stage refuses the interrupt that answers the second signal. So no worker and no stage was ever told it was looping, or stopped for it: an unattended worker that loops burns its whole cap unseen, against the owner's requirement that every worker get step 6's gate (§1.1's cut line, §1.3), and unattended fan-out is where loops waste the most money. D23 closes the gap: the flow's and the run engine's own code apply step 6's loop rules and compaction brief, and answer the second signal with an end (a worker's `Looped`, a stage's attempt `Looped`), never an interrupt. The estimate rose from about 103 to about 109 agent-hours.

**Choices made in applying it.** The note goes as step 6 sends it on each runtime: D23 names the way for a runtime without batch context, and on Claude Code, whose adapter sends `batch` for every session (F45), it goes in the `batch` reply, so it reaches the worker before a second signal in the same turn. The note's last clause names the hand-in for workers and stages, never the user (S6§F15). A looped plan attempt routes as a plan with no hand-in, so a plan approval the user asked for still holds. Of the window's parts, the card, the detail, needs-you and the worker pane wait for MW.3 and go to WW.2; the walkthrough's part is the ledger's end cell, which WW.3 builds, beside the run view's parts that wait for MW.4. Step 6's spec itself is edited by MW.4, not by this review.

**After two verifiers read the edit** (2026-12-26), these choices were added or changed:
- **The compaction brief restates the task** a compaction can drop (a worker's node prompt and item; a stage's run goal and round note), quoted and clipped at `limits.brief_request_chars`, before the block D23 names, which stays whole. The blocks are system text, which a compaction keeps on every runtime that runs workers or stages (`system_append: native`); the task rides in the first message, which a summary can drop, and restating the goal is what step 6's brief is for (S6§4.12); S6§4.11 had already asked for a stage's brief built from its goal and inputs. For workers this adds to the letter of D23's worker brief, so it waits for the gatekeeper's word; without it the brief restates no goal.
- **Only a looped implement attempt starts a round** (`Cause::Loop`). A new round restarts at implement, whose agent has nothing to redo for a tester's or a reviewer's loop, and at `max_rounds` it would add `RoundsExhausted` though nothing was sent back; so a looped plan, test or review attempt routes as one of its kind that handed in nothing, as every other such end does, and its end and cause show on its node. This narrows D23's new round to implement attempts, so it too waits for the gatekeeper's word. The other answer, one more attempt of the same stage in the same round as `HostFailed` gets, was not taken: it spends again on the same signal and needs a stage block line of its own.
- **The loop state lives for the attempt**: pushes and the nudge keep it, and a message the user types in the pane starts it again and drops a waiting note, as step 6 does for a plain task's new message.
- **Stages' loops count in step 6's `loops_per_100`** for their key, as their tool calls already do (S6§4.9); workers' units stay out of the metrics (D6). MW.4 edits that line of step 6's spec.
- **`loop_what` is new and speaks in the third person**, writing a read's path with `block_path` in the stage block and in a worker's first message alike; the note keeps step 6's words, its "you read …" among them.
- **One reply per request**: a worker's or a stage's `batch` and `compacted` requests go to the flow or the run instead of stopgate, never to both.
- **`endText`** draws an attempt's end at every `END_TEXT` site, a looped one with its cause, so a loop that starts no round still shows why; with the order "before" it stands beside `END_TEXT`'s eight literals until 6.U2.
- **Words**: `flow.end.looped`, `run.end.looped` and `ev.run.cause.loop` say 「被停止」, a stop made by the core as in `flow.end.stopped`, not 「被停下」, step 6's word for the agent's own stop.

**The gatekeeper's word** (2026-12-26): all three choices above that waited for it are accepted as written: the task in a worker's compaction brief, a new round only after a looped implement attempt, and a message the user types in the pane starting the loop rules again. `EndReason::Looped`'s text is shortened to "was stopped for repeating itself", so a later stage's input does not name Secure ADE twice.

| Section | What changed |
|---|---|
| Head, Inputs, Notation, Words | R.2 named; the gatekeeper's re-reading listed; every agent gets step 6's loop rules, and every pipeline stage its note and compaction brief; the compaction brief told apart from a held run's brief; the dagger list gains `adapters/claude-code/main.ts` and step 6's spec |
| §0.1 | F45 (step 6's loop rules and compaction brief: plain tasks' only, answered by an interrupt a locked task refuses) and F46 (a run's rounds, causes and stage ends; the stage map's cause edges); the citations of F14, F30 and F45 into the adapter and step 6's spec daggered, F30's moved to :1831 and F45's limit 22 cited at :1862 |
| §0.4 | Gap 1 names D23 |
| §0.5 | D23 added; D4 and D15 point at it, D4's plain gate unchanged; after verification D23's compaction brief restates the task and only a looped implement attempt starts a round |
| §0.6 | Item 4 says `loop` nodes, apart from D23's loop rules |
| §0.8 | Q1's "before" delay is now 80 to 100 hours; with "before", `endText` stands beside `END_TEXT`'s literals until 6.U2 |
| §0.9 | Step 6's `evidence.rs` (MW.3) and step 6's spec (MW.4 only: §4.9's metric line, §4.11, §5.3, §5.5, §8 limits 19 and 22) in the core lane; `evidence.rs` and `Evidence.tsx` among the shared files |
| §1.1 | MW.3, WW.2, MW.4 and WW.3 rows; the cut line; the loop rules do not slip; the estimate (MW.3 18, MW.4 19, WW.2 12.5, WW.3 8.5: about 109 agent-hours, about 80 to 100 hours on this machine); MW.4's new round after an implement attempt only; WW.3's end with its cause in Compare too |
| §1.2 | `loop` nodes (MW.6) told apart from D23's loop rules |
| §1.3 | The first-class-worker row: its mechanism, §4.7, MW.4, the loop tests and e2e 11; a stage's attempt ends `Looped` |
| §2.5 | `WorkEnd::Looped {signal}`; the event `WorkerLooped`, ignored once the attempt has an end; the loop's `StopWorker` |
| §2.7 | lib.rs (a worker's and a stage's `batch` and `compacted` requests sent to the flow and the run instead of stopgate, one reply each; their call views, results, compaction events and the user's messages; the worker's loop state in `flows.rs`; `stop_as`), pipeline.rs (`EndReason::Looped` and its text, `Attempt.looped`, `Event::StageLooped`, `Cause::Loop` after an implement attempt only and the no-hand-in route after any other, `select_inputs` and `rework` taking `Loop`, `block_path` `pub(crate)`), runs.rs (the stage's loop rules with their state for the attempt, note, compaction brief with the run's goal and round note, and ledger `loops`, counted in `loops_per_100`), stopgate.rs (its hooks stay off; `carried` shared), a new evidence.rs row (the shared call view, `loop_note`'s way out, `loop_what`: new, in the third person, with the path writer its caller passes) |
| §2.10 | The answer to a second signal kept in code (a new round after an implement attempt only); step 6's loop data reused, no new key |
| §3.1 | Step 6's `batch` and `compacted` requests already reach the core for every task: no adapter change |
| §3.5 | No event of its own; `UiEvent::Loop` stays plain tasks' |
| §3.6 | `flow_worker_ended` gains `loop` and `count`; how a loop is audited (`loop_detected`, `note_carried`, `task_stop_requested {by: core, loop}`, `stage_ended`, and `run_loop` after an implement attempt) |
| §3.7 | `run.` and `ev.` among the first segments this step's keys use |
| §4.6 | A worker's loop rules (their state kept for the attempt, started again by the user's message), note, stop, `Looped` end and compaction brief; the loop line for a Retry or a Resume; the per-runtime table's row |
| §4.7 | Every stage's loop rules (their state kept for the attempt), attempt end, `loop` round after an implement attempt, the no-hand-in route after a plan, test or review attempt, and compaction brief with the run's goal; S6§8 limit 22 lifted |
| §4.9 | `Looped` is red |
| §4.11 | Rows for a looping worker and a looping stage, named from the first signal; a budget stop with no work yet waits for `ExtendRun` |
| §4.12 | Loop counts are lost at a restart |
| §4.14 | The loop note's way out (S6§F15), the Retry or Resume line, the stage's cause line, `EndReason::Looped`'s text, `loop_what` in the third person with `block_path`, the compaction briefs with the task |
| §4.15 | Standalone pipelines get D23's loop rules and compaction brief |
| §5.4 | The looped end and cause on the card, in the detail's evidence band and in needs-you |
| §5.5 | The ledger's end cell names a loop's cause |
| §5.6 | The worker pane's carried notes and divider line, no loop card; a stage's loop in the run view and on the stage map: `endText` at every end site, the edge label's clipped paging path, and `END_TEXT` under the order "before" |
| §5.9 | The mock's audit flow, held run (a looped implement attempt and a looped review) and worker pane extended; the gallery's hostile path; no new view |
| §6.1 | `step_cases`' `WorkerLooped`; `worker_loop_note_then_end`, `worker_loop_retry_line`, `worker_compaction_brief`; `stage_loop_ends_attempt`, `loop_cause_in_next_block`, `stage_loop_note_and_brief`; an `evidence.rs` row; the window's word and cause cases; after verification the `StopInst` case, the Resume line, the paging path through `block_path`, the user's message, the tester's and reviewer's routes and `endText` |
| §6.3 | Run 11 on Claude Code and pi |
| §6.4 | Mutations `worker_loop` (MW.3) and `stage_loop` (MW.4) |
| §7 | MW.3 and MW.4 files and done-when (MW.4 rewrites step 6's spec where D23 changes it: §4.9's metric line, §4.11, §5.3, §5.5, §8 limits 19 and 22); WW.2 and WW.3 files and done-when (WW.3's `endText`, `Attempt.looped`, `CAUSE_PATH_CHARS`) |
| §8 | Item 16 (loop counts lost at a restart); item 18 (`loop` nodes, not the loop rules); item 22 (a loop is told once, then ended; `same_failure` can end a stage's work; a looped tester or reviewer is not tried again) |
| Appendix A | No code: the end and the cause are drawn from the records through keys |
| Appendix B | `flow.end.looped` and `ev.compacted.brief.rules` (B.3); `run.end.looped` and `ev.run.cause.loop` (B.5); after verification 「被停止」 in all three end texts, and the brief's line names the task |
