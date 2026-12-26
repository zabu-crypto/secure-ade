//! Text for people leaves the core as a code and named arguments; the window owns the sentences
//! (docs/i18n-spec.md §3.1, docs/controls-spec.md §3.6 T4). Nothing here knows a language.
//!
//! The registry of codes and their arguments is `crates/ade-core/messages.json`. Debug and test
//! builds check every message made against it (`Msg::new`, `Msg::with`); a release build carries
//! no table. Existing sentences of the core are not converted here: that is step 6's work.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// One argument: data, never a sentence written by the core.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Arg {
    Int(i64),
    Num(f64),
    Str(String),
    List(Vec<String>),
    Msg(Box<Msg>),
    Msgs(Vec<Msg>),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Msg {
    pub code: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub args: BTreeMap<String, Arg>,
}

pub type Res<T> = Result<T, Msg>;

/// The adapter's code for a model request that failed (an `error` event: the runtime's own message, its
/// words in `message`).
pub const HOST_API_ERROR: &str = "host.api_error";

/// An adapter refuses an `init` of another protocol major (docs/runtime-spec.md §3.2).
pub const HOST_PROTOCOL_MAJOR: &str = "host.protocol_major";

/// The codes an agent adapter may send (a `fatal`'s or an `error` event's `code`, docs/host-protocol-v2.md), the
/// `host` section of the registry.
pub const HOST_CODES: &[&str] = &["host.settings_rejected", "host.bad_config", HOST_API_ERROR, HOST_PROTOCOL_MAJOR, "host.runtime_failed", "host.runtime_error", "host.restriction_failed"];

impl Msg {
    /// Outside this file, call `msg!` instead.
    pub fn new(code: &'static str) -> Msg {
        #[cfg(any(test, debug_assertions))]
        registry::check_code(code);
        Msg { code: code.to_string(), args: BTreeMap::new() }
    }

    /// Adds an argument; outside `msg!` only for an argument the registry marks optional.
    pub fn with(mut self, name: &'static str, v: impl Into<Arg>) -> Msg {
        #[cfg(any(test, debug_assertions))]
        registry::check_arg(&self.code, name);
        self.args.insert(name.to_string(), v.into());
        self
    }

    pub fn is(&self, code: &str) -> bool {
        self.code == code
    }

    pub fn str_arg(&self, name: &str) -> Option<&str> {
        match self.args.get(name) {
            Some(Arg::Str(s)) => Some(s),
            _ => None,
        }
    }
}

/// The language-free rendering: `code`, or `code {"name":value,…}` (keys sorted). For the three
/// channels that still carry strings (a policy reason, a refusal of `create_task`, a gateway
/// refusal): the window reads this form back (`src/i18n/core.ts` `parseCoreText`).
impl std::fmt::Display for Msg {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.args.is_empty() {
            return f.write_str(&self.code);
        }
        let args = serde_json::to_string(&self.args).map_err(|_| std::fmt::Error)?;
        write!(f, "{} {args}", self.code)
    }
}

impl std::error::Error for Msg {}

impl From<&str> for Arg {
    fn from(v: &str) -> Arg {
        Arg::Str(v.to_string())
    }
}
impl From<String> for Arg {
    fn from(v: String) -> Arg {
        Arg::Str(v)
    }
}
impl From<&String> for Arg {
    fn from(v: &String) -> Arg {
        Arg::Str(v.clone())
    }
}
impl From<f64> for Arg {
    fn from(v: f64) -> Arg {
        Arg::Num(v)
    }
}
impl From<Vec<String>> for Arg {
    fn from(v: Vec<String>) -> Arg {
        Arg::List(v)
    }
}
impl From<Msg> for Arg {
    fn from(v: Msg) -> Arg {
        Arg::Msg(Box::new(v))
    }
}
impl From<Vec<Msg>> for Arg {
    fn from(v: Vec<Msg>) -> Arg {
        Arg::Msgs(v)
    }
}
macro_rules! int_arg {
    ($($t:ty),*) => { $(impl From<$t> for Arg { fn from(v: $t) -> Arg { Arg::Int(i64::try_from(v).unwrap_or(i64::MAX)) } })* };
}
int_arg!(i32, i64, u8, u16, u32, u64, usize);

/// A message: the code as a string literal, then `name = value` for each argument.
#[macro_export]
macro_rules! msg {
    ($code:literal) => { $crate::msg::Msg::new($code) };
    ($code:literal, $($k:ident = $v:expr),+ $(,)?) => { $crate::msg::Msg::new($code)$(.with(stringify!($k), $v))+ };
}

/// The registry, read in debug and test builds only.
#[cfg(any(test, debug_assertions))]
pub(crate) mod registry {
    use serde_json::Value;
    use std::sync::OnceLock;

    pub const SOURCE: &str = include_str!("../messages.json");

    pub fn table() -> &'static Value {
        static T: OnceLock<Value> = OnceLock::new();
        T.get_or_init(|| serde_json::from_str(SOURCE).expect("crates/ade-core/messages.json is JSON"))
    }

    /// The registry's entry of a code, in `core` or `host`.
    pub fn entry(code: &str) -> Option<&'static Value> {
        let t = table();
        t["core"].get(code).or_else(|| t["host"].get(code))
    }

    pub fn check_code(code: &str) {
        assert!(entry(code).is_some(), "message code {code} is not in crates/ade-core/messages.json");
    }

    pub fn check_arg(code: &str, name: &str) {
        let known = entry(code).and_then(|e| e["args"].get(name)).is_some();
        assert!(known, "{code} has no argument {name} in crates/ade-core/messages.json");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    /// Every `msg!` call in the crate names a code of the registry and only its arguments, and
    /// gives every argument the registry does not mark optional.
    #[test]
    fn every_call_matches_the_registry() {
        let src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut files = vec![];
        let mut dirs = vec![src];
        while let Some(d) = dirs.pop() {
            for e in std::fs::read_dir(&d).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    dirs.push(p);
                } else if p.extension().is_some_and(|x| x == "rs") {
                    files.push(p);
                }
            }
        }
        let mut calls = 0;
        for f in files {
            let text = std::fs::read_to_string(&f).unwrap();
            let mut rest = text.as_str();
            while let Some(at) = rest.find("msg!(\"") {
                let call = &rest[at + 6..];
                let code_end = call.find('"').unwrap();
                let code = &call[..code_end];
                // The arguments up to the call's closing parenthesis, at depth zero.
                let mut depth = 1;
                let mut end = code_end;
                for (i, c) in call[code_end..].char_indices() {
                    match c {
                        '(' | '[' | '{' => depth += 1,
                        ')' | ']' | '}' => {
                            depth -= 1;
                            if depth == 0 {
                                end = code_end + i;
                                break;
                            }
                        }
                        _ => {}
                    }
                }
                let args_text = &call[code_end + 1..end];
                let names: Vec<&str> = split_top(args_text).into_iter().filter_map(|a| a.split_once('=').map(|(k, _)| k.trim())).filter(|k| !k.is_empty()).collect();
                let entry = registry::entry(code).unwrap_or_else(|| panic!("{}: msg!(\"{code}\") is not in the registry", f.display()));
                let spec = entry["args"].as_object().cloned().unwrap_or_default();
                for n in &names {
                    assert!(spec.contains_key(*n), "{}: {code} has no argument {n}", f.display());
                }
                for (k, kind) in &spec {
                    let optional = kind.as_str().is_some_and(|s| s.ends_with('?'));
                    assert!(optional || names.contains(&k.as_str()), "{}: msg!(\"{code}\") leaves out its argument {k}", f.display());
                }
                calls += 1;
                rest = &call[end..];
            }
        }
        assert!(calls >= 5, "found {calls} calls");
    }

    /// Splits a macro's argument text at the commas that are not inside brackets or strings.
    fn split_top(s: &str) -> Vec<&str> {
        let (mut out, mut depth, mut start, mut quoted) = (vec![], 0i32, 0, false);
        for (i, c) in s.char_indices() {
            match c {
                '"' => quoted = !quoted,
                '(' | '[' | '{' if !quoted => depth += 1,
                ')' | ']' | '}' if !quoted => depth -= 1,
                ',' if depth == 0 && !quoted => {
                    out.push(&s[start..i]);
                    start = i + 1;
                }
                _ => {}
            }
        }
        out.push(&s[start..]);
        out
    }

    #[test]
    fn the_registry_is_well_formed_and_names_the_host_codes() {
        let t = registry::table();
        let kinds = ["str", "int", "num", "list", "msg", "msgs", "id"];
        for section in ["core", "host"] {
            for (code, e) in t[section].as_object().unwrap() {
                assert!(code.split('.').count() >= 2 && code.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'_'), "{code}");
                for (name, kind) in e["args"].as_object().into_iter().flatten() {
                    let k = kind.as_str().unwrap().trim_end_matches('?');
                    assert!(kinds.contains(&k), "{code}.{name}: {kind}");
                    assert!(t["samples"].get(name).is_some(), "{code}.{name} has a sample");
                    // A list's sample is a list (R13: `runtime.version_untested`'s `tested`), as the core sends it.
                    assert!(k != "list" || t["samples"][name].is_array(), "{code}.{name}: a list's sample is a list");
                }
            }
        }
        let host: Vec<&str> = t["host"].as_object().unwrap().keys().map(String::as_str).collect();
        let mut listed = HOST_CODES.to_vec();
        listed.sort();
        let mut host_sorted = host.clone();
        host_sorted.sort();
        assert_eq!(listed, host_sorted, "HOST_CODES is the registry's host section");
    }

    #[test]
    fn args_round_trip_and_display_is_language_free() {
        let m = crate::msg!("task.notice.budget_usd", spent = 1.84, cap = 2.0);
        let json = serde_json::to_value(&m).unwrap();
        assert_eq!(json, serde_json::json!({ "code": "task.notice.budget_usd", "args": { "cap": 2.0, "spent": 1.84 } }));
        let back: Msg = serde_json::from_value(json).unwrap();
        assert_eq!(back, m);
        assert_eq!(m.to_string(), r#"task.notice.budget_usd {"cap":2.0,"spent":1.84}"#);
        let plain = crate::msg!("task.ctl.launch_only");
        assert_eq!(plain.to_string(), "task.ctl.launch_only");
        assert_eq!(serde_json::to_value(&plain).unwrap(), serde_json::json!({ "code": "task.ctl.launch_only" }), "no empty args");
        let role = crate::msg!("task.ctl.fast_role", role = "reviewer");
        assert_eq!(role.str_arg("role"), Some("reviewer"));
        assert!(role.is("task.ctl.fast_role"));
        let n = crate::msg!("policy.ask.workflow", max_agents = 3u8);
        assert_eq!(n.args["max_agents"], Arg::Int(3));
        // The display form is what the window parses back: a code, a space, a JSON object.
        let shown = n.to_string();
        let (code, args) = shown.split_once(' ').unwrap();
        assert_eq!(code, "policy.ask.workflow");
        assert_eq!(serde_json::from_str::<Value>(args).unwrap(), serde_json::json!({ "max_agents": 3 }));
    }

    #[test]
    #[should_panic(expected = "not in crates/ade-core/messages.json")]
    fn an_unknown_code_is_caught_in_debug_builds() {
        Msg::new("no.such.code");
    }
}
