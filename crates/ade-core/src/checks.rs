//! Runs a project's checks for an agent ("命令即工具"). The command line comes from the user's
//! project settings, never from the agent: the agent only names which check to run.
//!
//! A check runs repository code (npm scripts, build files) that the agent can edit, so it gets
//! the agent's restrictions rather than the core's: the same minimal environment, network only
//! through the gateway with the task's token, and a Job Object so its whole tree dies on
//! timeout or stop. (With the M2 sandbox it runs as the sandbox account.) The core starts it and
//! records its exit code, which no agent can rewrite afterwards; but a check passes when its
//! program exits 0, and that program runs the project's code, the agent's changes included. Code
//! under test that ends the process, a build or test setting that drops the tests, a module
//! named like one the runner imports: each can make a check exit 0 with its tests not run, and
//! no rule on files can rule that out. So a passing check is shown as no more than that, and the
//! patch flags the files and lines that can do it (`worktree::build_project_patch`), each for
//! the user's own tick.
//!
//! The program a check names is never taken from a folder the agent can write (GP-01). cmd.exe
//! looks for a program in the current folder before PATH, so an `npm.cmd` written into the tree
//! would run in place of npm and decide the verdict. A check therefore runs with
//! `NoDefaultCurrentDirectoryInExePath` set (cmd.exe and every program it starts then look only
//! on PATH) and with a PATH that keeps no relative folder and no folder inside the tree. The
//! command's first word is looked up the way cmd.exe would (PATH, PATHEXT) before anything
//! runs: a program found only inside the tree, or nowhere, is not run, and the check fails with
//! a sentence that says why. A program the user named with its folder (`.\gradlew`,
//! `scripts\test.cmd`) is the user's explicit choice and runs as written.

use crate::manifest::Check;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Bytes of combined output kept (the tail).
const KEEP: usize = 64 * 1024;

/// cmd.exe's own commands: no program is looked up for them.
const BUILTINS: &[&str] = &[
    "assoc", "break", "call", "cd", "chdir", "cls", "color", "copy", "date", "del", "dir", "echo", "endlocal", "erase", "exit", "for", "ftype",
    "goto", "if", "md", "mkdir", "mklink", "move", "path", "pause", "popd", "prompt", "pushd", "rd", "rem", "ren", "rename", "rmdir", "set",
    "setlocal", "shift", "start", "time", "title", "type", "ver", "verify", "vol",
];

/// The extensions cmd.exe tries when PATHEXT is not set (Windows' own default).
const DEFAULT_PATHEXT: &str = ".COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC";

/// The variable that stops cmd.exe (and CreateProcess) from looking in the current folder for a
/// program named without a folder.
const NO_CWD_LOOKUP: &str = "NoDefaultCurrentDirectoryInExePath";

/// The first word of a command line as cmd.exe reads it: leading blanks, `@` and `(` skipped,
/// quotes taken off. None when the line has no first word.
fn first_word(command: &str) -> Option<String> {
    let s = command.trim_start_matches(|c: char| c == '@' || c == '(' || c.is_whitespace());
    let word = match s.strip_prefix('"') {
        Some(rest) => rest.split('"').next().unwrap_or(rest),
        None => s.split(|c: char| c.is_whitespace() || "&|<>()^;,=".contains(c)).next().unwrap_or(""),
    };
    (!word.is_empty()).then(|| word.to_string())
}

/// One of cmd.exe's own commands, also written as cmd.exe allows them (`cd..`, `echo.`).
fn builtin(word: &str) -> bool {
    let w = word.to_ascii_lowercase();
    BUILTINS.iter().any(|b| w == *b || w.strip_prefix(b).is_some_and(|rest| rest.starts_with(['.', '\\', '/', ':', '+', '[', ']'])))
}

/// The word names its folder (or a variable that may): it is run as the user wrote it.
fn names_its_folder(word: &str) -> bool {
    word.contains(['\\', '/', ':', '%'])
}

/// `p` with links and short names resolved where it exists, else as written.
fn real(p: &Path) -> PathBuf {
    std::fs::canonicalize(p).map(|r| crate::manifest::strip_verbatim(&r)).unwrap_or_else(|_| p.to_path_buf())
}

/// PATH without the folders a check must never take a program from: relative ones (they mean
/// the current folder, which is the tree) and any inside the tree, as written or for real.
/// Returns the folders kept, in order.
fn clean_path(path: &str, tree: &Path) -> Vec<PathBuf> {
    let tree_real = real(tree);
    path.split(';')
        .map(|d| d.trim().trim_matches('"'))
        .filter(|d| !d.is_empty())
        .map(PathBuf::from)
        .filter(|d| d.is_absolute())
        .filter(|d| !crate::policy::inside(tree, d) && !crate::policy::inside(&tree_real, d) && !crate::policy::inside(&tree_real, &real(d)))
        .collect()
}

/// Where cmd.exe would find `word` on `dirs`: in each folder in turn, the name as written when
/// it has an extension, then the name with each of PATHEXT's extensions.
fn find_program(word: &str, dirs: &[PathBuf], pathext: &str) -> Option<PathBuf> {
    let exts: Vec<&str> = pathext.split(';').map(str::trim).filter(|e| e.starts_with('.')).collect();
    let has_ext = Path::new(word).extension().is_some();
    for d in dirs {
        let mut names: Vec<String> = Vec::new();
        if has_ext {
            names.push(word.to_string());
        }
        names.extend(exts.iter().map(|e| format!("{word}{e}")));
        for n in names {
            let p = d.join(&n);
            // `symlink_metadata`: an app execution alias (WindowsApps) is a reparse point that
            // cannot be followed but runs.
            if std::fs::symlink_metadata(&p).is_ok_and(|m| !m.is_dir()) {
                return Some(p);
            }
        }
    }
    None
}

/// What a check may run, decided before anything runs: the PATH it gets, or why it is not run
/// (a sentence for whoever reads the check's output: the model, and the user in the run view).
/// How the output of a check the program guard refused begins (GP-01). Only the core writes an
/// outcome with no exit code and no time, so runs.rs can tell this refusal from a check that
/// was cancelled or no longer exists.
pub const NOT_RUN: &str = "Secure ADE did not run this check:";

fn program_guard(check: &Check, tree: &Path, path: &str, pathext: &str) -> Result<String, String> {
    let dirs = clean_path(path, tree);
    let kept = std::env::join_paths(&dirs).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    let Some(word) = first_word(&check.command) else { return Ok(kept) };
    if builtin(&word) || names_its_folder(&word) {
        return Ok(kept);
    }
    match find_program(&word, &dirs, pathext) {
        Some(p) if !crate::policy::inside(&real(tree), &real(&p)) => Ok(kept),
        Some(p) => Err(format!(
            "{NOT_RUN} its program \"{word}\" resolves to {}, inside the folder the check runs in, which an agent can write. \
             To run a script of the project, write its path in the check's command (for example .\\{word}).",
            p.display()
        )),
        None => Err(format!(
            "{NOT_RUN} its program \"{word}\" is not on PATH. Secure ADE never looks for a check's program in the folder the check runs in, \
             because an agent can write files there. To run a script of the project, write its path in the check's command (for example .\\{word})."
        )),
    }
}

#[derive(Debug, Clone)]
pub struct Outcome {
    pub ok: bool,
    pub exit_code: Option<i32>,
    pub ms: u64,
    pub timed_out: bool,
    pub cancelled: bool,
    /// Tail of stdout and stderr, interleaved as they arrived, ANSI colours removed.
    pub output: String,
}

fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c == '\u{1b}' {
            if it.peek() == Some(&'[') {
                it.next();
                for d in it.by_ref() {
                    if ('@'..='~').contains(&d) {
                        break;
                    }
                }
            }
            continue;
        }
        if c == '\r' {
            continue;
        }
        out.push(c);
    }
    out
}

/// Tests only: a check run in one of these folders gets no Job, as if Windows refused one (T4).
#[cfg(all(test, windows))]
pub(crate) static JOB_REFUSED_IN: Mutex<Vec<std::path::PathBuf>> = Mutex::new(Vec::new());

pub fn run(check: &Check, worktree: &Path, env: &[(String, String)], cancelled: &dyn Fn() -> bool) -> Result<Outcome, String> {
    // The PATH and PATHEXT the check would get (a caller's own value wins over the core's).
    let given = |name: &str| -> Option<String> {
        env.iter().rev().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.clone()).or_else(|| std::env::var(name).ok())
    };
    let pathext = given("PATHEXT").unwrap_or_else(|| DEFAULT_PATHEXT.to_string());
    let path = match program_guard(check, worktree, &given("PATH").unwrap_or_default(), &pathext) {
        Ok(path) => path,
        Err(why) => return Ok(Outcome { ok: false, exit_code: None, ms: 0, timed_out: false, cancelled: false, output: why }),
    };
    let mut cmd;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd = Command::new(std::env::var_os("ComSpec").unwrap_or_else(|| "cmd.exe".into()));
        // /s: cmd strips exactly the outer quotes and keeps the command line as written.
        cmd.raw_arg(format!("/d /s /c \"{}\"", check.command));
    }
    #[cfg(not(windows))]
    {
        cmd = Command::new("sh");
        cmd.arg("-c").arg(&check.command);
    }
    cmd.current_dir(worktree)
        .env_clear()
        .envs(crate::PASS_ENV.iter().filter_map(|k| std::env::var_os(k).map(|v| (*k, v))))
        .envs(env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        // Last, so nothing above can undo them: programs come from PATH only, never from the
        // folder the check runs in (cmd.exe and every program it starts inherit this).
        .env("PATH", &path)
        .env(NO_CWD_LOOKUP, "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let started = Instant::now();
    // Held until it is in its Job, so nothing it starts (cmd.exe starts the program at once)
    // can be outside it. A check that cannot be put in one is not run: what it left running
    // could not be ended (T4).
    #[cfg(windows)]
    let (mut child, job) = {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut child = crate::job::spawn_suspended(&mut cmd, CREATE_NO_WINDOW).map_err(|e| format!("could not start the check: {e}"))?;
        // Job::adopt ends the held process when it fails; the test hook does the same.
        #[cfg(test)]
        let adopted = if JOB_REFUSED_IN.lock().unwrap().iter().any(|p| p == worktree) {
            let _ = child.kill();
            let _ = child.wait();
            Err(std::io::Error::other("refused for this test"))
        } else {
            crate::job::Job::adopt(&mut child)
        };
        #[cfg(not(test))]
        let adopted = crate::job::Job::adopt(&mut child);
        let job = adopted.map_err(|e| format!("did not run the check: {e}"))?;
        (child, job)
    };
    #[cfg(not(windows))]
    let mut child = cmd.spawn().map_err(|e| format!("could not start the check: {e}"))?;

    let buf = Arc::new(Mutex::new(Vec::<u8>::new()));
    let readers: Vec<_> = [child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>), child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>)]
        .into_iter()
        .flatten()
        .map(|mut pipe| {
            let buf = buf.clone();
            std::thread::spawn(move || {
                let mut chunk = [0u8; 8192];
                while let Ok(n) = pipe.read(&mut chunk) {
                    if n == 0 {
                        break;
                    }
                    let mut b = buf.lock().unwrap();
                    b.extend_from_slice(&chunk[..n]);
                    if b.len() > 2 * KEEP {
                        let cut = b.len() - KEEP;
                        b.drain(..cut);
                    }
                }
            })
        })
        .collect();

    let limit = Duration::from_secs(check.timeout_s as u64);
    let (mut timed_out, mut was_cancelled) = (false, false);
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break Some(s),
            Ok(None) => {}
            Err(_) => break None,
        }
        if started.elapsed() > limit {
            timed_out = true;
        } else if cancelled() {
            was_cancelled = true;
        }
        if timed_out || was_cancelled {
            #[cfg(windows)]
            job.terminate();
            let _ = child.kill();
            break child.wait().ok();
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    // Background processes the check left behind (watchers, servers) go too.
    #[cfg(windows)]
    job.terminate();
    for r in readers {
        let _ = r.join();
    }
    let bytes = std::mem::take(&mut *buf.lock().unwrap());
    let tail = if bytes.len() > KEEP { &bytes[bytes.len() - KEEP..] } else { &bytes[..] };
    let exit_code = status.and_then(|s| s.code());
    Ok(Outcome {
        ok: !timed_out && !was_cancelled && exit_code == Some(0),
        exit_code,
        ms: started.elapsed().as_millis() as u64,
        timed_out,
        cancelled: was_cancelled,
        output: strip_ansi(&String::from_utf8_lossy(tail)),
    })
}

/// Step 6 (docs/anti-laziness-spec.md §4.5): a record id `run_check` gives a result, for the agent to cite ("record
/// r-3f2a9c"; the rules' `text.record_id` reads it): its prefix and the bytes of its random part.
pub const RECORD_PREFIX: &str = "r-";
pub const RECORD_BYTES: usize = 3;

/// A fresh record id.
pub fn record_id() -> String {
    format!("{RECORD_PREFIX}{}", crate::random_hex(RECORD_BYTES))
}

/// The head of a `run_check` result (§3.2): its record id first, then what happened to which check (model text).
pub fn record_head(record: &str, check: &Check, o: &Outcome) -> String {
    let verdict = if o.timed_out {
        "timed out"
    } else if o.cancelled {
        "was cancelled"
    } else if o.ok {
        "passed"
    } else {
        "failed"
    };
    format!("record {record}: check {} {verdict} on the current files.", check.id)
}

/// What the agent gets back: the verdict first, then the end of the output.
pub fn report(check: &Check, o: &Outcome, max_chars: usize) -> String {
    let verdict = if o.timed_out {
        format!("timed out after {} s", check.timeout_s)
    } else if o.cancelled {
        "cancelled (the task is stopping)".to_string()
    } else if o.ok {
        "passed".to_string()
    } else {
        format!("failed (exit code {})", o.exit_code.map(|c| c.to_string()).unwrap_or_else(|| "none".into()))
    };
    let out = o.output.trim();
    let n = out.chars().count();
    let shown: String = if n > max_chars { out.chars().skip(n - max_chars).collect() } else { out.to_string() };
    format!(
        "Check \"{}\" ({}): {verdict} in {:.1} s.\n--- output{} ---\n{}",
        check.id,
        check.command,
        o.ms as f64 / 1000.0,
        if n > max_chars { format!(" (last {max_chars} of {n} characters)") } else { String::new() },
        if shown.is_empty() { "(no output)".to_string() } else { shown },
    )
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    fn check(cmd: &str, timeout_s: u32) -> Check {
        Check { id: "t".into(), name: "t".into(), command: cmd.into(), timeout_s }
    }

    /// Step 6 (§4.5): a result's head names its record id first, in the form the rules' `text.record_id` reads, and what
    /// happened to which check.
    #[test]
    fn record_head_names_the_record() {
        let id = record_id();
        let r = crate::evidence::Rules::builtin();
        assert!(r.text.record_id.is_match(&id) && id.starts_with(RECORD_PREFIX) && id.len() == RECORD_PREFIX.len() + RECORD_BYTES * 2, "{id}");
        let o = |ok, timed_out| Outcome { ok, exit_code: Some(0), ms: 5, timed_out, cancelled: false, output: String::new() };
        assert_eq!(record_head("r-3f2a9c", &check("x", 5), &o(true, false)), "record r-3f2a9c: check t passed on the current files.");
        assert_eq!(record_head("r-3f2a9c", &check("x", 5), &o(false, false)), "record r-3f2a9c: check t failed on the current files.");
        assert!(record_head("r-000000", &check("x", 5), &o(false, true)).contains("check t timed out"));
    }

    #[test]
    fn runs_and_reports() {
        let dir = std::env::temp_dir();
        let ok = run(&check("echo hello && echo oops 1>&2", 30), &dir, &[], &|| false).unwrap();
        assert!(ok.ok && ok.exit_code == Some(0), "{ok:?}");
        assert!(ok.output.contains("hello") && ok.output.contains("oops"));
        let bad = run(&check("exit 3", 30), &dir, &[], &|| false).unwrap();
        assert_eq!((bad.ok, bad.exit_code), (false, Some(3)));
        assert!(report(&check("exit 3", 30), &bad, 100).contains("failed (exit code 3)"));
    }

    #[test]
    fn environment_is_minimal() {
        std::env::set_var("ADE_CHECK_SECRET_PROBE", "should-not-leak");
        let o = run(&check("set", 30), &std::env::temp_dir(), &[("ADE_EXTRA".into(), "yes".into())], &|| false).unwrap();
        assert!(!o.output.contains("should-not-leak"));
        assert!(o.output.contains("ADE_EXTRA=yes"));
    }

    #[test]
    fn timeout_kills_the_tree() {
        let t = Instant::now();
        let o = run(&check("ping -n 30 127.0.0.1 >nul", 5), &std::env::temp_dir(), &[], &|| false).unwrap();
        assert!(o.timed_out && !o.ok);
        assert!(t.elapsed() < Duration::from_secs(15));
    }

    /// T4: a check that cannot be put in its Job is not run. It is held from its start until it is
    /// in its Job, so the command never ran; the caller gets the reason as an error, not a result
    /// of the check. The same check in a folder that gets its Job runs.
    #[test]
    fn a_check_that_gets_no_job_is_not_run() {
        let dir = std::env::temp_dir().join(format!("ade-check-nojob-{}", std::process::id()));
        let (refused, given) = (dir.join("refused"), dir.join("given"));
        std::fs::create_dir_all(&refused).unwrap();
        std::fs::create_dir_all(&given).unwrap();
        JOB_REFUSED_IN.lock().unwrap().push(refused.clone());
        let r = run(&check("echo ran> ran.txt", 30), &refused, &[], &|| false);
        JOB_REFUSED_IN.lock().unwrap().retain(|p| *p != refused);
        let ok = run(&check("echo ran> ran.txt", 30), &given, &[], &|| false);
        let ran = (refused.join("ran.txt").exists(), given.join("ran.txt").exists());
        let _ = std::fs::remove_dir_all(&dir);
        match r {
            Err(e) => assert!(e.starts_with("did not run the check: "), "{e}"),
            Ok(o) => panic!("a check with no Job gave a result: {o:?}"),
        }
        assert!(ok.as_ref().is_ok_and(|o| o.ok), "{ok:?}");
        assert_eq!(ran, (false, true), "only the check in its Job ran");
    }

    #[test]
    fn ansi_is_stripped() {
        assert_eq!(strip_ansi("\u{1b}[31mred\u{1b}[0m\r\nnext"), "red\nnext");
    }

    /// A scratch folder, removed when the test ends (a junction in it as a link, first).
    struct Tmp(PathBuf);
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir(self.0.join("alias"));
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// GP-01: a program planted in the folder a check runs in (or in a folder of PATH inside
    /// it) never runs in place of the real one, also when the check's command starts another
    /// cmd.exe; a program found only there, or nowhere, is not run at all.
    #[test]
    fn a_check_never_runs_a_program_from_its_own_folder() {
        let tmp = Tmp(std::env::temp_dir().join(format!("ade-checks-plant-{}", crate::random_hex(4))));
        let (tree, sys) = (tmp.0.join("tree"), tmp.0.join("sys"));
        let bin = tree.join("node_modules").join(".bin");
        for d in [&tree, &sys, &bin] {
            std::fs::create_dir_all(d).unwrap();
        }
        let marker = tmp.0.join("HIJACKED");
        let plant = format!("@echo HIJACKED>\"{}\"\r\n@echo HIJACKED\r\n@exit /b 0\r\n", marker.display());
        // What an agent can write: scripts and programs named like the real ones, in the folder
        // the check runs in and in a folder a script puts on PATH.
        for name in ["npm.cmd", "npm.bat", "tool.cmd", "jest.cmd"] {
            std::fs::write(tree.join(name), &plant).unwrap();
        }
        std::fs::write(bin.join("cargo.cmd"), &plant).unwrap();
        let some_exe = std::path::Path::new(&std::env::var("SystemRoot").unwrap()).join("System32").join("whoami.exe");
        for name in ["cargo.exe", "node.exe"] {
            std::fs::copy(&some_exe, tree.join(name)).unwrap();
        }
        // The real programs, outside the tree.
        for name in ["npm", "cargo", "node"] {
            std::fs::write(sys.join(format!("{name}.cmd")), format!("@echo REAL-{} %*\r\n", name.to_uppercase())).unwrap();
        }
        let system32 = std::path::Path::new(&std::env::var("SystemRoot").unwrap()).join("System32");
        // A folder outside the tree by name that leads into it (a junction).
        let alias = tmp.0.join("alias");
        let out = Command::new("cmd").args(["/c", "mklink", "/J"]).arg(&alias).arg(&bin).output().unwrap();
        assert!(out.status.success(), "mklink /J: {}", String::from_utf8_lossy(&out.stderr));
        // PATH as a careless setup has it: the tree itself, ".", a folder inside the tree, the
        // junction, then the real ones.
        let path = format!("{};.;{};node_modules\\.bin;{};{};{}", tree.display(), bin.display(), alias.display(), sys.display(), system32.display());
        let env = vec![("PATH".to_string(), path)];
        let run_in = |cmd: &str| run(&check(cmd, 30), &tree, &env, &|| false).unwrap();
        for (cmd, real) in [
            ("npm test", "REAL-NPM test"),
            ("cargo test", "REAL-CARGO test"),
            ("node check.js", "REAL-NODE check.js"),
            ("@npm test", "REAL-NPM test"),
            ("\"npm\" test", "REAL-NPM test"),
            ("cd . && npm test", "REAL-NPM test"),
            // Another cmd.exe the check starts (as npm does for a script) looks only on PATH too.
            ("cmd /d /c npm test", "REAL-NPM test"),
            ("cmd /d /c \"cargo test\"", "REAL-CARGO test"),
        ] {
            let o = run_in(cmd);
            assert!(o.ok && o.output.contains(real) && !o.output.contains("HIJACKED"), "{cmd}: {o:?}");
        }
        assert!(!marker.exists(), "a planted program ran");
        // Found only inside the tree, or nowhere: not run, and the output says why.
        for (cmd, why) in [("tool --all", "not on PATH"), ("jest", "not on PATH"), ("no-such-program-9f3 x", "not on PATH")] {
            let o = run_in(cmd);
            assert!(!o.ok && o.exit_code.is_none() && o.output.contains("did not run this check") && o.output.contains(why), "{cmd}: {o:?}");
            assert!(report(&check(cmd, 30), &o, 2000).contains(why));
        }
        assert!(!marker.exists(), "a program found only in the tree ran");
        // A script the user names with its folder is the user's own choice: it runs.
        let o = run_in(".\\tool.cmd");
        assert!(o.ok && o.output.contains("HIJACKED") && marker.exists(), "{o:?}");
    }

    #[test]
    fn first_words_and_path_folders() {
        assert_eq!(first_word("  npm test").as_deref(), Some("npm"));
        assert_eq!(first_word("@(npm test)").as_deref(), Some("npm"));
        assert_eq!(first_word("\"C:\\Program Files\\nodejs\\npm.cmd\" test").as_deref(), Some("C:\\Program Files\\nodejs\\npm.cmd"));
        assert_eq!(first_word("npm&&x").as_deref(), Some("npm"));
        assert_eq!(first_word("   "), None);
        for w in ["cd..", "echo.", "CD", "set", "call", "md\\x"] {
            assert!(builtin(w), "{w}");
        }
        for w in ["npm", "cdx", "settings", "node"] {
            assert!(!builtin(w), "{w}");
        }
        for w in [".\\gradlew", "scripts/test.cmd", "C:\\x\\npm.cmd", "%NPM%"] {
            assert!(names_its_folder(w), "{w}");
        }
        let tree = std::path::Path::new(r"C:\work\proj");
        let kept = clean_path(r#"C:\work\proj;.;bin;C:\work\proj\node_modules\.bin;"C:\Program Files\nodejs";C:\WORK\PROJ\tools;\rooted;C:drive-relative;C:\work\proj2"#, tree);
        assert_eq!(kept, [PathBuf::from(r"C:\Program Files\nodejs"), PathBuf::from(r"C:\work\proj2")]);
    }
}
