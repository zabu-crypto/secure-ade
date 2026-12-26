//! Model providers. Claude Code always speaks the Anthropic Messages API to the local gateway;
//! the gateway forwards to the task's provider either as-is (`Protocol::Anthropic`, for
//! Anthropic and the many providers with an Anthropic-compatible endpoint) or translated to
//! OpenAI Chat Completions (`Protocol::Openai`, see `openai.rs`).
//!
//! The provider list (no secrets) lives in `providers.json`; each provider's key is a separate
//! DPAPI secret. Keys only ever reach the gateway.

use crate::controls::{fit_effort, CapsSource, Effort, ModelCaps, Price, Thinking};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::net::{IpAddr, ToSocketAddrs};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Protocol {
    Anthropic,
    Openai,
}

/// How the real key is presented upstream.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Auth {
    XApiKey,
    Bearer,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub protocol: Protocol,
    /// e.g. `https://api.deepseek.com/anthropic` (Claude Code's `/v1/messages` is appended) or
    /// `https://api.openai.com/v1` (`/chat/completions` is appended).
    pub base_url: String,
    pub auth: Auth,
    /// Suggested model ids; the first is the default.
    #[serde(default)]
    pub models: Vec<String>,
    /// Model for the runtime's background work (titles, summaries; `init.model.secondary`); defaults to the task model.
    #[serde(default)]
    pub fast_model: Option<String>,
    /// Loopback / private-network provider (Ollama, LM Studio, an intranet gateway):
    /// plain http and non-public addresses are allowed, a key is optional.
    #[serde(default)]
    pub local: bool,
    /// OpenAI protocol: send `max_completion_tokens` instead of `max_tokens` (OpenAI's newer models require it).
    #[serde(default)]
    pub max_completion_tokens: bool,
    /// What this service's models can be asked for, and what they cost. Not read for "anthropic":
    /// its models are in the model table.
    #[serde(default)]
    pub wire: WireOpts,
}

pub const ANTHROPIC: &str = "anthropic";

/// The key of `WireOpts.effort_levels` and `WireOpts.prices` that holds for every model without
/// an entry of its own.
pub const ANY_MODEL: &str = "*";
/// Entries of `WireOpts.effort_levels`, and of `WireOpts.prices`.
pub const WIRE_MAX_ENTRIES: usize = 64;
/// The range of `WireOpts.context_window`, in tokens.
pub const CONTEXT_WINDOW_MIN: u32 = 8_000;
pub const CONTEXT_WINDOW_MAX: u32 = 2_000_000;
/// The effort levels of an Anthropic-format third party that lists none: `high`, what these
/// services receive from Claude Code when it is given no effort (docs/controls-spec.md P13).
pub const ANTHROPIC_3P_LEVELS: &[Effort] = &[Effort::High];
/// The effort Claude Code sends for a model name it does not know (P10): a third party's default.
pub const UNKNOWN_MODEL_EFFORT: Effort = Effort::High;

/// A third-party service's capabilities and prices (docs/controls-spec.md §2.2). Untouched, a
/// service is treated as before this step: effort `high` for the Anthropic format and none for the
/// OpenAI format, thinking forwarded, no window, no ultracode, no prices.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct WireOpts {
    /// Effort levels the service accepts, by model id; `ANY_MODEL` is for every model without its
    /// own entry. An empty list: no effort is sent. For the OpenAI format the task's effort is sent
    /// as `reasoning_effort`, fitted into these levels.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub effort_levels: BTreeMap<String, Vec<Effort>>,
    /// Anthropic format: the service takes the `thinking` field. None: yes. Some(false): tasks on it
    /// run with thinking off, so Claude Code sends no such field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thinking: Option<bool>,
    /// Tokens. Claude Code is told the window of tasks on this service (CLAUDE_CODE_MAX_CONTEXT_TOKENS).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u32>,
    /// Tasks on this service may start with ultracode.
    #[serde(default)]
    pub ultracode: bool,
    /// Prices by model id; `ANY_MODEL` is for every model without its own entry.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub prices: BTreeMap<String, Price>,
}

impl WireOpts {
    /// The first field that is not valid, as the window names it.
    fn invalid_field(&self) -> Option<&'static str> {
        let key_ok = |k: &String| k == ANY_MODEL || valid_model(k);
        let levels_ok = |l: &Vec<Effort>| l.windows(2).all(|w| w[0] < w[1]);
        if self.effort_levels.len() > WIRE_MAX_ENTRIES || !self.effort_levels.iter().all(|(k, l)| key_ok(k) && levels_ok(l)) {
            return Some("effort_levels");
        }
        if self.context_window.is_some_and(|w| !(CONTEXT_WINDOW_MIN..=CONTEXT_WINDOW_MAX).contains(&w)) {
            return Some("context_window");
        }
        if self.prices.len() > WIRE_MAX_ENTRIES || !self.prices.iter().all(|(k, p)| key_ok(k) && p.valid()) {
            return Some("prices");
        }
        None
    }
}

/// How the gateway reaches a provider, as the controls see it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RouteClass {
    /// The built-in provider "anthropic".
    First,
    /// Any other provider of the Anthropic format.
    Anthropic3p,
    /// The OpenAI format.
    Openai,
}

pub fn route_class(p: &Provider) -> RouteClass {
    match (p.id == ANTHROPIC, p.protocol) {
        (true, _) => RouteClass::First,
        (false, Protocol::Anthropic) => RouteClass::Anthropic3p,
        (false, Protocol::Openai) => RouteClass::Openai,
    }
}

/// "kimi-k3[1m]" is "kimi-k3": Claude Code drops a bracketed suffix on the wire (B5).
pub fn norm_model(m: &str) -> &str {
    match m.find('[') {
        Some(i) if m.ends_with(']') => &m[..i],
        _ => m,
    }
}

/// The effort levels a task on `model` may be given (docs/controls-spec.md §2.3): the model
/// table's for the built-in provider (all five for a model it does not have); for a third party
/// its own list for the model, else its `ANY_MODEL` list, else the protocol's default.
pub fn effort_levels(p: &Provider, model: &str, table: &ModelTable) -> Vec<Effort> {
    let m = norm_model(model);
    match route_class(p) {
        RouteClass::First => table.row(m).map_or_else(|| Effort::ALL.to_vec(), |r| r.efforts.clone()),
        class => p.wire.effort_levels.get(m).or_else(|| p.wire.effort_levels.get(ANY_MODEL)).cloned().unwrap_or_else(|| match class {
            RouteClass::Anthropic3p => ANTHROPIC_3P_LEVELS.to_vec(),
            _ => vec![],
        }),
    }
}

/// What `model` costs on `p`: the model table's price for the built-in provider, else the
/// provider's own price for the model or its `ANY_MODEL` price.
pub fn price_of(p: &Provider, model: &str, table: &ModelTable) -> Option<Price> {
    let m = norm_model(model);
    match route_class(p) {
        RouteClass::First => table.row(m).and_then(|r| r.price),
        _ => p.wire.prices.get(m).or_else(|| p.wire.prices.get(ANY_MODEL)).copied(),
    }
}

/// What a task on `model` can be asked for (docs/controls-spec.md §2.3).
pub fn model_caps(p: &Provider, model: &str, table: &ModelTable) -> ModelCaps {
    let m = norm_model(model);
    let class = route_class(p);
    if class == RouteClass::First {
        return match table.row(m) {
            Some(r) => ModelCaps {
                model: model.to_string(),
                efforts: r.efforts.clone(),
                default_effort: r.default_effort,
                thinking: r.thinking.clone(),
                fast: r.fast,
                ultracode: r.ultracode,
                context_window: None,
                price: r.price,
                source: CapsSource::Table,
            },
            // Claude Code decides what such a model takes; it is offered every level.
            None => ModelCaps { efforts: Effort::ALL.to_vec(), ..ModelCaps::unknown(model) },
        };
    }
    let efforts = effort_levels(p, m, table);
    ModelCaps {
        model: model.to_string(),
        default_effort: fit_effort(UNKNOWN_MODEL_EFFORT, None, &efforts),
        efforts,
        thinking: match class {
            RouteClass::Openai => vec![],
            _ if p.wire.thinking == Some(false) => vec![Thinking::Off],
            _ => vec![Thinking::Adaptive, Thinking::Off],
        },
        fast: false,
        ultracode: p.wire.ultracode,
        context_window: p.wire.context_window,
        price: price_of(p, m, table),
        source: CapsSource::Provider,
    }
}

/// The file in the data folder whose rows are laid over the built-in model table.
pub const MODEL_TABLE_FILE: &str = "model-table.json";
/// Rows of the model table, override included.
pub const MODEL_TABLE_MAX_ROWS: usize = 64;
/// The range of the model table's fast price factor.
pub const FAST_FACTOR_MIN: f64 = 1.0;
pub const FAST_FACTOR_MAX: f64 = 10.0;

/// One first-party model: what it can be asked for and what it costs. Data, not code.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct ModelRow {
    pub id: String,
    pub efforts: Vec<Effort>,
    /// What Claude Code sends when it is given no effort.
    #[serde(default)]
    pub default_effort: Option<Effort>,
    #[serde(default)]
    pub thinking: Vec<Thinking>,
    /// The model supports fast mode, and ultracode: what the model supports. Whether a task is offered them also needs its
    /// runtime's `fast` and `workflows` capabilities (docs/runtime-spec.md §2.4, §10.1 item 7; controls.rs `resolve`).
    #[serde(default)]
    pub fast: bool,
    #[serde(default)]
    pub ultracode: bool,
    /// The model a runtime's background work uses (the provider's `fast_model`): the adapter gets it as
    /// `init.model.secondary` (docs/runtime-spec.md §3.4, §10.1 item 7). One row.
    #[serde(default)]
    pub background: bool,
    #[serde(default)]
    pub price: Option<Price>,
}

/// The first-party model table: `crates/ade-core/model-table.json`, compiled in, with the data
/// folder's `MODEL_TABLE_FILE` laid over it.
#[derive(Debug, Clone, PartialEq)]
pub struct ModelTable {
    pub rows: Vec<ModelRow>,
    /// What a fast-mode response costs, as a multiple of the standard price.
    pub fast_price_factor: f64,
    /// Where the figures come from, as the file says.
    pub source: String,
}

/// The version of the model table's file format.
pub const MODEL_TABLE_VERSION: u32 = 1;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TableFile {
    version: u32,
    #[serde(default)]
    source: Option<String>,
    #[serde(default)]
    fast_price_factor: Option<f64>,
    models: Vec<ModelRow>,
}

impl ModelTable {
    pub fn builtin() -> ModelTable {
        ModelTable { rows: vec![], fast_price_factor: FAST_FACTOR_MIN, source: String::new() }
            .overlay(include_bytes!("../model-table.json"))
            .expect("the built-in model table is valid")
    }

    /// The built-in table with the data folder's `MODEL_TABLE_FILE` laid over it, and why the file
    /// was not used when it was there and not used. A row there replaces the built-in row of the
    /// same id or is added after them; an override row with `background` takes that mark.
    pub fn load(data_dir: &Path) -> (ModelTable, Option<String>) {
        let base = ModelTable::builtin();
        let bytes = match std::fs::read(data_dir.join(MODEL_TABLE_FILE)) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return (base, None),
            Err(e) => return (base, Some(e.to_string())),
        };
        match base.overlay(&bytes) {
            Ok(t) => (t, None),
            Err(e) => (base, Some(e)),
        }
    }

    fn overlay(&self, bytes: &[u8]) -> Result<ModelTable, String> {
        let f: TableFile = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
        if f.version != MODEL_TABLE_VERSION {
            return Err(format!("version {} is not {MODEL_TABLE_VERSION}", f.version));
        }
        let mut t = self.clone();
        if let Some(s) = f.source {
            t.source = s;
        }
        if let Some(x) = f.fast_price_factor {
            t.fast_price_factor = x;
        }
        for row in f.models {
            if row.background {
                t.rows.iter_mut().for_each(|r| r.background = false);
            }
            match t.rows.iter_mut().find(|r| r.id == row.id) {
                Some(r) => *r = row,
                None => t.rows.push(row),
            }
        }
        t.check()?;
        Ok(t)
    }

    /// The rules of docs/controls-spec.md §2.3. The error names what is wrong, for the audit.
    fn check(&self) -> Result<(), String> {
        if !(FAST_FACTOR_MIN..=FAST_FACTOR_MAX).contains(&self.fast_price_factor) {
            return Err(format!("fast_price_factor {} is outside {FAST_FACTOR_MIN}..={FAST_FACTOR_MAX}", self.fast_price_factor));
        }
        if self.rows.is_empty() || self.rows.len() > MODEL_TABLE_MAX_ROWS {
            return Err(format!("{} rows; 1..={MODEL_TABLE_MAX_ROWS} are allowed", self.rows.len()));
        }
        for r in &self.rows {
            let bad = if !valid_model(&r.id) || norm_model(&r.id) != r.id {
                Some("id")
            } else if r.efforts.is_empty() || !r.efforts.windows(2).all(|w| w[0] < w[1]) {
                Some("efforts")
            } else if r.default_effort.is_some_and(|d| !r.efforts.contains(&d)) {
                Some("default_effort")
            } else if r.price.is_some_and(|p| !p.valid()) {
                Some("price")
            } else {
                None
            };
            if let Some(field) = bad {
                return Err(format!("row {}: {field}", r.id.chars().take(80).collect::<String>()));
            }
        }
        let background = self.rows.iter().filter(|r| r.background).count();
        if background != 1 {
            return Err(format!("{background} background rows; exactly one is needed"));
        }
        Ok(())
    }

    pub fn row(&self, model: &str) -> Option<&ModelRow> {
        let m = norm_model(model);
        self.rows.iter().find(|r| r.id == m)
    }

    /// The model a task gets when nothing names one: the table's first row.
    pub fn default_model(&self) -> &str {
        &self.rows[0].id
    }

    /// The model of Claude Code's background work.
    pub fn background_model(&self) -> &str {
        &self.rows.iter().find(|r| r.background).expect("checked: one background row").id
    }
}

/// The built-in provider, with the model table's models.
pub fn anthropic(table: &ModelTable) -> Provider {
    Provider {
        id: ANTHROPIC.into(),
        name: "Anthropic".into(),
        protocol: Protocol::Anthropic,
        base_url: "https://api.anthropic.com".into(),
        auth: Auth::XApiKey,
        models: table.rows.iter().map(|r| r.id.clone()).collect(),
        fast_model: Some(table.background_model().to_string()),
        local: false,
        max_completion_tokens: false,
        wire: WireOpts::default(),
    }
}

/// Parsed, validated base URL.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Endpoint {
    pub tls: bool,
    pub host: String,
    pub port: u16,
    /// Path prefix without a trailing slash ("" or "/anthropic").
    pub path: String,
}

impl Endpoint {
    /// The host as a person names the service: with its port unless it is the scheme's own (a
    /// local service on 127.0.0.1:8080 is not 127.0.0.1, SM-8).
    pub fn shown(&self) -> String {
        if self.port == if self.tls { 443 } else { 80 } { self.host.clone() } else { format!("{}:{}", self.host, self.port) }
    }
}

pub fn is_loopback_host(host: &str) -> bool {
    host.eq_ignore_ascii_case("localhost") || host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

pub fn parse_base_url(url: &str, local: bool) -> Result<Endpoint, String> {
    let url = url.trim();
    let (tls, rest) = if let Some(r) = url.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = url.strip_prefix("http://") {
        (false, r)
    } else {
        return Err("地址要以 https:// 开头".into());
    };
    if rest.contains(['?', '#', '@', ' ', '\\']) || rest.chars().any(|c| c.is_control()) {
        return Err("地址里不能有查询参数、账号或空格".into());
    }
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], rest[i..].trim_end_matches('/').to_string()),
        None => (rest, String::new()),
    };
    if path.split('/').any(|seg| seg == ".." || seg == ".") {
        return Err("地址路径无效".into());
    }
    let (host, port) = if let Some(v6) = authority.strip_prefix('[') {
        let (h, after) = v6.split_once(']').ok_or("地址无效")?;
        let port = match after.strip_prefix(':') { Some(p) => p.parse().map_err(|_| "端口无效")?, None if after.is_empty() => if tls { 443 } else { 80 }, None => return Err("地址无效".into()) };
        (h.to_string(), port)
    } else {
        match authority.rsplit_once(':') {
            Some((h, p)) => (h.to_string(), p.parse::<u16>().map_err(|_| "端口无效")?),
            None => (authority.to_string(), if tls { 443 } else { 80 }),
        }
    };
    let host = host.to_ascii_lowercase();
    if host.is_empty() || !host.chars().all(|c| c.is_ascii_alphanumeric() || ".-:".contains(c)) {
        return Err("主机名无效".into());
    }
    if !tls && !local {
        return Err("远程服务必须用 https://；本机或内网服务请勾选“本地 / 内网”".into());
    }
    if !local && is_loopback_host(&host) {
        return Err("这是本机地址，请勾选“本地 / 内网”".into());
    }
    Ok(Endpoint { tls, host, port, path })
}

/// Resolves the endpoint for an outgoing connection. Remote providers must resolve to a public
/// address (so a hijacked or mistyped DNS name cannot point the real key at the local network).
pub fn resolve(ep: &Endpoint, local: bool) -> Result<std::net::SocketAddr, String> {
    let addrs: Vec<_> = (ep.host.as_str(), ep.port).to_socket_addrs().map_err(|e| format!("无法解析 {}：{e}", ep.host))?.collect();
    if local {
        return addrs.first().copied().ok_or_else(|| format!("无法解析 {}", ep.host));
    }
    addrs.into_iter().find(|a| crate::gateway::is_public(a.ip())).ok_or_else(|| format!("{} 解析到内网或本机地址；如果这是内网服务，请勾选“本地 / 内网”", ep.host))
}

fn valid_model(m: &str) -> bool {
    !m.is_empty() && m.len() <= 200 && m.chars().all(|c| c.is_ascii_alphanumeric() || "-._:/[]@+~".contains(c))
}

impl Provider {
    /// Where the key is sent: scheme, host and port, and whether non-public addresses are
    /// allowed (`local` lets the same name reach the local network). None: an invalid address.
    pub fn key_destination(&self) -> Option<(bool, String, u16, bool)> {
        self.endpoint().ok().map(|e| (e.tls, e.host, e.port, self.local))
    }

    /// The two send requests the same way: same endpoint (path included), protocol, key
    /// presentation and request shape. Names and model lists do not count.
    pub fn same_route(&self, other: &Provider) -> bool {
        self.protocol == other.protocol && self.auth == other.auth && self.local == other.local
            && self.max_completion_tokens == other.max_completion_tokens && self.endpoint().ok() == other.endpoint().ok()
    }

    pub fn endpoint(&self) -> Result<Endpoint, String> {
        parse_base_url(&self.base_url, self.local)
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.id.is_empty() || self.id.len() > 40 || !self.id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
            return Err("服务 id 无效".into());
        }
        let name = self.name.trim();
        if name.is_empty() || name.chars().count() > 40 {
            return Err("请填写名称（40 字以内）".into());
        }
        self.endpoint()?;
        for m in self.models.iter().chain(self.fast_model.iter()) {
            if !valid_model(m) {
                return Err(format!("模型名无效：{m}"));
            }
        }
        if let Some(field) = self.wire.invalid_field() {
            return Err(crate::msg!("provider.wire_invalid", field = field).to_string());
        }
        Ok(())
    }

    pub fn secret_name(&self) -> String {
        if self.id == ANTHROPIC { "anthropic-api-key".into() } else { format!("provider-{}", self.id) }
    }

    /// Key format check where the provider is known; others only get basic hygiene.
    pub fn check_key(&self, key: &str) -> Result<(), String> {
        if key.len() < 8 || key.len() > 400 || key.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err("key 格式不对".into());
        }
        if self.id == ANTHROPIC {
            if key.starts_with("sk-ant-admin") {
                return Err("这是管理员 key（Admin API key），权限过大，请改用普通 API key".into());
            }
            if !key.starts_with("sk-ant-") {
                return Err("格式不对：Anthropic API key 以 sk-ant- 开头".into());
            }
        }
        Ok(())
    }
}

pub fn valid_model_name(m: &str) -> bool {
    valid_model(m)
}

#[derive(Serialize, Deserialize, Default)]
struct File {
    providers: Vec<Provider>,
}

/// Loads the provider list; Anthropic, with the model table's models, is always present and first.
pub fn load(path: &Path, table: &ModelTable) -> Vec<Provider> {
    let mut list: Vec<Provider> = std::fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice::<File>(&b).ok())
        .map(|f| f.providers)
        .unwrap_or_default()
        .into_iter()
        .filter(|p| p.id != ANTHROPIC && p.validate().is_ok())
        .collect();
    list.insert(0, anthropic(table));
    list
}

pub fn save(path: &Path, list: &[Provider]) -> std::io::Result<()> {
    let f = File { providers: list.iter().filter(|p| p.id != ANTHROPIC).cloned().collect() };
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&f).unwrap_or_default())?;
    std::fs::rename(tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// SM-8: a service on another port than its scheme's is named with that port.
    #[test]
    fn a_service_is_named_with_its_port() {
        assert_eq!(parse_base_url("http://127.0.0.1:8080/v1", true).unwrap().shown(), "127.0.0.1:8080");
        assert_eq!(parse_base_url("https://api.example.com", false).unwrap().shown(), "api.example.com");
        assert_eq!(parse_base_url("https://api.example.com:8443", false).unwrap().shown(), "api.example.com:8443");
        assert_eq!(parse_base_url("http://localhost", true).unwrap().shown(), "localhost");
    }

    #[test]
    fn base_url_rules() {
        let ep = parse_base_url("https://api.deepseek.com/anthropic/", false).unwrap();
        assert_eq!(ep, Endpoint { tls: true, host: "api.deepseek.com".into(), port: 443, path: "/anthropic".into() });
        assert_eq!(parse_base_url("https://openrouter.ai/api", false).unwrap().path, "/api");
        assert_eq!(parse_base_url("http://localhost:11434", true).unwrap().port, 11434);
        assert!(parse_base_url("http://api.example.com/v1", false).is_err(), "remote http must be refused");
        assert!(parse_base_url("https://127.0.0.1:8080", false).is_err(), "loopback needs the local flag");
        assert!(parse_base_url("https://user:pw@api.example.com", false).is_err());
        assert!(parse_base_url("https://api.example.com/v1?x=1", false).is_err());
        assert!(parse_base_url("https://api.example.com/../x", false).is_err());
        assert!(parse_base_url("ftp://x", false).is_err());
        assert_eq!(parse_base_url("http://[::1]:1234/v1", true).unwrap().host, "::1");
    }

    #[test]
    fn keys_and_models() {
        let a = anthropic(&ModelTable::builtin());
        assert!(a.check_key("sk-ant-admin01-xxxxxxxxxxxx").is_err());
        assert!(a.check_key("sk-ant-api03-xxxxxxxxxxxx").is_ok());
        let mut p = a.clone();
        p.id = "deepseek".into();
        assert!(p.check_key("sk-0123456789abcdef").is_ok());
        assert!(p.check_key("has space").is_err());
        assert!(valid_model_name("anthropic/claude-sonnet-5") && valid_model_name("qwen3-coder:30b") && valid_model_name("kimi-k3[1m]") && valid_model_name("~anthropic/claude-opus-latest[1m]"));
        assert!(!valid_model_name("a b") && !valid_model_name("x;rm"));
    }

    fn third(protocol: Protocol) -> Provider {
        Provider {
            id: "kimi".into(), name: "Kimi".into(), protocol, base_url: "https://api.example.com/anthropic".into(), auth: Auth::Bearer,
            models: vec!["kimi-k3".into()], fast_model: None, local: false, max_completion_tokens: false, wire: WireOpts::default(),
        }
    }

    /// The figures of docs/controls-spec.md §2.3 (prices P9); one background row; the built-in
    /// provider is made from the table.
    #[test]
    fn builtin_table_figures() {
        let t = ModelTable::builtin();
        let ids: Vec<&str> = t.rows.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, ["claude-opus-5-5", "claude-fable-5-2", "claude-sonnet-5-5", "claude-haiku-5-5"]);
        assert_eq!(t.fast_price_factor, 2.0);
        let price = |id: &str| t.row(id).unwrap().price.unwrap();
        let figures = |p: Price| (p.input, p.output, p.cache_read.unwrap(), p.cache_write.unwrap(), p.cache_write_1h.unwrap());
        assert_eq!(figures(price("claude-opus-5-5")), (4.0, 20.0, 0.2, 5.0, 8.0));
        assert_eq!(figures(price("claude-fable-5-2")), (8.0, 40.0, 0.2, 10.0, 16.0));
        assert_eq!(figures(price("claude-sonnet-5-5")), (2.0, 10.0, 0.1, 2.5, 4.0));
        assert_eq!(figures(price("claude-haiku-5-5")), (0.1, 0.5, 0.01, 0.125, 0.2));
        for r in &t.rows {
            assert_eq!(r.efforts, Effort::ALL.to_vec(), "{}", r.id);
            assert_eq!((r.default_effort, r.thinking.as_slice(), r.ultracode), (Some(Effort::Medium), [Thinking::Adaptive].as_slice(), true), "{}", r.id);
        }
        let fast: Vec<&str> = t.rows.iter().filter(|r| r.fast).map(|r| r.id.as_str()).collect();
        assert_eq!(fast, ["claude-opus-5-5", "claude-fable-5-2"]);
        assert_eq!((t.default_model(), t.background_model()), ("claude-opus-5-5", "claude-haiku-5-5"));
        let a = anthropic(&t);
        assert_eq!(a.models, ids);
        assert_eq!(a.fast_model.as_deref(), Some("claude-haiku-5-5"));
        assert_eq!(t.row("claude-opus-5-5[1m]").map(|r| r.id.as_str()), Some("claude-opus-5-5"));
    }

    /// An override file replaces and adds rows and the factor; every invalid file leaves the
    /// built-in table, with the reason.
    #[test]
    fn model_table_loads_and_overrides() {
        let dir = std::env::temp_dir().join(format!("ade-model-table-{}", crate::random_hex(4)));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join(MODEL_TABLE_FILE);
        let builtin = ModelTable::builtin();
        assert_eq!(ModelTable::load(&dir), (builtin.clone(), None), "no file: the built-in table, nothing to say");
        std::fs::write(&file, r#"{ "version": 1, "source": "mine", "fast_price_factor": 3,
            "models": [
              { "id": "claude-opus-5-5", "efforts": ["low", "high"], "default_effort": "high", "thinking": ["adaptive"], "fast": true, "price": { "input": 5, "output": 25 } },
              { "id": "claude-next-6", "efforts": ["medium", "max"], "background": true, "price": { "input": 1, "output": 2 } }
            ] }"#).unwrap();
        let (t, why) = ModelTable::load(&dir);
        assert_eq!(why, None);
        assert_eq!((t.fast_price_factor, t.source.as_str(), t.rows.len()), (3.0, "mine", 5));
        let opus = t.row("claude-opus-5-5").unwrap();
        assert_eq!((opus.efforts.as_slice(), opus.price.unwrap().input, opus.ultracode), ([Effort::Low, Effort::High].as_slice(), 5.0, false), "the row is replaced whole");
        assert_eq!(t.rows.last().unwrap().id, "claude-next-6", "a new row comes after the built-in ones");
        assert_eq!(t.background_model(), "claude-next-6", "the override takes the background mark");
        let bad = [
            ("not json", "{"),
            ("unknown field", r#"{ "version": 1, "models": [], "colour": 1 }"#),
            ("version", r#"{ "version": 2, "models": [] }"#),
            ("factor", r#"{ "version": 1, "fast_price_factor": 11, "models": [] }"#),
            ("bad id", r#"{ "version": 1, "models": [{ "id": "a b", "efforts": ["low"] }] }"#),
            ("suffix in id", r#"{ "version": 1, "models": [{ "id": "m[1m]", "efforts": ["low"] }] }"#),
            ("empty levels", r#"{ "version": 1, "models": [{ "id": "m", "efforts": [] }] }"#),
            ("unsorted levels", r#"{ "version": 1, "models": [{ "id": "m", "efforts": ["high", "low"] }] }"#),
            ("repeated level", r#"{ "version": 1, "models": [{ "id": "m", "efforts": ["low", "low"] }] }"#),
            ("default not offered", r#"{ "version": 1, "models": [{ "id": "m", "efforts": ["low"], "default_effort": "high" }] }"#),
            ("bad price", r#"{ "version": 1, "models": [{ "id": "m", "efforts": ["low"], "price": { "input": -1, "output": 1 } }] }"#),
            ("unknown level", r#"{ "version": 1, "models": [{ "id": "m", "efforts": ["extreme"] }] }"#),
        ];
        for (what, text) in bad {
            std::fs::write(&file, text).unwrap();
            let (t, why) = ModelTable::load(&dir);
            assert_eq!(t, builtin, "{what}");
            assert!(why.is_some_and(|w| !w.is_empty()), "{what}");
        }
        let many: Vec<String> = (0..MODEL_TABLE_MAX_ROWS).map(|i| format!(r#"{{ "id": "m{i}", "efforts": ["low"] }}"#)).collect();
        std::fs::write(&file, format!(r#"{{ "version": 1, "models": [{}] }}"#, many.join(","))).unwrap();
        assert!(ModelTable::load(&dir).1.is_some_and(|w| w.contains("rows")), "too many rows");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn model_caps_by_class() {
        let t = ModelTable::builtin();
        let a = anthropic(&t);
        let opus = model_caps(&a, "claude-opus-5-5", &t);
        assert_eq!((opus.source, opus.fast, opus.ultracode, opus.default_effort, opus.efforts.len()), (CapsSource::Table, true, true, Some(Effort::Medium), 5));
        assert_eq!(opus.price, t.row("claude-opus-5-5").unwrap().price);
        assert!(!model_caps(&a, "claude-sonnet-5-5", &t).fast);
        let unknown = model_caps(&a, "claude-new-9", &t);
        assert_eq!((unknown.source, unknown.efforts.len(), unknown.default_effort, unknown.fast, unknown.ultracode, unknown.price), (CapsSource::Unknown, 5, None, false, false, None));
        assert_eq!(unknown.thinking, [Thinking::Adaptive]);
        // A third party of the Anthropic format: `high` alone, thinking either way, nothing else.
        let mut p = third(Protocol::Anthropic);
        let c = model_caps(&p, "kimi-k3[1m]", &t);
        assert_eq!(c.model, "kimi-k3[1m]");
        assert_eq!((c.source, c.efforts.as_slice(), c.default_effort, c.fast, c.ultracode, c.context_window, c.price), (CapsSource::Provider, [Effort::High].as_slice(), Some(Effort::High), false, false, None, None));
        assert_eq!(c.thinking, [Thinking::Adaptive, Thinking::Off]);
        p.wire = WireOpts {
            effort_levels: BTreeMap::from([("*".into(), vec![Effort::Low, Effort::Max]), ("kimi-k3".into(), vec![Effort::Low, Effort::Medium])]),
            thinking: Some(false),
            context_window: Some(131_072),
            ultracode: true,
            prices: BTreeMap::from([("*".into(), Price { input: 1.0, output: 2.0, cache_read: None, cache_write: None, cache_write_1h: None })]),
        };
        let c = model_caps(&p, "kimi-k3", &t);
        assert_eq!((c.efforts.as_slice(), c.default_effort, c.ultracode, c.context_window), ([Effort::Low, Effort::Medium].as_slice(), Some(Effort::Medium), true, Some(131_072)));
        assert_eq!(c.thinking, [Thinking::Off]);
        assert_eq!(c.price.map(|p| p.output), Some(2.0), "the * price");
        assert_eq!(model_caps(&p, "kimi-k4", &t).efforts, [Effort::Low, Effort::Max], "the * levels");
        assert_eq!(model_caps(&p, "kimi-k4", &t).default_effort, Some(Effort::Low), "high fitted into the levels");
        // The OpenAI format: no effort until levels are listed, never a thinking field.
        let o = third(Protocol::Openai);
        let c = model_caps(&o, "gpt-x", &t);
        assert_eq!((c.efforts.len(), c.default_effort, c.thinking.len()), (0, None, 0));
        assert_eq!(route_class(&o), RouteClass::Openai);
        assert_eq!(route_class(&a), RouteClass::First);
        assert_eq!(route_class(&third(Protocol::Anthropic)), RouteClass::Anthropic3p);
    }

    #[test]
    fn effort_levels_defaults_and_norm_model() {
        let t = ModelTable::builtin();
        let mut p = third(Protocol::Anthropic);
        assert_eq!(effort_levels(&p, "kimi-k3", &t), [Effort::High]);
        p.wire.effort_levels.insert("*".into(), vec![]);
        assert_eq!(effort_levels(&p, "kimi-k3", &t), Vec::<Effort>::new(), "an empty list sends no effort");
        p.wire.effort_levels.insert("kimi-k3".into(), vec![Effort::Max]);
        assert_eq!(effort_levels(&p, "kimi-k3[1m]", &t), [Effort::Max], "the model's own entry first, by its normalized name");
        assert_eq!(effort_levels(&third(Protocol::Openai), "gpt-x", &t), Vec::<Effort>::new());
        for (m, n) in [("kimi-k3[1m]", "kimi-k3"), ("claude-opus-5-5", "claude-opus-5-5"), ("a[b", "a[b"), ("~x/y[1m]", "~x/y")] {
            assert_eq!(norm_model(m), n);
        }
    }

    #[test]
    fn wire_opts_validate_and_old_providers_still_load() {
        let ok = third(Protocol::Anthropic);
        assert!(ok.validate().is_ok());
        let price = |x: f64| Price { input: x, output: 1.0, cache_read: None, cache_write: None, cache_write_1h: None };
        let cases: Vec<(&str, WireOpts)> = vec![
            ("effort_levels", WireOpts { effort_levels: BTreeMap::from([("*".into(), vec![Effort::High, Effort::Low])]), ..Default::default() }),
            ("effort_levels", WireOpts { effort_levels: BTreeMap::from([("*".into(), vec![Effort::Low, Effort::Low])]), ..Default::default() }),
            ("effort_levels", WireOpts { effort_levels: BTreeMap::from([("a b".into(), vec![Effort::Low])]), ..Default::default() }),
            ("effort_levels", WireOpts { effort_levels: (0..=WIRE_MAX_ENTRIES).map(|i| (format!("m{i}"), vec![])).collect(), ..Default::default() }),
            ("context_window", WireOpts { context_window: Some(CONTEXT_WINDOW_MIN - 1), ..Default::default() }),
            ("context_window", WireOpts { context_window: Some(CONTEXT_WINDOW_MAX + 1), ..Default::default() }),
            ("prices", WireOpts { prices: BTreeMap::from([("*".into(), price(-0.5))]), ..Default::default() }),
            ("prices", WireOpts { prices: BTreeMap::from([("*".into(), price(f64::NAN))]), ..Default::default() }),
            ("prices", WireOpts { prices: (0..=WIRE_MAX_ENTRIES).map(|i| (format!("m{i}"), price(1.0))).collect(), ..Default::default() }),
        ];
        for (field, wire) in cases {
            let e = Provider { wire, ..ok.clone() }.validate().unwrap_err();
            assert_eq!(e, crate::msg!("provider.wire_invalid", field = field).to_string());
        }
        let good = WireOpts { effort_levels: BTreeMap::from([("*".into(), vec![Effort::Low, Effort::High, Effort::Max])]), context_window: Some(CONTEXT_WINDOW_MIN), ..Default::default() };
        assert!(Provider { wire: good, ..ok.clone() }.validate().is_ok());
        // A providers.json written before this step: `wire` is empty, and nothing else changes.
        let dir = std::env::temp_dir().join(format!("ade-providers-{}", crate::random_hex(4)));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("providers.json");
        std::fs::write(&path, r#"{"providers":[{"id":"deepseek","name":"DeepSeek","protocol":"anthropic","base_url":"https://api.deepseek.com/anthropic","auth":"x_api_key","models":["deepseek-v4"]}]}"#).unwrap();
        let list = load(&path, &ModelTable::builtin());
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(list.len(), 2);
        assert_eq!(list[1].wire, WireOpts::default());
        assert!(!serde_json::to_string(&list[1]).unwrap().contains("effort_levels"), "an empty wire writes only what it must");
    }
}
