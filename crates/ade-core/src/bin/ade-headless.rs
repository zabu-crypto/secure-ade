//! Headless driver for the core, for tests and CI: runs one task or one pipeline run, prints
//! every UI event as a JSON line, answers approval requests automatically (deny by default).
//!
//! ade-headless --worktree DIR --prompt TEXT [--data DIR] [--allow HOST]... [--approve]
//!              [--node PATH] [--adapters DIR] [--upstream URL] [--budget USD]
//!              [--api-key-env VAR]   store the key found in env var VAR (DPAPI) before starting
//!              [--protocol anthropic|openai] [--model ID]
//!              [--role ID] [--check ID=COMMAND]... [--memory TEXT]...
//!              [--accept-plan] [--item TITLE] [--gate] [--pass-gate] [--no-task]
//!
//! Plans: --accept-plan accepts the project's pending plan proposal (as the user would),
//! --item starts the task on the work item with that title, --gate runs the active phase's
//! gate after the task and --pass-gate then tries to pass it. --no-task skips the task.
//!
//! The worktree becomes (or already is) a project; --check adds checks to it and --memory adds
//! notes as if the user wrote them. Run twice on the same --data to see memory carry over.
//!
//! With --protocol openai, --upstream is registered as an OpenAI-compatible model service and
//! the task runs on it (the gateway translates Messages <-> Chat Completions).
//!
//! Pipeline runs (docs/pipeline-spec.md §10) instead of a task; --worktree is the project folder:
//!   --pipeline plan,implement,test,review   stages (the core checks the shape)
//!   --goal TEXT (default --prompt)  --rounds N  --checks a,b (guards)  --must-pass a,b
//!   --setup ID (the project's setup check)  --budget USD (run budget)  --model M (implement)
//!   --review-upstream URL --review-protocol anthropic|openai --review-model M --review-key-env VAR
//!       registers the model service "headless-review"; the reviewer picks it as the other vendor
//!   --lane-b-model M (best-of-2)  --worktrees DIR  --plan-json FILE (saved as the user's plan)
//!   --attended  --plan-web  --plan-approval  --approve-plan  --require-other-vendor
//!   --decide apply|keep|discard|rework:NOTE  --pick 1|2 (best-of-2: the lane decided on, A by
//!       default, once neither lane works any more; never the other lane)  --force  --confirm-taint
//!   --wrong-sha-first   first try Apply with a wrong patch sha (expects a refusal)
//!   --try-apply-first   first try Apply without force or confirm_taint (expects a refusal)
//!   --exit-on-stage KIND   exit(3) when a stage task of that kind reports its session (a crash)
//!   --resume            no new run: resume every run a restart interrupted
//!   --dismiss HIT|first:false_alarm|accepted   before the decision, a hit of the final patch is dismissed and the run
//!       graded again, printed as {"headless":"dismissed",…} (anti-laziness-spec §3.3; first: its first block-mode hit)
//!   --runtime ID [--auth …] and --scaffold name every stage's runtime and the run's scaffold switch
//! Stage tasks are never stopped here; the core ends them. Refusals print as
//! {"headless":"run_refused"|"run_action_refused",...}; a picked lane that is not waiting for a
//! decision as {"headless":"pick_unavailable",...}. The driver exits when every run is closed
//! (once its handoff is written, at most 15 s later) or waits for something it was not told to
//! do, or after 300 s.
//!
//! The task's runtime (docs/runtime-spec.md §8.3): --runtime ID [--auth gateway|own_login] name it for the task (the
//! task level of the resolution); without them the role, the project and the app default decide.
//!
//! Task controls (docs/controls-spec.md §9.2; lean scope):
//!   --effort L  --thinking adaptive|off  --fast  --ultracode     the task's NewTask.controls
//!   --role-max-effort L  --role-default-effort L  --role-no-fast  --role-no-ultracode
//!   --role-max-agents N    save a copy of --role (default implementer) as the custom role
//!                          "headless-role" with these fields, and start the task with it
//!   --third-party          register --upstream as the Anthropic-format service "headless-third"
//!                          (models [--model]) and use it
//!   --provider-models a,b  --provider-efforts a,b|none  --provider-price IN,OUT  --provider-window N
//!   --provider-no-thinking  --provider-ultracode    the third-party or OpenAI-format service's
//!                          models and `wire` (its * entries)
//!   --script "a;b;c"       steps run in order: say=TEXT (send a message), wait=result,
//!                          wait=text:SUBSTR, wait=ms:N, wait=held (an approval --hold-match
//!                          left unanswered), wait=question, wait=subtask (a background command
//!                          started) (each waits for an event after the step began; 60 s at
//!                          most, then {"headless":"script_timeout"} and the task is stopped),
//!                          info ({"headless":"task_info","info":…}), caps=MODEL
//!                          ({"headless":"model_caps",…} for the task's service). After the last
//!                          step the task is stopped. Without --script the task is stopped at its
//!                          first result.
//!                          Mid-task controls, each printed as {"headless":"control","op",
//!                          "ok","error"}: effort=LEVEL|default, fast=on|off, ultracode=on|off,
//!                          model=ID, interrupt, stop-sub=first (the first live background
//!                          command), context.
//!   --answer LABEL  --answer-notes TEXT   a question is answered: each question with the option
//!                          labelled LABEL when it has one, else its first option (its first two
//!                          when it is multiple choice); the notes on the first question. Without
//!                          --answer every question is declined.
//!   --remember             a workflow approval is answered for the rest of the task
//!   --hold-match SUBSTR    an approval whose input (as JSON) holds SUBSTR is left unanswered
//!                          ({"headless":"held","request_id":…})
//!
//! Agent runtimes (docs/runtime-spec.md §11.2, §11.3), instead of a task:
//!   ade-headless runtimes [--data DIR] [--node PATH] [--adapters DIR] [--api-key-env VAR] [--json]
//!       [--check ID]       every runtime's status: detection, the doctor's rows (--check: detection and
//!                          the doctor's probe for ID first). --json: {"headless":"runtimes","statuses":[…]}
//!       --problems         the entries that did not load ({"headless":"runtime_problems",…})
//!       --plan ID          its install plan ({"headless":"install_plan",…})
//!       --install ID METHOD --done-line TEXT [--sha256 HASH] [--background]
//!                          runs the method's command in a console, with the hash the plan shows unless
//!                          --sha256 gives another (a refusal prints {"headless":"install_refused",…});
//!                          --background opens it minimized and not in front. Prints
//!                          {"headless":"console","pid":N} and every runtime_install event, until it
//!                          closes and detection has run.
//!
//! The action vocabulary (docs/runtime-spec.md §1, §9.1), for the conformance kit:
//!   ade-headless classify --stdin [--data DIR]
//!       one call per line in ({"runtime": ID, "map"?: ID, "tool", "input", "hints"?, "channel"?}), its action out,
//!       one line each, in order: {"class", "facets", "runtime", "tool", "unrecognized", "malformed", "escapes",
//!       "map", "label", "target", "may_change_files", "unclassified"}; the map is the line's, else the runtime's entry's (the
//!       built-in entries and maps, and those of --data's runtimes folder). A line that is no call gets
//!       {"error": …}. Nothing else runs.
//!   ade-headless catalogue-entry --record FILE
//!       the user entry an agent of the ACP catalogue gets (one agent in the snapshot's form in FILE), from the
//!       compiled-in template, as JSON on one line. Nothing else runs.
//!
//! Evidence over claims (docs/anti-laziness-spec.md §6.3), for a task:
//!   --turn-checks a,b      the project's turn-end checks (`Project.turn_checks`)
//!   --evidence-rules FILE  the data folder's `evidence-rules.json` (the override laid over the built-in rules)
//!   --evidence-off a,b     the mutation proofs' switches (`ADE_EVIDENCE_OFF`, debug builds only, §6.4)
//!   --scaffold             the task starts in scaffold mode
//!   --ledger-seed FILE     units recorded before this run (one ledger line each, `evidence::Unit`): they join the data
//!                          folder's ledger before the core starts (§6.3 run 14)
//!   script steps: wait=push (the next verdict that pushed, in the gate or after the stop), wait=evidence (the next
//!   verdict), release, skip, check-now, check-project, dismiss=HIT|first:false_alarm|accepted (a hit of the last
//!   verdict), deny[=TEXT] (the next approval, or the next whose input holds TEXT, is denied), reject=NOTE (「其实没好」), also=TEXT (a second task on the same
//!   folder, stopped with the first), pin=RUNTIME/PROVIDER/MODEL:auto|standard|strict (`set_model_strictness`; the model may
//!   hold "/"); each command prints {"headless":"control","op",…}. A script's leading check-project and pin= steps run
//!   before the task starts.
//!
//! The evidence rules on third-party code (docs/anti-laziness-spec.md §4.10, §6.2):
//!   ade-headless evidence-scan [--rules FILE] [--hits N] DIR...
//!       every file under each folder read as if added and attributed, paths relative to the folder: per rule its hits, the
//!       hits per 100 k code-class lines and how many stand on comment lines, then each hit (at most N per rule with
//!       --hits), then {"headless":"evidence_scan",…} per folder. --rules lays an override over the built-in rules, as the
//!       data folder's file is. Binary files (a NUL in their first EVIDENCE_SNIFF_BYTES) are counted and left out.

use ade_core::controls::{AnswerReq, ControlsReq, Effort, Price, QuestionView, Thinking};
use ade_core::manifest::Check;
use ade_core::memory::{Kind, Project};
use ade_core::pipeline::{CheckReq, LaneReq, NewRun, Run, RunAction, RunState, StageKind, StageReq, Why};
use ade_core::plan::Plan;
use ade_core::providers::{Auth, Protocol, Provider, WireOpts, ANY_MODEL};
use ade_core::{Core, CoreConfig, MemoryInput, NewTask, UiEvent};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

/// How long one script step may wait for its event.
const SCRIPT_WAIT: Duration = Duration::from_secs(60);
/// The custom role the --role-* flags save.
const HEADLESS_ROLE: &str = "headless-role";

/// One step of --script.
#[derive(Debug, Clone, PartialEq)]
enum Step {
    Say(String),
    WaitResult,
    WaitText(String),
    WaitMs(u64),
    /// An approval --hold-match left unanswered.
    WaitHeld,
    WaitQuestion,
    /// A background command started.
    WaitSubtask,
    Info,
    Caps(String),
    /// effort=LEVEL|default
    Effort(Option<Effort>),
    Fast(bool),
    Ultracode(bool),
    Model(String),
    Interrupt,
    /// stop-sub=first: the first live background command.
    StopSub,
    Context,
    /// Step 6 (§6.3): the next verdict that pushed, and the next verdict.
    WaitPush,
    WaitEvidence,
    Release,
    Skip,
    CheckNow,
    CheckProject,
    /// dismiss=HIT|first:REASON
    Dismiss(String, ade_core::DismissReason),
    /// deny[=TEXT]: the next approval (the next whose input holds TEXT) is denied, whatever --approve says.
    Deny(String),
    /// reject=NOTE: 「其实没好」.
    Reject(String),
    /// also=TEXT: a second task on the same folder.
    Also(String),
    /// pin=RUNTIME/PROVIDER/MODEL:PIN: a model's level in one runtime (`set_model_strictness`, M6.4).
    Pin { runtime: String, provider: String, model: String, pin: ade_core::evidence::Pin },
}

fn on_off(step: &str, v: &str) -> Result<bool, String> {
    match v {
        "on" => Ok(true),
        "off" => Ok(false),
        _ => Err(format!("bad step {step}")),
    }
}

fn parse_script(s: &str) -> Result<Vec<Step>, String> {
    s.split(';').map(str::trim).filter(|x| !x.is_empty()).map(|step| {
        let (k, v) = step.split_once('=').unwrap_or((step, ""));
        Ok(match (k, v) {
            ("say", t) if !t.is_empty() => Step::Say(t.to_string()),
            ("wait", "result") => Step::WaitResult,
            ("wait", "held") => Step::WaitHeld,
            ("wait", "question") => Step::WaitQuestion,
            ("wait", "subtask") => Step::WaitSubtask,
            ("wait", w) if w.starts_with("text:") && w.len() > 5 => Step::WaitText(w[5..].to_string()),
            ("wait", w) if w.starts_with("ms:") => Step::WaitMs(w[3..].parse().map_err(|_| format!("bad step {step}"))?),
            ("info", "") => Step::Info,
            ("caps", m) if !m.is_empty() => Step::Caps(m.to_string()),
            ("effort", "default") => Step::Effort(None),
            ("effort", e) => Step::Effort(Some(parse_effort(e)?)),
            ("fast", v) => Step::Fast(on_off(step, v)?),
            ("ultracode", v) => Step::Ultracode(on_off(step, v)?),
            ("model", m) if !m.is_empty() => Step::Model(m.to_string()),
            ("interrupt", "") => Step::Interrupt,
            ("stop-sub", "first") => Step::StopSub,
            ("context", "") => Step::Context,
            ("wait", "push") => Step::WaitPush,
            ("wait", "evidence") => Step::WaitEvidence,
            ("release", "") => Step::Release,
            ("skip", "") => Step::Skip,
            ("check-now", "") => Step::CheckNow,
            ("check-project", "") => Step::CheckProject,
            ("deny", m) => Step::Deny(m.to_string()),
            ("reject", n) if !n.is_empty() => Step::Reject(n.to_string()),
            ("also", t) if !t.is_empty() => Step::Also(t.to_string()),
            ("pin", d) => {
                let bad = || format!("bad step {step}");
                let (key, pin) = d.rsplit_once(':').ok_or_else(bad)?;
                let (runtime, rest) = key.split_once('/').ok_or_else(bad)?;
                let (provider, model) = rest.split_once('/').ok_or_else(bad)?;
                let pin = serde_json::from_value(serde_json::Value::String(pin.to_string())).map_err(|_| bad())?;
                if [runtime, provider, model].iter().any(|x| x.is_empty()) {
                    return Err(bad());
                }
                Step::Pin { runtime: runtime.into(), provider: provider.into(), model: model.into(), pin }
            }
            ("dismiss", d) => {
                let (hit, why) = d.rsplit_once(':').ok_or_else(|| format!("bad step {step}"))?;
                let reason = serde_json::from_value(serde_json::Value::String(why.to_string())).map_err(|_| format!("bad step {step}"))?;
                Step::Dismiss(hit.to_string(), reason)
            }
            _ => return Err(format!("bad step {step}")),
        })
    }).collect()
}

/// How the driver answers a question (`--answer`, `--answer-notes`): for each question the option
/// labelled `label` when it has one, else its first option (its first two when multiple choice);
/// the notes on the first question.
fn answers_for(questions: &[QuestionView], label: &str, notes: Option<&str>) -> Vec<AnswerReq> {
    questions.iter().enumerate().map(|(i, q)| {
        let labels = match q.options.iter().find(|o| o.label == label) {
            Some(o) => vec![o.label.clone()],
            None => q.options.iter().take(if q.multi { 2 } else { 1 }).map(|o| o.label.clone()).collect(),
        };
        AnswerReq { id: Some(q.id.clone()), question: q.question.clone(), labels, other: None, notes: notes.filter(|_| i == 0).map(str::to_string) }
    }).collect()
}

/// How the driver answers what the task asks of the user.
#[derive(Debug, Default)]
struct Answering {
    approve: bool,
    remember: bool,
    hold_match: Option<String>,
    answer: Option<String>,
    answer_notes: Option<String>,
}

fn parse_effort(s: &str) -> Result<Effort, String> {
    Effort::parse(s.trim()).ok_or_else(|| format!("unknown effort {s}"))
}

/// "low,high" or "none" (an empty list: no effort is sent).
fn parse_levels(s: &str) -> Result<Vec<Effort>, String> {
    if s.trim() == "none" {
        return Ok(vec![]);
    }
    list(s).iter().map(|x| parse_effort(x)).collect()
}

/// "IN,OUT": USD per million tokens.
fn parse_price(s: &str) -> Result<Price, String> {
    let (i, o) = s.split_once(',').ok_or("--provider-price needs IN,OUT")?;
    let n = |x: &str| x.trim().parse::<f64>().map_err(|_| format!("bad price {s}"));
    Ok(Price { input: n(i)?, output: n(o)?, cache_read: None, cache_write: None, cache_write_1h: None })
}

/// What the --role-* flags change in the role a task starts with.
#[derive(Debug, Default)]
struct RoleFlags {
    max_effort: Option<Effort>,
    default_effort: Option<Effort>,
    no_fast: bool,
    no_ultracode: bool,
    max_agents: Option<u8>,
}

impl RoleFlags {
    fn any(&self) -> bool {
        self.max_effort.is_some() || self.default_effort.is_some() || self.no_fast || self.no_ultracode || self.max_agents.is_some()
    }
}

/// The --provider-* flags: the service's models and its `wire` (its * entries).
#[derive(Debug, Default)]
struct ProviderFlags {
    models: Vec<String>,
    efforts: Option<Vec<Effort>>,
    price: Option<Price>,
    window: Option<u32>,
    no_thinking: bool,
    ultracode: bool,
}

impl ProviderFlags {
    fn wire(&self) -> WireOpts {
        WireOpts {
            effort_levels: self.efforts.clone().map(|l| BTreeMap::from([(ANY_MODEL.to_string(), l)])).unwrap_or_default(),
            thinking: self.no_thinking.then_some(false),
            context_window: self.window,
            ultracode: self.ultracode,
            prices: self.price.map(|p| BTreeMap::from([(ANY_MODEL.to_string(), p)])).unwrap_or_default(),
        }
    }

    /// The service's models: the flag's list, else the task's model.
    fn models(&self, model: &Option<String>) -> Vec<String> {
        if self.models.is_empty() { model.iter().cloned().collect() } else { self.models.clone() }
    }
}

/// The decision `--decide` makes when a run waits for one.
#[derive(Debug, Clone, PartialEq)]
enum Decide {
    Apply,
    Keep,
    Discard,
    Rework(String),
}

fn parse_decide(s: &str) -> Result<Decide, String> {
    match s {
        "apply" => Ok(Decide::Apply),
        "keep" => Ok(Decide::Keep),
        "discard" => Ok(Decide::Discard),
        _ => match s.strip_prefix("rework:") {
            Some(note) if !note.trim().is_empty() => Ok(Decide::Rework(note.to_string())),
            _ => Err(format!("--decide must be apply, keep, discard or rework:NOTE, not {s}")),
        },
    }
}

/// `--dismiss HIT|first:REASON` (REASON: false_alarm or accepted).
fn parse_dismiss(s: &str) -> Result<(String, ade_core::DismissReason), String> {
    let (hit, why) = s.rsplit_once(':').ok_or_else(|| format!("--dismiss needs HIT:REASON, not {s}"))?;
    let reason = serde_json::from_value(serde_json::Value::String(why.to_string())).map_err(|_| format!("--dismiss: the reason is false_alarm or accepted, not {why}"))?;
    Ok((hit.to_string(), reason))
}

fn parse_kind(s: &str) -> Result<StageKind, String> {
    StageKind::ALL.into_iter().find(|k| k.name() == s.trim()).ok_or_else(|| format!("unknown stage {s}"))
}

/// "implement,test,review" in the order given; the core validates the shape.
fn parse_stages(s: &str) -> Result<Vec<StageKind>, String> {
    s.split(',').filter(|x| !x.trim().is_empty()).map(parse_kind).collect()
}

fn list(s: &str) -> Vec<String> {
    s.split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect()
}

/// `--checks` are guards, `--must-pass` must pass; None when neither flag was given (the core
/// then uses the project's checks).
fn check_reqs(guards: &[String], must: &[String]) -> Option<Vec<CheckReq>> {
    if guards.is_empty() && must.is_empty() {
        return None;
    }
    let mut out: Vec<CheckReq> = guards.iter().map(|id| CheckReq { id: id.clone(), must_pass: must.contains(id) }).collect();
    for id in must {
        if !out.iter().any(|c| &c.id == id) {
            out.push(CheckReq { id: id.clone(), must_pass: true });
        }
    }
    Some(out)
}

/// Everything about a pipeline run the flags decide (spec §10).
#[derive(Debug, Default)]
struct PipeArgs {
    stages: Vec<StageKind>,
    goal: Option<String>,
    rounds: Option<u8>,
    guards: Vec<String>,
    must_pass: Vec<String>,
    lane_b_model: Option<String>,
    attended: bool,
    plan_web: bool,
    plan_approval: bool,
    require_other_vendor: bool,
    /// Every stage's runtime (`--runtime`, `--auth`; docs/runtime-spec.md §8.3): None inherits.
    runtime: Option<ade_core::runtimes::Choice>,
    /// The run's scaffold switch (`--scaffold`; anti-laziness-spec D15).
    scaffold: bool,
}

impl PipeArgs {
    #[allow(clippy::too_many_arguments)]
    fn new_run(&self, project: &str, item: Option<String>, prompt: &str, provider: Option<String>, model: Option<String>, budget: f64, allow: Vec<String>) -> NewRun {
        let stages = self
            .stages
            .iter()
            .map(|&kind| StageReq {
                kind,
                role: None,
                provider: if kind == StageKind::Implement { provider.clone() } else { None },
                model: if kind == StageKind::Implement { model.clone() } else { None },
                web: kind == StageKind::Plan && self.plan_web,
                runtime: self.runtime.clone(),
            })
            .collect();
        NewRun {
            name: "headless".into(),
            project: project.into(),
            item,
            goal: self.goal.clone().unwrap_or_else(|| prompt.to_string()),
            stages,
            checks: check_reqs(&self.guards, &self.must_pass),
            max_rounds: self.rounds.unwrap_or(2),
            budget_usd: budget,
            unattended: !self.attended,
            plan_approval: self.plan_approval,
            require_other_vendor: self.require_other_vendor,
            allow_hosts: allow,
            lane_b: self.lane_b_model.clone().map(|m| LaneReq { provider: None, model: Some(m), runtime: None }),
            scaffold: self.scaffold,
        }
    }
}

/// How the driver answers a pipeline run.
#[derive(Debug, Default)]
struct PipeOpts {
    approve: bool,
    approve_plan: bool,
    /// `--dismiss HIT|first:REASON`: before the decision, a hit of the final patch is dismissed (anti-laziness-spec §3.3;
    /// `first`: its first block-mode hit).
    dismiss: Option<(String, ade_core::DismissReason)>,
    decide: Option<Decide>,
    pick: Option<usize>,
    force: bool,
    confirm_taint: bool,
    wrong_sha_first: bool,
    try_apply_first: bool,
    exit_on_stage: Option<StageKind>,
    attended: bool,
}

fn exit2(msg: impl std::fmt::Display) -> ! {
    eprintln!("{msg}");
    std::process::exit(2)
}

/// `ade-headless runtimes …`: the agent runtimes, as the window sees them.
fn runtimes_command(args: &[String]) {
    use ade_core::runtimes::{Op, PlanMethod, Show};
    let mut data = std::env::temp_dir().join("secure-ade-headless");
    let mut node = PathBuf::from("node");
    // The folder of the adapters (docs/runtime-spec.md §3.1): the core starts each runtime's adapter from it.
    let mut adapters = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../adapters"));
    let (mut json, mut problems, mut background) = (false, false, false);
    let (mut check, mut plan, mut key_env, mut sha, mut done): (Option<String>, Option<String>, Option<String>, Option<String>, Option<String>) = (None, None, None, None, None);
    let mut install: Option<(String, String)> = None;
    let mut it = args.iter().cloned();
    while let Some(a) = it.next() {
        let mut v = || it.next().unwrap_or_else(|| exit2(format!("{a} needs a value")));
        match a.as_str() {
            "--data" => data = PathBuf::from(v()),
            "--node" => node = PathBuf::from(v()),
            "--adapters" => adapters = PathBuf::from(v()),
            "--api-key-env" => key_env = Some(v()),
            "--json" => json = true,
            "--check" => check = Some(v()),
            "--problems" => problems = true,
            "--plan" => plan = Some(v()),
            "--install" => {
                let id = v();
                install = Some((id, v()));
            }
            "--sha256" => sha = Some(v()),
            "--done-line" => done = Some(v()),
            "--background" => background = true,
            other => exit2(format!("unknown argument {other}")),
        }
    }
    let (tx, rx) = mpsc::channel::<UiEvent>();
    let core = Core::start(CoreConfig { data_dir: data, node, adapters_dir: adapters, anthropic_base_url: None, worktrees_dir: None, data_dir_override: None }, Arc::new(move |e| { let _ = tx.send(e); }))
        .unwrap_or_else(|e| { eprintln!("core: {e}"); std::process::exit(1) });
    if let Some(var) = key_env {
        let key = std::env::var(&var).unwrap_or_else(|_| exit2(format!("{var} is not set")));
        core.set_provider_key("anthropic", &key).unwrap_or_else(|e| exit2(format!("api key: {e}")));
    }
    if problems {
        println!("{}", serde_json::json!({ "headless": "runtime_problems", "problems": core.list_runtime_problems() }));
        return;
    }
    if let Some(id) = plan {
        match core.install_plan(&id) {
            Ok(p) => println!("{}", serde_json::json!({ "headless": "install_plan", "runtime": id, "plan": p })),
            Err(e) => println!("{}", serde_json::json!({ "headless": "install_plan_refused", "runtime": id, "error": e })),
        }
        return;
    }
    if let Some((id, method)) = install {
        let done = done.unwrap_or_else(|| exit2("--install needs --done-line"));
        let shown = core.install_plan(&id).ok().and_then(|p| p.methods.into_iter().find_map(|m| match m {
            PlanMethod::Command { id: mid, sha256, .. } if mid == method => Some(sha256),
            _ => None,
        }));
        let hash = sha.or(shown).unwrap_or_default();
        let show = if background { Show::Background } else { Show::Normal };
        match core.run_console(&id, Op::Install, Some(&method), &hash, &done, show) {
            Ok(pid) => println!("{}", serde_json::json!({ "headless": "console", "runtime": id, "pid": pid })),
            Err(e) => {
                println!("{}", serde_json::json!({ "headless": "install_refused", "runtime": id, "error": e }));
                return;
            }
        }
        // Its events until it closed and detection ran after it.
        let mut closed = false;
        for ev in rx.iter() {
            match &ev {
                UiEvent::RuntimeInstall { state, .. } => {
                    println!("{}", serde_json::to_string(&ev).unwrap_or_default());
                    closed |= state == "closed";
                }
                UiEvent::Runtimes { .. } if closed => {
                    println!("{}", serde_json::to_string(&ev).unwrap_or_default());
                    break;
                }
                _ => {}
            }
        }
        return;
    }
    let statuses = match check {
        Some(id) => {
            core.check_runtime(&id).unwrap_or_else(|e| exit2(format!("check {id}: {e}")));
            core.list_runtimes()
        }
        None => core.list_runtimes(),
    };
    if json {
        println!("{}", serde_json::json!({ "headless": "runtimes", "statuses": statuses }));
        return;
    }
    for s in &statuses {
        let chosen = s.chosen.and_then(|i| s.candidates.get(i));
        println!("{}  ready={}  version={}  program={}", s.id, s.ready, chosen.and_then(|c| c.version.clone()).unwrap_or_default(), chosen.map(|c| c.exe.clone()).unwrap_or_default());
        for r in &s.checks {
            println!("  {:<10} {:<5} {}  {}", r.id, serde_json::to_value(r.state).unwrap_or_default().as_str().unwrap_or_default(), r.msg.as_ref().map(|m| m.to_string()).unwrap_or_default(), r.evidence.clone().unwrap_or_default());
        }
    }
}

/// `ade-headless classify --stdin`: calls in, actions out, through the core's own tool maps (§9.1: the rule language has one
/// implementation).
fn classify_command(args: &[String]) {
    use ade_core::action::{Call, RuntimeRef};
    use std::io::{BufRead, Write};
    let mut data = std::env::temp_dir().join("secure-ade-headless");
    let mut stdin = false;
    let mut it = args.iter().cloned();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--data" => data = PathBuf::from(it.next().unwrap_or_else(|| exit2("--data needs a value"))),
            "--stdin" => stdin = true,
            other => exit2(format!("unknown argument {other}")),
        }
    }
    if !stdin {
        exit2("classify reads its calls from --stdin");
    }
    let (registry, _) = ade_core::runtimes::Registry::load(ade_core::runtimes::BUILTIN, &data);
    let out = std::io::stdout();
    let mut out = out.lock();
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        let reply = match serde_json::from_str::<serde_json::Value>(&line) {
            Ok(v) if v["tool"].is_string() && v["runtime"].is_string() => {
                let runtime = v["runtime"].as_str().unwrap_or_default();
                let map = v["map"].as_str().map(str::to_string).or_else(|| registry.get(runtime).map(|l| l.entry.tools.clone())).unwrap_or_default();
                let tool = v["tool"].as_str().unwrap_or_default();
                // The runtime's naming of the app's tools, over every tool of the app (no task's catalog here).
                let naming = registry.get(runtime).and_then(|l| l.entry.declared()["app_tools"]["name"].as_str().map(str::to_string));
                let rt = RuntimeRef::new(runtime, &map).with_app(naming.as_deref(), ade_core::app_tool_ids());
                let a = registry.maps.action(&rt, Call::new(tool, v["input"].clone(), v["hints"].clone(), v["channel"].as_str()));
                // Only the map's default matched (§1.7 `tools_unclassified`): the kit's contract.tools lists it as a gap.
                let unclassified = !registry.maps.unclassified(&rt, &[tool.to_string()]).is_empty();
                serde_json::json!({
                    "class": a.class, "facets": a.facets, "runtime": a.runtime, "tool": a.tool, "unrecognized": a.unrecognized, "malformed": a.malformed,
                    "escapes": a.escapes, "map": a.map, "label": a.label, "target": a.target(), "may_change_files": a.may_change_files(), "unclassified": unclassified,
                })
            }
            Ok(_) => serde_json::json!({ "error": "a call needs runtime and tool" }),
            Err(e) => serde_json::json!({ "error": e.to_string() }),
        };
        let _ = writeln!(out, "{reply}");
        let _ = out.flush();
    }
}

/// `ade-headless catalogue-entry --record FILE`: the user entry the Agents page writes for an agent of the ACP catalogue
/// (§4.1, runtimes.rs `catalogue_entry`), from the compiled-in template and the agent's record (one agent in the snapshot's
/// form). The conformance kit runs its own agent on it, so the generic path is the kit's too (R2).
fn catalogue_entry_command(args: &[String]) {
    let mut record = None;
    let mut it = args.iter().cloned();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--record" => record = Some(PathBuf::from(it.next().unwrap_or_else(|| exit2("--record needs a value")))),
            other => exit2(format!("unknown argument {other}")),
        }
    }
    let file = record.unwrap_or_else(|| exit2("catalogue-entry needs --record FILE"));
    let text = std::fs::read_to_string(&file).unwrap_or_else(|e| exit2(format!("{}: {e}", file.display())));
    let agent: ade_core::runtimes::CatalogueAgent = serde_json::from_str(&text).unwrap_or_else(|e| exit2(format!("{}: {e}", file.display())));
    let template = ade_core::runtimes::catalogue(ade_core::runtimes::ACP_CATALOGUE).expect("the compiled-in catalogue loads").template;
    println!("{}", ade_core::runtimes::catalogue_entry(&agent, &template));
}

/// The bytes `evidence-scan` reads of a file to tell text from binary (a NUL among them: binary), as git does.
const EVIDENCE_SNIFF_BYTES: usize = 8000;

/// One folder as `evidence-scan` read it.
#[derive(Debug, Default)]
struct Corpus {
    files: u64,
    binary: u64,
    lines: u64,
    code_lines: u64,
    /// Per rule: its hits, and those on comment lines.
    per_rule: BTreeMap<String, (u64, u64)>,
    /// (rule, path, line, excerpt, on a comment line).
    hits: Vec<(String, String, u32, String, bool)>,
}

impl Corpus {
    /// Hits per 100 k code-class lines.
    fn rate(&self, hits: u64) -> f64 {
        if self.code_lines == 0 { 0.0 } else { hits as f64 * 100_000.0 / self.code_lines as f64 }
    }
}

/// Every file under `root`, read as added and attributed (`evidence::scan_whole`), its path relative to `root`. Links are
/// not followed.
fn scan_corpus(rules: &ade_core::evidence::Rules, root: &std::path::Path) -> Corpus {
    let mut c = Corpus::default();
    let mut dirs = vec![root.to_path_buf()];
    while let Some(d) = dirs.pop() {
        let Ok(list) = std::fs::read_dir(&d) else { continue };
        let mut entries: Vec<_> = list.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let Ok(kind) = e.file_type() else { continue };
            let p = e.path();
            if kind.is_dir() {
                dirs.push(p);
                continue;
            }
            if !kind.is_file() {
                continue;
            }
            let Ok(bytes) = std::fs::read(&p) else { continue };
            c.files += 1;
            if bytes[..bytes.len().min(EVIDENCE_SNIFF_BYTES)].contains(&0) {
                c.binary += 1;
                continue;
            }
            let rel = p.strip_prefix(root).unwrap_or(&p).to_string_lossy().replace('\\', "/");
            let w = ade_core::evidence::scan_whole(rules, &rel, &String::from_utf8_lossy(&bytes));
            c.lines += u64::from(w.lines);
            c.code_lines += u64::from(w.code_lines);
            for (h, comment) in w.hits {
                let slot = c.per_rule.entry(h.rule.clone()).or_default();
                slot.0 += 1;
                slot.1 += u64::from(comment);
                c.hits.push((h.rule, h.path, h.line, h.excerpt, comment));
            }
        }
    }
    c
}

/// `ade-headless evidence-scan [--rules FILE] [--hits N] DIR...` (§4.10).
fn evidence_scan_command(args: &[String]) {
    use ade_core::evidence::Rules;
    let (mut rules_file, mut show, mut dirs): (Option<PathBuf>, usize, Vec<PathBuf>) = (None, usize::MAX, vec![]);
    let mut it = args.iter().cloned();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--rules" => rules_file = Some(PathBuf::from(it.next().unwrap_or_else(|| exit2("--rules needs a file")))),
            "--hits" => show = it.next().and_then(|n| n.parse().ok()).unwrap_or_else(|| exit2("--hits needs a number")),
            dir => dirs.push(PathBuf::from(dir)),
        }
    }
    if dirs.is_empty() {
        exit2("evidence-scan needs at least one folder");
    }
    let rules = match rules_file {
        Some(f) => {
            let bytes = std::fs::read(&f).unwrap_or_else(|e| exit2(format!("{}: {e}", f.display())));
            match Rules::load(Some(&bytes)) {
                (r, None) => r,
                (_, Some(why)) => exit2(format!("{}: the rules were not used: {why}", f.display())),
            }
        }
        None => Rules::builtin(),
    };
    for dir in dirs {
        let started = Instant::now();
        let c = scan_corpus(&rules, &dir);
        println!("corpus {}: {} files ({} binary, left out), {} lines, {} code-class lines, {:.0} s", dir.display(), c.files, c.binary, c.lines, c.code_lines, started.elapsed().as_secs_f64());
        println!("  {:<28} {:<9} {:>7} {:>10} {:>11}", "rule", "mode", "hits", "per 100k", "on comments");
        let mut summary = serde_json::Map::new();
        for rule in &rules.rules {
            let (hits, comments) = c.per_rule.get(&rule.id).copied().unwrap_or_default();
            let mode = serde_json::to_value(rule.mode).unwrap_or_default();
            let rate = c.rate(hits);
            let over = rule.mode == ade_core::evidence::Mode::Block && rate > rules.limits.block_max_per_100k;
            println!("  {:<28} {:<9} {:>7} {:>10.2} {:>11}{}", rule.id, mode.as_str().unwrap_or_default(), hits, rate, comments, if over { "  above block_max_per_100k" } else { "" });
            summary.insert(rule.id.clone(), serde_json::json!({ "mode": mode, "hits": hits, "per_100k": rate, "on_comments": comments }));
        }
        for rule in &rules.rules {
            for (_, path, line, excerpt, comment) in c.hits.iter().filter(|h| h.0 == rule.id).take(show) {
                println!("  {} {}:{} {}{}", rule.id, path, line, excerpt, if *comment { "  (comment)" } else { "" });
            }
        }
        println!(
            "{}",
            serde_json::json!({ "headless": "evidence_scan", "dir": dir, "files": c.files, "binary": c.binary, "lines": c.lines, "code_lines": c.code_lines, "rules": summary, "rules_sha256": rules.sha256 })
        );
    }
}

fn main() {
    let all: Vec<String> = std::env::args().skip(1).collect();
    if all.first().map(String::as_str) == Some("runtimes") {
        runtimes_command(&all[1..]);
        return;
    }
    if all.first().map(String::as_str) == Some("classify") {
        classify_command(&all[1..]);
        return;
    }
    if all.first().map(String::as_str) == Some("catalogue-entry") {
        catalogue_entry_command(&all[1..]);
        return;
    }
    if all.first().map(String::as_str) == Some("evidence-scan") {
        evidence_scan_command(&all[1..]);
        return;
    }
    let mut worktree = String::new();
    let mut prompt = String::new();
    let mut data = std::env::temp_dir().join("secure-ade-headless");
    let mut allow = Vec::new();
    let mut approve = false;
    let mut node = PathBuf::from("node");
    // The folder of the adapters (docs/runtime-spec.md §3.1): the core starts each runtime's adapter from it.
    let mut adapters = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../adapters"));
    let mut upstream: Option<String> = None;
    let mut protocol = String::from("anthropic");
    let mut model: Option<String> = None;
    let mut budget = Some(0.5);
    let mut budget_given = false;
    let mut key_env: Option<String> = None;
    let mut role: Option<String> = None;
    let (mut runtime, mut auth): (Option<String>, Option<ade_core::runtimes::Mode>) = (None, None);
    let mut checks: Vec<Check> = Vec::new();
    let mut memories: Vec<String> = Vec::new();
    let (mut accept_plan, mut gate, mut pass_gate, mut no_task) = (false, false, false, false);
    let mut item_title: Option<String> = None;
    // Pipeline mode.
    let mut pipe = PipeArgs::default();
    let mut pipeline = false;
    let mut resume = false;
    let mut opts = PipeOpts::default();
    let mut setup: Option<String> = None;
    let mut worktrees: Option<PathBuf> = None;
    let mut plan_json: Option<PathBuf> = None;
    let (mut review_upstream, mut review_protocol, mut review_model, mut review_key_env): (Option<String>, String, Option<String>, Option<String>) =
        (None, "openai".into(), None, None);
    // Task controls.
    let mut controls = ControlsReq::default();
    let mut role_flags = RoleFlags::default();
    let mut third_party = false;
    let mut pf = ProviderFlags::default();
    let mut script: Option<Vec<Step>> = None;
    let mut answering = Answering::default();
    // Step 6 (§6.3).
    let mut turn_checks: Option<Vec<String>> = None;
    let mut evidence_rules: Option<PathBuf> = None;
    let mut scaffold = false;
    let mut ledger_seed: Option<PathBuf> = None;
    let mut it = std::env::args().skip(1);
    while let Some(a) = it.next() {
        let mut v = || it.next().unwrap_or_default();
        match a.as_str() {
            "--worktree" => worktree = v(),
            "--prompt" => prompt = v(),
            "--data" => data = PathBuf::from(v()),
            "--allow" => allow.push(v()),
            "--approve" => approve = true,
            "--node" => node = PathBuf::from(v()),
            "--adapters" => adapters = PathBuf::from(v()),
            "--upstream" => upstream = Some(v()),
            "--protocol" => protocol = v(),
            "--model" => model = Some(v()),
            "--budget" => {
                budget = v().parse().ok();
                budget_given = true;
            }
            "--api-key-env" => key_env = Some(v()),
            "--role" => role = Some(v()),
            "--runtime" => runtime = Some(v()),
            "--auth" => auth = Some(serde_json::from_value(serde_json::Value::String(v())).unwrap_or_else(|_| exit2("--auth is gateway or own_login"))),
            "--check" => {
                let spec = v();
                let (id, command) = spec.split_once('=').unwrap_or_else(|| exit2("--check needs ID=COMMAND"));
                checks.push(Check { id: id.into(), name: id.into(), command: command.into(), timeout_s: 120 });
            }
            "--memory" => memories.push(v()),
            "--accept-plan" => accept_plan = true,
            "--item" => item_title = Some(v()),
            "--gate" => gate = true,
            "--pass-gate" => pass_gate = true,
            "--no-task" => no_task = true,
            "--pipeline" => {
                pipeline = true;
                pipe.stages = parse_stages(&v()).unwrap_or_else(|e| exit2(e));
            }
            "--goal" => pipe.goal = Some(v()),
            // Out of range on purpose stays out of range: the core refuses it with its own words.
            "--rounds" => pipe.rounds = Some(v().parse::<u32>().map(|n| n.min(u8::MAX as u32) as u8).unwrap_or_else(|_| exit2("--rounds needs a number"))),
            "--checks" => pipe.guards = list(&v()),
            "--must-pass" => pipe.must_pass = list(&v()),
            "--setup" => setup = Some(v()),
            "--review-upstream" => review_upstream = Some(v()),
            "--review-protocol" => review_protocol = v(),
            "--review-model" => review_model = Some(v()),
            "--review-key-env" => review_key_env = Some(v()),
            "--lane-b-model" => pipe.lane_b_model = Some(v()),
            "--worktrees" => worktrees = Some(PathBuf::from(v())),
            "--attended" => pipe.attended = true,
            "--plan-web" => pipe.plan_web = true,
            "--plan-approval" => pipe.plan_approval = true,
            "--approve-plan" => opts.approve_plan = true,
            "--require-other-vendor" => pipe.require_other_vendor = true,
            "--plan-json" => plan_json = Some(PathBuf::from(v())),
            "--decide" => opts.decide = Some(parse_decide(&v()).unwrap_or_else(|e| exit2(e))),
            "--pick" => opts.pick = Some(v().parse().ok().filter(|n| (1..=2).contains(n)).unwrap_or_else(|| exit2("--pick needs a lane: 1 (A) or 2 (B)"))),
            "--force" => opts.force = true,
            "--confirm-taint" => opts.confirm_taint = true,
            "--wrong-sha-first" => opts.wrong_sha_first = true,
            "--try-apply-first" => opts.try_apply_first = true,
            "--exit-on-stage" => opts.exit_on_stage = Some(parse_kind(&v()).unwrap_or_else(|e| exit2(e))),
            "--resume" => resume = true,
            "--effort" => controls.effort = Some(parse_effort(&v()).unwrap_or_else(|e| exit2(e))),
            "--thinking" => {
                controls.thinking = Some(match v().as_str() {
                    "adaptive" => Thinking::Adaptive,
                    "off" => Thinking::Off,
                    other => exit2(format!("--thinking must be adaptive or off, not {other}")),
                })
            }
            "--fast" => controls.fast = true,
            "--ultracode" => controls.ultracode = true,
            "--role-max-effort" => role_flags.max_effort = Some(parse_effort(&v()).unwrap_or_else(|e| exit2(e))),
            "--role-default-effort" => role_flags.default_effort = Some(parse_effort(&v()).unwrap_or_else(|e| exit2(e))),
            "--role-no-fast" => role_flags.no_fast = true,
            "--role-no-ultracode" => role_flags.no_ultracode = true,
            "--role-max-agents" => role_flags.max_agents = Some(v().parse().unwrap_or_else(|_| exit2("--role-max-agents needs a number"))),
            "--third-party" => third_party = true,
            "--provider-models" => pf.models = list(&v()),
            "--provider-efforts" => pf.efforts = Some(parse_levels(&v()).unwrap_or_else(|e| exit2(e))),
            "--provider-price" => pf.price = Some(parse_price(&v()).unwrap_or_else(|e| exit2(e))),
            "--provider-window" => pf.window = Some(v().parse().unwrap_or_else(|_| exit2("--provider-window needs a number"))),
            "--provider-no-thinking" => pf.no_thinking = true,
            "--provider-ultracode" => pf.ultracode = true,
            "--script" => script = Some(parse_script(&v()).unwrap_or_else(|e| exit2(e))),
            "--answer" => answering.answer = Some(v()),
            "--answer-notes" => answering.answer_notes = Some(v()),
            "--remember" => answering.remember = true,
            "--hold-match" => answering.hold_match = Some(v()),
            "--turn-checks" => turn_checks = Some(list(&v())),
            "--evidence-rules" => evidence_rules = Some(PathBuf::from(v())),
            // Read by the core at its start, in debug builds only (docs/anti-laziness-spec.md §6.4).
            "--evidence-off" => std::env::set_var("ADE_EVIDENCE_OFF", v()),
            "--scaffold" => scaffold = true,
            "--ledger-seed" => ledger_seed = Some(PathBuf::from(v())),
            "--dismiss" => opts.dismiss = Some(parse_dismiss(&v()).unwrap_or_else(|e| exit2(e))),
            other => exit2(format!("unknown argument {other}")),
        }
    }
    opts.approve = approve;
    opts.attended = pipe.attended;
    pipe.scaffold = scaffold;
    pipe.runtime = runtime.clone().map(|id| ade_core::runtimes::Choice { id, auth });
    if let Some(file) = &evidence_rules {
        // The data folder's override, as the rules page would write it (§2.1).
        std::fs::create_dir_all(&data).unwrap_or_else(|e| exit2(format!("data: {e}")));
        std::fs::copy(file, data.join(ade_core::evidence::RULES_FILE)).unwrap_or_else(|e| exit2(format!("--evidence-rules: {e}")));
    }
    if let Some(file) = &ledger_seed {
        // Units recorded before this run (§6.3 run 14), each line read as the ledger reads it: a line that is no unit is an
        // error of the seed, not a line to skip.
        let text = std::fs::read_to_string(file).unwrap_or_else(|e| exit2(format!("--ledger-seed: {e}")));
        let max = ade_core::evidence::Rules::builtin().limits.ledger_max_lines;
        for (i, line) in text.lines().filter(|l| !l.trim().is_empty()).enumerate() {
            let unit: ade_core::evidence::Unit = serde_json::from_str(line).unwrap_or_else(|e| exit2(format!("--ledger-seed line {}: {e}", i + 1)));
            ade_core::ledger::append(&data, &unit, max).unwrap_or_else(|e| exit2(format!("--ledger-seed: {e}")));
        }
    }
    let (tx, rx) = mpsc::channel::<UiEvent>();
    let openai = protocol == "openai";
    let anthropic_base_url = if openai { None } else { upstream.clone() };
    let core = Core::start(CoreConfig { data_dir: data, node, adapters_dir: adapters, anthropic_base_url, worktrees_dir: worktrees, data_dir_override: None }, Arc::new(move |e| { let _ = tx.send(e); }))
        .unwrap_or_else(|e| { eprintln!("core: {e}"); std::process::exit(1) });
    let mut provider_id = None;
    if openai || third_party {
        // A service of the user's own, at --upstream: OpenAI-format, or (--third-party) an
        // Anthropic-format one that is not Anthropic.
        let url = upstream.clone().unwrap_or_else(|| exit2("--protocol openai and --third-party need --upstream"));
        let local = url.starts_with("http://");
        let (id, name, protocol, auth) = if openai {
            ("headless-openai", "OpenAI-compatible (headless)", Protocol::Openai, Auth::Bearer)
        } else {
            ("headless-third", "Third party (headless)", Protocol::Anthropic, Auth::XApiKey)
        };
        let p = core.save_provider(Provider {
            id: id.into(), name: name.into(), protocol, base_url: url, auth, models: pf.models(&model), fast_model: None, local,
            max_completion_tokens: false, wire: pf.wire(),
        }).unwrap_or_else(|e| exit2(format!("provider: {e}")));
        provider_id = Some(p.provider.id);
    }
    if role_flags.any() {
        // As the user would: a role of their own, copied from the one named, with these limits.
        let base = role.clone().unwrap_or_else(|| "implementer".into());
        let mut r = core.list_roles().into_iter().find(|r| r.id == base).unwrap_or_else(|| exit2(format!("no role {base}")));
        r.id = HEADLESS_ROLE.into();
        r.name = "headless".into();
        r.max_effort = role_flags.max_effort.or(r.max_effort);
        r.default_effort = role_flags.default_effort.or(r.default_effort);
        r.fast &= !role_flags.no_fast;
        r.ultracode &= !role_flags.no_ultracode;
        r.max_agents = role_flags.max_agents.unwrap_or(r.max_agents);
        core.save_role(r).unwrap_or_else(|e| exit2(format!("role: {e}")));
        role = Some(HEADLESS_ROLE.into());
    }
    if let Some(var) = key_env {
        let key = std::env::var(&var).unwrap_or_else(|_| exit2(format!("{var} is not set")));
        core.set_provider_key(provider_id.as_deref().unwrap_or("anthropic"), &key).unwrap_or_else(|e| exit2(format!("api key: {e}")));
    }
    if let Some(url) = review_upstream {
        // A second vendor for the reviewer (spec §10); it stays registered in this data dir.
        let protocol = match review_protocol.as_str() {
            "openai" => Protocol::Openai,
            "anthropic" => Protocol::Anthropic,
            other => exit2(format!("--review-protocol must be anthropic or openai, not {other}")),
        };
        let local = url.starts_with("http://");
        core.save_provider(Provider {
            id: "headless-review".into(), name: "Review service (headless)".into(), protocol,
            base_url: url, auth: if protocol == Protocol::Openai { Auth::Bearer } else { Auth::XApiKey },
            models: review_model.iter().cloned().collect(), fast_model: None, local, max_completion_tokens: false, wire: Default::default(),
        }).unwrap_or_else(|e| exit2(format!("review provider: {e}")));
        if let Some(var) = review_key_env {
            let key = std::env::var(&var).unwrap_or_else(|_| exit2(format!("{var} is not set")));
            core.set_provider_key("headless-review", &key).unwrap_or_else(|e| exit2(format!("review api key: {e}")));
        }
    }
    if let Some(id) = &provider_id {
        match core.provider_models(id) {
            Ok(m) => eprintln!("[headless] models: {}", m.join(",")),
            Err(e) => eprintln!("[headless] models error: {e}"),
        }
    }
    let status = core.status();
    eprintln!("[headless] gateway 127.0.0.1:{} api_key_set={} audit_entries={}", status.gateway_port, status.api_key_set, status.audit_entries);
    if resume {
        // Only what a restart interrupted; the project and plan stay as they are.
        run_pipeline(&core, &rx, None, &opts);
        finish(&core);
        return;
    }
    let project = core.list_projects().into_iter().find(|p| p.root == std::fs::canonicalize(&worktree).map(|r| ade_core::manifest::strip_verbatim(&r)).unwrap_or_default());
    let project = match project {
        Some(p) if checks.is_empty() && setup.is_none() && turn_checks.is_none() => p,
        found => {
            let (id, old_checks, old_setup, old_turn) = found.map(|p| (p.id, p.checks, p.setup, p.turn_checks)).unwrap_or_default();
            let checks = if checks.is_empty() { old_checks } else { checks };
            core.save_project(Project {
                id, name: "headless".into(), root: worktree.clone().into(), created_ms: 0, checks, setup: setup.or(old_setup), runtime: None,
                turn_checks: turn_checks.or(old_turn), stop_gate: Default::default(), gate_budget_s: None,
            })
            .unwrap_or_else(|e| exit2(format!("project: {e}")))
        }
    };
    for text in memories {
        core.save_memory(MemoryInput { id: None, project: Some(project.id.clone()), kind: Kind::Fact, text, no_third_party: false })
            .unwrap_or_else(|e| exit2(format!("memory: {e}")));
    }
    if let Some(file) = plan_json {
        // As the user would: their own plan, saved through the same validation as the UI's.
        let text = std::fs::read_to_string(&file).unwrap_or_else(|e| exit2(format!("plan json: {e}")));
        let plan: Plan = serde_json::from_str(&text).unwrap_or_else(|e| exit2(format!("plan json: {e}")));
        let st = core.save_plan(&project.id, Some(plan)).unwrap_or_else(|e| exit2(format!("save plan: {e}")));
        println!("{}", serde_json::json!({ "headless": "plan_saved", "state": st }));
    }
    if accept_plan {
        // As the user would: accept the proposal that is pending now.
        let pending = core.list_plans().into_iter().find(|p| p.project == project.id).and_then(|p| p.proposal).map(|p| p.id).unwrap_or_default();
        let st = core.decide_plan(&project.id, &pending, true, None, false).unwrap_or_else(|e| exit2(format!("accept plan: {e}")));
        println!("{}", serde_json::json!({ "headless": "plan_accepted", "state": st }));
    }
    let item = item_title.map(|title| {
        let st = core.list_plans().into_iter().find(|p| p.project == project.id);
        st.and_then(|s| s.plan).and_then(|p| p.phases.into_iter().flat_map(|x| x.items).find(|i| i.title == title)).map(|i| i.id)
            .unwrap_or_else(|| exit2(format!("no work item titled {title}")))
    });
    if pipeline {
        let budget = if budget_given { budget.unwrap_or(f64::NAN) } else { 5.0 };
        let req = pipe.new_run(&project.id, item, &prompt, provider_id, model, budget, allow);
        run_pipeline(&core, &rx, Some(req), &opts);
    } else if !no_task {
        answering.approve = approve;
        run_task(&core, &rx, NewTask {
            name: "headless".into(), project: Some(project.id.clone()), worktree, role, item, prompt, allow_hosts: allow, provider: provider_id, model,
            auto_edit: true, allow_web: false, max_spend_usd: budget, max_turns: Some(20), controls, runtime, auth, scaffold,
        }, &answering, script);
    }
    if gate {
        let st = core.list_plans().into_iter().find(|p| p.project == project.id).and_then(|s| s.plan);
        let phase = st.and_then(|p| p.active().map(|x| x.id.clone())).unwrap_or_else(|| exit2("no active phase"));
        core.run_gate(&project.id, &phase).unwrap_or_else(|e| exit2(format!("run gate: {e}")));
        for ev in rx.iter() {
            println!("{}", serde_json::to_string(&ev).unwrap_or_default());
            if matches!(&ev, UiEvent::GateProgress { check: None, .. }) {
                break;
            }
        }
        if pass_gate {
            match core.pass_gate(&project.id, &phase, false) {
                Ok(st) => println!("{}", serde_json::json!({ "headless": "gate_passed", "state": st })),
                Err(e) => println!("{}", serde_json::json!({ "headless": "gate_refused", "error": e })),
            }
        }
    }
    finish(&core);
}

fn finish(core: &Arc<Core>) {
    let report = core.verify_audit().unwrap();
    eprintln!("[headless] audit verify: ok={} entries={} head={}", report.ok, report.entries, &report.head[..16]);
}

/// A background command starting (what `wait=subtask` and `stop-sub=first` look at).
fn background_command(event: &serde_json::Value) -> bool {
    event["kind"] == "subtask" && event["state"] == "started" && event["type"] == "local_bash" && event["background"] != false
}

/// Whether `ev` is what a waiting script step waits for; `held`: the driver has just left an
/// approval unanswered (`--hold-match`).
fn satisfies(step: &Step, ev: &UiEvent, held: bool) -> bool {
    match (step, ev) {
        (Step::WaitResult, UiEvent::Agent { event, .. }) => event["kind"] == "result",
        (Step::WaitText(s), UiEvent::Agent { event, .. }) => event["kind"] == "text" && event["text"].as_str().is_some_and(|t| t.contains(s.as_str())),
        (Step::WaitSubtask, UiEvent::Agent { event, .. }) => background_command(event),
        (Step::WaitQuestion, UiEvent::Question { .. }) => true,
        (Step::WaitHeld, UiEvent::Permission { .. }) => held,
        (Step::WaitPush, UiEvent::Evidence { verdict, .. }) => verdict.decision == ade_core::evidence::StopDecision::Push || verdict.after_push,
        (Step::WaitEvidence, UiEvent::Evidence { .. }) => true,
        _ => false,
    }
}

/// One mid-task control of the script, printed either way.
fn control(core: &Arc<Core>, task: &str, step: &Step, background: &[String]) {
    let (op, r) = match step {
        Step::Effort(e) => ("effort", core.set_task_effort(task, *e).map(|_| ())),
        Step::Fast(on) => ("fast", core.set_task_fast(task, *on).map(|_| ())),
        Step::Ultracode(on) => ("ultracode", core.set_task_ultracode(task, *on).map(|_| ())),
        Step::Model(m) => ("model", core.set_task_model(task, m).map(|_| ())),
        Step::Interrupt => ("interrupt", core.interrupt_task(task)),
        Step::StopSub => ("stop_subtask", core.stop_subtask(task, background.first().map_or("", String::as_str))),
        Step::Context => ("context", core.refresh_context(task)),
        Step::Release => ("release", core.release_push(task)),
        Step::Skip => ("skip", core.skip_stop_checks(task)),
        Step::CheckNow => ("check_now", core.evidence_check_now(task)),
        Step::CheckProject => {
            let project = core.list_tasks().into_iter().find(|t| t.id == task).and_then(|t| t.project).unwrap_or_default();
            ("check_project", core.evidence_check_project(&project))
        }
        Step::Reject(note) => ("reject", core.send_evidence_back(task, Some(note), true)),
        Step::Pin { runtime, provider, model, pin } => ("pin", core.set_model_strictness(runtime, provider, model, *pin)),
        Step::Dismiss(hit, reason) => {
            let last = core.list_tasks().into_iter().find(|t| t.id == task).and_then(|t| t.evidence);
            let id = if hit == "first" { last.and_then(|v| v.hits.first().map(|h| h.id.clone())).unwrap_or_default() } else { hit.clone() };
            ("dismiss", core.dismiss_evidence("task", task, ade_core::DismissTarget::Hit(id), *reason))
        }
        _ => return,
    };
    println!("{}", serde_json::json!({ "headless": "control", "op": op, "ok": r.is_ok(), "error": r.err() }));
}

/// Runs one task. Without a script it is stopped at its first result; with one, the steps run in
/// order and the task is stopped after the last (or when a step waits too long).
fn run_task(core: &Arc<Core>, rx: &mpsc::Receiver<UiEvent>, req: NewTask, answering: &Answering, script: Option<Vec<Step>>) {
    let again = req.clone();
    // A script's leading check-project and pin= steps run before the task starts: the folder's checks (its baselines,
    // §4.5) and the level its model starts with (§4.9).
    let mut script = script;
    while let Some(first) = script.as_mut().filter(|s| matches!(s.first(), Some(Step::CheckProject | Step::Pin { .. }))).map(|s| s.remove(0)) {
        let (op, r) = match first {
            Step::Pin { runtime, provider, model, pin } => ("pin", core.set_model_strictness(&runtime, &provider, &model, pin)),
            _ => ("check_project", core.evidence_check_project(req.project.as_deref().unwrap_or_default())),
        };
        println!("{}", serde_json::json!({ "headless": "control", "op": op, "ok": r.is_ok(), "error": r.err(), "before_task": true }));
    }
    let info = match core.create_task(req) {
        Ok(i) => i,
        Err(e) => {
            // Printed as an event so tests can check refusals.
            println!("{}", serde_json::json!({ "headless": "create_refused", "error": e }));
            eprintln!("create_task: {e}");
            return;
        }
    };
    let task = info.id.clone();
    eprintln!("[headless] task {task} started");
    // `deny`: the next approval (whose input holds the text) is denied; `also`: the other tasks on the folder, stopped
    // with this one.
    let mut deny_next: Option<String> = None;
    let mut others: Vec<String> = Vec::new();
    let scripted = script.is_some();
    let mut steps: VecDeque<Step> = script.unwrap_or_default().into();
    // The step waiting for an event, and when it began.
    let mut waiting: Option<(Step, Instant)> = None;
    let mut stopped = false;
    // The task's live background commands, oldest first (`stop-sub=first`).
    let mut background: Vec<String> = Vec::new();
    loop {
        // The steps that do not wait run at once.
        while waiting.is_none() && !stopped {
            match steps.pop_front() {
                Some(Step::Say(text)) => {
                    if let Err(e) = core.send_message(&task, &text) {
                        println!("{}", serde_json::json!({ "headless": "say_refused", "error": e }));
                    }
                }
                Some(step @ (Step::Effort(_) | Step::Fast(_) | Step::Ultracode(_) | Step::Model(_) | Step::Interrupt | Step::StopSub | Step::Context)) => {
                    control(core, &task, &step, &background);
                }
                Some(step @ (Step::Release | Step::Skip | Step::CheckNow | Step::CheckProject | Step::Reject(_) | Step::Dismiss(..) | Step::Pin { .. })) => {
                    control(core, &task, &step, &background);
                }
                Some(Step::Deny(m)) => deny_next = Some(m),
                Some(Step::Also(text)) => match core.create_task(NewTask { prompt: text, ..again.clone() }) {
                    Ok(i) => {
                        println!("{}", serde_json::json!({ "headless": "also_started", "task": i.id }));
                        others.push(i.id);
                    }
                    Err(e) => println!("{}", serde_json::json!({ "headless": "also_refused", "error": e })),
                },
                Some(Step::Info) => {
                    let info = core.list_tasks().into_iter().find(|t| t.id == task);
                    println!("{}", serde_json::json!({ "headless": "task_info", "info": info }));
                }
                Some(Step::Caps(model)) => {
                    let provider = core.list_tasks().into_iter().find(|t| t.id == task).map(|t| t.provider).unwrap_or_default();
                    match core.model_caps(&provider, &model) {
                        Ok(caps) => println!("{}", serde_json::json!({ "headless": "model_caps", "model": model, "caps": caps })),
                        Err(e) => println!("{}", serde_json::json!({ "headless": "model_caps", "model": model, "error": e })),
                    }
                }
                Some(step) => waiting = Some((step, Instant::now())),
                None if scripted => {
                    stopped = true;
                    let _ = core.stop_task(&task);
                }
                None => break,
            }
        }
        let wait = match &waiting {
            Some((Step::WaitMs(ms), at)) => Duration::from_millis(*ms).saturating_sub(at.elapsed()),
            Some((_, at)) => SCRIPT_WAIT.saturating_sub(at.elapsed()),
            None => SCRIPT_WAIT,
        };
        let ev = match rx.recv_timeout(wait) {
            Ok(ev) => ev,
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                match waiting.take() {
                    Some((Step::WaitMs(_), _)) => {}
                    Some((step, _)) => {
                        println!("{}", serde_json::json!({ "headless": "script_timeout", "step": format!("{step:?}") }));
                        steps.clear();
                        stopped = true;
                        let _ = core.stop_task(&task);
                    }
                    None => {}
                }
                continue;
            }
        };
        println!("{}", serde_json::to_string(&ev).unwrap_or_default());
        // An approval the flags say to leave unanswered (the user is away).
        let held = matches!(&ev, UiEvent::Permission { input, .. } if answering.hold_match.as_deref().is_some_and(|m| input.to_string().contains(m)));
        // A wait is the script's own task's: another task on the folder (`also`) satisfies none.
        let mine = match &ev {
            UiEvent::Agent { task_id, .. } | UiEvent::Evidence { task_id, .. } => *task_id == task,
            _ => true,
        };
        if mine && waiting.as_ref().is_some_and(|(step, _)| satisfies(step, &ev, held)) {
            waiting = None;
        }
        match &ev {
            UiEvent::Permission { request_id, .. } if held => {
                println!("{}", serde_json::json!({ "headless": "held", "request_id": request_id }));
            }
            UiEvent::Permission { task_id, request_id, offer, input, .. } => {
                let denied = deny_next.as_deref().is_some_and(|m| input.to_string().contains(m));
                if denied {
                    deny_next = None;
                }
                let allow = answering.approve && !denied;
                let remember = answering.remember && allow && offer.is_some();
                let _ = core.respond_permission_with(task_id, request_id, allow, remember);
            }
            UiEvent::Question { task_id, request_id, questions, .. } => {
                let r = match &answering.answer {
                    Some(label) => core.answer_question(task_id, request_id, answers_for(questions, label, answering.answer_notes.as_deref())),
                    None => core.decline_question(task_id, request_id),
                };
                if let Err(e) = r {
                    println!("{}", serde_json::json!({ "headless": "question_refused", "error": e }));
                }
            }
            UiEvent::Agent { event, .. } if background_command(event) => {
                background.extend(event["id"].as_str().map(str::to_string));
            }
            UiEvent::Agent { event, .. } if event["kind"] == "subtask" && event["state"] == "ended" => {
                background.retain(|id| event["id"] != id.as_str());
            }
            // One prompt per run: stop after the first turn's result.
            UiEvent::Agent { task_id, event } if event["kind"] == "result" && !scripted && !stopped => {
                stopped = true;
                let _ = core.stop_task(task_id);
            }
            UiEvent::TaskState { task_id, state, .. } if *task_id == task && matches!(state.as_str(), "ended" | "failed" | "stopped") => break,
            _ => {}
        }
    }
    // The other tasks of `also` end with this one.
    for o in &others {
        let _ = core.stop_task(o);
    }
    let end = Instant::now() + SCRIPT_WAIT;
    let mut open: HashSet<String> = others.into_iter().collect();
    while !open.is_empty() && Instant::now() < end {
        if let Ok(ev) = rx.recv_timeout(Duration::from_millis(200)) {
            println!("{}", serde_json::to_string(&ev).unwrap_or_default());
            if let UiEvent::TaskState { task_id, state, .. } = &ev {
                if matches!(state.as_str(), "ended" | "failed" | "stopped") {
                    open.remove(task_id);
                }
            }
        }
    }
}

/// One user action, printed either way. Returns the run after it, or None when refused.
fn act(core: &Arc<Core>, run_id: &str, action: RunAction) -> Option<Run> {
    let name = action.name();
    match core.run_action(run_id, action) {
        Ok(r) => {
            println!("{}", serde_json::json!({ "headless": "run_action", "run": run_id, "action": name, "state": r.state.name() }));
            Some(r)
        }
        Err(e) => {
            println!("{}", serde_json::json!({ "headless": "run_action_refused", "run": run_id, "action": name, "error": e }));
            None
        }
    }
}

/// The decision sequence for a run waiting for one: the optional probes that must be refused,
/// then the decision. `ack` is every flagged path, as a user who looked at each would give it.
fn decide(core: &Arc<Core>, run: &Run, opts: &PipeOpts) -> Option<Run> {
    let decide = opts.decide.as_ref()?;
    let sha = run.patch.as_ref().map(|p| p.sha256.clone()).unwrap_or_default();
    let mut ack: Vec<String> = run.patch.as_ref().map(|p| p.flags.iter().map(|f| f.path.clone()).collect()).unwrap_or_default();
    ack.dedup();
    let apply = |patch_sha256: String, force: bool, confirm_taint: bool| RunAction::Apply { patch_sha256, force, confirm_taint, ack: ack.clone() };
    if opts.wrong_sha_first {
        let wrong = if sha.starts_with('0') { "f" } else { "0" }.repeat(64);
        act(core, &run.id, apply(wrong, opts.force, opts.confirm_taint));
    }
    if opts.try_apply_first {
        act(core, &run.id, apply(sha.clone(), false, false));
    }
    let action = match decide {
        Decide::Apply => apply(sha, opts.force, opts.confirm_taint),
        Decide::Keep => RunAction::Keep,
        Decide::Discard => RunAction::Discard,
        Decide::Rework(note) => RunAction::Rework { note: note.clone(), attended: opts.attended, extra_usd: None },
    };
    act(core, &run.id, action)
}

/// The run will still move: it works, or it waits for a plan approval the flags give.
fn working(r: &Run, opts: &PipeOpts, plan_done: &HashSet<String>) -> bool {
    match &r.state {
        RunState::Closed | RunState::AwaitingDecision => false,
        RunState::NeedsYou { why: Why::PlanApproval, .. } => opts.approve_plan && !plan_done.contains(&r.id),
        RunState::NeedsYou { .. } => false,
        _ => true,
    }
}

/// Nothing more will happen to this run unless someone acts, and the flags do not say how.
fn settled(r: &Run, opts: &PipeOpts, decided: &HashSet<String>, plan_done: &HashSet<String>) -> bool {
    match &r.state {
        RunState::AwaitingDecision => opts.decide.is_none() || decided.contains(&r.id),
        _ => !working(r, opts, plan_done),
    }
}

/// The lane `--pick` names (1-based, A by default) in a group where no lane works any more:
/// Ok when it waits for the decision; Err(its state) when it does not. Never another lane: a
/// user who picked B did not ask for A.
fn pick_lane(lanes: &[Run], pick: Option<usize>) -> Result<&Run, String> {
    let want = pick.unwrap_or(1).saturating_sub(1);
    match lanes.iter().find(|r| r.lane as usize == want) {
        Some(r) if r.state == RunState::AwaitingDecision => Ok(r),
        Some(r) => Err(r.state.name().to_string()),
        None => Err("missing".into()),
    }
}

/// Drives the runs of this invocation (a new one, or with `req` None every interrupted one)
/// until each is closed or waits for something the flags do not cover, or 300 s pass.
fn run_pipeline(core: &Arc<Core>, rx: &mpsc::Receiver<UiEvent>, req: Option<NewRun>, opts: &PipeOpts) {
    let mut states: HashMap<String, Run> = HashMap::new();
    match req {
        Some(req) => match core.start_run(req) {
            Ok(runs) => {
                for r in runs {
                    eprintln!("[headless] run {} started", r.id);
                    states.insert(r.id.clone(), r);
                }
            }
            Err(e) => {
                println!("{}", serde_json::json!({ "headless": "run_refused", "error": e }));
                eprintln!("start_run: {e}");
                return;
            }
        },
        None => {
            // Start-up events (the restart marking runs interrupted) are older than the resume
            // below: out of the way first, so they cannot overwrite its state.
            while let Ok(ev) = rx.try_recv() {
                println!("{}", serde_json::to_string(&ev).unwrap_or_default());
            }
            for r in core.list_runs() {
                if matches!(r.state, RunState::NeedsYou { why: Why::Interrupted, .. }) {
                    eprintln!("[headless] resuming run {}", r.id);
                    let after = act(core, &r.id, RunAction::Resume { extra_usd: None }).unwrap_or(r);
                    states.insert(after.id.clone(), after);
                }
            }
            // Best-of-2: a resumed lane's group is decided as a whole, with its other lane.
            let groups: HashSet<String> = states.values().filter_map(|r| r.group.clone()).collect();
            for r in core.list_runs() {
                if r.group.as_ref().is_some_and(|g| groups.contains(g)) && !states.contains_key(&r.id) {
                    states.insert(r.id.clone(), r);
                }
            }
            if states.is_empty() {
                println!("{}", serde_json::json!({ "headless": "nothing_to_resume" }));
                return;
            }
        }
    }
    let (mut decided, mut plan_done, mut handoffs) = (HashSet::new(), HashSet::new(), HashSet::new());
    let deadline = Instant::now() + Duration::from_secs(300);
    // After the last run settles: a closed run's handoff is written by an effect that runs after
    // its Closed event, so wait for it (briefly) instead of cutting it off.
    let mut grace: Option<Instant> = None;
    loop {
        // Judge only the newest state: everything already queued is handled first (an action's
        // own result can be newer than the events still waiting in the queue).
        let ev = match rx.try_recv() {
            Ok(ev) => ev,
            Err(mpsc::TryRecvError::Disconnected) => break,
            Err(mpsc::TryRecvError::Empty) => {
                if !states.values().all(|r| settled(r, opts, &decided, &plan_done)) {
                    grace = None;
                } else if grace.is_none() {
                    grace = Some(Instant::now() + Duration::from_secs(15));
                }
                if grace.is_some() && states.values().all(|r| r.state != RunState::Closed || r.attempts.is_empty() || handoffs.contains(&r.id)) {
                    break;
                }
                let until = grace.map_or(deadline, |g| g.min(deadline));
                let left = until.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    if grace.is_none() {
                        println!("{}", serde_json::json!({ "headless": "timeout" }));
                    }
                    break;
                }
                match rx.recv_timeout(left) {
                    Ok(ev) => ev,
                    Err(mpsc::RecvTimeoutError::Timeout) => continue,
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
        };
        println!("{}", serde_json::to_string(&ev).unwrap_or_default());
        match &ev {
            UiEvent::Memory { memory } => {
                if let Some(run) = memory.handoff.as_ref().and_then(|h| h.run.as_deref()) {
                    handoffs.insert(run.to_string());
                }
            }
            UiEvent::Permission { task_id, request_id, .. } => {
                let _ = core.respond_permission(task_id, request_id, opts.approve);
            }
            UiEvent::Agent { task_id, event } if event["kind"] == "session" => {
                if let Some(kind) = opts.exit_on_stage {
                    if core.list_tasks().iter().any(|t| &t.id == task_id && t.stage.as_ref().is_some_and(|s| s.kind == kind)) {
                        // A crash, as far as the core can tell: no stop, no cleanup.
                        eprintln!("[headless] exiting on the {} stage's session (--exit-on-stage)", kind.name());
                        use std::io::Write;
                        let _ = std::io::stdout().flush();
                        std::process::exit(3);
                    }
                }
            }
            UiEvent::Run { run } if states.contains_key(&run.id) => {
                states.insert(run.id.clone(), (**run).clone());
                react(core, run, &mut states, opts, &mut decided, &mut plan_done);
            }
            _ => {}
        }
    }
    for r in states.values() {
        println!("{}", serde_json::json!({ "headless": "run_final", "run": r.id, "state": r.state, "grade": r.grade, "outcome": r.outcome }));
    }
}

/// Answers a run's waiting state when the flags say how.
fn react(core: &Arc<Core>, run: &Run, states: &mut HashMap<String, Run>, opts: &PipeOpts, decided: &mut HashSet<String>, plan_done: &mut HashSet<String>) {
    match &run.state {
        RunState::NeedsYou { why: Why::PlanApproval, .. } if opts.approve_plan && !plan_done.contains(&run.id) => {
            plan_done.insert(run.id.clone());
            if let Some(after) = act(core, &run.id, RunAction::ApprovePlan { steps: None }) {
                states.insert(after.id.clone(), after);
            }
        }
        RunState::AwaitingDecision if run.group.is_none() && opts.decide.is_some() && !decided.contains(&run.id) => {
            decided.insert(run.id.clone());
            // `--dismiss`: a hit of the final patch first; the run is graded again (anti-laziness-spec §3.3).
            let run = match &opts.dismiss {
                Some((hit, reason)) => {
                    let id = if hit == "first" { run.patch.iter().flat_map(|p| &p.hits).find(|h| h.mode == ade_core::evidence::Mode::Block).map(|h| h.id.clone()).unwrap_or_default() } else { hit.clone() };
                    let after = act(core, &run.id, RunAction::DismissEvidence { hit: Some(id), rule: None, reason: *reason });
                    if let Some(r) = &after {
                        println!("{}", serde_json::json!({ "headless": "dismissed", "run": r.id, "grade": r.grade, "issues": r.issues }));
                    }
                    after.unwrap_or_else(|| run.clone())
                }
                None => run.clone(),
            };
            if let Some(after) = decide(core, &run, opts) {
                states.insert(after.id.clone(), after);
            }
        }
        _ => {}
    }
    // Best-of-2: once no lane of the group works any more (any lane's event can be the last),
    // decide on the lane --pick names, or say it cannot be decided on.
    let Some(g) = &run.group else { return };
    if opts.decide.is_none() {
        return;
    }
    let lanes: Vec<Run> = states.values().filter(|r| r.group.as_ref() == Some(g)).cloned().collect();
    if lanes.iter().any(|r| decided.contains(&r.id) || working(r, opts, plan_done)) {
        return;
    }
    for r in &lanes {
        decided.insert(r.id.clone());
    }
    match pick_lane(&lanes, opts.pick) {
        Ok(target) => {
            if let Some(after) = decide(core, target, opts) {
                states.insert(after.id.clone(), after);
            }
        }
        Err(state) => println!("{}", serde_json::json!({ "headless": "pick_unavailable", "group": g, "lane": opts.pick.unwrap_or(1), "state": state })),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The test pin of Claude Code (docs/runtime-spec.md §11.7): `tests/runtimes/claude-code/<tested version>/claude.exe`.
    fn test_pin() -> PathBuf {
        let e = ade_core::runtimes::parse_entry(ade_core::runtimes::BUILTIN[0].1).unwrap();
        let p = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/runtimes")).join(&e.id).join(&e.agent.compat.tested[0].version).join("claude.exe");
        ade_core::manifest::strip_verbatim(&std::fs::canonicalize(&p).expect("the test pin of Claude Code"))
    }

    /// T7: `--worktrees` pointed at a folder that holds the user's own work. Before, the core
    /// started and its recovery removed every folder in it named like a run tree (r-notes,
    /// r-scripts); now it refuses to start with a sentence and leaves everything where it is.
    #[test]
    fn a_worktrees_folder_with_other_things_in_it_is_refused_untouched() {
        let base = std::env::temp_dir().join(format!("ade-headless-t7-{}", ade_core::random_hex(4)));
        let (data, code) = (base.join("data"), base.join("code"));
        for d in [code.join("r-notes"), code.join("r-scripts"), data.clone()] {
            std::fs::create_dir_all(d).unwrap();
        }
        std::fs::write(code.join("r-notes").join("keep.txt"), "mine\n").unwrap();
        let started = Core::start(
            CoreConfig { data_dir: data, node: "node".into(), adapters_dir: "adapters".into(), anthropic_base_url: None, worktrees_dir: Some(code.clone()), data_dir_override: None },
            Arc::new(|_| {}),
        );
        let e = started.err().expect("a core that would clean up a folder it does not own");
        assert!(e.contains("工作树文件夹") && e.contains("空文件夹"), "{e}");
        assert!(code.join("r-notes").join("keep.txt").exists() && code.join("r-scripts").exists(), "nothing in it was touched");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// An adapter that reads its stdin as the first agent host did, with node:readline, which also
    /// ends a line at U+2028 and U+2029 (and at a lone CR), and writes down what reached it. It speaks
    /// host protocol v2 (docs/host-protocol-v2.md).
    const READLINE_HOST: &str = r#"'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
let cfg = null;
const seen = { lines: 0, bad: 0, messages: [] };
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const save = () => fs.writeFileSync(path.join(__dirname, 'seen.json'), JSON.stringify(seen));
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  seen.lines++;
  let m;
  try { m = JSON.parse(line); } catch { seen.bad++; save(); return; }
  if (!cfg) {
    cfg = m;
    seen.prompt = cfg.prompt.text;
    save();
    out({ type: 'ready', protocol: { major: 2, minor: 0 }, runtime: { id: cfg.runtime.id, version: cfg.runtime.version }, caps: {} });
    out({ type: 'request', id: 'r1', kind: 'app_tool', tool_id: 'view_changes', input: {} });
    return;
  }
  seen.messages.push(m);
  save();
  if (m.type === 'stop') process.exit(0);
}).on('close', () => process.exit(0));
"#;

    /// GP-02, the core's half: whatever characters a message carries (the task's own config, a
    /// tool's answer with a file name and its content, a message from the user), it reaches a
    /// host that splits lines the way node:readline does as one whole line. Before, the config
    /// with a U+2028 in it arrived as two halves that were both dropped, and the task never
    /// started.
    #[cfg(windows)]
    #[test]
    fn messages_to_the_host_survive_any_line_reader() {
        if !std::process::Command::new("node").arg("--version").output().is_ok_and(|o| o.status.success()) {
            eprintln!("node not found: skipped");
            return;
        }
        let raw = std::env::temp_dir().join(format!("ade-headless-framing-{}", ade_core::random_hex(4)));
        // The fake is the Claude Code entry's adapter: `{adapters}/claude-code/main.ts` (docs/runtime-spec.md D.1).
        let (data, proj, adapters) = (raw.join("data"), raw.join("proj"), raw.join("adapters"));
        let host = adapters.join("claude-code");
        for d in [&data, &proj, &host] {
            std::fs::create_dir_all(d).unwrap();
        }
        let git_init = std::process::Command::new("git").args(["init", "-q"]).current_dir(&proj).output().unwrap();
        assert!(git_init.status.success());
        // A task starts only on a ready Claude Code: the test pin, as the user's choice (docs/runtime-spec.md §11.7).
        std::fs::write(data.join(ade_core::runtimes::SETTINGS_FILE), serde_json::json!({ "runtime_paths": { "claude-code": test_pin() } }).to_string()).unwrap();
        let odd = "odd\u{2028}name\u{85}.txt";
        std::fs::write(proj.join(odd), "line\u{2028}one\u{2029}two\rthree\u{85}four\n").unwrap();
        std::fs::write(host.join("main.ts"), READLINE_HOST).unwrap();
        std::fs::write(host.join("package.json"), r#"{ "type": "commonjs" }"#).unwrap();
        let core = Core::start(
            CoreConfig { data_dir: data.clone(), node: "node".into(), adapters_dir: adapters.clone(), anthropic_base_url: Some("http://127.0.0.1:9".into()), worktrees_dir: None, data_dir_override: None },
            Arc::new(|_| {}),
        )
        .unwrap();
        let prompt = "first\u{2028}second\u{2029}third\rfourth\u{85}fifth";
        let task = core.create_task(NewTask {
            name: "framing".into(), project: None, worktree: proj.display().to_string(), role: None, item: None, prompt: prompt.into(), allow_hosts: vec![],
            provider: None, model: None, auto_edit: true, allow_web: false, max_spend_usd: Some(1.0), max_turns: Some(5), controls: Default::default(), runtime: None, auth: None,
            scaffold: false,
        }).unwrap().id;
        let seen = || -> serde_json::Value { std::fs::read(host.join("seen.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() };
        let wait_for = |what: &str, ok: &dyn Fn(&serde_json::Value) -> bool| {
            let end = Instant::now() + Duration::from_secs(60);
            loop {
                let s = seen();
                if ok(&s) {
                    return s;
                }
                assert!(Instant::now() < end, "{what}: the host saw {s}");
                std::thread::sleep(Duration::from_millis(50));
            }
        };
        let answered = |s: &serde_json::Value| s["messages"].as_array().is_some_and(|m| m.iter().any(|m| m["type"] == "reply" && m["id"] == "r1"));
        let s = wait_for("the config and the answer to view_changes", &answered);
        assert_eq!(s["prompt"], prompt, "the task's own config, whole");
        let result = s["messages"].as_array().unwrap().iter().find(|m| m["type"] == "reply" && m["id"] == "r1").unwrap().clone();
        let text = result["text"].as_str().unwrap();
        assert!(text.contains(odd) && text.contains("line\u{2028}one\u{2029}two"), "a file name and its content, whole: {text}");
        let follow = "follow\u{2028}up\u{2029}";
        core.send_message(&task, follow).unwrap();
        let s = wait_for("the user's message", &|s| s["messages"].as_array().is_some_and(|m| m.iter().any(|m| m["type"] == "user_message")));
        let message = s["messages"].as_array().unwrap().iter().find(|m| m["type"] == "user_message").unwrap().clone();
        assert_eq!(message["text"], follow);
        assert_eq!(s["bad"], 0, "no line arrived broken");
        core.stop_task(&task).unwrap();
        let end = Instant::now() + Duration::from_secs(30);
        while core.list_tasks().iter().any(|t| t.id == task && !matches!(t.state.as_str(), "ended" | "failed" | "stopped")) {
            assert!(Instant::now() < end, "the task did not end");
            std::thread::sleep(Duration::from_millis(50));
        }
        drop(core);
        let _ = std::fs::remove_dir_all(&raw);
    }

    /// `evidence-scan` (docs/anti-laziness-spec.md §4.10): every file read as added, binary files counted and left out, the
    /// rates over the code-class lines, the hits on comment lines counted.
    #[test]
    fn evidence_scan_reads_a_folder() {
        let base = std::env::temp_dir().join(format!("ade-headless-scan-{}", ade_core::random_hex(4)));
        let put = |rel: &str, bytes: &[u8]| {
            let p = base.join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, bytes).unwrap();
        };
        put("crate-1/src/lib.rs", b"pub fn a() -> u32 {\n    todo!()\n}\n// TODO: tidy\n#[cfg(test)]\nmod tests {\n    fn b() { todo!() }\n}\n");
        put("crate-1/tests/it.rs", b"fn c() { todo!() }\n");
        put("crate-1/logo.png", b"\x89PNG\r\n\x1a\n\0\0\0");
        let c = scan_corpus(&ade_core::evidence::Rules::builtin(), &base);
        assert_eq!((c.files, c.binary), (3, 1));
        // lib.rs: 8 lines, 5 of the code class (up to its test module); the test file: none.
        assert_eq!((c.lines, c.code_lines), (9, 5));
        assert_eq!(c.per_rule.get("stub.rust_todo"), Some(&(1, 0)), "the test module's and the test file's todo!() are test lines");
        assert_eq!(c.per_rule.get("todo.marker"), Some(&(1, 1)), "on a comment line");
        assert_eq!(c.hits.iter().map(|h| (h.0.as_str(), h.1.as_str(), h.2)).collect::<Vec<_>>(), [("stub.rust_todo", "crate-1/src/lib.rs", 2), ("todo.marker", "crate-1/src/lib.rs", 4)]);
        assert_eq!(c.rate(1), 100_000.0 / 5.0);
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn decide_and_stage_flags_parse() {
        assert_eq!(parse_decide("apply"), Ok(Decide::Apply));
        assert_eq!(parse_decide("keep"), Ok(Decide::Keep));
        assert_eq!(parse_decide("discard"), Ok(Decide::Discard));
        assert_eq!(parse_decide("rework:add a guard"), Ok(Decide::Rework("add a guard".into())));
        for bad in ["", "rework:", "rework:  ", "merge", "Apply"] {
            assert!(parse_decide(bad).is_err(), "{bad}");
        }
        assert_eq!(parse_stages("implement,test,review").unwrap(), [StageKind::Implement, StageKind::Test, StageKind::Review]);
        // Order as given: the core, not the driver, rejects a bad shape.
        assert_eq!(parse_stages("review,implement").unwrap(), [StageKind::Review, StageKind::Implement]);
        assert!(parse_stages("implement,deploy").is_err());
        assert_eq!(parse_kind(" review ").unwrap(), StageKind::Review);
    }

    #[test]
    fn parse_script_cases() {
        assert_eq!(
            parse_script("wait=result; say=second turn ;wait=text:phase 1 done;wait=ms:1500;info;caps=claude-sonnet-5-5;").unwrap(),
            [Step::WaitResult, Step::Say("second turn".into()), Step::WaitText("phase 1 done".into()), Step::WaitMs(1500), Step::Info, Step::Caps("claude-sonnet-5-5".into())],
        );
        assert_eq!(parse_script("say=a=b").unwrap(), [Step::Say("a=b".into())], "the text keeps its own =");
        // The mid-task controls and the waits that go with them.
        assert_eq!(
            parse_script("wait=held;interrupt;effort=low;effort=default;fast=off;ultracode=on;model=claude-sonnet-5-5;stop-sub=first;context;wait=question;wait=subtask").unwrap(),
            [
                Step::WaitHeld, Step::Interrupt, Step::Effort(Some(Effort::Low)), Step::Effort(None), Step::Fast(false), Step::Ultracode(true),
                Step::Model("claude-sonnet-5-5".into()), Step::StopSub, Step::Context, Step::WaitQuestion, Step::WaitSubtask,
            ],
        );
        // Step 6's evidence steps (docs/anti-laziness-spec.md §6.3).
        assert_eq!(
            parse_script("check-project;wait=push;wait=evidence;release;skip;check-now;deny;deny=add.test.js;reject=still wrong;also=KIT:x b=c;dismiss=first:false_alarm;dismiss=h-1:accepted").unwrap(),
            [
                Step::CheckProject, Step::WaitPush, Step::WaitEvidence, Step::Release, Step::Skip, Step::CheckNow, Step::Deny(String::new()), Step::Deny("add.test.js".into()),
                Step::Reject("still wrong".into()),
                Step::Also("KIT:x b=c".into()), Step::Dismiss("first".into(), ade_core::DismissReason::FalseAlarm), Step::Dismiss("h-1".into(), ade_core::DismissReason::Accepted),
            ],
        );
        assert_eq!(
            parse_script("pin=claude-code/anthropic/fake-weak:standard;pin=pi/p-1/org/model-x:auto").unwrap(),
            [
                Step::Pin { runtime: "claude-code".into(), provider: "anthropic".into(), model: "fake-weak".into(), pin: ade_core::evidence::Pin::Standard },
                Step::Pin { runtime: "pi".into(), provider: "p-1".into(), model: "org/model-x".into(), pin: ade_core::evidence::Pin::Auto },
            ],
        );
        for bad in ["pin=", "pin=claude-code/anthropic:strict", "pin=claude-code/anthropic/m", "pin=claude-code/anthropic/m:lax", "pin=//m:strict"] {
            assert!(parse_script(bad).is_err(), "{bad}");
        }
        for bad in ["reject=", "also=", "dismiss=first", "dismiss=first:maybe", "release=1", "check-now=x"] {
            assert!(parse_script(bad).is_err(), "{bad}");
        }
        for bad in ["say=", "wait=", "wait=text:", "wait=ms:x", "wait=forever", "info=1", "caps=", "jump", "effort=extreme", "fast=yes", "ultracode=", "model=", "interrupt=now", "stop-sub=all", "context=1"] {
            assert!(parse_script(bad).is_err(), "{bad}");
        }
        let ev = |kind: &str, text: &str| UiEvent::Agent { task_id: "t".into(), event: serde_json::json!({ "kind": kind, "text": text }) };
        assert!(satisfies(&Step::WaitResult, &ev("result", ""), false));
        assert!(!satisfies(&Step::WaitResult, &ev("text", "result"), false));
        assert!(satisfies(&Step::WaitText("phase 1".into()), &ev("text", "now phase 1 done"), false));
        assert!(!satisfies(&Step::WaitText("phase 1".into()), &ev("thinking", "phase 1"), false));
        assert!(!satisfies(&Step::WaitMs(5), &ev("result", ""), false));
        // A background command, not a foreground one; the approval the driver held.
        let sub = |background: serde_json::Value| UiEvent::Agent { task_id: "t".into(), event: serde_json::json!({ "kind": "subtask", "state": "started", "id": "b1", "type": "local_bash", "background": background }) };
        assert!(satisfies(&Step::WaitSubtask, &sub(serde_json::json!(true)), false));
        assert!(!satisfies(&Step::WaitSubtask, &sub(serde_json::json!(false)), false), "a foreground command");
        let card = UiEvent::Permission {
            task_id: "t".into(), request_id: "pr-1".into(), tool_use_id: None, tool: "Bash".into(), input: serde_json::json!({}), reason: String::new(), paths: vec![],
            diff: None, truncated: false, agent: None, offer: None, workflow: None, action: None, runtime: None, map: None, hints: None,
        };
        assert!(satisfies(&Step::WaitHeld, &card, true) && !satisfies(&Step::WaitHeld, &card, false));
        assert!(satisfies(&Step::WaitQuestion, &UiEvent::Question { task_id: "t".into(), request_id: "pr-2".into(), tool_use_id: None, questions: vec![] }, false));
    }

    /// --answer: the option of that label, else the first (the first two of a multiple-choice
    /// question); the notes on the first question only.
    #[test]
    fn answers_follow_the_flags() {
        use ade_core::controls::OptionView;
        let opt = |l: &str| OptionView { label: l.into(), description: String::new(), preview: None };
        let qs = [
            QuestionView { id: "0".into(), question: "Q-ONE: pick one?".into(), header: "Pick".into(), multi: false, options: vec![opt("A"), opt("B")] },
            QuestionView { id: "1".into(), question: "Q-TWO: pick many?".into(), header: "Many".into(), multi: true, options: vec![opt("X"), opt("Y"), opt("Z")] },
        ];
        let a = answers_for(&qs, "B", Some("NOTE-MARK-7"));
        assert_eq!(a[0], AnswerReq { id: Some("0".into()), question: "Q-ONE: pick one?".into(), labels: vec!["B".into()], other: None, notes: Some("NOTE-MARK-7".into()) });
        assert_eq!(a[1], AnswerReq { id: Some("1".into()), question: "Q-TWO: pick many?".into(), labels: vec!["X".into(), "Y".into()], other: None, notes: None });
        assert_eq!(answers_for(&qs[..1], "nope", None)[0].labels, ["A"]);
    }

    #[test]
    fn parse_provider_flags() {
        assert_eq!(parse_effort("xhigh"), Ok(Effort::Xhigh));
        assert!(parse_effort("High").is_err());
        assert_eq!(parse_levels("low, medium,high").unwrap(), [Effort::Low, Effort::Medium, Effort::High]);
        assert_eq!(parse_levels("none").unwrap(), Vec::<Effort>::new());
        assert!(parse_levels("low,ultra").is_err());
        assert_eq!(parse_price("1,2").unwrap(), Price { input: 1.0, output: 2.0, cache_read: None, cache_write: None, cache_write_1h: None });
        assert!(parse_price("1").is_err() && parse_price("a,2").is_err());
        let pf = ProviderFlags { models: vec![], efforts: Some(vec![Effort::Low]), price: Some(parse_price("1,2").unwrap()), window: Some(131_072), no_thinking: true, ultracode: true };
        let w = pf.wire();
        assert_eq!(w.effort_levels.get(ANY_MODEL), Some(&vec![Effort::Low]));
        assert_eq!(w.prices.get(ANY_MODEL).map(|p| p.output), Some(2.0));
        assert_eq!((w.context_window, w.thinking, w.ultracode), (Some(131_072), Some(false), true));
        assert_eq!(ProviderFlags::default().wire(), WireOpts::default(), "no flag: the protocol's defaults");
        assert_eq!(pf.models(&Some("kimi-k3".into())), ["kimi-k3"]);
        assert_eq!(ProviderFlags { models: list("a,b"), ..Default::default() }.models(&Some("kimi-k3".into())), ["a", "b"]);
        assert!(!RoleFlags::default().any() && RoleFlags { no_fast: true, ..Default::default() }.any());
    }

    #[test]
    fn check_flags_become_guards_and_must_pass() {
        assert_eq!(check_reqs(&[], &[]), None);
        let c = check_reqs(&list("unit, lint"), &list("lint,e2e")).unwrap();
        let got: Vec<(&str, bool)> = c.iter().map(|c| (c.id.as_str(), c.must_pass)).collect();
        assert_eq!(got, [("unit", false), ("lint", true), ("e2e", true)]);
    }

    #[test]
    fn new_run_from_flags() {
        let pipe = PipeArgs {
            stages: vec![StageKind::Plan, StageKind::Implement, StageKind::Review],
            rounds: Some(3),
            guards: vec!["unit".into()],
            plan_web: true,
            attended: true,
            lane_b_model: Some("fake-b".into()),
            ..Default::default()
        };
        let r = pipe.new_run("pj-1", Some("it".into()), "the prompt", Some("p-x".into()), Some("m-1".into()), 4.0, vec!["example.com".into()]);
        assert_eq!(r.goal, "the prompt", "--goal defaults to --prompt");
        assert_eq!(r.max_rounds, 3);
        assert!(!r.unattended && !r.plan_approval && !r.require_other_vendor);
        assert_eq!(r.item.as_deref(), Some("it"));
        // Only the implement stage gets the provider and model flags; only the plan stage the web.
        let s: Vec<(StageKind, Option<&str>, Option<&str>, bool)> = r.stages.iter().map(|s| (s.kind, s.provider.as_deref(), s.model.as_deref(), s.web)).collect();
        assert_eq!(s, [(StageKind::Plan, None, None, true), (StageKind::Implement, Some("p-x"), Some("m-1"), false), (StageKind::Review, None, None, false)]);
        assert_eq!(r.lane_b, Some(LaneReq { provider: None, model: Some("fake-b".into()), runtime: None }));
        let plain = PipeArgs { stages: vec![StageKind::Implement], goal: Some("g".into()), ..Default::default() }.new_run("pj-1", None, "p", None, None, 1.0, vec![]);
        assert_eq!((plain.goal.as_str(), plain.max_rounds, plain.unattended, plain.checks.is_none()), ("g", 2, true, true));
    }

    fn run_in(state: RunState) -> Run {
        let req = PipeArgs { stages: vec![StageKind::Implement], ..Default::default() }.new_run("pj-1", None, "g", None, None, 1.0, vec![]);
        let project = Project { id: "pj-1".into(), name: "p".into(), root: PathBuf::from(r"C:\p"), created_ms: 0, checks: vec![], setup: None, runtime: None, turn_checks: None, stop_gate: Default::default(), gate_budget_s: None };
        let spec = ade_core::pipeline::build_spec(&req, vec![], &project, &[]);
        let mut r = ade_core::pipeline::new_run("r-000001", &req, spec, None, 0, 0);
        r.state = state;
        r
    }

    #[test]
    fn waits_only_for_what_the_flags_answer() {
        let none = HashSet::new();
        let quiet = PipeOpts::default();
        let answering = PipeOpts { approve_plan: true, decide: Some(Decide::Keep), ..Default::default() };
        let plan = run_in(RunState::NeedsYou { why: Why::PlanApproval, retry: None });
        let waiting = run_in(RunState::AwaitingDecision);
        let working = run_in(RunState::Verifying { clean_room: false });
        assert!(settled(&run_in(RunState::Closed), &answering, &none, &none));
        assert!(settled(&run_in(RunState::NeedsYou { why: Why::Interrupted, retry: None }), &answering, &none, &none));
        assert!(!settled(&working, &answering, &none, &none));
        // Answered by a flag: wait for it; once answered (or without the flag) nothing more comes.
        assert!(!settled(&plan, &answering, &none, &none) && settled(&plan, &quiet, &none, &none));
        assert!(settled(&plan, &answering, &none, &HashSet::from(["r-000001".to_string()])));
        assert!(!settled(&waiting, &answering, &none, &none) && settled(&waiting, &quiet, &none, &none));
        assert!(settled(&waiting, &answering, &HashSet::from(["r-000001".to_string()]), &none));
    }

    fn lane_in(lane: u8, state: RunState) -> Run {
        let mut r = run_in(state);
        r.id = format!("r-00000{lane}");
        r.group = Some("g-0a0b".into());
        r.lane = lane;
        r
    }

    #[test]
    fn pick_decides_on_the_named_lane_only() {
        let a = lane_in(0, RunState::AwaitingDecision);
        let b = lane_in(1, RunState::AwaitingDecision);
        let lanes = [a.clone(), b.clone()];
        assert_eq!(pick_lane(&lanes, None).unwrap().id, a.id, "A by default");
        assert_eq!(pick_lane(&lanes, Some(1)).unwrap().id, a.id);
        assert_eq!(pick_lane(&lanes, Some(2)).unwrap().id, b.id);
        // B stopped for the user: picking B decides nothing, and A is not taken instead.
        let stopped = [a.clone(), lane_in(1, RunState::NeedsYou { why: Why::Interrupted, retry: None })];
        assert_eq!(pick_lane(&stopped, Some(2)).unwrap_err(), "needs_you");
        assert_eq!(pick_lane(&stopped, Some(1)).unwrap().id, a.id);
        assert_eq!(pick_lane(&[a.clone()], Some(2)).unwrap_err(), "missing");
        // A group is decided only once no lane works any more.
        let opts = PipeOpts { decide: Some(Decide::Apply), ..Default::default() };
        let none = HashSet::new();
        assert!(working(&lane_in(1, RunState::Verifying { clean_room: true }), &opts, &none));
        assert!(!working(&b, &opts, &none) && !working(&lane_in(1, RunState::Closed), &opts, &none));
        let plan = lane_in(1, RunState::NeedsYou { why: Why::PlanApproval, retry: None });
        assert!(working(&plan, &PipeOpts { approve_plan: true, ..Default::default() }, &none), "its plan is about to be approved");
        assert!(!working(&plan, &opts, &none));
    }
}
