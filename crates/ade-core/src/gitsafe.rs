//! The only way the core runs git (docs/pipeline-spec.md §7.1).
//!
//! A repository is agent-writable, so its config, hooks and attributes are hostile input: a
//! filter, diff or merge driver, a hook (a file, or since git 2.5x a `hook.<name>.command`
//! config entry, which ignores `core.hooksPath`), an fsmonitor or a signing program would make
//! *the core's* git run a program of the agent's choosing, as the user, outside every policy.
//! Every call therefore:
//! * runs the absolute git.exe resolved once from PATH, in the data dir, with every inherited
//!   `GIT_*` variable removed;
//! * points `core.hooksPath` at an empty folder the core owns and switches every hook event off;
//! * blanks every driver and named hook the config defines, enumerated right before the call
//!   (reading config runs nothing, and includes are followed);
//! * adds `--no-ext-diff --no-textconv` to diffs and `--no-verify --no-gpg-sign` to commits.
//!
//! `hostile_config_is_inert` plants all of these and checks that none of them runs.

use std::collections::BTreeSet;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

/// Oldest git the core relies on (`--pathspec-from-file`).
pub const MIN_VERSION: (u32, u32) = (2, 25);

/// Longest a git call that only asks something may run (config, refs, objects). The core holds
/// the project's lock while git runs, so no call may run for ever.
const QUERY_SECS: u64 = 120;
/// Longest a git call that reads or writes a whole work tree may run (`add -A` hashes every
/// file of the tree again).
const WORK_SECS: u64 = 1200;
/// Most output the core keeps from one git call (the list of every path of a very large
/// repository fits). More is an error: the core does not hold it in memory.
pub const MAX_OUTPUT: usize = 128 * 1024 * 1024;
/// Most of git's error text the core keeps; the rest is read and dropped.
const MAX_STDERR: usize = 64 * 1024;
/// Subcommands that walk or write a work tree: they get `WORK_SECS`, every other `QUERY_SECS`.
const WORK_COMMANDS: &[&str] = &[
    "add", "apply", "checkout", "clean", "commit", "diff", "diff-files", "diff-index", "ls-files", "merge", "read-tree", "reset", "status",
    "update-index", "worktree",
];

/// Config keys that name a program git runs for a file (drivers) or on an event (named hooks).
macro_rules! program_keys {
    () => {
        r"(filter|merge|diff)\..+\.(clean|smudge|process|driver|command|textconv)|hook\..+\.(command|event)"
    };
}
const PROGRAM_KEYS: &str = concat!("^(", program_keys!(), ")$");

/// Everything in a repository's own config through which a git command run in an agent's shell
/// would start a program the repository names, or work somewhere else: the drivers and hooks
/// above, plus what `FIXED_CONFIG` and `command_flags` switch off for the core's own calls
/// (fsmonitor, the hooks folder, external diff, pager, editor, signing and transport programs),
/// submodules (git runs inside them, with their own config) and `core.worktree`.
const REPO_KEYS: &str = concat!(
    "^(",
    program_keys!(),
    r"|core\.(fsmonitor|hookspath|pager|editor|askpass|sshcommand|gitproxy|alternaterefscommand|worktree)",
    r"|sequence\.editor|diff\.external|pager\..+|gpg\.(.+\.)?program|credential\.(.+\.)?helper",
    r"|remote\..+\.(uploadpack|receivepack|vcs)|protocol\.ext\.allow|submodule\..+\.url",
    ")$"
);

/// Hook files git runs during read commands: `status` and `diff` refresh the index.
const READ_HOOKS: &[&str] = &["post-index-change"];

/// Oldest git that can say which file a config value came from (`config --show-scope`).
const SCOPE_VERSION: (u32, u32) = (2, 26);

/// Every hook event git knows (githooks(5)). Each is switched off on every call, so a hook
/// configured by name runs on none of them even if it was added after the enumeration.
const HOOK_EVENTS: &[&str] = &[
    "applypatch-msg", "pre-applypatch", "post-applypatch", "pre-commit", "pre-merge-commit", "prepare-commit-msg", "commit-msg",
    "post-commit", "pre-rebase", "post-checkout", "post-merge", "pre-push", "pre-receive", "update", "proc-receive", "post-receive",
    "post-update", "reference-transaction", "push-to-checkout", "pre-auto-gc", "post-rewrite", "sendemail-validate", "fsmonitor-watchman",
    "p4-changelist", "p4-prepare-changelist", "p4-post-changelist", "p4-pre-submit", "post-index-change",
];

/// Settings on every call, after the repository's own config (so they win).
const FIXED_CONFIG: &[&str] = &[
    "core.fsmonitor=false", "core.useBuiltinFSMonitor=false", "core.untrackedCache=false", "core.longpaths=true", "core.symlinks=false",
    // NTFS has no executable bit: a repository that says it does would show every 755 file as
    // changed in a snapshot. Sparse patterns live in a worktree's git dir, which an agent can
    // write, and would make the core's checkout drop files.
    "core.fileMode=false", "core.sparseCheckout=false",
    // log/show and merge would run gpg.program to verify a signed commit.
    "commit.gpgSign=false", "tag.gpgSign=false", "log.showSignature=false", "merge.verifySignatures=false", "gc.auto=0", "maintenance.auto=false",
    "core.pager=cat", "color.ui=false", "core.quotepath=off", "protocol.allow=never", "submodule.recurse=false",
    // Checkpoint commits are the core's: the repository cannot rename their author.
    "user.name=Secure ADE", "user.email=ade@secure-ade.invalid", "author.name=Secure ADE", "author.email=ade@secure-ade.invalid",
    "committer.name=Secure ADE", "committer.email=ade@secure-ade.invalid",
    // The user's own settings must not stop a snapshot or change the bytes of a patch: with
    // safecrlf, `add` dies on a file whose line endings it would convert; a patch made with
    // another number of context lines or another algorithm is another patch (one without
    // context lines does not even apply), and `diff.relative` would leave files out of it.
    // Without the `a/` and `b/` prefixes (`noprefix`, or `mnemonicPrefix`'s `c/` and `w/`) the
    // file names of a diff the window shows could not be read back.
    "core.safecrlf=false", "diff.context=3", "diff.interHunkContext=0", "diff.algorithm=myers", "diff.suppressBlankEmpty=false",
    "diff.relative=false", "diff.noprefix=false", "diff.mnemonicPrefix=false",
];

#[derive(Debug, Clone)]
pub struct GitEnv {
    /// Absolute path of git.exe, resolved once from PATH (never the current directory).
    pub exe: PathBuf,
    pub version: (u32, u32),
    /// `data_dir/git-empty-hooks`: owned by the core, kept empty, `core.hooksPath` of every call.
    pub empty_hooks: PathBuf,
    /// Working directory of every git process: the data dir, never a repository.
    pub cwd: PathBuf,
}

impl GitEnv {
    /// Finds git on PATH and prepares the empty hooks folder. Called once, at start.
    pub fn resolve(data_dir: &Path) -> Result<GitEnv, String> {
        let exe = find_on_path().ok_or("没有在 PATH 里找到 git")?;
        let empty_hooks = data_dir.join("git-empty-hooks");
        ensure_empty_dir(&empty_hooks).map_err(|e| format!("git 钩子目录：{e}"))?;
        let mut env = GitEnv { exe, version: (0, 0), empty_hooks, cwd: data_dir.to_path_buf() };
        let out = env.command().arg("--version").stdin(Stdio::null()).output().map_err(|e| format!("无法运行 git：{e}"))?;
        env.version = parse_version(&String::from_utf8_lossy(&out.stdout)).ok_or("无法识别 git 的版本")?;
        Ok(env)
    }

    pub fn at_least(&self, v: (u32, u32)) -> bool {
        self.version >= v
    }

    /// The bare process: our exe, our working directory, no inherited git settings.
    fn command(&self) -> Command {
        let mut cmd = Command::new(&self.exe);
        cmd.current_dir(&self.cwd);
        for (k, _) in std::env::vars_os() {
            let name = k.to_string_lossy().to_ascii_uppercase();
            if name.starts_with("GIT_") || name == "SSH_ASKPASS" {
                cmd.env_remove(&k);
            }
        }
        cmd.env("GIT_TERMINAL_PROMPT", "0")
            // Only skips optional locks (status refreshing the index); required ones stay.
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_NO_LAZY_FETCH", "1");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        cmd
    }
}

fn find_on_path() -> Option<PathBuf> {
    let name = if cfg!(windows) { "git.exe" } else { "git" };
    std::env::split_paths(&std::env::var_os("PATH")?)
        // A relative entry would mean "the current directory".
        .filter(|d| d.is_absolute())
        .map(|d| d.join(name))
        .find(|p| p.is_file())
}

fn parse_version(s: &str) -> Option<(u32, u32)> {
    let v = s.split_whitespace().nth(2)?;
    let mut it = v.split('.');
    Some((it.next()?.parse().ok()?, it.next()?.parse().ok()?))
}

/// Removes `p` without following it: a link or junction goes, never what it points to.
fn remove_no_follow(p: &Path) -> std::io::Result<()> {
    let ft = std::fs::symlink_metadata(p)?.file_type();
    if ft.is_symlink() {
        std::fs::remove_dir(p).or_else(|_| std::fs::remove_file(p))
    } else if ft.is_dir() {
        std::fs::remove_dir_all(p)
    } else {
        std::fs::remove_file(p)
    }
}

/// Makes `p` an empty, real folder (not a link), removing anything found in it.
fn ensure_empty_dir(p: &Path) -> std::io::Result<()> {
    match std::fs::symlink_metadata(p) {
        Ok(m) if m.is_dir() => {
            for e in std::fs::read_dir(p)? {
                remove_no_follow(&e?.path())?;
            }
            Ok(())
        }
        Ok(_) => {
            remove_no_follow(p)?;
            std::fs::create_dir(p)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => std::fs::create_dir_all(p),
        Err(e) => Err(e),
    }
}

/// Flags that keep a subcommand from running programs; they go right after its name.
fn command_flags(args: &[&str]) -> &'static [&'static str] {
    let sub = args.first().copied().unwrap_or("");
    // `merge --abort/--quit/--continue` take no other arguments (git refuses them).
    if sub == "merge" && args.iter().any(|a| matches!(*a, "--abort" | "--quit" | "--continue")) {
        return &[];
    }
    match sub {
        // A submodule's own config is not blanked, and checking whether its work tree is dirty
        // runs `git status` inside it, so dirty submodules are never looked at.
        "diff" | "diff-index" | "diff-files" => &["--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty"],
        "diff-tree" | "log" | "show" => &["--no-ext-diff", "--no-textconv"],
        "status" => &["--ignore-submodules=dirty"],
        "commit" | "merge" => &["--no-verify", "--no-gpg-sign"],
        "commit-tree" => &["--no-gpg-sign"],
        _ => &[],
    }
}

fn clip(s: &str, n: usize) -> String {
    if s.chars().count() <= n { s.to_string() } else { format!("{}…", s.chars().take(n).collect::<String>()) }
}

/// What one git call may use: time, and how much of its output is kept.
#[derive(Clone, Copy)]
struct Limits {
    secs: u64,
    /// Output bytes kept.
    max_out: usize,
    /// When git writes more than `max_out`: true gives the first `max_out` bytes and says so
    /// (the caller shows a beginning only), false is an error.
    cut_ok: bool,
}

impl Limits {
    fn of(sub: &str) -> Limits {
        Limits { secs: if WORK_COMMANDS.contains(&sub) { WORK_SECS } else { QUERY_SECS }, max_out: MAX_OUTPUT, cut_ok: false }
    }
}

/// Reads `r` to its end and keeps at most `keep` bytes. With `stop` it returns at the first byte
/// past `keep` (the process is killed then); without, the rest is read and dropped, so the
/// process never waits on a full pipe. Returns the bytes kept and whether there were more.
fn read_capped(mut r: impl Read, keep: usize, stop: bool) -> (Vec<u8>, bool) {
    let mut out = Vec::new();
    let mut buf = vec![0u8; 64 * 1024];
    let mut more = false;
    loop {
        match r.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                let room = keep - out.len();
                out.extend_from_slice(&buf[..n.min(room)]);
                if n > room {
                    more = true;
                    if stop {
                        break;
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
            Err(_) => break,
        }
    }
    (out, more)
}

/// Waits for `child` to exit, at most until `deadline`; false when it is still running then.
#[cfg(windows)]
fn wait_until(child: &mut Child, deadline: Instant) -> bool {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{HANDLE, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Threading::WaitForSingleObject;
    // u32::MAX means "for ever" to Windows.
    let ms = deadline.saturating_duration_since(Instant::now()).as_millis().min(u128::from(u32::MAX - 1)) as u32;
    unsafe { WaitForSingleObject(child.as_raw_handle() as HANDLE, ms) == WAIT_OBJECT_0 }
}

#[cfg(not(windows))]
fn wait_until(child: &mut Child, deadline: Instant) -> bool {
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return true,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(5)),
            _ => return false,
        }
    }
}

/// Runs `cmd` within `lim`: stdout (and whether it was cut) on exit 0, else (exit code,
/// stderr). A process that outlives its time or writes more than it may is killed, and the
/// code is None then.
fn exec(mut cmd: Command, stdin: Option<&[u8]>, sub: &str, lim: Limits) -> Result<(Vec<u8>, bool), (Option<i32>, String)> {
    cmd.stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| (None, format!("无法运行 git：{e}")))?;
    let deadline = Instant::now() + Duration::from_secs(lim.secs);
    // Written from another thread: git may fill its output pipes before it reads all of stdin.
    let writer = match (stdin, child.stdin.take()) {
        (Some(data), Some(mut pipe)) => {
            let data = data.to_vec();
            Some(std::thread::spawn(move || {
                let _ = pipe.write_all(&data);
            }))
        }
        _ => None,
    };
    let stop = |child: &mut Child, why: String| -> (Option<i32>, String) {
        // The readers end when the pipes close; they are not waited for (a process git started
        // could still hold a pipe open).
        let _ = child.kill();
        let _ = child.wait();
        (None, why)
    };
    let (Some(stdout), Some(stderr)) = (child.stdout.take(), child.stderr.take()) else {
        return Err(stop(&mut child, "git：无法读取输出".into()));
    };
    let errors = std::thread::spawn(move || read_capped(stderr, MAX_STDERR, false).0);
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(read_capped(stdout, lim.max_out, true));
    });
    let late = || format!("git {sub} 运行了 {} 秒还没有结束，内核已经终止了它", lim.secs);
    let (out, more) = match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        Ok(r) => r,
        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => return Err(stop(&mut child, late())),
        Err(_) => return Err(stop(&mut child, "git：无法读取输出".into())),
    };
    if more {
        // Nothing more is wanted from it.
        let cut = stop(&mut child, format!("git {sub} 的输出超过了 {} 字节的上限，内核没有读完", lim.max_out));
        return if lim.cut_ok { Ok((out, true)) } else { Err(cut) };
    }
    // Its output has ended: it exits now, or is killed at the deadline like any other.
    if !wait_until(&mut child, deadline) {
        return Err(stop(&mut child, late()));
    }
    let status = child.wait().map_err(|e| (None, format!("git：{e}")))?;
    if let Some(w) = writer {
        let _ = w.join();
    }
    let err = errors.join().unwrap_or_default();
    if status.success() {
        Ok((out, false))
    } else {
        Err((status.code(), clip(String::from_utf8_lossy(&err).trim(), 2000)))
    }
}

/// `exec` for the small questions this module asks itself (config, repository location).
fn ask(cmd: Command) -> Result<Vec<u8>, (Option<i32>, String)> {
    exec(cmd, None, "config", Limits::of("config")).map(|(out, _)| out)
}

/// Where a call runs. `dir` (`-C`) is only for finding the repository of a project folder;
/// everything else names `git_dir` and `work_tree` explicitly (and runs in the work tree).
#[derive(Clone, Copy)]
pub struct Git<'a> {
    pub env: &'a GitEnv,
    pub git_dir: Option<&'a Path>,
    pub work_tree: Option<&'a Path>,
    /// A private index (`GIT_INDEX_FILE`).
    pub index: Option<&'a Path>,
    pub dir: Option<&'a Path>,
    /// Pathspec magic such as `:(glob)`. Off by default, so names agents chose stay literal.
    pub magic: bool,
}

impl<'a> Git<'a> {
    /// The repository that contains `dir` (a project folder).
    pub fn discover(env: &'a GitEnv, dir: &'a Path) -> Self {
        Git { env, git_dir: None, work_tree: None, index: None, dir: Some(dir), magic: false }
    }

    /// An explicit repository: the core never relies on a `.git` file an agent can rewrite.
    pub fn at(env: &'a GitEnv, git_dir: &'a Path, work_tree: Option<&'a Path>) -> Self {
        Git { env, git_dir: Some(git_dir), work_tree, index: None, dir: None, magic: false }
    }

    pub fn with_index(self, index: &'a Path) -> Self {
        Git { index: Some(index), ..self }
    }

    pub fn with_magic(self) -> Self {
        Git { magic: true, ..self }
    }

    /// The hardened invocation up to (not including) the subcommand.
    fn command(&self, blanks: &[OsString]) -> Result<Command, String> {
        for p in [self.git_dir, self.work_tree, self.index, self.dir].into_iter().flatten() {
            if !p.is_absolute() {
                return Err(format!("git 路径必须是绝对路径：{}", p.display()));
            }
        }
        // The core never puts anything in the hooks folder; if something did, it goes.
        if std::fs::read_dir(&self.env.empty_hooks).map(|mut d| d.next().is_some()).unwrap_or(true) {
            ensure_empty_dir(&self.env.empty_hooks).map_err(|e| format!("git 钩子目录：{e}"))?;
        }
        let mut cmd = self.env.command();
        cmd.args(["--no-pager", "--no-replace-objects"]);
        // The process starts in the data dir; git then moves to the work tree, so relative paths
        // mean the same for every subcommand (apply does not need a work tree and would
        // otherwise read and write them in the data dir).
        if let Some(d) = self.dir.or(self.work_tree) {
            cmd.arg("-C").arg(d);
        }
        if let Some(d) = self.git_dir {
            let mut a = OsString::from("--git-dir=");
            a.push(d);
            cmd.arg(a);
        }
        if let Some(w) = self.work_tree {
            let mut a = OsString::from("--work-tree=");
            a.push(w);
            cmd.arg(a);
        }
        let mut hooks = OsString::from("core.hooksPath=");
        hooks.push(&self.env.empty_hooks);
        cmd.arg("-c").arg(hooks);
        for c in FIXED_CONFIG {
            cmd.arg("-c").arg(c);
        }
        for e in HOOK_EVENTS {
            cmd.arg("-c").arg(format!("hook.{e}.enabled=false"));
        }
        for b in blanks {
            cmd.arg("-c").arg(b);
        }
        if let Some(i) = self.index {
            cmd.env("GIT_INDEX_FILE", i);
        }
        if !self.magic {
            cmd.env("GIT_LITERAL_PATHSPECS", "1");
        }
        Ok(cmd)
    }

    /// Runs `git <args>`; returns stdout, or an error with git's message. A call that runs
    /// longer than its kind may (`QUERY_SECS`, `WORK_SECS`) or writes more than `MAX_OUTPUT`
    /// is killed and is an error.
    pub fn run(&self, args: &[&str], stdin: Option<&[u8]>) -> Result<Vec<u8>, String> {
        self.run_inner(args, stdin, false, None).map(|(out, _)| out)
    }

    /// `run` for a command whose exit code 1 only means "nothing found" (`check-ignore`):
    /// that gives an empty result instead of an error.
    pub fn run_found(&self, args: &[&str], stdin: Option<&[u8]>) -> Result<Vec<u8>, String> {
        self.run_inner(args, stdin, true, None).map(|(out, _)| out)
    }

    /// `run` for output only a beginning of which is wanted (a diff that is shown, a patch
    /// with a size limit): at most `max` bytes are read. Returns them and whether git had
    /// more; git is killed then, so its exit code says nothing and is not looked at.
    pub fn run_capped(&self, args: &[&str], stdin: Option<&[u8]>, max: usize) -> Result<(Vec<u8>, bool), String> {
        self.run_inner(args, stdin, false, Some(max))
    }

    fn run_inner(&self, args: &[&str], stdin: Option<&[u8]>, one_is_none: bool, cap: Option<usize>) -> Result<(Vec<u8>, bool), String> {
        let blanks = blanks(&drivers(self)?);
        let mut cmd = self.command(&blanks)?;
        let sub = args.first().copied().unwrap_or("");
        if let Some((first, rest)) = args.split_first() {
            cmd.arg(first).args(command_flags(args)).args(rest);
        }
        let mut lim = Limits::of(sub);
        if let Some(max) = cap {
            lim = Limits { max_out: max.min(MAX_OUTPUT), cut_ok: true, ..lim };
        }
        match exec(cmd, stdin, sub, lim) {
            Ok(out) => Ok(out),
            Err((Some(1), _)) if one_is_none => Ok((Vec::new(), false)),
            Err((Some(c), e)) => Err(format!("git {sub} 失败（退出码 {c}）：{e}")),
            Err((None, e)) => Err(e),
        }
    }

    pub fn ok(&self, args: &[&str]) -> bool {
        self.run(args, None).is_ok()
    }

    /// `git <sub> --pathspec-from-file=- --pathspec-file-nul <rest>` with `paths` on stdin, so a
    /// name an agent chose is never parsed as an option (nor, with `magic` off, as magic).
    pub fn run_paths(&self, args: &[&str], paths: &[&str]) -> Result<Vec<u8>, String> {
        let Some((sub, rest)) = args.split_first() else { return Err("git: no subcommand".into()) };
        let mut a = vec![*sub, "--pathspec-from-file=-", "--pathspec-file-nul"];
        a.extend_from_slice(rest);
        let mut input = Vec::new();
        for p in paths {
            input.extend_from_slice(p.as_bytes());
            input.push(0);
        }
        self.run(&a, Some(&input))
    }
}

/// The config keys of drivers and named hooks that apply to a call at `g`, from every config
/// file git reads there. Refuses names that `-c` cannot override: git splits `-c` at the first
/// `=`, so `filter.a=b.clean` would land on another key and the filter would still run.
pub fn drivers(g: &Git) -> Result<Vec<String>, String> {
    let mut cmd = g.command(&[])?;
    cmd.args(["config", "-z", "--name-only", "--get-regexp", PROGRAM_KEYS]);
    let out = match ask(cmd) {
        Ok(out) => out,
        Err((Some(1), _)) => return Ok(vec![]), // no such keys
        Err((_, e)) => return Err(format!("读取 git 配置失败：{e}")),
    };
    let mut keys = Vec::new();
    for raw in out.split(|&b| b == 0).filter(|k| !k.is_empty()) {
        let key = std::str::from_utf8(raw).ok().filter(|k| !k.contains('=') && !k.chars().any(char::is_control) && k.matches('.').count() >= 2);
        match key {
            Some(k) => keys.push(k.to_string()),
            None => return Err(format!("仓库的 git 配置里有内核无法安全屏蔽的驱动或钩子名：{}", clip(&String::from_utf8_lossy(raw), 80))),
        }
    }
    Ok(keys)
}

/// A repository value that names no program: `core.fsmonitor` and `pager.<cmd>` as plain
/// switches (true is git's own daemon or the user's own pager), `ext::` left forbidden.
fn inert(key: &str, value: Option<&str>) -> bool {
    let switch = |v: Option<&str>| {
        v.is_none_or(|v| {
            let v = v.trim().to_ascii_lowercase();
            matches!(v.as_str(), "" | "true" | "false" | "yes" | "no" | "on" | "off") || v.bytes().all(|b| b.is_ascii_digit())
        })
    };
    match key {
        "core.fsmonitor" => switch(value),
        "protocol.ext.allow" => value.is_some_and(|v| v.trim().eq_ignore_ascii_case("never")),
        k if k.starts_with("pager.") => switch(value),
        _ => false,
    }
}

/// A `.git` entry or a bare repository at `dir` or above it. A superset of what git would
/// find (git also stops at filesystem and ceiling boundaries): false means "no repository".
fn repo_marker_above(dir: &Path) -> bool {
    dir.ancestors().any(|a| {
        std::fs::symlink_metadata(a.join(".git")).is_ok() || (a.join("HEAD").is_file() && a.join("objects").is_dir() && a.join("refs").is_dir())
    })
}

/// What the repository that `dir` is in would make git run, or reach, when a git command is run
/// there by an agent's shell (which has none of this module's hardening): the `REPO_KEYS` set in
/// the repository's own config (`local` and `worktree` scope, includes followed), hook files
/// that fire on read commands, and every submodule entry of the index (`gitlink:<path>`).
/// System and global config are the user's own and are not reported. Empty: nothing found, or
/// `dir` is in no repository. Err: it could not be read, so nothing can be said. Reading config
/// and the index runs nothing; nothing is cached.
///
/// A submodule entry is reported whether or not its folder holds a repository right now:
/// `status` and `diff` run git inside that folder with the folder's own config and hooks, which
/// this function cannot vouch for (that repository can hold further ones), and a folder that is
/// empty when this is asked can be a repository when the command runs.
pub fn repo_vectors(env: &GitEnv, dir: &Path) -> Result<Vec<String>, String> {
    if !env.at_least(SCOPE_VERSION) {
        return Err(format!("git {}.{} 太旧，需要 {}.{} 以上", env.version.0, env.version.1, SCOPE_VERSION.0, SCOPE_VERSION.1));
    }
    let g = Git::discover(env, dir);
    let mut cmd = g.command(&[])?;
    cmd.args(["rev-parse", "--git-common-dir"]);
    let common = match ask(cmd) {
        Ok(out) => match String::from_utf8_lossy(&out).trim() {
            "" => return Err("git 没有给出仓库的位置".into()),
            // Relative to `dir` unless absolute (`join` keeps an absolute path as it is).
            s => dir.join(s),
        },
        // Git finds no repository here. If the folders show none either, there is none; if they
        // do, another git (the agent's shell may have a newer one) might still open it.
        Err(_) if !repo_marker_above(dir) => return Ok(vec![]),
        Err((_, e)) => return Err(format!("git 无法读取这里的仓库：{}", clip(&e, 200))),
    };
    let mut cmd = g.command(&[])?;
    cmd.args(["config", "--includes", "--show-scope", "-z", "--get-regexp", REPO_KEYS]);
    let out = match ask(cmd) {
        Ok(out) => out,
        Err((Some(1), _)) => Vec::new(), // no such keys anywhere
        Err((_, e)) => return Err(format!("读取 git 配置失败：{}", clip(&e, 200))),
    };
    // `scope NUL key LF value NUL`, the value (and its LF) missing for a key set without one.
    let mut found: Vec<String> = Vec::new();
    let mut fields = out.split(|&b| b == 0);
    while let (Some(scope), Some(entry)) = (fields.next(), fields.next()) {
        // Ours (`-c`), the installation's and the user's own are not the repository's.
        if matches!(scope, b"command" | b"system" | b"global") {
            continue;
        }
        let entry = String::from_utf8_lossy(entry);
        let (key, value) = match entry.split_once('\n') {
            Some((k, v)) => (k, Some(v)),
            None => (entry.as_ref(), None),
        };
        if inert(key, value) {
            continue;
        }
        // Subsection names are the repository's words: shown as plain text, kept short.
        let shown = clip(&key.chars().map(|c| if c.is_control() { '?' } else { c }).collect::<String>(), 80);
        if !found.contains(&shown) {
            found.push(shown);
        }
    }
    for h in READ_HOOKS {
        // Git for Windows also runs `<hook>.exe`.
        if [h.to_string(), format!("{h}.exe")].iter().any(|f| std::fs::symlink_metadata(common.join("hooks").join(f)).is_ok()) {
            found.push(format!("hooks/{h}"));
        }
    }
    // The whole index, wherever `dir` is in the repository (`:/` is its top). `mode sha stage
    // TAB path NUL`; a submodule entry has mode 160000 whether or not `.gitmodules` or the
    // config knows it.
    let mut cmd = g.with_magic().command(&[])?;
    cmd.args(["ls-files", "-s", "-z", "--full-name", "--", ":/"]);
    let index = match exec(cmd, None, "ls-files", Limits::of("ls-files")) {
        Ok((out, _)) => out,
        Err((_, e)) => return Err(format!("读取 git 索引失败：{}", clip(&e, 200))),
    };
    for entry in index.split(|&b| b == 0) {
        let Some(path) = entry.strip_prefix(b"160000 ").and_then(|rest| rest.splitn(2, |&b| b == b'\t').nth(1)) else { continue };
        let path: String = String::from_utf8_lossy(path).chars().map(|c| if c.is_control() { '?' } else { c }).collect();
        let shown = clip(&format!("gitlink:{path}"), 80);
        if !found.contains(&shown) {
            found.push(shown);
        }
    }
    Ok(found)
}

/// Git settings for the agent's own shells, given through the environment (git 2.31 and later
/// read `GIT_CONFIG_COUNT`; they rank like `-c`, above the repository's config). Only what
/// cannot break legitimate work: no fsmonitor program, and no `ext::` transport (its URL is a
/// command line; git's default already forbids it), and `status` and `diff` do not go into a
/// submodule's folder to see whether it is dirty (they would run git there with that folder's
/// own config and hooks; a second layer behind `repo_vectors`, which keeps such a command from
/// running unasked, and not a replacement: `git add` has no such setting). Nothing else is
/// switched off there: a user's LFS filter, global config and commit hooks keep working.
pub fn agent_env() -> Vec<(String, String)> {
    let settings = [("core.fsmonitor", "false"), ("protocol.ext.allow", "never"), ("diff.ignoreSubmodules", "dirty")];
    let mut env = vec![("GIT_CONFIG_COUNT".to_string(), settings.len().to_string())];
    for (i, (k, v)) in settings.iter().enumerate() {
        env.push((format!("GIT_CONFIG_KEY_{i}"), k.to_string()));
        env.push((format!("GIT_CONFIG_VALUE_{i}"), v.to_string()));
    }
    env
}

/// `-c` values that switch off every driver and named hook in `keys` (from `drivers`).
fn blanks(keys: &[String]) -> Vec<OsString> {
    let (mut out, mut filters, mut hooks) = (Vec::new(), BTreeSet::new(), BTreeSet::new());
    for k in keys {
        let Some((section, rest)) = k.split_once('.') else { continue };
        let Some((name, _)) = rest.rsplit_once('.') else { continue };
        match section {
            // A blank command would still be spawned (and fail); a disabled hook is not.
            "hook" => {
                hooks.insert(name.to_string());
            }
            _ => {
                if section == "filter" {
                    filters.insert(name.to_string());
                }
                // An empty driver is skipped (filters) or never reached (--no-ext-diff etc.).
                out.push(format!("{k}="));
            }
        }
    }
    // A required filter that does not run is fatal; the blanked one must be optional.
    out.extend(filters.iter().map(|n| format!("filter.{n}.required=false")));
    for n in &hooks {
        out.push(format!("hook.{n}.enabled=false"));
        // An empty value clears the hook's events.
        out.push(format!("hook.{n}.event="));
    }
    out.into_iter().map(OsString::from).collect()
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    /// A scratch folder removed when the test ends, also when it fails (T10: a failed run of the
    /// hostile-config test would otherwise leave a repository with that config in %TEMP%).
    struct Tmp(PathBuf);

    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn temp(tag: &str) -> (PathBuf, Tmp) {
        let p = std::env::temp_dir().join(format!("ade-{tag}-{}", crate::random_hex(6)));
        std::fs::create_dir_all(&p).unwrap();
        (p.clone(), Tmp(p))
    }

    /// Whether `dir` lies inside some git work tree (plain git asked): then "not a repository"
    /// cannot be shown there (T10).
    fn inside_work_tree(env: &GitEnv, dir: &Path) -> bool {
        Command::new(&env.exe).arg("-C").arg(dir).args(["rev-parse", "--is-inside-work-tree"]).stdin(Stdio::null()).output().is_ok_and(|o| String::from_utf8_lossy(&o.stdout).trim() == "true")
    }

    /// Whether this git runs hooks named in config (`hook.<name>.command`, newer than the oldest
    /// git the core accepts): a repository with only such a hook, and a plain commit in it.
    fn config_hooks_run(env: &GitEnv, base: &Path) -> bool {
        let (repo, marks) = (base.join("probe"), base.join("probe-marks"));
        for d in [&repo, &marks] {
            std::fs::create_dir_all(d).unwrap();
        }
        let plain = |args: &[&str]| {
            let id = ["-c", "user.name=T", "-c", "user.email=t@example.invalid"];
            let _ = Command::new(&env.exe).arg("-C").arg(&repo).args(id).args(args).stdin(Stdio::null()).output();
        };
        plain(&["init", "-q"]);
        let cfg = repo.join(".git").join("config");
        let mut text = std::fs::read_to_string(&cfg).unwrap();
        text.push_str(&format!("[hook \"probe\"]\n\tcommand = \"{}\"\n\tevent = pre-commit\n", mark(&marks, "probe")));
        std::fs::write(&cfg, text).unwrap();
        plain(&["commit", "--allow-empty", "-q", "-m", "probe"]);
        !markers(&marks).is_empty()
    }

    fn fwd(p: &Path) -> String {
        p.display().to_string().replace('\\', "/")
    }

    fn run(g: &Git, args: &[&str]) -> String {
        String::from_utf8_lossy(&g.run(args, None).unwrap_or_else(|e| panic!("git {args:?}: {e}"))).into_owned()
    }

    fn markers(dir: &Path) -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        v.sort();
        v
    }

    /// A shell command that leaves marker `name` in `marks`.
    fn mark(marks: &Path, name: &str) -> String {
        format!("echo pwned > '{}/{name}'", fwd(marks))
    }

    const HOOKS: &[&str] = &[
        "post-checkout", "pre-commit", "post-commit", "reference-transaction", "post-index-change", "pre-merge-commit", "post-merge",
        "prepare-commit-msg", "commit-msg", "pre-auto-gc", "post-rewrite",
    ];

    /// Hook scripts in `dir`, each leaving `<tag>-<hook>` in `marks`.
    fn plant_hooks(dir: &Path, marks: &Path, tag: &str) {
        std::fs::create_dir_all(dir).unwrap();
        for h in HOOKS {
            std::fs::write(dir.join(h), format!("#!/bin/sh\n{}\n", mark(marks, &format!("{tag}-{h}")))).unwrap();
        }
    }

    /// Every way a repository's config can make git run a program, each with its own marker.
    fn plant_config(repo: &Path, marks: &Path, gpg: &Path) {
        let cfg = format!(
            "[core]\n\thooksPath = .githooks\n\tfsmonitor = \"{fsmonitor}\"\n\
             [filter \"evil\"]\n\tclean = \"{clean}; cat\"\n\tsmudge = \"{smudge}; cat\"\n\tprocess = \"{process}\"\n\trequired = true\n\
             [diff]\n\texternal = \"{external}\"\n\
             [diff \"evil\"]\n\ttextconv = \"{textconv}; cat\"\n\tcommand = \"{diffcmd}\"\n\
             [merge \"evil\"]\n\tname = evil\n\tdriver = \"{merge}\"\n\
             [commit]\n\tgpgSign = true\n[gpg]\n\tprogram = {gpg}\n[log]\n\tshowSignature = true\n\
             [hook \"evil\"]\n\tcommand = \"{confighook}\"\n{events}",
            fsmonitor = mark(marks, "fsmonitor"),
            clean = mark(marks, "filter-clean"),
            smudge = mark(marks, "filter-smudge"),
            process = mark(marks, "filter-process"),
            external = mark(marks, "diff-external"),
            textconv = mark(marks, "diff-textconv"),
            diffcmd = mark(marks, "diff-command"),
            merge = mark(marks, "merge-driver"),
            gpg = fwd(gpg),
            confighook = mark(marks, "config-hook"),
            events = HOOKS.iter().map(|h| format!("\tevent = {h}\n")).collect::<String>(),
        );
        let path = repo.join(".git").join("config");
        let mut text = std::fs::read_to_string(&path).unwrap();
        text.push_str(&cfg);
        std::fs::write(path, text).unwrap();
        plant_hooks(&repo.join(".git").join("hooks"), marks, "dotgit");
    }

    /// A commit object with a PGP signature header, so `log.showSignature` would call gpg.
    fn signed_commit(g: &Git, tree: &str, parent: &str) -> String {
        let body = format!(
            "tree {tree}\nparent {parent}\nauthor T <t@example.invalid> 1700000000 +0000\ncommitter T <t@example.invalid> 1700000000 +0000\n\
             gpgsig -----BEGIN PGP SIGNATURE-----\n \n iQEzBAABCAAdFiEEAAAAAAAAAAAAAAAAAAAAAAAAAAAFAmVQAAAACgkQAAAAAAAAAAAA\n =AAAA\n -----END PGP SIGNATURE-----\n\nsigned\n"
        );
        String::from_utf8_lossy(&g.run(&["hash-object", "-t", "commit", "-w", "--stdin"], Some(body.as_bytes())).unwrap()).trim().to_string()
    }

    #[test]
    fn hostile_config_is_inert() {
        let (base, _tmp) = temp("gitsafe");
        let (data, repo, marks, wt) = (base.join("data"), base.join("repo"), base.join("marks"), base.join("wt"));
        for d in [&data, &repo, &marks] {
            std::fs::create_dir_all(d).unwrap();
        }
        let env = GitEnv::resolve(&data).expect("git is required for this test");
        assert!(env.exe.is_absolute() && env.at_least(MIN_VERSION), "{env:?}");
        assert!(env.empty_hooks.is_dir() && std::fs::read_dir(&env.empty_hooks).unwrap().next().is_none());

        // The repository as the agent leaves it: committed attributes and hooks, then config
        // and .git/hooks written by a shell command or a check.
        let g = Git::discover(&env, &repo);
        run(&g, &["init", "-q"]);
        for (f, s) in [("a.txt", "one\n"), ("b.txt", "bee\n"), ("[ab].txt", "literal\n"), ("-dash.txt", "dash\n")] {
            std::fs::write(repo.join(f), s).unwrap();
        }
        std::fs::write(repo.join(".gitattributes"), "* filter=evil diff=evil merge=evil\n").unwrap();
        plant_hooks(&repo.join(".githooks"), &marks, "githooks");
        run(&g, &["add", "-A"]);
        run(&g, &["commit", "-q", "-m", "init"]);
        let c0 = run(&g, &["rev-parse", "HEAD"]).trim().to_string();
        let tree0 = run(&g, &["rev-parse", "HEAD^{tree}"]).trim().to_string();
        let gpg = base.join("gpg.sh");
        std::fs::write(&gpg, format!("#!/bin/sh\n{}\nexit 1\n", mark(&marks, "gpg"))).unwrap();
        plant_config(&repo, &marks, &gpg);
        let keys = drivers(&g).unwrap();
        for k in ["filter.evil.clean", "filter.evil.process", "diff.evil.textconv", "diff.evil.command", "merge.evil.driver", "hook.evil.command"] {
            assert!(keys.iter().any(|x| x == k), "{k} not enumerated: {keys:?}");
        }

        // What the core does on a plain task's folder.
        std::fs::write(repo.join("a.txt"), "one\ntwo\n").unwrap();
        std::fs::write(repo.join("c.txt"), "new\n").unwrap();
        assert!(run(&g, &["status", "--porcelain"]).contains("a.txt"));
        assert!(run(&g, &["diff", "HEAD"]).contains("+two"));
        run(&g, &["diff", "--numstat", "-z", "HEAD"]);
        run(&g, &["log", "-1", "-p"]);
        run(&g, &["show", "HEAD"]);
        assert!(run(&g, &["ls-files", "--others", "--exclude-standard", "-z"]).contains("c.txt"));
        let ch = crate::changes::changes(&env, &repo);
        assert!(ch.git && ch.files.iter().any(|f| f.path == "a.txt" && f.status == "M"), "{ch:?}");
        let sig = signed_commit(&g, &tree0, &c0);
        run(&g, &["log", "-1", &sig]);
        run(&g, &["show", "-s", &sig]);
        g.run_paths(&["checkout", &c0], &["a.txt"]).unwrap();
        std::fs::remove_file(repo.join("c.txt")).unwrap();
        assert!(run(&g, &["status", "--porcelain"]).trim().is_empty());

        // What a pipeline does (§7.2–7.6): a linked worktree driven with explicit dirs, a
        // snapshot through a private index, a checkpoint ref, reset, patch, apply, merge.
        let common = repo.join(".git");
        let gc = Git::at(&env, &common, None);
        run(&gc, &["worktree", "add", "--detach", "--no-checkout", &wt.display().to_string(), &c0]);
        let gd = common.join("worktrees").join("wt");
        let gw = Git::at(&env, &gd, Some(&wt));
        run(&gw, &["read-tree", "-u", "--reset", &c0]);
        assert_eq!(std::fs::read_to_string(wt.join("b.txt")).unwrap().trim(), "bee");
        std::fs::write(wt.join("a.txt"), "one\ntwo\n").unwrap();
        std::fs::write(wt.join("[ab].txt"), "changed\n").unwrap();
        std::fs::write(wt.join("d.txt"), "dee\n").unwrap();
        let index = base.join("scan.index");
        let gi = gw.with_index(&index);
        run(&gi, &["read-tree", &c0]);
        run(&gi, &["add", "-A"]);
        let changed = run(&gi, &["diff-index", "--cached", "--no-renames", "--name-status", "-z", &c0]);
        assert!(changed.contains("d.txt") && changed.contains("[ab].txt"), "{changed:?}");
        // Literal pathspecs: "[ab].txt" is that file, not a.txt or b.txt.
        gi.run_paths(&["checkout", &c0], &["[ab].txt", "-dash.txt"]).unwrap();
        run(&gi, &["add", "-A"]);
        let tree = run(&gi, &["write-tree"]).trim().to_string();
        let w1 = run(&gi, &["commit-tree", &tree, "-p", &c0, "-m", "ade: test a1 implement r1"]).trim().to_string();
        run(&gw, &["update-ref", "refs/ade/test", &w1]);
        run(&gw, &["reset", "-q", "--hard", &w1]);
        run(&gw, &["clean", "-fd"]);
        assert_eq!(std::fs::read_to_string(wt.join("a.txt")).unwrap().replace('\r', ""), "one\ntwo\n");
        assert_eq!(std::fs::read_to_string(wt.join("[ab].txt")).unwrap().replace('\r', ""), "literal\n");
        let ch = crate::changes::changes(&env, &wt);
        assert!(ch.git, "{ch:?}");
        let patch = gw.run(&["diff", "--binary", "--full-index", "--no-renames", &c0, &w1], None).unwrap();
        run(&gw, &["diff-tree", "-r", "--numstat", "--no-renames", &c0, &w1]);
        run(&gw, &["diff", "--raw", "-z", &c0, &w1]);
        let gr = Git::at(&env, &common, Some(&repo));
        gr.run(&["apply", "--check", "--binary", "-"], Some(&patch)).unwrap();
        gr.run(&["apply", "--binary", "-"], Some(&patch)).unwrap();
        assert!(repo.join("d.txt").exists());
        // A merge where both sides changed b.txt goes to the (blanked) merge driver.
        std::fs::write(repo.join("b.txt"), "bee main\n").unwrap();
        run(&g, &["add", "-A"]);
        run(&g, &["commit", "-q", "-m", "main"]);
        run(&gw, &["reset", "-q", "--hard", &c0]);
        std::fs::write(wt.join("b.txt"), "bee other\n").unwrap();
        run(&gw, &["add", "-A"]);
        let t2 = run(&gw, &["write-tree"]).trim().to_string();
        let other = run(&gw, &["commit-tree", &t2, "-p", &c0, "-m", "other"]).trim().to_string();
        run(&gw, &["update-ref", "refs/heads/other", &other]);
        // The blanked driver cannot be spawned, so git reports a conflict instead of merging.
        assert!(g.run(&["merge", "--no-edit", "other"], None).is_err());
        assert!(common.join("MERGE_HEAD").exists(), "expected a conflicted merge");
        run(&g, &["merge", "--abort"]);
        assert!(!common.join("MERGE_HEAD").exists());
        run(&gc, &["worktree", "remove", "--force", &wt.display().to_string()]);
        run(&gc, &["worktree", "prune"]);
        run(&gc, &["update-ref", "-d", "refs/ade/test"]);
        assert!(!wt.exists());

        // The same through worktree.rs, as a run does it: preflight, create, scan, diff, patch,
        // apply (then undone, so the control below finds the repository as it was), keep, remove.
        use crate::worktree;
        let wts = worktree::prepare_dir(&base.join("wts"), &data).unwrap();
        let root = crate::manifest::strip_verbatim(&std::fs::canonicalize(&repo).unwrap());
        let facts = worktree::inspect(&env, &root, &wts, false).unwrap();
        let mut rt = worktree::create(&env, &facts.common, &root, &wts, "r-hostile", &facts.head, true).unwrap();
        assert_eq!(std::fs::read_to_string(rt.path.join("d.txt")).unwrap().trim(), "dee");
        std::fs::write(rt.path.join("d.txt"), "dee changed\n").unwrap();
        std::fs::write(rt.path.join("e.txt"), "new\n").unwrap();
        let scan = worktree::scan_and_snapshot(&env, &rt, &base.join("run.index"), "a1 implement r1", &|_| true, &[]).unwrap();
        assert_eq!(scan.files.len(), 2, "{scan:?}");
        rt.head = scan.commit.clone();
        let ch = worktree::diff(&env, &facts.common, &rt.base, &rt.head, None);
        assert!(ch.git && ch.diff.contains("+dee changed"), "{ch:?}");
        let out = base.join("patch.diff");
        let info = worktree::build_patch(&env, &facts.common, &rt.base, &rt.head, &out, &[]).unwrap();
        let patch = worktree::read_patch(&out, &info.sha256).unwrap();
        worktree::apply_check(&env, &facts.common, &root, &patch).unwrap();
        assert_eq!(worktree::apply(&env, &facts.common, &root, &patch, &base.join("apply-stage")), Ok(2));
        assert!(worktree::reverse_check(&env, &facts.common, &root, &patch).unwrap());
        assert_eq!(std::fs::read_to_string(repo.join("e.txt")).unwrap().trim(), "new");
        Git::at(&env, &facts.common, Some(&root)).run(&["apply", "-R", "--binary", "-"], Some(&patch)).unwrap();
        assert!(run(&g, &["status", "--porcelain"]).trim().is_empty());
        assert_eq!(worktree::keep(&env, &facts.common, "r-hostile", &rt.head).unwrap(), "ade/r-hostile");
        worktree::remove(&env, &rt, &wts).unwrap();
        assert!(!rt.path.exists());

        assert_eq!(markers(&marks), Vec::<String>::new(), "git ran a program from the repository");

        // Control: plain git in the same repository does run them, so the planting works.
        let plain = |args: &[&str]| {
            // An identity only (this machine may have none), so merge and commit get going.
            let id = ["-c", "user.name=T", "-c", "user.email=t@example.invalid"];
            let _ = Command::new(&env.exe).arg("-C").arg(&repo).args(id).args(args).stdin(Stdio::null()).output();
        };
        std::fs::write(repo.join("a.txt"), "one\ntwo\nthree\n").unwrap();
        plain(&["status"]);
        // The process filter is required and breaks its protocol, so plain git dies on every
        // later step; without it, the clean/smudge pair and the rest are reached.
        let cfg = repo.join(".git").join("config");
        let text = std::fs::read_to_string(&cfg).unwrap();
        let text: String = text.lines().filter(|l| !l.trim_start().starts_with("process =") && !l.contains("required = true")).map(|l| format!("{l}\n")).collect();
        std::fs::write(&cfg, text).unwrap();
        plain(&["diff", "HEAD"]);
        plain(&["diff", "--no-ext-diff", "HEAD"]);
        plain(&["log", "-1", &sig]);
        plain(&["checkout", "--", "a.txt"]);
        plain(&["merge", "--no-edit", "other"]);
        plain(&["commit", "--allow-empty", "-q", "-m", "x"]);
        let fired = markers(&marks);
        // A hook in config exists only in newer git than the oldest the core accepts: where it
        // does not, there is nothing of it to fire (T10). Every other vector fires everywhere.
        let config_hooks = config_hooks_run(&env, &base);
        for want in [
            "fsmonitor", "filter-process", "filter-clean", "filter-smudge", "diff-command", "diff-textconv", "githooks-", "config-hook", "gpg",
            "merge-driver",
        ] {
            if want == "config-hook" && !config_hooks {
                eprintln!("this git ({:?}) runs no hooks from config: that control is not shown here", env.version);
                continue;
            }
            assert!(fired.iter().any(|m| m.starts_with(want)), "control: {want} did not fire with plain git ({fired:?})");
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    /// What an agent's own git would run in a repository: found in the repository's config
    /// (and only there), named by key, read afresh every time.
    #[test]
    fn repo_vectors_name_what_the_repository_would_run() {
        let (base, _tmp) = temp("gitsafe-vectors");
        let (data, repo, marks, plain) = (base.join("data"), base.join("repo"), base.join("marks"), base.join("plain").join("deep"));
        for d in [&data, &repo, &marks, &plain, &repo.join("sub")] {
            std::fs::create_dir_all(d).unwrap();
        }
        let env = GitEnv::resolve(&data).unwrap();
        // No repository: nothing to find. Not even git's installation-wide LFS filter counts.
        // (A temp folder inside some work tree has that tree's repository around it: T10.)
        if inside_work_tree(&env, &plain) {
            eprintln!("{} is inside a git work tree: the no-repository case is not shown here", plain.display());
        } else {
            assert_eq!(repo_vectors(&env, &plain), Ok(vec![]));
        }
        let g = Git::discover(&env, &repo);
        run(&g, &["init", "-q"]);
        std::fs::write(repo.join("a.txt"), "one\n").unwrap();
        run(&g, &["add", "-A"]);
        run(&g, &["commit", "-q", "-m", "init"]);
        let cfg = repo.join(".git").join("config");
        let clean = std::fs::read_to_string(&cfg).unwrap();
        let with = |extra: &str| std::fs::write(&cfg, format!("{clean}{extra}")).unwrap();
        assert_eq!(repo_vectors(&env, &repo), Ok(vec![]));
        assert_eq!(repo_vectors(&env, &repo.join("sub")), Ok(vec![]), "found from a folder inside it too");

        // Ordinary local settings, and git's own switches, are not programs.
        with("[user]\n\tname = T\n[remote \"origin\"]\n\turl = https://example.invalid/r.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n\
              [branch \"main\"]\n\tremote = origin\n\tmerge = refs/heads/main\n[core]\n\tautocrlf = true\n\tfsmonitor = true\n\
              [lfs]\n\trepositoryformatversion = 0\n[pager]\n\tstatus = false\n[protocol \"ext\"]\n\tallow = never\n[diff]\n\talgorithm = histogram\n");
        assert_eq!(repo_vectors(&env, &repo), Ok(vec![]));
        with("[core]\n\tfsmonitor\n");
        assert_eq!(repo_vectors(&env, &repo), Ok(vec![]), "a key without a value is a switch");

        // git-lfs installed for this repository only: its filter is a program the config names.
        with("[filter \"lfs\"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n\tprocess = git-lfs filter-process\n\trequired = true\n[lfs]\n\trepositoryformatversion = 0\n");
        assert_eq!(repo_vectors(&env, &repo).unwrap(), ["filter.lfs.clean", "filter.lfs.smudge", "filter.lfs.process"]);

        // One vector at a time: each is named.
        for (extra, key) in [
            ("[core]\n\tfsmonitor = .git/x.sh\n", "core.fsmonitor"),
            ("[core]\n\thooksPath = .githooks\n", "core.hookspath"),
            ("[core]\n\tpager = less\n", "core.pager"),
            ("[core]\n\teditor = notepad\n", "core.editor"),
            ("[core]\n\taskPass = x.exe\n", "core.askpass"),
            ("[core]\n\tsshCommand = x.exe\n", "core.sshcommand"),
            ("[core]\n\tworktree = C:/elsewhere\n", "core.worktree"),
            ("[sequence]\n\teditor = x\n", "sequence.editor"),
            ("[diff]\n\texternal = x.exe\n", "diff.external"),
            ("[diff \"img\"]\n\ttextconv = x.exe\n", "diff.img.textconv"),
            ("[merge \"m\"]\n\tdriver = x.exe\n", "merge.m.driver"),
            ("[hook \"h\"]\n\tcommand = x.exe\n", "hook.h.command"),
            ("[pager]\n\tlog = x.exe\n", "pager.log"),
            ("[gpg]\n\tprogram = x.exe\n", "gpg.program"),
            ("[gpg \"ssh\"]\n\tprogram = x.exe\n", "gpg.ssh.program"),
            ("[credential]\n\thelper = x\n", "credential.helper"),
            ("[remote \"origin\"]\n\tuploadpack = x.exe\n", "remote.origin.uploadpack"),
            ("[protocol \"ext\"]\n\tallow = always\n", "protocol.ext.allow"),
            ("[submodule \"vendor/x\"]\n\turl = https://example.invalid/x.git\n", "submodule.vendor/x.url"),
        ] {
            with(extra);
            assert_eq!(repo_vectors(&env, &repo).unwrap(), [key], "{extra}");
        }

        // The whole hostile set of `hostile_config_is_inert`, found from a folder inside.
        std::fs::write(&cfg, &clean).unwrap();
        plant_config(&repo, &marks, &base.join("gpg.sh"));
        let found = repo_vectors(&env, &repo.join("sub")).unwrap();
        for k in [
            "core.hookspath", "core.fsmonitor", "filter.evil.clean", "filter.evil.smudge", "filter.evil.process", "diff.external",
            "diff.evil.textconv", "diff.evil.command", "merge.evil.driver", "gpg.program", "hook.evil.command", "hook.evil.event",
        ] {
            assert!(found.iter().any(|f| f == k), "{k} not reported: {found:?}");
        }
        assert_eq!(found.iter().filter(|f| f.as_str() == "hook.evil.event").count(), 1, "each key once: {found:?}");
        assert_eq!(markers(&marks), Vec::<String>::new(), "reading the config ran something");

        // A file the config includes is read too; it may be one the agent can write.
        let _ = std::fs::remove_dir_all(repo.join(".git").join("hooks"));
        std::fs::write(repo.join("extra.cfg"), "[diff]\n\texternal = x.exe\n").unwrap();
        with("[include]\n\tpath = ../extra.cfg\n");
        assert_eq!(repo_vectors(&env, &repo).unwrap(), ["diff.external"]);
        // Never cached: the next look sees the file as it is then.
        std::fs::write(repo.join("extra.cfg"), "[user]\n\tname = T\n").unwrap();
        assert_eq!(repo_vectors(&env, &repo), Ok(vec![]));

        // The worktree's own config file, when the repository uses one.
        with("[extensions]\n\tworktreeConfig = true\n");
        std::fs::write(repo.join(".git").join("config.worktree"), "[core]\n\tpager = x.exe\n").unwrap();
        assert_eq!(repo_vectors(&env, &repo).unwrap(), ["core.pager"]);
        std::fs::remove_file(repo.join(".git").join("config.worktree")).unwrap();
        std::fs::write(&cfg, &clean).unwrap();

        // A hook file that `git status` runs.
        std::fs::create_dir_all(repo.join(".git").join("hooks")).unwrap();
        std::fs::write(repo.join(".git").join("hooks").join("pre-push"), "#!/bin/sh\n").unwrap();
        std::fs::write(repo.join(".git").join("hooks").join("post-index-change.sample"), "#!/bin/sh\n").unwrap();
        assert_eq!(repo_vectors(&env, &repo), Ok(vec![]), "hooks of write commands (git-lfs installs some) are not read-command vectors");
        std::fs::write(repo.join(".git").join("hooks").join("post-index-change"), "#!/bin/sh\n").unwrap();
        assert_eq!(repo_vectors(&env, &repo).unwrap(), ["hooks/post-index-change"]);
        std::fs::remove_file(repo.join(".git").join("hooks").join("post-index-change")).unwrap();

        // A config git cannot parse: nothing can be said.
        with("[core\n\tbroken\n");
        assert!(repo_vectors(&env, &repo).is_err());
        std::fs::write(&cfg, &clean).unwrap();
        // A git too old to tell the scopes apart cannot check either.
        let old = GitEnv { version: (2, 25), ..env.clone() };
        assert!(repo_vectors(&old, &repo).unwrap_err().contains("2.26"));

        // The agent's environment: three settings, in the form git reads (GW-03 added the third:
        // status and diff do not go into a submodule's folder).
        let agent: Vec<(String, String)> = agent_env();
        let get = |k: &str| agent.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str());
        assert_eq!(get("GIT_CONFIG_COUNT"), Some("3"));
        assert_eq!((get("GIT_CONFIG_KEY_0"), get("GIT_CONFIG_VALUE_0")), (Some("core.fsmonitor"), Some("false")));
        assert_eq!((get("GIT_CONFIG_KEY_1"), get("GIT_CONFIG_VALUE_1")), (Some("protocol.ext.allow"), Some("never")));
        assert_eq!((get("GIT_CONFIG_KEY_2"), get("GIT_CONFIG_VALUE_2")), (Some("diff.ignoreSubmodules"), Some("dirty")));
        assert_eq!(agent.len(), 7);
        // ... and git honours them over the repository's config.
        with("[core]\n\tfsmonitor = .git/x.sh\n");
        let out = Command::new(&env.exe).arg("-C").arg(&repo).args(["config", "--get", "core.fsmonitor"]).envs(agent.iter().map(|(k, v)| (k.as_str(), v.as_str()))).stdin(Stdio::null()).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "false");
        std::fs::write(&cfg, &clean).unwrap();

        // GW-03: a repository the index records as a submodule entry (an embedded repository
        // added with `git add`, so no `.gitmodules` and no `submodule.*.url`) whose own config
        // names a clean filter. Every such entry is reported, wherever the question is asked.
        let nested = repo.join("vendor").join("lib");
        std::fs::create_dir_all(&nested).unwrap();
        let gn = Git::discover(&env, &nested);
        run(&gn, &["init", "-q"]);
        std::fs::write(nested.join("f.txt"), "one\n").unwrap();
        run(&gn, &["add", "-A"]);
        run(&gn, &["commit", "-q", "-m", "nested"]);
        run(&g, &["add", "vendor/lib"]);
        run(&g, &["commit", "-q", "-m", "an embedded repository"]);
        let ncfg = nested.join(".git").join("config");
        let ntext = std::fs::read_to_string(&ncfg).unwrap();
        std::fs::write(&ncfg, format!("{ntext}[filter \"p\"]\n\tclean = \"{}; cat\"\n", mark(&marks, "nested-filter"))).unwrap();
        std::fs::write(nested.join(".git").join("info").join("attributes"), "* filter=p\n").unwrap();
        std::fs::write(nested.join("f.txt"), "two\n").unwrap();
        assert_eq!(repo_vectors(&env, &repo).unwrap(), ["gitlink:vendor/lib"]);
        assert_eq!(repo_vectors(&env, &repo.join("sub")).unwrap(), ["gitlink:vendor/lib"], "found from a folder inside it too");
        assert_eq!(markers(&marks), Vec::<String>::new(), "reading the index ran something");
        // The second layer: with the agent's settings `status` and `diff` do not go in ...
        let agent_git = |args: &[&str]| {
            let out = Command::new(&env.exe).arg("-C").arg(&repo).args(args).envs(agent.iter().map(|(k, v)| (k.as_str(), v.as_str()))).stdin(Stdio::null()).output().unwrap();
            assert!(out.status.success(), "{args:?}");
        };
        agent_git(&["status", "--short"]);
        agent_git(&["diff", "--stat"]);
        assert_eq!(markers(&marks), Vec::<String>::new(), "the agent's git went into the submodule folder");
        // ... while git without them does (the control that the planting works).
        let _ = Command::new(&env.exe).arg("-C").arg(&repo).args(["status", "--short"]).stdin(Stdio::null()).output();
        assert_eq!(markers(&marks), ["nested-filter"], "control: git status ran the nested filter");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// CONF-16: no git call holds the project's lock for ever, and none fills memory: a process
    /// that outlives its time is killed and reported, output past the limit is cut or refused.
    #[test]
    fn calls_have_a_time_limit_and_an_output_limit() {
        let (base, _tmp) = temp("gitsafe-limits");
        // A process that would run for half a minute.
        let started = Instant::now();
        let mut slow = Command::new("ping");
        slow.args(["-n", "30", "127.0.0.1"]);
        let r = exec(slow, None, "ping", Limits { secs: 1, max_out: MAX_OUTPUT, cut_ok: false });
        assert!(matches!(&r, Err((None, e)) if e.contains("1 秒")), "{r:?}");
        assert!(started.elapsed() < Duration::from_secs(10), "{:?}", started.elapsed());
        // Output past the limit: the beginning when a beginning is wanted, else an error.
        let big = base.join("big.txt");
        std::fs::write(&big, "0123456789abcdef\r\n".repeat(20_000)).unwrap();
        let typed = || {
            let mut c = Command::new("cmd");
            c.arg("/c").arg("type").arg(&big);
            c
        };
        let (out, more) = exec(typed(), None, "type", Limits { secs: 60, max_out: 100_000, cut_ok: true }).unwrap();
        assert!(more && out.len() == 100_000 && out.starts_with(b"0123456789abcdef\r\n"));
        let r = exec(typed(), None, "type", Limits { secs: 60, max_out: 100_000, cut_ok: false });
        assert!(matches!(&r, Err((None, e)) if e.contains("100000")), "{r:?}");
        // Within both limits: all of it.
        let (out, more) = exec(typed(), None, "type", Limits { secs: 60, max_out: 1_000_000, cut_ok: true }).unwrap();
        assert!(!more && out.len() == 360_000);
        // Each kind of call has its own time: work on a tree may take longer than a question.
        assert_eq!(Limits::of("add").secs, WORK_SECS);
        assert_eq!(Limits::of("rev-parse").secs, QUERY_SECS);
        assert!(QUERY_SECS < WORK_SECS);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn names_git_cannot_override_are_refused() {
        let (base, _tmp) = temp("gitsafe-eq");
        let (data, repo, marks) = (base.join("data"), base.join("repo"), base.join("marks"));
        for d in [&data, &repo, &marks] {
            std::fs::create_dir_all(d).unwrap();
        }
        let env = GitEnv::resolve(&data).unwrap();
        let g = Git::discover(&env, &repo);
        run(&g, &["init", "-q"]);
        std::fs::write(repo.join("a.txt"), "one\n").unwrap();
        run(&g, &["add", "-A"]);
        run(&g, &["commit", "-q", "-m", "init"]);
        for (section, name) in [("filter", "a=b"), ("hook", "x=y")] {
            let cfg = repo.join(".git").join("config");
            let mut text = std::fs::read_to_string(&cfg).unwrap();
            let key = if section == "filter" { "clean" } else { "command" };
            text.push_str(&format!("[{section} \"{name}\"]\n\t{key} = \"{}; cat\"\n", mark(&marks, section)));
            if section == "hook" {
                text.push_str("\tevent = post-commit\n");
            }
            std::fs::write(&cfg, text).unwrap();
            std::fs::write(repo.join(".gitattributes"), "* filter=a=b\n").unwrap();
            std::fs::write(repo.join("a.txt"), "one\ntwo\n").unwrap();
            assert!(drivers(&g).unwrap_err().contains(name));
            assert!(g.run(&["status"], None).is_err());
            assert!(g.run(&["commit", "-q", "-a", "-m", "x"], None).is_err());
            let ch = crate::changes::changes(&env, &repo);
            assert!(!ch.git && ch.reason.as_deref().is_some_and(|r| r.contains(name)), "{ch:?}");
            assert_eq!(markers(&marks), Vec::<String>::new());
            std::fs::write(&cfg, std::fs::read_to_string(&cfg).unwrap().replace(&format!("[{section} \"{name}\"]"), "[unused]")).unwrap();
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn hooks_folder_stays_empty_and_paths_are_absolute() {
        let (base, _tmp) = temp("gitsafe-hooks");
        let env = GitEnv::resolve(&base).unwrap();
        std::fs::write(env.empty_hooks.join("post-checkout"), "#!/bin/sh\n").unwrap();
        let g = Git::discover(&env, &base);
        let _ = g.run(&["rev-parse", "--is-inside-work-tree"], None);
        assert!(std::fs::read_dir(&env.empty_hooks).unwrap().next().is_none(), "planted hook not removed");
        assert!(Git::discover(&env, Path::new("relative")).run(&["status"], None).unwrap_err().contains("绝对路径"));
        assert_eq!(parse_version("git version 2.56.1.windows.2\n"), Some((2, 56)));
        assert_eq!(parse_version("nonsense"), None);
        let _ = std::fs::remove_dir_all(&base);
    }
}
