//! Agent runtimes (docs/runtime-spec.md §4, §11): the registry of entries, detection on Windows,
//! versions and ranges, the status cache, the doctor's rows, install plans and the install console.
//!
//! MR.1 reads the fields of §4.2 this milestone uses; MR.4 adds `tools` (the entry's tool map, which must be loaded);
//! MR.5 `capabilities` (required, with the field rules of §2.2 and §4.2; caps.rs reads them) and the kit's measured
//! coverage per tested version. Every `v2` entry is started through its `adapter` (MR.2: lib.rs `start_adapter`). MR.6
//! resolves each task's runtime and auth mode (`resolve`, §8.3), reads `auth.prefer`, `auth.own_login`, `isolation` per
//! mode and `scratch_paths`, and keeps each runtime's own-login probe (its sign-in and its own models). MR.8 adds the
//! `acp` entries: the core starts the ACP adapter for them (`ACP_ADAPTER`), relays their `models`, `controls` and
//! `config` sections (`mapping`, with the field rules of §4.4), and reads the ACP catalogue snapshot (§4.1, `Catalogue`).
//!
//! Nothing here starts a process unasked: detection reads files and, where an entry's version rule
//! runs the program, runs it once per file time and size (the cache); the probe and the install
//! console are the core's (lib.rs), on the user's request.

use crate::action::{Class, ToolMaps};
use crate::caps::{self, Caps, Level};
use crate::msg;
use crate::msg::Msg;
use crate::policy::QuestionsCap;
use semver::{Op as Cmp, Version, VersionReq};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

// ------------------------------------------------------------------------------------- constants

/// The entry format this core reads (§4.2 `schema`).
pub const ENTRY_SCHEMA: u64 = 1;
/// The built-in entries, compiled in, in the order of Appendix D (§4.1): this order breaks ties.
pub const BUILTIN: &[(&str, &str)] = &[
    ("claude-code.json", include_str!("../runtimes/claude-code.json")),
    ("pi.json", include_str!("../runtimes/pi.json")),
    ("opencode.json", include_str!("../runtimes/opencode.json")),
    ("gemini.json", include_str!("../runtimes/gemini.json")),
    ("codex.json", include_str!("../runtimes/codex.json")),
    ("goose.json", include_str!("../runtimes/goose.json")),
];
/// The ACP catalogue: a snapshot of the ACP registry, compiled in and never fetched at run time (§4.1).
pub const ACP_CATALOGUE: &str = include_str!("../runtimes/acp-registry.json");
/// The adapter the core starts for an `acp` entry, which has none of its own (§4.2 field rules, §5.3): the generic ACP
/// adapter on the app's Node.
pub const ACP_ADAPTER: (&str, &[&str]) = ("{node}", &["{adapters}/acp/main.ts"]);
/// The ACP version the ACP adapter speaks (§12.5 item 8: ACP v1 only); an `acp` entry names it (`compat.acp_protocol`).
pub const ACP_PROTOCOL: u64 = 1;
/// An `acp` entry's sections the ACP adapter reads (§3.4 `init.runtime.mapping`, §4.4), relayed as the entry writes them.
pub const ACP_MAPPING: &[&str] = &["models", "controls", "config"];
/// Claude Code: the runtime every record written before the runtime step ran on (§10.3, D27: a stored run, stage or
/// auto-denial without a runtime is its), and the test pin's runtime (§11.7).
pub const HOST_RUNTIME: &str = "claude-code";
/// A task's folder for its runtime's own state (`init.runtime.state_dir`, §10.3): `runtime-state`, but for the runtimes
/// whose folder had another name before this step, which keep it.
pub const STATE_DIR: &str = "runtime-state";
pub const STATE_DIRS_KEPT: &[(&str, &str)] = &[("claude-code", "claude-config")];
/// The name of runtime `id`'s state folder in a task's folder.
pub fn state_dir_name(id: &str) -> &'static str {
    STATE_DIRS_KEPT.iter().find(|(r, _)| *r == id).map_or(STATE_DIR, |(_, d)| *d)
}
/// The model formats the gateway serves (§4.2: `auth.gateway.formats` must be among them; F14).
pub const GATEWAY_FORMATS: &[&str] = &["anthropic"];
/// The longest entry id (§4.2: `[a-z0-9-]{1,40}`).
pub const ID_MAX: usize = 40;
/// Characters of a monogram (§4.2 `glyph.text`).
pub const GLYPH_CHARS: usize = 2;
/// The largest OKLCH hue angle.
pub const HUE_MAX: f64 = 360.0;
/// The key of `auth.own_login.hosts` whose hosts every provider of the entry reaches (an agent that names no provider,
/// and the hosts a user adds from a refusal, R1).
pub const OWN_HOSTS_ANY: &str = "*";
/// The doctor's row that says an own-login entry lists no host of its own (R1).
pub const OWN_HOSTS_ROW: &str = "own_hosts";
/// The `{name}` placeholders of §4.2; `%NAME%` comes from the environment.
pub const PLACEHOLDERS: &[&str] = &["node", "runner", "adapters", "exe", "exe_dir", "state_dir", "cwd", "gateway", "token", "model", "provider"];
/// Where a `version` rule may read the version without starting anything (§11.1).
pub const VERSION_FROM: &[&str] = &["package_json"];
/// The scheme of a URL an entry may name (docs, links, an installer's source): the core opens only these.
pub const URL_SCHEME: &str = "https://";
/// The folder of user entries, the status cache and the install consoles' exit files: `<data_dir>/runtimes`.
pub const RUNTIMES_DIR: &str = "runtimes";
/// The folder of the user's and integrators' tool maps, in `RUNTIMES_DIR` (§1.6: beside their entries, as the built-in
/// maps are beside the built-in entries).
pub const MAPS_DIR: &str = "tools";
/// The status cache (§11.2), in `RUNTIMES_DIR`; not an entry.
pub const STATUS_FILE: &str = "status.json";
/// The file name an imported entry gets in `RUNTIMES_DIR`: this prefix, its id, `.json`.
pub const IMPORTED_PREFIX: &str = "entry-";
/// The app's runtime settings (§4.1 `runtime_paths`, the app default), in the data folder.
pub const SETTINGS_FILE: &str = "settings.json";
/// An install console's exit file, in `RUNTIMES_DIR`: `install-<runtime>.exit` (§11.3).
pub const EXIT_FILE_PREFIX: &str = "install-";
pub const EXIT_FILE_SUFFIX: &str = ".exit";
/// How long a version read may take; a program that does not answer in time has no version.
pub const VERSION_WAIT: Duration = Duration::from_secs(20);
/// How long `npm prefix -g` may take (§11.1).
pub const NPM_WAIT: Duration = Duration::from_secs(30);
/// How long the doctor's probe waits for the runtime's handshake (§11.2 `PROBE_WAIT`): starting Node,
/// the SDK and the runtime takes seconds; this leaves room for a slow, busy machine.
pub const PROBE_WAIT: Duration = Duration::from_secs(90);
/// How often detection runs again while an install console is open (§11.3 `INSTALL_POLL`).
pub const INSTALL_POLL: Duration = Duration::from_secs(2);
/// How often a process the core waits for is looked at.
pub const PROCESS_POLL: Duration = Duration::from_millis(25);
/// Bytes kept of what a version read or `npm prefix -g` printed.
pub const OUTPUT_MAX: u64 = 64 * 1024;
/// Characters of a check's evidence (a version's output, the runtime's own words).
pub const EVIDENCE_CHARS: usize = 2000;
/// Model names listed in the `models` row's evidence.
pub const EVIDENCE_MODELS: usize = 12;
/// The label of an install method, by its id (catalog keys); another method is labelled by its id.
pub const METHOD_LABELS: &[(&str, &str)] = &[
    ("native", "install.method.powershell"),
    ("installer", "install.method.powershell"),
    ("winget", "install.method.winget"),
    ("npm", "install.method.npm"),
];
/// The label of a method that is a download page only.
pub const LINK_LABEL: &str = "install.method.link";
/// A method's `changes` (§11.3): its folder and PATH, written `folder:<path>` and `path_user`.
pub const CHANGE_FOLDER: &str = "folder:";
pub const CHANGE_PATH_USER: &str = "path_user";
/// Where Windows keeps the machine's environment.
pub const MACHINE_ENV_KEY: &str = r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment";
/// Where Windows keeps the user's environment.
pub const USER_ENV_KEY: &str = "Environment";
/// The extensions a search of PATH tries when PATHEXT is not set.
pub const PATHEXT_DEFAULT: &str = ".COM;.EXE;.BAT;.CMD";

// ----------------------------------------------------------------------------------- the entry

/// A text of the registry: a catalog key of a built-in entry, or an entry's own words (shown as data).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Text {
    Key { key: String },
    Data { data: Value },
}

impl Text {
    pub fn key(k: &str) -> Text {
        Text::Key { key: k.to_string() }
    }
    pub fn data(s: &str) -> Text {
        Text::Data { data: Value::String(s.to_string()) }
    }
}

/// A runtime's monogram and the OKLCH hue of its squircle (D19: no vendor logos).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Glyph {
    pub text: String,
    pub hue: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Proto {
    V2,
    Acp,
}

/// How a runtime gets its model (§11.5).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Gateway,
    OwnLogin,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Shell {
    Powershell,
    Cmd,
}

impl Shell {
    pub fn name(self) -> &'static str {
        match self {
            Shell::Powershell => "powershell",
            Shell::Cmd => "cmd",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scheme {
    #[default]
    Semver,
    Opaque,
}

/// A version newer than every tested one: runs after the probe passed, or is refused (§4.2).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Newer {
    #[default]
    Probe,
    Block,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Adapter {
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Pointer {
    pub file: String,
    pub path: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct NpmEntry {
    pub package: String,
    pub entry: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct NpmBin {
    pub package: String,
    pub bin: String,
}

/// One detection rule (§11.1): exactly one of `path`, `pointer`, `npm`, `npm_bin`, `on_path`.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct DetectRule {
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub pointer: Option<Pointer>,
    #[serde(default)]
    pub npm: Option<NpmEntry>,
    #[serde(default)]
    pub npm_bin: Option<NpmBin>,
    #[serde(default)]
    pub on_path: Option<String>,
    /// The runner a `.js` program needs, a key of `agent.runners`.
    #[serde(default)]
    pub runner: Option<String>,
    /// The install source the Agents page names (native, winget, npm, managed, path, or the entry's word).
    #[serde(default)]
    pub source: Option<String>,
}

impl DetectRule {
    fn kinds(&self) -> usize {
        [self.path.is_some(), self.pointer.is_some(), self.npm.is_some(), self.npm_bin.is_some(), self.on_path.is_some()].into_iter().filter(|x| *x).count()
    }
}

/// Where a runner is found (§11.1 "Runners"): exactly one of `path`, `on_path` (with `min`), `app`.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct RunnerRule {
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub on_path: Option<String>,
    #[serde(default)]
    pub min: Option<String>,
    #[serde(default)]
    pub app: Option<String>,
}

/// How the version is read (§11.1): from the package's `package.json`, or by running the program.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct VersionRule {
    #[serde(default)]
    pub from: Option<String>,
    #[serde(default)]
    pub args: Option<Vec<String>>,
    #[serde(default)]
    pub pattern: Option<String>,
    #[serde(default)]
    pub scheme: Scheme,
}

/// A version the kit tested, with the gate coverage it measured (§2.2 "Measured"; a coverage map as `gate.coverage`
/// writes one). The kit's app tool limit (`app_tool_max_s`) is kept as written.
#[derive(Debug, Clone, Deserialize)]
pub struct Tested {
    pub version: String,
    #[serde(default)]
    pub coverage: Option<Value>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Compat {
    #[serde(default)]
    pub range: Option<String>,
    #[serde(default)]
    pub tested: Vec<Tested>,
    #[serde(default)]
    pub newer: Newer,
    /// The ACP version an `acp` entry's agent speaks (D.3): `ACP_PROTOCOL`, the one the ACP adapter speaks.
    #[serde(default)]
    pub acp_protocol: Option<u64>,
}

/// An install, update, sign-in or setup method (§4.2, §11.3): `{args}` (the detected program run
/// with them) or `{shell, command}`, or, for an install, a `link` to a download page. An install
/// method's `source` is the URL its script comes from; an update method's is the install source it
/// updates (native, winget, npm, …).
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Method {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub args: Option<Vec<String>>,
    #[serde(default)]
    pub shell: Option<Shell>,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub link: Option<String>,
    #[serde(default)]
    pub docs: Option<String>,
    #[serde(default)]
    pub publisher: Option<String>,
    #[serde(default)]
    pub changes: Vec<String>,
    #[serde(default)]
    pub needs: Vec<String>,
    #[serde(default)]
    pub auto_updates: Option<bool>,
    #[serde(default)]
    pub interactive: bool,
    /// The source cannot replace the program while it runs (WinGet, W32).
    #[serde(default)]
    pub busy_blocks: bool,
    /// A sign-in per provider (E17): the providers it signs in to.
    #[serde(default)]
    pub providers: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Agent {
    #[serde(default)]
    pub detect: Vec<DetectRule>,
    #[serde(default)]
    pub runners: BTreeMap<String, Vec<RunnerRule>>,
    pub version: VersionRule,
    #[serde(default)]
    pub compat: Compat,
    #[serde(default)]
    pub launch: Option<Value>,
    #[serde(default)]
    pub ask_all: Option<Value>,
    #[serde(default)]
    pub install: Vec<Method>,
    #[serde(default)]
    pub update: Vec<Method>,
    #[serde(default)]
    pub login: Option<Method>,
    #[serde(default)]
    pub setup: Vec<Method>,
    pub docs: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct GatewaySpec {
    #[serde(default)]
    pub formats: Vec<String>,
    /// Hosts it calls directly for other than model requests (W33).
    #[serde(default)]
    pub side_hosts: Vec<String>,
}

/// Own-login mode's data (§4.2 `auth.own_login`, §7.2): the hosts each provider of the runtime calls, by the provider's
/// id; an own-login task's allowlist gains those of its provider (all of them when the task names none).
#[derive(Debug, Clone, Default, Deserialize)]
pub struct OwnLoginSpec {
    #[serde(default)]
    pub hosts: BTreeMap<String, Vec<String>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AuthSpec {
    pub modes: Vec<Mode>,
    #[serde(default)]
    pub prefer: Vec<Mode>,
    #[serde(default)]
    pub gateway: Option<GatewaySpec>,
    #[serde(default)]
    pub own_login: Option<OwnLoginSpec>,
}

impl AuthSpec {
    /// The order the modes are tried in when nothing names one (§8.3 step 2): `prefer`, then the modes it leaves out.
    pub fn order(&self) -> Vec<Mode> {
        let mut out = self.prefer.clone();
        out.extend(self.modes.iter().filter(|m| !self.prefer.contains(m)));
        out
    }

    /// The hosts an own-login task on `provider` reaches directly (§7.2): that provider's and those listed for any provider
    /// (`OWN_HOSTS_ANY`), or every provider's when the task names none.
    pub fn own_hosts(&self, provider: Option<&str>) -> Vec<String> {
        let hosts = self.own_login.as_ref().map(|o| &o.hosts);
        let mut out: Vec<String> =
            hosts.into_iter().flatten().filter(|(p, _)| p.as_str() == OWN_HOSTS_ANY || provider.is_none_or(|x| x == p.as_str())).flat_map(|(_, h)| h.iter().cloned()).collect();
        out.sort();
        out.dedup();
        out
    }

    /// The hosts a gateway-mode task's runtime calls directly for other than model requests (W33, §7.1).
    pub fn side_hosts(&self) -> Vec<String> {
        self.gateway.as_ref().map(|g| g.side_hosts.clone()).unwrap_or_default()
    }
}

/// What of the user's and the repository's agent configuration loads in one auth mode (D23), by the
/// part names of §4.2; `skips`: the parts of this runtime that stay out (the Agents page's sentence).
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Profile {
    #[serde(default)]
    pub loads: Vec<String>,
    #[serde(default)]
    pub skips: Vec<String>,
}

/// One registry entry (§4.2).
#[derive(Debug, Clone, Deserialize)]
pub struct Entry {
    pub schema: u64,
    pub id: String,
    /// Built-ins: a catalog key.
    #[serde(default)]
    pub name_key: Option<String>,
    /// User entries: "…" or {"zh-CN": "…", "en": "…"} (shown as data).
    #[serde(default)]
    pub name: Option<Value>,
    pub glyph: Glyph,
    pub protocol: Proto,
    #[serde(default)]
    pub adapter: Option<Adapter>,
    pub agent: Agent,
    pub auth: AuthSpec,
    #[serde(default)]
    pub isolation: BTreeMap<Mode, Profile>,
    #[serde(default)]
    pub models: Option<Value>,
    #[serde(default)]
    pub protected_paths: Vec<String>,
    #[serde(default)]
    pub scratch_paths: Vec<String>,
    #[serde(default)]
    pub env_pass: Vec<String>,
    /// A user entry that replaces this built-in entry (§4.1).
    #[serde(default)]
    pub overrides: Option<String>,
    /// What the runtime can do (§2.1), as declared: required (the field rules), read through `declared` (caps.rs).
    #[serde(default)]
    pub capabilities: Option<Value>,
    /// The id of the tool map that classes the runtime's calls (§1.6); it must be loaded (`Registry::load`).
    pub tools: String,
    /// An `acp` entry's option mappings (§4.4): the session's config options for the core's controls.
    #[serde(default)]
    pub controls: Option<Value>,
    /// An `acp` entry's recipe for the configuration the ACP adapter injects into its agent (§5.3 `ask_all`, §7.1 the
    /// gateway, §2.3 the restrictions): `check_config`'s fields. The core relays it with `models` and `controls`.
    #[serde(default)]
    pub config: Option<Value>,
}

impl Entry {
    pub fn name(&self) -> Text {
        match (&self.name, &self.name_key) {
            (Some(v), _) => Text::Data { data: v.clone() },
            (None, Some(k)) => Text::key(k),
            (None, None) => Text::data(&self.id),
        }
    }

    pub fn offers(&self, m: Mode) -> bool {
        self.auth.modes.contains(&m)
    }

    /// The declared capabilities (§2.1), which every loaded entry has (`check`).
    pub fn declared(&self) -> &Value {
        self.capabilities.as_ref().expect("checked: capabilities is required")
    }

    /// The adapter the core starts for this runtime (§3.1): a `v2` entry's own, the ACP adapter for an `acp` entry.
    pub fn adapter(&self) -> Adapter {
        match self.protocol {
            Proto::V2 => self.adapter.clone().expect("checked: a v2 entry has its adapter"),
            Proto::Acp => Adapter { command: ACP_ADAPTER.0.into(), args: ACP_ADAPTER.1.iter().map(|a| a.to_string()).collect(), env: BTreeMap::new() },
        }
    }

    /// What `init.runtime.mapping` carries (§3.4): an `acp` entry's `models`, `controls` and `config` sections, those it
    /// has; nothing for a `v2` entry, whose adapter takes the core's model and controls itself (§4.4).
    pub fn mapping(&self) -> Option<Value> {
        (self.protocol == Proto::Acp).then(|| {
            let mut out = serde_json::Map::new();
            for (k, v) in ACP_MAPPING.iter().zip([&self.models, &self.controls, &self.config]) {
                if let Some(v) = v {
                    out.insert(k.to_string(), v.clone());
                }
            }
            Value::Object(out)
        })
    }
}

pub fn valid_id(id: &str) -> bool {
    (1..=ID_MAX).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// A provider of a runtime's own sign-in (`pi auth login <provider>`, E17): `[a-z0-9._-]`, as long as an entry id.
pub fn valid_provider_id(p: &str) -> bool {
    (1..=ID_MAX).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_' | b'.'))
}

// ---------------------------------------------------------------------------------- the choice

/// A runtime one level of the resolution names (§8.3): a role's, a project's, a pipeline stage's or a lane's 「Agent」, the
/// app default; optionally with the auth mode it runs in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Choice {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auth: Option<Mode>,
}

/// Where a task's runtime came from (§8.2 `agent.source.*`): the level of the resolution that named it, or `first`, the
/// first ready runtime in registry order when no level names one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    Task,
    Lane,
    Stage,
    Role,
    Project,
    App,
    #[serde(rename = "first_ready")]
    First,
}

/// The tool map of `HOST_RUNTIME`'s built-in entry: what classes a record from before the runtime step (§10.3).
pub fn host_map() -> &'static str {
    static M: OnceLock<String> = OnceLock::new();
    M.get_or_init(|| BUILTIN.iter().map(|(_, t)| parse_entry(t).expect("a built-in entry")).find(|e| e.id == HOST_RUNTIME).map(|e| e.tools).expect("the host runtime's built-in entry"))
}

/// The levels in the order they are asked (§8.3: task > lane or stage > role > project > app default).
pub type Levels = Vec<(Source, Option<Choice>)>;

/// The resolved runtime and auth mode of a task (§8.3 steps 1 and 2), and where the choice came from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Resolved {
    pub runtime: String,
    pub auth: Mode,
    pub source: Source,
}

/// What the resolution knows of one runtime: whether it can run a task now (found, in range, launched or tested), and in
/// which of its auth modes, in the order its entry tries them (`AuthSpec::order`).
#[derive(Debug, Clone, PartialEq)]
pub struct Ready {
    pub id: String,
    pub runtime: bool,
    pub modes: Vec<(Mode, bool)>,
}

impl Ready {
    /// The mode a level names, if this runtime is ready in it; else the first of its order that is ready.
    fn mode(&self, named: Option<Mode>) -> Option<Mode> {
        let ok = |m: Mode| self.runtime && self.modes.iter().any(|(x, r)| *x == m && *r);
        match named {
            Some(m) => ok(m).then_some(m),
            None => self.modes.iter().map(|(m, _)| *m).find(|m| ok(*m)),
        }
    }
}

/// §8.3 steps 1 and 2. The first level that names a runtime decides it; that runtime must be ready, in the mode the level
/// names or else the first of its order that is ready, or the task does not start (`runtime.chosen_not_ready`: nothing
/// falls through to another runtime, D18). Only when no level names one, the first runtime in registry order (`ready`'s
/// order) that is ready in some mode; none: `runtime.none_ready`.
pub fn resolve(levels: &[(Source, Option<Choice>)], ready: &[Ready]) -> Result<Resolved, Msg> {
    if let Some((source, Some(c))) = levels.iter().find(|(_, c)| c.is_some()) {
        let r = ready.iter().find(|r| r.id == c.id).ok_or_else(|| msg!("runtime.not_found", runtime = c.id.as_str()))?;
        let auth = r.mode(c.auth).ok_or_else(|| msg!("runtime.chosen_not_ready", runtime = c.id.as_str()))?;
        return Ok(Resolved { runtime: c.id.clone(), auth, source: *source });
    }
    ready.iter().find_map(|r| r.mode(None).map(|auth| Resolved { runtime: r.id.clone(), auth, source: Source::First })).ok_or_else(|| msg!("runtime.none_ready"))
}

/// The provider id own-login mode names its runtime's own providers by (§8.3 step 3): the runtime's id, this separator,
/// the provider (`pi:anthropic`), so they never pass for the app's.
pub const OWN_PROVIDER_SEP: char = ':';

/// `<runtime>:<provider>`, or the runtime's id alone for its default provider.
pub fn own_provider_id(runtime: &str, provider: Option<&str>) -> String {
    provider.map_or_else(|| runtime.to_string(), |p| format!("{runtime}{OWN_PROVIDER_SEP}{p}"))
}

/// The runtime's own provider a request names (`pi:anthropic` → `anthropic`); None when it names none of this runtime's.
pub fn own_provider<'a>(runtime: &str, requested: &'a str) -> Option<&'a str> {
    requested.strip_prefix(runtime)?.strip_prefix(OWN_PROVIDER_SEP).filter(|p| valid_provider_id(p))
}

/// The record an own-login task keeps of its model service (`Task.provider`, the manifest's `provider`): the runtime's own
/// provider by its prefixed id, with the runtime's own models. The app holds no key, no route and no price for it: the
/// gateway refuses any model request with its id, and the meter takes the agent's own cost (§7.3).
pub fn own_provider_record(id: &str, models: Vec<String>) -> crate::providers::Provider {
    crate::providers::Provider {
        id: id.to_string(),
        name: id.to_string(),
        protocol: crate::providers::Protocol::Anthropic,
        base_url: String::new(),
        auth: crate::providers::Auth::XApiKey,
        models,
        fast_model: None,
        local: false,
        max_completion_tokens: false,
        wire: Default::default(),
    }
}

fn https(what: &str, url: &str) -> Result<(), String> {
    if url.starts_with(URL_SCHEME) && url.len() > URL_SCHEME.len() {
        Ok(())
    } else {
        Err(format!("{what} \"{url}\" is not an {URL_SCHEME} address"))
    }
}

/// One method's shape (§4.2): `{args}` or `{shell, command}`; a `link` only where `links` allows it.
fn check_method(what: &str, m: &Method, links: bool) -> Result<(), String> {
    let forms = [m.args.is_some(), m.command.is_some(), m.link.is_some()].into_iter().filter(|x| *x).count();
    if forms != 1 {
        return Err(format!("{what} needs exactly one of args, shell with command{}", if links { ", link" } else { "" }));
    }
    if m.link.is_some() && !links {
        return Err(format!("{what} cannot be a link"));
    }
    if m.command.is_some() != m.shell.is_some() {
        return Err(format!("{what}: shell and command go together"));
    }
    if m.command.as_deref().is_some_and(|c| c.trim().is_empty()) {
        return Err(format!("{what}: command is empty"));
    }
    for (k, v) in [("link", &m.link), ("docs", &m.docs)] {
        if let Some(u) = v {
            https(&format!("{what}.{k}"), u)?;
        }
    }
    Ok(())
}

/// The field rules of §4.2 for the fields MR.1 reads.
pub fn check(e: &Entry) -> Result<(), String> {
    if e.schema != ENTRY_SCHEMA {
        return Err(format!("schema {} (this app reads schema {ENTRY_SCHEMA})", e.schema));
    }
    if !valid_id(&e.id) {
        return Err(format!("id \"{}\" is not [a-z0-9-]{{1,{ID_MAX}}}", e.id));
    }
    if e.name_key.is_none() && e.name.is_none() {
        return Err("name_key or name is required".into());
    }
    if let Some(n) = &e.name {
        let ok = match n {
            Value::String(s) => !s.trim().is_empty(),
            Value::Object(o) => !o.is_empty() && o.values().all(|v| v.as_str().is_some_and(|s| !s.trim().is_empty())),
            _ => false,
        };
        if !ok {
            return Err("name is a text or {\"zh-CN\": …, \"en\": …}".into());
        }
    }
    let glyph = e.glyph.text.chars().count();
    if glyph == 0 || glyph > GLYPH_CHARS {
        return Err(format!("glyph.text has {glyph} characters (1 to {GLYPH_CHARS})"));
    }
    if !(e.glyph.hue.is_finite() && (0.0..=HUE_MAX).contains(&e.glyph.hue)) {
        return Err(format!("glyph.hue {} is not 0 to {HUE_MAX}", e.glyph.hue));
    }
    match (e.protocol, &e.adapter) {
        (Proto::V2, None) => return Err("a v2 entry needs adapter".into()),
        (Proto::Acp, Some(_)) => return Err("an acp entry has no adapter (the core starts the ACP adapter)".into()),
        _ => {}
    }
    if let Some(a) = &e.adapter {
        if a.command.trim().is_empty() {
            return Err("adapter.command is empty".into());
        }
    }
    // auth
    if e.auth.modes.is_empty() {
        return Err("auth.modes is empty".into());
    }
    for (i, m) in e.auth.modes.iter().enumerate() {
        if e.auth.modes[..i].contains(m) {
            return Err(format!("auth.modes names {} twice", mode_name(*m)));
        }
    }
    for m in &e.auth.prefer {
        if !e.auth.modes.contains(m) {
            return Err(format!("auth.prefer names {}, which auth.modes does not list", mode_name(*m)));
        }
    }
    if e.offers(Mode::Gateway) {
        let g = e.auth.gateway.as_ref().ok_or("gateway mode needs auth.gateway.formats")?;
        if g.formats.is_empty() {
            return Err("gateway mode needs auth.gateway.formats".into());
        }
        if let Some(f) = g.formats.iter().find(|f| !GATEWAY_FORMATS.contains(&f.as_str())) {
            return Err(format!("auth.gateway.formats names {f}, which the gateway does not serve ({})", GATEWAY_FORMATS.join(", ")));
        }
    }
    if let Some(g) = &e.auth.gateway {
        if let Some(h) = g.side_hosts.iter().find(|h| !crate::manifest::host_ok(h)) {
            return Err(format!("auth.gateway.side_hosts names \"{h}\", which is no host name"));
        }
    }
    if let Some(o) = &e.auth.own_login {
        if !e.offers(Mode::OwnLogin) {
            return Err("auth.own_login is there, but auth.modes does not list own_login".into());
        }
        for (p, hosts) in &o.hosts {
            if p != OWN_HOSTS_ANY && !valid_provider_id(p) {
                return Err(format!("auth.own_login.hosts names the provider \"{p}\", which is no provider id"));
            }
            if let Some(h) = hosts.iter().find(|h| !crate::manifest::host_ok(h)) {
                return Err(format!("auth.own_login.hosts.{p} names \"{h}\", which is no host name"));
            }
        }
    }
    for (m, p) in &e.isolation {
        if !e.auth.modes.contains(m) {
            return Err(format!("isolation names {}, which auth.modes does not list", mode_name(*m)));
        }
        if let Some(x) = p.loads.iter().find(|x| p.skips.contains(x)) {
            return Err(format!("isolation.{}: {x} both loads and is skipped", mode_name(*m)));
        }
    }
    // Every task protects these files of every known runtime (D23), and scratch paths are the runtime's own (§4.2).
    for (field, globs) in [("protected_paths", &e.protected_paths), ("scratch_paths", &e.scratch_paths)] {
        for g in globs {
            crate::policy::path_rule(g).map_err(|d| format!("{field}: {d}"))?;
        }
    }
    // version
    let v = &e.agent.version;
    match (&v.from, &v.args) {
        (Some(f), None) => {
            if !VERSION_FROM.contains(&f.as_str()) {
                return Err(format!("version.from {f} is not one of {}", VERSION_FROM.join(", ")));
            }
            if v.pattern.is_some() {
                return Err("version.pattern goes with version.args".into());
            }
        }
        (None, Some(_)) => {
            let p = v.pattern.as_deref().ok_or("version.args needs version.pattern")?;
            Pattern::parse(p).map_err(|d| format!("version.pattern: {d}"))?;
        }
        _ => return Err("version needs exactly one of from, args".into()),
    }
    let c = &e.agent.compat;
    match v.scheme {
        Scheme::Semver => {
            let r = c.range.as_deref().ok_or("compat.range is required with scheme semver")?;
            VersionReq::parse(r).map_err(|d| format!("compat.range \"{r}\": {d}"))?;
            for t in &c.tested {
                Version::parse(&t.version).map_err(|d| format!("compat.tested version \"{}\": {d}", t.version))?;
            }
        }
        Scheme::Opaque => {
            if c.range.is_some() {
                return Err("compat.range has no meaning with scheme opaque".into());
            }
        }
    }
    for t in &c.tested {
        if let Some(cov) = &t.coverage {
            check_coverage(&format!("compat.tested {} coverage", t.version), cov)?;
        }
    }
    check_capabilities(e.capabilities.as_ref().ok_or("capabilities is required (§2.2)")?)?;
    for (k, v) in [("agent.launch", &e.agent.launch), ("agent.ask_all", &e.agent.ask_all)] {
        if let Some(v) = v {
            check_launch(k, v)?;
        }
    }
    match e.protocol {
        Proto::Acp => check_acp(e)?,
        Proto::V2 => {
            // A v2 entry's adapter takes the core's model and controls itself (§4.4): no option mappings, no recipe.
            if e.config.is_some() || e.controls.as_ref().is_some_and(|c| c.as_object().is_none_or(|o| !o.is_empty())) {
                return Err("controls and config are an acp entry's (§4.4); a v2 adapter takes the core's model and controls itself".into());
            }
            if e.agent.compat.acp_protocol.is_some() {
                return Err("compat.acp_protocol is an acp entry's".into());
            }
        }
    }
    // detection and runners
    for (i, r) in e.agent.detect.iter().enumerate() {
        if r.kinds() != 1 {
            return Err(format!("detect[{i}] needs exactly one of path, pointer, npm, npm_bin, on_path"));
        }
        if let Some(n) = &r.runner {
            if !e.agent.runners.contains_key(n) {
                return Err(format!("detect[{i}] names the runner {n}, which agent.runners does not list"));
            }
        }
    }
    for (name, rules) in &e.agent.runners {
        for (i, r) in rules.iter().enumerate() {
            let kinds = [r.path.is_some(), r.on_path.is_some(), r.app.is_some()].into_iter().filter(|x| *x).count();
            if kinds != 1 {
                return Err(format!("runners.{name}[{i}] needs exactly one of path, on_path, app"));
            }
            if let Some(m) = &r.min {
                Version::parse(m).map_err(|d| format!("runners.{name}[{i}].min \"{m}\": {d}"))?;
            }
        }
    }
    // methods
    let mut ids: Vec<&str> = vec![];
    for (i, m) in e.agent.install.iter().enumerate() {
        let id = m.id.as_deref().ok_or(format!("install[{i}] needs an id"))?;
        if ids.contains(&id) {
            return Err(format!("install method id {id} is used twice"));
        }
        ids.push(id);
        check_method(&format!("install.{id}"), m, true)?;
        if m.link.is_none() {
            if let Some(s) = &m.source {
                https(&format!("install.{id}.source"), s)?;
            }
        }
    }
    let mut sources: Vec<&str> = vec![];
    for (i, m) in e.agent.update.iter().enumerate() {
        let s = m.source.as_deref().ok_or(format!("update[{i}] needs the install source it updates"))?;
        if sources.contains(&s) {
            return Err(format!("two update methods for the source {s}"));
        }
        sources.push(s);
        check_method(&format!("update.{s}"), m, false)?;
    }
    if let Some(m) = &e.agent.login {
        check_method("login", m, false)?;
    }
    let mut setups: Vec<&str> = vec![];
    for (i, m) in e.agent.setup.iter().enumerate() {
        let id = m.id.as_deref().ok_or(format!("setup[{i}] needs an id"))?;
        if setups.contains(&id) {
            return Err(format!("setup method id {id} is used twice"));
        }
        setups.push(id);
        check_method(&format!("setup.{id}"), m, false)?;
    }
    https("agent.docs", &e.agent.docs)?;
    if let Some(o) = &e.overrides {
        if o != &e.id {
            return Err(format!("overrides names {o}, but the entry's id is {}", e.id));
        }
    }
    Ok(())
}

/// The fields a declaration of capabilities must have (§2.2); a missing optional field means "not supported".
pub const CAPS_REQUIRED: &[&str] = &["gate", "settle", "questions", "interrupt", "usage", "app_tools"];
/// The values of the capability fields the field rules check besides the ordered ones (`caps::ORDERED`), as §2.1 names
/// them.
pub const CAP_VALUES: &[(&str, &[&str])] = &[
    ("gate.phases", &["pre", "ask"]),
    ("questions", &["native", "app_tool", "elicitation"]),
    ("app_tools.via", &["in_process_mcp", "bridge", "mcp_relay", "none"]),
];
/// What `app_tools.name` writes a tool's id as (`mcp__ade__{id}`, D17).
pub const APP_TOOL_ID: &str = "{id}";

/// A coverage map (`gate.coverage`, `compat.tested[].coverage`): classes, or `*`, to levels this core knows.
fn check_coverage(what: &str, v: &Value) -> Result<(), String> {
    let map = v.as_object().ok_or(format!("{what} is a map of classes to levels"))?;
    for (k, l) in map {
        if k != caps::ANY_CLASS && Class::parse(k).is_none() {
            return Err(format!("{what} names {k}, which is no class"));
        }
        if l.as_str().and_then(Level::parse).is_none() {
            return Err(format!("{what}.{k} is not a level ({})", Level::ALL.map(Level::name).join(", ")));
        }
    }
    Ok(())
}

/// The field rules of `capabilities` (§2.2, §4.2): the required fields; a gate with at least one phase, and an `ask`
/// phase or `pre_can_wait: true` (else the core could never show a card, §6); its coverage, and the classes it can switch
/// off or contain, by name; the fields of known values among them; app tools named with `{id}` where the runtime has
/// them; effort levels by name.
fn check_capabilities(c: &Value) -> Result<(), String> {
    if !c.is_object() {
        return Err("capabilities is an object (§2.1)".into());
    }
    if let Some(k) = CAPS_REQUIRED.iter().find(|k| c.get(**k).is_none()) {
        return Err(format!("capabilities.{k} is required"));
    }
    let g = &c["gate"];
    let phases = g["phases"].as_array().filter(|a| !a.is_empty()).ok_or("capabilities.gate.phases names no phase")?;
    if !phases.iter().any(|p| p == "ask") && g["pre_can_wait"] != true {
        return Err("capabilities.gate needs an ask phase or pre_can_wait: true, else the core could never show a card".into());
    }
    check_coverage("capabilities.gate.coverage", &g["coverage"])?;
    for k in ["switch_off", "contain"] {
        let ok = match &g[k] {
            Value::Null => true,
            Value::Array(a) => a.iter().all(|x| x.as_str().and_then(Class::parse).is_some()),
            _ => false,
        };
        if !ok {
            return Err(format!("capabilities.gate.{k} is a list of classes"));
        }
    }
    for (path, values) in caps::ORDERED.iter().chain(CAP_VALUES) {
        let ok = match path.split('.').fold(c, |v, k| &v[k]) {
            Value::Null => true,
            Value::String(s) => values.contains(&s.as_str()),
            Value::Array(a) => a.iter().all(|x| x.as_str().is_some_and(|s| values.contains(&s))),
            _ => false,
        };
        if !ok {
            return Err(format!("capabilities.{path} is not one of {}", values.join(", ")));
        }
    }
    for (path, ok) in [
        ("settle.kind", c["settle"]["kind"].is_string()),
        ("interrupt", c["interrupt"].is_string()),
        ("questions", c["questions"].is_array()),
        ("usage", c["usage"].is_object()),
        ("app_tools.via", c["app_tools"]["via"].is_string()),
    ] {
        if !ok {
            return Err(format!("capabilities.{path} is required"));
        }
    }
    if c["app_tools"]["via"] != caps::NONE && !c["app_tools"]["name"].as_str().is_some_and(|n| n.contains(APP_TOOL_ID)) {
        return Err(format!("capabilities.app_tools.name names the app's tools with {APP_TOOL_ID}"));
    }
    let levels_ok = match &c["effort"]["levels"] {
        Value::Null => true,
        Value::Array(a) => a.iter().all(|x| x.as_str().and_then(crate::controls::Effort::parse).is_some()),
        _ => false,
    };
    if !levels_ok {
        return Err("capabilities.effort.levels names effort levels (low … max)".into());
    }
    Ok(())
}

/// The longest name of an environment variable an entry names (`config.env`, a mode's `key_env` and `env`).
pub const ENV_NAME_MAX: usize = 120;
/// The controls an `acp` entry maps to its agent's config options (§4.4), with the fields each needs besides its option.
pub const ACP_CONTROLS: &[(&str, &[&str])] = &[("effort", &["values"]), ("thinking", &["adaptive", "off"]), ("fast", &["on", "off"])];
/// The key of `controls.effort.values` for the model's own default (the core's effort `null`, §4.4).
pub const DEFAULT_EFFORT: &str = "default";
/// The parts of an `acp` entry's `config` recipe (the ACP adapter's `options.ts` `Recipe`): the variable that carries the
/// injected configuration, what every session gets, the rule that makes the agent ask the most (§5.3 `ask_all`), the
/// system text from a file, the relay as the agent's MCP server, each auth mode's part, what switches a class off and what
/// has the agent refuse it (§2.3), and how the agent counts input tokens (§3.5).
pub const RECIPE_PARTS: &[&str] = &["env", "base", "ask_all", "system", "relay", "modes", "off", "contain", "usage"];
/// The parts of a recipe that are configuration the adapter injects, which only `config.env` carries to the agent.
pub const RECIPE_INJECTED: &[&str] = &["base", "ask_all", "system", "relay", "off", "contain"];
/// How an agent counts the input tokens it reports (`config.usage.input`): with the cache in them (ACP's token-usage RFD,
/// the default) or without.
pub const USAGE_INPUT: &[&str] = &["with_cache", "without_cache"];
/// What an agent's `models.gateway.value` writes the core's model as (OpenCode: `anthropic/{model}`).
pub const MODEL_PLACEHOLDER: &str = "{model}";

/// A variable's name: a letter or `_`, then letters, digits and `_`.
fn env_name(s: &str) -> bool {
    (1..=ENV_NAME_MAX).contains(&s.len()) && s.bytes().next().is_some_and(|b| b.is_ascii_alphabetic() || b == b'_') && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// `agent.launch` and `agent.ask_all` (§4.2): `args`, a list of texts, and `env`, variables to texts.
fn check_launch(what: &str, v: &Value) -> Result<(), String> {
    let o = v.as_object().ok_or(format!("{what} is {{\"args\": […], \"env\": {{…}}}}"))?;
    if let Some(k) = o.keys().find(|k| *k != "args" && *k != "env") {
        return Err(format!("{what} has {k}; it has args and env"));
    }
    if !o.get("args").is_none_or(|a| a.as_array().is_some_and(|a| a.iter().all(Value::is_string))) {
        return Err(format!("{what}.args is a list of texts"));
    }
    if !o.get("env").is_none_or(|e| e.as_object().is_some_and(|e| e.iter().all(|(k, v)| env_name(k) && v.is_string()))) {
        return Err(format!("{what}.env names variables and gives each a text"));
    }
    Ok(())
}

/// A session's config option as an entry names it (§4.4, W19): by its `id` or by its `category`, exactly one.
fn check_option(what: &str, v: &Value) -> Result<(), String> {
    let ok = v.as_object().is_some_and(|o| o.len() == 1 && ["id", "category"].iter().any(|k| o.get(*k).and_then(Value::as_str).is_some_and(|s| !s.is_empty())));
    if ok { Ok(()) } else { Err(format!("{what} names its option by exactly one of id, category")) }
}

/// The field rules of an `acp` entry (§4.2, §4.4, §5.3): the ACP version the adapter speaks; its `models` and `controls`
/// mappings; its `config` recipe, whose parts are carried by `config.env`; and the recipe behind its declaration: a class
/// it says it can switch off or contain has the fragment that does it, and gateway mode has its part (else every such task
/// would fail at its start, `host.restriction_failed` or `host.bad_config`).
fn check_acp(e: &Entry) -> Result<(), String> {
    match e.agent.compat.acp_protocol {
        Some(ACP_PROTOCOL) => {}
        Some(v) => return Err(format!("compat.acp_protocol {v}: the ACP adapter speaks ACP {ACP_PROTOCOL}")),
        None => return Err(format!("an acp entry names the ACP version its agent speaks (compat.acp_protocol: {ACP_PROTOCOL})")),
    }
    if let Some(m) = &e.models {
        let m = m.as_object().ok_or("models is an object")?;
        if let Some(g) = m.get("gateway") {
            check_option("models.gateway.option", &g["option"])?;
            if !g["value"].as_str().is_some_and(|v| v.contains(MODEL_PLACEHOLDER)) {
                return Err(format!("models.gateway.value puts the core's model in with {MODEL_PLACEHOLDER}"));
            }
        }
        if let Some(o) = m.get("own_login").and_then(|o| o.get("option")) {
            check_option("models.own_login.option", o)?;
        }
    }
    if let Some(c) = &e.controls {
        let c = c.as_object().ok_or("controls is an object")?;
        for (k, v) in c {
            let (_, fields) = ACP_CONTROLS.iter().find(|(n, _)| n == k).ok_or(format!("controls names {k}, which is no control ({})", ACP_CONTROLS.iter().map(|(n, _)| *n).collect::<Vec<_>>().join(", ")))?;
            check_option(&format!("controls.{k}.option"), &v["option"])?;
            for f in *fields {
                let ok = match (*f, &v[*f]) {
                    ("values", Value::Object(o)) => !o.is_empty() && o.iter().all(|(l, x)| (l == DEFAULT_EFFORT || crate::controls::Effort::parse(l).is_some()) && x.as_str().is_some_and(|s| !s.is_empty())),
                    (_, Value::String(s)) => !s.is_empty(),
                    _ => false,
                };
                if !ok {
                    return Err(format!("controls.{k}.{f} is missing or not as §4.4 writes it"));
                }
            }
            if !v.get("start_only").is_none_or(Value::is_boolean) {
                return Err(format!("controls.{k}.start_only is true or false"));
            }
            // C6: an option the agent takes only before its first prompt is one the core may not offer mid-task, which it
            // reads from the capability (caps.rs `START_ONLY`).
            if v["start_only"] == true && e.declared()[k.as_str()]["start_only"] != true {
                return Err(format!("controls.{k}.start_only is true, so capabilities.{k}.start_only is true too (§2.4)"));
            }
        }
    }
    let empty = serde_json::Map::new();
    let r = match &e.config {
        Some(v) => v.as_object().ok_or("config is an object")?,
        None => &empty,
    };
    if let Some(k) = r.keys().find(|k| !RECIPE_PARTS.contains(&k.as_str())) {
        return Err(format!("config has {k}, which is no part of a recipe ({})", RECIPE_PARTS.join(", ")));
    }
    match r.get("env") {
        Some(v) if !v.as_str().is_some_and(env_name) => return Err("config.env names the variable that carries the configuration".into()),
        None if RECIPE_INJECTED.iter().any(|k| r.contains_key(*k)) || r.get("modes").and_then(Value::as_object).is_some_and(|m| m.values().any(|x| x.get("config").is_some())) => {
            return Err("config's parts need config.env, the variable that carries them to the agent".into())
        }
        _ => {}
    }
    let modes = match r.get("modes") {
        Some(v) => v.as_object().ok_or("config.modes is an object")?,
        None => &empty,
    };
    for (k, part) in modes {
        let m = e.auth.modes.iter().find(|m| mode_name(**m) == k).ok_or(format!("config.modes names {k}, which auth.modes does not list"))?;
        let p = part.as_object().ok_or(format!("config.modes.{} is an object", mode_name(*m)))?;
        if !p.get("key_env").is_none_or(|v| v.as_str().is_some_and(env_name)) || !p.get("env").is_none_or(|v| v.as_object().is_some_and(|o| o.iter().all(|(k, v)| env_name(k) && v.is_string()))) {
            return Err(format!("config.modes.{}: key_env and env name variables", mode_name(*m)));
        }
    }
    if e.offers(Mode::Gateway) && !modes.contains_key(mode_name(Mode::Gateway)) {
        return Err("gateway mode needs config.modes.gateway, how the agent reaches the gateway".into());
    }
    let gate = &e.declared()["gate"];
    for (part, list) in [("off", "switch_off"), ("contain", "contain")] {
        let frags = match r.get(part) {
            Some(v) => v.as_object().ok_or(format!("config.{part} is an object of classes"))?,
            None => &empty,
        };
        if let Some(k) = frags.keys().find(|k| Class::parse(k).is_none()) {
            return Err(format!("config.{part} names {k}, which is no class"));
        }
        if let Some(c) = gate[list].as_array().into_iter().flatten().filter_map(Value::as_str).find(|c| !frags.contains_key(*c)) {
            return Err(format!("capabilities.gate.{list} names {c}, which config.{part} has no fragment for"));
        }
    }
    if !r.get("usage").is_none_or(|u| u.get("input").is_none_or(|i| i.as_str().is_some_and(|s| USAGE_INPUT.contains(&s)))) {
        return Err(format!("config.usage.input is one of {}", USAGE_INPUT.join(", ")));
    }
    Ok(())
}

pub fn mode_name(m: Mode) -> &'static str {
    match m {
        Mode::Gateway => "gateway",
        Mode::OwnLogin => "own_login",
    }
}

/// An entry from its JSON text, checked.
pub fn parse_entry(text: &str) -> Result<Entry, String> {
    let e: Entry = serde_json::from_str(text).map_err(|e| e.to_string())?;
    check(&e)?;
    Ok(e)
}

// -------------------------------------------------------------------------------- the registry

/// A loaded entry: where it came from, and whether it is a user's (removable) or replaces a built-in.
#[derive(Debug, Clone)]
pub struct Loaded {
    pub entry: Entry,
    /// `builtin:<name>`, or the file in the data folder.
    pub file: String,
    pub user: bool,
    /// A user entry that replaces a built-in one (「已修改」).
    pub modified: bool,
}

/// The entries, built-in first in Appendix D's order, then the user's by file name (§4.3).
#[derive(Debug, Clone, Default)]
pub struct Registry {
    pub entries: Vec<Loaded>,
    /// Every tool map loaded: the built-in ones and the user's (`<data_dir>/runtimes/tools/*.json`), compiled.
    pub maps: Arc<ToolMaps>,
}

/// `runtime.entry_invalid {file, detail}`.
pub fn entry_invalid(file: &str, detail: &str) -> Msg {
    msg!("runtime.entry_invalid", file = file, detail = clip(detail, EVIDENCE_CHARS))
}

impl Registry {
    /// The built-in entries and the user's from `<data_dir>/runtimes/*.json`, with the tool maps (the built-in ones and
    /// `<data_dir>/runtimes/tools/*.json`). A map or an entry that fails a field rule is not loaded, nor is an entry
    /// whose `tools` names no loaded map; each problem is returned (§4.3, §1.6).
    pub fn load(builtin: &[(&str, &str)], data_dir: &Path) -> (Registry, Vec<Msg>) {
        let (maps, mut problems) = ToolMaps::load(crate::action::BUILTIN_MAPS, &user_maps(data_dir));
        let mut entries: Vec<Loaded> = vec![];
        for (name, text) in builtin {
            let file = format!("builtin:{name}");
            match parse_entry(text) {
                Ok(entry) => entries.push(Loaded { entry, file, user: false, modified: false }),
                Err(d) => problems.push(entry_invalid(&file, &d)),
            }
        }
        let builtins = entries.len();
        for f in user_files(data_dir) {
            let file = f.display().to_string();
            match std::fs::read_to_string(&f).map_err(|e| e.to_string()).and_then(|t| parse_entry(&t)) {
                Err(d) => problems.push(entry_invalid(&file, &d)),
                Ok(entry) => {
                    let id = entry.id.clone();
                    let at = entries.iter().position(|l| l.entry.id == id);
                    match (&entry.overrides, at) {
                        (Some(_), Some(i)) if i < builtins && !entries[i].user => entries[i] = Loaded { entry, file, user: true, modified: true },
                        (Some(o), Some(_)) => problems.push(entry_invalid(&file, &format!("another entry already overrides {o}"))),
                        (Some(o), None) => problems.push(entry_invalid(&file, &format!("overrides {o}, which is no built-in entry"))),
                        (None, Some(_)) => problems.push(entry_invalid(&file, &format!("the id {id} is taken"))),
                        (None, None) => entries.push(Loaded { entry, file, user: true, modified: false }),
                    }
                }
            }
        }
        // Every entry names a loaded map (§4.2 `tools`).
        entries.retain(|l| {
            let ok = maps.has(&l.entry.tools);
            if !ok {
                problems.push(entry_invalid(&l.file, &format!("tools names the map {}, which is not loaded", l.entry.tools)));
            }
            ok
        });
        (Registry { entries, maps: Arc::new(maps) }, problems)
    }

    pub fn get(&self, id: &str) -> Option<&Loaded> {
        self.entries.iter().find(|l| l.entry.id == id)
    }

    /// What every task protects of the runtimes' own files (D23, §4.2): every loaded entry's `protected_paths` and
    /// `scratch_paths` (so only the runtime writes its scratch files), in the form the policy matches, once each.
    pub fn protected_globs(&self) -> Vec<String> {
        let mut out: Vec<String> = vec![];
        for g in self.entries.iter().flat_map(|l| l.entry.protected_paths.iter().chain(&l.entry.scratch_paths)) {
            let g = crate::policy::path_rule(g).expect("checked: a path rule");
            if !out.contains(&g) {
                out.push(g);
            }
        }
        out
    }

    /// The files runtimes write into a worktree outside any tool call (§4.2 `scratch_paths`): left out of a stage's scan,
    /// its diffs and its patch.
    pub fn scratch_globs(&self) -> Vec<String> {
        let mut out: Vec<String> = vec![];
        for g in self.entries.iter().flat_map(|l| &l.entry.scratch_paths) {
            let g = crate::policy::path_rule(g).expect("checked: a path rule");
            if !out.contains(&g) {
                out.push(g);
            }
        }
        out
    }
}

/// The protected globs of the registry the core loaded last (`Registry::protected_globs`), which every task's manifest and
/// every patch's flags take besides the generic ones (manifest.rs `default_protected`). Before a core loads one: the
/// built-in entries'.
static PROTECTED: std::sync::RwLock<Option<Vec<String>>> = std::sync::RwLock::new(None);

/// The core loaded `registry`: its protected globs are every task's from now on.
pub fn set_protected(registry: &Registry) {
    *PROTECTED.write().unwrap() = Some(registry.protected_globs());
}

/// The runtimes' own files every task protects (D23): the last loaded registry's, else the built-in entries'.
pub fn protected() -> Vec<String> {
    if let Some(p) = PROTECTED.read().unwrap().as_ref() {
        return p.clone();
    }
    static BUILT_IN: OnceLock<Vec<String>> = OnceLock::new();
    BUILT_IN
        .get_or_init(|| {
            let entries = BUILTIN.iter().map(|(name, text)| Loaded { entry: parse_entry(text).expect("a built-in entry"), file: format!("builtin:{name}"), user: false, modified: false }).collect();
            Registry { entries, maps: Arc::default() }.protected_globs()
        })
        .clone()
}

/// The entry files of the data folder, by file name: `*.json` in `runtimes/`, but the status cache.
pub fn user_files(data_dir: &Path) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = std::fs::read_dir(data_dir.join(RUNTIMES_DIR))
        .into_iter()
        .flatten()
        .flatten()
        .map(|d| d.path())
        .filter(|p| p.is_file() && p.extension().is_some_and(|x| x.eq_ignore_ascii_case("json")) && p.file_name().is_some_and(|n| !n.eq_ignore_ascii_case(STATUS_FILE)))
        .collect();
    files.sort_by_key(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase()));
    files
}

/// The tool maps of the data folder, by file name: `*.json` in `runtimes/tools/`, as (file, text); one that cannot be read
/// is a map whose problem says so.
pub fn user_maps(data_dir: &Path) -> Vec<(String, String)> {
    let mut files: Vec<PathBuf> = std::fs::read_dir(data_dir.join(RUNTIMES_DIR).join(MAPS_DIR))
        .into_iter()
        .flatten()
        .flatten()
        .map(|d| d.path())
        .filter(|p| p.is_file() && p.extension().is_some_and(|x| x.eq_ignore_ascii_case("json")))
        .collect();
    files.sort_by_key(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase()));
    files.into_iter().map(|f| (f.display().to_string(), std::fs::read_to_string(&f).unwrap_or_default())).collect()
}

// --------------------------------------------------------------------------- the ACP catalogue

/// The snapshot's format this core reads (`acp-registry.json` `schema`).
pub const CATALOGUE_SCHEMA: u64 = 1;
/// The fields of a user entry the core fills from an agent of the catalogue (§4.1); the rest come from the snapshot's
/// `template`, data like every entry.
pub const CATALOGUE_FILLED: &[&str] = &["schema", "id", "name", "glyph", "protocol"];
/// The characters an npm or uv package name may have in a catalogue agent (scoped npm names and versions included):
/// what the install command and the detect rule are built from, so nothing else reaches a console.
fn package_ok(p: &str) -> bool {
    !p.is_empty() && p.len() <= 214 && p.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'@' | b'/' | b'.' | b'_' | b'-'))
}

/// How a catalogue agent is distributed (the registry's three kinds, W20): a package that `npx` or `uvx` runs with its
/// arguments (and, where its command is not the package's own name, `bin`), or a program from its website.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Distribution {
    Npx(PackageDist),
    Uvx(PackageDist),
    Binary(BinaryDist),
}

#[derive(Debug, Clone, Deserialize)]
pub struct PackageDist {
    pub package: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub bin: Option<String>,
    /// Variables the registry starts it with (an auto-update switched off, a mode), into the entry's `launch.env`.
    #[serde(default)]
    pub env: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct BinaryDist {
    /// Its command, found on PATH (the agent's id when not given).
    #[serde(default)]
    pub bin: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    /// As `PackageDist::env`.
    #[serde(default)]
    pub env: BTreeMap<String, String>,
}

/// One agent of the catalogue (§4.1): its id, name and website, the built-in entry that already stands for it (`entry`;
/// such an agent is not offered again), and how it is distributed (required otherwise).
#[derive(Debug, Clone, Deserialize)]
pub struct CatalogueAgent {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub website: Option<String>,
    #[serde(default)]
    pub entry: Option<String>,
    #[serde(default)]
    pub distribution: Option<Distribution>,
}

/// The monogram an agent of the catalogue gets (§8.8, one identity per agent): its name's first letter, upper case, on a
/// hue from its id. The same before it is added (the catalogue's tile) and after (its entry).
pub fn catalogue_glyph(a: &CatalogueAgent) -> Glyph {
    let text = a.name.trim().chars().next().map(|c| c.to_uppercase().collect::<String>()).unwrap_or_default();
    let hue = u16::from_str_radix(&crate::sha256_hex(a.id.as_bytes())[..4], 16).expect("hex digits") % HUE_MAX as u16;
    Glyph { text, hue: f64::from(hue) }
}

impl CatalogueAgent {
    /// The distribution's kind, as the Agents page names it.
    pub fn kind(&self) -> &'static str {
        match &self.distribution {
            Some(Distribution::Npx(_)) => "npx",
            Some(Distribution::Uvx(_)) => "uvx",
            Some(Distribution::Binary(_)) | None => "binary",
        }
    }
}

/// The catalogue snapshot (`acp-registry.json`): where and when it was taken, the user entry's `template`, the agents.
#[derive(Debug, Clone, Deserialize)]
pub struct Catalogue {
    pub schema: u64,
    pub source: String,
    /// When the registry was read; null while no snapshot was taken (only the agents this step's sources name).
    #[serde(default)]
    pub taken: Option<String>,
    pub template: Value,
    pub agents: Vec<CatalogueAgent>,
}

/// The snapshot, checked: its schema; each agent's id an entry id, once; a name; an https website; a distribution unless
/// a built-in entry stands for it; package names of npm's and uv's characters; and every agent's entry whole by §4.2's
/// field rules.
pub fn catalogue(text: &str) -> Result<Catalogue, String> {
    let c: Catalogue = serde_json::from_str(text).map_err(|e| e.to_string())?;
    if c.schema != CATALOGUE_SCHEMA {
        return Err(format!("schema {} (this app reads schema {CATALOGUE_SCHEMA})", c.schema));
    }
    https("source", &c.source)?;
    if let Some(k) = CATALOGUE_FILLED.iter().find(|k| c.template.get(**k).is_some()) {
        return Err(format!("template.{k} is filled from each agent"));
    }
    for (i, a) in c.agents.iter().enumerate() {
        if !valid_id(&a.id) || c.agents[..i].iter().any(|b| b.id == a.id) {
            return Err(format!("agents[{i}]: the id \"{}\" is no entry id, or is used twice", a.id));
        }
        if a.name.trim().is_empty() {
            return Err(format!("agents.{}: no name", a.id));
        }
        if let Some(w) = &a.website {
            https(&format!("agents.{}.website", a.id), w)?;
        }
        match (&a.entry, &a.distribution) {
            (Some(_), _) => continue,
            (None, None) => return Err(format!("agents.{}: a distribution, or the built-in entry that stands for it", a.id)),
            (None, Some(_)) if a.website.is_none() => return Err(format!("agents.{}: a website, its entry's docs", a.id)),
            (None, Some(Distribution::Npx(p) | Distribution::Uvx(p))) if !package_ok(&p.package) || !p.bin.as_deref().is_none_or(package_ok) => {
                return Err(format!("agents.{}: the package \"{}\" is no package name", a.id, p.package))
            }
            _ => {}
        }
        parse_entry(&catalogue_entry(a, &c.template).to_string()).map_err(|d| format!("agents.{}: its entry: {d}", a.id))?;
    }
    Ok(c)
}

/// A package name without its version (`@scope/name@1.2.3` → `@scope/name`).
fn package_name(p: &str) -> &str {
    match p[1..].find('@') {
        Some(i) => &p[..i + 1],
        None => p,
    }
}

/// The user entry a catalogue agent becomes (§4.1): `protocol: "acp"`; its name and a monogram (its name's first
/// character, a hue from its id); `launch` from its arguments and variables; `detect` from its command (its package's
/// `bin` for an npm package, run on a Node; on PATH otherwise); `install` from its package as an npm or uv command, or its
/// website for a program; untested; the rest from the snapshot's `template`.
pub fn catalogue_entry(a: &CatalogueAgent, template: &Value) -> Value {
    let mut e = template.clone();
    e["schema"] = ENTRY_SCHEMA.into();
    e["id"] = a.id.clone().into();
    e["name"] = a.name.clone().into();
    e["glyph"] = serde_json::to_value(catalogue_glyph(a)).expect("a glyph is JSON");
    e["protocol"] = "acp".into();
    let site = a.website.clone().unwrap_or_default();
    let last = |p: &str| p.rsplit('/').next().unwrap_or(p).to_string();
    let (detect, launch, install, update): (Value, Vec<String>, Value, Value) = match &a.distribution {
        Some(Distribution::Npx(p)) => {
            let name = package_name(&p.package);
            (
                serde_json::json!([{ "npm_bin": { "package": name, "bin": p.bin.clone().unwrap_or_else(|| last(name)) }, "runner": "node", "source": "npm" }]),
                p.args.clone(),
                serde_json::json!([{ "id": "npm", "shell": "cmd", "command": format!("npm install -g {}", p.package), "docs": site, "publisher": a.name, "needs": ["node"], "interactive": false }]),
                serde_json::json!([{ "source": "npm", "shell": "cmd", "command": format!("npm install -g {name}@latest") }]),
            )
        }
        Some(Distribution::Uvx(p)) => (
            serde_json::json!([{ "on_path": p.bin.clone().unwrap_or_else(|| last(package_name(&p.package))), "source": "path" }]),
            p.args.clone(),
            serde_json::json!([{ "id": "uv", "shell": "cmd", "command": format!("uv tool install {}", p.package), "docs": site, "publisher": a.name, "needs": ["uv"], "interactive": false }]),
            serde_json::json!([]),
        ),
        Some(Distribution::Binary(b)) => (
            serde_json::json!([{ "on_path": b.bin.clone().unwrap_or_else(|| a.id.clone()), "source": "path" }]),
            b.args.clone(),
            serde_json::json!([{ "id": "link", "link": site, "publisher": a.name }]),
            serde_json::json!([]),
        ),
        None => (serde_json::json!([]), vec![], serde_json::json!([]), serde_json::json!([])),
    };
    let env = match &a.distribution {
        Some(Distribution::Npx(p) | Distribution::Uvx(p)) => p.env.clone(),
        Some(Distribution::Binary(b)) => b.env.clone(),
        None => BTreeMap::new(),
    };
    let agent = &mut e["agent"];
    agent["docs"] = site.into();
    agent["detect"] = detect;
    agent["launch"] = serde_json::json!({ "args": launch, "env": env });
    agent["install"] = install;
    agent["update"] = update;
    if !matches!(a.distribution, Some(Distribution::Npx(_))) {
        // A program found on PATH answers its version itself; an npm package's is its package.json's (the template's).
        agent["version"] = serde_json::json!({ "args": ["--version"], "pattern": "(\\d+\\.\\d+\\.\\d+)", "scheme": "semver" });
    }
    e
}

/// What the policy reads of a runtime's effective capabilities (§1.4): how it asks the user questions, the skills
/// ultracode preloads (`workflows.skills`), and how it names the app's tools in model text (`app_tools.name`, D17). A
/// field the record lacks is not supported.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PolicyCaps {
    pub questions: QuestionsCap,
    pub skills: Vec<String>,
    pub app_tool_name: Option<String>,
}

/// `PolicyCaps` of a record: questions `native` where it has them, else `app_tool`, else none.
pub fn policy_caps(c: &Caps) -> PolicyCaps {
    PolicyCaps { questions: c.questions(), skills: c.skills(), app_tool_name: c.app_tool_name() }
}

/// The gate coverage the kit measured for `version` (§2.2 "Measured"): the tested version's own, else, for a version newer
/// than a tested one in range, the nearest tested version below it; None where no tested version applies (the declared
/// coverage holds). An opaque scheme has no order: only its exact version counts.
pub fn measured(c: &Compat, scheme: Scheme, version: Option<&str>) -> Option<Value> {
    let version = version?;
    let with: Vec<&Tested> = c.tested.iter().filter(|t| t.coverage.is_some()).collect();
    let exact = with.iter().find(|t| t.version == version).and_then(|t| t.coverage.clone());
    if exact.is_some() || scheme == Scheme::Opaque {
        return exact;
    }
    let v = Version::parse(version).ok()?;
    with.iter().filter_map(|t| Some((Version::parse(&t.version).ok()?, t))).filter(|(tv, _)| *tv <= v).max_by(|a, b| a.0.cmp(&b.0)).and_then(|(_, t)| t.coverage.clone())
}

/// The effective capabilities of an entry's program at `version` (§2.2): its declaration, the kit's measurement for that
/// version, and what the session reported (`ready.caps`, from a task or the doctor's probe), with the paths the report
/// would have widened.
pub fn declared_caps(e: &Entry, version: Option<&str>, reported: Option<&Value>) -> (Caps, Vec<String>) {
    caps::effective(e.declared(), measured(&e.agent.compat, e.agent.version.scheme, version).as_ref(), reported)
}

// ----------------------------------------------------------------------------- the environment

/// What detection sees of the machine (§11.1): variables (the process's, then `HKCU\Environment`'s),
/// PATH's folders (the process's, then the user's and the machine's from the registry, which an
/// install may just have changed), PATHEXT, `npm prefix -g` (read once, when npm is on PATH), and the
/// app's own Node. Read from the machine by `Sys::read`; built by hand in tests.
pub struct Sys {
    pub var: Box<dyn Fn(&str) -> Option<String> + Send + Sync>,
    pub path: Vec<PathBuf>,
    pub pathext: Vec<String>,
    pub npm_prefix: OnceLock<Option<PathBuf>>,
    pub app_node: PathBuf,
}

impl Sys {
    /// The machine as it is now.
    #[cfg(windows)]
    pub fn read(app_node: &Path) -> Sys {
        let mut path: Vec<PathBuf> = vec![];
        let user = reg::string(reg::HKCU, USER_ENV_KEY, "Path");
        let machine = reg::string(reg::HKLM, MACHINE_ENV_KEY, "Path");
        for list in [std::env::var("PATH").ok(), user, machine].into_iter().flatten() {
            for d in std::env::split_paths(&list) {
                if !d.as_os_str().is_empty() && !path.iter().any(|p| same_path(p, &d)) {
                    path.push(d);
                }
            }
        }
        Sys {
            var: Box::new(|name: &str| std::env::var(name).ok().or_else(|| reg::string(reg::HKCU, USER_ENV_KEY, name))),
            path,
            pathext: pathext(std::env::var("PATHEXT").ok().as_deref()),
            npm_prefix: OnceLock::new(),
            app_node: app_node.to_path_buf(),
        }
    }

    #[cfg(not(windows))]
    pub fn read(app_node: &Path) -> Sys {
        Sys { var: Box::new(|name: &str| std::env::var(name).ok()), path: std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default(), pathext: vec![String::new()], npm_prefix: OnceLock::new(), app_node: app_node.to_path_buf() }
    }

    /// A machine with nothing on it: no variable, no PATH, no npm.
    pub fn empty(app_node: &Path) -> Sys {
        Sys { var: Box::new(|_: &str| None), path: vec![], pathext: pathext(None), npm_prefix: OnceLock::from(None), app_node: app_node.to_path_buf() }
    }

    pub fn var(&self, name: &str) -> Option<String> {
        (self.var)(name).filter(|v| !v.is_empty())
    }

    /// The first `<name><ext>` on PATH, `ext` one of PATHEXT.
    pub fn which(&self, name: &str, ext: &str) -> Option<PathBuf> {
        if !self.pathext.iter().any(|x| x.eq_ignore_ascii_case(ext)) {
            return None;
        }
        self.path.iter().map(|d| d.join(format!("{name}{ext}"))).find(|p| p.is_file())
    }

    /// PATH as a child of the core gets it.
    pub fn path_value(&self) -> Option<std::ffi::OsString> {
        std::env::join_paths(&self.path).ok()
    }

    /// `npm prefix -g`, through `cmd.exe /d /s /c` when npm is on PATH (§11.1), once per `Sys`. The
    /// `npm.cmd` PATH names runs by its full path, from its own folder: cmd looks in the current folder
    /// first, and the core's could hold another `npm.cmd`.
    pub fn npm_prefix(&self) -> Option<PathBuf> {
        self.npm_prefix.get_or_init(|| {
            let npm = self.which("npm", ".cmd")?;
            let mut cmd = Command::new(system_program("cmd.exe"));
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.raw_arg(format!("/d /s /c \"\"{}\" prefix -g\"", npm.display()));
            }
            #[cfg(not(windows))]
            cmd.arg(&npm).args(["prefix", "-g"]);
            cmd.current_dir(npm.parent()?);
            if let Some(p) = self.path_value() {
                cmd.env("PATH", p);
            }
            let out = run_capture(&mut cmd, NPM_WAIT).ok()?;
            let line = out.lines().map(str::trim).find(|l| !l.is_empty())?;
            Some(PathBuf::from(line))
        }).clone()
    }
}

/// PATHEXT's extensions, lower case.
pub fn pathext(v: Option<&str>) -> Vec<String> {
    v.filter(|s| !s.trim().is_empty()).unwrap_or(PATHEXT_DEFAULT).split(';').map(|x| x.trim().to_ascii_lowercase()).filter(|x| x.starts_with('.')).collect()
}

/// A program of Windows' own folder (never one a PATH or a current folder put first).
pub fn system_program(name: &str) -> PathBuf {
    let root = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    root.join("System32").join(name)
}

/// Windows Powershell 5.1, from Windows' own folder.
pub fn powershell_exe() -> PathBuf {
    system_program(r"WindowsPowerShell\v1.0\powershell.exe")
}

pub fn same_path(a: &Path, b: &Path) -> bool {
    let n = |p: &Path| p.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase();
    n(a) == n(b)
}

/// The registry (advapi32), as job.rs declares what windows-sys's features leave out.
#[cfg(windows)]
pub mod reg {
    use std::ffi::c_void;

    #[link(name = "advapi32")]
    extern "system" {
        fn RegGetValueW(hkey: isize, subkey: *const u16, value: *const u16, flags: u32, ty: *mut u32, data: *mut c_void, cb: *mut u32) -> u32;
    }

    /// HKEY_CURRENT_USER and HKEY_LOCAL_MACHINE (winreg.h), sign-extended as Windows does.
    pub const HKCU: isize = 0x8000_0001u32 as i32 as isize;
    pub const HKLM: isize = 0x8000_0002u32 as i32 as isize;
    /// RRF_RT_REG_SZ: a REG_SZ value, or a REG_EXPAND_SZ one, expanded.
    const RRF_RT_REG_SZ: u32 = 0x0000_0002;
    const ERROR_MORE_DATA: u32 = 234;
    /// How many times a value that grew while it was read is read again.
    const TRIES: usize = 4;

    /// A string value of the registry, `REG_EXPAND_SZ` expanded; None when there is none.
    pub fn string(root: isize, key: &str, name: &str) -> Option<String> {
        let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
        let (k, n) = (wide(key), wide(name));
        let mut size = 0u32;
        for _ in 0..TRIES {
            let mut buf = vec![0u16; (size as usize).div_ceil(2).max(1)];
            let mut cb = (buf.len() * 2) as u32;
            let r = unsafe { RegGetValueW(root, k.as_ptr(), n.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr() as *mut c_void, &mut cb) };
            match r {
                0 => {
                    let len = (cb as usize / 2).min(buf.len());
                    let end = buf[..len].iter().position(|c| *c == 0).unwrap_or(len);
                    return Some(String::from_utf16_lossy(&buf[..end]));
                }
                ERROR_MORE_DATA => size = cb,
                _ => return None,
            }
        }
        None
    }
}

// -------------------------------------------------------------------------------- placeholders

/// `s` with its placeholders filled (§4.2): `{name}` from `named` (the names of `PLACEHOLDERS`), and
/// `%NAME%` from the environment. None when it names a variable that is not set, or a placeholder
/// this use does not give: the rule or method is then skipped, never run with an empty value. Braces
/// around another word are left as they are (a PowerShell script block).
pub fn expand(s: &str, sys: &Sys, named: &[(&str, String)]) -> Option<String> {
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find(['{', '%']) {
        out.push_str(&rest[..i]);
        let tail = &rest[i..];
        if tail.starts_with('{') {
            if let Some(end) = tail.find('}') {
                let name = &tail[1..end];
                if PLACEHOLDERS.contains(&name) {
                    out.push_str(&named.iter().find(|(k, _)| *k == name)?.1);
                    rest = &tail[end + 1..];
                    continue;
                }
            }
            out.push('{');
            rest = &tail[1..];
        } else {
            if let Some(end) = tail[1..].find('%') {
                let name = &tail[1..1 + end];
                if !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || "_()".contains(c)) {
                    out.push_str(&sys.var(name)?);
                    rest = &tail[end + 2..];
                    continue;
                }
            }
            out.push('%');
            rest = &tail[1..];
        }
    }
    out.push_str(rest);
    Some(out)
}

// ---------------------------------------------------------------------------- version patterns

/// A version pattern (§4.2 `version.pattern`): a small regular expression, enough for a version line.
/// `^` at the start and `$` at the end; literals; `.`; `\d \D \w \W \s \S`; an escaped punctuation
/// character; classes `[…]` with ranges and `^`; the quantifiers `* + ?` and `{n}` `{n,}` `{n,m}`
/// (greedy); one capturing group `( … )` without a quantifier. Anything else is refused when the entry
/// loads. The version is the group's text, else the whole match.
#[derive(Debug, Clone)]
pub struct Pattern {
    items: Vec<Item>,
    start: bool,
    end: bool,
}

#[derive(Debug, Clone)]
enum Item {
    Atom { set: Set, min: usize, max: usize },
    Open,
    Close,
}

#[derive(Debug, Clone)]
enum Set {
    Any,
    Char(char),
    Class { neg: bool, ranges: Vec<(char, char)> },
}

impl Set {
    fn has(&self, c: char) -> bool {
        match self {
            Set::Any => c != '\n',
            Set::Char(x) => *x == c,
            Set::Class { neg, ranges } => ranges.iter().any(|(a, b)| (*a..=*b).contains(&c)) != *neg,
        }
    }
}

/// The classes of `\d`, `\w`, `\s` (and their negations by the upper-case letter).
fn class_of(c: char) -> Option<Set> {
    let ranges = match c.to_ascii_lowercase() {
        'd' => vec![('0', '9')],
        'w' => vec![('a', 'z'), ('A', 'Z'), ('0', '9'), ('_', '_')],
        's' => vec![(' ', ' '), ('\t', '\r')],
        _ => return None,
    };
    Some(Set::Class { neg: c.is_ascii_uppercase(), ranges })
}

impl Pattern {
    pub fn parse(p: &str) -> Result<Pattern, String> {
        let s: Vec<char> = p.chars().collect();
        let mut i = 0;
        let start = s.first() == Some(&'^');
        if start {
            i = 1;
        }
        let mut end = false;
        let (mut items, mut open, mut groups) = (vec![], false, 0);
        while i < s.len() {
            let c = s[i];
            match c {
                '$' if i + 1 == s.len() => {
                    end = true;
                    i += 1;
                    continue;
                }
                '$' | '^' => return Err(format!("{c} only at the {}", if c == '$' { "end" } else { "start" })),
                '(' => {
                    if s.get(i + 1) == Some(&'?') {
                        return Err("(? groups are not supported".into());
                    }
                    if open || groups == 1 {
                        return Err("one group at most, not nested".into());
                    }
                    open = true;
                    groups += 1;
                    items.push(Item::Open);
                    i += 1;
                    continue;
                }
                ')' => {
                    if !open {
                        return Err("a ) without its (".into());
                    }
                    open = false;
                    items.push(Item::Close);
                    i += 1;
                    if matches!(s.get(i), Some('*' | '+' | '?' | '{')) {
                        return Err("a group cannot be repeated".into());
                    }
                    continue;
                }
                '|' => return Err("| is not supported".into()),
                '*' | '+' | '?' | '{' => return Err(format!("{c} repeats nothing")),
                _ => {}
            }
            let (set, next) = Self::atom(&s, i)?;
            let (min, max, next) = Self::quantifier(&s, next)?;
            items.push(Item::Atom { set, min, max });
            i = next;
        }
        if open {
            return Err("a ( without its )".into());
        }
        Ok(Pattern { items, start, end })
    }

    fn atom(s: &[char], i: usize) -> Result<(Set, usize), String> {
        match s[i] {
            '.' => Ok((Set::Any, i + 1)),
            '\\' => {
                let c = *s.get(i + 1).ok_or("a \\ at the end")?;
                if let Some(set) = class_of(c) {
                    return Ok((set, i + 2));
                }
                if c.is_ascii_alphanumeric() {
                    return Err(format!("\\{c} is not supported"));
                }
                Ok((Set::Char(c), i + 2))
            }
            '[' => {
                let mut j = i + 1;
                let neg = s.get(j) == Some(&'^');
                if neg {
                    j += 1;
                }
                let mut ranges = vec![];
                loop {
                    let c = *s.get(j).ok_or("a [ without its ]")?;
                    if c == ']' && j > i + 1 + usize::from(neg) {
                        return Ok((Set::Class { neg, ranges }, j + 1));
                    }
                    let (lo, next) = if c == '\\' {
                        let e = *s.get(j + 1).ok_or("a \\ at the end")?;
                        if let Some(Set::Class { neg: false, ranges: r }) = class_of(e) {
                            ranges.extend(r);
                            j += 2;
                            continue;
                        }
                        if e.is_ascii_alphanumeric() {
                            return Err(format!("\\{e} is not supported in a class"));
                        }
                        (e, j + 2)
                    } else {
                        (c, j + 1)
                    };
                    if s.get(next) == Some(&'-') && s.get(next + 1).is_some_and(|x| *x != ']') {
                        let hi = s[next + 1];
                        if hi < lo {
                            return Err(format!("the range {lo}-{hi} is backwards"));
                        }
                        ranges.push((lo, hi));
                        j = next + 2;
                    } else {
                        ranges.push((lo, lo));
                        j = next;
                    }
                }
            }
            c => Ok((Set::Char(c), i + 1)),
        }
    }

    fn quantifier(s: &[char], i: usize) -> Result<(usize, usize, usize), String> {
        let (min, max, next) = match s.get(i) {
            Some('*') => (0, usize::MAX, i + 1),
            Some('+') => (1, usize::MAX, i + 1),
            Some('?') => (0, 1, i + 1),
            Some('{') => {
                let close = s[i..].iter().position(|c| *c == '}').ok_or("a { without its }")? + i;
                let body: String = s[i + 1..close].iter().collect();
                let num = |t: &str| t.trim().parse::<usize>().map_err(|_| format!("{{{body}}} is not a count"));
                let (min, max) = match body.split_once(',') {
                    None => (num(&body)?, num(&body)?),
                    Some((a, b)) if b.trim().is_empty() => (num(a)?, usize::MAX),
                    Some((a, b)) => (num(a)?, num(b)?),
                };
                if max < min {
                    return Err(format!("{{{body}}} is backwards"));
                }
                (min, max, close + 1)
            }
            _ => return Ok((1, 1, i)),
        };
        if matches!(s.get(next), Some('?' | '+')) {
            return Err("lazy and possessive quantifiers are not supported".into());
        }
        Ok((min, max, next))
    }

    fn at(&self, t: &[char], k: usize, pos: usize, caps: &mut [Option<usize>; 2]) -> Option<usize> {
        let Some(item) = self.items.get(k) else {
            return (!self.end || pos == t.len()).then_some(pos);
        };
        match item {
            Item::Open | Item::Close => {
                let slot = usize::from(matches!(item, Item::Close));
                let old = caps[slot];
                caps[slot] = Some(pos);
                let r = self.at(t, k + 1, pos, caps);
                if r.is_none() {
                    caps[slot] = old;
                }
                r
            }
            Item::Atom { set, min, max } => {
                let mut n = 0;
                while n < *max && pos + n < t.len() && set.has(t[pos + n]) {
                    n += 1;
                }
                loop {
                    if n < *min {
                        return None;
                    }
                    if let Some(e) = self.at(t, k + 1, pos + n, caps) {
                        return Some(e);
                    }
                    if n == 0 {
                        return None;
                    }
                    n -= 1;
                }
            }
        }
    }

    /// The version in `text`: the group's text, else the whole match; None when nothing matches.
    pub fn find(&self, text: &str) -> Option<String> {
        let t: Vec<char> = text.chars().collect();
        let last = if self.start { 0 } else { t.len() };
        (0..=last).find_map(|s| {
            let mut caps = [None, None];
            let e = self.at(&t, 0, s, &mut caps)?;
            Some(match caps {
                [Some(a), Some(b)] => t[a..b].iter().collect(),
                _ => t[s..e].iter().collect(),
            })
        })
    }
}

// --------------------------------------------------------------------------- versions and ranges

/// What a version is to an entry (§11.2's `version` check).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Judged {
    /// The kit tested it.
    Tested,
    /// In the range, not tested: runs after the probe passed (D30), noted on the Agents page.
    Untested,
    /// Below the range: `min` is the lowest version it takes.
    Low { min: String },
    /// Above the range, or newer than tested where newer versions are refused: below `max`.
    High { max: String },
    /// Not a version of the entry's scheme.
    Unreadable,
}

fn comparator_version(c: &semver::Comparator) -> Version {
    Version::new(c.major, c.minor.unwrap_or(0), c.patch.unwrap_or(0))
}

/// Where a version stands against the entry's range and tested versions. Outside the range it is
/// low when it lies below a lower bound, else high (a pre-release is outside a range of releases).
/// A range that names no bound (`>=0.0.0`: an entry written for no version in particular, as the catalogue's are): the
/// window is sent none, so it states no support it does not mean.
pub fn admits_every_version(range: &str) -> bool {
    VersionReq::parse(range).is_ok_and(|q| q.comparators.iter().all(|c| c.op == Cmp::GreaterEq && c.major == 0 && c.minor.unwrap_or(0) == 0 && c.patch.unwrap_or(0) == 0 && c.pre.is_empty()))
}

pub fn judge(c: &Compat, scheme: Scheme, version: &str) -> Judged {
    if scheme == Scheme::Opaque {
        return if c.tested.iter().any(|t| t.version == version) { Judged::Tested } else { Judged::Untested };
    }
    let Ok(v) = Version::parse(version) else { return Judged::Unreadable };
    let Some(Ok(req)) = c.range.as_deref().map(VersionReq::parse) else { return Judged::Unreadable };
    if !req.matches(&v) {
        let below = |x: &&semver::Comparator| match x.op {
            Cmp::Greater => v <= comparator_version(x),
            Cmp::GreaterEq => v < comparator_version(x),
            _ => false,
        };
        if let Some(x) = req.comparators.iter().find(below) {
            return Judged::Low { min: comparator_version(x).to_string() };
        }
        let high = req.comparators.iter().find(|x| matches!(x.op, Cmp::Less | Cmp::LessEq)).map(|x| comparator_version(x).to_string());
        return Judged::High { max: high.unwrap_or_else(|| version.to_string()) };
    }
    let tested: Vec<Version> = c.tested.iter().filter_map(|t| Version::parse(&t.version).ok()).collect();
    if tested.contains(&v) {
        return Judged::Tested;
    }
    match tested.iter().max() {
        Some(newest) if c.newer == Newer::Block && v > *newest => Judged::High { max: newest.to_string() },
        _ => Judged::Untested,
    }
}

/// The tested versions, as `runtime.version_untested` names them: a list (none where the entry names none), which the
/// window words in its language (R13).
pub fn tested_list(c: &Compat) -> Vec<String> {
    c.tested.iter().map(|t| t.version.clone()).collect()
}

// ------------------------------------------------------------------------------------ detection

/// One program detection found (§11.1).
#[derive(Debug, Clone, PartialEq)]
pub struct Candidate {
    pub exe: PathBuf,
    /// native, winget, npm, managed, path, chosen, or a user entry's word.
    pub source: String,
    /// The runner a `.js` program runs on (§11.1).
    pub runner: Option<PathBuf>,
    /// The program file's time (ms) and size, of the file a link points to (E13).
    pub file_ms: u64,
    pub size: u64,
    pub version: Option<String>,
    /// What the version read saw (the evidence of the `version` row).
    pub output: Option<String>,
    /// npm put a placeholder where its install step was skipped (W31).
    pub placeholder: bool,
    /// The npm package's folder, for `version.from: package_json`.
    pub package: Option<PathBuf>,
}

/// What one version read found, kept by program file, time and size (§11.2's cache).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VersionRead {
    pub file_ms: u64,
    pub size: u64,
    pub version: Option<String>,
    pub output: String,
}

/// The status cache (`<data_dir>/runtimes/status.json`, §11.2): version reads by program file, and
/// each runtime's last probe by entry id, program, version and file time. No account label.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Cache {
    #[serde(default)]
    pub versions: BTreeMap<String, VersionRead>,
    #[serde(default)]
    pub probes: BTreeMap<String, ProbeRecord>,
    /// Each runtime's last probe in own-login mode (§11.2: its sign-in and its own models), by entry id. A runtime that
    /// offers only its own sign-in has this one alone.
    #[serde(default)]
    pub own_probes: BTreeMap<String, ProbeRecord>,
}

impl Cache {
    pub fn load(data_dir: &Path) -> Cache {
        std::fs::read(data_dir.join(RUNTIMES_DIR).join(STATUS_FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    pub fn save(&self, data_dir: &Path) -> std::io::Result<()> {
        write_json(&data_dir.join(RUNTIMES_DIR).join(STATUS_FILE), &serde_json::to_value(self).map_err(std::io::Error::other)?)
    }
}

/// Writes a JSON file whole: a temporary file, then a rename.
pub fn write_json(path: &Path, v: &Value) -> std::io::Result<()> {
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d)?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(v).map_err(std::io::Error::other)?)?;
    std::fs::rename(&tmp, path)
}

/// The app's settings of the runtimes (`<data_dir>/settings.json`): the programs the user chose
/// (§4.1 `runtime_paths`) and the app default (§8.3). Keys it does not know are kept.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Settings {
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub runtime_paths: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_runtime: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_runtime_auth: Option<Mode>,
    #[serde(flatten)]
    pub other: serde_json::Map<String, Value>,
}

impl Settings {
    pub fn load(data_dir: &Path) -> Settings {
        std::fs::read(data_dir.join(SETTINGS_FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    pub fn save(&self, data_dir: &Path) -> std::io::Result<()> {
        write_json(&data_dir.join(SETTINGS_FILE), &serde_json::to_value(self).map_err(std::io::Error::other)?)
    }
}

/// A file's time (ms since 1970) and size, of the file a link points to (E13: WinGet's `Links`).
pub fn file_stamp(p: &Path) -> Option<(u64, u64)> {
    let m = std::fs::metadata(p).ok().filter(|m| m.is_file())?;
    let ms = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
    Some((ms, m.len()))
}

/// The file starts as a Windows program does (`MZ`); npm's placeholder does not (W31).
pub fn is_program(p: &Path) -> bool {
    let mut head = [0u8; 2];
    std::fs::File::open(p).and_then(|mut f| f.read_exact(&mut head)).is_ok() && &head == b"MZ"
}

fn is_ext(p: &Path, ext: &str) -> bool {
    p.extension().is_some_and(|x| x.eq_ignore_ascii_case(ext))
}

/// An npm package's folder under the global prefix, when its `package.json` names that package
/// (§11.1: other tools share the names).
fn npm_package(sys: &Sys, package: &str) -> Option<(PathBuf, Value)> {
    let dir = sys.npm_prefix()?.join("node_modules").join(package.replace('/', "\\"));
    let pkg: Value = serde_json::from_slice(&std::fs::read(dir.join("package.json")).ok()?).ok()?;
    (pkg["name"] == package).then_some((dir, pkg))
}

/// The folder of the package a file belongs to: the nearest `package.json` above it.
fn package_of(file: &Path) -> Option<PathBuf> {
    file.ancestors().skip(1).find(|d| d.join("package.json").is_file()).map(Path::to_path_buf)
}

/// The runner named `name` (§11.1 "Runners"): the entry's rules in order.
pub fn runner(e: &Entry, name: &str, sys: &Sys) -> Option<PathBuf> {
    for r in e.agent.runners.get(name)? {
        if let Some(p) = &r.path {
            if let Some(p) = expand(p, sys, &[]).map(PathBuf::from).filter(|p| p.is_file()) {
                return Some(p);
            }
        } else if let Some(n) = &r.on_path {
            if let Some(p) = sys.which(n, ".exe") {
                let new_enough = match &r.min {
                    None => true,
                    Some(min) => program_version(&p).zip(Version::parse(min).ok()).is_some_and(|(v, m)| v >= m),
                };
                if new_enough {
                    return Some(p);
                }
            }
        } else if r.app.is_some() {
            return Some(sys.app_node.clone());
        }
    }
    None
}

/// A runner's version (`node --version` prints `v26.15.0`).
fn program_version(exe: &Path) -> Option<Version> {
    let out = run_capture(Command::new(exe).arg("--version"), VERSION_WAIT).ok()?;
    Version::parse(out.trim().trim_start_matches('v')).ok()
}

fn candidate(exe: PathBuf, source: &str, runner: Option<PathBuf>, package: Option<PathBuf>) -> Option<Candidate> {
    let (file_ms, size) = file_stamp(&exe)?;
    let placeholder = is_ext(&exe, "exe") && !is_program(&exe);
    Some(Candidate { exe, source: source.to_string(), runner, file_ms, size, version: None, output: None, placeholder, package })
}

/// Every program the entry's rules find, in their order, after the one the user chose (`chosen`,
/// §4.1 `runtime_paths`); one program once. Each gets its version (`read_version`).
pub fn detect(e: &Entry, chosen: Option<&str>, sys: &Sys, cache: &mut Cache) -> Vec<Candidate> {
    let mut found: Vec<Candidate> = vec![];
    let js_runner = |r: &Option<String>, file: &Path| if is_ext(file, "js") { r.as_deref().and_then(|n| runner(e, n, sys)) } else { None };
    found.extend(chosen.and_then(|p| chosen_candidate(e, Path::new(p), sys)));
    for rule in &e.agent.detect {
        let source = rule.source.clone().unwrap_or_default();
        let hit: Option<Candidate> = if let Some(p) = &rule.path {
            expand(p, sys, &[]).and_then(|p| {
                let p = PathBuf::from(p);
                let (r, pkg) = (js_runner(&rule.runner, &p), package_of(&p));
                candidate(p, &source, r, pkg)
            })
        } else if let Some(ptr) = &rule.pointer {
            (|| {
                let content = std::fs::read_to_string(expand(&ptr.file, sys, &[])?).ok()?;
                let content = content.trim();
                if content.is_empty() || content.contains(['\\', '/']) || content.contains("..") {
                    return None;
                }
                // The rule's placeholders first; the file's content is put in as it is, never expanded.
                let p = PathBuf::from(expand(&ptr.path, sys, &[])?.replace("{content}", content));
                let (r, pkg) = (js_runner(&rule.runner, &p), package_of(&p));
                candidate(p, &source, r, pkg)
            })()
        } else if let Some(n) = &rule.npm {
            npm_package(sys, &n.package).and_then(|(dir, _)| {
                let p = dir.join(n.entry.replace('/', "\\"));
                let r = js_runner(&rule.runner, &p);
                candidate(p, &source, r, Some(dir))
            })
        } else if let Some(n) = &rule.npm_bin {
            npm_package(sys, &n.package).and_then(|(dir, pkg)| {
                let bin = npm_bin_of(&pkg, &n.bin)?;
                let p = dir.join(bin.replace('/', "\\"));
                let r = js_runner(&rule.runner, &p);
                candidate(p, &source, r, Some(dir))
            })
        } else if let Some(name) = &rule.on_path {
            // An `.exe` only: a `.cmd` launcher needs a shell (W25); npm's are found by the npm rules.
            sys.which(name, ".exe").and_then(|p| {
                let pkg = package_of(&p);
                candidate(p, &source, None, pkg)
            })
        } else {
            None
        };
        if let Some(c) = hit {
            if !found.iter().any(|f| same_path(&f.exe, &c.exe)) {
                found.push(c);
            }
        }
    }
    for c in &mut found {
        read_version(e, c, cache);
    }
    found
}

/// The script an npm package's `bin` gives for the command `name`, by npx's rule: the command of that name, else the
/// package's only one. A registry agent's npx line names no command, so its entry's `bin` is its package's last name,
/// which the package's only command need not have (`@scope/thing-cli` may call it `thing`).
fn npm_bin_of(pkg: &Value, name: &str) -> Option<String> {
    match &pkg["bin"] {
        Value::String(s) => Some(s.clone()),
        Value::Object(o) => o.get(name).or_else(|| o.values().next().filter(|_| o.len() == 1)).and_then(Value::as_str).map(str::to_string),
        _ => None,
    }
}

/// A program the user chose (§4.1 `runtime_paths`, the Agents page's 「选择文件…」): a script runs on
/// the runner the entry's rules name for their scripts. None when there is no such file.
fn chosen_candidate(e: &Entry, p: &Path, sys: &Sys) -> Option<Candidate> {
    let runner_name = e.agent.detect.iter().find_map(|d| d.runner.clone());
    let r = if is_ext(p, "js") { runner_name.and_then(|n| runner(e, &n, sys)) } else { None };
    candidate(p.to_path_buf(), "chosen", r, package_of(p))
}

/// What a file the user picks is to the entry (`choose_runtime_path`): the candidate it would be,
/// with its version read; None when it is no file.
pub fn examine(e: &Entry, p: &Path, sys: &Sys, cache: &mut Cache) -> Option<Candidate> {
    let mut c = chosen_candidate(e, p, sys)?;
    read_version(e, &mut c, cache);
    Some(c)
}

/// The candidate's version, from the cache while its file is unchanged (§11.1), else read: from its
/// package's `package.json`, or by running it once with the rule's arguments.
pub fn read_version(e: &Entry, c: &mut Candidate, cache: &mut Cache) {
    if c.placeholder {
        return;
    }
    let key = c.exe.display().to_string();
    if let Some(v) = cache.versions.get(&key).filter(|v| v.file_ms == c.file_ms && v.size == c.size) {
        c.version = v.version.clone();
        c.output = Some(v.output.clone());
        return;
    }
    let rule = &e.agent.version;
    let (version, output) = if let Some(args) = &rule.args {
        let mut cmd = match &c.runner {
            Some(r) => {
                let mut cmd = Command::new(r);
                cmd.arg(&c.exe);
                cmd
            }
            None => Command::new(&c.exe),
        };
        cmd.args(args).env_clear().envs(crate::PASS_ENV.iter().copied().chain(e.env_pass.iter().map(String::as_str)).filter_map(|k| std::env::var_os(k).map(|v| (k.to_string(), v))));
        if let Some(d) = c.exe.parent() {
            cmd.current_dir(d);
        }
        let out = run_capture(&mut cmd, VERSION_WAIT).unwrap_or_else(|e| e);
        let pattern = rule.pattern.as_deref().and_then(|p| Pattern::parse(p).ok());
        (pattern.and_then(|p| p.find(out.trim())), clip(out.trim(), EVIDENCE_CHARS))
    } else {
        let v = c.package.as_ref().and_then(|d| std::fs::read(d.join("package.json")).ok()).and_then(|b| serde_json::from_slice::<Value>(&b).ok()).and_then(|p| p["version"].as_str().map(str::to_string));
        (v.clone(), v.unwrap_or_default())
    };
    c.version = version.clone();
    c.output = Some(output.clone());
    cache.versions.insert(key, VersionRead { file_ms: c.file_ms, size: c.size, version, output });
}

/// Runs a program hidden, its output to a pipe, for at most `wait`: its standard output (what it
/// printed, up to `OUTPUT_MAX`), or why it gave none.
pub fn run_capture(cmd: &mut Command, wait: Duration) -> Result<String, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let mut out = child.stdout.take().expect("piped");
    let reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = (&mut out).take(OUTPUT_MAX).read_to_end(&mut bytes);
        let _ = std::io::copy(&mut out, &mut std::io::sink());
        bytes
    });
    let end = Instant::now() + wait;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < end => std::thread::sleep(PROCESS_POLL),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("no answer within {} s", wait.as_secs()));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(String::from_utf8_lossy(&reader.join().unwrap_or_default()).into_owned())
}

pub fn clip(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(n).collect::<String>())
    }
}

// --------------------------------------------------------------------------------------- doctor

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CheckState {
    Pass,
    Warn,
    Fail,
    Skip,
}

/// One row of the doctor (§11.2): its check, how it went, why not (Appendix A), what it saw (data).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CheckRow {
    pub id: String,
    pub state: CheckState,
    pub msg: Option<Msg>,
    pub evidence: Option<String>,
    /// An adapter's own row (§3.7, from MR.2): its label and the setup method that fixes it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fix: Option<String>,
}

impl CheckRow {
    pub fn new(id: &str, state: CheckState, msg: Option<Msg>, evidence: Option<String>) -> CheckRow {
        CheckRow { id: id.to_string(), state, msg, evidence: evidence.map(|e| clip(&e, EVIDENCE_CHARS)), label: None, fix: None }
    }
    /// Passed, passed with a note, or skipped where it does not apply (an own-login probe's spend, §11.2).
    pub fn ok(&self) -> bool {
        matches!(self.state, CheckState::Pass | CheckState::Warn | CheckState::Skip)
    }
}

/// The doctor's own checks, in their order (§11.2).
pub const CHECKS: &[&str] = &["found", "version", "launch", "handshake", "spend", "sign_in", "models"];
/// The most rows an adapter adds to the doctor (§3.7 `ready.checks`); the rest are not read.
pub const ADAPTER_ROWS_MAX: usize = 8;
/// Characters of an adapter row's label in its own words (an adapter of a user entry: shown as data).
pub const ROW_LABEL_CHARS: usize = 80;
/// A built-in adapter's row is labelled by the catalog key of this prefix and its id (§3.7: `doctor.check.<id>`).
pub const ROW_KEY_PREFIX: &str = "doctor.check.";

/// An adapter row's id: `[a-z0-9_-]`, as long as an entry id, and none of the doctor's own (`CHECKS`).
fn valid_row_id(id: &str) -> bool {
    (1..=ID_MAX).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_') && !CHECKS.contains(&id)
}

/// An adapter's label in its own words (§3.7): a text, or one per language; clipped. None for any other shape.
fn own_label(v: &Value) -> Option<Value> {
    match v {
        Value::String(s) if !s.trim().is_empty() => Some(Value::String(clip(s, ROW_LABEL_CHARS))),
        Value::Object(o) if !o.is_empty() && o.values().all(|x| x.as_str().is_some_and(|s| !s.trim().is_empty())) => {
            Some(Value::Object(o.iter().map(|(k, x)| (k.clone(), Value::String(clip(x.as_str().expect("checked"), ROW_LABEL_CHARS)))).collect()))
        }
        _ => None,
    }
}

/// The rows an adapter adds to the doctor (§3.7 `ready.checks`, §11.2; pi's `shell` and `search`), as the window shows
/// them: each with an id of its own, its state, its label as a registry text (`Text`), its evidence (data, clipped) and
/// the `setup` method of the entry that fixes it. A built-in entry's adapter is the app's own: its row's label is the
/// catalog key `doctor.check.<id>`, whatever the adapter wrote; any other adapter's label is its own words, shown as data
/// (§8.1). A row of another shape, or an id seen before, is not read.
pub fn adapter_rows(ready: &Value, e: &Entry, builtin: bool) -> Vec<CheckRow> {
    let mut out: Vec<CheckRow> = vec![];
    for r in ready["checks"].as_array().into_iter().flatten().take(ADAPTER_ROWS_MAX) {
        let Some(id) = r["id"].as_str().filter(|id| valid_row_id(id) && !out.iter().any(|x| x.id == *id)) else { continue };
        let state = match r["state"].as_str() {
            Some("pass") => CheckState::Pass,
            Some("warn") => CheckState::Warn,
            Some("fail") => CheckState::Fail,
            _ => continue,
        };
        let label = if builtin {
            Text::key(&format!("{ROW_KEY_PREFIX}{id}"))
        } else {
            let Some(data) = own_label(&r["label"]) else { continue };
            Text::Data { data }
        };
        let mut row = CheckRow::new(id, state, None, r["evidence"].as_str().map(str::to_string));
        row.label = Some(serde_json::to_value(label).expect("a text is JSON"));
        row.fix = r["fix"].as_str().filter(|f| e.agent.setup.iter().any(|m| m.id.as_deref() == Some(*f))).map(str::to_string);
        out.push(row);
    }
    out
}

/// The probe's rows for one program at one version and file time (§11.2 `launch`, `handshake`,
/// `spend`), by the doctor's probe or by a task's own handshake.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProbeRecord {
    pub exe: String,
    pub version: Option<String>,
    pub file_ms: u64,
    pub rows: Vec<CheckRow>,
    pub at: u64,
    /// What the runtime reported it can do (`ready.caps`, §3.7): it narrows the declared capabilities (§2.2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caps: Option<Value>,
    /// An own-login probe: whether the runtime is signed in, and the kind of its account (never its label, §3.7).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<Account>,
    /// An own-login probe: the runtime's own models (`ready.models`, §8.4).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub models: Vec<OwnModel>,
}

/// A runtime's sign-in as its `ready.account` says it (§3.7); the label is kept apart, in memory only.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Account {
    pub signed_in: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}

/// The account kind of a plan sign-in (§7.3 `plan`): nobody is billed per token.
pub const ACCOUNT_SUBSCRIPTION: &str = "subscription";

/// One of a runtime's own models (`ready.models`, §3.7), for own-login mode.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OwnModel {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub efforts: Vec<crate::controls::Effort>,
    #[serde(default)]
    pub thinking_off: bool,
    #[serde(default)]
    pub fast: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u32>,
}

/// Models of a `ready` read for the record: at most `OWN_MODELS_MAX`, each id a valid model name; unknown effort levels
/// left out.
pub const OWN_MODELS_MAX: usize = 200;

pub fn own_models(ready: &Value) -> Vec<OwnModel> {
    let rows = ready["models"].as_array().map(Vec::as_slice).unwrap_or(&[]);
    rows.iter()
        .take(OWN_MODELS_MAX)
        .filter_map(|m| {
            let id = m["id"].as_str().filter(|s| crate::providers::valid_model_name(s))?;
            Some(OwnModel {
                id: id.to_string(),
                name: m["name"].as_str().map(|n| clip(n, EVIDENCE_CHARS)),
                efforts: m["efforts"].as_array().into_iter().flatten().filter_map(|e| e.as_str().and_then(crate::controls::Effort::parse)).collect(),
                thinking_off: m["thinking_off"] == true,
                fast: m["fast"] == true,
                context_window: m["context_window"].as_u64().and_then(|n| u32::try_from(n).ok()),
            })
        })
        .collect()
}

/// `ready.account` read (§3.7): signed in only when it says so; the label is not taken.
pub fn account_of(ready: &Value) -> Account {
    Account { signed_in: ready["account"]["signed_in"] == true, kind: ready["account"]["kind"].as_str().map(|k| clip(k, ID_MAX)) }
}

impl ProbeRecord {
    /// Taken for this program as it is now.
    pub fn for_candidate(&self, c: &Candidate) -> bool {
        same_path(Path::new(&self.exe), &c.exe) && self.version == c.version && self.file_ms == c.file_ms
    }
    pub fn row(&self, id: &str) -> Option<&CheckRow> {
        self.rows.iter().find(|r| r.id == id)
    }
}

/// The app's model services as a runtime in gateway mode sees them: the ready ones (the gateway
/// translates OpenAI format, F14, so each works with `anthropic`), with their models.
#[derive(Debug, Clone, Default)]
pub struct Services {
    pub ids: Vec<String>,
    pub models: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Found {
    pub exe: String,
    pub version: Option<String>,
    pub source: String,
    pub file_ms: u64,
    /// What runs the program when it is a script (§11.1 "Runners": pi's Node), as the core starts it.
    pub runner: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AuthState {
    pub mode: Mode,
    pub ready: bool,
    pub account_label: Option<String>,
    pub services: Vec<String>,
    /// What a task in this mode can do (§2.2): the declaration, the kit's measurement for the program's version, and this
    /// mode's last probe of this very program (MR.7: pi's gateway sessions report no model switch, its own login's do).
    pub caps: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ModelRow {
    pub id: String,
    pub name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CompatView {
    pub range: Option<String>,
    pub tested: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct UpdateView {
    pub busy_blocks: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LoginView {
    pub providers: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct IsolationView {
    pub mode: Mode,
    pub loads: Vec<String>,
    pub skips: Vec<String>,
}

/// One runtime as the core knows it (§11.2), with what the Agents page and the first-run card read
/// beside it (docs/runtime-notes.md, WR1's contract).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RuntimeStatus {
    pub id: String,
    pub name: Text,
    pub glyph: Glyph,
    pub protocol: Proto,
    pub candidates: Vec<Found>,
    pub chosen: Option<usize>,
    pub checks: Vec<CheckRow>,
    /// Every check passed, passed with a note, or did not apply (skip).
    pub ready: bool,
    pub auth: Vec<AuthState>,
    /// Effective capabilities (§2.2): the declaration, the kit's measurement for the program's version, and the last
    /// report of this program (the probe's or a task's).
    pub caps: Option<Value>,
    pub models: Vec<ModelRow>,
    pub tested: bool,
    pub modified: bool,
    pub checked_at: u64,
    pub compat: CompatView,
    pub installable: bool,
    pub update: Option<UpdateView>,
    pub login: Option<LoginView>,
    pub isolation: Vec<IsolationView>,
    pub side_hosts: Vec<String>,
    pub user_entry: bool,
    /// Whether it can run a pipeline stage and a read-only role's task, by its capabilities as they are now (C2): each
    /// absent, or the refusal such a task gets at its start.
    pub fit: crate::caps::Fit,
}

/// The version row of a program that answered (§11.2).
fn version_row(e: &Entry, c: &Candidate) -> CheckRow {
    let id = e.id.as_str();
    let Some(v) = c.version.as_deref() else {
        let detail = c.output.clone().filter(|o| !o.is_empty()).unwrap_or_default();
        return CheckRow::new("version", CheckState::Fail, Some(msg!("runtime.chosen_invalid", path = c.exe.display().to_string(), detail = clip(&detail, EVIDENCE_CHARS))), c.output.clone());
    };
    let (state, m) = match judge(&e.agent.compat, e.agent.version.scheme, v) {
        Judged::Tested => (CheckState::Pass, None),
        Judged::Untested => (CheckState::Warn, Some(msg!("runtime.version_untested", runtime = id, version = v, tested = tested_list(&e.agent.compat)))),
        Judged::Low { min } => (CheckState::Fail, Some(msg!("runtime.version_low", runtime = id, version = v, min = min))),
        Judged::High { max } => (CheckState::Fail, Some(msg!("runtime.version_high", runtime = id, version = v, max = max))),
        Judged::Unreadable => (CheckState::Fail, Some(msg!("runtime.chosen_invalid", path = c.exe.display().to_string(), detail = v))),
    };
    CheckRow::new("version", state, m, c.output.clone())
}

/// Which of the entry's auth modes are ready for the program in use, in the order the entry tries them (§8.3 step 2):
/// gateway mode when a model service of the app works with it; own-login mode when the last own-login probe of this very
/// program found it signed in.
pub fn mode_states(e: &Entry, chosen: Option<&Candidate>, own: Option<&ProbeRecord>, services: &Services) -> Vec<(Mode, bool)> {
    let signed_in = chosen.and_then(|c| own.filter(|p| p.for_candidate(c))).and_then(|p| p.account.as_ref()).is_some_and(|a| a.signed_in);
    e.auth.order().into_iter().map(|m| (m, match m {
        Mode::Gateway => !services.ids.is_empty(),
        Mode::OwnLogin => signed_in,
    })).collect()
}

/// The mode the doctor's sign-in and models rows are about: the first ready one in the entry's order, else its first.
fn rows_mode(states: &[(Mode, bool)]) -> Mode {
    states.iter().find(|(_, r)| *r).or(states.first()).map_or(Mode::Gateway, |(m, _)| *m)
}

/// The doctor's rows for the program in use (§11.2), about the mode a task would take by default (`rows_mode`): found and
/// version from detection; launch, handshake and spend from the last probe of this very program (version and file time)
/// in that mode (an own-login probe's spend row is `skip`); sign-in and models: the app's model services in gateway mode,
/// the own-login probe's account and models in own-login mode (none before a probe ran, as launch and handshake).
pub fn rows(e: &Entry, chosen: Option<&Candidate>, probe: Option<&ProbeRecord>, own: Option<&ProbeRecord>, services: &Services) -> Vec<CheckRow> {
    let id = e.id.as_str();
    let Some(c) = chosen else {
        return vec![CheckRow::new("found", CheckState::Fail, Some(msg!("runtime.not_found", runtime = id)), None)];
    };
    let exe = c.exe.display().to_string();
    if c.placeholder {
        return vec![CheckRow::new("found", CheckState::Fail, Some(msg!("runtime.npm_placeholder", runtime = id)), Some(exe))];
    }
    let mut out = vec![CheckRow::new("found", CheckState::Pass, None, Some(exe)), version_row(e, c)];
    let own = own.filter(|p| p.for_candidate(c));
    let mode = rows_mode(&mode_states(e, Some(c), own, services));
    let probed = match mode {
        Mode::Gateway => probe.filter(|p| p.for_candidate(c)),
        Mode::OwnLogin => own,
    };
    if let Some(p) = probed {
        out.extend(["launch", "handshake", "spend"].iter().filter_map(|k| p.row(k).cloned()));
    }
    match mode {
        Mode::Gateway if services.ids.is_empty() => out.push(CheckRow::new("sign_in", CheckState::Fail, Some(msg!("runtime.no_service", runtime = id)), None)),
        Mode::Gateway => {
            out.push(CheckRow::new("sign_in", CheckState::Pass, None, Some(services.ids.join(", "))));
            out.push(if services.models.is_empty() {
                CheckRow::new("models", CheckState::Fail, Some(msg!("runtime.no_models", runtime = id)), None)
            } else {
                CheckRow::new("models", CheckState::Pass, None, Some(services.models.iter().take(EVIDENCE_MODELS).cloned().collect::<Vec<_>>().join(", ")))
            });
        }
        Mode::OwnLogin => {
            // An entry that lists no host of its own sign-in: the proxy refuses its model requests (R1) until a host is added
            // (`Core::add_own_login_host`, from the task's `runtime.host_refused` notice).
            if e.auth.own_hosts(None).is_empty() {
                out.push(CheckRow::new(OWN_HOSTS_ROW, CheckState::Warn, Some(msg!("runtime.own_hosts_none", runtime = id)), None));
            }
            if let Some(a) = own.and_then(|p| p.account.as_ref()) {
                if !a.signed_in {
                    out.push(CheckRow::new("sign_in", CheckState::Fail, Some(msg!("runtime.not_signed_in", runtime = id)), None));
                } else {
                    out.push(CheckRow::new("sign_in", CheckState::Pass, None, a.kind.clone()));
                    let models: Vec<&str> = own.map(|p| p.models.iter().map(|m| m.id.as_str()).collect()).unwrap_or_default();
                    out.push(if models.is_empty() {
                        CheckRow::new("models", CheckState::Fail, Some(msg!("runtime.no_models", runtime = id)), None)
                    } else {
                        CheckRow::new("models", CheckState::Pass, None, Some(models.iter().take(EVIDENCE_MODELS).copied().collect::<Vec<_>>().join(", ")))
                    });
                }
            }
        }
    }
    // The adapter's own rows of that probe (§11.2's last row, `adapter_rows`).
    out.extend(probed.into_iter().flat_map(|p| p.rows.iter().filter(|r| !CHECKS.contains(&r.id.as_str())).cloned()));
    out
}

/// The status the window shows (§11.2): the entry, what detection found, the doctor's rows, each auth mode's readiness
/// with the own sign-in's account label (`label`: held in memory only, never in the cache or the audit, §3.7), and the
/// runtime's own models from its own-login probe.
pub fn status(l: &Loaded, found: &[Candidate], probe: Option<&ProbeRecord>, own: Option<&ProbeRecord>, label: Option<&str>, services: &Services, checked_at: u64) -> RuntimeStatus {
    let e = &l.entry;
    let chosen = found.first();
    let checks = rows(e, chosen, probe, own, services);
    let ready = checks.iter().all(CheckRow::ok);
    let tested = chosen.and_then(|c| c.version.as_deref()).is_some_and(|v| judge(&e.agent.compat, e.agent.version.scheme, v) == Judged::Tested);
    let update = chosen.and_then(|c| e.agent.update.iter().find(|m| m.source.as_deref() == Some(c.source.as_str()))).map(|m| UpdateView { busy_blocks: m.busy_blocks });
    let reported = chosen.and_then(|c| probe.filter(|p| p.for_candidate(c))).and_then(|p| p.caps.as_ref());
    let version = chosen.and_then(|c| c.version.as_deref());
    let (effective, _) = declared_caps(e, version, reported);
    let own = chosen.and_then(|c| own.filter(|p| p.for_candidate(c)));
    let own_caps = declared_caps(e, version, own.and_then(|p| p.caps.as_ref())).0.record().clone();
    let states = mode_states(e, chosen, own, services);
    RuntimeStatus {
        id: e.id.clone(),
        name: e.name(),
        glyph: e.glyph.clone(),
        protocol: e.protocol,
        candidates: found.iter().map(|c| Found { exe: c.exe.display().to_string(), version: c.version.clone(), source: c.source.clone(), file_ms: c.file_ms, runner: c.runner.as_ref().map(|r| r.display().to_string()) }).collect(),
        chosen: chosen.map(|_| 0),
        checks,
        ready,
        auth: e.auth.modes.iter().map(|m| {
            let ready = states.iter().any(|(x, r)| x == m && *r);
            match m {
                Mode::Gateway => AuthState { mode: *m, ready, account_label: None, services: services.ids.clone(), caps: effective.record().clone() },
                Mode::OwnLogin => AuthState { mode: *m, ready, account_label: label.filter(|_| ready).map(str::to_string), services: vec![], caps: own_caps.clone() },
            }
        }).collect(),
        caps: Some(effective.record().clone()),
        models: own.map(|p| p.models.iter().map(|m| ModelRow { id: m.id.clone(), name: m.name.clone() }).collect()).unwrap_or_default(),
        tested,
        modified: l.modified,
        checked_at,
        compat: CompatView { range: e.agent.compat.range.clone().filter(|r| !admits_every_version(r)), tested: e.agent.compat.tested.iter().map(|t| t.version.clone()).collect() },
        installable: !e.agent.install.is_empty(),
        update,
        login: e.agent.login.as_ref().map(|m| LoginView { providers: m.providers.clone() }),
        isolation: e.isolation.iter().map(|(m, p)| IsolationView { mode: *m, loads: p.loads.clone(), skips: p.skips.clone() }).collect(),
        side_hosts: e.auth.gateway.as_ref().map(|g| g.side_hosts.clone()).unwrap_or_default(),
        user_entry: l.user,
        fit: crate::caps::fit(&effective, &e.id),
    }
}

// --------------------------------------------------------------------------------- install plans

/// A change an install method makes (§11.3), placeholders filled.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Change {
    PathUser,
    Folder { path: String },
}

/// What a method needs first: `node`, `windows`, or another program, at least `min`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Need {
    pub name: String,
    pub min: String,
}

/// An official way to install, update, sign in or set up (§11.3). `sha256` is the hash of the exact
/// command the core would run (`command_sha256`): `run_*` runs only a command the window was shown.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PlanMethod {
    Command {
        id: String,
        label: Text,
        shell: Shell,
        command: String,
        sha256: String,
        source: Option<String>,
        docs: String,
        publisher: Text,
        changes: Vec<Change>,
        needs: Vec<Need>,
        auto_updates: Option<bool>,
        interactive: bool,
    },
    Link {
        id: String,
        label: Text,
        link: String,
        docs: String,
        publisher: Text,
    },
}

impl PlanMethod {
    pub fn id(&self) -> &str {
        match self {
            PlanMethod::Command { id, .. } | PlanMethod::Link { id, .. } => id,
        }
    }
    pub fn docs(&self) -> &str {
        match self {
            PlanMethod::Command { docs, .. } | PlanMethod::Link { docs, .. } => docs,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct InstallPlan {
    pub methods: Vec<PlanMethod>,
}

/// What a console runs (§11.3).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Op {
    Install,
    Update,
    Login(Option<String>),
    Setup(String),
}

impl Op {
    pub fn name(&self) -> &'static str {
        match self {
            Op::Install => "install",
            Op::Update => "update",
            Op::Login(_) => "login",
            Op::Setup(_) => "setup",
        }
    }
}

/// The hash of a command as the core would run it: its shell and its text.
pub fn command_sha256(shell: Shell, command: &str) -> String {
    crate::sha256_hex(format!("{}\n{command}", shell.name()).as_bytes())
}

/// A program and its arguments as one `cmd` command line.
fn cmd_line(exe: &Path, args: &[String]) -> String {
    let q = |s: &str| if s.is_empty() || s.contains([' ', '\t', '&', '|', '<', '>', '^', '(', ')']) { format!("\"{s}\"") } else { s.to_string() };
    std::iter::once(format!("\"{}\"", exe.display())).chain(args.iter().map(|a| q(a))).collect::<Vec<_>>().join(" ")
}

/// One method as the window shows it, placeholders filled; None when it names a variable or a
/// placeholder this use does not have (skipped, §4.2), or runs the program and none was found. A
/// command method is labelled by its id (`METHOD_LABELS`), one that runs the program by its own
/// command line (`claude update`). Only an install names the URL its script comes from.
fn plan_method(e: &Entry, m: &Method, id: &str, op: &Op, chosen: Option<&Candidate>, sys: &Sys) -> Option<PlanMethod> {
    let publisher = Text::data(m.publisher.as_deref().or_else(|| e.agent.install.iter().find_map(|x| x.publisher.as_deref())).unwrap_or_default());
    let docs = m.docs.clone().unwrap_or_else(|| e.agent.docs.clone());
    if let Some(link) = &m.link {
        return Some(PlanMethod::Link { id: id.to_string(), label: Text::key(LINK_LABEL), link: link.clone(), docs, publisher });
    }
    let mut named: Vec<(&str, String)> = vec![];
    // The program found, its folder (C5: pi's sign-in runs the cli.js beside the entry point found) and what runs it.
    if let Some(c) = chosen {
        named.push(("exe", c.exe.display().to_string()));
        named.push(("exe_dir", c.exe.parent().map(|d| d.display().to_string()).unwrap_or_default()));
        if let Some(r) = &c.runner {
            named.push(("runner", r.display().to_string()));
        }
    }
    if let Op::Login(Some(p)) = op {
        named.push(("provider", p.clone()));
    }
    let (shell, command, label) = match (&m.args, &m.shell, &m.command) {
        (Some(args), _, _) => {
            let exe = &chosen?.exe;
            let args: Vec<String> = args.iter().map(|a| expand(a, sys, &named)).collect::<Option<_>>()?;
            let name = exe.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            (Shell::Cmd, cmd_line(exe, &args), Text::data(&std::iter::once(name).chain(args).collect::<Vec<_>>().join(" ")))
        }
        (None, Some(shell), Some(command)) => {
            let label = METHOD_LABELS.iter().find(|(k, _)| *k == id).map_or_else(|| Text::data(id), |(_, v)| Text::key(v));
            (*shell, expand(command, sys, &named)?, label)
        }
        _ => return None,
    };
    // A change that names an unset variable skips the method, as its command would; a kind the
    // window does not draw is left out.
    let mut changes = vec![];
    for c in &m.changes {
        if c == CHANGE_PATH_USER {
            changes.push(Change::PathUser);
        } else if let Some(p) = c.strip_prefix(CHANGE_FOLDER) {
            changes.push(Change::Folder { path: expand(p, sys, &named)? });
        }
    }
    let needs = m.needs.iter().map(|n| match n.split_once(">=") {
        Some((name, min)) => Need { name: name.trim().to_string(), min: min.trim().to_string() },
        None => Need { name: n.trim().to_string(), min: String::new() },
    }).collect();
    Some(PlanMethod::Command {
        id: id.to_string(),
        label,
        shell,
        sha256: command_sha256(shell, &command),
        command,
        source: m.source.clone().filter(|_| *op == Op::Install),
        docs,
        publisher,
        changes,
        needs,
        auto_updates: m.auto_updates,
        interactive: m.interactive,
    })
}

/// The methods the window shows for `op` (§11.3): an install's official methods; the update for the
/// source of the program in use; the sign-in (for one provider where it signs in per provider); a
/// setup method by its id.
pub fn plan(e: &Entry, op: &Op, chosen: Option<&Candidate>, sys: &Sys) -> InstallPlan {
    let methods = match op {
        Op::Install => e.agent.install.iter().filter_map(|m| plan_method(e, m, m.id.as_deref().unwrap_or_default(), op, chosen, sys)).collect(),
        Op::Update => chosen
            .and_then(|c| e.agent.update.iter().find(|m| m.source.as_deref() == Some(c.source.as_str())))
            .and_then(|m| plan_method(e, m, m.source.as_deref().unwrap_or_default(), op, chosen, sys))
            .into_iter()
            .collect(),
        Op::Login(_) => e.agent.login.iter().filter_map(|m| plan_method(e, m, "login", op, chosen, sys)).collect(),
        Op::Setup(id) => e.agent.setup.iter().filter(|m| m.id.as_deref() == Some(id.as_str())).filter_map(|m| plan_method(e, m, id, op, chosen, sys)).collect(),
    };
    InstallPlan { methods }
}

/// The method of a plan that `run_*` may run: the one named (an install's id; the only one for the
/// others) whose command hashes to `sha256`, the hash the window was shown (§11.3).
pub fn shown<'a>(p: &'a InstallPlan, method: Option<&str>, sha256: &str, runtime: &str) -> Result<(&'a str, Shell, &'a str), Msg> {
    p.methods
        .iter()
        .find_map(|m| match m {
            PlanMethod::Command { id, shell, command, sha256: h, .. } if method.is_none_or(|x| x == id) && h == sha256 => Some((id.as_str(), *shell, command.as_str())),
            _ => None,
        })
        .ok_or_else(|| msg!("runtime.install_hash", runtime = runtime))
}

// ------------------------------------------------------------------------------- the console

/// An install console's exit file (§11.3).
pub fn exit_file(data_dir: &Path, runtime: &str) -> PathBuf {
    data_dir.join(RUNTIMES_DIR).join(format!("{EXIT_FILE_PREFIX}{runtime}{EXIT_FILE_SUFFIX}"))
}

/// A PowerShell literal string.
fn ps_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

/// Text for `powershell.exe -EncodedCommand`: base64 of its UTF-16LE.
pub fn ps_encoded(script: &str) -> String {
    use base64::Engine;
    let bytes: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// The console's wrapper (§11.3), a PowerShell command for `powershell.exe -NoLogo -NoProfile
/// -EncodedCommand`: it shows the command, runs it in a child (`powershell.exe` for a PowerShell
/// method, `cmd.exe /d /s /c` for a cmd one, both from Windows' own folder), so an installer's `exit`
/// ends the child and not the console; writes the child's exit code to `exit_file`; and waits for
/// Enter under `done_line`.
pub fn wrapper(shell: Shell, command: &str, exit_file: &Path, done_line: &str) -> String {
    let child = match shell {
        Shell::Powershell => format!(
            "$i = New-Object System.Diagnostics.ProcessStartInfo ([System.Environment]::SystemDirectory + '\\WindowsPowerShell\\v1.0\\powershell.exe'), ('-NoLogo -NoProfile -EncodedCommand ' + {})",
            ps_quote(&ps_encoded(command))
        ),
        Shell::Cmd => format!(
            "$i = New-Object System.Diagnostics.ProcessStartInfo ([System.Environment]::SystemDirectory + '\\cmd.exe'), ('/d /s /c \"' + {} + '\"')",
            ps_quote(command)
        ),
    };
    [
        format!("Write-Host {}", ps_quote(command)),
        "Write-Host ''".to_string(),
        child,
        "$i.UseShellExecute = $false".to_string(),
        "$p = [System.Diagnostics.Process]::Start($i)".to_string(),
        "$p.WaitForExit()".to_string(),
        format!("[System.IO.File]::WriteAllText({}, [string]$p.ExitCode)", ps_quote(&exit_file.display().to_string())),
        "Write-Host ''".to_string(),
        format!("Write-Host {}", ps_quote(done_line)),
        "[void][System.Console]::ReadLine()".to_string(),
    ]
    .join("\n")
}

/// The command line of the console process.
pub fn console_line(wrapper: &str) -> String {
    format!("\"{}\" -NoLogo -NoProfile -EncodedCommand {}", powershell_exe().display(), ps_encoded(wrapper))
}

/// The exit code a console wrote, if it wrote one.
pub fn read_exit(file: &Path) -> Option<i32> {
    std::fs::read_to_string(file).ok()?.trim().parse().ok()
}

/// The environment of an install console (§11.3): the app's own, with PATH read again from the
/// machine's and the user's `Environment` keys (in that order, as Windows builds it), so a program an
/// install just put on PATH is found. Without either key the app's PATH stays.
pub fn console_env(app: Vec<(String, String)>, machine_path: Option<String>, user_path: Option<String>) -> Vec<(String, String)> {
    let fresh: Vec<String> = [machine_path, user_path].into_iter().flatten().filter(|s| !s.trim().is_empty()).collect();
    if fresh.is_empty() {
        return app;
    }
    let mut env: Vec<(String, String)> = app.into_iter().filter(|(k, _)| !k.eq_ignore_ascii_case("PATH")).collect();
    env.push(("Path".to_string(), fresh.join(";")));
    env
}

/// The PATH values of the machine's and the user's `Environment` keys.
#[cfg(windows)]
pub fn registry_paths() -> (Option<String>, Option<String>) {
    (reg::string(reg::HKLM, MACHINE_ENV_KEY, "Path"), reg::string(reg::HKCU, USER_ENV_KEY, "Path"))
}

/// How an install console shows: in front, as the app opens it; or minimized and not in front (the
/// e2e script's harmless command, so a test does not take the desktop's focus).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Show {
    Normal,
    Background,
}

/// A console the core opened: its process.
#[cfg(windows)]
pub struct Console {
    handle: windows_sys::Win32::Foundation::HANDLE,
    pub pid: u32,
}

#[cfg(windows)]
unsafe impl Send for Console {}

#[cfg(windows)]
impl Console {
    /// Opens a new, visible console (`CREATE_NEW_CONSOLE`) running `line`, outside every Job, without
    /// handing it standard handles (no `STARTF_USESTDHANDLES`): the core runs without a console, and
    /// CreateProcess passes given handles on unchecked, so the program gets the new console's own
    /// input and output, which an installer's questions need (§11.3, E14).
    pub fn open(line: &str, cwd: &Path, env: &[(String, String)], show: Show) -> std::io::Result<Console> {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{CreateProcessW, CREATE_NEW_CONSOLE, CREATE_UNICODE_ENVIRONMENT, PROCESS_INFORMATION, STARTF_USESHOWWINDOW, STARTUPINFOW};
        /// SW_SHOWMINNOACTIVE (winuser.h).
        const SW_SHOWMINNOACTIVE: u16 = 7;
        let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
        let mut sorted: Vec<&(String, String)> = env.iter().collect();
        sorted.sort_by_key(|(k, _)| k.to_uppercase());
        let mut block: Vec<u16> = sorted.iter().flat_map(|(k, v)| format!("{k}={v}").encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>()).collect();
        block.push(0);
        let mut cmd = wide(line);
        let dir = wide(&cwd.display().to_string());
        let mut si: STARTUPINFOW = unsafe { std::mem::zeroed() };
        si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
        if show == Show::Background {
            si.dwFlags = STARTF_USESHOWWINDOW;
            si.wShowWindow = SW_SHOWMINNOACTIVE;
        }
        let mut pi: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
        let ok = unsafe {
            CreateProcessW(std::ptr::null(), cmd.as_mut_ptr(), std::ptr::null(), std::ptr::null(), 0, CREATE_NEW_CONSOLE | CREATE_UNICODE_ENVIRONMENT, block.as_ptr() as *const _, dir.as_ptr(), &si, &mut pi)
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error());
        }
        unsafe { CloseHandle(pi.hThread) };
        Ok(Console { handle: pi.hProcess, pid: pi.dwProcessId })
    }

    /// Whether the console's process has ended, waiting at most `wait`.
    pub fn ended(&self, wait: Duration) -> bool {
        use windows_sys::Win32::System::Threading::WaitForSingleObject;
        /// WAIT_OBJECT_0 (synchapi.h).
        const WAIT_OBJECT_0: u32 = 0;
        unsafe { WaitForSingleObject(self.handle, wait.as_millis().min(u128::from(u32::MAX - 1)) as u32) == WAIT_OBJECT_0 }
    }
}

#[cfg(windows)]
impl Drop for Console {
    fn drop(&mut self) {
        unsafe { windows_sys::Win32::Foundation::CloseHandle(self.handle) };
    }
}

// ----------------------------------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::collections::HashMap;
    use std::fs;

    /// A scratch folder, removed when the test ends (also when it fails).
    struct Tmp(PathBuf);
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn tmp(tag: &str) -> (Tmp, PathBuf) {
        let d = std::env::temp_dir().join(format!("ade-rt-{tag}-{}", crate::random_hex(4)));
        fs::create_dir_all(&d).unwrap();
        let d = crate::manifest::strip_verbatim(&fs::canonicalize(&d).unwrap());
        (Tmp(d.clone()), d)
    }

    /// R1: an own-login entry reaches the hosts listed for any provider (`OWN_HOSTS_ANY`) whatever provider a task names, and
    /// the shipped Gemini CLI, Codex and Goose list their vendors' hosts; an entry that lists none gets the doctor's note.
    /// The compat view states no range an entry does not mean (`>=0.0.0`).
    #[test]
    fn own_login_hosts_and_the_doctors_note() {
        let mut v: Value = serde_json::from_str(BUILTIN.iter().find(|(file, _)| *file == "gemini.json").unwrap().1).unwrap();
        let e = parse_entry(&v.to_string()).unwrap();
        assert!(e.auth.own_hosts(None).contains(&"cloudcode-pa.googleapis.com".to_string()) && e.auth.own_hosts(Some("x")).contains(&"generativelanguage.googleapis.com".to_string()));
        for id in ["codex", "goose"] {
            let e = parse_entry(BUILTIN.iter().find(|(file, _)| *file == format!("{id}.json")).unwrap().1).unwrap();
            assert!(!e.auth.own_hosts(None).is_empty(), "{id}");
        }
        v["auth"]["own_login"]["hosts"] = serde_json::json!({});
        let bare = parse_entry(&v.to_string()).unwrap();
        let c = Candidate { exe: r"C:\g\gemini.js".into(), source: "npm".into(), runner: None, file_ms: 1, size: 1, version: Some("0.31.0".into()), output: None, placeholder: false, package: None };
        let services = Services { ids: vec![], models: vec![] };
        let note = rows(&bare, Some(&c), None, None, &services).into_iter().find(|r| r.id == OWN_HOSTS_ROW).expect("the doctor's note");
        assert_eq!((note.state, note.msg), (CheckState::Warn, Some(msg!("runtime.own_hosts_none", runtime = "gemini"))));
        assert!(!rows(&e, Some(&c), None, None, &services).iter().any(|r| r.id == OWN_HOSTS_ROW), "the shipped entry lists its hosts");
        assert!(admits_every_version(">=0.0.0") && !admits_every_version(">=0.1.0") && !admits_every_version(">=2.6.7, <3.0.0"));
        // The status the Agents page reads: no range for an entry written for no version, an entry's own range as it is.
        let view = |e: &Entry| status(&Loaded { entry: e.clone(), file: "f".into(), user: false, modified: false }, &[c.clone()], None, None, None, &services, 1).compat;
        for id in ["gemini", "codex", "goose"] {
            let e = parse_entry(BUILTIN.iter().find(|(file, _)| *file == format!("{id}.json")).unwrap().1).unwrap();
            assert_eq!((e.agent.compat.range.as_deref(), view(&e).range), (Some(">=0.0.0"), None), "{id}");
        }
        let pi = parse_entry(BUILTIN.iter().find(|(file, _)| *file == "pi.json").unwrap().1).unwrap();
        assert_eq!(view(&pi).range.as_deref(), Some(">=1.1.0, <2.0.0"));
    }

    fn sys_with(vars: &[(&str, &str)], path: Vec<PathBuf>, npm: Option<PathBuf>) -> Sys {
        let map: HashMap<String, String> = vars.iter().map(|(k, v)| (k.to_uppercase(), v.to_string())).collect();
        Sys { var: Box::new(move |k: &str| map.get(&k.to_uppercase()).cloned()), path, pathext: pathext(None), npm_prefix: OnceLock::from(npm), app_node: PathBuf::from(r"C:\app\node.exe") }
    }

    fn builtin() -> Entry {
        parse_entry(BUILTIN[0].1).unwrap()
    }

    /// The built-in entry as JSON, changed by `f`, and the field rules' verdict on it.
    fn mutated(f: impl FnOnce(&mut Value)) -> Result<Entry, String> {
        let mut v: Value = serde_json::from_str(BUILTIN[0].1).unwrap();
        f(&mut v);
        parse_entry(&v.to_string())
    }

    fn ready(id: &str, runtime: bool, modes: &[(Mode, bool)]) -> Ready {
        Ready { id: id.into(), runtime, modes: modes.to_vec() }
    }

    fn choice(id: &str, auth: Option<Mode>) -> Option<Choice> {
        Some(Choice { id: id.into(), auth })
    }

    /// §8.3 steps 1 and 2 (§12.3 `resolution_of_runtime_auth_provider_model`, the pure part): the first level that names a
    /// runtime decides, in the mode it names or the first ready one of the entry's order; a named runtime not ready, or not
    /// ready in the mode named, refuses and never falls through; only with no level naming one, the first ready runtime in
    /// registry order; none ready: `runtime.none_ready`.
    #[test]
    fn resolution_order() {
        use Mode::{Gateway as G, OwnLogin as O};
        let both = [ready("claude-code", true, &[(G, true)]), ready("pi", true, &[(G, false), (O, true)]), ready("ghost", false, &[(O, false)])];
        let levels = |task, role, project, app| vec![(Source::Task, task), (Source::Stage, None), (Source::Role, role), (Source::Project, project), (Source::App, app)];
        let r = |l: Vec<(Source, Option<Choice>)>| resolve(&l, &both);
        assert_eq!(r(levels(None, None, None, None)).unwrap(), Resolved { runtime: "claude-code".into(), auth: G, source: Source::First });
        assert_eq!(r(levels(None, None, None, choice("pi", None))).unwrap(), Resolved { runtime: "pi".into(), auth: O, source: Source::App }, "pi's gateway is not ready: its own sign-in");
        assert_eq!(r(levels(None, None, choice("pi", None), choice("claude-code", None))).unwrap().source, Source::Project);
        assert_eq!(r(levels(None, choice("claude-code", Some(G)), choice("pi", None), None)).unwrap(), Resolved { runtime: "claude-code".into(), auth: G, source: Source::Role });
        assert_eq!(r(levels(choice("pi", Some(O)), choice("claude-code", None), None, None)).unwrap().source, Source::Task);
        // Named and not ready: refused, with nothing else tried.
        assert_eq!(r(levels(choice("ghost", None), None, None, choice("claude-code", None))).unwrap_err(), msg!("runtime.chosen_not_ready", runtime = "ghost"));
        assert_eq!(r(levels(None, choice("pi", Some(G)), None, None)).unwrap_err(), msg!("runtime.chosen_not_ready", runtime = "pi"), "not ready in the mode named");
        assert_eq!(r(levels(None, None, choice("nope", None), None)).unwrap_err(), msg!("runtime.not_found", runtime = "nope"));
        // Nothing named, nothing ready.
        assert_eq!(resolve(&levels(None, None, None, None), &[ready("ghost", false, &[(O, true)]), ready("pi", true, &[(G, false)])]).unwrap_err(), msg!("runtime.none_ready"));
        // A stage's level outranks the role's; a lane is its own source.
        let stage = vec![(Source::Task, None), (Source::Lane, choice("pi", None)), (Source::Role, choice("claude-code", None))];
        assert_eq!(resolve(&stage, &both).unwrap().source, Source::Lane);
        assert_eq!(serde_json::to_value(Source::First).unwrap(), "first_ready");
        // The provider ids of own-login mode (§8.3 step 3).
        assert_eq!((own_provider_id("pi", Some("anthropic")), own_provider_id("pi", None)), ("pi:anthropic".to_string(), "pi".to_string()));
        assert_eq!((own_provider("pi", "pi:anthropic"), own_provider("pi", "anthropic"), own_provider("pi", "pi:"), own_provider("pi", "opencode:x")), (Some("anthropic"), None, None, None));
    }

    /// §4.2 `auth.prefer`, `auth.own_login`, `isolation`, `protected_paths` and `scratch_paths` (MR.6's field rules), and what a
    /// task reads of them: the order its modes are tried in, the hosts an own-login task or a gateway task reaches, and the
    /// runtimes' protected and scratch globs every task takes (D23).
    #[test]
    fn own_login_fields_and_globs() {
        let own = |v: &mut Value| {
            v["auth"] = json!({ "modes": ["gateway", "own_login"], "prefer": ["own_login"], "gateway": { "formats": ["anthropic"], "side_hosts": ["api.anthropic.com"] },
                "own_login": { "hosts": { "anthropic": ["api.anthropic.com", "console.anthropic.com"], "openai": ["api.openai.com"] } } });
            v["isolation"]["own_login"] = json!({ "loads": ["sign_in"] });
            v["scratch_paths"] = json!([".claude/todos/**"]);
        };
        let e = mutated(own).unwrap();
        assert_eq!(e.auth.order(), [Mode::OwnLogin, Mode::Gateway], "prefer first, then the modes it leaves out");
        assert_eq!(e.auth.own_hosts(Some("openai")), ["api.openai.com"]);
        assert_eq!(e.auth.own_hosts(None), ["api.anthropic.com", "api.openai.com", "console.anthropic.com"]);
        assert_eq!(e.auth.side_hosts(), ["api.anthropic.com"]);
        for (bad, why) in [
            (json!({ "anthropic": ["localhost"] }), "no host name"),
            (json!({ "anthropic": ["10.0.0.1"] }), "no host name"),
            (json!({ "Bad Provider": ["api.x.com"] }), "no provider id"),
        ] {
            let err = mutated(|v| { own(v); v["auth"]["own_login"]["hosts"] = bad; }).unwrap_err();
            assert!(err.contains(why), "{err}");
        }
        assert!(mutated(|v| v["auth"]["own_login"] = json!({ "hosts": {} })).unwrap_err().contains("does not list own_login"));
        assert!(mutated(|v| v["auth"]["gateway"]["side_hosts"] = json!(["*.anthropic.com"])).unwrap_err().contains("no host name"));
        for field in ["protected_paths", "scratch_paths"] {
            let err = mutated(|v| v[field] = json!(["../outside/**"])).unwrap_err();
            assert!(err.starts_with(field), "{err}");
        }
        // Every loaded entry's protected and scratch globs, in the matcher's form, once each.
        let l = |e: Entry| Loaded { entry: e, file: "f".into(), user: false, modified: false };
        let mut second = mutated(own).unwrap();
        second.id = "acme".into();
        second.protected_paths = vec!["./.acme/".into(), ".claude/**".into()];
        let reg = Registry { entries: vec![l(builtin()), l(second)], maps: Arc::default() };
        assert_eq!(reg.protected_globs(), [".claude/**", ".mcp.json", "CLAUDE.md", "CLAUDE.local.md", ".acme/**", ".claude/todos/**"]);
        assert_eq!(reg.scratch_globs(), [".claude/todos/**"]);
        // Before a core loads a registry: the built-in entries' (a core's load replaces them, `set_protected`).
        assert!(protected().iter().any(|g| g == ".mcp.json"));
        assert!(crate::manifest::default_protected().iter().any(|g| g == "CLAUDE.md"), "every task protects Claude Code's files through its entry");
        assert!(!crate::manifest::GENERIC_PROTECTED.contains(&".claude/**"), "no runtime's files are written into the core");
    }

    /// §11.2 in own-login mode: the sign-in and models rows come from the own-login probe of this very program (none before
    /// one ran), the modes' readiness follows (gateway: a model service; own login: signed in), the account's label is shown
    /// only where its mode is ready, and the runtime's own models are the status's; a probe of another program counts nothing.
    #[test]
    fn own_login_rows_and_status() {
        let e = mutated(|v| {
            v["auth"] = json!({ "modes": ["gateway", "own_login"], "prefer": ["gateway", "own_login"], "gateway": { "formats": ["anthropic"] }, "own_login": { "hosts": {} } });
            v["isolation"]["own_login"] = json!({ "loads": ["sign_in"] });
        })
        .unwrap();
        let l = Loaded { entry: e.clone(), file: "f".into(), user: false, modified: false };
        let c = cand(r"C:\c.exe", "path");
        let own = |signed_in: bool, kind: &str| ProbeRecord {
            exe: r"C:\c.exe".into(), version: c.version.clone(), file_ms: 1, rows: vec![CheckRow::new("spend", CheckState::Skip, None, None)], at: 1, caps: None,
            account: Some(Account { signed_in, kind: Some(kind.into()) }), models: vec![OwnModel { id: "own-model-1".into(), name: None, efforts: vec![], thinking_off: false, fast: false, context_window: None }],
        };
        let none = Services::default();
        // No service, no probe: gateway mode's sign-in fails, own login is not known yet.
        assert_eq!(mode_states(&e, Some(&c), None, &none), [(Mode::Gateway, false), (Mode::OwnLogin, false)]);
        let rows = rows(&e, Some(&c), None, None, &none);
        assert_eq!(rows.last().unwrap().msg, Some(msg!("runtime.no_service", runtime = "claude-code")));
        // Signed in: own login is ready and its rows are the doctor's; the label shows; its models are the status's.
        let signed = own(true, ACCOUNT_SUBSCRIPTION);
        let s = status(&l, &[c.clone()], None, Some(&signed), Some("me@example.com"), &none, 1);
        assert!(s.ready, "{:?}", s.checks);
        // R1: the entry lists no host of its own sign-in, so the doctor warns of it, and the mode is ready all the same.
        assert_eq!(s.checks.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["found", "version", "spend", OWN_HOSTS_ROW, "sign_in", "models"]);
        assert_eq!((s.checks[3].state, s.checks[4].evidence.as_deref()), (CheckState::Warn, Some(ACCOUNT_SUBSCRIPTION)));
        assert_eq!((s.auth[1].mode, s.auth[1].ready, s.auth[1].account_label.as_deref()), (Mode::OwnLogin, true, Some("me@example.com")));
        assert_eq!(s.models, [ModelRow { id: "own-model-1".into(), name: None }]);
        // Signed out, and no service: neither mode is ready; the rows speak of the entry's first mode; no label.
        let out = status(&l, &[c.clone()], None, Some(&own(false, "unknown")), Some("me@example.com"), &none, 1);
        assert!(!out.ready && out.auth.iter().all(|a| !a.ready));
        assert_eq!(out.checks.last().unwrap().msg, Some(msg!("runtime.no_service", runtime = "claude-code")));
        assert_eq!(out.auth[1].account_label, None);
        // An entry that prefers its own sign-in: the rows are that mode's, its probe's and its refusal.
        let mut first = l.clone();
        first.entry.auth.prefer = vec![Mode::OwnLogin, Mode::Gateway];
        let out = status(&first, &[c.clone()], None, Some(&own(false, "unknown")), None, &none, 1);
        assert_eq!(out.checks.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["found", "version", "spend", OWN_HOSTS_ROW, "sign_in"]);
        assert_eq!(out.checks.last().unwrap().msg, Some(msg!("runtime.not_signed_in", runtime = "claude-code")));
        // A probe of another program says nothing about this one.
        let mut other = own(true, "api_key");
        other.file_ms = 2;
        assert!(!status(&l, &[c.clone()], None, Some(&other), None, &none, 1).auth[1].ready);
        // A model service: gateway mode first, as the entry prefers; the label of own login stays with its own mode.
        let services = Services { ids: vec!["anthropic".into()], models: vec!["claude-opus-5-5".into()] };
        let s = status(&l, &[c], None, Some(&signed), Some("me@example.com"), &services, 1);
        assert_eq!(s.checks.iter().find(|r| r.id == "sign_in").unwrap().evidence.as_deref(), Some("anthropic"));
        assert!(s.auth.iter().all(|a| a.ready));
        // `ready.models` and `ready.account` as the record keeps them: no label, valid ids only.
        let r = json!({ "models": [{ "id": "m-1", "efforts": ["low", "warp"], "thinking_off": true, "context_window": 200000 }, { "id": "bad id" }], "account": { "signed_in": true, "kind": "subscription", "label": "x@y" } });
        assert_eq!(own_models(&r).iter().map(|m| (m.id.as_str(), m.efforts.len(), m.thinking_off)).collect::<Vec<_>>(), [("m-1", 1, true)]);
        assert_eq!(serde_json::to_value(account_of(&r)).unwrap(), json!({ "signed_in": true, "kind": "subscription" }));
    }

    #[test]
    fn the_builtin_entries_load_in_their_order() {
        let (_t, dir) = tmp("builtin");
        let (r, problems) = Registry::load(BUILTIN, &dir);
        assert!(problems.is_empty(), "{problems:?}");
        let ids: Vec<&str> = r.entries.iter().map(|l| l.entry.id.as_str()).collect();
        assert_eq!(ids, [HOST_RUNTIME, "pi", "opencode", "gemini", "codex", "goose"], "Appendix D's order (MR.7 adds pi, MR.8 the ACP agents)");
        let e = &r.entries[0].entry;
        assert_eq!((e.protocol, e.auth.modes.as_slice(), e.agent.compat.range.as_deref()), (Proto::V2, &[Mode::Gateway][..], Some(">=2.1.327, <3.0.0")));
        assert_eq!(e.agent.install.iter().map(|m| m.id.as_deref().unwrap()).collect::<Vec<_>>(), ["native", "winget"], "the two official methods (§11.3)");
        // MR.4: D.1's tool map; MR.5: its capabilities, of which the policy reads three.
        assert_eq!(e.tools, "claude-code");
        assert!(r.maps.has("claude-code") && r.maps.has("pi") && r.maps.has("acp") && r.maps.has("acp-opencode"));
        let caps = policy_caps(&declared_caps(e, None, None).0);
        assert_eq!(caps, PolicyCaps { questions: QuestionsCap::Native, skills: vec!["workflow-authoring".into()], app_tool_name: Some("mcp__ade__{id}".into()) });
        assert_eq!(e.name(), Text::key("runtime.claude-code.name"));
    }

    /// MR.7, Appendix D.2: pi's entry as the adapter acts on it. Its program found as pi's packages lay it out (the
    /// managed install's pointer, then npm's), run on pi's own Node first; both auth modes, gateway first; the
    /// providers it signs in to per provider (E17), each with its hosts; its capabilities (§2.1's pi column): every
    /// call asked before it runs and can wait for a person, no web or sub-agent tool, the five classes the adapter can
    /// switch off through `-t`, questions and app tools through the bridge (`ade_{id}`), coupled thinking, an abort, no
    /// limits of its own; the tool map `pi`.
    #[test]
    fn the_pi_entry() {
        let e = parse_entry(BUILTIN[1].1).unwrap();
        assert_eq!((e.id.as_str(), e.protocol, e.tools.as_str(), e.name()), ("pi", Proto::V2, "pi", Text::key("runtime.pi.name")));
        assert_eq!(e.adapter.as_ref().unwrap().args, ["{adapters}/pi/main.ts"]);
        assert_eq!(e.agent.detect.iter().map(|d| (d.pointer.is_some(), d.npm.is_some(), d.runner.as_deref(), d.source.as_deref())).collect::<Vec<_>>(), [
            (true, false, Some("node"), Some("managed")), (true, false, Some("node"), Some("managed")), (false, true, Some("node"), Some("npm")),
        ]);
        let node = &e.agent.runners["node"];
        assert!(node[0].path.as_deref().unwrap().contains("pi-node") && node[1].min.as_deref() == Some("22.19.0") && node[2].app.is_some(), "pi's Node, a new enough Node on PATH, the app's");
        assert_eq!((e.agent.version.from.as_deref(), e.agent.compat.range.as_deref()), (Some("package_json"), Some(">=1.1.0, <2.0.0")));
        // The kit passed on the pin in both modes (MR.7): the version it ran, and the classes it measured at pre.
        assert_eq!(e.agent.compat.tested.iter().map(|t| t.version.as_str()).collect::<Vec<_>>(), ["1.11.0"]);
        assert_eq!(judge(&e.agent.compat, e.agent.version.scheme, "1.11.0"), Judged::Tested);
        assert_eq!(e.agent.install.iter().map(|m| (m.id.as_deref().unwrap(), m.shell.unwrap())).collect::<Vec<_>>(), [("installer", Shell::Powershell), ("npm", Shell::Cmd)]);
        let login = e.agent.login.as_ref().unwrap();
        assert_eq!((login.shell, login.command.as_deref(), login.providers.len()), (Some(Shell::Cmd), Some("\"{runner}\" \"{exe_dir}\\cli.js\" auth login {provider}"), 44));
        // C5: the sign-in of any pi the detect rules find runs the cli.js beside the entry point found, on its runner.
        let found = Candidate {
            exe: r"D:\tools\pi\node_modules\@earendil-works\pi-coding-agent\dist\bundle\rpc-entry.js".into(), source: "npm".into(), runner: Some(r"C:\Program Files\nodejs\node.exe".into()),
            file_ms: 1, size: 1, version: Some("1.11.0".into()), output: None, placeholder: false, package: None,
        };
        let sign_in = plan(&e, &Op::Login(Some("anthropic".into())), Some(&found), &sys_with(&[], vec![], None));
        let PlanMethod::Command { command, .. } = &sign_in.methods[0] else { panic!("{sign_in:?}") };
        assert_eq!(command, r#""C:\Program Files\nodejs\node.exe" "D:\tools\pi\node_modules\@earendil-works\pi-coding-agent\dist\bundle\cli.js" auth login anthropic"#);
        assert_eq!((e.auth.modes.as_slice(), e.auth.prefer.as_slice()), (&[Mode::Gateway, Mode::OwnLogin][..], &[Mode::Gateway, Mode::OwnLogin][..]));
        assert_eq!(e.auth.gateway.as_ref().unwrap().formats, ["anthropic"]);
        assert!(e.auth.own_hosts(Some("anthropic")).contains(&"api.anthropic.com".to_string()) && e.auth.own_hosts(Some("openrouter")) == ["openrouter.ai"]);
        assert!(login.providers.iter().all(|p| valid_provider_id(p)));
        assert_eq!((e.isolation[&Mode::Gateway].loads.len(), e.isolation[&Mode::OwnLogin].loads.as_slice()), (0, &["sign_in".to_string(), "settings".to_string()][..]));
        let (c, _) = declared_caps(&e, None, None);
        for (class, level) in [(Class::Read, Level::Pre), (Class::Write, Level::Pre), (Class::WebFetch, Level::Off), (Class::WebSearch, Level::Off), (Class::SpawnAgent, Level::Off), (Class::Workflow, Level::Off)] {
            assert_eq!(c.level(class), level, "{class:?}");
        }
        assert_eq!(e.declared()["gate"]["switch_off"], serde_json::json!(["write", "edit", "run_command", "search", "list"]));
        assert_eq!(e.declared()["gate"]["pre_can_wait"], true);
        assert_eq!(policy_caps(&c), PolicyCaps { questions: QuestionsCap::AppTool, skills: vec![], app_tool_name: Some("ade_{id}".into()) });
        assert_eq!((e.declared()["thinking"]["coupled"].clone(), e.declared()["interrupt"].clone(), e.declared()["limits"].clone()), (true.into(), "abort".into(), serde_json::json!([])));
        assert_eq!((e.protected_paths.first().map(String::as_str), e.env_pass.as_slice()), (Some(".pi/**"), &["PI_CODING_AGENT_DIR".to_string()][..]));
    }

    /// MR.4, §4.2 `tools`: an entry names its tool map, which must be loaded; a user's map in `runtimes/tools/` loads beside
    /// the built-in ones and an entry may name it; a map that does not load is a problem, never skipped in silence.
    #[test]
    fn the_tools_field_rule() {
        assert!(mutated(|v| { v.as_object_mut().unwrap().remove("tools"); }).unwrap_err().contains("tools"));
        let (_t, dir) = tmp("tools");
        let maps = dir.join(RUNTIMES_DIR).join(MAPS_DIR);
        fs::create_dir_all(&maps).unwrap();
        let entry = |id: &str, tools: &str| {
            let mut v: Value = serde_json::from_str(BUILTIN[0].1).unwrap();
            v["id"] = id.into();
            v["tools"] = tools.into();
            v.to_string()
        };
        fs::write(dir.join(RUNTIMES_DIR).join("a.json"), entry("acme", "acme-map")).unwrap();
        fs::write(dir.join(RUNTIMES_DIR).join("b.json"), entry("bolt", "no-such-map")).unwrap();
        fs::write(maps.join("acme.json"), serde_json::json!({ "schema": 1, "id": "acme-map", "extends": "acp", "rules": [] }).to_string()).unwrap();
        fs::write(maps.join("broken.json"), "{").unwrap();
        let (r, problems) = Registry::load(BUILTIN, &dir);
        assert_eq!(r.entries.iter().map(|l| l.entry.id.as_str()).collect::<Vec<_>>(), [HOST_RUNTIME, "pi", "opencode", "gemini", "codex", "goose", "acme"]);
        assert!(r.maps.has("acme-map") && r.maps.is_user("acme-map"));
        let codes: Vec<(&str, String)> = problems.iter().map(|p| (p.code.as_str(), p.str_arg("file").unwrap().to_string())).collect();
        assert_eq!(codes.len(), 2, "{codes:?}");
        assert!(codes.iter().any(|(c, f)| *c == "runtime.map_invalid" && f.ends_with("broken.json")));
        assert!(problems.iter().any(|p| p.code == "runtime.entry_invalid" && p.str_arg("detail").unwrap().contains("no-such-map")));
        // A record that names no questions, skills or app tool names asks no questions, preloads no skill, and names the
        // app's tools by id (MR.5: `capabilities` is required, so a bare record stands for one).
        let bare = |v: Value| policy_caps(&caps::effective(&v, None, None).0);
        assert_eq!(bare(serde_json::json!({})), PolicyCaps { questions: QuestionsCap::None, skills: vec![], app_tool_name: None });
        assert_eq!(bare(serde_json::json!({ "questions": ["app_tool"], "app_tools": { "name": "ade_{id}" } })), PolicyCaps { questions: QuestionsCap::AppTool, skills: vec![], app_tool_name: Some("ade_{id}".into()) });
    }

    /// §4.2's field rules, each broken once.
    #[test]
    fn entry_rules() {
        assert!(mutated(|_| {}).is_ok());
        let cases: Vec<(&str, Box<dyn FnOnce(&mut Value)>)> = vec![
            ("schema", Box::new(|v| v["schema"] = 2.into())),
            ("id", Box::new(|v| v["id"] = "Claude Code".into())),
            ("id", Box::new(|v| v["id"] = "x".repeat(ID_MAX + 1).into())),
            ("name_key or name", Box::new(|v| { v.as_object_mut().unwrap().remove("name_key"); })),
            ("name is", Box::new(|v| v["name"] = serde_json::json!({ "en": "" }))),
            ("glyph.text", Box::new(|v| v["glyph"]["text"] = "ABC".into())),
            ("glyph.hue", Box::new(|v| v["glyph"]["hue"] = 400.into())),
            ("unknown variant `v3`", Box::new(|v| v["protocol"] = "v3".into())),
            ("needs adapter", Box::new(|v| { v.as_object_mut().unwrap().remove("adapter"); })),
            ("has no adapter", Box::new(|v| v["protocol"] = "acp".into())),
            ("auth.modes is empty", Box::new(|v| v["auth"]["modes"] = serde_json::json!([]))),
            ("auth.prefer names own_login", Box::new(|v| v["auth"]["prefer"] = serde_json::json!(["own_login"]))),
            ("does not serve", Box::new(|v| v["auth"]["gateway"]["formats"] = serde_json::json!(["openai-chat"]))),
            ("gateway mode needs", Box::new(|v| { v["auth"].as_object_mut().unwrap().remove("gateway"); })),
            ("isolation names own_login", Box::new(|v| v["isolation"]["own_login"] = serde_json::json!({ "loads": [] }))),
            ("both loads and is skipped", Box::new(|v| v["isolation"]["gateway"]["loads"] = serde_json::json!(["hooks"]))),
            ("version needs exactly one", Box::new(|v| v["agent"]["version"]["from"] = "package_json".into())),
            ("version.args needs version.pattern", Box::new(|v| { v["agent"]["version"].as_object_mut().unwrap().remove("pattern"); })),
            ("version.pattern", Box::new(|v| v["agent"]["version"]["pattern"] = "(a|b)".into())),
            ("version.from", Box::new(|v| v["agent"]["version"] = serde_json::json!({ "from": "registry" }))),
            ("compat.range \"", Box::new(|v| v["agent"]["compat"]["range"] = "two and up".into())),
            ("compat.range is required", Box::new(|v| { v["agent"]["compat"].as_object_mut().unwrap().remove("range"); })),
            ("has no meaning with scheme opaque", Box::new(|v| v["agent"]["version"]["scheme"] = "opaque".into())),
            ("compat.tested version", Box::new(|v| v["agent"]["compat"]["tested"][0]["version"] = "latest".into())),
            ("detect[0] needs exactly one", Box::new(|v| v["agent"]["detect"][0]["on_path"] = "claude".into())),
            ("names the runner node", Box::new(|v| v["agent"]["detect"][0]["runner"] = "node".into())),
            ("install[0] needs an id", Box::new(|v| { v["agent"]["install"][0].as_object_mut().unwrap().remove("id"); })),
            ("used twice", Box::new(|v| v["agent"]["install"][1]["id"] = "native".into())),
            ("shell and command go together", Box::new(|v| { v["agent"]["install"][0].as_object_mut().unwrap().remove("shell"); })),
            ("needs exactly one of args, shell", Box::new(|v| v["agent"]["install"][0]["args"] = serde_json::json!(["x"]))),
            ("cannot be a link", Box::new(|v| v["agent"]["update"][0] = serde_json::json!({ "source": "native", "link": "https://x.example" }))),
            ("is not an https:// address", Box::new(|v| v["agent"]["install"][0]["docs"] = "file:///C:/Windows/notepad.exe".into())),
            ("install.native.source", Box::new(|v| v["agent"]["install"][0]["source"] = "http://claude.ai/install.ps1".into())),
            ("needs the install source", Box::new(|v| { v["agent"]["update"][0].as_object_mut().unwrap().remove("source"); })),
            ("two update methods", Box::new(|v| v["agent"]["update"][1]["source"] = "native".into())),
            ("unknown variant `bash`", Box::new(|v| v["agent"]["install"][0]["shell"] = "bash".into())),
            ("agent.docs", Box::new(|v| v["agent"]["docs"] = "code.claude.com".into())),
            ("overrides names pi", Box::new(|v| v["overrides"] = "pi".into())),
            ("auth.modes names gateway twice", Box::new(|v| v["auth"]["modes"] = serde_json::json!(["gateway", "gateway"]))),
            // MR.5: the capabilities (§2.2, §4.2).
            ("capabilities is required", Box::new(|v| { v.as_object_mut().unwrap().remove("capabilities"); })),
            ("capabilities.settle is required", Box::new(|v| { v["capabilities"].as_object_mut().unwrap().remove("settle"); })),
            ("capabilities.gate.phases names no phase", Box::new(|v| v["capabilities"]["gate"]["phases"] = serde_json::json!([]))),
            ("an ask phase or pre_can_wait", Box::new(|v| v["capabilities"]["gate"]["phases"] = serde_json::json!(["pre"]))),
            ("capabilities.gate.phases is not one of", Box::new(|v| v["capabilities"]["gate"]["phases"] = serde_json::json!(["ask", "later"]))),
            ("names Bash, which is no class", Box::new(|v| v["capabilities"]["gate"]["coverage"]["Bash"] = "pre".into())),
            ("capabilities.gate.coverage.write is not a level", Box::new(|v| v["capabilities"]["gate"]["coverage"]["write"] = "always".into())),
            ("capabilities.gate.switch_off is a list of classes", Box::new(|v| v["capabilities"]["gate"]["switch_off"] = serde_json::json!(["Write"]))),
            ("capabilities.interrupt is not one of", Box::new(|v| v["capabilities"]["interrupt"] = "kill".into())),
            ("capabilities.questions is not one of", Box::new(|v| v["capabilities"]["questions"] = serde_json::json!(["telepathy"]))),
            ("capabilities.app_tools.name names the app's tools", Box::new(|v| v["capabilities"]["app_tools"]["name"] = "mcp__ade__tool".into())),
            ("capabilities.effort.levels", Box::new(|v| v["capabilities"]["effort"]["levels"] = serde_json::json!(["huge"]))),
            ("capabilities.settle.kind is not one of", Box::new(|v| v["capabilities"]["settle"]["kind"] = "always".into())),
            ("compat.tested 2.1.353 coverage", Box::new(|v| v["agent"]["compat"]["tested"][0]["coverage"] = serde_json::json!({ "*": "sometimes" }))),
        ];
        for (want, f) in cases {
            let e = mutated(f).expect_err(want);
            assert!(e.contains(want), "{want}: {e}");
        }
        // An acp entry without an adapter and an opaque scheme without a range are whole (MR.8: the entry names the ACP
        // version, and its recipe stands behind its gateway mode and the classes it says it can switch off).
        assert!(mutated(|v| {
            as_acp(v);
            v["agent"]["version"]["scheme"] = "opaque".into();
            v["agent"]["compat"].as_object_mut().unwrap().remove("range");
        }).is_ok());
        // A gate with only a pre phase that can wait (pi), no app tools without a name, a missing optional field: whole.
        assert!(mutated(|v| {
            v["capabilities"]["gate"]["phases"] = serde_json::json!(["pre"]);
            v["capabilities"]["gate"]["pre_can_wait"] = true.into();
            v["capabilities"]["app_tools"] = serde_json::json!({ "via": "none" });
            v["capabilities"].as_object_mut().unwrap().remove("thinking");
        }).is_ok());
    }

    /// The built-in entry made an `acp` one as MR.8's field rules want it: no adapter, ACP 1, a recipe carried by a
    /// variable with its gateway part and a fragment for every class the declaration switches off.
    fn as_acp(v: &mut Value) {
        v["protocol"] = "acp".into();
        v.as_object_mut().unwrap().remove("adapter");
        v["agent"]["compat"]["acp_protocol"] = ACP_PROTOCOL.into();
        let off: serde_json::Map<String, Value> = v["capabilities"]["gate"]["switch_off"].as_array().unwrap().iter().map(|c| (c.as_str().unwrap().to_string(), json!({ "deny": c }))).collect();
        v["config"] = json!({ "env": "X_CONFIG", "ask_all": { "ask": "*" }, "modes": { "gateway": { "key_env": "X_KEY", "config": { "url": "{gateway}" } } }, "off": off });
        v["models"] = json!({ "gateway": { "option": { "category": "model" }, "value": "x/{model}" } });
        v["controls"] = json!({ "effort": { "option": { "id": "effort" }, "values": { "low": "low", "default": "default" }, "start_only": true } });
        v["capabilities"]["effort"]["start_only"] = true.into();
    }

    /// MR.8, §4.2 and §4.4's field rules of an `acp` entry, each broken once: its ACP version; its `models` and `controls`
    /// mappings; its recipe's parts, the variable that carries them, its modes, its fragments by class; the recipe behind
    /// the declaration (gateway mode, every class switched off); `launch` and `ask_all`; and a v2 entry's lack of them.
    #[test]
    fn acp_entry_rules() {
        let acp = |f: Box<dyn FnOnce(&mut Value)>| mutated(|v| { as_acp(v); f(v); });
        assert!(acp(Box::new(|_| {})).is_ok());
        let cases: Vec<(&str, Box<dyn FnOnce(&mut Value)>)> = vec![
            ("compat.acp_protocol 2", Box::new(|v| v["agent"]["compat"]["acp_protocol"] = 2.into())),
            ("names the ACP version", Box::new(|v| { v["agent"]["compat"].as_object_mut().unwrap().remove("acp_protocol"); })),
            ("gateway mode needs config.modes.gateway", Box::new(|v| { v["config"]["modes"].as_object_mut().unwrap().remove("gateway"); })),
            ("switch_off names workflow, which config.off has no fragment", Box::new(|v| { v["config"]["off"].as_object_mut().unwrap().remove("workflow"); })),
            ("config has recipes, which is no part", Box::new(|v| v["config"]["recipes"] = json!({}))),
            ("config's parts need config.env", Box::new(|v| { v["config"].as_object_mut().unwrap().remove("env"); })),
            ("config.env names the variable", Box::new(|v| v["config"]["env"] = "X CONFIG".into())),
            ("config.modes names own_login, which auth.modes does not list", Box::new(|v| v["config"]["modes"]["own_login"] = json!({}))),
            ("config.modes.gateway: key_env and env name variables", Box::new(|v| v["config"]["modes"]["gateway"]["key_env"] = "%KEY%".into())),
            ("config.off names Bash, which is no class", Box::new(|v| v["config"]["off"]["Bash"] = json!({}))),
            ("config.usage.input is one of", Box::new(|v| v["config"]["usage"] = json!({ "input": "both" }))),
            ("controls names speed, which is no control", Box::new(|v| v["controls"]["speed"] = json!({ "option": { "id": "s" }, "on": "fast", "off": "normal" }))),
            ("controls.effort.values is missing", Box::new(|v| v["controls"]["effort"]["values"] = json!({ "huge": "huge" }))),
            ("controls.effort.option names its option by exactly one", Box::new(|v| v["controls"]["effort"]["option"] = json!({ "id": "effort", "category": "thought_level" }))),
            ("controls.effort.start_only is true or false", Box::new(|v| v["controls"]["effort"]["start_only"] = "yes".into())),
            ("controls.effort.start_only is true, so capabilities.effort.start_only is true too", Box::new(|v| { v["capabilities"]["effort"].as_object_mut().unwrap().remove("start_only"); })),
            ("models.gateway.value puts the core's model in", Box::new(|v| v["models"]["gateway"]["value"] = "x/opus".into())),
            ("models.gateway.option names its option", Box::new(|v| v["models"]["gateway"]["option"] = json!({}))),
            ("agent.launch.args is a list of texts", Box::new(|v| v["agent"]["launch"] = json!({ "args": "acp" }))),
            ("agent.ask_all has argv", Box::new(|v| v["agent"]["ask_all"] = json!({ "argv": [] }))),
            ("agent.ask_all.env names variables", Box::new(|v| v["agent"]["ask_all"] = json!({ "env": { "A B": "1" } }))),
        ];
        for (want, f) in cases {
            let e = acp(f).expect_err(want);
            assert!(e.contains(want), "{want}: {e}");
        }
        // A v2 entry has no option mappings, recipe or ACP version: its adapter takes the core's model and controls itself.
        assert!(mutated(|v| v["config"] = json!({ "env": "X" })).unwrap_err().contains("an acp entry's"));
        assert!(mutated(|v| v["agent"]["compat"]["acp_protocol"] = 1.into()).unwrap_err().contains("compat.acp_protocol is an acp entry's"));
        assert!(mutated(|v| v["controls"] = json!({})).is_ok(), "an empty controls section says nothing");
        // What the core starts and relays for it (§3.4): the ACP adapter, and the three sections as they are written.
        let e = acp(Box::new(|_| {})).unwrap();
        assert_eq!((e.adapter().command.as_str(), e.adapter().args.as_slice()), (ACP_ADAPTER.0, &["{adapters}/acp/main.ts".to_string()][..]));
        let m = e.mapping().unwrap();
        assert_eq!((m["config"]["env"].clone(), m["models"]["gateway"]["value"].clone(), m["controls"]["effort"]["start_only"].clone()), (json!("X_CONFIG"), json!("x/{model}"), json!(true)));
        assert_eq!(builtin().mapping(), None, "a v2 entry's adapter maps nothing of the entry's");
        assert_eq!(builtin().adapter().args, ["{adapters}/claude-code/main.ts"]);
    }

    /// MR.8, Appendix D.3 to D.6: the ACP entries as the core and the ACP adapter read them. OpenCode: found on PATH or as
    /// either npm package's program, ACP 1, both auth modes (gateway first, through its recipe: the gateway as the anthropic
    /// provider with the token in a variable, its own folders in the task's state folder, the repository's configuration
    /// kept out), the rule that asks before every tool, a refusal for each class it switches off, the relay as its MCP
    /// server with its app tools named `ade_{id}`, the effort only at the start, its own map; its own sign-in reaches its
    /// providers' hosts. Gemini CLI, Codex and Goose: their own sign-in only, untested, the generic ACP declaration (every
    /// call observed until the kit measures it), the generic map.
    #[test]
    fn the_acp_entries() {
        let oc = parse_entry(BUILTIN[2].1).unwrap();
        assert_eq!((oc.id.as_str(), oc.protocol, oc.tools.as_str(), oc.name()), ("opencode", Proto::Acp, "acp-opencode", Text::key("runtime.opencode.name")));
        assert_eq!(oc.agent.detect.iter().map(|d| (d.on_path.as_deref(), d.npm_bin.as_ref().map(|n| n.package.as_str()))).collect::<Vec<_>>(), [
            (Some("opencode"), None), (None, Some("@opencode/cli")), (None, Some("opencode-ai")),
        ]);
        assert_eq!((oc.agent.compat.acp_protocol, oc.auth.order()), (Some(ACP_PROTOCOL), vec![Mode::Gateway, Mode::OwnLogin]));
        // The kit passed on the pin in both modes (MR.8): the version it ran, and the classes it measured asked first.
        assert_eq!(judge(&oc.agent.compat, oc.agent.version.scheme, "2.6.7"), Judged::Tested);
        assert_eq!(measured(&oc.agent.compat, oc.agent.version.scheme, Some("2.6.7")).unwrap()["write"], "ask");
        let m = oc.mapping().unwrap();
        let r = &m["config"];
        assert_eq!(r["env"], "OPENCODE_CONFIG_CONTENT");
        assert_eq!(r["ask_all"]["permissions"], json!([{ "action": "*", "resource": "*", "effect": "ask" }]), "E10: the rule that asks before every tool");
        assert_eq!(r["modes"]["gateway"]["config"]["providers"]["anthropic"]["settings"], json!({ "baseURL": "{gateway}/v1", "apiKey": "{env:ADE_GATEWAY_TOKEN}" }), "the token by its variable, never in the configuration");
        assert_eq!(r["modes"]["gateway"]["key_env"], "ADE_GATEWAY_TOKEN");
        assert_eq!(r["modes"]["gateway"]["env"]["OPENCODE_DISABLE_PROJECT_CONFIG"], "1");
        assert!(r["modes"]["gateway"]["env"]["XDG_CONFIG_HOME"].as_str().unwrap().starts_with("{state_dir}"));
        assert_eq!(r["relay"]["mcp"]["servers"]["ade"]["codemode"], false, "the app's tools as tools of their own, not through Code Mode");
        let caps = oc.declared();
        assert_eq!(caps["gate"]["switch_off"], json!(["write", "edit", "run_command", "web_fetch", "web_search"]));
        assert!(caps["gate"]["switch_off"].as_array().unwrap().iter().all(|c| r["off"][c.as_str().unwrap()].is_object()));
        assert_eq!((caps["app_tools"]["via"].clone(), caps["app_tools"]["name"].clone(), caps["interrupt"].clone()), (json!("mcp_relay"), json!("ade_{id}"), json!("cancel")));
        assert_eq!(m["controls"]["effort"]["start_only"], true);
        assert_eq!(m["models"]["gateway"]["value"], "anthropic/{model}");
        let (c, _) = declared_caps(&oc, None, None);
        assert_eq!((c.level(Class::Write), c.level(Class::Other), c.level(Class::List)), (Level::Ask, Level::Observe, Level::Off));
        assert_eq!(policy_caps(&c), PolicyCaps { questions: QuestionsCap::AppTool, skills: vec![], app_tool_name: Some("ade_{id}".into()) });
        assert!(oc.auth.own_hosts(Some("anthropic")).contains(&"api.anthropic.com".to_string()) && oc.auth.own_hosts(Some("openrouter")) == ["openrouter.ai"]);
        assert_eq!(oc.env_pass.first().map(String::as_str), Some("XDG_CONFIG_HOME"), "its own folders, where the user moved them, in own login");
        for (i, id) in [(3, "gemini"), (4, "codex"), (5, "goose")] {
            let e = parse_entry(BUILTIN[i].1).unwrap();
            assert_eq!((e.id.as_str(), e.protocol, e.tools.as_str(), e.auth.modes.as_slice()), (id, Proto::Acp, "acp", &[Mode::OwnLogin][..]));
            assert!(e.agent.compat.tested.is_empty() && e.config.is_none(), "{id}: untested, nothing injected");
            let (c, _) = declared_caps(&e, None, None);
            assert!(Class::ALL.iter().all(|x| c.level(*x) == Level::Observe), "{id}: every call observed until the kit measures it");
        }
        assert_eq!(parse_entry(BUILTIN[4].1).unwrap().agent.ask_all.unwrap()["env"]["INITIAL_AGENT_MODE"], "read-only", "codex-acp's mode that asks the most (§5.3)");
        assert!(parse_entry(BUILTIN[3].1).unwrap().agent.install[0].needs.iter().any(|n| n.starts_with("windows>=")), "Gemini CLI needs Windows 11 24H2 (W23)");
    }

    /// MR.8, §4.1: the ACP catalogue snapshot loads, every agent whole; one a built-in entry stands for is not offered
    /// again; an agent becomes a user entry by its distribution (an npm package run on a Node and installed through `cmd`,
    /// a uv package, a program from its website), untested, with the snapshot's generic ACP declaration; a broken snapshot
    /// says why.
    #[test]
    fn the_acp_catalogue() {
        let c = catalogue(ACP_CATALOGUE).unwrap();
        // The shipped snapshot: the registry as read on its `taken` day (every agent's entry whole: `catalogue` checks it),
        // the built-in entries it names existing, and agents of every kind offered.
        assert!(c.taken.is_some(), "the registry was read for this snapshot");
        assert!(c.agents.iter().filter_map(|a| a.entry.as_deref()).all(|e| BUILTIN.iter().any(|(_, t)| parse_entry(t).unwrap().id == e)), "an agent's entry is a built-in one");
        let mut kinds: Vec<&str> = c.agents.iter().filter(|a| a.entry.is_none()).map(CatalogueAgent::kind).collect();
        kinds.sort_unstable();
        kinds.dedup();
        assert_eq!(kinds, ["binary", "npx", "uvx"], "agents of every kind are offered");
        let agent = |dist: Value| -> CatalogueAgent { serde_json::from_value(json!({ "id": "kit-agent", "name": "kit agent", "website": "https://kit.example/", "distribution": dist })).unwrap() };
        let npx = parse_entry(&catalogue_entry(&agent(json!({ "npx": { "package": "@kit/agent@2.0.1", "args": ["--acp"], "env": { "KIT_AUTO_UPDATE": "0" } } })), &c.template).to_string()).unwrap();
        assert_eq!(npx.agent.launch.as_ref().unwrap()["env"], json!({ "KIT_AUTO_UPDATE": "0" }), "the registry's variables start it");
        assert_eq!((npx.protocol, npx.tools.as_str(), npx.name(), npx.glyph.text.as_str()), (Proto::Acp, "acp", Text::Data { data: json!("kit agent") }, "K"));
        let rule = &npx.agent.detect[0];
        assert_eq!((rule.npm_bin.as_ref().map(|n| (n.package.as_str(), n.bin.as_str())), rule.runner.as_deref()), (Some(("@kit/agent", "agent")), Some("node")));
        assert_eq!((npx.agent.install[0].shell, npx.agent.install[0].command.as_deref(), npx.agent.update[0].command.as_deref()), (Some(Shell::Cmd), Some("npm install -g @kit/agent@2.0.1"), Some("npm install -g @kit/agent@latest")));
        assert_eq!((npx.agent.launch.as_ref().unwrap()["args"].clone(), npx.agent.compat.tested.len(), npx.auth.modes.as_slice()), (json!(["--acp"]), 0, &[Mode::OwnLogin][..]));
        assert_eq!(npx.agent.version.from.as_deref(), Some("package_json"));
        let uvx = parse_entry(&catalogue_entry(&agent(json!({ "uvx": { "package": "kit-cli", "args": ["acp"] } })), &c.template).to_string()).unwrap();
        assert_eq!((uvx.agent.detect[0].on_path.as_deref(), uvx.agent.install[0].command.as_deref(), uvx.agent.version.args.is_some()), (Some("kit-cli"), Some("uv tool install kit-cli"), true));
        let bin = parse_entry(&catalogue_entry(&agent(json!({ "binary": { "bin": "kitd" } })), &c.template).to_string()).unwrap();
        assert_eq!((bin.agent.detect[0].on_path.as_deref(), bin.agent.install[0].link.as_deref()), (Some("kitd"), Some("https://kit.example/")));
        let (caps, _) = declared_caps(&npx, None, None);
        assert!(Class::ALL.iter().all(|x| caps.level(*x) == Level::Observe), "the generic ACP declaration (§2.1): observed until measured");
        // A broken snapshot says why, agent by agent.
        let with = |agents: Value| {
            let mut v: Value = serde_json::from_str(ACP_CATALOGUE).unwrap();
            v["agents"] = agents;
            catalogue(&v.to_string())
        };
        let site = "https://kit.example/";
        for (agents, why) in [
            (json!([{ "id": "Kit Agent", "name": "k", "website": site, "distribution": { "binary": {} } }]), "no entry id"),
            (json!([{ "id": "kit", "name": "k", "website": site }]), "a distribution"),
            (json!([{ "id": "kit", "name": "k", "distribution": { "binary": {} } }]), "a website"),
            (json!([{ "id": "kit", "name": "k", "website": site, "distribution": { "npx": { "package": "kit && del /q *" } } }]), "no package name"),
            (json!([{ "id": "kit", "name": "k", "website": "http://kit.example/", "distribution": { "binary": {} } }]), "https://"),
            (json!([{ "id": "kit", "name": "k", "website": site, "distribution": { "binary": {} } }, { "id": "kit", "name": "k2", "website": site, "distribution": { "binary": {} } }]), "used twice"),
            (json!([{ "id": "kit", "name": "k", "website": site, "distribution": { "binary": { "env": { "KIT MODE": "acp" } } } }]), "env names variables"),
        ] {
            let e = with(agents).unwrap_err();
            assert!(e.contains(why), "{why}: {e}");
        }
        let mut v: Value = serde_json::from_str(ACP_CATALOGUE).unwrap();
        v["template"]["id"] = "x".into();
        assert!(catalogue(&v.to_string()).unwrap_err().contains("filled from each agent"));
    }

    /// npx's rule for an npm package's command (`npm_bin`): the one of that name, else the package's only one; of several,
    /// none that is not named.
    #[test]
    fn npm_bin_by_npx_rule() {
        assert_eq!(npm_bin_of(&json!({ "bin": "dist/cli.js" }), "x").as_deref(), Some("dist/cli.js"));
        assert_eq!(npm_bin_of(&json!({ "bin": { "thing": "dist/cli.js" } }), "thing-cli").as_deref(), Some("dist/cli.js"));
        assert_eq!(npm_bin_of(&json!({ "bin": { "a": "a.js", "b": "b.js" } }), "b").as_deref(), Some("b.js"));
        assert_eq!(npm_bin_of(&json!({ "bin": { "a": "a.js", "b": "b.js" } }), "c"), None);
        assert_eq!(npm_bin_of(&json!({ "name": "no-bin" }), "c"), None);
    }

    /// MR.5, §2.2 "Measured": the kit's coverage for the version that runs, or for the nearest tested version below a newer
    /// untested one; none for an older one (the declaration holds); an opaque scheme only for its exact version.
    #[test]
    fn measured_coverage_by_version() {
        let compat = Compat {
            range: Some(">=1.0.0, <2.0.0".into()),
            tested: vec![
                Tested { version: "1.2.0".into(), coverage: Some(serde_json::json!({ "*": "pre", "search": "ask" })) },
                Tested { version: "1.4.0".into(), coverage: Some(serde_json::json!({ "*": "pre" })) },
                Tested { version: "1.6.0".into(), coverage: None },
            ],
            newer: Newer::Probe,
            acp_protocol: None,
        };
        let m = |v: Option<&str>, s: Scheme| measured(&compat, s, v);
        assert_eq!(m(Some("1.2.0"), Scheme::Semver), Some(serde_json::json!({ "*": "pre", "search": "ask" })));
        assert_eq!(m(Some("1.3.9"), Scheme::Semver), Some(serde_json::json!({ "*": "pre", "search": "ask" })));
        assert_eq!(m(Some("1.9.0"), Scheme::Semver), Some(serde_json::json!({ "*": "pre" })), "a tested version without a measurement does not count");
        assert_eq!(m(Some("1.1.0"), Scheme::Semver), None);
        assert_eq!(m(None, Scheme::Semver), None);
        assert_eq!(m(Some("1.3.9"), Scheme::Opaque), None);
        assert_eq!(m(Some("1.4.0"), Scheme::Opaque), Some(serde_json::json!({ "*": "pre" })));
        // Through the entry: the built-in's tested version has its measurement, and the status reads it.
        let e = builtin();
        let (c, _) = declared_caps(&e, Some("2.1.353"), None);
        assert!(Class::ALL.iter().all(|x| c.level(*x) == Level::Pre));
    }

    /// §4.3: a user entry that breaks a rule is not loaded and is listed with its reason; an override
    /// replaces its built-in in place and is marked; an id a built-in uses, or another user entry, is
    /// refused; the user's come after the built-ins, by file name; the status cache is no entry.
    #[test]
    fn user_entries_load_by_file_name() {
        let (_t, dir) = tmp("users");
        let rt = dir.join(RUNTIMES_DIR);
        fs::create_dir_all(&rt).unwrap();
        let user = |id: &str, extra: &dyn Fn(&mut Value)| {
            let mut v: Value = serde_json::from_str(BUILTIN[0].1).unwrap();
            v["id"] = id.into();
            v.as_object_mut().unwrap().remove("name_key");
            v["name"] = serde_json::json!({ "zh-CN": "代理", "en": "Agent" });
            extra(&mut v);
            v.to_string()
        };
        fs::write(rt.join("b-acme.json"), user("acme", &|_| {})).unwrap();
        fs::write(rt.join("a-zeta.json"), user("zeta", &|_| {})).unwrap();
        fs::write(rt.join("c-override.json"), user(HOST_RUNTIME, &|v| v["overrides"] = HOST_RUNTIME.into())).unwrap();
        fs::write(rt.join("d-taken.json"), user(HOST_RUNTIME, &|_| {})).unwrap();
        fs::write(rt.join("e-twice.json"), user("acme", &|_| {})).unwrap();
        fs::write(rt.join("f-broken.json"), "{ not json").unwrap();
        fs::write(rt.join("g-rule.json"), user("rule", &|v| v["auth"]["prefer"] = serde_json::json!(["own_login"]))).unwrap();
        fs::write(rt.join(STATUS_FILE), "{}").unwrap();
        let (r, problems) = Registry::load(BUILTIN, &dir);
        let got: Vec<(&str, bool, bool)> = r.entries.iter().map(|l| (l.entry.id.as_str(), l.user, l.modified)).collect();
        assert_eq!(got, [(HOST_RUNTIME, true, true), ("pi", false, false), ("opencode", false, false), ("gemini", false, false), ("codex", false, false), ("goose", false, false), ("zeta", true, false), ("acme", true, false)]);
        let files: Vec<String> = problems.iter().map(|m| m.str_arg("file").unwrap().rsplit('\\').next().unwrap().to_string()).collect();
        assert_eq!(files, ["d-taken.json", "e-twice.json", "f-broken.json", "g-rule.json"]);
        assert!(problems.iter().all(|m| m.is("runtime.entry_invalid")));
        assert!(problems[3].str_arg("detail").unwrap().contains("auth.prefer"), "{:?}", problems[3]);
        assert_eq!(r.get("zeta").unwrap().entry.name(), Text::Data { data: serde_json::json!({ "zh-CN": "代理", "en": "Agent" }) });
    }

    /// §4.2's placeholders: `{name}` from the use, `%NAME%` from the environment; an unset variable or
    /// a placeholder the use does not give skips the rule, never an empty value; other braces stay.
    #[test]
    fn placeholders() {
        let sys = sys_with(&[("USERPROFILE", r"C:\Users\dev"), ("ProgramFiles(x86)", r"C:\PF86"), ("EMPTY", "")], vec![], None);
        let named = [("exe", r"C:\x\claude.exe".to_string()), ("provider", "anthropic".to_string())];
        assert_eq!(expand(r"%USERPROFILE%\.local\bin\claude.exe", &sys, &[]).as_deref(), Some(r"C:\Users\dev\.local\bin\claude.exe"));
        assert_eq!(expand(r"%userprofile%\a", &sys, &[]).as_deref(), Some(r"C:\Users\dev\a"), "names are not case-sensitive on Windows");
        assert_eq!(expand(r"%ProgramFiles(x86)%\a", &sys, &[]).as_deref(), Some(r"C:\PF86\a"));
        assert_eq!(expand(r"%PI_CODING_AGENT_DIR%\install\current-version", &sys, &[]), None, "unset: skipped, not \\install\\… on the current drive");
        assert_eq!(expand(r"%EMPTY%\x", &sys, &[]), None, "set to nothing is not set");
        assert_eq!(expand("{exe} update", &sys, &named).as_deref(), Some(r"C:\x\claude.exe update"));
        assert_eq!(expand("pi auth login {provider}", &sys, &named).as_deref(), Some("pi auth login anthropic"));
        assert_eq!(expand("pi auth login {provider}", &sys, &[]), None, "a placeholder this use does not give");
        assert_eq!(expand("& { irm x | iex } {other} 100% done %", &sys, &[]).as_deref(), Some("& { irm x | iex } {other} 100% done %"), "other braces and lone percents stay");
        assert_eq!(expand("{node} {token}", &sys, &[("node", "n".into())]), None);
    }

    #[test]
    fn version_patterns() {
        let cc = Pattern::parse(r"^(\d+\.\d+\.\d+) \(Claude Code\)").unwrap();
        assert_eq!(cc.find("2.1.353 (Claude Code)").as_deref(), Some("2.1.353"));
        assert_eq!(cc.find("2.1.211 (Claude Code)\nmore").as_deref(), Some("2.1.211"));
        assert_eq!(cc.find("v2.1.353 (Claude Code)"), None, "anchored");
        assert_eq!(cc.find("2.1.353 (Other)"), None);
        let oc = Pattern::parse(r"(\d+\.\d+\.\d+)").unwrap();
        assert_eq!(oc.find("opencode v2.6.7").as_deref(), Some("2.6.7"));
        assert_eq!(Pattern::parse(r"^v?([0-9]{1,3}(\.[0-9]+)").err().as_deref(), Some("one group at most, not nested"));
        assert_eq!(Pattern::parse(r"^v?(\d{1,3}\.\d+)\s*$").unwrap().find("v26.15  ").as_deref(), Some("26.15"));
        assert_eq!(Pattern::parse(r"[^ ]+").unwrap().find("  abc def").as_deref(), Some("abc"), "no group: the whole match");
        assert_eq!(Pattern::parse(r"(\d+)\.x$").unwrap().find("1.x 2.x").as_deref(), Some("2"), "$ anchors at the end");
        for bad in ["(a|b)", "a+?", "(?:a)", "(a)+", "*a", r"\p{L}", "[z-a]", "a$b", "x^", "(a", "a)", "[abc", r"a\"] {
            assert!(Pattern::parse(bad).is_err(), "{bad}");
        }
    }

    /// §11.2's version check against `compat`: tested, untested in the range (newer or older than
    /// tested), below or above the range, newer than tested under `newer: block`, an opaque scheme.
    #[test]
    fn versions_and_ranges() {
        let c = builtin().agent.compat;
        assert_eq!(judge(&c, Scheme::Semver, "2.1.353"), Judged::Tested);
        assert_eq!(judge(&c, Scheme::Semver, "2.1.360"), Judged::Untested, "newer than tested: runs after the probe (newer: probe)");
        assert_eq!(judge(&c, Scheme::Semver, "2.1.352"), Judged::Untested, "the stable channel, older than tested, is in range (§5.1)");
        assert_eq!(judge(&c, Scheme::Semver, "2.1.326"), Judged::Low { min: "2.1.327".into() });
        assert_eq!(judge(&c, Scheme::Semver, "3.0.0"), Judged::High { max: "3.0.0".into() });
        assert_eq!(judge(&c, Scheme::Semver, "2.2.0-beta.1"), Judged::High { max: "3.0.0".into() }, "a pre-release is outside a range of releases");
        assert_eq!(judge(&c, Scheme::Semver, "latest"), Judged::Unreadable);
        let block = Compat { newer: Newer::Block, ..c.clone() };
        assert_eq!(judge(&block, Scheme::Semver, "2.1.360"), Judged::High { max: "2.1.353".into() });
        assert_eq!(judge(&block, Scheme::Semver, "2.1.340"), Judged::Untested, "older than tested is not newer");
        let opaque = Compat { range: None, tested: vec![Tested { version: "2026-12-01".into(), coverage: None }], newer: Newer::Probe, acp_protocol: None };
        assert_eq!(judge(&opaque, Scheme::Opaque, "2026-12-01"), Judged::Tested);
        assert_eq!(judge(&opaque, Scheme::Opaque, "2026-12-24"), Judged::Untested);
        assert_eq!(tested_list(&c), vec!["2.1.353".to_string()]);
        assert_eq!(tested_list(&Compat::default()), Vec::<String>::new(), "none tested: an empty list, no display mark");
        // The rows they give, with the appendix's codes.
        let row = |v: &str| version_row(&builtin(), &Candidate { exe: r"C:\c.exe".into(), source: "native".into(), runner: None, file_ms: 1, size: 1, version: Some(v.into()), output: Some(format!("{v} (Claude Code)")), placeholder: false, package: None });
        assert_eq!((row("2.1.353").state, row("2.1.353").msg), (CheckState::Pass, None));
        assert_eq!(row("2.1.360").state, CheckState::Warn);
        assert_eq!(row("2.1.360").msg.unwrap(), msg!("runtime.version_untested", runtime = HOST_RUNTIME, version = "2.1.360", tested = vec!["2.1.353".to_string()]));
        assert_eq!(row("2.1.300").msg.unwrap(), msg!("runtime.version_low", runtime = HOST_RUNTIME, version = "2.1.300", min = "2.1.327"));
        assert_eq!(row("3.1.0").msg.unwrap(), msg!("runtime.version_high", runtime = HOST_RUNTIME, version = "3.1.0", max = "3.0.0"));
        assert_eq!(row("2.1.300").evidence.as_deref(), Some("2.1.300 (Claude Code)"), "the version's output is the evidence");
    }

    /// An entry that finds a program by every rule of §11.1, versions from package.json.
    fn every_rule() -> Entry {
        let mut v: Value = serde_json::from_str(BUILTIN[0].1).unwrap();
        v["agent"]["detect"] = serde_json::json!([
            { "path": "%HOME_X%\\native\\agent.exe", "source": "native" },
            { "path": "%UNSET_X%\\agent.exe", "source": "unset" },
            { "pointer": { "file": "%HOME_X%\\managed\\current-version", "path": "%HOME_X%\\managed\\releases\\{content}\\pkg\\entry.js" }, "runner": "node", "source": "managed" },
            { "npm": { "package": "@acme/agent", "entry": "dist/entry.js" }, "runner": "node", "source": "npm" },
            { "npm_bin": { "package": "@acme/agent-js", "bin": "agent" }, "runner": "node", "source": "npm" },
            { "npm_bin": { "package": "@acme/agent-exe", "bin": "agent" }, "source": "npm" },
            { "npm_bin": { "package": "@acme/placeholder", "bin": "agent" }, "source": "npm" },
            { "npm_bin": { "package": "@acme/impostor", "bin": "agent" }, "source": "npm" },
            { "on_path": "agent", "source": "path" },
            { "on_path": "lonecmd", "source": "path" }
        ]);
        v["agent"]["runners"] = serde_json::json!({ "node": [{ "app": "node" }] });
        v["agent"]["version"] = serde_json::json!({ "from": "package_json", "scheme": "semver" });
        parse_entry(&v.to_string()).unwrap()
    }

    fn package(dir: &Path, name: &str, version: &str, bin: Option<&str>) {
        fs::create_dir_all(dir).unwrap();
        let mut p = serde_json::json!({ "name": name, "version": version });
        if let Some(b) = bin {
            p["bin"] = serde_json::json!({ "agent": b });
        }
        fs::write(dir.join("package.json"), p.to_string()).unwrap();
    }

    /// §11.1's rules over a scratch tree: path, pointer, the npm prefix, npm_bin with a `.js` and an
    /// `.exe`, npm's placeholder, PATH with PATHEXT, a lone `.cmd` refused, the package name confirmed,
    /// an unset variable skipped; the user's choice first; each program once.
    #[test]
    fn detect_rules() {
        let (_t, home) = tmp("detect");
        let mz = |p: &Path| {
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, b"MZ\x90\x00 not really a program").unwrap();
        };
        // native: a program whose package.json gives its version
        package(&home.join("native"), "native-agent", "2.1.353", None);
        mz(&home.join("native").join("agent.exe"));
        // managed: current-version names the release
        fs::create_dir_all(home.join("managed")).unwrap();
        fs::write(home.join("managed").join("current-version"), "1.11.0\n").unwrap();
        let rel = home.join("managed").join("releases").join("1.11.0").join("pkg");
        package(&rel, "managed-agent", "1.11.0", None);
        fs::write(rel.join("entry.js"), "// entry").unwrap();
        // the npm prefix
        let npm = home.join("npm");
        let nm = npm.join("node_modules").join("@acme");
        package(&nm.join("agent"), "@acme/agent", "1.0.0", None);
        fs::create_dir_all(nm.join("agent").join("dist")).unwrap();
        fs::write(nm.join("agent").join("dist").join("entry.js"), "//").unwrap();
        package(&nm.join("agent-js"), "@acme/agent-js", "1.0.1", Some("bin/agent.js"));
        fs::create_dir_all(nm.join("agent-js").join("bin")).unwrap();
        fs::write(nm.join("agent-js").join("bin").join("agent.js"), "//").unwrap();
        package(&nm.join("agent-exe"), "@acme/agent-exe", "1.0.2", Some("bin/agent.exe"));
        mz(&nm.join("agent-exe").join("bin").join("agent.exe"));
        package(&nm.join("placeholder"), "@acme/placeholder", "1.0.3", Some("bin/agent.exe"));
        fs::create_dir_all(nm.join("placeholder").join("bin")).unwrap();
        fs::write(nm.join("placeholder").join("bin").join("agent.exe"), "#!/bin/sh\necho placeholder\n").unwrap();
        // a package of that folder name that is another package
        package(&nm.join("impostor"), "@other/impostor", "9.9.9", Some("bin/agent.exe"));
        mz(&nm.join("impostor").join("bin").join("agent.exe"));
        // PATH: a .cmd first, the .exe in a later folder; a .cmd with no .exe at all
        let (p1, p2) = (home.join("p1"), home.join("p2"));
        fs::create_dir_all(&p1).unwrap();
        fs::write(p1.join("agent.cmd"), "@echo off").unwrap();
        fs::write(p1.join("lonecmd.cmd"), "@echo off").unwrap();
        package(&p2, "path-agent", "2.0.0", None);
        mz(&p2.join("agent.exe"));
        // the user's choice, an .exe elsewhere
        package(&home.join("chosen"), "chosen-agent", "2.1.400", None);
        mz(&home.join("chosen").join("agent.exe"));

        let sys = sys_with(&[("HOME_X", &home.display().to_string())], vec![p1.clone(), p2.clone()], Some(npm.clone()));
        let e = every_rule();
        let mut cache = Cache::default();
        let chosen = home.join("chosen").join("agent.exe").display().to_string();
        let found = detect(&e, Some(&chosen), &sys, &mut cache);
        let got: Vec<(String, &str, Option<&str>, bool, bool)> = found.iter().map(|c| (c.exe.strip_prefix(&home).unwrap().display().to_string(), c.source.as_str(), c.version.as_deref(), c.runner.is_some(), c.placeholder)).collect();
        assert_eq!(got, [
            (r"chosen\agent.exe".into(), "chosen", Some("2.1.400"), false, false),
            (r"native\agent.exe".into(), "native", Some("2.1.353"), false, false),
            (r"managed\releases\1.11.0\pkg\entry.js".into(), "managed", Some("1.11.0"), true, false),
            (r"npm\node_modules\@acme\agent\dist\entry.js".into(), "npm", Some("1.0.0"), true, false),
            (r"npm\node_modules\@acme\agent-js\bin\agent.js".into(), "npm", Some("1.0.1"), true, false),
            (r"npm\node_modules\@acme\agent-exe\bin\agent.exe".into(), "npm", Some("1.0.2"), false, false),
            (r"npm\node_modules\@acme\placeholder\bin\agent.exe".into(), "npm", None, false, true),
            (r"p2\agent.exe".into(), "path", Some("2.0.0"), false, false),
        ]);
        assert_eq!(found[2].runner.as_deref(), Some(Path::new(r"C:\app\node.exe")), "a .js runs on its runner");
        // The same program twice is found once: named by the user and by a rule.
        let again = detect(&e, Some(&home.join("native").join("agent.exe").display().to_string().to_uppercase()), &sys, &mut cache);
        assert_eq!(again.iter().filter(|c| c.exe.to_string_lossy().to_lowercase().ends_with(r"native\agent.exe")).count(), 1);
        assert_eq!(again[0].source, "chosen");
        // Without npm on this machine the npm rules find nothing; a chosen file that is gone is no candidate.
        let bare = sys_with(&[("HOME_X", &home.display().to_string())], vec![], None);
        let gone = home.join("gone.exe").display().to_string();
        let sources: Vec<String> = detect(&e, Some(&gone), &bare, &mut Cache::default()).into_iter().map(|c| c.source).collect();
        assert_eq!(sources, ["native", "managed"]);
        // The doctor: npm's placeholder in use, and nothing found.
        let placeholder = detect(&e, None, &sys, &mut cache).into_iter().find(|c| c.placeholder).unwrap();
        let r = rows(&e, Some(&placeholder), None, None, &Services::default());
        assert_eq!((r.len(), r[0].state, r[0].msg.clone()), (1, CheckState::Fail, Some(msg!("runtime.npm_placeholder", runtime = HOST_RUNTIME))));
        let none = rows(&e, None, None, None, &Services::default());
        assert_eq!(none, [CheckRow::new("found", CheckState::Fail, Some(msg!("runtime.not_found", runtime = HOST_RUNTIME)), None)]);
    }

    /// The runners of §11.1, in their order: a file at a known place, a Node on PATH that is new
    /// enough, the app's own Node.
    #[test]
    fn runners_in_order() {
        let (_t, home) = tmp("runners");
        let own = home.join("pi-node").join("node.exe");
        let node = std::env::split_paths(&std::env::var_os("PATH").unwrap()).map(|d| d.join("node.exe")).find(|p| p.is_file()).expect("node on PATH for this test");
        let entry = |rules: Value| {
            let mut v: Value = serde_json::from_str(BUILTIN[0].1).unwrap();
            v["agent"]["runners"] = serde_json::json!({ "node": rules });
            parse_entry(&v.to_string()).unwrap()
        };
        let sys = sys_with(&[("LOCALAPPDATA_X", &home.display().to_string())], vec![node.parent().unwrap().to_path_buf()], None);
        let rules = serde_json::json!([{ "path": "%LOCALAPPDATA_X%\\pi-node\\node.exe" }, { "on_path": "node", "min": "22.19.0" }, { "app": "node" }]);
        assert_eq!(runner(&entry(rules.clone()), "node", &sys), Some(node.clone()), "no own Node: the PATH one, new enough");
        fs::create_dir_all(own.parent().unwrap()).unwrap();
        fs::write(&own, b"MZ").unwrap();
        assert_eq!(runner(&entry(rules), "node", &sys), Some(own.clone()), "its own Node first");
        let too_new = serde_json::json!([{ "path": "%UNSET_X%\\node.exe" }, { "on_path": "node", "min": "999.0.0" }, { "app": "node" }]);
        assert_eq!(runner(&entry(too_new), "node", &sys), Some(PathBuf::from(r"C:\app\node.exe")), "PATH's is too old: the app's");
        assert_eq!(runner(&entry(serde_json::json!([{ "on_path": "node", "min": "999.0.0" }])), "node", &sys), None);
        assert_eq!(runner(&entry(serde_json::json!([])), "node", &sys), None);
    }

    /// §11.1: a version read runs the program once per file time and size; the cache answers while
    /// the file is unchanged, and a changed file is read again.
    #[test]
    fn status_cache_by_file_time() {
        let (_t, dir) = tmp("cache");
        let node = std::env::split_paths(&std::env::var_os("PATH").unwrap()).map(|d| d.join("node.exe")).find(|p| p.is_file()).expect("node on PATH for this test");
        let mut v: Value = serde_json::from_str(BUILTIN[0].1).unwrap();
        v["agent"]["version"] = serde_json::json!({ "args": ["--version"], "pattern": "^v(\\d+\\.\\d+\\.\\d+)", "scheme": "semver" });
        let e = parse_entry(&v.to_string()).unwrap();
        // A real program: read once, then from the cache.
        let mut cache = Cache::default();
        let mut c = candidate(node.clone(), "path", None, None).unwrap();
        read_version(&e, &mut c, &mut cache);
        let v1 = c.version.clone().expect("node answers --version");
        assert!(c.output.as_deref().unwrap().starts_with('v'));
        // A file that is no program, given a cached version for its time and size: the cache answers.
        let fake = dir.join("fake.exe");
        fs::write(&fake, b"MZ but not a program").unwrap();
        let mut f = candidate(fake.clone(), "path", None, None).unwrap();
        cache.versions.insert(fake.display().to_string(), VersionRead { file_ms: f.file_ms, size: f.size, version: Some("9.9.9".into()), output: "9.9.9 (cached)".into() });
        read_version(&e, &mut f, &mut cache);
        assert_eq!(f.version.as_deref(), Some("9.9.9"), "unchanged: nothing is run");
        // The file's time changes (an update): read again, and this one does not answer.
        let file = fs::File::options().write(true).open(&fake).unwrap();
        file.set_modified(std::time::SystemTime::now() + Duration::from_secs(60)).unwrap();
        drop(file);
        let mut f = candidate(fake.clone(), "path", None, None).unwrap();
        read_version(&e, &mut f, &mut cache);
        assert_eq!(f.version, None, "changed: read again");
        // Saved and read back whole.
        cache.save(&dir).unwrap();
        let back = Cache::load(&dir);
        assert_eq!(back, cache);
        assert_eq!(back.versions[&node.display().to_string()].version.as_deref(), Some(v1.as_str()));
    }

    fn cand(exe: &str, source: &str) -> Candidate {
        Candidate { exe: exe.into(), source: source.into(), runner: None, file_ms: 1, size: 1, version: Some("2.1.353".into()), output: None, placeholder: false, package: None }
    }

    /// §11.3: the update runs by the source of the program in use: native Claude Code its own
    /// `claude update`, WinGet `winget upgrade` (which cannot replace a running program), npm its
    /// install command again; a source without one has no update.
    #[test]
    fn update_method_by_source() {
        let e = builtin();
        let sys = sys_with(&[], vec![], None);
        let one = |source: &str| plan(&e, &Op::Update, Some(&cand(r"C:\Users\dev\.local\bin\claude.exe", source)), &sys).methods;
        match &one("native")[..] {
            [PlanMethod::Command { id, shell, command, label, source, .. }] => {
                assert_eq!((id.as_str(), *shell, command.as_str()), ("native", Shell::Cmd, r#""C:\Users\dev\.local\bin\claude.exe" update"#));
                assert_eq!((label, source), (&Text::data("claude update"), &None), "named by its own command line; no installer's URL");
            }
            m => panic!("{m:?}"),
        }
        match &one("winget")[..] {
            [PlanMethod::Command { command, shell, .. }] => assert_eq!((command.as_str(), *shell), ("winget upgrade Anthropic.ClaudeCode", Shell::Cmd)),
            m => panic!("{m:?}"),
        }
        match &one("npm")[..] {
            [PlanMethod::Command { command, .. }] => assert_eq!(command, "npm install -g @anthropic-ai/claude-code@latest"),
            m => panic!("{m:?}"),
        }
        assert!(one("path").is_empty() && one("chosen").is_empty());
        assert!(plan(&e, &Op::Update, None, &sys).methods.is_empty(), "nothing installed: nothing to update");
        // The status says which update there is, and WinGet's note.
        let l = Loaded { entry: e.clone(), file: "builtin:claude-code.json".into(), user: false, modified: false };
        let s = |source: &str| status(&l, &[cand(r"C:\c.exe", source)], None, None, None, &Services::default(), 0).update;
        assert_eq!((s("native"), s("winget"), s("path")), (Some(UpdateView { busy_blocks: false }), Some(UpdateView { busy_blocks: true }), None));
    }

    /// §11.3: the install plan offers the two official methods, each with its exact command, its
    /// hash, where it comes from and what it changes.
    #[test]
    fn install_plan_offers_the_official_methods() {
        let e = builtin();
        let sys = sys_with(&[("USERPROFILE", r"C:\Users\dev")], vec![], None);
        let p = plan(&e, &Op::Install, None, &sys);
        let ids: Vec<&str> = p.methods.iter().map(PlanMethod::id).collect();
        assert_eq!(ids, ["native", "winget"]);
        match &p.methods[0] {
            PlanMethod::Command { shell, command, sha256, source, changes, auto_updates, interactive, publisher, label, docs, .. } => {
                assert_eq!((*shell, command.as_str()), (Shell::Powershell, "irm https://claude.ai/install.ps1 | iex"));
                assert_eq!(sha256, &command_sha256(Shell::Powershell, command));
                assert_eq!(source.as_deref(), Some("https://claude.ai/install.ps1"));
                assert_eq!(changes, &[Change::Folder { path: r"C:\Users\dev\.local".into() }]);
                assert_eq!((*auto_updates, *interactive), (Some(true), false));
                assert_eq!((publisher, label, docs.as_str()), (&Text::data("Anthropic"), &Text::key("install.method.powershell"), "https://code.claude.com/docs/en/setup"));
            }
            m => panic!("{m:?}"),
        }
        match &p.methods[1] {
            PlanMethod::Command { shell, command, source, auto_updates, label, .. } => {
                assert_eq!((*shell, command.as_str(), source, *auto_updates), (Shell::Cmd, "winget install Anthropic.ClaudeCode", &None, Some(false)));
                assert_eq!(label, &Text::key("install.method.winget"));
            }
            m => panic!("{m:?}"),
        }
        // A method whose folder names an unset variable is not offered.
        let bare = sys_with(&[], vec![], None);
        assert_eq!(plan(&e, &Op::Install, None, &bare).methods.iter().map(PlanMethod::id).collect::<Vec<_>>(), ["winget"]);
        // The window can run only what it was shown: the hash of another command, or of the same text
        // in another shell, is refused (§11.3).
        let ok = shown(&p, Some("native"), &command_sha256(Shell::Powershell, "irm https://claude.ai/install.ps1 | iex"), HOST_RUNTIME).unwrap();
        assert_eq!(ok, ("native", Shell::Powershell, "irm https://claude.ai/install.ps1 | iex"));
        for (m, h) in [(Some("native"), command_sha256(Shell::Cmd, "irm https://claude.ai/install.ps1 | iex")), (Some("winget"), command_sha256(Shell::Powershell, "irm https://claude.ai/install.ps1 | iex")), (None, "0".repeat(64))] {
            assert_eq!(shown(&p, m, &h, HOST_RUNTIME).unwrap_err(), msg!("runtime.install_hash", runtime = HOST_RUNTIME));
        }
    }

    /// §11.3: the console's wrapper shows the command, runs it in a child so an installer's `exit` ends
    /// the child, writes the child's exit code to the exit file, and waits for Enter. Run here with its
    /// input piped (the e2e script opens the real console): cmd's and PowerShell's exit codes.
    #[cfg(windows)]
    #[test]
    fn install_wrapper_reports_the_exit_code() {
        let (_t, dir) = tmp("wrapper");
        for (shell, command, code) in [(Shell::Cmd, "exit 7", 7), (Shell::Powershell, "Write-Output 'it''s here'; exit 3", 3), (Shell::Cmd, "echo \"quoted & spaced\"", 0)] {
            let file = dir.join(format!("install-{}.exit", shell.name()));
            let _ = fs::remove_file(&file);
            let done = "按 Enter 关闭 'done'";
            let w = wrapper(shell, command, &file, done);
            let mut child = Command::new(powershell_exe())
                .args(["-NoLogo", "-NoProfile", "-EncodedCommand", &ps_encoded(&w)])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let end = Instant::now() + Duration::from_secs(60);
            while read_exit(&file).is_none() {
                assert!(Instant::now() < end, "{command}: no exit file");
                std::thread::sleep(Duration::from_millis(50));
            }
            assert!(child.try_wait().unwrap().is_none(), "{command}: it waits for Enter after writing the code");
            {
                use std::io::Write;
                child.stdin.take().unwrap().write_all(b"\r\n").unwrap();
            }
            let out = child.wait_with_output().unwrap();
            let text = String::from_utf8_lossy(&out.stdout);
            assert_eq!(read_exit(&file), Some(code), "{command}: {text}");
            assert!(text.contains(command), "the command is shown: {text}");
        }
        // The console's own command line starts Windows' PowerShell with the wrapper encoded.
        let line = console_line("Write-Host 1");
        assert!(line.starts_with(&format!("\"{}\" -NoLogo -NoProfile -EncodedCommand ", powershell_exe().display())), "{line}");
    }

    /// §11.3: the console's PATH is read again from the machine's and the user's `Environment` keys,
    /// in that order, over the app's own; the rest of the app's environment stays. And the registry
    /// read is Windows' own: the same user PATH .NET reads.
    #[cfg(windows)]
    #[test]
    fn install_path_read_from_the_registry() {
        let app = vec![("PATH".to_string(), r"C:\old".to_string()), ("USERPROFILE".to_string(), r"C:\Users\dev".to_string()), ("Path".to_string(), r"C:\older".to_string())];
        let env = console_env(app.clone(), Some(r"C:\Windows\system32;C:\Program Files\nodejs".into()), Some(r"C:\Users\dev\.local\bin".into()));
        assert_eq!(env, [("USERPROFILE".to_string(), r"C:\Users\dev".to_string()), ("Path".to_string(), r"C:\Windows\system32;C:\Program Files\nodejs;C:\Users\dev\.local\bin".to_string())]);
        assert_eq!(console_env(app.clone(), None, Some(r"C:\u".into())).last().unwrap().1, r"C:\u");
        assert_eq!(console_env(app.clone(), None, None), app, "no key: the app's PATH stays");
        // The registry as Windows keeps it.
        let (machine, user) = registry_paths();
        let ps = |target: &str| {
            let out = Command::new(powershell_exe()).args(["-NoLogo", "-NoProfile", "-Command", &format!("[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path', '{target}')")]).output().unwrap();
            let s = String::from_utf8_lossy(&out.stdout).trim_end_matches(['\r', '\n']).to_string();
            (!s.is_empty()).then_some(s)
        };
        assert_eq!(user, ps("User"));
        assert_eq!(machine, ps("Machine"));
        assert!(machine.is_some(), "Windows keeps a machine PATH");
    }

    /// The status the window reads: rows in the doctor's order, ready only when each passed, the
    /// probe's rows only for the very program it probed, and WR1's fields.
    #[test]
    fn status_rows_and_fields() {
        let l = Loaded { entry: builtin(), file: "builtin:claude-code.json".into(), user: false, modified: false };
        let services = Services { ids: vec!["anthropic".into()], models: vec!["claude-opus-5-5".into()] };
        let c = Candidate { output: Some("2.1.353 (Claude Code)".into()), ..cand(r"C:\Users\dev\.local\bin\claude.exe", "native") };
        let probe = ProbeRecord {
            exe: c.exe.display().to_string(), version: c.version.clone(), file_ms: c.file_ms, at: 5,
            rows: vec![CheckRow::new("launch", CheckState::Pass, None, None), CheckRow::new("handshake", CheckState::Pass, None, Some("0.9 s".into())), CheckRow::new("spend", CheckState::Pass, None, None)],
            caps: Some(serde_json::json!({ "gate": { "coverage": { "web_fetch": "off" } }, "settle": { "kind": "none" } })), account: None, models: vec![],
        };
        let s = status(&l, &[c.clone()], Some(&probe), None, None, &services, 9);
        let ids: Vec<&str> = s.checks.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, CHECKS);
        assert!(s.ready && s.tested && !s.modified && !s.user_entry && s.installable);
        assert_eq!((s.chosen, s.checked_at, s.side_hosts.clone()), (Some(0), 9, vec!["api.anthropic.com".to_string()]));
        assert_eq!(s.auth, [AuthState { mode: Mode::Gateway, ready: true, account_label: None, services: vec!["anthropic".into()], caps: s.caps.clone().unwrap() }]);
        assert_eq!(s.isolation[0].skips.first().map(String::as_str), Some("sign_in"));
        // A probe of another version of the program is not this one's.
        let other = ProbeRecord { version: Some("2.1.352".into()), ..probe.clone() };
        assert_eq!(status(&l, &[c.clone()], Some(&other), None, None, &services, 9).checks.len(), 4);
        // No model service: not ready, and said so.
        let none = status(&l, &[c.clone()], Some(&probe), None, None, &Services::default(), 9);
        assert!(!none.ready);
        assert_eq!(none.checks.last().unwrap().msg, Some(msg!("runtime.no_service", runtime = HOST_RUNTIME)));
        // A failed handshake is not ready.
        let mut failed = probe.clone();
        failed.rows[1] = CheckRow::new("handshake", CheckState::Fail, Some(msg!("runtime.handshake_failed", runtime = HOST_RUNTIME, detail = "x")), Some("x".into()));
        assert!(!status(&l, &[c.clone()], Some(&failed), None, None, &services, 9).ready);
        // The window's shapes.
        let j = serde_json::to_value(&s).unwrap();
        assert_eq!(j["name"], serde_json::json!({ "key": "runtime.claude-code.name" }));
        assert_eq!(j["candidates"][0], serde_json::json!({ "exe": r"C:\Users\dev\.local\bin\claude.exe", "version": "2.1.353", "source": "native", "file_ms": 1, "runner": null }));
        assert_eq!(j["checks"][0], serde_json::json!({ "id": "found", "state": "pass", "msg": null, "evidence": r"C:\Users\dev\.local\bin\claude.exe" }));
        assert_eq!(j["compat"], serde_json::json!({ "range": ">=2.1.327, <3.0.0", "tested": ["2.1.353"] }));
        assert_eq!((j["protocol"].clone(), j["login"].clone()), (serde_json::json!("v2"), serde_json::json!({ "providers": [] })));
        assert_eq!(j["auth"][0]["mode"], "gateway");
        // MR.5: the effective capabilities, the declaration narrowed by the last report of this very program; another
        // version's report is not this one's.
        assert_eq!((&j["caps"]["gate"]["coverage"]["web_fetch"], &j["caps"]["gate"]["coverage"]["write"], &j["caps"]["settle"]["kind"]), (&serde_json::json!("off"), &serde_json::json!("pre"), &serde_json::json!("none")));
        let theirs = serde_json::to_value(status(&l, &[c.clone()], Some(&other), None, None, &services, 9)).unwrap();
        assert_eq!((&theirs["caps"]["gate"]["coverage"]["web_fetch"], &theirs["caps"]["settle"]["kind"]), (&serde_json::json!("pre"), &serde_json::json!("native")));
    }

    /// MR.7, §3.7 `ready.checks`, §11.2: an adapter's own rows reach the doctor after its own, labelled by where the entry
    /// comes from: a built-in entry's adapter is the app's, so its label is the catalog key `doctor.check.<id>` whatever
    /// it wrote (the window reads a registry text, Part A's check); a user entry's adapter speaks in its own words, shown
    /// as data. A row with one of the doctor's ids, an id of another shape or seen before, a state the protocol does not
    /// name, or (from a user's adapter) no label, is not read; a fix stays only when the entry has that setup method;
    /// evidence is clipped; at most `ADAPTER_ROWS_MAX` rows.
    #[test]
    fn adapter_rows_labelled_by_origin() {
        let mut v: Value = serde_json::from_str(BUILTIN[1].1).unwrap();
        v["agent"]["setup"] = json!([{ "id": "git-bash", "shell": "cmd", "command": "winget install Git.Git" }]);
        let e: Entry = serde_json::from_value(v).unwrap();
        let ready = json!({ "checks": [
            { "id": "shell", "state": "pass", "label": "doctor.check.anything", "evidence": "C:\\Git\\bin\\bash.exe" },
            { "id": "search", "state": "warn", "label": { "zh-CN": "搜索", "en": "Search" }, "evidence": "x".repeat(EVIDENCE_CHARS + 9), "fix": "git-bash" },
            { "id": "found", "state": "pass", "label": "the doctor's own id" },
            { "id": "Bad Id", "state": "pass", "label": "x" },
            { "id": "shell", "state": "fail", "label": "again" },
            { "id": "odd", "state": "maybe", "label": "x" },
            { "id": "nofix", "state": "fail", "label": "x", "fix": "no-such-method" },
            { "id": "bare", "state": "pass" },
        ] });
        let ours = adapter_rows(&ready, &e, true);
        assert_eq!(ours.iter().map(|r| (r.id.as_str(), r.state)).collect::<Vec<_>>(), [("shell", CheckState::Pass), ("search", CheckState::Warn), ("nofix", CheckState::Fail), ("bare", CheckState::Pass)]);
        assert_eq!(ours[0].label, Some(json!({ "key": "doctor.check.shell" })), "the catalog key of its id, not the words it wrote");
        assert_eq!((ours[1].fix.as_deref(), ours[2].fix.as_deref()), (Some("git-bash"), None));
        assert_eq!(ours[1].evidence.as_deref().map(|s| s.chars().count()), Some(EVIDENCE_CHARS + 1), "clipped, with its mark");
        assert_eq!(ours[3].label, Some(json!({ "key": "doctor.check.bare" })));
        let theirs = adapter_rows(&ready, &e, false);
        assert_eq!(theirs.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["shell", "search", "nofix"], "a user adapter's row needs a label of its own");
        assert_eq!(theirs[0].label, Some(json!({ "data": "doctor.check.anything" })), "a user adapter cannot name the app's catalog");
        assert_eq!(theirs[1].label, Some(json!({ "data": { "zh-CN": "搜索", "en": "Search" } })));
        let many = json!({ "checks": (0..ADAPTER_ROWS_MAX + 3).map(|i| json!({ "id": format!("r{i}"), "state": "pass" })).collect::<Vec<_>>() });
        assert_eq!(adapter_rows(&many, &e, true).len(), ADAPTER_ROWS_MAX);
        assert!(adapter_rows(&json!({}), &e, true).is_empty());
        // In the status: after the doctor's own rows, from the probe of the mode the rows are about; a warn is ready.
        let l = Loaded { entry: e, file: "builtin:pi.json".into(), user: false, modified: false };
        let c = Candidate { version: Some("1.11.0".into()), runner: Some(PathBuf::from(r"C:\node\node.exe")), ..cand(r"C:\pi\dist\bundle\rpc-entry.js", "npm") };
        let mut rows = vec![CheckRow::new("launch", CheckState::Pass, None, None), CheckRow::new("handshake", CheckState::Pass, None, None), CheckRow::new("spend", CheckState::Pass, None, None)];
        rows.extend(ours[..2].iter().cloned());
        let probe = ProbeRecord { exe: c.exe.display().to_string(), version: c.version.clone(), file_ms: c.file_ms, at: 5, rows, caps: Some(json!({ "model_switch": "none" })), account: None, models: vec![] };
        let services = Services { ids: vec!["anthropic".into()], models: vec!["claude-opus-5-5".into()] };
        let s = status(&l, &[c], Some(&probe), None, None, &services, 9);
        // Each mode's capabilities: the gateway probe's report narrows the gateway mode's; own login keeps the declaration.
        assert_eq!((s.auth[0].caps["model_switch"].clone(), s.auth[1].caps["model_switch"].clone()), (json!("none"), json!("next_request")));
        assert_eq!(s.checks.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["found", "version", "launch", "handshake", "spend", "sign_in", "models", "shell", "search"]);
        assert!(s.ready, "a warn is a note, not a failure: {:?}", s.checks);
        let j = serde_json::to_value(&s).unwrap();
        assert_eq!(j["checks"][7]["label"], json!({ "key": "doctor.check.shell" }));
        assert_eq!(j["candidates"][0]["runner"], json!(r"C:\node\node.exe"), "the Node the core runs pi on");
    }

    /// §11.1: the npm prefix comes from the `npm.cmd` PATH names, run by its full path (a folder with a
    /// space, as `C:\Program Files\nodejs` is); without npm on PATH nothing runs and there is no prefix.
    #[cfg(windows)]
    #[test]
    fn npm_prefix_from_the_npm_on_path() {
        let (_t, dir) = tmp("npm");
        let bin = dir.join("node dir");
        fs::create_dir_all(&bin).unwrap();
        fs::write(bin.join("npm.cmd"), "@echo off\r\nif \"%1 %2\"==\"prefix -g\" echo %~dp0prefix-here\r\n").unwrap();
        let sys = |path: Vec<PathBuf>| Sys { var: Box::new(|_: &str| None), path, pathext: pathext(None), npm_prefix: OnceLock::new(), app_node: PathBuf::from("node") };
        assert_eq!(sys(vec![dir.join("empty"), bin.clone()]).npm_prefix(), Some(bin.join("prefix-here")));
        assert_eq!(sys(vec![dir.join("empty")]).npm_prefix(), None);
    }

    #[test]
    fn settings_keep_what_they_do_not_know() {
        let (_t, dir) = tmp("settings");
        fs::write(dir.join(SETTINGS_FILE), r#"{"runtime_paths":{"claude-code":"C:\\x\\claude.exe"},"theme":"dark"}"#).unwrap();
        let mut s = Settings::load(&dir);
        assert_eq!(s.runtime_paths["claude-code"], r"C:\x\claude.exe");
        s.default_runtime = Some(HOST_RUNTIME.into());
        s.save(&dir).unwrap();
        let back: Value = serde_json::from_slice(&fs::read(dir.join(SETTINGS_FILE)).unwrap()).unwrap();
        assert_eq!((back["theme"].clone(), back["default_runtime"].clone()), (serde_json::json!("dark"), serde_json::json!(HOST_RUNTIME)));
    }
}
