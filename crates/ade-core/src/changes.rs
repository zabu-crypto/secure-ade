//! What the agent changed in its worktree (git status + diff), computed by the trusted core.
//!
//! The repository is agent-writable, so its git config is hostile input: every git call goes
//! through `gitsafe` (drivers blanked, hooks off, no external diff or textconv). Untracked files
//! are read without following symlinks. Only the worktree is shown (`--relative`), even when it
//! is a folder inside a larger repository: an agent reads its changes with view_changes, and
//! files outside its worktree are not its to read.

use crate::gitsafe::{self, Git, GitEnv};
use serde::Serialize;
use std::path::Path;

/// Most diff text one view holds.
pub(crate) const MAX_DIFF: usize = 512 * 1024;
const MAX_UNTRACKED_FILE: u64 = 64 * 1024;
/// Untracked files one view lists (each is a row the window draws). A folder nothing ignores
/// yet (node_modules before there is a .gitignore) can hold tens of thousands.
const MAX_UNTRACKED_ROWS: usize = 1000;
/// Most of git's list of untracked names that is read (some ten thousand names).
const MAX_UNTRACKED_LIST: usize = 1024 * 1024;
/// view_changes returns at most this many characters per call.
pub const VIEW_CHARS: usize = 30_000;

#[derive(Debug, Clone, Serialize)]
pub struct FileChange {
    pub path: String,
    /// "M", "A", "D", "R", "?" (untracked), "U" (conflict)
    pub status: String,
    pub additions: u32,
    pub deletions: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct Changes {
    pub git: bool,
    pub branch: Option<String>,
    pub files: Vec<FileChange>,
    pub diff: String,
    /// `diff` is not all of it: it was cut at `MAX_DIFF`, or files are listed without their text.
    pub truncated: bool,
    /// Untracked files that are not in `files`: at least this many (0: all are listed).
    pub more_untracked: u32,
    /// Why git was not run (no git, or a repository config the core refuses). None when the
    /// folder is simply not a repository.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

impl Changes {
    pub fn unavailable(reason: Option<String>) -> Changes {
        Changes { git: false, branch: None, files: vec![], diff: String::new(), truncated: false, more_untracked: 0, reason }
    }
}

pub fn changes(env: &GitEnv, wt: &Path) -> Changes {
    changes_in(env, wt, None)
}

/// `only`: a path inside the worktree (checked with `check_rel_path`); the changes are limited
/// to it. It is passed after `--` with literal pathspecs, so it is never an option or magic.
pub fn changes_in(env: &GitEnv, wt: &Path, only: Option<&str>) -> Changes {
    let found = Git::discover(env, wt);
    // Refused config (a driver name git cannot override) is reported, not silently empty.
    if let Err(e) = gitsafe::drivers(&found) {
        return Changes::unavailable(Some(format!("没有运行 git：{e}")));
    }
    let Some((top, git_dir)) = locate(&found) else { return Changes::unavailable(None) };
    if !crate::policy::inside(&real(&top), &real(wt)) {
        return Changes::unavailable(Some(format!("没有运行 git：仓库的工作区设在别处（core.worktree = {}）", top.display())));
    }
    // Discovered once, then both named: a `.git` file or core.worktree rewritten meanwhile
    // cannot move the calls below to another repository or work tree.
    let g = Git { env, git_dir: Some(&git_dir), work_tree: Some(&top), index: None, dir: Some(wt), magic: false };
    let run = |args: &[&str]| g.run(args, None).ok().map(|b| String::from_utf8_lossy(&b).into_owned());
    let has_head = g.ok(&["rev-parse", "--verify", "-q", "HEAD"]);
    let branch = run(&["rev-parse", "--abbrev-ref", "HEAD"]).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let args = |extra: &[&'static str]| -> Vec<&str> {
        // Fixed prefixes: the file names of the text are read back by the window.
        let mut a = vec!["diff", "--relative", "-M", "--no-color", "--src-prefix=a/", "--dst-prefix=b/"];
        a.extend_from_slice(extra);
        if has_head {
            a.push("HEAD");
        }
        if let Some(p) = only {
            a.extend(["--", p]);
        }
        a
    };
    let diff = |extra: &[&'static str]| -> String { run(&args(extra)).unwrap_or_default() };

    let mut files = parse_files(&diff(&["--numstat", "-z"]), &diff(&["--name-status", "-z"]));
    // Only what is shown is read: git is stopped once the view is full.
    let (bytes, cut) = g.run_capped(&args(&[]), None, MAX_DIFF).unwrap_or_default();
    let mut diff = String::from_utf8_lossy(&bytes).into_owned();
    let more_untracked = add_untracked(&g, wt, only, &mut files, &mut diff);

    // Full before the cut: files after that point are listed without their text.
    let full = diff.len() >= MAX_DIFF;
    let truncated = clip_diff(&mut diff) || cut || full;
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Changes { git: true, branch, files, diff, truncated, more_untracked, reason: None }
}

/// Untracked files (not ignored) shown as additions: listed by `g` (which runs in `wt`), read by
/// the core only when small text files whose real path is inside `wt`, never through a link.
///
/// The work is bounded, whatever the folder holds: at most `MAX_UNTRACKED_LIST` bytes of names
/// are read from git, at most `MAX_UNTRACKED_ROWS` files become rows, and once `diff` is full
/// (`MAX_DIFF`) no further file is opened: it is listed without its text. Returns how many
/// untracked files are not listed (at least; 0 when all are).
pub(crate) fn add_untracked(g: &Git, wt: &Path, only: Option<&str>, files: &mut Vec<FileChange>, diff: &mut String) -> u32 {
    let mut ls = vec!["ls-files", "--others", "--exclude-standard", "-z"];
    if let Some(p) = only {
        ls.extend(["--", p]);
    }
    let (list, cut) = g.run_capped(&ls, None, MAX_UNTRACKED_LIST).unwrap_or_default();
    let list = String::from_utf8_lossy(&list);
    let mut names: Vec<&str> = list.split('\0').filter(|s| !s.is_empty()).collect();
    if cut {
        // The last name may be half a name.
        names.pop();
    }
    let root = real(wt);
    let (mut rows, mut left) = (0usize, u32::from(cut));
    for rel in names {
        if rows >= MAX_UNTRACKED_ROWS {
            left = left.saturating_add(1);
            continue;
        }
        let p = wt.join(rel);
        let meta = match std::fs::symlink_metadata(&p) { Ok(m) => m, Err(_) => continue };
        rows += 1;
        if diff.len() >= MAX_DIFF {
            files.push(FileChange { path: rel.to_string(), status: "?".into(), additions: 0, deletions: 0 });
            continue;
        }
        let mut adds = 0u32;
        let mut body = String::new();
        if meta.file_type().is_symlink() {
            body.push_str("+[符号链接，未读取内容]\n");
        } else if !crate::policy::inside(&root, &real(&p)) {
            // git walks into folder junctions; the file really lies outside the worktree.
            body.push_str("+[路径经过链接，指向工作目录之外，未读取内容]\n");
        } else if meta.len() > MAX_UNTRACKED_FILE {
            body.push_str(&format!("+[文件较大（{} KB），未显示内容]\n", meta.len() / 1024));
        } else if let Ok(bytes) = std::fs::read(&p) {
            if bytes.contains(&0) {
                body.push_str("+[二进制文件]\n");
            } else {
                for l in String::from_utf8_lossy(&bytes).lines() {
                    body.push('+');
                    body.push_str(l);
                    body.push('\n');
                    adds += 1;
                }
            }
        }
        diff.push_str(&format!("diff --git a/{rel} b/{rel}\nnew file (untracked)\n--- /dev/null\n+++ b/{rel}\n@@ -0,0 +1,{adds} @@\n{body}"));
        files.push(FileChange { path: rel.to_string(), status: "?".into(), additions: adds, deletions: 0 });
    }
    left
}

/// The files of one diff, from its `--numstat -z` and `--name-status -z` output (-z: paths come
/// unquoted and renames as separate fields).
pub(crate) fn parse_files(numstat: &str, names: &str) -> Vec<FileChange> {
    let mut files: Vec<FileChange> = Vec::new();
    let mut it = numstat.split('\0');
    while let Some(rec) = it.next() {
        if rec.is_empty() {
            continue;
        }
        let mut f = rec.splitn(3, '\t');
        let (a, d, p) = (f.next().unwrap_or(""), f.next().unwrap_or(""), f.next().unwrap_or(""));
        // A rename: "<a>\t<d>\t" then the old and the new path.
        let path = if p.is_empty() { it.nth(1).unwrap_or("") } else { p };
        if !path.is_empty() {
            files.push(FileChange { path: path.to_string(), status: "M".into(), additions: a.parse().unwrap_or(0), deletions: d.parse().unwrap_or(0) });
        }
    }
    let mut it = names.split('\0');
    while let Some(st) = it.next() {
        let Some(letter) = st.chars().next() else { continue };
        let path = if matches!(letter, 'R' | 'C') { it.nth(1) } else { it.next() }.unwrap_or("");
        if let Some(f) = files.iter_mut().find(|f| f.path == path) {
            f.status = letter.to_string();
        }
    }
    files
}

/// Cuts a diff to MAX_DIFF bytes (at a character boundary); true when it did.
pub(crate) fn clip_diff(diff: &mut String) -> bool {
    if diff.len() <= MAX_DIFF {
        return false;
    }
    let mut cut = MAX_DIFF;
    while !diff.is_char_boundary(cut) { cut -= 1; }
    diff.truncate(cut);
    true
}

/// The work tree and git dir of the repository `g` finds, if its folder is inside the work tree.
fn locate(g: &Git) -> Option<(std::path::PathBuf, std::path::PathBuf)> {
    let out = g.run(&["rev-parse", "--is-inside-work-tree", "--show-toplevel", "--absolute-git-dir"], None).ok()?;
    let out = String::from_utf8(out).ok()?;
    let mut lines = out.lines();
    if lines.next()? != "true" {
        return None;
    }
    let (top, git_dir) = (lines.next()?, lines.next()?);
    Some((top.into(), git_dir.into()))
}

/// The path with links, short names and case resolved, for comparing two paths.
fn real(p: &Path) -> std::path::PathBuf {
    std::fs::canonicalize(p).map(|c| crate::manifest::strip_verbatim(&c)).unwrap_or_else(|_| p.to_path_buf())
}

/// A path an agent names inside the repository: relative, `/`-separated, at most 200
/// characters, no `.`/`..`/empty segments, no drive, UNC, `:` or control characters.
pub fn check_rel_path(p: &str) -> Result<(), String> {
    let ok = !p.is_empty()
        && p.chars().count() <= 200
        && !p.contains(['\\', ':'])
        && !p.chars().any(char::is_control)
        && p.split('/').all(|s| !s.is_empty() && s != "." && s != "..");
    if ok { Ok(()) } else { Err("must be a path inside the repository (relative, / separators, no .. or drive letter, at most 200 characters)".into()) }
}

/// The view_changes parameters `{path?, since?, offset?}`, checked.
#[derive(Debug, Clone, PartialEq)]
pub struct ViewParams {
    pub path: Option<String>,
    /// "base" or "stage"; only a pipeline stage has either.
    pub since: Option<&'static str>,
    pub offset: usize,
}

pub fn view_params(params: &serde_json::Value) -> Result<ViewParams, String> {
    use serde_json::Value;
    let offset = match &params["offset"] {
        Value::Null => 0,
        v => v.as_u64().ok_or("offset must be a whole number of characters, 0 or more")? as usize,
    };
    let since = match &params["since"] {
        Value::Null => None,
        v => match v.as_str() {
            Some("base") => Some("base"),
            Some("stage") => Some("stage"),
            _ => return Err("since must be \"base\" or \"stage\"".into()),
        },
    };
    let path = match &params["path"] {
        Value::Null => None,
        Value::String(s) => {
            // Lenient about the form models tend to send; strict about where it points.
            let p = s.trim().replace('\\', "/");
            let p = p.trim_start_matches("./").trim_end_matches('/');
            if p.is_empty() || p == "." {
                None
            } else {
                check_rel_path(p).map_err(|e| format!("path {e}"))?;
                Some(p.to_string())
            }
        }
        _ => return Err("path must be a string".into()),
    };
    Ok(ViewParams { path, since, offset })
}

/// The view_changes tool for a plain task: the changes of `wt` against HEAD, one page of at most
/// VIEW_CHARS characters. `since` (base/stage) only means something in a pipeline stage; a plain
/// task has neither, so it is accepted and ignored.
pub fn view_changes(env: Option<&GitEnv>, wt: &Path, params: &serde_json::Value) -> Result<String, String> {
    let p = view_params(params)?;
    let env = env.ok_or("Secure ADE cannot show changes: git is not installed on this computer.")?;
    let ch = changes_in(env, wt, p.path.as_deref());
    if !ch.git {
        return Err(match ch.reason {
            Some(_) => "Secure ADE did not run git in this repository: its git configuration could not be handled safely (the user sees the details in Secure ADE).",
            None => "This task's folder is not a git repository, so Secure ADE has no changes to show.",
        }
        .into());
    }
    Ok(page(&agent_view(&ch, p.path.as_deref()), p.offset, VIEW_CHARS))
}

/// What view_changes shows an agent, before paging: a summary, the file list, the diff.
pub fn agent_view(c: &Changes, only: Option<&str>) -> String {
    agent_view_vs(c, only, "HEAD")
}

/// `agent_view` for changes in the worktree compared with `against` (named for the agent).
pub fn agent_view_vs(c: &Changes, only: Option<&str>, against: &str) -> String {
    let scope = only.map(|p| format!(" under {p}")).unwrap_or_default();
    if c.files.is_empty() {
        return format!("No changes{scope} in the worktree compared with {against}.");
    }
    let (add, del) = c.files.iter().fold((0, 0), |(a, d), f| (a + f.additions, d + f.deletions));
    let n = c.files.len();
    let mut s = format!(
        "Changes{scope} in the worktree compared with {against}, computed by Secure ADE from git: {n} file{}, +{add} -{del} (status M modified, A added, D deleted, R renamed, ? untracked).\n",
        if n == 1 { "" } else { "s" }
    );
    for f in &c.files {
        s.push_str(&format!("{} {} (+{} -{})\n", f.status, f.path, f.additions, f.deletions));
    }
    if c.truncated {
        s.push_str(&format!("The diff below stops at {} KB; pass path to see one file or folder.\n", MAX_DIFF / 1024));
    }
    if c.more_untracked > 0 {
        s.push_str(&format!("At least {} more untracked files are not listed here; pass path to see one folder.\n", c.more_untracked));
    }
    s.push('\n');
    s.push_str(&c.diff);
    s
}

/// One page of `text` from character `offset`: at most `max` characters, then a line naming
/// the offset of the next page.
pub fn page(text: &str, offset: usize, max: usize) -> String {
    let total = text.chars().count();
    if offset > 0 && offset >= total {
        return format!("Nothing more to show: the changes are {total} characters long.");
    }
    let body: String = text.chars().skip(offset).take(max).collect();
    let end = offset + body.chars().count();
    if end < total {
        format!("{body}\n… {} more characters; call again with offset={end}", total - end)
    } else {
        body
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn setup(tag: &str) -> (PathBuf, GitEnv, PathBuf) {
        let base = std::env::temp_dir().join(format!("ade-changes-{tag}-{}", crate::random_hex(6)));
        let (data, dir) = (base.join("data"), base.join("repo"));
        std::fs::create_dir_all(&data).unwrap();
        std::fs::create_dir_all(&dir).unwrap();
        (base, GitEnv::resolve(&data).expect("git is required for this test"), dir)
    }

    fn git(env: &GitEnv, dir: &Path, args: &[&str]) {
        Git::discover(env, dir).run(args, None).unwrap_or_else(|e| panic!("git {args:?}: {e}"));
    }

    #[test]
    fn hostile_repo_config_does_not_run_programs() {
        let (base, env, dir) = setup("hostile");
        git(&env, &dir, &["init", "-q"]);
        std::fs::write(dir.join("a.txt"), "one\n").unwrap();
        git(&env, &dir, &["add", "a.txt"]);
        git(&env, &dir, &["commit", "-q", "-m", "init"]);
        // The agent plants an external diff driver, a textconv and a clean filter (F4: git diff
        // and git status run clean filters), an fsmonitor hook and hooks, each making a marker.
        let marker = base.join("PWNED");
        let evil = format!("echo x > '{}'", marker.display().to_string().replace('\\', "/"));
        let cfg = dir.join(".git").join("config");
        let mut text = std::fs::read_to_string(&cfg).unwrap();
        text.push_str(&format!(
            "[diff]\n\texternal = \"{evil}\"\n[core]\n\tfsmonitor = \"{evil}\"\n[diff \"evil\"]\n\ttextconv = \"{evil}; cat\"\n\
             [filter \"evil\"]\n\tclean = \"{evil}; cat\"\n\trequired = true\n[hook \"evil\"]\n\tcommand = \"{evil}\"\n\tevent = post-index-change\n"
        ));
        std::fs::write(&cfg, text).unwrap();
        std::fs::write(dir.join(".git").join("hooks").join("post-index-change"), format!("#!/bin/sh\n{evil}\n")).unwrap();
        std::fs::write(dir.join(".gitattributes"), "*.txt diff=evil filter=evil\n").unwrap();
        std::fs::write(dir.join("a.txt"), "one\ntwo\n").unwrap();
        std::fs::write(dir.join("new.md"), "hello\n").unwrap();

        let c = changes(&env, &dir);
        assert!(c.git && c.reason.is_none());
        assert!(!marker.exists(), "git ran a program from the repository's config");
        let a = c.files.iter().find(|f| f.path == "a.txt").expect("a.txt listed");
        assert_eq!((a.status.as_str(), a.additions, a.deletions), ("M", 1, 0));
        assert!(c.files.iter().any(|f| f.path == "new.md" && f.status == "?"));
        assert!(c.diff.contains("+two") && c.diff.contains("+hello"));
        // Limited to one path.
        let only = changes_in(&env, &dir, Some("new.md"));
        assert_eq!(only.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["new.md"]);
        assert!(!only.diff.contains("+two"));
        assert!(!marker.exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn renames_odd_names_and_the_worktree_boundary() {
        let (base, env, dir) = setup("names");
        git(&env, &dir, &["init", "-q"]);
        std::fs::create_dir_all(dir.join("proj")).unwrap();
        std::fs::write(dir.join("outside.txt"), "secret\n").unwrap();
        std::fs::write(dir.join("proj").join("old name.txt"), "a\nb\nc\nd\n").unwrap();
        git(&env, &dir, &["add", "-A"]);
        git(&env, &dir, &["commit", "-q", "-m", "init"]);
        std::fs::rename(dir.join("proj").join("old name.txt"), dir.join("proj").join("new name ü.txt")).unwrap();
        std::fs::write(dir.join("outside.txt"), "secret changed\n").unwrap();
        std::fs::write(dir.join("outside-new.txt"), "x\n").unwrap();
        git(&env, &dir, &["add", "-A"]);

        // The project is the subfolder: nothing outside it appears, paths are relative to it.
        let c = changes(&env, &dir.join("proj"));
        assert!(c.git);
        assert_eq!(c.files.len(), 1, "{:?}", c.files);
        assert_eq!((c.files[0].path.as_str(), c.files[0].status.as_str()), ("new name ü.txt", "R"));
        assert!(!c.diff.contains("secret") && !c.diff.contains("outside"));
        // The whole repository still sees both.
        let all = changes(&env, &dir);
        assert!(all.files.iter().any(|f| f.path == "outside.txt" && f.status == "M"), "{:?}", all.files);
        assert!(all.files.iter().any(|f| f.path == "proj/new name ü.txt" && f.status == "R"), "{:?}", all.files);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn core_worktree_cannot_widen_the_view() {
        let (base, env, dir) = setup("worktree");
        git(&env, &dir, &["init", "-q"]);
        std::fs::write(dir.join("a.txt"), "one\n").unwrap();
        git(&env, &dir, &["add", "-A"]);
        git(&env, &dir, &["commit", "-q", "-m", "init"]);
        let elsewhere = base.join("elsewhere");
        std::fs::create_dir_all(&elsewhere).unwrap();
        std::fs::write(elsewhere.join("a.txt"), "SECRET\n").unwrap();
        std::fs::write(elsewhere.join("b.txt"), "SECRET\n").unwrap();
        let cfg = dir.join(".git").join("config");
        let original = std::fs::read_to_string(&cfg).unwrap();
        for target in [&elsewhere, &base] {
            // The agent points the repository's work tree at another folder, or at a parent.
            let fwd = target.display().to_string().replace('\\', "/");
            std::fs::write(&cfg, format!("{original}[core]\n\tworktree = {fwd}\n")).unwrap();
            let c = changes(&env, &dir);
            let shown = format!("{c:?}");
            assert!(!shown.contains("SECRET") && !shown.contains("b.txt") && !shown.contains("elsewhere/"), "{shown}");
        }
        std::fs::write(&cfg, original).unwrap();
        assert!(changes(&env, &dir).git);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn view_changes_tool() {
        use serde_json::json;
        let (base, env, dir) = setup("view");
        let view = |p: serde_json::Value| view_changes(Some(&env), &dir, &p);
        assert!(view(json!({})).unwrap_err().contains("not a git repository"));
        assert!(view_changes(None, &dir, &json!({})).unwrap_err().contains("not installed"));
        git(&env, &dir, &["init", "-q"]);
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("src").join("a.rs"), "fn a() {}\n").unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        git(&env, &dir, &["add", "-A"]);
        git(&env, &dir, &["commit", "-q", "-m", "init"]);
        assert_eq!(view(json!({})).unwrap(), "No changes in the worktree compared with HEAD.");

        let big: String = (0..2000).map(|i| format!("line {i} of a long change\n")).collect();
        std::fs::write(dir.join("src").join("a.rs"), format!("fn a() {{}}\n{big}")).unwrap();
        std::fs::write(dir.join("b.txt"), "b\nB-CHANGED\n").unwrap();
        let first = view(json!({})).unwrap();
        assert!(first.starts_with("Changes in the worktree") && first.contains("M src/a.rs (+2000 -0)") && first.contains("M b.txt (+1 -0)"), "{first:.300}");
        // Pages of VIEW_CHARS characters that join up to the whole view.
        let (mut all, mut page_text) = (String::new(), first);
        loop {
            match page_text.rsplit_once("\n… ") {
                Some((body, tail)) => {
                    assert_eq!(body.chars().count(), VIEW_CHARS);
                    all.push_str(body);
                    let next: usize = tail.rsplit_once("offset=").unwrap().1.parse().unwrap();
                    assert_eq!(next, all.chars().count());
                    page_text = view(json!({ "offset": next })).unwrap();
                }
                None => {
                    all.push_str(&page_text);
                    break;
                }
            }
        }
        assert!(all.contains("+line 1999 of a long change") && all.contains("+B-CHANGED"));
        assert!(view(json!({ "offset": 10_000_000 })).unwrap().starts_with("Nothing more"));

        // One file or folder, in the forms models send; since is accepted for a plain task.
        for p in ["b.txt", "./b.txt", r".\b.txt", " b.txt "] {
            let v = view(json!({ "path": p })).unwrap();
            assert!(v.contains("+B-CHANGED") && !v.contains("src/a.rs"), "{p}: {v:.200}");
        }
        assert!(view(json!({ "path": "src/" })).unwrap().contains("M src/a.rs"));
        assert!(view(json!({ "since": "base", "path": "b.txt" })).unwrap().contains("+B-CHANGED"));
        // Literal: a glob is a file name, not a pattern.
        assert_eq!(view(json!({ "path": "*.txt" })).unwrap(), "No changes under *.txt in the worktree compared with HEAD.");
        for bad in [
            json!({ "path": "../x" }), json!({ "path": "C:/x" }), json!({ "path": r"C:\x" }), json!({ "path": "/etc" }), json!({ "path": ":(glob)**" }),
            json!({ "path": 5 }), json!({ "offset": -1 }), json!({ "offset": 1.5 }), json!({ "offset": "3" }), json!({ "since": "yesterday" }),
        ] {
            assert!(view(bad.clone()).is_err(), "{bad}");
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn untracked_files_behind_a_junction_are_not_read() {
        let (base, env, dir) = setup("junction");
        git(&env, &dir, &["init", "-q"]);
        let outside = base.join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.txt"), "SECRET\n").unwrap();
        std::fs::write(dir.join("mine.txt"), "MINE\n").unwrap();
        // A folder junction needs no privilege, so an agent's command can make one.
        let made = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"]).arg(dir.join("jn")).arg(&outside)
            .stdout(std::process::Stdio::null()).status().unwrap();
        assert!(made.success());
        let c = changes(&env, &dir);
        assert!(c.files.iter().any(|f| f.path == "jn/secret.txt"), "{:?}", c.files);
        assert!(c.diff.contains("+MINE") && !c.diff.contains("SECRET"), "{}", c.diff);
        std::fs::remove_dir(dir.join("jn")).unwrap(); // the junction only, not its target
        assert!(outside.join("secret.txt").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn not_a_repository() {
        let (base, env, dir) = setup("plain");
        let c = changes(&env, &dir);
        assert!(!c.git && c.reason.is_none() && c.files.is_empty());
        let _ = std::fs::remove_dir_all(&base);
    }

    /// GW-15, and P0-12's first step: the user's own diff settings do not change the names the
    /// view's text carries (`diff.noprefix` drops `a/` and `b/`, `diff.mnemonicPrefix` writes
    /// `c/` and `w/`), so the window can still tell which file a part belongs to.
    #[test]
    fn diff_settings_of_the_user_do_not_change_the_view() {
        let (base, env, dir) = setup("prefix");
        git(&env, &dir, &["init", "-q"]);
        std::fs::write(dir.join("a.txt"), "one\n").unwrap();
        git(&env, &dir, &["add", "a.txt"]);
        git(&env, &dir, &["commit", "-q", "-m", "init"]);
        std::fs::write(dir.join("a.txt"), "one\ntwo\n").unwrap();
        for (k, v) in [("diff.noprefix", "true"), ("diff.mnemonicPrefix", "true"), ("color.diff", "always")] {
            git(&env, &dir, &["config", k, v]);
            let c = changes(&env, &dir);
            assert!(c.diff.starts_with("diff --git a/a.txt b/a.txt\n") && c.diff.contains("\n--- a/a.txt\n+++ b/a.txt\n"), "{k}: {}", c.diff);
            assert!(!c.diff.contains('\u{1b}'), "{k}: colour codes in {}", c.diff);
            git(&env, &dir, &["config", "--unset", k]);
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    /// GW-14: what the view reads of untracked files is bounded whatever the folder holds: at
    /// most `MAX_UNTRACKED_ROWS` rows (the rest are counted), and once the text is full no
    /// further file is opened (it is listed without its text).
    #[test]
    fn untracked_files_are_read_within_limits() {
        let (base, env, dir) = setup("many");
        git(&env, &dir, &["init", "-q"]);
        std::fs::write(dir.join("a.txt"), "one\n").unwrap();
        git(&env, &dir, &["add", "a.txt"]);
        git(&env, &dir, &["commit", "-q", "-m", "init"]);
        // Large text files first (sorted first by name): together more than one view holds.
        let line = "x".repeat(99) + "\n";
        let big = line.repeat(600);
        for i in 0..12 {
            std::fs::create_dir_all(dir.join("a-big")).unwrap();
            std::fs::write(dir.join("a-big").join(format!("b{i:02}.txt")), &big).unwrap();
        }
        std::fs::create_dir_all(dir.join("gen")).unwrap();
        for i in 0..MAX_UNTRACKED_ROWS + 150 {
            std::fs::write(dir.join("gen").join(format!("f{i:05}.txt")), "small\n").unwrap();
        }
        let c = changes(&env, &dir);
        assert!(c.git && c.truncated);
        assert!(c.diff.len() <= MAX_DIFF, "{}", c.diff.len());
        let untracked: Vec<&FileChange> = c.files.iter().filter(|f| f.status == "?").collect();
        assert_eq!(untracked.len(), MAX_UNTRACKED_ROWS);
        assert_eq!(c.more_untracked as usize, 12 + 150);
        // The large files that did not fit are listed, without their text.
        let unread: Vec<&&FileChange> = untracked.iter().filter(|f| f.path.starts_with("a-big/") && f.additions == 0).collect();
        assert!(!unread.is_empty() && untracked.iter().filter(|f| f.path.starts_with("a-big/")).count() == 12, "{unread:?}");
        assert!(!c.diff.contains("gen/f00000.txt"), "a file after the full text was read");
        // The agent's view says so.
        let v = agent_view(&c, None);
        assert!(v.contains("stops at 512 KB") && v.contains(&format!("At least {} more untracked files", 12 + 150)), "{}", &v[..400.min(v.len())]);
        // One folder at a time shows what the whole view could not.
        let one = changes_in(&env, &dir, Some("gen"));
        assert_eq!((one.files.len(), one.more_untracked), (MAX_UNTRACKED_ROWS, 150));
        let _ = std::fs::remove_dir_all(&base);
    }
}

#[cfg(test)]
mod pure_tests {
    use super::*;

    #[test]
    fn view_pages_by_characters() {
        let text: String = "改".repeat(25) + &"x".repeat(10);
        let p1 = page(&text, 0, 20);
        assert!(p1.starts_with(&"改".repeat(20)) && p1.ends_with("15 more characters; call again with offset=20"));
        let p2 = page(&text, 20, 20);
        assert_eq!(p2, "改".repeat(5) + &"x".repeat(10));
        assert!(page(&text, 35, 20).starts_with("Nothing more"));
        assert_eq!(page("", 0, 20), "");
        assert_eq!(page("abc", 0, 3), "abc");
    }

    #[test]
    fn rel_paths() {
        for ok in ["src/a.rs", "a", "dir/sub", "名字/文件.txt", "-rf", "[ab].txt"] {
            assert!(check_rel_path(ok).is_ok(), "{ok}");
        }
        let long = "x".repeat(201);
        for bad in ["", "/etc/passwd", "../x", "a/../../x", r"..\x", r"C:\x", "C:x", "a:b", "a//b", "./a", "a/.", "a\nb", long.as_str()] {
            assert!(check_rel_path(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn agent_view_lists_files_then_diff() {
        let c = Changes {
            git: true, branch: None, truncated: true, more_untracked: 0, reason: None,
            files: vec![FileChange { path: "src/a.rs".into(), status: "M".into(), additions: 2, deletions: 1 }],
            diff: "diff --git a/src/a.rs b/src/a.rs\n".into(),
        };
        let v = agent_view(&c, None);
        assert!(v.contains(": 1 file, +2 -1") && v.contains("M src/a.rs (+2 -1)") && v.contains("stops at 512 KB") && v.ends_with("b/src/a.rs\n"));
        let empty = Changes::unavailable(None);
        assert_eq!(agent_view(&Changes { git: true, ..empty }, Some("src")), "No changes under src in the worktree compared with HEAD.");
    }
}
