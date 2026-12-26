//! The action vocabulary (docs/runtime-spec.md §1): what the policy, the cards and the audit see of one tool call,
//! in neutral words, whatever runtime made it. A runtime's raw call (its tool name, its input, its hints) becomes an
//! `Action` through the runtime's **tool map**, a JSON file (§1.6): the built-in ones are compiled in
//! (`crates/ade-core/runtimes/tools/`), a user's or an integrator's are read from `<data_dir>/runtimes/tools/`
//! (runtimes.rs `load_maps`).
//!
//! Pure: no I/O, no `Core`. Every map is parsed and compiled once when it loads (patterns, pointers, the rules with a
//! literal tool name indexed by that name), so a decision reads no file and parses nothing. `ToolMaps::action` is
//! total: every call gets an action, `other` at worst (D3).

use crate::msg::Msg;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::OnceLock;

// ------------------------------------------------------------------------------------- constants

/// The map format this core reads (§1.6 `schema`).
pub const MAP_SCHEMA: u64 = 1;
/// The built-in tool maps, compiled in (Appendix C). A registry entry names one by its id (`tools`).
pub const BUILTIN_MAPS: &[(&str, &str)] = &[
    ("claude-code.json", include_str!("../runtimes/tools/claude-code.json")),
    ("pi.json", include_str!("../runtimes/tools/pi.json")),
    ("acp.json", include_str!("../runtimes/tools/acp.json")),
    ("acp-opencode.json", include_str!("../runtimes/tools/acp-opencode.json")),
];
/// The runtime and the map of an action the core makes up itself (`Action::synthetic`: the stage scan, the stage
/// preview).
pub const SYNTHETIC: &str = "core";
/// Characters of `Action::target`.
pub const TARGET_CHARS: usize = 300;
/// Hex digits of a map's sha256 in its tag (`<id>@<digits>`, §1.3 `map`).
pub const MAP_HASH_HEX: usize = 12;
/// Characters of a map problem's detail.
pub const DETAIL_CHARS: usize = 2000;
/// The channels a request may name (§3.6 `tool_call.channel`); a request that names none is `tool`.
pub const CHANNEL_TOOL: &str = "tool";
pub const CHANNELS: &[&str] = &[CHANNEL_TOOL, "fs/read_text_file", "fs/write_text_file"];
/// The parts of the call a map's pointer starts from (§1.6 "the call a map reads").
pub const CALL_PARTS: &[&str] = &["tool", "input", "hints", "channel"];
/// The keys a rule's `match` may hold besides pointers.
pub const MATCH_KEYS: &[&str] = &["tool", "kind", "channel"];
/// The fields of a rule, and of a map.
pub const RULE_FIELDS: &[&str] = &["match", "class", "facets", "keys", "escapes", "label"];
pub const DEFAULT_FIELDS: &[&str] = &["class", "facets", "label"];
pub const MAP_FIELDS: &[&str] = &["schema", "id", "extends", "rules", "default"];
/// The languages a map's `label` is written in (§1.6), each required.
pub const LABEL_LANGS: &[&str] = &["zh-CN", "en"];
/// Text a boolean facet reads as false (§1.4, F25: any other text is true, as Claude Code reads `run_in_background`).
pub const FALSE_WORDS: &[&str] = &["false", "0"];
/// Facets by the kind of value they hold (§1.2). `paths` is a list; `targets` and the one-target shorthand
/// (`TARGET_FACETS`) describe the files a `write` or `edit` changes; for any other class `path` is the one path it
/// names (`paths`).
pub const TEXT_FACETS: &[&str] = &[
    "command", "shell", "root", "name_pattern", "content_pattern", "file_glob", "url", "query", "agent_kind", "model", "effort", "prompt", "script", "name", "id",
    "tool", "server", "cwd",
];
pub const FLAG_FACETS: &[&str] = &["background", "monitor"];
pub const NUMBER_FACETS: &[&str] = &["timeout_ms"];
pub const VALUE_FACETS: &[&str] = &["questions", "entries"];
pub const TARGET_FACETS: &[&str] = &["path", "to", "change", "content", "edits", "cell", "diff"];
pub const TARGET_ITEM_FIELDS: &[&str] = &["path", "change", "to", "content", "diff"];
pub const EDIT_FIELDS: &[&str] = &["old", "new", "all"];
pub const CELL_FIELDS: &[&str] = &["id", "source", "mode", "kind"];
/// How many steps of `extends` a map may take before it counts as a cycle.
pub const EXTENDS_MAX: usize = 16;

// ----------------------------------------------------------------------------------- the vocabulary

/// The sixteen classes (§1.1). The set is closed: adding a class is a core change, adding a runtime never is.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Class {
    Read,
    Write,
    Edit,
    RunCommand,
    Search,
    List,
    WebFetch,
    WebSearch,
    SpawnAgent,
    AskUser,
    Plan,
    Workflow,
    Skill,
    AppTool,
    Internal,
    Other,
}

impl Class {
    pub const ALL: [Class; 16] = [
        Class::Read, Class::Write, Class::Edit, Class::RunCommand, Class::Search, Class::List, Class::WebFetch, Class::WebSearch, Class::SpawnAgent,
        Class::AskUser, Class::Plan, Class::Workflow, Class::Skill, Class::AppTool, Class::Internal, Class::Other,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Class::Read => "read",
            Class::Write => "write",
            Class::Edit => "edit",
            Class::RunCommand => "run_command",
            Class::Search => "search",
            Class::List => "list",
            Class::WebFetch => "web_fetch",
            Class::WebSearch => "web_search",
            Class::SpawnAgent => "spawn_agent",
            Class::AskUser => "ask_user",
            Class::Plan => "plan",
            Class::Workflow => "workflow",
            Class::Skill => "skill",
            Class::AppTool => "app_tool",
            Class::Internal => "internal",
            Class::Other => "other",
        }
    }

    pub fn parse(s: &str) -> Option<Class> {
        Class::ALL.into_iter().find(|c| c.name() == s)
    }

    /// The last column of §1.1: a call of this class can change files, so a check that passed before it no longer
    /// proves anything. `other` counts as a change on purpose (NY4, F12).
    pub fn may_change_files(self) -> bool {
        matches!(self, Class::Write | Class::Edit | Class::RunCommand | Class::Other)
    }

    /// The classes whose rule reads facets, so an input key the map does not list, or a facet of the wrong type, keeps a
    /// call from being allowed without a person (§1.1). Not `plan` and `internal` (their rule reads no facet), not
    /// `app_tool` (the core checks its own tools' input when it runs them), not `other` (it asks anyway).
    pub fn reads_facets(self) -> bool {
        !matches!(self, Class::Plan | Class::Internal | Class::AppTool | Class::Other)
    }

    /// A class that writes files: its facets are targets.
    pub fn writes(self) -> bool {
        matches!(self, Class::Write | Class::Edit)
    }
}

/// How a target changes its file (§1.2).
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum Change {
    #[default]
    Replace,
    Delete,
    Move,
}

impl Change {
    pub const ALL: [Change; 3] = [Change::Replace, Change::Delete, Change::Move];
    pub fn name(self) -> &'static str {
        match self {
            Change::Replace => "replace",
            Change::Delete => "delete",
            Change::Move => "move",
        }
    }
    fn parse(s: &str) -> Option<Change> {
        Change::ALL.into_iter().find(|c| c.name() == s)
    }
}

/// One replacement an `edit` makes.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct EditFacet {
    pub old: String,
    pub new: String,
    pub all: bool,
}

/// A notebook cell an `edit` changes.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct CellFacet {
    pub id: Option<String>,
    pub source: Option<String>,
    pub mode: Option<String>,
    pub kind: Option<String>,
}

/// One file a `write` or `edit` call changes. A call that changes several files (an ACP edit with several locations,
/// a patch whose changes its runtime lists) has several.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct Target {
    pub path: String,
    pub change: Change,
    pub to: Option<String>,
    pub content: Option<String>,
    pub edits: Vec<EditFacet>,
    pub cell: Option<CellFacet>,
    /// A diff the runtime gave for this file: shown on the card, read by step 6's attribution.
    pub diff: Option<String>,
}

/// What a call targets, in neutral words. Every field is optional; a class reads the ones its rule needs (§1.1).
/// Filled only by a tool map (§1.6), or by the core for its own questions to the policy (`Action::synthetic`).
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct Facets {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub paths: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub targets: Vec<Target>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shell: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub background: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub monitor: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timeout_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub root: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name_pattern: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content_pattern: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_glob: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub query: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub questions: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entries: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub script: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server: Option<String>,
    /// The folder a command starts in, where its call names one (OpenCode's `cwd`): the policy holds it to the task's.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
}

impl Facets {
    /// The facets of a call that replaces one file: the core's own question "may this file be written?" (the stage
    /// scan, the stage preview).
    pub fn one_target(path: &str) -> Facets {
        Facets { targets: vec![Target { path: path.into(), ..Default::default() }], ..Default::default() }
    }

    fn set_text(&mut self, name: &str, v: String) {
        let slot = match name {
            "command" => &mut self.command,
            "shell" => &mut self.shell,
            "root" => &mut self.root,
            "name_pattern" => &mut self.name_pattern,
            "content_pattern" => &mut self.content_pattern,
            "file_glob" => &mut self.file_glob,
            "url" => &mut self.url,
            "query" => &mut self.query,
            "agent_kind" => &mut self.agent_kind,
            "model" => &mut self.model,
            "effort" => &mut self.effort,
            "prompt" => &mut self.prompt,
            "script" => &mut self.script,
            "name" => &mut self.name,
            "id" => &mut self.id,
            "tool" => &mut self.tool,
            "cwd" => &mut self.cwd,
            _ => &mut self.server,
        };
        *slot = Some(v);
    }
}

/// One tool call as the policy, the card and the audit see it.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Action {
    pub class: Class,
    pub facets: Facets,
    /// Registry id of the runtime that made the call ("claude-code", "pi", "opencode", …).
    pub runtime: String,
    /// The runtime's own tool name and input, unchanged: what the card folds under 「原始调用」.
    pub tool: String,
    pub input: Value,
    /// Input keys the map does not list for this tool; facets whose value had the wrong type; keys the map names as
    /// escapes that were present and not null.
    pub unrecognized: Vec<String>,
    pub malformed: Vec<String>,
    pub escapes: Vec<String>,
    /// The tool map that classed it: its id and the first `MAP_HASH_HEX` hex digits of its sha256 (`<id>@<digits>`).
    pub map: String,
    /// The map's own name for the tool, `{"zh-CN": …, "en": …}` (§1.6 `label`), shown as data.
    pub label: Option<Value>,
}

impl Action {
    /// Short, non-secret description of what the call targets: the first of targets[0].path (with the count of the
    /// others when there are several), paths[0], command, url, root, name_pattern, content_pattern, query, id, tool;
    /// clipped to `TARGET_CHARS`.
    pub fn target(&self) -> String {
        let f = &self.facets;
        let t = match f.targets.split_first() {
            Some((first, [])) => first.path.clone(),
            Some((first, rest)) => format!("{} (+{})", first.path, rest.len()),
            None => [&f.paths.first().cloned(), &f.command, &f.url, &f.root, &f.name_pattern, &f.content_pattern, &f.query, &f.id, &f.tool]
                .into_iter()
                .find_map(|x| x.clone())
                .unwrap_or_default(),
        };
        crate::clip(&t, TARGET_CHARS)
    }

    /// By class (§1.1): a check's proof no longer stands after it.
    pub fn may_change_files(&self) -> bool {
        self.class.may_change_files()
    }

    /// An action the core makes up for its own questions to the policy (the stage scan, the stage preview): runtime and
    /// map `core`, no raw call.
    pub fn synthetic(class: Class, facets: Facets) -> Action {
        Action {
            class, facets, runtime: SYNTHETIC.into(), tool: String::new(), input: json!({}), unrecognized: vec![], malformed: vec![], escapes: vec![],
            map: SYNTHETIC.into(), label: None,
        }
    }

    /// The paths a `write` or `edit` names: every target's `path`, and `to` where it moves the file.
    pub fn written_paths(&self) -> Vec<&str> {
        self.facets.targets.iter().flat_map(|t| std::iter::once(t.path.as_str()).chain(t.to.as_deref())).collect()
    }

    /// The input keys the card marks (§1.1): unrecognized ones and the facets of the wrong type, once each.
    pub fn doubtful(&self) -> Vec<String> {
        let mut out = self.unrecognized.clone();
        for m in &self.malformed {
            if !out.contains(m) {
                out.push(m.clone());
            }
        }
        out
    }

    /// The action as the window gets it beside the raw call (WR2's contract): class, target, facets, the marked keys
    /// and the map's label as registry text (`{"data": …}`). Facets larger than `max_bytes` are left out: the raw input
    /// shown beside it is cut at the same size.
    pub fn view(&self, max_bytes: usize) -> Value {
        let facets = serde_json::to_value(&self.facets).unwrap_or(Value::Null);
        let size = serde_json::to_vec(&facets).map(|b| b.len()).unwrap_or(usize::MAX);
        let mut v = json!({
            "class": self.class, "target": self.target(), "unrecognized": self.unrecognized, "malformed": self.malformed, "escapes": self.escapes,
            "label": self.label.as_ref().map(|l| json!({ "data": l })),
        });
        if size <= max_bytes {
            v["facets"] = facets;
        }
        v
    }

    /// How the core classed the call, for the adapter's log and the kit (§3.6 `tool_call` reply's `action`).
    pub fn reply(&self) -> Value {
        json!({ "class": self.class.name(), "target": self.target(), "map": self.map })
    }
}

/// The call a map reads (§1.6): `{"tool", "input", "hints", "channel"}`.
#[derive(Debug, Clone)]
pub struct Call {
    tool: Value,
    input: Value,
    hints: Value,
    channel: Value,
}

impl Call {
    /// A call of `tool` with its raw `input` and the runtime's `hints` (`null` when it gave none), on `channel` (`tool`
    /// when the request names none).
    pub fn new(tool: &str, input: Value, hints: Value, channel: Option<&str>) -> Call {
        Call { tool: Value::String(tool.into()), input, hints, channel: Value::String(channel.unwrap_or(CHANNEL_TOOL).into()) }
    }
    pub fn tool(&self) -> &str {
        self.tool.as_str().unwrap_or_default()
    }
    pub fn input(&self) -> &Value {
        &self.input
    }
    fn part(&self, p: Part) -> &Value {
        match p {
            Part::Tool => &self.tool,
            Part::Input => &self.input,
            Part::Hints => &self.hints,
            Part::Channel => &self.channel,
        }
    }
}

/// The runtime a call comes from, the map its entry names, and how it names the app's own tools.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RuntimeRef {
    pub id: String,
    pub map: String,
    pub app: Option<AppNaming>,
}

/// The app's tools as one runtime calls them (R2): its effective `app_tools.name` (`ade_{id}`, `mcp__ade__{id}`, `{id}`) and
/// the ids offered (a task's catalog, or every tool of the app where no task is in view). A call of one of them is the
/// app's own whatever the runtime's map says: `app_tool` with its id, the question tool `ask_user` with its questions.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppNaming {
    pub pattern: String,
    pub ids: Vec<String>,
}

impl RuntimeRef {
    pub fn new(id: &str, map: &str) -> RuntimeRef {
        RuntimeRef { id: id.into(), map: map.into(), app: None }
    }

    /// The same runtime, with how it names the app's tools (none where it has no app tools).
    pub fn with_app(mut self, pattern: Option<&str>, ids: Vec<String>) -> RuntimeRef {
        self.app = pattern.map(|p| AppNaming { pattern: p.to_string(), ids });
        self
    }

    /// The app tool a call names, by the runtime's naming: the id, when it is one offered. A call through an ACP client
    /// channel (`fs/…`) is never one.
    pub fn app_id(&self, call: &Call) -> Option<String> {
        let app = self.app.as_ref()?;
        if call.channel.as_str() != Some(CHANNEL_TOOL) {
            return None;
        }
        let (head, tail) = app.pattern.split_once(APP_ID)?;
        let id = call.tool().strip_prefix(head)?.strip_suffix(tail)?;
        app.ids.iter().find(|x| *x == id).cloned()
    }
}

/// The capture of an `app_tools.name` pattern that the id fills.
pub const APP_ID: &str = "{id}";
/// The app's question tool (prompt.rs `ASK_USER`), classed `ask_user` (§3.6).
const APP_ASK_USER: &str = "ask_user";

// --------------------------------------------------------------------------------------- patterns

/// A `tool` pattern (§1.6): literal text, `*` (any run of characters) and `{name}` captures (a non-empty run without
/// `/`). A capture takes the shortest run that lets the rest match.
#[derive(Debug, Clone)]
pub struct Pattern {
    src: String,
    parts: Vec<Seg>,
}

#[derive(Debug, Clone, PartialEq)]
enum Seg {
    Lit(String),
    Star,
    Cap(String),
}

fn capture_name(n: &str) -> bool {
    let mut b = n.bytes();
    b.next().is_some_and(|c| c.is_ascii_lowercase() || c == b'_') && b.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
}

impl Pattern {
    pub fn parse(src: &str) -> Result<Pattern, String> {
        let mut parts = vec![];
        let mut lit = String::new();
        let mut rest = src;
        while let Some(c) = rest.chars().next() {
            match c {
                '*' => {
                    if !lit.is_empty() {
                        parts.push(Seg::Lit(std::mem::take(&mut lit)));
                    }
                    parts.push(Seg::Star);
                    rest = &rest[1..];
                }
                '{' => {
                    let end = rest.find('}').ok_or_else(|| format!("the pattern \"{src}\" opens a capture it does not close"))?;
                    let name = &rest[1..end];
                    if !capture_name(name) {
                        return Err(format!("the pattern \"{src}\" has a capture named \"{name}\" (a-z, 0-9 and _)"));
                    }
                    if !lit.is_empty() {
                        parts.push(Seg::Lit(std::mem::take(&mut lit)));
                    }
                    parts.push(Seg::Cap(name.into()));
                    rest = &rest[end + 1..];
                }
                '}' => return Err(format!("the pattern \"{src}\" closes a capture it did not open")),
                _ => {
                    lit.push(c);
                    rest = &rest[c.len_utf8()..];
                }
            }
        }
        if !lit.is_empty() {
            parts.push(Seg::Lit(lit));
        }
        if parts.is_empty() {
            return Err("an empty pattern".into());
        }
        Ok(Pattern { src: src.into(), parts })
    }

    /// The name itself, when the pattern is one literal name.
    pub fn literal(&self) -> Option<&str> {
        match self.parts.as_slice() {
            [Seg::Lit(l)] => Some(l),
            _ => None,
        }
    }

    pub fn source(&self) -> &str {
        &self.src
    }

    fn captures(&self) -> impl Iterator<Item = &str> {
        self.parts.iter().filter_map(|s| match s {
            Seg::Cap(n) => Some(n.as_str()),
            _ => None,
        })
    }

    /// Whether `s` matches; the captures are added to `caps`.
    pub fn matches(&self, s: &str, caps: &mut Vec<(String, String)>) -> bool {
        let at = caps.len();
        if go(&self.parts, s, caps) {
            return true;
        }
        caps.truncate(at);
        false
    }
}

fn go(parts: &[Seg], s: &str, caps: &mut Vec<(String, String)>) -> bool {
    let Some((first, rest)) = parts.split_first() else { return s.is_empty() };
    match first {
        Seg::Lit(l) => s.strip_prefix(l.as_str()).is_some_and(|t| go(rest, t, caps)),
        Seg::Star => s.char_indices().map(|(i, _)| i).chain(std::iter::once(s.len())).any(|i| go(rest, &s[i..], caps)),
        Seg::Cap(name) => {
            for (i, c) in s.char_indices() {
                if c == '/' {
                    return false;
                }
                let end = i + c.len_utf8();
                caps.push((name.clone(), s[..end].to_string()));
                if go(rest, &s[end..], caps) {
                    return true;
                }
                caps.pop();
            }
            false
        }
    }
}

// --------------------------------------------------------------------------------------- pointers

#[derive(Debug, Clone, Copy, PartialEq)]
enum Part {
    Tool,
    Input,
    Hints,
    Channel,
}

/// A JSON pointer (RFC 6901): into the call (its first token one of `CALL_PARTS`), or, inside an `each`'s `item`,
/// into the element (`""` is the element itself).
#[derive(Debug, Clone)]
struct Ptr {
    from: Option<Part>,
    tokens: Vec<String>,
}

fn parse_ptr(s: &str, in_call: bool) -> Result<Ptr, String> {
    if s.is_empty() && !in_call {
        return Ok(Ptr { from: None, tokens: vec![] });
    }
    let body = s.strip_prefix('/').ok_or_else(|| format!("\"{s}\" is not a JSON pointer"))?;
    let mut tokens = vec![];
    for raw in body.split('/') {
        let mut t = String::new();
        let mut chars = raw.chars();
        while let Some(c) = chars.next() {
            if c == '~' {
                match chars.next() {
                    Some('0') => t.push('~'),
                    Some('1') => t.push('/'),
                    _ => return Err(format!("\"{s}\" is not a JSON pointer (~ must be ~0 or ~1)")),
                }
            } else {
                t.push(c);
            }
        }
        tokens.push(t);
    }
    if !in_call {
        return Ok(Ptr { from: None, tokens });
    }
    let first = tokens.remove(0);
    let from = match first.as_str() {
        "tool" => Part::Tool,
        "input" => Part::Input,
        "hints" => Part::Hints,
        "channel" => Part::Channel,
        _ => return Err(format!("the pointer \"{s}\" starts at {first}, not at one of {}", CALL_PARTS.join(", "))),
    };
    Ok(Ptr { from: Some(from), tokens })
}

fn walk<'v>(mut v: &'v Value, tokens: &[String]) -> Option<&'v Value> {
    for t in tokens {
        v = match v {
            Value::Object(m) => m.get(t)?,
            Value::Array(a) => {
                let ok = t == "0" || (!t.starts_with('0') && !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit()));
                a.get(if ok { t.parse::<usize>().ok()? } else { return None })?
            }
            _ => return None,
        };
    }
    Some(v)
}

/// Where a pointer reads from: the call, or an element of an `each`.
#[derive(Clone, Copy)]
enum Scope<'a> {
    Call(&'a Call),
    Item(&'a Value),
}

fn get<'a>(scope: Scope<'a>, p: &Ptr) -> Option<&'a Value> {
    let v = match (scope, p.from) {
        (Scope::Call(c), Some(part)) => walk(c.part(part), &p.tokens),
        (Scope::Item(v), _) => walk(v, &p.tokens),
        (Scope::Call(_), None) => None,
    }?;
    (!v.is_null()).then_some(v)
}

// ------------------------------------------------------------------------------------ expressions

/// A facet expression (§1.6): a pointer, the first present of several, a constant, a capture.
#[derive(Debug, Clone)]
enum Expr {
    Ptr(Ptr),
    First(Vec<Ptr>),
    Const(Value),
    Cap(String),
}

type Caps = [(String, String)];

fn eval<'a>(e: &'a Expr, scope: Scope<'a>, caps: &'a Caps) -> Option<Cow<'a, Value>> {
    match e {
        Expr::Ptr(p) => get(scope, p).map(Cow::Borrowed),
        Expr::First(ps) => ps.iter().find_map(|p| get(scope, p)).map(Cow::Borrowed),
        Expr::Const(v) => (!v.is_null()).then_some(Cow::Borrowed(v)),
        Expr::Cap(n) => caps.iter().find(|(k, _)| k == n).map(|(_, v)| Cow::Owned(Value::String(v.clone()))),
    }
}

/// Reading a facet's value: wrong types are counted in `malformed` under the facet's name.
struct Reader<'a> {
    caps: &'a Caps,
    malformed: Vec<String>,
}

impl<'a> Reader<'a> {
    fn bad(&mut self, name: &str) {
        if !self.malformed.iter().any(|m| m == name) {
            self.malformed.push(name.into());
        }
    }
    fn text(&mut self, name: &str, e: Option<&'a Expr>, scope: Scope<'a>) -> Option<String> {
        let v = eval(e?, scope, self.caps)?;
        match v.as_str() {
            Some(s) => Some(s.to_string()),
            None => {
                self.bad(name);
                None
            }
        }
    }
    /// §1.4: read as Claude Code reads `run_in_background` (F25): text other than "false" or "0", or a number other
    /// than 0, is true.
    fn flag(&mut self, e: Option<&'a Expr>, scope: Scope<'a>) -> Option<bool> {
        let v = eval(e?, scope, self.caps)?;
        Some(match v.as_ref() {
            Value::Bool(b) => *b,
            Value::String(s) => !FALSE_WORDS.contains(&s.trim().to_ascii_lowercase().as_str()),
            Value::Number(n) => n.as_f64() != Some(0.0),
            _ => true,
        })
    }
    fn number(&mut self, name: &str, e: Option<&'a Expr>, scope: Scope<'a>) -> Option<u64> {
        let v = eval(e?, scope, self.caps)?;
        let n = v.as_u64().or_else(|| v.as_f64().filter(|f| f.is_finite() && *f >= 0.0).map(|f| f as u64));
        if n.is_none() {
            self.bad(name);
        }
        n
    }
    fn value(&mut self, e: Option<&'a Expr>, scope: Scope<'a>) -> Option<Value> {
        eval(e?, scope, self.caps).map(Cow::into_owned)
    }
    fn change(&mut self, e: Option<&'a Expr>, scope: Scope<'a>) -> Change {
        let Some(v) = e.and_then(|e| eval(e, scope, self.caps)) else { return Change::Replace };
        match v.as_str().and_then(Change::parse) {
            Some(c) => c,
            None => {
                self.bad("change");
                Change::Replace
            }
        }
    }
    /// An `each`'s array: present and an array, else nothing (and `malformed` when present but no array).
    fn array(&mut self, name: &str, at: &Ptr, scope: Scope<'a>) -> &'a [Value] {
        match get(scope, at) {
            Some(Value::Array(a)) => a,
            Some(_) => {
                self.bad(name);
                &[]
            }
            None => &[],
        }
    }
}

#[derive(Debug, Clone)]
enum ListExpr {
    Exprs(Vec<Expr>),
    Each { at: Ptr, item: Ptr },
}

#[derive(Debug, Clone, Default)]
struct EditItem {
    old: Option<Expr>,
    new: Option<Expr>,
    all: Option<Expr>,
}

#[derive(Debug, Clone)]
enum EditsExpr {
    One(EditItem),
    Each { at: Ptr, item: EditItem },
}

#[derive(Debug, Clone, Default)]
struct TargetItem {
    path: Option<Expr>,
    change: Option<Expr>,
    to: Option<Expr>,
    content: Option<Expr>,
    diff: Option<Expr>,
}

#[derive(Debug, Clone, Default)]
struct CellExpr {
    id: Option<Expr>,
    source: Option<Expr>,
    mode: Option<Expr>,
    kind: Option<Expr>,
}

/// The one-target shorthand: the call's one target, from pointers into the call.
#[derive(Debug, Clone, Default)]
struct OneTarget {
    item: TargetItem,
    edits: Option<EditsExpr>,
    cell: Option<CellExpr>,
}

#[derive(Debug, Clone, Default)]
struct FacetExprs {
    paths: Option<ListExpr>,
    targets: Option<(Ptr, TargetItem)>,
    one: Option<OneTarget>,
    text: Vec<(String, Expr)>,
    flags: Vec<(String, Expr)>,
    numbers: Vec<(String, Expr)>,
    values: Vec<(String, Expr)>,
}

impl EditItem {
    fn read<'a>(&'a self, r: &mut Reader<'a>, scope: Scope<'a>) -> Option<EditFacet> {
        let old = r.text("edits", self.old.as_ref(), scope);
        let new = r.text("edits", self.new.as_ref(), scope);
        let all = r.flag(self.all.as_ref(), scope).unwrap_or(false);
        Some(EditFacet { old: old?, new: new?, all })
    }
}

impl TargetItem {
    fn read<'a>(&'a self, r: &mut Reader<'a>, scope: Scope<'a>) -> Option<Target> {
        let path = r.text("path", self.path.as_ref(), scope)?;
        Some(Target {
            path,
            change: r.change(self.change.as_ref(), scope),
            to: r.text("to", self.to.as_ref(), scope),
            content: r.text("content", self.content.as_ref(), scope),
            diff: r.text("diff", self.diff.as_ref(), scope),
            edits: vec![],
            cell: None,
        })
    }
}

impl FacetExprs {
    fn read<'a>(&'a self, call: &'a Call, r: &mut Reader<'a>) -> Facets {
        let scope = Scope::Call(call);
        let mut f = Facets::default();
        match &self.paths {
            Some(ListExpr::Exprs(es)) => {
                for e in es {
                    if let Some(p) = r.text("paths", Some(e), scope) {
                        f.paths.push(p);
                    }
                }
            }
            Some(ListExpr::Each { at, item }) => {
                for el in r.array("paths", at, scope) {
                    if let Some(p) = get(Scope::Item(el), item) {
                        match p.as_str() {
                            Some(s) => f.paths.push(s.into()),
                            None => r.bad("paths"),
                        }
                    }
                }
            }
            None => {}
        }
        if let Some((at, item)) = &self.targets {
            for el in r.array("targets", at, scope) {
                if let Some(t) = item.read(r, Scope::Item(el)) {
                    f.targets.push(t);
                }
            }
        }
        if let Some(one) = &self.one {
            if let Some(mut t) = one.item.read(r, scope) {
                match &one.edits {
                    Some(EditsExpr::One(item)) => t.edits.extend(item.read(r, scope)),
                    Some(EditsExpr::Each { at, item }) => {
                        for el in r.array("edits", at, scope) {
                            t.edits.extend(item.read(r, Scope::Item(el)));
                        }
                    }
                    None => {}
                }
                if let Some(c) = &one.cell {
                    let cell = CellFacet {
                        id: r.text("cell", c.id.as_ref(), scope),
                        source: r.text("cell", c.source.as_ref(), scope),
                        mode: r.text("cell", c.mode.as_ref(), scope),
                        kind: r.text("cell", c.kind.as_ref(), scope),
                    };
                    if cell != CellFacet::default() {
                        t.cell = Some(cell);
                    }
                }
                f.targets.push(t);
            }
        }
        for (name, e) in &self.text {
            if let Some(v) = r.text(name, Some(e), scope) {
                f.set_text(name, v);
            }
        }
        for (name, e) in &self.flags {
            let v = r.flag(Some(e), scope);
            match name.as_str() {
                "background" => f.background = v,
                _ => f.monitor = v,
            }
        }
        for (name, e) in &self.numbers {
            f.timeout_ms = r.number(name, Some(e), scope);
        }
        for (name, e) in &self.values {
            let v = r.value(Some(e), scope);
            match name.as_str() {
                "questions" => f.questions = v,
                _ => f.entries = v,
            }
        }
        f
    }
}

// ---------------------------------------------------------------------------------- compiling a map

#[derive(Debug, Clone)]
enum PtrMatch {
    Pattern(Pattern),
    Equals(Value),
}

#[derive(Debug, Clone, Default)]
struct Matcher {
    tool: Option<Pattern>,
    kind: Option<String>,
    channel: Option<String>,
    pointers: Vec<(Ptr, PtrMatch)>,
}

impl Matcher {
    fn matches(&self, call: &Call, caps: &mut Vec<(String, String)>) -> bool {
        let at = caps.len();
        let ok = self.tool.as_ref().is_none_or(|p| p.matches(call.tool(), caps))
            && self.kind.as_ref().is_none_or(|k| call.hints.get("kind").and_then(Value::as_str) == Some(k))
            && self.channel.as_ref().is_none_or(|c| call.channel.as_str() == Some(c))
            && self.pointers.iter().all(|(p, m)| match (get(Scope::Call(call), p), m) {
                (Some(Value::String(s)), PtrMatch::Pattern(pat)) => pat.matches(s, caps),
                (Some(v), PtrMatch::Equals(want)) => v == want,
                _ => false,
            });
        if !ok {
            caps.truncate(at);
        }
        ok
    }
}

#[derive(Debug, Clone)]
struct Rule {
    matcher: Matcher,
    class: Class,
    facets: FacetExprs,
    /// None: the tool's keys are unknown, so every key is unrecognized.
    keys: Option<Vec<String>>,
    escapes: Vec<String>,
    label: Option<Value>,
}

/// One loaded map, compiled.
#[derive(Debug, Clone)]
struct Compiled {
    id: String,
    tag: String,
    file: String,
    user: bool,
    extends: Option<String>,
    rules: Vec<Rule>,
    /// Rules whose `tool` is one literal name, by that name; the others are tried for every call.
    literal: HashMap<String, Vec<usize>>,
    patterned: Vec<usize>,
    default: Option<Rule>,
}

impl Compiled {
    /// The rules that may match `tool`, in the map's order.
    fn candidates(&self, tool: &str) -> Vec<usize> {
        let lit = self.literal.get(tool).map_or(&[][..], Vec::as_slice);
        let mut out = Vec::with_capacity(lit.len() + self.patterned.len());
        let (mut i, mut j) = (0, 0);
        while i < lit.len() || j < self.patterned.len() {
            if j >= self.patterned.len() || (i < lit.len() && lit[i] < self.patterned[j]) {
                out.push(lit[i]);
                i += 1;
            } else {
                out.push(self.patterned[j]);
                j += 1;
            }
        }
        out
    }
}

fn obj<'a>(v: &'a Value, what: &str) -> Result<&'a Map<String, Value>, String> {
    v.as_object().ok_or_else(|| format!("{what} is not an object"))
}

fn only(m: &Map<String, Value>, allowed: &[&str], what: &str) -> Result<(), String> {
    match m.keys().find(|k| !allowed.contains(&k.as_str())) {
        Some(k) => Err(format!("{what} has an unknown field \"{k}\"")),
        None => Ok(()),
    }
}

/// A facet expression: a pointer, `{"first": [...]}`, `{"const": v}`, or a capture `"{name}"`.
fn expr(v: &Value, in_call: bool, caps: &[&str], what: &str) -> Result<Expr, String> {
    match v {
        Value::String(s) if s.starts_with('{') && s.ends_with('}') => {
            let name = &s[1..s.len() - 1];
            if !in_call || !caps.contains(&name) {
                return Err(format!("{what}: \"{s}\" names no capture of the rule's patterns"));
            }
            Ok(Expr::Cap(name.into()))
        }
        Value::String(s) => parse_ptr(s, in_call).map(Expr::Ptr).map_err(|e| format!("{what}: {e}")),
        Value::Object(o) if o.len() == 1 && o.contains_key("const") => Ok(Expr::Const(o["const"].clone())),
        Value::Object(o) if o.len() == 1 && o.contains_key("first") => {
            let list = o["first"].as_array().filter(|a| !a.is_empty()).ok_or_else(|| format!("{what}: \"first\" takes a list of pointers"))?;
            let ptrs = list.iter().map(|p| p.as_str().ok_or_else(|| format!("{what}: \"first\" takes pointers")).and_then(|s| parse_ptr(s, in_call).map_err(|e| format!("{what}: {e}")))).collect::<Result<Vec<_>, _>>()?;
            Ok(Expr::First(ptrs))
        }
        _ => Err(format!("{what} is not a pointer, a capture, {{\"first\": …}} or {{\"const\": …}}")),
    }
}

fn each(v: &Map<String, Value>, what: &str) -> Result<(Ptr, Value), String> {
    only(v, &["each", "item"], what)?;
    let at = v["each"].as_str().ok_or_else(|| format!("{what}: \"each\" takes a pointer"))?;
    let at = parse_ptr(at, true).map_err(|e| format!("{what}: {e}"))?;
    let item = v.get("item").cloned().ok_or_else(|| format!("{what}: \"each\" needs \"item\""))?;
    Ok((at, item))
}

fn edit_item(v: &Value, in_call: bool, caps: &[&str], what: &str) -> Result<EditItem, String> {
    let o = obj(v, what)?;
    only(o, EDIT_FIELDS, what)?;
    let f = |k: &str| o.get(k).map(|x| expr(x, in_call, caps, &format!("{what}.{k}"))).transpose();
    Ok(EditItem { old: f("old")?, new: f("new")?, all: f("all")? })
}

fn target_item(o: &Map<String, Value>, in_call: bool, caps: &[&str], what: &str) -> Result<TargetItem, String> {
    let f = |k: &str| o.get(k).map(|x| expr(x, in_call, caps, &format!("{what}.{k}"))).transpose();
    Ok(TargetItem { path: f("path")?, change: f("change")?, to: f("to")?, content: f("content")?, diff: f("diff")? })
}

fn facet_exprs(v: Option<&Value>, class: Class, caps: &[&str]) -> Result<FacetExprs, String> {
    let mut fx = FacetExprs::default();
    let Some(v) = v else { return Ok(fx) };
    let o = obj(v, "facets")?;
    let has_shorthand = TARGET_FACETS.iter().any(|k| o.contains_key(*k));
    if o.contains_key("targets") && has_shorthand && class.writes() {
        return Err("facets give targets and the one-target shorthand both".into());
    }
    let mut one = OneTarget::default();
    for (k, e) in o {
        let what = format!("facets.{k}");
        match k.as_str() {
            "paths" => {
                fx.paths = Some(match e {
                    Value::Array(list) => ListExpr::Exprs(list.iter().map(|x| expr(x, true, caps, &what)).collect::<Result<_, _>>()?),
                    Value::Object(m) if m.contains_key("each") => {
                        let (at, item) = each(m, &what)?;
                        let item = item.as_str().ok_or_else(|| format!("{what}: a list's item is a pointer into the element"))?;
                        ListExpr::Each { at, item: parse_ptr(item, false).map_err(|e| format!("{what}: {e}"))? }
                    }
                    other => ListExpr::Exprs(vec![expr(other, true, caps, &what)?]),
                });
            }
            "targets" => {
                let m = obj(e, &what)?;
                let (at, item) = each(m, &what)?;
                let item = obj(&item, &format!("{what}.item"))?;
                only(item, TARGET_ITEM_FIELDS, &format!("{what}.item"))?;
                if !item.contains_key("path") {
                    return Err(format!("{what}.item needs path"));
                }
                fx.targets = Some((at, target_item(item, false, caps, &format!("{what}.item"))?));
            }
            // A class that changes no files names one path: `paths`.
            "path" if !class.writes() => fx.paths = Some(ListExpr::Exprs(vec![expr(e, true, caps, &what)?])),
            "path" | "to" | "change" | "content" | "diff" if class.writes() => {
                let x = Some(expr(e, true, caps, &what)?);
                match k.as_str() {
                    "path" => one.item.path = x,
                    "to" => one.item.to = x,
                    "change" => one.item.change = x,
                    "content" => one.item.content = x,
                    _ => one.item.diff = x,
                }
            }
            "edits" if class.writes() => {
                let m = obj(e, &what)?;
                one.edits = Some(if let Some(item) = m.get("one") {
                    only(m, &["one"], &what)?;
                    EditsExpr::One(edit_item(item, true, caps, &format!("{what}.one"))?)
                } else {
                    let (at, item) = each(m, &what)?;
                    EditsExpr::Each { at, item: edit_item(&item, false, caps, &format!("{what}.item"))? }
                });
            }
            "cell" if class.writes() => {
                let m = obj(e, &what)?;
                only(m, CELL_FIELDS, &what)?;
                let f = |k: &str| m.get(k).map(|x| expr(x, true, caps, &format!("{what}.{k}"))).transpose();
                one.cell = Some(CellExpr { id: f("id")?, source: f("source")?, mode: f("mode")?, kind: f("kind")? });
            }
            k if TEXT_FACETS.contains(&k) => fx.text.push((k.into(), expr(e, true, caps, &what)?)),
            k if FLAG_FACETS.contains(&k) => fx.flags.push((k.into(), expr(e, true, caps, &what)?)),
            k if NUMBER_FACETS.contains(&k) => fx.numbers.push((k.into(), expr(e, true, caps, &what)?)),
            k if VALUE_FACETS.contains(&k) => fx.values.push((k.into(), expr(e, true, caps, &what)?)),
            k if TARGET_FACETS.contains(&k) => return Err(format!("{what}: only write and edit name files to change")),
            k => return Err(format!("facets names an unknown facet \"{k}\"")),
        }
    }
    if class.writes() && has_shorthand {
        if one.item.path.is_none() {
            return Err("facets give a target without path".into());
        }
        fx.one = Some(one);
    }
    Ok(fx)
}

fn label(v: Option<&Value>) -> Result<Option<Value>, String> {
    let Some(v) = v else { return Ok(None) };
    let o = obj(v, "label")?;
    only(o, LABEL_LANGS, "label")?;
    for lang in LABEL_LANGS {
        if !o.get(*lang).and_then(Value::as_str).is_some_and(|s| !s.trim().is_empty()) {
            return Err(format!("label needs \"{lang}\" as text"));
        }
    }
    Ok(Some(v.clone()))
}

fn strings(v: &Value, what: &str) -> Result<Vec<String>, String> {
    v.as_array()
        .ok_or_else(|| format!("{what} is not a list"))?
        .iter()
        .map(|x| x.as_str().map(str::to_string).ok_or_else(|| format!("{what} holds something that is not text")))
        .collect()
}

fn class_of(v: Option<&Value>, what: &str) -> Result<Class, String> {
    let s = v.and_then(Value::as_str).ok_or_else(|| format!("{what} needs a class"))?;
    Class::parse(s).ok_or_else(|| format!("{what} names an unknown class \"{s}\""))
}

fn compile_rule(v: &Value, i: usize) -> Result<Rule, String> {
    let what = format!("rules[{i}]");
    let o = obj(v, &what)?;
    only(o, RULE_FIELDS, &what)?;
    let m = obj(o.get("match").ok_or_else(|| format!("{what} needs match"))?, &format!("{what}.match"))?;
    if m.is_empty() {
        return Err(format!("{what}.match is empty"));
    }
    let mut matcher = Matcher::default();
    for (k, val) in m {
        match k.as_str() {
            "tool" => matcher.tool = Some(Pattern::parse(val.as_str().ok_or_else(|| format!("{what}.match.tool is not text"))?).map_err(|e| format!("{what}: {e}"))?),
            "kind" => matcher.kind = Some(val.as_str().ok_or_else(|| format!("{what}.match.kind is not text"))?.into()),
            "channel" => {
                let c = val.as_str().filter(|c| CHANNELS.contains(c)).ok_or_else(|| format!("{what}.match.channel is not one of {}", CHANNELS.join(", ")))?;
                matcher.channel = Some(c.into());
            }
            p if p.starts_with('/') => {
                let ptr = parse_ptr(p, true).map_err(|e| format!("{what}.match: {e}"))?;
                let how = match val {
                    Value::String(s) => PtrMatch::Pattern(Pattern::parse(s).map_err(|e| format!("{what}.match: {e}"))?),
                    other => PtrMatch::Equals(other.clone()),
                };
                matcher.pointers.push((ptr, how));
            }
            other => return Err(format!("{what}.match has an unknown key \"{other}\" (tool, kind, channel or a pointer)")),
        }
    }
    let caps: Vec<&str> = matcher.tool.iter().flat_map(Pattern::captures).chain(matcher.pointers.iter().flat_map(|(_, m)| match m {
        PtrMatch::Pattern(p) => p.captures().collect::<Vec<_>>(),
        PtrMatch::Equals(_) => vec![],
    })).collect();
    let class = class_of(o.get("class"), &what)?;
    let facets = facet_exprs(o.get("facets"), class, &caps).map_err(|e| format!("{what}: {e}"))?;
    let keys = match o.get("keys") {
        None | Some(Value::Null) => None,
        Some(k) => Some(strings(k, &format!("{what}.keys"))?),
    };
    let escapes = match o.get("escapes") {
        None => vec![],
        Some(e) => strings(e, &format!("{what}.escapes"))?,
    };
    Ok(Rule { matcher, class, facets, keys, escapes, label: label(o.get("label")).map_err(|e| format!("{what}: {e}"))? })
}

fn compile_default(v: &Value) -> Result<Rule, String> {
    let o = obj(v, "default")?;
    only(o, DEFAULT_FIELDS, "default")?;
    let class = class_of(o.get("class"), "default")?;
    Ok(Rule {
        matcher: Matcher::default(),
        class,
        facets: facet_exprs(o.get("facets"), class, &[]).map_err(|e| format!("default: {e}"))?,
        keys: None,
        escapes: vec![],
        label: label(o.get("label")).map_err(|e| format!("default: {e}"))?,
    })
}

fn compile(text: &str, file: &str, user: bool) -> Result<Compiled, String> {
    let v: Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
    let o = obj(&v, "the map")?;
    only(o, MAP_FIELDS, "the map")?;
    if o.get("schema").and_then(Value::as_u64) != Some(MAP_SCHEMA) {
        return Err(format!("schema {} (this app reads schema {MAP_SCHEMA})", o.get("schema").unwrap_or(&Value::Null)));
    }
    let id = o.get("id").and_then(Value::as_str).ok_or("the map needs an id")?;
    if !crate::runtimes::valid_id(id) {
        return Err(format!("id \"{id}\" is not [a-z0-9-]{{1,{}}}", crate::runtimes::ID_MAX));
    }
    let extends = match o.get("extends") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if s != id => Some(s.clone()),
        Some(_) => return Err("extends names another map's id, or null".into()),
    };
    let rules: Vec<Rule> = o.get("rules").and_then(Value::as_array).ok_or("the map needs rules (a list)")?.iter().enumerate().map(|(i, r)| compile_rule(r, i)).collect::<Result<_, _>>()?;
    let default = o.get("default").map(compile_default).transpose()?;
    let mut literal: HashMap<String, Vec<usize>> = HashMap::new();
    let mut patterned = vec![];
    for (i, r) in rules.iter().enumerate() {
        match r.matcher.tool.as_ref().and_then(Pattern::literal) {
            Some(name) => literal.entry(name.to_string()).or_default().push(i),
            None => patterned.push(i),
        }
    }
    let hash = crate::sha256_hex(text.as_bytes());
    Ok(Compiled { id: id.into(), tag: format!("{id}@{}", &hash[..MAP_HASH_HEX]), file: file.into(), user, extends, rules, literal, patterned, default })
}

/// `runtime.map_invalid {file, detail}`.
pub fn map_invalid(file: &str, detail: &str) -> Msg {
    crate::msg!("runtime.map_invalid", file = file, detail = crate::clip(detail, DETAIL_CHARS))
}

// ------------------------------------------------------------------------------------- the maps

/// Every tool map loaded: the built-in ones and the user's, compiled.
#[derive(Debug, Clone, Default)]
pub struct ToolMaps {
    maps: Vec<Compiled>,
    by_id: HashMap<String, usize>,
    /// Per map, the index of the map it extends.
    base: Vec<Option<usize>>,
}

impl ToolMaps {
    /// The built-in maps and the user's (`(file, text)`, in file order). A map that fails to parse, names an unknown
    /// class or facet, uses a pointer that is not a valid JSON pointer, takes a built-in map's id, or `extends` a map
    /// that is not loaded is not loaded; its problem is returned (`runtime.map_invalid`), never skipped in silence.
    pub fn load(builtin: &[(&str, &str)], user: &[(String, String)]) -> (ToolMaps, Vec<Msg>) {
        let mut problems = vec![];
        let mut loaded: Vec<Compiled> = vec![];
        let sources = builtin.iter().map(|(n, t)| (format!("builtin:tools/{n}"), *t, false)).chain(user.iter().map(|(f, t)| (f.clone(), t.as_str(), true)));
        for (file, text, is_user) in sources {
            match compile(text, &file, is_user) {
                Err(d) => problems.push(map_invalid(&file, &d)),
                Ok(c) => match loaded.iter().find(|l| l.id == c.id) {
                    Some(l) if !l.user && is_user => problems.push(map_invalid(&file, &format!("the id {} is a built-in map's; extend it instead", c.id))),
                    Some(_) => problems.push(map_invalid(&file, &format!("the id {} is taken", c.id))),
                    None => loaded.push(c),
                },
            }
        }
        // A map whose base is not loaded is not loaded either, until nothing changes.
        loop {
            let ids: Vec<String> = loaded.iter().map(|c| c.id.clone()).collect();
            let missing = loaded.iter().position(|c| c.extends.as_ref().is_some_and(|b| !ids.contains(b)));
            let Some(i) = missing else { break };
            let c = loaded.remove(i);
            problems.push(map_invalid(&c.file, &format!("extends {}, which is not loaded", c.extends.unwrap_or_default())));
        }
        let mut maps = ToolMaps::default();
        for c in loaded {
            maps.by_id.insert(c.id.clone(), maps.maps.len());
            maps.maps.push(c);
        }
        maps.base = maps.maps.iter().map(|c| c.extends.as_ref().and_then(|b| maps.by_id.get(b).copied())).collect();
        // A cycle of extends: every map on it is refused.
        let cyclic: Vec<usize> = (0..maps.maps.len()).filter(|i| maps.chain(*i).count() > EXTENDS_MAX).collect();
        if !cyclic.is_empty() {
            for i in &cyclic {
                problems.push(map_invalid(&maps.maps[*i].file, "its extends lead round in a circle"));
            }
            let kept: Vec<Compiled> = maps.maps.iter().enumerate().filter(|(i, _)| !cyclic.contains(i)).map(|(_, c)| c.clone()).collect();
            let mut again = ToolMaps::default();
            for c in kept {
                again.by_id.insert(c.id.clone(), again.maps.len());
                again.maps.push(c);
            }
            again.base = again.maps.iter().map(|c| c.extends.as_ref().and_then(|b| again.by_id.get(b).copied())).collect();
            maps = again;
        }
        (maps, problems)
    }

    /// The built-in maps alone, compiled once.
    pub fn builtin() -> &'static ToolMaps {
        static M: OnceLock<ToolMaps> = OnceLock::new();
        M.get_or_init(|| {
            let (m, problems) = ToolMaps::load(BUILTIN_MAPS, &[]);
            assert!(problems.is_empty(), "the built-in tool maps load: {problems:?}");
            m
        })
    }

    /// The map `i` and the maps it extends, in the order their rules are tried (at most `EXTENDS_MAX + 1`).
    fn chain(&self, i: usize) -> impl Iterator<Item = usize> + '_ {
        std::iter::successors(Some(i), move |j| self.base[*j]).take(EXTENDS_MAX + 1)
    }

    pub fn has(&self, id: &str) -> bool {
        self.by_id.contains_key(id)
    }

    /// `<id>@<the first hex digits of its sha256>` of a loaded map.
    pub fn tag(&self, id: &str) -> Option<&str> {
        self.by_id.get(id).map(|i| self.maps[*i].tag.as_str())
    }

    /// Whether a loaded map is a user's (the Agents page marks it).
    pub fn is_user(&self, id: &str) -> bool {
        self.by_id.get(id).is_some_and(|i| self.maps[*i].user)
    }

    pub fn ids(&self) -> Vec<&str> {
        self.maps.iter().map(|c| c.id.as_str()).collect()
    }

    /// The action of `call` by `rt`'s map (§1.6 "Matching"): its rules in order, then its base's, then the first
    /// `default` along the chain, else `other`. Pure and total.
    pub fn action(&self, rt: &RuntimeRef, call: Call) -> Action {
        let mut caps: Vec<(String, String)> = vec![];
        let start = self.by_id.get(&rt.map).copied();
        // The app's own tools, by the runtime's naming, whatever its map says (R2). Their input is checked when the core
        // serves them, so no key is marked; the question tool's questions are a facet as any question tool's are.
        if let Some(id) = rt.app_id(&call) {
            let map = start.map_or_else(|| rt.map.clone(), |i| self.maps[i].tag.clone());
            let (class, facets) = if id == APP_ASK_USER {
                (Class::AskUser, Facets { questions: call.input.get("questions").cloned(), ..Default::default() })
            } else {
                (Class::AppTool, Facets { id: Some(id), ..Default::default() })
            };
            let tool = call.tool().to_string();
            return Action { class, facets, runtime: rt.id.clone(), tool, input: call.input, unrecognized: vec![], malformed: vec![], escapes: vec![], map, label: None };
        }
        let found = start.and_then(|s| {
            self.chain(s).find_map(|i| {
                let m = &self.maps[i];
                m.candidates(call.tool()).into_iter().find(|r| m.rules[*r].matcher.matches(&call, &mut caps)).map(|r| (m, &m.rules[r]))
            })
        });
        let found = found.or_else(|| start.and_then(|s| self.chain(s).find_map(|i| self.maps[i].default.as_ref().map(|d| (&self.maps[i], d)))));
        let Some((m, rule)) = found else {
            return Action {
                class: Class::Other, facets: Facets { tool: Some(call.tool().into()), ..Default::default() }, runtime: rt.id.clone(), tool: call.tool().into(),
                input: call.input, unrecognized: vec![], malformed: vec![], escapes: vec![], map: rt.map.clone(), label: None,
            };
        };
        let mut r = Reader { caps: &caps, malformed: vec![] };
        let facets = rule.facets.read(&call, &mut r);
        let mut malformed = r.malformed;
        let (mut unrecognized, mut escapes) = (vec![], vec![]);
        match &call.input {
            Value::Object(o) => {
                for (k, v) in o {
                    if v.is_null() {
                        continue;
                    }
                    if !rule.keys.as_ref().is_some_and(|ks| ks.contains(k)) && !(rule.class == Class::AppTool && rule.keys.is_none()) {
                        unrecognized.push(k.clone());
                    }
                    if rule.escapes.contains(k) {
                        escapes.push(k.clone());
                    }
                }
            }
            Value::Null => {}
            _ => malformed.push("input".into()),
        }
        let tool = call.tool().to_string();
        Action { class: rule.class, facets, runtime: rt.id.clone(), tool, input: call.input, unrecognized, malformed, escapes, map: m.tag.clone(), label: rule.label.clone() }
    }

    /// The classes of the tools a session offers (`session.tools`, §1.7): the ones only `default` matches, in order.
    pub fn unclassified(&self, rt: &RuntimeRef, tools: &[String]) -> Vec<String> {
        let Some(start) = self.by_id.get(&rt.map).copied() else { return tools.to_vec() };
        tools
            .iter()
            .filter(|t| {
                let call = Call::new(t, json!({}), Value::Null, None);
                // The app's own tools, by the runtime's naming (R2), are known whatever the map says.
                if rt.app_id(&call).is_some() {
                    return false;
                }
                let mut caps = vec![];
                !self.chain(start).any(|i| {
                    let m = &self.maps[i];
                    m.candidates(t).into_iter().any(|r| m.rules[r].matcher.matches(&call, &mut caps))
                })
            })
            .cloned()
            .collect()
    }
}

/// `{tool:<id>}` in model text, rendered with a runtime's naming of the app's tools (D17, §1.4): `pattern` is the
/// runtime's `app_tools.name` (`mcp__ade__{id}`); without one, the bare id.
pub fn render_tools(text: &str, pattern: Option<&str>) -> String {
    const OPEN: &str = "{tool:";
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(OPEN) {
        out.push_str(&rest[..at]);
        let after = &rest[at + OPEN.len()..];
        let end = after.find('}');
        let id = end.map(|e| &after[..e]).filter(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_'));
        match (id, end) {
            (Some(id), Some(e)) => {
                out.push_str(&pattern.map_or_else(|| id.to_string(), |p| p.replace("{id}", id)));
                rest = &after[e + 1..];
            }
            _ => {
                out.push_str(OPEN);
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// R2: the app's own tools are classed by the runtime's naming of them (`app_tools.name`), whatever its map says: a
    /// generic ACP agent's `memory_search` and `run_check` (no key marked), `ask_user` with its questions. A name that is no
    /// tool offered, another runtime's naming and a client channel stay the map's; the app's tools are no gap.
    #[test]
    fn app_tools_by_the_runtimes_naming() {
        let maps = ToolMaps::builtin();
        let ids: Vec<String> = ["memory_search", "run_check", "view_changes", "ask_user"].map(String::from).to_vec();
        let gemini = RuntimeRef::new("gemini", "acp").with_app(Some("{id}"), ids.clone());
        let act = |rt: &RuntimeRef, tool: &str, input: Value, channel: Option<&str>| maps.action(rt, Call::new(tool, input, json!({ "kind": "other" }), channel));
        for (tool, id) in [("memory_search", "memory_search"), ("run_check", "run_check")] {
            let a = act(&gemini, tool, json!({ "query": "x", "check": "unit" }), None);
            assert_eq!((a.class, a.facets.id.as_deref(), a.unrecognized.len(), a.may_change_files()), (Class::AppTool, Some(id), 0, false), "{tool}");
        }
        let q = act(&gemini, "ask_user", json!({ "questions": [{ "question": "?" }] }), None);
        assert_eq!((q.class, q.facets.questions.is_some()), (Class::AskUser, true));
        let oc = RuntimeRef::new("opencode", "acp-opencode").with_app(Some("ade_{id}"), ids.clone());
        assert_eq!(act(&oc, "ade_view_changes", json!({}), None).class, Class::AppTool);
        assert_eq!(act(&oc, "ade_ask_user", json!({ "questions": [] }), None).class, Class::AskUser);
        assert_eq!(act(&gemini, "submit_change", json!({}), None).class, Class::Other, "not offered to this task");
        assert_eq!(act(&oc, "memory_search", json!({}), None).class, Class::Other, "not this runtime's naming");
        assert_eq!(maps.action(&gemini, Call::new("x", json!({ "sessionId": "s", "path": "a" }), Value::Null, Some("fs/read_text_file"))).class, Class::Read);
        assert_eq!(maps.unclassified(&oc, &["ade_run_check".into(), "frob".into()]), ["frob"]);
        assert_eq!(act(&RuntimeRef::new("gemini", "acp"), "memory_search", json!({}), None).class, Class::Other, "without the naming, the map's");
    }

    /// C7, R12 and OpenCode's shell `cwd`: OpenCode's model list and MCP resources by what they do, its sessions and
    /// worktrees still asking (other); a generic ACP agent's command, page and search named from the input or the hints'
    /// title, their keys still unknown (they ask); an app tool rule without keys marks none (the app checks its input).
    #[test]
    fn acp_facets_and_opencode_tools() {
        let maps = ToolMaps::builtin();
        let oc = RuntimeRef::new("opencode", "acp-opencode");
        let c = |rt: &RuntimeRef, tool: &str, input: Value, hints: Value| maps.action(rt, Call::new(tool, input, hints, None));
        assert_eq!(c(&oc, "opencode_models", json!({ "query": "x" }), Value::Null).class, Class::Internal);
        for t in ["opencode_list_mcp_resources", "opencode_list_mcp_events", "opencode_read_mcp_resource"] {
            let a = c(&oc, t, json!({ "server": "s" }), Value::Null);
            assert_eq!((a.class, a.unrecognized.len()), (Class::Read, 0), "{t}");
        }
        for t in ["opencode_session_create", "opencode_session_prompt", "opencode_worktree_create", "opencode_worktree_list", "opencode_worktree_remove"] {
            assert_eq!(c(&oc, t, json!({}), Value::Null).class, Class::Other, "{t}");
        }
        let sh = c(&oc, "shell", json!({ "command": "npm test", "cwd": "C:/w" }), Value::Null);
        assert_eq!((sh.facets.cwd.as_deref(), sh.unrecognized.len()), (Some("C:/w"), 0));
        let acp = RuntimeRef::new("gemini", "acp");
        let run = c(&acp, "Shell", json!({ "command": "npm test" }), json!({ "kind": "execute", "title": "Run npm test" }));
        assert_eq!((run.class, run.facets.command.as_deref(), run.target()), (Class::RunCommand, Some("npm test"), "npm test".to_string()));
        assert!(!run.unrecognized.is_empty(), "its keys stay unknown: the call still asks");
        assert_eq!(c(&acp, "Shell", json!({}), json!({ "kind": "execute", "title": "ls -la" })).facets.command.as_deref(), Some("ls -la"));
        let fetch = c(&acp, "WebFetch", json!({ "url": "https://example.com" }), json!({ "kind": "fetch" }));
        assert_eq!((fetch.class, fetch.facets.url.as_deref()), (Class::WebFetch, Some("https://example.com")));
        assert_eq!(c(&acp, "Grep", json!({ "pattern": "TODO" }), json!({ "kind": "search" })).facets.query.as_deref(), Some("TODO"));
        let app = c(&RuntimeRef::new("claude-code", "claude-code"), "mcp__ade__run_check", json!({ "id": "unit" }), Value::Null);
        assert_eq!((app.class, app.unrecognized.len()), (Class::AppTool, 0), "an app tool's keys are the app's to check");
    }

    fn cc() -> RuntimeRef {
        RuntimeRef::new("claude-code", "claude-code")
    }
    fn act(maps: &ToolMaps, rt: &RuntimeRef, tool: &str, input: Value) -> Action {
        maps.action(rt, Call::new(tool, input, Value::Null, None))
    }
    fn one(text: &str) -> (ToolMaps, Vec<Msg>) {
        ToolMaps::load(&[], &[("user.json".to_string(), text.to_string())])
    }
    fn problem(text: &str) -> String {
        let (m, p) = one(text);
        assert!(m.ids().is_empty(), "{text} loaded");
        assert_eq!(p.len(), 1, "{p:?}");
        p[0].str_arg("detail").unwrap().to_string()
    }
    fn map(rules: Value) -> String {
        json!({ "schema": 1, "id": "t", "extends": null, "rules": rules, "default": { "class": "other" } }).to_string()
    }

    #[test]
    fn map_loads_and_rejects() {
        let (m, p) = ToolMaps::load(BUILTIN_MAPS, &[]);
        assert!(p.is_empty(), "{p:?}");
        assert_eq!(m.ids(), ["claude-code", "pi", "acp", "acp-opencode"], "MR.8 adds OpenCode's map (Appendix C.4)");
        assert!(m.tag("claude-code").unwrap().starts_with("claude-code@") && m.tag("claude-code").unwrap().len() == "claude-code@".len() + MAP_HASH_HEX);
        // Each problem is named, and the map is not loaded.
        assert!(problem("{").contains("EOF"));
        assert!(problem(&map(json!([{ "match": { "tool": "x" }, "class": "teleport" }]))).contains("unknown class \"teleport\""));
        assert!(problem(&map(json!([{ "match": { "tool": "x" }, "class": "read", "facets": { "colour": "/input/c" } }]))).contains("unknown facet \"colour\""));
        assert!(problem(&map(json!([{ "match": { "tool": "x" }, "class": "read", "facets": { "paths": ["input/a"] } }]))).contains("not a JSON pointer"));
        assert!(problem(&map(json!([{ "match": { "tool": "x" }, "class": "read", "facets": { "paths": ["/input/a~2"] } }]))).contains("~0 or ~1"));
        assert!(problem(&map(json!([{ "match": { "tool": "x" }, "class": "read", "facets": { "paths": ["/elsewhere/a"] } }]))).contains("starts at elsewhere"));
        assert!(problem(&map(json!([{ "match": { "tool": "x" }, "class": "app_tool", "facets": { "id": "{id}" } }]))).contains("names no capture"));
        assert!(problem(&map(json!([{ "match": { "tool": "x{" }, "class": "read" }]))).contains("does not close"));
        assert!(problem(&map(json!([{ "match": { "colour": "x" }, "class": "read" }]))).contains("unknown key \"colour\""));
        assert!(problem(&map(json!([{ "match": { "tool": "x" }, "class": "write", "facets": { "content": "/input/c" } }]))).contains("without path"));
        assert!(problem(&map(json!([{ "match": { "tool": "x" }, "class": "read", "facets": { "content": "/input/c" } }]))).contains("only write and edit"));
        assert!(problem(&map(json!([{ "match": { "tool": "x" }, "class": "read", "label": { "en": "Read" } }]))).contains("label needs \"zh-CN\""));
        assert!(problem(&map(json!([{ "match": { "tool": "x" }, "class": "read", "facet": {} }]))).contains("unknown field \"facet\""));
        assert!(problem(&json!({ "schema": 2, "id": "t", "rules": [] }).to_string()).contains("schema 2"));
        assert!(problem(&json!({ "schema": 1, "id": "T!", "rules": [] }).to_string()).contains("id \"T!\""));
        // A missing extends; a built-in id reused by a user's map; an id taken twice; a circle of extends.
        let ext = |id: &str, base: &str| json!({ "schema": 1, "id": id, "extends": base, "rules": [] }).to_string();
        let (m, p) = ToolMaps::load(BUILTIN_MAPS, &[("a.json".into(), ext("acme", "nope"))]);
        assert!(!m.has("acme") && p[0].str_arg("detail").unwrap().contains("extends nope, which is not loaded"), "{p:?}");
        let (m, p) = ToolMaps::load(BUILTIN_MAPS, &[("a.json".into(), json!({ "schema": 1, "id": "pi", "rules": [] }).to_string())]);
        assert!(!m.is_user("pi") && p[0].str_arg("detail").unwrap().contains("built-in map's"));
        let (m, p) = ToolMaps::load(&[], &[("a.json".into(), ext("a", "b")), ("b.json".into(), ext("b", "a"))]);
        assert!(m.ids().is_empty() && p.len() == 2 && p.iter().all(|x| x.str_arg("detail").unwrap().contains("circle")), "{p:?}");
        // A user map that extends a built-in one loads, and is a user's.
        let (m, p) = ToolMaps::load(BUILTIN_MAPS, &[("a.json".into(), ext("acp-acme", "acp"))]);
        assert!(p.is_empty() && m.has("acp-acme") && m.is_user("acp-acme") && !m.is_user("acp"));
        assert_eq!(p.len(), 0);
        assert_eq!(map_invalid("f", "d").code, "runtime.map_invalid");
    }

    #[test]
    fn match_order_and_extends() {
        let base = json!({ "schema": 1, "id": "base", "rules": [
            { "match": { "tool": "x" }, "class": "read", "keys": [] },
            { "match": { "tool": "y*" }, "class": "search", "keys": [] }
        ], "default": { "class": "internal" } }).to_string();
        let top = json!({ "schema": 1, "id": "top", "extends": "base", "rules": [
            { "match": { "tool": "y*" }, "class": "list", "keys": [] },
            { "match": { "tool": "yes" }, "class": "plan", "keys": [] },
            { "match": { "tool": "*" , "/input/k": 1 }, "class": "edit", "facets": { "path": "/input/p" }, "keys": ["k", "p"] }
        ] }).to_string();
        let (m, p) = ToolMaps::load(&[], &[("base.json".into(), base), ("top.json".into(), top)]);
        assert!(p.is_empty(), "{p:?}");
        let rt = RuntimeRef::new("acme", "top");
        // In order: a pattern before a literal that comes later still wins.
        assert_eq!(act(&m, &rt, "yes", json!({})).class, Class::List);
        // Then the base's rules, then the first default along the chain.
        assert_eq!(act(&m, &rt, "x", json!({})).class, Class::Read);
        assert_eq!(act(&m, &rt, "x", json!({})).map, m.tag("base").unwrap(), "the map whose rule matched");
        assert_eq!(act(&m, &rt, "z", json!({})).class, Class::Internal);
        assert_eq!(act(&m, &rt, "z", json!({ "k": 1, "p": "a" })).class, Class::Edit);
        // An unknown map: other, and the tool named.
        let a = act(&m, &RuntimeRef::new("acme", "gone"), "x", json!({}));
        assert_eq!((a.class, a.facets.tool.as_deref()), (Class::Other, Some("x")));
    }

    #[test]
    fn match_on_pointer() {
        let text = map(json!([
            { "match": { "tool": "deploy", "/input/env": "preview" }, "class": "other", "label": { "zh-CN": "部署预览环境", "en": "Deploy a preview" }, "keys": ["env", "branch"] },
            { "match": { "tool": "deploy", "/input/env": "prod-{region}" }, "class": "other", "facets": { "name": "{region}" }, "keys": ["env"] },
            { "match": { "/input/n": 3 }, "class": "plan" },
            { "match": { "kind": "read" }, "class": "read" },
            { "match": { "channel": "fs/write_text_file" }, "class": "write", "facets": { "path": "/input/path" } }
        ]));
        let (m, p) = one(&text);
        assert!(p.is_empty(), "{p:?}");
        let rt = RuntimeRef::new("acme", "t");
        let a = act(&m, &rt, "deploy", json!({ "env": "preview", "branch": "main" }));
        assert_eq!(a.label, Some(json!({ "zh-CN": "部署预览环境", "en": "Deploy a preview" })));
        assert_eq!(act(&m, &rt, "deploy", json!({ "env": "prod-eu" })).facets.name.as_deref(), Some("eu"));
        assert_eq!(act(&m, &rt, "deploy", json!({ "env": "staging" })).label, None);
        assert_eq!(act(&m, &rt, "any", json!({ "n": 3 })).class, Class::Plan);
        assert_eq!(act(&m, &rt, "any", json!({ "n": "3" })).class, Class::Other, "a JSON value equals only itself");
        let hinted = m.action(&rt, Call::new("view", json!({}), json!({ "kind": "read" }), None));
        assert_eq!(hinted.class, Class::Read);
        let fs = m.action(&rt, Call::new("", json!({ "path": "a.txt" }), Value::Null, Some("fs/write_text_file")));
        assert_eq!((fs.class, fs.facets.targets[0].path.as_str()), (Class::Write, "a.txt"));
    }

    #[test]
    fn facet_forms() {
        let text = map(json!([{ "match": { "tool": "t_{id}" }, "class": "spawn_agent", "facets": {
            "agent_kind": "/input/kind", "model": { "first": ["/input/m1", "/input/m2"] }, "effort": { "const": "high" }, "name": "{id}",
            "questions": "/input/q", "timeout_ms": "/input/t", "prompt": "/hints/title"
        } }, { "match": { "tool": "r" }, "class": "read", "facets": { "paths": { "each": "/input/files", "item": "/p" } } },
            { "match": { "tool": "l" }, "class": "list", "facets": { "path": "/input/dir" } },
            { "match": { "tool": "e" }, "class": "edit", "facets": { "path": "/input/f", "edits": { "each": "/input/edits", "item": { "old": "/a", "new": "/b", "all": "/c" } } } }]));
        let (m, p) = one(&text);
        assert!(p.is_empty(), "{p:?}");
        let rt = RuntimeRef::new("acme", "t");
        let a = m.action(&rt, Call::new("t_scout", json!({ "kind": "explore", "m2": "fast", "q": [1, 2], "t": 5000 }), json!({ "title": "look" }), None));
        let f = &a.facets;
        assert_eq!((f.agent_kind.as_deref(), f.model.as_deref(), f.effort.as_deref(), f.name.as_deref()), (Some("explore"), Some("fast"), Some("high"), Some("scout")));
        assert_eq!((f.questions.clone(), f.timeout_ms, f.prompt.as_deref()), (Some(json!([1, 2])), Some(5000), Some("look")));
        assert_eq!(act(&m, &rt, "r", json!({ "files": [{ "p": "a" }, { "p": "b" }, { "q": "c" }] })).facets.paths, ["a", "b"]);
        assert_eq!(act(&m, &rt, "l", json!({ "dir": "src" })).facets.paths, ["src"]);
        let e = act(&m, &rt, "e", json!({ "f": "x.rs", "edits": [{ "a": "1", "b": "2" }, { "a": "3", "b": "4", "c": "true" }] }));
        assert_eq!(e.facets.targets[0].edits, [EditFacet { old: "1".into(), new: "2".into(), all: false }, EditFacet { old: "3".into(), new: "4".into(), all: true }]);
    }

    #[test]
    fn one_target_and_many() {
        let maps = ToolMaps::builtin();
        let w = act(maps, &cc(), "Write", json!({ "file_path": "a.txt", "content": "hi" }));
        assert_eq!(w.facets.targets, [Target { path: "a.txt".into(), content: Some("hi".into()), ..Default::default() }]);
        assert_eq!(w.target(), "a.txt");
        let e = act(maps, &cc(), "Edit", json!({ "file_path": "a.txt", "old_string": "x", "new_string": "y", "replace_all": true }));
        assert_eq!(e.facets.targets[0].edits, [EditFacet { old: "x".into(), new: "y".into(), all: true }]);
        let nb = act(maps, &cc(), "NotebookEdit", json!({ "notebook_path": "n.ipynb", "cell_id": "c1", "new_source": "x = 1", "edit_mode": "replace" }));
        assert_eq!(nb.facets.targets[0].cell, Some(CellFacet { id: Some("c1".into()), source: Some("x = 1".into()), mode: Some("replace".into()), kind: None }));
        // ACP: one target per location, deletes and moves.
        let acp = RuntimeRef::new("opencode", "acp");
        let locs = json!({ "kind": "edit", "locations": [{ "path": "a.rs" }, { "path": "b.rs" }, { "path": "c.rs" }] });
        let many = maps.action(&acp, Call::new("edit", json!({}), locs, None));
        assert_eq!(many.facets.targets.iter().map(|t| t.path.as_str()).collect::<Vec<_>>(), ["a.rs", "b.rs", "c.rs"]);
        assert_eq!(many.target(), "a.rs (+2)");
        let del = maps.action(&acp, Call::new("rm", json!({}), json!({ "kind": "delete", "locations": [{ "path": "old.txt" }] }), None));
        assert_eq!((del.class, del.facets.targets[0].change), (Class::Write, Change::Delete));
        let mv = maps.action(&acp, Call::new("mv", json!({}), json!({ "kind": "move", "locations": [{ "path": "a" }, { "path": "b" }] }), None));
        assert_eq!((mv.facets.targets[0].change, mv.facets.targets[0].to.as_deref()), (Change::Move, Some("b")));
        assert_eq!(mv.written_paths(), ["a", "b"]);
        // No path: no target.
        assert!(act(maps, &cc(), "Write", json!({ "content": "x" })).facets.targets.is_empty());
    }

    #[test]
    fn labels_load() {
        let (m, p) = one(&map(json!([{ "match": { "tool": "x" }, "class": "other", "label": { "zh-CN": "部署", "en": "Deploy" } }])));
        assert!(p.is_empty());
        let a = act(&m, &RuntimeRef::new("acme", "t"), "x", json!({}));
        assert_eq!(a.view(1 << 20)["label"], json!({ "data": { "zh-CN": "部署", "en": "Deploy" } }));
        assert_eq!(act(ToolMaps::builtin(), &cc(), "Read", json!({ "file_path": "a" })).view(1 << 20)["label"], Value::Null);
    }

    #[test]
    fn unrecognized_and_unknown_keys() {
        let maps = ToolMaps::builtin();
        let a = act(maps, &cc(), "Read", json!({ "file_path": "a", "path": "../x", "limit": 3, "extra": null }));
        assert_eq!(a.unrecognized, ["path"], "a key set to null is no key");
        assert!(a.escapes.is_empty());
        // keys null: every key is unrecognized, but on an app tool's rule: the app checks that input when it serves the
        // call, so the audit marks none of its keys (check:runtime, `mcp__ade__run_check {id}` was marked).
        let a = act(maps, &cc(), "mcp__ade__run_check", json!({ "check": "unit" }));
        assert_eq!((a.class, a.unrecognized.clone(), a.facets.id.as_deref()), (Class::AppTool, vec![], Some("run_check")));
        let (m, p) = one(&map(json!([{ "match": { "tool": "x" }, "class": "other", "keys": null }, { "match": { "tool": "y" }, "class": "app_tool", "facets": { "id": { "const": "y" } }, "keys": null }])));
        assert!(p.is_empty(), "{p:?}");
        assert_eq!(act(&m, &RuntimeRef::new("acme", "t"), "x", json!({ "k": 1 })).unrecognized, ["k"]);
        assert!(act(&m, &RuntimeRef::new("acme", "t"), "y", json!({ "k": 1 })).unrecognized.is_empty());
        // An input that is no object is malformed.
        assert_eq!(act(maps, &cc(), "Read", json!("a.txt")).malformed, ["input"]);
        assert!(act(maps, &cc(), "Read", Value::Null).malformed.is_empty());
    }

    #[test]
    fn malformed_facets() {
        let maps = ToolMaps::builtin();
        let a = act(maps, &cc(), "Read", json!({ "file_path": 7 }));
        assert_eq!((a.malformed.clone(), a.facets.paths.len()), (vec!["paths".to_string()], 0));
        assert_eq!(act(maps, &cc(), "Write", json!({ "file_path": ["a"], "content": "x" })).malformed, ["path"]);
        assert_eq!(act(maps, &cc(), "Bash", json!({ "command": "ls", "timeout": "soon" })).malformed, ["timeout_ms"]);
        assert_eq!(act(maps, &cc(), "Bash", json!({ "command": "ls", "timeout": 1500.0 })).facets.timeout_ms, Some(1500));
        let pi = RuntimeRef::new("pi", "pi");
        assert_eq!(act(maps, &pi, "edit", json!({ "path": "a", "edits": "nope" })).malformed, ["edits"]);
        assert_eq!(act(maps, &pi, "edit", json!({ "path": "a", "edits": [{ "oldText": 1, "newText": "x" }] })).malformed, ["edits"]);
        let acp = RuntimeRef::new("opencode", "acp");
        let bad = maps.action(&acp, Call::new("rm", json!({}), json!({ "kind": "delete", "locations": [{ "path": 3 }, { "path": "ok" }] }), None));
        assert_eq!((bad.malformed.clone(), bad.facets.targets.len()), (vec!["path".to_string()], 1));
        let (m, _) = one(&map(json!([{ "match": { "tool": "x" }, "class": "write", "facets": { "path": "/input/p", "change": "/input/c" } }])));
        assert_eq!(act(&m, &RuntimeRef::new("a", "t"), "x", json!({ "p": "f", "c": "explode" })).malformed, ["change"]);
    }

    #[test]
    fn loose_booleans() {
        let maps = ToolMaps::builtin();
        let bg = |v: Value| act(maps, &cc(), "Bash", json!({ "command": "ls", "run_in_background": v })).facets.background;
        for (v, want) in [
            (json!(true), Some(true)), (json!(false), Some(false)), (json!("true"), Some(true)), (json!("TRUE"), Some(true)), (json!(" False "), Some(false)),
            (json!("0"), Some(false)), (json!("no"), Some(true)), (json!(0), Some(false)), (json!(0.0), Some(false)), (json!(2), Some(true)), (json!([]), Some(true)),
            (json!({}), Some(true)), (Value::Null, None),
        ] {
            assert_eq!(bg(v.clone()), want, "{v}");
        }
        assert_eq!(act(maps, &cc(), "Monitor", json!({ "command": "tail -f x" })).facets.monitor, Some(true));
    }

    #[test]
    fn escapes() {
        let maps = ToolMaps::builtin();
        let w = act(maps, &cc(), "Write", json!({ "file_path": "a", "content": "x", "path": "b", "notebook_path": null }));
        assert_eq!((w.escapes.clone(), w.unrecognized.clone()), (vec!["path".to_string()], vec!["path".to_string()]));
        let ag = act(maps, &cc(), "Agent", json!({ "prompt": "p", "isolation": "worktree" }));
        assert_eq!((ag.escapes.clone(), ag.unrecognized.len()), (vec!["isolation".to_string()], 0), "listed and an escape");
        assert!(act(maps, &cc(), "Agent", json!({ "prompt": "p", "isolation": null })).escapes.is_empty());
    }

    #[test]
    fn default_is_other() {
        let maps = ToolMaps::builtin();
        for (rt, tool) in [(cc(), "LS"), (cc(), "MultiEdit"), (cc(), "BashOutput"), (cc(), "KillShell"), (cc(), "NotebookRead"), (cc(), "TaskOutput"), (RuntimeRef::new("pi", "pi"), "codemode")] {
            let a = act(maps, &rt, tool, json!({ "path": "x" }));
            assert_eq!((a.class, a.facets.tool.as_deref()), (Class::Other, Some(tool)), "{tool}");
        }
        let mcp = act(maps, &cc(), "mcp__github__create_issue", json!({}));
        assert_eq!((mcp.class, mcp.facets.server.as_deref(), mcp.facets.tool.as_deref()), (Class::Other, Some("github"), Some("create_issue")));
        // A map without a default of its own: other.
        let (m, _) = one(&json!({ "schema": 1, "id": "t", "rules": [] }).to_string());
        assert_eq!(act(&m, &RuntimeRef::new("a", "t"), "x", json!({})).class, Class::Other);
        assert_eq!(maps.unclassified(&cc(), &["Read".into(), "LS".into(), "mcp__ade__view_changes".into(), "Frobnicate".into()]), ["LS", "Frobnicate"]);
    }

    #[test]
    fn hash_is_of_the_bytes() {
        let text = map(json!([]));
        let spaced = format!("{text}\n");
        let (a, _) = one(&text);
        let (b, _) = one(&spaced);
        assert_eq!(a.tag("t").unwrap(), format!("t@{}", &crate::sha256_hex(text.as_bytes())[..MAP_HASH_HEX]));
        assert_ne!(a.tag("t"), b.tag("t"), "a byte more is another map");
        assert_eq!(act(&a, &RuntimeRef::new("x", "t"), "y", json!({})).map, a.tag("t").unwrap());
    }

    #[test]
    fn compiled_once() {
        let maps = ToolMaps::builtin();
        let c = &maps.maps[maps.by_id["claude-code"]];
        // Literal names are indexed; only the patterns are tried for every call.
        assert!(c.literal.contains_key("Read") && c.literal.contains_key("Task"));
        assert_eq!(c.patterned.len(), 2, "mcp__ade__{{id}} and mcp__{{server}}__{{tool}}");
        assert_eq!(c.candidates("Read"), [0, c.patterned[0], c.patterned[1]]);
        assert!(std::ptr::eq(maps, ToolMaps::builtin()), "one compiled copy");
        // A hundred thousand decisions read no map again.
        let at = std::time::Instant::now();
        for i in 0..100_000u32 {
            let a = act(maps, &cc(), if i % 2 == 0 { "Read" } else { "mcp__ade__view_changes" }, json!({ "file_path": "a" }));
            assert!(matches!(a.class, Class::Read | Class::AppTool));
        }
        assert!(at.elapsed() < std::time::Duration::from_secs(30));
    }

    #[test]
    fn patterns_and_rendering() {
        let mut caps = vec![];
        let p = Pattern::parse("mcp__{server}__{tool}").unwrap();
        assert!(p.matches("mcp__a__b__c", &mut caps));
        assert_eq!(caps, [("server".to_string(), "a".to_string()), ("tool".to_string(), "b__c".to_string())]);
        caps.clear();
        assert!(!Pattern::parse("{x}").unwrap().matches("a/b", &mut caps) && caps.is_empty(), "a capture stops at /");
        assert!(!Pattern::parse("ade_{id}").unwrap().matches("ade_", &mut caps), "a capture is never empty");
        assert!(Pattern::parse("*").unwrap().matches("", &mut caps));
        assert_eq!(render_tools("call {tool:submit_change}, then {tool:view_changes}.", Some("mcp__ade__{id}")), "call mcp__ade__submit_change, then mcp__ade__view_changes.");
        assert_eq!(render_tools("use {tool:run_check}", Some("ade_{id}")), "use ade_run_check");
        assert_eq!(render_tools("use {tool:run_check}", None), "use run_check");
        assert_eq!(render_tools("{tool:} {tool:Bad} {tool:x", Some("p_{id}")), "{tool:} {tool:Bad} {tool:x", "only a well-formed token");
    }

    #[test]
    fn view_and_reply() {
        let maps = ToolMaps::builtin();
        let a = act(maps, &cc(), "Write", json!({ "file_path": "a.txt", "content": "x".repeat(100), "colour": "red" }));
        let v = a.view(1 << 20);
        assert_eq!((v["class"].clone(), v["target"].clone(), v["unrecognized"].clone()), (json!("write"), json!("a.txt"), json!(["colour"])));
        assert_eq!(v["facets"]["targets"][0]["content"], json!("x".repeat(100)));
        assert!(a.view(50).get("facets").is_none(), "too large: the facets are left out");
        assert_eq!(a.reply(), json!({ "class": "write", "target": "a.txt", "map": maps.tag("claude-code").unwrap() }));
        let s = Action::synthetic(Class::RunCommand, Facets { command: Some("npm test".into()), ..Default::default() });
        assert_eq!((s.runtime.as_str(), s.map.as_str(), s.target()), (SYNTHETIC, SYNTHETIC, "npm test".to_string()));
        assert!(Class::ALL.iter().all(|c| Class::parse(c.name()) == Some(*c)) && Class::parse("Read").is_none());
        assert_eq!(Class::ALL.iter().filter(|c| c.may_change_files()).count(), 4);
    }

    /// The window draws actions it never computes (WR3): this writes tests/fixtures/tool-maps-mirror.json, calls of each
    /// built-in map and of an integrator's (a label, several targets, an unknown key, a malformed facet, an escape, a
    /// class of every kind the maps give), each with the action the core sends beside it (`Action::view`), so the
    /// window's tests draw what the core really sends.
    #[test]
    fn tool_maps_mirror_for_the_window() {
        let acme = json!({ "schema": 1, "id": "acme-agent", "extends": "acp", "rules": [
            { "match": { "tool": "apply_diff" }, "class": "edit", "facets": { "targets": { "each": "/hints/changes", "item": { "path": "/path", "diff": "/diff" } } }, "keys": ["diff"] },
            { "match": { "tool": "deploy", "/input/env": "preview" }, "class": "other", "label": { "zh-CN": "部署预览环境", "en": "Deploy a preview" }, "keys": ["env", "branch"] }
        ] }).to_string();
        let (maps, problems) = ToolMaps::load(BUILTIN_MAPS, &[("user:tools/acme-agent.json".to_string(), acme)]);
        assert!(problems.is_empty(), "{problems:?}");
        let opt = |l: &str| json!({ "label": l, "description": "d" });
        let cases: Vec<(&str, &str, &str, Value, Value, Option<&str>)> = vec![
            ("claude-code", "claude-code", "Read", json!({ "file_path": "src/a.rs", "offset": 1, "limit": 20 }), Value::Null, None),
            ("claude-code", "claude-code", "Write", json!({ "file_path": "src/new.rs", "content": "fn main() {}\n" }), Value::Null, None),
            ("claude-code", "claude-code", "Edit", json!({ "file_path": "src/a.rs", "old_string": "a", "new_string": "b", "replace_all": true }), Value::Null, None),
            ("claude-code", "claude-code", "NotebookEdit", json!({ "notebook_path": "n.ipynb", "cell_id": "c1", "new_source": "x = 1", "cell_type": "code", "edit_mode": "replace" }), Value::Null, None),
            ("claude-code", "claude-code", "Bash", json!({ "command": "npm test", "description": "Run the tests", "timeout": 120000, "run_in_background": true }), Value::Null, None),
            ("claude-code", "claude-code", "Monitor", json!({ "command": "npm run dev", "description": "watch", "timeout_ms": 60000 }), Value::Null, None),
            ("claude-code", "claude-code", "Glob", json!({ "pattern": "**/*.rs", "path": "src" }), Value::Null, None),
            ("claude-code", "claude-code", "Grep", json!({ "pattern": "TODO", "glob": "*.ts", "output_mode": "content" }), Value::Null, None),
            ("claude-code", "claude-code", "WebFetch", json!({ "url": "https://example.com", "prompt": "summary" }), Value::Null, None),
            ("claude-code", "claude-code", "WebSearch", json!({ "query": "rust serde" }), Value::Null, None),
            ("claude-code", "claude-code", "Agent", json!({ "description": "look", "prompt": "list files", "subagent_type": "general-purpose", "run_in_background": false }), Value::Null, None),
            ("claude-code", "claude-code", "AskUserQuestion", json!({ "questions": [{ "question": "Pick?", "header": "Pick", "multiSelect": false, "options": [opt("A"), opt("B")] }] }), Value::Null, None),
            ("claude-code", "claude-code", "TodoWrite", json!({ "todos": [{ "content": "x", "status": "pending" }] }), Value::Null, None),
            ("claude-code", "claude-code", "Workflow", json!({ "script": "export const meta = { name: 'w' }", "name": "w" }), Value::Null, None),
            ("claude-code", "claude-code", "Skill", json!({ "skill": "workflow-authoring" }), Value::Null, None),
            ("claude-code", "claude-code", "ToolSearch", json!({ "query": "select:WebFetch" }), Value::Null, None),
            ("claude-code", "claude-code", "mcp__ade__run_check", json!({ "check": "unit" }), Value::Null, None),
            ("claude-code", "claude-code", "mcp__github__create_issue", json!({ "title": "x" }), Value::Null, None),
            ("claude-code", "claude-code", "CronCreate", json!({ "cron": "* * * * *", "prompt": "x" }), Value::Null, None),
            ("claude-code", "claude-code", "Read", json!({ "file_path": "src/a.rs", "path": "../x" }), Value::Null, None),
            ("claude-code", "claude-code", "Write", json!({ "file_path": "src/a.rs", "content": "x", "path": "../x" }), Value::Null, None),
            ("claude-code", "claude-code", "Bash", json!({ "command": "ls", "timeout": "soon" }), Value::Null, None),
            ("claude-code", "claude-code", "Frobnicate", json!({ "x": 1 }), Value::Null, None),
            ("pi", "pi", "edit", json!({ "path": "src/a.rs", "edits": [{ "oldText": "a", "newText": "b" }, { "oldText": "c", "newText": "d" }] }), Value::Null, None),
            ("pi", "pi", "find", json!({ "pattern": "*.rs", "path": "src", "limit": 10 }), Value::Null, None),
            ("pi", "pi", "ls", json!({ "path": "src" }), Value::Null, None),
            ("pi", "pi", "ade_view_changes", json!({}), Value::Null, None),
            ("opencode", "acp", "", json!({ "sessionId": "s", "path": "C:\\w\\a.rs", "content": "x" }), Value::Null, Some("fs/write_text_file")),
            ("opencode", "acp", "edit", json!({ "filePath": "a.rs" }), json!({ "kind": "edit", "title": "Edit two files", "locations": [{ "path": "C:\\w\\a.rs" }, { "path": "C:\\w\\b.rs" }] }), None),
            ("opencode", "acp", "mv", json!({}), json!({ "kind": "move", "locations": [{ "path": "C:\\w\\a.rs" }, { "path": "C:\\w\\c.rs" }] }), None),
            ("opencode", "acp", "rm", json!({}), json!({ "kind": "delete", "locations": [{ "path": "C:\\w\\old.rs" }] }), None),
            // MR.8: OpenCode through its own map (Appendix C.4): an edit by its keys, and a command whose working folder is an escape.
            ("opencode", "acp-opencode", "edit", json!({ "path": "C:\\w\\a.rs", "oldString": "a", "newString": "b" }), json!({ "kind": "edit", "title": "a.rs", "locations": [{ "path": "C:\\w\\a.rs" }] }), None),
            ("opencode", "acp-opencode", "shell", json!({ "command": "npm test", "workdir": "C:\\other" }), json!({ "kind": "execute", "title": "npm test" }), None),
            ("acme", "acme-agent", "apply_diff", json!({ "diff": "--- a/x\n+++ b/x\n" }), json!({ "changes": [{ "path": "x.rs", "diff": "--- a/x.rs\n+++ b/x.rs\n@@ -1 +1 @@\n-a\n+b\n" }, { "path": "y.rs", "diff": "--- a/y.rs\n+++ b/y.rs\n" }] }), None),
            ("acme", "acme-agent", "deploy", json!({ "env": "preview", "branch": "main" }), Value::Null, None),
        ];
        let mut out = vec![];
        let mut classes = std::collections::BTreeSet::new();
        for (runtime, map, tool, input, hints, channel) in cases {
            let a = maps.action(&RuntimeRef::new(runtime, map), Call::new(tool, input.clone(), hints.clone(), channel));
            classes.insert(a.class);
            out.push(json!({ "runtime": runtime, "map": a.map, "call": { "tool": tool, "input": input, "hints": hints, "channel": channel.unwrap_or(CHANNEL_TOOL) }, "action": a.view(crate::host::INPUT_BYTES) }));
        }
        assert_eq!(classes.len(), Class::ALL.len(), "a case of every class");
        let tags: serde_json::Map<String, Value> = maps.ids().into_iter().map(|id| (id.to_string(), json!(maps.tag(id).unwrap()))).collect();
        let about = "Written by the test tool_maps_mirror_for_the_window (crates/ade-core/src/action.rs): calls of each built-in tool map and of an integrator's, each with the action the core sends the window beside the raw call (Action::view: class, target, facets, the keys a card marks, the map's label). Read by the window's tests. Do not edit by hand: run that test.";
        let text = format!("{}\n", serde_json::to_string_pretty(&json!({ "about": about, "maps": tags, "cases": out })).unwrap());
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("tests").join("fixtures").join("tool-maps-mirror.json");
        if std::fs::read_to_string(&path).ok().as_deref() != Some(text.as_str()) {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, text).unwrap();
        }
    }
}
