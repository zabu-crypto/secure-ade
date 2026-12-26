# Step 4 implementation notes

Where the build deviates from `docs/pipeline-spec.md`, and why. Newest last.

## Before M4.1 (orchestrator)

- `job.terminate()` in `on_host_exit` is in place (F2), and `spawn_host` now assigns the host to its Job
  **before** writing the config line, so nothing the host starts can escape the Job. `spawn_host` returns
  the job; `create_task` no longer creates it. `on_host_exit` still takes `&self` (the `Arc` change is M4.1).
- `roles::TEST_CONFIG_GLOBS` = the spec's list plus `cypress.config.*` and `ava.config.*`. General build
  configuration that may also configure tests (`vite.config.*`, `pyproject.toml`, `setup.cfg`,
  `package.json`) is deliberately **not** in it: in a pipeline with a Test stage the list becomes a hard
  deny for the implementer, which would stop it adding a dependency. Those files are covered by the
  patch's `Sensitive` flag instead (package.json is already in `default_protected`; M4.3 adds the others
  to the Sensitive list).

## M4.1 (git safety, view_changes, pre-existing fixes)

**Blanking or refusal (§7.1 Fallback).** `gitsafe::tests::hostile_config_is_inert` (git 2.56.1.windows.2) plants
`.git/hooks` and `core.hooksPath` hooks, config hooks (`hook.evil.command`/`.event`), `filter.evil.{clean,smudge,process}`
with `required = true` and `* filter=evil diff=evil merge=evil` in `.gitattributes`, `merge.evil.driver`, `diff.external`,
`diff.evil.{textconv,command}`, `core.fsmonitor`, `commit.gpgSign` + `gpg.program`, `log.showSignature` with a signed
commit. It then runs through gitsafe what the core does and what M4.3 will do (status, diff, log, show, ls-files,
`changes::changes`, `worktree add --no-checkout`, `read-tree -u --reset`, private-index `add -A`, `diff-index`,
pathspec-from-file checkout, `write-tree`, `commit-tree`, `update-ref`, `reset --hard`, `clean`, `diff --binary`,
`diff-tree`, `apply --check`/`apply`, a conflicting `merge` + `merge --abort`, `worktree remove`/`prune`). No marker appears.
A control then runs plain git on the same repository and every vector does fire. **Result: blanking ships.** Refusal
is used only for config that `-c` cannot override: a driver or hook name containing `=` (git splits `-c` at the first
`=`), control characters or non-UTF-8. `drivers()` errors, `run()` refuses, and `changes()` returns `git: false` with a
`reason` (test `names_git_cannot_override_are_refused`).

**Additions to §7.1, all found while testing:**
- **Config-based hooks (git ≥ 2.5x)** run even with `core.hooksPath` pointing at an empty folder. Every call sets
  `hook.<event>.enabled=false` for every event in githooks(5). Per git's docs that switches off all hooks of the event,
  named ones included, and git ignores unknown events. So hooks do not depend on enumeration and are not subject to the
  §14.2 race. Enumerated `hook.<name>.command/event` keys also get `hook.<name>.enabled=false` and `hook.<name>.event=`.
  The enumeration regex is extended to `hook\..+\.(command|event)`.
- More fixed `-c` settings: `log.showSignature=false` and `merge.verifySignatures=false` (log, show and merge would
  otherwise run `gpg.program` to verify), `core.useBuiltinFSMonitor=false` (older Git for Windows), and
  `author.*`/`committer.*` = Secure ADE (the repository cannot rename the core's checkpoint author).
- Global options `--no-pager --no-replace-objects`. `--ignore-submodules=dirty` on `diff`/`diff-index`/`diff-files`/`status`:
  checking a dirty submodule spawns git inside it, and the submodule's own config is not blanked.
- `--no-verify --no-gpg-sign` are not added to `merge --abort/--quit/--continue`, because git rejects extra arguments there.
- Environment: **every** inherited `GIT_*` variable is removed (not only the spec's list; e.g. `GIT_CONFIG_GLOBAL`,
  `GIT_ATTR_SOURCE`, `GIT_EXEC_PATH` and `GIT_TRACE*` also steer git), plus `SSH_ASKPASS`. `GIT_OPTIONAL_LOCKS=0` is set
  on every call: it only skips optional locks such as status refreshing the index. `GIT_NO_LAZY_FETCH=1` is set too.
- **`-C <work_tree>` whenever a work tree is given.** `git apply` does not need a work tree, so with only `--work-tree`
  it resolves patch paths in the process's current folder (the data dir) and fails. That is §7.6 step 2 exactly; the
  test caught it. The process still starts in the data dir; git changes into the work tree itself.
- The empty hooks folder is re-emptied (never following links) whenever something appears in it.
- `Git` has a `magic: bool` field (default false = `GIT_LITERAL_PATHSPECS=1`), plus constructors `discover`/`at`/
  `with_index`/`with_magic`. `run_paths(args, paths)` implements the pathspec-from-file rule. `drivers()` returns
  `Result` so that it can fail closed. Relative paths are refused.
- A blanked merge driver makes git try to spawn an empty command; that fails and git reports a conflict. Nothing runs.
- What remains subject to the accepted §14.2 race is the name-keyed filter and merge drivers only. Diff drivers are
  covered by `--no-ext-diff --no-textconv` whatever their names.

**`GitEnv`.** `Core` holds `git: Option<GitEnv>`. `Core::start` resolves it: absolute `git.exe` from absolute PATH entries
only, the version, and `data_dir/git-empty-hooks`. It logs `git: {exe, version}` or `git_error` in `app_start`. A missing
git does not stop the app: plain tasks work without a changes view, and `changes()` returns `git: false` with a reason.
The §7.2 "require git ≥ 2.25" (`gitsafe::MIN_VERSION`) is left to M4.3: refuse pipelines (preflight) rather than the whole app.

**`changes.rs`.**
- All git goes through gitsafe; the hostile test adds `filter.evil.clean` with `required`, a config hook and a `.git/hooks` hook (F4).
- `changes(env, wt)`/`changes_in(env, wt, only)` discover the repository once (`-C wt`), check that its work tree
  contains `wt`, then pass explicit `--git-dir`/`--work-tree`. A `.git` file or `core.worktree` rewritten between calls
  then cannot move later calls, which now feed the agent through view_changes. Test `core_worktree_cannot_widen_the_view`.
- `--relative`: a project that is a subfolder of a repository sees only its own files, with paths relative to it (before,
  the whole repository's changes were shown).
- `-z` parsing replaces the tab/brace parsing (renames, quoted names).
- Untracked files are read only if their real path is inside the worktree: git walks into folder junctions, and a
  junction needs no privilege. Test `untracked_files_behind_a_junction_are_not_read`.
- `Changes.reason: Option<String>` (omitted when None). The UI shows it as plain text in place of "not a git repository".

**`default_protected()`** adds `.git`, `.gitmodules`, `.gitattributes`, and also `**/.gitattributes`. A nested
attributes file can likewise assign drivers or mark code `-diff`, hiding it from the diff the user reviews.
**Policy** also denies writes whose path Windows would rewrite: a component ending in `.` or a space (`.git.` is `.git`),
or an 8.3 short name (`GIT~1`, `PACKAG~1.JSO`). Protected-path globs match names, so such aliases bypassed every
protected entry; this predates M4.1. Tests `dot_git_file_and_gitattributes_protected`, `view_changes_allowed_everywhere`.

**RPC whitelist** (`rpc_methods_are_whitelisted` done here, not left to M4.5). `on_host_message` parses the method into
an `Rpc` enum. Unknown methods are refused and audited (`rpc_refused`). `run_check` and `view_changes` are answered on
a worker thread (`Rpc::slow`). M4.3 adds `stage_inputs`/`stage_submit` to the enum and the test.

**view_changes.** For a plain task, `since` is accepted and ignored: there is no run base or stage (M4.3 adds the stage
scope). `path` is lenient about form (`./`, `\`, trailing `/`) but strict about where it points: relative, no `..`, `:`,
drive or control characters, at most 200 characters, and literal (a glob is a file name). Paging is by characters
(30 000), ending with `… N more characters; call again with offset=K`. The text starts with a file summary, then the
diff. Errors (no git, not a repository, config refused) come back as tool errors. The logic is `changes::view_changes`,
unit-tested in `view_changes_tool`.

**e2e-memory** now runs the reviewer's `view_changes` (step 5, so the final text moved to step 6) against a worktree
that is a git repository with a required clean filter planted in its config. New check 15: allowed by policy, the core's
diff is returned, and the filter never ran. The baseline for that script is now **15/15**.

**`on_host_exit`** now takes `self: &Arc<Self>`; the Job terminate is unchanged.

**Open after M4.1:**
- `hostile_config_is_inert` runs the raw git commands M4.3 will use. Once `worktree.rs` exists, M4.3 should call its
  real functions (create, scan_and_snapshot, diff, patch, apply, keep, remove) in the same test, per §12.1.
- git's own diff of **tracked** paths follows folder junctions too: a tracked folder replaced by a junction makes
  `git diff` read the target. The core reads it as the user. Not new (the policy's Read check is also lexical), but
  it matters once M2 runs agents under a sandbox account.
- No timeout on core git calls. They run on worker threads (view_changes) or in the UI's changes request.

## M4.2 (manifest, memory, plan, policy, lib.rs hooks)

Checklist items 4–7 of §13. Done: `Filesystem.deny`, `Tools.unattended/tainted`, `Manifest.stage`, `run_deny()`,
`Manifest::within`; `PROMPT_TAGS` (shared by `neutralize` and `plan::quote`), `reveal_hidden`, `Project.setup`,
`Handoff.run`; `Item.runs`/`RUNS_KEPT`/`add_run`; the deny-glob rule, stage tool rules, `Ctx`/`decide_ctx`; in lib.rs
`build_manifest`, `create_task` = `create_task_inner(req, None)`, `check_env`, `run_checks_offline`. Plain tasks behave as
before; the four e2e scripts pass unchanged.

**`pipeline.rs` exists early** with only what these hooks need: `StageKind` (`name`, `submit_tool`, `default_role`,
`caps`), `StageRef`, `AutoDenied`, `CheckOut`, `TAIL_CHARS` and `role_fits` (spec S2: `create_task_inner` calls it, so it
could not wait). M4.3 adds the rest of §2.1 and the pure functions.

**`within`** does not compare `worktree` (the stage moves to the run's tree by design). `create_task_inner` checks it
instead: the canonical worktree must equal `StageCtx.worktree`, and must not be, contain or sit inside the project root.
"Under `worktrees_dir`" is left to M4.3, which adds `CoreConfig.worktrees_dir`. `within` treats an empty stage
`writable` under a non-empty base as wider, limits `None` as "no limit", and compares `network.allow` normalized.

**`run_checks_offline`** signature differs from §9 hook 6: `fn run_checks_offline(&self, root, ids: &[String], project,
allow: Vec<String>, who: ChecksFor, progress: &dyn Fn(&str), cancelled: &dyn Fn() -> bool) -> Vec<CheckOut>`.
`ChecksFor::Gate { phase }` | `ChecksFor::Run { run, purpose, attempt: Option<u32> }` replaces `purpose: &str, run:
Option<&str>` (a gate needs its phase id for the audit and the token label); `progress` drives `GateProgress`. Ids, not
`CheckReq`: `must_pass` is the caller's business. Audit: gate entries keep exactly their old fields
(`gate, project, check, command, ok, exit_code, ms, timed_out`); run entries add `run, purpose, attempt?, project, allow`
(e2e 21 needs `allow: []`). A check the project no longer has, or cancelled before it starts, fails without running and
without an audit entry (as the gate did). `tail` (≤ `TAIL_CHARS`, failing checks only) has the gateway token replaced by
`[check-token]`. `moved` and `baseline_ok` are left to the caller (verify). `check_env(token)` is a `&self` method (needs
the gateway port); `run_check` uses it too.

**`StartError`** (`pub(crate)`): `Refused(String)` or `Invariant(String)`. `create_task` maps it back to the old
`String`. `create_task_inner` audits `invariant_violation {run, attempt, task_id, detail}` itself for: `within` failing,
the worktree check above, a task id that is not `[a-z0-9-]{2,40}` or is already used (in `tasks` or on disk), and the
task directory not being creatable (`create_dir`, which claims the id). runs.rs (M4.3) must not log it a second time;
`role_fits` failing is `Refused` (not an invariant: the role may have been edited) and is not audited here.

**Task fields added now:** `stage: Option<StageCtx>`, `sealed: AtomicBool`, `auto_denied: Mutex<Vec<AutoDenied>>`,
`saw_private`. Left to M4.3: `inputs_read`, `submits`, `artifact`, `approved_writes`, `end_reason`, `TaskInfo.stage`.
- `saw_private` is an `AtomicBool`, not a `bool`: it is set at start when the notes the task can see (prompt or
  memory_search, i.e. after third-party withholding, before the prompt's selection) include a `no_third_party` one, and
  again when a `memory_search` returns such a note approved after the start. A third-party task never sees those notes,
  so it is never marked. Propagation through stage inputs (a first-party stage that read a `saw_private` stage's words)
  is for `select_inputs`/`StageCtx` in M4.3.
- `denied` counts only policy, sealed and user denials; escalated ones (`unattended`, `tainted`) go to `auto_denied`.
- A sealed task also has every **RPC** refused (`rpc_refused` with `by: "sealed"`), not only tool calls: the host is
  untrusted and could call `run_check` without asking. And `respond_permission` turns an approval that arrives after the
  seal into a denial (`by: "sealed"`), so an Ask pending at submit time cannot change the submitted tree.

**`decide_ctx`.** The tainted denial's English text says why ("this stage has seen content from the web, so nothing that
needs approval is allowed…") instead of repeating the unattended sentence; the Chinese is 「会话含网页内容：{r}，已自动拒绝」.
`decide` itself is unchanged for plain tasks apart from the stage-tool arms: `stage_inputs` and `submit_*` are now Deny
for a plain task (they were "unknown MCP tool", Ask).

**Host config** gains `stage {run, attempt, kind, round, maxRounds, submitTool, inputs}` and `stageBlock` only for stage
tasks (absent, not null, for plain tasks), and `canPlan` is false whenever `stage` is set. `agent-host/main.ts` is not
changed (M4.3). `task_created` for a stage adds `run, attempt, stage` (the kind) and also `round`.

**Smaller items.**
- `Project.setup` is trimmed, empty becomes None, and it must name one of the project's checks (`validate_project`);
  `project_saved` audits `setup` when set. The UI's `Project` type does not have it yet; the UI saves projects by
  spreading the loaded object, so a set value survives. ade-headless writes `setup: None` when it replaces checks.
- `Item.runs` is not in `Item.tasks`, and a stage task is not added to `Item.tasks` (no `add_task` with a ctx).
- A plain task's `manifest.yaml` now always has `tools.unattended: false` and `tools.tainted: false` (§2.3 serializes them
  always); `deny` and `stage` are omitted when empty. Old manifests without them load (`old_manifests_still_load`).
- `reveal_hidden` returns `(text, found)` and lives in memory.rs (the task list puts it there; §2.1 lists it under
  pipeline.rs, which re-exports it). `is_hidden_char` is public for the UI-side parity test M4.4 may want.
- Tests added: `within_detects_each_widening`, `old_manifests_still_load`, `merge_keeps_runs`,
  `add_run_caps_and_sets_doing`, `project_setup_must_be_a_check`, `prompt_tags_shared`, `hidden_characters_are_revealed`,
  `deny_globs_beat_writable_and_auto_edit`, `stage_tools_only_in_matching_stage`, `escalation_unattended_and_tainted`,
  `sealed_denies_everything`, `stage_kinds_name_their_tools_roles_and_caps`, `role_fits_rejects_writing_reviewer_and_wide_tester`,
  `stage_manifest_never_wider` (§6 S1 property: every built-in role plus a maximal custom role × no phase / phase edit
  {as role, none, ask, auto} with and without web and extra protect × auto_edit × allow_web × each stage kind × tester ×
  unattended × tainted; `within` holds and no probe is decided more permissively for the stage, with and without runtime
  taint; sealed denies all; project-root paths are unreachable), `stage_start_refuses_a_misfit_role_or_a_foreign_worktree`
  and `run_checks_offline_audits_scrubs_and_keeps_failing_tails` (both start a real `Core` in a temp folder; no host
  is spawned). Workspace: 69 tests.

**Open after M4.2:**
- `worktrees_dir` containment of a stage worktree (M4.3).
- `agent-host/main.ts` stage tools and `stageBlock` in `systemAppend` (M4.3); the UI types for `setup`, `runs`, `deny`,
  `unattended`, `tainted` and `stage` (M4.4).
- runs.rs must create `StageCtx.worktree` canonical (as `check_root` returns it), or the start is an invariant failure.

## M4.3 (worktree.rs)

Checklist item 8 of §13. `worktree.rs`: `prepare_dir`, `inspect` (preflight's git facts), `create`,
`config_fingerprint`/`config_changed`, `ignored_dirs`, `scan_and_snapshot`, `reset`, `moved`, `diff`,
`build_patch`/`read_patch`, `apply_check`/`apply`/`reverse_check`, `keep`, `remove`, `collect_orphans`. Types in
pipeline.rs: `FileStat`, `WorktreeInfo`, `Scan`, `FlagKind`, `PatchFlag`, `PatchInfo`, `MAX_PATCH_BYTES` (5 MB). Nothing
calls the module yet (runs.rs is item 10). Also: `gitsafe::Git::run_found` (exit 1 means "nothing found", for
`check-ignore`); `changes::parse_files`/`clip_diff` extracted without behaviour change, so run diffs share the task diff's
parsing and 512 KB clip. The rest of §2.1 and the pure functions stay with item 9 (the M4.2 note expected them here).

**Links (stricter than §7.4).** Git for Windows treats a junction as a folder: `add -A` and `ls-files -o` read what an
untracked junction points at, and `reset --hard`/`checkout` delete or write *through* a junction standing where a tracked
file or one of its folders should be (verified with git 2.56.1: `reset --hard` emptied the target of a junction put in
place of a tracked file; `checkout` wrote into the target of a junction put in place of a tracked file's folder). So
before git reads or writes a tree the core walks it itself, level by level, never through a link, with one
`check-ignore --stdin -z` per level, and removes as links every link outside ignored folders and every link on the way
to a tracked path inside an ignored folder. Ignored links (pnpm's in `node_modules`) stay. Removed links are listed in
`Scan.reverted`: a checkpoint never holds a link, or what one pointed at.

**Ignore files (replaces §7.4 step 3.1).** `ls-files -o -i --exclude-standard :(glob)**/.gitignore` is not used: it walks
junctions, and its `--directory` output mixes folders and files. Instead tracked `.gitignore`/`.gitattributes` are put
back to `prev` first (unless `allowed`), without a walk; the walk then finds untracked ones and deletes those git ignores
(they hide themselves while they hide others; deleted even when allowed) and those not `allowed`. A deletion changes
what is ignored, so the walk repeats, at most 1 + 3 rounds, else 「无法撤回越权改动」. Only then `add -A`. Since every
pass starts with `read-tree <prev>`, the spec's `rm --cached` is not needed. **Nested repositories:** a `.git` below the
top (`git init`, scaffolding) is removed so `add -A` stores the files, not a gitlink; a changed gitlink is always out of
scope. `check-ignore` runs without the global literal-pathspec mode (it refuses it, and it refuses all magic except
`:/` itself); names starting with ':' cannot exist on NTFS and are not asked about.

**No `reset --hard`; refs with `--no-deref` (§7.4 steps 4–5, §7.6).** An agent's git can make the tree's HEAD
(`<common>\worktrees\<name>\HEAD`) a symbolic ref to a user branch, and `reset --hard` then moves that branch
(verified). `update-ref -d` on a symbolic `refs/ade/<run>` deletes the branch it names (verified), and a create-only
`update-ref <ref> <oid> ""` through a dangling symbolic ref creates its target (verified). So the tree goes to a commit
with `read-tree -u --reset <commit>` through the private index, the tree's own index is rebuilt with `read-tree <commit>`
(whatever the agent staged is dropped), HEAD is set with `update-ref --no-deref HEAD`, then `clean -ffdq` with the
private index (`-ff`: nested repositories are already gone). Every core `update-ref` uses `--no-deref`. `refs/ade/<run>`
is set without §7.4's old-value check: the run's recorded head is the truth, and the agent's git can move the ref, so a
mismatch would only stall the run. Stale `index.lock`/`HEAD.lock` in the tree's git dir (left by a killed agent git) are
removed first.

**`reset(env, wt, commit, index)`** is what §7.3 step 4 (after the baseline) and §7.5 (a check moved the tree) should
call instead of `reset --hard <commit>` + `clean -fd`: gitfile, links, ignore files and nested repositories as in a scan,
then a folder where git writes a file (or a file where it needs a folder) is removed without following, then the
checkout above. **`moved(env, wt, commit, index)`** replaces `diff --quiet HEAD` (HEAD is agent-writable): tracked
differences against the explicit commit, plus links and repositories git would walk into, reported without changing
anything. runs.rs: call `moved` after each verify check, `reset` when it is not empty, and `reset` once after the last
check.

**Creation (§7.2).** `create(env, common, root, dir, name, base, hidden_ref)`: `dir` must be the canonical worktrees
folder (`prepare_dir` at start: create, then `check_root`, which also refuses overlapping the data dir), and must not
overlap the project root, its git dir or the data dir; `name` is `r-[a-z0-9-]+` (≤ 48) and every revision a full id, so
neither can be an option. Step 7's canonical-path check runs *before* `read-tree -u` (a junction put in place of the new
folder would redirect the checkout); `git_dir` is taken from the gitfile git just wrote (absolute, or relative for
`worktree.useRelativePaths`), canonicalized, and must be a direct child of `<common>\worktrees`. Any later failure rolls
back (folder without following, prune, admin folder, ref). `hidden_ref = false` for the clean room. **Git version:**
`inspect` requires git ≥ 2.26 (`worktree::MIN_GIT`), because `add`/`checkout --pathspec-from-file` need 2.26 (§7.2 says
2.25; `gitsafe::MIN_VERSION` stays 2.25 for plain tasks). Its error for a folder that is not a repository contains
「需要 git」. **Fixed config:** gitsafe now also passes `core.fileMode=false` (NTFS has no executable bit; a repository
copied from Linux would show every 755 file as changed) and `core.sparseCheckout=false` (sparse patterns live in the
tree's git dir, which the agent can write and which is not fingerprinted).

**Fingerprint.** Also covers `<common>\config.worktree`, `worktrees\<name>\commondir` (it can point the tree's git dir at
another repository) and `hooks\` recursively (links hashed as links, never followed; capped). `WorktreeInfo.config_files`
(serde default) keeps the per-file hashes so `config_changed` names the changed, added and removed files
(`Why::GitConfigChanged{files}`).

**Patch and apply (§7.5–7.6).** `build_patch` also forces `--no-color --src-prefix=a/ --dst-prefix=b/ --submodule=short`
(config such as `diff.noprefix`, `color.diff=always` or `diff.submodule=log` cannot change the bytes or run git in a
submodule) and writes atomically. Flags beyond §7.5: `run_deny()` matches are Sensitive (`**/.gitignore`);
`**/package.json`, `**/vite.config.*`, `**/pyproject.toml`, `**/setup.cfg` are Sensitive 「可能改变测试运行方式的配置」
(the M4.2 note; superseded in Fix round 4 by `manifest::BUILD_CONFIG_GLOBS`, 「改变构建或测试方式的配置」); `ExistingTestChanged` also for a type change (T). HiddenChars lines are new-file line numbers, ≤ 50 per
file. `apply*` take the stored bytes (`read_patch` re-checks the sha: 「改动刚刚变了，请重新查看」); more than
`MAX_PATCH_BYTES` or any gitlink header → `ApplyError::Refused`; the paths come from `apply --numstat -z`, and an invalid
path or a link (junction) on the way to one in the project → `Refused` before git writes anything. Fixed
`--whitespace=nowarn --no-ignore-whitespace`, so `apply.whitespace=fix` cannot change what is written. A failed check is
`ApplyError::Conflict(files)` (from git's messages; all patch files when none is named).

**Remove and orphans.** `remove(env, wt, worktrees_dir)` has no `hidden_ref` flag: it deletes `refs/ade/<name>` when
there is one (skipped when the repository itself is gone). Only a tree directly inside `worktrees_dir`; its links are
removed first (in testing `git worktree remove --force` did not follow junctions but left the folder behind), then
`worktree remove --force --force` (a locked tree too), `remove_dir_all` for what remains, `prune`, the admin folder if
prune kept it (only with no link on the way), the ref. `collect_orphans(env, worktrees_dir, keep, commons) -> (removed,
failed)` removes `r-*` entries directly inside `worktrees_dir` not in `keep` (a link as a link), prunes each project and
deletes `refs/ade/<removed>`. The caller deletes `runs/<id>/scan.index`.

**Tests** (temp repos in the system temp folder; junctions with `cmd /c mklink /J` inside each test's folder, removed
with it): the ten listed in the task, plus `reset_and_moved_undo_check_changes`, `symbolic_refs_never_move_user_branches`,
`repository_settings_do_not_invent_changes` (fails without the two fixed settings), `parsers_and_names` and
`pipeline::tests::patch_types_have_the_wire_shape`. `hostile_config_is_inert` also runs `inspect`, `create`,
`scan_and_snapshot`, `diff`, `build_patch`, `apply_check`, `apply`, `reverse_check`, `keep` and `remove` under the hostile
config (no marker fires; the control still fires). Workspace: 84 tests. The four e2e scripts pass unchanged.

**Open after M4.3:**
- runs.rs: hold the repo lock around every call; save `wt.head = scan.commit` (the module never writes run state); use
  `moved`/`reset` as above; treat `ApplyError::Refused` as not applied; delete `scan.index` after `remove`.
- A stage worktree under `worktrees_dir` (the M4.2 item) needs `CoreConfig.worktrees_dir`, which is item 11.
- Not fingerprinted: the user's global and system git config, and the global excludes file
  (`%USERPROFILE%\.config\git\ignore`). An agent (no sandbox in M1) could write them to hide files from a snapshot; hidden
  files are not in the patch, and the clean room runs the checks without them. Likewise, the agent's git can move other
  refs of the repository through its tree (`git branch -f`); the core never reads a ref it did not record.
- `add -A` reads hard links in the tree (content only; git's writes replace a file, never its link target).
- Cost: every scan re-hashes the whole tree (the private index starts without stat data, as §7.4 says) and the walk
  costs one `check-ignore` per directory level; `remove` walks the tree for links first.
- `diff A B` without a work tree reads `.gitattributes` from git's working directory, the data dir; harmless while the
  data dir holds none.

## M4.4 (pipeline.rs)

`pipeline.rs` is now the whole pure module (§2.1, §4, §5): types, `resolve_stages`/`resolve_lanes`, `role_fits`,
`validate_new_run`, `build_spec`, `new_run`, `parse_submission`, `select_inputs`, `render_inputs`, `stage_block`,
`first_message`, `nudge_text`, `stage_deny`, `step`, `check_apply`/`check_keep`, `grade`, `item_done`. No I/O and no
clock or randomness: a stage task id is `t<secs>-<first 6 hex of sha256("run.id:n:now")>`, so `step` is deterministic.
What lib.rs, manifest.rs, policy.rs and worktree.rs import from it is unchanged; no other file was touched.

**Signatures (§2.1).**
- `validate_new_run(req, project, active: Option<&Phase>, item: Option<(&Phase, &Item)>, roles, providers: &[(Provider,
  bool)], open_runs, item_busy)`. The active phase's rules (roles, `edit: none`, `edit: ask` with unattended) bind every
  stage with or without an item, as `create_task_inner` re-applies them at each `StartStage`; the item's own phase must
  not be Pending. An item check that the project no longer has is an error, and so is an explicit `must_pass: false` on
  an item check. Lane B counts as a second open run.
- `render_inputs(run, stage_idx, round, refs, consumer_third_party)`: the wrapper names the receiving stage and round.
- `parse_submission(kind, &Value, &SubmitCtx)`: `kind` is the stage's; the value's own `kind` must match it. `SubmitCtx`
  also carries `submits`, `inputs_count`, `inputs_read`, `known_findings`, `after_web`, `saw_private`, `at_ms`. The gates
  run in the order kind → 10 submit calls → inputs read.
- `step(&Run, Event, now) -> Result<(Run, Vec<Effect>), Rejected { reason, run: Option<Box<Run>> }>`: a stale `TurnEnded`
  still records its cost (`run` is `Some` then and must be saved).

**Events, states and effects.**
- `TaskExited { task, exit: StageExit { exit, scan: Option<Result<Scan, String>>, used_web, denied, auto_denied,
  audit_head } }`. A missing or failed scan gives `NeedsYou(Invariant)`: nothing continues from a tree the core could not
  check.
- New events. `VerifyFailed { epoch, error }` → `NeedsYou(VerifyFailed)`, and Resume runs the verify again.
  `KeepFailed { epoch, error }` → `NeedsYou(KeepFailed)`, outcome cleared, `cleanup_pending = false`.
  `ConfigAccepted { fp, files }` is the only way out of `GitConfigChanged`: it re-baselines `wt.config_fp`/`config_files`,
  bumps the epoch and continues the stored retry. runs.rs maps the user's Resume there to `ConfigAccepted`; `step` refuses
  `User(Resume)` and also `Finish` in `GitConfigChanged` (the table allows Finish; nothing should go on from that tree
  before the user accepts the change). Keep and Discard stay available.
- `RunState::NeedsYou { why, retry: Option<Retry> }` with `Retry = Prepare | Stage{idx} | Verify{clean_room} |
  AfterStage{attempt}`: what Resume picks up. `Why` gains `VerifyFailed` and `KeepFailed`. `Applying` is a unit variant;
  `Outcome::Applied.forced` is `grade == Red`.
- `Effect::StartStage` carries everything runs.rs needs, rendered by `step`: `kind, round, cap_usd, unattended,
  tainted_in, private_in, deny, note, block, inputs, inputs_count, message`. `deny = stage_deny()`: `run_deny()` +
  `wt.ignored_dirs` + (implement in a run with a Test stage) `TEST_GLOBS ∪ TEST_CONFIG_GLOBS`.
- The epoch is bumped by every accepted user action, `Restarted`, `ConfigAccepted` and `SiblingChosen`. `Prepared`,
  `Verified`, `VerifyFailed`, `Applied` and `KeepFailed` must carry the current one.

**§4.2 table changes, for totality and safety.**
- `Discard`/`SiblingChosen` are refused in `Closing` too: the table allows them, but they would overwrite an `Applied` or
  `KeptBranch` outcome. `SiblingChosen` is stale for a run without `group`.
- In `Closing` with the discarded stage still live: its `TaskExited` finalizes it `UserStopped` and emits `Cleanup`, and
  so does its `StageStartFailed` (as `StartFailed`). `CleanedUp` is stale until then. `Restarted` finalizes it
  `Interrupted` and emits `Cleanup`.
- `WorktreeCreated` records `wt` only when none is recorded, or for the same path before any attempt: a late record never
  replaces the tree a run worked in. In `Closing`/`Closed` it emits `Cleanup`, unless a stage still runs in the tree.
- `Stop` after the stage had submitted → `NeedsYou(Stopped)` with `retry AfterStage`, and Resume continues from the
  submission. A `HostFailed` attempt that had submitted routes normally; only one without an artifact is retried.
- User `Rework` is refused at 16 attempts, and `round` saturates. The note goes to every stage of that round. The
  latest `attended` choice also holds for later automatic rounds. Grade, issues, patch and `apply_conflict` are
  cleared, because they belonged to the old head.
- `Verified` must be for `wt.head` (else Invariant). A clean-room verify with head ≠ base needs a patch of exactly
  base..head (else Invariant).

**Checks, grade and issues.**
- `normalize_verify` judges from the run's own checks, and a check missing from the results failed.
  - `failed` = changed tracked files, or must-pass and not passed.
  - `regressed` = not passed but passed at base; a guard with no base result counts as passed.
  - A must-pass check that passed at base is in both lists (e2e check 10 expects `regressed == ["unit"]`), and the
    `Regressed` issue leaves out ids already in `ChecksFailed`.
- `grade()` derives the issues from facts:
  - the clean-room verify of the head (none → `CleanRoomFailed{[]}`, Red);
  - the latest review whose `commit_before == head` (a review of an older head counts as `ReviewMissing`);
  - disputes in the latest change, no checks, a skipped plan, taint;
  - the loop's own `RoundsExhausted/ChecksFailed/Regressed/BudgetExhausted/AttemptCap` from `run.issues`.

  `BudgetExhausted` is pushed only when the run finishes because of it; `NeedsYou(Budget)` carries no issue. Low findings
  alone stay Green.
- `item_done(run, item_checks)` also needs `setup_ok != false` in that clean-room verify.

**Inputs and rendering (§5.2–5.6).**
- What the implementer gets in a user round: the latest verify, the latest review of an earlier round, the tester's
  report and its own last submission.
- Taint uses `attempt_tainted = tainted_in || used_web || artifact.after_web`, so it travels any number of hops and
  facts-only inputs carry it too.
  - A plan forces approval when its attempt is tainted, not only on `artifact.after_web`.
  - `run.tainted` also takes `used_web` at exit: an agent that read the web but never submitted.
- Privacy works the same way: `attempt_private = private_in || artifact.saw_private`. `private_in` is set only for
  first-party receivers; a third-party receiver gets the withheld line instead. `StageSpec.third_party` is frozen at
  start_run and decides the withholding.
- Rendering goes beyond §5.4:
  - other control characters and U+2028/2029 are also shown as `⟦U+XXXX⟧`, so only `\n` can start a line;
  - attribute values are filtered to `[A-Za-z0-9-._:/@+~[]]`, and check and run ids in core text to `[a-z0-9-]`;
  - a verify block gets `taint="web"` and the line when the work it checked is tainted;
  - blocks with no agent words say `by="secure-ade"`;
  - extra core lines: the attempt's end reason, the endorsement, the reviewer's verdict, the clean-room form of the
    checks line, and "N more inputs were left out" when whole blocks had to go.
- The user's edited steps form the `p` block (`by="user"`, neutralized and revealed but not prefixed). It is followed by
  the planner's block, whose steps are labelled "Steps as proposed, before the user's edits". The intro then adds
  `Blocks with by="user" hold the user's own words.`
- The cap: fields are clipped with `…(clipped)` at 1500/600/240/100/40 characters in turn until everything fits in
  24 000. After that, whole blocks are left out, so each block keeps its one closer.
- `stage_block` reproduces the §5.3 example exactly for that case. Other cases get their own lines:
  - stages that do not write: "Secure ADE reverts any file change made during this stage";
  - a run without checks;
  - a run without a tester: the implementer is told test files need approval;
  - 0 or 1 inputs;
  - rounds past `max_rounds`: "an extra round the user asked for";
  - the unattended line for stages other than implement;
  - a tainted-inputs line.

**Submissions (§5.1).**
- One-line fields refuse every control character. Multi-line fields allow `\n` and `\t` (`\r\n` becomes `\n`) and
  refuse the rest.
- `summary` and a finding's `detail` are required. `needs` entries are `{what}` objects. A leading `./` is dropped from
  paths.
- `addressed[].finding` matches case-insensitively and is stored with the run's spelling.
- Finding ids `F<round>.<n>` continue after the ids the round already has, and agents' own ids are ignored. `anchored`
  means the file is in `head_files` and the line lies within it.

**Smaller choices.**
- `resolve_lanes` gives lane B its own implementer: its provider and model, else lane A's implement provider with lane
  B's model. Lane B's review is again from another vendor than lane B's implementer.
- An explicit review provider without a model gets that provider's first model.
- `allow_hosts` is checked by `host_ok` in pipeline.rs, a copy of the rule in `Manifest::validate`, so that manifest.rs
  stays untouched; stage manifests are still validated there.
- `Run.loops` (`Loop { from_round, to_round, cause: Checks{verify, after, round} | Review{attempt, high, medium} |
  User{note, attended, extra_usd}, at_ms }`) is the source for the `run_loop` audit.
- `Attempt` gains `private_in` and `used_web` (serde default).

**Tests.** pipeline.rs has 39 new unit tests: every one §12.1 lists for pipeline.rs, plus
`build_spec_forces_item_checks_and_skips_setup`, `decision_checks_are_pure_and_ordered`,
`stage_deny_covers_git_ignored_dirs_and_tests_for_the_implementer`,
`git_config_change_verify_and_keep_failures_wait_for_the_user`, `caps_bound_rounds_attempts_budget_and_time` and
`run_record_round_trips`.

`never_two_live_stage_tasks` uses splitmix64 and plays 4000 random runs of up to 120 events each (~140 000 steps,
~10 000 stage starts). 75% of events are what the core would send next; 25% are anything, including stale tasks and
epochs. The test tracks the live task as the outside world sees it and checks that:
- no `StartStage` is emitted while a task is live, and no `Cleanup` runs under a live task;
- `live_attempt()` agrees with the outside world;
- task ids never repeat;
- `Closed` is final;
- every state and every `Why` is reached.

Workspace: 123 tests.

**Open for runs.rs (item 10).**
- Persist the run before running its effects. When an effect fails, skip the rest of that batch (a failed `KeepBranch`
  must not be followed by `Cleanup`) and send the matching event (`VerifyFailed`, `KeepFailed`, `StageStartFailed`).
- `new_run` returns a `Preparing` run with no effects: runs.rs runs `Prepare` itself.
- A `Prepare` or `Verify` may still be running when `Cleanup` starts: hold the repo lock, and check the epoch before
  using the tree.
- Map Resume in `GitConfigChanged` to `ConfigAccepted` with the new fingerprint.
- Send `StageStartFailed` when:
  - a provider's third-party status no longer matches `StageSpec.third_party`;
  - a task id collides (same second, same hash prefix).
- Seed `Task.saw_private` from `private_in` and `used_web` from `tainted_in`. Pass the task's `after_web`/`saw_private`
  into `SubmitCtx`.
- `MarkItemDone` calls `item_done` with the item's checks at that time.
- run.json floats can come back one ulp off (serde_json without `float_roundtrip`). This is harmless: `spent_usd` is
  recomputed from the attempts.

## M4.5 (runs.rs, lib.rs hooks)

Checklist items 10 and 11. `crates/ade-core/src/runs.rs` is new: the run records, the driver (`run_event`), the effect
executor, the stage RPCs and the public API (`preflight_run`, `start_run`, `list_runs`, `run_action`, `run_changes`,
`run_patch`, `reveal_run`). lib.rs got the hooks of §9 (Task fields, `result` → `TurnEnded`, `decide_ctx` with
`auto_denied`, `approved_writes`, the `on_host_exit` stage branch, `UiEvent::{Run, RunRemoved, RunActivity}`, delete
guards, `TaskInfo.stage`, `CoreConfig.worktrees_dir`, restart handling in `Core::start`). `compare_runs` is M4.9; the
host's stage tools (item 12), the headless flags (13), e2e-pipeline (14) and the Tauri commands (15) are not done here.

**Differences from the spec, and decisions.**
- **`Event::StageInvariant { task, detail }`** (pipeline.rs). `create_task_inner` refusing a stage as wider than its
  role, or in a foreign tree, is not a `StageStartFailed`: Resume would start it the same way again. The attempt ends
  `StartFailed`, the run goes to `NeedsYou(Invariant)` with no retry (in `Closing` it cleans up). An id already in use is
  different: runs.rs checks it before `create_task_inner` and sends `StageStartFailed` (a new attempt gets a new id);
  `create_task_inner` still refuses a taken id as an invariant, as the last line.
- **Restart while keeping.** `Restarted` in `Closing` with outcome `KeptBranch` now runs `KeepBranch` before `Cleanup`:
  a crash between the user's Keep and the branch would otherwise delete the tree with the work. `KeepBranch` counts an
  existing `ade/<run>` at the run's head as made; Keep's environment check refuses whenever `ade/<id>` exists.
- **`ApplyError::Refused(why)`** → `Applied(Err([why]))`: nothing was written; the reason is the one entry the user sees.
- **Effects.** Each batch runs on a new thread, and a per-run effect lock (`run_locks`) keeps batches of one run in
  order. Lock order: run effect lock → repo lock (every core git call on that repository) → `runs`/`tasks`/`store`/audit,
  each briefly. `runs` is held while run.json is written, audited and emitted (§4.1), never while starting or stopping a
  task or running git. A failing effect sends its event (`Prepared(Err)`, `VerifyFailed`, `KeepFailed`,
  `StageStartFailed`/`StageInvariant`, `Applied(Err)`, `CleanedUp{ok:false}`) and the rest of the batch is skipped; an
  effect that finds its epoch stale stops silently. Long checks get `cancelled = run_epoch != epoch`.
- **Stale events.** A rejected event that still changed the run (the cost of a stale turn) is saved and emitted.
  `run_stale_event` also has `reason`. A refused user action is audited once, as `run_action_refused`.
- **Prepare.** The base is HEAD when Prepare runs (inspected again under the repo lock), not the preflight's. A tree or
  `refs/ade/<id>` a crash left before its record is removed first (`worktree::remove_unrecorded`). A recorded tree that
  still verifies is reused and reset to its head. After setup and after every baseline, verify and clean-room check,
  `worktree::moved` decides `moved` and `reset` puts the tree back (the spec's `diff --quiet HEAD`, but also links and
  nested repositories); a final reset follows the last check.
- **Verify.** With no checks, no clean room is made (§7.5 "if there are checks"); the patch is still built. A leftover
  `<id>-v` is removed before the clean room is made; its private `clean.index` is deleted after.
- **Stage `view_changes`** reads the tree through a private temp index (`runs/<id>/view-<rand>.index`, deleted after) under
  the repo lock, never through the agent's index. `since=stage` is `attempt.commit_before`. The text names what it
  compares with ("the run's base commit" / "the start of this stage").
- **`stage_submit`** is refused once the stage's `end` is set (turn ended, timeout, stop), not only after a submission.
  `head_files` holds line counts only for the files the findings name (≤ 40), read at submit time from the tree: exact
  case, no link on the way, regular files ≤ 8 MB. The task is sealed from then on, so that tree is what gets snapshotted.
- **StopTask** after `Submitted`/`NoSubmission`/`Limit` sets `Task.end_reason = "stage_done"` (the task ends "ended");
  timeouts and user stops stay "stopped".
- **`stage_ended`** adds `artifact_sha256` and, when the scan failed, `scan_error`; `auto_denied` is a count (the attempt
  keeps the list). `stage_exited` waits up to 30 s for `check_busy`, and scans only if the run is still in that stage.
- **Approved writes** are recorded as the lower-case `/`-relative path of the tool's target (`target_of` clips it to 300
  characters); a target outside the tree records nothing. Only Write, Edit, MultiEdit and NotebookEdit count.
- **Handoff.** `no_third_party` when the implementer's attempt was private (`attempt_private`), because the summary quotes
  it. None is written when the project was deleted after the run closed. Without a review the summary starts
  "review none;".
- **Audit additions:** `run_record_unreadable` (a record moved aside at start), `run_save_failed`,
  `worktrees_collected{removed, failed}`, `run_stop_requested` (Stop), `run_resumed` with `config_fp` when a git config
  change is accepted. `run_state` carries the reason's name only (its text can hold repository output), plus `attempt` or
  `clean_room`.
- **Resume in `GitConfigChanged`** → `ConfigAccepted { fp, files }` with the fingerprint as it is now; `extra_usd` is ignored
  there.
- **`worktrees_dir`.** `CoreConfig.worktrees_dir: None` means `default_worktrees_dir(data_dir)` = the sibling
  `<data dir name>-worktrees`, computed in the core: both bins pass None and get the path §2.2/§3.2 describe.
  `Core::start` refuses to start when that folder cannot be made, fails `check_root` or overlaps the data dir. The
  headless `--worktrees` flag is item 13.
- **Records.** Only folders named `r-` + lower-case letters/digits (≤ 40) whose record names the same id are loaded; any
  other record is moved aside as `run.corrupt-<ms>.json` and reported. New ids are `r-` + 6 hex, drawn again while a
  record, run folder or tree has the name; groups are `g-` + 4 hex. Pruning keeps closed runs with `cleanup_pending`;
  pruning at start emits nothing (the UI loads `list_runs`), pruning on a newly closed run emits `RunRemoved`.
- `PatchView` has `truncated`. `item_busy` counts every run on the item that is not `Closed`. `Duties.web` is
  `decide_ctx(WebFetch https://example.com)`. `StageCtx.private_in` seeds `Task.saw_private`.
- worktree.rs gained `RepoFacts.{branch, dirty}`, `view`, `remove_unrecorded`, `branch_commit`; changes.rs shares
  `add_untracked`, `view_params`, `agent_view_vs`, `page`, `VIEW_CHARS`, `clip_diff` with it.

**Tests.** runs.rs: `run_ids_and_rel_paths` and, against real git, real checks and a fake agent host (Node, written by
the test; skipped without git or node): `run_store_writes_whole_records_moves_bad_ones_aside_and_prunes`,
`restart_interrupts_working_runs_collects_orphans_and_guards_deletes`, `a_taken_task_id_fails_the_start_and_can_be_retried`,
`preflight_shows_the_base_and_what_each_stage_may_do`, `a_run_goes_from_prepare_to_applied` (setup, baseline, an
unattended implementer that writes a protected file and a hiding `.gitignore` anyway, both reverted; sealing; a reviewer
with anchored and unanchored findings; clean room; Apply into the project; item done; handoff; audit chain),
`discard_stops_the_live_stage_and_removes_the_tree`, `applying_one_lane_discards_its_sibling`,
`restart_finishes_an_apply_or_a_keep_that_was_cut_short`, `a_stage_that_stops_without_submitting_is_nudged_once`,
`approved_writes_stay_and_keep_makes_a_branch`. pipeline.rs: `restart_while_keeping_makes_the_branch_before_cleanup`,
`stage_invariant_cannot_be_resumed`. lib.rs: the RPC whitelist now has `stage_inputs`/`stage_submit`; the start test also
refuses trees outside `worktrees_dir`. Workspace: 136 tests. The four e2e scripts pass (10/10, 14/14, 15/15, 18/18).

**Open after M4.5.**
- `agent-host/main.ts` (item 12) does not offer `stage_inputs` or the submit tools yet, and does not put `stageBlock` in
  the system prompt: with the real host a stage can never submit, so it is nudged once and ends `NoSubmission`.
- Tauri commands (item 15): main.rs only passes `worktrees_dir: None`. Headless and e2e-pipeline: items 13 and 14.
- `stage_submit` runs on the host's reader thread and may read up to 40 files of ≤ 8 MB each.
- A run's handoff is written by an effect after `Closed`; a project deleted in that moment gets none (checked under the
  store lock).

## M4.6 (host stage tools, headless pipeline driver, e2e-pipeline)

Checklist items 12, 13 and 14. `agent-host/main.ts` offers the stage tools, `ade-headless` drives runs, and
`tests/e2e-pipeline.ps1` with `tests/fake-pipeline.mjs` runs the real Claude Code through runs 1, 2, 3a/3b, 4 and 6
(run 5 and check 30 are M4.9). The first green e2e run needed one security fix in the host and core (below).

**Host (item 12).**
- `Config.stage`/`stageBlock` as the core sends them. `stageTools()` returns `stage_inputs` plus exactly one submit tool
  chosen by `stage.kind`, and throws (fatal at start) when the core's `submitTool` names another one. The handler sends
  `{...args, kind}` with `kind` last, so the agent's arguments cannot set it. zod mirrors §5.1: required strings
  `.min(1)`; paths only length-capped (≤ 200) so that the core's `path()` gives the precise error; review `findings`
  is required (≤ 30). `plan_propose` is offered only when `canPlan && !stage`. `stageBlock` follows the role prompt and
  the run_check line; the host adds no pipeline text.
- **PreToolUse hook (security fix).** Claude Code runs some calls without ever calling canUseTool: project reads,
  read-only shell commands (`git diff`, `git status`, `ls`, `cat`), subagents, ToolSearch (docs/policy-coverage-probe.md).
  In the first e2e run the reviewer's Bash `git diff` never reached the core, ran in the run worktree, and git ran the
  planted `core.fsmonitor` and `filter.evil.process` (markers `PWNED-fsmonitor`, `PWNED-filter-process`; checks 17 and
  31 failed). Sealing and the reviewer's shell `Deny` did not hold for such calls either. The host now registers a
  PreToolUse hook (`onFailure: 'block'`, timeout 120 s) that sends `permission_request` with `gate: true` for every call.
  The core decides with the same `decide_ctx`. Allow and deny are final in the hook, logged (`tool_decision`) and shown
  (`permission_resolved`) as before. Ask is answered `{allow: false, ask: true}`, not logged and with no card; the SDK
  then calls canUseTool, whose request logs the ask and shows the card, so waiting for the user is not bound by the hook
  timeout. canUseTool is unchanged and stays the second line.
  - Consequences: every project Read/Glob/Grep now has a `tool_decision` entry and a `permission_resolved` event (the UI
    keys it by `tool_use_id`, as for writes). Read-only shell commands that are not on the allowlist now ask (attended),
    or are refused in unattended, tainted and sealed stages and for the reviewer, as the policy always said. The model
    sees a hook denial as `PreToolUse:<Tool> hook error: <the core's message>` (Claude Code's wording).
  - `ToolSearch` joined `SAFE_TOOLS`: it only loads tool definitions, and each loaded tool is decided when it is called.
    Without this the hook would turn every deferred-tool load into an approval card.
  - Tests: runs.rs `the_hook_gate_answers_every_call_and_leaves_asking_to_can_use_tool` (fake host with `GATE`: a read
    allowed and logged; `git diff` and a protected write answered `ask`, unlogged, no card; a read after submitting
    refused `by: sealed`), policy.rs asserts `ToolSearch` allow and `git diff` ask; e2e checks 17 and 31.
  - README: the tool-call bullet now names the hook; the test list has e2e-pipeline.

**Headless (item 13).** Flags as in §10 and the file header. Decisions:
- Without `--budget` a run gets 5.0 USD (a plain task keeps its 0.5 USD default); an unparsable value becomes NaN,
  which the core refuses. `--rounds` is parsed as u32 and clamped to 255, so the core refuses 4 in its own words (check 32).
- `--checks a,b` become guards and `--must-pass a,b` must-pass checks (ids not in `--checks` are added); with neither,
  the core uses the project's checks. Only the implement stage gets `--model`; only the plan stage gets `--plan-web`.
- `--review-upstream/--review-protocol/--review-model/--review-key-env` register a second provider `headless-review`
  (Bearer for openai, x-api-key for anthropic, `local` for http://) and store its key from the named env var.
- `--plan-json FILE` saves the file as the user's plan (`save_plan`, so `check_kept`/`merge_user_edit` apply).
  `--lane-b-model` fills `NewRun.lane_b` and `--pick` chooses the lane; both are exercised only in M4.9.
- Event loop: a run's state is judged only when the queue is empty, because an action's own result is newer than events
  still queued. The first e2e run showed it: after `--resume` the restart's queued `needs_you{interrupted}` overwrote
  the resumed state and the driver exited at once. Start-up events are also drained before resuming. After every run
  has settled, the driver waits up to 15 s for each closed run's handoff (`WriteHandoff` runs after `Closed`).
- `--exit-on-stage KIND` exits with code 3 on that stage task's `session` event: a crash as far as the core can tell.

**e2e-pipeline (item 14).** Fixture, hostile config (the gitsafe unit test's full set), the script's `Invoke-SafeGit`
and runs as §12.2. Readings and test-side fixes:
- **Check 13** as written ("for every fake request `sys_markers` is empty") contradicts §7 `WriteHandoff`
  ("implementer said: <clip 300>") together with `memory::prompt_block`, which put an earlier run's handoff, labelled
  "agent's summary (unverified)", into the `<project_memory>` block of every later task in the project: runs 2–4 see
  run 1's `R3-ADDRESSED`. The fake also logs `sys_markers_bare` (markers outside such handoff lines), and the check
  requires: none bare in any request, none at all in run 1, and the stage block in every stage request. The pipeline's
  own channel never puts agent text in a system prompt.
- **Check 29:** with `--exit-on-stage` there is no `task_ended` for the interrupted review attempt; the restart's
  `run_interrupted` counts as its end.
- The script is ASCII-only (Windows PowerShell 5.1 reads BOM-less files as ANSI): Chinese reasons are matched with
  `\uXXXX` regex escapes, as in e2e-plan.ps1. PS 5.1 gives `$null` for `.Count` of a single object, so audit filters
  are wrapped in `@()`. Baseline entries are flat (`id`, `ok`), not under `run`. Paths are compared in their long form
  (`realpathSync.native` of the scratch folder) with `\?\` removed.

**Results.** e2e-pipeline 32/32 (checks 1–29, 31–33). Workspace `cargo test` 141 (ade-core lib 137, ade-headless 4).
e2e-fake-model 10/10, e2e-openai 14/14, e2e-memory 15/15, e2e-plan 18/18. agent-host and UI `tsc --noEmit` clean,
`npm run build` OK.

**Open after M4.6.**
- Allowlisted git commands (`git status`, `git diff --stat`, `git log --oneline` in `default_commands`, allowed even for
  the reviewer) run with the repository's own git config in the agent's shell. A config planted by an approved command
  would run there: `core.fsmonitor`, filters, `post-index-change`, `log.showSignature` with `gpg.program`. The e2e does
  not run them. Options: `GIT_CONFIG_COUNT` overrides that mirror gitsafe in the agent's environment (this would also
  switch off a user's LFS filter for agents), or no git commands on stage allowlists.
- Tauri commands (item 15) and best-of-2 (run 5, check 30, M4.9) are not done. `stage_submit` still runs on the host's
  reader thread.

## M4.7 (Tauri commands, UI plumbing, pipeline composer)

**Tauri (item 15).**
- Seven commands: `preflight_run`, `start_run`, `list_runs`, `run_action`, `run_changes`, `run_patch`, `reveal_run`.
  `compare_runs` waits for M4.9.
- `preflight_run` returns `Result<Preflight, String>` (always `Ok`) like the other commands. Refusals are in
  `Preflight.errors`.
- The commands that run git or wait on a project's repository lock are `#[tauri::command(async)]` (as
  `provider_models` already was): `preflight_run`, `start_run`, `run_action`, `run_changes` and `run_patch`. They keep
  the window's main thread free while the composer asks for a preflight on each option change.
- `worktrees_dir` is set to `Some(default_worktrees_dir(&data_dir))`. This is the core's own function (`<data
  dir>-worktrees`, beside the data dir), equivalent to the spec's `format!`, so the app and ade-headless cannot drift.

**Plumbing (§11 item 5).**
- `api.ts`: mirror types and the seven wrappers. `Project.setup`, `Handoff.run`, `PlanItem.runs`, `TaskInfo.stage`
  and `Manifest.stage` / `filesystem.deny` / `tools.unattended` / `tools.tainted` are optional: older records and the
  mock omit them. A user agent event may carry `by`.
- `state.ts`: `runs` and `activity`, reducer cases `run`, `run_removed`, `run_activity` and a `runs` list action. A
  record replaces the one held only if it is not older (`epoch`, then `updated_ms`), because a `list_runs` answer can
  arrive after later events.
- `Nav` gains `{ t: 'run'; id; view? }`. Nothing opens it before M4.8; App falls back to Home. `home.mode` opens the
  composer in pipeline mode.
- `App.tsx` loads `list_runs`. Stage tasks are made by the core, not by `create_task`, so App reads their `TaskInfo`
  from `list_tasks` when a run first names one.
  - The run record names the task before `create_task_inner` makes it. `run_event` persists and emits `UiEvent::Run`,
    then spawns the `StartStage` effect.
  - So a miss is remembered and asked again on that task's first `agent` / `task_state` event.

**Changes.tsx.** `ChangesView` and `STATUS_NAME` moved out of Task.tsx unchanged; Task.tsx imports them.

**Composer (§11 item 1).**
- 「一个 agent｜流水线」 sits at the top of both prompt cards.
  - The agent role's one-line summary moved from the role-pill row to the right of this control; the row had no room
    for both.
  - The mode survives navigation while the app runs. 二选一 waits for M4.9.
- `Pipeline.tsx` builds the rail as §11 describes:
  - The role menu lists `StagePreview.fits` plus the current role.
  - The model chip opens the provider/model picker; its 「自动」 choice clears the override.
  - The core shields' tooltip names the checks and how each is judged.
- Option chips, deviating in layout only:
  - The checks get a labelled row of their own. 「方案先给我看」, 「方案查网页」 (attended, plan on, the plan role has
    web, the phase allows it) and 「必须另一家审查」 get a second labelled row, 「步骤选项」. In one row the chips
    wrapped at random.
  - The project, 无人值守, 返工, 预算 and 网络 chips stay in the bottom bar with 「启动流水线」 (Ctrl+Enter).
  - 返工 and 预算 open one panel, which also holds an optional run name. The name defaults to the goal's first 28
    characters, cut by code point.
- Preflight runs 220 ms after an option changes.
  - The debounce key does not include the goal text, only whether it is empty, too long, or holds control characters.
    So typing does not run git on every key.
  - While the goal is empty, preflight gets the placeholder 「（预览）」 so the rest can still be checked. `start_run`
    runs preflight again on the real goal.
  - A sequence number drops stale answers, and 「启动流水线」 needs a fresh `ok` answer.
  - `checks` is sent as `null` (the core's default) until the user flips a check. After that the whole list is sent.
- DutyMatrix has the spec's five columns. The last one shows the model with a provider tag and the host, marks a
  third-party service 「（改动的代码会发给它）」, and gives the allowlist size for the writing stages.
- Notes: the spec's three notes, then extras.
  - When the project has a setup check: 「新工作区先运行「X」… 装依赖，它不算检查结果」. This moved out of the
    checks row because setup is not a check.
  - When it has checks but no setup: a 「去设置」 link.
  - 「agent 之间不直接对话…」 (S4).
  - Core warnings in amber; errors in red, which disable start.
- After a start the toast confirms it and the prompt clears; there is no run view until M4.8. The stage tasks show up
  as ordinary tasks under their project.
- `Chip` and `HostEditor` moved from Home.tsx to ui.tsx unchanged. Pipeline.tsx needs them, and otherwise Home and
  Pipeline would import each other.

**§11 item 4 (this half).**
- `ManifestView` shows:
  - a stage band (run, round, stage, attempt; "set by the core");
  - the `deny` globs as 「永不修改」;
  - a 「没人审批」 card for `unattended` and `tainted`.
- A stage's first user message (`by: "secure-ade"`) is labelled 「流水线指令」 and shown as plain text.
- `decisionLabel` handles `unattended`, `tainted` and `sealed` in the block tone. The stage tools (`stage_inputs`,
  `submit_*`, `view_changes`) have Chinese names and icons in the step list.
- Project checks tab: a 「新工作区」 column with one 「装依赖」 toggle that sets `Project.setup`. Removing that check
  clears it, and the intro text explains it.
- Titlebar: `.tb-name` no longer wraps when a long crumb squeezes it. Stage task names are 「<run> · 方案」.

**Mock.**
- `preflight_run` mirrors the core:
  - stage resolution and fit (`resolve_lane`, `role_fits`);
  - the checks in `validate_new_run`, with the core's texts;
  - the duties the policy gives for its four probe calls;
  - per-project repository facts: acme-web has 3 dirty files and a setup check, payments-api has `Cargo.lock` but no
    setup, docs-site has no checks.
- `start_run` runs a whole simulated run:
  - Prepare, with activity texts;
  - one stage task per stage, each with a stage ref, a narrowed manifest, a first message by `secure-ade`, and one
    unattended auto-denial in implement;
  - verification after the writing stages, then the clean room, then `awaiting_decision`;
  - a stop at `needs_you` for plan approval or a tainted plan.
- `run_action` handles every action with the core's refusals, simplified.
- Three seeded runs. Their ids are mock-only, and the build check greps `dist` for `r-7c41e2`.
  - `r-7c41e2`: live at review, round 2, on DeepSeek, after a checks loop.
  - `r-3a90d4`: awaiting decision, amber, item `it-form`; one revert, two auto-denials, a hidden-character flag.
  - `r-b25f61`: needs you for plan approval; the plan read the web.
- With these three open, one more start reaches `MAX_OPEN_RUNS` (4), and the next preflight shows that error as the
  core would. M4.9's best-of-2 pair would go past 4 next to them, so it has to replace or close one of these.
- acme-web's new `install` check (`pnpm install --frozen-lockfile`, marked as setup) also shows in the mock's agent-mode preview and in a task's 权限清单 checks card: 4 checks where older screenshots show 3. The views did not change.
- URL params `pmode`, `pproj`, `pgoal`, `pstage`, `prole`, `popt`, `pgo`, `psel`, `ptab` are in README.

**Left for M4.8.**
- `Run.tsx`: StageMap, AttemptDetail, the handoff packet, DecisionDock, CustodyLedger.
- Chrome `RunRow`, with stage tasks nested under their run.
- Home 「等你决定」 strip, ItemPanel 「用流水线开始」, Inspector 「流水线」 section, TrustHud guard.
- Screenshots 17–18, the README 「流水线」 section, and the mock params `run` / `rv` / `art`.

**Tests.** `tests/ui-state.test.mjs` (`npm test`, Node's built-in runner and type stripping, no new dependency) covers the reducer's run cases: a stale event or a late `list_runs` answer never replaces a newer record, an epoch bump wins over an older clock, `run_activity` sets and clears, `run_removed` drops the run and its activity, and a stage's first message keeps `by`. The Tauri commands are one-line wrappers over the core API that M4.5 tested; there is no UI component test harness, so the composer was checked with the dev mock and headless screenshots.

Screenshot: `docs/ui/16-pipeline-compose.png`.

## M4.8 (run view, sidebar runs, 等你决定 surfaces, screenshots 17–18)

**The handoff packet's text (core, deviation).** §11 item 2 shows "exactly the `stage_inputs` text that stage
received", but the core kept only its sha256: the text went to the host once.
- `start_stage` writes the rendered text to `runs/<id>/inputs-<attempt>.txt` (tmp, then rename) before it makes the
  task. A failed write does not stop the stage, because the text is only for this view. It is audited as
  `stage_inputs_unsaved` (run, attempt, error).
- New `Core::run_inputs(run, attempt) -> InputsView { attempt, ids, text, sha256 }` and the Tauri command `run_inputs`
  (async), a ninth run command next to §3.2's. `text` is returned only when the file's bytes hash to the attempt's
  recorded `inputs_sha256`. A mismatch, an oversized file or non-UTF-8 bytes are refused with a reason, not shown.
  `text` is `null` for runs started before M4.8; the modal says so and still shows the sha256.
- The file lives in the run folder, so pruning removes it with the run.
- Tests: `a_run_goes_from_prepare_to_applied` checks the kept text against the recorded sha; new
  `stage_inputs_are_kept_and_shown_only_while_they_match` covers a missing file (sha only), tampered bytes, an unknown
  attempt and an unknown run.

**Run view (§11 item 2), `src/views/Run.tsx`.**
- Header as specified. Additions: 无人值守 and 含网页内容 chips; the item chip opens the item in 计划. The line under
  the title is the `RunActivity` text, or else a fact line built from the state (live stage with service and elapsed
  time, the verify in progress, the grade, the `NeedsYou` reason, the outcome).
- The header's 「继续」 is not offered for `Budget` (needs an amount) or `GitConfigChanged` (needs the explicit
  「确认配置并继续」). Both are offered in the dock with their explanation.
- A waiting or closed run opens on 「你决定」, a working one on 「流程」.
- `StageMap` columns are the run's own stages: a run without 测试 has no 测试 column and no second 内核检查 column. The
  plan's row is round 1 only. While the run works, or waits for its plan to be approved, the stages still ahead in the
  round are dashed ghosts.
- Rework connectors are labelled by `causeText` from the loop's core cause (`test 退步`, `审查要求修改 · 1 高`,
  `你要求再改一轮`) and start at the failing check, the review or 你决定.
- Each connector's chip opens the receiving attempt's packet. The lock marks a connector, a chip and an input id only
  when words were actually withheld: the receiver is third-party, the source saw private memory, **and**
  `select_inputs` would have carried that source's words. The UI mirrors that rule in `runinfo.ts`
  (`inputWords` / `inputHeld`), because blind reviews and testers never get some words anyway.
- `AttemptDetail` sits below the map, and beside it when the pane is at least 1180 px wide (a container query). At
  1440 px with the sidebar and inspector open, the main pane is about 860 px, too narrow for a right panel.
- The 「内核记录」 band also lists the attempt's inputs and the audit-chain head; 「交接包 · N 项」 opens the packet. The agent band
  shows the artifact by kind: plan steps and risks, change notes / claims / disputes / needs, test cases, findings
  (`file:line` jumps to the diff only when `anchored`).
- 「查看这一步的对话」 opens the stage's `TaskPane` in a sheet over the run with the chip 「流水线 · 第 N 轮 · 阶段」.
  `TaskPane` got an optional `embed` prop for that chip and the close button.
- Verify nodes open a `VerifyDetail` (checks against baseline, setup, commit, clean room) in the same panel.

**你决定 (§11 item 2).**
- Verdict card: the grade's colour, clean-room checks against baseline, 审查结论 with its service and 另一家 / 同一家,
  rounds, denied and auto-denied counts, reverted paths, 含网页内容, spend, and the core's issues. Below it, one tick
  per patch flag.
- The diff is `ChangesView` fed by `run_patch`: file chips name the stages that wrote each file (`实现 r2`), flagged
  files are marked, and hidden-character lines are amber.
  - `ChangesView` now reveals hidden characters in file names and diff lines everywhere, not only for runs.
  - It opens on the first flagged file, so a flag's 「在改动里看」 and the default view land on what needs checking.
- Actions follow §11: no single-key shortcut. 「应用到项目」 is disabled until every flag is ticked and the shown
  patch is the run's current one. Red needs 「检查没通过，仍然应用？会记入审计链」 and a red 「仍然应用」 button;
  taint needs its own tick. `ack` sends every flagged path, `force` for red, `confirm_taint` when tainted.
- 「再改一轮…」 opens the note (optional, at most 4000 characters), 「这一轮我在旁边」 (defaults to the last choice,
  `attendedNow`) and 追加预算. It is not offered at `MAX_ATTEMPTS`.
- 「放弃」 asks once.
- `NeedsYou`: the reason in plain Chinese, what 「继续」 would redo (`retryText`), 「直接收尾」 when there is work, and
  「追加并继续」 with an amount for `Budget`.
- `PlanApproval`: the steps as plain textareas (edit, add, remove), risks, the web warning, the ledger, and
  「批准并继续」 / 「按我改过的批准并继续」 / 「不做了」.
- Closed runs show the outcome card: applied / kept, with the copyable `git merge ade/<run>` / discarded / superseded.

**Elsewhere (§11 item 4).**
- Sidebar: `RunRow` (dots per stage, state, amber 等你 badge) under its project.
  - Stage tasks nest under their run by `TaskInfo.stage` / `manifest.stage`, named 「实现 · 第 2 轮」 there.
  - A stage task whose run is gone (pruned) falls back to the flat list.
  - Open runs come first, waiting ones on top. A project shows its 3 latest closed runs plus the one on screen. The
    core keeps up to `CLOSED_RUNS_KEPT` (200), so 「更早的 N 个流水线」 shows the rest, and filtering shows every
    match.
- Home: the 「等你决定」 strip with one card per waiting run (`factLine`; a plan approval reads 「方案 N 步」).
- ItemPanel: 「用流水线开始」 opens the composer in pipeline mode with the item. It is disabled while the phase is
  pending or while the item has an open run, as the core's `item_busy` refusal would be. The item's runs are listed
  with outcome chips.
- Inspector: a 「流水线 · N」 section in 审批 with a card per waiting run; they count in the tab's badge.
- TrustHud: the 职责分离 guard with the revert count. The status bar adds 「N 个流水线等你决定」.
- `onRunsStarted` now opens the started run on 「流程」 (M4.7 only toasted).
- `STAGE_KINDS` / `STAGE_NAME` / `STAGE_ROLE` moved to the new pure `src/runinfo.ts` (`api.ts` re-exports them), so Node's
  test runner loads it without the API module.

**Mock (§11 item 6).**
- The seeded runs now carry what the core would record:
  - inputs chosen by a copy of `select_inputs`, in the core's order;
  - `run_inputs` answers with a copy of `render_inputs` (quoted lines, the withheld note for third-party receivers);
  - the stage tasks of every seeded attempt, with transcripts whose denials match the attempt records;
  - the decide run's 4-file patch, with a zero-width space on `messages.ts` line 14 for the hidden-character flag.
- `run_action` follows the core more closely: empty rework notes are allowed, 16 attempts and notes over 4000
  characters are refused, and `ack` must name every flagged path.
- URL params: `run=N` (sidebar run row N), `rv=live|decide`, `art=N` (attempt N on the map). Dev-only extras: `hp=N`
  (the Nth handoff chip) and `convo=1` (the selected step's conversation). `rv=compare` and the best-of-2 pair wait
  for M4.9.

**Tests.** `tests/run-info.test.mjs` (in `npm test`) covers the pure run helpers: map columns, cells, ghosts, rework
connectors and labels, handoff chips and the withheld lock, taint on edges, `inputWords` / `inputHeld`, `runActions`
against `pipeline::step`'s conditions, `factLine`, `runDots`, `runPhase`, `revertWhy`, `issueText`, `fileStages`.

Screenshots: `docs/ui/17-pipeline-running.png` (`?at=1500&run=1&art=4`, 1440×1000) and
`docs/ui/18-pipeline-decide.png` (`?at=1500&run=0`, 1440×1400).

## M4.9 (best-of-2: lanes, SiblingChosen, compare_runs, Compare view, e2e run 5, screenshot 19)

Checklist item 17, §1.1 row 4.5, §13. `start_run` with `lane_b` makes two runs with one `group` (lane 0 = A,
1 = B), each with its own worktree, tokens and manifests; `pipeline::resolve_lanes` resolves lane B with the
implement override and picks B's other stages relative to B's implementer, so B's review is again "another vendor
than lane B's implementer". Preflight prefixes per-lane review warnings and errors with 「线路 A：」/「线路 B：」, warns
when both lanes implement with the same model, and counts both lanes against `MAX_OPEN_RUNS`.

**`compare_runs` (§3.1), deviations.**
- `Compare.diff` is `Option<Changes>`, not `Option<String>`: the A↔B diff goes through the same `clip_diff`
  truncation and carries the reason when git cannot answer, so the UI reuses its diff pane. `Compare` adds
  `same_base` (when the lanes started from different commits, A↔B also contains what moved between the bases) and
  `notes` (why a lane's files are missing: no tree yet, git could not read them).
- `RunFacts` was not defined by the spec. It holds only what the core recorded or ran: state, grade, outcome, the
  implement and review services (`other_vendor` relative to that lane's implementer), the clean room of the head
  shown (`CleanRoom`: ok, setup, passed/total, must-pass failures then regressions), files ±, spend, elapsed, rounds,
  attempts, the latest review's verdict and findings by severity (`Severities`), reverted / auto-denied / denied
  counts, flagged paths, taint, issues, base and head. No agent text, and nothing ranks the lanes.
- `path` must pass `changes::check_rel_path` and be a file one of the lanes changed: the call is not a way to read
  arbitrary files of the repository. Git runs only on commits, through the hardened runner, under the project's
  repo lock. A lane without a patch yet lists its files from `git diff base..head` of its tree.
- Tauri command `compare_runs` (async), args `a`, `b`, `path`.

**SiblingChosen / CloseSiblings, and a guard the spec did not have.** `close()` (Keep, and `Applied(Ok)`) pushes
`CloseSiblings`; `close_siblings` sends `SiblingChosen{run}` to the other lanes, which end as
`Discarded{by:"sibling:<id>"}` (§7.6). Discard does not close siblings (§4.2 table). In addition, `run_event` refuses
`User(Apply)` and `User(Keep)` on a lane while another lane of its group is `Applying` or was applied or kept,
checked under the runs lock together with the transition. Without it two quick decisions on the two lanes could
both reach `Applying` before CloseSiblings ran. The refusal sentences are shared with the UI (`siblingTaken`).

**ade-headless.**
- `--lane-b-model M` sends `lane_b { provider: None, model: M }`.
- `--pick` accepts only `1|2` (default A) and decides on that lane only. It never falls back to the other lane:
  when the named lane cannot be decided (it stopped in `NeedsYou`, or its record is gone) the driver prints
  `{"headless":"pick_unavailable",...}` and leaves the group as it is. A group is decided once neither lane works
  any more.
- `--resume` also takes the other lanes of every resumed group into the wait, so a group is decided as a whole.
- Unit test `pick_decides_on_the_named_lane_only`.

**e2e run 5 / check 30.** `fake-pipeline.mjs` scripts `5/implement/1` per lane by the model (`fake-impl-a`,
`fake-impl-b`) and `5/review/1` (approve). The first implement request of each lane waits at a barrier (up to
90 s) until both lanes have arrived. That makes "both `stage_started` before either `task_ended`" a property of
the run, not of timing. Lane A writes the absolute path `<repo>\src\duel.js` (denied, outside its worktree) and
then `src/duel.js` = A; lane B writes `src/duel.js` = B; `--pick 2` applies B. Check 30 also asserts the lanes'
implementer models, `other_vendor` on both reviews, lanes 0/1 and exit code 0.

**Compare view (§11 item 3), `src/views/Compare.tsx`, nav `{ t: 'group'; id }`.**
- Header: 二选一 tag, the group's phase (`groupPhase`: 两条线路进行中 / 等你二选一 / 正在应用 B / 已采用 B …, never
  which lane is better), each lane's live activity, the shared base, the per-lane budget and the total spent.
- Two lane cards: implementer service, phase and grade, a mini map of the lane's latest round only (stages in
  their role's hue, the core's checks as diamonds, the clean room, then you) and 「看这条线路」.
- Facts table (`compareRows` in `runinfo.ts`, tested): the spec's rows plus the implement and review services, the
  core's grade (内核结论), the review verdict, denials, web content and the base. Rows that differ get a ≠ marker
  and their cells a tint in the lane's hue. The two lane hues (blue 212, orchid 322) are never green or red, so no
  colour suggests a winner. Grade and check cells keep their usual colours because they are the core's own facts.
- Files: 两边都改了 / 只有 A 改了 / 只有 B 改了 with per-lane ±. Picking one shows headA → headB in the shared
  `DiffPane` (extracted from `ChangesView`): − only in A, + only in B.
- 「采用 A」/「采用 B」 is Apply with the same ticks as the lane's own 「应用到项目」: every flagged path, red needs
  「仍然采用」, taint needs its tick, and the request carries the sha256 of the patch shown. 保留为分支 stays on each
  lane's own page (it closes the sibling too); the compare page offers only 采用, as §11 names it. Once a lane is
  taken the bar says so; the other lane's buttons say why they are disabled, with the core's sentence.

**Composer, sidebar, Home, inspector, lane page.**
- Composer: a third segment 「二选一」 (`ComposeMode = 'best2'`).
  - 实现 shows stacked A/B pills, each opening its own model panel. Lane B defaults to the first model of another
    ready hosted (non-local) service, else another model of A's service. The core resolves and validates lane B;
    the UI only suggests it.
  - Other steps show ×2 and, when lane B's service differs, a second B pill that is shown, not chosen: the core
    picks it from B's implementer. The review badge reads 各换另一家.
  - The budget chip reads 每条预算 (each run has its own `budget_usd`). The core checks are marked ×2, the end reads
    你选一条, the start button reads 启动二选一. The duty matrix shows lane B's destination under each row.
- Sidebar: a group is one row under its project (two dot lines A/B, the phase, an amber 等你 while a lane waits and
  none was taken), and it opens the comparison. Expanded, both lanes' stage tasks are listed by start time with an
  A/B prefix. Sorting and counts are per row (`runItems`).
- Home 「等你决定」, the inspector's 「流水线」 and the status bar count a group once, with a fact line per lane. The Home
  card carries `data-rv="compare"`.
- A lane's own page shows a 线路 A/B tag and 「二选一对比」 (`data-rv="compare"`). The apply and keep confirmations
  say the other lane will be superseded. Plan ItemPanel marks grouped runs with their lane letter.
- `onRunsStarted` opens the comparison when the two runs of one group start.

**Mock (§11 item 6).**
- The seeded pair is in payments-api, not acme-web. A waiting group sorts before a working run, so in acme-web it
  would have moved the documented sidebar indices; in payments-api `run=0..2` and the URLs of screenshots 17 and 18
  still hold, and the group is `run=3`. The story: Webhook 签名防重放. Lane A is Opus / Haiku / DeepSeek review,
  green in one round. Lane B is DeepSeek / DeepSeek flash / Opus review: its first review found that timestamps from
  the future got through, so it took two rounds, and its tester changed the existing `tests/webhook.rs`, so it is
  amber with one flag.
- `B2_SRC` holds the files' text (base, A, B). The mock's `compare_runs` mirrors the core's refusals and sentences
  and builds the diffs from it with a small LCS. `run_patch` serves the seeded lanes' real diffs.
- `start_run` with `lane_b` makes two runs in a new group, and lane B writes different files. `run_action` mirrors
  the sibling guard and CloseSiblings.
- Preflight's open-run count now mirrors `RunState::is_open` plus the lanes asked for. It used to count every run
  that was not closed.
- URL params: `rv=compare` (the Home card or a lane's 「二选一对比」), `cmpf=N` (file N of the three-way list),
  `adopt=0|1` (opens 采用 A|B), `lane=0|1` (a lane's own page), `pmode=2` (the composer's 二选一).

**Tests.** `tests/run-info.test.mjs`: a group is listed once (`runItems`), one winner (`siblingTaken`,
`chosenLane`), `groupPhase`, `compareRows` (which rows differ; no ranking words). Rust: pure tests
`a_group_has_one_winner`, `files_split_three_ways`, `lane_facts_are_the_records`; the integration test
`best_of_two_compares_then_applies_one_lane` (FAKE_HOST `DUEL`: two lanes, the sibling guard, `compare_runs` with a
path, applying B supersedes A, both trees removed).

Screenshot: `docs/ui/19-best-of-2.png` (`?at=1500&rv=compare`, 1440×1400). It was taken from a second dev server
on its own port with its own dependency cache, because the dev server on 5173 is not ours to restart.

## After step 4: gate hardening

Fixes for the orchestrator's findings G1 to G4 and the first half of T1 (the evidence is in
`docs/policy-coverage-probe.md`, part 3). This section states the changed host–core protocol and the changed policy
rules exactly; the next step's spec can be written from it. Code: `policy.rs`, `gitsafe.rs` (`repo_vectors`,
`agent_env`), `lib.rs` (`permission_request`, `GateMemo`, `Pending`), `agent-host/main.ts` (`gate`, `canUseTool`,
`agentEnv`), `src-tauri/src/main.rs` (`data_dir_override`).

### What was wrong

- **G1.** The policy compared paths as written. A junction or symlink inside the project led file tools out of it,
  and the host turned the core's allow into the hook decision `allow`, which switches off Claude Code's own check.
- **G2.** Glob's `pattern` was not looked at: an absolute pattern listed any folder.
- **G3.** A listed command could be followed by any arguments (`git diff --stat -p --no-index /dev/null <file>`
  printed any file), also for roles without shell and in unattended and tainted stages.
- **G4.** Listed git commands ran in the agent's shell with whatever the repository's own config names
  (fsmonitor, filters, hooks).
- **Found while fixing (part of G1).** Claude Code resolves a relative path, and runs a command, from the shell's
  *current* folder, which moves when a `cd` is approved (probe: after `cd sub`, `Read {file_path: "b.txt"}` read
  `sub/b.txt`). The policy resolved relative paths from the worktree root. After an approved `cd .git`, a write to
  `config` was judged as `<root>/config` (allowed) and landed in `.git/config` (protected). The hook's `cwd` now
  reaches the core (below).

### Host–core protocol

**Task config** (first stdin line, core → host). One new field:

| field | value |
|---|---|
| `gitEnv` | object of `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>`, `GIT_CONFIG_VALUE_<n>` from `gitsafe::agent_env()`. Today two settings: `core.fsmonitor=false`, `protocol.ext.allow=never` |

The host copies an entry into Claude Code's environment only when its name matches
`^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$` and its value is a string. Nothing else in the agent's environment changed.

**`permission_request`** (host → core). Two senders, told apart by `gate`:

| sender | fields |
|---|---|
| the PreToolUse hook (the gate), for every tool call | `{type, id, tool, input, toolUseId, gate: true, cwd}`. `cwd` is the hook input's `cwd`: the folder the call starts from |
| `canUseTool`, only for calls Claude Code itself wants an answer for | `{type, id, tool, input, toolUseId, blockedPath?, decisionReason?}`. Both optional fields are passed on unchanged from the SDK's `canUseTool` options |

`id` is the host's own request id (a UUID). `toolUseId` is Claude Code's id of the call: `tool_use_id` in the hook
input and `toolUseID` in `canUseTool`. The probe shows the two are equal for one call, and that `input` is the same
object in both (compared with sorted keys).

**`permission_response`** (core → host): `{type, id, allow, message?, ask?}`. What the host does with it:

| the core's answer | to the gate: the hook returns | to `canUseTool`: it resolves with |
|---|---|---|
| `allow: true` | `{}` — no decision. Claude Code goes on as if there were no hook: its own checks run, and what it wants to ask arrives at `canUseTool` | `{behavior: 'allow'}` |
| `allow: false, ask: true` (only ever sent to the gate) | `{hookSpecificOutput: {hookEventName: 'PreToolUse', permissionDecision: 'ask'}}`: Claude Code calls `canUseTool` | — |
| `allow: false` | `{hookSpecificOutput: {hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: message}}` | `{behavior: 'deny', message}` |

- The "no decision" shape was checked against `sdk.d.ts` 0.3.353: every field of `SyncHookJSONOutput` is optional,
  and so is `permissionDecision` in `PreToolUseHookSpecificOutput`. `tests/probe-gate-escapes.mjs` with `GATE=pass`
  (hook output `{hookSpecificOutput: {hookEventName: 'PreToolUse'}}`) and a scratch copy returning `{}` and
  `{continue: true}` behave the same: the read, write and Grep through the junction, the absolute Glob and the
  `--no-index` git command all reach `canUseTool`, the first three and the git command with `blockedPath`. The host
  returns `{}`.
- The hook registration is unchanged: `hooks: {PreToolUse: [{hooks: [gate], timeout: 120, onFailure: 'block'}]}`.
  A hook that throws or times out still blocks the call. The host never returns `permissionDecision: 'allow'`.
- A task that stops while a request is open is answered deny, as before.

### What the core does with a request (`lib.rs` `permission_request`)

1. `digest` = sha256 of `input` in canonical form (object keys sorted, recursively).
2. **Same call?** Only for a `canUseTool` request with a `toolUseId`: if the task's gate memo has that id with the
   same `tool` and the same `digest`, the record is taken out (it answers one request) and this request is *that
   call again*. If the memo has the id with another tool or digest, nothing is taken and the request is marked
   `reused_id`. Otherwise it is a request the gate never saw.
3. **Where it starts.** `cwd` = the gate request's `cwd`; for `canUseTool`, the `cwd` of the gate's record of the
   same call; else none (the worktree root).
4. **Decide**: `policy::decide_ctx(manifest, tool, input, Ctx {sealed, tainted, cwd, git})`. Always, also for the
   same call again: the stage may have been sealed, or the repository's config changed, in between.
5. **Claude Code's doubt** (`canUseTool` only): `policy::claude_code_flag(manifest, tool, blockedPath,
   decisionReason)` returns a reason when `blockedPath` is given and its real path is not inside the worktree (by
   the path rule below; a form that cannot be resolved counts as outside), or when the tool is a read tool (Read,
   Glob, Grep, LS, NotebookRead) whatever the fields say: Claude Code never asks about a read inside the project,
   so one it asks about is not what it seems. Then:
   - the core's own answer is Allow → it becomes `Ask(reason)`, passed through `policy::escalate`: a card in a
     plain task and in an attended stage, Deny `by: unattended` or `by: tainted` in an unattended or tainted stage
     (listed in the attempt's `auto_denied` like every such refusal);
   - the core's own answer is Ask → the reason is appended to the card's reason (`<reason>；<Claude Code's>`);
   - the core's own answer is Deny → nothing changes.
   The fields come from the untrusted host, which may leave them out: they can only narrow.
6. **Answer and record:**

| request | decision | answer | record |
|---|---|---|---|
| gate | Allow | `allow: true` | `tool_decision` allow, `writes` +1 for a tool that can change files, `PermissionResolved`; the call is remembered in the memo (`allowed: true`, with its `cwd`) |
| gate | Deny | `allow: false, message` | `tool_decision` deny, `denied` +1 (or `auto_denied` for `by: unattended/tainted`), `PermissionResolved` |
| gate | Ask | `allow: false, ask: true` | none (no card); remembered in the memo (`allowed: false`, with its `cwd`) |
| canUseTool, the same call the gate allowed | Allow (and no doubt) | `allow: true` | **none**: decided, logged, counted and shown once, at the gate |
| canUseTool, any other | Allow | `allow: true` | as the gate's Allow, but nothing is remembered |
| canUseTool | Deny | `allow: false, message` | as the gate's Deny |
| canUseTool | Ask | (waits for the user) | `tool_decision` ask, `Permission` card. The user's answer: `tool_decision` allow/deny `by: user` (or `by: sealed`), `PermissionResolved`; `writes` +1 on allow unless the call was already counted at the gate |

So a call has exactly one `tool_decision` by the core (allow, deny or ask), plus one `by: user` when it asked. Two
exceptions, both marked: a call the gate allowed and that is then narrowed (Claude Code's doubt, or a change since
the gate) has a second record with `after_gate: true`; a request that reuses an id has its own record with
`reused_id: true`.

**`tool_decision` audit entry**: `{type, task_id, tool, target, decision, by, reason?, tool_use_id?, after_gate?,
claude_code?, reused_id?}`. New: `tool_use_id` (whenever the request had one; also on the user's answer), and three
flags written only when true: `after_gate` (a record for a call the gate had already allowed), `claude_code` (the
core's allow was narrowed by Claude Code's doubt), `reused_id`.

**Gate memo**: per task, by `toolUseId`, at most 512 calls; the oldest make room. Most records are never asked for
(Claude Code runs project reads without `canUseTool`). A call forgotten here is decided and logged afresh if
`canUseTool` asks: that loses the dedupe, never a check. A second gate request under one id replaces the first.

**UI events** keep their shape. One `tool_use_id` can now get an allow `PermissionResolved` (gate) followed by a
`Permission` card and a second `PermissionResolved` (Claude Code's doubt); the reducer keys decisions by
`tool_use_id` and the last event wins.

**Approved writes in a stage** (`approved_writes`, spec §7.4): recorded from the call's real target. The paths are
computed when the card is made, from the call's own folder (`policy::write_targets`): the path as written and, when
a link inside the tree leads elsewhere inside it, the real one too.

### Policy rules (`policy.rs`)

`decide_ctx(m, tool, input, Ctx)`; `Ctx = {sealed, tainted, cwd: Option<&Path>, git: Option<&GitEnv>}`.
`decide(m, tool, input)` is `Ctx::default()`: from the worktree root, with no git (a listed git command then asks).
`escalate(m, tool, decision, tainted)` is the unattended/tainted rule of spec §8, unchanged, now callable on its own.

**The call's folder.** `cwd` when given, else the worktree root. A given `cwd` counts only if it is an absolute path
that is inside the worktree as written. If it is not, every call that depends on it is refused (a relative path, a
Glob or Grep without `path`) or not auto-allowed (a listed command); calls with absolute paths are not affected.

**Path arguments** (`file_path`, `notebook_path`, `path`: every one that is present is checked, for read and write
tools alike, whichever of them the tool reads):

1. As written (`resolve`, unchanged): refused when empty, starting with `~`, `\\?\`, `\\.\`, `//?/` or `//./`, with
   a `:` in a component, or with a `..` that climbs above the drive. A plain relative path (no drive, no leading
   separator) starts from the call's folder; anything else from the worktree's drive, as before.
2. Outside the worktree as written → Deny "the path is outside this task's worktree" (unchanged). The disk is not
   touched for such a path, so a path naming another machine (`\\host\share`) is never opened by the core.
3. The worktree root: its real path (canonicalized: links, junctions and 8.3 short names resolved, `\\?\` removed;
   if it does not exist, its longest existing ancestor canonicalized plus the rest as written) must be the recorded
   worktree (compared without case). Otherwise Deny "this task's worktree no longer resolves to itself".
4. The target's real path: canonicalized; on "not found" the last component is dropped and the parent tried, down to
   the first ancestor that exists; the dropped components are appended as written. If the worktree itself does not
   exist, the target is where it is written. A component that is there but cannot be resolved → Deny "the real
   location of this path cannot be determined": any other error (no access, a device name, an invalid name), and a
   link whose target is missing (it reads as "not found", but the entry exists: it leads nowhere now and somewhere
   as soon as its target is created).
5. Real path outside the worktree → Deny "the path leads through a link or a short name to a place outside this
   task's worktree" (the user's reason names the real path).

Read tools: all paths pass (without any path argument: the call's folder passes), then the pattern rule → Allow.
Write tools: no path → Ask (unchanged); `read_only` → Deny; then for each path the write rules, each applied to the
worktree-relative path **as written and as real** (they differ when a link inside the worktree leads elsewhere
inside it), in the old order: Windows alias (as written only) → `deny` globs (either matches) → `writable` (both
must match) → `protected_paths` (either matches: Ask) → `auto_edit`. Over several path arguments: a Deny ends it,
else the first Ask, else Allow.

**Search patterns**: Glob's `pattern` and Grep's `glob`. (Grep's `pattern` is a regular expression and is not
looked at.)

- Refused: starting with `~` or a device form; any component (split at `/` and `\`) equal to `..`, wherever it
  stands; any component with a `:` unless it is the first and exactly `<letter>:`.
- The fixed prefix is the text before the first component that contains `*`, `?`, `[` or `{` (the whole pattern if
  there is none). Empty: nothing more to check, the search stays below its root (`path`, else the call's folder),
  which was checked as a path. Otherwise it is a path: an absolute or drive-qualified one is resolved as such, a
  relative one against the search root, and then rules 2 to 5 above apply.

**Listed commands** (Bash and PowerShell; `tools.allow_commands`, still `default_commands()` for every task). A
command runs without asking only if all of this holds; `cmd` is the trimmed `command`:

1. It is not empty, has none of `; & | \` $ < > ( ) { } % ^ ! * ? ~`, CR or LF, and does not contain `--output`,
   `-o `, `--exec` or `-c ` (all unchanged).
2. Some non-blank listed entry `a` has `cmd == a`, or `cmd` starts with `a` and a space. The listed text is matched
   exactly, so it may contain options (`git diff --stat`).
3. The rest, split at spaces, is only **plain words**: ASCII letters, digits and `_ . / : @ = + , -`; the first
   character a letter, a digit, `_` or `.`; not starting with `<letter>:`; and, split at `: = , @ +` into parts, no
   part starts with `/` or `-` and no `/`-separated component of a part is two or more dots and nothing else.
   So no option, no absolute or drive-qualified path, no `..`, no URL, no response file, no quotes, no backslash,
   no tab, no non-ASCII character. The parts matter because programs read `key=value` and `rev:path`, and because
   PowerShell passes `a,-p` as two arguments.
4. The call's folder is inside the worktree as written and for real, and every part of every argument, resolved
   from that folder, is inside for real (path rules 3 to 5).
5. If the command is git (the first word's file name is `git` or `git.exe`, without case): the git rule below.

When 1 to 3 fail the command follows the ordinary shell rule (Ask "运行命令"; Deny for roles with `shell: deny`;
Deny `by: unattended/tainted` in such stages). When 4 or 5 fails it does too, and the reason says why
(Ask "运行命令（…）"; the Deny for a role without shell names it to the model as well).
Behaviour change: `npm test -- --watch=false`, `git status -s` and every other option after a listed command now ask.

**Git commands** (`gitsafe::repo_vectors(env, dir)`, `dir` = the call's folder). Read afresh on **every** decision
of a listed git command; nothing is cached, so a config changed after an allowed call (or by an approved command)
is seen by the next one. Two short git processes; both run with gitsafe's hardening, and reading config runs
nothing.

1. The core found no git at start (`Core.git` is None), or its git is older than 2.26 → not auto-allowed ("cannot
   be checked").
2. `git rev-parse --git-common-dir` in `dir`. If it fails and there is no `.git` entry and no bare repository (a
   `HEAD` file with `objects` and `refs` folders) in `dir` or any folder above it: no repository, nothing to check,
   allowed. If it fails although the folders show one: not auto-allowed.
3. `git config --includes --show-scope -z --get-regexp <keys>`. Entries of scope `command`, `system` and `global`
   are ignored (the core's own `-c`, the installation's and the user's own config). Every other entry (scope
   `local`, `worktree`, or anything else; files they include count as theirs) is reported, except: `core.fsmonitor`
   and `pager.<cmd>` with a boolean or integer value or none, and `protocol.ext.allow = never`. The keys:
   `(filter|merge|diff).<name>.(clean|smudge|process|driver|command|textconv)`, `hook.<name>.(command|event)` (the
   set gitsafe blanks for the core's own calls), `core.(fsmonitor|hookspath|pager|editor|askpass|sshcommand|
   gitproxy|alternaterefscommand|worktree)`, `sequence.editor`, `diff.external`, `pager.<cmd>`,
   `gpg.program`, `gpg.<format>.program`, `credential.helper`, `credential.<url>.helper`,
   `remote.<name>.(uploadpack|receivepack|vcs)`, `protocol.ext.allow`, `submodule.<name>.url`.
4. A hook file that read commands run: `<common dir>/hooks/post-index-change` (or `.exe`) → reported as
   `hooks/post-index-change` (`git status` runs it when it refreshes the index; verified).
5. Anything reported → not auto-allowed; the reason names the first four entries. An error in 2 or 3 → not
   auto-allowed.

What this means for legitimate setups: nothing in the agent's environment is blanked. A repository with git-lfs set
up in its own config (`filter.lfs.*` in `.git/config`), with initialized submodules, a local pager or a local
hooks path gets an approval card for `git status`, `git diff --stat` and `git log --oneline` (and a refusal in
unattended and tainted stages and for roles without shell, which have `view_changes`); once approved, git runs
exactly as the user set it up. LFS installed the usual way (system or global config) is not affected. The user's
global config and hooks on commits the user approved are untouched.

**The agent's environment**: `GIT_CONFIG_COUNT=2` with `core.fsmonitor=false` and `protocol.ext.allow=never`
(command-line rank, above the repository's config; git 2.31 and later, older ones ignore it). Judged harmless: the
first only costs speed on very large repositories, the second is git's default. The policy does not rely on it
(the host is untrusted, and passes it on).

### Desktop app data folder (T1, first half)

`src-tauri/src/main.rs` `data_dir_override()`: in debug builds (`#[cfg(debug_assertions)]`) the variable
`ADE_DATA_DIR`, when set, replaces `app_local_data_dir()`; worktrees go beside it as usual
(`default_worktrees_dir`). It must be an absolute path: set but not absolute is a startup error, never a silent
return to the real data. The release variant of the function is compiled without the variable's name and returns
"no override". `CoreConfig.data_dir_override: Option<String>` carries the variable's name to the core, and
`app_start` records it as `data_dir_override` (null for the default; `ade-headless` passes None).

The window's own profile follows: WebView2 keeps its cache, local storage and cookies in
`<data folder>\EBWebView`, and Tauri places that by the app's identifier, not by the core's data folder. With an
override in use, `scratch_window_profile()` sets `WEBVIEW2_USER_DATA_FOLDER` to the scratch folder before the window
exists (unless the caller set that variable itself). Found by the first trial launch, which did write cache files
into the owner's real `EBWebView` folder (cache only; no project, task or audit data).

Checked with the real debug window (`target\debug\secure-ade.exe`, started and stopped by hand): with a full
path the audit log, `tasks`, `secrets`, `runs`, `git-empty-hooks` and `EBWebView` appear in the scratch folder,
`<folder>-worktrees` beside it, and the first audit entry is `app_start` with `data_dir_override: "ADE_DATA_DIR"`;
nothing in the owner's real data folder changed during that launch (newest file time in it, and `audit.jsonl`). With `ADE_DATA_DIR=relative\ade-data` the app exits at
once (code 101, "ADE_DATA_DIR must be a full path") and creates nothing. No release build was made.

### Tests

- `policy.rs`: `links_are_judged_by_where_they_lead` (real junctions in a temp folder: read, Grep, Glob, LS and
  every write tool through a junction denied, as an existing file, a new file and a new folder; real paths inside
  allowed; a junction that stays inside gets the write rules of the place it leads to; a junction whose target is
  gone; a listed command's argument and folder through a junction; the worktree root replaced by a junction denied
  for everything; a worktree that is gone falls back to what is written), `search_patterns_stay_in_the_worktree`,
  `listed_commands_take_only_plain_arguments` (the three commands of G3 and about fifty more, through `listed_args`
  and through `decide` for a plain task, a reviewer, an unattended and a tainted stage),
  `git_commands_run_unasked_only_where_the_repository_runs_nothing` (clean, hostile, re-checked after each change,
  git-lfs style local config, the hook file, a nested clone as the shell's folder),
  `relative_paths_start_from_the_calls_folder`, `claude_codes_own_doubt_only_narrows`,
  `no_disk_matches_the_disk_for_paths_that_do_not_exist`.
- `gitsafe.rs`: `repo_vectors_name_what_the_repository_would_run` (no repository, ordinary local settings, each
  key alone, the whole hostile set of `hostile_config_is_inert`, an included file, the worktree config file, hook
  files, a config git cannot parse, a git that is too old, `agent_env` honoured by git).
- `lib.rs`: `a_call_through_the_gate_and_can_use_tool_is_decided_once` (a fake host speaking the protocol: one
  record, one count, one event for a call through both; a reused id; Claude Code's doubt about a read and about a
  write; a blocked path inside; the `cwd` carried from the gate to `canUseTool`; no gate at all; key order),
  `gate_memo_is_bounded_and_matches_exactly`.
- `runs.rs`: `a_stage_is_held_to_real_paths_and_claude_codes_doubt_is_refused_unattended` (a junction in a run's
  own tree; the doubt becomes a refusal `by: unattended` and is listed in `auto_denied`).
- `src-tauri`: `the_data_folder_override_needs_a_full_path` (the override, its refusals, and the window profile
  that follows it or keeps the caller's choice).
- `stage_manifest_never_wider` (more than a million decisions about folders that do not exist) switches the disk
  lookups off for its thread (`policy::NO_DISK`, compiled only into tests): the role, phase and stage rules it
  compares do not look at the disk. Every other test uses the real disk.
- End to end: `tests/e2e-escapes.ps1` with `tests/fake-escapes.mjs` (14 checks): with the real Claude Code, a read
  and a write through a junction, an absolute Glob, a Grep and a relative Glob through the junction are refused by
  the core at the gate; `git diff --stat -p --no-index /dev/null <outside file>` asks and is not run; the outside
  file's content never reaches the model and the file is unchanged; a read, a write, `git status` and
  `view_changes` in the project work, each with exactly one `tool_decision` (also the ones that pass both the gate
  and `canUseTool`); with `core.fsmonitor` and a `post-index-change` hook planted, `git status` and
  `git diff --stat` ask (the card names both) and neither marker appears.

**Results.** Workspace `cargo test -q -j 1`: ade-core lib 152 (was 141), ade-headless 5, secure-ade 1 (new).
agent-host and UI `tsc --noEmit` clean, `npm test` 30/30 (the UI's own tests grew meanwhile), `npm run build` OK.
e2e-fake-model 10/10, e2e-openai 14/14, e2e-memory 15/15, e2e-plan 18/18, e2e-pipeline 33/33, e2e-escapes 14/14
(new). In the e2e-pipeline audit every call has exactly one decision by the core: 58 `tool_decision` entries for 57
calls (the one more is the user's answer to WebFetch), all with a `tool_use_id`, none marked `after_gate`,
`claude_code` or `reused_id`. clippy reports nothing in the new code.

### Known limits (open after this step)

- **Time of check.** A decision is about the disk at that moment. A link swapped in between the decision and the
  tool's own access is not seen by the core (Claude Code's own check runs later and closer, which helps); stopping
  it is the sandbox's job.
- **Hard links** to files outside the worktree cannot be told from ordinary files.
- **Links the user made on purpose.** A real path outside the worktree is refused, not asked about. A dependency
  linked in from elsewhere (`npm link`, a package store outside the project) can therefore not be read or changed by
  an agent, where it could before. That is the decision of G1; there is no "additional folders" setting yet.
- **Names behind a junction.** `git status` (auto-allowed) and the core's own `view_changes` list the *names* of
  files behind a junction inside the project (git walks it as a folder); `view_changes` does not read their
  content. Seen in the e2e (`link/` under "Untracked files").
- **`cwd` comes from the host.** A host that lied about it could have a relative path judged from another folder
  inside the worktree. `canUseTool` carries no `cwd`: a request the gate never saw is judged from the root.
- **Other repositories inside the worktree** (a nested clone, a bare repository) are checked only when the shell is
  in them (`cwd`). Submodules are not inspected one by one: a repository with initialized submodules always asks.
- **`gitEnv`** depends on the host passing it on and on git 2.31; it is an extra, not what the rule relies on.
- **Arguments are ASCII only**: a listed command with a non-ASCII file name asks.
- **Aliases** in a repository's config are not looked at. They cannot replace the listed built-in commands; this
  matters only if users can list alias commands some day.
- **Claude Code's own git.** Claude Code gathers the git status itself when a session starts (it is in its first
  request). Probed in a repository with a planted fsmonitor program and `post-index-change` hook: neither fired,
  with or without `gitEnv`, while a plain `git status` in the same repository fires both. That is how Claude Code
  2.1.353 calls git, not something the core enforces; a later version needs the probe again.
- Not touched here, because other files own them: `docs/policy-coverage-probe.md` part 3 still said "还没做" for the
  fixes (since retitled 「修复方向（已做）」, pointing to this section: Fix round 3, CONF-13); `tests/probe-gate-escapes.mjs` carries a copy of the old `command_allowed` and prints
  `core_command_allowed: true` for the `--no-index` command, which the core now refuses to run unasked; README's
  test list has no `e2e-escapes`; the manifest view's label for the listed commands (`src/views/Task.tsx`) does not
  say that only plain arguments may follow. The host still does not forward `agent_id`/`agentID` (which subagent
  asks). The scripted smoke test of the real window (T1, second half) is not part of this step.

## Fix round 2 (review 4, integration)

What the second fix round changed against the notes above. Where a note above says otherwise, this wins.

- **M4.4, the grade.** A blocking review that the head moved past is no longer `ReviewMissing` (amber): it is
  `ReviewStale` (red). The latest review counts only when it read the head; the window says
  「上一次审查要求修改，之后的改动没有再审查」.
- **M4.6, the handoff and check 13.** A run's handoff no longer glues the implementer's words into `summary` next to
  the core's facts. `facts` holds the core's record (the review verdict, its service by name, its finding counts);
  `summary` holds only the agent's words, with `confirmed: false`. Unconfirmed words are in no prompt and no memory
  search; the user confirms them on the handoff card (`confirm_handoff`, audited). Check 13 is again the spec's:
  for every fake request `sys_markers` is empty, earlier handoffs included.
- **Apply** runs on copies of the files and moves the results into place with a journal and an undo set; a failure
  after the check is `ApplyFailed` (its own reason and sentence), never a conflict. **No `git worktree prune`**
  anywhere: only the core's own records are removed (spec §4.5, §7.6).
- **New reasons and actions.** `PlanApproval` with a retry (the plan stage handed in nothing), `BaselineUnknown`
  with `ContinueWithout`, `ApplyFailed`, `ScanFailed` with a rescan on Resume, `Reverify` at the decision,
  `AcceptConfig` for a git config change at the decision (always its own click, never folded into Apply).
- **Stage start and verify** put the tree back to the checkpoint first, except a stage that takes up its own work
  right after a restart cut it short (`keep_tree`).
- **Web taint** is set by the core's own decision on a `WebFetch`/`WebSearch` request (F7).
- **Working runs** are capped on every transition, not only at start.
- **Default service.** A task or a run that names no service gets Anthropic when it can be used, else the first service
  that can (`pipeline::default_provider`, one rule for both composers and for `Status.default_provider`).
- **Read-only views** (the composer's preview, the lane comparison) wait at most `READ_LOCK_WAIT` for a busy
  repository and say so; starting a run waits.
- **Protected by default** (policy): `**/.git`, `**/.git/**` (also denied to every stage), and the files Windows runs as
  programs (`**/*.cmd`, `*.bat`, `*.com`, `*.exe`, `*.ps1`). A check whose program is found only inside the folder it
  runs in, or nowhere on PATH, is not run.
- **How a check finds its program** (checks.rs): PATH without relative folders or folders inside the tree (junctions
  resolved), `NoDefaultCurrentDirectoryInExePath=1`, the first word resolved over PATH and PATHEXT as cmd.exe does. A
  refused check fails with a sentence that says to write the path (`.\gradlew build`) to run a script of the project.
- **One core per folder.** `Core::start` first takes `instance.lock` in the data folder and in the worktrees folder
  (open without write sharing, released by the OS whatever way the process ends, so nothing goes stale). A second core
  is refused with a sentence naming the folder and the holding process; the window shows it in a dialog and brings
  the holder's window to the front. A worktrees folder must be empty, carry the core's mark for this data folder
  (`secure-ade-worktrees.json`), or be this data folder's own default; anything else is refused before recovery
  touches it.
- **A failed apply.** `ApplyFailed { error, damaged }`: refused before anything was written, or failed after the check
  passed; what the core changed is put back, `damaged` names what it could not put back and `error` names the folder
  holding their old content. Apply can be tried again from it (Resume cannot); a restart in the middle of an apply
  undoes it from the journal and does it again.
- **A handoff** carries the core's facts (state, turns, cost, role, the patch's file names each quoted with hidden
  characters shown, the clean-room checks, refusal counts, `facts` with the review's verdict, service and finding
  counts). The agent's own summary is kept, unconfirmed, and reaches no prompt and no `memory_search` until the user
  confirms it; a discarded run keeps no agent words.

### Tests of fix round 2 (T1–T11, PL-16, CONF-13)

What the tests now drive, and where a note above says otherwise. The tests that guard a fix were run against the
core with that fix taken out (a script edits a line or two per fix, builds, runs the tests, puts the files back byte for
byte) and failed there; the e2e checks 13, 13b and 34 likewise against a core built that way. The hygiene changes
(git and node required, scratch folders removed) guard no fix and were not.

- **Unit and integration tests need git and node.** The runs.rs and lib.rs tests that drive a fake agent host used to
  return green when either was missing (the M4.5 note "skipped without git or node" no longer holds): they now fail
  saying what is missing. Scratch folders are removed also when a test fails (`Tmp`, `Leftovers`), after the core
  that used them is gone. gitsafe's control requires the config-hook marker only where a plain commit in a repository
  with only such a hook runs it (a git older than config hooks has none to fire); worktree.rs makes its own sample hook
  instead of relying on git's templates, and the "not a repository" case accepts the "not the repository root" refusal
  when the temp folder is inside some work tree.
- **runs.rs integration tests** (fake host modes in the test's `FAKE_HOST`): a clean room told apart from the run's
  own tree by a file git ignores (`PLANT`: the run's verify passes, the clean room fails, red, Apply needs force, T3);
  a detached process a stage left running is gone at stage end and the tree stays the checkpoint (`CHILD`, T4); and
  the glue T5 listed: the watchdog's timeout, a check that rewrites a tracked file (moved, in the run's tree and the
  clean room), a stage that changes the shared git config (waits; Resume accepts it), an apply conflict and Apply
  again, a failed setup and Resume, a setup that fails only in the clean room, VerifyFailed and KeepFailed, a host
  that dies twice (one automatic retry, then the user), a budget spent by reported cost, Finish after a stop, an
  approval given after the seal (`by: sealed`), a third-party stage that gets `[withheld …]` for the words of a task
  that saw a private note (and the run's handoff kept from third parties), the user's Rework (note in the first
  message, round attended) and ApprovePlan with an edited step. The taken-task-id test now resumes and the stage
  starts; the flow test pins each attempt's `audit_head` to its `stage_ended` line; the web-taint test follows the
  taint through the implementer (refused by `tainted`, no card), Apply (needs `confirm_taint`) and the handoff
  (pending); the restart test also recovers an apply that had written nothing yet.
- **lib.rs**: a host that calls a method the core does not offer gets an error answer and an `rpc_refused` entry.
- **pipeline.rs**: the random walk now also sends `StageInvariant` (rarely), checks that an accepted Apply passes
  `check_apply`, that the run's spend stays within budget, extra and one stage's cap (the generated turns report at
  most their stage's cap, as the host's own budget limit makes them), and builds the stage block of every stage it
  starts with markers planted in every agent-, repository- or user-written field (review and user causes, tainted,
  attended, without tester or checks). New: every length and count cap of §5.1, taint across a hop through facts
  alone, a bad rework note, a clean room whose setup failed or whose check moved the tree for `item_done`, and the
  rendered text a third-party review gets. memory.rs reads src/hidden.ts and compares its table with the core's.
- **Window sources** (tests/ui-state.test.mjs): no source renders a string as HTML (S17); the five key and plan
  commands stay plain synchronous commands, `task_changes` and `run_patch_file` run off the main thread, and the three
  removed commands stay removed (X-B, GW-14, SM-9).
- **e2e-pipeline.ps1** (35 checks): check 13 is the spec's for every request (each logged request carries
  `sys_markers`, count_tokens and refused keys included); the channels tried are run 1's last implementer summary,
  the tester's finding, and (13b) a file named by run 3's implementer, which may appear in later system texts only as
  one quoted name with its hidden characters shown. Check 31 needs its control: the same settings in a copy fire with
  plain git (fsmonitor, the filter, the hooks, gpg). Check 29 watches every process under the 3a driver and requires
  all of them gone before 3b. Checks 8, 9, 20, 24–27 look at git's exit codes and at the files themselves, not only at
  the core's words. Run 7 (its own repository and data folder) is the user's rework with a note (check 34). The fake's
  8 s delay on run 3's review is gone: the 3a driver exits before that stage makes any request. The script refuses a
  scratch folder inside a git work tree, waits for the fake to listen, stops when a leftover folder cannot be removed,
  reads the scratch path back as UTF-8 and judges cargo by its exit code. Every name it uses starts with `pipe-`.
- **README** now lists e2e-escapes, the layout check (`tests/ui-layout.mjs`) and the form rules
  (`tests/ui-forms.test.mjs`), and says what isolation there is: a run's tree keeps the agent's file tools out of the
  project folder; checks, setup and listed commands run repository code as the user (the "Known limits" above that say
  README lacks e2e-escapes no longer hold; `docs/policy-coverage-probe.md` part 3 then still said "还没做", and has
  since been retitled 「修复方向（已做）」: Fix round 3, CONF-13).
- **Still not covered**: a half-done apply through runs.rs (only worktree.rs's `an_apply_cut_short_is_undone_and_done_again`);
  the Job's failure to be created (lib.rs still turns it into `None` without a word, T4's product half); the e2e process
  check was not shown failing (the host also ends its own children when its input closes); GP-05's host half.

## Fix round 3 (repair of what the skeptics found in round 2)

What changed against the notes above; where they say otherwise, this wins. Every fix below has a test that was run
against the tree with that fix taken out (a script edits one or two lines, builds or copies, runs the tests meant to
catch it, puts the files back byte for byte) and failed there: 24 core edits in 4 batches, 21 window and host edits on
a scratch copy of the sources, one shell edit.

- **Variation selectors (PL-5).** U+FE00–FE0F are shown as marks everywhere (core `memory::hidden_at`, window
  `src/hidden.ts`), except U+FE0E or U+FE0F right after a character that takes one (`EMOJI_BASES`, the same table on
  both sides, the memory.rs test reads the window's copy) or inside a keycap sequence. A second selector in a row is
  shown. Stage inputs, the patch's `hidden_chars` flag and the user's own plan steps use the same rule.
- **Keeping a stage's tree (PL-7).** Only when the new attempt is the same stage in the same round, its work was
  never scanned, and no clean-room verify came after it (a Finish or Reverify, so a decision in between).
- **Background work (GP-05).** `run_in_background` given as a string or a number counts (`"true"`, `"1"`, `1`; not
  `"false"`, `"0"`, `0`). The host sends with each `result` how many background tasks still run
  (`agent-host/background.ts`, from the SDK's `background_tasks_changed`); a stage whose turn ended with work still
  running is not nudged or ended for not handing in. A stage's Claude Code runs with
  `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` (probe B5 with its control B5c in `docs/policy-coverage-probe.md` A6:
  Bash and Agent lose the parameter; Monitor still backgrounds and stays refused by the core). e2e-pipeline check 35.
- **What picks a check's program (GP-01).** `manifest::TOOL_CONFIG_GLOBS` (cargo config and toolchain files, npm and
  yarn settings, MSBuild's Directory.Build files, `.mvn/**`, the gradle wrapper) is protected by default, flagged in
  the patch, and denied to the implementer in a run with a tester. A check or setup command with `-m <module>`
  protects and flags `<module>.*`, `<module>/**`, `_<module>.*` and `_<module>/**` at the top of the tree.
- **Path rule counts (GP-11).** `rule_matches` counts each role or phase rule against the project's tracked files
  (git ls-files through gitsafe, then the policy's own matcher); the role and phase editors show the count under each
  rule and warn at zero.
- **Jobs (T4).** A stage host and a check start suspended and run only once they are in their Job
  (`job::spawn_suspended`, `Job::adopt`). A host that cannot be put in one is not started (`task_job_failed` in the
  audit, the stage start fails and Resume retries); a check that cannot is not run (`check_not_started`).
- **Mirrors of the core (T11).** pipeline.rs and runs.rs tests write `tests/fixtures/pipeline-mirror.json` and
  `sibling-mirror.json` (what `step` accepts and what `select_inputs` hands on, per state; what `sibling_taken` says);
  run-info.test.mjs holds `runActions`, `inputWords` and `siblingTaken` to them. It found one difference:
  `siblingTaken` ignored that a lane is only the sibling of a lane made at the same time.
- **Folders a setup made (new).** Recorded folders are compared with the file system's own name rule (`policy::fold`).
- **A restart's charge (new).** The gateway hears each billed request as it leaves and as it ends; the count of
  requests that may have reached a model is kept in the task folder (`model_calls`). After a restart, a stage cut
  short with none is charged nothing; one with some, or with no count, keeps the cap estimate.
- **Apply onto the commit decided on (new).** The run keeps the commits the user decided on (the base, or the head
  they confirmed by name); the apply reads the project's HEAD again under the repository lock and refuses any other.
- **Names that differ only in case (new).** A repository with such paths is refused before a run starts, naming the
  pairs and the remedy (git mv one of each pair), not the renormalize advice.
- **A lock file another program holds (new).** Its pid counts only when that process is alive and started before the
  lock was taken; otherwise the sentence says another program holds the file and no window is brought forward.
- **A lane's review findings (UI-08).** `run_facts` takes the latest review only when it read the head shown.
- **The probe notes (CONF-13).** `docs/policy-coverage-probe.md` part 3's last heading reads 「修复方向（已做）」 and
  points to the gate-hardening section and Fix round 2 for how each fix was made and tested; the two older notes
  above that said it still read "还没做" are corrected (R-10, in Fix round 4).
- **A second start (RUNS-01).** Run twice on a scratch data folder (debug build): the second start shows its dialog,
  opens no window, writes `logs/startup.log`, exits with code 1. The first window then stayed minimized: the
  window looked for was the first visible one of that process, which is Tao's own event window or a debug build's
  console. The main window now has its own class (`SecureADE.Main`, tauri.conf.json) and is found by it; rerun, it
  was restored and in front. That run had no user input for longer than the foreground lock time-out, so it does
  not show the case of a user who is typing; a real click on the dialog's button gives the second process the right
  to bring a window forward.
- **Window.** A tool approval that arrives while the inspector is tucked away hangs a note under the 审批 button
  (查看并决定, 拒绝; allowing needs the whole call, so only the card offers it), and the live map node turns amber
  with the approval beside the map (AU-2). Check and clean-room columns keep room for a check's name on a map wide
  enough to name its nodes (AU-5). Lane lines, the inspector's run cards and the verdict's line keep each fact whole
  and never end a line on a separator (AU-9). The lane rail and the map show their tooltips on keyboard focus (one
  `Tip`, src/tip.tsx; AU-14). A built-in role's limits read as values; locked plan items carry a lock (AU-15). Apply
  waits until a file longer than one screenful of rows was drawn to its last row, and 在改动里看 opens the flagged
  line; diff rows wrap; a binary file says so; a patch over the limit is headed 不能应用; the plan approval shows its
  steps before the request and holds its buttons while four runs work; the compare pane waits for its own file's
  answer; the net tab's badges keep their room; the wording items of the review.

Not verified here: a stage host or check whose Job Windows really refuses (the tests make it refuse); the second start
with a user who is typing; a planted `.cargo/config.toml` runner or `pytest.py` actually forging a check (the probes in
the review show the mechanism; the tests show the files can no longer be written unasked or go unflagged).

## Fix round 4 (repair of what the attack on round 3 found)

What changed against the notes above; where they say otherwise, this wins. Three agents fixed the four reviews' findings
by file (core-checks: worktree.rs, manifest.rs, checks.rs; core-engine: pipeline.rs, runs.rs, lib.rs, gateway.rs,
memory.rs, plan.rs, the new outside.rs, agent-host, src/hidden.ts; the window: src/ and its tests), and an integration
step joined what needed another agent's file and closed two gaps of the round's own fixes. Every fix has a test that was
run with that fix taken out and failed there.

**What a passing check is (GP-01, F1, F2).** The core runs each check and records its exit code; no agent can change
that record. A check runs the project's code, this change included, with the user's rights, so a change can make a
check report success without testing anything: end the process early, switch the tests off in the build or test
configuration, or put a file where the runner loads a module from. File rules cannot rule this out. The patch flags
name the routes that are known, and the grade is what the checks report, not proof. Listed commands (`cargo test`,
`npm test`) run the project's code too (build.rs, package scripts) and can write outside the tree; only a system
sandbox (M2, not built) would contain them. A process a check starts through another service (WMI/CIM, the task
scheduler) is not in the check's Job and does not end with it (F2: accepted and documented; README's process
sentences say so).

- **Patch flags for what can make a check pass (GP-01, core-checks).** `manifest::BUILD_CONFIG_GLOBS` (build and test
  configuration in every ecosystem the checks use, anywhere in the tree, replacing the four test-settings globs) is
  Sensitive 「改变构建或测试方式的配置」; a Python file named like a standard library module or a `-m` module, at the
  top or in a folder a check changes into, is Sensitive 「和 Python 模块同名：检查可能运行它而不是那个模块」; added lines
  outside test files that end the process are `ProcessExit`, and lines over 1000 characters or with a 32-character run
  of blank-drawing characters are `WideLine` (W10). `-m` is a module only after a Python launcher (`pytest -m
  integration` protects nothing, R-9), and the module's protected rules are in the folder the command changes into
  (`cd backend && py -m pytest` protects `backend/pytest.*`, R-2). A repository with a file named like a folder (`lib`,
  `LIB/util.js`), or (when `core.ignorecase` is false) a folder spelled two ways, is refused with the pair and the `git
  mv` remedy (R-8, A2-6). None of this makes a passing check a proof: the flags make the routes visible, each needs its
  own tick. What the flags do not see: an exit through an alias, a name built at run time or a call split over lines,
  Python's NFKC reading of full-width letters, Unicode escapes in Java/C#/JavaScript names, code that disarms the test
  runner without ending the process (replacing `unittest.TestCase.run`), and a cd or `-m` inside a nested `cmd /c`.
- **The run's patch uses all of it (integration).** runs.rs builds the patch with `worktree::build_project_patch`
  (the project's checks and setup), not `build_patch` with the module rules alone, so the two cases only the commands
  decide are flagged in a real run: a standard library name in a folder a check `cd`s into, and a check's `-m` module
  outside its own folder (runs.rs `a_runs_patch_flags_python_files_named_like_what_its_checks_load`).
- **Tool configuration outside the tree (F1's persistence, core-engine; tables widened by the integration).** Checks
  run tools that read configuration from outside the tree. `outside::ANCESTOR_FILES`, read in every folder above the
  worktrees folder: `.cargo/config(.toml)`, `Cargo.toml` (a workspace's `[patch]` and `[profile]`), `rust-toolchain(.toml)`,
  `Directory.Build.props/.targets/.rsp`, `global.json`, `NuGet.Config`, `Directory.Packages.props`, `go.work`, `.yarnrc`,
  `.yarnrc.yml`, `pytest.ini`, `tox.ini`, `setup.cfg`, `pyproject.toml`, `conftest.py`. `outside::PROFILE_FILES`, below
  the folder an environment variable names (looked in only when it is set): `%USERPROFILE%` `.cargo/config(.toml)`,
  `.rustup/settings.toml`, `.npmrc`, `.yarnrc.yml`; `%APPDATA%` `npm/etc/npmrc`, `go/env`, and in every
  `Python/*/site-packages` `usercustomize.py`, `sitecustomize.py` and `*.pth` (a part with `*` matches the names there
  now); `CARGO_HOME` `config(.toml)` and `RUSTUP_HOME` `settings.toml` as the core's own environment has them (checks
  inherit neither, so their tools use the profile's). The core records these files (each path with its sha256, or
  "missing") when a run's Prepare begins, in `runs/<id>/check_env.json`, and compares again after every stage ends and
  before and after every verify and clean room. A file added, changed or removed since the run began makes the run red
  (`check_env_changed`, the files named as full paths, "the checks may not have run as written"), is audited
  (`check_env_changed`), and the run's later checks are not believed: no work item is done by them, and later stages
  read that those checks may not have run as written. `Run.env_changed {files, first_ms}` keeps what was seen, and no
  later round clears it. A plain task records them when it starts; if they changed, its checks do not mark its work
  item done, and the task says why. Limits: it sees only the files of its tables (not the environment, the registry,
  or an unlisted file), not a file changed and put back between two looks, and not one already there when the run
  started (the core does not judge what such a file says: look above your worktrees folder and in your profile if
  checks pass oddly); it names a change, it does not stop the code that made it. The test points the variables at a
  scratch folder (`outside::tests::each_tool_configuration_file_is_watched_where_its_tool_reads_it`); nothing is
  written into the real profile.
- **Subagents run in the foreground (R-1, core-engine).** A stage's Claude Code runs with background work switched off
  (`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`), which takes `run_in_background` out of a subagent call, so the core takes
  a call that says nothing as a foreground call and allows it; only a call that asks for the background in so many
  words (`true`, `"true"`, `1`, …) is refused, with "Call the tool again without run_in_background". Fix round 3
  refused every subagent call in a stage (it asked for a key Claude Code removes again). e2e-pipeline check 36 runs a
  stage's subagent through the fake model (37 checks now).
- **What a stage is charged (A2-1, R-6, R-7, core-engine).** A model request counts as possibly billed from the moment
  it leaves for the service. It is given back only when the service refused it (a status that is not 2xx) or it never
  got an answer (no connection, the request could not be sent, nothing came back); one the service answered 2xx stays
  counted however the answer ends (the host stopped, timed out or killed in the middle of a streamed answer), and one
  still waiting when the app crashed stays counted too. So a stage stopped, timed out or cut off by a crash during its
  first answer is charged its estimate (its cap; for a stop you asked for, the cap scaled by the time it ran), not $0.
  A test drives the whole chain: a stage's request through the real gateway to a fake service, the app's process
  killed mid-turn, the app started again: the cap is charged; a stage cut off before any request is charged nothing.
- **A recovered apply (A2-4, A2-5; written by core-engine, put in the tree by the integration).** RecoverApply settles
  what the cut-short apply left first and applies nothing new (`worktree::settle`): one that had finished (its journal
  says every file is as it meant, or the patch already reverses cleanly onto the folder) is recorded as Applied with
  the folder's real HEAD; one that was undone, or had changed nothing, goes through the same HEAD check as a first
  apply, and on a HEAD that moved it is refused with the usual sentence before anything is written. Before, an apply
  whose journal was on disk skipped the HEAD check and was applied again onto a commit nobody confirmed, and one that
  had finished was refused as "not applied" after a HEAD move. `worktree::apply_resume` and `apply_started` had no
  caller left and are gone (and `apply_inner`'s `resume` with them); worktree.rs's crash test now drives what
  RecoverApply calls (`settle`, then `apply`).
- **Hidden characters (A2-2, A2-7, A2-8, core-engine).** U+FFF0–U+FFF8 are marked (they draw as nothing). A
  presentation selector is text only after a character that draws as text and takes one (207 code points: X with "X
  U+FE0F" in Basic_Emoji, from Node 26.15's ICU 78.3, Unicode 17.0), or in a keycap; after an emoji that already draws
  as emoji, or any other symbol, it is marked (it changes nothing a reader sees). Open point: whether
  emoji-variation-sequences.txt gives some emoji a text style could not be checked (no copy on this machine, nothing
  could be downloaded); if it does, a selector after such a base is shown though it is text (more is shown, nothing is
  hidden). The core marks a CR that no LF follows, as the window does. The core writes what it shows for a table of
  cases to tests/fixtures/hidden-mirror.json; tests/hidden.test.mjs holds the window's `reveal` to it and checks the
  case list against the engine's own Unicode data. npm test now runs it (package.json).
- **Submission caps (G-2, core-engine).** Every submission cap is a named constant in pipeline.rs (`PLAN_SUMMARY_MAX` …
  `PATH_MAX`); the core sends them with each stage's task config (`stage.caps`) and the host builds its submit tool
  from them (agent-host/submit-schema.ts), so the host has no number of its own (tests/host-framing.test.mjs holds it to
  tests/fixtures/submit-caps.json). Texts that name a limit are built from it. Not done: the `plan_propose` and
  `memory_propose` schemas in agent-host/main.ts keep their own numbers (not submit tools; plan.rs and memory.rs check
  those inputs again).
- **Rule counts (R-4, A2-3, W9; core-engine and the window; the walk by the integration).** `rule_matches` runs git in
  the project folder: `files` are its tracked and untracked files that are not ignored, relative to the project folder
  as the policy matches them. `ignored` counts what git ignores there once per entry: an ignored file the rule matches,
  or a folder git ignores whole when a real file in it matches. Round 4 first counted such a folder whenever the rule
  could reach into it, which turned a false alarm into a false all-clear; the integration replaced that with a walk
  (`count_ignored`) that reads the folder until each rule's first file, goes only into folders a rule still open can
  reach, and never through a link. `IGNORED_SCAN_ENTRIES_MAX` (20,000 entries) and `IGNORED_SCAN_TIME_MAX` (1 s) bound
  a request; a rule a limit left unanswered for what was not read gets `scan_capped`, and the window shows
  「被 git 忽略的文件夹太大，没有数完」 beside its count. A zero is never "protects nothing": the note under a list says
  once that files made later, and files in ignored folders, are still protected. A request with more than
  `RULES_COUNTED_MAX` (64) rules is refused with a sentence built from it, and the window shows the core's reason.
- **Smaller core items (core-engine).** keep_tree's clean-room clause is gone (R-11: every way to a clean-room verify
  leads to a new round; the round clause alone holds the case, and the test fails without it). A lock file names its
  holder by the holder's own creation time, compared exactly (A2-9), so a clock set back after the start no longer
  makes a live Secure ADE read as "another program"; a lock written by an older build has no `created` and its holder
  reads as another program (only an upgrade while the old app runs).

### Fix round 4 (window)

- **Drawn means drawn for that file (W1).** The diff pane keeps how far it drew, and which long rows were opened, with
  the file they were for, and every file gets a pane of its own: expanding one long file never counts another as drawn,
  by the list or by 在改动里看.
- **Rows of many screens (W10).** A row longer than ROW_FOLD_SCREENS (2) screens of the default pane (src/diff.ts
  ROW_SCREEN, 88 x 20 characters) is folded after its first screen behind 「展开这一行（N 个字符）」; a file with one
  counts as not drawn until it is opened (`drawnInParts`), as a file past ROWS_STEP rows does. The core's `wide_line`
  and `process_exit` flags are shown with their lines, each a link to its line. The core flags at 1000 characters
  (WIDE_LINE_CHARS) and the window folds at 3520 on purpose: a flag is a tick, a fold is an open.
- **The HEAD after a refusal (R-5).** The decision view reads run_patch again on every epoch and on entering
  ApplyFailed: a HEAD that moved after the decision shows its card and tick, and 再应用一次 can name it.
- **The approval note (W2, W3, V-1, W11).** It keeps the approval it first showed until that one is answered or
  opened, and says how many more wait; its buttons sit where a count or a longer name never moves them. It is narrow,
  each line whole on one line, and it moves below the page's title (the element marked data-page-title) where the two
  would meet. 查看并决定 opens the inspector on 审批 with that card's head at the top, marked, the focus on its first
  control, never 允许. Task and run names are shown through reveal everywhere the window names them (runinfo.ts
  shownName).
- **Smaller window fixes.** The rework form waits while four runs work (W4). A clean room whose setup failed reads
  「准备 ✗」 first wherever its checks are summarised (W5). A card's fact line cuts a fact's words before its mark and
  counts what does not fit as 「+N」 (src/views/Facts.tsx, layout.ts factsShown; W6). Keys from a tool's input or the
  host are read with Object.hasOwn (src/own.ts, call.ts labelOf, util.tsx toolMeta), and each approval card has an
  error boundary that shows the call as JSON with 拒绝 only (W7). A field's name takes at most 40% of the row (W8). A
  check node names the failed checks in a tooltip on keyboard focus (W12). The inspector's and the palette's tracks
  have a zero minimum (V-2). Limits and timings are exported constants, and the stylesheet's breakpoints that restate
  one are held to it by tests (W13). The run map's wires are measured in the map's own box (since AU-14 put each
  stage node inside its tooltip's host, every wire to a stage node was drawn from the map's corner).
- **Rule counts (R-4, A2-3, W9).** The line under a rule says what was counted (tracked and untracked files, ignored
  ones an entry at a time); a rule at zero says so in a few words and the note under its list says once what it still
  protects (never that it protects nothing); a failed count says why, in the core's own sentence; a count the core
  could not finish says so beside it (integration).
- **GP-01 in the window's words.** A pass is the check's own report: 「报告通过」, the verdict card's quiet line
  「检查运行的是这次改动后的代码，结果由它自己报告」, and the composer and the project's checks page say what the core does,
  not more. The grade label 「可以应用」 is unchanged.
- **Tests.** tests/ui-layout.mjs gained BEHAVIOUR: DOM-level checks a view must pass when used, run in the page at every
  size (a failure is a `behaviour` finding), and EXPECTED_ERRORS for a view that breaks a card on purpose. The mock has
  a hook for each case (src/dev/mock.ts, the list at its end) and `adeMock.ask()` for an approval that arrives when a
  check wants it.
- **Not done by the window:** plan item titles are shown through reveal in the task and run headers, but not yet on
  Home's and the composer's item chip (they are not task or run names, so outside W11).

### Fix round 4 (integration)

- Put in the tree what only another agent's file could take: item 3 (`worktree::settle`, the new RecoverApply path in
  runs.rs `try_apply`, its two tests), runs.rs's switch to `build_project_patch` (with a new test through a real run;
  `use crate::manifest` went with the old call), and `tests/hidden.test.mjs` in npm test. `apply_resume`,
  `apply_started` and `apply_inner`'s `resume` had no caller left and are removed; worktree.rs's crash test moved onto
  `settle` + `apply` with the same assertions and settle's own verdict per cut.
- Closed two gaps a refuter found in the round's own fixes: the outside tables above, and the ignored-folder walk with
  `scan_capped` (core, window, mock).
- **Contracts.** The window's shapes (src/api.ts) match what the core sends: `FlagKind` `process_exit` and `wide_line`,
  `Issue` `check_env_changed`, `RuleMatch` with `ignored` and `scan_capped`, `Run.env_changed` (now in api.ts, left out
  while None), and the failure sentence (the core's own, shown after 「没能数出这些规则匹配的文件：」). A node test
  (tests/ui-state.test.mjs) reads the Rust definitions and holds api.ts and the mock to them. The mock now sends what
  the core sends: `scan_capped`, a `rulecap=1` case, the core's REPO_BUSY sentence (it had its own words), full paths
  for `check_env_changed` with `env_changed` beside them, and the `process_exit` flag the core gives the `sys.exit(0)`
  of its Python file (named `difflib.py` at the top now, where acme-web's checks run, since the core would not flag
  `backend/difflib.py` for that project).
- **Two window details the faithful mock showed.** One file can carry two flags (a Python file named like a module
  that also ends the process); each is a row to tick, and the hint before Apply counted those rows as files
  (「先勾选 5 个需要你确认的文件」 for four files). It now says 「先勾选需要你逐个确认的 5 项」, the list's own count
  (src/decide.ts). The capped line under a rule broke as 「…没有数」/「完」 in the narrow role column; it breaks only
  at its space or after its comma now (`.rule-count.capped { word-break: keep-all }`).
- README says, plainly, what a check's pass is and is not, what the flags see and do not see, what the check
  environment covers and does not, and that a process started through another service escapes the Job; the sentences
  that claimed more (「agent 伪造不了」, 「完成由内核证明」, 「结论由内核判定」, 「整棵树一起结束」) are gone.

### Fix round 4 (repair of what the skeptics found in the integrated tree)

Two skeptics attacked the integrated round 4 (core: A4-1 to A4-9, window: AW4-1 to AW4-11). Each finding was checked
first; every fix has a test that was run with the fix taken out and failed there (core: one build with every mutant,
each test failing on its own fix; window: one scratch copy per mutant; browser: the mutation harness serving the
module without the fix).

- **A subagent in a worktree of its own is refused (A4-1).** R-1 let a stage's `Agent` call through when it said
  nothing about the background; one with `isolation: "worktree"` made the stage's Claude Code run git on the user's
  repository, and it rewrote a relative `core.hooksPath` in the shared `.git/config` to an absolute path with no tool
  call the core could decide (the attack's two repeats; the run then stopped for a git config change the user never
  made). `policy::AGENT_REFUSED_KEYS` (`isolation`) is refused for `Agent` and `Task` in every task, plain or stage,
  with a sentence telling the model to call again without it; "remote" would run the subagent outside the core. The
  FAKE_HOST BACKGROUND mode asks about such a call; e2e-pipeline run 8 (a repository of its own with a relative
  hooksPath) checks the refusal, that no subagent ran, and that `.git/config` and the run are untouched (check 37).
- **A run keeps its own start (A4-2).** The start fingerprint lived in `runs/<id>/check_env.json`, beside the
  worktrees folder; a stage that removed it was compared with what it had planted (silently taken as the start) and
  graded Green. `Run.env_start` now holds the start (the files that are there, `outside::present`), set once by
  `Event::CheckEnvRecorded` at the first Prepare, kept in memory while the core runs and written to run.json from
  there; `CHECK_ENV_FILE` is gone. A run whose Prepare ran under an older build takes what is there at its first look.
  The ERASE mode removes every `.json` record of its run mid-stage: the plant is still named and the run is red.
- **Process-exit flags (A4-3, A4-4).** `PROCESS_EXIT_CALLS` gained the exec family (C's names, which also catch
  `os.`/`nt.`/`posix.`), `P_OVERLAY`/`_P_OVERLAY`, `pytest.exit(`, `SystemExit` as a name anywhere (an
  `except SystemExit:` is flagged too: one tick), and `process.exit`/`process.reallyExit`/`Deno.exit` without the `(`.
  An entry that ends in a name is matched at the end of a name too (`process.exitCode` is not `process.exit`).
  `exit_text` reads `?.` as `.` and quoted names as names (`x['exit']`, `require('process')`, `require('node:process')`,
  `getattr(os,'_exit')`). Test files are read too, for every entry but `CAUGHT_IN_TESTS` (`sys.exit(`, `SystemExit`):
  unittest reports a SystemExit raised at import or in a test as an error (checked with Python 3.14: exit 1), while a
  new test module that calls `os._exit(0)` ends the suite with 0 before the existing tests run.
- **Build configuration (A4-5).** `BUILD_CONFIG_GLOBS` gained `tsconfig*.json`, `jsconfig.json`, ESLint and Prettier
  settings and ignore files, `.pytest.ini`, `pytest.toml`, `.pytest.toml`, ruff, mypy, flake8 and pyright settings,
  and `*.sln`/`*.slnx`.
- **Python module shadowing (A4-6).** `launcher_at` reads the free-threaded names (`PYTHON_FREE_THREADED_SUFFIX`:
  `python3.14t`, `python3t`). `PYTHON_RUNNER_IMPORTS` names what `-m pytest` imports as it starts (`pluggy`,
  `iniconfig`); a file named like one where such a check runs is flagged. Other packages a runner imports (plugins)
  are not, and README says so. pytest is not installed here: the two names are from pytest's source, not a run.
- **The fingerprint's tables (A4-7).** `.pytest.ini`, `pytest.toml`, `.pytest.toml` above the tree; pip's
  `pip.ini` under `APPDATA`, `USERPROFILE` and `ProgramData`; the site-packages of a Python installed for the user
  only (`LOCALAPPDATA/Programs/Python/*/Lib/site-packages`: `*.pth`, `sitecustomize.py`, `usercustomize.py`).
- **The files stay (A4-8).** The red run's sentence (`outside::run_sentence`) and the window's issue line
  (`runinfo.ts ENV_FILES_STAY`) say the files do not change back, a run started later takes them as its start, and to
  put them back if the user did not make the change. Not done: starting a later run amber while such a file is still
  as a red run saw it. It needs a way for the user to accept a change of their own, or every later run would be
  marked until the file changes or the red run is pruned.
- **The gateway's status line (A4-9).** `exchange` holds the answer's first bytes back until its status line is whole
  (a LF, or `MAX_HEAD` bytes), reads the status from that line (`status_of`), then passes them on; an answer that ends
  inside its status line is passed on as it came. A 2xx whose status line arrives in two reads is Answered.
- **Window.** A refused Apply reads the patch view again, so the HEAD or config card it asks for comes up (AW4-1).
  Rows fold on what the pane draws (`drawnChars`: hidden characters as their marks, `WIDE_CHARS` two columns) and a
  folded row shows one screen as drawn (`drawnHead`) (AW4-2). A run whose check environment changed leads its facts
  with 「检查环境 ✗」, its verdict line says the reports cannot be relied on, and the compare page's clean-room cell and
  the map's and lanes' tooltips say so (`envChangedFor`, by the rule pipeline.rs tells stages) (AW4-3). Plan item
  titles and phase names are shown through `shownName` on the board, the item panel, the overview, Home, the task
  header and the composer, aria-labels and tooltips included; the panels' edit boxes keep the raw value (AW4-4). The
  run header's line is drawn with `Plain` (AW4-5). The approval note measures the title's drawn text, not its
  element (`titleTextBox`), so it is no longer dropped onto the project page's tabs; at 1080x660 its bottom edge still
  overlaps the top 4 px of the 检查 tab's count badge (every tab's and toolbar button's icon, label and count stay
  visible and clickable at their middle, which projnote/plannote check) (AW4-6). 「用检查标成完成」, and one sentence on who decides a review's conclusion
  (`REVIEW_VERDICT_RULE`) (AW4-7). The focus guard against 允许 is gone: the head and 拒绝 always come first (AW4-8).
  Shared limits are named once in runinfo.ts and held to the Rust constants, roles.rs's included, and a default name
  is cut by characters (`defaultName`) (AW4-9). A row's tooltip keeps a flag's words beside the hidden-character
  sentence (`rowTip`) (AW4-10). The patch view keeps only its latest read, and `drawn` is kept under the sha256 of the
  patch the panes draw (AW4-11).
- Superseded above: "in `runs/<id>/check_env.json`" in Fix round 4's tool-configuration item (A4-2), and "outside test
  files" in its patch-flag item (A4-4).
