//! One loopback port, two jobs:
//!
//! * **Model gateway** (origin-form requests, e.g. `POST /v1/messages`): the agent is configured
//!   with `ANTHROPIC_BASE_URL=http://127.0.0.1:<port>` and `ANTHROPIC_API_KEY=<per-task token>`.
//!   The gateway checks the token, looks up the task's provider, swaps the token for that
//!   provider's real key (which never enters the agent's process), and forwards over TLS with a
//!   bundled root store: as-is to Anthropic-compatible providers, or translated to OpenAI Chat
//!   Completions (`openai.rs`).
//! * **Egress proxy** (`CONNECT host:443`): default deny. The client must authenticate with the
//!   task token (`Proxy-Authorization`, fixes the confused-deputy risk R7) and the host must be
//!   on that task's allowlist and resolve to a public address.
//!
//! Plain-HTTP proxying (absolute-form requests) is refused.

use crate::controls::{fit_effort, Effort};
use crate::openai;
use crate::providers::{self, Auth, Endpoint, Protocol, Provider};
use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::io::{self, Read, Write};
use std::net::{IpAddr, Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

const MAX_HEAD: usize = 64 * 1024;
const MAX_BODY: usize = 32 * 1024 * 1024;
const MODEL_PATHS: &[&str] = &["/v1/messages", "/v1/messages/count_tokens"];

/// Where one provider's traffic goes, with its key. Deliberately not `Debug`.
#[derive(Clone)]
pub struct Route {
    pub name: String,
    pub protocol: Protocol,
    pub endpoint: Endpoint,
    pub auth: Auth,
    pub key: Option<String>,
    pub local: bool,
    pub max_completion_tokens: bool,
}

impl Route {
    pub fn new(p: &Provider, key: Option<String>) -> Result<Self, String> {
        Ok(Self {
            name: p.name.clone(),
            protocol: p.protocol,
            endpoint: p.endpoint()?,
            auth: p.auth,
            key,
            local: p.local,
            max_completion_tokens: p.max_completion_tokens,
        })
    }

    fn host_header(&self) -> String {
        let ep = &self.endpoint;
        let host = if ep.host.contains(':') { format!("[{}]", ep.host) } else { ep.host.clone() };
        if (ep.tls && ep.port == 443) || (!ep.tls && ep.port == 80) { host } else { format!("{host}:{}", ep.port) }
    }

    fn auth_header(&self) -> String {
        match (&self.key, self.auth) {
            (None, _) => String::new(),
            (Some(k), Auth::XApiKey) => format!("x-api-key: {k}\r\n"),
            (Some(k), Auth::Bearer) => format!("Authorization: Bearer {k}\r\n"),
        }
    }
}

#[derive(Debug, Clone)]
pub struct TaskNet {
    pub task_id: String,
    pub allow: Vec<String>,
    /// Provider id; its route is looked up per request.
    pub provider: String,
    /// An OpenAI-format provider: the effort levels it lists for each model the task may use (by
    /// normalized id), copied when the task started (and when the user switched model). A
    /// request's effort goes out as `reasoning_effort`, fitted into the model's levels; a model
    /// without levels gets none.
    pub reasoning: BTreeMap<String, Vec<Effort>>,
    /// The user interrupted the task and has not spoken since (docs/controls-spec.md §4.9): its
    /// model requests are refused, so nothing (a finished background command, say) starts a turn.
    pub paused: bool,
    /// The task's effort as the core resolved it, kept current with its controls: a request that names none (a runtime
    /// that sends no `output_config.effort`) goes out with this one (§7.1).
    pub effort: Option<Effort>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NetEvent {
    Connect { task_id: Option<String>, host: String, port: u16, decision: String, reason: Option<String> },
    Model { task_id: String, provider: String, method: String, path: String, status: u16, bytes_up: u64, bytes_down: u64, ms: u64 },
    Rejected { task_id: Option<String>, what: String, reason: String },
}

pub type NetSink = Arc<dyn Fn(NetEvent) + Send + Sync>;

/// The path of the requests a service bills (`count_tokens` is free).
const BILLED_PATH: &str = "/v1/messages";

/// What happens to one billed model request of a task, for the core's count of the requests
/// that may cost money: counted from the moment one leaves for the service, so a request whose
/// answer never arrives (the app closed, the host was killed) still counts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Call {
    /// About to go to the service: from now on it may be billed.
    Sent,
    /// The service's status line said 2xx: billed, however the answer ended after that (the
    /// client gone mid-stream, the stream cut).
    Answered,
    /// The service refused it (a status that is not 2xx), or it never got an answer (no
    /// connection, the request could not be sent, nothing came back): not billed.
    Failed,
}

/// How one forwarded request went once the service began to answer: its status (0 when what came
/// back did not start with a status line), the bytes passed on to the client, and what cut the
/// answer short, if anything did (a write to the client that failed, a read from the service
/// after its status line). The status alone says whether the service billed it; the cut only
/// says how the answer ended.
struct Answer {
    status: u16,
    down: u64,
    cut: Option<io::Error>,
}

/// Hears each `Call` of a task's billed requests, with the task id.
pub type CallSink = Arc<dyn Fn(&str, Call) + Send + Sync>;

struct Inner {
    tasks: RwLock<HashMap<String, TaskNet>>,
    routes: RwLock<HashMap<String, Route>>,
    tls: Arc<rustls::ClientConfig>,
    sink: NetSink,
    calls: Option<CallSink>,
}

#[derive(Clone)]
pub struct Gateway {
    inner: Arc<Inner>,
    pub port: u16,
}

impl Gateway {
    pub fn start(sink: NetSink) -> io::Result<Self> {
        Self::start_with(sink, None)
    }

    /// `start`, and `calls` hears every billed model request as it leaves and as it ends.
    pub fn start_with(sink: NetSink, calls: Option<CallSink>) -> io::Result<Self> {
        // TODO(M2): switch to the aws-lc-rs provider for post-quantum key exchange (X25519MLKEM768)
        // and pin the provider's certificate chain (threat model: hostile network).
        #[allow(deprecated)]
        let provider = rustls::crypto::ring::default_provider();
        let mut roots = rustls::RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        let tls = rustls::ClientConfig::builder_with_provider(Arc::new(provider))
            .with_safe_default_protocol_versions()
            .map_err(|e| io::Error::other(e.to_string()))?
            .with_root_certificates(roots)
            .with_no_client_auth();
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let port = listener.local_addr()?.port();
        let inner = Arc::new(Inner { tasks: RwLock::new(HashMap::new()), routes: RwLock::new(HashMap::new()), tls: Arc::new(tls), sink, calls });
        let i2 = inner.clone();
        std::thread::Builder::new().name("ade-gateway".into()).spawn(move || {
            for conn in listener.incoming().flatten() {
                let inner = i2.clone();
                std::thread::spawn(move || {
                    let _ = handle(&inner, conn);
                });
            }
        })?;
        Ok(Self { inner, port })
    }

    pub fn register(&self, token: &str, net: TaskNet) {
        self.inner.tasks.write().unwrap().insert(token.to_string(), net);
    }
    pub fn unregister(&self, token: &str) {
        self.inner.tasks.write().unwrap().remove(token);
    }
    /// Changes what the gateway holds for a running task (its hold, its models' levels); the
    /// task's next request sees it. A token no longer registered (the task ended) is left alone.
    pub fn update(&self, token: &str, f: impl FnOnce(&mut TaskNet)) {
        if let Some(net) = self.inner.tasks.write().unwrap().get_mut(token) {
            f(net);
        }
    }
    /// What the gateway holds for a task now (the core's tests).
    #[cfg(test)]
    pub(crate) fn net(&self, token: &str) -> Option<TaskNet> {
        self.inner.tasks.read().unwrap().get(token).cloned()
    }
    /// Installs (or removes) a provider's route; running tasks pick it up on their next request.
    pub fn set_route(&self, provider: &str, route: Option<Route>) {
        let mut r = self.inner.routes.write().unwrap();
        match route {
            Some(route) => { r.insert(provider.to_string(), route); }
            None => { r.remove(provider); }
        }
    }
    pub fn has_route(&self, provider: &str) -> bool {
        self.inner.routes.read().unwrap().contains_key(provider)
    }

    /// Lists the provider's model ids with its key (`GET /v1/models` or `GET /models`).
    /// Called by the core for the settings UI; the agent cannot reach this.
    pub fn fetch_models(&self, provider: &str) -> Result<Vec<String>, String> {
        let route = self.inner.routes.read().unwrap().get(provider).cloned().ok_or("这个服务还没有配置 key")?;
        let (path, auth) = match route.protocol {
            Protocol::Anthropic => (format!("{}/v1/models?limit=1000", route.endpoint.path), route.auth_header()),
            Protocol::Openai => (format!("{}/models", route.endpoint.path), openai_auth(&route)),
        };
        let head = format!(
            "GET {path} HTTP/1.1\r\nHost: {}\r\nAccept: application/json\r\nanthropic-version: 2023-06-01\r\nUser-Agent: SecureADE/{}\r\n{auth}Connection: close\r\n\r\n",
            route.host_header(), env!("CARGO_PKG_VERSION"),
        );
        let run = || -> io::Result<(u16, Vec<u8>)> {
            let mut conn = open(&self.inner, &route, Duration::from_secs(20))?;
            conn.write_all(head.as_bytes())?;
            conn.flush()?;
            let (rh, left) = read_head(&mut conn)?;
            let mut body = Vec::new();
            for_each_body(&mut *conn, &rh, left, |b| {
                if body.len() + b.len() > 8 * 1024 * 1024 { return Err(io::Error::other("response too large")); }
                body.extend_from_slice(b);
                Ok(())
            })?;
            Ok((rh.target.parse().unwrap_or(0), body))
        };
        let result = run();
        let mut scrub = head.into_bytes();
        scrub.iter_mut().for_each(|b| *b = 0);
        let (status, body) = result.map_err(|e| format!("连接 {} 失败：{e}", route.name))?;
        if status != 200 {
            return Err(openai::error_for(status, &body).1);
        }
        let v: Value = serde_json::from_slice(&body).map_err(|_| "返回的不是 JSON".to_string())?;
        let mut out: Vec<String> = Vec::new();
        for m in v["data"].as_array().or_else(|| v["models"].as_array()).cloned().unwrap_or_default() {
            let id = m["id"].as_str().or_else(|| m["name"].as_str()).unwrap_or("").to_string();
            if providers::valid_model_name(&id) && !out.contains(&id) {
                out.push(id);
            }
            if out.len() >= 500 { break; }
        }
        Ok(out)
    }
}

struct Head {
    method: String,
    target: String,
    headers: Vec<(String, String)>,
}

impl Head {
    fn get(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

/// Reads an HTTP/1.1 head (request or response). For a response, `method` is the HTTP version
/// and `target` the status code.
fn read_head<R: Read>(s: &mut R) -> io::Result<(Head, Vec<u8>)> {
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let end = loop {
        let n = s.read(&mut chunk)?;
        if n == 0 { return Err(io::ErrorKind::UnexpectedEof.into()); }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") { break i; }
        if buf.len() > MAX_HEAD { return Err(io::Error::other("header too large")); }
    };
    // A bare CR or LF would let a header line smuggle further lines past us to the provider
    // (or confuse our own parsing): refuse it, and control characters too, like strict servers.
    let raw = &buf[..end];
    let bad = raw.iter().enumerate().any(|(i, &b)| match b {
        b'\r' => raw.get(i + 1) != Some(&b'\n'),
        b'\n' => i == 0 || raw[i - 1] != b'\r',
        b'\t' => false,
        0..=31 | 127 => true,
        _ => false,
    });
    if bad {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "malformed HTTP head"));
    }
    let text = String::from_utf8_lossy(raw).to_string();
    let rest = buf[end + 4..].to_vec();
    let mut lines = text.split("\r\n");
    let mut first = lines.next().unwrap_or("").split_whitespace();
    let method = first.next().unwrap_or("").to_string();
    let target = first.next().unwrap_or("").to_string();
    let headers = lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_string(), v.trim().to_string())).collect();
    Ok((Head { method, target, headers }, rest))
}

fn respond(s: &mut TcpStream, status: &str, extra: &str, body: &str) {
    let _ = write!(s, "HTTP/1.1 {status}\r\n{extra}Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
}

fn api_error(kind: &str, msg: &str) -> String {
    serde_json::json!({"type": "error", "error": {"type": kind, "message": msg}}).to_string()
}

fn handle(inner: &Inner, mut client: TcpStream) -> io::Result<()> {
    client.set_read_timeout(Some(Duration::from_secs(30)))?;
    let (head, rest) = read_head(&mut client)?;
    if head.method.eq_ignore_ascii_case("CONNECT") {
        connect(inner, client, &head)
    } else if head.target.starts_with('/') {
        model(inner, client, &head, rest)
    } else {
        (inner.sink)(NetEvent::Rejected { task_id: None, what: format!("{} {}", head.method, head.target.chars().take(200).collect::<String>()), reason: "plain-HTTP proxying is not allowed".into() });
        respond(&mut client, "403 Forbidden", "", &api_error("forbidden", "Secure ADE: only HTTPS (CONNECT) is allowed through the proxy"));
        Ok(())
    }
}

fn task_for_proxy_auth(inner: &Inner, head: &Head) -> Option<TaskNet> {
    let v = head.get("proxy-authorization")?;
    let b64 = v.strip_prefix("Basic ").or_else(|| v.strip_prefix("basic "))?;
    let raw = base64::engine::general_purpose::STANDARD.decode(b64.trim()).ok()?;
    let raw = String::from_utf8(raw).ok()?;
    let token = raw.split_once(':').map(|(_, p)| p).unwrap_or(&raw);
    inner.tasks.read().unwrap().get(token).cloned()
}

/// The reason of a CONNECT refused because the host is not on the task's allowlist (`NetEvent::Connect`): the core turns
/// it into a notice for an own-login task (R1).
pub const NOT_ALLOWED: &str = "不在白名单";

pub fn host_allowed(allow: &[String], host: &str) -> bool {
    allow.iter().any(|a| host == a || host.ends_with(&format!(".{a}")))
}

pub fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            !(v4.is_loopback() || v4.is_private() || v4.is_link_local() || v4.is_unspecified() || v4.is_broadcast()
                || v4.is_documentation() || v4.is_multicast() || o[0] == 0 || (o[0] == 100 && (o[1] & 0xC0) == 64)
                || (o[0] == 198 && (o[1] & 0xFE) == 18) || o[0] >= 240)
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() { return is_public(IpAddr::V4(v4)); }
            let s = v6.segments();
            !(v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() || (s[0] & 0xFE00) == 0xFC00 || (s[0] & 0xFFC0) == 0xFE80)
        }
    }
}

fn connect(inner: &Inner, mut client: TcpStream, head: &Head) -> io::Result<()> {
    let (host, port) = match head.target.rsplit_once(':') {
        Some((h, p)) => (h.trim_matches(|c| c == '[' || c == ']').trim_end_matches('.').to_ascii_lowercase(), p.parse::<u16>().unwrap_or(0)),
        None => (head.target.to_ascii_lowercase(), 443),
    };
    let Some(task) = task_for_proxy_auth(inner, head) else {
        (inner.sink)(NetEvent::Connect { task_id: None, host, port, decision: "deny".into(), reason: Some("缺少或无效的代理凭据".into()) });
        respond(&mut client, "407 Proxy Authentication Required", "Proxy-Authenticate: Basic realm=\"secure-ade\"\r\n", &api_error("proxy_auth", "Secure ADE: proxy credentials required"));
        return Ok(());
    };
    let deny = |client: &mut TcpStream, reason: &str| {
        (inner.sink)(NetEvent::Connect { task_id: Some(task.task_id.clone()), host: host.clone(), port, decision: "deny".into(), reason: Some(reason.to_string()) });
        respond(client, "403 Forbidden", "", &api_error("forbidden", &format!("Secure ADE: {host}:{port} is not allowed for this task")));
    };
    if port != 443 {
        deny(&mut client, "只允许 443 端口");
        return Ok(());
    }
    if !host_allowed(&task.allow, &host) {
        deny(&mut client, NOT_ALLOWED);
        return Ok(());
    }
    let addrs: Vec<SocketAddr> = match (host.as_str(), port).to_socket_addrs() {
        Ok(a) => a.collect(),
        Err(_) => { deny(&mut client, "域名解析失败"); return Ok(()); }
    };
    let Some(addr) = addrs.iter().find(|a| is_public(a.ip())).copied() else {
        deny(&mut client, "解析到内网或本机地址");
        return Ok(());
    };
    let upstream = match TcpStream::connect_timeout(&addr, Duration::from_secs(10)) {
        Ok(s) => s,
        Err(e) => {
            (inner.sink)(NetEvent::Connect { task_id: Some(task.task_id.clone()), host: host.clone(), port, decision: "error".into(), reason: Some(e.to_string()) });
            respond(&mut client, "502 Bad Gateway", "", &api_error("upstream", "Secure ADE: upstream connection failed"));
            return Ok(());
        }
    };
    (inner.sink)(NetEvent::Connect { task_id: Some(task.task_id.clone()), host: host.clone(), port, decision: "allow".into(), reason: None });
    client.write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")?;
    client.set_read_timeout(None)?;
    pipe(client, upstream);
    Ok(())
}

fn pipe(a: TcpStream, b: TcpStream) {
    let (mut a2, mut b2) = match (a.try_clone(), b.try_clone()) { (Ok(x), Ok(y)) => (x, y), _ => return };
    let t = std::thread::spawn(move || {
        let mut a = a;
        let mut b = b;
        let _ = io::copy(&mut a, &mut b);
        let _ = b.shutdown(Shutdown::Write);
    });
    let _ = io::copy(&mut b2, &mut a2);
    let _ = a2.shutdown(Shutdown::Write);
    let _ = t.join();
}

/// Reads the request body that follows the head: Content-Length or raw chunked encoding.
fn read_body(s: &mut TcpStream, mut buf: Vec<u8>, head: &Head) -> io::Result<Vec<u8>> {
    let mut chunk = [0u8; 16384];
    if let Some(len) = head.get("content-length").and_then(|v| v.parse::<usize>().ok()) {
        if len > MAX_BODY { return Err(io::Error::other("body too large")); }
        while buf.len() < len {
            let n = s.read(&mut chunk)?;
            if n == 0 { return Err(io::ErrorKind::UnexpectedEof.into()); }
            buf.extend_from_slice(&chunk[..n]);
        }
        buf.truncate(len);
        return Ok(buf);
    }
    if is_chunked(head) {
        // Copy the raw chunked stream through, stopping after the terminating chunk + trailers.
        let mut d = Dechunker::default();
        let mut sink = Vec::new();
        let used = d.push(&buf, &mut sink)?;
        buf.truncate(used);
        while !d.done() {
            let n = s.read(&mut chunk)?;
            if n == 0 { return Err(io::ErrorKind::UnexpectedEof.into()); }
            let used = d.push(&chunk[..n], &mut sink)?;
            buf.extend_from_slice(&chunk[..used]);
            if buf.len() > MAX_BODY { return Err(io::Error::other("body too large")); }
        }
        return Ok(buf);
    }
    Ok(Vec::new())
}

fn is_chunked(head: &Head) -> bool {
    head.get("transfer-encoding").is_some_and(|v| v.to_ascii_lowercase().contains("chunked"))
}

/// Incremental decoder for `Transfer-Encoding: chunked`.
#[derive(Default)]
struct Dechunker {
    state: DState,
    line: Vec<u8>,
}

#[derive(Default)]
enum DState {
    #[default]
    Size,
    Data(usize),
    DataEnd,
    Trailer,
    Done,
}

impl Dechunker {
    fn done(&self) -> bool {
        matches!(self.state, DState::Done)
    }

    /// Decodes `input` into `out`; returns how many input bytes belong to the chunked body
    /// (bytes after the final CRLF are left unconsumed).
    fn push(&mut self, input: &[u8], out: &mut Vec<u8>) -> io::Result<usize> {
        let mut i = 0;
        while i < input.len() {
            match self.state {
                DState::Done => break,
                DState::Size | DState::Trailer => {
                    let b = input[i];
                    i += 1;
                    if b != b'\n' {
                        self.line.push(b);
                        if self.line.len() > 1024 { return Err(io::Error::other("bad chunk header")); }
                        continue;
                    }
                    let line = String::from_utf8_lossy(&self.line).trim_end_matches('\r').to_string();
                    self.line.clear();
                    if matches!(self.state, DState::Trailer) {
                        if line.is_empty() { self.state = DState::Done; }
                        continue;
                    }
                    let size = usize::from_str_radix(line.split(';').next().unwrap_or("").trim(), 16).map_err(|_| io::Error::other("bad chunk size"))?;
                    self.state = if size == 0 { DState::Trailer } else { DState::Data(size) };
                }
                DState::Data(n) => {
                    let take = n.min(input.len() - i);
                    out.extend_from_slice(&input[i..i + take]);
                    i += take;
                    self.state = if take == n { DState::DataEnd } else { DState::Data(n - take) };
                }
                DState::DataEnd => {
                    let b = input[i];
                    i += 1;
                    if b == b'\n' { self.state = DState::Size; }
                }
            }
        }
        Ok(i)
    }
}

fn decode_chunked(raw: &[u8]) -> io::Result<Vec<u8>> {
    let mut d = Dechunker::default();
    let mut out = Vec::new();
    d.push(raw, &mut out)?;
    Ok(out)
}

trait Conn: Read + Write {}
impl<T: Read + Write> Conn for T {}

fn open(inner: &Inner, route: &Route, read_timeout: Duration) -> io::Result<Box<dyn Conn>> {
    let addr = providers::resolve(&route.endpoint, route.local).map_err(io::Error::other)?;
    let sock = TcpStream::connect_timeout(&addr, Duration::from_secs(15))?;
    sock.set_read_timeout(Some(read_timeout))?;
    if !route.endpoint.tls {
        return Ok(Box::new(sock));
    }
    let name = rustls::pki_types::ServerName::try_from(route.endpoint.host.clone()).map_err(|e| io::Error::other(e.to_string()))?;
    let conn = rustls::ClientConnection::new(inner.tls.clone(), name).map_err(|e| io::Error::other(e.to_string()))?;
    Ok(Box::new(rustls::StreamOwned::new(conn, sock)))
}

fn model(inner: &Inner, mut client: TcpStream, head: &Head, rest: Vec<u8>) -> io::Result<()> {
    let token = head.get("x-api-key").map(str::to_string)
        .or_else(|| head.get("authorization").and_then(|v| v.strip_prefix("Bearer ")).map(str::to_string));
    let task = token.as_deref().and_then(|t| inner.tasks.read().unwrap().get(t).cloned());
    let path = head.target.split('?').next().unwrap_or("").to_string();
    let Some(task) = task else {
        (inner.sink)(NetEvent::Rejected { task_id: None, what: format!("{} {path}", head.method), reason: "模型网关：无效的任务令牌".into() });
        respond(&mut client, "401 Unauthorized", "", &api_error("authentication_error", "Secure ADE gateway: unknown task token"));
        return Ok(());
    };
    if !MODEL_PATHS.contains(&path.as_str()) {
        (inner.sink)(NetEvent::Rejected { task_id: Some(task.task_id.clone()), what: format!("{} {path}", head.method), reason: "模型网关：不允许的接口".into() });
        respond(&mut client, "404 Not Found", "", &api_error("not_found_error", "Secure ADE gateway: endpoint not allowed"));
        return Ok(());
    }
    let Some(route) = inner.routes.read().unwrap().get(&task.provider).cloned() else {
        (inner.sink)(NetEvent::Rejected { task_id: Some(task.task_id.clone()), what: format!("{} {path}", head.method), reason: "这个模型服务还没有配置 key".into() });
        respond(&mut client, "401 Unauthorized", "", &api_error("authentication_error", "Secure ADE: no API key configured for this provider. Add one in Settings."));
        return Ok(());
    };
    let body = read_body(&mut client, rest, head)?;
    // The hold after an interrupt (§4.9, §6.7): a 400, which Claude Code does not retry, ends the
    // turn that started by itself, and nothing is forwarded. The body is read first: a connection
    // closed on a request it has not read is reset, and a reset is retried.
    if task.paused {
        (inner.sink)(NetEvent::Rejected { task_id: Some(task.task_id.clone()), what: format!("{} {path}", head.method), reason: crate::msg!("net.gw.paused").to_string() });
        respond(&mut client, "400 Bad Request", "", &api_error("invalid_request_error", "Secure ADE: the user interrupted this task; it continues with their next message"));
        return Ok(());
    }
    let started = Instant::now();
    client.set_read_timeout(None)?;
    let billed = inner.calls.as_ref().filter(|_| path == BILLED_PATH);
    if let Some(c) = billed {
        c(&task.task_id, Call::Sent);
    }
    let result = match route.protocol {
        Protocol::Anthropic => forward_anthropic(inner, &route, head, &body, &mut client),
        Protocol::Openai => forward_openai(inner, &route, &task, head, &path, &body, &mut client),
    };
    if let Some(c) = billed {
        // Decided by the service's status alone: once it said 2xx it bills the request, whatever
        // becomes of the client afterwards (R-6, A2-1).
        let answered = matches!(&result, Ok(a) if (200..300).contains(&a.status));
        c(&task.task_id, if answered { Call::Answered } else { Call::Failed });
    }
    let answer = match result {
        Ok(a) => a,
        Err(e) => {
            (inner.sink)(NetEvent::Rejected { task_id: Some(task.task_id.clone()), what: format!("{} {path} → {}", head.method, route.name), reason: format!("上游错误：{e}") });
            respond(&mut client, "502 Bad Gateway", "", &api_error("api_error", &format!("Secure ADE gateway: upstream error ({e})")));
            return Ok(());
        }
    };
    // An answer cut short has already begun on the client's side: nothing more is said to it.
    (inner.sink)(NetEvent::Model {
        task_id: task.task_id, provider: route.name.clone(), method: head.method.clone(), path, status: answer.status,
        bytes_up: body.len() as u64, bytes_down: answer.down, ms: started.elapsed().as_millis() as u64,
    });
    answer.cut.map_or(Ok(()), Err)
}

/// Anthropic-compatible provider: same request, provider's path prefix and auth header.
fn forward_anthropic(inner: &Inner, route: &Route, head: &Head, body: &[u8], client: &mut TcpStream) -> io::Result<Answer> {
    let mut up = format!("{} {}{} HTTP/1.1\r\nHost: {}\r\n", head.method, route.endpoint.path, head.target, route.host_header());
    for (k, v) in &head.headers {
        let lk = k.to_ascii_lowercase();
        if matches!(lk.as_str(), "host" | "x-api-key" | "authorization" | "connection" | "keep-alive" | "proxy-authorization" | "proxy-connection" | "upgrade") {
            continue;
        }
        up.push_str(&format!("{k}: {v}\r\n"));
    }
    up.push_str(&route.auth_header());
    up.push_str("Connection: close\r\n\r\n");
    let result = open(inner, route, Duration::from_secs(600)).and_then(|mut conn| exchange(&mut conn, up.as_bytes(), body, client));
    // Scrub the outgoing head (it contained the real key) before it is dropped.
    let mut up = up.into_bytes();
    up.iter_mut().for_each(|b| *b = 0);
    result
}

/// Sends the request, then streams the response to the client as it arrives (SSE-friendly).
/// What comes before the end of the status line is held back until the line is whole (a read may
/// end anywhere in it, A4-9), so the status is read from the whole line, then passed on with the
/// rest. An error before anything was passed on is the request's; once the answer has begun, a
/// failed write to the client or a broken read ends the answer and is returned beside its status.
fn exchange<S: Read + Write + ?Sized>(up: &mut S, head: &[u8], body: &[u8], client: &mut TcpStream) -> io::Result<Answer> {
    up.write_all(head)?;
    up.write_all(body)?;
    up.flush()?;
    let mut buf = [0u8; 16384];
    let (mut status, mut down) = (0u16, 0u64);
    // The answer's first bytes while its status line is not yet whole: None once it was.
    let mut start: Option<Vec<u8>> = Some(Vec::new());
    loop {
        let n = match up.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if down == 0 => return Err(e),
            Err(e) if is_eof(&e) => break,
            Err(e) => return Ok(Answer { status, down, cut: Some(e) }),
        };
        let line;
        let out = match start.take() {
            None => &buf[..n],
            Some(mut held) => {
                held.extend_from_slice(&buf[..n]);
                // Whole once its LF came; a start of MAX_HEAD bytes without one has no status line.
                if !held.contains(&b'\n') && held.len() < MAX_HEAD {
                    start = Some(held);
                    continue;
                }
                status = status_of(&held);
                line = held;
                &line[..]
            }
        };
        if let Err(e) = client.write_all(out).and_then(|_| client.flush()) {
            return Ok(Answer { status, down, cut: Some(e) });
        }
        down += out.len() as u64;
    }
    // The answer ended inside its status line: what came is passed on, read for a status as it is.
    if let Some(held) = start.filter(|h| !h.is_empty()) {
        status = status_of(&held);
        if let Err(e) = client.write_all(&held).and_then(|_| client.flush()) {
            return Ok(Answer { status, down, cut: Some(e) });
        }
        down += held.len() as u64;
    }
    Ok(Answer { status, down, cut: None })
}

/// The status of an answer that starts with `start` (`HTTP/1.1 200 OK`), read from its first line;
/// 0 when that line has none.
fn status_of(start: &[u8]) -> u16 {
    let line = start.split(|&b| b == b'\n').next().unwrap_or(start);
    String::from_utf8_lossy(line).split_whitespace().nth(1).and_then(|s| s.parse().ok()).unwrap_or(0)
}

fn is_eof(e: &io::Error) -> bool {
    matches!(e.kind(), io::ErrorKind::UnexpectedEof | io::ErrorKind::ConnectionAborted | io::ErrorKind::ConnectionReset)
}

/// Streams a response body (chunked, Content-Length or close-delimited) to `f`.
fn for_each_body(conn: &mut dyn Conn, head: &Head, leftover: Vec<u8>, mut f: impl FnMut(&[u8]) -> io::Result<()>) -> io::Result<()> {
    let chunked = is_chunked(head);
    let mut remaining = head.get("content-length").and_then(|v| v.parse::<usize>().ok());
    let mut d = Dechunker::default();
    let mut feed = |bytes: &[u8], d: &mut Dechunker, remaining: &mut Option<usize>| -> io::Result<bool> {
        if chunked {
            let mut out = Vec::new();
            d.push(bytes, &mut out)?;
            if !out.is_empty() { f(&out)?; }
            return Ok(d.done());
        }
        if let Some(r) = remaining {
            let take = (*r).min(bytes.len());
            if take > 0 { f(&bytes[..take])?; }
            *r -= take;
            return Ok(*r == 0);
        }
        f(bytes)?;
        Ok(false)
    };
    if feed(&leftover, &mut d, &mut remaining)? {
        return Ok(());
    }
    let mut buf = [0u8; 16384];
    loop {
        let n = match conn.read(&mut buf) {
            Ok(0) => return Ok(()),
            Ok(n) => n,
            Err(e) if is_eof(&e) => return Ok(()),
            Err(e) => return Err(e),
        };
        if feed(&buf[..n], &mut d, &mut remaining)? {
            return Ok(());
        }
    }
}

fn openai_auth(route: &Route) -> String {
    match (&route.key, route.auth) {
        (None, _) => String::new(),
        (Some(k), Auth::Bearer) => format!("Authorization: Bearer {k}\r\n"),
        (Some(k), Auth::XApiKey) => format!("api-key: {k}\r\n"),
    }
}

/// The `reasoning_effort` of an OpenAI-format request: the effort the Messages request names
/// (`output_config.effort`), else the task's own (§7.1: a runtime may send none), fitted into the
/// levels the provider lists for its model. None when neither names one, the model has no levels,
/// or no level fits.
fn reasoning_effort(task: &TaskNet, req: &Value) -> Option<&'static str> {
    let asked = req["output_config"]["effort"].as_str().and_then(Effort::parse).or(task.effort)?;
    let levels = task.reasoning.get(providers::norm_model(req["model"].as_str()?))?;
    fit_effort(asked, None, levels).map(Effort::name)
}

/// OpenAI-compatible provider: translate the Messages request to Chat Completions and the
/// response (streamed or not) back to Messages API format.
#[allow(clippy::too_many_arguments)]
fn forward_openai(inner: &Inner, route: &Route, task: &TaskNet, head: &Head, path: &str, body: &[u8], client: &mut TcpStream) -> io::Result<Answer> {
    if path == "/v1/messages/count_tokens" {
        // Optional endpoint; without it Claude Code estimates locally.
        let b = api_error("not_found_error", "count_tokens is not available for this provider");
        respond(client, "404 Not Found", "", &b);
        return Ok(Answer { status: 404, down: b.len() as u64, cut: None });
    }
    let raw = if is_chunked(head) { decode_chunked(body)? } else { body.to_vec() };
    let req: Value = match serde_json::from_slice(&raw) {
        Ok(v) => v,
        Err(_) => {
            let b = api_error("invalid_request_error", "Secure ADE gateway: request body is not JSON");
            respond(client, "400 Bad Request", "", &b);
            return Ok(Answer { status: 400, down: b.len() as u64, cut: None });
        }
    };
    let model = req["model"].as_str().unwrap_or("").to_string();
    let stream = req["stream"] == true;
    let opts = openai::ChatOpts { max_completion_tokens: route.max_completion_tokens, reasoning_effort: reasoning_effort(task, &req) };
    let chat = openai::to_chat_request(&req, &opts).map_err(io::Error::other)?;
    let payload = serde_json::to_vec(&chat).map_err(io::Error::other)?;
    let mut up = format!(
        "POST {}/chat/completions HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nAccept: {}\r\nUser-Agent: SecureADE/{}\r\nContent-Length: {}\r\n",
        route.endpoint.path, route.host_header(), if stream { "text/event-stream" } else { "application/json" }, env!("CARGO_PKG_VERSION"), payload.len(),
    );
    up.push_str(&openai_auth(route));
    up.push_str("Connection: close\r\n\r\n");
    let mut conn = open(inner, route, Duration::from_secs(600))?;
    let sent = conn.write_all(up.as_bytes()).and_then(|_| conn.write_all(&payload)).and_then(|_| conn.flush());
    let mut scrub = up.into_bytes();
    scrub.iter_mut().for_each(|b| *b = 0);
    sent?;

    let (rhead, leftover) = read_head(&mut conn)?;
    let status: u16 = rhead.target.parse().unwrap_or(0);
    let is_sse = rhead.get("content-type").is_some_and(|c| c.contains("text/event-stream"));

    if status != 200 {
        let mut err = Vec::new();
        for_each_body(&mut *conn, &rhead, leftover, |b| {
            if err.len() < 64 * 1024 { err.extend_from_slice(b); }
            Ok(())
        })?;
        let (kind, msg) = openai::error_for(status, &err);
        let retry = rhead.get("retry-after").map(|v| format!("retry-after: {v}\r\n")).unwrap_or_default();
        let b = api_error(&kind, &msg);
        let reason = match status { 400 => "Bad Request", 401 => "Unauthorized", 403 => "Forbidden", 404 => "Not Found", 429 => "Too Many Requests", _ => "Upstream Error" };
        respond(client, &format!("{status} {reason}"), &retry, &b);
        return Ok(Answer { status, down: b.len() as u64, cut: None });
    }
    // The service said 200 and bills it: from here on a failure cuts the answer, it does not
    // undo the request.
    let mut down = 0u64;
    let cut = relay_openai(&mut *conn, &rhead, leftover, &model, stream, stream && is_sse, client, &mut down).err();
    Ok(Answer { status, down, cut })
}

/// Passes a 200 answer of an OpenAI-format service on to the client, translated to Messages API
/// format: streamed as it arrives (`sse`), or read whole first. `down` counts the bytes written to
/// the client. A whole answer that cannot be read or translated gets a 502, since nothing of it
/// has reached the client yet; either way the error is returned.
#[allow(clippy::too_many_arguments)]
fn relay_openai(conn: &mut dyn Conn, rhead: &Head, leftover: Vec<u8>, model: &str, stream: bool, sse: bool, client: &mut TcpStream, down: &mut u64) -> io::Result<()> {
    if sse {
        client.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n")?;
        let mut tr = openai::StreamTranslator::new(model);
        let mut parser = openai::SseParser::default();
        let mut emit = |client: &mut TcpStream, s: String| -> io::Result<()> {
            if !s.is_empty() {
                client.write_all(s.as_bytes())?;
                client.flush()?;
                *down += s.len() as u64;
            }
            Ok(())
        };
        let mut done = false;
        for_each_body(conn, rhead, leftover, |bytes| {
            for data in parser.push(bytes) {
                if done { break; }
                if data.trim() == "[DONE]" {
                    done = true;
                    emit(client, tr.finish())?;
                } else if let Ok(v) = serde_json::from_str::<Value>(&data) {
                    emit(client, tr.feed(&v))?;
                }
            }
            Ok(())
        })?;
        if let Some(data) = parser.flush() {
            if data.trim() != "[DONE]" {
                if let Ok(v) = serde_json::from_str::<Value>(&data) { emit(client, tr.feed(&v))?; }
            }
        }
        return emit(client, tr.finish());
    }

    let mut whole = Vec::new();
    let read = for_each_body(conn, rhead, leftover, |b| {
        if whole.len() + b.len() > MAX_BODY { return Err(io::Error::other("response too large")); }
        whole.extend_from_slice(b);
        Ok(())
    });
    let v: Value = match read.and_then(|_| serde_json::from_slice(&whole).map_err(|_| io::Error::other("provider returned non-JSON"))) {
        Ok(v) => v,
        Err(e) => {
            respond(client, "502 Bad Gateway", "", &api_error("api_error", &format!("Secure ADE gateway: upstream error ({e})")));
            return Err(e);
        }
    };
    let msg = openai::from_chat_response(&v, model);
    let (ctype, text) = if stream { ("text/event-stream", openai::message_to_sse(&msg)) } else { ("application/json", msg.to_string()) };
    write!(client, "HTTP/1.1 200 OK\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}", text.len())?;
    *down = text.len() as u64;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    /// Fake provider: records the request it got and answers with the given raw response.
    fn fake_upstream(reply: &'static [u8]) -> (u16, Arc<Mutex<String>>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let seen = Arc::new(Mutex::new(String::new()));
        let s2 = seen.clone();
        std::thread::spawn(move || {
            for mut c in l.incoming().flatten() {
                let (h, rest) = read_head(&mut c).unwrap();
                let body = read_body(&mut c, rest, &h).unwrap();
                // read_head is strict (a bare LF is an error), like real servers.
                let mut text = format!("{} {}\n", h.method, h.target);
                for (k, v) in &h.headers { text.push_str(&format!("{}: {}\n", k.to_lowercase(), v)); }
                text.push_str(&String::from_utf8_lossy(&body));
                *s2.lock().unwrap() = text;
                let _ = c.write_all(reply);
            }
        });
        (port, seen)
    }

    fn send(port: u16, req: &str) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.write_all(req.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out
    }

    fn local_provider(id: &str, protocol: Protocol, auth: Auth, port: u16, path: &str) -> Provider {
        Provider {
            id: id.into(), name: id.into(), protocol, base_url: format!("http://127.0.0.1:{port}{path}"), auth,
            models: vec![], fast_model: None, local: true, max_completion_tokens: false, wire: Default::default(),
        }
    }

    fn gateway() -> (Gateway, Arc<Mutex<Vec<NetEvent>>>) {
        let events = Arc::new(Mutex::new(Vec::<NetEvent>::new()));
        let ev2 = events.clone();
        (Gateway::start(Arc::new(move |e| ev2.lock().unwrap().push(e))).unwrap(), events)
    }

    /// A billed request is heard as it leaves and as it ends (the core keeps the count of what may
    /// have cost money from these, PL-4): answered, it stays counted; refused by the service, it
    /// is given back. A request that never left (no key yet) and a free count_tokens are not heard.
    #[test]
    fn billed_requests_are_heard_as_they_leave_and_as_they_end() {
        let (ok_port, _) = fake_upstream(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\nevent: ping\ndata: {}\n\n");
        let (bad_port, _) = fake_upstream(b"HTTP/1.1 429 Too Many Requests\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}");
        let heard = Arc::new(Mutex::new(Vec::<(String, Call)>::new()));
        let h2 = heard.clone();
        let calls: CallSink = Arc::new(move |task: &str, call: Call| h2.lock().unwrap().push((task.to_string(), call)));
        let gw = Gateway::start_with(Arc::new(|_| {}), Some(calls)).unwrap();
        gw.register("tok-a", TaskNet { task_id: "ta".into(), allow: vec![], provider: "pa".into(), reasoning: Default::default(), paused: false, effort: None });
        gw.register("tok-b", TaskNet { task_id: "tb".into(), allow: vec![], provider: "pb".into(), reasoning: Default::default(), paused: false, effort: None });
        let post = |tok: &str, path: &str| send(gw.port, &format!("POST {path} HTTP/1.1\r\nHost: x\r\nx-api-key: {tok}\r\nContent-Length: 2\r\n\r\n{{}}"));
        assert!(post("tok-a", "/v1/messages").contains("no API key configured"));
        gw.set_route("pa", Some(Route::new(&local_provider("pa", Protocol::Anthropic, Auth::XApiKey, ok_port, ""), Some("k-a".into())).unwrap()));
        gw.set_route("pb", Some(Route::new(&local_provider("pb", Protocol::Anthropic, Auth::XApiKey, bad_port, ""), Some("k-b".into())).unwrap()));
        assert!(post("tok-a", "/v1/messages").starts_with("HTTP/1.1 200"));
        assert!(post("tok-a", "/v1/messages/count_tokens").starts_with("HTTP/1.1 200"));
        assert!(post("tok-b", "/v1/messages").starts_with("HTTP/1.1 429"));
        let got = heard.lock().unwrap().clone();
        assert_eq!(got, [("ta".to_string(), Call::Sent), ("ta".to_string(), Call::Answered), ("tb".to_string(), Call::Sent), ("tb".to_string(), Call::Failed)]);
    }

    /// A service that answers 200 and then streams `events` slowly, each request on its own
    /// thread, as long as its client reads.
    fn slow_upstream(head: &'static str, events: Vec<String>) -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut c in l.incoming().flatten() {
                let events = events.clone();
                std::thread::spawn(move || {
                    let (h, rest) = read_head(&mut c).unwrap();
                    let _ = read_body(&mut c, rest, &h);
                    let _ = c.write_all(head.as_bytes());
                    for e in events {
                        if c.write_all(e.as_bytes()).is_err() {
                            return;
                        }
                        std::thread::sleep(Duration::from_millis(40));
                    }
                });
            }
        });
        port
    }

    /// R-6, A2-1: billed is what the service's status says. A 200 answer whose client goes away
    /// after its first event (the host stopped, timed out or killed) stays Answered, on both
    /// protocols: the service bills it whatever the client does. Refused (429) or never there (no
    /// service listening) is Failed.
    #[test]
    fn an_answer_the_client_left_is_billed_all_the_same() {
        let anthropic: Vec<String> = (0..40)
            .map(|i| format!("event: content_block_delta\ndata: {{\"type\":\"content_block_delta\",\"index\":0,\"delta\":{{\"type\":\"text_delta\",\"text\":\"tok{i} \"}}}}\n\n"))
            .collect();
        let openai: Vec<String> = (0..40).map(|i| format!("data: {{\"id\":\"c\",\"choices\":[{{\"index\":0,\"delta\":{{\"content\":\"tok{i} \"}}}}]}}\n\n")).collect();
        let sse = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n";
        let (a_port, o_port) = (slow_upstream(sse, anthropic), slow_upstream(sse, openai));
        let (refusing, _) = fake_upstream(b"HTTP/1.1 429 Too Many Requests\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}");
        let closed = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let heard = Arc::new(Mutex::new(Vec::<(String, Call)>::new()));
        let h2 = heard.clone();
        let calls: CallSink = Arc::new(move |task: &str, call: Call| h2.lock().unwrap().push((task.to_string(), call)));
        let gw = Gateway::start_with(Arc::new(|_| {}), Some(calls)).unwrap();
        for (tok, provider, protocol, port) in [
            ("tok-a", "pa", Protocol::Anthropic, a_port),
            ("tok-o", "po", Protocol::Openai, o_port),
            ("tok-r", "pr", Protocol::Anthropic, refusing),
            ("tok-x", "px", Protocol::Anthropic, closed),
        ] {
            gw.register(tok, TaskNet { task_id: format!("t-{provider}"), allow: vec![], provider: provider.into(), reasoning: Default::default(), paused: false, effort: None });
            gw.set_route(provider, Some(Route::new(&local_provider(provider, protocol, Auth::XApiKey, port, ""), Some("k".into())).unwrap()));
        }
        let body = "{\"model\":\"m\",\"stream\":true,\"max_tokens\":8,\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}";
        let ask = |tok: &str| {
            let mut s = TcpStream::connect(("127.0.0.1", gw.port)).unwrap();
            s.write_all(format!("POST /v1/messages HTTP/1.1\r\nHost: x\r\nx-api-key: {tok}\r\nContent-Length: {}\r\n\r\n{body}", body.len()).as_bytes()).unwrap();
            s
        };
        let calls_of = |task: &str| {
            let end = Instant::now() + Duration::from_secs(20);
            while heard.lock().unwrap().iter().filter(|(t, _)| t == task).count() < 2 && Instant::now() < end {
                std::thread::sleep(Duration::from_millis(20));
            }
            heard.lock().unwrap().iter().filter(|(t, _)| t == task).map(|(_, c)| *c).collect::<Vec<Call>>()
        };
        for (tok, task) in [("tok-a", "t-pa"), ("tok-o", "t-po")] {
            // The client reads the status line and the first event of the answer, then goes away.
            let mut s = ask(tok);
            let mut got = Vec::new();
            let mut buf = [0u8; 4096];
            while !String::from_utf8_lossy(&got).contains("tok0") {
                let n = s.read(&mut buf).unwrap();
                assert!(n > 0, "{task}: the answer ended before its first event");
                got.extend_from_slice(&buf[..n]);
            }
            assert!(String::from_utf8_lossy(&got).starts_with("HTTP/1.1 200"), "{task}");
            drop(s);
            assert_eq!(calls_of(task), [Call::Sent, Call::Answered], "{task}: a 200 answer the client left is billed");
        }
        for (tok, task) in [("tok-r", "t-pr"), ("tok-x", "t-px")] {
            let mut s = ask(tok);
            let mut all = String::new();
            let _ = s.read_to_string(&mut all);
            assert_eq!(calls_of(task), [Call::Sent, Call::Failed], "{task}: {all}");
        }
    }

    #[test]
    fn gateway_swaps_token_for_key_and_enforces_proxy_rules() {
        let (up_port, seen) = fake_upstream(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\nevent: ping\ndata: {}\n\n");
        let (gw, events) = gateway();
        gw.register("tok-123", TaskNet { task_id: "t1".into(), allow: vec!["github.com".into()], provider: "anthropic".into(), reasoning: Default::default(), paused: false, effort: None });

        // Unknown token: rejected, nothing forwarded.
        let r = send(gw.port, "POST /v1/messages HTTP/1.1\r\nHost: x\r\nx-api-key: nope\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 401"), "{r}");

        // Valid token but the provider has no key/route yet.
        let r = send(gw.port, "POST /v1/messages HTTP/1.1\r\nHost: x\r\nx-api-key: tok-123\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.contains("no API key configured"), "{r}");

        let p = local_provider("anthropic", Protocol::Anthropic, Auth::XApiKey, up_port, "");
        gw.set_route("anthropic", Some(Route::new(&p, Some("sk-ant-REAL".into())).unwrap()));
        let r = send(gw.port, "POST /v1/messages?beta=true HTTP/1.1\r\nHost: x\r\nx-api-key: tok-123\r\nAuthorization: Bearer tok-123\r\nanthropic-version: 2023-06-01\r\nContent-Length: 13\r\n\r\n{\"model\":\"m\"}");
        assert!(r.starts_with("HTTP/1.1 200") && r.contains("event: ping"), "{r}");
        let got = seen.lock().unwrap().clone();
        assert!(got.starts_with("POST /v1/messages?beta=true"), "{got}");
        assert!(got.contains("x-api-key: sk-ant-REAL"), "{got}");
        assert!(!got.contains("tok-123"), "task token leaked upstream: {got}");
        assert!(!got.contains("authorization"), "{got}");
        assert!(got.contains("anthropic-version: 2023-06-01") && got.ends_with("{\"model\":\"m\"}"), "{got}");

        // Chunked request bodies pass through intact.
        let r = send(gw.port, "POST /v1/messages HTTP/1.1\r\nHost: x\r\nx-api-key: tok-123\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200"), "{r}");
        assert!(seen.lock().unwrap().ends_with("5\r\nhello\r\n0\r\n\r\n"));

        // Other endpoints are not reachable through the gateway.
        let r = send(gw.port, "GET /v1/organizations HTTP/1.1\r\nHost: x\r\nx-api-key: tok-123\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 404"), "{r}");

        // Proxy: no credentials -> 407; wrong host -> 403; wrong port -> 403; plain HTTP -> 403.
        assert!(send(gw.port, "CONNECT github.com:443 HTTP/1.1\r\nHost: github.com:443\r\n\r\n").starts_with("HTTP/1.1 407"));
        let auth = base64::engine::general_purpose::STANDARD.encode("ade:tok-123");
        assert!(send(gw.port, &format!("CONNECT example.com:443 HTTP/1.1\r\nProxy-Authorization: Basic {auth}\r\n\r\n")).starts_with("HTTP/1.1 403"));
        assert!(send(gw.port, &format!("CONNECT github.com:22 HTTP/1.1\r\nProxy-Authorization: Basic {auth}\r\n\r\n")).starts_with("HTTP/1.1 403"));
        assert!(send(gw.port, "GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\n\r\n").starts_with("HTTP/1.1 403"));

        gw.unregister("tok-123");
        let r = send(gw.port, "POST /v1/messages HTTP/1.1\r\nHost: x\r\nx-api-key: tok-123\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 401"), "token still valid after the task ended: {r}");

        let ev = events.lock().unwrap();
        assert!(ev.iter().any(|e| matches!(e, NetEvent::Model { status: 200, .. })));
        assert!(ev.iter().any(|e| matches!(e, NetEvent::Connect { decision, .. } if decision == "deny")));
    }

    /// The hold after an interrupt (docs/controls-spec.md §4.9, §6.7): while the task is paused its
    /// model requests (and token counts) are answered 400 with the model's sentence, nothing reaches
    /// the service, and the refusal is recorded under the core's code; once the hold is lifted they
    /// go through again. A token that is not registered is not touched by an update.
    #[test]
    fn a_paused_task_is_refused_until_the_hold_lifts() {
        let (up_port, seen) = fake_upstream(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}");
        let (gw, events) = gateway();
        gw.register("tok-p", TaskNet { task_id: "tp".into(), allow: vec![], provider: "anthropic".into(), reasoning: Default::default(), paused: false, effort: None });
        gw.set_route("anthropic", Some(Route::new(&local_provider("anthropic", Protocol::Anthropic, Auth::XApiKey, up_port, ""), Some("k".into())).unwrap()));
        gw.update("tok-p", |n| n.paused = true);
        gw.update("tok-none", |n| n.paused = true);
        for path in ["/v1/messages?beta=true", "/v1/messages/count_tokens?beta=true"] {
            let r = send(gw.port, &format!("POST {path} HTTP/1.1\r\nHost: x\r\nx-api-key: tok-p\r\nContent-Length: 13\r\n\r\n{{\"model\":\"m\"}}"));
            assert!(r.starts_with("HTTP/1.1 400") && r.contains("the user interrupted this task"), "{r}");
        }
        assert!(seen.lock().unwrap().is_empty(), "nothing reached the service");
        let refused = events.lock().unwrap().iter().filter(|e| matches!(e, NetEvent::Rejected { task_id: Some(t), reason, .. } if t == "tp" && reason == "net.gw.paused")).count();
        assert_eq!(refused, 2);
        gw.update("tok-p", |n| n.paused = false);
        let r = send(gw.port, "POST /v1/messages HTTP/1.1\r\nHost: x\r\nx-api-key: tok-p\r\nContent-Length: 13\r\n\r\n{\"model\":\"m\"}");
        assert!(r.starts_with("HTTP/1.1 200"), "{r}");
        assert!(seen.lock().unwrap().ends_with("{\"model\":\"m\"}"));
    }

    #[test]
    fn third_party_anthropic_provider_gets_bearer_and_path_prefix() {
        let (up_port, seen) = fake_upstream(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}");
        let (gw, _) = gateway();
        gw.register("tok-ds", TaskNet { task_id: "t2".into(), allow: vec![], provider: "deepseek".into(), reasoning: Default::default(), paused: false, effort: None });
        let p = local_provider("deepseek", Protocol::Anthropic, Auth::Bearer, up_port, "/anthropic");
        gw.set_route("deepseek", Some(Route::new(&p, Some("sk-ds-REAL".into())).unwrap()));
        let r = send(gw.port, "POST /v1/messages HTTP/1.1\r\nHost: x\r\nx-api-key: tok-ds\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 200"), "{r}");
        let got = seen.lock().unwrap().clone();
        assert!(got.starts_with("POST /anthropic/v1/messages"), "{got}");
        assert!(got.contains("authorization: Bearer sk-ds-REAL") && !got.contains("x-api-key") && !got.contains("tok-ds"), "{got}");
    }

    #[test]
    fn openai_provider_is_translated_both_ways() {
        // Chunked SSE answer: text, then a tool call split across chunks, usage, [DONE].
        let lines = [
            r#"{"id":"c1","choices":[{"index":0,"delta":{"role":"assistant","content":"Reading."}}]}"#,
            r#"{"id":"c1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"Read","arguments":"{\"file"}}]}}]}"#,
            r#"{"id":"c1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"_path\":\"a.txt\"}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":12,"completion_tokens":5}}"#,
            "[DONE]",
        ];
        let mut raw = String::from("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n");
        for l in lines {
            let ev = format!("data: {l}\n\n");
            raw += &format!("{:x}\r\n{ev}\r\n", ev.len());
        }
        raw += "0\r\n\r\n";
        let sse: &'static [u8] = Box::leak(raw.into_bytes().into_boxed_slice());
        let (up_port, seen) = fake_upstream(sse);
        let (gw, events) = gateway();
        // The provider lists three effort levels for the model: the request's "max" goes out as the
        // highest of them, as reasoning_effort.
        let levels = BTreeMap::from([("gpt-x".to_string(), vec![Effort::Low, Effort::Medium, Effort::High])]);
        gw.register("tok-oa", TaskNet { task_id: "t3".into(), allow: vec![], provider: "oa".into(), reasoning: levels, paused: false, effort: None });
        let mut p = local_provider("oa", Protocol::Openai, Auth::Bearer, up_port, "/v1");
        p.max_completion_tokens = true;
        gw.set_route("oa", Some(Route::new(&p, Some("sk-oa-REAL".into())).unwrap()));

        let req = r#"{"model":"gpt-x","max_tokens":100,"stream":true,"system":"sys","output_config":{"effort":"max"},"messages":[{"role":"user","content":"hi"}],"tools":[{"name":"Read","description":"r","input_schema":{"type":"object"}}]}"#;
        let r = send(gw.port, &format!("POST /v1/messages HTTP/1.1\r\nHost: x\r\nx-api-key: tok-oa\r\nContent-Length: {}\r\n\r\n{req}", req.len()));
        assert!(r.starts_with("HTTP/1.1 200") && r.contains("text/event-stream"), "{r}");
        let got = seen.lock().unwrap().clone();
        assert!(got.starts_with("POST /v1/chat/completions"), "{got}");
        assert!(got.contains("authorization: Bearer sk-oa-REAL") && !got.contains("tok-oa"), "{got}");
        let body: Value = serde_json::from_str(got.split_once("\n{").map(|(_, b)| format!("{{{b}")).unwrap().as_str()).unwrap();
        assert_eq!(body["messages"][0]["role"], "system");
        assert_eq!(body["max_completion_tokens"], 100);
        assert_eq!(body["reasoning_effort"], "high");
        assert!(body.get("output_config").is_none());
        assert_eq!(body["tools"][0]["function"]["name"], "Read");

        let events_out: Vec<Value> = r.split("\r\n\r\n").nth(1).unwrap().split("\n\n").filter(|s| !s.is_empty())
            .map(|e| serde_json::from_str(e.split_once("data: ").unwrap().1).unwrap()).collect();
        let kinds: Vec<&str> = events_out.iter().map(|e| e["type"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["message_start", "content_block_start", "content_block_delta", "content_block_stop", "content_block_start", "content_block_delta", "content_block_delta", "content_block_stop", "message_delta", "message_stop"]);
        let args: String = events_out[5..7].iter().map(|e| e["delta"]["partial_json"].as_str().unwrap()).collect();
        assert_eq!(serde_json::from_str::<Value>(&args).unwrap()["file_path"], "a.txt");
        assert_eq!(events_out[8]["delta"]["stop_reason"], "tool_use");

        // count_tokens is answered locally (Claude Code then estimates).
        let r = send(gw.port, "POST /v1/messages/count_tokens HTTP/1.1\r\nHost: x\r\nx-api-key: tok-oa\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 404"), "{r}");
        assert!(events.lock().unwrap().iter().any(|e| matches!(e, NetEvent::Model { status: 200, provider, .. } if provider == "oa")));
    }

    #[test]
    fn openai_errors_map_to_anthropic_errors() {
        let (up_port, _) = fake_upstream(b"HTTP/1.1 429 Too Many Requests\r\nContent-Type: application/json\r\nretry-after: 7\r\nContent-Length: 39\r\nConnection: close\r\n\r\n{\"error\":{\"message\":\"quota exceeded\"}}\n");
        let (gw, _) = gateway();
        gw.register("tok-e", TaskNet { task_id: "t4".into(), allow: vec![], provider: "oa".into(), reasoning: Default::default(), paused: false, effort: None });
        let p = local_provider("oa", Protocol::Openai, Auth::Bearer, up_port, "/v1");
        gw.set_route("oa", Some(Route::new(&p, Some("k".repeat(10))).unwrap()));
        let req = r#"{"model":"m","max_tokens":5,"messages":[{"role":"user","content":"hi"}]}"#;
        let r = send(gw.port, &format!("POST /v1/messages HTTP/1.1\r\nHost: x\r\nx-api-key: tok-e\r\nContent-Length: {}\r\n\r\n{req}", req.len()));
        assert!(r.starts_with("HTTP/1.1 429") && r.contains("retry-after: 7") && r.contains("rate_limit_error") && r.contains("quota exceeded"), "{r}");
    }

    #[test]
    fn head_with_bare_line_feed_is_refused() {
        let ok = b"POST /v1/messages HTTP/1.1\r\nHost: x\r\nx-api-key: t\r\n\r\n{}";
        assert!(read_head(&mut &ok[..]).is_ok());
        for bad in [
            &b"POST /v1/messages HTTP/1.1\r\nHost: x\r\nx-api-key: t\nX-Smuggled: 1\r\n\r\n"[..],
            &b"POST /v1/messages HTTP/1.1\r\nHost: x\rX: 1\r\n\r\n"[..],
            &b"POST /v1/messages HTTP/1.1\r\nHost: x\x00\r\n\r\n"[..],
        ] {
            assert!(read_head(&mut &bad[..]).is_err(), "{}", String::from_utf8_lossy(bad));
        }
    }

    #[test]
    fn dechunker_handles_split_input() {
        let raw = b"4\r\nWiki\r\n5;ext=1\r\npedia\r\n0\r\nX-Trailer: 1\r\n\r\nEXTRA";
        for split in 1..raw.len() {
            let mut d = Dechunker::default();
            let mut out = Vec::new();
            let a = d.push(&raw[..split], &mut out).unwrap();
            let b = d.push(&raw[split..], &mut out).unwrap();
            assert_eq!(out, b"Wikipedia", "split at {split}");
            assert!(d.done());
            assert_eq!(a + b, raw.len() - 5, "split at {split}");
        }
    }

    /// What an OpenAI-format request's effort becomes: fitted into the model's levels, by the
    /// model's normalized name; nothing without an effort, without levels, or when none fits.
    #[test]
    fn reasoning_effort_follows_the_providers_levels() {
        let task = TaskNet {
            task_id: "t".into(), allow: vec![], provider: "oa".into(),
            reasoning: BTreeMap::from([("gpt-x".to_string(), vec![Effort::Medium, Effort::High]), ("gpt-y".to_string(), vec![])]),
            paused: false,
            effort: None,
        };
        let req = |model: &str, effort: Value| serde_json::json!({ "model": model, "output_config": { "effort": effort } });
        assert_eq!(reasoning_effort(&task, &req("gpt-x", "max".into())), Some("high"));
        assert_eq!(reasoning_effort(&task, &req("gpt-x", "medium".into())), Some("medium"));
        assert_eq!(reasoning_effort(&task, &req("gpt-x[1m]", "high".into())), Some("high"));
        assert_eq!(reasoning_effort(&task, &req("gpt-x", "low".into())), None, "below every level");
        assert_eq!(reasoning_effort(&task, &req("gpt-x", "extreme".into())), None);
        assert_eq!(reasoning_effort(&task, &req("gpt-y", "high".into())), None, "an empty list sends none");
        assert_eq!(reasoning_effort(&task, &req("gpt-z", "high".into())), None, "a model without levels");
        assert_eq!(reasoning_effort(&task, &serde_json::json!({ "model": "gpt-x" })), None, "no effort asked");
    }

    /// §7.1, §12.3: a request whose body names no effort (a runtime that sends none) goes out with the task's own, fitted
    /// into the model's levels; one the body names wins.
    #[test]
    fn reasoning_effort_from_the_task_when_the_body_has_none() {
        let task = TaskNet {
            task_id: "t".into(), allow: vec![], provider: "oa".into(), reasoning: BTreeMap::from([("gpt-x".to_string(), vec![Effort::Medium, Effort::High])]),
            paused: false, effort: Some(Effort::Max),
        };
        let bare = serde_json::json!({ "model": "gpt-x" });
        assert_eq!(reasoning_effort(&task, &bare), Some("high"), "the task's max, fitted");
        assert_eq!(reasoning_effort(&task, &serde_json::json!({ "model": "gpt-x", "output_config": { "effort": "medium" } })), Some("medium"), "the body's own wins");
        assert_eq!(reasoning_effort(&TaskNet { effort: None, ..task.clone() }, &bare), None, "neither names one");
    }

    #[test]
    fn public_address_filter() {
        for ip in ["127.0.0.1", "10.1.2.3", "192.168.1.1", "172.16.0.1", "169.254.1.1", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1"] {
            assert!(!is_public(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["140.82.112.3", "104.16.0.1", "2606:4700::1111"] {
            assert!(is_public(ip.parse().unwrap()), "{ip}");
        }
        assert!(host_allowed(&["github.com".into()], "api.github.com"));
        assert!(!host_allowed(&["github.com".into()], "evilgithub.com"));
    }

    /// An upstream whose answer arrives in the reads given (a TCP or TLS read may end anywhere).
    struct Reads(std::collections::VecDeque<Vec<u8>>);
    impl Read for Reads {
        fn read(&mut self, b: &mut [u8]) -> io::Result<usize> {
            let Some(c) = self.0.pop_front() else { return Ok(0) };
            b[..c.len()].copy_from_slice(&c);
            Ok(c.len())
        }
    }
    impl Write for Reads {
        fn write(&mut self, b: &[u8]) -> io::Result<usize> {
            Ok(b.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    /// A4-9: the status is read from the whole status line, wherever the reads of the answer end
    /// (a 2xx is what makes a request billed), and the client gets the answer byte for byte. An
    /// answer that ends inside its status line is passed on as it came.
    #[test]
    fn the_status_is_read_from_the_whole_status_line_wherever_the_reads_end() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut far = TcpStream::connect(l.local_addr().unwrap()).unwrap();
        let (mut client, _) = l.accept().unwrap();
        far.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let full = b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\n\r\nevent: message_start\ndata: {}\n\n".to_vec();
        let line_end = full.iter().position(|&b| b == b'\n').unwrap();
        let mut cases: Vec<Vec<Vec<u8>>> = vec![vec![full.clone()]];
        for split in 1..full.len() {
            cases.push(vec![full[..split].to_vec(), full[split..].to_vec()]);
        }
        // One byte a read up to past the line's end.
        cases.push(full[..line_end + 2].iter().map(|b| vec![*b]).chain([full[line_end + 2..].to_vec()]).collect());
        for reads in cases {
            let first = reads[0].len();
            let mut up = Reads(reads.into());
            let a = exchange(&mut up, b"POST /v1/messages HTTP/1.1\r\n\r\n", b"{}", &mut client).unwrap();
            assert_eq!((a.status, a.down, a.cut.is_none()), (200, full.len() as u64, true), "first read of {first} bytes");
            let mut got = vec![0u8; full.len()];
            far.read_exact(&mut got).unwrap();
            assert_eq!(got, full, "first read of {first} bytes");
        }
        // Cut inside the status line: what came is passed on; its status is what it holds.
        for (part, status) in [(&b"HTTP/1.1 20"[..], 20), (&b"HTTP/1."[..], 0), (&b"HTTP/1.1 503 Busy"[..], 503)] {
            let mut up = Reads(vec![part.to_vec()].into());
            let a = exchange(&mut up, b"POST /v1/messages HTTP/1.1\r\n\r\n", b"{}", &mut client).unwrap();
            assert_eq!((a.status, a.down), (status, part.len() as u64), "{}", String::from_utf8_lossy(part));
            let mut got = vec![0u8; part.len()];
            far.read_exact(&mut got).unwrap();
            assert_eq!(got, part);
        }
        assert_eq!(status_of(b"HTTP/1.1 404 Not Found\r\nx: 200\r\n"), 404);
        assert_eq!(status_of(b"garbage\n200"), 0);
    }
}
