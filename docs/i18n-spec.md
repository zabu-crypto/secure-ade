# Secure ADE: build spec for two-language support (zh-CN, en)

Root: `C:\Users\Administrator\Documents\ccccc\ade`. First written on 2026-12-22 between 20:20 and 21:10 against: `src/{api,state,runinfo,util,layout,ui,agents,providers,App,main}.ts(x)`, `src/views/Overlays.tsx`, `src/views/Home.tsx` (1–415), `src/views/Pipeline.tsx` (20–210), the text sites of `Task.tsx`, `Plan.tsx`, `Memory.tsx` named below, `src/styles.css` (1–62 and every `content:`, `text-transform`, `word-break` and `:lang` line), `src/dev/mock.ts` (its screenshot hooks); `index.html`, `package.json`, `tsconfig.json`, `vite.config.ts`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json`, the three `Cargo.toml`; `crates/ade-core/src/{audit,roles}.rs` in full, `lib.rs` (types, `Core::start`, providers, projects, `on_host_message`, `permission_request`, `on_host_exit`, `write_handoff`), `policy.rs` (all non-test code), the text-producing parts of `pipeline.rs`, `runs.rs`, `worktree.rs`, `gitsafe.rs`, `changes.rs`, `gateway.rs`, `openai.rs`; `src-tauri/src/main.rs`; `agent-host/main.ts` (`Config`, `translate`, `systemAppend`); `tests/{ui-state,run-info}.test.mjs`, the text assertions of the six `tests/e2e-*.ps1`, the header of `tests/gui-smoke.mjs`; `docs/pipeline-spec.md` (the format model).

**Revised on 2026-12-22 between 21:50 and 22:50 after two adversarial reviews (49 findings: 2 blockers, 32 majors, 15 minors).** Every finding's evidence was checked again before the spec was changed. Read or measured for the revision: the Windows language signals and the installed fonts of this machine (read-only); the fonts that draw each language's text in Chromium 156 (the desktop app's browser pane, canvas only) and in a headless Chrome 159 of my own, through the DevTools method `CSS.getPlatformFontsForNode`; the `Intl` behaviour of Node 26.15 (ICU 78.3, CLDR 48) for every helper of §2.5; the files that are newer than the first draft (`src/numfield.ts`, `src/ui.tsx`, `tests/ui-forms.test.mjs`, `tests/ui-layout.mjs`, `tests/lib/layout-audit.mjs`, `package.json`); `policy.rs` (its `#[cfg(test)]` items), `lib.rs` (`on_host_message`, `save_provider`, `decide_plan`, `resolve_project`), `runs.rs` (`RunStore::open`, `stage_request`), `agent-host/main.ts` (`adeTools`, `systemAppend`), `src/util.tsx`, `src/api.ts` (`reveal`), `Task.tsx`, `Inspector.tsx`, `Chrome.tsx`, `Overlays.tsx`, `Run.tsx` (`Plain`, `Said`, the approach editor); the text assertions of the six end-to-end scripts again; `docs/controls-spec.md` (step 5) §2, §3, §8, §9.4, §10 and every Chinese sentence in its §4 to §6. Every non-test line of the core that holds a Chinese literal was extracted again by script (488 lines at 22:10; they are covered by the 378 codes of Appendix A). I edited this file and nothing else in the project, and ran no cargo, tsc, npm, vite or tauri command. What each finding became is in §0.5.

Code is cited by function name first. Line numbers are as of that hour and will drift (§0.4).

**Refreshed on 2026-12-25, so that the build can start the moment the document-projects build ends (§0.6).** Since this spec was put on hold (2026-12-22, about 23:00), step 5 (task controls), the runtime layer and most of step 6 (evidence over claims) were built, and they brought part of this spec's machinery with them. The refresh rests on two read-only inventories of 2026-12-25, about 12:30: the window's (its literals, catalogs and i18n machinery against §2, §4, §5 and §6) and the core's (its literals, codes and message machinery against §3, §8 and Appendix A). Every section keeps its number, because other specs cite this one as `I§…`. What was built since is marked **Built** with its file; where the tree does it differently, the section says which side wins; new material stands in new subsections at the end of a section (§0.6, §7.5, §11.2). §1.1 and §10 are re-cut for the work that is left, as two lanes. When this spec was written it was "step 6"; step 6 is now evidence over claims (`docs/anti-laziness-spec.md`, cited `S6§…`). This spec's milestones keep their names (6.0, 6.U…, 6.C…, 6.J, 6.L, 6.V, 6.X…), which `docs/hardwiring-audit.md` cites; they are not S6's M6.x or W0 to W4. For the refresh only this file was edited, and no cargo, npm, build, test, browser or network command was run; a byte copy of the version before it (sha256 `E35C71F4…1FE27F`) is in the session's scratch folder, outside the project. **The refresh was reviewed the same day** (two reviews, 43 findings: 9 high, 22 medium, 12 low). Every finding was checked against the tree and this file before anything changed, and §0.7 says what became of each; a byte copy of the version before that revision (sha256 `7B7E3F67…3A04DE`) is in the session's scratch folder too.

**Cut to two languages the same day (§0.8).** After reading the reviewed estimate, the owner decided that only zh-CN and en ship; Japanese, Korean and Spanish are dropped with everything that exists only for them. §0.8 says what was dropped, what stays and why, what of 6.P still makes sense, and the new estimate. Every other section was revised to agree and keeps its number; a milestone or a checklist step that was dropped keeps its name or number as a stub that points to §0.8, so citations still resolve. The review records (§0.5, §0.7's table, the questions of 2026-12-22 in §11 and §11.1) stay as they were written. Only this file was edited, and no cargo, npm, build, test, browser or network command was run (one read-only Node call printed the `Intl` values the revision cites); a byte copy of the version before the cut (sha256 `43D46E06…ED5956`) is in the session's scratch folder; its place in the project is `docs/i18n/archive/i18n-spec-before-two-languages.md` (not copied yet, §0.8).

**The cut was reviewed the same day** (one review, 17 findings, CUT-01 to CUT-17: 1 high, 8 medium, 8 low; §0.8's last table). Every claim was checked before anything changed: in the tree and the other specs by reading the lines it names, in `Intl` by read-only Node calls, and in this file. Every finding held and is applied, several of them in another way or further than proposed, as their rows say. Section numbers are unchanged. Only this file was edited, and no cargo, npm, build, test, browser or network command was run; no byte copy of the version before this revision was made, because the revision could write this file only (that version's sha256 is `2AD711FF…183BA7`).

Words used throughout:
- **catalog**: one language's messages, `src/i18n/locales/<id>.json`. **key**: the name of one message in the catalogs. **template**: a message's text with its placeholders.
- **core message** (`Msg`): what the core hands to a person: a code and named arguments, no sentence. **registry**: the list of all codes, `crates/ade-core/messages.json`.
- **host message** (`HostMsg`): one of the few fixed codes the agent host may send, with its arguments, after the core has checked it.
- **model text**: anything a model reads (system prompt parts, tool descriptions, tool results, denial messages, stage inputs). Always English, written in the core or the host.
- **user content**: what the user typed or saved, model output, paths, commands, code, ids, hashes. Never translated.
- **descriptor** (`Txt`): a key and its parameters as data, made where there is no language (the reducer, the pure run helpers) and turned into text where it is shown.
- **region**: the language tag that numbers and dates follow (`en-GB`), when Windows names one for the language shown; otherwise the language itself.
- **concept**: one thing the product names (a pipeline stage, a rework round, a model turn). The glossary has one term per concept and language.

## 0. Decisions, and what each one fixes

### 0.1 Facts checked in the code that this spec depends on

| # | Fact | Where |
|---|---|---|
| F1 | There is no i18n mechanism and no settings store. The UI's only remembered choice is the Web Storage key `ade.inspector.pinned`, read and written through an injected store (`readPinned`, `writePinned`). The only locale call in the UI is `toLocaleTimeString('zh-CN', …)`. `index.html` has `lang="zh-CN"`. | layout.ts, util.tsx `clock`, index.html |
| F2 | `npm test` is `node --test tests/ui-state.test.mjs tests/run-info.test.mjs tests/ui-forms.test.mjs`, and `npm run test:layout` is `node tests/ui-layout.mjs`. The tests import `../src/layout.ts`, `../src/state.ts`, `../src/runinfo.ts` and `../src/numfield.ts` directly; Node is 26.15 (type stripping built in). Those files have type-only imports. `tsconfig.json` has `moduleResolution: "Bundler"`, `isolatedModules`, `noEmit`, and neither `allowImportingTsExtensions` nor `resolveJsonModule`. TypeScript 5.9.3 is a devDependency. | package.json, tsconfig.json, tests/ |
| F3 | The CSP is `connect-src ipc: http://ipc.localhost` (no `'self'`), `script-src 'self'`, `font-src 'self'`, and `freezePrototype` is true. A catalog cannot be fetched at run time; it can be imported. The webview has no fs or http plugin. | tauri.conf.json, capabilities/default.json |
| F4 | About 35 of the 45 Tauri commands return `Result<_, String>` (the others cannot fail), and the core's own error type is `String` throughout (`?`, `.ok_or("…")`, `.into()`). The UI shows `String(e)` at 43 sites. `Core::start` returns `Result<Arc<Core>, String>` and runs inside the Tauri `setup` hook. | main.rs, lib.rs, src/ |
| F5 | The policy keeps two texts per refusal: `Decision::Deny(String /* for the user, Chinese */, String /* for the model, English */)`; `Decision::Ask(String)` and `policy::claude_code_flag` have only the Chinese one; `escalate` and the shell rule of `decide_in` wrap an ask reason into a new Chinese sentence that goes on after it (`无人值守：{r}，已自动拒绝`, `{zh}，所以这条命令需要审批，…`). `permission_request` sends the Chinese text in `UiEvent::Permission.reason` and `PermissionResolved.reason`, writes it to the audit entry `tool_decision.reason`, and stores it in `AutoDenied.reason` (kept in `run.json`); it joins two reasons with `；`. The same reason is shown alone on the approval card (`Inspector.tsx` `ac-why`, `Task.tsx` `InlineApproval`). | policy.rs, lib.rs, Inspector.tsx, Task.tsx |
| F6 | An audit entry's hash is sha256 over the previous hash, then `seq` and `ts` between bars, then `serde_json::to_vec(event)`, and `audit::verify` re-serializes the parsed event. `serde_json` is built without `preserve_order`, so object keys are sorted both times. `VerifyReport.problem` is an English sentence. | audit.rs, Cargo.lock |
| F7 | Rendered Chinese sentences are stored in `run.json` (`Why::{StartFailed, SetupFailed, VerifyFailed, KeepFailed}.error`, `AutoDenied.reason`, `FlagKind::Sensitive.reason`, refusal sentences inside `apply_conflict` and `Why::ApplyConflict.files`, the name `"git 配置"` inside a list of file names), in `memory.json` (handoff text `"<name>：<request>"`, the project name `"项目"` when a folder has none), and in `tasks/<id>/manifest.yaml` (the stage task name ends with `StageKind::zh()`). `RunStore::open` moves a `run.json` it cannot parse out of the store. | pipeline.rs, runs.rs `try_apply`, `stage_request`, `run_handoff`, `RunStore::open`, worktree.rs `sensitive`, `config_changed`, lib.rs `write_handoff`, `resolve_project` |
| F8 | Four paths hand a sentence written for people to the model: `plan::from_proposal` wraps a `plan::validate` error; `runs.rs` `stage_view` wraps a `worktree` error; `memory_propose` and `plan_propose` pass `Store::put_memory` / `put_plan` errors through. `changes::add_untracked` writes Chinese placeholder lines into the diff that both the UI and the `view_changes` tool return. The tool descriptions print names: built-in role names (Chinese) in `plan_propose` (`'Roles: ' + … ${r.id} (${r.name})`) and every check's name in `run_check` (`${c.id} (${c.name}: ${c.command})`); `memory::suggest_checks` gives suggested checks Chinese names. No prompt part says in which language the model should write. | plan.rs, runs.rs, lib.rs, changes.rs, memory.rs, agent-host/main.ts `adeTools`, `systemAppend` |
| F9 | The host writes two Chinese sentences itself (`translate`: the API retry status and the model error). `on_host_message` forwards every host event to the UI as the host sent it (`UiEvent::Agent { event: ev }`); the core itself writes the events `user` (with `by: "secure-ade"` for a stage's instruction), `memory` and, for a host `fatal`, `error`. The UI draws host notes and the core's own notes with the same markup, and labels a `user` event that says `by: "secure-ade"` as written by Secure ADE. The host `Config` has no language field, and neither `crates/ade-core/src` nor `agent-host/main.ts` contains the words `locale`, `language` or `lang`. | agent-host/main.ts, lib.rs `on_host_message`, runs.rs, Task.tsx `ItemView` |
| F10 | `worktree::conflicts` finds the conflicting files by looking for `error: ` and `patch failed: ` in git's stderr. `GitEnv::command` removes `GIT_*` and `SSH_ASKPASS` and sets three `GIT_*` variables; it sets no `LC_ALL` or `LANG`. | worktree.rs, gitsafe.rs |
| F11 | The reducer stores finished Chinese text in state (`TaskView.current`, note items, `STATE_LABEL`), and four views compare display strings as if they were ids (`Home` `missing`, `PipelineComposer` `blocker`, `Conversation` `task.current`, `AdoptBar`). `compareRows` decides `differs` by comparing two formatted strings and `amountParts` parses numbers back out of one. The live status line is a tool's label with `中` glued on, and the labels are verbs for some tools and nouns for others. | state.ts, runinfo.ts, util.tsx `META`, Home.tsx, Pipeline.tsx, Task.tsx, Compare.tsx |
| F12 | No component is wrapped in `memo`, and `src/` has no error boundary. Tool names come from the model and the host; `toolMeta` looks one up with `META[name]` on a plain object, so a name such as `constructor` yields a prototype member and the render throws. Screenshots of the UI are taken with headless Chrome against the Vite dev server in design mode (`src/dev/mock.ts`), driven by URL parameters (`at`, `sel`, `proj`, `run`, `rv`, `tab`, `open`, `stab`, `pmode`, …). | src/, util.tsx, mock.ts |
| F13 | The bundled Geist files cover Latin, Latin Extended, Cyrillic and Vietnamese; the Latin file also claims U+2000–206F, so `…`, `—` and curly quotes are drawn by Geist inside Chinese text. The font stack names `'Microsoft YaHei UI'` and `'PingFang SC'` for everything else. `.io-label` and `.hud-title` have `text-transform: uppercase` and `letter-spacing: 0.04em`. `tests/ui-state.test.mjs` reads `styles.css` as text and asserts `--fs-micro` is `11px` and that no other size is under 12px. `styles.css` has 27 `justify-content` / `align-content` declarations and three `content:` strings with text (`'“'`, `'”'`, `'建议：'`). | styles.css, node_modules/@fontsource-variable/geist, ui-state.test.mjs |
| F14 | **On this machine every Windows signal says Simplified Chinese.** The user language list (registry `HKCU\Control Panel\International\User Profile`, value `Languages`) is `zh-Hans-CN` alone; the display language is `zh-CN` (`GetUserDefaultUILanguage` 0x0804, `GetUserPreferredUILanguages` `zh-CN`, the only installed display language); the regional format and the system locale are `zh-CN`. `Get-UICulture` prints `en-US` only inside the PowerShell the agent tools start, whose thread language is set to English; that is not a property of the machine. Chromium reports `navigator.languages` as `["zh-CN", "zh-Hans-CN"]` (desktop app) and `["zh-CN", "zh"]` (headless Chrome). What WebView2 reports was not run. | read with PowerShell and Win32 calls, read-only |
| F15 | Built-in roles are made in `roles::builtin()` with a Chinese name and summary and an English prompt; `Role::validate` caps a name at 16 characters and a summary at 80. `StageKind::zh()` feeds five error sentences and the stage task name, and that name is shown: it is the heading of the task view, the crumb, a palette entry and a tooltip. | roles.rs, pipeline.rs, Task.tsx, App.tsx, Overlays.tsx, Chrome.tsx `TaskRow` |
| F16 | **Fonts on this machine.** There is no Yu Gothic and no Meiryo (no `YuGoth*.ttc`, no `meiryo.ttc`; the Windows feature `Language.Fonts.Jpan` is not present); the only Japanese font file is `msgothic.ttc` (MS Gothic, MS PGothic, MS UI Gothic). Malgun Gothic and Microsoft YaHei (UI) are installed. `system-ui` is Microsoft YaHei UI. Microsoft's font list for Windows 10 names Yu Gothic (with Yu Gothic UI), Malgun Gothic, Microsoft YaHei and MS Gothic among the fonts of every desktop image, and Meiryo, Meiryo UI and BIZ UDGothic in the optional feature "Japanese Supplemental Fonts": so a base font can be missing on a real machine. Measured: the first draft's Japanese stack (which ended in `system-ui`) draws Japanese text with Microsoft YaHei UI; a stack that ends in `'MS UI Gothic', sans-serif` draws it with MS UI Gothic; the MS Gothic family is drawn from embedded bitmaps at 12, 13 and 16 px (no anti-aliased pixel) and from outlines at 24 px; `简` is in neither MS Gothic nor Malgun Gothic; `語` in the Chinese stack is drawn by YaHei. `document.fonts.check` answers true for a font that does not exist. `CSS.getPlatformFontsForNode` names the family that draws each glyph of a node and its descendants, in English (`Microsoft YaHei UI`, `MS UI Gothic`, `Malgun Gothic`, `SimSun`), with `isCustomFont` for a bundled font. | registry, `InstalledFontCollection`, C:\Windows\Fonts; canvas in Chromium 156; DevTools protocol in Chrome 159 |
| F17 | **The tree gained three mechanisms after the first draft.** `src/numfield.ts` reads a typed number with the decimal mark of the UI language as a parameter (`readNumber(text, decimal = '.')`; a grouped number is refused, never guessed), and `NumField` (ui.tsx) is the box for every spend cap, turn limit and timeout; no `<input type="number">` is left, by a rule of `tests/ui-forms.test.mjs`. `composing(e)` (ui.tsx) says whether an input method is composing, and the same test requires every handler that acts on Enter, Space or Escape to ask it. `tests/ui-layout.mjs` with `tests/lib/layout-audit.mjs` opens about 55 views of the mock at three sizes over the DevTools protocol, with its own dev server and browser, and reports `spill`, `overlap`, `cut`, `offscreen`, `hscroll`, `squeezed`, `small` (under 11 px, CJK under 12 px) and, as information, `truncated`; it takes `--query` ("for example a language switch"), `--sizes`, `--views`, `--shots`, `--crawl`, `--strict`. | numfield.ts, ui.tsx, tests/ |
| F18 | `policy.rs` has a `#[cfg(test)]` item at column 0 on line 86 (a `thread_local!`) and two `#[cfg(test)]` blocks inside a function, all before the policy code; its test module starts at line 677. Forty code lines with Chinese lie between. `changes.rs` and `runs.rs` have two test modules each. `src-tauri/src/main.rs` uses `#[cfg(all(test, debug_assertions))]`. | policy.rs, changes.rs, runs.rs, main.rs |
| F19 | `Intl` in Node 26.15 and Chromium 156: Spanish has the plural categories `one`, `many`, `other` (`1000000` is `many`); `Intl.Locale(id).getWeekInfo().firstDay` is 1, 7, 7, 7, 1 for zh-CN, en, ja, ko, es; `Intl.DisplayNames` gives every language's name in every language; `RelativeTimeFormat` and `DateTimeFormat` throw on a non-finite value and `ListFormat` on a non-string; the short unit style gives `1 時間5 分`-like spacing when parts are joined by `Intl`, `512 byte`, `1.5 kB`, `5 min. ago`; Chinese comes out without the space this UI writes between a number and its word (`5分钟前`); `es` is Spain (`1,84 $`, `12.345,678`) while `es-MX`, `es-419` and `es-US` give `$1.84`, `12,345.678`. | measured, §2.5 |
| F20 | `reveal()` (api.ts) turns invisible and direction-changing characters into `⟦U+XXXX⟧`; `Revealed` (ui.tsx), `Plain` and `Said` (Run.tsx) apply it to agent and repository text at 34 sites, some of them inside sentences. The core's `one_line` replaces control characters only (`char::is_control`), which does not include U+202E. | api.ts, ui.tsx, Run.tsx, policy.rs |
| F21 | The Chinese text uses one word for several things: `轮` is a rework round and a model turn; `步` / `这一步` / `步骤` is a pipeline stage, a tool call, a model turn and a step of an approach; a stage's task is `阶段任务` in one place and `步骤任务` in another; discard is `放弃` (12) and `丢弃` (4); `提交` is a git commit and a stage handing in its result; `拒绝` is denying a tool call and rejecting a proposal; `工作区` is a run's own copy and git's working tree. | src/, crates/ade-core/src |
| F22 | `docs/controls-spec.md` (step 5, not built) specifies Chinese literals in the core (`Err("…")`, reasons, a sentence field `Controls.failed`, `ControlState.locked`), a pure UI module `src/controls.ts` whose helpers return Chinese or Latin-compact strings (`EFFORT_ZH`, `effortLabel`, `meterText`, `tokens(n)` giving `1.2k`), and about a hundred new Chinese labels. It does not mention languages. | docs/controls-spec.md §2 to §8 |

**Facts that changed by 2026-12-25** (§0.6 has the current state and wins): F1 (the catalog mechanism exists, `src/i18n/` with two catalogs; there is still no settings store, and nothing in the shipped window writes `ade.locale`); F2 (`npm test` runs nine files, package.json:10, and `tsconfig.json` has `allowImportingTsExtensions` and `resolveJsonModule`); F4 (85 commands: 35 return `Result<_, Msg>`, 37 `Result<_, String>`, 13 cannot fail; `err()` is used at 40 sites, `String(e)` at 44); F5 (step 5's ask reasons are code-form strings in the same `String` slots, and `escalate` still wraps them, defect 1 of §0.6.2); F9 (the host is `adapters/`, and host protocol v2 rebuilds every event from known fields, `host.rs` `window_event`); F12 (one error boundary per approval card, Approval.tsx:47-51); F17 (`tests/ui-keys.mjs` was added, and the layout gate has about 226 views); F22 (step 5 was built, with codes and keys from its first commit, §8.3). Since the cut (§0.8), F16 (the Japanese fonts of this machine) and the Japanese, Korean and Spanish parts of F19 are facts a later language would start from; nothing in this build depends on them.

### 0.2 Decisions

| # | Decision | Fixes |
|---|---|---|
| D1 | **The UI owns every sentence a person reads.** One catalog per language under `src/i18n/locales/`, flat keys, string templates in a small owned syntax (parameters, plural, select, a few formats, named slots for rich text). The catalogs are JSON files: data that cannot run. No i18n dependency: the formatter and the helpers are about 600 lines on top of `Intl`, load in Node without a bundler, and cannot be fetched or patched at run time (F3). | no mechanism (F1) |
| D2 | **The core never writes a sentence for a person.** It hands out `Msg { code, args }` in UI events, command errors, returned data and stored records. There is no catalog and no language value in Rust or in the host. The UI renders a `Msg` from the catalog keys `core.<code>`; an unknown code is shown as the code and its arguments. | F4, F5, F7, F9 |
| D3 | **The registry is one file both sides read**: `crates/ade-core/messages.json` lists every code with its argument names and kinds, and a sample value for each. The core checks its own `msg!` calls against it; a UI test checks that every catalog has every code with the same arguments. It is the contract between the UI milestones and the core milestones (Appendix A). After integration a lock file freezes it. | drift between two hand-kept lists |
| D4 | **Model text is separate by type and stays English.** Tool results are `ModelText`; a `Msg` cannot become one. Where one fact goes to both readers the code holds both (the policy's pair, now also plan validation). Model text is never read from a catalog, never built from a `Msg`, and the model never sees a code. No name the UI translates is printed for the model. | F8 |
| D5 | **The audit log stores codes and arguments.** New entries carry `Msg` values where old ones carried sentences. Old entries are never rewritten; `audit::verify` does not look inside events, so one chain holds both shapes. | F5, F6 |
| D6 | **Old records stay readable.** Where a stored field was a sentence, the new field is a `Msg` that also accepts a plain string when read; a string becomes the code `legacy.text` and is shown as it was written, in every language, marked as Chinese text. | F7 |
| D7 | **Display never lives in state or in a comparison.** The reducer and the pure run helpers return descriptors and small unions; views turn them into text at render. A language switch therefore changes everything on screen at once, including old conversation notes, with no restart. | F11 |
| D8 | **The language choice is a UI preference the core never learns.** It is stored in the webview's local storage (`ade.locale`), next to the one other remembered UI choice. On first run the UI takes the first supported language of the Windows user language list, then of the Windows display languages, which the shell reads for it. One function gives "what Windows says" to the first run, to the settings row and to the stored choice `auto`. The first screen and Settings offer the languages by their own names. | F1; "which signal wins" |
| D9 | **A guard exists from the moment there is a right place for a string.** A scan built on the TypeScript parser fails the tests when a literal in any supported script, English UI text, or a sentence glued from translated pieces appears in `src/` outside the catalogs, and when a CJK literal or an English sentence passed as a message argument appears in the core or the host. It is a ratchet that starts for the UI when the catalog exists (6.U1) and for the core when `msg!` exists (6.C1): a file's count may only go down, and it ends at zero. | the next contributor hard-coding again |
| D10 | **Formats go through `Intl`, one helper per kind**: time, relative time, duration, date, number, compact number, percentage, money, size, list. Words come from the language and digits from the region. Every helper has an exact expected string per language in a test. Money is US dollars everywhere with one rule for digits. Plan dates stay ISO in data. A typed number is read with the decimal mark the screen shows. | F1, F17, F19; four money precisions, two duration styles |
| D11 | **Typography follows the language of the element.** Font stack, line breaking and quote marks are chosen by `:lang()` on any element, `<html lang>` is set before first paint and on every switch, and text whose language is known (a language's own name, a stored Chinese sentence) carries its own `lang`. A test reads from the browser which font drew the text. Label columns, tables, chips and the status bar are made to hold the longer language; a development pseudo-language and the layout audit find what does not. | F13, F16; Han unification, clipped labels |
| D12 | **Built-in things are named by id.** Built-in roles, stage kinds, tools, suggested checks and presets are translated by the UI from their ids, through exact tables. The core keeps one fixed English name for a built-in role, and a suggested check is stored with its id as its name, so no translated name reaches a model (F8). What the user created keeps the user's text. | F15 |
| D13 | **Git speaks one language to the core**: `LC_ALL=C` on every core git call, so parsing and stored details do not depend on the machine. | F10 |
| D14 | **Limits have one home.** The numbers the UI repeats today (stage caps, rounds, attempts, budgets, name lengths, check timeouts) come from the core in `Status.limits`, and messages take them as arguments from the same constants. | `50`, `16`, `5 MB` typed inside sentences and again in the UI |
| D15 | **The host can say only what the core lets through.** The core rebuilds a host `status` or `error` event from a fixed code and checked arguments, drops anything else, and refuses the event kinds only the core writes. The UI gives host text its own type and its own visible label. | F9 |
| D16 | **Every value is guarded where it enters a sentence.** A string or list argument of any message has its hidden and direction-changing characters made visible, and is isolated when it holds right-to-left text, in the one function that inserts it. | F20 |
| D17 | **A reviewed sentence is tied to the text that ships.** Each language keeps, per key, a hash of the text that was reviewed and of the source it was reviewed against. A changed security sentence fails the tests until it is reviewed again; any other stale translation is listed and blocks a release. | a translation going stale; an edit after acceptance |
| D18 | **One word per concept, in the source too.** The Chinese source is normalised before it is translated (F21), the glossary is keyed by concept with one term per language, and each language's glossary column is reviewed by a pass that did not write it. | F21 |

**Status on 2026-12-25** (§0.6.1): D1 is built in part (the catalogs, `format.ts`, `fmt.ts`, `params.ts`; no rich text); D2 and D3 for the codes of step 5, the runtime layer and step 6 (122 codes), not for the older core text; D15 differently, by host protocol v2, and the tree wins; D16 in part (`guard.ts`, with `reveal` handed in). D4 to D14, D17 and D18 are not built. All of them still bind. On review (§0.7): D10's money is US dollars for what the SDK reports, and an amount a runtime reports in its own currency goes through `fmt.money` (F6); D2's "no language value in the core" holds for the core's text tables too, which hold every language's words as data and match them without knowing a text's language (F4). Since the cut (§0.8): D11 loses the run-time font notice, which only Japanese needed; D8's menu and first run offer zh-CN and en, from the list a later language joins as data.

### 0.3 Where this spec departs from the orchestrator's rules or from a review fix, and why

1. **The language is stored in the webview's local storage, not in a settings file of the core.** With D2 the core produces no text, so nothing in it needs the language, and a language value that the core can read is one refactor away from a prompt or a policy message that depends on it. Local storage is also read synchronously, so `<html lang>` is right before the first paint. A core-owned file would be needed only to start WebView2 itself in the chosen language (native date picker, context menu, spelling); that is milestone 6.X1 behind the cut line, with its own small file owned by the shell.
2. **"The system's preferred languages" is read by the shell, not taken from `navigator.languages` alone.** What WebView2 reports there depends on its version and start options and was not run. The Windows user language list is the list of which Windows says that apps appear in the first language they support, and it is one registry value. `navigator.languages` stays as the fallback (design mode in a plain browser, or a shell without the command). The orchestrator's note that this machine has an English display language was an artifact of the tool's own PowerShell (F14): here all signals agree, so the case "the list and the display language differ" is tested with injected lists (§4.2) and asked of the owner as a policy question (§11).
3. **The scan for English is stricter than "known English UI words".** After extraction a JSX text node holds no letters at all, so the rule is: no letter in JSX text or in any JSX attribute that is not on a list of non-text attributes. A word list is used only for plain string literals, where identifiers and class names are legitimate.
4. **The flexible-layout pass with the pseudo-language comes before the reviews and the visual pass** (6.U5), so that en, and any later language, lands on a layout that already holds long text. The per-language visual pass is still last (6.V), as asked. (Before the cut of §0.8 it came before the three other languages, which were to land on it.)
5. **Presets stay a data table in `src/providers.ts`** with their notes and group titles in the catalog. A presets file that can be replaced without a rebuild needs a core command to read and validate it; model capabilities and prices are the controls spec's (§8).
6. **The preview goal is a neutral constant, not a flag on `preflight_run`.** A flag changes a command both tracks touch; the constant `'(preview)'` is ASCII, never shown and never stored.
7. **Internal consistency diagnostics are not translated.** The thirteen invariant details of `pipeline.rs` (for example "no such stage") and the stale-event reasons written only to the audit log stay fixed English identifiers; an invariant is shown as a translated sentence that carries the identifier as an argument of the registry kind `id`.
8. **Catalogs are JSON, not TypeScript modules.** The orchestrator asked for "one file per language"; a `.ts` file written by a translator pass is code that runs in the webview with every command in reach and in Node during `npm test`. JSON is data by construction, still gives `keyof typeof` for the key type, and is loaded by Node with a standard import attribute.
9. **No CJK font is bundled.** zh-CN is drawn with Windows' own Microsoft YaHei UI, which this machine has, and a test refuses screenshots taken with a wrong font. The five-language plan needed more for Japanese, whose interface font this machine lacks (F16): a notice in Settings, a bundled font as milestone 6.X3, and the owner's choice between two downloads (Q1 of §11.2). All of it went with Japanese (§0.8).
10. **Direction isolates are added only around a value that holds right-to-left text** (review finding L27 asked for them around every value). The two invisible characters would otherwise sit around every path a user copies out of an error message and into a terminal. Every value still goes through `reveal()`.
11. **6.X1 checks the stored language against a strict pattern, not against a list of ids in Rust** (review finding M15 asked for the list). A second list would break "one catalog file plus one list entry". The pattern admits letters, digits and single hyphens only, so the value cannot end or start a browser switch.
12. **The ratchet starts per track when its mechanism lands, not in 6.0** (the first draft had it in 6.0). Before 6.U1 there is no catalog to move a new string into, and a guard with no right place to go teaches people to silence it.
13. **A project whose folder has no name is named by its path, not left without a name** (review finding L25a asked for an empty name and a UI key). `validate_project` requires a name, and the case cannot be reached through the folder checks; the path is data, which is all the rule needs.

### 0.4 The tree while this was written, and the order with step 5

Three other workflows were editing the tree (a core fix in `crates/` and `agent-host/`, a UI fix in `src/` and `tests/`, the controls spec in `docs/`). `policy.rs` grew from 615 to 1,636 lines during the first sweeps, `lib.rs` to 2,834 by the revision; between the first draft and the revision the UI fix added the number field, the input-method helper and the layout audit (F17), and the core gained three sentences (`save_provider`, `decide_plan`). Rules for the builder:

- **Rerun the extraction on the tree as it is.** The inventories and Appendix A are lists as of 2026-12-22 22:10. Milestone 6.0 runs the scan and adds what is new: every CJK literal the scan reports in the core gets a code by the naming rules of §3.7, every one in `src/` gets a key by the rules of §2.3. Where a function named here has been renamed or split, the tree wins for names and this spec wins for shapes, rules and tests. (On 2026-12-25 the lists are §0.6.2's; 6.0 reruns the scans once the document-projects build has ended.)
- **Build on the mechanisms that are in the tree**: `NumField` and `numfield.ts`, `composing`, `tests/ui-forms.test.mjs`, `tests/ui-layout.mjs`, and since 2026-12-23 `src/i18n/` as step 5 built it, `tests/ui-keys.mjs` and the catalog tests (§0.6.1). This spec extends them and adds no second one beside them.
- **Step 5 (controls) is built wholly before 6.0 or wholly after 6.J, never in between.** The two steps edit the same files. §8.3 says what each sentence, helper and label of `docs/controls-spec.md` becomes under this step, in either order. **It was built first (2026-12-23 and 24), and so were the runtime layer and step 6; the document-projects build comes next, then this build (§0.6.5).**
- **Never edit model text for this step** except the eight places listed in §3.6.

### 0.5 What became of each review finding

"Fixed" names the sections that changed. Two findings were applied with a different mechanism from the one proposed (0.3 items 10 and 11) and one with a different value (0.3 item 13); none was rejected outright.

| Finding | Outcome |
|---|---|
| L1 Japanese drawn with Chinese glyphs, no test notices | Fixed: §5.1 (stacks without `system-ui`, per-language font lists as data, the run-time notice, the rendered-font check), §6.4, §7.4, 6.X3, 0.3 item 9. |
| L2 the display language of this machine is not English | Fixed: F14, §4.2 (injected lists and their tests), §11. |
| L3 "follow Windows" can name another language than the next start uses | Fixed: §2.8, §4.2 (`detect`, the list read on every start), §4.3. |
| L4 Spanish plural categories typed by hand and wrong | Fixed: §1.3, §2.1, §2.5, §2.9, §6.2, §7.2 rule 3. |
| L5 one Chinese word for several concepts; glossary test cannot pass | Fixed: F21, D18, §7.1 (source pass, concepts, derived test). |
| L6 misleading glossary rows; no glossary review | Fixed: §7.1 rows and rules, the glossary review gate in §7.1 and §10. |
| L7 never-translated list wrong; frequent words without a row | Fixed: §7.1. |
| L8 reasons as clause fragments; words after a nested message | Fixed: §3.2, §7.2 rules 5 and 6, §6.2 (lint), Appendix A.5. |
| L9 the live status line glued from a label | Fixed: §2.7 (`tool.<id>.doing`). It came back in the tree as `task.working.tool` and is fixed again by `action.<class>.doing` and `app_tool.<id>.doing` (§0.7 TL-4). |
| L10 and m4 the stage task's name shows an id | Fixed: §2.7 (`taskTitle`), §3.4, §3.8. |
| L11 and M12 typed numbers and the decimal mark | Fixed: §2.1, §2.5 (`decimal`), §2.7, §4.4 item 7, §9.2. |
| L12 helpers give odd text; tests assert fragments | Fixed: §2.5 (rules per language, the table of exact strings), §9.2. |
| L13 no helper for tokens, percentages, timestamps | Fixed: §2.4, §2.5, §8.3. |
| L14 a sixth language is more than one file and one row | Fixed: §1.3, §2.1, §2.2, §2.7 (`names`), §4.3, §9.2 (fixture language). |
| L15 fonts chosen by the root language only | Fixed: §5.1 (`:lang()` on any element, `lang` on names and legacy text), §4.3, §2.6 (`MsgText`). |
| L16 and M10 the reviewer sees a fraction of the text; no context for the translator | Fixed: §6.5 (gallery), §3.2 and §2.1 (samples), §7.2 (context file), §7.3. |
| L17 and M10 nothing detects a stale or edited translation | Fixed: D17, §6.2 (review pins), §7.3, §7.4. |
| L18 glue passes the scan | Fixed: §6.1 rules S5 and S6. |
| L19 the particle and agreement rule is backwards and unchecked | Fixed: §7.2 rule 4, §6.2 (catalog lint). |
| L20 Japanese clause separator; punctuation untested | Fixed: §2.4 (a list of messages is lines), §7.2 table, §6.2 (punctuation lint). |
| L21 Latin American users get Spain's number forms | Fixed: §2.5 (region), §4.2, §4.3, §11. |
| L22 key names are literals | Fixed: §2.3, §2.6 (`keys`), §6.1 allowlist. |
| L23 search ignores accents and other languages | Fixed: §4.4 item 5. |
| L24 and M13 the spec duplicates mechanisms of the tree | Fixed: F17, §4.4, §6.4, §6.5, §9.5, §10. |
| L25 five small hard-coded things | Fixed: §3.4 and 0.3 item 13 (a), §2.4 and Appendix A.9 (b), §6.3 (c), §5.1 (d, e). |
| L26 no rule for the language the model writes in | Fixed: §3.6 row 8, §9.1, §10 (6.J, the app run for real). |
| L27 values can reorder a sentence | Fixed: D16, §2.4, §3.3; with the narrower isolate rule of 0.3 item 10. |
| B1 6.C1 cannot end green | Fixed: §1.1, §3.1, §9.4 (assertions per milestone), §10. |
| M1 the scan skips the policy engine | Fixed: F18, §6.1 scope B, §9.1. |
| M2 the host can show free text as the product's | Fixed: D15, §3.3, §3.4, §3.8, §2.7, §9.1. |
| M3 `reveal()` lost inside messages | Fixed: D16, §2.2 (`data`), §2.4, §2.6. |
| M4 id tables and untrusted ids | Fixed: §2.3 rule 6, §2.6 (`Boundary`), §2.7, §9.2. |
| M5 check names reach the model | Fixed: D12, §3.4, §3.6 row 7, §2.10, §9.1. |
| M6 the ratchet before the mechanism; English in the core | Fixed: D9, §3.1, §6.1, §9.1, §10; 0.3 item 12. |
| M7 the scan's tokenizer | Fixed: §6.1 (TypeScript parser, S2 by default, CSS and Rust rules). |
| M8 select branches untested | Fixed: §2.2, §2.4, §2.9, §6.2. |
| M9 `T` call sites unchecked | Fixed: §2.2, §2.6, §6.2. |
| M11 catalogs are code | Fixed: D1, §2.1, 0.3 item 8. |
| M14 no coordination with the controls spec | Fixed: F22, §0.4, §8 row 1, §8.3, Appendix A.11. |
| M15 6.X1 argument injection | Fixed: §10 (6.X1), with the pattern of 0.3 item 11. |
| m1 literal braces | Fixed: §2.4, §2.10 (Providers.tsx), §6.2. |
| m2 registry arguments not frozen | Fixed: §3.2 (`pending`, the lock file), §9.1. |
| m3 an older build moves newer runs aside | Fixed: §3.5, §9.1, §10. |
| m5 formatters can throw | Fixed: §2.5, §3.3, §9.2. |
| m6 small inconsistencies | Fixed: §1.1, §8, §9.1, §9.5, §10. |

### 0.6 The state on 2026-12-25, and the refreshed plan

**Sources.** Two read-only inventories of 2026-12-25, about 12:30. The window's scanned every `.ts` and `.tsx` file under `src/` with the project's own TypeScript 5.9.3 parser, and the catalogs, against §2, §4, §5 and §6. The core's ran a lexer over `crates/ade-core/src` and `src-tauri/src` that skips comments and every `#[cfg(test)]` and `#[cfg(all(test, …))]` item, and read `adapters/`, against §3, §8 and Appendix A. Neither ran a build or a test. Their scripts and full listings are in the session's scratch folder, outside the project, which a reboot or a cleanup clears; their place in the project is `docs/i18n/archive/inventory/` (not copied yet, §0.8), and 6.P brings the scripts into `tests/i18n/` (§10). Two build lanes were editing the tree while they ran (step 6's core lane in `crates/ade-core`, `adapters` and `src-tauri`; its window lane in `src/**`), so a count in a file they were editing can move by a few. File and line citations are of that hour. Where this section and an older one disagree, this one wins.

#### 0.6.1 What was built since 2026-12-23, and which side wins

Step 5 built the part of this spec it needed (`docs/controls-spec.md` §3.6 T4, cut down by its §11.1 to codes in the core and two JSON catalogs in the window; `docs/controls-notes.md`), and the runtime layer and step 6 extended it. "Tree wins" means that the built shape stays and the section named is revised to it (by a note in that section); "spec wins" means that this build changes the tree to the section.

| Part | Built (file) | Differs from this spec | Ruling |
|---|---|---|---|
| Catalogs (§2.1) | `src/i18n/locales/zh-CN.json`, `en.json`: 886 keys each, flat, one entry a line, the same keys in the same order, none untranslated (tests/controls.test.mjs:836-858) | no other catalog | as specified; since the cut (§0.8) no other catalog is planned, and a later one is a file and a row (§1.3) |
| Locale list (§2.1, §4.1) | `locales.ts:25-59`: two rows of §2.1's shape, `CATALOGS` as Maps, `LOCALE_KEY`, `isLocale`, `readChoice`; added `SOURCE` (zh-CN) and `shownLocale` (zh-CN when nothing or `auto` is stored) | `FALLBACK` is declared and never used; no `matchLocale`, `pickLocale`, `detect`, `regionFor`, `writeChoice`; `LocaleStore` is read-only | tree wins for `SOURCE`; `shownLocale` gives way to `detect` (6.U1b) |
| Types and parameters (§2.2) | `types.ts:9-55` as specified, plus `Shown` (a number a pure module hands on with its format); `params.ts`: 179 entries (params.ts:207) | `ParamKind` lacks `list`, `slot` and select-value arrays; no `SlotNames` | tree wins for `Shown`; the missing kinds come in 6.U1a |
| Message syntax (§2.4) | `format.ts:111-230`: `parse`, `shape`, `formatToParts`, `formatToString`; plural with the exact branches first, select by value or presence; nesting three deep; never throws | no `list` and `and` formats; tags are parsed but not rendered, and a test forbids them (controls.test.mjs:864) | spec wins (6.U1a) |
| Formatting helpers (§2.5) | `fmt.ts:18-44`: `num`, `int`, `usd`, `usdCap`, `size`, `duration`, `elapsed`, `compact` (with fraction digits and rounding down), `percent`, `list`, `plural`; §2.5's cells for these tested in zh-CN and en (controls.test.mjs:648-681) | no `decimal`, `ago`, `clock`, `stamp`, `day`, `dayFull`, `month`, `weekStart`, `and`, `languageName`, `now`; the region is always the language (make.ts:45); 27 `toLocale*`, `toFixed` and `Intl` lines in 17 other files (util.tsx:80 with `'zh-CN'`, controls.ts:538, Run.tsx:936) | tree wins for `compact`'s options; spec wins for the rest (6.U1a, 6.U2) |
| Guard (§2.4) | `guard.ts:10-37`: `makeGuard` (isolates, cut at 20,000), `clip`, `MAX_INSERT` | `reveal` was not moved: it lives in `src/hidden.ts` (hidden.ts:119), with `HIDDEN_RANGES` far wider than §2.4's list (C0 and C1 controls, U+00AD, the Hangul fillers, tags; hidden.ts:13-35), held to the core's `reveal_hidden` by `tests/hidden.test.mjs` and `tests/fixtures/hidden-mirror.json`; `api.ts` re-exports it (api.ts:1156) and react.tsx hands it in (react.tsx:5, 40); no `fold`; no view calls `clip` | tree wins (guard.ts stays import-free; guard step 1 is hidden.ts's `reveal`, handed in unchanged; §0.7 F19); `fold` and the `clip` call sites come in 6.U1a and 6.U3 |
| Core and host text in the window (§3.3) | `core.ts:76-175`: `renderMsg`, `renderHost`, `fallbackText`; added `coreText` and `parseCoreText`, which read the code form `code {json}` out of any string field, and `splitHostText` | no `core.legacy.text`; `RenderCtx` is given no `stageName` (make.ts:51), so a `stage` argument shows its id | tree wins for the code form, which records and audit lines written since step 5 hold (§3.5's addition); spec wins for `stageName` (6.U0) |
| `make.ts` (new; not in §2.6) | `makeI18n(locale)`: a React-free `I18n` with `t`, `tx`, `msg`, `host`, `err`, `keys`, `shown`, `fmt` (make.ts:35) | a key missing in a catalog falls back to the zh-CN template, then to the key (make.ts:40); `keys()` knows `shift`, `alt`, `tab` and `space`, which have no `key.*` entry | tree wins for the file. The fallback chain goes (6.U0): every row `satisfies Catalog`, so a key is never missing, and the owner's rule forbids code for a case that cannot happen. The four key names get keys (6.U1a) |
| React API (§2.6) | `react.tsx:14-43`: `I18nProvider({ locale? })`, `useI18n`, `RoleNames` (provided at App.tsx:273) | no `T`, `MsgText`, `Keys`, `setChoice`, `choice`, `auto`, `region`, `alt`; `<html lang>` is set in an effect after the first paint (react.tsx:28) | spec wins (6.U0, 6.U1) |
| Errors and boundaries (§2.6) | `err()` at 40 sites; one boundary per approval card (Approval.tsx:47-51) | 44 `String(e)` sites; 46 `onError` props typed `(m: string) => void`; no `Boundary` around the four parts | spec wins (6.U0) |
| Key naming (§2.3) | the test's `FIRST` set (controls.test.mjs:810-816) is rule 2's list plus `agent`, `agents`, `coverage`, `isolation`, `doctor`, `install`, `onboard`, `action`, `caps`, `runtime`, `app_tool`, `call`, `approval`, `ev`; a segment after the first may hold `-` (846, 850), for runtime ids (`runtime.claude-code.name`) | rule 1 forbids `-`; rule 5: 146 of the 765 UI keys carry a suffix, none a `.short` | tree wins: §2.3's addition |
| Descriptors (§2.7) | `controls.ts`, `evidence.ts`, `runtimes.ts`, `call.ts` return `Txt` (128, 147, 94 and 29 key literals) | `runinfo.ts` is a hybrid (`Named = {text} \| {tx}`, runinfo.ts:97); `state.ts`, `util.tsx`, `agents.tsx`, `decide.ts`, `providers.ts`, `rules.ts` return Chinese; no `src/ids.ts`; `api.ts` types every core text field `string` (api.ts:304, 342) | spec wins (6.U0 for `api.ts`, 6.U2 for the rest) |
| Tools (§2.7 `TOOLS`, §8 row 12) | the runtime layer names a call by its action class and an app tool by its id (`action.<class>.label` and `.verb`, `app_tool.<id>`), through `src/call.ts`; the 32 `tool.*` keys are gone (controls.test.mjs:719-726) | `TOOLS` and `tool.<id>` are not needed; but the working line glues a label into a progressive frame again, `task.working.tool` 「{tool}中…」 / "{tool} in progress…" (en.json:117, controls.ts:827), with labels that are verbs, nouns and adjectives ("List folder", "Internal"), which L9 had ruled out | tree wins for naming by class; a running form per action class and app tool, `action.<class>.doing` and `app_tool.<id>.doing`, as L9 decided (6.U2; §0.7 TL-4) |
| Language choice (§2.8, §4) | nothing | nothing writes `ade.locale` but the dev mock's `?lang=` (mock.ts:69), so a production build cannot reach English; `index.html` keeps `lang="zh-CN"` | spec wins (6.C0, 6.U1b) |
| Typography (§5) | nothing | one font stack for every language (styles.css:47-48); `content: '建议：'` (styles.css:1812) and the quote marks (1788-1789); `uppercase` on `.io-label` (167), `.hud-title` (224) and `.rt-sec h3` (runtimes.css:90) | spec wins (6.U1b, 6.U4c, 6.U5) |
| Literal guard (§6.1) | four files held by line regexes: Controls.tsx (controls.test.mjs:540-554), Evidence.tsx, evidence.ts and EvidenceRules.tsx (evidence.test.mjs:121-136) | no parser scan and no ratchet: every other file can gain literals | spec wins (6.0, 6.U1a); the regex guards go in 6.J |
| Galleries (§6.5) | three development galleries of scenes, `?gallery=controls\|runtimes\|evidence` with `&lang=` (main.tsx:12-47); the document-projects build adds `?gallery=docs` | no page that renders every key and code by area; `galleryLocale()` accepts only `LOCALES` ids (controls-gallery.tsx:45-48, evidence-gallery.tsx:30-33, runtimes-gallery.tsx:20-23) and the mock stores `?lang=` only then (mock.ts:78), so `lang=en-XA` silently shows another language | tree wins for the scene galleries; the key gallery is a fourth route, `?gallery=keys&area=…` (6.U1a); one development-only `devLocale()` for every gallery and the mock (6.U1a; §0.7 F9) |
| Layout gate (§6.4) | `tests/ui-layout.mjs` (about 226 views, three sizes) runs another language through `--query lang=en` (ui-layout.mjs:14); `tests/ui-keys.mjs` runs per `--langs zh-CN,en` (7, 25) | no `--locales`, no font check, truncated catalog text is only information; the behaviour checks of the gate and `tests/ui-keys.mjs` find controls by their zh-CN or en text: about 110 lines of ui-layout.mjs match a zh-CN-or-en alternation (ui-layout.mjs:539), about 27 match Chinese only (675, 1375), about 12 click or find by Chinese text (1393), and ui-keys.mjs does the same (68, 483) | spec wins (6.U1c for the matchers, 6.U5 for the rest; §0.7 F1); three sizes everywhere (§6.4's addition) |
| Appendix tests (new since 2026-12-23) | controls.test.mjs and evidence.test.mjs (and the document-projects build's `docs.test.mjs`) hold every catalog text of their steps to their specs' appendices, with `REWORDED` and `CORRECTED` lists for deliberate changes (controls.test.mjs:774-809) | the source pass (§7.1) and the reviewer passes (§7.3) change such texts | tree wins until 6.J: each change goes into that test's `REWORDED` with its reason. From 6.J the review pins (D17) hold the texts, and the appendix tests keep their key-set and parameter checks |
| `Msg` (§3.1) | `msg.rs:12-131`: `Arg`, `Msg`, `Res`, `msg!`, `Display` (`code {json}`), `Error`; 134 non-test `msg!` calls in 12 files | no `Repr` or `legacy`, no `ModelText`, no check of argument kinds (msg.rs:156-159); 28 calls flattened with `.to_string()` into `String` slots (policy.rs 17, lib.rs 4, roles.rs 3; gateway.rs, memory.rs, providers.rs, taskctl.rs 1 each), plus `map_err(\|m\| m.to_string())` at lib.rs:1645, 1834, 1946, 2306 | spec wins (6.C0; each C milestone removes the flattenings of its files) |
| Registry (§3.2) | `crates/ade-core/messages.json`: version 1, `samples`, 122 codes (core 115: task 35, policy 30, runtime 25, evidence 14, net 7, role 2, provider 1, run 1; host 7); `pending.added` holds 2 | no `nest`, per-code `sample`, `retired` or lock; 27 core codes have no emitter; the 2 pending codes have no key and stand in `core` as well as in `pending.added` (messages.json:117-118, 137-141), because `Msg::new` finds a code only in `core` or `host` (msg.rs:147-150); `core.runtime.install_exit` has no code (Agents.tsx:583 builds that message itself) | spec wins (6.0, 6.C0); tree wins for keeping a pending code in `core` (§3.2's addition, §0.7 F3) |
| Host text (§3.3, A.10) | host protocol v2: `host::window_event` rebuilds every event from known, clipped fields (host.rs:462-519); `error` and `fatal` carry one of seven `HOST_CODES` (msg.rs:41) and the adapter's own message, shown as the agent's words (lib.rs:2597-2604); unknown kinds are dropped and audited as `host_event_dropped` (lib.rs:2704) | A.10's three codes, `host_event` and `host_event_refused` do not exist; about 19 English messages that the adapters write themselves are shown as the agent's words | tree wins (`docs/host-protocol-v2.md`); the adapters' own fixed messages become host codes (6.C1) |
| UI events (§3.4) | `Notice { msg: Msg }` (lib.rs:171), `Controls.failed: Option<Msg>` (166), `ControlState.locked: Option<Msg>` (controls.rs:688) | `Permission.reason` and `PermissionResolved.reason` mix Chinese sentences and code forms; `TaskState.detail` (Chinese, lib.rs:3159-3161), `RunActivity.text` and the `NetEvent` reasons are `String` | spec wins (6.C1) |
| Commands (§3.4) | 35 of the 85 Tauri commands return `Result<_, Msg>` | 37 return `Result<_, String>`, 13 cannot fail; `Core::start` returns `String` (lib.rs:1126) | spec wins (6.C2a) |
| Code names (§3.7, A.11) | step 5's codes under `task.ctl.*`, `task.perm.*`, `task.question.*`, `task.notice.*`, `task.start.*`, `net.gw.*`; new namespaces `runtime.*` and `evidence.*` | A.11's `ctl.*`, `question.*`, `net.*`: of its 42 rows, 12 exist by name and 30 under step 5's names | tree wins: §3.7's addition and A.11's note |
| Step 5's text (§8.3) | built as codes and keys from its first commit: `effort.<level>` keys, no `Effort::zh` | `Role::validate`, `Provider::validate` and `check_questions` still return `Result<_, String>` holding code forms (roles.rs:159, providers.rs:473, controls.rs:570) | spec wins (6.C2a) |
| Model data (§8 rows 1, 3, 4) | `crates/ade-core/model-table.json` with an overlay in providers.rs, and `model_caps` (main.rs:231); the window's `MODELS` lives on only in development galleries | §8 row 1's interim plan is moot | tree wins |
| Prompts (§3.6 rows 5, 7, 8) | `agent-host/main.ts` is gone (`adapters/claude-code`, `acp`, `pi`, `mcp-relay`, `shared`); the core writes the system text and the app tools' descriptions (`prompt.rs` `system_append`, `app_tools`) | the rows name the old file | tree wins: they apply to `prompt.rs` (§3.6's addition) |
| Language ids in the core (§4.5) | `action.rs:50` `LABEL_LANGS = ["zh-CN", "en"]`: a tool map's `label` must have exactly these two keys (action.rs:1076-1087) | a list of languages in the core: a third language, added as data, would make every user map that labels a tool in it fail | spec wins (6.C0): a label takes any well-formed language tag, at least one; the window shows the language shown, else `en`, else the first |
| Words the core reads in people's text (§8 row 28; added on review) | step 6's `text` tables in `evidence-rules.json` (claims `tests_pass` and `ran`, negations, scaffold words, `count_re` with `个测试`; evidence-rules.json:116-124) and its `stub.zh` and `todo.marker` patterns (28-30, 51), read through `Phrases { en, zh }` under `deny_unknown_fields` (evidence.rs:609-615); the quote marks and sentence ends (`QUOTES`, `ENDS_ALWAYS`, evidence.rs:2560-2563: no «», 『』); the mock's copy `EV_SCAFFOLD` (mock.ts:2781), which decides whether `ev.scaffold.suggest` is offered; the document rules of `project-mode.json` (revision headers, date formats, cover labels, removed words, placeholders, `text_code_pages: [936]`; document-projects-spec.md:388, 424-458) | zh and en, the two languages that ship, under a struct that names them: a third language's words need a Rust change; host.rs:826, a core test, reads exactly the zh-CN and en catalogs | spec wins for the shape (6.C5, cut by §0.8 to the mechanism: tables keyed by tag, holding today's zh and en words; §0.7 F4) |

#### 0.6.2 What is left

**The window** (`src/` without `src/dev` and `src/i18n`): 2,048 user-visible literals outside the catalogs in 26 files, 2,015 Han (1,221 string or template literals, 794 JSX text nodes) and 33 English (27 in JSX text, 6 in `title` or `placeholder`). Not counted: 13 allowlisted values (`A`, `B`, `Secure ADE`); 71 literals made only of Chinese punctuation (glue such as `'、'`, `'：'`, `'（）'`, e.g. runinfo.ts:160-219 and Run.tsx:638; some of them join catalog text, so Chinese marks would show inside English); the two Han strings of `locales.ts` (a language's own name and its font probe, locales.ts:26-27), which are data.

| Area | Literals | Files |
|---|---|---|
| Run view | 715 | Run.tsx 447, runinfo.ts 252, decide.ts 16 |
| Plan | 195 | Plan.tsx |
| Task view | 195 | Task.tsx 108, util.tsx 42, state.ts 24, Approval.tsx 18, call.ts 3 |
| Pipeline composer | 192 | Pipeline.tsx |
| Settings and palette | 172 | Roles.tsx 66, Providers.tsx 61, Overlays.tsx 31, providers.ts 14 |
| Home | 139 | Home.tsx |
| Memory | 84 | Memory.tsx 57, agents.tsx 27 |
| Compare | 75 | Compare.tsx |
| Project | 71 | Project.tsx 59, rules.ts 12 |
| Changes | 63 | Changes.tsx (moved to keys by the document-projects build, its WD.1) |
| App shell | 56 | App.tsx |
| Chrome and sidebar | 43 | Chrome.tsx |
| Inspector | 42 | Inspector.tsx |
| Shared widgets | 6 | ui.tsx |

At zero for literals: Controls.tsx, Agents.tsx, Evidence.tsx, EvidenceRules.tsx, controls.ts, runtimes.ts, evidence.ts. Their format and join lines still break S4 and S5 (§0.7 F6): `new Intl.ListFormat` where `fmt.and` belongs (Agents.tsx:168); `toLocaleTimeString` (Evidence.tsx:479); `resetTime` through `Intl.DateTimeFormat`, with a 12-hour clock in en (controls.ts:496-506, pinned by runtimes.test.mjs:622-637); money in a runtime's own currency through `new Intl.NumberFormat` (Controls.tsx:1600); `toLocaleLowerCase` for a search where `fold` belongs (runtimes.ts:553-554); SVG `toFixed` without its `// not text:` comment (Controls.tsx:884, Evidence.tsx:65 and 640); ` · ` joins of rendered text (Facts.tsx:34, call.ts:223, Controls.tsx:1609). 6.U2 takes them. Plan.tsx, Changes.tsx, Memory.tsx, Chrome.tsx, util.tsx, agents.tsx, providers.ts, decide.ts, rules.ts and ui.tsx call no catalog at all. The 16 files of §2.10 hold 1,640 literals (1,426 on 2026-12-22, by about the same method), the pure modules of 6.U2 390. Model input written as literals: the five `TEMPLATES` prompts (Home.tsx) and the two planner prompts (App.tsx). One sentence has two mechanisms: Controls.tsx shows `common.hidden_chars.tip` through a revealed-text component of its own (Controls.tsx:56-67), while ui.tsx:35, Memory.tsx:17 and Approval.tsx:60 and 111 write the same sentence as literals. The development files hold 728 more (548 Han, 180 English; mock.ts 447, controls-gallery.tsx 151, evidence-gallery.tsx 92, runtimes-gallery.tsx 38), which are not scanned, but the mock's stand-ins for core sentences become codes (§2.10). CSS holds one text (`'建议：'`, styles.css:1812) and two quote marks (1788-1789).

**The core** (the non-test code of `crates/ade-core/src` and `src-tauri/src`): 607 Han string literals on 590 lines in 17 files (on 2026-12-22, 488 lines): runs.rs 113, worktree.rs 113, pipeline.rs 95, lib.rs 94, policy.rs 43, memory.rs 23, plan.rs 21, manifest.rs 21, gitsafe.rs 19, providers.rs 19, roles.rs 18, gateway.rs 12, changes.rs 6, main.rs 6, outside.rs 2, taskctl.rs 1, approval.rs 1; 4 of them reach only the audit. Also 20 glue literals of CJK punctuation (10 `、` joins, 2 `；`, 7 `：` forms, and the separator set of `has_url`). English that reaches a person: 180 sentences, of which runtimes.rs 112 and action.rs 41 are the diagnostics of runtime entry files and tool maps, passed as the `detail` of `runtime.entry_invalid` and `runtime.map_invalid`; then lib.rs 6, checks.rs 6, audit.rs 5 (`VerifyReport.problem`), job.rs 4, gateway.rs 2, main.rs 2, pipeline.rs 1, runs.rs 1; and 17 invariant identifiers shown raw. 70 English diagnostics reach only the audit: evidence.rs 40 (they reach the window once `evidence.rules.invalid` and `.fallback`, registered and never emitted, are emitted), stale-event reasons 25, providers.rs 4, memory.rs 1. The adapters hold no Han and about 19 English messages of their own. Appendix A has 421 rows (379 in A.1 to A.10, where its text says 378; 42 in A.11): 12 exist by name, 30 under step 5's names, 379 are missing; 110 registry codes are not in Appendix A, 80 of them with no counterpart at all (runtime 25, evidence 14, host 7, task 14, policy 15, net 3, `role.max_agents_range`, `provider.wire_invalid`).

**Machinery not built.** In the window: all of §4 (choice, detection, boot, the switch at run time, the language tab, the first-run strip, the palette command); §5 (fonts by `:lang()`, `Clip`, the `.short` forms, the status bar's container); §6.1's scan and ratchet; §6.2's review pins and lints; §6.3's pseudo-language; the key gallery; `src/ids.ts`; `T`, `MsgText`, `Keys`; the date and time helpers. In the core: `Repr` and `legacy`, `ModelText`, the argument-kind check, the registry's `nest`, `sample`, `retired` and lock, `LC_ALL=C` (§3.8), `Status.limits` (§8.2: the window keeps copies at runinfo.ts:29, 34, 455, 458, 530 and Pipeline.tsx:37, 625; limits are typed into sentences at manifest.rs:81-92, 605-606 and providers.rs:478-479; the name limits are still 16 and 80, roles.rs:15-17), `system_languages`, the core's text tables keyed by language (§8 row 28), and the language-independence tests of §9.1.

**Defects of the mixed shape** (each is fixed by the milestone named, not before):
1. `policy::escalate` wraps an ask reason in 「无人值守：{r}，已自动拒绝」 (policy.rs:850, 856), and `permission_request` joins 「{reason}；{doubt}」 (lib.rs:2982). Since step 5 such a reason can be a code form (`policy.ask.other`, `policy.ask.unrecognized`, `policy.ask.no_path`, `policy.skill_off`), and `parseCoreText` reads only a whole string as a code (core.ts:146-157), so the window shows the raw code and its JSON inside a Chinese sentence, in both languages. The same string is stored in `AutoDenied.reason` (run.json) and in the audit's `tool_decision.reason`. Fixed in 6.C1 (`policy.unattended { reason }`, `policy.ask.both { first, second }`, §3.8); what was stored before is shown as written (§3.5's addition).
2. `task.start.job` is registered and has its catalog text, but `start_adapter` returns a Chinese sentence (lib.rs:2338). 6.C1.
3. A start failure is shown in a native dialog before any window or catalog exists (main.rs:588-612 and 736-753; the texts of `take_instance_lock`, lib.rs:960-973, `Core::start`, lib.rs:1127-1169, and `claim_worktrees_dir`, manifest.rs:724-751). §3.4 and §11 item 5 assumed that nothing is shown then. §3.4's addition, Q3 of §11.2; 6.C2a.
4. `LABEL_LANGS` (action.rs:50), above. 6.C0.
5. The core writes an agent `error` event that holds a Chinese sentence (outside.rs:224, sent at lib.rs:3701). 6.C1.

#### 0.6.3 What the document-projects build brings

It was approved on 2026-12-25 and is built next, in two lanes (`docs/document-projects-spec.md` §0.9, §7). For this build:
- **Keys and codes in zh-CN and en only:** 126 core codes (`docs` 62, `plan` 36, `checks` 10, `gate` 8, `change` 8, `roles` 2; its Appendix A, document-projects-spec.md:2134-2270) and 585 UI keys (`doc` 178, `change` 130, `checks` 90, `plan` 82, `changes` 62, `xls` 24, `gate` 6, `role` 5, `status` 4, `project` 2, `memory` 2; its Appendix B, 2271-2901), with the new first segments `doc`, `xls` and `change` (its §3.7). Each catalog goes from 886 keys to about 1,600. 6.P's source pass reads those appendices (§7.5); since the cut (§0.8) no other language translates them.
- **Changes.tsx** (63 literals) moves to keys in its WD.1 (Appendix B.1). **Plan.tsx** (195) and **Project.tsx** (59, with rules.ts 12) keep their literals for this build (its §3.7, line 1277, and R.6 item 6, line 3025); only what it adds to them uses keys. Its window milestones also add keys to **Memory.tsx**, **Roles.tsx**, **Home.tsx** and **Chrome.tsx** (WD.3 to WD.5, its lines 2030, 2039, 2048), which keep their literals (40, 33, 78 and 28 Han lines). Those six windows mix the two languages in `en` until 6.U3 and 6.U4c. No shipped window can show `en` before 6.U1b, so the mix is seen only through the dev mock's `?lang=`, and it ends inside this build: R.6 item 6 needs no change to that build.
- **The plan and gate sentences** of plan.rs and lib.rs become its `plan.*` and `gate.*` codes (MD.6). 17 of its names are also A.4's (11 the same; 5 with arguments renamed, `phase`→`name` and `item`→`title`; 1 with another zh-CN text), and others name A.4's conditions differently (`plan.span.invalid`→`plan.date_invalid`, `plan.too_many_phases`→`plan.phases_max { n }`, `plan.dep_cycle`→`plan.cycle`, `plan.changed`→`gate.plan_changed`). The tree wins: 6.0 drops A.4's rows for the conditions it converted and checks A.4's other rows against what it left.
- **One condition, three codes:** "project not found" would be A.3's `project.not_found`, the pending `evidence.project.unknown` and its `plan.project_unknown`. §3.7's addition settles it.
- **Two built-in roles** (`doc-editor`, `doc-reviewer`) with Chinese names in roles.rs (its line 945), and `role.<id>.*` keys in the window. 6.C4 names all seven built-in roles in English.
- **About 39 new views** in `tests/ui-layout.mjs` (its line 1867), each checked at three sizes in zh-CN and en by its own window rule (its line 1989). This build's gate, in both languages and the pseudo-language, covers them.
- Its export sheets take their sheet names and headers from the window's catalog (its line 1581). The values they write (a record's state, a disposition, a check's result, added, changed, removed or affected) are not covered: the window passes a label for every enumerated value the export writes, as it does for the headers (6.U4c for the window's part, 6.C4 for `change_export`; §0.7 F20).
- Its Word revision author is `{role} (Secure ADE)` with the task's role name (its lines 403, 476), which becomes English in the owner's Chinese documents once 6.C4 names the built-in roles in English: Q7 of §11.2.

#### 0.6.4 Keys and codes the two catalogs must cover

Every key and code since 2026-12-23 was written in zh-CN and en (step 5's choice, `docs/controls-notes.md`, "T4, cut down"), which since the cut (§0.8) are the only two catalogs. The table counts keys per catalog; both hold the same keys.

| Step | Spec | Keys | UI | core | host |
|---|---|---|---|---|---|
| 5 Task controls | controls-spec Appendices A and B, plus the test's `ADDED` (controls.test.mjs:700-718) | 287 | 218 | 66 | 3 |
| Runtime layer | runtime-spec Appendices A and B, plus `RUNTIME_ADDED` (controls.test.mjs:756-764) | 345 | 305 | 36 | 4 |
| 6 Evidence over claims, so far (M6.0, M6.1, W0 to W3) | anti-laziness-spec Appendices A and B | 254 | 242 | 12 | 0 |
| The catalogs on 2026-12-25 (last changed 06:32; by the review of the refresh the window lane had added 7 more UI keys: 893, 772, 114, 7) | | 886 | 765 | 114 | 7 |
| Document projects (approved, not built) | its Appendices A and B | (711) | 585 | 126 | 0 |
| This build's own (an estimate, corrected on review) | §2.10; Appendix A after 6.0's merge | (2,120 to 2,370) | 1,500 to 1,700 | 600 to 650 | about 19 (6.C1) |

The first three rows are exact: each of the 886 keys was given to the first list that holds it, in the order shown, the lists read as the tests read them, and none is left over. Every row of step 6's appendices is in the catalogs already; its remaining milestones (M6.2 to M6.4, M6.6, W4) may add keys beyond them, as step 5 and the runtime layer did, and its two pending codes (`evidence.project.unknown`, `evidence.gate_budget.range`) need theirs. The estimate counts one key per literal of §0.6.2, less the pieces of one sentence that a JSX expression splits and the duplicates `common.*` absorbs, and one code per condition of the core's literals: Appendix A's ratio (378 codes for 488 lines) over the 590 lines of §0.6.2 gives about 457; the English sentences that become codes add about 190 (Q2 of §11.2) and 27 more (lib.rs, checks.rs, audit.rs, job.rs, gateway.rs, main.rs, pipeline.rs, runs.rs); the plan and gate sentences the document-projects build converts take about 30 off. That is about 600 to 650 codes (the refresh said 400 to 550, which left out the English; §0.7 F8). So each catalog ends at about 3,700 to 3,950 keys, about 7,400 to 7,900 texts in the two. This build writes about 2,120 to 2,370 keys in each, the zh-CN and the en text together in the milestone that adds the key, and the reviewer pass of each language reads them all in 6.J (§7.3); the document-projects build writes its 711 in both before this build starts. (Before the cut, ja, ko and es together needed about 11,100 to 11,850 more texts, each translated once and reviewed twice; none is written.)

#### 0.6.5 The order, and what starts earlier

- **The owner's order (2026-12-25):** finish the current work, which is the main workflow (the runtime layer's parts B and C with step 6, run as one workflow), then the document-projects build, then this build. 6.0 starts when 6.P's part before 6.0 is done (its Done-when, §10): with the owner's yes to Q4, that is when the document-projects build's last milestones above its cut line (MD.7, WD.5) are accepted; without it, about 6 hours later, because 6.P's first part starts then (corrected on review of the cut, §0.8, CUT-14). The document-projects build's milestones below that cut line (MD.8 to MD.10, WD.6, WD.7) are not waited for.
- **Nothing below a running build's cut line runs beside this build** (§0.7 F5). Step 6's M6.5 and the document-projects build's MD.8 to MD.10, WD.6 and WD.7 edit files of this build's milestones (M6.5: pipeline.rs, runs.rs, evidence.rs, anti-laziness-spec.md:1811-1813; MD.8: worktree.rs, runs.rs, pipeline.rs, prompt.rs, lib.rs, main.rs; WD.6: Run.tsx, Compare.tsx; WD.7: App.tsx, Overlays.tsx, DocPane.tsx; document-projects-spec.md:2054-2062). Each one lands before 6.0, or runs inside the lane that owns its files and only between named milestones: M6.5 and MD.8 after 6.C3b; WD.6 after 6.U4b; WD.7 after 6.U1b and 6.U3a; MD.9 and MD.10 after 6.C4. Each is keyed in zh-CN and en under §10's rules; §10's "edit only the listed files" binds it as it binds this build's milestones.
- **6.P waits for the owner's yes** (Q4 of §11.2; the default follows the owner's order above and the owner's own words, "if u finish everything now add 多国语言"; §0.7 F12). It touches none of the running builds' files: it writes only new files under `docs/i18n/` and `tests/i18n/`, reads the tree, and runs no build, test suite, browser or download. With a yes, it runs its scripts only between the running lanes' baselines or on the build server, never beside a cargo build or a browser check (cargo ran out of memory twice beside a browser check, evidence-notes.md:313), and every file it writes holds hidden and bidi characters only as escapes and passes the hidden-character scan of `ade/` before it is saved (the running builds' baselines include that scan, runtime-notes.md:167, document-projects-spec.md:1975). Without a yes, its first part (§10's steps 1 to 3 and 5: the scripts, the context file, the samples, element kinds and lint tables, the glossary, the registry draft) runs after the document-projects build and before 6.0, and its source pass beside 6.0 to 6.U1b (§0.8). Its tools, glossary and registry draft enter the build in 6.0, and `docs/i18n/reword.json` enters the catalogs in 6.U1c (§7.5). Since the cut (§0.8) it stages no translation.
- **The build** then runs as two lanes side by side, as steps 5 and 6 ran (§1.1, §10); the translation lane 6.T went with the cut (§0.8). The wall-clock estimate is in §1.1 and §0.8.
- The rulings of §0.6.1 bind the builder as §0.2's decisions do; the owner can overrule any of them.

### 0.7 Reviews of the refresh (2026-12-25)

Two reviews read the refresh the same day: one of the plan against the tree (F1 to F22) and one of the text and the languages (TL-1 to TL-21); 43 findings, 9 high, 22 medium, 12 low. Each claim was checked before anything changed: in the tree by reading the files it names (read-only, with searches and small Node reads of the catalogs and the registry), and in this file. No cargo, npm, build, test, browser or network command was run, and only this file was edited. Two build lanes were editing the tree meanwhile (step 6's core lane in `crates/ade-core`, `adapters` and `src-tauri`; its window lane in `src/**`), so some line numbers had moved by a few, and some counts with them (the catalogs held 893 keys, not 886); `tests/controls.test.mjs` moved by 28 to 42 lines at 14:08, when the window lane added tests to it, and runtimes.test.mjs, ui-state.test.mjs, runtimes.ts, mock.ts and Task.tsx by a few. The citations added on review are as found at about 14:20. Every finding held. Every high and medium one is applied, and every low one too (F13 together with TL-3). Where a fix was applied in another way than the review proposed, the row says how and why. Section numbers are unchanged: the changes stand in the sections named, marked "added", "revised" or "corrected on review", in three new milestones (6.U1c, 6.C5, 6.T2), in §8's new row 28, and in §11.2 (Q4 changed, Q5 widened, Q6 and Q7 new).

| # | Sev. | The finding, as checked | Decision | What changed |
|---|---|---|---|---|
| F1 | high | The gate's behaviour checks and `tests/ui-keys.mjs` find controls by zh-CN or en text: 210 lines of ui-layout.mjs hold Han, about 110 of them a zh-CN-or-en alternation (539), about 27 Chinese only (675, 1375), about 12 clicks by Chinese text (1393); ui-keys.mjs:68, 483. They cannot pass in en-XA, ja, ko or es, and no milestone owned the rewrite. | Applied, split: the helper `say()` in 6.U1a, the rewrite in a new milestone 6.U1c (4 h) right after 6.U1b, not inside 6.U5, so that every later milestone writes its checks with it. | §0.6.1 (layout gate row); §1.1 (6.U1 and new 6.U1c rows, order, estimate); §6.4's addition; §6.6; §9.2's addition; §10 6.U1a and new 6.U1c. |
| F2 | high | Lists that miss what their scope edits or breaks: `String(e)` in Approval.tsx (2), Overlays.tsx (1), RuleCounts.tsx (1), string-typed `onError` props in Approval, Overlays, Evidence and EvidenceRules; the tests pinning them (runtimes.test.mjs:322; run-info.test.mjs:858, 867, 1107; ui-state.test.mjs:789, 866, 1372, 1517); `shownLocale` imported by controls.test.mjs:28 and pinned at 846-862; the presence-only select at 897 and 1048; `.cn-line.bad:not(.zh)` at ui-state.test.mjs:648; `IDS` pinned at 847, `ja` refused at 851 and 857, the appendix comparison at 964-977 (the review's 819, 823, 829, 869, 932 and 1006: the window lane added tests to that file at 14:08). | Applied. §2.5's table goes into `tests/i18n.test.mjs` with all five columns keyed by id (6.U1a); 6.L lists that test only to correct a cell. | §10's rules (every pinning test on the list, found by a search of `tests/` before the milestone); the lists of 6.U0, 6.U1a, 6.U1b, 6.U4c and 6.L; §2.5's addition. |
| F3 | high | A pending code stands in `core` and in `pending.added` (messages.json:117-118, 137-141), as `Msg::new` looks in `core` and `host` only (msg.rs:147-150), and runtimes.test.mjs:668-672 fails a `core` code without keys unless it is pending. So 6.0 (adding codes) ended red, 6.C0 "moved" codes that are in `core` already, and keeping hundreds pending until 6.J left their templates unchecked. | Applied as proposed. | §3.2's addition; §0.6.1 (registry row); §1.1 (lanes, order); §9.2 item 7; §10's rules (`messages.json` shared, the window lane only its `pending`), 6.0 step 8, 6.U0 list and step 14, 6.C0, 6.J step 43. |
| F4 | high | The core reads people's text with zh and en words only: `Phrases { en, zh }` under `deny_unknown_fields` (evidence.rs:609-615), evidence-rules.json:116-124, 28-30 and 51, `QUOTES` without «» and 『』 (2560-2563), the mock's `EV_SCAFFOLD` (mock.ts:2781), and `project-mode.json`'s word lists with `text_code_pages: [936]`; host.rs:826 reads exactly two catalogs. In ja, ko and es the detection does nothing. | Applied, as a new core milestone 6.C5 (3 h) after 6.C4 with 6.T's word lists. Whether an entry matches as words or as phrases is a field of the entry, so the core holds no table of scripts and still knows no language. | §0.6.1 (new row); §0.6.2; §1.1 (6.C5, 6.T); §1.3; §3.6's addition; §3.8's note; §8 row 28; §9.1 and §9.2 additions; §10 6.C1 (host.rs's test), new 6.C5, 6.T step 42, 6.L (the mock reads the core's file). |
| F5 | medium | Milestones below the running builds' cut lines (M6.5; MD.8 to MD.10, WD.6, WD.7) edit this build's files, and §0.6.5 let them come "later" with no order (anti-laziness-spec.md:1811-1813; document-projects-spec.md:2054-2062). | Applied as proposed. | §0.6.5: none runs beside this build; each lands before 6.0 or between named milestones (M6.5 and MD.8 after 6.C3b, WD.6 after 6.U4b, WD.7 after 6.U1b and 6.U3a, MD.9 and MD.10 after 6.C4); 6.C5 waits for M6.5 if it is built. |
| F6 | medium | Files called at zero or keyed from the start break S4 and S5 and were on no list: Agents.tsx:168 `Intl.ListFormat`; Evidence.tsx:479; `resetTime` (controls.ts:496-506, pinned by runtimes.test.mjs:622-637); `toFixed` at Controls.tsx:884 and Evidence.tsx:65, 640; `toLocaleLowerCase` (runtimes.ts:553-554); ` · ` joins (Facts.tsx:34, call.ts:223); money in a runtime's currency (now Controls.tsx:1600, where the review said Task.tsx); the document-projects `{when}` keys. | Applied. `fmt` gains `money`, with `currencyDisplay: 'symbol'` because `narrowSymbol` prints ¥ for both CNY and JPY, and `ahead` for reset times; their cells are what Node 26.15 printed. | §0.6.2; §2.5 (two helpers, their rows, the money rule); §2.10's note; §6.1 S4 (the case functions); §10 6.0 step 9 (the lines listed), 6.U2's list and step 21. |
| F7 | medium | 6.T ended at 6.U5, but 6.U5 and 6.J change and add keys, and 6.L needs nothing stale. | Applied: a new 6.T2 after 6.J (about 4 h, on the critical path); the zh-CN and en reviews may run per area earlier to keep it short. | §1.1 (6.T2 row; 6.L after 6.T2 is clean); §6.6; §7.5's order of work; §10 new 6.T2, 6.J step 47, 6.L. |
| F8 | medium | The estimate was low where it can be measured: §0.6.4's own method gives about 457 + 190 + 27 − 30 core codes, not 400 to 550; run-info.test.mjs has 182 assertion lines with Han (§9.2 said 31) and ui-state 56; 6.U5 had 3 h, 6.J 4 h for two reviews, 6.T 20 agent-hours; 6.T2 was missing; the baseline's time was not stated (ade-core's tests alone 740 s). | Applied, and restated with this review's own additions. | §0.6.4 (600 to 650 codes; 3,700 to 3,950 keys a catalog; 11,100 to 11,850 texts); §1.1 (hours per milestone; the baseline inside them; about 93 h of wall-clock and about 225 agent-hours); §9.2 (the counts). |
| F9 | medium | `galleryLocale()` accepts only `LOCALES` ids (controls-gallery.tsx:45-48, evidence-gallery.tsx:30-33, runtimes-gallery.tsx:20-23), the mock stores `lang` only then (mock.ts:78), and en-XA is not in `LOCALES`: an en-XA gallery shows another language unnoticed. | Applied as proposed. | §0.6.1 (galleries row); §6.3's addition (`devLocale()`); §6.4's addition (the gate asserts `<html lang>`); §10 6.U1a (the galleries and the mock on its list). |
| F10 | medium | The second window lane shares the catalogs, `params.ts`, `samples.ts`, `extraction.md`, the baseline file, ui-layout.mjs and run-info.test.mjs (26 reads of Run.tsx, 8 of Compare.tsx) with the first, on a machine with one browser and one npm build at a time. | Applied by dropping the second lane: it saved about 4 h, and sharing would have cost turns at every `npm test`, build and gate run. | §1.1 (order across the lanes; the estimate). |
| F11 | medium | English diagnostics reach `detail` through variables (runtimes.rs:1139, from check()'s 60 `Err(format!(…))`), the registry says `detail: "str"` (messages.json:88-89), `scan-core.mjs` only reports, and the registry test also reads test modules (lib.rs:6871). | Applied with the review's first option: a registry kind `foreign` and a `Foreign` type built only where foreign text enters the core; the no-sentence rule skips `#[cfg(test)]` items. | §6.1's addition; §3.8's note; §9.1 (`foreign_text_only_from_outside`); §10 6.C2b step 37 and its Done-when. |
| F12 | medium | Q4's default "Yes" went against the owner's order and words ("if u finish everything now add 多国语言"); 6.P's scripts could disturb the running builds on 4 GB; its files fall under their hidden-character scan. | Applied as proposed. | §0.6.5; §1.1 (6.P row, estimate); §10 6.P (when, escapes, the scan before saving, Done-when); §11.2 Q4: wait for the owner's yes. |
| F13 | low | 6.P translated wording that the source pass rewords later. | Applied together with TL-3, which proposes the same with a file the tools read (`reword.json`, with its review in `review-source.md`). | As TL-3. |
| F14 | low | The CSS checks read only styles.css (ui-state.test.mjs:187); there are five stylesheets, and runtimes.css:91 forces capitals. | Applied. | §6.1 scope A; §5.1's addition; §9.2 (every `src/**/*.css`); §10 6.U1b step 20. |
| F15 | low | S5 misses glue through variables and `.map(f).join(sep)` (Controls.tsx:1609, Facts.tsx:34, call.ts:223, runinfo.ts:402, Pipeline.tsx:677). | Applied with one change: the rule fails a join literal that holds a letter or a punctuation mark, so white space, the empty string and the bar pass (the tree's 33 line-break, 28 empty, 14 space and 2 bar joins build lines, class names and comparison keys) and need no callee list. | §6.1 S5; §9.2 (fixture); §10 6.U2 step 21. |
| F16 | low | 6.0 had to report the build server's fonts with a check built in 6.U5, before the app has ja or ko text. | Applied. | §6.4's note; §1.1 (6.0 row); §10 6.0 (`tests/i18n/font-probe.mjs`). |
| F17 | low | A picture per view and language at 6.V's two sizes is about 1.3 GB in `docs/` (2 GB at three); `docs/ui` holds 84 pictures in 42 MB. | Applied with TL-11: `docs/ui/i18n` keeps the views `docs/ui` already pictures, at three sizes, and the contact sheets; the full matrix stays in the gate's `--out` folder. | §6.5's addition; §10 6.V step 51. |
| F18 | low | The mock's sample content stays Chinese in every language (486 lines of mock.ts hold Han). | Applied: a sample set by `lang`, English in 6.U4c, ja, ko and es staged by 6.T and moved in by 6.L. | §2.10 (mock row); §10 6.U4c, 6.T, 6.L. |
| F19 | low | `reveal` lives in `src/hidden.ts` with ranges far wider than §2.4's list, mirrored to the core by `tests/hidden.test.mjs`; `api.ts` re-exports it (api.ts:1156); §2.7's re-export from `guard` would break the mirror. | Applied. | §0.6.1 (guard row); §2.4 (step 1 and its state); §2.7 (`api.ts` keeps `export { reveal } from './hidden'`). |
| F20 | low | Word revision authors (`{role} (Secure ADE)`, English once 6.C4 renames the built-in roles) and the export's values were not covered; §0.6.3 said the sheets follow the language with no core work. | Applied; the author is Q7 with a default (a custom role's name, a built-in role's id). | §0.6.3; §3.8's note; §1.1 (6.C4 row); §10 6.U4c and 6.C4; §11.2 Q7. |
| F21 | low | The folder dialog is Windows' common dialog through `@tauri-apps/plugin-dialog` (Home.tsx:304, Agents.tsx:288 and 805), which 6.X1 cannot change. | Applied. | §4.3 (the hint); §4.4 item 8; §11 item 2. |
| F22 | low | The tree builds keys from registry ids and asks whether a key exists (runtimes.ts:21, 25, 38; 12 template-literal key sites), against §2.3 rule 6, and "no key is unused" would flag keys only data files name. | Applied: a ruling that the tree wins for keys registry data names. | §2.3's addition; §9.2 (`no key is unused`); §10 6.U4c step 27. |
| TL-1 | high | 轮 means the agent's turn in 11 of the 14 zh-CN keys that hold it, the turn limit in 2 and a rework round in 1; the turn limit is also 步 / "steps" (pinned by controls.test.mjs:982); 回合 is used nowhere; §7.1's rows would map every 轮 to round. | Applied as proposed, with Q6 for the owner. | §7.1 (source rows; glossary rows `round`, `turn` and new `model_turn`; the retired 步); §7.5's table; §11.2 Q6; §10 6.P step 4. |
| TL-2 | high | More concepts with two words than §7.5 named: 停下 22 and 停止 12 (both "stop"), 调用 21 and 操作 6, three words for the effort cap, three for gaps, two for the stop checks, 工作区 for git worktrees (zh-CN.json:580, 583), the document projects' 变更记录, 处理结论 ("Decisions") and 位置 ("Place"); false glossary hits in 代码检查, 类型检查, 安装步骤. | Applied with the defaults proposed; Q5 widened. | §7.5 (the table of concepts with two words); §11.2 Q5; §10 6.P steps 3 and 4. |
| TL-3 | high | 6.P translated before the source pass (6.U0 to 6.U4) and before en's review (6.J), so the 80 to 120 keys it rewords would go stale in three languages. | Applied with one change: `reword.json` is applied in 6.U1c, right after the gates read their texts by key, not in 6.U0, where it would break the gates' text matchers that 6.U1c rewrites anyway; until then `staged.mjs` reads it as an overlay, so nothing is stale meanwhile. | §7.5 (order of work); §1.1 (6.P, 6.U1c); §10 6.P steps 2 to 4 and Done-when, 6.U1c. |
| TL-4 | high | The working line glues a label into a progressive frame again: `task.working.tool` 「{tool}中…」 / "{tool} in progress…" (en.json:117, controls.ts:827), with labels that are verbs, nouns and adjectives ("List folder", "Internal"). | Applied as proposed. | §0.5 L9; §0.6.1 (tools row); §2.3's rule 6; §2.7's state; §9.2 item 14; §10 6.U2 step 21. |
| TL-5 | high | Built keys put a label or a fragment into another sentence's grammar: `ev.project.kind_off` ("Tests checks", 代码检查检查), `agents.isolation.none` and `.some` (a list joined in code), `core.task.ctl.busy` and `.not_offered` (one `ctl.op.*` fragment in two frames), `ev.level.why.measured`. | Applied. `FRAMES` lives in `params.ts` only, since the window alone turns such an id into a fragment; the registry gets no new field. | §7.2 rule 4; §2.2's addition (`FRAMES`, list parameters); §2.4 and §2.5 (`or`); §7.2's input note; §10 6.P step 4. |
| TL-6 | medium | 4 of 40 sampled en keys read wrongly, and about 17 more in a full read; quoting is inconsistent (ASCII quotes at en.json:628, 633, 750). Spot-checked: "Ask every time again", "Answers", "for your look", "All {n} of this rule are false alarms", "Agent bookkeeping". | Applied; a product name (`runtime`, `provider`, `model`) stands bare in en, since "the agent “Claude Code”" reads wrongly. | §6.2's addition; §7.2's table (names as a rule); §10 6.P step 4. |
| TL-7 | medium | `number` cannot tell a count from a value, and the singular test looks only for "1 <word>s" and exempts "times" (controls.test.mjs:985-1005): en ships "1 background wake-ups held", "Sent back 1 times". | Applied. | §2.2's addition (`count`); §6.2's addition; §10 6.U1a, 6.P step 4. |
| TL-8 | medium | zh-CN's `unitGap` is U+0020 (locales.ts:26); templates type `{n}%` (en.json:84, 309, 652, 844); an exit code is grouped (format.ts:185); the zh-CN no-break-space test goes by names (controls.test.mjs:1008-1011); es month headings are lower case; no ja or ko spacing lint. | Applied as proposed. | §2.1's note; §2.2's addition (`int`); §2.5 (cells with ⍽, capital months, notes); §6.2's addition; §7.2's table; §10 6.U1a step 15. |
| TL-9 | medium | Clock times and dates sit after words whose preposition depends on their shape ("resets {resets}", en.json:309, 611; `ev.sheet.when`, 701), as preformatted strings, with a 12-hour en clock (controls.ts:496-506). | Applied as proposed. | §7.2 rule 6; §2.2's addition (`time`); §2.4 (time formats); §2.5 (`ahead`); §6.2's addition; §10 6.U2 step 21. |
| TL-10 | medium | R5 lets buttons wrap as a row, which breaks a segmented control (`.seg`, styles.css:321-324: the rules table's modes, `ev.rel.*`, `ev.level.*`, `ctl.thinking.*`); §5.4 knows only the selectors of 2026-12-22; 625 of the 772 UI keys have no suffix. | Applied as proposed. | §5.2 (R8); §5.3's note (`elements.json`); §5.4 (five rows); §6.4's addition (`wrapped`); §10 6.P step 2, 6.0 step 9, 6.U5. |
| TL-11 | medium | 6.V's pictures skipped 1080×660, §7.3 said "both sizes", the crawl had no size, and no review by eye was defined, while the owner accepts UI by sweep, crawl and eyes at three sizes. | Applied as proposed, with F17's limit on what `docs/` keeps. | §6.5's addition (three sizes, the crawl, the contact sheets of about 30 panel states); §7.3; §1.1 (6.V); §10 6.V steps 50, 51 and Done-when. |
| TL-12 | medium | en-XA pads 40 %, far below Spanish for short labels, and models nothing of CJK, so ja and ko layout waited for 6.L. | Applied as proposed. | §6.3's addition (length bands; `ja-XS`, `ko-XS`, `es-XS` in development); §2.1's note; §6.6; §10 6.U5. |
| TL-13 | medium | 17 numeric weights in 204 declarations, tuned for Geist; YaHei UI and Malgun Gothic have Regular and Bold only, Yu Gothic UI a Semibold too, so every weight above 500 is Bold in zh and ko. | Applied, with a fourth token for normal text. The change to the accepted zh-CN look goes to the owner as before-and-after pictures. | §5.1's addition; §9.2 (no numeric weight outside the tokens); §10 6.U5; §11.2's open items. |
| TL-14 | medium | 6.P's translators had no UI samples and no gallery: a bare `{parts}`. | Applied as proposed. | §7.2's note; §10 6.P step 2 (`samples.json`), 6.U1a step 16. |
| TL-15 | medium | Five templates type the path 设置 → 模型服务 → 能力与价格 (zh-CN.json:13, 14, 35, 49, 58) and one quotes 「能力与价格」, while the tab's label is a literal (Overlays.tsx:66). | Applied; the tab labels are keyed in 6.U1b, which edits that tab list for the language tab anyway, earlier than the review's 6.U3a. | §4.3's note; §7.5's notes (UI names); §6.2's addition; §10 6.U1b step 19. |
| TL-16 | medium | The glossary pass would meet natural words that collide with other rows (es "pruebas", ko 반려), Spanish words that split by region, and the owner's standards terms. | Applied. Where the pass cannot read the Japanese or Korean edition of a standard offline, it marks the term and the owner is told in 6.L. | §7.5's notes; §6.2's addition (a word per row); §11.2's open items. |
| TL-17 | medium | The poor-font notice named Windows' Settings path in the language shown, but the case arises only on a Windows whose display language is another. | Applied; `system_languages` returns the display languages beside the merged list, which the notice needs. | §5.1's addition; §4.2's addition; §10 6.C0 step 32, 6.U1b steps 18 and 20. |
| TL-18 | medium | A sixth language needed CSS for its quotes (es does already) and code for its lints. | Applied: quotes as row data, lints as data in `tests/i18n/lints.json`. | §1.3; §2.1's note; §5.1's addition; §6.2's addition; §10 6.P step 2, 6.U1a, 6.U1b. |
| TL-19 | medium | No native speaker reads ja, ko or es, and the security review reads target and source side by side. | Applied as proposed. | §7.3's addition; §11 item 20; §1.1 (6.L); §10 6.L step 49. |
| TL-20 | low | `many {# de …}` prints "1.000.000 de tokens" where the key's `other` prints the compact form (`#` is always `fmt.num`, format.ts:199). | Applied. | §7.2 rule 3. |
| TL-21 | low | Japanese labels can break inside a word, templates set Latin against kana with no gap, and `sep.dot` is a Latin ` · ` in Japanese. | Applied. | §5.1's addition (`auto-phrase` for every wrapping catalog text, `text-autospace`); §7.2's table (`sep.dot` set by the glossary pass); §10 6.U5. |

**Where this left the build, before the cut of §0.8** (which drops Q1, keeps Q2 to Q7 with their defaults and restates the estimate). The questions for the owner are §11.2's seven, each with the default the build follows: Q1, a Japanese interface font on this machine (the Windows feature); Q2, the diagnostics of files a user writes (codes); Q3, the start dialog's language (the first Windows display language a catalog matches); Q4, 6.P before the current work is done (wait for the owner's yes); Q5, eleven word choices (as listed); Q6, 轮 and 回合 as three concepts (as listed); Q7, the author of the agent's tracked changes (a custom role's name, a built-in role's id). The estimate is §1.1's: about 93 hours of wall-clock from the end of the document-projects build (90 to 95; the refresh said 65), plus about 12 for 6.P if it has not run before, and about 225 agent-hours (the refresh said 160).

### 0.8 Scope cut: zh-CN and en only (2026-12-25)

**The owner's words**, after reading the reviewed estimate (2026-12-25): 「那就不要这么多语言，onlyenglish和Chinese」, "then not so many languages: only English and Chinese". Only zh-CN and en ship. Japanese, Korean and Spanish are dropped, with everything that exists only for them. This section is the record of the cut; every other section was revised to agree and keeps its number. A milestone or checklist step that was dropped keeps its name or number as a stub marked **Dropped (§0.8)**, because §0.6.5, `docs/hardwiring-audit.md` and `docs/document-projects-spec.md` cite this spec's milestones and sections by name. The review records (§0.5, §0.7's table, the questions of 2026-12-22 in §11, and §11.1) stay as they were written, with a note where a row was overtaken; the table below says what became of their rows about ja, ko and es. The byte copy of the version before the cut (sha256 `43D46E06…ED5956`, in the session's scratch folder) keeps what was dropped as it was measured or written: the three languages' glossary columns, font stacks, `Intl` cells and lints, for a later language to start from. Its place in the project is `docs/i18n/archive/i18n-spec-before-two-languages.md`, and that of the inventories' scripts and listings (§0.6) is `docs/i18n/archive/inventory/`; neither is copied yet ("Outside this file", below).

**What is dropped.**

| Kind | Dropped |
|---|---|
| Milestones, whole | 6.T and 6.T2 (the translation lane), 6.L (Japanese, Korean and Spanish entering the build), 6.X3 (a bundled Japanese font). |
| Milestones, in part | 6.P: the staged ja, ko and es texts of today's keys and of the document-projects appendices' 711 entries, their text reviews, their glossary columns and word lists, and `tests/i18n/staged.mjs`. 6.0: the build server's font probe (§0.7 F16). 6.U1a: the ja, ko, es and es-MX cells of §2.5 and the three languages' lint rows (es's capital month became a rule for every language on review, §2.5). 6.U1b: the run-time font probe (`fontprobe.ts`), its mark in the language list, its notice in Settings, and the `display` list `system_languages` was to return for it (§0.7 TL-17). 6.U5: the staged development languages `ja-XS`, `ko-XS` and `es-XS` (TL-12), the Japanese and Korean weight values and line-breaking rules (TL-13's ja and ko values, TL-21), and the pseudo-language's length bands, which were measured on Spanish (TL-12): it pads by the first draft's rule again. 6.C5: the ja, ko and es words, quotes, sentence ends and code pages; the tables keyed by tag stay. 6.J: the run with a goal in Japanese. 6.V: three of its five languages. |
| Sections | §1.3's three rows; §2.1's three rows and imports, and the row fields `poor` and `probe`; §2.5's ja, ko, es and es-MX columns; §5.1's Japanese alias, the `:lang(ja)`, `:lang(ko)` and `:lang(es)` rules, the run-time probe and its notice; §6.2's Japanese, Korean and Spanish lints (particles, counters, ¿ and ¡, Spanish prepositions and quotes, Japanese punctuation and spacing); §6.3's staged languages and length bands; §6.4's `poor` result, its `--accept` and the build server's font probe; §6.5's pictures and sheets in three more languages; §7.1's ja, ko and es columns and their notes; §7.2's translator pass for them and their columns of its table; §7.3's blind back-translation (TL-19); §7.4's Japanese font condition; §7.5's staged catalogs, `staged.mjs` and the glossary pass's notes for ja, ko and es (TL-16's collisions, one Spanish for two regions, the Japanese and Korean standards terms); §8 row 28's ja, ko and es entries; §11 items 6, 10, 19 and 20 in their ja, ko and es parts. F16 and F19 stay as facts. |
| Questions | Q1 of §11.2 (a Japanese interface font on this machine); the open items on the build server's ja and ko fonts and on the ja and ko standards terms. Q2 to Q7 stay, with their defaults; Q2's count becomes about 380 texts, and Q4's hours are below. |
| Review findings | §0.7: F16 and TL-12 are void; TL-17, TL-19 and TL-21 are void with the probe, the back-translation and Japanese; F7 (6.T2) went with its lane; F4, F18, TL-13, TL-16 and TL-18 stand in their zh-CN and en parts and as mechanism; TL-8, TL-9 and TL-20 stand for zh-CN and en and lose their Japanese, Korean and Spanish parts. §0.5 (corrected on review of the cut, CUT-03): L1: its run-time notice and 6.X3 went with Japanese; the CJK stacks without `system-ui`, the font lists as data and the rendered-font check stay. L4: the Spanish cells went; plural categories read from `Intl` stay (§2.9, §6.2). L21: the es-MX column went; the region mechanism stays, proven with en-GB and en-ZA (§2.5, §4.2, §9.2). L14 (a new language is one file and one row) and L15 (fonts follow the element's language) stand. |

**What stays, and why.** The cut removes languages, not rules. The owner's standing rules bind with two languages as with five:
- *Nothing is hard-coded.* Every sentence a person reads is a catalog key in zh-CN and en or a core message code with both texts: the 2,048 window literals of §0.6.2, the core's 607 Han literals and its 180 English sentences that reach a person, and the about 19 fixed messages the adapters write. That is the whole extraction (6.U2 to 6.U4, 6.C0 to 6.C4) with the receiving side (6.U0); none of it depended on the number of languages.
- *English must be reachable at all.* The shipped window is Chinese only: nothing but the dev mock writes `ade.locale`, and no menu offers English (§0.6.1). The language menu, the first-run choice and the switch while the app runs (§4, 6.U1b) are what turn the en catalog into a product.
- *The language list is data.* Adding a language later is one catalog file and one `LOCALES` entry, and a `:lang()` font rule only for a new script; its glossary column, lint tables, review pins and the core's text tables take its entries as data (§1.3). A test proves it with a made-up third language as a fixture, `fr-XC` (§6.2, §9.2 item 12); the core's side is proven by the same tag in its text tables (6.C5, now the mechanism alone) and by a test of the shell's start dialog over a folder that holds the fixture's catalog (6.C2a; the dialog reads every catalog file, §3.4's addition). `LABEL_LANGS` still goes (6.C0): a list of languages in the core is what this rule forbids.
- *The layout holds both languages, with room to spare.* The gate at 1080×660, 1280×720 and 1440×900 in zh-CN and en, the crawl, and the contact sheets for the owner's eyes (§6.5); the pseudo-language `en-XA` (§6.3), which finds literals and text that does not fit something longer than en; the weight tokens (TL-13), because Microsoft YaHei UI has no face between Regular and Bold.
- *One word per concept, in zh-CN and in en.* The glossary in two columns, the source pass (`reword.json`, §7.5) and the en review in 6.J by a pass that did not write en (§7.3): the en catalog has wrong and uneven texts today (TL-1, TL-2, TL-6, TL-7), and the cut changes nothing about that.
- *What reads people's text reads any language.* `has_url`'s separators (§8.1) and the search fold (§4.4) keep their marks and letters of other languages: what a user types or an agent writes is in any language, whatever the menu offers.

**6.P for two languages (§10).** Still worth doing, because every part of it serves zh-CN and en or the mechanism: the scripts (the two scans, the counts, the frequent-word count, the context file), the glossary in zh-CN and en with its review, the registry draft with the en text of Appendix A in the glossary's words, the samples, element kinds and lint tables, the source pass that settles one word per concept in zh-CN and en (`reword.json`) with its review, and, optional as before, key drafts. About 17 agent-hours, where the five-language 6.P had about 40: about 8 for the first part, about 6 for the source pass with its review, about 3 for the optional key drafts (split on review of the cut, CUT-11). The cut also moves part of it. Its first part (§10's steps 1 to 3 and 5: the scripts, the context file, the samples, element kinds and lint tables, the glossary and its review, the registry draft; CUT-14) is what 6.0 and 6.U0 read: about 6 hours of wall-clock before 6.0 (about 2 more, and 2 more agent-hours, if the inventories' scripts are lost before they are copied and must be written again, CUT-06). Its source pass stood first only so that the staged translations would start from settled words; nothing reads `reword.json` before 6.U1c applies it, so it now runs beside 6.0 to 6.U1b, off the critical path, and its review ends before 6.U1c starts: about 6 hours against the about 14 that 6.0 to 6.U1b take with their checks, so 6.U1c waits for it only if it takes more than twice as long as estimated. **Starting it before the document-projects build ends** would take the first part's about 6 hours off the path, less about an hour that 6.0 then spends bringing the registry draft up to date with what that build converted (6.0 step 7 does part of that anyway): about 5 hours of about 84. It touches none of the running builds' files and runs no build, test suite or browser, so the risk is small; but its draft would be written from that build's appendices rather than from its result, and the owner's order puts this build after it. So it is worth it narrowly, for the first part only (the source pass gains nothing from an early start), and only with the owner's yes: Q4's default stays "wait". Without the yes, the first part starts the moment the document-projects build's MD.7 and WD.5 are accepted, and 6.0 when it is done (§0.6.5).

**The estimate again**, by §1.1's method: an agent builder's hours per milestone, each including one run of its baseline; half an hour of gatekeeping per milestone; the window lane is the critical path, and the core lane runs beside it.

| M | Five languages (§1.1 before the cut) | zh-CN and en | Why |
|---|---|---|---|
| 6.P | about 40 agent-hours; about 12 wall-clock before 6.0 | about 17 agent-hours (19 if its scripts must be written again, CUT-06); about 6 wall-clock before 6.0, the source pass beside 6.0 to 6.U1b | no staged ja, ko and es texts, columns, reviews or word lists; the source pass moved off the path, not removed (CUT-11) |
| 6.0 | 2.5 | 2.5 | the font probe was a small part of the window half; the core half sets the time |
| 6.U0 | 4 | 4 | |
| 6.U1a | 3.5 | 3 | no ja, ko and es cells or lint rows, no staged ids |
| 6.U1b | 3 | 2.5 | no font probe, mark or notice |
| 6.U1c | 4 | 4 | the en run needs it: the gates match Chinese text today |
| 6.U2 | 7 | 7 | |
| 6.U3 | 2 + 2.5 + 3 | 2 + 2.5 + 3 | the same literals, keyed in zh-CN and en |
| 6.U4 | 2.5 + 3.5 + 2.5 | 2.5 + 3.5 + 2.5 | the same |
| 6.U5 | 8 | 6 | no staged languages, no ja and ko rules, the first draft's padding |
| 6.C0 to 6.C4 | 20.5 | 20.5 | the same codes, with zh-CN and en texts |
| 6.C5 | 3 | 2 | the tables keyed by tag, with today's words |
| 6.T | about 30 agent-hours, beside the path | dropped | |
| 6.J | 8 + 8 | 8 + 8 | the zh-CN and en reviews were always in it; 32 agent-hours, the integration's 8 in each lane (CUT-11) |
| 6.T2 | about 4 (8 agent-hours), on the path | dropped | |
| 6.L | about 9 (25 agent-hours), on the path | dropped | |
| 6.V | about 10 | about 9.5, 9 to 10 (about 6 before the review of the cut) | the gate and the sheets in two languages; the crawl at its measured size, about 11,000 states and about 3.5 hours of the build server (CUT-07); the findings of two reviews; the acceptance of the keys changed after them (CUT-15). The five-language 10 had the same gap (a crawl of about 28,000 states) |
| 6.X3 | 1, behind the cut line | dropped | |

**Wall-clock** (restated on review of the cut, CUT-07, CUT-11, CUT-15). The critical path is the window lane: 6.0 2.5 hours; 6.U0 to 6.U5 42.5 hours; then 6.J about 16 and 6.V about 9.5, which include the build server's runs and the local last runs; and half an hour of gatekeeping for each of these 15 milestones, 7.5 (the first count gave it to the twelve U milestones alone). That is **about 78 hours of wall-clock from the end of the document-projects build (75 to 81), plus about 6 for 6.P's first part if it has not run before: about 84**, where the five-language plan said about 93 plus 12, about 105, by a count with the same gaps (and this section said 73 and 79 before the review). Not counted: WD.6 and WD.7 when they run inside the window lane (§0.6.5; their own hours, part of the about 10 builder-hours the document-projects spec puts below its cut line, document-projects-spec.md:311), and waits for the shared machine, which runs one cargo build or one browser at a time (evidence-notes.md:313). The core lane (about 26.5 hours with its checks) ends after about 32, well inside the window lane's time, and 6.P's source pass (about 6 hours) fits in the about 14 of 6.0 to 6.U1b. In agent-hours: about 17 (6.P) + 5 (6.0) + 42.5 (window) + 22.5 (core) + 12 (gatekeeping) + 32 (6.J: the integration's 8 in each lane, then the two reviews' 16) + 9.5 (6.V), about 140 (142 if 6.P must write its scripts again), where it said about 225 (and 129 before the review). A full run of the gate is about 1,600 states (about 265 views × 3 sizes × 2 languages): about half an hour on the build server and about an hour for the last run locally, where five languages took 1 to 1.5 and 2 to 3 hours. 6.V's crawl is about 11,000 states (about 10 a view, §6.5): about 3.5 hours on the build server.

**Extraction and translation, plainly.** Translation into ja, ko and es, with its reviews and its acceptance, was about 20 of the 93 hours on the critical path (6.T2 4, 6.L 9, and the three languages' part of 6.V about 4, of 6.U5 about 2, of 6.U1a and 6.U1b about 1) and about 95 of the 225 agent-hours, 6.T's 30 among them. The cut also took about 6 of 6.P's 12 hours before 6.0 off the path; those are the source pass moving beside 6.0 to 6.U1b, not work that went away (corrected on review of the cut, CUT-11). By the count of the time (105 hours, then 79), that is what the cut saves: about a quarter of the wall-clock and about two fifths of the agent-hours. The other about 78 hours (by the count as reviewed) are the extraction and the machinery it needs, and English needs every one of them. The window cannot show English until its 2,048 literals are keys (6.U3 and 6.U4, 16 hours) and its pure modules return descriptors instead of Chinese (6.U2, 7 hours); it cannot offer English until the language choice exists (6.U1b, 2.5 hours); the core's 607 Han literals and 180 English sentences become codes with zh-CN and en texts in the core lane beside it (6.C0 to 6.C4, about 20.5 agent-hours, off the path); and the receiving side, the formatting, the gates in both languages, the flexible layout, the two reviews and the visual pass (6.U0, 6.U1a, 6.U1c, 6.U5, 6.J, 6.V: about 42.5 hours) make the result hold. The en texts themselves are written inside the extraction milestones, beside their zh-CN text, and read again in 6.J; they never were a lane of their own.

**Outside this file** (added on review of the cut, CUT-06, CUT-09). Lines of other files that still tie this build to five languages or to what went with them, and two copies this build relies on. This revision could edit only this file, so they are for the orchestrator, except the comment in `locales.ts`, which 6.U1b rewrites (§10 step 18):
- `docs/hardwiring-audit.md:108` (OU-09 with H4, in Chinese) and `:612` item (2): the shortcut helper's test "with a Japanese and a Korean input method and one AltGr layout" becomes "with Microsoft Pinyin and one AltGr layout". The rule and its test are now this spec's §4.4 item 3 and 6.U3 step 25, where `:329` assigns them.
- `docs/hardwiring-audit.md:112` (OU-13: 名字来自五种语言的目录) and `:586` (P1-27: "Names come from the catalog in all five languages"): in zh-CN and en.
- `docs/hardwiring-audit.md:323` (`docs/i18n-spec.md`（第 6 步，五种语言）): two languages, zh-CN and en.
- `docs/document-projects-spec.md:253` ("step 6, then this build, then the five languages"): then zh-CN and en.
- `src/i18n/locales.ts:3-5` ("step 6 adds ja, ko and es as three more imports and three more rows, and the language menu, the first-run choice and the fonts per language with them"): a later language is one file and one row (§1.3).
- The byte copy of the version before the cut, to `docs/i18n/archive/i18n-spec-before-two-languages.md` (its sha256 checked after the copy: `43D46E06…ED5956`), and the inventories' two scripts with their listings, to `docs/i18n/archive/inventory/`. Until they are copied, a reboot or a cleanup of the scratch folder loses them: §1.3's pointer then leads nowhere, and 6.P step 1 writes the scripts again (about 2 agent-hours).

Records that speak of five languages as the plan of their day stay as written: `docs/controls-spec.md` (its own §11.1 cut step 5 to two catalogs), `docs/evidence-notes.md`, `docs/runtime-notes.md`.

**Review of the cut (2026-12-25, from about 15:00).** One review, 17 findings: 1 high, 8 medium, 8 low. Each claim was checked before anything changed: in the tree and the other specs at the lines it names, in `Intl` by read-only Node calls (Node 26.15, ICU 78.3; this machine's default locale is zh-CN), and in this file. Every finding held, and every one is applied.

| Finding, as checked | Decision | What changed |
|---|---|---|
| CUT-01 (high). The third-language fixture had no id. For a bare made-up subtag `Intl` falls back to the machine's locale: here `qaa` and `xx` resolve to zh-CN with `other` alone and `x-ade` throws, so an English fixture fails the plural check here and passes on an en-US machine. Nothing tested a `many` category, a decimal comma, other quotes or a lower-case month | Applied, with `fr-XC` for the review's `fr-XB`: CLDR names the region XB Pseudo-Bidi (and XA, en-XA's, Pseudo-Accents); `fr-XC` gives the same answers (`one`, `many`, `other`; `,`; `déc. 2026`) | §6.2 (the fixture, its assertions, no bare made-up subtag where `Intl` is read); §9.2 item 12; §1.3; §0.8 (what stays); 6.C2a and 6.C5 use the same tag |
| CUT-02 (medium). `capitalMonth` was a mechanism, not Spanish data; Node prints es, fr, it, pt, nl, pl and ru headings in lower case | Applied, first option: `month` upper-cases a heading's first character in every language; no zh-CN or en cell changes | §2.5 (`month`, the cut's note); §2.1's note; §0.8 (6.U1a's losses, the estimate's row); §1.1 (6.U1 row) |
| CUT-03 (medium). §0.8 said L1's, L4's and L21's fixes are not built, though most of each stays | Applied as proposed | §0.8 (the review findings row) |
| CUT-04 (medium). 6.U1a step 16 still built the length bands | Applied as proposed | §10 step 16 |
| CUT-05 (medium). The system's code page first would read the owner's GBK files as Latin text on an English Windows: page 0 is 1252 there, which refuses almost nothing, and the pages are tried in order (document-projects-spec.md:401, 502, 1461, 2296; its D27, GBK by default) | Applied: `[936]` stays, under an order rule; the test uses the list `[936, 1252]`, 1252 standing for an English Windows' page 0, so no code page has to be injected | §8 row 28; §1.1 (6.C5 row); §9.1's addition; §10 6.C5 |
| CUT-06 (medium). The pre-cut copy and the inventories' scripts live only in the scratch folder | Applied in part: this revision could write only this file, so the copies are named, with paths and the sha256, for the orchestrator; their loss is priced at 2 agent-hours | title note; §0.6 (sources); §0.8 (first paragraph, 6.P, outside this file); §1.3; §1.1 (6.P row); §10 6.P step 1 |
| CUT-07 (medium). 6.V's crawl is about 11,000 states (about 10 a view, as steps 5 and 6 measured at 1280×720, runtime-notes.md:165, 977), about 3.5 hours of the build server, inside a 6-hour milestone; its two sizes were not explained | Applied, first option: 6.V about 9.5 with CUT-15. Not the second: 6.U5 re-lays out every view after 6.U3 and 6.U4, which would void their crawls. The sizes and the reason stated | §6.5 (the crawl); §6.4 (its run line); §0.8 and §1.1 (the estimate, 6.V); §10 step 50 |
| CUT-08 (medium). (a) The source pass reads catalogs that 6.U0 to 6.U1b change, and `reword.json` keeps no old text; (b) 6.U1a's new lints fail on today's catalogs (en.json:84, 309, 628, 633, 652, 750, 844), so §9.5 could not be green at its end | Applied: (a) each entry keeps the texts it was made from and is applied only where the catalogs still hold them; (b) allow rows that name the milestone that removes them. Further: a key whose new text needs another value from its call site (`{x, percent}`, `{x, ahead}`) is applied together with that call site, not by 6.U1c alone | §7.5; §10 6.P step 4, 6.U1a (list, step 16, Done-when), 6.U1c (list, the apply step, Done-when), 6.U2 (list, step 21), 6.J Done-when |
| CUT-09 (medium). The audit's correction of §4.4 item 3 and its test (hardwiring-audit.md:108, 329, 612) were not here, and lines outside this file still say five languages | Applied as proposed, with hardwiring-audit.md:323 added to the list | §4.4 item 3; §2.10 (App.tsx); §10 6.U3 (list, step 25), 6.U1b step 18; §0.8 (outside this file) |
| CUT-10 (low). No test ran the start dialog with a third catalog | Applied | §10 6.C2a Done-when |
| CUT-11 (low). The 73 hours left out the gatekeeping of 6.0, 6.J and 6.V, WD.6 and WD.7, the shared machine's waits and the source pass's hours without saying so; 6.J's integration was counted in one lane | Applied, with the gatekeeping counted, as the method counts it for every milestone, rather than noted beside the total | §0.8 (6.P, the estimate's table, wall-clock, the plain account); §1.1 (the estimate) |
| CUT-12 (low). §11 item 8 still named `auto-phrase` and `text-autospace` | Applied (`subgrid` needs Chromium 117) | §11 item 8 |
| CUT-13 (low). §6.5 and §6.6 placed the gate's languages wrongly | Applied; §6.5's sizes for the pictures corrected with it | §6.5; §6.6 (one row from 6.U5, its note) |
| CUT-14 (low). 6.0's start, the first part's content, step 2 missing from 6.P's Done-when, `terms.mjs` written by no step | Applied; 6.0's file lists gain the files its steps 7 and 9 edit | §0.6.5; §0.8 (6.P); §1.1 (6.P row); §11.2 Q4; §7.1; §10 6.P (step 1, Done-when), 6.0 (header, lists), 6.J step 45 |
| CUT-15 (low). Nobody accepted the keys changed after 6.J's reviews | Applied, 1 hour in 6.V; further, in 6.J each reviewer pass accepts the other's fixes, since the security set fails the test from 6.J while one of its keys is not accepted | §10 6.T2, 6.J step 47, 6.V (list, step 51); §1.1 (6.V row); §0.8 (the estimate) |
| CUT-16 (low). "Chinese has no such case on Windows" claimed more than F16 supports | Applied | §5.1; §11 item 10 |
| CUT-17 (low). Q5 (5)'s default fails the word-per-row lint in en | Applied, first option (`shares`), which the two `change` rows need too | §6.2's addition; §7.5 (table row, notes); §11.2 Q5's default (5) |

**Where this leaves the build.** About 78 hours of wall-clock from the end of the document-projects build (75 to 81), plus about 6 for 6.P's first part if it has not run before; about 140 agent-hours. The questions for the owner are §11.2's Q2 to Q7 with their defaults, unchanged but for Q4's account of the first part and a note on Q5's default (5); Q1 stays dropped.

---

## 1. Scope

### 1.1 What ships, as milestones (re-cut 2026-12-25)

The milestones of the work that is left, in build order (§10 has each one's files, steps and Done-when), as cut to zh-CN and en on 2026-12-25 (§0.8). They run in **two build lanes side by side, as steps 5 and 6 ran** (the five-language plan had a third lane that only wrote text, 6.T and 6.T2, which went with the cut):
- the **core lane** edits `crates/**`, `src-tauri/**`, `adapters/**` and the core's tests and fakes (`tests/e2e-*.ps1`, `tests/fake-*.mjs`, `tests/conformance/**`, the fixtures the core's tests write);
- the **window lane** edits `src/**`, `index.html`, `package.json`, `tsconfig.json`, the window's tests (`tests/*.test.mjs`, `tests/ui-layout.mjs`, `tests/ui-keys.mjs`, `tests/lib/**`, `tests/i18n*`, and `tests/gui-smoke.mjs` in 6.J) and `docs/ui/**`.

The core lane changes the contract only through the registry's `pending` (§3.2), never through a catalog; the window lane's one edit in `crates/` is that same section, because the window milestone that adds a code's keys deletes its `pending.added` entry (§3.2's addition, §0.7 F3). Each lane runs its milestones one at a time, and the gatekeeper checks each one before the next. Every milestone ends with the baseline of §9.5 green. Hours are an agent builder's, as for steps 5 and 6 (whose milestones took 1 to 3 hours each); the extraction is cut into parts of that size. A milestone's hours include one full run of its baseline at its end (ade-core's tests alone took 740 s in step 6, evidence-notes.md:313; `npm test`, the e2e suites and the gate's runs come on top), not the reruns after a red baseline, and not the half hour of gatekeeping (§0.7 F8).

| M | Lane | Content | Hours |
|---|---|---|---|
| **6.P Preparation** | none: after the owner's yes to Q4 of §11.2, between the running builds' baselines; without it, its first part after the document-projects build and before 6.0, its source pass beside 6.0 to 6.U1b | First part: the literal scans, the counts, the frequent-word count and the context file as standalone scripts in `tests/i18n/`; the glossary in zh-CN and en extended (§7.5) and reviewed; the merged-registry draft with the en text of Appendix A, in the glossary's words; the samples and element kinds of every key and the lint tables as data (`tests/i18n/samples.json`, `elements.json`, `lints.json`). Then the source pass over today's keys and the document-projects appendices' entries into `docs/i18n/reword.json`, reviewed by another pass (§0.7 TL-3), done before 6.U1c. Key drafts for the files no planned milestone edits (optional). New files only. Cut by §0.8: the staged ja, ko and es texts, their glossary columns and reviews, and the staged-catalog checker. | about 17 agent-hours; about 6 wall-clock before 6.0 (19 and 8 if the inventories' scripts are lost before they are copied, §0.8; 40 and 12 before the cut) |
| **6.0 Contract and inventory** | both, two halves side by side | Core half: the merged registry (Appendix A merged with the 122 built codes and the 126 of the document-projects build; `nest`, samples, `retired`; every code still to add in `core` and in `pending.added`, §3.2's addition). Window half: the scans rerun and wired into `npm test` as an inventory that never fails; `tests/i18n.test.mjs` as a stub. (The build server's font probe of §0.7 F16 went with the cut, §0.8.) | 2.5 |
| **6.U0 Receiving side** | window | Every core text field typed `CoreText` and drawn through `msg()` or `MsgText` (an object, a code form or an old sentence); `err()` at the 44 `String(e)` sites and `onError: (e: unknown) => void`; `Boundary` around the four parts; `stageName`, and role, stage and suggested-check names by id; make.ts's fallback chain gone; every `core.*` key of the merged registry in zh-CN and en, each code's `pending.added` entry deleted as its keys land. After it the core may send an object in any field. | 4 |
| **6.U1 The runtime** | window | a: the rest of `fmt` (dates, times, relative time, `decimal`, `and`, `or`, `money`, `ahead`, `languageName`, regions), the `list`, `and`, `or` and time formats, the parameter kinds `count`, `int` and `time`, `FRAMES`, tags with `T` and `Keys`, `fold`, the pseudo-language, `devLocale()`, the key gallery, the review-pin tool, the lint tables as data, the gates' text helper `say()`; the `src/` ratchet on. b: choice, detection and boot, `setChoice` and the switch at run time, the language tab and the settings tab labels, the first-run strip, the palette command, `index.html`, fonts by `:lang()`, quotes as row data, no forced capitals. | 3 + 2.5 (3.5 + 3 before the cut: the ja, ko and es cells and lints and the font probe went, §0.8) |
| **6.U1c The gates in every language** | window, after 6.U1b | Every text matcher of `tests/ui-layout.mjs` and `tests/ui-keys.mjs` reads its text from the catalog of the run's language through `say()`, or uses a `data-*` hook; a scan rule keeps Han literals and alternations of display text out of the gates; three behaviour checks pass under `en-XA`; then `docs/i18n/reword.json` is applied in one commit (§0.7 F1, TL-3). | 4 |
| **6.U2 Descriptors** | window | `state.ts`, `runinfo.ts`, `util.tsx`, `agents.tsx`, `decide.ts`, `providers.ts`, `rules.ts` return keys, descriptors and unions; `src/ids.ts` complete; the running forms of the working line; the format and join lines of the files §0.6.2 calls at zero; `NumField` with the screen's decimal mark; one `Revealed`; group 8 closed. | 7 (6 to 8; the refresh said 3.5) |
| **6.U3 Extraction: shell, home, task, project, settings** | window | a: App, Chrome, Overlays, Inspector, ui. b: Home, Task, Approval, call. c: Project, Memory, Roles, Providers (with what the document-projects build left in them). The input rules of §4.4. | 2 + 2.5 + 3 |
| **6.U4 Extraction: pipeline, run, compare, plan** | window | a: Pipeline, Compare. b: Run. c: Plan; text out of CSS; the mock's stand-ins send codes; the `src/` scan at zero; zh-CN and en complete. | 2.5 + 3.5 + 2.5 |
| **6.U5 Flexible layout** | window | `Clip`, `.short` forms, label columns, tables, chips, segmented controls (R8), the status bar, the stage map; the weight tokens for Chinese; the layout gate's `--locales`, font check, the kind `wrapped` and new views; clean at three sizes in zh-CN, en and the pseudo-language (§0.7 TL-10, TL-13). | 6 (the refresh said 3, its review 8; the staged languages, the Japanese and Korean rules and the length bands went with the cut, §0.8) |
| **6.C0 Machinery, model text, git** | core, beside 6.U0 | `Repr` (code form first, then legacy), `ModelText` on the RPC functions with §3.6's rows 1 to 4, the argument-kind check and the no-sentence-argument rule, `LC_ALL=C`, `LABEL_LANGS` gone, `system_languages` (the merged list) with its debug injection; `pending` left alone (§3.2's addition). No wire shape changes. | 3 |
| **6.C1 Events, policy, host** | core, after 6.U0 | `Decision`, `escalate` and the doubt as nested messages (defect 1), the UI events of §3.4, `AutoDenied`, the `NetEvent` reasons, `RunActivity`, `TaskState.detail`, the adapters' own fixed messages as host codes, `outside.rs`, `task.start.job`; the one-time copy of the run records; the e2e lines that read reasons; the core ratchet on. | 3 |
| **6.C2 Command errors and validators** | core | a: the 37 `String` commands, `Core::start` and the start-failure dialog, providers, roles, manifest, memory, the gateway's `fetch_models`, audit, taskctl, approval, ade-headless. b: the diagnostics of runtime entries, tool maps and the evidence rules file (Q2). | 3 + 3 |
| **6.C3 Pipeline, runs, worktrees, git** | core | a: worktree.rs, gitsafe.rs, changes.rs. b: pipeline.rs, runs.rs, the records (`Why`, `FlagKind`, `ApplyConflict.refused`), the preflight and compare lists; `e2e-pipeline.ps1`. | 2.5 + 3 |
| **6.C4 Names, limits, shell** | core, after 6.U2 | The seven built-in roles in English, suggested checks by id, `Status.limits` and the raised name limits, the handoff fields, the Word revision author (Q7), the export's value labels, the two development switches, the output-language sentence, `has_url`; the core scan at zero and the language-independence tests on. | 3 |
| **6.C5 Text tables keyed by language** | core, after 6.C4 and before 6.J | Step 6's text tables (`Phrases` as a map by language tag; claims, negations, scaffold words, count patterns, quote marks and sentence ends as data) and the word lists of `project-mode.json`, keyed by tag and holding today's zh and en words; `text_code_pages` kept `[936]`, under the rule that a multi-byte page stands before a single-byte one (§8 row 28; corrected on review of the cut, CUT-05); a made-up tag (the fixture's `fr-XC`) that loads with no Rust change; the test that every `LOCALES` row has its entries (§8 row 28, §0.7 F4). Cut by §0.8 to the mechanism: no ja, ko and es words. | 2 (3 before the cut) |
| **6.T Translation lane** | — | **Dropped (§0.8).** There is nothing to translate beside the build: the en text of a key is written with its zh-CN text by the milestone that adds it. | — (about 30 agent-hours before the cut) |
| **6.J Integration** | both | `pending` checked empty (§3.2's addition) and the registry locked; the window reads `Status.limits` and the mock the core's scaffold words, and their copies go; the old shapes dropped; the appendix tests give their text checks to the review pins; `gui-smoke` from the catalog, with the switch; the app run for real in both languages; the reviewer passes of zh-CN and en. | 8 + 8 (the integration, then the two reviews side by side; the refresh said 3 + 4) |
| **6.T2 Translation after integration** | — | **Dropped (§0.8)**, with the lane it fed. | — (about 4 wall-clock and 8 agent-hours before the cut) |
| **6.L Japanese, Korean, Spanish** | — | **Dropped (§0.8).** | — (about 9 before the cut) |
| **6.V Per-language visual pass** | window, after 6.J | The layout findings of the zh-CN and en reviews fixed; the gate clean in zh-CN, en and the pseudo-language at three sizes (build server, then the last run locally) and the crawl in zh-CN and en at 1080×660 and 1280×720; the pictures at three sizes and the contact sheets of the panel states in both languages, which the owner reads (§0.7 TL-11); the README section; the keys changed since 6.J's reviews accepted by a pass that did not write them (CUT-15); `ADE_RELEASE=1 npm test`. | about 9.5, 9 to 10 (the crawl at its measured size, about 3.5 hours of the build server, and that acceptance: §0.8's review of the cut; about 6 before it, about 10 in five languages) |
| — cut line — | | | |
| **6.X1 WebView2 in the chosen language** | core, window | As §10 says. | 2 |
| **6.X2 Run handoffs as fields** | both | As §10 says. | 2 |
| **6.X3 A bundled Japanese fallback font** | — | **Dropped (§0.8)** with Japanese and Q1. | — |

**Order across the lanes.** 6.0's two halves come first, side by side. 6.C0 runs beside 6.U0. 6.C1 starts when 6.U0 has landed, because from 6.C1 on the core sends objects in fields that some views draw as text today (Inspector.tsx:301, Task.tsx:634, Pipeline.tsx:666, Run.tsx:1324, the toasts of App.tsx), and React throws on an object. 6.C4 starts when 6.U2 has landed, because the window then names roles and suggested checks by id. 6.C0 registers `system_languages` before 6.U1b calls it. A core milestone that needs a code the merged registry lacks puts it in `core` and in `pending.added` with its zh-CN and en text, and the next window milestone gives it keys and deletes its `pending.added` entry, as steps 5 and 6 and the document-projects build do (§3.2's addition). 6.U1c comes right after 6.U1b, so that from 6.U2 on every gate check reads its text by key and a rewording breaks no matcher; 6.P's source pass runs beside 6.0 to 6.U1b, and 6.U1c starts when its review is done. 6.C5 follows 6.C4 and lands before 6.J. The milestones below the running builds' cut lines run only where §0.6.5 places them. When 6.C5 is done the core lane is free. **There is one window lane** (§0.7 F10): the refresh let the core lane take 6.U4b as a second one, but every U part edits the catalogs, `params.ts`, `samples.ts`, `docs/i18n/extraction.md`, `tests/i18n-baseline.json` and `tests/ui-layout.mjs`, `tests/run-info.test.mjs` reads Run.tsx 26 times and Compare.tsx 8 times, and this machine runs one browser and one `npm run build` at a time (cargo ran out of memory twice while another lane's browser check held it, evidence-notes.md:313); the saving was about 4 hours. 6.V follows 6.J (6.T2 and 6.L, which stood between them, went with the cut, §0.8).

**The estimate** (restated on review, §0.7 F8, again for the cut, and on review of the cut, §0.8: CUT-07, CUT-11, CUT-15). Half an hour of gatekeeping per milestone is added, and a milestone's hours include one run of its baseline (above). The critical path is the window lane: 6.0 2.5 hours; 6.U0 to 6.U5 42.5 hours (6.U1c 4, 6.U2 7 and 6.U5 6 among them); then 6.J about 16 (8 for the integration, 8 for the two reviews side by side) and 6.V about 9.5 (the crawl at its measured size, and the acceptance of the keys changed after the reviews), which include the build server's runs and the local last runs; and 7.5 of gatekeeping for these 15 milestones. That is **about 78 hours of wall-clock from the end of the document-projects build, so 75 to 81** (73 before the review of the cut, which counted the gatekeeping of the U milestones only and 6.V's crawl at a fraction of its size; 93 in five languages by that count; the refresh said 65), plus about 6 for 6.P's first part if the owner's yes to Q4 has not let it run before. The core lane (about 26.5 hours with its checks, done after about 32) and 6.P's source pass (about 6 hours, against the about 14 of 6.0 to 6.U1b) run beside the window lane. Not counted: WD.6 and WD.7 when they run inside the window lane (§0.6.5; their own hours, part of the about 10 the document-projects build puts below its cut line), and waits for the shared machine (one cargo build or one browser at a time). In agent-hours: about 17 (6.P) + 5 (6.0) + 42.5 (window) + 22.5 (core) + 12 (gatekeeping) + 32 (6.J: the integration's 8 in each lane, then the two reviews) + 9.5 (6.V), about 140 (129 before the review of the cut; 225 in five languages; the refresh said 160). The full gate is about 1,600 states (about 265 views × 3 sizes × 2 languages): about half an hour per run on the build server and about an hour for the last run locally with one browser; the pseudo-language's run adds about half of that. 6.V's crawl is about 11,000 states, about 3.5 hours on the build server (§6.5). All of these hours are the extraction and the machinery it needs, which English needs too; the translation the cut removed was about 20 hours of the path and about 95 agent-hours (§0.8).

What the milestones of 2026-12-22 became: 6.0 is split between 6.P (what needs no running build's file) and 6.0; the old 6.U1 between 6.U0, 6.U1a and 6.U1b; the old 6.U2's receiving part moved to 6.U0; 6.U3 and 6.U4 are cut into parts; the old 6.C1 is split between 6.C0 (no wire change) and 6.C1; `LC_ALL=C` and `system_languages` moved to 6.C0; the rest keeps its name and its place.

Nothing before the cut line can be dropped: the owner's requirement is zh-CN and en with nothing hard-coded, reachable from a language menu, from a language list that is data (§0.8). If time runs short, 6.X1 and 6.X2 wait; nothing before them depends on them. (The five-language plan also had 6.X3 here, and an exception for the Japanese pictures on this machine; both went with Japanese.)

### 1.2 Deferred (decided)

- **More languages and scripts.** Japanese, Korean and Spanish (dropped from this build on 2026-12-25, §0.8) and every other language; right-to-left layout, vertical text, a Traditional Chinese catalog, regional catalogs for English (a region's number and date forms are supported, §2.5). The mechanism of §1.3 covers a third left-to-right language: one catalog file and one list entry, a font rule only for a new script, and the work §1.3 lists, with no code change.
- **Translating user content.** Prompts, memory notes, plan text, names, model output, check output, diffs, git and Windows error text are shown as written. They carry no language tag, so their Han characters are drawn with the UI language's glyph shapes (§11).
- **Translating what the model read or wrote.** The handoff packet (`HandoffModal`), the stage instruction tagged `secure-ade`, the agent's own summary: shown verbatim and labelled as original text. The model is asked to write in the language of the user's request (§3.6 row 8); nothing checks that it did.
- **Old records.** No migration of `run.json`, `memory.json`, `manifest.yaml` or `audit.jsonl`; sentences already stored stay in the language they were written in. A build from before this step cannot read run records written after 6.C1 (§3.5).
- **Catalogs that can be replaced without a rebuild.** A catalog on disk could relabel the approve and deny buttons; catalogs are compiled in.
- **A language for `ade-headless`.** It stays an English developer tool and prints codes and arguments.
- **The README and the docs** stay in the languages they are written in; 6.V adds one section on languages.
- **Constants left to other steps**: §8 lists every group and who owns it.

### 1.3 The two languages, and how a third is added

| id | Name in the menu | Tag for its name in the other language | Fonts that may draw it (after Geist for Latin letters) | Needs a font rule |
|---|---|---|---|---|
| `zh-CN` | 简体中文 | `zh-Hans` | Microsoft YaHei UI, Microsoft YaHei | yes |
| `en` | English | `en` | Segoe UI | no |

zh-CN is the source language: the en text of every key is written from it, as a translation of its meaning, by the milestone that adds the key, and read again by a pass of its own (§7.2, §7.3). `en` is the fallback when nothing else matches. Plural categories, the first day of the week, the decimal mark and each language's name in the other are not typed anywhere: they are read from `Intl` for the language (§2.5). Japanese, Korean and Spanish were rows of this table until the cut (§0.8).

Adding a third left-to-right language is:
1. one file `src/i18n/locales/<id>.json` with every key (the type check names the missing ones);
2. one entry in `LOCALES` in `src/i18n/locales.ts` (the import line and the row: its own name, its name tag, its `format` gaps, its quotes, and its fonts when it has a font rule);
3. only if its script is not Latin: one `:lang(<id>)` rule in `src/styles.css` with its fonts and line-breaking values. Its quotation marks are not a reason for a rule: they are row data (`LocaleInfo.quotes`), which boot and `setChoice` set on `<html>`, so a Latin-script language with other quotes (French « », German „ “) needs no CSS either (§0.7 TL-18).

`LocaleId`, the stored values the app accepts, the settings list, the first-run strip, the font checks and every test are derived from `LOCALES`; nothing else names a language. **The test:** a made-up third language, `fr-XC` (a made-up region of French, so that `Intl` gives every machine the same answers, §6.2), is added as a fixture, and the list, the choice, the detection, the formatter, the font tables and the lints accept it without another change (§6.2, §9.2 item 12); on the core's side the same tag in the text tables loads and matches with no Rust change (6.C5, §9.1), and the shell's start dialog picks the fixture's catalog with no shell change (6.C2a). Then the checks of §6.2 (same keys, same parameters, plural categories, glossary, lints, review pins), the layout audit and the two passes of §7 apply to it as to the others; they need its glossary column, its review file, its entry in the lint tables (`tests/i18n/lints.json`: its punctuation, particles and spacing, as data) and its words in the core's text tables (§8 row 28: claim, negation and scaffold words, document headers, as data), which are work and not code. Nothing in the code of `crates/`, `src-tauri/` or `adapters/` changes (the shell's start dialog reads every catalog file at build time, §3.4's addition). What the five-language plan specified for Japanese, Korean and Spanish beyond this (their font stacks, the run-time font probe and notice for a machine without a Japanese interface font, the staged catalogs, the blind back-translation, their lints and glossary notes) is in the version before the cut (§0.8; its place in the project is `docs/i18n/archive/i18n-spec-before-two-languages.md`, not copied yet), for such a language to start from.

**Built (2026-12-25):** the rows for zh-CN and en, of this table's shape, with the font data above (locales.ts:25-29); nothing reads `fonts` yet. Its `poor` list and probe text go with the run-time probe (6.U1b, §2.1's addition).

---

## 2. The UI catalog

### 2.1 File layout (`src/i18n/`, all new)

| File | Holds | Loaded by Node tests |
|---|---|---|
| `types.ts` | Types only: `LocaleId`, `Choice`, `Msg`, `MsgArg`, `CoreText`, `HostMsg`, `Key`, `UiKey`, `CoreKey`, `Catalog`, `ParamKind`, `Txt`, `TFn`. | yes |
| `locales/zh-CN.json` | The source catalog: one JSON object of string keys and string templates. Its keys define `Key`. | yes |
| `locales/en.json` | The same keys. | yes |
| `locales.ts` | `LOCALES` (the list), `LocaleInfo`, `CATALOGS`, `FALLBACK`, `LOCALE_KEY`, `isLocale`, `matchLocale`, `pickLocale`, `detect`, `regionFor`, `readChoice`, `writeChoice`. | yes |
| `params.ts` | `PARAMS`: for every UI key that has parameters or slots, their names and kinds. | yes |
| `format.ts` | `parse`, `formatToParts`, `formatToString`, `shape`: the message syntax of §2.4. No imports. | yes |
| `fmt.ts` | `makeFmt`: the `Intl` helpers of §2.5. No imports. | yes |
| `guard.ts` | `reveal`, `guard`, `clip`, `fold`: what is done to a value before it is shown or compared (§2.4, §4.4). No imports. | yes |
| `core.ts` | `renderMsg`, `renderHost`, `fallbackText`: core and host messages (§3.3). | yes |
| `samples.ts` | `SAMPLES`: a sample value for every parameter name, and for single keys where the name is not enough. Read by the tests, the gallery (§6.5) and the context file of §7.2; a production bundle does not contain it. | yes |
| `pseudo.ts` | `pseudoCatalog(base)`: the development pseudo-language (§6.3). | yes |
| `react.tsx` | `I18nProvider`, `useI18n`, `T`, `MsgText`, `Keys`. The only file here that imports React. | no |

(`fontprobe.ts`, the run-time font probe of the five-language plan, went with Japanese, §0.8.)

Rules for the files Node loads (everything but `react.tsx`): a relative import that is needed at run time is written with its extension (`import { makeFmt } from './fmt.ts'`); a type import is `import type`; no enum, namespace or parameter property; no `import.meta`, no DOM, no `window`. `tsconfig.json` gains `"allowImportingTsExtensions": true` (legal with `noEmit`) and `"resolveJsonModule": true`. `state.ts`, `runinfo.ts`, `layout.ts` and `numfield.ts` keep importing types only.

**A catalog is data, and cannot be anything else.** It is a JSON file: one object, one `"key": "template"` entry per line, no nesting. Nothing in it can run, in the webview or in a test (the first draft had TypeScript modules, written by a translator pass and executed with every command in reach). `locales.ts` imports the files with the standard attribute, which Node, TypeScript and the bundler all read:

```ts
// locales.ts
import zhCN from './locales/zh-CN.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };
import type { Catalog } from './types.ts';

export type Source = typeof zhCN;
export type LocaleInfo = {
  id: string;
  /** Its own name, shown as written in every language. */
  name: string;
  /** The tag whose `Intl.DisplayNames` entry is this language's name in another language. */
  nameTag: string;
  messages: Catalog;
  /** How `Intl`'s words are set next to digits in this language (§2.5). */
  format: { ago: 'long' | 'short' | 'narrow'; unitGap: string | null; partGap: string };
  /** The interface font families that may draw this language's own script, which its `:lang()` rule names (§5.1).
   *  null: a Latin-script language, drawn by the default stack and needing no rule in styles.css. */
  fonts: { ok: readonly string[] } | null;
};
/** The languages of the menu, in menu order. A third language is one more import and one more row. */
export const LOCALES = [
  { id: 'zh-CN', name: '简体中文', nameTag: 'zh-Hans', messages: zhCN, format: { ago: 'long', unitGap: ' ', partGap: ' ' },
    fonts: { ok: ['Microsoft YaHei UI', 'Microsoft YaHei'] } },
  { id: 'en', name: 'English', nameTag: 'en', messages: en satisfies Catalog, format: { ago: 'long', unitGap: null, partGap: ' ' }, fonts: null },
] as const satisfies readonly LocaleInfo[];
export const FALLBACK = 'en';
export const LOCALE_KEY = 'ade.locale';
```

`locales.ts` builds `CATALOGS: Record<LocaleId, ReadonlyMap<string, string>>` from the rows with `new Map(Object.entries(messages))`, so a lookup never touches `Object.prototype` (F3) and a key such as `constructor` is simply not there. Every function of this file that reads the list takes it as a last parameter that defaults to `LOCALES` (`matchLocale(tag, list = LOCALES)`), which is how the fixture language of §9.2 is tested.

`satisfies Catalog` makes a missing key a type error. An extra key, a value that is not a string, a nested object, a duplicate key and a key that breaks the naming rule are caught by the catalog test, which reads the files as text as well as parsing them (§6.2).

`LOCALES` has two rows, and `LocaleId` is `'zh-CN' | 'en'` (before the cut of §0.8 it was to have five from 6.L). 6.0 proves the import line once with a throwaway file, in `npm run build` and in `node --test`, before any catalog is written.

**Built (2026-12-25), by step 5** (`docs/controls-notes.md`): `types.ts`, `locales/zh-CN.json` and `locales/en.json` (886 keys each), `locales.ts` (in part), `params.ts`, `format.ts`, `fmt.ts` (in part), `guard.ts` (in part), `core.ts`, `react.tsx` (in part), and a file the table lacks, `make.ts` (the React-free `I18n`; §2.6's addition). `samples.ts` and `pseudo.ts` do not exist. The import line works in Node and in the bundler, and `tsconfig.json` has both flags: 6.0's proof is done.

**Revised on review (§0.7), and cut (§0.8).** The row gains `quotes` (four strings: the outer pair, then the inner pair; zh-CN and en “ ” ‘ ’), which boot and `setChoice` set on `<html>` as a custom property read by `quotes: var(--quotes)` (TL-18), so a later language's quotes are data. zh-CN's `unitGap` is U+00A0, not the space of the code above: a line never breaks between a number and its unit word, as the catalogs already write it (TL-8); `partGap` stays U+0020. The row has no `capitalMonth`, the five-language plan's field for es: `month` upper-cases a heading's first character in every language (§2.5; review of the cut, CUT-02). The cut removed the development languages `ja-XS`, `ko-XS` and `es-XS` (TL-12), and the row's `poor` and `probe`, which only the run-time font probe read; the tree has both in its type and its zh-CN row (locales.ts:21, 27), and 6.U1b deletes them.

### 2.2 Types

```ts
// types.ts
import type { LOCALES, Source } from './locales.ts';
import type { PARAMS } from './params.ts';

/** Derived from the list: adding a row adds a language everywhere. */
export type LocaleId = (typeof LOCALES)[number]['id'];
/** What is stored: a language, or follow Windows. */
export type Choice = LocaleId | 'auto';

/** A core message (crates/ade-core/src/msg.rs): a code and named arguments, never a sentence. */
export type MsgArg = number | string | string[] | Msg | Msg[];
export type Msg = { code: string; args?: Record<string, MsgArg> };
/** A core text as it arrives: a message, or a sentence that was stored before step 6. */
export type CoreText = Msg | string;
/** What the agent host said, as the core let it through (§3.3). Never a bare string, never a core code. */
export type HostMsg = { code: `host.${string}`; args?: Record<string, string | number> };

export type Key = keyof Source;
export type CoreKey = Extract<Key, `core.${string}` | `host.${string}`>;
export type UiKey = Exclude<Key, CoreKey>;
export type Catalog = Record<Key, string>;

export type ParamKind =
  | 'string'            // text the UI itself supplies: a formatted time, a key name, a name the user saved
  | 'data'              // agent, model or repository text: a path, a command, a tool's target
  | 'number'            // formatted; usable in plural
  | 'list'              // readonly string[]
  | 'name'              // a short name: another key (a stage, a built-in role) or the user's own name for the thing
  | 'msg'               // a whole message: a core text or a descriptor. Stands last in every template (§7.2)
  | 'slot'              // a rich-text tag the component fills
  | readonly string[];  // a select: exactly these values
/** `string?`, `data?`, `list?`, `name?`, `msg?`: the parameter may be null, and the template tests for it. */
export type ParamSpec = ParamKind | `${'string' | 'data' | 'list' | 'name' | 'msg'}?`;

type P = typeof PARAMS;
export type ParamKey = keyof P & UiKey;
type Val<S> =
  S extends readonly (infer V)[] ? V
  : S extends `${infer K}?` ? Val<K> | null
  : S extends 'number' ? number
  : S extends 'list' ? readonly string[]
  : S extends 'name' ? Txt | string
  : S extends 'msg' ? Txt | CoreText
  : string;
export type ParamsOf<K extends ParamKey> = { [N in keyof P[K] as P[K][N] extends 'slot' ? never : N]: Val<P[K][N]> };
export type SlotNames<K extends ParamKey> = { [N in keyof P[K]]: P[K][N] extends 'slot' ? N : never }[keyof P[K]];
/** A descriptor: which message, with which values. Made without a language, rendered with one. */
export type Txt = { [K in UiKey]: K extends ParamKey ? { k: K; p: ParamsOf<K> } : { k: K } }[UiKey];
export type TFn = <K extends UiKey>(key: K, ...params: K extends ParamKey ? [ParamsOf<K>] : []) => string;
```

```ts
// params.ts (shape; one entry per UI key that has parameters or slots)
import type { ParamSpec, UiKey } from './types.ts';
export const PARAMS = {
  'status.running.sb': { n: 'number' },
  'run.round_of': { n: 'number', max: 'number' },
  'run.why.start_failed': { error: 'msg' },
  'run.apply.summary': { n: 'number', root: 'data', path: 'slot' },
  'run.revert.line': { path: 'data', why: 'msg' },
  'nav.inspector.toggle.tip': { open: ['yes', 'no'], keys: 'string' },
  'task.note.resolved': { tool: 'name', target: 'data', allow: ['yes', 'no'], reason: 'msg?' },
} as const satisfies { [K in UiKey]?: Record<string, ParamSpec> };
```

A key that is absent from `PARAMS` takes no parameters: `t('nav.new_task.btn')`. A key in `PARAMS` must be called with exactly those parameters, each of its kind: `t('run.round_of', { n: 2, max: 3 })`; `t('task.note.resolved', { …, allow: 'true' })` does not compile, because `allow` is `'yes' | 'no'`. A descriptor is checked the same way wherever it is made: every field that carries one is typed `Txt` (the reducer's notes, `FactCell.text`, the toast), never a loose `{ k, p }`. `core.*` and `host.*` keys are not in `PARAMS` and cannot be passed to `t`; they are reached only through `msg()` and `host()` (§2.6), and their arguments are defined by the registry.

**Built (2026-12-25)** as above (types.ts:9-55), with one addition the tree keeps, `Shown` (types.ts:31: a number a pure module hands on together with its format, `{ f: 'usd', v }`), and without `list`, `slot`, the select-value arrays and `SlotNames` (types.ts:33-38), which 6.U1a adds. `PARAMS` has 179 entries (params.ts:207), all of the kinds `number`, `name`, `string` and `data`, held against both catalogs (controls.test.mjs:997-1011, evidence.test.mjs:83).

**Revised on review (§0.7), for 6.U1a.** `ParamKind` gains four kinds, so that the lints of §6.2 can see what a value is:
- `count` (things counted) splits from `number`, which keeps a factor, a status, a version, an index. A `count` printed outside a plural fails in every language whose plural categories are more than `other`, unless the key is on the label-value list of `tests/i18n-allow.json` (`Unfinished parts: {n}`, `{k} of {n}`, `Sent back {n} of {cap}`). The tree's check of English singulars looks only for "1 <word ending in s>" and exempts "times" (controls.test.mjs:985-1005), so en ships `{n} background wake-ups held` and `Sent back {n} times before handing in` with `n` 1 (TL-7).
- `int`: an identifier that is a number (a process exit code, an HTTP status, a port, a process id, a line, a major version). Its template uses `{x, int}`; an argument named `code`, `status`, `exit`, `port`, `pid`, `line` or `major` must be of this kind. Today `core.runtime.install_exit` gets a number from Agents.tsx:615 and `format.ts` groups it (`1,603`; format.ts:185) (TL-8).
- `time`: a moment as milliseconds since the epoch, rendered only through a format: `{x, ago}`, `{x, clock}`, `{x, stamp}`, `{x, ahead}` (§2.4, §2.5). A formatted time passed as a `string` is what keeps `resetTime`'s 12-hour en clock and `toLocaleTimeString` out of every lint today (params.ts:35, 154) (TL-9).
- `list` for every list that code joins today and passes as a `string` (`agent.switch.dropped`, `roles.runtime.lacks`, `agents.isolation.none` and `.some`, `ev.unchecked.suggest`, `ev.foreign`, `ev.receipt.checks` and `.tests_changed`, `ev.preview.turn_checks` and `.after_checks`; params.ts:21-176), formatted by `{x, list}`, `{x, and}` or `{x, or}` (TL-5).

`params.ts` also exports `FRAMES`: for every key written to be inserted into another template (a fragment, such as `ctl.op.effort` "changing the effort"), the templates it goes into, core ones included (`ctl.op.*` into `core.task.ctl.busy` and `core.task.ctl.not_offered`). The window alone turns such an id into a fragment, so the window's data names the frames and the registry keeps its kinds. The context file prints the frames on both sides, and the catalog test requires every frame `FRAMES` names to exist, so a fragment and its frames change in the same commit (§7.2 rule 4's addition, TL-5; before the cut `staged.mjs` required them in the same batch of translations).

### 2.3 Key naming

1. A key is 2 to 5 segments of `[a-z0-9_]` joined by dots, at most 60 characters: `area.thing[.part][.role]`.
2. The first segment is one of: `app`, `nav`, `status`, `guard`, `palette`, `settings`, `home`, `compose`, `task`, `changes`, `inspector`, `memory`, `project`, `checks`, `plan`, `gate`, `pipeline`, `run`, `compare`, `providers`, `roles`, `stage`, `role`, `tool`, `decision`, `kind`, `flag`, `preset`, `model`, `sev`, `time`, `money`, `key`, `sep`, `common`, `err`; for step 5 (§8.3) `effort`, `ctl`, `question`, `workflow`, `subtask`, `meter`; and the two reserved ones `core`, `host`.
3. A key names what the text is for, never the text: `run.action.apply.btn`, not `apply_to_project` and not `应用到项目`.
4. Two places share a key only when a translator would have to translate them identically in every language. The same Chinese word with different meanings gets different keys (通过: `checks.passed`, `run.plan.approve.btn`, `gate.sign_off.btn`). `common.*` is closed: `common.cancel.btn`, `common.close.btn`, `common.save.btn`, `common.delete.btn`, `common.confirm.btn`, `common.retry.btn`, `common.copy.btn`, `common.expand.btn`, `common.collapse.btn`, `common.none`, `common.more`, `common.hidden_chars.tip`.
5. The last segment says what kind of element shows the text, when it is one of these: `.btn` button, `.chip` chip or badge, `.tab` tab or segment, `.th` table header, `.title` heading, `.label` field label, `.tip` tooltip, `.aria` screen-reader label only, `.ph` placeholder, `.hint` secondary line, `.empty` empty-state title, `.desc` description, `.sb` status bar item, `.toast` toast, `.short` the short form of the key without `.short`. The length budget of §5.3 is checked by this suffix.
6. **Tables keyed by an id.** The key is `<table>.<id>[.part]`, and the id segment is written by hand when the key is added: lower case, every run of other characters as `_` (`tool.mcp_ade_run_check`, `tool.read`, `preset.glm_cn.note`). That rule is for naming keys. **It is never a lookup.** At run time an id that comes from outside the UI's own code (a tool name from the model or the host, a check id, a role id, a state from the core) is looked up in an exact `Map` from the id as it arrives to its keys (`TOOLS.get(name)`), written out row by row in the pure module `src/ids.ts` (§2.7). `READ`, `read ` and `mcp-ade-run-check` are not `Read` and `mcp__ade__run_check`: they find no row, and the raw id is shown with the generic icon. No key is built from such an id, no plain object is indexed with one (`constructor` and `__proto__` are ids too), and `I18n` has no "does this key exist" function. An id of a union the UI's types know (`StageKind`, `Grade`, a severity) may form a key in a template literal, which the type check verifies.
7. Sentences are whole messages with named parameters. Nothing is glued in code: no prefix plus value, no noun plus separately translated verb, no punctuation outside a template, no two translated pieces joined by a separator typed in code. Scan rules S5 and S6 enforce this (§6.1); several facts in a row are joined by one helper with `sep.dot`.

One example for every group of the UI inventory:

| Group | Today | After |
|---|---|---|
| 1 plain label | `<span>新任务</span>` (Sidebar) | `"nav.new_task.btn": "新任务"` · `{t('nav.new_task.btn')}` |
| 1 same word, other meaning | 拒绝 in Approvals, Memory, ProposalBanner | `inspector.approval.deny.btn` (拒绝), `memory.proposal.reject.btn`, `plan.proposal.reject.btn` (驳回, §7.1) |
| 2 subject glued to predicate | `` `让${role.name}开始` `` (Plan) | `"plan.item.start_with.btn": "让{role}开始"` / en `"Start with {role}"` |
| 2 optional clauses | `` `审查要求修改${c.high ? ` · ${c.high} 高` : ''}…` `` (causeText) | `"run.cause.review": "审查要求修改{high, plural, =0 {} other { · # 高}}{medium, plural, =0 {} other { · # 中}}"` |
| 2 words around a control | `从<input type="date"/>开始` | `"plan.proposal.start_from": "从 <date/> 开始"` with the slot `date` (§2.6) |
| 2 rich sentence | `把 <b>{n} 个文件</b>的改动应用到 <span className="mono">{root}</span>：…` | `"run.apply.summary": "把 <b>{n, plural, other {# 个文件}}</b>的改动应用到 <path>{root}</path>：只写进工作区里的文件，不提交，也不推送。"` |
| 2 agent or repository text inside a sentence | `内核撤回了越权改动：<Plain className="mono" text={path} />（{revertWhy(…)}）` | `"run.revert.line": "内核撤回了越权改动 <mono>{path}</mono>。原因：{why}"` with `path` of kind `data` and `why` of kind `msg`, last (§7.2 rule 5) |
| 2 heading plus continuation lines | `启动后，{role}能够` then `<Cap>读写 …</Cap>` | A neutral heading and complete sentences: `"home.preview.can.title": "{role}可以"`, `"home.preview.cannot.title": "{role}不能"`, each `Cap` one message (`home.preview.can.read_write`, …) that reads alone in every language |
| 3 count | `{waiting.length} 个流水线等你决定` | `"status.waiting.sb": "{n, plural, other {# 个流水线等你决定}}"` / en `"{n, plural, one {# pipeline waits for you} other {# pipelines wait for you}}"` |
| 3 ordinal | `` `第 ${run.round} 轮 / 最多 ${max} 轮` `` | `"run.round_of": "第 {n} 轮 / 最多 {max} 轮"` / en `"Round {n} of {max}"` |
| 3 zero written specially | `'无待确认'` / `` `${n} 条待确认` `` | `"guard.memory.status": "{n, plural, =0 {无待确认} other {# 条待确认}}"` |
| 4 time and money | `ago(t)`, `` `$${x.toFixed(2)}` `` | `fmt.ago(t)`, `fmt.usd(x)` (§2.5). A relative time stands after a colon as a value, because "just now" takes no particle or preposition: `"memory.verified_ago": "确认于：{when}"` / en `"Confirmed: {when}"` |
| 5 built-in names | `STAGE_NAME`, `STATE_LABEL`, `META[tool].label`, role names from the core | `stage.<kind>.name`, `task.state.<state>`, `tool.<id>` and `tool.<id>.doing`, `role.<id>.name`: translated by id at render, through the exact tables of rule 6 |
| 6 tooltip, placeholder, aria | `title="同一个要求交给两条流水线…"`, `aria-label="最小化"` | `title={t('compose.mode.best2.tip')}`, `aria-label={t('nav.window.minimize.aria')}` |
| 6 text with a shortcut | `` `${open ? '收起' : '打开'}审批、网络和审计（Ctrl I）` `` | `"nav.inspector.toggle.tip": "{open, select, yes {收起} no {打开}}审批、网络和审计（{keys}）"` with `keys: i18n.keys(['ctrl', 'I'])`. Key names are catalog text (`key.ctrl`, `key.shift`, `key.enter`, `key.esc`), so a language whose keyboards name the keys otherwise needs only its catalog; the letter of a shortcut is passed as it is |
| 6 braces that are text | `'会请求 {地址}/chat/completions 和 {地址}/models。'` (Providers) | `"providers.url.requests.openai": "会请求 <mono>{base}/chat/completions</mono> 和 <mono>{base}/models</mono>。"` with `base` the address as typed, or `t('providers.url.word')` while the field is empty. No message needs a literal brace |
| 7 core text shown as is | `<div className="ac-why">{a.reason}</div>` | `<MsgText m={a.reason} />` → `"core.policy.ask.protected": "修改受保护路径 {path}（规则 {glob}）"` |
| 8 string used as id | `missing === '阶段不允许'` | `type Missing = 'key' \| 'model' \| 'folder' \| 'prompt' \| 'role' \| 'item' \| null`; text from `home.send.missing.<id>` |
| 9 text that becomes model input | `TEMPLATES[i].prompt` | `home.tpl.<id>.label`, `home.tpl.<id>.prompt`: the user's own editable words, in the language of the moment (§3.6); always in the reviewed set of §6.2 |
| 10 text in CSS | `.f-sug::before { content: '建议：' }` | `"run.finding.suggestion": "<label>建议：</label>{text}"`; the rule is deleted |
| 11 short form for a tight slot | `'净室'` / `'内核'` typed in `StageMap` | `run.col.clean` / `run.col.clean.short`, `run.col.core` / `run.col.core.short` |
| 12–13 | fonts, `lang`, IME, separators | §4, §5 |
| 14 mock | stand-ins for core sentences | the same `Msg` codes the core sends; sample content stays as it is |

**Revised 2026-12-25 (the tree wins; §0.6.1).**
- **Rule 1:** a segment after the first may hold `-` where it is a registry id that has one (the runtime ids: `runtime.claude-code.name`; controls.test.mjs:846, 850).
- **Rule 2:** the list of first segments is the test's `FIRST` set (controls.test.mjs:810-816). It holds the list above and what each step added: the runtime layer's `agent`, `agents`, `coverage`, `isolation`, `doctor`, `install`, `onboard`, `action`, `caps`, `runtime`, `app_tool`, `call`, `approval`; step 6's `ev`; the document-projects build's `doc`, `xls` and `change`. `tool` stays in the list but has no key any more.
- **Rule 5** binds the keys this build adds. The keys of steps 5 and 6, of the runtime layer and of the document-projects build keep their names (146 of the 765 UI keys of 2026-12-25 carry a suffix), because other specs' tests hold them to their appendices. §5.3's budget therefore covers the keys with a suffix, and the layout gate in both languages and the pseudo-language covers the rest.
- **Rule 6 and group 5:** the window names a tool call by its action class (`action.<class>.label`, `.verb`) and an app tool by its id (`app_tool.<id>`), through `src/call.ts`, never by the name a runtime gives the tool. `TOOLS` and `tool.<id>` are not built; the running form of the working line is `action.<class>.doing` for the 16 classes and `app_tool.<id>.doing` for the app tools, one whole phrase each (正在读文件… / Reading a file…), and `task.working.generic` for a tool map's own label or a raw name, which is drawn as data beside it; `task.working.tool` (「{tool}中…」, "{tool} in progress…", which reads "Internal in progress…") is deleted (§0.7 TL-4). The exact-table rule holds for every other id table (§2.7's addition).
- **Rule 6 and `hasKey` (§0.7 F22; the tree wins).** The tree builds keys from registry ids and asks whether a key exists: `hasKey` (runtimes.ts:21) looks a key up in the source catalog's `Map`, `regLabel` takes a `name_key` from a runtime entry file (runtimes.ts:25; claude-code.json:4 `runtime.claude-code.name`), `productLabel` builds `runtime.<id>.product` (runtimes.ts:38), and 12 template-literal key sites in controls.ts, runtimes.ts and Controls.tsx build keys from ids. That stays, for keys that registry data names: a `Map` lookup cannot reach a prototype member, and an id without a key is shown as data. `no key is unused` (§9.2) therefore also reads the built-in entry files' `name_key` values and knows the families built from registry ids (`runtime.<id>.name` and `.product`, `app_tool.<id>` and `.doing`, `action.<class>.*`, `ctl.thinking.<level>.tab`).

### 2.4 Message syntax

```
message  = { text | arg | tag }
arg      = "{" name "}"
         | "{" name "," format "}"
         | "{" name "," "plural" "," { pselector "{" message "}" } "}"
         | "{" name "," "select" "," { key "{" message "}" } "}"
format   = "int" | "money" | "cap" | "size" | "duration" | "compact" | "percent" | "list" | "and" | "or"
         | "ago" | "clock" | "stamp" | "ahead"
pselector= "=" digits | "zero" | "one" | "two" | "few" | "many" | "other"
tag      = "<" name ">" message "</" name ">"  |  "<" name "/>"
name,key = [a-z] { [a-z0-9_] }
```

Whitespace around `,` and between a selector and its `{` is ignored. There is no escape syntax: `{` and `}` are always syntax, `'` is an ordinary character, and a `<` that is not followed by a letter or `/` is ordinary text. No message of the product needs a literal brace (§2.3, group 6); if one ever does, it takes the brace as a parameter. Nesting is at most three deep.

Semantics, with `v` the value of `name`:

| Form | Result |
|---|---|
| `{name}` | A string: `guard(v)` (below). A number: `fmt.num(v)`. A string array: each entry guarded, joined as `fmt.list`. A descriptor, a `Msg` or a stored sentence: rendered first (§2.6), then inserted. A `Msg` array: each rendered, one per line (joined with a line break; the element that shows it keeps line breaks). |
| `{name, int}` | The integer without grouping (`1234`): line numbers, exit codes, ports. |
| `{name, money}` / `{name, cap}` | `fmt.usd(v)` / `fmt.usdCap(v)`. |
| `{name, size}` | `fmt.size(v)`, `v` in bytes. |
| `{name, duration}` | `fmt.duration(v)`, `v` in milliseconds. |
| `{name, compact}` / `{name, percent}` | `fmt.compact(v)` (token counts) / `fmt.percent(v)`, `v` from 0 to 1. |
| `{name, list}` / `{name, and}` | `fmt.list(v)` (ids and paths: `a、b、c`) / `fmt.and(v)` (names in a sentence: `a、b和c`, `a, b, and c`). |
| `{name, or}` | `fmt.or(v)`: `Intl.ListFormat`, type disjunction (`a、b或c`, `a, b, or c`), for a list that a sentence negates or offers as a choice (added on review, §0.7 TL-5). |
| `{name, ago}` / `{name, clock}` / `{name, stamp}` / `{name, ahead}` | A parameter of kind `time` (§2.2's addition): `fmt.ago(v)`, `fmt.clock(v)`, `fmt.stamp(v)`, `fmt.ahead(v)`. A time is never passed formatted (§0.7 TL-9). |
| `{name, plural, …}` | `v` must be a number. The branch `=N` with `N === v` wins; else the branch named `new Intl.PluralRules(locale).select(v)`; else `other`, which is required. Inside the chosen branch `#` is `fmt.num(v)` (the nearest enclosing plural). |
| `{name, select, …}` | For a parameter declared with its values (`['yes', 'no']`): the branch whose key equals `v`; else `other`. Booleans are passed as `'yes'` / `'no'`. **Presence**, for an optional parameter: when it is absent, `null`, `''` or an empty list the branch `none` is taken, else `other`, whatever the value. A `core.*` or `host.*` template uses `select` only as this presence test. |
| `<name>…</name>`, `<name/>` | In rich rendering (`T`), the slot `name` wraps the inner parts, or stands alone. In string rendering (`t`, `msg`), tags are dropped and the inner text is kept. |

**`guard(v)`** (`guard.ts`), applied to every string and every list entry at the moment it is inserted, in UI, core and host messages alike:
1. `reveal(v)`: every character of `HIDDEN_RANGES` becomes `⟦U+XXXX⟧`. As built (§0.7 F19), this is `src/hidden.ts`'s `reveal` (hidden.ts:119), handed to the guard unchanged; its ranges (hidden.ts:13-35) are the core's `reveal_hidden`'s, held together by `tests/hidden.test.mjs` and `tests/fixtures/hidden-mirror.json`, and `api.ts` keeps re-exporting it from `./hidden`. The list this item gave (U+200B–200F, U+202A–202E, U+2060–2064, U+2066–2069, U+FEFF) is a part of those ranges.
2. If the result holds a character of a right-to-left script, it is wrapped in U+2068 and U+2069, so the words of the sentence around it keep their order. A value without such a character is inserted as it is: a path copied out of a message carries no invisible character (0.3 item 10).
3. A value longer than 20,000 characters is cut there with `…`.

A rendered message is never passed through `reveal` again (the isolates of step 2 would be marked). In rich rendering a `data` parameter is drawn by `Plain` (`ui.tsx`): the guarded text, the class `hid` and the tooltip `common.hidden_chars.tip` when step 1 found something.

Rules that keep the UI's plain-text guarantee:
- Values are inserted into the parsed tree, never into the template string, and are never parsed. A value containing `{x}`, `<b>` or `</b>` is shown as those characters.
- The output is a string or an array of React nodes whose leaves are strings. Nothing in `src/i18n/` uses `dangerouslySetInnerHTML`, `innerHTML` or a Markdown renderer, and the scan (§6.1) fails on those words anywhere in `src/`.
- A slot is a function supplied by the calling component, chosen by name from a fixed set the component passes; a template cannot name an element, an attribute, a class or a URL. Slots are resolved in `format.ts` (`formatToParts(template, params, slotNames)`), so the Node tests see every tag of every key.
- **Nothing here throws, and nothing is blank.** A missing parameter renders as `{name}`. A value of the wrong type is shown through `String()`, guarded. An unparseable template renders as its raw text. A custom tag with no slot function shows its inner text (in a development build with the tag name around it). All four are test failures (§9.2), not run-time errors.

`parse` results are cached per catalog and key.

**Built (2026-12-25)** in `format.ts` (§0.6.1): the grammar without the formats `list` and `and`; tags are parsed, and dropped in string rendering, but there is no rich renderer, and a test forbids tags in every template (controls.test.mjs:864) until 6.U1a; nesting is at most three deep; nothing throws, and an unparseable template renders as its raw text. The guard: `makeGuard` does steps 2 and 3 (guard.ts:10-37). Step 1's `reveal` was not moved: it lives in `src/hidden.ts`, `api.ts` re-exports it (api.ts:1156), and react.tsx imports it from `api.ts` and hands it to the guard (react.tsx:5, 40); the tree wins, so `guard.ts` stays free of imports; read "handed in" wherever this spec says "moved" (corrected on review, §0.7 F19).

### 2.5 Formatting helpers (`fmt.ts`)

`makeFmt(spec: { id: string; region: string; format: LocaleInfo['format'] }, text: { list: string; justNow: string; under(amount: string): string }, now: () => number = Date.now): Fmt`. `text` is the catalog's `sep.list`, `time.just_now` and `money.under` (the helpers themselves import nothing). One `Fmt` per language and region, cached. Every `Intl` object is created once per `Fmt`.

**Words come from the language, digits and dates from the region.** `id` is the language shown (`en`). `region` is the tag numbers and dates follow: the same as `id`, unless the Windows lists name a region of that language (`en-GB`), which `regionFor` (§4.2) then passes here. Unit words, relative time, compact suffixes, list conjunctions and language names are made with `id`; every digit string, the decimal mark, money, percentages, dates, times and the first day of the week with `region`. A British user reads `22 Dec` and weeks that start on Monday in the same English sentences in which an American user reads `Dec 22` and weeks that start on Sunday, and a South African user (`en-ZA`) reads a decimal comma, `1,5`.

```ts
export type Fmt = {
  /** Grouped number; at most `frac` fraction digits (default 3, as `Intl` does). */
  num(n: number, frac?: number): string;
  /** Integer without grouping. */
  int(n: number): string;
  /** The decimal mark of the region: what a typed number is read with (§4.4). */
  decimal: '.' | ',';
  /** An amount spent. USD, narrow symbol. Under half a cent (and not 0): `text.under` of one cent.
   *  Under 1: three fraction digits when the third is not 0, else two. From 1: two. */
  usd(n: number): string;
  /** A limit the user set: 0 to 2 fraction digits ("$6", "$1.5"). */
  usdCap(n: number): string;
  /** An amount in a currency a runtime reports itself (added on review): the region's digits and the currency's own
   *  symbol (`currencyDisplay: 'symbol'`, which tells CN¥ from ¥ where `narrowSymbol` would not); a code that is not
   *  three letters A to Z (on which `Intl` throws): `num(amount)`, a no-break space and the code, guarded. */
  money(amount: number, currency: string): string;
  /** Bytes, 1024-based, with the fixed symbols B, KB, MB after a no-break space; at most 1 fraction digit. */
  size(bytes: number): string;
  /** Coarse: seconds under 60 s, minutes under 60 min (rounded), hours and minutes above. */
  duration(ms: number): string;
  /** Precise: milliseconds under 1 s, one fraction digit of seconds under 60 s, minutes and seconds above. */
  elapsed(ms: number): string;
  /** `text.justNow` under 45 s; then minutes, hours, days. */
  ago(t: number): string;
  /** Local time, 24-hour, hour:minute:second. */
  clock(t: number): string;
  /** A moment: hour and minute when it is today, else month, day, hour and minute. */
  stamp(t: number): string;
  /** A moment ahead, such as when a plan's usage resets (added on review): hour and minute today; the weekday,
   *  hour and minute within six days; else month, day, hour and minute. 24-hour, as `clock`. */
  ahead(t: number): string;
  /** A plan date "YYYY-MM-DD" as month and day ("12月22日", "Dec 22", "22 Dec" in en-GB); computed in UTC. */
  day(iso: string): string;
  /** The same with the year and the weekday, for the text beside the date field. */
  dayFull(iso: string): string;
  /** A month heading: with the year in January and at the left edge ("2026年12月", "Dec 2026"), else the month alone.
   *  Its first character is upper-cased with `toLocaleUpperCase(id)`, in every language ("dic 2026" becomes "Dic 2026"). */
  month(year: number, month0: number, withYear: boolean): string;
  /** Monday is 1, Sunday is 7: `Intl.Locale(region).getWeekInfo()`, or its older `weekInfo` getter; 1 when the runtime has neither. */
  weekStart: number;
  /** Ids and paths: joined with the catalog's `sep.list`. No "and". */
  list(items: readonly string[]): string;
  /** Names in a sentence: Intl.ListFormat, type conjunction, style long. */
  and(items: readonly string[]): string;
  /** A choice, or a list a sentence negates (added on review): Intl.ListFormat, type disjunction, style long. */
  or(items: readonly string[]): string;
  /** A count that is read at a glance, such as tokens: Intl compact notation, at most one fraction digit ("1.2万", "1.2M"). The exact number goes into the tooltip with `num`. */
  compact(n: number): string;
  /** A share from 0 to 1, without fraction digits ("4%"). */
  percent(x: number): string;
  /** A language's name in the language shown: Intl.DisplayNames of a row's `nameTag`. */
  languageName(tag: string): string;
  /** The plural category of `n` in the language shown. */
  plural(n: number): Intl.LDMLPluralRule;
};
```

Fixed choices:
- **Money is US dollars in every language** (it is what the SDK reports). `Intl.NumberFormat(region, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol' })`: the symbol's place and the decimal mark follow the region. These two helpers replace `usd` (Run.tsx, Compare.tsx), every `` `$${x.toFixed(n)}` `` (two, three and four digits today) and `budgetText`; the words 美元 in two labels become `{max, cap}`. A turn that cost `$0.0004` reads "under $0.01", not `$0.00`. *Added on review (§0.7 F6):* a runtime may report usage in its own currency (Controls.tsx:1600 formats it with `new Intl.NumberFormat(locale, { style: 'currency', currency })` today); that amount goes through `fmt.money(amount, currency)`, never through `usd`.
- **A number and its unit word** (`duration`, `elapsed`): the word comes from `Intl.NumberFormat(id, { style: 'unit', unit, unitDisplay: 'short' }).formatToParts`, the number from `num` (the region), and the gap between them is the row's `format.unitGap` when it is a string, else what `Intl` puts there. The parts of a duration are joined with the row's `format.partGap`. So Chinese keeps the space this UI writes between a number and its word (`1 小时 5 分钟`, as `span` and `ago` do today) and English takes what `Intl` puts there; a later language that sets numbers and words otherwise says so in its row, not in code. *Corrected on review (§0.7 TL-8):* Chinese's `unitGap` is U+00A0, so a line never ends between a number and its word, as the catalogs write it (`{n}` and U+00A0 and 个); the parts of a duration stay joined by U+0020, where a line may break. `duration` replaces `span` (runinfo.ts); `elapsed` replaces `elapsed` (util.tsx) and the bare `{(ms / 1000).toFixed(1)}s` in Plan.tsx and Run.tsx.
- **Relative time**: `Intl.RelativeTimeFormat(id, { numeric: 'always', style: format.ago }).formatToParts`, with the same `unitGap` rule at the edges of the number, and the number from `num`.
- **Sizes** are `num(v, 1)`, a no-break space and `B`, `KB` or `MB` in every language (what `Intl` prints, `512 byte` and `1.5 kB`, is neither what this UI writes today nor what its users read). `fmt.ts` holds these three symbols; no template types a unit.
- **Dates**: `Intl.DateTimeFormat(region, { month: 'short', day: 'numeric', timeZone: 'UTC' })` over `Date.UTC(y, m - 1, d)`. Plan data, aria values and `<input type="date">` values stay ISO.
- **Numbers that are identifiers** (ports, commit ids, run ids, line numbers in `file:line`) are passed as strings or use `{x, int}`.
- Formats follow the chosen UI language and its region, not the Windows regional format: one screen never mixes two conventions.
- Saturday and Sunday are the weekend in both languages. `Plan.tsx` labels the first day of each week by `fmt.weekStart` (today: Monday, `wd === 1`). TypeScript 5.9's library has no `getWeekInfo`: `fmt.ts` declares the two members it reads in a local interface.
- **Every helper is total.** A value that is not a finite number, a date that does not parse and a negative size give `—`; `list` and `and` pass anything that is not a string through `String()`. No helper throws: the `Intl` calls that do (F19) are never reached with such a value.

**The exact strings.** `tests/i18n.test.mjs` compares every cell of this table (and the same calls for a later language's row), with `now` fixed at 2026-12-22 21:30 local time. They are what Node 26.15 (ICU 78.3, CLDR 48) prints for the rules above; `⍽` stands for U+00A0. When a Node upgrade changes a cell, the table is changed on purpose, in the same commit.

| Call | zh-CN | en | en, region en-GB |
|---|---|---|---|
| `num(12345.678)` | 12,345.678 | 12,345.678 | 12,345.678 |
| `int(12345)` | 12345 | 12345 | 12345 |
| `usd(1.84)` | $1.84 | $1.84 | $1.84 |
| `usd(0.042)` | $0.042 | $0.042 | $0.042 |
| `usd(0.0004)` | 不到 $0.01 | under $0.01 | under $0.01 |
| `usd(0)` | $0.00 | $0.00 | $0.00 |
| `usd(1234.5)` | $1,234.50 | $1,234.50 | $1,234.50 |
| `usdCap(6)` | $6 | $6 | $6 |
| `usdCap(1.5)` | $1.5 | $1.5 | $1.5 |
| `money(1234.5, 'EUR')` | €1,234.50 | €1,234.50 | €1,234.50 |
| `money(1234.5, 'CNY')` | ¥1,234.50 | CN¥1,234.50 | CN¥1,234.50 |
| `size(512)` | 512⍽B | 512⍽B | 512⍽B |
| `size(1536)` | 1.5⍽KB | 1.5⍽KB | 1.5⍽KB |
| `size(5242880)` | 5⍽MB | 5⍽MB | 5⍽MB |
| `duration(42000)` | 42⍽秒 | 42 sec | 42 sec |
| `duration(3900000)` | 1⍽小时 5⍽分钟 | 1 hr 5 min | 1 hr 5 min |
| `duration(7200000)` | 2⍽小时 | 2 hr | 2 hr |
| `elapsed(840)` | 840⍽毫秒 | 840 ms | 840 ms |
| `elapsed(12300)` | 12.3⍽秒 | 12.3 sec | 12.3 sec |
| `elapsed(200000)` | 3⍽分钟 20⍽秒 | 3 min 20 sec | 3 min 20 sec |
| `ago(now − 20 s)` | 刚刚 | just now | just now |
| `ago(now − 5 min)` | 5⍽分钟前 | 5 minutes ago | 5 minutes ago |
| `ago(now − 1 min)` | 1⍽分钟前 | 1 minute ago | 1 minute ago |
| `ago(now − 2 h)` | 2⍽小时前 | 2 hours ago | 2 hours ago |
| `ago(now − 3 d)` | 3⍽天前 | 3 days ago | 3 days ago |
| `clock(09:05:07)` | 09:05:07 | 09:05:07 | 09:05:07 |
| `stamp(today 09:05)` | 09:05 | 09:05 | 09:05 |
| `stamp(yesterday 09:05)` | 12月21日 09:05 | Dec 21, 09:05 | 21 Dec, 09:05 |
| `ahead(today 18:00)` | 18:00 | 18:00 | 18:00 |
| `ahead(tomorrow 09:05)` | 周三09:05 | Wed 09:05 | Wed 09:05 |
| `ahead(2027-01-01 09:05)` | 1月1日 09:05 | Jan 1, 09:05 | 1 Jan, 09:05 |
| `day('2026-12-22')` | 12月22日 | Dec 22 | 22 Dec |
| `dayFull('2026-12-22')` | 2026年12月22日周二 | Tue, Dec 22, 2026 | Tue, 22 Dec 2026 |
| `month(2026, 11, true)` | 2026年12月 | Dec 2026 | Dec 2026 |
| `month(2026, 11, false)` | 12月 | Dec | Dec |
| `list(['a','b','c'])` | a、b、c | a, b, c | a, b, c |
| `and(['a','b','c'])` | a、b和c | a, b, and c | a, b, and c |
| `or(['a','b','c'])` | a、b或c | a, b, or c | a, b, or c |
| `compact(1234)` | 1234 | 1.2K | 1.2K |
| `compact(15234)` | 1.5万 | 15.2K | 15.2K |
| `compact(1200000)` | 120万 | 1.2M | 1.2M |
| `compact(1000000)` | 100万 | 1M | 1M |
| `percent(0.038)` | 4% | 4% | 4% |
| `languageName('en')` | 英语 | English | English |
| `languageName('zh-Hans')` | 简体中文 | Simplified Chinese | Simplified Chinese |
| `decimal` | . | . | . |
| `weekStart` | 1 | 7 | 1 |
| `plural(1)`, `plural(1000000)` | other, other | one, other | one, other |
| `usd(NaN)`, `ago(NaN)`, `day('x')`, `size(-1)` | — — — — | — — — — | — — — — |

The `text` used for the table: `sep.list` as in §7.2, `time.just_now` 刚刚 / just now, `money.under` 不到 {amount} / under {amount}.

**Cut to two languages (§0.8).** The table had columns for ja, ko, es and the region es-MX; they are in the version before the cut, and a later language adds its own column. The row `and(['x','Implementador'])` went with Spanish, whose `y` becomes `e` there, and `languageName('ja')` became `languageName('en')`, the name the language list shows (Node 26.15 printed both new cells). The en-GB cell of `or` is corrected to the rule above, by which list words come from the language: `a, b, or c`, as `and` gives `a, b, and c` in that column; the review's `a, b or c` was what `Intl` prints for the region. With no comma language left, the number box's comma case is a region: `decimal` for `en-ZA` is `,` (§9.2). *Revised on review of the cut (§0.8, CUT-02):* the five-language plan capitalised es's month headings through a row field. `month` now upper-cases the first character of every heading, in every language: no zh-CN or en cell changes (2026年12月, Dec 2026), and a later language whose headings `Intl` writes in lower case (Node 26.15: es `dic 2026`, fr `déc. 2026`, it `dic 2026`, pt `dez. de 2026`, nl `dec 2026`, pl `gru 2026`, ru `дек. 2026 г.`) gets its capital with no code change. The fixture of §6.2 tests it (`Déc. 2026`).

**Built (2026-12-25)** in `fmt.ts:18-44`: `num`, `int`, `usd`, `usdCap`, `size`, `duration`, `elapsed`, `compact` (with fraction digits and rounding down, which step 5's meter needs; the tree wins), `percent`, `list` and `plural`, with their cells of the table tested for zh-CN and en (controls.test.mjs:648-681). `makeFmt`'s `text` has `list` and `under`. Not built: `decimal`, `ago`, `clock`, `stamp`, `day`, `dayFull`, `month`, `weekStart`, `and`, `languageName`, the `now` parameter and `time.just_now`; the region is always the language (make.ts:45). Outside `fmt`, 27 lines in 17 files format numbers or times themselves (util.tsx:80 with `toLocaleTimeString('zh-CN')`, controls.ts:538, Run.tsx:936 among them). 6.U1a builds the helpers and checks every column; 6.U2 to 6.U4 replace the 27 lines.

**Revised on review (§0.7 F6, TL-5, TL-8, TL-9).** `money`, `ahead` and `or` are added, with their rows; their cells are what Node 26.15 printed for the rules above on 2026-12-25 (now fixed at 2026-12-22 21:30, a Tuesday; "tomorrow" is a Wednesday). `ahead` replaces `resetTime` (controls.ts:496-506, a 12-hour clock in en, pinned by runtimes.test.mjs:622-637), and every reset time becomes a parameter of kind `time` (§2.2's addition). The zh-CN cells of `duration`, `elapsed` and `ago` now show U+00A0 between a number and its word. 6.U1a writes the table into `tests/i18n.test.mjs` with its columns, keyed by id; a column runs when its id is a row of `LOCALES`, so a later language adds its column and no code (§0.7 F2). The tree's tests of these cells (controls.test.mjs:646-690 at the review) change in 6.U1a.

### 2.6 React API (`react.tsx`)

```tsx
export type I18n = {
  locale: LocaleId;            // the language shown
  region: string;              // the tag numbers and dates follow (§2.5); `locale` itself unless Windows names a region of it
  choice: Choice | null;       // what is stored; null: never chosen (first run)
  /** What "follow Windows" gives now (§4.2). null until the Windows lists have arrived. */
  auto: LocaleId | null;
  /** Stores the choice, sets <html lang>, re-renders. For 'auto' it waits for the Windows lists first. */
  setChoice(c: Choice): Promise<void>;
  t: TFn;                                                    // a UI key to a string
  tx(d: Txt | null | undefined): string;                     // a descriptor to a string ('' for null)
  msg(m: CoreText | null | undefined): string;               // a core text to a string
  host(m: HostMsg | null | undefined): string;               // what the agent host said (§3.3)
  err(e: unknown): string;                                   // a rejected command: Msg, string or anything else
  /** A shortcut as text: key ids ('ctrl', 'shift', 'enter', 'esc') through `key.<id>`, anything else as it is, joined with a space. */
  keys(combo: readonly string[]): string;
  /** The same key in English, for matching a search only; never shown (§4.4). */
  alt: TFn;
  fmt: Fmt;
};
export function I18nProvider(props: { init: { locale: LocaleId; choice: Choice | null }; system: Promise<readonly string[]>; nav: readonly string[]; store: LocaleStore | null; children: ReactNode }): JSX.Element;
export function useI18n(): I18n;
/** A message with rich parts. A key with parameters must be given `p`; a key with custom tags must be given a function for each. */
export function T<K extends UiKey>(props: { k: K } & (K extends ParamKey
  ? { p: ParamsOf<K> } & ([SlotNames<K>] extends [never] ? {} : { slots: Record<SlotNames<K>, (children: ReactNode) => ReactNode> })
  : {})): JSX.Element;
/** A core text where it stands. A sentence stored before step 6 is Chinese whatever the interface language: it is wrapped in `<span lang="zh-CN">`. */
export function MsgText(props: { m: CoreText | null | undefined; className?: string }): JSX.Element;
/** A shortcut as key caps: `<Keys combo={['ctrl', 'enter']} />`. */
export function Keys(props: { combo: readonly string[] }): JSX.Element;
```

- Every component that shows text calls `const { t, fmt } = useI18n()`. `t`, `tx`, `msg`, `host`, `err`, `keys`, `alt` and `fmt` are new objects when the language or the region changes, so a `useMemo` or `useCallback` that builds text lists them in its dependencies (the palette's `cmds`, for one).
- `T` is typed like `t`: a wrong parameter name, a missing parameter and a missing slot function are type errors. Built-in tags of `T`, available without passing them: `b` → `<b>`, `mono` → `<span className="mono">`, `dim` → `<span className="dim">`, `num` → `<span className="num">` (tabular figures), `kbd` → `<Kbd>`, `label` → `<span className="lbl">`. Any other tag of the message is declared `'slot'` in `PARAMS` and filled by the component: a link, a button, an input (`<date/>`), an icon. A `data` parameter inside a rich message is drawn by `Plain` (§2.4).
- `tx` renders a descriptor: `t(d.k, d.p)` after rendering every `name` and `msg` parameter with `tx` or `msg`.
- `err(e)`: a `Msg` (an object with a string `code`) → `msg(e)`; a string → the string; anything else → `String(e)`, guarded.
- `react.tsx` also exports the context `RoleNames`. `App` wraps its tree in `<RoleNames.Provider value={roles}>`; `msg` reads it to resolve the arguments `role` and `roles` of a core message (§3.2). Without it a custom role shows its id.
- Module-level text is forbidden: a table of labels becomes a table of keys or descriptors (`TOOLS.get(name)?.label: UiKey`), and the component looks the text up.
- Prefilled prompts (`TEMPLATES`, the planner prompts, the item prompt) are read from the catalog at the moment of the click and written into the textarea: from then on they are the user's text.
- **Error boundaries.** `ui.tsx` gains `Boundary` (a class component with `getDerivedStateFromError`), placed around the sidebar, the main view, the inspector and each overlay. Its fallback is `app.view_failed.title` with a `common.retry.btn` that remounts the part. A value that breaks one part's render (F12) no longer blanks the window, and an approval that is waiting in the inspector stays answerable when the conversation fails, and the other way round.

**Built (2026-12-25):** `I18nProvider({ locale?, children })`, `useI18n` and `RoleNames` (react.tsx:14-43). The `I18n` object comes from `makeI18n` in a React-free file, `make.ts` (make.ts:35), with `locale`, `t`, `tx`, `msg`, `host`, `err`, `keys`, `shown` (for `Shown`) and `fmt`; the tree wins for that file, and the Node tests build an `I18n` directly. Its fallback for a missing key (the zh-CN template, then the key; make.ts:40) is removed in 6.U0: every catalog `satisfies Catalog`, so the case does not occur. Not built: `T`, `MsgText`, `Keys`, `setChoice`, `choice`, `auto`, `region`, `alt`, and `Boundary` (there is one boundary per approval card, Approval.tsx:47-51). `err()` is used at 40 sites; 44 `String(e)` sites and 46 `onError: (m: string) => void` props remain. 6.U0 builds `MsgText`, the `err` sites and `Boundary`; 6.U1a `T`, `Keys` and `alt`; 6.U1b `setChoice`, `choice`, `auto` and `region`.

### 2.7 Descriptors in the pure modules (6.U2)

These files keep type-only imports. They return keys (`UiKey`), descriptors (`Txt`) and small unions; no function in them returns display text, and no display text is stored in state or compared.

**`src/api.ts`** (types only change; `CoreText`, `Msg` and `HostMsg` are imported as types from `./i18n/types`):
- `PermissionEvent.reason: CoreText`; `ResolvedEvent.reason: CoreText | null`; `task_state.detail: CoreText | null`.
- `run_activity`: `{ kind: 'run_activity'; run: string; msg?: Msg | null; text?: string | null }` (the core sends `msg` from 6.C1; `text` is the old field).
- `AgentEvent`: `{ kind: 'status'; msg?: HostMsg; text?: string }`, `{ kind: 'error'; msg?: HostMsg; message?: string }`. The two string fields are what a core from before 6.C1 forwards; 6.J deletes them.
- `NetEvent`: `reason: CoreText | null` (connect), `reason: CoreText` (rejected).
- `AutoDenied.reason: CoreText`; `FlagKind` sensitive: `reason: CoreText`; `Why`: `error: CoreText` (four variants), `detail: CoreText` (invariant), and `apply_conflict` gains `refused?: CoreText`.
- `Preflight.errors: CoreText[]`, `warnings: CoreText[]`; `Changes.reason?: CoreText`; `FileChange.note?: CoreText`; `Compare.notes: CoreText[]`; `VerifyReport.problem: CoreText | null`.
- `Handoff` gains `task?: string`, `request?: string` (6.C4) and `review?`, `said?` (6.X2).
- `Status` gains `limits?: Limits` (§8.2); `api.systemLanguages: () => invoke<string[]>('system_languages')`.
- The re-export line becomes `export { STAGE_KINDS, STAGE_ROLE } from './runinfo';` (`STAGE_NAME` is gone). *Corrected on review (§0.7 F19):* `reveal` did not move; `api.ts` keeps `export { reveal } from './hidden';` (api.ts:1156), so the window and the core keep one mirror of the hidden ranges.
- `targetOf` unchanged.

Every one of these accepts the old string shape, so the UI works with a core from before or after the C milestones.

**`src/state.ts`**:

```ts
export type Decision = { state: 'pending' | 'allow' | 'deny' | 'cancelled'; by: string; reason: CoreText | null; requestId?: string };
/** What the agent is doing right now. */
export type Current = { t: 'starting' } | { t: 'thinking' } | { t: 'tool'; name: string } | { t: 'approval' } | { t: 'state'; state: string };
export type Note =
  | { t: 'host_status'; msg: HostMsg }
  | { t: 'host_error'; msg: HostMsg }
  | { t: 'resolved'; tool: string; target: string; allow: boolean; reason: CoreText | null }
  | { t: 'task_state'; state: string };
// Item: the note variant becomes
  | { id: number; type: 'note'; tone: 'info' | 'error' | 'state'; note: Note; detail?: CoreText | null }
// TaskView.current: Current | null          State.activity: Record<string, CoreText>
```

- `blank()`: `current: { t: 'starting' }`. `user`, `text`, `tool_result`: `{ t: 'thinking' }`. `tool_use`: `{ t: 'tool', name: ev.name }`. `permission`: `{ t: 'approval' }`. `task_state`: `e.state === 'running' ? t.current : isLive(e.state) ? { t: 'state', state: e.state } : null`.
- `status` → `note: { t: 'host_status', msg: hostMsg(ev) }`; `error` → `{ t: 'host_error', msg: hostMsg(ev) }`. `hostMsg` takes `ev.msg` when it is an object whose `code` starts with `host.`. Until 6.J the reducer also keeps the old string field of a core from before 6.C1, in a third note variant `{ t: 'host_old'; text: string }` that is drawn as data under the same label; 6.J deletes that variant. A host note never becomes a `CoreText`, so `msg()` and a `msg` parameter cannot take it.
- `permission_resolved` without a tool-use id → `note: { t: 'resolved', tool: e.tool, target: e.target, allow: state === 'allow', reason: e.reason }`.
- `task_state` (not running) → `note: { t: 'task_state', state: e.state }`, `detail: e.detail`.
- `run_activity`: `const a = e.msg ?? e.text; if (a) store it; else delete`.
- `STATE_LABEL` is deleted. Keys: `task.state.<state>` for the six states, through an exact table; a state without a row is shown raw.

Keys the views use for these: `task.current.starting`, `.thinking`, `.approval`, `.tool_raw` (`{name}`: a tool without a row); for a known tool the line is the tool's own `tool.<id>.doing` (读取中… / Reading…; 运行命令中… / Running a command…), one whole phrase per tool, because the labels are verbs for some tools and nouns for others and no shared frame works in either language. `task.note.resolved` (`{tool}` name, `{target}` data, `{allow}` yes or no, `{reason}` optional message, last); `task.note.state.<state>`, each a whole sentence. A host note is drawn with the visible label `task.note.host.label` (agent 进程 / Agent process) in front of `host(note.msg)`, so text the host chose is never read as the product speaking.

**`src/runinfo.ts`** (every `string` that was display text becomes the type shown):

| Export | Returns | Keys |
|---|---|---|
| `STAGE_NAME` | deleted | `stage.<kind>.name`, `stage.<kind>.doing` |
| `runPhase(r)` | `{ label: Txt; tone }` | `run.phase.preparing`, `run.phase.stage.<kind>`, `.verifying`, `.clean_room`, `.plan_wait`, `.needs_you`, `.deciding`, `.applying`, `.closing`, `.applied`, `.applied_forced`, `.kept`, `.superseded`, `.discarded` |
| `whyText(w)` | `Txt` | `run.why.<kind>`; `error` and `detail` are `msg` parameters, `files` a `list`; `run.why.apply_refused` when `w.refused` is set |
| `END_TEXT` | deleted | `run.end.<reason>` |
| `issueText(i)` | `{ text: Txt; tone }` | `run.issue.<kind>`; `ids` list; `high`, `medium`, `low`, `n`, `max` numbers; `run.issue.clean_room_missing` for the empty-id case |
| `GRADE` | `Record<Grade, { label: UiKey; chip: UiKey; desc: UiKey }>` | `run.grade.<grade>.label`, `.chip`, `.desc` |
| `FLAG_NAME` | deleted | `flag.patch.<kind>` |
| `checksText(v)` | `Txt` | `run.checks.setup_failed`, `.none`, `.all_ok` (`n`), `.ids` (`marks`: a `list` of check ids with ✓ or ✗, built in code from ids and two symbols) |
| `factLine(r, nameOf)` | `Txt[]` (the view joins with `sep.dot`) | `run.fact.plan_steps`, `.review_ok`, `.review_changes` (`provider`), `.review_none`, `.tainted`, `.rounds` (`n`), `.spent` (`usd`) |
| `fileStages(r)` | `Record<string, { kind: StageKind; round: number }[]>` | shown with `run.stage_round` (`stage` name, `round`); React key `kind:round` |
| `revertWhy(path, kind)` | `Txt` | `run.revert.git_rules`, `.read_only_stage`, `.test_config`, `.implementer_tests`, `.tester_scope`, `.out_of_scope` |
| `retryText(r)` | `Txt \| null` | `run.retry.prepare`, `.stage` (`stage` name), `.stage_unknown`, `.verify`, `.clean_room`, `.after_stage` |
| `span` | deleted | `fmt.duration` |
| `inputName(r, id)` | `Txt` | `run.input.plan`, `.clean` (`n`), `.verify` (`n`), `.attempt` (`stage` name, `round`), `.raw` (`id`) |
| `MapCol.label`, `MapCell` you-label, `MapRework.label` | `Txt`; `MapCol` gains `short?: Txt` | `run.col.<key>` and `.short`; `run.you.<state>`; `causeText` keys below |
| `causeText(r, c)` | `Txt` | `run.cause.user`, `.review` (`high`, `medium`), `.regressed` (`ids`), `.failed` (`ids`), `.setup_failed`, `.checks` |
| `siblingTaken(lanes, r)` | `'applying' \| 'applied' \| 'kept' \| null` | `run.sibling.<code>`; `AdoptBar` compares the codes |
| `groupPhase(lanes)` | `{ label: Txt; tone }` | `compare.phase.applying`, `.adopted`, `.adopted_forced`, `.kept` (`lane`), `.discarded`, `.waiting_other_working` (`lanes` list), `.both_working`, `.pick`, `.needs_you`, or a lane's own `runPhase` label |
| `compareRows(c, svc)` | `FactRow[]` (below) | `compare.row.<key>.th`, `compare.cell.<key>…` |
| `sameLabel(differ, same)` | `Txt` | `compare.same.rest`, `compare.same.all` (`n`) |
| `amountParts`, `AmountPart`, `STATE_WORD` | deleted | `compare.state.<state>` |
| new `taskTitle(task, runs)` | `Txt \| string` | `task.stage_title` (`run` string, `stage` name, `round`) for a task with a stage reference (`TaskView.stage` or `manifest.stage`) whose run is known; else the task's own name. The heading of the task view, the crumb, the palette entry and the sidebar row's tooltip all call it; `TaskRow`'s row label is `nav.task.stage_row` (`lane` optional, `stage`, `round`). The stored name of a stage task holds a kind id and is never shown where a stage reference exists. |
| `laneName`, `short`, `STAGE_KINDS`, `STAGE_ROLE`, `runActions`, `runDots`, `mapModel` (layout), `runItems`, the taint and input helpers | unchanged (ids, booleans, numbers) | |

```ts
export type FactCell = { text: Txt; cmp: string; tone: FactTone };
export type FactRow = { key: string; label: UiKey; a: FactCell; b: FactCell; differs: boolean; num: boolean };
```

`cmp` is the cell's facts as a language-neutral string (`files|additions|deletions`, the grade id, the service id and model, …); `differs` is `a.cmp !== b.cmp`. A cell with numbers marks them in its template (`"compare.cell.files": "<num>{files}</num> {files, plural, other {个文件}} <add>+{adds}</add> <del>−{dels}</del>"`) and the view renders it with `T`: nothing parses a finished string again.

**`src/util.tsx`**: `META` becomes `TOOLS: ReadonlyMap<string, { label: UiKey; doing: UiKey; icon: LucideIcon; kind }>`, one row per tool name exactly as the SDK and the core spell it. The keys of every exact table live in one pure module, `src/ids.ts` (type-only imports, loaded by the tests): `TOOL_KEYS`, `TASK_STATE_KEYS`, `BUILTIN_ROLE_KEYS`, `SUGGESTED_CHECK_KEYS`, `MODEL_HINT_KEYS`, `PRESET_NOTE_KEYS`; `util.tsx` and `agents.tsx` add the icons. `toolMeta(name)` returns the row, or `{ label: null, doing: null, raw: name, icon: Wrench, kind: 'other' }` for any other name (`constructor`, `READ`, `mcp__ade__run-check`): the raw name is shown, with the generic icon, and no key is looked up. `stepTarget` returns `string | Txt` (`tool.todo.progress` with `done`, `total`; `tool.view_changes.stage`; `tool.view_changes.all`; everything else is a path, a command or model text and stays a string, which the views draw as data). `decisionLabel(d)` returns `{ text: UiKey; tone }` (`decision.direct`, `.pending`, `.cancelled`, `.user_allow`, `.user_deny`, `.unattended`, `.tainted`, `.sealed`, `.policy_allow`, `.policy_deny`). `elapsed`, `ago`, `clock` are deleted (`fmt`). `MODELS` and `modelLabel` stay as they are until step 5 owns the model data (§8 row 1): a model's label is a product name and data; only its `hint` leaves the table, for the keys `model.<id>.hint` in a second exact map. `rel`, `folderName`, `parseDiff` are unchanged. `clip(s, n)` and `fold(s)` come from `i18n/guard`.

**`src/agents.tsx`**: `KIND[kind]` keeps icon and hue; text is `kind.<kind>.label` and `kind.<kind>.hint`. `FLAG[flag]` keeps the icon; text is `flag.memory.<flag>.label` and `.why`. `trustOf(m)` returns `{ label: UiKey; tone }` (`memory.trust.pending`, `.rejected`, `.user`, `.system`, `.confirmed`). `verifiedText` is deleted: the component shows `t('memory.verified_ago', { when: fmt.ago(…) })` or `memory.written_ago`. New `roleName(role, i18n)` and `roleSummary(role, i18n)`: for a role with `builtin` set whose id has a row in the exact table `BUILTIN_ROLES` (the five ids), the keys `role.<id>.name` and `role.<id>.summary`; else the role's own text. Every place that shows a role (pills, chips, the duty matrix, the stage rail, handoff cards) calls them; `StagePreview.role_name` is no longer shown.

**`src/providers.ts`**: a preset keeps one `name` (its Latin brand: `Zhipu GLM`, `Qwen`, `SiliconFlow`) and may carry `names?: Partial<Record<LocaleId, string>>` for a language in which the brand is written otherwise (`{ 'zh-CN': '智谱 GLM' }`); `presetName(p, locale)` is `p.names?.[locale] ?? p.name`. No code branches on a language id. Brand names are not catalog text. `Preset.note` is deleted: the note is the key `preset.<key>.note`, through an exact map of the preset keys that have one. `PRESET_GROUPS` rows get an `id` (`anthropic`, `openai`, `local`; the React key) and their text is `providers.group.<id>.title` and `.desc`. `PROTOCOL_LABEL` becomes `providers.protocol.<id>`. Once the user saves a provider, its name is the user's text.

**`src/numfield.ts` and `NumField`** (ui.tsx): the pure module is unchanged; it already takes the decimal mark as a parameter. `NumField` reads `fmt.decimal` from `useI18n()` and passes it to `checkNumber`, `settleNumber` and `showNumber`; its range tooltip is `common.range.tip` with `fmt.num` of both ends. So in a window whose region writes a decimal comma (`en-ZA`) the box shows and reads `1,5`, as the label beside it prints numbers, a grouped number is refused in every language and region and never guessed, and the value handed to the core is the same number whatever the language. The value on the wire is a JSON number; no decimal mark reaches the core.

**State (2026-12-25).**
- **Built as descriptors:** `src/controls.ts`, `src/evidence.ts`, `src/runtimes.ts` and `src/call.ts` return `Txt` (128, 147, 94 and 29 key literals); the newer views read them.
- **Not built:** `api.ts` types every core text field `string` (api.ts:304, 342); `state.ts` (`STATE_LABEL` at 338, 24 literals), `runinfo.ts` (252 literals; `Named = {text} | {tx}` at 97 lets a function return either; `STAGE_NAME`, `END_TEXT`, `FLAG_NAME` at 52, 176, 246), `util.tsx` (42), `agents.tsx` (27), `decide.ts` (16, new: the reasons of the decision bar), `providers.ts` (14) and `rules.ts` (12, new: the rule-count sentences) return Chinese; `src/ids.ts` does not exist. 6.U0 does `api.ts` (every core text field `CoreText`, including the newer steps' and the document-projects build's fields) and the start of `ids.ts` (stages, built-in roles, suggested checks); 6.U2 the rest.
- **Tools (the tree wins for naming by class):** the runtime layer names a call by its action class (`action.<class>.label` and `.verb`) and an app tool by its id (`app_tool.<id>`), through `call.ts`. The live status line is `task.working.tool` with the step's name (controls.ts:827; Task.tsx:110-113 `useStepName` gives a class label, an app tool's name, a tool map's label or the raw name), the L9 glue again: "Internal in progress…", "List folder in progress…". 6.U2 replaces it (§0.7 TL-4): `action.<class>.doing` for the 16 classes and `app_tool.<id>.doing` for every app tool, each a whole phrase (正在读文件… / Reading a file…), and `task.working.generic` (正在用工具… / Using a tool…) for a tool map's own label or a raw name, which is drawn as data beside it; `task.working.tool` is deleted. `util.tsx`'s `TOOLS` table and `tool.<id>` above are not built, and `META` goes in 6.U2 in favour of `call.ts`'s names. What is said above about unknown names (shown raw, with the generic icon, no key looked up) holds for an unknown class or app tool id.
- `state.ts`'s shapes above apply together with the fields the newer steps added (evidence `push` items, runtime notices, step 5's controls); the document-projects build adds its own (§0.6.3).

### 2.8 How a language switch propagates

1. `setChoice(c)` writes `ade.locale` through the store (§4.1) and computes `locale`: `c` itself, or for `auto` the result of `detect` over the Windows lists (§4.2), which it waits for when they have not arrived (they are requested on every start, and again when the language tab opens). It computes `region` with `regionFor`, sets `document.documentElement.lang = locale` in the same call, and updates the provider's state.
2. The provider's value changes; `App` and every component that called `useI18n()` re-render. No component is memoized (F12), and none may be without listing its text inputs.
3. State holds ids, numbers, descriptors and core messages only (§2.7), so everything on screen is rebuilt in the new language in that render: labels, the status bar, old conversation notes, the live status line, approval reasons, toasts, and what a number box shows.
4. What does not change, by design: text the user typed (including a prefilled prompt already in a field), names saved earlier, model output, sentences stored before step 6, and native controls drawn by WebView2 (§11).

No restart, no reload, no remount: the composer keeps its text and the views keep their scroll position.

**Not built (2026-12-25):** the provider reads `ade.locale` once (react.tsx:27), so a switch needs a reload, and nothing in the shipped window writes the entry. 6.U1b.

### 2.9 Typing and completeness

| Check | Caught by |
|---|---|
| A catalog misses a key | the type check: every row of `LOCALES` but the source has `satisfies Catalog` |
| A catalog has an extra key, a duplicate key, a value that is not a string, a key that breaks the naming rule | `tests/i18n.test.mjs` (it reads the JSON files as text and parsed) |
| `t('no.such.key')`, a wrong parameter name, type or select value at a call site; a `T` without a parameter or a slot function | the type check (`TFn`, `ParamsOf`, `T`) |
| A descriptor with a wrong key or parameters in `state.ts` / `runinfo.ts`, in a table cell or a toast | the type check (`Txt`) |
| A template's placeholders differ from `PARAMS` (any language), or between languages | `tests/i18n.test.mjs` |
| A select whose branch keys are not declared values (or `other`), or differ from the source's; an exact plural branch (`=0`) the source has and a translation lacks | `tests/i18n.test.mjs` |
| A `core.*` / `host.*` template's arguments differ from the registry; a registry code without a key; a `core.*` key without a code; a select on a registry argument that is not a presence test | `tests/i18n.test.mjs` |
| A plural without `other`; without `one` in a language whose `Intl.PluralRules` lists it; with a category `Intl` does not list for that language | `tests/i18n.test.mjs` (the categories are read from `Intl`, never typed) |
| A template that does not parse, a tag that is not built in and not declared `slot`, a declared slot that a language's template lost, words after a `msg` parameter | `tests/i18n.test.mjs` |
| A translation whose source changed after it was reviewed, or that was edited after review | `tests/i18n.test.mjs` (review pins, §6.2) |
| A key no source file uses; a key used only through an id table that has no row for a known id | `tests/i18n-scan.test.mjs` |
| A literal outside the catalogs; a sentence glued in code | `tests/i18n-scan.test.mjs` (§6.1) |

**State (2026-12-25):** the type checks are built (`TFn`, `ParamsOf`, `Txt`, `satisfies Catalog`). The tree's tests (controls.test.mjs:856-884 and 997-1060; evidence.test.mjs) check the same keys in the same order, that every template parses, plural categories read from `Intl`, `other`, select as a presence test only, the same exact branches and formats in both languages, `PARAMS` against the templates, every key rendered in both languages without a leftover brace, English singulars (943-963) and the appendix texts (886-922; evidence.test.mjs:70-85). Not built: `tests/i18n.test.mjs` and `tests/i18n-scan.test.mjs`, the unused-key check, the slot and tag checks. `tests/i18n.test.mjs` takes these checks over for every row of `LOCALES` in 6.U0 and 6.U1a; the appendix tests keep their key-set checks (§0.6.1).

### 2.10 File by file in `src/` (6.U3, 6.U4)

For every file: each string literal, template literal, JSX text segment and text attribute the scan reports becomes a key in the area named here, by the rules of §2.3, in zh-CN and en. The zh-CN text is today's text after the source pass of §7.1 (one word per concept; whole sentences; nothing after a nested message). Counts are the inventory's text units and will have moved.

| File | Area | Besides plain extraction |
|---|---|---|
| `main.tsx` | — | Boot of §4.2; the provider wraps `App`. In development it mounts the gallery instead of `App` when the URL asks for it (§6.5). |
| `index.html` | — | `lang="en"` as a placeholder; boot sets the real one before the first render. `<body class="dark" spellcheck="false">`. |
| `App.tsx` (53) | `guard`, `status`, `app`, `nav` | Guards: `guard.<key>.title`, `.desc`, `.status…` with counts as plurals. Status bar items are `.sb` keys with `.short` forms. `toast` holds `{ err: unknown } \| { text: Txt }` and is rendered when shown; every `onError` prop becomes `(e: unknown) => void` and call sites pass the error itself (`.catch(onError)`). The crumb uses `taskTitle`; 线路 A / B and 二选一 are keys. The planner prompts are `plan.prompt.new` and `plan.prompt.revise`. Shortcuts (Ctrl+K, Ctrl+N, Ctrl+, and Ctrl+I) go through the helper of §4.4 item 3. The verify toast is `palette.verify.ok.toast` (`n`) or `palette.verify.broken.toast` (`line` int, `problem` msg, last). `Boundary` around the four parts (§2.6). |
| `ui.tsx` (6) | `common`, `compose` | `Revealed` warning (`common.hidden_chars.tip`); `Plain` and `Said` move here from `Run.tsx`; `Clip`; `Boundary`; `Fold` labels; `NumField` (§2.7); `HostEditor`: placeholders, the remove button's aria label with the host as a `data` parameter, separators `/[\s,，、;；]+/`. `composing` stays as it is. |
| `views/Chrome.tsx` (37) | `nav` | Window controls, command bar, the inspector button's label with its count (plural), sidebar group headings, 更早的 N 个流水线 (plural), the privacy toggle. `TaskRow`: `nav.task.stage_row`, tooltip from `taskTitle`. Shortcuts through `Keys`. |
| `views/Overlays.tsx` (21) | `settings`, `palette` | The 语言 tab with the language list (§4.3); tab labels; palette commands (their `label` is computed in the memo with `t` in its dependencies; a task's entry uses `taskTitle`); filtering by `fold` over the label and its English (§4.4). The palette already asks `composing`. |
| `views/Inspector.tsx` (41) | `inspector` | Reasons through `MsgText`; `kb` → `fmt.size`; `clock` → `fmt.clock`; the audit result sentence takes `problem` as a `msg` parameter, last. The approval card's tool label and icon come from `toolMeta` (a name without a row shows raw). |
| `views/Home.tsx` (145) | `home`, `compose` | `Missing` union (group 8). `TEMPLATES` rows get an `id` (`bug`, `tests`, `review`, `plan`, `deps`) as React key; label and prompt come from `home.tpl.<id>.label` and `.prompt`. The item prompt is `home.item_prompt` (`title`, `checks` yes or no). The preview becomes two neutral headings and complete sentences (§2.3 group 2); each `Cap` is one message rendered with `T`. The folder dialog's title is `home.pick_folder.title`. The two number boxes are `NumField`s; their labels are `home.limits.spend.label` (with `{max, cap}`) and `home.limits.turns.label` (最多回合数). The model picker keeps its two branches until step 5 (§8 row 1). The default task name is `clip(prompt, 48)`. |
| `views/Task.tsx` (115) | `task` | The heading is `taskTitle`. The working line renders `Current` (group 8), with `tool.<id>.doing`. Notes render `Note`; host notes carry their label (§2.7). The turn line is `task.turn.done` or `task.turn.ended` (`subtype`: the SDK's own id, a `data` parameter), with `task.turn.turns` (`n`, plural, 回合); a result's `errors` are host data, each drawn by `Plain` on its own line. The core's stage message is labelled `task.core_message.label`; its text is model text and is shown verbatim. Manifest labels are `task.manifest.<field>.label`. Counts of tool calls read `task.actions` (`n`, 个操作). |
| `views/Changes.tsx` (15) | `changes` | Status letters map to `changes.status.modified`, `.added`, `.deleted`, `.renamed`, `.untracked`, `.conflict`, `.type_changed`. A file's `note` is shown through `MsgText` in place of its diff body. |
| `views/Memory.tsx` (57) | `memory` | `HandoffBody`: title and request from `h.task` and `h.request`; when both are absent (a record from before 6.C4), the old split on `：`. State tag: `memory.handoff.state.<state>` for `ended`, `failed`, `stopped`, `applied`, `kept`, `discarded`. The summary is cut by `clip`. |
| `views/Project.tsx` (60) | `project`, `checks` | A check whose `name` equals its `id`, and whose id has a row in the exact table `SUGGESTED` (`test`, `lint`, `typecheck`, `check`, `build`, …), is shown as `checks.suggested.<id>` everywhere a check is shown; it is saved with `name` equal to `id`, so its name follows the language and no translated word is stored or reaches a model (§3.4). Typing a name makes it the user's. Default name of a new check: its id. Rename fields ask `composing`. |
| `views/Providers.tsx` (52) | `providers`, `preset` | Preset and group text by key (§2.7). The address hint shows the address as typed (§2.3, group 6). The model list's separators as in `HostEditor`. |
| `views/Roles.tsx` (52) | `roles`, `role` | Built-in roles show `roleName` / `roleSummary`. The icon picker's buttons get `roles.icon.<id>.aria` (twelve icons). A new role's name is `roles.new.default_name`; a copy's is `roles.copy.name` (`name`), cut to the name limit by `clip`. `maxLength` attributes are replaced by a check against the limit in code points. |
| `views/Pipeline.tsx` (172) | `pipeline`, `stage` | `Blocker` union: `{ kind: 'project' \| 'goal' \| 'too_long' \| 'errors'; n?: number } \| null`. `STAGE_DUTY` → `stage.<kind>.duty`; duty cells → `pipeline.duty.<yes\|ask\|auto_deny\|no>`. Preflight `errors`, `warnings` and `pfError` through `MsgText` / `err()`, one per line. `checkTip` is one message with `must` and `guard` lists and two selects. `PREVIEW_GOAL = '(preview)'`. The default run name is `pipeline.default_name`. A stage's caps read `pipeline.stage.caps` (`turns` 个回合, `usd`, `minutes`). |
| `views/Run.tsx` (322) | `run`, `sev` | Everything from `runinfo.ts` through `tx`. `SEV` → `sev.<level>` and `sev.<level>.short`. The stage map's headings use the long and short forms from `MapCol`. The round cell shows the number; its `title` is `run.round` (`n`). `HandoffModal` and the agent's summary are original text: shown verbatim under `run.handoff.original.hint` / `run.said.label`. `` `追加 $<NumField>` `` and similar become messages with a slot for the box. The revert and auto-denied lines are `T` messages with `data` parameters (§2.3). The approach editor uses the word 要点 (§7.1): `run.plan.point.title.aria` (`n`), `.add.btn`, `.remove.aria`, `.ph`. |
| `views/Compare.tsx` (91) | `compare` | Rows from `FactRow` with `T`; the adopt bar's reason by code; fold labels from `sameLabel`; notes through `MsgText`. React keys from ids, never from text. |
| `views/Plan.tsx` (187) | `plan`, `gate` | `md` → `fmt.day`; month headings → `fmt.month`; week labels by `fmt.weekStart`; zoom buttons use `plan.zoom.<unit>.short` with the long form as `title`; `EDIT_LABEL`, `STATUS_LABEL` → `plan.edit.<mode>`, `plan.status.<status>`; the date field is a slot of `plan.proposal.start_from`, with `fmt.dayFull` of the chosen date beside it; default names `plan.phase.default_name`, `plan.phase.first_name`, `plan.item.default_name`; `textW` measures with a canvas (§5.4); the keyboard hint is one message whose key names come from `keys`. |
| `styles.css` | — | §5. Text leaves CSS: the `content: '建议：'` rule is deleted; `.said-sum` uses `open-quote` / `close-quote`; `.cn-line.zh` is renamed `.cn-line.words`; the two `text-transform: uppercase` declarations go, with their letter spacing. |
| `dev/mock.ts` | — | Its stand-ins for core text send the registry's codes with the registry's sample arguments (preflight errors and warnings, activity, permission and network reasons, command errors as rejected `Msg` objects); host notes as `HostMsg`; built-in roles as the core will send them (English names); suggested checks with `name` equal to `id`; a `system_languages` handler that returns the URL parameter `syslang` split on commas, or `[]`. New states for the views of §6.5 (a toast, a refused apply, an automatic denial). Sample content is not catalog text and not scanned; *revised on review (§0.7 F18):* the user content the base views show (task names, prompts, agent text, file names in sentences) is picked from a sample set by `lang`: today's Chinese set for zh-CN, an English set for en and the pseudo-language (6.U4c), so that every picture reads as one language and content is tried at Latin lengths (mock.ts holds 486 lines with Han today); the ja, ko and es sets went with the cut (§0.8). |
| `dev/gallery.tsx` (new) | — | The gallery of §6.5. Development only. |

**Counts of 2026-12-25** (§0.6.2; the counts in the table are of 2026-12-22, with the new ones in brackets): Run.tsx 447 (322), runinfo.ts 252, Plan.tsx 195 (187), Pipeline.tsx 192 (172), Home.tsx 139 (145), Task.tsx 108 (115), Compare.tsx 75 (91), Roles.tsx 66 (52), Changes.tsx 63 (15), Providers.tsx 61 (52), Project.tsx 59 (60), Memory.tsx 57 (57), App.tsx 56 (53), Chrome.tsx 43 (37), Inspector.tsx 42 (41), util.tsx 42, Overlays.tsx 31 (21), agents.tsx 27, state.ts 24, Approval.tsx 18, decide.ts 16, providers.ts 14, rules.ts 12, ui.tsx 6 (6), call.ts 3. The rows that change:
- `views/Changes.tsx`: moved to keys by the document-projects build (its WD.1, Appendix B.1); this build only checks it.
- `views/Plan.tsx`, `views/Project.tsx`, `views/Memory.tsx`, `views/Roles.tsx`, `views/Home.tsx`, `views/Chrome.tsx`: the document-projects build adds keyed parts to them and leaves their literals (§0.6.3); the rows stand for what is left.
- `dev/gallery.tsx` is `dev/keys-gallery.tsx`, a fourth route beside the scene galleries (§6.5's addition).
- New rows: `views/Approval.tsx` (`approval`, `task`: the sentences of a card that could not be drawn or is too long; its two copies of the hidden-characters sentence become the one `Revealed` of `ui.tsx`), `decide.ts` (`run`: its reasons become descriptors, 6.U2), `rules.ts` (`project`, `checks`: descriptors, 6.U2), `call.ts` (`call`: the two `view_changes` targets and the progress line, as descriptors, 6.U3b).
- Keyed from the start, so not in the table: Controls.tsx, Agents.tsx, Evidence.tsx, EvidenceRules.tsx, Facts.tsx and RuleCounts.tsx (their text comes from runinfo.ts and rules.ts), and the document-projects build's views (DocPane.tsx, Docs.tsx, DocChecks.tsx, Outputs.tsx, SurveySheet.tsx, ChangeFlow.tsx, ChangeLog.tsx). Keyed, but not clean (§0.7 F6): their format and join lines (§0.6.2) break S4 and S5, and 6.U2 takes them, with the same lines of controls.ts, runtimes.ts and call.ts; the document-projects views show times in keys such as `doc.list.stale.tip` 「{upstream} 在 {when} 改过」 and `checks.proposal.by.hint` 「{task} 在 {when} 提议」 (document-projects-spec.md:2519, 2636), which read wrongly when `when` is 刚刚 (§7.2 rule 6), and the source pass rewords them with their `REWORDED` entries in `tests/docs.test.mjs`.
- The milestone of each file is §10's (6.U2 to 6.U4c), not the heading's.

Default names (a new role, phase, item, run) are taken from the catalog when the thing is created and are the user's data from then on: they do not change with the language. Each is put into a visible, editable field before it is saved (§3.6).

---

## 3. Core messages

### 3.1 The type: `crates/ade-core/src/msg.rs` (new; `pub mod msg;` in `lib.rs`)

```rust
//! Text for people leaves the core as a code and named arguments; the UI owns the sentences.
//! Nothing here knows a language.

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Arg {
    Int(i64),
    Num(f64),
    Str(String),
    List(Vec<String>),
    Msg(Box<Msg>),
    Msgs(Vec<Msg>),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(from = "Repr")]
pub struct Msg {
    pub code: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub args: BTreeMap<String, Arg>,
}

/// What a stored field may hold: a message, or a sentence written before step 6.
#[derive(Deserialize)]
#[serde(untagged)]
enum Repr { Text(String), Full { code: String, #[serde(default)] args: BTreeMap<String, Arg> } }
// From<Repr> for Msg: Text(s) => Msg::legacy(s); Full => as given.

impl Msg {
    pub fn new(code: &'static str) -> Msg;                                // debug builds: the code is in the registry
    pub fn with(self, name: &'static str, v: impl Into<Arg>) -> Msg;      // debug builds: `name` is an argument of the code, of that kind
    pub fn legacy(text: impl Into<String>) -> Msg;                        // code "legacy.text", args { text }
    pub fn is(&self, code: &str) -> bool;
    pub fn str_arg(&self, name: &str) -> Option<&str>;
}
/// The language-free rendering: `code`, or `code {"name":value,…}`. For a setup failure before
/// any window exists, for ade-headless, for logs. Never shown as a translated sentence.
impl std::fmt::Display for Msg { … }
impl std::error::Error for Msg {}
pub type Res<T> = Result<T, Msg>;

#[macro_export]
macro_rules! msg {
    ($code:literal) => { $crate::msg::Msg::new($code) };
    ($code:literal, $($k:ident = $v:expr),+ $(,)?) => { $crate::msg::Msg::new($code)$(.with(stringify!($k), $v))+ };
}

/// Text a model reads: a tool result or a tool error. English, written in the core.
/// There is deliberately no conversion from `Msg` and none into it.
#[derive(Clone, Debug, PartialEq)]
pub struct ModelText(pub String);
// From<String>, From<&str>, Display.
```

`From<…> for Arg`: `&str`, `String`, `&String`, `&Path` and `PathBuf` (through `display()`), `i32`, `i64`, `u8`, `u16`, `u32`, `u64`, `usize` (saturating into `i64`), `f64`, `Vec<String>`, `&[String]`, `Msg`, `Vec<Msg>`.

Rules:
- Outside `msg.rs` a `Msg` is built only with `msg!`, plus `.with("name", value)` for an optional argument added under a condition. `Msg::legacy` is called only by the deserializer and, from 6.C1 until 6.C3 is done, at the calls marked `// 6.C3`: wherever converted code receives a `String` from a function that is converted later (the first one is `policy::auto_command`, which gets the error of `gitsafe::repo_vectors` in 6.C1). Those marks are the work list of 6.C3 (§10).
- A code is a literal. No code is built with `format!`.
- An argument is data: a path, an id, a name the user gave, a number, a list of those, the text of an operating-system or git error (`detail`), or another message (`cause`, `reason`, `why`). Never a sentence written by the core, in any language: `msg!("fs.io", detail = "the folder is not a repository")` is a hard-coded sentence with one more step. `every_call_matches_the_registry` (§9.1) therefore fails on a string literal, or a `format!` string, with a space in it that is passed as an argument, unless the registry gives that argument the kind `id` (a fixed identifier of the code itself: `sub = "worktree add"`, `what = "no such stage"`).
- Numbers travel as numbers; limits come from the constant, not from a literal (`max = MAX_RUN_USD`).
- There is no `From<String> for Msg`, no `From<Msg> for String` and no `From<Msg> for ModelText`: a `?` that would cross from one kind of text to the other does not compile.
- The registry is parsed (from `include_str!("../messages.json")`) only under `cfg(any(test, debug_assertions))`; a release build carries no table. The one list a release build needs is small and written out: `pub const HOST_CODES: &[(&str, &[(&str, HostArg)])]` (`HostArg::{Str, Int}`), the codes the host may send with their arguments, which a test compares with the registry's `host` section. `pub fn host_event(ev: &Value) -> Option<Value>` checks a host event against it (§3.3).

**Built (2026-12-25), `crates/ade-core/src/msg.rs`:** `Arg` (`Int`, `Num`, `Str`, `List`, `Msg`, `Msgs`), `Msg` with sorted `args` left out when empty, `Res`, `msg!`, `Display` as `code {json}` and `Error` (msg.rs:12-131); `From` for the integer kinds, `f64`, the string kinds, `Vec<String>`, `Msg` and `Vec<Msg>` (not `&Path`, `PathBuf`, `&[String]`); `HOST_CODES` as a plain list of host protocol v2's seven codes (msg.rs:41); the registry read in tests and debug builds only; the tests `every_call_matches_the_registry` (names and required arguments only), the registry's shape and the round trip. There are 134 non-test `msg!` calls in 12 files. Not built: `Repr` and `Msg::legacy`, `ModelText`, the argument-kind check (`check_arg` checks only that the name exists, msg.rs:156-159), the rule against sentence arguments, and `host_event` (superseded, §3.3's addition). "No `From<Msg> for String`" holds as a type, but 28 calls go round it with `.to_string()` and four with `map_err(|m| m.to_string())` (§0.6.1); each C milestone removes those of its files, and 6.C3 leaves none.

**`Repr` from 6.C0 (revised):** a stored string is first read as a code form (a bare code, or `code {json}`, which `Display` writes and step 5 stored in `String` fields); only a string that is not one becomes `legacy.text`.

### 3.2 The registry: `crates/ade-core/messages.json` (new)

```json
{
  "version": 1,
  "core": {
    "project.not_found": {},
    "policy.outside": { "args": { "path": "str" } },
    "policy.unattended": { "args": { "reason": "msg" }, "nest": { "reason": ["policy.ask.*", "policy.cc.*"] } },
    "git.failed": { "args": { "sub": "id", "exit": "int", "detail": "str" }, "sample": { "sub": "apply" } },
    "store.save_failed": { "args": { "detail": "str?" } },
    "run.refused": { "args": { "errors": "msgs" }, "nest": { "errors": ["run.goal_empty", "wt.not_repo", "run.rounds_range"] } }
  },
  "host": {
    "host.api_retry": { "args": { "attempt": "int", "max": "int", "status": "str?" } }
  },
  "samples": {
    "path": "C:\\work\\shop\\src\\cart.ts", "glob": "**/.env*", "role": "implementer", "stage": "implement", "check": "unit",
    "detail": "fatal: bad config line 3 in file .git/config", "max": 16, "n": 3, "exit": 128, "attempt": 2, "status": "529"
  },
  "pending": { "added": {}, "changed": {}, "removed": [] }
}
```

- Kinds: `str`, `int`, `num`, `list`, `msg`, `msgs`, and `id` (a fixed identifier the core itself writes: never translated, shown in the code font); a trailing `?` marks an optional argument.
- `core`: codes the core emits. The UI's key is `core.` + code. `host`: codes the agent host may send; the key is the code itself.
- `nest`: for an argument of kind `msg` or `msgs`, the codes (or patterns ending in `*`) the core really puts there. A debug build checks a nested message against it; the gallery and the tests render every combination it names (§6.5), so whoever writes the en text and its reviewer see each wrapper with what it wraps.
- `samples`: one sample value per argument name, and `sample` on a code where the name is not enough. Every argument of every code has one; the mock sends them, the gallery and the render test use them, and the context file of §7.2 is generated from them. All samples are Latin-script text, so they say nothing about a language's fonts. Rust ignores both fields.
- `pending`: how a C milestone changes the contract without touching a UI file. `added`: codes it needed that Appendix A did not have, with their definition and the zh-CN and en text it proposes. `changed`: a code of `core` or `host` whose arguments it had to correct, with the new definition; the code is moved here whole. `removed`: codes it found no use for. The UI's completeness test skips every code named in `pending`; 6.J gives each one its catalog entries, or deletes its keys, empties the three, and from then on requires them empty (§10). Until 6.J this is allowed only for a code that no merged build has stored or logged. *Superseded on review by the addition below (§0.7 F3): a code waits in `pending` only until the next window milestone.*
- **After 6.J the registry is locked.** 6.J writes `crates/ade-core/messages.lock.json`: every code with its arguments and kinds. A test fails when a locked code has gone, a locked argument has gone or changed its kind, or a new argument of a locked code is not optional: a code that is in a stored record or an audit entry keeps rendering for good. A code the core no longer emits stays in the registry with `"retired": true`, which exempts it from "every code is used".
- Appendix A is the content of this file as of this spec, with the zh-CN template of every code.

**Every core and host message is written to stand alone and to be nested.** In every language it is a whole sentence or a whole phrase, in sentence case, **without a final period** (a message of two sentences keeps the period between them): the same message is a line of an approval card, a toast, and the last part of another message. A message that carries another one (`reason`, `why`, `cause`, `first`, `second`) puts it **last**, after a colon or on its own line, and nothing follows it but a closing bracket or a line break (§7.2 rule 5; the catalog test enforces it for every argument of kind `msg`). `policy.unattended` is 无人值守，已自动拒绝：{reason}, not the 无人值守：{reason}，已自动拒绝 of today, which is a run-on in English and cannot be continued grammatically after a git error in a language that puts the verb last.

**Arguments with a fixed meaning.** The UI resolves these names before it formats a message:

| Name | The core sends | The UI shows |
|---|---|---|
| `role`, `roles` | a role id, a list of ids | `role.<id>.name` for a built-in role; the saved name of a custom role (from the roles list `App` holds); else the id |
| `stage`, `stages` | a stage kind id (`plan`, `implement`, `test`, `review`) | `stage.<kind>.name` |
| `effort` (step 5) | an effort id (`low` … `max`) | `effort.<level>` |
| `lane` | `A` or `B` | as it is |
| `detail` | operating-system, git or upstream text | as it is, plain text, guarded |
| `cause`, `reason`, `why`, `first`, `second` | a nested `Msg` | rendered first, then inserted |

Everything else (paths, globs, check ids, tool names, project, phase and item names, provider names) is shown as sent, guarded (§2.4).

**Built (2026-12-25):** the file, with `version`, `samples` and 122 codes (115 `core`, 7 `host`; §0.6.1); `pending.added` holds `evidence.project.unknown` and `evidence.gate_budget.range`, which have no catalog key yet. Not built: `nest`, the per-code `sample`, `retired` and the lock; 27 core codes have no emitter (13 policy, 6 `net.gw`, 4 task and run, 4 evidence). 6.0 merges Appendix A into it (§10), and the document-projects build adds its 126 codes before that. The fixed-meaning names above hold, and the tree has one more: `runtime`, a runtime id, which the views replace by the runtime's product name before they render (`withRuntimeName`, runtimes.ts:42). 6.U0 moves that into `RenderCtx`, as `roleName` and `stageName` are.

**`pending` as built, and how this build uses it (revised on review, §0.7 F3; the tree wins).** A pending code stands in `core` and in `pending.added` at once (messages.json:117-118 and 137-141), because `Msg::new` finds a code only in `core` or `host` (msg.rs:147-150); the window's tests skip it (runtimes.test.mjs:668-672, controls.test.mjs:1022-1035). Two of the refresh's steps did not fit that: 6.0 added every code still to add while its keys came only in 6.U0, which fails runtimes.test.mjs:668-672, and 6.C0 "moved the pending codes into `core`", where they already are; and keeping several hundred codes in `pending` until 6.J would leave their templates unchecked against their arguments for the whole build. So:
- 6.0 adds every code still to add to `core` and to `pending.added`, with its zh-CN and en text from `docs/i18n/registry-merge.md`.
- The window milestone that adds a code's keys deletes its `pending.added` entry in the same milestone: the window lane's one edit in `crates/`, only the `pending` section of `messages.json` (document-projects-spec.md:1276 does the same). The argument check then covers the code at once. 6.U0 does it for every code of 6.0.
- 6.C0 leaves `pending` alone. A C milestone's entry lives only until the next window milestone.
- 6.J checks that `pending` is empty, then writes the lock.

### 3.3 Wire shape and rendering

A `Msg` is JSON `{"code": "<code>", "args": {"<name>": <value>, …}}`; `args` is left out when empty. A value is a number, a string, an array of strings, a `Msg` or an array of `Msg`. `serde_json` writes object keys sorted (F6), and `args` is a `BTreeMap`, so the bytes are the same wherever the message is built.

`src/i18n/core.ts`:

```ts
export type RenderCtx = { catalog: ReadonlyMap<string, string>; fmt: Fmt; sep: { list: string }; roleName(id: string): string; stageName(kind: string): string };
export function renderMsg(x: unknown, ctx: RenderCtx, depth?: number): string;
export function renderHost(x: unknown, ctx: RenderCtx): string;
export function fallbackText(x: unknown, depth?: number): string;
```

All three take `unknown` and never throw: what arrives over the wire is not what the types promise.

- `renderMsg`: `null` or `undefined` → `''`. A string → the string itself, guarded (a stored sentence, or a core that has not been converted yet). An object with a string `code` → the template at `core.<code>` formatted with the prepared arguments: every string and list entry guarded (§2.4), nested messages rendered (`depth + 1`), a `Msg` array rendered one per line, the fixed-meaning names resolved. No such key, `depth > 4`, or anything else → `fallbackText`.
- `fallbackText(x)`: for an object with a string `code`, the code, then ` (name: value, …)` for its arguments; strings guarded and cut at 300 characters, lists joined with `, ` and cut at ten entries, nested messages through `fallbackText` to depth 4. For anything else, `String(x)` guarded and cut at 300 characters. The whole result is cut at 2,000 characters. An unknown code is therefore never blank and never mistaken for a sentence of the product.
- `renderHost` takes a `HostMsg` only: an object whose `code` starts with `host.` and whose key exists → that template, with its string and number arguments guarded; anything else, a bare string included → `fallbackText`. The reducer never hands it a string (§2.7).
- `core.legacy.text` is `{text}` in every catalog.

**What the host can say.** The host is untrusted, and before this step it could put any sentence on screen as an error or status note of the product, in any language (F9). From 6.C1 the core checks every `event` the host sends before it forwards it (`msg::host_event`, called in `on_host_message`):

| Host event kind | The core |
|---|---|
| `status`, `error` | When `msg` is an object whose `code` is in `HOST_CODES` and every required argument of that code is there as a string or a number: forwards a new event built from checked parts only, `{kind, msg: {code, args}}`, with the code's declared arguments and nothing else (a stray `text`, `message` or any other field is not copied), control characters turned into spaces and strings cut at 2,000 characters. In every other case (no `msg`, a code that is not a host code, an argument that is an object or a list) the event is not forwarded and the audit gets `host_event_refused { task_id, kind, bytes, sha256 }`. |
| `user`, `memory`, `core_note`, and any kind the core does not know | Refused the same way. The core alone writes `user` (the user's message, and a stage's instruction with `by: "secure-ade"`), `memory` and its own notes; a host that sends one is lying about who speaks. |
| `session`, `text`, `tool_use`, `tool_result`, `result` (and the kinds step 5 adds, §8.3) | Forwarded as today. Their text is model output or Claude Code's, shown as data. |

The host can therefore choose among the `host.*` sentences and fill their arguments, and nothing else; the UI shows those notes under the label "agent process" (§2.7), and inserts the arguments as text.

**Superseded for the host by host protocol v2 (2026-12-25; the tree wins).** `host::window_event` (host.rs:462-519) rebuilds every event kind from known, clipped fields and never forwards a `user` or `memory` event. `error` and `fatal` carry one of seven codes (`host.settings_rejected`, `host.bad_config`, `host.api_error`, `host.protocol_major`, `host.runtime_failed`, `host.runtime_error`, `host.restriction_failed`; msg.rs:41, the window's list host.rs:423-431) and the adapter's message, clipped, which the window shows as the agent's own words under the code's sentence (lib.rs:2597-2604). Retries are drawn from the catalog (host.rs:496-499). An unknown kind is dropped and audited as `host_event_dropped` (lib.rs:2704). So the table above, `host_event`, `host_event_refused` and A.10's three codes are not built and will not be: v2 does what they were for (`docs/host-protocol-v2.md`). What is left for this build: the about 19 fixed English messages that the adapters write themselves (the first line is not JSON, the same four protocol texts in each adapter, claude-code/main.ts:160; a model other than the one asked for, pi/main.ts:1014; a control the agent cannot switch off, acp/main.ts:194). They reach the window as the agent's words. Each becomes a host code with arguments, in `HOST_CODES` and the registry (6.C1). What a runtime says itself (its `errorMessage`, a notice) stays the agent's words, shown as data. The window's additions (`coreText`, `parseCoreText`, `splitHostText`, core.ts:120-175) stay.

### 3.4 How each route carries it

**UI events** (`UiEvent`, lib.rs; emitted to the webview and printed by `ade-headless`):

| Event | Field | Before | After |
|---|---|---|---|
| `Permission` | `reason` | `String` | `Msg` (`policy.ask.*`, `policy.cc.*`) |
| `PermissionResolved` | `reason` | `Option<String>` | `Option<Msg>` (`policy.*`, `task.ended`) |
| `TaskState` | `detail` | `Option<String>` (`"退出码 Some(1)\n…"`) | `Option<Msg>`: `task.exit { code?, tail }` |
| `RunActivity` | `text` → `msg` | `Option<String>` | `Option<Msg>` (`run.activity.*`); the field is renamed so an old reader fails loudly |
| `Net` | `NetEvent::Connect.reason`, `Rejected.reason` | `Option<String>`, `String` | `Option<Msg>`, `Msg` (`net.*`, `provider.no_key`) |
| `Agent` | host `status` / `error`; the core's wrapper for a host `fatal` | `{kind:"status", text}` / `{kind:"error", message}`, forwarded as the host wrote them | `{kind:"status", msg}` / `{kind:"error", msg}` with `host.api_retry`, `host.model_error`, `host.fatal`, rebuilt by the core from checked parts; every other host event is checked by kind (§3.3) |

**Command errors.** Every `Result<_, String>` of the core's public API becomes `Result<_, Msg>` (`Res<_>`), and so does every Tauri command; the webview's `invoke` then rejects with the JSON object. `start_run` returns one message, `run.refused { errors }`, in place of sentences joined with `；`; the UI shows its errors one per line. `Core::start` returns `Res<Arc<Core>>`; the `setup` hook's `?` boxes it (`Msg` is an `Error`), so a start failure reads `start.gateway {"detail":"…"}`.

**Returned data.**

| Type | Field | After |
|---|---|---|
| `runs::Preflight` | `errors`, `warnings` | `Vec<Msg>`; the lane is an argument (`lane`), not a glued prefix |
| `changes::Changes` | `reason` | `Option<Msg>` |
| `changes::FileChange` | new `note` | `Option<Msg>` (`changes.file.*`), `skip_serializing_if` none: why a new file's content is not shown |
| `runs::Compare` | `notes` | `Vec<Msg>` |
| `audit::VerifyReport` | `problem` | `Option<Msg>` (`audit.*`) |
| `memory::suggest_checks` | `Check.name` | the suggestion's `name` is its `id`, and it is **stored** that way when the user accepts it. The UI shows `checks.suggested.<id>` wherever a check's name equals its id and the id is in its table of suggestions, so the name follows the language. Nothing translated is saved: a saved name is printed for the model (F8), and the first draft's "save the translated text" would have put `测试` into every later tool description of a user who clicked the button in a Chinese window |
| `roles::builtin()` | `name`, `summary` | fixed English (§3.6); the UI shows `role.<id>.name` and `.summary` |
| `StagePreview.role_name` | | unchanged for the wire; the UI no longer shows it |

**Stored records.**

| Record | Field | After | Reading an old file |
|---|---|---|---|
| `run.json` | `Why::{StartFailed, SetupFailed, VerifyFailed, KeepFailed}.error` | `Msg` | a string becomes `legacy.text` |
| `run.json` | `Why::Invariant.detail` | `Msg` (`run.invariant.*`) | same |
| `run.json` | `AutoDenied.reason` | `Msg` | same |
| `run.json` | `FlagKind::Sensitive.reason` | `Msg` (`flag.*`) | same |
| `run.json` | `Why::ApplyConflict` | gains `refused: Option<Msg>` (`serde(default, skip_serializing_if)`); `files` and `Run.apply_conflict` hold paths only | an old refusal sentence inside `files` is shown as a list entry, as today |
| `run.json` | `Why::GitConfigChanged.files` | file names; an empty list when the fingerprint changed and no listed file did (the message has a branch for it, so no pretend file name is stored) | an old `"git 配置"` entry is shown as it is |
| `memory.json` | `Handoff` | gains `task: Option<String>`, `request: Option<String>`; `Memory.text` of a new handoff is `"<task>: <request>"` | without the fields the UI splits `text` on `：` |
| `tasks/<id>/manifest.yaml` | `task` of a stage task | `"<run name> · <kind id>"` (`StageKind::name()`) | A record. It is also `TaskInfo.name`, which three views show today (F15): wherever the task has a stage reference the UI shows `taskTitle` instead (§2.7), so nobody reads `… · implement` where today they read `… · 实现` |
| `memory.json` | default project name | the folder's path, cut to the name limit, when the folder has no name of its own (data, not a word of any language; 0.3 item 13) | an old `项目` stays |
| `runs.before-step6/<id>.json` | new | a copy of every `runs/<id>/run.json`, made once by the first build that writes the new shape (§3.5) | — |

Nothing is migrated. A record that is saved again is written in the new shape (`legacy.text` for what was a sentence), which changes nothing on screen.

**Audit log** (D5). Fields that held a sentence:

| Entry | Field | After |
|---|---|---|
| `tool_decision` | `reason` | `Msg` |
| `net` | `net.reason` | `Msg` (the event is logged whole) |
| `invariant_violation` | `detail` | `Msg` |
| `app_start` | `git_error` | `Msg` or null |
| `run_record_unreadable`, `memory_store_unreadable` | `detail` | `Msg` (`run.record_unreadable`, `memory.store_unreadable`) |
| `run_save_failed` | `error` | `Msg` |
| `worktree_removed` | `error` | `Msg` |
| `stage_ended` | `scan_error` | `Msg` |
| `run_applied` | `conflict` | paths; new `refused: Msg` when the apply was refused |
| `git_config_changed` | `files` | names, or an empty list |
| `host_event_refused` (new) | `task_id`, `kind`, `bytes`, `sha256` | what the host sent and the core did not forward (§3.3); the text itself is not logged |
| `runs_backed_up` (new) | `count` | the one-time copy of §3.5 |
| `run_refused` | `errors` | array of `Msg` |
| `run_action_refused` | `error` | `Msg` |
| `run_stale_event` | `reason` | unchanged: a fixed English identifier of the state machine, never shown (0.3 item 7) |
| `stage_inputs_unsaved` | `error` | unchanged: the operating system's own text |

`audit::verify` is unchanged. Entries written before this step keep their sentences and their hashes.

**`ade-headless`.** Its JSON lines carry the object: `{"headless":"run_refused","error":{"code":"run.refused","args":{"errors":[…]}}}`, `{"headless":"run_action_refused",…,"error":{"code":"run.patch_changed"}}`, `create_refused`, `gate_refused` likewise. Its stderr lines use `Display` (`create_task: plan.phase_not_started {"phase":"Build"}`). It gets no language and no catalog.

**Added 2026-12-25.**
- **Built:** `UiEvent::Notice { msg }`, `Controls.failed` and `ControlState.locked`, `TaskPreview.notes: Vec<Msg>`, the runtime layer's check rows and `list_runtime_problems` carry `Msg`; 35 of the 85 commands return `Result<_, Msg>`. The tables above stand for the rest, except the `Agent` row of the first, which is host protocol v2's (§3.3's addition), and the audit's `host_event_refused`, which is v2's `host_event_dropped`. `TaskPreview.refused` is a code-form `String` (lib.rs:341) and becomes a `Msg` in 6.C2a; ade-headless prints the core's `String` errors as they are (ade-headless.rs:1047, 1277), so Chinese sentences reach its stderr until 6.C2a.
- **Start failures.** A failure before any window exists is not only printed: the shell shows it in a native dialog (main.rs:588-612, 736-753), with the texts of `take_instance_lock` (lib.rs:960-973), `Core::start` (lib.rs:1127-1169) and `claim_worktrees_dir` (manifest.rs:724-751), and the absence of WebView2. Under Q3's default (§11.2) the dialog's sentences are catalog keys, compiled into the shell at build time from every file in `src/i18n/locales/` (so a third language changes no shell code). The language is the first Windows display language that a catalog matches by §4.2's `matchLocale` rule, else `en`. The shell never reads the stored choice (§0.3 item 1), which lives in WebView2's profile anyway. The codes the shell shows (`start.*`, `shell.*`) take string arguments only and use no plural or select, so the shell fills them by plain substitution; the code form follows on its own line, for support. 6.C2a.

### 3.5 Old records

- A field typed `Msg` reads a JSON string as `legacy.text` (§3.1). This covers `run.json` and `memory.json` written by any earlier build.
- The UI's `CoreText` accepts a string everywhere, so an old sentence still inside `files` lists, an old audit line shown by a future viewer, and an unconverted core all display as written.
- A stored sentence is Chinese in every interface language. Where one is shown in a view, `MsgText` marks it `lang="zh-CN"` (§2.6), so it is drawn by the Chinese font and read out as Chinese in the English window too.
- Old Chinese handoff titles, saved check names, role names and run names are user data and are shown as they are.
- No code path rewrites `audit.jsonl`.
- **The change is one way.** A build from before 6.C1 cannot parse a `run.json` in which `AutoDenied.reason` or `Why::*.error` is an object, and `RunStore::open` moves a record it cannot parse out of the store. So the first start of a build that writes the new shape copies every `runs/<id>/run.json` to `runs.before-step6/<id>.json` once (the folder's existence is the marker) and logs `runs_backed_up`; the README section says that data written by this step is not read by earlier builds; and every C milestone is built and tested on scratch data folders only (`ADE_DATA_DIR`), never on the owner's. `memory.json` gains optional fields only and stays readable both ways.
- **Added 2026-12-25: code forms come first.** Since step 5, stored strings hold code forms as well as Chinese sentences (`AutoDenied.reason` and the audit's `tool_decision.reason` for step 5's ask reasons; the strings `Role::validate` and `Provider::validate` return). A reader therefore tries the code form first, in the core (`Repr`, §3.1's addition) and in the window (`coreText`, core.ts:146-175); only a string that is not a code form is an old sentence, marked `lang="zh-CN"`. A string that wraps a code form inside a sentence (defect 1 of §0.6.2, written until 6.C1) is an old sentence and is shown as stored.

### 3.6 Text for people and text for the model

**The rule.** A value is one of three things, and the type says which:

| Kind | Type | Written | Read by |
|---|---|---|---|
| A message for a person | `Msg` | a code and arguments | the UI, records, the audit log |
| Model text | `ModelText`, the second slot of `Decision::Deny`, the prompt builders' `String`s | English literals in `crates/` and `agent-host/` | the model |
| Data | `String`, `PathBuf`, numbers | by the user, the model, git, Windows | both, quoted as data |

- The RPC functions return `Result<ModelText, ModelText>`: `Core::rpc`, `memory_search`, `memory_propose`, `plan_propose`, `run_check`, `stage_inputs`, `view_changes`, `stage_submit`, `changes::view_changes`, `runs.rs` `stage_view`; `pipeline::parse_submission` returns `Result<Artifact, ModelText>` and `plan::from_proposal` `Result<Plan, ModelText>`. `rpc_reply` takes that type.
- Where one fact goes to both readers, the code holds both texts side by side, as the policy already does: `Decision::Deny(Msg, String)`, `Auto::Not(Msg, String)`, and now `plan::validate`, which returns `Result<(), plan::Invalid>` with `pub struct Invalid { pub msg: Msg, pub model: String }`. `save_plan` and `decide_plan` use `.msg`; `from_proposal` uses `.model`. The English sentence states the same fact with the same values (`phase "Build": role "qa" does not exist`; `item "Fix add": check "unit" is not a check of this project`).
- Model text is never looked up in a catalog, never built from a `Msg`, and contains no code. The host `Config` gets no language field. The en catalog is UI text: editing it changes nothing a model reads.
- The host's first line (`Config`) and every later line the core writes to it are the same bytes whatever the interface language, for the same data. `host_config_is_ascii` (§9.1) checks the part the core controls: with ASCII fixtures and accepted check suggestions, the config line holds no character outside ASCII.

**The only model-text edits of this step** (rows 1 to 7 remove Chinese or a display language from what the model reads; row 8 adds one sentence that is the same in every interface language; everything else stays byte for byte):

| # | Where | Before | After |
|---|---|---|---|
| 1 | `changes::add_untracked` | `+[符号链接，未读取内容]`, `+[路径经过链接，指向工作目录之外，未读取内容]`, `+[文件较大（N KB），未显示内容]`, `+[二进制文件]` | `+[symbolic link: content not read]`, `+[path leads through a link out of the worktree: content not read]`, `+[large file (N KB): content not shown]`, `+[binary file]`; the same fact goes to the UI as `FileChange.note` |
| 2 | `plan::from_proposal` | `the plan is not valid: <Chinese sentence>` | `the plan is not valid: <Invalid.model>` |
| 3 | `runs.rs` `stage_view` | `Secure ADE could not compute the changes: <Chinese sentence>` | `Secure ADE could not compute the changes.` |
| 4 | `memory_propose`, `plan_propose` | a `Store::put_memory` / `put_plan` sentence | `Secure ADE could not store this: too many entries are waiting for the user's review.` / `Secure ADE could not save this. Continue without it.` |
| 5 | `roles::builtin()` | names 实现者, 规划师, 测试员, 审查员, 研究员 and Chinese summaries (printed in the `plan_propose` tool description) | `Implementer`, `Planner`, `Tester`, `Reviewer`, `Researcher`; summaries in English |
| 6 | `write_handoff`, `run_handoff` | a new handoff's title joins name and request with `：` | with `: ` |
| 7 | agent-host `adeTools`, the `run_check` description | every check as `id (name: command)` | `id: command` when the name equals the id (a suggested or unnamed check, §3.4), else as before |
| 8 | agent-host `systemAppend`, a new part after the first | nothing says in which language to write | `Write everything a person will read (replies, summaries, findings, proposals for the plan and for memory, questions) in the language of the user's request. Identifiers, code, commands and file contents stay as they are.` |

Row 8 is why a user who writes an English goal gets English review findings, in the Chinese window as in the English one; for a stage the request is the goal its first message starts with. It does not depend on the interface language, and nothing in the core checks the answer.

**The ways catalog text can still reach a model**, each through a field the user sees and can edit before it is sent or saved: the prompt templates of the composer and the planner (`home.tpl.<id>.prompt`, `plan.prompt.*`, `home.item_prompt`), written into the prompt box on a click; the default name of a new role (printed in the `plan_propose` description once saved), phase or work item (in the plan block). These keys are in the reviewed set of §6.2. Saved check names and custom role names the user typed still appear in tool descriptions: they are the user's text. Nothing else that the UI translates is printed for a model.

**Tests that enforce it** (§9.1): `sources_hold_no_cjk`, `no_language_reaches_the_core`, `every_call_matches_the_registry`, `the_host_never_receives_a_code`, `host_config_is_ascii`, `host_events_are_checked`, `audit_reasons_are_messages`, `a_chain_with_both_shapes_verifies`, and the existing tests that pin model text word for word, which must pass unchanged apart from the eight rows above (a test or a fake model server that pins the whole system prompt gains the sentence of row 8 in the milestone that adds it).

**Moved (2026-12-25; the tree wins).** `agent-host/main.ts` is gone. The core writes the model's system text and the app tools' descriptions (`prompt.rs` `system_append`, `app_tools`), and the adapters (`adapters/claude-code`, `acp`, `pi`, `mcp-relay`, `shared`) hand them to their runtimes. Rows 5, 7 and 8 therefore apply to `prompt.rs`: the plan tool's role list (prompt.rs:416, `id (name)` with Chinese built-in names), the check tool's lines (prompt.rs:299, `id (name: command)` with Chinese suggested names), and the output-language sentence, which every runtime then receives alike. The RPC functions still return `Result<String, String>` (lib.rs:3218, 3243, 3268, 3298, 3343, 3630; runs.rs:1878, 1886, 1941; changes.rs:275), and every path of F8 remains (plan.rs:704, runs.rs:1957, the diff markers of changes.rs:140-148). The model text of the newer steps (stopgate.rs's reports and send-backs, the rest of `prompt.rs`, the question checks of controls.rs:554-593, `openai.rs`, the English halves of the policy) is English already and stays as it is. The diagnostics of runtime entries, tool maps and the evidence rules file are read by a person, not a model: Q2 of §11.2.

**Row 8 and the text the core reads (added on review, §0.7 F4).** Row 8 asks the agent to write in the user's language, and step 6 reads that text: its claim, negation and scaffold detection works from word lists of zh and en (§8 row 28), the two languages that ship; text the agent writes in another language is not read by it (§11 item 11). 6.C5 makes those tables data keyed by language tag, as data the core reads and never as a language the core knows: the core matches every table against every text, so no language reaches the core (§4.5), and a later language's words are an entry, not a Rust change (cut to that mechanism by §0.8).

### 3.7 Code namespaces

A code is `namespace.thing[.detail]`, segments of `[a-z0-9_]`, at most four. The namespace says what the message is about, not which file emits it.

| Namespace | About | Emitted mainly by |
|---|---|---|
| `start` | the core could not start | lib.rs `Core::start` |
| `store` | saving the core's own files | lib.rs, memory.rs, runs.rs |
| `provider`, `model` | model services, keys, model names | providers.rs, gateway.rs, lib.rs, pipeline.rs |
| `project`, `check`, `root` | projects, their checks, the project folder | memory.rs, manifest.rs, lib.rs |
| `memory` | memory entries | lib.rs, memory.rs |
| `role`, `rule` | roles and path rules | roles.rs, plan.rs, lib.rs |
| `task` | plain tasks and the agent process | lib.rs, manifest.rs |
| `plan`, `gate` | plans, proposals, phase gates | plan.rs, lib.rs |
| `policy` | tool-call decisions: `policy.*` refusals, `policy.ask.*` questions, `policy.auto.*` why a listed command still asks, `policy.cc.*` Claude Code's own doubt | policy.rs, lib.rs |
| `net` | the egress gateway | gateway.rs, manifest.rs |
| `changes` | the changes view | changes.rs, lib.rs |
| `git` | running git | gitsafe.rs |
| `fs` | files and folders | worktree.rs |
| `wt` | worktrees and patches | worktree.rs |
| `flag` | why a file of the patch needs a tick | worktree.rs |
| `run` | pipeline runs: preflight (`run.*`, `run.warn.*`), actions, `run.activity.*`, `run.invariant.*`, `run.note.*`, `run.sibling.*`, `run.stage.*`, `run.role.*`, `run.shape.*` | pipeline.rs, runs.rs |
| `audit` | what `verify` found | audit.rs |
| `shell` | the desktop shell | src-tauri/src/main.rs |
| `legacy` | `legacy.text` | msg.rs |
| `host` | what the agent host may say | agent-host/main.ts, lib.rs (fatal) |

Step 5 adds the namespaces `ctl` (task controls) and `question`, and codes in `policy`, `net`, `role`, `task` and `run` (Appendix A.11).

A new code for a literal the rerun finds: the namespace of what it is about; a name that states the condition (`run.resume_budget`, not `run.error_7`); one code per distinct condition, shared by every site that reports it (`project.not_found` replaces twelve literals).

**As built (2026-12-25; the tree wins).** Step 5's codes are `task.ctl.*`, `task.perm.*`, `task.question.*`, `task.notice.*` and `task.start.*` (not `ctl.*` and `question.*`) and `net.gw.*` (not `net.*`); the runtime layer added `runtime.*`, step 6 `evidence.*`; the document-projects build adds `docs`, `checks`, `roles` (plural, where A.3 and the registry's `role.*` are singular), `plan`, `gate` and `change`. A new code of this build uses a namespace as built where one fits (`net.gw.*` for the gateway, `role.*` for a role's own validation) and the table above for the rest. One code per condition holds for new sites. Where two built codes already name one condition, both stay, because a record or an audit line may hold either; new sites use the one that 6.0 names in `docs/i18n/notes.md`, and the catalogs may give the two the same text. The case known now: after the document-projects build, "project not found" is `evidence.project.unknown` and `plan.project_unknown`, so A.3's `project.not_found` is not added and its twelve sites take the one 6.0 names.

### 3.8 File by file

| File | Changes |
|---|---|
| `msg.rs` (new) | §3.1, `HOST_CODES` and `host_event` (§3.3), and the tests `sources_hold_no_cjk`, `no_language_reaches_the_core`, `every_call_matches_the_registry`, `host_codes_match_the_registry`, `legacy_strings_load`, `args_round_trip`. |
| `policy.rs` | `Decision::Deny(Msg, String)`, `Decision::Ask(Msg)`; `fn deny(why: Msg, en: &str)`; `Auto::Not(Msg, String)`; `claude_code_flag -> Option<Msg>` (`policy.cc.outside`, `policy.cc.read`, the note as the optional `note`); `escalate` wraps with `policy.unattended { reason }` / `policy.tainted { reason }`; the shell rule with `policy.shell_needs_approval { why }` and `policy.ask.shell_because { why }` (each wrapper's text now ends with what it wraps, §3.2); the git vectors as `keys` (at most four) and `total` (0 when there are no more). The English halves are untouched. Tests assert `.is("policy.…")` and the English text as before. |
| `lib.rs` | `UiEvent` fields (§3.4). `permission_request`: `Decision::Ask` joined with a doubt becomes `policy.ask.both { first, second }`; `AutoDenied.reason`, the audit `reason` and the event `reason` are the same `Msg`. `on_host_exit`: `task.ended`, `task.exit`. The `fatal` arm emits `{kind:"error", msg: host.fatal { detail }}`. The `event` arm passes the host's event through `msg::host_event` and forwards only what comes back; a refused event is logged as `host_event_refused` (§3.3). `StartError::{Refused(Msg), Invariant(Msg)}`. Every public method returns `Res<_>` with the codes of Appendix A. `rpc` and its seven functions return `ModelText`. `write_handoff`: `task`, `request`, `": "`. `resolve_project`: the path, cut to the name limit, where it wrote `项目`. `Status.limits` (§8.2). `spawn_host` sends built-in roles with their English names. |
| `providers.rs`, `roles.rs`, `manifest.rs`, `memory.rs` | `validate`, `parse_base_url`, `resolve`, `check_key`, `check_root`, `Manifest::within`, `Store::*`, `validate_project`, `clean_text` return `Res<_>`. `roles::builtin()` in English; name limit 40, summary limit 160. `suggest_checks`: `name = id` (§3.4). `memory::has_url` splits on the escaped set of §8.1. Name limits are constants in one place (§8.2). |
| `plan.rs` | `validate`, `span`, `check_kept` return `plan::Invalid` (§3.6); `from_proposal` returns `ModelText`. |
| `gateway.rs` | `NetEvent` reasons; `fetch_models -> Res<Vec<String>>` (`provider.no_key`, `provider.connect_failed`, `provider.upstream { detail }` holding `openai::error_for`'s text, `provider.not_json`); `Route::new -> Res<Self>`. What the gateway answers to Claude Code is model text and is untouched. |
| `audit.rs` | `VerifyReport.problem: Option<Msg>`; the five problems are `audit.not_json { detail }`, `audit.missing_fields`, `audit.sequence { seq, expected }`, `audit.prev_mismatch`, `audit.modified`. |
| `gitsafe.rs` | `GitEnv::command` adds `.env("LC_ALL", "C").env_remove("LANGUAGE").env_remove("LC_MESSAGES").env_remove("LANG")`. `exec` returns `Result<Vec<u8>, (Option<i32>, String /* stderr or OS text */)>` as today; `run_inner` builds `git.failed { sub, exit, detail }`; `resolve`, `command`, `drivers`, `repo_vectors` return `Res<_>`. |
| `worktree.rs` | Every function returns `Res<_>`; `list()` is gone (callers pass `paths` cut to ten and `more`); `sensitive -> Option<Msg>`; `ApplyError::{Refused(Msg), Conflict(Vec<String>)}`; `conflicts` takes git's stderr itself (the `detail` of `git.failed`), not a wrapped sentence; `config_changed` adds no pretend name (an empty list says "the fingerprint changed and no listed file did"); `inspect`'s warnings are `Vec<Msg>`. |
| `changes.rs` | `Changes.reason: Option<Msg>`; `FileChange.note`; the English markers of §3.6. |
| `pipeline.rs` | `StageKind::zh` is deleted. `role_fits`, `resolve_lane`, `resolve_stages`, `resolve_lanes`, `clean_goal`, `check_apply`, `check_keep` return `Res<_>`; `validate_new_run` returns `(Vec<Msg>, Vec<Msg>)`. `Rejected` becomes `enum Rejected { Refused { why: Msg, run: Option<Box<Run>> }, Stale { reason: &'static str, run: Option<Box<Run>> } }`. `Why` and `FlagKind` fields (§3.4). The thirteen internal invariants call `invariant(r, "…")`, which now stores `run.invariant.internal { what }` with the same English identifier. `Event::StageInvariant.detail: Msg`; a failed scan is `run.invariant.scan_failed { cause }`. Messages take `MAX_ROUNDS`, `MAX_RUN_USD`, `MAX_ATTEMPTS`, `MAX_OPEN_RUNS`, `MAX_GOAL_CHARS`, `MAX_PATCH_BYTES` as arguments. All model text (`stage_block`, `first_message`, `nudge_text`, `render_inputs`, `parse_submission`, `EndReason::text`, `cause_text`) is untouched. |
| `runs.rs` | `activity(run, Option<Msg>)`; `failure_text` returns `run.setup_failed { check, why, out? }` with `why` one of `check.why.*`; `sibling_taken -> Option<Msg>`; `try_apply` returns `Result<u32, ApplyError>` and `Event::Applied` carries it, so a refusal lands in `ApplyConflict.refused`; `start_run`, `run_action`, `run_changes`, `run_patch`, `run_inputs`, `compare_runs`, `reveal_run` return `Res<_>`; `stage_request` names the task with `kind.name()`; `run_handoff`: `task`, `request`, `": "`. `RunStore::open` makes the one-time copy of §3.5 before it reads anything (6.C1). |
| `bin/ade-headless.rs` | Prints messages as objects and with `Display` (§3.4). Its own English messages stay. |
| `src-tauri/src/main.rs` | Every command returns `Result<_, Msg>`; `set_capture_exclusion` returns `shell.capture_exclusion { detail }` and `shell.window { detail }`; new command `system_languages` with its debug-only injection (§4.2); the development switches (§8.1). |
| `agent-host/main.ts` | 6.C1, `translate`: `{ kind: 'status', msg: { code: 'host.api_retry', args: { attempt, max, status } } }` (`status` left out when there is none) and `{ kind: 'error', msg: { code: 'host.model_error', args: { detail: String(msg.error) } } }`. 6.C4: rows 7 and 8 of §3.6 (`adeTools`, `systemAppend`). Nothing else: no language in `Config`, no other change to prompts or tool descriptions. |

**Revised 2026-12-25.** The `agent-host/main.ts` row is now two: `adapters/**` (their fixed messages as host codes, 6.C1) and `prompt.rs` (rows 5, 7 and 8 of §3.6, 6.C4). New rows: `host.rs` and `msg.rs` (`HOST_CODES` with the adapters' codes, 6.C1); `outside.rs` (its two sentences as codes, 6.C1); `runtimes.rs`, `action.rs` and `evidence.rs` (their diagnostics, Q2, 6.C2b; `LABEL_LANGS`, 6.C0); `taskctl.rs`, `approval.rs`, `controls.rs`, `checks.rs`, `job.rs` (their remaining sentences, 6.C2a). The document-projects build's new files (`docs.rs`, `doccheck.rs`, `changerec.rs`, `pmode.rs`, `office/**`, `docindex.rs`) send codes from their first commit. Each row's milestone is §10's, not the one named in the column above. *Added on review (§0.7):* `msg.rs` gains the argument kind `foreign` and its type (6.C2b, F11); `evidence.rs`, `evidence-rules.json` and `project-mode.json` hold their text tables keyed by language tag, as data (6.C5, F4; zh and en entries since the cut, §0.8); `host.rs`'s test reads every file of `src/i18n/locales/` (6.C1, F4); `changerec.rs`'s export takes a label for every value it writes and `office.revision_author` follows Q7 (6.C4, F20).

---

## 4. Language choice and settings

### 4.1 Storage

The choice is one Web Storage entry, key `ade.locale` (`LOCALE_KEY`), in `window.localStorage`:

| Stored | Meaning |
|---|---|
| nothing | never chosen: follow Windows, and show the language strip on the first screen |
| `auto` | follow Windows; the strip is dismissed |
| the `id` of a row of `LOCALES` | that language |

```ts
// locales.ts
export type LocaleStore = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };
/** null unless the exact text of a Choice is stored (`auto`, or an id of `list`); a store that throws reads as null. */
export function readChoice(store: LocaleStore | null | undefined, list?: readonly LocaleInfo[]): Choice | null;
/** A store that throws only loses the memory; the choice still holds while the app runs. */
export function writeChoice(store: LocaleStore | null | undefined, c: Choice): void;
export function isLocale(s: string, list?: readonly LocaleInfo[]): s is LocaleId;
```

Same pattern as `readPinned` / `writePinned` (layout.ts), and tested the same way with an injected store. Nothing is written until the user picks a language or dismisses the strip. The entry lives in the window's own profile (WebView2 keeps local storage in `<data folder>\EBWebView`; a debug build started with `ADE_DATA_DIR` gets a fresh profile in that scratch folder, so it starts as a first run), and no code outside `src/` reads it.

**Built (2026-12-25):** `LOCALE_KEY` and `readChoice` (locales.ts:35, 51; tested at controls.test.mjs:818-834). Not built: `writeChoice`; `LocaleStore` has `getItem` only (locales.ts:47); nothing in the shipped window writes the entry (only the dev mock's `?lang=`, mock.ts:69). 6.U1b.

### 4.2 First run: which signal wins

```ts
/** A language tag to one of ours: an exact id (case-insensitive, `_` as `-`); else the first row of
 *  the list with the same language subtag (`zh-Hans-CN`, `zh-TW` → `zh-CN`; `en-GB` → `en`). null for
 *  anything else, a malformed tag included. */
export function matchLocale(tag: string, list?: readonly LocaleInfo[]): LocaleId | null;
/** The first candidate that matches; else FALLBACK (`en`). */
export function pickLocale(candidates: readonly string[], list?: readonly LocaleInfo[]): LocaleId;
/** What "follow Windows" means. The one function behind the first run, the settings row and the stored choice `auto`. */
export function detect(system: readonly string[], navigatorLanguages: readonly string[], list?: readonly LocaleInfo[]): LocaleId;
/** The tag numbers and dates follow for a language (§2.5): the first of `system` (then of the navigator's
 *  list) that matches `id`, names a region, has the same script as `id` once both are maximized
 *  (`zh-TW` is Traditional and is not a region of `zh-CN`), and that `Intl` supports; else `id`. */
export function regionFor(id: LocaleId, system: readonly string[], navigatorLanguages: readonly string[]): string;
```

`detect(system, nav)` is `pickLocale([...system, ...nav])`. The candidates, in order:
1. **The Windows user language list**: Settings → Time & Language → Language → Preferred languages, the list of which Windows says that apps appear in the first language they support.
2. **The Windows display languages** (`GetUserPreferredUILanguages`).
3. `navigator.languages` of the webview.

1 and 2 come from one new shell command, as one merged list; 3 is the fallback when the command is missing or returns nothing (design mode in a browser, a shell from before 6.C4). The regional format and the system locale are **not** used: they say how to write a date, not which language to read. A machine whose list starts with `zh-Hans-CN` or `zh-SG` starts in 简体中文; a list with no supported language (`ja-JP`, `es-MX`) gives English; a list `en-GB` gives English with British dates.

On this machine the three signals agree (F14: all of them say Simplified Chinese), so the first run is in 简体中文 and the case in which they differ cannot be seen here. It is therefore tested with injected lists, and which of 1 and 2 should win when they differ is a policy question for the owner (§11); the rule above is the default.

```rust
// src-tauri/src/main.rs
/// The user's languages as Windows lists them, most preferred first: the user language list
/// (HKCU\Control Panel\International\User Profile, value Languages), then the display
/// languages. Read-only; BCP 47 tags; empty when neither can be read.
#[tauri::command]
fn system_languages() -> Vec<String>
```

- `RegGetValueW(HKEY_CURRENT_USER, "Control Panel\\International\\User Profile", "Languages", RRF_RT_REG_MULTI_SZ, …)`, then `GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, …)`; both return NUL-separated lists. `windows-sys` gains the features `Win32_System_Registry` and `Win32_Globalization` in `src-tauri/Cargo.toml` (no new crate).
- Two pure functions hold the logic and are unit-tested: `fn tags(multi_sz: &[u16]) -> Vec<String>` and `fn merge(a: Vec<String>, b: Vec<String>) -> Vec<String>`: an entry is kept only if it matches `^[A-Za-z0-9-]{2,35}$`; duplicates are dropped case-insensitively; at most 16 entries.
- **Injected lists, debug builds only.** Under `cfg(debug_assertions)` the command first reads the environment variable `ADE_SYSTEM_LANGS`, written `<user list>|<display list>` with commas inside each (`zh-Hans-CN|en-US`); when it is set, the two lists come from it instead of from Windows, through the same `tags` filter and `merge`. A release build does not contain the read. The design mode has the URL parameters `syslang` (what the mock's `system_languages` returns) and `navlang` (used in place of `navigator.languages`), both development only.
- The command is in the shell, not in `ade-core`: the core has no language (§4.5). It takes no input, writes nothing and is not audited. Other platforms return an empty list.

Boot (`src/main.tsx`):

```tsx
async function boot() {
  if (import.meta.env.DEV && !('__TAURI_INTERNALS__' in window)) await import('./dev/mock');
  const store = localStore();                                   // window.localStorage, or null when it throws
  const choice = readChoice(store);                             // Choice | null
  const system = api.systemLanguages().catch(() => [] as string[]);   // asked on every start; awaited only when it decides the language
  const nav = devParam('navlang')?.split(',') ?? [...navigator.languages];
  const forced = devParam('lang');                              // screenshots; development builds only
  const locale = forced ?? (choice && choice !== 'auto' ? choice : detect(await system, nav));
  document.documentElement.lang = locale;                       // before the first paint
  createRoot(document.getElementById('root')!).render(
    <StrictMode><I18nProvider init={{ locale, choice }} system={system} nav={nav} store={store}><App /></I18nProvider></StrictMode>,
  );
}
```

With a stored language nothing is awaited: the list resolves into the provider's state after the first paint, where it gives `auto` (what the settings row names), `region` (§2.5) and nothing else. `setChoice('auto')` and the settings row use `detect` over that same list, and wait for it if it has not arrived; "follow Windows" is never computed from the navigator alone while the shell command exists. So the row cannot name one language and the next start pick another: stored `en`, Windows list `zh-Hans-CN`, navigator `en-US` → the row says 简体中文, choosing it switches to 简体中文, and the next start is in 简体中文. The list is asked for again when the language tab opens.

`devParam` returns null in a production build. `lang` is accepted only when `isLocale` says so or it is the pseudo-language id (§6.3), and stores nothing. *Revised on review (§0.7 F9, TL-12):* the one test for that is `devLocale()`, which the galleries and the mock use too. (It also accepted the staged development ids `ja-XS`, `ko-XS` and `es-XS`, which went with the cut, §0.8.)

**What WebView2 itself reports** was not run for this spec. The step of 6.U1 that pins the real-window test (§9.4) reads `navigator.languages` and `navigator.language` in the real window and writes them, with the Windows lists of the machine, into `docs/i18n/notes.md`; if they contradict the fallback order above, that is raised before 6.U3.

**Not built (2026-12-25):** no `system_languages`, `api.systemLanguages`, `detect`, `matchLocale`, `pickLocale`, `regionFor`, `syslang` or `navlang`. Boot does not read the choice (main.tsx:51-57), `index.html` has `lang="zh-CN"`, `<html lang>` is set after the first paint (react.tsx:28), and with nothing stored, or `auto`, the window shows zh-CN (`shownLocale`, locales.ts:59), not what Windows says and not `en`. 6.C0 registers the command; 6.U1b builds the rest. `tests/gui-smoke.mjs` runs once, in 6.J (S6§6.5's rule), so the reading of `navigator.languages` in the real window moves there.

**Revised on review (§0.7 TL-17), and undone by the cut (§0.8).** The review had the command return the Windows display languages beside the merged list, for one sentence: the font notice of §5.1, which named Windows' Settings path in the language Windows shows on a machine without a Japanese interface font. The notice went with Japanese, so the command returns the merged list alone, as specified above. The start dialog (§3.4's addition) reads the display languages in the shell itself, not through this command.

### 4.3 The settings UI

- **Settings → 语言** (`SettingsTab` gains `'language'`, first in the list; key `settings.tab.language.tab`). A radio list:
  - `settings.language.auto` 跟随 Windows（`<own/>`）, a rich message whose slot is the own name of the language `auto` gives now, in a `<span lang>` of that language; without the name while the Windows lists have not arrived;
  - one row per entry of `LOCALES`: the language's own name (`LocaleInfo.name`, data, never translated) in a `<span lang={id}>`, and beside it, dimmed, its name in the language now shown, from `fmt.languageName(info.nameTag)` (英语 / English for en, 简体中文 / Simplified Chinese for zh-CN). No catalog has a key per language, so a third language adds no key anywhere.
  Picking a row calls `setChoice` and the whole window changes at once. Under the list: `settings.language.model.hint` (the agent's instructions are always in English; what you type is sent as you type it, and the agent is asked to answer in your language); `settings.language.native.hint` (the date picker, the right-click menu and the folder and file dialogs are drawn by Windows and follow its display language; corrected on review, §0.7 F21); and, when `region` differs from the language, `settings.language.region.hint` with the region's name from `Intl.DisplayNames` (Numbers and dates follow British English). (The five-language plan also had a mark on a row drawn with a poor font and a notice under the list, both for Japanese; they went with the cut, §0.8.)
- **The first screen.** While `choice === null`, `Home` shows a strip above the hero: a globe icon and the languages of `LOCALES` as buttons, each by its own name with `lang={id}` (so each name is drawn with its own language's font and read out in its own language), the current one marked, and a close button. It holds no sentence, so it reads the same whatever language was picked. A language button calls `setChoice(id)`; the close button calls `setChoice('auto')`. Either way the strip is gone for good. Keys: `settings.language.strip.aria`, `settings.language.strip.keep.aria`.
- **The palette**: a command `palette.cmd.language` opens Settings on that tab. `App`'s `settings` state gains the value `'language'`.
- In a development build the list has one more row for the pseudo-language, labelled with its id `en-XA` (data from `pseudo.ts`, not catalog text).
- Privacy, models, roles and data are unchanged apart from their text.

**Not built (2026-12-25):** `SettingsTab` is `'models' | 'roles' | 'rules' | 'privacy' | 'data'` (Overlays.tsx:55; step 6 added the evidence rules tab) with Chinese tab labels (65-69); Home has no language strip; there are no `settings.language.*`, `settings.tab.language.tab` or `palette.cmd.language` keys. The language tab goes first, before the others, in 6.U1b, which keys the other tab labels of that list at the same time (`settings.tab.<id>.tab`; §0.7 TL-15): five templates send the user along `设置 → 模型服务 → 能力与价格` (zh-CN.json:13, 14, 35, 49, 58) and `core.provider.wire_invalid` quotes 「能力与价格」, so the words of that path must be the tab's and section's own keys, in both catalogs, before the source pass is applied (§7.5's UI names).

### 4.4 Input that depends on the language

1. **Input methods.** `composing(e)` is in `ui.tsx` already, and `tests/ui-forms.test.mjs` already fails a handler that acts on Enter, Space or Escape without asking it. This step adds no second helper: every key handler it writes or moves in a text field returns first when `composing(e)`, the arrow keys of a list under a text field included (as the palette does). Confirming a Chinese conversion, or any input method's, never runs a command or commits a name.
2. **Separators.** Lists typed by hand (hosts, models, globs) split on `/[\s,，、;；]+/`.
3. **Shortcuts** go through one helper (corrected on review of the cut, CUT-09, to the rule of `docs/hardwiring-audit.md` OU-09 and H4, which assigns it to 6.U3). It returns at once when `e.isComposing || e.keyCode === 229` (an input method is composing); it requires `e.ctrlKey && !e.altKey && !e.metaKey` (AltGr arrives as Ctrl+Alt, so AltGr+N, a letter on a Polish layout, is not Ctrl+N); it matches `e.key`, case-insensitively, and falls back to the physical key (`e.code === 'KeyK'`) only when `e.key` is not an ASCII letter (a Cyrillic or Greek layout). So a shortcut works on a Latin layout that moves the letter and on one that types another script, never fires while an input method composes, and never takes a letter typed with AltGr. Its logic is a pure module the Node tests load (`src/shortcut.ts`); App.tsx's four shortcuts (Ctrl+K, Ctrl+N, Ctrl+, and Ctrl+I) use it through `ui.tsx`.
4. **Spelling.** `index.html` has `<body class="dark" spellcheck="false">`: the attribute is inherited, so no field shows WebView2's underlines, whose dictionary follows Windows and not the app.
5. **Search.** Text is compared after `fold(s)` (`guard.ts`): NFKC (full-width and half-width forms match), then the combining marks that follow a Latin letter are removed (`résumé` is found by `resume`; kana voicing marks and Hangul are left alone), then lower case. It works on any language, because project and task names are the user's text in whatever language the user writes. The palette matches a command against its label in the language shown and against its English label (`alt`), so a user of the Chinese window who types `settings` finds it; projects and tasks match by their own names.
6. **Cutting text** counts code points, in one helper `clip(s, n)` in `guard.ts`, also where a limit is checked before a save.
7. **Typed numbers.** Every number is typed into a `NumField` (F17), which reads it with `fmt.decimal`, the mark the same screen prints (§2.7). In a window whose region writes a decimal comma (`en-ZA`) `1,5` is one and a half and `1.5` is refused, as `1,000` is refused where the mark is a point: a grouped number is never guessed. Full-width digits and marks from an input method are read as before.
8. **Native widgets** (`<input type="date">`, the context menu) are drawn by WebView2 in the Windows display language until 6.X1. No message of the app relies on the browser's own validation text; the date field shows `fmt.dayFull` of its value beside it. There is no native number field left. The folder and file dialogs are not WebView2's: they are Windows' common dialogs, opened through `@tauri-apps/plugin-dialog` (Home.tsx:304, Agents.tsx:288 and 805), and their buttons follow the Windows display language for good, 6.X1 or not; only their titles are the app's text (§11 item 2; corrected on review, §0.7 F21).

**State (2026-12-25):** `composing()` is in ui.tsx, and `tests/ui-keys.mjs` now checks keyboard use per language. Separators split on `/[\s,，]+/`, without `、`, `;` and `；` (ui.tsx:92, Providers.tsx:147); shortcuts read `e.key` only (App.tsx:187-196); `body` has no `spellcheck="false"` (index.html:8); there is no `fold` and no search by the English label; no view uses `clip`, and Roles.tsx:159 cuts a copy's name with `slice(0, 16)`; `NumField` is given no decimal mark (ui.tsx:134-149). Items 1 to 6 come in 6.U3 (with the files), item 7 in 6.U2, `spellcheck` in 6.U1b.

### 4.5 What the core needs to know

Nothing. The core, the shell's commands (other than reading Windows' lists for the UI) and the agent host never receive, store or branch on the UI language:
- policy decisions, prompts, tool descriptions, tool results, stage inputs and denial messages are the same bytes in every language;
- records and audit entries hold codes and arguments, so two users with different languages produce the same log for the same actions;
- `ade-headless` and the fake-model tests need no language.

`no_language_reaches_the_core` (§9.1) keeps it so: it fails when `crates/ade-core/src`, `src-tauri/src` (outside `system_languages` and its helpers) or `agent-host/main.ts` uses one of the identifiers `locale`, `ui_lang`, `language` or `navigator`. It reads identifiers, with comments and string literals removed: the English prompt sentence of §3.6 row 8 contains the word "language" and is not a finding.

**Revised 2026-12-25.** The files are now `crates/ade-core/src`, `src-tauri/src` (outside `system_languages`, its helpers and the start dialog's language choice of §3.4's addition) and `adapters/**`. One exception exists in the tree and goes in 6.C0: `action.rs:50` holds the list `LABEL_LANGS = ["zh-CN", "en"]` and requires exactly these two keys in a tool map's `label` (action.rs:1076-1087). A label then takes any well-formed language tag, at least one, as a runtime entry's name already does (runtimes.rs:672-682); the window shows the language shown, else `en`, else the first. The core checks the tag's shape, never a list.

---

## 5. Typography and layout per language

### 5.1 Fonts, line breaking, quotes (`src/styles.css`)

`<html lang>` is always one of the ids of `LOCALES` (or the pseudo-language's `en-XA`), set by boot and by `setChoice`. Fonts follow **the language of the element**, not only of the root: a language's own name in the strip, the Chinese sentence of an old record in the English window, any element that says `lang`. That mechanism is what a later language's font rule plugs into (§1.3); since the cut (§0.8) it has one rule of its own, for Chinese. The tokens `--font` and `--mono` keep their names; every existing `var(--font)` and `var(--mono)` picks up the language.

```css
/* The marks Chinese shares with Latin text. Geist claims U+2000-206F and would draw the
   ellipsis on the baseline and the quotes narrow; this alias hands them to the Chinese font. */
@font-face { font-family: 'ADE Marks SC'; src: local('Microsoft YaHei UI'), local('Microsoft YaHei'); unicode-range: U+2014, U+2018-2019, U+201C-201D, U+2026; }

/* The default, for the root and for every element that names a language: Latin-script languages need nothing more. */
:root, [lang] {
  --font: 'Geist Variable', 'Segoe UI', system-ui, sans-serif;
  --mono: 'Geist Mono Variable', 'Cascadia Code', Consolas, monospace;
  --wb: normal;            /* word-break for interface text */
  --lb: auto;              /* line-break */
  quotes: '“' '”' '‘' '’';
}
:lang(zh) {
  --font: 'ADE Marks SC', 'Geist Variable', 'Microsoft YaHei UI', 'Microsoft YaHei', sans-serif;
  --mono: 'Geist Mono Variable', 'Cascadia Code', Consolas, 'Microsoft YaHei UI', 'Microsoft YaHei', monospace;
  --lb: strict;
}
body, [lang] { font-family: var(--font); word-break: var(--wb); line-break: var(--lb); overflow-wrap: break-word; }
:is(h1, h2, .hero, .empty-title, .dm-th, .ck-th, .sc-long) { text-wrap: balance; }
.said-sum::before { content: open-quote; } .said-sum::after { content: close-quote; }
```

This structure was run in Chrome 159 on this machine (with the Japanese and Korean rules of the version before the cut, §0.8), and the font of every node was read back with `CSS.getPlatformFontsForNode`: a `lang="en"` paragraph inside a Chinese page has no Chinese font at all (without the `[lang]` default it took `…` and the quotes from YaHei through the inherited token), a `lang="fr"` element with no rule of its own is all Geist, `……`, `——` and `“ ”` inside Chinese text come from YaHei, and an element of another language with a rule of its own inside the page was drawn by that rule, which is what a later language's rule relies on. The `:lang()` rules must stand after the `[lang]` default, and before any class rule that sets a font (`.mono { font-family: var(--mono) }` then reads the element's own `--mono`).

- **No `system-ui` in the Chinese stack**, nor in any later one for a CJK script. It is the Windows interface font, which is another script's font on another Windows: the first draft's Japanese stack ended in it and was drawn with Chinese glyph shapes on this machine (F16). The Latin default keeps it, after Segoe UI. `'PingFang SC'` (not a Windows font) leaves the stack.
- **Chinese** uses strict line-breaking rules (no line starts with `。` `、` `）`).
- **English** breaks at spaces; no automatic hyphenation.
- **Text whose language is known says so.** The buttons of the first-run strip and the rows of the language list carry `lang={id}`; a stored Chinese sentence is wrapped in `lang="zh-CN"` by `MsgText` (§2.6). User content has no language tag and is drawn with the interface language's fonts (§11).
- Text that is user content, model output or code keeps its own rules (`.prose`, `.code`, `.said`, `.hp-text`, `.core-text`: `pre-wrap` and `break-word`), whatever the language.
- **Sizes**: 13px body; 12px is the smallest size for any text in any language. `--fs-micro` (11px) stays, for strings that are never translated: single Latin letters, counters, version tags (`A`, `B`, `×2`, `v1`). A translated label never uses it; the comment at the top of the file is rewritten to say so. The existing size tests stay as they are.
- **No forced capitals**: `text-transform: uppercase` is removed from `.io-label` and `.hud-title` (it does nothing to Chinese and would shout English labels, a check id and the file name `manifest.yaml`), and their `letter-spacing: 0.04em`, which was there for the capitals, goes with it. English labels are written in sentence case in the catalog.
- The class `.cn-line.zh` is renamed `.cn-line.words` (a line of words in the interface font), with its four uses in `Run.tsx`.
- `font-feature-settings: 'ss01', 'cv11'` stays on `body`; 6.V checks on screenshots that the fallback fonts are unaffected.

**Which fonts may draw a language is data** (`LOCALES[i].fonts.ok`, §2.1): every family a `:lang()` rule names after Geist and the code fonts is in its row's list, and every family of the list is named by the rule; a test compares the two. (The row's `poor` list of the five-language plan named fonts that only keep a script readable, which arose for Japanese alone; it went with the cut, §0.8.)

**No CJK font is bundled** (0.3 item 9). Microsoft YaHei (with YaHei UI) is among the fonts of every Windows 10 desktop image (F16), and this machine has it. A font of that list can still be missing (Yu Gothic, of the same list, is missing here), so the app does not assume, and two things stand where the first draft's sentence "Windows 10 ships all the fallbacks named" stood:

1. **A test reads the font that was really used.** `tests/ui-layout.mjs --locales …` (§6.4) asks the browser, through `CSS.getPlatformFontsForNode`, which families drew the catalog text of the gallery (§6.5) and every element that has a `lang` attribute, in each language. A family is accepted when it is a bundled font (`isCustomFont`), a family of the row's `ok` list, or one of the Latin fallbacks (Segoe UI, Cascadia Code, Consolas, the Segoe symbol and emoji fonts). Anything else fails the run as `fonts: wrong`: Chinese text drawn by SimSun, DengXian, JhengHei or a Japanese or Korean font, a stored Chinese sentence in the English window drawn by anything but YaHei. `tests/gui-smoke.mjs` does the same in the real window for the language tab. `document.fonts.check` is not used: it answers true for a font that does not exist.
2. **Screenshots count only with the right fonts** (§7.4): a view matrix taken while the run says `fonts: wrong` for a language is not evidence for that language, for layout or for reading.

The five-language plan put a third thing first: a run-time probe (`fontState`, `fontprobe.ts`) that drew a probe text on a canvas, marked a language drawn by its `poor` fonts in the language list and showed a notice in Settings. It recognised one case, Japanese drawn by the MS Gothic bitmaps on a Windows without the Japanese supplemental fonts. The case was not met for Chinese: YaHei is on this machine and on Windows 10's desktop image (F16). A font of that image can still be missing (Yu Gothic is, here), and a Windows without YaHei draws Chinese with whatever `sans-serif` gives, with no notice (§11 item 10; corrected on review of the cut, CUT-16). The probe went with Japanese (§0.8), and so did **6.X3**, a bundled Japanese fallback font; the version before the cut specifies both, for a later language whose base font can be missing.

**Not built (2026-12-25).** Every language uses one stack: `--font` is `'Geist Variable', 'Microsoft YaHei UI', 'PingFang SC', system-ui, sans-serif`, and `--mono` ends in YaHei (styles.css:47-48). There are no aliases, no `[lang]` default, no `:lang()` rules, no line-breaking values and no quotes; the rows' font data (locales.ts:27) is read by nothing. Text in CSS: `content: '建议：'` (styles.css:1812) and the quote marks (1788-1789). `text-transform: uppercase` with letter spacing is on `.io-label` (167), `.hud-title` (224) and, new, `.rt-sec h3` (runtimes.css:90); `.cn-line.zh` is not renamed (1624); the comment on `--fs-micro` still speaks of capital Latin labels (21-23). The newer stylesheets (`controls.css`, `runtimes.css`, `evidence.css`, and the document-projects build's `doc.css`) use `var(--font)` and `var(--mono)`, so the rules above reach them. 6.U1b (the stacks, the capitals), 6.U4c (text out of CSS, the rename).

**Fonts stay Windows' own (2026-12-25).** The stacks above name only fonts that Windows has (§1.3); nothing is downloaded without the owner's yes, given with its name, source and size. With Japanese gone no font download is planned: Q1 of §11.2, which asked about two of them, was dropped with it (§0.8).

**Revised on review (§0.7).**
- **Weights per language (TL-13).** The stylesheets use 17 numeric weights from 400 to 700 in 204 declarations (600 ×49, 620 ×33, 560 ×23, 650 ×19, 580 ×12, 640 ×11, and 11 more values), set for the variable Geist. Microsoft YaHei UI has no face between Regular (400) and Bold (700); by the CSS rules of font matching every weight above 500 is then drawn Bold in Chinese, so chips (560), labels (600, 620) and titles (650) lose their order. Four tokens take their place: `--w-normal`, `--w-medium`, `--w-strong` and `--w-title`, under `:root` with Geist's values (400, 560, 620, 650) and under `:lang(zh)` 400, 400, 700, 700; a later language whose font has other faces sets its own four in its rule (the ja and ko values of the five-language plan went with the cut, §0.8). Every rule uses a token, and a CSS test forbids a numeric weight outside the token block. In zh-CN this changes the accepted look where a weight from 520 to 580 is drawn Bold today (chips, some labels); 6.U5 shows it beside today's `docs/ui` pictures, and the owner accepts it by eye on 6.V's contact sheets (§6.5's addition), not as a regression.
- **Every stylesheet (F14).** The rules above and the CSS checks of §9.2 cover every `src/**/*.css`: `styles.css`, `controls.css`, `evidence.css`, `runtimes.css` (which has `text-transform: uppercase` on `.rt-sec h3`, runtimes.css:91), `tip.css`, and the document-projects build's `doc.css`.
- **Quotes are row data (TL-18).** The `quotes` line of the `[lang]` default above becomes one rule, `:root { quotes: var(--quotes) }`, with `--quotes` set on `<html>` from the row's `quotes` (§2.1's addition) by boot and `setChoice`. A Latin-script third language with its own quotes needs no CSS.
- *Japanese line breaks and spacing (TL-21) and the poor-font notice in Windows' language (TL-17) went with the cut (§0.8).*

### 5.2 Rules for text in a layout

| # | Rule |
|---|---|
| R1 | **A translated label is never cut.** An element whose text comes from the catalog has no ellipsis, no line clamp and no fixed width or height. It wraps, or its container gives way, or it shows the key's `.short` form. |
| R2 | **Data may be cut, with the full text one hover away.** Names, paths, ids and previews go through `Clip` (`ui.tsx`: `<span className="clip" data-clip title={text}>{text}</span>`). The layout audit (§6.4) accepts a shortened element only inside `[data-clip]`. |
| R3 | **A label column is as wide as its longest label**: `grid-template-columns: max-content minmax(0, 1fr)`, or `fit-content(14em) minmax(0, 1fr)` where a long label must wrap. No pixel width on a label. |
| R4 | **A table's columns line up through `subgrid`**: the table owns `grid-template-columns` (`max-content` for label and number columns, `minmax(0, 1fr)` for the free one); each row is `display: grid; grid-template-columns: subgrid; grid-column: 1 / -1`. Headers may wrap to two lines. |
| R5 | **Buttons and chips size to their text** (`white-space: nowrap`, no width), and a row of them wraps (`flex-wrap: wrap`). |
| R6 | **A slot too small for a word shows a `.short` form** from the catalog, with the long form as `title` and `aria-label`. Short forms are never typed in code. |
| R7 | **A container query chooses between long and short forms.** Its breakpoint is whatever makes the layout audit clean in both languages and the pseudo-language at 1080×660, 1280×720 and 1440×900. |
| R8 | **A segmented control never wraps** (added on review, §0.7 TL-10). `.seg` is an inline-flex row of 26 px buttons with no rule for its text (styles.css:321-324), and R5's "a row of them wraps" would break it apart. Each segment has a `.short` form, or the control becomes a menu below a container width (R7). The layout gate reports a button, chip, tab or segment whose text takes two lines as `wrapped`. The segmented controls of the tree: the modes of every row of the rules table (`ev.rules.mode.*`: 退回 / 交给你 / 提示 / 关, "Send back / Escalate to you / Advise / Off"; EvidenceRules.tsx), `ev.rel.pin.*`, `ev.rel.scope.*`, `ev.level.*`, `ctl.thinking.<level>.tab`; in en such labels are two or three times as wide as in zh-CN ("Escalate to you" for 交给你). |

### 5.3 Length budget

A template's width is counted in units: a character that is East Asian Wide or Fullwidth counts 2, any other 1; placeholders, tags and selectors are removed first (for a plural, the longest branch counts). The budget goes by the key's suffix (§2.3):

| Suffix | Max units | If a translation is over |
|---|---|---|
| `.btn` | 28 | reword |
| `.chip` | 24 | reword, or add a `.short` |
| `.tab` | 20 | reword |
| `.th` | 26 | reword (it may wrap to two lines) |
| `.sb` | 34 | reword; its `.short` is at most 18 |
| `.short` (any other) | 8 | reword; a severity or zoom `.short` is at most 2 |
| `.label`, `.aria` | 40 | reword |
| `.title`, `.empty` | 60 | reword |
| `.ph` | 90 | reword |
| `.tip`, `.desc`, `.hint`, `.toast` | 240 | split into two messages |

`tests/i18n.test.mjs` checks every key of every catalog against this table; an exception is a row in `tests/i18n-allow.json` under `budget` with its reason. The budget is a floor of discipline, not the proof: the proof is the layout audit.

**State (2026-12-25):** not built. Measured against this table, of the 146 keys with a suffix, zh-CN has one over (`ev.rel.chip`, 30 > 24) and en three (`ev.rel.chip` 35 > 24, `task.workflow.model_block.label` 54 > 40, `providers.wire.price.label` 47 > 40); 6.U5 rewords them or gives them a `.short`. Keys without a suffix (the earlier steps', §2.3's addition) have no budget: the layout gate in both languages and the pseudo-language holds them. *Revised on review (§0.7 TL-10):* 625 of the 772 UI keys of the review have no suffix, so neither the budget nor the gallery knew which of them sit in a chip, a segment or a table header. 6.P writes `tests/i18n/elements.json` (key to element kind: `btn`, `chip`, `tab`, `seg`, `th`, `label`, `title`, …) by scanning the `t()` and `tx()` call sites inside `Chip`, `.seg`, `th` and `button`, and 6.0's rerun brings it up to date; the budget and the gallery's element kind then cover a key without a suffix by that kind, without renaming it. A segment's budget is that of `.tab`.

### 5.4 The tight spots, one by one (6.U5)

| Where (styles.css rule / code) | Today | Change |
|---|---|---|
| `.kbar`, `.fact`, `.cp-grid`, `.sp-rule > span:first-child`, `.ck-label`, and any other label column that still has a pixel width | label columns of 30, 64, 92, 64, 76 px | R3 (`.cp-row label` has lost its fixed width already, by rule 3 of `tests/ui-forms.test.mjs`) |
| `.dm-row` (duty matrix), `.ck-th` / `.ck-tr`, `.vd-row`, `.lg-row`, `.ft-row` | pixel columns per row (`repeat(4, 70px)`, `62px 54px`, …) | R4; the duty cell text (自动拒绝) may wrap |
| `.sev` | 20×20 box for 高 / 中 / 低 | `min-width: 20px; padding: 0 5px`; text `sev.<level>.short`; `title` and `aria-label` the long form |
| Stage map round cell (`MAP_ROUND_W = 22`, `<b>{round}</b><i>轮</i>`) | number plus one character | the number alone; `title` is `run.round` (`n`); the column keeps 22 px |
| `.score`, `.syou` | 44 px under 内核检查 / 你决定 | `min-width: 44px`, width by content |
| Plan zoom buttons 日 / 周 / 月 | one character each | `plan.zoom.<unit>.short`, long form as `title` |
| Stage map headings (`sc-long` / `sc-short`, `'净室'` / `'内核'` typed in `StageMap`; `@container smap` at 960, 760, 560 px; `MAP_COL_MAX`) | Chinese short labels in code, breakpoints measured for Chinese | long and short forms from `MapCol` (R6); headings may wrap to two lines; breakpoints and `MAP_COL_MAX` re-set by R7 |
| `.mode-hint`, `.run-now`, `.rr-state`, `.dc-fact`, `.mn-meta`, `.cn-line`, `.band-t span`, `.dk-title .dim`, `.dd-sub`, `.th-title h2` and every other ellipsis rule on catalog text | cut silently | R1: wrap (`min-width: 0`, at most two lines by layout, not by clamp); where the element shows data, R2 |
| `.badge`, `.btn`, `.rchip`, `.duty`, `.ochip`, `.capchip`, the composer's `capbar`, action bars | `nowrap`, rows that do not wrap | R5 |
| The status bar | one `nowrap` row | §5.5 |
| Sidebar 248 px, inspector 336 px, settings nav 168 px, plan side panel 380 px | fixed shell widths | kept; their content follows R1–R5; the settings nav becomes `minmax(168px, max-content)` |
| `Plan.tsx` `textW` (11.5 px per character above U+2E80, 6.6 px otherwise) | guesses width from character codes | `textW(s)` measures with one shared canvas context set to the bar's font (`getComputedStyle`), cached per string and font |
| Names cut at 28 UTF-16 units (`Home.tsx`) and 28 code points (`Pipeline.tsx`) | about four English words | `clip(s, 48)` in both |
| Role name 16, summary 80 (`Roles.tsx` `maxLength`, `roles.rs`) | sized for Chinese | 40 and 160, counted in code points on both sides (§8.2) |
| Toast, 6 s | sized for a short Chinese sentence | `Math.min(12000, 4000 + 60 × units)` ms, units as in §5.3 |
| *Added on review (§0.7 TL-10).* The segmented controls of the views built since: the rules table's modes (EvidenceRules.tsx), `ev.rel.pin.*`, `ev.rel.scope.*` (EvidenceRules.tsx:94), `ev.level.*`, `ctl.thinking.<level>.tab` (Controls.tsx:375) | `.seg`, 26 px high, text that may not fit | R8 |
| `.ev-headline`, `.ev-after`, `.ev-attn`, `.state-tag.ev-head`, `.ev-lgtext` (evidence.css:34, 39-40, 101, 316) | ellipsis on catalog text | R1, or R2 where the element shows data |
| The ledger's columns (`.ev-lg .lg-row`, evidence.css:307 and 310: `52px` under the ledger header of Run.tsx), the metrics rows (350: `72px`, `44px`), the rules table (407) | pixel and minimum widths sized for Chinese | R4 |
| The effort popover (`.ctl-pop.effort`, 440 px; controls.css:28) and its rail's stop names, the other popovers (420, 340 and 300 px) | fixed widths | `width: max-content` with a `max-width`; the stop names wrap or use `.short` (§8.3) |
| `.rt-caps` and `.rt-strip` (runtimes.css:142, 160: `minmax(178px, 1fr)`, `minmax(130px, 1fr)`) | tracks sized for Chinese | the text inside a track wraps (R1); the minimum is re-set by what makes the gate clean in both languages and the pseudo-language (R7) |

The selectors are the UI inventory's; where one has been renamed, the rule applies to whatever shows that text now. The agent now reworking the stage map sets its breakpoints for Chinese. Whatever is in the tree when 6.U5 starts is the base: the labels come from the catalog and the breakpoints are re-set by R7.

### 5.5 The status bar

Each attention item is a `.sb` key with a `.short` form (`status.approvals.sb`: `{n} 个操作等你审批` / short `{n} 审批`). The bar is a container: when it is narrower than its content, items marked `.opt` (gateway address, privacy state) are hidden first, then every item shows its short form (the long one stays as `title`). The spend total and the audit head are numbers and ids and never shorten. At 1280 px the bar fits in every language with three attention items showing; 6.U5 checks it with the pseudo-language.

**State of §5.2 to §5.5 (2026-12-25):** not built. There is no `Clip` and no `data-clip`; the stylesheets of `src` hold 77 `text-overflow: ellipsis` and 10 `line-clamp` rules; there are no `.short` keys. The selectors of §5.4 are those of 2026-12-22; the views built since (controls, agents, evidence, and the document-projects build's) follow R1 to R7 from 6.U5 on, with whatever 6.U5's pseudo-language run finds in them. The document-projects build adds a status-bar item for change records (its keys `status.*`); §5.5 applies to it.

---

## 6. Enforcement

### 6.1 The literal scan: `tests/i18n-scan.test.mjs`

A Node test that runs in `npm test`. It is the mechanism that stops the next contributor, human or AI, from hard-coding again, so it must not miss and must not cry wolf: it reads TypeScript with the TypeScript parser that is already a devDependency (`ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)`), not with a tokenizer of its own. `JsxText`, `StringLiteral`, `NoSubstitutionTemplateLiteral`, the head, middle and tail of a template, `JsxAttribute` and `RegularExpressionLiteral` are then exact node kinds: `{steps.length < 15 && <button …>`, `useState<View>(` and `/[\s,，、;；]+/` are read as what they are. A regular-expression literal is never text.

**Scope A, the UI**: `src/**/*.ts`, `src/**/*.tsx`, `src/**/*.css` (every stylesheet: `styles.css`, `controls.css`, `evidence.css`, `runtimes.css`, `tip.css`, and the document-projects build's `doc.css`; widened on review, §0.7 F14), `index.html`; not `src/i18n/**`, not `src/dev/**`.

| Rule | Fails on |
|---|---|
| S1 | In any string literal, template part, JSX text, JSX attribute value or CSS `content` string: a character of Han, Hiragana, Katakana or Hangul; CJK Symbols and Punctuation (U+3000–303F); Halfwidth and Fullwidth Forms (U+FF00–FFEF); `¿` `¡` and a Latin letter with a diacritic. |
| S2 | **Text by default.** JSX text, a string or template literal that is a JSX attribute's value, and one anywhere inside a JSX expression that is an element's child or an attribute's value (`{open ? 'Close' : 'Open'}`, `label={x ?? 'None'}`): any letter (`\p{L}`), unless the trimmed string is in the allowlist's `text`. An attribute, or a property of an object literal inside one (`{ id: 'models', label: … }`), is exempt only when its name is on the list `NON_TEXT` in the test, each entry with its reason: `className`, `id`, `key`, `ref`, `type`, `role`, `name`, `value`, `htmlFor`, `href`, `src`, `rel`, `target`, `lang`, `dir`, `style`, `inputMode`, `autoComplete`, `tabIndex`, every `data-*`, every `on*` handler, every `aria-*` except `aria-label`, `aria-description`, `aria-valuetext`, `aria-placeholder` and `aria-roledescription`, every attribute of an `<svg>` element or of an element inside one, and the project's own props that take an id (`tone`, `state`, `kind`, `size`, `icon`, `view`, `tab`, `mode`, `combo`). A prop that shows text and is not on the list is therefore covered without being named: `Fold label`, `Gone label`, `embed={{ chip: … }}`, `title`, `placeholder`, `hint`. |
| S3 | Any other string or template literal that starts with a capitalized word of `UI_WORDS`, or matches `^[A-Z][a-z]+( [a-z']+){2,}` (a sentence), unless it is in `literals`. `UI_WORDS` is a list in the test of about 120 words a UI is made of (Cancel, Save, Delete, Close, Open, Settings, Loading, Error, Failed, Retry, Apply, Discard, Approve, Deny, Allow, Stop, Start, Run, New, Edit, Add, Remove, Yes, No, Done, Pending, Running, Stopped, Search, Project, Task, Model, Role, Memory, Plan, Check, Review, Test, Network, Privacy, Language, …). |
| S4 | `dangerouslySetInnerHTML`, `innerHTML`, `insertAdjacentHTML`, `toLocaleString(`, `toLocaleDateString(`, `toLocaleTimeString(`, `toLocaleLowerCase(`, `toLocaleUpperCase(`, `toFixed(`, `new Intl.` or `Intl.` anywhere in scope A: a number or a date shown to a person goes through `src/i18n/fmt.ts`, and a search compares through `fold` (the two case functions added on review, §0.7 F6: runtimes.ts:553-554 searches with `toLocaleLowerCase`). `numfield.ts` is exempt for its one `toFixed` by name; a `toFixed` that builds a CSS value is exempt with the comment `// not text: <why>` on its line. |
| S5 | **Glue.** A template literal or a `+` expression that holds a call of `t(`, `tx(`, `msg(`, `host(`, `err(`, `alt(`, `keys(` or of a member of `fmt`, together with any other text or expression (`` `${t('a')} ${role.name}` ``, `t('x') + ': ' + value`); and `.join(` with a string argument on an array literal that holds such a call. A sentence is one message with parameters; several facts in a row go through the one helper `joinFacts(parts, t('sep.dot'))` in `ui.tsx`, the only place allowed to join rendered text. *Widened on review (§0.7 F15):* glue also goes through variables and `.map(f).join(sep)` (`aria-label={[text, ...tags].join(' · ')}`, Controls.tsx:1609; Facts.tsx:34; call.ts:223; runinfo.ts:402; `.filter(Boolean).join(' · ')`, Pipeline.tsx:677), and ` · ` holds no letter, so S1, S2 and S5 all passed it. S5 therefore also fails every `.join(<string literal>)` whose literal holds a letter or a punctuation mark (`\p{L}`, `\p{P}`: `·`, `、`, `，`, `；`, `：`, `,`, `/`), wherever the array comes from. White space, the empty string and the bar pass (lines, class names, the language-neutral `cmp` strings of §2.7), so `cx` and `className` joins need no exception; a join that builds data, not text, is a row of the allowlist's `literals` with its reason. Text is joined only through `joinFacts`, `fmt.list`, `fmt.and` and `fmt.or`. |
| S6 | JSX text that holds only punctuation (`:` `;` `,` `(` `)` `?` `!` `·` and their full-width forms) next to a JSX expression (`{t('label')}: {value}`). The mark belongs in the template. |

For CSS, only declarations whose property is exactly `content` are read, and only their quoted strings (`justify-content: center` and `content: open-quote` are not text): a string with a letter, or with a character of S1, fails. `index.html` may hold no text but the product name and the placeholder `lang="en"`.

**Scope B, the core and the host**: `crates/ade-core/src/**/*.rs`, `src-tauri/src/**/*.rs`, `agent-host/main.ts`. Rule S1 without the Latin part, in code and string literals.
- Rust comments are removed by a small lexer that knows line comments, nested block comments, string, raw-string and byte-string literals, and character literals as against lifetimes, so a `//` inside `"https://…"` is not a comment.
- **A test item is skipped, and only that item.** An attribute `#[cfg(test)]`, `#[cfg(all(test, …))]` or `#[cfg(any(test, …))]`, wherever it stands, exempts the one item that follows it: from the attribute to the matching brace of the item's block, or to its semicolon when it has none. Test modules feed Chinese user content to the code on purpose. The first draft skipped "everything from the first line that starts with `#[cfg(test)]`", which in `policy.rs` is line 86: the whole policy engine (F18).
- A self-test of the scan keeps that from coming back: the scanned text of `policy.rs` contains `fn decide_in`, `fn escalate` and `fn claude_code_flag`, the scanned text of `runs.rs` contains nothing of its two test modules, and while `policy.rs` has a baseline row its number is above zero.
- English in the core is not this scan's business (model text is English by design). A sentence smuggled to people as a message argument is caught by `every_call_matches_the_registry` (§3.1).

**The allowlist** `tests/i18n-allow.json`, every entry with its reason:

```json
{
  "text": { "Secure ADE": "product name", "A": "lane id", "B": "lane id" },
  "literals": {},
  "budget": {},
  "glossary": {}
}
```

Key names are not on it: they are catalog text (§2.3).

**The ratchet** `tests/i18n-baseline.json`: the number of S1–S6 findings per file (`{ "src/views/Run.tsx": 322, "crates/ade-core/src/worktree.rs": 92, … }`). The test fails when a file has more findings than its number, or when a file without a row has any.
- **It starts when there is a right place to put a string.** 6.0 writes the scan and runs it as an inventory: it prints the counts and does not fail. The rows for scope A are written at the end of 6.U1, when the catalog, `t` and the provider exist; the rows for scope B at the end of 6.C1, when `msg!` exists. From that moment nobody can add a literal in that scope, and a converted file cannot regress.
- **A number is never raised.** A string that must stay is a row in the allowlist with its reason. A milestone that finishes a file deletes its row. 6.U4 leaves no `src/` row, 6.C4 no row at all; 6.J deletes the baseline file and the code that reads it.

**State (2026-12-25):** not built. Four files are held instead by line regexes (CJK characters, JSX text with two or more letters, five attributes written as literals): Controls.tsx (controls.test.mjs:540-554), and Evidence.tsx, evidence.ts and EvidenceRules.tsx (evidence.test.mjs:121-136). They do not use the parser; every other file can gain literals unnoticed, and there is no glue rule (S5, S6) and no S4. The window inventory's parser scan becomes `tests/i18n/scan.mjs` in 6.P and this test in 6.0 (as an inventory); the ratchet starts for `src/` at the end of 6.U1a and for the core at the end of 6.C1; the four regex guards go in 6.J. Scope B reads `adapters/**/*.ts` where it says `agent-host/main.ts`. The 71 punctuation-only literals that join translated text (runinfo.ts:160-219, Run.tsx:638) are S5 findings. English in the core is still not this scan's business, but the 180 English sentences that reach a person (§0.6.2) are: they are caught by `every_call_matches_the_registry`'s no-sentence-argument rule (6.C0) or listed by `tests/i18n/scan-core.mjs`.

**Revised on review (§0.7 F11).** That rule sees only a literal or a `format!` string inside the `msg!` call. The diagnostics reach `detail` through variables: `runtime.entry_invalid` takes `detail = clip(detail, …)` (runtimes.rs:1139), where `detail` is one of check()'s 60 English `Err(format!(…))`, and the registry declares `detail: "str"` (messages.json:88-89); and `scan-core.mjs` only reports. So after 6.C2b nothing would stop a new English diagnostic. The fix is a type, in 6.C2b once the diagnostics are codes: the registry kind of every argument that holds foreign text becomes `foreign`, and `msg!` takes it only as a `Foreign` value (msg.rs), which is built only where foreign text enters the core (from an `io::Error`, a parse error of a file the user wrote, git's stderr, a runtime's or a provider's own words). A sentence the core writes cannot become one. The no-sentence-argument rule skips `#[cfg(test)]` items, as the scan of §6.1 does: its reader takes every file of `src`, test modules included (msg.rs:160-200), and lib.rs:6871, a test, passes `detail = "interrupt: not supported"` (the fake host's words).

### 6.2 Completeness and lints: `tests/i18n.test.mjs`

Over `LOCALES`, `PARAMS`, `SAMPLES` and the registry. Everything here runs in `npm test`.

**Shape.** Each catalog file is read as text and parsed: one object; every entry on its own line; every value a string; no key twice (the text is checked, since a parser keeps the last one); every key by the naming rule of §2.3; the same key set in every language; no `&lt;`, `&amp;`, `javascript:` or a `<` followed by a letter that is not a tag of that message.

**Parameters.** A template's placeholders are exactly the key's `PARAMS` (for `core.*` and `host.*`: exactly the registry's arguments; an optional one may be left out, and where it is used the template tests for it with `none`). A select's branch keys are declared values of the parameter, plus `other` when not every value has a branch; every language has the branch keys of zh-CN; an exact plural branch of zh-CN (`=0`) exists in every language. A select on a registry argument is a presence test and nothing else.

**Plurals.** The categories of a language are `new Intl.PluralRules(id).resolvedOptions().pluralCategories`, read at test time. `other` is required. `one` is required when the language has it. Any other category is allowed only when the language has it, and is optional (the formatter falls back to `other`): a `many` branch is an error in en and in zh-CN, and right in a later language whose rules list it.

**Tags and slots.** Every tag is built in or declared `slot`; every declared slot appears in every language's template (`formatToParts` is run for every key that has one); the same tags in every language.

**Rendering.** Every UI key of every language is rendered with its samples: each `number` with 0, 1, 2, 5, 21, 1.5 and 1,000,000; each select with every declared value; each optional parameter present and absent; every other parameter with the sample of its key, or of its name (`SAMPLES`). Every core and host code is rendered with the registry's samples, and each `msg` argument with every code its `nest` list names. Required: no exception; no `{` left in the output (the samples hold no brace, so a brace is a placeholder nobody filled); every string sample present in every branch it can reach.

**What reads wrong in one language** (lints, each driven by a small table per language in the test):
- *After a nested message.* In a template with a parameter of kind `msg` (a registry argument of kind `msg` or `msgs`), nothing follows that parameter but closing brackets and quotes, or a line break.
- *No final period on a core or host message* (`.`, `。`, `．`), in any language (§3.2).
- *Articles and agreement* (§7.2 rule 4). en: `a {` and `an {` (put the noun first). A later language's particles and agreement are rows of its own in the lint tables (the Korean particles and Spanish conjunctions of the five-language plan went with the cut, §0.8).
- *Punctuation.* zh-CN: an ASCII `,` `;` `:` `(` `)` `?` `!` next to a Han character; `...` instead of `…`. en: any character of U+3000–303F or U+FF00–FFEF; `...`. Both: two spaces in a row, a space at either end.
- *Budget* (§5.3) and *glossary* (§7.1), each with its section of the allowlist.

**Review pins** (D17). `tests/i18n-review/<locale>.json` holds, per key, two short hashes: of the text that was reviewed (`own`), and of the zh-CN and en templates it was reviewed against (`src`; for en the zh-CN template; for zh-CN its own). A key is **reviewed** when both still match. `tests/i18n-review.mjs --locale <id> --accept <keys | all>` writes them, and only a reviewer pass runs it (§7.3); it appends who and when to `docs/i18n/review-<locale>.md`.
- For the **security set**, a key that is not reviewed fails the test, in every language that has reached its review (zh-CN and en, from 6.J). The set is a list of patterns in the test, each of which must match at least one key: every `core.policy.*`, `core.run.apply*`, `core.run.patch_*`, `core.net.*`, `core.flag.*`, `core.provider.key.*`, `host.*`; and the UI keys of the approval cards and their buttons, of apply and its confirmations, of the composer's preview of what the agent can and cannot do, of the unattended and web-content warnings, of the privacy and key settings, of the gate sign-off, of the decision labels, the prompt templates (`home.tpl.*.prompt`, `plan.prompt.*`, `home.item_prompt`) and the suggested check names. An edit to a translated refusal, or to its source, is a red test until someone reads it again.
- For every other key, the keys that are not reviewed are printed as "needs review" and do not fail `npm test`. With `ADE_RELEASE=1` (the release baseline, as for `pending`) they do: a translation whose source changed under it, and a key that a contributor filled in on the spot, cannot ship unread.

**A third language.** A fixture catalog (the English one with a marker on every value) is added as a third row to a copy of `LOCALES`, and `readChoice`, `isLocale`, `matchLocale`, `detect`, `regionFor`, `makeFmt`, the catalog checks above, the lints (from the fixture's entry in `tests/i18n/lints.json`, §0.7 TL-18) and the menu model are run with that list: all accept it with no other change.
- *The fixture is named (revised on review of the cut, §0.8, CUT-01).* Its id is `fr-XC`, a made-up region of a real language (BCP 47 reserves the regions XA to XZ for private use), with `nameTag` `fr`, so that every `Intl` call gives the same answer on every machine: `one`, `many` and `other`, a decimal comma and the heading `déc. 2026` (Node 26.15). Its catalog has `many` branches in a few plurals, and its row the quotes « » ‹ ›, which no row of zh-CN and en exercises. The test asserts in particular: the plural check and TL-20's same-format rule (§7.2 rule 3) pass with those `many` branches; `matchLocale('fr-CA')` and `detect(['fr-FR'], [])` pick the fixture; `makeFmt(…).decimal` is `,`; the `--quotes` value boot and `setChoice` set is built from the row; `fmt.month` gives the capitalised `Déc. 2026` (§2.5).
- *No test that reads `Intl` uses a bare made-up subtag such as `qaa` or `xx`.* `Intl` falls back to the machine's default locale for it: on this machine `new Intl.PluralRules('qaa')` resolves to zh-CN with `other` alone, so an English fixture under such an id fails the plural check here and passes where the default is en-US; and `x-ade` throws. (`XC`, not the review's `XB`: CLDR names XB Pseudo-Bidi, as it names XA, en-XA's region, Pseudo-Accents, and `Intl.DisplayNames` prints the names.)

**The pseudo-language**: bracketed, longer by the rule of §6.3, placeholders and tags intact, not in `LOCALES`, referenced only from `react.tsx` under `import.meta.env.DEV`. `samples.ts` and `src/dev/**` are referenced by no shipped module.

**State (2026-12-25):** in the tree's tests (controls.test.mjs, evidence.test.mjs): the catalog shape, the same keys, parameters against `PARAMS`, plural categories read from `Intl`, every key rendered in both languages, English singulars, a no-break space between a Chinese number and its measure word (controls.test.mjs:965-974, evidence.test.mjs:98-104), and registry arguments (controls.test.mjs:976-995, runtimes.test.mjs:668-672). Not built: the review pins, the punctuation, particle, after-a-nested-message and final-period lints, the budget, the glossary, the third-language fixture. The no-break-space rule is the tree's and stays; the lints above are written to accept it.

**Revised on review (§0.7).** The lint tables are data, not code: `tests/i18n/lints.json`, keyed by language id (punctuation, particles, spacing, counters, prepositions), and a test fails when a row of `LOCALES` has no entry, so the third-language fixture passes the lints too (TL-18). The tables hold zh-CN, en and the fixture's entries; the Japanese, Korean and Spanish entries went with the cut (§0.8). New lints, in `tests/i18n.test.mjs`:
- *Counts* (TL-7). In every language whose plural categories are more than `other`, a parameter of kind `count` printed outside a plural fails, unless the key is on the label-value list (`Unfinished parts: {n}`, `{k} of {n}`). en today: "1 background wake-ups held", "1 high findings point nowhere", "Sent back 1 times before handing in", "All 1 of this rule are false alarms".
- *Numbers that are not amounts* (TL-8). No `%` next to a placeholder: a share is `{x, percent}` with a value from 0 to 1 (en.json:84, 309, 652, 844 type `{n}%`, and a language may set a space before the sign, which only `Intl` knows). An argument named `code`, `status`, `exit`, `port`, `pid`, `line` or `major` is printed with `{x, int}`.
- *No break inside a number and its word* (TL-8). zh-CN: a parameter of kind `count` or `number`, `#`, or a literal digit, followed by a CJK measure word, a unit or `token`, is joined to it by U+00A0, whatever the parameter's name (the tree's rule goes by a list of names, controls.test.mjs:1008-1011, and misses 每 100 次 and {per100k} 处; zh-CN.json:811, 812, 835, 858). (The Japanese and Korean spacing rules went with the cut, §0.8.)
- *Times* (TL-9). en: `at`, `on`, `by`, `until` or `since` directly before a parameter of kind `time`. A time stands after a colon or a separator (§7.2 rule 6).
- *Quotes and names* (TL-6). en: no ASCII `"` in a template (en.json:628, 633 and 750 use one today). en: a parameter of kind `name` stands in “…” after its noun ("the role “{role}”"), except a product name (`runtime`, `provider`, `model`), which stands bare.
- *Glossary* (TL-15, TL-16). A target word may not be the word of another row in the same language, unless the row names that row under `shares` for that language (`"shares": { "en": ["halt"] }`), which the glossary's review reads (added on review of the cut, §0.8, CUT-17: Q5 (5)'s default gives `agent_stop` and `halt` the one en word "stop", and en writes the requirements change and `change` both "change", §7.5). A UI name another text names (a page, a tab, a section, a button) has a row in the glossary's UI-names block, keyed by the key that shows it (`settings.tab.models.tab`, `providers.wire.title`), and a path or a quoted name inside a template must use those words.

### 6.3 The pseudo-language (development only)

- Id `en-XA`. `pseudoCatalog(en)` (`pseudo.ts`) derives it from the English catalog: letters of text parts get accents (`a` → `á`, `e` → `é`, `n` → `ñ`, …; digits and punctuation stay), the whole message is wrapped in `⟪` and `⟫`, and it is padded with `·` so that its text is 40 % longer (100 % when the English text is 10 characters or fewer). Placeholders, selectors and tags are untouched.
- It finds two things by eye and by the layout audit: text on screen that is not inside `⟪ ⟫` is a literal or data; text that is cut does not fit a language longer than en. With two languages it is the only check that the layout holds more than en, and so what keeps room for a later language.
- Inside `react.tsx` the language shown is typed `LocaleId | 'en-XA'`; `<html lang>` is `en-XA` and `Intl` treats it as English.
- It is added to the language tab and accepted by `?lang=` only when `import.meta.env.DEV` is true, by a dynamic `import('./pseudo.ts')` inside that condition in `react.tsx`. Its row in the tab is labelled with its id. It is not in `LOCALES`. A production bundle contains neither the module nor `⟪`.
- **Not built (2026-12-25).** 6.U1a.

**Revised on review (§0.7).**
- **Padding by length band (TL-12), undone by the cut (§0.8).** The review raised the padding for short labels, measured on Spanish ("Off" is "Desactivado", +267 %). With Spanish gone the first draft's rule above stands: the pseudo-language still runs longer than en everywhere, and a later language with longer short labels runs the gate in its own language when it is added (§1.3).
- **The staged languages in development (TL-12)** (`ja-XS`, `ko-XS`, `es-XS`, from the staged catalogs) went with the cut (§0.8).
- **One development language list (F9).** The scene galleries (`galleryLocale()`, controls-gallery.tsx:45-48 and its two siblings, and the document-projects build's docs gallery) and the mock (mock.ts:78) accept `?lang=` only when `isLocale` says so, and en-XA is not in `LOCALES`, so a gallery asked for en-XA shows another language and the gate audits it as if it were en-XA. 6.U1a adds one development-only `devLocale()` beside `isLocale`, which accepts the ids of `LOCALES` and `en-XA`, and every gallery and the mock use it; the gate checks that the language took effect (§6.4's addition).

### 6.4 The layout audit: `tests/ui-layout.mjs` (in the tree; extended in 6.U5)

The tree has a layout audit (F17): it starts its own dev server and its own browser, opens every view of its `VIEWS` table in the mock at several window sizes over the DevTools protocol, waits until the page stops changing, fails on a blank page, and reports `spill`, `overlap`, `cut`, `offscreen`, `hscroll`, `squeezed`, `small` and `truncated`, with a picture of each place and a self-test of the audit. The first draft specified a second, weaker one (`src/dev/overflow.ts`, read with `--dump-dom`, a script and a view list of its own); those three files are not built. 6.U5 extends the tool that is there:

- `--locales <ids>`: the run is repeated per language with `lang=<id>` added to every URL (the pseudo-language id is accepted). The report and the pictures are kept per language.
- With `--locales`, `truncated` is a finding, not information, unless the element is inside `[data-clip]` (R1, R2); and in the pseudo-language run any text inside `⟪ ⟫` under 12 px is `small` (the audit's own threshold stays 11 px for Latin text that is not catalog text).
- **The rendered-font check** (§5.1): in each language, `CSS.getPlatformFontsForNode` on the root of every gallery page and on every element with a `lang` attribute. The summary line says `fonts: ok` or `fonts: wrong (<families>)` per language, and `wrong` fails the run. (The `poor` result and the `--accept` option that let it pass went with Japanese, §0.8.)
- New rows in `VIEWS` (and a hook in the mock where a view has none): `firstrun` (the language strip), `settingslang` (the language tab), `toast`, `applyrefused`, `autodenied`, `approvals` (the inspector's cards), and one `gallery-<area>` per key area (§6.5).
- Run as `node tests/ui-layout.mjs --locales <ids> --sizes 1280x720,1080x660`; `--shots` saves the views for the reviewers; `--crawl` is used in 6.V, per language at 1080×660 and 1280×720 (§6.5's addition).

**Revised 2026-12-25.**
- **Three sizes.** By the owner's rule every view is checked at 1080×660, 1280×720 and 1440×900, as the tree's gate already does: read `--sizes 1080x660,1280x720,1440x900` wherever this spec names two sizes for the audit.
- **What is there.** The gate has about 226 views (the document-projects build adds about 39). Another language runs today through `--query lang=en` (ui-layout.mjs:14), which the mock stores as `ade.locale` (mock.ts:69), and `tests/ui-keys.mjs` takes `--langs zh-CN,en` (7, 25). `--locales` repeats a run per language on top of that, and `ui-keys` takes the same list.
- **Where it runs.** Browser-heavy runs go to the build server first, by the main workflow's rules, and the last run of a milestone is local, as steps 5 and 6 did it. The build server's fonts are not Windows': its runs prove layout and keyboard use, and the font check counts only locally. It draws Chinese, as its zh-CN gate runs since step 5 show. The font probe that the review added to 6.0 for ja and ko there (§0.7 F16) went with the cut (§0.8).

**Revised on review (§0.7).**
- **The checks speak every language (F1).** The gate's behaviour checks and `tests/ui-keys.mjs` find and assert controls by their display text: about 110 lines of ui-layout.mjs match a zh-CN-or-en alternation (`/^(检查通过|Checks passed)$/`, ui-layout.mjs:539; its comment at 1022 says the texts are matched in both languages), about 27 match Chinese only and pass in `en` today only because the view is still Chinese (`/继续/`, `/直接收尾/`, `/放弃/` at 675; 1375), and about 12 click or find by Chinese text (`h.click('.vflag .linkbtn', '在改动里看', …)`, 1393); ui-keys.mjs does the same (68, 483). None of them can pass in `en-XA`, and every U milestone that keys a view breaks that view's Chinese-only checks in the `en` run. 6.U1a adds `tests/lib/say.mjs`, `say(lang, key, params)`, built on `src/i18n/make.ts` and the catalog of the run's language (and the pseudo-language's in development); 6.U1c rewrites every text matcher of the two files to use it, or a `data-*` hook, and a self-test runs three behaviour checks under `en-XA`. From 6.U1c on, a milestone that adds a behaviour or keyboard check uses `say()`, and `tests/i18n-scan.test.mjs` fails a Han literal or an alternation of display text in `tests/ui-layout.mjs`, `tests/ui-keys.mjs` or `tests/lib/**`.
- **The language took effect (F9).** On every view, in every run with `--locales`, the gate asserts that `document.documentElement.lang` is the run's language; a view that ignores `lang=` is a finding, not a clean result in another language.
- **`wrapped` (TL-10).** A button, chip, tab or segment whose text takes two lines is a finding of kind `wrapped` (R8), with a self-test fixture.

### 6.5 Views, and the gallery

The views are the rows of `VIEWS` in `tests/ui-layout.mjs` (about 55 when this was revised), plus the rows 6.U5 adds. Every one is audited and photographed in every language; nothing is a hand-picked subset.

**The gallery** (`src/dev/gallery.tsx`, development only, mounted by `main.tsx` in place of `App` for `?gallery=<area>`). The views show the text their states reach, which leaves out most of the 378 core messages (the security sentences among them), every toast, every refusal that needs a failure to appear, and the prompt templates. A reviewer who reads "what is on the screenshot" would never read them, and neither would a font or layout check. The gallery shows all of it:
- one page per key area (`gallery-run`, `gallery-core.policy`, `gallery-host`, …); `?gallery=all` for the font check;
- every UI key of the area, rendered with its samples in the language of `?lang=`, each in an element of the kind its suffix names (a button for `.btn`, a chip, a tab, a table header, a tooltip body), so its width and font are the real ones; plural keys with 0, 1, 2 and 1,000,000; selects with every value;
- every core and host code with the registry's samples, and every wrapper with each message its `nest` list names (`policy.unattended` around `policy.ask.edit`, `policy.ask.shell_because` around `policy.auto.git_vectors`, `changes.git_refused` around `git.failed`): the nested combinations are where word order breaks;
- beside each entry, small and in the code font, its key. The gallery's own few labels are development text in `src/dev/`, outside the scan.

It is a view like the others for the layout audit, the source of the rendered-font check, and what whoever writes the en text and the reviewers read (§7.2, §7.3).

Sizes: 1080×660, 1280×720 and 1440×900 for the audit (revised 2026-12-25, the owner's rule) and for the pictures (below). Languages (corrected on review of the cut, §0.8, CUT-13): zh-CN and en for the views each U milestone touches (through `--query lang=en` until 6.U5 adds `--locales`); zh-CN, en and the pseudo-language for every view from 6.U5; pictures in 6.J and 6.V.

**Revised on review (§0.7 TL-11, F17).** The owner accepts UI work in three parts: the layout sweep, the crawl, and the owner's own eyes on panel states, at 1080×660, 1280×720 and 1440×900. So:
- **Pictures at all three sizes**, 1080×660 included, where wrapping, `.short` forms, the stage map's breakpoints and fixed popovers fail first.
- **The crawl** at 1080×660 and 1280×720 for zh-CN and for en (6.V). *Sized on review of the cut (§0.8, CUT-07):* steps 5 and 6 crawled at 1280×720 alone and found about 10 states a view (1,717 states for 158 views, 1,621 for 159; runtime-notes.md:165, 977), so this crawl is about 2,800 states per language and size, about 11,000 in all: about 3.5 hours on the build server, counted in 6.V. Not at 1440×900: the crawl follows each view's controls into states the sweep does not open, and what such a state breaks first is width (wrapping, `.short` forms, fixed popovers), which the two smaller sizes test; at 1440×900 every view is still swept and pictured. The third size would add about 5,500 states, about 1.7 hours.
- **Contact sheets for the owner's eyes:** for a named list of about 30 panel states, one picture per state and size with the panel's region in zh-CN and en side by side, `docs/ui/i18n/sheets/<state>-<size>.png`. The states: the effort and model popovers, the evidence line and sheet, the rules table, reliability, the agents page, the install sheet, the coverage strip, the approval cards, the status bar with three items, the first-run strip, the language tab, the stage map at its three breakpoints, the decision panel, the plan timeline, the toasts, and the document-projects build's card, change sheet and survey sheet. 6.V is done when the owner has read them.
- **What is kept in `docs/`.** A picture per view and language, as 6.V asked, is about 265 × 2 × 3 files, about 0.8 GB at the 0.5 MB a picture of `docs/ui` takes today (84 pictures, 42 MB; in five languages it was about 2 GB). `docs/ui/i18n/<locale>/<view>-<size>.png` keeps only the views `docs/ui` already pictures, in both languages and three sizes, and the sheets; the full matrix stays in the gate's `--out` folder for the reviewers, outside the project. 6.V's notes record the folder's size.

**As built (2026-12-25; the tree wins).** There are three development galleries of scenes, one per feature (`?gallery=controls|runtimes|evidence` with `&lang=`, main.tsx:12-47), and the document-projects build adds `?gallery=docs&area=…`. They stay. The gallery of this section is a fourth route, `?gallery=keys&area=<first segment>` (`src/dev/keys-gallery.tsx`, 6.U1a), with `area=core.<namespace>` and `area=host` for the codes, and `area=all` for the font check.

### 6.6 What runs where

| Check | In the baseline from |
|---|---|
| `tests/i18n-scan.test.mjs` as an inventory (never fails) | 6.0 |
| `tests/i18n-scan.test.mjs`, ratchet for `src/` | the end of 6.U1 |
| `tests/i18n-scan.test.mjs`, ratchet for the core and the host | the end of 6.C1 |
| `tests/i18n.test.mjs` (in 6.0 a stub that checks the registry's shape) | 6.U1 |
| Type check with the catalogs (`npm run build`) | 6.U1 |
| Rust tests of §9.1 | the C milestone that adds each |
| `node tests/ui-layout.mjs --locales zh-CN,en,en-XA` at three sizes (before it, each U milestone runs the gate in zh-CN and en for the views it touches, through `--query lang=en`) | 6.U5 |
| Review pins for zh-CN and en; `pending` empty; the registry lock; the scan at zero with no baseline file | 6.J |
| `node tests/ui-layout.mjs --locales zh-CN,en --crawl` at 1080×660 and 1280×720; the contact sheets | 6.V |
| `ADE_RELEASE=1 npm test` (nothing needs review) | 6.V |

**Revised 2026-12-25** for §10's re-cut: the scan as an inventory and `tests/i18n.test.mjs` as a stub from 6.0; `tests/i18n.test.mjs` whole from 6.U0 (registry and core messages) and 6.U1a (the rest); the ratchet for `src/` from the end of 6.U1a; the type check with the catalogs is in the tree already; the ratchet for the core from the end of 6.C1; `--locales zh-CN,en,en-XA` from 6.U5 (one row since the review of the cut, §0.8, CUT-13: the rows said `en-XA` from 6.U5 and zh-CN and en from 6.J, though every U milestone ends with the gate in zh-CN and en); the pins, the empty `pending` and the lock from 6.J; every row at three sizes, on the build server and then locally. *Added on review (§0.7):* the gates' checks read their texts by key and the scan rule over the gates from 6.U1c (F1); the text tables' test for every row of `LOCALES` from 6.U1a, with the core's tables keyed by tag from 6.C5 (F4). *Cut (§0.8):* the five-language row of 6.L, the staged development languages of 6.U5, and `tests/i18n/staged.mjs` with its run before 6.L are gone.

---

## 7. Translation process

### 7.1 The glossary: one term per concept

Fixed before any catalog is written or translated. 6.0 writes it to `docs/i18n/glossary.md` and, for the test, to `tests/i18n-glossary.json` (since the re-cut of 2026-12-25: 6.P, to `tests/i18n/glossary.json`, with §7.5's new rows). It is keyed by **concept**, not by a Chinese word: the first draft mapped each Chinese word to one translation, and the Chinese text uses one word for several things (F21), so that table demanded "round" where the meaning was a model turn and could not pass its own test.

**First, the source is put in order** (the zh-CN pass, done while the zh-CN catalog is written in 6.U1, 6.U3 and 6.U4, and recorded key by key in `docs/i18n/extraction.md`; since the re-cut of 2026-12-25 in 6.U0, 6.U1a, 6.U3 and 6.U4, with 6.P's drafts, and for the keys that exist already as `REWORDED` entries of their appendix tests). One word per concept in Chinese too:

| Concept | The one zh-CN word | What today's text also says for it, and stops saying |
|---|---|---|
| a stage of a pipeline | 步骤; 这一步 | `步`, `每步` |
| a rework round | 返工轮 (返工第 N 轮); the run view's 第 N 轮 keeps 轮 with a per-key note | `轮` alone for a rework round in new text (revised on review, §0.7 TL-1) |
| the agent's turn (from a user message or a push until the agent stops; step 6's unit) | 轮 (本轮, 这一轮, 第 N 轮) | — (added on review: 11 of the 14 keys with 轮 in the zh-CN catalog of the review mean this) |
| a model turn (the unit `max_turns` counts) | 回合 | `步`, `步数`, `轮`, `轮数` (for the limit: 走 {turns} 步, 已到 {turns} 轮上限) |
| one tool call of an agent | 操作 | `步` (`{n} 步`, `第 x/y 步`) |
| a step of an approach | 要点 | `步`, `步骤`, `这一步` |
| a stage's task | 步骤任务 | `阶段任务` |
| discard | 放弃 | `丢弃` |
| a stage hands in its result | 交, 交结果 | `提交` (which stays for a git commit only) |
| reject a proposal or an approach | 驳回 | `拒绝` (which stays for denying a tool call) |
| a run's own copy of the project | 工作区 | — |
| the files git has checked out in the user's repository | not named (检出的文件) | `工作区` |

The retired forms that a text search can find (`阶段任务`, `丢弃`, `步数`, `每步`) are a list in the test: the zh-CN catalog may not contain them. `步` for a model turn (走 {turns}⍽步) cannot be found by a search for a word; the keys that use it are reworded by the source pass and recorded in `docs/i18n/reword.json` (§0.7 TL-1). 回合 and 要点 are new words in the product's Chinese; they are the owner's to confirm (§11; the three concepts of 轮 and 回合 are Q6 of §11.2).

**Then one term per concept, in zh-CN and in en.** Whoever writes the en text does not improvise a second word for any of these; a reviewer may change a row, and then changes it everywhere. A term that is built from another row's term uses that term (`净室复检` is made of 净室 and 检查, so it is "clean-room check" beside "check", not "re-inspection"). The table had ja, ko and es columns until the cut (§0.8); a later language adds its column, read by a pass that did not write it.

| Concept | zh-CN | en | Note |
|---|---|---|---|
| `core` | 内核 | core | The security core. Never "kernel". |
| `core_check` | 内核检查 | check run by the core | en never "core check", which reads as "main check"; as a heading "Core-run checks". |
| `pipeline` | 流水线 | pipeline | |
| `stage` | 步骤; 这一步 | stage | Of a pipeline only. |
| `stage_task` | 步骤任务 | stage task | |
| `phase` | 阶段 | phase | Of a plan. Not the same word as a pipeline's stage. |
| `gate` | 闸门 | gate | "phase gate". |
| `sign_off` | 签字 | sign off | Not the word for approving a tool call. |
| `round` | 返工轮 | round | A rework round only. In new text 返工轮 or 返工第 N 轮; the run view's 第 {n} 轮 (`run.round_of`) keeps 轮 with a per-key note (revised on review, §0.7 TL-1). |
| `another_round` | 再改一轮 | another round | Built from `round`. |
| `turn` | 轮 (本轮, 这一轮) | turn | The agent's turn: from a user message or a push until the agent stops (step 6's unit; "a stop ends the turn"). Revised on review (§0.7 TL-1): this row said "a model turn", which is `model_turn` now, and the built catalogs use 轮 for this concept (本轮结束 / "The turn ended", 下一轮起生效 / "from the next turn"). |
| `model_turn` | 回合 | model turn | The unit `max_turns` counts: one model reply with the tool calls it makes. Never 步 or 轮, and never "step" in en, which is `approach_point`'s word. Added on review (§0.7 TL-1). |
| `action` | 操作 | action | One tool call of an agent. |
| `approach` | 方案 | approach | The plan stage's result. Not "plan": 计划 is the project plan. |
| `approach_point` | 要点 | step | A step of an approach. Never the word for `stage`. |
| `implementation` | 实现 | implementation | Stage names are nouns in every language: Approach, Implementation, Testing, Review. |
| `testing` | 测试 | testing; tests | |
| `review` | 审查 | review | |
| `plan` | 计划 | plan | The project plan. |
| `work_item` | 工作项 | work item | |
| `milestone` | 里程碑 | milestone | |
| `check` | 检查 | check | A fixed command the core runs. |
| `must_pass` | 必须通过 | must pass | |
| `guardrail` | 护栏 | guardrail | A check that must not get worse. |
| `must_not_regress` | 不能变差 | must not regress | |
| `regressed` | 退步 | regressed | Same root as `must_not_regress` in every language. |
| `baseline` | 基线 | baseline | |
| `clean_room` | 净室 | clean room | |
| `clean_room_check` | 净室复检 | clean-room check | Built from `clean_room` and `check`. |
| `handoff` | 交接 | handoff | |
| `handoff_record` | 交接记录 | handoff record | |
| `handoff_packet` | 交接包 | handoff packet | |
| `approval` | 审批 | approval | |
| `approve` | 批准 | approve | |
| `allow` | 允许 | allow | A tool call. |
| `deny` | 拒绝 | deny | A tool call. |
| `reject` | 驳回 | reject | A proposal or an approach. |
| `auto_deny` | 自动拒绝 | denied automatically | |
| `unattended` | 无人值守 | unattended | |
| `attended` | 有人值守 | attended | |
| `web_content` | 含网页内容 | contains web content | The UI's word for taint. |
| `prompt_injection` | 提示词注入 | prompt injection | |
| `unauthorized_change` | 越权改动 | unauthorized change | As strong as the source: not "out of scope". |
| `revert` | 撤回 | revert | By the core. |
| `apply` | 应用 | apply | To the project. |
| `keep_branch` | 保留为分支 | keep as a branch | |
| `discard` | 放弃 | discard | |
| `best_of_two` | 二选一 | best of two | |
| `lane` | 线路 | lane | |
| `memory` | 记忆 | memory | |
| `proposal` | 提议 | proposal | |
| `accept` | 采纳 | accept | A plan or memory proposal. |
| `adopt` | 采用 | adopt | One lane's result in a best of two. |
| `confirm` | 确认 | confirm | |
| `pending` | 待确认 | pending | |
| `role` | 角色 | role | |
| `role.implementer` … | 实现者 / 规划师 / 测试员 / 审查员 / 研究员 | Implementer / Planner / Tester / Reviewer / Researcher | |
| `project` | 项目 | project | |
| `task` | 任务 | task | |
| `run` | 运行 | run | One pipeline run. |
| `change` | 改动 | change | |
| `result` | 结果 | result | |
| `submit` | 交; 交结果 | submit | A stage hands in its result. |
| `commit` | 提交 | commit | git only. |
| `repository` | 仓库 | repository | |
| `worktree` | 工作树 | worktree | git's linked worktree. |
| `workspace` | 工作区 | workspace | A run's own copy. |
| `working_folder` | 工作目录 | working folder | The folder a task works in. |
| `branch` | 分支 | branch | |
| `patch` | 补丁 | patch | |
| `link` | 链接 | link | A symbolic link or junction in the file system, never a hyperlink. |
| `budget` | 预算 | budget | |
| `spend` | 花费 | spend | |
| `model_service` | 模型服务 | model service | |
| `third_party` | 第三方 | third-party | |
| `gateway` | 网关 | gateway | |
| `allowlist` | 白名单 | allowlist | |
| `policy` | 策略 | policy | |
| `protected_path` | 受保护路径 | protected path | |
| `protection` | 防护 | protection | The title bar's layers. |
| `audit_chain` | 审计链 | audit chain | |
| `capture_protection` | 防截屏 | screen-capture protection | |
| `sandbox` | 沙箱 | sandbox | |
| `task_token` | 令牌 | token | A task's credential. |
| `usage_token` | token | tokens | Units of model usage (step 5). |
| `agent` | agent | agent | |
| `prompt` | 提示词 | prompt | |
| `hook` | 钩子 | hook | |
| `command` | 命令 | command | |
| `tool` | 工具 | tool | |
| `web_page` | 网页 | web page | |
| `api_key` | API key | API key | |
| `effort` | 强度 | effort | Step 5. |

**Never translated, in any language**: the product names `Secure ADE`, `Claude Code`, `ultracode`; names of providers and models; `git`, `MCP`, `CI`, `API`, `sha256`; tool ids (`Read`, `Bash`, `mcp__ade__run_check`); file names, paths, commands, code, ids, hashes. Common nouns are not on this list: `agent`, `prompt`, `hook` and `worktree` have rows above (the first draft listed them here, against its own rows for other languages).

**Rows for what is frequent.** First in 6.P, over the catalogs of the day, and again in 6.J, `node tests/i18n/terms.mjs` (written in 6.P step 1; corrected on review of the cut, CUT-14) prints the most frequent sequences of two to four Han characters in the zh-CN catalog that no row covers. The table above already has the ones a count of today's text found without a row (运行 117, 改动 89, 确认 46, 结果 38, 仓库 31, 工作树 27, 采用 26, 提交 23, 提议 23, 预算 18, 链接 13, 补丁 11, 工作目录, 防护). Each further one becomes a row or is noted in `docs/i18n/glossary.md` as an ordinary word.

**The glossary is reviewed like a catalog.** The zh-CN and en columns in 6.P (6.0 before the re-cut of 2026-12-25), by a pass that did not write them; findings and changes are recorded per language in `docs/i18n/glossary.md`. A later language's column is read the same way before its text is written. The rows above are a first version: several of the first draft's were misleading in the target language, which is what a row-by-row reading by a second pass found.

**The glossary test** (`tests/i18n.test.mjs`). For every key: the concepts of its zh-CN template are found by matching the zh-CN terms, longest first, each character once. The en template of that key (and a later language's) must contain one of its forms of each concept found (a row may carry several forms or a regular expression per language for inflection: `stages?`, `rounds?`, `denied|deny|denies`). Where a Chinese term stands in a key in another sense, the glossary file says so for that key (`"keys": { "<key>": { "drop": ["confirm"], "add": ["pending"] } }`). Other exceptions are rows of `tests/i18n-allow.json` under `glossary`, each with its reason.

### 7.2 Writing the en text (the translator's rules)

**Who writes it** (since the cut, §0.8). The window milestone that adds a key writes its zh-CN and its en text together (§10's rules), and a core milestone that adds a code proposes both in `pending.added`; en is a translation of the zh-CN meaning, never a second source, and it is read again by a pass that did not write it (§7.3). There is no separate translator pass and no other language: the five-language plan had one per language, from the staged catalogs of §7.5, and this section's rules were theirs. They bind whoever writes en, and a later language's translator.

Input: the zh-CN text (the source), the en text beside it where one exists, the glossary, the budget of §5.3, the gallery in zh-CN and en (§6.5, from 6.U1a), and `docs/i18n/context.md`. The context file is generated (`node tests/i18n-context.mjs`; since the re-cut of 2026-12-25 `node tests/i18n/context.mjs`, from 6.P) from the catalogs, `PARAMS`, `SAMPLES` and the registry, and says for every key: what kind of element shows it (the suffix); each parameter with its kind, a sample value and what it holds ("a nested message", "foreign text from git or Windows", "a path", "a count that can be 0", "a count that can reach a million"); which messages can be nested in it and in which it is nested; its concepts. Without it a writer or a reviewer guesses word order from a bare `{why}`. Output: the en text of each key.

*Revised on review (§0.7 TL-14, TL-5).* 6.P runs no browser, the key gallery comes in 6.U1a and `samples.ts` does not exist yet, so text written before 6.U1a would see registry samples for core codes only, and a UI key such as `agents.isolation.none` would show a bare `{parts}`. So 6.P writes `tests/i18n/samples.json` (a sample per UI parameter by name, and per key where the name is not enough, taken from the mock and the scene galleries), which 6.U1a turns into `samples.ts`, and the context file prints, for every key, the whole message rendered in zh-CN and en with those samples (each plural with 1 and 5), the element kind of `tests/i18n/elements.json`, and the frames of §2.2's `FRAMES` on both sides (a fragment shows the sentences it goes into; a frame shows the fragments that fill it). The reviewer passes of 6.J read it beside the gallery.

Rules for every language:
1. Translate the meaning of the whole message in its place (the key's area and suffix say where it is), not word by word. A security sentence says exactly as much as the source: not weaker, not stronger.
2. Keep every placeholder, tag and selector name exactly; they may move within the sentence. Do not add or remove one. A select keeps the source's branch keys.
3. A plural keeps `other`, has `one` where the language has it (en), and keeps the source's exact branches (`=0`). A language with more categories uses each as CLDR lists it, and every branch uses the same number format as `other`: where `other` prints `{n, compact}`, no branch prints `#`, which is always `fmt.num` (format.ts:199; §0.7 TL-20, which found it in Spanish's `many`); the catalog test compares the formats of the branches.
4. **No article, gender or particle depends on a value.** In en the noun stands before the placeholder: "the role “{role}”"; in zh-CN the noun, then the quoted name: 角色「{role}」. This holds for paths, ids and check names as for names. Several names are a `{x, and}` list, never a conjunction typed in the template (`Intl` knows each language's conjunction and where it changes form). *Added on review (§0.7 TL-5):* **a catalog label is inserted only as a value**, after a colon, after a separator or in a cell, never as a noun or a verb of the sentence around it: "{kind}: not run at a stop by default", "Not loaded here: {parts, list}", "{metric}: {value} (above {threshold})". Built keys do the opposite today: `ev.project.kind_off` 「{kind}检查默认不在 agent 停下时运行」 / "{kind} checks do not run at a stop by default" with an `ev.check.kind.*` name gives 代码检查检查 and "Tests checks" (zh-CN.json and en.json:797); `agents.isolation.none` "Here it loads none of your {parts}" with a list joined in code from lower-case fragments, which reads wrongly once a fragment is a name and gives the list no word for "or" (255-256, 326-335); `core.task.ctl.busy` and `.not_offered` take a fragment `ctl.op.*` ("changing the effort") into two different frames (536, 633, 51-56); `ev.level.why.measured` "{metric} at {value}, above {threshold}" with an `ev.metric.*` label (804). A key that is still written to be inserted declares its frames (`FRAMES`, §2.2's addition), and whoever writes or reviews it sees them.
5. **A message that carries another message ends with it.** The nested message (`{reason}`, `{why}`, `{cause}`, `{first}`, `{second}`, a `msg` parameter of a UI key) stands last, after a colon or on its own line, and nothing follows it but a closing bracket. Every core and host message is a whole sentence or phrase in sentence case without a final period, because it is shown alone as well (§3.2). The first draft had these as lower-case clauses with words after them, which read "edit file src/a.ts" on an approval card and could not be continued after a git error.
6. Nothing listed as never translated is translated. `{detail}` is foreign text (Windows, git, a provider): it goes last, after a colon. A relative time (`{when}`) stands after a colon as a value, or the message has its own branch for "just now": "confirmed at just now" is not English. *Widened on review (§0.7 TL-9):* this holds for every time and date, a clock time and a date as much as a relative time, because the preposition depends on the value's shape (en "at 14:00", "on Fri at 14:00"): "{name}: {used, percent} used · resets: {resets, ahead}", not "resets {resets}" (`task.meter.window`, `core.task.notice.quota`, `ev.sheet.when`; en.json:309, 611, 701). Such a parameter is of kind `time` (§2.2's addition), and the lint of §6.2 catches a preposition before it.
7. Stay inside the budget; when a faithful translation cannot, reword, or give the key a `.short` form, and say so in the pass's notes.

Per language:

| | zh-CN | en |
|---|---|---|
| Register | as today: plain, direct, 你 | plain, direct, "you"; sentence case for buttons and headings |
| Punctuation | full-width ，。：；（）？！; `…` | ASCII; `…` as one character |
| Names in a sentence | 「…」 | “…” |
| Names, as a rule (added on review, §0.7 TL-6) | the noun, then 「{name}」 | the noun, then “{name}” ("the role “{role}”"); a product name (`runtime`, `provider`, `model`) bare; never ASCII `"` |
| Space between a number and its word (in a template, and in what `fmt` prints, §2.5) | yes, a no-break space U+00A0 (`3⍽个文件`, `5⍽分钟前`; §0.7 TL-8) | yes |
| Space between Latin words and the script | yes, as today | — |
| Lists (`sep.list`) | `、` | `, ` |
| Fact separator (`sep.dot`) | ` · ` | ` · ` |
| Several messages | one per line | one per line |
| Decimal mark, date order | by `Intl` | by `Intl` and the region |

The table had ja, ko and es columns until the cut (§0.8); a later language adds its column. There is no clause separator any more: a list of messages is a list of lines (§2.4), which needs no mark at all.

### 7.3 The reviewer pass (separate from the writer, one per language)

A different agent or person from whoever wrote the text: for zh-CN and for en, in 6.J. Input: the catalog, the glossary, the context file, and pictures of **every gallery page and every view** in that language at the three sizes (1080×660, 1280×720, 1440×900; corrected on review, §0.7 TL-11), taken by a run whose font check passed (§5.1). The gallery is what makes "in context" cover the whole catalog: every key and every core message stands there in an element of its kind, with real sample values, alone and nested. For every picture it reads the text where it stands and checks:
- the meaning against zh-CN and en, key by key, for every key (the key is printed beside each entry of the gallery);
- security sentences word by word: approvals, denials, apply and its confirmations, unattended and web-content warnings, what a key or a token is, what leaves the machine, the prompt templates that become the user's first message;
- one term per concept (the glossary), one register, natural word order, no leftover source-language words except the never-translated list;
- nothing cut, overlapping or wrapped mid-word; nothing in forced capitals; numbers, dates and money in the language's form; the right font (the run says so, the eye confirms);
- placeholders reading naturally with a long and a short value, and nested messages reading naturally in each wrapper.

It writes `docs/i18n/review-<locale>.md`: a table of findings (key, what is wrong, the fix, severity) and applies the fixes to the catalog. **High**: wrong or changed meaning, a security sentence weaker or stronger than the source, unreadable text. **Low**: style. Layout findings it cannot fix in the catalog go to 6.V. When a key is right it **accepts** it (`tests/i18n-review.mjs`, §6.2), which pins the text it read and the source it read it against. Nobody else runs that tool, and no pass accepts text it wrote. A later change to an accepted key, or to its source, makes it "needs review" again and brings it back to a reviewer pass.

zh-CN and en get the same pass in 6.J (the source needs a second reader as much as a translation does: its security sentences are pinned too).

**The blind back-translation of the security set (added on review, §0.7 TL-19) went with the cut (§0.8).** It was for ja, ko and es, which nobody on the project reads. zh-CN and en are read by their reviewer passes, each key against the other language, and the owner reads both.

### 7.4 Acceptance for a language

1. The type check and `tests/i18n.test.mjs` pass (keys, parameters, selects, plurals, tags, lints, budget, glossary).
2. `node tests/ui-layout.mjs --locales <id> --sizes 1080x660,1280x720,1440x900` is clean for every view (on the build server, then the last run locally, §6.4's addition): no layout finding, and `fonts: ok` in the local run. **Pictures and audit results taken while the fonts are `wrong` for the language do not count**, for layout or for reading (§5.1). (The Japanese font condition of the five-language plan went with the cut, §0.8.)
3. The review file exists, was written by a pass that did not write the catalog, and has no open high finding; and every key of the language is reviewed: `ADE_RELEASE=1 npm test` prints no "needs review" for it.
4. Every exception in `tests/i18n-allow.json` for that language has a reason a reader can check.

### 7.5 Terms added since 2026-12-23, and the source pass

**New concepts.** Step 5, the runtime layer, step 6 and the document-projects build brought words the glossary of §7.1 does not have. 6.P adds a row for each concept: zh-CN and en as the catalogs (or the document-projects appendices) have them today, each column read by a pass that did not write it. §7.1's rules hold (one term per concept; a term built from other rows' terms uses them; the never-translated list). The concepts, with today's zh-CN and en:

| Area | Concepts (zh-CN / en, as built) |
|---|---|
| Task controls (step 5) | the effort levels 低 / 中 / 高 / 超高 / 极限 (Low / Medium / High / Extra high / Max) beside `effort`; thinking 思考; thinking off 关闭思考; fast mode 快速模式; context and its usage 上下文用量; compaction 压缩; background task 后台任务; subagent 子 agent; workflow 工作流; interrupt 打断; a message sent during a turn 插话; the agent's question 提问; spend limit 花费上限; plan usage 套餐用量 (a subscription's plan, not the project plan 计划); skill 技能; web tools 网页工具 |
| Runtime layer | the agent program (the page `Agent` / Agents; runtime names are product names and never translated); sign-in 登录; install 安装; update 更新; the agents page's checks 检查 (Checks); what it can do (capabilities); approval coverage (每次调用都先问 / Asks before every call); what loads here (isolation) and its parts (sign-in, settings, hooks, MCP servers, extensions, skills, custom commands, rules, notify programs); the end-of-turn check 收尾检查; provided by the app 由本应用补上; the action classes 读取, 写入, 编辑, 命令, 搜索, 列目录, 抓取网页, 搜索网页, 子任务, 提问, 计划, 工作流, 技能, 工具, 内部, 其他 (Read, Write, Edit, Command, Search, List folder, Fetch web page, Search the web, Subtask, Question, Plan, Workflow, Skill, Tool, Internal, Other) and their verbs |
| Evidence (step 6) | evidence 证据; the evidence bar 证据门槛; a record (有记录支持 / Backed by a record); a claim (说… / Says …); checks passed / failing / not verified 检查通过 / 检查失败 / 未验证; false alarm 误报; send back 退回; stop sending back 不再退回; strictness 标准 / 严格 (Standard / Strict); reliability 可靠性; a rule 规则 and its actions 退回 / 交给你 / 提示 / 关 (Send back / Escalate to you / Advise / Off); blocked report 卡住报告; unfinished parts 没做完的地方; placeholder 占位; scaffold mode 骨架模式; the kinds of finding (占位或未实现, 吞掉的错误, 变弱的测试, …) |
| Document projects | document 文档; document project 文档项目; identifier 编号 (ID); revision and revision history 修订, 修订记录; comment 批注; recalculation 重算; older version 旧版本; reference folder 参考文件夹; output 产出 and 交付物 (see below); finding 问题 (`{n} 处问题`); trace coverage 追溯覆盖; requirements change 变更 (Change {number}) with its dispositions 已更新 / 判定不受影响 / 不适用 / 推迟处理 / 待处理; the survey 梳理项目 (Learn this project); cover field 封面字段; document property 文档属性; gate checks 闸门检查 |

**One word, two concepts, in today's Chinese** (§7.1's source pass settles them before 6.U3; Q5 of §11.2 has the defaults):
- 检查 is a project's check (`check`) and the agents page's checks of an agent program (`doctor.*`).
- 计划 is the project plan (`plan`) and an agent's own to-do plan (`action.plan`, `caps.plan`).
- 交付物 and 产出 both name an item's outputs (in the document-projects appendices 交付物 stands in 7 rows and 产出 in 18, 2 of them holding both).
- 子任务 (`action.spawn_agent`) and 子 agent (`task.agent.sub`, `caps.sub_agents`) name the same thing; en has "Subtask", "Subagent" and "Sub-agents".
- 变更 (a requirements change) and 改动 (a change to a file) are two concepts that en writes "change" for both; the glossary keeps two rows.

A rewording these answers bring to a key that another step's appendix test pins goes into that test's `REWORDED` with its reason (§0.6.1).

**Concepts with two words in the built text (added on review, §0.7 TL-1, TL-2).** The table above gives each concept one word, as built; the built text has more, with two words in zh-CN, in en or in both. Each gets a glossary row with the one word chosen; Q5 and Q6 of §11.2 hold the defaults, and 6.P's source pass rewords the keys into `docs/i18n/reword.json` (below). Counts are of the catalogs at the review (893 keys).

| Concept | Words in the built text (zh-CN / en) | The one word (zh-CN / en) | Note |
|---|---|---|---|
| `turn`, `model_turn`, `round` | 轮 for the agent's turn in 11 keys (本轮结束 / "The turn ended", 下一轮起生效 / "from the next turn", 第 {turn} 轮 / "turn {turn}"), for `max_turns` in 2 (轮数上限; 已到 {turns} 轮上限 / "The limit of {turns} turns"), for a rework round in 1 (返工轮数); 步 / "steps" for `max_turns` in 2 (`home.preview.spend_usd` and `.spend_tokens`, "in at most {turns} steps", pinned by controls.test.mjs:982); 回合 in none | 轮 / turn; 回合 / model turn; 返工轮 / round | §7.1's rows; Q6. en "step" is `approach_point`'s word |
| `agent_stop`, `halt` | 停下 (22 keys) and 停止 (12), both "stop" in en | 停下 / stop for the agent ending its turn; 停止 / stop for halting a task or a process | two rows, so that a later language can use two words where en has one; each names the other under `shares` for en, which the word-per-row lint accepts (§6.2; review of the cut, CUT-17) |
| `call` | 调用 (21 keys, "call") and 操作 (6: the `action` row's word, en "action", and "call" at `ev.blocked.kind.denied`) for one tool call | 调用 / call | `action` stays only for the 16 action classes |
| `effort_cap` | 最高强度 / "Maximum effort", 强度上限 / "Effort cap", 上限 / "limit" | 强度上限 / effort cap | |
| `gap` | 没做完的地方 (19 keys) / 处 / 占位, en "unfinished parts" / "lines" / "unfinished" | 没做完的地方 / unfinished part | apart from `declared_item` (自报…项 / open item) and from `finding` |
| `stop_checks` | 收尾检查 / "End-of-turn check" (`caps.settle`) and 停下时的检查 / "the checks at the stop" | 停下时的检查 / checks at a stop | `caps.settle` is reworded to match |
| `worktree` | 工作区 in `core.policy.workflow_isolation` and `core.policy.worktree_off`, whose en says "worktree(s)" | 工作树 / worktree | §7.1's row; 工作区 stays a run's own copy |
| `change_record`, `disposition`, `anchor` (document projects) | 变更记录 as "Change log" (the tab), "change records" and "the record"; 处理结论 as "Decisions", which collides with the `decision.*` labels of tool calls; 位置 / "Place" (document-projects-spec.md:2788, 2810, 2811, 2836, 2850, 2866) | 变更记录 / change record (the tab "Change records"); 处理结论 / disposition (or outcome, never decision); 位置 / location | |
| `lineage`, `current`, `superseded` (document projects) | no row; the appendices name only 旧版本 / "older version" (2517) | rows with the words the document-projects build's texts use when they land | |
| the kinds `lint` and `types` | 代码检查 / "Lint" and 类型检查 / "Types" hold 检查 (`check`); 安装步骤 holds 步骤 (`stage`) | rows for the two kinds; a per-key drop for 安装步骤 | so that the glossary test raises no false failure |

**Notes for the glossary pass (added on review, §0.7 TL-15, TL-16).**
- *A word another row uses is taken.* A target word may not be one that another row already uses in the same language, and the glossary test checks it per language, unless the row names the other under `shares` for that language (§6.2's addition; review of the cut, CUT-17). Two pairs need it now: `agent_stop` and `halt` share "stop" in en, and the requirements change and `change` share "change", each pair two concepts that zh-CN keeps apart. In en, for one: "check" is the `check` row's word, so the agents page's checks of an agent program are "Diagnostics" (Q5 (1)). (The collisions this note listed for es, ko and ja went with the cut, §0.8, and so did the note on one Spanish for Spain and Latin America.)
- *The owner's field.* The document-projects concepts (a requirements change, impact, trace coverage, a change record, a disposition, a work product) are terms of the owner's standards work (TARA workbooks and SOR updates, document-projects-spec.md:42, 332); their zh-CN and en rows are the owner's to confirm with Q5 (11). (The Japanese and Korean editions of the standards that the ja and ko columns were to follow went with the cut.)
- *UI names.* Every page, tab, section and button that another text names gets a row in a "UI names" block, keyed by the key that shows it (`settings.tab.models.tab`, `providers.wire.title`, …), with one term per language. Five templates type the path `设置 → 模型服务 → 能力与价格` / "Settings → Model services → Capabilities and prices" (zh-CN.json and en.json:13, 14, 35, 49, 58) and `core.provider.wire_invalid` quotes 「能力与价格」, while the tab's own label is still a literal (Overlays.tsx:66). The glossary test requires the block's words inside such paths and quoted names, and 6.U1b keys the settings tab labels (§4.3's addition) before the paths are applied.

**The source pass (revised by the cut, §0.8).** The five-language plan staged the ja, ko and es texts of every key in `docs/i18n/staged/`, with a hash of the source each was translated from, a translator pass and a text review per batch, `tests/i18n/staged.mjs` to hold them and an overlay of `reword.json`, and moved each language into the build in 6.L; none of that is built. What stays is the order the review gave the source (§0.7 TL-3, F13): the pass that settles one word per concept in zh-CN and en comes before anything is built on today's wording.
- **What it does.** Over today's keys and the document-projects appendices' entries, in zh-CN and en, with a text review of en: every key that the glossary rows, Q5, Q6 and the en review reword (TL-1, TL-2, TL-5, TL-6: about 80 to 120 keys, with the `{when}` keys of §2.10 and Q5's words) goes into `docs/i18n/reword.json` (key; the zh-CN and en texts it was made from; new zh-CN, new en, concept, reason), reviewed by a pass that did not write it (`docs/i18n/review-source.md`), with Q5 and Q6 of §11.2 answered or at their defaults.
- **When.** Nothing reads `reword.json` before 6.U1c applies it to both catalogs in one commit, each key that another step's appendix test pins through that test's `REWORDED` with its reason. So since the cut the pass runs beside 6.0 to 6.U1b, off the critical path, and its review is done before 6.U1c starts (§1.1); before the cut it stood first in 6.P, so that the staged translations would start from settled words. *Revised on review of the cut (§0.8, CUT-08):* while the pass runs, 6.U0 (the merged registry's core keys), 6.U1a (`common.*`, `key.*`, the `int`, percent and time formats) and 6.U1b (the settings tab labels) change catalog texts too. So 6.U1c applies an entry only where both catalogs still hold the texts it was made from; any other goes back to the pass, which writes it again from the catalogs' text, and to its reviewer, before 6.U1c ends. An entry whose new text needs another kind of value (a share from 0 to 1 for `{x, percent}`, a time for `{x, ahead}`) is applied together with the change of what fills it, never by 6.U1c alone: by 6.U2 at the window's call sites (`task.note.budget_near`, `task.meter.window`, `ev.rules.precision` today), and for a core code by the window milestone after the C milestone that changes its argument through `pending.changed` (§3.2; `core.task.notice.quota`'s `resets` in 6.C2a, and `core.evidence.notice.rule_demoted`'s `pct` where 6.0 names its emitter).
- A window milestone that later rewords a key copies the wording from `reword.json`, never a new one. The zh-CN and en reviews of 6.J may run per area as each U milestone lands, which shortens 6.J.

**How a later language would enter.** `tests/i18n/staged.mjs`, which held the staged catalogs to the checks of §6.2 outside `npm test`, and 6.L's move of each staged catalog into `src/i18n/locales/` went with the cut (§0.8). A later language enters as §1.3 says: its catalog file and its `LOCALES` row in one change, held from then on by the type check (`satisfies Catalog`) and `npm test` like the others, with its reviewer pass writing its review pins (D17).

---

## 8. Other hard-coded values

Every group of the constants inventory, with the decision. "Here" names what this step changes; everything else stays as it is.

| # | Group | Decision | Here |
|---|---|---|---|
| 1 | Claude model list, labels, hints, default model | The list belongs to the provider data, and the controls spec owns model data (its built-in table, `model-caps.json`) and builds its effort, fast and model controls on the model chip and the model row. Redesigning the picker here would design it twice. | Only the text: the four hints leave `MODELS` for the keys `model.<id>.hint` (an exact table of the four ids). `MODELS`, `modelLabel`, the `'claude-opus-5-5'` fallback and the `prov.id === 'anthropic'` picker branches stay as they are until step 5; a model's label is a product name, which is data. |
| 2 | Model service presets | A data table that only fills a form; the core's URL checks stay the gate. | Notes and group titles move to the catalog; Chinese brands get their Latin brand name for other languages (§2.7). The table stays in `src/providers.ts`. Its endpoints and model ids were not verified (§11). |
| 3 | Context windows, per-model capabilities | Controls spec (§2.3 there). | Nothing. |
| 4 | Prices | Controls spec (its meter and price table). | Money, compact numbers and percentages as helpers (§2.5), so step 5 writes none of its own. |
| 5 | Budget, turn, round and time ceilings | Constants in the core, one home. | `Status.limits` (§8.2); messages take the numbers as arguments; 6.J deletes `STAGE_CAP`, `MAX_RUN_USD`, `MAX_GOAL_CHARS` (`Pipeline.tsx`), `MAX_ATTEMPTS` (`runinfo.ts`) and the typed `[1, 2, 3]`. The composer's starting values (2 USD, 40 turns, 2 rounds, 6 USD) stay as they are. |
| 6 | Timeouts, polling, retries | Constants. | The check timeout default and range come from `Status.limits`. The toast stays up by text length (§5.4). |
| 7 | Size and length limits | Constants in the core. | Limits on names a person types are raised and counted in code points on both sides (§8.2). Limits on what a model can submit are untouched. |
| 8 | Endpoints, hosts, ports, protocol facts | Constants (security invariants). | Nothing. |
| 9 | Default egress allowlist | A default the user changes per task; whether it should be narrower is the owner's call (§11). | Nothing. |
| 10 | Protected paths, deny globs, test and lock-file patterns | Constants; a floor. | Nothing. |
| 11 | Shell commands that run without asking | Owner's decision (§11). | Nothing. |
| 12 | Tool names and classification | Controls spec (its tool catalog). | Tool labels and running forms come from an exact table by tool name (§2.7); any other name shows as it is. |
| 13 | Environment handed to the agent, checks and git | Constants (the isolation boundary). | `LC_ALL=C` on the core's own git calls (D13). Nothing is added to what agents or checks inherit. |
| 14 | Switches read from the process environment | Development switches must not work in a release build. | `ADE_AGENT_HOST` and `ADE_PRIVACY` are read only under `cfg(debug_assertions)`, like `ADE_DATA_DIR`. `ADE_NODE` stays (it is the only way to name Node until it is bundled) and `app_start` records `node` and `agent_host`. |
| 15 | Executables and how they are found | Packaging work. | Nothing (deferred, §11). |
| 16 | Data layout | Constants. | One new name: the Web Storage key `ade.locale`. No new file in the data folder. |
| 17 | Identifier formats | Constants; never translated. | Nothing. |
| 18 | Git hardening tables | Constants. | Nothing beyond `LC_ALL=C`. |
| 19 | Memory heuristics | Code-owned. | `has_url` splits on the punctuation that ends a link in user text, written as escapes (§8.1). User text is in any language whatever the menu offers, so the set keeps the marks of the five-language plan (§0.8). |
| 20 | Check suggestions | Defaults the user confirms. | A suggestion is stored with its id as its name and shown by `checks.suggested.<id>` in every language (§3.4). |
| 21 | Built-in roles | Ids, permissions and prompts are constants; names are display text. | Names and summaries by id in the UI; English in the core (§3.6). |
| 22 | Locale formatting | Run time, through `Intl`. | §2.5, §5.1. |
| 23 | Colours, type sizes, layout sizes | Design decisions in code. | Only the layout changes of §5. Token consolidation is not part of this step. |
| 24 | Version strings, product name | One source each. | The product name is never translated. Nothing else. |
| 25 | Sandbox status literal | Constant until the sandbox exists. | Nothing. |
| 26 | Development values next to the product | Gate, do not configure. | `PREVIEW_GOAL` becomes `'(preview)'`; the two switches of row 14. The compiled-in agent-host path and `anthropic_base_url` are packaging and test plumbing (deferred). |
| 27 | Retention and list caps | Constants now; retention as a setting later. | Nothing. |
| 28 | Words the core reads in people's text (added on review, §0.7 F4) | Data, one entry per language of `LOCALES`, keyed by language tag; the core matches every entry against every text and never knows which language a text is in (§4.5). | Step 6's `text` tables (`evidence-rules.json`: the claims `tests_pass` and `ran`, negations, scaffold words, `count_re`; the `stub.zh` and `todo.marker` patterns) become maps by tag, read through a `Phrases` that is a map from any well-formed tag to its phrases, each entry saying whether its phrases match as whole words or as phrases; the quote marks and sentence ends move from `evidence.rs`'s constants into the same tables, as data; the zh and en entries hold today's words, and step 6's precision samples stay as they are. `project-mode.json`'s word lists are keyed by tag the same way. Its `text_code_pages` stays `[936]`, as the document-projects build ships it: a list a later language's code page joins as data, by one rule (corrected on review of the cut, §0.8, CUT-05). The pages are tried in order through `MultiByteToWideChar` with invalid bytes refused (document-projects-spec.md:502, 1461), so a multi-byte page, which refuses bytes that form none of its characters, stands before a single-byte page, which refuses almost nothing (its limit 9, 2296); the system's page (0) stands last if at all, because first it is 1252 on an English Windows and would read the owner's GBK files (its D27) as Latin text, 936 never tried. The mock reads the scaffold words from the core's file instead of its copy (6.J). A test fails when a row of `LOCALES` has no entry in one of these tables, unless `tests/i18n-allow.json` says why, and a made-up third tag loads with no Rust change. 6.C5 does it. Since the cut (§0.8) there are no ja, ko and es entries, no code pages 932 and 949, and no translated word lists; a later language brings its entries as data (§1.3). |

**State of the rows (2026-12-25).** Rows 1, 3, 4 and 12 were built by step 5 and the runtime layer as their specs say (`model-table.json` with `model_caps`; prices and the meter; action classes and tool maps): their "Here" column is done or moot, and the window's `MODELS` lives on only in development galleries. Row 14: `ADE_AGENT_HOST` is gone, and its successor `ADE_ADAPTERS` (main.rs:542-546) and `ADE_PRIVACY` (main.rs:783) are read in every build; `ADE_DATA_DIR` is read in debug builds only (553-568) and `ADE_NODE` stays (768); `app_start` records neither the node nor the adapters path. 6.C4 does row 14 with `ADE_ADAPTERS` in place of `ADE_AGENT_HOST`. Rows 5, 6, 7 (§8.2), 13 (`LC_ALL=C`), 19, 20 and 21 are not built; 16 and 22 are in part (`ade.locale`; `fmt.ts`'s subset). Row 28 holds zh and en today, under a struct that names the two (§0.6.1's row "Words the core reads").

**Left to the controls spec (`docs/controls-spec.md`, step 5) and not designed here**: the per-model capability table and `model-caps.json`; prices, the spend meter and what it shows when a price is unknown; context windows; the tool catalog and what an unknown tool does; provider `wire` settings; the built-in service's model list, the default model and the model picker; every control, card and tray of its §8. What this step fixes for it is how its text is carried (§8.3), and nothing about what it does.

### 8.1 The changes that ship, by file

- `src/util.tsx`: group 1, the hints only (6.U2).
- `src/providers.ts`: group 2 (6.U2).
- `crates/ade-core/src/lib.rs` `Status`, and the constants below: groups 5, 6, 7 (6.C4); `src/views/Pipeline.tsx`, `src/runinfo.ts`, `src/views/Project.tsx`, `src/views/Roles.tsx`, `src/views/Run.tsx`: 6.J.
- `crates/ade-core/src/gitsafe.rs`: group 13 (6.C3; since the re-cut of 2026-12-25, 6.C0).
- `src-tauri/src/main.rs`: group 14 (6.C4). `agent_host_path()` and the privacy default each get a `cfg(debug_assertions)` and a `cfg(not(debug_assertions))` version, like `data_dir_override`; `app_start` gains `"node"` and `"agent_host"` (the paths in use). (Since the runtime layer the host path is the adapters' path read from `ADE_ADAPTERS`, main.rs:542-546; read `adapters` for `agent_host`.)
- `crates/ade-core/src/memory.rs` `has_url`: the separator set becomes `"\"'`()<>[]{}\u{3001}\u{3002}\u{ff0c}\u{ff1b}\u{ff1a}\u{ff01}\u{ff1f}\u{300c}\u{300d}\u{300e}\u{300f}\u{ff08}\u{ff09}\u{300a}\u{300b}\u{30fb}\u{00bf}\u{00a1}\u{00ab}\u{00bb}\u{201c}\u{201d}\u{2018}\u{2019}"` (6.C4). The existing tests keep passing; one new case each for a link inside a Chinese sentence with full-width marks and for a link inside « ». The set is about user text, which is in any language, so it keeps the Japanese and Spanish marks the five-language plan gave it.
- `crates/ade-core/src/memory.rs` `suggest_checks`, `roles.rs` `builtin`, `agent-host/main.ts` `adeTools` (now `prompt.rs`, §3.6's addition): groups 20, 21 (6.C4).

### 8.2 `Status.limits`

```rust
// lib.rs
#[derive(Debug, Clone, Serialize)]
pub struct StageCap { pub turns: u32, pub usd: f64, pub minutes: u32 }
#[derive(Debug, Clone, Serialize)]
pub struct Limits {
    pub max_rounds: u8,              // pipeline::MAX_ROUNDS
    pub max_attempts: usize,         // pipeline::MAX_ATTEMPTS
    pub max_run_usd: f64,            // pipeline::MAX_RUN_USD
    pub max_task_usd: f64,           // manifest::MAX_TASK_USD (1000.0, new name for the literal)
    pub max_open_runs: usize,        // pipeline::MAX_OPEN_RUNS
    pub max_goal_chars: usize,       // pipeline::MAX_GOAL_CHARS
    pub max_plan_steps: usize,       // pipeline::MAX_PLAN_STEPS (15, new name)
    pub max_step_chars: usize,       // pipeline::MAX_STEP_CHARS (120, new name)
    pub max_hosts: usize,            // manifest::MAX_HOSTS (50, new name)
    pub stage_caps: BTreeMap<String, StageCap>,   // by stage kind id, from StageKind::caps()
    pub check_timeout_s: [u32; 3],   // [min, default, max] = [5, 600, 3600], from named constants in manifest.rs
    pub role_name_chars: usize,      // roles::NAME_CHARS = 40 (was 16)
    pub role_summary_chars: usize,   // roles::SUMMARY_CHARS = 160 (was 80)
    pub check_name_chars: usize,     // manifest::CHECK_NAME_CHARS = 60 (was 40)
    pub provider_name_chars: usize,  // providers::NAME_CHARS = 60 (was 40)
    pub run_name_chars: usize,       // 100
}
// Status gains: pub limits: Limits
```

Each number is a named constant used by the check that enforces it, by the message that reports it and by `Core::status`. All these lengths are Unicode scalar values (`chars().count()`); the UI counts code points (`[...s].length`), which is the same thing. Phase names, item titles and everything a model may submit keep their limits.

### 8.3 Step 5 (task controls) under this step

`docs/controls-spec.md` is written and not built (F22). It specifies behaviour; it says nothing about languages, and its text is Chinese literals in the core, sentence fields, and UI helpers that return finished strings. This section is the one place that says how that text is carried. It changes nothing about what step 5 does, and step 5 designs nothing of what is here.

**Built (2026-12-25): step 5 came first, and it carried its text as codes and keys from its first commit**, not as Chinese literals (controls-spec §3.6 T4, cut down by its §11.1; `docs/controls-notes.md`). `Effort::zh` and `EFFORT_ZH` never existed, and `effort.<level>` keys do; `Controls.failed` and `ControlState.locked` are `Option<Msg>`; an interrupt and a cancel are `task.perm.interrupted` and `task.perm.cancelled`; a budget stop is `UiEvent::Notice` with `task.notice.budget_usd`, not a `core_note` event; `src/controls.ts` returns `Txt` descriptors (controls.ts:131-455) and holds no Han. What is left of the table below: `Role::validate`, `Provider::validate` and `check_questions` still return `Result<_, String>` (roles.rs:159, providers.rs:473, controls.rs:570), for 6.C2a; and 30 of A.11's 42 names were built under other names (A.11's note). The order paragraph below is history.

**Order.** Step 5 is built wholly before 6.0 starts, or wholly after 6.J has ended; never in between. The two steps edit the same files (`lib.rs`, `policy.rs`, `gateway.rs`, `roles.rs`, `main.ts`, `api.ts`, `state.ts`, `util.tsx`, `Home.tsx`, `Task.tsx`, `Roles.tsx`, `Inspector.tsx`, `mock.ts`), and a half-converted tree cannot keep both baselines green.
- **Step 5 first:** it is built as its spec says. 6.0's rerun then meets its strings as "today's literals": the core ones get the codes of Appendix A.11, the UI ones get keys by §2.3, its helpers are converted in 6.U2 by the table below, its `tests/controls.test.mjs` and `tests/e2e-controls.ps1` in the milestones that convert what they assert.
- **Step 5 after 6.J:** each of its milestones follows the table below from the start. A string it adds needs all five texts: its UI milestones (M5.5, M5.6, M5.8) each end with a translator pass and a reviewer pass for the new keys only (§7.2, §7.3, with the gallery pages of the new areas), the review pins, and its screenshots 20 to 23 as rows of `VIEWS` in five languages. Its core milestones add their codes to the registry as new, optional-argument-safe entries (the lock of §3.2 allows additions).

**What each carrier becomes.**

| In `docs/controls-spec.md` | Under this step |
|---|---|
| `Effort::zh()` (§2.1); `EFFORT_ZH` (§8.1) | Deleted. The UI has `effort.<level>` (低 / 中 / 高 / 超高 / 极限) and `effort.default`; the core sends the level's id, as the argument `effort` (§3.2). |
| Every `Result<_, String>` that reaches a person: `Role::validate`, `Provider::validate` and `Price::validate` additions, `build_answers`, the public methods of `taskctl.rs`, `respond_permission_with` | `Res<_>` with the codes of A.11. |
| `check_questions -> Result<_, String>` ("an error is a sentence for the model") | `Result<_, ModelText>`; the user sees `policy.question_malformed`. |
| `ControlState.locked: Option<String>` | `Option<Msg>` (`ctl.locked_stage`). |
| `UiEvent::Controls.failed: Option<String>`; the host's `control_result.error` | `Option<Msg>`: `ctl.failed { detail }`, the host's text cut and cleaned as its spec says, as `detail`. It is never shown alone. |
| `PermissionResolved.reason` `"已打断"`, `"调用已取消"` | `ctl.interrupted`, `ctl.call_cancelled`. |
| The user column of its policy tables (§5.2) and of its gateway refusals (§6.7) | `policy.*` and `net.*` codes (A.11); the model column is model text and stays as written. `Ask("模型想问你一个问题")` under `escalate` is `policy.unattended { reason: policy.ask.question }`, like every other ask. |
| `on_budget`: an agent event `{kind:"error", message:"花费上限已到…"}` written by the core | `{kind:"core_note", msg: task.budget_reached { spent, cap } }` (or `task.token_cap_reached { used, cap }`). `core_note` is a kind only the core writes (§3.3); the UI draws it as a note of the product, without the host label. |
| The host's new events `thinking`, `subtask`, `subtasks`, `model`, `fast`, `context`, `thinking_tokens`, `notice` | Forwarded by kind (§3.3). Their free text (thinking text, subtask descriptions and summaries, a `notice`'s text, workflow names, question and option text) is model or Claude Code text: shown as data, through `Plain` or `Revealed`, under a label of the catalog; never catalog text, never a `Msg`. A `notice` is drawn with the host label. `fast.state` and subtask statuses are ids, shown through exact tables (`ctl.fast.<state>`, `subtask.status.<status>`). |
| `target_for`: `"{n} questions"`, `"script sha256:… (N B)"`, `"no script"`, `"invalid"` | Data without words: for `AskUserQuestion` the count in digits, for `Workflow` `sha256:<16 hex>` or an empty string, for `Skill` the skill id or an empty string. The words are the UI's (`tool.ask_user_question.target` with `n`, `tool.workflow.target`, `tool.workflow.no_script`), added in `stepTarget`. |
| `src/controls.ts`: `effortLabel`, `effortChoices(…).why`, `fastReason`, `ultracodeReason`, `meterText`, `meterTip`, `contextText`, `agentLabel` | Return `Txt` (or `Txt \| null`), with numbers as parameters: `{usd, money}`, `{cap, cap}`, `{used, compact}`, `{share, percent}`. `controls.ts` stays a pure module with type-only imports, like `runinfo.ts`. |
| `tokens(n)` (`1.2k`, `3.4M`) | Deleted: `fmt.compact` (`{n, compact}`), with the exact number in the tooltip through `fmt.num`. One rule for token counts in every language: `1.2万` in Chinese, `1.2K` in English. |
| The conversation notes of its §8.3 (`强度 {from} → {to} · 下一轮起生效` and the like) | Descriptors the reducer makes from `controls` events: `task.note.ctl.effort` (`from`, `to` names; `when` first-party or third-party), and so on; no finished text in state. |
| Every Chinese label, hint, tooltip and button of its §8 | Catalog keys in the areas `effort`, `ctl`, `question`, `workflow`, `subtask`, `meter` and the existing `home`, `task`, `roles`, `inspector`, `providers`; its Chinese text is their zh-CN text after the source pass of §7.1 (a model turn is 回合: `走 {turns} 个回合`). Sentences with a value are one message (`ctl.effort.cap.tip`: 角色「{role}」最高到「{effort}」). `$ / 百万 token` is `providers.price.per_million.th`. |
| "No text below 12 px", `Chip`, `Switch`, `.seg` | As §5: the same rules R1 to R7, and the effort rail's stop names may wrap or use `.short`. |
| `tests/controls.test.mjs` asserting strings | Asserts descriptors (§9.2). |
| `tests/e2e-controls.ps1` asserting `.reason`, `.error`, `failed` text | Compares `.code` and arguments (§9.4). |

**What this step gives step 5 ready-made**: `fmt.compact`, `fmt.percent`, `fmt.stamp`, `fmt.usd`, `fmt.usdCap`, `fmt.duration` and `fmt.elapsed`; `NumField` with the screen's decimal mark, for its token-cap box; `Plain` and `guard` for model text inside sentences; `MsgText`; the exact-table rule for the ids it shows; the security set of the review pins, to which its approval, question and workflow cards and its `ctl.*` refusals are added by pattern.

**What this step leaves alone because step 5 changes it**: the model chip and the model row of the composers (§8 row 1); `policy.ask.mcp` and `policy.ask.unknown_tool`, which step 5 turns into refusals (the codes stay in the registry, `retired` if it lands after the lock); the spend line of the composer's preview, which step 5 rewrites.

---

## 9. Tests

### 9.1 Rust unit tests (`cargo test -p ade-core`, `cargo test -p secure-ade`)

**msg.rs** (new):
- `legacy_strings_load`: a JSON string reads as `legacy.text`; an object reads as given; a `run.json` fragment from before step 6 (string `error`, string `reason`, a sensitive flag with a string reason) loads into `Why`, `AutoDenied`, `FlagKind`.
- `args_round_trip`: every `Arg` variant survives `to_value` and back; an integer stays `Int`, `50.0` stays `Num`, an array of strings is `List`, an array of objects is `Msgs`; two messages built with the arguments in different order serialize to the same bytes.
- `display_is_language_free`: `msg!("git.failed", sub = "apply", exit = 1, detail = "x").to_string()` is `git.failed {"detail":"x","exit":1,"sub":"apply"}`.
- `unregistered_code_panics_in_debug`, `unknown_argument_panics_in_debug`, `nested_code_outside_its_list_panics_in_debug`.
- `every_call_matches_the_registry` (from 6.C1): scans `crates/ade-core/src` and `src-tauri/src` for `msg!(` calls. Each code is in the registry, each required argument is present, no argument is unknown; every `.with("name"` is an optional argument of a code; **no argument is a string literal or a `format!` string with a space in it, unless the registry gives it the kind `id`** (a sentence in English is as hard-coded as one in Chinese); from 6.C4 also: every `core` code of the registry that is not `retired` is used at least once, every `host` code is used in `agent-host/main.ts` or `lib.rs`.
- `host_codes_match_the_registry`: `HOST_CODES` and the registry's `host` section name the same codes and arguments.
- `host_events_are_checked` (pure, on `host_event`): a `status` with a host code, its arguments and a stray `text` field comes back with the code and its declared arguments only; with no `msg`, a `core` code, an unknown code, a missing required argument or an argument that is an object it comes back as nothing; a 1 MB string is cut; `user`, `memory`, `core_note` and an unknown kind come back as nothing; `text`, `tool_use`, `tool_result`, `session`, `result` pass.
- `sources_hold_no_cjk` (from 6.C4): every `.rs` file under `crates/ade-core/src` and `src-tauri/src`, and `agent-host/main.ts`, with comments removed and each `#[cfg(test)]` item skipped by the rule of §6.1 (the item, not the rest of the file), holds no Han, kana, Hangul, CJK punctuation or full-width character. It asserts first that what it read of `policy.rs` contains `fn decide_in`.
- `no_language_reaches_the_core` (from 6.C1): the same files, with comments and string literals removed, use none of the identifiers `locale`, `ui_lang`, `language`, `navigator`, outside `system_languages` and its helpers in `main.rs`.
- `registry_is_locked` (from 6.J): against `messages.lock.json`, no locked code or argument is gone, no kind changed, every new argument of a locked code is optional.

**policy.rs**: the existing tests assert `.is("policy.…")` on the first slot and the English text of the second exactly as before. New: `ask_reasons_nest` (`escalate` puts the ask's own message, unchanged, in `reason`; the shell rule in `why`); `git_vectors_carry_keys_and_total`; `claude_code_note_is_optional`.

**lib.rs**: `audit_reasons_are_messages` (in the gate-host test: every `tool_decision` that has a `reason` has `reason.code`; the `PermissionResolved` event and the stage's `AutoDenied` hold the same message); `the_host_never_receives_a_code` (the test's fake host records every line it reads; with ASCII fixtures no line holds a registered code as a token and none holds a CJK character); `host_config_is_ascii` (a project with accepted check suggestions and the built-in roles: the host's config line has no character outside ASCII, and its `run_check` description reads `test: npm test`); `a_lying_host_is_not_shown` (a scripted host sends a free-text error, a `status` with a core code, a `user` event with `by: "secure-ade"` and a `memory` event: the UI sink receives none of them, the audit has four `host_event_refused` entries without the text, and the task goes on); `rpc_errors_are_model_text` (a full pending inbox makes `memory_propose` answer the fixed English sentence); `status_reports_limits`; `core_start_errors_are_messages`; `a_folder_without_a_name_is_named_by_its_path`.

**audit.rs**: `a_chain_with_both_shapes_verifies` (an entry whose `reason` is a Chinese sentence, then one whose `reason` is a message: `verify` is ok, and editing either breaks it); `problems_are_messages`.

**plan.rs**: `invalid_has_both_texts` (for every way `validate` fails: `.msg` is a registered `plan.*` or `rule.*` code and `.model` is non-empty ASCII that contains the same names; `from_proposal` returns `.model`).

**providers.rs, roles.rs, manifest.rs, memory.rs**: existing tests assert codes. New: `builtins_are_valid` (English names, limits 40 and 160); `suggested_checks_are_named_by_id` (every suggestion's `name` equals its `id`); `has_url_ends_at_cjk_and_latin_marks` (named `has_url_knows_five_languages` before the cut, §0.8); `handoff_has_fields`; `limits_are_the_constants_that_enforce_them`.

**gateway.rs**: `net_reasons_are_messages` (the five refusals of `connect`, the four of `model`); the replies to Claude Code are compared with their current bytes.

**gitsafe.rs, worktree.rs, changes.rs**: `git_speaks_c` (every command built by `GitEnv::command` has `LC_ALL=C` and no `LANG`, `LANGUAGE`, `LC_MESSAGES`); `conflicts_reads_git_stderr` (fed `error: patch failed: b c.txt:3` lines directly); `sensitive_reasons_are_codes`; `apply_refusal_is_a_message`; `config_change_without_a_file_is_an_empty_list`; `untracked_markers_are_english_and_noted` (the four markers, and `note` on the file, with the size in bytes).

**pipeline.rs**: the helpers `has(&q, …)` and the refusal assertions compare codes. New: `refusals_and_stale_events_are_different_things`; `messages_take_limits_from_constants` (`run.extra_max.max == MAX_RUN_USD`, `run.rework_cap.max == MAX_ATTEMPTS`, …); `old_run_json_loads_and_resaves` (a whole `run.json` written by the current build loads; saved again, its sentences are `legacy.text`); `internal_invariants_keep_their_identifier`. Every test that pins model text passes unchanged.

**runs.rs**: `activity_events_are_messages`; `start_run_refusal_lists_messages` (the event, the returned error and the audit entry hold the same array); `an_apply_refusal_is_not_a_file` (`ApplyConflict { files: [], refused: Some(_) }`, and `run_applied.conflict` is empty); `stage_tasks_are_named_by_kind_id`; `run_records_are_copied_once` (a store with two old records: the first open makes `runs.before-step6` with both and logs `runs_backed_up`; a second open changes nothing; a store with no record makes the empty folder).

**agent-host**: `e2e-fake-model.ps1` gains one check in 6.C4: the system text of the first model request holds the sentence of §3.6 row 8 exactly once (`fake-anthropic.mjs` reports it as one more flag of the request it logs). A fake model server that pins the whole prompt is updated with it.

**src-tauri/src/main.rs**: `language_tags_are_filtered` (`tags` and `merge`: order kept, duplicates dropped, junk and over-long entries dropped, at most 16); `injected_lists_go_through_the_filter` (`zh-Hans-CN|en-US` gives `[zh-Hans-CN, en-US]`; `en-US --remote-debugging-port=1|x` gives `[]`).

**The language-independence tests** that 6.C4 turns on together, so that "the core behaves the same in every language" is a set of red-or-green facts: `sources_hold_no_cjk`, `no_language_reaches_the_core`, `the_host_never_receives_a_code`, `host_config_is_ascii`, `git_speaks_c`.

**Revised 2026-12-25.** The tree has, of these, `every_call_matches_the_registry` with names and required arguments only, the registry's shape and the round trip (msg.rs). `host_events_are_checked` and `a_lying_host_is_not_shown` are replaced by host protocol v2's own tests (the tree wins, §3.3's addition), plus one new: `adapter_messages_are_host_codes` (6.C1: every fixed message an adapter writes is a host code with its arguments; a runtime's own text stays data). `agent-host` above means the adapters and `prompt.rs`: the check of row 8 reads the system text the core builds, for every runtime the e2e suites run. Each test's milestone is §10's (`git_speaks_c` and `language_tags_are_filtered` in 6.C0; `legacy_strings_load` there too, with a code-form case). *Added on review (§0.7):* `foreign_text_only_from_outside` (6.C2b, F11: an argument of kind `foreign` takes only a `Foreign` value, and a `Foreign` cannot be built from a `&str` or a `format!`; the no-sentence-argument rule skips `#[cfg(test)]` items); `text_tables_hold_every_tag` and `phrases_match_by_entry` (6.C5, F4: a table entry under any well-formed tag loads, a made-up third tag among them, and matches as words or as phrases by its own field; the zh and en samples of the precision corpus are found as before); host.rs's catalog test reads every file of `src/i18n/locales/` (6.C1, F4). *Added on review of the cut (§0.8):* `code_pages_put_multibyte_first` (6.C5, CUT-05: in the shipped `text_code_pages` no single-byte page and no 0 stands before a multi-byte page, by `GetCPInfo`'s character size; with the list `[936, 1252]`, 1252 standing for an English Windows' page 0, the document-projects build's `gbk.csv` decodes as 936).

### 9.2 UI tests (`npm test`)

**`tests/i18n.test.mjs`** (new; loads `src/i18n/*.ts` and the catalog files directly):
1. `format: parameters, plural, select by declared value, presence, formats, nesting, #`.
2. `format: a value is never parsed, and is guarded`: values `{x}`, `<b>bold</b>`, `</mono>` come out as those characters; a path holding U+202E comes out with `⟦U+202E⟧`, in `core.policy.ask.edit` and in the revert line, in every language; a value with Hebrew letters is wrapped in U+2068 and U+2069 and one without is not; in string mode a message's own tags are dropped and their text kept.
3. `format: nothing is blank and nothing throws`: a missing parameter shows `{name}`; a template that does not parse shows its raw text; a missing slot shows its inner text; a table of junk values (`null`, `undefined`, `NaN`, an array, a nested object, a 1 MB string, a message nested ten deep) goes through `formatToString`, `renderMsg`, `renderHost`, `fallbackText` and every helper of `fmt` without an exception, and gives `—`, the fallback, or a cut string.
4. `fmt: the table of §2.5`: every cell, exactly, for every row of `LOCALES` and for the region column (`en-GB`).
5. `choice and first run`: `readChoice` accepts `auto` and the ids of the list and nothing else (junk, wrong case, JSON: null); a throwing store reads null and writes nothing; `matchLocale`: `zh-Hans-CN`, `zh_TW`, `ZH` → `zh-CN`; `en-GB` → `en`; `ja`, `es-MX`, `pt-BR`, `` and `en--US` → null; `detect`: `[zh-Hans-CN, en-US]` → `zh-CN` (the list `zh-Hans-CN` with the display language `en-US`); `[en-US, zh-Hans-CN]` → `en`; `[zh-Hant-TW, en-US]` → `zh-CN`; `[ja-JP, zh-Hans-CN]` → `zh-CN`; `[ja-JP]` → `en`; `[]` with navigator `[zh-CN]` → `zh-CN`; nothing → `en`; with the made-up language of item 12 in the list, a tag of that language picks it. **The settings row and the next start agree**: stored `en`, system `[zh-Hans-CN]`, navigator `[en-US]` → `auto` is `zh-CN`. `regionFor`: `en` with `[en-GB]` → `en-GB`; `zh-CN` with `[zh-Hant-TW]` → `zh-CN`; `en` with `[zh-Hans-CN]` → `en`.
6. `catalogs`, `parameters`, `plurals`, `tags and slots`: the checks of §6.2.
7. `registry`: every `core` and `host` code has a key in every language with exactly its arguments; no `core.*` or `host.*` key lacks a code; a select there is a presence test; codes named in `pending` are skipped, and a code in `pending.added` has its zh-CN and en text there and no key yet; the milestone that adds its key deletes the entry (§3.2's addition; from 6.J: `pending` is empty).
8. `core messages`: a known code; a nested message; a list of messages as lines; `role`, `roles`, `stage` resolved; an unknown code shows code and arguments; a string shows itself; nesting deeper than four falls back. `renderHost`: a `host.*` code renders; a bare string, a `core` code and a nested argument fall back.
9. `every key renders in every language, with its samples` (§6.2).
10. `lints`: after a nested message, final periods, particles and agreement, punctuation; `budget`; `glossary` and the retired source words.
11. `review pins` (§6.2), and `the security set matches keys`.
12. `a third language is one file and one row` (§6.2): the fixture `fr-XC`, with its `many` branches, its quotes and its decimal comma, and the assertions §6.2 lists for it (named on review of the cut, §0.8, CUT-01).
13. `pseudo`, and `nothing shipped imports samples or dev`.
14. `id tables` (`src/ids.ts`): `constructor`, `__proto__`, `toString`, `READ` and `mcp__ade__run-check` have no row; every row's keys exist in the catalog; every action class and every app tool has its `.doing` (`action.<class>.doing`, `app_tool.<id>.doing`; revised on review, §0.7 TL-4); every key of an id-table area has a row.

**`tests/i18n-scan.test.mjs`** (new): rules S1–S6 over both scopes with the allowlist and the ratchet (§6.1); each rule also against a known-bad and a known-good fixture line, the lines of §6.1 among them (`{steps.length < 15 && <button`, the regular expression with full-width commas, `Fold label="…"`, `` `${t('a')} ${name}` ``, `{t('label')}: {value}`, and since the review `[text, ...tags].join(' · ')`); the Rust skip rule against `policy.rs`; `no key is unused` (every UI key appears in a source file, or its id table does, or a built-in runtime entry file names it as `name_key`, or it belongs to a family built from registry ids, §2.3's addition); `the mock speaks the registry` (every `code: '…'` in `src/dev/mock.ts` is a registered code); `index.html has no fixed language but the placeholder`.

**`tests/run-info.test.mjs`**: its assertions on Chinese strings (31 when this was written; 182 assertion lines hold Han at the review of the refresh, and `tests/ui-state.test.mjs` 56, §0.7 F8) become assertions on descriptors (`deepEqual(issueText(i), { text: { k: 'run.issue.review_blocking', p: { high: 1, medium: 0 } }, tone: 'block' })`). Six of them are also rendered with `formatToString` and the zh-CN and en catalogs, so the helpers and the catalogs are tested together: the fact line (`检查 3/3 ✓ · 审查通过（DeepSeek） · 1 轮 · $0.78` and its English), one issue with a plural, one cause, one retry, one compare cell, the same-facts label. New: `differs compares facts, not words` (two lanes whose cells render differently only because of plural forms are not marked different); `a stage task is titled from its stage` (`taskTitle`).

**`tests/ui-state.test.mjs`**: `run_activity` with a `msg` object and with the old `text`; the reducer's notes and `current` are the unions of §2.7 and hold no display text (a walk over the state finds no string with a CJK character when the events hold none); a host note is a `HostMsg` and never a string. CSS, over every `src/**/*.css` (not only `styles.css`, which is all ui-state.test.mjs:187 reads today; §0.7 F14): no `text-transform: uppercase`; no quoted string with a letter in a declaration whose property is exactly `content`; no numeric `font-weight` outside the token block (§5.1's addition); for every row of `LOCALES` that has `fonts`, a `:lang()` rule whose `--font` and `--mono` name, after the alias, Geist and the code fonts, only families of the row's `ok` list and every one of them, and no `system-ui`; the `[lang]` default stands before them; no `PingFang`; the existing size and contrast tests unchanged.

**`tests/ui-forms.test.mjs`** (in the tree): its rules stay. New, over every row of `LOCALES` and the region `en-ZA`, with `makeFmt(…).decimal`: the row's or region's own mark is read (`2,5` where the mark is a comma, as in `en-ZA`; `2.5` where it is a point), the other mark is refused as a grouped number, `showNumber` prints the mark `fmt.usdCap` prints, and the value handed on is the same number in every case.

**Revised 2026-12-25.** The test files of the tree are `ui-state`, `run-info`, `ui-forms`, `controls`, `runtimes`, `actions`, `adapter-framing`, `hidden` and `evidence` (package.json:10), and the document-projects build adds `docs`. Items 6, 7 (in part), 9 and the English singulars of item 10 are in controls.test.mjs and evidence.test.mjs today for zh-CN and en; `tests/i18n.test.mjs` takes them over for every row of `LOCALES` (6.U0, 6.U1a), and the appendix tests keep their key-set checks (§0.6.1). Item 5's first-run cases and item 12 come in 6.U1b; item 14 in 6.U2 with the id tables that are left (stages, roles, suggested checks, presets, states, action classes as `call.ts` names them).

*Added on review (§0.7).* `the gates read their texts by key` (6.U1c, F1): `say()` renders a key in each language of a run, the pseudo-language included; no Han literal and no alternation of display text in `tests/ui-layout.mjs`, `tests/ui-keys.mjs` and `tests/lib/**`; three behaviour checks pass under `en-XA`. `the text tables hold every language` (6.U1a, F4): every row of `LOCALES` has its entry in `evidence-rules.json`'s text tables and `project-mode.json`'s word lists, or a reason in `tests/i18n-allow.json` (from 6.C5 the entries are keyed by tag; before the cut, 6.L was to add ja, ko and es here). `the lint tables hold every language` (TL-18). `counts are plural` (TL-7), `times stand as values` (TL-9), `quotes and names` (TL-6), `a word per row` (TL-16) and `UI names in paths` (TL-15): the lints of §6.2's addition.

### 9.3 Existing tests that assert display text

Rule: a test never asserts a sentence that a person reads, except the six rendered samples of `run-info.test.mjs` and the table of §2.5. It asserts the code and the arguments. About 82 lines in Rust test modules change this way (`pipeline.rs` 39, `worktree.rs` 23, `runs.rs` 11, `policy.rs` 3, `lib.rs` 2, `plan.rs` 2, `memory.rs` 1, `gitsafe.rs` 1), each in the milestone that converts its file. Chinese used as input data in tests (memory notes, file content, user prompts) stays.

### 9.4 End-to-end scripts

All six stay ASCII (PowerShell 5.1 reads them as ANSI) and lose their `\uXXXX` escapes. A field that was a string and becomes an object does not fail loudly in PowerShell: it is printed as `@{code=…; args=}`, and a `-match` on it is quietly false. So every line of the six scripts that reads `.reason`, `.error`, `.detail`, `.errors` or `.warnings` is listed here, with the milestone that changes the field and must change the line in the same step. This is the whole list as of the revision (found by searching the scripts for those names); a script that has gained one since is treated the same way.

| Milestone | Script and line | Reads | Becomes |
|---|---|---|---|
| **6.C1** | `e2e-escapes.ps1` check 12 (line 133) | `$_.reason -notmatch 'core\.fsmonitor'` on `permission` events | the card's `reason.code` is `policy.ask.shell_because`, its `why` is `policy.auto.git_vectors`, and `($_.reason.args.why.args.keys -join ' ')` matches `core\.fsmonitor` and `hooks/post-index-change`. Left as it is, check 12 fails (13/14) the moment `permission_request` sends a message |
| **6.C1** | `e2e-fake-model.ps1` line 57, `e2e-memory.ps1` line 93, `e2e-openai.ps1` line 63 | `$($_.reason)` in a printed line | `$($_.reason.code)` |
| **6.C2** | `e2e-plan.ps1` lines 87, 88, 101 | `create_refused` `.error -match` two Chinese words; a printed line | `$_.error.code -like 'plan.phase_not_started*'`, `$_.error.code -eq 'task.phase_roles'`; the print shows `$_.error.code` |
| **6.C3** | `e2e-pipeline.ps1` lines 219, 220 (the helpers `$refused`, `$runRefused`) and 334 | `.error -match $pattern` on `run_action_refused` and `run_refused` | `$refused = { param($evs, $action, $code) … $_.error.code -eq $code }`; `$runRefused = { param($evs, $code) … @($_.error.args.errors \| Where-Object code -eq $code).Count -gt 0 }`; the print shows codes |
| **6.C3** | `e2e-pipeline.ps1` checks 23, 27, 28, 32 | the patterns handed to those helpers | `run.patch_changed`; `run.apply_red`; `run.apply_taint`; `wt.not_repo`, `run.phase_roles`, `run.other_vendor_none`, `run.rounds_range` |

Between 6.C2 and 6.C3 `ade-headless` already prints objects, while `start_run` and `run_action` still return strings; their `error` stays a JSON string until 6.C3, so `e2e-pipeline.ps1` changes there and not before.

The matches on tool-result text (`outside this task's worktree`, `user denied`, `available checks: lint, unit`) are model text and do not change. `fake-*.mjs` match model text and are unchanged, except in 6.C4: `fake-anthropic.mjs` reports whether the system text holds the sentence of §3.6 row 8, and a server that pins a whole system prompt gains that sentence.

`gui-smoke.mjs` (the real window over the DevTools protocol; it finds controls by their visible Chinese text):
- 6.U1: before the app's scripts run it stores `ade.locale` = its new option `--lang` (default `zh-CN`) in the window's local storage and reloads once, so the run does not depend on the machine's Windows languages and never shows the first-run strip. It writes what the real window reports as `navigator.languages` into its report (§4.2).
- A U milestone that rewords a zh-CN sentence the test looks for (the source pass of §7.1 does) changes the test in the same step.
- 6.J: every text it looks for is taken from the catalog of `--lang` by key (it reads `src/i18n/locales/<lang>.json` and `src/i18n/format.ts`; no display sentence is typed in the test). One new step opens Settings → 语言, switches to English, checks that the approval card's reason and the status bar changed without a reload, reads with `CSS.getPlatformFontsForNode` which fonts drew the tab in each language of `LOCALES` (§5.1), and switches back; what it reads from events and the audit log are codes. A second run with `ADE_SYSTEM_LANGS=zh-Hans-CN|en-US` and no stored choice starts in 简体中文, and with `en-US|zh-Hans-CN` in English. It keeps using a debug build with `ADE_PRIVACY=0` (§8, row 14).

`docs/pipeline-spec.md` §3.1 ("a refusal returns `Err` in Chinese") and its check 32 ("the expected Chinese reasons") are superseded by this section.

**Revised 2026-12-25.** The tree has nine e2e scripts (the six above, `e2e-controls.ps1`, `e2e-runtimes.ps1` and `e2e-evidence.ps1`; the document-projects build adds `e2e-docs.ps1`) and `tests/conformance/`. 6.0 runs this section's search over all of them and lists every line that reads `.reason`, `.error`, `.detail`, `.errors` or `.warnings`, with the milestone that changes the field; `e2e-controls.ps1` already reads a code with a helper that takes both shapes (controls-spec T5). The table's milestones become: its 6.C1 rows stay in 6.C1, its 6.C2 row is 6.C2a, its 6.C3 rows are 6.C3b. `gui-smoke` runs once, in 6.J (S6§6.5's rule), so its 6.U1 step moves to 6.J with the others.

### 9.5 The baseline

**Each milestone runs its own tests; the whole baseline runs once, at the end (the owner's decision, 2026-12-25: "Yes, at the end"; it replaces the per-batch rule of the same day).** On this machine one whole baseline takes about an hour: cargo runs one build at a time, ade-core's tests alone take 16 to 35 minutes depending on memory, and a full layout gate in both languages takes about half an hour on the build server and about an hour locally. So the features are built first, and the whole baseline below runs once, after 6.J and 6.V, as the build's final baseline, on a machine with nothing else building or browsing. A break found there is fixed, and the whole baseline runs again until it is green. Where this section or §1.1, §10 or a Done-when says that a milestone "ends with the whole baseline", read it as this rule. (The per-batch text below is kept as the record of that rule; only its batches 1 to 3 are void.)
- **A milestone** ends with: for the core lane, the unit tests of the modules it touched (`cargo test -p ade-core <filter>`, with `--config profile.dev.package.ade-core.debug=0 --config profile.test.package.ade-core.debug=0` where memory is short; any such run compiles the whole crate, so a break anywhere shows at once) and the e2e scripts whose surfaces it changed; for the window lane, `npm test`, the typechecks, `npm run build`, and the layout gate for the views it changed in both languages (and the pseudo-language from 6.U5) at the three sizes; then the hidden-character scan. Its Done-when names these.
- **A batch** (void since the end-only rule: batches 1 to 3 run no whole baseline; batch 4's run, after 6.J and 6.V, is the one whole run) ended with the whole list below, run once for both lanes at the same point. A break found there was fixed before the next batch started. The batches followed the window lane, the critical path, with whatever core milestones were accepted by then:
  1. 6.0, 6.U0, 6.U1a, 6.U1b and 6.U1c;
  2. 6.U2 and 6.U3a to 6.U3c;
  3. 6.U4a to 6.U4c and 6.U5;
  4. 6.J and 6.V. This batch's run is the final baseline.
- The estimate of §1.1 and §0.8 counts one baseline run per milestone. Under the per-batch rule, the critical path was about 5 to 7 hours shorter: about 10 window milestones' full gate and suite runs became 3 checkpoint runs plus the final one. Under the end-only rule that replaced it, it is about 8 to 10 hours shorter: only the final run is left.

The whole baseline, all green, run from the project root (the same list as `docs/controls-spec.md` §9.4, plus this step's own):

```
cargo test -q -j 1                                              workspace: ade-core lib, ade-headless, secure-ade
npm --prefix agent-host run typecheck                           tsc --noEmit
npm run build                                                   tsc --noEmit (keys and parameters are checked here), then vite build
npm test                                                        the `test` script of package.json as it is in the tree, with tests/i18n.test.mjs and tests/i18n-scan.test.mjs added to it
powershell -File tests\e2e-fake-model.ps1 -Scratch <dir>
powershell -File tests\e2e-openai.ps1     -Scratch <dir>
powershell -File tests\e2e-memory.ps1     -Scratch <dir>
powershell -File tests\e2e-plan.ps1       -Scratch <dir>
powershell -File tests\e2e-pipeline.ps1   -Scratch <dir>
powershell -File tests\e2e-escapes.ps1    -Scratch <dir>
node tests/ui-layout.mjs --locales <per §6.6> --sizes 1280x720,1080x660        from 6.U5; it starts and stops its own dev server and browser
```

The `test` script is extended, never retyped: when this was revised it ran `tests/ui-state.test.mjs`, `tests/run-info.test.mjs` and `tests/ui-forms.test.mjs`, and it gains `tests/controls.test.mjs` with step 5. Plus whatever else the tree's baseline holds by then: `tests\e2e-controls.ps1` once step 5 is built, and `node tests/gui-smoke.mjs --scratch <dir>` (after `npx tauri build --debug --no-bundle`) where the tree's baseline runs it. Each script gets its own empty scratch folder and its own data folder: no C milestone is run on the owner's data (§3.5). The machine has 4 GB of memory: run them one at a time.

**The baseline from 2026-12-25 on.** The list above is the one of 2026-12-22. This build keeps the document-projects build's final baseline (its §6.5, as `docs/docproj-notes.md` records it when 6.0 starts): step 6's final baseline (S6§6.5: the workspace tests, the adapters' typechecks, `npm test`, `npm run build`, the e2e suites, `tests/conformance/run-all.ps1`, the layout gate, the crawl and `ui-keys`), `npm test` with `tests/docs.test.mjs`, `cargo test -q -j 1 --offline --workspace -- --test-threads=1`, `node tests/probe-docs.mjs`, `tests/e2e-docs.ps1`, and the hidden-character scan of `ade/` at 0. It adds its own: `tests/i18n.test.mjs` and `tests/i18n-scan.test.mjs` in `npm test` (from 6.0); the layout gate and `tests/ui-keys.mjs` for the languages that exist (§6.6), at 1080×660, 1280×720 and 1440×900, on the build server and then locally. `tests/gui-smoke.ps1`, the real window, runs once, in 6.J, as S6 and the document-projects build decided. Machine rules: one cargo build at a time (`-j 1 --offline`), one `npm run build` at a time, one browser locally, preview servers stopped after use.

---

## 10. Ordered implementation checklist

Re-cut on 2026-12-25 for the work that is left (§0.6). It replaces the checklist of 2026-12-22, whose steps live on where the sections below name them. Lanes, order across them and hours: §1.1.

**Rules for every milestone.**
- It edits only the files listed for it, in its lane (§1.1). The files more than one lane touches (`docs/i18n/notes.md`, `tests/i18n-baseline.json`, `README.md`, and `crates/ade-core/messages.json`, of which the window lane edits only `pending`, §3.2's addition) are edited in place, never written whole, and read again just before each edit; each lane deletes only its own baseline rows.
- **Its list holds every test that pins what it changes** (added on review, §0.7 F2). Before a milestone starts, `tests/` is searched for the name of each file it edits and for each selector, export and key it renames or removes; every test that pins such a line is on its list, and the milestone's notes name the search. The lists below were checked that way on 2026-12-25 and will have moved.
- It ends with the baseline of §9.5 green, for the views and languages that exist at that point. The layout gate and the crawl run on the build server first (the main workflow's rules for browser-heavy checks), then the last run is local. One cargo build at a time (`-j 1 --offline`); one `npm run build` at a time.
- A C milestone runs on scratch data folders only (§3.5).
- Text: every sentence it adds or moves becomes a key (zh-CN in the words of §7.1, and en) or a registry code; nothing is hard-coded, and no code is added for a case the types rule out. Every key a window milestone adds is listed in `docs/i18n/extraction.md` with the literal it replaces (the appendix tests accept the keys listed there, 6.U0). A text pinned by another step's appendix test that it rewords goes into that test's `REWORDED` with the reason, until 6.J.
- Its section of `docs/i18n/notes.md` says what was built, the deviations, the literals left per file, the keys and codes it added, and the hidden-character scan's result; the gatekeeper checks it before the lane's next milestone starts.

**6.P Preparation** (no lane; cut by §0.8 to what serves zh-CN and en and the mechanism. It waits for the owner's yes to Q4 of §11.2, and with it runs before the document-projects build ends, only between the running lanes' baselines or on the build server, never beside a cargo build or a browser check; without it, steps 1 to 3 and 5 run after the document-projects build and before 6.0, and step 4 runs beside 6.0 to 6.U1b, its review done before 6.U1c starts (§0.6.5, §0.8). New files only: `tests/i18n/*.mjs`, `tests/i18n/glossary.json`, `tests/i18n/samples.json`, `tests/i18n/elements.json`, `tests/i18n/lints.json`, `docs/i18n/**`. It reads the tree, and runs no build, test suite, browser or download. Every file it writes holds hidden and bidi characters only as escapes, and passes the hidden-character scan of `ade/` before it is saved.)
1. `tests/i18n/scan.mjs` (the window: §6.1's rules on the TypeScript parser, report only) and `tests/i18n/scan-core.mjs` (the core and the adapters: the lexer of §6.1's scope B, and the English sentences that reach a person, classed as §0.6.2 classes them), from the inventories' scripts (§0.6's sources; to be kept in `docs/i18n/archive/inventory/`: if they are lost before they are copied, they are written again by §0.6.2's method, about 2 more agent-hours, §0.8); `tests/i18n/count.mjs` (the catalog, registry and appendix counts, and the partition of §0.6.4); `tests/i18n/terms.mjs` (the most frequent Han sequences that no glossary row covers, §7.1; added on review of the cut, CUT-14). Each writes its report into `docs/i18n/inventory.md`.
2. `tests/i18n/context.mjs`, which writes `docs/i18n/context.md` (§7.2, with each key rendered in zh-CN and en, its element kind and its frames); `tests/i18n/samples.json` (a sample per UI parameter, from the mock and the scene galleries; §0.7 TL-14) and `tests/i18n/elements.json` (the element kind of every key without a suffix, from its call sites; TL-10); `tests/i18n/lints.json`, the lint tables of §6.2 as data, with the entries of zh-CN, en and the fixture language (TL-18). (`tests/i18n/staged.mjs` went with the cut, §0.8.)
3. The glossary: `docs/i18n/glossary.md` and `tests/i18n/glossary.json`, from §7.1 and §7.5 (with the rows and notes added on review: the three concepts of 轮 and 回合, the concepts with two words, the UI names, the word-per-row rule), with the retired source words and Q5's and Q6's answers (or their defaults); the zh-CN and en columns read by a pass that did not write them.
4. **The source pass** (§7.5, §0.7 TL-3): every key of the catalogs and every entry of the document-projects appendices that the glossary rows, Q5, Q6 and the en review reword (about 80 to 120: among them the keys of §0.7 TL-1 and TL-2, the four keys of TL-5 that insert a label into a sentence, the about 21 en texts of TL-6, the counts outside a plural of TL-7, the `%` and time keys of TL-8 and TL-9, and the `{when}` keys of §2.10's addition), into `docs/i18n/reword.json` (key; the zh-CN and en texts it was made from; new zh-CN, new en, concept, reason; §7.5, CUT-08), with a text review of en; reviewed by a pass that did not write it, in `docs/i18n/review-source.md`. It needs step 3's glossary, and nothing reads its output before 6.U1c. (The staged ja, ko and es catalogs and word lists that followed it went with the cut, §0.8.)
5. `docs/i18n/registry-merge.md`: every row of Appendix A against the registry and the document-projects Appendix A (the same name; another name, which; converted by that build, which; still to add), with zh-CN in the glossary's words (step 3: §7.1's source words and §3.2's sentence rules, as Appendix A's notes ask) and en for every row still to add. It needs step 3, not step 4: Appendix A's rows are new text, which the source pass over existing keys does not cover.
6. Optional: key drafts, `docs/i18n/extract/<file>.md`, for the files that no milestone above a cut line of the running builds or of the document-projects build edits: Run.tsx, runinfo.ts, decide.ts, Pipeline.tsx, Compare.tsx, Inspector.tsx, Overlays.tsx, App.tsx, util.tsx, agents.tsx, providers.ts, Providers.tsx, rules.ts, ui.tsx (1,273 of the 2,048 literals). Each draft is checked against its file again in the milestone that applies it.
- **Done when:** before 6.0, the tools of step 1 run on the tree and their reports are in `docs/i18n/inventory.md`, step 2's `docs/i18n/context.md`, `tests/i18n/samples.json`, `tests/i18n/elements.json` and `tests/i18n/lints.json` exist (named on review of the cut, CUT-14), the glossary's zh-CN and en columns have had their review, the registry draft has every Appendix A row, and the hidden-character scan of `ade/` reports 0; before 6.U1c, `docs/i18n/reword.json` has had its review and the scan reports 0 again.

**6.0 Contract and inventory** (starts when 6.P's before-6.0 Done-when holds: with the owner's yes to Q4, when the document-projects build's MD.7 and WD.5 are accepted; without it, about 6 hours later, §0.6.5; corrected on review of the cut, CUT-14; two halves side by side)
- Core half (core lane: `crates/ade-core/messages.json`, `crates/ade-core/src/msg.rs` (the registry's new fields, read in debug builds), `docs/i18n/registry-merge.md` (step 7), `docs/i18n/notes.md`):
7. The scans of 6.P rerun on the tree; `docs/i18n/registry-merge.md` brought up to date with what the document-projects build converted.
8. `messages.json`: every code still to add, with its arguments and kinds, `sample` where the name is not enough, `nest` for every `msg` argument, in `core` and in `pending.added` with its zh-CN and en text from `docs/i18n/registry-merge.md` (§3.2's addition, §0.7 F3: so §9.5 stays green until 6.U0 gives the codes their keys); each of the 27 codes without an emitter named for the milestone that emits it, or `retired`; for every condition with two built codes, the one new sites use (§3.7's addition), recorded in the notes.
- Window half (window lane: `tests/i18n-scan.test.mjs`, `tests/i18n.test.mjs`, `tests/i18n-allow.json`, `tests/i18n-baseline.json` (empty), `tests/i18n/elements.json` (step 9), `package.json` (the `test` script), `docs/i18n/notes.md`):
9. `tests/i18n-scan.test.mjs` from the two scan scripts: rules S1 to S6 over both scopes (with S4's case functions and S5's joins of §6.1's additions), the fixture lines, the Rust skip self-test; run as an inventory (it prints its counts and never fails). The rerun lists every format and join line of the files §0.6.2 calls at zero, for 6.U2 (§0.7 F6), and brings `tests/i18n/elements.json` up to date.
10. `tests/i18n.test.mjs` as a stub: the registry parses, every code matches `^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,3}$`, every argument has a sample, every `nest` entry names a code. Both files join the `test` script as it is. (The build server's font probe of §0.7 F16, `tests/i18n/font-probe.mjs`, went with the cut, §0.8.)
- **Done when:** the merged registry passes the stub and `every_call_matches_the_registry`; the inventory's counts are in the notes; §9.5 is green.

**6.U0 Receiving side** (window lane: `src/api.ts`, `src/state.ts` (the core text fields only), `src/i18n/{core,make,react,types}.ts(x)`, `src/i18n/locales/{zh-CN,en}.json`, `src/i18n/params.ts`, `src/ids.ts` (new: stages, built-in roles, suggested checks), `src/ui.tsx` (`Boundary`), the views that draw a core text or a caught error, on those lines only (App.tsx, Inspector.tsx, Task.tsx, Pipeline.tsx, Run.tsx, Compare.tsx, Changes.tsx, Home.tsx, Providers.tsx, Roles.tsx, Project.tsx, Memory.tsx, Plan.tsx, Agents.tsx, and, added on review, Approval.tsx (2 `String(e)`, 3 `onError` props), Overlays.tsx (1, 2), RuleCounts.tsx (1), Evidence.tsx (2 props) and EvidenceRules.tsx (2 props); §0.7 F2), `src/dev/mock.ts` (objects in those fields), `crates/ade-core/messages.json` (`pending` only, §3.2's addition), `tests/controls.test.mjs` (its check that the catalogs hold nothing beyond the appendices it reads also accepts the keys this build adds, which `docs/i18n/extraction.md` lists: the `core.*` keys of the merged registry from here, each later milestone's keys as it adds them; from 6.U4c `no key is unused` catches a stray key), `docs/i18n/extraction.md`, `tests/ui-state.test.mjs` (it pins these lines at 789, 866, 1372 and 1517), `tests/runtimes.test.mjs` (322: `onError(err(named(e)))`), `tests/run-info.test.mjs` (858, 867, 1107), `tests/i18n.test.mjs`)
11. `api.ts`: every core text field `CoreText` (§2.7), the document-projects build's fields included; `CoreText` read as an object, a code form or an old sentence (§3.5's addition); `MsgText` (§2.6), which marks an old sentence `lang="zh-CN"`.
12. Every place that draws a core text draws it through `msg()` or `MsgText` (among them Inspector.tsx:301 and 352, Task.tsx:634, Pipeline.tsx:666, Run.tsx:1324, Compare.tsx's notes, App.tsx:401, and state.ts:489 and 572, which become descriptors); `err()` at the 44 `String(e)` sites; `onError: (e: unknown) => void` on the 46 props; `Boundary` around the sidebar, the main view, the inspector and each overlay, with `app.view_failed.title` and `common.retry.btn`.
13. `RenderCtx` gets `stageName` and the runtime's name (§3.2's addition); built-in roles, stages and suggested checks are named by id through the exact maps of `src/ids.ts` (`role.<id>.name` and `.summary` for the seven built-in roles, `stage.<kind>.name`, `checks.suggested.<id>`); make.ts's fallback chain is removed.
14. Every `core.*` key of the merged registry (and of its pending codes) in zh-CN (Appendix A in the glossary's words, as the registry draft of 6.P step 5 has it) and en; their arguments come from the registry, not from `PARAMS` (§2.2). Each code's `pending.added` entry is deleted in the same commit as its keys, so the argument check covers it from here (§3.2's addition).
- Tests: §9.2 items 7 and 8 for the registry and core messages, with a code form and an old sentence; a walk over every view of the mock with every core text field sent as an object, as a code form and as a sentence finds no `[object Object]` and no failed render.
- **Done when:** that walk is clean; §9.5 is green; the layout gate for the views it touched, zh-CN and en, three sizes.

**6.U1a Formatting, rich text, the key gallery** (window lane: `src/i18n/**`, `src/main.tsx` (the `?gallery=keys` route), `src/dev/keys-gallery.tsx` (new), `src/dev/{controls,evidence,runtimes}-gallery.tsx` and the document-projects build's docs gallery (their `galleryLocale()`), `src/dev/mock.ts` (its `?lang=` line), `tests/lib/say.mjs` (new), `tests/i18n.test.mjs`, `tests/i18n-review.mjs` (new), `tests/i18n-review/`, `tests/controls.test.mjs` (the ban on tags lifted at 892, and select by a declared value allowed beside the presence test at 897 and 1048; the zh-CN cells of 646-690; lines as of 14:15), `tests/i18n-baseline.json`, `tests/i18n-allow.json` (the lints' known failures, step 16), the catalogs, `params.ts`)
15. `fmt.ts`: `decimal`, `ago`, `clock`, `stamp`, `ahead`, `day`, `dayFull`, `month`, `weekStart`, `and`, `or`, `money`, `languageName`, `now`, regions (§2.5), zh-CN's `unitGap` U+00A0; §2.5's table in `tests/i18n.test.mjs` with the zh-CN and en columns and the `en-GB` region, keyed by id, a column running when its id is a row of `LOCALES` (§0.7 F2); `format.ts`: the `list`, `and`, `or` and time formats, tags and slots; `T` and `Keys` (§2.6); `ParamKind`'s `list`, `slot`, `count`, `int`, `time` and select values, `SlotNames`, `FRAMES` (§2.2's addition); `fold` (§4.4); `key.*` keys for every id `keys()` knows; the shared keys of §2.3 rule 4 (`common.*`), `sep.dot`, `time.just_now`.
16. `samples.ts` (from 6.P's `samples.json`), `pseudo.ts` by §6.3's rule (40 % longer, 100 % when the English text is 10 characters or fewer; corrected on review of the cut, CUT-04), one development-only `devLocale()` used by every gallery and the mock (§0.7 F9), the key gallery (§6.5's addition), `tests/i18n-review.mjs` with empty review files, `tests/lib/say.mjs` (`say(lang, key, params)` on `make.ts`, §6.4's addition, F1), the lints of §6.2's addition reading `tests/i18n/lints.json`, the text tables' test for zh-CN and en (§9.2's addition, F4). The lints start with a row of `tests/i18n-allow.json` for every key today's catalogs make them fail (ASCII quotes, `{n}%`, a count outside a plural, a preposition before a time: en.json:84, 309, 628, 633, 652, 750 and 844 among them), each row naming the milestone that removes it: 6.U1c for a key `reword.json` rewords, else the milestone that applies an entry together with the value it needs (§7.5's addition). So §9.5 stays green before the rewordings land, and no such row is left when 6.J ends (added on review of the cut, CUT-08).
17. The rows of `tests/i18n-baseline.json` for `src/` and `index.html`: the ratchet is on for the window from here.
- **Done when:** §9.2 items 1 to 4, 6, 9 and 13 pass, and 10 with the rows of step 16; the key gallery shows every key and code of each area in zh-CN, en and the pseudo-language, and each scene gallery shows `en-XA` when asked; §9.5 is green.

**6.U1b The language choice** (window lane: `src/i18n/{locales,react}.ts(x)`, `src/main.tsx` (boot), `index.html`, `src/App.tsx` (the provider's users, the settings value `'language'`), `src/views/Overlays.tsx` (the language tab, the settings tab labels, the palette command), `src/views/Home.tsx` (the strip), `src/styles.css` (§5.1 only), `src/runtimes.css` (the capitals), `src/api.ts` (`systemLanguages`), `src/dev/mock.ts` (`system_languages`, `syslang`, `navlang`), `tests/i18n.test.mjs`, `tests/ui-state.test.mjs`, `tests/controls.test.mjs` (its locale-list test, 846-862, imports `shownLocale` at 28 and pins it: rewritten to `LOCALES` and `detect`, with its `IDS` and `CORRECTED` read from `LOCALES`, so its pin of `['zh-CN', 'en']` and its refusals of `ja` go, which was 6.L's before the cut; §0.7 F2), `tests/ui-layout.mjs` (the views `firstrun` and `settingslang`))
18. `matchLocale`, `pickLocale`, `detect`, `regionFor`, `writeChoice`, and `LocaleStore` with `setItem` and `removeItem` (§4.1, §4.2); boot of §4.2, with `<html lang>` and `--quotes` set before the first paint; `setChoice` and the switch of §2.8; `shownLocale` removed; the rows' `poor` and `probe` removed (§2.1's addition); the header comment of `locales.ts` (lines 3 to 5: "step 6 adds ja, ko and es as three more imports and three more rows") rewritten to say that a later language is one file and one row (§1.3; review of the cut, CUT-09).
19. The language tab, the first-run strip and the palette command (§4.3); the labels of the settings tab list keyed with the language tab (`settings.tab.<id>.tab`, §4.3's addition, §0.7 TL-15); `spellcheck="false"` and the `lang="en"` placeholder in `index.html`. The other literals of these files wait for 6.U3a.
20. `styles.css`: §5.1 (the alias, the `[lang]` default, the `:lang(zh)` rule, the body rule, the quote rule as `quotes: var(--quotes)`; no `uppercase`, and no letter spacing for it, on `.io-label`, `.hud-title` and `.rt-sec h3`); the CSS assertions of §9.2 over every stylesheet (F14). (`fontprobe.ts`, its mark and its notice went with the cut, §0.8.)
- **Done when:** §9.2 items 5 and 12 and the CSS assertions pass; switching between zh-CN and en at run time changes every keyed text without a reload; the mock's `syslang` and `navlang` give the first-run results of §9.2 item 5; §9.5 is green.

**6.U1c The gates in every language** (added on review, §0.7 F1 and TL-3; window lane, right after 6.U1b, once 6.P's source pass has had its review: `tests/ui-layout.mjs`, `tests/ui-keys.mjs`, `tests/lib/**`, `tests/i18n-scan.test.mjs` (the rule over the gates), the views and `src/dev/mock.ts` where a check needs a `data-*` hook (those attributes only), the catalogs and every test that pins a key `docs/i18n/reword.json` rewords (the appendix tests' `REWORDED` lists in `tests/controls.test.mjs`, `tests/evidence.test.mjs` and `tests/docs.test.mjs`; controls.test.mjs:982 among the lines; and any other test that asserts a reworded text, such as runtimes.test.mjs:674 for `core.task.notice.quota`), `tests/i18n-allow.json` (the rows that name 6.U1c), `docs/i18n/extraction.md`)
- Every text matcher of `tests/ui-layout.mjs` and `tests/ui-keys.mjs` (about 110 zh-CN-or-en alternations, about 27 Chinese-only matchers and about 12 clicks by Chinese text in the first; ui-keys.mjs:68, 483 and their kin in the second) reads its text through `say(lang, key, params)` for the run's language, or finds its control by a `data-*` hook. No Han literal and no alternation of display text is left in the gates, and `tests/i18n-scan.test.mjs` fails one from here. A self-test runs three behaviour checks under `en-XA`.
- Then `docs/i18n/reword.json` is applied to the zh-CN and en catalogs in one commit, each key that another step's appendix test pins through that test's `REWORDED` with its reason (§7.5's addition); the gates follow by key. An entry is applied only where both catalogs still hold the texts it was made from, and an entry that needs another kind of value waits for the milestone that changes what fills it (§7.5's addition); the allow rows that name 6.U1c are deleted with their keys (review of the cut, CUT-08).
- **Done when:** the gate's behaviour checks and `tests/ui-keys.mjs` pass in zh-CN, en and `en-XA` at three sizes (the layout findings of `en-XA` are 6.U5's); every key of `reword.json` but those that wait for another milestone (listed in the notes with it) reads its new text in both catalogs, and the appendix tests pass with their `REWORDED` entries; §9.2 item 10 passes with no allow row that names 6.U1c; §9.5 is green.

**6.U2 Descriptors** (window lane: `src/state.ts`, `src/runinfo.ts`, `src/ids.ts`, `src/util.tsx`, `src/agents.tsx`, `src/decide.ts`, `src/providers.ts`, `src/rules.ts`, `src/ui.tsx` (`NumField`, `Plain`, `Said`, `Revealed`), every view only where it calls a changed function, and, on their format and join lines only (§0.7 F6), `src/views/{Agents,Evidence,Controls,Facts}.tsx`, `src/controls.ts`, `src/evidence.ts`, `src/runtimes.ts`, `src/call.ts` and the document-projects build's views; the catalogs, `params.ts`, `tests/i18n-allow.json` (its rows that name 6.U2), `tests/run-info.test.mjs`, `tests/ui-state.test.mjs`, `tests/ui-forms.test.mjs`, `tests/runtimes.test.mjs` (`resetTime`, 618-632), `tests/i18n.test.mjs`)
21. §2.7 for `state.ts` (the unions and notes; `STATE_LABEL` gone; host notes as `HostMsg` under their label; the working line by `action.<class>.doing`, `app_tool.<id>.doing` and `task.working.generic`, with `task.working.tool` deleted, §0.7 TL-4) and its rendering in Task.tsx, Home.tsx, Overlays.tsx and Chrome.tsx; the format and join lines of the files §0.6.2 calls at zero: `{x, and}` for Agents.tsx's `Intl.ListFormat`, a `time` parameter for Evidence.tsx's `toLocaleTimeString`, `fmt.ahead` for `resetTime` (its tests rewritten to §2.5's cells), `fmt.money` for Controls.tsx's currency, `fold` for runtimes.ts's search, `// not text:` on the SVG `toFixed` lines, `joinFacts` for every ` · ` join (Facts.tsx, call.ts, Controls.tsx, runinfo.ts, Pipeline.tsx; S5's addition, F15); `runinfo.ts` (the table of §2.7; `Named` becomes `Txt`; `amountParts` gone; `taskTitle` in the four places that show a task's name) and its callers; `decide.ts` and `rules.ts` (their sentences as descriptors); the entries of `reword.json` that wait for these call sites (`{x, percent}` with a share from 0 to 1, `{x, ahead}` with a time), each in the commit that changes what fills it, and their allow rows deleted (§7.5's addition; review of the cut, CUT-08).
22. `src/ids.ts` complete (every exact table that is left: presets, states, model hints, check suggestions); `util.tsx` (`META` gone in favour of `call.ts`'s names; `elapsed`, `ago`, `clock`, `span` gone, `fmt` at their call sites), `agents.tsx`, `providers.ts` (§2.7); `NumField` with `fmt.decimal`; `Plain` and `Said` in `ui.tsx`; one `Revealed` in `ui.tsx` for the four copies of the hidden-characters sentence (§0.6.2).
23. Group 8 closed: `Missing`, `Blocker`, `Current`, the notes, the handoff split, the adopt bar, `differs`, the keys of `fileStages`, React keys taken from text (Plan.tsx, Providers.tsx, Home.tsx, Compare.tsx), `PREVIEW_GOAL`; and the 71 punctuation joins that join translated text (S5).
- **Done when:** §9.2 item 14 and run-info's descriptor assertions pass; a walk over the state finds no CJK text when the events hold none; §9.5 is green.

**6.U3 Extraction: shell, home, task, project, settings** (window lane, three parts, each with its files, the catalogs, `params.ts`, `samples.ts`, `tests/i18n-baseline.json` (its rows deleted), `docs/i18n/extraction.md`, and the tests that look for its texts; part a also `src/shortcut.ts` (new: the logic of §4.4 item 3's helper) and its tests in `tests/ui-forms.test.mjs`)
24. a: App.tsx, Chrome.tsx, Overlays.tsx, Inspector.tsx, ui.tsx. b: Home.tsx, Task.tsx, Approval.tsx, call.ts. c: Project.tsx, Memory.tsx, Roles.tsx, Providers.tsx (with what the document-projects build left in them). One file at a time, by §2.10: keys in zh-CN (in the words of §7.1, each change recorded in `docs/i18n/extraction.md`; 6.P's drafts where they exist) and en, `PARAMS` rows, samples, `T` for rich sentences, text attributes. After each file its baseline row is deleted and the scan is green.
25. The input rules of §4.4 in these files: separators, the shortcut helper of item 3, search with `fold` and the English label, no `maxLength` cut and no `slice` of a name. The helper's tests, with the events Windows sends (added on review of the cut, CUT-09; `docs/hardwiring-audit.md` OU-09 asked for a Japanese and a Korean input method before the cut): a key pressed while Microsoft Pinyin, the zh-Hans-CN default, composes (`isComposing`, `keyCode` 229) fires no shortcut; AltGr+N (Ctrl+Alt+N) does not fire Ctrl+N; Ctrl+K fires on a layout that moves the K and, by `e.code`, on one whose K key types a Cyrillic letter.
- **Done when** (each part): its files have no baseline row and no literal; the layout gate for its views in zh-CN and en at three sizes, and `tests/ui-keys.mjs` for them in both; §9.5 is green.

**6.U4 Extraction: pipeline, run, compare, plan** (window lane, three parts as in 6.U3)
26. a: Pipeline.tsx, Compare.tsx. b: Run.tsx. c: Plan.tsx (dates through `fmt`, `textW` by a canvas, §5.4), `styles.css` (text only: the `content` rule, the quote rule, the rename of `.cn-line.zh`, which `tests/ui-state.test.mjs:648` pins as `.cn-line.bad:not(.zh)`, so that test is on c's list; §0.7 F2), `src/dev/mock.ts` (its stand-ins for core sentences send the registry's codes with its samples; its user content picked by `lang`, with the English set, §2.10's addition, F18), the document-projects build's export call (a label for every value it writes, §0.6.3's addition, F20).
27. After c: `no key is unused` (with the registry families and the entry files' `name_key`, §2.3's addition, F22) and `the mock speaks the registry` are on; no `src/` row is left in the baseline; zh-CN and en are complete.
- **Done when:** as 6.U3, and the scan reports zero for `src/`.

**6.U5 Flexible layout** (window lane: `src/styles.css` and the other stylesheets, `src/layout.ts`, `src/ui.tsx` (`Clip`), views where markup must change, `src/dev/mock.ts` (hooks), `tests/ui-layout.mjs`, `tests/lib/layout-audit.mjs`, `tests/ui-keys.mjs`, `tests/ui-state.test.mjs` (the weight-token rule), the catalogs (`.short` keys))
28. `Clip`; the additions of §6.4 to the layout gate (`--locales`, the `truncated` and `small` rules for catalog text, the rendered-font check, the new views, the kind `wrapped`, the check that `lang` took effect), each rule with a self-test fixture; `tests/ui-keys.mjs` takes the same `--locales`. (The staged development languages `ja-XS`, `ko-XS` and `es-XS` went with the cut, §0.8.)
29. §5.4 row by row (with the rows added on review) and §5.5, R8 for every segmented control, the weight tokens of §5.1's addition (TL-13), for the views built since 2026-12-22 too, until `node tests/ui-layout.mjs --locales zh-CN,en,en-XA --sizes 1080x660,1280x720,1440x900` reports nothing, on the build server, and then locally; the zh-CN pictures compared with those in `docs/ui/` show no regression but the weight change, which goes to the owner as before-and-after pictures; the keys over budget (§5.3's state) reworded or shortened.
- **Done when:** those runs are clean; §9.5 is green.

**6.C0 Machinery, model text, git** (core lane, beside 6.U0; no wire shape changes: `crates/ade-core/src/msg.rs`, `crates/ade-core/messages.json` (not `pending`, which 6.C0 leaves alone: its codes are in `core` already, §3.2's addition, §0.7 F3), `crates/ade-core/src/{lib,runs,changes,plan}.rs` (the RPC functions' types and §3.6's rows 1 to 4 only), `crates/ade-core/src/gitsafe.rs` (`LC_ALL=C`), `crates/ade-core/src/action.rs` (labels), `src-tauri/src/main.rs` and `src-tauri/Cargo.toml` (`system_languages`), the fakes and e2e lines that match the model text of rows 1 to 4, `docs/i18n/notes.md`)
30. `msg.rs`: `Repr` (a code form first, then `legacy.text`; §3.1's addition), `Msg::legacy`, `ModelText`, the argument-kind check in debug builds, `every_call_matches_the_registry` with the rule against sentence arguments (kind `id` excepted) and the `nest` check.
31. `ModelText` on the RPC functions; §3.6's rows 1 to 4 (row 1 with `FileChange.note`, a new optional field); `plan::Invalid` where the document-projects build did not already give plan validation its two texts.
32. `LC_ALL=C` (§3.8's gitsafe row); `LABEL_LANGS` replaced (§4.5's addition); `system_languages` with its debug injection (§4.2), returning the merged list (the display list of §0.7 TL-17 went with the cut, §4.2's addition), registered before 6.U1b calls it.
33. The core's rows of the scan read in inventory mode; the 28 flattenings listed in the notes, each with the milestone that removes it.
- **Done when:** `legacy_strings_load` (with a code-form case), `args_round_trip`, `display_is_language_free`, the three debug checks, `git_speaks_c`, `language_tags_are_filtered` and `injected_lists_go_through_the_filter` pass; no event or command changed shape; §9.5 is green.

**6.C1 Events, policy, host** (core lane, after 6.U0: `policy.rs`, `lib.rs` (the events, `permission_request` and the doubt, `respond_permission`'s sealed reason, `on_host_exit`, `start_adapter`), `outside.rs`, `host.rs` and `msg.rs` (`HOST_CODES`; host.rs's catalog test reads every file of `src/i18n/locales/`, not exactly zh-CN and en, host.rs:826; §0.7 F4), `adapters/**` (their fixed messages), `gateway.rs` (`NetEvent`), `pipeline.rs` (`AutoDenied` only), `runs.rs` (`activity`, `RunStore::open`), `messages.json` (`pending.added`), `tests/adapter-framing.test.mjs`, the e2e scripts that read these fields)
34. §3.8's rows for policy.rs and lib.rs: `Decision::{Deny(Msg, String), Ask(Msg)}`; `escalate` as `policy.unattended { reason }` and `policy.tainted { reason }`, the doubt as `policy.ask.both { first, second }` (defect 1 of §0.6.2); the flattenings of these files gone; `TaskState.detail` as `task.exit`; `RunActivity.msg`; the `NetEvent` reasons; `AutoDenied.reason`; the adapters' fixed messages as host codes with arguments (a runtime's own text stays the agent's words); `outside.rs`'s two sentences; `task.start.job` from `start_adapter`; the one-time copy of the run records (§3.5). A `String` that still arrives from a file converted later is wrapped with `Msg::legacy` and marked `// 6.C3`.
35. The e2e lines of §9.4 for 6.C1, and every line of the newer scripts that reads one of these fields as text; then the core's rows of `tests/i18n-baseline.json`: the ratchet is on for the core.
- **Done when:** `ask_reasons_nest`, `audit_reasons_are_messages`, `run_records_are_copied_once`, `host_codes_match_the_registry` and `adapter_messages_are_host_codes` pass; a headless run and the mock agree on every code it sends; §9.5 is green.

**6.C2 Command errors and validators** (core lane)
- a (`lib.rs` (public methods, `Core::start`), `providers.rs`, `roles.rs` (`validate`), `controls.rs` (`check_questions`), `manifest.rs`, `memory.rs` (not `suggest_checks`, not `has_url`), `plan.rs` (what the document-projects build left), `gateway.rs` (`fetch_models`, `Route::new`), `audit.rs`, `taskctl.rs`, `approval.rs`, `checks.rs`, `job.rs`, `bin/ade-headless.rs`, `src-tauri/src/main.rs` (the commands, the start dialog), `src-tauri/build.rs` (the dialog's texts from the catalogs), `tests/e2e-plan.ps1`):
36. Every public method and the 37 `String` commands return `Res<_>` (§3.4); `Core::start` returns `Res`; `TaskPreview.refused` is a `Msg`; `VerifyReport.problem: Option<Msg>`; `check_questions` returns `ModelText` and the user sees `policy.question_malformed`; ade-headless prints objects and `Display`; the start-failure dialog of §3.4's addition (Q3); the flattenings of these files gone; where a function receives a `String` from a file of 6.C3, `Msg::legacy` marked `// 6.C3`.
- b (`runtimes.rs`, `action.rs`, `evidence.rs` (its diagnostics only), `lib.rs` (emitting `evidence.rules.invalid` and `.fallback`), `messages.json` (`pending.added`)):
37. The diagnostics of runtime entries, tool maps and the evidence rules file as codes with arguments, nested in `runtime.entry_invalid`, `runtime.map_invalid`, `evidence.rules.invalid` and `evidence.rules.fallback` (Q2's default), the last two now emitted. Then (`msg.rs` too; §6.1's addition, §0.7 F11): every argument that holds foreign text gets the registry kind `foreign`, which `msg!` takes only as a `Foreign` value, built only where foreign text enters the core; the no-sentence-argument rule skips `#[cfg(test)]` items. After it, an English sentence of the core cannot reach a person through `detail`.
- **Done when:** `core_start_errors_are_messages`, `problems_are_messages`, `rpc_errors_are_model_text`, `foreign_text_only_from_outside` (b) and the existing tests, asserting codes, pass; `e2e-plan.ps1` by §9.4; a test of `src-tauri/build.rs`'s catalog reader (a function the build script and a `secure-ade` test share), run over a scratch folder that holds a third catalog, `fr-XC.json` (the fixture of §6.2), finds its `start.*` and `shell.*` texts emitted, and the dialog picks it for the display language `fr-FR` with no shell change (a; review of the cut, CUT-10); §9.5 is green.

**6.C3 Pipeline, runs, worktrees, git** (core lane)
- a (`gitsafe.rs` (`Res<_>`), `worktree.rs`, `changes.rs`); b (`pipeline.rs`, `runs.rs`, `policy.rs` (a marked call), `tests/e2e-pipeline.ps1`):
38. As §3.8's rows: `git.failed`; every worktree function `Res<_>`, `sensitive -> Option<Msg>`, `ApplyError`, `conflicts` on git's own stderr, `config_changed` without a pretend name; `Changes.reason`; `StageKind::zh` gone; `Rejected`, `Why`, `FlagKind`, `ApplyConflict.refused`; the preflight lists as `Vec<Msg>`, the lane an argument; `Compare.notes`; limits as arguments; `stage_request` names a stage task by kind id.
39. Every `// 6.C3` mark is gone; no `Msg::legacy(` and no `Msg` `to_string()` outside `msg.rs`, `main.rs`'s setup and ade-headless.
- **Done when:** §9.1's tests for gitsafe, worktree, changes, pipeline and runs pass; `e2e-pipeline.ps1` by §9.4; §9.5 is green.

**6.C4 Names, limits, shell** (core lane, after 6.U2: `roles.rs` (`builtin`, limits), `memory.rs` (`suggest_checks`, `has_url`), `lib.rs` (`Status.limits`, `write_handoff`, `resolve_project`), `runs.rs` (`run_handoff`), `manifest.rs`, `providers.rs` (limits), `prompt.rs` (rows 5 to 8 of §3.6), `changerec.rs` (the export's value labels) and the code that fills `office.revision_author` (§0.7 F20), `tests/fake-anthropic.mjs` and every fake that pins the system text, `tests/e2e-fake-model.ps1`, `src-tauri/src/main.rs` (the two switches))
40. §8.1 and §8.2; §3.6's rows 5 to 8 in `prompt.rs`; the seven built-in roles in English (the document-projects build's two included); `suggest_checks` with `name = id`; the path as the fallback project name; `ADE_PRIVACY` and `ADE_ADAPTERS` in debug builds only (§8 row 14). Added on review (§0.7 F20): `office.revision_author`'s `{role}` as Q7 of §11.2 decides (default: a custom role's own name, which is the user's text, and a built-in role's id, `doc-editor (Secure ADE)`, which is data in every language, as a suggested check's name is, §3.4), so no English role name lands in the owner's Chinese documents; `change_export` takes a label for every enumerated value it writes, as it does for its headers.
41. The language-independence tests of §9.1 on; no core or adapter row left in the baseline.
- **Done when:** those tests and `status_reports_limits`, `builtins_are_valid`, `suggested_checks_are_named_by_id`, `has_url_ends_at_cjk_and_latin_marks`, `handoff_has_fields` pass; §9.5 is green.

**6.C5 Text tables keyed by language** (added on review, §0.7 F4; cut by §0.8 to the mechanism; core lane, after 6.C4, and after M6.5 if that is built (§0.6.5); before 6.J: `crates/ade-core/src/evidence.rs` (`Phrases`, the quote marks and sentence ends), `crates/ade-core/evidence-rules.json` (`text`, `stub.zh`, `todo.marker`), `project-mode.json` (its word lists; `text_code_pages` stays `[936]`), `crates/ade-core/src/pmode.rs` and `crates/ade-core/src/office/text.rs` (their tests of the code pages' order only), `tests/fixtures/evidence-corpus/**` (a made-up tag's entry for the test), `docs/i18n/notes.md`)
- `Phrases` becomes a map from any well-formed language tag to its phrases, each entry saying whether it matches as whole words or as phrases, as labels do from 6.C0; the quote marks and sentence ends move into the `text` tables as data; today's zh and en words become the entries for their tags, unchanged, and so do `project-mode.json`'s word lists; `text_code_pages` stays `[936]`, under §8 row 28's rule that a multi-byte page stands before a single-byte one and the system's page last if at all (corrected on review of the cut, CUT-05).
- A made-up third tag (the fixture's `fr-XC`, §6.2) with a few words loads and matches with no Rust change; step 6's precision samples for zh and en and their limits hold as they are.
- **Done when:** `text_tables_hold_every_tag`, `phrases_match_by_entry` and `code_pages_put_multibyte_first` (§9.1's addition) pass, step 6's precision tests pass unchanged; the window's text-tables test (§9.2's addition) passes; §9.5 is green. (Before the cut this milestone also put in the ja, ko and es word lists, code pages 932 and 949 and their precision samples; they went with those languages.)

**6.T Translation lane** — **Dropped (§0.8).**
42. Dropped with ja, ko and es. There is nothing to translate beside the build: the en text of a key is written with its zh-CN text by the milestone that adds it (§7.2), and read again in 6.J (§7.3). The mock's English sample set stays with 6.U4c.

**6.T2 Translation after integration** — **Dropped (§0.8)**, with the lane it fed (§0.7 F7). The keys 6.U5 and 6.J add or change, the zh-CN and en reviewers' fixes among them, are written in both languages where they are made. Each is accepted by a pass that did not write it (§7.3): 6.U5's by 6.J's reviewers, each reviewer's fixes by the other reviewer pass (6.J step 47), and whatever changes after the reviews by the pass of 6.V step 51 (added on review of the cut, CUT-15).

**6.J Integration** (after 6.U5, 6.C4 and 6.C5; both lanes, each on its own files: `src/**`, `tests/**`, `crates/ade-core/messages.json` (`pending`), `crates/ade-core/messages.lock.json`, `docs/i18n/**`, `docs/ui/**`)
43. Every code still in `pending` gets its zh-CN and en text (a removed one loses its keys); by §3.2's addition none should be left, since each entry goes with the next window milestone, so this step checks that `pending` is empty; `messages.lock.json` is written; the tests require the empty `pending` and the lock. The window reads `status.limits` and its copies are deleted (§8 row 5; runinfo.ts and Pipeline.tsx, §0.6.2); Roles.tsx, Project.tsx and Run.tsx use the limits. The mock reads the scaffold words from the core's `evidence-rules.json` and its copy `EV_SCAFFOLD` is deleted (§8 row 28; formerly 6.L's). The reducer drops the old `text` and `message` fields and the `host_old` note.
44. The baseline file and its reader are deleted: the scan requires zero. The four regex guards of controls.test.mjs and evidence.test.mjs go. The appendix tests keep their key-set and parameter checks and give their text checks to the review pins (§0.6.1).
45. `tests/gui-smoke.mjs` takes its texts from the catalog of `--lang`, and gains the language switch, the font read and the two runs with injected Windows lists (§9.4); `tests/gui-smoke.ps1` runs once, here, and reports what the real window gives as `navigator.languages` (§4.2). `node tests/i18n/terms.mjs` (6.P step 1): every frequent word becomes a glossary row or is noted as ordinary; the context file is generated again.
46. The app run for real (a debug build with `ADE_DATA_DIR` on a scratch folder and a fake model service): a task with a denied write and an approval, an unattended stage with an automatic denial (defect 1), a pipeline run to a decision, a refused apply, a document task; every reason, activity line and toast reads in 简体中文 and in English, and switching the language mid-run changes them all. One more task with a goal written in English in the Chinese window, and, where the owner can use a real model, the same with a real model: what the agent writes for the user is in the language of the goal (§3.6 row 8); a fake model cannot show that, so the fake run only shows that the sentence is in the prompt. Pictures of the base views in both languages.
47. The reviewer passes of §7.3 for zh-CN and for en, side by side, each by a pass that did not write that catalog, over the key gallery and every view at the three sizes; `docs/i18n/review-zh-CN.md`, `review-en.md`; every key accepted, so the pins are complete for both: a reviewer's own fixes are accepted by the other reviewer pass, which did not write them, because the security set fails the test from here while one of its keys is not accepted (§6.2; review of the cut, CUT-15). (They may run per area as each U milestone lands, §7.5's addition; their fixes are made here, in both catalogs.)
- **Done when:** those; `node tests/ui-layout.mjs --locales zh-CN,en --sizes 1080x660,1280x720,1440x900` is clean on the build server and then locally, with `fonts: ok`; no row of `tests/i18n-allow.json` that names a milestone is left (6.U1a step 16); §9.5 is green.

**6.L Japanese, Korean, Spanish** — **Dropped (§0.8).** Its one change that did not concern those languages moves to 6.U1b: `tests/controls.test.mjs` reads its `IDS` and `CORRECTED` from `LOCALES`, so its pin of `['zh-CN', 'en']` and its refusals of `ja` go (§0.7 F2), and a third language changes no test.
48. Dropped with 6.L.
49. Dropped with 6.L.

**6.V Per-language visual pass** (window lane, after 6.J: the stylesheets, views, the catalogs (rewordings and `.short` keys), `tests/i18n-review/` and `docs/i18n/review-<locale>.md` (step 51's acceptance; review of the cut, CUT-15), `docs/ui/i18n/**`, `README.md` (one section))
50. The layout findings of the zh-CN and en reviews fixed; the gate clean in zh-CN, en and `en-XA` at 1080×660, 1280×720 and 1440×900 on the build server, and the crawl in zh-CN and en there at 1080×660 and 1280×720 (about 11,000 states, about 3.5 hours; §6.5's addition, CUT-07); then the last run locally: every view, both languages, three sizes, with the font check (`fonts: ok`).
51. The pictures and contact sheets of §6.5's addition (§0.7 TL-11, F17): `docs/ui/i18n/<locale>/<view>-1080.png`, `-1280.png` and `-1440.png` for the views `docs/ui` already pictures, and `docs/ui/i18n/sheets/<state>-<size>.png` for the named panel states, zh-CN and en side by side; the full matrix in the gate's `--out` folder, outside the project; the folder's size in the notes. A README section on languages (how to switch, what is never translated, how to add one by §1.3, which font Chinese needs, that data written by this build is not read by earlier builds). Then a pass that did not write them reads every key that needs review, those changed since 6.J's reviews (6.V's rewordings and `.short` keys) and any reviewer's fix left unaccepted, in the key gallery and the views that show them, and accepts them (§7.3; about 1 hour; review of the cut, CUT-15); `ADE_RELEASE=1 npm test` green: nothing needs review.
- **Done when:** those, and the owner has read the contact sheets by eye, which is the owner's acceptance of the UI in both languages.

**Cut line.** Everything above ships.

**6.X1 WebView2 in the chosen language** (`src-tauri/**`, `src/i18n/react.tsx`; if the shell has a settings file by then, `docs/hardwiring-audit.md` P0-05, the tag is kept there instead of in `ui.json`, with the same pattern and the same reader rule)
52. `setChoice` also calls a shell command `set_ui_language(tag)`, which writes `ui.json` in the app's configuration folder (the shell's file; the core does not read it). At start the shell reads it and creates the main window in code with `additional_browser_args` holding Tauri's default arguments plus `--lang=<tag>` (the window entry in `tauri.conf.json` gets `"create": false`), so native controls follow the language from the next start. The settings hint says so. **That argument string is a list of browser switches separated by spaces, and the file can be written by anything that runs as the user** (a project's check does): a stored `en --remote-debugging-port=9222` would open the window to remote control at the next start. So the command and the reader both accept a value only if the whole of it matches `^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$`: letters, digits and single hyphens, at most 20 characters. The reader parses the file into a `LangTag` that can only hold such a value and builds the argument from that, never from the file's bytes; anything else is ignored, the window starts without the switch, and the audit gets `shell_config_ignored { file: "ui.json" }` without the value. The shell holds no list of languages (0.3 item 11). Tests: the command and the file with `en --remote-debugging-port=1`, with a tab, a quote, a line break, 21 characters and an empty string all leave the argument list without `--lang` and without anything of theirs. `no_language_reaches_the_core` exempts `set_ui_language` and `LangTag` by name.

**6.X2 Run handoffs as fields** (`memory.rs`, `runs.rs`, `src/views/Memory.tsx`, catalogs)
53. `Handoff.review: Option<{ verdict, provider, model, high, medium, low }>` and `Handoff.said: Option<String>`, both optional; `summary` stays what the model reads. The card shows the review as a translated line and the implementer's words as original text.

**6.X3 A bundled Japanese fallback font** — **Dropped (§0.8)**, with Japanese and Q1.
54. Dropped with 6.X3.

---

## 11. Known limits and open items

1. **User content has no language tag.** A Japanese file name shown in the Chinese interface is drawn with Chinese glyph shapes, and in the English interface with whatever font Windows falls back to. Only the interface's own text, a language's own name and a stored Chinese sentence are guaranteed the right forms.
2. **Native controls follow Windows** until 6.X1: the date picker and the context menu, which WebView2 draws. The date field shows the date in the app's language beside it. *Corrected on review (§0.7 F21):* the folder and file dialogs are not WebView2's but Windows' common dialogs, opened through `@tauri-apps/plugin-dialog` (Home.tsx:304, Agents.tsx:288 and 805); their buttons follow the Windows display language for good, 6.X1 or not, and only their titles are the app's text.
3. **Stored sentences keep their language.** Runs, handoffs and audit entries written before this step show Chinese sentences in every language; default names keep the language they were created in. Run records written by this step are not read by earlier builds (§3.5).
4. **Operating-system and git text is not translated.** Windows error text arrives in the Windows display language; git's is English after D13. Both are shown as details after a translated sentence.
5. **Internal diagnostics are English**: invariant identifiers and `ade-headless` output. A failure before the window exists is printed as a code with its arguments; the app still shows nothing on screen for it (as today). *Revised 2026-12-25:* the shell does show a native dialog then (defect 3 of §0.6.2); under Q3's default it speaks the Windows display language from the catalogs' texts (§3.4's addition).
6. **English is one catalog.** Numbers and dates follow the region Windows names (`en-GB`: `22 Dec`, weeks from Monday; `en-ZA`: a decimal comma); with no region they are the United States' (`Dec 22`, weeks from Sunday), which is what `en` means to `Intl`. Words do not change with the region. (Before the cut this item was about Spanish, §0.8.)
7. **Chinese is Simplified only.** A system whose list starts with `zh-TW` or `zh-HK` starts in 简体中文, one click from English.
8. **Plural rules and formats are the runtime's.** The app relies on `Intl.PluralRules`, `ListFormat`, `RelativeTimeFormat`, `NumberFormat` with units and compact notation, `DateTimeFormat`, `DisplayNames` and `Intl.Locale` of the WebView2 runtime (evergreen) and of Node 26 for the tests; the exact strings of §2.5 are Node's, and WebView2's ICU may print a cell differently (the real-window test looks for labels and codes, not for formatted values). `subgrid` needs Chromium 117 or later. (`word-break: auto-phrase` and `text-autospace`, which TL-21 added for Japanese, went with the cut, §0.8; they belong to a later language's own `:lang()` rule. Corrected on review of the cut, CUT-12.)
9. **The scan's English rule for plain literals is a heuristic** (S3). JSX text and JSX attributes are exact (S2), and glue is exact (S5, S6). A new English sentence hidden in a lower-case literal outside JSX is caught by the pseudo-language pass, not by the scan.
10. **A font cannot be named from inside the page**, so the app checks no font at run time: the exact check is the test's (§5.1). The run-time notice of the five-language plan recognised Japanese drawn by the MS Gothic family and went with Japanese (§0.8). No CJK font ships. A Windows without Microsoft YaHei (a font of Windows 10's desktop image, which can still be missing, F16) shows Chinese in whatever font `sans-serif` gives, without warning; the test-time check of §5.1 guards only the machines the tests run on (added on review of the cut, CUT-16).
11. **The model is asked to write in the user's language; nothing enforces it**, and a fake model cannot show it (§10 step 46). Step 6's claim, negation and scaffold detection reads zh and en (§8 row 28): what an agent writes in another language is not read by it, until that language's words are added as data.
12. **The host's sentences are few, and their arguments are still the host's.** `host.model_error` shows a detail the host chose, inside a frame that says a model returned it and under the label "agent process". That is as far as an untrusted process can be boxed in without hiding real errors. *(Host protocol v2 since: the seven codes of §3.3's addition, with the adapter's message shown as the agent's words; the same limit holds.)*
13. **The model list of the built-in service and the model picker are step 5's** (§8 row 1); the UI's own model table stays until then. *(Built by step 5: `model-table.json` and `model_caps`.)*
14. **Preset endpoints and model ids are unverified** (no provider was contacted); the xAI entry's host (`api.grok.com`) looks wrong and should be checked by the owner.
15. **Two more places speak for the product outside the app**: the README and the docs stay in their languages; installer and window title are the product name only.
16. **This revision was checked by reading and by measuring, not by building.** The font, `Intl` and CSS results in it were run on this machine; the TypeScript types of §2.2, the JSON import line and the Rust shapes were not compiled. 6.0 proves the import line first; where a type of §2.2 does not compile as written, the rule it states (what must be a type error) is what binds. *(The import line and most of §2.2 compile in the tree since step 5. The refresh of 2026-12-25 was likewise checked by reading the tree and the two inventories, not by building.)*
17. **Until 6.U3 and 6.U4c, the windows mix languages in `en`.** The document-projects build keys what it adds to Plan.tsx, Project.tsx, Memory.tsx, Roles.tsx, Home.tsx and Chrome.tsx and leaves their literals (§0.6.3). No shipped window shows `en` before 6.U1b, so the mix is seen only through the dev mock, and it ends inside this build.
18. **Records written before 6.C1 keep defect 1** (§0.6.2): an automatic denial stored as a Chinese sentence with a raw code inside it is shown as it was stored, in every language. Records written from 6.C1 on hold the nested message.
19. **The build server proves layout, not fonts** (§6.4's addition): its fonts are not Windows', so the font check counts only on a Windows machine.
20. **The en text is written and reviewed by agent passes** (§7.2, §7.3): written beside its zh-CN text by the milestone that adds the key, and read again in 6.J by a pass that did not write it, with the glossary, the lints and the in-context reading; the zh-CN source gets the same second reading. The owner reads both languages; the review files say what each pass checked. (The five-language plan's translators, text reviews and blind back-translation went with the cut, §0.8.)
21. **A runtime's own text stays as it says it** (its error messages, notices, model names): shown as data under a translated label, in whatever language the runtime writes.

Open questions for the owner (2026-12-22; answered by §11.1, and superseded where §11.2 asks again):
1. **Japanese on this machine.** This Windows has no Japanese interface font (no Yu Gothic, no Meiryo), so Japanese is drawn with the old bitmap font here, and the spec does not accept Japanese screenshots taken that way. Either add the Windows feature 日语补充字体 (设置 → 应用 → 可选功能 → 添加功能; it brings Meiryo UI and BIZ UDGothic, and nothing in the app changes), or approve 6.X3 (one more font package, about 5.8 MB in the installer, after which every machine draws Japanese with outlines). The default is the first; the build of Japanese waits for one of them only at its last step, the visual acceptance.
2. **Which Windows signal wins when they differ.** The first run follows the Windows user language list ("Preferred languages"), then the display language. On this machine both say 简体中文, so the choice does not show here. Should the display language come first instead (a user with an English Windows and Chinese first in the list would then start in English)?
3. Is the webview's local storage acceptable as the home of the language choice (0.3 item 1), or should 6.X1's shell file come before the cut line?
4. **New Chinese words** from the source pass (§7.1): a model turn becomes 回合 (today 步 / 轮), a step of an approach becomes 要点 (today 步 / 步骤), a tool call is counted as 操作, a stage's task is 步骤任务, discard is 放弃 everywhere, rejecting a proposal or an approach is 驳回. Confirm or change before 6.U1 writes the catalog.
5. Glossary: 内核 as "core", 方案 as "approach", stage names as nouns (Approach, Implementation, Testing, Review), Spanish with "tú": confirm or change before 6.L.
6. `ADE_AGENT_HOST` and `ADE_PRIVACY` stop working in release builds (§8, row 14): real-window screenshots then need a debug build. Acceptable?
7. Name limits rise to 40 (role), 160 (role summary), 60 (check, provider). Acceptable?
8. The sentence that asks the model to write in the user's language (§3.6 row 8) is new model text in every task. Acceptable as written?
9. Default egress allowlist and the six commands that run unasked (§8, rows 9 and 11) are left as they are; both need the owner's decision in a later step.
10. Step 5 before or after this step (§8.3)? Either works; in between does not.

### 11.1 Decisions on the open questions (orchestrator's review, 2026-12-22 late evening)

Taken after reading §0 to §8, §10 and §11 of this revision. The owner can overrule any of them; until then they bind the builder. "Pending" means the owner has been asked and has not answered.

| Question | Decision |
|---|---|
| 1. Japanese font | **Build 6.X3, before 6.L.** The product must draw Japanese with outlines on any machine, not only on one that happens to have the optional Windows fonts; and the acceptance of Japanese must be possible here without changing Windows. It adds one npm package, so installing it needs the owner's yes; the question is put when this step resumes (the step is on hold, row 10). If the answer is no, the owner adds the Windows feature and 6.X3 stays behind the cut line. **Superseded on 2026-12-25:** the owner's rules now put Windows' own fonts first and allow no download without the owner's OK, given with its name, source and size. 6.X3 is no longer built before 6.L; the choice is Q1 of §11.2. **Dropped later the same day with Japanese (§0.8):** there is no Japanese font to choose. |
| 2. Which Windows signal wins | As specified: the user language list, then the display languages. It is what Windows itself says apps follow. |
| 3. Where the choice is stored | As specified: the webview's local storage. The core must not be able to read the language (§4.5). 6.X1 stays behind the cut line. |
| 4. New Chinese words | Accepted as proposed: 回合 (a model turn), 要点 (a step of an approach), 操作 (a tool call), 步骤任务, 放弃, 驳回. The owner has been shown the list. |
| 5. Glossary | Accepted as proposed (内核 = core, 方案 = approach, stage names as nouns, Spanish with "tú"). Each language's column is still reviewed by a pass that did not write it. (Spanish went with the cut of 2026-12-25, §0.8.) |
| 6. `ADE_AGENT_HOST`, `ADE_PRIVACY` in debug builds only | Accepted. |
| 7. Higher name limits | Accepted. |
| 8. The output-language sentence in the system prompt | Accepted as written. |
| 9. Default egress allowlist, commands that run unasked | Not this step. They are findings of `docs/hardwiring-audit.md` and are decided there. |
| 10. Order with step 5 | **Changed by the owner on 2026-12-22, about 23:00: this whole step is on hold ("多国先放一放，尽快做别的").** The fixes of the step-4 review, the blocking items of `docs/hardwiring-audit.md` and step 5 (task controls) are built first, as their specs say, with Chinese literals. When this step resumes, §8.3 "Step 5 first" applies: 6.0's rerun meets step 5's strings as today's literals. Nothing of this step is built until the owner says so. **Superseded on 2026-12-25:** step 5 was built first, with codes and keys rather than Chinese literals (§8.3's addition), and so were the runtime layer and most of step 6. The owner's order now is the main workflow, then the document-projects build, then this build (§0.6.5). |

**What must be in the tree before 6.0 starts** (so the rerun of the extraction meets it, §0.4): the fixes for the step-4 review's critical and high findings; the other session's changes to `save_provider` and `decide_plan` and any follow-up to them the owner approves; the blocking items of `docs/hardwiring-audit.md`. These change sentences and function shapes in the same files; doing them after 6.C1 would mean doing them on a half-converted tree. *Revised 2026-12-25:* what must be in the tree before 6.0 is the main workflow's work and the document-projects build above its cut line (§0.6.5); 6.P needs nothing.

**Two additions to the layout audit that are already in the tree** and that 6.U5 keeps: the kinds `out-of-sight` (a view's main control must be inside the window without scrolling; the table `MUST_SEE`) and `squeezed`; a view that does not draw, or a browser that stops answering, is a reported failure and never a clean result.

### 11.2 Questions for the owner, and open items (2026-12-25)

Only the questions whose answer changes the build. Each has the default the build follows until the owner answers; none of them blocks 6.0, and only Q4 decides when 6.P starts (Q5 and Q6 feed its source pass, which uses their defaults until they are answered). Q1 was dropped with Japanese (§0.8); the others keep their numbers, so citations hold. The questions of 2026-12-22 not asked again here stand as §11.1 decided them.

| # | Question | Default |
|---|---|---|
| Q1 | *Dropped on 2026-12-25 with Japanese (§0.8): a Japanese interface font on this machine, as the Windows feature or as 6.X3.* | — |
| Q2 | **English diagnostics of files a user writes** (about 190: runtime entry files 111, tool maps 41, the evidence rules file 40). They say which field of a JSON file is wrong, using the file's English field names, and today arrive as the `detail` of a translated sentence. As codes they are about 190 more messages in zh-CN and en (6.C2b: about 3 hours, and about 380 texts; about 950 in five languages); as declared developer text (like operating-system text) they stay English under a translated sentence. | Codes, as your rule asks: nothing a person reads is hard-coded. |
| Q3 | **The start-failure dialog**, shown before any window or catalog exists (another instance running, a data folder that cannot be used, no WebView2): in which language? | The first Windows display language a catalog matches, else English, with its texts compiled into the shell from the catalogs (so a third language needs no shell change), and the code below them for support (§3.4's addition). The stored choice cannot be read then (it lives inside WebView2) and stays the window's alone (§0.3 item 1). |
| Q4 | **Start 6.P before the current work is finished**, beside the running builds? It edits none of their files and runs no build, test suite or browser. Since the cut (§0.8) it takes about 17 agent-hours (40 in five languages); its first part (§10's steps 1 to 3 and 5: the scripts, the context file, the samples, element kinds and lint tables, the glossary, the registry draft) is about 6 hours of wall-clock before 6.0, which come off the path after the document-projects build if it runs earlier (about 5 net of the hour 6.0 then spends bringing the draft up to date), while its source pass runs beside 6.0 to 6.U1b either way. Worth it narrowly, for the first part only. With a yes, it runs its scripts only between the running lanes' baselines or on the build server, never beside a cargo build or a browser check, and every file it writes passes the hidden-character scan before it is saved. | **Wait for your yes** (changed on review, §0.7 F12: your order is to finish the current work first, then the document-projects build, then this build). Without a yes, 6.P's first part runs after the document-projects build, before 6.0, and its source pass beside 6.0 to 6.U1b. |
| Q5 | **More Chinese words to settle** before the source pass (§7.5): (1) the agents page's checks of an agent program, today 检查 like a project's checks; (2) an agent's own to-do plan, today 计划 like the project plan; (3) an item's outputs, today 交付物 in some places and 产出 in others; (4) a subagent, today 子 agent in some places and 子任务 in others (en "Subagent", "Sub-agents", "Subtask"). Added on review (§0.7 TL-2, §7.5's table): (5) the agent stopping (停下) and halting a task or a process (停止), both "stop" in en; (6) one tool call, 调用 and also 操作; (7) a role's effort ceiling, 最高强度, 强度上限 and 上限; (8) the gaps the agent left, 没做完的地方, 处 and 占位; (9) the checks at a stop, 收尾检查 and 停下时的检查; (10) git worktrees called 工作区 in two policy sentences; (11) the document projects' 变更记录 ("Change log", "change records"), 处理结论 ("Decisions") and 位置 ("Place"). | (1) 诊断 / Diagnostics; (2) 待办 / To-dos ("Update its to-do list"); (3) 交付物 everywhere, en "outputs"; (4) 子 agent / Subagent everywhere; (5) two concepts, 停下 / stop and 停止 / stop, so that a later language may differ (the two rows name each other under `shares`, which the word-per-row lint accepts, §6.2); (6) 调用 / call, and 操作 / action only for the 16 action classes; (7) 强度上限 / effort cap; (8) 没做完的地方 / unfinished part; (9) 停下时的检查 / checks at a stop; (10) 工作树 / worktree; (11) 变更记录 / change record (the tab "Change records"), 处理结论 / disposition, 位置 / location. The keys pinned by other steps' appendix tests change through their `REWORDED` lists (§0.6.1). |
| Q6 | **轮 and 回合: three concepts** (added on review, §0.7 TL-1). The built catalogs use 轮 for the agent's turn (from your message until the agent stops: 本轮结束, 下一轮起生效; 11 keys), for the turn limit (2 keys) and for a rework round (1 key); the turn limit is also 步 / "steps" (2 keys: "at most {turns} steps", while the stop notice says "the limit of {turns} turns"); 回合, which §11.1 decision 4 chose for a model turn, is used nowhere. | The agent's turn 轮 (本轮, 这一轮) / turn; the unit `max_turns` counts 回合 / model turn ("at most {turns} model turns"); a rework round 返工轮 (返工第 N 轮) / round, with the run view's 第 N 轮 kept by a per-key note. |
| Q7 | **Who is the author of the agent's tracked changes in your Word documents** (added on review, §0.7 F20)? The document-projects build writes `{role} (Secure ADE)` with the role's name, and 6.C4 names the built-in roles in English, so your Chinese documents would show "Document editor (Secure ADE)". | A custom role's own name (your text) and a built-in role's id (`doc-editor (Secure ADE)`), which is data in every language. The alternative is an author name you set per project. |

**Open items.**
- **Defect 1 of §0.6.2** (raw codes inside Chinese denial sentences) stays in the product until 6.C1; it is not fixed earlier, because the fix is 6.C1's nested messages, in files the running builds own.
- **The xAI preset's host** (item 14) is still unverified.
- **If `docs/hardwiring-audit.md`'s settings store (P0-05) is built first**, 6.X1 keeps its tag there instead of in its own `ui.json` (§10).
- **The weight tokens change the accepted zh-CN look** where a weight from 520 to 580 is drawn Bold today (§5.1's addition, §0.7 TL-13): shown to the owner as before-and-after pictures in 6.U5 and accepted by eye on 6.V's sheets.
- *Two open items of the five-language plan went with the cut (§0.8): the build server's ja and ko fonts, and the ja and ko terms of the standards in the glossary.*

---

## Appendix A. Core message codes

This is the content of `crates/ade-core/messages.json` as of this spec (378 codes at 22:10 on 2026-12-22; 6.0 adds what its rerun finds), with the zh-CN template each code gets under the key `core.<code>` (host codes: the code itself). `samples` and `nest` (§3.2) are written in 6.0 from the same rows.

- **Args**: `name:s` string, `:i` integer, `:n` number, `:l` list of strings, `:m` message, `:M` list of messages, `:d` a fixed identifier the core writes (registry kind `id`); a `?` after the kind marks an optional argument. `detail` is always operating-system, git or provider text; `cause`, `reason`, `why` are nested messages, and always the last thing in their template.
- **zh-CN**: the sentence as it is today, with named placeholders in the syntax of §2.4, after the two passes every core message gets: the source words of §7.1 (one word per concept) and the sentence rules of §3.2 (whole, no final period, nothing after a nested message). Where a row differs from today's literal for one of those reasons it is marked *reworded*; the builder applies the same two passes to every other row and records each change in `docs/i18n/extraction.md`. `⏎` stands for a line break in the template. A row marked *new* had no Chinese sentence before (it was English, or raw operating-system text).
- **From**: file and function that emit it today. Several sites that say the same thing share one code.
- A bare `e.to_string()` of an operating-system error that has no row here becomes the nearest row's code with `detail`, or `fs.io`.
- **State on 2026-12-25** (§0.6.2): the registry holds 122 codes and none of the rows of A.1 to A.10 (379 rows by count, where the text above says 378); 12 rows of A.11 exist by name and 30 under step 5's names (A.11's note). The document-projects build converts the plan and gate sentences under its own names (17 of them are A.4's; §0.6.3). 6.0 merges this appendix with the registry and with that build's codes (`docs/i18n/registry-merge.md`, from 6.P): a row whose condition already has a built code is dropped; the zh-CN text of every other row is the source, after the two passes; the tree wins for names, and §3.7's addition decides between two built codes. The rerun also adds codes for what the core gained since 2026-12-22 (590 lines with Han against 488).

### A.1 `start`, `store`, `legacy`, `shell`, `audit`

| Code | Args | zh-CN | From |
|---|---|---|---|
| `legacy.text` | text:s | {text} | msg.rs, reading old records |
| `start.data_dir` | detail:s | 数据目录：{detail} | lib `Core::start` |
| `start.audit` | detail:s | 审计日志：{detail} | lib `Core::start` |
| `start.gateway` | detail:s | 网关启动失败：{detail} | lib `Core::start` |
| `start.secrets` | detail:s | 密钥目录：{detail} | lib `Core::start` |
| `store.save_failed` | detail:s? | 保存失败{detail, select, none {} other {：{detail}}} | lib `save_provider`, `delete_provider`, `set_provider_key`, `save_role`, `delete_role`, `pass_gate`; memory `Store::save` |
| `store.delete_failed` | detail:s | 删除失败：{detail} *(new)* | lib `delete_provider`, `clear_provider_key` |
| `fs.io` | detail:s | 文件操作失败：{detail} *(new)* | any other bare operating-system error |
| `shell.capture_exclusion` | detail:s | 防截屏设置失败：{detail} *(new)* | main.rs `set_capture_exclusion` |
| `shell.window` | detail:s | 找不到窗口：{detail} *(new)* | main.rs `set_capture_exclusion` |
| `audit.read_failed` | detail:s | 审计日志读不出来：{detail} *(new)* | lib `verify_audit` |
| `audit.not_json` | detail:s | 不是有效的 JSON：{detail} *(new)* | audit `verify` |
| `audit.missing_fields` | | 缺少 seq、ts、prev 或 hash *(new)* | audit `verify` |
| `audit.sequence` | seq:i, expected:i | 序号是 {seq, int}，应该是 {expected, int}（有记录被删除或调换）*(new)* | audit `verify` |
| `audit.prev_mismatch` | | 和上一条记录的哈希对不上 *(new)* | audit `verify` |
| `audit.modified` | | 记录内容被改过 *(new)* | audit `verify` |

### A.2 `provider`, `model`

| Code | Args | zh-CN | From |
|---|---|---|---|
| `provider.not_found` | id:s? | 找不到{id, select, none {这个模型服务} other {模型服务「{id}」}} | lib `provider`; pipeline `resolve_lane`; runs `start_stage` |
| `provider.builtin_edit` | | Anthropic 是内置服务，只能设置 key | lib `save_provider` |
| `provider.builtin_delete` | | Anthropic 是内置服务，不能删除 | lib `delete_provider` |
| `provider.in_use_tasks` | | 还有任务在用这个服务，先停止它们 | lib `delete_provider` |
| `provider.in_use_runs` | | 还有流水线在用这个服务，先结束它们 | lib `delete_provider` |
| `provider.in_use_tasks_edit` | | 还有任务在用这个服务，先停止它们再改地址、接口格式或认证方式 | lib `save_provider` |
| `provider.in_use_runs_edit` | | 还有流水线在用这个服务，先结束它们再改地址、接口格式或认证方式 | lib `save_provider` |
| `provider.key_clear_failed` | detail:s | 清除旧 key 失败，服务没有保存：{detail} | lib `save_provider` |
| `provider.need_key` | provider:s | 请先在设置里为「{provider}」填写 API key | lib `create_task_inner`; pipeline `resolve_lane` |
| `provider.no_key` | | 这个服务还没有配置 key | gateway `fetch_models`, `model` |
| `provider.no_models` | provider:s | 「{provider}」没有可用的模型 | pipeline `resolve_lane` |
| `provider.connect_failed` | provider:s, detail:s | 连接 {provider} 失败：{detail} | gateway `fetch_models` |
| `provider.upstream` | detail:s | 服务返回错误：{detail} *(new)* | gateway `fetch_models` (the text of `openai::error_for`) |
| `provider.not_json` | | 返回的不是 JSON | gateway `fetch_models` |
| `provider.url.https` | | 地址要以 https:// 开头 | providers `parse_base_url` |
| `provider.url.form` | | 地址里不能有查询参数、账号或空格 | providers `parse_base_url` |
| `provider.url.path` | | 地址路径无效 | providers `parse_base_url` |
| `provider.url.invalid` | | 地址无效 | providers `parse_base_url` |
| `provider.url.port` | | 端口无效 | providers `parse_base_url` |
| `provider.url.host` | | 主机名无效 | providers `parse_base_url` |
| `provider.url.remote_http` | | 远程服务必须用 https://；本机或内网服务请勾选“本地 / 内网” | providers `parse_base_url` |
| `provider.url.loopback` | | 这是本机地址，请勾选“本地 / 内网” | providers `parse_base_url` |
| `provider.resolve_failed` | host:s, detail:s? | 无法解析 {host}{detail, select, none {} other {：{detail}}} | providers `resolve` |
| `provider.resolves_private` | host:s | {host} 解析到内网或本机地址；如果这是内网服务，请勾选“本地 / 内网” | providers `resolve` |
| `provider.id_invalid` | | 服务 id 无效 | providers `validate` |
| `provider.name_invalid` | max:i | 请填写名称（{max} 字以内） | providers `validate` |
| `provider.key.format` | | key 格式不对 | providers `check_key` |
| `provider.key.admin` | | 这是管理员 key（Admin API key），权限过大，请改用普通 API key | providers `check_key` |
| `provider.key.anthropic_prefix` | | 格式不对：Anthropic API key 以 sk-ant- 开头 | providers `check_key` |
| `model.name_invalid` | model:s? | 模型名无效{model, select, none {} other {：{model}}} | providers `validate`; roles `validate`; lib `create_task_inner` |

### A.3 `project`, `check`, `root`, `memory`, `role`, `rule`

| Code | Args | zh-CN | From |
|---|---|---|---|
| `project.not_found` | | 找不到这个项目 | lib (7 sites); memory `put_plan`; runs (6 sites) |
| `project.busy_tasks` | | 这个项目还有任务在运行，先停止它们 | lib `delete_project` |
| `project.busy_runs` | | 这个项目还有流水线在运行或等你处理，先结束它们 | lib `delete_project` |
| `project.folder_taken` | | 这个文件夹已经是另一个项目了 | memory `put_project` |
| `project.name_invalid` | max:i | 项目名需要 1 到 {max} 个字符 | memory `validate_project` |
| `project.too_many_checks` | max:i | 一个项目最多 {max} 个检查 | memory `validate_project` |
| `project.check_duplicate` | check:s | 检查标识重复：{check} | memory `validate_project` |
| `project.setup_unknown` | check:s | 准备命令「{check}」需要是这个项目的一个检查 | memory `validate_project` |
| `check.id_invalid` | check:s, max:i | 检查的标识「{check}」只能用小写字母、数字和 -，最长 {max} 个字符 | manifest `Check::validate` |
| `check.name_invalid` | max:i | 检查的名称需要 1 到 {max} 个字符 | manifest `Check::validate` |
| `check.command_invalid` | check:s, max:i | 检查「{check}」的命令需要 1 到 {max} 个字符，且只能有一行 | manifest `Check::validate` |
| `check.timeout_invalid` | min_ms:i, max_ms:i | 检查的超时需要在 {min_ms, duration} 到 {max_ms, duration} 之间 | manifest `Check::validate` |
| `check.why.timeout` | | 超时 | runs `failure_text` (clause) |
| `check.why.exit` | code:i | 退出码 {code, int} | runs `failure_text` (clause) |
| `check.why.not_run` | | 没有运行（项目里没有这个检查了，或者已取消） | runs `failure_text` (clause) |
| `check.why.abnormal` | | 没有正常结束 | runs `failure_text` (clause) |
| `root.not_found` | path:s | 工作目录不存在：{path} | manifest `check_root` |
| `root.not_dir` | | 工作目录必须是文件夹 | manifest `check_root` |
| `root.whole_disk` | | 不能把整个磁盘作为工作目录 | manifest `check_root` |
| `root.home` | | 不能把用户主目录或它的上级作为工作目录，请选择具体的项目文件夹 | manifest `check_root` |
| `root.overlaps_data` | | 工作目录不能和 Secure ADE 自己的数据目录重叠 | manifest `check_root` |
| `memory.not_found` | | 找不到这条记忆 | lib `save_memory`, `decide_memory`, `reconfirm_memory`; memory `remove_memory` |
| `memory.handoff_manual` | | 交接记录由任务自动生成，不能手写 | lib `save_memory` |
| `memory.handoff_edit` | | 交接记录不能修改 | lib `save_memory` |
| `memory.need_project` | | 请选择这条记忆属于哪个项目 | lib `save_memory` |
| `memory.already_decided` | | 这条记忆已经处理过了 | lib `decide_memory` |
| `memory.too_many` | | 记忆条目太多了，先清理一些 | memory `put_memory` |
| `memory.too_many_pending` | | 待确认的记忆太多了，先处理一些 | memory `put_memory` |
| `memory.empty` | | 记忆内容是空的 | memory `clean_text` |
| `memory.too_long` | max:i | 记忆最长 {max} 个字符 | memory `clean_text` |
| `memory.control_chars` | | 记忆里不能有控制字符 | memory `clean_text` |
| `memory.store_unreadable` | detail:s | 记忆文件读不出来，已另存：{detail} *(new)* | memory `Store::open` (audit only) |
| `role.not_found` | role:s? | 找不到{role, select, none {这个角色} other {角色「{role}」}} | lib `role`; pipeline `resolve_lane` |
| `role.builtin_edit` | | 内置角色不能修改，可以复制一份再改 | lib `save_role` |
| `role.builtin_delete` | | 内置角色不能删除 | lib `delete_role` |
| `role.id_invalid` | | 角色标识只能用小写字母、数字和 - | roles `validate` |
| `role.name_invalid` | max:i | 角色名需要 1 到 {max} 个字符 | roles `validate` |
| `role.icon_invalid` | | 角色图标无效 | roles `validate` |
| `role.summary_too_long` | max:i | 角色简介最多 {max} 个字符 | roles `validate` |
| `role.prompt_too_long` | max:i | 角色说明最多 {max} 个字符 | roles `validate` |
| `role.too_many_rules` | max:i | 路径规则最多 {max} 条 | roles `validate` |
| `rule.glob_invalid` | glob:s | 路径规则无效：{glob} | roles `validate`; plan `validate` |

### A.4 `task`, `plan`, `gate`

**2026-12-25:** the document-projects build turns the plan and gate sentences of plan.rs and lib.rs into its own `plan.*` and `gate.*` codes (its MD.6, its Appendix A). 17 of its names are in this table (11 the same, 5 with arguments renamed, 1 with another zh-CN text); 6.0 drops every row below whose condition that build coded, and the tree's name wins (§0.6.3).

| Code | Args | zh-CN | From |
|---|---|---|---|
| `task.not_found` | | 找不到这个任务 | lib `task` |
| `task.prompt_empty` | | 请写下要 agent 做什么 | lib `create_task_inner` |
| `task.name_empty` | | 任务名不能为空 | manifest `Manifest::validate` |
| `task.budget_range` | max:n | 预算需要在 0 到 {max, cap} 之间 | manifest `Manifest::validate` |
| `task.phase_roles` | phase:s, roles:l | 当前阶段「{phase}」只允许这些角色：{roles, list} | lib `create_task_inner` |
| `task.spawn_failed` | node:s, detail:s | 无法启动 agent 进程（{node}）：{detail} | lib `spawn_host` |
| `task.host_exited` | detail:s | agent 进程启动后立即退出：{detail} | lib `spawn_host` |
| `task.ended` | | 任务已经结束 | lib `send`, `on_host_exit` |
| `task.send_failed` | detail:s | 发送给 agent 失败：{detail} | lib `send` |
| `task.message_empty` | | 消息是空的 | lib `send_message` |
| `task.permission_gone` | | 这个审批已经处理过或已失效 | lib `respond_permission` |
| `task.exit` | code:i?, tail:s | {code, select, none {没有退出码} other {退出码 {code, int}}}⏎{tail} | lib `on_host_exit` (`TaskState.detail`) |
| `task.reveal_failed` | detail:s | 打不开文件夹：{detail} *(new)* | lib `reveal_worktree`; runs `reveal_run` |
| `plan.none` | | 这个项目没有计划 | lib `create_task_inner`, `pass_gate` |
| `plan.item_not_found` | | 计划里找不到这个工作项 | lib `create_task_inner`; pipeline `validate_new_run` |
| `plan.phase_not_started` | phase:s | 「{phase}」阶段还没开始，不能做它的工作项 | lib `create_task_inner`; pipeline `validate_new_run` (no active phase) |
| `plan.phase_not_started_gate` | phase:s, active:s | 「{phase}」阶段还没开始，不能做它的工作项。先通过「{active}」的闸门 | the same two, with an active phase |
| `plan.proposal_none` | | 没有待确认的计划 | lib `decide_plan` |
| `plan.proposal_replaced` | | 规划师刚提出了一份新的提议，替换了你看的那份；请重新查看 *(reworded)* | lib `decide_plan` |
| `plan.proposal_stale` | | 规划师读过计划之后，计划又改过了，采纳会覆盖这些改动；请确认后再采纳 | lib `decide_plan` |
| `plan.start_date_invalid` | | 开始日期无效 | lib `decide_plan` |
| `plan.mismatch` | cause:m | 这份计划和项目现在的设置对不上：{cause} | lib `decide_plan` |
| `plan.phase_not_found` | | 找不到这个阶段 | lib `run_gate`, `pass_gate` |
| `plan.changed` | | 计划刚刚改过，请再看一眼再签字 | lib `pass_gate` |
| `plan.span.invalid` | what:s | 「{what}」的日期无效 | plan `span` |
| `plan.span.reversed` | what:s | 「{what}」的结束日期早于开始日期 | plan `span` |
| `plan.span.too_long` | what:s | 「{what}」最长一年 | plan `span` |
| `plan.too_many_phases` | max:i | 一个计划最多 {max} 个阶段 | plan `validate` |
| `plan.too_many_items` | max:i | 一个计划最多 {max} 个工作项 | plan `validate` |
| `plan.phase_id` | | 阶段的标识无效或重复 | plan `validate` |
| `plan.phase_name` | max:i | 阶段名需要 1 到 {max} 个字符 | plan `validate` |
| `plan.phase_text_too_long` | phase:s, max:i | 「{phase}」的目标和闸门说明最多 {max} 个字符 | plan `validate` |
| `plan.phase_too_many_items` | phase:s, max:i | 「{phase}」最多 {max} 个工作项 | plan `validate` |
| `plan.phase_role_unknown` | phase:s, role:s | 「{phase}」允许的角色「{role}」不存在 | plan `validate` |
| `plan.too_many_rules` | max:i | 每个阶段最多 {max} 条路径规则 | plan `validate` |
| `plan.gate_check_unknown` | phase:s, check:s | 「{phase}」的闸门用到的检查「{check}」不存在 | plan `validate` |
| `plan.item_id` | | 工作项的标识无效或重复 | plan `validate` |
| `plan.item_title` | max:i | 工作项标题需要 1 到 {max} 个字符 | plan `validate` |
| `plan.item_detail_too_long` | item:s, max:i | 「{item}」的说明最多 {max} 个字符 | plan `validate` |
| `plan.item_role_unknown` | item:s, role:s | 「{item}」的角色「{role}」不存在 | plan `validate` |
| `plan.item_check_unknown` | item:s, check:s | 「{item}」用到的检查「{check}」不存在 | plan `validate` |
| `plan.one_active` | | 同一时间只能有一个进行中的阶段 | plan `validate` |
| `plan.dep_invalid` | | 工作项的依赖无效 | plan `validate` |
| `plan.dep_cycle` | | 工作项之间有循环依赖 | plan `validate` |
| `plan.phase_started` | phase:s | 阶段「{phase}」已经开始，不能删除 | plan `check_kept` |
| `gate.not_active` | | 只能检查进行中的阶段 | lib `run_gate` |
| `gate.busy` | | 这个项目的闸门检查已经在运行 | lib `run_gate` |
| `gate.pass_not_active` | | 只有进行中的阶段可以通过闸门 | lib `pass_gate` |
| `gate.running` | | 闸门检查还在运行 | lib `pass_gate` |
| `gate.checks_changed` | | 闸门的检查改过了，重新运行闸门检查 | lib `pass_gate` |
| `gate.not_run` | | 先运行闸门检查 | lib `pass_gate` |
| `gate.failed` | | 闸门检查没有通过 | lib `pass_gate` |
| `gate.items_open` | n:i | 还有 {n} 个工作项没完成 | lib `pass_gate` |

In `plan.phase_role_unknown`, `plan.item_role_unknown` and `role.not_found` the `role` is an id that may not exist; the UI's resolution falls back to the id itself.

### A.5 `policy`

Refusals (the first slot of `Decision::Deny`):

| Code | Args | zh-CN | From |
|---|---|---|---|
| `policy.cwd_outside` | path:s | 调用时的当前目录不在任务工作目录里：{path} | policy `start_dir` |
| `policy.path_form` | | 路径形式不被允许（设备路径、备用数据流、~ 或越界的 ..） | policy `target` |
| `policy.outside` | path:s | 目标在任务工作目录之外：{path} | policy `place` |
| `policy.link_outside` | path:s | 目标经过链接或短文件名，真实位置在任务工作目录之外：{path} | policy `place` |
| `policy.root_moved` | path:s | 任务工作目录现在指向别处（{path}），它可能被换成了链接 | policy `place` |
| `policy.real_unknown` | path:s | 无法确认 {path} 的真实位置 | policy `place` |
| `policy.windows_alias` | path:s | 路径 {path} 会被 Windows 改写（结尾的点或空格、8.3 短名），可能指向受保护的文件 | policy `write_rule` |
| `policy.denied_path` | path:s, glob:s | 规则不允许这个角色改 {path}（{glob}） | policy `write_rule` |
| `policy.not_writable` | path:s, writable:l | 这个角色只能修改 {writable, list}，{path} 不在其中 | policy `write_rule` |
| `policy.pattern_form` | | 搜索模式的形式不被允许（设备路径、~、盘符相对路径或带冒号的名字） | policy `check_pattern` |
| `policy.pattern_dotdot` | | 搜索模式里不能有 ..（要搜索的文件夹用 path 给出） | policy `check_pattern` |
| `policy.read_only` | | 这个任务的角色只读，不能修改文件 | policy `file_call` |
| `policy.shell_denied` | | 这个角色不能运行任意命令；项目的检查可以用 run_check 运行 | policy `decide_in` |
| `policy.shell_needs_approval` | why:m | 这条命令需要审批，而这个角色不能运行需要审批的命令。原因：{why} *(reworded)* | policy `decide_in` |
| `policy.no_stage_inputs` | | 只有流水线里的步骤有输入 | policy `decide_in` |
| `policy.wrong_submit` | | 这个任务不能交这一种结果 *(reworded)* | policy `decide_in` |
| `policy.no_such_check` | | 这个任务没有这个检查 | policy `decide_in` |
| `policy.web_off` | | 此任务未开启网页访问 | policy `decide_in` |
| `policy.sealed` | | 这一步已经交了结果，之后的操作一律拒绝 *(reworded)* | policy `decide_ctx`; lib `respond_permission` |
| `policy.unattended` | reason:m | 无人值守，已自动拒绝：{reason} *(reworded)* | policy `escalate` |
| `policy.tainted` | reason:m | 会话含网页内容，已自动拒绝：{reason} *(reworded)* | policy `escalate` |

Questions (`Decision::Ask`), reasons a listed command still asks (`Auto::Not`), and Claude Code's doubt. Each is a whole phrase that is shown alone on the approval card and nested in the refusals above (§3.2); in en it starts with a capital ("Edit the file {path}"):

| Code | Args | zh-CN | From |
|---|---|---|---|
| `policy.ask.protected` | path:s, glob:s | 修改受保护路径 {path}（规则 {glob}） | policy `write_rule` |
| `policy.ask.edit` | path:s | 修改文件 {path} | policy `write_rule` |
| `policy.ask.no_target` | | 没有给出目标路径 | policy `file_call` |
| `policy.ask.shell` | | 运行命令 | policy `decide_in` |
| `policy.ask.shell_because` | why:m | 运行命令。原因：{why} *(reworded)* | policy `decide_in` |
| `policy.ask.web` | | 访问网页（网页内容可能含有提示词注入） | policy `decide_in` |
| `policy.ask.mcp` | | 调用 MCP 工具 | policy `decide_in` |
| `policy.ask.unknown_tool` | tool:s | 未知工具 {tool} | policy `decide_in` |
| `policy.ask.both` | first:m, second:m | {first}⏎{second} *(reworded: two lines)* | lib `permission_request` |
| `policy.auto.cwd` | | 命令的当前目录不在任务工作目录里 | policy `auto_command` |
| `policy.auto.arg_outside` | arg:s | 参数 {arg} 指向任务工作目录之外 | policy `auto_command` |
| `policy.auto.git_vectors` | keys:l, total:i | 仓库自己的 git 配置或钩子会让 git 运行程序（或到别处工作）：{keys, list}{total, plural, =0 {} other { 等 # 项}} | policy `auto_command` (`keys`: the first four; `total`: all of them when there are more, else 0) |
| `policy.auto.git_unchecked` | cause:m | 无法检查仓库的 git 配置：{cause} | policy `auto_command` |
| `policy.cc.outside` | path:s, note:s? | Claude Code 指出这次调用会碰到任务工作目录之外的 {path}{note, select, none {} other {（它的说明：{note}）}} | policy `claude_code_flag` |
| `policy.cc.read` | note:s? | Claude Code 要求确认这次读取{note, select, none {} other {（它的说明：{note}）}} | policy `claude_code_flag` |

### A.6 `net`, `changes`, `git`

| Code | Args | zh-CN | From |
|---|---|---|---|
| `net.bad_proxy_auth` | | 缺少或无效的代理凭据 | gateway `connect` |
| `net.port` | | 只允许 443 端口 | gateway `connect` |
| `net.not_allowed` | | 不在白名单 | gateway `connect` |
| `net.dns_failed` | | 域名解析失败 | gateway `connect` |
| `net.private_address` | | 解析到内网或本机地址 | gateway `connect` |
| `net.plain_http` | | 不允许代理明文 HTTP *(new)* | gateway `handle` |
| `net.bad_token` | | 模型网关：无效的任务令牌 | gateway `model` |
| `net.bad_path` | | 模型网关：不允许的接口 | gateway `model` |
| `net.upstream` | detail:s | 上游错误：{detail} | gateway `model` |
| `net.host_invalid` | host:s | 白名单里的域名无效：{host}（只能写域名，不能写 IP、通配符或 localhost） | manifest `Manifest::validate`; pipeline `validate_new_run` |
| `net.too_many_hosts` | max:i | 白名单最多 {max} 个域名 | pipeline `validate_new_run` |
| `changes.no_git` | | 没有找到 git：改动视图需要它。安装 Git for Windows 后重启 Secure ADE | lib `changes_of` |
| `changes.git_refused` | cause:m | 没有运行 git：{cause} | changes `changes_in`; worktree `inspect` |
| `changes.worktree_elsewhere` | path:s | 没有运行 git：仓库的文件检出在别处（core.worktree = {path}）*(reworded)* | changes `changes_in` |
| `changes.file.symlink` | | 符号链接，未读取内容 | changes `add_untracked` (`FileChange.note`) |
| `changes.file.outside` | | 路径经过链接，指向工作目录之外，未读取内容 | changes `add_untracked` |
| `changes.file.large` | bytes:i | 文件较大（{bytes, size}），未显示内容 | changes `add_untracked` (the size in bytes; no unit is typed in a template) |
| `changes.file.binary` | | 二进制文件 | changes `add_untracked` |
| `git.missing` | | 没有找到 git | policy `auto_command`; runs `verify`, `try_apply`, `keep_branch`, `stage_exited`, `run_changes`, `compare_runs` |
| `git.missing_pipeline` | min:s | 没有找到 git：流水线需要 Git for Windows（{min} 或更新） | runs `prepare`, `preflight_run` |
| `git.not_on_path` | | 没有在 PATH 里找到 git | gitsafe `GitEnv::resolve` |
| `git.hooks_dir` | detail:s | git 钩子目录：{detail} | gitsafe `GitEnv::resolve`, `Git::command` |
| `git.run_failed` | detail:s | 无法运行 git：{detail} | gitsafe `GitEnv::resolve`, `exec` |
| `git.version_unknown` | | 无法识别 git 的版本 | gitsafe `GitEnv::resolve` |
| `git.path_not_absolute` | path:s | git 路径必须是绝对路径：{path} | gitsafe `Git::command` |
| `git.failed` | sub:d, exit:i, detail:s | git {sub} 失败（退出码 {exit, int}）：{detail} | gitsafe `run_inner` |
| `git.config_read` | detail:s | 读取 git 配置失败：{detail} | gitsafe `drivers`, `repo_vectors` |
| `git.driver_unblankable` | name:s | 仓库的 git 配置里有内核无法安全屏蔽的驱动或钩子名：{name} | gitsafe `drivers` |
| `git.too_old` | have:s, need:s | git {have} 太旧，需要 {need} 以上 | gitsafe `repo_vectors` |
| `git.no_repo_location` | | git 没有给出仓库的位置 | gitsafe `repo_vectors` |
| `git.repo_unreadable` | detail:s | git 无法读取这里的仓库：{detail} | gitsafe `repo_vectors` |

### A.7 `fs`, `wt`, `flag`

| Code | Args | zh-CN | From (worktree.rs) |
|---|---|---|---|
| `fs.path_invalid` | path:s | 无效的路径：{path} | `safe_delete`, `walk` |
| `fs.delete_failed` | path:s, detail:s | 删除 {path} 失败：{detail} | `safe_delete`, `clear_path`, `revert`, `reset` |
| `fs.unlink_failed` | path:s, detail:s | 删除链接 {path} 失败：{detail} | `walk`, `clear_tracked` |
| `fs.read_failed` | path:s, detail:s | 读取 {path} 失败：{detail} | `walk` |
| `wt.oid` | value:s | 不是完整的提交号：{value} | `check_oid` |
| `wt.name` | value:s | 工作树名称无效：{value} | `check_name` |
| `wt.tree_gone` | path:s | 工作树不见了，或者被换成了链接：{path} | `verify_tree` |
| `wt.git_dir_gone` | path:s | 工作树的 git 目录不见了，或者被换成了链接：{path} | `verify_tree` |
| `wt.git_dir_outside` | path:s | 工作树的 git 目录不在仓库的 worktrees 目录里：{path} | `verify_tree` |
| `wt.git_dir_assigned_outside` | path:s | git 给工作树的目录不在仓库的 worktrees 目录里：{path} | `fill` |
| `wt.gitfile_restore` | detail:s | 恢复工作树的 .git 文件失败：{detail} | `restore_gitfile` |
| `wt.gitfile_read` | detail:s | 读取工作树的 .git 文件失败：{detail} | `fill` |
| `wt.gitfile_format` | | 工作树的 .git 文件格式不对 | `parse_gitfile` |
| `wt.index_dir` | detail:s | 私有索引目录：{detail} | `fresh_index` |
| `wt.index_clean` | detail:s | 清理私有索引失败：{detail} | `fresh_index` |
| `wt.revert_nested_ignores` | | 无法撤回越权改动：新建的忽略规则文件一层套一层，清理不完 | `sweep` |
| `wt.revert_failed` | paths:l, more:i | 无法撤回越权改动：{paths, list}{more, plural, =0 {} other { 等 # 个}} | `scan_and_snapshot` (`paths`: the first ten; `more`: the total when there are more, else 0) |
| `wt.checkpoint_label` | | 检查点说明无效 | `scan_and_snapshot` |
| `wt.dir_create` | path:s, detail:s | 无法创建工作树目录 {path}：{detail} | `prepare_dir` |
| `wt.dir_unusable` | cause:m | 工作树目录不可用：{cause} | `prepare_dir` |
| `wt.dir_link` | path:s | 工作树目录必须是真实的文件夹，不能经过链接：{path} | `create` |
| `wt.dir_overlap.project` | | 工作树目录不能和项目文件夹重叠 | `create` |
| `wt.dir_overlap.git_dir` | | 工作树目录不能和仓库的 git 目录重叠 | `create` |
| `wt.dir_overlap.data` | | 工作树目录不能和 Secure ADE 的数据目录重叠 | `create` |
| `wt.dir_in_project` | | 工作树目录不能在项目文件夹里，也不能包含它 | `inspect` |
| `wt.exists` | path:s | 工作树目录已存在：{path} | `create` |
| `wt.redirected` | path:s | 工作树路径被重定向到了别处（链接）：{path} | `fill` |
| `wt.git_too_old` | need:s, have:s | 流水线需要 git {need} 或更新的版本（这台电脑上是 {have}） | `inspect` |
| `wt.root_missing` | path:s | 项目文件夹不存在：{path} | `inspect` |
| `wt.not_repo` | | 项目文件夹不是 git 仓库：流水线需要 git（项目要在 git 仓库里，并且至少有一次提交） | `inspect` |
| `wt.bare` | | 仓库是裸仓库（bare），没有检出的文件 *(reworded)* | `inspect` |
| `wt.not_toplevel` | path:s | 项目文件夹必须是 git 仓库的根目录（这个仓库的根目录是 {path}） | `inspect` |
| `wt.linked` | | 项目文件夹本身是一个链接工作树（linked worktree），请选择主仓库的文件夹 | `inspect` |
| `wt.no_commits` | | 仓库还没有任何提交：流水线需要从一次提交开始 | `inspect` |
| `wt.warn.submodules` | | 仓库有子模块（.gitmodules）：子模块不会被检出，改动了子模块的补丁不能应用 | `inspect` (warning) |
| `wt.warn.lfs` | | 仓库使用 Git LFS：工作树里的 LFS 文件只是指针，相关的检查可能失败 | `inspect` (warning) |
| `wt.warn.dirty` | n:i | 项目文件夹里有 {n} 个文件有未提交的改动：流水线从最近一次提交开始，应用时要和这些改动合在一起 | `inspect` (warning) |
| `wt.warn.lockfile_no_setup` | file:s | 仓库有依赖锁文件（{file}），但项目没有设置安装步骤：每个工作树都是全新的，检查可能因为缺少依赖而失败 | `inspect` (warning) |
| `wt.patch.save` | detail:s | 保存补丁失败：{detail} | `build_patch` |
| `wt.patch.read` | detail:s | 读取补丁失败：{detail} | `read_patch` |
| `wt.patch.path_invalid` | path:s | 补丁里有无效的路径：{path} | `apply_prep` |
| `wt.patch.through_link` | link:s, path:s | 项目里的 {link} 是一个链接，补丁要经过它写 {path}，已拒绝 | `apply_prep` |
| `wt.branch_exists` | branch:s | 分支 {branch} 已存在 | `keep`; runs `keep_env` |
| `wt.branch_create` | branch:s, cause:m | 创建分支 {branch} 失败：{cause} | `keep` |
| `wt.remove_outside` | path:s | 只能删除工作树目录里的工作树：{path} | `remove` |
| `wt.remove_failed` | detail:s | 删除工作树失败：{detail} | `remove` |
| `wt.remove_links` | detail:s | 删除工作树里的链接失败：{detail} | `remove` |
| `wt.remove_busy` | detail:s | 删除工作树失败（可能有文件被占用）：{detail} | `remove`, `remove_unrecorded` |
| `wt.remove_incomplete` | path:s | 工作树没有删干净：{path} | `remove` |
| `flag.protected` | glob:s | 受保护的路径（{glob}） | `sensitive` |
| `flag.github` | | GitHub 配置（.github） | `sensitive` |
| `flag.lockfile` | | 依赖锁文件 | `sensitive` |
| `flag.build_config` | | 改变构建或测试方式的配置 | `sensitive` (`worktree::BUILD_CONFIG_REASON`) |
| `flag.python_shadow` | | 和 Python 模块同名：检查可能运行它而不是那个模块 | `sensitive` (`worktree::PYTHON_SHADOW_REASON`) |

### A.8 `run`: starting a run (preflight)

| Code | Args | zh-CN | From |
|---|---|---|---|
| `run.refused` | errors:M | {errors} | runs `start_run` (one error per line) |
| `run.role.plan_writes` | role:s | 「{role}」能改文件，不能做方案：方案这一步只读 | pipeline `role_fits` |
| `run.role.implement_readonly` | role:s | 「{role}」是只读角色，不能做实现 | pipeline `role_fits` |
| `run.role.test_scope` | role:s | 「{role}」不能做测试：测试这一步只能改测试文件，角色的可写路径必须都是测试文件规则 | pipeline `role_fits` |
| `run.role.review_scope` | role:s | 「{role}」不能做审查：审查这一步只读，也不能运行任意命令 | pipeline `role_fits` |
| `run.shape.no_implement` | | 流水线必须有「实现」这一步 | pipeline `shape_error`, `resolve_lane` |
| `run.shape.duplicate` | stage:s | 「{stage}」这一步只能有一个 | pipeline `shape_error` |
| `run.shape.order` | | 步骤顺序必须是 方案 → 实现 → 测试 → 审查 | pipeline `shape_error` |
| `run.stage_model_invalid` | stage:s | 「{stage}」这一步的模型名无效 | pipeline `resolve_lane` |
| `run.goal_empty` | | 请写下这次运行要做什么 | pipeline `clean_goal` |
| `run.goal_too_long` | max:i | 要求最长 {max} 个字符 | pipeline `clean_goal` |
| `run.goal_control` | | 要求里不能有控制字符 | pipeline `clean_goal` |
| `run.name_invalid` | max:i | 运行的名字需要 1 到 {max} 个字符 | pipeline `validate_new_run` |
| `run.project_mismatch` | | 项目不对 | pipeline `validate_new_run` |
| `run.rounds_range` | max:i | 自动返工轮数需要在 1 到 {max} 之间 | pipeline `validate_new_run` |
| `run.budget_range` | max:n | 预算需要在 0 到 {max, cap} 之间 | pipeline `validate_new_run` |
| `run.item_check_gone` | check:s | 工作项的检查「{check}」已不在项目里，先在计划里改掉它 | pipeline `validate_new_run` |
| `run.check_unknown` | check:s | 项目里没有检查「{check}」 | pipeline `validate_new_run` |
| `run.check_duplicate` | check:s | 检查「{check}」重复了 | pipeline `validate_new_run` |
| `run.check_must_pass` | check:s | 「{check}」是工作项的检查，必须通过，不能只当护栏 | pipeline `validate_new_run` |
| `run.phase_roles` | phase:s, roles:l, stage:s, role:s | 当前阶段「{phase}」只允许这些角色：{roles, list}（「{stage}」这一步用的是「{role}」） | pipeline `validate_new_run` |
| `run.phase_no_edit` | phase:s | 当前阶段「{phase}」不允许改文件，不能运行实现或测试这一步 | pipeline `validate_new_run` |
| `run.phase_edit_ask` | phase:s | 当前阶段「{phase}」每次改文件都要你批准，无人值守时会全部被自动拒绝；请改成有人值守 | pipeline `validate_new_run` |
| `run.web_only_plan` | stage:s | 只有方案这一步可以查网页（「{stage}」不行） | pipeline `validate_new_run` |
| `run.web_unattended` | | 无人值守的运行不能查网页：每次查网页都要你批准 | pipeline `validate_new_run` |
| `run.role_no_web` | role:s | 角色「{role}」不能查网页 | pipeline `validate_new_run` |
| `run.too_many_open` | max:i | 最多同时运行 {max} 个流水线，请等一个结束 | pipeline `validate_new_run`; runs `start_run` |
| `run.item_busy` | | 这个工作项已经有一个流水线在运行 | pipeline `validate_new_run`; runs `start_run` |
| `run.other_vendor_none` | lane:s? | {lane, select, none {} other {线路 {lane}：}}要求由另一家服务审查，但没有其他可用的服务；请先在设置里添加另一家服务的 API key | pipeline `validate_new_run` |
| `run.other_vendor_no_review` | | 要求由另一家服务审查，但流水线里没有审查这一步 | pipeline `validate_new_run` |
| `run.warn.phase_no_web` | phase:s | 当前阶段「{phase}」不允许查网页，方案这一步不会查网页 | pipeline `validate_new_run` (warning) |
| `run.warn.same_vendor` | lane:s? | {lane, select, none {} other {线路 {lane}：}}审查和实现用的是同一家服务：没有另一家可用的服务 | pipeline `validate_new_run` (warning) |
| `run.warn.same_model` | | 两条线路的实现用的是同一个模型 | pipeline `validate_new_run` (warning) |
| `run.warn.third_party_cost` | | 第三方服务的花费是估算，每个步骤的回合上限才是硬限制 *(reworded)* | pipeline `validate_new_run` (warning) |
| `run.warn.no_checks` | | 没有选检查：改动不会经过检查，结果最高是黄色 | pipeline `validate_new_run` (warning) |
| `run.warn.no_plan_stage` | | 没有方案这一步，「批准方案」不会生效 | pipeline `validate_new_run` (warning) |
| `run.warn.item_no_checks` | | 这个工作项没有检查：应用后不会自动标记完成 | pipeline `validate_new_run` (warning) |

### A.9 `run`: actions, the run's own life, compare

| Code | Args | zh-CN | From |
|---|---|---|---|
| `run.not_found` | | 找不到这次运行 | runs `run_event`, `run_action`, `run_changes`, `run_patch`, `run_inputs`, `reveal_run` |
| `run.extra_positive` | | 追加的预算需要大于 0 | pipeline `add_extra` |
| `run.extra_max` | max:n | 追加的预算总共最多 {max, cap} | pipeline `add_extra` |
| `run.steps_count` | max:i | 方案需要 1 到 {max} 个要点 *(reworded)* | pipeline `clean_steps` |
| `run.step_text` | max:i | 每个要点需要 1 到 {max} 个字符，且只能有一行 *(reworded)* | pipeline `clean_steps` |
| `run.apply_not_now` | | 现在不能应用改动 | pipeline `check_apply` |
| `run.apply_nothing` | | 没有改动可以应用 | pipeline `check_apply`; runs `try_apply`, `apply_env` |
| `run.patch_changed` | | 改动刚刚变了，请重新查看 | pipeline `check_apply`; runs `apply_env`; worktree `read_patch` |
| `run.apply_red` | | 结果是红色：要应用需要确认强制应用 | pipeline `check_apply` |
| `run.apply_taint` | | 这次运行读过网页内容：请确认后再应用 | pipeline `check_apply` |
| `run.apply_ack` | files:l | 请先逐个确认标记的文件：{files, list} | pipeline `check_apply` |
| `run.patch_too_big` | max:i, bytes:i? | 改动超过 {max, size}，不能应用 | pipeline `check_apply`; worktree `apply_prep` |
| `run.patch_gitlink` | | 改动里有子模块（gitlink），不能应用 | runs `apply_env`; worktree `apply_prep` |
| `run.gate_running` | | 这个项目的闸门检查正在运行，等它结束再应用 | runs `apply_env` |
| `run.tasks_running` | | 这个项目还有任务在运行，先停止它们再应用 | runs `apply_env` |
| `run.git_config_changed` | files:l | 仓库的 git 配置变了{files, select, none {} other {（{files, list}）}}，不能应用；可以保留为分支或放弃 *(reworded)* | runs `apply_env` (`files` is empty when the fingerprint changed and no listed file did) |
| `run.keep_not_now` | | 现在不能保留 | pipeline `check_keep` |
| `run.keep_nothing` | | 没有改动可以保留 | pipeline `check_keep` |
| `run.stop_nothing` | | 现在没有在进行的步骤可以停止 | pipeline `user` |
| `run.resume_not_waiting` | | 只有等你处理时才能继续 | pipeline `user` |
| `run.resume_plan` | | 请批准或驳回方案 *(reworded)* | pipeline `user` |
| `run.resume_git_config` | | git 配置变了：需要先重新记录配置才能继续 | pipeline `user` |
| `run.resume_impossible` | | 这一步不能继续，只能保留或放弃 *(reworded)* | pipeline `user` |
| `run.resume_budget` | | 预算用完了：请先追加预算 | pipeline `user` |
| `run.finish_not_now` | | 现在不能直接收尾 | pipeline `user` |
| `run.finish_git_config` | | git 配置变了：请先确认这个变化，或者保留、放弃 *(reworded)* | pipeline `user` |
| `run.finish_not_waiting` | | 只有等你处理时才能直接收尾 | pipeline `user` |
| `run.finish_no_worktree` | | 工作区还没建好，没有可以检查的改动 | pipeline `user` |
| `run.plan_not_waiting` | | 没有等待批准的方案 | pipeline `user` |
| `run.rework_not_now` | | 现在不能再改一轮 | pipeline `user` |
| `run.rework_note` | max:i | 说明需要 1 到 {max} 个字符，且不能有控制字符 | pipeline `user` |
| `run.rework_cap` | max:i | 这次运行已经用完 {max} 个步骤任务，不能再改一轮 *(reworded)* | pipeline `user` |
| `run.applying` | | 正在应用改动，等它完成 | pipeline `user` |
| `run.closed` | | 这次运行已经结束 | pipeline `user` |
| `run.sibling.applying` | | 另一条线路正在应用到项目，这一条不能同时采用 | runs `sibling_taken` |
| `run.sibling.applied` | | 这一组的另一条线路已经应用到项目，这一条不能再采用 | runs `sibling_taken` |
| `run.sibling.kept` | | 这一组的另一条线路已经保留为分支，这一条不能再采用 | runs `sibling_taken` |
| `run.record_unreadable` | name:s, path:s | 运行记录 {name} 无法读取，已移到 {path} | runs `RunStore::open` (audit only) |
| `run.save_failed` | detail:s | 保存运行记录失败：{detail} | runs `RunStore::put` |
| `run.setup_failed` | check:s, why:m, out:s? | 准备命令 {check} 失败：{why}{out, select, none {} other {⏎{out}}} | runs `failure_text` (`Why::SetupFailed`) |
| `run.stage.stopped_before` | | 这一步在开始前就被停止了 | runs `start_stage` |
| `run.stage.missing` | | 运行里没有这一步 | runs `start_stage` |
| `run.stage.provider_changed` | provider:s | 模型服务「{provider}」改过了（第三方或本地），这一步不能按开始时的设置运行 | runs `start_stage` |
| `run.stage.task_id_taken` | task:s | 这一步的任务标识 {task} 已被占用，可以重试 | runs `start_stage` |
| `run.worktree_gone` | | 工作区不见了 | runs `start_stage`, `verify`, `stage_exited` |
| `run.worktree_not_ready` | | 工作区还没建好 | runs `keep_branch`, `run_action`, `run_changes`, `reveal_run` |
| `run.worktree_deleted` | | 工作区已经删除了 | runs `reveal_run` |
| `run.clean_room_create` | cause:m | 净室工作区创建失败：{cause} | runs `clean_room` |
| `run.attempt_not_found` | | 找不到这一步 | runs `run_changes`, `run_inputs` |
| `run.no_checkpoint` | | 这一步还没有检查点 | runs `run_changes` |
| `run.no_patch` | | 还没有补丁 | runs `run_patch` |
| `run.lane_not_found` | lane:s | 找不到线路 {lane} 的运行 | runs `compare_runs` |
| `run.not_same_group` | | 这两个运行不是同一组「二选一」 | runs `compare_runs` |
| `run.path_form` | | 路径必须是仓库里的相对路径（/ 分隔，不能有 .. 或盘符） | runs `compare_runs` |
| `run.neither_changed` | | 两条线路都没有改这个文件 | runs `compare_runs` |
| `run.note.lane_no_worktree` | lane:s | 线路 {lane} 的工作区还没建好 | runs `compare_runs` (`Compare.notes`) |
| `run.note.lane_unreadable` | lane:s, cause:m? | 线路 {lane} 的改动读不出来{cause, select, none {} other {：{cause}}} | runs `compare_runs` (`Compare.notes`) |
| `run.note.other_lane_no_worktree` | | 还有一条线路没有建好工作区 | runs `compare_runs` (`Changes.reason`) |
| `run.inputs_too_big` | | 保存的交接包太大，和运行记录对不上，不显示 | runs `run_inputs` |
| `run.inputs_read` | detail:s | 读取交接包失败：{detail} | runs `run_inputs` |
| `run.inputs_sha` | | 保存的交接包和运行记录里的 sha256 不一致，不显示 | runs `run_inputs` |
| `run.inputs_not_utf8` | | 交接包不是 UTF-8 文本 | runs `run_inputs` |
| `run.activity.creating` | | 正在创建工作区 | runs `prepare` |
| `run.activity.setup` | check:s | 运行准备命令 {check} | runs `prepare` |
| `run.activity.baseline` | check:s | 基线检查 {check} | runs `prepare` |
| `run.activity.verify` | check:s | 内核检查 {check} | runs `verify` |
| `run.activity.clean_setup` | | 净室复检：准备依赖 | runs `clean_room` |
| `run.activity.clean_check` | check:s | 净室复检 {check} | runs `clean_room` |
| `run.activity.applying` | | 正在应用改动 | runs `apply_patch` |
| `run.activity.cleanup` | | 正在清理工作区 | runs `cleanup` |
| `run.invariant.internal` | what:d | 内部状态不一致（{what}）*(new)* | pipeline `invariant` (thirteen fixed English identifiers) |
| `run.invariant.scan_failed` | cause:m | 这一步的改动没能检查：{cause} *(new)* | pipeline `stage_exited` |
| `run.invariant.wider` | what:l | 流水线这一步的权限比它的角色本身更宽（{what, list}），已拒绝启动 | manifest `Manifest::within` |
| `run.invariant.worktree_not_own` | path:s | 流水线这一步的工作区不是这次运行自己的那个（{path}） | lib `create_task_inner` |
| `run.invariant.worktree_outside` | path:s | 流水线这一步的工作区不在工作树目录里（{path}） | lib `create_task_inner` |
| `run.invariant.task_id` | id:s | 流水线这一步的任务标识无效或已被使用：{id} | lib `create_task_inner` |
| `run.invariant.task_dir` | detail:s | 流水线这一步的任务目录无法创建：{detail} | lib `create_task_inner` |

### A.10 `host`

| Code | Args | zh-CN | From |
|---|---|---|---|
| `host.api_retry` | attempt:i, max:i, status:s? | 模型 API 重试 {attempt, int}/{max, int}（状态 {status, select, none {无响应} other {{status}}}） | agent-host `translate` |
| `host.model_error` | detail:s | 模型返回错误：{detail} | agent-host `translate` |
| `host.fatal` | detail:s | agent 进程出错：{detail} *(new)* | lib `on_host_message` (`fatal`) |

**Superseded (2026-12-25; the tree wins):** host protocol v2 has seven host codes (§3.3's addition), and these three are not built. 6.C1 adds host codes for the adapters' own fixed messages, beside v2's.

### A.11 Reserved for step 5 (`docs/controls-spec.md`)

Not in the registry until step 5 is built (or, if it was built first, until 6.0's rerun finds its literals). The zh-CN text is that spec's, after the two passes. `effort` is an effort id the UI shows as `effort.<level>` (§3.2).

**Built (2026-12-25), partly under other names; the registry is the reference and this table is history.** By the same name: `role.effort_order`, `policy.ask.question`, `policy.question_malformed`, `policy.ask.workflow` (without its `name` argument), `policy.workflow_off`, `policy.workflow_inline_only`, `policy.tool_off`, `policy.tool_unknown`, `policy.skill_off`, `policy.monitor_ws`, `policy.monitor_no_shell`, `policy.ask.monitor`. Under other names: `ctl.*` → `task.ctl.*`, and `ctl.interrupted`, `ctl.call_cancelled` → `task.perm.interrupted`, `task.perm.cancelled`; `question.*` → `task.question.*`; `task.job_failed` → `task.start.job`; `task.budget_reached` and `task.token_cap_reached` → `task.notice.budget_usd` and `task.notice.budget_tokens`; `net.*` → `net.gw.*`; `policy.skill_shell` → `policy.skill_shell_ask`; `policy.workflow_script_size` → `policy.workflow_size`; `policy.mcp_unregistered` → `policy.mcp_unknown`; `policy.agent_isolation` → about `policy.agent_option`; `run.stage_effort_cap` → `run.stage_effort_above_role`. Of these, `task.start.job` is registered but not yet emitted (defect 2 of §0.6.2), and several have no emitter at all (§3.2's addition).

| Code | Args | zh-CN | From (controls spec) |
|---|---|---|---|
| `role.effort_order` | | 默认强度不能高于最高强度 | `Role::validate` (§2.2) |
| `ctl.locked_stage` | | 流水线的步骤在启动流水线时就定好了，运行中不能改 | `ControlState.locked` (§4.1) |
| `ctl.task_starting` | | 任务还在启动 | taskctl (§4.2) |
| `ctl.host_silent` | | 主机没有回应这次修改 | taskctl `control` (§3.3) |
| `ctl.failed` | detail:s | 修改没有生效：{detail} | `Controls.failed` (§4.15) |
| `ctl.not_rememberable` | | 这个操作不能设为本任务内都允许 | `respond_permission_with` (§3.3) |
| `ctl.effort_cap` | effort:s | 这个任务的强度上限是「{effort}」 | `set_task_effort` (§4.2) |
| `ctl.effort_unsupported` | effort:s | 这个模型没有「{effort}」这一档 | `set_task_effort` (§4.2) |
| `ctl.fast_role` | role:s | 角色「{role}」不允许快速模式 | `set_task_fast` (§4.4) |
| `ctl.fast_first_party` | | 只有 Anthropic 的模型有快速模式 | `set_task_fast` (§4.4) |
| `ctl.fast_model` | | 这个模型没有快速模式 | `set_task_fast` (§4.4) |
| `ctl.ultracode_at_start` | | ultracode 只能在启动任务时打开 | `set_task_ultracode` (§4.5) |
| `ctl.interrupted` | | 已打断 | `retire_pending` (§4.9) |
| `ctl.interrupt_failed` | detail:s | 打断没有成功：{detail} | `interrupt_task` (§4.9) |
| `ctl.call_cancelled` | | 调用已取消 | `permission_cancelled` (§4.9) |
| `ctl.subtask_not_found` | | 找不到这个后台任务 | `stop_subtask` (§4.10) |
| `ctl.model_unpriced` | | 这个模型没有价格，不能在按美元限额的任务里换过去；先在模型服务里填上价格 | `set_task_model` (§4.11) |
| `question.gone` | | 这个问题已经回答过或已失效 | `answer_question` (§4.7) |
| `question.answers_invalid` | | 回答和问题对不上 *(new)* | `build_answers` (§2.1) |
| `task.job_failed` | detail:s | 无法把 agent 进程放进作业对象，任务没有启动：{detail} | `spawn_host` (§4.1) |
| `task.budget_reached` | spent:n, cap:n | 花费上限已到（{spent, money} / {cap, cap}），任务已停止 | `on_budget` (§4.13) |
| `task.token_cap_reached` | used:i, cap:i | token 上限已到（{used, compact} / {cap, compact}），任务已停止 *(new)* | `on_budget` (§4.13) |
| `policy.skill_shell` | | 技能或斜杠命令里内嵌的命令需要审批，这里没有人可以问，已拒绝 | skill gate (§4.6) |
| `policy.ask.question` | | 模型想问你一个问题 | `decide_in` (§4.7, §5.2) |
| `policy.question_malformed` | | 模型的提问格式不对 | `decide_in` (§5.2) |
| `policy.ask.workflow` | name:s?, max_agents:i | 运行工作流{name, select, none {（未命名）} other {「{name}」}}：多个 agent 并行，同时最多 {max_agents} 个 | `decide_in` (§5.2) |
| `policy.workflow_off` | | 这个任务没有打开 ultracode，不能运行工作流 | `decide_in` (§5.2) |
| `policy.workflow_inline_only` | | 只接受内联脚本的工作流，不接受预定义名称或脚本文件 | `decide_in` (§5.2) |
| `policy.workflow_script_size` | max:i | 工作流脚本为空，或者超过 {max, size} | `decide_in` (§5.2) |
| `policy.tool_off` | tool:s | Secure ADE 不提供 {tool} 这个工具 | `decide_in` (§5.2) |
| `policy.tool_unknown` | tool:s | 不在工具清单里的工具：{tool} | `decide_in` (§5.2) |
| `policy.mcp_unregistered` | tool:s | 没有登记的 MCP 工具：{tool} | `decide_in` (§5.2) |
| `policy.agent_isolation` | | 子 agent 不能使用独立工作区或云端环境 | `decide_in` (§5.2) |
| `policy.skill_off` | | Secure ADE 不提供技能；ultracode 任务里只能加载 workflow-authoring | `decide_in` (§5.2) |
| `policy.monitor_ws` | | Monitor 不能打开 WebSocket | `decide_in` (§5.2) |
| `policy.monitor_no_shell` | | 这个角色不能运行任意命令，也就不能用 Monitor 监视命令 | `decide_in` (§5.2) |
| `policy.ask.monitor` | | 持续监视一条命令的输出（每一行输出都会触发一次模型请求） | `decide_in` (§5.2) |
| `net.body_not_json` | | 模型网关：请求体不是 JSON | gateway (§6.7) |
| `net.no_model` | | 模型网关：请求里没有模型名 | gateway (§6.7) |
| `net.model_not_allowed` | model:s | 模型网关：这个任务不允许用模型 {model} | gateway (§6.7) |
| `net.budget_reached` | | 模型网关：任务已到花费上限 | gateway (§6.7) |
| `run.stage_effort_cap` | stage:s, effort:s | 「{stage}」的强度不能高于角色上限「{effort}」 | `validate_new_run` (M5.7) |

The unattended and web-content forms of a question are not codes of their own: `escalate` wraps `policy.ask.question` in `policy.unattended` or `policy.tainted`, as it does every other ask.

Not codes, and why:
- Built-in role names and summaries, stage names, tool names, suggested check names: UI keys by id (`role.<id>.name`, `stage.<kind>.name`, `tool.<id>`, `checks.suggested.<id>`), through the exact tables of §2.3.
- The thirteen invariant identifiers of `pipeline.rs` and the reasons of stale events: fixed English identifiers (0.3 item 7).
- Everything a model reads (§3.6).
