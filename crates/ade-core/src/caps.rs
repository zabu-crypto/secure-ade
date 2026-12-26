//! Capabilities (docs/runtime-spec.md §2): what a runtime can do. Its registry entry declares them (`capabilities`,
//! §4.2), its adapter reports them for a session (`ready.caps`, §3.7), which can only narrow, and the conformance kit
//! measures gate coverage per tested version (`agent.compat.tested[].coverage`, §9.3). The effective record (§2.2)
//! decides which controls a task gets (controls.rs), which commands the core sends (taskctl.rs), what the adapter is
//! asked to switch off or contain before the first prompt (`init.restrictions`), whether a task may start at all
//! (§2.3), and which calls ran where the session said none could (violations). Pure: no I/O, no `Core`.

use crate::action::Class;
use crate::controls::{Effort, RuntimeControls};
use crate::manifest::{Manifest, ShellMode};
use crate::msg::Msg;
use crate::pipeline;
use crate::policy::QuestionsCap;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};

/// Gate coverage of a class in a session (§2.3).
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Hash, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Level {
    /// Every call of the class reaches the core before it runs.
    Pre,
    /// Calls may be attempted, but the runtime's own enforcement, set up at launch on the core's request, refuses each.
    Contained,
    /// Only the calls the runtime chooses to ask about reach the core.
    Ask,
    /// None reaches the core before it runs; the core sees them as they run.
    Observe,
    /// The class cannot occur: the runtime has no tool for it in this session.
    Off,
}

impl Level {
    pub const ALL: [Level; 5] = [Level::Pre, Level::Contained, Level::Ask, Level::Observe, Level::Off];

    pub fn name(self) -> &'static str {
        match self {
            Level::Pre => "pre",
            Level::Contained => "contained",
            Level::Ask => "ask",
            Level::Observe => "observe",
            Level::Off => "off",
        }
    }

    /// A level as the record writes it; None for one this core does not know.
    pub fn parse(s: &str) -> Option<Level> {
        Level::ALL.into_iter().find(|l| l.name() == s)
    }

    /// A level read from a report or a measurement: one this core does not know reads as `observe` (§3.2), so a later
    /// minor can add levels and an older core is never told more than it can check.
    pub fn read(v: &Value) -> Level {
        v.as_str().and_then(Level::parse).unwrap_or(Level::Observe)
    }

    /// How much of the class the core sees before a call runs, for the levels a report may lower one to another.
    fn seen(self) -> u8 {
        match self {
            Level::Pre => 2,
            Level::Ask => 1,
            _ => 0,
        }
    }
}

/// The levels that meet a restriction (§2.3: a read-only role, shell off, web off): the core decides every call, the
/// runtime refuses every one, or the class cannot occur.
pub const RESTRICTED: &[Level] = &[Level::Pre, Level::Contained, Level::Off];

/// The key of a coverage map that holds for every class without a level of its own.
pub const ANY_CLASS: &str = "*";

/// String fields of the record whose values are ordered, richest first (§2.1): a report may only move one of them down
/// its list (§2.2). Any other string field takes a reported value only when it is the declared one, or `NONE`.
pub const ORDERED: &[(&str, &[&str])] = &[
    ("settle.kind", &["native", "none"]),
    ("batch_context", &["native", "none"]),
    ("compaction_context", &["native", "none"]),
    ("interrupt", &["receipt", "abort", "cancel"]),
    ("busy_message", &["steer", "queue"]),
    ("model_switch", &["next_request", "next_turn", "none"]),
    ("context.compaction", &["control", "observe", "none"]),
    ("system_append", &["native", "first_message"]),
    ("plan_updates", &["tool", "event", "none"]),
];
/// The value a report may always narrow a string field to.
pub const NONE: &str = "none";

/// The task controls, by the names `ControlState.busy` and the audit give them (taskctl.rs), and the field of the
/// record each needs (§2.4): a list that is not empty, a `true`, or a value other than `NONE`. A control whose field the
/// effective record lacks is not offered (`task.ctl.not_offered`); the interrupt is always offered.
pub const OPS: &[(&str, &str)] = &[
    ("effort", "effort.levels"),
    ("fast", "fast.supported"),
    ("ultracode", "workflows.supported"),
    ("model", "model_switch"),
    ("stop_subtask", "background.stoppable"),
    ("context", "context.report"),
];
/// The controls a runtime may take only before a task's first prompt (§2.4, C6: OpenCode 2.6.7's effort), by the field
/// that says so: the start sets them, a change during the task is not offered.
pub const START_ONLY: &[(&str, &str)] = &[("effort", "effort.start_only"), ("thinking", "thinking.start_only"), ("fast", "fast.start_only")];

/// The value at a dotted path of a record (`gate.coverage`), `Null` where there is none.
fn at<'a>(v: &'a Value, path: &str) -> &'a Value {
    path.split('.').fold(v, |v, k| &v[k])
}

/// A field that offers something: a list that is not empty, `true`, a value other than `NONE`.
fn offered(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Array(a) => !a.is_empty(),
        Value::String(s) => s != NONE,
        _ => false,
    }
}

/// A capability record (§2.1), its gate coverage written out per class. Read with the accessors; sent to the window as
/// it is (`TaskInfo.runtime_caps`, `RuntimeStatus.caps`).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Caps {
    record: Value,
}

impl Caps {
    /// The record as the window gets it.
    pub fn record(&self) -> &Value {
        &self.record
    }

    /// The class's level in this session.
    pub fn level(&self, c: Class) -> Level {
        Level::read(&self.record["gate"]["coverage"][c.name()])
    }

    fn lists(&self, field: &str, c: Class) -> bool {
        self.record["gate"][field].as_array().is_some_and(|a| a.iter().any(|x| x == c.name()))
    }

    /// The adapter can switch the class off at launch (`gate.switch_off`).
    pub fn switchable(&self, c: Class) -> bool {
        self.lists("switch_off", c)
    }

    /// The adapter can have the runtime itself refuse the class, at launch (`gate.contain`).
    pub fn containable(&self, c: Class) -> bool {
        self.lists("contain", c)
    }

    /// The control `op` (`OPS`) is offered; one `OPS` does not name (the interrupt) always is.
    pub fn offers(&self, op: &str) -> bool {
        OPS.iter().find(|(o, _)| *o == op).is_none_or(|(_, field)| offered(at(&self.record, field)))
    }

    /// The control takes effect only at the task's start (`START_ONLY`).
    pub fn start_only(&self, op: &str) -> bool {
        START_ONLY.iter().any(|(o, field)| *o == op && at(&self.record, field) == true)
    }

    /// How the runtime asks the user (§1.4): its own question tool first, else an app tool, else not at all.
    pub fn questions(&self) -> QuestionsCap {
        let q = &self.record["questions"];
        let has = |k: &str| q.as_array().is_some_and(|a| a.iter().any(|x| x == k));
        if has("native") {
            QuestionsCap::Native
        } else if has("app_tool") {
            QuestionsCap::AppTool
        } else {
            QuestionsCap::None
        }
    }

    /// The skills an ultracode task loads (`workflows.skills`).
    pub fn skills(&self) -> Vec<String> {
        strings(&self.record["workflows"]["skills"])
    }

    /// How the runtime names the app's tools in model text (`app_tools.name`, D17).
    pub fn app_tool_name(&self) -> Option<String> {
        self.record["app_tools"]["name"].as_str().map(str::to_string)
    }

    /// The runtime offers the app's tools to its model (`app_tools.via` other than `none`).
    pub fn app_tools(&self) -> bool {
        offered(&self.record["app_tools"]["via"])
    }

    /// What the runtime offers of the task controls (§2.4), for controls.rs `resolve`.
    pub fn controls(&self) -> RuntimeControls {
        let r = &self.record;
        let mut efforts: Vec<Effort> = strings(&r["effort"]["levels"]).iter().filter_map(|s| Effort::parse(s)).collect();
        efforts.sort();
        efforts.dedup();
        RuntimeControls {
            efforts,
            thinking_off: r["thinking"]["off"] == true,
            coupled: r["thinking"]["coupled"] == true,
            fast: r["fast"]["supported"] == true,
            workflows: r["workflows"]["supported"] == true,
        }
    }

    /// The same record with the restrictions the adapter was asked for applied: those classes `off` or `contained`.
    pub fn restricted(&self, r: &Restrictions) -> Caps {
        let mut out = self.clone();
        for (classes, level) in [(&r.off, Level::Off), (&r.contain, Level::Contained)] {
            for c in classes {
                out.record["gate"]["coverage"][c.name()] = Value::String(level.name().into());
            }
        }
        out
    }
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default()
}

/// The coverage map's level for a class: its own, else `*`'s; None when it names neither.
fn map_level(map: &Value, c: Class) -> Option<Level> {
    let v = map.get(c.name()).or_else(|| map.get(ANY_CLASS))?;
    Some(Level::read(v))
}

/// Whether a report may put a class at `reported` where the base (the declaration, or the measurement) has `base` (§2.2):
/// only lower, never higher; `off` only where the adapter can switch the class off, `contained` only where it can contain
/// it; a class that cannot occur stays so.
fn takes(base: Level, reported: Level, switchable: bool, containable: bool) -> bool {
    match (base, reported) {
        (b, r) if b == r => true,
        (Level::Off, _) => false,
        (_, Level::Off) => switchable,
        (_, Level::Contained) => containable,
        (Level::Contained, _) => false,
        (b, r) => r.seen() <= b.seen(),
    }
}

/// One field of the record narrowed by the report (§2.2): an object field by field, a list to the items both name, a
/// flag only off, a number only lower (`null` being no limit), a string down `ORDERED` or to `NONE`. What would widen
/// the declared record is left as declared, and its path recorded.
fn narrow(path: &str, declared: &Value, reported: &Value, ignored: &mut Vec<String>) -> Value {
    let wider = |ignored: &mut Vec<String>| {
        ignored.push(path.to_string());
        declared.clone()
    };
    match (declared, reported) {
        (Value::Object(d), Value::Object(r)) => {
            let mut out = Map::new();
            for (k, dv) in d {
                let p = if path.is_empty() { k.clone() } else { format!("{path}.{k}") };
                out.insert(k.clone(), match r.get(k) {
                    Some(rv) => narrow(&p, dv, rv, ignored),
                    None => dv.clone(),
                });
            }
            for k in r.keys().filter(|k| !d.contains_key(*k)) {
                ignored.push(if path.is_empty() { k.clone() } else { format!("{path}.{k}") });
            }
            Value::Object(out)
        }
        (Value::Array(d), Value::Array(r)) => {
            if r.iter().any(|x| !d.contains(x)) {
                ignored.push(path.to_string());
            }
            Value::Array(d.iter().filter(|x| r.contains(x)).cloned().collect())
        }
        (Value::Bool(d), Value::Bool(r)) => {
            if *r && !d {
                return wider(ignored);
            }
            Value::Bool(*d && *r)
        }
        (Value::Number(d), Value::Number(r)) => match (d.as_f64(), r.as_f64()) {
            (Some(dn), Some(rn)) if rn <= dn => reported.clone(),
            _ => wider(ignored),
        },
        (Value::Null, Value::Number(_)) => reported.clone(),
        (Value::String(d), Value::String(r)) => {
            if d == r || r == NONE {
                return reported.clone();
            }
            let order = ORDERED.iter().find(|(p, _)| *p == path).map(|(_, o)| *o);
            match order.and_then(|o| Some((o.iter().position(|x| x == d)?, o.iter().position(|x| x == r)?))) {
                Some((di, ri)) if ri > di => reported.clone(),
                _ => wider(ignored),
            }
        }
        _ => wider(ignored),
    }
}

/// The effective record (§2.2): the declared capabilities narrowed by the session's report, with gate coverage taken
/// from the kit's measurement where there is one. Coverage is written out per class: the measurement's level (its own,
/// else its `*`), else the declaration's, else `observe` (a class the record names nowhere may run unasked); then the
/// report's, where it may take it (`takes`). Returns the record and the paths of what the report would have widened,
/// which is ignored (`caps_widened_ignored`).
pub fn effective(declared: &Value, measured: Option<&Value>, reported: Option<&Value>) -> (Caps, Vec<String>) {
    let mut ignored = vec![];
    // The report's coverage is read class by class below, against the measurement; the rest field by field.
    let mut rest = reported.cloned();
    if let Some(g) = rest.as_mut().and_then(|r| r.get_mut("gate")).and_then(Value::as_object_mut) {
        g.remove("coverage");
    }
    let mut record = match &rest {
        Some(r) => narrow("", declared, r, &mut ignored),
        None => declared.clone(),
    };
    let gate = &declared["gate"];
    let switch_off = strings(&gate["switch_off"]);
    let contain = strings(&gate["contain"]);
    let mut coverage = Map::new();
    for c in Class::ALL {
        let base = measured.and_then(|m| map_level(m, c)).or_else(|| map_level(&gate["coverage"], c)).unwrap_or(Level::Observe);
        let level = match reported.and_then(|r| map_level(&r["gate"]["coverage"], c)) {
            Some(r) if takes(base, r, switch_off.contains(&c.name().to_string()), contain.contains(&c.name().to_string())) => r,
            Some(_) => {
                ignored.push(format!("gate.coverage.{}", c.name()));
                base
            }
            None => base,
        };
        coverage.insert(c.name().into(), Value::String(level.name().into()));
    }
    ignored.sort();
    ignored.dedup();
    record["gate"]["coverage"] = Value::Object(coverage);
    (Caps { record }, ignored)
}

/// What a restriction needs of a class (§2.3): the levels that meet it, and whether a runtime that meets none of them may
/// not run the task (`hard`), or runs it with a badge (web off on a plain task, Q10).
#[derive(Debug, Clone, PartialEq)]
pub struct Need {
    pub levels: Vec<Level>,
    pub hard: bool,
}

/// What the task's manifest needs of the runtime's gate coverage, class by class (§2.3 `needs_control`): a read-only
/// role or phase, `write` and `edit`; shell off, `run_command`; web off, the two web classes (soft on a plain task); a
/// pipeline stage, every class at `pipeline::STAGE_LEVELS`. Two needs of one class meet at the levels both accept.
pub fn needs_control(m: &Manifest) -> BTreeMap<Class, Need> {
    let stage = m.stage.is_some();
    let mut out: BTreeMap<Class, Need> = BTreeMap::new();
    let mut need = |c: Class, levels: &[Level], hard: bool| {
        let n = out.entry(c).or_insert_with(|| Need { levels: Level::ALL.to_vec(), hard: false });
        n.levels.retain(|l| levels.contains(l));
        n.hard |= hard;
    };
    if m.tools.read_only {
        for c in [Class::Write, Class::Edit] {
            need(c, RESTRICTED, true);
        }
    }
    if m.tools.shell == ShellMode::Deny {
        need(Class::RunCommand, RESTRICTED, true);
    }
    if !m.tools.web {
        for c in [Class::WebFetch, Class::WebSearch] {
            need(c, RESTRICTED, stage);
        }
    }
    if stage {
        for c in Class::ALL {
            need(c, pipeline::STAGE_LEVELS, true);
        }
    }
    out
}

/// The classes the adapter switches off and contains before the first prompt (§3.4 `init.restrictions`).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Restrictions {
    pub off: Vec<Class>,
    pub contain: Vec<Class>,
}

impl Restrictions {
    /// As `init.restrictions` writes them: class names.
    pub fn names(list: &[Class]) -> Vec<String> {
        list.iter().map(|c| c.name().to_string()).collect()
    }
}

/// How a task runs on a runtime (§2.3): the restrictions to ask for, the record with them applied, and the classes whose
/// soft need is not met (the badge 「这个 agent 可能会上网」).
#[derive(Debug, Clone, PartialEq)]
pub struct Plan {
    pub restrictions: Restrictions,
    pub caps: Caps,
    pub soft: Vec<Class>,
}

/// The classes of `needs` whose level in `caps` meets none of the need's levels: hard ones, then soft ones.
pub fn unmet(caps: &Caps, needs: &BTreeMap<Class, Need>) -> (Vec<Class>, Vec<Class>) {
    let short: Vec<(Class, bool)> = needs.iter().filter(|(c, n)| !n.levels.contains(&caps.level(**c))).map(|(c, n)| (*c, n.hard)).collect();
    (short.iter().filter(|x| x.1).map(|x| x.0).collect(), short.iter().filter(|x| !x.1).map(|x| x.0).collect())
}

/// What the core asks for at launch, and whether the task may start (§2.3). `off`: every class the manifest allows no
/// call of that the adapter can switch off (`write` and `edit` read-only, the web classes without web, `workflow` without
/// ultracode), and a class a restriction needs that the runtime cannot gate at `pre` but can switch off; `contain`: one
/// it can neither gate at `pre` nor switch off, but can contain. A shell-off role's `run_command` stays on where the
/// runtime gates it at `pre`: its listed commands still run (F28). Then, with those applied, a hard need that is still
/// not met refuses the task: `runtime.stage_needs_full` for a stage, else `runtime.coverage_short`; a stage also needs
/// the app's tools (`pipeline::stage_runtime`).
pub fn plan(caps: &Caps, m: &Manifest, runtime: &str) -> Result<Plan, Msg> {
    let none_allowed: Vec<Class> = [
        (m.tools.read_only, Class::Write),
        (m.tools.read_only, Class::Edit),
        (!m.tools.web, Class::WebFetch),
        (!m.tools.web, Class::WebSearch),
        (!m.controls.ultracode, Class::Workflow),
    ]
    .into_iter()
    .filter(|(no, _)| *no)
    .map(|(_, c)| c)
    .collect();
    plan_for(caps, &needs_control(m), &none_allowed, m.stage.is_some(), runtime)
}

/// `plan` over the needs and the classes a task allows no call of, for a stage or not.
fn plan_for(caps: &Caps, needs: &BTreeMap<Class, Need>, none_allowed: &[Class], stage: bool, runtime: &str) -> Result<Plan, Msg> {
    let mut r = Restrictions::default();
    for c in none_allowed.iter().copied() {
        if caps.switchable(c) && caps.level(c) != Level::Off {
            r.off.push(c);
        }
    }
    for (c, n) in needs {
        if n.levels.contains(&caps.level(*c)) || r.off.contains(c) {
            continue;
        }
        if caps.switchable(*c) && n.levels.contains(&Level::Off) {
            r.off.push(*c);
        } else if caps.containable(*c) && n.levels.contains(&Level::Contained) {
            r.contain.push(*c);
        }
    }
    let applied = caps.restricted(&r);
    meets_needs(&applied, needs, stage, runtime)?;
    let soft = unmet(&applied, needs).1;
    Ok(Plan { restrictions: r, caps: applied, soft })
}

/// Whether a runtime can run the two kinds of task whose needs do not depend on the request (C2): a pipeline stage (every
/// class at `pipeline::STAGE_LEVELS` after what it can switch off, and the app's tools), and a read-only role's task
/// (`write` and `edit` gated, switched off or contained). Each is absent, or the refusal such a task gets at its start.
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
pub struct Fit {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stage: Option<Msg>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub read_only: Option<Msg>,
}

pub fn fit(caps: &Caps, runtime: &str) -> Fit {
    let mut stage: BTreeMap<Class, Need> = BTreeMap::new();
    for c in Class::ALL {
        stage.insert(c, Need { levels: pipeline::STAGE_LEVELS.to_vec(), hard: true });
    }
    let read_only: BTreeMap<Class, Need> = [Class::Write, Class::Edit].into_iter().map(|c| (c, Need { levels: RESTRICTED.to_vec(), hard: true })).collect();
    Fit {
        // A stage runs with ultracode off; a read-only role's task allows no write or edit.
        stage: plan_for(caps, &stage, &[Class::Workflow], true, runtime).err(),
        read_only: plan_for(caps, &read_only, &[Class::Write, Class::Edit], false, runtime).err(),
    }
}

/// Whether a runtime at these levels may run the task (§2.3): a stage needs the app's tools and every class at
/// `pipeline::STAGE_LEVELS` (`runtime.stage_needs_app_tools`, `runtime.stage_needs_full`); any other task, every hard
/// need met (`runtime.coverage_short`, with the classes it cannot meet).
pub fn meets(caps: &Caps, m: &Manifest, runtime: &str) -> Result<(), Msg> {
    meets_needs(caps, &needs_control(m), m.stage.is_some(), runtime)
}

fn meets_needs(caps: &Caps, needs: &BTreeMap<Class, Need>, stage: bool, runtime: &str) -> Result<(), Msg> {
    if stage {
        pipeline::stage_runtime(caps, runtime)?;
    }
    let (hard, _) = unmet(caps, needs);
    if hard.is_empty() {
        return Ok(());
    }
    Err(if stage {
        crate::msg!("runtime.stage_needs_full", runtime = runtime)
    } else {
        crate::msg!("runtime.coverage_short", runtime = runtime, classes = Restrictions::names(&hard))
    })
}

/// The calls a task's runtime may keep in the ledger at once; the oldest make room for new ones.
pub const LEDGER_MAX: usize = 4096;

#[derive(Debug, Clone, Default)]
struct Seen {
    class: Option<Class>,
    decided: bool,
    /// Already counted as a call that ran without a request.
    observed: bool,
}

/// The calls of a session as the core saw them (§2.3 "Violations"): each call's class, from its `call` event, and
/// whether a `tool_call` request decided it.
#[derive(Debug, Default)]
pub struct Ledger {
    by_id: HashMap<String, Seen>,
    order: VecDeque<String>,
}

/// A coverage violation: a call of `class` ran without a request where the session's level is `level` (`pre` or `off`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Violation {
    pub class: Class,
    pub level: Level,
}

/// A level at which no call of the class may run unasked: `pre` (the core sees each first) and `off` (none can occur).
fn claims_all(level: Level) -> bool {
    matches!(level, Level::Pre | Level::Off)
}

impl Ledger {
    fn seen(&mut self, id: &str) -> &mut Seen {
        if !self.by_id.contains_key(id) {
            self.order.push_back(id.to_string());
            while self.order.len() > LEDGER_MAX {
                if let Some(old) = self.order.pop_front() {
                    self.by_id.remove(&old);
                }
            }
        }
        self.by_id.entry(id.to_string()).or_default()
    }

    /// A `call` event: the call's class.
    pub fn call(&mut self, id: &str, class: Class) {
        self.seen(id).class = Some(class);
    }

    /// A `tool_call` request about the call, whatever the verdict.
    pub fn decided(&mut self, id: &str) {
        self.seen(id).decided = true;
    }

    /// A `call_observed` event: it ran without a request. A violation when its class's level is `pre` or `off`.
    pub fn observed(&mut self, id: &str, class: Class, caps: &Caps) -> Option<Violation> {
        let s = self.seen(id);
        s.class = Some(class);
        s.observed = true;
        let level = caps.level(class);
        claims_all(level).then_some(Violation { class, level })
    }

    /// A `result` event. A violation when it succeeded, no request decided its call, nor was the call already counted as
    /// observed, and its class's level is `pre` or `off`. A failed result is none: a runtime answers a call of a tool it
    /// does not offer with an error, without running anything.
    pub fn result(&mut self, id: &str, is_error: bool, caps: &Caps) -> Option<Violation> {
        if is_error {
            return None;
        }
        let s = self.by_id.get_mut(id)?;
        let class = s.class?;
        if s.decided || s.observed {
            return None;
        }
        s.observed = true;
        let level = caps.level(class);
        claims_all(level).then_some(Violation { class, level })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::manifest::{Filesystem, Limits, Network, Tools};
    use crate::pipeline::{StageKind, StageRef};
    use serde_json::json;
    use std::path::PathBuf;

    /// Claude Code's declared capabilities (Appendix D.1, §2.1's column), as the built-in entry writes them.
    fn claude() -> Value {
        let entry: Value = serde_json::from_str(include_str!("../runtimes/claude-code.json")).unwrap();
        entry["capabilities"].clone()
    }

    /// A runtime that decides some calls itself: every class `ask`, nothing it can switch off or contain.
    fn partial() -> Value {
        let mut c = claude();
        c["gate"] = json!({ "phases": ["ask"], "pre_can_wait": true, "coverage": { "*": "ask" }, "switch_off": [], "contain": [] });
        c
    }

    fn manifest() -> Manifest {
        Manifest {
            task: "t".into(), project: None, role: Some("implementer".into()), provider: "anthropic".into(), model: "m".into(),
            filesystem: Filesystem { worktree: PathBuf::from("C:\\wt"), protected_paths: vec![], writable: vec![], deny: vec![] },
            network: Network { allow: vec![] },
            tools: Tools { auto_edit: true, allow_commands: vec![], web: true, read_only: false, shell: ShellMode::Ask, unattended: false, tainted: false },
            limits: Limits::default(), memory: vec![], checks: vec![], phase: None, item: None, phase_rules: None, stage: None, runtime: None,
            controls: crate::controls::Controls { ultracode: true, ..Default::default() },
            scaffold: false,
            evidence: None,
        }
    }

    fn read_only(mut m: Manifest) -> Manifest {
        m.tools.read_only = true;
        m.tools.shell = ShellMode::Deny;
        m
    }

    fn staged(mut m: Manifest) -> Manifest {
        m.stage = Some(StageRef { run: "r-1".into(), attempt: 1, kind: StageKind::Implement, round: 1 });
        m
    }

    fn levels(c: &Caps) -> BTreeMap<&'static str, &'static str> {
        Class::ALL.into_iter().map(|x| (x.name(), c.level(x).name())).collect()
    }

    #[test]
    fn effective_is_intersection() {
        // Declared alone: every class at the entry's level, written out; the rest as declared.
        let (decl, ignored) = effective(&claude(), None, None);
        assert!(ignored.is_empty());
        assert!(Class::ALL.iter().all(|c| decl.level(*c) == Level::Pre), "{:?}", levels(&decl));
        assert_eq!(decl.record()["interrupt"], "receipt");
        assert!(decl.offers("model") && decl.offers("effort") && decl.offers("fast") && decl.offers("ultracode") && decl.offers("stop_subtask") && decl.offers("context"));
        // A report narrows: a list to what both name, a flag off, a string down its order or to none, a number lower,
        // classes switched off, a class only asked about; what it leaves out stays as declared.
        let report = json!({
            "gate": { "coverage": { "*": "pre", "write": "off", "edit": "off", "search": "ask" } },
            "settle": { "kind": "none", "runtime_cap": 3 },
            "questions": [],
            "effort": { "levels": ["low", "high"] },
            "fast": { "supported": false },
            "interrupt": "abort",
            "model_switch": "none",
            "app_tools": { "max_call_s": 120 },
        });
        let (eff, ignored) = effective(&claude(), None, Some(&report));
        assert!(ignored.is_empty(), "{ignored:?}");
        let r = eff.record();
        assert_eq!((eff.level(Class::Write), eff.level(Class::Edit), eff.level(Class::Search), eff.level(Class::Read)), (Level::Off, Level::Off, Level::Ask, Level::Pre));
        assert_eq!((&r["settle"]["kind"], &r["settle"]["runtime_cap"], &r["settle"]["fail_open"]), (&json!("none"), &json!(3), &json!(true)));
        assert_eq!(eff.questions(), QuestionsCap::None);
        assert_eq!(eff.controls().efforts, [Effort::Low, Effort::High]);
        assert!(!eff.controls().fast && !eff.offers("fast") && !eff.offers("model") && eff.offers("effort"));
        assert_eq!((&r["interrupt"], &r["app_tools"]["max_call_s"], &r["app_tools"]["name"]), (&json!("abort"), &json!(120), &json!("mcp__ade__{id}")));
        assert_eq!(eff.skills(), ["workflow-authoring"]);
        // The record keeps every field the entry declares.
        assert_eq!(r.as_object().unwrap().keys().collect::<Vec<_>>(), claude().as_object().unwrap().keys().collect::<Vec<_>>());
    }

    #[test]
    fn widening_report_ignored() {
        let mut decl = claude();
        decl["gate"]["coverage"] = json!({ "*": "pre", "web_fetch": "ask", "web_search": "observe", "skill": "off" });
        decl["questions"] = json!(["native"]);
        decl["settle"] = json!({ "kind": "none" });
        decl["app_tools"]["max_call_s"] = json!(60);
        let report = json!({
            // More than declared, a level the core does not know (it reads as observe: narrower), a class that cannot
            // occur said to occur, a class contained that the adapter cannot contain.
            "gate": { "coverage": { "web_fetch": "pre", "web_search": "kit_new_level", "skill": "pre", "list": "contained" }, "switch_off": ["write", "read"] },
            "questions": ["native", "app_tool"],
            "settle": { "kind": "native" },
            "interrupt": "kit-other",
            "streaming_text": true,
            "app_tools": { "max_call_s": null },
            "made_up": { "x": 1 },
        });
        let (eff, ignored) = effective(&decl, None, Some(&report));
        assert_eq!(ignored, [
            "app_tools.max_call_s", "gate.coverage.list", "gate.coverage.skill", "gate.coverage.web_fetch", "gate.switch_off", "interrupt", "made_up", "questions",
            "settle.kind", "streaming_text",
        ]);
        let r = eff.record();
        assert_eq!((eff.level(Class::WebFetch), eff.level(Class::WebSearch), eff.level(Class::Skill), eff.level(Class::List)), (Level::Ask, Level::Observe, Level::Off, Level::Pre));
        assert_eq!(r["questions"], json!(["native"]));
        assert_eq!((&r["settle"]["kind"], &r["interrupt"], &r["streaming_text"], &r["app_tools"]["max_call_s"]), (&json!("none"), &json!("receipt"), &json!(false), &json!(60)));
        assert!(r.get("made_up").is_none());
        // A list narrows to what both name: what the adapter can switch off now.
        assert_eq!(r["gate"]["switch_off"], json!(["write"]));
        // A report may switch off only what the entry lists, and contain only what it lists.
        let (eff, ignored) = effective(&decl, None, Some(&json!({ "gate": { "coverage": { "write": "off", "read": "off", "edit": "contained" } } })));
        assert_eq!((eff.level(Class::Write), eff.level(Class::Read), eff.level(Class::Edit)), (Level::Off, Level::Pre, Level::Pre));
        assert_eq!(ignored, ["gate.coverage.edit", "gate.coverage.read"]);
    }

    #[test]
    fn measured_coverage_over_declared() {
        let mut decl = claude();
        decl["gate"]["coverage"] = json!({ "*": "pre" });
        // The kit measured less than the entry declares: the measurement counts, class by class, its `*` for the rest.
        let measured = json!({ "*": "pre", "search": "ask", "web_fetch": "observe" });
        let (eff, _) = effective(&decl, Some(&measured), None);
        assert_eq!((eff.level(Class::Search), eff.level(Class::WebFetch), eff.level(Class::Read)), (Level::Ask, Level::Observe, Level::Pre));
        // A report narrows the measurement, never lifts it.
        let (eff, ignored) = effective(&decl, Some(&measured), Some(&json!({ "gate": { "coverage": { "search": "pre", "read": "ask" } } })));
        assert_eq!((eff.level(Class::Search), eff.level(Class::Read)), (Level::Ask, Level::Ask));
        assert_eq!(ignored, ["gate.coverage.search"]);
        // A measurement that names a class and no `*`: the declaration holds for the rest; a record that names a class
        // nowhere has it at observe.
        let (eff, _) = effective(&decl, Some(&json!({ "edit": "ask" })), None);
        assert_eq!((eff.level(Class::Edit), eff.level(Class::Write)), (Level::Ask, Level::Pre));
        let mut none = claude();
        none["gate"]["coverage"] = json!({ "read": "pre" });
        assert_eq!(effective(&none, None, None).0.level(Class::Write), Level::Observe);
    }

    /// C2: whether a runtime can run a pipeline stage and a read-only role's task, by `plan`'s own rules; C6: a control
    /// taken only at the start.
    #[test]
    fn fit_and_start_only() {
        // The built-in entries are keyed by their file's name.
        let builtin = |id: &str| crate::runtimes::parse_entry(crate::runtimes::BUILTIN.iter().find(|(f, _)| *f == format!("{id}.json")).unwrap().1).unwrap();
        let fit_of = |id: &str| {
            let e = builtin(id);
            fit(&crate::runtimes::declared_caps(&e, None, None).0, id)
        };
        assert_eq!(fit_of("claude-code"), Fit::default(), "every class gated before it runs");
        assert_eq!(fit_of("pi"), Fit::default(), "pre, or switched off");
        let gemini = fit_of("gemini");
        assert_eq!(gemini.stage, Some(crate::msg!("runtime.stage_needs_full", runtime = "gemini")), "observe everywhere");
        assert_eq!(gemini.read_only, Some(crate::msg!("runtime.coverage_short", runtime = "gemini", classes = vec!["write".to_string(), "edit".to_string()])));
        let mut decl = crate::runtimes::parse_entry(crate::runtimes::BUILTIN[0].1).unwrap().declared().clone();
        decl["app_tools"]["via"] = "none".into();
        assert_eq!(fit(&Caps { record: decl }, "x").stage, Some(crate::msg!("runtime.stage_needs_app_tools", runtime = "x")));
        let oc = builtin("opencode");
        let caps = crate::runtimes::declared_caps(&oc, None, None).0;
        assert!(caps.offers("effort") && caps.start_only("effort") && !caps.start_only("fast"));
        assert!(!crate::runtimes::declared_caps(&crate::runtimes::parse_entry(crate::runtimes::BUILTIN[0].1).unwrap(), None, None).0.start_only("effort"));
    }

    #[test]
    fn needs_control_cases() {
        let need = |levels: &[Level], hard: bool| Need { levels: levels.to_vec(), hard };
        // A plain task with web on and the shell asked about needs nothing.
        assert!(needs_control(&manifest()).is_empty());
        // A read-only role: write and edit, and its shell off: run_command, hard.
        let ro = needs_control(&read_only(manifest()));
        assert_eq!(ro.keys().copied().collect::<Vec<_>>(), [Class::Write, Class::Edit, Class::RunCommand]);
        assert!(ro.values().all(|n| *n == need(RESTRICTED, true)));
        // A phase that makes the task read-only is the same manifest flag (build_manifest).
        let mut phase = manifest();
        phase.tools.read_only = true;
        assert_eq!(needs_control(&phase).keys().copied().collect::<Vec<_>>(), [Class::Write, Class::Edit]);
        // Web off: the two web classes, soft on a plain task.
        let mut web = manifest();
        web.tools.web = false;
        let w = needs_control(&web);
        assert_eq!((w.get(&Class::WebFetch), w.get(&Class::WebSearch)), (Some(&need(RESTRICTED, false)), Some(&need(RESTRICTED, false))));
        // A stage: every class at pre or off, hard; web off there is hard too, and meets the stage's levels.
        let st = needs_control(&staged(web));
        assert_eq!(st.len(), Class::ALL.len());
        assert!(st.values().all(|n| *n == need(pipeline::STAGE_LEVELS, true)), "{st:?}");
        // A read-only stage: the stricter levels hold (contained does not stand for the core's decision).
        let st = needs_control(&staged(read_only(manifest())));
        assert_eq!(st[&Class::Write], need(&[Level::Pre, Level::Off], true));
    }

    #[test]
    fn off_and_contained_meet_needs() {
        let ro = read_only(manifest());
        let needs = needs_control(&ro);
        let mut decl = partial();
        // Switched off, contained, or gated before they run: met; asked about or observed: not.
        for (cov, met) in [
            (json!({ "*": "pre" }), true),
            (json!({ "*": "off" }), true),
            (json!({ "*": "contained" }), true),
            (json!({ "*": "pre", "edit": "contained", "write": "off" }), true),
            (json!({ "*": "pre", "write": "ask" }), false),
            (json!({ "*": "pre", "run_command": "observe" }), false),
        ] {
            decl["gate"]["coverage"] = cov.clone();
            let (caps, _) = effective(&decl, None, None);
            assert_eq!(unmet(&caps, &needs).0.is_empty(), met, "{cov}");
        }
        // A stage takes pre or off only: contained does not meet it.
        decl["gate"]["coverage"] = json!({ "*": "pre", "write": "contained" });
        let (caps, _) = effective(&decl, None, None);
        assert_eq!(unmet(&caps, &needs_control(&staged(manifest()))).0, [Class::Write]);
    }

    #[test]
    fn restrictions_asked_for() {
        let (cc, _) = effective(&claude(), None, None);
        // A plain task with web on and ultracode on: nothing to switch off.
        let p = plan(&cc, &manifest(), "claude-code").unwrap();
        assert_eq!(p.restrictions, Restrictions::default());
        // Read-only, web off, ultracode off: the classes it allows no call of, which Claude Code can switch off; the
        // shell-off role's run_command stays on, gated before it runs (its listed commands still run, F28).
        let mut m = read_only(manifest());
        m.tools.web = false;
        m.controls.ultracode = false;
        let p = plan(&cc, &m, "claude-code").unwrap();
        assert_eq!(p.restrictions.off, [Class::Write, Class::Edit, Class::WebFetch, Class::WebSearch, Class::Workflow]);
        assert!(p.restrictions.contain.is_empty() && p.soft.is_empty());
        assert_eq!((p.caps.level(Class::Write), p.caps.level(Class::RunCommand), p.caps.level(Class::Read)), (Level::Off, Level::Pre, Level::Pre));
        // A runtime that only asks: what it can switch off goes off, what it can only contain is contained.
        let mut decl = partial();
        decl["gate"]["switch_off"] = json!(["run_command"]);
        decl["gate"]["contain"] = json!(["write", "edit"]);
        let (caps, _) = effective(&decl, None, None);
        let p = plan(&caps, &read_only(manifest()), "acme").unwrap();
        assert_eq!((p.restrictions.off.clone(), p.restrictions.contain.clone()), (vec![Class::RunCommand], vec![Class::Write, Class::Edit]));
        assert_eq!((p.caps.level(Class::Write), p.caps.level(Class::RunCommand)), (Level::Contained, Level::Off));
        // Nothing to switch off or contain: refused, with the classes it cannot meet.
        let (caps, _) = effective(&partial(), None, None);
        let e = plan(&caps, &read_only(manifest()), "acme").unwrap_err();
        assert!(e.is("runtime.coverage_short"), "{e}");
        assert_eq!(e.args["classes"], crate::msg::Arg::List(vec!["write".into(), "edit".into(), "run_command".into()]));
        assert_eq!(e.str_arg("runtime"), Some("acme"));
        // Web off on a plain task: it runs, with the web classes as the badge's.
        let mut web = manifest();
        web.tools.web = false;
        let p = plan(&caps, &web, "acme").unwrap();
        assert_eq!(p.soft, [Class::WebFetch, Class::WebSearch]);
        assert!(p.restrictions.off.is_empty());
        // A stage on it: refused as a stage.
        assert!(plan(&caps, &staged(manifest()), "acme").unwrap_err().is("runtime.stage_needs_full"));
        // A stage on Claude Code: every class at pre, workflows switched off without ultracode.
        let mut st = staged(manifest());
        st.controls.ultracode = false;
        assert_eq!(plan(&cc, &st, "claude-code").unwrap().restrictions.off, [Class::Workflow]);
    }

    #[test]
    fn stages_need_app_tools() {
        let mut decl = claude();
        decl["app_tools"] = json!({ "via": "none" });
        let (caps, _) = effective(&decl, None, None);
        assert!(!caps.app_tools());
        let e = plan(&caps, &staged(manifest()), "acme").unwrap_err();
        assert!(e.is("runtime.stage_needs_app_tools"), "{e}");
        // A plain task runs on it.
        assert!(plan(&caps, &manifest(), "acme").is_ok());
        // A report that drops the app tools narrows the declared ones.
        let (caps, ignored) = effective(&claude(), None, Some(&json!({ "app_tools": { "via": "none" } })));
        assert!(!caps.app_tools() && ignored.is_empty());
    }

    #[test]
    fn violations() {
        let (cc, _) = effective(&claude(), None, Some(&json!({ "gate": { "coverage": { "web_fetch": "off" } } })));
        let mut l = Ledger::default();
        // A successful result nobody decided, of a class at pre: a violation, once.
        l.call("c1", Class::Write);
        assert_eq!(l.result("c1", false, &cc), Some(Violation { class: Class::Write, level: Level::Pre }));
        assert_eq!(l.result("c1", false, &cc), None);
        // Decided (allowed, denied or deferred): none.
        l.call("c2", Class::Write);
        l.decided("c2");
        assert_eq!(l.result("c2", false, &cc), None);
        // A failed result is none: the runtime refused a tool it does not offer, nothing ran.
        l.call("c3", Class::WebFetch);
        assert_eq!(l.result("c3", true, &cc), None);
        // An observed call at pre or off: a violation, and its result is not counted again.
        assert_eq!(l.observed("c4", Class::WebFetch, &cc), Some(Violation { class: Class::WebFetch, level: Level::Off }));
        assert_eq!(l.result("c4", false, &cc), None);
        // A result for a call the core never saw named: nothing to judge.
        assert_eq!(l.result("c5", false, &cc), None);
        // At ask or observe a call may run unasked: recorded, not a violation.
        let (partial, _) = effective(&partial(), None, None);
        let mut l = Ledger::default();
        assert_eq!(l.observed("c6", Class::Write, &partial), None);
        l.call("c7", Class::Write);
        assert_eq!(l.result("c7", false, &partial), None);
        // The ledger keeps at most LEDGER_MAX calls: the oldest go first.
        let mut l = Ledger::default();
        for i in 0..=LEDGER_MAX {
            l.call(&format!("k{i}"), Class::Read);
        }
        assert_eq!(l.result("k0", false, &cc), None);
        assert!(l.result(&format!("k{LEDGER_MAX}"), false, &cc).is_some());
    }

    #[test]
    fn controls_and_ops_from_the_record() {
        let (cc, _) = effective(&claude(), None, None);
        let rc = cc.controls();
        assert_eq!((rc.efforts.len(), rc.thinking_off, rc.coupled, rc.fast, rc.workflows), (5, true, false, true, true));
        // pi's column: one knob, no fast mode, no workflows, no model switch in gateway mode (its report).
        let mut pi = claude();
        pi["thinking"] = json!({ "adaptive": true, "off": true, "coupled": true });
        pi["fast"] = json!({ "supported": false });
        pi["workflows"] = json!({ "supported": false });
        pi["background"] = json!({ "supported": false });
        let (pi, _) = effective(&pi, None, Some(&json!({ "model_switch": "none" })));
        assert!(pi.controls().coupled && !pi.offers("fast") && !pi.offers("ultracode") && !pi.offers("model") && !pi.offers("stop_subtask"));
        assert!(pi.offers("effort") && pi.offers("context") && pi.offers("interrupt"));
        // A record without the field: not offered.
        let mut bare = claude();
        bare.as_object_mut().unwrap().remove("effort");
        bare.as_object_mut().unwrap().remove("context");
        let (bare, _) = effective(&bare, None, None);
        assert!(!bare.offers("effort") && !bare.offers("context") && bare.controls().efforts.is_empty());
    }
}
