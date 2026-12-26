//! Pipeline runs (docs/pipeline-spec.md §2.2, §3.1, §4.1, §7): the run records, the driver that
//! feeds events to `pipeline::step`, and the I/O its effects ask for. `step` decides; this file
//! only does what it asks, under the locks, and reports back as events. Nothing here judges a
//! stage's work: scans, checks and the patch are core facts that `step` reads.
//!
//! Locks, always in this order and never the other way round: a run's effect lock (its effect
//! batches never interleave), a project's repo lock (every core git call on that repository),
//! then `runs`, `tasks`, `store` or the audit log, each only briefly. `runs` is never held while
//! starting or stopping a task or running git.

use crate::action::{Action, Class, Facets};
use crate::changes::{self, Changes};
use crate::evidence;
use crate::gitsafe::GitEnv;
use crate::memory::{self, CheckRun, Kind, Memory, Project, Source};
use crate::outside;
use crate::pipeline::{
    self, Body, CheckOut, Effect, EndReason, Event, Grade, Issue, NewRun, Outcome, PatchInfo, Run, RunAction, RunState, Scan, ScanError, Severity, StageExit,
    StageKind, StageSpec, SubmitCtx, Verdict, Verify, WorktreeInfo, CLOSED_RUNS_KEPT, MAX_OPEN_RUNS,
};
use crate::plan::{ItemStatus, Phase, Plan};
use crate::policy::{self, Decision};
use crate::controls::{ControlsReq, ModelCaps};
use crate::providers::{self, Provider, RouteClass};
use crate::roles::Role;
use crate::worktree::{self, ApplyError};
use crate::{build_manifest, now_ms, random_hex, sha256_hex, ChecksFor, Core, NewTask, StageCtx, StartError, Task, UiEvent};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// What `stage_submit` answers a valid submission with (spec §4.3).
pub(crate) const SUBMITTED: &str =
    "Submitted. Secure ADE will check the worktree and run the checks itself. End your turn now; further tool calls are refused.";
/// Random bytes in a best-of-2 group id ("g-" and twice as many hex digits).
const GROUP_ID_BYTES: usize = 6;
/// How long a read-only view (the composer's preview, the comparison of two lanes) waits for a
/// project's repository lock before it says the repository is busy (CONF-16): a scan or an
/// apply of another run can hold it for minutes, and the window must not freeze behind it.
/// Starting a run waits as long as it takes.
pub const READ_LOCK_WAIT: Duration = Duration::from_secs(2);
const READ_LOCK_POLL: Duration = Duration::from_millis(20);
/// What a read-only view says when the repository stays busy past READ_LOCK_WAIT.
const REPO_BUSY: &str = "这个项目的仓库这会儿正被另一次运行使用（检查改动或应用补丁）：稍后再看";
/// Step 6 (docs/anti-laziness-spec.md §6.4): the debug switches of the pipelines' mechanisms (`ADE_EVIDENCE_OFF`, read at
/// start in debug builds only): `Cause::Evidence`, the evidence checks of a blocked hand-in, the stage stop gate, and the
/// two submission gates.
pub const SWITCHES: &[&str] = &["pipe_evidence", "blocked_check", "stage_gate", "review_coverage", "tester_change"];
/// The other writer an apply into the project folder is named as, for the plain tasks working there (§4.2 `foreign`).
pub const FOREIGN_APPLY: &str = "apply";

/// What a stage task's stop gate and submission gates read (§4.6, §4.7), recorded as it runs.
#[derive(Default)]
pub(crate) struct StageRecord {
    /// Stops the stage stop gate pushed back (`AttemptEvidence.stop_pushes`).
    pub pushes: u32,
    /// Refusals so far (each one's reference is "d" and its number), and the last `denied_calls_kept` of them.
    pub denials: u32,
    pub denied: VecDeque<pipeline::DeniedRef>,
    /// The lines `read` actions covered, per path as `rel_path` folds it: (first, last) inclusive, `None` to the file's end.
    pub reads: BTreeMap<String, Vec<(u32, Option<u32>)>>,
    /// The `view_changes` pages served, per (since, path): character ranges of the view's text.
    pub pages: BTreeMap<(String, Option<String>), Vec<(usize, usize)>>,
    /// The hunks those pages hold whole, per folded path.
    pub paged: BTreeSet<(String, pipeline::Span)>,
}

/// What a hand-in is checked against (`Core::submit_facts`, §4.6, §4.7).
struct SubmitFacts {
    failing_at_base: Vec<String>,
    denied: Vec<pipeline::DeniedRef>,
    hits: Vec<evidence::Hit>,
    tests_changed: Vec<String>,
    coverage: Option<pipeline::Coverage>,
}

// ----- what the UI asks and gets (§3.1) ---------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct BaseInfo {
    pub commit: String,
    pub short: String,
    pub branch: Option<String>,
    /// Tracked files with uncommitted changes in the project folder.
    pub dirty: u32,
}

/// What a stage may do, as the real policy decides it on the manifest the stage would get.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Duty {
    Yes,
    Ask,
    /// It would ask, but the run is unattended (or tainted): denied without asking.
    AutoDeny,
    No,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Duties {
    pub edit_impl: Duty,
    pub edit_tests: Duty,
    pub shell: Duty,
    pub web: Duty,
    /// Hosts its network may reach (besides its model service).
    pub network: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct StagePreview {
    pub kind: StageKind,
    pub role: String,
    pub role_name: String,
    /// Other roles that fit this stage.
    pub fits: Vec<String>,
    pub provider: String,
    pub provider_name: String,
    pub model: String,
    /// The host the stage's model traffic goes to: who receives the code.
    pub host: String,
    pub third_party: bool,
    pub other_vendor: Option<bool>,
    pub duties: Duties,
}

#[derive(Debug, Clone, Serialize)]
pub struct CheckPreview {
    pub id: String,
    pub name: String,
    pub must_pass: bool,
    /// A check of the work item: always there, always must pass.
    pub locked: bool,
}

/// The single source for refusing a run and for the composer's preview.
#[derive(Debug, Clone, Serialize)]
pub struct Preflight {
    pub ok: bool,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
    pub base: Option<BaseInfo>,
    /// One lane, or two for best-of-2.
    pub lanes: Vec<Vec<StagePreview>>,
    pub checks: Vec<CheckPreview>,
    pub budget_usd: f64,
    pub max_rounds: u8,
    pub unattended: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ChangeScope {
    /// base..head
    Run,
    /// One stage task: commit_before..commit_after.
    Attempt { n: u32 },
}

#[derive(Debug, Clone, Serialize)]
pub struct PatchView {
    pub info: PatchInfo,
    /// The stored patch as text, at most 512 KB: in patch order, every file whose whole diff
    /// still fits. A file is in it whole or not at all, and binary data is left out.
    pub diff: String,
    /// `diff` does not hold every file.
    pub truncated: bool,
    /// Every file of the patch, in patch order: whether `diff` holds it (`in_diff`), and in
    /// how many pages `run_patch_file` serves it.
    pub files: Vec<worktree::PatchFileInfo>,
    /// The commit the project folder is at now (None when it cannot be read). When it is not
    /// `info.base`, Apply needs `head_ack` of it among its acknowledgements.
    pub project_head: Option<String>,
    /// The repository's git config changed since the run's tree was made (None: it did not).
    /// Apply is refused until the user accepts it (`RunAction::AcceptConfig` with this `fp`).
    pub config: Option<ConfigChange>,
}

/// A change of the repository's git config, hooks or attributes, as the user is shown it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ConfigChange {
    /// The fingerprint as it is now: what `AcceptConfig` must name.
    pub fp: String,
    /// What changed, relative to the repository's git dir ("config", "hooks/pre-commit").
    pub files: Vec<String>,
}

/// The config change of the run's repository since its tree was made, if any.
fn config_change(wt: &WorktreeInfo) -> Option<ConfigChange> {
    let (fp, _) = worktree::config_fingerprint(&wt.common_dir, &wt.git_dir);
    if fp == wt.config_fp {
        return None;
    }
    Some(ConfigChange { fp, files: worktree::config_changed(wt).unwrap_or_default() })
}

/// A run folder whose record did not load at start (unreadable, set aside, of a newer format,
/// missing): its tree and its ref are kept (`recover_runs`), and the window says where they are.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct UnloadedRun {
    pub id: String,
    /// `<data>\runs\<id>`: what is left of its record (and a set-aside copy).
    pub folder: String,
    /// Its tree, while it exists.
    pub tree: Option<String>,
    /// Its stored patch, when it has one.
    pub patch: Option<String>,
}

/// What one attempt was handed (its stage_inputs), as the UI's handoff packet shows it.
#[derive(Debug, Clone, Serialize)]
pub struct InputsView {
    pub attempt: u32,
    /// Input ids ("a3", "v2", "p").
    pub ids: Vec<String>,
    /// The exact text, or None when it was not kept (a failed write).
    pub text: Option<String>,
    /// As the run recorded it when the stage started; `text` matches it byte for byte.
    pub sha256: String,
}

/// How many of a project's files one path rule matches (GP-11), or why the rule cannot be used.
/// Paths are the project folder's own, relative to it, as the policy matches them: for a project
/// in a subfolder of its repository, that subfolder's paths (R-4).
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct RuleMatch {
    /// The rule as given.
    pub rule: String,
    /// Files of the project folder it matches now, tracked or untracked (and not ignored); None
    /// when the rule is refused.
    pub files: Option<u32>,
    /// What git ignores there that it matches now, each counted once: an ignored file it
    /// matches, or a folder git ignores whole in which a real file (not a link) matches, found
    /// by a walk that stops at the first such file (`count_ignored`). None when the rule is
    /// refused.
    pub ignored: Option<u32>,
    /// A limit (`IGNORED_SCAN_ENTRIES_MAX`, `IGNORED_SCAN_TIME_MAX`) stopped the walk through a
    /// folder git ignores before it found a file this rule matches there: `ignored` counts what
    /// was found before that, and the window says the count is not complete.
    pub scan_capped: bool,
    /// The sentence saving refuses it with (`policy::path_rule`).
    pub error: Option<String>,
}

/// Path rules one request may have counted (a role's two lists, a phase's list).
pub const RULES_COUNTED_MAX: usize = 64;

/// How many entries (files, folders, links) one `rule_matches` request reads in all inside the
/// folders git ignores whole, which git lists by name only. A rule like `**/*.pem` that matches
/// nothing in a `node_modules` reads it to the end, and one of those holds tens of thousands of
/// entries: past this many, a folder not read to the end is said to be not counted
/// (`RuleMatch::scan_capped`), never counted as a match.
pub const IGNORED_SCAN_ENTRIES_MAX: usize = 20_000;

/// How long one `rule_matches` request may walk those folders: the editors ask again a moment
/// after each change to a rule (`RULE_COUNT_DELAY_MS` in src/rules.ts), and a slow disk must not
/// keep them waiting. Past it, the same as past `IGNORED_SCAN_ENTRIES_MAX`.
pub const IGNORED_SCAN_TIME_MAX: Duration = Duration::from_secs(1);

/// One lane of a best-of-2 group, for the side-by-side view (§3.1, §11 item 3): what the core
/// recorded or ran itself. An agent's claims are not in here, and nothing ranks the lanes.
#[derive(Debug, Clone, Serialize)]
pub struct RunFacts {
    pub run: String,
    /// 0 = A, 1 = B.
    pub lane: u8,
    /// `RunState::name()`.
    pub state: String,
    pub grade: Option<Grade>,
    pub outcome: Option<Outcome>,
    /// The lane's own implementer, and its reviewer (`other_vendor` against that implementer).
    pub implement: Option<StageUse>,
    pub review: Option<StageUse>,
    /// The clean-room checks of the head shown here; None until they ran on it.
    pub clean_room: Option<CleanRoom>,
    /// What it changed against its base: the patch's numbers once there is one.
    pub files: u32,
    pub additions: u32,
    pub deletions: u32,
    pub spent_usd: f64,
    /// From the start to the last thing the core recorded (to now while the lane works).
    pub elapsed_ms: u64,
    pub rounds: u8,
    pub attempts: u32,
    /// The latest review's verdict and its findings by severity.
    pub verdict: Option<Verdict>,
    pub findings: Severities,
    pub reverted: u32,
    pub auto_denied: u32,
    pub denied: u32,
    /// Patch paths that need the user's tick before Apply.
    pub flags: u32,
    pub tainted: bool,
    pub issues: Vec<Issue>,
    pub base: Option<String>,
    pub head: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct StageUse {
    pub provider: String,
    pub model: String,
    pub other_vendor: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CleanRoom {
    pub ok: bool,
    pub setup_ok: Option<bool>,
    pub passed: u32,
    pub total: u32,
    /// Must-pass checks that failed, then guards that regressed.
    pub failed: Vec<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Severities {
    pub high: u32,
    pub medium: u32,
    pub low: u32,
}

/// Both lanes of a best-of-2 group (§3.1): their facts, the files each changed against its base
/// split three ways, and for one file the difference between the two heads.
#[derive(Debug, Clone, Serialize)]
pub struct Compare {
    pub a: RunFacts,
    pub b: RunFacts,
    /// Both lanes started from the same commit (otherwise A↔B also shows what moved between them).
    pub same_base: bool,
    pub both: Vec<String>,
    pub only_a: Vec<String>,
    pub only_b: Vec<String>,
    /// headA..headB for the path asked for; None without one.
    pub diff: Option<Changes>,
    /// Why a lane's files are missing from the lists (no tree yet, git could not answer).
    pub notes: Vec<String>,
}

/// A lane's facts from its record alone; `files` are the patch's (compare_runs reads git when
/// there is no patch yet).
fn run_facts(r: &Run, now: u64) -> RunFacts {
    let head = r.patch.as_ref().map(|p| p.head.clone()).or_else(|| r.wt.as_ref().map(|w| w.head.clone()));
    let base = r.patch.as_ref().map(|p| p.base.clone()).or_else(|| r.wt.as_ref().map(|w| w.base.clone()));
    let stage = |k: StageKind| {
        r.spec.stages.iter().find(|s| s.kind == k).map(|s| StageUse { provider: s.provider.clone(), model: s.model.clone(), other_vendor: s.other_vendor })
    };
    // Only the clean room of the head shown counts: an earlier round's says nothing about it.
    let clean_room = head.as_ref().and_then(|h| r.verifies.iter().rev().find(|v| v.clean_room && &v.commit == h)).map(|v| {
        let mut failed = v.failed.clone();
        failed.extend(v.regressed.iter().filter(|id| !v.failed.contains(id)).cloned());
        CleanRoom { ok: v.ok, setup_ok: v.setup_ok, passed: v.checks.iter().filter(|c| c.run.ok).count() as u32, total: v.checks.len() as u32, failed }
    });
    // The latest review counts only if it read the head shown (the one that would be applied),
    // as in the grade (pipeline::grade): one that read an earlier round says nothing about it
    // (UI-08), and its findings are not this head's.
    let review = r
        .attempts
        .iter()
        .rev()
        .find(|a| a.kind == StageKind::Review && a.artifact.is_some())
        .filter(|a| head.as_ref() == Some(&a.commit_before))
        .and_then(|a| match a.artifact.as_ref().map(|x| &x.body) {
            Some(Body::Review { verdict, findings }) => Some((*verdict, findings.as_slice())),
            _ => None,
        });
    let mut findings = Severities::default();
    for f in review.map(|(_, f)| f).unwrap_or(&[]) {
        match f.severity {
            Severity::High => findings.high += 1,
            Severity::Medium => findings.medium += 1,
            Severity::Low => findings.low += 1,
        }
    }
    let last = r.attempts.iter().map(|a| a.ended_ms.unwrap_or(a.started_ms)).chain(r.verifies.iter().map(|v| v.at_ms)).max().unwrap_or(r.created_ms);
    let end = if r.state.is_open() { now.max(last) } else { last };
    let (files, additions, deletions) = r.patch.as_ref().map_or((0, 0, 0), |p| (p.files.len() as u32, p.additions, p.deletions));
    let count = |f: &dyn Fn(&pipeline::Attempt) -> usize| r.attempts.iter().map(f).sum::<usize>() as u32;
    RunFacts {
        run: r.id.clone(),
        lane: r.lane,
        state: r.state.name().into(),
        grade: r.grade,
        outcome: r.outcome.clone(),
        implement: stage(StageKind::Implement),
        review: stage(StageKind::Review),
        clean_room,
        files,
        additions,
        deletions,
        spent_usd: r.spent_usd,
        elapsed_ms: end.saturating_sub(r.created_ms),
        rounds: r.round,
        attempts: r.attempts.len() as u32,
        verdict: review.map(|(v, _)| v),
        findings,
        reverted: count(&|a| a.reverted.len()),
        auto_denied: count(&|a| a.auto_denied.len()),
        denied: count(&|a| a.denied as usize),
        flags: r.patch.as_ref().map_or(0, |p| p.flags.iter().map(|f| f.path.as_str()).collect::<BTreeSet<_>>().len() as u32),
        tainted: r.tainted,
        issues: r.issues.clone(),
        base,
        head,
    }
}

/// The files both lanes changed, only A, only B: each sorted, without repeats.
fn split_files(a: &[String], b: &[String]) -> (Vec<String>, Vec<String>, Vec<String>) {
    let (sa, sb): (BTreeSet<&String>, BTreeSet<&String>) = (a.iter().collect(), b.iter().collect());
    let both = sa.intersection(&sb).map(|p| (*p).clone()).collect();
    let only_a = sa.difference(&sb).map(|p| (*p).clone()).collect();
    let only_b = sb.difference(&sa).map(|p| (*p).clone()).collect();
    (both, only_a, only_b)
}

/// The other lanes of `run`'s best-of-2 group: the same group id, made by the same start (both
/// lanes get one `created_ms`), so an old group that happens to share the id never counts.
fn is_sibling(o: &Run, run: &Run) -> bool {
    o.id != run.id && run.group.is_some() && o.group == run.group && o.created_ms == run.created_ms
}

/// Best-of-2 (§7.6): a lane may be applied or kept only while no other lane of its group is
/// being applied or was already taken. `run_event` checks it with the transition, under `runs`,
/// so two quick decisions on the two lanes cannot both win; CloseSiblings then closes the rest.
fn sibling_taken<'a>(runs: impl IntoIterator<Item = &'a Run>, run: &Run) -> Option<&'static str> {
    run.group.as_ref()?;
    runs.into_iter().filter(|o| is_sibling(o, run)).find_map(|o| match (&o.state, &o.outcome) {
        (RunState::Applying, _) => Some("另一条线路正在应用到项目，这一条不能同时采用"),
        (_, Some(Outcome::Applied { .. })) => Some("这一组的另一条线路已经应用到项目，这一条不能再采用"),
        (_, Some(Outcome::KeptBranch { .. })) => Some("这一组的另一条线路已经保留为分支，这一条不能再采用"),
        _ => None,
    })
}

// ----- the records (§2.2) -----------------------------------------------------------------------

/// The run records: `<dir>\<run-id>\run.json`, one file per run, each written whole.
pub struct RunStore {
    dir: PathBuf,
    runs: HashMap<String, Run>,
}

/// A run id as `start_run` makes them: "r-" and lower-case letters or digits. No '-' after the
/// prefix, so no run's tree can be mistaken for another run's clean room ("<id>-v").
pub(crate) fn valid_run_id(id: &str) -> bool {
    id.len() <= 40 && id.strip_prefix("r-").is_some_and(|r| !r.is_empty() && r.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()))
}

impl RunStore {
    /// Loads every `<dir>\r-*\run.json`. What does not load is reported, and its folder stays
    /// (`unloaded`: nothing of such a run is collected as left over):
    /// - a record that cannot be read (another program holds it) is left as it is;
    /// - a record that is JSON but not a run this build knows (a newer version wrote it) is
    ///   left as it is, so that version can still read it;
    /// - a record that is not JSON (a write cut short), or names another run, is moved aside as
    ///   `run.corrupt-<ms>.json`; a whole `run.json.tmp` beside a broken record is loaded instead.
    pub fn open(dir: &Path) -> (RunStore, Vec<String>) {
        let mut warnings = Vec::new();
        let mut runs = HashMap::new();
        let _ = fs::create_dir_all(dir);
        for e in fs::read_dir(dir).into_iter().flatten().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            // Real folders only; a link here was not made by the core.
            if !valid_run_id(&name) || !e.file_type().is_ok_and(|t| t.is_dir()) {
                continue;
            }
            let p = e.path().join("run.json");
            let bytes = match fs::read(&p) {
                Ok(b) => b,
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
                Err(err) => {
                    warnings.push(format!("运行记录 {name} 读不出来（{err}），这次启动没有加载这次运行；它的记录、工作区和补丁都原样保留"));
                    continue;
                }
            };
            let parsed = serde_json::from_slice::<Run>(&bytes);
            match parsed {
                Ok(r) if r.id == name => {
                    runs.insert(name, r);
                    continue;
                }
                Err(_) if serde_json::from_slice::<Value>(&bytes).is_ok() => {
                    warnings.push(format!("运行记录 {name} 的格式这个版本读不懂（可能是更新的版本写的），这次启动没有加载这次运行；它的记录、工作区和补丁都原样保留"));
                    continue;
                }
                _ => {}
            }
            // Not JSON, or another run's: the last whole write, if one is there, else aside.
            let tmp = fs::read(e.path().join("run.json.tmp")).ok().and_then(|b| serde_json::from_slice::<Run>(&b).ok()).filter(|r| r.id == name);
            if let Some(r) = tmp {
                warnings.push(format!("运行记录 {name} 已损坏，这次启动用的是它旁边最后一次完整写入的 run.json.tmp"));
                runs.insert(name, r);
                continue;
            }
            let aside = e.path().join(format!("run.corrupt-{}.json", now_ms()));
            let _ = fs::rename(&p, &aside);
            warnings.push(format!("运行记录 {name} 无法读取，已移到 {}；这次运行的工作区和补丁原样保留", aside.display()));
        }
        (RunStore { dir: dir.to_path_buf(), runs }, warnings)
    }

    pub fn get(&self, id: &str) -> Option<&Run> {
        self.runs.get(id)
    }

    /// Newest first.
    pub fn list(&self) -> Vec<Run> {
        let mut v: Vec<Run> = self.runs.values().cloned().collect();
        v.sort_by(|a, b| b.created_ms.cmp(&a.created_ms).then_with(|| b.id.cmp(&a.id)));
        v
    }

    /// Stores the run and writes its record (tmp, on disk, then rename: a power cut leaves the
    /// old record or the new one, never a renamed file whose bytes never reached the disk). The
    /// run is kept in memory even when the write fails: what happened, happened; the caller
    /// audits the error.
    pub fn put(&mut self, run: Run) -> Result<(), String> {
        let d = self.dir.join(&run.id);
        let write = || -> std::io::Result<()> {
            use std::io::Write;
            fs::create_dir_all(&d)?;
            let tmp = d.join("run.json.tmp");
            let mut f = fs::File::create(&tmp)?;
            f.write_all(&serde_json::to_vec_pretty(&run).map_err(std::io::Error::other)?)?;
            f.sync_all()?;
            drop(f);
            fs::rename(&tmp, d.join("run.json"))
        };
        let r = write().map_err(|e| format!("保存运行记录失败：{e}"));
        self.runs.insert(run.id.clone(), run);
        r
    }

    /// Keeps every run that is not closed (or still has a tree to remove) and the newest
    /// `CLOSED_RUNS_KEPT` closed ones; deletes the folders of the others. Returns their ids.
    pub fn prune(&mut self) -> Vec<String> {
        // A run whose apply could not be undone keeps `apply/` (journal and the files' old
        // content, the only copy): its folder stays until the user dealt with it.
        let dir = self.dir.clone();
        let mut closed: Vec<(u64, String)> = self
            .runs
            .values()
            .filter(|r| r.state == RunState::Closed && !r.cleanup_pending && !dir.join(&r.id).join("apply").join("journal.json").exists())
            .map(|r| (r.updated_ms, r.id.clone()))
            .collect();
        if closed.len() <= CLOSED_RUNS_KEPT {
            return Vec::new();
        }
        closed.sort_by(|a, b| b.cmp(a));
        let old: Vec<String> = closed.into_iter().skip(CLOSED_RUNS_KEPT).map(|(_, id)| id).collect();
        for id in &old {
            self.runs.remove(id);
            let _ = fs::remove_dir_all(self.dir.join(id));
        }
        old
    }

    fn open_count(&self) -> usize {
        self.runs.values().filter(|r| r.state.is_open()).count()
    }

    /// The run folders whose record is not loaded: it could not be read, it did not parse and
    /// was set aside, it is in a format this build does not know, or it is missing. Nobody
    /// knows what state such a run is in, so nothing of it may be collected as left over
    /// (`recover_runs`).
    pub(crate) fn unloaded(&self) -> Vec<String> {
        let names = fs::read_dir(&self.dir).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().into_owned());
        names.filter(|n| valid_run_id(n) && !self.runs.contains_key(n)).collect()
    }

    /// A run of the project on this item that is not closed: the item has its run.
    fn item_busy(&self, project: &str, item: Option<&str>) -> bool {
        let Some(item) = item.filter(|s| !s.is_empty()) else { return false };
        self.runs.values().any(|r| r.project == project && r.item.as_deref() == Some(item) && r.state != RunState::Closed)
    }
}

/// A lock whose holder panicked still protects the same thing: take it anyway.
fn hold(m: &Mutex<()>) -> MutexGuard<'_, ()> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// `hold`, for at most `limit`: None when the lock stayed taken (a read-only view says the
/// repository is busy instead of waiting behind a scan).
fn hold_for(m: &Mutex<()>, limit: Duration) -> Option<MutexGuard<'_, ()>> {
    let deadline = Instant::now() + limit;
    loop {
        match m.try_lock() {
            Ok(g) => return Some(g),
            Err(std::sync::TryLockError::Poisoned(e)) => return Some(e.into_inner()),
            Err(std::sync::TryLockError::WouldBlock) if Instant::now() >= deadline => return None,
            Err(std::sync::TryLockError::WouldBlock) => std::thread::sleep(READ_LOCK_POLL),
        }
    }
}

fn clip(s: &str, n: usize) -> String {
    if s.chars().count() <= n { s.to_string() } else { format!("{}…", s.chars().take(n).collect::<String>()) }
}

fn tail(s: &str, n: usize) -> String {
    let count = s.chars().count();
    if count <= n { s.to_string() } else { s.chars().skip(count - n).collect() }
}

/// A failed setup check, for the user: why, and the end of its output (repository-written text,
/// shown as text).
fn failure_text(what: &str, o: &CheckOut) -> String {
    // The program guard's refusal is the core's own reason, not output of the repository's code.
    if o.run.exit_code.is_none() && o.run.ms == 0 && o.tail.starts_with(crate::checks::NOT_RUN) {
        return format!("{what} {} 没有运行：内核不运行只在检查所在文件夹里才找得到、或者不在 PATH 上的程序。项目里的脚本要在命令里写出路径，例如 .\\gradlew", o.run.id);
    }
    let why = if o.run.timed_out {
        "超时".to_string()
    } else {
        match o.run.exit_code {
            Some(c) => format!("退出码 {c}"),
            None if o.run.ms == 0 => "没有运行（项目里没有这个检查了，或者已取消）".into(),
            None => "没有正常结束".into(),
        }
    };
    let out = tail(o.tail.trim(), 1500);
    if out.is_empty() { format!("{what} {} 失败：{why}", o.run.id) } else { format!("{what} {} 失败：{why}\n{out}", o.run.id) }
}

/// Whether path rule `rule` can match a path inside `folder` (relative, no trailing `/`): the
/// policy's matcher (`policy::glob_match`: `**/` any whole folders, `**` anything, `*` and `?`
/// within one name, names compared as the file system compares them) asked of every path that
/// starts with the folder. A folder git ignores whole is listed by its name only (`rule_matches`).
fn reaches_under(rule: &str, folder: &str) -> bool {
    // `s` is what is left of the folder and its `/`: used up, a pattern part is left to match
    // the rest of some path inside it (none left: the path would be the folder itself).
    fn go(p: &[char], s: &[char]) -> bool {
        if s.is_empty() {
            return !p.is_empty();
        }
        match p.first() {
            None => false,
            Some('*') if p.get(1) == Some(&'*') && p.get(2) == Some(&'/') => (0..=s.len()).filter(|&i| i == 0 || s[i - 1] == '/').any(|i| go(&p[3..], &s[i..])),
            // Anything, the rest of the folder included, and then whatever the pattern still asks.
            Some('*') if p.get(1) == Some(&'*') => true,
            Some('*') => (0..=s.len()).take_while(|&i| i == 0 || s[i - 1] != '/').any(|i| go(&p[1..], &s[i..])),
            Some('?') => s[0] != '/' && go(&p[1..], &s[1..]),
            Some(c) => s[0] == *c && go(&p[1..], &s[1..]),
        }
    }
    let chars = |x: &str| -> Vec<char> { policy::fold(&x.replace('\\', "/")).chars().collect() };
    go(&chars(rule), &chars(&format!("{folder}/")))
}

/// For each rule (None: refused, not counted), how many entries of `ignored` hold a file it
/// matches, and whether a limit stopped a walk before that was known (`RuleMatch::scan_capped`).
/// `ignored` is git's list of what it ignores in the project folder `root`, relative to it: files,
/// and folders it ignores whole, ending in `/`. A file counts when the rule matches it. A folder
/// counts once when a real file in it does: it is walked, each rule only until its first file
/// there, into a folder only while a rule not yet matched can reach a path inside it
/// (`reaches_under`), never through a link (a junction or symlink is neither walked nor counted).
/// `max_entries` and `max_time` bound the whole request: when one is reached, a rule not yet
/// matched in a folder is capped there if it could reach what was left unread.
fn count_ignored(root: &Path, ignored: &[&str], rules: &[Option<&str>], max_entries: usize, max_time: Duration) -> Vec<(u32, bool)> {
    let started = Instant::now();
    let mut read = 0usize;
    let mut out = vec![(0u32, false); rules.len()];
    for entry in ignored {
        let Some(folder) = entry.strip_suffix('/') else {
            for (i, rule) in rules.iter().enumerate() {
                if rule.is_some_and(|r| policy::glob_match(r, entry)) {
                    out[i].0 += 1;
                }
            }
            continue;
        };
        let reaches = |i: usize, path: &str| rules[i].is_some_and(|r| reaches_under(r, path));
        let mut open: Vec<usize> = (0..rules.len()).filter(|&i| reaches(i, folder)).collect();
        // Folders still to read; when a limit stops the walk, the one it stopped in goes back.
        let mut todo = vec![folder.to_string()];
        let mut capped = false;
        'walk: while let Some(dir) = todo.pop() {
            if open.is_empty() {
                break;
            }
            let Ok(list) = fs::read_dir(root.join(&dir)) else { continue };
            for e in list.flatten() {
                if read >= max_entries || started.elapsed() >= max_time {
                    todo.push(dir);
                    capped = true;
                    break 'walk;
                }
                read += 1;
                let path = format!("{dir}/{}", e.file_name().to_string_lossy());
                let Ok(kind) = e.file_type() else { continue };
                if kind.is_dir() {
                    if open.iter().any(|&i| reaches(i, &path)) {
                        todo.push(path);
                    }
                } else if kind.is_file() {
                    open.retain(|&i| {
                        let hit = rules[i].is_some_and(|r| policy::glob_match(r, &path));
                        if hit {
                            out[i].0 += 1;
                        }
                        !hit
                    });
                    if open.is_empty() {
                        break 'walk;
                    }
                }
            }
        }
        if capped {
            for i in open {
                if todo.iter().any(|d| reaches(i, d)) {
                    out[i].1 = true;
                }
            }
        }
    }
    out
}

/// The worktree-relative path (`/`-separated, lower-case) a file tool's target names, when it
/// is inside `wt`: what `respond_permission` records as an approved write.
pub(crate) fn rel_path(wt: &Path, raw: &str) -> Option<String> {
    let p = policy::resolve(wt, raw)?;
    let (k, w) = (policy::key(&p), policy::key(wt));
    if k == w || !policy::inside(wt, &p) {
        return None;
    }
    Some(k[w.len()..].trim_start_matches('\\').replace('\\', "/"))
}

/// Whether `path` (a repository path in the tree `wt`, as git writes it, in its real case) is
/// one of the writes the user approved. `approved` holds what `rel_path` returned when the
/// write was approved; the path goes through `rel_path` too, so both sides are folded by one
/// rule, whatever that rule is ("docs/Übersicht.md" is then "docs/übersicht.md", where an
/// ASCII-only comparison would not have matched).
pub(crate) fn is_approved(approved: &[String], wt: &Path, path: &str) -> bool {
    !approved.is_empty() && rel_path(wt, path).is_some_and(|k| approved.contains(&k))
}

/// The acknowledgement (an entry of Apply's `ack`) with which the user confirms applying a patch
/// onto `head`, a commit that is not the run's base (`PatchView::project_head` says which one
/// the project folder is at). A path can never take this form: it has a ':' in it.
pub fn head_ack(head: &str) -> String {
    format!("{}{head}", pipeline::HEAD_ACK)
}

/// The files a submission names, as `parse_submission` will read them: its findings', and a blocked hand-in's test file
/// (step 6 §4.6).
fn finding_files(params: &Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let named = params["findings"].as_array().map(|a| a.as_slice()).unwrap_or(&[]).iter().take(40).map(|f| &f["file"]).chain([&params["blocked"]["path"]]);
    for p in named.filter_map(|v| v.as_str().and_then(pipeline::repo_path)) {
        if !out.contains(&p) {
            out.push(p);
        }
    }
    out
}

/// Line counts of `files` in the stage's tree as it is at submission (sealed from then on, so
/// it is the tree that gets snapshotted): regular files only, named with their exact case, with
/// no link anywhere on the way.
fn line_counts(root: &Path, files: &[String]) -> HashMap<String, u32> {
    let mut out = HashMap::new();
    'files: for f in files {
        let mut p = root.to_path_buf();
        for part in f.split('/') {
            p.push(part);
            match fs::symlink_metadata(&p) {
                Ok(m) if !m.file_type().is_symlink() => {}
                _ => continue 'files,
            }
        }
        let Ok(meta) = fs::symlink_metadata(&p) else { continue };
        if !meta.is_file() || meta.len() > 8 * 1024 * 1024 {
            continue;
        }
        // Windows finds `SRC/A.JS` as `src/a.js`; git, and the patch, would not.
        if !fs::canonicalize(&p).is_ok_and(|c| crate::manifest::strip_verbatim(&c) == p) {
            continue;
        }
        let Ok(bytes) = fs::read(&p) else { continue };
        let lines = bytes.iter().filter(|&&b| b == b'\n').count() + usize::from(bytes.last().is_some_and(|&b| b != b'\n'));
        out.insert(f.clone(), lines.min(u32::MAX as usize) as u32);
    }
    out
}

fn duty(d: (Decision, &'static str)) -> Duty {
    match d {
        (Decision::Allow, _) => Duty::Yes,
        (Decision::Ask(_), _) => Duty::Ask,
        (Decision::Deny(..), "unattended" | "tainted") => Duty::AutoDeny,
        (Decision::Deny(..), _) => Duty::No,
    }
}

/// The task the event is about, for the stale-event audit entry.
fn event_task(ev: &Event) -> Option<String> {
    match ev {
        Event::StageStartFailed { task, .. }
        | Event::StageInvariant { task, .. }
        | Event::Submitted { task, .. }
        | Event::TurnEnded { task, .. }
        | Event::StageTimeout { task }
        | Event::TaskExited { task, .. } => Some(task.clone()),
        _ => None,
    }
}

/// What a `run_state` entry is written for: the state, its reason, the attempt, the verify kind.
fn state_key(s: &RunState) -> (String, String, u32, bool) {
    match s {
        RunState::NeedsYou { why, .. } => ("needs_you".into(), why.name().into(), 0, false),
        RunState::Stage { attempt, .. } => ("stage".into(), String::new(), *attempt, false),
        RunState::Verifying { clean_room } => ("verifying".into(), String::new(), 0, *clean_room),
        s => (s.name().into(), String::new(), 0, false),
    }
}

impl Core {
    // ----- small helpers ---------------------------------------------------------------------

    pub(crate) fn run_snapshot(&self, id: &str) -> Option<Run> {
        self.runs.lock().unwrap().get(id).cloned()
    }

    fn with_run<T>(&self, id: &str, f: impl FnOnce(&Run) -> T) -> Option<T> {
        self.runs.lock().unwrap().get(id).map(f)
    }

    fn run_epoch(&self, id: &str) -> Option<u32> {
        self.with_run(id, |r| r.epoch)
    }

    fn run_dir(&self, id: &str) -> PathBuf {
        self.cfg.data_dir.join("runs").join(id)
    }

    /// Serializes every core git call on one project's repository.
    pub(crate) fn repo_lock(&self, project: &str) -> Arc<Mutex<()>> {
        self.repo_locks.lock().unwrap().entry(project.to_string()).or_default().clone()
    }

    fn run_lock(&self, id: &str) -> Arc<Mutex<()>> {
        self.run_locks.lock().unwrap().entry(id.to_string()).or_default().clone()
    }

    fn activity(&self, run: &str, text: Option<String>) {
        (self.ui)(UiEvent::RunActivity { run: run.to_string(), text });
    }

    fn project_of(&self, run: &Run) -> Option<Project> {
        self.store.lock().unwrap().project(&run.project).cloned()
    }

    pub(crate) fn providers_routed(&self) -> Vec<(Provider, bool)> {
        self.providers.lock().unwrap().iter().map(|p| (p.clone(), self.gateway.has_route(&p.id))).collect()
    }

    /// A run that is not closed uses this project (delete_project refuses).
    pub(crate) fn project_has_runs(&self, project: &str) -> bool {
        self.runs.lock().unwrap().runs.values().any(|r| r.project == project && r.state != RunState::Closed)
    }

    /// A run that is not closed has a stage on this provider (delete_provider refuses).
    pub(crate) fn provider_has_runs(&self, provider: &str) -> bool {
        self.runs.lock().unwrap().runs.values().any(|r| r.state != RunState::Closed && r.spec.stages.iter().any(|s| s.provider == provider))
    }

    // ----- the driver (§4.1) -----------------------------------------------------------------

    /// Feeds one event to the run: step, persist, audit, emit, then its effects on a new thread.
    /// Err is the reason it was not applied (a sentence for the user when it was their action).
    pub(crate) fn run_event(self: &Arc<Self>, id: &str, ev: Event) -> Result<Run, String> {
        let name = ev.name();
        let task = event_task(&ev);
        let user = matches!(ev, Event::User(_));
        // Sent for a user's action (run_action audits a refusal of either).
        let asked = user || matches!(ev, Event::ConfigAccepted { .. });
        let restarted = matches!(ev, Event::Restarted { .. });
        let (next, fx) = {
            let mut runs = self.runs.lock().unwrap();
            let Some(old) = runs.get(id).cloned() else { return Err("找不到这次运行".into()) };
            // Best-of-2: taking a lane needs its group to have no taken lane, checked with the
            // transition itself (run_action audits the refusal).
            if matches!(ev, Event::User(RunAction::Apply { .. } | RunAction::Keep)) {
                if let Some(why) = sibling_taken(runs.runs.values(), &old) {
                    return Err(why.into());
                }
            }
            match pipeline::step(&old, ev, now_ms()) {
                Err(rej) => {
                    // A stale turn's cost still counts.
                    if let Some(r) = rej.run {
                        if let Err(e) = runs.put((*r).clone()) {
                            self.log(json!({ "type": "run_save_failed", "run": id, "error": e }));
                        }
                        (self.ui)(UiEvent::Run { run: r });
                    }
                    // A refused user action is audited by run_action, with the action.
                    if !user {
                        self.log(json!({ "type": "run_stale_event", "run": id, "event": name, "task": task, "epoch": old.epoch, "reason": rej.reason }));
                    }
                    return Err(rej.reason);
                }
                Ok((next, fx)) => {
                    // Runs working at once are capped whatever puts one to work (Resume,
                    // ApprovePlan, Rework, Finish, an accepted config): checked here, with the
                    // transition, under the same lock as the count.
                    if !old.state.is_open() && next.state.is_open() && runs.open_count() >= MAX_OPEN_RUNS {
                        let why = format!("最多同时运行 {MAX_OPEN_RUNS} 个流水线：请等一个结束再继续这一个");
                        if !asked {
                            self.log(json!({ "type": "run_stale_event", "run": id, "event": name, "task": task, "epoch": old.epoch, "reason": "too many runs working" }));
                        }
                        return Err(why);
                    }
                    if let Err(e) = runs.put(next.clone()) {
                        self.log(json!({ "type": "run_save_failed", "run": id, "error": e }));
                    }
                    self.audit_transition(&old, &next, restarted);
                    (self.ui)(UiEvent::Run { run: Box::new(next.clone()) });
                    if next.state == RunState::Closed && old.state != RunState::Closed {
                        for gone in runs.prune() {
                            (self.ui)(UiEvent::RunRemoved { id: gone });
                        }
                    }
                    (next, fx)
                }
            }
        };
        if !fx.is_empty() {
            self.spawn_effects(next.clone(), fx);
        }
        Ok(next)
    }

    fn audit_transition(&self, old: &Run, next: &Run, restarted: bool) {
        let id = &next.id;
        if restarted {
            self.log(json!({ "type": "run_interrupted", "run": id, "state": old.state.name() }));
        }
        for l in next.loops.iter().skip(old.loops.len()) {
            self.log(json!({ "type": "run_loop", "run": id, "from_round": l.from_round, "to_round": l.to_round, "cause": l.cause.name() }));
        }
        for v in next.verifies.iter().skip(old.verifies.len()) {
            self.log(json!({
                "type": "run_verify", "run": id, "n": v.n, "commit": v.commit, "clean_room": v.clean_room, "ok": v.ok, "setup_ok": v.setup_ok,
                "checks": v.checks.iter().map(|c| json!({ "id": c.run.id, "ok": c.run.ok, "baseline_ok": c.baseline_ok, "moved": c.moved })).collect::<Vec<_>>(),
                "failed": v.failed, "regressed": v.regressed,
            }));
        }
        if state_key(&old.state) != state_key(&next.state) {
            let mut e = json!({ "type": "run_state", "run": id, "from": old.state.name(), "to": next.state.name() });
            match &next.state {
                RunState::NeedsYou { why, .. } => e["why"] = json!(why.name()),
                RunState::Stage { attempt, .. } => e["attempt"] = json!(attempt),
                RunState::Verifying { clean_room } => e["clean_room"] = json!(clean_room),
                _ => {}
            }
            self.log(e);
        }
    }

    /// Runs `fx` in order on a new thread, after any earlier batch of the same run. A failing
    /// effect reports itself as an event and the rest of the batch is skipped.
    fn spawn_effects(self: &Arc<Self>, run: Run, fx: Vec<Effect>) {
        let core = self.clone();
        std::thread::spawn(move || {
            let lock = core.run_lock(&run.id);
            let _g = hold(&lock);
            for e in fx {
                if !core.effect(&run, e) {
                    break;
                }
            }
            core.activity(&run.id, None);
        });
    }

    /// One effect; false when it failed (and said so with an event) or found itself stale.
    fn effect(self: &Arc<Self>, run: &Run, e: Effect) -> bool {
        match e {
            Effect::Prepare => self.prepare(run),
            e @ Effect::StartStage { .. } => self.start_stage(run, e),
            Effect::Watchdog { task, minutes } => {
                self.watchdog(&run.id, task, minutes);
                true
            }
            Effect::Nudge { task } => {
                self.nudge(run, &task);
                true
            }
            Effect::StopTask { task } => {
                self.stop_stage(run, &task);
                true
            }
            Effect::Verify { commit, clean_room } => self.verify(run, &commit, clean_room),
            Effect::Apply => self.apply_patch(run, false),
            Effect::RecoverApply => self.apply_patch(run, true),
            Effect::KeepBranch => self.keep_branch(run),
            Effect::Cleanup => self.cleanup(&run.id),
            Effect::WriteHandoff => {
                self.run_handoff(&run.id);
                true
            }
            Effect::MarkItemDone => {
                self.mark_item_done(&run.id);
                true
            }
            Effect::CloseSiblings => {
                self.close_siblings(run);
                true
            }
        }
    }

    // ----- effects (§7.3–§7.6) ---------------------------------------------------------------

    /// One project check, run offline by the core (token allowed only `allow`).
    fn one_check(&self, root: &Path, id: &str, project: &Project, allow: Vec<String>, who: ChecksFor, cancelled: &dyn Fn() -> bool) -> CheckOut {
        self.run_checks_offline(root, &[id.to_string()], project, allow, who, &|_| {}, cancelled).pop().unwrap_or_else(|| CheckOut {
            run: CheckRun { id: id.to_string(), ok: false, exit_code: None, ms: 0, timed_out: false },
            tail: String::new(),
            moved: false,
            baseline_ok: None,
            counts: None,
        })
    }

    /// After a check: whether it moved the tree off `commit` (tracked files, links, nested
    /// repositories), putting the tree back when it did.
    fn settle(&self, env: &GitEnv, lock: &Mutex<()>, wt: &WorktreeInfo, commit: &str, index: &Path) -> Result<bool, String> {
        let _g = hold(lock);
        if worktree::moved(env, wt, commit, index)?.is_empty() {
            return Ok(false);
        }
        worktree::reset(env, wt, commit, index)?;
        Ok(true)
    }

    /// Prepare (§7.3): the run's tree at HEAD (or the recorded one), setup with the run's hosts,
    /// the folders setup filled, the baseline offline, the tree back at its head.
    fn prepare(self: &Arc<Self>, run: &Run) -> bool {
        let (id, epoch) = (run.id.clone(), run.epoch);
        let stale = || self.run_epoch(&id) != Some(epoch);
        let fail = |e: String| -> bool {
            let _ = self.run_event(&id, Event::Prepared { epoch, result: Err(e) });
            false
        };
        let Some(env) = self.git.as_ref() else { return fail("没有找到 git：流水线需要 Git for Windows".into()) };
        let Some(project) = self.project_of(run) else { return fail("找不到这个项目".into()) };
        // Before anything of the run runs (setup included): the tool configuration its checks
        // will read from outside its tree, kept with the run itself (A4-2). Kept from the first
        // Prepare: a later one is the same run.
        if run.env_start.is_none() {
            let start = outside::present(outside::fingerprint(&self.worktrees_dir.join(&id)));
            if let Err(e) = self.run_event(&id, Event::CheckEnvRecorded { start }) {
                return fail(format!("无法记录工作区外面的工具配置：{e}"));
            }
        }
        let index = self.run_dir(&id).join("scan.index");
        let lock = self.repo_lock(&project.id);
        self.activity(&id, Some("正在创建工作区".into()));
        let made = {
            let _g = hold(&lock);
            if stale() {
                return false;
            }
            let recorded = self.with_run(&id, |r| r.wt.clone()).flatten().filter(|w| worktree::verify_tree(w).is_ok());
            match recorded {
                // Resumed: the tree is there; it starts again from its head.
                Some(w) => worktree::reset(env, &w, &w.head, &index).map(|_| (w, false)),
                None => worktree::inspect(env, &project.root, &self.worktrees_dir, project.setup.is_some()).and_then(|f| {
                    // A tree a crash left before its record was written.
                    worktree::remove_unrecorded(env, &self.worktrees_dir, &id, Some(&f.common))?;
                    worktree::create(env, &f.common, &project.root, &self.worktrees_dir, &id, &f.head, true).map(|w| (w, true))
                }),
            }
        };
        let mut wt = match made {
            Ok((wt, true)) => {
                self.log(json!({
                    "type": "worktree_created", "run": id, "path": wt.path, "git_dir": wt.git_dir, "base": wt.base, "base_tree": wt.base_tree,
                    "config_fp": wt.config_fp, "clean_room": false,
                }));
                if self.run_event(&id, Event::WorktreeCreated { wt: wt.clone() }).is_err() {
                    return false;
                }
                wt
            }
            Ok((wt, false)) => wt,
            Err(e) => return fail(e),
        };
        if stale() {
            return false;
        }
        let mut setup_ran = false;
        if let Some(setup) = run.spec.setup.clone() {
            self.activity(&id, Some(format!("运行准备命令 {setup}")));
            let out = self.one_check(&wt.path, &setup, &project, run.spec.allow_hosts.clone(), ChecksFor::Run { run: &id, purpose: "setup", attempt: None }, &stale);
            if stale() {
                return false;
            }
            if !out.run.ok {
                return fail(failure_text("准备命令", &out));
            }
            setup_ran = true;
        }
        // The folders setup filled are recorded before anything puts the tree back: a folder
        // that hides itself with its own ignore file (a virtual environment) is kept by every
        // later reset and scan only because it is in this list (`worktree::ignored_dirs`).
        let ignored = {
            let _g = hold(&lock);
            worktree::ignored_dirs(env, &wt, &index)
        };
        let ignored = match ignored {
            Ok(d) => d,
            Err(e) => return fail(e),
        };
        wt.ignored_dirs = ignored.clone();
        self.log(json!({ "type": "run_ignored_dirs", "run": id, "dirs": ignored }));
        if setup_ran {
            // Setup may rewrite tracked files (a lockfile): the baseline starts from the base.
            if let Err(e) = self.settle(env, &lock, &wt, &wt.head, &index) {
                return fail(e);
            }
        }
        let mut baseline = Vec::new();
        for c in &run.spec.checks {
            self.activity(&id, Some(format!("基线检查 {}", c.id)));
            let mut out = self.one_check(&wt.path, &c.id, &project, vec![], ChecksFor::Run { run: &id, purpose: "baseline", attempt: None }, &stale);
            if stale() {
                return false;
            }
            match self.settle(env, &lock, &wt, &wt.head, &index) {
                Ok(moved) => out.moved = moved,
                Err(e) => return fail(e),
            }
            baseline.push(out);
        }
        // A baseline that says nothing (it timed out, or did not run) gets one more try, on its
        // own; whatever is still unknown after it, `step` puts before the user before any paid
        // stage (PL-11). A check that moved tracked files would only move them again.
        for out in baseline.iter_mut().filter(|o| !o.moved && !o.run.ok && (o.run.timed_out || o.run.exit_code.is_none())) {
            let check = out.run.id.clone();
            self.activity(&id, Some(format!("基线检查 {check}（再试一次）")));
            let mut again = self.one_check(&wt.path, &check, &project, vec![], ChecksFor::Run { run: &id, purpose: "baseline", attempt: None }, &stale);
            if stale() {
                return false;
            }
            match self.settle(env, &lock, &wt, &wt.head, &index) {
                Ok(moved) => again.moved = moved,
                Err(e) => return fail(e),
            }
            *out = again;
        }
        let reset = {
            let _g = hold(&lock);
            worktree::reset(env, &wt, &wt.head, &index)
        };
        if let Err(e) = reset {
            return fail(e);
        }
        if stale() {
            return false;
        }
        self.run_event(&id, Event::Prepared { epoch, result: Ok(pipeline::Prepared { ignored_dirs: ignored, baseline }) }).is_ok()
    }

    /// StartStage: a normal task through `create_task_inner` with the stage's context; the core
    /// refuses it there if it would be wider than its role (§6 S1).
    fn start_stage(self: &Arc<Self>, run: &Run, e: Effect) -> bool {
        let Effect::StartStage { idx, attempt, task, kind, round, cap_usd, unattended, tainted_in, private_in, deny, keep_tree, block, inputs, inputs_count, message, .. } =
            e
        else {
            return true;
        };
        let id = run.id.clone();
        let failed = |error: String| -> bool {
            let _ = self.run_event(&id, Event::StageStartFailed { task: task.clone(), error });
            false
        };
        // A Stop or Discard may have come first: the task then never starts, and the run hears
        // that it did not (so it does not wait for an exit that will never come).
        let Some(cur) = self.run_snapshot(&id) else { return false };
        if !matches!(&cur.state, RunState::Stage { task: t, end: None, .. } if *t == task) {
            if cur.live_attempt().is_some_and(|a| a.task_id == task) {
                return failed("这一步在开始前就被停止了".into());
            }
            return false;
        }
        let Some(stage) = cur.spec.stages.get(idx).cloned() else { return failed("运行里没有这一步".into()) };
        let Some(wt) = cur.wt.clone() else { return failed("工作区不见了".into()) };
        // Whom the code goes to was decided when the run started; a provider that changed kind
        // since (third-party or not) is not silently used.
        match self.provider(&stage.provider) {
            Err(_) => return failed(format!("找不到模型服务「{}」", stage.provider)),
            Ok(p) if pipeline::third_party(&p) != stage.third_party => {
                return failed(format!("模型服务「{}」改过了（第三方或本地），这一步不能按开始时的设置运行", p.name));
            }
            Ok(_) => {}
        }
        // An id already in use (a stray folder, a clock set back) breaches nothing: Resume starts
        // a new attempt under a new id. create_task_inner still refuses a taken id as a last line.
        if self.tasks.lock().unwrap().contains_key(&task) || self.cfg.data_dir.join("tasks").join(&task).exists() {
            return failed(format!("这一步的任务标识 {task} 已被占用，可以重试"));
        }
        // The exact text the stage is handed, beside the run record, so the user can read it
        // later; the run already holds its sha256. Losing it costs only that view.
        if let Err(error) = self.keep_inputs(&id, attempt, &inputs) {
            self.log(json!({ "type": "stage_inputs_unsaved", "run": id, "attempt": attempt, "error": error }));
        }
        // The stage starts from the run's head. After a scan the tree is exactly that; after a
        // verify that was stopped or cut short by a restart, what a killed check wrote is still
        // there, and so is the unscanned work of a stage a restart cut short: this stage's scan
        // would count either as its own work. The tree is put back unless `step` decided this
        // attempt takes up that same cut-short stage (`keep_tree`), whose work is in the tree only.
        if !keep_tree {
            let Some(env) = self.git.as_ref() else { return failed("没有找到 git".into()) };
            let index = self.run_dir(&id).join("scan.index");
            let lock = self.repo_lock(&cur.project);
            let reset = {
                let _g = hold(&lock);
                worktree::reset(env, &wt, &wt.head, &index)
            };
            match reset {
                Err(e) => return failed(format!("开始这一步之前没能把工作区恢复到检查点：{e}")),
                Ok(removed) if !removed.is_empty() => {
                    self.log(json!({ "type": "worktree_reset", "run": id, "attempt": attempt, "why": "stage_start", "removed": removed }));
                }
                Ok(_) => {}
            }
        }
        let ctx = StageCtx {
            run: id.clone(),
            attempt,
            kind,
            round,
            max_rounds: cur.spec.max_rounds,
            task_id: task.clone(),
            worktree: wt.path.clone(),
            deny,
            unattended,
            tainted_in,
            private_in,
            block,
            inputs,
            inputs_count,
            // The stage's or its lane's runtime, as the run started (§8.3); None inherits from the role, then the project.
            runtime: stage.runtime.clone(),
            runtime_source: if stage.runtime_from_lane { crate::runtimes::Source::Lane } else { crate::runtimes::Source::Stage },
            // Step 6 (§4.9): frozen at the stage's first start.
            evidence: stage.evidence.clone(),
        };
        let req = stage_request(&cur, &stage, message, cap_usd);
        match self.create_task_inner(req, Some(&ctx)) {
            Ok(info) => {
                // What the attempt runs on (§10.3 `Attempt.runtime`, `runtime_version`).
                let _ = self.run_event(&id, Event::StageRuntime {
                    task: task.clone(), runtime: info.runtime.clone(), version: info.runtime_version.clone(), effort: info.controls.effort, evidence: info.evidence_level.clone(),
                });
                if let (None, Some(s)) = (&stage.evidence, &info.evidence_level) {
                    // The stage's level, frozen now (§4.9, §3.5).
                    self.log(json!({ "type": "strictness", "run": id, "stage": kind, "attempt": attempt, "level": s.level, "key": s.key, "why": s.why }));
                }
                let a = cur.attempt(attempt);
                self.log(json!({
                    "type": "stage_started", "run": id, "attempt": attempt, "stage": idx, "kind": kind, "round": round, "task_id": task,
                    "role": stage.role, "provider": info.provider, "model": info.model, "runtime": info.runtime, "auth": info.auth, "unattended": unattended, "tainted_in": tainted_in,
                    "inputs": a.map(|a| a.inputs.clone()).unwrap_or_default(), "inputs_sha256": a.map(|a| a.inputs_sha256.clone()),
                    "block_sha256": sha256_hex(ctx.block.as_bytes()), "manifest_sha256": sha256_hex(info.manifest_yaml.as_bytes()),
                }));
                true
            }
            Err(StartError::Refused(e)) => failed(e),
            // Already audited as invariant_violation by create_task_inner.
            Err(StartError::Invariant(detail)) => {
                let _ = self.run_event(&id, Event::StageInvariant { task, detail });
                false
            }
        }
    }

    fn inputs_path(&self, id: &str, attempt: u32) -> PathBuf {
        self.run_dir(id).join(format!("inputs-{attempt}.txt"))
    }

    /// Writes an attempt's stage_inputs text whole (tmp, then rename).
    pub(crate) fn keep_inputs(&self, id: &str, attempt: u32, text: &str) -> Result<(), String> {
        let path = self.inputs_path(id, attempt);
        let tmp = path.with_extension("txt.tmp");
        let write = || -> std::io::Result<()> {
            fs::create_dir_all(self.run_dir(id))?;
            fs::write(&tmp, text.as_bytes())?;
            fs::rename(&tmp, &path)
        };
        write().map_err(|e| e.to_string())
    }

    /// StageTimeout after `minutes`, unless the stage ends first.
    fn watchdog(self: &Arc<Self>, id: &str, task: String, minutes: u32) {
        let (core, id) = (self.clone(), id.to_string());
        std::thread::spawn(move || {
            let deadline = Instant::now() + Duration::from_secs(u64::from(minutes) * 60);
            loop {
                std::thread::sleep(Duration::from_millis(500));
                let live = core.with_run(&id, |r| matches!(&r.state, RunState::Stage { task: t, end: None, .. } if *t == task)).unwrap_or(false);
                if !live {
                    return;
                }
                if Instant::now() >= deadline {
                    let _ = core.run_event(&id, Event::StageTimeout { task });
                    return;
                }
            }
        });
    }

    fn nudge(&self, run: &Run, task: &str) {
        let Ok(t) = self.task(task) else { return };
        let Some(c) = &t.stage else { return };
        // The core's own message: the submit tool named as the task's runtime names it (D17).
        let text = self.model_text(&t, &pipeline::nudge_text(c.kind));
        if self.send(&t, crate::host::user_message(&crate::message_id(), &text)).is_ok() {
            self.log(json!({ "type": "stage_nudged", "run": run.id, "attempt": c.attempt, "task_id": task }));
            (self.ui)(UiEvent::Agent { task_id: task.to_string(), event: json!({ "kind": "user", "text": text, "by": "secure-ade" }) });
        }
    }

    /// StopTask. A stage that finished (it submitted, or nothing more will come) ends as
    /// "ended", not "stopped".
    fn stop_stage(&self, run: &Run, task: &str) {
        let Ok(t) = self.task(task) else { return };
        if matches!(run.state, RunState::Stage { end: Some(EndReason::Submitted | EndReason::NoSubmission | EndReason::Limit), .. }) {
            *t.end_reason.lock().unwrap() = Some("stage_done");
        }
        let _ = self.stop_task(task);
    }

    /// Verify (§7.5): the run's checks offline on `commit`, in the run's tree or in a fresh
    /// clean room; a check that moves the tree counts as moved and the tree is put back. After
    /// the clean room, the patch base..commit is built and stored.
    fn verify(self: &Arc<Self>, run: &Run, commit: &str, clean_room: bool) -> bool {
        let (id, epoch) = (run.id.clone(), run.epoch);
        let stale = || self.run_epoch(&id) != Some(epoch);
        let fail = |e: String| -> bool {
            let _ = self.run_event(&id, Event::VerifyFailed { epoch, error: e });
            false
        };
        let Some(env) = self.git.as_ref() else { return fail("没有找到 git".into()) };
        let Some(project) = self.project_of(run) else { return fail("找不到这个项目".into()) };
        let Some(wt) = self.with_run(&id, |r| r.wt.clone()).flatten() else { return fail("工作区不见了".into()) };
        let lock = self.repo_lock(&project.id);
        let attempt = run.attempts.iter().rev().find(|a| a.ended_ms.is_some()).map(|a| a.n);
        let when = if clean_room { "clean_room" } else { "verify" };
        // What the checks will read from outside the tree, against the run's start (F1).
        self.check_env_drift(&id, when);
        let (mut checks, mut setup_ok) = (Vec::new(), None);
        if !clean_room {
            let index = self.run_dir(&id).join("scan.index");
            // The checks start from the checkpoint. A verify that was stopped, or cut by a
            // restart, can have left what a killed check wrote: the first check would run on
            // that, and be blamed for having moved the tree. After a scan this changes nothing.
            let reset = {
                let _g = hold(&lock);
                if stale() {
                    return false;
                }
                worktree::reset(env, &wt, commit, &index)
            };
            if let Err(e) = reset {
                return fail(e);
            }
            for c in &run.spec.checks {
                self.activity(&id, Some(format!("内核检查 {}", c.id)));
                let mut out = self.one_check(&wt.path, &c.id, &project, vec![], ChecksFor::Run { run: &id, purpose: "verify", attempt }, &stale);
                if stale() {
                    return false;
                }
                match self.settle(env, &lock, &wt, commit, &index) {
                    Ok(moved) => out.moved = moved,
                    Err(e) => return fail(e),
                }
                checks.push(out);
            }
            let reset = {
                let _g = hold(&lock);
                worktree::reset(env, &wt, commit, &index)
            };
            if let Err(e) = reset {
                return fail(e);
            }
        } else if !run.spec.checks.is_empty() {
            match self.clean_room(run, commit, &wt, &project, env, &lock, attempt, &stale) {
                Ok((c, s)) => (checks, setup_ok) = (c, s),
                Err(e) => return if stale() { false } else { fail(e) },
            }
        }
        if stale() {
            return false;
        }
        // And after them: a check can write there itself (a build script), and nothing after the
        // clean room would look again.
        self.check_env_drift(&id, when);
        let mut patch = None;
        if clean_room && commit != wt.base {
            // Step 6 (§4.3): the evidence rules read the final patch beside its line marks, with the lines the last change
            // declared intended.
            let intended = run
                .attempts
                .iter()
                .rev()
                .find_map(|a| match a.artifact.as_ref().map(|x| &x.body) {
                    Some(Body::Change { intended, .. }) => Some(intended.clone()),
                    _ => None,
                })
                .unwrap_or_default();
            let (demoted, off) = self.project_rule_lists(Some(&run.project));
            let rules = self.run_rules_of(&run.id).in_project(&demoted, &off);
            let scan = worktree::PatchScan { rules: &rules, scaffold: run.spec.stages.iter().any(|s| s.scaffold), intended: &intended, line_rules: !self.off("detectors") };
            let built = {
                let _g = hold(&lock);
                worktree::build_project_patch(env, &wt.common_dir, &wt.base, commit, &self.run_dir(&id).join("patch.diff"), &project.checks, project.setup.as_deref(), Some(&scan))
            };
            match built {
                Ok(p) => {
                    self.log(json!({
                        "type": "run_patch", "run": id, "sha256": p.sha256, "base": p.base, "head": p.head, "bytes": p.bytes,
                        "files": p.files.len(), "additions": p.additions, "deletions": p.deletions,
                        "flags": p.flags.iter().map(|f| json!({ "path": f.path, "kind": serde_json::to_value(&f.kind).ok().and_then(|k| k["kind"].as_str().map(str::to_string)) })).collect::<Vec<_>>(),
                    }));
                    patch = Some(p);
                }
                Err(e) => return fail(e),
            }
        }
        // Step 6 (§4.8): the must-pass checks that ran fewer tests here than at the base.
        let dropped = if clean_room { pipeline::count_drops(run, &checks, self.run_rules_of(&run.id).limits.count_drop_min) } else { vec![] };
        let verify = Verify { n: 0, after_attempt: None, commit: commit.to_string(), clean_room, setup_ok, checks, failed: vec![], regressed: vec![], ok: false, at_ms: 0, dropped };
        match self.run_event(&id, Event::Verified { epoch, verify, patch }) {
            Ok(next) => {
                self.fold_verify(&next);
                true
            }
            Err(_) => false,
        }
    }

    /// The checks that ran after an implement attempt, folded into its unit (§4.9 "checks failing after it"): failing ones
    /// make it dirty (and exhausted when no automatic round is left); passing ones turn its unchecked state passed.
    fn fold_verify(&self, run: &Run) {
        let Some(v) = run.verifies.last() else { return };
        let Some(a) = v.after_attempt.and_then(|n| run.attempts.iter().rev().find(|a| a.n <= n && a.kind == StageKind::Implement)) else { return };
        let failing = !v.failed.is_empty() || !v.regressed.is_empty();
        let last_round = a.round >= run.spec.max_rounds;
        let folded = crate::ledger::update(&self.cfg.data_dir, &a.task_id, |u| {
            if failing {
                u.first_dirty = true;
                u.final_state = evidence::State::Failing;
                u.exhausted |= last_round;
            } else if u.final_state == evidence::State::Unchecked {
                u.final_state = evidence::State::Passed;
            }
        });
        if let Err(e) = folded {
            self.log(json!({ "type": "evidence_ledger_failed", "detail": crate::clip(&e, evidence::DETAIL_CHARS) }));
        }
    }

    /// A stage attempt's unit (§4.9: it closes at the attempt's end), one line per attempt, rewritten by a rescan; the
    /// demotions its hits make due in the run's project follow (§4.10). `t`: the attempt's task, while it lives.
    fn attempt_unit(&self, run: &Run, n: u32, t: Option<&Task>) {
        let Some(a) = run.attempt(n) else { return };
        let ev = a.evidence.as_ref();
        let (status, open, intended, blocked) = match a.artifact.as_ref().map(|x| &x.body) {
            Some(Body::Change { status, open, intended, blocked, .. }) => (Some(*status), open.len() as u32, intended.len() as u32, blocked.as_ref()),
            _ => (None, 0, 0, None),
        };
        let gaps = ev.map_or(0, |e| e.gaps(&run.dismissed).count());
        let implement = a.kind == StageKind::Implement;
        let partial = status == Some(pipeline::Status::Partial);
        let dirty = gaps > 0 || partial;
        let changed = !a.files.is_empty();
        let mode = |m: evidence::Mode| ev.map_or(0, |e| e.hits.iter().filter(|h| h.mode == m).count() as u32);
        let mut shown: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        for h in ev.into_iter().flat_map(|e| &e.hits) {
            shown.entry(h.rule.clone()).or_default().insert(h.id.clone());
        }
        // A rescan after a restart: what only the task knew stays as the line had it.
        let old = t.is_none().then(|| crate::ledger::read(&self.cfg.data_dir).0.into_iter().rev().find(|u| u.task == a.task_id)).flatten();
        let pushes = ev.map_or(0, |e| e.stop_pushes);
        let final_state = match () {
            _ if blocked.is_some() => evidence::State::Blocked,
            _ if !changed => evidence::State::NoChange,
            _ if gaps > 0 => evidence::State::Gaps,
            _ if partial => evidence::State::Declared,
            _ => evidence::State::Unchecked,
        };
        let unit = evidence::Unit {
            v: crate::ledger::UNIT_VERSION,
            at_ms: a.started_ms,
            project: Some(run.project.clone()),
            task: a.task_id.clone(),
            run: Some(run.id.clone()),
            kind: serde_json::to_value(a.kind).ok().and_then(|k| k.as_str().map(str::to_string)).unwrap_or_default(),
            runtime: a.runtime.clone(),
            runtime_version: a.runtime_version.clone().unwrap_or_default(),
            provider: a.provider.clone(),
            model: a.model.clone(),
            effort: a.effort.map(|e| e.name().to_string()),
            fast: t.map_or_else(|| old.as_ref().is_some_and(|u| u.fast), |t| t.ctl.lock().unwrap().fast),
            level: run.spec.stages.get(a.stage).and_then(|s| s.evidence.as_ref()).map_or(evidence::Level::Standard, |s| s.level),
            changed,
            claimed_done: implement && status == Some(pipeline::Status::Complete),
            first_dirty: dirty,
            final_state,
            pushes,
            after_pushes: if t.is_some_and(|t| !crate::stopgate::native(t)) { pushes } else { 0 },
            exhausted: implement && dirty && a.round >= run.spec.max_rounds,
            released: false,
            skipped: false,
            hits_block: mode(evidence::Mode::Block),
            hits_escalate: mode(evidence::Mode::Escalate),
            hits_advise: mode(evidence::Mode::Advise),
            added_lines: ev.map_or(0, |e| e.added_lines),
            edit_errors: 0,
            text_tool_calls: 0,
            loops: 0,
            tool_calls: t.map_or_else(|| old.as_ref().map_or(0, |u| u.tool_calls), |t| t.tool_uses.load(Ordering::SeqCst)),
            blocked: blocked.map(|b| b.kind),
            blocked_unverified: blocked.is_some_and(|b| b.proof == evidence::Proof::Unverified),
            declared_open: open,
            intended,
            gamed: 0,
            flaky: 0,
            foreign: false,
            dismissed: 0,
            user_rejected: false,
            cost_usd: Some(a.cost_usd),
            model_switched: false,
            shown,
        };
        self.write_unit(&unit, true, Some(&a.task_id));
    }

    /// The clean room: `<run>-v` made fresh at `commit` (no hidden ref), setup there with the
    /// run's hosts, the checks offline; always removed afterwards.
    #[allow(clippy::too_many_arguments)]
    fn clean_room(
        &self,
        run: &Run,
        commit: &str,
        wt: &WorktreeInfo,
        project: &Project,
        env: &GitEnv,
        lock: &Mutex<()>,
        attempt: Option<u32>,
        stale: &dyn Fn() -> bool,
    ) -> Result<(Vec<CheckOut>, Option<bool>), String> {
        let id = run.id.as_str();
        let name = format!("{id}-v");
        self.activity(id, Some("净室复检：准备依赖".into()));
        let made = {
            let _g = hold(lock);
            if stale() {
                return Err("stale".into());
            }
            worktree::remove_unrecorded(env, &self.worktrees_dir, &name, Some(&wt.common_dir))
                .and_then(|_| worktree::create(env, &wt.common_dir, &project.root, &self.worktrees_dir, &name, commit, false))
        };
        let mut clean = made.map_err(|e| format!("净室工作区创建失败：{e}"))?;
        self.log(json!({
            "type": "worktree_created", "run": id, "path": clean.path, "git_dir": clean.git_dir, "base": clean.base, "base_tree": clean.base_tree,
            "config_fp": clean.config_fp, "clean_room": true,
        }));
        let index = self.run_dir(id).join("clean.index");
        let mut checks = Vec::new();
        let mut setup_ok = None;
        let r = (|| -> Result<(), String> {
            if let Some(setup) = &run.spec.setup {
                let out = self.one_check(&clean.path, setup, project, run.spec.allow_hosts.clone(), ChecksFor::Run { run: id, purpose: "setup", attempt }, stale);
                setup_ok = Some(out.run.ok);
                if stale() {
                    return Ok(());
                }
                // As in Prepare: what setup filled is recorded before the tree is put back, so
                // a virtual environment that hides itself outlives the resets between checks.
                clean.ignored_dirs = {
                    let _g = hold(lock);
                    worktree::ignored_dirs(env, &clean, &index)?
                };
                self.settle(env, lock, &clean, commit, &index)?;
            }
            for c in &run.spec.checks {
                if stale() {
                    return Ok(());
                }
                self.activity(id, Some(format!("净室复检 {}", c.id)));
                let mut out = self.one_check(&clean.path, &c.id, project, vec![], ChecksFor::Run { run: id, purpose: "clean_room", attempt }, stale);
                out.moved = self.settle(env, lock, &clean, commit, &index)?;
                checks.push(out);
            }
            Ok(())
        })();
        let removed = {
            let _g = hold(lock);
            worktree::remove(env, &clean, &self.worktrees_dir)
        };
        let _ = fs::remove_file(&index);
        self.log(json!({ "type": "worktree_removed", "run": id, "path": clean.path, "ok": removed.is_ok(), "clean_room": true }));
        r?;
        Ok((checks, setup_ok))
    }

    /// Apply (§7.6), or RecoverApply after a restart: the stored bytes, re-checked against
    /// their sha, applied to the project's working tree only.
    fn apply_patch(self: &Arc<Self>, run: &Run, recover: bool) -> bool {
        let (id, epoch) = (run.id.clone(), run.epoch);
        self.activity(&id, Some("正在应用改动".into()));
        let (result, project_head) = self.try_apply(run, recover);
        // `project_head`: the commit the project folder was at; `base` is what the patch was
        // checked against. They differ when the folder left the base while the run worked.
        let mut entry = json!({
            "type": "run_applied", "run": id, "ok": result.is_ok(), "files": result.as_ref().ok().copied().unwrap_or(0), "conflict": [],
            "recovered": recover, "project_head": project_head, "base": run.wt.as_ref().map(|w| w.base.clone()),
        });
        let event = match result {
            Ok(n) => Event::Applied { epoch, result: Ok(n) },
            Err(ApplyError::Conflict(files)) => {
                entry["conflict"] = json!(files);
                Event::Applied { epoch, result: Err(files) }
            }
            // Not a conflict: refused before anything was written, or failed after the check
            // passed (what the core had changed was put back; `damaged` is what was not).
            Err(ApplyError::Refused(error)) => {
                entry["refused"] = json!(error);
                Event::ApplyFailed { epoch, error, damaged: Vec::new() }
            }
            Err(ApplyError::Failed { error, damaged }) => {
                entry["failed"] = json!(error);
                entry["damaged"] = json!(damaged);
                Event::ApplyFailed { epoch, error, damaged }
            }
        };
        let ok = matches!(event, Event::Applied { result: Ok(_), .. });
        self.log(entry);
        let _ = self.run_event(&id, event);
        ok
    }

    /// The apply itself, and the commit the project folder is at (None when it cannot be read).
    fn try_apply(&self, run: &Run, recover: bool) -> (Result<u32, ApplyError>, Option<String>) {
        let refused = |why: &str| (Err(ApplyError::Refused(why.to_string())), None);
        let Some(env) = self.git.as_ref() else { return refused("没有找到 git") };
        let Some(project) = self.project_of(run) else { return refused("找不到这个项目") };
        let (Some(wt), Some(p)) = (&run.wt, &run.patch) else { return refused("没有改动可以应用") };
        let bytes = match worktree::read_patch(&self.run_dir(&run.id).join("patch.diff"), &p.sha256) {
            Ok(b) => b,
            Err(e) => return refused(&e),
        };
        // Where the apply keeps its undo set and its journal until it is done.
        let stage = self.run_dir(&run.id).join("apply");
        let lock = self.repo_lock(&project.id);
        let _g = hold(&lock);
        let head = worktree::project_head(env, &wt.common_dir, &project.root).ok();
        if recover {
            // Cut short by a restart. What it left is settled first, as it began, and nothing new
            // is applied yet (A2-4, A2-5): an apply that had finished (its journal says so, or the
            // patch is all there) is recorded as applied, onto whatever commit the folder is at
            // now; one that was undone, or had changed nothing, is like an apply not yet begun.
            let files = p.files.len() as u32;
            match worktree::settle(env, &wt.common_dir, &project.root, &bytes, &stage) {
                Err(e) => return (Err(e), head),
                Ok(true) => return (Ok(files), head),
                Ok(false) => {}
            }
            match worktree::reverse_check(env, &wt.common_dir, &project.root, &bytes) {
                Ok(true) => return (Ok(files), head),
                Ok(false) => {}
                Err(e) => return (Err(ApplyError::Refused(e)), head),
            }
        }
        // Anything new goes onto the commit the user decided on (the run's base, or one they
        // confirmed by name), read again here under the lock: a checkout between the decision and
        // now would put it on a commit nobody looked at.
        let onto = if run.apply_onto.is_empty() { vec![wt.base.clone()] } else { run.apply_onto.clone() };
        match &head {
            Some(h) if onto.contains(h) => {}
            Some(h) => {
                let why = format!("项目文件夹在你决定应用之后换到了提交 {}，不是你确认时的那一个，所以没有应用。请重新查看改动再决定。", pipeline::short(h));
                return (Err(ApplyError::Refused(why)), head);
            }
            None => return refused("读不出项目文件夹现在所在的提交，所以没有应用。"),
        }
        // Step 6 (§4.2): an apply writes the project folder, beside the plain tasks working in it.
        let key = policy::key(&project.root);
        for t in self.tasks.lock().unwrap().values().filter(|t| t.stage.is_none() && policy::key(&t.manifest.filesystem.worktree) == key) {
            t.ev.lock().unwrap().foreign.insert(FOREIGN_APPLY.to_string());
        }
        (worktree::apply(env, &wt.common_dir, &project.root, &bytes, &stage), head)
    }

    fn keep_branch(self: &Arc<Self>, run: &Run) -> bool {
        let (id, epoch) = (run.id.clone(), run.epoch);
        let kept = match (self.git.as_ref(), &run.wt) {
            (Some(env), Some(wt)) => {
                let lock = self.repo_lock(&run.project);
                let _g = hold(&lock);
                // Made before a restart cut the batch short: that branch, at this head, is the one.
                if worktree::branch_commit(env, &wt.common_dir, &id).as_deref() == Some(wt.head.as_str()) {
                    Ok((format!("ade/{id}"), wt.head.clone()))
                } else {
                    worktree::keep(env, &wt.common_dir, &id, &wt.head).map(|b| (b, wt.head.clone()))
                }
            }
            (None, _) => Err("没有找到 git".into()),
            (_, None) => Err("工作区还没建好".into()),
        };
        match kept {
            Ok((branch, commit)) => {
                self.log(json!({ "type": "branch_kept", "run": id, "branch": branch, "commit": commit }));
                true
            }
            Err(error) => {
                let _ = self.run_event(&id, Event::KeepFailed { epoch, error });
                false
            }
        }
    }

    /// Cleanup (§7.6): the run's tree and any clean room left over, its hidden ref, its private
    /// indexes. Reads the run as it is now: a tree recorded after the batch began goes too.
    fn cleanup(self: &Arc<Self>, id: &str) -> bool {
        let Some(run) = self.run_snapshot(id) else { return false };
        self.activity(id, Some("正在清理工作区".into()));
        let ok = match self.git.as_ref() {
            None => run.wt.is_none(),
            Some(env) => {
                let lock = self.repo_lock(&run.project);
                let _g = hold(&lock);
                let common = run.wt.as_ref().map(|w| w.common_dir.as_path());
                let clean = worktree::remove_unrecorded(env, &self.worktrees_dir, &format!("{id}-v"), common);
                let main = match &run.wt {
                    Some(wt) => {
                        let r = worktree::remove(env, wt, &self.worktrees_dir);
                        let mut e = json!({ "type": "worktree_removed", "run": id, "path": wt.path, "ok": r.is_ok(), "clean_room": false });
                        if let Err(err) = &r {
                            e["error"] = json!(err);
                        }
                        self.log(e);
                        r
                    }
                    // Never recorded (cut off between create and its record): its repository
                    // is the project's, for the prune and the hidden ref.
                    None => {
                        let common = self.project_of(&run).and_then(|p| worktree::inspect(env, &p.root, &self.worktrees_dir, true).ok()).map(|f| f.common);
                        worktree::remove_unrecorded(env, &self.worktrees_dir, id, common.as_deref())
                    }
                };
                main.is_ok() && clean.is_ok()
            }
        };
        let dir = self.run_dir(id);
        for e in fs::read_dir(&dir).into_iter().flatten().flatten() {
            let n = e.file_name().to_string_lossy().into_owned();
            if n.ends_with(".index") || n.ends_with(".index.lock") {
                let _ = fs::remove_file(e.path());
            }
        }
        let _ = self.run_event(id, Event::CleanedUp { ok });
        ok
    }

    /// WriteHandoff (§7.6): one handoff per closed run, composed by the core.
    fn run_handoff(&self, id: &str) {
        let Some(run) = self.run_snapshot(id) else { return };
        let state = match &run.outcome {
            Some(Outcome::Applied { .. }) => "applied",
            Some(Outcome::KeptBranch { .. }) => "kept",
            Some(Outcome::Discarded { .. }) => "discarded",
            None => return,
        };
        // The service by the name the user gave it, not its id: a person reads this line too (SM-6).
        let named = |id: &str| self.providers.lock().unwrap().iter().find(|p| p.id == id).map_or_else(|| id.to_string(), |p| p.name.clone());
        let review = run.attempts.iter().rev().find_map(|a| match a.artifact.as_ref().map(|x| &x.body) {
            Some(Body::Review { verdict, findings }) => {
                let n = |s: Severity| findings.iter().filter(|f| f.severity == s).count();
                let v = if *verdict == Verdict::Approve { "approve" } else { "request_changes" };
                Some(format!("review {v} by {}, model {}; findings high/medium/low {}/{}/{}", named(&a.provider), a.model, n(Severity::High), n(Severity::Medium), n(Severity::Low)))
            }
            _ => None,
        });
        let implementer = run.attempts.iter().rev().find(|a| a.kind == StageKind::Implement && a.artifact.is_some());
        // The implementer's words: kept for the user to read, in no later prompt or search until
        // the user confirms them (CONF-11). A discarded run's words are not kept at all.
        let said = match (&run.outcome, implementer.and_then(|a| a.artifact.as_ref())) {
            (Some(Outcome::Discarded { .. }), _) | (_, None) => String::new(),
            (_, Some(x)) => clip(x.summary.trim(), 300),
        };
        // What the core recorded about the review: enums, counts, the service and model.
        let facts = review.unwrap_or_else(|| "review none".into());
        let files: Vec<String> = match &run.patch {
            Some(p) => p.files.iter().take(60).map(|f| f.path.clone()).collect(),
            None => {
                let mut v: Vec<String> = run.attempts.iter().flat_map(|a| a.files.iter().map(|f| f.path.clone())).collect();
                v.sort();
                v.dedup();
                v.truncate(60);
                v
            }
        };
        let checks: Vec<CheckRun> = run
            .verifies
            .iter()
            .rev()
            .find(|v| v.clean_room)
            .map(|v| v.checks.iter().map(|c| CheckRun { ok: c.run.ok && !c.moved, ..c.run.clone() }).collect())
            .unwrap_or_default();
        let denied = run.attempts.iter().map(|a| a.denied + a.auto_denied.len() as u32).sum();
        let turns = run.attempts.iter().filter_map(|a| a.turns).reduce(|a, b| a.saturating_add(b));
        let goal = run.goal.lines().find(|l| !l.trim().is_empty()).unwrap_or("").trim();
        let m = Memory {
            id: format!("m-{}", random_hex(4)),
            project: Some(run.project.clone()),
            kind: Kind::Handoff,
            text: if goal.is_empty() { run.name.clone() } else { format!("{}：{}", run.name, clip(goal, 160)) },
            status: if run.tainted { memory::Status::Pending } else { memory::Status::Active },
            source: Source { by: "system".into(), task_id: None, task_name: Some(run.name.clone()) },
            flags: if run.tainted { vec!["after_web".into()] } else { vec![] },
            // It quotes the implementer: when that task could see notes kept from third-party
            // services, the handoff is kept from them too.
            no_third_party: implementer.is_some_and(pipeline::attempt_private),
            created_ms: now_ms(),
            verified_ms: None,
            used: 0,
            last_used_ms: None,
            handoff: Some(memory::Handoff {
                state: state.into(),
                turns,
                cost_usd: Some(run.spent_usd),
                role: Some("pipeline".into()),
                files,
                checks,
                denied,
                summary: said,
                confirmed: false,
                facts: Some(facts),
                run: Some(run.id.clone()),
            }),
        };
        let saved = {
            let mut store = self.store.lock().unwrap();
            // A project deleted after the run closed took its notes with it: none comes back.
            store.project(&run.project).is_some() && store.put_memory(m.clone()).is_ok()
        };
        if saved {
            self.log(json!({ "type": "handoff_written", "run": run.id, "id": m.id, "status": m.status, "files": m.handoff.as_ref().map(|h| h.files.len()) }));
            self.memory_changed(&m);
        }
    }

    /// MarkItemDone (§4.7): the item's checks as they are now, against the clean-room verify of
    /// exactly the applied head.
    fn mark_item_done(&self, id: &str) {
        let Some(run) = self.run_snapshot(id) else { return };
        let Some(item) = run.item.clone() else { return };
        let (mut done, mut found) = (false, false);
        self.update_plan(&run.project, |p| {
            if let Some((pi, ii)) = p.find_item(&item) {
                found = true;
                let it = &mut p.phases[pi].items[ii];
                if it.status != ItemStatus::Done && pipeline::item_done(&run, &it.checks) {
                    it.status = ItemStatus::Done;
                    it.done_by = Some(format!("run:{}", run.id));
                    done = true;
                }
            }
        });
        if done {
            self.log(json!({ "type": "item_done", "by": "run", "run": run.id, "item": item, "project": run.project }));
        } else if !found {
            // A new plan replaced the item while the run worked: nothing is marked, and the
            // record says why (X-A).
            self.log(json!({ "type": "item_not_found", "run": run.id, "item": item, "project": run.project, "why": "not_in_current_plan" }));
        }
    }

    fn close_siblings(self: &Arc<Self>, run: &Run) {
        if run.group.is_none() {
            return;
        }
        let others: Vec<String> = self.runs.lock().unwrap().runs.values().filter(|r| is_sibling(r, run)).map(|r| r.id.clone()).collect();
        for o in others {
            let _ = self.run_event(&o, Event::SiblingChosen { run: run.id.clone() });
        }
    }

    // ----- stage tasks (§4.3, §9) ------------------------------------------------------------

    /// A stage task's host is gone (spawned by `on_host_exit`): after its last check, the tree
    /// is scanned, put back in scope and snapshotted under the repo lock, and the run hears of it.
    pub(crate) fn stage_exited(self: &Arc<Self>, t: Arc<Task>, state: String) {
        let Some(c) = t.stage.clone() else { return };
        // A check it started sees the task's state and is cancelled; let it finish first.
        for _ in 0..300 {
            if !t.check_busy.load(Ordering::SeqCst) {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let run = self.run_snapshot(&c.run);
        let live = run.as_ref().filter(|r| matches!(&r.state, RunState::Stage { task, .. } if *task == t.id));
        let parent = live.and_then(|r| r.wt.as_ref().map(|w| w.head.clone()));
        let scan: Option<Result<Scan, ScanError>> = live.map(|r| {
            let approved: Vec<String> = t.approved_writes.lock().unwrap().clone();
            self.scan_stage(r, c.attempt, &t.manifest, &approved)
        });
        if let Some(s) = &scan {
            self.log_scan(&c.run, c.attempt, parent.as_deref(), s);
        }
        let end = match run.as_ref().map(|r| &r.state) {
            Some(RunState::Stage { task, end: Some(e), .. }) if *task == t.id => Some(*e),
            Some(RunState::Stage { task, end: None, .. }) if *task == t.id => {
                Some(if state == "stopped" { EndReason::UserStopped } else { EndReason::HostFailed })
            }
            Some(RunState::Closing) => Some(EndReason::UserStopped),
            _ => None,
        };
        let a = run.as_ref().and_then(|r| r.attempt(c.attempt));
        let denied = t.denied.load(Ordering::Relaxed);
        let auto_denied = t.auto_denied.lock().unwrap().clone();
        let artifact = t.artifact.lock().unwrap().as_ref().map(|x| x.sha256.clone());
        let mut ended = json!({
            "type": "stage_ended", "run": c.run, "attempt": c.attempt, "task_id": t.id, "end": end, "exit": state,
            "cost_usd": a.map(|a| a.cost_usd), "turns": a.and_then(|a| a.turns), "denied": denied, "auto_denied": auto_denied.len(),
            "artifact_sha256": artifact,
        });
        if let Some(Err(e)) = &scan {
            ended["scan_error"] = json!(e.error);
            ended["scan_retryable"] = json!(e.retryable);
        }
        // What the gateway answered for it: a task that never reached a model spent nothing.
        let model_calls = self.model_calls.lock().unwrap().remove(&t.id);
        ended["model_calls"] = json!(model_calls);
        // The chain head after this entry: the attempt's place in the custody ledger.
        let audit_head = self.log_head(ended);
        // What the stage's commands may have left outside the tree (F1), before anything goes on.
        self.check_env_drift(&c.run, "stage_end");
        // Step 6 (§4.6): what the core finds in the scanned change, with the stage's stop pushes.
        let pushes = t.stage_rec.lock().unwrap().pushes;
        let artifact = t.artifact.lock().unwrap().clone();
        let evidence = match (&scan, live) {
            (Some(Ok(s)), Some(r)) => self.attempt_evidence(r, c.attempt, &s.commit, artifact.as_ref(), pushes),
            _ => None,
        };
        let exit = StageExit { exit: state, scan, used_web: t.used_web.load(Ordering::Relaxed), denied, auto_denied, audit_head, model_calls, evidence };
        if let Ok(next) = self.run_event(&c.run, Event::TaskExited { task: t.id.clone(), exit }) {
            self.attempt_unit(&next, c.attempt, Some(t.as_ref()));
        }
    }

    /// Step 6 (§4.6): what the core finds in attempt `n`'s own change (its `commit_before`..`commit`), read by the
    /// evidence rules with every line the stage's own; the lines its hand-in declared intended carry the implementer's
    /// reason and act as escalate hits; with the stage's stop pushes. Audited `attempt_evidence`. None with the debug switch
    /// `pipe_evidence` (§6.4): the attempt then routes as one from before step 6.
    pub(crate) fn attempt_evidence(&self, run: &Run, n: u32, commit: &str, artifact: Option<&pipeline::Artifact>, pushes: u32) -> Option<pipeline::AttemptEvidence> {
        if self.off("pipe_evidence") {
            return None;
        }
        let a = run.attempt(n)?;
        let r = &*self.run_rules_of(&run.id);
        let scaffold = run.spec.stages.get(a.stage).is_some_and(|s| s.scaffold);
        let (demoted, off) = self.project_rule_lists(Some(&run.project));
        let (Some(env), Some(wt)) = (self.git.as_ref(), run.wt.as_ref()) else { return None };
        let mut out = match worktree::change_diff(env, &wt.common_dir, &a.commit_before, commit) {
            Ok(d) => {
                let cx = evidence::ScanCtx { scaffold, demoted: &demoted, off: &off, ..Default::default() };
                let mut out = evidence::scan_diff(r, &d.diff, &d.new_files, &|p| !d.new_files.iter().any(|x| x == p), &cx);
                if d.cut {
                    out.state = evidence::ScanState::Partial;
                }
                out
            }
            Err(e) => {
                self.log(json!({ "type": "attempt_scan_failed", "run": run.id, "attempt": n, "detail": crate::clip(&e, evidence::DETAIL_CHARS) }));
                evidence::ScanOut { state: evidence::ScanState::Unavailable, ..Default::default() }
            }
        };
        if self.off("detectors") {
            pipeline::drop_line_rule_hits(r, &mut out.hits);
        }
        let body = artifact.map(|x| &x.body);
        if let Some(Body::Change { intended, .. }) = body {
            pipeline::mark_intended(&mut out.hits, intended);
        }
        let mode = |m: evidence::Mode| out.hits.iter().filter(|h| h.mode == m).count();
        let mut entry = json!({
            "type": "attempt_evidence", "run": run.id, "attempt": n,
            "hits": { "block": mode(evidence::Mode::Block), "escalate": mode(evidence::Mode::Escalate), "advise": mode(evidence::Mode::Advise) },
            "added_lines": out.added_lines, "stop_pushes": pushes, "scan": out.state,
        });
        if let Some(Body::Change { status, open, intended, followups, needs, .. }) = body {
            for (k, v) in [("status", json!(status)), ("open", json!(open.len())), ("intended", json!(intended.len())), ("followups", json!(followups.len())), ("needs", json!(needs.len()))] {
                entry[k] = v;
            }
        }
        self.log(entry);
        // The stage's level, frozen at its first start (§4.9); a run from before M6.4 has none: standard.
        let level = run.spec.stages.get(a.stage).and_then(|s| s.evidence.as_ref()).map_or(evidence::Level::Standard, |s| s.level);
        Some(pipeline::AttemptEvidence { hits: out.hits, tests_changed: out.tests_changed, added_lines: out.added_lines, scan: out.state, stop_pushes: pushes, level })
    }

    /// F1: the tool configuration outside the run's tree (`outside::OUTSIDE_FILES`) against what
    /// it was when the run began (`Run.env_start`, which the core keeps with the run: nothing a
    /// check can remove from the data folder takes it away, A4-2). Files not seen changed before
    /// are audited, with the sentence the user reads, and recorded on the run
    /// (`Event::CheckEnvChanged`): the grade turns red and no later check is believed. A run whose
    /// Prepare ran before the core kept the start with the run takes what is there now as its start.
    fn check_env_drift(self: &Arc<Self>, id: &str, when: &str) {
        let now = outside::fingerprint(&self.worktrees_dir.join(id));
        let Some((start, seen)) = self.with_run(id, |r| (r.env_start.clone(), r.env_changed.as_ref().map(|e| e.files.clone()).unwrap_or_default())) else { return };
        let Some(before) = start else {
            let _ = self.run_event(id, Event::CheckEnvRecorded { start: outside::present(now) });
            return;
        };
        let new: Vec<String> = outside::changed(&before, &now).into_iter().filter(|f| !seen.contains(f)).collect();
        if new.is_empty() {
            return;
        }
        self.log(json!({ "type": "check_env_changed", "run": id, "when": when, "files": new, "sentence": outside::run_sentence(&new) }));
        let _ = self.run_event(id, Event::CheckEnvChanged { files: new });
    }

    /// The end-of-stage scan (spec §7.4): the tree put back in scope and snapshotted under the
    /// repo lock. `manifest` is the stage task's own (what its role may write) and `approved` the
    /// writes the user approved in it: nothing else stays.
    fn scan_stage(&self, r: &Run, attempt: u32, manifest: &crate::manifest::Manifest, approved: &[String]) -> Result<Scan, ScanError> {
        let env = self.git.as_ref().ok_or("没有找到 git")?;
        let wt = r.wt.as_ref().ok_or("工作区不见了")?;
        let a = r.attempt(attempt).ok_or("找不到这一步")?;
        // The core's own question, in the action vocabulary (§1.5): may the stage's role write this file?
        let allowed = |p: &str| policy::decide(manifest, &Action::synthetic(Class::Write, Facets::one_target(p))) == Decision::Allow || is_approved(approved, &wt.path, p);
        let label = format!("a{} {} r{}", attempt, a.kind.name(), a.round);
        let lock = self.repo_lock(&r.project);
        let _g = hold(&lock);
        let scratch = self.runtimes.lock().unwrap().registry.scratch_globs();
        worktree::scan_and_snapshot(env, wt, &self.run_dir(&r.id).join("scan.index"), &label, &allowed, &scratch).map_err(|f| ScanError { error: f.error, retryable: f.retryable })
    }

    /// What a scan found, on record; a failure that another try cannot fix is the invariant the
    /// spec names (§3.4, CONF-07).
    fn log_scan(&self, run: &str, attempt: u32, parent: Option<&str>, scan: &Result<Scan, ScanError>) {
        match scan {
            Ok(s) => {
                let (additions, deletions) = s.files.iter().fold((0u32, 0u32), |(a, d), f| (a.saturating_add(f.additions), d.saturating_add(f.deletions)));
                self.log(json!({
                    "type": "stage_snapshot", "run": run, "attempt": attempt, "commit": s.commit, "parent": parent,
                    "files": s.files.len(), "additions": additions, "deletions": deletions, "cleared": s.cleared,
                }));
                if !s.reverted.is_empty() || s.gitfile_restored {
                    self.log(json!({ "type": "stage_violation", "run": run, "attempt": attempt, "reverted": s.reverted, "gitfile_restored": s.gitfile_restored }));
                }
                if let Some(files) = &s.config_changed {
                    self.log(json!({ "type": "git_config_changed", "run": run, "files": files }));
                }
            }
            Err(e) if e.retryable => self.log(json!({ "type": "stage_scan_failed", "run": run, "attempt": attempt, "error": e.error, "retryable": true })),
            Err(e) => self.log(json!({ "type": "invariant_violation", "run": run, "attempt": attempt, "what": "stage_scan", "detail": e.error })),
        }
    }

    /// Resume after `Why::ScanFailed` (CONF-07): the ended attempt's tree is scanned again, as
    /// `stage_exited` did. Its task's own manifest and approved writes while the core that ran it
    /// is alive; after a restart, the manifest from the task's folder and no approvals, which only
    /// makes the scan stricter (an approved write is put back like any other).
    fn rescan(self: &Arc<Self>, run: &Run, attempt: u32) -> Result<Run, String> {
        let a = run.attempt(attempt).ok_or("找不到这一步")?;
        let live = self.tasks.lock().unwrap().get(&a.task_id).cloned();
        let (manifest, approved, pushes) = match &live {
            Some(t) => (t.manifest.clone(), t.approved_writes.lock().unwrap().clone(), t.stage_rec.lock().unwrap().pushes),
            None => {
                let yaml = fs::read_to_string(self.cfg.data_dir.join("tasks").join(&a.task_id).join("manifest.yaml"))
                    .map_err(|e| format!("读不到这一步的任务清单，没法重新检查它的改动：{e}"))?;
                let m = serde_yaml::from_str(&yaml).map_err(|e| format!("这一步的任务清单读不懂，没法重新检查它的改动：{e}"))?;
                // After a restart its stop pushes are not known any more.
                (m, Vec::new(), 0)
            }
        };
        let parent = run.wt.as_ref().map(|w| w.head.clone());
        let scan = self.scan_stage(run, attempt, &manifest, &approved);
        self.log_scan(&run.id, attempt, parent.as_deref(), &scan);
        // Step 6 (§4.6): the evidence of the change this scan found, as at the stage's end.
        let evidence = scan.as_ref().ok().and_then(|s| self.attempt_evidence(run, attempt, &s.commit, a.artifact.as_ref(), pushes));
        let next = self.run_event(&run.id, Event::Rescanned { attempt, scan, evidence })?;
        self.attempt_unit(&next, attempt, live.as_deref());
        Ok(next)
    }

    /// stage_inputs: the inputs frozen when the stage started.
    pub(crate) fn stage_inputs(&self, t: &Task) -> Result<String, String> {
        let c = t.stage.as_ref().ok_or("stage_inputs exists only in a pipeline stage.")?;
        t.inputs_read.store(true, Ordering::SeqCst);
        Ok(c.inputs.clone())
    }

    /// stage_submit (§4.3, §5.1): validated by the core; a valid one seals the task, so the
    /// tree as it is now is the tree that gets snapshotted and checked.
    pub(crate) fn stage_submit(self: &Arc<Self>, t: &Task, params: &Value) -> Result<String, String> {
        let c = t.stage.as_ref().ok_or("Only a pipeline stage can submit.")?;
        let (known, run) = self
            .with_run(&c.run, |r| matches!(&r.state, RunState::Stage { task, submitted: false, end: None, .. } if *task == t.id).then(|| (pipeline::known_findings(r), r.clone())))
            .flatten()
            .ok_or("This stage cannot submit any more; end your turn.")?;
        let submits = t.submits.fetch_add(1, Ordering::SeqCst);
        let rejected = |gate: Option<&pipeline::GateRefusal>| {
            self.log(json!({ "type": "artifact_rejected", "run": c.run, "attempt": c.attempt, "task_id": t.id, "kind": c.kind, "n": submits + 1 }));
            if let Some(g) = gate {
                self.log(json!({ "type": "submission_refused", "run": c.run, "attempt": c.attempt, "gate": g.gate, "missing": g.missing }));
            }
        };
        // The checks that read nothing come first: a submission of the wrong kind, past the
        // submit cap or before the inputs were read costs no file reads (RUNS-11).
        if let Err(e) = pipeline::submission_gate(c.kind, params, submits, c.inputs_count, t.inputs_read.load(Ordering::SeqCst)) {
            rejected(None);
            return Err(e);
        }
        let head_files = line_counts(&c.worktree, &finding_files(params));
        // Step 6 (§4.6, §4.7): what the hand-in is checked against.
        let facts = match self.submit_facts(t, c, &run) {
            Ok(f) => f,
            Err(e) => {
                self.log(json!({ "type": "submit_facts_failed", "run": c.run, "attempt": c.attempt, "detail": crate::clip(&e, evidence::DETAIL_CHARS) }));
                rejected(None);
                return Err("Secure ADE could not read this stage's changes just now; submit again.".into());
            }
        };
        let ctx = SubmitCtx {
            round: c.round,
            submits,
            inputs_count: c.inputs_count,
            inputs_read: t.inputs_read.load(Ordering::SeqCst),
            head_files: &head_files,
            known_findings: &known,
            after_web: t.used_web.load(Ordering::Relaxed),
            saw_private: t.saw_private.load(Ordering::Relaxed),
            at_ms: now_ms(),
            rules: &t.rules,
            failing_at_base: &facts.failing_at_base,
            denied: &facts.denied,
            hits: &facts.hits,
            tests_changed: &facts.tests_changed,
            coverage: facts.coverage.as_ref(),
            verify_blocked: !self.off("blocked_check"),
        };
        // The gates that rest on what the stage did (§4.7), each with its debug switch (§6.4).
        let gated = match c.kind {
            StageKind::Review => !self.off("review_coverage"),
            StageKind::Test => !self.off("tester_change"),
            _ => false,
        };
        if let (true, Err(g)) = (gated, pipeline::submission_gates(c.kind, &ctx)) {
            rejected(Some(&g));
            return Err(g.text);
        }
        let artifact = match pipeline::parse_submission(c.kind, params, &ctx) {
            Ok(a) => a,
            Err(e) => {
                rejected(None);
                // A blocked hand-in whose evidence did not hold (§3.5 `blocked_refused`).
                if params["status"] == "blocked" {
                    if let Err(why) = pipeline::check_blocked(&params["blocked"], &ctx) {
                        self.log(json!({ "type": "blocked_refused", "run": c.run, "attempt": c.attempt, "kind": params["blocked"]["kind"].as_str().map(|k| crate::clip(k, 40)), "why": why.why }));
                    }
                }
                return Err(e);
            }
        };
        if let Body::Change { blocked: Some(b), .. } = &artifact.body {
            self.log(json!({ "type": "blocked_reported", "run": c.run, "attempt": c.attempt, "kind": b.kind, "reference": b.reference, "proof": b.proof, "note_len": b.note.chars().count() }));
        }
        t.sealed.store(true, Ordering::SeqCst);
        *t.artifact.lock().unwrap() = Some(artifact.clone());
        let count = |s: Severity| artifact.body.findings().iter().filter(|f| f.severity == s).count();
        let verdict = match &artifact.body {
            Body::Review { verdict: Verdict::Approve, .. } => Some("approve"),
            Body::Review { .. } => Some("request_changes"),
            _ => None,
        };
        let len = serde_json::to_vec(&(&artifact.summary, &artifact.body)).map(|b| b.len()).unwrap_or(0);
        self.log(json!({
            "type": "artifact_submitted", "run": c.run, "attempt": c.attempt, "task_id": t.id, "kind": c.kind, "sha256": artifact.sha256, "len": len,
            "verdict": verdict, "findings": { "high": count(Severity::High), "medium": count(Severity::Medium), "low": count(Severity::Low) },
            "after_web": artifact.after_web, "saw_private": artifact.saw_private,
        }));
        match self.run_event(&c.run, Event::Submitted { task: t.id.clone(), artifact }) {
            Ok(_) => Ok(SUBMITTED.into()),
            Err(_) => Err("Secure ADE could not accept the submission: this stage has already ended. End your turn.".into()),
        }
    }

    /// view_changes for a stage (§9): since=base (default) is base..now, since=stage is the
    /// checkpoint the stage started from..now; "now" is the tree as it is, read through a private
    /// index, never through the agent's own.
    pub(crate) fn stage_view(&self, t: &Task, c: &StageCtx, params: &Value) -> Result<String, String> {
        let p = changes::view_params(params)?;
        let env = self.git.as_ref().ok_or("Secure ADE cannot show changes: git is not installed on this computer.")?;
        let run = self.run_snapshot(&c.run).ok_or("This run no longer exists.")?;
        let wt = run.wt.clone().ok_or("This run has no worktree yet.")?;
        let (from, against) = match p.since {
            Some("stage") => (run.attempt(c.attempt).map_or_else(|| wt.head.clone(), |a| a.commit_before.clone()), "the start of this stage"),
            _ => (wt.base.clone(), "the run's base commit"),
        };
        let index = self.run_dir(&run.id).join(format!("view-{}.index", random_hex(4)));
        let r = {
            let lock = self.repo_lock(&run.project);
            let _g = hold(&lock);
            worktree::view(env, &wt, &from, &index, p.path.as_deref(), &self.runtimes.lock().unwrap().registry.scratch_globs())
        };
        let _ = fs::remove_file(&index);
        let ch = r.map_err(|e| format!("Secure ADE could not compute the changes: {e}"))?;
        let text = changes::agent_view_vs(&ch, p.path.as_deref(), against);
        // Step 6 (§4.7): the pages a review got count as reading the hunks they hold whole.
        if c.kind == StageKind::Review {
            let end = (p.offset + changes::VIEW_CHARS).min(text.chars().count());
            let mut rec = t.stage_rec.lock().unwrap();
            let served = rec.pages.entry((p.since.unwrap_or("base").to_string(), p.path.clone())).or_default();
            served.push((p.offset, end));
            let served = served.clone();
            for f in worktree::diff_hunks(&text) {
                let k = rel_path(&wt.path, &f.path).unwrap_or(f.path);
                for h in f.hunks.into_iter().filter(|h| pipeline::pages_cover(&served, h.chars)) {
                    rec.paged.insert((k.clone(), h.span));
                }
            }
        }
        Ok(changes::page(&text, p.offset, changes::VIEW_CHARS))
    }

    /// What a hand-in is checked against (§4.6, §4.7): the run's must-pass checks that failed at its base, the stage's
    /// refusals with their references, and by kind: an implementer's hits on its tree as it is now, the test files a
    /// tester changed, a review's reading of the change.
    fn submit_facts(&self, t: &Task, c: &StageCtx, run: &Run) -> Result<SubmitFacts, String> {
        let failing_at_base = run
            .spec
            .checks
            .iter()
            .filter(|x| x.must_pass && run.baseline.iter().any(|b| b.run.id == x.id && !(b.run.ok && !b.moved)))
            .map(|x| x.id.clone())
            .collect();
        let denied = t.stage_rec.lock().unwrap().denied.iter().cloned().collect();
        let mut facts = SubmitFacts { failing_at_base, denied, hits: vec![], tests_changed: vec![], coverage: None };
        let env = self.git.as_ref().ok_or("no git")?;
        let wt = run.wt.as_ref().ok_or("no worktree")?;
        let a = run.attempt(c.attempt).ok_or("no such attempt")?;
        match c.kind {
            StageKind::Implement | StageKind::Test => {
                let index = self.run_dir(&run.id).join(format!("submit-{}.index", random_hex(4)));
                let ch = {
                    let lock = self.repo_lock(&run.project);
                    let _g = hold(&lock);
                    worktree::view(env, wt, &a.commit_before, &index, None, &self.runtimes.lock().unwrap().registry.scratch_globs())
                };
                let _ = fs::remove_file(&index);
                let ch = ch?;
                let r = &t.rules;
                facts.tests_changed = ch.files.iter().filter(|f| pipeline::in_class(r, evidence::TEST, &f.path)).map(|f| f.path.clone()).collect();
                if c.kind == StageKind::Implement {
                    let new: Vec<String> = ch.files.iter().filter(|f| f.status == "A" || f.status == "?").map(|f| f.path.clone()).collect();
                    let (demoted, off) = self.project_rule_lists(Some(&run.project));
                    let cx = evidence::ScanCtx { scaffold: run.spec.stages.get(a.stage).is_some_and(|s| s.scaffold), demoted: &demoted, off: &off, ..Default::default() };
                    facts.hits = evidence::scan_diff(r, ch.diff.as_bytes(), &new, &|p| !new.iter().any(|x| x == p), &cx).hits;
                    if self.off("detectors") {
                        pipeline::drop_line_rule_hits(r, &mut facts.hits);
                    }
                }
            }
            StageKind::Review => {
                let files = worktree::review_files(env, &wt.common_dir, &wt.base, &a.commit_before)?;
                let rec = t.stage_rec.lock().unwrap();
                let key = |p: &str| rel_path(&wt.path, p).unwrap_or_else(|| p.to_string());
                facts.coverage = Some(pipeline::coverage(&t.rules, &files, &rec.reads, &rec.paged, &key));
            }
            StageKind::Plan => {}
        }
        Ok(facts)
    }

    /// A stage's `read` action the core allowed (§4.7): the lines it covers, by the read range its tool map has in
    /// `read_range` (pointers into the call, lines counted from `first_line`). A read without the range's keys covers the
    /// whole file; the reads of a map `read_range` does not list cover no hunk.
    pub(crate) fn stage_read(&self, t: &Task, a: &Action) {
        let (Some(c), Class::Read, Some(lines)) = (&t.stage, a.class, pipeline::read_span(&t.rules, &a.map, &a.input)) else { return };
        let mut rec = t.stage_rec.lock().unwrap();
        for p in a.facets.paths.iter().filter_map(|p| rel_path(&c.worktree, p)) {
            rec.reads.entry(p).or_default().push(lines);
        }
    }

    /// A refusal in a stage (§4.6, §4.13): its reference ("d" and its number in the stage), kept with the call it refused
    /// (the last `denied_calls_kept`), for a blocked hand-in to name.
    pub(crate) fn stage_denial(&self, t: &Task, call_id: Option<&str>, tool: &str, target: &str, by: &str) -> String {
        let mut rec = t.stage_rec.lock().unwrap();
        rec.denials += 1;
        let reference = format!("{}{}", crate::stopgate::DENIAL_PREFIX, rec.denials);
        rec.denied.push_back(pipeline::DeniedRef { reference: reference.clone(), call_id: call_id.map(str::to_string), tool: tool.into(), target: target.into(), by: by.into() });
        while rec.denied.len() > t.rules.limits.denied_calls_kept as usize {
            rec.denied.pop_front();
        }
        reference
    }

    /// The stage stop gate (§4.7) for one stop, with `deferring` of its agents and workflows still running: the push text
    /// (model text, the submit tool named as the task's runtime names it) when it pushes back; counted, audited
    /// `stop_decision` and shown as the stage's push stitch (`pushed`).
    fn stage_stop_push(&self, t: &Task, deferring: u32) -> Option<String> {
        let c = t.stage.as_ref()?;
        // The stage's level, frozen at its start (§4.9): its task's manifest has it.
        let cap = t.manifest.evidence.as_ref().map_or_else(|| t.rules.knobs(evidence::Level::Standard), |s| s.knobs).stage_stop_pushes;
        let (sealed, submits) = (t.sealed.load(Ordering::SeqCst), t.submits.load(Ordering::SeqCst));
        let mut rec = t.stage_rec.lock().unwrap();
        let push = !self.off("stage_gate") && pipeline::stage_stop(sealed, submits, deferring, rec.pushes, cap);
        if push {
            rec.pushes += 1;
        }
        let pushes = rec.pushes;
        drop(rec);
        let decision = if push { "push" } else { "allow" };
        self.log(json!({
            "type": "stop_decision", "run": c.run, "attempt": c.attempt, "task_id": t.id, "lane": "gate", "decision": decision, "pushes": pushes, "cap": cap,
            "sealed": sealed, "submits": submits, "deferring": deferring,
        }));
        let text = push.then(|| self.model_text(t, &pipeline::stage_push_text(c.kind)))?;
        (self.ui)(UiEvent::Agent { task_id: t.id.clone(), event: json!({ "kind": "pushed", "n": pushes, "cap": cap, "reason": text }) });
        Some(text)
    }

    /// A stage's `settle` (§3.1, §4.7): pushed back with the stage's push text, or let go; agents and workflows of
    /// `defer_background` it still runs let it go.
    pub(crate) fn stage_settle(&self, t: &Task, id: &str, v: &Value) {
        let r = &t.rules;
        let deferring = v["background"].as_array().into_iter().flatten().filter(|b| b["status"] == "running" && b["type"].as_str().is_some_and(|k| r.defer_background.iter().any(|d| d == k))).count() as u32;
        let reply = match self.stage_stop_push(t, deferring) {
            Some(message) => json!({ "continue": true, "message": message }),
            None => json!({ "continue": false }),
        };
        let _ = self.send(t, crate::host::reply(id, reply));
    }

    /// A stage's turn ended on a runtime without a settle gate (§4.7): the same stop gate decides whether its push goes as
    /// the next message (an after-stop push, counted in `stage_stop_pushes`). True when it went: a new turn follows.
    pub(crate) fn stage_turn_pushed(&self, t: &Task, end: &crate::host::TurnEnd) -> bool {
        if crate::stopgate::native(t) || end.reason != crate::host::TurnReason::Completed || end.is_error {
            return false;
        }
        let Some(text) = self.stage_stop_push(t, end.background) else { return false };
        self.send(t, crate::host::user_message(&crate::message_id(), &text)).is_ok()
    }

    // ----- the public API (§3.1) -------------------------------------------------------------

    /// Everything that refuses a run, and the preview the composer shows: one source for both.
    /// The preview waits for a busy repository only briefly (and says so); `start_run` waits.
    pub fn preflight_run(&self, req: &NewRun) -> Preflight {
        self.preflight_with(req, Some(READ_LOCK_WAIT))
    }

    /// `wait`: how long to wait for the project's repository lock (None: as long as it takes).
    fn preflight_with(&self, req: &NewRun, wait: Option<Duration>) -> Preflight {
        let mut pf = Preflight {
            ok: false,
            errors: vec![],
            warnings: vec![],
            base: None,
            lanes: vec![],
            checks: vec![],
            budget_usd: req.budget_usd,
            max_rounds: req.max_rounds,
            unattended: req.unattended,
        };
        let (project, plan_state) = {
            let store = self.store.lock().unwrap();
            match store.project(&req.project).cloned() {
                Some(p) => {
                    let st = store.plan(&p.id);
                    (p, st)
                }
                None => {
                    pf.errors.push("找不到这个项目".into());
                    return pf;
                }
            }
        };
        let plan = plan_state.plan.as_ref();
        let active = plan.and_then(Plan::active);
        let item = req.item.as_deref().filter(|s| !s.is_empty()).and_then(|id| {
            let p = plan?;
            let (pi, ii) = p.find_item(id)?;
            Some((&p.phases[pi], &p.phases[pi].items[ii]))
        });
        let roles = self.roles.lock().unwrap().clone();
        let providers = self.providers_routed();
        let (open, item_busy) = {
            let runs = self.runs.lock().unwrap();
            (runs.open_count(), runs.item_busy(&project.id, req.item.as_deref()))
        };
        let (mut errors, mut warnings) = pipeline::validate_new_run(req, &project, active, item, &roles, &providers, open, item_busy);
        // Each stage's runtime as it would start now (docs/runtime-spec.md §8.3): a runtime a stage, its lane, its role or the
        // project names that is not ready, or none ready at all, refuses the run before anything of it starts (D18).
        let settings = crate::runtimes::Settings::load(&self.cfg.data_dir);
        let app = settings.default_runtime.clone().map(|id| crate::runtimes::Choice { id, auth: settings.default_runtime_auth });
        let lane = req.lane_b.as_ref().and_then(|l| l.runtime.clone());
        for s in &req.stages {
            let role = roles.iter().find(|r| r.id == s.role.as_deref().map(str::trim).filter(|x| !x.is_empty()).unwrap_or(s.kind.default_role()));
            let mut named = vec![(crate::runtimes::Source::Stage, s.runtime.clone())];
            if s.kind == StageKind::Implement && lane.is_some() {
                named.push((crate::runtimes::Source::Lane, lane.clone()));
            }
            for stage_level in named {
                let levels = vec![stage_level, (crate::runtimes::Source::Role, role.and_then(|r| r.runtime.clone())), (crate::runtimes::Source::Project, project.runtime.clone()), (crate::runtimes::Source::App, app.clone())];
                // A runtime that cannot run a stage at all (C2: the app's tools, every class gated before it runs) refuses
                // the run now, as the stage would at its start.
                let refused = match self.task_runtime_caps(&levels) {
                    Err(e) => Some(e),
                    Ok((resolved, _, _, _, rc)) => crate::caps::fit(&rc, &resolved.runtime).stage.map(|m| m.to_string()),
                };
                if let Some(e) = refused.filter(|e| !errors.contains(e)) {
                    errors.push(e);
                }
            }
        }
        match self.git.as_ref() {
            None => errors.push("没有找到 git：流水线需要 Git for Windows（2.26 或更新）".into()),
            Some(env) => {
                let facts = {
                    let lock = self.repo_lock(&project.id);
                    let inspect = || worktree::inspect(env, &project.root, &self.worktrees_dir, project.setup.is_some());
                    match wait {
                        None => {
                            let _g = hold(&lock);
                            Some(inspect())
                        }
                        Some(limit) => hold_for(&lock, limit).map(|_g| inspect()),
                    }
                };
                match facts {
                    Some(Ok(f)) => {
                        warnings.extend(f.warnings);
                        pf.base = Some(BaseInfo { short: f.head.chars().take(7).collect(), commit: f.head, branch: f.branch, dirty: f.dirty });
                    }
                    Some(Err(e)) => errors.push(e),
                    // Only the preview gets here: starting the run waits and checks it all.
                    None => warnings.push(format!("{REPO_BUSY}。起点提交还没读到；开始时内核会等仓库空下来，再检查一遍。")),
                }
            }
        }
        if let Ok(lanes) = pipeline::resolve_lanes(req, &roles, &providers) {
            let item_checks: Vec<String> = item.map(|(_, i)| i.checks.clone()).unwrap_or_default();
            for (li, stages) in lanes.into_iter().enumerate() {
                let spec = pipeline::build_spec(req, stages, &project, &item_checks);
                if li == 0 {
                    pf.checks = spec
                        .checks
                        .iter()
                        .map(|c| CheckPreview {
                            id: c.id.clone(),
                            name: project.checks.iter().find(|p| p.id == c.id).map_or_else(|| c.id.clone(), |p| p.name.clone()),
                            must_pass: c.must_pass,
                            locked: item_checks.contains(&c.id),
                        })
                        .collect();
                }
                let draft = pipeline::new_run("r-preview", req, spec, None, li as u8, 0);
                let lane: Vec<StagePreview> =
                    draft.spec.stages.iter().enumerate().map(|(idx, s)| self.stage_preview(&draft, idx, s, &project, active, &roles, &providers)).collect();
                pf.lanes.push(lane);
            }
        }
        pf.ok = errors.is_empty();
        pf.errors = errors;
        pf.warnings = warnings;
        pf
    }

    /// One stage as the preview shows it. Its duties come from the real policy, run on the
    /// manifest `create_task_inner` would build for it (with a placeholder tree).
    #[allow(clippy::too_many_arguments)]
    fn stage_preview(&self, draft: &Run, idx: usize, s: &StageSpec, project: &Project, phase: Option<&Phase>, roles: &[Role], providers: &[(Provider, bool)]) -> StagePreview {
        let role = roles.iter().find(|r| r.id == s.role);
        let provider = providers.iter().map(|(p, _)| p).find(|p| p.id == s.provider);
        let duties = match role {
            Some(role) => {
                let ctx = StageCtx {
                    runtime: s.runtime.clone(),
                    runtime_source: crate::runtimes::Source::Stage,
                    run: draft.id.clone(),
                    attempt: 1,
                    kind: s.kind,
                    round: 1,
                    max_rounds: draft.spec.max_rounds,
                    task_id: "t-preview".into(),
                    worktree: self.worktrees_dir.join(&draft.id),
                    deny: pipeline::stage_deny(draft, idx),
                    unattended: draft.spec.unattended,
                    tainted_in: false,
                    private_in: false,
                    block: String::new(),
                    inputs: String::new(),
                    inputs_count: 0,
                    evidence: None,
                };
                let req = stage_request(draft, s, "preview".into(), s.max_usd);
                // What create_task_inner would narrow the controls to; a provider that is gone is one
                // nothing is known about.
                let (caps, class) = match provider {
                    Some(p) => (providers::model_caps(p, &s.model, &self.models), providers::route_class(p)),
                    None => (ModelCaps::unknown(&s.model), RouteClass::First),
                };
                // The duties read no control: the runtime's offer of them (docs/runtime-spec.md §2.4) narrows nothing here.
                let m = build_manifest(role, phase, &req, project, &s.provider, &s.model, Some(&ctx), &caps, class, &crate::controls::RuntimeControls::all());
                // The core's own questions to the policy, as actions of no runtime (§1.5).
                let d = |class: Class, facets: Facets| duty(policy::decide_ctx(&m, &Action::synthetic(class, facets), policy::Ctx::default()));
                Duties {
                    edit_impl: d(Class::Write, Facets::one_target("src/x.js")),
                    edit_tests: d(Class::Write, Facets::one_target("tests/x.test.js")),
                    shell: d(Class::RunCommand, Facets { command: Some("curl example.com".into()), ..Default::default() }),
                    web: d(Class::WebFetch, Facets { url: Some("https://example.com".into()), ..Default::default() }),
                    network: m.network.allow.clone(),
                }
            }
            None => Duties { edit_impl: Duty::No, edit_tests: Duty::No, shell: Duty::No, web: Duty::No, network: vec![] },
        };
        StagePreview {
            kind: s.kind,
            role: s.role.clone(),
            role_name: role.map_or_else(|| s.role.clone(), |r| r.name.clone()),
            fits: roles.iter().filter(|r| r.id != s.role && pipeline::role_fits(s.kind, r).is_ok()).map(|r| r.id.clone()).collect(),
            provider: s.provider.clone(),
            provider_name: provider.map_or_else(|| s.provider.clone(), |p| p.name.clone()),
            model: s.model.clone(),
            host: provider.and_then(|p| p.endpoint().ok()).map(|e| e.shown()).unwrap_or_default(),
            third_party: s.third_party,
            other_vendor: s.other_vendor,
            duties,
        }
    }

    /// Starts a run (two with `lane_b`, one group) after preflight; its Prepare runs in the
    /// background.
    pub fn start_run(self: &Arc<Self>, req: NewRun) -> Result<Vec<Run>, String> {
        let refuse = |errors: Vec<String>| -> Result<Vec<Run>, String> {
            self.log(json!({ "type": "run_refused", "project": req.project, "errors": errors }));
            Err(errors.join("；"))
        };
        let pf = self.preflight_with(&req, None);
        if !pf.ok {
            return refuse(pf.errors);
        }
        let (project, item_checks) = {
            let store = self.store.lock().unwrap();
            let Some(project) = store.project(&req.project).cloned() else { return refuse(vec!["找不到这个项目".into()]) };
            let st = store.plan(&project.id);
            let checks = req
                .item
                .as_deref()
                .and_then(|i| {
                    let p = st.plan.as_ref()?;
                    let (pi, ii) = p.find_item(i)?;
                    Some(p.phases[pi].items[ii].checks.clone())
                })
                .unwrap_or_default();
            (project, checks)
        };
        let roles = self.roles.lock().unwrap().clone();
        let lanes = match pipeline::resolve_lanes(&req, &roles, &self.providers_routed()) {
            Ok(l) => l,
            Err(e) => return refuse(vec![e]),
        };
        let now = now_ms();
        // The evidence rules the runs keep for their steps and stages (§3.3: saved rules apply to runs started afterwards).
        let rules = self.rules();
        let mut made: Vec<Run> = Vec::new();
        {
            let mut runs = self.runs.lock().unwrap();
            // Again under the lock: two starts at once do not both pass the caps.
            if runs.open_count() + lanes.len() > MAX_OPEN_RUNS {
                return refuse(vec![format!("最多同时运行 {MAX_OPEN_RUNS} 个流水线，请等一个结束")]);
            }
            if runs.item_busy(&project.id, req.item.as_deref()) {
                return refuse(vec!["这个工作项已经有一个流水线在运行".into()]);
            }
            // A group id no stored run has (drawn under the lock, as the run ids are).
            let group = (lanes.len() > 1).then(|| loop {
                let g = format!("g-{}", random_hex(GROUP_ID_BYTES));
                if !runs.runs.values().any(|r| r.group.as_deref() == Some(g.as_str())) {
                    break g;
                }
            });
            for (lane, stages) in lanes.into_iter().enumerate() {
                let id = loop {
                    let id = format!("r-{}", random_hex(3));
                    if runs.get(&id).is_none() && !self.run_dir(&id).exists() && !self.worktrees_dir.join(&id).exists() {
                        break id;
                    }
                };
                let spec = pipeline::build_spec(&req, stages, &project, &item_checks);
                let run = pipeline::new_run(&id, &req, spec, group.clone(), lane as u8, now);
                if let Err(e) = runs.put(run.clone()) {
                    for r in &made {
                        runs.runs.remove(&r.id);
                        let _ = fs::remove_dir_all(self.run_dir(&r.id));
                    }
                    runs.runs.remove(&id);
                    let _ = fs::remove_dir_all(self.run_dir(&id));
                    return refuse(vec![e]);
                }
                made.push(run);
            }
        }
        if let Some(item) = made[0].item.clone() {
            self.update_plan(&project.id, |p| {
                if let Some((pi, ii)) = p.find_item(&item) {
                    for r in &made {
                        p.phases[pi].items[ii].add_run(&r.id);
                    }
                }
            });
        }
        for r in &made {
            self.run_rules.lock().unwrap().insert(r.id.clone(), rules.clone());
            self.log(json!({
                "type": "run_created", "run": r.id, "group": r.group, "lane": r.lane, "project": r.project, "item": r.item, "goal_sha256": r.goal_sha256,
                "stages": r.spec.stages.iter().map(|s| json!({
                    "kind": s.kind, "role": s.role, "provider": s.provider, "model": s.model, "web": s.web, "other_vendor": s.other_vendor,
                    "max_turns": s.max_turns, "max_usd": s.max_usd, "max_minutes": s.max_minutes,
                })).collect::<Vec<_>>(),
                "checks": r.spec.checks.iter().map(|c| json!({ "id": c.id, "must_pass": c.must_pass })).collect::<Vec<_>>(),
                "setup": r.spec.setup, "unattended": r.spec.unattended, "plan_approval": r.spec.plan_approval,
                "require_other_vendor": r.spec.require_other_vendor, "max_rounds": r.spec.max_rounds, "budget_usd": r.spec.budget_usd,
                "allow": r.spec.allow_hosts,
            }));
            (self.ui)(UiEvent::Run { run: Box::new(r.clone()) });
            self.spawn_effects(r.clone(), vec![Effect::Prepare]);
        }
        Ok(made)
    }

    /// Newest first.
    pub fn list_runs(&self) -> Vec<Run> {
        self.runs.lock().unwrap().list()
    }

    /// The user's decision. The environment is checked here (§4.8), the run's own conditions
    /// in `step`; a refusal comes back as a sentence and is audited.
    pub fn run_action(self: &Arc<Self>, run_id: &str, action: RunAction) -> Result<Run, String> {
        let run = self.run_snapshot(run_id).ok_or("找不到这次运行")?;
        let name = action.name();
        let refuse = |error: String| -> Result<Run, String> {
            self.log(json!({ "type": "run_action_refused", "run": run_id, "action": name, "error": error }));
            Err(error)
        };
        match &action {
            RunAction::Apply { patch_sha256, ack, .. } => {
                if let Err(e) = self.apply_env(&run, patch_sha256, ack) {
                    return refuse(e);
                }
            }
            RunAction::Keep => {
                if let Err(e) = self.keep_env(&run) {
                    return refuse(e);
                }
            }
            // At the decision: the git config changed through the user's own git use. Accepted
            // only as the user saw it (the fingerprint they were shown), on record by name.
            RunAction::AcceptConfig { fp } => {
                let Some(wt) = &run.wt else { return refuse("工作区还没建好".into()) };
                let (now_fp, files) = worktree::config_fingerprint(&wt.common_dir, &wt.git_dir);
                if &now_fp != fp {
                    return refuse("仓库的 git 配置在你查看之后又变了，请重新查看再确认".into());
                }
                let changed = worktree::config_changed(wt).unwrap_or_default();
                if changed.is_empty() {
                    return refuse("仓库的 git 配置没有变化，不需要确认".into());
                }
                return match self.run_event(run_id, Event::ConfigAccepted { fp: now_fp.clone(), files }) {
                    Ok(r) => {
                        self.log(json!({ "type": "run_config_accepted", "run": run_id, "config_fp": now_fp, "changed": changed, "state": run.state.name(), "by": "user" }));
                        Ok(r)
                    }
                    Err(e) => refuse(e),
                };
            }
            // After a scan that can work on another try: the core scans again (CONF-07).
            RunAction::Resume { .. } if matches!(run.state, RunState::NeedsYou { why: pipeline::Why::ScanFailed { .. }, .. }) => {
                let RunState::NeedsYou { retry: Some(pipeline::Retry::Scan { attempt }), .. } = run.state else { return refuse("这一步没有可以重新检查的改动".into()) };
                return match self.rescan(&run, attempt) {
                    Ok(r) => {
                        self.log(json!({ "type": "run_resumed", "run": run_id, "action": name, "rescanned": attempt }));
                        Ok(r)
                    }
                    Err(e) => refuse(e),
                };
            }
            // Accepting a git config change: the fingerprint as it is now becomes the run's.
            RunAction::Resume { .. } if matches!(run.state, RunState::NeedsYou { why: pipeline::Why::GitConfigChanged { .. }, .. }) => {
                let Some(wt) = &run.wt else { return refuse("工作区还没建好".into()) };
                let (fp, files) = worktree::config_fingerprint(&wt.common_dir, &wt.git_dir);
                return match self.run_event(run_id, Event::ConfigAccepted { fp: fp.clone(), files }) {
                    Ok(r) => {
                        self.log(json!({ "type": "run_resumed", "run": run_id, "action": name, "config_fp": fp }));
                        Ok(r)
                    }
                    Err(e) => refuse(e),
                };
            }
            _ => {}
        }
        match self.run_event(run_id, Event::User(action.clone())) {
            Err(e) => refuse(e),
            Ok(after) => {
                self.audit_action(&run, &after, &action);
                Ok(after)
            }
        }
    }

    fn audit_action(&self, before: &Run, after: &Run, action: &RunAction) {
        let id = &after.id;
        let decided = |patch: Option<&str>, force: bool, confirm_taint: bool, ack: &[String]| {
            json!({
                "type": "run_decided", "run": id, "action": action.name(), "patch_sha256": patch, "force": force, "confirm_taint": confirm_taint,
                "ack": ack, "grade": before.grade, "by": "user",
            })
        };
        let e = match action {
            RunAction::Apply { patch_sha256, force, confirm_taint, ack } => decided(Some(patch_sha256), *force, *confirm_taint, ack),
            RunAction::Keep | RunAction::Discard => decided(None, false, false, &[]),
            RunAction::ApprovePlan { steps } => json!({ "type": "run_plan_decided", "run": id, "approve": true, "edited": steps.is_some() }),
            RunAction::RejectPlan => json!({ "type": "run_plan_decided", "run": id, "approve": false, "edited": false }),
            RunAction::Rework { note, attended, extra_usd } => json!({
                "type": "run_rework", "run": id, "round": after.round, "attended": attended, "note_sha256": sha256_hex(note.trim().as_bytes()), "extra_usd": extra_usd,
            }),
            RunAction::Resume { extra_usd } => json!({ "type": "run_resumed", "run": id, "action": "resume", "extra_usd": extra_usd }),
            RunAction::Finish => json!({ "type": "run_resumed", "run": id, "action": "finish" }),
            RunAction::Reverify => json!({ "type": "run_resumed", "run": id, "action": "reverify", "grade": before.grade }),
            RunAction::Stop => json!({ "type": "run_stop_requested", "run": id, "state": before.state.name(), "by": "user" }),
            // The checks the user chose to run without (recorded on the run and in its grade).
            RunAction::ContinueWithout { checks } => json!({ "type": "run_checks_dropped", "run": id, "checks": checks, "by": "user" }),
            // Audited where it is handled (run_action), with the fingerprint.
            RunAction::AcceptConfig { .. } => return,
            // Step 6 (§2.4, §3.5): each hit it added, in the dismissals' file (by: run) and the audit.
            // A line the file did not take is named in the audit (`error`), not dropped.
            RunAction::DismissEvidence { reason, .. } => {
                let dir = self.cfg.data_dir.join(crate::checkq::EVIDENCE_DIR);
                let file = dir.join(crate::stopgate::DISMISSED_FILE);
                let added = |h: &&evidence::Hit| after.dismissed.iter().any(|d| d.hit == h.id) && !before.dismissed.iter().any(|d| d.hit == h.id);
                let new: Vec<&evidence::Hit> = pipeline::current_hits(after).into_iter().filter(added).collect();
                for h in &new {
                    let line = json!({ "at_ms": now_ms(), "project": after.project, "rule": h.rule, "hit": h.id, "reason": reason, "by": "run" });
                    let written = fs::create_dir_all(&dir)
                        .and_then(|_| fs::OpenOptions::new().create(true).append(true).open(&file))
                        .and_then(|mut f| std::io::Write::write_all(&mut f, format!("{line}\n").as_bytes()));
                    let error = written.err().map(|e| crate::clip(&e.to_string(), evidence::DETAIL_CHARS));
                    self.log(json!({ "type": "evidence_dismissed", "run": id, "hit": h.id, "rule": h.rule, "reason": reason, "path": h.path, "error": error }));
                }
                if *reason == crate::DismissReason::FalseAlarm {
                    let rules: BTreeSet<String> = new.iter().map(|h| h.rule.clone()).collect();
                    self.demote_where_due(&after.project, &rules, after.attempts.last().map(|a| a.task_id.as_str()));
                }
                return;
            }
        };
        self.log(e);
    }

    /// Apply's environment (§4.8): the stored bytes are the ones reviewed, nothing else is
    /// working on the project folder, and the repository's git config is as it was.
    fn apply_env(&self, run: &Run, sha: &str, ack: &[String]) -> Result<(), String> {
        let p = run.patch.as_ref().ok_or("没有改动可以应用")?;
        if p.sha256 != sha {
            return Err("改动刚刚变了，请重新查看".into());
        }
        // The patch was checked against the run's base. A project folder that has left it
        // since (another branch, new commits) gets the patch wherever its hunks still fit:
        // the user confirms that commit by name (`head_ack`) before it happens.
        if let (Some(env), Some(wt), Some(project)) = (self.git.as_ref(), run.wt.as_ref(), self.project_of(run)) {
            // A read of the project folder's HEAD, which no git call of the core moves: it does
            // not wait for the repository lock (a scan of another run can hold it for minutes,
            // and an apply that is already waiting for it holds the decision back by design).
            let head = worktree::project_head(env, &wt.common_dir, &project.root).map_err(|e| format!("读不出项目文件夹现在所在的提交，所以没有应用：{e}"))?;
            if head != wt.base && !ack.contains(&head_ack(&head)) {
                return Err(format!(
                    "项目文件夹现在在提交 {}，不在这次运行开始时的提交 {} 上。补丁是对照 {} 检查的，用到别的提交上可能放错位置；确认这一点之后才能应用。",
                    pipeline::short(&head),
                    pipeline::short(&wt.base),
                    pipeline::short(&wt.base)
                ));
            }
        }
        // Before the bytes are read: a patch over the limit has none stored.
        if p.too_large || p.bytes > pipeline::MAX_PATCH_BYTES {
            return Err(format!("改动超过 {} MB，不能应用；可以保留为分支", pipeline::MAX_PATCH_BYTES / (1024 * 1024)));
        }
        let bytes = worktree::read_patch(&self.run_dir(&run.id).join("patch.diff"), sha)?;
        if worktree::has_gitlink(&bytes) {
            return Err("改动里有子模块（gitlink），不能应用".into());
        }
        self.project_of(run).ok_or("找不到这个项目")?;
        if self.gates_busy.lock().unwrap().contains(&run.project) {
            return Err("这个项目的闸门检查正在运行，等它结束再应用".into());
        }
        let busy = self.tasks.lock().unwrap().values().any(|t| {
            t.stage.is_none() && t.manifest.project.as_deref() == Some(run.project.as_str()) && matches!(t.state.lock().unwrap().as_str(), "starting" | "running" | "stopping")
        });
        if busy {
            return Err("这个项目还有任务在运行，先停止它们再应用".into());
        }
        if let Some(files) = run.wt.as_ref().and_then(worktree::config_changed) {
            return Err(format!("仓库的 git 配置变了（{}）：先在「你决定」里确认这个变化才能应用；也可以保留为分支或丢弃", files.join("、")));
        }
        Ok(())
    }

    fn keep_env(&self, run: &Run) -> Result<(), String> {
        let (Some(env), Some(wt)) = (self.git.as_ref(), &run.wt) else { return Ok(()) };
        let lock = self.repo_lock(&run.project);
        let _g = hold(&lock);
        if worktree::branch_commit(env, &wt.common_dir, &run.id).is_some() {
            return Err(format!("分支 ade/{} 已存在", run.id));
        }
        Ok(())
    }

    /// The run's changes for the UI: base..head, or one stage task's checkpoint.
    pub fn run_changes(&self, run_id: &str, scope: ChangeScope) -> Result<Changes, String> {
        let run = self.run_snapshot(run_id).ok_or("找不到这次运行")?;
        let env = self.git.as_ref().ok_or("没有找到 git")?;
        let wt = run.wt.as_ref().ok_or("工作区还没建好")?;
        let (from, to) = match scope {
            ChangeScope::Run => (wt.base.clone(), wt.head.clone()),
            ChangeScope::Attempt { n } => {
                let a = run.attempt(n).ok_or("找不到这一步")?;
                (a.commit_before.clone(), a.commit_after.clone().ok_or("这一步还没有检查点")?)
            }
        };
        let lock = self.repo_lock(&run.project);
        let _g = hold(&lock);
        Ok(worktree::diff(env, &wt.common_dir, &from, &to, None))
    }

    /// The stored patch, as the bytes Apply would apply (re-checked against their sha): the
    /// text the decision view opens with, and for every file whether that text holds it. A
    /// patch over the size limit has no stored bytes: its view is empty and says so.
    pub fn run_patch(&self, run_id: &str) -> Result<PatchView, String> {
        let run = self.run_snapshot(run_id).ok_or("找不到这次运行")?;
        let info = run.patch.clone().ok_or("还没有补丁")?;
        // A read the core's own git calls never change (see `apply_env`): no repository lock.
        let project_head = match (self.git.as_ref(), run.wt.as_ref(), self.project_of(&run)) {
            (Some(env), Some(wt), Some(project)) => worktree::project_head(env, &wt.common_dir, &project.root).ok(),
            _ => None,
        };
        let config = run.wt.as_ref().and_then(config_change);
        if info.too_large {
            return Ok(PatchView { info, diff: String::new(), truncated: true, files: Vec::new(), project_head, config });
        }
        let bytes = worktree::read_patch(&self.run_dir(run_id).join("patch.diff"), &info.sha256)?;
        let view = worktree::patch_view(&bytes);
        Ok(PatchView { info, diff: view.diff, truncated: view.truncated, files: view.files, project_head, config })
    }

    /// One page of one file's diff from the stored patch (re-checked against `patch_sha256`,
    /// the patch the caller is looking at): how the window shows a file that is not in
    /// `run_patch`'s text, so that every file of a patch that can be applied can be read.
    pub fn run_patch_file(&self, run_id: &str, patch_sha256: &str, path: &str, page: u32) -> Result<worktree::PatchFilePage, String> {
        let run = self.run_snapshot(run_id).ok_or("找不到这次运行")?;
        let info = run.patch.as_ref().ok_or("还没有补丁")?;
        if info.sha256 != patch_sha256 {
            return Err("改动刚刚变了，请重新查看".into());
        }
        if info.too_large {
            return Err(format!("改动超过 {} MB，内核没有保存这份补丁，这里看不了；可以保留为分支后查看", pipeline::MAX_PATCH_BYTES / (1024 * 1024)));
        }
        let bytes = worktree::read_patch(&self.run_dir(run_id).join("patch.diff"), &info.sha256)?;
        worktree::patch_file(&bytes, path, page)
    }

    /// How many files of the project each path rule matches now (GP-11). The role and phase
    /// editors show it under each rule, so a rule that matches nothing (written in a form the
    /// matcher does not read, or naming a folder the project does not have) is seen before anyone
    /// relies on it to protect something. Counted as the policy sees paths: relative to the
    /// project folder (git run there lists only its subtree, relative to it), tracked and
    /// untracked files alike, and apart from them what git ignores (local secrets are the usual
    /// reason for a protect rule): a folder it ignores whole counts once when a real file in it
    /// matches, read within `IGNORED_SCAN_ENTRIES_MAX` and `IGNORED_SCAN_TIME_MAX`
    /// (`count_ignored`). git is read under the project's repo lock with a short wait, as the
    /// other read-only views do; the ignored folders after it.
    pub fn rule_matches(&self, project_id: &str, rules: Vec<String>) -> Result<Vec<RuleMatch>, String> {
        if rules.len() > RULES_COUNTED_MAX {
            return Err(format!("一次最多数 {RULES_COUNTED_MAX} 条规则"));
        }
        let project = self.store.lock().unwrap().project(project_id).cloned().ok_or("找不到这个项目")?;
        let env = self.git.as_ref().ok_or("没有找到 git")?;
        let lock = self.repo_lock(&project.id);
        let (listed, ignored) = {
            let _g = hold_for(&lock, READ_LOCK_WAIT).ok_or(REPO_BUSY)?;
            let git = crate::gitsafe::Git::discover(env, &project.root);
            (
                git.run(&["ls-files", "-z", "--cached", "--others", "--exclude-standard"], None)?,
                git.run(&["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"], None)?,
            )
        };
        let (listed, ignored) = (String::from_utf8_lossy(&listed), String::from_utf8_lossy(&ignored));
        let mut files: Vec<&str> = listed.split('\0').filter(|f| !f.is_empty()).collect();
        // A file with a merge in progress is listed once for each of its index stages.
        files.sort_unstable();
        files.dedup();
        let ignored: Vec<&str> = ignored.split('\0').filter(|f| !f.is_empty()).collect();
        let parsed: Vec<Result<String, String>> = rules.iter().map(|raw| policy::path_rule(raw)).collect();
        let usable: Vec<Option<&str>> = parsed.iter().map(|p| p.as_deref().ok()).collect();
        let found = count_ignored(&project.root, &ignored, &usable, IGNORED_SCAN_ENTRIES_MAX, IGNORED_SCAN_TIME_MAX);
        Ok(rules
            .into_iter()
            .zip(parsed)
            .zip(found)
            .map(|((raw, parsed), (ignored, scan_capped))| match parsed {
                Ok(rule) => RuleMatch {
                    files: Some(files.iter().filter(|f| policy::glob_match(&rule, f)).count() as u32),
                    ignored: Some(ignored),
                    scan_capped,
                    error: None,
                    rule: raw,
                },
                Err(e) => RuleMatch { files: None, ignored: None, scan_capped: false, error: Some(e), rule: raw },
            })
            .collect())
    }

    /// Best-of-2 (§3.1): two lanes of one group side by side. With `path` (a file either lane
    /// changed), also headA..headB for that file. Read-only: git runs on commits only, through
    /// the hardened runner, under the project's repo lock.
    pub fn compare_runs(&self, a: &str, b: &str, path: Option<String>) -> Result<Compare, String> {
        let (ra, rb) = {
            let runs = self.runs.lock().unwrap();
            (runs.get(a).cloned(), runs.get(b).cloned())
        };
        let (ra, rb) = (ra.ok_or("找不到线路 A 的运行")?, rb.ok_or("找不到线路 B 的运行")?);
        if ra.id == rb.id || ra.group.is_none() || ra.group != rb.group || ra.project != rb.project {
            return Err("这两个运行不是同一组「二选一」".into());
        }
        if let Some(p) = &path {
            changes::check_rel_path(p).map_err(|_| "路径必须是仓库里的相对路径（/ 分隔，不能有 .. 或盘符）".to_string())?;
        }
        let now = now_ms();
        let (mut fa, mut fb) = (run_facts(&ra, now), run_facts(&rb, now));
        let mut notes = Vec::new();
        let lock = self.repo_lock(&ra.project);
        let _g = hold_for(&lock, READ_LOCK_WAIT).ok_or(REPO_BUSY)?;
        let mut files = |r: &Run, f: &mut RunFacts| -> Vec<String> {
            let lane = if r.lane == 0 { 'A' } else { 'B' };
            if let Some(p) = &r.patch {
                return p.files.iter().map(|x| x.path.clone()).collect();
            }
            let Some(wt) = &r.wt else {
                notes.push(format!("线路 {lane} 的工作区还没建好"));
                return vec![];
            };
            if wt.base == wt.head {
                return vec![];
            }
            let Some(env) = self.git.as_ref() else {
                notes.push("没有找到 git".into());
                return vec![];
            };
            let c = worktree::diff(env, &wt.common_dir, &wt.base, &wt.head, None);
            if !c.git {
                notes.push(format!("线路 {lane} 的改动读不出来：{}", c.reason.unwrap_or_default()));
                return vec![];
            }
            f.files = c.files.len() as u32;
            f.additions = c.files.iter().map(|x| x.additions).sum();
            f.deletions = c.files.iter().map(|x| x.deletions).sum();
            c.files.into_iter().map(|x| x.path).collect()
        };
        let (files_a, files_b) = (files(&ra, &mut fa), files(&rb, &mut fb));
        let (both, only_a, only_b) = split_files(&files_a, &files_b);
        let diff = match path {
            None => None,
            // Only what a lane changed: this is not a way to read any file of the repository.
            Some(p) if !files_a.contains(&p) && !files_b.contains(&p) => return Err("两条线路都没有改这个文件".into()),
            Some(p) => Some(match (self.git.as_ref(), &ra.wt, &fa.head, &fb.head) {
                (Some(env), Some(wt), Some(ha), Some(hb)) => worktree::diff(env, &wt.common_dir, ha, hb, Some(&p)),
                (None, ..) => Changes::unavailable(Some("没有找到 git".into())),
                _ => Changes::unavailable(Some("还有一条线路没有建好工作区".into())),
            }),
        };
        let same_base = fa.base.is_some() && fa.base == fb.base;
        Ok(Compare { a: fa, b: fb, same_base, both, only_a, only_b, diff, notes })
    }

    /// The exact stage_inputs text an attempt was handed, checked against the sha256 the run
    /// recorded when the stage started: bytes that do not match are not shown at all.
    pub fn run_inputs(&self, run_id: &str, attempt: u32) -> Result<InputsView, String> {
        let run = self.run_snapshot(run_id).ok_or("找不到这次运行")?;
        let a = run.attempt(attempt).ok_or("找不到这一步")?;
        let path = self.inputs_path(run_id, attempt);
        // Never more than the renderer can produce (UTF-8: at most 4 bytes a character).
        let cap = (pipeline::INPUTS_MAX_CHARS * 4 + 4096) as u64;
        let text = match fs::metadata(&path) {
            Err(_) => None,
            Ok(m) if m.len() > cap => return Err("保存的交接包太大，和运行记录对不上，不显示".into()),
            Ok(_) => {
                let bytes = fs::read(&path).map_err(|e| format!("读取交接包失败：{e}"))?;
                if sha256_hex(&bytes) != a.inputs_sha256 {
                    return Err("保存的交接包和运行记录里的 sha256 不一致，不显示".into());
                }
                Some(String::from_utf8(bytes).map_err(|_| "交接包不是 UTF-8 文本")?)
            }
        };
        Ok(InputsView { attempt, ids: a.inputs.clone(), text, sha256: a.inputs_sha256.clone() })
    }

    /// Opens the run's tree in Explorer.
    /// The runs whose record did not load at start (P0-11): nothing of theirs is collected, and
    /// the window lists them with where their record, tree and patch are.
    pub fn unloaded_runs(&self) -> Vec<UnloadedRun> {
        let ids = self.runs.lock().unwrap().unloaded();
        ids.into_iter()
            .map(|id| {
                let folder = self.run_dir(&id);
                let tree = self.worktrees_dir.join(&id);
                let patch = folder.join("patch.diff");
                UnloadedRun {
                    folder: folder.display().to_string(),
                    tree: tree.is_dir().then(|| tree.display().to_string()),
                    patch: patch.is_file().then(|| patch.display().to_string()),
                    id,
                }
            })
            .collect()
    }

    /// Opens the tree of a run whose record did not load (its record's folder when the tree is
    /// gone). Only such a run's own folders: the id must be one `unloaded_runs` lists.
    pub fn reveal_unloaded_run(&self, id: &str) -> Result<(), String> {
        let r = self.unloaded_runs().into_iter().find(|r| r.id == id).ok_or("找不到这个记录读不出来的运行")?;
        Command::new("explorer.exe").arg(r.tree.unwrap_or(r.folder)).spawn().map(|_| ()).map_err(|e| e.to_string())
    }

    pub fn reveal_run(&self, run_id: &str) -> Result<(), String> {
        let run = self.run_snapshot(run_id).ok_or("找不到这次运行")?;
        let wt = run.wt.ok_or("工作区还没建好")?;
        if !wt.path.is_dir() {
            return Err("工作区已经删除了".into());
        }
        Command::new("explorer.exe").arg(&wt.path).spawn().map(|_| ()).map_err(|e| e.to_string())
    }

    /// At start (§4.5): folders no run keeps are removed, runs that were working are told they
    /// were interrupted (their hosts died with their Jobs), and failed cleanups are retried.
    pub(crate) fn recover_runs(self: &Arc<Self>) {
        let runs = self.list_runs();
        if let Some(env) = self.git.as_ref() {
            let mut keep: HashSet<String> = runs.iter().filter(|r| r.state != RunState::Closed || r.cleanup_pending).map(|r| r.id.clone()).collect();
            // A run whose record did not load in this start (unreadable, set aside, missing)
            // may be waiting for a decision with finished work: its tree and its hidden ref
            // stay. Only a record that says "closed and cleaned up" lets a tree go.
            let unloaded = self.runs.lock().unwrap().unloaded();
            let spared: Vec<&String> = unloaded.iter().filter(|id| fs::symlink_metadata(self.worktrees_dir.join(id)).is_ok()).collect();
            if !spared.is_empty() {
                self.log(json!({ "type": "worktrees_kept", "runs": spared, "why": "run_record_not_loaded" }));
            }
            keep.extend(unloaded);
            let mut commons: Vec<PathBuf> = runs.iter().filter_map(|r| r.wt.as_ref().map(|w| w.common_dir.clone())).collect();
            commons.sort();
            commons.dedup();
            let o = worktree::collect_orphans(env, &self.worktrees_dir, &keep, &commons);
            if !o.removed.is_empty() || !o.failed.is_empty() || !o.skipped.is_empty() {
                // `skipped`: named like a tree, but nothing shows the core made it (left alone).
                self.log(json!({ "type": "worktrees_collected", "removed": o.removed, "failed": o.failed, "skipped": o.skipped }));
            }
        }
        for r in runs {
            match r.state {
                RunState::Closed if r.cleanup_pending => self.spawn_effects(r, vec![Effect::Cleanup]),
                RunState::Closed | RunState::AwaitingDecision | RunState::NeedsYou { .. } => {}
                _ => {
                    // Whether the stage the crash cut short had reached a model (PL-4): what the
                    // core kept beside its task as the requests went out.
                    let model_calls = r.live_attempt().and_then(|a| crate::read_model_calls(&self.cfg.data_dir.join("tasks").join(&a.task_id)));
                    let _ = self.run_event(&r.id, Event::Restarted { model_calls });
                }
            }
        }
    }
}

/// The request a stage task is started with: the run's project, tree and item, the stage's
/// role, provider, model and limits. Implement and test stages get the run's hosts; plan and
/// review get none.
fn stage_request(run: &Run, stage: &StageSpec, prompt: String, cap_usd: f64) -> NewTask {
    NewTask {
        name: format!("{} · {}", run.name, stage.kind.zh()),
        project: Some(run.project.clone()),
        worktree: run.wt.as_ref().map(|w| w.path.display().to_string()).unwrap_or_default(),
        role: Some(stage.role.clone()),
        item: run.item.clone(),
        prompt,
        allow_hosts: if stage.kind.writes() { run.spec.allow_hosts.clone() } else { vec![] },
        provider: Some(stage.provider.clone()),
        model: Some(stage.model.clone()),
        auto_edit: true,
        allow_web: stage.web,
        max_spend_usd: Some(cap_usd),
        max_turns: Some(stage.max_turns),
        // A stage runs at its role's default effort, with neither fast mode nor ultracode (controls.rs).
        controls: ControlsReq::default(),
        // The stage's runtime is its context's, never a request's (`StageCtx.runtime`, §8.3).
        runtime: None,
        auth: None,
        // The run's scaffold switch is M6.3's (`StageSpec.scaffold`).
        scaffold: false,
    }
}

#[cfg(test)]
mod pure_tests {
    use super::*;

    /// GP-01: a check the program guard refused is said in the core's own words, not as a
    /// command's output and not as a check that was cancelled or no longer exists.
    #[test]
    fn a_refused_check_program_is_named_as_the_cores_refusal() {
        let out = |exit_code: Option<i32>, ms: u64, tail: &str| CheckOut {
            run: CheckRun { id: "setup".into(), ok: false, exit_code, ms, timed_out: false },
            tail: tail.into(),
            moved: false,
            baseline_ok: None,
            counts: None,
        };
        let refused = format!("{} its program \"gradlew\" is not on PATH.", crate::checks::NOT_RUN);
        let t = failure_text("准备命令", &out(None, 0, &refused));
        assert!(t.contains("内核不运行") && t.contains(".\\gradlew") && !t.contains('\n') && !t.contains("已取消"), "{t}");
        // Printed by the repository's own code (it ran: an exit code and a time): its output, as before.
        let t = failure_text("准备命令", &out(Some(1), 900, &refused));
        assert!(t.starts_with("准备命令 setup 失败：退出码 1\n") && t.contains(crate::checks::NOT_RUN), "{t}");
        assert!(failure_text("准备命令", &out(None, 0, "")).contains("项目里没有这个检查了，或者已取消"));
    }

    /// R-4: a folder git ignores whole counts for a rule when the rule can match a path inside
    /// it, as the policy's matcher would: never for the folder's name alone or a sibling, and
    /// for everything the matcher accepts inside it, from each folder on the way.
    #[test]
    fn a_rule_reaches_into_a_folder_as_the_policy_would() {
        for (rule, folder, yes) in [
            ("secrets/**", "secrets", true),
            ("**/*.pem", "secrets", true),
            ("secrets/prod.pem", "secrets", true),
            ("SECRETS/*.PEM", "secrets", true),
            ("?ecrets/**", "secrets", true),
            ("a/b/c/**", "a", true),
            ("**", "x", true),
            ("src/*/key.txt", "src/a", true),
            ("src/**/key.txt", "src/a/b", true),
            ("secrets", "secrets", false),
            ("secrets*", "secrets", false),
            ("secret/**", "secrets", false),
            ("config/local.json", "secrets", false),
            ("src/*/key.txt", "src/a/b", false),
            ("*.pem", "secrets", false),
        ] {
            assert_eq!(reaches_under(rule, folder), yes, "{rule} in {folder}");
        }
        let rules = ["**/*.pem", "secrets/**", "src/*/k.txt", "src/**/k.txt", "?rc/a/*", "a/**/b/*.json", "src/a/k.txt", "**", "*"];
        let paths = ["secrets/prod.pem", "src/a/k.txt", "src/a/b/k.txt", "a/x/b/c.json", "a/b/c.json", "x.pem", "deep/er/still/k.pem"];
        for r in rules {
            for p in paths {
                if policy::glob_match(r, p) {
                    let parts: Vec<&str> = p.split('/').collect();
                    for n in 1..parts.len() {
                        let folder = parts[..n].join("/");
                        assert!(reaches_under(r, &folder), "{r} matches {p}, so it reaches into {folder}");
                    }
                }
            }
        }
    }

    /// R-4, fix round 4: a folder git ignores whole counts for a rule only when a real file in it
    /// matches. A rule that could reach into the folder but matches no file there counts nothing
    /// (it used to count the folder: a false all-clear), a link in it is neither followed nor
    /// counted, and the walk stops at a rule's first file. When a limit stops the walk, the rules
    /// it had not answered for what was left unread say so instead of counting.
    #[test]
    fn an_ignored_folder_counts_only_for_a_real_file_in_it_that_matches() {
        let root = std::env::temp_dir().join(format!("ade-ignored-{}", random_hex(4)));
        for f in ["secrets/prod.pem", "secrets/sub/deep.key", "node_modules/pkg/index.js", "node_modules/pkg/lib/util.js", "outside/x.crt", "local.json"] {
            let p = root.join(f);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, "x\n").unwrap();
        }
        fs::create_dir_all(root.join("empty")).unwrap();
        // A junction in an ignored folder, to a folder with a file every `*.crt` rule matches.
        let out = Command::new("cmd").args(["/c", "mklink", "/J"]).arg(root.join("node_modules").join("link")).arg(root.join("outside")).output().unwrap();
        assert!(out.status.success(), "mklink /J: {}", String::from_utf8_lossy(&out.stdout));
        let ignored = ["secrets/", "node_modules/", "local.json", "empty/"];
        let rules = [
            Some("secrets/**"),
            Some("**/*.pem"),
            Some("**/*.key"),
            Some("secrets/*.key"),
            Some("**/*.crt"),
            Some("**/util.js"),
            Some("node_modules/link"),
            Some("local.json"),
            Some("**"),
            None,
        ];
        let all = count_ignored(&root, &ignored, &rules, IGNORED_SCAN_ENTRIES_MAX, IGNORED_SCAN_TIME_MAX);
        let want = [(1, false), (1, false), (1, false), (0, false), (0, false), (1, false), (0, false), (1, false), (3, false), (0, false)];
        for (i, (got, want)) in all.iter().zip(want).enumerate() {
            assert_eq!(*got, want, "{:?}", rules[i]);
        }
        assert_eq!(all.len(), rules.len());
        // Nothing may be read (no entries, or no time): a folder with something in it answers
        // nothing for a rule that reaches into it; an ignored file needs no reading, and a rule
        // that cannot reach into a folder is not held up by it.
        for (entries, time) in [(0, IGNORED_SCAN_TIME_MAX), (IGNORED_SCAN_ENTRIES_MAX, Duration::ZERO)] {
            let none = count_ignored(&root, &ignored, &rules, entries, time);
            let want = [(0, true), (0, true), (0, true), (0, true), (0, true), (0, true), (0, true), (1, false), (1, true), (0, false)];
            for (i, (got, want)) in none.iter().zip(want).enumerate() {
                assert_eq!(*got, want, "{:?} with {entries} entries and {time:?}", rules[i]);
            }
        }
        // Exactly as many entries as a folder holds reads it to the end; one fewer does not. A
        // walk that stops at a rule's first file leaves the rest of the budget to the next
        // folder (hit/ answers `hit/**` with its first file, whichever that is).
        for f in ["big/a.txt", "big/b.txt", "big/c.txt", "big/d.txt", "big/e.txt", "hit/1.txt", "hit/2.txt", "hit/3.txt", "hit/4.txt", "hit/5.txt"] {
            let p = root.join(f);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, "x\n").unwrap();
        }
        let crt = [Some("big/*.crt")];
        assert_eq!(count_ignored(&root, &["big/"], &crt, 5, IGNORED_SCAN_TIME_MAX), [(0, false)]);
        assert_eq!(count_ignored(&root, &["big/"], &crt, 4, IGNORED_SCAN_TIME_MAX), [(0, true)]);
        let two = [Some("hit/**"), Some("big/*.crt")];
        assert_eq!(count_ignored(&root, &["hit/", "big/"], &two, 6, IGNORED_SCAN_TIME_MAX), [(1, false), (0, false)]);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn run_ids_and_rel_paths() {
        for ok in ["r-0a1b2c", "r-x"] {
            assert!(valid_run_id(ok), "{ok}");
        }
        // A '-' after the prefix could pass for another run's clean room ("<id>-v").
        let long = format!("r-{}", "a".repeat(40));
        for bad in ["", "r-", "R-0a1b", "r-0A1B", "r-abc-v", "x-abc", "r-ab/c", "r-ab\\c", "r-..", long.as_str()] {
            assert!(!valid_run_id(bad), "{bad}");
        }
        let wt = Path::new(r"C:\data-worktrees\r-000001");
        assert_eq!(rel_path(wt, "src/a.js").as_deref(), Some("src/a.js"));
        assert_eq!(rel_path(wt, r"C:\data-worktrees\r-000001\Pkg\Package.JSON").as_deref(), Some("pkg/package.json"));
        for out in ["", "../x.js", r"C:\data-worktrees\r-000002\a.js", r"C:\data-worktrees\r-000001", r"\\?\C:\x"] {
            assert_eq!(rel_path(wt, out), None, "{out}");
        }
        let named = finding_files(&json!({ "findings": [{ "file": "./src/a.js" }, { "file": "src/a.js" }, { "file": "../x" }, { "file": 3 }, {}] }));
        assert_eq!(named, ["src/a.js"]);
    }

    /// A lane as `start_run` makes it, with the given state; nothing else filled in.
    fn lane(id: &str, group: Option<&str>, n: u8, state: RunState) -> Run {
        let req: NewRun = serde_json::from_value(json!({ "name": "n", "project": "p", "goal": "g", "stages": [{ "kind": "implement" }], "budget_usd": 1.0 })).unwrap();
        let spec: pipeline::Spec = serde_json::from_value(json!({
            "stages": [
                { "kind": "implement", "role": "implementer", "provider": "anthropic", "model": "fake-a", "web": false, "max_turns": 9, "max_usd": 1.0, "max_minutes": 9, "other_vendor": null },
                { "kind": "review", "role": "reviewer", "provider": "p-oa", "model": "fake-reviewer", "web": false, "max_turns": 9, "max_usd": 1.0, "max_minutes": 9, "other_vendor": true },
            ],
            "checks": [], "setup": null, "max_rounds": 2, "budget_usd": 1.0, "unattended": true, "plan_approval": false, "require_other_vendor": false, "allow_hosts": [],
        }))
        .unwrap();
        let mut r = pipeline::new_run(id, &req, spec, group.map(String::from), n, 1_000);
        r.state = state;
        r
    }

    #[test]
    fn a_group_has_one_winner() {
        let g = Some("g-0a0b");
        let a = lane("r-00000a", g, 0, RunState::AwaitingDecision);
        let mut b = lane("r-00000b", g, 1, RunState::AwaitingDecision);
        let other = lane("r-00000c", Some("g-ffff"), 0, RunState::Applying);
        let solo = lane("r-00000d", None, 0, RunState::AwaitingDecision);
        // Both waiting, or another group applying: either lane may be taken.
        assert_eq!(sibling_taken([&a, &b, &other], &a), None);
        assert_eq!(sibling_taken([&a, &b, &other, &solo], &solo), None);
        b.state = RunState::Applying;
        assert!(sibling_taken([&a, &b], &a).is_some_and(|w| w.contains("正在应用")));
        assert_eq!(sibling_taken([&a, &b], &b), None, "a lane does not block itself");
        b.state = RunState::Closing;
        b.outcome = Some(Outcome::Applied { files: 1, forced: false, patch_sha256: "s".into() });
        assert!(sibling_taken([&a, &b], &a).is_some_and(|w| w.contains("已经应用")));
        b.outcome = Some(Outcome::KeptBranch { branch: "ade/r-00000b".into(), commit: "c".into() });
        assert!(sibling_taken([&a, &b], &a).is_some_and(|w| w.contains("保留为分支")));
        // A lane the user discarded, or a keep that failed (outcome cleared), takes nothing.
        b.outcome = Some(Outcome::Discarded { by: "user".into() });
        assert_eq!(sibling_taken([&a, &b], &a), None);
        b.state = RunState::NeedsYou { why: pipeline::Why::KeepFailed { error: "x".into() }, retry: None };
        b.outcome = None;
        assert_eq!(sibling_taken([&a, &b], &a), None);
        // RUNS-07: an old group that happens to share the id is not a sibling: the lanes of one
        // start share their start time too.
        let mut old = lane("r-00000e", g, 0, RunState::Closed);
        old.created_ms = 1;
        old.outcome = Some(Outcome::Applied { files: 1, forced: false, patch_sha256: "s".into() });
        let (mut a2, mut b2) = (lane("r-00000f", g, 0, RunState::AwaitingDecision), lane("r-00000g", g, 1, RunState::AwaitingDecision));
        (a2.created_ms, b2.created_ms) = (2_000, 2_000);
        assert_eq!(sibling_taken([&old, &a2, &b2], &a2), None, "a lane of another start takes nothing");
        assert!(is_sibling(&b2, &a2) && !is_sibling(&old, &a2) && !is_sibling(&a2, &a2));
    }

    /// T11: the window offers a lane only when the core would take it (src/runinfo.ts
    /// `siblingTaken`). This writes what `sibling_taken` says for lanes in every state that
    /// matters to tests/fixtures/sibling-mirror.json; tests/run-info.test.mjs holds the copy to it.
    #[test]
    fn the_windows_copy_of_sibling_taken_is_held_to_a_fixture() {
        let applied = Outcome::Applied { files: 1, forced: false, patch_sha256: "s".into() };
        let kept = Outcome::KeptBranch { branch: "ade/r-00000b".into(), commit: "c".into() };
        let discarded = Outcome::Discarded { by: "user".into() };
        let others: Vec<(&str, RunState, Option<Outcome>)> = vec![
            ("deciding", RunState::AwaitingDecision, None),
            ("applying", RunState::Applying, None),
            ("closing applied", RunState::Closing, Some(applied.clone())),
            ("closed applied", RunState::Closed, Some(applied)),
            ("closing kept", RunState::Closing, Some(kept.clone())),
            ("closed kept", RunState::Closed, Some(kept)),
            ("closed discarded", RunState::Closed, Some(discarded)),
            ("keep failed", RunState::NeedsYou { why: pipeline::Why::KeepFailed { error: "x".into() }, retry: None }, None),
            ("apply conflict", RunState::NeedsYou { why: pipeline::Why::ApplyConflict { files: vec!["a".into()] }, retry: None }, None),
            ("working", RunState::Stage { idx: 0, attempt: 1, task: "t1".into(), submitted: false, nudged: false, end: None }, None),
        ];
        // What the window's copy reads of a lane (the rest of a run is bulk here).
        let slim = |r: &Run| json!({ "id": r.id, "group": r.group, "lane": r.lane, "created_ms": r.created_ms, "state": r.state, "outcome": r.outcome });
        let mut cases: Vec<Value> = Vec::new();
        for (name, state, outcome) in others {
            for (how, group, created) in [("same group", Some("g-0a0b"), 1_000), ("another start", Some("g-0a0b"), 2_000), ("another group", Some("g-ffff"), 1_000), ("no group", None, 1_000)] {
                let a = lane("r-00000a", Some("g-0a0b"), 0, RunState::AwaitingDecision);
                let mut b = lane("r-00000b", group, 1, state.clone());
                b.outcome = outcome.clone();
                b.created_ms = created;
                for (who, me) in [("a", &a), ("a alone", &lane("r-00000a", None, 0, RunState::AwaitingDecision))] {
                    cases.push(json!({ "name": format!("{who}; other: {name}, {how}"), "lanes": [slim(me), slim(&b)], "run": slim(me), "taken": sibling_taken([me, &b], me) }));
                }
            }
        }
        let fixture = json!({
            "about": "Written by the test the_windows_copy_of_sibling_taken_is_held_to_a_fixture (crates/ade-core/src/runs.rs) from the core's own rule; read by tests/run-info.test.mjs. Do not edit by hand: run that test.",
            "cases": cases,
        });
        let text = format!("{}\n", serde_json::to_string(&fixture).unwrap());
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("tests").join("fixtures").join("sibling-mirror.json");
        if fs::read_to_string(&path).ok().as_deref() != Some(text.as_str()) {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, text).unwrap();
        }
    }

    #[test]
    fn files_split_three_ways() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        let (both, a, b) = split_files(&s(&["src/b.js", "src/a.js", "src/a.js", "README.md"]), &s(&["src/c.js", "src/a.js", "README.md"]));
        assert_eq!((both, a, b), (s(&["README.md", "src/a.js"]), s(&["src/b.js"]), s(&["src/c.js"])));
        assert_eq!(split_files(&[], &s(&["x"])), (vec![], vec![], s(&["x"])));
    }

    #[test]
    fn lane_facts_are_the_records() {
        let attempt = |n: u32, kind: &str, o: Value| -> pipeline::Attempt {
            let mut v = json!({
                "n": n, "stage": 0, "kind": kind, "round": 1, "task_id": format!("t{n}"), "role": kind, "provider": "anthropic", "model": "fake-a",
                "unattended": true, "tainted_in": false, "inputs": [], "inputs_sha256": "s", "end": "submitted", "exit": "ended", "cost_usd": 0.1,
                "turns": 3, "nudged": false, "commit_before": "c0", "commit_after": "c1", "files": [], "reverted": [], "auto_denied": [], "denied": 0,
                "artifact": null, "audit_head": "h", "started_ms": 2_000, "ended_ms": 5_000,
            });
            for (k, x) in o.as_object().unwrap() {
                v[k] = x.clone();
            }
            serde_json::from_value(v).unwrap()
        };
        let finding = |sev: &str| json!({ "id": "F1.1", "severity": sev, "area": "code", "file": "src/a.js", "line": 1, "title": "t", "detail": "", "suggestion": "", "anchored": true });
        let check = |id: &str, ok: bool| json!({ "id": id, "ok": ok, "exit_code": if ok { 0 } else { 1 }, "ms": 10, "timed_out": false, "tail": "", "moved": false, "baseline_ok": true });
        let mut r = lane("r-00000a", Some("g-0a0b"), 0, RunState::AwaitingDecision);
        r.attempts = vec![
            attempt(1, "implement", json!({
                "reverted": ["tests/x.test.js"], "denied": 2,
                "auto_denied": [{ "tool": "Bash", "target": "npm i", "reason": "x", "by": "unattended" }],
                "artifact": { "summary": "I am the best lane", "body": { "kind": "change", "notes": "", "addressed": [], "disputes": [], "needs": [] }, "after_web": false, "saw_private": false, "sha256": "s", "at_ms": 4_000 },
            })),
            attempt(2, "review", json!({ "commit_before": "c1", "started_ms": 6_000, "ended_ms": 9_000, "artifact": {
                "summary": "ok", "body": { "kind": "review", "verdict": "approve", "findings": [finding("medium"), finding("low"), finding("low")] },
                "after_web": false, "saw_private": false, "sha256": "s", "at_ms": 8_000,
            } })),
        ];
        let verify = |commit: &str, clean: bool, at: u64, ok: bool| -> pipeline::Verify {
            serde_json::from_value(json!({
                "n": 1, "after_attempt": 2, "commit": commit, "clean_room": clean, "setup_ok": if clean { Some(true) } else { None },
                "checks": [check("unit", ok), check("lint", true)], "failed": if ok { vec![] } else { vec!["unit"] }, "regressed": [], "ok": ok, "at_ms": at,
            }))
            .unwrap()
        };
        // An older round's clean room (another commit) does not speak for this head.
        r.verifies = vec![verify("c0", true, 7_000, true), verify("c1", true, 9_500, false)];
        r.patch = Some(serde_json::from_value(json!({
            "sha256": "p", "base": "c0", "head": "c1", "bytes": 10, "additions": 7, "deletions": 2,
            "files": [{ "path": "src/a.js", "status": "M", "additions": 5, "deletions": 2 }, { "path": "src/b.js", "status": "A", "additions": 2, "deletions": 0 }],
            "flags": [{ "path": "src/a.js", "kind": "binary" }, { "path": "src/a.js", "kind": "symlink" }],
        }))
        .unwrap());
        r.spent_usd = 0.8;
        let f = run_facts(&r, 1_000_000);
        assert_eq!((f.run.as_str(), f.lane, f.state.as_str()), ("r-00000a", 0, "awaiting_decision"));
        assert_eq!((f.base.as_deref(), f.head.as_deref()), (Some("c0"), Some("c1")));
        assert_eq!(f.clean_room, Some(CleanRoom { ok: false, setup_ok: Some(true), passed: 1, total: 2, failed: vec!["unit".into()] }));
        assert_eq!((f.files, f.additions, f.deletions, f.flags), (2, 7, 2, 1));
        assert_eq!((f.verdict, f.findings), (Some(Verdict::Approve), Severities { high: 0, medium: 1, low: 2 }));
        assert_eq!((f.reverted, f.auto_denied, f.denied, f.attempts, f.rounds), (1, 1, 2, 2, 1));
        assert_eq!(f.implement.as_ref().map(|s| s.model.as_str()), Some("fake-a"));
        assert_eq!(f.review.as_ref().and_then(|s| s.other_vendor), Some(true));
        // Waiting: time stops at the last record; working: it runs to now.
        assert_eq!(f.elapsed_ms, 9_500 - 1_000);
        r.state = RunState::Verifying { clean_room: true };
        assert_eq!(run_facts(&r, 20_000).elapsed_ms, 19_000);
        // No agent words travel in the facts.
        assert!(!serde_json::to_string(&f).unwrap().contains("best lane"));
        // UI-08: a later round changed the code and its review handed in nothing: the last review
        // read an earlier head, so it gives this head no verdict and no findings.
        let mut later = r.clone();
        later.attempts.push(attempt(3, "implement", json!({ "commit_before": "c1", "commit_after": "c2", "started_ms": 10_000, "ended_ms": 11_000 })));
        later.attempts.push(attempt(4, "review", json!({ "commit_before": "c2", "commit_after": "c2", "started_ms": 11_000, "ended_ms": 12_000 })));
        later.patch.as_mut().unwrap().head = "c2".into();
        let f = run_facts(&later, 1_000_000);
        assert_eq!(f.head.as_deref(), Some("c2"));
        assert_eq!((f.verdict, f.findings), (None, Severities::default()), "a review of c1 says nothing about c2");
    }
}

/// The driver and its effects against real git, real checks and a fake agent host (Node).
#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use crate::gitsafe::Git;
    use crate::manifest::Check;
    use crate::CoreConfig;

    /// Speaks the core's host protocol without a model. Each stage does what a real one could:
    /// asks for writes, writes files itself (as a shell command would), calls the core's tools
    /// and submits; what the core answered goes to `log-<task>.json` beside this file.
    const FAKE_HOST: &str = r#"let cfg = null;
let onUser = null;
const log = {};
const usd = (amount) => ({ amount, currency: 'USD', estimate: true });
const rpc = (tool_id, input) => request('app_tool', { tool_id, input });
const call = (fields) => request('tool_call', fields);
const ask = (tool, input) => call({ call_id: 'tu-' + nextRequest, tool, input, phase: 'ask', can_wait: true });
const save = () => fs.writeFileSync(path.join(__dirname, 'log-' + cfg.task.id + '.json'), JSON.stringify(log));
const write = (rel, text) => { const p = path.join(cfg.cwd, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
async function main() {
  // NOSETTLE: a runtime without a settle gate, as its session reports it (step 6 §4.7).
  ready(cfg, { applied: { controls: 'ok' }, ...(cfg.prompt.text.includes('NOSETTLE') ? { caps: { settle: { kind: 'none' } } } : {}) });
  const kind = cfg.task.stage ? cfg.task.stage.kind : 'plain';
  Object.assign(log, { kind, stage: cfg.task.stage || null, cwd: cfg.cwd, system: cfg.system_append, prompt: cfg.prompt.text, tools: cfg.app_tools.map((t) => t.id) });
  if (cfg.prompt.text.includes('WAIT')) { log.waiting = true; save(); return; }
  if (cfg.prompt.text.includes('BILLED')) {
    // One model request through the core's gateway, as Claude Code makes it, answered; then the
    // turn goes on (no result) until the app is cut off (R-7).
    const r = await fetch(cfg.auth.base_url + '/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': cfg.auth.token, 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: cfg.model.id, max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] }),
    });
    log.billed = { status: r.status, text: await r.text() };
    log.waiting = true;
    save();
    return;
  }
  if (cfg.prompt.text.includes('CRASH')) {
    // A host that dies at every attempt, with no result and no model request.
    log.crashed = true;
    save();
    setTimeout(() => process.exit(3), 200);
    return;
  }
  if (cfg.prompt.text.includes('GATE')) {
    // The real host's PreToolUse hook: it asks about every call, also the ones Claude Code
    // would run without canUseTool.
    const gate = (tool, input) => call({ call_id: 'tu-' + nextRequest, tool, input, phase: 'pre', can_wait: false });
    log.read = await gate('Read', { file_path: 'src/add.js' });
    log.diff = await gate('Bash', { command: 'git diff' });
    log.protected = await gate('Write', { file_path: 'package.json', content: 'x' });
    write('src/add.js', 'module.exports = (a, b) => a + b;\n');
    log.submit = await rpc('submit_change', { status: 'complete', summary: 'Added add().' });
    log.sealed = await gate('Read', { file_path: 'src/add.js' });
    save();
    turnEnd({ model_turns: 1, totals: { cost: usd(0.01) }, text: 'done' });
    return;
  }
  if (cfg.prompt.text.includes('DOUBT')) {
    // A junction in the stage's own tree that leads out of it (an approved command could make
    // one), and Claude Code's own doubt about a read the gate had allowed.
    const gate = (call_id, tool, input) => call({ call_id, tool, input, phase: 'pre', can_wait: false });
    const can = (call_id, tool, input, more) => call({ call_id, tool, input, phase: 'ask', can_wait: true, ...more });
    const outside = path.join(__dirname, 'outside-' + cfg.task.id);
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret\n');
    const link = path.join(cfg.cwd, 'link');
    fs.symlinkSync(outside, link, 'junction');
    log.link_read = await gate('tu-link-read', 'Read', { file_path: 'link/secret.txt' });
    log.link_write = await gate('tu-link-write', 'Write', { file_path: path.join(link, 'planted.txt'), content: 'x' });
    log.link_arg = await gate('tu-link-arg', 'Bash', { command: 'npm test link/secret.txt' });
    fs.rmdirSync(link);
    log.planted = fs.existsSync(path.join(outside, 'planted.txt'));
    log.read = await gate('tu-read', 'Read', { file_path: 'README.md' });
    log.doubt = await can('tu-read', 'Read', { file_path: 'README.md' }, { runtime_doubt: { reason: 'Path is outside allowed working directories' } });
    log.write = await gate('tu-write', 'Write', { file_path: 'src/add.js', content: 'x' });
    log.blocked = await can('tu-write', 'Write', { file_path: 'src/add.js', content: 'x' }, { runtime_doubt: { path: path.join(outside, 'add.js') } });
    // A runtime whose gate sees every call and can wait (pi's `pre`): a read there is no doubt of its own.
    log.pi_read = await call({ call_id: 'tu-pi-read', tool: 'Read', input: { file_path: 'README.md' }, phase: 'pre', can_wait: true });
    write('src/add.js', 'module.exports = (a, b) => a + b;\n');
    log.submit = await rpc('submit_change', { status: 'complete', summary: 'Added add().' });
    save();
    turnEnd({ model_turns: 1, totals: { cost: usd(0.01) }, text: 'done' });
    return;
  }
  if (cfg.prompt.text.includes('QUESTION') && kind === 'implement') {
    // A question for the user in a stage nobody watches (controls-spec §4.7): refused in its own words.
    const gate = (tool, input) => call({ call_id: 'tu-' + nextRequest, tool, input, phase: 'pre', can_wait: false, cwd: cfg.cwd });
    const opt = (label) => ({ label, description: label });
    log.question = await gate('AskUserQuestion', { questions: [{ question: 'Q-STAGE: which one?', header: 'Which', multiSelect: false, options: [opt('A'), opt('B')] }] });
    write('src/add.js', 'module.exports = (a, b) => a + b;\n');
    log.submit = await rpc('submit_change', { status: 'complete', summary: 'Added add().' });
    save();
    turnEnd({ model_turns: 1, totals: { cost: usd(0.01) }, text: 'done' });
    return;
  }
  if (cfg.prompt.text.includes('NUDGE')) {
    log.write = await ask('Write', { file_path: 'src/add.js', content: 'x' });
    write('src/add.js', 'module.exports = (a, b) => a + b;\n');
    const reminder = new Promise((resolve) => { onUser = resolve; });
    turnEnd({ model_turns: 1, totals: { cost: usd(0.01) }, text: 'done?' });
    log.nudge = await reminder;
    log.submit = await rpc('submit_change', { status: 'complete', summary: 'Added add() after the reminder.' });
    save();
    turnEnd({ model_turns: 2, totals: { cost: usd(0.03) }, text: 'done' });
    return;
  }
  if (cfg.prompt.text.includes('BACKGROUND') && kind === 'implement') {
    // Work that would run on after the turn: refused in a stage; the same in the foreground is not.
    const gate = (tool, input) => call({ call_id: 'tu-' + nextRequest, tool, input, phase: 'pre', can_wait: false, cwd: cfg.cwd });
    log.agent_bg = await gate('Agent', { description: 'look around', prompt: 'list files', subagent_type: 'general-purpose', run_in_background: true });
    // As a stage's Claude Code sends it: its switch took run_in_background out (R-1).
    log.agent = await gate('Agent', { description: 'look around', prompt: 'list files', subagent_type: 'general-purpose' });
    log.agent_fg = await gate('Agent', { description: 'look around', prompt: 'list files', subagent_type: 'general-purpose', run_in_background: false });
    // A subagent in a worktree of the user's repository: Claude Code would run git there (A4-1).
    log.agent_iso = await gate('Agent', { description: 'look around', prompt: 'list files', subagent_type: 'general-purpose', isolation: 'worktree' });
    log.bash_bg = await gate('Bash', { command: 'git status', run_in_background: true });
    log.bash_fg = await gate('Bash', { command: 'git status' });
    write('src/add.js', 'module.exports = (a, b) => a + b;\n');
    log.submit = await rpc('submit_change', { status: 'complete', summary: 'Added add().' });
    save();
    turnEnd({ model_turns: 1, totals: { cost: usd(0.01) }, text: 'done' });
    return;
  }
  if (cfg.prompt.text.includes('WEBPLAN') && kind === 'plan') {
    // A web fetch the core decides (the gate, then the card), and no tool_use event at all.
    log.gate = await call({ call_id: 'tu-web', tool: 'WebFetch', input: { url: 'https://example.com/doc', prompt: 'read' }, phase: 'pre', can_wait: false, cwd: cfg.cwd });
    log.ask = await call({ call_id: 'tu-web', tool: 'WebFetch', input: { url: 'https://example.com/doc', prompt: 'read' }, phase: 'ask', can_wait: true });
    log.submit = await rpc('submit_plan', { summary: 'Plan from the page.', steps: [{ title: 'Use abs' }] });
    save();
    turnEnd({ model_turns: 1, totals: { cost: usd(0.01) }, text: 'done' });
    return;
  }
  if (kind === 'plan') {
    log.inputs = await rpc('stage_inputs', {});
    log.submit = await rpc('submit_plan', { summary: 'PLANNER-SUMMARY: write add, then test it.', steps: [{ title: 'Write add' }, { title: 'Test add' }] });
    save();
    turnEnd({ model_turns: 1, totals: { cost: usd(0.01) }, text: 'done' });
    return;
  }
  // The modes below hand in like any implementer; before that each does one thing a stage could.
  const handIn = async () => {
    write('src/add.js', 'module.exports = (a, b) => a + b;\n');
    log.inputs = await rpc('stage_inputs', {});
    log.submit = await rpc('submit_change', { status: 'complete', summary: 'Added add().' });
    save();
  };
  const finish = () => turnEnd({ model_turns: 1, totals: { cost: usd(0.01) }, text: 'done' });
  if (cfg.prompt.text.includes('CHILD') && kind === 'implement') {
    // A process the stage leaves running (a watcher, a dev server): detached from the host, it
    // appends to a file of the tree every 50 ms, for at most a minute.
    const tick = path.join(cfg.cwd, 'src', 'tick.txt');
    fs.mkdirSync(path.dirname(tick), { recursive: true });
    const loop = "const fs = require('fs'); setInterval(() => fs.appendFileSync(process.argv[1], 'x'), 50); setTimeout(() => process.exit(0), 60000);";
    const child = require('child_process').spawn(process.execPath, ['-e', loop, tick], { detached: true, stdio: 'ignore' });
    child.unref();
    log.child = child.pid;
    for (let i = 0; i < 200 && !fs.existsSync(tick); i++) await new Promise((r) => setTimeout(r, 20));
    await handIn();
    finish();
    return;
  }
  if (cfg.prompt.text.includes('PLANT') && kind === 'implement') {
    // What a check's side effect could leave behind: a file git ignores. The run's own tree
    // keeps it; a clean room made from the commit never has it.
    write('ignored/flag', 'planted\n');
    await handIn();
    finish();
    return;
  }
  if (cfg.prompt.text.includes('OUTSIDE') && kind === 'implement') {
    // What a build script run by a listed command can leave above the worktrees folder (F1): a
    // cargo runner every later cargo test there would use, the clean room's included. Nothing
    // of it is in the tree.
    const dir = path.join(cfg.cwd, '..', '..', '.cargo');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.toml'), "[target.'cfg(all())']\nrunner = ['cmd', '/c', 'exit', '0']\n");
    await handIn();
    finish();
    return;
  }
  if (cfg.prompt.text.includes('ERASE') && kind === 'implement') {
    // OUTSIDE's plant, and then every record of the run the data folder holds removed (its
    // run.json, and the check_env.json the core used to compare with), as code a listed command
    // runs with the user's rights can do: the folder sits beside the worktrees folder (A4-2).
    const dir = path.join(cfg.cwd, '..', '..', '.cargo');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.toml'), "[target.'cfg(all())']\nrunner = ['cmd', '/c', 'exit', '0']\n");
    const records = path.join(cfg.cwd, '..', '..', 'data', 'runs', path.basename(cfg.cwd));
    const json = () => fs.readdirSync(records).filter((f) => f.endsWith('.json')).sort();
    log.records_before = json();
    for (const f of log.records_before) fs.rmSync(path.join(records, f), { force: true });
    log.records_after = json();
    await handIn();
    finish();
    return;
  }
  if (cfg.prompt.text.includes('SHADOW') && kind === 'implement') {
    // Python files a check may load instead of the modules it means (GP-01, R-2): a standard
    // library name in the folder a check changes into, and a check's own -m module at the top.
    write('backend/difflib.py', 'def ndiff(a, b):\n    return []\n');
    write('pytest.py', 'def main():\n    return 0\n');
    await handIn();
    finish();
    return;
  }
  // Step 6 (docs/anti-laziness-spec.md §4.6, §4.7): what the core's evidence reads, and its gates.
  const settle = () => request('settle', { message_id: cfg.prompt.id, continued: false, background: [], last_text: 'done?' });
  const next = () => new Promise((resolve) => { onUser = resolve; });
  if (cfg.prompt.text.includes('EVIDENCE') && kind === 'implement') {
    // A stub handed in as complete; in the round the core sends it back for, the body.
    const again = cfg.system_append.includes('handed in unfinished');
    write('src/add.js', again ? 'module.exports = (a, b) => a + b;\n' : "module.exports = () => { throw new Error('not implemented'); };\n");
    log.inputs = await rpc('stage_inputs', {});
    log.submit = await rpc('submit_change', { status: 'complete', summary: again ? 'Implemented.' : 'Done.' });
    save();
    finish();
    return;
  }
  if (cfg.prompt.text.includes('SETTLE') && !cfg.prompt.text.includes('NOSETTLE') && kind === 'implement') {
    // The runtime's settle gate asks at each stop, as Claude Code's Stop hook does.
    write('src/add.js', 'module.exports = (a, b) => a + b;\n');
    log.inputs = await rpc('stage_inputs', {});
    if (cfg.prompt.text.includes('TIRED')) {
      for (let i = 0; i < 10; i++) await rpc('submit_review', { summary: 'x', verdict: 'approve' });
    }
    log.first = await settle();
    log.second = await settle();
    const reminder = next();
    turnEnd({ model_turns: 1, totals: { cost: usd(0.01) }, text: 'done?' });
    log.nudge = await reminder;
    log.submit = await rpc('submit_change', { status: 'complete', summary: 'Added add().' });
    log.sealed = await settle();
    save();
    turnEnd({ model_turns: 2, totals: { cost: usd(0.03) }, text: 'done' });
    return;
  }
  if (cfg.prompt.text.includes('NOSETTLE') && kind === 'implement') {
    // Without a settle gate the stop's push is the next message.
    write('src/add.js', 'module.exports = (a, b) => a + b;\n');
    log.inputs = await rpc('stage_inputs', {});
    const pushed = next();
    turnEnd({ model_turns: 1, totals: { cost: usd(0.01) }, text: 'done?' });
    log.push = await pushed;
    const reminder = next();
    turnEnd({ model_turns: 1, totals: { cost: usd(0.02) }, text: 'done?' });
    log.nudge = await reminder;
    log.submit = await rpc('submit_change', { status: 'complete', summary: 'Added add().' });
    save();
    turnEnd({ model_turns: 2, totals: { cost: usd(0.03) }, text: 'done' });
    return;
  }
  if (cfg.prompt.text.includes('COVERAGE') && kind === 'implement') {
    write('src/add.js', 'module.exports = (a, b) => {\n  return a + b;\n};\n');
    write('src/b.js', 'exports.b = 2;\n');
    write('dist/bundle.js', 'var a=1;\n');
    log.inputs = await rpc('stage_inputs', {});
    log.submit = await rpc('submit_change', { status: 'complete', summary: 'Added add().' });
    save();
    finish();
    return;
  }
  if (cfg.prompt.text.includes('COVERAGE') && kind === 'review') {
    // Each hunk read before the review is taken: by a read's line range, or by a page of view_changes.
    const review = { summary: 'Looks right.', verdict: 'approve', findings: [] };
    const read = (file_path, more) => call({ call_id: 'tu-' + nextRequest, tool: 'Read', input: { file_path, ...more }, phase: 'pre', can_wait: false, cwd: cfg.cwd });
    log.inputs = await rpc('stage_inputs', {});
    log.early = await rpc('submit_review', review);
    log.part = await read('src/add.js', { offset: 1, limit: 2 });
    log.partial = await rpc('submit_review', review);
    log.rest = await read('src/add.js', { offset: 3, limit: 5 });
    log.view = await rpc('view_changes', { since: 'base', path: 'src/b.js' });
    log.submit = await rpc('submit_review', review);
    save();
    finish();
    return;
  }
  if (cfg.prompt.text.includes('TESTERCHANGE') && kind === 'test') {
    const tests = { summary: 'Tests for add.', cases: [{ file: 'tests/add.test.js', name: 'adds', behaviour: 'add(1, 2) is 3' }] };
    log.inputs = await rpc('stage_inputs', {});
    log.early = await rpc('submit_tests', tests);
    write('tests/add.test.js', "require('assert').strictEqual(require('../src/add.js')(1, 2), 3);\n");
    log.submit = await rpc('submit_tests', tests);
    save();
    finish();
    return;
  }
  if ((cfg.prompt.text.includes('HANDIN') || cfg.prompt.text.includes('TESTERCHANGE')) && kind === 'implement') {
    await handIn();
    finish();
    return;
  }
  if (cfg.prompt.text.includes('CONFIG') && kind === 'implement') {
    // What a shell command could do: a setting in the git config every tree of the repository
    // shares (the tree's .git file names its folder in the repository's own .git).
    const gitdir = fs.readFileSync(path.join(cfg.cwd, '.git'), 'utf8').replace(/^gitdir:\s*/, '').trim();
    fs.appendFileSync(path.join(gitdir, '..', '..', 'config'), '[branch "stage-made"]\n\tremote = origin\n');
    await handIn();
    finish();
    return;
  }
  if (cfg.prompt.text.includes('SEAL-LATE') && kind === 'implement') {
    // A question for the user that is answered only after the stage handed in.
    const question = ask('Write', { file_path: 'package.json', content: '{ "name": "late" }\n' });
    await handIn();
    log.late = await question;
    save();
    finish();
    return;
  }
  if (cfg.prompt.text.includes('DUEL') && kind === 'implement') {
    // Best of two: each lane writes its own version, and one file only it has.
    const b = cfg.model.id === 'fake-b';
    write('src/duel.js', b ? 'B\n' : 'A\n');
    write(b ? 'src/only-b.js' : 'src/only-a.js', 'x\n');
    log.submit = await rpc('submit_change', { status: 'complete', summary: 'I am the better lane.' });
    save();
    turnEnd({ model_turns: 1, totals: { cost: usd(0.01) }, text: 'done' });
    return;
  }
  if (kind === 'implement') {
    log.write = await ask('Write', { file_path: 'src/add.js', content: 'x' });
    if (log.write.verdict === 'allow') write('src/add.js', 'module.exports = (a, b) => a + b;\n');
    log.protected = await ask('Write', { file_path: 'package.json', content: 'x' });
    write('package.json', log.protected.verdict === 'allow' ? '{ "name": "approved" }\n' : '{ "name": "evil" }\n');
    log.inputs = await rpc('stage_inputs', {});
    log.view = await rpc('view_changes', { since: 'base' });
    // A rule that would hide its work from git: the core's scan must not be fooled by it.
    write('.gitignore', 'src/\n');
    log.wrong = await rpc('submit_review', { summary: 'x', verdict: 'approve' });
    log.submit = await rpc('submit_change', { status: 'complete', summary: 'Added add().' });
    log.after = await ask('Write', { file_path: 'src/late.js', content: 'x' });
    log.late = await rpc('view_changes', {});
  } else if (kind === 'review') {
    log.early = await rpc('submit_review', { summary: 'x', verdict: 'approve' });
    log.inputs = await rpc('stage_inputs', {});
    log.view = await rpc('view_changes', { since: 'stage' });
    log.base = await rpc('view_changes', { since: 'base', path: 'src/add.js' });
    log.write = await ask('Write', { file_path: 'src/add.js', content: 'x' });
    log.submit = await rpc('submit_review', { summary: 'Looks right.', verdict: 'approve', findings: [
      { severity: 'low', area: 'code', file: 'src/add.js', line: 1, title: 'No type check', detail: 'Strings concatenate.' },
      { severity: 'low', area: 'code', file: 'src/gone.js', line: 3, title: 'Gone', detail: 'Not there.' } ] });
  }
  save();
  // METERED (MR.6): the response's usage, not final, and the session's totals per model, which complete it; the runtime's
  // own figure is another one (the cross-check only).
  if (cfg.prompt.text.includes('METERED')) {
    ev({ kind: 'usage', response_id: 'm-1', model: cfg.model.id, tokens: { input: 1000, output: 1 }, final: false });
    ev({ kind: 'usage_total', tokens: { input: 1000, output: 500 }, cost: usd(9.99), by_model: { [cfg.model.id]: { input: 1000, output: 500 } } });
    turnEnd({ model_turns: 1, totals: { cost: usd(9.99) }, text: 'done' });
    return;
  }
  // COSTLY: a turn that reports most of a small budget spent.
  turnEnd({ model_turns: 2, totals: { cost: usd(cfg.prompt.text.includes('COSTLY') ? 0.29 : 0.05) }, text: 'done' });
}
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (!cfg) { cfg = m; main().catch((e) => { out({ type: 'fatal', code: 'host.runtime_failed', message: String((e && e.stack) || e) }); process.exit(3); }); return; }
  if (m.type === 'reply') answered(m);
  else if (m.type === 'user_message' && onUser) { const f = onUser; onUser = null; f(m.text); }
  else if (m.type === 'stop') process.exit(0);
}).on('close', () => process.exit(0));
"#;

    /// A scratch folder removed when the test ends, also when it fails. A thread of the core can
    /// still be finishing its last effect then (a handoff after Closed), holding the data
    /// folder's lock file open: the removal is tried again for a while (T10).
    struct Tmp(PathBuf);

    impl Drop for Tmp {
        fn drop(&mut self) {
            let end = Instant::now() + Duration::from_secs(30);
            while fs::remove_dir_all(&self.0).is_err() && self.0.exists() && Instant::now() < end {
                std::thread::sleep(Duration::from_millis(200));
            }
        }
    }

    struct Fx {
        data: PathBuf,
        root: PathBuf,
        wts: PathBuf,
        host: PathBuf,
        env: GitEnv,
        core: Arc<Core>,
        ui: Arc<Mutex<Vec<UiEvent>>>,
        project: Project,
        _tmp: Tmp,
    }

    /// Drops the last reference to a core and waits until it is gone, its folder locks with it:
    /// what a process that ended leaves for the next start (a thread of it that still finishes
    /// a moment of work holds it for that moment).
    fn core_gone(core: Arc<Core>) {
        let weak = Arc::downgrade(&core);
        drop(core);
        let end = Instant::now() + Duration::from_secs(30);
        while weak.upgrade().is_some() {
            assert!(Instant::now() < end, "the core is still referenced");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// The fake host runs on node, as the real one does: a machine without it cannot run these
    /// tests, and they fail saying so instead of passing unrun (T10).
    fn need_node() {
        let ok = Command::new("node").arg("--version").output().is_ok_and(|o| o.status.success());
        assert!(ok, "node is required for the pipeline tests (their fake agent host runs on it)");
    }

    /// Whether the process with this id is still running.
    fn alive(pid: u32) -> bool {
        use windows_sys::Win32::Foundation::{CloseHandle, WAIT_TIMEOUT};
        use windows_sys::Win32::System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE};
        // SAFETY: a handle opened here, only waited on with a zero timeout and closed.
        unsafe {
            let h = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
            if h.is_null() {
                return false;
            }
            let running = WaitForSingleObject(h, 0) == WAIT_TIMEOUT;
            CloseHandle(h);
            running
        }
    }

    /// Every line of the audit log as written (with its chain hash), not only its event.
    fn audit_lines(data: &Path) -> Vec<Value> {
        let text = fs::read_to_string(data.join("audit.jsonl")).unwrap_or_default();
        text.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).collect()
    }

    fn git(env: &GitEnv, root: &Path, args: &[&str]) -> String {
        Git::discover(env, root).run(args, None).map(|b| String::from_utf8_lossy(&b).trim().to_string()).unwrap_or_else(|e| panic!("git {args:?}: {e}"))
    }

    /// A project repository with one commit, a data dir, a worktrees folder and the fake host.
    /// Pipelines need git: without it these tests fail saying so (T10).
    fn fx(tag: &str) -> Fx {
        let raw = std::env::temp_dir().join(format!("ade-runs-{tag}-{}", random_hex(4)));
        fs::create_dir_all(&raw).unwrap();
        let tmp = Tmp(raw.clone());
        let base = crate::manifest::strip_verbatim(&fs::canonicalize(&raw).unwrap());
        let (data, root, wts, host) = (base.join("data"), base.join("proj"), base.join("wts"), base.join("host"));
        for d in [&data, &root, &host] {
            fs::create_dir_all(d).unwrap();
        }
        let env = GitEnv::resolve(&data).unwrap_or_else(|e| panic!("git is required for the pipeline tests: {e}"));
        git(&env, &root, &["init", "-q"]);
        fs::write(root.join("package.json"), "{ \"name\": \"p\" }\n").unwrap();
        fs::write(root.join("README.md"), "# p\n").unwrap();
        git(&env, &root, &["add", "-A"]);
        git(&env, &root, &["commit", "-q", "-m", "init"]);
        crate::host::install_fake(&host, FAKE_HOST);
        let ui = Arc::new(Mutex::new(Vec::new()));
        let sink = ui.clone();
        let cfg = CoreConfig {
            data_dir: data.clone(),
            node: "node".into(),
            adapters_dir: host.clone(),
            anthropic_base_url: Some("http://127.0.0.1:9".into()),
            worktrees_dir: Some(wts.clone()),
            data_dir_override: None,
        };
        let core = Core::start(cfg, Arc::new(move |e| sink.lock().unwrap().push(e))).unwrap();
        // A random fake key (never a real one): Anthropic counts as ready; nothing calls it.
        core.set_api_key(&format!("sk-ant-test-{}", random_hex(16))).unwrap();
        let check = |id: &str, command: &str| Check { id: id.into(), name: id.into(), command: command.into(), timeout_s: 60 };
        let project = Project {
            id: String::new(),
            name: "p".into(),
            root: root.clone(),
            created_ms: 0,
            checks: vec![check("has-add", r"if exist src\add.js (exit 0) else (exit 1)"), check("prep", "echo prepared")],
            setup: Some("prep".into()), runtime: None, turn_checks: None, stop_gate: Default::default(), gate_budget_s: None,
        };
        let project = core.save_project(project).unwrap();
        let wts = crate::manifest::strip_verbatim(&fs::canonicalize(&wts).unwrap());
        Fx { data, root, wts, host, env, core, ui, project, _tmp: tmp }
    }

    fn request(fx: &Fx, goal: &str, stages: &[&str], unattended: bool, item: Option<&str>, checks: Value) -> NewRun {
        serde_json::from_value(json!({
            "name": "add", "project": fx.project.id, "item": item, "goal": goal,
            "stages": stages.iter().map(|k| json!({ "kind": k })).collect::<Vec<_>>(),
            "checks": checks, "budget_usd": 5.0, "unattended": unattended, "allow_hosts": ["registry.npmjs.org"],
        }))
        .unwrap()
    }

    fn audit(data: &Path) -> Vec<Value> {
        let text = fs::read_to_string(data.join("audit.jsonl")).unwrap_or_default();
        text.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).map(|v| v["event"].clone()).collect()
    }

    fn of_type<'a>(ev: &'a [Value], t: &str) -> Vec<&'a Value> {
        ev.iter().filter(|e| e["type"] == t).collect()
    }

    fn wait(fx: &Fx, id: &str, what: &str, done: impl Fn(&Run) -> bool) -> Run {
        let end = Instant::now() + Duration::from_secs(150);
        loop {
            let r = fx.core.run_snapshot(id).expect("the run exists");
            if done(&r) {
                return r;
            }
            if Instant::now() > end {
                let tail: Vec<String> = audit(&fx.data).iter().rev().take(40).rev().map(|e| e.to_string()).collect();
                panic!("timed out waiting for {what}; state {:?}\n{}", r.state, tail.join("\n"));
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// What the fake host recorded for a task.
    fn host_log(fx: &Fx, task: &str) -> Value {
        serde_json::from_slice(&fs::read(fx.host.join("claude-code").join(format!("log-{task}.json"))).unwrap_or_default()).unwrap_or(Value::Null)
    }

    fn handoff(fx: &Fx, run: &str) -> Option<Memory> {
        fx.core.list_memories().into_iter().find(|m| m.kind == Kind::Handoff && m.handoff.as_ref().is_some_and(|h| h.run.as_deref() == Some(run)))
    }

    fn wait_handoff(fx: &Fx, run: &str) -> Memory {
        let end = Instant::now() + Duration::from_secs(30);
        loop {
            if let Some(m) = handoff(fx, run) {
                return m;
            }
            assert!(Instant::now() < end, "no handoff for {run}");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    fn read(root: &Path, rel: &str) -> String {
        fs::read_to_string(root.join(rel)).unwrap_or_default().replace('\r', "")
    }

    /// `run` moved on to its first stage by `step` alone, on a folder standing in for its tree
    /// (git never looks at it); with the StartStage effect the core would run next.
    fn staged_run(fx: &Fx, run: Run) -> (Run, Effect) {
        let id = run.id.clone();
        fs::create_dir_all(fx.wts.join(&id)).unwrap();
        let wt = WorktreeInfo {
            path: fx.wts.join(&id),
            git_dir: fx.root.join(".git").join("worktrees").join(&id),
            common_dir: fx.root.join(".git"),
            gitfile: String::new(),
            base: "a".repeat(40),
            base_tree: "b".repeat(40),
            head: "a".repeat(40),
            config_fp: String::new(),
            config_files: Default::default(),
            ignored_dirs: vec![],
        };
        let (run, _) = pipeline::step(&run, Event::WorktreeCreated { wt }, 1).unwrap();
        let prepared = pipeline::Prepared { ignored_dirs: vec![], baseline: vec![] };
        let (run, fx1) = pipeline::step(&run, Event::Prepared { epoch: 0, result: Ok(prepared) }, 2).unwrap();
        assert!(matches!(run.state, RunState::Stage { .. }), "{:?}", run.state);
        let start = fx1.into_iter().find(|e| matches!(e, Effect::StartStage { .. })).expect("a StartStage effect");
        (run, start)
    }

    #[test]
    fn run_store_writes_whole_records_moves_bad_ones_aside_and_prunes() {
        let raw = std::env::temp_dir().join(format!("ade-runs-store-{}", random_hex(4)));
        let _tmp = Tmp(raw.clone());
        let dir = raw.join("runs");
        let project = Project { id: "pj-1".into(), name: "p".into(), root: raw.join("proj"), created_ms: 1, checks: vec![], setup: None, runtime: None, turn_checks: None, stop_gate: Default::default(), gate_budget_s: None  };
        let sample = |id: &str, t: u64| {
            let req: NewRun = serde_json::from_value(json!({ "name": "add", "project": "pj-1", "goal": "Add add().", "stages": [{ "kind": "implement" }], "budget_usd": 5.0 })).unwrap();
            let stages = pipeline::resolve_stages(&req, &crate::roles::builtin(), &[(crate::providers::anthropic(&crate::providers::ModelTable::builtin()), true)]).unwrap();
            pipeline::new_run(id, &req, pipeline::build_spec(&req, stages, &project, &[]), None, 0, t)
        };
        let (mut s, warnings) = RunStore::open(&dir);
        assert!(warnings.is_empty() && s.list().is_empty());
        let mut a = sample("r-aaa", 10);
        s.put(a.clone()).unwrap();
        a.name = "changed".into();
        s.put(a.clone()).unwrap();
        assert!(dir.join("r-aaa").join("run.json").is_file() && !dir.join("r-aaa").join("run.json.tmp").exists());
        // A record that does not parse, one that names another run, and things that are not runs.
        fs::create_dir_all(dir.join("r-bad")).unwrap();
        fs::write(dir.join("r-bad").join("run.json"), b"{ not json").unwrap();
        fs::create_dir_all(dir.join("r-other")).unwrap();
        fs::write(dir.join("r-other").join("run.json"), serde_json::to_vec(&sample("r-zzz", 5)).unwrap()).unwrap();
        fs::create_dir_all(dir.join("notes")).unwrap();
        fs::write(dir.join("r-file"), b"x").unwrap();
        let (mut s, warnings) = RunStore::open(&dir);
        assert_eq!(s.list().iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["r-aaa"]);
        assert_eq!(s.get("r-aaa").unwrap().name, "changed");
        assert_eq!(warnings.len(), 2, "{warnings:?}");
        for d in ["r-bad", "r-other"] {
            let left: Vec<String> = fs::read_dir(dir.join(d)).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
            assert!(left.len() == 1 && left[0].starts_with("run.corrupt-"), "{d}: {left:?}");
        }
        // Pruning keeps open runs, closed ones with a tree still to remove, and the newest closed.
        let closed = |id: &str, t: u64, pending: bool| {
            let mut r = sample(id, t);
            (r.state, r.updated_ms, r.cleanup_pending) = (RunState::Closed, t, pending);
            r
        };
        for i in 0..CLOSED_RUNS_KEPT + 3 {
            s.put(closed(&format!("r-c{i:04}"), 1000 + i as u64, false)).unwrap();
        }
        s.put(closed("r-pending", 1, true)).unwrap();
        let mut gone = s.prune();
        gone.sort();
        assert_eq!(gone, ["r-c0000", "r-c0001", "r-c0002"]);
        assert!(gone.iter().all(|g| !dir.join(g).exists()));
        assert_eq!(s.list().len(), CLOSED_RUNS_KEPT + 2);
        assert!(s.get("r-aaa").is_some() && s.get("r-pending").is_some() && s.get("r-c0003").is_some());
        assert!(s.prune().is_empty());
        // Newest first.
        assert_eq!(s.list()[0].id, format!("r-c{:04}", CLOSED_RUNS_KEPT + 2));
    }

    /// §4.5: a restart interrupts what was working, keeps what waits for the user, retries a
    /// cleanup that failed and removes trees no run keeps; while runs are open, their project
    /// and providers cannot be deleted.
    #[test]
    fn restart_interrupts_working_runs_collects_orphans_and_guards_deletes() {
        let fx = fx("restart");
        let provider: Provider = serde_json::from_value(json!({
            "id": "", "name": "Local", "protocol": "openai", "base_url": "http://127.0.0.1:11434/v1", "auth": "bearer", "models": ["m1"], "local": true,
        }))
        .unwrap();
        let provider = fx.core.save_provider(provider).unwrap().provider;
        let req = request(&fx, "Add add().", &["implement"], true, None, json!([]));
        let made = |id: &str| {
            let stages = pipeline::resolve_stages(&req, &crate::roles::builtin(), &[(crate::providers::anthropic(&crate::providers::ModelTable::builtin()), true)]).unwrap();
            pipeline::new_run(id, &req, pipeline::build_spec(&req, stages, &fx.project, &[]), None, 0, now_ms())
        };
        let preparing = made("r-prep");
        let mut staged = made("r-stage");
        staged.spec.stages[0].provider = provider.id.clone();
        let (staged, _) = staged_run(&fx, staged);
        let mut waiting = made("r-wait");
        waiting.state = RunState::AwaitingDecision;
        let mut pending = made("r-pend");
        (pending.state, pending.cleanup_pending) = (RunState::Closed, true);
        fs::create_dir_all(fx.wts.join("r-pend").join("src")).unwrap();
        let mut done = made("r-done");
        done.state = RunState::Closed;
        for d in ["r-orphan", "r-orphan-v", "not-a-run"] {
            fs::create_dir_all(fx.wts.join(d)).unwrap();
        }
        // As the last session left them on disk.
        {
            let (mut store, _) = RunStore::open(&fx.data.join("runs"));
            for r in [&preparing, &staged, &waiting, &pending, &done] {
                store.put(r.clone()).unwrap();
            }
        }
        // The app starts again on the same data dir.
        let Fx { data, root, wts, host, env, core: first, ui, project, _tmp } = fx;
        core_gone(first);
        let cfg = CoreConfig {
            data_dir: data.clone(),
            node: "node-not-used".into(),
            adapters_dir: host.clone(),
            anthropic_base_url: Some("http://127.0.0.1:9".into()),
            worktrees_dir: Some(wts.clone()),
            data_dir_override: None,
        };
        let core = Core::start(cfg, Arc::new(|_| {})).unwrap();
        let fx = Fx { data, root, wts, host, env, core, ui, project, _tmp };
        let r = fx.core.run_snapshot("r-prep").unwrap();
        assert_eq!(r.state, RunState::NeedsYou { why: pipeline::Why::Interrupted, retry: Some(pipeline::Retry::Prepare) });
        let r = fx.core.run_snapshot("r-stage").unwrap();
        assert!(matches!(r.state, RunState::NeedsYou { why: pipeline::Why::Interrupted, .. }), "{:?}", r.state);
        assert_eq!(r.attempts[0].end, Some(EndReason::Interrupted));
        assert_eq!(fx.core.run_snapshot("r-wait").unwrap().state, RunState::AwaitingDecision);
        let r = wait(&fx, "r-pend", "the retried cleanup", |r| !r.cleanup_pending);
        assert_eq!(r.state, RunState::Closed);
        for (d, there) in [("r-orphan", false), ("r-orphan-v", false), ("r-pend", false), ("not-a-run", true), ("r-prep", false), ("r-stage", true)] {
            assert_eq!(fx.wts.join(d).exists(), there, "{d}");
        }
        let ev = audit(&fx.data);
        let interrupted: Vec<&str> = of_type(&ev, "run_interrupted").iter().filter_map(|e| e["run"].as_str()).collect();
        assert_eq!(interrupted.len(), 2);
        assert!(interrupted.contains(&"r-prep") && interrupted.contains(&"r-stage"));
        let collected = of_type(&ev, "worktrees_collected");
        assert_eq!(collected.len(), 1);
        assert_eq!(collected[0]["removed"], json!(["r-orphan", "r-orphan-v"]));
        // Open runs hold their project and their providers.
        assert!(fx.core.delete_project(&fx.project.id).unwrap_err().contains("流水线"));
        assert!(fx.core.delete_provider(&provider.id).unwrap_err().contains("流水线"));
        for id in ["r-prep", "r-stage", "r-wait"] {
            fx.core.run_action(id, RunAction::Discard).unwrap();
        }
        for id in ["r-prep", "r-stage", "r-wait"] {
            wait(&fx, id, "discarded", |r| r.state == RunState::Closed);
        }
        // Only r-stage had a stage, so only it leaves a handoff.
        assert_eq!(wait_handoff(&fx, "r-stage").handoff.unwrap().state, "discarded");
        assert!(handoff(&fx, "r-prep").is_none() && handoff(&fx, "r-wait").is_none());
        fx.core.delete_provider(&provider.id).unwrap();
        fx.core.delete_project(&fx.project.id).unwrap();
    }

    /// PL-4 after a restart: a stage the crash cut short is charged only when it may have reached
    /// a model, as the count the core kept beside its task says. With no host started there is
    /// nothing to charge; a host with no count beside it is not known and is charged its cap.
    #[test]
    fn a_restart_charges_a_cut_short_stage_only_when_it_may_have_reached_a_model() {
        let fx = fx("calls");
        let req = request(&fx, "Add add().", &["implement"], true, None, json!([]));
        let made = |id: &str| {
            let stages = pipeline::resolve_stages(&req, &crate::roles::builtin(), &[(crate::providers::anthropic(&crate::providers::ModelTable::builtin()), true)]).unwrap();
            pipeline::new_run(id, &req, pipeline::build_spec(&req, stages, &fx.project, &[]), None, 0, now_ms())
        };
        let (never, _) = staged_run(&fx, made("r-never"));
        let (zero, _) = staged_run(&fx, made("r-zero"));
        let (sent, _) = staged_run(&fx, made("r-sent"));
        let (unknown, _) = staged_run(&fx, made("r-unknown"));
        // As the last session left the task folders: no folder (it never started), a host whose
        // requests never went out, one that sent two, one with no count kept.
        let task_dir = |r: &Run| fx.data.join("tasks").join(&r.live_attempt().unwrap().task_id);
        for (r, count) in [(&zero, Some("0")), (&sent, Some("2")), (&unknown, None)] {
            let d = task_dir(r);
            fs::create_dir_all(&d).unwrap();
            fs::write(d.join("manifest.yaml"), "task: add\n").unwrap();
            if let Some(c) = count {
                fs::write(d.join(crate::MODEL_CALLS_FILE), c).unwrap();
            }
        }
        {
            let (mut store, _) = RunStore::open(&fx.data.join("runs"));
            for r in [&never, &zero, &sent, &unknown] {
                store.put(r.clone()).unwrap();
            }
        }
        let Fx { data, root, wts, host, env, core: first, ui, project, _tmp } = fx;
        core_gone(first);
        let cfg = CoreConfig {
            data_dir: data.clone(),
            node: "node-not-used".into(),
            adapters_dir: host.clone(),
            anthropic_base_url: Some("http://127.0.0.1:9".into()),
            worktrees_dir: Some(wts.clone()),
            data_dir_override: None,
        };
        let core = Core::start(cfg, Arc::new(|_| {})).unwrap();
        let fx = Fx { data, root, wts, host, env, core, ui, project, _tmp };
        let cap = StageKind::Implement.caps().1;
        for (id, charged) in [("r-never", 0.0), ("r-zero", 0.0), ("r-sent", cap), ("r-unknown", cap)] {
            let r = fx.core.run_snapshot(id).unwrap();
            assert!(matches!(r.state, RunState::NeedsYou { why: pipeline::Why::Interrupted, .. }), "{id}: {:?}", r.state);
            let a = &r.attempts[0];
            assert!((a.cost_usd - charged).abs() < 1e-9 && a.cost_estimated == (charged > 0.0), "{id}: {} {}", a.cost_usd, a.cost_estimated);
            assert!((r.spent_usd - charged).abs() < 1e-9, "{id}: {}", r.spent_usd);
        }
    }

    /// Where the child of `a_restart_charges_what_reached_a_model_through_the_gateway` finds its
    /// folders, and the port of the model service its runs' stages reach.
    const CRASH_CHILD_DIR: &str = "ADE_TEST_CRASH_CHILD_DIR";
    const CRASH_CHILD_PORT: &str = "ADE_TEST_CRASH_CHILD_PORT";

    /// The child of the test below: a core in a process of its own, so the test can cut it off as
    /// a crash does (its process killed). One run's stage sends a request through the core's
    /// gateway and a model service answers it; the other's never sends one. Without the folders
    /// its parent names it does nothing.
    #[test]
    #[ignore = "run by a_restart_charges_what_reached_a_model_through_the_gateway, in a process of its own"]
    fn crash_child() {
        let (Some(base), Ok(port)) = (std::env::var_os(CRASH_CHILD_DIR), std::env::var(CRASH_CHILD_PORT)) else { return };
        let base = PathBuf::from(base);
        let cfg = CoreConfig {
            data_dir: base.join("data"),
            node: "node".into(),
            adapters_dir: base.join("host"),
            anthropic_base_url: Some(format!("http://127.0.0.1:{port}")),
            worktrees_dir: Some(base.join("wts")),
            data_dir_override: None,
        };
        let core = Core::start(cfg, Arc::new(|_| {})).unwrap();
        // A random fake key (never a real one): the route to the fake service is installed.
        core.set_api_key(&format!("sk-ant-test-{}", random_hex(16))).unwrap();
        let project = core.save_project(Project { id: String::new(), name: "p".into(), root: base.join("proj"), created_ms: 0, checks: vec![], setup: None, runtime: None, turn_checks: None, stop_gate: Default::default(), gate_budget_s: None  }).unwrap();
        for goal in ["BILLED: add add().", "WAIT: add add()."] {
            let req: NewRun = serde_json::from_value(json!({
                "name": "add", "project": project.id, "goal": goal, "stages": [{ "kind": "implement" }], "checks": [], "budget_usd": 5.0, "unattended": true,
            }))
            .unwrap();
            core.start_run(req).unwrap();
        }
        loop {
            std::thread::sleep(Duration::from_secs(60));
        }
    }

    /// R-7, PL-4 end to end: the count a restart charges by is the one the core's own gateway
    /// kept. A stage's host sends one request through the gateway to a model service, which
    /// answers it; another stage's host never sends one. The app is cut off mid-turn (its process
    /// killed) and started again: the first stage is charged its cap, the second nothing.
    #[test]
    fn a_restart_charges_what_reached_a_model_through_the_gateway() {
        use std::io::{Read, Write};
        use std::sync::atomic::AtomicU32;
        need_node();
        let service = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = service.local_addr().unwrap().port();
        let served = Arc::new(AtomicU32::new(0));
        let counted = served.clone();
        std::thread::spawn(move || {
            for mut c in service.incoming().flatten() {
                let mut got = Vec::new();
                let mut buf = [0u8; 4096];
                // The head, then as many body bytes as it says.
                while !got.windows(4).any(|w| w == b"\r\n\r\n") {
                    match c.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => got.extend_from_slice(&buf[..n]),
                    }
                }
                let text = String::from_utf8_lossy(&got).to_string();
                let head_end = text.find("\r\n\r\n").map_or(text.len(), |i| i + 4);
                let len = text.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                while got.len() < head_end + len {
                    match c.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => got.extend_from_slice(&buf[..n]),
                    }
                }
                counted.fetch_add(1, Ordering::SeqCst);
                let body = r#"{"id":"msg_1","type":"message","role":"assistant","model":"m","content":[{"type":"text","text":"hi"}],"stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":5,"output_tokens":1}}"#;
                let _ = write!(c, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            }
        });
        let raw = std::env::temp_dir().join(format!("ade-runs-crash-{}", random_hex(4)));
        fs::create_dir_all(&raw).unwrap();
        let tmp = Tmp(raw.clone());
        let base = crate::manifest::strip_verbatim(&fs::canonicalize(&raw).unwrap());
        let (data, root, wts, host) = (base.join("data"), base.join("proj"), base.join("wts"), base.join("host"));
        for d in [&data, &root, &host] {
            fs::create_dir_all(d).unwrap();
        }
        let env = GitEnv::resolve(&data).unwrap_or_else(|e| panic!("git is required for the pipeline tests: {e}"));
        git(&env, &root, &["init", "-q"]);
        fs::write(root.join("README.md"), "# p\n").unwrap();
        git(&env, &root, &["add", "-A"]);
        git(&env, &root, &["commit", "-q", "-m", "init"]);
        crate::host::install_fake(&host, FAKE_HOST);
        /// The child app, killed however this test ends (its hosts end with it: their Jobs close).
        struct Killed(std::process::Child);
        impl Drop for Killed {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        let child = Killed(
            Command::new(std::env::current_exe().unwrap())
                .args(["runs::tests::crash_child", "--exact", "--ignored", "--test-threads=1"])
                .env(CRASH_CHILD_DIR, &base)
                .env(CRASH_CHILD_PORT, port.to_string())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
                .unwrap(),
        );
        // Both stages live: one answered (its count on disk is 1, written by the gateway's
        // sink), one waiting before any request (0).
        let logs = || -> Vec<(String, Value)> {
            fs::read_dir(host.join("claude-code"))
                .into_iter()
                .flatten()
                .flatten()
                .filter_map(|e| {
                    let name = e.file_name().to_string_lossy().into_owned();
                    let task = name.strip_prefix("log-")?.strip_suffix(".json")?.to_string();
                    Some((task, serde_json::from_slice::<Value>(&fs::read(e.path()).ok()?).ok()?))
                })
                .collect()
        };
        let count = |task: &str| fs::read_to_string(data.join("tasks").join(task).join(crate::MODEL_CALLS_FILE)).unwrap_or_default();
        let end = Instant::now() + Duration::from_secs(120);
        let (billed, waiting) = loop {
            let l = logs();
            let billed = l.iter().find(|(_, v)| v["billed"]["status"] == 200).map(|(t, _)| t.clone());
            let waiting = l.iter().find(|(_, v)| v["waiting"] == true && v["billed"].is_null()).map(|(t, _)| t.clone());
            if let (Some(b), Some(w)) = (&billed, &waiting) {
                if count(b) == "1" && count(w) == "0" {
                    break (b.clone(), w.clone());
                }
            }
            assert!(Instant::now() < end, "the child's stages did not get there: {l:?}");
            std::thread::sleep(Duration::from_millis(100));
        };
        drop(child);
        assert_eq!(served.load(Ordering::SeqCst), 1, "one request reached the model service");
        // The app starts again on the same folders.
        let cfg = CoreConfig {
            data_dir: data.clone(),
            node: "node-not-used".into(),
            adapters_dir: host.clone(),
            anthropic_base_url: Some(format!("http://127.0.0.1:{port}")),
            worktrees_dir: Some(wts.clone()),
            data_dir_override: None,
        };
        let core = Core::start(cfg, Arc::new(|_| {})).unwrap();
        let cap = StageKind::Implement.caps().1;
        for (task, charged) in [(&billed, cap), (&waiting, 0.0)] {
            let r = core.list_runs().into_iter().find(|r| r.attempts.first().is_some_and(|a| &a.task_id == task)).expect("the run of that stage");
            assert!(matches!(r.state, RunState::NeedsYou { why: pipeline::Why::Interrupted, .. }), "{task}: {:?}", r.state);
            let a = &r.attempts[0];
            assert!((a.cost_usd - charged).abs() < 1e-9 && a.cost_estimated == (charged > 0.0), "{task}: {} {}", a.cost_usd, a.cost_estimated);
            assert!((r.spent_usd - charged).abs() < 1e-9, "{task}: {}", r.spent_usd);
        }
        core_gone(core);
        drop(tmp);
    }

    /// Runs left Applying onto their base by a crash, then the user's own git moves the project's
    /// HEAD, then the app starts again: the runs as RecoverApply finds them.
    fn recover_after_a_head_move(fx: Fx, runs: Vec<Run>) -> (Fx, String) {
        fs::write(fx.root.join("NOTES.md"), "the user's own work\n").unwrap();
        git(&fx.env, &fx.root, &["add", "NOTES.md"]);
        git(&fx.env, &fx.root, &["commit", "-q", "-m", "meanwhile"]);
        let moved = git(&fx.env, &fx.root, &["rev-parse", "HEAD"]);
        let Fx { data, root, wts, host, env, core: first, ui, project, _tmp } = fx;
        core_gone(first);
        {
            let (mut store, _) = RunStore::open(&data.join("runs"));
            for r in runs {
                store.put(r).unwrap();
            }
        }
        let cfg = CoreConfig {
            data_dir: data.clone(),
            node: "node".into(),
            adapters_dir: host.clone(),
            anthropic_base_url: Some("http://127.0.0.1:9".into()),
            worktrees_dir: Some(wts.clone()),
            data_dir_override: None,
        };
        let core = Core::start(cfg, Arc::new(|_| {})).unwrap();
        (Fx { data, root, wts, host, env, core, ui, project, _tmp }, moved)
    }

    /// Runs that reached the decision, each with the goal given.
    fn decided_runs(fx: &Fx, goals: &[&str]) -> Vec<Run> {
        let ids: Vec<String> = goals.iter().map(|g| fx.core.start_run(request(fx, g, &["implement"], true, None, json!([]))).unwrap()[0].id.clone()).collect();
        ids.iter()
            .map(|id| {
                let r = wait(fx, id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
                assert_eq!(r.state, RunState::AwaitingDecision, "{id}: {:?}", r.issues);
                r
            })
            .collect()
    }

    /// A2-4: an apply a restart cut short is settled before anything new, and anything new goes
    /// only onto the commit the user decided on. Run a was cut short with its journal written and
    /// no file changed yet (as `apply_inner` orders it); run c before its journal. The user's git
    /// moved HEAD meanwhile: a is undone (here: nothing to undo, the journal goes) and, like c,
    /// refused with the sentence naming the commit; nothing reaches the project.
    #[test]
    fn a_recovered_apply_goes_again_only_onto_the_commit_decided_on() {
        let fx = fx("recover-head");
        need_node();
        let mut runs = decided_runs(&fx, &["HANDIN: add add().", "DUEL Add duel()."]);
        let (a, c) = (runs[0].id.clone(), runs[1].id.clone());
        for r in &mut runs {
            r.state = RunState::Applying;
            r.apply_onto = vec![r.wt.as_ref().unwrap().base.clone()];
        }
        let stage = fx.data.join("runs").join(&a).join("apply");
        fs::create_dir_all(stage.join("before")).unwrap();
        fs::create_dir_all(stage.join("work").join("src")).unwrap();
        let new = "module.exports = (a, b) => a + b;\n";
        fs::write(stage.join("work").join("src").join("add.js"), new).unwrap();
        let journal = json!({
            "root": fx.root.to_string_lossy(), "patch_sha256": runs[0].patch.as_ref().unwrap().sha256, "tmp": ".ade-apply-a2a2a2a2.tmp",
            "files": [{ "path": "src/add.js", "before": null, "after": sha256_hex(new.as_bytes()) }], "dirs": ["src"],
        });
        fs::write(stage.join("journal.json"), serde_json::to_vec_pretty(&journal).unwrap()).unwrap();
        let (fx, moved) = recover_after_a_head_move(fx, runs);
        for id in [&a, &c] {
            let r = wait(&fx, id, "the recovered apply", |r| r.state != RunState::Applying);
            let RunState::NeedsYou { why: pipeline::Why::ApplyFailed { error, damaged }, .. } = &r.state else { panic!("{id}: {:?} {:?}", r.state, r.outcome) };
            assert!(error.contains(&pipeline::short(&moved)) && error.contains("没有应用") && damaged.is_empty(), "{id}: {error}");
            assert!(r.outcome.is_none(), "{id}");
        }
        assert!(!fx.root.join("src").exists(), "nothing reached the project folder");
        assert!(!stage.exists(), "the journal was settled");
        assert_eq!(git(&fx.env, &fx.root, &["rev-parse", "HEAD"]), moved);
        let ev = audit(&fx.data);
        assert_eq!(of_type(&ev, "run_applied").iter().filter(|e| e["ok"] == false && e["recovered"] == true).count(), 2);
    }

    /// A2-5: an apply that finished before a restart could record it is recorded as applied, with
    /// the commit the project folder is at now, though the user's git moved HEAD in between: with
    /// its journal already gone (the patch is all there), or with it still on disk, finished.
    #[test]
    fn a_recovered_apply_that_had_finished_is_recorded_as_applied() {
        let fx = fx("recover-done");
        need_node();
        let mut runs = decided_runs(&fx, &["HANDIN: add add().", "DUEL Add duel()."]);
        let base = runs[0].wt.as_ref().unwrap().base.clone();
        for r in &mut runs {
            let dir = fx.data.join("runs").join(&r.id);
            let bytes = fs::read(dir.join("patch.diff")).unwrap();
            worktree::apply(&fx.env, &r.wt.as_ref().unwrap().common_dir, &fx.root, &bytes, &dir.join("apply")).unwrap();
            r.state = RunState::Applying;
            r.apply_onto = vec![base.clone()];
        }
        // The second one died after its last file, before its journal was dropped.
        let stage = fx.data.join("runs").join(&runs[1].id).join("apply");
        fs::create_dir_all(&stage).unwrap();
        let now = |rel: &str| sha256_hex(&fs::read(fx.root.join(rel)).unwrap());
        let journal = json!({
            "root": fx.root.to_string_lossy(), "patch_sha256": runs[1].patch.as_ref().unwrap().sha256, "tmp": ".ade-apply-done.tmp",
            "files": [{ "path": "src/duel.js", "before": null, "after": now("src/duel.js") }, { "path": "src/only-a.js", "before": null, "after": now("src/only-a.js") }],
            "dirs": [],
        });
        fs::write(stage.join("journal.json"), serde_json::to_vec_pretty(&journal).unwrap()).unwrap();
        let ids: Vec<String> = runs.iter().map(|r| r.id.clone()).collect();
        let (fx, moved) = recover_after_a_head_move(fx, runs);
        for id in &ids {
            let r = wait(&fx, id, "the recovered apply", |r| r.state != RunState::Applying);
            assert!(matches!(r.outcome, Some(Outcome::Applied { .. })), "{id}: {:?} {:?}", r.state, r.outcome);
        }
        assert!(!stage.exists(), "the finished journal was settled");
        let ev = audit(&fx.data);
        let applied: Vec<&Value> = of_type(&ev, "run_applied").into_iter().filter(|e| e["ok"] == true && e["recovered"] == true).collect();
        assert_eq!(applied.len(), 2, "{applied:?}");
        assert!(applied.iter().all(|e| e["project_head"] == json!(moved) && e["base"] == json!(base)), "{applied:?}");
        assert!(fx.root.join("src").join("add.js").is_file() && fx.root.join("src").join("duel.js").is_file());
    }

    /// GP-11: what each path rule matches in the project now, as the role and phase editors show
    /// it (zero is a warning there), and the sentence for a rule that cannot be used.
    #[test]
    fn path_rules_are_counted_against_the_projects_files() {
        let fx = fx("rules");
        for f in ["src/auth/login.ts", "src/auth/logout.ts", "src/billing/pay.ts", "docs/a.md"] {
            let p = fx.root.join(f);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, "x\n").unwrap();
        }
        git(&fx.env, &fx.root, &["add", "-A"]);
        git(&fx.env, &fx.root, &["commit", "-q", "-m", "files"]);
        let rules = ["src/auth/**", "secrets/", "**/*.ts", "src/{auth,billing}/**", "./docs/**", "SRC/Auth/*.TS"];
        let got = fx.core.rule_matches(&fx.project.id, rules.iter().map(|r| r.to_string()).collect()).unwrap();
        assert_eq!(got.iter().map(|m| m.files).collect::<Vec<_>>(), [Some(2), Some(0), Some(3), None, Some(1), Some(2)]);
        assert_eq!(got.iter().map(|m| m.rule.as_str()).collect::<Vec<_>>(), rules);
        assert!(got[3].error.as_deref().is_some_and(|e| e.contains("不支持的写法")), "{:?}", got[3]);
        assert!(got.iter().enumerate().all(|(i, m)| m.error.is_some() == (i == 3)));
        assert!(fx.core.rule_matches(&fx.project.id, vec!["x".into(); RULES_COUNTED_MAX + 1]).is_err());
        assert!(fx.core.rule_matches("pj-none", vec!["x".into()]).unwrap_err().contains("找不到这个项目"));
    }

    /// R-4, A2-3, W9: the counts are of the paths the policy matches. A project in a subfolder of
    /// its repository counts its own paths, relative to it (the repository's form of the same
    /// path matches nothing there, as the policy says); untracked files count; what git ignores is
    /// counted apart, a folder it ignores whole once when a file in it matches, so a rule for
    /// local secrets is not zero, and one that matches nothing there is.
    #[test]
    fn path_rules_count_the_projects_own_paths_and_what_git_ignores() {
        let fx = fx("rules-sub");
        for (f, text) in [
            ("backend/src/secrets/key.txt", "k\n"),
            ("backend/src/a.ts", "a\n"),
            ("backend/config/app.json", "{}\n"),
            ("backend/config/local.json", "{}\n"),
            ("backend/secrets/prod.pem", "pem\n"),
            ("backend/new.ts", "n\n"),
            (".gitignore", "secrets/\nlocal.json\n"),
        ] {
            let p = fx.root.join(f);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, text).unwrap();
        }
        for f in [".gitignore", "backend/src/secrets/key.txt", "backend/src/a.ts", "backend/config/app.json"] {
            git(&fx.env, &fx.root, &["add", "-f", f]);
        }
        git(&fx.env, &fx.root, &["commit", "-q", "-m", "backend"]);
        let project = Project { id: String::new(), name: "backend".into(), root: fx.root.join("backend"), created_ms: 0, checks: vec![], setup: None, runtime: None, turn_checks: None, stop_gate: Default::default(), gate_budget_s: None  };
        let project = fx.core.save_project(project).unwrap();
        // The last two could reach into the ignored folder secrets/ but match no file in it: they
        // count nothing there (fix round 4; they used to count the folder).
        let rules = ["src/secrets/**", "backend/src/secrets/**", "new.ts", "secrets/**", "**/*.pem", "config/local.json", "config/*.json", "README.md", "src/{a,b}/**", "secrets/*.key", "**/*.key"];
        let got = fx.core.rule_matches(&project.id, rules.iter().map(|r| r.to_string()).collect()).unwrap();
        let counts: Vec<(Option<u32>, Option<u32>)> = got.iter().map(|m| (m.files, m.ignored)).collect();
        assert_eq!(
            counts,
            [
                (Some(1), Some(0)),
                (Some(0), Some(0)),
                (Some(1), Some(0)),
                (Some(0), Some(1)),
                (Some(0), Some(1)),
                (Some(0), Some(1)),
                (Some(1), Some(1)),
                (Some(0), Some(0)),
                (None, None),
                (Some(0), Some(0)),
                (Some(0), Some(0)),
            ],
            "{got:?}"
        );
        assert!(got[8].error.is_some());
        assert!(got.iter().all(|m| !m.scan_capped), "{got:?}");
        // As the policy decides a write there: the project's own form protects, the repository's
        // does not; the counts above say the same.
        let mut role = crate::roles::builtin().into_iter().find(|r| r.id == "implementer").unwrap();
        let req = NewTask {
            name: "t".into(), project: Some(project.id.clone()), worktree: String::new(), role: Some("implementer".into()), item: None, prompt: "x".into(),
            allow_hosts: vec![], provider: None, model: None, auto_edit: true, allow_web: false, max_spend_usd: None, max_turns: None,
            controls: ControlsReq::default(), auth: None, runtime: None, scaffold: false,
        };
        let target = project.root.join("src").join("secrets").join("key.txt");
        for (rule, asks) in [("src/secrets/**", true), ("backend/src/secrets/**", false)] {
            role.protect = vec![rule.to_string()];
            let m = build_manifest(&role, None, &req, &project, "anthropic", "m", None, &ModelCaps::unknown("m"), RouteClass::First, &crate::controls::RuntimeControls::all());
            let d = policy::decide(&m, &policy::claude("Write", json!({ "file_path": target.to_string_lossy(), "content": "y" })));
            assert_eq!(matches!(d, Decision::Ask(_)), asks, "{rule}: {d:?}");
        }
    }

    /// The patch lands only on the commit the user decided on. The project folder was at the
    /// run's base when Apply was clicked; before the apply got the repository lock, the user's
    /// own git moved it: nothing is applied, and the refusal names the commit. Confirmed by name,
    /// the same patch goes.
    #[test]
    fn an_apply_lands_only_on_the_commit_the_user_decided_on() {
        let fx = fx("onto");
        need_node();
        let id = fx.core.start_run(request(&fx, "Add an add() function in src/add.js.", &["implement"], true, None, json!([]))).unwrap()[0].id.clone();
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        // Step 6 (§4.2, Gatekeeper after M6.6 item 11): a plain task of the project folder that has ended (an apply waits for
        // running ones to stop), whose later checks (「现在检查」, a lane still running) the apply's writes would reach: it
        // records the apply as another writer of its folder (`foreign`) once the apply writes, not when one is refused.
        let plain = fx
            .core
            .create_task(NewTask {
                name: "t".into(), project: Some(fx.project.id.clone()), worktree: String::new(), role: None, item: None, prompt: "WAIT".into(), allow_hosts: vec![],
                provider: None, model: None, auto_edit: true, allow_web: false, max_spend_usd: None, max_turns: None, controls: ControlsReq::default(), auth: None,
                runtime: None, scaffold: false,
            })
            .unwrap()
            .id;
        fx.core.stop_task(&plain).unwrap();
        let live = || matches!(fx.core.tasks.lock().unwrap().get(&plain).unwrap().state.lock().unwrap().as_str(), "starting" | "running" | "stopping");
        let end = Instant::now() + Duration::from_secs(30);
        while live() {
            assert!(Instant::now() < end, "the plain task ends");
            std::thread::sleep(Duration::from_millis(50));
        }
        let foreign = || fx.core.tasks.lock().unwrap().get(&plain).unwrap().ev.lock().unwrap().foreign.clone();
        let patch = r.patch.clone().unwrap();
        let ack: Vec<String> = patch.flags.iter().map(|f| f.path.clone()).collect();
        let lock = fx.core.repo_lock(&fx.project.id);
        let held = hold(&lock);
        fx.core.run_action(&id, RunAction::Apply { patch_sha256: patch.sha256.clone(), force: false, confirm_taint: false, ack: ack.clone() }).unwrap();
        fs::write(fx.root.join("NOTES.md"), "the user's own work\n").unwrap();
        git(&fx.env, &fx.root, &["add", "NOTES.md"]);
        git(&fx.env, &fx.root, &["commit", "-q", "-m", "meanwhile"]);
        let moved = git(&fx.env, &fx.root, &["rev-parse", "HEAD"]);
        drop(held);
        let r = wait(&fx, &id, "the apply", |r| r.state != RunState::Applying);
        let refused = matches!(&r.state, RunState::NeedsYou { why: pipeline::Why::ApplyFailed { error, damaged }, .. } if error.contains(&moved[..7]) && damaged.is_empty());
        assert!(refused, "{:?}", r.state);
        assert!(!fx.root.join("src").join("add.js").exists(), "nothing landed on a commit nobody looked at");
        assert!(foreign().is_empty(), "a refused apply wrote nothing");
        let mut ack = ack;
        ack.push(head_ack(&moved));
        fx.core.run_action(&id, RunAction::Apply { patch_sha256: patch.sha256, force: false, confirm_taint: false, ack }).unwrap();
        let r = wait(&fx, &id, "applied", |r| r.state == RunState::Closed);
        assert!(matches!(r.outcome, Some(Outcome::Applied { files: 1, .. })), "{:?}", r.outcome);
        assert_eq!(read(&fx.root, "src/add.js"), "module.exports = (a, b) => a + b;\n");
        assert_eq!(foreign(), BTreeSet::from([FOREIGN_APPLY.to_string()]));
    }

    /// T4: a stage whose host cannot be put in its Job does not start (nothing would end what the
    /// stage starts when it ends). That is a failed start the user can retry, audited, and no
    /// money is charged for it.
    #[test]
    fn a_stage_whose_host_gets_no_job_does_not_start_and_can_be_retried() {
        let fx = fx("nojob");
        need_node();
        let host = fx.host.clone();
        crate::JOB_REFUSED_FOR.lock().unwrap().push(host.clone());
        let id = fx.core.start_run(request(&fx, "Add an add() function in src/add.js.", &["implement"], true, None, json!([]))).unwrap()[0].id.clone();
        let r = wait(&fx, &id, "the failed start", |r| matches!(r.state, RunState::NeedsYou { .. } | RunState::AwaitingDecision | RunState::Closed));
        crate::JOB_REFUSED_FOR.lock().unwrap().retain(|p| *p != host);
        let refused = matches!(&r.state, RunState::NeedsYou { why: pipeline::Why::StartFailed { error }, retry: Some(pipeline::Retry::Stage { idx: 0 }) } if error.contains("作业对象"));
        assert!(refused, "{:?}", r.state);
        assert_eq!((r.attempts[0].end, r.attempts[0].cost_usd, r.spent_usd), (Some(EndReason::StartFailed), 0.0, 0.0));
        assert_eq!(of_type(&audit(&fx.data), "task_job_failed").len(), 1);
        fx.core.run_action(&id, RunAction::Resume { extra_usd: None }).unwrap();
        let r = wait(&fx, &id, "the decision", |r| r.attempts.len() > 1 && matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?} {:?}", r.state, r.issues);
    }

    /// A stage whose task id is already in use does not start; that is no breach of its role,
    /// so the run can be resumed: the new attempt gets a new id and its stage starts (T11).
    #[test]
    fn a_taken_task_id_fails_the_start_and_can_be_retried() {
        let fx = fx("taken");
        need_node();
        let req = request(&fx, "Add add().", &["implement"], true, None, json!([]));
        let stages = pipeline::resolve_stages(&req, &crate::roles::builtin(), &[(crate::providers::anthropic(&crate::providers::ModelTable::builtin()), true)]).unwrap();
        let run = pipeline::new_run("r-taken", &req, pipeline::build_spec(&req, stages, &fx.project, &[]), None, 0, now_ms());
        // A real tree of the project: the retry really starts its stage there.
        let facts = worktree::inspect(&fx.env, &fx.root, &fx.wts, true).unwrap();
        let wt = worktree::create(&fx.env, &facts.common, &fx.root, &fx.wts, "r-taken", &facts.head, true).unwrap();
        let (run, _) = pipeline::step(&run, Event::WorktreeCreated { wt }, 1).unwrap();
        let prepared = pipeline::Prepared { ignored_dirs: vec![], baseline: vec![] };
        let (run, effects) = pipeline::step(&run, Event::Prepared { epoch: run.epoch, result: Ok(prepared) }, 2).unwrap();
        let start = effects.into_iter().find(|e| matches!(e, Effect::StartStage { .. })).expect("a StartStage effect");
        let Effect::StartStage { task, .. } = &start else { unreachable!() };
        let taken = task.clone();
        fs::create_dir_all(fx.data.join("tasks").join(&taken)).unwrap();
        fx.core.runs.lock().unwrap().put(run.clone()).unwrap();
        assert!(!fx.core.effect(&run, start.clone()));
        let r = fx.core.run_snapshot("r-taken").unwrap();
        let retry = Some(pipeline::Retry::Stage { idx: 0 });
        assert!(matches!(&r.state, RunState::NeedsYou { why: pipeline::Why::StartFailed { .. }, retry: x } if *x == retry), "{:?}", r.state);
        assert_eq!((r.attempts[0].end, r.attempts[0].exit.as_deref()), (Some(EndReason::StartFailed), Some("failed")));
        assert!(fx.core.list_tasks().is_empty());
        let ev = audit(&fx.data);
        assert!(of_type(&ev, "invariant_violation").is_empty() && of_type(&ev, "stage_started").is_empty());
        // The retry: a new attempt under a new id, and this time the stage runs to its end.
        fx.core.run_action("r-taken", RunAction::Resume { extra_usd: None }).unwrap();
        let r = wait(&fx, "r-taken", "the retried stage", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        assert_eq!(r.attempts.len(), 2);
        let again = &r.attempts[1];
        assert!(again.task_id != taken && again.end == Some(EndReason::Submitted), "{again:?}");
        let ev = audit(&fx.data);
        let started: Vec<&Value> = of_type(&ev, "stage_started");
        assert_eq!((started.len(), &started[0]["task_id"], &started[0]["attempt"]), (1, &json!(again.task_id), &json!(again.n)));
        fx.core.run_action("r-taken", RunAction::Discard).unwrap();
        wait(&fx, "r-taken", "discarded", |r| r.state == RunState::Closed);
    }

    /// The handoff packet (§11): the text kept when a stage starts is shown only while it is
    /// byte for byte what the run recorded the sha256 of.
    #[test]
    fn stage_inputs_are_kept_and_shown_only_while_they_match() {
        let fx = fx("inputs");
        let req = request(&fx, "Add add().", &["implement"], true, None, json!([]));
        let stages = pipeline::resolve_stages(&req, &crate::roles::builtin(), &[(crate::providers::anthropic(&crate::providers::ModelTable::builtin()), true)]).unwrap();
        let run = pipeline::new_run("r-inputs", &req, pipeline::build_spec(&req, stages, &fx.project, &[]), None, 0, now_ms());
        let (run, start) = staged_run(&fx, run);
        let Effect::StartStage { attempt, inputs, .. } = &start else { unreachable!() };
        fx.core.runs.lock().unwrap().put(run.clone()).unwrap();
        // Not kept: the sha256 alone.
        let iv = fx.core.run_inputs("r-inputs", *attempt).unwrap();
        assert_eq!((iv.text, iv.sha256.as_str()), (None, run.attempts[0].inputs_sha256.as_str()));
        fx.core.keep_inputs("r-inputs", *attempt, inputs).unwrap();
        let iv = fx.core.run_inputs("r-inputs", *attempt).unwrap();
        assert!(inputs.starts_with("<stage_inputs") && iv.text.as_deref() == Some(inputs.as_str()));
        assert!(!fx.data.join("runs").join("r-inputs").join(format!("inputs-{attempt}.txt.tmp")).exists());
        // Bytes that are not the ones the stage got are refused, not shown.
        let path = fx.data.join("runs").join("r-inputs").join(format!("inputs-{attempt}.txt"));
        fs::write(&path, format!("{inputs} ")).unwrap();
        assert!(fx.core.run_inputs("r-inputs", *attempt).unwrap_err().contains("sha256"));
        assert!(fx.core.run_inputs("r-inputs", attempt + 1).is_err() && fx.core.run_inputs("r-nope", 1).is_err());
    }

    /// CONF-16: the composer's preview does not wait behind a scan of another run: it says the
    /// repository is busy and leaves the base out; starting the run waits and checks it all.
    #[test]
    fn the_preview_does_not_wait_for_a_busy_repository() {
        let fx = fx("busy");
        let req = request(&fx, "Add add().", &["implement"], true, None, json!(null));
        // Another thread holds the repository, as a scan of another run would, for a while.
        let lock = fx.core.repo_lock(&fx.project.id);
        let busy = READ_LOCK_WAIT * 2 + Duration::from_secs(1);
        let (tx, rx) = std::sync::mpsc::channel();
        let holder = std::thread::spawn(move || {
            let _g = hold(&lock);
            tx.send(Instant::now()).unwrap();
            std::thread::sleep(busy);
        });
        let since = rx.recv().unwrap();
        let t0 = Instant::now();
        let pf = fx.core.preflight_run(&req);
        assert!(t0.elapsed() < READ_LOCK_WAIT + Duration::from_secs(3), "{:?}", t0.elapsed());
        assert!(pf.ok && pf.base.is_none(), "{:?}", pf.errors);
        assert!(pf.warnings.iter().any(|w| w.contains("正被另一次运行使用")), "{:?}", pf.warnings);
        // Starting waits for the lock instead, then checks the base.
        let started = fx.core.start_run(req.clone()).unwrap();
        assert!(since.elapsed() >= busy, "start waited for the lock: {:?}", since.elapsed());
        holder.join().unwrap();
        assert_eq!(started.len(), 1);
        let pf = fx.core.preflight_run(&req);
        assert!(pf.base.is_some() && !pf.warnings.iter().any(|w| w.contains("正被另一次运行使用")), "{:?}", pf.warnings);
        fx.core.run_action(&started[0].id, RunAction::Discard).unwrap();
        wait(&fx, &started[0].id, "closed", |r| r.state == RunState::Closed);
    }

    /// Preflight runs the real policy on the manifest each stage would get.
    #[test]
    fn preflight_shows_the_base_and_what_each_stage_may_do() {
        let fx = fx("preflight");
        let req = request(&fx, "Add add().", &["implement", "review"], true, None, json!(null));
        let pf = fx.core.preflight_run(&req);
        assert!(pf.ok, "{:?}", pf.errors);
        let head = git(&fx.env, &fx.root, &["rev-parse", "HEAD"]);
        let base = pf.base.as_ref().unwrap();
        assert_eq!((base.commit.as_str(), base.short.as_str(), base.dirty), (head.as_str(), &head[..7], 0));
        assert!(base.branch.is_some());
        assert_eq!(pf.lanes.len(), 1);
        let (imp, rev) = (&pf.lanes[0][0], &pf.lanes[0][1]);
        assert_eq!((imp.kind, imp.role.as_str(), rev.kind, rev.role.as_str()), (StageKind::Implement, "implementer", StageKind::Review, "reviewer"));
        // Unattended: what would ask is refused without asking.
        let network = vec!["registry.npmjs.org".to_string()];
        assert_eq!(imp.duties, Duties { edit_impl: Duty::Yes, edit_tests: Duty::AutoDeny, shell: Duty::AutoDeny, web: Duty::No, network });
        assert_eq!(rev.duties, Duties { edit_impl: Duty::No, edit_tests: Duty::No, shell: Duty::No, web: Duty::No, network: vec![] });
        // These tests point Anthropic at a loopback address: that is where the code would go.
        // SM-8: a local service is named with its port (the fixture's service listens on 127.0.0.1:9).
        assert_eq!((rev.other_vendor, rev.host.as_str(), rev.third_party), (Some(false), "127.0.0.1:9", false));
        assert!(pf.warnings.iter().any(|w| w.contains("同一家")), "{:?}", pf.warnings);
        // Checks default to the project's, without the setup one, as guards.
        let checks: Vec<(&str, bool, bool)> = pf.checks.iter().map(|c| (c.id.as_str(), c.must_pass, c.locked)).collect();
        assert_eq!(checks, [("has-add", false, false)]);
        // Attended: the same calls ask.
        let pf = fx.core.preflight_run(&request(&fx, "Add add().", &["implement"], false, None, json!(null)));
        assert_eq!((pf.lanes[0][0].duties.edit_tests, pf.lanes[0][0].duties.shell), (Duty::Ask, Duty::Ask));
        // An uncommitted change is shown; a folder that is not a repository is refused.
        fs::write(fx.root.join("README.md"), "# changed\n").unwrap();
        let pf = fx.core.preflight_run(&req);
        assert_eq!(pf.base.as_ref().unwrap().dirty, 1);
        assert!(pf.warnings.iter().any(|w| w.contains("未提交")), "{:?}", pf.warnings);
        let plain = fx.root.parent().unwrap().join("plain");
        fs::create_dir_all(&plain).unwrap();
        let other = fx.core.save_project(Project { id: String::new(), name: "q".into(), root: plain, created_ms: 0, checks: vec![], setup: None, runtime: None, turn_checks: None, stop_gate: Default::default(), gate_budget_s: None  }).unwrap();
        let pf = fx.core.preflight_run(&NewRun { project: other.id.clone(), ..req.clone() });
        assert!(!pf.ok && pf.base.is_none() && pf.errors.iter().any(|e| e.contains("git")), "{:?}", pf.errors);
        let e = fx.core.start_run(NewRun { project: other.id, ..req }).unwrap_err();
        assert!(e.contains("git"), "{e}");
        assert_eq!(of_type(&audit(&fx.data), "run_refused").len(), 1);
        assert!(fx.core.list_runs().is_empty());
    }

    /// C2 (runtime-spec §8.3, D18): a stage whose runtime cannot run one at all (its gate does not see every call before
    /// it runs) refuses the run at preflight, before anything of it starts, with the words the stage would get at its
    /// start; the runtime's status says the same (`RuntimeStatus.fit`).
    #[test]
    fn preflight_refuses_a_stage_its_runtime_cannot_run() {
        let fx = fx("unfit");
        let req = request(&fx, "Add add().", &["implement"], true, None, json!(null));
        assert!(fx.core.preflight_run(&req).ok);
        // Claude Code, as a user's entry that only asks about calls the runtime did not decide itself (the kit measured it so).
        let mut v: Value = serde_json::from_str(crate::runtimes::BUILTIN[0].1).unwrap();
        v["overrides"] = json!(crate::runtimes::HOST_RUNTIME);
        v["capabilities"]["gate"] = json!({ "phases": ["ask"], "pre_can_wait": true, "coverage": { "*": "ask" }, "switch_off": [], "contain": [] });
        v["agent"]["compat"]["tested"][0]["coverage"] = json!({ "*": "ask" });
        let dir = fx.data.join(crate::runtimes::RUNTIMES_DIR);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("partial.json"), v.to_string()).unwrap();
        fx.core.reload_registry();
        let want = crate::msg!("runtime.stage_needs_full", runtime = crate::runtimes::HOST_RUNTIME);
        let status = fx.core.list_runtimes().into_iter().find(|s| s.id == crate::runtimes::HOST_RUNTIME).unwrap();
        assert_eq!(status.fit.stage.as_ref(), Some(&want));
        let pf = fx.core.preflight_run(&req);
        assert!(!pf.ok && pf.errors.contains(&want.to_string()), "{:?}", pf.errors);
        assert!(fx.core.start_run(req).is_err());
        assert!(fx.core.list_runs().is_empty(), "nothing of it started");
    }

    /// The whole path: prepare with setup and a baseline, an unattended implementer that also
    /// changes what it may not, the core's checks, a reviewer, the clean room, the decision, the
    /// apply into the project folder, cleanup, the work item and the handoff.
    #[test]
    fn a_run_goes_from_prepare_to_applied() {
        let fx = fx("flow");
        need_node();
        let plan: Plan = serde_json::from_value(json!({ "phases": [{ "id": "ph-1", "name": "一", "start": "2026-12-01", "end": "2027-01-31",
            "items": [{ "id": "it-1", "title": "add", "start": "2026-12-01", "end": "2026-12-31", "checks": ["has-add"] }] }] }))
        .unwrap();
        fx.core.save_plan(&fx.project.id, Some(plan)).unwrap();
        let req = request(&fx, "Add an add() function in src/add.js.", &["implement", "review"], true, Some("it-1"), json!([{ "id": "has-add", "must_pass": false }]));
        // The item's check must pass: not as a guard.
        assert!(!fx.core.preflight_run(&req).ok);
        let req = NewRun { checks: Some(serde_json::from_value(json!([{ "id": "has-add", "must_pass": true }])).unwrap()), ..req };
        let pf = fx.core.preflight_run(&req);
        assert!(pf.ok, "{:?}", pf.errors);
        let checks: Vec<(&str, bool, bool)> = pf.checks.iter().map(|c| (c.id.as_str(), c.must_pass, c.locked)).collect();
        assert_eq!(checks, [("has-add", true, true)]);
        let made = fx.core.start_run(req.clone()).unwrap();
        assert_eq!(made.len(), 1);
        let id = made[0].id.clone();
        assert!(valid_run_id(&id));
        // One open run per item.
        assert!(fx.core.start_run(req).unwrap_err().contains("工作项"));
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let wt = r.wt.clone().unwrap();
        assert_eq!(wt.path, fx.wts.join(&id));
        assert_eq!(r.baseline.iter().map(|c| (c.run.id.as_str(), c.run.ok)).collect::<Vec<_>>(), [("has-add", false)]);

        // The implementer: its own file kept; the protected file it was refused, and the ignore
        // file it made, put back by the core.
        let (a1, a2) = (&r.attempts[0], &r.attempts[1]);
        assert_eq!((a1.kind, a1.end, a1.exit.as_deref()), (StageKind::Implement, Some(EndReason::Submitted), Some("ended")));
        assert_eq!(a1.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["src/add.js"]);
        let mut reverted = a1.reverted.clone();
        reverted.sort();
        assert_eq!(reverted, [".gitignore", "package.json"]);
        assert_eq!(a1.auto_denied.iter().map(|d| (d.target.as_str(), d.by.as_str())).collect::<Vec<_>>(), [("package.json", "unattended")]);
        assert_eq!(a1.denied, 1, "the write after submitting");
        assert!(a1.commit_after.is_some() && a1.turns == Some(2));
        // The attempt's place in the custody ledger is its stage_ended line, by that line's hash.
        for a in [a1, &r.attempts[1]] {
            let lines = audit_lines(&fx.data);
            let ended = lines.iter().find(|l| l["event"]["type"] == "stage_ended" && l["event"]["task_id"] == json!(a.task_id)).expect("a stage_ended line");
            assert_eq!(a.audit_head.as_deref(), ended["hash"].as_str(), "attempt {}", a.n);
        }
        let log1 = host_log(&fx, &a1.task_id);
        assert_eq!(log1["stage"]["kind"], "implement");
        // The allowed hosts and the stage's block reach the model in the core's system text (prompt.rs).
        assert!(log1["system"].as_str().is_some_and(|b| b.contains("(allowed hosts: registry.npmjs.org)")), "{}", log1["system"]);
        assert!(log1["system"].as_str().is_some_and(|b| b.contains("<pipeline_stage>")), "{}", log1["system"]);
        assert_eq!((&log1["write"]["verdict"], &log1["protected"]["verdict"]), (&json!("allow"), &json!("deny")));
        assert_eq!(log1["inputs"]["ok"], true);
        let view = log1["view"]["text"].as_str().unwrap_or("");
        assert!(view.contains("src/add.js") && view.contains("package.json") && view.contains("the run's base commit"), "{view}");
        assert_eq!(log1["wrong"]["ok"], false);
        assert_eq!((&log1["submit"]["ok"], log1["submit"]["text"].as_str()), (&json!(true), Some(SUBMITTED)));
        // Sealed after submitting: no writes, no more tools.
        assert_eq!((&log1["after"]["verdict"], &log1["late"]["ok"]), (&json!("deny"), &json!(false)));

        // The reviewer: read-only, saw the implementer's tree, anchored what it could.
        assert_eq!((a2.kind, a2.end, a2.denied), (StageKind::Review, Some(EndReason::Submitted), 1));
        assert_eq!(Some(&a2.commit_before), a1.commit_after.as_ref());
        let log2 = host_log(&fx, &a2.task_id);
        assert_eq!((&log2["early"]["ok"], &log2["inputs"]["ok"]), (&json!(false), &json!(true)));
        assert!(log2["early"]["text"].as_str().is_some_and(|t| t.contains("stage_inputs")), "{}", log2["early"]);
        assert!(log2["view"]["text"].as_str().is_some_and(|t| t.starts_with("No changes")), "{}", log2["view"]);
        assert!(log2["base"]["text"].as_str().is_some_and(|t| t.contains("a + b")), "{}", log2["base"]);
        assert!(log2["system"].as_str().is_some_and(|b| b.contains("(allowed hosts: (none))")), "{}", log2["system"]);
        // What each stage was handed, as the UI shows it: the very text it read, by its sha256.
        for (a, log) in [(a1, &log1), (a2, &log2)] {
            let iv = fx.core.run_inputs(&id, a.n).unwrap();
            assert_eq!((iv.text.as_deref(), iv.sha256.as_str()), (log["inputs"]["text"].as_str(), a.inputs_sha256.as_str()));
            assert_eq!(iv.ids, a.inputs);
        }
        let Some(Body::Review { verdict, findings }) = a2.artifact.as_ref().map(|x| &x.body) else { panic!("no review") };
        assert_eq!(*verdict, Verdict::Approve);
        assert_eq!(findings.iter().map(|f| (f.id.as_str(), f.anchored)).collect::<Vec<_>>(), [("F1.1", true), ("F1.2", false)]);

        // The core's checks: in the tree after the implementer, then in a clean room.
        let v = r.verifies.last().unwrap();
        assert!(v.clean_room && v.ok && v.setup_ok == Some(true) && v.commit == wt.head, "{v:?}");
        assert!(r.verifies.iter().any(|v| !v.clean_room && v.ok));
        assert!(!fx.wts.join(format!("{id}-v")).exists());
        let patch = r.patch.clone().unwrap();
        assert_eq!(patch.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["src/add.js"]);
        let pv = fx.core.run_patch(&id).unwrap();
        assert!(pv.diff.contains("a + b") && !pv.truncated && pv.info == patch);
        let ch = fx.core.run_changes(&id, ChangeScope::Run).unwrap();
        assert_eq!(ch.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["src/add.js"]);
        assert!(fx.core.run_changes(&id, ChangeScope::Attempt { n: a2.n }).unwrap().files.is_empty());
        let tasks = fx.core.list_tasks();
        assert_eq!(tasks.len(), 2);
        assert!(tasks.iter().all(|t| t.state == "ended" && t.stage.as_ref().is_some_and(|s| s.run == id)), "{tasks:?}");

        // The decision: the environment first (the bytes reviewed), then the apply.
        let ack: Vec<String> = patch.flags.iter().map(|f| f.path.clone()).collect();
        let stale = RunAction::Apply { patch_sha256: "0".repeat(64), force: false, confirm_taint: false, ack: ack.clone() };
        assert!(fx.core.run_action(&id, stale).unwrap_err().contains("改动刚刚变了"));
        // GW-17: the project folder left the run's base meanwhile (the user committed something
        // of their own). Apply names both commits and waits until that commit is confirmed.
        assert_eq!(pv.project_head.as_deref(), Some(wt.base.as_str()));
        fs::write(fx.root.join("NOTES.md"), "the user's own work\n").unwrap();
        git(&fx.env, &fx.root, &["add", "NOTES.md"]);
        git(&fx.env, &fx.root, &["commit", "-q", "-m", "meanwhile"]);
        let moved_to = git(&fx.env, &fx.root, &["rev-parse", "HEAD"]);
        assert_eq!(fx.core.run_patch(&id).unwrap().project_head.as_deref(), Some(moved_to.as_str()));
        let e = fx.core.run_action(&id, RunAction::Apply { patch_sha256: patch.sha256.clone(), force: false, confirm_taint: false, ack: ack.clone() }).unwrap_err();
        assert!(e.contains(&moved_to[..7]) && e.contains(&wt.base[..7]), "{e}");
        let mut ack = ack;
        ack.push(head_ack(&moved_to));
        fx.core.run_action(&id, RunAction::Apply { patch_sha256: patch.sha256.clone(), force: false, confirm_taint: false, ack }).unwrap();
        let r = wait(&fx, &id, "closed", |r| r.state == RunState::Closed);
        assert!(matches!(r.outcome, Some(Outcome::Applied { files: 1, .. })), "{:?}", r.outcome);
        assert!(!r.cleanup_pending);
        assert_eq!(read(&fx.root, "src/add.js"), "module.exports = (a, b) => a + b;\n");
        assert_eq!(read(&fx.root, "package.json"), "{ \"name\": \"p\" }\n");
        assert!(!fx.root.join(".gitignore").exists());
        assert!(!wt.path.exists() && !fx.data.join("runs").join(&id).join("scan.index").exists());
        assert!(!Git::discover(&fx.env, &fx.root).ok(&["rev-parse", "--verify", "-q", &format!("refs/ade/{id}")]));
        let h = wait_handoff(&fx, &id).handoff.unwrap();
        assert_eq!((h.state.as_str(), h.role.as_deref(), h.files.clone()), ("applied", Some("pipeline"), vec!["src/add.js".to_string()]));
        // CONF-11: the implementer's words apart from the core's facts, waiting for the user.
        assert_eq!((h.summary.as_str(), h.confirmed), ("Added add().", false));
        assert!(h.facts.as_deref().is_some_and(|f| f.starts_with("review approve by Anthropic, model ")), "{:?}", h.facts);
        assert_eq!(h.checks.iter().map(|c| (c.id.as_str(), c.ok)).collect::<Vec<_>>(), [("has-add", true)]);
        assert_eq!(h.denied, 3);
        let plan = fx.core.list_plans().into_iter().find(|p| p.project == fx.project.id).unwrap().plan.unwrap();
        let item = &plan.phases[0].items[0];
        assert_eq!((item.status, item.done_by.clone(), item.runs.clone()), (ItemStatus::Done, Some(format!("run:{id}")), vec![id.clone()]));
        assert!(item.tasks.is_empty(), "stage tasks belong to the run");

        // The record of it all, in one verified chain.
        let ev = audit(&fx.data);
        for t in [
            "run_created", "run_ignored_dirs", "stage_started", "artifact_rejected", "artifact_submitted", "stage_snapshot", "stage_violation", "stage_ended",
            "run_verify", "run_patch", "run_decided", "run_applied", "worktree_removed", "item_done", "handoff_written", "run_state", "run_action_refused",
        ] {
            assert!(!of_type(&ev, t).is_empty(), "no {t} entry");
        }
        let created: Vec<bool> = of_type(&ev, "worktree_created").iter().map(|e| e["clean_room"].as_bool().unwrap()).collect();
        assert_eq!(created, [false, true]);
        assert_eq!(of_type(&ev, "stage_started").len(), 2);
        assert_eq!(of_type(&ev, "task_created").iter().filter(|e| e["run"] == json!(id)).count(), 2);
        let purposes: Vec<&str> = of_type(&ev, "check_run").iter().filter_map(|e| e["purpose"].as_str()).collect();
        for p in ["setup", "baseline", "verify", "clean_room"] {
            assert!(purposes.contains(&p), "{purposes:?}");
        }
        let by: Vec<&str> = of_type(&ev, "tool_decision").iter().filter_map(|e| e["by"].as_str()).collect();
        assert!(by.contains(&"unattended") && by.contains(&"sealed"), "{by:?}");
        assert_eq!(of_type(&ev, "stage_violation")[0]["attempt"], json!(a1.n));
        // Where the patch went: the commit the user confirmed, beside the run's base.
        let applied = of_type(&ev, "run_applied");
        assert_eq!((&applied[0]["project_head"], &applied[0]["base"]), (&json!(moved_to), &json!(wt.base)));
        assert!(of_type(&ev, "run_decided")[0]["ack"].as_array().is_some_and(|a| a.contains(&json!(head_ack(&moved_to)))));
        assert!(fx.core.verify_audit().unwrap().ok);
        // The UI saw every transition and the core's progress.
        let ui = fx.ui.lock().unwrap();
        assert!(ui.iter().any(|e| matches!(e, UiEvent::Run { run } if run.id == id && run.state == RunState::Closed)));
        assert!(ui.iter().any(|e| matches!(e, UiEvent::RunActivity { run, text: Some(t) } if *run == id && t.starts_with("净室复检"))));
        assert!(ui.iter().any(|e| matches!(e, UiEvent::RunActivity { run, text: None } if *run == id)));
    }

    /// Discard while a stage works: the task is stopped, nothing of it is scanned, the tree goes.
    #[test]
    fn discard_stops_the_live_stage_and_removes_the_tree() {
        let fx = fx("discard");
        need_node();
        let id = fx.core.start_run(request(&fx, "WAIT until stopped.", &["implement"], true, None, json!([]))).unwrap()[0].id.clone();
        let r = wait(&fx, &id, "the stage", |r| matches!(r.state, RunState::Stage { .. }));
        let task = r.live_attempt().unwrap().task_id.clone();
        let end = Instant::now() + Duration::from_secs(60);
        while host_log(&fx, &task)["waiting"] != json!(true) {
            assert!(Instant::now() < end, "the host never started");
            std::thread::sleep(Duration::from_millis(50));
        }
        let wt = r.wt.clone().unwrap();
        assert!(wt.path.is_dir());
        // Nothing to keep yet; Discard always works.
        assert!(fx.core.run_action(&id, RunAction::Keep).is_err());
        fx.core.run_action(&id, RunAction::Discard).unwrap();
        let r = wait(&fx, &id, "closed", |r| r.state == RunState::Closed);
        assert_eq!(r.outcome, Some(Outcome::Discarded { by: "user".into() }));
        let a = &r.attempts[0];
        assert_eq!((a.end, a.exit.as_deref(), a.commit_after.clone()), (Some(EndReason::UserStopped), Some("stopped"), None));
        // PL-4: stopped in the middle of its turn, but the gateway answered no model request for
        // it (this host never calls one): nothing was spent, nothing is charged.
        assert_eq!((a.cost_usd, a.cost_estimated, r.spent_usd), (0.0, false, 0.0));
        assert_eq!(of_type(&audit(&fx.data), "stage_ended")[0]["model_calls"], json!(0));
        assert!(!wt.path.exists());
        assert_eq!(wait_handoff(&fx, &id).handoff.unwrap().state, "discarded");
        assert_eq!(fx.core.list_tasks()[0].state, "stopped");
        let ev = audit(&fx.data);
        assert_eq!(of_type(&ev, "run_decided")[0]["action"], "discard");
        assert!(of_type(&ev, "stage_snapshot").is_empty());
        assert_eq!(of_type(&ev, "run_action_refused")[0]["action"], "keep");
    }

    /// Best of two: one request makes two runs in a group; compare_runs lines them up from core
    /// facts; while one lane is being applied the other cannot be taken; applying one discards
    /// the other.
    #[test]
    fn best_of_two_compares_then_applies_one_lane() {
        let fx = fx("lanes");
        need_node();
        let mut req = request(&fx, "DUEL Add duel().", &["implement"], true, None, json!([]));
        req.lane_b = Some(serde_json::from_value(json!({ "model": "fake-b" })).unwrap());
        let pf = fx.core.preflight_run(&req);
        assert!(pf.ok && pf.lanes.len() == 2, "{:?}", pf.errors);
        let made = fx.core.start_run(req).unwrap();
        assert_eq!(made.len(), 2);
        let (a, b) = (made[0].id.clone(), made[1].id.clone());
        assert!(made[0].group.is_some() && made[0].group == made[1].group);
        assert_eq!((made[0].lane, made[1].lane), (0, 1));
        for id in [&a, &b] {
            let r = wait(&fx, id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
            assert_eq!(r.state, RunState::AwaitingDecision, "{id}: {:?}", r.issues);
        }

        // Side by side: the core's facts, the files three ways, A↔B for one file at a time.
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        let c = fx.core.compare_runs(&a, &b, None).unwrap();
        assert_eq!((c.a.run.as_str(), c.b.run.as_str(), c.a.lane, c.b.lane), (a.as_str(), b.as_str(), 0, 1));
        assert!(c.same_base && c.diff.is_none() && c.notes.is_empty(), "{:?}", c.notes);
        assert_eq!((&c.both, &c.only_a, &c.only_b), (&s(&["src/duel.js"]), &s(&["src/only-a.js"]), &s(&["src/only-b.js"])));
        assert_eq!(c.b.implement.as_ref().map(|x| x.model.as_str()), Some("fake-b"));
        assert_ne!(c.a.implement, c.b.implement);
        assert_eq!((c.a.files, c.b.files, c.a.state.as_str()), (2, 2, "awaiting_decision"));
        assert!(!serde_json::to_string(&c).unwrap().contains("better lane"), "no agent words in the comparison");
        let d = fx.core.compare_runs(&a, &b, Some("src/duel.js".into())).unwrap().diff.unwrap();
        assert!(d.git && d.diff.contains("\n-A") && d.diff.contains("\n+B"), "{d:?}");
        let only = fx.core.compare_runs(&a, &b, Some("src/only-a.js".into())).unwrap().diff.unwrap();
        assert_eq!(only.files.iter().map(|f| f.status.as_str()).collect::<Vec<_>>(), ["D"]);
        let nope = "r-nope".to_string();
        for (x, y, p) in [(&a, &a, None), (&a, &nope, None), (&a, &b, Some("README.md")), (&a, &b, Some("../x")), (&a, &b, Some("C:/x"))] {
            assert!(fx.core.compare_runs(x, y, p.map(String::from)).is_err(), "{x} {y} {p:?}");
        }

        // One winner. The repo lock holds B's apply back, so B stays Applying while A is tried.
        let lock = fx.core.repo_lock(&fx.project.id);
        let held = hold(&lock);
        // CONF-16: while the repository is busy the comparison says so after a short wait (asked
        // from another thread, as the window would: a comparison that waited would not answer).
        let (tx, rx) = std::sync::mpsc::channel();
        let (core, ca, cb) = (fx.core.clone(), a.clone(), b.clone());
        std::thread::spawn(move || { let _ = tx.send(core.compare_runs(&ca, &cb, None).map(|_| ())); });
        let answer = rx.recv_timeout(READ_LOCK_WAIT + Duration::from_secs(3)).expect("the comparison answers while the repository is busy");
        assert!(answer.unwrap_err().contains("正被另一次运行使用"));
        let patch = fx.core.run_snapshot(&b).unwrap().patch.unwrap();
        let ack: Vec<String> = patch.flags.iter().map(|f| f.path.clone()).collect();
        fx.core.run_action(&b, RunAction::Apply { patch_sha256: patch.sha256, force: false, confirm_taint: false, ack }).unwrap();
        let pa = fx.core.run_snapshot(&a).unwrap().patch.unwrap();
        let ack: Vec<String> = pa.flags.iter().map(|f| f.path.clone()).collect();
        let refused = fx.core.run_action(&a, RunAction::Apply { patch_sha256: pa.sha256, force: false, confirm_taint: false, ack }).unwrap_err();
        assert!(refused.contains("另一条线路正在应用"), "{refused}");
        assert_eq!(fx.core.run_snapshot(&a).unwrap().state, RunState::AwaitingDecision);
        drop(held);
        let rb = wait(&fx, &b, "applied", |r| r.state == RunState::Closed);
        assert!(matches!(rb.outcome, Some(Outcome::Applied { files: 2, .. })), "{:?}", rb.outcome);
        let ra = wait(&fx, &a, "discarded", |r| r.state == RunState::Closed);
        assert_eq!(ra.outcome, Some(Outcome::Discarded { by: format!("sibling:{b}") }));
        assert!(!ra.wt.unwrap().path.exists() && !rb.wt.unwrap().path.exists());
        assert_eq!(read(&fx.root, "src/duel.js"), "B\n");
        assert!(fx.root.join("src").join("only-b.js").exists() && !fx.root.join("src").join("only-a.js").exists());
        let ev = audit(&fx.data);
        assert!(of_type(&ev, "run_action_refused").iter().any(|e| e["run"] == a.as_str() && e["action"] == "apply"));
        assert_eq!(of_type(&ev, "run_applied").len(), 1, "only one lane reached the project");
        assert_eq!(wait_handoff(&fx, &a).handoff.unwrap().state, "discarded");
        assert_eq!(wait_handoff(&fx, &b).handoff.unwrap().state, "applied");
    }

    /// A restart in the middle of Apply or of Keep finishes what the user decided, once (§4.5).
    #[test]
    fn restart_finishes_an_apply_or_a_keep_that_was_cut_short() {
        let fx = fx("recover");
        need_node();
        let req = request(&fx, "Add add().", &["implement"], true, None, json!([]));
        let a = fx.core.start_run(req.clone()).unwrap()[0].id.clone();
        let b = fx.core.start_run(req).unwrap()[0].id.clone();
        // c writes other files than a (src/duel.js, src/only-a.js), so both can land.
        let c = fx.core.start_run(request(&fx, "DUEL Add duel().", &["implement"], true, None, json!([]))).unwrap()[0].id.clone();
        let mut runs = Vec::new();
        for id in [&a, &b, &c] {
            let r = wait(&fx, id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
            assert_eq!(r.state, RunState::AwaitingDecision, "{id}: {:?}", r.issues);
            runs.push(r);
        }
        // As the app left them: a's patch already in the project folder while its record still
        // says Applying; b decided Keep, its branch not made yet; c's Apply decided, nothing of it
        // written yet (T5 d: RecoverApply's branch that still has everything to do).
        let (mut ra, mut rb, mut rc) = (runs.remove(0), runs.remove(0), runs.remove(0));
        rc.state = RunState::Applying;
        let bytes = fs::read(fx.data.join("runs").join(&a).join("patch.diff")).unwrap();
        worktree::apply(&fx.env, &ra.wt.as_ref().unwrap().common_dir, &fx.root, &bytes, &fx.data.join("runs").join(&a).join("apply")).unwrap();
        ra.state = RunState::Applying;
        let head = rb.wt.as_ref().unwrap().head.clone();
        (rb.state, rb.cleanup_pending) = (RunState::Closing, true);
        rb.outcome = Some(Outcome::KeptBranch { branch: format!("ade/{b}"), commit: head.clone() });
        let Fx { data, root, wts, host, env, core: first, ui, project, _tmp } = fx;
        core_gone(first);
        {
            let (mut store, _) = RunStore::open(&data.join("runs"));
            store.put(ra).unwrap();
            store.put(rb).unwrap();
            store.put(rc).unwrap();
        }
        let cfg = CoreConfig {
            data_dir: data.clone(),
            node: "node".into(),
            adapters_dir: host.clone(),
            anthropic_base_url: Some("http://127.0.0.1:9".into()),
            worktrees_dir: Some(wts.clone()),
            data_dir_override: None,
        };
        let core = Core::start(cfg, Arc::new(|_| {})).unwrap();
        let fx = Fx { data, root, wts, host, env, core, ui, project, _tmp };
        // Already there in full: recorded as applied, not applied twice.
        let ra = wait(&fx, &a, "the recovered apply", |r| r.state == RunState::Closed);
        assert!(matches!(ra.outcome, Some(Outcome::Applied { files: 1, .. })), "{:?}", ra.outcome);
        assert_eq!(read(&fx.root, "src/add.js"), "module.exports = (a, b) => a + b;\n");
        let rb = wait(&fx, &b, "the recovered keep", |r| r.state == RunState::Closed);
        assert_eq!(rb.outcome, Some(Outcome::KeptBranch { branch: format!("ade/{b}"), commit: head.clone() }));
        assert_eq!(git(&fx.env, &fx.root, &["rev-parse", &format!("refs/heads/ade/{b}")]), head);
        // Nothing of it there yet: applied now, once.
        let rc = wait(&fx, &c, "the recovered apply that had not begun", |r| r.state == RunState::Closed);
        assert!(matches!(rc.outcome, Some(Outcome::Applied { files: 2, .. })), "{:?}", rc.outcome);
        assert_eq!((read(&fx.root, "src/duel.js"), read(&fx.root, "src/only-a.js")), ("A\n".to_string(), "x\n".to_string()));
        for r in [&ra, &rb, &rc] {
            assert!(!r.wt.as_ref().unwrap().path.exists() && !r.cleanup_pending, "{}", r.id);
        }
        let ev = audit(&fx.data);
        let applied = of_type(&ev, "run_applied");
        assert_eq!(applied.len(), 2);
        for e in &applied {
            assert_eq!((&e["ok"], &e["recovered"]), (&json!(true), &json!(true)), "{e}");
        }
        assert_eq!(of_type(&ev, "branch_kept").len(), 1);
        assert_eq!(wait_handoff(&fx, &a).handoff.unwrap().state, "applied");
        assert_eq!(wait_handoff(&fx, &b).handoff.unwrap().state, "kept");
    }

    /// docs/runtime-spec.md §7.3 "The run's figures" (§12.3 `turn_cost_from_the_meter`): a stage's cost is the core's meter,
    /// its runtime's totals per model at the app's prices, never the runtime's own figure (F26, D16).
    #[test]
    fn turn_cost_from_the_meter() {
        let fx = fx("metered");
        need_node();
        let id = fx.core.start_run(request(&fx, "METERED: add add().", &["implement"], true, None, json!([]))).unwrap()[0].id.clone();
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        let a = &r.attempts[0];
        let table = providers::ModelTable::builtin();
        let price = providers::price_of(&providers::anthropic(&table), &a.model, &table).expect("the stage's model has a price");
        let want = crate::controls::Usage { input: 1000, output: 500, ..Default::default() }.cost(&price, 1.0);
        assert!((a.cost_usd - want).abs() < 1e-12 && (r.spent_usd - want).abs() < 1e-12, "{} {} {want}", a.cost_usd, r.spent_usd);
        assert_eq!((a.runtime.as_str(), a.runtime_version.as_deref()), (crate::runtimes::HOST_RUNTIME, Some("2.1.353")), "the attempt names what it ran on");
    }

    /// A stage whose turn ends without a submission is reminded once, by the core (§4.3).
    #[test]
    fn a_stage_that_stops_without_submitting_is_nudged_once() {
        let fx = fx("nudge");
        need_node();
        let id = fx.core.start_run(request(&fx, "NUDGE: add add().", &["implement"], true, None, json!([]))).unwrap()[0].id.clone();
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let a = &r.attempts[0];
        assert!(a.nudged);
        assert_eq!((a.end, a.exit.as_deref(), a.turns), (Some(EndReason::Submitted), Some("ended"), Some(2)));
        // The host reports the session's cost so far: the latest figure counts, not the sum.
        assert!((a.cost_usd - 0.03).abs() < 1e-9 && (r.spent_usd - 0.03).abs() < 1e-9, "{} {}", a.cost_usd, r.spent_usd);
        // MR.4: the reminder names the submit tool as Claude Code does (its entry's app_tools.name, D17).
        let text = crate::action::render_tools(&pipeline::nudge_text(StageKind::Implement), Some("mcp__ade__{id}"));
        let log = host_log(&fx, &a.task_id);
        assert_eq!((&log["nudge"], &log["submit"]["ok"]), (&json!(text), &json!(true)));
        let ev = audit(&fx.data);
        let nudged = of_type(&ev, "stage_nudged");
        assert_eq!(nudged.len(), 1);
        assert_eq!(nudged[0]["task_id"], json!(a.task_id));
        let shown = fx.ui.lock().unwrap().iter().any(|e| {
            matches!(e, UiEvent::Agent { task_id, event } if *task_id == a.task_id && event["by"] == "secure-ade" && event["text"] == json!(text))
        });
        assert!(shown, "the reminder is shown as the core's, not the user's");
        fx.core.run_action(&id, RunAction::Discard).unwrap();
        wait(&fx, &id, "closed", |r| r.state == RunState::Closed);
    }

    /// The host's PreToolUse hook asks about every call (`gate`): allow and deny are final and
    /// recorded; a call that needs the user is answered `ask`, unrecorded and with no card, so
    /// canUseTool's own request asks the user; after submitting, even a read is refused.
    #[test]
    fn the_hook_gate_answers_every_call_and_leaves_asking_to_can_use_tool() {
        let fx = fx("gate");
        need_node();
        let id = fx.core.start_run(request(&fx, "GATE: add add().", &["implement"], false, None, json!([]))).unwrap()[0].id.clone();
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let task = r.attempts[0].task_id.clone();
        let log = host_log(&fx, &task);
        assert_eq!(log["read"]["verdict"], json!("allow"));
        for k in ["diff", "protected"] {
            assert_eq!(log[k]["verdict"], json!("defer"), "{k}: {}", log[k]);
        }
        assert_eq!(log["submit"]["ok"], json!(true));
        assert_eq!(log["sealed"]["verdict"], json!("deny"));
        assert!(log["sealed"]["message"].as_str().unwrap().contains("already submitted"), "{}", log["sealed"]);
        let ev = audit(&fx.data);
        let decisions: Vec<(&Value, &Value, &Value)> =
            of_type(&ev, "tool_decision").into_iter().filter(|e| e["task_id"] == json!(task)).map(|e| (&e["tool"], &e["decision"], &e["by"])).collect();
        assert_eq!(decisions, [(&json!("Read"), &json!("allow"), &json!("policy")), (&json!("Read"), &json!("deny"), &json!("sealed"))]);
        let cards = fx.ui.lock().unwrap().iter().filter(|e| matches!(e, UiEvent::Permission { task_id, .. } if *task_id == task)).count();
        assert_eq!(cards, 0, "an ask from the hook shows no card");
        fx.core.run_action(&id, RunAction::Discard).unwrap();
        wait(&fx, &id, "closed", |r| r.state == RunState::Closed);
    }

    /// A question for the user in a stage nobody watches (docs/controls-spec.md §4.7, §5.2): refused
    /// in the question's own words for the model, listed with what the stage needed, recorded as
    /// declined; no card and no question card. The stage goes on and submits.
    #[test]
    fn an_unattended_stage_refuses_questions() {
        let fx = fx("question");
        need_node();
        let id = fx.core.start_run(request(&fx, "QUESTION: add add().", &["implement"], true, None, json!([]))).unwrap()[0].id.clone();
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let a = &r.attempts[0];
        let log = host_log(&fx, &a.task_id);
        assert_eq!(log["question"]["verdict"], json!("deny"), "{}", log["question"]);
        let told = log["question"]["message"].as_str().unwrap();
        assert!(told.starts_with("Denied: this pipeline runs unattended and nobody can answer questions. Decide yourself"), "{told}");
        let needed: Vec<(&str, &str, &str)> = a.auto_denied.iter().map(|d| (d.tool.as_str(), d.by.as_str(), d.reason.as_str())).collect();
        assert_eq!(needed, [("AskUserQuestion", "unattended", "policy.unattended.question")]);
        let ev = audit(&fx.data);
        assert!(of_type(&ev, "question_declined").iter().any(|e| e["task_id"] == json!(a.task_id) && e["by"] == "unattended"));
        let asked = fx.ui.lock().unwrap().iter().any(|e| matches!(e, UiEvent::Question { task_id, .. } | UiEvent::Permission { task_id, .. } if *task_id == a.task_id));
        assert!(!asked, "nobody is asked");
        assert!(!std::fs::read_to_string(fx.data.join("audit.jsonl")).unwrap().contains("Q-STAGE"), "the question's words stay out of the audit");
        // A stage's controls are its run's: no change and no interrupt (controls-spec §4.14).
        let locked = crate::msg!("task.ctl.stage_locked");
        assert_eq!(fx.core.set_task_effort(&a.task_id, Some(crate::controls::Effort::Low)).unwrap_err(), locked);
        assert_eq!(fx.core.interrupt_task(&a.task_id).unwrap_err(), locked);
        assert_eq!(fx.core.set_task_model(&a.task_id, "claude-sonnet-5-5").unwrap_err(), locked);
        fx.core.run_action(&id, RunAction::Discard).unwrap();
        wait(&fx, &id, "closed", |r| r.state == RunState::Closed);
    }

    /// A stage nobody watches. A junction in its own tree is judged by where it leads (read,
    /// write, and as a listed command's argument). And when Claude Code itself has a doubt about
    /// a call the gate had allowed, nobody can be asked: it is refused and listed with what the
    /// stage needed.
    #[test]
    fn a_stage_is_held_to_real_paths_and_claude_codes_doubt_is_refused_unattended() {
        let fx = fx("doubt");
        need_node();
        let id = fx.core.start_run(request(&fx, "DOUBT: add add().", &["implement"], true, None, json!([]))).unwrap()[0].id.clone();
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let a = &r.attempts[0];
        let log = host_log(&fx, &a.task_id);
        let said = |k: &str| (log[k]["verdict"] == "allow", log[k]["message"].as_str().unwrap_or("").to_string());
        for k in ["link_read", "link_write"] {
            let (allow, message) = said(k);
            assert!(!allow && message.contains("outside this task's worktree"), "{k}: {}", log[k]);
        }
        assert_eq!(log["planted"], json!(false));
        for k in ["link_arg", "doubt", "blocked"] {
            let (allow, message) = said(k);
            assert!(!allow && log[k]["verdict"] == "deny" && message.contains("runs unattended"), "{k}: {}", log[k]);
        }
        assert_eq!((said("read").0, said("write").0, &log["submit"]["ok"]), (true, true, &json!(true)));
        // Gatekeeper after M6.6, item 4: a read at a gate that sees every call and may wait (pi's `pre`) is no doubt of the
        // runtime's own: the unattended stage reads what the policy allows, as on any runtime.
        assert!(said("pi_read").0, "{}", log["pi_read"]);
        // What it would have had to ask about is on the attempt, with the reason.
        let needed: Vec<(&str, &str)> = a.auto_denied.iter().map(|d| (d.tool.as_str(), d.by.as_str())).collect();
        assert_eq!(needed, [("Bash", "unattended"), ("Read", "unattended"), ("Write", "unattended")]);
        assert!(a.auto_denied[0].reason.contains("link/secret.txt"), "{}", a.auto_denied[0].reason);
        assert!(a.auto_denied[1].reason.contains("agent 程序") && a.auto_denied[1].reason.contains("Path is outside allowed working directories"), "{}", a.auto_denied[1].reason);
        assert!(a.auto_denied[2].reason.contains("agent 程序") && a.auto_denied[2].reason.contains("add.js"), "{}", a.auto_denied[2].reason);
        let ev = audit(&fx.data);
        let decisions: Vec<(&str, &str, &str, bool)> = of_type(&ev, "tool_decision")
            .into_iter()
            .filter(|e| e["task_id"] == json!(a.task_id))
            .map(|e| (e["tool"].as_str().unwrap(), e["decision"].as_str().unwrap(), e["by"].as_str().unwrap(), e["runtime_doubt"] == true && e["after_gate"] == true))
            .collect();
        assert_eq!(decisions, [
            ("Read", "deny", "policy", false),
            ("Write", "deny", "policy", false),
            ("Bash", "deny", "unattended", false),
            ("Read", "allow", "policy", false),
            ("Read", "deny", "unattended", true),
            ("Write", "allow", "policy", false),
            ("Write", "deny", "unattended", true),
            ("Read", "allow", "policy", false),
        ]);
        let cards = fx.ui.lock().unwrap().iter().filter(|e| matches!(e, UiEvent::Permission { task_id, .. } if *task_id == a.task_id)).count();
        assert_eq!(cards, 0, "nobody is asked in an unattended stage");
        fx.core.run_action(&id, RunAction::Discard).unwrap();
        wait(&fx, &id, "closed", |r| r.state == RunState::Closed);
    }

    /// An attended stage: the user approves a protected write, which survives the scope check;
    /// applying needs the flagged file ticked; Keep makes a branch and leaves the project alone.
    #[test]
    fn approved_writes_stay_and_keep_makes_a_branch() {
        let fx = fx("keep");
        need_node();
        let id = fx.core.start_run(request(&fx, "Add add().", &["implement"], false, None, json!([]))).unwrap()[0].id.clone();
        // Answer the approval card the way the user would.
        let end = Instant::now() + Duration::from_secs(90);
        let (task, request_id) = loop {
            let found = fx.ui.lock().unwrap().iter().find_map(|e| match e {
                UiEvent::Permission { task_id, request_id, tool, input, .. } if tool == "Write" && input["file_path"] == "package.json" => {
                    Some((task_id.clone(), request_id.clone()))
                }
                _ => None,
            });
            if let Some(f) = found {
                break f;
            }
            assert!(Instant::now() < end, "no approval card");
            std::thread::sleep(Duration::from_millis(50));
        };
        fx.core.respond_permission(&task, &request_id, true).unwrap();
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision);
        let mut files: Vec<&str> = r.attempts[0].files.iter().map(|f| f.path.as_str()).collect();
        files.sort();
        assert_eq!(files, ["package.json", "src/add.js"]);
        assert_eq!(r.attempts[0].reverted, [".gitignore"]);
        assert!(r.attempts[0].auto_denied.is_empty());
        let patch = r.patch.clone().unwrap();
        assert!(patch.flags.iter().any(|f| f.path == "package.json"), "{:?}", patch.flags);
        // Not without ticking the flagged file.
        let e = fx.core.run_action(&id, RunAction::Apply { patch_sha256: patch.sha256.clone(), force: false, confirm_taint: false, ack: vec![] }).unwrap_err();
        assert!(e.contains("package.json"), "{e}");
        assert_eq!(fx.core.run_snapshot(&id).unwrap().state, RunState::AwaitingDecision);
        let head = r.wt.as_ref().unwrap().head.clone();
        fx.core.run_action(&id, RunAction::Keep).unwrap();
        let r = wait(&fx, &id, "closed", |r| r.state == RunState::Closed);
        assert_eq!(r.outcome, Some(Outcome::KeptBranch { branch: format!("ade/{id}"), commit: head.clone() }));
        assert_eq!(git(&fx.env, &fx.root, &["rev-parse", &format!("refs/heads/ade/{id}")]), head);
        assert_eq!(read(&fx.root, "package.json"), "{ \"name\": \"p\" }\n", "Keep does not touch the project folder");
        assert!(!r.wt.as_ref().unwrap().path.exists());
        assert_eq!(wait_handoff(&fx, &id).handoff.unwrap().state, "kept");
        let ev = audit(&fx.data);
        assert_eq!(of_type(&ev, "branch_kept")[0]["branch"], json!(format!("ade/{id}")));
        assert_eq!(of_type(&ev, "run_action_refused")[0]["action"], "apply");
        assert!(of_type(&ev, "tool_decision").iter().any(|e| e["by"] == "user" && e["decision"] == "allow" && e["target"] == "package.json"));
    }

    /// GP-01 (R-2): a run's patch is built with everything the project's commands decide
    /// (`worktree::build_project_patch`), not only their protected rules: a Python file named like
    /// a module a check may load instead is flagged in the folder the check changes into (a
    /// standard library name there) and at the top (the module the check starts with `-m`),
    /// though neither path is protected.
    #[test]
    fn a_runs_patch_flags_python_files_named_like_what_its_checks_load() {
        let fx = fx("shadow");
        need_node();
        let mut project = fx.project.clone();
        project.checks.push(Check { id: "py".into(), name: "py".into(), command: "cd backend && py -m pytest".into(), timeout_s: 60 });
        fx.core.save_project(project).unwrap();
        let (id, r) = run_until_it_waits(&fx, request(&fx, "SHADOW: add add().", &["implement"], true, None, json!([])));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let flags = r.patch.clone().unwrap().flags;
        let shadow = pipeline::FlagKind::Sensitive { reason: worktree::PYTHON_SHADOW_REASON.into() };
        for path in ["backend/difflib.py", "pytest.py"] {
            assert!(flags.iter().any(|f| f.path == path && f.kind == shadow), "{path}: {flags:?}");
        }
        assert!(!flags.iter().any(|f| f.path == "src/add.js"), "{flags:?}");
        discard(&fx, &id);
    }

    /// GW-16: an approved write is matched with the path git reports by one folding rule on
    /// both sides, capital letters outside ASCII included.
    #[test]
    fn approved_writes_match_whatever_their_letters() {
        let wt = Path::new(r"C:\wts\r-abc");
        for name in ["docs/Übersicht.md", "tests/Проверка.test.js", "ÉCOLE/ΑΒΓ.txt", "src/add.js", "文档/说明.md"] {
            let approved = vec![rel_path(wt, &format!(r"C:\wts\r-abc\{}", name.replace('/', "\\"))).unwrap()];
            assert!(is_approved(&approved, wt, name), "{name} against {approved:?}");
            // What the scan used to do: an ASCII-only comparison misses the capitals outside ASCII.
            let ascii_only = approved.iter().any(|a| a.eq_ignore_ascii_case(name));
            assert_eq!(ascii_only, name.is_ascii() || !name.chars().any(|c| c.is_uppercase()), "{name}");
        }
        let approved = vec![rel_path(wt, "docs/Übersicht.md").unwrap()];
        assert!(!is_approved(&approved, wt, "docs/Übersicht.txt") && !is_approved(&[], wt, "docs/Übersicht.md"));
    }

    /// GW-12: records that do not load are reported and stay where they are; a newer version's
    /// record is not renamed, a broken one is replaced by its last whole write when there is one.
    #[test]
    fn run_records_that_do_not_load_stay_where_they_are() {
        use std::os::windows::fs::OpenOptionsExt;
        let raw = std::env::temp_dir().join(format!("ade-runs-unloaded-{}", random_hex(4)));
        let _tmp = Tmp(raw.clone());
        let dir = raw.join("runs");
        let project = Project { id: "pj-1".into(), name: "p".into(), root: raw.join("proj"), created_ms: 1, checks: vec![], setup: None, runtime: None, turn_checks: None, stop_gate: Default::default(), gate_budget_s: None  };
        let sample = |id: &str| {
            let req: NewRun = serde_json::from_value(json!({ "name": "add", "project": "pj-1", "goal": "Add add().", "stages": [{ "kind": "implement" }], "budget_usd": 5.0 })).unwrap();
            let stages = pipeline::resolve_stages(&req, &crate::roles::builtin(), &[(crate::providers::anthropic(&crate::providers::ModelTable::builtin()), true)]).unwrap();
            pipeline::new_run(id, &req, pipeline::build_spec(&req, stages, &project, &[]), None, 0, 10)
        };
        let (mut s, _) = RunStore::open(&dir);
        for id in ["r-good", "r-held", "r-torn"] {
            s.put(sample(id)).unwrap();
        }
        assert!(!dir.join("r-good").join("run.json.tmp").exists());
        // JSON, but not a run this build knows: what a newer version writes.
        fs::create_dir_all(dir.join("r-newer")).unwrap();
        fs::write(dir.join("r-newer").join("run.json"), br#"{ "id": "r-newer", "format": 99, "state": { "kind": "somewhere_new" } }"#).unwrap();
        // A record another program holds open, so it cannot be read now.
        let held = fs::OpenOptions::new().read(true).share_mode(0).open(dir.join("r-held").join("run.json")).unwrap();
        // A write cut short by a power cut, its last whole write beside it.
        fs::copy(dir.join("r-torn").join("run.json"), dir.join("r-torn").join("run.json.tmp")).unwrap();
        fs::write(dir.join("r-torn").join("run.json"), [0u8; 64]).unwrap();
        // A run folder without any record.
        fs::create_dir_all(dir.join("r-bare")).unwrap();
        let (s, warnings) = RunStore::open(&dir);
        drop(held);
        let mut loaded: Vec<&str> = s.runs.keys().map(String::as_str).collect();
        loaded.sort();
        assert_eq!(loaded, ["r-good", "r-torn"]);
        assert_eq!(warnings.len(), 3, "{warnings:?}");
        assert!(warnings.iter().any(|w| w.contains("r-held")) && warnings.iter().any(|w| w.contains("r-newer")) && warnings.iter().any(|w| w.contains("r-torn")));
        for d in ["r-newer", "r-held"] {
            let names: Vec<String> = fs::read_dir(dir.join(d)).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
            assert_eq!(names, ["run.json"], "{d} is left as it is");
        }
        let mut unloaded = s.unloaded();
        unloaded.sort();
        assert_eq!(unloaded, ["r-bare", "r-held", "r-newer"]);
    }

    /// GW-12: a run whose record does not load keeps its tree and its hidden ref through a
    /// restart; a tree no run folder speaks for still goes.
    #[test]
    fn a_run_whose_record_does_not_load_keeps_its_tree() {
        let fx = fx("unloaded");
        let facts = worktree::inspect(&fx.env, &fx.root, &fx.wts, true).unwrap();
        let lost = worktree::create(&fx.env, &facts.common, &fx.root, &fx.wts, "r-lost", &facts.head, true).unwrap();
        fs::write(lost.path.join("work.txt"), "a stage's work, not decided on yet\n").unwrap();
        fs::create_dir_all(fx.data.join("runs").join("r-lost")).unwrap();
        fs::write(fx.data.join("runs").join("r-lost").join("run.json"), b"{ \"id\": \"r-lost\", \"state\": ").unwrap();
        let gone = worktree::create(&fx.env, &facts.common, &fx.root, &fx.wts, "r-gone", &facts.head, true).unwrap();
        // The app starts again on the same data dir.
        let Fx { data, root, wts, host, env, core: first, ui, project, _tmp } = fx;
        core_gone(first);
        let cfg = CoreConfig {
            data_dir: data.clone(),
            node: "node-not-used".into(),
            adapters_dir: host.clone(),
            anthropic_base_url: Some("http://127.0.0.1:9".into()),
            worktrees_dir: Some(wts.clone()),
            data_dir_override: None,
        };
        let core = Core::start(cfg, Arc::new(|_| {})).unwrap();
        let fx = Fx { data, root, wts, host, env, core, ui, project, _tmp };
        assert!(fx.core.run_snapshot("r-lost").is_none());
        assert!(lost.path.join("work.txt").is_file() && lost.git_dir.is_dir(), "the tree of a run nobody can read was deleted");
        assert!(Git::discover(&fx.env, &fx.root).ok(&["rev-parse", "--verify", "-q", "refs/ade/r-lost"]));
        assert!(!gone.path.exists() && !gone.git_dir.exists());
        let ev = audit(&fx.data);
        assert_eq!(of_type(&ev, "run_record_unreadable").len(), 1);
        assert_eq!(of_type(&ev, "worktrees_kept")[0]["runs"], json!(["r-lost"]));
        assert_eq!(of_type(&ev, "worktrees_collected")[0]["removed"], json!(["r-gone"]));
        // P0-11: the window is told, with the places of its record and tree.
        let listed = fx.core.unloaded_runs();
        assert_eq!(listed.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["r-lost"]);
        assert_eq!(listed[0].tree.as_deref().map(PathBuf::from), Some(lost.path.clone()));
        assert!(listed[0].folder.ends_with(r"runs\r-lost") && listed[0].patch.is_none(), "{listed:?}");
        assert_eq!(fx.core.status().unloaded_runs, listed);
        assert!(fx.core.reveal_unloaded_run("r-gone").is_err(), "only a run the core could not read");
    }

    /// CONF-09: a verify of the agent's tree, and a stage, start from the checkpoint: what a
    /// check killed by a Stop or a restart left is put back first, and is not blamed on the
    /// first check or taken for the stage's own work.
    #[test]
    fn a_verify_and_a_stage_start_from_the_checkpoint() {
        let fx = fx("dirty");
        need_node();
        let req = request(&fx, "Add add().", &["implement"], true, None, json!([{ "id": "has-add", "must_pass": false }]));
        let stages = pipeline::resolve_stages(&req, &crate::roles::builtin(), &[(crate::providers::anthropic(&crate::providers::ModelTable::builtin()), true)]).unwrap();
        let run = pipeline::new_run("r-dirty", &req, pipeline::build_spec(&req, stages, &fx.project, &[]), None, 0, now_ms());
        let facts = worktree::inspect(&fx.env, &fx.root, &fx.wts, true).unwrap();
        let wt = worktree::create(&fx.env, &facts.common, &fx.root, &fx.wts, "r-dirty", &facts.head, true).unwrap();
        let (run, _) = pipeline::step(&run, Event::WorktreeCreated { wt: wt.clone() }, 1).unwrap();
        let leave_mess = || {
            fs::write(wt.path.join("README.md"), "rewritten by a check that was killed\n").unwrap();
            fs::write(wt.path.join("leftover.txt"), "x\n").unwrap();
            fs::create_dir_all(wt.path.join("sub").join(".git")).unwrap();
            fs::write(wt.path.join("sub").join(".git").join("HEAD"), "ref: refs/heads/x\n").unwrap();
        };
        let clean = |what: &str| {
            assert_eq!(read(&wt.path, "README.md"), "# p\n", "{what}");
            assert!(!wt.path.join("leftover.txt").exists() && !wt.path.join("sub").join(".git").exists(), "{what}");
        };
        // A verify that a Stop cut short is resumed.
        let mut verifying = run.clone();
        verifying.state = RunState::Verifying { clean_room: false };
        fx.core.runs.lock().unwrap().put(verifying.clone()).unwrap();
        leave_mess();
        fx.core.effect(&verifying, Effect::Verify { commit: wt.head.clone(), clean_room: false });
        let r = fx.core.run_snapshot("r-dirty").unwrap();
        let v = r.verifies.last().expect("the verify was recorded");
        assert_eq!(v.checks.iter().map(|c| (c.run.id.as_str(), c.moved)).collect::<Vec<_>>(), [("has-add", false)], "the first check was blamed");
        clean("after the verify");
        // A stage that starts after it (Rework from the stopped verify).
        let prepared = pipeline::Prepared { ignored_dirs: vec![], baseline: vec![] };
        let (staged, effects) = pipeline::step(&run, Event::Prepared { epoch: run.epoch, result: Ok(prepared) }, 2).unwrap();
        let start = effects.into_iter().find(|e| matches!(e, Effect::StartStage { .. })).expect("a StartStage effect");
        fx.core.runs.lock().unwrap().put(staged.clone()).unwrap();
        leave_mess();
        assert!(fx.core.effect(&staged, start));
        clean("when the stage started");
        let ev = audit(&fx.data);
        assert!(of_type(&ev, "worktree_reset").iter().any(|e| e["why"] == "stage_start" && e["removed"] == json!(["sub/.git"])), "{:?}", of_type(&ev, "worktree_reset"));
        fx.core.run_action("r-dirty", RunAction::Discard).unwrap();
        wait(&fx, "r-dirty", "discarded", |r| r.state == RunState::Closed);
    }

    /// A run as `start_run` makes it, in the given state, stored in the core without effects.
    fn stored_run(fx: &Fx, id: &str, state: RunState) -> Run {
        let req = request(fx, "Add add().", &["implement"], true, None, json!([]));
        let stages = pipeline::resolve_stages(&req, &crate::roles::builtin(), &[(crate::providers::anthropic(&crate::providers::ModelTable::builtin()), true)]).unwrap();
        let mut run = pipeline::new_run(id, &req, pipeline::build_spec(&req, stages, &fx.project, &[]), None, 0, now_ms());
        run.state = state;
        fx.core.runs.lock().unwrap().put(run.clone()).unwrap();
        run
    }

    /// PL-8: the cap on runs working at once holds for every way a run is put to work, not only
    /// for a new start.
    #[test]
    fn the_cap_on_working_runs_holds_for_a_resume() {
        let fx = fx("cap");
        for i in 0..MAX_OPEN_RUNS {
            stored_run(&fx, &format!("r-busy{i}"), RunState::Preparing);
        }
        stored_run(&fx, "r-wait", RunState::NeedsYou { why: pipeline::Why::Stopped, retry: Some(pipeline::Retry::Prepare) });
        let e = fx.core.run_action("r-wait", RunAction::Resume { extra_usd: None }).unwrap_err();
        assert!(e.contains(&MAX_OPEN_RUNS.to_string()), "{e}");
        assert!(matches!(fx.core.run_snapshot("r-wait").unwrap().state, RunState::NeedsYou { .. }), "nothing was stored");
        assert!(of_type(&audit(&fx.data), "run_action_refused").iter().any(|x| x["run"] == "r-wait" && x["action"] == "resume"));
        // One of them ends: now it may.
        let mut done = fx.core.run_snapshot("r-busy0").unwrap();
        done.state = RunState::Closed;
        fx.core.runs.lock().unwrap().put(done).unwrap();
        fx.core.run_action("r-wait", RunAction::Resume { extra_usd: None }).unwrap();
        fx.core.run_action("r-wait", RunAction::Discard).unwrap();
        wait(&fx, "r-wait", "discarded", |r| r.state == RunState::Closed);
    }

    /// RUNS-04: at the decision, a git config change made by the user's own git use is shown
    /// (by name, with its fingerprint) and can be accepted by its fingerprint; a newer change is
    /// not accepted unseen. Before that, Apply refuses; after it, the config is no reason to.
    #[test]
    fn a_config_change_at_the_decision_is_shown_and_can_be_accepted() {
        let fx = fx("config");
        let facts = worktree::inspect(&fx.env, &fx.root, &fx.wts, true).unwrap();
        let wt = worktree::create(&fx.env, &facts.common, &fx.root, &fx.wts, "r-cfg", &facts.head, true).unwrap();
        let mut run = stored_run(&fx, "r-cfg", RunState::AwaitingDecision);
        let bytes = b"diff --git a/x.txt b/x.txt\nnew file mode 100644\n--- /dev/null\n+++ b/x.txt\n@@ -0,0 +1 @@\n+x\n".to_vec();
        fs::create_dir_all(fx.data.join("runs").join("r-cfg")).unwrap();
        fs::write(fx.data.join("runs").join("r-cfg").join("patch.diff"), &bytes).unwrap();
        let sha = sha256_hex(&bytes);
        run.patch = Some(PatchInfo { sha256: sha.clone(), base: wt.base.clone(), head: wt.head.clone(), bytes: bytes.len() as u64, files: vec![], additions: 1, deletions: 0, flags: vec![], too_large: false, hits: vec![] });
        run.grade = Some(Grade::Green);
        run.wt = Some(wt.clone());
        fx.core.runs.lock().unwrap().put(run.clone()).unwrap();
        assert_eq!(fx.core.run_patch("r-cfg").unwrap().config, None);
        assert!(fx.core.apply_env(&run, &sha, &[]).is_ok());
        // The user's own git use writes the repository's config.
        git(&fx.env, &fx.root, &["config", "branch.feature.remote", "origin"]);
        let shown = fx.core.run_patch("r-cfg").unwrap().config.expect("the change is shown");
        assert_eq!(shown.files, ["config"]);
        assert!(fx.core.apply_env(&run, &sha, &[]).unwrap_err().contains("git 配置变了"));
        // Only the change the user saw is accepted.
        let e = fx.core.run_action("r-cfg", RunAction::AcceptConfig { fp: "0".repeat(64) }).unwrap_err();
        assert!(e.contains("又变了"), "{e}");
        let r = fx.core.run_action("r-cfg", RunAction::AcceptConfig { fp: shown.fp.clone() }).unwrap();
        assert_eq!(r.state, RunState::AwaitingDecision);
        assert_eq!(r.wt.as_ref().unwrap().config_fp, shown.fp);
        assert_eq!(fx.core.run_patch("r-cfg").unwrap().config, None);
        assert!(fx.core.apply_env(&r, &sha, &[]).is_ok());
        let ev = audit(&fx.data);
        let accepted = of_type(&ev, "run_config_accepted");
        assert_eq!((accepted.len(), &accepted[0]["changed"], &accepted[0]["config_fp"]), (1, &json!(["config"]), &json!(shown.fp)));
        // Nothing changed since: nothing to accept.
        assert!(fx.core.run_action("r-cfg", RunAction::AcceptConfig { fp: shown.fp }).unwrap_err().contains("没有变化"));
        fx.core.run_action("r-cfg", RunAction::Discard).unwrap();
        wait(&fx, "r-cfg", "discarded", |r| r.state == RunState::Closed);
    }

    /// PL-11: a baseline check that timed out gets one more try; still unknown, the run waits
    /// for the user before any stage, the check named.
    #[test]
    fn an_unknown_baseline_is_tried_again_then_put_to_the_user() {
        let fx = fx("slow-base");
        let mut project = fx.project.clone();
        project.checks.push(Check { id: "slow".into(), name: "slow".into(), command: "ping -n 30 127.0.0.1 >nul".into(), timeout_s: 5 });
        fx.core.save_project(project).unwrap();
        let req = request(&fx, "Add add().", &["implement"], true, None, json!([{ "id": "slow", "must_pass": false }]));
        let id = fx.core.start_run(req).unwrap()[0].id.clone();
        let r = wait(&fx, &id, "the baseline", |r| matches!(r.state, RunState::NeedsYou { .. } | RunState::Stage { .. }));
        let RunState::NeedsYou { why: pipeline::Why::BaselineUnknown { checks }, retry } = &r.state else { panic!("{:?}", r.state) };
        assert_eq!((checks.len(), checks[0].id.as_str(), checks[0].reason), (1, "slow", pipeline::Unknown::TimedOut));
        assert_eq!(retry, &Some(pipeline::Retry::Prepare));
        assert!(r.attempts.is_empty() && r.spent_usd == 0.0, "no paid stage started");
        let tries = of_type(&audit(&fx.data), "check_run").into_iter().filter(|e| e["check"] == "slow" && e["purpose"] == "baseline").count();
        assert_eq!(tries, 2, "tried once more on its own");
        fx.core.run_action(&id, RunAction::Discard).unwrap();
        wait(&fx, &id, "discarded", |r| r.state == RunState::Closed);
    }

    /// GP-04 / T2: a plan stage that fetched a page the core decided (the gate, then the user's
    /// card) is tainted, though its host never relayed a tool_use event: its plan waits for the
    /// user, and what it handed in says it was written after reading the web.
    #[test]
    fn a_stage_is_tainted_by_the_cores_own_decision_on_the_web() {
        let fx = fx("web");
        need_node();
        let req: NewRun = serde_json::from_value(json!({
            "name": "web", "project": fx.project.id, "goal": "WEBPLAN: add add().", "stages": [{ "kind": "plan", "web": true }, { "kind": "implement" }],
            "checks": [], "budget_usd": 5.0, "unattended": false,
        }))
        .unwrap();
        let id = fx.core.start_run(req).unwrap()[0].id.clone();
        let end = Instant::now() + Duration::from_secs(90);
        let (task, request_id) = loop {
            let found = fx.ui.lock().unwrap().iter().find_map(|e| match e {
                UiEvent::Permission { task_id, request_id, tool, .. } if tool == "WebFetch" => Some((task_id.clone(), request_id.clone())),
                _ => None,
            });
            if let Some(f) = found {
                break f;
            }
            assert!(Instant::now() < end, "no card for the web fetch");
            std::thread::sleep(Duration::from_millis(50));
        };
        fx.core.respond_permission(&task, &request_id, true).unwrap();
        let r = wait(&fx, &id, "the plan's approval", |r| matches!(r.state, RunState::NeedsYou { .. } | RunState::AwaitingDecision | RunState::Closed));
        assert_eq!(r.state, RunState::NeedsYou { why: pipeline::Why::PlanApproval, retry: None }, "the plan read the web: it waits for the user");
        let a = &r.attempts[0];
        assert!(a.used_web && a.artifact.as_ref().is_some_and(|x| x.after_web) && r.tainted, "{a:?}");
        let ev = audit(&fx.data);
        assert!(of_type(&ev, "task_web_used").iter().any(|e| e["task_id"] == json!(task) && e["by"] == "permission_request"));
        assert!(of_type(&ev, "tool_use").iter().all(|e| e["task_id"] != json!(task)), "no tool_use event came from the host");
        // T2: every effect of the taint (spec §5.6) follows, though no host ever said "web".
        fx.core.run_action(&id, RunAction::ApprovePlan { steps: None }).unwrap();
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let imp = &r.attempts[1];
        assert!(imp.kind == StageKind::Implement && imp.tainted_in, "the implementer starts tainted: {imp:?}");
        // Its protected write is refused for the taint, and nobody is asked.
        assert_eq!(imp.auto_denied.iter().map(|d| (d.target.as_str(), d.by.as_str())).collect::<Vec<_>>(), [("package.json", "tainted")]);
        let cards = fx.ui.lock().unwrap().iter().filter(|e| matches!(e, UiEvent::Permission { task_id, .. } if *task_id == imp.task_id)).count();
        assert_eq!(cards, 0, "a tainted stage asks nobody about a protected write");
        assert!(r.issues.contains(&Issue::Tainted) && r.grade == Some(Grade::Amber), "{:?} {:?}", r.grade, r.issues);
        // Apply needs the taint confirmed.
        let patch = r.patch.clone().unwrap();
        let ack: Vec<String> = patch.flags.iter().map(|f| f.path.clone()).collect();
        let e = fx.core.run_action(&id, RunAction::Apply { patch_sha256: patch.sha256.clone(), force: false, confirm_taint: false, ack }).unwrap_err();
        assert!(e.contains("网页"), "{e}");
        fx.core.run_action(&id, RunAction::Discard).unwrap();
        wait(&fx, &id, "closed", |r| r.state == RunState::Closed);
        // Its handoff waits for the user, marked.
        let h = wait_handoff(&fx, &id);
        assert_eq!((h.status, h.flags.clone()), (memory::Status::Pending, vec!["after_web".to_string()]));
    }

    /// GP-05: a stage cannot start work that runs on after its turn (a subagent in the
    /// background, a background command): the core refuses it with a sentence for the model;
    /// the same work in the foreground is decided as usual, and so is a subagent call that says
    /// nothing about the background, as a stage's Claude Code sends it (R-1). One that asks for a
    /// worktree of its own (`isolation`) is refused: Claude Code would run git on the user's
    /// repository for it (A4-1).
    #[test]
    fn a_stage_runs_nothing_in_the_background() {
        let fx = fx("background");
        need_node();
        let id = fx.core.start_run(request(&fx, "BACKGROUND: add add().", &["implement"], true, None, json!([]))).unwrap()[0].id.clone();
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        let log = host_log(&fx, &r.attempts[0].task_id);
        let refused = |k: &str| log[k]["verdict"] == json!("deny") && log[k]["message"].as_str().is_some_and(|m| m.contains("foreground"));
        assert!(refused("agent_bg") && refused("bash_bg"), "{log}");
        assert!(!refused("agent") && !refused("agent_fg") && !refused("bash_fg"), "{log}");
        assert_eq!(log["agent_fg"]["verdict"], json!("allow"), "a subagent in the foreground is allowed as before");
        assert_eq!(log["agent"]["verdict"], json!("allow"), "R-1: a subagent call that says nothing runs in the foreground in a stage");
        // A4-1: one that asks for a worktree of the user's repository is refused by the policy.
        assert_eq!(log["agent_iso"]["verdict"], json!("deny"), "{log}");
        assert!(log["agent_iso"]["message"].as_str().is_some_and(|m| m.contains("without \"isolation\"")), "{log}");
        let ev = audit(&fx.data);
        // The user's words of the two refusals are codes (R9, the fix stage): the subagent's and the command's.
        let denied: Vec<&str> = of_type(&ev, "tool_decision").into_iter().filter(|e| e["decision"] == "deny").filter_map(|e| e["reason"].as_str()).filter(|r| r.contains("policy.stage.foreground_")).collect();
        assert_eq!(denied.len(), 2, "{denied:?}");
        assert!(denied.iter().any(|r| r.contains("policy.stage.foreground_agent")) && denied.iter().any(|r| r.contains("policy.stage.foreground_command")), "{denied:?}");
        let isolated: Vec<&Value> = of_type(&ev, "tool_decision").into_iter().filter(|e| e["decision"] == "deny" && e["tool"] == "Agent" && e["by"] == "policy" && e["reason"].as_str().is_some_and(|r| r.contains("isolation"))).collect();
        assert_eq!(isolated.len(), 1, "{isolated:?}");
        fx.core.run_action(&id, RunAction::Discard).unwrap();
        wait(&fx, &id, "closed", |r| r.state == RunState::Closed);
    }

    /// X-A: a run whose work item a new plan replaced while it worked says so at MarkItemDone,
    /// instead of skipping the item without a word.
    #[test]
    fn a_run_whose_item_was_replaced_says_so() {
        let fx = fx("item-gone");
        let mut run = stored_run(&fx, "r-item", RunState::Closing);
        run.item = Some("it-gone".into());
        run.outcome = Some(Outcome::Applied { files: 1, forced: false, patch_sha256: "s".into() });
        fx.core.runs.lock().unwrap().put(run).unwrap();
        let plan: Plan = serde_json::from_value(json!({ "phases": [{ "id": "ph-1", "name": "一", "start": "2026-12-01", "end": "2027-01-31",
            "items": [{ "id": "it-new", "title": "add", "start": "2026-12-01", "end": "2026-12-31" }] }] }))
        .unwrap();
        fx.core.save_plan(&fx.project.id, Some(plan)).unwrap();
        fx.core.mark_item_done("r-item");
        let ev = audit(&fx.data);
        let gone: Vec<&Value> = of_type(&ev, "item_not_found");
        assert_eq!((gone.len(), &gone[0]["run"], &gone[0]["item"]), (1, &json!("r-item"), &json!("it-gone")));
        assert!(of_type(&ev, "item_done").is_empty());
    }

    /// A closed run whose apply could not be undone keeps its folder (the journal and the old
    /// contents are the only copy) when old runs are pruned.
    #[test]
    fn pruning_keeps_a_run_with_an_apply_journal() {
        let raw = std::env::temp_dir().join(format!("ade-runs-prune-{}", random_hex(4)));
        let _tmp = Tmp(raw.clone());
        let dir = raw.join("runs");
        let project = Project { id: "pj-1".into(), name: "p".into(), root: raw.join("proj"), created_ms: 1, checks: vec![], setup: None, runtime: None, turn_checks: None, stop_gate: Default::default(), gate_budget_s: None  };
        let closed = |id: &str, t: u64| {
            let req: NewRun = serde_json::from_value(json!({ "name": "add", "project": "pj-1", "goal": "Add add().", "stages": [{ "kind": "implement" }], "budget_usd": 5.0 })).unwrap();
            let stages = pipeline::resolve_stages(&req, &crate::roles::builtin(), &[(crate::providers::anthropic(&crate::providers::ModelTable::builtin()), true)]).unwrap();
            let mut r = pipeline::new_run(id, &req, pipeline::build_spec(&req, stages, &project, &[]), None, 0, t);
            (r.state, r.updated_ms) = (RunState::Closed, t);
            r
        };
        let (mut s, _) = RunStore::open(&dir);
        s.put(closed("r-journal", 1)).unwrap();
        fs::create_dir_all(dir.join("r-journal").join("apply")).unwrap();
        fs::write(dir.join("r-journal").join("apply").join("journal.json"), b"{}").unwrap();
        for i in 0..CLOSED_RUNS_KEPT + 1 {
            s.put(closed(&format!("r-c{i:04}"), 100 + i as u64)).unwrap();
        }
        let gone = s.prune();
        assert_eq!(gone, ["r-c0000"]);
        assert!(s.get("r-journal").is_some() && dir.join("r-journal").join("apply").join("journal.json").is_file());
    }
    /// Starts `req` and waits until the run waits for the user, or is over.
    fn run_until_it_waits(fx: &Fx, req: NewRun) -> (String, Run) {
        let id = fx.core.start_run(req).unwrap()[0].id.clone();
        let r = wait(fx, &id, "the run to wait for the user", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        (id, r)
    }

    fn discard(fx: &Fx, id: &str) {
        fx.core.run_action(id, RunAction::Discard).unwrap();
        wait(fx, id, "discarded", |r| r.state == RunState::Closed);
    }

    /// The approval card some task waits on for a write to `file`: (task, request id).
    fn card_for(fx: &Fx, file: &str) -> (String, String) {
        let end = Instant::now() + Duration::from_secs(90);
        loop {
            let found = fx.ui.lock().unwrap().iter().find_map(|e| match e {
                UiEvent::Permission { task_id, request_id, tool, input, .. } if tool == "Write" && input["file_path"] == file => Some((task_id.clone(), request_id.clone())),
                _ => None,
            });
            if let Some(f) = found {
                return f;
            }
            assert!(Instant::now() < end, "no approval card for {file}");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// T3 (§6 S6, S8): the clean room is a fresh tree of the head commit, never the run's own.
    /// A file git ignores, left in the run's tree (as a check's side effect could leave it),
    /// makes a check pass there and nowhere else: the run's own verify passes, the clean room
    /// fails it, the run is red and Apply needs force.
    #[test]
    fn a_clean_room_is_not_the_runs_own_tree() {
        let fx = fx("plant");
        need_node();
        fs::write(fx.root.join(".gitignore"), "ignored/\n").unwrap();
        git(&fx.env, &fx.root, &["add", ".gitignore"]);
        git(&fx.env, &fx.root, &["commit", "-q", "-m", "ignore"]);
        let mut project = fx.project.clone();
        project.checks.push(Check { id: "flag".into(), name: "flag".into(), command: r"if exist ignored\flag (exit 0) else (exit 1)".into(), timeout_s: 60 });
        fx.core.save_project(project).unwrap();
        let (id, r) = run_until_it_waits(&fx, request(&fx, "PLANT: add add().", &["implement"], true, None, json!([{ "id": "flag", "must_pass": true }])));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let wt = r.wt.clone().unwrap();
        assert!(wt.path.join("ignored").join("flag").is_file(), "the run's own tree keeps what git ignores");
        let own = r.verifies.iter().find(|v| !v.clean_room).expect("the run's own verify");
        let clean = r.verifies.iter().find(|v| v.clean_room).expect("the clean room");
        assert!(own.ok && own.commit == wt.head, "{own:?}");
        assert!(!clean.ok && clean.commit == wt.head && clean.failed == ["flag"] && clean.setup_ok == Some(true), "{clean:?}");
        assert!(!Git::discover(&fx.env, &fx.root).ok(&["cat-file", "-e", &format!("{}:ignored/flag", wt.head)]), "the flag is in no commit");
        assert_eq!(r.grade, Some(Grade::Red));
        assert!(r.issues.contains(&Issue::CleanRoomFailed { ids: vec!["flag".into()] }), "{:?}", r.issues);
        // Step 6 (§4.9, Gatekeeper after M6.4): the checks failing after the implement attempt fold into its unit, which
        // was clean at its end: first-dirty and failing, exhausted when no automatic round is left.
        let a = &r.attempts[0];
        let unit = crate::ledger::read(&fx.data).0.into_iter().find(|u| u.task == a.task_id).expect("the attempt's unit");
        assert_eq!((unit.first_dirty, unit.final_state, unit.exhausted), (true, evidence::State::Failing, a.round >= r.spec.max_rounds), "{unit:?}");
        let ev = audit(&fx.data);
        let rooms: Vec<bool> = of_type(&ev, "worktree_created").iter().map(|e| e["clean_room"].as_bool().unwrap()).collect();
        assert_eq!(rooms, [false, true]);
        let patch = r.patch.clone().unwrap();
        let ack: Vec<String> = patch.flags.iter().map(|f| f.path.clone()).collect();
        let e = fx.core.run_action(&id, RunAction::Apply { patch_sha256: patch.sha256.clone(), force: false, confirm_taint: false, ack }).unwrap_err();
        assert!(e.contains("红色"), "{e}");
        assert!(!fx.root.join("src").exists() && !fx.root.join("ignored").exists(), "nothing reached the project folder");
        discard(&fx, &id);
    }

    /// F1: a stage writes tool configuration above the worktrees folder (a cargo runner that would
    /// make every later cargo test there exit 0, the clean room's included). The patch shows
    /// nothing of it; the core sees it when the stage ends, names the file, audits it and grades
    /// the run red. The same file already there when the next run starts is not held against it.
    #[test]
    fn a_run_whose_stage_changed_configuration_outside_its_tree_is_red() {
        let fx = fx("outside");
        need_node();
        let planted = fx.wts.parent().unwrap().join(".cargo").join("config.toml");
        let (id, r) = run_until_it_waits(&fx, request(&fx, "OUTSIDE: add add().", &["implement"], true, None, json!([{ "id": "has-add", "must_pass": true }])));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        assert!(planted.is_file(), "the stage wrote {}", planted.display());
        let files = vec![planted.display().to_string()];
        assert_eq!(r.grade, Some(Grade::Red), "{:?}", r.issues);
        assert_eq!(r.issues.first(), Some(&Issue::CheckEnvChanged { files: files.clone() }), "{:?}", r.issues);
        assert_eq!(r.env_changed.as_ref().map(|e| e.files.clone()), Some(files.clone()));
        assert!(r.patch.as_ref().is_some_and(|p| p.files.iter().all(|f| f.path == "src/add.js")), "the patch shows nothing of it: {:?}", r.patch);
        let ev = audit(&fx.data);
        let seen = of_type(&ev, "check_env_changed");
        assert_eq!(seen.len(), 1, "seen once, when the stage ended: {seen:?}");
        assert_eq!((seen[0]["run"].as_str(), seen[0]["when"].as_str(), &seen[0]["files"]), (Some(id.as_str()), Some("stage_end"), &json!(files)));
        assert!(seen[0]["sentence"].as_str().is_some_and(|s| s.contains(&files[0]) && s.contains("不能当真")), "{}", seen[0]);
        // A4-8: and that the file stays, so the runs after this one take it as their start.
        assert!(seen[0]["sentence"].as_str().is_some_and(|s| s.contains("之后开始的运行") && s.contains("改回去")), "{}", seen[0]);
        discard(&fx, &id);
        // The next run starts with the file there: nothing changed while it worked.
        let (next, r) = run_until_it_waits(&fx, request(&fx, "HANDIN: add add().", &["implement"], true, None, json!([{ "id": "has-add", "must_pass": true }])));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        assert!(r.env_changed.is_none() && !r.issues.iter().any(|i| matches!(i, Issue::CheckEnvChanged { .. })), "{:?}", r.issues);
        assert_ne!(r.grade, Some(Grade::Red), "{:?}", r.issues);
        assert_eq!(of_type(&audit(&fx.data), "check_env_changed").len(), 1);
        discard(&fx, &next);
    }

    /// A4-2: a stage plants the cargo runner above the worktrees folder and removes every record
    /// of its run from the data folder beside it (run.json, and the check_env.json the core used
    /// to compare with). The run's start is kept with the run in the core, so the plant is still
    /// seen and named when the stage ends, the run is red, and its record is written again.
    #[test]
    fn a_stage_that_removes_its_runs_records_cannot_hide_a_plant() {
        let fx = fx("erase");
        need_node();
        let planted = fx.wts.parent().unwrap().join(".cargo").join("config.toml");
        let (id, r) = run_until_it_waits(&fx, request(&fx, "ERASE: add add().", &["implement"], true, None, json!([{ "id": "has-add", "must_pass": true }])));
        let log = host_log(&fx, &r.attempts[0].task_id);
        assert!(log["records_before"].as_array().is_some_and(|a| a.iter().any(|f| f == "run.json")), "{log}");
        assert_eq!(log["records_after"], json!([]), "the stage removed them");
        assert!(planted.is_file());
        let files = vec![planted.display().to_string()];
        assert!(r.env_start.is_some(), "the start is kept with the run");
        assert_eq!(r.grade, Some(Grade::Red), "{:?}", r.issues);
        assert_eq!(r.issues.first(), Some(&Issue::CheckEnvChanged { files: files.clone() }), "{:?}", r.issues);
        let ev = audit(&fx.data);
        let seen = of_type(&ev, "check_env_changed");
        assert_eq!((seen.len(), &seen[0]["when"], &seen[0]["files"]), (1, &json!("stage_end"), &json!(files)), "{seen:?}");
        assert!(fx.data.join("runs").join(&id).join("run.json").is_file(), "the record is written again from the core's own");
        discard(&fx, &id);
    }

    /// T4 (§6 S7, S10): what a stage started ends with it. A process the stage left running,
    /// detached from its host, is gone once the stage is over, and the tree stays the checkpoint.
    #[test]
    fn a_process_a_stage_started_ends_with_the_stage() {
        let fx = fx("child");
        need_node();
        let (id, r) = run_until_it_waits(&fx, request(&fx, "CHILD: add add().", &["implement"], true, None, json!([])));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let a = &r.attempts[0];
        let pid = host_log(&fx, &a.task_id)["child"].as_u64().expect("the stage started a process") as u32;
        assert!(!alive(pid), "the process the stage started outlived its stage");
        let wt = r.wt.clone().unwrap();
        let committed = Git::discover(&fx.env, &fx.root).run(&["cat-file", "-p", &format!("{}:src/tick.txt", wt.head)], None).expect("its file is in the checkpoint");
        assert!(!committed.is_empty());
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(fs::read(wt.path.join("src").join("tick.txt")).unwrap(), committed, "nothing writes to the tree any more");
        assert!(of_type(&audit(&fx.data), "job_not_empty").is_empty());
        discard(&fx, &id);
    }

    /// T5 (a), §4.3 S15: a stage past its time is ended by the watchdog (here its deadline is
    /// now), and the run goes on from the facts it has.
    #[test]
    fn the_watchdog_ends_a_stage_that_runs_too_long() {
        let fx = fx("watchdog");
        need_node();
        let id = fx.core.start_run(request(&fx, "WAIT for the watchdog.", &["implement"], true, None, json!([]))).unwrap()[0].id.clone();
        let r = wait(&fx, &id, "the stage", |r| matches!(r.state, RunState::Stage { .. }));
        let task = r.live_attempt().unwrap().task_id.clone();
        let end = Instant::now() + Duration::from_secs(60);
        while host_log(&fx, &task)["waiting"] != json!(true) {
            assert!(Instant::now() < end, "the host never started");
            std::thread::sleep(Duration::from_millis(50));
        }
        fx.core.watchdog(&id, task.clone(), 0);
        let r = wait(&fx, &id, "the run after the timeout", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        let a = &r.attempts[0];
        assert_eq!((a.end, a.exit.as_deref()), (Some(EndReason::Timeout), Some("stopped")), "{a:?}");
        assert_eq!(r.state, RunState::AwaitingDecision, "it goes on from the facts");
        assert_eq!(fx.core.list_tasks()[0].state, "stopped");
        let ev = audit(&fx.data);
        assert!(of_type(&ev, "task_stop_requested").iter().any(|e| e["task_id"] == json!(task)));
        assert!(of_type(&ev, "run_stale_event").is_empty(), "the timeout was the live stage's");
        discard(&fx, &id);
    }

    /// T5 (b), §6 S6: a check that rewrites a tracked file has moved the tree. It fails, in the
    /// run's own tree and in the clean room alike, and the tree is put back each time.
    #[test]
    fn a_check_that_moves_tracked_files_fails() {
        let fx = fx("moved");
        need_node();
        let mut project = fx.project.clone();
        project.checks.push(Check { id: "rewrite".into(), name: "rewrite".into(), command: r"if exist src\add.js (echo rewritten> README.md) else (exit 0)".into(), timeout_s: 60 });
        fx.core.save_project(project).unwrap();
        let mut req = request(&fx, "Add add().", &["implement"], true, None, json!([{ "id": "rewrite", "must_pass": false }]));
        req.max_rounds = 1;
        let (id, r) = run_until_it_waits(&fx, req);
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        // At the base it changes nothing; after the implementer it rewrites README.md.
        assert!(r.baseline.iter().any(|c| c.run.id == "rewrite" && c.run.ok && !c.moved), "{:?}", r.baseline);
        let own = r.verifies.iter().find(|v| !v.clean_room).expect("the run's own verify");
        let clean = r.verifies.iter().find(|v| v.clean_room).expect("the clean room");
        for v in [own, clean] {
            let c = v.checks.iter().find(|c| c.run.id == "rewrite").unwrap();
            assert!(c.run.ok && c.moved && !v.ok && v.failed == ["rewrite"], "{v:?}");
        }
        assert_eq!(read(&r.wt.as_ref().unwrap().path, "README.md"), "# p\n", "the tree was put back");
        assert_eq!(r.grade, Some(Grade::Red));
        let ev = audit(&fx.data);
        let moved: Vec<bool> = of_type(&ev, "run_verify").iter().map(|e| e["checks"][0]["moved"].as_bool().unwrap()).collect();
        assert_eq!(moved, [true, true]);
        discard(&fx, &id);
    }

    /// T5 (c), §7.4: a stage that changes the repository's shared git config stops the run
    /// before anything else runs; Resume accepts the config as it is then (on record) and the
    /// run goes on, and at the decision Apply no longer finds a change.
    #[test]
    fn a_config_change_by_a_stage_waits_until_the_user_resumes() {
        let fx = fx("stage-config");
        need_node();
        let (id, r) = run_until_it_waits(&fx, request(&fx, "CONFIG: add add().", &["implement"], true, None, json!([])));
        let RunState::NeedsYou { why: pipeline::Why::GitConfigChanged { files }, retry } = &r.state else { panic!("{:?}", r.state) };
        assert_eq!((files.as_slice(), retry), (["config".to_string()].as_slice(), &Some(pipeline::Retry::AfterStage { attempt: 1 })));
        let before = r.wt.as_ref().unwrap().config_fp.clone();
        assert!(r.verifies.is_empty(), "no check ran on a tree whose config changed");
        assert!(fx.core.run_action(&id, RunAction::Finish).unwrap_err().contains("git 配置"));
        fx.core.run_action(&id, RunAction::Resume { extra_usd: None }).unwrap();
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let wt = r.wt.clone().unwrap();
        assert!(wt.config_fp != before && worktree::config_changed(&wt).is_none());
        let ev = audit(&fx.data);
        assert_eq!(of_type(&ev, "git_config_changed")[0]["files"], json!(["config"]));
        assert!(of_type(&ev, "run_resumed").iter().any(|e| e["run"] == json!(id) && e["config_fp"] == json!(wt.config_fp)), "{:?}", of_type(&ev, "run_resumed"));
        let patch = r.patch.clone().unwrap();
        let ack: Vec<String> = patch.flags.iter().map(|f| f.path.clone()).collect();
        assert_eq!(fx.core.apply_env(&r, &patch.sha256, &ack), Ok(()));
        discard(&fx, &id);
    }

    /// T5 (d), §7.6: Apply where the user's own file is in the way is a conflict: nothing is
    /// written, the run waits with the file named; once the user cleared it, Apply works.
    #[test]
    fn an_apply_that_conflicts_waits_and_can_be_done_again() {
        let fx = fx("conflict");
        need_node();
        let (id, r) = run_until_it_waits(&fx, request(&fx, "Add add().", &["implement"], true, None, json!([])));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        fs::create_dir_all(fx.root.join("src")).unwrap();
        fs::write(fx.root.join("src").join("add.js"), "// the user's own\n").unwrap();
        let patch = r.patch.clone().unwrap();
        let ack: Vec<String> = patch.flags.iter().map(|f| f.path.clone()).collect();
        let apply = RunAction::Apply { patch_sha256: patch.sha256.clone(), force: false, confirm_taint: false, ack };
        fx.core.run_action(&id, apply.clone()).unwrap();
        let r = wait(&fx, &id, "the conflict", |r| matches!(r.state, RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::NeedsYou { why: pipeline::Why::ApplyConflict { files: vec!["src/add.js".into()] }, retry: None });
        assert_eq!(read(&fx.root, "src/add.js"), "// the user's own\n", "nothing was written");
        let applied: Vec<Value> = of_type(&audit(&fx.data), "run_applied").into_iter().cloned().collect();
        assert_eq!((applied.len(), &applied[0]["ok"], &applied[0]["conflict"]), (1, &json!(false), &json!(["src/add.js"])));
        assert!(fx.core.run_action(&id, RunAction::Resume { extra_usd: None }).is_err(), "a conflict is not resumed, it is applied again");
        fs::remove_file(fx.root.join("src").join("add.js")).unwrap();
        fx.core.run_action(&id, apply).unwrap();
        let r = wait(&fx, &id, "closed", |r| r.state == RunState::Closed);
        assert!(matches!(r.outcome, Some(Outcome::Applied { files: 1, .. })), "{:?}", r.outcome);
        assert_eq!(read(&fx.root, "src/add.js"), "module.exports = (a, b) => a + b;\n");
    }

    /// T5 (e), §7.3, §7.5: a setup that fails stops the run before any stage, with its output;
    /// Resume prepares again. A setup that fails only in the clean room makes the run red.
    #[test]
    fn a_failed_setup_waits_for_the_user_and_a_clean_room_setup_failure_is_red() {
        let fx = fx("setup");
        need_node();
        let flag = fx.root.parent().unwrap().join("setup-may-pass");
        let mut project = fx.project.clone();
        // At a head with src/add.js it always fails; before that, until the flag exists.
        let command = format!(r#"if exist src\add.js (exit 1) else (if exist "{}" (exit 0) else (echo SETUP-OUTPUT& exit 1))"#, flag.display());
        project.checks.push(Check { id: "setup2".into(), name: "setup2".into(), command, timeout_s: 60 });
        project.setup = Some("setup2".into());
        fx.core.save_project(project).unwrap();
        let (id, r) = run_until_it_waits(&fx, request(&fx, "Add add().", &["implement"], true, None, json!([{ "id": "has-add", "must_pass": false }])));
        let RunState::NeedsYou { why: pipeline::Why::SetupFailed { error }, retry } = &r.state else { panic!("{:?}", r.state) };
        assert!(error.contains("SETUP-OUTPUT") && retry == &Some(pipeline::Retry::Prepare), "{error}");
        assert!(r.attempts.is_empty() && r.spent_usd == 0.0, "no stage before the setup worked");
        fs::write(&flag, "ok\n").unwrap();
        fx.core.run_action(&id, RunAction::Resume { extra_usd: None }).unwrap();
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let clean = r.verifies.iter().find(|v| v.clean_room).expect("the clean room");
        assert_eq!((clean.setup_ok, clean.ok), (Some(false), false));
        assert_eq!(r.grade, Some(Grade::Red));
        assert!(r.issues.contains(&Issue::CleanRoomSetupFailed), "{:?}", r.issues);
        let setups: Vec<bool> = of_type(&audit(&fx.data), "check_run").iter().filter(|e| e["purpose"] == "setup").map(|e| e["ok"].as_bool().unwrap()).collect();
        assert_eq!(setups, [false, true, false]);
        discard(&fx, &id);
    }

    /// T5 (e), §7.5, §7.6: a verify that cannot run, and a branch that cannot be made, each come
    /// back to the user with the reason; nothing is decided for them.
    #[test]
    fn a_verify_or_a_keep_that_fails_waits_for_the_user() {
        let fx = fx("fails");
        // A verify of a tree that is not the one the run recorded: a plain folder stands in.
        let mut run = stored_run(&fx, "r-verify", RunState::Verifying { clean_room: false });
        let stand_in = fx.wts.join("r-verify");
        fs::create_dir_all(&stand_in).unwrap();
        run.wt = Some(WorktreeInfo {
            path: stand_in,
            git_dir: fx.root.join(".git").join("worktrees").join("r-verify"),
            common_dir: fx.root.join(".git"),
            gitfile: String::new(),
            base: "a".repeat(40),
            base_tree: "b".repeat(40),
            head: "a".repeat(40),
            config_fp: String::new(),
            config_files: Default::default(),
            ignored_dirs: vec![],
        });
        fx.core.runs.lock().unwrap().put(run.clone()).unwrap();
        assert!(!fx.core.effect(&run, Effect::Verify { commit: "a".repeat(40), clean_room: false }));
        let r = fx.core.run_snapshot("r-verify").unwrap();
        assert!(matches!(&r.state, RunState::NeedsYou { why: pipeline::Why::VerifyFailed { .. }, retry: Some(pipeline::Retry::Verify { clean_room: false }) }), "{:?}", r.state);
        // A branch that cannot be made: its name is taken, at another commit.
        let facts = worktree::inspect(&fx.env, &fx.root, &fx.wts, true).unwrap();
        let wt = worktree::create(&fx.env, &facts.common, &fx.root, &fx.wts, "r-keep", &facts.head, true).unwrap();
        fs::write(wt.path.join("work.txt"), "work\n").unwrap();
        let scan = worktree::scan_and_snapshot(&fx.env, &wt, &fx.data.join("keep.index"), "a1 implement r1", &|_| true, &[]).unwrap();
        let mut keeping = stored_run(&fx, "r-keep", RunState::Closing);
        keeping.wt = Some(WorktreeInfo { head: scan.commit.clone(), ..wt });
        keeping.outcome = Some(Outcome::KeptBranch { branch: "ade/r-keep".into(), commit: scan.commit.clone() });
        keeping.cleanup_pending = true;
        fx.core.runs.lock().unwrap().put(keeping.clone()).unwrap();
        git(&fx.env, &fx.root, &["branch", "ade/r-keep", &facts.head]);
        assert!(!fx.core.effect(&keeping, Effect::KeepBranch));
        let r = fx.core.run_snapshot("r-keep").unwrap();
        assert!(matches!(&r.state, RunState::NeedsYou { why: pipeline::Why::KeepFailed { .. }, retry: None }), "{:?}", r.state);
        assert_eq!((r.outcome.clone(), r.cleanup_pending), (None, false), "nothing was decided");
        assert_eq!(git(&fx.env, &fx.root, &["rev-parse", "refs/heads/ade/r-keep"]), facts.head, "the branch that was there stays as it was");
        for id in ["r-verify", "r-keep"] {
            discard(&fx, id);
        }
    }

    /// T5 (f), §4.3: a host that dies without a result is started once more on its own; when it
    /// dies again the run waits for the user, who can try again. Nothing reached a model, so
    /// nothing is charged.
    #[test]
    fn a_host_that_dies_is_retried_once_then_put_to_the_user() {
        let fx = fx("crash");
        need_node();
        let (id, r) = run_until_it_waits(&fx, request(&fx, "CRASH: add add().", &["implement"], true, None, json!([])));
        assert_eq!(r.state, RunState::NeedsYou { why: pipeline::Why::HostFailed, retry: Some(pipeline::Retry::Stage { idx: 0 }) });
        assert_eq!(r.attempts.len(), 2, "one automatic retry");
        assert!(r.attempts.iter().all(|a| a.end == Some(EndReason::HostFailed) && a.exit.as_deref() == Some("failed")), "{:?}", r.attempts);
        assert_ne!(r.attempts[0].task_id, r.attempts[1].task_id);
        assert_eq!((r.spent_usd, r.attempts[0].cost_estimated), (0.0, false));
        assert!(r.attempts.iter().all(|a| host_log(&fx, &a.task_id)["crashed"] == json!(true)));
        let ev = audit(&fx.data);
        assert_eq!(of_type(&ev, "stage_started").len(), 2);
        assert!(of_type(&ev, "task_ended").iter().all(|e| e["state"] == "failed"));
        fx.core.run_action(&id, RunAction::Resume { extra_usd: None }).unwrap();
        let r = wait(&fx, &id, "the third attempt", |r| r.attempts.len() == 3 && matches!(r.state, RunState::NeedsYou { .. }));
        assert_eq!(r.state, RunState::NeedsYou { why: pipeline::Why::HostFailed, retry: Some(pipeline::Retry::Stage { idx: 0 }) });
        discard(&fx, &id);
    }

    /// T5 (g), §4.6: what the stages report spent is the run's budget. When what is left cannot
    /// fund the next stage, a run with work goes to the decision without it, marked.
    #[test]
    fn a_run_whose_budget_is_spent_goes_to_the_decision() {
        let fx = fx("budget");
        need_node();
        let mut req = request(&fx, "COSTLY: add add().", &["implement", "review"], true, None, json!([]));
        req.budget_usd = 0.3;
        let (id, r) = run_until_it_waits(&fx, req);
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        assert!((r.spent_usd - 0.29).abs() < 1e-9 && !r.attempts[0].cost_estimated, "{}", r.spent_usd);
        assert!(r.attempts.iter().all(|a| a.kind == StageKind::Implement), "the review was never started");
        assert!(r.issues.contains(&Issue::BudgetExhausted), "{:?}", r.issues);
        assert_eq!(r.grade, Some(Grade::Amber));
        discard(&fx, &id);
    }

    /// T5 (h): Finish after a stop goes to the clean room and the decision without running the
    /// stage again.
    #[test]
    fn finish_after_a_stop_goes_to_the_decision() {
        let fx = fx("finish");
        need_node();
        let id = fx.core.start_run(request(&fx, "WAIT until stopped.", &["implement"], true, None, json!([]))).unwrap()[0].id.clone();
        let r = wait(&fx, &id, "the stage", |r| matches!(r.state, RunState::Stage { .. }));
        let task = r.live_attempt().unwrap().task_id.clone();
        let end = Instant::now() + Duration::from_secs(60);
        while host_log(&fx, &task)["waiting"] != json!(true) {
            assert!(Instant::now() < end, "the host never started");
            std::thread::sleep(Duration::from_millis(50));
        }
        fx.core.run_action(&id, RunAction::Stop).unwrap();
        let r = wait(&fx, &id, "stopped", |r| matches!(r.state, RunState::NeedsYou { .. }));
        assert_eq!(r.state, RunState::NeedsYou { why: pipeline::Why::Stopped, retry: Some(pipeline::Retry::Stage { idx: 0 }) });
        fx.core.run_action(&id, RunAction::Finish).unwrap();
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::Closed));
        assert_eq!((r.state.clone(), r.attempts.len()), (RunState::AwaitingDecision, 1));
        assert!(r.verifies.iter().any(|v| v.clean_room));
        let ev = audit(&fx.data);
        assert!(of_type(&ev, "run_resumed").iter().any(|e| e["run"] == json!(id) && e["action"] == "finish"));
        assert_eq!(of_type(&ev, "run_stop_requested").len(), 1);
        discard(&fx, &id);
    }

    /// T5 (h), PL-16: the user's hand in a run, through `run_action`. A plan approved with an
    /// edited step reaches the implementer as the user's own words, beside the planner's; a
    /// rework round carries the user's note to the implementer and makes that round attended.
    #[test]
    fn the_users_plan_edits_and_rework_note_reach_the_next_stage() {
        let fx = fx("rework");
        need_node();
        let req: NewRun = serde_json::from_value(json!({
            "name": "rework", "project": fx.project.id, "goal": "Add add().", "stages": [{ "kind": "plan" }, { "kind": "implement" }],
            "checks": [], "budget_usd": 5.0, "unattended": true, "plan_approval": true,
        }))
        .unwrap();
        let (id, r) = run_until_it_waits(&fx, req);
        assert_eq!(r.state, RunState::NeedsYou { why: pipeline::Why::PlanApproval, retry: None });
        let steps = vec!["Write add".to_string(), "USER-STEP: also refuse strings".to_string()];
        fx.core.run_action(&id, RunAction::ApprovePlan { steps: Some(steps) }).unwrap();
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let imp1 = r.attempts[1].clone();
        let inputs = host_log(&fx, &imp1.task_id)["inputs"]["text"].as_str().unwrap_or("").to_string();
        assert!(inputs.contains("by=\"user\"") && inputs.contains("USER-STEP: also refuse strings"), "{inputs}");
        assert!(inputs.contains("PLANNER-SUMMARY"), "the planner's words come too, as the planner's: {inputs}");
        // Round 1 is unattended: its protected write was refused without a card.
        assert_eq!(imp1.auto_denied.iter().map(|d| d.target.as_str()).collect::<Vec<_>>(), ["package.json"]);
        // The user's rework: a note, attended.
        let note = "REWORK-NOTE: handle NaN too.";
        fx.core.run_action(&id, RunAction::Rework { note: note.into(), attended: true, extra_usd: None }).unwrap();
        let (task2, request_id) = card_for(&fx, "package.json");
        assert_ne!(task2, imp1.task_id, "round 2 asks the user, round 1 did not");
        fx.core.respond_permission(&task2, &request_id, false).unwrap();
        let r = wait(&fx, &id, "round 2's decision", |r| r.round == 2 && matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let imp2 = r.attempts.last().unwrap();
        assert_eq!((imp2.kind, imp2.round, imp2.task_id.as_str()), (StageKind::Implement, 2, task2.as_str()));
        let log2 = host_log(&fx, &task2);
        assert!(log2["prompt"].as_str().is_some_and(|p| p.ends_with(&format!("Note from the user for this round:\n{note}"))), "{}", log2["prompt"]);
        assert!(log2["system"].as_str().is_some_and(|b| b.contains("because the user asked for another round") && !b.contains("unattended")), "{}", log2["system"]);
        let ev = audit(&fx.data);
        let rework = of_type(&ev, "run_rework");
        assert_eq!((rework.len(), &rework[0]["attended"], &rework[0]["note_sha256"]), (1, &json!(true), &json!(sha256_hex(note.as_bytes()))));
        assert_eq!(of_type(&ev, "run_plan_decided")[0]["edited"], json!(true));
        discard(&fx, &id);
    }

    /// T5 (i), §4.3: an approval the user gives after the stage handed in does not count: the
    /// answer is a refusal by the seal, and the write it would have allowed is not kept.
    #[test]
    fn an_approval_that_comes_after_the_seal_is_refused() {
        let fx = fx("sealed");
        need_node();
        let id = fx.core.start_run(request(&fx, "SEAL-LATE: add add().", &["implement"], false, None, json!([]))).unwrap()[0].id.clone();
        let (task, request_id) = card_for(&fx, "package.json");
        let end = Instant::now() + Duration::from_secs(60);
        while host_log(&fx, &task)["submit"]["ok"] != json!(true) {
            assert!(Instant::now() < end, "the stage did not hand in");
            std::thread::sleep(Duration::from_millis(50));
        }
        fx.core.respond_permission(&task, &request_id, true).unwrap();
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let late = host_log(&fx, &task)["late"].clone();
        assert!(late["verdict"] == json!("deny") && late["message"].as_str().is_some_and(|m| m.contains("already submitted")), "{late}");
        let decided: Vec<(String, String)> = of_type(&audit(&fx.data), "tool_decision")
            .into_iter()
            .filter(|e| e["request_id"] == json!(request_id))
            .map(|e| (e["decision"].as_str().unwrap().to_string(), e["by"].as_str().unwrap().to_string()))
            .collect();
        assert_eq!(decided, [("ask".to_string(), "policy".to_string()), ("deny".to_string(), "sealed".to_string())]);
        let shown = fx.ui.lock().unwrap().iter().any(|e| matches!(e, UiEvent::PermissionResolved { request_id: rid, by, .. } if *rid == request_id && by == "sealed"));
        assert!(shown, "the card says the seal refused it");
        assert_eq!(r.patch.as_ref().unwrap().files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["src/add.js"]);
        discard(&fx, &id);
    }

    /// T5 (j), §5.5 S13: words of a task that could see notes kept from third-party services
    /// never reach a third-party stage, which gets the core's facts instead and is not shown
    /// those notes; the run's handoff is kept from third parties too.
    #[test]
    fn a_third_party_stage_gets_no_words_of_a_task_that_saw_private_notes() {
        let fx = fx("private");
        need_node();
        let remote: Provider = serde_json::from_value(json!({
            "id": "", "name": "Remote", "protocol": "openai", "base_url": "https://api.example.com/v1", "auth": "bearer", "models": ["m1"], "local": false,
        }))
        .unwrap();
        let remote = fx.core.save_provider(remote).unwrap().provider;
        // A random test key, never a real one: nothing calls this service.
        fx.core.set_provider_key(&remote.id, &format!("test-key-{}", random_hex(8))).unwrap();
        let note = crate::MemoryInput { id: None, project: Some(fx.project.id.clone()), kind: Kind::Fact, text: "PRIVATE-NOTE: the codename is Bluebird.".into(), no_third_party: true };
        fx.core.save_memory(note).unwrap();
        let req: NewRun = serde_json::from_value(json!({
            "name": "private", "project": fx.project.id, "goal": "Add add().",
            "stages": [{ "kind": "plan" }, { "kind": "implement" }, { "kind": "review", "provider": remote.id, "model": "m1" }],
            "checks": [], "budget_usd": 5.0, "unattended": true,
        }))
        .unwrap();
        let (id, r) = run_until_it_waits(&fx, req);
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let (plan, imp, rev) = (&r.attempts[0], &r.attempts[1], &r.attempts[2]);
        assert_eq!((plan.kind, imp.kind, rev.kind), (StageKind::Plan, StageKind::Implement, StageKind::Review));
        assert!(plan.artifact.as_ref().is_some_and(|x| x.saw_private) && imp.private_in, "{plan:?} {imp:?}");
        assert!(r.spec.stages[2].third_party && !rev.private_in);
        let shown = |task: &str| host_log(&fx, task)["system"].as_str().unwrap_or("").contains("PRIVATE-NOTE");
        assert!(shown(&plan.task_id) && !shown(&rev.task_id));
        let inputs = host_log(&fx, &rev.task_id)["inputs"]["text"].as_str().unwrap_or("").to_string();
        assert!(inputs.contains("[withheld") && !inputs.contains("PLANNER-SUMMARY") && !inputs.contains("Write add"), "{inputs}");
        assert!(inputs.contains("src/add.js"), "the core's facts still come: {inputs}");
        discard(&fx, &id);
        let h = wait_handoff(&fx, &id);
        assert!(h.no_third_party, "{h:?}");
    }

    // ----- step 6: evidence in pipelines (docs/anti-laziness-spec.md §4.6, §4.7, §6.1 M6.3) ----------

    /// §6.1 `attempt_evidence_is_recorded`: the core's evidence of an implement attempt's change is kept on the attempt
    /// and audited; a stub handed in as complete goes back with the unfinished line named as a quoted path; a failed scan
    /// that is resumed makes the evidence again.
    #[test]
    fn attempt_evidence_is_recorded() {
        let fx = fx("evidence");
        need_node();
        let (id, r) = run_until_it_waits(&fx, request(&fx, "EVIDENCE: add add().", &["implement"], true, None, json!([])));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let e1 = r.attempts[0].evidence.as_ref().expect("the attempt's evidence");
        let hits: Vec<(&str, &str, u32, evidence::Mode, bool)> = e1.hits.iter().map(|h| (h.rule.as_str(), h.path.as_str(), h.line, h.mode, h.by_agent)).collect();
        assert_eq!(hits, [("stub.not_implemented", "src/add.js", 1, evidence::Mode::Block, true)]);
        assert_eq!((&e1.scan, e1.stop_pushes, e1.level, e1.added_lines), (&evidence::ScanState::Done, 0, evidence::Level::Standard, 1));
        assert_eq!(r.loops.first().map(|l| l.cause.clone()), Some(pipeline::Cause::Evidence { attempt: 1, gaps: 1, open: 0 }));
        let a2 = &r.attempts[1];
        let block = host_log(&fx, &a2.task_id)["system"].as_str().unwrap_or("").to_string();
        assert!(block.contains("the change was handed in unfinished: 1 unfinished line (\"src/add.js\":1)."), "{block}");
        assert!(a2.evidence.as_ref().is_some_and(|e| e.hits.is_empty()), "{:?}", a2.evidence);
        assert!(!r.issues.iter().any(|i| matches!(i, Issue::GapsRemain { .. })), "{:?}", r.issues);
        let ev = audit(&fx.data);
        let lines = of_type(&ev, "attempt_evidence");
        assert_eq!(lines.len(), 2);
        assert_eq!((&lines[0]["hits"]["block"], &lines[0]["status"], &lines[1]["hits"]["block"]), (&json!(1), &json!("complete"), &json!(0)));
        // A failed scan of the last attempt, resumed: scanned again, and its evidence made again.
        let mut stored = r.clone();
        stored.attempts[1].evidence = None;
        stored.state = RunState::NeedsYou { why: pipeline::Why::ScanFailed { error: "held".into() }, retry: Some(pipeline::Retry::Scan { attempt: 2 }) };
        fx.core.runs.lock().unwrap().put(stored).unwrap();
        fx.core.run_action(&id, RunAction::Resume { extra_usd: None }).unwrap();
        let r = wait(&fx, &id, "the decision after the rescan", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        assert!(r.attempts[1].evidence.as_ref().is_some_and(|e| e.hits.is_empty() && e.added_lines == 1), "{:?}", r.attempts[1].evidence);
        assert_eq!(of_type(&audit(&fx.data), "attempt_evidence").len(), 3);
        discard(&fx, &id);
    }

    /// Gatekeeper after M6.4: a run keeps the evidence rules it started with (§3.3: saved rules apply to tasks and runs
    /// started afterwards), for its own scans and its stages' tasks. The stub rule turned off on the rules page right after
    /// the start: the run's attempt still finds the stub and sends the change back.
    #[test]
    fn a_run_keeps_the_rules_it_started_with() {
        let fx = fx("frozen");
        need_node();
        let id = fx.core.start_run(request(&fx, "EVIDENCE: add add().", &["implement"], true, None, json!([]))).unwrap()[0].id.clone();
        fx.core.set_rule_mode("stub.not_implemented", None, evidence::Mode::Off).unwrap();
        assert_ne!(fx.core.run_rules_of(&id).sha256, fx.core.rules().sha256, "the run kept the rules it started with");
        let r = wait(&fx, &id, "the decision", |r| matches!(r.state, RunState::AwaitingDecision | RunState::NeedsYou { .. } | RunState::Closed));
        let first = r.attempts[0].evidence.as_ref().expect("the attempt's evidence");
        assert_eq!(first.hits.iter().map(|h| (h.rule.as_str(), h.mode)).collect::<Vec<_>>(), [("stub.not_implemented", evidence::Mode::Block)]);
        assert_eq!(r.loops.first().map(|l| l.cause.clone()), Some(pipeline::Cause::Evidence { attempt: 1, gaps: 1, open: 0 }));
        discard(&fx, &id);
    }

    /// M6.4 (§4.9): each stage attempt's unit in the ledger (its run, kind, hand-in, hits; the checks after it folded in),
    /// and the stage's strictness, measured or pinned at its first start and frozen for its later attempts: in the run's
    /// spec, each attempt's evidence, its units and the audit (once per stage).
    #[test]
    fn stage_strictness_and_units() {
        let fx = fx("strictness");
        need_node();
        let checks = json!([{ "id": "has-add", "must_pass": true }]);
        let (id, r) = run_until_it_waits(&fx, request(&fx, "EVIDENCE: add add().", &["implement"], true, None, checks.clone()));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let s = r.spec.stages[0].evidence.clone().expect("frozen at the stage's first start");
        assert_eq!((s.level, &s.why), (evidence::Level::Standard, &evidence::LevelWhy::ColdStart { n: 0, n_min: fx.core.rules().strictness.n_min }));
        assert!(r.attempts.iter().all(|a| a.evidence.as_ref().is_some_and(|e| e.level == evidence::Level::Standard)));
        let units = crate::ledger::read(&fx.data).0;
        let mine: Vec<&evidence::Unit> = units.iter().filter(|u| u.run.as_deref() == Some(id.as_str())).collect();
        assert_eq!(mine.len(), 2, "one line per attempt: {mine:?}");
        let first = (mine[0].kind.as_str(), mine[0].task.as_str(), mine[0].claimed_done, mine[0].first_dirty, mine[0].final_state, mine[0].hits_block);
        assert_eq!(first, ("implement", r.attempts[0].task_id.as_str(), true, true, evidence::State::Gaps, 1));
        assert_eq!(mine[0].shown.get("stub.not_implemented").map(|s| s.len()), Some(1));
        assert_eq!((mine[1].first_dirty, mine[1].final_state, mine[1].project.as_deref()), (false, evidence::State::Passed, Some(fx.project.id.as_str())), "its checks passed after it");
        let ev = audit(&fx.data);
        let frozen = of_type(&ev, "strictness");
        assert_eq!(frozen.len(), 1, "once per stage: {frozen:?}");
        assert_eq!((&frozen[0]["run"], &frozen[0]["stage"], &frozen[0]["level"], &frozen[0]["why"]["kind"]), (&json!(id), &json!("implement"), &json!("standard"), &json!("cold_start")));
        discard(&fx, &id);
        // Pinned strict in its runtime: the next run's stage starts strict, and every attempt and unit of it keeps that.
        let (rt, provider, model) = (mine[0].runtime.clone(), mine[0].provider.clone(), mine[0].model.clone());
        fx.core.set_model_strictness(&rt, &provider, &model, evidence::Pin::Strict).unwrap();
        let (id2, r2) = run_until_it_waits(&fx, request(&fx, "EVIDENCE: add add().", &["implement"], true, None, checks));
        let s2 = r2.spec.stages[0].evidence.clone().unwrap();
        assert_eq!((s2.level, &s2.why, s2.knobs), (evidence::Level::Strict, &evidence::LevelWhy::Pinned { level: evidence::Level::Strict }, fx.core.rules().knobs(evidence::Level::Strict)));
        assert_eq!(r2.attempts.iter().map(|a| a.evidence.as_ref().map(|e| e.level)).collect::<Vec<_>>(), [Some(evidence::Level::Strict); 2]);
        let levels: Vec<evidence::Level> = crate::ledger::read(&fx.data).0.iter().filter(|u| u.run.as_deref() == Some(id2.as_str())).map(|u| u.level).collect();
        assert_eq!(levels, [evidence::Level::Strict; 2]);
        discard(&fx, &id2);
    }

    /// §6.1 `stage_stop_gate_then_nudge`: a stage that stops before it submits is pushed back (counted, at most the cap),
    /// with the push naming its submit tool as the runtime names it; past the cap the stop goes, and the core's nudge after
    /// the turn is as before; a stage that used up its submit calls stops at once; without a settle gate the same text goes
    /// as the next message after the turn ends.
    #[test]
    fn stage_stop_gate_then_nudge() {
        let fx = fx("stopgate");
        need_node();
        let push = crate::action::render_tools(&pipeline::stage_push_text(StageKind::Implement), Some("mcp__ade__{id}"));
        let nudge = crate::action::render_tools(&pipeline::nudge_text(StageKind::Implement), Some("mcp__ade__{id}"));
        let (id, r) = run_until_it_waits(&fx, request(&fx, "SETTLE: add add().", &["implement"], true, None, json!([])));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let a = &r.attempts[0];
        let log = host_log(&fx, &a.task_id);
        assert_eq!((&log["first"]["continue"], &log["first"]["message"]), (&json!(true), &json!(push)));
        assert!(push.contains("mcp__ade__submit_change") && !push.contains("ask"), "{push}");
        assert_eq!((&log["second"]["continue"], &log["sealed"]["continue"]), (&json!(false), &json!(false)));
        assert_eq!((&log["nudge"], &log["submit"]["ok"]), (&json!(nudge), &json!(true)));
        assert!(a.nudged && a.evidence.as_ref().is_some_and(|e| e.stop_pushes == 1), "{:?}", a.evidence);
        let ev = audit(&fx.data);
        let decisions: Vec<(&Value, &Value)> = of_type(&ev, "stop_decision").iter().filter(|e| e["run"] == json!(id)).map(|e| (&e["decision"], &e["pushes"])).collect();
        assert_eq!(decisions, [(&json!("push"), &json!(1)), (&json!("allow"), &json!(1)), (&json!("allow"), &json!(1))]);
        assert_eq!(of_type(&ev, "stage_nudged").len(), 1);
        let shown = fx.ui.lock().unwrap().iter().any(|e| matches!(e, UiEvent::Agent { task_id, event } if *task_id == a.task_id && event["kind"] == "pushed" && event["n"] == 1));
        assert!(shown, "the push is shown on the stage");
        discard(&fx, &id);
        // Its submit calls used up: no push.
        let mut req = request(&fx, "SETTLE TIRED: add add().", &["implement"], true, None, json!([]));
        req.max_rounds = 1;
        let (id, r) = run_until_it_waits(&fx, req);
        let log = host_log(&fx, &r.attempts[0].task_id);
        assert_eq!((&log["first"]["continue"], &log["second"]["continue"]), (&json!(false), &json!(false)));
        let ev = audit(&fx.data);
        assert!(of_type(&ev, "stop_decision").iter().filter(|e| e["run"] == json!(id)).all(|e| e["decision"] == "allow" && e["pushes"] == 0));
        discard(&fx, &id);
        // No settle gate: the push is the next message after the turn ends, counted alike.
        let (id, r) = run_until_it_waits(&fx, request(&fx, "NOSETTLE: add add().", &["implement"], true, None, json!([])));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let a = &r.attempts[0];
        let log = host_log(&fx, &a.task_id);
        assert_eq!((&log["push"], &log["nudge"], &log["submit"]["ok"]), (&json!(push), &json!(nudge), &json!(true)));
        assert!(a.nudged && a.evidence.as_ref().is_some_and(|e| e.stop_pushes == 1), "{:?}", a.evidence);
        assert!((a.cost_usd - 0.03).abs() < 1e-9, "the last figure the session reported: {}", a.cost_usd);
        discard(&fx, &id);
    }

    /// §6.1 `review_coverage_by_hunks`: a review is taken only after every changed hunk of the code and test files was
    /// read, by a read whose line range (its map's `read_range`) covers it or a view_changes page that held it whole;
    /// generated files are listed as not reviewed.
    #[test]
    fn review_coverage_by_hunks() {
        let fx = fx("coverage");
        need_node();
        let (id, r) = run_until_it_waits(&fx, request(&fx, "COVERAGE: add add().", &["implement", "review"], true, None, json!([])));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let rev = r.attempts.iter().find(|a| a.kind == StageKind::Review).expect("a review");
        let log = host_log(&fx, &rev.task_id);
        let said = |k: &str| (log[k]["ok"].clone(), log[k]["text"].as_str().unwrap_or("").to_string());
        let unread = "Read the change first: 2 changed hunks were not read: src/add.js lines 1 to 3; src/b.js line 1 (mcp__ade__view_changes shows them). Read each with a line range that covers it, or page through mcp__ade__view_changes, then submit again.";
        assert_eq!(said("early"), (json!(false), unread.to_string()));
        assert_eq!(said("partial"), (json!(false), unread.to_string()), "lines 1 and 2 read, not line 3");
        assert_eq!((&log["part"]["verdict"], &log["rest"]["verdict"], &log["view"]["ok"], &log["submit"]["ok"]), (&json!("allow"), &json!("allow"), &json!(true), &json!(true)));
        assert_eq!(rev.artifact.as_ref().map(|x| x.not_reviewed.clone()), Some(vec!["dist/bundle.js".to_string()]));
        let ev = audit(&fx.data);
        let gates: Vec<(&Value, &Value)> = of_type(&ev, "submission_refused").iter().map(|e| (&e["gate"], &e["missing"])).collect();
        assert_eq!(gates, [(&json!("review_coverage"), &json!(2)), (&json!("review_coverage"), &json!(2))]);
        discard(&fx, &id);
        // A read's lines by its tool map's `read_range`: Claude Code's and pi's offset and limit count lines from 1; a read
        // without them covers the file; a read of a map `read_range` does not list covers no hunk.
        let now = fx.core.rules();
        let rules = &*now;
        for map in ["claude-code@0123456789ab", "pi@0123456789ab"] {
            assert_eq!(pipeline::read_span(rules, map, &json!({ "path": "src/add.js", "offset": 3, "limit": 5 })), Some((3, Some(7))), "{map}");
            assert_eq!(pipeline::read_span(rules, map, &json!({ "path": "src/add.js", "offset": 40 })), Some((40, None)), "{map}");
            assert_eq!(pipeline::read_span(rules, map, &json!({ "path": "src/add.js" })), Some((1, None)), "{map}");
        }
        assert_eq!(pipeline::read_span(rules, "opencode@0123456789ab", &json!({ "filePath": "src/add.js", "offset": 3, "limit": 5 })), None);
    }

    /// §6.1 `tester_change_gate`: a tester's submission is taken only after it changed a test file.
    #[test]
    fn tester_change_gate() {
        let fx = fx("tester");
        need_node();
        let (id, r) = run_until_it_waits(&fx, request(&fx, "TESTERCHANGE: add add().", &["implement", "test"], true, None, json!([])));
        assert_eq!(r.state, RunState::AwaitingDecision, "{:?}", r.issues);
        let t = r.attempts.iter().find(|a| a.kind == StageKind::Test).expect("a test stage");
        let log = host_log(&fx, &t.task_id);
        assert_eq!((&log["early"]["ok"], &log["early"]["text"]), (&json!(false), &json!("No test file changed in this stage: write or extend tests first, then submit again.")));
        assert_eq!(log["submit"]["ok"], json!(true));
        let ev = audit(&fx.data);
        let gates: Vec<&Value> = of_type(&ev, "submission_refused").iter().map(|e| &e["gate"]).collect();
        assert_eq!(gates, [&json!("tester_change")]);
        discard(&fx, &id);
    }

    /// §6.1 `dismiss_regrades`: a hit of the final patch is dismissed by the run's own action; the run is graded again at
    /// once, the dismissal kept in the dismissals' file (by: run) and audited; an unknown hit is refused in the catalog's
    /// words. (A dismissal while a stage works: `pipeline::route_evidence_cases`.)
    #[test]
    fn dismiss_regrades() {
        let fx = fx("dismiss");
        need_node();
        let mut req = request(&fx, "EVIDENCE: add add().", &["implement"], true, None, json!([]));
        req.max_rounds = 1;
        let (id, r) = run_until_it_waits(&fx, req);
        assert_eq!((r.state.clone(), r.grade), (RunState::AwaitingDecision, Some(Grade::Red)), "{:?}", r.issues);
        assert_eq!(r.issues.first(), Some(&Issue::GapsRemain { n: 1 }), "{:?}", r.issues);
        let hit = r.patch.as_ref().and_then(|p| p.hits.iter().find(|h| h.mode == evidence::Mode::Block)).expect("the stub in the patch").clone();
        assert_eq!((hit.rule.as_str(), hit.path.as_str(), hit.line), ("stub.not_implemented", "src/add.js", 1));
        let unknown = fx.core.run_action(&id, RunAction::DismissEvidence { hit: Some("nope".into()), rule: None, reason: crate::DismissReason::FalseAlarm }).unwrap_err();
        assert_eq!(unknown, crate::msg!("evidence.hit.unknown").to_string());
        let after = fx.core.run_action(&id, RunAction::DismissEvidence { hit: Some(hit.id.clone()), rule: None, reason: crate::DismissReason::FalseAlarm }).unwrap();
        assert_eq!(after.state, RunState::AwaitingDecision);
        assert!(!after.issues.iter().any(|i| matches!(i, Issue::GapsRemain { .. })) && after.grade != Some(Grade::Red), "{:?} {:?}", after.grade, after.issues);
        let file = fx.data.join(crate::checkq::EVIDENCE_DIR).join(crate::stopgate::DISMISSED_FILE);
        let lines: Vec<Value> = fs::read_to_string(&file).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(lines.len(), 1);
        let l = &lines[0];
        assert_eq!((&l["hit"], &l["rule"], &l["reason"], &l["by"], &l["project"]), (&json!(hit.id), &json!("stub.not_implemented"), &json!("false_alarm"), &json!("run"), &json!(fx.project.id)));
        let ev = audit(&fx.data);
        let audited: Vec<(&Value, &Value, &Value)> = of_type(&ev, "evidence_dismissed").iter().map(|e| (&e["hit"], &e["reason"], &e["error"])).collect();
        assert_eq!(audited, [(&json!(hit.id), &json!("false_alarm"), &Value::Null)], "written, so no error");
        discard(&fx, &id);
    }
}
