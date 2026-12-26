//! Task controls (docs/controls-spec.md §2.1, in the lean scope of 2026-12-23): the effort,
//! thinking, fast mode and ultracode a task starts with, what a model can be asked for, who asked
//! for a tool call, and the spend meter. Pure: no I/O, no `Core`.
//!
//! The meter is fed by what Claude Code reports, through the agent host: each response's usage as
//! its first assistant message carries it (priced here with the model table or the provider's
//! prices), then at the end of every turn the SDK's own running totals (`total_cost_usd` and the
//! per-model token counts), which replace the estimate. The task's limit is the SDK's own budget
//! (`maxBudgetUsd`); the meter shows what it is measured against.

use crate::msg::Msg;
use crate::providers::RouteClass;
use crate::roles::Role;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, VecDeque};

/// Reasoning effort, lowest first. Wire and file form: "low" | "medium" | "high" | "xhigh" | "max".
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Effort {
    Low,
    Medium,
    High,
    Xhigh,
    Max,
}

impl Effort {
    pub const ALL: [Effort; 5] = [Effort::Low, Effort::Medium, Effort::High, Effort::Xhigh, Effort::Max];

    /// The id ("low" … "max"); the window names it, it is never shown as it is.
    pub fn name(self) -> &'static str {
        match self {
            Effort::Low => "low",
            Effort::Medium => "medium",
            Effort::High => "high",
            Effort::Xhigh => "xhigh",
            Effort::Max => "max",
        }
    }

    /// Exact, lower case.
    pub fn parse(s: &str) -> Option<Effort> {
        Effort::ALL.into_iter().find(|e| e.name() == s)
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum Thinking {
    #[default]
    Adaptive,
    Off,
}

impl Thinking {
    pub fn name(self) -> &'static str {
        match self {
            Thinking::Adaptive => "adaptive",
            Thinking::Off => "off",
        }
    }
}

/// Workflow agents in flight at once in an ultracode task: the range a role may set.
pub const MAX_AGENTS_MIN: u8 = 1;
pub const MAX_AGENTS_MAX: u8 = 4;
/// A role's value when it says nothing (also every built-in role's).
pub const MAX_AGENTS_DEFAULT: u8 = 2;

pub fn default_max_agents() -> u8 {
    MAX_AGENTS_DEFAULT
}

/// What a new task asks for, from the window or the headless driver; narrowed by `resolve`.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct ControlsReq {
    /// None: the role's default, else the model's own.
    #[serde(default)]
    pub effort: Option<Effort>,
    /// None: adaptive.
    #[serde(default)]
    pub thinking: Option<Thinking>,
    #[serde(default)]
    pub fast: bool,
    #[serde(default)]
    pub ultracode: bool,
}

/// `Manifest.controls`: what the task started with and the limits that hold for its whole life.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Controls {
    /// Effort at start, after every cap. None: the host passes no effort.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<Effort>,
    /// The role's cap. None: no cap from the role.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_effort: Option<Effort>,
    /// The role's default as it was at start: what "default" means if the user picks it later.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_effort: Option<Effort>,
    #[serde(default)]
    pub thinking: Thinking,
    /// Fast mode at start.
    #[serde(default)]
    pub fast: bool,
    /// The role lets this task use fast mode. False in stages.
    #[serde(default)]
    pub fast_ok: bool,
    /// Started with ultracode: workflows may run. False in stages.
    #[serde(default)]
    pub ultracode: bool,
    /// Workflow agents in flight at once: the role's `max_agents`.
    #[serde(default = "default_max_agents")]
    pub max_agents: u8,
}

impl Default for Controls {
    fn default() -> Self {
        Controls { effort: None, max_effort: None, default_effort: None, thinking: Thinking::Adaptive, fast: false, fast_ok: false, ultracode: false, max_agents: MAX_AGENTS_DEFAULT }
    }
}

impl Controls {
    pub fn is_default(&self) -> bool {
        *self == Controls::default()
    }
}

/// USD per million tokens.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Price {
    pub input: f64,
    pub output: f64,
    /// None: charged as input.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_read: Option<f64>,
    /// 5-minute cache writes (and writes the response does not split). None: charged as input.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_write: Option<f64>,
    /// None: charged as `cache_write`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_write_1h: Option<f64>,
}

/// The highest figure a price may have (USD per million tokens).
pub const PRICE_MAX: f64 = 10_000.0;
const PER_MILLION: f64 = 1_000_000.0;

impl Price {
    /// Every figure finite and within 0 ..= `PRICE_MAX`.
    pub fn valid(&self) -> bool {
        [Some(self.input), Some(self.output), self.cache_read, self.cache_write, self.cache_write_1h]
            .into_iter()
            .flatten()
            .all(|x| x.is_finite() && (0.0..=PRICE_MAX).contains(&x))
    }
}

/// Tokens of one response, or a running total.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq)]
pub struct Usage {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    /// All cache writes, 1-hour ones included.
    pub cache_write: u64,
    /// The part of `cache_write` written for one hour.
    pub cache_write_1h: u64,
    /// The part of `output` spent on reasoning (docs/runtime-spec.md §3.5): for display only, never added again.
    #[serde(default)]
    pub reasoning: u64,
}

impl Usage {
    pub fn tokens(&self) -> u64 {
        self.input.saturating_add(self.output).saturating_add(self.cache_read).saturating_add(self.cache_write)
    }

    pub fn add(&mut self, o: &Usage) {
        self.input = self.input.saturating_add(o.input);
        self.output = self.output.saturating_add(o.output);
        self.cache_read = self.cache_read.saturating_add(o.cache_read);
        self.cache_write = self.cache_write.saturating_add(o.cache_write);
        self.cache_write_1h = self.cache_write_1h.saturating_add(o.cache_write_1h);
        self.reasoning = self.reasoning.saturating_add(o.reasoning);
    }

    /// What these counts have beyond `o`'s, field by field, never below 0: a running total's growth since an earlier one.
    pub fn since(&self, o: &Usage) -> Usage {
        Usage {
            input: self.input.saturating_sub(o.input),
            output: self.output.saturating_sub(o.output),
            cache_read: self.cache_read.saturating_sub(o.cache_read),
            cache_write: self.cache_write.saturating_sub(o.cache_write),
            cache_write_1h: self.cache_write_1h.saturating_sub(o.cache_write_1h),
            reasoning: self.reasoning.saturating_sub(o.reasoning),
        }
    }

    /// What these tokens cost at `p`, times `factor` (1, or the model table's fast price factor).
    pub fn cost(&self, p: &Price, factor: f64) -> f64 {
        let write_1h = self.cache_write_1h.min(self.cache_write);
        let sum = self.input as f64 * p.input
            + self.output as f64 * p.output
            + self.cache_read as f64 * p.cache_read.unwrap_or(p.input)
            + (self.cache_write - write_1h) as f64 * p.cache_write.unwrap_or(p.input)
            + write_1h as f64 * p.cache_write_1h.or(p.cache_write).unwrap_or(p.input);
        sum / PER_MILLION * factor
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum CapsSource {
    /// The built-in model table (or its override file).
    Table,
    /// The provider's own settings (`Provider.wire`).
    Provider,
    /// Nothing is known about the model.
    Unknown,
}

/// What a model, on a provider, can be asked for. Built by `providers::model_caps`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ModelCaps {
    pub model: String,
    /// Levels the effort control offers. Empty: no effort is sent.
    pub efforts: Vec<Effort>,
    /// The level a request carries when the task's effort is "default". None: not known.
    pub default_effort: Option<Effort>,
    /// Choices of the thinking control. Empty: the provider gets no thinking field at all.
    pub thinking: Vec<Thinking>,
    pub fast: bool,
    pub ultracode: bool,
    /// Tokens, when known.
    pub context_window: Option<u32>,
    pub price: Option<Price>,
    pub source: CapsSource,
}

impl ModelCaps {
    /// A model nothing is known about: no effort, adaptive thinking, no fast mode, no ultracode,
    /// no price.
    pub fn unknown(model: &str) -> ModelCaps {
        ModelCaps {
            model: model.to_string(),
            efforts: vec![],
            default_effort: None,
            thinking: vec![Thinking::Adaptive],
            fast: false,
            ultracode: false,
            context_window: None,
            price: None,
            source: CapsSource::Unknown,
        }
    }
}

/// A model row of the session's capability report (the host's `caps` message): the effort levels
/// Claude Code lists for it are shown in that task's dock; nothing else is kept or decided by it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ReportedModel {
    /// The name the session offers ("default", "opus", a model id).
    pub value: String,
    /// The model id it stands for.
    #[serde(default)]
    pub resolved: Option<String>,
    #[serde(default)]
    pub efforts: Vec<Effort>,
    #[serde(default)]
    pub adaptive: Option<bool>,
    #[serde(default)]
    pub fast: Option<bool>,
}

/// The highest level in `levels` that is not above `e`, nor above `cap`. None: none fits.
pub fn fit_effort(e: Effort, cap: Option<Effort>, levels: &[Effort]) -> Option<Effort> {
    let top = cap.map_or(e, |c| e.min(c));
    levels.iter().copied().filter(|l| *l <= top).max()
}

/// §4.2. The effort a task gets: the request, else the role's default, lowered to the role's cap
/// and to a level the model has. None: the host passes no effort and the model's own default
/// applies.
pub fn resolve_effort(requested: Option<Effort>, role_default: Option<Effort>, role_max: Option<Effort>, levels: &[Effort]) -> Option<Effort> {
    requested.or(role_default).and_then(|want| fit_effort(want, role_max, levels))
}

/// §4.2. The highest effort a task's requests carry: the lower of the role's cap and the task's
/// effort, where a task on "default" counts as its model's default. None: nothing bounds it.
/// Shown in the dock; in this build Claude Code holds it (`maxEffortLevel`, the effort option).
pub fn ceiling(effort: Option<Effort>, model_default: Option<Effort>, role_max: Option<Effort>) -> Option<Effort> {
    match (effort.or(model_default), role_max) {
        (Some(e), Some(m)) => Some(e.min(m)),
        (e, m) => e.or(m),
    }
}

/// What a task's runtime offers of the controls (its effective capabilities, docs/runtime-spec.md §2.4, caps.rs
/// `Caps::controls`): the effort levels it takes, whether it can switch thinking off, and whether that is the lowest
/// level of one knob with effort (`thinking.coupled`, pi), fast mode, and workflows (ultracode).
#[derive(Debug, Clone, PartialEq)]
pub struct RuntimeControls {
    pub efforts: Vec<Effort>,
    pub thinking_off: bool,
    pub coupled: bool,
    pub fast: bool,
    pub workflows: bool,
}

impl RuntimeControls {
    /// Every control step 5 offers: what a task got before runtimes declared what they can do (Claude Code's column of
    /// §2.1). For the core's own questions that name no runtime (a stage's preview of its duties) and tests.
    pub fn all() -> RuntimeControls {
        RuntimeControls { efforts: Effort::ALL.to_vec(), thinking_off: true, coupled: false, fast: true, workflows: true }
    }
}

/// §4.1 step 2: what a task starts with. Every value is an "and" or a minimum with the role, the
/// model's capabilities, the route and the runtime's capabilities (`rt`, docs/runtime-spec.md §2.4), so a request
/// can only narrow it; a stage gets neither fast mode nor ultracode. Effort is fitted to the levels the model and the
/// runtime both take; thinking goes off only where the runtime can switch it off; on a runtime whose thinking is one knob
/// with effort (`coupled`), thinking off is that knob's lowest level, so no effort is sent with it.
pub fn resolve(req: &ControlsReq, role: &Role, caps: &ModelCaps, class: RouteClass, stage: bool, rt: &RuntimeControls) -> Controls {
    let fast_ok = !stage && role.fast;
    let wanted = req.thinking.unwrap_or_default();
    let levels: Vec<Effort> = caps.efforts.iter().copied().filter(|e| rt.efforts.contains(e)).collect();
    let choices: Vec<Thinking> = caps.thinking.iter().copied().filter(|t| *t != Thinking::Off || rt.thinking_off || rt.coupled).collect();
    let thinking = if choices.contains(&wanted) { wanted } else { choices.first().copied().unwrap_or_default() };
    Controls {
        effort: if rt.coupled && thinking == Thinking::Off { None } else { resolve_effort(req.effort, role.default_effort, role.max_effort, &levels) },
        max_effort: role.max_effort,
        default_effort: role.default_effort,
        thinking,
        fast: fast_ok && req.fast && class == RouteClass::First && caps.fast && rt.fast,
        fast_ok,
        ultracode: !stage && req.ultracode && role.ultracode && caps.ultracode && rt.workflows,
        max_agents: role.max_agents,
    }
}

/// The longest agent id or kind the core takes from the host.
pub const AGENT_ID_MAX: usize = 64;

/// A subagent or workflow agent as the host named it, checked by the core.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct AgentRef {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}

fn checked(s: &str, extra: &str) -> bool {
    (1..=AGENT_ID_MAX).contains(&s.len()) && s.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
}

/// An agent's or a background task's id from the host: 1 to `AGENT_ID_MAX` characters of
/// `[A-Za-z0-9_-]`, else nothing.
pub fn checked_id(id: Option<&str>) -> Option<String> {
    id.filter(|s| checked(s, "_-")).map(str::to_string)
}

/// An agent's kind from the host: 1 to `AGENT_ID_MAX` characters of `[A-Za-z0-9_.:-]`, else nothing.
pub fn checked_kind(kind: Option<&str>) -> Option<String> {
    kind.filter(|k| checked(k, "_.:-")).map(str::to_string)
}

/// An agent as the host named it: without a valid id there is no agent; a kind that is not
/// valid is left out.
pub fn agent_ref(id: Option<&str>, kind: Option<&str>) -> Option<AgentRef> {
    Some(AgentRef { id: checked_id(id)?, kind: checked_kind(kind) })
}

/// Characters of a workflow's name and description shown on its card (§2.1 `workflow_meta`).
pub const WORKFLOW_NAME_CHARS: usize = 80;
pub const WORKFLOW_DESCRIPTION_CHARS: usize = 300;

/// What the core read from a workflow script's `export const meta = { … }`: model text, shown on
/// the workflow card in a block of its own; never a reason, a message argument or an audit field.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct WorkflowMeta {
    pub name: Option<String>,
    pub description: Option<String>,
    /// The script's length in bytes, and its hash (the audit's record of it).
    pub bytes: usize,
    pub sha256: String,
}

/// The name and description of a workflow script: the first `export const meta`, the object after
/// it, and in that object the first top-level `name:` and `description:` whose value is a string
/// literal without `${`. Anything else is None. Never fails, whatever the text.
pub fn workflow_meta(script: &str) -> WorkflowMeta {
    let (name, description) = match meta_object(script) {
        Some(body) => (meta_field(body, "name", WORKFLOW_NAME_CHARS), meta_field(body, "description", WORKFLOW_DESCRIPTION_CHARS)),
        None => (None, None),
    };
    WorkflowMeta { name, description, bytes: script.len(), sha256: crate::sha256_hex(script.as_bytes()) }
}

const QUOTES: [char; 3] = ['\'', '"', '`'];

/// The end (exclusive, in bytes) of the string literal that opens at `at` with `quote`: a
/// backslash escapes the next character. None: it never closes.
fn literal_end(s: &str, at: usize, quote: char) -> Option<usize> {
    let mut chars = s[at + quote.len_utf8()..].char_indices();
    while let Some((i, c)) = chars.next() {
        match c {
            '\\' => {
                chars.next();
            }
            c if c == quote => return Some(at + quote.len_utf8() + i + c.len_utf8()),
            _ => {}
        }
    }
    None
}

/// The text inside the braces of the object after the first `export const meta`.
fn meta_object(script: &str) -> Option<&str> {
    let from = script.find("export const meta")?;
    let open = from + script[from..].find('{')?;
    let mut depth = 0usize;
    let mut i = open;
    while i < script.len() {
        let c = script[i..].chars().next()?;
        match c {
            q if QUOTES.contains(&q) => {
                i = literal_end(script, i, q)?;
                continue;
            }
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(&script[open + 1..i]);
                }
            }
            _ => {}
        }
        i += c.len_utf8();
    }
    None
}

/// The string value of the first top-level `key:` in an object's text, unescaped, clipped to `max`
/// characters, control characters as spaces.
fn meta_field(body: &str, key: &str, max: usize) -> Option<String> {
    let mut depth = 0usize;
    let mut i = 0;
    while i < body.len() {
        let c = body[i..].chars().next()?;
        if QUOTES.contains(&c) {
            i = literal_end(body, i, c)?;
            continue;
        }
        match c {
            '{' | '[' | '(' => depth += 1,
            '}' | ']' | ')' => depth = depth.saturating_sub(1),
            _ => {}
        }
        let starts_word = i == 0 || !body[..i].chars().next_back().is_some_and(|p| p.is_alphanumeric() || p == '_' || p == '$');
        if depth == 0 && starts_word && body[i..].starts_with(key) {
            let rest = body[i + key.len()..].trim_start();
            if let Some(value) = rest.strip_prefix(':').map(str::trim_start) {
                let quote = value.chars().next().filter(|q| QUOTES.contains(q))?;
                let end = literal_end(value, 0, quote)?;
                let raw = &value[quote.len_utf8()..end - quote.len_utf8()];
                if raw.contains("${") {
                    return None;
                }
                // Escapes read as JavaScript reads them; a line break, a tab or another control
                // character is a space.
                let mut out = String::new();
                let mut chars = raw.chars();
                while let Some(c) = chars.next() {
                    let c = if c == '\\' { chars.next().map_or(' ', |n| if matches!(n, 'n' | 'r' | 't') { ' ' } else { n }) } else { c };
                    out.push(if c.is_control() { ' ' } else { c });
                }
                return Some(out.chars().take(max).collect());
            }
        }
        i += c.len_utf8();
    }
    None
}

/// The shape Claude Code's `AskUserQuestion` takes (sdk-tools.d.ts `AskUserQuestionInput`), and
/// what the card shows of each part (§2.1 `check_questions`).
pub const QUESTIONS_MIN: usize = 1;
pub const QUESTIONS_MAX: usize = 4;
pub const OPTIONS_MIN: usize = 2;
pub const OPTIONS_MAX: usize = 4;
pub const QUESTION_CHARS: usize = 600;
pub const HEADER_CHARS: usize = 40;
pub const LABEL_CHARS: usize = 120;
pub const OPTION_DESCRIPTION_CHARS: usize = 600;
/// A longer preview is cut to this many characters, not refused.
pub const PREVIEW_CHARS: usize = 4000;
/// The user's own answer and notes on a question.
pub const ANSWER_TEXT_CHARS: usize = 1000;
/// How Claude Code joins the choices of one question in its answer (probe A1).
pub const ANSWER_JOIN: &str = ", ";
/// Characters of a question's own id (§3.6: the runtime's id for it, where it gives one).
pub const QUESTION_ID_CHARS: usize = 100;

/// One option of a question, as the card shows it.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct OptionView {
    pub label: String,
    pub description: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<String>,
}

/// One question of an `ask_user` call, as the card shows it. Model text. `id`: the runtime's own id for it, else its
/// position (§3.6): answers are keyed by it, so two questions with the same text stay apart.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct QuestionView {
    pub id: String,
    pub question: String,
    pub header: String,
    pub multi: bool,
    pub options: Vec<OptionView>,
}

/// One question's answer as the window sends it: by the question's id, or by its text (the window before ids).
#[derive(Deserialize, Clone, Debug, PartialEq)]
pub struct AnswerReq {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub question: String,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default)]
    pub other: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

/// A character that changes how text reads without showing itself: a direction control
/// (U+202A..U+202E, U+2066..U+2069), a zero-width one (U+200B..U+200F, U+2060) or U+FEFF.
fn hidden_format(c: char) -> bool {
    matches!(c as u32, 0x202A..=0x202E | 0x2066..=0x2069 | 0x200B..=0x200F | 0x2060 | 0xFEFF)
}

/// The text of one field of a question: a string of `min..=max` characters (CRLF read as LF);
/// `shown`: a field the card shows as the question's own words, where no control character other
/// than a line break or a tab and no hidden format character may stand. The error is model text.
fn question_text(v: &Value, field: &str, min: usize, max: usize, shown: bool) -> Result<String, String> {
    let s = v.get(field).and_then(Value::as_str).ok_or_else(|| format!("each question needs \"{field}\" as a string"))?.replace("\r\n", "\n");
    let n = s.chars().count();
    if n < min || n > max {
        return Err(format!("\"{field}\" must be {min} to {max} characters long"));
    }
    if shown && s.chars().any(|c| (c.is_control() && c != '\n' && c != '\t') || hidden_format(c)) {
        return Err(format!("\"{field}\" contains control or invisible formatting characters"));
    }
    Ok(s)
}

/// §2.1, §1.4: the questions of an `ask_user` call (its `questions` facet) checked, as the card shows them. Each keeps
/// the runtime's own id where it gives one (a string of 1 to `QUESTION_ID_CHARS`), else its position. Two questions
/// with one id are refused, and so are two with the same text unless each has an id of its own: a runtime that names
/// no ids keys its answers by the text (Claude Code's `AskUserQuestion`, F31). The error is a sentence for the model
/// (English), which the policy sends back with its refusal.
pub fn check_questions(questions: &Value) -> Result<Vec<QuestionView>, String> {
    let qs = questions.as_array().filter(|a| (QUESTIONS_MIN..=QUESTIONS_MAX).contains(&a.len()))
        .ok_or_else(|| format!("\"questions\" must be an array of {QUESTIONS_MIN} to {QUESTIONS_MAX} questions"))?;
    let mut out: Vec<QuestionView> = Vec::with_capacity(qs.len());
    let mut own: Vec<bool> = Vec::with_capacity(qs.len());
    for (i, q) in qs.iter().enumerate() {
        let given = q.get("id").and_then(Value::as_str).filter(|s| (1..=QUESTION_ID_CHARS).contains(&s.chars().count()) && !s.chars().any(char::is_control));
        let id = given.map_or_else(|| i.to_string(), str::to_string);
        if out.iter().any(|x| x.id == id) {
            return Err("two questions have the same id; give each question its own".into());
        }
        let question = question_text(q, "question", 1, QUESTION_CHARS, true)?;
        if out.iter().zip(&own).any(|(x, o)| x.question == question && !(*o && given.is_some())) {
            return Err("two questions have the same text; make each question different".into());
        }
        let header = question_text(q, "header", 0, HEADER_CHARS, true)?;
        let multi = q.get("multiSelect").and_then(Value::as_bool).ok_or("each question needs \"multiSelect\" as true or false")?;
        let opts = q.get("options").and_then(Value::as_array).filter(|a| (OPTIONS_MIN..=OPTIONS_MAX).contains(&a.len()))
            .ok_or_else(|| format!("each question needs {OPTIONS_MIN} to {OPTIONS_MAX} options"))?;
        let mut options: Vec<OptionView> = Vec::with_capacity(opts.len());
        for o in opts {
            let label = question_text(o, "label", 1, LABEL_CHARS, true)?;
            if options.iter().any(|x| x.label == label) {
                return Err("two options of one question have the same label".into());
            }
            let description = question_text(o, "description", 0, OPTION_DESCRIPTION_CHARS, false)?;
            let preview = o.get("preview").and_then(Value::as_str).map(|p| p.replace("\r\n", "\n").chars().take(PREVIEW_CHARS).collect());
            options.push(OptionView { label, description, preview });
        }
        out.push(QuestionView { id, question, header, multi, options });
        own.push(given.is_some());
    }
    Ok(out)
}

/// The user's own words on a question (`other`, `notes`): trimmed, 1 to `ANSWER_TEXT_CHARS`
/// characters, no control character but a line break. None: nothing said. Err: not acceptable.
fn answer_text(s: Option<&str>) -> Result<Option<String>, ()> {
    let Some(t) = s.map(str::trim).filter(|t| !t.is_empty()) else { return Ok(None) };
    if t.chars().count() > ANSWER_TEXT_CHARS || t.chars().any(|c| c.is_control() && c != '\n') {
        return Err(());
    }
    Ok(Some(t.to_string()))
}

/// The question an answer is for: by its id when the window names one, else by its text.
pub fn answered<'q>(questions: &'q [QuestionView], a: &AnswerReq) -> Option<&'q QuestionView> {
    questions.iter().find(|q| a.id.as_ref().map_or(q.question == a.question, |id| &q.id == id))
}

/// The answers the user gave as v2's neutral `Answer` (§3.6), which each adapter writes in its runtime's form (Claude
/// Code's `updatedInput.answers` keyed by question text and joined with `ANSWER_JOIN`, probe A1): one entry per question
/// answered, by its id; its labels in the options' order; the user's own words and notes trimmed, each only when given.
/// None: the answers do not fit the questions (an unknown question or label, two labels on a single-choice question, a
/// question answered twice, text that is not acceptable, or nothing answered at all).
pub fn build_answers(questions: &[QuestionView], answers: &[AnswerReq]) -> Option<Value> {
    let mut rows: Vec<Value> = vec![];
    let mut seen: Vec<&str> = vec![];
    let mut given = false;
    for a in answers {
        let q = answered(questions, a)?;
        if seen.contains(&q.id.as_str()) || (!q.multi && a.labels.len() > 1) {
            return None;
        }
        seen.push(&q.id);
        if a.labels.iter().any(|l| !q.options.iter().any(|o| &o.label == l)) {
            return None;
        }
        let labels: Vec<&str> = q.options.iter().filter(|o| a.labels.contains(&o.label)).map(|o| o.label.as_str()).collect();
        let other = answer_text(a.other.as_deref()).ok()?;
        let notes = answer_text(a.notes.as_deref()).ok()?;
        given |= !labels.is_empty() || other.is_some();
        let mut row = serde_json::json!({ "id": q.id, "labels": labels });
        if let Some(o) = other {
            row["other"] = Value::String(o);
        }
        if let Some(n) = notes {
            row["notes"] = Value::String(n);
        }
        rows.push(row);
    }
    given.then(|| serde_json::json!({ "answers": rows }))
}

/// The values `ControlState.fast_state` may take: Claude Code's `fast_mode_state`.
pub const FAST_STATES: [&str; 3] = ["on", "cooldown", "off"];

/// The core's record of a task's controls right now (docs/controls-spec.md §2.2). The dock renders
/// this and nothing else.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ControlState {
    /// What the user chose. None: default.
    pub effort: Option<Effort>,
    /// The role's cap.
    pub max_effort: Option<Effort>,
    /// The highest effort the task's requests carry (`ceiling`).
    pub ceiling: Option<Effort>,
    pub thinking: Thinking,
    pub fast: bool,
    /// Fast mode can be switched on.
    pub fast_ok: bool,
    /// Why not, when `fast_ok` is false: one of the three `task.ctl.fast_*` codes.
    pub fast_why: Option<Msg>,
    /// One of `FAST_STATES`: Claude Code's last report. Display only.
    pub fast_state: Option<String>,
    pub ultracode: bool,
    /// The task started with ultracode.
    pub ultracode_ok: bool,
    /// The user allowed workflows for the rest of this task.
    pub workflows_ok: bool,
    pub max_agents: u8,
    /// The model new requests of the main agent use.
    pub model: String,
    /// The models this task may use (normalized ids): its own and the provider's background model.
    pub models: Vec<String>,
    /// Interrupted and waiting for the user's next message.
    pub paused: bool,
    /// Why nothing can be changed. None: controls work.
    pub locked: Option<Msg>,
    /// The control in flight.
    pub busy: Option<Busy>,
    /// The main agent's effort as last seen on the wire, when it differs. Not read in this build.
    pub seen_effort: Option<Effort>,
    /// The main agent's model as Claude Code last reported it, when it differs from `model`.
    pub seen_model: Option<String>,
    /// The levels this task's session reported for its model. Display only.
    pub session_efforts: Option<Vec<Effort>>,
}

/// A control in flight. `op`: "effort" | "fast" | "ultracode" | "model" | "stop_subtask" |
/// "context". `to`: the requested value as an id.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Busy {
    pub id: String,
    pub op: String,
    pub to: String,
    /// The wait limit passed without an answer.
    pub late: bool,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct AgentUsage {
    /// None: the main agent. `OTHER_AGENTS`: every agent beyond the first `METER_ROWS` rows.
    pub agent: Option<String>,
    pub requests: u32,
    pub tokens: u64,
    pub usd: f64,
}

/// How a task's meter counts (docs/runtime-spec.md §7.3).
#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MeterMode {
    /// Dollars: every response at the app's prices (gateway mode), or the agent's own cost in US dollars (own login).
    #[default]
    Usd,
    /// An own sign-in on a subscription: tokens and the plan's windows; no dollars, since nobody is billed per token.
    Plan,
    /// Usage without a cost, or a cost in another currency: tokens only.
    Tokens,
    /// No usage reported (yet).
    None,
}

/// Where a response's dollars come from (§7.3): the app's price for its model (gateway mode; `None`: the model has none)
/// times the fast factor, or the agent's own cost (own login; `None`: it reported none).
pub enum Charge<'a> {
    App(Option<&'a Price>, f64),
    Agent(Option<&'a crate::host::Cost>),
}

/// The meter as the window and the audit see it.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct MeterSnapshot {
    /// Responses counted so far (each `usage` event's response once).
    pub requests: u32,
    pub usage: Usage,
    pub tokens: u64,
    pub usd: f64,
    /// Responses whose model had no price at the app: their tokens count, their cost only from the turn's end.
    pub unpriced: u32,
    /// Responses of the turn in progress whose usage is not final (§3.5 `final`): their output is not all in the figures
    /// until the turn ends.
    pub estimated: u32,
    /// Not tracked in this build: always 0.
    pub aborted: u32,
    /// Not tracked in this build: always 0.
    pub in_flight: u32,
    /// The task's spend limit, which the core enforces in `usd` mode (§7.4).
    pub cap_usd: Option<f64>,
    /// No token limit in this build: always None.
    pub cap_tokens: Option<u64>,
    /// The spend limit ended the task.
    pub exceeded: bool,
    /// The main agent first (`agent: None`), then subagents by first response.
    pub agents: Vec<AgentUsage>,
    /// How the meter counts (§7.3, the window's meter says which).
    pub mode: MeterMode,
    /// The dollars are the agent's own report (own-login mode), not the app's prices.
    pub agent_cost: bool,
    /// The agent said its cost is an estimate (「估算」).
    pub estimate: bool,
    /// A cost reported in a currency other than US dollars: that currency (the meter then counts tokens only).
    pub currency: Option<String>,
    /// The runtime's own running total (`usage_total.cost`): the tooltip's cross-check line only (§7.3).
    pub crosscheck: Option<Value>,
    /// A plan's usage windows (`quota`, §3.5), on an own sign-in.
    pub quota: Option<Value>,
}

/// Rows of `MeterSnapshot.agents` before the one that holds every other agent (main agent included).
pub const METER_ROWS: usize = 32;
/// The agent of the row that holds every agent beyond `METER_ROWS`.
pub const OTHER_AGENTS: &str = "other";
/// Response ids of earlier turns remembered, so a response whose blocks arrive on both sides of a
/// turn's end is counted once.
pub const METER_SEEN_IDS: usize = 64;
/// Decimal places of the dollars the meter reports (a snapshot, the audit, a stage's cost). The core sums prices itself
/// (MR.6), and a sum such as 0.0017000000000000001 would carry float noise into every record that stores it. (The audit
/// does not need it: its chain checks the text as written, `audit::verify`.)
pub const METER_USD_PLACES: i32 = 10;

/// Dollars as the meter reports them (`METER_USD_PLACES`).
pub fn dollars(x: f64) -> f64 {
    let scale = 10f64.powi(METER_USD_PLACES);
    (x * scale).round() / scale
}

/// One response counted in the turn in progress.
#[derive(Debug, Clone)]
struct Counted {
    id: String,
    model: String,
    fast: bool,
    /// The runtime marked these counts final (§3.5): no total completes them.
    fin: bool,
    usage: Usage,
    usd: f64,
    row: usize,
}

/// A task's spend meter.
#[derive(Debug, Clone)]
pub struct Meter {
    cap_usd: Option<f64>,
    mode: MeterMode,
    /// Own-login mode: the dollars are the agent's own (§7.3).
    own: bool,
    /// What earlier turns came to.
    base_usd: f64,
    base: Usage,
    /// The runtime's running totals per model at the last turn's end (`usage_total.by_model`), which the next turn's
    /// totals are taken from (`complete`).
    totals: BTreeMap<String, Usage>,
    turn: Vec<Counted>,
    seen: VecDeque<String>,
    requests: u32,
    unpriced: u32,
    exceeded: bool,
    agents: Vec<AgentUsage>,
    estimate: bool,
    currency: Option<String>,
    crosscheck: Option<Value>,
    quota: Option<Value>,
}

impl Meter {
    /// A task's meter: its spend limit; `mode`, `usd` in gateway mode, `plan` on a subscription sign-in, else `none` until
    /// the agent reports usage; `own`: own-login mode, where the agent's own cost counts.
    pub fn new(cap_usd: Option<f64>, mode: MeterMode, own: bool) -> Meter {
        Meter {
            cap_usd,
            mode,
            own,
            base_usd: 0.0,
            base: Usage::default(),
            totals: BTreeMap::new(),
            turn: vec![],
            seen: VecDeque::new(),
            requests: 0,
            unpriced: 0,
            exceeded: false,
            agents: vec![AgentUsage::default()],
            estimate: false,
            currency: None,
            crosscheck: None,
            quota: None,
        }
    }

    /// One response (a `usage` event, §3.5's units), priced by `charge`: counted once, and replaced when a later event of
    /// the same response reports other figures (Claude Code reports a response as one message per content block, each
    /// with the usage its stream started with). In own-login mode the agent's cost decides the mode: dollars when it is
    /// in US dollars, tokens otherwise (a plan sign-in stays `plan`). Returns whether the meter changed.
    #[allow(clippy::too_many_arguments)]
    pub fn response(&mut self, id: &str, agent: Option<&str>, model: &str, fast: bool, fin: bool, usage: Usage, charge: Charge) -> bool {
        if self.seen.iter().any(|s| s == id) {
            return false;
        }
        let (usd, priced) = match charge {
            Charge::App(price, factor) => (price.map_or(0.0, |p| usage.cost(p, factor)), price.is_some()),
            Charge::Agent(cost) => {
                let usd = cost.filter(|c| c.currency == crate::host::USD).map(|c| c.amount);
                if self.mode != MeterMode::Plan {
                    self.mode = match (self.mode, usd) {
                        (MeterMode::Tokens, _) | (_, None) => MeterMode::Tokens,
                        _ => MeterMode::Usd,
                    };
                }
                self.estimate |= cost.is_some_and(|c| c.estimate);
                if let Some(c) = cost.filter(|c| c.currency != crate::host::USD) {
                    self.currency = Some(c.currency.clone());
                }
                (usd.unwrap_or(0.0), true)
            }
        };
        if let Some(c) = self.turn.iter_mut().find(|c| c.id == id) {
            if c.usage == usage && c.usd == usd {
                return false;
            }
            let row = &mut self.agents[c.row];
            row.tokens = row.tokens.saturating_sub(c.usage.tokens()).saturating_add(usage.tokens());
            row.usd += usd - c.usd;
            c.usage = usage;
            c.usd = usd;
            c.fin = fin;
            return true;
        }
        let row = self.row_of(agent);
        let r = &mut self.agents[row];
        r.requests = r.requests.saturating_add(1);
        r.tokens = r.tokens.saturating_add(usage.tokens());
        r.usd += usd;
        self.requests = self.requests.saturating_add(1);
        if !priced {
            self.unpriced = self.unpriced.saturating_add(1);
        }
        self.turn.push(Counted { id: id.to_string(), model: model.to_string(), fast, fin, usage, usd, row });
        true
    }

    fn row_of(&mut self, agent: Option<&str>) -> usize {
        let Some(a) = agent else { return 0 };
        if let Some(i) = self.agents.iter().position(|r| r.agent.as_deref() == Some(a)) {
            return i;
        }
        let name = if self.agents.len() < METER_ROWS { a } else { OTHER_AGENTS };
        if let Some(i) = self.agents.iter().position(|r| r.agent.as_deref() == Some(name)) {
            return i;
        }
        self.agents.push(AgentUsage { agent: Some(name.to_string()), ..Default::default() });
        self.agents.len() - 1
    }

    /// A turn of a runtime whose per-response usage is final (§3.5 `final`, pi) ended: its responses are what it spent.
    pub fn turn_final(&mut self) {
        for c in &self.turn {
            self.base.add(&c.usage);
            self.base_usd += c.usd;
        }
        self.end_turn();
    }

    /// A turn of a runtime whose per-response usage is not final (Claude Code: a response's output arrives only in its
    /// totals) ended (§7.3 "At a turn's end"): its running totals per model (`by_model`) replace the turn's estimate,
    /// priced by the core, each model's growth since the last turn at its price (`price`; the fast factor for the share of
    /// the model's counted tokens this turn that ran fast). Where a model that grew has no price at the app, the runtime's own total in US dollars
    /// (`runtime_usd`) stands for the dollars, as before the step. Nothing goes down: counts below the last ones are not
    /// taken.
    ///
    /// A runtime that gives neither per-response usage nor totals per model (§6 "per-response usage" missing): the turn's
    /// own counts stand, and the runtime's total in US dollars where it says more; the meter moves when it reports.
    pub fn complete(&mut self, by_model: &BTreeMap<String, Usage>, price: &dyn Fn(&str) -> Option<Price>, fast_factor: f64, runtime_usd: Option<f64>) {
        if by_model.is_empty() {
            self.turn_final();
            if let Some(r) = runtime_usd.filter(|r| *r > self.base_usd) {
                self.base_usd = r;
            }
            return;
        }
        let mut usd = 0.0;
        let mut priced = true;
        let mut tokens = Usage::default();
        for (m, total) in by_model {
            tokens.add(total);
            let grown = total.since(&self.totals.get(m).copied().unwrap_or_default());
            if grown.tokens() == 0 {
                continue;
            }
            // The share of the model's counted tokens this turn that ran fast takes the fast factor (all or none: exact).
            let of_model = || self.turn.iter().filter(|c| crate::providers::norm_model(&c.model) == crate::providers::norm_model(m));
            let counted: u64 = of_model().map(|c| c.usage.tokens()).sum();
            let fast: u64 = of_model().filter(|c| c.fast).map(|c| c.usage.tokens()).sum();
            let factor = if counted == 0 { 1.0 } else { 1.0 + (fast as f64 / counted as f64) * (fast_factor - 1.0) };
            match price(m) {
                Some(p) => usd += grown.cost(&p, factor),
                None => priced = false,
            }
        }
        match (priced, runtime_usd) {
            (true, _) => self.base_usd += usd,
            (false, Some(r)) if r >= self.base_usd => self.base_usd = r,
            _ => {}
        }
        if tokens.tokens() >= self.base.tokens() {
            self.base = tokens;
        }
        self.totals = by_model.clone();
        self.end_turn();
    }

    /// Every response of the turn in progress was reported final (§3.5 `final`, pi), and there was one: its end needs no
    /// totals.
    pub fn all_final(&self) -> bool {
        !self.turn.is_empty() && self.turn.iter().all(|c| c.fin)
    }

    /// The runtime signed in on a plan (§7.3 `plan`): tokens and the plan's windows from now on. True when it was not yet.
    pub fn plan(&mut self) -> bool {
        let was = std::mem::replace(&mut self.mode, MeterMode::Plan);
        was != MeterMode::Plan
    }

    fn end_turn(&mut self) {
        for c in self.turn.drain(..) {
            self.seen.push_back(c.id);
        }
        while self.seen.len() > METER_SEEN_IDS {
            self.seen.pop_front();
        }
    }

    /// The runtime's own running total (`usage_total.cost`): the cross-check line, never the meter's figure (§7.3).
    pub fn crosscheck(&mut self, cost: &crate::host::Cost) {
        self.crosscheck = Some(serde_json::json!({ "amount": cost.amount, "currency": cost.currency, "estimate": cost.estimate }));
    }

    /// A plan's usage windows (`quota`): they replace the last ones.
    pub fn quota(&mut self, windows: Value) {
        self.quota = Some(windows);
    }

    /// The task's spend, in `usd` mode, reached its limit (§7.4): the core ends the task.
    pub fn over_cap(&self) -> bool {
        self.mode == MeterMode::Usd && self.cap_usd.is_some_and(|cap| self.snapshot().usd >= cap)
    }

    /// The spend limit ended the task. True the first time.
    pub fn exceed(&mut self) -> bool {
        !std::mem::replace(&mut self.exceeded, true)
    }

    /// The main agent's responses so far (`usage` events without `agent`): the turns the core counts for a runtime that
    /// does not enforce a turn limit itself (§7.4).
    pub fn main_turns(&self) -> u32 {
        self.agents[0].requests
    }

    /// The task's dollars so far: the meter's figure in `usd` mode, none otherwise (§7.3: no dollars nobody is billed).
    pub fn usd(&self) -> f64 {
        if self.mode == MeterMode::Usd { self.snapshot().usd } else { 0.0 }
    }

    pub fn snapshot(&self) -> MeterSnapshot {
        let mut usage = self.base;
        let mut usd = self.base_usd;
        for c in &self.turn {
            usage.add(&c.usage);
            usd += c.usd;
        }
        MeterSnapshot {
            requests: self.requests,
            usage,
            tokens: usage.tokens(),
            usd: dollars(usd),
            unpriced: self.unpriced,
            estimated: self.turn.iter().filter(|c| !c.fin).count() as u32,
            aborted: 0,
            in_flight: 0,
            cap_usd: self.cap_usd,
            cap_tokens: None,
            exceeded: self.exceeded,
            agents: self.agents.iter().map(|a| AgentUsage { usd: dollars(a.usd), ..a.clone() }).collect(),
            mode: self.mode,
            agent_cost: self.own,
            estimate: self.estimate,
            currency: self.currency.clone(),
            crosscheck: self.crosscheck.clone(),
            quota: self.quota.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::roles;
    use Effort::*;

    #[test]
    fn effort_orders_and_parses() {
        assert!(Low < Medium && Medium < High && High < Xhigh && Xhigh < Max);
        for e in Effort::ALL {
            assert_eq!(Effort::parse(e.name()), Some(e));
            assert_eq!(serde_json::to_value(e).unwrap(), serde_json::json!(e.name()));
        }
        for bad in ["", "High", " high", "extra", "x-high"] {
            assert_eq!(Effort::parse(bad), None, "{bad}");
        }
        assert_eq!(serde_json::to_value(Thinking::Off).unwrap(), serde_json::json!("off"));
    }

    #[test]
    fn resolve_effort_cases() {
        let all = Effort::ALL;
        let cases: &[(Option<Effort>, Option<Effort>, Option<Effort>, &[Effort], Option<Effort>)] = &[
            (None, None, None, &all, None),
            (Some(Max), None, Some(Medium), &all, Some(Medium)),
            (None, Some(High), None, &all, Some(High)),
            (None, Some(Max), Some(High), &all, Some(High)),
            (Some(Low), Some(High), None, &all, Some(Low)),
            (Some(Xhigh), None, None, &[Low, Medium, High], Some(High)),
            (Some(Low), None, None, &[], None),
            (Some(Low), None, None, &[High], None),
        ];
        for (req, def, max, levels, want) in cases {
            assert_eq!(resolve_effort(*req, *def, *max, levels), *want, "{req:?} {def:?} {max:?} {levels:?}");
        }
    }

    #[test]
    fn fit_effort_cases() {
        assert_eq!(fit_effort(Max, None, &Effort::ALL), Some(Max));
        assert_eq!(fit_effort(Max, Some(High), &Effort::ALL), Some(High));
        assert_eq!(fit_effort(Medium, None, &[Low, High, Max]), Some(Low));
        assert_eq!(fit_effort(Max, None, &[Low, High]), Some(High));
        assert_eq!(fit_effort(Low, None, &[Medium]), None);
        assert_eq!(fit_effort(High, Some(Low), &[Medium, High]), None);
    }

    #[test]
    fn ceiling_cases() {
        assert_eq!(ceiling(Some(Low), Some(Medium), None), Some(Low));
        assert_eq!(ceiling(None, Some(Medium), None), Some(Medium));
        assert_eq!(ceiling(None, Some(Medium), Some(Low)), Some(Low));
        assert_eq!(ceiling(Some(Max), Some(Low), Some(High)), Some(High));
        assert_eq!(ceiling(Some(Max), None, Some(High)), Some(High));
        assert_eq!(ceiling(None, None, None), None);
        assert_eq!(ceiling(None, None, Some(High)), Some(High));
    }

    fn caps(efforts: &[Effort], thinking: &[Thinking], fast: bool, ultracode: bool) -> ModelCaps {
        ModelCaps { efforts: efforts.to_vec(), thinking: thinking.to_vec(), fast, ultracode, default_effort: Some(Medium), ..ModelCaps::unknown("m") }
    }

    /// Every combination of request, role, capabilities, route and stage: a request only narrows.
    #[test]
    fn resolve_controls_only_narrows() {
        let base = roles::builtin().into_iter().next().unwrap();
        // Every control a runtime may offer: the runtime narrows nothing here (resolve_with_caps).
        let all = RuntimeControls::all();
        let classes = [RouteClass::First, RouteClass::Anthropic3p, RouteClass::Openai];
        for bits in 0..(1u32 << 9) {
            let b = |i: u32| bits & (1 << i) != 0;
            let req = ControlsReq { effort: Some(Max), thinking: Some(if b(0) { Thinking::Off } else { Thinking::Adaptive }), fast: b(1), ultracode: b(2) };
            let mut role = base.clone();
            role.fast = b(3);
            role.ultracode = b(4);
            role.max_effort = b(5).then_some(Medium);
            let c = caps(&Effort::ALL, if b(6) { &[Thinking::Adaptive, Thinking::Off] } else { &[Thinking::Adaptive] }, b(7), b(8));
            for class in classes {
                for stage in [false, true] {
                    let r = resolve(&req, &role, &c, class, stage, &all);
                    if r.ultracode {
                        assert!(req.ultracode && role.ultracode && c.ultracode && !stage);
                    }
                    if r.fast {
                        assert!(req.fast && role.fast && class == RouteClass::First && c.fast && !stage);
                    }
                    assert_eq!(r.fast_ok, role.fast && !stage);
                    if let (Some(e), Some(m)) = (r.effort, r.max_effort) {
                        assert!(e <= m);
                    }
                    assert!(c.thinking.contains(&r.thinking));
                    // Ultracode has no part in the effort (audit §7 `ultracode.c4`).
                    let other = ControlsReq { ultracode: !req.ultracode, ..req.clone() };
                    assert_eq!(resolve(&other, &role, &c, class, stage, &all).effort, r.effort);
                }
            }
        }
        // Thinking falls back to what the model offers; nothing offered: adaptive.
        let role = base.clone();
        let off_only = caps(&[], &[Thinking::Off], false, false);
        assert_eq!(resolve(&ControlsReq::default(), &role, &off_only, RouteClass::Anthropic3p, false, &all).thinking, Thinking::Off);
        assert_eq!(resolve(&ControlsReq { thinking: Some(Thinking::Off), ..Default::default() }, &role, &caps(&[], &[], false, false), RouteClass::Openai, false, &all).thinking, Thinking::Adaptive);
        assert_eq!(resolve(&ControlsReq::default(), &role, &off_only, RouteClass::Anthropic3p, false, &all).max_agents, role.max_agents);
    }

    /// docs/runtime-spec.md §2.4: the runtime's capabilities narrow a task's controls as the role and the model do: effort
    /// to the levels both take, thinking off only where the runtime can switch it off, fast mode and ultracode only where
    /// it has them. A request never widens them.
    #[test]
    fn resolve_with_caps() {
        let mut role = roles::builtin().into_iter().next().unwrap();
        role.fast = true;
        role.ultracode = true;
        role.max_effort = None;
        let model = caps(&Effort::ALL, &[Thinking::Adaptive, Thinking::Off], true, true);
        let want = ControlsReq { effort: Some(Max), thinking: Some(Thinking::Off), fast: true, ultracode: true };
        let all = resolve(&want, &role, &model, RouteClass::First, false, &RuntimeControls::all());
        assert_eq!((all.effort, all.thinking, all.fast, all.ultracode), (Some(Max), Thinking::Off, true, true));
        // A runtime with two levels, no thinking switch, no fast mode, no workflows.
        let narrow = RuntimeControls { efforts: vec![Low, High], thinking_off: false, coupled: false, fast: false, workflows: false };
        let r = resolve(&want, &role, &model, RouteClass::First, false, &narrow);
        assert_eq!((r.effort, r.thinking, r.fast, r.ultracode), (Some(High), Thinking::Adaptive, false, false));
        // A runtime that takes no effort at all: none is sent, whatever was asked.
        let none = RuntimeControls { efforts: vec![], ..narrow.clone() };
        assert_eq!(resolve(&want, &role, &model, RouteClass::First, false, &none).effort, None);
        // The model narrows the runtime as before: a level the model lacks is not offered by the runtime's either.
        let two = caps(&[Medium], &[Thinking::Adaptive], false, false);
        assert_eq!(resolve(&want, &role, &two, RouteClass::First, false, &RuntimeControls::all()).effort, Some(Medium));
        // Every combination only narrows: a control on means the request, the role, the model and the runtime allow it.
        for bits in 0..(1u32 << 5) {
            let b = |i: u32| bits & (1 << i) != 0;
            let rt = RuntimeControls { efforts: if b(0) { vec![Low] } else { vec![] }, thinking_off: b(1), coupled: b(2), fast: b(3), workflows: b(4) };
            let r = resolve(&want, &role, &model, RouteClass::First, false, &rt);
            assert!(r.effort.is_none_or(|e| rt.efforts.contains(&e)), "{rt:?}");
            assert!(r.thinking != Thinking::Off || rt.thinking_off || rt.coupled, "{rt:?}");
            assert!((!r.fast || rt.fast) && (!r.ultracode || rt.workflows), "{rt:?}");
        }
    }

    /// docs/runtime-spec.md §2.4, §8.2: where thinking and effort are one knob (`thinking.coupled`, pi), thinking off is
    /// its lowest level, so the runtime is never sent an effort with thinking off; any level means thinking on.
    #[test]
    fn coupled_thinking_is_one_control() {
        let role = roles::builtin().into_iter().next().unwrap();
        let model = caps(&Effort::ALL, &[Thinking::Adaptive, Thinking::Off], false, false);
        let pi = RuntimeControls { efforts: Effort::ALL.to_vec(), thinking_off: true, coupled: true, fast: false, workflows: false };
        let off = resolve(&ControlsReq { effort: Some(High), thinking: Some(Thinking::Off), ..Default::default() }, &role, &model, RouteClass::Anthropic3p, false, &pi);
        assert_eq!((off.effort, off.thinking), (None, Thinking::Off));
        let on = resolve(&ControlsReq { effort: Some(High), thinking: None, ..Default::default() }, &role, &model, RouteClass::Anthropic3p, false, &pi);
        assert_eq!((on.effort, on.thinking), (Some(High), Thinking::Adaptive));
        // A runtime that is not coupled keeps both: thinking off with an effort (Claude Code).
        let cc = resolve(&ControlsReq { effort: Some(High), thinking: Some(Thinking::Off), ..Default::default() }, &role, &model, RouteClass::Anthropic3p, false, &RuntimeControls::all());
        assert_eq!((cc.effort, cc.thinking), (Some(High), Thinking::Off));
        // Coupled, its knob's lowest level is there even when the runtime has no separate thinking switch.
        let knob = RuntimeControls { thinking_off: false, ..pi.clone() };
        assert_eq!(resolve(&ControlsReq { thinking: Some(Thinking::Off), ..Default::default() }, &role, &model, RouteClass::Anthropic3p, false, &knob).thinking, Thinking::Off);
    }

    #[test]
    fn agent_ref_is_checked() {
        assert_eq!(agent_ref(Some("a34e876f59dafeb66"), Some("general-purpose")), Some(AgentRef { id: "a34e876f59dafeb66".into(), kind: Some("general-purpose".into()) }));
        assert_eq!(agent_ref(Some("abc_-1"), Some("workflow-subagent")).unwrap().kind.as_deref(), Some("workflow-subagent"));
        assert_eq!(agent_ref(Some("ok"), Some("ns:type.v1")).unwrap().kind.as_deref(), Some("ns:type.v1"));
        for bad in ["", "a b", "a/b", "é", "x".repeat(AGENT_ID_MAX + 1).as_str()] {
            assert_eq!(agent_ref(Some(bad), None), None, "{bad:?}");
        }
        assert_eq!(agent_ref(None, Some("general-purpose")), None);
        // A kind that fails its pattern is left out; the agent stays.
        for bad in ["", "<b>", "a b", &"k".repeat(AGENT_ID_MAX + 1)] {
            assert_eq!(agent_ref(Some("id1"), Some(bad)), Some(AgentRef { id: "id1".into(), kind: None }), "{bad:?}");
        }
    }

    fn opus() -> Price {
        Price { input: 4.0, output: 20.0, cache_read: Some(0.2), cache_write: Some(5.0), cache_write_1h: Some(8.0) }
    }

    #[test]
    fn usage_cost_and_fallbacks() {
        // The figures of docs/controls-spec.md §9.1 meter_prices_and_caps.
        let u = Usage { input: 10_000, output: 10_000, cache_read: 10_000, cache_write: 20_000, cache_write_1h: 10_000, reasoning: 0  };
        assert!((u.cost(&opus(), 1.0) - 0.372).abs() < 1e-12);
        assert!((u.cost(&opus(), 2.0) - 0.744).abs() < 1e-12);
        // What the fake model of tests/e2e-controls.ps1 answers with, on claude-opus-5-5: 0.0117 a
        // response, 0.0234 in fast mode (the SDK's own figures, probe of 2026-12-23).
        let fake = Usage { input: 1000, output: 200, cache_read: 3000, cache_write: 500, cache_write_1h: 200, reasoning: 0  };
        assert!((fake.cost(&opus(), 1.0) - 0.0117).abs() < 1e-12);
        assert!((fake.cost(&opus(), 2.0) - 0.0234).abs() < 1e-12);
        // Missing cache prices are charged as input; a missing 1-hour price as the 5-minute one.
        let flat = Price { input: 1.0, output: 2.0, cache_read: None, cache_write: None, cache_write_1h: None };
        assert!((u.cost(&flat, 1.0) - (10_000.0 + 20_000.0 + 10_000.0 + 20_000.0) / 1e6).abs() < 1e-12);
        let no_1h = Price { cache_write_1h: None, ..opus() };
        assert!((Usage { cache_write: 100, cache_write_1h: 100, ..Default::default() }.cost(&no_1h, 1.0) - 100.0 * 5.0 / 1e6).abs() < 1e-12);
        // A 1-hour part above the whole is read as the whole.
        assert_eq!(Usage { cache_write: 10, cache_write_1h: 50, ..Default::default() }.cost(&opus(), 1.0), 10.0 * 8.0 / 1e6);
        let mut t = Usage { input: u64::MAX, ..Default::default() };
        t.add(&Usage { input: 1, output: 1, ..Default::default() });
        assert_eq!((t.input, t.output, t.tokens()), (u64::MAX, 1, u64::MAX), "saturates");
        assert!(opus().valid());
        for bad in [f64::NAN, f64::INFINITY, -1.0, PRICE_MAX + 1.0] {
            assert!(!Price { input: bad, ..opus() }.valid());
            assert!(!Price { cache_write_1h: Some(bad), ..opus() }.valid());
        }
    }

    fn app(p: &Price, factor: f64) -> Charge<'_> {
        Charge::App(Some(p), factor)
    }

    const OPUS: &str = "claude-opus-5-5";

    /// §7.3 "At a turn's end" (§12.3 `turn_end_totals_complete_what_was_not_final`): a response whose counts are not final
    /// is counted once and replaced when a later event of it says more; at the turn's end the runtime's running totals per
    /// model replace the turn's estimate, each model's growth since the last turn priced by the core (with the fast factor
    /// for a model the turn ran fast), or, where a model has no price at the app, the runtime's own total stands for the
    /// dollars. Its own figure is otherwise the cross-check line only; nothing goes down; a late block is not counted again.
    #[test]
    fn turn_end_totals_complete_what_was_not_final() {
        let o = opus();
        let price = |m: &str| (m == OPUS).then_some(o);
        let start = Usage { input: 1000, output: 1, cache_read: 3000, cache_write: 500, cache_write_1h: 200, reasoning: 0 };
        let mut m = Meter::new(Some(2.0), MeterMode::Usd, false);
        // Three messages of one response (thinking, text, tool_use), all with its starting usage.
        assert!(m.response("msg_1", None, OPUS, false, false, start, app(&o, 1.0)));
        assert!(!m.response("msg_1", None, OPUS, false, false, start, app(&o, 1.0)));
        let s = m.snapshot();
        assert_eq!((s.requests, s.estimated, s.usage), (1, 1, start));
        assert!((s.usd - start.cost(&o, 1.0)).abs() < 1e-12);
        // A later message of the same response that says more replaces it.
        let fuller = Usage { output: 200, ..start };
        assert!(m.response("msg_1", None, OPUS, false, false, fuller, app(&o, 1.0)));
        assert_eq!(m.snapshot().usage, fuller);
        // A subagent's response of a model without a price.
        assert!(m.response("msg_3", Some("a2"), "mystery-1", false, false, start, Charge::App(None, 1.0)));
        let s = m.snapshot();
        assert_eq!((s.requests, s.unpriced, s.estimated, s.agents.len()), (2, 1, 2, 2));
        assert_eq!((s.agents[0].agent.as_deref(), s.agents[1].agent.as_deref()), (None, Some("a2")));
        assert_eq!((s.agents[1].usd, s.agents[1].tokens), (0.0, start.tokens()));
        // Turn 1 ends: a model has no price, so the runtime's own total stands for the dollars; its counts replace the estimate.
        let t1 = Usage { input: 3000, output: 600, cache_read: 9000, cache_write: 1500, cache_write_1h: 600, reasoning: 0 };
        let mystery = Usage { input: 10, ..Default::default() };
        assert!(!m.all_final());
        m.complete(&BTreeMap::from([(OPUS.to_string(), t1), ("mystery-1".to_string(), mystery)]), &price, 2.0, Some(0.0702));
        let mut both = t1;
        both.add(&mystery);
        let s = m.snapshot();
        assert_eq!((s.usage, s.estimated, s.requests, s.usd), (both, 0, 2, 0.0702));
        // A block of an earlier turn's response that arrives late is not counted again.
        assert!(!m.response("msg_1", None, OPUS, false, false, start, app(&o, 1.0)));
        // Turn 2 runs fast on Opus: its growth is priced by the core at the fast factor; the runtime's figure is not taken.
        assert!(m.response("msg_4", None, OPUS, true, false, start, app(&o, 2.0)));
        let t2 = Usage { input: 4000, output: 900, cache_read: 12000, cache_write: 2000, cache_write_1h: 800, reasoning: 0 };
        m.crosscheck(&crate::host::Cost { amount: 99.0, currency: "USD".into(), estimate: true });
        m.complete(&BTreeMap::from([(OPUS.to_string(), t2), ("mystery-1".to_string(), mystery)]), &price, 2.0, Some(99.0));
        let grown = t2.since(&t1);
        let s = m.snapshot();
        assert!((s.usd - (0.0702 + grown.cost(&o, 2.0))).abs() < 1e-12, "{}", s.usd);
        assert_eq!(s.crosscheck, Some(serde_json::json!({ "amount": 99.0, "currency": "USD", "estimate": true })));
        // A zeroed report takes nothing away.
        let before = m.snapshot();
        m.complete(&BTreeMap::from([(OPUS.to_string(), Usage::default())]), &price, 2.0, Some(0.0));
        assert_eq!((m.snapshot().usd, m.snapshot().usage), (before.usd, before.usage));
        // A runtime whose counts are final: the turn's responses are what it spent, without totals.
        let mut f = Meter::new(None, MeterMode::Usd, false);
        assert!(f.response("p1", None, OPUS, false, true, start, app(&o, 1.0)));
        assert!(f.all_final());
        assert_eq!(f.snapshot().estimated, 0);
        f.turn_final();
        assert!((f.snapshot().usd - start.cost(&o, 1.0)).abs() < 1e-12);
        assert!(m.exceed() && !m.exceed());
        assert!(m.snapshot().exceeded);
    }

    /// §3.5's units (D28), the two conventions of W35 (§12.3 `usage_units`): one response, written in Anthropic's form
    /// (`input_tokens` without the cache) and in OpenAI's (`input_tokens` with the cached and the written tokens, reasoning
    /// inside `output_tokens`), reaches the core as one and the same v2 event once its adapter converts it; the meter reads it
    /// with the cache counts apart from `input` and `reasoning` for display only, never counted or priced again.
    #[test]
    fn usage_units() {
        let anthropic = serde_json::json!({ "input_tokens": 2000, "cache_read_input_tokens": 30000, "cache_creation_input_tokens": 1000, "cache_1h": 500, "output_tokens": 800, "reasoning": 300 });
        let openai = serde_json::json!({ "input_tokens": 33000, "cached_tokens": 30000, "cache_write_tokens": 1000, "cache_1h": 500, "output_tokens": 800, "reasoning_tokens": 300 });
        let n = |v: &Value, k: &str| v[k].as_u64().unwrap();
        // What each adapter writes (§3.5): Anthropic's counts as they are; OpenAI's input less its cached and written tokens.
        let from_anthropic = serde_json::json!({ "input": n(&anthropic, "input_tokens"), "output": n(&anthropic, "output_tokens"), "cache_read": n(&anthropic, "cache_read_input_tokens"),
            "cache_write": n(&anthropic, "cache_creation_input_tokens"), "cache_write_1h": n(&anthropic, "cache_1h"), "reasoning": n(&anthropic, "reasoning") });
        let from_openai = serde_json::json!({ "input": n(&openai, "input_tokens") - n(&openai, "cached_tokens") - n(&openai, "cache_write_tokens"), "output": n(&openai, "output_tokens"),
            "cache_read": n(&openai, "cached_tokens"), "cache_write": n(&openai, "cache_write_tokens"), "cache_write_1h": n(&openai, "cache_1h"), "reasoning": n(&openai, "reasoning_tokens") });
        let (a, b) = (crate::host::tokens(&from_anthropic), crate::host::tokens(&from_openai));
        assert_eq!(a, b);
        assert_eq!(a, Usage { input: 2000, output: 800, cache_read: 30000, cache_write: 1000, cache_write_1h: 500, reasoning: 300 });
        // Reasoning is part of the output: neither counted nor priced again.
        assert_eq!(a.tokens(), 2000 + 800 + 30000 + 1000);
        assert_eq!(a.cost(&opus(), 1.0), Usage { reasoning: 0, ..a }.cost(&opus(), 1.0));
        let mut m = Meter::new(None, MeterMode::Usd, false);
        m.response("r", None, OPUS, false, true, a, app(&opus(), 1.0));
        let s = m.snapshot();
        assert_eq!((s.tokens, s.usage.reasoning), (a.tokens(), 300));
    }

    /// §7.3 (§12.3 `meter_modes`): gateway mode counts dollars at the app's prices; own login counts the agent's own cost,
    /// in dollars while it reports US dollars, tokens once a response comes without a cost or in another currency (whose
    /// name it keeps), and a plan sign-in counts tokens and the plan's windows whatever cost comes, no dollars to limit.
    #[test]
    fn meter_modes() {
        let u = Usage { input: 100, output: 10, ..Default::default() };
        let usd = |amount: f64, estimate: bool| crate::host::Cost { amount, currency: "USD".into(), estimate };
        let gw = {
            let mut m = Meter::new(Some(1.0), MeterMode::Usd, false);
            m.response("g", None, OPUS, false, true, u, app(&opus(), 1.0));
            m.snapshot()
        };
        assert_eq!((gw.mode, gw.agent_cost), (MeterMode::Usd, false));
        assert!((gw.usd - u.cost(&opus(), 1.0)).abs() < 1e-12);
        // Own login: nothing yet, then the agent's dollars, an estimate it says is one.
        let mut own = Meter::new(Some(0.5), MeterMode::None, true);
        assert_eq!(own.snapshot().mode, MeterMode::None);
        let c = usd(0.4, true);
        own.response("o1", None, "x", false, true, u, Charge::Agent(Some(&c)));
        let s = own.snapshot();
        assert_eq!((s.mode, s.agent_cost, s.estimate, s.usd, own.usd()), (MeterMode::Usd, true, true, 0.4, 0.4));
        assert!(!own.over_cap());
        let c = usd(0.2, false);
        own.response("o2", None, "x", false, true, u, Charge::Agent(Some(&c)));
        assert!(own.over_cap(), "0.6 of 0.5");
        // A response without a cost: tokens only from now on, also when dollars come again.
        own.response("o3", None, "x", false, true, u, Charge::Agent(None));
        own.response("o4", None, "x", false, true, u, Charge::Agent(Some(&c)));
        assert_eq!((own.snapshot().mode, own.usd(), own.over_cap()), (MeterMode::Tokens, 0.0, false));
        // Another currency: tokens, the currency named.
        let mut eur = Meter::new(None, MeterMode::None, true);
        let c = crate::host::Cost { amount: 3.0, currency: "EUR".into(), estimate: false };
        eur.response("e", None, "x", false, true, u, Charge::Agent(Some(&c)));
        let s = eur.snapshot();
        assert_eq!((s.mode, s.currency.as_deref(), eur.usd()), (MeterMode::Tokens, Some("EUR"), 0.0));
        // A plan: tokens and windows, no dollars to limit, whatever the agent says it cost.
        let mut plan = Meter::new(Some(0.01), MeterMode::Plan, true);
        let c = usd(5.0, true);
        plan.response("p", None, "x", false, true, u, Charge::Agent(Some(&c)));
        plan.quota(serde_json::json!({ "windows": [{ "id": "five_hour", "used_percent": 42.0 }] }));
        let s = plan.snapshot();
        assert_eq!((s.mode, plan.usd(), plan.over_cap(), s.tokens), (MeterMode::Plan, 0.0, false, u.tokens()));
        assert_eq!(s.quota.unwrap()["windows"][0]["id"], "five_hour");
        // A sign-in found to be a plan at the session's start: the meter switches once.
        let mut later = Meter::new(Some(1.0), MeterMode::None, true);
        assert!(later.plan() && !later.plan());
        assert_eq!(later.snapshot().mode, MeterMode::Plan);
    }

    /// The dollars the meter reports carry no float noise: sums the core makes, such as 0.0017000000000000001, come out at
    /// `METER_USD_PLACES` places, at most 15 digits, and read back as the same number.
    #[test]
    fn reported_dollars_read_back_exactly() {
        let mut m = Meter::new(None, MeterMode::None, true);
        for (i, amount) in [0.0007, 0.001, 0.117, 0.116].into_iter().enumerate() {
            let c = crate::host::Cost { amount, currency: "USD".into(), estimate: false };
            m.response(&format!("r{i}"), None, OPUS, false, true, Usage::default(), Charge::Agent(Some(&c)));
        }
        let s = m.snapshot();
        assert_eq!(s.usd, 0.2347);
        for x in [s.usd, s.agents[0].usd, dollars(0.0017000000000000001), dollars(0.23399999999999999), dollars(12345.678901234567)] {
            let text = serde_json::to_string(&serde_json::json!({ "usd": x })).unwrap();
            let back: Value = serde_json::from_str(&text).unwrap();
            assert_eq!(serde_json::to_string(&back).unwrap(), text, "{x}");
            assert!(text.chars().filter(char::is_ascii_digit).count() <= 16, "{text}");
        }
        assert_eq!((dollars(0.0017000000000000001), dollars(0.23399999999999999)), (0.0017, 0.234));
    }

    #[test]
    fn meter_rows_beyond_the_limit_go_to_other() {
        let mut m = Meter::new(None, MeterMode::Usd, false);
        let u = Usage { input: 10, ..Default::default() };
        for i in 0..(METER_ROWS + 5) {
            m.response(&format!("r{i}"), Some(&format!("agent{i}")), OPUS, false, true, u, Charge::App(None, 1.0));
        }
        let s = m.snapshot();
        assert_eq!(s.agents.len(), METER_ROWS + 1);
        let other = s.agents.last().unwrap();
        assert_eq!(other.agent.as_deref(), Some(OTHER_AGENTS));
        // The main agent's row and the first METER_ROWS - 1 agents, then everything else.
        assert_eq!(other.requests as usize, METER_ROWS + 5 - (METER_ROWS - 1));
        assert_eq!(s.requests as usize, METER_ROWS + 5);
        assert_eq!(s.cap_usd, None);
        assert_eq!(m.main_turns(), 0, "no response of the main agent");
    }

    /// §2.1 `workflow_meta`: the name and description of `export const meta`, as string literals
    /// only, clipped and without control characters; anything else is nothing; it never fails.
    #[test]
    fn workflow_meta_cases() {
        let m = workflow_meta("export const meta = { name: 'wf-one', description: \"WF-DESC-1\" }\nconst r = await agent('x', { label: 'one' })\n");
        assert_eq!((m.name.as_deref(), m.description.as_deref()), (Some("wf-one"), Some("WF-DESC-1")));
        assert_eq!(m.bytes, "export const meta = { name: 'wf-one', description: \"WF-DESC-1\" }\nconst r = await agent('x', { label: 'one' })\n".len());
        assert_eq!(m.sha256.len(), 64);
        // An escaped quote, braces inside strings, a nested object before the fields.
        let m = workflow_meta("const x = '{'\nexport const meta = { opts: { name: 'inner' }, name: 'it\\'s {mine}', description: `a } b` }");
        assert_eq!((m.name.as_deref(), m.description.as_deref()), (Some("it's {mine}"), Some("a } b")));
        // A template with a placeholder, a value that is not a string, no meta at all.
        assert_eq!(workflow_meta("export const meta = { name: `wf-${x}`, description: d }").name, None);
        assert_eq!(workflow_meta("export const meta = { name: `wf-${x}`, description: d }").description, None);
        let plain = "const meta = { name: 'no export' }";
        assert_eq!(workflow_meta(plain), WorkflowMeta { bytes: plain.len(), sha256: crate::sha256_hex(plain.as_bytes()), ..Default::default() });
        // A word that ends in a key is not the key.
        assert_eq!(workflow_meta("export const meta = { rename: 'no', name: 'yes' }").name.as_deref(), Some("yes"));
        // Clipped; control characters become spaces.
        let long = format!("export const meta = {{ name: '{}', description: 'a\\nb' }}", "n".repeat(500));
        let m = workflow_meta(&long);
        assert_eq!(m.name.map(|n| n.chars().count()), Some(WORKFLOW_NAME_CHARS));
        assert_eq!(m.description.as_deref(), Some("a b"));
        let tab = format!("export const meta = {{ name: 'a{}b' }}", char::from_u32(9).unwrap());
        assert_eq!(workflow_meta(&tab).name.as_deref(), Some("a b"));
        // Unbalanced or cut text: nothing, and no panic.
        for bad in ["export const meta = { name: 'open", "export const meta = {", "export const meta", "export const meta = { name: \"x\\", "", "export const meta = { name:"] {
            let m = workflow_meta(bad);
            assert_eq!((m.name, m.description), (None, None), "{bad:?}");
        }
    }

    /// Today's cases on an input: the questions are its `questions` facet (MR.4, §1.5).
    fn check_questions(input: &Value) -> Result<Vec<QuestionView>, String> {
        super::check_questions(&input["questions"])
    }

    fn question(q: &str, multi: bool, labels: &[&str]) -> Value {
        serde_json::json!({ "question": q, "header": "H", "multiSelect": multi, "options": labels.iter().map(|l| serde_json::json!({ "label": l, "description": "d" })).collect::<Vec<_>>() })
    }

    /// §2.1 `check_questions`: the shape of AskUserQuestion, cut to what the card shows. The error
    /// is a sentence for the model.
    #[test]
    fn check_questions_cases() {
        let ok = serde_json::json!({ "questions": [question("Q-ONE: pick one?", false, &["A", "B"]), question("Q-TWO: pick many?", true, &["X", "Y", "Z"])] });
        let views = check_questions(&ok).unwrap();
        assert_eq!(views.len(), 2);
        assert_eq!((views[0].question.as_str(), views[0].header.as_str(), views[0].multi, views[0].options.len()), ("Q-ONE: pick one?", "H", false, 2));
        assert!(views[1].multi);
        // A preview with CRLF line ends comes out with LF; a long one is cut, not refused.
        let mut q = question("Which?", false, &["A", "B"]);
        q["options"][0]["preview"] = serde_json::json!("line 1\r\nline 2");
        q["options"][1]["preview"] = serde_json::json!("p".repeat(PREVIEW_CHARS + 50));
        let v = check_questions(&serde_json::json!({ "questions": [q] })).unwrap();
        assert_eq!(v[0].options[0].preview.as_deref(), Some("line 1\nline 2"));
        assert_eq!(v[0].options[1].preview.as_ref().map(|p| p.chars().count()), Some(PREVIEW_CHARS));
        assert_eq!(serde_json::to_value(&v[0].options[0]).unwrap()["label"], "A");
        assert!(serde_json::to_value(&check_questions(&ok).unwrap()[0].options[0]).unwrap().get("preview").is_none(), "no preview: no key");
        // Refused: 0 or 5 questions, 1 or 5 options, a repeated question or label, a control or a
        // hidden format character where the card shows the model's words, text too long, a field missing.
        let five: Vec<Value> = (0..5).map(|i| question(&format!("q{i}?"), false, &["A", "B"])).collect();
        let bidi = format!("pick{}one?", char::from_u32(0x202E).unwrap());
        let zw = format!("A{}", char::from_u32(0x200B).unwrap());
        let bell = format!("ring{}?", char::from_u32(7).unwrap());
        let bad = [
            serde_json::json!({ "questions": [] }),
            serde_json::json!({ "questions": five }),
            serde_json::json!({ "questions": [question("Q?", false, &["A"])] }),
            serde_json::json!({ "questions": [question("Q?", false, &["A", "B", "C", "D", "E"])] }),
            serde_json::json!({ "questions": [question("Q?", false, &["A", "B"]), question("Q?", true, &["C", "D"])] }),
            serde_json::json!({ "questions": [question("Q?", false, &["A", "A"])] }),
            serde_json::json!({ "questions": [question(&bidi, false, &["A", "B"])] }),
            serde_json::json!({ "questions": [question("Q?", false, &[&zw, "B"])] }),
            serde_json::json!({ "questions": [question(&bell, false, &["A", "B"])] }),
            serde_json::json!({ "questions": [question(&"q".repeat(QUESTION_CHARS + 1), false, &["A", "B"])] }),
            serde_json::json!({ "questions": [{ "question": "Q?", "header": "H", "options": [{ "label": "A", "description": "" }, { "label": "B", "description": "" }] }] }),
            serde_json::json!({ "questions": "Q?" }),
            serde_json::json!({}),
        ];
        for b in &bad {
            let e = check_questions(b).unwrap_err();
            assert!(e.is_ascii() && !e.is_empty(), "{e}");
        }
        // A line break and a tab in a question are text.
        assert!(check_questions(&serde_json::json!({ "questions": [question("one\ntwo\tthree?", false, &["A", "B"])] })).is_ok());
    }

    /// §2.1 `build_answers`, MR.4 (§3.6): the neutral answer, by question id (here the position), labels in the
    /// options' order, the user's own words and notes trimmed; nothing that does not fit the questions. Before MR.4 it
    /// returned Claude Code's form (answers keyed by question text, joined with ", "), which the adapter now writes.
    #[test]
    fn build_answers_checks_labels() {
        let qs = check_questions(&serde_json::json!({ "questions": [question("Q-ONE: pick one?", false, &["A", "B"]), question("Q-TWO: pick many?", true, &["X", "Y", "Z"])] })).unwrap();
        let a = |q: &str, labels: &[&str], other: Option<&str>, notes: Option<&str>| AnswerReq {
            id: None, question: q.into(), labels: labels.iter().map(|s| s.to_string()).collect(), other: other.map(str::to_string), notes: notes.map(str::to_string),
        };
        let given = build_answers(&qs, &[a("Q-ONE: pick one?", &["B"], None, Some(" because ")), a("Q-TWO: pick many?", &["Z", "X"], Some(" typed "), None)]).unwrap();
        assert_eq!(given, serde_json::json!({ "answers": [{ "id": "0", "labels": ["B"], "notes": "because" }, { "id": "1", "labels": ["X", "Z"], "other": "typed" }] }));
        // Its own words alone; a question with nothing chosen carries no labels.
        let given = build_answers(&qs, &[a("Q-ONE: pick one?", &[], Some("neither"), None), a("Q-TWO: pick many?", &[], None, None)]).unwrap();
        assert_eq!(given, serde_json::json!({ "answers": [{ "id": "0", "labels": [], "other": "neither" }, { "id": "1", "labels": [] }] }));
        // By id: the window may name the question by its id instead of its text.
        let by_id = AnswerReq { id: Some("1".into()), ..a("", &["Y"], None, None) };
        assert_eq!(build_answers(&qs, &[by_id]).unwrap(), serde_json::json!({ "answers": [{ "id": "1", "labels": ["Y"] }] }));
        // Do not fit: an unknown label, two on a single choice, an unknown question, a question
        // twice, nothing answered (notes alone), words too long or with a control character.
        let long = "w".repeat(ANSWER_TEXT_CHARS + 1);
        let bell = format!("a{}b", char::from_u32(7).unwrap());
        for bad in [
            vec![a("Q-ONE: pick one?", &["C"], None, None)],
            vec![a("Q-ONE: pick one?", &["A", "B"], None, None)],
            vec![a("Q-THREE?", &["A"], None, None)],
            vec![a("Q-ONE: pick one?", &["A"], None, None), a("Q-ONE: pick one?", &["B"], None, None)],
            vec![a("Q-ONE: pick one?", &[], None, Some("just notes"))],
            vec![],
            vec![a("Q-ONE: pick one?", &[], Some(&long), None)],
            vec![a("Q-ONE: pick one?", &["A"], None, Some(&bell))],
        ] {
            assert_eq!(build_answers(&qs, &bad), None, "{bad:?}");
        }
    }

    /// §3.6, F31 (MR.4): a question keeps the runtime's own id, else its position; two with the same text stay apart
    /// when each has an id of its own, and are refused when the text is all the runtime keys its answers by; two with
    /// one id are refused.
    #[test]
    fn questions_carry_ids() {
        let with = |id: &str, q: &str| {
            let mut v = question(q, false, &["A", "B"]);
            v["id"] = serde_json::json!(id);
            v
        };
        let qs = super::check_questions(&serde_json::json!([with("q-a", "Same?"), with("q-b", "Same?")])).unwrap();
        assert_eq!(qs.iter().map(|q| q.id.as_str()).collect::<Vec<_>>(), ["q-a", "q-b"]);
        let a = |id: &str, l: &str| AnswerReq { id: Some(id.into()), question: "Same?".into(), labels: vec![l.into()], other: None, notes: None };
        assert_eq!(build_answers(&qs, &[a("q-a", "A"), a("q-b", "B")]).unwrap(), serde_json::json!({ "answers": [{ "id": "q-a", "labels": ["A"] }, { "id": "q-b", "labels": ["B"] }] }));
        assert_eq!(build_answers(&qs, &[a("q-a", "A"), a("q-a", "B")]), None, "a question answered twice");
        assert!(super::check_questions(&serde_json::json!([question("Same?", false, &["A", "B"]), question("Same?", false, &["C", "D"])])).unwrap_err().contains("same text"));
        assert!(super::check_questions(&serde_json::json!([with("q-a", "Same?"), question("Same?", false, &["C", "D"])])).unwrap_err().contains("same text"));
        assert!(super::check_questions(&serde_json::json!([with("x", "One?"), with("x", "Two?")])).unwrap_err().contains("same id"));
        // An id that is no usable text is no id: the position stands in.
        let qs = super::check_questions(&serde_json::json!([with("", "One?"), question("Two?", false, &["A", "B"])])).unwrap();
        assert_eq!(qs.iter().map(|q| q.id.as_str()).collect::<Vec<_>>(), ["0", "1"]);
        assert_eq!(serde_json::to_value(&qs[1]).unwrap()["id"], "1");
    }

    #[test]
    fn controls_default_and_serde() {
        assert!(Controls::default().is_default());
        let c: Controls = serde_json::from_str("{}").unwrap();
        assert_eq!(c, Controls::default());
        assert_eq!(c.max_agents, MAX_AGENTS_DEFAULT);
        let req: ControlsReq = serde_json::from_str(r#"{"effort":"high","thinking":"off","fast":true}"#).unwrap();
        assert_eq!(req, ControlsReq { effort: Some(High), thinking: Some(Thinking::Off), fast: true, ultracode: false });
        assert!(serde_json::from_str::<ControlsReq>(r#"{"effort":"extreme"}"#).is_err());
    }
}
