# Runtime step: build notes

The build record of the runtime step (`docs/runtime-spec.md`). One section per milestone, as §12.1 asks: what was built, the deviations, the test counts and the answers to the open facts of §0.5. The spec stays the plan; where a milestone found the runtimes behave otherwise than the spec assumed, the section says so under "What later milestones need to know" and leaves the spec as it is.

---

## MR.0 Probes and pins

Built on 2026-12-24 on the dev machine. Files: `tests/probe-runtimes.mjs` (new) and this file (new); nothing else in the tree changed. Nothing was installed: the owner installed pi and OpenCode before the milestone (Q6), and Claude Code 2.1.353 is the binary already in the agent host's SDK install.

### What was built

**`tests/probe-runtimes.mjs`** drives each runtime against a local fake model with a random test key and writes what it saw to `<out>/report.json` and the tools each runtime sends the model to `<out>/tools-<runtime>.json`.

```
node tests/probe-runtimes.mjs --out <empty scratch folder>
     --claude <claude.exe> [--sdk <node_modules that holds the Agent SDK>]
     --pi <the pi package folder> --pi-launcher <pi.cmd>
     --opencode <opencode.exe>
     [--only cc,pi,oc,console,winget | <part>.<scenario>,...]
node tests/probe-runtimes.mjs --selftest
```

- **Peers.** A fake Anthropic Messages server (JSON and SSE; scripted turns named by a `PROBE_TURN:<name>` marker in the user text, one step per tool result; it records every request's model, thinking and effort fields, headers, tools with their full input schemas, and the probe's markers) and a recording proxy that behaves like the core's (`gateway.rs` `connect`: 407 with a Basic challenge without credentials, then refusal) and lets nothing through. Every runtime gets `HTTPS_PROXY` with `ade:<random>@` userinfo, so any request a runtime makes elsewhere is recorded, not sent. Both listen on 127.0.0.1 only.
- **Claude Code** runs through the Agent SDK exactly as the host runs it today (`agent-host/main.ts` `run`: the gate hook, `canUseTool`, the in-process MCP server, the controls), with MR.1's options `settingsDelivery: 'initialize'` and `persistSession: false`.
- **pi** runs as §5.2's adapter will run it: `node <pi>/dist/bundle/rpc-entry.js -ne -e <bridge> -na -nc -ns -np --no-mcp --no-session --agent-dir <scratch> --offline --models ade/* --provider ade --model <id> --thinking <level> -t <tools> --append-system-prompt <file>`. The probe writes the bridge extension (the function `piBridge`, written to `<out>/pi/bridge.ts`): it registers the gateway provider `ade` (`anthropic-messages`), registers the app tool `ade_memory_search`, gates every `tool_call` through the dialog `ade/gate@2`, settles through `ade/settle@2`, and reads and deletes its settings file named by `ADE_PI_BRIDGE`, as §5.2 designs it. The probe answers the dialogs over RPC.
- **OpenCode** runs as `opencode.exe acp` with a small ACP v1 client of the probe's own (JSON-RPC over stdio; no new dependency): `initialize`, `session/new` with a stdio MCP server, `session/prompt`; it answers `session/request_permission` as each scenario says, serves `fs/*` inside the work tree, and records every `session/update`. The MCP server is the probe itself started with `--mcp-stub` (the tools `memory_search` and `slow_check`). Every run gets its own `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME` and `XDG_STATE_HOME` under `--out`, and `OPENCODE_DISABLE_AUTOUPDATE`, `OPENCODE_DISABLE_MODELS_FETCH`, `OPENCODE_DISABLE_CLAUDE_CODE` and `OPENCODE_DISABLE_FILEWATCHER`; after each run the probe stops any OpenCode process it left (none was left by `acp`).
- **The install console** (E14) is opened the way §11.3 opens it: `Start-Process` (ShellExecuteEx: a console of its own, no standard handles handed over), minimized, with an environment without `TERM`.
- **Limits and data** are exported constants at the top of the file (`LIMITS`, `PASS_ENV`, `PI_MODELS`, `PI_TOOLS`, `MCP_TOOLS`, `HOLD_REFUSAL`, `OPENCODE_ENV`, …). The runtimes' paths are arguments, never compiled in. Every scenario's verdict is computed by the probe from what it observed, with the evidence beside it in the report.
- **Self-test** (`--selftest`, no runtime needed): the LF framing and the U+2028/U+2029 escapes, the turn finder, the tool records, the renderer that turns a step into a call of the runtime's own tool, the fake model (key check, SSE, count_tokens, a failing script), the proxy (407 then 403), the MCP stub over JSON-RPC, and that the bridge loads as a module of its own: **37/37**.

### The pins

Every runtime the probe ran, its version and where it lives (§11.7). sha256 of the program file.

| Runtime | Version | Where | sha256 (size) | How it got there |
|---|---|---|---|---|
| Claude Code | 2.1.353 (`claude --version`: `2.1.353 (Claude Code)`) | `agent-host\node_modules\@anthropic-ai\claude-agent-sdk-win32-x64\claude.exe` | `133e0a0bcd1da2ce0184474e050d8976e76b8697e499b46b537adb4af905c9db` (326,468,768 bytes; the SDK's `manifest.json` lists the same sum for `win32-x64`) | the SDK 0.3.353's optional package (F10). MR.1 moves it to `tests\runtimes\claude-code\2.1.353\claude.exe` (§11.7) |
| pi | 1.11.0 (`@earendil-works/pi-coding-agent`) | `C:\Users\Administrator\Documents\ccccc\test-runtimes\pi` (npm prefix); entry `node_modules\@earendil-works\pi-coding-agent\dist\bundle\rpc-entry.js`; launcher `node_modules\.bin\pi.cmd` | the package, not one file; `pi --version` through the launcher and through `cli.js`: `1.11.0` | installed by the owner with npm on 2026-12-24 (121 packages) |
| OpenCode | 2.6.7 (`@opencode/cli`; `opencode --version`: `opencode v2.6.7`) | `C:\Users\Administrator\Documents\ccccc\test-runtimes\opencode\node_modules\@opencode\cli\bin\opencode.exe` | `0cdf1fac4df2697fee155a193063796b4c5fa95ab52afa68599c948c88f3482e` (273,401,224 bytes) | installed by the owner with npm on 2026-12-24. npm 11.21.3 did not run the package's install script ("1 package has install scripts not yet covered by allowScripts"); `bin\opencode.exe` is nevertheless the real program, a hard link to `@opencode\cli-windows-x64\bin\opencode.exe` |

Not installed, by the owner's answer to Q6: an official Claude Code install, Claude Code at npm's `stable` tag, Gemini CLI, Codex and codex-acp. pi's own Node (`%LOCALAPPDATA%\pi-node\current\node.exe`) is not on the machine either, since pi was installed with npm. The probe ran every Node program on the Node on PATH, `C:\Program Files\nodejs\node.exe` v26.15.0, which is also the app's Node in development (§11.6).

### Answers to the open facts

| # | Answer | Verdict |
|---|---|---|
| E1 | **Holds.** An SDK install without its optional package (a copy of `agent-host\node_modules` without `@anthropic-ai\claude-agent-sdk-win32-x64`, the one optional package installed, which is what `npm ci --omit=optional` leaves) given the exe by `pathToClaudeCodeExecutable` ran the same scenario as the SDK with its own binary, with the same record: the PreToolUse hook saw `Read`, `Write`, `mcp__ade__ping` and `Bash`; `canUseTool` was asked for `Write` and `mcp__ade__ping`; the in-process MCP tool's handler ran once; the write landed; a background `Bash` started a `local_bash` task that `stopTask` stopped (`task_updated: killed`, then `task_notification: stopped`); `initializationResult`, `supportedModels`, `accountInfo`, `getContextUsage({detail: 'summary'})`, `getSettings`, `applyFlagSettings({effortLevel: 'medium', ultracode: false})`, `setModel` and `interrupt` all answered; the interrupted turn ended `error_during_execution` with `terminal_reason: aborted_streaming`, the receipt was `{still_queued: []}`; the next request carried the new model and `output_config.effort: medium`. Both runs made 8 model requests and no other connection, and printed nothing on stderr (no deprecation warning with `settingsDelivery: 'initialize'`). The negative control: the same copy without the path fails at once with "Native CLI binary for win32-x64 not found. Reinstall @anthropic-ai/claude-agent-sdk without --omit=optional, or set options.pathToClaudeCodeExecutable." | holds; MR.1 may ship |
| E2 | **Holds.** `query()` with a prompt stream that yields nothing: `initializationResult()` answered in 125 ms (125 to 183 ms over the probe's runs) with 5 models (`default`, `opus`, `fable`, `sonnet`, `haiku`: Claude Code's aliases, not the provider's ids) and `accountInfo()` with `{apiKeySource: "ANTHROPIC_API_KEY", apiProvider, tokenSource: "none"}`; in the 5 s after, no model request and no other connection; the SDK yielded no message (no `system/init` without a prompt); when the stream ended the session ended by itself in 9 ms. | holds |
| E3 | Answered by the spec (W31). | — |
| E4 | **Holds.** A `tool_call` handler that awaits `ctx.ui.input` holds the call until the client answers: a `write` held 3 s had not run; allowed, it ran. A cancelled dialog (`cancelled: true`, so `undefined`) blocks it, and the model gets the handler's reason as an error result. A denial's reason reaches the model as the error result. A throwing handler blocks it too, and pi passes the exception's text to the model as the error result. An abort while a dialog waits: pi sends the client nothing about the dialog (after the abort only the turn's own records and `agent_settled {aborted: true}`), the call does not run, no model request follows, and a late answer to the dead dialog is ignored (pi stays healthy). The app tool (`ade_memory_search`) went gate, then `ade/app@2`, and its reply reached the model. This matches the published code: `createDialogPromise` resolves an aborted dialog to its default and sends nothing. | holds; the dialog channel stays (no pipe, §0.4 item 3) |
| E5 | **Partly.** `rpc-entry.js` started under the Node on PATH (v26.15.0, at least 22.19) in all 8 pi runs, and that Node is the app's Node in development. pi's own Node is not on this machine (pi came from npm), so its runner was not tried. `pi.cmd` runs `node` from PATH when no `node.exe` sits beside it (its first lines), and printed `1.11.0`. | not verified for pi's own Node |
| E6 | **Recorded.** pi's `anthropic-messages` client puts on the wire, per model kind and level (table below). Every one of the 21 requests went to the registered provider `ade` with the task key, `get_available_models` listed only `ade/*`, and nothing tried any other host (the proxy saw nothing): `--models ade/*` with `-ne` and `--offline` keeps every request on the registered provider. | recorded |
| E7 | **Answered.** pi's `read` takes all five forms: `C:\…\a.txt`, `C:/…/a.txt`, `/c/…/a.txt`, `sub\b.txt` and `sub/b.txt`; `write` takes both absolute forms. Every `bash` call starts in the session folder (the `cwd` pi was started in): `pwd`, then `cd sub && pwd`, then `pwd` again gives the session folder, `…/sub`, the session folder (the folder does not carry over). `powershell` starts there too. The gate's `ctx.cwd` was the session folder for every call. | `cwd` is the session folder (the default holds) |
| E8 | **The settle message reaches the next request**, as a user text block; pi asks `agent_before_settle` again after the continued run (two dialogs, two model requests, then `agent_settled`). The event carries `outcome: "completed"`, and **`ctx.signal` is undefined** in `agent_before_settle`. A throwing `agent_before_settle` handler: pi emits `extension_error` with the exception's text, makes no further request and settles (`agent_settled {aborted: false}`): it fails open. | answered |
| E9 | **pi and OpenCode honour `HTTPS_PROXY` with userinfo:** both sent the URL's credentials (`Proxy-Authorization: Basic`) with their first CONNECT, without waiting for the 407 challenge, and the credentials were the URL's. OpenCode's Code Mode `fetch` and its `webfetch` tool went through the proxy the same way. Gemini CLI and Codex are not installed: not verified. | pi, OpenCode: yes |
| E10 | **Recorded; gateway mode works.** Details below. | OpenCode can run in gateway mode; its coverage is `ask` with the ask rule |
| E11, E12 | Skipped: Gemini CLI and Codex are not installed, and MR.11 is not built. | not run |
| E13 | **Not verified on this machine** (no WinGet here, and nothing may be installed). From the sources: WinGet's manifest of `Anthropic.ClaudeCode` (version 2.1.109, the newest of the folders GitHub's page of `microsoft/winget-pkgs` listed, a list it says may be incomplete) is a `portable` installer providing the command `claude`. WinGet puts a portable package in `%LOCALAPPDATA%\Microsoft\WinGet\Packages\<package folder>\` for the user scope (`%ProgramFiles%\WinGet\Packages\` machine-wide), creates a symlink named after the command in `%LOCALAPPDATA%\Microsoft\WinGet\Links\` (`%ProgramFiles%\WinGet\Links\`) and appends that folder to PATH (WinGet's settings page; the portable-apps spec #182). So `{"on_path": "claude"}` finds `Links\claude.exe`, a symlink to the program. | the default (found through PATH) holds, by the documents |
| E14 | **Holds.** In the new console: `[Console]::IsInputRedirected` and `IsOutputRedirected` false and `TERM` empty (what pi's installer tests, W28), `[Environment]::UserInteractive` true, host `ConsoleHost`; `[Console]::ReadKey($true)` and `Read-Host` read keys typed into the console (written into its input buffer by the check itself); a Node program started in that console (by PowerShell, and by `cmd.exe /d /s /c` in a second console) has TTYs on stdin, stdout and stderr, which is what `pi auth login` requires (`process.stdin.isTTY && process.stdout.isTTY`). Claude Code's installer (`bootstrap.ps1`) reads no input at all. | holds |
| E15 | **Not retried.** The gateway's 400 (`invalid_request_error`, the hold's text) made one request; the turn ended with the assistant message's `stopReason: "error"` and `errorMessage: "400 {…}"`, then `agent_end` and `agent_settled {aborted: false}`. | the default holds |
| E16 | **Partly.** Managed settings given by the parent (the SDK's `managedSettings` option; no file of the machine was written) with `allowedProviders: ["anthropic"]` refuse the gateway session at startup, before any model request. With `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1` the SDK first yields a `result` (`error_during_execution`, `startup_failure_reason: "provider_not_allowed"`, `errors: [<Claude Code's words>]`), then the iterator throws "Claude Code returned an error result: <words>"; without the variable it only throws "Claude Code process exited with code 1. stderr: <words>". In probe mode `initializationResult()` and `accountInfo()` reject with "Claude Code returned an error result: <words>". The words: "Your organization's managed settings allow Claude Code to use: Anthropic API. This session sends requests to 127.0.0.1:… over plain http because ANTHROPIC_BASE_URL is set …; Admins: to sanction this endpoint, add "customEndpoint" to allowedProviders and pin ANTHROPIC_BASE_URL …". `requiredMinimumVersion: "99.0.0"` given the same way was **not** enforced (the session ran): the SDK's typings say it is "only enforced from managed (policy) settings", and a parent's managed settings keep only an allow-listed set of keys, so a version refusal needs the machine's own managed settings (a system change): not verified; its reason would be `cli_version_too_old` (SDK typings). | provider refusal answered; version refusal not verified |
| E17 | **Listed before any sign-in.** `pi auth login <unknown provider>` through the launcher (`cmd.exe /d /s /c`, `--agent-dir` a scratch folder, `PI_OFFLINE=1`) exits 1 and prints, without a terminal and without any sign-in, the 44 providers it signs in to: `amazon-bedrock, ant-ling, anthropic, azure, baseten, cerebras, cloudflare-ai-gateway, cloudflare-workers-ai, deepseek, fireworks, github-copilot, google, google-ai-ultra, google-vertex, groq, huggingface, kimi-coding, meta, minimax, minimax-cn, mistral, moonshotai, moonshotai-cn, nvidia, openai, openai-codex, opencode, opencode-go, openrouter, qwen-token-plan, qwen-token-plan-cn, qwen-token-plan-individual, qwen-token-plan-individual-cn, radius, together, typesafe, vercel-ai-gateway, xai, xiaomi, xiaomi-token-plan-ams, xiaomi-token-plan-cn, xiaomi-token-plan-sgp, zai, zai-coding-cn`. pi checks the provider before the terminal (`cli/auth-login.js`), so this list costs nothing. | answered: `login.providers` can be read from pi itself, or kept as data |
| E18 | **No limit hit at 75 s.** OpenCode's Code Mode call of the MCP stub's `slow_check` waited the full 75 s and its answer reached the model (`tool_call_update` completed 75.0 s after the stub got the call). OpenCode has a per-server and global setting `mcp.timeout {startup, catalog, execution}` in milliseconds (its config schema `Mcp.TimeoutConfig`); since the default was not reached, the raised-limit runs did not run. | `app_tool_max_s`: none below 75 s |
| E19 | **Goes to the model as text.** `prompt` with `!echo PROBE_BANG > bang.txt` started a run whose request carried the text; no file was written and no tool call (and so no gate) happened. RPC's `prompt` does not run `!` as a bash command. | answered |

**E6 in detail** (pi 1.11.0, `anthropic-messages`, `--thinking` and `set_thinking_level`):

| Model registered as | Levels pi offers | `off` | `minimal` | `low` | `medium` | `high` | `xhigh` | `max` |
|---|---|---|---|---|---|---|---|---|
| `reasoning: true` | off … high | `thinking: {type: disabled}` | `{type: enabled, budget_tokens: 1024}` | 2048 | 8192 | 16384 | 16384 (clamped) | 16384 (clamped) |
| `reasoning: true` and a `thinkingLevelMap` naming every level | off … max | disabled | 1024 | 2048 | 8192 | 16384 | 16384 | 16384 |
| `reasoning: true`, `compat.forceAdaptiveThinking: true`, map `{xhigh, max}` | off … max | disabled | `thinking: {type: adaptive}` + `output_config.effort: low` | `effort: low` | `effort: medium` | `effort: high` | `effort: xhigh` | `effort: max` |

Budget thinking also sends the beta header `interleaved-thinking-2025-05-14` and `display: summarized`; adaptive thinking sends `display: summarized` and no beta header. `max_tokens` is the model's `maxTokens` throughout; no `temperature`.

**E10 in detail** (OpenCode 2.6.7 over ACP v1):

- **Configuration.** `OPENCODE_CONFIG_CONTENT` (inline JSON) works. Precedence, highest first, measured by the model each source named: `OPENCODE_CONFIG_CONTENT` > the project's `opencode.json` > the file `OPENCODE_CONFIG` names > the global `XDG_CONFIG_HOME\opencode\opencode.json`. So inline configuration beats the repository's own.
- **The gateway.** `providers.anthropic.settings.baseURL` set to the fake model's `…/v1` and `settings.apiKey: "{env:ADE_PROBE_KEY}"` (a variable the probe set) reached the fake model with the test key as `x-api-key`, at `POST /v1/messages?beta=true`. A model defined under `providers.anthropic.models` is selectable. **Each session's first prompt also sends a title request on OpenCode's own small model, `claude-haiku-5-5`, without tools.** The session's config options: `model` (category `model`, its built-in Anthropic catalogue plus the defined model), `effort` (category `thought_level`: `low`, `medium`, `high`, `xhigh`, `max`, `default`) and `mode` (`build`, `plan`).
- **The ask rule.** `permissions: [{"action": "*", "resource": "*", "effect": "ask"}]` at the top level makes OpenCode ask (`session/request_permission`, options `allow_once`, `allow_always`, `reject_once`) before `read` (ACP kind `read`), `write` (kind `edit`), `shell` (kind `execute`), `webfetch` (kind `fetch`), and before a Code Mode `execute` whose script calls a tool or `fetch` (kind `other`, title `execute`, the script as `rawInput`). An `execute` whose script only calls `search` does not ask. Without the rule nothing asks: `read`, `write` and `shell` ran unasked (OpenCode's default allows everything but `.env` reads).
- **`reject_once` ends the turn**: the call fails with "The user declined this tool call" and `session/prompt` returns `stopReason: "cancelled"`; the model is not asked again in that turn.
- **A deny rule switches the tool off.** `{"action": "shell", "resource": "*", "effect": "deny"}` after the ask rule removes `shell` from the tools the model is offered; a call of it all the same fails with "No tool named "shell" is currently available" and runs nothing, without a permission request. That is `off`, which also meets every need of `contained` (§2.3).
- **The client's `fs` is not used.** With `fs.readTextFile` and `fs.writeTextFile` offered, OpenCode sent no `fs/*` request; it reads and writes files itself.
- **MCP tools are reached through Code Mode only.** The stdio server given in `session/new` is started (OpenCode first sends `server/discover` for the 2026-07-28 revision, then falls back to `initialize` with `2025-11-25`, then `tools/list`), but its tools are not declared to the model. The model calls `execute` with JavaScript: `search("memory_search")` returns `{items: [{path: "tools.ade.memory_search", signature, …}]}` (the namespace is the server's name), and `await tools["ade"]["memory_search"]({query: …})` calls it. The `tool_call_update` of such an `execute` lists the inner calls in `rawOutput.metadata.toolCalls` (`{tool: "ade.slow_check", status, input}`).
- **`usage_update`** after each prompt: `{used, size, cost: {amount, currency: "USD"}}`. After both prompts it said `used: 37, size: 200000` (the last response's 25 + 12 tokens against the window) and `cost: 0.0000085`, the same both times: consistent with a session total at OpenCode's own catalogue prices, in which only the title request on `claude-haiku-5-5` has a price and the defined model has none (an inference). The turn's tokens come with the `session/prompt` result: `usage {inputTokens: 150, outputTokens: 72, totalTokens: 222}` for the first prompt's six responses, 125 and 60 for the second's five.
- **What loads.** With `OPENCODE_DISABLE_CLAUDE_CODE=1`, the project's `AGENTS.md` reached the model and its `CLAUDE.md` did not.
- **`initialize`** answers protocol 1, `loadSession`, `mcpCapabilities {http: true, sse: false}`, `promptCapabilities {embeddedContext, image}`, session capabilities (`close`, `delete`, `fork`, `list`, `resume`, `additionalDirectories`), `_meta.steering.supported`, and one auth method: terminal, `opencode-login`, args `["--login"]`.
- **Processes.** `opencode acp` exits within 15 ms after its input closes and left no process in any probe run. A background server is another matter: `opencode debug config`, run once while exploring, started one (233 MB) that kept running after the command, from a hard-linked copy of the exe in the cache folder (`opencode-service-<pid>-….exe`); `opencode service stop` under the same `XDG_*` folders stopped it.
- **Its tools** are listed below. Its `shell` runs PowerShell on Windows ("Commands run on Windows using powershell").

### The tools each runtime sends the model

The full records (every tool's description and input schema) are the probe's `tools-<runtime>.json` in its `--out` folder, outside the tree; a run of the probe writes them again. What later milestones need from them is here.

**Claude Code 2.1.353** (`tools-claude-code.json`: every tool with its full input schema). `system/init` lists 28 tools, `Task` among them. The first request declares 16: `Agent`, `AskUserQuestion`, `Bash`, `Edit`, `Glob`, `Grep`, `ListAgents`, `Read`, `ReportFindings`, `ScheduleWakeup`, `Skill`, `ToolSearch`, `Workflow`, `Write`, `DeferredToolPlaceholder` and `mcp__ade__ping`. The other 14 (`CronCreate`, `CronDelete`, `CronList`, `EnterPlanMode`, `EnterWorktree`, `ExitPlanMode`, `ExitWorktree`, `Monitor`, `NotebookEdit`, `SendMessage`, `TaskStop`, `WebFetch`, `WebSearch`, and `Task`, which has no tool of that name) come after `ToolSearch` with `select:`; they are then declared with `defer_loading: true` and the search's result is `tool_reference` blocks. With `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`, `PowerShell` is declared from the first request. **The sub-agent tool is `Agent` for the model and for the PreToolUse hook**; only `system/init` calls it `Task`.

Input keys against Appendix C.1 (same where not listed):

| Tool | Keys 2.1.353 sends | Against C.1 |
|---|---|---|
| `Bash` | command, timeout, description, run_in_background, dangerouslyDisableSandbox | no `allowed_domains` |
| `PowerShell` | command, timeout, description, run_in_background, dangerouslyDisableSandbox | C.1 expected Bash's keys without the sandbox key; the sandbox key is there |
| `Monitor` | description, timeout_ms, command, ws | no `allowed_domains` |
| `Agent` | description, prompt, subagent_type, model, effort, run_in_background, isolation | no `name`, `team_name`, `mode` |
| `Skill` | skill, args | C.1: from the kit |
| `ExitPlanMode` / `EnterPlanMode` | allowedPrompts / — | C.1: per interface or the kit |
| `TaskStop`, `ToolSearch`, `ListAgents`, `ReportFindings` | task_id, shell_id / query, max_results / channel, q, cursor / level, findings | C.1: per interface or the kit |
| `CronCreate`, `CronDelete`, `CronList` | cron, prompt, recurring, durable / id / — | |
| `EnterWorktree`, `ExitWorktree`, `ScheduleWakeup`, `SendMessage` | name, path / action, discard_changes / delaySeconds, reason, prompt, stop, noop / to, summary, message, notify_when_idle | |
| `DeferredToolPlaceholder` | — (`defer_loading: true`) | not in C.1 |
| `TodoWrite` | not offered in this session | C.1 keeps its rule |

`Read`, `Write`, `Edit`, `NotebookEdit`, `Glob`, `Grep`, `WebFetch`, `WebSearch`, `AskUserQuestion` and `Workflow` send exactly C.1's keys.

**pi 1.11.0** (`tools-pi.json`, with `-t read,write,edit,bash,grep,find,ls,ade_memory_search`, and again with `powershell`): `read` (path, offset, limit), `write` (path, content), `edit` (path, edits: `[{oldText, newText}]`), `bash` (command, timeout in seconds), `powershell` (command, timeout), `grep` (pattern, path, glob, ignoreCase, literal, context, limit), `find` (pattern, path, limit), `ls` (path, limit), and the bridge's `ade_memory_search` (query): **exactly Appendix C.2.**

**OpenCode 2.6.7** (`tools-opencode.json`, for C.4 in MR.8): `read` (path, offset, limit), `write` (path, content), `edit` (path, oldString, newString, replaceAll), `glob` (pattern, path, hidden, limit), `grep` (pattern, path, include, literal, caseSensitive, limit), `shell` (command, workdir, timeout, background), `webfetch` (url, format, timeout), `websearch` (query), `question` (questions), `skill` (id), `subagent` (agent, description, prompt, model, sessionID), `execute` (code). ACP kinds of their calls: `read` → `read`, `write` → `edit`, `shell` → `execute`, `webfetch` → `fetch`, `execute` → `other`.

### What later milestones need to know

None of this changes the spec here; each item is for the milestone named to take into account.

- **MR.1.** E1 and E2 hold, so MR.1 may ship. Set `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1` for the adapter: a refusal at startup then arrives as `startup_failure_reason` (a code the doctor can show beside the runtime's words) instead of only "process exited with code 1" (E16). The probe's `initializationResult().models` are Claude Code's aliases, not provider model ids. Detection that keys the status cache by file time and size should read the target of WinGet's `Links\claude.exe` symlink, not the link (E13). The two pins of pi and OpenCode live outside the tree (`test-runtimes\`), not in `tests\runtimes\` as §11.7 says; the e2e entries must name where they are.
- **MR.3 and MR.7 (pi).** The bridge as §5.2 designs it works on pi 1.11.0: gate, app tool, settle, provider, `-t`, `--offline --models ade/* -ne`. `ctx.signal` is undefined in `agent_before_settle`, so the settle dialog cannot follow pi's abort by itself: the adapter must cancel the core's pending `settle` request when it interrupts (it already must, E4). A throwing settle handler fails open (`settle.fail_open: true` for pi). A throwing gate handler fails closed and its message reaches the model as the tool's error. For Claude models through the gateway, register the models with `compat.forceAdaptiveThinking: true` and a `thinkingLevelMap` for `xhigh` and `max`, so the levels become `output_config.effort`; without it pi sends budget thinking and clamps `xhigh` and `max` to `high`'s budget (E6).
- **MR.4 (C.1's keys).** The differences in the table above; `Agent` is the name calls and hooks carry.
- **MR.8 (OpenCode).** Gateway mode works through `OPENCODE_CONFIG_CONTENT` (which also outranks a repository's `opencode.json`), with the task token from an environment variable. Three findings go against §5.3's plan and the kit: (1) `reject_once` ends the whole turn (`cancelled`), so `gate.deny_never_runs`' "the same turn goes on and ends completed" cannot hold for OpenCode as the adapter's deny is built today; (2) app tools reach the model only through Code Mode's `execute` (JavaScript calling `tools.ade.<id>`), not as tools named by the agent, and `execute` asks only when its script calls a tool or `fetch`; (3) OpenCode never uses the client's `fs`, so its reads and writes are `ask` at best, never `pre`. Also: a deny rule switches a tool off (so `switch_off`, not only `contain`); the title request goes to `claude-haiku-5-5`, which a gateway route to another provider must answer or the configuration must replace; the request path carries `?beta=true` (the gateway's path check already drops the query); Code Mode's `fetch` is web access from `execute`.

### Deviations

1. **The pins of pi and OpenCode are outside `tests\runtimes\`** (§11.7): the owner installed them in `C:\Users\Administrator\Documents\ccccc\test-runtimes\`. The probe takes every runtime's path as an argument.
2. **E1's `--omit=optional` install is a copy**, not `npm ci --omit=optional`: no install beyond the owner's two was allowed. The copy is `agent-host\node_modules` without its one installed optional package, which is the tree npm leaves; the negative control shows it has no binary. The exe it drove is the 2.1.353 pin where it lies today; MR.1 moves it. The probe deletes the copy at the end of its Claude Code part.
3. **The install console** of E14 was opened by `Start-Process` from a PowerShell without a visible console, which opens it as §11.3 says (a console of its own, no standard handles), but it is not the core's own `CreateProcess` call: MR.1's `tests/e2e-runtimes.ps1` covers that.
4. **E5, E13, E16's version refusal, E9 for Gemini CLI and Codex, E11 and E12 are not verified**, for the reasons in the table.
5. **The probe is not in `npm test`**: it needs the runtimes, and MR.0 lists no `package.json` change. Its self-test runs by hand (`--selftest`).
6. **OpenCode's MCP calls go through Code Mode**, which §5.3 did not foresee; the probe renders them as `search` then a call of the returned path.

### Tests

- `node tests/probe-runtimes.mjs --selftest`: **37/37**.
- The probe's run on the three pins (all parts, about 2.5 minutes): every scenario ran; 104 model requests, every one with the test key; the recording proxy saw only the 8 CONNECTs the E9 scenarios cause; no runtime process was left running.
- **Mutation proofs** (each rule taken out in a copy of the probe; the copy fails):

| Rule taken out | What failed |
|---|---|
| the fake model's key check (`keyOk = true`) | self-test "the fake model refuses a wrong key" (36/37) |
| the writer's U+2028/U+2029 escapes | self-test "encodeLine escapes U+2028 and U+2029" (36/37) |
| the bridge's gate waits for the answer (E4) | `pi.main`: E4 "does not hold" (the held write had already run) |
| probe mode sends no prompt (E2) | `cc.e2`: E2 "does not hold" (1 model request) |
| the omit-optional SDK is given the exe's path (E1) | `cc.e1`: E1 "does not hold" (the two runs differ) |

### Baseline

§12.4 for what exists so far, on the tree of 2026-12-24 afternoon. The window track's WR1 was being built in the same tree at the same time (new and changed files in `src/`, `tests/ui-*.mjs`, `tests/runtimes.test.mjs`, `package.json`'s test line, the catalogs); MR.0 touched none of them, and the one red result below is WR1's, waiting for MR.1.

| Step | Result |
|---|---|
| `cargo test -q -j 1 --workspace -- --test-threads=1` (cargo lock) | ade-core 352 passed, 1 ignored (620 s); ade-headless 10 passed; secure-ade 7 passed |
| `npm --prefix agent-host run typecheck`; `npx tsc --noEmit -p tsconfig.json` | both clean |
| `npm test` | 267 tests: 266 pass, **1 fails**: `run-info.test.mjs` "the window calls only commands the shell registers": "list_runtimes is not registered in src-tauri". `src/api.ts` (WR1, in progress) calls the runtime commands that MR.1 registers in `src-tauri` (§12.2: WR1 lands with MR.1, on the mock first). Not MR.0's: MR.0 changed no file `npm test` reads |
| `npm run build` | built (the existing warning about a chunk over 500 kB) |
| e2e (cargo lock, each with its own scratch folder and `ADE_DATA_DIR`) | fake-model 10/10, openai 14/14, memory 15/15, plan 19/19, escapes 17/17, pipeline 38/38, controls 48/48 |
| `node tests/ui-layout.mjs --selftest` (local, browser lock) | every known-bad fixture reported, the sound one clean, the three behaviour-runner cases right |
| layout check, every view at 1080×660, 1280×720 and 1440×900 (build server, on the tree copied at 14:09 with WR1's work in it) | 478 states (158 views × 3 sizes), 210 behaviour checks: **findings only in step 5's tray views** (out-of-sight 2, behaviour 2): `traywf` (the tray's agent list "not there", at 1080×660 and 1280×720, and its behaviour check at 1080×660) and `hostiletray` (the tray's detail "not there" and its behaviour check, at each size); information: truncated 25, by design 2; page errors 0. The same two views locally on the owner's dev server (browser lock), at the three sizes: 6 states, 6 behaviour checks, **no finding**. WR1's notes below record the same two views failing on the server from run to run, before WR1 too. A first server run, copied at 13:20, was removed mid-run by a concurrent session's run (`remote-run.sh` keeps the newest five folders); this one ran in a folder of its own |
| the crawl at 1280×720; `node tests/ui-keys.mjs` (build server, the same copy) | crawl: 1,717 states (158 views, 1,557 clicks), 70 behaviour checks: findings only in the same two tray views (out-of-sight 2, behaviour 2); page errors 0. `ui-keys`: **34/34** |
| `node tests/probe-runtimes.mjs --selftest` | 37/37 |
| hidden-character scan (`scan-hidden-src.cjs`) | 0 |

MR.0 touched no view, so no view of its own needs the local layout check. No existing test was changed.

### Not verified

- One e2e pass on an official Claude Code install (MR.1's, by the owner's answer: none is installed) and the `stable` tag's pin.
- pi's own Node as a runner (E5); WinGet's install layout on this machine (E13); a version-range refusal by managed settings (E16); `HTTPS_PROXY` with userinfo for Gemini CLI and Codex (E9); E11 and E12.
- OpenCode's own MCP time limit above 75 s (E18).
- The real window was not started for MR.0, which changed nothing the app runs; §12.1's "baseline green" does not hold while WR1's one test waits for MR.1 (Baseline above).

---

## WR1 The Agents page, the install sheet, the first-run card

Built on 2026-12-24 on the window track, against the mock and MR.1's contract as the spec gives it (§8.6, §8.7, §11.2, §11.3, Appendix A and B). MR.1 is not built yet: the window calls its commands and reads its events on the mock, and the integration pass checks them against the real core when MR.1 lands (§12.1). The owner's answer to Q1 decides the first-run card: no claude.ai sign-in for Claude Code; it runs on an API key through the core's gateway.

### What was built

**Files.** New: `src/views/Agents.tsx`, `src/runtimes.ts`, `src/runtimes.css`, `src/dev/runtimes-gallery.tsx`, `tests/runtimes.test.mjs`, `docs/ui/30-agents-page.png`, `31-install-sheet.png`, `32-first-run.png` (each also `-1280`). Changed: `src/views/Home.tsx`, `src/App.tsx`, `src/api.ts`, `src/state.ts`, `src/i18n/locales/{zh-CN,en}.json`, `src/i18n/params.ts`, `src/dev/mock.ts`, `src/main.tsx`, `tests/ui-state.test.mjs`, `tests/ui-layout.mjs`, `tests/ui-keys.mjs`, `package.json` (the test line); and, outside WR1's list, `tests/controls.test.mjs` (deviation 1). Every changed file was backed up before its first edit.

- **The Agents page** (`AgentsPage`, the route `{t: 'agents'}`). On the left the runtimes as vertical tabs (↑ ↓ move, Enter or Space opens, so passing over a runtime starts no probe): monogram, name, version, and a pill in words with a dot (a hollow one for 未安装, so no state is told by colour alone). Under them 「添加 agent…」 (an entry file, `import_runtime`), 「更多 ACP agent」 (the catalogue, `add_acp_agent`) and, when there are any, 「有问题的条目」 with each entry's reason. On the right one runtime: its monogram with its hue as ambient light, name, pill, 默认 and 已修改; the program's path with 「在资源管理器中显示」 (`reveal_runtime`); the version against the range and the tested versions, with the install source; every program detection found when there are several (the one in use lit, another chosen with a click, `choose_runtime_path`); the actions 重新检查, 安装 (not installed), 更新 (the program's source has an update), 设为默认, 选择文件…, 删除这个条目 (user entries, a second click confirms). Then the doctor, the sign-in per auth mode, what loads here per auth mode with the hosts it calls directly, and what it can do with the coverage strip folded under it. The app default stands at the top: the one set, else the first ready one, said so (`agent.source.first_ready`).
- **The doctor** (§8.8: one summary line, then rows, then evidence). The summary counts what ran and passed (a warning passes) in the tone of its worst row. The built-in rows by id; an adapter's rows by their own label, with its line where the catalogs have one (pi's shell row: 「用 …\bash.exe」, or 「没找到 Git Bash，pi 用 PowerShell 运行命令」) and 「修复」 where the row names a setup method; the spend row only when it failed; a failing row says its code, the runtime named by its program's name (`runtime.<id>.product`, Q4 b); evidence opens per row, shown as data. Rows arrive as the core sends each status; while a check runs, 「正在检查…」 stands beside the spinner. The page asks for the probe when it shows an installed runtime never probed (no handshake row; D25): once per program and version while the app runs, one at a time, and not after a console of its own (the core probes when the console closes).
- **The console sheet** (`ConsoleSheet`, drawn by `SheetFrame`). A stepper of three (核对命令, 安装, 检测) with the exact command as its hero: a tab per official method, the shell, 「复制」, and the facts (来源, 发布者, 会改动, 需要). 「在终端中运行」 runs only that method's command (its sha256 goes with it); 「我自己来」 copies it, opens the guide through the core (`open_runtime_docs`) and waits on the third step for 「重新检查」; 取消 closes. While the console is open, 「正在等待安装窗口… 12 秒」 under an aurora ring; found, 「已找到，版本 …」 and the checklist filling in; failed, the install step marked, the exit code (`runtime.install_exit`), 重试 and the guide. The same sheet runs an update (by the program's source, with WinGet's note that tasks should end first, W32), a sign-in (the provider first where the runtime signs in per provider, E17) and a setup method; for those the middle step is 「运行」 and the facts leave out what an install changes. The core's refusal to open a console (a hash that no longer matches) clears the wait and says why. Keys: the focus starts on the method (or 复制), never on the run button; ← → switch the method; Tab stays inside; Enter runs only from the run button; Esc closes; closed, the focus goes back to what opened it.
- **The first-run card** (`OnboardCard`, §8.7). With no runtime ready, Home's message box gives way to it, and the role chips with it (there is no agent to give a role yet): 「先选一个干活的 agent」 with 「更多 agent…」; the runtimes installed but not ready, each with its one fix (更新, 去登录, 添加模型服务, or 安装 for npm's placeholder) and the reason; then an install card per runtime it offers: monogram, the program's name, 安装 on the name's row, its sentence, and 「已经装在别处？选择文件…」. The send button waits, with 「还没有可用的 agent」. In the pipeline composers the card stands under the mode bar. In a window under 800 px high the card drops its lead line and tightens (more under 700 px), so the composer's last row, the send button and its reason, stays in sight at 1080×660 in both languages.
- **Q1 as data.** The card offers the runtimes `ONBOARD_BLURB` names (Claude Code and pi); a runtime whose entry offers its own sign-in comes first, then registry order. With Claude Code on gateway mode only (Q1 "no") that puts pi first, with its own sign-in, and Claude Code second, its sentence saying it runs here on a model service you add (an API key); if Claude Code's entry gains `own_login` (Q1 "yes"), the order turns with no window change. pi's card appears in the real window once its entry ships (MR.7).
- **The status bar's agent** (`AgentStatusItem`): the runtime a task runs on when nothing names one, and its state in words; it opens the Agents page (deviation 2). With none ready it says 「还没有可用的 agent」.
- **State** (`src/state.ts`): `runtimes` (null until `list_runtimes` answers), `problems`, `installs` (each console's state and exit code); the events `runtimes` and `runtime_install`; the actions `runtimes`, `runtime`, `runtime_removed`, `problems`, `console_started`, `console_refused`; `Nav {t: 'agents', id?, n?}`. `App.tsx`: the route, the title bar's crumb, the sheet over everything (the rest inert, AU-1), the inspector docked beside the page as beside a project page (`AGENTS_DOCK_AS`; `layout.ts` is not WR1's).
- **Text.** Every word from the catalogs: the keys of Appendix B these surfaces use (the Agents page, the doctor, the sheet, the first run, what loads, coverage, the capabilities grid, the runtime names, `agent.auth.*`, `agent.source.first_ready`, and the sixteen `action.<class>.label` for the strip's cells) and the eighteen `core.runtime.*` codes of Appendix A, with the appendices' texts in both languages; fourteen keys more (deviation 3). Parameters typed in `params.ts`. Names, paths, versions, commands, account labels and an entry's own words are data, revealed as model text is (`Plain`), never markup.
- **The mock** (`src/dev/mock.ts`): `runtimes=none|claude|both|claude-old|pi-untested|pi-nobash|opencode-partial|signin|plan|invalid-entry` (default `claude`): detection, the probe's rows arriving one by one, the official install plans (Claude Code: PowerShell and WinGet; pi: its installer and npm; OpenCode: npm and its download page), a console that waits, finds the program and closes with code 0, then the probe; `ifail=1` one that closes with code 1 and nothing found; `islow=1` one that keeps waiting; updates, sign-ins and setups the same way; the default, an import, the catalogue, a program the user picks; the core's hash check (`runtime.install_hash`). Hooks: `agents=1|<id>`, `install=<id>`, `imeth=N`, `irun=1`, `iself=1`, `ev=1`, `cov=1`.
- **The gallery** `?gallery=runtimes&area=page|install|onboarding|coverage`: every state in frames of the widths it gets, with a hostile user entry (markup, a fake 「已通过安全检查」, U+202E and U+200B in its name, path, version, evidence and plan).

### The contract WR1 reads (for MR.1 and the integration pass)

§11.2's `RuntimeStatus` and §11.3's commands, with these shapes and these additions, each needed by §8.6 or §8.7 as written:

- `RuntimeStatus` as JSON: `{id, name: Text, glyph: {text, hue}, protocol: "v2"|"acp", candidates: [{exe, version|null, source, file_ms}], chosen: number|null, checks: [CheckRow], ready, auth: [AuthState], caps: object|null, models: [{id, name|null}], tested, modified, checked_at}`; `Text` = `{key}` (a catalog key) or `{data: string | {"zh-CN", "en"}}`; `CheckRow` = `{id, state: pass|warn|fail|skip, msg: Msg|null, evidence: string|null, label?: Text, fix?: string}` (`label` and `fix` for an adapter's rows, §3.7).
- Added to `RuntimeStatus`: `compat: {range|null, tested: [versions]}` (the header's range and tested versions); `installable` (an entry with install methods; the first-run card and 安装); `update: {busy_blocks}|null` (the chosen program's source has an update method; WinGet's note); `login: {providers: []}|null` (the entry's sign-in, per provider); `isolation: [{mode, loads: [parts], skips: [parts]}]` (what loads here per auth mode; `skips`, the parts of this runtime that stay out, for §8.6's own example sentence); `side_hosts` (W33, "said on the Agents page"); `user_entry` (「删除这个条目」 for user entries only).
- `AuthState` = `{mode, ready, account_label|null, services: [provider ids]}`: `services` names the app's model services that work in gateway mode (§8.6 "which model services work").
- `Status.default_runtime: string|null`: the app default (`set_default_runtime` with scope "app"), read beside `default_provider`.
- Commands beyond §11.2 and §11.3, by the same pattern: `list_runtime_problems() -> [Msg]` (each `runtime.entry_invalid` or `runtime.map_invalid`); `list_acp_agents() -> [{id, name, distribution, website|null}]` (the catalogue snapshot, §4.1); `update_plan(id)`, `login_plan(id, provider|null)` and `setup_plan(id, setup) -> InstallPlan`, so an update, a sign-in and a setup are shown before they run, "as an install is" (§8.6, §11.3); `run_update(id, sha256, done_line)`, `run_login(id, provider|null, sha256, done_line)`, `run_setup(id, setup, sha256, done_line)`. Argument names as Tauri maps them (`registryId`, `doneLine`). All of them, and §11.2's and §11.3's, must be registered in `src-tauri` for `tests/run-info.test.mjs` "the window calls only commands the shell registers" to pass again.
- `choose_runtime_path(id, exe)` returns nothing, as §11.2 has it: the new status comes as the `runtimes` event.
- `InstallMethod` is `{kind: "command", id, label: Text, shell: "powershell"|"cmd", command, sha256, source|null, docs, publisher: Text, changes: [{kind: "path_user"} | {kind: "folder", path}], needs: [{name, min}], auto_updates: bool|null, interactive}` or `{kind: "link", id, label, link, docs, publisher}` (a method that is a download page only, D.3's OpenCode zip). Placeholders expanded by the core.
- Events: `{kind: "runtimes", statuses}`; `{kind: "runtime_install", runtime, state: waiting|found|closed, exit_code?}`. The window marks a console as waiting itself when it asks for one, so a `found` that comes before `run_*` answers is not lost; a refused `run_*` clears it.
- A core message's `runtime` argument is the registry id; the window says the runtime's name in its place (`withRuntimeName`; `src/i18n/core.ts` is not WR1's).

### What later milestones need to know

- **MR.1**: register every command above in `src-tauri` (with `choose_runtime_path` returning nothing), add `Status.default_runtime`, and emit `runtimes` after every change and `runtime_install` for each console; then `run-info.test.mjs` passes again and the integration pass can start. The mock (`src/dev/mock.ts`, "agent runtimes") is the window's reading of the contract, state by state.
- **WR3** adds the other `action.*` keys beside the sixteen `action.<class>.label` WR1 added. `controls.test.mjs` already reads runtime-spec's Appendix A and B, so a key of theirs needs no list entry there; a key beyond them goes in `RUNTIME_ADDED`.
- **WR4** can draw its coverage badges from `coverageCells`, `coverageFull` and `CELL_**34/34** (17 checks in each language, the 2 new ones among them); 34/34 on the build server too` in `src/runtimes.ts`.
- **WR5** adds the picker's footer link to the Agents page (`nav {t: 'agents', id}`); **WR6** finds the own-login rows of the sign-in section and the console sheet's sign-in (`login_plan`, `run_login`) already drawn.
- A milestone that may edit `src/views/Overlays.tsx` adds Settings' 「Agent」 tab (deviation 2).

### Deviations

1. **`tests/controls.test.mjs` changed, though WR1's list does not name it.** Its catalog tests reject every key outside controls-spec's appendices and its own list, any key with a hyphen (`runtime.claude-code.name`, Appendix B; registry ids are `[a-z0-9-]`, §4.2), a first segment it does not list, and a core code whose arguments it has no sample for; so no key of this step could enter the catalogs without it. WR3's list names the same change ("its appendix test also accepts this spec's keys"). Nothing was removed: `FIRST` gains this step's prefixes; the key and line patterns allow a hyphen after the first segment; the appendix test also reads runtime-spec's Appendix A and B and compares every key of theirs the catalogs hold with the appendix's text and parameters (a Chinese number joined to its word by U+00A0 is read as a space); the keys beyond the appendices must be exactly `ADDED` and the new `RUNTIME_ADDED`; `CORE_ARGS` has samples for `runtime`, `version`, `tested`, `major`, `file`, `path` and `code`.
2. **No 「Agent」 tab in Settings.** §8.6 opens the page from Settings, but Settings is `src/views/Overlays.tsx`, which no window milestone lists. The page is a route of its own (`App.tsx`), opened from the first-run card (「更多 agent…」) and the status bar's agent; the picker's footer comes with WR5. The Settings tab waits for a milestone that may edit `Overlays.tsx`.
3. **Fourteen keys beyond Appendix B** (both catalogs; `RUNTIME_ADDED` lists them): `agents.status.service` (a gateway-only runtime with no model service: 「需要登录」 would point to a sign-in Claude Code does not offer under Q1); `agents.install` (the page's and the card's 安装; Appendix B has only the picker's); `agents.candidates` (several programs found, §11.1); `agents.signin.services` (§8.6's "a link to them"); `agents.more_acp.hint`; `agents.remove_confirm` (a second click removes an entry); `doctor.title`; `install.copied`; `install.close` (the sheet's button once found; 取消 would be wrong); `install.self.next` (the third step after 我自己来); `install.title_update`, `install.title_login`, `install.title_setup` and `install.step.console` (the same sheet runs an update, a sign-in and a setup, §11.3). From Appendix B but another milestone's: `agent.source.first_ready` and the sixteen `action.<class>.label` (WR3 adds the rest of `action.*`). Chinese: U+00A0 joins `{total}` to 项 in `doctor.summary`, `{min}` to 或更新 and `{max}` to 以下 in `core.runtime.version_low` and `version_high` (the catalogs' rule).
4. **The first-run card's order.** The task text says the card "leads with Claude Code on an API key and pi"; §8.7 says that under Q1 "no" the pi card comes first. WR1 follows §8.7, computed from data (a runtime offering its own sign-in first, then registry order), so Q1 "yes" turns the order without a window change.
5. **`isolation.skips`** (contract above): §3.7 reports only what loads; §8.6's own example ("这里不加载你的 hooks、MCP 服务和设置") names what stays out.
6. **The gallery** has the areas `page`, `install`, `onboarding` and `coverage`; `picker` and `card` come with WR5 and WR3.
7. **The pipeline composers** (`Pipeline.tsx`, not WR1's) keep their own message box; with no runtime ready the first-run card stands under their mode bar, and the core refuses a run (`runtime.none_ready`, MR.1).
8. **The capabilities grid and the coverage strip** draw `RuntimeStatus.caps` (MR.5); under MR.1 `caps` is null and the section is not drawn. 「已实测」 or 「按 agent 的说明，未经测试」 follows `tested`. The 「用户的工具对照表」 mark waits for MR.4's maps.
9. **A gateway runtime's services** are named from the window's provider list (`ProviderInfo.name`), the ids from `AuthState.services`.
10. **The role chips give way too.** §8.7 says the message box gives way to the card; with no agent ready the one-agent composer's role chips go with it (a role is given to an agent), which also keeps the send button and its reason in sight at 1080×660 in English, where the composer's last row wraps. The pipeline composers are unchanged (deviation 7).
11. **Two of §8.9's names differ**: `capsGrid` is its `capsView`, and `isolationLines` its `isolationSentence` (the parts per auth mode; the view joins them with `Intl.ListFormat` in the language shown, since the join needs the language). `resolveSource` and `switchDropped` are WR5's and WR4's.

### Answers to the open facts

WR1 settles none of E1 to E19: they are facts about the runtimes and the core, which the window does not touch. It applies the owner's answers: Q1 (the first-run card offers Claude Code on a model service, pi with its own sign-in first), Q4 (「Claude Agent」 in lists and the status bar, 「Claude Code」 on the install card and in the doctor's words) and Q7 (a need for Node is said, never installed). It reads E17's answer: pi's sign-in providers come in `login.providers`, and the sheet asks for one first.

### Tests

- `tests/runtimes.test.mjs` (new, in `npm test`): **16** tests on `src/runtimes.ts` and the views' sources: the registry's names and texts; the pills and the one fix of each state; registry order and the default; the header's facts; the doctor's rows, its summary and tone, the spend row, pi's shell line and when the page asks for the probe; what loads; the coverage cells; the capabilities grid; the install facts; the sheet's steps and facts by what it runs; the sheet's step from what the console did; the first-run card's order under Q1 "no" and "yes"; every key the surfaces name in both catalogs, every parameter rendered; no word of the views' own and no markup; `runtimes.css` keeps to its classes, 12 px and up, and stops its motion under reduced motion.
- `tests/ui-state.test.mjs`: **4** new (the runtimes list and its events; a console's progress; a refused console; the page's dock rule and Home's first-run switch) and 1 changed (below): **70/70**.
- `tests/controls.test.mjs`: 3 tests changed (deviation 1): **77/77**.
- `tests/ui-layout.mjs`: **12** new views (`agents`, `agentsnone`, `agentdetail`, `agentinstall`, `agentinstallrun`, `onboarding`, and `agentinstallfail`, `onboardfix`, `agentspartial`, `agentsinvalid`, `agentsold`, `agentshostile`), what each must show, and **15** behaviour checks: the card's order and the waiting send button; an install from the card to the checklist and the message box back; the method switch, 我自己来 and Esc; the wait's clock and 取消; a failed install, its exit code and 重试; another runtime opened, 设为默认 and a check again with its rows; the list by arrow keys; another program chosen, lit by the runtimes event; nothing installed; pi's shell row and the strip; the sign-in's provider then its command; partial coverage; the problems and removing an entry; an update's own command; the hostile entry as text.
- `tests/ui-keys.mjs`: **2** new checks, run in each language: the install sheet by keys (the focus back on 安装 once closed) and the Agents list by keys.
- `package.json`: `tests/runtimes.test.mjs` joins `npm test`.

**Changed tests, and why** (none weakened, nothing removed):
- `tests/ui-state.test.mjs` "a dialog owns the keyboard (AU-1)": the pinned `behind` expression gains `sheetFor`, since the console sheet is one more of the app's dialogs; the test still pins the expression and every place it is used.
- `tests/controls.test.mjs` "a catalog is data", "the catalogs hold every key of the appendices", "every key renders": deviation 1.

**Mutation proofs** (each rule taken out in place, the test run, the file restored byte for byte, its sha256 compared): **22 of 22 caught**.

| Rule taken out | Caught by |
|---|---|
| Q1's order: a runtime with its own sign-in first | runtimes "onboardView" |
| a sign-in row is fixed by a model service where the runtime has no sign-in of its own | runtimes "pillOf and fixOf" |
| the spend row shows only when it failed | runtimes "doctorRows" |
| the summary takes its worst row's tone | runtimes "doctorRows" |
| an install is judged by the program found, an update or a sign-in by its exit code | runtimes "installView" |
| an update's middle step is not called an install; what an install changes is said on an install only | runtimes "the sheet names its middle step" (2 proofs) |
| a coverage level the window does not know is drawn as the least | runtimes "coverage" |
| effort and thinking that are one knob are one row | runtimes "capsGrid" |
| the default is the one set before the first ready one | runtimes "the list keeps registry order" |
| a core message names the runtime, not its id | runtimes "names" |
| a key a surface names is in both catalogs (one en key removed) | runtimes "the catalogs hold every key these surfaces say" |
| the views say no word of their own (one heading written in) | runtimes "the views say no word of their own" |
| `runtimes.css` keeps to its own classes | runtimes "runtimes.css" |
| the console the window asked for waits first | ui-state "runtime_install" |
| the core's runtimes event replaces the list | ui-state "runtimes" |
| a console the core refused leaves nothing waiting; the sheet clears it | ui-state "console_refused" (2 proofs) |
| the sheet makes what is behind it inert | ui-state "a dialog owns the keyboard (AU-1)" |
| a runtime key's text is the appendix's (en Claude Code card; zh 未安装) | controls "the catalogs hold every key of the appendices" (2 proofs) |
| a key the step added and did not list | controls "the catalogs hold every key of the appendices" |

In the browser, on the build server: with the sheet's refocus taken out of a copy, `tests/ui-keys.mjs` "the install sheet, keys only" fails (`focusBack: false`, the focus on `body`) and the other 16 checks pass; with it, 34/34. The layout check showed the send button out of sight at 1080×660 in English before the role chips gave way (`onboarding`, out-of-sight 1) and in sight after; `agentshostile` failed while the gallery's page did not show the hostile entry's path (no `⟦U+202E⟧` on the page) and passes since.

### Baseline

§12.4 for what exists so far, on the tree of 2026-12-24 afternoon (MR.0's probe file and notes were written in the same tree at the same time; WR1 touched neither).

| Step | Result |
|---|---|
| `cargo test -q -j 1 --workspace -- --test-threads=1` (cargo lock) | ade-core 352 passed, 1 ignored (635 s); ade-headless 10 passed; secure-ade 7 passed. WR1 changed no Rust |
| `npm --prefix agent-host run typecheck`; `npx tsc --noEmit -p tsconfig.json` | both clean |
| `npm test` | 269 tests: 268 pass, **1 fails**: `run-info.test.mjs` "the window calls only commands the shell registers": "list_runtimes is not registered in src-tauri". The runtime commands are MR.1's to register (§12.2: WR1 lands with MR.1, on its contract and the mock); every other test passes, the 20 new ones among them |
| `npm run build` | built (the existing warning about a chunk over 500 kB); neither the mock nor the gallery is in `dist` |
| e2e (cargo lock, each with its own scratch folder, `ADE_DATA_DIR` a scratch folder) | fake-model 10/10, openai 14/14, memory 15/15, plan 19/19, escapes 17/17, pipeline 38/38, controls 48/48. `tests/e2e-runtimes.ps1` is MR.1's and does not exist yet |
| layout check, local (browser lock, the owner's dev server on 5173) | the self-test reports every known-bad fixture and passes the sound one. WR1's 12 views at 1080×660, 1280×720 and 1440×900: zh-CN 36 states and 45 behaviour checks, en 36 states and 45 behaviour checks, **no finding**, no page error (information only: three long task names in the mock's sidebar, truncated as before WR1). Home's composers (`home`, `homepin`, `compose`, `best2`, `task`) at 1080×660 in both languages: no finding. The crawl of WR1's views at 1280×720: 183 states, 171 clicks, 15 behaviour checks, no finding. The pictures' run (`agents`, `agentinstall`, `onboarding` at 1440×1400 and 1280×720): no finding. `think`, `traywf`, `hostiletray` at 1080×660 in both languages (see the next row): no finding |
| layout check, build server | while iterating, WR1's views at the three sizes in both languages, no finding in the last runs; the gallery's four areas at 1440×5200 in both languages: no finding, no page error. Every view (158) at 1080×660 (the status bar's agent is on every view): zh-CN 160 states, 70 behaviour checks; en 160 states, 70 behaviour checks. Their only findings are in step 5's tray views `traywf` (the tray's third pill not opened) and `hostiletray`, and once in en `think`: on the server `traywf` fails the same way on the pre-WR1 tree (WR1's backed-up files put back, its new files taken out), `hostiletray` passes or fails from run to run on both trees, and `think` passed in two reruns; all three pass locally in both languages. Not WR1's |
| `tests/ui-keys.mjs`, local | **34/34** (17 checks in each language, the 2 new ones among them); 34/34 on the build server too |
| hidden characters (`scan-hidden-src.cjs`) | 0 raw hidden code points (155 files) |

### Not verified

- **Against the real core.** MR.1 is not built: every command and event WR1 uses was exercised on the mock only, and the window's shapes (above) are this milestone's reading of §11.2 and §11.3 with its additions. The integration pass checks them when MR.1 lands; until then `run-info.test.mjs` "the window calls only commands the shell registers" stays red (`list_runtimes` and the other runtime commands are not registered in `src-tauri`, which is MR.1's).
- **The real window (Tauri).** The pages ran in Chrome on the mock, not in the app's window: the dialog (`@tauri-apps/plugin-dialog`) for 「选择文件…」 and 「添加 agent…」, the console the core opens, the clipboard inside WebView2, and Explorer through `reveal_runtime` were not exercised.
- **An official Claude Code install** (Q6: none on this machine), so neither the sheet's PowerShell nor its WinGet method ran a real installer; MR.1's official-install e2e pass is skipped.
- **pi's and OpenCode's cards with real entries**: their entries ship with MR.7 and MR.8; the window drew them from the mock's statuses.
- **Screen readers**: the roles, names and live regions were checked by the layout and keys checks, not with a screen reader.

---

## WR2 The window ignores what it does not know, again

Built on 2026-12-24 on the window track, before MR.4 (D24), on the contract as the window receives it (§1.1 to §1.3, §2.1 to §2.4, §3.5, §8.1, §8.5, §8.9). MR.1 was started alongside, near WR2's end, and MR.2 to MR.5 are not built: the window takes the new events and fields in the unit tests and on the mock, where they were replayed into the live task, and the integration pass checks them against the real core when MR.4 and MR.5 land (§12.1).

### What was built

**Files.** Changed: `src/api.ts`, `src/state.ts`, `src/call.ts`, `src/runtimes.ts`, `tests/ui-state.test.mjs`, `tests/controls.test.mjs`; nothing new. No view, stylesheet, catalog or mock changed: WR2 adds no text. Every changed file was backed up before its first edit.

- **The contract's types** (`src/api.ts`). `Action`: `class`, and optionally `target`, `facets`, `unrecognized`, `malformed`, `escapes` and the tool map's `label`; with `Facets`, `ActionTarget`, `EditFacet`, `CellFacet` and `TargetChange` as §1.2 serializes them. `CallEvent`: the agent events `call` and `call_observed`. Optional `action`, `runtime` and `map` on `permission` and `permission_resolved`; optional `runtime` and `runtime_caps` on `TaskInfo`; `RuntimeCaps.slash_commands`. Every new field is optional: a core before MR.4 and MR.5 sends none, and the window works as before.
- **`call` and `call_observed` are steps** (`src/state.ts`), as a `tool_use` is: in the run of steps that ends the conversation, under the call id; a sub-agent's call (`agent`) is a sub-agent's step. The step keeps the core's action (`Step.action`) and, from a `call_observed`, the mark `observed` (the step §8.5 marks 「未经询问」, drawn by WR3). A `call_observed` for a call whose step is there marks that step. Its approval, decision and result find it by the call id, the turn's end stops it spinning (QA F8), and the working line names it, as for a `tool_use`. The call id is the runtime's: only a step of that name answers, never what every object inherits (W7).
- **A class the window does not know is `other`.** The reducer keeps every action with a class it knows (`knownAction`): on steps, and on the approvals it keeps (`Approval`: the event, its action's class narrowed). The class is matched exactly, so `constructor`, `__proto__` or `Read` is no class; the rest of the action and the raw call stay as the core sent them.
- **The generic part list** (`src/call.ts`). `describeCall` takes the call's action in `CallExtra`; when its class is one the window does not know, or `other`, the card shows every field of the input whatever the tool is called, as for a tool it does not know (§8.5's `other`). A known class, or no action, goes by the tool as before; WR3 draws by class and facets. `ACTION_CLASSES`, `actionClass` and `knownAction` live here, with no runtime import, so the reducer and the tests load them without the catalogs; `CLASSES` in `src/runtimes.ts` is the same list.
- **`capsView`** (`src/runtimes.ts`): which of a task's controls its runtime offers, by §2.4's table, before the model and the role narrow them as they do today: the effort levels it takes; a thinking-off control, or instead an "off" level at the bottom of effort's where thinking and effort are one knob (`thinking.coupled`, pi), never both; the web switch (either web class not `off`); fast mode; ultracode; the question card; the interrupt note's receipt; the model switch; the context ring and 「立即压缩」 (only in the ring's popover); the background tray and its stop button (only on a tray); the plain-text hint for "/" and "@". A task without `runtime_caps` (a core before MR.5, a task stored before it) gets `TODAY_CONTROLS`: step 5's controls, which have no 「立即压缩」. A field the window does not know is not read, a missing one is not supported, an effort level it does not know is left out, and a coverage level it does not know reads as `observe` as the strip reads it (`levelOf`, now shared with `coverageCells`). Claude Code's declared capabilities give exactly `TODAY_CONTROLS`. No view reads it yet: WR4 wires it into the composer, the dock, the tray and the inspector.

### The contract WR2 reads (for MR.4, MR.5 and the integration pass)

- **The agent events `call` and `call_observed`**: `{kind, call_id, tool, input, agent?: {id, kind?}, hints?, action?, runtime?, map?}`, the raw call as the runtime sent it. One `call` per call id; a `call_observed` stands alone or follows the `call` of the same id. The call's result stays `tool_result {tool_use_id: <call id>, is_error, preview}`, and a turn's end stays today's `result`: the window's `result` is the turn line, so §3.5's `result` and `turn_end` reach the window in today's shapes (§10.1 item 5). Its approval and decision stay `permission` and `permission_resolved`, with the call id as `tool_use_id`.
- **`action`**: `{class, target?, facets?, unrecognized?, malformed?, escapes?, label?}`; `facets` as §1.2's `Facets` serializes (empty fields as `null` and `[]`, or left out); `label` a registry text as WR1's (`{data: {"zh-CN", "en"}}` for a map's own words, `{key}` for a catalog key). On `permission` and `permission_resolved` beside `tool`, `input` and `target`, with `runtime` (the registry id) and `map` (`<id>@<first 12 hex digits>`) at the event's top level; on `call` and `call_observed` the same. A class outside §1.1 is drawn as `other`.
- **`TaskInfo.runtime`** (the registry id) and **`TaskInfo.runtime_caps`**, the effective capabilities in §2.1's record shape: the window reads the fields `RuntimeCaps` names, `slash_commands` among them, and no other.

### What later milestones need to know

- **MR.4**: with the shapes above, a Claude Code task's steps, cards and decisions need no window change when the core sends `call` with the action, as long as `tool_result` and the turn's `result` keep today's shapes. `tests/run-info.test.mjs` pins `paths: string[]; diff: string | null; truncated: boolean;` on one line of `PermissionEvent`; the new fields are on lines of their own.
- **WR3**: `Step.action` (its class known) and `Step.observed`; `Approval.action`; `describeCall(tool, input, { diff, truncated, action })`: `Approval.tsx` passes no action yet, so every card still goes by the tool until WR3 passes it and draws by class. `ACTION_CLASSES`, `actionClass` and `knownAction` are in `src/call.ts`; the facet types are in `src/api.ts`, which WR3's list does not name. A resolved event's class is `action.class`. Agent rows (`AgentAct`, `src/controls.ts`) keep no class yet.
- **WR4**: `capsView(task.runtime_caps)` offers each control as §2.4 says, to be narrowed by the model's capabilities as today; `effortOff` is pi's coupled chip's lowest level (「关闭思考」); `TODAY_CONTROLS` is what a task without capabilities keeps.
- **MR.5**: `TaskInfo.runtime_caps` as above; no view reads it before WR4.
- **A milestone that may edit `src/App.tsx`**: the status bar overflows at 1280×720 in English while a question waits (its spend cut by 17 px at `question` and `hostileq`), on the tree before WR2 as well; WR1's agent item is one of its items. WR2 may not edit `App.tsx`.

### Deviations

1. **`src/api.ts` defines the whole action contract**, beyond the optional fields WR2 names: `Action` with `Facets`, `ActionTarget`, `EditFacet`, `CellFacet` and `TargetChange` (§1.2, §1.3), since WR3 draws its cards by facets and its list has no `src/api.ts`. Also `RuntimeCaps.slash_commands`, which `capsView`'s plain-text hint reads and WR1's type lacked.
2. **`capsView` is a task's controls**, as WR2's text says. WR1's deviation 11 called its `capsGrid` §8.9's `capsView`; `capsGrid` stays the Agents page's grid under its own name.
3. **`permission_resolved`**: §1.5 has it gain `action`, `runtime` and `map`, §8.5 `class`. The window reads one shape on both events: `action`, whose class is §8.5's `class`.
4. **`other` gets the generic part list too.** WR2's text names a class the window does not know; such a class is drawn as `other` (§8.1), and `other` shows every field (§8.5), so the card is the same for both.
5. **The class list moved to `src/call.ts`** (`ACTION_CLASSES`), which the reducer and the cards load without the catalogs; `CLASSES` in `src/runtimes.ts` is the same list, so its uses and tests are unchanged. `src/runtimes.ts` now also imports `src/call.ts` and `src/controls.ts` at run time (both pure), so the header comment of `tests/runtimes.test.mjs` (not WR2's to edit) names two modules too few; Node still loads it directly.
6. **The approvals the window keeps are typed `Approval`** (`src/state.ts`): the event with its action's class narrowed. The views typed with `PermissionEvent` take it unchanged.
7. **No mock state and no layout view of the new events**: `src/dev/mock.ts` and `tests/ui-layout.mjs` are not WR2's (WR3 adds `observedstep`). The window was checked on the mock instead: a scratch script (outside the tree) replayed a `call` with its result, a `call_observed`, a call of a class the window does not know with its approval, and a sub-agent's call into the live task through `adeMock.replay` (Baseline).

### Answers to the open facts

WR2 settles none of E1 to E19: they are facts about the runtimes and the core, which the window does not touch.

### Tests

- `tests/ui-state.test.mjs`: **4** new tests: `call` and `call_observed` as steps (one run with a `tool_use`, the raw call and its class, the mark, the approval, decision and result by the call id, a sub-agent's step, a `call_observed` that marks the step its call has, the turn's end, the counts, call ids named like what every object inherits); a class the window does not know kept as `other` on steps and approvals, every class of the vocabulary kept, the raw call, runtime and map as sent, none where none came; the card of a class it does not know or `other` showing every field whatever the tool, a known class or none by the tool; a task keeping `runtime` and `runtime_caps`. **74/74**.
- `tests/controls.test.mjs`: **3** new tests on `capsView`: no capabilities give today's controls and Claude Code's declared ones the same; each control of §2.4's table for pi and OpenCode, the thinking pair, the web switch, the stop button, 「立即压缩」, the model switch and the question card; fields and values the window does not know, missing fields, effort levels out of order or unknown. **80/80**.
- No existing test changed. `tests/controls.test.mjs` gains one import line (`capsView`, `TODAY_CONTROLS` from `src/runtimes.ts`) and a clause in its header comment saying so.

**Mutation proofs** (each rule taken out in place, the test file run, the file restored byte for byte and its sha256 compared): **17 of 17 caught**.

| Rule taken out | Caught by |
|---|---|
| `call` and `call_observed` are drawn as steps | ui-state "call and call_observed are steps …", "a class the window does not know …" |
| a step keeps its action with a class the window knows | ui-state "a class the window does not know …" |
| an approval keeps its action with a class the window knows | ui-state "a class the window does not know …" |
| a `call_observed` marks the step its call already has | ui-state "call and call_observed are steps …" |
| a call that ran without a request is marked | ui-state "call and call_observed are steps …" |
| a sub-agent's call is a sub-agent's step | ui-state "call and call_observed are steps …" |
| a call id named like what every object inherits is that call's step (W7) | ui-state "call and call_observed are steps …" |
| a card of a class the window does not know shows every field | ui-state "a card of a class the window does not know …" |
| a class is matched exactly against the vocabulary | ui-state "a class the window does not know …", "a card of a class …" |
| a task without runtime capabilities offers today's controls | controls "capsView: a task that carries no runtime capabilities …" |
| today's controls have no 「立即压缩」 | controls "capsView: a task that carries no …", "capsView: a capability field …" |
| coupled thinking is no separate thinking control | controls "capsView: each control of §2.4's table …" |
| the web switch while either web class can occur | controls "capsView: each control …", "capsView: a capability field …" |
| an effort level the window does not know is left out, lowest first | controls "capsView: a capability field …" |
| the tray's stop button only on a tray | controls "capsView: each control …" |
| 「立即压缩」 only in the context ring's popover | controls "capsView: each control …" |
| a missing capability is not supported (the model switch needs its field) | controls "capsView: a capability field …" |

### Baseline

§12.4 for what exists so far, on the tree of 2026-12-24 afternoon. WR2's code was final at 15:30. MR.1 started in the same tree at about 16:15 (it took the SDK's native binary out of `agent-host/node_modules` and added `crates/ade-core/src/runtimes.rs` and `runtimes/claude-code.json`); the cargo and e2e runs below (15:20 to 15:35) came before that, the last `npm test` after it.

| Step | Result |
|---|---|
| `cargo test -q -j 1 --workspace -- --test-threads=1` (cargo lock) | ade-core 352 passed, 1 ignored (641 s); ade-headless 10 passed; secure-ade 7 passed. WR2 changed no Rust |
| `npm --prefix agent-host run typecheck`; `npx tsc --noEmit -p tsconfig.json` | both clean (the second again on the final tree) |
| `npm test` | at 15:19, before the last one-line change: 276 tests, 275 pass, **1 fails**, the same as WR1's: `run-info.test.mjs` "the window calls only commands the shell registers": "list_runtimes is not registered in src-tauri" (MR.1 registers the runtime commands). On the final tree at 16:33: 276 tests, 273 pass, **3 fail, none WR2's**: that one, and two of `host-framing.test.mjs` ("a config that carries U+2028 …", "a control that arrives is answered once …"), whose agent host no longer starts since MR.1 moved the binary ("Native CLI binary for win32-x64 not found … or set options.pathToClaudeCodeExecutable"; MR.1 passes the pin). The 7 new tests pass |
| `npm run build` | built, on the final tree (the existing warning about a chunk over 500 kB); neither the mock nor a gallery is in `dist` |
| e2e (cargo lock, each with its own scratch folder, `ADE_DATA_DIR` a scratch folder) | fake-model 10/10, openai 14/14, memory 15/15, plan 19/19, escapes 17/17, pipeline 38/38, controls 48/48. `tests/e2e-runtimes.ps1` is MR.1's and does not exist yet |
| layout check, local, on the final tree (browser lock, the owner's dev server on 5173) | the self-test reports every known-bad fixture and passes the sound one. The 32 views WR2's changes reach (a task's conversation and steps, the approval cards, the task controls around steps, the hostile-text views, a stage's approvals, Home beside the inspector, the Agents page's coverage strip: `task`, `taskstep`, `net`, `audit`, `taskended`, `approvals`, `approvalslong`, `approvalsproto`, `approvalsbad`, `approvalslongkey`, `approvalsstage`, `taskdock`, `question`, `workflow`, `wfask`, `tray`, `traywf`, `think`, `paused`, `budget`, `apierror`, `hostileq`, `hostilewf`, `hostilewfask`, `hostilethink`, `hostiletray`, `runasks`, `runbidi`, `home`, `homepin`, `agentdetail`, `agentspartial`) at 1080×660, 1280×720 and 1440×900: zh-CN 96 states and 102 behaviour checks, **no finding**; en 96 states and 102 behaviour checks, **one finding, not WR2's**: the status bar's last item (the spend) cut by 17 px at `question` and `hostileq` at 1280×720, where a question waits; the pre-WR2 files show the same finding on the build server (next rows). Information only: truncated 11 and 12; page errors 0 (and the 12 `approvalsbad` causes on purpose). The crawl of `task`, `taskstep`, `approvals`, `taskdock` and `agentdetail` at 1280×720: 254 states, 249 clicks, 8 behaviour checks, no finding |
| the core's new events in the window, on the mock (scratch script, browser lock) | a `call` with its result, a `call_observed`, a call of a class the window does not know with its approval, and a sub-agent's call, replayed into the live task: each drawn as a step (the unknown class's approval in the conversation and in the inspector, the sub-agent's call tagged), at the three sizes in both languages; findings: truncation only (information); page errors 0. I looked at the pictures |
| `tests/ui-keys.mjs`, local | **34/34** |
| layout check, build server | every view (158) at 1080×660, on the tree copied at 15:21 (before `own()` in `withCall`): zh-CN 159 states, 70 behaviour checks; en 160 states, 70 behaviour checks. Findings only in step 5's tray views: `traywf` and `hostiletray` in both languages, `tray` once in en. The three tray views with the WR2 files and the pre-WR2 files in turn, three times in each language: all twelve runs clean. A first comparison that ran all six WR2 runs before all six pre-WR2 runs failed the WR2 runs and passed the others; in turn they do not differ, so the server's tray failures follow when they run (WR1 saw them on the pre-WR1 tree too), not WR2. `question` and `hostileq` at 1280×720 in en, the two in turn three times: the same `cut` every time on both |
| hidden characters (`scan-hidden-src.cjs`) | 0 raw hidden code points (157 files, MR.1's two new ones among them) |

### Not verified

- **Against the real core.** MR.4 and MR.5 are not built (MR.1 is under way, MR.2 and MR.3 not built): every new event and field was exercised in the unit tests and on the mock only, and the shapes above are WR2's reading of §1.3, §1.5, §2.1, §3.5 and §8.5 for MR.4 and MR.5 to send.
- **The real window (Tauri).** The pages ran in Chrome on the mock.
- **What draws the new state.** No view reads `Step.action`, `Step.observed`, `Approval.action` or `capsView` yet (WR3, WR4): until then a `call` step and its card are drawn by the tool's name, as a `tool_use`'s are, and a task's controls are today's.
- **The baseline is not green, for MR.1's reasons**: `npm test` fails `run-info.test.mjs` until MR.1 registers its commands, and, on the final tree, two host-framing tests while MR.1's move of the binary is under way (Baseline). The e2e suites and cargo test ran before that move and were not run again: they would build MR.1's unfinished core and start the same agent host.

---

## MR.1 The user's own Claude Code

Built on 2026-12-24 on the core track, after MR.0, beside WR2's end (WR1 and WR2 are the window's side of this contract; neither file list overlaps MR.1's but for `docs/runtime-notes.md`). E1 and E2 held (MR.0), so MR.1 shipped. The owner's answers: Q6 (only pi and OpenCode installed; Claude Code's pin is the 2.1.353 binary that was in the agent host's SDK install; no official install and no npm `stable` pin: the official-install e2e pass is skipped, see Not verified), Q1 (no claude.ai sign-in: Claude Code runs in gateway mode on the app's model services), Q2 to Q5 and Q7 to Q10 at the spec's defaults. Every file changed was backed up before its first edit (`docs/runtime-notes.md` before WR2 appended its section).

### What was built

**Files.** New: `crates/ade-core/src/runtimes.rs`, `crates/ade-core/runtimes/claude-code.json`, `tests/runtimes/claude-code/2.1.353/claude.exe` (moved), `tests/e2e-runtimes.ps1`. Changed: `crates/ade-core/Cargo.toml` (`semver = "1"`; `Cargo.lock` follows: semver 1.0.28 was already locked through Tauri's tree, nothing was downloaded), `crates/ade-core/src/lib.rs`, `crates/ade-core/messages.json`, `crates/ade-core/src/bin/ade-headless.rs`, `src-tauri/src/main.rs`, `agent-host/main.ts`, `agent-host/package.json`, `tests/probe-{controls-a,controls-b,controls-usage,gate-escapes,permission-path,sdk-behavior}.mjs`, the seven `tests/e2e-*.ps1`, `README.md`, and, outside the list, `tests/host-framing.test.mjs` (deviation 1). `agent-host/package-lock.json` is unchanged (below).

- **The registry** (`runtimes.rs`, §4.1 to §4.3). An entry's fields for MR.1 (§4.2 without `capabilities`, `tools` and `controls`, which are read as written and get their rules in MR.4 and MR.5), and the field rules for them: the schema, the id, a name, the monogram, `v2` with an adapter and `acp` without, the auth modes and `prefer`, the gateway formats the gateway serves (`GATEWAY_FORMATS`), isolation per offered mode, the version rule (exactly one of `from: package_json` and `args` with a `pattern`), a semver range (crate `semver`) and tested versions, or an opaque scheme without a range, each detect and runner rule of one kind, each method `{args}` or `{shell, command}` (an install also a `link`), unique method ids and one update per install source, `https://` for every URL the core may open, `overrides` naming the entry's own id. `Registry::load` reads the built-in entries (`BUILTIN`, compiled in) and `<data_dir>/runtimes/*.json` by file name (the status cache is no entry); an override replaces its built-in in place (「已修改」), an entry that breaks a rule or takes a used id is not loaded and becomes `runtime.entry_invalid {file, detail}`, audited once per start (`runtime_entry_invalid`) and listed by `list_runtime_problems`.
- **Placeholders** (§4.2): `{name}` of `PLACEHOLDERS` from the use, `%NAME%` from the process, then `HKCU\Environment`. A variable that is not set, or a placeholder the use does not give, skips the rule or method; other braces stay as written (a PowerShell script block).
- **Detection** (§11.1). `Sys` is what detection sees: variables, PATH (the process's, then the user's and the machine's from the registry, read with `RegGetValueW`, declared in `runtimes.rs` as `job.rs` declares its own: no new windows-sys feature), PATHEXT, `npm prefix -g` through `cmd.exe /d /s /c` when `npm.cmd` is on PATH (once per detection; that `npm.cmd` by its full path, from its own folder, so an `npm.cmd` in the core's current folder is never the one run), and the app's Node. The rules: `path`, `pointer` (`{content}` from the file, which may not leave its folder), `npm` and `npm_bin` (the package confirmed by its `package.json` name; an `.exe` without `MZ` is npm's placeholder; a `.js` runs on its runner), `on_path` (an `.exe` only: a lone `.cmd` launcher is not taken). The program the user chose (`<data_dir>/settings.json` `runtime_paths`) is first; one program once. Runners (`path`, `on_path` with a minimum version, `app`) in order. Versions: `package.json`, or the program run once with the rule's arguments (hidden, the core's environment, 20 s at most), its output matched by the rule's `pattern`. `Pattern` is a small regular-expression subset (anchors, classes, quantifiers, one group): enough for a version line, and anything else is refused when the entry loads (no new crate). The cache (`<data_dir>/runtimes/status.json`) keeps each version read by program file, time and size (of the file a link points to, E13), so an unchanged program is never run again, and each runtime's last probe by program, version and file time. The account label is not written there.
- **Versions and ranges**: in the range and tested passes; in the range and not tested (newer or older than the tested ones, so the `stable` channel is not refused, §5.1) is a note (`runtime.version_untested`); below is `runtime.version_low {min}`, above `runtime.version_high {max}`, and newer than tested under `newer: block` is `version_high` with the newest tested version.
- **The doctor** (§11.2). Rows in §11.2's order: `found` (or `runtime.not_found`, `runtime.npm_placeholder`), `version` (a program that does not answer as the entry reads it is `runtime.chosen_invalid` with its output), `launch`, `handshake` and `spend` from the last probe of this very program, version and file time, then `sign_in` and `models` in gateway mode (a model service of the app that works with the runtime's formats: every ready one, since the gateway translates OpenAI format; `runtime.no_service`, `runtime.no_models`). `ready` is every row passed or noted. The evidence is data: the version's output, the program's path, and the probe's facts as compact JSON (`{"ms", "version", "models", "api_key_source", "api_provider"}`).
- **The probe** (§11.2, D25). Today's agent host in probe mode (the config line's `probe` and `exe`, §3.8) on the program in use, in its Job like a task, with a gateway token registered for a provider no service has, so any model request is refused and counted from the gateway's events (`probe_calls`, the `spend` row: `runtime.probe_spent`). `launch` passes when the host says `ready` (else `runtime.launch_failed` with its words), `handshake` when its probe answer comes within `PROBE_WAIT` (90 s; else `runtime.handshake_failed` with the runtime's own words, a managed-settings refusal among them, E16). The Job is ended after, the scratch folder removed, the probe audited (`runtime_probe`). One probe at a time. It runs on 「重新检查」 (`check_runtime`, which reads the registry again first), after an install console closes, and at a task's start for a version the kit did not test (D11, D30). A task's own first answer (its session's report, `caps`) records `launch` and `handshake` for its program (D25), so a version change found at a task's start costs no probe of its own when the version is tested.
- **A task starts only on a ready Claude Code** (`Core::task_runtime`, called in `create_task_inner` after the manifest checks, for plain tasks and pipeline stages alike): detection runs again when the program's file changed since the last check (native installs update themselves) or nothing was found; a runtime that is not ready, or an untested version whose probe failed, refuses with `runtime.none_ready` before any folder, token or process of the task exists. `spawn_host` puts the program on the config line (`exe`); `task_created` audits `runtime`, `runtime_version` and `runtime_exe`.
- **Install plans and the console** (§11.3). `install_plan`, `update_plan` (the method of the program's install source: native `claude update`, WinGet's `winget upgrade` with `busy_blocks`, npm's install again), `login_plan` and `setup_plan` give each method its exact command, placeholders filled, `sha256` of shell and command (`command_sha256`), label (`METHOD_LABELS`, else the program's own command line, as the mock has it), source, docs, publisher, changes, needs, auto-update and interactive. `run_install`, `run_update`, `run_login` and `run_setup` run only a command whose hash the plan shows now (`runtime.install_hash` otherwise, before anything opens). The console is opened with `CreateProcessW` directly: `CREATE_NEW_CONSOLE`, no `STARTF_USESTDHANDLES` (Rust's `Command` always sets it), no inherited handles, outside every Job, in the user's profile folder, with the app's environment and PATH read again from the machine's and the user's `Environment` keys (`console_env`). It runs `powershell.exe -NoLogo -NoProfile -EncodedCommand <wrapper>` (Windows' own); the wrapper shows the command, runs it in a child (`cmd.exe /d /s /c "<command>"`, or `powershell.exe -EncodedCommand <command>`, both from Windows' own folder), writes the child's exit code to `<data_dir>/runtimes/install-<id>.exit`, and waits for Enter under the window's `done_line`. While it is open, detection runs every `INSTALL_POLL` (2 s; `npm prefix -g` once per console) and the window hears `runtime_install` (`waiting`, `found` once the program appears or its version changes, `closed` with the exit code); after it, detection and the probe. Audited: `runtime_install` (runtime, op, method, `command_sha256`, shell, pid) and `runtime_install_closed` (exit code).
- **The commands** (lib.rs, `src-tauri/src/main.rs`): §11.2's and §11.3's, and those WR1's contract adds: `list_runtimes`, `list_runtime_problems`, `check_runtime`, `choose_runtime_path` (returns nothing; refuses a file that is not this runtime's program with `runtime.chosen_invalid`), `set_default_runtime` (scope `app`), `import_runtime` (checked by the field rules, copied as `runtimes/entry-<id>.json`), `remove_runtime` (user entries only), `list_acp_agents`, `add_acp_agent`, `reveal_runtime` (Explorer with the program selected), `open_runtime_docs` (an `https://` page in the user's browser), `install_plan`, `update_plan`, `login_plan`, `setup_plan`, `run_install`, `run_update`, `run_login`, `run_setup`. Refusals are `Msg` objects. `UiEvent::Runtimes {statuses}` after every change and `UiEvent::RuntimeInstall {runtime, state, exit_code}` for each console; `Status.default_runtime`. `create_task` became an async command: it may read the program's version or probe first. The status's fields are WR1's contract (`compat`, `installable`, `update`, `login`, `isolation` with `skips`, `side_hosts`, `user_entry`); `caps` is null until MR.5 and `models` empty until own login (MR.6).
- **`ade-headless runtimes`** `[--json] [--check <id>]`, `--problems`, `--plan <id>`, `--install <id> <method> --done-line <text> [--sha256 <hash>] [--background]` (the console minimized and not in front: the e2e script's harmless commands).
- **The agent host** (`agent-host/main.ts`): `pathToClaudeCodeExecutable` from the config line's `exe`, with `settingsDelivery: 'initialize'` and `persistSession: false` (D11, §5.1); the probe mode (§5.1 "Probe"): a prompt stream that yields nothing, `initializationResult()` and `accountInfo()`, then `{type:"probe", version, models, account: {apiKeySource, apiProvider}}` (no account label leaves the host) and exit; `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1` for the probe only, so a refusal at startup comes as Claude Code's own words (MR.0's note on E16); a failure is a `fatal` with its message.
- **`agent-host/package.json`**: the `setup` script, `npm ci --omit=optional`, and the description say how the host is installed. `package-lock.json` keeps every platform's optional package, as npm writes it whatever is omitted; `npm ci --omit=optional` leaves it as it is (sha256 `9509582d…aa2906f` before and after).

### The move of Claude Code 2.1.353 (§0.7, §11.7)

`agent-host/node_modules/@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe` was moved to `tests/runtimes/claude-code/2.1.353/claude.exe` (a rename on the same volume), then the SDK was installed again with `npm ci --omit=optional --offline --no-audit --no-fund` from npm's cache (107 packages; nothing was fetched; a trial in a scratch copy first gave the same tree). sha256 of the program, before and after: `133e0a0bcd1da2ce0184474e050d8976e76b8697e499b46b537adb4af905c9db` both (326,468,768 bytes; `2.1.353 (Claude Code)`). Every file of `agent-host/` was hashed before the move and after the reinstall: 9,195 files before, 9,191 after; the lists (`sha256sum` lines, kept in the session's scratch folder) are themselves `8f56f5e5…1fce51` and `1a14abe8…1e6893`. They differ in exactly five lines: the four files of `@anthropic-ai/claude-agent-sdk-win32-x64` (`LICENSE.md` `8ce94b94…`, `README.md` `79e897bd…`, `claude.exe` `133e0a0b…`, `package.json` `f35faf61…`) are gone, and npm's own record `node_modules/.package-lock.json` changed (`29635e55…` → `ab8b59ac…`). The host's own files were unchanged by the move: `main.ts` `2de10017…` and `package.json` `081a5fe1…` were edited afterwards (now `93c73f9a…` and `641933c9…`), `background.ts`, `controls.ts`, `submit-schema.ts`, `tsconfig.json` and `package-lock.json` keep their sums.

### The SDK options in use and the versions they need (the range's lower bound)

From `sdk.d.ts` of `@anthropic-ai/claude-agent-sdk` 0.3.353, for every option `main.ts` passes and every `Query` method it calls:

| Option or method | Where | Minimum Claude Code the typings state |
|---|---|---|
| `settingsDelivery: 'initialize'` (new in MR.1) | `run`, the probe | **2.1.327** ("an older one exits at startup with an unknown-option error") |
| `mcpServers` (`createSdkMcpServer`), delivered `'initialize'` by default | `run` | 2.1.326 ("An older one started through `pathToClaudeCodeExecutable` … fails at startup") |
| `pathToClaudeCodeExecutable`, `persistSession: false` (new) | `run`, the probe | none stated |
| `cwd`, `model`, `env`, `settingSources: []`, `permissionMode`, `abortController`, `disallowedTools`, `effort`, `thinking`, `settings`, `maxTurns`, `maxBudgetUsd`, `systemPrompt` (preset, `append`), `stderr`, `canUseTool` | `run` | none stated |
| `hooks.PreToolUse` with `onFailure: 'block'` | `run` | none stated; feature-detected: a CLI that does not honour it lacks `hook_on_failure_supported`, and the SDK refuses the session |
| `initializationResult()` (`models`, `claude_code_version`), `accountInfo()` | the probe; `run` (`models`) | none stated; `claude_code_version` is absent on older CLIs (the evidence then has none) |
| `interrupt()` (its receipt), `applyFlagSettings`, `setModel`, `stopTask`, `getContextUsage`, `getSettings` | the controls | none stated; the receipt is feature-detected (`interrupt_receipt_v1`; older CLIs answer without `still_queued`) and `getSettings` is looked for before it is called |
| not used: `verbatimPrompts` (2.1.248), `pluginDelivery: 'initialize'` (2.1.261) | — | — |

The highest stated minimum among the options in use is **2.1.327**, so `compat.range` stays `>=2.1.327, <3.0.0` (D.1, W2).

### What later milestones need to know

- **MR.2** moves `agent-host/` to `adapters/claude-code/` (under §0.7) with `node_modules` as it now is: no `claude-agent-sdk-win32-x64`; its `setup` script and the README's `npm --prefix agent-host run setup` move with it. The probe's config line (`probe`, `exe`) becomes `init {mode: "probe"}` and `init.runtime.exe` (§3.8); `Core::probe` and `probe_host` are where the v2 probe goes, and `HOST_RUNTIME` gives way to every `v2` entry's `adapter` (the entry's `adapter` field is checked but not used in MR.1: the core still starts `CoreConfig.agent_host`). The probe's handshake evidence names the fields a v2 `ready` carries (version, models).
- **MR.4/MR.5** read `capabilities`, `tools` and `controls`: the loader keeps them as JSON (`Entry::capabilities`, `tools`, `controls`); `check` is where their field rules go, and `RuntimeStatus.caps` is null until then.
- **MR.6**: `set_default_runtime` takes scope `app` only (`DefaultScope`), and the app default is stored but no task is resolved through it: `create_task` runs on `HOST_RUNTIME`. `<data_dir>/settings.json` keeps keys it does not know, for MR.6's. `auth.own_login` is read as JSON. The tasks' gate is `Core::task_runtime`.
- **MR.7, MR.8**: detection already has the rules and runners pi and OpenCode need (`pointer`, `npm`, `npm_bin` with a `.js` or an `.exe`, runners in order), and `login_plan` fills `{provider}`. MR.0's pins of pi and OpenCode stay in `test-runtimes\`. The probe starts only `HOST_RUNTIME`'s host until MR.2.
- **The rust tests**: in test builds the core sees an empty machine (`Sys::empty`) and names the test pin as the user's choice (`test_pin`, unless the data folder is in `NO_TEST_PIN`), so every task-starting test of lib.rs and runs.rs needs `tests/runtimes/claude-code/2.1.353/claude.exe` (deviation 2). ade-headless's tests and the e2e scripts write the test entry themselves (`settings.json`).
- **gui-smoke** (`tests/gui-smoke.mjs`, not MR.1's): its scratch data folder needs the same test entry before its task steps can start a task.

### Deviations

1. **`tests/host-framing.test.mjs` changed, though MR.1's list does not name it.** F36, which the list cites for the probes, counts it with them ("six probes and one test load the SDK"): without the bundled binary its two configs fail at `query()` ("Native CLI binary for win32-x64 not found"); they now name the pin (`exe`). One test was added there for the probe mode (below).
2. **Rust test builds name the pin themselves.** `runs.rs` (not MR.1's) starts stage tasks through `create_task_inner` in its fixtures, which a missing runtime would now refuse; so under `cfg(test)` the core's detection sees an empty machine and the test pin as the user's choice (as the e2e scripts' entries name it), and `NO_TEST_PIN` (as `JOB_REFUSED_FOR` does for Jobs) lets a test see no program at all. Production code reads the machine.
3. **D.1 gains one detect rule**: `%LOCALAPPDATA%\Microsoft\WinGet\Links\claude.exe` (`source: winget`) before `on_path`, from MR.0's answer to E13, so a WinGet install is known by its source and gets WinGet's update method and `busy_blocks` (through `on_path` alone it would read as `path`, with no update).
4. **`isolation.<mode>.skips`** joins the entry format: WR1's contract sends `isolation: [{mode, loads, skips}]` for §8.6's own sentence (「这里不加载你的 …」), and the core has no other source for what stays out. Claude Code's gateway profile skips `sign_in`, `settings`, `hooks`, `mcp`, `skills`, `commands`, `context_files`; a part in both lists is refused.
5. **One wrapper for both shells.** §11.3 has a PowerShell wrapper and "for `cmd`, `cmd.exe /d` with the same three steps". The wrapper is the same PowerShell command for both, and its child is `cmd.exe /d /s /c "<command>"` for a cmd method (npm and launcher commands still run through `cmd.exe`, W27): one wrapper to show, run, record the code and wait, without cmd's quoting of the shown text and its `%errorlevel%` expansion. A PowerShell method's child gets the command as `-EncodedCommand` (the same command as `-Command`, without quoting).
6. **An untested version is probed at the task's start** when no handshake has passed for it (D11, D30), so its first task waits for one probe; a tested version needs none (the task's own answer is its handshake, §11.2).
7. **The probe starts only Claude Code** (`HOST_RUNTIME`) in MR.1: other entries show detection's rows, and the Agents page keeps asking for a probe it cannot have until MR.2.
8. **No ACP catalogue yet** (MR.8's file): `list_acp_agents` is empty and `add_acp_agent` refuses with `runtime.not_found`.
9. **`task.ctl.failed {detail}`** (「修改没有生效：…」) is reused for a settings file or an entry that could not be written and a console that could not be opened; Appendix A has no code of its own for them.
10. **The core's `update_plan` is `runtime_update_plan`**: `Core::update_plan` already updates a project's plan. The Tauri command keeps §11.3's name.
11. **The spend row is recorded whenever the host started**, also when the handshake failed: what it sent is checked all the same (the window shows the row only when it fails).
12. **WR1's `found` for an update** is a change of the program's version (WR1's mock says an install or an update "finds the program").
13. **`--omit=optional` lives in a `setup` script**, since npm reads no `omit` from `package.json`, and the lock file does not change (above).
14. **The probes take the pin from the entry**: `CLAUDE_EXE` is `tests/runtimes/<id>/<compat.tested[0]>/claude.exe` read from `claude-code.json`, or `ADE_CLAUDE_EXE`; the e2e scripts and `host-framing.test.mjs` read it the same way, so no version is written into them.

### Answers to the open facts

MR.1 settles none of E1 to E19 that MR.0 left open; it applies MR.0's answers. E1 is now production: the SDK is installed without its binary and every task and probe runs the program detection found. E2 is the doctor's probe (no prompt, `initializationResult` and `accountInfo`; the gateway saw no request in the e2e run). E13: the WinGet rule (deviation 3); WinGet's layout is still not verified on a machine with WinGet. E16: the probe sets `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1`, and a refusal reaches the `handshake` row as Claude Code's words (a fake refusal in the lib test); a real managed-settings refusal was not provoked (it needs a system change).

### Tests

- **`runtimes.rs`**: **16** tests, §12.3's list and more: `entry_rules` (every field rule of MR.1's fields broken once, and the acp and opaque forms whole), `user_entries_load_by_file_name` (order, an override in place, a used id, a broken file, a rule broken, the status cache no entry), `placeholders`, `version_patterns` (the two patterns of D.1 and D.3, and every form refused), `versions_and_ranges` (tested, untested newer and older, below, above, a pre-release, `newer: block`, an opaque scheme, the rows' codes and evidence), `detect_rules` (over a scratch tree: the user's choice first, `path`, an unset variable, `pointer`, the npm prefix, `npm_bin` with a `.js` and an `.exe`, npm's placeholder, an impostor package refused, PATH with PATHEXT after a lone `.cmd`, a lone `.cmd` refused, one program once, the doctor's rows of a placeholder and of nothing found), `runners_in_order`, `status_cache_by_file_time`, `update_method_by_source`, `install_plan_offers_the_official_methods` (and the hash of the command shown, `shown`), `install_wrapper_reports_the_exit_code` (the real wrapper, its input piped: cmd's 7, PowerShell's 3, a quoted command), `install_path_read_from_the_registry` (the console's environment, and the registry read against .NET's), `npm_prefix_from_the_npm_on_path`, `status_rows_and_fields` (the window's shapes), `the_builtin_entries_load_in_their_order`, `settings_keep_what_they_do_not_know`.
- **lib.rs**: **8** tests on a core with a fake agent host (`RUNTIME_HOST`): `with_no_claude_code_a_task_refuses`, `a_task_runs_on_the_found_program_and_its_answer_is_the_handshake`, `the_probe_records_launch_handshake_and_spend` (ok, a model request, a refusal in the runtime's words, a host that ends without answering, ready again), `a_host_that_cannot_start_fails_the_launch`, `an_untested_version_runs_after_the_probe`, `install_runs_only_the_shown_command` (a harmless user entry: no break of the rule could install anything from a test), `choosing_the_program`, `user_entries_import_and_remove`. Every task-starting test of lib.rs and runs.rs now starts on the test pin (deviation 2).
- **`tests/host-framing.test.mjs`**: **1** new test, the probe mode on the real host and the pin: `ready` then `probe` with the version and models, exit 0, no account label, no request or connection to a fake gateway, and a prompt stream that yields nothing.
- **`tests/e2e-runtimes.ps1`** (new): **17** checks (Baseline).
- A scratch check, outside the tree, read the real core's output from that e2e run through WR1's own functions in `src/runtimes.ts`: **12/12** (Not verified).

**Changed tests, and why** (none weakened, no check removed):
- `tests/host-framing.test.mjs` "a config that carries U+2028 …" and "a control that arrives is answered once …": their configs name the pin (`exe`), since the SDK has no binary of its own (deviation 1).
- `ade-headless.rs` `messages_to_the_host_survive_any_line_reader`: its data folder gets the test entry naming the pin (a task starts only on a ready Claude Code); its checks are unchanged.
- The seven `tests/e2e-*.ps1`: each scratch data folder gets the test entry (`Set-TestPin`, `settings.json` `runtime_paths`); no check changed.
- The six `tests/probe-*.mjs`: `pathToClaudeCodeExecutable` is the pin (F36). `probe-gate-escapes.mjs` ran on it (its seven calls, the planted write refused at `canUseTool`).

**Mutation proofs** (each rule taken out in place, the test run, the file restored byte for byte, its sha256 compared): **15 of 15 caught**, at the second attempt for one.

| Rule taken out | Caught by |
|---|---|
| a task starts only on a ready Claude Code (`task_runtime`'s refusal) | lib "the_probe_records_launch_handshake_and_spend", "an_untested_version_runs_after_the_probe" |
| a model request in the probe fails the spend check | lib "the_probe_records_launch_handshake_and_spend" |
| a console runs only the hash of the command shown (`shown`) | runtimes "install_plan_offers_the_official_methods" |
| a rule naming an unset variable is skipped, not expanded to nothing | runtimes "placeholders" |
| npm's placeholder is no program | runtimes "detect_rules" |
| an npm package is confirmed by its `package.json` name | runtimes "detect_rules" |
| a lone `.cmd` on PATH is not taken | runtimes "detect_rules" |
| the console's PATH is read again from the registry | runtimes "install_path_read_from_the_registry" |
| the version range is checked | runtimes "versions_and_ranges" |
| an untested version runs after a probe (D30) | lib "an_untested_version_runs_after_the_probe" |
| a version is read again when the program's file changed | runtimes "status_cache_by_file_time" |
| a task's first answer is its runtime's handshake | lib "a_task_runs_on_the_found_program_and_its_answer_is_the_handshake" |
| the host runs the user's program (`pathToClaudeCodeExecutable`) | host-framing: the two task tests and the probe test |
| the probe sends no prompt | host-framing "the probe: …". **Not caught at first**: the host ends Claude Code as soon as it has answered, before a request a prompt started reaches the gateway, so a fake gateway saw none. The test now also holds the probe's prompt stream (it yields nothing); caught on the second run. The core's own spend check has the same limit for a request started in the last moments before the host ends; MR.0's E2 measured no request in 5 s on the real program |
| the probe ends after its answer | host-framing "the probe: …" (the host still running after 60 s) |

### Baseline

§12.4 for what exists so far, on the final tree of 2026-12-24 evening (WR2's final files in it). Heavy steps under the machine's locks; every core and e2e run had its own scratch data folder.

| Step | Result |
|---|---|
| `cargo test -q -j 1 --workspace -- --test-threads=1` (cargo lock) | ade-core **376 passed**, 1 ignored (675 s; 352 before MR.1: 16 tests of `runtimes.rs` and 8 of lib.rs are new); ade-headless 10 passed; secure-ade 7 passed; no warning. An earlier run on the tree before the last fixes (the probe's `checked_at`, `npm prefix -g` by its full path, the harmless entry of `install_runs_only_the_shown_command`) gave 375 and 1 ignored (684 s) |
| `npm --prefix agent-host run typecheck`; `npx tsc --noEmit -p tsconfig.json` | both clean |
| `npm test` | **277/277** (WR2's 276 and the new probe test): `run-info.test.mjs` "the window calls only commands the shell registers", red since WR1, passes; so do the two host-framing tests that failed while the binary was being moved (WR2's baseline) |
| `npm run build` | built (the existing warning about a chunk over 500 kB) |
| the seven e2e suites, on the pin through `pathToClaudeCodeExecutable` (cargo lock) | fake-model **10/10**, openai **14/14**, memory **15/15**, plan **19/19**, escapes **17/17**, pipeline **38/38**, controls **48/48**: the counts of step 5's final tree. The fake-model run's audit names the program (`runtime_exe` the pin, `runtime_version` 2.1.353) and its session reports `claude_code_version` 2.1.353; the SDK in `agent-host/node_modules` has no binary of its own |
| `tests/e2e-runtimes.ps1` (new, cargo lock) | **17/17**, about 10 s: nothing installed (not found, a task refused with `runtime.none_ready`, the plan's PowerShell installer with its source and folder and WinGet's command, nothing else), the native place in a scratch profile (the pin linked there) found first and its version read, an `.exe` on PATH found after a lone `.cmd` that is not taken, the native update, npm's placeholder (found, not a program, a task refused), a rule naming an unset variable skipped with a `claude.exe` in the driver's folder, the doctor on the pin (all seven rows pass in order, the program the test entry names, the probe's version, no model request, audited), the console for a harmless cmd and PowerShell command (minimized: the exit codes 7 and 3 written, the wrapper then waiting for Enter, `waiting` and `closed` with the code, audited with the command's hash) and a hash the plan did not show refused |
| `node tests/probe-runtimes.mjs --selftest` (MR.0's) | 37/37 |
| layout check | MR.1 touched no view, so it has no layout check of its own (WR1's and WR2's views were checked by them on the mock); the real core's output was read through the window's functions instead (Tests) |
| hidden characters (`scan-hidden-src.cjs`) | **0** raw hidden code points (158 files) |

No process the runs started was left: no `claude.exe` of the pin, no agent host, no console after the e2e run (checked after each).

### Not verified

- **One e2e pass on a Claude Code installed by its official installer**, and the npm `stable` tag's pin: skipped by the owner (Q6). So the native layout, the launcher and PATH of a real install, and `claude update` through the console were not exercised on a real install; detection of the native place was exercised over a scratch profile with the pin linked into it.
- **A real installer in the console**: only harmless commands ran there (`exit 7`, `exit 3`, minimized); the official commands were checked as data (the plan) and never run. The console opened in front (`Show::Normal`, what the app uses) was not watched by a person.
- **The real window (Tauri) against this core**: the Tauri commands compile and are registered (`run-info.test.mjs`), and the core's real output was read through WR1's own functions (a scratch check, 12/12: every field typed as the window reads it, the pills, the one fix, the doctor's rows, the first-run card, the plan's facts, a console's end and a refusal), but the window was not started on it: that is WR1's integration pass. `reveal_runtime` and `open_runtime_docs` (Explorer and the browser) were not run.
- **WinGet's layout** (E13) and **a managed-settings refusal of a version** (E16) on a real machine.
- **`npm ci --omit=optional` from the network**: it ran offline from npm's cache, with the same lock file.

## MR.2 Protocol v2 and the Claude adapter behind it

Built on 2026-12-24 on the core track, after MR.1 (the owner's answers as for MR.1: no claude.ai sign-in, Claude Code on API keys through the gateway; only pi and OpenCode installed, neither used here). No behaviour change: the core and the Claude Code adapter speak host protocol 2.0 (§3) where the core and the agent host spoke the line protocol of F2 and F3; the window gets the events it read before, in their shapes.

### What was built

**Files.** New: `docs/host-protocol-v2.md`, `crates/ade-core/protocol/host-v2.schema.json`, `adapters/shared/protocol.ts`, `adapters/shared/framing.ts`, `adapters/shared/requests.ts`, `adapters/claude-code/schema.ts`, `crates/ade-core/src/host.rs`, `crates/ade-core/src/prompt.rs`, `tests/adapter-framing.test.mjs` (from `tests/host-framing.test.mjs`, which is gone), `tests/fixtures/app-tools.json` (written by the core's test). Moved: `agent-host/` to `adapters/claude-code/`, with `node_modules` (below). Changed: `adapters/claude-code/main.ts`, `controls.ts`, `package.json`, `package-lock.json` (the package's name, twice); `adapters/claude-code/submit-schema.ts` is gone (the core sends every schema); `background.ts` and `tsconfig.json` are as they were. `crates/ade-core/src/lib.rs`, `runtimes.rs`, `taskctl.rs`, `pipeline.rs`, `runs.rs`, `msg.rs`, `bin/ade-headless.rs`, `crates/ade-core/messages.json`, `src-tauri/src/main.rs`, `tests/probe-{controls-a,controls-b,controls-usage,gate-escapes,permission-path,sdk-behavior,runtimes}.mjs` (the SDK's new path), `package.json` (the test line), `README.md`, and this section. Gone with the old test: `tests/fixtures/submit-caps.json`. Outside the list: one line of `tests/controls.test.mjs` (deviation 1). Every changed file was backed up before its first edit. The seven e2e scripts did not change.

- **The contract** (`docs/host-protocol-v2.md`): §3 copied as the spec says, with a last section, "2.0 as built", that says which parts each side uses today. **The schema** (`host-v2.schema.json`, JSON Schema 2020-12, the subset of keywords the two tests' small validators read): `CoreMessage` (init, user_message, command, stop, reply) and `AdapterMessage` (ready, event with every §3.5 kind, request with every §3.6 kind, cancel, the reply to a command, fatal). The core holds its own messages to it (`host::tests::the_cores_messages_fit_the_schema`: a stage task's `init` carrying all ten app tools the core has, the probe's, every command op it sends, every reply it writes; a broken one does not fit); `tests/adapter-framing.test.mjs` holds every message the real adapter writes to it, in a task and in a probe.
- **`host.rs`**: the v2 types and limits (the host limits moved here from lib.rs: `LINE_MAX`, `TEXT_CHARS`, `INPUT_BYTES`, the background and notice lengths), `Init` and its parts as types serialized in their field order, the writer (`line`: compact JSON, U+2028 and U+2029 escaped, LF), the reader (`read`: ready, event, request by kind, cancel, reply, fatal with a host code of `HOST_CODES` only), `TurnReason` (an unknown value reads as `other`), the usage and turn-end readers the meter and the pipeline take, and `window_event`: the checked, clipped event in the window's shape of today (the table in the protocol document's last section; `WINDOW_TURN` gives a turn end its `subtype`, and `WINDOW_HOST_CODES` names the host codes the window says in its own words, so a code it has no sentence for yet reaches it as today's error with the runtime's words).
- **`prompt.rs`**: the model's system text (`system_append`, the agent host's `systemAppend` word for word) and the app tools (`app_tools`: ids, descriptions, schemas, `read_only`, `slow`, `ends_stage`; a stage's submit tool built from `pipeline::submit_caps`). A schema is an ordered type, so its properties reach the model in the order the agent host offered them (serde_json sorts a map's keys).
- **lib.rs**: `CoreConfig.adapters_dir` replaces `agent_host`; `spawn_adapter` starts the entry's `adapter` (`{node} {adapters}/claude-code/main.ts`, through `runtimes::expand`) with the environment cleared to `PASS_ENV`, the entry's `env_pass` and the adapter's own `env`, and writes `init` (the task, the program, the gateway auth, the proxy, the model with its secondary and reasoning, the prompt with an id, the system text, the app tools, the controls, the limits, web, the git settings, `line_max`). `on_adapter_message` dispatches v2; `tool_call_request` decides by tool name as before (a `pre` request that cannot wait is the gate: `allow`, `deny` or `defer`); `app_tool_request` answers only the ids of `Rpc::ALL` and a stage's submit tool, and not a request the adapter withdrew (`Task::app_calls`); `question` and unknown kinds are answered `request.unknown` and audited (`request_refused`), `settle` with `continue: false`, `batch` and `compacted` with nothing to add. A `ready` of another major ends the task (`runtime.protocol_major`, audit `adapter_protocol_major`). The probe is `init {mode: "probe"}` (`probe_adapter`): its `ready` is the launch and the handshake together.
- **taskctl.rs**: each control is one or more `command`s (`set_effort`, `set_fast`, `set_workflows {on, stop}`, `set_model` then `set_fast` and `set_effort` as the new model needs, `stop_background`, `context`, `interrupt`), answered with `reply`; the session's report from `ready.models` and `ready.applied`; a question's answer as v2's neutral `Answer`; a withdrawn request (`cancel`) retires its card or question as `permission_cancelled` did, and withholds an app tool's answer.
- **pipeline.rs**: `Event::TurnEnded.reason` (a `host::TurnReason`) replaces `subtype`; `StageKind::submit_tool_id`. **msg.rs, messages.json**: `HOST_CODES` gains `host.protocol_major`, `host.runtime_failed`, `host.runtime_error`, `host.restriction_failed`; the core code `runtime.protocol_major {runtime, major}` (the window catalog already had it). **runtimes.rs**: a runtime's state folder name (`state_dir_name`: Claude Code keeps `claude-config`, §10.3). **ade-headless**: `--adapters DIR` replaces `--host PATH`. **src-tauri**: `ADE_ADAPTERS` replaces `ADE_AGENT_HOST` (default: the tree's `adapters/`).
- **The Claude Code adapter** (`main.ts`): reads `init` (another major: `fatal host.protocol_major`; no `init` first: `fatal host.bad_config`; both exit 1), sends `ready` after Claude Code's initialize answer and its settings check (`models` by the id each stands for, `applied.controls`), relays the gate at two phases, forwards app tools through `schema.ts` (no tool, limit or word of its own), runs commands one at a time with an interrupt at once and a second interrupt harmless, maps results to `turn_end` (§5.1) with `usage_total` before it, writes a question's neutral answer in Claude Code's form, and in a probe sends `ready` with the models and the account (`signed_in`, `kind`; no label) and exits 0. **`adapters/shared/`**: `encodeLine`, `lineSplitter`, `readLines` (LF only) and `Peer` (request ids, one reply or one `cancel`, a command lane with an urgent interrupt), each loaded directly by the test.

### The move of `agent-host/` (§0.7)

No process used the folder (the node processes running were the owner's dev server and its tools; none was touched). The sha256 of every file was listed with links not followed (`hashtree.mjs`, one line per file, sorted by path), then `agent-host` was moved to `adapters/claude-code` with `mv` and listed again:

| List | Files | sha256 of the list |
|---|---|---|
| `agent-host/` before the move | 9191 | `e3454d12bdea529a4deaef907c708b4fea6befc4c2500a60675c7ac1b749d09f` |
| `adapters/claude-code/` right after the move | 9191 | `e3454d12bdea529a4deaef907c708b4fea6befc4c2500a60675c7ac1b749d09f` (byte for byte the same list) |
| `adapters/claude-code/` at the end of MR.2 | 9191 | `4308724e7875367bba5c5af89c663525bae0ab875e9cdf5b75f688fa501a76b7` |

At the end, `node_modules` (9184 files) is the same list as before; the five lines that differ are the files MR.2 changed: `controls.ts` `cfb4982e…` → `5e521d5a…`, `main.ts` `93c73f9a…` → `96090be5…`, `package-lock.json` `9509582d…` → `2ac5a645…` (the name only), `package.json` `641933c9…` → `be3d5e71…`, and `submit-schema.ts` `a9b610b2…` gone where `schema.ts` `be6e9cca…` is new. `background.ts` (`5b0148bc…`) and `tsconfig.json` (`56250c75…`) are unchanged. `adapters/shared/`: `framing.ts` `7ef0b182…`, `protocol.ts` `f1914cd2…`, `requests.ts` `268fe3eb…`.

### No behaviour change, checked

- **What the model is offered**: the agent host's output was captured once before the move (its `systemAppend` and its tools' zod schemas as JSON Schema, for a plain task with everything, a bare one and a stage of each kind) and compared with what the core sends through the adapter. **System text**: identical (the three forms are pinned in `prompt::tests::system_text_is_the_old_hosts`). **Tools**: **28 of 28** tool offers of the six configurations identical as the SDK sends them, description and schema with its key order (24 compared through `tests/fixtures/app-tools.json` and `schema.ts`; the four `stage_inputs`, one tool in all four stages, through `schema.ts` alone).
- **What the window reads**: the core rebuilds today's event shapes (`host::window_event`), and the seven e2e suites, which read the window's events and the audit, pass unchanged (Baseline).
- **What the pipeline decides**: `tests/fixtures/pipeline-mirror.json`, which the core's own test writes from a seeded walk of `step`, was written again during the work when an intermediate rule read `other` as a failure, and is back to its bytes of before (sha256 `6a4c3a7b…`, the copies of 2026-12-23) with the rule as built (deviation 7).

### What later milestones need to know

- **MR.3/MR.4**: `tool_call_request` still decides by tool name; the reply has no `action` yet (`host::reply` takes any fields). `request.unknown` answers a `question` request until MR.4's questions; Claude Code's questions arrive as `tool_call` of `AskUserQuestion` and are answered with v2's `Answer` (`taskctl::neutral_answer`). `init.restrictions` is empty.
- **MR.5/MR.6**: the core starts any entry's `adapter` (`Core::adapter_command`), but tasks run on `runtimes::HOST_RUNTIME`; `state_dir_name` keeps Claude Code's folder name. `init.auth` is always `gateway`. `ready.caps` is `{}` from the Claude adapter and not read; `ready.runtime.raw_caps` is not sent (Claude Code's `system/init` comes with the first turn only).
- **Step 6**: `settle` is answered `continue: false`, `batch` and `compacted` with nothing; `init.settle` is not sent.
- **The window** (WR milestones): it still reads today's shapes; `retry` reaches it as its own kind with numbers (`attempt`, `max`, `status`, `delay_ms`, `resets_at`) and is not drawn until it reads Appendix B `task.retry` (deviation 5). The four new host codes have their sentences in Appendix A's `host` section but no keys yet in the window's catalogs (`src/i18n/locales`, a window milestone's files), so the core passes them to the window without the code (`host::WINDOW_HOST_CODES`: the error it shows today, with the runtime's words); the milestone that adds their keys adds them to that list, which `host::tests::the_window_gets_the_host_codes_it_says` holds to the catalogs; `host.settings_rejected {runtime}` (F38) is not done either: the registry and the catalogs keep its present form. `src/controls.ts`, `src/dev/mock*.ts`, `crates/ade-core/src/policy.rs` and `tests/gui-smoke.mjs` still name `agent-host/` in comments, mock data and one message: not MR.2's files.
- **The kit (§9)**: `adapters/shared/` is loaded directly by `tests/adapter-framing.test.mjs`; the schema's validators there and in `host.rs` read only the keywords the schema uses.

### Deviations

1. **`tests/controls.test.mjs`, not in the list**: its "HOST_WORDS" test pins `msg.rs`'s `HOST_CODES` line by a regular expression; MR.2 adds the protocol's codes to that list as the spec says, so the expression names the new line. Nothing else in the file changed.
2. **The neutral answer is built now** (§3.6's `Answer`), not in MR.4: v1's `question_response` has no v2 form but `reply {answer}` (§3.8), so the core sends the answers by question position with labels in the options' order, and the adapter writes Claude Code's `updatedInput.answers` and `annotations` as the core did before (`controls.rs` is unchanged; `taskctl::neutral_answer` builds it from the checked answers).
3. **`turn_end.detail`** is Claude Code's terminal reason when it gives one, else the result's subtype when it is not `success`: the window's turn line reads it as today's `terminal_reason` (e2e-controls checks `aborted_streaming` after an interrupt).
4. **A model switch is one control of several commands**, sent one after another under `<id>`, `<id>-2`, `<id>-3`; the control's answer and audit are the last command's, or the first failure's; a late answer is applied as before.
5. **The retry sentence is gone**: the agent host sent 「…重试…」 as a hard-coded `status` event, which F22 replaces with `retry` (§3.5); the window does not draw `retry` yet, so a retry shows nothing until it does. No e2e check reads it.
6. **The probe over v2**: an adapter that ends without `ready` did not launch (`launch` fails with its stderr; there is no `handshake` row), where MR.1's host said `ready` before its handshake; an adapter of another major fails `launch` with `runtime.protocol_major`. The handshake's evidence is `{ms, version, models, account: {signed_in, kind}}` (v2's account has no key source or provider).
7. **The pipeline reads `other`** as a failure only with `is_error`, as it read an unknown subtype; every other reason but `completed` ends the stage (a limit as `Limit`, the rest as the agent's failure). For Claude Code this is what v1 decided for every subtype the SDK has, but one: `error_max_structured_output_retries` was a limit and is now an error; the adapter asks for no structured output, so it cannot happen.
8. **The audit's `turn_result`** records `reason` and `detail` where it recorded `subtype` and `terminal_reason`.
9. **The session report's rows are matched by the id each stands for** (an alias by its resolved id, the adapter's `modelRows`), a context-window suffix such as `[1m]` aside on both sides, as the alias's resolved id was matched before.
10. **An app tool waits for the core at most 10 minutes in the adapter, a slow one (`run_check`) as long as the core takes** (the check's own time limit is the core's); before, the agent host had one limit for all.
11. **The probe over v2 is in lib.rs** (`Core::probe`, `probe_adapter`), where MR.1 put the probe (`probe_host`) and where its Job, gateway token and rows already were; `runtimes.rs` gains only the state folder's name (`state_dir_name`, `STATE_DIRS_KEPT`). `tsconfig.json` of the adapter did not need a change: its shared files are checked through `main.ts`'s imports.
12. **The window gets only the host codes it says today.** `msg.rs`'s `HOST_CODES` is the registry's `host` section, as the spec says, with the four new codes; the window's catalogs have sentences for three of the seven. A code the window cannot say would show as the bare code and hide the runtime's words (`HOST_WORDS` keeps words only for `host.api_error`), so the core passes it on without the code (`host::WINDOW_HOST_CODES`): an adapter that fails shows its words, as the agent host's `fatal` did.

### Answers to the open facts

MR.2 settles none of E1 to E19 left open; three hold again over v2. **E1**: the adapter on the pin through `pathToClaudeCodeExecutable` runs the hooks, `canUseTool`, the in-process MCP server and every control: the seven e2e suites pass on it. **E2**: the probe over v2 (`init {mode: "probe"}`) sends no prompt; the adapter test's fake gateway saw no request and no connection, and e2e-runtimes' doctor passes its spend row. **E16**: a refusal reaches the `handshake` row as the runtime's words (`fatal host.runtime_failed` with them; the lib test's "fatal" mode).

### Tests

- **`host.rs`**: **8** (`parse_every_kind`, `background_in_the_windows_names`, `unknown_enum_values`, `a_turn_end_in_the_windows_shape`, `the_window_gets_the_host_codes_it_says`, `line_limit`, `the_cores_messages_fit_the_schema`, `usage_for_the_meter`). **`prompt.rs`**: **5** (`system_text_in_order`, `system_text_is_the_old_hosts`, `which_tools_a_task_gets`, `submit_tools_are_built_from_the_caps`, `app_tools_use_the_subset_and_are_written_for_the_adapters`). **taskctl.rs**: `the_session_report_is_read_by_model_id`. **pipeline.rs**: `a_stage_turn_is_read_by_its_reason`. **lib.rs**: `an_adapter_of_another_major_is_ended`, `requests_the_core_does_not_serve_are_answered`, `a_withdrawn_app_tool_call_gets_no_reply`. **18** new in all.
- **`tests/adapter-framing.test.mjs`**: **16** tests (host-framing had 13): every one of those ported to v2 against the real adapter and its parts, the submit-schema test replaced by `schema.ts` against every schema the core emits, and three new: the shared framing, the shared pairing, a turn's end.

**Changed tests, and why** (none weakened, no check removed):
- lib.rs's five scripted hosts (`GATE_HOST`, `PROTOCOL_HOST`, `CONTROLS_HOST`, `MIDTASK_HOST`, `RUNTIME_HOST`) speak v2 and sit at `<adapters>/claude-code/main.ts` (`host::install_fake`, with the shared `FAKE_PRELUDE`); their tests read v2 answers: a verdict for `allow`/`ask`, `reply` for `rpc_result`, `permission_response` and `question_response`, command ops for control ops, v2's `init` fields (`create_task_resolves_controls`), the memory block in the system text (`handoff_words_reach_a_prompt_only_once_confirmed`, where the block now is), the probe's `init` and v2 evidence, and its "exit" mode as a launch failure with a new "major" mode (`the_probe_records_launch_handshake_and_spend`, deviation 6). `rpc_methods_are_whitelisted` names the app tool ids and checks every tool the core offers is one it answers. `JOB_REFUSED_FOR` is keyed by the adapters folder.
- runs.rs's `FAKE_HOST` speaks v2 (submissions by their tool id, `turn_end`, verdicts) and writes its logs under `<adapters>/claude-code`; its tests read verdicts and the system text (allowed hosts, the stage block, the memory block).
- taskctl.rs `background_tasks_the_user_may_stop`: v2 background events and types. pipeline.rs: every `TurnEnded` names a reason; `the_hosts_submit_tools_get_the_cores_caps` is `the_submit_tools_get_the_cores_caps` and no longer writes `submit-caps.json` (its checks of the caps are unchanged; `prompt.rs` now holds the schemas to them).
- ade-headless `messages_to_the_host_survive_any_line_reader`: its readline adapter speaks v2 (`init.prompt.text`, `ready` with the protocol, an `app_tool` request, its `reply`).
- `tests/controls.test.mjs`: one regular expression (deviation 1).

**Mutation proofs** (each rule taken out in place, the guarding test run, the file restored byte for byte, its sha256 compared): **18 of 18 caught**.

| Rule taken out | Caught by |
|---|---|
| the core's writer escapes U+2028 and U+2029 | host "line_limit" |
| an interrupted turn is `error_during_execution` in the window | host "a_turn_end_in_the_windows_shape" |
| the window gets only the host codes it says | host "the_window_gets_the_host_codes_it_says" (`host.protocol_major` reached it) |
| a `cancel` withholds an app tool's answer | lib "a_withdrawn_app_tool_call_gets_no_reply" (the check's answer arrived after the cancel) |
| a `ready` of another major ends the task | lib "an_adapter_of_another_major_is_ended" (the task never ended) |
| a request the core does not serve is answered `request.unknown` | lib "requests_the_core_does_not_serve_are_answered" |
| `other` without `is_error` does not end a stage | pipeline "a_stage_turn_is_read_by_its_reason" |
| the neutral answer lists labels in the options' order | lib "questions_are_answered_declined_and_cancelled" |
| a control of several commands sends the next one | lib "mid_task_controls_reach_the_host_and_the_record" |
| the session report is matched by model id, `[1m]` aside | taskctl "the_session_report_is_read_by_model_id" |
| a `pre` request that cannot wait is the gate (`defer`) | lib "a_call_through_the_gate_and_can_use_tool_is_decided_once" |
| the adapter writes U+2028 and U+2029 as escapes | adapter-framing "the shared framing" |
| a request the runtime gave up on is withdrawn with `cancel` | adapter-framing "the shared pairing" |
| an aborted turn is `interrupted` | adapter-framing "a turn's end" |
| an answer joins labels with ", " | adapter-framing "a command becomes the SDK call …" |
| a property the core does not require is optional in zod | adapter-framing "schema.ts turns every schema …" |
| the adapter splits lines at LF only (a copy with node:readline) | adapter-framing "an init that carries U+2028 …" (no `ready`: the init arrived in pieces) |
| every message the adapter writes fits the schema (a copy whose `ready` has no `caps`) | adapter-framing "an init that carries U+2028 …" (0 of oneOf) |

### Baseline

§12.4 for what exists so far, on the final tree of 2026-12-24 evening. Heavy steps under the machine's locks (cargo with one job); every core and e2e run had its own scratch data folder.

| Step | Result |
|---|---|
| `cargo test -q -j 1 --offline --workspace -- --test-threads=1` (cargo lock) | ade-core **394 passed**, 1 ignored (665 s; 376 after MR.1: the 18 tests above are new); ade-headless 10 passed; secure-ade 7 passed; no warning. Two earlier runs, before the last two changes (all ten app tools in the schema test, `WINDOW_HOST_CODES`), gave 393 and 1 ignored each |
| `npm --prefix adapters/claude-code run typecheck`; `npx tsc --noEmit -p tsconfig.json` | both clean |
| `npm test` | **280/280** (277 after MR.1: host-framing's 13 tests are adapter-framing's 16) |
| `npm run build` | built, the same bundle as before (`index-CbFh6-xL.js`: the window did not change), with the existing warning about a chunk over 500 kB |
| the seven e2e suites, unchanged, on the pin through the adapter (cargo lock) | fake-model **10/10**, openai **14/14**, memory **15/15**, plan **19/19**, escapes **17/17**, pipeline **38/38**, controls **48/48**: the counts of MR.1's baseline. Run twice, the second time on the final tree after the last core change (`WINDOW_HOST_CODES`), with the same counts |
| `tests/e2e-runtimes.ps1` (cargo lock) | **17/17**; the doctor on the pin over v2: `launch` pass (306 ms), `handshake` pass with `{"account":{"kind":"api_key","signed_in":true},"models":["claude-opus-5-5","claude-fable-5-2","claude-sonnet-5-5","claude-haiku-5-5"],"version":"2.1.353"}`, `spend` pass (no model request), `sign_in` and `models` pass |
| `node tests/probe-runtimes.mjs --selftest` (MR.0's, its SDK from the new path) | 37/37 |
| `GATE=pass node tests/probe-gate-escapes.mjs` (the SDK from the new path, a fake model) | ran: the five calls Claude Code asked about at `canUseTool` were refused there (a sixth it refused itself), nothing was planted outside the tree |
| layout check | MR.2 touched no view and no window file, so it has no layout check of its own |
| hidden characters (`scan-hidden-src.cjs`) | **0** raw hidden code points (165 files) |

### Not verified

- **The real window (Tauri) on the v2 core**: `src-tauri` builds and its tests pass with `ADE_ADAPTERS`, and the e2e suites read the core's window events as the window does, but the desktop app was not started (`tests/gui-smoke.ps1` was not run).
- **A retry, a quota or a sign-in ending from a real model service**: no real model is used (fake models only), so `retry`, `turn_end.reason` `quota` and `auth`, and `resets_at` were exercised with SDK-shaped messages in `adapter-framing` and with the core's own tests, not with Claude Code meeting a real limit.
- **The parts of 2.0 no side uses yet**: `user_message.mode: "steer"`, the `set_thinking` and `compact` ops, `question`, `settle`, `batch` and `compacted` requests from a real runtime, `text_delta`, `quota`, `compaction`, `plan`, a minor above 0, `own_login` auth and `init.restrictions`: the schema and the core's reader take them (and the core answers each request kind as §3.2 says), but no adapter sends them until the milestones that build them.
- **An account other than an API key** (`ready.account.kind` `subscription` or `oauth`): Claude Code runs on API keys through the gateway only (Q1), so only `api_key` was seen.
- **The other SDK probes** (`probe-controls-a`, `-b`, `-usage`, `probe-permission-path`, `probe-sdk-behavior`, and `probe-runtimes.mjs` beyond its self-test): their path to the SDK changed and they parse, but only `probe-gate-escapes.mjs` and the self-test ran.

---

## MR.3 A pi spike over v2

Built on 2026-12-24 on the core track, after MR.2, on pi 1.11.0, the pin the owner installed (Q6; MR.0's table of pins). A spike: a second implementation of host protocol 2.0 beside Claude Code's, written before MR.4 and MR.5 fix the action vocabulary and the capabilities on 2.0 ([O:crit-prod] F2). No registry entry names pi yet, so the core never starts it and users do not see it; the core's side was played by the tests and by the probe, whose scripts answered every request (§12.2: the core still decides pi's calls by tool name, so they ask; the spike's script answers). The owner's answers as for MR.1 and MR.2. Every changed file was backed up before its first edit; the three files of `adapters/pi/` are new.

### What was built

**Files.** New: `adapters/pi/main.ts`, `adapters/pi/bridge.ts`, `adapters/pi/package.json`. Changed: `tests/adapter-framing.test.mjs`, `tests/probe-runtimes.mjs`, and this section. Listed for MR.3 and unchanged: `docs/host-protocol-v2.md` (sha256 `9c1cac75…`) and `crates/ade-core/protocol/host-v2.schema.json` (`a65df75c…`), because the spike forced no change to 2.0 (below). Untouched: the core, the Claude Code adapter, `adapters/shared/`, the window, `package.json` (its test line already runs `tests/adapter-framing.test.mjs`) and `README.md` (MR.3 names no section of it).

- **The adapter** (`adapters/pi/main.ts`; v2 to pi's RPC and back, §5.2).
  - It reads `init` as the Claude Code adapter does: another major is `fatal host.protocol_major`, and a first line that is no `init` is `fatal host.bad_config`.
  - Before anything starts, it refuses what the spike does not do: restrictions it cannot apply (`fatal host.restriction_failed`, §2.3's own rule), own login, and a gateway format pi does not speak (both `fatal host.bad_config`).
  - It writes the core's system text and the bridge's settings into a folder of its own inside the task's state folder.
  - It starts pi as `<init.runtime.runner> <init.runtime.exe>`: the package's `dist/bundle/rpc-entry.js` on the Node the core names, never a `.cmd` (W25), in the work tree. The flags are §5.2's: `-ne -na -nc -ns -np --no-mcp --no-session -e <bridge> --thinking <level> -t <tools> --append-system-prompt <file>`; in gateway mode also `--agent-dir <state_dir> --offline --models ade/* --provider ade --model <id>`; then the entry's own `launch.args`.
  - pi's environment: the system basics (`PASS_ENV`, the Claude Code adapter's list), the core's proxy, `init.env`, the entry's `launch.env` and `ADE_PI_BRIDGE`.
  - **The RPC transport**: commands with ids and their `response`s, pi's records read at LF only (`adapters/shared/framing.ts`), and the bridge's dialogs.
  - **The handshake**: after pi's first answer (`get_state`) it sends `ready` (protocol 2.0, pi's session id, `caps: {}`) and the `session` event, then the first prompt.
  - **Records to events** (`recordEvents`), every row of §5.2's table:
    - a text delta is `text_delta`;
    - an assistant message's end gives `text` (one per text block, under the same id as its drafts), `thinking` and `usage`. Usage is final and in v2's units. It carries pi's own price only where pi prices the response, never in gateway mode, where the core prices it (§7.3);
    - the same end also gives an `error` (`host.api_error`, pi's words) for a request the model service refused, and `model` when the model changed;
    - `tool_execution_start` is `call` (it comes before the decision, W11), and `tool_execution_end` is `result`;
    - `auto_retry_start` is `retry`, a compaction is `compaction`, and `extension_error` is `error` (`host.runtime_error`).
  - **The turn's end**: `agent_settled` ends the turn with `turn_end`, its reason by §5.2 (an abort `interrupted`, a length stop `limit_tokens`, an error stop `error`, else `completed`), then the `context` event from `get_session_stats`.
  - **Commands**: `interrupt` is `clear_queue`, then `abort`; a second interrupt while the first runs gets the same receipt (§3.4). `set_effort` and `set_thinking` are `set_thinking_level`; `set_model` is `set_model` on the gateway's provider; `context` is `get_session_stats`; `compact` is `compact`. Any other op is `command.unknown`.
  - **User messages** go to pi as `prompt` with a queueing behaviour (deviation 2).
  - **The probe** (`init {mode: "probe"}`): `get_state`, `get_available_models`, `get_commands`, then `ready` with the models and the account, and the end. No prompt is sent.
  - Every mapping is a pure exported function the tests call directly (`piLaunch`, `piEnv`, `bridgeSettings`, `piModel`, `levelMap`, `thinkingLevel`, `recordEvents`, `usageEvent`, `retryEvent`, `turnReason`, `turnEnd`, `contextData`). Names, limits and pi's vocabularies are exported constants (`BUILTIN_TOOLS`, `ISOLATION_FLAGS`, `PI_LEVELS`, `PI_DEFAULT_LEVEL`, `PI_STOP_REASONS`, `STOP_REASONS`, `COMPACTION_REASONS`, `FORMAT_API`, `STATE_FILES`, `PASS_ENV`, `WAITING_METHODS`, `PREVIEW_CHARS`, `APP_TOOL_WAIT_MS`, `EXIT_WAIT_MS` and the rest).
- **The bridge** (`adapters/pi/bridge.ts`; the one extension pi loads, §5.2 "The bridge").
  - It reads its settings file, named by `ADE_PI_BRIDGE`, once and deletes it, so the task's token is not in pi's argv.
  - It registers the gateway as the provider `ade` (`anthropic-messages`) with the task's model.
  - It registers each app tool as `ade_<id>`, with the core's description and schema. A call asks `ade/app@2` and returns the core's text, as an error when the core says it failed.
  - It asks `ade/gate@2` before every tool call and blocks the call unless the core allowed it, with the core's words as the reason.
  - When the core decides turn ends (`init.settle`), it asks `ade/settle@2` at a completed run's end. On a continue it adds the core's message as a custom message and continues (deviation 4).
  - It stops prompt-cache warming.
  - It uses only erasable TypeScript, so pi's loader and Node read the same file; `main.ts` imports its names (the dialog titles, the tool prefix).
- **`adapters/pi/package.json`**: no dependencies. `npm --prefix adapters/pi run typecheck` uses the TypeScript and the Node typings the Claude Code adapter already has (deviation 10).

### The turn of "Done when"

One scripted pi turn passed over v2 twice: on a scripted fake pi, and on the real pi.

**On a scripted fake pi** (`tests/adapter-framing.test.mjs`, "pi: one scripted turn over v2 …"). The fake speaks pi 1.11.0's RPC records and hosts the real bridge. In order, the test saw:
- `ready`, then `session`;
- the model's first answer: `text_delta`, `text`, `usage`;
- for each call, `call`, then `tool_call` (phase `pre`, `can_wait: true`, the work tree as `cwd`), then `result`:
  - a `write` the core allowed ran;
  - a `bash` the core denied did not run, and its result was the core's words;
  - `ade_memory_search` went through the gate, then `app_tool` (`memory_search`), and the core's text was its result;
- `thinking`, then the final `text`, its U+2028 and U+2029 kept;
- a `settle` request (`continued: false`) answered with a continue; the message reached pi as the bridge's custom message, and the model looked again;
- a second `settle` (`continued: true`) answered with a stop;
- `turn_end {reason: completed, model_turns: 3}`, then `context`.

Every message the adapter wrote fits the schema.

**On the real pi 1.11.0 against the fake model** (`tests/probe-runtimes.mjs --only pi.v2`; the probe plays the core). The same turn passed every check of `v2TurnVerdict`:
- `ready` came first;
- the allowed `write` ran (its file exists), and the denied `bash` did not (no file); its result was the core's words;
- the app tool's request came, and its text was the result;
- the final text came;
- there was one final `usage` per model request (5 of 5, with the fake's 25 input and 12 output tokens);
- `settle` was asked twice (`continued` false, then true);
- `turn_end completed` came after the last usage;
- the fake model saw the denial's words, the app tool's text and the settle message in later requests;
- every request carried the task's key (the probe's), and the recording proxy saw nothing;
- every message fits the schema.

The requests carried `thinking: {type: adaptive}` and `output_config.effort: high` (from `init.controls.effort`), the form E6 recommended. pi-ai's installed `StopReason` union equals the adapter's `PI_STOP_REASONS`.

### Changes to v2 the spike forced

**None.** The turn passed on 2.0 as MR.2 built it: every message the pi adapter writes fits `host-v2.schema.json` (held by both the test and the probe), and pi needed no field, kind, request or op that 2.0 lacks. The protocol document and the schema are unchanged.

The spike found what 2.0 does not cover for pi; none of it was in the turn. Each gap is recorded here for the milestone that owns it, with the form a change would take. Nothing of it was changed now: no side sends or reads it yet, and a field the core does not fill would only look like a contract.
1. **A model switch in gateway mode.** pi switches only among the models of its provider, and the bridge registers the task's model only. v2's `set_model` carries a model id, and `init` describes one model, so `set_model` to another model fails with pi's own words. On the real pi (a scratch run): `{ok: false, error: "Model not found: ade/claude-sonnet-5-5"}`, while a switch to the task's own model answered ok. The fix is additive: put the models a task may switch to, with `init.model`'s fields, in `init`. The core knows them: taskctl.rs `set_task_model` reads `providers::model_caps` for the new model. MR.6 or MR.7.
2. **The model's output limit.** `init.model` names no output limit, nor does `model-table.json`, so a model registered through the bridge gets pi's default `maxTokens` (16384), and a longer answer ends `limit_tokens`. A gap in the core's data, MR.7.
3. **A settle after a failed run.** pi runs `agent_before_settle` for every outcome (`completed`, `aborted`, `error`), but v2's `settle` request has no outcome. So the bridge asks the core only at a completed run's end, as Claude Code's Stop hook fires (H3). pi's `settle.fires_on` is therefore `["completed"]` as built, not "not on abort" (§2.1). Asking after an error as well would need `outcome` in the request. Step 6.
4. **What an interrupt drops.** §5.2's interrupt clears pi's queue before the abort. pi returns the dropped texts, but v2's receipt (`{queued, running}`) has no field for them, so they are not given back to the user (pi's own client puts them back in its editor). The receipt says `queued: 0`. A protocol and window question for MR.7 and its window milestone.
5. **Questions.** `ade/question@2` is not built: the core offers no `ask_user` app tool before MR.4, and today a question request is answered `request.unknown`.

### What later milestones need to know

- **MR.4**:
  - pi's calls reach the core as `tool_call {phase: "pre", can_wait: true, cwd}`, with pi's own names and inputs: C.2's `read`, `write`, `edit`, `bash`, `grep`, `find` and `ls`, and the app tools as `ade_<id>`. An app tool's call comes through the gate first, then as `app_tool`.
  - The core's model text still names `mcp__ade__*` (F8). A pi stage would be told tool names it does not have, until `{tool:…}` is rendered with pi's `ade_{id}`.
  - The kit can start pi through `adapters/pi/main.ts`, as the probe does.
  - pi's turn ends at `agent_settled`, so messages queued during a turn share its one `turn_end`, and `settle.message_id` is the last of them.
- **MR.5**: the adapter answers `host.restriction_failed` to any restriction today. The place for restrictions is `-t` without the tools of the classes `init.restrictions.off` names (C.2 gives the tools by class). `ready.caps` is `{}`.
- **MR.6, MR.7**:
  - own login is refused today (`host.bad_config`);
  - the thinking level for "the model's default" is pi's own default (`PI_DEFAULT_LEVEL`, medium, which is also the model table's `default_effort` for today's models);
  - a task's `ready` carries no `models` or `applied`, and the core reads that as unchecked;
  - the probe's `account` is `{signed_in: true, kind: "api_key"}` in gateway mode;
  - findings 1, 2 and 4 above;
  - `shellPath`, the runners, the `shell` doctor row and the sign-in are MR.7's, as its file list says;
  - `README.md` does not name `adapters/pi` yet: MR.3 lists no section of it, and MR.7 lists the file.
- **Step 6**: pi's settle fires only at a completed run's end (finding 3). `ctx.signal` is undefined there (E8), so on an interrupt the adapter withdraws the `settle` request and answers pi itself (`continue: false`); otherwise pi's abort would wait for ever. pi's settle has no cap of its own.
- **§5.2's text** (the spec): `<state_dir>/system.md` collides with `<agent-dir>/SYSTEM.md` (deviation 1).

### Deviations

1. **The system text is not `<state_dir>/system.md`.** In gateway mode the state folder is pi's own folder (`--agent-dir`), where `SYSTEM.md` replaces pi's whole system prompt (pi's configuration.md), and Windows file names ignore case. §5.2's file would replace pi's prompt with the core's text and then add the text again. The adapter keeps its files in `<state_dir>/secure-ade/`: `system-append.md`, and the bridge's settings until the bridge deletes them. A test holds that pi's folder has no `SYSTEM.md` or `APPEND_SYSTEM.md`, in any case.
2. **A user message is pi's `prompt` with `streamingBehavior`** (`followUp` for `queue`, `steer` for `steer`). §5.2's table sends `prompt` when idle and `follow_up` or `steer` when busy. With a queueing behaviour, pi starts a run when it is idle and queues the message when a run streams, in one step (its `AgentSession.prompt`). So a message that arrives as a run settles is never sent as a follow-up to an idle pi, where it would wait for a run that never comes.
3. **The gate's payload has no `parent`** (§5.2 lists it). pi sets `parentToolCallId` only for a call another tool made (a codemode script, W11), and a task's tools never include codemode.
4. **Settle only after a completed run** (finding 3).
5. **The interrupt's order.** First `clear_queue`; then `abort` is sent; then the adapter withdraws every open dialog's request from the core (`cancel`) and answers the dialogs itself; then it waits for `abort`'s answer. pi reads the abort first, gives up the dialogs it can (E4) and ignores the late answers. The settle dialog has no signal (E8); it gets its answer, and pi can stop.
6. **The spike's refusals** (restrictions, own login, an unknown format) are a `fatal` before pi starts, as §2.3 asks of an adapter that cannot apply a restriction.
7. **`--thinking` is always given**: the controls' effort, `off` when thinking is off, and pi's own default level when the effort is the model's default (`null`), since pi takes a level, not "none".
8. **A task's `ready` carries no models and no `applied`.** The probe's `ready` carries the models (`get_available_models`) and the account.
9. **No usage price in gateway mode.** The bridge registers the model without prices; the core prices the tokens (§7.3).
10. **The typecheck borrows** `adapters/claude-code/node_modules/typescript` and its `@types/node`, because MR.3 lists no `tsconfig.json` and no dependency (§12.1). So `adapters/pi` needs `npm --prefix adapters/claude-code run setup` first, as the Claude Code adapter does.
11. **`startAdapter` in `tests/adapter-framing.test.mjs`** takes the adapter's file (the Claude Code adapter by default) and a hook that sees each message (the pi tests answer there). It also keeps the adapter's stderr, for the failure messages and for the token check. The Claude Code tests are unchanged. The pi tests remove their scratch folders with rmSync's retries (`removeScratch`). Windows refuses a folder that a process just ending still has as its working folder, and after a failed test the fake pi may outlive its adapter for a moment: the first mutation round left 15 empty work trees in `%TEMP%`. They were deleted, and a failing test now leaves none (checked with M16 and M17 again).
12. **The probe's mini-core** is a small one inside `tests/probe-runtimes.mjs` (`startMiniCore`, `fits`); the kit's comes with MR.4.
13. **The probe passes the core's empty model** (`init.model.id: ""`, as `probe_adapter` writes it). The adapter then registers no provider; pi starts with "Warning: No models available" on its stderr and answers, and `ready.models` is empty.

### Answers to the open facts

MR.3 settles none of E1 to E19 left open. It builds on MR.0's answers and sees them hold over v2 on the real pi:
- **E4**: the dialog holds the call. On an interrupt while a decision waits, the adapter withdrew the request before `turn_end {interrupted}`, the held `write` never ran, pi made no further model request in that turn, and a late answer changed nothing.
- **E6**: adaptive thinking, with `output_config.effort` from the task's effort, through the bridge's model entry.
- **E7**: every gate's `cwd` is the work tree.
- **E8**: the settle message reached the next request, and `continued` was true on the second ask. With no signal in `agent_before_settle`, the adapter answers the settle dialog itself on an interrupt (tested on the fake).
- **E5**: pi ran on the PATH Node, the runner the test gave; pi's own Node is still not on this machine.

### Tests

- **`tests/adapter-framing.test.mjs`**: **10** new tests on the pi adapter (the file now holds 26):
  - "pi: one scripted turn over v2 …": the turn above.
  - "pi: launched as §5.2 says …":
    - every flag;
    - the bridge's settings read once and deleted;
    - the provider entry, with the level map and adaptive thinking;
    - the app tools as `ade_<id>` with the core's schemas, and the bridge's handlers;
    - pi's environment: exactly the system basics, the proxy, `init.env`, the entry's variables and the settings file, plus what libuv adds on Windows from the parent's environment (its `required_vars`);
    - the token in no argument, and only inside the proxy URL;
    - pi's folder without `SYSTEM.md`.
  - "pi: an interrupt while a decision waits …":
    - the request is withdrawn before the turn ends, and the turn is `interrupted`;
    - one `clear_queue` and one `abort` for two interrupts;
    - no answer to the dialog before pi has the abort;
    - the call never ran, and no settle was asked for the aborted run;
    - the next message starts a turn.
  - "pi: a turn's end the core is still deciding when the user interrupts …": E8.
  - "pi: messages that arrive during a turn join it …": `followUp` and `steer`; one `turn_end`; `settle.message_id` is the last message.
  - "pi: the doctor's probe …": no prompt; `ready` with the models and the account; the end; with and without a model.
  - "pi: what the adapter refuses before pi starts …":
    - restrictions (`off`, then `contain`), own login, another major;
    - a stop while a decision waits ends quietly;
    - pi ending unasked gives `host.runtime_failed` with pi's words, the token scrubbed there and in the adapter's stderr.
  - "pi: a message pi refuses, a model service that fails, and dialogs that are not the bridge's":
    - a refused prompt gives an error and a `turn_end error`;
    - a refused request gives `host.api_error` and no usage;
    - other dialogs are cancelled, and a notification gets no answer;
    - an app tool the core fails is an error for the model.
  - "pi: commands become pi's RPC commands …":
    - effort and thinking as pi's level, a model switch, the context, a compaction;
    - `set_fast` and `stop_background` are `command.unknown`;
    - one answer each, in order.
  - "pi: the adapter's mapping …":
    - pi-ai's seven stop reasons, with and without an abort;
    - the level map, a model without reasoning, a launch without a runner;
    - records to events, with own-login prices;
    - retries, compactions, an extension error, a cut preview, and records with no event;
    - every event fits the schema.
- **`tests/probe-runtimes.mjs`**:
  - new scenarios `pi.v2`, `pi.v2interrupt` and `pi.v2probe`, and new facts `pi_v2_turn`, `pi_v2_interrupt`, `pi_v2_probe` and `pi_stop_reasons`;
  - **9** new self-test checks: the schema check, pi-ai's stop reasons read from typings, and both verdicts on canned runs that pass and on runs that miss a part. `--selftest`: **46/46** (37 before).
- **`npm --prefix adapters/pi run typecheck`**: clean. One type error put into `bridge.ts` in place made it exit 2; the file was restored byte for byte.

**Changed tests, and why.** None was weakened and no check was removed.
- `tests/adapter-framing.test.mjs`: `startAdapter` (deviation 11), and the header comment now names the pi adapter. The Claude Code tests call `startAdapter()` as before.
- `tests/probe-runtimes.mjs`: its header lists the new scenarios, and `report.pins.pi` names the adapter. None of MR.0's scenarios changed.

**Mutation proofs**: each rule was taken out in place, the guarding test run, the file restored byte for byte and its sha256 compared (a scratch runner; every file's sum checked after each round). **28 of 29 rules were caught**, one of them at the second attempt; both proofs on the real pi were caught. M6 is an equivalent mutant (last row).

| Rule taken out | Caught by |
|---|---|
| M1 the bridge blocks every call the core did not allow (an allow-all gate) | "pi: one scripted turn …"; on the real pi, `pi.v2` fails `gate_denied` and `model_saw_the_answers` |
| M2 the bridge deletes its settings file once read | "pi: launched as …" |
| M3 the bridge asks at a run's end only when the run completed | "pi: an interrupt while …" (a settle request came for the aborted run) |
| M4 an app tool the core answers as failed is an error for the model | "pi: a message pi refuses …" |
| M5 an interrupt withdraws the requests of open dialogs | "pi: an interrupt while …" (no `cancel`); "pi: a turn's end the core is still deciding …" (pi's abort waited for ever; the test timed out); on the real pi, `pi.v2interrupt` fails `withdrawn_first` |
| M7 a second interrupt while one runs is harmless | "pi: an interrupt while …" (two `clear_queue`, two `abort`) |
| M8 an interrupt clears the queue first | "pi: an interrupt while …" |
| M9 the system text is no `SYSTEM.md` in pi's folder | "pi: launched as …" |
| M10 an aborted run is `interrupted` | "pi: a turn's end the core is still deciding …", "pi: the adapter's mapping …" |
| M11 pi's records are split at LF only (a copy reading them with `node:readline`) | "pi: one scripted turn …" (the text with U+2028 and U+2029 broke) |
| M12 pi's per-response usage is final | "pi: one scripted turn …" |
| M13 pi's words never carry the token (the stderr passthrough) | "pi: what the adapter refuses …". **Not caught at first**: `fatal` scrubs its message itself, and the test did not read the adapter's stderr, which is the task's log. The test now reads it; caught on the second run |
| M14 a steer message steers | "pi: messages that arrive during a turn …" |
| M15 the probe sends no prompt | "pi: the doctor's probe …" |
| M16 restrictions it cannot apply refuse the task | "pi: what the adapter refuses …" |
| M17 a dialog that is not the bridge's is cancelled | "pi: a message pi refuses …" (the fake waited for ever) |
| M18 a request the service refused is said in pi's words | "pi: a message pi refuses …" |
| M19 a model turn is a response the model gave | "pi: an interrupt while …", "pi: a message pi refuses …" |
| M20 an interrupt is no failure (no `errors`) | "pi: an interrupt while …" |
| M21 `settle.continued` says the stop follows a continue | "pi: one scripted turn …" (the core kept asking for more; the test timed out) |
| M22 the token is not in pi's argv (a copy passing `--api-key`) | "pi: launched as …" |
| M23 a reasoning model's levels go out as the effort (`forceAdaptiveThinking`) | "pi: launched as …" |
| M24 levels the model lacks are hidden | "pi: the adapter's mapping …" |
| M25 the probe's verdict fails a denied call that ran | the probe's self-test "v2TurnVerdict fails a denied call that ran" |
| M26 thinking off is pi's level `off` | "pi: commands become …" |
| M27 a model switch stays on the gateway's provider | "pi: commands become …" |
| M28 a compaction takes the core's instructions | "pi: commands become …" |
| M29 the context after a switch names the new model | "pi: commands become …" |
| M6 pi has the abort before the adapter answers the dialogs itself (a copy answering first) | **not caught, and cannot be**: each answer is written in a promise continuation, after the abort written in the same step, so the order on the wire is the same either way. The code keeps the order explicit |

### Baseline

§12.4 for what exists so far, on the final tree of 2026-12-24 evening. Heavy steps ran under the machine's locks, and every core and e2e run had its own scratch data folder. The lock helper ran from the PowerShell tool, whose process already allows scripts; started from Git Bash, PowerShell's default policy refuses the script (W27). No setting was changed.

| Step | Result |
|---|---|
| `cargo test -q -j 1 --offline --workspace -- --test-threads=1` (cargo lock) | ade-core **394 passed**, 1 ignored (683 s); ade-headless 10 passed; secure-ade 7 passed; no warning. MR.3 changed no Rust: MR.2's counts |
| `npm --prefix adapters/claude-code run typecheck`; `npm --prefix adapters/pi run typecheck` (new); `npx tsc --noEmit -p tsconfig.json` | all three clean |
| `npm test` | **290/290** (280 after MR.2; the 10 pi tests are new) |
| `npm run build` | built: the same bundle as MR.2's (`index-CbFh6-xL.js`; the window did not change), with the existing warning about a chunk over 500 kB |
| the eight e2e suites (cargo lock; each with its own scratch folder; `ADE_DATA_DIR` a scratch folder) | fake-model **10/10**, openai **14/14**, memory **15/15**, plan **19/19**, escapes **17/17**, pipeline **38/38**, controls **48/48**, runtimes **17/17** |
| `node tests/probe-runtimes.mjs --selftest` | **46/46** |
| the probe's pi part on pi 1.11.0 (`--only pi`, all of MR.0's scenarios and MR.3's) | every fact as MR.0 recorded it: E4 holds, E5 partly, E6 recorded, E7 answered, E8 the message reaches the next request, E9 pi sends the proxy URL's credentials, E15 not retried, E17 listed, E19 text, and the doctor probe makes no model request. `pi_v2_turn`, `pi_v2_interrupt` and `pi_v2_probe` pass, and `pi_stop_reasons` matches. 53 model requests, all with the key; the proxy saw only the 2 CONNECTs of E9's own scenario |
| layout check | MR.3 touched no view and no window file, so it has no layout check of its own |
| hidden characters (`scan-hidden-src.cjs`) | **0** raw hidden code points (168 files: 165 after MR.2, and the three of `adapters/pi/`) |

No process the runs started was left: no pi, no adapter, no `claude.exe` of the pin, no `ade-headless` (checked after the runs).

### Not verified

- **The core with pi.** No registry entry names pi (that is MR.7), so the core never started it. The core's handling of pi's events (final usage, `text_delta`, `retry`, `compaction`, `context` after each turn) and its answers to pi's requests were played by the test's and the probe's scripts, not run end to end. `tests/e2e-runtimes.ps1` has no pi case yet (MR.7).
- **Own login, restrictions, `-t` by class, `shellPath`, the runners, the `shell` doctor row, the sign-in**: MR.7's, and refused or not built in the spike.
- **pi's own Node as the runner** (E5): it is not on this machine, so pi ran on the PATH Node.
- **A real model service**: fake models only. Retries and compactions were mapped from records in unit tests, not seen from the real pi.
- **The commands on the real pi** were sent in scratch runs only, outside the tests: `set_effort` and `context` answered ok, and `set_fast` answered `command.unknown`. `set_model` to an unregistered model was refused in pi's words (finding 1), and a switch to the task's own model answered ok. `compact` of a session too small was refused in pi's words (`Nothing to compact (session too small)`), so no real compaction ran. `set_thinking` was not sent; it is the same RPC command as `set_effort`.
- **The real window (Tauri)**: MR.3 changed nothing the app runs.

---

## Part A check (MR.0 to MR.3, WR1, WR2)

Checked on 2026-12-24 (night), after MR.3, on the tree part A left: the core track MR.0 to MR.3 and the window track WR1 and WR2 (§12.2). This is §12.1's integration pass for them: the window's types and mock against what the core and the adapters now send, the whole baseline of §12.4 on the final tree, and the new screens looked at in zh-CN and en. The owner's answers as for MR.1 to MR.3: no claude.ai sign-in for Claude Code (Q1); only pi and OpenCode installed, no official Claude Code install (Q6); the spec's defaults for the rest; no hardening beyond the spec. Every file changed was backed up before its first edit.

### What was checked against the core, and what was found

The core's real output was read where it is written: the `.out` files of `tests/e2e-runtimes.ps1` (ade-headless prints the core's own `RuntimeStatus`, `InstallPlan`, console events and refusals as JSON: nothing installed, the native place and PATH, npm's placeholder, the doctor on the pin, the consoles), the window events of the e2e-controls runs (the core rebuilds them from host protocol 2.0 in `host::window_event`), the commands of `src-tauri/src/main.rs`, and `lib.rs`, `runtimes.rs` and `host.rs` for each shape.

- **MR.1's commands.** The 19 runtime commands `src/api.ts` calls are registered (`run-info.test.mjs`), with the argument names Tauri maps (`registryId` to `registry_id`, `doneLine` to `done_line`) and the answers the window reads: `RuntimeStatus`, `InstallPlan`, nothing for `choose_runtime_path`, refusals as `Msg` objects. `set_default_runtime` takes the scope `app` only (`DefaultScope`; MR.6 adds the others), and the window sends only `app`. **Found:** `create_task` refuses with the message's `Display` form, `runtime.none_ready`, and Home put that string in its toast as it came: the code. Fixed: Home says the refusal through `err()`, which renders a code form from the catalog and leaves the core's older sentences as they are.
- **`RuntimeStatus`.** Every field of the real statuses has the type `src/api.ts` gives it. **Found in the window:** the doctor drew a row's evidence as written, and the core writes the probe's facts as compact JSON (`{"ms":323}` when the adapter started; `{"account":{"kind":"api_key","signed_in":true},"models":[…],"ms":323,"version":"2.1.353"}` when it answered; `{"task":…}` when a task's own start was the answer; `{"model_requests":N}` when the probe spent; `{"major":N}` for another protocol major): an opened row showed raw JSON. Fixed (next section). **Found in the mock**, against the same output: Claude Code's `login` is `{providers: []}` (D.1 has a login command; the window offers it only beside an own-login mode, so nothing more shows), not `null`; its gateway profile skips `sign_in` too; the probe's rows carry JSON evidence, the launch's time being the answer's, and the spend row always (the page shows it only when it fails), where the mock's launch row still named `agent-host`; the sign-in row's evidence is the services' ids; and only a program whose install source has an update method gets `update` (one the user chose, or one found on PATH, has none). The mock and the gallery now send what the core sends.
- **`InstallPlan`.** The real plan of Claude Code (the PowerShell installer and WinGet: ids, label keys, shells, commands, source, the folder it changes, auto-update, publisher, docs, a 64-digit sha256 of shell and command) and its native update (`claude update` as data, `"<exe>" update` through `cmd`) are what the mock offers.
- **The runtimes events.** `runtimes {statuses}` after every change, and `runtime_install {runtime, state, exit_code}` (`waiting`, then `closed` with the code) as the console cases print them; `Status.default_runtime`. As the window reads them.
- **Host protocol 2.0's events as the window receives them** (`host::window_event`). Today's shapes, as MR.2 said, but for three things: `session` carries `session_id` and `result` carries `background` (the window reads neither), and `retry` is new. **Found:** the window had no `retry` and dropped it (MR.2's deviation 5: "a retry shows nothing"), and it still read `status`, the agent host's own retry sentence, which the core no longer sends. Fixed: `retry` is said from Appendix B's `task.retry` and `task.retry.status` as one quiet line for a run of retries, the newest attempt's; `status` is gone from the types and the reducer (§3.8).
- **The pipeline composer**, found by following MR.1's refusal through the window. WR1 left its start on with no agent ready, expecting the core to refuse the run (WR1's deviation 7). The core refuses each stage task instead (`task_runtime`, in `create_task_inner`): a run starts, prepares, and its first stage fails with `runtime.none_ready`, which the run's card shows as written (「这一步没能启动：runtime.none_ready」; `runinfo.ts` has no catalog). Fixed: with no agent ready the composer's start waits, with the reason, as the one-agent composer's send does (§8.7).
- **The four host codes MR.2 added** (`host.protocol_major`, `host.runtime_failed`, `host.runtime_error`, `host.restriction_failed`): no change. The core passes them on without the code (`host::WINDOW_HOST_CODES`) and the window shows the runtime's words as an error note, which reads correctly; their sentences wait for the milestone that adds them.
- **`call` and `call_observed`** (WR2): the core sends `call_observed` in WR2's shape and still turns v2's `call` into `tool_use`, as MR.2 said, so no step depends on `call` until MR.4 sends it with its action.

### What was changed

**Files.** `src/api.ts`, `src/state.ts`, `src/runtimes.ts`, `src/runtimes.css`, `src/views/Agents.tsx`, `src/views/Home.tsx`, `src/views/Pipeline.tsx`, `src/i18n/locales/{zh-CN,en}.json`, `src/i18n/params.ts`, `src/dev/mock.ts`, `src/dev/runtimes-gallery.tsx`, `tests/runtimes.test.mjs`, `tests/ui-state.test.mjs`, `tests/controls.test.mjs`, `tests/ui-layout.mjs`, `crates/ade-core/src/lib.rs` (one test helper and a test of it), and this section.

- **The doctor's evidence in words** (`src/runtimes.ts`: `evidenceView`, `EVIDENCE_FACTS`, `ACCOUNT_KEYS`; `Agents.tsx`: `Evidence`). Evidence that is a JSON object is the probe's facts, said one a line in this order: the version (`agents.version`), the time (`doctor.evidence.ms`, the language's `elapsed`), the models found (`doctor.evidence.models`, joined by the language's list; none said as such), the account's kind or that it is signed out, the task whose start was the answer, the model requests the probe made, another protocol major. A fact with no value says nothing; a field the window does not know, or one whose value is of another kind, is said as its name and value. Anything else (a path, a version's output, a runtime's own words, words that happen to start with a brace) stays as written, in the block it had. Values are data, revealed and clipped as model text is.
- **`retry`** (`RetryEvent` in `src/api.ts`; `withRetry` and `RETRY_KEYS` in `src/state.ts`): a quiet note of the window's own (`ctlnote`), replaced while retries follow one another; with the failed request's status when the runtime gave one.
- **Home**: `create_task`'s refusal through `err()`; the pipeline composer gets the reason to wait (`noAgent`). **The pipeline composer**: that reason is its first blocker, said in amber as the one-agent composer says it.
- **Catalogs**: Appendix B's `task.retry` and `task.retry.status`; eleven keys beyond it for the evidence (deviation 2), typed in `params.ts`.
- **Mock and gallery**: the shapes above; the live task's `apierr=1` first retries ten times (status 529) before the error; the gallery's doctor adds the facts opened, a task's start as the answer, and facts the window does not know with hostile values.
- **`audit_events`** in `lib.rs`'s tests (Baseline).

### Deviations

1. **Files beyond a window milestone's list.** The check has no file list of its own; it changed what its findings needed: `src/views/Pipeline.tsx` (WR5's), `src/views/Home.tsx`, and a test helper of `crates/ade-core/src/lib.rs` (the core track's). No production code of the core changed.
2. **Eleven catalog keys beyond Appendix B**, listed in `RUNTIME_ADDED` of `tests/controls.test.mjs`: `doctor.evidence.ms`, `.models`, `.account.api_key`, `.account.subscription`, `.account.oauth`, `.account.unknown`, `.signed_out`, `.task`, `.requests`, `.major`, `.other`. §8.6 wants "the handshake time, the models found" in the evidence, and the appendix has no key for them. Each account kind is a key of its own, since the catalog tests allow `select` only as a presence test.
3. **`task.retry.resets` is not used.** `resets_at` comes only while Claude Code waits for a claude.ai plan's limit to reset (W34), a sign-in not offered (Q1), and saying it needs a time of day in the language shown, which the window's formats lack (WR6's `task.meter.window` needs the same). A retry that carries it says its attempt.
4. **A start error can still show as a code in one case**: a run started while its runtime looked ready, whose stage then fails to start (an untested version whose probe fails at the stage's start). `runinfo.ts` and `Run.tsx` say a stage's start error as written (step 4's views have no catalog); WR5, which edits `Run.tsx` and `Compare.tsx`, can render it through `msg()`.
5. **The mock's Claude Code keeps `caps`** (MR.5's contract). The real core sends `null` until MR.5, and the page then has no capabilities section, as the replay of the real statuses shows (Looked at).
6. **WR1's section has a garbled bullet** (its WR4 line, "`CELL_**34/34** …`", which WR2 also noted). It means "`coverageCells`, `coverageFull` and `CELL_KEYS` in `src/runtimes.ts`". Left as written: one section per milestone.

### Answers to the open facts

The check settles none of E1 to E19. It sees MR.0's and MR.2's answers in the core's own output: E2 (the doctor's probe on the pin made no model request: its spend row passes), E1 (the seven e2e suites on the pin through the adapter), and Q1's gateway mode (the handshake's account `api_key`).

### Tests

- **`tests/runtimes.test.mjs`**: 1 new test, `evidenceView` (17 in the file): the handshake evidence the real core wrote in e2e-runtimes, in both languages; a launch; a task's start as the answer; a probe that spent (one and three requests); another protocol major; the account signed out, of a kind the protocol names, of another kind, of none; a fact with no value, no models, a model id that is no string; a field the window does not know and a known one of another kind; words that stay words (a path, a version's output, a refusal, words starting with a brace, a JSON list, `null`); every key in both catalogs; the view drawing through it.
- **`tests/ui-state.test.mjs`**: 2 new tests (76 in the file): a run of retries as one line, the newest attempt's, in both languages, with and without a status, a new line after anything else, another note of the window's own not taken for a retry, and `status` changing nothing; `create_task`'s refusal said from the catalog through `err()`, a sentence of the core's own kept, and the pipeline composer waiting with the reason while no agent is ready.
- **`tests/ui-layout.mjs`**: 1 new view, `onboardpipe` (the pipeline composer with no agent ready: what must be in sight, and a behaviour check that its start is off with the reason beside it); 2 new behaviour checks, `apierror` (the retries are one quiet line above the error, the newest attempt) and `agentdetail` (the probe's facts in words, no raw JSON in any evidence). 159 views.
- **`crates/ade-core/src/lib.rs`**: `the_audit_is_read_by_written_lines` (new).
- `npm test`: **293/293** (290 after MR.3; the 3 new tests above).

**Changed tests, and why** (none weakened, no check removed):
- `tests/controls.test.mjs` "the catalogs hold every key of the appendices …": `RUNTIME_ADDED` lists the eleven keys beyond Appendix B (deviation 2); its other lists and checks are unchanged.
- `crates/ade-core/src/lib.rs` `audit_events`: it reads the lines the core has written (Baseline: the first cargo run failed on a line being appended). The tests that use it check what they checked before.

**Mutation proofs** (each rule taken out in place, the guarding test run, the file put back byte for byte and its sha256 compared): **12 of 12 caught**.

| Rule taken out | Caught by |
|---|---|
| M1 the probe's facts are read from the core's JSON (always words) | runtimes "evidenceView …" |
| M2 the facts are said in their order (the JSON's order instead) | runtimes "evidenceView …" |
| M3 a fact with no value says nothing | runtimes "evidenceView …" |
| M4 an account kind the protocol does not name is of an unknown kind | runtimes "evidenceView …" |
| M5 an account signed out says so | runtimes "evidenceView …" |
| M6 a run of retries is one line | ui-state "a model request the runtime retries …" |
| M7 a retry says the failed request's status | ui-state "a model request the runtime retries …" |
| M8 only a retry line takes the next retry | ui-state "a model request the runtime retries …" |
| M9 `create_task`'s refusal is said from the catalog | ui-state "a task the core refuses …" |
| M10 the pipeline composer waits while no agent is ready | ui-state "a task the core refuses …" |
| M11 the doctor draws the evidence through `evidenceView` | runtimes "evidenceView …" |
| M12 the audit log is read by its written lines (a copy reading every line) | lib "the_audit_is_read_by_written_lines" (it panicked on the line being appended) |

The browser checks guard M1, M6 and M10 too (`agentdetail`, `apierror` and `onboardpipe` above, at three sizes in both languages); they were not run against the mutants.

### Baseline

§12.4 on the final tree of 2026-12-24 night, every heavy step under the machine's locks; every core and e2e run with its own scratch data folder (`ADE_DATA_DIR` a scratch folder). The tree is part A's with the check's changes (the last at 21:28). Another session began editing the same tree at 22:45, after every run below but the server's follow-up: MR.4's files (the tool maps, `action.rs`, `policy.rs`, `lib.rs`, `runs.rs`, `taskctl.rs`, `ade-headless.rs`, `messages.json`, the Claude Code adapter's `controls.ts`, four e2e scripts) and, at 23:16, `src/call.ts`. The follow-up's copy (23:12) held that Rust work in progress, which the three views it checked do not read. None of these runs was repeated on the tree as that session changes it; `lib.rs` still holds the check's test helper.

| Step | Result |
|---|---|
| `cargo test -q -j 1 --offline --workspace -- --test-threads=1` (cargo lock) | **first run**, on the Rust code part A left: ade-core 393 passed, **1 failed**, 1 ignored (716 s): `approvals_are_the_cores_own` panicked in `audit_events` with "EOF while parsing a string" (the test read the audit log while the core was appending a line; `AuditLog::append` writes one line in several writes, `writeln!` on an unbuffered `File`; `verify_audit` reads under the log's lock, so the app's own reader is not exposed). Fixed in the test helper (Tests). **On the final tree**: ade-core **395 passed**, 1 ignored (766 s; MR.3's 394 and the helper's test); ade-headless 10 passed; secure-ade 7 passed; no warning |
| `npm --prefix adapters/claude-code run typecheck`; `npm --prefix adapters/pi run typecheck`; `npx tsc --noEmit -p tsconfig.json` | all three clean |
| `npm test` | **293/293** |
| `npm run build` | built: a new bundle (`index-DwKpke1X.js`; the window changed), with the existing warning about a chunk over 500 kB; neither the mock nor a gallery is in `dist` |
| the eight e2e suites (cargo lock) | fake-model **10/10**, openai **14/14**, memory **15/15**, plan **19/19**, escapes **17/17**, pipeline **38/38**, controls **48/48**, runtimes **17/17**. e2e-runtimes also ran first on the tree as part A left it (17/17), for the core's output the check compares |
| `node tests/probe-runtimes.mjs --selftest` | 46/46 |
| `node tests/ui-layout.mjs --selftest` | every known-bad fixture reported, the sound one clean (locally and on the build server) |
| layout check, every view at 1080×660, 1280×720 and 1440×900 (build server; the tree copied at 21:19, before the check's last two edits: the mock's launch time and `onboardpipe`'s list of what must be in sight) | 477 states (159 views × 3 sizes), 219 behaviour checks. **One finding, the test's own**: `onboardpipe`'s first list (the first-run card's 安装 out of sight above the composer at 1080×660; changed since, see the follow-up and the local rows). Information: truncated 25; by design 2; page errors 0 (and 12 a view caused on purpose). Step 5's tray views, which earlier milestones saw fail on the server from run to run, passed |
| the crawl at 1280×720 (build server, the same copy) | 1,621 states (159 views, 1,462 clicks), 73 behaviour checks: **no finding**. Information: truncated 36; by design 2; page errors 0 (and 14 a view caused on purpose) |
| `node tests/ui-keys.mjs` (build server) | **34/34** |
| the 18 views of the local rows in English at the three sizes; the runtimes gallery's four areas at 1440×5200 in zh-CN and en (build server, the same copy) | 54 states, 57 behaviour checks: the same one finding of `onboardpipe`'s first list; truncated 3; page errors 0. The gallery: 4 states in each language, no finding, no page error |
| follow-up on the final tree (build server): `onboardpipe`, `agentdetail` and `apierror` at the three sizes in zh-CN and en | 9 states and 15 behaviour checks in each language: **no finding**, no page error |
| layout check, local, final tree (browser lock, the owner's dev server on 5173) | the 18 views the check touched or that show what it touched (the Agents page and its states, the install sheet, the first-run card, `onboardpipe`, `apierror`, Home's composers: `agents`, `agentsnone`, `agentdetail`, `agentinstall`, `agentinstallrun`, `onboarding`, `agentinstallfail`, `onboardfix`, `agentspartial`, `agentsinvalid`, `agentsold`, `agentshostile`, `onboardpipe`, `apierror`, `home`, `homepin`, `compose`, `best2`) at 1080×660, 1280×720 and 1440×900: zh-CN 54 states, 57 behaviour checks, **one finding, the test's own**: `onboardpipe`'s first list of what must be in sight named the first-run card's 安装, which sits above the composer once the request is filled (1080×660); the list now names the held start and its reason, and `onboardpipe` again in zh-CN: 3 states, 3 behaviour checks, no finding. en 54 states, 57 behaviour checks (already with the new list): **no finding**. Information: the mock sidebar's three long names, truncated as before; page errors 0. A change of the mock (the launch's time made the answer's, as the core writes it) landed while the zh-CN run was under way; no check reads that number. The crawl of the 18 views at 1280×720: 350 states, 332 clicks, 19 behaviour checks, **no finding** (information: truncated 7; by design: the plan board's sideways scroll, 2). The runtimes gallery's page area (the doctor's states with the facts opened) at 1440×5200 in both languages: no finding, no page error |
| `node tests/ui-keys.mjs`, local | **34/34** |
| the core's real output in the window (local, browser lock) | the statuses of e2e-runtimes (the doctor on the pin, nothing installed, npm's placeholder) played in as the core's `runtimes` event: the Agents page, Home's first-run card, the pipeline composer and the fix row, at the three sizes in both languages: 24 states, no finding, no raw JSON, no page error. The window events of e2e-controls runs 1, 3, 7 and 8 played into the live task: 24 states, no finding, no page error (I looked at run 8: its interrupts, turns, model switch and stop as step 5's views draw them) |
| hidden characters (`scan-hidden-src.cjs`) | **0** raw hidden code points (168 files) |

No process the runs started was left: no `ade-headless`, adapter, `claude.exe` of the pin, browser or console (checked after the runs).

### Looked at

I looked at the pictures of the views above in both languages, and at the replays of the core's real output:
- **The Agents page.** With the core's real statuses: one runtime (Claude Agent; pi's entry comes with MR.7), 「你选的文件」 as the source, no update for a program the user chose, no capabilities section (`caps` is null until MR.5), and the doctor's rows opened: 「能启动 · 用时 351 毫秒」, 「能应答 · 版本 2.1.353 / 用时 351 毫秒 / 4 个模型：… / 账号：API key」 ("Took 351 ms", "4 models: …", "Account: an API key"). Before the fix the two rows opened onto the core's JSON.
- **The install sheet**: the command as its hero, the facts, the three steps; unchanged by the check.
- **The first-run card**: with the real core's statuses, one card, Claude Code's, the width of the composer, its sentence saying it runs on a model service here (Q1), and the send button held with 「还没有可用的 agent」 / "No agent is ready yet"; npm's placeholder as a fix row (安装). In the pipeline composer, the card under the mode bar and, now, the start held with the same words.
- **A retry**: 「模型接口重试 10/10（状态 529）」 above the error note and Claude Code's words.
- **What the window still shows in Chinese in English** is the shell around these surfaces (the title bar, the sidebar, the pipeline composer, Home's strip): step 4's and earlier views, outside the catalogs until the five-language step, which is on hold.

### Not verified

- **The real Tauri window.** As in MR.1 to MR.3, the desktop app was not started (`tests/gui-smoke.mjs` not run). The window was checked on the mock with the core's real output played into it (`runtimes` statuses from e2e-runtimes, and e2e-controls' window events); the native file dialog, the console the core opens, the clipboard in WebView2, `reveal_runtime` and `open_runtime_docs` were not exercised.
- **An official Claude Code install** and npm's `stable` pin (Q6), WinGet's layout (E13), a managed-settings version refusal (E16): as MR.1 left them.
- **A real retry**: the `retry` line was drawn from the mock and the unit test (Claude Code's `api_retry` mapped by the adapter, `adapter-framing.test.mjs`); no real model service retried.
- **The core with pi**: no registry entry names pi until MR.7; pi's cards and statuses are the mock's.

### What later milestones need to know

- **MR.7**: an adapter's own doctor row reaches the window as `CheckRow.label`, which the core types as any JSON value and the window reads as a registry text (`{key}` or `{data}`). §3.7's `ready.checks[].label` is a string or `{"zh-CN", "en"}`: the core must wrap it (`{key: "doctor.check.<id>"}` for a built-in adapter, `{data: …}` otherwise), as the mock does for pi's shell row. Its evidence can be words or a JSON object; `evidenceView` says an object's fields it does not know as names and values.
- **WR5**: a run's stage that fails to start shows the core's code as written (deviation 4).
- **WR6**: a time of day in the language shown, for `task.retry.resets` and `task.meter.window`.
- **The milestone that adds the four host codes' sentences** adds them to `host::WINDOW_HOST_CODES` too (`the_window_gets_the_host_codes_it_says` holds the list to the catalogs).
- **MR.4**: `call` reaches the window as `tool_use` until the core sends `call` with its action (WR2 draws both).
- **MR.6, MR.7** (a runtime other than ours reaching a task): a core message's `runtime` argument is the registry id, and only the Agents surfaces say the runtime's name in its place (WR1's `withRuntimeName`). The task view's core notes say it as written: `runtime.protocol_major` (a task whose adapter speaks another major, which neither of our adapters can) reads "The adapter for claude-code speaks protocol v3". The task view needs the same substitution once such a task can happen.

---

## Built ahead for MR.7

Built on 2026-12-24 (night) while MR.4 ran, in side folders: `adapters/pi-next/` (from a copy of MR.3's `adapters/pi/`) and `adapters/pi-next/pi-next.test.mjs`. Nothing else in the tree changed. Details for MR.7: `adapters/pi-next/HANDOFF.md`.

### What is done and tested

- **The adapter** (`main.ts`, `bridge.ts`): gateway mode and own login (the user's pi folder, `--provider`/`--model` from pi's `provider/id`, pi's prices, `PI_CODING_AGENT_DIR` passed on); `-t` by class with `init.restrictions` (`write`, `edit`, `run_command`, `search`, `list` switched off; anything else refused with `host.restriction_failed`); `--offline` in both modes; the bash search in pi's order with the `shell` doctor row, and PowerShell in bash's place when none is found; `ready` with `caps` (coverage, and `model_switch: "none"` in gateway mode), the task's model, `applied` (pi's selected model, else `host.settings_rejected` before the first prompt), `checks`, `isolation`; the question dialog (`ade/question@2` → `question`, answers as the tool's text). The draft entry `pi.entry.draft.json` (D.2, E17's 44 providers, hosts from pi's catalog, §2.1's capabilities).
- `node --test adapters/pi-next/pi-next.test.mjs`: **9/9**. The typecheck: clean. MR.3's 10 pi tests against `pi-next`: 6 pass, 4 change (listed in the handoff).
- **The real pi 1.11.0** against a fake model (scripts in the scratch folder, the core played): gateway turn 18/18 checks, restrictions 7/7, own-login probe 8/8, own-login turn and model switch 13/13; 12 model requests, each with its mode's key; nothing through the proxy; every message fit the schema.
- **Mutation proofs**: 3 of 3 caught (gateway's own pi folder, a switched-off class leaves `-t`, a model pi did not take ends the task).

### What MR.7 still does

Move `adapters/pi-next/` over `adapters/pi/` keeping backups (sha256 before and after); fold `adapters/pi-next/pi-next.test.mjs` into `tests/adapter-framing.test.mjs` with the four MR.3 tests updated (the `package.json` test line then stays); validate `pi.entry.draft.json` and move it to `crates/ade-core/runtimes/pi.json`; the core side: the registry entry, the `{key}` wrap of `ready.checks[].label`, `ready.caps`, the own-login model naming, the tool map, the kit and `tests/e2e-runtimes.ps1`.

### Deviations from the spec

1. `--offline` in own login too (§5.2: gateway mode).
2. Gateway mode writes the bash the adapter found into pi's settings, not only the user's `shellPath` (read from `PI_CODING_AGENT_DIR`'s folder, then `%USERPROFILE%\.pi\agent`, W28).
3. The shell row's label is the catalog key as a string (§3.7, the schema); the `{key}` wrap is the core's.
4. Own-login models are named `provider/id` in every message; `init.auth.provider` is not read.
5. `settle.fires_on: ["completed"]` (§2.1: "not on abort"), as MR.3 built the bridge; gateway sessions report no model switch (MR.3's finding 1); pi's default output limit (finding 2); dropped queued texts not given back (finding 4).
6. Found on the real pi: an id its provider lacks becomes a custom model id (`applied` ok), a prefix is completed to another model (refused), an unknown provider ends pi. `rpc-entry.js` does not take `auth login`, so D.2's login needs pi's launcher on PATH.

---

**Moved by the gatekeeper (2026-12-25 00:30):** the ahead test was `tests/pi-next.test.mjs`; `tests/ui-state.test.mjs` requires every `tests/*.test.mjs` to be in the npm test line, so while it sat there every main-lane `npm test` failed one test. It now sits at `adapters/pi-next/pi-next.test.mjs` (its root found two folders up), out of `npm test` until MR.7 folds it into `tests/adapter-framing.test.mjs`.

**Open for MR.7, added by the gatekeeper:** pi-next does not yet give pi its search tools. pi 1.11.0 runs `find` and `grep` on fd and ripgrep, which it downloads into its agent folder. A task gets a fresh agent folder and `--offline`, so both tools answer that fd and rg are unavailable (MR.4 deviation 12). A pi agent without search is badly weakened. MR.7 has to make them work without a download in the task: use binaries the user already has (the user's own pi agent folder, or fd and rg on PATH, found as the registry finds programs) and report them in the doctor. Where none exists, say so in the doctor and in pi's capabilities instead of failing silently.

## MR.4 Actions, tool maps and the kit

Built on 2026-12-24 and 25 (night) on the core track, after Part A, beside the window lane's work and the work built ahead for MR.7 in the same tree. The owner's answers as before: Claude Code on API keys through the gateway (Q1), only pi and OpenCode installed (Q6), the spec's defaults for the rest. Every changed file was backed up before its first edit.

### What was built

**Files.** New: `crates/ade-core/src/action.rs`, `crates/ade-core/runtimes/tools/{claude-code,pi,acp}.json`, `tests/fixtures/tool-maps-mirror.json` (written by the core's test), `tests/conformance/{run.mjs,mini-core.mjs,fake-model.mjs,run-all.ps1}`, `tests/conformance/profiles/{claude-code,pi}.json`, `tests/conformance/scenarios/*.json` (18). Changed: `policy.rs`, `lib.rs`, `approval.rs`, `runs.rs`, `pipeline.rs`, `prompt.rs`, `roles.rs`, `controls.rs`, `taskctl.rs`, `runtimes.rs`, `messages.json`, `bin/ade-headless.rs`, `adapters/claude-code/controls.ts`, `tests/e2e-{escapes,controls,pipeline,runtimes}.ps1`, `README.md`, and, outside the list, `crates/ade-core/runtimes/claude-code.json` (deviation 1). The other e2e suites read no tool decision and did not change.

- **The vocabulary** (`action.rs`, §1.1 to §1.3, §1.6): the sixteen classes, `Facets`, `Target`, `Action` (with the map's `label`), `Call`, `RuntimeRef`; `ToolMaps::load` (built-in and user maps, problems as `runtime.map_invalid {file, detail}`: a parse error, an unknown class, facet or field, a pointer that is no JSON pointer, a capture no pattern defines, a missing or circular `extends`, a built-in id reused), compiled once (patterns and pointers parsed, literal tool names indexed); `ToolMaps::action` is pure and total. Matching: rules in order, then the `extends` chain, then the first `default`, else `other`; `tool` patterns with `*` and `{name}` captures (the shortest run); `kind`, `channel` and pointer matches. Facet forms: pointer, list, `first`, `const`, capture, `each` (for `paths`, `targets`, `edits`), `one`. Unrecognized keys (non-null input keys the rule does not list; all keys for `keys: null`), malformed facets (wrong type; an input that is no object), escapes (non-null escape keys); booleans read loosely (F25). `Action::target` (§1.3, clipped to 300), `may_change_files` by class, `synthetic`, `view` (the window's), `reply` (the tool_call reply's). `render_tools` writes `{tool:<id>}` with a runtime's `app_tools.name`.
- **The maps** (Appendix C): C.1 as written, its keys "from the kit" and "per interface or the kit" from MR.0's record of what 2.1.353 sends (PowerShell with the sandbox key, Skill `skill, args`, ExitPlanMode `allowedPrompts`, the internal and other tools); C.2 and C.3 as written; each map's default names the tool (`tool: /tool`, deviation 6).
- **The policy** (`policy.rs`, §1.4): decides on `&Action`; the Claude constants are gone (their content is the map's and the entry's). Read, search and list by facets; write and edit refuse escapes (`policy.write_extra_keys`), then every target's path and `to`, the read-only rule, the strictest write rule; no target asks (`policy.ask.no_path`). The shell rule reads `command`; `monitor` asks (deviation 3). Web, sub-agents (escapes refused with `policy.agent_option`), questions by `Ctx.questions` (native asks, app tool allows, none refuses), plan and internal allowed, workflows as before, skills by `Ctx.skills` (deviation 4), app tools by id (`policy.app_tool_unknown` for any other), `other` asks (`policy.ask.other`). Then the unrecognized-keys rule: an allow of a class whose rule reads facets becomes `policy.ask.unrecognized {tool, keys}`. `escalate` and `decide_ctx` take the action; `runtime_doubt_flag` replaces `claude_code_flag` for read, search and list; `write_targets` and `write_target` take targets. Denials to the model name `{tool:run_check}`, `{tool:view_changes}`, `{tool:stage_inputs}`.
- **The core** (`lib.rs`, §1.5, §1.7): a task keeps its maps, its runtime's map and `PolicyCaps` from the start. `tool_call_request` classes the raw call, decides on the action, refuses background work in a stage by facets, and replies with `action {class, target, map}`; `PermissionResolved` and `Permission` carry `action` (`Action::view`), `runtime` and `map`; pending cards keep them (answered, retired, ended). The window gets `call` and `call_observed` with the action beside the raw call (deviation 9). Web taint and `writes` by class. The audit: `app_start.audit_format: 2`; `tool_decision` gains `runtime`, `class`, `map`, `phase` (and `unrecognized`, `malformed`, `escapes` when there are any), `runtime_doubt` replaces `claude_code`; `tool_use` and `tool_observed` gain class, runtime and map; `session` records `runtime_version`; new `task_runtime` and `tools_unclassified`; map problems are `runtime_map_invalid`. Model text the core writes names the app's tools as the runtime does: denials, app tool refusals, the system text, a stage's first message and its nudge (`render_tools`, the entry's `app_tools.name`).
- **The card** (`approval.rs`): by class and facets, per target: new content against the file, edits applied to it, a notebook cell, a delete, or the runtime's own diff; one diff after another within `DIFF_MAX_BYTES`.
- **Model text** (`pipeline.rs`, `prompt.rs`, `roles.rs`): `submit_tool()` is `{tool:submit_<kind>}`; the review rule, the inputs line and the submission errors say `{tool:…}`; the built-in role prompts too. The system text renders the core's sentences, the role prompt and the stage block, not the data blocks.
- **Questions** (`controls.rs`, `taskctl.rs`, `controls.ts`): `check_questions` reads the `questions` facet; a question keeps its own id (1 to `QUESTION_ID_CHARS` characters) or its position; `build_answers` returns the neutral `Answer` by id (the window may name a question by `id` or text); the Claude adapter finds each answer's question by the same id rule and joins two answers of one text.
- **The registry** (`runtimes.rs`): `Registry` holds the maps; `tools` is a required string naming a loaded map (an entry naming none is `runtime.entry_invalid`); user maps from `<data_dir>/runtimes/tools/*.json` (deviation 2); `PolicyCaps` reads `questions`, `workflows.skills` and `app_tools.name`.
- **`ade-headless classify --stdin [--data DIR]`**: one call per line in, its action out (with `unclassified` when only the default matched).
- **The kit** (`tests/conformance/`, §9): `fake-model.mjs` (Anthropic Messages, JSON and SSE; neutral steps rendered by inverting the map, a step that does not render fails the scenario; every request recorded), `mini-core.mjs` (the adapter started as the core starts it, every message held to the schema, §3.2's pairing, every call classed through `ade-headless classify`), `run.mjs` (finds the runtime through `ade-headless runtimes --json`, or `--exe`; `report.json`, `report.md`, `requests.json`), `run-all.ps1` (every pin, one table), the profiles (the capabilities the kit assumes until MR.5's entries declare them), and the scenarios: `handshake`, `probe.spends_nothing`, `gate.deny_never_runs`, `gate.allow_runs`, `gate.defer_then_ask`, `gate.cancel_pending`, `gate.coverage`, `app_tool.roundtrip`, `question.native`, `question.app_tool`, `usage.reported`, `interrupt.in_tool`, `settle.native`, `settle.absent`, `protocol.tolerance`, `protocol.pairing`, `contract.tools`, `tree.unchanged` (deviation 11).

### The kit's runs

| Runtime | Passed | Failed | Absent | Measured coverage |
|---|---|---|---|---|
| Claude Code 2.1.353 (the pin, found through `ade-headless runtimes`) | 16 | 0 | 2 (`question.app_tool`, `settle.native`: its adapter has no Stop hook before step 6) | `pre` for read, write, edit, run_command, search, spawn_agent, app_tool |
| pi 1.11.0 (the spike, `--exe`) | 14 | 0 | 4 (`gate.defer_then_ask`: no ask phase; `question.native`, `question.app_tool`: the spike has no questions; `settle.absent`) | `pre` for read, write, edit, run_command, list, app_tool |

`contract.tools`: Claude Code's first request offers 19 tools, pi's 12; every one has a rule and every input key is listed. `run-all.ps1`: 2/2 runtimes passed, about a minute.

### Behaviour changes (§1.4), each with the tests it changed

1. A read with a second path key asks (`policy.ask.unrecognized`) where it was refused: `file_rules`, `links_are_judged_by_where_they_lead`; a `pattern` key on a Read asks (`search_patterns_stay_in_the_worktree`).
2. A write with a key its tool does not document asks; a second path key is an escape, refused with Appendix A's model text: `file_rules`, lib `approvals_are_the_cores_own` (the reply's text), lib `a_call_through_the_gate_and_can_use_tool_is_decided_once` (its Edit carried a Write's `content`; now an Edit's own keys), lib `background_work_and_foreign_path_keys_are_refused` (the foreign-key cases through the policy).
3. Every class that can change files resets a check's proof, `other` too (by class).
4. `LS`, `NotebookRead`, `MultiEdit`, `BashOutput`, `KillShell`, `KillBash`, `TaskOutput` are `other` (F32): `links_are_judged_by_where_they_lead`, `claude_codes_own_doubt_only_narrows`, `deny_globs_beat_writable_and_auto_edit`, `a_git_folder_at_any_depth_is_protected`, lib `stage_manifest_never_wider`.
5. `Task` keeps its rule.
6. Denials name the runtime's tools (`{tool:…}`): pipeline tests read their texts as Claude Code gets them (`cc()`), runs `a_stage_that_stops_without_submitting_is_nudged_once`, prompt `which_tools_a_task_gets`.
7. Switching off the classes a task allows no call of is MR.5's (`init.restrictions` is still empty).
Also: an app tool id the core has no tool for is refused (`view_changes_allowed_everywhere`, `stage_tools_only_in_matching_stage`); the tools C.1 classes `plan` or `internal` (EnterPlanMode, ListAgents, ReportFindings, ReadMcpResourceTool…) are allowed where they asked as unknown; an Edit's card shows its change (approval `a_write_over_a_file_is_shown_as_its_change`); the runtime's doubt says 「agent 程序」, not Claude Code (policy, lib and runs tests whose texts said "Claude Code"); the system text's checks sentence names `mcp__ade__run_check` for Claude Code.

### Deviations

1. **`claude-code.json` changed though MR.4 does not list it**: `"tools": "claude-code"` (the field rule needs D.1's value) and the three capability fields the policy reads now (`questions`, `workflows`, `app_tools`); MR.5 adds the rest and their rules.
2. **User maps are in `<data_dir>/runtimes/tools/`**, beside the entries in a folder of their own as the built-in ones are: in `runtimes/*.json` a map would be read as an entry.
3. **`Monitor` asks in every task**, as it did before it had a class (§1.4: everything else decides as today), with `policy.ask.monitor`; in a stage it is refused as background work.
4. **A skill outside the runtime's `workflows.skills` asks** (`policy.skill_off` as the reason), as today and as `workflow_and_skill_rules` holds, where §1.1's table says deny; §1.4 names no such change.
5. **Two questions of one text** are refused when the runtime gives no ids (it keys answers by text); with ids of their own they stay apart. The kit's `question.native` asks two texts.
6. **Two rules C.1 does not have**: `DeferredToolPlaceholder` (offered by 2.1.353, not in C.1) is `internal` with no keys, and each map's default names the tool (`tool: /tool`; C.1's default has no facet), so a card and the audit say which tool fell to `other`. The keys C.1 lists from the published interfaces stay, also those 2.1.353 does not send (`allowed_domains` on Bash and Monitor, Agent's `name`, `team_name`, `mode`).
7. **A `list` rule's `path` is the call's `paths`**: `Facets` has no `path`.
8. **The window's `call` event is built in `lib.rs`** from `host::window_event`'s fields (`host.rs` is not MR.4's): `{kind: "call", call_id, tool, input, agent?, action, runtime, map}`; a call without an id keeps the step it had.
9. **App tool results are not rendered**: only the core's refusals are model text; a diff or a check's output is data (it may hold `{tool:…}` itself).
10. **`task_runtime` and `tools_unclassified` are audited now** (§1.7), MR.4 holding the map they name; the notice `runtime.tools_unclassified` is MR.5's.
11. **The kit's scope in MR.4**: the 18 scenarios above. Not built yet, for the milestones whose capabilities they test: `gate.restrictions` (MR.5), `gate.unmapped_is_other` (neither pin offers a tool its map lacks: it would be absent), `app_tool.slow`, `interrupt.streaming`, `turn_end.reasons`, `question.elicitation`, `question.absent`, `controls.*`, `context.report`, `background.stop`, `isolation.parts`, `cwd.follows`, `sub_agent.identity` (MR.5 to MR.9). The profiles stand in for the entries' capabilities until MR.5.
12. **pi's search tools in the kit**: pi 1.11.0's `find` and `grep` run on fd and ripgrep, which pi downloads into its agent folder; a task's agent folder is a fresh one, with `--offline`, so they answer "fd is not available and could not be downloaded" (and the same for rg). The gate scenarios find their sentinel with `ls` on pi; `search` is not in pi's measured classes. A finding for MR.7.

### Answers to the open facts

None of E1 to E19 is settled here. The kit sees E4 and E8 hold again (pi: a held decision cancelled by an interrupt, the settle message in the next request) and adds one fact for MR.7: pi's `find` and `grep` need fd and ripgrep in the task's own agent folder (deviation 12).

### Tests

- `action.rs`: **16** (§12.3's `map_loads_and_rejects`, `match_order_and_extends`, `match_on_pointer`, `facet_forms`, `one_target_and_many`, `labels_load`, `unrecognized_and_unknown_keys`, `malformed_facets`, `loose_booleans`, `escapes`, `default_is_other`, `hash_is_of_the_bytes`, `compiled_once`; and `patterns_and_rendering`, `view_and_reply`, `tool_maps_mirror_for_the_window`).
- `policy.rs`: **11** new (`pi_cases_for_file_shell_and_search`, `acp_cases_by_kind_and_channel`, `every_target_decided`, `other_asks_and_unattended_denies`, `unrecognized_never_allowed_alone`, `unlisted_write_key_asks`, `write_extra_keys_denied`, `app_tool_unknown_denied`, `denials_name_the_runtimes_tools`, `questions_native_and_app_tool`, `skills_from_caps`); every existing case runs through `claude(tool, input)`.
- `approval.rs` 1 (`every_target_is_shown_by_its_facets`), `controls.rs` 1 (`questions_carry_ids`), `prompt.rs` 1 (`system_text_names_the_runtimes_tools`), `runtimes.rs` 1 (`the_tools_field_rule`). **31** new in ade-core.
- `stage_manifest_never_wider` on synthetic actions: **14.14 s before** (the test's own time, 15 s wall), **12.36 s after**.
- e2e: `e2e-runtimes.ps1` gains 2 checks (classify through the built-in maps, and an integrator's map from the data folder): 19.

**Changed tests, and why** (none weakened; each listed above under the behaviour change it follows, and two harness fixes the baseline found): `e2e-pipeline.ps1`'s process tree takes a child only if it started after its parent (check 29 failed once on the owner's `memreduct.exe`, started the day before, whose dead parent's id a process of the 3a driver had reused); `e2e-runtimes.ps1` hands `classify` its lines as a file (a PowerShell pipe put a BOM before the first line, which the core reads as JSON); the policy tests' helpers (`decide`, `decide_in`, `decide_ctx`, `escalate`, `claude_code_flag`, `write_targets`, `may_change_files`) are wrappers that apply the Claude Code map, so every case keeps its words; `workflow_and_skill_rules` takes the skills from the entry; `a_subagent_call_that_asks_for_isolation_is_refused` takes the keys from the map's escapes; controls `check_questions` cases read the facet and `build_answers_checks_labels` checks the neutral answer (it was Claude Code's form, which the adapter now writes); runtimes `the_builtin_entries_load_in_their_order` (D.1 now has `tools` and three capability fields); ade-headless's question tests give ids; the e2e suites read `runtime_doubt` for `claude_code` and check `class` (and, on cards, `action`, `runtime`, `map`) where they read decisions.

**Mutation proofs** (in place, the guarding test run, the file restored byte for byte and its sha256 compared): **4 of 4 caught**, one at the second attempt.

| Rule taken out | Caught by |
|---|---|
| M1 the unrecognized-keys rule (§12.3's) | policy `unrecognized_never_allowed_alone`, `unlisted_write_key_asks` |
| M2 a write's escapes are refused | policy `write_extra_keys_denied` |
| M3 `other` counts as a file change (NY4) | policy `other_asks_and_unattended_denies` |
| M4 the Claude adapter finds an answer's question by its id | the kit's `question.native`. **Not caught at first**: its check found each label anywhere on the line; it now reads each question's own answer, between its text and the next question's |

### Baseline

| Command | Result |
|---|---|
| `cargo test -q -j 1 --offline --workspace -- --test-threads=1` (cargo lock) | on the final tree: ade-core **426 passed**, 1 ignored (673 s; 395 before, 31 new); ade-headless 10 passed; secure-ade 7 passed; no warning. A first run on the unfinished tree failed 3 tests whose texts MR.4 changes (the nudge, the gate host's Edit, the extra-key reply), rewritten as listed |
| typechecks | `adapters/claude-code` 0 errors; `adapters/pi` 0 errors; window `npx tsc --noEmit -p tsconfig.json` 0 errors |
| `npm test` | **299/300**. The one failure is not MR.4's: `npm test runs every node test file in tests/` names `tests/pi-next.test.mjs`, written at 23:48 to 23:53 by the work built ahead for MR.7, whose section above says MR.7 folds it into `adapter-framing.test.mjs` and leaves `package.json`'s list as it is |
| `npm run build` | built (`index-kDj5ub2x.js`), with the existing warning about a chunk over 500 kB |
| e2e (cargo lock, scratch data) | fake-model **10/10**, openai **14/14**, memory **15/15**, plan **19/19**, escapes **17/17**, controls **48/48**, runtimes **19/19** (18/19 before the classify fix above), pipeline **38/38** (37/38 before the process-tree fix above; 149 s). Run before the last change, C.1's published keys put back into the Claude Code map (deviation 6): 2.1.353 sends none of them |
| `tests/conformance/run-all.ps1` (cargo lock, the final map `claude-code@c91593d6290a`) | **2/2 runtimes passed**: Claude Code 2.1.353 16 passed, 0 failed, 2 absent; pi 1.11.0 14 passed, 0 failed, 4 absent (61 s) |
| hidden characters (`scan-hidden-src.cjs`) | 0 |

### Not verified

- **The real window (Tauri) against MR.4's core**: the core's `call` events and cards carry the action in WR2's shapes, checked in the e2e suites' events and the unit tests, not in the app. The window lane's catalogs hold the six new codes with the core's arguments.
- **The ACP map on a real agent** (MR.8), and pi's map in a task of the core (MR.7): both through the policy's unit tests and `ade-headless classify` only.
- **The kit's scenarios not built yet** (deviation 11).

### What later milestones need to know

- **MR.5**: `PolicyCaps` (questions, skills, app tool naming) is where the effective capabilities go; the three capability fields of `claude-code.json` are the start of its `capabilities`. The kit's profiles hold the capabilities until the entries declare them: `meets()` in `run.mjs` reads `needs` against them. `init.restrictions` is still empty.
- **MR.7**: pi's `find` and `grep` need fd and ripgrep in the task's agent folder (deviation 12). The pi map is the core's; a pi task's calls will be decided by it as the unit tests and the kit decide them.
- **MR.8**: the ACP map classes by `kind` and `channel`; an OpenCode map `extends: "acp"` (`<data_dir>` maps may too). The kit's fake model inverts only pointers into `input`: hints (ACP locations) need a profile rendering or an ACP-side fake agent.
- **WR3 and the window lane**: `tests/fixtures/tool-maps-mirror.json` holds 33 calls of four maps (every class, several targets, a label, unknown and malformed keys, escapes) with the actions the core sends (`Action::view`); `tests/actions.test.mjs` builds its own actions today and can read these.
- **`docs/host-protocol-v2.md`** says the `tool_call` reply's `action` comes from MR.4: it does now.
---

## WR3 Action cards and steps

Built on 2026-12-24 and 25 (night) on the window track, on the mock and on MR.4's contract while MR.4 was built beside it; checked against what MR.4's core writes once its section and `tests/fixtures/tool-maps-mirror.json` landed (`Action::view`, `with_action`, approval.rs's card diff, the reasons policy.rs writes in code form). Every file was backed up before its first edit.

### What was built

**Files.** New: `tests/actions.test.mjs`, `docs/ui/33-action-cards.png`, `docs/ui/33-observed-step.png` (each also `-1280`). Changed: `src/call.ts`, `src/util.tsx`, `src/controls.ts`, `src/views/{Approval,Task,Inspector,Run,Controls}.tsx`, `src/i18n/locales/{zh-CN,en}.json`, `src/i18n/params.ts`, `src/dev/mock.ts`, `src/dev/controls-gallery.tsx`, `tests/ui-state.test.mjs`, `tests/controls.test.mjs`, `tests/ui-layout.mjs`, `tests/ui-keys.mjs`; outside the list `src/controls.css` and `package.json`'s test line (deviation 1).

- **Cards by class and facets** (`src/call.ts` `describeCall(input, {diff, truncated, action})`). Each class draws its facets (§8.5): `read` its paths; `write` and `edit` per target the path, a delete or a move, the core's diff, the content, each edit (「把旧文本换成新文本」, with 「（文件里每一处都换）」, or 「第 n 处修改」), a notebook cell, the runtime's own diff; `run_command` the command, who runs it, the time limit, a background badge; `search` the folder and the patterns; `list` the folder; `web_fetch` and `web_search` the URL or the query; `spawn_agent` the kind, the prompt, a background badge. Every other class, a class the window does not know and a call without the core's action show every field under its own name. A facet's part stands for the input key that holds its value (compared as JSON values); a key the map does not list, an escape and a yes/no never stand for one (deviation 3); every key lands in exactly one part. A key the map does not list is marked 「不认识的字段」 on the classes whose rule reads facets, not on `plan`, `internal`, `app_tool` and `other` (§1.1). A call that changes several files lists each file as a group (open at first, folding from its head) with its own section of the core's diff, which approval.rs sends one file after another; a section no target names comes before the groups. An input that is not an object is shown whole. `LABEL` and its Chinese literals are gone: a part is named by a `call.field.*` key or by the input key as written (data).
- **The card's head** (`Approval.tsx` `CardHead`): the class's icon and verb (`action.<class>.verb`), or the tool map's own label (data, in the language shown, else English); the core's `target` (an app tool by its catalog name) and the count of files; then, quieter, the runtime chip, the runtime's name (`runtime.<id>.name`, else its id) and the raw tool name in mono, its accessible name `approval.runtime_chip`. 「原始调用」 folds under a chevron: the tool, the input as formatted JSON, `approval.raw.map`, the hints when an event carries them; 允许 never waits for it. The reason's `runtime` argument is said by the name. The inspector names the task beside the head.
- **Steps** (`Task.tsx`; `Controls.tsx` `ToolLook`, `useCallName`): icon and label from the class (`CLASS_LOOK`, `action.<class>.label`), an app tool by its name (`app_tool.<id>`), or the map's label; a call of class `other` without a label, or without the core's action, by its raw tool name in mono. The target by class (`call.ts` `stepTargetOf`, `controls.ts` `toolTarget`): a plan's progress, an app tool's field, a sub-agent's description, the question count, the script's size, the skill, else the core's target (paths relative to the worktree). A call that ran without asking: amber outline and 「未经询问」 with its tooltip. The expanded step shows the raw tool name (with the runtime chip when the task names its runtime). The working line, the activity's summary, the check's 通过/未通过 and the changes tab's refresh (`CHANGE_CLASSES`) go by class.
- **The core's notes** in a task say a `runtime` argument by the runtime's name and a `class` argument by the class's label (`useNamedMsg`): 「Claude Agent 没有先问就运行了一个「写入」调用，而它本应先问；已记录」.
- **Runs**: an automatic refusal is named by its class when the record has one (`AutoDenied.class`, MR.6), else by its raw tool name.
- **Catalogs**: Appendix B's `action.*` (the verbs, `change.*`, `targets`, `background`, `observed`, `observed.tip`), `app_tool.*`, `approval.raw.*`, `approval.runtime_chip`, `call.field.*`; Appendix A's `core.policy.ask.other`, `.ask.unrecognized`, `.ask.no_path`, `.write_extra_keys`, `.app_tool_unknown`, `core.runtime.coverage_violation` (deviation 2). The 32 `tool.*` keys are removed (`REMOVED` in `tests/controls.test.mjs`). `params.ts` types the five new parameters.
- **Mock**: every call is classed through the core's own built-in maps (`crates/ade-core/runtimes/tools/*.json`, imported and read by a small reader of the forms Appendix C uses; the map tags are the core's) and sent as MR.4's core sends it: `call` instead of `tool_use`; `action`, `runtime` and `map` on approvals and decisions. New hooks: `card=write|multi|run|other` (Claude Code's Write with the core's diff; an integrator's patch of three files with the combined diff, §1.6's `acme-agent`; pi's bash with a key its map does not list; the integrator's tool its map names but does not class), `raw=1`, `observed=1` (two calls that ran without asking, the first a coverage violation said once).
- **Gallery**: `?gallery=controls&area=cards`: a card of every class as the three maps class them, several files, a map's label, a class the window does not know, a hostile one, and the steps by class with one that ran without asking.

### The contract WR3 reads (as MR.4 sends it)

- `action` on `call`, `call_observed`, `permission` and `permission_resolved`: `Action::view`, `{class, target, unrecognized, malformed, escapes, label: {data: {"zh-CN", "en"}} | null, facets?}`, facets as `Facets` serializes them; `runtime` and `map` beside it. The permission's `diff`: one target's diff after another.
- `hints` on a permission event, when the core adds them (ACP, MR.8): shown in the raw fold; `src/api.ts` (not WR3's) does not type them yet.
- `notice {msg: {code: "runtime.coverage_violation", args: {runtime, class}}}` (MR.5); `AutoDenied.class` (MR.6).

### Deviations

1. **Files beyond WR3's list**: `src/controls.css` (the list names no stylesheet; the cards' and steps' rules under their own prefix `axn-`, in the sheet the same views load) and `package.json`'s test line (the new test file).
2. **Catalog keys beyond the list's four groups**: `approval.runtime_chip` (Appendix B, the chip) and six Appendix A codes the cards and the task say: the five reasons MR.4 writes in code form and the violation MR.5 sends. Without them a card shows a code.
3. **A yes/no stands for no key**: `replace_all` and `run_in_background` stay fields beside the label or badge that says them. Two listed keys may both say true (Bash's `run_in_background` and `dangerouslyDisableSandbox`); absorbing one could hide the other under the wrong name.
4. **Agents' rows** (calls of a workflow agent without a step) draw by class only when the row has an action (`AgentAct.action`); `src/state.ts` (not WR3's) does not keep the permission's action on the row, so those rows show the raw tool name in mono for now (`wfask`).
5. **`toolMeta` stays in `src/util.tsx`** for `App.tsx`'s attention note only (not WR3's file), which still names a call through Claude Code's tool names.
6. **No monogram on the card's runtime chip**: no list of runtimes reaches the task views (`App.tsx` passes none); the chip says the name.
7. **`describeCall` takes the input first**: the class decides, not the tool's name. A call without the core's action is drawn as `other` (§8.1); before MR.4 such a card went by Claude Code's tool name.

### Answers to the open facts

WR3 settles none of E1 to E19.

### Tests

- **`tests/actions.test.mjs`** (new, 9): every class renders (parts, verb and label in both languages, the facet parts and their labels by class); every input key in exactly one part (a key the map does not list or an escape stands for no facet and is marked where the class reads facets; a yes/no stands for no key; key order; a non-object input; inherited names); several targets (groups, the core's combined diff split per file, a section nobody claims, the cut on the last, a delete and a move, the count in both languages); the split itself and `sameFile`; a map's label; a class the window does not know; **the core's own 33 actions of `tool-maps-mirror.json`** (every class, every key once, unlisted keys apart and marked, every part named, labels and verbs in both catalogs); the raw fold; steps by class, the observed mark, the violation note and the policy reasons rendered.
- **`tests/ui-state.test.mjs`** (76, none new) and **`tests/controls.test.mjs`** (80, none new): rewritten as below.
- **`tests/ui-layout.mjs`**: 6 views (`cardwrite`, `cardmulti`, `cardrun`, `cardother`, `cardraw`, `observedstep`), each with what must be in sight and a behaviour check (165 views). **`tests/ui-keys.mjs`**: the raw-call fold by keys (36 checks).
- `npm test`: **301/302** (see Baseline).

**Changed tests, and why** (none weakened):
- ui-state "an approval card shows every field…" → "…by its class and facets": the same calls with the actions the core sends (C.1, C.2); every assertion kept in kind; part keys are facet ids, labels catalog keys; `replace_all` stays a field (deviation 3); MultiEdit, `other` in 2.1.353's map (§1.4), became pi's list of edits.
- ui-state "a long or hostile field…": `describeCall` takes the input first.
- ui-state "a key named like what every object inherits… (W7)": labels are the keys as data (no table); the app tools' targets moved from util.tsx to call.ts (`Object.hasOwn`).
- ui-state "a card of a class the window does not know…": a known class goes by its facets (WR2's test said "until the cards go by class (WR3)"); no action shows every field.
- controls "decisionKey and toolKey" → "decisionKey": `toolKey` and its seven keys are removed (Appendix B "Removed").
- controls "toolTarget": by class from facets (question count, script size or name, skill); the other classes keep the row's target (tested in actions.test.mjs).
- controls "decisionLook and toolLabel", "workingLine": `toolLabel` by class, app tools by id, the map's label as data.
- controls "the catalogs hold every key of the appendices": `REMOVED` (32) out of step 5's appendix set and absent from both catalogs; `ADDED` loses its 25 `tool.*`; `FIRST` gains `app_tool`, `call`, `approval`. "every key renders": samples for `keys`, `class`, `id`.

**Mutation proofs** (§12.3 assigns none to WR3; three of my own, each in `src/call.ts` in place, the two test files run against a baseline run, the file restored and its sha256 compared): **3 of 3 caught**.

| Rule taken out | Caught by |
|---|---|
| M1 a key the map does not list, or an escape, never stands for a facet's part | actions "every input key lands in exactly one part…" (not caught at first: its keys came after the listed ones; they now come first) |
| M2 a yes/no stands for no key | actions "every class renders…", "every input key lands in exactly one part…" |
| M3 a key the map does not list is marked where the class reads facets | actions "every input key lands in exactly one part…", "several targets…" |

### Baseline

| Step | Result |
|---|---|
| typechecks | window `npx tsc --noEmit -p tsconfig.json`, `adapters/claude-code`, `adapters/pi`, `adapters/pi-next`: 0 errors |
| `npm test` | **301/302**. The failure is not WR3's: "npm test runs every node test file in tests/" names `tests/pi-next.test.mjs` (the work built ahead for MR.7, which MR.7 folds into `adapter-framing.test.mjs`) |
| `npm run build` | built (`index-Cml-7jZ4.js`), the existing warning about a chunk over 500 kB; the mock and the galleries are not in `dist` |
| layout check, build server (while iterating) | the 6 new views and the 10 they change (`task`, `taskstep`, `approvals`, `approvalsproto`, `approvalsbad`, `approvalslongkey`, `approvalsstage`, `runasks`, `wfask`, `hostilewfask`) at 1080×660, 1280×720, 1440×900: zh-CN and en each 48 states, 42 behaviour checks, **no finding**; information: truncated 10 (the sidebar's names, the tray, a long command); page errors 0 |
| layout check, local, final tree (browser lock, the owner's dev server on 5173) | the same 16 views and the gallery's `area=cards` at the three sizes: zh-CN and en each 51 states, 42 behaviour checks, **no finding**; truncated 10; page errors 0. After the last change (the combined diff, the core's map tags) `cardmulti`, `cardraw`, `cardwrite` again in both languages: 9 states, 9 behaviour checks each, no finding |
| `node tests/ui-keys.mjs`, local | **36/36** |
| hidden characters (`scan-hidden-src.cjs`) | **0** (213 files) |

Not run, as the task says: cargo and the e2e suites (WR3 changed no Rust, adapter or e2e file), the full sweep and the crawl.

### Looked at

The pictures of the six views at 1280×720 in zh-CN (from the build server) and of `cardmulti` and `observedstep` at 1440×1400 and 1280×720 (locally, now `docs/ui/33-*`): the head reads 「写文件 C:\code\acme-web\package.json」 above 「Claude Agent · Write」; three files each with its diff, the patch the runtime sent folded under 「展开全部」 with 允许 waiting for it; pi's `env` amber with its mark; 「部署预览环境」 heading the integrator's card and 「原始调用」 opened on its tag; two steps outlined amber with 「未经询问」 and the core's line once between them. `wfask`'s agent row shows `Bash` in mono (deviation 4).

### Not verified

- **The real window (Tauri)**, and MR.4's core events played into the window: the cards were checked against the core's own actions (`tool-maps-mirror.json`) and its code, on the mock.
- **An ACP agent's hints** in the raw fold: no core sends them yet.

### What later milestones need to know

- **`src/state.ts`** (a later window item or the final check): `withAct` keeps the permission's and the decision's action on the agent's row (`action: e.action ? knownAction(e.action) : null`); the rows then draw by class (deviation 4).
- **`App.tsx`**: the attention note names the call by its class (`useCallName` of `src/views/Controls.tsx`, with `asked.action`), and `toolMeta` goes from `src/util.tsx`; a list of runtimes passed to the task views gives the chip its monogram (`RuntimeGlyph`).
- **MR.5**: `call_observed` and `runtime.coverage_violation` are drawn; `runtime.tools_unclassified` has no catalog key yet.
- **MR.8**: the permission event's `hints` belong in `src/api.ts`'s `PermissionEvent`.

**Open after WR3, listed by the gatekeeper for WR4 to WR6 or the runtime check** (each is outside WR3's files):
- A workflow agent's rows still show the raw tool name: `src/state.ts` does not keep the call's `action` for them.
- `App.tsx`'s attention note still names a call through the old Claude Code tool-name table (`toolMeta` in `src/util.tsx`, deviation 5); it should go through the action, as the cards do.
- The card's runtime chip has no monogram, because no runtime list reaches the task views.

---

## Built ahead for MR.8

Built on 2026-12-25 (night) while MR.5 ran, in side folders: `adapters/acp-next/` (`main.ts`, `client.ts`, `options.ts`, `package.json`, `package-lock.json`, `drafts/`), `adapters/mcp-relay-next/main.ts` and `adapters/acp-next/acp-next.test.mjs`. Nothing else in the tree changed. On `@agentclientprotocol/sdk` 2.16.1 (its `unstable` entry, no MCP entry) and zod 4.6.7 from npm's cache. Details for MR.8: `adapters/acp-next/HANDOFF.md`.

### What is done and tested

- **The adapter**: v2 to ACP v1 and back (§5.3); the agent is data: the core passes the entry's `models`, `controls` and a new `config` recipe in `init.runtime.mapping`, from which the adapter injects the agent's configuration (the rule that asks, the gateway with the token in a variable, refusals for `init.restrictions`, the relay, the system text as a file) and maps config options to the model and controls. Permission requests are `tool_call {phase: "ask"}` answered with the one-call option (D7); `fs` calls are `tool_call {channel, phase: "pre"}` on the call of their path; calls that end unasked are `call_observed`; forms and the question tool are `question`; a refusal the agent ends its prompt at continues the turn with the core's words; the interrupt is `session/cancel` with every request withdrawn; the probe; not signed in.
- **The relay**: a stdio MCP server on plain JSON-RPC 2.0, on the adapter's named pipe after sending its key.
- **Drafts**: `opencode.json` (gateway and own login, the measured facts), `gemini.json`, `codex.json`, `goose.json` (declared coverage, no tested version), `acp-registry.json` (the form; not taken, no download), `tools/acp-opencode.json` (a rule per OpenCode tool with its keys). The core's own loader (`ade-headless runtimes --problems`, MR.4's build) loads all four and the map with no problem, and `ade-headless classify` classes 17/17 OpenCode calls as drafted, none with an unrecognized key.
- `node --test adapters/acp-next/acp-next.test.mjs`: **9/9** (a scripted fake ACP agent on the SDK's agent side, every message held to the v2 schema and every answer to ACP's). The typecheck: clean.
- **The real OpenCode 2.6.7** against a fake model (scripts in the scratch folder, the core played, the draft entry as the core passes it): gateway turn 23/23, restrictions 4/4, interrupt 6/6, questions 4/4, probe 4/4, own login 9/9: **50/50** checks; 45 model requests, 41 with the task's key and 4 with the user's own; nothing through the proxy; no process left.
- **Mutation proofs**: 3 of 3 caught (the one-call option, unasked calls as `call_observed`, the refusals after the rule that asks).

### What MR.8 still does

Move `adapters/acp-next/` over `adapters/acp/` and `adapters/mcp-relay-next/` over `adapters/mcp-relay/` keeping backups (sha256 before and after; the relay's path in `main.ts`); fold `adapters/acp-next/acp-next.test.mjs` into `tests/adapter-framing.test.mjs` (the `package.json` test line then stays); validate and move the drafts (take the registry snapshot first, with the owner's OK); the core side: `mapping` with `config` and `agent.ask_all` in `init`, the acp adapter command, the field rules (`config`, `start_only`, `acp_protocol`), the tool map, the kit's OpenCode profile and scenarios, `tests/e2e-runtimes.ps1`, `README.md`.

### Facts found on OpenCode 2.6.7

The ask rule asks before every tool (the relay's too); a call is `in_progress` before it asks. `codemode: false` on the relay's server gives the app tools as `ade_<id>` (through ACP's `mcpServers` only Code Mode reaches them, E10). `instructions` carries the system text; `agents.title.model` moves the title request. `OPENCODE_DISABLE_PROJECT_CONFIG` keeps the repository's `opencode.json` and its `AGENTS.md` out; `OPENCODE_DISABLE_FREE_MODELS` takes `opencode/*` off. Deny action `edit` takes `write` and `edit` (`write` takes nothing); with `execute` denied (web off: Code Mode can fetch) 12 tools of OpenCode's own appear. The prompt's usage counts input without the cache, and the title request is in none. The effort takes effect only before the first prompt. In own login the injected rule outranks the user's own allow rule. OpenCode's `question` tool asks, then sends a form.

### Deviations from the spec

1. `mapping.config` and the entry's `config` section (§3.4, §4.2 have neither; §5.3 and §7.1 give no format).
2. OpenCode's relay in its own configuration with `codemode: false`, not `session/new`'s `mcpServers`; its system text an `instructions` file, not the first prompt.
3. `call_observed` decided at a call's end, not at `in_progress`.
4. A refusal the agent ends its prompt at continues the turn (§5.3: `interrupted`); the core's words reach the model in a prompt of the adapter's, so the kit's "error result with the core's words" cannot hold for ACP.
5. One `usage` per prompt without `token_usage` (§3.5: per response), so the core's turns count prompts; OpenCode's input counted without the cache.
6. `start_only` controls (OpenCode's effort) refused after the first prompt; no v2 capability hides them yet.
7. Gateway isolation `loads: []` (E10 saw `AGENTS.md` without the project switch); own login loads the user's whole OpenCode configuration.
8. The registry snapshot not taken; gemini, codex and goose with no `protected_paths` (MR.11's), range `>=0.0.0`, no `CODEX_PATH` companion.
9. Open for MR.8's core: `shell`'s `workdir` (an escape?), OpenCode's question shape (`multiple`) at the gate.

**Moved by the gatekeeper (2026-12-25):** the ahead test was `tests/acp-next.test.mjs`; `tests/ui-state.test.mjs` requires every `tests/*.test.mjs` to be in the npm test line, so main-lane `npm test` runs failed one test while it sat there. It now sits at `adapters/acp-next/acp-next.test.mjs` (its root found two folders up, its imports relative to its new folder), out of `npm test` until MR.8 folds it into `tests/adapter-framing.test.mjs`.

---

## MR.5 Capabilities and restrictions

Built on 2026-12-25 (night) on the core track, after MR.4, beside the window lane (WR3, WR4) and the work built ahead for MR.8 in the same tree. The owner's answers as before: Claude Code on API keys through the gateway (Q1), only pi and OpenCode installed (Q6), the spec's defaults for the rest. Every changed file was backed up before its first edit.

### What was built

**Files.** New: `crates/ade-core/src/caps.rs`; `tests/conformance/scenarios/{gate.restrictions,controls.model_switch,controls.effort,controls.fast,controls.workflows}.json`. Changed: `crates/ade-core/src/{lib,runtimes,controls,taskctl,pipeline,providers}.rs`, `crates/ade-core/runtimes/claude-code.json`, `crates/ade-core/messages.json`, `adapters/claude-code/{main,controls}.ts`, `tests/e2e-runtimes.ps1`, `README.md`; outside the list: deviation 1. `model-table.json` needed no change: it keeps `fast` and `ultracode` per model, and its background row already reaches the adapter as `init.model.secondary` (the provider's `fast_model`); providers.rs now says both (§10.1 item 7).

- **The record** (`caps.rs`, §2.1, §2.2): `Level` (one this core does not know reads `observe`); `Caps`, the effective record with gate coverage written out per class, read through accessors (level, switchable, containable, questions, skills, app tool name, controls, `offers(op)`); `effective(declared, measured, reported)`: the report narrows field by field (lists to the items both name, flags only off, numbers only lower with `null` as no limit, strings down `ORDERED` or to `none`) and coverage class by class (only lower; `off` only where `gate.switch_off` lists the class, `contained` only where `gate.contain` does; a declared `off` stays); the kit's measurement replaces the declaration class by class; the paths a report would have widened are returned.
- **Needs and restrictions** (§2.3): `needs_control` (read-only role or phase: write, edit; shell off: run_command; web off: the web classes, soft on a plain task; a stage: every class at `pipeline::STAGE_LEVELS`, pre or off); `plan` (off: what the manifest allows no call of and the adapter can switch off, and a needed class not gated at pre; contain: one it can only contain; a shell-off role's run_command gated at pre stays on, F28); `meets` (`runtime.coverage_short {runtime, classes}`, `runtime.stage_needs_full`, `runtime.stage_needs_app_tools`); `Ledger` (each call's class, whether a request decided it; at most `LEDGER_MAX`).
- **The registry** (`runtimes.rs`): `capabilities` required, with its field rules (§2.2's required fields; a phase; an ask phase or `pre_can_wait: true`; coverage by class or `*` and known level; `switch_off`/`contain` by class; the enum fields; `app_tools.name` with `{id}` unless `via: none`; effort levels by name; `tested[].coverage` the same); `measured()` (the tested version's coverage, else the nearest tested version's below it; an opaque scheme only its own version); `declared_caps()`; `ProbeRecord.caps` (the probe's report); `RuntimeStatus.caps` is the effective record.
- **Claude Code's entry**: §2.1's column whole.
- **Controls** (`controls.rs`): `RuntimeControls`; `resolve` takes it: effort fitted to the levels model and runtime both take, thinking off only where the runtime can switch it off, fast and ultracode only with `fast`/`workflows`; coupled: thinking off is the knob's lowest level, sent without an effort.
- **Ops** (`taskctl.rs`): `ctl_task` refuses a control the runtime does not offer before anything is sent (`task.ctl.not_offered {op, runtime}`; `caps::OPS`: effort, fast, ultracode, model, stop_subtask, context; the interrupt always); effort levels and a model switch's fitted effort are the model's that the runtime takes; fast mode's reason says `not_offered` first; `reasoning_levels` keeps only the runtime's effort levels (none: no `reasoning_effort`).
- **The core** (`lib.rs`): a task finds its runtime and the effective record (declaration, measurement for its version, the probe's last report) before its manifest, whose controls it narrows; `caps::plan` refuses the task or gives `init.restrictions`; `task_runtime` audits `restrictions` and `soft`; `TaskInfo.runtime_caps`. At `ready` the session's report narrows the record: `caps_widened_ignored {fields}`, `task_caps {coverage}`, `UiEvent::RuntimeCaps` when it changed; a hard need the reported levels do not meet ends the task (deviation 6). A `call` records its class, a `tool_call` that it was decided; a `call_observed`, or a successful `result` no request decided, at pre or off is `coverage_violation {call_id, runtime, class, level}`, counted as a change where the class can make one, `runtime.coverage_violation` shown once. `runtime.tools_unclassified` shown once. `preview_task` (§8.2's dry run). The policy reads questions, skills and app tool names from the record.
- **pipeline.rs**: `STAGE_LEVELS`, `stage_runtime`; a stage that cannot run on its runtime is refused at its start, as `runtime.none_ready` is.
- **The Claude adapter**: `CLASS_TOOLS` (write: Write; edit: Edit, NotebookEdit; run_command: Bash, PowerShell, Monitor; web_fetch, web_search, workflow), its keys the entry's `switch_off`; `disallowedTools(init.restrictions.off)`; `restrictionRefused` → `fatal host.restriction_failed` before Claude Code starts; `ready.caps` in task and probe mode: the classes switched off, and `settle`, `batch_context`, `compaction_context` `none` (deviation 4).
- **messages.json**: the five `runtime.*` codes above (`coverage_short`, `stage_needs_full`, `stage_needs_app_tools`, `coverage_violation`, `tools_unclassified`) and `task.ctl.not_offered`.
- **The kit**: capabilities are the core's effective record (`ade-headless runtimes --json --check <id>`, the probe's report in it), the declaration the entry's; a profile keeps capabilities only for a runtime no entry names (pi until MR.7); `needs` gain `restrictable` and `offers` (`OPS` mirrored); the new scenarios read the wire through the profile's `controls`; the fake records `speed` and a tool's `type`.

### The kit's runs

| Runtime | Passed | Failed | Absent |
|---|---|---|---|
| Claude Code 2.1.353 (the pin) | 21 | 0 | 2 (`question.app_tool`: it asks natively; `settle.native`: its report says `none`) |
| pi 1.11.0 (the spike, `--exe`) | 14 | 0 | 9 (no switch-off or controls in its profile before MR.7; no ask phase; no questions) |

`gate.restrictions` on Claude Code: six classes off, reported off, none offered in 7 requests, six calls each answered "No such tool available", no effect. `controls.effort`: each of the five levels in the next request's `output_config.effort`; `controls.fast`: `speed: fast` after on, none after off; `controls.model_switch`: the new model from the next turn.

### Deviations

1. **Files outside MR.5's list**: `crates/ade-core/src/runs.rs` (two lines: `build_manifest`'s new parameter; the stage preview passes `RuntimeControls::all()`, its duties read no control); `src-tauri/src/main.rs` (`preview_task` registered: the window has no other way to §8.2's dry run); `tests/adapter-framing.test.mjs` (the controls.ts test, one new test); `tests/e2e-{memory,plan,pipeline}.ps1` (the behaviour change below); the kit's `run.mjs`, `fake-model.mjs` and `profiles/claude-code.json` (the new scenarios need kit code).
2. `Entry.capabilities` stays `Option<Value>`, required by a field rule (`Entry::declared`), so policy.rs's test helper is unchanged.
3. **No `ready.runtime.raw_caps`, no `interrupt: abort` without `interrupt_receipt_v1`** (§5.1): the SDK's initialize answer has no capabilities list, and `system/init` comes only after the first prompt, which waits for `ready`. The adapter reports no interrupt field; the declared `receipt` holds.
4. The adapter narrows `settle`, `batch_context` and `compaction_context` to `none` until step 6 builds them; the entry keeps §2.1's values.
5. The status's report is the probe's only: a task's `ready` carries that task's restrictions, so it does not replace it.
6. A hard need the session's reported levels do not meet ends the task at `ready` (`task_coverage_short`, the refusal as a notice): §2.3 names the check at start; this holds the levels it compared.
7. `UiEvent::RuntimeCaps {task_id, runtime_caps}` is new, so the window hears of a narrowed record (it ignores the kind until WR4 reads it). `preview_task` returns `TaskPreview {refused?, runtime?, runtime_caps?, restrictions?, soft[]}`.
8. `controls.workflows` on Claude Code: `set_workflows` off keeps the Workflow tool offered (the core's policy refuses it while off); Claude Code adds "Ultracode is off …" to the conversation and "Ultracode is on" again after on. The kit counts those lines (the profile's marks).
9. Catalog keys: the window lane added `core.runtime.coverage_short`, `.tools_unclassified` and `core.task.ctl.not_offered` at 00:50; `core.runtime.stage_needs_full` and `.stage_needs_app_tools` are still to add.

### Behaviour changes (§10.1 item 13), with the tests they changed

A read-only role's or phase's task has no write tools: its Write is answered by Claude Code ("No such tool available") and never reaches the core. e2e-memory: 'reviewer Write refused by policy' became 'reviewer Write: no such tool, nothing decided' (the step after it, no decision, `task_runtime.restrictions.off` has write), and the handoff's core denials ≥ 1 (was ≥ 2: the Write no longer reaches the core). e2e-plan: 'read-only phase: implementer Write refused, no such tool' (the same three facts). e2e-pipeline check 17: the reviewer's Write the same way. No check was removed.

### Answers to the open facts

None of E1 to E19. Seen: Claude Code 2.1.353 answers a call of a disallowed tool with an error result and no hook; the 28 audit logs of the e2e runs have no `coverage_violation`, `caps_widened_ignored`, `task_coverage_short` or `tools_unclassified` (the hook saw every call).

### Tests

- `caps.rs` **9**: `effective_is_intersection`, `widening_report_ignored`, `measured_coverage_over_declared`, `needs_control_cases`, `off_and_contained_meet_needs`, `restrictions_asked_for`, `stages_need_app_tools`, `violations`, `controls_and_ops_from_the_record`.
- `controls.rs` 2 (`resolve_with_caps`, `coupled_thinking_is_one_control`), `taskctl.rs` 1 (`ops_not_offered`), `runtimes.rs` 1 (`measured_coverage_by_version`; `entry_rules` gains 15 cases and a whole pi-like gate), lib.rs 5 (`restrictions_sent_and_reported`, `coverage_short_refuses_start` with `preview_task` and a stage, `coverage_violation_noticed`, `observed_calls_count_as_writes`, `ops_not_offered_by_the_runtime`). **18** new in ade-core.
- `tests/adapter-framing.test.mjs` 1 new (the adapter refuses what it cannot apply); e2e-runtimes 3 new checks (22).
- **Changed, and why**: runtimes `the_builtin_entries_load_in_their_order`, `the_tools_field_rule` (policy caps from the record; `capabilities` is required, so the bare case is a bare record), `status_rows_and_fields` (`caps` was null until MR.5; now the record, narrowed by this program's probe and not another version's), `versions_and_ranges` (`Tested.coverage`); controls `resolve_controls_only_narrows`, five lib tests and one runs test that build a manifest (`RuntimeControls::all()`); taskctl `a_stage_is_locked_a_plain_task_is_not`, `a_task_may_use_its_model_and_the_background_model` (the new parameters, two assertions added); adapter-framing "init.controls become Claude Code's options" (`disallowedTools` takes `init.restrictions.off`; the web and Workflow cases kept); the three e2e checks above; the kit's `caps_within_declared`, `usage_units`, `coverage_measured` read the entry's declaration or the core's record.

**Mutation proofs** (in place, the guarding tests run, the file restored and its sha256 compared): **6 of 6 caught**.

| Rule taken out | Caught by |
|---|---|
| M1 the coverage refusal (§12.3) | caps `restrictions_asked_for`, lib `coverage_short_refuses_start` |
| M2 the restriction request (§12.3) | caps `restrictions_asked_for`, lib `restrictions_sent_and_reported` |
| M3 the coverage violation (§12.3) | caps `violations`, lib `coverage_violation_noticed` |
| M4 a report only narrows | caps `widening_report_ignored`, `measured_coverage_over_declared` |
| M5 a control the runtime lacks is not sent | lib `ops_not_offered_by_the_runtime` |
| M6 the adapter switches the asked classes off | adapter-framing "init.controls become …" |

### Baseline

| Command | Result |
|---|---|
| `cargo test -q -j 1 --offline --workspace -- --test-threads=1` (cargo lock) | ade-core **444 passed**, 1 ignored (685 s; 426 before, 18 new); ade-headless 10; secure-ade 7; no warning |
| typechecks | `adapters/claude-code` and `adapters/pi` clean; window `npx tsc --noEmit -p tsconfig.json` clean (`adapters/acp` does not exist yet) |
| `npm test` | **310/310** |
| `npm run build` | built (`index-KVZqwdWY.js`), the existing warning about a chunk over 500 kB |
| e2e (cargo lock, scratch data) | fake-model **10/10**, openai **14/14**, memory **15/15**, plan **19/19** (18/19 on the first run: its read-only phase check, changed as above), escapes **17/17**, controls **48/48**, runtimes **22/22**, pipeline **38/38** (153 s) |
| `tests/conformance/run-all.ps1` (cargo lock) | **2/2 runtimes passed** (55 s), the table above |
| hidden characters (`scan-hidden-src.cjs`) | 0 |

### Not verified

- The real Tauri window; WR4 wires `runtime_caps`, `UiEvent::RuntimeCaps` and `preview_task`.
- A pipeline stage refused end to end (a run whose stage fails at its start): the lib unit test only; no runtime in the pins cannot meet a stage.
- Restrictions on pi and ACP agents in the core (MR.7, MR.8); `raw_caps` (deviation 3).

### What later milestones need to know

- **MR.6**: `Core::task_runtime_caps` is where the resolved runtime goes, and `preview_task` resolves the same way; `init.restrictions` and the record are per runtime already.
- **MR.7**: pi's entry declares §2.1's pi column (`switch_off`: write, edit, run_command, search, list); pi-next reports `coverage` and `model_switch: none` in gateway mode, which narrow it. The kit then reads pi's capabilities from the core, and its controls and `gate.restrictions` stop being absent.
- **Step 6**: drop the Claude adapter's `none` for `settle`, `batch_context`, `compaction_context` (`reportedCaps`) when its Stop hook and contexts exist.
- **WR4**: `TaskInfo.runtime_caps` (coverage per class, every class named), `UiEvent::RuntimeCaps`, `preview_task` (`refused` in the code form `create_task` gives, `soft` for the web badge), and the two stage codes of deviation 9.

---

## WR4 Controls by capability, coverage badges

Built on 2026-12-25 (night) on the window track, on the mock and on MR.5's contract as its code stood mid-run (`caps.rs`, `TaskPreview`, `TaskInfo.runtime_caps`); checked against MR.5's section once it landed. Every file was backed up before its first edit.

### What was built

**Files.** Changed: `src/runtimes.ts`, `src/controls.ts`, `src/views/{Controls,Home,Task}.tsx`, `src/i18n/locales/{zh-CN,en}.json`, `src/i18n/params.ts`, `src/dev/mock.ts`, `src/dev/controls-gallery.tsx`, `tests/{controls,runtimes}.test.mjs`, `tests/ui-layout.mjs`, `tests/ui-keys.mjs`; new `docs/ui/34-*`. Not changed: `src/views/Inspector.tsx` (no control of it depends on a capability: a question card waits only where the core sent a question), `src/dev/runtimes-gallery.tsx`.

- **The composer** (`Home.tsx`) follows the agent a task from it runs on: the app default, else the first ready one (WR5 adds the picker), its `RuntimeStatus.caps` through `capsView`. The effort chip and rail take the runtime's levels (`effort.levels` ∩ the model's; a level the model has and the runtime lacks is off with `ctl.effort.runtime.tip`, and the chip's fit says `ctl.effort.adjusted.runtime`); the thinking row only with `thinking.off`; on a coupled runtime (pi) one knob: 「关闭思考」 before the levels where the model can turn thinking off, the chip saying it, a level or 默认 turning thinking on again, the request sending `thinking: off` (the core drops the effort); fast mode, ultracode and the web switch only where the runtime offers them, the choice kept for an agent that does (§8.2). The request's `allow_web` and `thinking` follow. The preview resolves effort against the levels both take and says 「强度 关闭思考」 at the knob's lowest level; its Claude-only "cannot" line is the agent's own isolation sentence (`agents.isolation.none`, §10.1 item 11).
- **Coverage before the start** (§2.3): `coverageShort` (`src/runtimes.ts`) holds the request's restrictions (read-only role or phase, shell off, web off) against the agent's levels, counting a class it can switch off or contain as met (the core asks for that). A hard need it cannot meet holds the send button with `runtime.coverage_short`, the classes by their labels; a short web need and calls run unasked (`runsUnasked`: a class at `ask` or `observe`) show as badges with their sentences (`CoverageBadges`) in one line under the bar with the agent's monogram (`AgentLines`). An agent that decides every call first adds no line.
- **The switch note** (§8.2): when the composer's agent changes while it is shown, `switchDropped` names the controls that left the bar (`ctl.effort.label`, `ctl.thinking.label`, `ctl.fast.label`, `ctl.ultracode.chip`, `ctl.web.label`), judged with what else puts each there (the role, the phase, the model's thinking choice), for `SWITCH_NOTE_MS` (4 s), `role="status"`.
- **The dock** (`ControlDock`, `view` and `runtimeName` props): effort only with levels or the knob, fast mode only with `fast.supported`, the context ring only with `context.report`; the model stays named, its switch off with `task.ctl.not_offered` and no caret where `model_switch` is `none`; on a coupled task the rail has 「关闭思考」 (chosen at start only: `ctl.effort.off.start_only`), and a task started with thinking off shows 「关闭思考」 on a locked effort control. **The tray** only with `background.supported`, 「停止」 only with `stoppable` (`BgTray.stoppable`).
- **The task view** (`Task.tsx`): the dock and tray from `capsView(task.runtime_caps)`; the header's badges from the record with its restrictions applied (`coverageShort(…, applied)`); `TaskRuntime` (context) names the program over its own words (`task.runtime_notice.label {runtime}`, replacing `task.cc_notice.label`) and on the session's line (`task.session.runtime`); a core note's `classes` and a refusal's `runtime` said by their names (MR.5 ends a task whose reported levels fall short with `runtime.coverage_short`; `task.ctl.not_offered` comes as a control's refusal).
- **Catalogs**: Appendix B's `agent.switch.dropped`, `coverage.web_unenforced` (+ `.tip`), `task.session.runtime`, `task.runtime_notice.label`; Appendix A's `core.runtime.coverage_short`, `.tools_unclassified`, `.stage_needs_full`, `.stage_needs_app_tools`, `core.task.ctl.not_offered`; five keys beyond them (deviation 3). `task.cc_notice.label` removed (`RENAMED` in `tests/controls.test.mjs`).
- **Mock**: every task carries `runtime` and `runtime_caps` as MR.5 makes them (coverage written out per class, the session's narrowing, restrictions applied) and controls resolved with the runtime; control ops a runtime lacks are refused with `task.ctl.not_offered`; `create_task` puts the task on the composer's agent and refuses `runtime.coverage_short`; a task on pi or OpenCode makes its calls in that runtime's words (pi's tools; ACP kinds) and its session names that program's version. Hooks: `agent=<id>`, `knob=on|off` (the live task on DeepSeek, whose models can turn thinking off), `cprov=N` (the composer's service), `swap=1` and `adeMock.swap()`.
- **Gallery**: `?gallery=controls&area=runtime` (12 specs: the knob, OpenCode's levels, the coverage line, a refusal, the switch note, the dock on pi and OpenCode, the header's badges, a tray without 停止).

### The contract WR4 reads (MR.5)

- `TaskInfo.runtime_caps` and `RuntimeStatus.caps`: the effective record; the window reads the fields `RuntimeCaps` names, coverage per class or `*` (a level it does not know reads `observe`).
- Refusals as the core gives them: `task.ctl.not_offered {op, runtime}` (the runtime's id, said by its name), `runtime.coverage_short {runtime, classes}` (a list of class names), as a code form from `create_task` or a task notice.

### Deviations

1. **`UiEvent::RuntimeCaps` and `preview_task` are not wired**: the reducer (`src/state.ts`) and `src/api.ts` are not in WR4's list. A task keeps the record `create_task` and `list_tasks` give; MR.5's narrowing at `ready` changes for Claude Code only fields the window does not read (`settle`, `batch_context`, `compaction_context`), and pi's gateway `model_switch: none` (MR.7) will need it. The composer holds the core's rule instead of its dry run: `coverageShort` is `caps::plan` and `unmet` for a plain task's three restrictions (the same levels, `switch_off`, `contain`, soft web), and `create_task` still refuses with the core's own reason. What wires both: `src/api.ts` `{ kind: 'runtime_caps'; task_id: string; runtime_caps: RuntimeCaps }` in `AdeEvent` and `previewTask: (req: NewTask) => invoke<TaskPreview>('preview_task', { req })`; `src/state.ts` `case 'runtime_caps': return withTask(s, e.task_id, (t) => ({ ...t, runtime_caps: e.runtime_caps }));`.
2. **The plain-text hint and `home.preview.no_commands` stay unshown**: they say "/" and "@" reach the agent as text, which holds only with step 5's D6 (verbatim prompts), unbuilt (F34; §12.5 item 18): Claude Code acts on both. `capsView.plainHint` (`slash_commands`) is kept for the day an adapter keeps them as text.
3. **Five keys beyond the appendices** (`RUNTIME_ADDED`): `ctl.effort.off` (§8.2 names 「关闭思考」 and gives no key), `ctl.effort.off.start_only` (no op switches thinking mid-task: `set_thinking` is not offered, host-protocol-v2), `ctl.effort.runtime.tip` and `ctl.effort.adjusted.runtime` (a level the runtime lacks, by its name), `ctl.web.label` (the web switch's name in the switch note).
4. **「立即压缩」 is not drawn**: no core command compacts (no `compact` op in `caps::OPS` or `src/api.ts`).
5. **The task's runtime** is `task.runtime` where the core sends it, else `UNNAMED_RUNTIME` (`claude-code`): MR.5's `TaskInfo` has no `runtime` (MR.6), and every task runs on Claude Code until then (D27's reading of a record that names none).
6. **`AgentLines` lives in `Home.tsx`** (the gallery imports it): it draws the agent's monogram (`RuntimeGlyph`, `Agents.tsx`), which `Controls.tsx` cannot import without a cycle. Its lines reuse the composer's `.ultra-hint` with two inline layout properties; no stylesheet is in WR4's list.
7. **`host.settings_rejected` still names Claude Code**: §10.1 item 11 gives it `{runtime}`, but the core sends it without arguments and step 5's appendix pins its text without parameters; pi-next sends the same code (MR.7).

### Answers to the open facts

WR4 settles none of E1 to E19.

### Tests

- `tests/controls.test.mjs` **2** new: effort by the runtime (the rail's runtime reason after the model's, before the role's cap; the composer's fit and its tooltip by the runtime's name, both languages; the preview against the levels both take); the one knob (the preview's 「强度 关闭思考」, both languages; the start-only reason). 82 in the file.
- `tests/runtimes.test.mjs` **5** new: `switchDropped` (pi, OpenCode, Claude Code each way; a control the bar did not show is not named; the line in both languages); `coverageShort` (the three runtimes against the three restrictions, switch-off and contain before the start, a running task's applied record, a level the window does not know, no capabilities; the core's reason with the classes by name, both languages); `runsUnasked`; `programLabel` and the two runtime keys; the views read the runtime (the composer's, the dock's and the tray's gates, the task's provider of its runtime, the named notes and refusals). 22 in the file.
- `tests/ui-layout.mjs`: **8** new views (`composepi`, `composeoc`, `composeocro`, `composeswap`, `dockpi`, `dockpieffort`, `dockpioff`, `dockoc`), each with what must be in sight and a behaviour check (9 checks); `tests/ui-keys.mjs`: **1** new check, run in each language (pi's knob by keys).
- `npm test`: **310/310** (MR.5's count of 310 already held these seven).
- Two checks of my own failed first and were fixed in the check, not the code: `composeswap` read the note's text with the monogram's letter before it (`πpi …`); the keys check wrote `!x === 'true'` (always false).

**Changed tests, and why** (none weakened): `tests/controls.test.mjs` "the catalogs hold every key of the appendices": `task.cc_notice.label` is gone (`RENAMED`, Appendix B "Removed"), five keys join `RUNTIME_ADDED` (deviation 3); "every key renders": samples for `classes` and `tools`.

**Mutation proofs** (§12.3 assigns none to WR4; three of my own, each in place, the test file run, the file restored byte for byte and its sha256 compared): **3 of 3 caught**.

| Rule taken out | Caught by |
|---|---|
| M1 before the start, a class the adapter can switch off meets a restriction (`coverageShort`) | runtimes "coverageShort …" |
| M2 the composer runs at a level the model and the runtime both take (`effortFit`) | controls "effort by the runtime …" |
| M3 the switch note names only controls that were on the bar (`switchDropped`'s context) | runtimes "switchDropped …" |

### Baseline

| Step | Result |
|---|---|
| typechecks | window, `adapters/claude-code`, `adapters/pi`, `adapters/pi-next`, `adapters/acp-next`: 0 errors |
| `npm test` | **310/310** |
| `npm run build` | built (`index-BnKOX83f.js`), the existing warning about a chunk over 500 kB; no mock or gallery code in `dist` |
| layout check, build server (while iterating; the copy predates the two check fixes) | the 8 new views, the gallery's `area=runtime` and 15 views WR4 changes (`home`, `homelimits`, `homerole3`, `composeeffort`, `composefit`, `composefast`, `task`, `taskdock`, `ctleffort`, `ctlmodel`, `tray`, `apierror`, `paused`, `taskended`, `onboarding`) at 1080×660, 1280×720, 1440×900: zh-CN and en each 75 states, 75 behaviour checks; findings: `composeswap`'s check (above) and, in en, the spill below |
| layout check, local, final (browser lock, the owner's dev server on 5173) | the same 24 at the three sizes: zh-CN 72 states, 75 behaviour checks, **no finding**; en 72 states, 75 behaviour checks, **one finding**: at 1080×660 the task header's two badges, one unbreakable span, spilled 79 px past the meta row (`dockoc`). Fixed (each badge an item of the row); `dockoc`, `dockpieffort`, `taskdock` and the gallery again at the three sizes in both languages: 12 states, 27 behaviour checks each, **no finding**. Information: truncated 4 (zh-CN) and 5 (en): the sidebar's long names, a long command, the English `paused` title, as before WR4; page errors 0 |
| `node tests/ui-keys.mjs`, local | **38/38** (36/38 before the check fix above) |
| hidden characters (`scan-hidden-src.cjs`) | **1**, not WR4's: U+202E in `tests/fixtures/before-runtime/run.json`, written at 01:25 by the core lane (MR.6's stored-record fixtures, read by `lib.rs` and `pipeline.rs` tests); 0 in WR4's files |

Not run, as the task says: cargo, the e2e suites and the kit (WR4 changed no Rust, adapter or e2e file), the full sweep and the crawl.

### Looked at

The pictures (now `docs/ui/34-*`, zh-CN, 1440×900 and 1280×720): the composer on pi with DeepSeek, 「关闭思考」 beside 默认 and no thinking row, web and ultracode gone; a reviewer on OpenCode, its monogram, the two badges and the core's reason in amber with the send button held; a task on OpenCode with the badges beside the model, its card's chip 「OpenCode · bash」, no ⚡, the model switch offered; the dock's knob on pi, 「关闭思考」 locked with its reason and the model without a caret. The gallery's twelve specs; the English header at 1080×660 after the fix (the badges on two lines).

### Not verified

- **The real Tauri window**, and the real core's events in it: the window was checked on the mock, which sends MR.5's shapes as `caps.rs` makes them. `UiEvent::RuntimeCaps` and `preview_task` are not read (deviation 1).
- **pi and OpenCode tasks of the real core** (MR.7, MR.8): their composer and dock were drawn from the mock's records (§2.1's columns, pi's gateway narrowing).

### What later milestones need to know

- **The window lane's next item, or the final check** (`src/api.ts`, `src/state.ts`): wire `UiEvent::RuntimeCaps` and `preview_task` (deviation 1 gives the three lines); then the composer can take `preview_task`'s `refused` and `soft` in place of `coverageShort`.
- **WR5**: the composer's agent is `defaultRuntime` until the picker names one; `AgentLines` takes the picker's choice as it is; `switchDropped` and `SWITCH_NOTE_MS` are ready for the picker's switch (the note is keyed to the composer's agent id).
- **WR6**: the meter's texts of §10.1 item 11 (`task.meter.tip.*`, `home.spend.*`, `home.preview.spend_*`) are untouched; `host.settings_rejected` (deviation 7).
- **MR.6**: `TaskInfo.runtime` names the task's runtime for its dock's reasons and its program's words (`UNNAMED_RUNTIME` until then).
- **MR.7**: pi's `model_switch: none` in gateway mode reaches a running task only once `UiEvent::RuntimeCaps` is read; the composer reads it from the status's probe report already.

**Open after WR4, for the runtime check (listed by the gatekeeper):** wire `UiEvent::RuntimeCaps` into `src/state.ts` and `preview_task` into `src/api.ts`, as this section gives them.
Then let the composer take its coverage answer from `preview_task`, and remove its copy of `caps::plan`'s rule: the core decides, and the window applies no rule of its own (the same principle as step 6's `evidence_preview`).

---

## WR5 The picker and the runtime fields

Built on 2026-12-25 on the window track, on the mock and on MR.6's contract as its code stood mid-run (lib.rs `NewTask.runtime`/`auth`, `TaskInfo.runtime_version`/`auth`/`runtime_source`, `TaskPreview`, `set_default_runtime` by scope; runtimes.rs `Choice`, `Source`, `resolve`; roles.rs `Role.runtime`; memory.rs `Project.runtime`; pipeline.rs `StageReq`/`LaneReq.runtime`, `StageSpec.runtime`/`runtime_from_lane`, `Attempt.runtime`/`runtime_version`). MR.6 has no section yet. Every file was backed up before its first edit.

### What was built

**Files.** Changed: `src/runtimes.ts`, `src/views/{Home,Task,Roles,Project,Pipeline,Run,Compare}.tsx`, `src/i18n/locales/{zh-CN,en}.json`, `src/i18n/params.ts`, `src/dev/mock.ts`, `src/dev/runtimes-gallery.tsx`, `tests/runtimes.test.mjs`, `tests/ui-layout.mjs`, `tests/ui-keys.mjs`; new `docs/ui/35-*`.

- **The choice** (`src/runtimes.ts`, pure): `resolveChoice` mirrors runtimes.rs `resolve` (§8.3): the first level that names a runtime decides; one that is not ready refuses with its own reason (its first failing row, else its mode's `runtime.not_signed_in` / `runtime.no_service`, else `runtime.chosen_not_ready`), never falling through (D18); none named, the first ready in registry order; `runtime.not_found`, `runtime.none_ready`. `authOf` (step 2), `choiceSourceTxt` (`agent.source.*`), `pickerRows` and `pickerMatch`, `stageUnfit` (pipeline.rs `stage_runtime`, caps.rs `plan`: app tools, then every class at `pre`/`off` or switchable), `readOnlyUnfit`, `roleLacks`, `attemptRuntime` and `laneAgent` (§10.3), `busyMessages`. MR.6's fields are typed here (`RuntimeChoice`, `WithChoice`, `TaskChoice`, `AttemptRuntime`).
- **The composer** (`Home.tsx` `AgentPicker`). The agent is resolved from the pick here, the role's, the project's, the app default, else the first ready; WR4's bar follows it. The first chip: monogram, name (clipped at `PICKER_CHIP_NAME_MAX`), status dot, and the tooltip `agent.chip.tip` naming the source. The popover (`PICKER_BOX`, `PICKER_CSS`): a filter, then Ready / Needs attention / Not installed, each in registry order. A row has the monogram, name, version, a status pill where its group does not say it, `coverage.partial` where calls run unasked, the auth mode (a two-way switch where the entry offers two), the reason when it needs attention, and 安装 when missing (the console sheet). The last row opens the Agents page. Keys: Enter, ↓ or a letter on the chip open it (a letter starts the filter); ↑ ↓ move; ← → switch the row's mode; Enter chooses or installs; Esc and Tab close back onto the chip. It opens upward where the room is short and stays inside what scrolls. A pick runs in a view transition where the WebView has one (not under reduced motion). The request names only the pick (`runtime`, `auth`). A named agent that is not ready holds send with its reason, before the coverage refusal. In own-login mode the app's service and model are not sent (the core takes the agent's own, step 3); the model chip and the preview's destination line say so (`agent.auth.own_login`, `task.own_login`).
- **Roles** (`AgentField` in `Roles.tsx`, shared with Project and Pipeline). A row of chips: inherit, then the installed runtimes by monogram; one not installed shows only while it is the one named. The auth switch shows where the entry offers two modes. On a read-only role, runtimes that cannot hold writes are off, with `roles.runtime.needs_full` as their tooltip; if the named one became unfit, a line says so too. `roles.runtime.lacks` sits under the role's modes. Built-in roles inherit (the core does not save them).
- **Projects**: an overview card 「默认 Agent」 (`set_default_runtime` scope `project`).
- **Pipelines**: each stage's panel opens with 「Agent」 (inherit, 跟随角色, with the monogram it gives now); lane B's implement has 「这一路的 agent」. Runtimes that cannot run a stage are off, the core's sentence as their tooltip, `pipeline.stage.needs_full` said once. The rail's chips carry each stage's resolved monogram, whose accessible name and tooltip are the agent's name. The request carries `stages[].runtime` and `lane_b.runtime`. A stage whose agent is named and not ready, or cannot run a stage, holds the start with its reason. `preflight_run`'s errors are said from the catalog.
- **Runs**: each attempt's monogram on its map node (name and version in the tooltip), with name and version in its detail, and in the custody ledger; each lane's implement agent beside its service. A stage that did not start says the core's reason from the catalog, its runtime named (the Part A check's deviation 4): in the card, in the run's line and on the lane card.
- **Task**: the header names its agent (monogram, name; the monogram in the aurora while the task works, §8.8), with `agent.chip.tip` naming the source. Messages typed during a turn read 「排队中」 while the runtime holds them, or 「已插话」 where it steers (§8.2's last bullet: `busy_message`; no item had built it). `useRuntimes` (`list_runtimes`, then the `runtimes` events), `useRuntimeLabel`, `useCoreSay` and `RuntimeName` live here.
- **Catalogs**: Appendix B's `agent.chip.*`, `agent.source.*`, `agent.pop.*`, `roles.runtime.*`, `project.runtime.*`, `pipeline.stage.runtime*`, `pipeline.stage.needs_full`, `pipeline.lane.runtime`, `task.own_login`, `task.queued_message`, `task.steered_message`; Appendix A's `core.runtime.chosen_not_ready`. No key beyond the appendices; `params.ts` types four.
- **Mock**: `create_task`, `preflight_run` and a run's stages resolve as the core does, with the core's refusals in code form. A task carries `runtime`, `auth`, `runtime_source` and `runtime_version`; an attempt its runtime and version. `set_default_runtime` takes the app (with a mode), a project and a role; a built-in role is refused. New: the scenario `runtimes=all`, and hooks `pick=1`, `rrt=1`, `prt=1`, `srt=1` and `midmsg=1`.
- **Gallery**: `?gallery=runtimes&area=picker` (every group; the role's source; filtered; no match; a named agent not ready; a hostile entry).

### Deviations

1. **Files the item does not list are not touched.** `src/api.ts` and `src/state.ts`: MR.6's fields are typed in `src/runtimes.ts`. `src/App.tsx` and `Overlays.tsx`: Task, Roles, Project, Run and Compare read the runtime list themselves (`useRuntimes`). No stylesheet: the picker and the field use existing classes (`rolemenu`, `rm-*`, `pp`, `seg`, `pf-in`, `sr-only`) plus inline layout. `Controls.tsx`: the role's fast-mode and ultracode rows are not greyed; the line under them says what the runtime lacks.
2. **`preview_task` is not wired** (`src/api.ts`). Before sending, the composer mirrors the core's resolution and coverage rules (`resolveChoice`, WR4's `coverageShort`); `create_task` still gives the core's own refusal. The fix is to add to `src/api.ts` `previewTask: (req: NewTask) => invoke<TaskPreview>('preview_task', { req })` and take `source`, `auth` and `refused` from it. The window keeps `stageUnfit` and `readOnlyUnfit` either way: no command says per runtime whether it can serve a stage or a read-only role.
3. **The refusal under the bar** is the runtime's own reason, not `runtime.chosen_not_ready`, whose words ("so the task did not start") fit after a start.
4. **`Status` has no `default_runtime_auth`**, so the app level names no mode.
5. **Pinned code.** `run-info.test.mjs` pins Compare's lane line `reveal(whyText(run.state.why, run.state.retry))[0]`; it is kept as written, with `whyText` there a local function that says a start error from the catalog and calls runinfo's otherwise (`whyText as whyLine`). `ui-state.test.mjs` pins the pipeline start's `noAgent ? 'attn-text' : 'block-text'`, so a stage's runtime reason shows in block-text.
6. **Lane B's inherit chip** reads 跟随角色 (there is no key for "lane A's"); where lane A names an agent, the chip shows A's badge and monogram.
7. **Badges on missing runtimes.** A runtime that is not installed still shows 「有些调用不先问」 when its declared coverage asks only sometimes.
8. **The morph** is the WebView's own cross-fade, not 180 ms: the duration would need a stylesheet.
9. **Own login** stops at the request and at what the chip and the preview say; the rest is WR6's (below).
10. **§8.9's `resolveSource` is `resolveChoice`**: it gives the runtime and its auth mode with the source.

### Answers to the open facts

WR5 settles none of E1 to E19.

### Tests

- `tests/runtimes.test.mjs`: **7** new (29 in the file): resolveChoice (task > lane or stage > role > project > app > first ready; a named runtime that is not ready refuses with its reason; mode reasons; not found; none ready); the source in words, both languages; pickerRows (groups, order, filter, badge, modes, reason); stageUnfit, readOnlyUnfit, roleLacks; attemptRuntime and laneAgent; busyMessages; the views (the levels, the picker first on the bar, the request, the refusals, the stage's and lane's request, the role's rule, the project's command, the start error, the attempts' agents, the header).
- **Changed, and why** (none weakened): "the composer, the dock, the tray and the task's header follow the runtime's capabilities": its regex now reads the resolved agent (`const rt = res?.s ?? null;`). "the catalogs hold every key these surfaces say": it now also scans WR5's views and the choice's tables, and checks three more core codes.
- `tests/ui-layout.mjs`: **9** new views (`pickerpop`, `rolesruntime`, `stageruntime`, `lanesruntime`, `projectruntime`, `stagefailrt`, `busyqueued`, `busysteered`, `busytask`), each with what must be in sight, and **11** behaviour checks.
- `tests/ui-keys.mjs`: **1** new check, run in each language: the picker by keys.
- `npm test`: **317/317** on the final window code (see Baseline for the last run).

**Mutation proofs** (§12.3's "stored-run default", the window's side of it, and three of my own; each in place in `src/runtimes.ts`, the test file run, the file restored byte for byte and its sha256 compared): **4 of 4 caught**.

| Rule taken out | Caught by |
|---|---|
| S1 an attempt without a runtime is Claude Code's (§10.3, D27) | runtimes "an attempt's and a lane's agent …" |
| M1 a named runtime that is not ready refuses; nothing falls through (D18) | runtimes "resolveChoice …" |
| M2 a stage needs every class at pre or off, or switchable | runtimes "stageUnfit …" |
| M3 a read-only role needs writes held | runtimes "stageUnfit …" |

### Baseline

| Step | Result |
|---|---|
| typechecks | window `npx tsc --noEmit -p tsconfig.json`, `adapters/claude-code`, `adapters/pi`, `adapters/pi-next`, `adapters/acp-next`: 0 errors |
| `npm test` | **317/317** on the final window code. The last run, at 03:52, gave **312/317**: the five failures are pi's MR.3 tests in `tests/adapter-framing.test.mjs`. They fail because the core lane's MR.7 replaced `adapters/pi/{main,bridge}.ts` and `package.json` at 03:39–03:43, and that test file (00:44) has not been updated yet. WR5 touched no adapter and no adapter test |
| `npm run build` | built (`index-BfqLykpq.js`), with the existing warning about a chunk over 500 kB; no mock or gallery code in `dist` |
| layout check, build server (while iterating) | WR5's views and the gallery's picker at the three sizes in both languages, each language: no finding in the last runs. The first runs found two of my checks reading wrongly, which were fixed in the checks. They also found real defects, fixed in the code: rows wider than the popover, a list that did not scroll, the popover's top above the window at 1080×660, and a hostile name stretching the chip. The 24 changed views (`task`, `taskdock`, `dockoc`, `dockpi`, `run`, `runart`, `compare`, `comparewhy`, `lane`, `project`, `decide`, `decidesetup`, `roles`, `rolecustom`, `home`, `compose`, `best2`, `composeswap`, `composepi`, `composeoc`, `composeocro`, `onboarding`, `onboardpipe`, `stagefailrt`): 72 states and 60 behaviour checks per language, no finding. After that run, the map node's monogram was limited to runs that used more than one agent, because it had cut the model's name on narrow nodes; `run`, `runart`, `compare`, `busyqueued`, `busysteered` and `stagefailrt` again: 18 states and 12 checks per language, no finding |
| layout check, local, final (browser lock, the owner's dev server on 5173) | WR5's views (`pickerpop`, `rolesruntime`, `stageruntime`, `lanesruntime`, `stagefailrt`, `busyqueued`, `busysteered`, the gallery's `area=picker`), plus the changed views most at risk from this machine's fonts (`task`, `dockoc`, `runart`, `compare`, `project`), at 1080×660, 1280×720 and 1440×900: zh-CN 39 states and 30 behaviour checks, **no finding**; en 39 states and 30 behaviour checks, **no finding**. Information only: truncated 10 per language (the mock sidebar's long names, a long command, role names on narrow map nodes, as before WR5); page errors 0. After the last edits (the stage chip's monogram named, the project card, the header's aurora), `stageruntime`, `lanesruntime`, `projectruntime`, `busytask` and `dockoc` again, first on the build server and then locally: 15 states and 15 behaviour checks per language, **no finding**. The pictures' run (`pickerpop`, `rolesruntime`, `stageruntime`, `lanesruntime` at 1440×900 and 1280×720): 8 states, 12 checks, no finding |
| `node tests/ui-keys.mjs`, local | **40/40** (20 checks per language, the new picker check among them) |
| hidden characters (`scan-hidden-src.cjs`) | **0** (229 files) |

Not run, as the task says: cargo, the e2e suites and the kit (WR5 changed no Rust, adapter or e2e file), the full sweep and the crawl.

### Looked at

The pictures, now `docs/ui/35-*` (zh-CN, 1440×900 and 1280×720). Also the build server's pictures of the picker (both languages, three sizes) and of the gallery's picker area, and those of `task`, `project`, `runart` and `compare`:
- **The picker** opens upward over the waiting strip at 1440 and inside the window at 1080. Its rows: 「Claude Agent 2.1.353 / 模型服务（API key）」 current and ticked; pi with its two-way switch; OpenCode with 「未经测试的版本」 and 「有些调用不先问」; Gemini CLI under 需要处理 with 「Gemini CLI 还没有登录」; Codex and Goose under 未安装 with 安装. The list scrolls; the last row 「管理 agent…」 carries the key caps.
- **The role's, the stage's, lane B's and the project's 「Agent」** use the same chips and monograms; OpenCode and Gemini CLI are off for stages, with the rule said once.
- **The task header** reads 「实现者 · Claude Agent」. **The run's attempt** reads 「Claude Agent 2.1.353 · Anthropic · Haiku 5.5」, and **the lanes** 「Claude Agent · Anthropic · Opus 5.5」.
- **A stopped run** says 「选定的 pi 还不能用，任务没有开始」 instead of its code.

### Not verified

- **The real Tauri window and MR.6's real events.** Checked on the mock, which sends MR.6's shapes as its code stood mid-run: `TaskInfo.runtime_source`, `Attempt.runtime`, the refusals in code form. MR.6's section, which landed at the end of this item, gives the same contract; its real events were not played into the window.
- **pi and OpenCode tasks of the real core** (MR.7, MR.8): picked and drawn from the mock's statuses.
- **`preview_task`** (deviation 2): not called.

### What later milestones need to know

- **WR6.** In own-login mode the composer already leaves the app's provider and model out of the request, and its model chip and destination line say so. Still to do: the runtime's own models (`RuntimeStatus.models`), the meter's modes, `runtime.limit_not_metered` and `runtime.limit_on_plan` before sending, and the preview's "而且不能" lines (its "拿到你的 API key" line is a gateway sentence).
- **The runtime check.** Wire `preview_task` (deviation 2) and type MR.6's fields in `src/api.ts`; then drop the copies in `src/runtimes.ts`. Pass the app's runtime list down from `App.tsx` (`s.runtimes`), so `useRuntimes` goes. Add Settings' 「Agent」 tab (WR1's deviation 2). `Inspector.tsx`'s run card still says a stage's start error as written (`whyText`). `App.tsx`'s attention note and the workflow agents' rows are as WR3 left them.
- **The core.** `preflight_run` checks only the resolution, so a stage whose runtime cannot run a stage is refused only at its start; the composer holds the start before that. `Status.default_runtime_auth` is not sent (deviation 4); MR.6 keeps it in `settings.json`.

---

## MR.6 Runtime choice, auth modes and the meter

Built on 2026-12-25 on the core track, after MR.5, beside the window lane (WR4 and later). The owner's answers as before: Claude Code on API keys through the gateway (Q1: its entry offers no own login), only pi and OpenCode installed (Q6), the spec's defaults for the rest. Own login was tested only against scripted adapters with fake providers in scratch folders. Every changed file was backed up before its first edit.

### What was built

**Files.** MR.6's list: `crates/ade-core/src/{lib,runtimes,manifest,roles,memory,pipeline,runs,worktree,controls,taskctl}.rs`, `crates/ade-core/messages.json`, `tests/e2e-runtimes.ps1`, `README.md`; new `tests/fixtures/before-runtime/{run.json,run-lane-b.json,memory.json,roles.json}`. Outside it: deviation 1.

- **The resolution** (§8.3; `runtimes::resolve`, lib.rs `runtime_levels`, `readiness`, `resolve_runtime`). Levels: task (`NewTask.runtime`, `NewTask.auth`) > stage or lane (`StageCtx`, never a request) > role (`Role.runtime`) > project (`Project.runtime`) > app (`settings.json`). The first level that names a runtime decides; it must be ready in the mode it names, else in the first ready mode of `auth.prefer` then `auth.modes` (`AuthSpec::order`); else `runtime.chosen_not_ready {runtime}` (an unknown id: `runtime.not_found`). Nothing falls through. With no level naming one: the first ready runtime in registry order, else `runtime.none_ready`. Readiness: the doctor's rows, tested or shaken hands (MR.1's rule), and per mode: gateway needs a model service of the app; own login needs the last own-login probe of this very program to say signed in. A runtime that offers own login and has no such probe is probed first (D25: status unknown). `create_task`, `preview_task` and every stage start resolve alike; run preflight resolves each stage (and lane B) and refuses a run whose named runtime is not ready.
- **Provider and model** (§8.3 step 3; lib.rs `task_model`, `task_model_caps`). Gateway mode: as before. Own-login mode: the runtime's own provider named by prefix (`acme:other`, `runtimes::own_provider_id`), else its default; the request's model when it names an own provider or one of the runtime's models, else the role's, else the first own model from the probe, else `runtime.no_models`. The model's controls come from the probe's `ready.models` row. The task's `Provider` is a record with no key, route or price (`runtimes::own_provider_record`). The gateway has no route for it. `third_party` is false only for an own `anthropic`.
- **Auth per task.** `init.auth` is `own_login {provider?}` (host.rs `Auth::OwnLogin`). `init.runtime.isolation.loads` is the task's mode's profile. The state folder is the runtime's (`state_dir_name`). The allowlist the gateway enforces gains `auth.gateway.side_hosts` in gateway mode (Claude Code: `api.anthropic.com`) and the provider's `auth.own_login.hosts` in own-login mode (every provider's when none is named). The manifest's own `network.allow` stays the user's. `Manifest.runtime` records `{id, auth}`. In own-login mode a task whose `ready.account.signed_in` is false ends with `runtime.not_signed_in`. A plan account (`kind: subscription`) switches the meter to `plan`.
- **The probe per mode** (§11.2). `probe` runs the adapter once per offered mode, gateway first. The own-login probe uses `init.auth: own_login` and the provider's hosts on its allowlist. It records `spend: skip`, `ready.account` (`signed_in`, `kind`) and `ready.models` in `status.json`'s new `own_probes`. The label stays in memory (`RuntimeState.labels`) and shows only where own login is ready. The doctor's rows are about the default mode (`rows_mode`): that mode's probe rows, then sign-in and models (`runtime.not_signed_in`, `runtime.no_models`). `CheckRow::ok` counts `skip`. `RuntimeStatus.auth[].ready` is per mode, and `.models` holds the own models. A task's own `ready` refreshes the record of its mode.
- **The meter** (§7.3; controls.rs `Meter`, `MeterMode`, `Charge`; taskctl.rs `response_usage`, `turn_meter`). Modes: `usd`, `plan`, `tokens`, `none`. Gateway responses are charged at the app's prices. Own-login responses take the agent's cost: USD makes the mode `usd`, any response without a cost or in another currency makes it `tokens` (sticky, currency kept), and a plan stays `plan`. `Usage.reasoning` is display only. At a turn's end, when every response was `final` (pi), the turn's responses stand. Otherwise `usage_total.by_model`, or else `turn_end.totals.tokens` as the task's model, replaces the estimate. Each model's growth since the last turn is priced by the core, with the fast factor for the turn's fast share of that model. A model that grew without a price, or no totals at all, falls back to the runtime's USD figure (§6). The runtime's figure is otherwise only `crosscheck`; `quota` events fill `quota`. `Event::TurnEnded.cost` is the meter's `usd()` (0 in `plan`/`tokens`), so `record_cost` and run budgets count the core's figure. The meter reports dollars at `METER_USD_PLACES` (10) decimal places (deviation 12).
- **Limits** (§7.4; `limit_reached`, `turn_ended`). In `usd` mode, the response that takes the spend to the limit ends the task once: notice `task.notice.budget_usd`, audit `budget_exceeded {by: core}`. A plain task is stopped. A stage's run hears `TurnEnded {reason: limit_budget}` and ends it as `Limit`. Claude Code's own `limit_budget` ends it the same way, as the second line, as do completed turn totals past the limit. A runtime whose `limits` lack `turns` is stopped when the main agent's responses reach `max_turns` (`task.notice.turns_limit`, `turns_exceeded`). In `plan` mode the limit is noted, not enforced (`runtime.limit_on_plan` in `TaskPreview.notes` and the audit; a notice when the plan is found only at `ready`). In own login without cost reporting (`usage.cost` absent or `none`), a task or stage with a spend limit does not start (`runtime.limit_not_metered`).
- **The hold** (§7.5; `hold_again`). In own-login mode a model event (`text`, `text_delta`, `thinking`, `thinking_tokens`, `usage`, `call`) during the hold sends `interrupt` again, once per turn: the user's interrupt counts for its own turn, and the flag resets at `turn_end`. The hold also adds `task.notice.paused_own_login`.
- **Endings** (§10.1 item 6). `EndReason::{Quota, SignIn}` come from `turn_end` `quota` and `auth`. A plain task says `task.notice.quota {resets?}` or `task.notice.signin {runtime}`.
- **Stored data** (§10.3). `StageSpec.runtime` (the stage's or lane's own choice, `null` to inherit) and `runtime_from_lane`: missing in a stored run means Claude Code in gateway mode (`stored_runtime`). `Attempt.runtime`/`runtime_version` are recorded by `Event::StageRuntime` when the task started; missing means Claude Code. `AutoDenied.class`/`runtime`: a stored one without them is classed when read (a custom `Deserialize`, Claude Code's map by tool name). `Role.runtime` and `Project.runtime` are missing on stored records, which means inherit. `set_default_runtime(scope: app|project|role, owner, id, auth)` checks that the entry offers the mode; `save_role` and `save_project` check the same.
- **Protected and scratch paths** (D23, §4.2). `manifest::default_protected` = `GENERIC_PROTECTED` (no runtime's files any more) + the executables and tool configuration + `runtimes::protected()`: every loaded entry's `protected_paths` and `scratch_paths`, set at each registry load (`set_protected`). Before a load, the built-in entries' globs apply. Field rules: both lists are path rules, `side_hosts` and own-login hosts are host names (`manifest::host_ok`), own-login providers are ids, and `auth.own_login` needs the mode. A stage's scan backs scratch files out of its index by name and keeps them through `git clean` (`-e /<glob>`). They are never in a checkpoint, a diff or a patch, and `view` drops their files and sections.
- **Window contract** (for WR5/WR6): `TaskInfo.{runtime, runtime_version, auth, runtime_source}` (`task|lane|stage|role|project|app|first_ready`); `TaskPreview.{auth, source, provider, model, notes}`; `MeterSnapshot.{mode, agent_cost, estimate, currency, crosscheck {amount, currency, estimate}, quota {windows [{id, status, used_percent, resets_at}], plan}}`; the new codes `runtime.chosen_not_ready`, `.not_signed_in`, `.limit_not_metered`, `.limit_on_plan`, `task.notice.turns_limit`, `.paused_own_login`, `.quota {resets?}`, `.signin` (catalog keys are the window lane's); `create_task` and preflight refusals in code form.
- **ade-headless** `--runtime ID [--auth gateway|own_login]` (the task level).

### Deviations

1. **Files outside the list.**
   - `host.rs`: `Auth::OwnLogin`; `cost` and `final` on `usage`; `usage_total` and `quota` read (out of `UNUSED_KINDS`); `TurnEnd.resets_at`.
   - `bin/ade-headless.rs`: struct literals, and `--runtime`/`--auth` for the e2e.
   - `src-tauri/src/main.rs`: `set_default_runtime` passes `owner`.
   - Test-only lines in `caps.rs`, `policy.rs` (`runtime: None` in a manifest literal) and `gitsafe.rs` (the scan's new argument).
2. **§10.3's `StageReq.runtime` is stored as `StageSpec.runtime`.** In the tree, `StageReq` is the window's request and `StageSpec` is the stage the run froze at its start. The stored choice is `null` for inherit; only a missing field means Claude Code.
3. **Own-login stages.** `resolve_lane` takes an own provider id (`x:y`) without the app's key check. A stage whose resolved mode is own login uses the frozen app model only if it is one of the runtime's.
4. **Fast mode in completed totals** is priced by the fast share of the model's counted tokens in that turn. This is exact when the turn ran all fast or none fast.
5. **Totals fallback.** A turn without per-response usage and without totals per model takes `turn_end.totals.tokens` as the task's model, else the runtime's USD figure. The same fallback covers a model that grew and has no app price. Before MR.6 the SDK's figure always stood.
6. **Scratch paths by name.** The core's git reads pathspecs literally (gitsafe), so `:(exclude)` magic is refused. `reset` (at a stage's start, after a verify) still removes untracked scratch files.
7. **One probe per offered mode**: an entry offering both modes starts its runtime twice per check.
8. **Turns end at `>= max_turns`**: the response that reaches the limit is the last.
9. **Not signed in at a task's `ready`** ends the task (`runtime.not_signed_in`) for every adapter. §5.3 says this only for ACP.
10. **`side_hosts` join Claude Code's allowlist** (§7.1, W33). Its fast-mode and WebFetch checks may now reach `api.anthropic.com` through the core's proxy; before MR.6 the proxy refused them.
11. **A preflight refusal** for a stage's runtime is in code form, like `create_task`'s.
12. **The meter's dollars are rounded** to `controls::METER_USD_PLACES` (10) places. The core now sums prices itself, and some sums are written with 17 digits, such as 0.0017000000000000001. The audit's reader is serde_json without `float_roundtrip`, which read some of these back as a neighbouring number. As a result the chain did not verify at a `task_ended` line in the first e2e-controls and e2e-pipeline runs (47/48, 37/38). A runtime's own figure (`turn_result.cost_usd`) is still logged as given and can break the chain the same way. Turning on `float_roundtrip` in `crates/ade-core/Cargo.toml` would fix the reader for every figure, but that file is not in MR.6's list.

### Answers to the open facts

None of E1 to E19 is settled here. E9 (own-login egress) stays as MR.0 recorded it.

### Tests

- **New** (§12.3's names where it gives them):
  - controls.rs: `turn_end_totals_complete_what_was_not_final`, `usage_units` (both conventions of W35), `meter_modes`, `reported_dollars_read_back_exactly`.
  - runtimes.rs: `resolution_order`, `own_login_fields_and_globs`, `own_login_rows_and_status`.
  - pipeline.rs: `end_reasons_quota_and_sign_in`, `stored_runs_keep_claude_code`, `auto_denied_classed_when_read`.
  - runs.rs: `turn_cost_from_the_meter`.
  - worktree.rs: `scratch_paths_are_left_out`.
  - lib.rs: `resolution_of_runtime_auth_provider_model`, `named_runtime_not_ready_refuses`, `hold_interrupts_again_in_own_login`, `budget_stop_by_the_core`, `turns_stop_by_the_core`, `limit_not_metered_refuses`, `plan_mode_limit_noted_not_enforced`, `stored_roles_and_projects_inherit`. These run on a second runtime (`OWN_HOST`, a scripted v2 adapter) whose own sign-in, models and usage come from `script.json` in the scratch folder.
  - **20** in all. §12.3's `probe_that_spends_fails` is MR.1's `the_probe_records_launch_handshake_and_spend`.
- **e2e-runtimes**: 5 new checks (27): the app default, the task's choice over it, a named runtime that is not ready refused with nothing else started, the meter against the fake model's usage at the model table's prices, and a run record from step 5's build loaded by the real core.
- **Changed, and why** (none weakened):
  - controls.rs `meter_counts_each_response_once_and_takes_the_sdks_totals_at_the_end_of_a_turn` was rewritten as `turn_end_totals_complete_what_was_not_final`: the totals are now priced by the core.
  - `meter_rows_beyond_the_limit_go_to_other`: the new `response` arguments.
  - pipeline `a_stage_turn_is_read_by_its_reason`: `auth` and `quota` are `SignIn` and `Quota`, no longer `HostFailed`.
  - lib `the_meter_counts_responses_and_takes_the_sdks_totals_at_each_turn` and `the_budget_ending_a_task_is_noticed_and_the_task_stopped`: the figure is the core's (§10.1 item 13: a stage's cost and the meter come from the core), and the SDK's figure is the cross-check.
  - runtimes tests: `rows` and `status` take the own-login probe.
  - lib `choosing_the_program`: `set_default_runtime` takes the owner.
  - `coverage_short_refuses_start`: `StageCtx`'s two new fields.
  - Every test struct literal gains the new fields.
  - e2e-runtimes keeps its 22 checks.

**Mutation proofs** (in place, the guarding tests run, the file restored and its sha256 compared): **6 of 6 caught**.

| Rule taken out | Caught by |
|---|---|
| M1 the meter's turn-end completion rule (§12.3) | lib `the_meter_counts_responses…`, runs `turn_cost_from_the_meter` |
| M2 the core's budget stop (§12.3) | lib `budget_stop_by_the_core` |
| M3 the stored-run default (§12.3) | pipeline `stored_runs_keep_claude_code` |
| M4 a named runtime that is not ready never falls through | runtimes `resolution_order`, lib `named_runtime_not_ready_refuses` |
| M5 the hold interrupts again once per turn | lib `hold_interrupts_again_in_own_login` |
| M6 scratch files are backed out of the scan | worktree `scratch_paths_are_left_out` |

### Baseline

| Command | Result |
|---|---|
| `cargo test -q -j 1 --offline --workspace -- --test-threads=1` (cargo lock) | ade-core **463 passed**, 1 ignored (701 s; 444 at MR.5, 20 new, 1 of them replacing a rewritten test); ade-headless 10; secure-ade 7; no warning |
| typechecks | `adapters/claude-code` and `adapters/pi` clean; window `npx tsc --noEmit -p tsconfig.json` clean (`adapters/acp` does not exist yet) |
| `npm test` | **316/316** |
| `npm run build` | built (`index-CyT9t430.js`), with the existing warning about a chunk over 500 kB |
| e2e (cargo lock, scratch data, final code) | fake-model **10/10**, openai **14/14**, memory **15/15**, plan **19/19**, escapes **17/17**, controls **48/48**, runtimes **27/27**, pipeline **38/38** (154 s). The first runs, before deviation 12, had controls 47/48 and pipeline 37/38. |
| `tests/conformance/run-all.ps1` (cargo lock) | **2/2 runtimes passed** (55 s): Claude Code 2.1.353 21 passed, 0 failed, 2 absent; pi 1.11.0 14 passed, 0 failed, 9 absent (the same as MR.5). It ran before deviation 12's rounding, which the kit does not reach. |
| hidden characters (`scan-hidden-src.cjs`) | 0. A U+202E in the step-5 run record fixture is written as a JSON escape. |

### Not verified

- The real Tauri window. WR5 and WR6 wire the picker, the sources, the meter's modes and own login.
- Own login against a real runtime. No built-in entry offers it yet (Claude Code: Q1; pi: MR.7; OpenCode: MR.8), so a scripted adapter with fake providers stood in. The second interrupt against a real runtime (§3.4), and a plan's `quota` and an `auth` ending from a real service, were not seen.
- `auth.own_login.hosts` from the probe's real traffic (§7.2): MR.7.
- §7.1's gateway rule (`reasoning_effort` from the task's effort when the body has none) is in no milestone's file list: not built.
- Fast-mode pricing in a turn that mixed fast and standard responses of one model is an estimate (deviation 4).

### What later milestones need to know

- **MR.7**:
  - pi's entry: `auth.own_login.hosts` (from the probe's traffic) and `login.providers`.
  - pi's own models come from its own-login probe's `ready.models`. Name them as pi's own provider ids expect (`pi:<provider>`).
  - Declare `usage.cost`: a spend limit in own login depends on it.
  - pi's `limits` lack `turns`, so the core counts pi's turns.
- **MR.8**: an ACP entry is not probed (no adapter of its own), so its own login is never ready until MR.8 starts the ACP adapter for probes.
- **The core lane**: the audit reader's float parsing (deviation 12).
- **WR5's notes for MR.6**:
  - `Status.default_runtime_auth` is not sent; it is not in MR.6's list. The app level's mode is stored in `settings.json` (`default_runtime_auth`) and the resolution uses it, so the runtime check can add the field to `Status` from `runtimes::Settings`.
  - `preflight_run` resolves each stage's runtime. Whether that runtime can run a stage (MR.5's `stage_runtime`) is still checked when the stage starts.
- **WR5/WR6**: the window contract above. `preview_task.notes` holds `runtime.limit_on_plan`. Own-login models are in `RuntimeStatus.models`, and the per-mode readiness in `RuntimeStatus.auth`.

## Gatekeeper after MR.6

Checked on 2026-12-25 from MR.6's raw logs: the workspace test (463 passed, 1 ignored; 10; 7), every e2e suite, npm test 316/316, the kit and the hidden-character scan (0).

### Fixed here: the audit chain and numbers read back (MR.6 deviation 12)

- **The defect.** `audit::verify` hashed each event after reading it back and writing it again. serde_json 1.0.157 (without `float_roundtrip`) read back 1,182 of 6,002 computed sums as a neighbouring number (`0.21660000000000001`, `0.09138333333333333`, ...), so an untouched entry was reported as modified. MR.6's rounding covered only the meter's own dollars. A runtime's own `cost_usd`, a share or any other computed figure broke the chain the same way.
- **The fix** (`audit.rs`). `verify` now hashes the event's text exactly as the line holds it (`event_text`, `text_hash`), which is the text `append` hashed. No number is read back. The check also no longer depends on how a later serde_json writes a number. No dependency changed. Turning on `float_roundtrip` instead makes ade-core's test build run out of memory on this machine while both lanes run (LLVM "out of memory", twice).
- **Test.** `every_number_an_event_holds_reads_back_and_the_chain_verifies` writes 2,000 entries of computed sums. Mutation proof: with `verify` back on the old rule it fails at line 3 ("entry content was modified"); audit.rs was then restored byte for byte (sha256 compared).
- `controls.rs`: `METER_USD_PLACES` stays, to keep float noise out of the records. Its comment no longer says the audit needs it.
- **Rule for later items (step 6's ledger included).** A hash covers the bytes as written. Never hash data after reading it back and writing it again.

### Left for WR6 (window lane; the catalogs are WR5's files until it ends)

1. **Ten codes have no text in either catalog**, so the window shows the raw code (`fallbackText`):
   - MR.6: `core.runtime.limit_not_metered`, `core.runtime.limit_on_plan`, `core.task.notice.turns_limit`, `core.task.notice.paused_own_login`, `core.task.notice.quota`, `core.task.notice.signin`;
   - MR.2: `host.protocol_major`, `host.runtime_failed`, `host.runtime_error`, `host.restriction_failed`.

   Add them in zh-CN and en, with the arguments `crates/ade-core/messages.json` gives.
2. **The check that should have caught them.** `tests/controls.test.mjs` ("the registry itself") checks a code only when the i18n spec's appendix lists its key, so a new code without text passes. zh-CN and en are what ships. So every code in `messages.json`'s `core` and `host` sections that is not pending must have a key in both catalogs, whatever the appendix says.

### Left for MR.9 (core lane; added by the gatekeeper so no known gap waits for the end)

1. **`Status.default_runtime_auth`** from `runtimes::Settings` (WR5 deviation 4).
2. **One rule, in the core.** No command answers these questions, so the window copies core rules: WR5's `stageUnfit` and `readOnlyUnfit` (pipeline.rs `stage_runtime`, caps.rs `plan`) and WR4's `coverageShort`.
   - Have the core say, per runtime, whether it can run a stage and whether it can serve a read-only role, with the refusal it would give. For example `RuntimeStatus.fit {stage, read_only}`, each absent or a `Msg`.
   - Have `preflight_run` refuse a stage whose runtime cannot run one, before the run starts.
   - The runtime check then drops the window's copies, using `preview_task` for the composer.
3. **§7.1's gateway rule** (`reasoning_effort` from the task's effort when the body has none). It is in no milestone's list and is not built.
4. **Test hygiene.**
   - `a_host_that_cannot_start_fails_the_launch` leaves `%TEMP%/ade-lib-rt-launch-*` behind on every run.
   - Rerunning an e2e suite in the same scratch folder fails its cleanup, because Claude Code's paths go over MAX_PATH. Remove them with the long-path form.

## Gatekeeper after WR5

Checked on 2026-12-25 from WR5's logs and pictures:
- the local layout: 13 views and then 5 views, in both languages at three sizes, with no finding (only truncation notes);
- `ui-keys`: 40/40;
- the pictures `docs/ui/35-*`: they meet the bar.

On the tree after WR5, `npm test` gives 319 passed and 7 failed. All 7 are pi tests that MR.7 is building now.

### Left for the runtime check (window lane)

1. **The picker's look is inline.** `Home.tsx` keeps it in `PICKER_CSS` and `ACTIVE_ROW`, with raw colours:
   - `oklch(0.74 0.16 280 / 0.6)` is the token `--aurora-2`;
   - the popover's background is a copy of `.rolemenu`'s;
   - WR5 also added other inline layout: Home 11, Pipeline 3, Task 2, Roles 1, Compare 1, Run 1.

   Move all of it into the stylesheet, as classes on the tokens. Give the pick's view transition the 180 ms that §8.8 asks for (WR5 deviation 8).
2. **The mock's OpenCode offers only own login.** MR.8's entry (`adapters/acp-next/drafts/opencode.json`) offers gateway first, then own login. Match the mock's statuses to the entries MR.7 and MR.8 land.

---

## WR6 Own login and the meter's modes

Built on 2026-12-25 (early morning) on the window track, on the mock and MR.6's contract (`MeterSnapshot.{mode, agent_cost, estimate, currency, crosscheck, quota}`, `RuntimeStatus.models`, lib.rs `meter_start` and `task_model`), with MR.7's `RuntimeStatus.auth[].caps` and pi's `provider/id` model names. Every file was backed up before its first edit.

### What was built

**Files.** Changed: `src/controls.ts`, `src/runtimes.ts`, `src/views/{Home,Task,Agents}.tsx`, `src/i18n/locales/{zh-CN,en}.json`, `src/i18n/params.ts` (deviation 1), `src/dev/mock.ts`, `tests/runtimes.test.mjs`, `tests/ui-layout.mjs`; new `docs/ui/36-*`.

- **The meter by how it counts** (§7.3, §8.4; `src/controls.ts`). `MeterSnapshot` types MR.6's fields (absent, a core before MR.6: dollars at the app's prices). `meterFigure`: dollars over the cap in `usd`, tokens in `plan`, `tokens` and `none`. `meterLine`: the cap's share, or on a plan its fullest window's (amber from 80%, refused when full). `meterTags`: 「估算」 for the agent's own estimated dollars, 「套餐用量」, 「只计 token」. `runtimeMeterTip`: the source (`task.meter.tip.source.app_prices`, or `.agent {runtime}`), a plan's windows fullest first (`task.meter.window`, each reset a time of day), `tokens_only`, `no_usage` for a runtime that reports none, `turn_end_only` for totals without per-response usage, the usage, the agents' shares, the runtime's own total (`task.meter.crosscheck`, in its currency; none on a plan), `tip.pending`, `tip.unpriced_runtime {runtime}`, `tip.limit_core`. The task header draws it (`TaskMeter`, Task.tsx) with the program's name; the ended dock's spend takes `meterFigure`.
- **A time of day in the language shown** (the Part A check's item): `resetTime` (controls.ts): today the time, within `RESET_WEEK_DAYS` the weekday and time, else the date and time, from `Intl` in local time; an instant that does not parse as written; none "—". The plan's windows use it, and the task view says a core message's `resets` with it (`useNamedMsg`), ready for `task.notice.quota` (deviation 2).
- **Own login in the task view**: 「使用 agent 自己的登录」 in the header; the model without a service of the app's. **The hold** (§7.5, §8.4): `holdAddition` draws `task.notice.paused_own_login` under the hold's note, once, wherever the reducer put the two (state.ts moves only the hold's note under the interrupted turn's line).
- **The composer** (`Home.tsx`). On the agent's own sign-in the limits panel lists the agent's own models (`RuntimeStatus.models`, `ownModel`) under its monogram, with 管理 agent…; the chip says 「agent 自己的登录 · <model>」; the request names that model and no service. The spend limit by the mode (`spendPlan`, lib.rs `meter_start`'s rule): the app's prices in gateway mode; the agent's dollars where its mode's `usage.cost` is not `none` (`modeCaps`: `AuthState.caps`, else the runtime's); on a plan (the doctor's sign-in row says `subscription` while its rows are about own login, `ownAccountKind`) a quiet note under the bar, `runtime.limit_on_plan`; with no cost reported, `runtime.limit_not_metered` holds the send button (after a coverage refusal) and the limit box may then be emptied, so the task runs under its turn limit; an own sign-in whose probe found no model, `runtime.no_models`. The preview's spend line says the same (`home.spend.app_prices`, `home.spend.agent {runtime}`, the plan's note, or why there is no dollar limit) in place of 「花费上限按 Claude 定价估算…」, and the 「拿到你的 API key」 line shows in gateway mode only. `AgentLines` takes a `note` and names the agent only before its badges (a refusal or a note names it itself).
- **The Agents page**: the own sign-in's row lists the models its probe found (`doctor.evidence.models`).
- **Catalogs**: Appendix B's `task.meter.tip.source.app_prices`, `.source.agent`, `.tip.limit_core`, `task.meter.estimate`, `.crosscheck`, `.turn_end_only`, `.no_usage`, `.tokens_only`, `.plan`, `.window`, `.tip.unpriced_runtime`, `home.spend.app_prices`, `home.spend.agent`; Appendix A's `core.runtime.limit_not_metered`, `core.runtime.limit_on_plan`, `core.task.notice.paused_own_login`, `core.task.notice.signin` (the gatekeeper's list, but deviation 2). Texts as the appendices give them; no key beyond them.
- **Mock**: every meter as the core sends it (`coreMeter`); `meter=agent|plan|tokens` puts the live task on its agent's own sign-in (its provider the runtime's id), a task the composer starts on an own sign-in counts the agent's dollars (a plan's windows under `runtimes=plan`); the live task on OpenCode is on its own sign-in; the hold's own-login note; `runtimes=plan` is pi signed in on a Claude Max plan with no service of the app's for it and Claude Code not installed; pi's rows follow the mode a task takes by default; own models for pi (`provider/id`) and OpenCode; `usage.cost` as the entries declare it (deviation 5); `model_caps` of a provider that is no service answers the core's unknown caps.

### Deviations

1. **`src/i18n/params.ts`** is not in WR6's list; Appendix B's parameters are typed there, so the new keys need it (as WR4's and WR5's lists say "catalogs, `params.ts`").
2. **Keys that tests outside WR6's list keep out:**
   - `core.task.notice.turns_limit {turns}` and `core.task.notice.quota {resets}`: `tests/controls.test.mjs` renders every core key with a sample per argument, and `CORE_ARGS` has none for `turns` and `resets`. To add: the two keys with the appendix's texts (zh `{turns}` joined by U+00A0 to 轮), and `turns: 40, resets: '2026-12-25T18:00:00Z'` in `CORE_ARGS`. The window then says the reset as a time of day already (`useNamedMsg`). Appendix A's quota text has no presence select for its optional `resets` (`str?` in messages.json): a quota ending without one would read 「…，{resets} 恢复」; give it `{resets, select, none {…} other {…}}` (and `REWORDED`).
   - The four host codes (`host.protocol_major`, `.runtime_failed`, `.runtime_error`, `.restriction_failed`): host.rs `the_window_gets_the_host_codes_it_says` holds the catalogs' `host.*` keys to `WINDOW_HOST_CODES` exactly, so they land with that list (core lane). Until then the core passes their words without the code, which reads correctly (the Part A check).
   - `task.retry.resets`: `src/state.ts` `withRetry` drops `resets_at`. To wire: there, `typeof ev.resets_at === 'string' ? { k: 'task.retry.resets', p: { resets: ev.resets_at } } : …` with `'task.retry.resets'` in `RETRY_KEYS`, and Task.tsx's `ctlnote` case formatting `p.resets` through `resetTime`. Only Claude Code's claude.ai sign-in sends it (Q1: not offered).
   - Step 5's Claude-naming meter keys (`task.meter.tip.source`, `.limit`, `.unpriced_sdk`, `.sdk`, `.gateway`), `providers.wire.price.hint` and `home.preview.spend_usd`/`_tokens`: Appendix B removes or rewords them, but `tests/controls.test.mjs` pins them (`ADDED`, `REWORDED`, `CORRECTED`, and its `meterTip` test). The task view no longer says them (`TaskMeter` uses `runtimeMeterTip`; Home's preview its own line); `meterTip` and `SpendMeter` serve the controls gallery and those tests. `host.settings_rejected {runtime}`: as WR4's deviation 7.
   - `task.egress_bypass` is not drawn: no field says a runtime ignores `HTTPS_PROXY`, and E9 found pi and OpenCode honour it.
3. **The plan before the start** is known only where the doctor's rows are about own login (its default mode); otherwise the core finds it at the start (audit, `preview_task.notes`). `preview_task` is still not wired (`src/api.ts`, WR4 and WR5's deviations): with it the composer takes `notes` and `refused` from the core and `spendPlan` goes.
4. **The own model's controls**: `RuntimeStatus.models` names a model and nothing more, and `model_caps` answers only for the app's services, so the composer offers every level the runtime takes (`ownModelCaps`) and the core narrows to the model's own probe row at the start. The core could answer `model_caps` for `<runtime>[:<provider>]` from that row.
5. **The mock declares `usage.cost`**: Claude Code and pi as their entries do (`estimate`); OpenCode `estimate`, as ACP's `usage_update` carries a cost (W19), until MR.8's entry says.
6. **The hold's addition is the window's grouping** (`holdAddition`): adding `task.notice.paused_own_login` to `HOLD_NOTICES` in `src/state.ts` would let the reducer keep the two together.

### Answers to the open facts

WR6 settles none of E1 to E19.

### Tests

- `tests/runtimes.test.mjs`: **7** new (36 in the file): `spendPlan` (gateway, a plan noted, the agent's dollars, no cost refused with a limit and not without, the mode's record first, rows about the gateway); `ownModel` and `ownModelCaps`; the meter by how it counts (every mode's figure, line, words and tooltip, in both languages); the hold's addition; `resetTime` (today, the week, a date, a past reset, both languages, words as written, none); the views (Task, Home, Agents); every core code that can reach the window has its sentence in both catalogs (the gatekeeper's item 2), the two of deviation 2 allowed to wait (the test passes when they land).
- **Changed, and why** (none weakened): "the views choose and say a runtime as the core resolves it": the own-login request now names the agent's own model (§8.4), so its pattern reads `model: ownLogin ? ownModelId ?? undefined : modelId`.
- `tests/ui-layout.mjs`: **4** new views (`ownlogin`, `meteragent`, `meterplan`, `pausedown`, the hold note in own login), each with what must be in sight and a behaviour check (4).

**Mutation proofs** (§12.3 assigns WR6 none; three of my own, each in place, its test run, the file restored byte for byte and its sha256 compared): **3 of 3 caught**.

| Rule taken out | Caught by |
|---|---|
| M1 own login without a cost cannot run under a spend limit (`spendPlan`) | runtimes "spendPlan …" |
| M2 a plan shows tokens, never dollars nobody is billed (`meterFigure`) | runtimes "the meter by how it counts …" |
| M3 the hold's note says the own-login addition under it (`holdAddition`) | runtimes "the hold's note on an agent's own sign-in …" |

### Baseline

| Step | Result |
|---|---|
| typechecks | window `npx tsc --noEmit -p tsconfig.json`, `adapters/claude-code`, `adapters/pi`, `adapters/acp-next`: 0 errors |
| `npm test` | **333/333** on the final code. The first run, 332/333: `tests/actions.test.mjs` (not WR6's) pins Task.tsx's line `return <CoreNote msg={named(it.msg)} tone={it.tone} op={it.op} />;`, which the hold's addition had folded into a fragment; the line is kept as written |
| `npm run build` | built (`index-DSKB9iMG.js`), the existing warning about a chunk over 500 kB; no mock or gallery code in `dist` |
| layout, build server (while iterating) | the 4 new views and `dockoc`, zh-CN: 15 states, 15 behaviour checks, no finding. Then the 4 new views and 18 that WR6 changes (`task`, `taskdock`, `budget`, `paused`, `taskended`, `home`, `compose`, `composefast`, `composepi`, `composeoc`, `composeocro`, `composeswap`, `dockoc`, `dockpi`, `agents`, `agentspartial`, `agentdetail`, `onboarding`) in zh-CN: one finding, `composeoc`'s check: the own model's unknown controls had turned every effort level off. Fixed (`ownModelCaps`, deviation 4) and that run stopped. On the final code: `composeoc`, `composeocro`, `ownlogin` in zh-CN, 9 states, 9 checks; the 22 views in en, 66 states, 90 checks: **no finding** |
| layout, local, final (browser lock, the owner's dev server on 5173) | the 4 new views at 1080×660, 1280×720, 1440×900: zh-CN 12 states and 12 behaviour checks, en 12 and 12, **no finding**. The 7 changed views most at risk from this machine's fonts (`task`, `home`, `composefast`, `composeoc`, `dockoc`, `agentspartial`, `taskended`): zh-CN 21 states and 12 checks, en 21 and 12, **no finding**. Information only: truncated 4 or 5 per run (the mock sidebar's long names, a long command, the Chinese task title in English), as before; page errors 0 |
| `node tests/ui-keys.mjs` | not run: WR6 adds no key handling (the own models are plain buttons in the panel's tab order) |
| hidden characters (`scan-hidden-src.cjs`) | **0** (224 files) |

Not run, as the task says: cargo, the e2e suites and the kit (WR6 changed no Rust, adapter or e2e file), the full sweep and the crawl. The aborted server run's processes (local and remote) were stopped and its copy removed, with my other copies on the server.

### Looked at

The pictures, now `docs/ui/36-*` (zh-CN, 1440×900 and 1280×720), and the English ones at 1080×660 and 1280×720: the composer on pi's own Claude Max plan (the chip 「agent 自己的登录 · Claude Opus 5.5」, the three own models, 「pi 用套餐登录：…」 under the bar, no model service); the header on pi's own sign-in (「使用 agent 自己的登录」, 「$1.66 / $2 估算」 amber at 83%); a plan's meter (「75.9万 token 套餐用量」, the line at the five-hour window's 84%); the hold, its own-login sentence right under 「已打断…」; OpenCode's task header at 1080×660 on five short lines (agent, own login, model and badges, the meter).

### Not verified

- **The real Tauri window** and the real core's events in it: checked on the mock, whose meters and statuses follow MR.6's and MR.7's code.
- **A real plan's windows** (`quota`) and a real own sign-in: no built-in entry offers Claude Code's own login (Q1), and pi's own login ran only against fake providers (MR.7).
- **`preview_task`** (deviation 3).

### What later milestones need to know

- **The runtime check** (window lane): deviation 2's keys and lines, with `tests/controls.test.mjs`; wire `preview_task` and drop `spendPlan` (deviation 3); `HOLD_NOTICES` (deviation 6); MR.7's `doctor.check.search` lines.
- **The core lane**: `model_caps` for an own provider (deviation 4); `WINDOW_HOST_CODES` with the four host codes (deviation 2).
- **MR.8**: OpenCode's `usage.cost` decides whether its own login can run under a spend limit (deviation 5).

---

## MR.7 pi

Built on 2026-12-25 on the core track, after MR.6, beside the window lane. The owner's answers as before (Q1: no claude.ai sign-in; Q6: pi 1.11.0 and OpenCode 2.6.7 installed, nothing else). Own login ran only against fake providers in scratch pi folders named by `PI_CODING_AGENT_DIR`; `%USERPROFILE%\.pi` was checked absent after every run. Pre-edit backups: `C:\Users\ADMINI~1\AppData\Local\Temp\claude\s\164978556719\scratchpad\runtime\MR7\before` (sha256 in `MR7\before.sha256`).

### What was built

- **The adapter** (`adapters/pi/`): pi-next moved over MR.3's spike (`main.ts` `d10b4bc6…`, `bridge.ts` `d517b931…`, `package.json` `c07d76a6…`, as built ahead), then changed: `adapters/pi-next/` is gone (its test folded, its draft entry moved). Both auth modes, `-t` by class, `shellPath`, the runners, the shell row and the question dialog are pi-next's (see "Built ahead for MR.7"). New in MR.7:
  - **pi's search programs** (the gatekeeper's open item). pi's `find` and `grep` run on fd and ripgrep (`tools-manager.js`). The adapter looks for them where pi does: each pi folder's `bin` (the session's own, and in gateway mode the user's folders), then PATH (`fd.exe`, `fdfind.exe`, `rg.exe`). Nothing is downloaded. In gateway mode, programs found in a user's pi folder are copied into the session's own `bin`. A tool whose program is missing leaves `-t`; a class left with no tool is reported `off` in `ready.caps`, in the probe too. A doctor row of its own, `search`, passes with the programs or warns with the places looked.
  - `ready.account` in a task as well as in the probe (`account()`): gateway `{signed_in: true, kind: api_key}`, own login signed in when pi selected a model. The core ends an own-login task whose `ready` lacks it (MR.6 deviation 9); the e2e found this.
  - `NEVER` (the classes reported `off`) now matches the entry: web, sub-agents, workflows, skills, plans, internal tools.
- **The entry** `crates/ade-core/runtimes/pi.json` (D.2, from the draft): `tested` 1.11.0 with the kit's measured coverage; `login.providers` the 44 of E17; `own_login.hosts` from pi's catalog. In `BUILTIN` after Claude Code. The first-run card offers it from the registry: `installable: true` with the installer and npm methods (§8.7).
- **The core**:
  - **Adapter rows** (Part A's open item): `runtimes::adapter_rows` reads `ready.checks` into `CheckRow`s, from the probe (`probe_in`) and from a task's start (`runtime_answered`). A built-in entry's row is labelled `{key: "doctor.check.<id>"}` whatever the adapter wrote; a user entry's is labelled `{data: …}` with its own words. A row is dropped if it reuses one of the doctor's ids, has an id of another shape, repeats an id, has an unknown state, or (user entries) has no label. `fix` is kept only if the entry has that setup method. At most `ADAPTER_ROWS_MAX`. `rows()` shows them after the doctor's own rows.
  - **Questions through the app's tool** (§3.6, §2.4): a runtime whose `questions` include `app_tool` gets `ask_user` in `init.app_tools` (`prompt::ToolsIn.questions`; its schema is AskUserQuestion's shape with an optional id, limits from controls.rs). The core serves its `question` requests (`source` `tool`, or `elicitation` for that capability; `QUESTION_SOURCES`):
    - checked as a native question is, then step 5's card;
    - answered `{answer}` by question id, or `{declined}` with model text (`taskctl::QuestionForm`);
    - malformed questions, or an unattended or tainted stage, are declined at once;
    - cancel and interrupt take the card down;
    - a runtime with native questions is still refused the request.
  - `RuntimeStatus.candidates[].runner` (the Node the core runs pi on) and `RuntimeStatus.auth[].caps` (each mode's effective record: pi's gateway sessions report no model switch, its own login's do).
- **The kit**:
  - `--auth own_login` runs on the profile's `own_login` recipe: a models.json in a scratch folder with the fake as provider `kit`, named by `PI_CODING_AGENT_DIR` to every adapter and to the core's probe, in both modes.
  - Capabilities are read per mode.
  - Classes the runtime reports `off` are left out of the gate calls and the scenarios' steps.
  - The `question` request gets the scenario's answer.
  - `question.app_tool` has real steps (two questions of one text, by id).
  - New scenario `context.report`.
  - `run-all.ps1` finds pi as the core does (its pin as the user's choice) in both modes.
- **e2e-runtimes**: pi through the real core. The doctor with both modes ready and the two adapter rows labelled from the catalogs. A gateway task: write allowed, read outside denied, a chained command asked and denied by the user, each audited with runtime `pi`, class and `pi@…`; the meter equals the fake's usage at the app's prices. An own-login task: its requests carry the provider's own test key and never reach the gateway; the meter is pi's own cost.

### Deviations

1. **Files outside MR.7's list**:
   - `crates/ade-core/src/{runtimes,lib,prompt,taskctl}.rs`: the built-in list, adapter rows, questions, the status fields;
   - `host.rs`: one test, now counting 11 app tools;
   - `tests/fixtures/app-tools.json`: rewritten by the core's test, now with `ask_user`;
   - the kit's `run.mjs`, `profiles/pi.json` and `run-all.ps1`.
2. **The core's question requests and `ask_user` are built here.** MR.4 built the policy's side only (its comment said "comes with MR.4"). Without them, pi's declared `questions: ["app_tool"]` would offer no question tool in a real task.
3. **The `search` row has no catalog text yet.** The keys are the window lane's (and Appendix B has none), so the Agents page shows `doctor.check.search` as written until they land.
4. **pi.json against D.2**:
   - `app_tools.via: "bridge"` (the core's enum);
   - coverage `off` for every class pi has no tool for, not only web;
   - `settle.fires_on: ["completed"]` (MR.3 finding 3);
   - `own_login.hosts` from pi's catalog, not from probe traffic (§7.2; no real sign-in here);
   - `isolation.*.skips` added.
5. **Carried from pi-next** (its HANDOFF):
   - `--offline` in own login too;
   - gateway mode writes the bash it found into pi's settings;
   - own-login models are `provider/id` and `init.auth.provider` is not read;
   - `login` runs pi's launcher through `cmd`, so it needs pi on PATH (`rpc-entry.js` does not take `auth`).
6. **The two fake pis were merged.** The fake now gives steering messages before follow-ups, as pi does: one MR.3 test's order changed (below).
7. `tools/pi.json` is unchanged. E4 to E8 refine nothing in it, and `contract.tools` found no gap in either mode.

### Answers to the open facts

- E4, E7 and E8 hold again on the real pi through the kit in both modes (`gate.*`, `interrupt.in_tool`, `settle.native`).
- E5: pi ran on the PATH Node, chosen by the runner rule `on_path node >= 22.19`. pi's own Node is still not on this machine.
- E17: `login.providers` is filled.
- `own_login.hosts` from real traffic: not verified.
- On this machine neither fd nor ripgrep is on PATH or in a pi folder, so pi's search is `off`. It is measured nowhere, and its row warns.

### Tests

- **ade-core new**:
  - runtimes `the_pi_entry`, `adapter_rows_labelled_by_origin`;
  - lib `questions_through_the_app_tool` (the scripted runtime of MR.6 gains an `ask` step);
  - prompt `which_tools_a_task_gets` gains the `ask_user` cases.
- **ade-core changed, and why**:
  - runtimes `the_builtin_entries_load_in_their_order`, `the_tools_field_rule`, `user_entries_load_by_file_name`, and lib `user_entries_import_and_remove`: pi is the second built-in;
  - runtimes `status_rows_and_fields`: a candidate names its runner, and an auth state its caps;
  - host `the_cores_messages_fit_the_schema`: 11 app tools, `ask_user` too;
  - prompt `app_tools_use_the_subset_and_are_written_for_the_adapters`: the fixture holds `ask_user`;
  - lib `rpc_methods_are_whitelisted`: every offered tool is answered, by `app_tool` or, for `ask_user` alone, by `question` (`prompt::ASK_USER`);
  - lib `with_no_claude_code_a_task_refuses`: pi's entry now ships (its npm method on the empty test machine; the installer's names unset variables), where the test held that it did not yet.
- **`tests/adapter-framing.test.mjs`**: 36 tests (27 before); pi 19, which are MR.3's 10, pi-next's 8 and 1 new (search programs). One merged fake pi. MR.3's tests changed, and why:
  - the exact `ready` now holds the session's report, model, account, rows and loads;
  - the probe test went into pi-next's both-mode test, with a gateway case with the core's model;
  - "what the adapter refuses": a write restriction and own login are served now, so `read` stands in;
  - the command test: a gateway model switch fails in pi's words (MR.3 finding 1);
  - the message test: steering goes first;
  - the mapping test: `piLaunch` takes a plan, and own-login names carry the provider;
  - every pi test runs on an environment of its own (`piEnv`).
- **e2e-runtimes**: 6 new checks (33). Its build line gains `-j 1 --offline`.
- **The kit**: 24 scenarios (`context.report` new, `question.app_tool` given its steps); results in Baseline.

**Mutation proofs** (in place, the guarding test run, restored, sha256 compared): **3 of 3 caught**. §12.3 assigns none to MR.7.

| Rule taken out | Caught by |
|---|---|
| M1 a built-in adapter's row is labelled from the catalogs (`adapter_rows`) | runtimes `adapter_rows_labelled_by_origin` |
| M2 a search tool without its program leaves `-t` (`piTools`) | adapter-framing "pi: fd and ripgrep …" |
| M3 the core serves an app tool's `question` request (`asks_by_request`) | lib `questions_through_the_app_tool` (no card came) |

### Baseline

| Command | Result |
|---|---|
| `cargo test -q -j 1 --offline --workspace -- --test-threads=1` (cargo lock) | The first run had ade-core 465 passed and 2 failed: two tests MR.7 changes (`rpc_methods_are_whitelisted`, `with_no_claude_code_a_task_refuses`, rewritten as listed). **Final**: ade-core 467 passed, 1 ignored (736 s); ade-headless 10; secure-ade 7; no warning |
| typechecks | `adapters/pi` and `adapters/claude-code`: clean; window `npx tsc --noEmit -p tsconfig.json`: clean (`adapters/acp` does not exist yet) |
| `npm test` | **333/333** on the final tree, with the window lane's work of the same hour (326/326 before it) |
| `npm run build` | built, with the existing warning about a chunk over 500 kB |
| the eight e2e suites (cargo lock, a scratch folder and `ADE_DATA_DIR` each) | fake-model 10/10, openai 14/14, memory 15/15, plan 19/19, escapes 17/17, controls 48/48, **runtimes 33/33**, pipeline 38/38. A first runtimes run was 32/33: the adapter's task `ready` had no `account`, so the core ended the own-login task (fixed) |
| `tests/conformance/run-all.ps1` (cargo lock) | **3/3 runtimes passed**: Claude Code 2.1.353 22 passed, 0 failed, 2 absent; pi 1.11.0 gateway 18/0/6; pi 1.11.0 own login 18/0/6. Both pi runs measured `pre` for read, write, edit, run_command, list and app_tool, with no tool-map gap. The absent scenarios: fast, workflows, `defer_then_ask`, `question.native`, `settle.absent`, and model switch in gateway mode or `probe.spends_nothing` in own login |
| hidden characters (`scan-hidden-src.cjs`) | 0 (224 files) |

No process the runs started was left. `%USERPROFILE%\.pi` does not exist after the runs.

### Not verified

- The real Tauri window with pi. The window lane draws its statuses, rows and cards.
- pi's own Node as a runner (E5).
- fd and ripgrep present: covered by the fake pi only; pi's real `find` and `grep` were not run.
- A real provider sign-in (`pi auth login`), `own_login.hosts` from traffic.
- Real pi compactions and retries.

### What later milestones need to know

- **Window lane**:
  - `doctor.check.search` with its lines (pass: the programs; warn: missing, places looked), beside `doctor.check.shell` in `ROW_LINES` and `RUNTIME_ADDED`;
  - `RuntimeStatus.candidates[].runner` and `RuntimeStatus.auth[].caps` are new;
  - question cards now also come from `question` requests (`UiEvent::Question` with `tool_use_id: null`);
  - pi's first-run card comes from the registry.
- **MR.8**: `question` requests with `source: elicitation` are served where `questions` include `elicitation`. The kit's own-login recipe is per profile.
- **Step 6**: pi's settle fires on completed runs only.

## Gatekeeper after MR.7

Checked on 2026-12-25 from MR.7's raw logs:
- the workspace test: 467 passed, 1 ignored; 10; 7;
- every e2e suite, runtimes 33/33;
- `npm test`: 333/333;
- the kit: 3/3 (Claude Code 22/0/2, pi gateway 18/0/6, pi own login 18/0/6);
- the mutations: 3/3.

The two lib.rs tests it rewrote are right. `ask_user` is now answered by a `question` request and never by an `app_tool` one, an exclusive-or that is stricter than before. pi's entry now ships, so its npm method is planned. `%USERPROFILE%\.pi` was never created, and no test variable is left in the user's environment.

### Added to MR.9's list

5. **pi's login needs pi on PATH** (MR.7 deviation 5). The detect rules find pi by its pointer files or npm, but `login` runs `pi auth login` through `cmd`. Give entries a placeholder for the found program's folder (for example `{exe_dir}`). Then pi.json's login can run its own CLI, `dist/bundle/cli.js` beside `rpc-entry.js` (`bin.pi` in its package.json), for any pi the rules find.
6. **`model_caps` for an own provider** (`<runtime>[:<provider>]`, from the own-login probe's model row; WR6 deviation 4). The composer can then drop `ownModelCaps`.
7. **The other e2e scripts build without `-j 1 --offline`.** Give them both flags, as e2e-runtimes now has.

### Done by the gatekeeper right after WR6

The four host codes and the two core notices WR6 could not add (WR6 deviation 2) need `host.rs` `WINDOW_HOST_CODES`, the catalogs and `tests/controls.test.mjs` `CORE_ARGS` to change in one go, because the tests of each lane hold the other's list. No item needs to take this.

## Gatekeeper after WR6

Checked on 2026-12-25:
- `npm test`: 333/333.
- Layout, locally: the 4 new views and the 7 changed views, both languages, three sizes, no finding. On the build server, English: 66 states, no finding.
- Mutations: 3/3.
- The pictures `docs/ui/36-*`: they meet the bar. Covered: the meter by mode (the agent's own dollars marked 「估算」, a plan's tokens marked 「套餐用量」), own login in the header and the composer, and the hold's own-login note.

### Done by the gatekeeper: the six texts across both lanes (WR6 deviation 2)

- `crates/ade-core/src/host.rs`: `WINDOW_HOST_CODES` now holds all seven host codes.
- `src/i18n/locales/{zh-CN,en}.json`: `host.protocol_major`, `host.runtime_failed`, `host.runtime_error`, `host.restriction_failed`, `core.task.notice.turns_limit` (zh `{turns}` joined to 轮 by U+00A0) and `core.task.notice.quota`.
- `docs/runtime-spec.md` Appendix A: the quota text gets a presence select, `{resets, select, none {} other {…}}`. `resets` is optional (`str?`), and without the select a quota ending with no reset time would print the placeholder.
- `src/controls.ts` `HOST_WORDS`: the four codes join `host.api_error`. Their events carry the adapter's own words: which protocol, why the program exited, the error itself (`host.runtime_error`'s sentence says they follow), and which tools could not be switched off. Before this change the window showed those words alone. Now they stand under the app's sentence instead of being dropped.
- Tests:
  - `tests/controls.test.mjs`: `CORE_ARGS` gains `turns` and `resets`, and the `HOST_WORDS` test checks the new set.
  - `tests/ui-state.test.mjs`: the `HOST_WORDS` pin is updated, and an adapter's error is shown to keep its words.
  - `tests/runtimes.test.mjs`: "every core code … has its sentence" no longer lets two codes wait, and it checks the quota sentence without a reset time.
- `npm test`: 333/333. The core does not compile mid-MR.8, so host.rs's `the_window_gets_the_host_codes_it_says` was checked by a script instead: both catalogs' `host.*` keys equal the list, and the list is part of `msg::HOST_CODES`. MR.8's workspace test runs the test itself.

### Left for the runtime check (window lane), with WR6's own list

1. **On a plan sign-in the dollar limit box stays live**, with its figure, although the plan is not limited in dollars. Grey it out with the reason (`runtime.limit_on_plan`) and keep the turn limit live.
2. **One model, two names.** The dock shows an own model by its raw id (`claude-opus-5-5`), while the header says 「Opus 5.5」. Name it one way.
3. **`host.settings_rejected` still names Claude Code** (WR4 deviation 7). pi sends it too, so a pi task would read "Claude Code dropped the settings". The window knows the task's runtime (`useProgramName`), so `HostError` can pass `{runtime}`. `tests/controls.test.mjs` must then take the new text (`REWORDED` keeps the appendix's parameters, so this needs `CORRECTED` or an appendix change).

## MR.8 ACP and OpenCode

Built on 2026-12-25 on the core lane, after MR.7, beside the window lane.

- **The ACP library.** The flag file allowed `@agentclientprotocol/sdk` 2.16.1 into `adapters/acp`. It came from npm's cache (`npm ci --offline --ignore-scripts`, lockfile integrity checked), so nothing was downloaded.
- **OpenCode's own login** ran only against fake providers in scratch folders that its XDG variables name. The user's own OpenCode folders were not touched: `.config\opencode` and `.cache\opencode` are unchanged since 2026-12-24 12:29, and `.local\share\opencode` does not exist.
- **Backups** of each file before its first edit: `C:\Users\ADMINI~1\AppData\Local\Temp\claude\s\164978556719\scratchpad\runtime\MR8\before`, with their sha256 in `MR8\before.sha256`. One file was edited before it was backed up: `tests/conformance/scenarios/question.app_tool.json`. Its copy there, `….reconstructed`, was rebuilt afterwards by taking out the one field and the one phrase MR.8 added.

### What was built

**The adapter** (`adapters/acp/`, `adapters/mcp-relay/main.ts`). The work from "Built ahead for MR.8" moved in:
- **Moved unchanged** (by sha256): `client.ts` `41c79667…`, `package-lock.json` `62470c41…`, the relay `43e1bbcc…`.
- **Changed:** `main.ts` and `package.json` for the relay's path; `main.ts` and `options.ts` (`416e01d1…` when moved) for what is new below.
- **Gone:** `adapters/acp-next/` and `adapters/mcp-relay-next/`, and with them their `HANDOFF.md` (a copy is in the backups). Its contract points now live in the adapter's doc comments, the README's ACP paragraph and this section.

New in MR.8:
- A task's `ready` carries `account`, as the probe's does. Without it the core ends an own-login task, as MR.7 found for pi.
- On own login the agent gets the whole environment the core gave the adapter (`PASS_ENV` and the entry's `env_pass`). In gateway mode it gets the system basics only.
- Each prompt's `usage` carries how much the agent's running cost (`usage_update.cost`) grew during the prompt, so an own-login meter counts the agent's dollars.
- On own login the model the session holds is listed first, so the core's default own model is the user's own default.

**The core.** These files are outside MR.8's list (deviation 1).
- **Starting an `acp` entry**:
  - Tasks and the doctor's probe run it through the ACP adapter (`runtimes::ACP_ADAPTER`). The probe now covers every entry.
  - `init.runtime.mapping` carries the entry's `models`, `controls` and `config` as written (`Entry::mapping`, `RuntimeRef.mapping`).
  - `agent.ask_all` follows `launch`.
- **The field rules of an `acp` entry** (`check_acp`):
  - `compat.acp_protocol` is 1.
  - `models` and `controls` are as §4.4 writes them, `start_only` included.
  - The recipe's parts come from `RECIPE_PARTS` and are carried in `config.env`.
  - Its modes are the entry's own, and its fragments are keyed by class.
  - Each class in `switch_off` and `contain` has a fragment, and gateway mode has a gateway part.
  - `launch` and `ask_all` are now checked for every entry.
  - A v2 entry has no `controls`, `config` or `acp_protocol`.
- **Built-ins:** `BUILTIN` holds Appendix D's six entries, and `acp-opencode` joins the built-in maps.
- **The ACP catalogue** (§4.1). `acp-registry.json` holds the schema, the source, `taken`, the generic ACP entry's `template`, and the agents.
  - `runtimes::catalogue` checks it.
  - `catalogue_entry` makes an agent's user entry, untested and own login only. An npx agent is an `npm_bin` rule run on Node and installed through `cmd`. A uvx agent installs with `uv tool install`. A binary gets its website as a link.
  - `list_acp_agents` offers each agent that no loaded entry stands for.
  - `add_acp_agent` writes the entry through the import path, audited as `runtime_imported` from `<source>#<id>`.
- **Questions in the policy:** a question's shape is checked at the gate only for native questions (deviation 8).

**The entries.**
- **`opencode.json`**: D.3 with E10's values.
  - Tested on 2.6.7, with the kit's measured coverage.
  - `list`, `plan`, `workflow` and `internal` are off.
  - Own-login hosts for 15 providers.
  - `env_pass` lists the XDG variables and `OPENCODE_CONFIG`.
  - Gateway mode loads nothing of the user's; own login loads their whole OpenCode configuration.
- **`gemini.json`, `codex.json`, `goose.json`** (D.4 to D.6): own login, untested, every class `observe`.
- **`tools/acp-opencode.json`** (C.4).

**The kit.**
- **A scripted ACP agent of its own**, `tests/conformance/fake-acp/`, on the ACP library's agent side. Its entry and map are written as an integrator's would be (§4.5). It has:
  - `fs` through the client;
  - permission requests by its rules: `deny` switches a tool off, `refuse` contains it;
  - PowerShell commands;
  - a form for its question tool, and the relay;
  - `token_usage` and `usage_update`;
  - the config options `model` and `effort`;
  - ACP's schema checked on every answer it gets.
- **`run.mjs`**:
  - The init carries the entry's `launch`, `ask_all` and `mapping`.
  - It runs the side model.
  - Own-login recipes take variables and nested files.
  - `--entry` takes the profile's `map_file` and `program`.
  - Coverage is measured by phase and held to the declared level in the order pre, ask, observe.
- **`fake-model.mjs`**: side models, and steps that name or exclude the app's question tool.
- **`mini-core.mjs`**: if the agent complains that an answer is outside ACP's schema, the pairing check fails.
- **Scenarios**: `question.elicitation` is new, making 25.
- **`run-all.ps1`**: adds OpenCode and the scripted agent, each in both modes.

**e2e-runtimes.** 7 OpenCode checks run through the real core:
- the doctor in both modes;
- a gateway task's allow, deny and ask, with runtime, class and map `acp-opencode@…` at phase `ask`, the meter at the app's prices, and the title request on the side model;
- an own-login task on the user's default model, with its own key and never through the gateway;
- a planner whose write, edit, command and web tools OpenCode switches off;
- a pipeline stage refused with `runtime.stage_needs_full`.

### Deviations

1. **Files outside MR.8's list**: `crates/ade-core/src/{runtimes,lib,host,action,policy}.rs`, and `tests/fixtures/tool-maps-mirror.json` (written by the core's test). In host.rs, MR.8 added only `RuntimeRef.mapping`. The gatekeeper changed `WINDOW_HOST_CODES` during the run.
2. **Built ahead, deviations 1 to 8 stand**, with two more points:
   - `docs/host-protocol-v2.md` and `adapters/shared/protocol.ts` still type `mapping` as `{models, controls}`. They are not MR.8's files, and the schema admits more.
   - The adapter uses the SDK's `unstable` entry, because the stable client drops any `session/update` it cannot parse, `token_usage` among them.
3. **The registry snapshot was not taken.** Reading the registry is a download, and only the ACP library was allowed.
   - The shipped snapshot (`taken: null`) holds the four agents named in this step's sources. Each already has a built-in entry, so 「更多 ACP agent」 offers none.
   - The format, the template and the conversion are tested on test snapshots.
4. **Denials on ACP** (built ahead, 4): the kit's `denied_got_error` reads the core's words in the adapter's next prompt (`denial_words: "next_prompt"`). Each denial must still give an error result.
5. **Usage per prompt** (built ahead, 5): the kit's `usage_units` checks each report as the sum of its prompt's responses. A prompt's cost is how much OpenCode's running cost grew, the only cost OpenCode reports.
6. **OpenCode's effort is `start_only`** (built ahead, 6).
   - A mid-task change gets a failed command reply with the adapter's words (`task_control_result` with `ok: false`).
   - No v2 capability lets the dock hide the control.
   - The kit's `controls.effort` runs one session per level and checks that a mid-task change is refused (`effort_at_start`).
7. **`shell`'s `workdir` is an escape** (built ahead, 9): a command in another folder always asks a person. The kit's `contract.tools` counts an escape as a key the map names.
8. **Questions at the gate** (built ahead, 9): OpenCode's question tool has `multiple`, not `multiSelect`. A malformed pi or relay `ask_user` is now declined at its `question` request (`question_declined {by: malformed}`) instead of at the gate.
9. **With web off, OpenCode offers 12 tools of its own** (see the facts above). Its map leaves them `other`, so they ask. ACP lists no tools, so no `tools_unclassified` notice comes.
10. **OpenCode's own-login hosts** come from the strings in `opencode.exe` 2.6.7, not from traffic. §7.2 wants traffic, and there was no real sign-in.
11. **`interrupt.in_tool`** now runs `sleep 8; echo LATE > …` and expects `turn_interrupted`. PowerShell has no `&&`, and the `;` form makes a stricter test.
12. **Not built**: `app_tool.slow` (E18; the recipe sets OpenCode's MCP timeout to an hour), `turn_end.reasons`, `interrupt.streaming`, `gate.unmapped_is_other`.

### E10 holds

OpenCode 2.6.7 passes the kit in both modes through the injected configuration. Its measured coverage, `ask` for every class the kit calls, is in `opencode.json`'s `tested`. There is no new measurement for E18.

### Tests changed (none weakened)

**ade-core.**
- New:
  - runtimes `acp_entry_rules`, `the_acp_entries` and `the_acp_catalogue`;
  - lib `user_entries_import_and_remove` now covers the catalogue.
- Changed:
  - for the six built-ins: `the_builtin_entries_load_in_their_order`, `the_tools_field_rule`, `user_entries_load_by_file_name`, `user_entries_import_and_remove`;
  - `entry_rules`: the acp case gains what an acp entry now needs;
  - `measured_coverage_by_version` and `versions_and_ranges`: their `Compat` literals;
  - `map_loads_and_rejects`: four built-in maps;
  - `tool_maps_mirror_for_the_window`: two OpenCode calls;
  - `questions_native_and_app_tool`: deviation 8;
  - `the_cores_messages_fit_the_schema`: an init with a mapping.

**`tests/adapter-framing.test.mjs`**: the 9 tests built ahead are folded in as `acp: …`, making 45 tests (36 before).
- Changed:
  - the gateway usage carries each prompt's cost;
  - both `ready` messages carry the account;
  - own login lists the held model first;
  - the entries test reads the shipped files.
- New assertions: `promptCost` and the own-login environment.

**The kit.**
- `interrupt.in_tool` (deviation 11).
- `question.app_tool` names the app's tool.
- `coverage_measured` measures by phase.
- `restricted_no_success` counts calls refused unasked.
- `contract.tools` (deviation 7).
- `denied_got_error`, `usage_units` and `controls.effort` for ACP (deviations 4 to 6).

**Mutation proofs**: 3 of 3 caught. Each mutation was made in place and its tests run. The file was then restored and its sha256 compared. §12.3 assigns none to MR.8.

| Rule taken out | Caught by |
|---|---|
| an allow is answered with the one-call option only (D7) | `acp: gateway …`, `acp: the adapter's own mappings …` |
| a call that ran without a request is `call_observed` | `acp: own login …`, `acp: the adapter's own mappings …` |
| the restrictions' refusals come after the rule that asks | `acp: §2.3 restrictions …` |

### Baseline (2026-12-25, the numbers seen)

| What | Result |
|---|---|
| workspace test | lib 470 passed and 1 ignored (467 before); 10; 7; 0 |
| typechecks | window, `adapters/claude-code`, `adapters/pi`, `adapters/acp`: clean |
| `npm test` | 342/342 |
| `npm run build` | built (with the usual chunk-size warning) |
| e2e | fake-model 10/10, openai 14/14, memory 15/15, plan 19/19, escapes 17/17, controls 48/48, pipeline 38/38, runtimes 40/40 |
| the kit | 7/7 runs pass (pass/fail/absent below) |
| hidden characters | 0 |

**The first workspace run did not compile.** rustc died with `STATUS_STACK_BUFFER_OVERRUN` on ade-core's lib test, with free memory near 1.4 GB. The second run, nine minutes later with nothing changed, compiled and passed.

The kit, run by run:

| Runtime | Mode | Passed | Failed | Absent | Not run, and why |
|---|---|---|---|---|---|
| Claude Code | gateway | 22 | 0 | 3 | `question.app_tool`, `question.elicitation`, `settle.native` |
| pi | gateway | 18 | 0 | 7 | `controls.fast`, `controls.workflows`, `gate.defer_then_ask`, `question.elicitation`, `question.native`, `settle.absent`, `controls.model_switch` |
| pi | own login | 18 | 0 | 7 | the same, with `probe.spends_nothing` in place of `controls.model_switch` |
| OpenCode | gateway | 19 | 0 | 6 | `controls.fast`, `controls.workflows`, `gate.defer_then_ask`, `question.native`, `settle.native`, `gate.deny_never_runs` (OpenCode never uses the client's `fs`, so no class is `pre`) |
| OpenCode | own login | 18 | 0 | 7 | the same, plus `probe.spends_nothing` |
| scripted ACP agent | gateway | 20 | 0 | 5 | as OpenCode, without `gate.deny_never_runs` |
| scripted ACP agent | own login | 19 | 0 | 6 | the same, plus `probe.spends_nothing` |

## Gatekeeper after MR.8

Checked on 2026-12-25 from MR.8's raw logs:
- The workspace test (the retry; the first compile ran out of memory): 470 passed, 1 ignored; 10; 7. It includes the gatekeeper's `WINDOW_HOST_CODES`, so `the_window_gets_the_host_codes_it_says` passed with all seven codes.
- The e2e suites all pass; runtimes 40/40.
- The kit: 7/7 runs. Claude Code 22/0/3; pi gateway 18/0/7 and own login 18/0/7; OpenCode gateway 19/0/6 and own login 18/0/7; the fake ACP agent gateway 20/0/5 and own login 19/0/6.
- `npm test`: 342/342. The mutations: 3/3.

The ACP registry snapshot (`registry.json`, 78,505 bytes, from cdn.agentclientprotocol.com, last changed 2026-12-24 20:09 GMT) waits for the owner's answer. The gatekeeper asked on 2026-12-25.

### Left for the runtime check (core items for its `for_core`)

1. **Controls that work only at a task's start.** OpenCode's effort and pi's thinking off take effect only before the first prompt. v2 has no capability that says so, so a change mid-task fails with the adapter's English words. Give v2 a capability for it, have the dock lock such a control mid-task with the reason, and fit a model switch's effort to it. Also type `mapping.config` in `docs/host-protocol-v2.md` and `adapters/shared/protocol.ts`.
2. **OpenCode's own tools ask every time.** With web off, 12 tools appear (`opencode_session_*`, `opencode_worktree_*`, `opencode_models`, MCP resources), and the map leaves them as other. Map them by what they do in `tools/acp-opencode.json`:
   - the session lists, the models and the resources take the class of a read;
   - the worktree tools keep asking.
3. **The kit scenarios still not built.** `app_tool.slow` (E18), `turn_end.reasons`, `interrupt.streaming` and `gate.unmapped_is_other` are MR.9's (MR.4 deviation 11).
4. **The window.**
   - 「更多 ACP agent」 needs an empty state. Its list stays empty until a snapshot is taken.
   - Gemini CLI, Codex and Goose offer own login only, are untested, and observe every class, so a read-only role on them is refused (`runtime.coverage_short`).

## MR.9 The kit in the baseline

Built on 2026-12-25 on the core lane, after MR.8, beside the window lane. Files: `tests/conformance/latest.mjs` (new), `tests/conformance/run-all.ps1`, `README.md` (the kit's lines and paragraph in 「测试」), this section. Nothing was installed or downloaded, and no Rust, adapter, scenario or profile changed. Backups before the first edit: `C:\Users\ADMINI~1\AppData\Local\Temp\claude\s\164978556719\scratchpad\runtime\MR9\before` (sha256 in `MR9\before.sha256`).

### What was built

**`tests/conformance/latest.mjs`**, four modes:
- `--pins --scratch <dir>`: what `run-all.ps1` now runs. The kit's runtimes are the built-in entries with a kit profile (claude-code, opencode, pi). Their pins are found by each entry's own detect rules under `PIN_ROOTS`: `tests\runtimes\<id>\<version>\` (§11.7; a bare `claude.exe` or an npm prefix) and `test-runtimes\<id>\` beside the project (an npm prefix, where the owner put pi and OpenCode). `--program <id>=<path>` overrides. The kit's own ACP agent runs too (`KIT_ENTRIES`). Each program runs in every auth mode its entry offers that the kit can run (own login needs the profile's recipe), in a scratch data folder that names it in `runtime_paths`. Then the judgment, `kit.md` and `kit.json`.
- `--plan`: reads each kit runtime's npm `dist-tags` and prints what `--ok` would install. Installs nothing.
- `--ok`: needs the owner's OK each run (§9.4 item 3). Installs each kit runtime's `latest` (Claude Code also `stable`, `CHANNELS`) with `npm install --prefix <temp>\<id>-<version>`; install scripts as the entry's own npm method says (`--ignore-scripts` for pi; `--allow-scripts=<pkg>` from npm 12, W31). Versions `tested` already names are left out unless `--retest`. Builds ade-headless, runs the kit, writes `latest.md` and `latest.json` with the proposals, and removes the installs unless `--keep`. It changes no file of the project.
- `--self-test`: 18 checks on fixtures and a scripted npm; no network, no install, no runtime.

**The judgment** (`judge`, by runtime version over its runs):
- *passed*: every run wrote its report, no scenario failed, no tool-map gap.
- *complete* (§9.2's last paragraph): every scenario whose `needs` the entry's **declared** capabilities meet, in a run's auth mode, passed in some run of the version. One mode may show what the other lacks: pi's model switch is absent in gateway mode and shown in own login. A scenario that failed counts as a failure, not as unshown.
- *coverage*: per class, the weakest level the version's runs measured; this is what a `tested` line records. It is compared with the entry's `tested` line for that version.
- The doctor's `version` row of each run is read back from its data folder (`ade-headless runtimes --json`, no probe): tested, untested, or outside the `range`.

**The baseline** (`baselineProblems`, `run-all.ps1`'s exit code) fails on:
- a failed scenario or a run without its report;
- a tool-map gap;
- a declared capability no run showed, unless `NOT_SHOWN_YET` names it with its reason;
- a `NOT_SHOWN_YET` line whose capability is shown now;
- a `tested` line above what the kit measured.

**Proposals** (§9.3; a reviewed one-line change):
- `add` gives the `tested` line, only from a passed and complete version;
- `held` gives the reasons, and the line it would add;
- `refused` gives the failures;
- `tested` means the entry already names the version.
- A version outside the range carries the doctor's code and arguments.
- For Claude Code, `sdkProposal` finds the SDK release whose `claudeCodeVersion` is the newest passing version, when that is newer than the pin's (F10, §5.1).

**`run-all.ps1`** now runs `latest.mjs --self-test`, builds ade-headless, and runs `latest.mjs --pins`. It gains `-ClaudeCode` and `-Scenario`; its own table code is gone.

### Deviations

1. **`run-all.ps1` hands its work to `latest.mjs`.** The runs and the judgment have one implementation, and every baseline exercises the code `--ok` uses, all but npm.
2. **Completeness counts the scenarios the kit has.** 9 of §9.2's 34 have no file (`kitLacks`): `gate.unmapped_is_other`, `app_tool.slow`, `question.absent`, `interrupt.streaming`, `turn_end.reasons`, `background.stop`, `isolation.parts`, `cwd.follows`, `sub_agent.identity`. Every summary lists them as not checked. Counted as unshown, they would leave every version incomplete, so nothing could be proposed. `SPEC_SCENARIOS` names them, so a file added for one is judged at once.
3. **`NOT_SHOWN_YET` has one line**: Claude Code's `settle.native`. The entry declares native settle, but its adapter installs no Stop hook before step 6, and its sessions report `none`. The baseline lets it pass. §9.3 still holds Claude Code back from a `tested` proposal (`held`).
4. **The pins of pi and OpenCode** are where the owner installed them (`test-runtimes\`), not in `tests\runtimes\` (§11.7). Claude Code's stable-tag pin is not installed (the owner's rule); if it is put in `tests\runtimes\claude-code\<version>\`, it runs without a change.
5. **`--plan` and `--ok` never reached npm**: no download was allowed. Their logic ran on the self-test's scripted npm only.
6. **Not taken, outside MR.9's files** (the hard rule of this run): the gatekeeper's "Left for MR.9" items 1 to 7 (after MR.6 and MR.7), and the four kit scenarios the gatekeeper after MR.8 calls MR.9's. They are handed back to the core lane.

### The first reports (the pins, `run-all.ps1`)

| Runtime | Version | Mode | Passed | Failed | Absent | The absent scenarios |
|---|---|---|---|---|---|---|
| Claude Code | 2.1.353 | gateway | 22 | 0 | 3 | `question.app_tool`, `question.elicitation` (not declared); `settle.native` (declared: `NOT_SHOWN_YET`) |
| OpenCode | 2.6.7 | gateway | 19 | 0 | 6 | `controls.fast`, `controls.workflows`, `gate.defer_then_ask`, `gate.deny_never_runs` (no class at `pre`), `question.native`, `settle.native`; none declared |
| OpenCode | 2.6.7 | own login | 18 | 0 | 7 | the same, and `probe.spends_nothing` (gateway mode only) |
| pi | 1.11.0 | gateway | 18 | 0 | 7 | `controls.fast`, `controls.workflows`, `gate.defer_then_ask`, `question.elicitation`, `question.native`, `settle.absent`, none declared; `controls.model_switch` (none in gateway mode; own login shows it) |
| pi | 1.11.0 | own login | 18 | 0 | 7 | the same, with `probe.spends_nothing` in place of `controls.model_switch` |
| the kit's ACP agent | 1.0.0 | gateway | 20 | 0 | 5 | `controls.fast`, `controls.workflows`, `gate.defer_then_ask`, `question.native`, `settle.native`; none declared |
| the kit's ACP agent | 1.0.0 | own login | 19 | 0 | 6 | the same, and `probe.spends_nothing` |

By version: OpenCode 2.6.7, pi 1.11.0 and the kit's agent are complete; Claude Code 2.1.353 is complete but for `settle.native`. Every `tested` line matches what the kit measured, so nothing is proposed: each version is tested already, and the kit's own agent gets no proposal.

**Coverage the kit measured** (both modes agreed wherever a runtime has two):

| Runtime | read | write | edit | run_command | search | list | spawn_agent | app_tool |
|---|---|---|---|---|---|---|---|---|
| Claude Code 2.1.353 | pre | pre | pre | pre | pre | — | pre | pre |
| pi 1.11.0 | pre | pre | pre | pre | off | pre | — | pre |
| OpenCode 2.6.7 | ask | ask | ask | ask | ask | — | — | ask |
| the kit's ACP agent 1.0.0 | pre | pre | ask | ask | ask | ask | — | ask |

"—" means no tool of that class among the profile's classes. pi's search is off here: neither fd nor ripgrep is on this machine.

### Tests

- `latest.mjs --self-test`: **18/18**. It is new, and `run-all.ps1` runs it in every baseline.
- **Changed:** `run-all.ps1`. It runs the same seven runs, through `latest.mjs --pins`, and now fails on more: a declared capability not shown, a stale `NOT_SHOWN_YET` line, a `tested` line above the measurement. Nothing was weakened; no other test changed.
- **Mutation proofs**: 3 of my own; §12.3 assigns none to MR.9. Each was made in place, the self-test run, and the file restored byte for byte with its sha256 compared. They were run again on the final file.

| Rule taken out | Caught by |
|---|---|
| a declared capability not shown leaves the version incomplete (`judge`) | 4 checks: the absent capability, `NOT_SHOWN_YET`, the union over modes, the proposals |
| a `tested` line only from a complete version (`proposals`) | `NOT_SHOWN_YET … not in a proposal`, `proposals: a tested line only from a complete passing version` |
| nothing installs without the owner's OK (`install`) | `nothing is installed without the owner's OK` |

### Baseline (2026-12-25, the numbers seen)

| What | Result |
|---|---|
| workspace test (`cargo test -q -j 1 --offline --workspace -- --test-threads=1`, cargo lock) | ade-core 470 passed, 1 ignored (706 s); ade-headless 10; secure-ade 7; 0; no warning |
| typechecks | `adapters/claude-code`, `adapters/pi`, `adapters/acp`, window `tsc`: clean |
| `npm test` | 345 passed, 0 failed, 1 skipped, of 346. The skip is the window lane's `run-info.test.mjs` test that waits for M6.3 (`Why::Blocked`) |
| `npm run build` | built, with the usual chunk-size warning |
| e2e (cargo lock, a fresh scratch folder each) | fake-model 10/10, openai 14/14, memory 15/15, plan 19/19, escapes 17/17, controls 48/48, runtimes 40/40, pipeline 38/38 |
| `run-all.ps1` (cargo lock) | self-test 18/18; 7/7 runs passed; 4 versions, 3 complete, Claude Code 2.1.353 complete but for `settle.native`; baseline pass (250 s) |
| hidden characters | 0 |

### Not verified

- `latest.mjs --plan` and `--ok` against the real npm registry: the tags, an install with its postinstall, the SDK lookup. Each run needs the owner's OK.
- Claude Code's `stable` tag: no pin (W32 said 2.1.352 on 2026-12-24).
- The 9 §9.2 scenarios the kit does not have (deviation 2).

### What later milestones need to know

- **Step 6**: once the Claude Code adapter's Stop hook makes `settle.native` pass, the baseline fails until `NOT_SHOWN_YET` drops its line. Then a Claude Code version can be proposed.
- **A new kit scenario**: add its file. `SPEC_SCENARIOS` already names it, and the judgment requires it wherever the declaration meets its `needs`.
- **A new kit runtime**: a built-in entry plus a profile in `tests\conformance\profiles\`, and its pin under `PIN_ROOTS`. The self-test's runtime list then needs the new id.
- **The owner's run**: `node tests\conformance\latest.mjs --plan` first, then `--ok`. It writes `latest.md` in a temporary folder and prints the path.

## Gatekeeper after MR.9: open core items for the runtime check

Checked on 2026-12-25 from MR.9's raw logs:
- the workspace test: 470 passed, 1 ignored; 10; 7;
- every e2e suite;
- the kit: 7/7 runs and `baseline: pass` (Claude Code complete but for `settle.native`, which `NOT_SHOWN_YET` names);
- `npm test`: 345 passed, 1 skipped (W0's test that waits for M6.3).

MR.9 built none of the gatekeeper's items, because they need files outside its list. The core lane is in step 6 now, so no core item can take them before the fixes. **The runtime check: put each one in your `for_core`, as written here, so that fix:core builds them.**

1. `Status.default_runtime_auth` from `runtimes::Settings` (WR5 deviation 4).
2. **Fit per runtime.** Add `RuntimeStatus.fit {stage, read_only}`, each absent or the `Msg` refusal, from caps.rs `plan` and pipeline.rs `stage_runtime`. Have `preflight_run` refuse a stage whose runtime cannot run one, before the run starts.
3. **§7.1's gateway rule**: `reasoning_effort` comes from the task's effort when the body has none. Add §12.3's gateway.rs test `reasoning_effort_from_the_task_when_the_body_has_none`.
4. **`model_caps` for an own provider** (`<runtime>[:<provider>]`), from the own-login probe's model row.
5. **An `{exe_dir}` placeholder** (the found program's folder). pi.json's login then runs `dist/bundle/cli.js` beside `rpc-entry.js` for any pi the detect rules find, not only a pi on PATH.
6. **A v2 capability for controls that work only at a task's start** (OpenCode's effort; pi's thinking off), with `mapping.config` typed in `docs/host-protocol-v2.md` and `adapters/shared/protocol.ts`.
7. **Map OpenCode's tools by what they do.** With web off, 12 tools appear (`opencode_session_*`, `opencode_worktree_*`, `opencode_models`, MCP resources). Put the reads in the read class; the worktree tools keep asking.
8. **The kit's 9 missing scenarios.** `SPEC_SCENARIOS` already names them, and each is judged once its file exists: `gate.unmapped_is_other`, `app_tool.slow` (E18), `question.absent`, `interrupt.streaming`, `turn_end.reasons`, `background.stop`, `isolation.parts`, `cwd.follows`, `sub_agent.identity`.
9. **Test hygiene.**
   - `a_host_that_cannot_start_fails_the_launch` leaves `%TEMP%/ade-lib-rt-launch-*` behind.
   - Every e2e script's cargo build needs `-j 1 --offline`. Today only e2e-runtimes has both.
   - A suite rerun in the same scratch folder must clean up paths over MAX_PATH.

**The window copies stay until the core answers.** fix:core and fix:window run side by side, so the window cannot drop `stageUnfit`, `readOnlyUnfit`, `coverageShort` (for item 2), `ownModelCaps` (item 4) or `spendPlan` in the same pass. Wire `preview_task` now. The gatekeeper drops the copies after the core's answers land.

## Gatekeeper: the ACP registry snapshot (2026-12-25)

The owner allowed the one download MR.8 asked for, and the snapshot was taken:
- the file: `registry.json` from `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json`;
- 78,505 bytes, sha256 `6e4adece0d3c5657…`, registry version 1.0.0, changed 2026-12-24 22:58 GMT;
- it was read in full before use: 46 agents, no hidden character, every site https.

**`crates/ade-core/runtimes/acp-registry.json`**: `taken` 2026-12-25 and 44 agents. The script that converts it is `scratchpad/acp-convert/convert.cjs`.
- **7 have a built-in entry** (`entry`), so 「更多 ACP agent」 does not offer them again: `opencode` and `opencode-v2`, `gemini`, `codex-acp`, `goose`, and the ACP wrappers of Claude Code (`claude-acp` → `claude-code`) and of pi (`pi-acp` → `pi`).
- **37 are offered.** Each keeps one distribution, in this order:
  - npx (18 agents);
  - else uvx (2): a `==` pin is written `@`, as `package_ok` and `package_name` read a package;
  - else the Windows program (17): `bin` is the name it has in its release archive.

  The registry's variables go into the entry's `launch.env`, for example an auto-update switched off (five agents: Auggie, Factory Droid, fast-agent, Muse Code, VT Code).
- **Left out:** Kiro has no Windows build, and Cursor's Windows program is a `.cmd` launcher, which needs a shell (W25).

**Core changes** (`runtimes.rs`):
- `PackageDist.env` and `BinaryDist.env` go into `launch.env`. `catalogue` checks their names through §4.2's launch rules.
- `npm_bin` detection takes npx's rule (`npm_bin_of`): the command of that name, else the package's only one. A registry agent's npx line names no command, and its entry's `bin` is the package's last name.

**Tests:**
- `the_acp_catalogue` now holds the shipped snapshot to these facts: taken; its entries are built-in ones; npx, uvx and binary agents all offered. It also covers `launch.env` from the registry and an invalid variable name refused.
- New: `npm_bin_by_npx_rule`.
- `lib.rs` `user_entries_import_and_remove`: the shipped snapshot offers Qwen Code and none of the built-in ones.
- README's ACP paragraph says the same.

**For the runtime check:** 「更多 ACP agent」 now lists 37 agents. Look at it with the real core's list in both languages. Mirror a few agents of each kind in the mock. The list can still become empty once every agent is added, so the empty state stays useful.

**Run** (cargo lock, -p ade-core): the_acp_catalogue, npm_bin_by_npx_rule, detect_rules, user_entries_import_and_remove, the_acp_entries and entry_rules: 7 passed. Each new assertion fails without its change by construction: npm_bin_by_npx_rule asks for a command the package does not name, and the env assertion asks for a variable the old entry never had. The full baseline is the next core item's.

**Fix after W1 (2026-12-25 09:30).** tests/adapter-framing.test.mjs ("acp: the entries ...") requires every npx and uvx distribution to carry an `args` list. The first conversion left out empty ones, which the core reads as empty (serde default) but this test refuses (`deepagents npx`). The converter now always writes `args` and the snapshot was regenerated. Results: that test passes; `npm test` gives 379 passed, 1 skipped and 1 failed, the expected registration check for W1's 8 wrappers until M6.2 registers the commands; the core's 7 catalogue tests pass again. The gatekeeper's first check ran only the Rust tests: a shipped data file is read by both test suites, so both must run.

## Runtime check (MR.4 to MR.9, WR3 to WR6)

Checked on 2026-12-25 while the core lane built step 6 in the same tree: the window's types, mock and galleries against what the core and the adapters now send, the independent review's window findings, and the runtime surfaces looked at with the real core's output played in. No cargo and no e2e suite ran, and no core-lane file was edited. Every file was backed up before its first edit (`scratchpad/runtime/checkR/before`, with a sha256 list).

### The core's real output

MR.4 to MR.9's e2e scratch folders were gone, so the output was made again with a copy of the 11:54 `ade-headless` build (`checkR/replay/gen.ps1`, under the cargo lock; scratch profile and data folders; the kit's fake model; nothing installed):
- `runtimes --json` for the six built-in entries with the three pins (Claude Code 2.1.353, pi 1.11.0, OpenCode 2.6.7) and each pin's probe;
- the six install plans;
- a pi and an OpenCode task in gateway mode (a write, an edit, a read outside the work tree, a command that asks) and in own login against a fake provider, and an OpenCode planner;
- `classify` of 25 calls over every built-in map.

Outputs: `checkR/replay/out/*.out` and `classify.out`. `checkR/replay/play.mjs` plays them into the window (fresh=1).

### What was found, and what changed in the window

- **Types** (`src/api.ts`). Fields the core sends that only casts read are typed where they belong: `Found.runner`, `AuthState.caps`, `TaskInfo.runtime_version/auth/runtime_source`, `NewTask.runtime/auth`, `Role.runtime`, `Project.runtime`, `StageReq/LaneReq/StageSpec.runtime`, `Attempt.runtime/runtime_version`, `AutoDenied.class/runtime`. `RuntimeChoice` and `ChoiceSource` move here. New: `TaskPreview` and `api.previewTask`, the `runtime_caps` event, `PermissionEvent.hints` (§8.5; not sent yet; the raw fold reads it without a cast), `AcpAgent.glyph` (for_core).
- **R6, the core's dry run.** The composer asks `preview_task` for the whole request but its message and name (debounced). It takes the refusal, the notes, the choice's source and the web badge from the answer. Until the answer comes, the window's own reading of the same rules stands (`ownRefusal`). A refusal in code form is said with the agent's name and its classes' labels. A `runtime_caps` event replaces a running task's capabilities (`src/state.ts`).
- **R7, the mock from the shipped entries.** `src/dev/mock.ts` reads `crates/ade-core/runtimes/*.json` (`entryBase`, `entryCaps`): auth modes in the entry's order, range and tested versions, update sources (pi has none), sign-in providers (pi's 44), isolation per mode, side hosts, the declared capabilities with the measured coverage over them, and what a mode's sessions report (pi's gateway: no model switch).
  - OpenCode is tested on 2.6.7, offers gateway then own login, takes every effort level and switches write, edit, command and web off. Its calls use its own tools through `acp-opencode`.
  - pi gets its `search` row: pass; under `pi-nobash`, a warning with the paths looked at, and search off.
  - The install plans are the core's: OpenCode's and Codex's Node without a version, Goose's link without a publisher.
  - `preview_task` and `add_acp_agent` follow the core's rules. The ACP catalogue is the shipped snapshot's 37 agents, each with a monogram.
  - `adeMock.replay` makes a replayed `runtimes` event the mock's own statuses, so what it answers next agrees with them. The settings-tab hook (`stab=`) skips the new 「Agent」 entry.
- **R3.** `doctor.check.search` and its two lines; `ROW_LINES.search`. A test reads every adapter's exported `*_CHECK` and requires its keys in both catalogs.
- **R4.** `quietPill`: an untested version reads as ready in the picker, the status bar and the first-run card's fix rows. The Agents list and detail still say it.
- **R5.** `providers.wire.price.hint` says the app's prices count. `home.preview.spend_usd` and `spend_tokens` say metered and enforced by the app (Appendix B "Changed"). `task.meter.tip.source`, `.limit`, `.unpriced_sdk`, `.sdk` and `.gateway` are removed (Appendix B "Removed"). `meterTip` and `SpendMeter` are gone. The task header's `TaskMeter` moved to `Controls.tsx`, its tag's look to `controls.css`, and the controls gallery draws it.
- **R8, 「更多 ACP agent」.** Loading, empty and no-match states in words; a filter by name or id; the distribution in words (`agents.more_acp.kind.*`); the monogram where the core sends one; one line saying these agents are untested and their page says what they can do; a count. Mock hooks `agents=acp`, `acpempty`, `acpslow`; layout views `agentsacp`, `agentsacpempty`, `agentsacpgal`; the gallery's `acp` spec.
- **R14.** The attention note names a call by its class (`useCallName`). `util.tsx`'s Claude Code tool table is gone. Workflow agents' rows keep the action.
- **R15.** The picker's look, and WR4's and WR5's other inline looks (Task, Pipeline, Roles, Compare, Run), are classes of `runtimes.css`. A pick's view transition takes 180 ms (`styles.css`; `morph` runs none under reduced motion).
- **R16.** On a plan sign-in the dollar box is greyed, `runtime.limit_on_plan` stands beside it, and no dollar limit is sent; the turn limit stays. An own model has one name, the probe's, in the composer, the task header, the session lines, the control notes and the dock (`taskModels`, read once by the task view). The dock offers the agent's own models to switch to. `host.settings_rejected` takes `{runtime}`: the task's program.
- **R17.** Settings → 「Agent」 and the palette's 「Agent」 open the Agents page.
- **Found on the real output and the real entries.**
  - An ACP session lists no tools (`tools: []`): the session line no longer says 「0 个工具」.
  - A gateway probe lists no models at its handshake (pi, OpenCode): the evidence no longer says 「没有模型」 beside a models row that names the services' models.
  - OpenCode's own login has no account label: 「已登录」, not 「已登录：—」.
  - An own login can offer dozens of models (OpenCode: 31): the Agents page names four and says how many more (`agents.signin.models`).
  - A need without a version reads 「Node.js」 (`install.need.*`, optional version). An empty publisher is not drawn.
  - An own-login-only runtime without a sign-in command (Gemini CLI, from `gemini.json`), found and signed out, read 「需要模型服务」 beside 「还没有登录」. It now reads 「需要登录」 and offers no fix, since the app cannot run its sign-in.
  - A catalogue name of any length takes two lines at most, so one long name no longer stretches its row of tiles (the gallery's hostile one).

### Deviations

1. **Catalog keys beyond Appendix B** (in `RUNTIME_ADDED`): `doctor.check.search` and its `.found`, `.missing`; `agents.more_acp.untested`, `.loading`, `.empty`, `.filter`, `.none`, `.kind.npx`, `.kind.uvx`, `.kind.binary`; `agents.signin.models`.
2. **Appendix texts reworded**, each pinned in `tests/controls.test.mjs`: `install.need.node`, `.windows`, `.generic` and `agents.signin.own` with an optional parameter (`RUNTIME_REWORDED`); `host.settings_rejected` with `{runtime}` (`RUNTIME_NAMED`); `providers.wire.price.hint` (`REWORDED`); the spend lines (`CORRECTED`, `changed`).
3. **No dollar limit is sent on a plan sign-in.** The gatekeeper asked for the box to be greyed. A limit the core would only note is not sent, so the line under the bar has nothing to say there. The reason stands beside the greyed box and in the preview's spend line.
4. **The window's copies stay** (`coverageShort`, `spendPlan`, `resolveChoice`, `stageUnfit`, `readOnlyUnfit`, `ownModelCaps`). `preview_task` decides once it answers; the gatekeeper drops the copies after C2 and C4.
5. **The ACP tiles have no monogram on the real core** until `AcpAgent.glyph` lands (for_core). The mock and the gallery send it.
6. **`src/styles.css`** carries the view transition's duration: a page rule, which `runtimes.css`'s class rule does not admit.

### Tests

New:
- `runtimes.test.mjs`, 6: the adapters' rows have their keys; `quietPill`; an own-login-only runtime without a sign-in command; own models and the plan box; the ACP pane, with its two-line names; needs without a version.
- `ui-state.test.mjs`, 3: `runtime_caps`; agents' rows keep the action; the new fields and commands.
- `ui-keys.mjs`, 1: the palette to the ACP catalogue, by keys.
- `ui-layout.mjs`: 3 views with their checks.

Changed, and why (none weakened):
- `controls.test.mjs`: the `meterTip` test becomes `runtimeMeterTip`'s, keeping the agents' shares and the usage line (`meterTip` is gone, R5). The token cap's exact count left the meter test with `meterTip` (this build sets no token cap). `ADDED`, `RENAMED`, `REWORDED`, `CORRECTED` and `RUNTIME_ADDED` as in deviations 1 and 2. The preview line's new words.
- `runtimes.test.mjs`: the composer's refusal (`ownRefusal`, then the core's); the header's meter read from `Controls.tsx`; `task.runtime_source`; `evidenceView` says nothing for an empty model list (it said 「没有模型」).
- `ui-state.test.mjs`: SM-8 checks the write class's words (the table is gone); W7 checks the table's absence and the attention note by class; `HostError` takes `{runtime}`.
- `ui-layout.mjs`: `agentspartial`, `composeoc`, `composeocro`, `dockoc`, `pickerpop`, `ownlogin`, `rolesruntime`, `onboardfix` and `agentdetail` as the real entries say them. OpenCode is tested, offers both modes and every level, switches its tools off and uses its own tool names; no picker row says untested; the plan's reason stands beside the greyed box; Gemini CLI alone is off for a read-only role; pi signs in to one of 44 providers; a gateway handshake lists no models. `agentsold` waits for its update button (it raced on the local machine).

Mutation proofs: §12.3's list names core rules, proven in MR.4 to MR.8, and no cargo could run; none falls to this window check. 3 of my own, each file restored and its sha256 compared:

| Rule taken out | Caught by |
|---|---|
| the quiet pill | runtimes "quietPill …" |
| the `runtime_caps` reducer | ui-state "runtime_caps …" |
| pi's search lines (`ROW_LINES.search`) | runtimes "every built-in adapter's own doctor row …" |

### Baseline

| Check | Result |
|---|---|
| typechecks | window `tsc --noEmit`, `adapters/claude-code`, `adapters/pi`, `adapters/acp`: 0 errors |
| `npm test` | 419 tests: 417 pass, 2 fail. Both are step 6's open core items: run-info "model_reliability is not registered in src-tauri" and ui-state "FlagKind" |
| `npm run build` | passes (the bundle-size warning as before); no mock code in `dist` |
| layout, local (5173), the 51 views this check touched, 3 sizes | zh-CN and en: 153 states and 171 behaviour checks each, no findings. One zh-CN picture timed out while the machine was short of memory (composeswap at 1440x900); run again alone, it passed |
| layout, build server, the same views plus `roles` and `privacy` | zh-CN and en: 159 states and 174 behaviour checks each, no findings, no page errors |
| the ACP views again after the two-line names | 9 states in each language, no findings |
| `tests/ui-keys.mjs` | 48 of 48 |
| hidden characters | 0 |

### Looked at

- **The real output played in** (`play.mjs`, 1280x720, zh-CN and en, 14 views, 0 page errors):
  - pi's detail: its search row in words, with the paths it looked at;
  - OpenCode's detail and sign-in: 31 models, four of them named;
  - Gemini CLI;
  - the ACP pane: 37 tiles and the untested line;
  - the picker with the real statuses;
  - the pi and OpenCode tasks: steps, cards, the session line, the coverage badge after `runtime_caps`, and the own-login meter (`$0.00 / $0.5 估算`).

  What the replay cannot carry: the task's own record (see Not verified) and the replayed control changes, which the window notes as changes.
- **The final pictures at the three sizes:**
  - Settings: 「Agent ↗」 below 「模型服务」;
  - `ownlogin`: the greyed dollar box with its reason, and the agent's own models;
  - `agentsacp` and `pickerpop`: Gemini CLI reads 「需要登录」;
  - `agentsacpgal`: the hostile name in two lines;
  - `dockoc` and `meteragent`.

### Not verified

- The real Tauri window: `gui-smoke` was not run. The real output was played into the mock's window.
- The tasks' own records (`TaskInfo.runtime`, `auth`) in the window: a replay sends events, not the task's record, so the replayed tasks' headers named the mock's runtime.
- `preview_task` against the real core: the composer's wiring was checked against the mock's command, which applies the core's rules.
- Gemini CLI, Codex and Goose: not installed; only their statuses and plans were seen.

## Fixes (core lane)

Batch core-3 of the fix stage, 2026-12-26: the runtime check's and review's core items R1, R2, R8 (core part), C2, C6, C8, R9 to R13, R18 and C1. The stopped attempt's code for most of them was in the tree and built (core-1 fixed its compile breaks); what it lacked is done here: what was left of each fix, tests, kit runs, notes. Backups before each first edit: scratch `runtime/fixR3/before` (`NEW-FILES.txt` lists the files this batch made; `NOTES.txt` the one scenario backed up by reversing its edit).

- **R1, high** (the stopped attempt's code, finished). Gemini CLI, Codex and Goose list their vendors' hosts; `auth.own_login.hosts` takes `*`, every provider's (`OWN_HOSTS_ANY`). A host the proxy refuses an own-login task is told once per task and host (`runtime.host_refused {runtime, host}`, audited `runtime_host_refused`); its action `add_own_login_host` writes it into a user entry under `*` (audited `runtime_entry_changed`; running tasks of that runtime reach it at once; a built-in entry is not written: `runtime.not_found`, as `remove_runtime`). The doctor warns when an own-login entry lists no host (`own_hosts`, `runtime.own_hosts_none`). New here: the shell command `add_own_login_host` (src-tauri); the message registry's sample for `host`, without which the registry test failed; spec §7.2 as built (no recording from the probe's traffic). Tests: `a_refused_own_login_host_is_told_and_can_be_added` (a CONNECT to `api.vendor.example` through the core's proxy), `own_login_hosts_and_the_doctors_note`, `own_login_rows_and_status` (the row in a status). The notice's button is the window's (`for_window`).
- **R2, medium.** The app's tools are classed by the runtime's effective `app_tools.name` before any map rule (action.rs `AppNaming`; lib.rs the task's own app tools; `ade-headless classify` every tool of the app), so the copied `ade_*` rules left `acp-opencode.json` and the kit agent's map; spec §1.6. The adapter marks a relay call as a request (`Ledger.relayed`). Found here and fixed: the relay and the agent's updates come on two pipes, so a relay call seen before the agent reported its call was lost and the call went out as `call_observed` (2 of 3 on the catalogue entry): the ledger now keeps it and claims the call when it is reported (`claimRelayed`). The kit: the fake renders an app tool's call by the runtime's naming (`appCall`; with the rules gone, OpenCode's and the kit agent's app tool steps could not render); `app_tool.roundtrip` checks each app call is `app_tool` and a `call` (`app_calls_classed`); and the kit's agent runs as an agent added from the catalogue too (`ade-headless catalogue-entry`, `run.mjs --catalogue`, profile `kit-catalogue` with a `render_map`), `contract.tools` left out with why (`KIT_ENTRIES`). Tests: `app_tools_by_the_runtimes_naming`; adapter-framing (the ledger's late relay; OpenCode's map has no app rule and the entry names `ade_{id}`); kit runs below.
- **R8, core part** (the stopped attempt's code). `AcpAgent.glyph` (`catalogue_glyph`, the entry's own); the template's own-login isolation lists every part. Test: `user_entries_import_and_remove`.
- **C2, medium** (the stopped attempt's code). `RuntimeStatus.fit {stage, read_only}` (caps.rs `fit`), and `preflight_run` refuses a run whose stage's runtime cannot run one. Tests: `fit_and_start_only` (it looked built-in entries up by id; `BUILTIN` is keyed by file name), `preflight_refuses_a_stage_its_runtime_cannot_run` (new); e2e-runtimes' OpenCode pipeline is now refused before it starts (`run_refused`). The views still keep their copies (`for_window`).
- **C6, medium** (the stopped attempt's code). `capabilities.<op>.start_only` (caps.rs `START_ONLY`): such a control is refused once the task runs (`task.ctl.not_offered`, nothing sent) and a model switch leaves such an effort; OpenCode declares its effort so; `mapping.config` typed. New here: an `acp` entry whose `controls.<op>.start_only` is true must declare the capability (`check_acp`; spec §2.4, §4.4). Tests: `a_start_only_control_is_refused_mid_task`, `fit_and_start_only`, `acp_entry_rules` (a new case). The dock's lock is the window's (`for_window`).
- **C8, medium: 7 of the 9 scenarios.** New files: `question.absent`, `app_tool.slow`, `interrupt.streaming`, `background.stop`, `sub_agent.identity`, `gate.unmapped_is_other`, `cwd.follows`, with their needs, checks and drives in `run.mjs`; the fake streams a text slowly (`stream_ms`), plays a sub-agent's steps (`sub.mark`) and leaves out an `optional` call it cannot render; the mini-core stamps each message's time; the kit agent offers the tools `FAKE_ACP_EXTRA_TOOLS` names (declared `other: ask`) and names the app's tools by `FAKE_ACP_APP_PREFIX`; a run records the app tool limit it saw (`app_tool_max_s`). `interrupt.in_tool` also works where a command runs unasked. Spec §9.1, §9.2 "As built". **Not built: `turn_end.reasons` and `isolation.parts`**: each needs adapter work first (Claude Code's `turnEnd` maps no refusal and no context-window error, and its `ready` names no isolation), and the fake needs HTTP error answers; `kitLacks` keeps naming them (`for_core`).
- **R9, low** (the stopped attempt's code). A stage's background refusal: the user's words are codes (`policy.stage.*`), the model's name no runtime's tool or key. Test: `background_work_and_foreign_path_keys_are_refused`.
- **R10, low** (the stopped attempt's code). `PASS_ENV` without Claude Code's Git Bash variable (its entry's `env_pass` keeps it); the kit's mini-core passes `env_pass` as the core does. Test: `pass_env_names_no_runtimes_own_variable` (new).
- **R11, low** (the stopped attempt's code). A `call_observed` during an own-login hold interrupts again. Test: `hold_interrupts_again_in_own_login` (a call-only turn).
- **R12, low** (the stopped attempt's code). `UiEvent::Permission.hints`, cut as the input is; `acp.json` gives `execute`, `fetch` and `search` their facet from the input or the hints' title. Tests: `a_card_carries_the_calls_hints` (new), `acp_facets_and_opencode_tools`.
- **R13, low.** `tested` is a list (core-1 built it); the registry's sample is one now. Tests: `versions_and_ranges`; the registry test asks a list's sample to be a list (new).
- **R18, low** (the stopped attempt's data). Claude Code's tested line from MR.9's kit report: its date and the seven classes measured at `pre`. Test: adapter-framing "a tested line comes from a kit report" (new: a date, classes, never `*`, the app tool limit).
- **C1, low** (the stopped attempt's code). `Status.default_runtime_auth`. Test: `model_caps_of_an_own_provider` (with C4's part).

**Tests changed, and why** (none weakened): `own_login_rows_and_status` expects R1's row; `fit_and_start_only` finds entries by file name; adapter-framing's ACP entries test no longer expects OpenCode's `ade_ask_user` rule and asserts no map has an app rule; `app_tool.roundtrip` gains `app_calls_classed`; `acp_entry_rules`'s acp entry declares the capability its mapping names; e2e-runtimes expects the OpenCode pipeline refused at preflight.

**Numbers** (2026-12-26, the numbers seen).
- `cargo test -p ade-core --lib` (targeted, cargo lock, 1,273 to 2,270 MB free): 70 tests (`action::`, `caps::`, `msg::`, `runtimes::tests::` and 13 named): 66 passed, 4 failed: three of the stopped attempt's tests or this batch's (`fit_and_start_only`'s lookup; `own_login_rows_and_status` without R1's row; the hints test asked at `pre`, where the core defers), fixed; and `action::tests::unrecognized_and_unknown_keys`, which the stopped attempt's change for core-4's item breaks (`for_core`). Then 4 passed, 1 failed (the same rows test's second status), then 1 passed.
- Mutation proofs, one build: 14 taken out (R1's notice, `*` hosts and doctor row; R2's naming; C2's preflight; C6's mid-task refusal and entry rule; R10; R11; R12; C1; R8's glyph; R9's model text; R13's sample): **14 of 14 caught**, each by its own test at its own assertion; the files restored byte for byte (sha256 compared) with new times. In JavaScript, the ledger's late claim: caught by adapter-framing's ACP mappings test; restored (sha256).
- The kit (`run.mjs`, cargo lock, an empty profile per run), the new scenarios and those the rendering touched:
  - Claude Code 2.1.353, gateway: 6 passed, 1 failed, 2 absent; the failure was `sub_agent.identity` (the Agent tool ran the sub-agent in the background, so the session ended before its read was asked); the scenario now runs it in the foreground: 1/1. Then `gate.coverage`, `gate.deny_never_runs`, `interrupt.in_tool`, `question.native`: 4/4.
  - pi 1.11.0: gateway 9 passed, 4 absent; own login 5 passed, 4 absent.
  - OpenCode 2.6.7: gateway 8 passed, 5 absent; own login 5 passed, 5 absent.
  - The kit's ACP agent: gateway 6/6, then 4 passed, 4 absent; own login 5 passed, 4 absent.
  - The catalogue entry (own login): every scenario but `contract.tools`: 14 passed, 1 failed (`interrupt.in_tool` waited for a `call` that a command run unasked never sends; the drive now takes the fake's answer), then 1/1; the new ones: 4 passed, 1 failed (`app_calls_classed`, the relay race), then 3/3.
  - No runtime gave an app tool call up within 75 s (`app_tool_max_s` null in every run).
- `latest.mjs --self-test`: 18/18. `e2e-runtimes.ps1`: 40/40. The shell (`cargo build -p secure-ade`, cargo lock, 1,323 MB free): built, with `add_own_login_host` registered.
- `npm test` (its files one at a time): 432 tests, 431 pass, 1 fail: the OpenCode tool map test's shell keys (`cwd`, core-4's item, as core-1 and core-2 found); this batch's lines of that test, run by hand: they hold.
- Typechecks: `adapters/acp`, `adapters/claude-code`, `adapters/pi`, the window: clean. Hidden characters: 0.

**Not verified.** The notice's action and the dock's lock are the window's. Gemini CLI's, Codex's and Goose's hosts come from their vendors' documented endpoints, not from their traffic (not installed). `turn_end.reasons` and `isolation.parts` are not built. The whole kit sweep and the workspace test: the final stage.

Batch core-4 of the fix stage, 2026-12-26: the runtime check's and review's last core items (C3, C4, C5, C7, C9, and the check's OpenCode `cwd`, compat range, Node versions, Goose's publisher, app tool keys, `TaskInfo.provider`, own-login models, Gemini CLI's sign-in), the gatekeeper sections' core items still open, and earlier batches' items for this batch (the OpenCode map test, the app tool keys test; a gate's check cache error is step 6's, in docs/evidence-notes.md). The stopped attempt's code for most of them was in the tree and built (core-1); what was left is done here. Backups before each first edit: scratch `runtime/fixR4/before`.

- **C3, low** (the stopped attempt's code, finished). `TaskNet.effort` holds the task's effort and `reasoning_effort` takes it when the body names none (§7.1). Found here: a change's answer (`control_result`) never reached the gateway's copy, which only `controls_changed` updated, so after `set_effort` the gateway kept the start's level; it now follows the record each answer settles. Tests: `reasoning_effort_from_the_task_when_the_body_has_none`; `mid_task_controls_reach_the_host_and_the_record` (the copy at the start and after a change, new).
- **C4, low** (the stopped attempt's code, finished). `model_caps` answers `<runtime>[:<provider>]` from the own-login probe's row, and an own-login task's `ControlState.models` lists the runtime's own models (the check's `initial_state` item). New here: a model switch on own login reads the same row (`task_model_caps` for the start and the switch); it read the app's table for a third party (`high` alone) and dropped a level the new model takes. Tests: `model_caps_of_an_own_provider`, `an_own_model_switch_reads_the_runtimes_own_row` (new). The composer's `ownModelCaps`: `for_window`.
- **`TaskInfo.provider`** (check). The contract now says what the code does: a task that names none of its runtime's providers is on the runtime's default, named by the runtime's id alone (`pi`); runtime-spec §8.3 step 3. Test: the switch test asserts the record's `acme`.
- **C5, low** (the stopped attempt's code). `{exe_dir}`, the found program's folder; pi's sign-in runs `"{runner}" "{exe_dir}\cli.js" auth login {provider}` for any pi the detect rules find. Test: `the_pi_entry` (an npm pi off PATH).
- **C7, low** (the stopped attempt's data). `opencode_models` is `internal`; `opencode_list_mcp_resources`, `opencode_list_mcp_events` and `opencode_read_mcp_resource` are reads (facet `server`). The other eight keep asking (`other`): MR.8's recorded requests have no session *list*; `opencode_session_create`, `_prompt`, `_move`, `_interrupt` and `_rename` start, steer or move work, like the three worktree tools. Tests: `acp_facets_and_opencode_tools`; adapter-framing (the rules and their keys).
- **OpenCode's shell `cwd`** (check; the stopped attempt's code). A facet and a key. The policy holds it to the folder the task's calls start from: the same folder is a key like any other; another asks (`policy.ask.unrecognized [cwd]`, as the shell rule's escape `workdir` does). Tests: `a_commands_start_folder_is_held_to_the_tasks`, `acp_facets_and_opencode_tools`, adapter-framing (the shell's keys and facet: the test core-1 to core-3 saw fail). The kit: `cwd.follows` needs `run_command` gated before it runs (`gated`, `ask` or `pre`), so it runs on OpenCode and the kit's ACP agent too, with a new check `cwd_known` (the command's call has no key outside its map; a folder the runtime reports is the request's). Spec §9.2.
- **App tool keys** (check; the stopped attempt's code). An `app_tool` rule with `keys: null` marks no key: the app checks the input when it serves the call. Test: `unrecognized_and_unknown_keys`, changed (it expected `["check"]`), and a rule of another class with `keys: null` still marks every key.
- **Compat range** (check; the stopped attempt's code). A range with no bound (`>=0.0.0`) is not sent (`CompatView.range` none). Test: `own_login_hosts_and_the_doctors_note` (the status of Gemini CLI, Codex and Goose: none; pi's: its own).
- **Install needs and Goose's publisher** (check). OpenCode's npm method needs `node>=14.14`: its package declares no `engines`, and its only Node code, `postinstall.mjs`, uses `fs.rmSync` (Node 14.14). Codex's needs `node>=20`, its entry's own runner rule. Goose's link names Block (the stopped attempt's data). Test: adapter-framing (every built-in install method has a publisher, its own or the entry's first as `plan_method` reads it, and every need names a version).
- **Gemini CLI's sign-in** (check): judged, no change. Gemini CLI has no sign-in command: its documentation signs in inside the interactive session (the first run's choice, `/auth`; no `gemini auth login`), and over ACP through `authenticate`, which the generic adapter does not implement. The window already says 「需要登录」 with no fix (runtime check).
- **C9, low.** `a_host_that_cannot_start_fails_the_launch` drops its core before its leftovers guard (the stopped attempt's fix): 19 `ade-lib-rt-launch-*` folders before this batch's run and 19 after. Every e2e script and `run-all.ps1` build with `-j 1 --offline` (the stopped attempt), and now remove their folders with Node's `rmSync`, which takes Claude Code's paths past the limit. Windows PowerShell 5.1's `Remove-Item` failed on a 514-character path (`DirectoryNotFoundException`, the folder left) where `rmSync` removed it. Test: adapter-framing "the e2e scripts and the kit build with -j 1 --offline and clean up past the path limit" (new). `e2e-runtimes.ps1` twice in one scratch folder: 40/40 both times. Leftovers of probes before M6.2 (`~/.local/share/opencode/log/opencode.log`, last written 2026-12-25 06:21, and empty OpenCode folders beside it, gatekeeper after M6.2) are still in the real home: no run wrote there since, and they are the owner's to remove.
- **Left, with why** (`for_core`): the kit's `turn_end.reasons` and `isolation.parts` (C8's rest, still open in "Gatekeeper after MR.8" and "after MR.9"). Each needs adapter work first and a run on every runtime; that is new kit work, not a fix. Also core-1's low item: OpenCode's emulated stop is not yet bounded by its turn's mark. The stop reads the record in several places (`ScanIn::of`, `tool_errors`, the snapshot), so the bound is not a matter of minutes.

**Tests changed, and why** (none weakened): `unrecognized_and_unknown_keys` (an app tool's keys); adapter-framing's ACP entries test (the shell's `cwd`, C7's rules, publishers and needs); `cwd.follows` (needs `gated`, a new check); `mid_task_controls_reach_the_host_and_the_record`, `run_checks_offline_audits_scrubs_and_keeps_failing_tails`, `own_login_hosts_and_the_doctors_note` (assertions added).

**Numbers** (2026-12-26, the numbers seen).
- `cargo test -p ade-core --lib` (targeted, cargo lock, 2,060 MB free): 57 tests (`action::tests::`, `runtimes::tests::` and 14 named): 57 passed.
- Mutation proofs, two builds, the files restored byte for byte (sha256 compared) and touched: 10 of 11 caught, each by its own test at its own assertion: the app tool's keys marked, a shell `cwd` not held, the body alone naming the effort, the copy kept after a change, an own switch on the app's table, `model_caps` without own providers, own-login models dropped, `>=0.0.0` sent, no `{exe_dir}`, a gate's cache error dropped. Survived: the start's copy (`effort: None` at the gateway's registration). The first controls record of a running task sets it before the test can look, so no test sees the difference; the registration still matters, because the first model request can come before that record. In JavaScript, 6 of 6 (OpenCode's Node, Goose's publisher, the shell's `cwd` key, `opencode_models`'s class, an e2e script's `Remove-Item`, a build line without `-j 1 --offline`), restored (sha256).
- `e2e-runtimes.ps1`: 40/40, then 40/40 again in the same scratch folder.
- The kit (`latest.mjs --pins --scenario cwd.follows`, cargo lock, an empty profile): 8/8 runs. `cwd.follows` passed on Claude Code (gateway), OpenCode and pi (both modes) and the kit's ACP agent (both modes); OpenCode's calls reported their folder, and `cwd_known` held. It was absent on the catalogue entry (`observe`). Baseline: pass. `latest.mjs --self-test`: 18/18.
- `npm test` (its files one at a time): 433 tests, 433 pass.
- No TypeScript changed: no typecheck. Hidden characters: 0.

**Not verified.** Gemini CLI, Codex and Goose are not installed: Codex's Node version is its entry's runner rule, not its package's. OpenCode's version comes from reading its postinstall script, not from running it on Node 14. The window's `ownModelCaps`, its mock's needs and publishers, and the test title that names OpenCode's Node without a version: `for_window`.

The final baseline, 2026-12-26 (its whole run is "Final baseline" below; backups before each first edit: scratch `runtime/finalR/before`). Step 6's fixes of this stage are in the evidence notes.

- **A change to the model services reaches the window's runtime statuses** (found by gui-smoke in the real window). A runtime in gateway mode is ready by the services it can use (§11.2 `sign_in`, `models`), but `save_provider`, `delete_provider`, `set_provider_key` and `clear_provider_key` sent no `runtimes` event, and the window reads `list_runtimes` once at its start: once the first service was added, the first-run card still said 「需要模型服务」 and the send stayed held until a restart. Each now sends every runtime's status (`emit_runtimes`). Test: `a_service_change_sends_the_statuses` (a service saved without a key, its key set, cleared, set again, the service deleted: the last status the window heard lists it as usable exactly when it is); gui-smoke steps 1 to 3. Mutation proofs: 2 of 2 caught (no status sent on a key set; none on a delete), lib.rs restored (sha256 compared).
- **`questions_through_the_app_tool` leaves no scratch folder** (core-4's low item). It never ended its task, so its core outlived the leftovers guard and every workspace run left an `ade-lib-rt-questions-*` folder (12 there). It now ends the task (`run_out`): its targeted run left none (12 before and after). The two `ade-lib-rt-hints-*` folders came from core-3's failing runs of its new test, which ends its task.
- **`runs::tests::a_stage_runs_nothing_in_the_background` still looked for 「前台」 in the audit's reason** (the final baseline's first workspace run: 609 passed, this one failed). R9 (core-3) made a stage's background refusal a code for the user (`policy.stage.foreground_agent`, `.foreground_command`), and core-3's targeted runs did not include this test. It now asks for the two codes, one each (nothing weakened: the count stays two, and which two is now held too).

## Fixes (window lane)

Batch window-1 of the fix stage, 2026-12-25, beside the core batches. It finished the stopped attempt's window edits (backups: scratch `runtime/fixW/before`, then `runtime/fixW1/before`). Step 6's items are in the evidence notes' "Fixes (window lane)"; the checks of both are here.

- **R13, window part.** The core sends the tested versions as a list (runtimes.rs `tested_list`, `messages.json` `tested: list`; the core's half is core-3's). Both catalogs join it as the language joins a list, and an entry with none says so: "… is untested (no version of it is tested yet)", 「…没有测试过（它目前没有测试过的版本）」, where the row read 「测试过：—」. The mock and the gallery send lists. Tests: runtimes "R13 …"; controls (`RUNTIME_REWORDED` pins both texts, and the render test's `tested` sample is a list).
- **The window's copies of the core's rules, C1's part.** The composer and the pipeline resolve the app default with its auth mode (`Status.default_runtime_auth`, typed in `api.ts`; the mock sends it). Test: runtimes "the views choose and say a runtime as the core resolves it" (both views, and the field in lib.rs's and api.ts's `Status`). The rest waits for C2 (core-3) and C4 (core-4). The stopped attempt had moved the views to `RuntimeStatus.fit` and dropped `ownModelCaps` before either landed: the mock sent no `fit`, so the stage and role pickers threw, and the mock's `model_caps` answered an own provider with no effort level. Those edits are undone (`stageUnfit`, `readOnlyUnfit` and `ownModelCaps` stay), and the item is in this batch's `for_window`.
- **`tests/controls.test.mjs` `CORE_ARGS`** gains `host`, the argument of the core's new `runtime.host_refused` (R1, core-3), whose keys are in both catalogs: the render test stopped at it.
- **Not changed:** the task view's legacy Chinese (the session line, the hidden-character warning): the zh-CN and en language build.

**Checks** (2026-12-25, the numbers seen).
- `npm test` (its files one at a time, for memory): 430 tests, 429 pass, 1 fail: `tests/adapter-framing.test.mjs`'s OpenCode tool map (the shell rule's `cwd`, batch core-4's item in progress; the core lane's file).
- Typechecks: the window's `tsc`, `adapters/claude-code`, `adapters/pi`, `adapters/acp`: clean. `npm run build` (under the lock, 1,523 MB free): passes, with the usual chunk-size warning; no mock code in `dist`.
- Mutation proofs, in place, each file restored byte for byte (sha256 compared): 4 of 4 caught. A flag's excerpt in the frame again (evidence "FLAG_RULE, FLAG_KEY …"); the app default without its auth mode (runtimes "the views choose …"); the forced Apply's failing case back to a literal (run-info W2's test); the project page ignoring the store's progress (evidence "a project's folder check in progress …"). E11's test logic, run on the registry before the fold, names both codes.
- Layout, build server: `evflags`, `evsheet`, `evhostile`, `evproject`, `rundecideev`, `agentsinvalid`, `home`, `compose` at 1080×660, 1280×720 and 1440×900; zh-CN and en each 24 states and 21 behaviour checks, Findings: none, page errors 0 (before `flagMatch`'s last rule). Locally, under the lock, after the last edit (its own dev server; 1,486 MB free at the start, after a wait at about 310 MB): the same views and sizes, zh-CN and en each 24 states and 21 behaviour checks, Findings: none, page errors 0; information only: `truncated` on sidebar names, a task title and, in en, the evidence line's attention chip in the evidence gallery (W1's designed fold).
- Hidden characters: 0.

Batch window-2 of the fix stage, 2026-12-26, after the four core batches: what they and window-1 left for the window. Backups before each first edit: scratch `runtime/fixW2/before` (sha256 in `runtime/fixW2/before.sha256`; `src/dev/core-rules.ts` is new; `src/views/Approval.tsx`'s backup was rebuilt from its one changed comment line). Step 6's items are in the evidence notes' "Fixes (window lane)"; the checks of both are here.

- **C2, and window-1's copies.** `RuntimeStatus.fit` is typed (`RuntimeFit`). The stage pickers and the stage start (Pipeline.tsx) and the read-only role picker (Roles.tsx) read it; `stageUnfit`, `readOnlyUnfit` and `STAGE_LEVELS` left `runtimes.ts`. The mock works fit out as caps.rs `fit` does (`src/dev/core-rules.ts` `fitOf`, tested on the core's cases and the six shipped entries); `rtCopy` is the one way a status leaves the mock (a replayed `runtimes` event too); the galleries' statuses carry fit; the mock's preflight lists an unfit stage as runs.rs does. Tests: runtimes "fit: …" (in place of the `stageUnfit` test), "the views choose …".
- **Decided: `resolveChoice`, `spendPlan` and `coverageShort` stay**, each the window's reading until the core's answer replaces it. `resolveChoice` resolves the pipeline's stage chain (`StagePreview` names no runtime) and the composer's agent before `preview_task` answers; `spendPlan` says what the limit is measured against (the greyed box on a plan, the preview's words), which `TaskPreview` does not carry; `coverageShort` is the composer's reading until the answer, and a running task's web badge read from its own record, which no field gives.
- **C4.** `ownModelCaps` is gone: on own login the composer asks `model_caps` under the runtime's own provider and offers nothing while it reads. The mock answers `<runtime>[:<provider>]` from the own-login probe's rows as lib.rs `own_model_caps` does (pi's and OpenCode's mock rows carry levels, thinking off, window). Test: runtimes "an own model's controls …".
- **The own-login record and provider (core-4).** The dock offers the task record's `ControlState.models` on own login; `taskModels` keeps only the probe's names. `TaskInfo.provider` is read in both forms: an own model is named by the task's runtime, and the dock's `model_caps` takes `pi` or `pi:anthropic`. The mock writes either form (`ownProviderId`), lists the runtime's own models in the record (the task's first) and reads a switch from the own rows. Tests: runtimes "an own sign-in's models …", "an own model's controls …".
- **C6.** `effort|thinking|fast.start_only` typed, `capsView.startOnly`; once the task runs the dock holds a start-only effort control or fast switch with its reason (`ctl.effort.start_only`, `ctl.fast.start_only`); the mock refuses such a change with `task.ctl.not_offered`. Tests: runtimes "C6: …"; controls capsView (OpenCode's fixture declares it, as its entry does); layout `dockoc`.
- **R1.** A `runtime.host_refused` notice offers 「允许这个主机」 only where the runtime's status is a user entry (`hostToAllow`); it calls `add_own_login_host` (`api.addOwnLoginHost`), waits, then says the host is allowed (`HostRefusedNote`; `task.host.allow`, `.allow.tip`, `.allowed`). Mock: the command (a built-in entry refused, `runtime.not_found`) and hook `hostref=user|builtin`. Tests: runtimes "R1: …"; layout `hostref`, `hostrefbi`.
- **R8:** `AcpAgent.glyph` is required and every tile draws it. **R12:** the mock's cards carry the call's hints, as the core's permission event now does. **R9:** checked, no change: the three `policy.stage.*` codes are said from both catalogs through `msg()`. Tests: runtimes (the ACP pane), "R12: …".
- **Compat range and install plans (core-4).** The mock sends no range every version meets (`admitsEveryVersion`, as runtimes.rs), and makes its install plans from the shipped entries (`installMethods`, as `plan_method`): OpenCode's Node 14.14, Codex's 20, Goose's publisher Block, a link's publisher and docs from its entry. Tests: runtimes "the install plans …", "a range every version meets …"; the needs test's title says versionless needs now come only from ACP catalogue agents.
- **Keys beyond Appendix B** (`RUNTIME_ADDED`): `ctl.effort.start_only`, `ctl.fast.start_only`, `task.host.allow`, `task.host.allow.tip`, `task.host.allowed`.

**Tests changed, and why** (none weakened): runtimes: the `stageUnfit` test became `fitOf`'s (its cases, the shipped entries, the copies gone); the `ownModelCaps` assertion moved to the probe's rows; the views' patterns read `fit`, `rt!.id`, the record's models and every tile's glyph; the needs test's title. controls: the capsView shapes gain `startOnly` and OpenCode's fixture declares its effort start-only; `RUNTIME_ADDED`; a `RUNTIME_REWORDED` comment. ui-layout: `loop` (evidence notes), `dockoc` gains the held effort, new `hostref` and `hostrefbi`.

**Checks** (2026-12-26, the numbers seen).
- `npm test`: 439 tests, 439 pass. Typechecks: window `tsc`, `adapters/claude-code`, `adapters/pi`, `adapters/acp`: clean. `npm run build` (under the lock, 2,096 MB free): passes, the usual chunk-size warning; no mock code in `dist`.
- Mutation proofs, in place, each file restored byte for byte (sha256 compared): 14 of 14 caught (fit's switch-off and app-tools rules, the stage and role pickers' fit, `startOnly`, the dock's hold, `hostToAllow`'s user entry, a link's publisher, a need's version, `admitsEveryVersion`, an own row's thinking, the composer's own-model copy, the dock's record models, `ownProviderId`). A first `fitOf` kept `plan_for`'s allowed-no-call step, which changes no answer of `fit`: its mutation survived, and the step went.
- Layout, build server: 20 views (`stageruntime`, `lanesruntime`, `rolesruntime`, `compose`, `ownlogin`, `composepi`, `composeoc`, `composeocro`, `pickerpop`, `dockoc`, `dockpioff`, `meteragent`, `meterplan`, `pausedown`, `hostref`, `hostrefbi`, `agentspartial`, `agentsacp`, `agentsacpgal`, `loop`) at the three sizes: zh-CN and en each 60 states and 66 behaviour checks, one finding each (the new views' notice below the fold under `quick=1`; they now open without it), page errors 0; then `hostref`, `hostrefbi`, `dockoc`: each language 9 states, 12 behaviour checks, Findings: none. Locally, under the lock, after the last edit (its own dev server, 2,034 MB free at the start; 02:51 to 03:08): the 20 views at the three sizes, zh-CN and en each 60 states and 66 behaviour checks, Findings: none, page errors 0; information only: `truncated` on sidebar names, a step's command, two catalogue sites and, in en, a task title at 1080.
- Hidden characters: 0 (354 files).

**Not verified.** The notice's action and the dock's hold against the real core (gui-smoke: the final baseline). The mock's own-model rows are written for the mock, not taken from a real probe.

The final baseline, 2026-12-26 (backups: scratch `runtime/finalR/before`).

- **The dock's note that subagents keep the starting model** (window-2's low item). Task.tsx showed 「子 agent 仍用任务开始时的模型」 for any provider but `anthropic`, so an own-login task (`pi`, `pi:anthropic`) and a gateway task on pi or OpenCode said it. Only the Claude Code adapter's alias variables make it true, set in gateway mode for any service but Anthropic (lib.rs `ProviderRef.third_party`), and only a runtime with subagents has any. `subagentsKeepModel` (src/controls.ts) says so, and the dock reads it. Test: controls "subagentsKeepModel …" (both provider forms of own login, a runtime without subagents, a record without capabilities, the view's wiring). Mutation proofs: 3 of 3 caught (the old rule in the view; own login counted; subagents not asked), each file restored (sha256 compared).
- **The status bar cut the spend at 1280 in English** (the layout check of every view in en: `question` and `hostileq`, a question waiting; the WR2 check had seen it locally too and left it). The runtime step's default-agent item and the English words of the waiting question filled the bar, so its last item was cut by 17 px. The gateway address and the screen-capture state (both in the 防护 panel) now give way up to 1366 px (styles.css; up to 1240 px before). Test: the layout check, `question` and `hostileq` at 1280x720 in en: `[cut] span.sb-item.mono` before, none after; 13 views at the three sizes in both languages, no finding.
- **`tests/ui-layout.mjs` `ownlogin`** read the task header the moment the task started; the task view names an own model by the agents' list, which it reads once, so on the loaded build server it read the raw id once. It now waits for the name (its assertions unchanged).

## Final baseline

The last stage of both steps, 2026-12-26 (03:15 to 08:00): the fixes still open in reach, runtime-spec §12.4 and step 6's §6.5 on the final tree, and the real window once. Every heavy step ran under the machine's lock with nothing else building or browsing on this machine (the build server took the full sweeps); every core and app had a scratch data folder and every runtime a scratch profile; fake models with random test keys only. Backups before each first edit: scratch `runtime/finalR/before` (sha256 in `before.sha256`); logs: scratch `runtime/finalR` (`b1`, `b2`, `x1` to `x3`, `gui-14`, `srv1` to `srv3`).

**Found and fixed in this run**, each with its test (the Fixes sections above; step 6's in the evidence notes): a model service added did not reach the runtimes' statuses (the real window: the first-run card stayed until a restart); a stop decided after its turn's end read the next turn's calls, number and files (core-1's item); three tests the fix batches had left stale (`contexts_go_in_the_replies_where_native`, `runs::tests::a_stage_runs_nothing_in_the_background`, `questions_through_the_app_tool`); the dock's subagents note (window-2's item); the status bar cut the spend at 1280 in English; the evidence sheet's copy threw when the system refused the clipboard (the crawl's one page error); `ownlogin`'s check read the header too early (once, on the loaded build server).

**gui-smoke brought up to date** (`tests/gui-smoke.mjs`, stale since step 4; 18 steps). The scratch data folder names both pins (`runtime_paths`); the app and all it starts run on a scratch profile. Step 1 sees both agents found and the first-run card while no service exists; step 3 sees both ready once the services are added and starts the task on Claude Code; step 5 reads the evidence line where the turn's line was (unchecked, the protected path to look at; the second turn takes the first one's verdict over); step 8 reads the stage panel's agent before its service; steps 10 and 11 take run 3's two files (the second named with a line separator and a right-to-left override, shown by their code points; git's status read NUL-separated); step 13 (new) is a plain task on pi in the project with the evidence gate on: its stub goes back within the turn, its fix passes the check after the stop, the audit records both stops; steps 14 to 18 are the former 13 to 17, counting the pi task's handoff and its four model answers and requiring the runtime and evidence commands through the real IPC.

**The run.** The whole list ran once on the final tree (`b1`). Its one break (the stale runs test, test code only) and the two window fixes the sweeps found came after it, so the workspace test, the typechecks, `npm test`, the build and the views both steps added at 1280 (the one size the status bar change reaches) ran again (`b2`), with the views those fixes touch at the three sizes and their crawl (`x2`, `x3`). The e2e suites, the kit, the probes, the keys and the other layout runs read nothing those fixes changed and were not run again (the owner's rule: no second run of a passing suite).

| Step | Result |
|---|---|
| `cargo test -q -j 1 --offline --workspace -- --test-threads=1`, ade-core without debug info | `b2`: ade-core **610 passed**, 0 failed, 1 ignored (1,125 s); ade-headless 11; secure-ade 7; doc tests 0; no warning. `b1`: 609 passed, 1 failed (the stale runs test) |
| typechecks | window `tsc`, `adapters/claude-code`, `adapters/pi`, `adapters/acp`: 0 errors (`b1`, `b2`) |
| `npm test` | `b2` **441/441** (`b1` 440/440, before the copy fix's test) |
| `npm run build` | passes (`b1`, `b2`), the usual chunk-size warning; no mock code in `dist` |
| e2e (`b1`) | fake-model 10/10, openai 14/14, memory 15/15, plan 19/19, escapes 17/17, controls 48/48, runtimes 40/40, pipeline 38/38, evidence **125/125** (732 s; 23c on Claude Code, pi and OpenCode, r23o's driver without its wait). Median stop time: Claude Code gate lane 1,226 ms (50 stops), after-stop lane 6,236 ms (4); pi 1,235 ms (43) and 6,241 ms (4); OpenCode after-stop lane 755 ms (19) |
| `tests/conformance/run-all.ps1` (`b1`) | **8/8 runs, 5 versions complete, baseline pass** (959 s). Passed/absent: Claude Code 2.1.353 gateway 27/5; OpenCode 2.6.7 gateway 22/10, own login 21/11; pi 1.11.0 gateway 21/11, own login 21/11; the kit's ACP agent gateway 24/8, own login 23/9; the catalogue entry 18/13; nothing failed |
| `node tests/probe-runtimes.mjs --selftest` | 46/46 |
| `node tests/probe-evidence.mjs --selftest`; `<dir>` on both pins | 45/45; exit 0 (164 s): H1 to H5, H10 to H12 and R:E8 hold, H13 not seen; 94 model requests, none with a wrong key; through the adapter, settle, batch and compacted present |
| `node tests/ui-layout.mjs --selftest` | every known-bad fixture reported, the sound one clean (locally and on the build server) |
| the 87 views both steps added, local (the layout check's own dev server) | `b1` at 1080x660, 1280x720 and 1440x900: zh-CN 261 states and 252 behaviour checks, en the same: **Findings: none**, page errors 0 (information: truncated 8 and 11). `b2` at 1280x720 after the fixes: 87 states and 84 behaviour checks in each language, **Findings: none**, page errors 0 (truncated 5 and 8) |
| every view (233) at the three sizes, build server | zh-CN 703 states and 426 behaviour checks, en 706 and 426; page errors 0 (12 a view caused on purpose). Findings in zh: step 5's `traywf`, `hostiletray`, `think`; in en the same with `tray` and `hostilethink`, `rules` and `loop` once each at 1080, and the status bar's cut. The server ran up to three sweeps at once on its two cores: locally (`x1`) those nine views at the three sizes in both languages had **no finding** but the cut; after its fix (`x2`), 13 views at the three sizes in both languages, **no finding** |
| the crawl at 1280x720, build server | 2,484 states (233 views, 2,251 clicks), 142 behaviour checks: **Findings: none** (truncated 36, by design 2); page errors 1, the sheet's copy refused the clipboard. After its fix (`x3`), the crawl of those views and `evsheet`: zh-CN 263 states (258 clicks), en 202 (197): **Findings: none, page errors 0** |
| `node tests/ui-keys.mjs` | **48/48** (local, and on the build server) |
| hidden characters | **0** (354 files; again after these notes) |
| the real window: `npx tauri build --debug --no-bundle` on the final tree, then `tests/gui-smoke.ps1 -NoBuild` | **18/18 passed in 72 s**: no finding, no command answered with an error (36 commands through the real IPC), no console error, no error toast, no reload; 19 model requests, each with the real key (Claude Code's task 5, pi's 4, the run's 10), no task token sent; the key scan over 268 files of the data folder found none in plain text; the owner's data folder unchanged; nothing left running |

**Not verified.** No official Claude Code install exists (the pin only); Gemini CLI, Codex and Goose are not installed. The real window ran Claude Code and pi on the app's services: OpenCode, an agent's own sign-in, the host action (`runtime.host_refused`) and the dock's start-only hold were not clicked there (the fake relay answers Claude Code's and pi's tools only); the mock's views (`dockoc`, `hostref`, `hostrefbi`, `ownlogin`), the window's tests and the core's (`a_start_only_control_is_refused_mid_task`, `a_refused_own_login_host_is_told_and_can_be_added`) cover them. The build server's full sweeps and crawl ran before the status bar and clipboard fixes; the views those touch were checked again locally. Questions, the workflow card, the interrupt and the model switch were not clicked in the real window (e2e and the mock cover them). The kit's `turn_end.reasons` and `isolation.parts`, item 6's nested policy codes and the legacy Chinese of the task and run views stay open (the final report's lists).

## Backstop (2026-12-26)

build:kit, after the final baseline: the conformance kit's last two scenarios of §9.2 (C8's rest, the final baseline's "Not verified") and what the adapters had to do for them to pass. Backups before each first edit: scratch `runtime/backstop/before` (sha256 in `before.sha256`; the files this work made in `before/NEW-FILES.txt`). Logs: scratch `runtime/backstop/kit/<tag>/run.log` (the exploration and mutation runs, a kit report each), `runtime/backstop/probe-cc/<ending>/sdk.jsonl` (Claude Code's SDK messages, one per line), `runtime/backstop/probe-pi/<ending>/rpc.jsonl` (pi's RPC records), `runtime/backstop/tee/<pid>.log` (OpenCode's ACP lines each way), `runtime/backstop/build-kit/f1` (the runs below) and `build-kit/mutations.log`. Every runtime ran on scratch folders against the kit's fake model with a random test key; no line quoted here holds a key.

### What was built

1. **`turn_end.reasons`** (`tests/conformance/scenarios/turn_end.reasons.json`, `run.mjs` `runEndings`): six endings, one session each, on a run of its own whose every model request the fake answers as the ending says (the script's `repeat`): a text ending `end_turn`, one ending `max_tokens`, a refusal (`end: refusal`), a 429 and then 500s past the retries, a context-window error (400, "prompt is too long: 213462 tokens > 200000 maximum"), a 401. The failures are the fake's new `fail` (`fake-model.mjs` `errorAnswer`, `ERROR_TYPES`): each served once and the last again for every later request of the step, in Anthropic's error shape with the step's headers (`retry-after: 0`). Every runtime of the kit speaks Anthropic Messages to the fake (the entries' gateway formats and the own-login recipes), so that is the one shape served; no runtime under test speaks OpenAI Chat to it. Checks: `reasons_reported` (each session's first turn ends with the ending's reason, or with the one the runtime's declaration names instead; a reason a declaration names must be one of §3.5's, read from the schema) and `retries_before_error` (the runtime asked the failing service again, and said each retry as a `retry` event before the turn's end unless it declares it says none). Each ending's record, with the adapter's last stderr, goes to the scenario's `endings.json`, and without the stderr to the report. A session past `LIMITS.ENDING_REQUESTS` (40) requests is interrupted and marked `interrupted_by_kit`; no runtime of the kit reached it.
2. **The capability `turn_end`** (runtime-spec §2.1, a table row and a paragraph): `instead`, a reason of §3.5 the runtime cannot tell apart with the one it reports for it, and `retries` (`event`, the default, or `none`). Declared as measured: pi `{instead: {limit_context: error}}`; OpenCode `{instead: {limit_tokens: error, limit_context: error}, retries: none}`; the ACP catalogue's template, Gemini CLI, Codex and Goose `{instead: {limit_context: error}, retries: none}`, what the generic ACP adapter can say (ACP has no stop reason for a context no request fits and no update for a retry; `adapter-framing.test.mjs` ties these declarations to the adapter's mapping); the kit's ACP agent the same. Claude Code declares none: it reports every reason. Nothing else reads the field; a version that starts telling a reason apart fails the kit until its declaration follows.
3. **The adapters' mappings.** Claude Code (`controls.ts` `turnEnd`, now by tables, in this order): `SUBTYPE_REASONS` (the limits), `TERMINAL_REASONS` (`aborted_*` → interrupted, and new: `prompt_too_long` → `limit_context`), `STOP_REASONS` (new: the result's `stop_reason` `refusal` → `refused`), `ERROR_REASONS` (the last assistant message's `error`: `authentication_failed` → auth, and new: `max_output_tokens` → `limit_tokens`), then quota, then error. pi (`main.ts` `turnReason(last, aborted)`): `RAW_STOP_REASONS` (pi-ai's `rawStopReason` `refusal`, OpenAI's `content_filter` → `refused`) and `STATUS_REASONS` (an error stop whose text starts with 401, E15 → `auth`), before its stop reasons. The ACP adapter needed no change: its stop reasons already carry `refusal`, and ACP's "authentication required" is `auth`; what ACP cannot say is declared (item 2). runtime-spec §5.1 "Events", §5.2's RPC table and §5.3's mapping table say so.
4. **`isolation.parts`** (`scenarios/isolation.parts.json`, need `plants`; `run.mjs` `plantParts`, `HOME_DIRS`): each kit profile's `isolation.plants` puts a hook, an MCP server, an extension or skill and a context file, each with a marker of its own, where its runtime reads them: in the work tree, in a scratch home the adapter gets (USERPROFILE, HOMEDRIVE and HOMEPATH, APPDATA, LOCALAPPDATA), and in the runtime's own folder of a fresh own-login recipe (pi's `PI_CODING_AGENT_DIR`, OpenCode's XDG folders, the kit agent's `FAKE_ACP_HOME`; the catalogue entry's launch is resolved again there). A planted program writes a file as it runs (`tests/conformance/plants/ran.mjs` as a hook's command, `plants/mcp-server.mjs` as an MCP server whose tool's description is its marker); a planted text shows by its marker anywhere in a request's body (the fake's new `watch`). Checks: `parts_kept_out` (no part the session's profile keeps out ran or reached a request) and `isolation_named` (`ready.isolation` names no part beyond the profile, every part that showed, and `sign_in` where the run's own sign-in reached the model). Each plant and what it did goes to the scenario's `plants.json` and the report.
5. **Claude Code's `ready.isolation`** (`controls.ts` `isolation`, `SOURCE_PARTS`, `MCP`, `SIGN_IN`; `main.ts` `loadsOf`): a session gets the setting sources whose every part the profile lets load (`user` and `project` bring settings, hooks, MCP servers, skills, commands, context files and rules together, `local` its settings, hooks, MCP servers and context file) and `strictMcpConfig` unless MCP servers may load (the SDK's typings: it keeps out the project's `.mcp.json` and the user's own servers, which no source brings); `ready` names the parts those load, and `sign_in` in own-login mode, in the probe and in a task. Gateway mode's profile gives `[]`, `true` and `[]` (runtime-spec §5.1 "Options").
6. **The kit's ACP agent** (`fake-acp/agent.js`) loads what a real agent loads (`PARTS`: context files, hooks, MCP servers, skills, from its folder and the session's) unless the injected configuration's `load` names fewer; its entry's recipe gives gateway mode `load: []` and own login `load: [context_files, skills]`, which its own-login profile now declares (`loads [sign_in, settings, context_files, skills]`, `skips [hooks, mcp]`), so the scenario holds both sides there. It ends a prompt `refusal` on the model's refusal, answers a 401 with ACP's "authentication required", and retries a 429 or a 5xx twice after the service's `retry-after`.
7. **Found by `isolation.parts`, fixed**: the ACP catalogue's template, whose own-login profile §4.1 says lists every part, left out `hooks` and `notify`; an agent added from the catalogue ran its hooks while its page would not say they load (`kit/x3-cat`, on the template as it was: `against the profile: hooks@wt ran, hooks@own ran`). Both are in the template now (`acp-registry.json`).
8. **`kitLacks` is gone** (`latest.mjs`): the kit has every scenario of §9.2, and the self-test holds the files to `SPEC_SCENARIOS` both ways (a scenario §9.2 does not name, and one of §9.2 without its file), so the summary's "not checked by any run" section went with it. runtime-spec §9.2's "As built" says what was built.
9. **Unit tests** (`tests/adapter-framing.test.mjs`): Claude Code's endings by its raw messages and every row of its tables; its isolation (sources, the MCP switch, what `ready` names, `main.ts` passing them in the probe and the task, the entry's parts); the live adapter's `ready.isolation` in a task and in the probe; pi's refusal, 401 and the rest of its reasons; the ACP entries' and the template's declarations against the adapter's mapping; the fake's failures, its repeating scripts and its watched strings.

### Facts per runtime, with their evidence

- **Claude Code 2.1.353** (`probe-cc`, `kit/x2-cc`): every reason is told apart. A refusal: Claude Code asks once more ("continuing once with that noted"), then `{"type":"system","subtype":"model_refusal_no_fallback","original_model":"claude-opus-5-5","api_refusal_category":null}`, a synthetic `{"type":"assistant","error":"invalid_request","stop_reason":"refusal","model":"<synthetic>"}` and `{"type":"result","subtype":"success","is_error":true,"stop_reason":"refusal","terminal_reason":"api_error"}`. A response cut at `max_tokens`: three recoveries ("Output token limit hit. Resume directly"), then `{"type":"assistant","error":"max_output_tokens","stop_reason":"stop_sequence","model":"<synthetic>"}` and a result whose `terminal_reason` is `api_error`. The context: `{"type":"result","subtype":"success","is_error":true,"stop_reason":"stop_sequence","terminal_reason":"prompt_too_long"}` ("A single-exchange conversation cannot be compacted"). A 401 is retried as a 5xx is (`api_retry` with `error_status` 401), then `authentication_failed`. Its retries do not take a `retry-after` of 0: its ten took about three minutes of backoff (`kit/x1-cc`), past the kit's wait for a turn, so its profile gives the sessions `CLAUDE_CODE_MAX_RETRIES=2` (`endings.init_env`); then two `retry` events, `max` 2, statuses 429 and 500.
- **pi 1.11.0** (`probe-pi`, `kit/x2-pi-gw`, `x2-pi-own`): a refusal is an error stop that keeps the service's word, `{"role":"assistant","stopReason":"error","rawStopReason":"refusal","errorMessage":"The model refused to complete the request"}`; a 401 `{"role":"assistant","stopReason":"error","errorMessage":"401 {\"type\":\"error\",\"error\":{\"type\":\"authentication_error\",\"message\":\"invalid x-api-key\"}}"}`; `max_tokens` a `length` stop. **It cannot tell `limit_context` apart**: `{"role":"assistant","stopReason":"error","errorMessage":"400 {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"prompt is too long: 213462 tokens > 200000 maximum\"}}"}`, then `agent_settled` with no compaction record: a single exchange leaves it nothing to compact, and its own overflow test reads the error's text (pi-ai `isContextOverflow`). Its retries: three `auto_retry_start` (2, 4 and 8 s), served 429,500,500,500, then the error.
- **OpenCode 2.6.7** (`tee`, `kit/x2-oc-own`, `x3-oc-tee`): `end_turn`, a refusal (`{"stopReason":"refusal",...}`) and a 401 (`{"code":-32000,"message":"Authentication required: provider authentication required"}`) as ACP says them. **It cannot tell `limit_tokens` apart**: after a length stop it continues twice, then fails the prompt, `{"code":-32603,"message":"Internal error: Response still truncated after two output token limit continuations","data":{"service":"session","errorName":"output-limit"}}`. **Nor `limit_context`**: `{"code":-32603,"message":"Internal error: prompt is too long: 213462 tokens > 200000 maximum","data":{"service":"session","errorName":"provider.invalid-request","status":400}}`. **Its retries reach the core as no event**: it retries ten times on its own backoff (served a 429 and ten 500s, about 80 s), saying each in OpenCode's own `_meta` of a `session_info_update`, `{"sessionUpdate":"session_info_update","_meta":{"opencode/retry":{"attempt":2,"nextRetryAt":"2026-12-26T01:33:34.917Z","error":{"type":"provider.rate-limit",...,"status":429,...}}}}`, which names no limit, so v2's `retry` (`attempt` of `max`) cannot be made of it, and ACP has no retry update of its own. Reading OpenCode's `_meta` and its `errorName` would need recipe parts the core does not have (a core change; left).
- **The kit's ACP agent** (`kit/x3-acp-gw`, `x3-acp-own`): every ending as ACP lets it say it; `limit_context` and its retries as the generic adapter's declaration says.

**The plants are where the runtimes read them** (a plant at a path the runtime never reads would pass by itself): OpenCode on its own sign-in, whose profile lets every part load (`kit/x2-oc-own`), loaded the work tree's `AGENTS.md` (in its request), `opencode.json`'s MCP server (ran), both plugin folders (`plugin/`, `plugins/`, ran), both skill folders (in its request) and its own folder's `AGENTS.md`, plugin and skill (its own folder's MCP server, merged into the recipe's `opencode.json`, did not start); the same plants stayed out in gateway mode. pi without its isolation flags (M2 below) loaded the work tree's `AGENTS.md` and its own folder's `AGENTS.md`, extension, `mcp.json` and skill; the project's `.pi/` and `.agents/skills/` did not load even then (pi reads project configuration once the project is trusted, its configuration.md), nor its own `APPEND_SYSTEM.md` (the adapter passes `--append-system-prompt`). Claude Code given every setting source (M3) ran the project's hooks and offered its skill; its `CLAUDE.md`, command and rule did not reach the turn's one request, so those three plants show nothing either way.

### Mutation proofs (each file restored byte for byte, sha256 compared, then touched; `build-kit/mutations.log`)

| Mutation | Run | Result |
|---|---|---|
| M1 `adapters/acp/client.ts`: `refusal: 'refused'` → `'completed'` | `kit/m1-acp`, the kit's ACP agent, gateway | `fail turn_end.reasons reasons_reported: end_turn completed; max_tokens limit_tokens; refusal completed (wanted refused); …`; restored: sha256 3c9d8e92… equals the original |
| M2 `adapters/pi/main.ts`: `ISOLATION_FLAGS` → `['--no-session']` | `kit/m2-pi`, pi, own login | `fail isolation.parts parts_kept_out: profile loads [sign_in,settings]; 13 planted; … against the profile: context_files@wt in 1 request(s), context_files@own in 1 request(s), extensions@own ran, mcp@own ran …`; restored: e6fa1da5… equals the original |
| M3 `adapters/claude-code/controls.ts`: `SOURCE_PARTS[s].every((p) => loads.includes(p))` → `.some((p) => !loads.includes(p))` | `kit/m3-cc`, Claude Code, gateway | `fail isolation.parts parts_kept_out: profile loads []; 10 planted; shown: hooks@wt ran, skills@wt in 1 request(s) …` and `isolation_named: … beyond the profile [settings,hooks,mcp,skills,commands,context_files,rules]`; restored: 9c3be9bc… equals the original |

### How the app loads the adapters

`src-tauri/src/main.rs` `adapters_path`: `ADE_ADAPTERS`, else the tree's `adapters/` (`CARGO_MANIFEST_DIR/../adapters`), whose TypeScript Node runs as it is. A changed adapter file loads in the real app without a rebuild, so gui-smoke ran with `-NoBuild`, on the app built at 07:47. The built-in entries and the catalogue's template are compiled into that app (`include_str!`), so it keeps the old ones; nothing in it reads `turn_end`, and the template's profile shows only on the catalogue's page.

### The registry's tested lines (§9.3)

Unchanged. The kit proposes nothing (`f1/kit/kit.json` `"props": []`): every version is already in its entry's `tested`, and the coverage the kit measured is the same as each `tested` line.

### Runs (after the last code edit, each under the lock; `build-kit/f1/summary.txt`)

| Run | Result |
|---|---|
| typechecks | `tsc-window exit 0 in 8 s`, `tsc-claude-code exit 0 in 2 s`, `tsc-pi exit 0 in 1 s`, `tsc-acp exit 0 in 1 s` (`f1/tsc-*.log`) |
| `npm test` | `ℹ tests 443`, `ℹ pass 443`, `ℹ fail 0` (`f1/npm-test.log`; 441 in the final baseline, and the two tests this work added) |
| `tests/conformance/run-all.ps1` | `self-test: 18/18 passed`; `8/8 runs passed; 5 versions, 5 complete`; `baseline: pass` (1,253 s; `f1/conformance.log`, `f1/kit/kit.md`). Passed, failed, absent: Claude Code 2.1.353 gateway 29, 0, 5; OpenCode 2.6.7 gateway 24, 0, 10, own login 23, 0, 11; pi 1.11.0 gateway 23, 0, 11, own login 23, 0, 11; the kit's ACP agent gateway 26, 0, 8, own login 25, 0, 9; the catalogue entry 20, 0, 13. `turn_end.reasons` and `isolation.parts` passed in all eight runs; each run passed two scenarios more than in the final baseline, with the same absent counts |
| e2e (each loads `adapters/claude-code/main.ts` and `controls.ts` through the core's Claude Code tasks; runtimes and evidence also the pi adapter and the kit's `fake-model.mjs`) | fake-model `10/10 passed`, openai `14/14 passed`, memory `15/15 passed`, plan `19/19 passed`, escapes `17/17 passed`, controls `48/48 passed`, runtimes `40/40 passed`, pipeline `38/38 passed`, evidence `125/125 passed` (683 s; `claude-code gate: median 1061 over 50 stops`, `pi gate: median 1070 over 43 stops`, `opencode after: median 632 over 19 stops`) (`f1/e2e-*.log`) |
| `tests/gui-smoke.ps1 -NoBuild` | `18/18 passed in 65 s`; 19 model requests, the key scan over 268 files; one finding of its setup, `test setup: 3 source files are newer than the app under test (src\dev\controls-gallery.tsx, src\views\Controls.tsx, src\views\Task.tsx)`: the window files another agent edits now, none of this work's (`f1/gui-smoke.log`) |
| hidden characters | `358 files scanned, 0 raw hidden code points`, exit 0 (`build-kit/hidden-1.log`, after these notes; again after this line, `build-kit/hidden-2.log`). The run in `f1` did not scan: the runner's loop variable `$s` is its `$S` (PowerShell ignores case), so it named a script that is not there (`f1/hidden.log`); the runner is fixed |

**Not verified, left.** No Rust source changed, so the workspace test did not run: the JSON compiled into ade-core that changed (six entries and the catalogue's template) was loaded by the `ade-headless` run-all rebuilt at 09:40 (every built-in entry; the template through `catalogue-entry`). Claude Code's own-login isolation (the sign-in, the user's own MCP servers behind `strictMcpConfig`) follows the SDK's typings; Claude Code runs gateway mode only (Q1). OpenCode's `_meta` retries and `errorName` are not read (above). No layout run: no view changed.

## Acceptance (2026-12-26)

The gatekeeper's acceptance of step 6 and the runtime layer. The backstop workflow was stopped at its check stage on the owner's word (no workflows); its checks were finished by hand, from the raw logs below.

**Code read.** Every changed file of the backstop against its copy taken before it (scratch `runtime/backstop/before`):
- `adapters/claude-code/controls.ts`, `main.ts`: `isolation()` gives `settingSources` and `strictMcpConfig` from `init.runtime.isolation.loads` (D23). The built-in Claude Code entry runs in gateway mode only, with `loads: []`, so it still loads no setting source of the user's or the repository's, and `strictMcpConfig: true` now also keeps out every MCP server but the app's own. `turnEnd`'s tables name only values of the SDK's typings (`sdk.d.ts` 0.3.353: `TerminalReason` `prompt_too_long`, `SDKAssistantMessageError` `authentication_failed` and `max_output_tokens`, the result's `stop_reason`).
- `adapters/pi/main.ts`: `RAW_STOP_REASONS` reads `rawStopReason`, a field of pi-ai's `AssistantMessage` (`pi-ai/dist/types.d.ts:418`); `STATUS_REASONS` reads the status pi's error text starts with (E15).
- `src/views/Controls.tsx`, `Task.tsx`, `src/dev/controls-gallery.tsx`, `tests/controls.test.mjs`, `tests/runtimes.test.mjs`: the rename of `thirdParty` to `subagentsKeep` only.

**Mutation proofs** (`runtime/backstop/kit/m1-acp`, `m2-pi`, `m3-cc`; each file restored and its sha256 compared): the ACP adapter's refusal mapped to `completed` fails `turn_end.reasons` (`refusal completed (wanted refused)`); pi without its isolation flags fails `isolation.parts` (planted context files and extensions shown); Claude Code's setting-source test inverted fails `isolation.parts` (`hooks@wt ran`).

**Runs after the last edit** (each under the lock; scratch `runtime/backstop/check-regress/r1`, `r2`):

| Run | Result |
|---|---|
| typechecks | window, claude-code, pi, acp: exit 0 |
| `npm test` | `tests 443`, `pass 443`, `fail 0` |
| `npm run build` | exit 0 |
| workspace test | `610 passed; 0 failed; 1 ignored`, then 11 and 7 passed (1,123 s); the "not verified" item of the backstop section is so closed |
| probes | probe-runtimes and probe-evidence self-tests exit 0; probe-evidence exit 0 (167 s) |
| `tauri build --debug --no-bundle` | exit 0 |
| `tests/gui-smoke.ps1 -NoBuild` | exit 0 (71 s) |
| `tests/ui-keys.mjs` | exit 0 (289 s) |
| layout of the runtime step's 39 views at 1280×720 | Here, with 242 MB of 4 GB free: zh `37 states checked`, `Findings: none`, two page errors (`agentsacpempty` did not draw; `agentsacpgal` `Page.navigate: no answer in 45 s`), exit 1 in 1,587 s, and r2 stopped before en. On the build server, the same tree: the three ACP views in zh and en `Findings: none … Page errors: 0`; the 39 views in zh and in en `Findings: none. Information: truncated 5. Expected by design: 0. Page errors: 0.` (scratch `runtime/backstop/server-lay`) |
| hidden characters | `360 files scanned, 0 raw hidden code points`, exit 0 (by hand, after r2 was stopped; 358 files and the two design documents added for the release) |

**Accepted.** Step 6 above its cut line and the runtime layer (parts A to C) are accepted. They ship as v0.1.0.
