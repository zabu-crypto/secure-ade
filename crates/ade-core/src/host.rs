//! Host protocol v2, the core's side (docs/host-protocol-v2.md; docs/runtime-spec.md §3): the messages the core
//! writes to an adapter (`Init` and the rest, as types), what it reads back (`read`), and how an adapter's events
//! reach the window and the audit (`window_event`, `response_usage`, `turn_end`). The JSON Schema of both sides is
//! `crates/ade-core/protocol/host-v2.schema.json`; `adapters/shared/protocol.ts` is the adapters' copy of the types.
//!
//! The window keeps today's event shapes until a window milestone changes them (§10.1 item 5): `window_event`
//! rebuilds each v2 event into the shape the window reads, from its checked and clipped fields only (GP-08).

use crate::controls::{self, Usage};
use crate::msg;
use crate::prompt::AppTool;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::PathBuf;

// ------------------------------------------------------------------------------------- constants

/// The protocol this core speaks (§3.2): an adapter's `ready` must name this major.
pub const PROTOCOL_MAJOR: u64 = 2;
pub const PROTOCOL_MINOR: u64 = 0;
/// Bytes of one line from the adapter (`init.line_max`). A line that reaches it without ending is a protocol
/// violation: the adapter is ended (no line of a real adapter comes near it; a model's file write is far smaller).
pub const LINE_MAX: usize = 16 * 1024 * 1024;
/// Hosts every runtime reaches without the core's proxy (`init.proxy.no_proxy`): the gateway is one of them.
pub const NO_PROXY: &[&str] = &["127.0.0.1", "localhost"];
/// The core's answer to a request kind it does not serve (§3.2).
pub const REQUEST_UNKNOWN: &str = "request.unknown";

/// Characters of a text field of an event shown or stored (assistant text, a turn's text).
pub const TEXT_CHARS: usize = 100_000;
/// Bytes of a tool call's input relayed to the window in a `tool_use` event; a larger one is replaced by its size
/// (the decision itself is made on the `tool_call` request).
pub const INPUT_BYTES: usize = 256 * 1024;
/// Characters of an error message from the adapter.
pub const ERROR_CHARS: usize = 4000;
/// Characters of a tool result's preview (the Claude adapter clips at 1500 itself).
pub const PREVIEW_CHARS: usize = 4000;
/// Entries of a list in an event (a session's tools, a turn's errors).
pub const LIST_MAX: usize = 500;
/// Characters of an id or a name (a request id, a tool name, a session id).
pub const ID_CHARS: usize = 100;
/// Characters of a short word (a version, an event kind, a turn's detail).
pub const WORD_CHARS: usize = 64;
/// Characters of a one-line field (a model id, a folder).
pub const LINE_CHARS: usize = 1000;
/// Characters of a thinking block shown (docs/controls-spec.md §3.2).
pub const THINKING_CHARS: usize = 50_000;
/// Characters kept of what a runtime or the model wrote about background work (§3.2): its label, a workflow's name, a
/// workflow agent's label, its summary; and of a runtime's notice.
pub const BACKGROUND_LABEL_CHARS: usize = 200;
pub const WORKFLOW_CHARS: usize = 80;
pub const AGENT_LABEL_CHARS: usize = 80;
pub const SUMMARY_CHARS: usize = 300;
pub const NOTICE_CHARS: usize = 300;
/// Agents of a workflow listed in one progress event.
pub const BACKGROUND_AGENTS_MAX: usize = 16;

/// The event kinds of 2.0 (§3.5). Any other kind is dropped, and audited once per task (`host_event_dropped`).
pub const EVENT_KINDS: &[&str] = &[
    "session", "text", "text_delta", "thinking", "thinking_tokens", "call", "call_observed", "result", "usage", "usage_total", "quota", "context",
    "compaction", "plan", "background", "background_live", "model", "mode", "retry", "notice", "error", "turn_end",
];
/// Kinds of 2.0 this core reads nothing of yet: a draft text the whole `text` replaces, and plan updates (no window
/// shape yet). The running total and a plan's windows are the meter's (MR.6, §7.3); a compaction is step 6's (M6.6,
/// lib.rs reads it before this list).
pub const UNUSED_KINDS: &[&str] = &["text_delta", "plan"];
/// Usage windows of a plan a `quota` event lists (§3.5) that the meter keeps; characters of a window's id, status and time.
pub const QUOTA_WINDOWS_MAX: usize = 8;
pub const QUOTA_CHARS: usize = 64;

/// The background types of 2.0 (§3.5); an unknown one reads as `other`.
pub const BACKGROUND_TYPES: &[&str] = &["agent", "workflow", "command", "monitor", "other"];
/// How background work ended; an unknown ending reads as `failed`.
pub const BACKGROUND_ENDINGS: &[&str] = &["completed", "failed", "stopped"];
/// The window's names of the background types (today's `subtask.type`, §10.1 item 5); any other is `other`.
pub const WINDOW_BACKGROUND: &[(&str, &str)] = &[("agent", "local_agent"), ("workflow", "local_workflow"), ("command", "local_bash")];

/// Why a turn ended (§3.5 `turn_end.reason`); an unknown value reads as `Other` (§3.2).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnReason {
    Completed,
    Interrupted,
    LimitTurns,
    LimitBudget,
    LimitTokens,
    LimitContext,
    Quota,
    Auth,
    Refused,
    Error,
    Other,
}

impl TurnReason {
    pub const ALL: [TurnReason; 11] = [
        TurnReason::Completed, TurnReason::Interrupted, TurnReason::LimitTurns, TurnReason::LimitBudget, TurnReason::LimitTokens, TurnReason::LimitContext,
        TurnReason::Quota, TurnReason::Auth, TurnReason::Refused, TurnReason::Error, TurnReason::Other,
    ];

    pub fn name(self) -> &'static str {
        match self {
            TurnReason::Completed => "completed",
            TurnReason::Interrupted => "interrupted",
            TurnReason::LimitTurns => "limit_turns",
            TurnReason::LimitBudget => "limit_budget",
            TurnReason::LimitTokens => "limit_tokens",
            TurnReason::LimitContext => "limit_context",
            TurnReason::Quota => "quota",
            TurnReason::Auth => "auth",
            TurnReason::Refused => "refused",
            TurnReason::Error => "error",
            TurnReason::Other => "other",
        }
    }

    pub fn parse(s: Option<&str>) -> TurnReason {
        TurnReason::ALL.into_iter().find(|r| Some(r.name()) == s).unwrap_or(TurnReason::Other)
    }

    /// A limit of the task's (turns, budget, tokens, context) ended it.
    pub fn is_limit(self) -> bool {
        matches!(self, TurnReason::LimitTurns | TurnReason::LimitBudget | TurnReason::LimitTokens | TurnReason::LimitContext)
    }
}

/// The window's word for how a turn ended (today's `result.subtype`, which it shows for a failed turn and reads for a
/// budget's end) until a window milestone reads `reason`; a reason not listed is its own name.
pub const WINDOW_TURN: &[(TurnReason, &str)] = &[
    (TurnReason::Completed, "success"),
    (TurnReason::Interrupted, "error_during_execution"),
    (TurnReason::LimitTurns, "error_max_turns"),
    (TurnReason::LimitBudget, "error_max_budget_usd"),
    (TurnReason::Error, "error_during_execution"),
    (TurnReason::Auth, "success"),
    (TurnReason::Quota, "success"),
];

// ---------------------------------------------------------------------------------- the writer

/// One message for the adapter: compact JSON on one line, ended by LF (GP-02). U+2028 and U+2029 are legal raw inside
/// a JSON string, but a line reader may end a line at them (node:readline does): they are written as escapes, which
/// read back as the same characters. In compact JSON they can only stand inside a string; serde_json already escapes
/// every character below U+0020, so no CR or LF is ever raw.
pub fn line<T: Serialize + ?Sized>(msg: &T) -> String {
    let ls = char::from_u32(0x2028).expect("U+2028");
    let ps = char::from_u32(0x2029).expect("U+2029");
    let mut text = serde_json::to_string(msg).expect("a message is JSON").replace(ls, concat!("\\", "u2028")).replace(ps, concat!("\\", "u2029"));
    text.push('\n');
    text
}

// ---------------------------------------------------------------------------- core -> adapter

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Version {
    pub major: u64,
    pub minor: u64,
}

/// The protocol this core speaks.
pub const PROTOCOL: Version = Version { major: PROTOCOL_MAJOR, minor: PROTOCOL_MINOR };

#[derive(Debug, Clone, Serialize)]
pub struct RoleRef {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct StageRef {
    pub run: String,
    pub attempt: u32,
    pub kind: crate::pipeline::StageKind,
    pub round: u8,
    pub max_rounds: u8,
    pub inputs: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct TaskRef {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<RoleRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stage: Option<StageRef>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Launch {
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Isolation {
    pub loads: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RuntimeRef {
    pub id: String,
    pub exe: PathBuf,
    pub version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub runner: Option<PathBuf>,
    pub launch: Launch,
    /// An `acp` entry's `models`, `controls` and `config` sections, as the entry writes them (§3.4, §4.4): the ACP adapter
    /// maps the agent's config options and builds the configuration it injects from them. Absent for a `v2` entry.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mapping: Option<Value>,
    pub isolation: Isolation,
    pub state_dir: PathBuf,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProviderRef {
    pub id: String,
    pub name: String,
    pub third_party: bool,
}

/// How the runtime reaches its model (§3.4 `auth`): the core's gateway with a task token, or the runtime's own sign-in
/// (§7.2), on one of its own providers when the task names one.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum Auth {
    Gateway { base_url: String, token: String, format: String, provider: ProviderRef },
    OwnLogin {
        #[serde(skip_serializing_if = "Option::is_none")]
        provider: Option<String>,
    },
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Restrictions {
    pub off: Vec<String>,
    pub contain: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Proxy {
    pub url: String,
    pub no_proxy: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ModelRef {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub secondary: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u32>,
    pub reasoning: bool,
    pub efforts: Vec<controls::Effort>,
    pub fast: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Prompt {
    pub id: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Workflows {
    pub on: bool,
    pub max_agents: u8,
}

#[derive(Debug, Clone, Serialize)]
pub struct InitControls {
    pub effort: Option<controls::Effort>,
    pub max_effort: Option<controls::Effort>,
    pub thinking: controls::Thinking,
    pub fast: bool,
    pub workflows: Workflows,
    pub background: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Limits {
    pub max_turns: Option<u32>,
    pub max_spend_usd: Option<f64>,
}

/// `init.settle` (§3.4; step 6 §3.1): the core decides the task's turn ends, and answers each `settle` within `timeout_s`
/// by its own clock. Present only for a runtime whose settle is native.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Settle {
    pub timeout_s: u32,
}

/// The first line the core writes to an adapter (§3.4): a task, or the doctor's probe.
#[derive(Debug, Clone, Serialize)]
pub struct Init {
    #[serde(rename = "type")]
    pub message: &'static str,
    pub protocol: Version,
    pub mode: &'static str,
    pub task: TaskRef,
    pub runtime: RuntimeRef,
    pub cwd: PathBuf,
    pub auth: Auth,
    pub restrictions: Restrictions,
    pub proxy: Proxy,
    pub model: ModelRef,
    pub prompt: Prompt,
    pub system_append: String,
    pub app_tools: Vec<AppTool>,
    pub controls: InitControls,
    pub limits: Limits,
    pub web: bool,
    pub env: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub settle: Option<Settle>,
    pub line_max: usize,
}

/// `Init.message`; `Init.mode` of a task and of the probe.
pub const INIT: &str = "init";
pub const MODE_TASK: &str = "task";
pub const MODE_PROBE: &str = "probe";

/// A user message for the runtime (§3.4): `queue` (it waits for the turn's end), never `steer` before a runtime offers
/// it (MR.5).
pub fn user_message(id: &str, text: &str) -> Value {
    json!({ "type": "user_message", "id": id, "text": text, "mode": "queue" })
}

/// The core's reply to an adapter request (§3.6): `fields` are the reply's own.
pub fn reply(id: &str, mut fields: Value) -> Value {
    fields["type"] = json!("reply");
    fields["id"] = json!(id);
    fields
}

/// One command (§3.4): `op` and its fields.
pub fn command(id: &str, mut cmd: Value) -> Value {
    cmd["type"] = json!("command");
    cmd["id"] = json!(id);
    cmd
}

pub fn stop() -> Value {
    json!({ "type": "stop" })
}

// ---------------------------------------------------------------------------- adapter -> core

/// A request kind of 2.0 (§3.6).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RequestKind {
    ToolCall,
    AppTool,
    Question,
    Settle,
    Batch,
    Compacted,
    Unknown,
}

impl RequestKind {
    pub fn parse(s: Option<&str>) -> RequestKind {
        match s {
            Some("tool_call") => RequestKind::ToolCall,
            Some("app_tool") => RequestKind::AppTool,
            Some("question") => RequestKind::Question,
            Some("settle") => RequestKind::Settle,
            Some("batch") => RequestKind::Batch,
            Some("compacted") => RequestKind::Compacted,
            _ => RequestKind::Unknown,
        }
    }
}

/// One line the adapter wrote, read.
#[derive(Debug, Clone, PartialEq)]
pub enum Incoming {
    Ready,
    Event,
    /// A request; its id addresses the reply, nothing more (GP-06).
    Request { id: String, kind: RequestKind },
    /// A request the runtime gave up on: the core takes its card down and replies nothing.
    Cancel { id: String },
    /// The adapter's answer to one of the core's commands.
    Reply,
    /// The adapter is ending: one of the host codes (`msg::HOST_CODES`), else none, and its words.
    Fatal { code: Option<&'static str>, message: String },
    /// No message of 2.0: ignored.
    Other,
}

fn clip(s: &str, n: usize) -> String {
    crate::clip(s, n)
}

/// What kind of message a line is (its fields are read where it is handled).
pub fn read(v: &Value) -> Incoming {
    let id = || clip(v["id"].as_str().unwrap_or(""), ID_CHARS);
    match v["type"].as_str() {
        Some("ready") => Incoming::Ready,
        Some("event") => Incoming::Event,
        Some("request") => Incoming::Request { id: id(), kind: RequestKind::parse(v["kind"].as_str()) },
        Some("cancel") => Incoming::Cancel { id: id() },
        Some("reply") => Incoming::Reply,
        Some("fatal") => Incoming::Fatal { code: host_code(&v["code"]), message: clip(v["message"].as_str().unwrap_or(""), ERROR_CHARS) },
        _ => Incoming::Other,
    }
}

/// One of the host codes (`msg::HOST_CODES`), else None.
pub fn host_code(v: &Value) -> Option<&'static str> {
    msg::HOST_CODES.iter().copied().find(|c| v == *c)
}

/// The host codes the window says in its own words: its catalogs' `host.*` keys (`src/i18n/locales`), the runtime's words
/// under the sentence where they say more (`HOST_WORDS` in src/controls.ts). A code of `msg::HOST_CODES` left out would
/// reach the window as the runtime's words alone; `the_window_gets_the_host_codes_it_says` holds this list to the
/// catalogs.
pub const WINDOW_HOST_CODES: &[&str] = &[
    "host.settings_rejected",
    "host.bad_config",
    msg::HOST_API_ERROR,
    msg::HOST_PROTOCOL_MAJOR,
    "host.runtime_failed",
    "host.runtime_error",
    "host.restriction_failed",
];

/// A host code as the window gets it: one it says in its own words (`WINDOW_HOST_CODES`), else none.
pub fn window_code(code: Option<&'static str>) -> Option<&'static str> {
    code.filter(|c| WINDOW_HOST_CODES.contains(c))
}

/// `ready`'s protocol major (§3.2): 0 when it names none.
pub fn ready_major(v: &Value) -> u64 {
    v["protocol"]["major"].as_u64().unwrap_or(0)
}

/// An event's kind, when it is one of 2.0's.
pub fn event_kind(ev: &Value) -> Option<&'static str> {
    EVENT_KINDS.iter().copied().find(|k| ev["kind"] == *k)
}

/// The id of a background task or an agent, checked, else nothing.
fn agent_id(v: &Value) -> Option<String> {
    controls::checked_id(v.as_str())
}

/// The agent an event or a call is from (`agent: {id, kind?}`), checked; None for the main agent.
pub fn agent_of(v: &Value) -> Option<controls::AgentRef> {
    controls::agent_ref(v["agent"]["id"].as_str(), v["agent"]["kind"].as_str())
}

/// A v2 event as the window reads it today (GP-08): only the kinds the window draws, each rebuilt from its known
/// fields, checked and clipped. None for a kind the window does not get (usage, the kinds in `UNUSED_KINDS`), and for
/// one whose required fields do not check. Nothing else passes: not a "user" message or a "memory" card (only the core
/// writes those), not a `by` of the adapter's choosing, not a field it made up.
pub fn window_event(ev: &Value) -> Option<Value> {
    let text = |k: &str, cap: usize| ev[k].as_str().map(|s| clip(s, cap));
    let flag = |k: &str| ev[k].as_bool().unwrap_or(false);
    let count = |k: &str| ev[k].as_u64();
    let list = |v: &Value, cap: usize| -> Option<Vec<String>> { v.as_array().map(|a| a.iter().filter_map(Value::as_str).take(LIST_MAX).map(|s| clip(s, cap)).collect()) };
    let sub = ev["agent"].is_object();
    Some(match event_kind(ev)? {
        "session" => json!({
            "kind": "session", "model": text("model", LINE_CHARS), "tools": list(&ev["tools"], ID_CHARS), "cwd": text("cwd", LINE_CHARS),
            "version": text("version", WORD_CHARS), "session_id": text("session_id", ID_CHARS),
        }),
        "text" => json!({ "kind": "text", "text": text("text", TEXT_CHARS)?, "sub": sub }),
        // The model text of a thinking block of the main agent, shown as plain text.
        "thinking" => json!({ "kind": "thinking", "text": text("text", THINKING_CHARS).unwrap_or_default(), "redacted": flag("redacted") }),
        "thinking_tokens" => json!({ "kind": "thinking_tokens", "tokens": count("tokens")? }),
        "call" => json!({ "kind": "tool_use", "id": text("call_id", ID_CHARS), "name": text("tool", ID_CHARS)?, "input": input_shown(&ev["input"]), "sub": sub }),
        // A call that ran without a request (§2.3): the window draws it as a step (WR2), marked.
        "call_observed" => {
            let mut e = json!({ "kind": "call_observed", "call_id": text("call_id", ID_CHARS)?, "tool": text("tool", ID_CHARS)?, "input": input_shown(&ev["input"]) });
            if let Some(a) = agent_of(ev) {
                e["agent"] = json!(a);
            }
            e
        }
        "result" => json!({ "kind": "tool_result", "tool_use_id": text("call_id", ID_CHARS), "is_error": flag("is_error"), "preview": text("preview", PREVIEW_CHARS) }),
        "context" => json!({
            "kind": "context", "used": count("used")?, "max": count("size")?, "percent": ev["percent"].as_f64().filter(|p| p.is_finite()),
            "auto_compact_at": count("compact_at"), "model": text("model", LINE_CHARS),
        }),
        "background" => background_shown(ev)?,
        "background_live" => json!({ "kind": "subtasks", "live": ev["ids"].as_array()?.iter().filter_map(agent_id).take(LIST_MAX).collect::<Vec<_>>() }),
        // A later turn of the session runs on another model than the one before.
        "model" => json!({ "kind": "model", "model": text("model", LINE_CHARS)? }),
        "mode" if ev["name"] == "fast" => json!({ "kind": "fast", "state": controls::FAST_STATES.into_iter().find(|s| ev["state"] == *s)? }),
        // The window draws a retry from its catalog (Appendix B `task.retry`), never a sentence of the runtime's.
        "retry" => json!({
            "kind": "retry", "attempt": count("attempt")?, "max": count("max")?, "status": count("status"), "delay_ms": count("delay_ms"), "resets_at": text("resets_at", WORD_CHARS),
        }),
        "notice" => json!({ "kind": "notice", "text": text("text", NOTICE_CHARS)? }),
        "error" => {
            let mut e = json!({ "kind": "error", "message": text("message", ERROR_CHARS) });
            // A host code the window says in its words (`WINDOW_HOST_CODES`).
            if let Some(code) = window_code(host_code(&ev["code"])) {
                e["code"] = json!(code);
            }
            e
        }
        "turn_end" => {
            let t = turn_end(ev);
            let word = WINDOW_TURN.iter().find(|(r, _)| *r == t.reason).map_or(t.reason.name(), |(_, w)| *w);
            json!({
                "kind": "result", "subtype": word, "is_error": t.is_error, "turns": t.turns, "cost": t.cost, "duration_ms": count("duration_ms"),
                "text": text("text", TEXT_CHARS), "errors": list(&ev["errors"], ERROR_CHARS), "background": t.background, "terminal_reason": t.detail,
            })
        }
        _ => return None,
    })
}

/// A call's input as the window gets it: whole up to `INPUT_BYTES`, else its size.
pub(crate) fn input_shown(input: &Value) -> Value {
    let size = serde_json::to_vec(input).map(|b| b.len()).unwrap_or(0);
    if size <= INPUT_BYTES { input.clone() } else { json!({ "truncated": true, "bytes": size }) }
}

/// The window's name of a background type (`WINDOW_BACKGROUND`).
fn window_type(v: &Value) -> &'static str {
    WINDOW_BACKGROUND.iter().find(|(t, _)| v == *t).map_or("other", |(_, w)| *w)
}

/// v2's `background` as the window's `subtask` (today's shape).
fn background_shown(ev: &Value) -> Option<Value> {
    let text = |k: &str, cap: usize| ev[k].as_str().map(|s| clip(s, cap));
    let count = |k: &str| ev[k].as_u64();
    let id = agent_id(&ev["id"])?;
    Some(match ev["state"].as_str()? {
        "started" => json!({
            "kind": "subtask", "state": "started", "id": id, "type": window_type(&ev["type"]),
            "description": text("label", BACKGROUND_LABEL_CHARS).unwrap_or_default(), "agent_type": controls::checked_kind(ev["agent_kind"].as_str()),
            "workflow": text("workflow", WORKFLOW_CHARS), "tool_use_id": text("call_id", ID_CHARS), "background": ev["background"].as_bool(),
        }),
        "progress" => json!({
            "kind": "subtask", "state": "progress", "id": id,
            "description": text("label", BACKGROUND_LABEL_CHARS), "last_tool": text("last_tool", ID_CHARS),
            "tokens": count("tokens"), "tool_uses": count("tool_uses"), "duration_ms": count("duration_ms"), "status": text("status", WORD_CHARS),
            "agents": ev["agents"].as_array().map(|a| a.iter().filter_map(|x| Some(json!({
                "id": agent_id(&x["id"])?, "label": clip(x["label"].as_str().unwrap_or(""), AGENT_LABEL_CHARS), "state": clip(x["state"].as_str().unwrap_or(""), WORD_CHARS),
            }))).take(BACKGROUND_AGENTS_MAX).collect::<Vec<_>>()),
        }),
        "ended" => json!({
            "kind": "subtask", "state": "ended", "id": id,
            "status": BACKGROUND_ENDINGS.iter().copied().find(|s| ev["status"] == *s).unwrap_or("failed"),
            "summary": text("summary", SUMMARY_CHARS).unwrap_or_default(),
            "tokens": count("tokens"), "tool_uses": count("tool_uses"), "duration_ms": count("duration_ms"),
        }),
        _ => return None,
    })
}

/// A background event as the core's record of the task's background work reads it (taskctl.rs `Subtasks`): its id,
/// state, type (an unknown one as `other`) and whether it is background work.
pub fn background_seen(ev: &Value) -> Option<(String, String, &'static str, Option<bool>)> {
    let id = agent_id(&ev["id"])?;
    let state = ev["state"].as_str()?.to_string();
    let kind = BACKGROUND_TYPES.iter().copied().find(|t| ev["type"] == *t).unwrap_or("other");
    Some((id, state, kind, ev["background"].as_bool()))
}

/// The live background set (`background_live.ids`), checked.
pub fn background_live(ev: &Value) -> Vec<String> {
    ev["ids"].as_array().map(|a| a.iter().filter_map(agent_id).take(LIST_MAX).collect()).unwrap_or_default()
}

/// One model response's usage (§3.5 `usage`), for the meter.
#[derive(Debug, Clone, PartialEq)]
pub struct ResponseUsage {
    pub id: String,
    pub model: Option<String>,
    /// The sub-agent that made it; None for the main agent.
    pub agent: Option<String>,
    pub usage: Usage,
    pub fast: bool,
    /// What the runtime says the response cost (§3.5 `cost`); the meter takes it in own-login mode only (§7.3).
    pub cost: Option<Cost>,
    /// The counts are the response's last (§3.5 `final`); else its turn's totals complete them (§7.3).
    pub fin: bool,
}

/// A cost as a runtime reports it (§3.5): an amount, its currency, and whether the runtime only estimated it.
#[derive(Debug, Clone, PartialEq)]
pub struct Cost {
    pub amount: f64,
    pub currency: String,
    pub estimate: bool,
}

/// A `cost` object read: a finite amount of at least 0 with a currency; None otherwise.
pub fn cost(v: &Value) -> Option<Cost> {
    let amount = v["amount"].as_f64().filter(|a| a.is_finite() && *a >= 0.0)?;
    let currency = v["currency"].as_str().filter(|c| !c.is_empty()).map(|c| clip(c, WORD_CHARS))?;
    Some(Cost { amount, currency, estimate: v["estimate"] == true })
}

/// The currency the meter counts in dollars (§7.3 `usd` mode).
pub const USD: &str = "USD";

/// A `usage_total` event read (§3.5): the session's running total, its runtime's own cost, and its tokens per model.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct UsageTotal {
    pub tokens: Usage,
    pub cost: Option<Cost>,
    pub by_model: BTreeMap<String, Usage>,
}

pub fn usage_total(ev: &Value) -> UsageTotal {
    UsageTotal {
        tokens: tokens(&ev["tokens"]),
        cost: cost(&ev["cost"]),
        by_model: ev["by_model"].as_object().into_iter().flatten().take(LIST_MAX).map(|(m, t)| (clip(m, LINE_CHARS), tokens(t))).collect(),
    }
}

/// A `quota` event read (§3.5): a plan's usage windows, checked and clipped, and the plan's name.
pub fn quota(ev: &Value) -> Value {
    let text = |v: &Value| v.as_str().map(|s| clip(s, QUOTA_CHARS));
    let windows: Vec<Value> = ev["windows"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|w| w["id"].is_string())
        .take(QUOTA_WINDOWS_MAX)
        .map(|w| json!({ "id": text(&w["id"]), "status": text(&w["status"]), "used_percent": w["used_percent"].as_f64().filter(|p| p.is_finite()), "resets_at": text(&w["resets_at"]) }))
        .collect();
    json!({ "windows": windows, "plan": text(&ev["plan"]) })
}

/// Token counts in §3.5's units; a count that is not a number is 0.
pub fn tokens(v: &Value) -> Usage {
    let n = |k: &str| v[k].as_u64().unwrap_or(0);
    Usage { input: n("input"), output: n("output"), cache_read: n("cache_read"), cache_write: n("cache_write"), cache_write_1h: n("cache_write_1h"), reasoning: n("reasoning") }
}

/// A `usage` event read; None without a response id.
pub fn response_usage(ev: &Value) -> Option<ResponseUsage> {
    Some(ResponseUsage {
        id: clip(ev["response_id"].as_str()?, ID_CHARS),
        model: ev["model"].as_str().map(|m| clip(m, LINE_CHARS)),
        agent: agent_id(&ev["agent"]["id"]),
        usage: tokens(&ev["tokens"]),
        fast: ev["fast"] == true,
        cost: cost(&ev["cost"]),
        fin: ev["final"] == true,
    })
}

/// A turn's end (§3.5 `turn_end`), read.
#[derive(Debug, Clone, PartialEq)]
pub struct TurnEnd {
    pub reason: TurnReason,
    pub is_error: bool,
    pub turns: Option<u32>,
    /// The session's running total in US dollars, as the runtime reports it.
    pub cost: Option<f64>,
    pub tokens: Usage,
    /// Background work still running when the turn ended.
    pub background: u32,
    /// The runtime's own word for the ending.
    pub detail: Option<String>,
    /// When a plan's usage limit resets (`quota`), as the runtime wrote it.
    pub resets_at: Option<String>,
}

pub fn turn_end(ev: &Value) -> TurnEnd {
    let small = |v: &Value| v.as_u64().map(|n| n.min(u64::from(u32::MAX)) as u32);
    let cost = &ev["totals"]["cost"];
    TurnEnd {
        reason: TurnReason::parse(ev["reason"].as_str()),
        is_error: ev["is_error"] == true,
        turns: small(&ev["model_turns"]),
        cost: cost["amount"].as_f64().filter(|c| c.is_finite() && *c >= 0.0 && cost["currency"] == "USD"),
        tokens: tokens(&ev["totals"]["tokens"]),
        background: small(&ev["background_live"]).unwrap_or(0),
        detail: ev["detail"].as_str().map(|d| clip(d, WORD_CHARS)),
        resets_at: ev["resets_at"].as_str().map(|r| clip(r, QUOTA_CHARS)),
    }
}

/// Tests only: what every scripted fake adapter of the core's tests starts with (CommonJS for Node): the v2 writer
/// (`out`, `ev`), `ready`, `request` (a promise of the core's reply, which `answered` settles) and a turn's end.
#[cfg(test)]
pub(crate) const FAKE_PRELUDE: &str = r#"'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const ev = (event) => out({ type: 'event', event });
const ready = (init, more) => out({ type: 'ready', protocol: { major: 2, minor: 0 }, runtime: { id: init.runtime.id, version: init.runtime.version }, caps: {}, ...(more || {}) });
let nextRequest = 0;
const waiting = new Map();
const request = (kind, fields) => new Promise((resolve) => { const id = 'q' + (++nextRequest); waiting.set(id, resolve); out({ type: 'request', id, kind, ...fields }); });
const answered = (m) => { const r = waiting.get(m.id); if (!r) return false; waiting.delete(m.id); r(m); return true; };
const turnEnd = (more) => ev({ kind: 'turn_end', reason: 'completed', is_error: false, model_turns: 1, background_live: 0, totals: { cost: { amount: 0.01, currency: 'USD', estimate: true } }, ...(more || {}) });
"#;

/// Tests only: installs a scripted fake as the Claude Code entry's adapter, `<adapters>/claude-code/main.ts` (D.1): the
/// prelude, then `script`, as CommonJS. Returns its folder, where it writes its logs.
#[cfg(test)]
pub(crate) fn install_fake(adapters: &std::path::Path, script: &str) -> PathBuf {
    let dir = adapters.join("claude-code");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("main.ts"), format!("{FAKE_PRELUDE}{script}")).unwrap();
    std::fs::write(dir.join("package.json"), r#"{ "type": "commonjs" }"#).unwrap();
    dir
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(v: Value) -> Option<Value> {
        window_event(&v)
    }

    /// Every message type and every event kind of 2.0 is read; each kind the window draws reaches it in today's shape;
    /// the kinds the core does not use yet and an unknown kind reach nothing.
    #[test]
    fn parse_every_kind() {
        assert_eq!(read(&json!({ "type": "ready", "protocol": { "major": 2, "minor": 0 } })), Incoming::Ready);
        assert_eq!(read(&json!({ "type": "event", "event": {} })), Incoming::Event);
        assert_eq!(read(&json!({ "type": "request", "id": "r-1", "kind": "tool_call" })), Incoming::Request { id: "r-1".into(), kind: RequestKind::ToolCall });
        for (k, want) in [("app_tool", RequestKind::AppTool), ("question", RequestKind::Question), ("settle", RequestKind::Settle), ("batch", RequestKind::Batch), ("compacted", RequestKind::Compacted), ("deploy", RequestKind::Unknown)] {
            assert_eq!(read(&json!({ "type": "request", "id": "r", "kind": k })), Incoming::Request { id: "r".into(), kind: want }, "{k}");
        }
        assert_eq!(read(&json!({ "type": "cancel", "id": "r-1" })), Incoming::Cancel { id: "r-1".into() });
        assert_eq!(read(&json!({ "type": "reply", "id": "c-1", "ok": true })), Incoming::Reply);
        assert_eq!(read(&json!({ "type": "fatal", "code": "host.settings_rejected", "message": "m" })), Incoming::Fatal { code: Some("host.settings_rejected"), message: "m".into() });
        assert_eq!(read(&json!({ "type": "fatal", "code": "host.made_up", "message": "m" })), Incoming::Fatal { code: None, message: "m".into() }, "a code the adapter may not send is not one");
        for other in [json!({ "type": "caps" }), json!({ "type": "permission_request" }), json!({}), json!([1])] {
            assert_eq!(read(&other), Incoming::Other, "{other}");
        }
        assert_eq!(ready_major(&json!({ "protocol": { "major": 3 } })), 3);

        let a = json!({ "id": "a1b2" });
        assert_eq!(ev(json!({ "kind": "session", "session_id": "s", "model": "m", "tools": ["Read"], "cwd": "C:\\w", "version": "2.1.353" })).unwrap()["tools"], json!(["Read"]));
        assert_eq!(ev(json!({ "kind": "text", "text": "hi", "message_id": "m1" })), Some(json!({ "kind": "text", "text": "hi", "sub": false })));
        assert_eq!(ev(json!({ "kind": "text", "text": "sub", "agent": a })).unwrap()["sub"], true);
        assert_eq!(ev(json!({ "kind": "call", "call_id": "tu-1", "tool": "Bash", "input": { "command": "ls" }, "agent": a })), Some(json!({ "kind": "tool_use", "id": "tu-1", "name": "Bash", "input": { "command": "ls" }, "sub": true })));
        assert_eq!(ev(json!({ "kind": "call_observed", "call_id": "tu-2", "tool": "read", "input": {}, "agent": a })), Some(json!({ "kind": "call_observed", "call_id": "tu-2", "tool": "read", "input": {}, "agent": { "id": "a1b2" } })));
        assert_eq!(ev(json!({ "kind": "result", "call_id": "tu-1", "is_error": true, "preview": "no" })), Some(json!({ "kind": "tool_result", "tool_use_id": "tu-1", "is_error": true, "preview": "no" })));
        assert_eq!(ev(json!({ "kind": "context", "used": 10, "size": 100, "percent": 10, "compact_at": 90, "model": "m" })), Some(json!({ "kind": "context", "used": 10, "max": 100, "percent": 10.0, "auto_compact_at": 90, "model": "m" })));
        assert_eq!(ev(json!({ "kind": "mode", "name": "fast", "state": "cooldown" })), Some(json!({ "kind": "fast", "state": "cooldown" })));
        assert_eq!(ev(json!({ "kind": "mode", "name": "turbo", "state": "on" })), None, "a mode the window does not know");
        assert_eq!(ev(json!({ "kind": "background_live", "ids": ["b1", "bad id!"] })), Some(json!({ "kind": "subtasks", "live": ["b1"] })));
        assert_eq!(ev(json!({ "kind": "retry", "attempt": 1, "max": 10, "status": 529 })).unwrap()["status"], 529);
        assert_eq!(ev(json!({ "kind": "notice", "text": "n" })), Some(json!({ "kind": "notice", "text": "n" })));
        for kind in UNUSED_KINDS.iter().chain(["usage", "made_up"].iter()) {
            assert_eq!(ev(json!({ "kind": kind, "text": "x", "message_id": "m" })), None, "{kind}");
        }
        assert!(EVENT_KINDS.contains(&"usage") && event_kind(&json!({ "kind": "made_up" })).is_none());
    }

    /// `UNUSED_KINDS` names only kinds the core reads nothing of: none has an arm of its own in lib.rs's `adapter_event`
    /// before the list's (M6.6 reads `compaction` there; Gatekeeper after M6.6, item 7).
    #[test]
    fn unused_kinds_have_no_reader() {
        let src = std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src").join("lib.rs")).unwrap();
        let body = &src[src.find("fn adapter_event(").unwrap()..];
        let list = body.find("k if host::UNUSED_KINDS.contains(&k) => return,").unwrap();
        let arms = &body[body[..list].rfind("match kind {").unwrap()..list];
        assert!(arms.contains("\"usage\" =>"), "the arms read: {arms}");
        for kind in UNUSED_KINDS {
            assert!(!arms.contains(&format!("\"{kind}\"")), "{kind} has an arm before the list");
        }
    }

    /// Background work reaches the window in today's names: the types as `local_*`, an unknown one as `other`, an
    /// unknown ending as `failed`; a bad id is dropped.
    #[test]
    fn background_in_the_windows_names() {
        let started = |t: &str| ev(json!({ "kind": "background", "state": "started", "id": "b1", "type": t, "label": "L", "agent_kind": "general-purpose", "call_id": "tu-9", "background": true })).unwrap();
        for (t, w) in [("agent", "local_agent"), ("workflow", "local_workflow"), ("command", "local_bash"), ("monitor", "other"), ("evil", "other")] {
            assert_eq!(started(t)["type"], w, "{t}");
        }
        assert_eq!(started("agent")["description"], "L");
        assert_eq!((started("agent")["agent_type"].clone(), started("agent")["tool_use_id"].clone()), (json!("general-purpose"), json!("tu-9")));
        assert_eq!(ev(json!({ "kind": "background", "state": "ended", "id": "b1", "status": "exploded" })).unwrap()["status"], "failed");
        assert_eq!(ev(json!({ "kind": "background", "state": "started", "id": "bad id!", "type": "agent" })), None);
        assert_eq!(background_seen(&json!({ "kind": "background", "state": "started", "id": "w1", "type": "workflow" })), Some(("w1".into(), "started".into(), "workflow", None)));
        assert_eq!(background_seen(&json!({ "id": "x1", "state": "started", "type": "new_kind" })).unwrap().2, "other");
    }

    /// An unknown value of a known enum reads as that enum's `other` (§3.2): a turn's reason; a background type
    /// (above); a host code reads as none.
    #[test]
    fn unknown_enum_values() {
        assert_eq!(TurnReason::parse(Some("vanished")), TurnReason::Other);
        assert_eq!(TurnReason::parse(None), TurnReason::Other);
        for r in TurnReason::ALL {
            assert_eq!(TurnReason::parse(Some(r.name())), r);
            assert_eq!(serde_json::to_value(r).unwrap(), json!(r.name()));
        }
        assert_eq!(host_code(&json!("host.api_error")), Some("host.api_error"));
        assert_eq!(host_code(&json!("host.api_errors")), None);
    }

    /// A turn's end reaches the window as today's `result`: the window's word for its reason, the runtime's own word for
    /// the ending as `terminal_reason`, the running total in US dollars as `cost` (none in another currency or when it is
    /// not a number), the live background work as `background`.
    #[test]
    fn a_turn_end_in_the_windows_shape() {
        let end = |reason: &str, detail: Option<&str>, cost: Value| {
            let mut e = json!({ "kind": "turn_end", "reason": reason, "is_error": reason != "completed", "model_turns": 3, "duration_ms": 50, "background_live": 2, "totals": { "tokens": { "input": 5, "output": 7 }, "cost": cost } });
            if let Some(d) = detail {
                e["detail"] = json!(d);
            }
            e
        };
        let usd = json!({ "amount": 0.25, "currency": "USD", "estimate": true });
        let r = ev(end("interrupted", Some("aborted_streaming"), usd.clone())).unwrap();
        assert_eq!(r, json!({ "kind": "result", "subtype": "error_during_execution", "is_error": true, "turns": 3, "cost": 0.25, "duration_ms": 50, "text": null, "errors": null, "background": 2, "terminal_reason": "aborted_streaming" }));
        assert_eq!(ev(end("completed", Some("completed"), usd.clone())).unwrap()["subtype"], "success");
        assert_eq!(ev(end("limit_budget", None, usd.clone())).unwrap()["subtype"], "error_max_budget_usd");
        assert_eq!(ev(end("limit_turns", None, usd.clone())).unwrap()["subtype"], "error_max_turns");
        assert_eq!(ev(end("refused", None, usd.clone())).unwrap()["subtype"], "refused", "a reason with no word of today's is its own name");
        assert!(ev(end("completed", None, json!({ "amount": 3, "currency": "EUR", "estimate": true }))).unwrap()["cost"].is_null());
        assert!(ev(end("completed", None, json!({ "amount": "lots", "currency": "USD" }))).unwrap()["cost"].is_null());
        let t = turn_end(&end("limit_budget", Some("budget_exhausted"), usd));
        assert_eq!((t.reason, t.turns, t.cost, t.background, t.tokens.output, t.detail.as_deref()), (TurnReason::LimitBudget, Some(3), Some(0.25), 2, 7, Some("budget_exhausted")));
        assert!(t.reason.is_limit() && !TurnReason::Error.is_limit());
    }

    /// MR.2, no behaviour change: the window gets a host code only when its catalogs say it, in both languages; a code
    /// of the registry it has no sentence for yet reaches it as the error it shows today, the runtime's words alone.
    #[test]
    fn the_window_gets_the_host_codes_it_says() {
        let locales = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("src").join("i18n").join("locales");
        let mut ours = WINDOW_HOST_CODES.to_vec();
        ours.sort_unstable();
        for lang in ["zh-CN", "en"] {
            let catalog: Value = serde_json::from_str(&std::fs::read_to_string(locales.join(format!("{lang}.json"))).unwrap()).unwrap();
            let mut said: Vec<&str> = catalog.as_object().unwrap().keys().map(String::as_str).filter(|k| k.starts_with("host.")).collect();
            said.sort_unstable();
            assert_eq!(said, ours, "{lang}");
        }
        assert!(WINDOW_HOST_CODES.iter().all(|c| msg::HOST_CODES.contains(c)));
        for code in msg::HOST_CODES {
            let shown = window_event(&json!({ "kind": "error", "code": code, "message": "WORDS" })).unwrap();
            let want = if WINDOW_HOST_CODES.contains(code) { json!({ "kind": "error", "message": "WORDS", "code": code }) } else { json!({ "kind": "error", "message": "WORDS" }) };
            assert_eq!(shown, want, "{code}");
            assert_eq!(window_code(host_code(&json!(code))), WINDOW_HOST_CODES.iter().copied().find(|c| c == code));
        }
    }

    /// The writer: one line, LF at the end only, U+2028 and U+2029 escaped (and read back as themselves); a message's
    /// field order is its type's.
    #[test]
    fn line_limit() {
        let ls = char::from_u32(0x2028).unwrap();
        let ps = char::from_u32(0x2029).unwrap();
        let text = format!("a{ls}b{ps}c\rd\ne");
        let l = line(&json!({ "type": "user_message", "text": text }));
        assert!(l.ends_with('\n') && l.matches('\n').count() == 1 && !l.contains(ls) && !l.contains(ps) && !l.contains('\r'));
        let back: Value = serde_json::from_str(l.trim_end()).unwrap();
        assert_eq!(back["text"], text);
        let r = reply("r-1", json!({ "verdict": "allow" }));
        assert_eq!(r, json!({ "type": "reply", "id": "r-1", "verdict": "allow" }));
        assert_eq!(LINE_MAX, 16 * 1024 * 1024);
    }

    /// The protocol's JSON Schema (crates/ade-core/protocol/host-v2.schema.json), checked with the subset it uses:
    /// a local `$ref`, type, properties, required, enum, const, items, oneOf, anyOf, minimum, additionalProperties.
    fn fits(root: &Value, schema: &Value, v: &Value, at: &str) -> Result<(), String> {
        if let Some(r) = schema["$ref"].as_str() {
            let name = r.strip_prefix("#/$defs/").expect("a local ref");
            return fits(root, &root["$defs"][name], v, at);
        }
        if let Some(t) = schema.get("type") {
            let types: Vec<&str> = t.as_array().map_or_else(|| vec![t.as_str().unwrap()], |a| a.iter().filter_map(Value::as_str).collect());
            let is = |ty: &str| match ty {
                "object" => v.is_object(),
                "array" => v.is_array(),
                "string" => v.is_string(),
                "integer" => v.is_u64() || v.is_i64(),
                "number" => v.is_number(),
                "boolean" => v.is_boolean(),
                "null" => v.is_null(),
                other => panic!("type {other}"),
            };
            if !types.iter().any(|ty| is(ty)) {
                return Err(format!("{at}: not {types:?}: {v}"));
            }
        }
        if let Some(c) = schema.get("const") {
            if v != c {
                return Err(format!("{at}: not {c}: {v}"));
            }
        }
        if let Some(e) = schema["enum"].as_array() {
            if !e.contains(v) {
                return Err(format!("{at}: not one of {e:?}: {v}"));
            }
        }
        if let (Some(min), Some(n)) = (schema["minimum"].as_f64(), v.as_f64()) {
            if n < min {
                return Err(format!("{at}: below {min}"));
            }
        }
        if let Some(o) = v.as_object() {
            for k in schema["required"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                if !o.contains_key(k) {
                    return Err(format!("{at}: no {k}"));
                }
            }
            for (k, x) in o {
                let here = format!("{at}.{k}");
                match schema["properties"].get(k) {
                    Some(p) => fits(root, p, x, &here)?,
                    None if schema.get("additionalProperties").is_some_and(Value::is_object) => fits(root, &schema["additionalProperties"], x, &here)?,
                    None => {}
                }
            }
        }
        if let (Some(items), Some(a)) = (schema.get("items"), v.as_array()) {
            for (i, x) in a.iter().enumerate() {
                fits(root, items, x, &format!("{at}[{i}]"))?;
            }
        }
        if let Some(any) = schema["anyOf"].as_array() {
            if !any.iter().any(|s| fits(root, s, v, at).is_ok()) {
                return Err(format!("{at}: none of anyOf: {v}"));
            }
        }
        if let Some(one) = schema["oneOf"].as_array() {
            let n = one.iter().filter(|s| fits(root, s, v, at).is_ok()).count();
            if n != 1 {
                let why: Vec<String> = one.iter().filter_map(|s| fits(root, s, v, at).err()).collect();
                return Err(format!("{at}: {n} of oneOf ({why:?})"));
            }
        }
        Ok(())
    }

    fn schema() -> Value {
        serde_json::from_str(include_str!("../protocol/host-v2.schema.json")).expect("the schema is JSON")
    }

    /// The core's side of the protocol fits its schema (§3.4, §3.6): a stage task's `init` carrying every app tool the
    /// core has, the probe's, a user message, every command op the core sends, a stop, and every reply the core writes.
    /// A message that breaks it does not fit (the check checks).
    #[test]
    fn the_cores_messages_fit_the_schema() {
        let root = schema();
        let core = |v: &Value| fits(&root, &root["$defs"]["CoreMessage"], v, "$");
        let checks = vec![crate::manifest::Check { id: "unit".into(), name: "unit".into(), command: "npm test".into(), timeout_s: 60 }];
        let roles = vec![("implementer".to_string(), "Implementer".to_string())];
        let caps = crate::pipeline::submit_caps();
        // Every app tool the core has, each once: a plain task's, and each stage kind's inputs and submit tool (no task
        // gets them all; the schema is checked for each).
        let plain = crate::prompt::ToolsIn { can_propose: true, can_plan: true, checks: &checks, roles: &roles, stage: None, caps: &caps, questions: true };
        let mut tools = crate::prompt::app_tools(&plain);
        for kind in crate::pipeline::StageKind::ALL {
            for a in crate::prompt::app_tools(&crate::prompt::ToolsIn { stage: Some(kind), ..plain }) {
                if !tools.iter().any(|t| t.id == a.id) {
                    tools.push(a);
                }
            }
        }
        assert_eq!(tools.len(), 13, "ask_user too (MR.7), report_blocked and report_open (step 6 M6.2)");
        assert!(["report_blocked", "report_open"].iter().all(|id| tools.iter().any(|t| t.id == *id)));
        let init = Init {
            message: INIT,
            protocol: PROTOCOL,
            mode: MODE_TASK,
            task: TaskRef {
                id: "t1".into(), project: Some("pj-1".into()), role: Some(RoleRef { id: "reviewer".into(), name: "Reviewer".into() }),
                stage: Some(StageRef { run: "r-1".into(), attempt: 2, kind: crate::pipeline::StageKind::Review, round: 1, max_rounds: 2, inputs: 1 }),
            },
            runtime: RuntimeRef {
                id: "claude-code".into(), exe: PathBuf::from(r"C:\bin\claude.exe"), version: "2.1.353".into(), runner: None,
                launch: Launch { args: vec!["--x".into()], env: BTreeMap::from([("K".into(), "v".into())]) },
                // An acp entry's sections (MR.8), as the core relays them.
                mapping: Some(json!({ "models": { "gateway": { "option": { "category": "model" }, "value": "anthropic/{model}" } }, "controls": {}, "config": { "env": "X_CONFIG" } })),
                isolation: Isolation::default(), state_dir: PathBuf::from(r"C:\data\tasks\t1\claude-config"),
            },
            cwd: PathBuf::from(r"C:\w"),
            auth: Auth::Gateway { base_url: "http://127.0.0.1:1".into(), token: "ade_x".into(), format: "anthropic".into(), provider: ProviderRef { id: "anthropic".into(), name: "Anthropic".into(), third_party: false } },
            restrictions: Restrictions::default(),
            proxy: Proxy { url: "http://ade:x@127.0.0.1:1".into(), no_proxy: NO_PROXY.iter().map(|s| s.to_string()).collect() },
            model: ModelRef { id: "claude-opus-5-5".into(), secondary: Some("claude-haiku-5-5".into()), context_window: Some(200_000), reasoning: true, efforts: vec![controls::Effort::Low, controls::Effort::Max], fast: true },
            prompt: Prompt { id: "m-1".into(), text: "do it".into() },
            system_append: "text".into(),
            app_tools: tools,
            controls: InitControls { effort: Some(controls::Effort::High), max_effort: None, thinking: controls::Thinking::Adaptive, fast: false, workflows: Workflows { on: false, max_agents: 2 }, background: false },
            limits: Limits { max_turns: Some(30), max_spend_usd: None },
            web: false,
            env: BTreeMap::from([("GIT_CONFIG_COUNT".into(), "1".into())]),
            settle: Some(Settle { timeout_s: 90 }),
            line_max: LINE_MAX,
        };
        let as_value = |i: &Init| serde_json::from_str::<Value>(line(i).trim_end()).unwrap();
        core(&as_value(&init)).unwrap();
        let probe = Init { mode: MODE_PROBE, task: TaskRef { id: "probe-1".into(), project: None, role: None, stage: None }, app_tools: vec![], settle: None, ..init.clone() };
        assert!(!as_value(&probe).as_object().unwrap().contains_key("settle"), "no init.settle where the core decides no stop");
        core(&as_value(&probe)).unwrap();
        for m in [
            user_message("m-2", "go on"),
            stop(),
            command("c-1", json!({ "op": "set_effort", "effort": null })),
            command("c-1-2", json!({ "op": "set_fast", "fast": false })),
            command("c-2", json!({ "op": "set_model", "model": "claude-sonnet-5-5" })),
            command("c-3", json!({ "op": "set_workflows", "workflows": { "on": false, "stop": ["w1"] } })),
            command("c-4", json!({ "op": "stop_background", "background_id": "b1" })),
            command("c-5", json!({ "op": "interrupt" })),
            command("c-6", json!({ "op": "context" })),
            reply("r-1", json!({ "verdict": "allow" })),
            reply("r-2", json!({ "verdict": "deny", "message": "no" })),
            reply("r-3", json!({ "verdict": "defer" })),
            reply("r-4", json!({ "verdict": "allow", "answer": { "answers": [{ "id": "0", "labels": ["B"], "notes": "n" }] } })),
            reply("r-5", json!({ "ok": false, "text": "unknown method x" })),
            reply("r-6", json!({ "continue": false })),
            reply("r-6-2", json!({ "continue": true, "message": "Secure ADE did not accept this stop (1 of 2). It found:" })),
            reply("r-7", json!({})),
            reply("r-8", json!({ "error": { "code": REQUEST_UNKNOWN } })),
        ] {
            core(&m).unwrap_or_else(|e| panic!("{m}: {e}"));
        }
        // The check checks: a broken init, a command of no op, a verdict of none.
        let mut broken = as_value(&init);
        broken.as_object_mut().unwrap().remove("runtime");
        assert!(core(&broken).is_err());
        assert!(core(&command("c-9", json!({ "op": "explode" }))).is_err());
        assert!(core(&reply("r-9", json!({ "verdict": "maybe" }))).is_err());
        assert!(core(&json!({ "type": "permission_response", "id": "x", "allow": true })).is_err(), "v1 is gone");
    }

    /// A usage event read for the meter: its response, model, agent, tokens in §3.5's units and fast mode.
    #[test]
    fn usage_for_the_meter() {
        let u = response_usage(&json!({ "kind": "usage", "response_id": "msg_1", "model": "m", "agent": { "id": "a1" }, "tokens": { "input": 1, "output": 2, "cache_read": 3, "cache_write": 4, "cache_write_1h": 1 }, "final": false, "fast": true })).unwrap();
        assert_eq!(u, ResponseUsage { id: "msg_1".into(), model: Some("m".into()), agent: Some("a1".into()), usage: Usage { input: 1, output: 2, cache_read: 3, cache_write: 4, cache_write_1h: 1, reasoning: 0  }, fast: true, cost: None, fin: false  });
        assert_eq!(response_usage(&json!({ "kind": "usage", "tokens": {} })), None, "no response id");
        assert_eq!(response_usage(&json!({ "response_id": "r", "tokens": { "input": -1 } })).unwrap().usage, Usage::default());
    }
}
