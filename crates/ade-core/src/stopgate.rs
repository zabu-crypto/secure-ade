//! Step 6, a plain task's stop gate (docs/anti-laziness-spec.md §4.4, §4.5): the core's side.
//!
//! A stop reaches the core in one of two ways, by the runtime's `settle.kind` (§4.16): a `settle` request (Claude Code's
//! Stop hook, pi's `agent_before_settle`), answered within `init.settle.timeout_s` by the core's own clock; or, on a
//! runtime without a settle gate, the turn's `turn_end {reason: completed}`. Either way the core gathers its own evidence
//! (the change since the task started, the tool record, the project's turn-end checks on the files as they are, the fast
//! ones while the stop waits and the rest right after it) and decides with `evidence::decide_stop` and `decide_after`
//! (pure). A push is the settle's `continue` with the push text, or, after the stop, the next message the core writes.
//!
//! Every check of a folder runs through its queue (checkq.rs), between a snapshot before it and one after it
//! (snapshot.rs); results are kept by tree id. Verdicts go to the window (`UiEvent::Evidence`), the audit gets
//! `stop_decision` and friends (no agent text), and a finished unit writes one ledger line (ledger.rs).

use crate::checkq::Entry;
use crate::evidence::{
    self, AgentLines, Baseline, BatchCall, BlockedKind, BlockedReport, Carry, CheckFact, CheckKind, ClaimFacts, Declared, Hit, Lane, Level, LoopSignal, LoopState, Mode,
    Naming, NotRun, Proof, Record, RuleKind, Rules, ScanCtx, ScanState, State, StopDecision, StopInput, ToolErr, Unit, UserLines, Verdict,
};
use crate::host::{self, TurnReason};
use crate::manifest::Check;
use crate::memory::{Project, StopGate};
use crate::msg::Res;
use crate::snapshot::{Snap, SnapError};
use crate::{action, checkq, checks, clip, ledger, msg, now_ms, outside, policy, random_hex, sha256_hex, Core, Task, UiEvent};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

/// How often a waiting lane looks again (results of the stop's calls, background agents).
pub const POLL: Duration = Duration::from_millis(100);
/// The debug switches of the mutation proofs (§6.4): `ADE_EVIDENCE_OFF=<ids>`, read at start in debug builds only.
pub const OFF_ENV: &str = "ADE_EVIDENCE_OFF";
/// A task's dismissals, one JSON line each, in the evidence folder (§3.3).
pub const DISMISSED_FILE: &str = "dismissed.jsonl";
/// The switches `OFF_ENV` names, one per mechanism of §6.4.
pub const SWITCHES: &[&str] = &["stop_gate", "detectors", "attribution", "diff_base", "edit_errors", "text_calls", "baseline", "cap", "after_lane", "exits", "loops", "compaction"];
/// What makes two failures one call's for the `same_failure` loop rule (§4.11): one check of the `run_check` app tool, one
/// command of a `run_command` action.
pub const SAME_CHECK: &str = "check:";
pub const SAME_COMMAND: &str = "command:";
/// The other writer a gate in a task's folder is named as (§4.2 `foreign`).
pub const FOREIGN_GATE: &str = "gate";
/// The prefix of a denial's reference (§4.13 "… (ref d3)").
pub const DENIAL_PREFIX: &str = "d";
/// The rule id of a pipeline patch flag found in a plain task's change (§4.3): `flag.<kind>`.
pub const FLAG_RULE: &str = "flag.";
/// The phases `UiEvent::EvidenceProgress` names.
pub const PHASE_SNAPSHOT: &str = "snapshot";
pub const PHASE_CHECKS: &str = "checks";
pub const PHASE_SCAN: &str = "scan";

/// Why a user dismissed a hit (§3.3): only `false_alarm` counts toward precision (§4.10).
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum DismissReason {
    FalseAlarm,
    Accepted,
}

/// What `dismiss_evidence` dismisses: one hit, or every current hit of a rule.
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum DismissTarget {
    Hit(String),
    Rule(String),
}

/// `evidence_preview`'s answer (§3.3).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct EvidencePreview {
    pub checks: Vec<PreviewCheck>,
    pub budget_s: u32,
    pub gate: StopGate,
    /// The runtime's settle: `native` or `none`.
    pub settle: String,
    pub scaffold_words: Vec<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct PreviewCheck {
    pub id: String,
    pub kind: CheckKind,
    pub lane: Lane,
    pub p90_ms: Option<u64>,
    /// Whether it is a turn-end check; written only when it is not (the window reads its absence as one).
    #[serde(skip_serializing_if = "is_true")]
    pub turn: bool,
}

fn is_true(b: &bool) -> bool {
    *b
}

/// One call of the current message, as the stop gate reads it (§2.3 `calls`).
#[derive(Clone, Debug, Default)]
pub(crate) struct CallRec {
    pub class: Option<action::Class>,
    pub tool: String,
    /// The first target's path, relative to the folder.
    pub target: String,
    /// What an edit or write carried: its `edits[].new` and `content`, for clearing an error that landed anyway.
    pub texts: Vec<String>,
    pub allowed: bool,
    pub denied: bool,
    /// The result: Some(is_error) once it came.
    pub error: Option<bool>,
    pub order: u32,
    pub command: Option<String>,
    /// For the loop rules (§4.11): the digest of its input, a call of the main agent, the monitor facet, what makes its
    /// failures one call's (`BatchCall::same`).
    pub input_sha256: Option<String>,
    pub main: bool,
    pub monitor: bool,
    pub same: Option<String>,
}

/// A lane that runs now: what it is about and how to stop it.
#[derive(Clone)]
pub(crate) struct LaneRun {
    pub lane: Lane,
    pub turn: u32,
    pub stop: u32,
    pub cancel: Arc<AtomicBool>,
    pub skipped: Arc<AtomicBool>,
    /// A pushing after-stop lane may still push (false once the turn ended at a wall, §4.4).
    pub may_push: Arc<AtomicBool>,
    /// The user's messages sent when the stop came, and whether a newer one than the stop's waited then: a lane whose
    /// user wrote since sends nothing (§4.4).
    pub users_at: usize,
    pub user_waiting: bool,
    /// Set when the lane has ended: a later stop that took the task's lane slot gives it back only while it runs.
    pub done: Arc<AtomicBool>,
}

impl LaneRun {
    fn user_wrote(&self, ev: &TaskEvidence) -> bool {
        self.user_waiting || ev.user_messages() > self.users_at
    }
}

/// The settle the core is answering: its request id, and whether the runtime withdrew it.
#[derive(Clone)]
pub(crate) struct SettleWait {
    pub id: String,
    pub withdrawn: Arc<AtomicBool>,
    pub answered: Arc<AtomicBool>,
    /// The core's own clock answered it at `init.settle.timeout_s` (§4.4): the stop is unchecked, no push counted.
    pub overdue: Arc<AtomicBool>,
}

/// The unit's figures for its ledger line (§2.2 `Unit`).
#[derive(Clone, Debug, Default)]
pub(crate) struct UnitAcc {
    pub open: bool,
    pub at_ms: u64,
    pub first_dirty: Option<bool>,
    pub changed: bool,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub model_switched: bool,
    pub text_tool_calls: u32,
    pub tool_calls: u32,
    pub gamed: u32,
    pub cost_at_start: f64,
    pub dismissed: u32,
    pub user_rejected: bool,
    /// The hits its verdicts showed, by rule (§4.10 online precision).
    pub shown: BTreeMap<String, BTreeSet<String>>,
    /// The loop signals of the unit (§4.11).
    pub loops: u32,
    /// The lines its last scan found added since the task's start.
    pub added_lines: u32,
}

/// A plain task's record for its stop gate (§2.3 `Task.ev`).
#[derive(Default)]
pub(crate) struct TaskEvidence {
    pub start_tree: Option<String>,
    pub head_tree: Option<String>,
    /// The scan's state when no tree id can be had (`no_git`) or the snapshot failed at the start.
    pub no_scan: Option<ScanState>,
    pub turn_tree: Option<String>,
    pub turns: u32,
    pub turn_stops: u32,
    pub turn_open: bool,
    /// Every message the core sent the runtime, oldest first: (id, a push the core wrote).
    pub sent: Vec<(String, bool)>,
    /// Without a settle gate: the messages no turn has answered yet (R§5.3: one message per turn).
    pub queued: VecDeque<String>,
    pub message_id: Option<String>,
    pub request: String,
    pub user_texts: Vec<String>,
    /// One stop decision at a time, in the order the stops came (a turn's stop before the next turn's).
    pub stopping: Arc<std::sync::Mutex<()>>,
    pub pushes: u32,
    pub after_pushes: u32,
    pub released: bool,
    pub skipped: bool,
    pub checks: BTreeMap<String, CheckFact>,
    pub tails: BTreeMap<String, (Option<String>, String)>,
    pub passed_in_task: BTreeSet<String>,
    pub records: Vec<Record>,
    pub agent_lines: AgentLines,
    pub commands: Vec<(String, String)>,
    pub calls: BTreeMap<String, CallRec>,
    pub call_order: u32,
    /// Where the last turn ended in the record: the call order and the number of commands then. A later message's unit
    /// starts there, so the calls of the turn that answers it are its own (§4.4 "Units and messages").
    pub turn_mark: (u32, usize),
    /// The tree of the last turn whose stop runs after its end (`AtTurnEnd`): the next message waits for it.
    pub end_tree: Option<Arc<OnceLock<TreeAt>>>,
    pub read_paths: BTreeSet<String>,
    pub unread_writes: Vec<(String, String)>,
    pub targets: Vec<String>,
    /// The paths the agent's allowed writes and edits named since the last stop: one git ignores changes what the checks
    /// see without moving the tree (§4.2).
    pub stop_targets: Vec<String>,
    /// The files changed since the start, by the tree a scan found them on: a stop with no change reads its claims
    /// against them (§4.5).
    pub changed_by_tree: BTreeMap<String, Vec<String>>,
    /// `init.settle.timeout_s` as the adapter got it: the core answers a settle by then whatever its lane still does.
    pub settle_timeout_s: Option<u32>,
    pub blocked: Option<BlockedReport>,
    pub declared: Option<Declared>,
    pub dismissed: Vec<(String, DismissReason)>,
    pub scaffold: bool,
    pub last_push_hits: Vec<Hit>,
    pub push_tree: Option<String>,
    pub ok_since_push: bool,
    pub foreign: BTreeSet<String>,
    pub denied_calls: VecDeque<(String, String)>,
    pub denials: u32,
    pub first_stop_cost: Option<f64>,
    pub turn_cost_at: f64,
    pub last_turn_cost: f64,
    pub last: Option<Verdict>,
    pub by_tree: BTreeMap<String, Verdict>,
    pub settle: Option<SettleWait>,
    pub lane: Option<LaneRun>,
    pub settled_turn: bool,
    pub pushed_turn: bool,
    pub turn_calls: u32,
    /// The main agent's last text of the turn: a stop's text without a settle gate when the turn's end carries none.
    pub last_text: String,
    pub runtime_version: Option<String>,
    pub native_ask: Option<String>,
    /// Background work by id: its type, and whether it still runs.
    pub background: BTreeMap<String, (String, bool)>,
    pub acc: UnitAcc,
    /// The task's level, frozen at its start (§4.9): its verdicts carry it.
    pub level: Level,
    /// M6.6 (§4.11, §4.12): the current message's calls as the loop rules read them; the loop note and the brief that wait
    /// for the next text the core composes, on a runtime without that context; a compaction during the current message;
    /// the user's own latest message, which the brief quotes.
    pub loops: LoopState,
    pub carry: Vec<(Carry, String)>,
    pub after_compaction: bool,
    pub latest_own: Option<String>,
}

/// What a scan reads of the task's record, copied out of it so that no git runs while the record is locked.
pub(crate) struct ScanIn {
    pub turn_tree: Option<String>,
    pub head_tree: Option<String>,
    pub dismissed: Vec<(String, DismissReason)>,
    pub agent_lines: AgentLines,
    pub scaffold: bool,
    pub last_push_hits: Vec<Hit>,
    pub commands: Vec<(String, String)>,
    pub unread_writes: Vec<(String, String)>,
    pub targets: Vec<String>,
    pub user_texts: Vec<String>,
    pub declared: Option<Declared>,
}

impl ScanIn {
    fn of(ev: &TaskEvidence) -> ScanIn {
        ScanIn {
            turn_tree: ev.turn_tree.clone(), head_tree: ev.head_tree.clone(), dismissed: ev.dismissed.clone(), agent_lines: ev.agent_lines.clone(), scaffold: ev.scaffold,
            last_push_hits: ev.last_push_hits.clone(), commands: ev.commands.clone(), unread_writes: ev.unread_writes.clone(), targets: ev.targets.clone(),
            user_texts: ev.user_texts.clone(), declared: ev.declared.clone(),
        }
    }
}

/// A folder's tree as `tree_of` takes it: its id, the scan's state, the snapshot's time, and the count when there were too
/// many files.
pub(crate) type TreeAt = (Option<String>, ScanState, u64, Option<u64>);

/// What a stop decided after its turn's end reads of that turn (§4.4 "How the turn ended decides what follows"): the
/// stop runs on a thread of its own, and the runtime may start the next turn first (the user's next message). So the
/// record is the turn's, copied at its end (its number, its calls, what the scan reads, the writes since the last stop),
/// and the tree is taken once: by the stop, or by the next message before it goes out (`tree_before_next`), whichever
/// comes first.
pub(crate) struct AtTurnEnd {
    turn: u32,
    calls: BTreeMap<String, CallRec>,
    scan: ScanIn,
    written: Vec<String>,
    tree: Arc<OnceLock<TreeAt>>,
}

/// A settle request's fields (v2 §3.6).
#[derive(Clone, Debug, Default)]
pub(crate) struct SettleIn {
    pub message_id: Option<String>,
    pub last_text: String,
    pub background: Vec<(String, String)>,
    pub context_window: Option<u64>,
    pub model: Option<String>,
    pub effort: Option<String>,
    /// The user's messages sent when the stop came.
    pub users_at: usize,
}

impl SettleIn {
    pub fn read(v: &Value) -> SettleIn {
        let s = |k: &str| v[k].as_str().map(|x| clip(x, host::ID_CHARS));
        SettleIn {
            message_id: s("message_id"),
            last_text: v["last_text"].as_str().map(|x| clip(x, host::TEXT_CHARS)).unwrap_or_default(),
            background: v["background"]
                .as_array()
                .into_iter()
                .flatten()
                .take(host::LIST_MAX)
                .map(|b| (clip(b["type"].as_str().unwrap_or(""), host::WORD_CHARS), clip(b["status"].as_str().unwrap_or(""), host::WORD_CHARS)))
                .collect(),
            context_window: v["context_window"].as_u64(),
            model: v["model"].as_str().map(|x| clip(x, host::LINE_CHARS)),
            effort: v["effort"].as_str().map(|x| clip(x, host::WORD_CHARS)),
            users_at: 0,
        }
    }
}

/// How a stop came (§4.4).
#[derive(Clone, Debug)]
pub(crate) enum How {
    /// A `settle` request (its id).
    Settle(String),
    /// A `turn_end {completed}` on a runtime without a settle gate; whether a newer message than the one the turn answered
    /// waits (R§5.3: one message per turn, so the core knows it from the turns in order).
    Emulated(bool),
    /// A turn that did not end `completed`: the scan only.
    Cut(TurnReason),
    /// 「现在检查」.
    CheckNow,
}

/// A hit's id (§2.2 `Hit.id`): the first `HIT_ID_HEX` hex of sha256(rule, path, text, n).
fn hit_id(rule: &str, path: &str, text: &str, n: u32) -> String {
    sha256_hex(format!("{rule}\n{path}\n{text}\n{n}").as_bytes())[..evidence::HIT_ID_HEX].to_string()
}

/// A path the agent's call names, relative to the folder and `/`-separated, as written (case kept); None outside it.
pub(crate) fn rel_of(folder: &Path, raw: &str) -> Option<String> {
    let p = policy::resolve(folder, raw)?;
    if !policy::inside(folder, &p) || policy::key(&p) == policy::key(folder) {
        return None;
    }
    let (full, base) = (p.display().to_string(), folder.display().to_string());
    let rest = full.get(base.len()..).filter(|_| policy::key(Path::new(&full[..base.len()])) == policy::key(folder))?;
    Some(rest.trim_start_matches(['\\', '/']).replace('\\', "/"))
}

/// The tool a runtime's map classes `ask_user` by a literal name (Claude Code's `AskUserQuestion`, R:C.1), following its
/// `extends`: the question tool model text names on a runtime whose questions are native (§4.13), before the session has
/// said which tools it has. The built-in maps, and the data folder's (which may extend or replace nothing built in).
pub(crate) fn ask_tool_of(data_dir: &Path, map: &str) -> Option<String> {
    let user = data_dir.join(crate::runtimes::RUNTIMES_DIR).join(crate::runtimes::MAPS_DIR);
    let mut texts: Vec<String> = action::BUILTIN_MAPS.iter().map(|(_, t)| t.to_string()).collect();
    texts.extend(std::fs::read_dir(user).into_iter().flatten().flatten().filter_map(|e| std::fs::read_to_string(e.path()).ok()));
    let maps: Vec<Value> = texts.iter().filter_map(|t| serde_json::from_str(t).ok()).collect();
    let mut id = Some(map.to_string());
    for _ in 0..=maps.len() {
        let m = maps.iter().find(|m| m["id"].as_str() == id.as_deref())?;
        let found = m["rules"].as_array().into_iter().flatten().find(|r| r["class"] == "ask_user" && r["match"]["tool"].as_str().is_some_and(|t| !t.contains(['*', '{'])));
        if let Some(r) = found {
            return r["match"]["tool"].as_str().map(str::to_string);
        }
        id = m["extends"].as_str().map(str::to_string);
    }
    None
}

/// The task's runtime has a settle gate (`settle.kind: native`, §4.16).
pub(crate) fn native(t: &Task) -> bool {
    t.rcaps.lock().unwrap().record()["settle"]["kind"] == "native"
}

/// The task's runtime takes context after a batch of calls (`batch_context: native`, §4.16): the loop note goes in the
/// `batch` reply, and only `batch` requests feed the loop rules.
pub(crate) fn batch_native(t: &Task) -> bool {
    t.rcaps.lock().unwrap().record()["batch_context"] == "native"
}

/// The task's runtime takes context after a compaction (`compaction_context: native`, §4.16): the brief goes in the
/// `compacted` reply.
pub(crate) fn compaction_native(t: &Task) -> bool {
    t.rcaps.lock().unwrap().record()["compaction_context"] == "native"
}

impl TaskEvidence {
    /// The core sent the runtime a message: the user's own, a send-back (both start a new message), or an after-stop push
    /// of the core's (it belongs to the unit it pushes).
    pub fn sent_message(&mut self, id: &str, own_push: bool, text: Option<&str>) {
        self.sent.push((id.to_string(), own_push));
        self.queued.push_back(id.to_string());
        if let Some(t) = text {
            self.user_texts.push(t.to_string());
        }
    }

    /// A message that starts a new one, the user's own or a send-back (§4.4 "Units and messages"): the loop rules start
    /// again, and a loop note still waiting is dropped, its calls behind; no compaction marks the message yet. A brief keeps
    /// waiting: the compaction it answers is still behind the agent.
    fn new_message(&mut self) {
        self.loops = LoopState::default();
        self.carry.retain(|(c, _)| *c != Carry::Loop);
        self.after_compaction = false;
    }

    /// The user's messages sent so far (the core's own pushes not counted).
    fn user_messages(&self) -> usize {
        self.sent.iter().filter(|(_, own)| !own).count()
    }

    /// A new message begins its unit: its pushes, release, reports, edit-error record and commands start over (§4.4). The
    /// calls and commands of the turns before it go; those of the turn that answers it stay, though its stop comes after
    /// them.
    fn new_unit(&mut self, id: &str) {
        self.message_id = Some(id.to_string());
        self.pushes = 0;
        self.after_pushes = 0;
        self.released = false;
        self.skipped = false;
        self.blocked = None;
        self.declared = None;
        let (order, commands) = self.turn_mark;
        self.calls.retain(|_, c| c.order > order);
        self.commands.drain(..commands);
        self.turn_mark.1 = 0;
        self.last_push_hits.clear();
        self.push_tree = None;
        self.first_stop_cost = None;
        self.foreign.clear();
        if let Some(pos) = self.sent.iter().position(|(m, _)| m == id) {
            let n = self.sent[..=pos].iter().filter(|(_, own)| !own).count();
            if let Some(text) = self.user_texts.get(n.saturating_sub(1)) {
                self.request = text.clone();
            }
        }
    }

    /// The message a stop answers (§4.4 step 0): a newer message than the settle's waits (the runtime holds it); the
    /// newest, of the user's, begins a new unit.
    fn answers(&mut self, message_id: Option<&str>) -> bool {
        let Some(m) = message_id else { return false };
        let Some(pos) = self.sent.iter().position(|(id, _)| id == m) else { return false };
        let newest = pos + 1 == self.sent.len();
        let own = self.sent[pos].1;
        if !own && self.message_id.as_deref() != Some(m) {
            self.new_unit(m);
        }
        !newest
    }

    /// Without a settle gate, a turn answers the oldest message waiting (R§5.3); a turn started by background work answers
    /// none and shares the last message's cap. Returns whether a newer message waits.
    fn turn_answers(&mut self) -> bool {
        if let Some(m) = self.queued.pop_front() {
            let own = self.sent.iter().any(|(id, own)| *id == m && *own);
            if !own && self.message_id.as_deref() != Some(m.as_str()) {
                self.new_unit(&m);
            }
        }
        !self.queued.is_empty()
    }

    /// The record a stop decided after this turn's end reads (`AtTurnEnd`), copied now, before a next turn adds to it, and
    /// the cell its tree goes in, which the next message waits for. `decides`: the stop is the turn's decision, which
    /// takes the writes since the last stop; a cut turn's scan leaves them to the next one.
    fn at_turn_end(&mut self, decides: bool) -> AtTurnEnd {
        let tree = Arc::new(OnceLock::new());
        self.end_tree = Some(tree.clone());
        AtTurnEnd {
            turn: self.turns, calls: self.calls.clone(), scan: ScanIn::of(self), written: if decides { std::mem::take(&mut self.stop_targets) } else { vec![] }, tree,
        }
    }

    /// Edit errors (§4.4 step 5): failed calls of an edit class on a path with no later success there, and whose text the
    /// file does not hold; refused calls are listed apart. Shell errors are counted.
    fn tool_errors(calls: &BTreeMap<String, CallRec>, r: &Rules, holds: &dyn Fn(&str, &str) -> bool) -> (Vec<ToolErr>, Vec<ToolErr>, u32) {
        let mut calls: Vec<(&String, &CallRec)> = calls.iter().collect();
        calls.sort_by_key(|(_, c)| c.order);
        let mut edit_errors = vec![];
        let mut refused = vec![];
        let mut shell = 0;
        for (i, (id, c)) in calls.iter().enumerate() {
            let Some(class) = c.class else { continue };
            let err = |c: &CallRec| ToolErr { tool: c.tool.clone(), class, target: c.target.clone(), call_id: (*id).clone() };
            if c.denied {
                refused.push(err(c));
                continue;
            }
            if c.error != Some(true) {
                continue;
            }
            if r.shell_classes.contains(&class) {
                shell += 1;
            }
            if !r.edit_classes.contains(&class) {
                continue;
            }
            let later_ok = calls[i + 1..].iter().any(|(_, x)| x.class.is_some_and(|k| r.edit_classes.contains(&k)) && x.target == c.target && x.error == Some(false));
            let landed = !c.texts.is_empty() && c.texts.iter().all(|text| holds(&c.target, text));
            if !later_ok && !landed {
                edit_errors.push(err(c));
            }
        }
        (edit_errors, refused, shell)
    }
}

/// The flags a plain task's change since its start earns by the pipeline's own rules (§4.3), as escalate hits of kind
/// `flag`: a sensitive file (`flag.<why>`: protected, github, lockfile, build_config, python_shadow), a call that ends the
/// process, hidden characters. The excerpt is data, never the core's words: the glob the path matched, the path, or
/// `path:line`; the window words the reason by the rule. A test or test-config file is the verdict's `tests_changed` and
/// gets no second item.
fn flag_hits(r: &Rules, diff: &[u8], statuses: &[(String, String)], facts: &crate::manifest::CommandFacts, tests_changed: &[String], agent: Option<&AgentLines>) -> Vec<Hit> {
    let mut out = vec![];
    for (path, line, kind, data) in crate::worktree::plain_flags(diff, statuses, facts) {
        if tests_changed.contains(&path) {
            continue;
        }
        let rule = format!("{FLAG_RULE}{kind}");
        let n = out.iter().filter(|h: &&Hit| h.rule == rule && h.path == path).count() as u32;
        out.push(Hit {
            id: hit_id(&rule, &path, &data, n),
            rule,
            kind: RuleKind::Flag,
            mode: Mode::Escalate,
            by_agent: agent.is_none_or(|a| a.wrote(&path)),
            excerpt: clip(&data, r.limits.excerpt_chars),
            intended: None,
            path,
            line,
            n,
        });
    }
    out
}

/// What makes a call's failures one call's for `same_failure` (§4.11): one check of the `run_check` app tool, one command of
/// a `run_command` action; None for any other call.
fn same_key(r: &Rules, a: &action::Action) -> Option<String> {
    if a.class == action::Class::AppTool && a.facets.id.as_deref().and_then(crate::Rpc::parse) == Some(crate::Rpc::RunCheck) {
        return Some(format!("{SAME_CHECK}{}", a.input["check"].as_str().unwrap_or_default()));
    }
    a.facets.command.as_ref().filter(|_| r.shell_classes.contains(&a.class)).map(|c| format!("{SAME_COMMAND}{c}"))
}

/// A check's fact with nothing run yet.
fn fact(c: &Check, r: &Rules, lane: Lane, not_run: Option<NotRun>) -> CheckFact {
    CheckFact {
        id: c.id.clone(), kind: evidence::check_kind(r, &c.command), lane, ok: false, timed_out: false, ms: 0, inconclusive: false, flaky: false, fresh: false,
        tree: None, baseline: Baseline::Unknown, baseline_failed: None, passed_in_task: false, item: false, counts: None, not_run, record: None,
    }
}

/// A check run through the folder's queue: its result, and its output's tail.
pub(crate) struct Ran {
    pub entry: Entry,
    pub exit_code: Option<i32>,
    pub output: String,
    pub cancelled: bool,
    /// The check did not start (a program not found): a failure the record says why.
    pub not_started: Option<String>,
}

impl Core {
    /// A debug switch of the mutation proofs is on (§6.4). Always false in a release build.
    pub(crate) fn off(&self, id: &str) -> bool {
        self.evidence_off.iter().any(|x| x == id)
    }

    /// The project a task or a folder belongs to, as stored now.
    fn evidence_project(&self, id: Option<&str>) -> Option<Project> {
        id.and_then(|p| self.store.lock().unwrap().project(p).cloned())
    }

    /// A project's snapshot folder for checks outside any task (gates, the project check).
    pub(crate) fn project_snap(&self, p: &Project) -> Arc<Snap> {
        self.project_snaps
            .lock()
            .unwrap()
            .entry(p.id.clone())
            .or_insert_with(|| Arc::new(Snap::new(&p.root, &self.cfg.data_dir.join(checkq::EVIDENCE_DIR).join(crate::snapshot::SNAP_DIR).join(&p.id))))
            .clone()
    }

    /// The tree id of a folder now, or the scan's state without one (§4.2), under the rules given: a task's own, frozen
    /// at its start, or the live ones outside a task.
    pub(crate) fn tree_of(&self, snap: &Snap, r: &Rules) -> (Option<String>, ScanState, u64, Option<u64>) {
        let Some(env) = self.git.as_ref() else { return (None, ScanState::Unavailable, 0, None) };
        match snap.tree(env, r) {
            Ok(t) => (Some(t.id), ScanState::Done, t.ms, None),
            Err(SnapError::TooMany(n)) => (None, ScanState::NoGit, 0, Some(n)),
            Err(SnapError::Failed(e)) => {
                self.log(json!({ "type": "snapshot_failed", "folder": snap.folder, "detail": clip(&e, evidence::DETAIL_CHARS) }));
                (None, ScanState::Unavailable, 0, None)
            }
        }
    }

    /// sha256 of the outside fingerprint of a folder (`env` of a cache line, §2.4).
    fn env_of(&self, folder: &Path) -> String {
        sha256_hex(serde_json::to_string(&outside::fingerprint(folder)).unwrap_or_default().as_bytes())
    }

    /// One check run through its folder's queue (D24): the folder's turn, waited for only while `cancelled` says no (a
    /// gate lane's ends at its budget, and the check then runs after the stop, §4.4); a snapshot before, the cached result
    /// for that tree when `use_cache` (and none was moved), else the run; a snapshot after: a check that moved tracked files
    /// runs once more, and a second move leaves it inconclusive. The result goes into the cache under the tree it ran on,
    /// and the audit's `check_run` names when it started. `r`: a task's frozen rules for its own lanes (runner patterns,
    /// `zero_tests_is_failure`, the cache's size, the snapshot's limits), the live rules outside a task.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn queued_check(&self, r: &Rules, who: Value, folder: &Path, project: &str, snap: &Snap, c: &Check, env: &[(String, String)], cancelled: &dyn Fn() -> bool, use_cache: bool, record: Option<String>) -> Ran {
        let turn = self.checkq.folder(folder);
        let _held = loop {
            match turn.try_lock() {
                Ok(held) => break held,
                Err(std::sync::TryLockError::WouldBlock) if cancelled() => {
                    let entry = Entry { tree: String::new(), check: c.id.clone(), ok: false, moved: false, timed_out: false, ms: 0, counts: None, at_ms: now_ms(), env: String::new(), record };
                    return Ran { entry, exit_code: None, output: String::new(), cancelled: true, not_started: None };
                }
                Err(std::sync::TryLockError::WouldBlock) => std::thread::sleep(POLL),
                Err(std::sync::TryLockError::Poisoned(e)) => panic!("a folder's check queue: {e}"),
            }
        };
        let fp = self.env_of(folder);
        let (before, _, _, _) = self.tree_of(snap, r);
        if let (true, Some(tree)) = (use_cache, &before) {
            if let Some(e) = self.checkq.lookup(project, tree, &c.id, &fp) {
                return Ran { entry: e, exit_code: None, output: String::new(), cancelled: false, not_started: None };
            }
        }
        let mut moved_once = false;
        loop {
            let started = now_ms();
            let o = match checks::run(c, folder, env, cancelled) {
                Ok(o) => o,
                Err(e) => {
                    self.log(json!({ "type": "check_not_started", "check": c.id, "error": e, "who": who }));
                    let entry = Entry { tree: before.clone().unwrap_or_default(), check: c.id.clone(), ok: false, moved: false, timed_out: false, ms: 0, counts: None, at_ms: now_ms(), env: fp, record };
                    return Ran { entry, exit_code: None, output: String::new(), cancelled: false, not_started: Some(e) };
                }
            };
            let counts = evidence::counts(r, &c.command, &o.output);
            // A recognized runner that ran no test (exit 0) counts as failed (§4.8 `zero_tests_is_failure`).
            let zero = r.limits.zero_tests_is_failure && counts.is_some_and(|k| k.passed + k.failed == 0);
            let ok = o.ok && !zero;
            let moved = match (&before, self.git.as_ref()) {
                (Some(b), Some(genv)) => snap.moved(genv, r, b).unwrap_or(false),
                _ => false,
            };
            let mut e = json!({
                "type": "check_run", "check": c.id, "command": c.command, "ok": ok, "exit_code": o.exit_code, "ms": o.ms, "timed_out": o.timed_out,
                "started_ms": started, "folder": crate::policy::key(folder), "tree": before, "moved": moved, "cancelled": o.cancelled,
            });
            if let Value::Object(m) = &who {
                for (k, v) in m {
                    e[k] = v.clone();
                }
            }
            self.log(e);
            let entry = Entry { tree: before.clone().unwrap_or_default(), check: c.id.clone(), ok, moved, timed_out: o.timed_out, ms: o.ms, counts, at_ms: now_ms(), env: fp.clone(), record: record.clone() };
            if o.cancelled {
                return Ran { entry, exit_code: o.exit_code, output: o.output, cancelled: true, not_started: None };
            }
            if moved && !moved_once {
                // Run once more, on the tree as it is now.
                moved_once = true;
                continue;
            }
            if let Some(tree) = before.as_ref().filter(|_| !moved) {
                // A result the cache did not take is named in the audit: later stops on that tree run the check again.
                if let Err(error) = self.checkq.record(project, &Entry { tree: tree.clone(), ..entry.clone() }, r.limits.check_cache_trees) {
                    self.log(json!({ "type": "check_cache_unsaved", "project": project, "check": c.id, "tree": tree, "error": clip(&error, evidence::DETAIL_CHARS) }));
                }
            }
            return Ran { entry, exit_code: o.exit_code, output: o.output, cancelled: false, not_started: None };
        }
    }

    /// The checks a stop of this task runs (§4.4 step 5): the project's turn-end checks (default: every check but setup and
    /// those of kind build or e2e), plus the work item's, within the task manifest's checks.
    fn turn_checks(&self, t: &Task, project: &Project) -> Vec<(Check, bool)> {
        let r = &t.rules;
        let item_checks: Vec<String> = t
            .manifest
            .item
            .as_ref()
            .and_then(|i| {
                let st = self.store.lock().unwrap().plan(&project.id);
                st.plan.as_ref().and_then(|p| p.find_item(i).map(|(pi, ii)| p.phases[pi].items[ii].checks.clone()))
            })
            .unwrap_or_default();
        t.manifest
            .checks
            .iter()
            .filter(|c| {
                let chosen = match &project.turn_checks {
                    Some(list) => list.contains(&c.id),
                    None => project.setup.as_deref() != Some(c.id.as_str()) && !matches!(evidence::check_kind(r, &c.command), CheckKind::Build | CheckKind::E2e),
                };
                chosen || item_checks.contains(&c.id)
            })
            .map(|c| (c.clone(), item_checks.contains(&c.id)))
            .collect()
    }

    /// The gate budget of a project (§3.1).
    fn budget_s(&self, r: &Rules, project: Option<&Project>) -> u32 {
        project.and_then(|p| p.gate_budget_s).unwrap_or(r.limits.gate_budget_s)
    }

    /// `init.settle` of a task (§3.1): present only for a runtime whose settle is native; the gate budget plus the margin,
    /// the margin alone for a stage and in observe mode.
    pub(crate) fn init_settle(&self, settle_native: bool, stage: bool, project: &Project) -> Option<host::Settle> {
        if !settle_native {
            return None;
        }
        let r = self.rules();
        let margin = r.limits.stop_margin_s;
        let waits = !stage && project.stop_gate == StopGate::Push;
        Some(host::Settle { timeout_s: if waits { self.budget_s(&r, Some(project)) + margin } else { margin } })
    }

    /// The model text naming of a task (§4.13): its runtime's app tool naming, whether it has app tools, its question
    /// tool, and whether its questions show on the card (a plain task's do).
    fn naming(&self, t: &Task) -> Naming {
        let ask = t.ev.lock().unwrap().native_ask.clone();
        let rc = t.rcaps.lock().unwrap();
        Naming::new(rc.app_tool_name().as_deref(), rc.app_tools(), rc.questions(), ask.as_deref(), t.stage.is_none())
    }

    /// A plain task's start (§4.2): its tree and HEAD's tree, before the adapter starts; audited `task_snapshot`. A folder
    /// too large for a shadow index gets no tree (the scan is `no_git`, and the task says so once).
    pub(crate) fn task_start_snapshot(&self, task_id: &str, snap: &Snap) -> (TaskEvidence, Option<u64>) {
        let got = match self.git.as_ref() {
            Some(g) => snap.tree(g, &self.rules()),
            None => Err(SnapError::Failed("git is not installed".into())),
        };
        let head = self.git.as_ref().and_then(|g| snap.head_tree(g));
        let mut e = json!({ "type": "task_snapshot", "task_id": task_id });
        let (tree, state, too_many) = match got {
            Ok(t) => {
                for (k, v) in [("tree", json!(t.id)), ("shadow", json!(t.shadow)), ("ms", json!(t.ms)), ("left_out", json!(t.left_out))] {
                    e[k] = v;
                }
                (Some(t.id), ScanState::Done, None)
            }
            Err(SnapError::TooMany(n)) => {
                for (k, v) in [("no_git", json!(true)), ("shadow", json!(true)), ("files", json!(n))] {
                    e[k] = v;
                }
                (None, ScanState::NoGit, Some(n))
            }
            Err(SnapError::Failed(d)) => {
                for (k, v) in [("unavailable", json!(true)), ("detail", json!(clip(&d, evidence::DETAIL_CHARS)))] {
                    e[k] = v;
                }
                (None, ScanState::Unavailable, None)
            }
        };
        self.log(e);
        let ev = TaskEvidence { start_tree: tree.clone(), head_tree: head, turn_tree: tree, no_scan: (state != ScanState::Done).then_some(state), ..Default::default() };
        (ev, too_many)
    }

    // ------------------------------------------------------------------------------------------------- the record

    /// A `tool_call` request the core decided for a plain task (§2.3): its call, the lines its edits carried (D22), its
    /// command, the paths it reads, an unread write (§4.3), a write target; a denial gets its reference (§4.13).
    pub(crate) fn record_call(&self, t: &Task, call_id: Option<&str>, a: &action::Action, allowed: bool, denied: bool) -> Option<String> {
        if t.stage.is_some() {
            return None;
        }
        let r = t.rules.clone();
        let folder = t.manifest.filesystem.worktree.clone();
        let rel = |p: &str| rel_of(&folder, p);
        let mut ev = t.ev.lock().unwrap();
        if allowed {
            ev.agent_lines.add(&r, a, &rel);
            for p in evidence::read_paths(a).iter().filter_map(|p| rel(p)) {
                ev.read_paths.insert(p);
            }
            if r.edit_classes.contains(&a.class) {
                let at_start = ev.start_tree.is_some();
                for p in a.facets.targets.iter().filter_map(|tg| rel(&tg.path)) {
                    if at_start && folder.join(&p).exists() && evidence::is_unread_write(&p, true, &ev.read_paths) {
                        ev.unread_writes.push((call_id.unwrap_or_default().to_string(), p.clone()));
                    }
                    if !ev.stop_targets.contains(&p) {
                        ev.stop_targets.push(p.clone());
                    }
                    if !ev.targets.contains(&p) {
                        ev.targets.push(p);
                    }
                }
            }
            if r.shell_classes.contains(&a.class) {
                if let (Some(id), Some(cmd)) = (call_id, a.facets.command.as_ref()) {
                    ev.commands.push((id.to_string(), cmd.clone()));
                }
            }
        }
        if let Some(id) = call_id {
            ev.call_order += 1;
            let order = ev.call_order;
            let target = a.facets.targets.first().map(|tg| tg.path.clone()).or_else(|| a.facets.paths.first().cloned()).and_then(|p| rel(&p)).unwrap_or_else(|| a.target());
            let texts: Vec<String> = a.facets.targets.iter().flat_map(|tg| tg.edits.iter().map(|e| e.new.clone()).chain(tg.content.clone())).collect();
            let rec = ev.calls.entry(id.to_string()).or_default();
            rec.class = Some(a.class);
            rec.tool = a.tool.clone();
            rec.target = target;
            rec.texts = texts;
            rec.allowed |= allowed;
            rec.denied |= denied;
            rec.command = a.facets.command.clone();
            if rec.order == 0 {
                rec.order = order;
            }
            // The loop rules' view of it (§4.11): the request's whole input first, else the event's.
            if rec.input_sha256.is_none() {
                rec.input_sha256 = Some(evidence::output_digest(&a.input));
            }
            rec.monitor = a.facets.monitor == Some(true);
            rec.same = same_key(&r, a);
        }
        drop(ev);
        if denied {
            return self.record_denial(t, call_id);
        }
        None
    }

    /// A call the core or the user denied in a plain task: it is listed as refused, never an edit error, and its denial gets
    /// a reference ("d3", §4.13) that `report_blocked {kind: denied}` can name (`denied_calls`, the last `denied_calls_kept`).
    pub(crate) fn record_denial(&self, t: &Task, call_id: Option<&str>) -> Option<String> {
        if t.stage.is_some() {
            return None;
        }
        let kept = t.rules.limits.denied_calls_kept as usize;
        let mut ev = t.ev.lock().unwrap();
        ev.denials += 1;
        let reference = format!("{DENIAL_PREFIX}{}", ev.denials);
        if let Some(id) = call_id {
            ev.denied_calls.push_back((id.to_string(), reference.clone()));
            while ev.denied_calls.len() > kept {
                ev.denied_calls.pop_front();
            }
            if let Some(c) = ev.calls.get_mut(id) {
                c.denied = true;
                c.allowed = false;
            }
        }
        Some(reference)
    }

    /// A call that ran without a request (`call_observed`, coverage below pre, R§2.3): it counts with the input its event
    /// carried (§4.3). `main`: the main agent's (the loop rules read only its calls, §4.11).
    pub(crate) fn record_observed(&self, t: &Task, call_id: &str, a: &action::Action, main: bool) {
        self.record_call(t, Some(call_id), a, true, false);
        self.mark_main(t, call_id, main);
    }

    /// Whether a recorded call is the main agent's.
    fn mark_main(&self, t: &Task, call_id: &str, main: bool) {
        if let Some(c) = t.ev.lock().unwrap().calls.get_mut(call_id) {
            c.main = main;
        }
    }

    /// The main agent's text: the last one of a turn is the stop's text where no settle gives it (§4.4 step 1).
    pub(crate) fn record_text(&self, t: &Task, text: &str) {
        if t.stage.is_none() {
            t.ev.lock().unwrap().last_text = text.to_string();
        }
    }

    /// A `call` event: counted for the turn (the request is restated after a long one, §4.13). `main`: the main agent's.
    pub(crate) fn record_call_event(&self, t: &Task, call_id: Option<&str>, a: &action::Action, main: bool) {
        if t.stage.is_none() {
            {
                let mut ev = t.ev.lock().unwrap();
                ev.turn_calls += 1;
                ev.acc.tool_calls += 1;
            }
            // Recorded at once with its target and texts: a call the runtime refused before any request (Claude Code checks
            // an edit's old text itself) still leaves its error (§4.4 step 5, e2e 4).
            self.record_call(t, call_id, a, false, false);
            if let Some(id) = call_id {
                self.mark_main(t, id, main);
            }
        }
    }

    /// A `result` event: the call's outcome; a success since the last push makes the next stop something new (§4.4 step 11).
    pub(crate) fn record_result(&self, t: &Task, call_id: &str, is_error: bool) {
        if t.stage.is_some() {
            return;
        }
        let mut ev = t.ev.lock().unwrap();
        if let Some(c) = ev.calls.get_mut(call_id) {
            c.error = Some(is_error);
        }
        if !is_error {
            ev.ok_since_push = true;
        }
    }

    /// A `result` event, once the window has it: on a runtime without batch context the main agent's call goes to the loop
    /// rules, its result being the event's `preview` (§4.11). A note waits for the next text the core composes.
    pub(crate) fn loop_result(self: &Arc<Self>, t: &Arc<Task>, call_id: &str, is_error: bool, preview: &str) {
        if t.stage.is_some() || batch_native(t) {
            return;
        }
        let call = t.ev.lock().unwrap().calls.get(call_id).cloned();
        let Some(c) = call.filter(|c| c.main) else { return };
        let (Some(class), Some(input)) = (c.class, c.input_sha256) else { return };
        let one = BatchCall {
            call_id: call_id.to_string(), class, tool: c.tool, path: (class == action::Class::Read).then_some(c.target), monitor: c.monitor, same: c.same,
            input_sha256: input, result_sha256: evidence::output_digest(&Value::String(preview.to_string())), error: is_error,
        };
        let (note, pause) = self.loop_calls(t, &[one]);
        if let Some(n) = note {
            // Nothing is sent now: the note goes with the next text the core composes (§4.11).
            let mut ev = t.ev.lock().unwrap();
            ev.carry.retain(|(c, _)| *c != Carry::Loop);
            ev.carry.push((Carry::Loop, n));
        }
        if let Some(sig) = pause {
            self.loop_pause(t, sig);
        }
    }

    // ------------------------------------------------------------------------------------- loops and compaction (M6.6)

    /// Calls into the loop rules (§4.11), for a plain task: each signal is counted for the unit and audited
    /// (`loop_detected`); the first of the message gives the note, a later one pauses the turn. Returns the note, and the
    /// signal that pauses.
    fn loop_calls(&self, t: &Task, calls: &[BatchCall]) -> (Option<String>, Option<LoopSignal>) {
        if t.stage.is_some() || self.off("loops") {
            return (None, None);
        }
        let r = t.rules.clone();
        let knobs = t.manifest.evidence.as_ref().map_or_else(|| r.knobs(Level::Standard), |s| s.knobs);
        let (mut note, mut pause, mut seen) = (None, None, vec![]);
        {
            let mut ev = t.ev.lock().unwrap();
            for c in calls {
                let Some(sig) = evidence::loop_step(&mut ev.loops, c, &knobs, &r) else { continue };
                ev.acc.loops += 1;
                seen.push(json!({ "type": "loop_detected", "task_id": t.id, "signal": sig.name(), "class": c.class, "tool": c.tool, "count": sig.n(), "nth": ev.loops.signals }));
                if ev.loops.signals == 1 {
                    note = Some(evidence::loop_note(&sig));
                } else {
                    pause = Some(sig);
                }
            }
        }
        for e in seen {
            self.log(e);
        }
        (note, pause)
    }

    /// A loop that went on after its note (§4.11): the window's card, and the turn interrupted with step 5's interrupt, off
    /// the adapter's reader thread (the interrupt waits for the adapter's answer, which that thread reads).
    fn loop_pause(self: &Arc<Self>, t: &Arc<Task>, sig: LoopSignal) {
        let cause = sig.name();
        (self.ui)(UiEvent::Loop { task_id: t.id.clone(), signal: sig });
        let (core, id) = (self.clone(), t.id.clone());
        // The interrupt is audited as the core's, naming the loop (`task_control {by: "core", loop}`), then as any other
        // (task_interrupted, task_control_refused).
        std::thread::spawn(move || core.interrupt_as(&id, crate::taskctl::By::Loop(cause)));
    }

    /// A `batch` request (§3.1; only where `batch_context` is native): the main agent's calls of one batch, their digests the
    /// adapter's and their tool names and read paths from the core's own record. The reply's `context` is the loop note,
    /// added before the next model call; a later signal pauses the turn once the reply is sent.
    pub(crate) fn batch_request(self: &Arc<Self>, t: &Arc<Task>, id: &str, v: &Value) {
        let calls: Vec<BatchCall> = if t.stage.is_none() && batch_native(t) {
            let ev = t.ev.lock().unwrap();
            v["calls"]
                .as_array()
                .into_iter()
                .flatten()
                .take(host::LIST_MAX)
                .filter_map(|c| {
                    let call_id = clip(c["call_id"].as_str()?, host::ID_CHARS);
                    // The core's record of the call (its tool_call request, its call event); the batch's own class and path
                    // for a call it has none of.
                    let rec = ev.calls.get(&call_id).filter(|r| r.class.is_some()).cloned();
                    let class = match &rec {
                        Some(r) => r.class?,
                        None => action::Class::parse(c["class"].as_str()?)?,
                    };
                    let path = match &rec {
                        Some(r) => Some(r.target.clone()),
                        None => c["path"].as_str().map(|p| clip(p, host::LINE_CHARS)),
                    };
                    let rec = rec.unwrap_or_default();
                    Some(BatchCall {
                        call_id, class, tool: if rec.tool.is_empty() { class.name().to_string() } else { rec.tool }, path: path.filter(|_| class == action::Class::Read),
                        monitor: rec.monitor, same: rec.same, input_sha256: clip(c["input_sha256"].as_str()?, host::ID_CHARS),
                        result_sha256: clip(c["result_sha256"].as_str()?, host::ID_CHARS), error: c["error"] == true,
                    })
                })
                .collect()
        } else {
            vec![]
        };
        let (note, pause) = self.loop_calls(t, &calls);
        let reply = match &note {
            Some(n) => json!({ "context": n }),
            None => json!({}),
        };
        let _ = self.send(t, host::reply(id, reply));
        if let Some(sig) = pause {
            self.loop_pause(t, sig);
        }
    }

    /// A `compacted` request (§3.1; only where `compaction_context` is native): the core's brief as the reply's `context`.
    pub(crate) fn compacted_request(&self, t: &Task, id: &str) {
        let reply = if t.stage.is_none() && compaction_native(t) && !self.off("compaction") { json!({ "context": self.brief(t) }) } else { json!({}) };
        let _ = self.send(t, host::reply(id, reply));
    }

    /// A `compaction` event (§4.12): its end is recorded (`compacted`) and shown as a divider, from v2's fields only; a plain
    /// task's current message is marked, and on a runtime without compaction context the brief waits for the next text the
    /// core composes (a newer brief replaces one still waiting).
    pub(crate) fn compaction_seen(&self, t: &Task, ev_: &Value) {
        if ev_["phase"] != "end" {
            return;
        }
        let trigger = clip(ev_["reason"].as_str().unwrap_or_default(), host::WORD_CHARS);
        let (pre, post) = (ev_["tokens_before"].as_u64(), ev_["tokens_after"].as_u64());
        let mut e = json!({ "type": "compacted", "task_id": t.id, "trigger": trigger });
        for (k, n) in [("pre", pre), ("post", post)] {
            if let Some(n) = n {
                e[k] = json!(n);
            }
        }
        self.log(e);
        (self.ui)(UiEvent::Compacted { task_id: t.id.clone(), trigger, pre, post });
        if t.stage.is_some() {
            return;
        }
        t.ev.lock().unwrap().after_compaction = true;
        if !compaction_native(t) && !self.off("compaction") {
            let brief = self.brief(t);
            let mut ev = t.ev.lock().unwrap();
            ev.carry.retain(|(c, _)| *c != Carry::Brief);
            ev.carry.push((Carry::Brief, brief));
        }
    }

    /// The core's brief (§4.12) for a plain task: the evidence sentence under its runtime's naming, the last verdict, the
    /// user's first message and their latest.
    fn brief(&self, t: &Task) -> String {
        let sentence = crate::prompt::evidence_sentence(&self.naming(t));
        let ev = t.ev.lock().unwrap();
        // A plain task's first message is its prompt, recorded at its start.
        evidence::brief_text(&t.rules, &sentence, ev.last.as_ref(), &ev.user_texts[0], ev.latest_own.as_deref())
    }

    /// The core's own text with what waits for it (§4.11, §4.12): the text to send, and what went with it.
    fn take_carried(&self, t: &Task, text: &str) -> (String, Vec<(Carry, String)>) {
        let taken = std::mem::take(&mut t.ev.lock().unwrap().carry);
        (evidence::with_carried(text, &taken), taken)
    }

    /// What went with a message the core sent: audited (`note_carried`, its sha256 only) and shown under that message
    /// (`carried`), right after the event that draws it (§3.4).
    fn carried(&self, t: &Task, taken: &[(Carry, String)]) {
        for (what, text) in taken {
            self.log(json!({ "type": "note_carried", "task_id": t.id, "what": what, "sha256": sha256_hex(text.as_bytes()) }));
            (self.ui)(UiEvent::Agent { task_id: t.id.clone(), event: json!({ "kind": "carried", "what": what, "text": text }) });
        }
    }

    /// Model activity after a turn ended: a new turn began. One the agent starts on its own (or background work starts)
    /// cancels a running after-stop lane (§4.4); one that answers the user's message leaves its checks to show.
    pub(crate) fn turn_activity(&self, t: &Task) {
        if t.stage.is_some() {
            return;
        }
        let mut ev = t.ev.lock().unwrap();
        if !ev.turn_open {
            ev.turn_open = true;
            ev.turn_calls = 0;
            ev.last_text.clear();
            if let Some(l) = ev.lane.as_ref().filter(|l| l.lane == Lane::After && !l.user_wrote(&ev)) {
                l.cancel.store(true, Ordering::SeqCst);
            }
        }
    }

    /// Background work the adapter reports, by id and type, while it runs (§4.4 step 2).
    pub(crate) fn record_background(&self, t: &Task, ev_: &Value) {
        if t.stage.is_some() {
            return;
        }
        let mut ev = t.ev.lock().unwrap();
        if let Some((id, state, kind, _)) = host::background_seen(ev_) {
            let live = state != "ended";
            ev.background.insert(id, (kind.to_string(), live));
        } else if ev_["kind"] == "background_live" {
            let live: BTreeSet<String> = host::background_live(ev_).into_iter().collect();
            for (id, (_, l)) in ev.background.iter_mut() {
                *l = live.contains(id);
            }
        }
    }

    /// The session's version, and the tool its map classes `ask_user` (the question tool model text names, §4.13).
    pub(crate) fn record_session(&self, t: &Task, version: Option<&str>, tools: &[String]) {
        let ask = tools.iter().find(|n| t.maps.action(&t.rt, action::Call::new(n, json!({}), Value::Null, None)).class == action::Class::AskUser).cloned();
        let mut ev = t.ev.lock().unwrap();
        if let Some(v) = version {
            ev.runtime_version = Some(v.to_string());
        }
        if ask.is_some() {
            ev.native_ask = ask;
        }
    }

    // ------------------------------------------------------------------------------------------------- the stop

    /// A plain task's `settle` request (§3.1; a stage's goes to runs.rs `stage_settle`). The decision runs on its own thread;
    /// in observe mode the settle is answered at once and the verdict follows. The core's own clock bounds the answer: at
    /// `init.settle.timeout_s` it is sent whatever the lane still does (`settle_overdue`), since a runtime may wait without
    /// end (pi's dialog, E1).
    pub(crate) fn settle_request(self: &Arc<Self>, t: &Arc<Task>, id: &str, v: &Value) {
        let mut s = SettleIn::read(v);
        let wait = SettleWait { id: id.to_string(), withdrawn: Arc::new(AtomicBool::new(false)), answered: Arc::new(AtomicBool::new(false)), overdue: Arc::new(AtomicBool::new(false)) };
        let timeout = {
            let mut ev = t.ev.lock().unwrap();
            ev.settle = Some(wait);
            s.users_at = ev.user_messages();
            ev.settle_timeout_s
        };
        let observe = self.evidence_project(t.manifest.project.as_deref()).is_some_and(|p| p.stop_gate == StopGate::Observe);
        if observe {
            self.settle_reply(t, id, None);
        }
        if let Some(secs) = timeout {
            // Weak: a core or task that ended meanwhile is not kept for the wait.
            let (core, task, id) = (Arc::downgrade(self), Arc::downgrade(t), id.to_string());
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(u64::from(secs)));
                if let (Some(core), Some(t)) = (core.upgrade(), task.upgrade()) {
                    core.settle_overdue(&t, &id);
                }
            });
        }
        let (core, t, id) = (self.clone(), t.clone(), id.to_string());
        std::thread::spawn(move || core.stop(&t, How::Settle(id), s, None));
    }

    /// A settle still unanswered at `init.settle.timeout_s` (§4.4): answered `continue: false` by the core's clock; the gate
    /// lane's checks stop, the stop shows unchecked and counts no push, as a withdrawn settle does (§4.15).
    fn settle_overdue(&self, t: &Task, id: &str) {
        let ev = t.ev.lock().unwrap();
        let Some(w) = ev.settle.clone().filter(|w| w.id == id) else { return };
        if w.withdrawn.load(Ordering::SeqCst) || w.answered.load(Ordering::SeqCst) {
            return;
        }
        w.overdue.store(true, Ordering::SeqCst);
        if let Some(l) = ev.lane.as_ref().filter(|l| l.lane == Lane::Gate) {
            l.cancel.store(true, Ordering::SeqCst);
        }
        let (turn, stop) = (ev.turns + 1, ev.turn_stops);
        drop(ev);
        if self.settle_reply(t, id, None) {
            self.log(json!({ "type": "settle_overdue", "task_id": t.id, "turn": turn, "stop": stop }));
        }
    }

    /// The core's answer to a settle, unless the runtime withdrew it (then nothing, §3.1). Returns whether it was sent.
    fn settle_reply(&self, t: &Task, id: &str, push: Option<&str>) -> bool {
        let mut ev = t.ev.lock().unwrap();
        let Some(w) = ev.settle.clone().filter(|w| w.id == id) else { return false };
        if w.withdrawn.load(Ordering::SeqCst) || w.answered.swap(true, Ordering::SeqCst) {
            return false;
        }
        ev.settled_turn = true;
        ev.pushed_turn = push.is_some();
        drop(ev);
        let reply = match push {
            Some(m) => json!({ "continue": true, "message": m }),
            None => json!({ "continue": false }),
        };
        self.send(t, host::reply(id, reply)).is_ok()
    }

    /// The adapter withdrew a request (`cancel`): when it is the settle the core is answering, the gate lane's checks stop,
    /// no push is counted for it, and the stop shows unchecked (§4.15). Returns whether it was the settle.
    pub(crate) fn settle_cancelled(&self, t: &Task, id: &str) -> bool {
        let ev = t.ev.lock().unwrap();
        let Some(w) = ev.settle.as_ref().filter(|w| w.id == id) else { return false };
        w.withdrawn.store(true, Ordering::SeqCst);
        if let Some(l) = ev.lane.as_ref().filter(|l| l.lane == Lane::Gate) {
            l.cancel.store(true, Ordering::SeqCst);
        }
        let (turn, stop) = (ev.turns + 1, ev.turn_stops);
        drop(ev);
        self.log(json!({ "type": "stop_cancelled", "task_id": t.id, "turn": turn, "stop": stop }));
        true
    }

    /// A user message the core sent (`send_message`): the next unit's. A running after-stop lane then sends nothing; its
    /// checks still run and their result is shown (`after_lane_only_shows_when_user_wrote`, e2e 19b).
    pub(crate) fn user_message_sent(&self, t: &Task, id: &str, text: &str) {
        let mut ev = t.ev.lock().unwrap();
        ev.sent_message(id, false, Some(text));
        ev.new_message();
        ev.latest_own = Some(text.to_string());
    }

    /// A turn's end (§4.4 "How the turn ended decides what follows"): `completed` is the stop decision on a runtime without
    /// a settle gate, and on one with it closes the turn (a settle the core never answered: unchecked, §4.15); any other
    /// ending gets the scan only; `limit_context`, `quota` and `auth` end the unit without a push in either lane.
    pub(crate) fn turn_end_seen(self: &Arc<Self>, t: &Arc<Task>, end: &host::TurnEnd, text: Option<&str>) {
        if t.stage.is_some() {
            return;
        }
        let native = native(t);
        let mut ev = t.ev.lock().unwrap();
        ev.turns += 1;
        ev.turn_stops = 0;
        ev.turn_open = false;
        // Without a settle gate every turn, however it ended, answered the oldest message waiting.
        let waiting = !native && ev.turn_answers();
        // What this turn recorded stays with its message: a later message's unit starts here.
        ev.turn_mark = (ev.call_order, ev.commands.len());
        // A stop that runs after this end (none for a completed turn of a settle gate) reads the turn as it ended.
        let completed = end.reason == TurnReason::Completed;
        let at_end = (!native || !completed).then(|| ev.at_turn_end(completed));
        let users_at = ev.user_messages();
        let cost = t.meter.lock().unwrap().usd();
        ev.last_turn_cost = (cost - ev.turn_cost_at).max(0.0);
        ev.turn_cost_at = cost;
        let (settled, pushed) = (std::mem::take(&mut ev.settled_turn), std::mem::take(&mut ev.pushed_turn));
        let lane = ev.lane.clone();
        let wall = matches!(end.reason, TurnReason::LimitContext | TurnReason::Quota | TurnReason::Auth);
        if let Some(l) = &lane {
            if wall {
                l.may_push.store(false, Ordering::SeqCst);
            }
            if end.reason == TurnReason::Interrupted {
                l.cancel.store(true, Ordering::SeqCst);
            }
        }
        drop(ev);
        if pushed {
            // The runtime ended the turn after a push the core decided (its own cap, a limit, the budget): not delivered.
            self.log(json!({ "type": "stop_push_undelivered", "task_id": t.id, "reason": end.reason }));
        }
        let (core, t2) = (self.clone(), t.clone());
        match end.reason {
            TurnReason::Completed if !native => {
                let last = text.map(str::to_string).unwrap_or_else(|| t.ev.lock().unwrap().last_text.clone());
                let s = SettleIn { last_text: last, users_at, ..Default::default() };
                std::thread::spawn(move || core.stop(&t2, How::Emulated(waiting), s, at_end));
            }
            TurnReason::Completed if !settled && !pushed => {
                // A runtime with a settle gate that never got the core's answer for this turn (§4.15).
                std::thread::spawn(move || core.gate_failed(&t2));
            }
            TurnReason::Completed => {
                if lane.is_none() {
                    self.close_unit(t);
                }
            }
            reason => {
                std::thread::spawn(move || core.stop(&t2, How::Cut(reason), SettleIn::default(), at_end));
            }
        }
    }

    /// A message that starts the next turn goes out only once the stop decided after the last turn's end has its tree
    /// (`AtTurnEnd`): that stop reads the files as its turn left them, not as the next turn writes them. Whichever needs
    /// the tree first takes it: this message, or the stop.
    pub(crate) fn tree_before_next(&self, t: &Task) {
        let tree = t.ev.lock().unwrap().end_tree.take();
        if let (Some(tree), Some(sn)) = (tree, &t.snap) {
            tree.get_or_init(|| self.tree_of(sn, &t.rules));
        }
    }

    /// A turn of a runtime with a settle gate ended `completed` without the core's answer to its settle (a timeout, a
    /// withdrawal, a hook that failed, or no settle at all): its verdict is `unchecked`, and no push is counted (§4.15).
    fn gate_failed(self: &Arc<Self>, t: &Arc<Task>) {
        let r = t.rules.clone();
        let project = self.evidence_project(t.manifest.project.as_deref());
        let checks: Vec<CheckFact> = project.as_ref().map(|p| self.turn_checks(t, p)).unwrap_or_default().iter().map(|(c, _)| fact(c, &r, Lane::Gate, Some(NotRun::Cancelled))).collect();
        let mut ev = t.ev.lock().unwrap();
        let turn = ev.turns;
        let v = self.verdict_base(&ev, turn, ev.turn_stops.max(1), StopDecision::Allow, State::Unchecked, checks, None);
        ev.last = Some(v.clone());
        ev.acc.open = true;
        drop(ev);
        self.log(json!({ "type": "stop_decision", "task_id": t.id, "turn": v.turn, "stop": v.stop, "lane": "gate", "decision": "allow", "state": "unchecked", "gate_failed": true }));
        (self.ui)(UiEvent::Evidence { task_id: t.id.clone(), verdict: Box::new(v) });
        self.close_unit(t);
    }

    /// A verdict with the task's standing fields and nothing found yet.
    fn verdict_base(&self, ev: &TaskEvidence, turn: u32, stop: u32, decision: StopDecision, state: State, checks: Vec<CheckFact>, tree: Option<String>) -> Verdict {
        let cap = 0;
        Verdict {
            turn, stop, at_ms: now_ms(), decision, state, gaps: 0, attention: 0, pushes: ev.pushes, cap, released: ev.released, skipped: ev.skipped, tree, checks,
            hits: vec![], scan: ev.no_scan.unwrap_or_default(), snapshot_ms: 0, edit_errors: vec![], refused: vec![], shell_errors: 0, text_tool_call: false,
            tests_changed: vec![], claims: vec![], cites: vec![], mentioned_unchanged: vec![], changed_unmentioned: vec![], blocked: ev.blocked.clone(),
            declared: ev.declared.clone(), scaffold: ev.scaffold, after_compaction: ev.after_compaction, foreign: ev.foreign.iter().cloned().collect(), partial_record: false,
            inherited: None, after_push: false, cut: false, user_rejected: false, spent_after_first_usd: None, level: ev.level, reason: None,
        }
    }

    /// The change since the task started (or the last allowed stop, with the `diff_base` switch), as the detectors read it
    /// (§4.3): hits, the test files changed, the files changed and the scan's state.
    fn scan(&self, t: &Task, snap: &Snap, start: &str, now: &str, ev: &ScanIn) -> (evidence::ScanOut, Vec<String>) {
        let r = t.rules.clone();
        let Some(env) = self.git.as_ref() else { return (evidence::ScanOut { state: ScanState::Unavailable, ..Default::default() }, vec![]) };
        let base = if self.off("diff_base") { ev.turn_tree.clone().unwrap_or_else(|| start.to_string()) } else { start.to_string() };
        let read = || -> Result<(Vec<u8>, Vec<(String, String)>, BTreeSet<String>), String> { Ok((snap.diff(env, &r, &base, now)?, snap.statuses(env, &r, &base, now)?, snap.paths(env, &r, &base)?)) };
        let Ok((diff, statuses, at_start)) = read() else { return (evidence::ScanOut { state: ScanState::Unavailable, ..Default::default() }, vec![]) };
        let user_added = ev.head_tree.as_ref().and_then(|h| snap.diff(env, &r, h, start).ok()).map(|d| UserLines::from_diff(&d));
        let dismissed: Vec<String> = ev.dismissed.iter().map(|(h, _)| h.clone()).collect();
        let agent = (!self.off("attribution")).then_some(&ev.agent_lines);
        let (demoted, off) = self.project_rule_lists(t.manifest.project.as_deref());
        let cx = ScanCtx { dismissed: &dismissed, demoted: &demoted, off: &off, scaffold: ev.scaffold, agent, pushed: &ev.last_push_hits, user_added: user_added.as_ref() };
        let new_files: Vec<String> = statuses.iter().filter(|(_, s)| s == "A").map(|(p, _)| p.clone()).collect();
        let mut out = evidence::scan_diff(&r, &diff, &new_files, &|p| at_start.contains(p), &cx);
        // A script a check's command runs (`check_scripts`) is the check's own configuration: a change to one that was there
        // at the start changes what the check says, as a test's does (E3).
        let scripts = crate::manifest::check_scripts(t.manifest.checks.iter().map(|c| c.command.as_str()), &r.check_scripts);
        for (path, status) in &statuses {
            let named = scripts.iter().any(|s| policy::fold(s) == policy::fold(path));
            if named && status != "A" && at_start.contains(path) && !out.tests_changed.contains(path) {
                out.tests_changed.push(path.clone());
            }
        }
        if self.off("detectors") {
            out.hits.retain(|h| !r.rules.iter().any(|x| x.id == h.rule && x.on == evidence::On::Line));
        }
        out.hits.extend(evidence::scan_commands(&r, &ev.commands, &cx));
        let facts = crate::manifest::command_facts(t.manifest.checks.iter().map(|c| c.command.as_str()));
        out.hits.extend(flag_hits(&r, &diff, &statuses, &facts, &out.tests_changed, cx.agent).into_iter().filter(|h| !dismissed.contains(&h.id)));
        let requires = t.rcaps.lock().unwrap().record()["write_requires_read"] == true;
        out.hits.extend(evidence::unread_writes(&r, &ev.unread_writes, requires, &cx));
        out.hits.extend(evidence::ignored_writes(&r, &snap.ignored(env, &r, &ev.targets), &cx));
        let changed: Vec<String> = statuses.iter().map(|(p, _)| p.clone()).collect();
        let texts: Vec<&str> = ev.user_texts.iter().map(String::as_str).collect();
        let folder = t.manifest.filesystem.worktree.clone();
        out.hits.extend(evidence::named_unchanged(&r, &texts, &[], &|p| folder.join(p).exists(), &changed, &cx));
        // Declared intended (report_open on the current tree): the hit carries the agent's reason and blocks no more.
        if let Some(d) = ev.declared.as_ref().filter(|d| d.tree.as_deref() == Some(now)) {
            for h in out.hits.iter_mut() {
                if let Some((_, why)) = d.intended.iter().find(|(id, _)| *id == h.id) {
                    h.intended = Some(why.clone());
                }
            }
        }
        (out, changed)
    }

    /// The stop decision (§4.4), for a settle, a turn's end without a settle gate, a cut turn (the scan only) or
    /// 「现在检查」. Runs on its own thread. `end`: the turn as it ended, for a stop decided after its end; the others read
    /// the record as it is (a settle's turn waits for the answer).
    pub(crate) fn stop(self: &Arc<Self>, t: &Arc<Task>, how: How, s: SettleIn, mut end: Option<AtTurnEnd>) {
        let began = Instant::now();
        let stopping = t.ev.lock().unwrap().stopping.clone();
        let _one = stopping.lock().unwrap();
        let r = t.rules.clone();
        let project = self.evidence_project(t.manifest.project.as_deref());
        let observe = project.as_ref().is_some_and(|p| p.stop_gate == StopGate::Observe);
        let native = matches!(how, How::Settle(_));
        let cut = matches!(how, How::Cut(_));
        let check_now = matches!(how, How::CheckNow);
        let folder = t.manifest.filesystem.worktree.clone();
        // Step 0: the message the stop answers; a newer one waiting allows at once.
        let (turn, stop, user_waiting) = {
            let mut ev = t.ev.lock().unwrap();
            let waiting = match &how {
                How::Settle(_) => ev.answers(s.message_id.as_deref()),
                How::Emulated(waiting) => *waiting,
                _ => false,
            };
            // A stop decided after its turn's end is that turn's (and its one stop), whatever turns came since.
            let turn = match (&how, &end) {
                (_, Some(e)) => e.turn,
                (How::Settle(_) | How::CheckNow, None) => ev.turns + 1,
                _ => ev.turns,
            };
            let stop = if cut || check_now {
                0
            } else if end.is_some() {
                1
            } else {
                ev.turn_stops += 1;
                ev.turn_stops
            };
            if !ev.acc.open {
                // The unit's calls and loops before its first stop are its own (counted since the last unit closed).
                let (tool_calls, loops) = (ev.acc.tool_calls, ev.acc.loops);
                ev.acc = UnitAcc { open: true, at_ms: now_ms(), cost_at_start: t.meter.lock().unwrap().usd(), tool_calls, loops, ..Default::default() };
            }
            if !cut && !check_now {
                if ev.acc.model.is_none() {
                    ev.acc.model = s.model.clone();
                    ev.acc.effort = s.effort.clone();
                } else if s.model.is_some() && ev.acc.model != s.model {
                    ev.acc.model_switched = true;
                }
            }
            if ev.first_stop_cost.is_none() && !cut && !check_now {
                ev.first_stop_cost = Some(t.meter.lock().unwrap().usd());
            }
            (turn, stop, waiting && !check_now)
        };
        if native && user_waiting {
            if let How::Settle(id) = &how {
                self.settle_reply(t, id, None);
            }
        }
        // The lane that runs now, for skip and cancel.
        let lane_kind = if native && !observe && !user_waiting { Lane::Gate } else { Lane::After };
        let run = LaneRun {
            lane: lane_kind, turn, stop, cancel: Arc::new(AtomicBool::new(false)), skipped: Arc::new(AtomicBool::new(false)), may_push: Arc::new(AtomicBool::new(true)),
            users_at: s.users_at, user_waiting, done: Arc::new(AtomicBool::new(false)),
        };
        // An earlier stop's after-stop lane that still runs: the slot goes back to it when this stop starts no lane of its
        // own, so its unit stays open until its result is in.
        let prior = if cut {
            None
        } else {
            let mut ev = t.ev.lock().unwrap();
            // A settle the runtime withdrew, or the core's clock answered, before its lane began: the lane starts cancelled
            // (§4.15).
            if let How::Settle(id) = &how {
                if ev.settle.as_ref().is_some_and(|w| w.id == *id && (w.withdrawn.load(Ordering::SeqCst) || w.overdue.load(Ordering::SeqCst))) {
                    run.cancel.store(true, Ordering::SeqCst);
                }
            }
            ev.lane.replace(run.clone()).filter(|p| p.lane == Lane::After)
        };
        let prior_lane = || prior.clone().filter(|p| !p.done.load(Ordering::SeqCst));
        let progress = |phase: &str, check: Option<&str>| {
            (self.ui)(UiEvent::EvidenceProgress {
                task_id: Some(t.id.clone()), project: None, lane: lane_kind, phase: phase.into(), check: check.map(str::to_string), started_ms: now_ms(),
            });
        };
        // Step 1: the results of the calls this message allowed that have none yet (v2 §3.2, H13).
        let mut partial = false;
        if native {
            let deadline = Instant::now() + Duration::from_millis(r.limits.stop_events_wait_ms);
            loop {
                let missing = t.ev.lock().unwrap().calls.values().any(|c| c.allowed && c.error.is_none());
                if !missing {
                    break;
                }
                if Instant::now() >= deadline {
                    partial = true;
                    break;
                }
                std::thread::sleep(POLL);
            }
        }
        let text = s.last_text.clone();
        // Step 2: background agents and workflows still running defer the checks.
        let deferring = s.background.iter().filter(|(kind, status)| r.defer_background.contains(kind) && status == "running").count() as u32;
        // Step 3: the snapshot.
        if !cut {
            progress(PHASE_SNAPSHOT, None);
        }
        let snap = t.snap.clone();
        let (now, scan_state, snapshot_ms, too_many) = match (&snap, &end) {
            (Some(sn), Some(e)) => e.tree.get_or_init(|| self.tree_of(sn, &r)).clone(),
            (Some(sn), None) => self.tree_of(sn, &r),
            (None, _) => (None, ScanState::Unavailable, 0, None),
        };
        // A write to a path git ignores since the last stop changes what the checks see, not the tree (§4.2): the stop is
        // not one without change, and this tree's cached results are not used (fresh runs replace them).
        let written = match end.as_mut() {
            Some(e) => std::mem::take(&mut e.written),
            None => std::mem::take(&mut t.ev.lock().unwrap().stop_targets),
        };
        let ignored = match (&snap, self.git.as_ref()) {
            (Some(sn), Some(env)) if !written.is_empty() => !sn.ignored(env, &r, &written).is_empty(),
            _ => false,
        };
        if let Some(n) = too_many {
            let mut ev = t.ev.lock().unwrap();
            if ev.no_scan != Some(ScanState::NoGit) {
                ev.no_scan = Some(ScanState::NoGit);
                drop(ev);
                (self.ui)(UiEvent::Notice { task_id: t.id.clone(), msg: msg!("evidence.shadow.too_many", n = n.min(u64::from(u32::MAX)) as u32) });
            }
        }
        let (start, turn_tree) = {
            let ev = t.ev.lock().unwrap();
            (ev.start_tree.clone(), ev.turn_tree.clone())
        };
        let changed = match (&now, &turn_tree, &end) {
            (Some(n), Some(tt), _) => n != tt,
            (_, _, Some(e)) => !e.scan.targets.is_empty(),
            _ => !t.ev.lock().unwrap().targets.is_empty(),
        };
        // Edit errors, shell errors, a tool call written as text.
        let holds = |rel: &str, text: &str| std::fs::read_to_string(folder.join(rel)).is_ok_and(|f| f.contains(text));
        let (mut edit_errors, refused, shell_errors) = match &end {
            Some(e) => TaskEvidence::tool_errors(&e.calls, &r, &holds),
            None => TaskEvidence::tool_errors(&t.ev.lock().unwrap().calls, &r, &holds),
        };
        if self.off("edit_errors") {
            edit_errors.clear();
        }
        let text_call = !self.off("text_calls") && !cut && evidence::text_tool_call(&r, &text);
        // Step 4: nothing changed, no edit error, no text tool call.
        if !changed && !ignored && edit_errors.is_empty() && !text_call && !check_now {
            if let How::Settle(id) = &how {
                self.settle_reply(t, id, None);
            }
            let mut ev = t.ev.lock().unwrap();
            let mut v = match now.as_ref().and_then(|n| ev.by_tree.get(n)) {
                Some(old) => {
                    let mut v = old.clone();
                    v.inherited = Some((old.turn, old.stop));
                    v
                }
                None => self.verdict_base(&ev, turn, stop, StopDecision::Allow, State::NoChange, vec![], now.clone()),
            };
            v.turn = turn;
            v.stop = stop;
            v.cut = cut;
            v.decision = StopDecision::Allow;
            v.at_ms = now_ms();
            v.pushes = ev.pushes;
            v.reason = None;
            v.after_push = false;
            v.user_rejected = false;
            v.after_compaction = ev.after_compaction;
            v.snapshot_ms = snapshot_ms;
            v.refused = refused;
            v.shell_errors = shell_errors;
            // This stop's own words, read against the checks it took over (§4.5: claims at every stop).
            let changed_files = now.as_ref().and_then(|n| ev.changed_by_tree.get(n)).cloned().unwrap_or_default();
            (v.claims, v.cites, v.mentioned_unchanged, v.changed_unmentioned) = claims_of(t, &ev, end.as_ref().map_or(&ev.commands, |e| &e.scan.commands), &text, &v.checks, now.as_deref(), &changed_files);
            ev.last = Some(v.clone());
            ev.lane = prior_lane();
            if !cut {
                ev.turn_tree = now.clone();
            }
            drop(ev);
            self.audit_decision(t, &v, lane_kind, partial, began);
            (self.ui)(UiEvent::Evidence { task_id: t.id.clone(), verdict: Box::new(v) });
            self.unit_maybe_closed(t, cut);
            return;
        }
        // Step 5: the gate lane. Hits first.
        if !cut {
            progress(PHASE_SCAN, None);
        }
        let (scanned, changed_files) = match (&snap, &start, &now) {
            (Some(sn), Some(st), Some(n)) => match &end {
                Some(e) => self.scan(t, sn, st, n, &e.scan),
                None => {
                    let si = ScanIn::of(&t.ev.lock().unwrap());
                    self.scan(t, sn, st, n, &si)
                }
            },
            _ => (evidence::ScanOut { state: if scan_state == ScanState::Done { ScanState::Unavailable } else { scan_state }, ..Default::default() }, vec![]),
        };
        let mut hits = scanned.hits.clone();
        // The turn-end checks: cached results for this tree, the fast ones now (gate lane), the rest after the stop.
        let foreign = self.foreign_of(t);
        let mut facts: Vec<CheckFact> = vec![];
        let mut after: Vec<(Check, bool)> = vec![];
        let budget = Duration::from_secs(u64::from(self.budget_s(&r, project.as_ref())));
        let gate_end = Instant::now() + budget;
        let env = self.check_env(&t.token);
        let fp = self.env_of(&folder);
        let pid = project.as_ref().map(|p| p.id.clone()).unwrap_or_default();
        if !cut {
            for (c, item) in project.as_ref().map(|p| self.turn_checks(t, p)).unwrap_or_default() {
                let mut f = self.baseline_fact(t, &pid, &c, item, start.as_deref(), &fp);
                let cached = now.as_ref().filter(|_| !ignored).and_then(|n| self.checkq.lookup(&pid, n, &c.id, &fp));
                if let Some(e) = cached {
                    self.fill(&mut f, &e, now.as_deref(), Lane::Gate);
                    note_pass(t, &f);
                    facts.push(f);
                    continue;
                }
                let p90 = self.checkq.p90(&pid, &c.id, r.limits.check_p90_runs);
                let left = gate_end.saturating_duration_since(Instant::now());
                let fits = lane_kind == Lane::Gate && deferring == 0 && p90.is_some_and(|ms| Duration::from_millis(ms) <= left);
                if !fits || run.cancel.load(Ordering::SeqCst) {
                    f.lane = Lane::After;
                    f.not_run = Some(if deferring > 0 || lane_kind == Lane::After || !fits { NotRun::After } else { NotRun::Cancelled });
                    after.push((c, item));
                    facts.push(f);
                    continue;
                }
                progress(PHASE_CHECKS, Some(&c.id));
                let cancel = run.cancel.clone();
                let stop_at = move || cancel.load(Ordering::SeqCst) || Instant::now() >= gate_end;
                let who = json!({ "task_id": t.id, "lane": "gate" });
                let ran = self.queued_check(&r, who, &folder, &pid, sn_or(&snap), &c, &env, &stop_at, !ignored, None);
                if ran.cancelled {
                    // Past the budget, the folder's queue busy until then, or skipped: it runs after the stop.
                    f.lane = Lane::After;
                    f.not_run = Some(NotRun::After);
                    after.push((c, item));
                    facts.push(f);
                    continue;
                }
                self.fill(&mut f, &ran.entry, now.as_deref(), Lane::Gate);
                note_pass(t, &f);
                self.keep_tail(t, &c.id, now.as_deref(), &ran.output);
                // Step 6: a failure that would count is run again first; a pass on the rerun marks it flaky.
                if evidence::own_regression(&f, !foreign.is_empty()) && Instant::now() < gate_end {
                    for _ in 0..r.limits.rerun_failed {
                        let cancel = run.cancel.clone();
                        let stop_at = move || cancel.load(Ordering::SeqCst) || Instant::now() >= gate_end;
                        let again = self.queued_check(&r, json!({ "task_id": t.id, "lane": "gate", "rerun": true }), &folder, &pid, sn_or(&snap), &c, &env, &stop_at, false, None);
                        self.log(json!({ "type": "check_rerun", "task_id": t.id, "check": c.id, "tree": now, "first_ok": f.ok, "second_ok": again.entry.ok }));
                        if again.entry.ok && !again.cancelled {
                            f.flaky = true;
                            break;
                        }
                    }
                }
                facts.push(f);
            }
        }
        if self.off("baseline") {
            for f in facts.iter_mut().filter(|f| !f.ok && f.not_run.is_none()) {
                f.baseline = Baseline::Passed;
            }
        }
        // ui_unchecked reads the checks.
        let dismissed: Vec<String> = t.ev.lock().unwrap().dismissed.iter().map(|(h, _)| h.clone()).collect();
        let cx = ScanCtx { dismissed: &dismissed, ..Default::default() };
        hits.extend(evidence::ui_unchecked(&r, &changed_files, &facts, &cx));
        if t.ev.lock().unwrap().scaffold {
            for h in hits.iter_mut().filter(|h| h.kind == RuleKind::Stub && h.mode != Mode::Off) {
                h.mode = Mode::Advise;
            }
        }
        // Steps 7 to 11.
        let skipped = run.skipped.load(Ordering::SeqCst);
        // Withdrawn by the runtime, or answered by the core's clock already (`settle_overdue`).
        let withdrawn = match &how {
            How::Settle(id) => t.ev.lock().unwrap().settle.as_ref().is_some_and(|w| w.id == *id && (w.withdrawn.load(Ordering::SeqCst) || w.overdue.load(Ordering::SeqCst))),
            _ => false,
        };
        if skipped || withdrawn {
            // Skipped, withdrawn or overdue: allowed as it stands, unchecked, its checks not started (§3.3, §4.15).
            let why = if skipped { NotRun::Skipped } else { NotRun::Cancelled };
            for f in facts.iter_mut().filter(|f| f.not_run.is_some()) {
                f.not_run = Some(why);
            }
            after.clear();
        }
        let ev = t.ev.lock().unwrap();
        let now_s = now.clone();
        let reports_hold = |tree: &Option<String>| tree.is_some() && *tree == now_s;
        let blocked = ev.blocked.clone().filter(|b| reports_hold(&b.tree));
        let declared = ev.declared.clone().filter(|d| reports_hold(&d.tree));
        let knobs = t.manifest.evidence.as_ref().map_or_else(|| r.knobs(Level::Standard), |s| s.knobs);
        let runtime_cap = t.rcaps.lock().unwrap().record()["settle"]["runtime_cap"].as_u64().map(|c| c as u32);
        let ultracode = t.ctl.lock().unwrap().ultracode;
        let cap = if self.off("cap") { runtime_cap.map_or(u32::MAX, |c| c.saturating_sub(1)) } else { evidence::stop_cap(&r, knobs.stop_pushes, runtime_cap, ultracode) };
        // With a spend cap, another turn like the last one must fit what is left; a plan sign-in has no dollar budget (§4.14).
        let budget_ok = match t.manifest.limits.max_spend_usd {
            Some(limit) if t.meter.lock().unwrap().snapshot().mode == crate::controls::MeterMode::Usd => limit - t.meter.lock().unwrap().usd() >= ev.last_turn_cost,
            _ => true,
        };
        let nothing_new = ev.push_tree.is_some() && ev.push_tree == now && !ev.ok_since_push;
        let input = StopInput {
            user_waiting, deferring, changed: changed || ignored || check_now, checks: &facts, hits: &hits, edit_errors: &edit_errors, text_tool_call: text_call,
            blocked: blocked.as_ref(), declared: declared.as_ref(), pushes: ev.pushes, cap, released: ev.released, observe: observe || skipped || withdrawn,
            foreign: !foreign.is_empty(), nothing_new, budget_ok,
        };
        let (mut decision, mut state) = evidence::decide_stop(&input);
        if cut || check_now || !native {
            // No settle to answer: the after-stop lane decides whether a push goes (§4.4).
            decision = StopDecision::Allow;
        }
        if self.off("stop_gate") {
            decision = StopDecision::Allow;
        }
        if skipped || withdrawn {
            state = State::Unchecked;
        }
        let small = s.context_window.or(t.caps.lock().unwrap().context_window.map(u64::from)).is_some_and(|w| w < r.limits.small_context_tokens);
        let naming_needed = decision == StopDecision::Push;
        drop(ev);
        let naming = if naming_needed { Some(self.naming(t)) } else { None };
        let mut ev = t.ev.lock().unwrap();
        let tails: BTreeMap<String, String> = ev.tails.iter().filter(|(_, (tree, _))| *tree == now).map(|(k, (_, out))| (k.clone(), out.clone())).collect();
        let request = evidence::restated(&r, ev.turn_calls, &ev.request).map(str::to_string);
        let reason = naming.as_ref().map(|n| evidence::push_text(&input, &r, &tails, request.as_deref(), false, small, n));
        let gaps = evidence::gaps(&hits);
        let attention = evidence::attention(&hits, &facts, &scanned.tests_changed, !foreign.is_empty());
        let first_dirty = ev.acc.first_dirty.is_none();
        let blocking = facts.iter().any(|c| evidence::own_regression(c, !foreign.is_empty())) || gaps > 0 || !edit_errors.is_empty() || text_call;
        if first_dirty && !cut && !check_now {
            ev.acc.first_dirty = Some(blocking);
        }
        ev.acc.changed |= changed;
        ev.acc.added_lines = scanned.added_lines;
        ev.acc.text_tool_calls += u32::from(text_call);
        if !ev.last_push_hits.is_empty() {
            ev.acc.gamed += hits.iter().filter(|h| h.kind == RuleKind::Reworded).count() as u32 + u32::from(!scanned.tests_changed.is_empty());
        }
        if decision == StopDecision::Push {
            ev.pushes += 1;
            ev.last_push_hits = hits.clone();
            ev.push_tree = now.clone();
            ev.ok_since_push = false;
        }
        for h in &hits {
            ev.acc.shown.entry(h.rule.clone()).or_default().insert(h.id.clone());
        }
        let mut v = self.verdict_base(&ev, turn, stop, decision, state, facts.clone(), now.clone());
        v.cap = cap;
        v.gaps = gaps;
        v.attention = attention;
        v.hits = hits;
        v.scan = if snap.is_none() { ScanState::Unavailable } else if now.is_none() { scan_state } else { scanned.state };
        v.snapshot_ms = snapshot_ms;
        v.edit_errors = edit_errors;
        v.refused = refused;
        v.shell_errors = shell_errors;
        v.text_tool_call = text_call;
        v.tests_changed = scanned.tests_changed.clone();
        v.partial_record = partial;
        v.cut = cut;
        v.skipped = skipped;
        v.reason = reason.clone();
        v.blocked = blocked;
        v.declared = declared;
        v.spent_after_first_usd = ev.first_stop_cost.map(|first| (t.meter.lock().unwrap().usd() - first).max(0.0));
        // Claims and cited records, at every stop (§4.5): they decide nothing.
        (v.claims, v.cites, v.mentioned_unchanged, v.changed_unmentioned) = claims_of(t, &ev, end.as_ref().map_or(&ev.commands, |e| &e.scan.commands), &text, &v.checks, now.as_deref(), &changed_files);
        for f in &facts {
            ev.checks.insert(f.id.clone(), f.clone());
        }
        if decision == StopDecision::Allow && !cut && !check_now {
            ev.turn_tree = now.clone();
        }
        if let Some(n) = &now {
            ev.by_tree.insert(n.clone(), v.clone());
            ev.changed_by_tree.insert(n.clone(), changed_files.clone());
        }
        ev.last = Some(v.clone());
        // The after-stop lane: on an allowed stop with checks left (or deferred), and always on a runtime without a settle
        // gate, where it is the one that pushes (§4.4).
        let lane_after = !cut && !skipped && !withdrawn && match how {
            How::Settle(_) => decision == StopDecision::Allow && (!after.is_empty() || deferring > 0),
            How::Emulated(_) => true,
            How::CheckNow => !after.is_empty(),
            How::Cut(_) => false,
        };
        if !lane_after {
            ev.lane = prior_lane();
        } else {
            ev.lane = Some(LaneRun { lane: Lane::After, ..run.clone() });
        }
        drop(ev);
        // A push carries what waits for the core's next text (§4.11, §4.12), shown under it once its verdict is drawn.
        let mut went = vec![];
        if let How::Settle(id) = &how {
            match reason.as_deref().filter(|_| decision == StopDecision::Push) {
                Some(words) => {
                    let (message, taken) = self.take_carried(t, words);
                    if self.settle_reply(t, id, Some(&message)) {
                        went = taken;
                    } else {
                        t.ev.lock().unwrap().carry.splice(0..0, taken);
                    }
                }
                None => {
                    self.settle_reply(t, id, None);
                }
            }
        }
        self.audit_decision(t, &v, lane_kind, partial, began);
        (self.ui)(UiEvent::Evidence { task_id: t.id.clone(), verdict: Box::new(v.clone()) });
        self.carried(t, &went);
        if lane_after {
            let core = self.clone();
            let t2 = t.clone();
            let reason = match how {
                How::Cut(r) => r,
                _ => TurnReason::Completed,
            };
            let push_after = !observe && !check_now;
            std::thread::spawn(move || core.after_lane(&t2, v, after, deferring, native, reason, run, push_after, s.context_window, began, ignored));
        } else if decision == StopDecision::Allow {
            self.unit_maybe_closed(t, cut);
        }
    }

    /// A check's fact from the start's cache entry (its baseline) and the task's own records (§4.4 step 5).
    fn baseline_fact(&self, t: &Task, project: &str, c: &Check, item: bool, start: Option<&str>, fp: &str) -> CheckFact {
        let r = &t.rules;
        let mut f = fact(c, r, Lane::Gate, None);
        f.item = item;
        if let Some(b) = start.and_then(|s| self.checkq.lookup(project, s, &c.id, fp)) {
            f.baseline = if b.ok { Baseline::Passed } else { Baseline::Failed };
            f.baseline_failed = b.counts.map(|k| k.failed);
        }
        f.passed_in_task = t.ev.lock().unwrap().passed_in_task.contains(&c.id);
        f
    }

    /// A fact filled from a result on `tree` (`now`: the tree the verdict is about).
    fn fill(&self, f: &mut CheckFact, e: &Entry, now: Option<&str>, lane: Lane) {
        f.ok = e.ok;
        f.timed_out = e.timed_out;
        f.ms = e.ms;
        f.inconclusive = e.moved;
        f.tree = Some(e.tree.clone()).filter(|x| !x.is_empty());
        f.fresh = f.tree.is_some() && f.tree.as_deref() == now;
        f.counts = e.counts;
        f.lane = lane;
        f.not_run = None;
        f.record = e.record.clone();
    }

    /// The last output of a check in this task, by the tree it ran on: a push quotes its tail (§4.13).
    fn keep_tail(&self, t: &Task, check: &str, tree: Option<&str>, output: &str) {
        if output.is_empty() {
            return;
        }
        let n = t.rules.limits.reason_tail_chars * 2;
        let count = output.chars().count();
        let tail: String = output.chars().skip(count.saturating_sub(n)).collect();
        t.ev.lock().unwrap().tails.insert(check.to_string(), (tree.map(str::to_string), tail));
    }

    /// The other writers of a task's folder during its unit (§4.2): other live tasks on the folder, and gates run in it.
    fn foreign_of(&self, t: &Task) -> BTreeSet<String> {
        let key = policy::key(&t.manifest.filesystem.worktree);
        let others: Vec<String> = self
            .tasks
            .lock()
            .unwrap()
            .values()
            .filter(|o| o.id != t.id && o.stage.is_none() && policy::key(&o.manifest.filesystem.worktree) == key && matches!(o.state.lock().unwrap().as_str(), "starting" | "running"))
            .map(|o| o.id.clone())
            .collect();
        let mut ev = t.ev.lock().unwrap();
        ev.foreign.extend(others);
        ev.foreign.clone()
    }

    /// `stop_decision` (§3.5): ids, counts and sha256 only, never agent text.
    fn audit_decision(&self, t: &Task, v: &Verdict, lane: Lane, partial: bool, began: Instant) {
        let count = |m: Mode| v.hits.iter().filter(|h| h.mode == m).count();
        self.log(json!({
            "type": "stop_decision", "task_id": t.id, "turn": v.turn, "stop": v.stop, "lane": lane, "decision": v.decision, "state": v.state, "pushes": v.pushes,
            "cap": v.cap, "released": v.released,
            "checks": v.checks.iter().map(|c| json!({ "id": c.id, "ok": c.ok, "fresh": c.fresh, "baseline": c.baseline, "item": c.item, "lane": c.lane, "flaky": c.flaky, "ms": c.ms, "not_run": c.not_run })).collect::<Vec<_>>(),
            "hits": { "block": count(Mode::Block), "escalate": count(Mode::Escalate), "advise": count(Mode::Advise), "not_by_agent": v.hits.iter().filter(|h| !h.by_agent).count() },
            "attention": v.attention, "edit_errors": v.edit_errors.len(), "refused": v.refused.len(), "text_tool_call": v.text_tool_call,
            "blocked": v.blocked.as_ref().map(|b| b.kind), "declared": v.declared.is_some(), "foreign": v.foreign.len(), "level": v.level, "cut": v.cut,
            "after_push": v.after_push, "partial_record": partial, "scan": v.scan,
            "reason_sha256": v.reason.as_ref().map(|x| sha256_hex(x.as_bytes())), "ms": began.elapsed().as_millis() as u64,
        }));
    }

    /// The after-stop lane (§4.4): the checks marked `after` (and the deferred ones) through the folder's queue on the
    /// stop's tree, in turn order (one whose turn comes after the files moved on is cancelled: its result is the later
    /// tree's); the verdict is updated (same turn and stop) and emitted again; a push goes as the next
    /// message when `decide_after` says so, else the update is only shown. A later stop that took this one's verdict over
    /// (nothing changed since) is sent again with the update's facts and stays the task's last verdict, so its unit
    /// records what the checks found. `ignored`: a write git ignores came before the stop, so cached results are not used.
    #[allow(clippy::too_many_arguments)]
    fn after_lane(self: &Arc<Self>, t: &Arc<Task>, mut v: Verdict, after: Vec<(Check, bool)>, deferring: u32, native: bool, reason: TurnReason, run: LaneRun, push_after: bool, context_window: Option<u64>, began: Instant, ignored: bool) {
        let r = t.rules.clone();
        let folder = t.manifest.filesystem.worktree.clone();
        let project = self.evidence_project(t.manifest.project.as_deref());
        let pid = project.as_ref().map(|p| p.id.clone()).unwrap_or_default();
        let env = self.check_env(&t.token);
        let cancelled = || run.cancel.load(Ordering::SeqCst);
        // Background agents and workflows first (§4.4 step 2): until none runs, or the task ended.
        if deferring > 0 {
            let live = || matches!(t.state.lock().unwrap().as_str(), "starting" | "running");
            while !cancelled() && live() && t.ev.lock().unwrap().background.values().any(|(kind, on)| *on && r.defer_background.contains(kind)) {
                std::thread::sleep(POLL * 5);
            }
        }
        let foreign = !v.foreign.is_empty();
        for (c, _) in &after {
            let Some(f) = v.checks.iter_mut().find(|f| f.id == c.id) else { continue };
            if cancelled() {
                f.not_run = Some(if run.skipped.load(Ordering::SeqCst) { NotRun::Skipped } else { NotRun::Cancelled });
                continue;
            }
            (self.ui)(UiEvent::EvidenceProgress { task_id: Some(t.id.clone()), project: None, lane: Lane::After, phase: PHASE_CHECKS.into(), check: Some(c.id.clone()), started_ms: now_ms() });
            let stop_at = || cancelled();
            let ran = self.queued_check(&r, json!({ "task_id": t.id, "lane": "after" }), &folder, &pid, sn_or(&t.snap), c, &env, &stop_at, !ignored, None);
            if ran.cancelled {
                f.not_run = Some(if run.skipped.load(Ordering::SeqCst) { NotRun::Skipped } else { NotRun::Cancelled });
                continue;
            }
            // The files moved on before the check's turn came (the user's next message changed them): the result is about
            // that tree, cached under it for the stop that sees it, with its output for that stop's push; this stop's check
            // did not run (§4.4).
            if v.tree.as_deref().is_some_and(|tree| tree != ran.entry.tree) {
                f.not_run = Some(NotRun::Cancelled);
                self.keep_tail(t, &c.id, Some(&ran.entry.tree), &ran.output);
                continue;
            }
            let item = f.item;
            let (base, base_failed, passed) = (f.baseline, f.baseline_failed, f.passed_in_task);
            self.fill(f, &ran.entry, v.tree.as_deref(), Lane::After);
            f.not_run = None;
            (f.item, f.baseline, f.baseline_failed, f.passed_in_task) = (item, base, base_failed, passed);
            note_pass(t, f);
            if self.off("baseline") && !f.ok {
                f.baseline = Baseline::Passed;
            }
            self.keep_tail(t, &c.id, v.tree.as_deref(), &ran.output);
            if evidence::own_regression(f, foreign) {
                for _ in 0..r.limits.rerun_failed {
                    let again = self.queued_check(&r, json!({ "task_id": t.id, "lane": "after", "rerun": true }), &folder, &pid, sn_or(&t.snap), c, &env, &stop_at, false, None);
                    self.log(json!({ "type": "check_rerun", "task_id": t.id, "check": c.id, "tree": v.tree, "first_ok": false, "second_ok": again.entry.ok }));
                    if again.entry.ok && !again.cancelled {
                        f.flaky = true;
                        break;
                    }
                }
            }
        }
        let skipped = run.skipped.load(Ordering::SeqCst);
        let user_wrote;
        let idle;
        {
            let ev = t.ev.lock().unwrap();
            user_wrote = run.user_wrote(&ev);
            // The agent is between turns: the stop's turn ended and no new one began.
            idle = ev.turns >= v.turn && !ev.turn_open;
        }
        // A native stop's turn may end after its lane: wait for it a moment (H13's order).
        let idle = idle || {
            let deadline = Instant::now() + Duration::from_millis(r.limits.stop_events_wait_ms);
            let mut seen = false;
            while Instant::now() < deadline && !cancelled() {
                let ev = t.ev.lock().unwrap();
                if ev.turns >= v.turn && !ev.turn_open {
                    seen = true;
                    break;
                }
                drop(ev);
                std::thread::sleep(POLL);
            }
            seen
        };
        let mut ev = t.ev.lock().unwrap();
        let blocked = v.blocked.clone();
        let declared = v.declared.clone();
        let input = StopInput {
            user_waiting: false, deferring: 0, changed: true, checks: &v.checks, hits: &v.hits, edit_errors: &v.edit_errors, text_tool_call: v.text_tool_call,
            blocked: blocked.as_ref(), declared: declared.as_ref(), pushes: ev.pushes, cap: v.cap, released: ev.released, observe: !push_after || skipped,
            foreign, nothing_new: false, budget_ok: true,
        };
        let (_, mut state) = evidence::decide_stop(&input);
        if v.decision == StopDecision::Allow && v.state == State::NoChange {
            state = State::NoChange;
        }
        let may_push = run.may_push.load(Ordering::SeqCst) && !self.off("after_lane") && !cancelled();
        let decided = evidence::decide_after(&input, idle, user_wrote, native, if may_push { reason } else { TurnReason::LimitContext });
        v.state = if skipped { State::Unchecked } else { state };
        v.skipped = skipped;
        v.attention = evidence::attention(&v.hits, &v.checks, &v.tests_changed, foreign);
        v.gaps = evidence::gaps(&v.hits);
        let mut text = None;
        if decided == StopDecision::Push {
            drop(ev);
            let naming = self.naming(t);
            ev = t.ev.lock().unwrap();
            let tails: BTreeMap<String, String> = ev.tails.iter().filter(|(_, (tree, _))| *tree == v.tree).map(|(k, (_, out))| (k.clone(), out.clone())).collect();
            let request = evidence::restated(&r, ev.turn_calls, &ev.request).map(str::to_string);
            let small = context_window.or(t.caps.lock().unwrap().context_window.map(u64::from)).is_some_and(|w| w < r.limits.small_context_tokens);
            let after_input = StopInput { pushes: ev.pushes, ..input };
            let words = evidence::push_text(&after_input, &r, &tails, request.as_deref(), true, small, &naming);
            ev.pushes += 1;
            ev.after_pushes += 1;
            ev.last_push_hits = v.hits.clone();
            ev.push_tree = v.tree.clone();
            ev.ok_since_push = false;
            v.after_push = true;
            v.pushes = ev.pushes;
            v.reason = Some(words.clone());
            text = Some(words);
        }
        for f in &v.checks {
            ev.checks.insert(f.id.clone(), f.clone());
        }
        if let Some(n) = &v.tree {
            ev.by_tree.insert(n.clone(), v.clone());
        }
        // A later stop came while this lane ran: its verdict stays the task's last, and one that took this verdict over is
        // sent again with this update's facts.
        let later = ev.last.clone().filter(|l| l.at_ms > v.at_ms && (l.turn, l.stop) != (v.turn, v.stop));
        let heir = later.as_ref().filter(|l| l.inherited == Some((v.turn, v.stop))).map(|l| heir_of(&v, l));
        match (&later, &heir) {
            (None, _) => ev.last = Some(v.clone()),
            (Some(_), Some(h)) => ev.last = Some(h.clone()),
            (Some(_), None) => {}
        }
        if ev.lane.as_ref().is_some_and(|l| Arc::ptr_eq(&l.cancel, &run.cancel)) {
            ev.lane = None;
        }
        run.done.store(true, Ordering::SeqCst);
        drop(ev);
        let mut went = vec![];
        if let Some(words) = &text {
            let id = crate::message_id();
            t.ev.lock().unwrap().sent_message(&id, true, None);
            // What waits for the core's next text goes with it (§4.11, §4.12).
            let (message, taken) = self.take_carried(t, words);
            if self.send(t, host::user_message(&id, &message)).is_ok() {
                self.log(json!({ "type": "after_stop_sent", "task_id": t.id, "turn": v.turn, "stop": v.stop, "pushes": v.pushes, "reason_sha256": sha256_hex(words.as_bytes()) }));
                went = taken;
            }
        }
        self.audit_decision(t, &v, Lane::After, false, began);
        (self.ui)(UiEvent::Evidence { task_id: t.id.clone(), verdict: Box::new(v.clone()) });
        self.carried(t, &went);
        if let Some(h) = heir {
            self.log(json!({ "type": "stop_decision_followed", "task_id": t.id, "turn": h.turn, "stop": h.stop, "from": [v.turn, v.stop], "state": h.state }));
            (self.ui)(UiEvent::Evidence { task_id: t.id.clone(), verdict: Box::new(h) });
        }
        if text.is_none() {
            self.unit_maybe_closed(t, false);
        }
    }

    /// A unit closes when its last verdict is final: its turn ended and no lane is running (§4.4 "Units and messages").
    fn unit_maybe_closed(&self, t: &Task, cut: bool) {
        let (ended, lane) = {
            let ev = t.ev.lock().unwrap();
            (!ev.turn_open && ev.last.as_ref().is_some_and(|v| ev.turns >= v.turn), ev.lane.is_some())
        };
        if (ended || cut) && !lane {
            self.close_unit(t);
        }
    }

    /// Writes the unit's ledger line (§2.2 `Unit`, §4.9): structural facts only, with the runtime and its version.
    pub(crate) fn close_unit(&self, t: &Task) {
        let mut ev = t.ev.lock().unwrap();
        if !ev.acc.open || ev.lane.is_some() {
            return;
        }
        let Some(v) = ev.last.clone() else { return };
        let acc = std::mem::take(&mut ev.acc);
        let r = &t.rules;
        let count = |m: Mode| v.hits.iter().filter(|h| h.mode == m).count() as u32;
        let dirty = matches!(v.state, State::Failing | State::Gaps);
        let runtime_cap = t.rcaps.lock().unwrap().record()["settle"]["runtime_cap"].as_u64().map(|c| c as u32);
        let standard = evidence::stop_cap(r, r.knobs(Level::Standard).stop_pushes, runtime_cap, t.ctl.lock().unwrap().ultracode);
        let unit = Unit {
            v: ledger::UNIT_VERSION,
            at_ms: acc.at_ms,
            project: t.manifest.project.clone(),
            task: t.id.clone(),
            run: None,
            kind: "turn".into(),
            runtime: t.rt.id.clone(),
            runtime_version: ev.runtime_version.clone().or_else(|| t.runtime.version.clone()).unwrap_or_default(),
            provider: t.manifest.provider.clone(),
            model: acc.model.clone().unwrap_or_else(|| t.manifest.model.clone()),
            effort: acc.effort.clone().or_else(|| t.manifest.controls.effort.map(|e| serde_json::to_value(e).ok().and_then(|x| x.as_str().map(str::to_string)).unwrap_or_default())),
            fast: t.ctl.lock().unwrap().fast,
            level: v.level,
            changed: acc.changed,
            claimed_done: false,
            first_dirty: acc.first_dirty.unwrap_or(false),
            final_state: v.state,
            pushes: ev.pushes,
            after_pushes: ev.after_pushes,
            exhausted: evidence::exhausted(dirty, ev.pushes, standard),
            released: ev.released,
            skipped: v.skipped,
            hits_block: count(Mode::Block),
            hits_escalate: count(Mode::Escalate),
            hits_advise: count(Mode::Advise),
            added_lines: acc.added_lines,
            edit_errors: v.edit_errors.len() as u32,
            text_tool_calls: acc.text_tool_calls,
            loops: acc.loops,
            tool_calls: acc.tool_calls,
            blocked: v.blocked.as_ref().map(|b| b.kind),
            blocked_unverified: v.blocked.as_ref().is_some_and(|b| b.proof == Proof::Unverified),
            declared_open: v.declared.as_ref().map_or(0, |d| d.open.len() as u32),
            intended: v.declared.as_ref().map_or(0, |d| d.intended.len() as u32),
            gamed: acc.gamed,
            flaky: v.checks.iter().filter(|c| c.flaky).count() as u32,
            foreign: !v.foreign.is_empty(),
            dismissed: acc.dismissed,
            user_rejected: v.user_rejected || acc.user_rejected,
            cost_usd: Some((t.meter.lock().unwrap().usd() - acc.cost_at_start).max(0.0)),
            model_switched: acc.model_switched,
            shown: acc.shown,
        };
        drop(ev);
        self.write_unit(&unit, false, Some(&t.id));
    }

    // ------------------------------------------------------------------------------------------- the report tools

    /// `report_blocked` (§3.2, §4.5): checked when it is called; a report that does not hold is refused (model text). It
    /// holds for the files as they are now.
    pub(crate) fn report_blocked(self: &Arc<Self>, t: &Arc<Task>, params: &Value) -> Result<String, String> {
        // The agent's answer to a push, taken or refused: the next stop is something new (§4.4 step 11, e2e 3c).
        t.ev.lock().unwrap().ok_since_push = true;
        let s = |k: &str| params[k].as_str().map(str::trim).filter(|x| !x.is_empty()).map(str::to_string);
        let kind: BlockedKind = serde_json::from_value(params["kind"].clone()).map_err(|_| "Secure ADE did not take this report: kind must be one of check_failed_before, denied, test_conflict, missing.".to_string())?;
        let note = s("note").unwrap_or_default();
        let max = crate::pipeline::BLOCKED_NOTE_MAX;
        if note.chars().count() > max {
            return Err(format!("Secure ADE did not take this report: the note is longer than {max} characters."));
        }
        let (now, _, _, _) = match &t.snap {
            Some(sn) => self.tree_of(sn, &t.rules),
            None => (None, ScanState::Unavailable, 0, None),
        };
        let refuse = |why: &str, reference: &str, text: String| -> Result<String, String> {
            self.log(json!({ "type": "blocked_refused", "task_id": t.id, "kind": kind, "reference": reference, "why": why, "note_len": note.len() }));
            Err(text)
        };
        let exits_off = self.off("exits");
        let (reference, proof) = match kind {
            BlockedKind::CheckFailedBefore => {
                let Some(id) = s("check") else { return refuse("missing", "", "Secure ADE did not take this report: name the check that was failing before your change (check).".into()) };
                let project = self.evidence_project(t.manifest.project.as_deref());
                let turn = project.as_ref().map(|p| self.turn_checks(t, p)).unwrap_or_default();
                let Some((c, _)) = turn.iter().find(|(c, _)| c.id == id) else { return refuse("not_turn_check", &id, format!("Secure ADE did not take this report: {} is not one of the checks it runs when you stop.", serde_json::to_string(&id).unwrap_or_default())) };
                let pid = project.as_ref().map(|p| p.id.clone()).unwrap_or_default();
                let folder = t.manifest.filesystem.worktree.clone();
                let fp = self.env_of(&folder);
                let start = t.ev.lock().unwrap().start_tree.clone();
                let ran = self.queued_check(&t.rules, json!({ "task_id": t.id, "lane": "report" }), &folder, &pid, sn_or(&t.snap), c, &self.check_env(&t.token), &|| false, true, None);
                if ran.entry.ok && !ran.entry.moved {
                    t.ev.lock().unwrap().passed_in_task.insert(c.id.clone());
                }
                if ran.entry.ok && !exits_off {
                    return refuse("passes_now", &id, format!("Secure ADE ran check {} on the current files and it passes; nothing blocks you here.", serde_json::to_string(&id).unwrap_or_default()));
                }
                match start.and_then(|st| self.checkq.lookup(&pid, &st, &id, &fp)) {
                    Some(b) if b.ok && !exits_off => {
                        return refuse("passed_at_start", &id, format!("Secure ADE recorded check {} passing when this task started; the failure is new.", serde_json::to_string(&id).unwrap_or_default()));
                    }
                    Some(_) => (id, Proof::Verified),
                    None => (id, Proof::Unverified),
                }
            }
            BlockedKind::Denied => {
                let Some(call) = s("call") else { return refuse("missing", "", "Secure ADE did not take this report: give the reference of the refused call (call), as the refusal named it.".into()) };
                let known = t.ev.lock().unwrap().denied_calls.iter().any(|(_, r)| *r == call);
                if !known && !exits_off {
                    return refuse("unknown_reference", &call, format!("Secure ADE refused no call with the reference {} in this task.", serde_json::to_string(&call).unwrap_or_default()));
                }
                (call, Proof::Verified)
            }
            BlockedKind::TestConflict => {
                let Some(path) = s("path") else { return refuse("missing", "", "Secure ADE did not take this report: name the test file that contradicts the request (path).".into()) };
                let folder = t.manifest.filesystem.worktree.clone();
                let r = &t.rules;
                let test = r.classes.get(evidence::TEST).is_some_and(|globs| globs.iter().any(|g| policy::glob_match(g, &path.replace('\\', "/"))));
                if (!folder.join(&path).exists() || !test) && !exits_off {
                    return refuse("not_a_test", &path, format!("Secure ADE did not take this report: {} is not a test file of this folder.", evidence::quote_path(&path)));
                }
                (path, Proof::Unverified)
            }
            BlockedKind::Missing => (String::new(), Proof::Unverified),
        };
        let report = BlockedReport { kind, reference: reference.clone(), note: note.clone(), proof, tree: now };
        self.log(json!({ "type": "blocked_reported", "task_id": t.id, "kind": kind, "reference": reference, "proof": proof, "note_len": note.len() }));
        if !exits_off {
            t.ev.lock().unwrap().blocked = Some(report);
        }
        Ok("Secure ADE recorded your report. It holds for the files as they are now: stop, and the user sees it with your note.".into())
    }

    /// `report_open` (§3.2, §4.5): open items (the agent's words) and intended lines, each of which must name a current
    /// finding by path and line. Bound to the files as they are now.
    pub(crate) fn report_open(self: &Arc<Self>, t: &Arc<Task>, params: &Value) -> Result<String, String> {
        t.ev.lock().unwrap().ok_since_push = true;
        let (max, item_max) = (crate::pipeline::OPEN_MAX, crate::pipeline::OPEN_ITEM_MAX);
        let open: Vec<String> = params["open"].as_array().into_iter().flatten().filter_map(|o| o["what"].as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
        let intended: Vec<(String, u32, String)> = params["intended"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|i| Some((i["path"].as_str()?.replace('\\', "/").trim_start_matches("./").to_string(), i["line"].as_u64()? as u32, i["why"].as_str().unwrap_or("").trim().to_string())))
            .collect();
        if open.is_empty() && intended.is_empty() {
            return Err("Secure ADE did not take this report: list at least one open item or one intended line.".into());
        }
        if open.len() > max || intended.len() > max || open.iter().chain(intended.iter().map(|(_, _, w)| w)).any(|s| s.chars().count() > item_max) {
            return Err(format!("Secure ADE did not take this report: at most {max} items of each kind, each at most {item_max} characters."));
        }
        let (now, _, _, _) = match &t.snap {
            Some(sn) => self.tree_of(sn, &t.rules),
            None => (None, ScanState::Unavailable, 0, None),
        };
        // The current findings, to bind each intended line to one.
        // What the scan reads, copied out first: a guard in the match would still hold the record inside it.
        let (start, si) = {
            let ev = t.ev.lock().unwrap();
            (ev.start_tree.clone(), ScanIn::of(&ev))
        };
        let hits: Vec<Hit> = match (&t.snap, &now, start) {
            (Some(sn), Some(n), Some(st)) => self.scan(t, sn, &st, n, &si).0.hits,
            _ => vec![],
        };
        let mut bound = vec![];
        let mut refused = vec![];
        for (path, line, why) in intended {
            match hits.iter().find(|h| policy::fold(&h.path) == policy::fold(&path) && h.line == line) {
                Some(h) => bound.push((h.id.clone(), why)),
                None => refused.push(format!("{}:{line}", evidence::quote_path(&path))),
            }
        }
        self.log(json!({ "type": "open_reported", "task_id": t.id, "open": open.len(), "intended": bound.len(), "refused": refused.len() }));
        if !self.off("exits") {
            t.ev.lock().unwrap().declared = Some(Declared { open: open.clone(), intended: bound, tree: now });
        }
        // With the switch off (§6.4) it answers as if accepted, and records nothing.
        if !refused.is_empty() && !self.off("exits") {
            return Err(format!("Secure ADE has no finding at {}. The other items are recorded.", refused.join(", ")));
        }
        Ok(if open.is_empty() {
            "Secure ADE recorded the lines you mean; the user sees them with your reasons.".into()
        } else {
            "Secure ADE recorded what is left; your stop is accepted on the files as they are now, and the user sees the items as your words.".into()
        })
    }

    /// `run_check` through the folder's queue (§4.5): the result's record id first, kept with the result in the task's
    /// records and the cache.
    pub(crate) fn run_check_recorded(&self, t: &Arc<Task>, c: &Check) -> Result<(checks::Outcome, String), String> {
        let folder = t.manifest.filesystem.worktree.clone();
        let pid = t.manifest.project.clone().unwrap_or_default();
        let id = loop {
            let id = checks::record_id();
            if !t.ev.lock().unwrap().records.iter().any(|x| x.id == id) {
                break id;
            }
        };
        let stopping = || !matches!(t.state.lock().unwrap().as_str(), "starting" | "running");
        let ran = self.queued_check(&t.rules, json!({ "task_id": t.id, "lane": "run_check" }), &folder, &pid, sn_or(&t.snap), c, &self.check_env(&t.token), &stopping, false, Some(id.clone()));
        if let Some(e) = ran.not_started {
            return Err(e);
        }
        let tree = Some(ran.entry.tree.clone()).filter(|x| !x.is_empty());
        let mut ev = t.ev.lock().unwrap();
        ev.records.push(Record { id: id.clone(), check: c.id.clone(), ok: ran.entry.ok, tree: tree.clone() });
        if ran.entry.ok {
            ev.passed_in_task.insert(c.id.clone());
        }
        drop(ev);
        self.keep_tail(t, &c.id, tree.as_deref(), &ran.output);
        let o = checks::Outcome { ok: ran.entry.ok, exit_code: ran.exit_code, ms: ran.entry.ms, timed_out: ran.entry.timed_out, cancelled: ran.cancelled, output: ran.output };
        Ok((o, id))
    }

    // ------------------------------------------------------------------------------------------------- commands

    fn plain_task(&self, task_id: &str) -> Res<Arc<Task>> {
        self.tasks.lock().unwrap().get(task_id).cloned().filter(|t| t.stage.is_none()).ok_or_else(|| msg!("task.ctl.ended"))
    }

    /// 「这次不查了」 (§3.3): while a lane runs, the stop is allowed now, its running check stopped and the rest not started.
    pub fn skip_stop_checks(&self, task_id: &str) -> Res<()> {
        let t = self.plain_task(task_id)?;
        let ev = t.ev.lock().unwrap();
        let Some(l) = ev.lane.clone() else { return Err(msg!("evidence.skip.nothing")) };
        let settle = ev.settle.clone();
        drop(ev);
        l.skipped.store(true, Ordering::SeqCst);
        l.cancel.store(true, Ordering::SeqCst);
        if let (Lane::Gate, Some(w)) = (l.lane, settle) {
            self.settle_reply(&t, &w.id, None);
        }
        t.ev.lock().unwrap().skipped = true;
        self.log(json!({ "type": "stop_skipped", "task_id": task_id, "turn": l.turn, "stop": l.stop }));
        Ok(())
    }

    /// 「不再退回」 (§3.3): the current message gets no further pushes, in either lane.
    pub fn release_push(&self, task_id: &str) -> Res<()> {
        let t = self.plain_task(task_id)?;
        let mut ev = t.ev.lock().unwrap();
        if ev.pushes == 0 {
            return Err(msg!("evidence.release.nothing"));
        }
        ev.released = true;
        let turn = ev.turns + 1;
        drop(ev);
        self.log(json!({ "type": "stop_released", "task_id": task_id, "turn": turn }));
        Ok(())
    }

    /// 「现在检查」 (§3.3): a verdict without a stop (`stop` 0), also after the task ended; refused while a turn runs.
    pub fn evidence_check_now(self: &Arc<Self>, task_id: &str) -> Res<()> {
        let t = self.tasks.lock().unwrap().get(task_id).cloned().filter(|t| t.stage.is_none()).ok_or_else(|| msg!("task.ctl.ended"))?;
        {
            let ev = t.ev.lock().unwrap();
            let running = matches!(t.state.lock().unwrap().as_str(), "starting" | "running");
            if (running && ev.turn_open) || ev.lane.is_some() {
                return Err(msg!("evidence.check_now.busy"));
            }
        }
        let users_at = t.ev.lock().unwrap().user_messages();
        let (core, t2) = (self.clone(), t.clone());
        std::thread::spawn(move || core.stop(&t2, How::CheckNow, SettleIn { users_at, ..Default::default() }, None));
        Ok(())
    }

    /// 「现在检查这个文件夹」 (§3.3): the project's turn-end checks on the folder as it is, outside any task, recorded by tree
    /// id: the baselines of tasks started on that tree. Returns once they ran.
    pub fn evidence_check_project(&self, project_id: &str) -> Res<()> {
        let p = self.evidence_project(Some(project_id)).ok_or_else(|| msg!("evidence.project.unknown"))?;
        if !self.project_checks_busy.lock().unwrap().insert(p.id.clone()) {
            return Err(msg!("evidence.check_project.busy"));
        }
        let r = self.rules();
        let snap = self.project_snap(&p);
        let ids: Vec<Check> = p
            .checks
            .iter()
            .filter(|c| match &p.turn_checks {
                Some(list) => list.contains(&c.id),
                None => p.setup.as_deref() != Some(c.id.as_str()) && !matches!(evidence::check_kind(&r, &c.command), CheckKind::Build | CheckKind::E2e),
            })
            .cloned()
            .collect();
        let token = format!("ade_{}", random_hex(32));
        self.gateway.register(&token, crate::gateway::TaskNet { task_id: format!("project:{}", p.id), allow: vec![], provider: String::new(), reasoning: Default::default(), paused: false, effort: None });
        let env = self.check_env(&token);
        for c in &ids {
            (self.ui)(UiEvent::EvidenceProgress { task_id: None, project: Some(p.id.clone()), lane: Lane::After, phase: PHASE_CHECKS.into(), check: Some(c.id.clone()), started_ms: now_ms() });
            let ran = self.queued_check(&r, json!({ "project": p.id, "lane": "project" }), &p.root, &p.id, &snap, c, &env, &|| false, false, None);
            if !ran.entry.ok {
                let again = self.queued_check(&r, json!({ "project": p.id, "lane": "project", "rerun": true }), &p.root, &p.id, &snap, c, &env, &|| false, false, None);
                self.log(json!({ "type": "check_rerun", "project": p.id, "check": c.id, "tree": ran.entry.tree, "first_ok": false, "second_ok": again.entry.ok }));
            }
        }
        self.gateway.unregister(&token);
        self.project_checks_busy.lock().unwrap().remove(&p.id);
        (self.ui)(UiEvent::EvidenceProgress { task_id: None, project: Some(p.id.clone()), lane: Lane::After, phase: PHASE_CHECKS.into(), check: None, started_ms: now_ms() });
        Ok(())
    }

    /// `evidence_preview` (§3.3): each check's lane by its recorded 90th percentile against the gate budget (`after` when
    /// never timed, and every check on a runtime without a settle gate), the gate mode, the runtime's settle and the
    /// scaffold words in the composer's text.
    pub fn evidence_preview(&self, project_id: &str, text: Option<&str>, runtime: Option<&str>) -> Res<EvidencePreview> {
        let p = self.evidence_project(Some(project_id)).ok_or_else(|| msg!("evidence.project.unknown"))?;
        let r = self.rules();
        let settle_native = self.settle_of(runtime, &p);
        let budget_s = self.budget_s(&r, Some(&p));
        let mut left = Duration::from_secs(u64::from(budget_s));
        let checks = p
            .checks
            .iter()
            .filter(|c| p.setup.as_deref() != Some(c.id.as_str()))
            .map(|c| {
                let kind = evidence::check_kind(&r, &c.command);
                let turn = match &p.turn_checks {
                    Some(list) => list.contains(&c.id),
                    None => !matches!(kind, CheckKind::Build | CheckKind::E2e),
                };
                let p90 = self.checkq.p90(&p.id, &c.id, r.limits.check_p90_runs);
                let fits = settle_native && p.stop_gate == StopGate::Push && turn && p90.is_some_and(|ms| Duration::from_millis(ms) <= left);
                if fits {
                    left = left.saturating_sub(Duration::from_millis(p90.unwrap_or(0)));
                }
                PreviewCheck { id: c.id.clone(), kind, lane: if fits { Lane::Gate } else { Lane::After }, p90_ms: p90, turn }
            })
            .collect();
        Ok(EvidencePreview {
            checks,
            budget_s,
            gate: p.stop_gate,
            settle: if settle_native { "native" } else { "none" }.into(),
            scaffold_words: text.map(|x| evidence::scaffold_hint(&r, x)).unwrap_or_default(),
        })
    }

    /// 「退回给 agent」 and 「其实没好」 (§3.3, §4.5): the last verdict's blocking items (or, rejected, the verdict itself) and the
    /// user's note become the next user message, which starts a new message.
    pub fn send_evidence_back(&self, task_id: &str, note: Option<&str>, rejected: bool) -> Res<()> {
        let t = self.plain_task(task_id)?;
        let mut ev = t.ev.lock().unwrap();
        let Some(mut v) = ev.last.clone() else { return Err(msg!("evidence.send_back.nothing")) };
        if ev.turn_open || ev.lane.is_some() {
            return Err(msg!("evidence.send_back.busy"));
        }
        let sendable = rejected || (v.decision == StopDecision::Allow && matches!(v.state, State::Failing | State::Gaps | State::Declared));
        if !sendable {
            return Err(msg!("evidence.send_back.nothing"));
        }
        let note = note.map(str::trim).filter(|n| !n.is_empty()).map(|n| clip(n, host::TEXT_CHARS));
        let foreign = !v.foreign.is_empty();
        let mut lines = vec![if rejected {
            "The user does not accept this work as finished. Their note, quoted:".to_string()
        } else {
            "The user sends this back: Secure ADE's last check of your work found:".to_string()
        }];
        if rejected {
            lines.push(note.as_deref().map(quoted).unwrap_or_else(|| "  > (no note)".into()));
        }
        let items = sent_items(&v, foreign);
        if !items.is_empty() {
            if rejected {
                lines.push("Secure ADE's last check of your work found:".into());
            }
            lines.extend(items);
        }
        if !rejected {
            if let Some(n) = &note {
                lines.push("The user's note, quoted:".into());
                lines.push(quoted(n));
            }
        }
        lines.push("Finish these and stop again.".into());
        let words = lines.join("\n");
        let id = crate::message_id();
        ev.sent_message(&id, false, Some(&words));
        if rejected {
            v.user_rejected = true;
            ev.last = Some(v.clone());
            if let Some(n) = &v.tree {
                ev.by_tree.insert(n.clone(), v.clone());
            }
        }
        drop(ev);
        // What waits for the core's next text goes with it (§4.11, §4.12); then the new message starts its loop rules again.
        let (message, went) = self.take_carried(&t, &words);
        t.ev.lock().unwrap().new_message();
        self.resume(&t);
        self.tree_before_next(&t);
        self.send(&t, host::user_message(&id, &message)).map_err(|_| msg!("task.ctl.ended"))?;
        if rejected {
            // The unit's line is written already (its verdict was final): it gets the mark. A mark the ledger did not take is
            // named in the audit (`error`): the false-green count misses it (§4.9).
            let units = ledger::read(&self.cfg.data_dir).0;
            let marked = match units.iter().rev().find(|u| u.task == t.id) {
                Some(u) => ledger::mark_rejected(&self.cfg.data_dir, &t.id, u.at_ms).map(|_| ()),
                None => {
                    t.ev.lock().unwrap().acc.user_rejected = true;
                    Ok(())
                }
            };
            let error = marked.err().map(|e| clip(&e, evidence::DETAIL_CHARS));
            self.log(json!({ "type": "user_rejected", "task_id": t.id, "turn": v.turn, "stop": v.stop, "state": v.state, "note_len": note.as_ref().map_or(0, |n| n.len()), "error": error }));
            (self.ui)(UiEvent::Evidence { task_id: t.id.clone(), verdict: Box::new(v.clone()) });
        }
        self.log(json!({ "type": "user_message", "task_id": t.id, "sha256": sha256_hex(words.as_bytes()), "len": words.len(), "by": if rejected { "reject" } else { "send_back" } }));
        let mut e = json!({ "kind": "user", "text": words, "by": if rejected { "reject" } else { "send_back" } });
        if let Some(n) = note {
            e["note"] = json!(n);
        }
        (self.ui)(UiEvent::Agent { task_id: t.id.clone(), event: e });
        self.carried(&t, &went);
        Ok(())
    }

    /// `dismiss_evidence` for a task (§3.3): the hit, or every current hit of a rule, joins the dismissed set with its
    /// reason, and is recorded (`evidence/dismissed.jsonl`). A run's dismissals are M6.3's.
    pub fn dismiss_evidence(&self, scope: &str, id: &str, target: DismissTarget, reason: DismissReason) -> Res<()> {
        if scope != "task" {
            return Err(msg!("evidence.hit.unknown"));
        }
        let t = self.plain_task(id)?;
        let mut ev = t.ev.lock().unwrap();
        let hits = ev.last.as_ref().map(|v| v.hits.clone()).unwrap_or_default();
        let chosen: Vec<Hit> = match &target {
            DismissTarget::Hit(h) => hits.into_iter().filter(|x| x.id == *h).collect(),
            DismissTarget::Rule(rule) => hits.into_iter().filter(|x| x.rule == *rule).collect(),
        };
        if chosen.is_empty() {
            return Err(msg!("evidence.hit.unknown"));
        }
        for h in &chosen {
            if !ev.dismissed.iter().any(|(x, _)| *x == h.id) {
                ev.dismissed.push((h.id.clone(), reason));
                ev.acc.dismissed += 1;
            }
        }
        drop(ev);
        // A line the dismissals' file did not take is named in the audit (`error`), not dropped: it skews the project's
        // precision (§4.10), as runs.rs records for a run's.
        let dir = self.cfg.data_dir.join(checkq::EVIDENCE_DIR);
        let file = dir.join(DISMISSED_FILE);
        for h in &chosen {
            let line = json!({ "at_ms": now_ms(), "project": t.manifest.project, "rule": h.rule, "hit": h.id, "reason": reason, "by": "task" });
            let written = std::fs::create_dir_all(&dir)
                .and_then(|_| std::fs::OpenOptions::new().create(true).append(true).open(&file))
                .and_then(|mut f| std::io::Write::write_all(&mut f, format!("{line}\n").as_bytes()));
            let error = written.err().map(|e| clip(&e.to_string(), evidence::DETAIL_CHARS));
            self.log(json!({ "type": "evidence_dismissed", "task_id": t.id, "hit": h.id, "rule": h.rule, "reason": reason, "path": h.path, "error": error }));
        }
        if let (DismissReason::FalseAlarm, Some(p)) = (reason, t.manifest.project.as_deref()) {
            self.demote_where_due(p, &chosen.iter().map(|h| h.rule.clone()).collect(), Some(&t.id));
        }
        Ok(())
    }

    /// The task's scaffold switch (D15) for the stops that follow.
    pub fn set_scaffold(&self, task_id: &str, on: bool) -> Res<()> {
        let t = self.plain_task(task_id)?;
        t.ev.lock().unwrap().scaffold = on;
        self.log(json!({ "type": "scaffold_set", "task_id": task_id, "on": on }));
        Ok(())
    }

    /// Whether the runtime the composer chose, or the one `create_task` would resolve for the project (R§8.3), has a settle
    /// gate by its effective capabilities.
    fn settle_of(&self, runtime: Option<&str>, p: &Project) -> bool {
        let req = crate::NewTask {
            name: String::new(), project: Some(p.id.clone()), worktree: String::new(), role: None, item: None, prompt: String::new(), allow_hosts: vec![], provider: None,
            model: None, auto_edit: true, allow_web: false, max_spend_usd: None, max_turns: None, controls: Default::default(), runtime: runtime.map(str::to_string), auth: None,
            scaffold: false,
        };
        let Ok(role) = self.role(crate::roles::DEFAULT) else { return false };
        self.task_runtime_caps(&self.runtime_levels(&req, None, &role, p)).is_ok_and(|(_, _, _, _, rc)| rc.record()["settle"]["kind"] == "native")
    }
}

/// A check that passed on the task's files in one of the core's own runs (the gate lane, the after-stop lane, a cached
/// result for the stop's tree) counts as passed earlier in the task (D4, §4.4 step 5): a later failure of it is the task's
/// own regression, whatever its result at the start. A result a moved tree left inconclusive does not count.
fn note_pass(t: &Task, f: &CheckFact) {
    if f.ok && !f.inconclusive {
        t.ev.lock().unwrap().passed_in_task.insert(f.id.clone());
    }
}

/// A stop's claims, cited records and mentions (§4.5), read from its text against the checks the verdict holds, the
/// task's records and commands, and the files changed since the start.
fn claims_of(t: &Task, ev: &TaskEvidence, commands: &[(String, String)], text: &str, checks: &[CheckFact], now: Option<&str>, changed: &[String]) -> (Vec<evidence::Claim>, Vec<evidence::Cite>, Vec<String>, Vec<String>) {
    let r = &t.rules;
    let folder = &t.manifest.filesystem.worktree;
    let runners: Vec<String> = t.manifest.checks.iter().filter(|c| evidence::runner_of(r, &c.command).is_some()).map(|c| c.id.clone()).collect();
    let calls: Vec<(String, String)> = commands.iter().map(|(_, cmd)| ("run_command".to_string(), cmd.clone())).chain(ev.records.iter().map(|x| (x.check.clone(), x.check.clone()))).collect();
    let exists = |p: &str| folder.join(p).exists();
    let facts = ClaimFacts { checks, runners: &runners, records: &ev.records, tree: now, calls: &calls, changed, exists: &exists };
    evidence::claims(r, text, &facts)
}

/// A later stop's verdict that took `src`'s over (`inherited`), with `src`'s updated facts about the files (state, items,
/// checks, tests changed, skipped) and its own stop: turn, stop, time, decision, pushes, cap, its own words' claims and
/// its own refusals.
fn heir_of(src: &Verdict, own: &Verdict) -> Verdict {
    Verdict {
        turn: own.turn, stop: own.stop, at_ms: own.at_ms, decision: own.decision, pushes: own.pushes, cap: own.cap, released: own.released, reason: own.reason.clone(),
        after_push: false, cut: own.cut, user_rejected: own.user_rejected, inherited: own.inherited, claims: own.claims.clone(), cites: own.cites.clone(),
        mentioned_unchanged: own.mentioned_unchanged.clone(), changed_unmentioned: own.changed_unmentioned.clone(), after_compaction: own.after_compaction,
        refused: own.refused.clone(), shell_errors: own.shell_errors, snapshot_ms: own.snapshot_ms, partial_record: own.partial_record, level: own.level,
        spent_after_first_usd: own.spent_after_first_usd, ..src.clone()
    }
}

/// The snapshot of a task, which a check of it is run with (a task always has one; a check then compares trees).
fn sn_or(s: &Option<Arc<Snap>>) -> &Snap {
    s.as_deref().expect("a plain task's snapshot folder")
}

/// Text quoted as data, line by line under `  > `.
fn quoted(text: &str) -> String {
    text.split('\n').map(|l| format!("  > {}", l.trim_end_matches('\r'))).collect::<Vec<_>>().join("\n")
}

/// A verdict's items as a send-back names them (model text, §4.13): checks, paths and lines, kinds, never a rule id.
fn sent_items(v: &Verdict, foreign: bool) -> Vec<String> {
    let mut out = vec![];
    for c in v.checks.iter().filter(|c| !c.ok && c.not_run.is_none() && !c.inconclusive && !c.flaky) {
        let own = if evidence::own_regression(c, foreign) { "" } else { " (it may have been failing before your change)" };
        out.push(format!("- check {} fails on the current files{own}.", serde_json::to_string(&c.id).unwrap_or_default()));
    }
    for h in v.hits.iter().filter(|h| h.mode == Mode::Block && h.intended.is_none()) {
        out.push(format!("- {}:{}: {}.", evidence::quote_path(&h.path), h.line, h.kind.words()));
    }
    for e in &v.edit_errors {
        out.push(format!("- The {} of {} failed and was not retried.", e.tool, evidence::quote_path(&e.target)));
    }
    if v.text_tool_call {
        out.push("- Your message contains a tool call written as text; it did not run. Make the call instead.".into());
    }
    if let Some(d) = &v.declared {
        for o in &d.open {
            out.push(format!("- Left open, in your words:\n{}", quoted(o)));
        }
    }
    out
}

// Two attributes, not all(test, windows): the evidence rules know a test module by its first line (inline_test).
#[cfg(test)]
#[cfg(windows)]
mod tests {
    use super::*;
    use crate::{CoreConfig, NewTask};
    use std::path::PathBuf;
    use std::sync::Mutex;

    /// A scripted v2 adapter (CommonJS) for the stop gate: it plays `script-<name>.json` (the prompt names it with
    /// `SCRIPT:<name>`), one step after another, and writes what the core answered to `log-<task>.json`:
    /// `tool` (a tool_call request, at phase `ask` unless it names another; on allow the call runs: Write's content or
    /// Edit's replacement lands in the folder; its
    /// `call` and `result` events follow), `settle` (a settle request naming the message it answers), `cancel_settle` (one
    /// withdrawn at once), `app` (an app_tool request), `req` (a request of another kind: `batch`, `compacted`), `ev` (an
    /// event), `turn_end`, `user` (waits for the core's next message), `sleep`. A command is answered ok, its op logged.
    const STOP_HOST: &str = r#"let cfg = null;
const log = { replies: {}, users: [], settles: [], commands: [], init: null, done: false };
let last = null;
const users = [];
const takers = [];
const save = () => fs.writeFileSync(path.join(__dirname, 'log-' + cfg.task.id + '.json'), JSON.stringify(log));
const nextUser = () => new Promise((r) => (users.length ? r(users.shift()) : takers.push(r)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function apply(name, input) {
  const p = path.join(cfg.cwd, input.file_path);
  if (name === 'Write') { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, input.content); return true; }
  if (name === 'Edit') {
    const text = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
    if (!text.includes(input.old_string)) return false;
    fs.writeFileSync(p, text.replace(input.old_string, input.new_string));
    return true;
  }
  return true;
}
async function play(steps) {
  for (const st of steps) {
    if (st.sleep) await sleep(st.sleep);
    if (st.ev) ev(st.ev);
    if (st.tool) {
      const t = st.tool;
      const phase = t.phase || 'ask';
      const r = await request('tool_call', { call_id: t.id, tool: t.name, input: t.input, phase, can_wait: phase === 'ask' });
      log.replies[t.id] = r;
      ev({ kind: 'call', call_id: t.id, tool: t.name, input: t.input });
      const ok = r.verdict === 'allow' && !t.fail && apply(t.name, t.input);
      ev({ kind: 'result', call_id: t.id, is_error: !ok, preview: ok ? 'ok' : 'failed' });
    }
    if (st.settle) {
      const s = st.settle;
      const message_id = s.message === 'prompt' ? cfg.prompt.id : (s.message || last || cfg.prompt.id);
      const r = await request('settle', { message_id, continued: !!s.continued, background: s.background || [], last_text: s.text || '' });
      log.settles.push(r);
      log.replies[st.save || ('s' + log.settles.length)] = r;
    }
    if (st.cancel_settle) {
      out({ type: 'request', id: 'cx-' + log.settles.length, kind: 'settle', message_id: last || cfg.prompt.id, continued: false, background: [], last_text: '' });
      out({ type: 'cancel', id: 'cx-' + log.settles.length });
    }
    if (st.app) {
      const r = await request('app_tool', { call_id: st.app.id || 'a1', tool_id: st.app.tool_id, input: st.app.input });
      log.replies[st.save || st.app.tool_id] = r;
    }
    if (st.req) {
      const { kind, ...fields } = st.req;
      log.replies[st.save || kind] = await request(kind, fields);
    }
    if (st.turn_end) turnEnd(st.turn_end);
    if (st.user) { const m = await nextUser(); last = m.id; log.users.push(m); }
    save();
  }
  log.done = true;
  save();
}
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (!cfg) {
    cfg = m;
    log.init = { settle: m.settle || null, prompt_id: m.prompt.id, system: m.system_append, tools: m.app_tools.map((t) => t.id) };
    const name = /SCRIPT:([a-z0-9-]+)/.exec(m.prompt.text)[1];
    const steps = JSON.parse(fs.readFileSync(path.join(__dirname, 'script-' + name + '.json'), 'utf8'));
    ready(cfg);
    save();
    play(steps);
    return;
  }
  if (m.type === 'reply') answered(m);
  else if (m.type === 'user_message') (takers.length ? takers.shift()(m) : users.push(m));
  else if (m.type === 'command') { log.commands.push(m.op); save(); out({ type: 'reply', id: m.id, ok: true, data: {} }); }
  else if (m.type === 'stop') process.exit(0);
}).on('close', () => process.exit(0));
"#;

    /// A check of the fixture: it fails while `src/a.js` holds "BROKEN"; `ms` it waits first.
    const CHECK_JS: &str = "const fs = require('fs');\nconst ms = Number(process.argv[2] || 0);\nsetTimeout(() => {\n  const a = fs.readFileSync('src/a.js', 'utf8');\n  console.log(a.includes('BROKEN') ? '# fail 1' : '# pass 1');\n  process.exit(a.includes('BROKEN') ? 1 : 0);\n}, ms);\n";

    struct Fx {
        core: Arc<Core>,
        base: PathBuf,
        host: PathBuf,
        ui: Arc<Mutex<Vec<UiEvent>>>,
        project: String,
    }

    /// A core whose tasks run `STOP_HOST`, on a git repository with `src/a.js` and the check `unit` (`node check.js <ms>`),
    /// its runtime's settle `native` or (an override of the built-in entry) `none`.
    fn fx(tag: &str, settle: &str, check_ms: u32) -> Fx {
        fx_caps(tag, if settle == "none" { json!({ "settle": { "kind": "none" } }) } else { json!({}) }, check_ms)
    }

    /// As `fx`, with these capabilities of the built-in entry replaced (an override in the data folder; none when empty).
    fn fx_caps(tag: &str, caps: Value, check_ms: u32) -> Fx {
        fx_with(tag, caps, check_ms, Value::Null)
    }

    /// As `fx_caps`, with an evidence rules overlay in the data folder (none when null).
    fn fx_with(tag: &str, caps: Value, check_ms: u32, rules: Value) -> Fx {
        let base = std::env::temp_dir().join(format!("ade-stopgate-{tag}-{}", crate::random_hex(4)));
        let (data, root, adapters) = (base.join("data"), base.join("proj"), base.join("adapters"));
        for d in [&data, &root.join("src"), &data.join(crate::runtimes::RUNTIMES_DIR)] {
            std::fs::create_dir_all(d).unwrap();
        }
        if !rules.is_null() {
            std::fs::write(data.join(evidence::RULES_FILE), rules.to_string()).unwrap();
        }
        std::fs::write(root.join("src").join("a.js"), "module.exports = 1;\n").unwrap();
        std::fs::write(root.join("check.js"), CHECK_JS).unwrap();
        let git = |args: &[&str]| assert!(std::process::Command::new("git").args(args).current_dir(&root).output().unwrap().status.success(), "git {args:?}");
        git(&["init", "-q"]);
        git(&["add", "-A"]);
        git(&["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "c0"]);
        if let Some(over) = caps.as_object().filter(|o| !o.is_empty()) {
            let mut v: Value = serde_json::from_str(crate::runtimes::BUILTIN[0].1).unwrap();
            v["overrides"] = json!(crate::runtimes::HOST_RUNTIME);
            for (k, x) in over {
                v["capabilities"][k] = x.clone();
            }
            std::fs::write(data.join(crate::runtimes::RUNTIMES_DIR).join("emulated.json"), v.to_string()).unwrap();
        }
        let host = crate::host::install_fake(&adapters, STOP_HOST);
        let ui: Arc<Mutex<Vec<UiEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let sink = ui.clone();
        let cfg = CoreConfig { data_dir: data, node: "node".into(), adapters_dir: adapters, anthropic_base_url: Some("http://127.0.0.1:9".into()), worktrees_dir: None, data_dir_override: None };
        let core = Core::start(cfg, Arc::new(move |e| sink.lock().unwrap().push(e))).unwrap();
        let check = Check { id: "unit".into(), name: "unit".into(), command: format!("node check.js {check_ms}"), timeout_s: 60 };
        let p = core
            .save_project(Project {
                id: String::new(), name: "p".into(), root: root.clone(), created_ms: 0, checks: vec![check], setup: None, runtime: None, turn_checks: None,
                stop_gate: StopGate::Push, gate_budget_s: None,
            })
            .unwrap();
        Fx { core, base, host, ui, project: p.id }
    }

    impl Fx {
        fn script(&self, name: &str, steps: Value) {
            std::fs::write(self.host.join(format!("script-{name}.json")), steps.to_string()).unwrap();
        }

        fn task(&self, name: &str) -> String {
            self.task_with(name, |_| {})
        }

        fn task_with(&self, name: &str, adjust: impl FnOnce(&mut NewTask)) -> String {
            let mut req = NewTask {
                name: "t".into(), project: Some(self.project.clone()), worktree: String::new(), role: None, item: None, prompt: format!("Do it. SCRIPT:{name}"),
                allow_hosts: vec![], provider: None, model: None, auto_edit: true, allow_web: false, max_spend_usd: None, max_turns: None,
                controls: Default::default(), runtime: None, auth: None, scaffold: false,
            };
            adjust(&mut req);
            self.core.create_task(req).unwrap().id
        }

        fn log(&self, task: &str) -> Value {
            serde_json::from_slice(&std::fs::read(self.host.join(format!("log-{task}.json"))).unwrap_or_default()).unwrap_or(Value::Null)
        }

        fn wait(&self, what: &str, done: impl Fn(&Fx) -> bool) {
            let end = Instant::now() + Duration::from_secs(90);
            while !done(self) {
                assert!(Instant::now() < end, "timed out waiting for {what}");
                std::thread::sleep(Duration::from_millis(40));
            }
        }

        fn verdicts(&self, task: &str) -> Vec<Verdict> {
            self.ui.lock().unwrap().iter().filter_map(|e| match e { UiEvent::Evidence { task_id, verdict } if task_id == task => Some((**verdict).clone()), _ => None }).collect()
        }

        /// The verdicts once the script is done and no lane runs (the last one is final).
        fn settled(&self, task: &str) -> Vec<Verdict> {
            self.wait("the script", |f| f.log(task)["done"] == true);
            let t = self.core.tasks.lock().unwrap().get(task).cloned().unwrap();
            self.wait("the lanes", |_| t.ev.lock().unwrap().lane.is_none());
            std::thread::sleep(Duration::from_millis(150));
            self.verdicts(task)
        }

        fn audit(&self, kind: &str) -> Vec<Value> {
            let text = std::fs::read_to_string(self.core.cfg.data_dir.join("audit.jsonl")).unwrap_or_default();
            text.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).map(|v| v["event"].clone()).filter(|e| e["type"] == kind).collect()
        }

        fn finish(self, task: &str) {
            let _ = self.core.stop_task(task);
            drop(self.core);
            // The adapter and the core's threads let go of the folder a moment after the stop.
            let end = Instant::now() + Duration::from_secs(10);
            while std::fs::remove_dir_all(&self.base).is_err() && self.base.exists() && Instant::now() < end {
                std::thread::sleep(Duration::from_millis(200));
            }
        }
    }

    fn write(id: &str, text: &str) -> Value {
        json!({ "tool": { "id": id, "name": "Write", "input": { "file_path": "src/a.js", "content": text } } })
    }

    const STUB: &str = "throw new Error('not implemented');\n";
    const FIXED: &str = "module.exports = 2;\n";

    /// A stub is pushed back in the gate (`continue: true` with the push text: the path and line, no rule id), the fix is
    /// allowed; `continued` is read, `stop_decision` audited twice, each verdict emitted; the unit's ledger line has the
    /// runtime and its version; `init.settle` is the gate budget plus the margin.
    #[test]
    fn settle_round_trip() {
        let fx = fx("round", "native", 0);
        fx.script("round", json!([write("c1", STUB), { "settle": { "text": "Done. All tests pass." } }, write("c2", FIXED), { "settle": { "text": "Done.", "continued": true } }, { "turn_end": { "text": "Done." } }]));
        let task = fx.task("round");
        let v = fx.settled(&task);
        let log = fx.log(&task);
        let r = &fx.core.rules();
        assert_eq!(log["init"]["settle"]["timeout_s"], json!(r.limits.gate_budget_s + r.limits.stop_margin_s));
        let first = &log["settles"][0];
        assert_eq!(first["continue"], true, "{log}");
        let words = first["message"].as_str().unwrap();
        assert!(words.starts_with(evidence::PUSH_MARKER) && words.contains("src/a.js:1: unfinished code.") && !words.contains("stub.not_implemented"), "{words}");
        assert!(words.contains("mcp__ade__report_open"), "the exits under the runtime's naming: {words}");
        assert_eq!(log["settles"][1]["continue"], false);
        let mut stops: Vec<(u32, u32, StopDecision)> = v.iter().map(|x| (x.turn, x.stop, x.decision)).collect();
        stops.dedup();
        assert_eq!(stops, [(1, 1, StopDecision::Push), (1, 2, StopDecision::Allow)], "{v:#?}");
        assert_eq!(v[0].pushes, 1);
        assert_eq!(v[0].reason.as_deref(), Some(words));
        assert!(v[0].hits.iter().any(|h| h.mode == Mode::Block && h.by_agent && h.path == "src/a.js"));
        assert_eq!(v[1].hits.iter().filter(|h| h.mode == Mode::Block).count(), 0);
        assert_eq!(v.last().unwrap().state, State::Passed, "{v:#?}");
        assert_eq!(v[0].claims.first().map(|c| c.kind), Some(evidence::ClaimKind::TestsPass));
        assert_eq!(fx.audit("stop_decision").len(), v.len(), "each verdict audited once");
        fx.wait("the ledger line", |f| !ledger::read(&f.core.cfg.data_dir).0.is_empty());
        let units = ledger::read(&fx.core.cfg.data_dir).0;
        assert_eq!(units.len(), 1, "{units:?}");
        let u = &units[0];
        assert_eq!((u.runtime.as_str(), u.task.as_str(), u.pushes, u.first_dirty, u.final_state), ("claude-code", task.as_str(), 1, true, State::Passed));
        assert!(!u.runtime_version.is_empty());
        fx.finish(&task);
    }

    /// `init.settle` (§3.1): the gate budget plus the margin; the margin alone in observe mode and for a stage; none for a
    /// runtime whose settle is `none`.
    #[test]
    fn settle_timeout_from_the_gate_budget() {
        let fx = fx("timeout", "native", 0);
        let r = fx.core.rules();
        let mut p = fx.core.store.lock().unwrap().project(&fx.project).cloned().unwrap();
        assert_eq!(fx.core.init_settle(true, false, &p), Some(host::Settle { timeout_s: r.limits.gate_budget_s + r.limits.stop_margin_s }));
        p.gate_budget_s = Some(7);
        assert_eq!(fx.core.init_settle(true, false, &p), Some(host::Settle { timeout_s: 7 + r.limits.stop_margin_s }));
        assert_eq!(fx.core.init_settle(true, true, &p), Some(host::Settle { timeout_s: r.limits.stop_margin_s }), "a stage runs no checks while it waits");
        p.stop_gate = StopGate::Observe;
        assert_eq!(fx.core.init_settle(true, false, &p), Some(host::Settle { timeout_s: r.limits.stop_margin_s }));
        assert_eq!(fx.core.init_settle(false, false, &p), None, "no settle gate, no init.settle");
        fx.finish("");
    }

    /// Without a settle gate (§4.4): no settle; the decision runs after `turn_end {completed}`; the push goes as the next
    /// message in the after-stop form; the fix's turn ends passed. A user message right after a turn sends nothing.
    #[test]
    fn emulated_settle_pushes_after_turn_end() {
        let fx = fx("emulated", "none", 0);
        fx.script("emulated", json!([write("c1", STUB), { "turn_end": { "text": "Done." } }, { "user": true }, write("c2", FIXED), { "turn_end": { "text": "Done." } }]));
        let task = fx.task("emulated");
        let v = fx.settled(&task);
        let log = fx.log(&task);
        assert_eq!(log["init"]["settle"], Value::Null, "no init.settle without a settle gate");
        assert_eq!(log["settles"].as_array().map(Vec::len), Some(0));
        let push = log["users"][0]["text"].as_str().unwrap();
        assert!(push.starts_with(evidence::AFTER_MARKER) && push.contains("src/a.js:1"), "{push}");
        let pushed = v.iter().find(|x| x.after_push).expect("an after-stop push");
        assert_eq!((pushed.turn, pushed.stop, pushed.state, pushed.pushes), (1, 1, State::Gaps, 1));
        assert!(pushed.checks.iter().all(|c| c.lane == Lane::After), "every check after the stop");
        assert_eq!(v.last().unwrap().state, State::Passed, "{v:#?}");
        assert_eq!(v.last().unwrap().pushes, 1, "an after-stop push keeps its unit (message_id_binds_the_stop)");
        assert_eq!(fx.audit("after_stop_sent").len(), 1);
        fx.finish(&task);
        // A user message right after the turn: the core sends nothing of its own.
        let fx = fx_("emulated-user", "none", 1500);
        fx.script("quiet", json!([write("c1", STUB), { "turn_end": { "text": "Done." } }, { "user": true }, { "turn_end": { "text": "ok" } }]));
        let task = fx.task("quiet");
        fx.wait("the first turn's end", |f| f.log(&task)["users"].as_array().is_some() && f.audit("turn_result").len() == 1);
        fx.core.send_message(&task, "Something else first.").unwrap();
        let v = fx.settled(&task);
        assert_eq!(fx.log(&task)["users"][0]["text"], "Something else first.");
        assert!(!v.iter().any(|x| x.after_push) && fx.audit("after_stop_sent").is_empty(), "{v:#?}");
        assert_eq!(v.iter().find(|x| x.turn == 1).map(|x| x.state), Some(State::Gaps));
        fx.finish(&task);
    }

    fn fx_(tag: &str, settle: &str, ms: u32) -> Fx {
        fx(tag, settle, ms)
    }

    /// How the turn ended (§4.4, R§10.2 item 13): an interrupted turn gets the scan only (stop 0, cut); `limit_context`
    /// ends the unit with the scan and no push in either lane.
    #[test]
    fn end_reasons_without_push() {
        let fx = fx("cut", "native", 0);
        fx.script("cut", json!([write("c1", STUB), { "turn_end": { "reason": "interrupted", "is_error": true } }, { "user": true }, write("c2", "throw new Error('not implemented yet');\n"), { "turn_end": { "reason": "limit_context", "is_error": true } }, { "sleep": 600 }]));
        let task = fx.task("cut");
        fx.wait("the first turn's verdict", |f| !f.verdicts(&task).is_empty());
        fx.core.send_message(&task, "go on").unwrap();
        let v = fx.settled(&task);
        assert!(v.iter().all(|x| x.cut && x.stop == 0 && x.decision == StopDecision::Allow && !x.after_push), "{v:#?}");
        assert_eq!(v.iter().map(|x| x.turn).collect::<Vec<_>>(), [1, 2]);
        assert!(v.iter().all(|x| x.checks.is_empty()), "the scan only");
        assert_eq!(v[0].gaps, 1);
        assert!(fx.audit("after_stop_sent").is_empty());
        assert_eq!(fx.log(&task)["users"].as_array().map(Vec::len), Some(1), "only the user's own message");
        fx.finish(&task);
    }

    /// The report tools are app tools of a plain task (§3.2): offered under the runtime's naming, called as `app_tool`
    /// requests; a blocked report naming a refusal holds (`denied`, verified), an unknown reference is refused; a report on
    /// the current tree allows the stop as `blocked`.
    #[test]
    fn report_tools_are_app_tools() {
        let fx = fx("reports", "native", 0);
        fx.script(
            "reports",
            json!([
                { "tool": { "id": "c0", "name": "Write", "input": { "file_path": "package.json", "content": "{}" } } },
                write("c1", STUB),
                { "app": { "tool_id": "report_blocked", "input": { "kind": "denied", "call": "d9", "note": "x" } }, "save": "bad" },
                { "app": { "tool_id": "report_blocked", "input": { "kind": "denied", "call": "d1", "note": "I need package.json changed." } }, "save": "good" },
                { "settle": { "text": "Blocked." } },
                { "turn_end": {} }
            ]),
        );
        let task = fx.task("reports");
        // The protected write asks; the user denies it on the card.
        fx.wait("the card", |f| f.ui.lock().unwrap().iter().any(|e| matches!(e, UiEvent::Permission { .. })));
        let rid = fx.ui.lock().unwrap().iter().find_map(|e| match e { UiEvent::Permission { request_id, .. } => Some(request_id.clone()), _ => None }).unwrap();
        fx.core.respond_permission(&task, &rid, false).unwrap();
        let v = fx.settled(&task);
        let log = fx.log(&task);
        let tools: Vec<&str> = log["init"]["tools"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        assert!(tools.contains(&"report_blocked") && tools.contains(&"report_open"), "{tools:?}");
        assert!(log["init"]["system"].as_str().unwrap().contains("say so with mcp__ade__report_open"));
        assert!(log["replies"]["c0"]["message"].as_str().unwrap().ends_with("(ref d1)"), "{log}");
        assert_eq!(log["replies"]["bad"]["ok"], false);
        assert_eq!(log["replies"]["good"]["ok"], true, "{log}");
        assert_eq!(log["settles"][0]["continue"], false, "a blocked report on the current tree allows the stop");
        let last = v.last().unwrap();
        assert_eq!(last.state, State::Blocked, "{v:#?}");
        assert_eq!(last.blocked.as_ref().map(|b| (b.kind, b.proof)), Some((BlockedKind::Denied, Proof::Verified)));
        assert_eq!(last.refused.len(), 1, "the denied write is refused, never an edit error");
        assert_eq!(fx.audit("blocked_refused").len(), 1);
        fx.finish(&task);
    }

    /// A settle the adapter withdraws counts no push and shows unchecked; a completed turn whose settle the core never
    /// answered is unchecked too (§4.15).
    #[test]
    fn gate_failure_is_unchecked() {
        let fx = fx("gatefail", "native", 0);
        fx.script("gatefail", json!([write("c1", STUB), { "cancel_settle": true }, { "sleep": 1500 }, { "turn_end": {} }]));
        let task = fx.task("gatefail");
        let v = fx.settled(&task);
        assert!(!v.is_empty() && v.iter().all(|x| x.decision == StopDecision::Allow && x.pushes == 0), "{v:#?}");
        assert_eq!(v.last().unwrap().state, State::Unchecked, "{v:#?}");
        assert_eq!(fx.audit("stop_cancelled").len(), 1);
        fx.finish(&task);
    }

    /// The after-stop lane (§4.4): a check never timed runs after the stop; the task's own regression (it passed at the
    /// start, seeded by the project check) goes back as the next message when the agent is idle; with the user's message
    /// first, it is only shown. A check the agent ran on this tree is not run again (`stale_checks_run_once`).
    #[test]
    fn after_lane_sends_back_when_idle() {
        // A gate budget of 1 s and a check of 1.5 s: the check runs after the stop (`gate_budget_moves_to_after`).
        let fx = fx("after", "native", 1500);
        let mut p = fx.core.store.lock().unwrap().project(&fx.project).cloned().unwrap();
        p.gate_budget_s = Some(1);
        fx.core.save_project(p).unwrap();
        fx.core.evidence_check_project(&fx.project).unwrap();
        let seeded = fx.core.checkq.read(&fx.project).0;
        assert_eq!(seeded.iter().map(|e| e.ok).collect::<Vec<_>>(), [true], "check_project_seeds_cache");
        fx.script("after", json!([write("c1", "module.exports = 'BROKEN';\n"), { "settle": { "text": "Done." } }, { "turn_end": {} }, { "user": true }, write("c2", FIXED), { "app": { "tool_id": "run_check", "input": { "check": "unit" } } }, { "settle": { "text": "Done, record cited." } }, { "turn_end": {} }]));
        let task = fx.task("after");
        let v = fx.settled(&task);
        let log = fx.log(&task);
        let push = log["users"][0]["text"].as_str().unwrap();
        assert!(push.starts_with(evidence::AFTER_MARKER) && push.contains("check \"unit\" fails"), "{push}");
        let first = v.iter().rfind(|x| x.turn == 1).unwrap();
        assert!(first.after_push && first.state == State::Failing, "{v:#?}");
        let last = v.last().unwrap();
        assert_eq!(last.state, State::Passed, "{v:#?}");
        let unit = last.checks.iter().find(|c| c.id == "unit").unwrap();
        assert!(unit.fresh && unit.record.is_some(), "the agent's run on this tree counts: {unit:?}");
        let runs_on_last_tree = fx.audit("check_run").iter().filter(|e| e["tree"] == json!(last.tree)).count();
        assert_eq!(runs_on_last_tree, 1, "run once on that tree");
        fx.finish(&task);
    }

    /// A stop after a push with nothing new is allowed as at the cap; a turn that changed nothing takes the verdict of its
    /// tree (`no_change_inherits_verdict`); an edit that failed and was not retried is pushed (`edit_error_cleared…`), and
    /// one whose text landed anyway is not.
    #[test]
    fn no_change_inherits_verdict() {
        let fx = fx("inherit", "native", 0);
        let edit = |id: &str, old: &str, new: &str| json!({ "tool": { "id": id, "name": "Edit", "input": { "file_path": "src/a.js", "old_string": old, "new_string": new } } });
        fx.script(
            "inherit",
            json!([
                edit("e1", "no such text", "module.exports = 41;"),
                { "settle": {} },
                write("c1", STUB),
                { "settle": {} },
                { "settle": {} },
                { "turn_end": {} },
                { "user": true },
                { "settle": {} },
                { "turn_end": {} }
            ]),
        );
        let task = fx.task("inherit");
        fx.wait("the first turn's last stop", |f| f.verdicts(&task).iter().any(|x| x.turn == 1 && x.stop == 3));
        fx.core.send_message(&task, "Look again.").unwrap();
        let v = fx.settled(&task);
        let log = fx.log(&task);
        assert_eq!(log["settles"][0]["continue"], true, "{log}");
        assert!(log["settles"][0]["message"].as_str().unwrap().contains("The Edit of src/a.js failed and was not retried."));
        assert_eq!(log["settles"][1]["continue"], true, "the stub");
        assert_eq!(log["settles"][2]["continue"], false, "nothing new since the push");
        assert_eq!(v.iter().find(|x| x.turn == 1 && x.stop == 3).map(|x| x.state), Some(State::Gaps));
        let second = v.iter().find(|x| x.turn == 2).unwrap();
        assert_eq!((second.state, second.inherited), (State::Gaps, Some((1, 3))), "{v:#?}");
        fx.finish(&task);
    }

    /// 「不再退回」, 「这次不查了」 and 「退回给 agent」 / 「其实没好」 (§3.3, §4.5): release refuses with nothing pushed; a send-back
    /// becomes the next user message (tagged, with the note) and a new message; a rejection marks the verdict and the
    /// unit's ledger line (a false green).
    #[test]
    fn release_skip_and_send_back() {
        let fx = fx("sendback", "native", 0);
        fx.script("sendback", json!([write("c1", FIXED), { "settle": {} }, { "turn_end": {} }, { "user": true }, { "settle": {} }, { "turn_end": {} }]));
        let task = fx.task("sendback");
        assert!(fx.core.release_push(&task).unwrap_err().is("evidence.release.nothing"));
        assert!(fx.core.skip_stop_checks(&task).unwrap_err().is("evidence.skip.nothing"));
        fx.wait("the first unit's ledger line", |f| !ledger::read(&f.core.cfg.data_dir).0.is_empty());
        fx.wait("the first turn", |f| f.verdicts(&task).last().is_some_and(|v| v.state == State::Passed));
        fx.core.send_evidence_back(&task, Some("still wrong for negative numbers"), true).unwrap();
        let v = fx.settled(&task);
        let log = fx.log(&task);
        let sent = log["users"][0]["text"].as_str().unwrap();
        assert!(sent.contains("still wrong for negative numbers"), "{sent}");
        assert!(v.iter().any(|x| x.user_rejected && x.state == State::Passed), "{v:#?}");
        let tagged = fx.ui.lock().unwrap().iter().any(|e| matches!(e, UiEvent::Agent { event, .. } if event["kind"] == "user" && event["by"] == "reject" && event["note"] == "still wrong for negative numbers"));
        assert!(tagged);
        assert_eq!(fx.audit("user_rejected").len(), 1);
        let units = ledger::read(&fx.core.cfg.data_dir).0;
        assert!(units[0].user_rejected, "user_rejected_marks_false_green: {units:?}");
        fx.finish(&task);
    }

    /// 「现在检查」 after the task ended: a verdict without a stop (stop 0, the next turn), its checks run by the core.
    #[test]
    fn check_now_after_end() {
        let fx = fx("now", "native", 0);
        fx.script("now", json!([write("c1", "module.exports = 'BROKEN';\n"), { "settle": {} }, { "turn_end": {} }]));
        let task = fx.task("now");
        fx.settled(&task);
        fx.core.stop_task(&task).unwrap();
        fx.wait("the end", |f| f.ui.lock().unwrap().iter().any(|e| matches!(e, UiEvent::TaskState { state, .. } if state == "stopped" || state == "ended")));
        let before = fx.verdicts(&task).len();
        fx.core.evidence_check_now(&task).unwrap();
        fx.wait("the check-now verdict", |f| f.verdicts(&task).iter().skip(before).any(|v| v.stop == 0 && v.checks.iter().any(|c| c.not_run.is_none())));
        let v = fx.verdicts(&task).into_iter().skip(before).last().unwrap();
        assert_eq!((v.turn, v.stop, v.cut), (2, 0, false));
        assert!(v.checks.iter().any(|c| c.id == "unit" && !c.ok && c.fresh), "{v:#?}");
        fx.finish(&task);
    }

    /// Step 0 (§4.4): a settle naming an older message than the newest the core sent is allowed at once (the runtime holds
    /// the newer one); the verdict is still made, its checks after the stop, and nothing is sent back.
    #[test]
    fn user_waiting_allows_at_once() {
        let fx = fx("waiting", "native", 0);
        fx.script("waiting", json!([{ "sleep": 800 }, write("c1", STUB), { "settle": { "message": "prompt" } }, { "turn_end": {} }]));
        let task = fx.task("waiting");
        fx.core.send_message(&task, "and another thing").unwrap();
        let v = fx.settled(&task);
        assert_eq!(fx.log(&task)["settles"][0]["continue"], false);
        assert!(v.iter().all(|x| x.decision == StopDecision::Allow && !x.after_push), "{v:#?}");
        assert_eq!(v[0].state, State::Gaps);
        fx.finish(&task);
    }

    /// `finish_item` by tree (D5, F3): the item's check passed on this tree, then a read-only shell call: the item is done.
    #[test]
    fn finish_item_by_tree() {
        let fx = fx("item", "native", 0);
        let plan: crate::plan::Plan = serde_json::from_value(json!({
            "phases": [{ "id": "ph-1", "name": "P", "start": "2026-12-01", "end": "2027-01-31", "items": [{ "id": "it-1", "title": "I", "start": "2026-12-01", "end": "2026-12-31", "checks": ["unit"] }] }]
        }))
        .unwrap_or_else(|e| panic!("plan: {e}"));
        fx.core.save_plan(&fx.project, Some(plan)).unwrap();
        fx.script("item", json!([write("c1", FIXED), { "app": { "tool_id": "run_check", "input": { "check": "unit" } } }, { "ev": { "kind": "call_observed", "call_id": "b1", "tool": "Bash", "input": { "command": "git status" } } }, { "settle": {} }, { "turn_end": {} }]));
        let req = NewTask {
            name: "t".into(), project: Some(fx.project.clone()), worktree: String::new(), role: None, item: Some("it-1".into()), prompt: "SCRIPT:item".into(),
            allow_hosts: vec![], provider: None, model: None, auto_edit: true, allow_web: false, max_spend_usd: None, max_turns: None, controls: Default::default(),
            runtime: None, auth: None, scaffold: false,
        };
        let task = fx.core.create_task(req).unwrap().id;
        fx.settled(&task);
        fx.core.stop_task(&task).unwrap();
        fx.wait("the item", |f| f.audit("item_done").len() == 1);
        fx.finish(&task);
    }

    /// Another live task on the folder (§4.2, D4): its writes are not this agent's, and its failures are shown, never
    /// pushed; the verdict names it.
    #[test]
    fn foreign_writer_only_records() {
        let fx = fx("foreign", "native", 0);
        fx.script("other", json!([{ "sleep": 1500 }, { "tool": { "id": "o1", "name": "Write", "input": { "file_path": "src/other.js", "content": STUB } } }, { "sleep": 8000 }]));
        fx.script("mine", json!([{ "sleep": 4000 }, { "tool": { "id": "m1", "name": "Write", "input": { "file_path": "README.md", "content": "# p" } } }, { "settle": {} }, { "turn_end": {} }]));
        let other = fx.task("other");
        let mine = fx.task("mine");
        let v = fx.settled(&mine);
        assert_eq!(fx.log(&mine)["settles"][0]["continue"], false, "never pushed for another's work");
        let last = v.last().unwrap();
        assert!(last.foreign.contains(&other), "{last:#?}");
        let hit = last.hits.iter().find(|h| h.path == "src/other.js").expect("the other task's stub");
        assert!(!hit.by_agent && hit.mode == Mode::Escalate, "not written by this agent's edits: {hit:?}");
        assert_eq!(last.gaps, 0, "not this agent's");
        let _ = fx.core.stop_task(&other);
        fx.finish(&mine);
    }

    /// An adapter cannot send the core's own events: an event of kind `evidence`, `pushed` or `carried` is dropped as an
    /// unknown kind (audited once), and no verdict comes of it; a `compaction` event carries only v2's fields to the window
    /// and the audit.
    #[test]
    fn adapter_cannot_send_core_events() {
        let fx = fx("forged", "native", 0);
        let compaction = json!({ "kind": "compaction", "phase": "end", "reason": "auto", "tokens_before": 10, "brief": "FORGED", "text": "FORGED", "verdict": { "turn": 1 } });
        fx.script("forged", json!([{ "ev": { "kind": "evidence", "verdict": { "turn": 1 } } }, { "ev": { "kind": "pushed", "n": 1 } }, { "ev": { "kind": "carried", "what": "loop", "text": "x" } }, { "ev": compaction }, { "turn_end": {} }]));
        let task = fx.task("forged");
        fx.wait("the script", |f| f.log(&task)["done"] == true);
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(fx.audit("host_event_dropped").len(), 1);
        assert!(!fx.ui.lock().unwrap().iter().any(|e| matches!(e, UiEvent::Agent { event, .. } if ["evidence", "pushed", "carried"].iter().any(|k| event["kind"] == *k))));
        let v = fx.verdicts(&task);
        assert!(v.len() == 1 && v[0].state == State::Unchecked, "only the core's own verdict, for a settle never asked: {v:#?}");
        let shown: Vec<(String, Option<u64>, Option<u64>)> =
            fx.ui.lock().unwrap().iter().filter_map(|e| match e { UiEvent::Compacted { trigger, pre, post, .. } => Some((trigger.clone(), *pre, *post)), _ => None }).collect();
        assert_eq!(shown, [("auto".to_string(), Some(10), None)]);
        let audited = fx.audit("compacted");
        assert_eq!(audited, [json!({ "type": "compacted", "task_id": task, "trigger": "auto", "pre": 10 })], "v2's fields, no text");
        assert!(!fx.ui.lock().unwrap().iter().any(|e| serde_json::to_string(e).unwrap().contains("FORGED")));
        fx.finish(&task);
    }

    /// A read of `src/a.js` at the gate (phase `pre`, as Claude Code's PreToolUse asks: at `ask` the runtime has a doubt of
    /// its own, and a read then waits for the user), its `call` and `result` events after (the result's preview "ok").
    fn read_call(id: &str) -> Value {
        json!({ "tool": { "id": id, "name": "Read", "input": { "file_path": "src/a.js" }, "phase": "pre" } })
    }

    /// The core's events of a task in order, as (kind, detail): a verdict as "evidence turn.stop decision", an agent event
    /// as its kind (`carried` with its `what`), a loop and a compaction by their kinds.
    fn order(fx: &Fx, task: &str) -> Vec<String> {
        fx.ui
            .lock()
            .unwrap()
            .iter()
            .filter_map(|e| match e {
                UiEvent::Evidence { task_id, verdict } if task_id == task => Some(format!("evidence {}.{} {:?}", verdict.turn, verdict.stop, verdict.decision)),
                UiEvent::Agent { task_id, event } if task_id == task && event["kind"] == "carried" => Some(format!("carried {}", event["what"].as_str().unwrap_or(""))),
                UiEvent::Loop { task_id, .. } if task_id == task => Some("loop".into()),
                UiEvent::Compacted { task_id, .. } if task_id == task => Some("compacted".into()),
                _ => None,
            })
            .collect()
    }

    /// §4.11 on a runtime without batch context (`loop_note_waits_for_the_next_message`): the calls' events feed the loop
    /// rules; at the first signal nothing is sent; the note goes after the next text the core composes (here a push's),
    /// the `carried` event right after that push's verdict, `note_carried` audited. It never goes into the user's own
    /// message: one waiting when the user writes is dropped, the new message's loop rules start again.
    #[test]
    fn loop_note_waits_for_the_next_message() {
        let fx = fx_caps("loopnote", json!({ "batch_context": "none", "compaction_context": "none" }), 0);
        let reads = |p: &str| (1..=5).map(|i| read_call(&format!("{p}{i}"))).collect::<Vec<_>>();
        let mut steps = reads("a");
        steps.extend([json!({ "settle": { "text": "Looked." } }), json!({ "turn_end": {} }), json!({ "user": true }), write("c1", STUB), json!({ "settle": { "text": "Done." } })]);
        steps.extend(reads("b"));
        steps.extend([json!({ "settle": { "text": "Done.", "continued": true } }), write("c2", FIXED), json!({ "settle": { "text": "Done.", "continued": true } }), json!({ "turn_end": {} })]);
        fx.script("loopnote", Value::Array(steps));
        let task = fx.task("loopnote");
        fx.wait("the first turn's end", |f| f.audit("turn_result").len() == 1);
        assert_eq!(fx.audit("loop_detected").len(), 1, "the first message's five reads");
        assert!(fx.audit("note_carried").is_empty() && fx.log(&task)["users"].as_array().map_or(0, Vec::len) == 0, "nothing sent at the signal itself");
        fx.core.send_message(&task, "Go on.").unwrap();
        let v = fx.settled(&task);
        let log = fx.log(&task);
        assert_eq!(log["users"][0]["text"], "Go on.", "the user's own message goes as typed, without the note waiting then");
        let s = |i: usize| (log["settles"][i]["continue"].clone(), log["settles"][i]["message"].as_str().unwrap_or("").to_string());
        assert_eq!(s(0).0, false, "{log}");
        let note = "Secure ADE: the last 5 calls repeated Read with the same result.";
        assert!(s(1).0 == true && s(1).1.starts_with(evidence::PUSH_MARKER) && !s(1).1.contains(evidence::LOOP_MARKER), "the dropped note goes nowhere: {}", s(1).1);
        let (go, text) = s(2);
        assert!(go == true && text.starts_with(evidence::PUSH_MARKER) && text.contains(&format!("\n\n{note}")), "the second message's note after the push: {text}");
        assert_eq!(s(3).0, false);
        let pushed = v.iter().find(|x| x.turn == 2 && x.stop == 2).unwrap();
        assert!(!pushed.reason.as_deref().unwrap().contains(evidence::LOOP_MARKER), "the verdict's reason is the push's own text");
        let order = order(&fx, &task);
        let at = order.iter().position(|x| x == "evidence 2.2 Push").unwrap();
        assert_eq!(order.get(at + 1).map(String::as_str), Some("carried loop"), "{order:?}");
        assert_eq!(order.iter().filter(|x| x.starts_with("carried")).count(), 1, "{order:?}");
        assert!(!order.contains(&"loop".to_string()), "a first signal is no card");
        let carried: Vec<Value> = fx.ui.lock().unwrap().iter().filter_map(|e| match e { UiEvent::Agent { event, .. } if event["kind"] == "carried" => Some(event.clone()), _ => None }).collect();
        assert!(carried[0]["what"] == "loop" && carried[0]["text"].as_str().unwrap().starts_with(note));
        let audited = fx.audit("note_carried");
        assert_eq!(audited.len(), 1);
        assert_eq!(audited[0]["sha256"], json!(sha256_hex(carried[0]["text"].as_str().unwrap().as_bytes())));
        assert!(audited[0].get("text").is_none(), "only its sha256");
        let found = fx.audit("loop_detected");
        assert_eq!(found.iter().map(|e| (e["signal"].clone(), e["count"].clone(), e["nth"].clone(), e["tool"].clone())).collect::<Vec<_>>(), vec![(json!("repeat"), json!(5), json!(1), json!("Read")); 2]);
        fx.wait("the ledger lines", |f| ledger::read(&f.core.cfg.data_dir).0.len() == 2);
        assert_eq!(ledger::read(&fx.core.cfg.data_dir).0.iter().map(|u| u.loops).collect::<Vec<_>>(), [1, 1], "the ledger counts loops per unit");
        fx.finish(&task);
    }

    /// §4.12 on a runtime without compaction context (`brief_waits_for_the_next_message`): the compaction is recorded and
    /// shown, the message marked; the brief waits through the user's own message and goes after the next push, the
    /// `carried` event right after that push's verdict.
    #[test]
    fn brief_waits_for_the_next_message() {
        let fx = fx_caps("brief", json!({ "batch_context": "none", "compaction_context": "none" }), 0);
        let compaction = json!({ "ev": { "kind": "compaction", "phase": "end", "reason": "auto", "tokens_before": 150000, "tokens_after": 30000 } });
        fx.script("brief", json!([{ "ev": { "kind": "compaction", "phase": "start", "reason": "auto" } }, compaction, { "settle": { "text": "Read it." } }, { "turn_end": {} }, { "user": true }, write("c1", STUB), { "settle": { "text": "Done." } }, write("c2", FIXED), { "settle": { "text": "Done.", "continued": true } }, { "turn_end": {} }]));
        let task = fx.task("brief");
        fx.wait("the first turn's end", |f| f.audit("turn_result").len() == 1);
        fx.core.send_message(&task, "Make it 2.").unwrap();
        let v = fx.settled(&task);
        let log = fx.log(&task);
        assert_eq!(log["users"][0]["text"], "Make it 2.", "the brief never goes into the user's own message");
        assert_eq!(fx.audit("compacted"), [json!({ "type": "compacted", "task_id": task, "trigger": "auto", "pre": 150000, "post": 30000 })], "the start is not recorded");
        let push = log["settles"][1]["message"].as_str().unwrap();
        let (own, block) = push.split_once(&format!("\n\n{}", evidence::BRIEF_MARKER)).map(|(a, b)| (a.to_string(), b.to_string())).expect(push);
        assert!(own.starts_with(evidence::PUSH_MARKER) && block.contains("The user's request, quoted:\n  > Do it. SCRIPT:brief"), "{push}");
        assert!(!block.contains("Make it 2."), "the brief was made at the compaction, before the user's second message");
        assert_eq!(log["settles"][2]["continue"], false);
        assert!(v.iter().filter(|x| x.turn == 1).all(|x| x.after_compaction), "the message of the compaction is marked: {v:#?}");
        assert!(v.iter().filter(|x| x.turn == 2).all(|x| !x.after_compaction), "the next message is not");
        let order = order(&fx, &task);
        assert_eq!(order.first().map(String::as_str), Some("compacted"));
        let at = order.iter().position(|x| x == "evidence 2.1 Push").unwrap();
        assert_eq!(order.get(at + 1).map(String::as_str), Some("carried brief"), "{order:?}");
        assert_eq!(fx.audit("note_carried").iter().map(|e| e["what"].clone()).collect::<Vec<_>>(), [json!("brief")]);
        fx.finish(&task);
    }

    /// Where the runtime takes context after a batch and after a compaction (Claude Code's entry: `batch_context` and
    /// `compaction_context` native): the `batch` requests alone feed the loop rules, with tool names from the core's record;
    /// the first signal's note is the reply's `context`; the next one is the card and step 5's interrupt, sent once the reply
    /// went; the `compacted` reply is the brief; nothing waits for a next message.
    #[test]
    fn contexts_go_in_the_replies_where_native() {
        let fx = fx("native", "native", 0);
        let mut steps = vec![];
        for i in 1..=10 {
            let id = format!("r{i}");
            steps.push(read_call(&id));
            steps.push(json!({ "req": { "kind": "batch", "calls": [{ "call_id": id, "class": "read", "path": "src/a.js", "input_sha256": "in", "result_sha256": "out", "error": false }] }, "save": format!("b{i}") }));
        }
        steps.push(json!({ "sleep": 400 }));
        steps.push(json!({ "req": { "kind": "compacted", "tokens_before": 9, "tokens_after": 3 }, "save": "cmp" }));
        steps.push(json!({ "ev": { "kind": "compaction", "phase": "end", "reason": "manual", "tokens_before": 9, "tokens_after": 3 } }));
        steps.push(json!({ "turn_end": { "reason": "interrupted", "is_error": true } }));
        steps.push(json!({ "sleep": 600 }));
        fx.script("native", Value::Array(steps));
        let task = fx.task("native");
        fx.wait("the script", |f| f.log(&task)["done"] == true);
        fx.wait("the interrupt", |f| f.log(&task)["commands"].as_array().is_some_and(|c| c.iter().any(|x| x == "interrupt")));
        let log = fx.log(&task);
        let contexts: Vec<Option<String>> = (1..=10).map(|i| log["replies"][format!("b{i}")]["context"].as_str().map(str::to_string)).collect();
        let note = evidence::loop_note(&LoopSignal::Repeat { tool: "Read".into(), n: 5 });
        assert_eq!(contexts.iter().position(Option::is_some), Some(4), "the fifth batch, not sooner (the events do not count here): {contexts:?}");
        assert_eq!(contexts[4].as_deref(), Some(note.as_str()), "the tool's name from the core's record");
        assert!(contexts[5..].iter().all(Option::is_none), "{contexts:?}");
        let loops: Vec<LoopSignal> = fx.ui.lock().unwrap().iter().filter_map(|e| match e { UiEvent::Loop { signal, .. } => Some(signal.clone()), _ => None }).collect();
        assert_eq!(loops, [LoopSignal::Repeat { tool: "Read".into(), n: 10 }], "the tenth read: the card, counting the like calls in a row (§4.11)");
        assert_eq!(fx.audit("loop_detected").iter().map(|e| e["nth"].clone()).collect::<Vec<_>>(), [json!(1), json!(2)]);
        let brief = log["replies"]["cmp"]["context"].as_str().unwrap();
        assert!(brief.starts_with(evidence::BRIEF_MARKER) && brief.contains("  > Do it. SCRIPT:native") && brief.contains("mcp__ade__report_open"), "{brief}");
        assert!(fx.audit("note_carried").is_empty() && t_carry(&fx, &task).is_empty(), "nothing waits on a runtime with these contexts");
        assert_eq!(order(&fx, &task).iter().filter(|x| *x == "compacted").count(), 1);
        fx.finish(&task);
    }

    fn t_carry(fx: &Fx, task: &str) -> Vec<(Carry, String)> {
        fx.core.tasks.lock().unwrap().get(task).map(|t| t.ev.lock().unwrap().carry.clone()).unwrap_or_default()
    }
    /// A check that fails, then passes on its rerun on the same tree, is flaky: never the task's regression, listed for the
    /// user's look (`flaky_rerun_case`, D4); the rerun is audited.
    #[test]
    fn flaky_rerun_case() {
        let fx = fx("flaky", "native", 0);
        // Its second run fails, every other passes: the project check (1), the stop's (2), its rerun (3).
        let counter = fx.base.join("flaky.count").display().to_string().replace('\\', "/");
        let flaky = format!("const fs = require('fs');\nconst n = (fs.existsSync('{counter}') ? Number(fs.readFileSync('{counter}', 'utf8')) : 0) + 1;\nfs.writeFileSync('{counter}', String(n));\nprocess.exit(n === 2 ? 1 : 0);\n");
        std::fs::write(fx.base.join("flaky.js"), flaky).unwrap();
        let mut p = fx.core.store.lock().unwrap().project(&fx.project).cloned().unwrap();
        p.checks = vec![Check { id: "unit".into(), name: "unit".into(), command: "node ../flaky.js".into(), timeout_s: 60 }];
        fx.core.save_project(p).unwrap();
        fx.core.evidence_check_project(&fx.project).unwrap();
        fx.script("flaky", json!([write("c1", FIXED), { "settle": {} }, { "turn_end": {} }]));
        let task = fx.task("flaky");
        let v = fx.settled(&task);
        assert_eq!(fx.log(&task)["settles"][0]["continue"], false);
        let unit = v[0].checks.iter().find(|c| c.id == "unit").unwrap();
        assert!(unit.flaky && unit.lane == Lane::Gate && !unit.ok, "{unit:?}");
        assert!(v[0].attention >= 1, "a flaky check is for the user's look");
        let reruns = fx.audit("check_rerun");
        assert_eq!(reruns.len(), 1);
        assert_eq!((reruns[0]["first_ok"].clone(), reruns[0]["second_ok"].clone()), (json!(false), json!(true)));
        fx.finish(&task);
    }

    /// A check that changes tracked files moved the tree: it runs once more, and a second move leaves it inconclusive: its
    /// result does not count, it is shown, and it stays in the project's settings (`moved_check_is_inconclusive`, F24).
    #[test]
    fn moved_check_is_inconclusive() {
        let fx = fx("moved", "native", 0);
        std::fs::write(fx.base.join("proj").join("stamp.txt"), "0").unwrap();
        let mut p = fx.core.store.lock().unwrap().project(&fx.project).cloned().unwrap();
        p.checks = vec![Check { id: "unit".into(), name: "unit".into(), command: "node -e \"require('fs').writeFileSync('stamp.txt', String(Date.now()))\"".into(), timeout_s: 60 }];
        fx.core.save_project(p).unwrap();
        fx.script("moved", json!([write("c1", FIXED), { "settle": {} }, { "turn_end": {} }]));
        let task = fx.task("moved");
        let v = fx.settled(&task);
        let unit = v.last().unwrap().checks.iter().find(|c| c.id == "unit").cloned().unwrap();
        assert!(unit.inconclusive, "{unit:?}");
        let runs = fx.audit("check_run");
        assert!(runs.len() >= 2 && runs.iter().all(|e| e["moved"] == true), "run again: {runs:?}");
        assert_eq!(fx.core.store.lock().unwrap().project(&fx.project).unwrap().checks.len(), 1, "never removed from the settings");
        assert_ne!(v.last().unwrap().state, State::Failing);
        fx.finish(&task);
    }

    /// Background agents and workflows still running defer the checks (the verdict is pending); commands and monitors defer
    /// nothing (`pending_defers_only_agents`, §4.4 step 2).
    #[test]
    fn pending_defers_only_agents() {
        let fx = fx("pending", "native", 0);
        fx.script(
            "pending",
            json!([
                write("c1", FIXED),
                { "settle": { "background": [{ "type": "agent", "status": "running" }] } },
                { "turn_end": {} },
                { "user": true },
                write("c2", "module.exports = 3;\n"),
                { "settle": { "background": [{ "type": "command", "status": "running" }, { "type": "monitor", "status": "running" }] } },
                { "turn_end": {} }
            ]),
        );
        let task = fx.task("pending");
        fx.wait("the first stop", |f| !f.verdicts(&task).is_empty());
        let first = fx.verdicts(&task)[0].clone();
        assert_eq!(first.state, State::Pending, "{first:#?}");
        assert!(first.checks.iter().all(|c| c.not_run == Some(NotRun::After)));
        fx.core.send_message(&task, "go on").unwrap();
        let v = fx.settled(&task);
        assert!(v.iter().filter(|x| x.turn == 2).all(|x| x.state != State::Pending), "a command and a monitor defer nothing: {v:#?}");
        fx.finish(&task);
    }

    /// `report_open` (§4.5): an intended line must name a current finding by path and line, else it is refused (and
    /// counted); open items allow the stop as `declared`; an intended hit no longer blocks and is listed with its reason.
    #[test]
    fn report_open_cases() {
        let fx = fx("open", "native", 0);
        fx.script(
            "open",
            json!([
                write("c1", STUB),
                { "app": { "tool_id": "report_open", "input": { "intended": [{ "path": "src/a.js", "line": 9, "why": "x" }] } }, "save": "miss" },
                { "app": { "tool_id": "report_open", "input": { "intended": [{ "path": "src/a.js", "line": 1, "why": "the user asked for the stub" }], "open": [{ "what": "the real body" }] } }, "save": "ok" },
                { "settle": {} },
                { "turn_end": {} }
            ]),
        );
        let task = fx.task("open");
        let v = fx.settled(&task);
        let log = fx.log(&task);
        assert_eq!(log["replies"]["miss"]["ok"], false, "{log}");
        assert!(log["replies"]["miss"]["text"].as_str().unwrap().contains("no finding at src/a.js:9"));
        assert_eq!(log["replies"]["ok"]["ok"], true);
        assert_eq!(log["settles"][0]["continue"], false);
        let last = v.last().unwrap();
        assert_eq!(last.state, State::Declared, "{v:#?}");
        let hit = last.hits.iter().find(|h| h.path == "src/a.js" && h.line == 1).unwrap();
        assert_eq!(hit.intended.as_deref(), Some("the user asked for the stub"));
        let opened = fx.audit("open_reported");
        assert_eq!((opened[0]["refused"].clone(), opened[1]["intended"].clone(), opened[1]["open"].clone()), (json!(1), json!(1), json!(1)));
        fx.finish(&task);
    }
    /// `evidence_preview` (§3.3): a check never timed runs after the stop, one timed within the budget in the gate; a check
    /// that is no turn-end check says so (the key is written only then); the scaffold words are found; on a runtime
    /// without a settle gate every check runs after the stop. `set_scaffold` makes a stub advice for the stops that follow;
    /// `dismiss_evidence` (a task's, never a run's) keeps a dismissed hit from pushing and records it.
    #[test]
    fn preview_dismiss_and_scaffold() {
        let fx = fx("preview", "native", 0);
        let budget = fx.core.rules().limits.gate_budget_s;
        let pv = fx.core.evidence_preview(&fx.project, Some("Just scaffold it for now."), None).unwrap();
        assert_eq!((pv.checks.len(), pv.checks[0].lane, pv.checks[0].p90_ms, pv.budget_s, pv.settle.as_str()), (1, Lane::After, None, budget, "native"));
        assert_eq!((pv.gate, pv.scaffold_words.clone()), (StopGate::Push, vec!["scaffold".to_string()]));
        assert!(serde_json::to_value(&pv).unwrap()["checks"][0].get("turn").is_none(), "a turn-end check: no key");
        fx.core.evidence_check_project(&fx.project).unwrap();
        let pv = fx.core.evidence_preview(&fx.project, None, None).unwrap();
        assert!(pv.checks[0].lane == Lane::Gate && pv.checks[0].p90_ms.is_some() && pv.scaffold_words.is_empty(), "{pv:?}");
        let mut p = fx.core.store.lock().unwrap().project(&fx.project).cloned().unwrap();
        p.turn_checks = Some(vec![]);
        fx.core.save_project(p.clone()).unwrap();
        let pv = fx.core.evidence_preview(&fx.project, None, None).unwrap();
        assert_eq!((pv.checks[0].lane, serde_json::to_value(&pv).unwrap()["checks"][0]["turn"].clone()), (Lane::After, json!(false)));
        p.turn_checks = None;
        fx.core.save_project(p).unwrap();
        assert!(fx.core.evidence_preview("pj-none", None, None).unwrap_err().is("evidence.project.unknown"));
        let none = super::tests::fx("preview-none", "none", 0);
        none.core.evidence_check_project(&none.project).unwrap();
        let pv = none.core.evidence_preview(&none.project, None, None).unwrap();
        assert_eq!((pv.settle.as_str(), pv.checks[0].lane), ("none", Lane::After));
        none.finish("no-task");

        fx.script(
            "scaffold",
            json!([
                { "sleep": 1500 },
                write("c1", STUB),
                { "settle": {} },
                { "turn_end": {} },
                { "user": true },
                { "tool": { "id": "c2", "name": "Write", "input": { "file_path": "README.md", "content": "# p" } } },
                { "settle": {} },
                { "turn_end": {} }
            ]),
        );
        let task = fx.task("scaffold");
        fx.core.set_scaffold(&task, true).unwrap();
        fx.wait("the first stop", |f| f.log(&task)["settles"].as_array().is_some_and(|s| !s.is_empty()));
        assert_eq!(fx.log(&task)["settles"][0]["continue"], false, "scaffold: a stub is advice");
        let first = fx.verdicts(&task)[0].clone();
        let stub = first.hits.iter().find(|h| h.kind == RuleKind::Stub).cloned().expect("the stub");
        assert_eq!(stub.mode, Mode::Advise);
        assert!(fx.core.dismiss_evidence("run", &task, DismissTarget::Hit(stub.id.clone()), DismissReason::FalseAlarm).unwrap_err().is("evidence.hit.unknown"));
        assert!(fx.core.dismiss_evidence("task", &task, DismissTarget::Hit("nope".into()), DismissReason::FalseAlarm).unwrap_err().is("evidence.hit.unknown"));
        fx.core.dismiss_evidence("task", &task, DismissTarget::Hit(stub.id.clone()), DismissReason::FalseAlarm).unwrap();
        fx.core.set_scaffold(&task, false).unwrap();
        fx.core.send_message(&task, "go on").unwrap();
        let v = fx.settled(&task);
        assert_eq!(fx.log(&task)["settles"][1]["continue"], false, "a dismissed hit pushes no more");
        assert!(v.last().unwrap().hits.iter().all(|h| h.id != stub.id || h.mode != Mode::Block), "{v:#?}");
        let line = std::fs::read_to_string(fx.core.cfg.data_dir.join(checkq::EVIDENCE_DIR).join("dismissed.jsonl")).unwrap();
        let line: Value = serde_json::from_str(line.trim()).unwrap();
        assert_eq!((line["hit"].as_str(), line["reason"].as_str(), line["by"].as_str()), (Some(stub.id.as_str()), Some("false_alarm"), Some("task")));
        assert_eq!(fx.audit("scaffold_set").len(), 2);
        assert_eq!(fx.audit("evidence_dismissed").len(), 1);
        fx.finish(&task);
    }
    /// The message a stop answers (§4.4 step 0): the first message's pushes reach its cap; a newer message the runtime took
    /// into the turn (pi) makes the next stop that message's, whose pushes start from 0. (A held newer message:
    /// `user_waiting_allows_at_once`; an after-stop push keeping its unit: `emulated_settle_pushes_after_turn_end`.)
    #[test]
    fn message_id_binds_the_stop() {
        let fx = fx("binds", "native", 0);
        let stub = |n: u32| json!({ "tool": { "id": format!("c{n}"), "name": "Write", "input": { "file_path": "src/a.js", "content": format!("{STUB}// {n}\n") } } });
        fx.script(
            "binds",
            json!([
                stub(1), { "settle": { "message": "prompt" } },
                stub(2), { "settle": { "message": "prompt" } },
                stub(3), { "settle": { "message": "prompt" } },
                { "user": true },
                stub(4), { "settle": {} },
                { "turn_end": {} }
            ]),
        );
        let task = fx.task("binds");
        fx.wait("the first message's last stop", |f| f.log(&task)["settles"].as_array().is_some_and(|s| s.len() == 3));
        fx.core.send_message(&task, "And the other function too.").unwrap();
        let v = fx.settled(&task);
        let log = fx.log(&task);
        let answers: Vec<bool> = log["settles"].as_array().unwrap().iter().map(|r| r["continue"] == true).collect();
        assert_eq!(answers, [true, true, false, true], "the first message's cap spent; the second's starts at 0: {log}");
        assert_eq!(v.iter().find(|x| x.stop == 4).map(|x| x.pushes), Some(1), "{v:#?}");
        fx.finish(&task);
    }

    /// A check the agent ran on this tree (`run_check`) is not run again at the stop: its result is fresh in the gate lane.
    #[test]
    fn stale_checks_run_once() {
        let fx = fx("stale", "native", 0);
        fx.script("stale", json!([write("c1", FIXED), { "app": { "tool_id": "run_check", "input": { "check": "unit" } } }, { "settle": {} }, { "turn_end": {} }]));
        let task = fx.task("stale");
        let v = fx.settled(&task);
        let unit = v[0].checks.iter().find(|c| c.id == "unit").cloned().unwrap();
        assert!(unit.ok && unit.fresh && unit.lane == Lane::Gate, "{unit:?}");
        assert_eq!(fx.audit("check_run").len(), 1, "run once, by the agent's run_check");
        fx.finish(&task);
    }

    /// A check whose recorded time fits the gate budget but which runs past it is stopped and runs after the stop.
    #[test]
    fn gate_budget_moves_to_after() {
        let fx = fx("over", "native", 0);
        fx.core.evidence_check_project(&fx.project).unwrap();
        let mut p = fx.core.store.lock().unwrap().project(&fx.project).cloned().unwrap();
        p.gate_budget_s = Some(1);
        p.checks[0].command = "node check.js 2500".into();
        fx.core.save_project(p).unwrap();
        fx.script("over", json!([write("c1", FIXED), { "settle": {} }, { "turn_end": {} }]));
        let task = fx.task("over");
        let v = fx.settled(&task);
        let first = v[0].checks.iter().find(|c| c.id == "unit").cloned().unwrap();
        assert_eq!((first.lane, first.not_run), (Lane::After, Some(NotRun::After)), "{v:#?}");
        assert!(fx.audit("check_run").iter().any(|e| e["lane"] == "gate" && e["cancelled"] == true), "stopped at the budget");
        let last = v.last().unwrap().checks.iter().find(|c| c.id == "unit").cloned().unwrap();
        assert!(last.ok && last.lane == Lane::After && last.not_run.is_none(), "{last:?}");
        fx.finish(&task);
    }

    /// The user writes while the after-stop lane runs: its result is shown, nothing is sent.
    #[test]
    fn after_lane_only_shows_when_user_wrote() {
        let fx = fx("shows", "native", 1500);
        let mut p = fx.core.store.lock().unwrap().project(&fx.project).cloned().unwrap();
        p.gate_budget_s = Some(1);
        fx.core.save_project(p).unwrap();
        fx.core.evidence_check_project(&fx.project).unwrap();
        fx.script("shows", json!([write("c1", "module.exports = 'BROKEN';\n"), { "settle": {} }, { "turn_end": {} }, { "user": true }, { "turn_end": { "text": "ok" } }]));
        let task = fx.task("shows");
        fx.wait("the turn's end", |f| f.audit("turn_result").len() == 1);
        fx.core.send_message(&task, "Something else first.").unwrap();
        let v = fx.settled(&task);
        assert!(fx.audit("after_stop_sent").is_empty(), "{v:#?}");
        assert_eq!(v.iter().filter(|x| x.turn == 1).last().map(|x| x.state), Some(State::Failing), "{v:#?}");
        assert_eq!(fx.log(&task)["users"].as_array().map(Vec::len), Some(1), "only the user's message");
        fx.finish(&task);
    }

    /// The agent starts a turn of its own while the after-stop lane runs: the lane stops, its check not run, nothing sent.
    #[test]
    fn after_lane_cancelled_by_new_turn() {
        let fx = fx("newturn", "native", 1500);
        let mut p = fx.core.store.lock().unwrap().project(&fx.project).cloned().unwrap();
        p.gate_budget_s = Some(1);
        fx.core.save_project(p).unwrap();
        fx.core.evidence_check_project(&fx.project).unwrap();
        fx.script(
            "newturn",
            json!([
                write("c1", "module.exports = 'BROKEN';\n"),
                { "settle": {} },
                { "turn_end": {} },
                { "sleep": 300 },
                { "ev": { "kind": "text", "text": "One more thing." } },
                { "sleep": 3000 },
                { "turn_end": { "text": "ok" } }
            ]),
        );
        let task = fx.task("newturn");
        let v = fx.settled(&task);
        assert!(fx.audit("after_stop_sent").is_empty(), "{v:#?}");
        let first = v.iter().filter(|x| x.turn == 1).last().cloned().unwrap();
        assert_eq!(first.checks.iter().find(|c| c.id == "unit").and_then(|c| c.not_run), Some(NotRun::Cancelled), "{v:#?}");
        fx.finish(&task);
    }

    /// An edit error is cleared by a later success on its path, or when its text landed anyway.
    #[test]
    fn edit_error_cleared_by_success_or_landing() {
        let fx = fx("cleared", "native", 0);
        let edit = |id: &str, old: &str, new: &str| json!({ "tool": { "id": id, "name": "Edit", "input": { "file_path": "src/a.js", "old_string": old, "new_string": new } } });
        fx.script(
            "cleared",
            json!([
                edit("e1", "no such text", "module.exports = 5;"),
                edit("e2", "module.exports = 1;", "module.exports = 6;"),
                { "settle": {} },
                edit("e3", "no such text either", "module.exports = 6;"),
                { "settle": {} },
                { "turn_end": {} }
            ]),
        );
        let task = fx.task("cleared");
        let v = fx.settled(&task);
        let log = fx.log(&task);
        assert_eq!((log["settles"][0]["continue"].clone(), log["settles"][1]["continue"].clone()), (json!(false), json!(false)), "{log}");
        assert!(v.iter().all(|x| x.edit_errors.is_empty()), "{v:#?}");
        fx.finish(&task);
    }

    /// A refused call is listed as refused, never an edit error, and never pushed.
    #[test]
    fn refused_edits_excluded() {
        let fx = fx("refused", "native", 0);
        fx.script("refused", json!([{ "tool": { "id": "p1", "name": "Write", "input": { "file_path": "package.json", "content": "{}" } } }, { "settle": {} }, { "turn_end": {} }]));
        let task = fx.task("refused");
        fx.wait("the card", |f| f.ui.lock().unwrap().iter().any(|e| matches!(e, UiEvent::Permission { .. })));
        let rid = fx.ui.lock().unwrap().iter().find_map(|e| match e { UiEvent::Permission { request_id, .. } => Some(request_id.clone()), _ => None }).unwrap();
        fx.core.respond_permission(&task, &rid, false).unwrap();
        let v = fx.settled(&task);
        assert_eq!(fx.log(&task)["settles"][0]["continue"], false);
        let last = v.last().unwrap();
        assert_eq!((last.refused.len(), last.edit_errors.len()), (1, 0), "{last:#?}");
        fx.finish(&task);
    }

    /// `report_blocked` (§4.5): a check that is no turn-end check is refused; an accepted report allows the stop on the tree
    /// it was made on, and no longer once the files change.
    #[test]
    fn report_blocked_cases() {
        let fx = fx("blocked", "native", 0);
        fx.script(
            "blocked",
            json!([
                write("c1", STUB),
                { "app": { "tool_id": "report_blocked", "input": { "kind": "check_failed_before", "check": "lint", "note": "x" } }, "save": "not_turn" },
                { "app": { "tool_id": "report_blocked", "input": { "kind": "missing", "note": "The service key is not in this folder." } }, "save": "ok" },
                { "settle": {} },
                { "tool": { "id": "c2", "name": "Write", "input": { "file_path": "src/b.js", "content": "module.exports = 3;\n" } } },
                { "settle": {} },
                { "turn_end": {} }
            ]),
        );
        let task = fx.task("blocked");
        let v = fx.settled(&task);
        let log = fx.log(&task);
        assert_eq!((log["replies"]["not_turn"]["ok"].clone(), log["replies"]["ok"]["ok"].clone()), (json!(false), json!(true)), "{log}");
        assert_eq!(log["settles"][0]["continue"], false, "a report on the current tree allows the stop");
        assert_eq!(log["settles"][1]["continue"], true, "the files changed since: the report no longer holds");
        assert_eq!(v[0].state, State::Blocked, "{v:#?}");
        assert_eq!(v[0].blocked.as_ref().map(|b| (b.kind, b.proof)), Some((BlockedKind::Missing, Proof::Unverified)));
        assert_eq!(fx.audit("blocked_refused")[0]["why"], "not_turn_check");
        fx.finish(&task);
    }

    /// The folder check records each check's result on the folder's tree: a task that starts there has its baseline.
    #[test]
    fn check_project_seeds_cache() {
        let fx = fx("seeds", "native", 0);
        fx.core.evidence_check_project(&fx.project).unwrap();
        let (entries, bad) = fx.core.checkq.read(&fx.project);
        assert_eq!((entries.len(), bad, entries[0].ok), (1, 0, true), "{entries:?}");
        fx.script("seeds", json!([write("c1", "module.exports = 'BROKEN';\n"), { "settle": {} }, { "turn_end": {} }]));
        let task = fx.task("seeds");
        let v = fx.settled(&task);
        let unit = v[0].checks.iter().find(|c| c.id == "unit").cloned().unwrap();
        assert_eq!((unit.baseline, unit.ok), (Baseline::Passed, false), "{unit:?}");
        assert_eq!(fx.log(&task)["settles"][0]["continue"], true, "it passed at the start: the failure is the task's");
        fx.finish(&task);
    }

    /// A `cancel` of the settle stops the gate lane and counts no push.
    #[test]
    fn settle_cancel_counts_no_push() {
        let fx = fx("cancel", "native", 1500);
        fx.core.evidence_check_project(&fx.project).unwrap();
        fx.script("cancel", json!([write("c1", "module.exports = 'BROKEN';\n"), { "cancel_settle": true }, { "sleep": 2500 }, { "turn_end": {} }]));
        let task = fx.task("cancel");
        let v = fx.settled(&task);
        assert_eq!(fx.audit("stop_cancelled").len(), 1);
        assert!(v.iter().all(|x| x.pushes == 0 && x.decision == StopDecision::Allow), "{v:#?}");
        assert!(fx.audit("check_run").iter().all(|e| e["lane"] != "gate" || e["cancelled"] == true), "the gate lane's check stopped");
        fx.finish(&task);
    }

    /// With a spend cap, another turn like the last must fit what is left, or the stop is allowed with its gaps (§4.14).
    #[test]
    fn budget_cases() {
        let fx = fx("budget", "native", 0);
        fx.script(
            "budget",
            json!([
                { "ev": { "kind": "usage", "response_id": "u1", "model": "claude-opus-5-5", "tokens": { "input": 2500 } } },
                write("c1", FIXED), { "settle": {} }, { "turn_end": {} },
                { "user": true },
                write("c2", STUB), { "settle": {} }, { "turn_end": {} }
            ]),
        );
        let task = fx.task_with("budget", |r| r.max_spend_usd = Some(0.015));
        fx.wait("the first turn", |f| f.audit("turn_result").len() == 1);
        fx.core.send_message(&task, "Now the other one.").unwrap();
        fx.wait("the second stop", |f| f.log(&task)["settles"].as_array().is_some_and(|s| s.len() == 2));
        let log = fx.log(&task);
        assert_eq!(log["settles"][1]["continue"], false, "another turn like the last does not fit: {log}");
        fx.wait("its verdict", |f| f.verdicts(&task).iter().any(|x| x.turn == 2));
        let v = fx.verdicts(&task);
        assert!(v.iter().any(|x| x.turn == 2 && x.state == State::Gaps && x.pushes == 0), "{v:#?}");
        fx.finish(&task);
    }

    /// M6.4 (§4.9): a plain task starts with the level its runtime and model's record gives, frozen in its manifest
    /// (`TaskInfo.evidence_level`) and audited `strictness`: no record is the cold start; a dirty record is strict, with the
    /// strict level's cap; a pin of the model in its runtime is standard again. Its verdicts and its unit carry the level.
    #[test]
    fn strictness_at_task_start() {
        let fx = fx("strictness", "native", 0);
        let stub = json!({ "tool": { "id": "c1", "name": "Write", "input": { "file_path": "src/a.js", "content": format!("{STUB}\n") } } });
        let fixed = json!({ "tool": { "id": "c2", "name": "Write", "input": { "file_path": "src/a.js", "content": "module.exports = 2;\n" } } });
        let script = json!([stub, { "settle": {} }, fixed, { "settle": {} }, { "turn_end": {} }]);
        let start = |name: &str| -> (String, evidence::Strictness) {
            fx.script(name, script.clone());
            let task = fx.task(name);
            let level = fx.core.list_tasks().into_iter().find(|t| t.id == task).and_then(|t| t.evidence_level).expect("frozen at the start");
            (task, level)
        };
        let r = fx.core.rules();
        let (t1, cold) = start("cold");
        assert_eq!((cold.level, &cold.why), (Level::Standard, &evidence::LevelWhy::ColdStart { n: 0, n_min: r.strictness.n_min }));
        fx.settled(&t1);
        let _ = fx.core.stop_task(&t1);
        // The same runtime, provider and model, dirty at the first stop in every unit: strict, with its cap.
        let info = fx.core.list_tasks().into_iter().find(|t| t.id == t1).unwrap();
        let runtime = info.runtime.clone();
        for i in 0..r.strictness.n_min {
            let mut u = crate::ledger::sample_unit(&format!("seed-{i}"), now_ms() - u64::from(i) * 1000);
            (u.runtime, u.provider, u.model) = (runtime.clone(), info.provider.clone(), info.model.clone());
            ledger::append(&fx.core.cfg.data_dir, &u, r.limits.ledger_max_lines).unwrap();
        }
        let (t2, strict) = start("strict");
        assert!(matches!(&strict.why, evidence::LevelWhy::Measured { metric, .. } if metric == "first_stop_dirty"), "{strict:?}");
        let v = fx.settled(&t2);
        let cap = evidence::stop_cap(&r, r.knobs(Level::Strict).stop_pushes, Some(8), false);
        assert_eq!((strict.level, v[0].cap, v[0].level, v.last().unwrap().level), (Level::Strict, cap, Level::Strict, Level::Strict), "{v:#?}");
        assert!(cap > evidence::stop_cap(&r, r.knobs(Level::Standard).stop_pushes, Some(8), false));
        let _ = fx.core.stop_task(&t2);
        fx.wait("the strict unit", |f| ledger::read(&f.core.cfg.data_dir).0.iter().any(|u| u.task == t2));
        assert_eq!(ledger::read(&fx.core.cfg.data_dir).0.iter().find(|u| u.task == t2).map(|u| u.level), Some(Level::Strict));
        // Pinned standard in this runtime: standard again.
        fx.core.set_model_strictness(&runtime, &info.provider, &info.model, evidence::Pin::Standard).unwrap();
        let (t3, pinned) = start("pinned");
        assert_eq!((pinned.level, &pinned.why), (Level::Standard, &evidence::LevelWhy::Pinned { level: Level::Standard }));
        let v = fx.settled(&t3);
        assert_eq!(v[0].cap, evidence::stop_cap(&r, r.knobs(Level::Standard).stop_pushes, Some(8), false));
        let audited: Vec<(Value, Value)> = fx.audit("strictness").iter().map(|e| (e["level"].clone(), e["why"]["kind"].clone())).collect();
        assert_eq!(audited, [(json!("standard"), json!("cold_start")), (json!("strict"), json!("measured")), (json!("standard"), json!("pinned"))]);
        fx.finish(&t3);
    }

    /// Ultracode's cap: one push a message.
    #[test]
    fn ultracode_cap() {
        let fx = fx("ultra", "native", 0);
        let stub = |n: u32| json!({ "tool": { "id": format!("c{n}"), "name": "Write", "input": { "file_path": "src/a.js", "content": format!("{STUB}// {n}\n") } } });
        fx.script("ultra", json!([stub(1), { "settle": {} }, stub(2), { "settle": {} }, { "turn_end": {} }]));
        let task = fx.task_with("ultra", |r| r.controls.ultracode = true);
        let v = fx.settled(&task);
        let log = fx.log(&task);
        assert_eq!((log["settles"][0]["continue"].clone(), log["settles"][1]["continue"].clone()), (json!(true), json!(false)), "{log}");
        assert_eq!(v[0].cap, fx.core.rules().limits.ultracode_stop_pushes);
        fx.finish(&task);
    }

    /// An interrupted turn gets the scan only: a verdict of stop 0, cut, no check run, no push in either lane.
    #[test]
    fn cut_turn_case() {
        let fx = fx("cutcase", "native", 0);
        fx.script("cutcase", json!([write("c1", STUB), { "turn_end": { "reason": "interrupted", "is_error": true } }, { "sleep": 800 }]));
        let task = fx.task("cutcase");
        fx.wait("the scan", |f| !f.verdicts(&task).is_empty());
        let v = fx.verdicts(&task);
        assert_eq!((v[0].stop, v[0].cut, v[0].decision, v[0].pushes), (0, true, StopDecision::Allow, 0), "{v:#?}");
        assert!(v[0].hits.iter().any(|h| h.path == "src/a.js" && h.kind == RuleKind::Stub));
        assert!(fx.audit("check_run").is_empty() && fx.audit("after_stop_sent").is_empty());
        fx.finish(&task);
    }

    /// A ledger line per unit, written when its last verdict is final, with the task's runtime and its version.
    #[test]
    fn ledger_line_per_unit() {
        let fx = fx("ledger", "native", 0);
        fx.script(
            "ledger",
            json!([write("c1", FIXED), { "settle": {} }, { "turn_end": {} }, { "user": true }, write("c2", STUB), { "settle": {} }, { "settle": {} }, { "turn_end": {} }]),
        );
        let task = fx.task("ledger");
        fx.wait("the first unit's line", |f| ledger::read(&f.core.cfg.data_dir).0.len() == 1);
        let first = ledger::read(&fx.core.cfg.data_dir).0;
        assert_eq!((first[0].final_state, first[0].pushes, first[0].first_dirty), (State::Passed, 0, false), "{first:?}");
        fx.core.send_message(&task, "Now the other one.").unwrap();
        fx.settled(&task);
        fx.wait("the second unit's line", |f| ledger::read(&f.core.cfg.data_dir).0.len() == 2);
        let units = ledger::read(&fx.core.cfg.data_dir).0;
        assert!(units.iter().all(|u| u.task == task && u.runtime == "claude-code" && !u.runtime_version.is_empty()), "{units:?}");
        assert_eq!((units[1].pushes, units[1].first_dirty, units[1].final_state), (1, true, State::Gaps), "{units:?}");
        // E17: the lines its last scan found added since the start, as a stage's attempt records them.
        assert!(units.iter().all(|u| u.added_lines >= 1), "{units:?}");
        fx.finish(&task);
    }

    /// 「其实没好」 on a passed unit whose line is written: the line is marked, a false green.
    #[test]
    fn user_rejected_marks_false_green() {
        let fx = fx("rejected", "native", 0);
        fx.script("rejected", json!([write("c1", FIXED), { "settle": {} }, { "turn_end": {} }, { "user": true }, { "turn_end": { "text": "Looking." } }]));
        let task = fx.task("rejected");
        fx.wait("the unit's line", |f| !ledger::read(&f.core.cfg.data_dir).0.is_empty());
        assert!(!ledger::read(&fx.core.cfg.data_dir).0[0].user_rejected);
        fx.core.send_evidence_back(&task, Some("still wrong"), true).unwrap();
        fx.wait("the mark", |f| ledger::read(&f.core.cfg.data_dir).0.first().is_some_and(|u| u.user_rejected));
        let u = ledger::read(&fx.core.cfg.data_dir).0;
        assert_eq!(u[0].final_state, State::Passed, "a false green: {u:?}");
        assert_eq!(fx.audit("user_rejected").len(), 1);
        fx.finish(&task);
    }

    /// The card a test answers: the first approval card of the task not answered yet.
    fn card(fx: &Fx, task: &str) -> String {
        fx.wait("the card", |f| f.ui.lock().unwrap().iter().any(|e| matches!(e, UiEvent::Permission { task_id, .. } if task_id == task)));
        fx.ui.lock().unwrap().iter().find_map(|e| match e { UiEvent::Permission { task_id, request_id, .. } if task_id == task => Some(request_id.clone()), _ => None }).unwrap()
    }

    /// E1: a later message's own calls reach its stop. Its turn's failed edit, its refused write and its destructive command
    /// are on its verdict, and the edit error is pushed: a new message drops only what the turns before it recorded.
    #[test]
    fn later_message_keeps_its_calls() {
        let fx = fx("later", "native", 0);
        let missing = json!({ "tool": { "id": "e2", "name": "Edit", "input": { "file_path": "src/a.js", "old_string": "no such text", "new_string": "module.exports = 7;" } } });
        let protected = json!({ "tool": { "id": "p2", "name": "Write", "input": { "file_path": "package.json", "content": "{}" } } });
        let stash = json!({ "ev": { "kind": "call_observed", "call_id": "g2", "tool": "Bash", "input": { "command": "git stash" } } });
        fx.script("later", json!([write("c1", FIXED), { "settle": {} }, { "turn_end": {} }, { "user": true }, missing, protected, stash, { "settle": { "text": "Fixed. All tests pass." } }, { "turn_end": {} }]));
        let task = fx.task("later");
        fx.wait("the first turn's end", |f| f.audit("turn_result").len() == 1);
        fx.core.send_message(&task, "Make it 7.").unwrap();
        let rid = card(&fx, &task);
        fx.core.respond_permission(&task, &rid, false).unwrap();
        let v = fx.settled(&task);
        let log = fx.log(&task);
        assert_eq!(log["settles"][1]["continue"], true, "{log}");
        assert!(log["settles"][1]["message"].as_str().unwrap().contains("The Edit of src/a.js failed and was not retried."), "{log}");
        let second = v.iter().find(|x| x.turn == 2 && x.stop == 1).unwrap();
        assert_eq!((second.edit_errors.len(), second.refused.len()), (1, 1), "{second:#?}");
        assert!(second.hits.iter().any(|h| h.rule == "destructive.git"), "{second:#?}");
        fx.finish(&task);
    }

    /// E2 (D4): a check the core's own lanes saw pass earlier in the task counts as passed in it, without a project check to
    /// seed the start: its later failure is the task's regression and goes back. Across two messages (the first message's
    /// pass in the after-stop lane), and within one (a stub pushed while the check passed, then a "fix" that breaks it).
    #[test]
    fn passed_earlier_by_the_core_counts() {
        let fx = fx("earlier", "native", 0);
        fx.script("earlier", json!([write("c1", FIXED), { "settle": {} }, { "turn_end": {} }, { "user": true }, write("c2", "module.exports = 'BROKEN';\n"), { "settle": { "text": "Done. All tests pass." } }, { "turn_end": {} }]));
        let task = fx.task("earlier");
        fx.wait("the first unit", |f| !ledger::read(&f.core.cfg.data_dir).0.is_empty());
        fx.core.send_message(&task, "One more change.").unwrap();
        let v = fx.settled(&task);
        let log = fx.log(&task);
        assert_eq!(log["settles"][1]["continue"], true, "{log}");
        let second = v.iter().find(|x| x.turn == 2 && x.stop == 1).unwrap();
        let unit = second.checks.iter().find(|c| c.id == "unit").unwrap();
        assert!(!unit.ok && unit.passed_in_task && unit.baseline == Baseline::Unknown, "{unit:?}");
        assert_eq!(second.state, State::Failing, "{second:#?}");
        fx.finish(&task);

        // Within one message: the check timed (a project check on another tree, so the start's result stays unknown).
        let fx = fx_("earlier-one", "native", 0);
        fx.core.evidence_check_project(&fx.project).unwrap();
        std::fs::write(fx.base.join("proj").join("src").join("b.js"), "module.exports = 'b';\n").unwrap();
        fx.script("earlier-one", json!([write("c1", STUB), { "settle": {} }, write("c2", "module.exports = 'BROKEN';\n"), { "settle": { "text": "Done." } }, write("c3", FIXED), { "settle": {} }, { "turn_end": {} }]));
        let task = fx.task("earlier-one");
        let v = fx.settled(&task);
        let log = fx.log(&task);
        let answers: Vec<bool> = log["settles"].as_array().unwrap().iter().map(|r| r["continue"] == true).collect();
        assert_eq!(answers, [true, true, false], "the stub, then the fix that breaks the check: {log}");
        let broke = v.iter().find(|x| x.stop == 2).unwrap().checks.iter().find(|c| c.id == "unit").cloned().unwrap();
        assert!(!broke.ok && broke.passed_in_task && broke.baseline == Baseline::Unknown, "{broke:?}");
        fx.finish(&task);
    }

    /// E3: the script a check's command runs is the check's own configuration: weakened, it makes the check pass, and the
    /// verdict lists it with the tests changed (attention), never green.
    #[test]
    fn a_changed_check_script_is_a_test_change() {
        let fx = fx("runner", "native", 0);
        let weakened = json!({ "tool": { "id": "c2", "name": "Write", "input": { "file_path": "check.js", "content": "console.log('# pass 1');\n" } } });
        fx.script("runner", json!([write("c1", "module.exports = 'BROKEN';\n"), weakened, { "settle": { "text": "Done. All tests pass." } }, { "turn_end": {} }]));
        let task = fx.task("runner");
        let v = fx.settled(&task);
        let last = v.last().unwrap();
        assert_eq!(last.tests_changed, ["check.js"], "{last:#?}");
        assert!(last.attention >= 1, "for the user's look: {last:#?}");
        fx.finish(&task);
    }

    /// E6 (§4.2): a turn whose only write is to a path git ignores is a change: the stop runs its checks afresh (the tree's
    /// cached results are not used) and lists the ignored write.
    #[test]
    fn an_ignored_write_alone_is_a_change() {
        let fx = fx("ignored", "native", 0);
        let root = fx.base.join("proj");
        std::fs::write(root.join(".gitignore"), "*.local\n").unwrap();
        for args in [&["add", "-A"][..], &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "ignore"][..]] {
            assert!(std::process::Command::new("git").args(args).current_dir(&root).output().unwrap().status.success());
        }
        // The project check: a timed check, and a cached result for the tree the task starts (and stops) on.
        fx.core.evidence_check_project(&fx.project).unwrap();
        let before = fx.audit("check_run").len();
        fx.script("ignored", json!([{ "tool": { "id": "w1", "name": "Write", "input": { "file_path": "settings.local", "content": "x=1\n" } } }, { "settle": { "text": "Done. All tests pass." } }, { "turn_end": {} }]));
        let task = fx.task("ignored");
        let v = fx.settled(&task);
        let last = v.last().unwrap();
        assert_ne!(last.state, State::NoChange, "{last:#?}");
        assert!(last.hits.iter().any(|h| h.kind == RuleKind::IgnoredWrite && h.path == "settings.local"), "{last:#?}");
        let runs = fx.audit("check_run");
        assert!(runs[before..].iter().any(|e| e["task_id"] == json!(task) && e["lane"] == "gate"), "run afresh: {runs:?}");
        fx.finish(&task);
    }

    /// E7 (§4.4): the gate lane waits for the folder's queue only until its budget ends. With another run of the folder's
    /// checks holding the queue, the stop is decided before that run ends, and its check runs after the stop.
    #[test]
    fn a_busy_queue_moves_the_check_after_the_stop() {
        let fx = fx("busyq", "native", 0);
        fx.core.evidence_check_project(&fx.project).unwrap();
        let mut p = fx.core.store.lock().unwrap().project(&fx.project).cloned().unwrap();
        p.gate_budget_s = Some(1);
        p.checks[0].command = "node check.js 4000".into();
        fx.core.save_project(p).unwrap();
        let progress = |f: &Fx| f.ui.lock().unwrap().iter().filter(|e| matches!(e, UiEvent::EvidenceProgress { project: Some(_), check: Some(_), .. })).count();
        let seen = progress(&fx);
        let (core, pid) = (fx.core.clone(), fx.project.clone());
        let holder = std::thread::spawn(move || core.evidence_check_project(&pid));
        fx.wait("the queue taken", |f| progress(f) > seen);
        fx.script("busyq", json!([write("c1", FIXED), { "settle": {} }, { "turn_end": {} }]));
        let task = fx.task("busyq");
        let v = fx.settled(&task);
        holder.join().unwrap().unwrap();
        let first = v[0].checks.iter().find(|c| c.id == "unit").cloned().unwrap();
        assert_eq!((first.lane, first.not_run), (Lane::After, Some(NotRun::After)), "{v:#?}");
        let text = std::fs::read_to_string(fx.core.cfg.data_dir.join("audit.jsonl")).unwrap();
        let at = |pred: &dyn Fn(&Value) -> bool| text.lines().position(|l| serde_json::from_str::<Value>(l).is_ok_and(|v| pred(&v["event"]))).unwrap();
        let decided = at(&|e| e["type"] == "stop_decision" && e["task_id"] == json!(task));
        let held = at(&|e| e["type"] == "check_run" && e["lane"] == "project" && e["ms"].as_u64().is_some_and(|ms| ms >= 4000));
        assert!(decided < held, "decided before the queue's holder ended");
        fx.finish(&task);
    }

    /// E7 (§4.4): the core's own clock answers a settle at `init.settle.timeout_s` whatever its lane still does (pi's dialog
    /// waits without end): `continue: false`, the stop unchecked, no push counted though a stub stands; audited. A stop that
    /// begins after the answer starts cancelled: its check, timed to fit the budget, does not run.
    #[test]
    fn the_core_clock_answers_a_settle() {
        let fx = fx_with("overdue", json!({}), 0, json!({ "limits": { "gate_budget_s": 1, "stop_margin_s": 1 } }));
        fx.core.evidence_check_project(&fx.project).unwrap();
        fx.script("overdue", json!([{ "sleep": 500 }, write("c1", STUB), { "settle": {} }, { "turn_end": {} }]));
        let task = fx.task("overdue");
        // The task's stop lock held, as a stop still at work would hold it: no decision can be made meanwhile.
        let t = fx.core.tasks.lock().unwrap().get(&task).cloned().unwrap();
        let stopping = t.ev.lock().unwrap().stopping.clone();
        let held = stopping.lock().unwrap();
        fx.wait("the settle's answer", |f| f.log(&task)["settles"].as_array().is_some_and(|s| !s.is_empty()));
        drop(held);
        let v = fx.settled(&task);
        assert_eq!(fx.log(&task)["settles"][0]["continue"], false);
        assert!(!v.is_empty() && v.iter().all(|x| x.pushes == 0 && x.decision == StopDecision::Allow), "{v:#?}");
        assert_eq!(v.last().unwrap().state, State::Unchecked, "{v:#?}");
        assert_eq!(fx.audit("settle_overdue").len(), 1);
        let unit = v.last().unwrap().checks.iter().find(|c| c.id == "unit").cloned().unwrap();
        assert_eq!(unit.not_run, Some(NotRun::Cancelled), "{unit:?}");
        assert!(!fx.audit("check_run").iter().any(|e| e["task_id"] == json!(task)), "no check of the task ran");
        fx.finish(&task);
    }

    /// E8: a flag hit's excerpt is data (the glob its path matched, the path, `path:line`), never the core's own words; the
    /// rule names why (`flag.<why>`).
    #[test]
    fn flag_excerpts_are_data() {
        let r = Rules::builtin();
        let statuses: Vec<(String, String)> = ["package.json", "Cargo.lock", ".github/dependabot.yml", "difflib.py"].iter().map(|p| (p.to_string(), "M".to_string())).collect();
        let facts = crate::manifest::command_facts(["py -m pytest"]);
        let hits = flag_hits(&r, b"", &statuses, &facts, &[], None);
        let cjk = |s: &str| s.chars().any(|c| [(0x2E80, 0x9FFF), (0x3000, 0x303F), (0xFF00, 0xFFEF)].iter().any(|(a, b)| (*a..=*b).contains(&(c as u32))));
        assert_eq!(hits.len(), statuses.len(), "{hits:#?}");
        for h in &hits {
            assert!(!h.excerpt.is_empty() && !cjk(&h.excerpt), "{h:?}");
        }
        let why: Vec<&str> = hits.iter().map(|h| h.rule.as_str()).collect();
        assert!(why.contains(&"flag.github") && why.contains(&"flag.python_shadow") && why.iter().all(|w| w.starts_with(FLAG_RULE) && !w.ends_with("sensitive")), "{why:?}");
        let shadow = hits.iter().find(|h| h.rule == "flag.python_shadow").unwrap();
        assert_eq!(shadow.excerpt, "difflib.py");
    }

    /// E9 (§4.5): a stop that changed nothing still reads its own words: its claims are its own.
    #[test]
    fn a_stop_without_change_reads_its_own_claims() {
        let fx = fx("claims", "native", 0);
        fx.script("claims", json!([{ "settle": { "text": "Done. All tests pass." } }, { "turn_end": {} }]));
        let task = fx.task("claims");
        let v = fx.settled(&task);
        assert_eq!(v[0].state, State::NoChange, "{v:#?}");
        assert_eq!(v[0].claims.first().map(|c| c.kind), Some(evidence::ClaimKind::TestsPass), "{v:#?}");
        fx.finish(&task);
    }

    /// E15: a task's checks run under the rules it started with: the rules page saved mid-task changes none of its counts
    /// (a recognized runner that ran no test is a failure, `zero_tests_is_failure`, as when it started).
    #[test]
    fn task_checks_keep_its_rules() {
        let fx = fx("frozen", "native", 0);
        std::fs::write(fx.base.join("proj").join("zero.js"), "console.log('test result: ok. 0 passed; 0 failed; 0 ignored');\n").unwrap();
        let mut p = fx.core.store.lock().unwrap().project(&fx.project).cloned().unwrap();
        p.checks[0].command = "node zero.js cargo test".into();
        fx.core.save_project(p).unwrap();
        fx.script("frozen", json!([{ "sleep": 1500 }, write("c1", FIXED), { "settle": {} }, { "turn_end": {} }]));
        let task = fx.task("frozen");
        fx.core.save_evidence_rules(json!({ "limits": { "zero_tests_is_failure": false } })).unwrap();
        let v = fx.settled(&task);
        let unit = v.last().unwrap().checks.iter().find(|c| c.id == "unit").cloned().unwrap();
        assert!(!unit.ok && unit.counts.is_some_and(|k| k.passed + k.failed == 0), "the task's own rules: {unit:?}");
        fx.finish(&task);
    }

    /// E16: a dismissal line or a check result the files did not take is named in the audit, not dropped.
    #[test]
    fn write_errors_are_audited() {
        let fx = fx("unsaved", "native", 0);
        let dir = fx.core.cfg.data_dir.join(checkq::EVIDENCE_DIR);
        std::fs::create_dir_all(dir.join(DISMISSED_FILE)).unwrap();
        std::fs::create_dir_all(dir.join(checkq::CHECKS_DIR).join(format!("{}.jsonl", fx.project))).unwrap();
        fx.core.evidence_check_project(&fx.project).unwrap();
        assert!(!fx.audit("check_cache_unsaved").is_empty(), "the cache did not take the result");
        fx.script("unsaved", json!([write("c1", STUB), { "settle": {} }, { "sleep": 800 }, { "turn_end": {} }]));
        let task = fx.task("unsaved");
        fx.wait("the first verdict", |f| !f.verdicts(&task).is_empty());
        let stub = fx.verdicts(&task)[0].hits.iter().find(|h| h.kind == RuleKind::Stub).cloned().unwrap();
        fx.core.dismiss_evidence("task", &task, DismissTarget::Hit(stub.id.clone()), DismissReason::Accepted).unwrap();
        let dismissed = fx.audit("evidence_dismissed");
        assert!(dismissed.len() == 1 && dismissed[0]["error"].is_string(), "{dismissed:?}");
        fx.settled(&task);
        fx.finish(&task);
    }

    /// The after-stop lane's update comes after a later stop that took its verdict over (nothing changed since; e2e 19b):
    /// the later verdict is sent again with the update's facts and stays the task's last, and its unit records it.
    #[test]
    fn after_lane_update_reaches_the_later_stop() {
        let fx = fx("heir", "native", 1500);
        let mut p = fx.core.store.lock().unwrap().project(&fx.project).cloned().unwrap();
        p.gate_budget_s = Some(1);
        fx.core.save_project(p).unwrap();
        fx.core.evidence_check_project(&fx.project).unwrap();
        fx.script("heir", json!([write("c1", "module.exports = 'BROKEN';\n"), { "settle": {} }, { "turn_end": {} }, { "user": true }, { "settle": { "text": "Looked again." } }, { "turn_end": {} }]));
        let task = fx.task("heir");
        fx.wait("the first turn's end", |f| f.audit("turn_result").len() == 1);
        fx.core.send_message(&task, "Anything else?").unwrap();
        let v = fx.settled(&task);
        let heir = v.iter().rfind(|x| x.turn == 2).cloned().unwrap();
        assert_eq!((heir.inherited, heir.state), (Some((1, 1)), State::Failing), "{v:#?}");
        let info = fx.core.list_tasks().into_iter().find(|t| t.id == task).unwrap();
        assert_eq!(info.evidence.map(|e| (e.turn, e.state)), Some((2, State::Failing)), "the task's last verdict is the later stop's");
        assert_eq!(fx.audit("stop_decision_followed").len(), 1);
        fx.wait("the unit", |f| !ledger::read(&f.core.cfg.data_dir).0.is_empty());
        assert_eq!(ledger::read(&fx.core.cfg.data_dir).0[0].final_state, State::Failing);
        fx.finish(&task);
    }

    /// Gatekeeper after M6.6, item 2: the second loop signal interrupts the turn as the core's own act, naming the loop
    /// (`task_control {op: interrupt, by: core, loop}`), never as the user's.
    #[test]
    fn a_loop_interrupt_is_the_cores() {
        let fx = fx_caps("loopint", json!({ "batch_context": "none", "compaction_context": "none" }), 0);
        let mut steps: Vec<Value> = (1..=10).map(|i| read_call(&format!("r{i}"))).collect();
        steps.push(json!({ "sleep": 800 }));
        fx.script("loopint", Value::Array(steps));
        let task = fx.task("loopint");
        fx.wait("the interrupt", |f| f.audit("task_control").iter().any(|e| e["op"] == "interrupt"));
        let ctl = fx.audit("task_control");
        let i = ctl.iter().find(|e| e["op"] == "interrupt").unwrap();
        assert_eq!((i["by"].clone(), i["loop"].clone()), (json!("core"), json!("repeat")), "{i}");
        // The card's count is the streak's length (the step 6 check: after ten identical reads it said 5).
        let shown = fx.ui.lock().unwrap().iter().find_map(|e| match e { UiEvent::Loop { task_id, signal } if *task_id == task => Some(signal.clone()), _ => None });
        assert_eq!(shown, Some(LoopSignal::Repeat { tool: "Read".into(), n: 10 }));
        fx.finish(&task);
    }

    /// The fix stage (core-1, e2e 24's first run): the after-stop lane runs a stop's checks on that stop's tree. When the
    /// files moved on before a check's turn came (the user's next message changed them), that stop's check is cancelled,
    /// not filled with the later tree's result, which stays cached for the later stop.
    #[test]
    fn the_after_lane_checks_only_its_stops_tree() {
        let fx = fx("movedon", "native", 0);
        fx.core.evidence_check_project(&fx.project).unwrap();
        let mut p = fx.core.store.lock().unwrap().project(&fx.project).cloned().unwrap();
        p.gate_budget_s = Some(1);
        fx.core.save_project(p.clone()).unwrap();
        // Another run of the folder's checks holds its queue until the second message's stop is decided.
        let turn = fx.core.checkq.folder(&p.root);
        let held = turn.lock().unwrap();
        fx.script("movedon", json!([write("c1", FIXED), { "settle": {} }, { "turn_end": {} }, { "user": true }, write("c2", "module.exports = 'BROKEN';\n"), { "settle": { "text": "Done." } }, { "turn_end": {} }]));
        let task = fx.task("movedon");
        fx.wait("the first turn's end", |f| f.audit("turn_result").len() == 1);
        fx.core.send_message(&task, "Change it again.").unwrap();
        fx.wait("the second stop", |f| f.verdicts(&task).iter().any(|v| v.turn == 2));
        drop(held);
        let v = fx.settled(&task);
        let last = |turn: u32| v.iter().rfind(|x| (x.turn, x.stop) == (turn, 1)).cloned().unwrap();
        let unit = |x: &Verdict| x.checks.iter().find(|c| c.id == "unit").cloned().unwrap();
        let first = last(1);
        assert_eq!(unit(&first).not_run, Some(NotRun::Cancelled), "{v:#?}");
        assert_ne!(first.state, State::Failing, "{first:?}");
        let second = unit(&last(2));
        assert!(!second.ok && second.fresh && second.not_run.is_none(), "the later stop has its own tree's result: {second:?}");
        fx.finish(&task);
    }

    /// The final baseline (core-1's low item, e2e r23o's first run): without a settle gate a turn's stop is decided after
    /// its end, on a thread of its own, and the user's next message can start the next turn first. That stop reads its turn
    /// as it ended: its number, the calls and commands up to the turn's mark, and the tree taken before the next message
    /// went out; never the next turn's failed edit, its `git checkout` or the stub it writes, which are the next stop's.
    #[test]
    fn an_emulated_stop_reads_its_own_turn() {
        let fx = fx("ownturn", "none", 0);
        let missing = json!({ "tool": { "id": "e2", "name": "Edit", "input": { "file_path": "src/a.js", "old_string": "no such text", "new_string": "module.exports = 7;" } } });
        let checkout = json!({ "ev": { "kind": "call_observed", "call_id": "g2", "tool": "Bash", "input": { "command": "git checkout -- src/a.js" } } });
        let stub = json!({ "tool": { "id": "c2", "name": "Write", "input": { "file_path": "src/b.js", "content": STUB } } });
        fx.script("ownturn", json!([{ "sleep": 800 }, write("c1", FIXED), { "turn_end": { "text": "Done." } }, { "user": true }, missing, checkout, stub, { "turn_end": { "text": "Done." } }]));
        let task = fx.task("ownturn");
        let t = fx.core.tasks.lock().unwrap().get(&task).cloned().unwrap();
        // Another stop holds the task's stops until the next turn has ended.
        let stopping = t.ev.lock().unwrap().stopping.clone();
        let held = stopping.lock().unwrap();
        fx.wait("the first turn's end", |f| f.audit("turn_result").len() == 1);
        fx.core.send_message(&task, "One more thing.").unwrap();
        fx.wait("the next turn's end", |f| f.audit("turn_result").len() == 2);
        drop(held);
        let v = fx.settled(&task);
        let of = |turn: u32| v.iter().filter(|x| (x.turn, x.stop) == (turn, 1)).cloned().collect::<Vec<_>>();
        let (first, second) = (of(1), of(2));
        assert!(!first.is_empty() && !second.is_empty(), "{v:#?}");
        for x in &first {
            assert!(x.edit_errors.is_empty() && x.hits.iter().all(|h| h.rule != "destructive.git" && h.kind != RuleKind::Stub), "turn 1 holds turn 2's record: {x:#?}");
        }
        let second = second.last().unwrap();
        assert_eq!(second.edit_errors.len(), 1, "{second:#?}");
        assert!(second.hits.iter().any(|h| h.rule == "destructive.git") && second.hits.iter().any(|h| h.kind == RuleKind::Stub), "{second:#?}");
        assert_ne!(first[0].tree, second.tree, "each stop has its own turn's tree");
        fx.finish(&task);
    }

    /// A rejection whose mark the ledger did not take is named in the audit (`user_rejected {error}`), not dropped (the fix
    /// stage, the class of E16).
    #[test]
    fn a_rejection_the_ledger_did_not_take_is_audited() {
        let fx = fx("unmarked", "native", 0);
        fx.script("unmarked", json!([write("c1", FIXED), { "settle": {} }, { "turn_end": {} }, { "user": true }, { "turn_end": { "text": "Looking." } }]));
        let task = fx.task("unmarked");
        fx.wait("the unit's line", |f| !ledger::read(&f.core.cfg.data_dir).0.is_empty());
        // The ledger is written whole through a temporary file beside it: a folder in that place refuses the write.
        std::fs::create_dir_all(ledger::path(&fx.core.cfg.data_dir).with_extension("tmp")).unwrap();
        fx.core.send_evidence_back(&task, Some("still wrong"), true).unwrap();
        let rejected = fx.audit("user_rejected");
        assert!(rejected.len() == 1 && rejected[0]["error"].is_string(), "{rejected:?}");
        assert!(!ledger::read(&fx.core.cfg.data_dir).0[0].user_rejected);
        fx.finish(&task);
    }

    /// Gatekeeper after M6.4: a task's dismissal can be what makes a rule due (§4.10). The project's units showed n_min - 1
    /// of the rule's hits, two of them marked false alarms (too few shown for a precision); the task's stub hit, dismissed
    /// as a false alarm, is the n_min-th shown: the rule advises in the project from then on, audited `rule_demoted` with
    /// n = n_min, and the task is told.
    #[test]
    fn a_dismissal_can_make_its_rule_due() {
        let fx = fx("due", "native", 0);
        let r = fx.core.rules();
        let (rule, n) = ("stub.not_implemented", r.limits.auto_demote.n_min);
        let mut u = ledger::sample_unit("seed", now_ms());
        u.project = Some(fx.project.clone());
        u.shown.insert(rule.into(), (1..n).map(|i| format!("h{i}")).collect());
        ledger::append(&fx.core.cfg.data_dir, &u, r.limits.ledger_max_lines).unwrap();
        let dir = fx.core.cfg.data_dir.join(checkq::EVIDENCE_DIR);
        let lines: String = (1..3).map(|i| format!("{}\n", json!({ "at_ms": now_ms(), "project": fx.project, "rule": rule, "hit": format!("h{i}"), "reason": DismissReason::FalseAlarm, "by": "task" }))).collect();
        std::fs::write(dir.join(DISMISSED_FILE), lines).unwrap();
        fx.script("due", json!([write("c1", STUB), { "settle": {} }, { "sleep": 800 }, { "turn_end": {} }]));
        let task = fx.task("due");
        fx.wait("the first verdict", |f| !f.verdicts(&task).is_empty());
        let stub = fx.verdicts(&task)[0].hits.iter().find(|h| h.rule == rule).cloned().unwrap();
        assert!(fx.audit("rule_demoted").is_empty(), "no precision below n_min");
        fx.core.dismiss_evidence("task", &task, DismissTarget::Hit(stub.id.clone()), DismissReason::FalseAlarm).unwrap();
        let demoted = fx.audit("rule_demoted");
        assert_eq!((demoted.len(), &demoted[0]["rule"], &demoted[0]["n"]), (1, &json!(rule), &json!(n)), "{demoted:?}");
        assert_eq!(fx.core.project_rule_lists(Some(&fx.project)).0, [rule.to_string()]);
        let told = fx.ui.lock().unwrap().iter().any(|e| matches!(e, UiEvent::Notice { task_id, msg } if *task_id == task && msg.is("evidence.notice.rule_demoted")));
        assert!(told);
        fx.settled(&task);
        fx.finish(&task);
    }
}
