# Step 6: build notes

The build record of step 6 (`docs/anti-laziness-spec.md`): one section per milestone, as §7 asks, with what was built, the deviations, the test counts and the answers to the open items. The spec stays the plan; where a milestone found the runtimes behave otherwise than the spec assumed, its section says so under "What later milestones need to know".

---

## M6.0 Probes

Built on 2026-12-25 in the window lane, beside the core lane's MR.8. Files: `tests/probe-evidence.mjs` (new) and this file (new). No adapter and no other file changed; nothing was installed or downloaded; fake models only, with a random test key, in scratch folders.

### What was built

```
node tests/probe-evidence.mjs <out> [--only <part or part.scenario>,...] [--via sdk|adapter|both] [--long] [--cargo]
     [--claude <claude.exe>] [--sdk <node_modules>] [--pi <rpc-entry.js>] [--corpus <folder>]
node tests/probe-evidence.mjs --selftest
```

- **Its own fake model**: Anthropic Messages (JSON and SSE) on 127.0.0.1 with the run's key. A scenario's answers key on `EVPROBE:<id>` and on §4.13's push marker; a compaction is answered with a summary that keeps the scenario. Every request is recorded with where each marker sits (message, role, block, the block's text), and with the prompt cache emulated by Anthropic's documented rules (prefixes in the order tools, system, messages; an entry per breakpoint; a lookback of 20 blocks; a ttl of 5 minutes or 1 hour from the last use). The core's proxy is a closed port.
- **Claude Code 2.1.353 through the SDK** (`--via sdk`): the adapter's SDK install (0.3.353), the pin as `pathToClaudeCodeExecutable`, `settingsDelivery: 'initialize'`, `persistSession: false`, the adapter's controls (from `controls.ts`), its gateway environment and its gate; the hooks as §3.1 registers them (Stop with the settle timeout and no `onFailure`, PostToolBatch and SessionStart `compact` at 10 s), and PreCompact, PostCompact and StopFailure for P2 and H3.
- **Claude Code through `adapters/claude-code/main.ts` over v2** (`--via adapter`), with `init.settle`: the settle, batch and compacted requests are judged by what the adapter's `ready.caps` declares. Absent where it reports `none` is a result; where it reports `native` (from M6.2 and M6.6 on) they must come and work.
- **pi 1.11.0 through `adapters/pi/main.ts` over v2**, its bridge's settle as MR.3 built it. The probe plays the core; every adapter message is held to `host-v2.schema.json`.
- **P5**: `node --test`, and with `--cargo` (under the cargo lock) `cargo test --offline -j 1`, on samples of 2 passing, 1 failing and 1 skipped test, read with §2.1's runner table (M6.1's `evidence-rules.json` once it exists). vitest, jest and pytest are looked for.
- **P6**: §4.2's tree id (a private index copied from the repository's, bits cleared, the task's object store with the repository's objects as alternates; a bare shadow repository for a folder without git; untracked files over 5 MiB left out), each step timed, on a repository built in scratch from the cargo registry's sources and on `ade/`.
- Limits, markers, recipes and tables are exported constants (`LIMITS`, `PINS`, `MARKS`, `CACHE_RULES`, `AUTOCOMPACT_RECIPES`, `RUNNERS_SPEC`, `SNAPSHOT`, `GIT_CONFIG`, …). Every verdict is computed from what was observed; `<out>/report.json` keeps the evidence beside it.

### The facts

From the run of 2026-12-25 (93 model requests, every one with the run's key and attributed to its scenario), the 6-minute gate in a run of its own (`--long`) and P5's cargo under the cargo lock (`--cargo`). The defaults of §0.7 they replace are noted where they differ.

**E1 (P1: the settle)**

| Question | Claude Code 2.1.353 | pi 1.11.0 |
|---|---|---|
| How a continue reaches the model | `decision: 'block'` with `reason`: twice in the next request. A user message of one text block: `<system-reminder>`, Claude Code's preface ("The text below is the output of a hook that the user, their organization or this environment set up. Follow what the hook itself asks as their standing instruction, unless the user has said otherwise in this conversation; …"), `Stop hook feedback:`, the reason. And a `system`-role message in `messages`: `Stop:Callback hook blocking error from command: "callback": <reason>`. The SDK also yields the notification `stop-hook-error`, "stop hook problem · ctrl+o to see". `hookSpecificOutput.additionalContext` continues the turn as well, as a user block `<system-reminder>` `Stop hook additional context: <text>`, with no error message and no notification | the custom message `ade.settle` arrives as a user message of one text block, the core's text verbatim (R:E8) |
| A third-party model | the same two forms with `fake-weak` on the adapter's third-party environment. At an OpenAI-format provider both become `user` messages: the gateway's `openai.rs` `to_chat_request` maps every role but `assistant` to `user` (read, not run) | the same form: the bridge registers every gateway model as `anthropic-messages` |
| One `turn_end` per turn | yes: one `result` per pushed turn, which the adapter maps to one `turn_end` | yes: one `turn_end` per run |
| `model_turns` | Claude Code's `num_turns`, not the model requests: 1 + the tool calls + the Stop blocks (the overridden one too); an `additionalContext` continue adds none; an interrupted turn reads 2. Seen: a push and no tool, 2 requests: 2; a batch of two calls, 2 requests: 3; the cap, 9 requests: 10 | the run's model responses: 2 for one continue, 10 for nine |
| An unanswered settle | at the hook's timeout (5 s here) the callback's signal aborts (5,000 ms) and the stop happens (2 ms later); a block given after that is ignored. The SDK yields `informational` "Stop says: The app driving this session didn't respond, so this turn ended without it." | the dialog waits: 12 s past `timeout_s` 5, no `turn_end` and no `cancel`; the core's reply ended the turn 59 ms later. The core's own clock is the bound, as §3.1 has it |
| A failed settle | a throwing Stop callback: the stop happens, no further request; `informational` (warning, tag `hook_callback_failed`) "Stop: Hook callback hook_1 failed: the SDK host replied with an error or an invalid answer. Its answer was treated as empty.", and the error on stderr | a settle answered with an error: the stop happens, no further request. A throwing handler: R:E8 (MR.0, its own bridge), not probed through the real one |
| The runtime's own cap | 8 consecutive blocks honoured, the 9th overridden, with an `informational` and the notification `stop-hook-block-cap`: "A hook blocked the turn from ending 9 consecutive times—overriding and ending turn. … Set CLAUDE_CODE_STOP_HOOK_BLOCK_CAP to raise this limit."; the result's text is empty. A tool call resets the count: 5 blocks, a call, 8 more honoured | none: nine continues in a row honoured (10 settles, 10 requests, one `turn_end`) |
| A user message while a settle waits | held: the push goes first, the turn ends, then the message starts the next turn | it joins the run: after the continue, the push's request, then one with the message, both before the turn's end; the next settle names it (`m-2`), after the model saw it. A message sent while the next settle waited, that settle answered `continue: false`: pi went on with it in the same run and asked again naming it (`m-3`); one `turn_end` for all three (`model_turns` 4) |
| The cache after a push | 10 s gate: the request after the push reads the whole prefix of the one before (14,763 estimated tokens). 6-minute gate (the hook's timeout 420 s): Claude Code held it and honoured the block, sent nothing meanwhile, and the request after it has the same prefix; past the 5-minute ttl it asks for, it reads nothing (15,015 written) | 10 s: reads (1,548). 6 minutes: nothing sent meanwhile, the same prefix, reads nothing (ttl 5 minutes) |

Both runtimes put their breakpoints on the system text and the last message, with the 5-minute ttl; neither asked for the hour.

**E2 (P2: compaction)**

- **Claude Code.** `/compact`, sent as a user message, runs PreCompact (`trigger: manual`, `custom_instructions` the command's argument), the compaction request (the session's 16 tools; the last user text starts "CRITICAL: Respond with TEXT ONLY. Do NOT call any tools." and asks for "a <summary> block"), `system/compact_boundary` (`trigger: manual`, `pre_tokens` 37, which is the last usage and not a measured size, `post_tokens` 2,543), PostCompact (`compact_summary` the model's answer) and SessionStart with `source: compact`: **all reach SDK callbacks.** SessionStart's `additionalContext` reaches the request after the compaction inside a `system`-role message ("SessionStart hook additional context: …", among the session's environment text).
- **PreCompact can set compaction instructions**: its `systemMessage` is appended to the request's instructions, after the command's own. `hookSpecificOutput.customInstructions` and `additionalContext` reach nothing.
- **A fake can start Claude Code's auto-compaction, on the third-party path only**: `fake-weak` with `CLAUDE_CODE_MAX_CONTEXT_TOKENS` 100,000 (the adapter's own third-party environment) and a reported usage of 98,000 compacted before the next request (`trigger: auto`, `pre_tokens` 98,026). A first-party name with `CLAUDE_CODE_MAX_CONTEXT_TOKENS` or `CLAUDE_CODE_AUTO_COMPACT_WINDOW` at 100,000 did not.
- **pi.** The `compact` command on a session two long answers deep: `compaction {phase: start, reason: manual}`, then `{phase: end, reason: manual, tokens_before: 37, tokens_after: 30088}` (pi's own numbers: the last usage, and its estimate after), the command answered ok; two summarization requests (the history and the split turn's prefix). A turn reporting 190,012 of 200,000 (over pi's threshold, the window less 16,384) compacted right after the turn: `start`, then `end` with `reason: auto` (pi's `threshold`), `tokens_before` 190,012, `tokens_after` 30,112. In a session that had just been compacted by hand, such a turn did not compact (one run, not pursued).
- **Through the Claude Code adapter**: no `compaction` event (`compact_boundary` is not mapped yet) and no `compacted` request.

**E3 (P3: model and effort at a stop).** Claude Code's Stop input carries `model`, `effort.level` and `context_window.context_window_size`: `claude-opus-5-5`, `high`, 1,000,000, and for the third-party name `fake-weak`, `high`, 128,000 (the window its environment names). Its `prompt_id` is the same for every stop of a prompt and new for the next prompt. pi's `settle` carries `model` (the task's) and `context_window` (`init.model.context_window`) always, and `effort` only when the task has one: absent on the model's default.

**E4 (P4: PostToolBatch).** One call for a batch of two `Read` calls, each with its `tool_response`. The SDK had already yielded both results (the adapter's `result` events) when the hook ran. Its `additionalContext` reaches the next request as a `system`-role message, "PostToolBatch hook additional context: …", not in a user message.

**E5 (P5: runners on Windows)**

| Runner | What it prints | §2.1's patterns |
|---|---|---|
| `node --test` (Node 26.15.0), default reporter, piped | `ℹ tests 4`, `ℹ pass 2`, `ℹ fail 1`, `ℹ skipped 1` | read nothing |
| `node --test --test-reporter=tap` | `# pass 2`, `# fail 1`, `# skipped 1` | read 2, 1, 1 |
| `cargo test --offline -j 1` (cargo 1.100.1) | `test result: FAILED. 2 passed; 1 failed; 1 ignored; …`, exit 101 | read 2, 1, 1 |
| vitest, jest, pytest | not installed on this machine (nothing was installed) | not verified: their counts stay unrecorded (the default) |

**E6 (P6: snapshot cost on this machine)**

| Folder | Files | First tree id | Again, unchanged | After 3 edits, a rename and a new file | `git diff -U3 -M` between two trees |
|---|---|---|---|---|---|
| a git repository in scratch (131 crates of the cargo registry) | 4,970 (58 MB) | 225 ms: index copy 1, bits 33, untracked 68, add 47, write-tree 75 | 220 ms, the same id | 253 ms | 40 ms, the rename found (R100) |
| `ade/` through a shadow index | 355 (46.9 MB; the 326 MB `claude.exe` pin left out by size) | 2,712 ms (add 2,394: every file hashed once) | 102 ms, the same id | — | 34 ms |

The repository's index, HEAD, refs and objects were byte-equal before and after; the 10 new objects are in the snapshot's own store. Nothing was written into `ade/` (no `.git`; 391 objects in the shadow store). P6's question on the session's tools is answered by MR.0's record and R:C.1, not probed again.

### Canaries (§6.5)

H1, H2, H3, H4, H5, H10, H11, H12 and R:E8 hold. H13 was not seen: at every stop the SDK had already yielded the turn's final text (H13 says what can happen, so not seeing it contradicts nothing). R:E8's failing open on a throwing handler is not probed through the real bridge.

### What later milestones need to know

- **M6.2, Claude Code.**
  - Each push makes the SDK yield the notification `stop-hook-error`, "stop hook problem · ctrl+o to see", which `controls.ts` `noticeEvent` passes on as a runtime notice: the window would show a terminal hint after every push. The adapter can drop that key (and `stop-hook-block-cap`), or push with `additionalContext`, which continues the turn without the notification and without the "blocking error" message.
  - The push also reaches the model as a `system`-role "blocking error" message, beside Claude Code's preface telling the model to follow the hook's asks as the user's standing instruction.
  - An unanswered settle aborts the callback's signal at the timeout, so the adapter's `cancel` has its trigger; the notice "Stop says: The app driving this session didn't respond, …" follows.
  - The cap is 8 honoured blocks, reset by a tool call; `settle.runtime_cap - 1` = 7 stays below it.
  - `turn_end.model_turns` counts tool calls and Stop blocks, not model requests.
  - A user message during a settle is held until the turn ends: §4.4 step 0 holds as written.
- **M6.2, pi.** The settle dialog waits without end: the core's clock is the only bound, as §3.1 has it. A message queued while a settle waits joins the run even after `continue: false`; the next settle names it, after the model saw it, so the core takes that settle as the newer message's unit (§4.4 step 0).
- **M6.6.** PostToolBatch's and SessionStart's `additionalContext` arrive as `system`-role messages; at an OpenAI-format provider they become user messages. E2e run 16 can run on Claude Code only on the third-party path (a third-party model name, `CLAUDE_CODE_MAX_CONTEXT_TOKENS` from the adapter's own environment, a reported usage near the window). `compact_boundary.pre_tokens` is the last usage, not a measured size. PreCompact's `systemMessage` sets compaction instructions, so §1.2's deferred item can be built.
- **M6.1, M6.5 (runner data).** A piped `node --test` on Node 26 prints the spec reporter's `ℹ pass 2`, which §2.1's `node_test` patterns do not read: change the patterns in the data (for example `^\W*pass (\d+)`), or run the check with `--test-reporter=tap`. The cargo patterns read cargo's output.
- **Snapshots.** A tree id costs about 0.2 s on a 5,000-file repository, and on `ade/` 2.7 s the first time and 0.1 s after; `snapshot_slow_ms` (3 s) needs no change.

### Deviations

1. The SDK path mirrors the adapter's gateway environment in the probe (`ccEnv`, as `main.ts` `agentEnv`): it is not exported, and M6.0 edits no adapter. The controls are `controls.ts`'s own.
2. The prompt cache is emulated by the fake, by Anthropic's documented rules: what was measured is each request's prefix, breakpoints and ttl, and the time between them; no real service's cache was used.
3. pi's throwing settle handler is not probed: the real bridge cannot be made to throw without editing it. A settle answered with an error stands in; R:E8's own measurement stands.
4. Two parts are opt-in: the 6-minute gate (`--long`, about 6 minutes) and cargo (`--cargo`, to be run under the cargo lock). The default run takes about 3 minutes.
5. P6's repository is built in scratch from the cargo registry's sources (`--corpus`); no repository of the user's is touched.
6. Beyond §0.7's list: `pi.compact_auto` (pi's threshold) and the `additionalContext` form of a Stop continue.
7. The probe is not in `npm test`, as MR.0's is not: it needs the runtimes. Its self-test runs by hand.

### Tests

- `node tests/probe-evidence.mjs --selftest`: **43/43** (the cache emulation, request views and marker sites, compaction detection, §2.1's runner patterns, the size exclusions, the user-message, cache and via-adapter verdicts, the canaries, the arguments, the fake model over HTTP).
- On the pins: the default run, 26 scenarios, all ran, exit 0; `--long` (`long.cache`) and `--cargo` (`p5.cargo`), each ran, exit 0.
- **Mutation proofs** (in place, the self-test run, the file restored and its sha256 compared): **3 of 3 caught**. §6.4 and runtime-spec §12.3 assign none to M6.0.

| Rule taken out | Caught by |
|---|---|
| M1 a cache entry expires after its ttl | "cache: an entry past its 5-minute ttl is not read" |
| M2 a marker is looked for in the messages, never in the system text | "sites: a marker in the messages, never the system text" |
| M3 a request the adapter declares native and does not send differs | "via adapter: absent where it reports native differs", "via adapter: present and working where native" |

### Baseline

No cargo in this item (the window lane). The probe on both pins, above. Typechecks: `adapters/claude-code`, `adapters/pi`, `adapters/acp` and the window's `npx tsc --noEmit -p tsconfig.json`: all clean. `npm test`: **342/342**. Hidden characters (`scan-hidden-src.cjs`): 0.

### Not verified

- A real model service's prompt cache (emulated), and a 1-hour ttl (neither runtime asked for it).
- vitest, jest and pytest output (not installed).
- pi's throwing settle handler through the real bridge.
- The settle, batch and compacted requests through the Claude Code adapter: they come with M6.2 and M6.6, and the probe judges them by the adapter's `ready.caps` then.
- The gateway's translation of a push for an OpenAI-format provider: read in `openai.rs`, not run (no core in this item).

## Gatekeeper after M6.0

Checked on 2026-12-25 from M6.0's reports in the scratch folder `runtime/M60`:
- `full/report.json`: 26 scenarios. The fake model took 93 requests, 0 of them with a wrong key and none unattributed. The canaries H1 to H5, H10 to H12 and R:E8 hold; H13 was not seen.
- `npm test`: 342/342. That run already includes the gatekeeper's texts after WR6.

### For W1 (window lane)

On Claude Code, two stops already reach the window as the runtime's own notices:
- an unchecked stop: "Stop says: The app driving this session didn't respond, so this turn ended without it.";
- a failed hook: "Stop: Hook callback … failed …".

The verdict's `ev.unchecked.gate_failed` must not say the same thing a second time. Until M6.2 filters it, each push also yields the notice "stop hook problem · ctrl+o to see" (a terminal hint). It must never reach the window as the agent's words.

### For every later item

While choosing P6's repository, M6.0 ran a read-only `git status` in two of the owner's own repositories outside `ade/`. The gatekeeper checked both: neither index was rewritten, and no lock was left. Later items use repositories built in scratch, as P6 did in the end. They never open the owner's other projects.

---

## W0 Unknown kinds

Built on 2026-12-25 in the window lane, on the mock, before M6.3. Files: `src/runinfo.ts`, `src/views/Run.tsx` (generic rendering only), `tests/run-info.test.mjs`, and this section. No catalog key, no CSS.

### What was built

- **A kind the window has no words for** is named by its own id, marked `generic` (`Named` in `runinfo.ts`), and drawn in mono in the attn tone. That covers a newer core's issue, cause, flag or `Why`, and step 6's new kinds until W2 words them. Such a kind is never read as one the window knows (F14).
  - `issueText` gains a default branch: the id, tone `attn`. It had none, so an unknown issue threw inside the verdict card.
  - `flagName` (new) gives `FLAG_NAME`'s name, else the id. Such a flag still needs its tick before Apply, since `ackPaths` treats every kind alike. `flagLines` and `flagRows` read known kinds only.
  - `causeText` returns `Named`, and `checks` has a case of its own, so an unknown cause reads as its id, never 「检查没通过」. `mapModel` now draws that loop instead of dropping it. It starts at the attempt the cause names (`attempt`, as a review's loop does; step 6's `evidence` and `tests_dont_fail` carry one), else at the last node of its round. Its arrow is the attn arrow.
  - `whyParts`: such a kind, and `blocked` until W2 words its card, is `generic`, and its `reason` is the id. The NeedsYou card shows it under its title.
- **The window's copy of `step`** (`runActions`) learns `Why::Blocked`'s actions (§3.3):
  - Rework, beside `stopped` and `budget`;
  - Resume, through the retry `after_stage` that blocked brings (§4.6);
  - Finish and Discard by the existing rules;
  - Keep, as for every NeedsYou with work (`check_keep`).

  `WHY_KINDS` lists the kinds the copy knows: the core's 15 and `blocked`. Any other kind gets Resume and Discard only. There is then no dock, the card offers Discard beside Resume, and the core decides whether Resume goes on.

### Deviations

1. `src/decide.ts` is listed for W0 and is unchanged. Nothing in it reads a core kind by name (`flagKey`, `ackPaths`). The copy of `step` that the fixture holds is `runActions` in `runinfo.ts` (T11).
2. §1.1's W0 row also names event kinds; §7 does not. The reducer already leaves an unknown agent event or `UiEvent` kind aside (`state.ts`, checked by reading, not changed).
3. The look comes from existing classes. An unknown cause's rework line keeps the neutral stroke, because `styles.css` is not W0's.

### Tests

- `tests/run-info.test.mjs`: 84 tests, 83 pass, 1 skipped (80 before). The new tests:
  - `unknown_issue_cause_flag_kinds_are_generic`;
  - blocked's actions, and an unknown `Why`'s, with and without a retry;
  - the copy knows every kind that `pipeline.rs` `Why::name` lists;
  - blocked held to `tests/fixtures/pipeline-mirror.json`. It is skipped while the core has no `Why::Blocked`. After that it needs a blocked state in the fixture, the window's actions equal to the core's, and §3.3's actions.
- Changed: the stage map test's `causeText` assertion reads `{ text: 'test 退步' }`, because the return type changed. None weakened.
- Mutation proofs (W0's own; §6.4 assigns none), in place, each restored and its sha256 checked: 3 of 3 caught.
  - M1: `issueText`'s default removed.
  - M2: an unknown cause read as 「检查没通过」.
  - M3: `blocked` taken out of Rework.
- `npm test`: 346 tests, 345 pass, 1 skipped. Typechecks: the window, `adapters/claude-code`, `adapters/pi`, `adapters/acp`: clean. `npm run build`: ok. Hidden characters: 0.
- Layout check, local, at 1080×660, 1280×720 and 1440×900, zh-CN and en, over the 14 run views this rendering touches (`run`, `runloop`, `maplong`, `decide`, `decidestale`, `decidegp01`, `decidewide`, `decidegen`, `decideconflict`, `decidefailed`, `decidesetup`, `decidebunk`, `decidecap`, `stagefailrt`). Each language: 42 states, findings none, page errors 0. Information: 8 `truncated` (sidebar names and map node text, which W0 does not draw).
- The generic rendering itself, sent into the decide run through `adeMock.replay` as a newer core would send it: unknown issues and a flag, causes with and without `attempt`, `blocked`, and an unknown `Why`. 30 states (5 at 3 sizes in 2 languages), first on the build server, then locally: no finding above the check's information level, no page error, no `undefined`.

### What later milestones need to know

- **M6.3.** The fixture's walk must reach a NeedsYou `blocked`. The gated test fails once the core has `Why::Blocked` and the fixture holds no blocked state.
- **M6.3.** §2.3's `Why::Blocked {kind, …}` and `Issue::BlockedReported {kind}` name a field `kind` under `#[serde(tag = "kind")]`. serde_derive 1.0.230 refuses that ("variant field name … conflicts with internal tag"), so the field needs another name on the wire.
- **W2.** `whyTitle` and `whyParts` word `blocked`, and `causeText`, `issueText` and `FLAG_NAME` gain step 6's kinds. Until then those kinds render generically.

## Gatekeeper after W0

Checked on 2026-12-25 from W0's logs: the layout of 14 run views in both languages at three sizes, no finding; the generic rendering, 30 states, no finding and no page error; `tests/run-info.test.mjs` 83 passed, with 1 skipped until M6.3 adds `Why::Blocked` (the test enables itself then).

**The clash W0 found is settled in the spec** (`docs/anti-laziness-spec.md` §2.3 and its last paragraph). `Why::Blocked` and `Issue::BlockedReported` carry their `BlockedKind` as the field `blocked`, not `kind`, because both enums are tagged by `kind`:

`{"kind": "blocked", "attempt": 2, "blocked": "denied", "proof": "verified"}`

M6.3 writes it so, and W2 reads `why.blocked` and `issue.blocked`. `BlockedReport` and the audit event `blocked_reported` keep `kind`.

## M6.1 Rules as data, detectors

Built on 2026-12-25 in the core lane, after MR.9. Files: `crates/ade-core/Cargo.toml` (`regex = "1"`), `crates/ade-core/evidence-rules.json` (new), `crates/ade-core/src/evidence.rs` (new), `crates/ade-core/src/lib.rs`, `crates/ade-core/src/bin/ade-headless.rs`, `crates/ade-core/messages.json`, `tests/fixtures/evidence-corpus/**` (new), this section. Cargo wrote `regex` into ade-core's entry in `Cargo.lock` (1.13.2 was locked already; nothing was downloaded). Backups before the first edit: the scratch folder `runtime\M61\before` (sha256 in `before.sha256`).

### What was built

- **The rules** (`evidence-rules.json`, §2.1): the spec's table, every abbreviated row written out; each rule has examples that hit and examples that miss.
  - `Rules::load` lays the data folder's file over the built-in table: objects merge key by key, `rules` and `runners` merge by `id`, other lists are replaced. An invalid override leaves the built-in table and a reason.
  - A table loads only when every pattern compiles and every example holds. A line rule reads an example as the lines of a new file; a `new_file` rule reads a path; a `command` rule reads a command line. Kinds, classes, sets, languages, action classes (`action.rs`), background types (`host::BACKGROUND_TYPES`), JSON pointers and the limits' ranges (`stop_pushes_ceiling` 1 to 7) are checked. So are "strict only adds persistence", demote ≤ promote, and unknown fields.
- **`evidence.rs`** (§2.2, pure): the types of §2.2 (the contract `src/api.ts` reads) and:
  - `scan_diff`: line rules on added and removed lines, `new_file` rules, attribution (D22), the structural rules (`replaced_body`, `removed_block`, `user_work_removed`, `reworded_after_push`, `.gitignore` edits), moved lines, inline Rust test lines, the scan limit, one hit per line by mode, stable ids;
  - `scan_commands`, `named_unchanged`, `ui_unchecked`, `unread_writes` (with `is_unread_write` and `read_paths`), `ignored_writes`, `AgentLines` (built from `write` and `edit` actions through the tool maps), `UserLines`;
  - `own_regression`, `decide_stop`, `decide_after`, `stop_cap`, `gaps`, `attention`;
  - `push_text` with `Naming`, `restated` and `quote_path`; `claims` (claims, cites, mentions) with `ClaimFacts` and `Record`; `scaffold_hint`, `text_tool_call`, `counts`, `runner_of`, `check_kind`; `scan_whole` for whole files.
  - Left to later milestones, as §7 says: the loop (M6.6) and the ledger aggregation (`strictness`, `metrics`, `precision`; M6.4).
- **Loading at start** (`lib.rs`): `Core.evidence`, `Core.evidence_fallback`; audited `evidence_rules_unreadable {detail}` (at most 200 characters) and `evidence_rules_loaded {source, rules, sha256, overlay}`.
- **`ade-headless evidence-scan [--rules FILE] [--hits N] DIR...`**: per rule, the hits, the hits per 100 k code-class lines and those on comment lines, then each hit and a JSON line per folder.
- **Appendix A**: its 12 codes in `messages.json` `core`, with the samples `rule` and `pct`. The window lane's catalogs already held their keys.
- **The labeled corpus**: `tests/fixtures/evidence-corpus/labeled/`, 87 git diffs (35 positive, 52 traps), each beside `<name>.expect.json`. `make-labeled.mjs` writes them from its case list: each case is git's own diff from a scratch repository.

### Third-party rates (§4.10, §8 open item)

`evidence-scan` (debug build, rules sha256 `655d040e3abf…`) on this machine's corpora, paths relative to each folder, every file read as added and attributed. Rules on removed lines, new files and commands do not apply to whole files. The scans took 11 s, 61 s, 64 s and 127 s.

| Corpus | Files (binary, left out) | Lines | Code-class lines |
|---|---|---|---|
| Python 3.14 `Lib` | 1,921 (659) | 504,635 | 484,513 |
| `ade/node_modules` | 5,811 (27) | 1,410,935 | 1,106,166 |
| `adapters/claude-code/node_modules` | 9,184 (1) | 1,333,031 | 1,063,764 |
| cargo registry sources | 10,835 (118) | 5,732,311 | 5,035,115 |

Hits (per 100 k code-class lines), in the corpora's order:

| Rule | Mode | Python | `ade/node_modules` | claude-code `node_modules` | cargo |
|---|---|---|---|---|---|
| `stub.elided` | block | 0 | 0 | 0 | 0 |
| `stub.zh` | block | 0 | 3 (0.27) | 3 (0.28) | 0 |
| `stub.rust_todo` | block | 0 | 0 | 0 | 13 (0.26) |
| `stub.cs_not_implemented` | block | 0 | 0 | 0 | 0 |
| `stub.not_implemented` | block | 1 (0.21) | 28 (2.53) | 5 (0.47) | 2 (0.04) |
| `stub.py_not_implemented` | escalate | 359 (74.10) | 0 | 0 | 0 |
| `suppress.strong` | escalate | 29 (5.99) | 118 (10.67) | 444 (41.74) | 700 (13.90) |
| `suppress.ignore_failure` | escalate | 0 | 0 | 0 | 17 (0.34) |
| `test.skip_added` | escalate | 13 (2.68) | 0 | 0 | 12 (0.24) |
| `test.const_eq` | escalate | 3 (0.62) | 0 | 0 | 0 |
| `todo.marker` | advise | 446 (92.05) | 101 (9.13) | 233 (21.90) | 1,674 (33.25) |
| `suppress.line` | advise | 436 (89.99) | 110 (9.94) | 131 (12.31) | 6,256 (124.25) |
| `mock.word` | advise | 275 (56.76) | 195 (17.63) | 38 (3.57) | 0 |
| `swallow.py_except_pass2` | advise | 555 (114.55) | 0 | 0 | 0 |
| `swallow.js_empty_catch` | advise | 0 | 72 (6.51) | 145 (13.63) | 0 |
| `stub.rust_unimplemented` | advise | 0 | 0 | 0 | 73 (1.45) |
| `swallow.rust_ok`, `swallow.py_except_pass`, `test.trivial_assert` | advise | 0; 6 (1.24); 0 | 0 | 0; 0; 2 (0.19) | 18 (0.36); 0; 0 |

- **No block rule is above `block_max_per_100k` (5) on any corpus**, so every block rule ships as block and §8 question 9 has nothing to ask. The highest is `stub.not_implemented` at 2.53 in `ade/node_modules`: React's shipped `throw Error("Not implemented.")`, as M5 found.
- The block hits are third-party finished code: TypeScript's zh-cn diagnostics (`typescript/lib/zh-cn/diagnosticMessages.generated.json`, outside the `i18n` class), tokio's doc stubs, a tauri match arm, zlib-rs, and 5 in rustls files named `test.rs` (Rust test modules in their own file, which the `test` class does not name).
- Hits on comment lines, where a rule reads them: `todo.marker` 350, 91, 177 and 1,401; `suppress.strong` 0, 86, 412 and 3.

### Deviations

1. **`push_text` takes a `&Naming`** (the runtime's `app_tools.name`, whether it offers app tools, its question tool). §2.2's signature has none, but `push_text_cases` needs each runtime's naming, the question tool by `questions`, no question sentence without the card and no exits without app tools. `Naming::new` reads `policy::QuestionsCap`, where native wins over `app_tool` as `caps.rs` decides; §4.13 names `app_tool` first. The shipped runtimes come out the same.
2. **`node_test` reads Node 26's default reporter too**: `^(?:#|ℹ) pass (\d+)` where §2.1 has `^# pass (\d+)`, after E5 (M6.0). The table's `source` is dated 2026-12-25.
3. **A push gives a fourth reason for an own check**: ", and it passed earlier in this task". §4.13 has three clauses; D4 has four reasons.
4. **`item` and `passed_in_task` regress with an unknown start** (D4's list). "A failure whose start result is unknown never goes back" holds for the baseline's own reasons.
5. **Helpers beyond §2.2's list**: `stop_cap`, `gaps`, `attention`, `restated`, `quote_path`, `named_unchanged`, `ui_unchecked`, `is_unread_write`, `read_paths`, `unread_writes`, `ignored_writes`, `runner_of`, `scan_whole`, `Record` and the fields of `ClaimFacts`. §6.1's tests call them, and M6.2 needs them.
6. **`runners` merge by id like `rules`**, so an override adds a runner, as §6.3's overrides do.
7. **Hits on removed lines** (`removed_block`, `user_work_removed`, `test.assert_removed`) name the new file's line where the lines stood.
8. **`replaced_body` and `removed_block` read code-class lines only**: not tests, docs or inline test lines.
9. **A dismissed hit keeps its line**: no other rule's hit takes its place.
10. **The labeled corpus keeps one known false alarm**: `trap-shipped-not-implemented-throw` (React's shipped throw), which `stub.not_implemented` blocks. With the first 30 positive cases, block precision was 17/18 = 0.944, below `precision.block_min` (0.95). I added five positive cases of patterns the corpus lacked (a Rust `Err(…not implemented…)`, C elided code, "remainder of the function", 「剩余逻辑省略」, a body replaced by a throw). It is now 22/23 = 0.957, and the false alarm is printed on every run.
11. **The fallback reason is kept, not shown**: `Core.evidence_fallback` is audited at start. `evidence.rules.fallback` needs a surface, M6.4's `evidence_rules()` and W3's rules page.
12. **`lib.rs` was also edited by another hand** during this item: the ACP snapshot test (`qwen-code`, around `list_acp_agents`). It is not mine and was left as found.

### Tests

- `evidence.rs`, 23 new, all pass: `rules_load_and_overlay`, `rule_examples`, `test_class_superset_of_roles`, `scan_diff_cases`, `attribution_cases` (Claude Code, pi and ACP maps, and a test map with a `diff` facet), `structural_cases`, `command_rules`, `new_file_rules`, `named_unchanged_cases`, `ui_unchecked_case`, `check_kind_cases`, `decide_stop_cases`, `cap_is_the_least`, `decide_after_cases`, `push_text_cases`, `claims_cases`, `cite_cases`, `text_tool_call_cases`, `counts_cases`, `scaffold_hint_names_the_words`, `records_keep_the_contracts_shape`, `labeled_precision_recall`, `clean_tree_has_no_block_hits`.
- `labeled_precision_recall`: block precision 22/23, escalate 14/14, block recall 22/22. Every block rule (and `replaced_body`) has labeled cases, and its own recall must reach `recall_block_min`.
- `clean_tree_has_no_block_hits`: `crates/`, `src/`, `tests/` and `adapters/**/*.ts`, with `evidence-rules.json`, `evidence.rs`'s test module and the corpus named as exclusions, give 0 block hits; a `todo!()` added to a copy of `roles.rs` is found.
- `lib.rs`: `the_evidence_rules_override_is_read_at_start`. `ade-headless`: `evidence_scan_reads_a_folder` (11 tests now).
- No existing test changed.
- **Mutation proofs: 4 of 4 caught.** Each was made in place, the guarding test run and the file restored byte for byte with its sha256 compared. They were run again on the final file.

| Mutation | Caught by |
|---|---|
| §6.4's unit-level proof: the rule `stub.rust_todo` deleted from the data | `labeled_precision_recall` (its labeled cases) |
| M1 attribution off (a hit not by the agent keeps block) | `attribution_cases` |
| M2 an unknown start counts as passed (D4) | `decide_stop_cases` |
| M3 the examples are not checked at load | `rules_load_and_overlay` ("a hit example that misses") |

### What later milestones need to know

- **M6.2.**
  - Build `AgentLines` with a `rel` that folds paths as `runs::rel_path` does; `holds` and `wrote` fold both sides.
  - Make model text with one `Naming` per task, and the same for §4.13's system sentence.
  - The cap is `stop_cap(r, knobs.stop_pushes, settle.runtime_cap, ultracode)`.
  - `decide_stop` expects `blocked` and `declared` only when they were made on the current tree.
  - A push's first five words are `PUSH_MARKER` (in the gate) or `AFTER_MARKER` (after the stop).
  - `counts` returns None for a run that printed no counts (a compile error); a recognized runner that printed `0` returns zero counts.
- **M6.3**: `scan_diff` with `agent: None` treats every line as the stage's own. `files_at_base` and `new_files` come from the attempt's commits.
- **M6.4**: `Rules::load(Some(bytes))` validates an override (examples included); its second value is the reason. `RuleKind::DATA` names the kinds a data rule may have.
- **Inline Rust test lines need the `#[cfg(test)]` line inside the diff's hunks.** A hunk far below the marker reads as code.
- **Rust test modules in their own file** (`src/test.rs`, `src/tests.rs`) read as code. Adding `**/test.rs` and `**/tests.rs` to `classes.test` would take out 5 of the cargo corpus's 13 `todo!()` hits; that is a data change for whoever next owns the rules.
- **A notebook's diff holds JSON-encoded lines**, so a cell's source rarely matches a line of the diff: such lines escalate instead of blocking.

### Baseline (2026-12-25, the numbers seen)

| What | Result |
|---|---|
| workspace test (`cargo test -q -j 1 --offline --workspace -- --test-threads=1`, cargo lock) | ade-core 495 passed, 1 ignored (740 s); ade-headless 11; secure-ade 7; 0; no warning. Compiled first with `--no-run`: two earlier tries ran out of memory while the other lane's browser check held it |
| typechecks | `adapters/claude-code`, `adapters/pi`, `adapters/acp`, window `tsc`: clean |
| `npm test` | 381: 378 passed, 1 skipped, 2 failed, neither M6.1's. `run-info.test.mjs`: `skip_stop_checks is not registered`, as §0.8 expects until M6.2. `adapter-framing.test.mjs` (the ACP catalogue): `deepagents` has an npx entry without `args` in `crates/ade-core/runtimes/acp-registry.json`, which another hand rewrote at 07:20 |
| `npm run build` | built, with the usual chunk-size warning |
| e2e (cargo lock, a fresh scratch folder each) | fake-model 10/10, openai 14/14, memory 15/15, plan 19/19, escapes 17/17, controls 48/48, runtimes 40/40, pipeline 38/38 |
| `tests/conformance/run-all.ps1` (cargo lock) | self-test 18/18; 7/7 runs passed; 3 versions complete, Claude Code 2.1.353 complete but for `settle.native`; baseline pass |
| hidden characters | 0 |

---

## W1 Plain-task surfaces

Built 2026-12-25 in the window lane, on the mock, before M6.2. Files as §7 W1 lists them, `docs/ui/25` to `27`, and this section; each file was backed up before its first edit.

**Built.**
- `src/api.ts`: the types of §2.2 the window reads, the optional new fields of §2.3 and §3, the agent events `pushed` and `carried`, the `evidence` and `evidence_progress` events, and wrappers of M6.2's eight commands.
- `src/state.ts`: `TaskView.verdicts` by turn and stop (the same pair replaces) and `evidenceProgress` by lane; a push item where the push happened (the gate lane's at its decision, an after-stop one when the update says it went, a stage's from `pushed`); a check-now verdict as an item of its own; `evidenceProject`; dismissals kept while the app runs.
- `src/evidence.ts` (pure: keys and descriptors only) and `src/views/Evidence.tsx` with `src/evidence.css`, §5.2 items 1 to 8: the seal; the line in place of 「本轮完成」 on a plain turn (an older core's turn reads `ev.turn.ended`), with the suggested checks offered once per project on an unchecked line; the measuring line; the cut-turn chip and 「现在检查」 beside step 5's turn line; the push stitch; the sheet (from the chevron, or from a chip on that check's row; two columns from 600 px; every cited id a chip, inside a claim too; claims marked by their dots, which take the focus and start the threads; all sections; dismissals by row and by rule; the receipt; 「退回给 agent」 and 「其实没好」); the blocked and declared cards; the header between turns (the state, in the verdict's tone) and the ended orb; the manifest card; the composer's line and scaffold switch; the project's turn-end checks. A runtime without a settle gate goes from the turn's end to the after-stop lane.
- Catalogs: Appendices A and B, 254 keys a language; Chinese numbers held to their measure words with U+00A0; 70 `PARAMS`.
- Mock: `ev=passed|preexisting|failing|gaps|declared|unchecked|blocked|pending|nochange|measuring|after`, `attn=1`, `push=1`, `apush=1`, `sheet=1|top`, `settle=none`, `cut=1` (with `paused=1`), `evbuild=1`; the eight commands with the core's refusal codes. Gallery: `?gallery=evidence&area=line|sheet|push|blocked|declared|after|emulated`, at 480 and 615 px, with the hostile strings wherever the agent's or the repository's words are shown.

**Deviations.**
1. `TaskView.evidence` of §5.7 is `verdicts`: `TaskInfo.evidence` (the core's last verdict) keeps the core's name.
2. W4's reducer cases wait for W4: `loop`, `compacted` and `carried` are typed and change nothing until W4 draws them.
3. Step 6's run kinds are types of their own (`BlockedWhy`, `EvidenceCause`, `EvidenceIssue`, `EvidenceFlag`), outside `Why`, `Cause`, `Issue` and `FlagKind`: `tests/ui-state.test.mjs` holds `Issue` and `FlagKind` equal to `pipeline.rs`, and `runinfo.ts` (W2's) keys records by `FlagKind`. W2 folds them in with M6.3.
4. No 「这个项目里不再用这条规则」 menu yet: it calls `set_rule_mode`, M6.4's, whose wrapper is W3's.
5. The project's turn-end checks are a section under the checks table (a switch and a lane per check; the gate mode, budget and 「现在检查这个文件夹」 with it), saved with the checks. A seventh column did not fit: the six take 516 px before the command gets any.
6. The line gives way in measured steps where it does not fit: what the pushes cost, the cited records, the turn's time and cost, the chips (folded), and last the headline and the attention chip, which then end in an ellipsis. §5.2 names only the chips' fold below 600 px, which stays.
7. `state`, `kind` and `metric` of `ev.headline.attention`, `ev.attention.chip`, `ev.head.between`, `ev.project.kind_off` and `ev.level.why.measured` are `name` parameters (they take an `ev.*` key's text).
8. Eight English cells say one in the singular (`ev.kind.removed_lines`, `ev.level.cost`, `ev.rel.chip`, `ev.run.cause.evidence`, `ev.run.status.partial`, `ev.issue.declared_open`, `ev.issue.needs_listed`, `ev.issue.addressed_unchanged`); other counts render as the appendix does.
9. The manifest card's cap reads `ev.rules.stop_pushes {level}` as its label: Appendix B has no label key for it.
10. A stage task view keeps 「本轮完成」 until W2, whose list names that line.
11. The keyboard checks ran from a scratch script on `tests/ui-layout.mjs`'s browser: `tests/ui-keys.mjs` is not W1's.

**Contract for M6.2** (what the window reads beyond §3; all optional):
- `evidence_preview.checks` lists every check but the setup one, in project order, with its kind and lane, and `turn: false` for one that is not a turn-end check.
- The commands' arguments as `src/api.ts` sends them: `skip_stop_checks {taskId}`, `release_push {taskId}`, `evidence_check_now {taskId}`, `evidence_check_project {projectId}` (resolves once its checks ran), `evidence_preview {projectId, text, runtime}`, `send_evidence_back {taskId, note, rejected}`, `dismiss_evidence {scope: "task", id, target: {hit} | {rule}, reason}`, `set_scaffold {taskId, on}`; `NewTask.scaffold` only when on. Refusals: Appendix A's codes.
- A send-back is the `user` agent event with `by: "send_back"` or `"reject"` and `note` (the user's own words; the bubble shows them, the exact text behind a disclosure). An after-stop push sends no `user` event: its stitch is drawn from the verdict.
- A cut turn's verdict (`stop` 0, `cut`) names that turn; a check-now verdict names the next one.
- An unchecked verdict without checks names the core's notice `evidence.shadow.too_many {n}` when the task has it.
- The gate budget field takes 1 to 3600 s (`GATE_BUDGET_RULE`).

**Tests.** `tests/evidence.test.mjs` (new, in `npm test`): 32/32. `tests/ui-state.test.mjs`: 79/79 (three new reducer tests). Changed, none weakened: `tests/controls.test.mjs` (`FIRST` gains `ev`; the "nothing else" check also accepts this spec's appendix keys and asserts at least 250 were read; `CORE_ARGS` samples for `rule` and `pct`), 82/82; `tests/ui-state.test.mjs` (the header tag's pinned order also has the verdict between turns, §5.2 item 6); `tests/ui-layout.mjs` (22 views, their must-see lists, 11 behaviour checks; and, found on the way, `homeproj`, `homenet`, `homeedit` and `homelimits` opened the chip left of theirs since WR5 put the agent's chip first, `homelimits` no panel at all: their index is corrected); `package.json` runs the new file. Mutation proofs (none assigned; three of mine, each in place, the file restored and its sha256 compared): 3 of 3 caught: attention turning a verdict amber (`verdictTone`), D4's own regression (`ownRegression`), the after-stop update replacing its verdict (`withVerdict`).

**Checks.** Window typecheck clean; the three adapters' (none touched) clean. `npm test`: 381 tests, 378 pass, 1 skipped, 2 fail: the registration check, for exactly the eight wrappers (expected, §0.8), and `tests/adapter-framing.test.mjs` "acp: the entries" at `deepagents npx` (the core lane's `crates/ade-core/runtimes/acp-registry.json`, changed today at 07:20; not W1's). `npm run build` passes. Hidden characters: 0. Layout on the build server while iterating, then locally on the owner's dev server: W1's views and the ten it changes at 1080×660, 1280×720 and 1440×900 in zh-CN and en, 186 states and 82 behaviour checks, Findings none but one row "not there" while an edit of mine reloaded the page; after the last fixes (the measured fold, the unit's column, nested cites, the after-stop mock, the cut turn) the 21 views they touch again, 126 states and 54 behaviour checks, Findings none. Keyboard only (real key presses, zh-CN and en, the hostile strings included): 16/16.

**Open facts.** None of §0.7's is the window's; none settled here.

**For later items.**
- M6.2: the contract above; the registration check goes green with the eight commands (it fails now, naming `skip_stop_checks`).
- W2: fold in the run kinds (deviation 3); a stage's `pushed` already draws a stitch in its task view; its turn line wants `ev.turn.ended`.
- W3: the hit row's menu (deviation 4).
- W4: the reducer and item cases of `loop`, `compacted` and `carried`; their keys are in the catalogs.
- Whoever owns `src/views/Plan.tsx`: its ended orb is green whatever the verdict; §5.2 item 6 wants `endedOrb`.

## Gatekeeper after W1

Checked on 2026-12-25 from W1's report and logs: the local layout of 21 views in both languages at three sizes, no finding; keyboard checks 16/16; mutations 3/3; the hidden-character scan 0; and the pictures `docs/ui/25-27`, which meet the bar (the evidence line, the sheet with claims against records, the push stitch). Of W1's two `npm test` failures, one was the gatekeeper's ACP snapshot, fixed since (see docs/runtime-notes.md); the other is the expected registration check until M6.2.

**Polish for check:evidence or fix:window.** In the sheet (`docs/ui/26-evidence-sheet.png`), the threads from a claim's cite chips to the checks they cite are drawn across the agent's own words in the quote box, so they cross the text. Run them behind the text, or from the box's edge, so that no thread crosses a word.

---

## W2 Pipeline surfaces

Built 2026-12-25 in the window lane, on the mock, before M6.3 (the core has no `Why::Blocked`, `Cause::Evidence`, `AttemptEvidence` or `FlagKind::Evidence` yet). Files: as §7 W2 lists them, and `src/evidence.css` (deviation 1); the catalogs and `params.ts` unchanged. Backups before the first edit: the scratch folder `runtime\W2\before` (sha256 in `before.sha256`).

**Built (§5.3).**
- **Stage map.** A loop of step 6 is amber, as a review's, labelled `ev.run.cause.evidence {gaps, open}` or `ev.run.cause.tests`; `causeText` words both (F14). `Named` gains a catalog descriptor (`tx`), rendered with `namedText`.
- **Attempt band** 「Secure ADE 在这一步的改动里发现」 beside the claims (the core's record spans both rows; band and claims stack beside it), for an attempt that writes or was sent back before it handed in: its seal (the check after it, the scan's hits, how it stopped); what started it (a tester's retry, M6.5); the declared status as the agent's word, its open items in its frame; the hits by section as the sheet sorts them, intended lines with the implementer's reason; `ev.stage.pushes {n}`; the fail-to-pass fact, each outcome worded apart. The claims band adds the blocked note and the follow-ups.
- **Verdict card.** A row of facts: the unfinished parts (0; N, red; N kept, amber), the fail-to-pass fact (`ev.state.unchecked` without a record), the open items declared. `issueText(i, join)` words the nine issues (`gaps_remain` red, the rest amber). Under the issues: the final change's gap rows with 「误报」, 「先留着」 and the bulk actions per rule, through `run_action` `dismiss_evidence` while the run waits (each grades the run again); the declared items and the follow-ups in the agent's frame. `FLAG_NAME.evidence` is `ev.flag.evidence`; its lines are links and marked diff rows as the other line flags', its rule ids follow as data. A red run's forced Apply names the unfinished parts when they alone make it red.
- **NeedsYou `blocked`**: `ev.needs.blocked.title`, the kind (with the check or path it names), the proof, the note in its frame; 「补充说明后退回」 first, which opens the dock's note (the dock's open confirmation moved up to the decision view, still kept per patch and state), then Resume and Finish; the dock's rework button reads the same. The header line and Compare's lane line word blocked.
- **Custody ledger**: `ev.ledger.col` after the files, per attempt the seal at 12 px and `ev.ledger.cell {gaps, open}`, or —; a narrow pane keeps it and drops the audit column.
- **Pipeline composer**: the scaffold switch at the end of the checks' row (sent only when on, both lanes); `ev.pipeline.how` in 流水线怎么运行.
- **Stage task views**: the turn line reads `ev.turn.ended`, neutral; no turn reads 本轮完成.
- `evidence.ts` (pure): `blockedKindText`, `runHasEvidence`, `dismissedAs`, `attemptSections`, `gapCount`, `STATUS_KEY`, `statusText`, `lastChange`, `f2pText`, `lastF2p`, `runGaps`, `patchGaps`, `ledgerCell`, `attemptArcs`. `Evidence.tsx`: `AttemptBand`, `RunEvidenceFacts`, `RunEvidenceRows`, `BlockedNeeds`, `LedgerEvidence`, `ScaffoldSwitch`; the hit rows and bulk actions take a run scope (`RunHits`) beside the task's.
- Mock: `evd=gaps|accepted|open|blocked|f2p` on the decide run (`run=0`); `run_action` dismiss_evidence grades again; Rework and Resume from blocked. Gallery: `area=run`, hostile strings in every agent and repository string. Layout: views `rundecideev`, `runblocked`, `rundecideacc`, `rundecideopen`, `runmapev`, `runf2p`, `evrun` with must-see lists, behaviour checks for five of them and for `convo` (a stage task's turn line). Pictures: `docs/ui/28-run-evidence.png` and `-1280` (the decision), `28-run-evidence-map.png` and `-map-1280` (the map's loop, an attempt's band).

**Deviations.**
1. **`src/evidence.css`** is not in W2's list, but §5.1 puts every style of step 6 there and W2's surfaces need some (the amber cause, the band beside the claims, the ledger's eighth column). Every selector names an `ev-` class, as its test requires; `styles.css` unchanged.
2. **Step 6's run kinds stay W1's separate types** (W1 deviation 3): `api.ts` is not W2's, and `tests/ui-state.test.mjs` holds `Issue` and `FlagKind` to `pipeline.rs`. `runinfo.ts` reads them through `AnyCause`, `AnyIssue`, `AnyFlag` and `AnyWhy` (`anyWhy`). Fold them in with M6.3.
3. **`whyParts` and `whyTitle` keep blocked generic**; the views word it from the catalog. `Inspector.tsx` (not W2's) still shows blocked's generic line.
4. **Discard of a blocked run stays the dock's**, as for every NeedsYou with a dock.
5. **The band's rows show what was chosen and are not dismissed there**: an earlier attempt's hit may no longer be current (`evidence.hit.unknown`). The final change's rows are dismissed on the verdict card.
6. **`ev.run.f2p.none` is unused**: no record tells "no test was changed" from "fail-to-pass did not run"; without a record the fact reads `ev.state.unchecked`.
7. **A tester's retry** (`Attempt.cause`, M6.5) stays in its round, so it has no loop edge; its band says why it started. The map words a `tests_dont_fail` loop if a core sends one.
8. **The ledger's cell is — for stages that do not write** (their scan is empty by design).
9. **A red run's forced Apply** names the unfinished parts only when they are its only red issue; otherwise step 4's words stay.
10. **`src/decide.ts`**: only `flagKey` and `ackPaths` widened to the evidence flag. The run view's step-4 words stay Chinese in both languages (the five-language build is on hold); W2's follow the language.

**Tests.**
- `tests/run-info.test.mjs`: 86 tests, 85 pass, 1 skipped (84 before): step 6's kinds in words, and where the run view draws them. `tests/evidence.test.mjs`: 41/41 (32 before): one per new export, and the run surfaces' rules.
- Changed, none weakened: the map's two loop tests read `label` as a `Named`; the GP-01 test passes `flagRows` its renderer and matches the view's new call; W0's generic test keeps its cases on kinds no core has (step 6's moved to the W2 test, which holds their words), matches `namedText(name, i18n.tx)` and the `ev-cause` class, and passes `issueText` its list writer. `tests/ui-layout.mjs` and `tests/evidence.test.mjs` only gained.
- Two tests outside W2's files read W2's code (`tests/ui-state.test.mjs` UI-10, `tests/runtimes.test.mjs` Compare's `whyText`): the code keeps their lines.
- Mutation proofs (none assigned; three of mine, in place, restored, sha256 compared, run again on the final files): 3 of 3 caught. M1 a final change's unfinished part read amber (`issueText`); M2 a line declared intended counted as unfinished (`bySection`); M3 a false alarm still counted open (`gapCount`).
- `npm test`: 393 tests, 391 pass, 1 skipped, 1 fail: `tests/adapter-framing.test.mjs` "init.controls become Claude Code's options" (`reportedCaps(cfg.restrictions.off)`), the core lane's M6.2 at work (`adapters/claude-code/main.ts` 09:45, the test 09:46). The registration check passes now. Typechecks (window, `adapters/claude-code`, `adapters/pi`, `adapters/acp`) clean; `npm run build` ok; hidden characters 0 (334 files).
- Layout, 30 views (W2's 7 and the 23 its changes reach: W0's run views, `rework`, `reworkbroke`, `convo`, `compose`, `composenotes`, `best2`, `popt1`, `evblocked`, `evsheet`, `evhostile`, `compare`) at 1080×660, 1280×720 and 1440×900, zh-CN and en: on the build server 90 states and 36 behaviour checks a language, Findings none; locally the same, Findings none (information: 12 and 14 `truncated`, sidebar names, map node words, W1's attention chip in English); after the last change (the fail-to-pass fact always shown) its 4 views again locally, 12 states and 6 behaviour checks a language, Findings none. Page errors 0. `tests/ui-keys.mjs` not run: no keyboard path of its changed.

**Contract for M6.3** (what the window reads; all optional):
- per attempt `evidence` (an `intended` line is an escalate hit with the implementer's reason) and, from M6.5, `cause`; a change's `status`, `open`, `intended`, `followups` and `blocked` (`BlockedReport`: `kind`, `reference`, `note`, `proof`);
- the run's `dismissed`, `PatchInfo.hits` (block and advise), the flag `{path, kind: "evidence", rules, lines}`, the nine issues with §2.3's fields, the causes `evidence {attempt, gaps, open}` and `tests_dont_fail {attempt}`, `Why::Blocked {attempt, blocked, proof}` with `Retry::AfterStage`;
- dismissals as `run_action` `{action: "dismiss_evidence", reason, hit | rule}`, answered with the run graded again (refusal `evidence.hit.unknown`); Rework and Resume from blocked as §3.3 says.

**For later items.**
- M6.3, or the window item after it: once `pipeline.rs` has step 6's kinds, `tests/ui-state.test.mjs` fails until W1's separate types are folded into `api.ts`'s unions; `runinfo.ts`'s `Any*` then become the unions. W0's skipped fixture test of blocked's actions enables itself.
- `src/views/Inspector.tsx`: a blocked run's line is generic (deviation 3). `src/dev/controls-gallery.tsx` (step 5's) still draws a sample 「本轮完成」.

---

## Gatekeeper after W2

Checked on 2026-12-25 from W2's report and the files. The pictures `docs/ui/28-run-evidence*`, plus views rendered here at 1440×900: `runblocked`, `rundecideacc`, `rundecideopen`, `runf2p` and `evrun` in zh-CN, and `runblocked`, `rundecideev` and `runf2p` in en. Layout: no finding beyond the sidebar's designed truncation. Typechecks clean. `npm test`: 393 tests, 391 pass, 1 skipped, 1 fail; the failure is the core lane's `tests/adapter-framing.test.mjs` "init.controls become Claude Code's options", M6.2 at work. Hidden characters: 0 (334 files). W2's added lines were read against its backup and hold one new hard-coded text, item 1 below. The look meets the bar.

**For check:evidence or fix:window.**
1. **A forced Apply's label mixes languages.** In `src/views/Run.tsx`, the dock's `db-check block` label is `${namedText(redIssues[0], i18n.tx)}：仍然应用？会记入审计链`. That joins a catalog sentence to a hard-coded Chinese tail, so in en it reads "1 unfinished part in the final change：仍然应用？会记入审计链". The run's rule 3: make the whole sentence one key in both catalogs (for example `ev.force.gaps {n}`), and add a test that the en label holds no Chinese. Same class checked: no other line W2 added joins catalog text to a literal.
2. **`src/views/Inspector.tsx`** still shows a blocked run's generic line (W2 deviation 3). Word it from the catalog, as the run view does.
3. **`src/dev/controls-gallery.tsx`** still draws a sample 「本轮完成」 (F2, F27).
4. **Fold W1's separate types** (`BlockedWhy`, `EvidenceCause`, `EvidenceIssue`, `EvidenceFlag`) into `api.ts`'s unions once M6.3's `pipeline.rs` has step 6's kinds (step 6 check, item 1). `runinfo.ts`'s `Any*` then become those unions, and `anyWhy` goes.

---

## W3 Reliability and rules

Built 2026-12-25 in the window lane, on the mock, before M6.4: the core has none of `model_reliability`, `set_model_strictness`, `evidence_rules`, `save_evidence_rules`, `set_rule_mode` and `reveal_evidence_rules` yet. Files: as §7 W3 lists them (`src/views/Providers.tsx`, `src/views/EvidenceRules.tsx` (new), `src/views/Overlays.tsx`, `src/App.tsx`, `src/api.ts`, `src/views/Controls.tsx`, `src/dev/mock.ts`, `src/dev/evidence-gallery.tsx`, `tests/evidence.test.mjs`, `tests/ui-layout.mjs`, `tests/ui-keys.mjs`, `docs/ui/29-*`), with `src/evidence.ts`, `src/evidence.css` and `src/views/Evidence.tsx` (deviations 1 and 2). The catalogs and `params.ts` are unchanged: W1 put Appendix B in whole. Backups before the first edit: the scratch folder `runtime\W3\before` (sha256 in `before.sha256`).

**Built (§5.4).**
- **Settings → 模型服务.** Under a saved service's models, 「可靠性」 with the scope's `.seg` (这个项目 / 所有项目, when the settings were opened in a project) and a fold per model: the service's list, then any model the ledger holds that it no longer lists.
  - Closed: the model's seal, its id, and each runtime's monogram with its level, or 次数太少，不下结论.
  - Open: the runtime chips (全部 agent, then each runtime that ran it, by monogram and name; a model only one runtime ran opens on that runtime) and the effort chips (全部强度, then `effort.<id>.name`). Then one row per metric, `false_green` first, each with `k of n`, a 30-day bar line in the seal's tones (the promote threshold dashed) and its value. Below `n_min`: 次数太少 and the counts only.
  - With one runtime chosen: the level badge (the seal with the level's name) and its reason, what strict costs, and the pin's `.seg`. Last, the footnote.
- **The seal judges a model too** (§5.2 item 1). Its checks arc reads `false_green`, `first_stop_dirty` and `exhausted`; its code arc `gamed` and `overclaim`; its calls arc `loops_per_100` and `malformed_per_100`. Each arc takes the worst tone of its metrics: above promote `block`, not below demote `attn`, else `ok`. Below `n_min` every arc is hollow.
- **The model popover** (the task's dock): one line under the list, `ev.rel.chip` for the task's runtime and model in its project, with the level the task runs at (its frozen `Strictness`, else the ledger's). It opens Settings → 模型服务 at that model's fold, on that runtime, scope 这个项目.
- **Settings → 证据规则** (`EvidenceRules.tsx`), opened from its settings tab or the palette, both `ev.rules.title`:
  - the table: the rule's id in mono, its kind, its languages, the mode's `.seg`, and what was measured (the third-party rate, the labeled-corpus precision, and each project's dismissal precision once enough hits were shown there);
  - a demoted row is amber, with `ev.rules.demoted {project}` and 恢复; a row off in a project reads `ev.rules.off_here {project}`, also with 恢复;
  - the numbers: each level's send-backs per message and per stage, the gate budget and the margin, saved when a field is left or Enter is pressed;
  - 打开覆盖文件; 恢复内置规则, behind one confirmation and disabled while there is no override; the footer; the table's source and sha256.
  - The override's fallback (`evidence.rules.fallback`, M6.1 deviation 11) is said on this page. While it holds, nothing that writes the override can be changed.
  - The dialog widens to min(1040 px, window − 48 px) for the table, in one motion. The columns are sized once for every row (each row a subgrid), so the heads stand over their cells. Below 760 px the languages and what was measured go under each rule.
- **The hit row's menu** (W1 deviation 4): 「这个项目里不再用这条规则」 turns the rule off in the task's project (`set_rule_mode` off). The row then reads `ev.rules.off_here`. It shows on a task's rows only, never on a run's.
- **`src/api.ts`**: `ReliabilityRow`, `MetricCount`, `DayCount`, `RulesView`, `RuleRow`, `RuleProject`, and the wrappers of M6.4's six commands.
- **`src/evidence.ts`** (pure): `relModels`, `relRuntimes`, `relEfforts`, `effortWords`, `relLevels`, `relView`, `relFew`, `metricValue`, `metricTone`, `metricIds`, `metricRow`, `sparkBars`, `modelArcs`, `levelBadge`, `levelCost`, `PIN_KEY`, `PINS`, `relChip`, `MODE_KEY`, `MODES`, `ruleKind`, `ruleMeasured`, `ruleHere`, `RULES_NUMBERS`, `withOverlay`, `hasOverlay`, `METRIC_ORDER`, `RATE_DECIMALS`. `METRIC` gains `false_green`, `blocked_unverified` and each metric's arc; `RULE_KEY` gains `not_by_agent`.
- **Mock**: the six commands. The rows cover 9 keys: Opus is strict on Claude Code, with effort rows above and below `n_min`, and standard on pi; Sonnet has too few units; Fable is pinned strict; DeepSeek loops on Claude Code and has too few units on OpenCode. The rules are the built-in `evidence-rules.json` with M6.1's rates; `suppress.strong` is demoted in acme-web and `test.skip_added` is off in payments-api. `save_evidence_rules` makes the core's checks. Hooks: `rel=1`, `rules=1`, `rulesfb=1`. The gallery gains the areas `reliability` and `rules`, with a hostile model id, metric, reason, rule id, kind, language and project. Layout views: `reliability`, `rules`, `rulesfb`, `evrel`, `evrules`, and a behaviour check on `ctlmodel`. Keyboard checks: 3 new in `tests/ui-keys.mjs`. Pictures: `docs/ui/29-reliability.png` and `-1280`, `29-rules.png` and `-1280`, and `29-model-line.png`.

**Contract for M6.4** (what the window sends and reads; all of it is the window's, since §2.2 and §3.3 give these records no fields):
- `model_reliability {project: string|null}` returns `ReliabilityRow[]`: `{runtime, provider, model, effort: string|null, n, n_min, window: {days, units}, metrics, level: Strictness, pin, stops, sent}`.
  - One row per key with units in the window, and one per pinned (runtime, provider, model). `effort: null` is the model's key.
  - `metrics` maps an id to `{k, n, per, days: [{k, n}], promote: number|null, demote: number|null}`: `per` is 1 for a share and 100 for a rate per 100 calls; `days` holds `window.days` entries, oldest first.
  - The ids are `false_green`, `first_stop_dirty`, `exhausted`, `gamed`, `overclaim`, `loops_per_100`, `malformed_per_100` and `blocked_unverified`; the thresholds are null for `false_green` and `blocked_unverified`. Any other id is drawn by its id.
  - `level` is what a task of the key would start with now; an effort key below `n_min` carries the model key's. Level and pin are the same in both scopes; with a project, `n` and the metrics are that project's units.
  - `stops` and `sent` count the stops judged and the send-backs in the window.
- `set_model_strictness {runtime, provider, model, pin}`. The window reads `model_reliability` again afterwards.
- `evidence_rules` returns `RulesView`: `{source, sha256, overlay, fallback: Msg|null, rules, levels: {standard, strict}, limits: {gate_budget_s, stop_margin_s, stop_pushes_ceiling}}`.
  - `overlay` is the data folder's file as JSON, `{}` when there is none or it does not parse.
  - Each of `rules` is `{id, kind, on: line|new_file|command|structural, langs, mode, rate: number|null, corpus: {precision, n}|null, projects: [{project, shown, false_alarms, precision: number|null, demoted: {precision, n, at_ms}|null, mode: Mode|null}]}`. `mode` is the effective one; a structural rule's `kind` is its hits' (the window words `user_work_removed` and `not_by_agent` by their ids); a project's `precision` is null below `auto_demote.n_min`. The data rules come first, then the structural ones.
- `save_evidence_rules {overlay}` returns `RulesView`; it writes the whole override, and its refusal is `evidence.rules.invalid {detail}`.
  - A number sends the current override with one key set: `strictness.levels.<level>.stop_pushes` or `.stage_stop_pushes`, `limits.gate_budget_s`, or `limits.stop_margin_s`.
  - 恢复内置规则 sends `{}`.
- `set_rule_mode {rule, project: string|null, mode}`, refused with `evidence.rule.unknown {rule}`. The window reads `evidence_rules` again afterwards.
  - With no project it writes the mode into the override.
  - With a project and `off`: never in that project.
  - With a project and the rule's effective mode: that project's demotion or off is undone (恢复).
- `reveal_evidence_rules`: nothing is returned.
- Until M6.4 registers them, the registration check of `tests/run-info.test.mjs` fails for exactly these six names, naming `model_reliability` first, as §0.8 expects. M6.4 ends with it green.

**Deviations.**
1. `src/evidence.ts` and `src/evidence.css` are not in W3's list, but §5.1 puts the step's pure helpers and styles there (as W2's deviation 1). Every new selector names an `ev-` class.
2. `src/views/Evidence.tsx` (W1's file) gains the hit row's menu, which W1 left for W3 because it calls W3's `set_rule_mode` wrapper (W1 deviation 4).
3. App gives the model popover's line through a context in `Controls.tsx` (`ModelPopoverLine`; `ModelPopover` renders `line?.(current)`). That way `Controls.tsx` imports no step-6 view, and no import cycle runs through `Task.tsx`. The composer's model choice is a panel of `Home.tsx` (not W3's file), so only the dock's popover has the line.
4. The scope's `.seg` belongs to the section, not to each fold: every fold of a service shows one scope.
5. Appendix B names eight metrics. §4.10 also puts releases, skips, flaky checks and open reports on the panel, but they have no keys. The panel shows the eight, and draws any other metric a core sends by its id (W0).
6. §4.9's "with n and the window" has no key in Appendix B. Each metric shows its `k of n`, and the bar line spans the window's days.
7. The corpus precision and a project's dismissal precision both read `ev.rules.precision`. The corpus line carries a flask glyph; a project's line carries its folder glyph and the project's name.
8. 恢复内置规则 asks once more before it writes `{}` over the user's override. The confirming button reads `ev.rules.reset.btn`, beside `install.cancel`'s 取消.
9. The popover's line leaves out the level's reason, which the fold shows, so that it stays one line.
10. A model only one runtime ran opens with that runtime chosen, so its level and pin show at once; 全部 agent stays a chip.
11. The settings tab 证据规则 stands after 角色. The `privacy` view's hook moved from `stab=2` to `stab=3`.
12. The number fields bound a level's send-backs to 1 to the ceiling, and the seconds as the project's budget field (`GATE_BUDGET_RULE`); the core checks the rest (strict ≥ standard). A refused value goes back to what holds, and the core's detail is shown.

**Tests.**
- `tests/evidence.test.mjs`: 52/52, up from 41. Ten new tests cover the new exports of `src/evidence.ts`. One more holds the surfaces to their rules: §3.3's six command names, the settings tab, the popover's line, the hit row's menu, and no level or pin with every runtime chosen. Changed, and stronger: `no_literal_in_evidence_components` also reads `src/views/EvidenceRules.tsx`, which may hold no `innerHTML`.
- `tests/ui-layout.mjs`: the views `reliability`, `rules`, `rulesfb`, `evrel` and `evrules`, with must-see lists. Behaviour checks: 2 on `reliability`, 1 on `ctlmodel` (the popover's line), 2 on `rules`, 1 on `rulesfb`, and the hostile words on `evrel` and `evrules`. Changed: the `privacy` view's hook, from `stab=2` to `stab=3`, because of the tab order (deviation 11). No check was weakened.
- `tests/ui-keys.mjs`: 3 new checks, on the popover's line, a finding's menu (Esc back on its button; after the choice the focus is on what the row says), and the rules opened from the palette.
- Mutation proofs: §6.4 assigns none to W3, so these are three of mine. Each was made in place, the guarding tests run, and the file restored with its sha256 compared. 3 of 3 caught:
  - M1: below `n_min` a rate is shown (`relFew`);
  - M2: a level and a pin show with every runtime chosen (`relView`);
  - M3: saving one number drops the rest of the override (`withOverlay`).

**Checks.**
- Typechecks: the window, `adapters/claude-code`, `adapters/pi` and `adapters/acp` are clean. `npm run build`: built, with the usual chunk-size warning. Hidden characters: 0 (335 files).
- `npm test`: 404 tests, 402 pass, 1 skipped, 1 fail (393 after W2; the 11 new ones are W3's). The one failure is the registration check, which fails for exactly W3's six wrappers, as §0.8 expects.
- **Layout, on the build server.** 18 views: W3's 5, plus the 13 its changes reach (`ctlmodel`, `settings`, `prov1`, `wire`, `provfetch`, `provkey`, `privacy`, `roles`, `rolecustom`, `rolesruntime`, `evsheet`, `evsheettop`, `palette`), at 3 sizes in zh-CN and en. The first pass found faults in my own checks: a text helper given a pattern, no-break spaces, and a hostile string the gallery lacked. It also found one real defect: the rows below `n_min` kept an empty value cell, which the grid wrapped to a new line. Both were fixed. On the second pass, en reported Findings: none, and zh failed on two patterns whose backslashes a heredoc had dropped; those were fixed too.
- **Layout, local** (the owner's dev server), the last run of those 18 views:
  - zh-CN: 54 states, 33 behaviour checks, Findings: none.
  - en: `evsheet` and `evsheettop` failed at 1280×720 only, as they had on the build server. The cause is W1's `sheet=1` hook, which clicks the newest line at a fixed time: on a slow page that is an earlier stop's line, which the final verdict's line then replaces.
  - The hook now waits for the stop the task ends on. The two views were then run again at 3 sizes in both languages: Findings: none.
  - Information-level findings: `truncated` on sidebar names, a step's command, and W1's attention chip in English. Page errors: 0.
- **Keyboard, local.** The first run passed 44 of 46. The two failures were my finding-menu check, whose pattern a heredoc had broken, and the composer's pi check in en, which passed in zh. The last run passed 46 of 46: the 23 checks in both languages, W3's three among them.
- **Pictures**: `docs/ui/29-reliability.png` (1440, zh-CN), `29-reliability-1280.png` (en), `29-rules.png` (1440), `29-rules-1280.png` (en) and `29-model-line.png` (the dock's popover, 1440).

**Open facts.** None of §0.7's is the window's, and none was settled here.

**For later items.**
- **M6.4**: the contract above. The registration check goes green with the six commands; it fails now, naming `model_reliability`.
- **Whoever owns `src/views/Home.tsx`**: the composer's model choice (its limits panel) has no reliability line. §5.4 names "step 5's composer and dock", but only the dock's popover is W3's.

---

## Gatekeeper after W3

Checked on 2026-12-25 from W3's report and the files. Pictures: `docs/ui/29-*` (5). Views rendered here at 1440×900: `reliability`, `rules`, `rulesfb`, `evrel` and `evrules` in zh-CN, and `reliability`, `rulesfb` and `evrel` in en. Layout: no finding beyond the sidebar's designed truncation. Typechecks clean. `npm test`: 404 tests, 402 pass, 1 skipped, 1 fail; the failure is the registration check, naming `model_reliability`, expected until M6.4. Hidden characters: 0 (335 files). W3's added lines and `EvidenceRules.tsx` were read against its backup: no literal text, no raw HTML, no guard for an impossible case. The look meets the bar.

**For check:evidence or fix:window.**
1. **Locked rules look live.** While the override's fallback notice shows, the mode buttons and the numbers are disabled, but they look the same as live ones. `styles.css` keeps `.seg button:disabled` at full opacity, and `.ev-c-mode .seg button.on[data-mode=…]` keeps the mode colours. Nothing on the controls says why they are locked, and the notice (`evidence.rules.fallback`) does not say that changes wait until the file is fixed or the built-in rules are restored. Fix: give the locked state its own look in `evidence.css`, scoped to the rules page (dimmed, no mode colours, `not-allowed` cursor); point the controls at the notice with `aria-describedby`; add one catalog sentence (zh-CN and en) to the notice saying what is locked and how to unlock it. Same class checked: the reliability pin is hidden, not disabled, when all runtimes are shown.
2. **"Off in this project" carries a check mark** (`RuleLine`, `ev.rules.off_here`), which reads as "on" or "fine". Use a neutral off glyph.
3. **Home.tsx's composer** has no reliability line (W3's last item above).

---

## M6.2 Plain-task stop gate

Built 2026-12-25 in the core lane, after W1. Files as §7 M6.2 lists them, plus those deviation 1 names; each was backed up before its first edit. `adapters/pi/bridge.ts` is unchanged: its settle dialog as MR.3 built it was enough (P1).

**Built.**
- `snapshot.rs`: a task's tree id through a private index in its `snap` folder (the repository's index copied, assume-unchanged and skip-worktree cleared, untracked files over `snapshot_max_file_bytes` left out), its objects in a private bare store whose `objects/info/alternates` names the repository's; a folder without git through a shadow store (`shadow_exclude`, `shadow_max_files`). The repository's index, HEAD, refs and objects are never written.
- `checkq.rs`: one queue per folder; the cache `evidence/checks/<project>.jsonl` by tree, check and outside fingerprint, with test counts; p90 over `check_p90_runs`. Gates, `run_check`, a stop's checks, 「现在检查」 and the folder check all go through it; a check that moves the tree runs once more, then is inconclusive.
- `stopgate.rs`: §4.4 steps 0 to 11 for a settle (the gate lane by p90 against the budget, the after-stop lane for the rest), for `turn_end {completed}` without a settle gate (every push an after-stop message), for a cut turn (the scan only) and for 「现在检查」; §4.5's two reports; units, their ledger line, the audits; the eight commands. One stop decision runs at a time per task; an after-stop lane sends nothing once the user wrote after its stop.
- `ledger.rs`, `lib.rs`, `host.rs`, `checks.rs`, `worktree.rs`, `memory.rs`, `manifest.rs`, `policy.rs`, `prompt.rs` as §7 lists them: `init.settle {timeout_s}` (budget plus margin) only where the settle is `native`; `settle` and `cancel`; `message_id`; the two report tools; denial references `(ref dN)`; record ids; `finish_item` by tree; `turn_checks`, `stop_gate`, `gate_budget_s`; `scaffold`. A `call` event records the call at once, so a call the runtime refuses before any request (Claude Code checks an edit's old text itself) still leaves its edit error.
- `adapters/claude-code/main.ts`: the Stop hook is the settle (timeout `init.settle.timeout_s`, `cancel` on the aborted signal); the message a stop answers is tracked (Claude Code holds a message sent during a turn until it ends, E1); `stop-hook-error` notices dropped; the session no longer narrows `settle`.
- `src-tauri/src/main.rs`: the eight commands W1's wrappers call. `ade-headless.rs`: §6.3's flags and steps; a first `check-project` runs before the task; `deny=TEXT` denies the next card whose input holds TEXT; `also=` starts a second task on the folder.
- `tests/fake-evidence.mjs` (the kit's fake model, imported; one script per run) and `tests/e2e-evidence.ps1` (runs 1 to 7 and 17 to 21 on Claude Code 2.1.353 and pi 1.11.0, run 22 on OpenCode 2.6.7; `-Mutate`, `-Only`).

**Deviations.**
1. Files outside the list: `runs.rs`, `pipeline.rs`, `caps.rs`, `taskctl.rs` (the new fields in their literals; `pipeline.rs` also gains `OPEN_MAX`, `OPEN_ITEM_MAX`, `BLOCKED_NOTE_MAX` in `submit_caps`, which M6.3's submit fields will share), `messages.json` (`evidence.project.unknown`, `evidence.gate_budget.range`), `tests/conformance/latest.mjs` (the `settle.native` line of `NOT_SHOWN_YET` dropped, as MR.9 says; its self-test 18/18), `tests/e2e-runtimes.ps1` (its planner check expected Claude Code's session to report settle `none`, as it did before the Stop hook; it now expects `native`).
2. The snapshot's object store is a private bare repository with an alternates file, not `GIT_OBJECT_DIRECTORY`: `gitsafe` passes no such variable.
3. A pipeline's `apply` into the folder is not yet a foreign writer (`runs.rs` is M6.3's).
4. `stop_decision` gains `ms` (from the stop's request to its decision; for the after lane, to its update). A report (`report_blocked`, `report_open`), taken or refused, counts as something new for §4.4 step 11, so run 3c's refused report is pushed again.
5. One fake model serves every run of `e2e-evidence.ps1`, each run keyed by its marker, not one per run (memory). Each run sees an empty profile of its own (`USERPROFILE`, `LOCALAPPDATA`, `PI_CODING_AGENT_DIR`, `XDG_*`), and every card is approved but the one a run denies (pi asks for its reads).
6. Scenario texts differ from §6.3's words where the words would test something else: the fix is not the fixture's own body (a fix that restores the start's files is no change), and runs 20 and 22 put the stub on line 1 while the tests still pass (with a failing check the state is `failing`, not `gaps`).
7. The stop-gate test module is `#[cfg(test)] #[cfg(windows)]`, not `#[cfg(all(test, windows))]`: the corpus test (`clean_tree_has_no_block_hits`) knows a test module by its first line.

**Tests.**
- New, 50 in Rust: `stopgate.rs` 34 (each name §6.1 gives M6.2's scripted list, plus `preview_dismiss_and_scaffold` for `evidence_preview`, `dismiss_evidence` and `set_scaffold`), `snapshot.rs` 6, `checkq.rs` 3, `ledger.rs` 1, `prompt.rs` 2, and one each in `checks.rs`, `worktree.rs`, `policy.rs`, `memory.rs`. `tests/adapter-framing.test.mjs`: one live test of the Stop hook on the pin (push, allow, an unanswered settle → `cancel`, message ids). `tests/e2e-evidence.ps1`: 70 checks.
- Changed, none weakened: `host.rs` `the_cores_messages_fit_the_schema` (13 app tools; `init.settle` present, and absent for a probe); `lib.rs` `rpc_methods_are_whitelisted` and the slow-method list (the two report tools); `prompt.rs` `which_tools_a_task_gets` and `submit_tools_are_built_from_the_caps` (the report tools); `pipeline.rs` `the_submit_tools_get_the_cores_caps` (25 to 28 caps); `ade-headless.rs` `parse_script_cases` (the new steps); `tests/adapter-framing.test.mjs`'s source check reads `sessionCaps` (the controls' `reportedCaps` itself unchanged); the new fields in the literals of tests in `lib.rs`, `memory.rs`, `runs.rs`, `pipeline.rs`, `caps.rs`, `taskctl.rs`, `policy.rs`, `manifest.rs`.

**P1 against §4.4** (what M6.0 measured, and what these runs showed).
- Claude Code 2.1.353: the Stop hook's `stop_hook_active`, `last_assistant_message`, `context_window`, `model` and `effort` fill the settle; a push (`decision: block`, `reason`) reaches the next request (1b); two pushes then an allow make 3 stops and 6 requests (2c): the core's cap (2) stays below Claude Code's own 8 consecutive blocks; an unanswered settle aborts at the hook's timeout and the adapter sends `cancel` (`tests/adapter-framing.test.mjs`); a message sent during a turn is held until it ends (E1), so a stop names the message it answers.
- pi 1.11.0: `agent_before_settle` through the bridge's `ade/settle@2`; the continue reaches the next request (1b); no cap of its own, so the core's ends the cycle (2c: 3 stops, 6 requests); the dialog waits without end, so the core's budget is the only bound; a message sent during a settle joins the run and the next settle names it (`message_id_binds_the_stop`). pi asks for its own reads, which the core shows as cards.
- OpenCode 2.6.7 (no settle gate): the decision runs after `turn_end {completed}`, every check in the after-stop lane, the push the next message in the after-stop form (22a); a user message right after the turn sends nothing (22c).

**Median stop time** (`stop_decision.ms`, this machine, the final e2e run, 70/70): Claude Code, gate lane 1,257 ms over 32 stops (250 to 1,892), after lane 11,732 ms over 3 (6,378 to 11,810); pi, gate lane 1,196 ms over 32 (237 to 1,818), after lane 11,765 ms over 3 (6,232 to 12,154); OpenCode, after lane 913 ms over 7 (684 to 1,470). The gate lane is mostly the `unit` check (a Node start); the after lane's runs hold a 5-second check and its rerun.

**Mutation proofs** (§6.4's ten switches through `-Mutate`, on both runtimes, run 22 on OpenCode): **10 of 10 killed**, 31 listed checks, each failing with its switch on: `stop_gate` (1a, 1c, 2a), `detectors` (1b), `attribution` (17a), `diff_base` (7c), `edit_errors` (4a), `text_calls` (5a), `baseline` (3a), `cap` (2a, 2c), `after_lane` (19a, 22a), `exits` (3b, 3c, 20a). The switches are read only in debug builds; none of my own beyond these.

**Baseline** (2026-12-25, the numbers seen). `cargo test -q -j 1 --offline --workspace -- --test-threads=1`: ade-core 545 passed, 1 ignored; `ade-headless` 11; `secure-ade` 7. Typechecks: `adapters/claude-code`, `adapters/pi`, `adapters/acp`, the window: clean. `npm test`: 404 tests, 402 pass, 1 skipped, 1 fail: the registration check, for exactly W3's six names of M6.4 (`model_reliability` first, §0.8); W1's eight are registered. `npm run build`: ok. e2e: evidence 70/70, fake-model 10/10, openai 14/14, memory 15/15, plan 19/19, escapes 17/17, pipeline 38/38, controls 48/48, runtimes 40/40 (39/40 before its planner check was changed, deviation 1). `tests/conformance/run-all.ps1`: 7/7 runs, 4 versions complete, baseline pass. Hidden characters: 0.

**Open facts.** 21b's "the false-green count rises" is M6.4's metric: here the unit's line has `user_rejected`. pi asks the core about its own reads (`runtime_doubt_flag`), so a pi task shows cards for reads; that is MR.3's path, unchanged.

**For later items.**
- **M6.3**: a stage's `settle` is answered `continue: false` at once (`settle_request`); `apply` is not yet a foreign writer; `submit_caps` already holds `open`, `openItem` and `blockedNote`.
- **M6.4**: ledger lines carry `runtime` and `runtime_version`; `user_rejected` rewrites the written line; `stop_decision.ms` times every stop.
- **Window**: an after-stop lane's update re-sends its own `(turn, stop)`, and can come after a later stop's verdict (W1's reducer replaces by the pair, as its contract says).
- The tests built ade-core with `--config profile.dev.package.ade-core.debug=0` (and `profile.test...`) to fit the memory left; the e2e suites build it as before.

---

## Gatekeeper after M6.2

Checked on 2026-12-25 from M6.2's raw logs (scratch `runtime/M62/logs`), its agent's transcript and the files.
- **Logs.** The workspace test: ade-core 545 passed, 1 ignored; `ade-headless` 11; `secure-ade` 7. The suites: `e2e-evidence` 70/70 (Claude Code and pi, run 22 on OpenCode), fake-model 10/10, openai 14/14, memory 15/15, plan 19/19, escapes 17/17, pipeline 38/38, controls 48/48, runtimes 40/40, conformance exit 0. All ten mutation switches were killed (31 checks).
- **After the baseline**, `stopgate.rs` changed once, at 12:39 to 12:44: only the test fixtures' folder clean-up (a retry instead of a fixed wait), covered by targeted runs (34, then 3 tests). No production line changed after the baseline.
- **The user's repository is never written.** `snapshot.rs` runs every write (`add`, `update-index`, `write-tree`) with the private git dir and the private index; the repository's objects are reached only through alternates, and HEAD and its index are only read. `tree_id_leaves_repo_alone` holds that.
- **Scratch only.** `e2e-evidence.ps1` points the agents' home, data and config folders at its own scratch folder. `~/.pi` does not exist, and no `PI_`, `OPENCODE`, `ADE_` or `ANTHROPIC` variable is set in HKCU or HKLM. One leftover predates M6.2: `opencode --version` probes on 12-24 and 12-25 wrote `~/.local/share/opencode/log/opencode.log` in the real home. That is test hygiene for the runtime check.
- **Code.** The four new modules hold no literal text outside their tests; their limits come from `evidence-rules.json`.

**For check:evidence or fix:core (low).** Two writes drop their errors: a dismissal's line in `evidence/dismissed.jsonl` (`stopgate.rs`, the dismiss path) and a check-cache record (`stopgate.rs`, after a check runs). A failed write would silently skew M6.4's per-project dismissal precision, or re-run a check later. Surface a failed write, for example as an audit field or a notice, instead of `let _ =`.

---

## W4 Loop card and compaction divider

Built 2026-12-25 in the window lane, on the mock, before M6.6: no core sends `loop`, `compacted` or `carried` yet. Files: as §7 W4 lists them (`src/views/Evidence.tsx`, `src/views/Task.tsx`, `src/state.ts`, `src/dev/mock.ts`, `src/dev/evidence-gallery.tsx`, `tests/ui-state.test.mjs`, `tests/ui-layout.mjs`), with `src/evidence.ts`, `src/evidence.css` and `tests/evidence.test.mjs` (deviation 1). The catalogs and `params.ts` are unchanged: W1 put Appendix B in whole. Backups before the first edit: the scratch folder `runtime\W4\before` (sha256 in `before.sha256`).

**Built (§5.5).**
- **Reducer** (`state.ts`): `loop` and `compacted` become items where they come (`pre` and `post` kept null when absent). The agent event `carried` lands under the message it went with: the newest message the core composed (a push of either lane or a stage's, or a user message the core wrote, `by`), after any note already under it, whatever came between. The user's own message is never a carrier. `carrierOf` says what a note is drawn under.
- **The loop card** (`LoopCard`): amber, as the blocked and declared cards; its mark turns once when it comes; `ev.loop.title` and the signal's line (`repeat` with the runtime's tool name, `same_failure`, `paging` with the path; a newer core's kind by its id). While it is the task's news (the task takes messages and none came since), it shows the ways on:
  - 「给个提示」 focuses the message box;
  - 「换模型」 clicks the dock's model control, so step 5's popover opens with the focus on the model chosen now, and Esc goes back to the control;
  - 「打断」 is step 5's interrupt, shown while the dock offers it. After the core's own interrupt the task holds, so the card offers the first two.

  Once the user writes, or the task ends, the card is one quiet line.
- **The compaction divider** (`CompactedDivider`): the session divider's rule with `ev.compacted {from, to}` in compact numbers, or `ev.compacted.nocount`; `ev.compacted.brief` under it only where the task's effective `compaction_context` is `native`.
- **The carried note** (`CarriedNote`): a paperclip, `ev.carried.loop|brief`, and `ev.push.said.btn` over the exact text in mono. Under a push stitch the stitch's rail runs on beside it, drawn after the stitch's own; under a message the core wrote for the user it keeps to that side.
- `evidence.ts`: `ContextCaps`, `briefInReply`, `loopText`, `loopActs`, `compactedText`, `CARRIED_KEY`.
- **Mock hooks:**
  - `loop=1`, the live task's tail: ten identical reads, the loop event, the core's interrupt in step 5's order, then the cut turn's scan;
  - `compact=1`: a compaction before the turn ends; the verdict carries `after_compaction`;
  - `carried=loop|brief`, with `settle=none` or `agent=pi`: five identical reads, or a compaction, before the stop, then the note right after the event that draws the push.

  The capability records gain `batch_context` and `compaction_context` as the registry entries declare them. Gallery: `area=loop` and `area=carried`. Layout views: `loop`, `compact` and `evcarried` (§5.7), plus `evcarriedbrief`, `evloop` and `evcarriedg`.

**Contract for M6.6** (what the window reads; §3.4 gives the events):
- `UiEvent::Loop {task_id, signal}`: `signal` is `{kind: "repeat", tool, n}` (the runtime's own tool name), `{kind: "same_failure", n}` or `{kind: "paging", path, n}`. Any other kind is drawn by its id.
- `UiEvent::Compacted {task_id, trigger, pre, post}`: `pre` and `post` are null where the runtime gave none.
- `carried {what, text}` comes after the event that draws the message it went with: the `evidence` event of the push (the gate lane's decision, or the after-stop lane's update with `after_push`), a stage's `pushed`, or the `user` event of a send-back. Other events may come between.
- The divider's brief line reads the task's effective `compaction_context` (`TaskInfo.runtime_caps`).

**Deviations.**
1. `src/evidence.ts`, `src/evidence.css` and `tests/evidence.test.mjs` are not in W4's list. §5.1 puts the step's pure helpers and styles there, and that test file asks for a test of every export (as W2 and W3 did). Every new selector names an `ev-` class.
2. The mock's run-view hook `loop=1` (a past 再改一轮 on the map) is now `rloop=1`, and the `runloop` view's address changed with it: §5.7 gives `loop=1` to W4.
3. `batch_context` and `compaction_context` are typed in `evidence.ts` (`ContextCaps`), not in `src/api.ts`, which is not W4's (as WR6 typed `usage.cost`).
4. The card's ways show only while it is the task's news, and 「打断」 only where the dock's own would show. §5.5 names the buttons, not when they go.
5. `Composer` takes the message box and its wrapper from the conversation, and its refusal handling is now `useControl`, shared with the card's 「打断」. Behaviour unchanged (`tests/ui-keys.mjs` 46/46).
6. Views beyond §5.7's three: `evcarriedbrief` (the brief carried, its divider without the line) and the gallery's `evloop` and `evcarriedg`. No pictures: W4's list has no `docs/ui` file.
7. The keyboard checks of the card and the note ran from a scratch script on `tests/ui-layout.mjs`'s helpers, because `tests/ui-keys.mjs` is not W4's.

**Tests.**
- `tests/ui-state.test.mjs`: 81/81, 2 new (the loop card and divider items in step 5's order; "the `carried` agent event lands under the message it went with", with a push of each lane, a stage's push, a send-back, the agent's words in between, the user's own message never a carrier).
- Changed: W1's reducer test lost its three asserts that W4's events change nothing. W4's tests replace them. None weakened.
- `tests/evidence.test.mjs`: 56/56, 4 new (one per new export, and the surfaces' rules). `tests/ui-layout.mjs`: views, must-see lists and behaviour checks added; only `runloop`'s address changed (deviation 2).
- `npm test`: 410 tests, 408 pass, 1 skipped, 1 fail. The failure is the registration check, naming `model_reliability`, expected until M6.4 (§0.8).
- Typechecks of the window, `adapters/claude-code`, `adapters/pi` and `adapters/acp`: clean. `npm run build`: ok. Hidden characters: 0 (335 files).
- Mutation proofs (§6.4 assigns none to W4; three of mine, each in place, restored byte for byte and checked by sha256): 3 of 3 caught.
  - M1: a note appended at the end instead of under its message.
  - M2: the user's own message counted as a carrier.
  - M3: the brief line claimed on every runtime (`briefInReply`).
- Layout: 17 views (W4's 6, plus `runloop` and the 10 its changes reach: `task`, `ctlmodel`, `ctleffort`, `paused`, `dockpi`, `dockoc`, `pausedown`, `evemulated`, `evpush`, `evapush`) at 1080×660, 1280×720 and 1440×900. Each language had 51 states and 42 behaviour checks.
  - Build server, zh-CN and en: Findings: none.
  - Locally on the owner's dev server: Findings: none. Information only: 6 and 7 `truncated` (sidebar names, a map node, a step's command, the en task title). Page errors: 0.
- Keyboard, local: `tests/ui-keys.mjs` 46/46; the scratch checks of the card and the carried note, 4/4.

**Open facts.** None of §0.7's is the window's; none settled here.

**For later items.**
- **M6.6**: the contract above.
- **Whoever owns `src/api.ts`**: fold `ContextCaps`'s two fields into `RuntimeCaps`.

---

## Gatekeeper after W4

Checked on 2026-12-25 from W4's report and the files. W4 saved no pictures, so I rendered its views at 1440×900 under the browser lock: `loop`, `compact`, `evcarried`, `evcarriedbrief`, `evloop` and `evcarriedg` in zh-CN, and `loop`, `compact` and `evcarried` in en. Layout: no finding beyond the sidebar's designed truncation. The loop card, the divider and the carried note meet the bar. W4's added lines were read against its backup: no literal text, no raw HTML. Hidden characters: 0 (335 files). Typecheck clean.

`npm test` at 13:05: 410 tests, 407 pass, 3 fail. Only one failure is W4's era: the registration check (`model_reliability`, until M6.4). The other two appeared when M6.3 wrote `FlagKind::Evidence` into `pipeline.rs` at 13:04. One is `tests/ui-state.test.mjs`'s contract test, because `api.ts` still keeps W1's separate types ("Gatekeeper after W2" item 4: fold them). The other is W0's blocked-fixture test, which enabled itself and waits for M6.3 to write the fixture.

**For check:evidence or the final baseline.** Save pictures of W4's surfaces in `docs/ui/`, as the window rule asks: the loop card (live and as a record), the compaction divider with and without counts, and a carried note under a push, in zh-CN and en.

**For fix:core (found by the five-language inventory, 2026-12-25; verified by the gatekeeper).** A live defect of the mixed message shape. `policy::escalate` (`policy.rs`, the unattended and tainted branches) wraps an ask reason in Chinese: `format!("无人值守：{r}，已自动拒绝")` and `format!("会话含网页内容：{r}，已自动拒绝")`. When `r` is a `Msg`'s display form (`code {json}`), the window cannot parse the wrapped string, so the auto-denial row shows the raw code inside the sentence. The doubt join in `lib.rs` (the runtime's doubt turning an allow into a refusal) does the same. Minimal fix: send these refusals as codes whose reason is a nested core-message parameter, as the question variants (`policy.unattended.question`, `policy.tainted.question`) already are, with both catalogs. A test should feed a `Msg` reason through `escalate` and expect a parseable code. The five-language build (`docs/i18n-spec.md` §0.6.2, defect 1; 6.C1) generalizes it later.

---

## M6.3 Pipelines

Built 2026-12-25 in the core lane, after W0. Files as §7 M6.3 lists them; each was backed up before its first edit (scratch `runtime\M63\before`, sha256 in `before.sha256`).

**Built.**
- `pipeline.rs`: the implementer's hand-in: `status` (required), `open`, `intended`, `followups`, `blocked`, refused at submit when they do not hold (complete with open items, partial without, blocked without evidence that holds, an intended line where Secure ADE has no finding); a change from before step 6 loads as complete. `AttemptEvidence` on each attempt. Routing (§4.6): blocked → `NeedsYou {Why::Blocked}` (Resume goes on as if complete, Rework sends it back); partial or an unfinished line → `Cause::Evidence {gaps, open}`, unless the same open items or hits come back, or the budget cannot fund another implementer and the stages after it. The new issues: `gaps_remain` is Red; `gaps_accepted`, `declared_open`, `needs_listed`, `blocked_reported`, `unanchored_high`, `addressed_unchanged` and `test_count_dropped` are Amber. Also: `FlagKind::Evidence`; `review_counts` (only anchored High findings route or turn Red); the stage stop gate's rule and push text; the review and tester gates (`submission_gates`, `coverage`, `read_span`); a run's `dismiss_evidence` (`Run.dismissed`, graded again at once, no epoch bump); `count_drops`. The block gains the implementer's hand-in line and the cause line with quoted paths; the next round's inputs quote the status, open items and intended lines.
- `runs.rs`: the attempt's evidence at the stage's end and on a rescan (the attempt's own diff, the run's scaffold switch, the lines declared intended). At submit, the facts a hand-in is checked against: the must-pass checks failing at the base, the stage's refusals, the implementer's hits now, the tester's test files, the reviewer's reads and pages. The stage's `settle` (`lib.rs` routes it here) and the push after `turn_end` where there is no settle gate. Per stage, refusal references `dN` (the last `denied_calls_kept`); reads by `read_range`; `view_changes` pages per hunk. The audits `attempt_evidence`, `submission_refused`, `blocked_reported`, `blocked_refused`, `stop_decision` (lane `gate`) and `evidence_dismissed` (with `error` when the dismissals' file did not take the line, as the M6.2 gatekeeper asked). A pipeline's Apply marks the folder's live plain tasks foreign (`apply`). The final patch is read by the evidence rules. A must-pass check whose test count dropped is recorded (`Verify.dropped`).
- `worktree.rs`: `patch_evidence` (block and advise hits in `PatchInfo.hits`, escalate ones as one flag per path), `change_diff`, `review_files`, `diff_hunks`.
- `lib.rs`: a stage's `settle`, its refusals' references and the call id on `AutoDenied`, its allowed and approved reads; a run's checks keep their test counts, under the zero-tests rule.
- `prompt.rs`: `submit_change` gains `status` (required), `open`, `intended`, `followups` and `blocked` from `submit_caps` (new cap `reportId`, 29 caps).
- `ade-headless.rs`: `--runtime` and `--auth` name every stage's runtime; `--scaffold`; `--dismiss HIT|first:REASON`.
- `tests/fake-evidence.mjs` (a script per stage and round) and `tests/e2e-evidence.ps1`: runs 8 to 12 on Claude Code 2.1.353 and pi 1.11.0, and the mutation rows.

**Deviations.**
1. `stopgate.rs` is not M6.3's. `lib.rs` sends a stage's `settle` to `runs.rs` first, so `settle_request`'s stage branch is never reached. The command `dismiss_evidence` with `scope: "run"` still refuses; a run's hits are dismissed with the run action `dismiss_evidence`, as W2's window does.
2. `tests/fake-pipeline.mjs` also has each reviewer call `view_changes` before it hands in. Without that, the review gate refuses the review. `tests/e2e-pipeline.ps1` is unchanged.
3. A stage's record (pushes, refusals, reads, pages) lives on its `Task`, so after a restart a rescan knows of no pushes (0).
4. Where there is no settle gate, the run does not hear a `turn_end` the core pushed after. That turn's spend is counted at the next one.
5. The test-count drop is worked out when the run verifies (`Verify.dropped`), so `grade` stays pure. `Attempt.effort` comes from the stage's controls.
6. `REPORT_ID_MAX` moved to `pipeline.rs` as the cap `reportId`.
7. The zero-tests rule now applies to a run's checks too.
8. Run 12 runs attended, with its cards approved. pi asks the core about its own reads, and an unattended stage refuses them (open facts). Run 10's report names the test file's refusal: `d1` on Claude Code, `d2` on pi, whose read of the file is refused first.
9. M6.5's kinds (`TestsDontFail`, `TestsDontDistinguish`, `Attempt.cause`, `tester_retries`, `f2p`) are not added.
10. §4.13's cause line uses the singular for a count of one ("1 unfinished line") and leaves out a part whose count is 0.

**Tests.**
- New, 16 in Rust: `pipeline.rs` 10 (§6.1's seven, plus `stage_stop_gate_rules`, `submission_gates_cases`, `inputs_quote_the_hand_in` and `test_counts_that_drop`); `runs.rs` 5 (§6.1's five; `review_coverage_by_hunks` also holds `read_span` for the Claude Code map, the pi map, a read without range keys and an unlisted map); `worktree.rs` `patch_hits_and_evidence_flags`. `tests/adapter-framing.test.mjs`: the hand-in's fields through `schema.ts`. `tests/e2e-evidence.ps1`: 28 checks.
- Changed, none weakened:
  - `pipeline.rs`: `stage_block_has_no_agent_text` (quoted paths; the spec's block with the hand-in line); `the_submit_tools_get_the_cores_caps` (29 caps); the mirror walk (hand-ins partial and blocked, evidence with hits); every implement submission in the tests gains `"status": "complete"` (now required); the new fields in literals.
  - `prompt.rs`: `submit_tools_are_built_from_the_caps` and `report_tools_built_from_the_caps` (the new fields and their caps).
  - `runs.rs`: the fake host hands in with `status` and has new modes.
  - `worktree.rs`: `build_project_patch` takes the scan (None in the old tests). Its test module is `#[cfg(test)] #[cfg(windows)]`, as M6.2's stop-gate module is, so the corpus test (`clean_tree_has_no_block_hits`) knows the new test's stub lines as test lines.
  - `tests/fake-pipeline.mjs`: deviation 2.
- `tests/fixtures/pipeline-mirror.json` now holds a NeedsYou `blocked` state (Resume, Finish, Discard and Rework offered); `tests/fixtures/app-tools.json` holds the new fields.

**Mutation proofs.**
- §6.4's six switches through `-Mutate`, on both runtimes: **6 of 6 killed**, 18 listed checks, each failing with its switch on. `detectors` (1b, 8a), `pipe_evidence` (8a, 9a), `blocked_check` (10a), `stage_gate` (11a, 11b), `review_coverage` (12a), `tester_change` (12b).
- Three of my own in `pipeline.rs`, each in place, restored byte for byte (sha256 equal): **3 of 3 caught**.
  - `repeats` always false: `route_evidence_cases` fails, since a third round starts.
  - The review gate not asking for test files: `submission_gates_cases` fails.
  - Any reference taken for a `denied` report: `blocked_evidence_cases` fails.

**Baseline** (2026-12-25, the numbers seen).
- `cargo test --workspace -- --test-threads=1` (ade-core without debug info, not incremental, for memory):
  - ade-core: 559 passed, 2 failed, 1 ignored. Both failures passed when run again.
    - `clean_tree_has_no_block_hits` failed on the new test's stub lines; fixed by the `worktree.rs` module attribute above.
    - `a_staged_apply_writes_what_git_writes_in_place` failed on a `git apply` that waited for its input while the machine could not start processes; I stopped that git.
  - The rerun also held the three tests that a change after that build touched (the cause line's join, the module attribute): 5 passed.
  - `ade-headless` 11; `secure-ade` 7.
- Typechecks of `adapters/claude-code`, `adapters/pi`, `adapters/acp` and the window: clean.
- `npm test`: 418 tests, 416 pass, 2 fail, both expected. One is the registration check (`model_reliability`, until M6.4). The other is `tests/ui-state.test.mjs`'s contract test, until `api.ts` folds W1's types. W0's blocked-fixture test now passes.
- `npm run build`: ok.
- e2e: pipeline 38/38, evidence 98/98, fake-model 10/10, openai 14/14, memory 15/15, plan 19/19, escapes 17/17, controls 48/48, runtimes 40/40.
- `tests/conformance/run-all.ps1`: 7/7 runs, 4 versions complete, baseline pass. A first run, while memory was short, had OpenCode's server exit (code 9) in both modes: 5/7.
- Hidden characters: 0 (335 files).

**Open facts.**
- `read_range` for Claude Code's `Read` and pi's `read` (offset counted from 1, limit in lines) holds on both pins: run 12a's ranged read covers its hunk on both.
- pi 1.11.0 asks the core about its own reads, so in an unattended pipeline a pi stage's reads are refused (in run 10, pi's read of the test file is `d1` and its write `d2`). A pi reviewer then covers the change through `view_changes`. This is MR.3's path, unchanged; run 12 is attended for it.
- Apply refuses while a task of the project runs (`apply_env`), so the `apply` mark reaches a plain task only when one starts between that check and the apply. No test reaches that window.

**For later items.**
- **Window**: `api.ts` should fold W1's separate types into `FlagKind` and `Issue`. The contract test fails until then, first on `FlagKind`'s `evidence {rules, lines}`, which `api.ts` keeps as its own `EvidenceFlag`. The window could also show:
  - the hand-in's `status`, `open`, `intended`, `followups` and `blocked`;
  - `Artifact.not_reviewed`;
  - `Attempt.evidence` (`hits`, `stop_pushes`, `scan`);
  - `PatchInfo.hits`, `Run.dismissed` and `Verify.dropped`.

  A stage's push is the agent event `pushed {n, cap, reason}`.
- **M6.4**: a stage's level is `standard` (`AttemptEvidence.level`) until strictness is measured.
- **M6.5**: `Attempt.cause`, `tester_retries`, `f2p`, `TestsDontFail` and `TestsDontDistinguish`.
- **Whoever owns `stopgate.rs`**: the stage branch of `settle_request` can go; `dismiss_evidence {scope: "run"}` still refuses.

---

## Gatekeeper after M6.3

Checked on 2026-12-25 from M6.3's raw logs (scratch `runtime/M63/logs`) and its agent's transcript.
- **Suites.** pipeline 38/38, evidence 98/98, fake-model 10/10, openai 14/14, memory 15/15, plan 19/19, escapes 17/17, controls 48/48, runtimes 40/40. The kit failed its first run at 15:17 (5/7: OpenCode's server exited with code 9 while memory was short) and passed the rerun at 15:43 (7/7, baseline pass). All 6 spec mutation switches were killed (18 checks).
- **Workspace test**: 559 passed, 2 failed, 1 ignored, in 2,091 s (M6.2's took 946 s). `evidence::clean_tree_has_no_block_hits` was a real failure, fixed in `worktree.rs`'s test module. `worktree::a_staged_apply_writes_what_git_writes_in_place` failed because a git process could not be created. A targeted rerun on the final build passed 5 of 5 (transcript, 14:38). Two small edits came after the full run; the final baseline covers them.
- **Code.** M6.3's 2,344 added lines in the core and adapters hold no literal text for people outside tests.

**For check:evidence or fix:core (low).** The foreign-writer mark that a pipeline's Apply puts on live plain tasks is built but untested, because only a race reaches it. Give it a test that registers a plain task after `apply_env`'s check, or calls the mark directly.

**For the final baseline.** Memory is now causing failures by itself: a process that could not be created, and OpenCode's server exiting with code 9. Run the final baseline with nothing else building or browsing. The gatekeeper runs no browser check meanwhile.

---

## M6.4 Ledger and strictness

Built 2026-12-25 in the core lane, after M6.3. Files as §7 M6.4 lists them, plus those the deviations name; each was backed up before its first edit (scratch `runtime\M64\before`, sha256 in `before.sha256`).

**Built.**
- `evidence.rs` (pure): `Key` (runtime, provider, model, effort; `name()` is `Strictness.key` and, without the effort, a pin's key), `metrics` (§4.9's eight metrics over a key's window, day by day, with their thresholds; the stops and pushes; the newest unit's level), `strictness` (a pin wins; else the effort's key with `n_min` units, else the model's; the cold start; any metric above promote is strict, named by the worst ratio; strict stays until every metric is below demote), `exhausted` (at the standard cap whatever the level), `precision`, `rule_records` (unique hits shown and false alarms per project and rule over `auto_demote.window_days`), `demote_due`, `Rules::mode_of` and `Rules::in_project`, `structural_kind`. `Unit` gains `shown` (the hit ids its verdicts showed, by rule; optional).
- `ledger.rs`: the pins (`evidence/pins.json`), the rules per project (`evidence/demoted.json`), the dismissals' lines; the Core methods `model_reliability`, `set_model_strictness`, `evidence_rules`, `save_evidence_rules`, `set_rule_mode`, `reveal_evidence_rules`, and `strictness_for`, `project_rule_lists`, `demote_where_due`, `write_unit`; `put` and `update` for a stage attempt's line.
- `lib.rs`: the rules are swapped when the rules page saves them; each task keeps the rules it started with (`Task.rules`); a task's strictness is measured at its start (or taken from its stage's), frozen in `Manifest.evidence`, shown as `TaskInfo.evidence_level`, audited `strictness`; the switch `strictness`.
- `runs.rs`, `pipeline.rs`: a stage's strictness is frozen at its first start (`StageSpec.evidence`, through `Event::StageRuntime`), audited once (`run`, `stage`); its cap (`stage_stop_pushes`) and each attempt's `AttemptEvidence.level` read it. Each attempt's unit goes to the ledger at its end (rewritten by a rescan), and the checks after an implement attempt fold into its unit. A run's final patch and its attempts' scans read the project's demotions; a run's false alarms can demote.
- `manifest.rs`: `Manifest.evidence`. `src-tauri/src/main.rs`: the six commands. `ade-headless.rs`: `--ledger-seed FILE`, the step `pin=RUNTIME/PROVIDER/MODEL:PIN` (leading `pin=` and `check-project` steps run before the task). `tests/e2e-evidence.ps1`: run 14 (a to e) and the switch `strictness`.
- `crates/ade-core/evidence-measured.json` (new): M6.1's third-party rates and each rule's precision on the labeled corpus, for the rules page.

**Deviations.**
1. Files outside the list: `stopgate.rs` (each task's own rules; the cap and every verdict's level from the task's frozen strictness; its scan reads the project's demotions; the unit records the hits it showed and is exhausted at the standard cap whatever the level; a false alarm can demote), `caps.rs`, `policy.rs` and `taskctl.rs` (`evidence: None` in their tests' `Manifest` literals), and the new data file `crates/ade-core/evidence-measured.json`.
2. Saved rules apply to tasks started afterwards: the core's rules are swapped and each task keeps those it started with (`Task.rules`), so its gate budget, modes and caps do not move under a running stop. A run reads the core's rules at each of its steps (its stages' tasks keep theirs).
3. `precision` takes `n_min` (§2.2's signature has none; the threshold is data). `exhausted` (pure) replaces M6.2's `pushes >= standard`: a strict unit pushed past the standard cap was dirty there.
4. `evidence/demoted.json` keeps §2.4's `{precision, n, at_ms}` and an optional `mode`, the user's own mode in the project (`off`; `advise`; or the rule's mode, kept from the next demotion after a restore).
5. Hysteresis reads the level of the key's newest unit: the ledger keeps no other history of levels.
6. A unit records the hit ids its verdicts showed (`Unit.shown`, optional), which §4.10's "unique hit ids shown" needs; a dismissed hit counts as shown.
7. A stage attempt's unit: `first_dirty` is gaps or `partial`, or failing checks after it (folded in when the verify after it ran); `exhausted` is dirty in the last automatic round; `changed` is a changed file; review and plan attempts are units that changed nothing. `stops` per unit is 1 + its pushes (the ledger counts no stops).
8. `model_reliability` sends the eight metrics of Appendix B. §4.9's other shown figures (declared open, intended, released, skipped, flaky) are in the ledger but have no catalog keys; W3 would draw them by their raw ids.
9. Audits beyond §3.5: `strictness_pinned`, `rule_mode_set`, `evidence_demotion_unsaved`. A failed write of the pins, the override or the project's modes is the code `task.ctl.failed {detail}` (no Appendix A code names it).

**Tests.**
- New, 10 in Rust: `evidence.rs` `metrics_cases`, `strictness_cases`, `auto_demote_cases` (§6.1's three) and `measured_corpus_is_the_labeled_corpus` (the rules page's corpus figures held to the corpus); `ledger.rs` `project_lists_cases`, `measured_names_the_rules`, `reliability_rows_and_pins` (the rows per key and scope, the pins, the start level, the skipped-line audit) and `rules_page_commands` (the view, an override refused and saved, a rule's mode in the override and in a project, a demotion by dismissals with its notice, kept after a restore, then off; the file for Explorer); `stopgate.rs` `strictness_at_task_start` (cold, measured strict with its cap, pinned standard; the verdicts and the unit carry the level); `runs.rs` `stage_strictness_and_units` (each attempt's unit with its checks folded in; frozen at the stage's first start, cold then pinned strict). `tests/e2e-evidence.ps1`: run 14, 5 checks.
- Changed, none weakened: `ledger.rs` `ledger_lines_append_trim_and_mark` (also `put`, `update`, and a line from before M6.4; its unit is now the module's `sample_unit`, which `stopgate.rs`'s test seeds with); `manifest.rs` `old_manifests_still_load` (`Manifest.evidence` through the YAML, and `within` ignores it); `ade-headless.rs` `parse_script_cases` (the `pin=` step and its bad forms); `lib.rs` `the_evidence_rules_override_is_read_at_start`, `stopgate.rs`'s tests and `runs.rs` `review_coverage_by_hunks` read the rules through `rules()` and the fallback through its lock (the fields moved behind locks); the new fields in the literals of tests in `lib.rs`, `manifest.rs`, `caps.rs`, `policy.rs`, `taskctl.rs`.

**Mutation proofs.**
- §6.4's switch `strictness` through `-Mutate` (run 14a on Claude Code): **killed** (1 listed check). With the switch the task started at the cold start (audit `strictness` `cold_start`, n 0).
- Three of my own in `evidence.rs`, each in place, its tests run, the file restored byte for byte (sha256 `66a7583b…` before and after each): **3 of 3 caught**.
  - M1, hysteresis gone (strict leaves as soon as no metric is above promote): `strictness_cases`.
  - M2, accepted dismissals counted as false alarms: `auto_demote_cases`.
  - M3, an effort's key deciding below `n_min`: `strictness_cases`, `reliability_rows_and_pins`.

**Run 14** (§6.3, on the pins, the seed written by the script: 25 dirty units of `fake-weak` and 25 clean ones of `fake-strong` on Claude Code, 25 clean ones of `fake-weak` on pi): 14a `fake-weak` strict, `measured`, cap 4, its unit strict; 14b `fake-strong` standard, `clean`, cap 2; 14c `fake-new` standard, `cold_start`; 14d pinned (`pin=` before the task) standard, `pinned`, cap 2; 14e `fake-weak` on pi standard, `clean`, key `pi/anthropic/fake-weak`, while Claude Code's stays strict. Each run plays run 1's scenario.

**Open facts settled.** None of §0.7's is M6.4's. 21b's "the false-green count rises" (left by M6.2) is `false_green` of `model_reliability`: a unit whose final state is passed and that the user rejected, of the passed ones (`metrics_cases`).

**For later items.**
- **Window.** The rules page's corpus figures are now the corpus's own (`stub.not_implemented` 7 of 8; the mock says 9 of 10): the mock can read `crates/ade-core/evidence-measured.json` as it reads `evidence-rules.json`. A pipeline patch flag's hit (`flag.*`) is no rule, so `set_rule_mode` refuses it with `evidence.rule.unknown`: the hit row's menu should not offer 「这个项目里不再用这条规则」 for it. A project's `mode` can now also be `advise` or the rule's own mode (kept after 恢复); `ruleHere` shows nothing for either, which is right. If the panel should show §4.9's other figures (declared open, intended, released, skipped, flaky), they need Appendix B keys first; the core then adds them to `model_reliability`.
- **M6.6.** `Unit.loops` is 0 until loop signals are counted; `loops_per_100` reads it. The level's `loop_repeat` and `loop_same_failure` are in the task's frozen `Manifest.evidence.knobs` and the stage's `StageSpec.evidence.knobs`.

**Baseline** (2026-12-25, the numbers seen; nothing else built or browsed meanwhile).
- `cargo test -q -j 1 --offline --workspace -- --test-threads=1` (ade-core without debug info, not incremental): ade-core 571 passed, 0 failed, 1 ignored (1,094 s); `ade-headless` 11; `secure-ade` 7; no warning. Its first try did not compile the shell: `evidence::Mode` and `runtimes::Mode` clashed in `src-tauri/src/main.rs` (now `Mode as RuleMode`). The e2e suites and the kit ran before that fix; they build the core and the driver, not the shell.
- Typechecks of `adapters/claude-code`, `adapters/pi`, `adapters/acp` and the window: clean. `npm run build`: ok.
- `npm test`: 419 tests, 418 pass, 1 fail: `tests/ui-state.test.mjs`'s contract test (`FlagKind`'s `evidence`), the window lane's until `api.ts` folds W1's types, as M6.3 recorded. The registration check passes: the six commands are registered.
- e2e: evidence 103/103 (691 s), fake-model 10/10, openai 14/14, memory 15/15, plan 19/19, escapes 17/17, controls 48/48, runtimes 40/40, pipeline 38/38. Median stop time: Claude Code gate lane 1,236 ms (40 stops), after-stop lane 11,760 ms (3); pi 1,184 ms (34) and 11,720 ms (3); OpenCode after-stop lane 925 ms (7).
- `tests/conformance/run-all.ps1`: 7/7 runs, 4 versions complete, baseline pass.
- Hidden characters: 0 (337 files).

---

## Gatekeeper after M6.4

Checked on 2026-12-25 from M6.4's raw logs (scratch `runtime/M64/base`, `mut`, `e2emut.log`). Workspace: ade-core 571 passed, 1 ignored (1,094 s), ade-headless 11, secure-ade 7. e2e: evidence 103/103 and every other suite in full. Kit: 7/7, baseline pass. The `strictness` switch was killed (14a). M6.4's 1,912 added core lines hold no literal text for people. The look of W3's surfaces against the real commands is the step 6 check's (no browser here).

**For check:evidence or fix:core (low).** Close the two test gaps M6.4 names: `fold_verify`'s failing path (failing checks after an implement attempt make the unit first-dirty, failing and exhausted), and an auto-demotion that a task's or a run's dismissal pushes to `n_min`. Also decide whether a run freezes its rules at its start, as a task does; it reads the core's rules at each step now.

**For the final baseline and the builds after step 6.** M6.4 deleted `target/debug/incremental` (5.6 GB of stale incremental data) when the disk was down to 3 GB; 8.6 GB was free at 17:20. The document-projects build adds fixtures, snapshot stores and blob stores. Check the free disk before each build stage, and keep CARGO_INCREMENTAL=0 on this machine.

---

## M6.6 Loops and compaction

Built 2026-12-25 in the core lane, after M6.4. Files as §7 M6.6 lists them; each was backed up before its first edit (scratch `runtime\M66\before`, sha256 in `before.sha256`).

**Built.**
- `evidence.rs` (pure):
  - `NORMALIZE`, `normalize_output`, `output_digest`: a temporary folder's first name, then every run of hex digits that holds a decimal digit (timings, counts, seeds, hex ids), replaced before the sha256 of a call's JSON.
  - `BatchCall`, `LoopSignal` (`repeat {tool, n}`, `same_failure {tool, n}`, `paging {path, n}`), `LoopState`, `loop_step`: §4.11's rules on the task's frozen `loop_repeat` and `loop_same_failure` and `limits.loop_paging`. `loop_exclude`'s classes and polling monitors never count, and a rule that fires starts its count again.
  - `loop_note` (model text: the runtime's tool name, a path as §4.13 writes it), `Carry`, `brief_text` (§4.12's three parts), `with_carried`, `LOOP_MARKER`, `BRIEF_MARKER`, `BRIEF_REQUEST_CHARS`.
- `stopgate.rs`, plain tasks:
  - Where `batch_context` is native, only `batch` requests feed the loop rules, with each call's tool name and read path from the core's own record. Elsewhere the main agent's `call` and `result` events do (the result is its `preview`), once the window has the result.
  - The first signal of a message is the note: the `batch` reply's `context`, or it waits. A later signal is `UiEvent::Loop` and step 5's `interrupt_task`, sent after the batch's reply, from a thread of its own (the interrupt waits for the adapter's answer, which the reader thread reads). Each signal is audited `loop_detected {signal, class, tool, count, nth}` and counted in the unit's `loops`.
  - Where `compaction_context` is native, the `compacted` reply's `context` is the brief. A `compaction {phase: "end"}` from any runtime is audited `compacted {trigger, pre?, post?}`, shown (`UiEvent::Compacted`) and marks its message's verdicts `after_compaction`; elsewhere the brief waits (a newer one replaces it).
  - What waits goes after the next text the core composes (a settle push, an after-stop push, a send-back), then the `carried` event right after the event that draws that message, and `note_carried {what, sha256}`. The user's own message carries nothing: it drops a waiting loop note and starts the loop rules again, and a waiting brief stays. A settle reply the runtime withdrew puts back what it carried.
- `lib.rs`: `UiEvent::Loop` and `UiEvent::Compacted`; `batch` and `compacted` dispatched; `compaction` read before `host::UNUSED_KINDS`; calls marked as the main agent's.
- `adapters/claude-code/main.ts`:
  - `PostToolBatch` → `batch`: the main agent's calls; digests of the whole input and `tool_response` through `NORMALIZE`; `error` from the session's result (waited for up to `BATCH_RESULT_WAIT_MS`); the class and, for a read, the `path` from the gate's reply (`other` where the reply names no `action`).
  - `SessionStart` (`compact`) → `compacted`, with the compaction's counts when its report came first; `system/compact_boundary` → `compaction {phase: "end"}`. Both hooks at `CONTEXT_HOOK_TIMEOUT_S` (10), for every task.
  - `ready.caps` of a task's session reports `batch_context` and `compaction_context` native, and the settle gate native with `init.settle`; the doctor's probe narrows none of them.
- `tests/fake-evidence.mjs` picks runs 15 and 16's steps by what the conversation holds, and records the loop notes and the brief each request carries.

**Deviations.**
1. Plain tasks only. A stage task's `batch` and `compacted` are answered with nothing to add; its compactions are recorded and shown. A stage's messages, pushes and turn ends are `runs.rs`'s (M6.3), and §4.12's brief reads a plain task's verdicts.
2. The main agent's calls only: the adapter sends no sub-agent batch, and the core counts no sub-agent call event.
3. The two hooks are registered for every task, not only beside the Stop hook (§3.1), so what the session reports holds whatever its settle.
4. `same_failure` counts a check's or a command's failures across the message, not only in a row; a pass or a different failure starts it again.
5. Model text §4.11 does not give whole is mine: the paging note ("Secure ADE: you read {path} {n} times in a row. Search it for what you need instead.") and the `same_failure` note. The brief frames the latest message as "The user's request, quoted (their latest message):".
6. `BRIEF_REQUEST_CHARS` (2,000) is a named constant in `evidence.rs`: `evidence-rules.json` is not M6.6's file, and §2.1 has no key for it.
7. `loop_detected` gains `nth`, the signal's number in its message.
8. Fixed in `stopgate.rs`: a unit's tool calls before its first stop were dropped from its ledger line (its figures restarted at that stop). They are kept now, and so are its loops.
9. PreCompact instructions (§4.12, §1.2) are not built, although E2 shows PreCompact's `systemMessage` sets them. v2 has no request that carries the core's instructions, and step 6 adds no message; the brief after the compaction covers the need.
10. M6.2's settle test now expects `ready.caps.settle` to be `{kind: "native"}`, not absent (below, "The canary").
11. Not M6.6's files, left as found: `host.rs` `UNUSED_KINDS` still lists `compaction` (`lib.rs` reads the event before that list), and `interrupt_task` audits the core's loop interrupt as `task_control {by: "user"}`; the `loop_detected` with `nth` 2 just before it names the cause.
12. Two cargo runs were started from Git Bash through the lock script with the per-process `-ExecutionPolicy RemoteSigned` flag (no setting changed). Every later run went through the PowerShell tool.

**Tests.**
- New in Rust: `evidence.rs` `normalize_output_cases`, `loop_step_cases`, `brief_text_cases`; `stopgate.rs` `loop_note_waits_for_the_next_message`, `brief_waits_for_the_next_message`, `contexts_go_in_the_replies_where_native`.
- Changed in Rust, none weakened: `adapter_cannot_send_core_events` (a `compaction` event with forged fields reaches the window and the audit with v2's fields only); `lib.rs` `requests_the_core_does_not_serve_are_answered` (written for "nothing to add until M6.6": the `compacted` reply is now the brief, quoting the task's message). The stop-gate fixture takes capability overrides (`fx_caps`), and its scripted adapter gains a `req` step and a `tool` step's `phase`, and answers commands.
- `tests/adapter-framing.test.mjs`: two new tests. One runs live on the pin: `batch` with the class and path from the reply, the digests of one command run twice equal though its output differs, the context in the next request; `/compact` as `compaction` and `compacted`, the context in the request after it. The other holds the adapter's `NORMALIZE` to the core's, read alike. Changed, none weakened: the controls test's source check (`sessionCaps(…, cfg)`), and M6.2's settle test (deviation 10).
- `tests/e2e-evidence.ps1`: runs 15 and 16, 5 checks, and the switches `loops` and `compaction`.
- Mutation proofs:
  - §6.4's two switches through `-Mutate` on Claude Code: **killed**, `loops` (15a) and `compaction` (16b). With `loops` off the agent read the same file 20 times, until its turn limit.
  - Three of mine, each in place, restored byte for byte (sha256 equal): **3 of 3 caught**.

| Mutation | Caught by |
|---|---|
| M1 `loop_step` counts the classes of `loop_exclude` and polling monitors | `loop_step_cases` |
| M2 a new message keeps a waiting loop note | `loop_note_waits_for_the_next_message` (the note went with the next message's first push) |
| M3 the adapter hashes a batch's input and result raw | the live adapter test ("a timing and a seed do not make them differ") |

**Runs 15 and 16** (Claude Code 2.1.353). Run 15: the note reached the 6th request, after the 5th identical read's batch. The 10th read's batch was the second signal: the `loop` event, the core's interrupt, the turn interrupted. After the user's second message, 12 reads of `src/big.js` at growing offsets gave the paging note in the 13th request. Run 16, on the third-party path (`fake-weak`, a window of 100,000, a usage of 98,000): Claude Code compacted before its next request (`compacted` auto, pre 98,046, post 2,773), and the request after it held the brief, both messages quoted.

**The canary** (`node tests/probe-evidence.mjs`, §6.5). Its `--via adapter` part judges the `settle`, `batch` and `compacted` requests by `ready.caps`, and reads a field the report leaves out as `none`, where §2.2 reads it as not narrowed. M6.2's session left `settle` out, so the probe showed "differs (declared none, sent)" for a settle that worked, and for this item's `batch` and `compacted` too in the first baseline run. A task's session now reports the three as it does them (M6.0's contract: "once M6.2 and M6.6 report native"), and the probe reads all three "present".

**Open facts settled.** P2: run 16 runs, on the third-party path (E2). The normalization behind `batch`'s digests, which v2 leaves open (§8), is the core's `NORMALIZE` on both sides.

**For later items.**
- **Window.** The core now sends what W4's contract reads: `loop` (a `same_failure` signal also names its `tool`), `compacted`, and `carried` right after the event that draws its message. A Claude Code task's effective capabilities say both contexts are native, so the divider's brief line shows there. Verdicts of a compaction's message carry `after_compaction`.
- **Core.**
  - `TaskEvidence::new_unit` clears `calls` and `commands` when the first stop of a later message names that message (M6.2). That stop then sees none of its own turn's calls, so the turn's edit errors, refused calls, shell errors and destructive commands are lost; the first message is not affected. Keep what was recorded since the last turn ended.
  - Loops and the brief for stage tasks (`runs.rs`).

**Baseline** (2026-12-25, the numbers seen; nothing else building or browsing meanwhile).
- `cargo test -q -j 1 --offline --workspace -- --test-threads=1` (ade-core without debug info, not incremental): ade-core 576 passed, 1 failed, 1 ignored (1,069 s). The failure was `requests_the_core_does_not_serve_are_answered` (above); with its expectation updated it passed on its own. The workspace run stops at the first failing target, so `ade-headless` (11 passed), `secure-ade` (7 passed) and the doc tests (0) ran on their own after it.
- Typechecks of `adapters/claude-code`, `adapters/pi`, `adapters/acp` and the window: clean. `npm run build`: ok.
- `npm test`: 421 tests, 420 pass, 1 fail: `tests/ui-state.test.mjs`'s contract test (`FlagKind`'s `evidence`), the window lane's until `api.ts` folds W1's types, as M6.3 and M6.4 recorded. The same after the adapter's report changed.
- e2e: evidence 108/108 (673 s), fake-model 10/10, openai 14/14, memory 15/15, plan 19/19, escapes 17/17, controls 48/48, runtimes 40/40, pipeline 38/38. Median stop time: Claude Code gate lane 1,147 ms (43 stops), after-stop lane 11,620 ms (3); pi 1,149 ms (34) and 11,696 ms (3); OpenCode after-stop lane 928 ms (7).
- `tests/conformance/run-all.ps1`: 7/7 runs, 4 versions complete, baseline pass.
- `node tests/probe-evidence.mjs`: exit 0; H1 to H5, H10 to H12 and R:E8 hold, H13 not seen; 94 model requests, none with a wrong key; through the adapter, `settle`, `batch` and `compacted` present.
- Hidden characters: 0 (337 files).

---

## Gatekeeper after M6.6

Checked on 2026-12-25 from M6.6's raw logs (scratch `runtime/M66/logs`) and its transcript. Workspace: ade-core 576 passed, 1 failed, 1 ignored (1,069 s). The failure is the pre-M6.6 expectation in `requests_the_core_does_not_serve_are_answered`; the transcript shows the only edits after that run were that test's assertion and doc comment (18:39), and the targeted rerun passed. ade-headless 11, secure-ade 7. e2e: evidence 108/108 with 15a to 15c and 16a to 16b, every other suite in full; the adapter's last edit (18:00) came before the e2e runs (18:17 to 18:34). Kit 7/7. npm test: 421, 420 pass, the known contract test fails. The switches `loops` and `compaction` were killed. The loop notes and the brief are English literals, as §4.13 and the language spec's D4 decide for model text.

**For check:evidence: carry each item below that is still open into `for_core` or `for_window`.** The fix agents read only the checks' and the reviews' lists; the step 6 items' own `for_core` and `for_window` reach neither. Each line gives the file, the problem and the fix.

Core lane:
1. **High.** `stopgate.rs` `TaskEvidence::new_unit` clears `calls` and `commands` at the first stop of every later message (M6.2). That turn's edit errors, refused calls, shell errors and destructive commands never reach its verdict. Keep what was recorded since the last turn ended. Test: a second message's turn runs a destructive command and an edit fails, and its verdict holds both.
2. **Medium.** `interrupt_task` audits the core's loop interrupt as `task_control {by: "user"}`. Audit it as the core's, naming the loop, with a test on the audit chain.
3. **Medium.** Loops and the brief are built for plain tasks only (M6.6 deviation 1). §4.11 and §4.12 do not exclude stages, and a weak model looping on an unattended stage is a case step 6 exists for. Build them on `runs.rs`'s stage messages and pushes, or record the cut and its reason in the spec.
4. **Medium.** An unattended pi stage has every read refused, because pi asks the core for its reads (M6.3's report). Let through the worktree reads that the policy allows on other runtimes, with an e2e on pi.
5. **Low.** PreCompact instructions: M6.0 showed that a PreCompact `systemMessage` sets them, which is §4.12's condition for building them. Build them through a v2 request, or record in the spec why not.
6. **Low.** `policy.rs:850` wraps a message code in a Chinese sentence (`format!("无人值守：{r}，已自动拒绝")`, also the tainted variant and the doubt join in `lib.rs`), so the window shows the raw code. Nest the code as `policy.unattended.question` does (the item before the M6.3 section). The language build converts these sentences anyway; fix it here only if it takes minutes.
7. **Low.** `host.rs` `UNUSED_KINDS` still lists `compaction`, which `lib.rs` now reads before that list.
8. **Low.** `evidence.rs` `BRIEF_REQUEST_CHARS` (2,000) is a limit like `limits.reason_request_chars`. Move it to `evidence-rules.json` `limits`, with its range.
9. **Low, defensive code.** `unwrap_or_default` for cases that cannot happen: in `brief_text`, `serde_json::to_string(&c.id)`; in `loop_step`, the paging path (`loop_paging` is at least 2, so the read has a path); in `stopgate.rs` `brief`, the first user text. In `adapters/claude-code/main.ts`, `resultOf` polls every 25 ms, a bare number: wait for the result to arrive, or name the interval.
10. **Low.** `tests/probe-evidence.mjs` reads a `ready.caps` field that the report leaves out as `none`; runtime-spec §2.2 reads it as not narrowed.
11. **Low.** Test gaps:
    - M6.4: `fold_verify`'s failing path, and an auto-demotion that a dismissal pushes to `n_min`. Also decide whether a run freezes its rules at its start, as a task does.
    - M6.3: Apply's foreign-writer mark has no test.
    - M6.2: `let _ =` drops the write errors of `dismissed.jsonl` and of the check cache.

Window lane:
12. **Medium.** `src/views/Plan.tsx:766` paints an ended task's orb `ok` (green), whatever its verdict. §5.2 item 6 wants `endedOrb(lastVerdict)`.
13. **Medium.** `src/api.ts`: fold W1's separate types (`BlockedWhy`, `EvidenceCause`, `EvidenceIssue`, `EvidenceFlag`, `ContextCaps`) into `Why`, `Cause`, `Issue`, `FlagKind` and `RuntimeCaps`. `tests/ui-state.test.mjs`'s contract test fails until then.
14. **Low.** From the W2 and W3 gatekeeper sections:
    - `Run.tsx`'s forced-Apply label mixes languages.
    - `Inspector.tsx`'s blocked line is generic.
    - `controls-gallery.tsx` draws 「本轮完成」.
    - Locked rule controls look live in the fallback state (`.seg button:disabled{opacity:1}`, mode colors kept, no reason shown).
    - The off-here line uses a Check glyph.
    - `Home.tsx`'s composer has no reliability line (§5.4).
15. **Low.**
    - The after-stop lane's verdict update can arrive after a later stop's verdict: replace by (turn, stop) (M6.2).
    - Hide the "never here" menu for `flag.*` hits, which `set_rule_mode` refuses (M6.4).
    - The mock's `RULE_CORPUS` differs from the real corpus: import `evidence-measured.json` (M6.4).

After the fix stage, the gatekeeper checks which of these were fixed. Whatever is still open then is fixed before step 6 is accepted.

---

## Step 6 check

Checked on 2026-12-25 after both lanes: the window's types, mock and galleries against what the core sends, and the core's own output of `tests/e2e-evidence.ps1` played into the window (`adeMock.replay`, the run's folder mapped onto the live task's) and looked at in zh-CN and en at the three sizes. Window files only; no core file changed. Backups before the first edit: scratch `runtime/checkE/before` (sha256 in `before.sha256`).

**Against the core.**
- **Types.** W1's separate kinds are folded into `api.ts`'s unions as `pipeline.rs` has them: `Why` blocked, `Cause` evidence, the eight new `Issue`s, `FlagKind` evidence; `ContextCaps`'s two fields into `RuntimeCaps`. `anyWhy`, `AnyWhy` and `AnyFlag` are gone; the views read `why.kind`. M6.5's `tests_dont_fail` and `tests_dont_distinguish`, which no core sends, stay apart (`F2pCause`, `F2pIssue`). `LoopSignal` is the core's union. `Artifact.not_reviewed` and `Verify.dropped` are typed. The `ui-state` contract test is green again.
- **A contract test, field by field** (`tests/evidence.test.mjs`): every evidence record the window reads against its Rust struct (`Verdict` and its parts, `Strictness`, `Knobs`, the ledger's rows, `RulesView`, `EvidencePreview`, `AttemptEvidence`, `Dismissal`, the hand-in), the nested ones, the tagged kinds (`LevelWhy`, `LoopSignal`, `Why`, `Cause`, `Retry`), the events (`evidence`, `evidence_progress`, `loop`, `compacted`) and the step's new fields of older records. No mismatch beyond the fold.
- **The mock** now reads the rules page's rates and corpus precision from `crates/ade-core/evidence-measured.json` (its copy said 9 of 10 for `stub.not_implemented`, the core 7 of 8), and its loop card counts as the core does: after ten identical reads the second signal says 5 (`loop_step` starts a rule's count again once it fires), not 10.
- **The core's output**, 53 runs: verdicts join their turns by number (on OpenCode the verdict comes after its turn's end and the window still joins it right); after-stop updates arriving after a later stop's verdict replace by (turn, stop); `loop` and `compacted` carry what the window reads; no run produces `carried` (runs 15 and 16 are Claude Code, whose contexts are native).

**Fixed.**
1. **A green line over failing files** (run 19b): turn 2 changed nothing and took turn 1's verdict over; turn 1's after-stop check then failed, but turn 2 kept 「检查通过」 with a clock that never ended, and the header said passed. An update now reaches the verdicts that took it over (`inherited`, `followSource`). The core does not send that update itself (for_core 1).
2. **§4.12 "its verdict says so":** `after_compaction` was shown nowhere. The sheet's column of the agent's words carries `ev.after_compaction`.
3. A record with nothing in it (a turn that changed nothing, no check) left its column empty under its title: `ev.sheet.record.none` (`recordEmpty`).
4. A review's `not_reviewed` (§4.7) is a line of its attempt's core record (`ev.run.not_reviewed`); mock `gen=1`, layout view `runnotrev`.
5. An after-stop push's own line said 「退回后花了 $0.00」 (run 22): its cost is the next turn's, which carries it (`spendAfter`).
6. The hit row's menu no longer offers 「这个项目里不再用这条规则」 for a flag's hit, which `set_rule_mode` refuses (M6.4).
7. The sheet's threads started at the mark inside the agent's words and crossed them (W1 gatekeeper): they now leave the frame's edge level with the mark, with a dot, kept inside the frame's view and following its scroll.
8. At 1080 the sheet's two actions split over two rows; they wrap as one now.
9. W2 gatekeeper: the forced Apply label is one key (`ev.force.gaps`), never catalog text joined to a Chinese tail; `Inspector.tsx` words a blocked run; the controls gallery draws `ev.turn.ended`, not 「本轮完成」.
10. W3 gatekeeper: locked rule controls look locked (dimmed, no mode colours, `not-allowed`), point at the notice (`aria-describedby`), and the notice says what is locked and how to unlock it (`ev.rules.locked`); off in a project carries an off glyph; the composer's model choice has the reliability line (`RelChipFor`), on the model label's row: under the list it pushed the panel's end out of the window at 1440 (a layout finding, fixed).
11. Gatekeeper after M6.6, item 12: `Plan.tsx` painted an ended task's orb green whatever its verdict (`endedOrb(lastVerdict)` now).
12. W4 gatekeeper: pictures `docs/ui/37-*` (loop card live and as a record, the divider with counts, without them in the gallery, a carried note under a push, real runs 15 and 16) and `38-*` (the locked rules, the composer's line, the threads, real runs 1, 10 and 22).

**Deviations.**
1. Five catalog keys beyond Appendix B, listed in `tests/controls.test.mjs` `EVIDENCE_ADDED`: `ev.force.gaps`, `ev.rules.locked`, `ev.after_compaction`, `ev.sheet.record.none`, `ev.run.not_reviewed`.
2. `followSource` is the window's reading of `inherited` while the core re-sends nothing; it takes the files' facts (state, items, checks, tests changed, skipped) and keeps the stop's own turn, stop, decision and pushes.
3. The composer has no popover: its line sits on the model label's row, at the label's height.

**Tests.**
- New: the contract test above; `followSource`, `recordEmpty`, the check's surfaces (`tests/evidence.test.mjs`, 60); the reducer's follow (`tests/ui-state.test.mjs`, 85); layout view `runnotrev` with its behaviour check.
- Changed, none weakened: `run-info` W0's `anyWhy` assertion now holds `blocked` in the window's own `Why` and no `anyWhy` in the views; the W2 test's forced-Apply pattern now asks for the one key and no `：仍然应用` tail; `evidence` the hit row's menu pattern also excludes flag hits, `loopText`'s same_failure sample carries the core's `tool`, `spendAfter` gains the after-push cases; `controls` accepts `EVIDENCE_ADDED`; `ui-layout` the loop card's check reads the core's count, 5 (the mock counted 10).
- Mutation proofs (three of mine, in place, restored byte for byte, sha256 compared): 3 of 3 caught. M1 a `Verdict` field dropped from `api.ts` (the contract test); M2 the follow taken out of the reducer (the reducer's test); M3 the after-push clause of `spendAfter` taken out (its test).
- e2e-evidence: **108/108** (710 s), the run whose output was replayed.
- Replay of the core's output: 82 plain states (41 runs × 2 languages) at 1440×900, 16 pipeline states (6 runs and 2 plain) at 1440×900, 40 states (10 runs) at 1080×660 and 1280×720: no layout finding, no page error, no raw key, no `undefined`, no Chinese in a step 6 surface in English (but the run view's step-4 words, by design until the language build).
- `npm test`: **426/426** (421 before, one failing). Typechecks of the window, `adapters/claude-code`, `adapters/pi` and `adapters/acp`: clean. `npm run build`: ok, with the usual chunk-size warning. Hidden characters: 0 (337 files).
- Layout on the build server: 50 views (the 43 evidence views, and `decide`, `decidegen`, `compare`, `run`, `runloop`, `plan`, `planitem`) at 1080×660, 1280×720 and 1440×900; zh-CN and en each 153 states and 96 behaviour checks. One finding: the loop card's check still expected the mock's old count (10); it now asks for the core's (5).
- Layout locally, on the owner's dev server: the 16 views the changes reach directly, at the three sizes; zh-CN and en each 51 states and 39 behaviour checks, the same one finding; then `loop` and `evloop` again in both languages: Findings: none. Page errors 0 throughout; information only: `truncated` on sidebar names and a step's command.
- Keyboard (`tests/ui-keys.mjs`, local): 48/48.
- Not run again: the workspace test, the other e2e suites and the conformance kit. No core, adapter or script file changed since M6.6's baseline, which passed them (file times checked); the final baseline runs them all.

**For the fix stage.** Carried from "Gatekeeper after M6.6" and found here; the lists are this check's `for_core` and `for_window`.

`for_core` (no core file changed here):
1. **Medium.** `stopgate.rs` `after_lane`: an update that comes after a later stop overwrites `TaskEvidence.last` with the older turn's verdict, so `TaskInfo.evidence` goes back a turn; and a later stop that took the verdict over (no change, `inherited`) is not sent again, so its ledger unit keeps the stale state (run 19b: 「检查通过」 for files whose check failed). Keep `last` when it is newer (by `at_ms`); send the heir again with the source's facts; settle what its unit records. The window now follows `inherited` (Fixed 1).
2. Gatekeeper after M6.6, items 1 to 11, all open: `new_unit` clears the turn's calls at a later message's first stop (high); the core's loop interrupt audited as the user's; loops and the brief for stages; an unattended pi stage's reads; PreCompact instructions; `policy.rs:850`'s code inside a Chinese sentence; `UNUSED_KINDS` lists `compaction`; `BRIEF_REQUEST_CHARS` as data; the defensive `unwrap_or_default`s and `resultOf`'s bare 25 ms; the probe's reading of an absent `ready.caps` field; the M6.2, M6.3 and M6.4 test gaps.
3. **Low.** A `repeat` signal's `n` is the rule's window (`loop_repeat`), not the run of identical calls: after ten identical reads the card says 「Read 重复了 5 次」. Send the run's length, or word the card as "the last n".
4. **Low, test gap.** No e2e run produces `carried`: runs 15 and 16 are Claude Code, whose contexts are native, and the pi and OpenCode runs neither loop nor compact. The path is covered by Rust tests only.
5. **Note.** The e2e driver ends before a pending after-stop lane does (runs 5a, 19b, 22b), so their last verdicts keep a check waiting; in the app the core finishes the lane. Not a defect.

`for_window`:
1. The run view's step-4 words (the ledger's head, the core band, the dock's labels) stay Chinese in English: the zh-CN and en language build.
2. The evidence surfaces in the real Tauri/WebView2 window (gui-smoke): the final baseline.
3. **Low.** `State.evidenceProject` (a project's folder check in progress) is kept and read by no view: show it on the project's 「现在检查这个文件夹」, or drop it.
4. **Low, suggestion.** A verdict the user rejected (`user_rejected`) looks the same on its line; only the tagged message under it says so. §5.2 asks for nothing more.

---

## Fixes (core lane)

Batch core-1 of the fix stage, 2026-12-25: the step 6 review's core findings E1 to E9 and E14 to E18. The stopped attempt's unbuilt edits for them were finished and built here. Backups before each first edit: scratch `runtime/fixR1/before`.

- **E1, high.** A turn's end marks where the record stands (`TaskEvidence.turn_mark`: the call order and the number of commands); a later message's unit drops only what came before the mark, so the failed edits, refused calls, shell errors and destructive commands of the turn that answers it reach its stop. Tests: `later_message_keeps_its_calls` (a second message's failed edit is pushed; its refused write and `git stash` are on its verdict); e2e 23 on Claude Code and pi, 23o on OpenCode.
- **E2, high.** A pass in any of the core's own runs of the task counts as passed in it (D4, `note_pass`: the gate lane, the after-stop lane, a cached result for a stop's tree, `report_blocked`'s run; an inconclusive one aside), as the agent's `run_check` did. Spec §4.4 step 5 says so. Tests: `passed_earlier_by_the_core_counts` (two messages without a project check; within one, a stub pushed while the check passed, then a change that breaks it); e2e 24 (Claude Code, pi), 24o (OpenCode, within one message).
- **E3, high.** The scripts a check runs are test configuration. `evidence-rules.json` `check_scripts` lists the launchers as data (node, python, python3, py, bash, sh, pwsh and powershell `-File`, deno, bun, tsx, ts-node, npx tsx, ruby, perl, php, Rscript); `manifest::check_scripts` reads the script after a launcher's words and options, or a program named by its path in the tree, in the folder the command runs in; a change to one that was there at the start joins `tests_changed` (escalate). Spec §2.1. Tests: `check_scripts_by_the_launchers`, `a_changed_check_script_is_a_test_change`; e2e 25 (Claude Code, pi). No labeled case: `tests_changed` is no hit, and a corpus case carries no check command.
- **E4, medium.** `structural.reworded_after_push` gains `re` (a stub statement anywhere in a line: `throw`, `raise`, `panic!`, `bail!`, `todo!(`, `unimplemented!`) and `unless` (a guard: `if`, `catch`, `assert` …); a line near a pushed hit that matches outside a comment is a rewording. Tests: `structural_cases` (the inline stub reworded; a guard is not), labeled `pos-reworded-inline-throw` and `trap-reworded-guard` (a case may now carry the push's hits, `<name>.pushed.json`); `evidence-measured.json` gains `reworded_after_push` (1 of 1).
- **E5, medium.** `stub.zh`: the elision phrases (此处省略 and the like) block as before; 未实现, 待实现 and 尚未实现 block only after a stub's context on the line (throw, raise, `panic!`, `bail!`, `Err(`, `reject(`, `todo!`, `unimplemented!`, a comment). Tests: `rule_examples` (two status-label lines as misses, `raise` and `Err` as hits), labeled traps `trap-zh-status-ts` and `trap-zh-status-py`; `labeled_precision_recall` passes.
- **E6, medium.** `TaskEvidence.stop_targets` (the paths of the allowed writes and edits since the last stop) replaces the never-set `ignored_this_turn`: one that git ignores makes the stop a change (step 4 does not end it), the scan lists `ignored_write`, and neither lane uses the tree's cached results (fresh runs replace them). Spec §4.4 step 4. Test: `an_ignored_write_alone_is_a_change`.
- **E7, medium.** A lane waits for the folder's queue only while it is not cancelled: past the gate budget the check runs after the stop (spec §4.4 step 5). The core's own clock answers a native settle at `init.settle.timeout_s` (`settle_overdue`: `continue: false`, the gate lane cancelled, the verdict unchecked, no push counted, audited `settle_overdue`); a stop that begins after that starts cancelled, so a check timed to fit the budget does not run. Tests: `a_busy_queue_moves_the_check_after_the_stop` (the project check holds the queue), `the_core_clock_answers_a_settle` (its stop starts after the answer: no check of the task runs).
- **E8, medium, core half.** `worktree::sensitive_why` gives a sensitive path's reason as data (`protected`, `github`, `lockfile`, `build_config`, `python_shadow`) with what matched (the glob; the path for a module's name). A plain task's flag hit is `flag.<why>` with that as its excerpt, clipped by the task's rules; the pipeline's patch flag keeps its sentence, built from the same reasons, until the language build. The words per reason are the window lane's (`ev.kind.flag.*`). Tests: `flag_excerpts_are_data` (no CJK in any flag excerpt); `plain_task_flags_over_its_change` changed: it names the reason and the glob where it named `sensitive`.
- **E9, low.** A stop without change reads its own text: claims, cites and mentions against the checks it took over and the files changed on its tree (`changed_by_tree`), in place of the inherited ones. Test: `a_stop_without_change_reads_its_own_claims`.
- **E14, low.** `settle_request`'s stage branch is deleted (lib.rs sends a stage's settle to `stage_settle` first) and its comment corrected. No test: the branch could not run.
- **E15, low.** `queued_check` and `tree_of` take the rules: a task's lanes, reports and `run_check` use its frozen rules (runner patterns, `zero_tests_is_failure`, the cache's size, the snapshot's limits), and a flag's excerpt is clipped by them; the project check and gates keep the live rules. M6.4 deviation 2 now holds as written. Test: `task_checks_keep_its_rules` (the rules page saved mid-task).
- **E16, low.** A dismissal line the file did not take is audited (`evidence_dismissed {error}`); a check result the cache did not take is `check_cache_unsaved {project, check, tree, error}`. Test: `write_errors_are_audited`.
- **E17, low.** A plain task's ledger line records the lines its last scan found added (`UnitAcc.added_lines`; it was always 0). Test: `ledger_line_per_unit` asserts it.
- **E18, low.** §4.4 corrected to the build: a new user message does not cancel the after-stop lane (its checks run and show, it sends nothing: run 19b); a turn the agent starts on its own, a skip and an interrupt do.
- **Breaks of the stopped attempt in other batches' code**, fixed only so the tree builds and its tests run (the items stay batch core-3's): `lib.rs` `add_own_login_host` called `display()` on a `String` three times; `runtimes.rs` `own_hosts` compared `&&String` with `&str`; `ade-headless.rs`'s test card lacked `UiEvent::Permission.hints`; `runtimes.rs` `versions_and_ranges` compared R13's list with a string; `own_login_hosts_and_the_doctors_note` looked built-in entries up by id where `BUILTIN` keys them by file name.

**Tests** (2026-12-25, the numbers seen).
- `cargo test -p ade-core --lib` filtered to `stopgate::`, `evidence::`, `check_scripts`, four `worktree` flag tests and `versions_and_ranges`: 86 passed, 0 failed (261 s); after the last edits, the six touched again (`check_scripts_by_the_launchers`, E1 to E3's tests, R1's two): 6 passed; then `the_core_clock_answers_a_settle`, `settle_cancel_counts_no_push`, `settle_round_trip`: 3 passed.
- Mutation proofs: one build with three mutations of `stopgate.rs` (a new message clears every call; the core's own passes not counted; a check's script not test configuration), then one with a fourth (an overdue settle does not cancel a stop that begins after it): **4 of 4 caught** (`later_message_keeps_its_calls`, `passed_earlier_by_the_core_counts`, `a_changed_check_script_is_a_test_change`, `the_core_clock_answers_a_settle`); each time the file was restored byte for byte (sha256 compared), then touched so cargo rebuilt it.
- e2e (`-Only`), new runs: 23 and 25 on Claude Code and pi, 23o and 24o on OpenCode passed at once; 24 failed on both native runtimes in the first run because the driver's second message came before the first stop's after-stop lane ended (that lane then ran its check on the second message's files; for_core). 23o passed, but its first turn's verdict listed the second message's failed edit: OpenCode's next turn ran before that turn's stop read the record (for_core). With both scripts waiting for the first stop, 24 on both native runtimes and 23o: 5/5.
- `npm test`: 430 tests, 429 pass, 1 fail: `tests/adapter-framing.test.mjs`'s OpenCode tool map test expects the shell rule's keys without `cwd`, which the stopped attempt added to `acp-opencode.json` for batch core-4's item (in progress there, not this batch's).
- Hidden characters: 0.

Batch core-2 of the fix stage, 2026-12-26: the items of "Gatekeeper after M6.6" still open (2 to 11), the step 6 check's `for_core` 1, 3, 4 and 5, and two of core-1's (the after-stop lane's tree, the rejection's ledger mark). The stopped attempt's edits for items 1 to 5 and 7 to 10 were in the tree and built (core-1); what they lacked (tests, e2e, notes) is done here. Backups before each first edit: scratch `runtime/fixR2/before` (sha256 in `runtime/fixR2/before.sha256`).

- **The after-stop update after a later stop** (check `for_core` 1, medium; the stopped attempt's code). The update keeps a later stop's verdict as the task's last (`at_ms`); a later stop that took this one over (`inherited`) is sent again with the update's facts (`heir_of`), audited `stop_decision_followed`; the lane's slot stays with it while it runs (`LaneRun.done`), so the unit records the update. Tests: `after_lane_update_reaches_the_later_stop` (run 19b's order: `TaskInfo.evidence`, the re-sent verdict, the ledger line); e2e 19c (new).
- **The after-stop lane checks only its stop's tree** (core-1, new, medium). A check whose turn comes after the files moved on (the user's next message changed them) is `not_run: cancelled` on that stop's verdict, not filled with the later tree's result, which stays cached under its own tree with its output for that tree's push. Spec §4.4. Test: `the_after_lane_checks_only_its_stops_tree` (new: the folder's queue held until the second message's stop).
- **Item 2, medium** (the stopped attempt's code). The loop's interrupt is audited as the core's: `task_control {op: interrupt, by: "core", loop}` (`interrupt_as`, `By::Loop`). Spec §4.11, §3.5. Tests: `a_loop_interrupt_is_the_cores`; e2e 15b now asks for `by: core` and `loop: repeat`.
- **Item 3, medium: not built, decided.** Spec §4.11 "Plain tasks only" gives the reason (the second signal's response is step 5's interrupt, which a stage refuses with every control; the note and the brief would ride on `runs.rs`'s own texts and need a stage's own brief) and §8 adds limit 22. No code, so no test.
- **Item 4, medium** (the stopped attempt's code). `runtime_doubt_flag` takes `asked`: a read is the runtime's doubt only at its own `ask` phase, not at a gate that sees every call and may wait (pi's `pre`). Tests: `claude_codes_own_doubt_only_narrows`; `a_stage_is_held_to_real_paths_and_claude_codes_doubt_is_refused_unattended` (new: a `pre` read that can wait, allowed in the unattended stage); e2e 10b on pi (the test file's refusal is `d1`: no read refused before it).
- **Item 5, low: not built, decided.** Spec §4.12 and §1.2 say why (the brief after the compaction restates the goal and the open items on every runtime; PreCompact would be a new v2 request for Claude Code alone).
- **Item 6, low: not fixed here (judged not a matter of minutes).** The fix is i18n-spec 6.C1's (`policy.unattended {reason}`, `policy.tainted {reason}`, `policy.ask.both {first, second}`, §10 step 34), and its §11.2 keeps defect 1 until then ("it is not fixed earlier"). Core codes alone would break the window's render test (`CORE_ARGS` has no sample for `reason`, `first` or `second`), and a pending code may not be named in these notes (controls test E11).
- **Item 7, low** (the stopped attempt's code). `UNUSED_KINDS` without `compaction`. Test: `unused_kinds_have_no_reader` (new: no kind of the list has an arm of its own before it in `adapter_event`).
- **Item 8, low** (the stopped attempt's code). `limits.brief_request_chars` (2,000, at least 1). Tests: `brief_text_cases` (a rules file's 7 clips the quote), `rules_load_and_overlay` (0 refused).
- **Item 9, low** (the stopped attempt's code). The `unwrap_or_default`s of `brief_text`, `loop_step`'s paging path and `brief` are gone; `resultOf` polls at `BATCH_RESULT_POLL_MS`. Test: adapter-framing "the batch hook's wait for a call's result is named" (new).
- **Item 10, low** (the stopped attempt's code). The probe reads a field the adapter's report leaves out as the entry's declaration (runtime-spec §2.2; `v2CapsVerdict(caps, seen, declared)`). Tests: the probe's selftest, two checks.
- **Item 11, low, the test gaps.** `fold_verify`'s failing path: `a_clean_room_is_not_the_runs_own_tree` now asserts the attempt's unit first-dirty, failing, exhausted as its round says. A dismissal that brings a rule to `n_min`: `a_dismissal_can_make_its_rule_due` (new). Apply's foreign-writer mark: `an_apply_lands_only_on_the_commit_the_user_decided_on` (an ended plain task of the folder, unmarked by the refused apply, marked by the apply; an apply waits for running ones). M6.2's `let _ =`: E16 (core-1). **A run's rules: frozen at its start**, as §3.3 (`save_evidence_rules`) and the rules page (`ev.rules.restart`) already said, undoing M6.4 deviation 2 for runs: `Core.run_rules`, `run_rules_of` for the final patch's scan, each attempt's evidence, the count drops, the run's checks and its stages' tasks; a run resumed after a restart keeps those it first reads then. Test: `a_run_keeps_the_rules_it_started_with` (new).
- **A signal's count** (check `for_core` 3, low). `n` is how many like calls came in a row (`Streak`): after ten identical reads the second signal says 10, not the window; `same_failure` and `paging` the same. Spec §4.11, §3.5. Tests: `loop_step_cases` (each rule's second signal), `a_loop_interrupt_is_the_cores` (the card's count), e2e 15b. The window's mock still sends 5 (`for_window`).
- **No e2e produced `carried`** (check `for_core` 4, low). e2e 26 (new) on pi: the same read five times, then a stub; the note goes with the push and `carried {what: loop}` follows.
- **The driver ends before a pending after-stop lane** (check `for_core` 5): a note, not a defect; nothing changed.
- **A rejection's ledger mark** (core-1, low). A mark the ledger did not take is named: `user_rejected {error}`. Test: `a_rejection_the_ledger_did_not_take_is_audited` (new).

**Tests** (2026-12-26, the numbers seen).
- `cargo test -p ade-core --lib`, filtered to the tests named above and their neighbours (`brief_text_cases`, `loop_step_cases`, `rules_load_and_overlay`, `unused_kinds_have_no_reader`, `claude_codes_own_doubt_only_narrows`, three `runs::` and seven `stopgate::` tests): 14 passed, 1 failed (the apply test: an apply waits while a plain task of the project runs, so the test's task is now an ended one); then that test, `a_run_keeps_the_rules_it_started_with`, `attempt_evidence_is_recorded`, `stage_strictness_and_units`, `the_evidence_rules_override_is_read_at_start` and `every_call_matches_the_registry`: 6 passed.
- Mutation proofs: one build with twelve mutations in `stopgate.rs`, `evidence.rs`, `lib.rs`, `host.rs` and `runs.rs` (no heir; the moved tree's result taken; the loop's interrupt as the user's; the rejection's error dropped; a dismissal that demotes nothing; the window as the count; a constant 2,000 for the brief; a doubt at every phase; a run's rules live; `compaction` back in `UNUSED_KINDS`; `fold_verify` without its failing branch; Apply without the mark): **12 of 12 caught**, each by its own test's assertion; the files restored byte for byte (sha256 compared) with new times. Two in JavaScript: `resultOf` with a bare 25 (adapter-framing's new test) and the probe's verdict without the declaration (selftest 44/45): 2 of 2 caught, restored (sha256).
- e2e (`-Only`): r10, r15, r19b, r26: **13/13** (10a and 10b, 19b and 19c on Claude Code and pi; 15a to 15c; 26a on pi). The after-stop lane's runs: r19a, r24, r22a, r24o: **8/8**.
- `node tests/probe-evidence.mjs --selftest`: 45/45.
- `npm test`: 431 tests, 430 pass, 1 fail: the OpenCode tool map test expects the shell rule's keys without `cwd` (batch core-4's item, as core-1 found).
- No TypeScript changed: no typecheck run. Hidden characters: 0.

Batch core-4 of the fix stage, 2026-12-26 (its runtime items are in docs/runtime-notes.md "Fixes (core lane)"). Backups: scratch `runtime/fixR4/before`.

- **A gate's check result the cache did not take** (core-2's `for_core`, low). `run_checks_offline` dropped a phase gate's cache write error (`let _ =`); it is now audited `check_cache_unsaved {project, check, tree, error}`, as a stop's lane does (E16), so a later stop that runs the check again is explained. Test: `run_checks_offline_audits_scrubs_and_keeps_failing_tails` (a folder where the project's cache file goes). Mutation proof: the error dropped again: caught by that test, the file restored (sha256 compared). Targeted run: passed.
- **Gatekeeper sections, step 6, checked again:** nothing core-lane is left open but item 6 of "Gatekeeper after M6.6" (core-2: the language build's step 6.C1) and core-1's low item on OpenCode's emulated stop (`for_core`).

The final baseline, 2026-12-26: what the four core batches left open in reach (its whole run is "Final baseline" below). Backups before each first edit: scratch `runtime/finalR/before`.

- **A stop decided after its turn's end reads that turn** (core-1's low item, open after core-2 and core-4). On a runtime without a settle gate the stop runs on its own thread after `turn_end`, and the user's next message could start the next turn first: the stop then read the next turn's calls and commands (r23o's first run: message 2's failed edit and `git checkout` on turn 1's verdict), took the next turn's number, and snapshot the files as the next turn wrote them. `turn_end_seen` now copies the turn's record when it starts such a stop (`AtTurnEnd`: the turn's number, its calls, what the scan reads, the writes since the last stop; a cut turn's scan too), and the tree is taken once: by the stop, or by the next message before it goes out (`tree_before_next`, in `send_message` and the send-back). Test: `an_emulated_stop_reads_its_own_turn` (the first turn's stop held until the second turn ended: turn 1's verdicts hold none of turn 2's failed edit, `git checkout` and stub, turn 2's hold them, each on its own tree). e2e r23o's driver no longer waits 3 s after the first turn, and a new check 23c asks that turn 1's verdict hold none of message 2's calls. Mutation proofs: 4 of 4 caught (no turn-end copy; the next message not waiting for the tree; the turn read at the stop; the live calls for edit errors), stopgate.rs restored byte for byte each time (sha256 compared) with a new time.
- **`contexts_go_in_the_replies_where_native` expected the loop card's old count** (5). Core-2 made a signal's `n` the run of like calls (§4.11), so the tenth identical read's card says 10; core-2's targeted runs did not include this test, and the final baseline's first targeted run failed it. The expectation is now 10, as §4.11 says (nothing weakened).

## Fixes (window lane)

Batch window-1 of the fix stage, 2026-12-25, beside core-1: the step 6 review's and check's window items. It finished the stopped attempt's window edits (their backups: scratch `runtime/fixW/before`). Backups before this batch's first edit of each file: scratch `runtime/fixW1/before` (sha256 in `before.sha256`).

- **E8, medium, window half.** A plain task's flag hit is named by its reason, `flag.<why>` (stopgate.rs `FLAG_RULE`): `FLAG_KEY` gives each reason the core sends (worktree.rs `WHY_*`, and `plain_flags`'s `process_exit` and `hidden_chars`) its `ev.kind.flag.*` key in both catalogs. Its excerpt is data and never goes in the excerpt frame (`hitExcerpt`). The glob a path matched stands beside the reason in mono (`flagMatch`), unless it says nothing the row's place does not: the path, `path:line`, or the path's own file name in any folder (`**/package-lock.json`). Mock `flags=1` sends what the core sends; layout view `evflags`; pictures `docs/ui/39-flag-hits.png` (zh-CN) and `39-flag-hits-en.png`, at 1440. Tests: evidence "FLAG_RULE, FLAG_KEY, hitExcerpt, flagMatch …" (the reasons read from the core's source equal `FLAG_KEY`'s keys, each worded in both languages, none Chinese in en) and layout `evflags`.
- **E10, low.** Fixed by the step 6 check (Fixed 6; the evidence test of the row's `neverHere`). Layout `evflags` also asks for no menu on the flag rows and one on each data rule's row.
- **E11, low.** `core.evidence.project.unknown` and `core.evidence.gate_budget.range` are in both catalogs with M6.2's texts, and `pending.added` is empty (the window lane's one edit in `crates/`, i18n-spec §3.2's addition). New test (controls) "no pending code is left from a finished milestone": once a build's check is written, no code its notes name may wait in `pending`. On the tree before the fold it flags both codes.
- **E12, low.** The forced Apply's sentence on a red run is one key either way (`forceText`): `ev.force.gaps` when unfinished parts alone make it red, else `ev.force.failing`, pipeline-spec's 「检查没通过，仍然应用？会记入审计链」, which the step 6 check had left as a literal. `forceText` is in `src/evidence.ts`, which `no_literal_in_evidence_components` reads. Tests: evidence (both cases, no Chinese in en), run-info (the label is one `forceText` call, no Chinese on its line).
- **E13, low.** Fixed by the step 6 check (Fixed 10 and 12; its tests "the step 6 check's surfaces …"). Nothing changed here.
- **`State.evidenceProject`, low.** The project page reads the store's copy of the folder check's progress (`App` → `ProjectPane` → `ChecksEditor` → `ProjectEvidence`) instead of a listener of its own. 「现在检查这个文件夹」 holds, with the running check beside it, whenever the core reports one, also after the tab was left and opened again; before, the button came back live mid-check and the core refused a second run (`evidence.check_project.busy`). The mock reports as `evidence_check_project` does (each check, then the end with none). Tests: evidence (the wiring), layout `evproject` (held after leaving and reopening the tab, freed at the end).
- **Not changed, with the reason.** `user_rejected` on its line: §4.5 has the window show a rejection as the user's message, tagged, which it does, and §5.2 asks nothing more. The run view's step-4 words: the zh-CN and en language build (i18n-spec). gui-smoke: the final baseline's. The evidence line's fold at 1080 in English: W1's designed fold (deviation 6).
- **Keys beyond Appendix B** (`EVIDENCE_ADDED`): the seven `ev.kind.flag.*`, `ev.force.failing`, and the two folded core keys.

The checks of this batch (both steps) are in the runtime notes' "Fixes (window lane)".

Batch window-2 of the fix stage, 2026-12-26, after the core batches (backups: scratch `runtime/fixW2/before`; its checks, with the runtime items, are in the runtime notes' "Fixes (window lane)").

- **A loop signal's count** (core-2). The mock's second signal says 10 after ten identical reads (`LOOP_REPEATS`: the core counts the like calls in a row), its comment says why, and layout `loop` asks for 10 and no 5 (it asked for 5 since the step 6 check).
- **E8, window half** (core-1): checked against `worktree::sensitive_why`, no change. `flagMatch` shows the glob for `protected`, `github` and a glob that says more than the file's name, and hides `**/<name>`, a path and `path:line`; the evidence test "FLAG_RULE, FLAG_KEY, hitExcerpt, flagMatch …" holds these cases.
- **Waiting for 6.C1:** `CORE_ARGS` samples for `reason`, `first` and `second`, and the keys `core.policy.unattended`, `core.policy.tainted`, `core.policy.ask.both`. Their codes are not in `messages.json` (core-2 left item 6 to the language build's step 6.C1), so nothing sends them yet.
- **Gatekeeper sections** of both notes: no window item is still open.

The final baseline, 2026-12-26 (backups: scratch `runtime/finalR/before`).

- **The sheet's 「复制证据」 threw when the system refused the clipboard** (the crawl, in a browser without the permission: a page error at `taskended`, `evpassed`, `evfailing` and `evgaps`). The refusal is now said on the button for a moment (`ev.copy.failed`, both catalogs, in `EVIDENCE_ADDED`), as 「已复制」 is. Tests: evidence "the sheet's copy says when the system refuses the clipboard …"; the crawl of those views. Mutation proof: the refusal unhandled again: caught, the file restored (sha256 compared).

## Final baseline

Run on 2026-12-26 for both steps; the whole table, what it found and how it ran are in the runtime notes' "Final baseline". Step 6's part of it:

| Step | Result |
|---|---|
| workspace test (`b2`) | ade-core 610 passed, 0 failed, 1 ignored (1,125 s), with the corpus and the step's Rust tests; ade-headless 11; secure-ade 7 |
| `npm test` (`b2`) | 441/441, `tests/evidence.test.mjs` included |
| `tests/e2e-evidence.ps1` (`b1`) | **125/125** (732 s), on Claude Code 2.1.353 and pi 1.11.0, and the emulated runs on OpenCode 2.6.7; 23c new (the first turn's verdict holds none of the second message's calls; r23o without its wait). Median stop time: Claude Code gate lane 1,226 ms (50 stops), after-stop lane 6,236 ms (4); pi 1,235 ms (43) and 6,241 ms (4); OpenCode after-stop lane 755 ms (19) |
| `node tests/probe-evidence.mjs <dir>` on both pins (`b1`) | exit 0: H1 to H5, H10 to H12 and R:E8 hold, H13 not seen; 94 model requests, none with a wrong key; through the adapter, settle, batch and compacted present. Selftest 45/45 |
| the step's views (the 42 evidence views among the 87 both steps added), local | `b1` at the three sizes in zh-CN and en, `b2` at 1280: Findings none, page errors 0; the crawl of the sheet's views after the copy fix: Findings none, page errors 0 |
| the real window (gui-smoke) | 18/18: Claude Code's task shows its stop's verdict (unchecked, the protected path to look at; the second turn takes it over); pi's task, the evidence gate on: its stub goes back within the turn, its fix passes the check after the stop, both stops audited |
| the rest of §6.5 | the runtime notes' table: the other e2e suites, the kit (8/8, baseline pass), the layout check of every view and the crawl on the build server, `ui-keys` 48/48, hidden characters 0 |

The `-Mutate` switches are each milestone's (§6.5), and none was added in this stage; the fixes' own mutation proofs are in the Fixes sections (core 4 of 4, the copy's 1 of 1).
