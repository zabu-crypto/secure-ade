//! Task controls, the core's side (docs/controls-spec.md §3.3, §4; lean scope of 2026-12-23).
//!
//! A task's effort, thinking, fast mode and ultracode are chosen when it starts (controls.rs
//! `resolve`, applied by the agent host). While a plain task runs the user changes its effort, fast
//! mode, ultracode and model, interrupts it (it then holds until their next message), stops one of
//! its background tasks, asks for a context report and answers its questions. Each change goes to
//! the agent host as a `control` message, one at a time; the core's record (`ControlState`) changes
//! when the host says it was applied (ultracode off: at once, since the policy holds it). A pipeline
//! stage's controls are its run's (`task.ctl.stage_locked`). In host protocol v2 (docs/runtime-spec.md §3.4)
//! each change is a `command` with one op; a model switch that changes fast mode or the effort too is one
//! control of several commands, sent one after another.
//!
//! What the adapter reports while a task runs is turned into that record and the spend meter here: the
//! session's report (`ready.models`, `ready.applied`), its fast-mode state, the model a turn runs on, each
//! response's usage and each turn's totals.

use crate::caps::Caps;
use crate::controls::{self, AnswerReq, Busy, Charge, ControlState, Effort, ModelCaps, QuestionView};
use crate::runtimes::Mode;
use crate::manifest::Manifest;
use crate::msg::{Msg, Res};
use crate::providers::{self, ModelTable, Provider, RouteClass};
use crate::{clip, host, sha256_hex, Core, Task, UiEvent};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::sync::atomic::Ordering;
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// How long a control waits for the agent host's answer (§2.6): a flag change, stopping one
/// background task, a context report, an interrupt.
pub const CONTROL_WAIT: Duration = Duration::from_secs(15);
/// A model switch waits longer: Claude Code first sends a request of its own to the new model,
/// which it may retry (P12, B1).
pub const MODEL_WAIT: Duration = Duration::from_secs(120);
/// Characters of the agent host's error text kept in `task.ctl.failed {detail}` (§4.15).
pub const CONTROL_DETAIL_CHARS: usize = 120;
/// What a runtime's `limits` capability names when it ends a task at its turn limit itself (§2.1); else the core counts
/// the turns (§7.4).
pub const RUNTIME_TURNS: &str = "turns";
/// Background tasks a task's record keeps; the oldest goes first.
pub const SUBTASKS_KEPT: usize = 256;
/// The `offer` of an approval that may be given for the rest of the task (§3.4).
pub const OFFER_WORKFLOWS: &str = "workflows";
/// What the model is told when the user declines its question (§4.7), and when an interrupt
/// retires a call that waited for the user (§4.9).
const DECLINED: &str = "The user chose not to answer in Secure ADE. Decide yourself, continue, and say which assumption you made.";
const INTERRUPTED: &str = "Interrupted by the user in Secure ADE.";
/// What the model is told when ultracode was switched off while its workflow waited for the user.
const WORKFLOWS_OFF: &str = "Denied by Secure ADE policy: workflows are not enabled for this task; continue without the Workflow tool";

/// How long a core's controls wait for the host (tests shorten them to see a late answer).
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Waits {
    pub control: Duration,
    pub model: Duration,
}

impl Default for Waits {
    fn default() -> Self {
        Waits { control: CONTROL_WAIT, model: MODEL_WAIT }
    }
}

/// What a control's answer does to the task's record, given the host's data or its error text.
/// Run once, by whoever has the answer: the caller in time, or the core when the answer comes
/// after the wait limit.
type Done = Box<dyn FnOnce(&Core, &Task, Result<&Value, &str>) -> Res<Value> + Send>;

/// A control sent to the adapter and not answered yet, under the id of the command that waits for its answer.
pub(crate) struct Waiting {
    /// The control's own id (`ControlState.busy.id`, the audit's); its first command's too.
    control: String,
    /// The commands still to send, each after the one before it was answered ok.
    rest: VecDeque<Value>,
    /// Commands sent so far.
    step: usize,
    at: Instant,
    /// It holds the control lane (`ControlState.busy`); the interrupt has its own.
    busy: bool,
    /// The wait limit passed: the caller was told `task.ctl.no_answer`.
    late: bool,
    done: Done,
    tx: mpsc::SyncSender<Res<Value>>,
}

/// A question of the model that waits for the user (§4.7).
pub(crate) struct PendingQuestion {
    /// The adapter's id of the request the answer goes to: only there is it sent.
    host_id: String,
    tool_use_id: Option<String>,
    questions: Vec<QuestionView>,
    form: QuestionForm,
}

/// How a question reached the core, and so how its answer leaves (§3.6). A runtime whose questions are `native` asks at
/// its gate (Claude Code's `AskUserQuestion`): the `tool_call` is answered `{verdict: allow, answer}`, or denied with
/// model text. One that asks through the app's own tool (pi's `ade_ask_user`) or an elicitation sends a `question`
/// request: it is answered `{answer}`, or `{declined}` with model text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum QuestionForm {
    Gate,
    Request,
}

/// One background task as the host reported it (§4.10).
struct Subtask {
    kind: String,
    /// Background work: a foreground command or subagent is reported as a task too (R3), and is
    /// never one the user can stop from the tray.
    background: bool,
    live: bool,
}

/// The task's background tasks by the SDK's id, the oldest first.
#[derive(Default)]
pub(crate) struct Subtasks {
    order: VecDeque<String>,
    by_id: HashMap<String, Subtask>,
}

impl Subtasks {
    fn put(&mut self, id: &str, s: Subtask) {
        if self.by_id.insert(id.to_string(), s).is_none() {
            self.order.push_back(id.to_string());
        }
        while self.order.len() > SUBTASKS_KEPT {
            if let Some(old) = self.order.pop_front() {
                self.by_id.remove(&old);
            }
        }
    }

    /// A `background` event (host protocol v2, §3.5), read by `host::background_seen`.
    fn seen(&mut self, ev: &Value) {
        let Some((id, state, kind, background)) = host::background_seen(ev) else { return };
        match state.as_str() {
            "started" => self.put(&id, Subtask { kind: kind.to_string(), background: background != Some(false), live: true }),
            "ended" => {
                if let Some(s) = self.by_id.get_mut(&id) {
                    s.live = false;
                }
            }
            _ => {}
        }
    }

    /// The live background set (`background_live`): it replaces the one before. A task it names is
    /// background work, also one that started in the foreground.
    fn live(&mut self, ids: &[&str]) {
        for s in self.by_id.values_mut().filter(|s| s.background) {
            s.live = false;
        }
        for id in ids {
            match self.by_id.get_mut(*id) {
                Some(s) => {
                    s.background = true;
                    s.live = true;
                }
                None => self.put(id, Subtask { kind: "other".into(), background: true, live: true }),
            }
        }
    }

    /// The user may stop it: background work that still runs.
    fn stoppable(&self, id: &str) -> bool {
        self.by_id.get(id).is_some_and(|s| s.background && s.live)
    }

    /// The live background tasks of one kind, oldest first.
    fn live_of(&self, kind: &str) -> Vec<String> {
        self.order.iter().filter(|id| self.by_id.get(*id).is_some_and(|s| s.background && s.live && s.kind == kind)).cloned().collect()
    }
}

/// The host's error text as a message argument: cut, without control characters (plain text).
fn detail(error: &str) -> String {
    let text: String = error.chars().filter(|c| !c.is_control()).collect();
    clip(text.trim(), CONTROL_DETAIL_CHARS)
}

/// The answer as the caller gets it: the host's data, or `task.ctl.failed {detail}`.
fn answered(r: Result<&Value, &str>) -> Res<Value> {
    r.cloned().map_err(|e| crate::msg!("task.ctl.failed", detail = detail(e)))
}

/// An effort setting as the audit and `Busy.to` name it.
fn effort_id(e: Option<Effort>) -> &'static str {
    e.map_or("default", Effort::name)
}

fn on_off(on: bool) -> &'static str {
    if on { "on" } else { "off" }
}

/// Characters of the reason the model table's override file was not used, in the audit.
pub(crate) const TABLE_ERROR_CHARS: usize = 200;
/// Model rows of the session's capability report that are looked at.
const CAPS_ROWS_MAX: usize = 64;
/// What the host may say of the settings check in its capability report.
const SETTINGS_STATES: [&str; 3] = ["ok", "rejected", "unchecked"];

/// The models a task may use: its own and the provider's background model (normalized, no repeats).
pub(crate) fn task_models(p: &Provider, model: &str) -> Vec<String> {
    let mut out = vec![providers::norm_model(model).to_string()];
    let background = providers::norm_model(p.fast_model.as_deref().unwrap_or(model)).to_string();
    if !out.contains(&background) {
        out.push(background);
    }
    out
}

/// What the gateway sends an OpenAI-format provider as `reasoning_effort`: the levels it lists for
/// each model the task may use, of those the task's runtime takes (its `effort` capability, docs/runtime-spec.md
/// §10.1 item 7). Empty for every other route (the runtime itself sends the effort in Anthropic's form), and where the
/// runtime takes no effort level at all.
pub(crate) fn reasoning_levels(p: &Provider, class: RouteClass, models: &[String], table: &ModelTable, runtime: &[Effort]) -> BTreeMap<String, Vec<Effort>> {
    match class {
        RouteClass::Openai if !runtime.is_empty() => models.iter().map(|m| (m.clone(), providers::effort_levels(p, m, table).into_iter().filter(|e| runtime.contains(e)).collect())).collect(),
        _ => BTreeMap::new(),
    }
}

/// Why fast mode cannot be on for a task, the first reason that applies (the composer says the
/// same, src/controls.ts `fastWhy`). None: it can.
fn fast_why(m: &Manifest, class: RouteClass, caps: &ModelCaps, rt: &Caps, runtime: &str) -> Option<Msg> {
    if !rt.offers("fast") {
        return Some(crate::msg!("task.ctl.not_offered", op = "fast", runtime = runtime));
    }
    if !m.controls.fast_ok {
        return Some(crate::msg!("task.ctl.fast_role", role = m.role.clone().unwrap_or_default()));
    }
    if class != RouteClass::First {
        return Some(crate::msg!("task.ctl.fast_first_party"));
    }
    (!caps.fast).then(|| crate::msg!("task.ctl.fast_model"))
}

/// The record a task starts with (§4.1 step 10). A pipeline stage's controls are its run's: locked.
pub(crate) fn initial_state(m: &Manifest, caps: &ModelCaps, class: RouteClass, models: Vec<String>, rt: &Caps, runtime: &str) -> ControlState {
    let c = &m.controls;
    let why = fast_why(m, class, caps, rt, runtime);
    ControlState {
        effort: c.effort,
        max_effort: c.max_effort,
        ceiling: controls::ceiling(c.effort, caps.default_effort, c.max_effort),
        thinking: c.thinking,
        fast: c.fast,
        fast_ok: why.is_none(),
        fast_why: why,
        fast_state: None,
        ultracode: c.ultracode,
        ultracode_ok: c.ultracode,
        workflows_ok: false,
        max_agents: c.max_agents,
        model: m.model.clone(),
        models,
        paused: false,
        locked: m.stage.is_some().then(|| crate::msg!("task.ctl.stage_locked")),
        busy: None,
        seen_effort: None,
        seen_model: None,
        session_efforts: None,
    }
}

/// The task's control record as it is now.
fn record(t: &Task) -> ControlState {
    t.ctl.lock().unwrap().clone()
}


impl Core {
    /// What a model on a provider can be asked for: for the composer's controls. A runtime's own provider
    /// (`<runtime>[:<provider>]`, own-login mode) answers from that runtime's own-login probe (C4), as a task's start
    /// does; a provider the core does not have is one nothing is known about.
    pub fn model_caps(&self, provider: &str, model: &str) -> Res<ModelCaps> {
        let model = model.trim();
        if !providers::valid_model_name(model) {
            return Err(crate::msg!("task.ctl.model_invalid"));
        }
        if let Some(p) = self.providers.lock().unwrap().iter().find(|p| p.id == provider) {
            return Ok(providers::model_caps(p, model, &self.models));
        }
        let runtime = provider.split_once(crate::runtimes::OWN_PROVIDER_SEP).map_or(provider, |(r, _)| r);
        let own = self.runtimes.lock().unwrap().registry.get(runtime).is_some_and(|l| l.entry.offers(Mode::OwnLogin));
        Ok(if own { self.own_model_caps(runtime, model) } else { ModelCaps::unknown(model) })
    }

    fn controls_changed(&self, t: &Task) {
        let controls = t.ctl.lock().unwrap().clone();
        // The gateway's copy of the effort, for a request that names none (§7.1).
        self.gateway.update(&t.token, |n| n.effort = controls.effort);
        (self.ui)(UiEvent::Controls { task_id: t.id.clone(), controls, failed: None });
    }

    pub(crate) fn meter_changed(&self, t: &Task) {
        let meter = t.meter.lock().unwrap().snapshot();
        (self.ui)(UiEvent::Meter { task_id: t.id.clone(), meter });
    }

    /// One response's usage, as the adapter reports it (`usage` event, §3.5's units), charged as the task's mode says
    /// (§7.3): in gateway mode at the app's prices (the model table, or the provider's own as the task started on it); in
    /// own-login mode the agent's own cost, or tokens only. Then the limits the core enforces (§7.4): the spend limit in
    /// dollars, for every runtime; the turns, the main agent's responses, for a runtime that does not limit them itself.
    pub(crate) fn response_usage(self: &std::sync::Arc<Self>, t: &Task, u: &host::ResponseUsage) {
        let model = u.model.as_deref().unwrap_or(&t.manifest.model);
        let price = providers::price_of(&t.provider, model, &self.models);
        let factor = if u.fast { self.models.fast_price_factor } else { 1.0 };
        let charge = match t.auth {
            Mode::Gateway => Charge::App(price.as_ref(), factor),
            Mode::OwnLogin => Charge::Agent(u.cost.as_ref()),
        };
        let (changed, over, turns) = {
            let mut m = t.meter.lock().unwrap();
            let changed = m.response(&u.id, u.agent.as_deref(), model, u.fast, u.fin, u.usage, charge);
            (changed, m.over_cap(), m.main_turns())
        };
        if changed {
            self.meter_changed(t);
        }
        if over {
            self.limit_reached(t, host::TurnReason::LimitBudget);
        }
        let counted = !t.rcaps.lock().unwrap().record()["limits"].as_array().is_some_and(|l| l.iter().any(|x| x == RUNTIME_TURNS));
        if counted && t.manifest.limits.max_turns.is_some_and(|max| turns >= max) {
            self.limit_reached(t, host::TurnReason::LimitTurns);
        }
    }

    /// A limit the core enforces was reached (§7.4), the first time only: audited, said on the task, and the task ended: a
    /// plain task is stopped; a pipeline stage's run hears its turn ended at the limit, and ends it as one (`EndReason::Limit`).
    fn limit_reached(self: &std::sync::Arc<Self>, t: &Task, reason: host::TurnReason) {
        if t.limited.lock().unwrap().replace(reason).is_some() {
            return;
        }
        let snap = {
            let mut m = t.meter.lock().unwrap();
            if reason == host::TurnReason::LimitBudget {
                m.exceed();
            }
            m.snapshot()
        };
        self.meter_changed(t);
        let msg = match reason {
            host::TurnReason::LimitBudget => {
                self.log(json!({ "type": "budget_exceeded", "task_id": t.id, "usd": snap.usd, "tokens": snap.tokens, "cap_usd": snap.cap_usd, "cap_tokens": snap.cap_tokens, "requests": snap.requests, "by": "core" }));
                crate::msg!("task.notice.budget_usd", spent = snap.usd, cap = snap.cap_usd.unwrap_or_default())
            }
            _ => {
                let turns = t.manifest.limits.max_turns.unwrap_or_default();
                self.log(json!({ "type": "turns_exceeded", "task_id": t.id, "turns": turns, "requests": snap.requests, "by": "core" }));
                crate::msg!("task.notice.turns_limit", turns = turns)
            }
        };
        (self.ui)(UiEvent::Notice { task_id: t.id.clone(), msg });
        match &t.stage {
            None => {
                let _ = self.stop_task(&t.id);
            }
            Some(c) => {
                let usd = t.meter.lock().unwrap().usd();
                let _ = self.run_event(&c.run, crate::Event::TurnEnded { task: t.id.clone(), cost: usd, turns: None, is_error: true, reason, background: 0 });
            }
        }
    }

    /// A turn ended (§7.3 "At a turn's end"): where its responses' counts were not final (Claude Code), the runtime's
    /// running totals per model (`usage_total.by_model`) replace them, priced at the core's prices; else its responses
    /// are what it spent. The runtime's own dollar figure is the cross-check line only.
    pub(crate) fn turn_meter(&self, t: &Task, total: Option<&host::UsageTotal>, end: &host::TurnEnd) {
        {
            let mut m = t.meter.lock().unwrap();
            if m.all_final() {
                m.turn_final();
            } else {
                // The totals per model (`usage_total.by_model`); else the turn's totals as the task's model's.
                let by_model = match total.filter(|x| !x.by_model.is_empty()) {
                    Some(x) => x.by_model.clone(),
                    None if end.tokens.tokens() > 0 => std::collections::BTreeMap::from([(t.manifest.model.clone(), end.tokens)]),
                    None => std::collections::BTreeMap::new(),
                };
                let runtime_usd = total.and_then(|x| x.cost.as_ref()).filter(|c| c.currency == host::USD).map(|c| c.amount).or(end.cost);
                let price = |model: &str| providers::price_of(&t.provider, model, &self.models);
                m.complete(&by_model, &price, self.models.fast_price_factor, runtime_usd);
            }
        }
        self.meter_changed(t);
    }

    /// After a turn's line (§7.4, §10.1 item 6): a spend the completed turn took past the limit ends the task, as does
    /// the runtime's own budget ending the turn (`limit_budget`: Claude Code's `maxBudgetUsd`, the second line); a plain
    /// task a plan's usage limit or the runtime's sign-in ended says so.
    pub(crate) fn turn_ended(self: &std::sync::Arc<Self>, t: &Task, end: &host::TurnEnd) {
        let over = t.meter.lock().unwrap().over_cap();
        if over || end.reason == host::TurnReason::LimitBudget {
            // The runtime's own budget ends a stage's turn as a limit already: its run heard the reason.
            if t.stage.is_none() || over {
                self.limit_reached(t, host::TurnReason::LimitBudget);
            }
        }
        if t.stage.is_some() {
            return;
        }
        let notice = match end.reason {
            host::TurnReason::Quota => Some(match &end.resets_at {
                Some(r) => crate::msg!("task.notice.quota", resets = r.as_str()),
                None => crate::msg!("task.notice.quota"),
            }),
            host::TurnReason::Auth => Some(crate::msg!("task.notice.signin", runtime = t.rt.id.as_str())),
            _ => None,
        };
        if let Some(msg) = notice {
            self.log(json!({ "type": "task_turn_stopped", "task_id": t.id, "reason": end.reason }));
            (self.ui)(UiEvent::Notice { task_id: t.id.clone(), msg });
        }
    }

    /// §7.5: in own-login mode the gateway cannot refuse a held task's model requests, so when its model answers during
    /// the hold (a finished background job woke it), the core sends `interrupt` again, once per turn; a second interrupt
    /// while one is under way is harmless (§3.4).
    pub(crate) fn hold_again(&self, t: &Task) {
        if t.auth != Mode::OwnLogin || !t.ctl.lock().unwrap().paused || t.held_interrupt.swap(true, Ordering::SeqCst) {
            return;
        }
        let id = format!("c-{}", crate::random_hex(4));
        self.log(json!({ "type": "hold_interrupt", "task_id": t.id, "id": id }));
        let _ = self.send(t, host::command(&id, json!({ "op": "interrupt" })));
    }

    /// The runtime's fast-mode state changed (on, cooldown, off): shown, it decides nothing.
    pub(crate) fn fast_state(&self, t: &Task, ev: &Value) {
        let state = ev["state"].as_str().map(str::to_string);
        let changed = {
            let mut c = t.ctl.lock().unwrap();
            let changed = c.fast_state != state;
            c.fast_state = state;
            changed
        };
        if changed {
            self.controls_changed(t);
        }
    }

    /// A later turn of the session runs on the model named: kept when it is not the task's own.
    pub(crate) fn model_seen(&self, t: &Task, ev: &Value) {
        let changed = {
            let mut c = t.ctl.lock().unwrap();
            let seen = ev["model"].as_str().filter(|m| providers::norm_model(m) != providers::norm_model(&c.model)).map(str::to_string);
            let changed = c.seen_model != seen;
            c.seen_model = seen;
            changed
        };
        if changed {
            self.controls_changed(t);
        }
    }

    /// The session's report in its `ready` (§3.7): the effort levels it lists for the task's model
    /// (`models`) are shown in the dock, and whether the runtime took the task's settings (`applied`)
    /// is recorded; nothing else is kept, and nothing is decided by it. One per task.
    pub(crate) fn session_caps(&self, t: &Task, ready: &Value) {
        if t.caps_seen.swap(true, Ordering::SeqCst) {
            return;
        }
        let rows: Vec<controls::ReportedModel> = ready["models"].as_array().map(|a| a.iter().take(CAPS_ROWS_MAX).filter_map(reported_model).collect()).unwrap_or_default();
        let rows: Vec<controls::ReportedModel> = rows.into_iter().filter(|r| providers::valid_model_name(&r.value)).collect();
        // An adapter that says nothing of it did not check.
        let settings = match &ready["applied"]["controls"] {
            Value::Null => "unchecked",
            v => SETTINGS_STATES.into_iter().find(|s| v == *s).unwrap_or("other"),
        };
        t.ctl.lock().unwrap().session_efforts = reported_efforts(&rows, &t.manifest.model);
        let digest = sha256_hex(serde_json::to_string(&rows).unwrap_or_default().as_bytes());
        self.log(json!({ "type": "model_caps_reported", "task_id": t.id, "provider": t.manifest.provider, "models": rows.len(), "sha256": digest, "settings": settings }));
        if settings == "rejected" {
            // The adapter ends the task itself (`host.settings_rejected`).
            self.log(json!({ "type": "host_settings_rejected", "task_id": t.id }));
        }
        self.controls_changed(t);
    }

    /// A request the adapter withdrew (`cancel`, §3.6: its runtime gave up on the call: a stopped
    /// subagent, a turn that ended, an interrupt): its card or question can no longer be answered and
    /// is taken down; an app tool's answer is not sent. An unknown id (already retired by the
    /// interrupt, or answered) is ignored.
    pub(crate) fn request_cancelled(&self, t: &Task, host_id: &str) {
        t.app_calls.lock().unwrap().remove(host_id);
        let interrupted = t.interrupted.load(Ordering::SeqCst);
        let question = {
            let mut qs = t.questions.lock().unwrap();
            let rid = qs.iter().find(|(_, q)| q.host_id == host_id).map(|(rid, _)| rid.clone());
            rid.and_then(|rid| qs.remove(&rid).map(|q| (rid, q)))
        };
        if let Some((rid, q)) = question {
            return self.question_gone(t, &rid, q, if interrupted { "interrupt" } else { "cancelled" });
        }
        let found = {
            let mut pending = t.pending.lock().unwrap();
            let rid = pending.iter().find(|(_, p)| p.host_id == host_id).map(|(rid, _)| rid.clone());
            rid.and_then(|rid| pending.remove(&rid).map(|p| (rid, p)))
        };
        let Some((rid, p)) = found else { return };
        let reason = if interrupted { crate::msg!("task.perm.interrupted") } else { crate::msg!("task.perm.cancelled") };
        self.card_retired(t, &rid, p, &reason);
    }

    /// An approval nobody will answer any more, said so in the audit and to the window.
    fn card_retired(&self, t: &Task, rid: &str, p: crate::Pending, reason: &Msg) {
        let reason = reason.to_string();
        self.log(json!({
            "type": "tool_decision", "task_id": t.id, "tool": p.tool, "target": p.target, "decision": "cancelled", "by": "system", "input_digest": p.digest, "request_id": rid, "reason": reason,
            "runtime": p.runtime, "class": p.class, "map": p.map, "phase": "ask",
        }));
        (self.ui)(UiEvent::PermissionResolved {
            task_id: t.id.clone(), request_id: rid.to_string(), tool_use_id: p.tool_use_id, tool: p.tool, target: p.target,
            decision: "cancelled".into(), by: "system".into(), reason: Some(reason), agent: p.agent,
            action: Some(p.view), runtime: Some(p.runtime), map: Some(p.map),
        });
    }

    /// A question nobody will answer any more (`by`: interrupt, cancelled, task_end).
    fn question_gone(&self, t: &Task, rid: &str, q: PendingQuestion, by: &str) {
        self.log(json!({ "type": "question_declined", "task_id": t.id, "request_id": rid, "tool_use_id": q.tool_use_id, "by": by }));
        (self.ui)(UiEvent::QuestionResolved { task_id: t.id.clone(), request_id: rid.to_string(), tool_use_id: q.tool_use_id, outcome: "cancelled".into() });
    }

    /// Every approval (that `which` picks) and, for an interrupt, every question that waits for the
    /// user: answered no on the host's side, taken down on the window's (§4.9 step 2). Returns how
    /// many.
    fn retire_waiting(&self, t: &Task, reason: &Msg, which: impl Fn(&crate::Pending) -> bool, questions: bool, message: &str) -> u32 {
        let cards: Vec<(String, crate::Pending)> = {
            let mut pending = t.pending.lock().unwrap();
            let ids: Vec<String> = pending.iter().filter(|(_, p)| which(p)).map(|(rid, _)| rid.clone()).collect();
            ids.into_iter().filter_map(|rid| pending.remove(&rid).map(|p| (rid, p))).collect()
        };
        let qs: Vec<(String, PendingQuestion)> = if questions { t.questions.lock().unwrap().drain().collect() } else { vec![] };
        let n = (cards.len() + qs.len()) as u32;
        for (rid, p) in cards {
            self.verdict(t, &p.host_id, "deny", Some(message));
            self.card_retired(t, &rid, p, reason);
        }
        for (rid, q) in qs {
            self.question_declined(t, &q, message);
            self.question_gone(t, &rid, q, "interrupt");
        }
        n
    }

    /// A question nobody answers, told to the adapter in the form it asked in (`QuestionForm`): `message` is model text.
    fn question_declined(&self, t: &Task, q: &PendingQuestion, message: &str) {
        match q.form {
            QuestionForm::Gate => self.verdict(t, &q.host_id, "deny", Some(message)),
            QuestionForm::Request => {
                let _ = self.send(t, host::reply(&q.host_id, json!({ "declined": message })));
            }
        }
    }

    /// The questions of a task whose host has ended (`on_host_exit`), and its controls in flight:
    /// their callers are told the task ended.
    pub(crate) fn controls_ended(&self, t: &Task) {
        let qs: Vec<(String, PendingQuestion)> = t.questions.lock().unwrap().drain().collect();
        for (rid, q) in qs {
            self.question_gone(t, &rid, q, "task_end");
        }
        t.waiting.lock().unwrap().clear();
        t.ctl.lock().unwrap().busy = None;
    }

    /// A background task's event (§4.10; v2 `background`, `background_live`): the record that says which
    /// ones the user may stop.
    pub(crate) fn subtask_seen(&self, t: &Task, ev: &Value) {
        let mut s = t.subtasks.lock().unwrap();
        match ev["kind"].as_str() {
            Some("background_live") => s.live(&host::background_live(ev).iter().map(String::as_str).collect::<Vec<_>>()),
            _ => s.seen(ev),
        }
    }

    /// The marks the core puts on a turn's `result` (§3.4): `interrupted` on the turn the user's
    /// interrupt ended (its `turn_end.reason` says so; the first turn's end after it clears the mark
    /// either way); `held` on an error result during the hold that is not that turn (a turn a
    /// finished background task started, refused by the gateway).
    pub(crate) fn mark_result(&self, t: &Task, ev: &mut Value, end: &host::TurnEnd) {
        let error = end.is_error;
        let aborted = end.reason == host::TurnReason::Interrupted;
        if t.interrupted.swap(false, Ordering::SeqCst) && error && aborted {
            ev["interrupted"] = json!(true);
        } else if error && t.ctl.lock().unwrap().paused {
            ev["held"] = json!(true);
        }
    }

    /// The hold after an interrupt (§4.9): on, the policy refuses every call of the task and the
    /// gateway every model request; off, both run again.
    fn hold(&self, t: &Task, on: bool) {
        t.ctl.lock().unwrap().paused = on;
        self.gateway.update(&t.token, |n| n.paused = on);
    }

    /// The user's next message ends the hold (§4.9 step 6), before it is sent.
    pub(crate) fn resume(&self, t: &Task) {
        if !t.ctl.lock().unwrap().paused {
            return;
        }
        self.hold(t, false);
        self.log(json!({ "type": "task_resumed", "task_id": t.id }));
        self.controls_changed(t);
    }
}

/// Who interrupts a task (`interrupt_as`): the user, or the core for a loop signal (its name, §4.11).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum By {
    User,
    Loop(&'static str),
}

impl Core {
    /// A plain task whose controls can be changed now, by a control its runtime offers (its effective capabilities,
    /// caps.rs `OPS`, docs/runtime-spec.md §2.4: the core sends only the ops they offer, §3.2); otherwise why not,
    /// recorded.
    fn ctl_task(&self, task_id: &str, op: &str, to: &str) -> Res<std::sync::Arc<Task>> {
        let t = self.tasks.lock().unwrap().get(task_id).cloned().ok_or_else(|| crate::msg!("task.ctl.ended"))?;
        let locked = t.ctl.lock().unwrap().locked.clone();
        let state = t.state.lock().unwrap().clone();
        let why = match (locked, state.as_str()) {
            (Some(m), _) => m,
            // A control the runtime takes only at the start (C6) is not offered once the task runs.
            (None, "running") if t.rcaps.lock().unwrap().offers(op) && !t.rcaps.lock().unwrap().start_only(op) => return Ok(t),
            (None, "running") => crate::msg!("task.ctl.not_offered", op = op, runtime = t.rt.id.as_str()),
            (None, "starting") => crate::msg!("task.ctl.starting"),
            (None, _) => crate::msg!("task.ctl.ended"),
        };
        Err(self.refused(&t, op, to, why))
    }

    /// The effort levels a task may be set to: the model's, of those its runtime takes.
    fn effort_levels(t: &Task, caps: &ModelCaps) -> Vec<Effort> {
        let runtime = t.rcaps.lock().unwrap().controls().efforts;
        caps.efforts.iter().copied().filter(|e| runtime.contains(e)).collect()
    }

    /// A change the core refuses before anything is sent: audited, and returned.
    fn refused(&self, t: &Task, op: &str, to: &str, why: Msg) -> Msg {
        self.log(json!({ "type": "task_control_refused", "task_id": t.id, "op": op, "to": to, "reason": why.to_string() }));
        why
    }

    /// Takes the control lane for one change (§3.3 step 1): refused while another is in flight,
    /// also one whose answer is late. The change is audited before anything is widened or sent.
    /// Returns the control's id.
    fn begin(&self, t: &Task, op: &str, from: &str, to: &str) -> Res<String> {
        let id = format!("c-{}", crate::random_hex(4));
        {
            let mut c = t.ctl.lock().unwrap();
            if let Some(b) = &c.busy {
                let why = crate::msg!("task.ctl.busy", op = b.op.clone());
                drop(c);
                return Err(self.refused(t, op, to, why));
            }
            c.busy = Some(Busy { id: id.clone(), op: op.into(), to: to.into(), late: false });
        }
        self.log(json!({ "type": "task_control", "task_id": t.id, "id": id, "op": op, "from": from, "to": to, "by": "user" }));
        self.controls_changed(t);
        Ok(id)
    }

    /// Sends one control as commands (`cmds`, each `{op, …}`; v2 `command`, §3.4): the first under the
    /// control's id, each next one when the one before it was answered ok. Waits up to `wait` for the
    /// last answer, which `done` applies (§3.3 steps 2 to 4); a failed answer ends the control there.
    /// Past the limit the caller is told `task.ctl.no_answer`; a control of the lane stays in flight
    /// until the adapter answers or the task ends, and its late answer is applied then. The
    /// interrupt's own lane gives up instead.
    fn exchange(&self, t: &Task, id: String, busy: bool, mut cmds: VecDeque<Value>, wait: Duration, done: Done) -> Res<Value> {
        let (tx, rx) = mpsc::sync_channel(1);
        let first = cmds.pop_front().unwrap_or_default();
        t.waiting.lock().unwrap().insert(id.clone(), Waiting { control: id.clone(), rest: cmds, step: 1, at: Instant::now(), busy, late: false, done, tx });
        if self.send(t, host::command(&id, first)).is_err() {
            t.waiting.lock().unwrap().remove(&id);
            self.lane_free(t, &id);
            return Err(crate::msg!("task.ctl.ended"));
        }
        match rx.recv_timeout(wait) {
            Ok(r) => r,
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(crate::msg!("task.ctl.ended")),
            Err(mpsc::RecvTimeoutError::Timeout) => {
                // Still waiting (under the id of the command it waits for): late (the lane) or given up
                // (the interrupt). Gone: answered just now.
                let still = {
                    let mut w = t.waiting.lock().unwrap();
                    let wire = w.iter().find(|(_, x)| x.control == id).map(|(k, _)| k.clone());
                    if let Some(k) = &wire {
                        if busy {
                            if let Some(x) = w.get_mut(k) {
                                x.late = true;
                            }
                        } else {
                            w.remove(k);
                        }
                    }
                    wire.is_some()
                };
                if !still {
                    return rx.recv().unwrap_or_else(|_| Err(crate::msg!("task.ctl.ended")));
                }
                if busy {
                    if let Some(b) = t.ctl.lock().unwrap().busy.as_mut().filter(|b| b.id == id) {
                        b.late = true;
                    }
                    self.controls_changed(t);
                }
                Err(crate::msg!("task.ctl.no_answer"))
            }
        }
    }

    /// The lane is free again, if this control held it.
    fn lane_free(&self, t: &Task, id: &str) {
        let mut c = t.ctl.lock().unwrap();
        if c.busy.as_ref().is_some_and(|b| b.id == id) {
            c.busy = None;
        }
    }

    /// The adapter's answer to a command (`reply`, §3.7), in time or late. A control with commands
    /// still to send goes on with the next; its last answer, or a failed one, is applied, audited, and
    /// the record shown. An id the core is not waiting for is ignored.
    pub(crate) fn control_result(&self, t: &Task, v: &Value) {
        let Some(wire) = v["id"].as_str() else { return };
        let Some(mut w) = t.waiting.lock().unwrap().remove(wire) else { return };
        let ok = v["ok"] == true;
        if ok {
            if let Some(next) = w.rest.pop_front() {
                w.step += 1;
                let next_id = format!("{}-{}", w.control, w.step);
                if self.send(t, host::command(&next_id, next)).is_ok() {
                    t.waiting.lock().unwrap().insert(next_id, w);
                } else {
                    // The task ended meanwhile: its caller hears so (the answer will never come).
                    self.lane_free(t, &w.control);
                }
                return;
            }
        }
        let id = w.control.as_str();
        let error = v["error"].as_str().unwrap_or("");
        let r = (w.done)(self, t, if ok { Ok(&v["data"]) } else { Err(error) });
        // The gateway's copy of the effort follows the record the answer settled (§7.1, C3: a request that names none goes
        // out with it).
        let effort = t.ctl.lock().unwrap().effort;
        self.gateway.update(&t.token, |n| n.effort = effort);
        let mut line = json!({ "type": "task_control_result", "task_id": t.id, "id": id, "ok": ok, "ms": w.at.elapsed().as_millis() as u64, "late": w.late });
        if !ok {
            line["error_len"] = json!(error.len());
            line["error_sha256"] = json!(sha256_hex(error.as_bytes()));
        }
        self.log(line);
        if w.busy {
            self.lane_free(t, id);
            let controls = t.ctl.lock().unwrap().clone();
            (self.ui)(UiEvent::Controls { task_id: t.id.clone(), controls, failed: r.as_ref().err().cloned() });
        }
        let _ = w.tx.send(r);
    }

    /// §4.2: the task's effort, a level or the default (`None`).
    pub fn set_task_effort(&self, task_id: &str, effort: Option<Effort>) -> Res<ControlState> {
        let to = effort_id(effort);
        let t = self.ctl_task(task_id, "effort", to)?;
        let caps = t.caps.lock().unwrap().clone();
        let levels = Self::effort_levels(&t, &caps);
        let (now, cap, default) = {
            let c = t.ctl.lock().unwrap();
            (c.effort, c.max_effort, t.manifest.controls.default_effort)
        };
        let new = match (effort, cap) {
            (Some(e), Some(c)) if e > c => return Err(self.refused(&t, "effort", to, crate::msg!("task.ctl.effort_above_cap", cap = c.name()))),
            (Some(e), _) if !levels.contains(&e) => return Err(self.refused(&t, "effort", to, crate::msg!("task.ctl.effort_not_offered", effort = e.name()))),
            (Some(e), _) => Some(e),
            (None, _) => controls::resolve_effort(None, default, cap, &levels),
        };
        if new == now {
            return Ok(record(&t));
        }
        let ceiling = controls::ceiling(new, caps.default_effort, cap);
        let id = self.begin(&t, "effort", effort_id(now), effort_id(new))?;
        let done: Done = Box::new(move |_, t, r| {
            if r.is_ok() {
                let mut c = t.ctl.lock().unwrap();
                c.effort = new;
                c.ceiling = ceiling;
            }
            answered(r)
        });
        self.exchange(&t, id, true, VecDeque::from([json!({ "op": "set_effort", "effort": new })]), self.waits.lock().unwrap().control, done)?;
        Ok(record(&t))
    }

    /// §4.4: fast mode on or off.
    pub fn set_task_fast(&self, task_id: &str, on: bool) -> Res<ControlState> {
        let t = self.ctl_task(task_id, "fast", on_off(on))?;
        let (now, why) = {
            let c = t.ctl.lock().unwrap();
            (c.fast, c.fast_why.clone())
        };
        if let (true, Some(why)) = (on, why) {
            return Err(self.refused(&t, "fast", "on", why));
        }
        if on == now {
            return Ok(record(&t));
        }
        let id = self.begin(&t, "fast", on_off(now), on_off(on))?;
        let done: Done = Box::new(move |_, t, r| {
            if r.is_ok() {
                t.ctl.lock().unwrap().fast = on;
            }
            answered(r)
        });
        self.exchange(&t, id, true, VecDeque::from([json!({ "op": "set_fast", "fast": on })]), self.waits.lock().unwrap().control, done)?;
        Ok(record(&t))
    }

    /// §4.5: ultracode on or off, in a task that started with it. Off holds at once: the policy
    /// refuses workflows from that moment, a workflow approval that waits is retired, and the
    /// task's running workflows are stopped with the change. On again: the next workflow asks.
    pub fn set_task_ultracode(&self, task_id: &str, on: bool) -> Res<ControlState> {
        let t = self.ctl_task(task_id, "ultracode", on_off(on))?;
        let (ok, now) = {
            let c = t.ctl.lock().unwrap();
            (c.ultracode_ok, c.ultracode)
        };
        if !ok {
            return Err(self.refused(&t, "ultracode", on_off(on), crate::msg!("task.ctl.ultracode_start_only")));
        }
        if on == now {
            return Ok(record(&t));
        }
        let id = self.begin(&t, "ultracode", on_off(now), on_off(on))?;
        let mut stop: Vec<String> = vec![];
        if !on {
            {
                let mut c = t.ctl.lock().unwrap();
                c.ultracode = false;
                c.workflows_ok = false;
            }
            self.retire_waiting(&t, &crate::msg!("task.perm.ultracode_off"), |p| p.workflow.is_some(), false, WORKFLOWS_OFF);
            stop = t.subtasks.lock().unwrap().live_of("workflow");
        }
        let msg = json!({ "op": "set_workflows", "workflows": { "on": on, "stop": stop } });
        let done: Done = Box::new(move |_, t, r| {
            if on && r.is_ok() {
                t.ctl.lock().unwrap().ultracode = true;
            }
            answered(r)
        });
        self.exchange(&t, id, true, VecDeque::from([msg]), self.waits.lock().unwrap().control, done)?;
        Ok(record(&t))
    }

    /// Takes 「本任务内都允许」 back: the next workflow asks again. Nothing goes to the host.
    pub fn revoke_workflows(&self, task_id: &str) -> Res<ControlState> {
        let t = self.ctl_task(task_id, "workflows", "ask")?;
        let was = std::mem::replace(&mut t.ctl.lock().unwrap().workflows_ok, false);
        if was {
            self.log(json!({ "type": "task_control", "task_id": t.id, "op": "workflows", "from": "allowed", "to": "ask", "by": "user" }));
            self.controls_changed(&t);
        }
        Ok(record(&t))
    }

    /// §4.11: the model new requests of the main agent use, on the task's own provider. When the
    /// new model has no fast mode, or not the task's effort, the same control also turns fast mode
    /// off or fits the effort to its levels: `set_model`, then `set_fast` and `set_effort` (§10.1 item 2).
    pub fn set_task_model(&self, task_id: &str, model: &str) -> Res<ControlState> {
        let model = model.trim();
        let t = self.ctl_task(task_id, "model", model)?;
        if !providers::valid_model_name(model) {
            return Err(self.refused(&t, "model", "invalid", crate::msg!("task.ctl.model_invalid")));
        }
        let now = t.ctl.lock().unwrap().clone();
        if providers::norm_model(model) == providers::norm_model(&now.model) {
            return Err(self.refused(&t, "model", model, crate::msg!("task.ctl.model_same")));
        }
        // As the start reads them: on its own sign-in, the runtime's own row for the model (C4).
        let caps = self.task_model_caps(&t.rt.id, t.auth, &t.provider, model);
        let class = providers::route_class(&t.provider);
        let rt = t.rcaps.lock().unwrap().clone();
        let fitting = Self::effort_levels(&t, &caps);
        let mut cmds = VecDeque::from([json!({ "op": "set_model", "model": model })]);
        if now.fast && !caps.fast {
            cmds.push_back(json!({ "op": "set_fast", "fast": false }));
        }
        // An effort the runtime takes only at the start stays as it is (C6).
        let effort = match now.effort {
            Some(e) if !fitting.contains(&e) && !rt.start_only("effort") => {
                let fitted = controls::fit_effort(e, now.max_effort, &fitting);
                cmds.push_back(json!({ "op": "set_effort", "effort": fitted }));
                fitted
            }
            e => e,
        };
        let id = self.begin(&t, "model", &now.model, model)?;
        // An OpenAI-format service gets the new model's levels as `reasoning_effort` from its first request.
        let norm = providers::norm_model(model).to_string();
        let levels = reasoning_levels(&t.provider, class, std::slice::from_ref(&norm), &self.models, &rt.controls().efforts);
        let mut added = false;
        self.gateway.update(&t.token, |n| {
            for (m, l) in levels {
                if !n.reasoning.contains_key(&m) {
                    n.reasoning.insert(m, l);
                    added = true;
                }
            }
        });
        let token = t.token.clone();
        let model_id = model.to_string();
        let done: Done = Box::new(move |core, t, r| {
            match &r {
                Ok(_) => {
                    let why = fast_why(&t.manifest, class, &caps, &rt, &t.rt.id);
                    let mut c = t.ctl.lock().unwrap();
                    c.model = model_id;
                    if !c.models.contains(&norm) {
                        c.models.push(norm);
                    }
                    c.fast = c.fast && caps.fast;
                    c.fast_ok = why.is_none();
                    c.fast_why = why;
                    c.effort = effort;
                    c.ceiling = controls::ceiling(effort, caps.default_effort, c.max_effort);
                    c.seen_model = None;
                    c.session_efforts = None;
                    drop(c);
                    *t.caps.lock().unwrap() = caps;
                }
                Err(_) if added => core.gateway.update(&token, |n| {
                    n.reasoning.remove(&norm);
                }),
                Err(_) => {}
            }
            answered(r)
        });
        self.exchange(&t, id, true, cmds, self.waits.lock().unwrap().model, done)?;
        Ok(record(&t))
    }

    /// §4.10: stops one background task the user sees in the tray.
    pub fn stop_subtask(&self, task_id: &str, sub: &str) -> Res<()> {
        let t = self.ctl_task(task_id, "stop_subtask", sub)?;
        if !t.subtasks.lock().unwrap().stoppable(sub) {
            return Err(self.refused(&t, "stop_subtask", sub, crate::msg!("task.ctl.subtask_unknown")));
        }
        let id = self.begin(&t, "stop_subtask", "running", sub)?;
        let done: Done = Box::new(|_, _, r| answered(r));
        self.exchange(&t, id, true, VecDeque::from([json!({ "op": "stop_background", "background_id": sub })]), self.waits.lock().unwrap().control, done)?;
        Ok(())
    }

    /// A context report now (§4.12): the adapter's answer (the `context` event's fields) goes to the
    /// window as a `context` event.
    pub fn refresh_context(&self, task_id: &str) -> Res<()> {
        let t = self.ctl_task(task_id, "context", "")?;
        let id = self.begin(&t, "context", "", "")?;
        let done: Done = Box::new(|core, t, r| {
            if let Ok(data) = r {
                let mut ev = data.clone();
                ev["kind"] = json!("context");
                if let Some(event) = host::window_event(&ev) {
                    (core.ui)(UiEvent::Agent { task_id: t.id.clone(), event });
                }
            }
            answered(r)
        });
        self.exchange(&t, id, true, VecDeque::from([json!({ "op": "context" })]), self.waits.lock().unwrap().control, done)?;
        Ok(())
    }

    /// §4.9: stops the turn in progress. Every approval and question that waits is retired first;
    /// then the task holds (the policy refuses every call, the gateway every model request) until
    /// the user's next message. Not held up by a change in flight. A second interrupt while one is
    /// on its way changes nothing.
    pub fn interrupt_task(&self, task_id: &str) -> Res<()> {
        self.interrupt_as(task_id, By::User)
    }

    /// An interrupt, audited as who made it: the user's, or the core's own for a loop that went on after its note
    /// (`task_control {by: "core", loop}`, §4.11).
    pub(crate) fn interrupt_as(&self, task_id: &str, by: By) -> Res<()> {
        let t = self.ctl_task(task_id, "interrupt", "")?;
        if t.interrupting.swap(true, Ordering::SeqCst) {
            return Ok(());
        }
        let id = format!("c-{}", crate::random_hex(4));
        let mut line = json!({ "type": "task_control", "task_id": t.id, "id": id, "op": "interrupt", "from": "", "to": "", "by": "user" });
        if let By::Loop(signal) = by {
            line["by"] = json!("core");
            line["loop"] = json!(signal);
        }
        self.log(line);
        t.interrupted.store(true, Ordering::SeqCst);
        // This turn's interrupt is this one (§7.5: the hold's own goes once per turn).
        t.held_interrupt.store(true, Ordering::SeqCst);
        self.hold(&t, true);
        self.controls_changed(&t);
        let cancelled = self.retire_waiting(&t, &crate::msg!("task.perm.interrupted"), |_| true, true, INTERRUPTED);
        let audit_id = id.clone();
        let done: Done = Box::new(move |core, t, r| match r {
            Ok(data) => {
                // v2's receipt (§3.7): both optional.
                let running = data["running"].as_array().map_or(0, Vec::len);
                let queued = data["queued"].as_u64().unwrap_or(0);
                core.log(json!({ "type": "task_interrupted", "task_id": t.id, "id": audit_id, "cancelled": cancelled, "still_running": running, "still_queued": queued }));
                if queued > 0 {
                    // Messages the user sent before the interrupt run now: there is no hold.
                    core.resume(t);
                    (core.ui)(UiEvent::Notice { task_id: t.id.clone(), msg: crate::msg!("task.notice.queued", n = queued) });
                } else {
                    (core.ui)(UiEvent::Notice { task_id: t.id.clone(), msg: crate::msg!("task.notice.paused", running = running) });
                    // Its own sign-in: the gateway cannot hold its model requests (§7.5, §8.4).
                    if t.auth == Mode::OwnLogin {
                        (core.ui)(UiEvent::Notice { task_id: t.id.clone(), msg: crate::msg!("task.notice.paused_own_login") });
                    }
                }
                Ok(data.clone())
            }
            Err(e) => Err(crate::msg!("task.ctl.interrupt_failed", detail = detail(e))),
        });
        let r = self.exchange(&t, id, false, VecDeque::from([json!({ "op": "interrupt" })]), self.waits.lock().unwrap().control, done);
        t.interrupting.store(false, Ordering::SeqCst);
        match r {
            Ok(_) => Ok(()),
            Err(m) => {
                // It did not work: nothing holds the task (the cards retired stay retired).
                t.interrupted.store(false, Ordering::SeqCst);
                self.hold(&t, false);
                self.controls_changed(&t);
                Err(if m.is("task.ctl.no_answer") { crate::msg!("task.ctl.interrupt_failed") } else { m })
            }
        }
    }

    /// The model asked the user (§4.7): the question waits for the card, not an approval. `form`: how its answer leaves.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn ask_question(&self, t: &Task, rid: &str, host_id: &str, tool_use_id: Option<String>, input: &Value, questions: Vec<QuestionView>, form: QuestionForm) {
        self.log(json!({
            "type": "question_asked", "task_id": t.id, "request_id": rid, "tool_use_id": tool_use_id, "questions": questions.len(),
            "options": questions.iter().map(|q| q.options.len()).collect::<Vec<_>>(), "sha256": crate::input_digest(input),
        }));
        t.questions.lock().unwrap().insert(rid.to_string(), PendingQuestion { host_id: host_id.to_string(), tool_use_id: tool_use_id.clone(), questions: questions.clone(), form });
        (self.ui)(UiEvent::Question { task_id: t.id.clone(), request_id: rid.to_string(), tool_use_id, questions });
    }

    fn take_question(&self, task_id: &str, request_id: &str) -> Res<(std::sync::Arc<Task>, PendingQuestion)> {
        let t = self.tasks.lock().unwrap().get(task_id).cloned().ok_or_else(|| crate::msg!("task.question.gone"))?;
        let q = t.questions.lock().unwrap().remove(request_id).ok_or_else(|| crate::msg!("task.question.gone"))?;
        Ok((t, q))
    }

    /// §4.7: the user's answers go to the adapter as v2's neutral `Answer` (§3.6: by question id,
    /// here its position; labels in the options' order), which its runtime takes in its own form.
    /// Answers that do not fit leave the question waiting. A stage that has submitted gets a decline
    /// instead.
    pub fn answer_question(&self, task_id: &str, request_id: &str, answers: Vec<AnswerReq>) -> Res<()> {
        let (t, q) = self.take_question(task_id, request_id)?;
        if t.sealed.load(Ordering::SeqCst) {
            return Ok(self.decline(&t, request_id, q, "sealed"));
        }
        let Some(answer) = controls::build_answers(&q.questions, &answers) else {
            t.questions.lock().unwrap().insert(request_id.to_string(), q);
            return Err(crate::msg!("task.question.mismatch"));
        };
        let body = match q.form {
            QuestionForm::Gate => json!({ "verdict": "allow", "answer": answer }),
            QuestionForm::Request => json!({ "answer": answer }),
        };
        if self.send(&t, host::reply(&q.host_id, body)).is_err() {
            return Err(crate::msg!("task.question.gone"));
        }
        // What was chosen, as option indexes and lengths: never the words.
        let of = |v: &QuestionView| answers.iter().find(|a| controls::answered(&q.questions, a).is_some_and(|x| x.id == v.id));
        let selected: Vec<Vec<usize>> = q.questions.iter().map(|v| of(v).map_or(vec![], |a| v.options.iter().enumerate().filter(|(_, o)| a.labels.contains(&o.label)).map(|(i, _)| i).collect())).collect();
        let len = |s: Option<&String>| s.map_or(0, |s| s.trim().chars().count());
        self.log(json!({
            "type": "question_answered", "task_id": t.id, "request_id": request_id, "tool_use_id": q.tool_use_id, "answered": given_count(&q.questions, &answers),
            "selected": selected, "other_len": q.questions.iter().map(|v| len(of(v).and_then(|a| a.other.as_ref()))).collect::<Vec<_>>(),
            "notes_len": q.questions.iter().map(|v| len(of(v).and_then(|a| a.notes.as_ref()))).collect::<Vec<_>>(),
        }));
        (self.ui)(UiEvent::QuestionResolved { task_id: t.id.clone(), request_id: request_id.into(), tool_use_id: q.tool_use_id, outcome: "answered".into() });
        Ok(())
    }

    /// §4.7: the user does not answer; the model is told to decide itself.
    pub fn decline_question(&self, task_id: &str, request_id: &str) -> Res<()> {
        let (t, q) = self.take_question(task_id, request_id)?;
        self.decline(&t, request_id, q, if t.sealed.load(Ordering::SeqCst) { "sealed" } else { "user" });
        Ok(())
    }

    fn decline(&self, t: &Task, rid: &str, q: PendingQuestion, by: &str) {
        self.question_declined(t, &q, DECLINED);
        t.denied.fetch_add(1, Ordering::Relaxed);
        self.log(json!({ "type": "question_declined", "task_id": t.id, "request_id": rid, "tool_use_id": q.tool_use_id, "by": by }));
        (self.ui)(UiEvent::QuestionResolved { task_id: t.id.clone(), request_id: rid.into(), tool_use_id: q.tool_use_id, outcome: "declined".into() });
    }

    /// The user's answer to an approval, and for a workflow approval whether it holds for the rest
    /// of the task (「本任务内都允许」, §4.5). `remember` on any other approval is refused and the
    /// approval stays waiting. A workflow approval answered after ultracode was switched off is a
    /// refusal.
    pub fn respond_permission_with(&self, task_id: &str, request_id: &str, allow: bool, remember: bool) -> Result<(), String> {
        let t = self.task(task_id)?;
        let p = {
            let mut pending = t.pending.lock().unwrap();
            if remember && pending.get(request_id).is_some_and(|p| p.workflow.is_none()) {
                return Err(crate::msg!("task.ctl.remember_not_offered").to_string());
            }
            pending.remove(request_id).ok_or("这个审批已经处理过或已失效")?
        };
        let off = p.workflow.is_some() && !t.ctl.lock().unwrap().ultracode;
        if off {
            self.verdict(&t, &p.host_id, "deny", Some(WORKFLOWS_OFF));
            self.card_retired(&t, request_id, p, &crate::msg!("task.perm.ultracode_off"));
            return Ok(());
        }
        let script = p.workflow.as_ref().map(|w| w.sha256.clone());
        self.answer_card(&t, request_id, p, allow, remember);
        if let (true, true, Some(sha)) = (allow, remember, script) {
            t.ctl.lock().unwrap().workflows_ok = true;
            self.log(json!({ "type": "workflows_allowed", "task_id": t.id, "request_id": request_id, "script_sha256": sha }));
            self.controls_changed(&t);
        }
        Ok(())
    }
}

/// One row of the session's report (`ready.models`, §3.7) as the dock reads it, by the model id it names. A row
/// whose fields do not check is not read.
fn reported_model(r: &Value) -> Option<controls::ReportedModel> {
    let efforts = match &r["efforts"] {
        Value::Null => vec![],
        v => serde_json::from_value(v.clone()).ok()?,
    };
    let fast = match &r["fast"] {
        Value::Null => None,
        v => Some(v.as_bool()?),
    };
    Some(controls::ReportedModel { value: r["id"].as_str()?.to_string(), resolved: None, efforts, adaptive: None, fast })
}

/// The effort levels the session's report lists for `model`: the row of the model id it stands for (an alias by the id
/// it resolves to, the adapter's `modelRows`), a context-window suffix such as `[1m]` aside on either side.
fn reported_efforts(rows: &[controls::ReportedModel], model: &str) -> Option<Vec<Effort>> {
    let own = providers::norm_model(model);
    rows.iter().find(|r| providers::norm_model(&r.value) == own).map(|r| r.efforts.clone())
}

/// Questions the user answered: a choice or their own words.
fn given_count(questions: &[QuestionView], answers: &[AnswerReq]) -> usize {
    let said = |a: &AnswerReq| !a.labels.is_empty() || a.other.as_deref().is_some_and(|o| !o.trim().is_empty());
    questions.iter().filter(|v| answers.iter().any(|a| controls::answered(questions, a).is_some_and(|x| x.id == v.id) && said(a))).count()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::{Auth, Protocol, WireOpts};

    fn provider(id: &str, protocol: Protocol, fast_model: Option<&str>) -> Provider {
        Provider {
            id: id.into(), name: id.into(), protocol, base_url: "https://api.example.com".into(), auth: Auth::Bearer,
            models: vec![], fast_model: fast_model.map(str::to_string), local: false, max_completion_tokens: false, wire: WireOpts::default(),
        }
    }

    /// §4.10: only background work the host reported as still running may be stopped: not a
    /// foreground command (unless the live set names it), not one that ended, not an unknown id.
    /// The live set replaces the one before; the record is bounded.
    /// The session's report (`ready.models`, §3.7) as the dock reads it: a row by the model id it stands for, with its
    /// efforts; a context-window suffix aside on either side, as the alias's resolved id was read before (MR.2); a row
    /// whose fields do not check is not read.
    #[test]
    fn the_session_report_is_read_by_model_id() {
        let rows: Vec<controls::ReportedModel> = [
            json!({ "id": "claude-opus-5-5[1m]", "name": "Default", "efforts": ["low", "high"], "fast": true }),
            json!({ "id": "claude-haiku-5-5", "efforts": ["max"] }),
            json!({ "id": "claude-sonnet-5-5", "efforts": "low" }),
            json!({ "id": 7 }),
            json!({ "id": "claude-fable-5-2" }),
        ]
        .iter()
        .filter_map(reported_model)
        .collect();
        assert_eq!(rows.iter().map(|r| r.value.as_str()).collect::<Vec<_>>(), ["claude-opus-5-5[1m]", "claude-haiku-5-5", "claude-fable-5-2"]);
        assert_eq!((rows[0].fast, rows[0].resolved.clone()), (Some(true), None));
        assert_eq!(reported_efforts(&rows, "claude-opus-5-5"), Some(vec![Effort::Low, Effort::High]));
        assert_eq!(reported_efforts(&rows, "claude-opus-5-5[1m]"), Some(vec![Effort::Low, Effort::High]));
        assert_eq!(reported_efforts(&rows, "claude-haiku-5-5[1m]"), Some(vec![Effort::Max]));
        assert_eq!(reported_efforts(&rows, "claude-fable-5-2"), Some(vec![]), "listed without efforts: none");
        assert_eq!(reported_efforts(&rows, "claude-sonnet-5-5"), None, "its row did not check");
    }

    #[test]
    fn background_tasks_the_user_may_stop() {
        let mut s = Subtasks::default();
        // v2 events (§3.5): the types are v2's.
        let started = |id: &str, kind: &str, background: Value| json!({ "kind": "background", "state": "started", "id": id, "type": kind, "background": background });
        s.seen(&started("b1", "command", json!(true)));
        s.seen(&started("f1", "command", json!(false)));
        s.seen(&started("w1", "workflow", Value::Null));
        assert!(s.stoppable("b1") && s.stoppable("w1"), "background work; a workflow says nothing of it");
        assert!(!s.stoppable("f1") && !s.stoppable("nope"));
        assert_eq!(s.live_of("workflow"), ["w1"]);
        s.seen(&json!({ "kind": "background", "state": "ended", "id": "b1", "status": "completed" }));
        assert!(!s.stoppable("b1"));
        // The live set: a foreground command moved to the background, a task first heard of there;
        // a background task it leaves out no longer runs.
        s.live(&["f1", "b9"]);
        assert!(s.stoppable("f1") && s.stoppable("b9") && !s.stoppable("w1"));
        assert!(s.live_of("workflow").is_empty());
        for i in 0..SUBTASKS_KEPT + 5 {
            s.seen(&started(&format!("x{i}"), "command", json!(true)));
        }
        assert_eq!(s.by_id.len(), SUBTASKS_KEPT);
        assert!(!s.stoppable("f1") && s.stoppable(&format!("x{}", SUBTASKS_KEPT + 4)), "the oldest went first");
    }

    /// A plain task's controls can be changed while it runs; a pipeline stage's are its run's.
    #[test]
    fn a_stage_is_locked_a_plain_task_is_not() {
        let caps = ModelCaps::unknown("claude-x");
        let mut m = crate::manifest::Manifest {
            task: "t".into(), project: None, role: Some("implementer".into()), provider: "anthropic".into(), model: "claude-x".into(),
            filesystem: crate::manifest::Filesystem { worktree: std::path::PathBuf::from(r"C:\work\proj"), protected_paths: vec![], writable: vec![], deny: vec![] },
            network: Default::default(), tools: Default::default(), limits: Default::default(), memory: vec![],
            checks: vec![], phase: None, item: None, phase_rules: None, stage: None, runtime: None, controls: Default::default(), scaffold: false, evidence: None,
        };
        assert_eq!(initial_state(&m, &caps, RouteClass::First, vec![], &cc(), "claude-code").locked, None);
        m.stage = Some(crate::pipeline::StageRef { run: "r-1".into(), attempt: 1, kind: crate::pipeline::StageKind::Implement, round: 1 });
        assert_eq!(initial_state(&m, &caps, RouteClass::First, vec![], &cc(), "claude-code").locked, Some(crate::msg!("task.ctl.stage_locked")));
    }

    /// Claude Code's declared capabilities (Appendix D.1).
    fn cc() -> Caps {
        let e = crate::runtimes::parse_entry(crate::runtimes::BUILTIN[0].1).unwrap();
        crate::runtimes::declared_caps(&e, None, None).0
    }

    /// docs/runtime-spec.md §2.4, §3.2: the core offers, and sends, only the controls the task's runtime has; another is
    /// `task.ctl.not_offered {op, runtime}` (lib.rs `ops_not_offered_by_the_runtime` drives it through a task). Fast mode's
    /// reason says so first, before the role's and the model's.
    #[test]
    fn ops_not_offered() {
        let all = cc();
        for (op, _) in crate::caps::OPS {
            assert!(all.offers(op), "Claude Code offers {op}");
        }
        assert!(all.offers("interrupt") && all.offers("workflows"), "controls OPS does not name are always offered");
        let (bare, _) = crate::caps::effective(&serde_json::json!({ "model_switch": "none", "background": { "supported": true, "stoppable": false } }), None, None);
        for (op, _) in crate::caps::OPS {
            assert!(!bare.offers(op), "{op}");
        }
        assert!(bare.offers("interrupt"));
        let mut m = crate::manifest::Manifest {
            task: "t".into(), project: None, role: Some("implementer".into()), provider: "anthropic".into(), model: "claude-opus-5-5".into(),
            filesystem: crate::manifest::Filesystem { worktree: std::path::PathBuf::from(r"C:\work\proj"), protected_paths: vec![], writable: vec![], deny: vec![] },
            network: Default::default(), tools: Default::default(), limits: Default::default(), memory: vec![],
            checks: vec![], phase: None, item: None, phase_rules: None, stage: None, runtime: None, controls: Default::default(), scaffold: false, evidence: None,
        };
        m.controls.fast_ok = true;
        let fast = ModelCaps { fast: true, ..ModelCaps::unknown("claude-opus-5-5") };
        assert_eq!(initial_state(&m, &fast, RouteClass::First, vec![], &all, "claude-code").fast_why, None);
        let s = initial_state(&m, &fast, RouteClass::First, vec![], &bare, "acme");
        assert_eq!((s.fast_ok, s.fast_why), (false, Some(crate::msg!("task.ctl.not_offered", op = "fast", runtime = "acme"))));
    }

    /// `task.ctl.failed {detail}`: the host's text cut and without control characters.
    #[test]
    fn a_failure_keeps_the_hosts_words_as_plain_text() {
        let line = format!("a{}b{}", char::from_u32(10).unwrap(), "x".repeat(300));
        let m = answered(Err(&line)).unwrap_err();
        assert!(m.is("task.ctl.failed"));
        let detail = m.str_arg("detail").unwrap();
        assert!(detail.starts_with("abx") && detail.chars().count() == CONTROL_DETAIL_CHARS + 1, "{detail}");
        assert_eq!(answered(Ok(&json!({ "n": 1 }))), Ok(json!({ "n": 1 })));
    }

    #[test]
    fn a_task_may_use_its_model_and_the_background_model() {
        let t = ModelTable::builtin();
        let a = providers::anthropic(&t);
        assert_eq!(task_models(&a, "claude-opus-5-5[1m]"), ["claude-opus-5-5", "claude-haiku-5-5"]);
        assert_eq!(task_models(&a, "claude-haiku-5-5"), ["claude-haiku-5-5"]);
        let mut o = provider("oa", Protocol::Openai, None);
        assert_eq!(task_models(&o, "gpt-x"), ["gpt-x"]);
        o.wire.effort_levels.insert("*".into(), vec![Effort::Low, Effort::High]);
        o.fast_model = Some("gpt-mini".into());
        let models = task_models(&o, "gpt-x");
        assert_eq!(reasoning_levels(&o, RouteClass::Openai, &models, &t, &Effort::ALL), BTreeMap::from([("gpt-x".into(), vec![Effort::Low, Effort::High]), ("gpt-mini".into(), vec![Effort::Low, Effort::High])]));
        assert!(reasoning_levels(&a, RouteClass::First, &models, &t, &Effort::ALL).is_empty());
        assert!(reasoning_levels(&provider("k", Protocol::Anthropic, None), RouteClass::Anthropic3p, &models, &t, &Effort::ALL).is_empty());
        // MR.5 (§10.1 item 7): the runtime's effort capability narrows them; a runtime that takes no effort gets none.
        assert_eq!(reasoning_levels(&o, RouteClass::Openai, &models, &t, &[Effort::High, Effort::Max])["gpt-x"], [Effort::High]);
        assert!(reasoning_levels(&o, RouteClass::Openai, &models, &t, &[]).is_empty());
    }
}
