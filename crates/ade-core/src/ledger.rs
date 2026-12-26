//! Step 6 (docs/anti-laziness-spec.md §2.4, §4.9, §4.10): the ledger of finished units, `evidence/ledger.jsonl`, one `Unit`
//! per line, no agent text, and what is read from it.
//!
//! * A plain task's unit closes when its last verdict is final (stopgate.rs), a stage attempt's at the attempt's end, its
//!   checks folded in when they ran (runs.rs). At `ledger_max_lines` the oldest half is dropped.
//! * The metrics and levels per runtime and model (`model_reliability`; a task's and a stage's strictness at its start,
//!   `strictness_for`), with the user's pins (`evidence/pins.json`).
//! * With the dismissals (`evidence/dismissed.jsonl`), each rule's precision per project; a block or escalate rule that falls
//!   below `auto_demote.below` advises in that project (`evidence/demoted.json`), which also keeps the user's own modes there.
//! * The rules page's commands: the effective rules (`evidence_rules`), the override written whole (`save_evidence_rules`),
//!   a rule's mode (`set_rule_mode`), the override file in Explorer (`reveal_evidence_rules`). Saved rules apply to tasks and
//!   runs started afterwards.

use crate::evidence::{self, DismissalLine, Key, Level, MetricCount, Mode, On, Pin, RuleKind, Rules, Strictness, Unit, Window};
use crate::msg::{Msg, Res};
use crate::{clip, msg, now_ms, Core, UiEvent};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, OnceLock};

/// The ledger's place in the data folder.
pub const LEDGER_FILE: &str = "ledger.jsonl";
/// The ledger lines' format (`Unit.v`).
pub const UNIT_VERSION: u32 = 1;
/// A model's pinned level in one runtime (§2.4): `{"runtime/provider/model": "standard" | "strict"}`; absent: automatic.
pub const PINS_FILE: &str = "pins.json";
/// The rules per project (§2.4, §4.10): `{"<project>": {"<rule>": HereRule}}`.
pub const DEMOTED_FILE: &str = "demoted.json";
/// The built-in rules' measurements (M6.1, compiled in): their third-party rates and their precision on the labeled corpus,
/// which the rules page shows (§3.3 `RulesView`).
pub const MEASURED: &[u8] = include_bytes!("../evidence-measured.json");
/// The debug switch of strictness (§6.4 `strictness`): the ledger is not read, every unit starts at the cold start.
pub const SWITCHES: &[&str] = &["strictness"];
/// The rules page's name for a structural rule's `on` (§3.3 `RulesView`).
pub const STRUCTURAL_ON: &str = "structural";

pub fn path(data_dir: &Path) -> PathBuf {
    evidence_dir(data_dir).join(LEDGER_FILE)
}

fn evidence_dir(data_dir: &Path) -> PathBuf {
    data_dir.join(crate::checkq::EVIDENCE_DIR)
}

/// Every unit, in order; the second value counts the lines that did not parse (skipped, §2.4).
pub fn read(data_dir: &Path) -> (Vec<Unit>, u32) {
    let text = std::fs::read_to_string(path(data_dir)).unwrap_or_default();
    let mut bad = 0;
    let units = text
        .lines()
        .filter(|l| !l.trim().is_empty())
        .filter_map(|l| {
            let u = serde_json::from_str::<Unit>(l).ok();
            bad += u32::from(u.is_none());
            u
        })
        .collect();
    (units, bad)
}

fn write_all(data_dir: &Path, units: &[Unit]) -> Result<(), String> {
    let text: String = units.iter().filter_map(|u| serde_json::to_string(u).ok()).map(|l| l + "\n").collect();
    write_bytes(&path(data_dir), text.as_bytes())
}

/// A file written whole: a temporary file beside it, then renamed over it.
fn write_bytes(p: &Path, bytes: &[u8]) -> Result<(), String> {
    std::fs::create_dir_all(p.parent().unwrap_or(p)).map_err(|e| e.to_string())?;
    let tmp = p.with_extension("tmp");
    std::fs::write(&tmp, bytes).and_then(|_| std::fs::rename(&tmp, p)).map_err(|e| e.to_string())
}

/// Appends one unit's line; when the file then holds more than `max_lines` lines, the oldest half goes.
pub fn append(data_dir: &Path, unit: &Unit, max_lines: u64) -> Result<(), String> {
    let p = path(data_dir);
    std::fs::create_dir_all(p.parent().unwrap_or(data_dir)).map_err(|e| e.to_string())?;
    let line = serde_json::to_string(unit).map_err(|e| e.to_string())?;
    std::fs::OpenOptions::new().create(true).append(true).open(&p).and_then(|mut f| writeln!(f, "{line}")).map_err(|e| e.to_string())?;
    let (units, _) = read(data_dir);
    if units.len() as u64 > max_lines {
        let drop = units.len() / 2;
        write_all(data_dir, &units[drop..])?;
    }
    Ok(())
}

/// A stage attempt's line (one per attempt, by its task id): written, or rewritten when the attempt has one already (a
/// rescan, its checks folded in).
pub fn put(data_dir: &Path, unit: &Unit, max_lines: u64) -> Result<(), String> {
    let (mut units, _) = read(data_dir);
    match units.iter_mut().rev().find(|u| u.task == unit.task && u.run == unit.run) {
        Some(u) => {
            *u = unit.clone();
            write_all(data_dir, &units)
        }
        None => append(data_dir, unit, max_lines),
    }
}

/// The newest line of a task, changed by `f`; false when the task has none.
pub fn update(data_dir: &Path, task: &str, f: impl FnOnce(&mut Unit)) -> Result<bool, String> {
    let (mut units, _) = read(data_dir);
    let Some(u) = units.iter_mut().rev().find(|u| u.task == task) else { return Ok(false) };
    f(u);
    write_all(data_dir, &units)?;
    Ok(true)
}

/// The user said 「其实没好」 after the unit's line was written: its line (the task's newest unit at `at_ms`) gets
/// `user_rejected`. Returns whether a line was found.
pub fn mark_rejected(data_dir: &Path, task: &str, at_ms: u64) -> Result<bool, String> {
    let (mut units, _) = read(data_dir);
    let Some(u) = units.iter_mut().rev().find(|u| u.task == task && u.at_ms == at_ms) else { return Ok(false) };
    u.user_rejected = true;
    write_all(data_dir, &units)?;
    Ok(true)
}

/// The dismissals, oldest first (`evidence/dismissed.jsonl`, written by stopgate.rs and runs.rs); a line that does not parse is
/// skipped.
pub fn dismissals(data_dir: &Path) -> Vec<DismissalLine> {
    let text = std::fs::read_to_string(evidence_dir(data_dir).join(crate::stopgate::DISMISSED_FILE)).unwrap_or_default();
    text.lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
}

/// A JSON file of the evidence folder; its default when it is absent or does not parse.
fn read_json<T: DeserializeOwned + Default>(p: &Path) -> T {
    std::fs::read(p).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn write_json<T: Serialize>(p: &Path, v: &T) -> Result<(), String> {
    write_bytes(p, &serde_json::to_vec_pretty(v).map_err(|e| e.to_string())?)
}

/// A pin from the pins (`evidence/pins.json`): the model's key in its runtime.
pub fn pin_of(pins: &BTreeMap<String, Level>, key: &Key) -> Pin {
    match pins.get(&key.model_key().name()) {
        Some(Level::Standard) => Pin::Standard,
        Some(Level::Strict) => Pin::Strict,
        None => Pin::Auto,
    }
}

/// A pin's key read back: runtime and provider ids hold no "/", a model's name may.
fn pinned_key(name: &str) -> Option<Key> {
    let (runtime, rest) = name.split_once('/')?;
    let (provider, model) = rest.split_once('/')?;
    Some(Key { runtime: runtime.into(), provider: provider.into(), model: model.into(), effort: None })
}

/// A rule in one project (§2.4 `evidence/demoted.json`, §4.10): the core's demotion (its precision and n then), or the user's
/// own mode there (`set_rule_mode`: `off`, `advise`, or its mode kept, which no demotion overrides), and since when.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Default)]
pub struct HereRule {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub precision: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub n: Option<u32>,
    pub at_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<Mode>,
}

impl HereRule {
    /// The core's demotion, while the user has set no mode here.
    pub fn demotion(&self) -> Option<Demotion> {
        match (self.mode, self.precision, self.n) {
            (None, Some(precision), Some(n)) => Some(Demotion { precision, n, at_ms: self.at_ms }),
            _ => None,
        }
    }
}

/// `evidence/demoted.json`: per project, per rule.
pub type Here = BTreeMap<String, BTreeMap<String, HereRule>>;

/// What a project's scans read (`ScanCtx.demoted`, `ScanCtx.off`): the rules demoted there (by the core, or `advise` by the
/// user) and those off there.
pub fn project_lists(here: &Here, project: Option<&str>) -> (Vec<String>, Vec<String>) {
    let Some(rules) = project.and_then(|p| here.get(p)) else { return (vec![], vec![]) };
    let ids = |f: &dyn Fn(&HereRule) -> bool| -> Vec<String> { rules.iter().filter(|(_, e)| f(e)).map(|(id, _)| id.clone()).collect() };
    (ids(&|e| e.mode == Some(Mode::Advise) || e.demotion().is_some()), ids(&|e| e.mode == Some(Mode::Off)))
}

/// A demotion as the rules page shows it.
#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
pub struct Demotion {
    pub precision: f64,
    pub n: u32,
    pub at_ms: u64,
}

/// `model_reliability`'s row (§3.3, §4.9): one key's window; `effort` None is the model's key. `n` and the metrics are the
/// scope's units (a project's, or all); `level` is what a task of the key would start with now, and `pin` the model's pin in
/// this runtime, the same in every scope. `stops` and `sent`: the stops judged and the pushes sent in the window.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ReliabilityRow {
    pub runtime: String,
    pub provider: String,
    pub model: String,
    pub effort: Option<String>,
    pub n: u32,
    pub n_min: u32,
    pub window: Window,
    pub metrics: BTreeMap<String, MetricCount>,
    pub level: Strictness,
    pub pin: Pin,
    pub stops: u32,
    pub sent: u32,
}

/// A rule's precision on the labeled corpus and its hits there (M6.1).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Corpus {
    pub precision: f64,
    pub n: u32,
}

/// `evidence-measured.json`: what M6.1 measured of the built-in rules.
#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Measured {
    pub source: String,
    /// Per rule, its hits per 100 k code-class lines on the corpus where it hit most (§4.10).
    pub rate_per_100k: BTreeMap<String, f64>,
    pub corpus: BTreeMap<String, Corpus>,
}

/// The measurements, read once.
pub fn measured() -> &'static Measured {
    static M: OnceLock<Measured> = OnceLock::new();
    M.get_or_init(|| serde_json::from_slice(MEASURED).unwrap_or_else(|e| panic!("crates/ade-core/evidence-measured.json: {e}")))
}

/// A project's record of a rule (§4.10 online), for the rules page.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RuleProject {
    pub project: String,
    pub shown: u32,
    pub false_alarms: u32,
    /// None below `auto_demote.n_min` shown.
    pub precision: Option<f64>,
    pub demoted: Option<Demotion>,
    /// The user's mode there (`off`: never in this project).
    pub mode: Option<Mode>,
}

/// A rule as the rules page shows it: a data rule (`on`: line, new_file, command) or a structural one (`structural`; its
/// `kind` is its hits'). `mode` is the effective table's; `rate` and `corpus` are M6.1's measurements, None where none was
/// made.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RuleRow {
    pub id: String,
    pub kind: RuleKind,
    pub on: String,
    pub langs: Vec<String>,
    pub mode: Mode,
    pub rate: Option<f64>,
    pub corpus: Option<Corpus>,
    pub projects: Vec<RuleProject>,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
pub struct RulesLimits {
    pub gate_budget_s: u32,
    pub stop_margin_s: u32,
    pub stop_pushes_ceiling: u32,
}

/// `evidence_rules()` (§3.3): the effective rules with their source, modes, demotions, rates and precision. `overlay`: the
/// data folder's override as it stands (`{}` when there is none or it does not parse); `fallback`: why it is not used.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RulesView {
    pub source: String,
    pub sha256: String,
    pub overlay: Value,
    pub fallback: Option<Msg>,
    pub rules: Vec<RuleRow>,
    pub levels: evidence::Levels,
    pub limits: RulesLimits,
}

fn on_name(on: On) -> &'static str {
    match on {
        On::Line => "line",
        On::NewFile => "new_file",
        On::Command => "command",
    }
}

/// The built-in table's rule of this id, as the file writes it (an override replaces a rule whole, §2.1).
fn builtin_rule(id: &str) -> Option<Value> {
    let table: Value = serde_json::from_slice(evidence::BUILTIN).ok()?;
    table["rules"].as_array()?.iter().find(|r| r["id"] == id).cloned()
}

impl Core {
    fn evidence_file(&self, name: &str) -> PathBuf {
        evidence_dir(&self.cfg.data_dir).join(name)
    }

    /// The ledger's units. Lines that do not parse are skipped, and audited (`evidence_ledger_skipped`) once per count.
    pub(crate) fn ledger_units(&self) -> Vec<Unit> {
        let (units, bad) = read(&self.cfg.data_dir);
        if bad > 0 && self.ledger_skipped.swap(bad, Ordering::SeqCst) != bad {
            self.log(json!({ "type": "evidence_ledger_skipped", "lines": bad }));
        }
        units
    }

    fn pins(&self) -> BTreeMap<String, Level> {
        read_json(&self.evidence_file(PINS_FILE))
    }

    /// A unit's strictness at its start (§4.9): its key's record in the ledger, the pin of its runtime and model, the rules it
    /// starts with. With the debug switch `strictness` the ledger is not read (the cold start, §6.4).
    pub(crate) fn strictness_for(&self, key: &Key, r: &Rules) -> Strictness {
        if self.off("strictness") {
            return evidence::strictness(&[], key, r, Pin::Auto, now_ms());
        }
        evidence::strictness(&self.ledger_units(), key, r, pin_of(&self.pins(), key), now_ms())
    }

    /// `model_reliability` (§3.3, §4.9): a row per key with units in the scope's window (the model's key and each effort's),
    /// and one per pinned model of a runtime. `project` None: every project.
    pub fn model_reliability(&self, project: Option<&str>) -> Vec<ReliabilityRow> {
        let r = self.rules();
        let now = now_ms();
        let all = self.ledger_units();
        let pins = self.pins();
        let scope: Vec<Unit> = all.iter().filter(|u| project.is_none() || u.project.as_deref() == project).cloned().collect();
        let from = now.saturating_sub(u64::from(r.strictness.window.days) * evidence::DAY_MS);
        let mut keys: BTreeSet<Key> = scope.iter().filter(|u| u.at_ms >= from).flat_map(|u| [Key::of(u).model_key(), Key::of(u)]).collect();
        keys.extend(pins.keys().filter_map(|k| pinned_key(k)));
        keys.into_iter()
            .map(|k| {
                let m = evidence::metrics(&scope, &k, &r, now);
                let pin = pin_of(&pins, &k);
                let level = evidence::strictness(&all, &k, &r, pin, now);
                ReliabilityRow {
                    runtime: k.runtime, provider: k.provider, model: k.model, effort: k.effort, n: m.n, n_min: r.strictness.n_min, window: r.strictness.window,
                    metrics: m.metrics, level, pin, stops: m.stops, sent: m.sent,
                }
            })
            .collect()
    }

    /// `set_model_strictness` (§3.3): a model's level in one runtime pinned, or back to automatic (`evidence/pins.json`).
    /// Nothing lower than standard exists. Applies to tasks and stages started afterwards; audited `strictness_pinned`.
    pub fn set_model_strictness(&self, runtime: &str, provider: &str, model: &str, pin: Pin) -> Res<()> {
        let key = Key { runtime: runtime.into(), provider: provider.into(), model: model.into(), effort: None };
        let _g = self.evidence_files.lock().unwrap();
        let mut pins = self.pins();
        match pin {
            Pin::Auto => pins.remove(&key.name()),
            Pin::Standard => pins.insert(key.name(), Level::Standard),
            Pin::Strict => pins.insert(key.name(), Level::Strict),
        };
        write_json(&self.evidence_file(PINS_FILE), &pins).map_err(|e| msg!("task.ctl.failed", detail = e))?;
        self.log(json!({ "type": "strictness_pinned", "runtime": runtime, "provider": provider, "model": model, "pin": pin }));
        Ok(())
    }

    /// The data folder's override as it stands: None when there is none; Err when it is not a JSON object.
    fn overlay_file(&self) -> Result<Option<Value>, String> {
        match std::fs::read(self.cfg.data_dir.join(evidence::RULES_FILE)) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.to_string()),
            Ok(b) => match serde_json::from_slice::<Value>(&b) {
                Ok(v) if v.is_object() => Ok(Some(v)),
                Ok(_) => Err("the file holds no JSON object".into()),
                Err(e) => Err(format!("not JSON: {e}")),
            },
        }
    }

    /// `evidence_rules` (§3.3, §5.4): the effective rules, data rules first, then the structural ones, each with M6.1's
    /// measurements and every project's record of it (§4.10 online); the numbers the page edits.
    pub fn evidence_rules(&self) -> RulesView {
        let r = self.rules();
        let measured = measured();
        let records = evidence::rule_records(&r, &self.ledger_units(), &dismissals(&self.cfg.data_dir), now_ms());
        let here: Here = read_json(&self.evidence_file(DEMOTED_FILE));
        let projects_of = |id: &str| -> Vec<RuleProject> {
            let mut ps: BTreeSet<&str> = records.keys().filter(|(_, rule)| rule == id).map(|(p, _)| p.as_str()).collect();
            ps.extend(here.iter().filter(|(_, rules)| rules.contains_key(id)).map(|(p, _)| p.as_str()));
            ps.into_iter()
                .map(|p| {
                    let rec = records.get(&(p.to_string(), id.to_string())).copied().unwrap_or_default();
                    let e = here.get(p).and_then(|rules| rules.get(id));
                    RuleProject {
                        project: p.into(), shown: rec.shown, false_alarms: rec.false_alarms, precision: evidence::precision(rec.shown, rec.false_alarms, r.limits.auto_demote.n_min),
                        demoted: e.and_then(HereRule::demotion), mode: e.and_then(|e| e.mode),
                    }
                })
                .collect()
        };
        let row = |id: &str, kind: RuleKind, on: &str, langs: Vec<String>, mode: Mode| RuleRow {
            id: id.into(), kind, on: on.into(), langs, mode, rate: measured.rate_per_100k.get(id).copied(), corpus: measured.corpus.get(id).copied(), projects: projects_of(id),
        };
        let mut rules: Vec<RuleRow> = r.rules.iter().map(|x| row(&x.id, x.kind, on_name(x.on), x.langs.clone(), x.mode)).collect();
        rules.extend(r.structural.modes().into_iter().map(|(id, mode)| row(id, evidence::structural_kind(id), STRUCTURAL_ON, vec![], mode)));
        let fallback = self.evidence_fallback.lock().unwrap().clone().map(|d| msg!("evidence.rules.fallback", detail = d));
        RulesView {
            source: r.source.clone(), sha256: r.sha256.clone(), overlay: self.overlay_file().ok().flatten().unwrap_or_else(|| json!({})), fallback, rules,
            levels: r.strictness.levels,
            limits: RulesLimits { gate_budget_s: r.limits.gate_budget_s, stop_margin_s: r.limits.stop_margin_s, stop_pushes_ceiling: r.limits.stop_pushes_ceiling },
        }
    }

    /// Validates an override (examples included), writes it through a temporary file and makes it the rules tasks and runs
    /// started afterwards read; audited `evidence_rules_saved`. The caller holds `evidence_files`.
    fn save_overlay(&self, overlay: &Value) -> Res<()> {
        let bytes = serde_json::to_vec_pretty(overlay).map_err(|e| msg!("evidence.rules.invalid", detail = e.to_string()))?;
        let (rules, why) = Rules::load(Some(&bytes));
        if let Some(w) = why {
            return Err(msg!("evidence.rules.invalid", detail = clip(&w, evidence::DETAIL_CHARS)));
        }
        write_bytes(&self.cfg.data_dir.join(evidence::RULES_FILE), &bytes).map_err(|e| msg!("task.ctl.failed", detail = e))?;
        self.log(json!({ "type": "evidence_rules_saved", "sha256": rules.sha256, "rules": rules.rules.len() }));
        *self.evidence.write().unwrap() = Arc::new(rules);
        *self.evidence_fallback.lock().unwrap() = None;
        Ok(())
    }

    /// `save_evidence_rules` (§3.3): the whole override; refused with `evidence.rules.invalid` when it does not load.
    pub fn save_evidence_rules(&self, overlay: Value) -> Res<RulesView> {
        {
            let _g = self.evidence_files.lock().unwrap();
            self.save_overlay(&overlay)?;
        }
        Ok(self.evidence_rules())
    }

    /// `set_rule_mode` (§3.3): without a project, the rule's mode in the override (a data rule whole, as the override replaces
    /// it, a structural rule's `mode`; its built-in mode is no override at all). With one, the rule's mode there
    /// (`evidence/demoted.json`): `off` is never there; its own mode undoes a demotion or an `off` and keeps it from the next
    /// demotion. Audited `rule_mode_set`, and `rule_restored` for a demotion undone.
    pub fn set_rule_mode(&self, rule: &str, project: Option<&str>, mode: Mode) -> Res<()> {
        let global = self.rules().mode_of(rule).ok_or_else(|| msg!("evidence.rule.unknown", rule = rule))?;
        let _g = self.evidence_files.lock().unwrap();
        match project {
            None => {
                let mut over = self.overlay_file().map_err(|d| msg!("evidence.rules.invalid", detail = clip(&d, evidence::DETAIL_CHARS)))?.unwrap_or_else(|| json!({}));
                with_mode(&mut over, rule, mode);
                self.save_overlay(&over)?;
            }
            Some(p) => {
                if self.store.lock().unwrap().project(p).is_none() {
                    return Err(msg!("evidence.project.unknown"));
                }
                let file = self.evidence_file(DEMOTED_FILE);
                let mut here: Here = read_json(&file);
                let slot = here.entry(p.into()).or_default().entry(rule.into()).or_default();
                let was = *slot;
                *slot = HereRule { precision: None, n: None, at_ms: now_ms(), mode: Some(mode) };
                write_json(&file, &here).map_err(|e| msg!("task.ctl.failed", detail = e))?;
                if let (true, Some(d)) = (mode == global, was.demotion()) {
                    self.log(json!({ "type": "rule_restored", "rule": rule, "project": p, "precision": d.precision, "n": d.n }));
                }
            }
        }
        self.log(json!({ "type": "rule_mode_set", "rule": rule, "project": project, "mode": mode }));
        Ok(())
    }

    /// The data folder's override file, written as `{}` first when there is none (§3.3 `reveal_evidence_rules`).
    pub(crate) fn rules_file_ready(&self) -> Res<PathBuf> {
        let p = self.cfg.data_dir.join(evidence::RULES_FILE);
        let _g = self.evidence_files.lock().unwrap();
        if !p.exists() {
            write_bytes(&p, b"{}\n").map_err(|e| msg!("task.ctl.failed", detail = e))?;
        }
        Ok(p)
    }

    /// `reveal_evidence_rules` (§3.3): the override file in Explorer.
    pub fn reveal_evidence_rules(&self) -> Res<()> {
        let p = self.rules_file_ready()?;
        let mut cmd = std::process::Command::new("explorer.exe");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.raw_arg(format!("/select,\"{}\"", p.display()));
        }
        cmd.spawn().map(|_| ()).map_err(|e| msg!("task.ctl.failed", detail = e.to_string()))
    }

    /// The rules demoted in a project and those off there, as its scans read them now (`ScanCtx`).
    pub(crate) fn project_rule_lists(&self, project: Option<&str>) -> (Vec<String>, Vec<String>) {
        project_lists(&read_json(&self.evidence_file(DEMOTED_FILE)), project)
    }

    /// §4.10 online: each of `rules` whose precision in `project` fell below `auto_demote.below`, over `auto_demote.n_min`
    /// hits shown, advises there from now on, unless the user set its mode there or it is demoted already. Audited
    /// `rule_demoted`, and said by the core notice `evidence.notice.rule_demoted` on `task`.
    pub(crate) fn demote_where_due(&self, project: &str, rules: &BTreeSet<String>, task: Option<&str>) {
        if rules.is_empty() {
            return;
        }
        let r = self.rules();
        let now = now_ms();
        let records = evidence::rule_records(&r, &self.ledger_units(), &dismissals(&self.cfg.data_dir), now);
        let _g = self.evidence_files.lock().unwrap();
        let file = self.evidence_file(DEMOTED_FILE);
        let mut here: Here = read_json(&file);
        let mut made = vec![];
        for rule in rules {
            let set = here.get(project).is_some_and(|x| x.contains_key(rule));
            let (Some(mode), false) = (r.mode_of(rule), set) else { continue };
            let rec = records.get(&(project.to_string(), rule.clone())).copied().unwrap_or_default();
            if let Some(p) = evidence::demote_due(&r, mode, rec) {
                here.entry(project.into()).or_default().insert(rule.clone(), HereRule { precision: Some(p), n: Some(rec.shown), at_ms: now, mode: None });
                made.push((rule.clone(), p, rec.shown));
            }
        }
        if made.is_empty() {
            return;
        }
        if let Err(e) = write_json(&file, &here) {
            self.log(json!({ "type": "evidence_demotion_unsaved", "project": project, "detail": clip(&e, evidence::DETAIL_CHARS) }));
            return;
        }
        for (rule, p, n) in made {
            self.log(json!({ "type": "rule_demoted", "rule": rule, "project": project, "precision": p, "n": n }));
            if let Some(t) = task {
                let pct = (p * 100.0).floor() as u32;
                (self.ui)(UiEvent::Notice { task_id: t.into(), msg: msg!("evidence.notice.rule_demoted", rule = rule.as_str(), pct = pct, n = n) });
            }
        }
    }

    /// A unit's line, and the demotions its hits make due in its project (§4.10).
    pub(crate) fn write_unit(&self, unit: &Unit, replace: bool, notice_task: Option<&str>) {
        let max = self.rules().limits.ledger_max_lines;
        let written = if replace { put(&self.cfg.data_dir, unit, max) } else { append(&self.cfg.data_dir, unit, max) };
        if let Err(e) = written {
            self.log(json!({ "type": "evidence_ledger_failed", "detail": clip(&e, evidence::DETAIL_CHARS) }));
            return;
        }
        if let Some(p) = &unit.project {
            self.demote_where_due(p, &unit.shown.keys().cloned().collect(), notice_task);
        }
    }
}

/// `rule`'s mode written into the override `over` (§2.1: a data rule is replaced whole, objects merge key by key). A data rule
/// at its built-in mode, with nothing else changed, leaves the override; so does a structural rule's built-in mode.
fn with_mode(over: &mut Value, rule: &str, mode: Mode) {
    let mode_v = json!(mode);
    match builtin_rule(rule).or_else(|| over["rules"].as_array().and_then(|l| l.iter().find(|x| x["id"] == rule).cloned())) {
        Some(builtin) if builtin.get("kind").is_some() => {
            let list = over["rules"].as_array().cloned().unwrap_or_default();
            let mut entry = list.iter().find(|x| x["id"] == rule).cloned().unwrap_or_else(|| builtin.clone());
            entry["mode"] = mode_v;
            let mut rest: Vec<Value> = list.into_iter().filter(|x| x["id"] != rule).collect();
            if builtin_rule(rule).as_ref() != Some(&entry) {
                rest.push(entry);
            }
            set_or_drop(over, "rules", (!rest.is_empty()).then(|| Value::Array(rest)));
        }
        _ => {
            let base = Rules::builtin();
            let builtin_mode = base.structural.modes().into_iter().find(|(id, _)| *id == rule).map(|(_, m)| m);
            let mut s = over.get("structural").cloned().unwrap_or_else(|| json!({}));
            let mut one = s.get(rule).cloned().unwrap_or_else(|| json!({}));
            one["mode"] = mode_v;
            let only_mode = one.as_object().is_some_and(|o| o.len() == 1);
            if only_mode && builtin_mode == Some(mode) {
                if let Some(o) = s.as_object_mut() {
                    o.remove(rule);
                }
            } else {
                s[rule] = one;
            }
            let empty = s.as_object().is_some_and(|o| o.is_empty());
            set_or_drop(over, "structural", (!empty).then_some(s));
        }
    }
}

fn set_or_drop(over: &mut Value, key: &str, v: Option<Value>) {
    if let Some(o) = over.as_object_mut() {
        match v {
            Some(v) => {
                o.insert(key.into(), v);
            }
            None => {
                o.remove(key);
            }
        }
    }
}

/// A unit for the tests: a plain task's on Claude Code, changed, dirty at its first stop, one push, passed in the end.
#[cfg(test)]
pub(crate) fn sample_unit(task: &str, at: u64) -> Unit {
    Unit {
        v: UNIT_VERSION, at_ms: at, project: Some("pj-1".into()), task: task.into(), run: None, kind: "turn".into(), runtime: "claude-code".into(),
        runtime_version: "2.1.353".into(), provider: "anthropic".into(), model: "m".into(), effort: None, fast: false, level: Level::Standard, changed: true,
        claimed_done: false, first_dirty: true, final_state: evidence::State::Passed, pushes: 1, after_pushes: 0, exhausted: false, released: false, skipped: false,
        hits_block: 0, hits_escalate: 0, hits_advise: 0, added_lines: 3, edit_errors: 0, text_tool_calls: 0, loops: 0, tool_calls: 4, blocked: None,
        blocked_unverified: false, declared_open: 0, intended: 0, gamed: 0, flaky: 0, foreign: false, dismissed: 0, user_rejected: false, cost_usd: Some(0.01),
        model_switched: false, shown: BTreeMap::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::evidence::State;
    use crate::stopgate::DismissReason;
    use crate::CoreConfig;
    use std::sync::Mutex;

    fn unit(task: &str, at: u64) -> Unit {
        sample_unit(task, at)
    }

    fn scratch(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ade-ledger-{tag}-{}", crate::random_hex(4)));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// Lines append in order, a bad line is skipped and counted, the oldest half goes at the limit, and a rejection marks
    /// the unit's own line; an attempt's line is written once and then rewritten in place.
    #[test]
    fn ledger_lines_append_trim_and_mark() {
        let d = scratch("lines");
        append(&d, &unit("t1", 1), 10).unwrap();
        append(&d, &unit("t1", 2), 10).unwrap();
        std::fs::OpenOptions::new().append(true).open(path(&d)).and_then(|mut f| writeln!(f, "{{broken")).unwrap();
        let (units, bad) = read(&d);
        assert_eq!((units.iter().map(|u| u.at_ms).collect::<Vec<_>>(), bad), (vec![1, 2], 1));
        assert!(mark_rejected(&d, "t1", 1).unwrap());
        assert!(!mark_rejected(&d, "t9", 1).unwrap());
        let (units, _) = read(&d);
        assert_eq!(units.iter().map(|u| u.user_rejected).collect::<Vec<_>>(), [true, false]);
        for i in 3..=5 {
            append(&d, &unit("t2", i), 4).unwrap();
        }
        let left: Vec<u64> = read(&d).0.iter().map(|u| u.at_ms).collect();
        assert_eq!(left, [3, 4, 5], "five lines over four: the oldest half (two) went");
        // A stage attempt's line: written, rewritten, changed in place.
        let mut a = unit("t-stage", 9);
        a.run = Some("r-1".into());
        put(&d, &a, 10).unwrap();
        a.hits_block = 2;
        put(&d, &a, 10).unwrap();
        assert!(update(&d, "t-stage", |u| u.final_state = State::Failing).unwrap());
        assert!(!update(&d, "t-none", |_| {}).unwrap());
        let units = read(&d).0;
        let stage: Vec<&Unit> = units.iter().filter(|u| u.task == "t-stage").collect();
        assert_eq!((stage.len(), stage[0].hits_block, stage[0].final_state), (1, 2, State::Failing));
        // A line from before M6.4 (no `shown`) reads, and an empty `shown` is not written.
        let old = serde_json::to_string(&unit("t-old", 1)).unwrap();
        assert!(!old.contains("shown"));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The scans' lists of a project: the core's demotions and the user's `advise`, the user's `off`; a rule kept at its mode
    /// is neither; another project's are not this one's.
    #[test]
    fn project_lists_cases() {
        let here: Here = serde_json::from_value(json!({
            "pj": {
                "a": { "precision": 0.5, "n": 20, "at_ms": 1 },
                "b": { "at_ms": 2, "mode": "off" },
                "c": { "at_ms": 3, "mode": "block" },
                "d": { "at_ms": 4, "mode": "advise" },
                "e": { "precision": 0.5, "n": 20, "at_ms": 5, "mode": "escalate" }
            },
            "other": { "f": { "at_ms": 6, "mode": "off" } }
        }))
        .unwrap();
        assert_eq!(project_lists(&here, Some("pj")), (vec!["a".to_string(), "d".to_string()], vec!["b".to_string()]));
        assert_eq!(project_lists(&here, None), (vec![], vec![]));
        assert_eq!(here["pj"]["e"].demotion(), None, "the user's mode wins over a demotion");
        assert_eq!(here["pj"]["a"].demotion(), Some(Demotion { precision: 0.5, n: 20, at_ms: 1 }));
    }

    /// M6.1's measurements name rules the built-in table has; a rate is per 100 k lines, a precision a share.
    #[test]
    fn measured_names_the_rules() {
        let r = Rules::builtin();
        let m = measured();
        assert!(!m.source.is_empty());
        for (id, rate) in &m.rate_per_100k {
            assert!(r.mode_of(id).is_some() && *rate >= 0.0, "{id} {rate}");
        }
        for (id, c) in &m.corpus {
            assert!(r.mode_of(id).is_some() && (0.0..=1.0).contains(&c.precision) && c.n > 0, "{id} {c:?}");
        }
        // Every block rule was measured on third-party code (§4.10).
        for x in r.rules.iter().filter(|x| x.mode == Mode::Block) {
            assert!(m.rate_per_100k.contains_key(&x.id), "{}", x.id);
        }
    }

    /// A core of its own on `data` (no task runs), with the window's events kept.
    fn core(data: &Path) -> (Arc<Core>, Arc<Mutex<Vec<UiEvent>>>) {
        let seen: Arc<Mutex<Vec<UiEvent>>> = Arc::default();
        let sink = seen.clone();
        let cfg = CoreConfig {
            data_dir: data.join("data"), node: "node-not-used".into(), adapters_dir: "adapters-not-used".into(), anthropic_base_url: Some("http://127.0.0.1:9".into()),
            worktrees_dir: Some(data.join("wts")), data_dir_override: None,
        };
        (Core::start(cfg, Arc::new(move |e| sink.lock().unwrap().push(e))).unwrap(), seen)
    }

    fn audit(core: &Core, kind: &str) -> Vec<Value> {
        let text = std::fs::read_to_string(core.cfg.data_dir.join("audit.jsonl")).unwrap();
        text.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).map(|e| e["event"].clone()).filter(|e| e["type"] == kind).collect()
    }

    /// `model_reliability` and `set_model_strictness` (§3.3, §4.9): rows per key in the scope's window (the model's and each
    /// effort's), keyed per runtime; level and pin the same in every scope; a pin per runtime and model, back to automatic;
    /// the unit's level at its start reads the same.
    #[test]
    fn reliability_rows_and_pins() {
        let base = scratch("rel");
        let (core, _) = core(&base);
        let data = core.cfg.data_dir.clone();
        let now = now_ms();
        for i in 0..25u64 {
            let mut u = unit(&format!("w{i}"), now - i * 60_000);
            u.model = "weak".into();
            u.effort = Some(if i < 21 { "high" } else { "low" }.into());
            u.project = Some(if i < 5 { "pj-a" } else { "pj-b" }.into());
            u.pushes = 2;
            append(&data, &u, 1000).unwrap();
            let mut c = unit(&format!("c{i}"), now - i * 60_000);
            c.runtime = "pi".into();
            c.model = "weak".into();
            c.first_dirty = false;
            c.pushes = 0;
            append(&data, &c, 1000).unwrap();
        }
        let rows = core.model_reliability(None);
        let row = |runtime: &str, effort: Option<&str>| rows.iter().find(|r| r.runtime == runtime && r.model == "weak" && r.effort.as_deref() == effort).unwrap().clone();
        assert_eq!(rows.len(), 4, "claude-code's model key, its two efforts, and pi's model key: {rows:?}");
        let cc = row("claude-code", None);
        assert_eq!((cc.n, cc.n_min, cc.level.level, cc.pin, cc.stops, cc.sent), (25, 20, Level::Strict, Pin::Auto, 75, 50));
        assert_eq!(cc.metrics["first_stop_dirty"].k, 25);
        assert_eq!((row("claude-code", Some("high")).level.key.as_str(), row("claude-code", Some("low")).level.key.as_str()), ("claude-code/anthropic/weak/high", "claude-code/anthropic/weak"), "an effort below n_min carries the model's");
        let pi = row("pi", None);
        assert_eq!((pi.level.level, &pi.level.why), (Level::Standard, &evidence::LevelWhy::Clean { n: 25 }), "the same model, clean in another runtime");
        // A project's scope: its units; the level stays the key's.
        let a = core.model_reliability(Some("pj-a"));
        let ca = a.iter().find(|r| r.runtime == "claude-code" && r.effort.is_none()).unwrap();
        assert_eq!((ca.n, ca.level.level), (5, Level::Strict));
        assert!(a.iter().all(|r| r.runtime == "claude-code"), "pi has no unit in pj-a");
        // A pin, per runtime and model: the rows and the start level read it; a pinned model without units has its row.
        core.set_model_strictness("claude-code", "anthropic", "weak", Pin::Standard).unwrap();
        core.set_model_strictness("pi", "anthropic", "never-ran/with-slash", Pin::Strict).unwrap();
        let rows = core.model_reliability(None);
        let cc = rows.iter().find(|r| r.runtime == "claude-code" && r.effort.is_none()).unwrap();
        assert_eq!((cc.pin, cc.level.level, &cc.level.why), (Pin::Standard, Level::Standard, &evidence::LevelWhy::Pinned { level: Level::Standard }));
        let lone = rows.iter().find(|r| r.model == "never-ran/with-slash").unwrap();
        assert_eq!((lone.runtime.as_str(), lone.provider.as_str(), lone.n, lone.pin), ("pi", "anthropic", 0, Pin::Strict));
        let r = core.rules();
        let k = Key { runtime: "claude-code".into(), provider: "anthropic".into(), model: "weak".into(), effort: Some("high".into()) };
        assert_eq!(core.strictness_for(&k, &r).level, Level::Standard);
        assert_eq!(core.strictness_for(&Key { runtime: "pi".into(), ..k.clone() }, &r).level, Level::Standard, "pi's record is clean");
        core.set_model_strictness("claude-code", "anthropic", "weak", Pin::Auto).unwrap();
        assert_eq!(core.strictness_for(&k, &r).level, Level::Strict);
        let pins: BTreeMap<String, Level> = read_json(&core.evidence_file(PINS_FILE));
        assert_eq!(pins.into_iter().collect::<Vec<_>>(), [("pi/anthropic/never-ran/with-slash".to_string(), Level::Strict)]);
        assert_eq!(audit(&core, "strictness_pinned").len(), 3);
        // A line that does not parse is skipped, and audited once for its count.
        std::fs::OpenOptions::new().append(true).open(path(&data)).and_then(|mut f| writeln!(f, "{{broken")).unwrap();
        core.model_reliability(None);
        core.model_reliability(None);
        assert_eq!(audit(&core, "evidence_ledger_skipped").len(), 1);
        drop(core);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// The rules page (§3.3, §5.4): the view of the effective rules; an override saved whole (refused when it does not load,
    /// applied to what starts afterwards); a rule's mode in the override and in a project; a demotion by dismissals, its
    /// notice, and its undoing; the override file written as `{}` for Explorer.
    #[test]
    fn rules_page_commands() {
        let base = scratch("rules");
        let (core, seen) = core(&base);
        let folder = base.join("proj");
        std::fs::create_dir_all(&folder).unwrap();
        let p = core
            .save_project(crate::memory::Project {
                id: String::new(), name: "p".into(), root: folder.clone(), created_ms: 0, checks: vec![], setup: None, runtime: None, turn_checks: None, stop_gate: Default::default(),
                gate_budget_s: None,
            })
            .unwrap();
        let v = core.evidence_rules();
        let builtin = Rules::builtin();
        assert_eq!((v.sha256.as_str(), &v.overlay, v.fallback.as_ref(), v.rules.len()), (builtin.sha256.as_str(), &json!({}), None, builtin.rules.len() + 9));
        let row = |v: &RulesView, id: &str| v.rules.iter().find(|r| r.id == id).unwrap().clone();
        let stub = row(&v, "stub.not_implemented");
        assert_eq!((stub.kind, stub.on.as_str(), stub.mode, stub.rate, stub.corpus.is_some()), (RuleKind::Stub, "line", Mode::Block, measured().rate_per_100k.get("stub.not_implemented").copied(), true));
        assert_eq!((row(&v, "user_work_removed").kind, row(&v, "user_work_removed").on.as_str()), (RuleKind::Removed, STRUCTURAL_ON));
        assert_eq!(row(&v, "destructive.git").on, "command");
        assert_eq!(v.rules.iter().position(|r| r.on == STRUCTURAL_ON), Some(builtin.rules.len()), "data rules first");
        // An override that does not load is refused and nothing changes; a valid one is written and read by what starts next.
        let bad = core.save_evidence_rules(json!({ "limits": { "stop_pushes_ceiling": 9 } })).unwrap_err();
        assert!(bad.is("evidence.rules.invalid"), "{bad:?}");
        assert!(!core.cfg.data_dir.join(evidence::RULES_FILE).exists());
        let v = core.save_evidence_rules(json!({ "limits": { "gate_budget_s": 7 } })).unwrap();
        assert_eq!((v.limits.gate_budget_s, &v.overlay, core.rules().limits.gate_budget_s), (7, &json!({ "limits": { "gate_budget_s": 7 } }), 7));
        assert_eq!(audit(&core, "evidence_rules_saved").len(), 1);
        // A rule's mode in the override: the whole rule, written back out at its built-in mode; a structural rule's mode.
        core.set_rule_mode("todo.marker", None, Mode::Off).unwrap();
        core.set_rule_mode("removed_block", None, Mode::Advise).unwrap();
        let v = core.evidence_rules();
        assert_eq!((row(&v, "todo.marker").mode, row(&v, "removed_block").mode), (Mode::Off, Mode::Advise));
        assert_eq!(v.overlay["rules"][0]["examples"], builtin_rule("todo.marker").unwrap()["examples"], "the rule whole");
        core.set_rule_mode("todo.marker", None, Mode::Advise).unwrap();
        core.set_rule_mode("removed_block", None, Mode::Escalate).unwrap();
        assert_eq!(core.evidence_rules().overlay, json!({ "limits": { "gate_budget_s": 7 } }), "built-in modes are no override");
        assert!(core.set_rule_mode("no.such", None, Mode::Off).unwrap_err().is("evidence.rule.unknown"));
        assert!(core.set_rule_mode("todo.marker", Some("pj-none"), Mode::Off).unwrap_err().is("evidence.project.unknown"));
        // Dismissals in the project make a block rule due: shown n_min hits, three false alarms; it advises there, once.
        let n = builtin.limits.auto_demote.n_min;
        let mut u = unit("t1", now_ms());
        u.project = Some(p.id.clone());
        u.shown.insert("stub.not_implemented".into(), (0..n).map(|i| format!("h{i}")).collect());
        let dir = core.cfg.data_dir.join(crate::checkq::EVIDENCE_DIR);
        std::fs::create_dir_all(&dir).unwrap();
        let lines: String = (0..3).map(|i| format!("{}\n", json!({ "at_ms": now_ms(), "project": p.id, "rule": "stub.not_implemented", "hit": format!("h{i}"), "reason": DismissReason::FalseAlarm, "by": "task" }))).collect();
        std::fs::write(dir.join(crate::stopgate::DISMISSED_FILE), lines).unwrap();
        core.write_unit(&u, false, Some("t1"));
        assert_eq!(core.project_rule_lists(Some(&p.id)), (vec!["stub.not_implemented".to_string()], vec![]));
        let demoted = audit(&core, "rule_demoted");
        assert_eq!((demoted.len(), &demoted[0]["n"]), (1, &json!(n)));
        let notices: Vec<Msg> = seen.lock().unwrap().iter().filter_map(|e| match e { UiEvent::Notice { task_id, msg } if task_id == "t1" => Some(msg.clone()), _ => None }).collect();
        assert_eq!(notices.len(), 1);
        assert!(notices[0].is("evidence.notice.rule_demoted"));
        core.write_unit(&u, false, None);
        assert_eq!(audit(&core, "rule_demoted").len(), 1, "demoted once");
        let here = row(&core.evidence_rules(), "stub.not_implemented").projects;
        assert_eq!((here.len(), here[0].shown, here[0].false_alarms, here[0].demoted.map(|d| d.n), here[0].mode), (1, n, 3, Some(n), None));
        // Restored: the rule's own mode there, kept from the next demotion; then off there.
        core.set_rule_mode("stub.not_implemented", Some(&p.id), Mode::Block).unwrap();
        assert_eq!(core.project_rule_lists(Some(&p.id)), (vec![], vec![]));
        assert_eq!(audit(&core, "rule_restored").len(), 1);
        core.write_unit(&u, false, Some("t1"));
        assert_eq!(audit(&core, "rule_demoted").len(), 1, "kept by the user");
        core.set_rule_mode("stub.not_implemented", Some(&p.id), Mode::Off).unwrap();
        assert_eq!(core.project_rule_lists(Some(&p.id)), (vec![], vec!["stub.not_implemented".to_string()]));
        assert_eq!(row(&core.evidence_rules(), "stub.not_implemented").projects[0].mode, Some(Mode::Off));
        // The override file for Explorer: kept as it is, or written as {} when there is none.
        let file = core.cfg.data_dir.join(evidence::RULES_FILE);
        let before = std::fs::read(&file).unwrap();
        assert_eq!(std::fs::read(core.rules_file_ready().unwrap()).unwrap(), before);
        assert!(core.evidence_rules().overlay.get("limits").is_some());
        let v = core.save_evidence_rules(json!({})).unwrap();
        assert_eq!((v.sha256, v.overlay), (builtin.sha256.clone(), json!({})));
        std::fs::remove_file(core.cfg.data_dir.join(evidence::RULES_FILE)).unwrap();
        assert_eq!(std::fs::read_to_string(core.rules_file_ready().unwrap()).unwrap().trim(), "{}");
        drop(core);
        let _ = std::fs::remove_dir_all(&base);
    }
}
