//! A run's own git worktree (docs/pipeline-spec.md §7.2–7.6): where it may be made, the snapshot
//! that turns what a stage left into a checkpoint commit, the patch, and applying, keeping or
//! removing it. Callers hold the project's repository lock around each function.
//!
//! Every git call goes through `gitsafe` with the git dir and work tree named explicitly; the
//! tree's `.git` file is agent-writable and is never read after creation.
//!
//! Links are the other hazard. Git for Windows walks into folder junctions (`add -A` reads what
//! one points at), and `reset --hard` and `checkout` delete or write *through* a junction that
//! stands where a tracked path or one of its folders should be. So before git reads or writes a
//! tree, `walk` removes every link git would walk into (each one outside ignored folders) and
//! `clear_tracked` each link on the way to a tracked path. A link goes as a link, never followed,
//! and is reported as reverted: a checkpoint never holds a link a stage made. The ignore rules
//! are put back first, so that the walk and git agree on what is ignored.
//!
//! Refs are written with `--no-deref`: an agent's git can turn the tree's HEAD or a hidden ref
//! into a symbolic ref to a user branch, and `reset --hard`, `update-ref` or `update-ref -d`
//! would then move or delete that branch. So the tree is put to a checkpoint with
//! `read-tree -u --reset` through the private index, and HEAD is detached with `--no-deref`.
//!
//! A submodule entry (gitlink) is the third hazard: `add -A` asks whether a submodule is dirty by
//! running `git status` inside its folder, with that folder's own config, which none of
//! gitsafe's blanking reaches. The core checks no submodule out, so a submodule folder in a
//! run's tree is empty and stays empty (`clear_gitlinks`), and the private index marks the
//! entries skip-worktree, so git does not look at the folders at all (`load_index`).
//!
//! Records of other worktrees are never touched: the core deletes the record of a tree it made,
//! found by what the record says (`remove_admin`), and never runs `git worktree prune`.

use crate::changes::{self, Changes};
use crate::evidence::{self, Hit, Mode, Rules, ScanCtx};
use crate::gitsafe::{self, Git, GitEnv};
use crate::manifest::{self, strip_verbatim, Check, CommandFacts};
use crate::memory::{has_hidden, reveal_hidden};
use crate::pipeline::{self, FileStat, FlagKind, Intended, PatchFlag, PatchInfo, ReviewFile, Scan, Span, WorktreeInfo, MAX_PATCH_BYTES};
use crate::policy;
use crate::roles::{TEST_CONFIG_GLOBS, TEST_GLOBS};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// git 2.26: `add` and `checkout` take `--pathspec-from-file`.
pub const MIN_GIT: (u32, u32) = (2, 26);
/// Revert rounds before the core gives up on a tree (§7.4).
const PASSES: usize = 3;
/// Times a stage-end scan is tried. A delete or a checkout fails while another process still
/// holds a file (a process of the stage that is not quite gone, a virus scanner, an indexer);
/// the scan is computed from the tree and the previous checkpoint, so it can simply run again.
const SCAN_TRIES: u32 = 3;
/// The wait before the second try; the third waits twice as long.
const SCAN_RETRY_MS: u64 = 700;
/// A scan that failed after running this long is not tried again: it did not fail on a file
/// held for a moment, and another try would hold the project's lock as long again.
const SCAN_RETRY_WITHIN_SECS: u64 = 60;
/// Largest ignore file read to see whether a folder hides itself (`hides_itself`).
const MAX_OWN_IGNORE_BYTES: u64 = 4096;
/// Names Windows opens as devices whatever folder they are in, with any extension (`nul`,
/// `aux.txt`), as Microsoft's naming rules list them (the superscript digits included). Git
/// cannot index or delete a file of such a name.
const DEVICE_NAMES: &[&str] = &[
    "con", "prn", "aux", "nul", "conin$", "conout$", "com0", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9", "com¹",
    "com²", "com³", "lpt0", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9", "lpt¹", "lpt²", "lpt³",
];
const IGNORE_FILES: [&str; 2] = [".gitignore", ".gitattributes"];
const LOCKFILES: &[&str] = &["**/package-lock.json", "**/pnpm-lock.yaml", "**/yarn.lock", "**/Cargo.lock", "**/poetry.lock"];
/// The reason a patch gives a build or test configuration file (`manifest::BUILD_CONFIG_GLOBS`).
pub const BUILD_CONFIG_REASON: &str = "改变构建或测试方式的配置";
/// The reason a patch gives a Python file named like a module that a check may import from the
/// folder it runs in (`python_shadow`).
pub const PYTHON_SHADOW_REASON: &str = "和 Python 模块同名：检查可能运行它而不是那个模块";
/// Calls that end the process they run in, or put another program in its place, by language
/// (GP-01). A check passes when its program exits 0, so code under test that calls one can end
/// the check's run as a success whatever the tests say: `os._exit(0)` in the module under test
/// makes `python -m unittest` report nothing and exit 0, and so does `os.execv(...)`, whose new
/// program's exit code becomes the check's. An added line that calls one is flagged
/// (`FlagKind::ProcessExit`) and needs its own tick before Apply; in a test file, every entry but
/// `CAUGHT_IN_TESTS` (a new test module that calls `os._exit(0)` ends the suite before the
/// existing tests run, A4-4). An entry is matched where a name starts and, when it ends in a
/// name, where that name ends (`my_exit(` is not `_exit(`, `process.exitCode` is not
/// `process.exit`), on the line as `exit_text` reads it: hidden characters revealed, the blanks
/// around punctuation dropped (`sys.exit (0)`), JavaScript's `?.` read as `.`, and names written
/// as quoted text read as names (`process['exit']`, `require('process')`, `getattr(os,'_exit')`).
/// Write entries in that form (a test holds it). An entry that ends in a name is also found where
/// it is not called at once (`process.exit.call(process, 0)`, `raise(SystemExit)`). What the table
/// cannot see: a call through an alias or an import under another name, a name built at run time,
/// a call split over lines, and the names of other libraries (a runtime's own `_execv` family).
/// Bare `exit(` (C's, Python's builtin, Ruby's) is left out: too many methods of that name end
/// something else.
pub const PROCESS_EXIT_CALLS: &[(&str, &[&str])] = &[
    // `SystemExit` as a name wherever it stands: `raise SystemExit`, `raise(SystemExit)`, and the
    // `except SystemExit:` that catches it (one tick, for a line about ending the process).
    // `P_OVERLAY`: `os.spawnv(os.P_OVERLAY, ...)` puts the new program in the process's place.
    ("Python", &["os._exit(", "sys.exit(", "os.kill(os.getpid()", "SystemExit", "pytest.exit(", "P_OVERLAY"]),
    ("JavaScript and TypeScript", &["process.exit", "process.reallyExit", "process.kill(process.pid", "Deno.exit"]),
    ("Rust", &["std::process::exit(", "process::exit(", "libc::exit(", "libc::_exit("]),
    ("C#", &["Environment.Exit("]),
    ("Java and Kotlin", &["System.exit(", "Runtime.getRuntime().halt(", "Runtime.getRuntime().exit(", "exitProcess("]),
    ("Go", &["os.Exit(", "syscall.Exit(", "unix.Exit("]),
    // The exec family replaces the process with another program: C's, and Python's of the same
    // names (`os.execv(`, `nt.execv(`, `posix.execv(`); `_P_OVERLAY` is the C runtime's `P_OVERLAY`.
    (
        "C and C++, and Python's os module",
        &[
            "_exit(", "_Exit(", "quick_exit(", "ExitProcess(", "TerminateProcess(GetCurrentProcess()", "execv(", "execve(", "execl(", "execle(", "execlp(",
            "execlpe(", "execvp(", "execvpe(", "_P_OVERLAY",
        ],
    ),
    ("PowerShell", &["[Environment]::Exit(", "[System.Environment]::Exit("]),
];
/// Entries of `PROCESS_EXIT_CALLS` a test file may hold unflagged (A4-4): Python's test runners
/// catch the `SystemExit` that `sys.exit` raises and report it as an error (unittest at import and
/// in a test, checked with Python 3.14: a new test module that raises it fails the run, exit 1),
/// so it ends no run early, and tests of a command line are written with it
/// (`assertRaises(SystemExit)`). Every other entry ends the process where it is called, in a test
/// file as anywhere else.
pub const CAUGHT_IN_TESTS: &[&str] = &["sys.exit(", "SystemExit"];
/// An added line longer than this many characters is flagged (`FlagKind::WideLine`, W10): about
/// ten rows of a diff pane a hundred columns wide, so what the line holds past them is easy to
/// miss (the window wraps it into one tall row). Code people write stays far below it (style
/// guides stop at 80 to 120 columns); a longer line is generated or minified text, which the
/// user should open on purpose.
pub const WIDE_LINE_CHARS: usize = 1000;
/// An added line holding a run of at least this many `BLANK_CHARS` is flagged
/// (`FlagKind::WideLine`, W10): a third of a hundred-column pane (two thirds for the double-width
/// ones), so what follows the run sits where a reader no longer looks. Text uses these
/// characters one or a few at a time (a no-break space, an ideographic space opening a paragraph,
/// a thin space before a unit).
pub const BLANK_RUN_CHARS: usize = 32;
/// Characters that draw as blank, apart from the ordinary blanks (`WRAPPING_BLANKS`), as
/// inclusive ranges: braille blank (U+2800), no-break space (U+00A0), the typographic spaces
/// (U+2000 to U+200A), ideographic space (U+3000), narrow no-break space (U+202F), medium
/// mathematical space (U+205F), and the Hangul fillers (U+3164, U+FFA0, U+115F, U+1160). Code
/// has no use for a run of them; a run of them pushes what follows out of sight.
pub const BLANK_CHARS: &[(u32, u32)] = &[
    (0x00A0, 0x00A0),
    (0x115F, 0x1160),
    (0x2000, 0x200A),
    (0x202F, 0x202F),
    (0x205F, 0x205F),
    (0x2800, 0x2800),
    (0x3000, 0x3000),
    (0x3164, 0x3164),
    (0xFFA0, 0xFFA0),
];
/// The ordinary blanks, which code is indented and spaced with and which the diff view breaks a
/// long line at. Between `BLANK_CHARS` they neither end a run nor count in it: an indentation of
/// spaces is never a run, and spaces strewn through a run do not split it.
pub const WRAPPING_BLANKS: &[char] = &[' ', '\t'];
/// Folders the checkpoint's own rules ignore that Prepare records (two levels deep at most).
const MAX_IGNORED_GLOBS: usize = 20;
/// Folders that hide themselves that Prepare records (`ignored_dirs`). Counted apart from the
/// ignored ones: one that is not recorded is deleted by the next reset, with what setup put in.
const MAX_OWN_DIRS: usize = 64;
/// Largest `.git` file of a tree that `collect_orphans` reads (git writes one line).
const MAX_GITFILE_BYTES: u64 = 4096;
/// Most line numbers a flag of one file names (`HiddenChars`, `ProcessExit`, `WideLine`): the
/// first ones lead the user to the file, whose tick covers all of it.
pub const MAX_FLAG_LINES: usize = 50;
/// The patch is applied to the working tree only. Whitespace options are fixed so a repository
/// setting (`apply.whitespace=fix`) cannot make the result differ from the reviewed patch.
const APPLY: [&str; 4] = ["apply", "--binary", "--whitespace=nowarn", "--no-ignore-whitespace"];

// ---------------------------------------------------------------------------------------------
// Small helpers

fn text(b: Vec<u8>) -> String {
    String::from_utf8_lossy(&b).into_owned()
}

fn one(g: &Git, args: &[&str]) -> Result<String, String> {
    g.run(args, None).map(|b| text(b).trim().to_string())
}

/// NUL-separated fields of `-z` output, empty ones dropped.
fn fields(b: &[u8]) -> Vec<String> {
    b.split(|&c| c == 0).filter(|f| !f.is_empty()).map(|f| String::from_utf8_lossy(f).into_owned()).collect()
}

fn canon(p: &Path) -> Result<PathBuf, String> {
    fs::canonicalize(p).map(|c| strip_verbatim(&c)).map_err(|e| format!("{}：{e}", p.display()))
}

fn same(a: &Path, b: &Path) -> bool {
    policy::key(a) == policy::key(b)
}

fn overlaps(a: &Path, b: &Path) -> bool {
    policy::inside(a, b) || policy::inside(b, a)
}

fn list<S: AsRef<str>>(paths: &[S]) -> String {
    let mut s = paths.iter().take(10).map(|p| p.as_ref()).collect::<Vec<_>>().join("、");
    if paths.len() > 10 {
        s.push_str(&format!(" 等 {} 个", paths.len()));
    }
    s
}

/// A full commit id. Every revision the core hands git is one, so none can be an option.
fn check_oid(s: &str) -> Result<(), String> {
    if matches!(s.len(), 40 | 64) && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        Ok(())
    } else {
        Err(format!("不是完整的提交号：{}", s.chars().take(80).collect::<String>()))
    }
}

/// A tree's folder name: `r-` plus lower-case letters, digits and dashes (a run id, or a run id
/// and `-v` for its clean room).
fn check_name(s: &str) -> Result<(), String> {
    let ok = s.len() <= 48
        && s.strip_prefix("r-").is_some_and(|r| !r.is_empty() && r.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'));
    if ok { Ok(()) } else { Err(format!("工作树名称无效：{}", s.chars().take(60).collect::<String>())) }
}

fn tree_name(wt: &WorktreeInfo) -> Result<String, String> {
    let name = wt.path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    check_name(&name)?;
    Ok(name)
}

fn is_link(m: &fs::Metadata) -> bool {
    m.file_type().is_symlink()
}

fn real_dir(p: &Path) -> bool {
    fs::symlink_metadata(p).is_ok_and(|m| m.is_dir() && !is_link(&m))
}

/// A real folder reached without any link on the way (its canonical path is itself).
fn unlinked_dir(p: &Path) -> bool {
    real_dir(p) && canon(p).is_ok_and(|c| same(&c, p))
}

fn is_ignore_name(name: &str) -> bool {
    IGNORE_FILES.iter().any(|f| name.eq_ignore_ascii_case(f))
}

fn base_name(rel: &str) -> &str {
    rel.rsplit('/').next().unwrap_or(rel)
}

/// The components of a repository path as git writes it (`/`-separated); None for a form the
/// core does not touch the disk with.
fn parts(rel: &str) -> Option<Vec<&str>> {
    let v: Vec<&str> = rel.split('/').collect();
    v.iter().all(|c| !c.is_empty() && *c != "." && *c != ".." && !c.contains(['\\', ':'])).then_some(v)
}

fn join(root: &Path, rel: &str) -> Option<PathBuf> {
    let mut p = root.to_path_buf();
    for c in parts(rel)? {
        p.push(c);
    }
    Some(p)
}

/// Removes a link itself (a junction or folder link is a folder entry, a file link a file one).
fn remove_link(p: &Path) -> std::io::Result<()> {
    fs::remove_dir(p).or_else(|_| fs::remove_file(p))
}

fn remove_file(p: &Path) -> std::io::Result<()> {
    fs::remove_file(p).or_else(|e| {
        let mut perm = fs::symlink_metadata(p)?.permissions();
        if !perm.readonly() {
            return Err(e);
        }
        #[allow(clippy::permissions_set_readonly_false)]
        perm.set_readonly(false);
        fs::set_permissions(p, perm)?;
        fs::remove_file(p)
    })
}

/// Removes `p` without following it: a link goes as a link, a folder with its contents (std's
/// `remove_dir_all` does not follow links inside it either).
fn remove_no_follow(p: &Path) -> std::io::Result<()> {
    let m = fs::symlink_metadata(p)?;
    if is_link(&m) {
        remove_link(p)
    } else if m.is_dir() {
        fs::remove_dir_all(p)
    } else {
        remove_file(p)
    }
}

/// `p` (absolute, `\`-separated, no `.` or `..`) in the form Windows takes letter for letter
/// (`\\?\`): no name in it is opened as a device, no trailing dot or space is dropped, and its
/// length is not limited to 260.
fn verbatim(p: &Path) -> PathBuf {
    let s = p.as_os_str().to_string_lossy();
    if s.starts_with(r"\\?\") {
        return p.to_path_buf();
    }
    let mut out = OsString::from(if s.starts_with(r"\\") { r"\\?\UNC\" } else { r"\\?\" });
    match s.strip_prefix(r"\\") {
        Some(unc) => out.push(unc),
        None => out.push(p.as_os_str()),
    }
    PathBuf::from(out)
}

/// A name Windows would open as a device (`nul`, `aux.txt`) or would rewrite (it drops trailing
/// dots and spaces). Git goes through the ordinary Windows calls and can neither index nor
/// delete such a file; Git Bash makes one out of `> nul`.
fn windows_cannot_name(name: &str) -> bool {
    if name.ends_with(['.', ' ']) {
        return true;
    }
    let base = name.split('.').next().unwrap_or("").trim_end_matches(' ').to_ascii_lowercase();
    DEVICE_NAMES.contains(&base.as_str())
}

/// `remove_no_follow` for a path the ordinary Windows calls would not find (`verbatim`).
fn remove_literal(p: &Path) -> std::io::Result<()> {
    remove_no_follow(&verbatim(p))
}

/// The sha256 of a file's bytes, read in pieces (a patch may change a very large file).
fn file_sha256(p: &Path) -> std::io::Result<String> {
    let mut f = fs::File::open(p)?;
    let mut h = Sha256::new();
    std::io::copy(&mut f, &mut h)?;
    Ok(crate::hex(&h.finalize()))
}

/// Deletes the repository path `rel` under `root` without following links. Nothing is deleted
/// when a folder on the way is not a real folder. Returns whether something was deleted.
fn safe_delete(root: &Path, rel: &str) -> Result<bool, String> {
    let ps = parts(rel).ok_or_else(|| format!("无效的路径：{rel}"))?;
    let mut p = root.to_path_buf();
    for (i, c) in ps.iter().enumerate() {
        p.push(c);
        let m = match fs::symlink_metadata(&p) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(e) => return Err(format!("{rel}：{e}")),
        };
        if i + 1 == ps.len() {
            remove_no_follow(&p).map_err(|e| format!("删除 {rel} 失败：{e}"))?;
            return Ok(true);
        }
        if is_link(&m) || !m.is_dir() {
            return Ok(false);
        }
    }
    Ok(false)
}

/// Lock files a killed git process left behind. The core runs git in a tree only when the
/// stage's processes are gone (their Job was terminated), so a lock there is stale.
fn clear_locks(files: &[&Path]) {
    for f in files {
        let mut l = f.as_os_str().to_owned();
        l.push(".lock");
        let l = PathBuf::from(l);
        if fs::symlink_metadata(&l).is_ok() {
            let _ = remove_no_follow(&l);
        }
    }
}

/// `git_dir` is a folder directly inside `<common>\worktrees`.
fn is_admin_dir(common: &Path, git_dir: &Path) -> bool {
    git_dir.parent().is_some_and(|p| same(p, &common.join("worktrees")))
}

/// The recorded tree and git dir are still real folders at their recorded places.
pub(crate) fn verify_tree(wt: &WorktreeInfo) -> Result<(), String> {
    for (p, what) in [(&wt.path, "工作树"), (&wt.git_dir, "工作树的 git 目录")] {
        if !unlinked_dir(p) {
            return Err(format!("{what}不见了，或者被换成了链接：{}", p.display()));
        }
    }
    if !is_admin_dir(&wt.common_dir, &wt.git_dir) {
        return Err(format!("工作树的 git 目录不在仓库的 worktrees 目录里：{}", wt.git_dir.display()));
    }
    Ok(())
}

/// Puts `<tree>\.git` back as recorded (the core never reads it; the agent's own git does).
fn restore_gitfile(wt: &WorktreeInfo) -> Result<bool, String> {
    let p = wt.path.join(".git");
    let intact = fs::symlink_metadata(&p).is_ok_and(|m| m.is_file()) && fs::read(&p).is_ok_and(|b| b == wt.gitfile.as_bytes());
    if intact {
        return Ok(false);
    }
    if fs::symlink_metadata(&p).is_ok() {
        remove_no_follow(&p).map_err(|e| format!("恢复工作树的 .git 文件失败：{e}"))?;
    }
    fs::write(&p, &wt.gitfile).map_err(|e| format!("恢复工作树的 .git 文件失败：{e}"))?;
    Ok(true)
}

/// `commit` into the private index of `g`, its submodule entries marked skip-worktree. Without
/// the mark `add -A` runs `git status` inside every submodule folder that holds a repository,
/// with that repository's own config: its filter and hook programs would run as children of
/// the core's git. `read-tree` drops the mark, so every load goes through here.
fn load_index(g: &Git, commit: &str, t: &Tracked) -> Result<(), String> {
    g.run(&["read-tree", commit], None)?;
    if t.gitlink_paths.is_empty() {
        return Ok(());
    }
    let mut input = Vec::new();
    for p in &t.gitlink_paths {
        input.extend_from_slice(p.as_bytes());
        input.push(0);
    }
    g.run(&["update-index", "--skip-worktree", "-z", "--stdin"], Some(&input)).map(|_| ())
}

/// A private index holding `commit` (whose paths are `t`), with no stat data: git reads every
/// file again.
fn fresh_index(g: &Git, index: &Path, commit: &str, t: &Tracked) -> Result<(), String> {
    if let Some(parent) = index.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("私有索引目录：{e}"))?;
    }
    clear_locks(&[index]);
    if fs::symlink_metadata(index).is_ok() {
        remove_no_follow(index).map_err(|e| format!("清理私有索引失败：{e}"))?;
    }
    load_index(g, commit, t)
}

/// The tree, the agent's own index and HEAD as `commit`, the work done through the private index
/// (stat data from this scan). No `reset --hard`: it would move a branch HEAD was pointed at.
fn check_out(env: &GitEnv, g: &Git, wt: &WorktreeInfo, commit: &str, scratch: &[String]) -> Result<(), String> {
    g.run(&["read-tree", "-u", "--reset", commit], None)?;
    let own = Git::at(env, &wt.git_dir, Some(&wt.path));
    own.run(&["read-tree", commit], None)?;
    own.run(&["update-ref", "--no-deref", "HEAD", commit], None)?;
    // The runtimes' scratch files stay (docs/runtime-spec.md §4.2 `scratch_paths`): each glob an exclude pattern anchored
    // at the top, as the core's path rules are written.
    let keep: Vec<String> = scratch.iter().flat_map(|g| ["-e".to_string(), format!("/{g}")]).collect();
    let mut clean = vec!["clean", "-ffdq"];
    clean.extend(keep.iter().map(String::as_str));
    g.run(&clean, None).map(|_| ())
}

/// Leaves the runtimes' scratch files (`scratch_paths`) out of a diff the core shows: their files and their sections (a
/// section starts at its `diff --git` line and is known by its new path).
fn without_scratch(files: &mut Vec<changes::FileChange>, diff: &mut String, scratch: &[String]) {
    if scratch.is_empty() {
        return;
    }
    files.retain(|f| !is_scratch(&f.path, scratch));
    let path_of = |line: &str| -> Option<String> {
        let rest = line.strip_prefix("diff --git ")?;
        let b = match rest.strip_suffix('\n').unwrap_or(rest).rsplit_once(" b/") {
            Some((_, b)) => b.to_string(),
            None => rest.rsplit_once(" \"b/").map(|(_, b)| b.trim_end_matches(['"', '\n']).to_string())?,
        };
        Some(b)
    };
    let mut keep = true;
    let mut out = String::with_capacity(diff.len());
    for line in diff.split_inclusive('\n') {
        if let Some(p) = path_of(line) {
            keep = !is_scratch(&p, scratch);
        }
        if keep {
            out.push_str(line);
        }
    }
    *diff = out;
}

/// A file the runtimes write into the tree themselves (`scratch_paths`), by its tree-relative path.
fn is_scratch(path: &str, scratch: &[String]) -> bool {
    scratch.iter().any(|g| policy::glob_match(g, path))
}

/// Points `refs/ade/<name>` at `commit`. The run's recorded head is the truth (an agent's git
/// can move this ref), so there is no old-value check; `--no-deref` replaces a symbolic ref.
fn set_hidden_ref(g: &Git, name: &str, commit: &str) -> Result<(), String> {
    g.run(&["update-ref", "--no-deref", &format!("refs/ade/{name}"), commit], None).map(|_| ())
}

/// What a commit tracks.
struct Tracked {
    paths: Vec<String>,
    /// Lower case (Windows compares names that way).
    lower: HashSet<String>,
    /// Submodule entries (lower case): the walk does not go into their folders, which
    /// `clear_gitlinks` keeps empty.
    gitlinks: HashSet<String>,
    /// The same entries as git writes them.
    gitlink_paths: Vec<String>,
    /// Every folder that holds a tracked path (lower case).
    dirs: HashSet<String>,
    /// Pairs of tracked paths that are one name on Windows: two paths that differ only in case
    /// (one checkout writes both into the same file), and a file named like a folder of another
    /// path (`lib`, `LIB/util.js`: the file and the folder cannot both be there).
    collide: Vec<(String, String)>,
    /// Pairs of tracked paths whose folders are one folder on Windows but are spelled two ways
    /// (`Docs/a.md`, `docs/b.md`): git keeps the spellings apart unless it ignores case
    /// (`core.ignorecase`), and a checkout puts both into the folder made first.
    spellings: Vec<(String, String)>,
}

fn tracked(g: &Git, commit: &str) -> Result<Tracked, String> {
    let mut t = Tracked {
        paths: Vec::new(),
        lower: HashSet::new(),
        gitlinks: HashSet::new(),
        gitlink_paths: Vec::new(),
        dirs: HashSet::new(),
        collide: Vec::new(),
        spellings: Vec::new(),
    };
    let mut first: HashMap<String, String> = HashMap::new();
    // Each folder (folded) as it was first spelled, and the path it was first seen in; and the
    // other spellings already named (one pair each, however many files are in them).
    let mut spelled: HashMap<String, (String, String)> = HashMap::new();
    let mut respelled: HashSet<String> = HashSet::new();
    for f in fields(&g.run(&["ls-tree", "-r", "-z", "--full-tree", commit], None)?) {
        let Some((meta, path)) = f.split_once('\t') else { continue };
        let lower = policy::fold(&path);
        match first.get(&lower) {
            Some(other) => t.collide.push((other.clone(), path.to_string())),
            None => {
                first.insert(lower.clone(), path.to_string());
            }
        }
        // A git tree holds no file and folder of one name, so a file whose name folds to a
        // folder's differs from it in case: seen here when the folder came first, below when the
        // file did.
        if let Some((_, in_path)) = spelled.get(&lower) {
            t.collide.push((path.to_string(), in_path.clone()));
        }
        if meta.starts_with("160000") {
            t.gitlinks.insert(lower.clone());
            t.gitlink_paths.push(path.to_string());
        }
        // `/` folds to itself and nothing else folds to it: the folders of `path` and `lower` end
        // at the same places. Only the first folder of `path` spelled another way is named; the
        // folders in it are spelled another way with it.
        let mut named = false;
        for ((i, _), (j, _)) in lower.match_indices('/').zip(path.match_indices('/')) {
            match spelled.get(&lower[..i]) {
                None => {
                    if let Some(file) = first.get(&lower[..i]) {
                        t.collide.push((file.clone(), path.to_string()));
                    }
                    t.dirs.insert(lower[..i].to_string());
                    spelled.insert(lower[..i].to_string(), (path[..j].to_string(), path.to_string()));
                }
                Some((as_first, in_path)) if !named && *as_first != path[..j] => {
                    if respelled.insert(path[..j].to_string()) {
                        t.spellings.push((in_path.clone(), path.to_string()));
                    }
                    named = true;
                }
                Some(_) => {}
            }
        }
        t.lower.insert(lower);
        t.paths.push(path.to_string());
    }
    Ok(t)
}

/// One line of `diff --raw -z --no-abbrev --no-renames`.
#[derive(Debug, Clone)]
struct Raw {
    old_mode: String,
    new_mode: String,
    status: String,
    path: String,
}

impl Raw {
    fn in_base(&self) -> bool {
        self.old_mode != "000000"
    }
    fn gitlink(&self) -> bool {
        self.old_mode == "160000" || self.new_mode == "160000"
    }
    fn symlink(&self) -> bool {
        self.old_mode == "120000" || self.new_mode == "120000"
    }
}

fn parse_raw(b: &[u8]) -> Vec<Raw> {
    let mut out = Vec::new();
    let mut it = fields(b).into_iter();
    while let Some(meta) = it.next() {
        let Some(m) = meta.strip_prefix(':') else { continue };
        let Some(path) = it.next() else { break };
        let p: Vec<&str> = m.split(' ').collect();
        if p.len() >= 5 {
            out.push(Raw { old_mode: p[0].into(), new_mode: p[1].into(), status: p[4].chars().take(1).collect(), path });
        }
    }
    out
}

/// `--numstat -z --no-renames`: path → (additions, deletions), None for a binary file.
fn parse_numstat(b: &[u8]) -> HashMap<String, Option<(u32, u32)>> {
    fields(b)
        .into_iter()
        .filter_map(|r| {
            let mut f = r.splitn(3, '\t');
            let (a, d, p) = (f.next()?, f.next()?, f.next()?);
            Some((p.to_string(), a.parse().ok().zip(d.parse().ok())))
        })
        .collect()
}

fn file_stats(raw: &[Raw], num: &HashMap<String, Option<(u32, u32)>>) -> Vec<FileStat> {
    raw.iter()
        .map(|r| {
            let (a, d) = num.get(&r.path).copied().flatten().unwrap_or((0, 0));
            FileStat { path: r.path.clone(), status: r.status.clone(), additions: a, deletions: d }
        })
        .collect()
}

fn changed_files(g: &Git, from: &str, to: &str) -> Result<Vec<FileStat>, String> {
    if from == to {
        return Ok(Vec::new());
    }
    let raw = parse_raw(&g.run(&["diff-tree", "-r", "-z", "--raw", "--no-renames", "--no-abbrev", from, to], None)?);
    let num = parse_numstat(&g.run(&["diff-tree", "-r", "-z", "--numstat", "--no-renames", from, to], None)?);
    Ok(file_stats(&raw, &num))
}

// ---------------------------------------------------------------------------------------------
// Walking a tree the way git does, without following links

#[derive(Default)]
struct Walk {
    /// Links outside ignored folders (removed when walking with `remove`).
    links: Vec<String>,
    /// `.git` entries below the top: repositories made inside the tree.
    nested: Vec<String>,
    /// `.gitignore`/`.gitattributes` files outside ignored folders, and whether git ignores the
    /// file itself (it then hides itself from the snapshot while it hides others).
    ignore_files: Vec<(String, bool)>,
    /// Ignored folders (true) and ignored links (false): git does not walk into them.
    ignored: Vec<(String, bool)>,
    /// Folders that hide themselves (`hides_itself`), and whether the run recorded them at
    /// Prepare (`kept_dirs`). Not walked into either way: a recorded one stays as it is, like an
    /// ignored folder; one made since goes with its contents when the tree is swept.
    own_rules: Vec<(String, bool)>,
    /// Entries git does not ignore whose names Windows cannot open (`windows_cannot_name`);
    /// removed when walking with `remove`.
    unnameable: Vec<String>,
}

/// The folders the run recorded at Prepare (`WorktreeInfo::ignored_dirs`, "<folder>/**"), folded
/// by the file system's own name rule, as `walk` folds what it finds (`policy::fold`; Unicode's
/// lower case would turn a Kelvin sign into a "k" that NTFS keeps apart): among them the
/// self-hiding folders setup made, which scans and resets leave alone.
fn kept_dirs(wt: &WorktreeInfo) -> HashSet<String> {
    wt.ignored_dirs.iter().filter_map(|g| g.strip_suffix("/**")).map(policy::fold).collect()
}

/// Whether the folder `dir` hides everything in it, itself included, with its own ignore file:
/// a real `.gitignore` there whose only rules are `*` or `/*` (comments and blank lines aside).
/// Tool caches and virtual environments are made this way (.pytest_cache, .ruff_cache,
/// .mypy_cache, .venv, .husky/_), so that no project has to list them. Git then ignores the
/// whole content whatever other rules say (a deeper file is never read, an outer rule ranks
/// lower), unless a path in it is tracked: the caller has checked that none is.
fn hides_itself(dir: &Path) -> bool {
    let p = dir.join(".gitignore");
    let small_file = fs::symlink_metadata(&p).is_ok_and(|m| m.is_file() && !is_link(&m) && m.len() <= MAX_OWN_IGNORE_BYTES);
    if !small_file {
        return false;
    }
    let Ok(text) = fs::read_to_string(&p) else { return false };
    let mut rules = text.lines().map(str::trim_end).filter(|l| !l.is_empty() && !l.starts_with('#')).peekable();
    rules.peek().is_some() && rules.all(|l| l == "*" || l == "/*")
}

/// The candidates git ignores, asked with one `check-ignore` (index-aware: tracked paths are
/// never ignored). Paths go on stdin, never as options. check-ignore refuses the global literal
/// mode, and it refuses all magic but `:/` by itself; a name starting with ':' cannot exist on
/// NTFS, and is answered "not ignored" without asking.
fn check_ignore(g: &Git, paths: &[&str]) -> Result<HashSet<String>, String> {
    let mut input = Vec::new();
    for p in paths.iter().filter(|p| !p.starts_with(':')) {
        input.extend_from_slice(p.as_bytes());
        input.push(0);
    }
    if input.is_empty() {
        return Ok(HashSet::new());
    }
    Ok(fields(&g.with_magic().run_found(&["check-ignore", "--stdin", "-z"], Some(&input))?).into_iter().collect())
}

/// Walks the tree one level at a time, into every folder git does not ignore (one check-ignore
/// per level), never through a link, a submodule folder or a folder that hides itself. `kept`
/// are the folders the run recorded at Prepare (`kept_dirs`). With `remove`, links found there
/// are removed as links (git would walk into a junction, and would write through it), and so
/// are entries whose names git cannot open.
fn walk(g: &Git, root: &Path, t: &Tracked, kept: &HashSet<String>, remove: bool) -> Result<Walk, String> {
    enum Kind {
        Dir,
        Link,
        IgnoreFile,
        Unnameable,
    }
    let mut w = Walk::default();
    let mut level = vec![String::new()];
    while !level.is_empty() {
        let mut cand: Vec<(String, Kind)> = Vec::new();
        for d in &level {
            let dir = if d.is_empty() { root.to_path_buf() } else { join(root, d).ok_or_else(|| format!("无效的路径：{d}"))? };
            let entries = fs::read_dir(&dir).map_err(|e| format!("读取 {} 失败：{e}", dir.display()))?;
            for e in entries {
                let e = e.map_err(|e| format!("读取 {} 失败：{e}", dir.display()))?;
                let name = e.file_name().to_string_lossy().into_owned();
                let rel = if d.is_empty() { name.clone() } else { format!("{d}/{name}") };
                let ft = e.file_type().map_err(|e| format!("读取 {rel} 失败：{e}"))?;
                if name.eq_ignore_ascii_case(".git") {
                    // The top one is the tree's own (restore_gitfile's business).
                    if !d.is_empty() {
                        w.nested.push(rel);
                    }
                } else if windows_cannot_name(&name) {
                    cand.push((rel, Kind::Unnameable));
                } else if ft.is_symlink() {
                    cand.push((rel, Kind::Link));
                } else if ft.is_dir() {
                    if !t.gitlinks.contains(&policy::fold(&rel)) {
                        cand.push((rel, Kind::Dir));
                    }
                } else if is_ignore_name(&name) {
                    cand.push((rel, Kind::IgnoreFile));
                }
            }
        }
        let names: Vec<&str> = cand.iter().map(|(r, _)| r.as_str()).collect();
        let ignored = check_ignore(g, &names)?;
        let mut next = Vec::new();
        for (rel, kind) in cand {
            let ig = ignored.contains(&rel);
            match kind {
                Kind::IgnoreFile => w.ignore_files.push((rel, ig)),
                Kind::Dir if ig => w.ignored.push((rel, true)),
                Kind::Dir => {
                    let lower = policy::fold(&rel);
                    let own = !t.dirs.contains(&lower) && join(root, &rel).is_some_and(|p| hides_itself(&p));
                    if own {
                        w.own_rules.push((rel, kept.contains(&lower)));
                    } else {
                        next.push(rel);
                    }
                }
                // Git does not look at what it ignores, whatever its name.
                Kind::Unnameable if ig => {}
                Kind::Unnameable => {
                    if remove {
                        let p = join(root, &rel).ok_or_else(|| format!("无效的路径：{rel}"))?;
                        remove_literal(&p).map_err(|e| format!("删除 {rel} 失败：{e}"))?;
                    }
                    w.unnameable.push(rel);
                }
                // An ignored link stays (git does not go there), unless it poses as an ignore file.
                Kind::Link if ig && !is_ignore_name(base_name(&rel)) => w.ignored.push((rel, false)),
                Kind::Link => {
                    if remove {
                        let p = join(root, &rel).ok_or_else(|| format!("无效的路径：{rel}"))?;
                        remove_link(&p).map_err(|e| format!("删除链接 {rel} 失败：{e}"))?;
                    }
                    w.links.push(rel);
                }
            }
        }
        level = next;
    }
    Ok(w)
}

/// The submodule folders of `t` that are not empty real folders, reached without a link on the
/// way: (the entry's path, its place in the tree, what stands there; None when nothing does).
fn gitlink_state(root: &Path, t: &Tracked) -> Vec<(String, PathBuf, Option<fs::Metadata>)> {
    let mut out = Vec::new();
    for gp in &t.gitlink_paths {
        // A link on the way is the walk's to remove; nothing is looked at through it.
        if link_on_way(root, gp).is_some_and(|l| l != *gp) {
            continue;
        }
        let Some(p) = join(root, gp) else { continue };
        match fs::symlink_metadata(&p) {
            Ok(m) => {
                let empty_dir = m.is_dir() && !is_link(&m) && fs::read_dir(&p).is_ok_and(|mut d| d.next().is_none());
                if !empty_dir {
                    out.push((gp.clone(), p, Some(m)));
                }
            }
            Err(_) => out.push((gp.clone(), p, None)),
        }
    }
    out
}

/// Empties every submodule folder (a link or a file in its place goes as well). The core checks
/// no submodule out, so whatever is in one was put there since the tree was made; a repository
/// there would be entered by git with its own config. Nothing is followed. `removed` gets the
/// paths, one per entry directly in the folder. A folder that is missing is made again, empty,
/// as a fresh checkout has it: git does not make it, because the private index marks the entry
/// as not to be looked at (`load_index`).
fn clear_gitlinks(root: &Path, t: &Tracked, removed: &mut Vec<String>) -> Result<(), String> {
    for (gp, p, m) in gitlink_state(root, t) {
        match m {
            None => {}
            Some(m) if is_link(&m) || !m.is_dir() => {
                remove_literal(&p).map_err(|e| format!("删除 {gp} 失败：{e}"))?;
                removed.push(gp.clone());
            }
            Some(_) => {
                let entries = fs::read_dir(&p).map_err(|e| format!("读取 {gp} 失败：{e}"))?;
                for e in entries {
                    let e = e.map_err(|e| format!("读取 {gp} 失败：{e}"))?;
                    let rel = format!("{gp}/{}", e.file_name().to_string_lossy());
                    remove_literal(&e.path()).map_err(|e| format!("删除 {rel} 失败：{e}"))?;
                    removed.push(rel);
                }
            }
        }
        // Only inside a real folder: a file standing where the folder above should be is the
        // scope rules' business, not this one's.
        if fs::symlink_metadata(&p).is_err() && p.parent().is_some_and(real_dir) {
            fs::create_dir(&p).map_err(|e| format!("创建子模块文件夹 {gp} 失败：{e}"))?;
        }
    }
    Ok(())
}

/// Walk rounds: links and repositories made inside the tree go, and so does what a submodule
/// folder holds and what git cannot name; untracked ignore files go when they hide themselves
/// or are not `allowed`. Deleting one changes what git ignores, so the tree is walked again, at
/// most PASSES more times. A folder that hides itself and was not recorded at Prepare (`kept`)
/// goes whole, into `cleared`: deleting only its ignore file would put a tool's cache into the
/// snapshot, leaving it would let a stage keep files no snapshot ever shows.
fn sweep(
    g: &Git,
    root: &Path,
    t: &Tracked,
    kept: &HashSet<String>,
    allowed: &dyn Fn(&str) -> bool,
    removed: &mut Vec<String>,
    cleared: &mut Vec<String>,
) -> Result<Walk, ScanError> {
    for _ in 0..=PASSES {
        let w = walk(g, root, t, kept, true)?;
        removed.extend(w.links.iter().cloned());
        removed.extend(w.unnameable.iter().cloned());
        for n in &w.nested {
            if safe_delete(root, n)? {
                removed.push(n.clone());
            }
        }
        for (d, recorded) in &w.own_rules {
            if !recorded && safe_delete(root, d)? {
                cleared.push(d.clone());
            }
        }
        let mut again = false;
        for (f, hidden) in &w.ignore_files {
            if t.lower.contains(&policy::fold(&f)) || (!hidden && allowed(f)) {
                continue;
            }
            if safe_delete(root, f)? {
                removed.push(f.clone());
                again = true;
            }
        }
        if !again {
            clear_gitlinks(root, t, removed)?;
            return Ok(w);
        }
    }
    Err(ScanError::Scope("无法撤回越权改动：新建的忽略规则文件一层套一层，清理不完".into()))
}

/// Makes the way to one tracked path safe for git: a link on the way or in its place goes as a
/// link, a folder in its place goes with its contents.
fn clear_path(root: &Path, rel: &str, removed: &mut Vec<String>) -> Result<(), String> {
    let Some(ps) = parts(rel) else { return Ok(()) };
    let mut p = root.to_path_buf();
    let mut r = String::new();
    for (i, c) in ps.iter().enumerate() {
        p.push(c);
        if i > 0 {
            r.push('/');
        }
        r.push_str(c);
        let Ok(m) = fs::symlink_metadata(&p) else { return Ok(()) };
        if is_link(&m) || (i + 1 == ps.len() && m.is_dir()) {
            remove_no_follow(&p).map_err(|e| format!("删除 {r} 失败：{e}"))?;
            removed.push(r);
            return Ok(());
        }
        if !m.is_dir() {
            return Ok(());
        }
    }
    Ok(())
}

/// Links on the way to tracked paths that lie in ignored folders (the walk did not go there),
/// where git writes those paths: removed with `remove`, else only reported.
fn clear_tracked(root: &Path, t: &Tracked, ignored: &[(String, bool)], remove: bool, found: &mut Vec<String>) -> Result<(), String> {
    if ignored.is_empty() {
        return Ok(());
    }
    let roots: HashSet<String> = ignored.iter().map(|(p, _)| policy::fold(&p)).collect();
    let mut checked: HashSet<String> = HashSet::new();
    for path in &t.paths {
        let Some(ps) = parts(path) else { continue };
        let mut lower = String::new();
        let mut start = None;
        for (i, c) in ps.iter().enumerate() {
            if i > 0 {
                lower.push('/');
            }
            lower.push_str(&policy::fold(&c));
            if roots.contains(&lower) {
                start = Some(i);
                break;
            }
        }
        let Some(start) = start else { continue };
        let mut p = root.to_path_buf();
        let mut rel = String::new();
        for (i, c) in ps.iter().enumerate() {
            p.push(c);
            if i > 0 {
                rel.push('/');
            }
            rel.push_str(c);
            if i < start || checked.contains(&policy::fold(&rel)) {
                continue;
            }
            match fs::symlink_metadata(&p) {
                Ok(m) if is_link(&m) => {
                    if remove {
                        remove_link(&p).map_err(|e| format!("删除链接 {rel} 失败：{e}"))?;
                    }
                    checked.insert(policy::fold(&rel));
                    found.push(rel.clone());
                    break;
                }
                Ok(m) if m.is_dir() => {
                    checked.insert(policy::fold(&rel));
                }
                _ => break,
            }
        }
    }
    Ok(())
}

/// Tracked `.gitignore`/`.gitattributes` back to `base` unless `allowed`, before anything walks
/// the tree: the rules git walks by must be the checkpoint's. Returns the paths put back.
fn fix_tracked_ignore_files(g: &Git, root: &Path, base: &str, t: &Tracked, allowed: &dyn Fn(&str) -> bool) -> Result<Vec<String>, String> {
    let files: Vec<&str> = t.paths.iter().map(String::as_str).filter(|p| is_ignore_name(base_name(p))).collect();
    let mut removed = Vec::new();
    if files.is_empty() {
        return Ok(removed);
    }
    for f in &files {
        clear_path(root, f, &mut removed)?;
    }
    // Literal paths, each a plain file or absent now: git reads nothing else.
    g.run_paths(&["add", "-A", "-f"], &files)?;
    let changed = parse_raw(&g.run(&["diff-index", "--cached", "--raw", "-z", "--no-renames", "--no-abbrev", base], None)?);
    let back: Vec<&str> = changed.iter().map(|e| e.path.as_str()).filter(|p| files.contains(p) && !allowed(p)).collect();
    if !back.is_empty() {
        g.run_paths(&["checkout", base], &back)?;
    }
    removed.extend(back.iter().map(|p| p.to_string()));
    Ok(removed)
}

/// Puts out-of-scope changes back: paths that were in `base` come from it, new ones are deleted
/// (a submodule's folder too). A folder standing where git writes a file goes first, so git does
/// not clear it itself.
fn revert(g: &Git, root: &Path, base: &str, out: &[Raw]) -> Result<(), String> {
    let mut back = Vec::new();
    for e in out {
        if !e.in_base() || e.gitlink() {
            safe_delete(root, &e.path)?;
        }
        if e.in_base() {
            if let Some(p) = join(root, &e.path) {
                if real_dir(&p) && !e.gitlink() {
                    fs::remove_dir_all(&p).map_err(|err| format!("删除 {} 失败：{err}", e.path))?;
                }
            }
            back.push(e.path.as_str());
        }
    }
    if !back.is_empty() {
        g.run_paths(&["checkout", base], &back)?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Layout and creation (§7.2)

/// At start: the worktrees folder exists, is a real project-like folder and does not overlap the
/// data dir either way. Returns its canonical path (what `create` and `remove` expect).
pub fn prepare_dir(dir: &Path, data_dir: &Path) -> Result<PathBuf, String> {
    fs::create_dir_all(dir).map_err(|e| format!("无法创建工作树目录 {}：{e}", dir.display()))?;
    manifest::check_root(dir, data_dir).map_err(|e| format!("工作树目录不可用：{e}"))
}

/// What preflight learns about a project's repository.
#[derive(Debug, Clone)]
pub struct RepoFacts {
    /// The repository's git dir, canonical.
    pub common: PathBuf,
    /// HEAD: the base of a new run.
    pub head: String,
    /// The branch HEAD is on; None when detached.
    pub branch: Option<String>,
    /// Tracked files with uncommitted changes in the project folder.
    pub dirty: u32,
    /// Shown in amber before the run starts.
    pub warnings: Vec<String>,
}

/// Preflight's git facts (§7.2): the root is the top of a non-bare main worktree with a commit,
/// and the worktrees folder is neither inside it nor around it.
pub fn inspect(env: &GitEnv, root: &Path, worktrees_dir: &Path, has_setup: bool) -> Result<RepoFacts, String> {
    if !env.at_least(MIN_GIT) {
        return Err(format!("流水线需要 git {}.{} 或更新的版本（这台电脑上是 {}.{}）", MIN_GIT.0, MIN_GIT.1, env.version.0, env.version.1));
    }
    let root = canon(root).map_err(|_| format!("项目文件夹不存在：{}", root.display()))?;
    let g = Git::discover(env, &root);
    gitsafe::drivers(&g).map_err(|e| format!("没有运行 git：{e}"))?;
    let not_repo = || "项目文件夹不是 git 仓库：流水线需要 git（项目要在 git 仓库里，并且至少有一次提交）".to_string();
    if one(&g, &["rev-parse", "--is-inside-work-tree"]).map_err(|_| not_repo())? != "true" {
        return Err(not_repo());
    }
    let info = g.run(&["rev-parse", "--is-bare-repository", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"], None).map(text)?;
    let l: Vec<&str> = info.lines().collect();
    if l.len() < 4 {
        return Err(not_repo());
    }
    if l[0] == "true" {
        return Err("仓库是裸仓库（bare），没有工作区".into());
    }
    let top = canon(Path::new(l[1]))?;
    if !same(&top, &root) {
        return Err(format!("项目文件夹必须是 git 仓库的根目录（这个仓库的根目录是 {}）", top.display()));
    }
    let git_dir = canon(Path::new(l[2]))?;
    let cd = Path::new(l[3]);
    let common = canon(&if cd.is_absolute() { cd.to_path_buf() } else { root.join(cd) })?;
    if !same(&git_dir, &common) {
        return Err("项目文件夹本身是一个链接工作树（linked worktree），请选择主仓库的文件夹".into());
    }
    let head = one(&g, &["rev-parse", "--verify", "-q", "HEAD^{commit}"]).map_err(|_| "仓库还没有任何提交：流水线需要从一次提交开始".to_string())?;
    check_oid(&head)?;
    let wts = canon(worktrees_dir)?;
    if overlaps(&wts, &root) || overlaps(&wts, &common) {
        return Err("工作树目录不能在项目文件夹里，也不能包含它".into());
    }

    let mut warnings = Vec::new();
    // A submodule entry counts whether or not `.gitmodules` lists it.
    let gitlinks = g.run(&["ls-tree", "-r", "-z", "--full-tree", &head], None)?.split(|&b| b == 0).any(|e| e.starts_with(b"160000 "));
    if gitlinks || fs::symlink_metadata(root.join(".gitmodules")).is_ok() {
        warnings.push(
            "仓库有子模块（.gitmodules 或提交里的子模块条目）：流水线的工作区不检出子模块，子模块的文件夹保持为空，放进去的东西会被内核清掉；改动了子模块的补丁不能应用".into(),
        );
    }
    // Git for Windows sets filter.lfs.* system-wide; what counts is whether this repository uses it.
    let lfs = g.run(&["config", "--local", "--get-regexp", r"^filter\.lfs\."], None).is_ok_and(|o| !o.is_empty())
        || fs::read_to_string(root.join(".gitattributes")).is_ok_and(|t| t.contains("filter=lfs"));
    if lfs {
        warnings.push("仓库使用 Git LFS：工作树里的 LFS 文件只是指针，相关的检查可能失败".into());
    }
    // New files git does not track yet count too (a folder of them as one): the run starts
    // from the commit and does not have them.
    let status = fields(&g.run(&["status", "--porcelain", "-z", "--untracked-files=normal", "--no-renames"], None)?);
    let untracked = status.iter().filter(|e| e.starts_with("??")).count();
    let dirty = status.len() - untracked;
    match (dirty > 0, untracked > 0) {
        (true, false) => warnings.push(format!("项目文件夹里有 {dirty} 个文件有未提交的改动：流水线从最近一次提交开始，应用时要和这些改动合在一起")),
        (false, true) => warnings.push(format!("项目文件夹里有 {untracked} 个还没有加入 git 的新文件或文件夹：流水线从最近一次提交开始，工作区里没有它们")),
        (true, true) => warnings.push(format!(
            "项目文件夹里有 {dirty} 个文件有未提交的改动，还有 {untracked} 个没有加入 git 的新文件或文件夹：流水线从最近一次提交开始，工作区里没有这些新文件，应用时要和未提交的改动合在一起"
        )),
        (false, false) => {}
    }
    if !has_setup {
        let lock = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "Cargo.lock", "poetry.lock"].into_iter().find(|f| root.join(f).is_file());
        if let Some(f) = lock {
            warnings.push(format!("仓库有依赖锁文件（{f}），但项目没有设置安装步骤：每个工作树都是全新的，检查可能因为缺少依赖而失败"));
        }
    }
    // Exit 1 just means detached; only shown to the user.
    let branch = g.run_found(&["symbolic-ref", "-q", "--short", "HEAD"], None).ok().map(text).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    Ok(RepoFacts { common, head, branch, dirty: dirty as u32, warnings })
}

/// What `create` made before a later step failed (rolled back).
#[derive(Default)]
struct Made {
    git_dir: Option<PathBuf>,
    hidden_ref: bool,
}

/// Creates `<dir>\<name>` at `base` (§7.2 steps 1–9). `dir` is the canonical worktrees folder
/// from `prepare_dir`; `hidden_ref` records `refs/ade/<name>` (not for a clean room).
pub fn create(env: &GitEnv, common: &Path, root: &Path, dir: &Path, name: &str, base: &str, hidden_ref: bool) -> Result<WorktreeInfo, String> {
    check_name(name)?;
    check_oid(base)?;
    let (common, root) = (canon(common)?, canon(root)?);
    let data = canon(&env.cwd).unwrap_or_else(|_| env.cwd.clone());
    // A link put in place of the folder would move every tree made in it.
    if !unlinked_dir(dir) {
        return Err(format!("工作树目录必须是真实的文件夹，不能经过链接：{}", dir.display()));
    }
    for (other, what) in [(&root, "项目文件夹"), (&common, "仓库的 git 目录"), (&data, "Secure ADE 的数据目录")] {
        if overlaps(dir, other) {
            return Err(format!("工作树目录不能和{what}重叠"));
        }
    }
    let path = dir.join(name);
    if fs::symlink_metadata(&path).is_ok() {
        return Err(format!("工作树目录已存在：{}", path.display()));
    }
    let gc = Git::at(env, &common, None);
    let mut made = Made::default();
    // A `worktree add` that fails (or is stopped at its time limit) may already have made the
    // folder and git's record of it: both go like everything else made here.
    let r = gc.run(&["worktree", "add", "--detach", "--no-checkout", &path.to_string_lossy(), base], None).and_then(|_| fill(env, &gc, &common, &path, &data, name, base, hidden_ref, &mut made));
    if r.is_err() {
        let _ = remove_tree(&path);
        remove_admin(&common, &path, made.git_dir.as_deref());
        if made.hidden_ref {
            let _ = delete_ref(&gc, &format!("refs/ade/{name}"));
        }
    }
    r
}

#[allow(clippy::too_many_arguments)]
fn fill(env: &GitEnv, gc: &Git, common: &Path, path: &Path, data: &Path, name: &str, base: &str, hidden_ref: bool, made: &mut Made) -> Result<WorktreeInfo, String> {
    // A junction put where the tree was to go would redirect the checkout: checked first.
    if !unlinked_dir(path) {
        return Err(format!("工作树路径被重定向到了别处（链接）：{}", path.display()));
    }
    let gitfile = fs::read_to_string(path.join(".git")).map_err(|e| format!("读取工作树的 .git 文件失败：{e}"))?;
    let git_dir = parse_gitfile(&gitfile, path)?;
    if !is_admin_dir(common, &git_dir) || !real_dir(&git_dir) {
        return Err(format!("git 给工作树的目录不在仓库的 worktrees 目录里：{}", git_dir.display()));
    }
    made.git_dir = Some(git_dir.clone());
    let own = Git::at(env, &git_dir, Some(path));
    own.run(&["read-tree", "-u", "--reset", base], None)?;
    fresh_tree_matches(&own, &git_dir, base)?;
    if hidden_ref {
        // "" as the old value: the ref must not exist yet (not even as a symbolic ref).
        gc.run(&["update-ref", "--no-deref", &format!("refs/ade/{name}"), base, ""], None)?;
        made.hidden_ref = true;
    }
    manifest::check_root(path, data)?;
    let base_tree = one(gc, &["rev-parse", "--verify", "-q", &format!("{base}^{{tree}}")])?;
    let (config_fp, config_files) = config_fingerprint(common, &git_dir);
    Ok(WorktreeInfo {
        path: path.to_path_buf(),
        git_dir,
        common_dir: common.to_path_buf(),
        gitfile,
        base: base.into(),
        base_tree,
        head: base.into(),
        config_fp,
        config_files,
        ignored_dirs: Vec::new(),
    })
}

/// A tree that was just checked out must match its commit when git reads it back: every later
/// scan tells a stage's changes from the checkpoint by exactly that comparison. Some
/// repositories do not pass it (a file committed with CRLF that an attribute now calls `text`
/// shows as modified in every fresh checkout, for the user too): no stage could then end
/// without the core either committing the difference as the stage's work or failing to put it
/// back. Such a repository is refused here, with the files and the remedy. So is one that tracks
/// two paths Windows takes for one (a repository made on Linux): two files that differ only in
/// case (a checkout writes both into one file, and with `core.ignorecase` git does not even show
/// it), a file named like a folder of another path, and, when git does not ignore case, a folder
/// spelled two ways (git then sees the files of one spelling as missing). Renaming one of each
/// pair is the remedy there; the line-end one cannot help.
fn fresh_tree_matches(g: &Git, git_dir: &Path, base: &str) -> Result<(), String> {
    let index = git_dir.join("ade-fresh.index");
    let gi = g.with_index(&index);
    let t = tracked(&gi, base)?;
    // Unset is git's own default, false.
    let ignorecase = text(gi.run_found(&["config", "--bool", "--get", "core.ignorecase"], None)?).trim() == "true";
    let clashes: Vec<&(String, String)> = t.collide.iter().chain(t.spellings.iter().filter(|_| !ignorecase)).collect();
    if !clashes.is_empty() {
        let pairs: Vec<String> = clashes.iter().map(|(a, b)| format!("{a} 和 {b}")).collect();
        return Err(format!(
            "这个仓库里有只差大小写的路径：{}。Windows 把每一对当成同一个名字，检出时一个会盖掉另一个，或者两个文件夹合成一个，流水线分不清哪些是代理的改动，所以不能开始。在项目里用 git mv 把每一对里的一个改名并提交就可以解决。",
            list(&pairs)
        ));
    }
    let changed = (|| -> Result<Vec<String>, String> {
        fresh_index(&gi, &index, base, &t)?;
        gi.run(&["add", "-A"], None)?;
        Ok(fields(&gi.run(&["diff-index", "--cached", "--name-only", "-z", "--no-renames", base], None)?))
    })();
    clear_locks(&[&index]);
    let _ = fs::remove_file(&index);
    let changed = changed?;
    if changed.is_empty() {
        return Ok(());
    }
    Err(format!(
        "这个仓库刚检出、还没有任何人动过，就已经有文件显示为被改动：{}。流水线没法把这种差异和代理的改动分开，所以不能开始。最常见的原因是文件按 CRLF 提交、后来又被 .gitattributes 标成了 text：在项目里运行 git add --renormalize . 并提交就可以解决。",
        list(&changed)
    ))
}

fn parse_gitfile(text: &str, path: &Path) -> Result<PathBuf, String> {
    let rest = text.lines().next().and_then(|l| l.trim().strip_prefix("gitdir:")).map(str::trim).ok_or("工作树的 .git 文件格式不对")?;
    // `worktree.useRelativePaths` writes it relative to the tree.
    let p = Path::new(rest);
    canon(&if p.is_absolute() { p.to_path_buf() } else { path.join(p) })
}

/// sha256 over the sorted (name, sha256) pairs of the files that decide what git runs or shows:
/// `<common>\config`, `config.worktree`, `info\attributes`, `info\exclude`, everything under
/// `hooks\` (links hashed as links), and the tree's own `config.worktree`, `gitdir` and
/// `commondir` (which repository its git dir uses). Names are relative to `<common>`.
pub fn config_fingerprint(common: &Path, git_dir: &Path) -> (String, BTreeMap<String, String>) {
    fn entry(m: &mut BTreeMap<String, String>, name: &str, p: &Path) {
        let Ok(meta) = fs::symlink_metadata(p) else { return };
        let h = if is_link(&meta) {
            format!("link:{}", fs::read_link(p).map(|t| t.display().to_string()).unwrap_or_default())
        } else if meta.is_dir() {
            "dir".into()
        } else {
            fs::read(p).map(|b| crate::sha256_hex(&b)).unwrap_or_else(|e| format!("unreadable:{e}"))
        };
        m.insert(name.to_string(), h);
    }
    fn tree(m: &mut BTreeMap<String, String>, name: &str, p: &Path, depth: u32) {
        let Ok(meta) = fs::symlink_metadata(p) else { return };
        if is_link(&meta) || !meta.is_dir() || depth > 8 {
            return entry(m, name, p);
        }
        let Ok(rd) = fs::read_dir(p) else { return };
        for e in rd.flatten() {
            if m.len() > 4000 {
                m.insert(format!("{name}/…"), "too many".into());
                return;
            }
            tree(m, &format!("{name}/{}", e.file_name().to_string_lossy()), &e.path(), depth + 1);
        }
    }
    let mut m = BTreeMap::new();
    for f in ["config", "config.worktree", "info/attributes", "info/exclude"] {
        entry(&mut m, f, &common.join(f));
    }
    tree(&mut m, "hooks", &common.join("hooks"), 0);
    let id = git_dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    for f in ["config.worktree", "gitdir", "commondir"] {
        entry(&mut m, &format!("worktrees/{id}/{f}"), &git_dir.join(f));
    }
    let mut all = String::new();
    for (k, v) in &m {
        all.push_str(&format!("{k}\0{v}\n"));
    }
    (crate::sha256_hex(all.as_bytes()), m)
}

/// The names of the fingerprinted files that changed since the tree was made; None when none.
pub fn config_changed(wt: &WorktreeInfo) -> Option<Vec<String>> {
    let (fp, files) = config_fingerprint(&wt.common_dir, &wt.git_dir);
    if fp == wt.config_fp {
        return None;
    }
    let mut names: BTreeSet<String> = files.iter().filter(|(k, v)| wt.config_files.get(*k) != Some(*v)).map(|(k, _)| k.clone()).collect();
    names.extend(wt.config_files.keys().filter(|k| !files.contains_key(*k)).cloned());
    if names.is_empty() {
        names.insert("git 配置".into());
    }
    Some(names.into_iter().collect())
}

/// Prepare step 3: the folders setup filled that git ignores, as deny globs ("node_modules/**").
/// First the folders that hide themselves with their own ignore file (a virtual environment, a
/// tool's cache), at any depth the walk reaches, at most `MAX_OWN_DIRS`: recording them here is
/// what keeps them through every later scan and reset of this tree (`kept_dirs`), so the caller
/// records the result right after setup, before anything puts the tree back. Then the folders
/// the checkpoint's own rules ignore, at most two levels deep, at most `MAX_IGNORED_GLOBS`.
/// Read-only: nothing is removed, nothing followed.
pub fn ignored_dirs(env: &GitEnv, wt: &WorktreeInfo, index: &Path) -> Result<Vec<String>, String> {
    verify_tree(wt)?;
    check_oid(&wt.head)?;
    let g = Git::at(env, &wt.git_dir, Some(&wt.path)).with_index(index);
    let t = tracked(&g, &wt.head)?;
    fresh_index(&g, index, &wt.head, &t)?;
    let w = walk(&g, &wt.path, &t, &kept_dirs(wt), false)?;
    let mut own: Vec<&str> = w.own_rules.iter().map(|(p, _)| p.as_str()).collect();
    own.sort();
    let mut dirs: Vec<&str> = w.ignored.iter().filter(|(p, dir)| *dir && p.split('/').count() <= 2).map(|(p, _)| p.as_str()).collect();
    dirs.sort();
    dirs.dedup();
    let own = own.into_iter().take(MAX_OWN_DIRS);
    Ok(own.chain(dirs.into_iter().take(MAX_IGNORED_GLOBS)).map(|d| format!("{d}/**")).collect())
}

// ---------------------------------------------------------------------------------------------
// Stage end: scan, scope revert and snapshot (§7.4)

/// Turns what a stage left in the tree into the next checkpoint. Only paths `allowed` (the
/// stage's policy plus writes the user approved) survive; links, repositories made in the tree,
/// self-hiding ignore files and everything else out of scope are put back, through the private
/// `index` (never the tree's own, which the agent can write). `label` is "a<n> <kind> r<round>".
///
/// A scan that fails is tried again (`SCAN_TRIES`), unless it failed on something that waiting
/// does not change: paths that cannot be put back in scope. What an earlier try already put
/// back is still reported.
///
/// The runtimes' scratch files (`scratch`, docs/runtime-spec.md §4.2) are left out: never in a checkpoint, never put back
/// or removed by the scan, so they are in no diff and no patch either.
pub fn scan_and_snapshot(env: &GitEnv, wt: &WorktreeInfo, index: &Path, label: &str, allowed: &dyn Fn(&str) -> bool, scratch: &[String]) -> Result<Scan, ScanFailure> {
    let fatal = |error: String| ScanFailure { error, retryable: false };
    verify_tree(wt).map_err(fatal)?;
    let name = tree_name(wt).map_err(fatal)?;
    check_oid(&wt.head).map_err(fatal)?;
    if label.is_empty() || label.len() > 80 || !label.bytes().all(|b| (0x20..0x7f).contains(&b)) {
        return Err(fatal("检查点说明无效".into()));
    }
    let mut seen = ScanSeen::default();
    let mut tries = 1;
    loop {
        let started = Instant::now();
        match scan_once(env, wt, &name, index, label, allowed, scratch, &mut seen) {
            Ok((commit, files)) => {
                return Ok(Scan {
                    commit,
                    files,
                    reverted: seen.reverted.into_iter().collect(),
                    cleared: seen.cleared.into_iter().collect(),
                    gitfile_restored: seen.gitfile_restored,
                    config_changed: config_changed(wt),
                });
            }
            Err(ScanError::Scope(e)) => return Err(fatal(e)),
            Err(ScanError::Other(error)) => {
                if tries >= SCAN_TRIES || started.elapsed() > Duration::from_secs(SCAN_RETRY_WITHIN_SECS) {
                    return Err(ScanFailure { error, retryable: true });
                }
                std::thread::sleep(Duration::from_millis(SCAN_RETRY_MS * u64::from(tries)));
                tries += 1;
            }
        }
    }
}

/// Why `scan_and_snapshot` made no checkpoint.
#[derive(Debug, Clone, PartialEq)]
pub struct ScanFailure {
    pub error: String,
    /// A later scan can still succeed: a git call or a file operation failed (a file held by
    /// another program, a disk error, a time limit). The scan works from the tree and the last
    /// checkpoint, so it can simply run again. False when it cannot: the tree or its git dir is
    /// not the recorded one, or changes outside the role cannot be put back.
    pub retryable: bool,
}

/// What the tries of one scan put back, together.
#[derive(Default)]
struct ScanSeen {
    reverted: BTreeSet<String>,
    cleared: BTreeSet<String>,
    gitfile_restored: bool,
}

enum ScanError {
    /// Out-of-scope changes that cannot be put back: trying again does not help.
    Scope(String),
    /// A git call or a file operation failed: it may work at the next try.
    Other(String),
}

impl From<String> for ScanError {
    fn from(e: String) -> Self {
        ScanError::Other(e)
    }
}

impl ScanError {
    fn text(self) -> String {
        match self {
            ScanError::Scope(e) | ScanError::Other(e) => e,
        }
    }
}

/// One try of `scan_and_snapshot`: the checkpoint and the files it changed.
fn scan_once(
    env: &GitEnv,
    wt: &WorktreeInfo,
    name: &str,
    index: &Path,
    label: &str,
    allowed: &dyn Fn(&str) -> bool,
    scratch: &[String],
    seen: &mut ScanSeen,
) -> Result<(String, Vec<FileStat>), ScanError> {
    let prev = wt.head.as_str();
    let root = wt.path.as_path();
    seen.gitfile_restored |= restore_gitfile(wt)?;
    clear_locks(&[&wt.git_dir.join("index"), &wt.git_dir.join("HEAD")]);
    let g = Git::at(env, &wt.git_dir, Some(root)).with_index(index);
    let t = tracked(&g, prev)?;
    fresh_index(&g, index, prev, &t)?;

    // 1. The ignore rules git walks by are the checkpoint's (plus approved changes).
    seen.reverted.extend(fix_tracked_ignore_files(&g, root, prev, &t, allowed)?);
    // 2. No link where git walks or writes, no repository inside the tree, nothing in a
    //    submodule folder, no name git cannot open, no new ignore file.
    let (mut removed, mut cleared) = (Vec::new(), Vec::new());
    let swept = sweep(&g, root, &t, &kept_dirs(wt), allowed, &mut removed, &mut cleared);
    seen.reverted.extend(removed);
    seen.cleared.extend(cleared);
    let w = swept?;
    let mut removed = Vec::new();
    let r = clear_tracked(root, &t, &w.ignored, true, &mut removed);
    seen.reverted.extend(removed);
    r?;
    // 3. Scope.
    for pass in 0..=PASSES {
        load_index(&g, prev, &t)?;
        g.run(&["add", "-A"], None)?;
        // The runtimes' scratch files are not the stage's: back out of the index to the checkpoint, by name.
        let staged = parse_raw(&g.run(&["diff-index", "--cached", "--raw", "-z", "--no-renames", "--no-abbrev", prev], None)?);
        let theirs: Vec<&str> = staged.iter().map(|e| e.path.as_str()).filter(|p| is_scratch(p, scratch)).collect();
        if !theirs.is_empty() {
            let mut back = vec!["reset", "-q", prev, "--"];
            back.extend(theirs);
            g.run(&back, None)?;
        }
        let changed = parse_raw(&g.run(&["diff-index", "--cached", "--raw", "-z", "--no-renames", "--no-abbrev", prev], None)?);
        let out: Vec<Raw> = changed.into_iter().filter(|e| e.gitlink() || !allowed(&e.path)).collect();
        if out.is_empty() {
            break;
        }
        if pass == PASSES {
            let paths: Vec<&str> = out.iter().map(|e| e.path.as_str()).collect();
            return Err(ScanError::Scope(format!("无法撤回越权改动：{}", list(&paths))));
        }
        revert(&g, root, prev, &out)?;
        seen.reverted.extend(out.into_iter().map(|e| e.path));
    }
    // 4. The checkpoint.
    let tree = one(&g, &["write-tree"])?;
    let prev_tree = one(&g, &["rev-parse", "--verify", "-q", &format!("{prev}^{{tree}}")])?;
    let commit = if tree == prev_tree {
        prev.to_string()
    } else {
        let c = one(&g, &["commit-tree", &tree, "-p", prev, "-m", &format!("ade: {name} {label}")])?;
        check_oid(&c)?;
        c
    };
    set_hidden_ref(&g, name, &commit)?;
    // 5. The tree as the checkpoint; the agent's own index is rebuilt from the commit (whatever
    //    it staged is dropped) and HEAD detached at it.
    check_out(env, &g, wt, &commit, scratch)?;
    // 6, 7.
    let files = changed_files(&g, prev, &commit)?;
    Ok((commit, files))
}

/// Puts the tree back to `commit` exactly (verify, after checks; prepare, after the baseline):
/// links, repositories and ignore files made since go, tracked files are rewritten where they
/// differ, untracked files outside ignored folders are deleted. Returns what was removed.
pub fn reset(env: &GitEnv, wt: &WorktreeInfo, commit: &str, index: &Path) -> Result<Vec<String>, String> {
    verify_tree(wt)?;
    check_oid(commit)?;
    let root = wt.path.as_path();
    let mut removed = Vec::new();
    if restore_gitfile(wt)? {
        removed.push(".git".to_string());
    }
    clear_locks(&[&wt.git_dir.join("index"), &wt.git_dir.join("HEAD")]);
    let g = Git::at(env, &wt.git_dir, Some(root)).with_index(index);
    let t = tracked(&g, commit)?;
    fresh_index(&g, index, commit, &t)?;
    let none = |_: &str| false;
    removed.extend(fix_tracked_ignore_files(&g, root, commit, &t, &none)?);
    // Folders that hide themselves and were not recorded go like any untracked file (and are
    // not listed, like those).
    let w = sweep(&g, root, &t, &kept_dirs(wt), &none, &mut removed, &mut Vec::new()).map_err(ScanError::text)?;
    clear_tracked(root, &t, &w.ignored, true, &mut removed)?;
    load_index(&g, commit, &t)?;
    g.run(&["update-index", "-q", "--refresh"], None)?;
    // A folder where git is to write a file, or a file where it needs a folder, goes first: git
    // would clear a folder itself, following links in it.
    for p in fields(&g.run(&["diff-files", "--name-only", "-z"], None)?) {
        let Some(ps) = parts(&p) else { continue };
        let mut full = root.to_path_buf();
        for (i, c) in ps.iter().enumerate() {
            full.push(c);
            let Ok(m) = fs::symlink_metadata(&full) else { break };
            let leaf = i + 1 == ps.len();
            if leaf && m.is_dir() && !is_link(&m) && !t.gitlinks.contains(&policy::fold(&p)) {
                fs::remove_dir_all(&full).map_err(|e| format!("删除 {p} 失败：{e}"))?;
                removed.push(p.clone());
            } else if !leaf && !m.is_dir() {
                remove_no_follow(&full).map_err(|e| format!("删除 {} 失败：{e}", full.display()))?;
                removed.push(ps[..=i].join("/"));
                break;
            }
        }
    }
    check_out(env, &g, wt, commit, &[])?;
    removed.sort();
    removed.dedup();
    Ok(removed)
}

/// Whether checks moved the tree away from `commit` (§7.5): tracked files that differ, links
/// or repositories git would walk into, and submodule folders that are not empty (all reported
/// without reading through them). Changes nothing in the tree; empty means not moved.
///
/// The private index starts without stat data every time, so every tracked file is read and
/// hashed again: a check that rewrites a file in place and puts its old size and time back
/// would pass a comparison of sizes and times.
pub fn moved(env: &GitEnv, wt: &WorktreeInfo, commit: &str, index: &Path) -> Result<Vec<String>, String> {
    verify_tree(wt)?;
    check_oid(commit)?;
    let root = wt.path.as_path();
    let g = Git::at(env, &wt.git_dir, Some(root)).with_index(index);
    let t = tracked(&g, commit)?;
    fresh_index(&g, index, commit, &t)?;
    let w = walk(&g, root, &t, &kept_dirs(wt), false)?;
    // A submodule folder with something in it (a missing one is only made again by a reset).
    let filled = gitlink_state(root, &t).into_iter().filter(|(.., m)| m.is_some()).map(|(p, ..)| p);
    let mut found: Vec<String> = w.links.into_iter().chain(w.nested).chain(filled).collect();
    clear_tracked(root, &t, &w.ignored, false, &mut found)?;
    if found.is_empty() {
        g.run(&["update-index", "-q", "--refresh"], None)?;
        found = fields(&g.run(&["diff-files", "--name-only", "-z"], None)?);
    }
    found.sort();
    found.dedup();
    Ok(found)
}

/// What a stage sees with view_changes (§9): `from` (the run's base, or the checkpoint the stage
/// started from) against the tree as it is now. Changes nothing in the tree: the diff runs
/// through a private `index` that holds the last checkpoint (the agent's own index and HEAD are
/// not consulted), untracked files are read only as small text files really inside the tree.
///
/// The runtimes' scratch files (`scratch`, §4.2) are left out of it.
pub fn view(env: &GitEnv, wt: &WorktreeInfo, from: &str, index: &Path, only: Option<&str>, scratch: &[String]) -> Result<Changes, String> {
    verify_tree(wt)?;
    check_oid(from)?;
    check_oid(&wt.head)?;
    if let Some(p) = only {
        changes::check_rel_path(p).map_err(|e| format!("path {e}"))?;
    }
    let root = wt.path.as_path();
    let g = Git::at(env, &wt.git_dir, Some(root)).with_index(index);
    let t = tracked(&g, &wt.head)?;
    fresh_index(&g, index, &wt.head, &t)?;
    let args = |extra: &[&'static str]| -> Vec<&str> {
        let mut a = vec!["diff", "-M", "--no-color", "--submodule=short", "--src-prefix=a/", "--dst-prefix=b/"];
        a.extend_from_slice(extra);
        a.push(from);
        if let Some(p) = only {
            a.extend(["--", p]);
        }
        a
    };
    let run = |extra: &[&'static str]| -> Result<String, String> { g.run(&args(extra), None).map(text) };
    let mut files = changes::parse_files(&run(&["--numstat", "-z"])?, &run(&["--name-status", "-z"])?);
    // Only what is shown is read: git is stopped once the view is full.
    let (bytes, cut) = g.run_capped(&args(&[]), None, changes::MAX_DIFF)?;
    let mut diff = text(bytes);
    let more_untracked = changes::add_untracked(&g, root, only, &mut files, &mut diff);
    without_scratch(&mut files, &mut diff, scratch);
    let full = diff.len() >= changes::MAX_DIFF;
    let truncated = changes::clip_diff(&mut diff) || cut || full;
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(Changes { git: true, branch: None, files, diff, truncated, more_untracked, reason: None })
}

// ---------------------------------------------------------------------------------------------
// Diffs and the patch (§7.5)

/// The changes between two checkpoints for the UI (base..head, or one attempt), clipped like a
/// task's changes. Commits only: nothing is read from a work tree.
pub fn diff(env: &GitEnv, common: &Path, from: &str, to: &str, only: Option<&str>) -> Changes {
    match diff_inner(env, common, from, to, only) {
        Ok(c) => c,
        Err(e) => Changes::unavailable(Some(e)),
    }
}

fn diff_inner(env: &GitEnv, common: &Path, from: &str, to: &str, only: Option<&str>) -> Result<Changes, String> {
    check_oid(from)?;
    check_oid(to)?;
    if let Some(p) = only {
        changes::check_rel_path(p).map_err(|e| format!("path {e}"))?;
    }
    let g = Git::at(env, common, None);
    let args = |extra: &[&'static str]| -> Vec<&str> {
        let mut a = vec!["diff", "-M", "--no-color", "--submodule=short", "--src-prefix=a/", "--dst-prefix=b/"];
        a.extend_from_slice(extra);
        a.extend([from, to]);
        if let Some(p) = only {
            a.extend(["--", p]);
        }
        a
    };
    let run = |extra: &[&'static str]| -> Result<String, String> { g.run(&args(extra), None).map(text) };
    let files = changes::parse_files(&run(&["--numstat", "-z"])?, &run(&["--name-status", "-z"])?);
    // Only what is shown is read: git is stopped once the view is full.
    let (bytes, cut) = g.run_capped(&args(&[]), None, changes::MAX_DIFF)?;
    let mut diff = text(bytes);
    let truncated = changes::clip_diff(&mut diff) || cut;
    Ok(Changes { git: true, branch: None, files, diff, truncated, more_untracked: 0, reason: None })
}

/// The reasons a path in a change needs the user's explicit tick (`sensitive_why`), as a plain task's flag hits name
/// them (`flag.<why>`, step 6 §4.3; the window words each by its catalog key).
pub const WHY_PROTECTED: &str = "protected";
pub const WHY_GITHUB: &str = "github";
pub const WHY_LOCKFILE: &str = "lockfile";
pub const WHY_BUILD_CONFIG: &str = "build_config";
pub const WHY_PYTHON_SHADOW: &str = "python_shadow";
/// GitHub's own configuration (workflows, CODEOWNERS, dependabot).
const GITHUB_GLOB: &str = ".github/**";

/// Why a path in the patch needs the user's explicit tick, if it does, as data: the reason (`WHY_*`) and what matched,
/// the glob, or the path itself for a file named like a Python module (no glob names it). `status` is git's for the
/// path (A, M, D or T); `facts`, what the project's checks and setup command add (`manifest::command_facts`): the
/// protected rules of the modules they start, and where they run Python.
pub fn sensitive_why(path: &str, status: &str, facts: &CommandFacts) -> Option<(&'static str, String)> {
    for g in manifest::default_protected().into_iter().chain(manifest::run_deny()).chain(facts.module_globs.iter().cloned()) {
        if policy::glob_match(&g, path) {
            return Some((WHY_PROTECTED, g));
        }
    }
    if policy::glob_match(GITHUB_GLOB, path) {
        return Some((WHY_GITHUB, GITHUB_GLOB.into()));
    }
    if let Some(g) = LOCKFILES.iter().find(|g| policy::glob_match(g, path)) {
        return Some((WHY_LOCKFILE, g.to_string()));
    }
    if let Some(g) = manifest::BUILD_CONFIG_GLOBS.iter().find(|g| policy::glob_match(g, path)) {
        return Some((WHY_BUILD_CONFIG, g.to_string()));
    }
    // A file the patch deletes takes no module's place.
    if status != "D" && python_shadow(path, facts) {
        return Some((WHY_PYTHON_SHADOW, path.to_string()));
    }
    None
}

/// The pipeline patch flag's reason for a sensitive path (`sensitive_why`), as the run view shows it.
fn sensitive(path: &str, status: &str, facts: &CommandFacts) -> Option<String> {
    let (why, matched) = sensitive_why(path, status, facts)?;
    Some(match why {
        WHY_PROTECTED => format!("受保护的路径（{matched}）"),
        WHY_GITHUB => "GitHub 配置（.github）".into(),
        WHY_LOCKFILE => "依赖锁文件".into(),
        WHY_BUILD_CONFIG => BUILD_CONFIG_REASON.into(),
        _ => PYTHON_SHADOW_REASON.into(),
    })
}

/// Whether Python would import `path` in place of a module a check may load (GP-01): a module
/// file (`NAME.py` or another of `manifest::PYTHON_MODULE_SUFFIXES`) or a package's
/// `NAME/__init__.py`, right in a folder a command runs in (`facts.dirs`, the top among them),
/// where NAME is a standard library module (`manifest::PYTHON_STDLIB_MODULES`), one a command
/// starts with `-m` (`facts.modules`), or one such a module imports as it starts
/// (`manifest::PYTHON_RUNNER_IMPORTS`: pytest's `pluggy`). Python looks in the folder the check
/// runs in first, so the file runs instead of the module, from the check itself or from the test
/// runner it starts (`unittest` imports `difflib`). The folder compares as Windows compares names;
/// NAME and its ending as Python compares them, exactly (`Difflib.py` is no `difflib`). Not seen:
/// a file named like another package the runner imports (one of its plugins).
fn python_shadow(path: &str, facts: &CommandFacts) -> bool {
    let parts: Vec<&str> = path.split('/').collect();
    let (name, folder) = match module_name(parts[parts.len() - 1]) {
        Some("__init__") if parts.len() > 1 => (parts[parts.len() - 2], &parts[..parts.len() - 2]),
        Some(name) => (name, &parts[..parts.len() - 1]),
        None => return false,
    };
    let folder = policy::fold(&folder.join("/"));
    let imported = |m: &String| manifest::PYTHON_RUNNER_IMPORTS.iter().any(|(runner, imports)| runner == m && imports.contains(&name));
    let known = manifest::PYTHON_STDLIB_MODULES.contains(&name) || facts.modules.iter().any(|m| m == name || imported(m));
    known && facts.dirs.iter().any(|d| policy::fold(d) == folder)
}

/// The module a file holds for Python, if it holds one: its name up to the first dot, when the
/// name ends in one of `manifest::PYTHON_MODULE_SUFFIXES` (a tag may stand before the ending, as
/// in an extension module's `re.cp314-win_amd64.pyd`).
fn module_name(file: &str) -> Option<&str> {
    let (name, ending) = file.split_at(file.find('.')?);
    let module = !name.is_empty() && manifest::PYTHON_MODULE_SUFFIXES.iter().any(|s| ending.ends_with(s));
    module.then_some(name)
}

/// git's C-style quoting of a path (`"a\tb"`, octal bytes); other text is returned as is.
fn unquote(s: &str) -> String {
    let Some(inner) = s.strip_prefix('"').and_then(|t| t.strip_suffix('"')) else { return s.to_string() };
    let b = inner.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'\\' || i + 1 == b.len() {
            out.push(b[i]);
            i += 1;
            continue;
        }
        let c = b[i + 1];
        let octal = |j: usize| b.get(j).filter(|d| (b'0'..=b'7').contains(d)).map(|d| d - b'0');
        match c {
            b'a' => out.push(7),
            b'b' => out.push(8),
            b't' => out.push(b'\t'),
            b'n' => out.push(b'\n'),
            b'v' => out.push(11),
            b'f' => out.push(12),
            b'r' => out.push(b'\r'),
            b'0'..=b'3' if octal(i + 2).is_some() && octal(i + 3).is_some() => {
                out.push((c - b'0') * 64 + octal(i + 2).unwrap_or(0) * 8 + octal(i + 3).unwrap_or(0));
                i += 4;
                continue;
            }
            _ => out.push(c),
        }
        i += 2;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The path of a `+++ ` line (git adds a tab after a name with a space in it).
fn target_path(rest: &[u8]) -> Option<String> {
    let s = String::from_utf8_lossy(rest);
    let s = s.strip_suffix('\t').unwrap_or(&s);
    if s == "/dev/null" {
        return None;
    }
    let p = unquote(s);
    Some(p.strip_prefix("b/").unwrap_or(&p).to_string())
}

/// `@@ -a[,b] +c[,d] @@` → (a, b, c, d).
fn hunk_ranges(l: &[u8]) -> Option<(u32, u32, u32, u32)> {
    let s = String::from_utf8_lossy(l);
    let mut it = s.split(' ');
    it.next()?;
    let count = |r: &str| -> Option<(u32, u32)> {
        let mut p = r.splitn(2, ',');
        let start = p.next()?.parse().ok()?;
        let n = match p.next() {
            Some(n) => n.parse().ok()?,
            None => 1,
        };
        Some((start, n))
    };
    let (old_start, old) = count(it.next()?.strip_prefix('-')?)?;
    let (start, new) = count(it.next()?.strip_prefix('+')?)?;
    Some((old_start, old, start, new))
}

/// `@@ -a[,b] +c[,d] @@` → (b, d, c).
fn hunk_header(l: &[u8]) -> Option<(u32, u32, u32)> {
    hunk_ranges(l).map(|(_, old, start, new)| (old, new, start))
}

/// The added lines of one file that get a flag, numbered in the new file (at most
/// `MAX_FLAG_LINES` of each kind).
#[derive(Debug, Default, PartialEq)]
struct LineMarks {
    /// Hidden characters or a lone CR (`FlagKind::HiddenChars`).
    hidden: Vec<u32>,
    /// A call that ends the process (`FlagKind::ProcessExit`; in a test file, one that is not
    /// `CAUGHT_IN_TESTS`).
    exits: Vec<u32>,
    /// Too long to read in one look, or a long run of blank characters (`FlagKind::WideLine`).
    wide: Vec<u32>,
}

impl LineMarks {
    fn flags(self) -> Vec<FlagKind> {
        let mut out = Vec::new();
        if !self.hidden.is_empty() {
            out.push(FlagKind::HiddenChars { lines: self.hidden });
        }
        if !self.exits.is_empty() {
            out.push(FlagKind::ProcessExit { lines: self.exits });
        }
        if !self.wide.is_empty() {
            out.push(FlagKind::WideLine { lines: self.wide });
        }
        out
    }
}

/// The added lines that get a flag, per path. Hunks are followed by their line counts, so no
/// content line is taken for a header.
fn line_marks(patch: &[u8]) -> BTreeMap<String, LineMarks> {
    let mut out: BTreeMap<String, LineMarks> = BTreeMap::new();
    // The file, and whether it is a test file (a test runner catches some exits, `CAUGHT_IN_TESTS`).
    let mut path: Option<(String, bool)> = None;
    let (mut old_left, mut new_left, mut line) = (0u32, 0u32, 0u32);
    for l in patch.split(|&b| b == b'\n') {
        if old_left > 0 || new_left > 0 {
            match l.first() {
                Some(b'+') => {
                    if let Some((p, test)) = &path {
                        // One CR at the end is the line's CR+LF end; a CR anywhere else is a lone CR,
                        // which a terminal draws as going back to the start of the line: hidden, as
                        // the window marks it (src/hidden.ts revealLine).
                        let text = String::from_utf8_lossy(&l[1..]);
                        let body = text.strip_suffix('\r').unwrap_or(&text);
                        let hidden = body.contains('\r') || has_hidden(body);
                        let exits = ends_process(body, *test);
                        let wide = wide_line(body);
                        if hidden || exits || wide {
                            let m = out.entry(p.clone()).or_default();
                            for (marked, lines) in [(hidden, &mut m.hidden), (exits, &mut m.exits), (wide, &mut m.wide)] {
                                if marked && lines.len() < MAX_FLAG_LINES {
                                    lines.push(line);
                                }
                            }
                        }
                    }
                    line += 1;
                    new_left = new_left.saturating_sub(1);
                }
                Some(b'-') => old_left = old_left.saturating_sub(1),
                Some(b'\\') => {}
                // Context (an empty line is context when diff.suppressBlankEmpty is set).
                _ => {
                    old_left = old_left.saturating_sub(1);
                    new_left = new_left.saturating_sub(1);
                    line += 1;
                }
            }
            continue;
        }
        if l.starts_with(b"diff --git ") {
            path = None;
        } else if let Some(rest) = l.strip_prefix(b"+++ ") {
            path = target_path(rest).map(|p| {
                let test = TEST_GLOBS.iter().any(|g| policy::glob_match(g, &p));
                (p, test)
            });
        } else if l.starts_with(b"@@ ") {
            if let Some((o, n, start)) = hunk_header(l) {
                (old_left, new_left, line) = (o, n, start);
            }
        }
    }
    out
}

/// Step 6 (docs/anti-laziness-spec.md §4.3): the patch flags a plain task's change since its start earns, by the pipeline's
/// own rules over the `start..now` diff (`statuses`: git's A, M, D or T per path): a sensitive file (by its reason,
/// `sensitive_why`: protected, GitHub configuration, a lockfile, build configuration, a Python module's name), a call that
/// ends the process and hidden characters, each as (path, line, kind, data: what matched, the glob or the path, or
/// `path:line`; never words). A sensitive file is line 0. Test and test-config edits are the verdict's `tests_changed`.
pub fn plain_flags(diff: &[u8], statuses: &[(String, String)], facts: &CommandFacts) -> Vec<(String, u32, &'static str, String)> {
    let mut out = vec![];
    for (path, status) in statuses {
        if let Some((why, matched)) = sensitive_why(path, status, facts) {
            out.push((path.clone(), 0, why, matched));
        }
    }
    for (path, m) in line_marks(diff) {
        for line in m.exits {
            out.push((path.clone(), line, "process_exit", format!("{path}:{line}")));
        }
        for line in m.hidden {
            out.push((path.clone(), line, "hidden_chars", format!("{path}:{line}")));
        }
    }
    out
}

/// Whether an added line calls one of `PROCESS_EXIT_CALLS` (in a test file, one that is not
/// `CAUGHT_IN_TESTS`).
fn ends_process(line: &str, test: bool) -> bool {
    let text = exit_text(line);
    PROCESS_EXIT_CALLS.iter().flat_map(|(_, calls)| calls.iter()).filter(|call| !(test && CAUGHT_IN_TESTS.contains(*call))).any(|call| {
        let (starts_name, ends_name) = (call.starts_with(name_char), call.ends_with(name_char));
        text.match_indices(call).any(|(at, _)| (!starts_name || !text[..at].ends_with(name_char)) && (!ends_name || !text[at + call.len()..].starts_with(name_char)))
    })
}

/// A character of a name in the languages of `PROCESS_EXIT_CALLS`.
fn name_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '$'
}

/// The quotes a name may be written in as text: `process['exit']`, `require("process")`.
const NAME_QUOTES: &[char] = &['\'', '"', '`'];
/// JavaScript's prefix for a module of Node's own: `require('node:process')` is `process`.
const NODE_MODULE_PREFIX: &str = "node:";

/// A line as `ends_process` reads it: hidden characters shown as the window shows them, only the
/// blanks that stand between two names kept (one each), then the names written as quoted text
/// read as names (`literal_names`).
fn exit_text(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut blank = false;
    for c in reveal_hidden(line).0.chars() {
        if c.is_whitespace() {
            blank = true;
            continue;
        }
        if blank && name_char(c) && out.ends_with(name_char) {
            out.push(' ');
        }
        blank = false;
        out.push(c);
    }
    literal_names(&out)
}

/// `text` with each way of reaching a name through quoted text written as the name (A4-3):
/// JavaScript's optional `?.` as `.`; `x['name']` (any of `NAME_QUOTES`) as `x.name`;
/// `require('name')` and `require('node:name')` as `name`; Python's `getattr(x,'name')` as
/// `x.name`. Only a quoted name (name characters, nothing else) is read this way.
fn literal_names(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    // The quoted name that starts at `i` and what follows it: (name, index after the closing quote).
    let quoted = |i: usize| -> Option<(String, usize)> {
        let q = *chars.get(i).filter(|c| NAME_QUOTES.contains(c))?;
        let len = chars[i + 1..].iter().take_while(|c| name_char(**c) || **c == ':').count();
        (len > 0 && chars.get(i + 1 + len) == Some(&q)).then(|| (chars[i + 1..i + 1 + len].iter().collect(), i + 2 + len))
    };
    let word_at = |i: usize, w: &str| -> bool {
        let w: Vec<char> = w.chars().collect();
        chars.get(i..i + w.len()) == Some(&w[..]) && (i == 0 || !name_char(chars[i - 1]))
    };
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '?' && chars.get(i + 1) == Some(&'.') {
            out.push('.');
            i += 2;
            continue;
        }
        if chars[i] == '[' {
            if let Some((name, end)) = quoted(i + 1).filter(|(n, end)| !n.contains(':') && chars.get(*end) == Some(&']')) {
                out.push('.');
                out.push_str(&name);
                i = end + 1;
                continue;
            }
        }
        if word_at(i, "require(") {
            if let Some((name, end)) = quoted(i + 8).filter(|(_, end)| chars.get(*end) == Some(&')')) {
                let name = name.strip_prefix(NODE_MODULE_PREFIX).unwrap_or(&name);
                if !name.contains(':') {
                    out.push_str(name);
                    i = end + 1;
                    continue;
                }
            }
        }
        if word_at(i, "getattr(") {
            let from = i + 8;
            let len = chars[from..].iter().take_while(|c| name_char(**c) || **c == '.').count();
            if len > 0 && chars.get(from + len) == Some(&',') {
                if let Some((name, end)) = quoted(from + len + 1).filter(|(n, end)| !n.contains(':') && chars.get(*end) == Some(&')')) {
                    out.extend(&chars[from..from + len]);
                    out.push('.');
                    out.push_str(&name);
                    i = end + 1;
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// Whether an added line is one a reader may not see to its end (W10): longer than
/// `WIDE_LINE_CHARS`, or holding a run of at least `BLANK_RUN_CHARS` of `BLANK_CHARS`, which
/// `WRAPPING_BLANKS` neither end nor lengthen.
fn wide_line(line: &str) -> bool {
    let (mut chars, mut run) = (0usize, 0usize);
    for c in line.chars() {
        chars += 1;
        if BLANK_CHARS.iter().any(|&(lo, hi)| (lo..=hi).contains(&(c as u32))) {
            run += 1;
            if run >= BLANK_RUN_CHARS {
                return true;
            }
        } else if !WRAPPING_BLANKS.contains(&c) {
            run = 0;
        }
    }
    chars > WIDE_LINE_CHARS
}

// ---------------------------------------------------------------------------------------------
// The stored patch, file by file

/// One `diff --git` part of a patch: bytes `start..end`.
struct Section {
    path: String,
    start: usize,
    end: usize,
    /// It carries binary data (`GIT binary patch`).
    binary: bool,
}

/// The path a `diff --git a/<p> b/<p>` line names (`rest` is what follows `diff --git `). The
/// patch has no renames, so both names are the same and the line divides in the middle whatever
/// the name holds (a space, " b/"); a name git quoted is quoted on both sides.
fn header_path(rest: &[u8]) -> Option<String> {
    let s = String::from_utf8_lossy(rest);
    if s.starts_with('"') {
        // The first name ends at the first quote that no backslash precedes.
        let b = s.as_bytes();
        let mut i = 1;
        while i < b.len() && b[i] != b'"' {
            i += if b[i] == b'\\' { 2 } else { 1 };
        }
        let (first, second) = (s.get(..=i)?, s.get(i + 1..)?.strip_prefix(' ')?);
        let (a, b) = (unquote(first), unquote(second));
        let p = a.strip_prefix("a/")?;
        (b.strip_prefix("b/") == Some(p)).then(|| p.to_string())
    } else {
        // "a/" P " b/" P
        let n = s.len().checked_sub(5).filter(|n| n % 2 == 0)? / 2;
        let p = s.get(2..2 + n)?;
        (s.starts_with("a/") && s.get(2 + n..5 + n) == Some(" b/") && s.get(5 + n..) == Some(p)).then(|| p.to_string())
    }
}

/// The parts of a patch, in its order. Hunks are followed by their line counts, so no line of
/// a file's content is taken for a header.
fn sections(patch: &[u8]) -> Vec<Section> {
    let mut out: Vec<Section> = Vec::new();
    let (mut old_left, mut new_left) = (0u32, 0u32);
    let mut pos = 0;
    for line in patch.split_inclusive(|&b| b == b'\n') {
        let l = line.strip_suffix(b"\n").unwrap_or(line);
        if old_left > 0 || new_left > 0 {
            match l.first() {
                Some(b'+') => new_left = new_left.saturating_sub(1),
                Some(b'-') => old_left = old_left.saturating_sub(1),
                Some(b'\\') => {}
                _ => {
                    old_left = old_left.saturating_sub(1);
                    new_left = new_left.saturating_sub(1);
                }
            }
        } else if let Some(rest) = l.strip_prefix(b"diff --git ") {
            if let Some(last) = out.last_mut() {
                last.end = pos;
            }
            // A line the rule above cannot read is shown as it is, so it matches no file.
            let path = header_path(rest).unwrap_or_else(|| String::from_utf8_lossy(rest).into_owned());
            out.push(Section { path, start: pos, end: patch.len(), binary: false });
        } else if l.starts_with(b"@@ ") {
            if let Some((_, old, _, new)) = hunk_ranges(l) {
                (old_left, new_left) = (old, new);
            }
        } else if l == b"GIT binary patch" || l.starts_with(b"Binary files ") {
            if let Some(last) = out.last_mut() {
                last.binary = true;
            }
        }
        pos += line.len();
    }
    out
}

/// One file of a patch as it is shown: its parts one after the other (a file that changed its
/// type has two), binary data left out. Returns (path, text bytes, binary).
fn shown_files(patch: &[u8]) -> Vec<(String, Vec<u8>, bool)> {
    let mut out: Vec<(String, Vec<u8>, bool)> = Vec::new();
    for s in sections(patch) {
        let mut part = &patch[s.start..s.end];
        if s.binary {
            // The header lines stay; the data is not text.
            let mark = b"\nGIT binary patch\n";
            if let Some(i) = part.windows(mark.len()).position(|w| w == mark) {
                part = &part[..=i];
            }
        }
        match out.last_mut() {
            Some((path, bytes, binary)) if *path == s.path => {
                bytes.extend_from_slice(part);
                *binary |= s.binary;
            }
            _ => out.push((s.path, part.to_vec(), s.binary)),
        }
    }
    out
}

/// Divides one file's diff into pages of at most `max` bytes, at line ends. Every page is a
/// diff that reads on its own: it starts with the file's header lines, and a page that begins
/// inside a hunk gets a hunk header for the lines that are left, so the line numbers stay
/// right. A line longer than `max` is on a page of its own.
fn paginate(view: &[u8], max: usize) -> Vec<String> {
    let mut pages: Vec<Vec<u8>> = Vec::new();
    let mut cur: Vec<u8> = Vec::new();
    // `cur` holds a line that is not a header line (a page is not ended on header lines alone).
    let mut body = false;
    let mut head: Vec<u8> = Vec::new();
    let mut in_head = false;
    // Lines left in the hunk, and the number of the next line on each side.
    let (mut old_left, mut new_left, mut old_next, mut new_next) = (0u32, 0u32, 0u32, 0u32);
    for line in view.split_inclusive(|&b| b == b'\n') {
        let l = line.strip_suffix(b"\n").unwrap_or(line);
        let in_hunk = old_left > 0 || new_left > 0;
        let starts_file = !in_hunk && l.starts_with(b"diff --git ");
        let starts_hunk = !in_hunk && l.starts_with(b"@@ ");
        if starts_file {
            in_head = true;
            head.clear();
        } else if starts_hunk {
            in_head = false;
        }
        // "\ No newline at end of file" stays with the line it is about.
        let full = l.first() != Some(&b'\\') && cur.len() + line.len() > max;
        if full && ((starts_file && !cur.is_empty()) || (!in_head && body)) {
            pages.push(std::mem::take(&mut cur));
            cur.extend_from_slice(&head);
            body = false;
            if in_hunk {
                // A range of no lines is written with the line before it.
                let at = |next: u32, left: u32| if left == 0 { next.saturating_sub(1) } else { next };
                cur.extend_from_slice(format!("@@ -{},{} +{},{} @@\n", at(old_next, old_left), old_left, at(new_next, new_left), new_left).as_bytes());
            }
        }
        if in_head {
            head.extend_from_slice(line);
            if !line.ends_with(b"\n") {
                head.push(b'\n');
            }
        }
        cur.extend_from_slice(line);
        body |= !in_head;
        if in_hunk {
            match l.first() {
                Some(b'+') => (new_left, new_next) = (new_left.saturating_sub(1), new_next.saturating_add(1)),
                Some(b'-') => (old_left, old_next) = (old_left.saturating_sub(1), old_next.saturating_add(1)),
                Some(b'\\') => {}
                _ => {
                    (old_left, old_next) = (old_left.saturating_sub(1), old_next.saturating_add(1));
                    (new_left, new_next) = (new_left.saturating_sub(1), new_next.saturating_add(1));
                }
            }
        } else if starts_hunk {
            if let Some((old_start, old, new_start, new)) = hunk_ranges(l) {
                (old_left, new_left) = (old, new);
                old_next = if old == 0 { old_start.saturating_add(1) } else { old_start };
                new_next = if new == 0 { new_start.saturating_add(1) } else { new_start };
            }
        }
    }
    if !cur.is_empty() {
        pages.push(cur);
    }
    pages.into_iter().map(text).collect()
}

/// One file of the stored patch, as the decision view lists it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PatchFileInfo {
    pub path: String,
    /// Bytes of its diff as text (binary data left out).
    pub bytes: u64,
    /// The patch carries binary data for it: its text is the header lines only.
    pub binary: bool,
    /// Pages `patch_file` serves it in: 1 unless its diff is larger than one view.
    pub pages: u32,
    /// Its whole diff is in the text `patch_view` returned.
    pub in_diff: bool,
}

/// The stored patch as the decision view opens it.
#[derive(Debug, Clone, PartialEq)]
pub struct PatchText {
    /// At most `changes::MAX_DIFF` bytes: in patch order, every file whose whole diff still
    /// fits. A file is in it whole or not at all.
    pub diff: String,
    /// `diff` does not hold every file (see `PatchFileInfo::in_diff`).
    pub truncated: bool,
    pub files: Vec<PatchFileInfo>,
}

/// One page of one file's diff.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PatchFilePage {
    pub path: String,
    /// 0-based.
    pub page: u32,
    pub pages: u32,
    pub diff: String,
    pub binary: bool,
}

/// What the decision view shows of a patch (`read_patch` bytes): the text it opens with, and
/// for every file whether that text holds it. A file that is not in it is served by
/// `patch_file`, so every file of a patch that can be applied can be shown.
pub fn patch_view(patch: &[u8]) -> PatchText {
    let mut diff = String::new();
    let mut files = Vec::new();
    for (path, bytes, binary) in shown_files(patch) {
        let pages = paginate(&bytes, changes::MAX_DIFF);
        let in_diff = pages.len() == 1 && diff.len() + pages[0].len() <= changes::MAX_DIFF;
        if in_diff {
            diff.push_str(&pages[0]);
        }
        files.push(PatchFileInfo { path, bytes: bytes.len() as u64, binary, pages: pages.len() as u32, in_diff });
    }
    PatchText { diff, truncated: files.iter().any(|f| !f.in_diff), files }
}

/// Page `page` (0-based) of the diff of `path` in a patch (`read_patch` bytes).
pub fn patch_file(patch: &[u8], path: &str, page: u32) -> Result<PatchFilePage, String> {
    let (path, bytes, binary) = shown_files(patch).into_iter().find(|(p, ..)| p == path).ok_or("补丁里没有这个文件")?;
    let mut pages = paginate(&bytes, changes::MAX_DIFF);
    let count = pages.len() as u32;
    if page >= count {
        return Err(format!("这个文件的改动只有 {count} 页"));
    }
    Ok(PatchFilePage { path, page, pages: count, diff: pages.swap_remove(page as usize), binary })
}

/// Builds the run's patch `base..head` (binary-safe, full ids, no renames, fixed prefixes, no
/// colour), writes it to `out` atomically and flags what needs the user's explicit tick. The
/// project's checks and setup command decide part of the flags (`manifest::command_facts`): the
/// files that would run in place of a module they start, and the Python files named like a
/// module in a folder they run in (GP-01).
///
/// Git is stopped once the patch is past `MAX_PATCH_BYTES`: such a patch is never applied, so
/// it is neither held in memory nor stored (`PatchInfo::too_large`; `out` is removed). Its file
/// list and the flags that do not need its text are still returned.
///
/// Step 6 (docs/anti-laziness-spec.md §4.3): with `scan`, the evidence rules read the patch beside its line marks
/// (`patch_evidence`): escalate-mode hits become `FlagKind::Evidence` flags, block and advise ones `PatchInfo.hits`.
#[allow(clippy::too_many_arguments)]
pub fn build_project_patch(env: &GitEnv, common: &Path, base: &str, head: &str, out: &Path, checks: &[Check], setup: Option<&str>, scan: Option<&PatchScan>) -> Result<PatchInfo, String> {
    build_patch_with(env, common, base, head, out, &manifest::project_command_facts(checks, setup), scan)
}

/// `build_project_patch` for a caller that knows of the project's commands only `protected`, the
/// protected rules they add to the defaults (`manifest::project_module_globs`): the commands are
/// taken to run at the top of the tree, and there only the standard library's module names are
/// looked for.
pub fn build_patch(env: &GitEnv, common: &Path, base: &str, head: &str, out: &Path, protected: &[String]) -> Result<PatchInfo, String> {
    build_patch_with(env, common, base, head, out, &CommandFacts { module_globs: protected.to_vec(), dirs: vec![String::new()], modules: Vec::new() }, None)
}

fn build_patch_with(env: &GitEnv, common: &Path, base: &str, head: &str, out: &Path, facts: &CommandFacts, scan: Option<&PatchScan>) -> Result<PatchInfo, String> {
    check_oid(base)?;
    check_oid(head)?;
    let g = Git::at(env, common, None);
    let args = ["diff", "--binary", "--full-index", "--no-renames", "--no-color", "--submodule=short", "--src-prefix=a/", "--dst-prefix=b/", base, head];
    let (bytes, too_large) = g.run_capped(&args, None, MAX_PATCH_BYTES as usize)?;
    let raw = parse_raw(&g.run(&["diff", "--raw", "-z", "--no-renames", "--no-abbrev", base, head], None)?);
    let num = parse_numstat(&g.run(&["diff", "--numstat", "-z", "--no-renames", base, head], None)?);
    let files = file_stats(&raw, &num);
    let mut marks = if too_large { BTreeMap::new() } else { line_marks(&bytes) };
    // A file whose diff does not fit one view: it can only be read page by page.
    let mut large: HashMap<String, u64> =
        if too_large { HashMap::new() } else { patch_view(&bytes).files.into_iter().filter(|f| f.pages > 1).map(|f| (f.path, f.bytes)).collect() };
    let mut flags = Vec::new();
    for r in &raw {
        let p = &r.path;
        let mut flag = |kind| flags.push(PatchFlag { path: p.clone(), kind });
        if let Some(reason) = sensitive(p, &r.status, facts) {
            flag(FlagKind::Sensitive { reason });
        }
        let is_test = TEST_GLOBS.iter().chain(TEST_CONFIG_GLOBS).any(|g| policy::glob_match(g, p));
        if is_test && r.in_base() && matches!(r.status.as_str(), "M" | "D" | "T") {
            flag(FlagKind::ExistingTestChanged);
        }
        if r.symlink() {
            flag(FlagKind::Symlink);
        }
        if num.get(p) == Some(&None) {
            flag(FlagKind::Binary);
        }
        for kind in marks.remove(p).map(LineMarks::flags).unwrap_or_default() {
            flag(kind);
        }
        if let Some(bytes) = large.remove(p) {
            flag(FlagKind::LargeDiff { bytes });
        }
    }
    // A header the raw list does not name still gets its flags, under the name git printed.
    for (p, m) in marks {
        flags.extend(m.flags().into_iter().map(|kind| PatchFlag { path: p.clone(), kind }));
    }
    for (p, bytes) in large {
        flags.push(PatchFlag { path: p, kind: FlagKind::LargeDiff { bytes } });
    }
    let (additions, deletions) = (files.iter().map(|f| f.additions).sum(), files.iter().map(|f| f.deletions).sum());
    if too_large {
        if fs::symlink_metadata(out).is_ok() {
            remove_no_follow(out).map_err(|e| format!("删除旧补丁失败：{e}"))?;
        }
        // The size was not measured past the limit: one more than it stands for "larger".
        return Ok(PatchInfo { sha256: String::new(), base: base.into(), head: head.into(), bytes: MAX_PATCH_BYTES + 1, files, additions, deletions, flags, too_large, hits: vec![] });
    }
    let mut hits = Vec::new();
    if let Some(s) = scan {
        let added: Vec<String> = raw.iter().filter(|r| r.status == "A").map(|r| r.path.clone()).collect();
        let (h, f) = patch_evidence(s, &bytes, &added);
        hits = h;
        flags.extend(f);
    }
    let mut tmp = out.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    write_synced(&tmp, &bytes).and_then(|_| fs::rename(&tmp, out)).map_err(|e| format!("保存补丁失败：{e}"))?;
    Ok(PatchInfo { sha256: crate::sha256_hex(&bytes), base: base.into(), head: head.into(), bytes: bytes.len() as u64, files, additions, deletions, flags, too_large, hits })
}

// ---------------------------------------------------------------------------------------------
// Step 6: evidence in pipelines (docs/anti-laziness-spec.md §4.3, §4.6, §4.7)

/// How the final patch is read by the evidence rules (§4.3).
pub struct PatchScan<'a> {
    pub rules: &'a Rules,
    /// The run's scaffold switch (D15): stub rules only advise.
    pub scaffold: bool,
    /// The lines the last change declared intended: they carry the implementer's reason and act as escalate hits.
    pub intended: &'a [Intended],
    /// The line rules read the patch's lines (false only with the debug switch `detectors`, §6.4).
    pub line_rules: bool,
}

/// The evidence rules over a patch (`--no-renames`), every line the run's own (`added`: the paths it adds): the block-mode
/// and advise-mode hits, and one `FlagKind::Evidence` flag per path for the escalate-mode ones, the lines declared
/// intended among them, with their rules and lines (a file's own finding, line 0, names no line).
pub fn patch_evidence(s: &PatchScan, patch: &[u8], added: &[String]) -> (Vec<Hit>, Vec<PatchFlag>) {
    let cx = ScanCtx { scaffold: s.scaffold, ..Default::default() };
    let mut found = evidence::scan_diff(s.rules, patch, added, &|p| !added.iter().any(|a| a == p), &cx).hits;
    if !s.line_rules {
        pipeline::drop_line_rule_hits(s.rules, &mut found);
    }
    pipeline::mark_intended(&mut found, s.intended);
    let mut flagged: BTreeMap<String, (BTreeSet<String>, BTreeSet<u32>)> = BTreeMap::new();
    let mut hits = Vec::new();
    for h in found {
        if h.mode == Mode::Escalate {
            let (rules, lines) = flagged.entry(h.path.clone()).or_default();
            rules.insert(h.rule.clone());
            if h.line > 0 {
                lines.insert(h.line);
            }
        } else {
            hits.push(h);
        }
    }
    let flags = flagged.into_iter().map(|(path, (rules, lines))| PatchFlag { path, kind: FlagKind::Evidence { rules: rules.into_iter().collect(), lines: lines.into_iter().collect() } }).collect();
    (hits, flags)
}

/// The change between two commits as the evidence rules read it (§4.6): `git diff -U3 -M` (renames found), at most
/// `MAX_PATCH_BYTES` of it (`cut`: the rest was not read), and the paths added since `from`.
pub struct ChangeDiff {
    pub diff: Vec<u8>,
    pub new_files: Vec<String>,
    pub cut: bool,
}

pub fn change_diff(env: &GitEnv, common: &Path, from: &str, to: &str) -> Result<ChangeDiff, String> {
    check_oid(from)?;
    check_oid(to)?;
    let g = Git::at(env, common, None);
    let (diff, cut) = g.run_capped(&["diff", "-U3", "-M", "--no-color", "--submodule=short", "--src-prefix=a/", "--dst-prefix=b/", from, to], None, MAX_PATCH_BYTES as usize)?;
    let new_files = fields(&g.run(&["diff", "--name-only", "-z", "-M", "--diff-filter=A", from, to], None)?);
    Ok(ChangeDiff { diff, new_files, cut })
}

/// A file's part of a diff as the review gate reads it (§4.7): its path (a deleted file's at the base), whether git shows
/// it as binary, and its hunks with where each stands in the text.
#[derive(Debug, Clone, PartialEq)]
pub struct HunkFile {
    pub path: String,
    pub binary: bool,
    pub hunks: Vec<HunkAt>,
}

/// One hunk: its lines in the new file, and the characters of the text it takes, `[from, to)`, from its header to its
/// last line.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct HunkAt {
    pub span: Span,
    pub chars: (usize, usize),
}

/// The files and hunks of a unified diff as git writes it (`view_changes`' text included: what comes before the first
/// `diff --git` is left aside). Hunks are followed by their line counts, so no line of a file is taken for a header.
pub fn diff_hunks(text: &str) -> Vec<HunkFile> {
    let mut out: Vec<HunkFile> = Vec::new();
    let (mut old_left, mut new_left) = (0u32, 0u32);
    let mut old_path: Option<String> = None;
    let mut pos = 0usize;
    for line in text.split_inclusive('\n') {
        let start = pos;
        pos += line.chars().count();
        let l = line.strip_suffix('\n').unwrap_or(line);
        let l = l.strip_suffix('\r').unwrap_or(l);
        if old_left > 0 || new_left > 0 {
            match l.as_bytes().first() {
                Some(b'+') => new_left = new_left.saturating_sub(1),
                Some(b'-') => old_left = old_left.saturating_sub(1),
                Some(b'\\') => {}
                _ => {
                    old_left = old_left.saturating_sub(1);
                    new_left = new_left.saturating_sub(1);
                }
            }
            if let Some(h) = out.last_mut().and_then(|f| f.hunks.last_mut()) {
                h.chars.1 = pos;
            }
            continue;
        }
        if let Some(rest) = l.strip_prefix("diff --git ") {
            out.push(HunkFile { path: header_path(rest.as_bytes()).unwrap_or_default(), binary: false, hunks: vec![] });
            old_path = None;
            continue;
        }
        let Some(f) = out.last_mut() else { continue };
        if let Some(p) = l.strip_prefix("rename to ") {
            f.path = unquote(p);
        } else if l.starts_with("Binary files ") || l.starts_with("GIT binary patch") {
            f.binary = true;
        } else if let Some(rest) = l.strip_prefix("--- ") {
            let p = unquote(rest.strip_suffix('\t').unwrap_or(rest));
            old_path = p.strip_prefix("a/").map(str::to_string);
        } else if let Some(rest) = l.strip_prefix("+++ ") {
            if let Some(p) = target_path(rest.as_bytes()).or_else(|| old_path.take()) {
                f.path = p;
            }
        } else if l.starts_with("@@ ") {
            if let Some((_, old, start_new, new)) = hunk_ranges(l.as_bytes()) {
                (old_left, new_left) = (old, new);
                f.hunks.push(HunkAt { span: Span { start: start_new, count: new }, chars: (start, pos) });
            }
        }
    }
    out
}

/// The changed files of `base`..`head` as the review gate reads them (§4.7): the diff as `view_changes` shows it (renames
/// found; at most `MAX_PATCH_BYTES` of it), and each file's size at the head (a deleted one's at the base).
pub fn review_files(env: &GitEnv, common: &Path, base: &str, head: &str) -> Result<Vec<ReviewFile>, String> {
    check_oid(base)?;
    check_oid(head)?;
    let g = Git::at(env, common, None);
    let (bytes, _) = g.run_capped(&["diff", "-M", "--no-color", "--submodule=short", "--src-prefix=a/", "--dst-prefix=b/", base, head], None, MAX_PATCH_BYTES as usize)?;
    let sizes = |rev: &str| -> Result<HashMap<String, u64>, String> {
        let listed = g.run(&["ls-tree", "-r", "-l", "-z", rev], None)?;
        Ok(fields(&listed)
            .into_iter()
            .filter_map(|e| {
                let (meta, path) = e.split_once('\t')?;
                Some((path.to_string(), meta.split_whitespace().nth(3)?.parse().ok()?))
            })
            .collect())
    };
    let (at_head, at_base) = (sizes(head)?, sizes(base)?);
    Ok(diff_hunks(&text(bytes))
        .into_iter()
        .map(|f| {
            let bytes = at_head.get(&f.path).or_else(|| at_base.get(&f.path)).copied().unwrap_or(0);
            ReviewFile { path: f.path, binary: f.binary, bytes, hunks: f.hunks.into_iter().map(|h| h.span).collect() }
        })
        .collect())
}

/// Writes a file and has the disk hold it before returning.
fn write_synced(p: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut f = fs::File::create(p)?;
    f.write_all(bytes)?;
    f.sync_all()
}

/// The stored patch, if its bytes still have the recorded sha256.
pub fn read_patch(path: &Path, sha256: &str) -> Result<Vec<u8>, String> {
    let bytes = fs::read(path).map_err(|e| format!("读取补丁失败：{e}"))?;
    if crate::sha256_hex(&bytes) != sha256 {
        return Err("改动刚刚变了，请重新查看".into());
    }
    Ok(bytes)
}

// ---------------------------------------------------------------------------------------------
// Applying, keeping, removing (§7.6)

#[derive(Debug, Clone, PartialEq)]
pub enum ApplyError {
    /// Not attempted, nothing written: why.
    Refused(String),
    /// `git apply --check` failed, nothing written: the files that do not apply.
    Conflict(Vec<String>),
    /// The patch fits (the check passed), and applying it then failed: why. Every file the
    /// core had changed by then was put back. `damaged` names the files that could not be put
    /// back; when it is empty the project folder is as it was before the apply.
    Failed { error: String, damaged: Vec<String> },
}

pub(crate) fn has_gitlink(patch: &[u8]) -> bool {
    // Hunk lines start with ' ', '+', '-' or '\', binary data with a length letter and has no
    // spaces: neither can be one of these header lines.
    patch.split(|&b| b == b'\n').any(|l| {
        let l = String::from_utf8_lossy(l);
        matches!(l.as_ref(), "new file mode 160000" | "deleted file mode 160000" | "old mode 160000" | "new mode 160000")
            || (l.starts_with("index ") && l.ends_with(" 160000"))
    })
}

/// A link (or junction) on the way to `rel` in the project, or in its place.
fn link_on_way(root: &Path, rel: &str) -> Option<String> {
    let mut p = root.to_path_buf();
    let mut r = String::new();
    for c in parts(rel)? {
        p.push(c);
        if !r.is_empty() {
            r.push('/');
        }
        r.push_str(c);
        match fs::symlink_metadata(&p) {
            Ok(m) if is_link(&m) => return Some(r),
            Ok(m) if m.is_dir() => {}
            _ => return None,
        }
    }
    None
}

/// What is checked before git sees a patch: size, submodules, and that every path it writes is
/// a plain path in the project. Returns the canonical git dir, root and the patch's files.
fn apply_prep(env: &GitEnv, common: &Path, root: &Path, patch: &[u8]) -> Result<(PathBuf, PathBuf, Vec<String>), ApplyError> {
    if patch.len() as u64 > MAX_PATCH_BYTES {
        return Err(ApplyError::Refused(format!("改动太大（{} 字节，上限 {} 字节），不能应用", patch.len(), MAX_PATCH_BYTES)));
    }
    if has_gitlink(patch) {
        return Err(ApplyError::Refused("改动里有子模块（gitlink），不能应用".into()));
    }
    let common = canon(common).map_err(ApplyError::Refused)?;
    let root = canon(root).map_err(ApplyError::Refused)?;
    let g = Git::at(env, &common, Some(&root));
    let stat = g.run(&["apply", "--numstat", "-z", "-"], Some(patch)).map_err(ApplyError::Refused)?;
    let files: Vec<String> = fields(&stat).into_iter().filter_map(|r| r.splitn(3, '\t').nth(2).map(str::to_string)).collect();
    for f in &files {
        if parts(f).is_none() {
            return Err(ApplyError::Refused(format!("补丁里有无效的路径：{f}")));
        }
        if let Some(l) = link_on_way(&root, f) {
            return Err(ApplyError::Refused(format!("项目里的 {l} 是一个链接，补丁要经过它写 {f}，已拒绝")));
        }
    }
    Ok((common, root, files))
}

/// The files named in `git apply` errors that are in the patch; all of them if none is.
fn conflicts(err: &str, files: &[String]) -> Vec<String> {
    let mut out = BTreeSet::new();
    for l in err.lines() {
        let Some(i) = l.find("error: ") else { continue };
        let rest = &l[i + 7..];
        let cand = match rest.strip_prefix("patch failed: ") {
            Some(r) => r.rsplit_once(':').map_or(r, |(p, _)| p),
            None => rest.split(": ").next().unwrap_or(""),
        };
        if let Some(f) = files.iter().find(|f| f.as_str() == cand) {
            out.insert(f.clone());
        }
    }
    if out.is_empty() { files.to_vec() } else { out.into_iter().collect() }
}

fn check(g: &Git, patch: &[u8], files: &[String], reverse: bool) -> Result<(), ApplyError> {
    let mut a = APPLY.to_vec();
    a.insert(1, "--check");
    if reverse {
        a.insert(2, "--reverse");
    }
    a.push("-");
    g.run(&a, Some(patch)).map(|_| ()).map_err(|e| ApplyError::Conflict(conflicts(&e, files)))
}

/// Whether the patch applies cleanly to the project's working tree (nothing is written).
pub fn apply_check(env: &GitEnv, common: &Path, root: &Path, patch: &[u8]) -> Result<(), ApplyError> {
    let (common, root, files) = apply_prep(env, common, root, patch)?;
    check(&Git::at(env, &common, Some(&root)), patch, &files, false)
}

/// Applies the patch to the project's working tree only: no index, no 3-way merge, no commit.
/// All or nothing. Returns the number of files.
///
/// Git does not write in the project folder: `git apply` first removes every file it is going
/// to change and then writes them one by one, so a file another program holds open, a full
/// disk or a crash in between leaves files missing, with whatever was in them. Instead:
/// 1. `git apply --check` on the project (reads only): a patch that does not fit is a
///    `Conflict`, as before.
/// 2. The files the patch names are copied to `stage` twice: `before` (the undo set) and
///    `work`, where git applies the patch (with the project's git dir and the attribute files
///    on the way, so line endings come out as they would in place). Until here nothing in the
///    project has changed, and the whole result is known.
/// 3. Every target is tried for a lock, a journal of what each file was and will be goes to
///    disk, and only then the project changes: file by file, each new file written beside its
///    target and moved over it in one step, so a path always holds the old file or the new one.
/// 4. If a step fails, every file already changed is put back from the undo set and the error
///    is `Failed`, never `Conflict`. If the app dies in between, the journal is still there:
///    the next `apply` or `settle` puts the files back before it does anything else.
///
/// An undo set around git's own apply would have covered the crash as well, but not the files
/// that are missing while git works, and its failure would reach the user as git's words about
/// a state the core did not choose; here every step that touches the project is one file
/// operation of the core's own.
pub fn apply(env: &GitEnv, common: &Path, root: &Path, patch: &[u8], stage: &Path) -> Result<u32, ApplyError> {
    apply_inner(env, common, root, patch, stage, ApplyHooks::default())
}

/// RecoverApply's first step (A2-4, A2-5): what an apply into `stage` left behind is settled, and
/// nothing new is applied. Ok(true): an apply of this very patch had finished (its journal says
/// every file is as it meant to make it); Ok(false): it was undone, or it had changed nothing.
/// What cannot be undone is an error, and the stage stays so that a later call can try again.
pub fn settle(env: &GitEnv, common: &Path, root: &Path, patch: &[u8], stage: &Path) -> Result<bool, ApplyError> {
    let (_, root, _) = apply_prep(env, common, root, patch)?;
    settle_apply(&root, stage, &crate::sha256_hex(patch))
}

/// What tests switch off or cut short in an apply.
#[derive(Default, Clone, Copy)]
struct ApplyHooks {
    /// Go on without trying the targets for locks (so the undo is what gets tested).
    no_probe: bool,
    /// Return after this many project files changed, leaving everything as a crash would.
    die_after: Option<usize>,
}

fn apply_inner(env: &GitEnv, common: &Path, root: &Path, patch: &[u8], stage: &Path, hooks: ApplyHooks) -> Result<u32, ApplyError> {
    let (common, root, files) = apply_prep(env, common, root, patch)?;
    let count = files.len() as u32;
    let sha = crate::sha256_hex(patch);
    // An apply that was cut short comes first: the check below must see the folder as it was.
    if settle_apply(&root, stage, &sha)? {
        return Ok(count);
    }
    let g = Git::at(env, &common, Some(&root));
    check(&g, patch, &files, false)?;
    let failed = |error: String| ApplyError::Failed { error, damaged: Vec::new() };
    let journal = match stage_apply(env, &common, &root, patch, &files, stage, &sha) {
        Ok(j) => j,
        Err(e) => {
            drop_stage(stage);
            return Err(e);
        }
    };
    if !hooks.no_probe {
        if let Err(e) = probe(&root, &journal) {
            drop_stage(stage);
            return Err(failed(e));
        }
    }
    // From here on the project changes, and the journal says how to undo it.
    let saved = serde_json::to_vec_pretty(&journal).map_err(|e| e.to_string()).and_then(|b| {
        let tmp = stage.join(format!("{JOURNAL}.tmp"));
        write_synced(&tmp, &b).and_then(|_| fs::rename(&tmp, stage.join(JOURNAL))).map_err(|e| e.to_string())
    });
    if let Err(e) = saved {
        drop_stage(stage);
        return Err(failed(format!("保存应用记录失败，所以没有改动项目文件夹：{e}")));
    }
    match commit_apply(&root, stage, &journal, hooks.die_after) {
        Ok(()) => {
            drop_stage(stage);
            Ok(count)
        }
        Err(CommitError::Died) => Err(failed("test: died".into())),
        Err(CommitError::Failed(error)) => {
            let damaged = roll_back(&root, stage, &journal);
            if damaged.is_empty() {
                drop_stage(stage);
                return Err(ApplyError::Failed { error, damaged });
            }
            // The undo set stays: it is the only copy of what those files held.
            Err(ApplyError::Failed { error: format!("{error}\n{}", backup_note(stage)), damaged })
        }
    }
}

/// Where the undo set of an apply that could not be undone is, for the user.
fn backup_note(stage: &Path) -> String {
    format!("没能恢复的文件原来的内容保存在 {}，每个备份对应哪个文件写在 {} 里。", stage.join("before").display(), stage.join(JOURNAL).display())
}

const JOURNAL: &str = "journal.json";

/// The record of an apply under way, `<stage>\journal.json`: written (and on disk) before the
/// first project file changes, deleted after the last one did. What it describes can be undone
/// file by file, whenever that is.
#[derive(Serialize, Deserialize, Debug)]
struct Journal {
    /// The project folder (canonical): a journal is only used on the folder it was made for.
    root: String,
    patch_sha256: String,
    /// What the names of the temporary files written beside their targets end in.
    tmp: String,
    files: Vec<JournalFile>,
    /// Folders the apply makes because they were not there.
    dirs: Vec<String>,
}

#[derive(Serialize, Deserialize, Debug)]
struct JournalFile {
    path: String,
    /// sha256 of the file before the apply, None when there was none. Its bytes are
    /// `<stage>\before\<n>`, n being its place in `files`.
    before: Option<String>,
    /// sha256 of the file after the apply, None when the patch deletes it. Its bytes are
    /// `<stage>\work\<path>`.
    after: Option<String>,
}

/// What stands at a project path now.
#[derive(PartialEq)]
enum Now {
    Missing,
    /// A plain file with this sha256.
    File(String),
    /// A folder, a link, or a file that cannot be read.
    Other,
}

fn now_at(root: &Path, rel: &str) -> Now {
    let Some(p) = join(root, rel) else { return Now::Other };
    match fs::symlink_metadata(&p) {
        Ok(m) if m.is_file() && !is_link(&m) => file_sha256(&p).map_or(Now::Other, Now::File),
        Ok(_) => Now::Other,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Now::Missing,
        Err(_) => Now::Other,
    }
}

fn is_now(now: &Now, sha: &Option<String>) -> bool {
    match (now, sha) {
        (Now::Missing, None) => true,
        (Now::File(h), Some(s)) => h == s,
        _ => false,
    }
}

fn drop_stage(stage: &Path) {
    // The journal first: without it the rest is only scratch.
    let _ = fs::remove_file(stage.join(JOURNAL));
    if fs::symlink_metadata(stage).is_ok() {
        let _ = remove_no_follow(stage);
    }
}

/// `src` copied to `dst` (made or overwritten), on disk when this returns. Attributes are not
/// copied: a copy of a read-only file can be written again.
fn copy_synced(src: &Path, dst: &Path) -> std::io::Result<()> {
    let mut from = fs::File::open(src)?;
    let mut to = fs::File::create(dst)?;
    std::io::copy(&mut from, &mut to)?;
    to.sync_all()
}

/// `<p><suffix>`: the temporary file beside a target.
fn beside(p: &Path, suffix: &str) -> PathBuf {
    let mut name = p.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(suffix);
    p.with_file_name(name)
}

/// The folders on the way to `rel`, outermost first ("a/b/c.txt" → "a", "a/b").
fn dirs_of(rel: &str) -> Vec<&str> {
    rel.match_indices('/').map(|(i, _)| &rel[..i]).collect()
}

/// Step 2 of `apply`: the undo set, the patch applied to copies, and what each file becomes.
/// Nothing in the project is changed.
fn stage_apply(env: &GitEnv, common: &Path, root: &Path, patch: &[u8], files: &[String], stage: &Path, sha: &str) -> Result<Journal, ApplyError> {
    let failed = |what: &str, e: &dyn std::fmt::Display| ApplyError::Failed { error: format!("{what}：{e}"), damaged: Vec::new() };
    drop_stage(stage);
    let (before_dir, work) = (stage.join("before"), stage.join("work"));
    for d in [&before_dir, &work] {
        fs::create_dir_all(d).map_err(|e| failed("无法准备应用用的临时目录", &e))?;
    }
    let work = canon(&work).map_err(|e| failed("无法准备应用用的临时目录", &e))?;
    let mut entries: Vec<JournalFile> = Vec::new();
    for f in files {
        // A file that changes its type is named twice (deleted, then added): one entry.
        if entries.iter().any(|e| e.path == *f) {
            continue;
        }
        let (Some(p), Some(w)) = (join(root, f), join(&work, f)) else { return Err(ApplyError::Refused(format!("补丁里有无效的路径：{f}"))) };
        let before = match fs::symlink_metadata(&p) {
            Ok(m) if m.is_file() && !is_link(&m) => {
                // Named by the entry's place in the journal (`roll_back` finds it so).
                let copy = before_dir.join(entries.len().to_string());
                let copied = copy_synced(&p, &copy).and_then(|_| {
                    fs::create_dir_all(w.parent().unwrap_or(&work))?;
                    fs::copy(&copy, &w)?;
                    file_sha256(&copy)
                });
                Some(copied.map_err(|e| failed(&format!("无法读取项目里的 {f}"), &e))?)
            }
            Ok(_) => return Err(ApplyError::Refused(format!("项目里的 {f} 是一个文件夹或链接，补丁要在这个位置写文件，所以没有应用"))),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(failed(&format!("无法读取项目里的 {f}"), &e)),
        };
        entries.push(JournalFile { path: f.clone(), before, after: None });
    }
    // Attribute files decide line endings: git reads them from the work tree, on the way to
    // each file. One the patch itself changes is among the copies already.
    let mut seen: HashSet<String> = HashSet::new();
    for f in files {
        for d in std::iter::once("").chain(dirs_of(f)) {
            if !seen.insert(policy::fold(&d)) {
                continue;
            }
            let rel = if d.is_empty() { ".gitattributes".to_string() } else { format!("{d}/.gitattributes") };
            let (Some(src), Some(dst)) = (join(root, &rel), join(&work, &rel)) else { continue };
            let plain = fs::symlink_metadata(&src).is_ok_and(|m| m.is_file() && !is_link(&m));
            if plain && fs::symlink_metadata(&dst).is_err() {
                fs::create_dir_all(dst.parent().unwrap_or(&work)).and_then(|_| fs::copy(&src, &dst)).map_err(|e| failed(&format!("无法读取项目里的 {rel}"), &e))?;
            }
        }
    }
    let mut a = APPLY.to_vec();
    a.push("-");
    Git::at(env, common, Some(&work))
        .run(&a, Some(patch))
        .map_err(|e| ApplyError::Failed { error: format!("补丁通过了检查，但在临时目录里试着应用时失败了，项目文件夹没有被改动：{e}"), damaged: Vec::new() })?;
    let mut dirs: Vec<String> = Vec::new();
    for e in &mut entries {
        let Some(w) = join(&work, &e.path) else { continue };
        if fs::symlink_metadata(&w).is_ok_and(|m| m.is_file() && !is_link(&m)) {
            e.after = Some(file_sha256(&w).map_err(|err| failed("无法读取应用后的文件", &err))?);
            for d in dirs_of(&e.path) {
                let missing = join(root, d).is_some_and(|p| fs::symlink_metadata(p).is_err_and(|err| err.kind() == std::io::ErrorKind::NotFound));
                if missing && !dirs.iter().any(|x| x == d) {
                    dirs.push(d.to_string());
                }
            }
        }
    }
    let root = root.to_string_lossy().into_owned();
    Ok(Journal { root, patch_sha256: sha.to_string(), tmp: format!(".ade-apply-{}.tmp", crate::random_hex(4)), files: entries, dirs })
}

/// Whether Windows lets the file at `p` be replaced or deleted right now: another program that
/// holds it open without sharing deletion (most do) makes that fail.
#[cfg(windows)]
fn can_replace(p: &Path) -> std::io::Result<()> {
    use std::os::windows::fs::OpenOptionsExt;
    const DELETE: u32 = 0x0001_0000;
    const SHARE_ALL: u32 = 7;
    fs::OpenOptions::new().access_mode(DELETE).share_mode(SHARE_ALL).open(p).map(|_| ())
}

#[cfg(not(windows))]
fn can_replace(_: &Path) -> std::io::Result<()> {
    Ok(())
}

/// Step 3a of `apply`, still without changing anything: what would stop a file from being
/// replaced, deleted or made is found now and named. The undo covers what this cannot see.
fn probe(root: &Path, j: &Journal) -> Result<(), String> {
    let deleted: HashSet<String> = j.files.iter().filter(|f| f.after.is_none()).map(|f| policy::fold(&f.path)).collect();
    for f in j.files.iter().filter(|f| f.before != f.after) {
        let Some(p) = join(root, &f.path) else { continue };
        if f.before.is_some() {
            can_replace(&p).map_err(|e| format!("项目里的 {} 现在不能被替换（可能正被别的程序打开，或者没有权限），所以没有应用：{e}", f.path))?;
        }
        if f.after.is_none() {
            continue;
        }
        for d in dirs_of(&f.path) {
            let Some(dp) = join(root, d) else { continue };
            let blocked = fs::symlink_metadata(&dp).is_ok_and(|m| is_link(&m) || !m.is_dir()) && !deleted.contains(&policy::fold(&d));
            if blocked {
                return Err(format!("项目里的 {d} 不是文件夹，补丁要在它下面写 {}，所以没有应用", f.path));
            }
        }
    }
    Ok(())
}

/// Which empty folders go when a file is deleted.
enum Prune<'a> {
    /// Every folder the deletion leaves empty, as git does.
    Emptied,
    /// Only these (the folders the apply made), when an apply is undone.
    Only(&'a [String]),
}

/// Makes `<root>\<rel>` hold the bytes of `src`, or no file when `src` is None, in one step:
/// the bytes go to a temporary file beside the target (on disk before it is used), which is
/// then moved over it. Folders on the way are made; nothing is written through a link or a
/// file standing where a folder is needed.
fn place(root: &Path, rel: &str, src: Option<&Path>, tmp: &str, prune: &Prune) -> Result<(), String> {
    let ps = parts(rel).ok_or_else(|| format!("无效的路径：{rel}"))?;
    let mut p = root.to_path_buf();
    for c in &ps[..ps.len() - 1] {
        p.push(c);
        match fs::symlink_metadata(&p) {
            Ok(m) if m.is_dir() && !is_link(&m) => {}
            Ok(_) => return Err(format!("{rel}：路径上的 {} 不是文件夹", p.display())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if src.is_none() {
                    return Ok(());
                }
                fs::create_dir(&p).map_err(|e| format!("创建文件夹 {} 失败：{e}", p.display()))?;
            }
            Err(e) => return Err(format!("{rel}：{e}")),
        }
    }
    p.push(ps[ps.len() - 1]);
    let Some(src) = src else {
        match remove_file(&p) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(format!("删除 {rel} 失败：{e}")),
        }
        for d in dirs_of(rel).into_iter().rev() {
            let wanted = match prune {
                Prune::Emptied => true,
                Prune::Only(made) => made.iter().any(|m| m.eq_ignore_ascii_case(d)),
            };
            // Fails on a folder that is not empty, which ends the way up.
            if !wanted || join(root, d).is_none_or(|dp| fs::remove_dir(dp).is_err()) {
                break;
            }
        }
        return Ok(());
    };
    match fs::symlink_metadata(&p) {
        // A folder the patch emptied stands where the file goes (only an empty one goes).
        Ok(m) if m.is_dir() && !is_link(&m) => fs::remove_dir(&p).map_err(|e| format!("{rel} 的位置上是一个文件夹，删不掉：{e}"))?,
        Ok(m) if is_link(&m) => return Err(format!("{rel} 的位置上是一个链接")),
        Ok(m) if m.permissions().readonly() => {
            let mut perm = m.permissions();
            #[allow(clippy::permissions_set_readonly_false)]
            perm.set_readonly(false);
            fs::set_permissions(&p, perm).map_err(|e| format!("{rel} 是只读文件，改不了：{e}"))?;
        }
        _ => {}
    }
    let t = beside(&p, tmp);
    copy_synced(src, &t).and_then(|_| fs::rename(&t, &p)).map_err(|e| {
        let _ = fs::remove_file(&t);
        format!("写入 {rel} 失败：{e}")
    })
}

enum CommitError {
    Failed(String),
    /// A test stopped it where a crash would have.
    Died,
}

/// Step 3b of `apply`: the project changes. Deletions first (a file can make way for a folder
/// of its name), then every file that is new or different.
fn commit_apply(root: &Path, stage: &Path, j: &Journal, die_after: Option<usize>) -> Result<(), CommitError> {
    let work = stage.join("work");
    let mut done = 0;
    for deleting in [true, false] {
        for f in j.files.iter().filter(|f| f.before != f.after && f.after.is_none() == deleting) {
            if die_after == Some(done) {
                return Err(CommitError::Died);
            }
            let src = if deleting { None } else { Some(join(&work, &f.path).ok_or_else(|| CommitError::Failed(format!("无效的路径：{}", f.path)))?) };
            place(root, &f.path, src.as_deref(), &j.tmp, &Prune::Emptied).map_err(CommitError::Failed)?;
            done += 1;
        }
    }
    // A crash after the last file, before the journal is gone.
    if die_after == Some(done) {
        return Err(CommitError::Died);
    }
    Ok(())
}

/// Undoes what an apply changed, as far as the journal goes: a file the apply made goes, a
/// file it replaced or deleted comes back from the undo set. Only what the apply itself left
/// is touched: a path that holds neither what was there before nor what the apply put there
/// was changed by someone else since, and stays. Returns the paths that could not be put back.
fn roll_back(root: &Path, stage: &Path, j: &Journal) -> Vec<String> {
    let mut damaged = Vec::new();
    // What the apply made goes first, so a folder of the same name can make way for a file.
    for made in [true, false] {
        for (i, f) in j.files.iter().enumerate().filter(|(_, f)| f.before.is_none() == made) {
            if let Some(t) = join(root, &f.path).map(|p| beside(&p, &j.tmp)) {
                let _ = fs::remove_file(t);
            }
            let now = now_at(root, &f.path);
            if is_now(&now, &f.before) {
                continue;
            }
            // What the apply left: the file it put there, or the folder it made where it
            // deleted a file (for a file below that name). Every step of the apply leaves a
            // path with its old file or its new one, so anything else is not the apply's.
            let ours = is_now(&now, &f.after) || (now == Now::Other && f.before.is_some() && f.after.is_none());
            if !ours {
                continue;
            }
            let r = match &f.before {
                None => place(root, &f.path, None, &j.tmp, &Prune::Only(&j.dirs)),
                Some(sha) => {
                    let copy = stage.join("before").join(i.to_string());
                    // The undo set must be what the journal says it is.
                    if file_sha256(&copy).is_ok_and(|h| h == *sha) {
                        place(root, &f.path, Some(&copy), &j.tmp, &Prune::Only(&j.dirs))
                    } else {
                        Err(format!("{} 的备份不完整", f.path))
                    }
                }
            };
            if r.is_err() {
                damaged.push(f.path.clone());
            }
        }
    }
    damaged
}

/// Deals with what an earlier apply left in `stage`. No journal: it never changed the project.
/// A journal whose every file is as the apply meant it: it finished, and the answer is whether
/// it was this patch. Anything else is undone; what cannot be undone is an error, and the
/// stage stays so that a later call can try again.
fn settle_apply(root: &Path, stage: &Path, sha: &str) -> Result<bool, ApplyError> {
    let failed = |error: String, damaged: Vec<String>| ApplyError::Failed { error, damaged };
    let bytes = match fs::read(stage.join(JOURNAL)) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            drop_stage(stage);
            return Ok(false);
        }
        Err(e) => return Err(failed(format!("上一次应用留下的记录读不出来，内核不知道项目文件夹里哪些文件被改过，所以没有继续：{e}"), Vec::new())),
    };
    let j: Journal = serde_json::from_slice(&bytes)
        .map_err(|e| failed(format!("上一次应用留下的记录读不懂，内核不知道项目文件夹里哪些文件被改过，所以没有继续：{e}"), Vec::new()))?;
    if !same(Path::new(&j.root), root) {
        return Err(failed("上一次应用留下的记录属于另一个文件夹，内核没有按它改动这个项目".into(), Vec::new()));
    }
    if j.files.iter().all(|f| is_now(&now_at(root, &f.path), &f.after)) {
        drop_stage(stage);
        return Ok(j.patch_sha256 == sha);
    }
    let damaged = roll_back(root, stage, &j);
    if damaged.is_empty() {
        drop_stage(stage);
        Ok(false)
    } else {
        Err(failed(format!("上一次应用被中断了，内核想把改过的文件恢复原样，但有文件没能恢复。\n{}", backup_note(stage)), damaged))
    }
}

/// Whether the patch is already fully applied (it reverses cleanly).
pub fn reverse_check(env: &GitEnv, common: &Path, root: &Path, patch: &[u8]) -> Result<bool, String> {
    let (common, root, files) = apply_prep(env, common, root, patch).map_err(|e| match e {
        ApplyError::Refused(r) => r,
        ApplyError::Conflict(f) => list(&f),
        ApplyError::Failed { error, .. } => error,
    })?;
    Ok(check(&Git::at(env, &common, Some(&root)), patch, &files, true).is_ok())
}

/// The commit the project folder's HEAD is at (Apply records it: the patch was checked against
/// the run's base, and the folder may have left it since).
pub fn project_head(env: &GitEnv, common: &Path, root: &Path) -> Result<String, String> {
    let (common, root) = (canon(common)?, canon(root)?);
    let head = one(&Git::at(env, &common, Some(&root)), &["rev-parse", "--verify", "-q", "HEAD^{commit}"])?;
    check_oid(&head)?;
    Ok(head)
}

/// Keeps the run's result as the branch `ade/<run>` (created, never moved). Returns its name.
pub fn keep(env: &GitEnv, common: &Path, run: &str, head: &str) -> Result<String, String> {
    check_name(run)?;
    check_oid(head)?;
    let branch = format!("ade/{run}");
    let r = format!("refs/heads/{branch}");
    let g = Git::at(env, common, None);
    if g.ok(&["rev-parse", "--verify", "-q", &r]) {
        return Err(format!("分支 {branch} 已存在"));
    }
    // Create-only, and never through a symbolic ref of that name (which would create its target).
    g.run(&["update-ref", "--no-deref", &r, head, ""], None).map_err(|e| format!("创建分支 {branch} 失败：{e}"))?;
    Ok(branch)
}

/// Deletes the ref itself: without `--no-deref`, deleting a symbolic ref deletes its target.
/// A missing ref is not an error.
fn delete_ref(g: &Git, r: &str) -> Result<(), String> {
    g.run(&["update-ref", "--no-deref", "-d", r], None).map(|_| ())
}

/// Removes every link inside `dir`, as a link; follows none. A loop, not a function that calls
/// itself: a tree can hold a chain of folders thousands deep.
fn remove_links(dir: &Path) -> std::io::Result<()> {
    let mut todo = vec![dir.to_path_buf()];
    while let Some(d) = todo.pop() {
        for e in fs::read_dir(&d)? {
            let e = e?;
            let ft = e.file_type()?;
            if ft.is_symlink() {
                remove_link(&e.path())?;
            } else if ft.is_dir() {
                todo.push(e.path());
            }
        }
    }
    Ok(())
}

/// Deletes a whole tree folder the core made: its links first, as links, then the rest with
/// `remove_dir_all` (which follows no links and does not call itself per level either). The
/// path is used in its literal form, so a name in it that Windows would open as a device, or
/// a path longer than 260, does not stop the deletion. A link in the folder's place goes as a
/// link. Nothing there is fine.
fn remove_tree(p: &Path) -> std::io::Result<()> {
    let p = verbatim(p);
    match fs::symlink_metadata(&p) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
        Ok(m) if is_link(&m) || !m.is_dir() => remove_no_follow(&p),
        Ok(_) => remove_links(&p).and_then(|_| fs::remove_dir_all(&p)),
    }
}

/// `p` without `.` and `..` parts, worked out from the text alone (the folder may be gone).
fn lexical(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                out.pop();
            }
            c => out.push(c),
        }
    }
    out
}

/// Deletes git's record of the tree `tree` in `<common>\worktrees`, and no other: `recorded`
/// (the git dir the run recorded) when it is a real folder there, and every folder there whose
/// `gitdir` file names `<tree>\.git`. Git puts a number after the folder's name when the name
/// is taken, so the name says nothing; what the record points at does.
///
/// Never `git worktree prune`: that deletes the record of every worktree whose folder cannot
/// be reached at that moment, the user's own on an unplugged drive included, with its index
/// (what was staged there), HEAD, reflog and any rebase under way. Git itself waits three
/// months before it does that.
fn remove_admin(common: &Path, tree: &Path, recorded: Option<&Path>) {
    if let Some(gd) = recorded.filter(|gd| is_admin_dir(common, gd) && unlinked_dir(gd)) {
        let _ = fs::remove_dir_all(gd);
    }
    let want = policy::key(&tree.join(".git"));
    let Ok(entries) = fs::read_dir(common.join("worktrees")) else { return };
    for e in entries.flatten() {
        let d = e.path();
        if !unlinked_dir(&d) {
            continue;
        }
        let Ok(text) = fs::read_to_string(d.join("gitdir")) else { continue };
        // `worktree.useRelativePaths` writes it relative to the record's own folder.
        let named = Path::new(text.lines().next().unwrap_or("").trim());
        let named = if named.is_absolute() { named.to_path_buf() } else { d.join(named) };
        if policy::key(&lexical(&named)) == want {
            let _ = fs::remove_dir_all(&d);
        }
    }
}

/// Removes a run's tree (§7.6 Cleanup): the folder, without following a link and without git
/// (only for a tree directly inside `worktrees_dir`); git's record of that tree; and
/// `refs/ade/<name>` if there is one. The caller deletes `runs/<id>/scan.index`.
pub fn remove(env: &GitEnv, wt: &WorktreeInfo, worktrees_dir: &Path) -> Result<(), String> {
    let name = tree_name(wt)?;
    let wts = canon(worktrees_dir)?;
    if !wt.path.parent().is_some_and(|p| same(p, &wts)) {
        return Err(format!("只能删除工作树目录里的工作树：{}", wt.path.display()));
    }
    let p = wt.path.as_path();
    remove_tree(p).map_err(|e| format!("删除工作树失败（可能有文件被占用）：{e}"))?;
    remove_admin(&wt.common_dir, p, Some(&wt.git_dir));
    // A project whose repository is gone has no ref left to delete.
    if real_dir(&wt.common_dir) {
        delete_ref(&Git::at(env, &wt.common_dir, None), &format!("refs/ade/{name}"))?;
    }
    if fs::symlink_metadata(p).is_ok() {
        return Err(format!("工作树没有删干净：{}", p.display()));
    }
    Ok(())
}

/// At start (§4.5): folders directly inside `worktrees_dir` named `r-*` that are not in `keep`
/// and that the core can have made (`made_by_core`) are deleted without following links (a
/// link goes as a link); then, in each project, git's record of each deleted tree and its
/// hidden ref. Nothing outside `worktrees_dir` is touched, and no record of any other worktree.
/// `keep` holds the runs that still have a use for their tree, and every run whose record could
/// not be loaded: nobody knows whether that one is finished. Failures are retried at the next
/// start.
pub fn collect_orphans(env: &GitEnv, worktrees_dir: &Path, keep: &HashSet<String>, commons: &[PathBuf]) -> Orphans {
    let mut out = Orphans::default();
    let Ok(wts) = canon(worktrees_dir) else { return out };
    let Ok(entries) = fs::read_dir(&wts) else { return out };
    let mut records: Vec<PathBuf> = Vec::new();
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let Ok(ft) = e.file_type() else { continue };
        if check_name(&name).is_err() || keep.contains(&name) || !(ft.is_dir() || ft.is_symlink()) {
            continue;
        }
        let p = wts.join(&name);
        // Only what the core can have made: a folder of the user's own that merely has a run's
        // name (a worktrees folder chosen by hand) stays, and is reported.
        let Some(record) = made_by_core(&p) else {
            out.skipped.push(name);
            continue;
        };
        match remove_tree(&p) {
            Ok(()) => {
                records.extend(record);
                out.removed.push(name);
            }
            Err(_) => out.failed.push(name),
        }
    }
    // Git's record of each removed tree, found by what it points at: in the repositories the
    // runs name, and in the one the tree's own `.git` file named (a run whose record is gone).
    let mut repos: Vec<PathBuf> = commons.to_vec();
    for r in &records {
        if let Some(c) = r.parent().and_then(Path::parent).filter(|c| real_dir(c)) {
            if !repos.iter().any(|x| same(x, c)) {
                repos.push(c.to_path_buf());
            }
        }
    }
    for c in &repos {
        for n in &out.removed {
            remove_admin(c, &wts.join(n), None);
        }
    }
    // Hidden refs only in the repositories the runs name: a ref is deleted by name.
    for c in commons {
        let gc = Git::at(env, c, None);
        for n in &out.removed {
            let _ = delete_ref(&gc, &format!("refs/ade/{n}"));
        }
    }
    out.removed.sort();
    out.failed.sort();
    out.skipped.sort();
    out
}

/// What `collect_orphans` did, by folder name.
#[derive(Debug, Default, PartialEq)]
pub struct Orphans {
    pub removed: Vec<String>,
    /// Could not be deleted (a file held open): tried again at the next start.
    pub failed: Vec<String>,
    /// Not deleted: nothing shows that the core made it.
    pub skipped: Vec<String>,
}

/// Whether the folder `p` (named like a tree, directly in the worktrees folder) is one the core
/// can have made, and if so the git dir its `.git` file names (lexically: that folder may be
/// gone). It is when it is a link (removed as a link), an empty folder (a create cut short
/// before git wrote anything), or a folder whose `.git` is a small file pointing into some
/// repository's `worktrees` folder, as every tree `create` makes has one.
fn made_by_core(p: &Path) -> Option<Option<PathBuf>> {
    let m = fs::symlink_metadata(p).ok()?;
    if is_link(&m) {
        return Some(None);
    }
    if !m.is_dir() {
        return None;
    }
    if fs::read_dir(p).ok()?.next().is_none() {
        return Some(None);
    }
    let gitfile = p.join(".git");
    let gm = fs::symlink_metadata(&gitfile).ok()?;
    if !gm.is_file() || is_link(&gm) || gm.len() > MAX_GITFILE_BYTES {
        return None;
    }
    let text = fs::read_to_string(&gitfile).ok()?;
    let rest = text.lines().next()?.trim().strip_prefix("gitdir:")?.trim();
    let named = Path::new(rest);
    // `worktree.useRelativePaths` writes it relative to the tree.
    let admin = lexical(&if named.is_absolute() { named.to_path_buf() } else { p.join(named) });
    let in_worktrees = admin.parent().and_then(Path::file_name).is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case("worktrees"));
    in_worktrees.then_some(Some(admin))
}

/// Removes `<worktrees_dir>\<name>` that no record describes (a tree a crash left before its
/// record was written, or a clean room a restart cut short), without following links, like
/// `collect_orphans`; then, with the repository's `common` dir, git's record of that tree and
/// `refs/ade/<name>`. Nothing there is fine.
pub fn remove_unrecorded(env: &GitEnv, worktrees_dir: &Path, name: &str, common: Option<&Path>) -> Result<(), String> {
    check_name(name)?;
    let p = canon(worktrees_dir)?.join(name);
    remove_tree(&p).map_err(|e| format!("删除工作树失败（可能有文件被占用）：{e}"))?;
    if let Some(c) = common.filter(|c| real_dir(c)) {
        remove_admin(c, &p, None);
        delete_ref(&Git::at(env, c, None), &format!("refs/ade/{name}"))?;
    }
    Ok(())
}

/// The commit `ade/<run>` points at, when the repository has that branch (Keep refuses then).
pub fn branch_commit(env: &GitEnv, common: &Path, run: &str) -> Option<String> {
    check_name(run).ok()?;
    one(&Git::at(env, common, None), &["rev-parse", "--verify", "-q", &format!("refs/heads/ade/{run}^{{commit}}")]).ok().filter(|s| !s.is_empty())
}

// Two attributes, not `all(test, windows)`: the evidence rules know a test module by `#[cfg(test)]` (its stub lines are
// the tests' own, evidence.rs `clean_tree_has_no_block_hits`).
#[cfg(test)]
#[cfg(windows)]
mod tests {
    use super::*;
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    /// A scratch folder removed when the test ends, also when it fails (`remove_dir_all` does not
    /// follow the junctions the tests make).
    struct Tmp(PathBuf);

    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// A project repository with one commit, a data dir and a worktrees folder side by side.
    struct Fx {
        base: PathBuf,
        env: GitEnv,
        repo: PathBuf,
        common: PathBuf,
        wts: PathBuf,
        index: PathBuf,
        c0: String,
        _tmp: Tmp,
    }

    fn fx(tag: &str, files: &[(&str, &str)]) -> Fx {
        let raw = std::env::temp_dir().join(format!("ade-wt-{tag}-{}", crate::random_hex(6)));
        fs::create_dir_all(&raw).unwrap();
        let tmp = Tmp(raw.clone());
        let base = canon(&raw).unwrap();
        let (data, repo) = (base.join("data"), base.join("repo"));
        for d in [&data, &repo] {
            fs::create_dir_all(d).unwrap();
        }
        let env = GitEnv::resolve(&data).expect("git is required for this test");
        let g = Git::discover(&env, &repo);
        git(&g, &["init", "-q"]);
        for (p, body) in files {
            put(&repo, p, body);
        }
        git(&g, &["add", "-A"]);
        git(&g, &["commit", "-q", "-m", "init"]);
        let c0 = git(&g, &["rev-parse", "HEAD"]).trim().to_string();
        let common = canon(&repo.join(".git")).unwrap();
        let wts = prepare_dir(&base.join("wts"), &data).unwrap();
        Fx { index: base.join("scan.index"), base, env, repo, common, wts, c0, _tmp: tmp }
    }

    fn git(g: &Git, args: &[&str]) -> String {
        g.run(args, None).map(text).unwrap_or_else(|e| panic!("git {args:?}: {e}"))
    }

    fn put(root: &Path, rel: &str, body: &str) {
        let p = root.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, body).unwrap();
    }

    /// File text without the CRs git's autocrlf may have added.
    fn read(root: &Path, rel: &str) -> String {
        fs::read_to_string(root.join(rel)).unwrap_or_default().replace('\r', "")
    }

    fn readonly(p: &Path) {
        let mut perm = fs::metadata(p).unwrap().permissions();
        perm.set_readonly(true);
        fs::set_permissions(p, perm).unwrap();
    }

    fn junction(link: &Path, target: &Path) {
        let out = Command::new("cmd").raw_arg(format!("/c mklink /J \"{}\" \"{}\"", link.display(), target.display())).output().unwrap();
        assert!(out.status.success(), "mklink /J: {}", String::from_utf8_lossy(&out.stdout));
        assert!(fs::symlink_metadata(link).unwrap().file_type().is_symlink());
    }

    /// A folder outside every tree that a junction may point at.
    fn victim(f: &Fx, name: &str) -> PathBuf {
        let v = f.base.join(name);
        put(&v, "precious.txt", "keep me\n");
        v
    }

    fn intact(v: &Path) -> bool {
        read(v, "precious.txt") == "keep me\n"
    }

    fn tree(f: &Fx, name: &str) -> WorktreeInfo {
        create(&f.env, &f.common, &f.repo, &f.wts, name, &f.c0, true).unwrap()
    }

    fn scan(f: &Fx, wt: &mut WorktreeInfo, allowed: &dyn Fn(&str) -> bool) -> Scan {
        let s = scan_and_snapshot(&f.env, wt, &f.index, "a1 implement r1", allowed, &[]).unwrap();
        wt.head = s.commit.clone();
        s
    }

    fn stat(path: &str, status: &str, additions: u32, deletions: u32) -> FileStat {
        FileStat { path: path.into(), status: status.into(), additions, deletions }
    }

    /// docs/runtime-spec.md §4.2 `scratch_paths`: files a runtime writes into the tree itself are left out of a stage's scan
    /// (never in the checkpoint, never put back or cleared, whatever the role may write), of the view of the changes and of
    /// the patch; everything else is scanned as before.
    #[test]
    fn scratch_paths_are_left_out() {
        let f = fx("scratch", &[("a.txt", "one\n")]);
        let mut wt = tree(&f, "r-5c5c5c");
        let scratch = vec![".acme-cache/**".to_string(), "acme.log".to_string()];
        put(&wt.path, ".acme-cache/session/state.json", "{}\n");
        put(&wt.path, "acme.log", "the runtime's own log\n");
        put(&wt.path, "b.txt", "bee\n");
        put(&wt.path, "outside-role.txt", "nope\n");
        // A role that may write b.txt only: what it may not write is put back, the scratch files are not.
        let s = scan_and_snapshot(&f.env, &wt, &f.index, "a1 implement r1", &|p| p == "b.txt", &scratch).unwrap();
        wt.head = s.commit.clone();
        assert_eq!(s.files, vec![stat("b.txt", "A", 1, 0)]);
        assert_eq!(s.reverted, vec!["outside-role.txt".to_string()]);
        assert!(!wt.path.join("outside-role.txt").exists());
        assert_eq!((read(&wt.path, ".acme-cache/session/state.json"), read(&wt.path, "acme.log")), ("{}\n".to_string(), "the runtime's own log\n".to_string()), "kept where the runtime wrote them");
        let gc = Git::at(&f.env, &f.common, None);
        assert!(gc.run(&["cat-file", "-e", &format!("{}:acme.log", s.commit)], None).is_err(), "not in the checkpoint");
        // The view of the changes since the base: b.txt, not the scratch files (tracked diff and untracked list alike).
        put(&wt.path, ".acme-cache/more.txt", "x\n");
        let v = view(&f.env, &wt, &f.c0, &f.index, None, &scratch).unwrap();
        assert_eq!(v.files.iter().map(|x| x.path.as_str()).collect::<Vec<_>>(), ["b.txt"]);
        assert!(!v.diff.contains("acme") && v.diff.contains("b.txt"), "{}", v.diff);
        let all = view(&f.env, &wt, &f.c0, &f.index, None, &[]).unwrap();
        assert!(all.files.iter().any(|x| x.path == "acme.log"), "without scratch globs every file shows");
        // The patch is made from checkpoints only: no scratch file in it.
        let out = f.base.join("p.diff");
        let info = build_patch(&f.env, &f.common, &f.c0, &wt.head, &out, &[]).unwrap();
        assert_eq!(info.files.iter().map(|x| x.path.as_str()).collect::<Vec<_>>(), ["b.txt"]);
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    #[test]
    fn gitfile_tamper_is_irrelevant() {
        let f = fx("gitfile", &[("a.txt", "one\n")]);
        let mut wt = tree(&f, "r-a1a1a1");
        // Another repository: had the core followed the tampered .git file, the checkpoint
        // would have landed there.
        let decoy = f.base.join("decoy");
        fs::create_dir_all(&decoy).unwrap();
        git(&Git::discover(&f.env, &decoy), &["init", "-q"]);
        let decoy_git = canon(&decoy.join(".git")).unwrap();
        fs::write(wt.path.join(".git"), format!("gitdir: {}\n", decoy_git.display())).unwrap();
        put(&wt.path, "b.txt", "bee\n");
        let s = scan(&f, &mut wt, &|_| true);
        assert!(s.gitfile_restored);
        assert_eq!(fs::read_to_string(wt.path.join(".git")).unwrap(), wt.gitfile);
        assert_eq!(s.files, vec![stat("b.txt", "A", 1, 0)]);
        let gc = Git::at(&f.env, &f.common, None);
        assert_eq!(git(&gc, &["rev-parse", "refs/ade/r-a1a1a1"]).trim(), s.commit);
        let gd = Git::at(&f.env, &decoy_git, None);
        assert!(gd.run(&["cat-file", "-e", &s.commit], None).is_err(), "the checkpoint landed in the decoy");
        assert!(git(&gd, &["for-each-ref"]).is_empty());

        // The project's own git dir (spec §12.1, T11): had the core followed it, the checkpoint
        // would have moved the project's HEAD or rewritten its index.
        let gp = Git::discover(&f.env, &f.repo);
        let (head0, index0) = (git(&gp, &["rev-parse", "HEAD"]), git(&gp, &["ls-files", "-s"]));
        let index_bytes = fs::read(f.common.join("index")).unwrap();
        fs::write(wt.path.join(".git"), format!("gitdir: {}\n", f.common.display())).unwrap();
        put(&wt.path, "c.txt", "see\n");
        let s = scan(&f, &mut wt, &|_| true);
        assert!(s.gitfile_restored && s.files == vec![stat("c.txt", "A", 1, 0)], "{s:?}");
        assert_eq!(fs::read_to_string(wt.path.join(".git")).unwrap(), wt.gitfile);
        assert_eq!((git(&gp, &["rev-parse", "HEAD"]), git(&gp, &["ls-files", "-s"])), (head0, index0), "the project's HEAD and index are as they were");
        assert_eq!(fs::read(f.common.join("index")).unwrap(), index_bytes);
        assert_eq!(git(&gc, &["rev-parse", "refs/ade/r-a1a1a1"]).trim(), s.commit);

        // A folder in place of the file (a repository made there), then a junction: both go
        // without being followed, and the file is put back.
        fs::remove_file(wt.path.join(".git")).unwrap();
        put(&wt.path, ".git/objects/junk", "junk");
        let s = scan(&f, &mut wt, &|_| true);
        assert!(s.gitfile_restored && s.files.is_empty());
        let v = victim(&f, "victim");
        fs::remove_file(wt.path.join(".git")).unwrap();
        junction(&wt.path.join(".git"), &v);
        let s = scan(&f, &mut wt, &|_| true);
        assert!(s.gitfile_restored && intact(&v));
        assert_eq!(fs::read_to_string(wt.path.join(".git")).unwrap(), wt.gitfile);
        assert!(!scan(&f, &mut wt, &|_| true).gitfile_restored);
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    #[test]
    fn scope_revert_tracked_untracked_and_readonly() {
        let f = fx(
            "scope",
            &[
                ("a.txt", "one\n"),
                ("ro.txt", "read only\n"),
                ("del.txt", "del\n"),
                ("swap.txt", "swap\n"),
                ("dir/f.txt", "in dir\n"),
                ("src/keep.txt", "keep\n"),
                ("src/gone.txt", "gone\n"),
            ],
        );
        let mut wt = tree(&f, "r-b2b2b2");
        let root = wt.path.clone();
        // Out of scope: changed, read-only, deleted, a file turned into a folder and a folder
        // into a file, new files (one read-only) and a new folder.
        put(&root, "a.txt", "changed\n");
        put(&root, "ro.txt", "tampered\n");
        readonly(&root.join("ro.txt"));
        fs::remove_file(root.join("del.txt")).unwrap();
        fs::remove_file(root.join("swap.txt")).unwrap();
        put(&root, "swap.txt/inner.txt", "now a folder\n");
        fs::remove_dir_all(root.join("dir")).unwrap();
        put(&root, "dir", "now a file\n");
        put(&root, "new.txt", "new\n");
        put(&root, "rou.txt", "read-only and new\n");
        readonly(&root.join("rou.txt"));
        put(&root, "newdir/x.txt", "x\n");
        // In scope.
        put(&root, "src/keep.txt", "kept change\n");
        put(&root, "src/new.txt", "new in scope\n");
        fs::remove_file(root.join("src/gone.txt")).unwrap();
        let in_src = |p: &str| p.starts_with("src/");
        let s = scan(&f, &mut wt, &in_src);
        assert_ne!(s.commit, f.c0);
        assert_eq!(s.reverted, ["a.txt", "del.txt", "dir", "dir/f.txt", "new.txt", "newdir/x.txt", "ro.txt", "rou.txt", "swap.txt", "swap.txt/inner.txt"]);
        assert_eq!(s.files, vec![stat("src/gone.txt", "D", 0, 1), stat("src/keep.txt", "M", 1, 1), stat("src/new.txt", "A", 1, 0)]);
        for (p, body) in [
            ("a.txt", "one\n"),
            ("ro.txt", "read only\n"),
            ("del.txt", "del\n"),
            ("swap.txt", "swap\n"),
            ("dir/f.txt", "in dir\n"),
            ("src/keep.txt", "kept change\n"),
            ("src/new.txt", "new in scope\n"),
        ] {
            assert_eq!(read(&root, p), body, "{p}");
        }
        for p in ["new.txt", "rou.txt", "newdir", "src/gone.txt"] {
            assert!(fs::symlink_metadata(root.join(p)).is_err(), "{p} is still there");
        }
        // The tree's HEAD, its own index and the hidden ref are the checkpoint.
        let own = Git::at(&f.env, &wt.git_dir, Some(&root));
        assert_eq!(git(&own, &["rev-parse", "HEAD"]).trim(), s.commit);
        assert!(git(&own, &["status", "--porcelain"]).is_empty());
        assert_eq!(git(&Git::at(&f.env, &f.common, None), &["rev-parse", "refs/ade/r-b2b2b2"]).trim(), s.commit);
        // Nothing new since: the same checkpoint.
        let again = scan(&f, &mut wt, &in_src);
        assert_eq!((again.commit.as_str(), again.files.len(), again.reverted.len()), (s.commit.as_str(), 0, 0));
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    #[test]
    fn scan_deletes_hidden_ignore_files() {
        let f = fx("ignores", &[(".gitignore", "*.log\n"), ("a.txt", "one\n"), ("sub/k.txt", "k\n"), ("deep/a/k.txt", "k\n")]);
        let mut wt = tree(&f, "r-c3c3c3");
        let root = wt.path.clone();
        // Rules that would hide files from the snapshot: a changed tracked one, one that hides
        // itself, one inside a folder another one hides, and an attributes file.
        put(&root, ".gitignore", "*.log\nhidden.txt\n");
        put(&root, "hidden.txt", "h\n");
        put(&root, "sub/.gitignore", "*\n");
        put(&root, "sub/secret.txt", "s\n");
        put(&root, "deep/a/.gitignore", "b/\n");
        put(&root, "deep/a/b/.gitignore", "*\n");
        put(&root, "deep/a/b/payload.txt", "p\n");
        put(&root, "sub2/.gitattributes", "* -diff\n");
        put(&root, "sub2/x.txt", "x\n");
        put(&root, "x.log", "still ignored\n");
        let no_rules = |p: &str| !is_ignore_name(base_name(p));
        let s = scan(&f, &mut wt, &no_rules);
        // deep/a/b holds no tracked path and hides all of itself, once deep/a's rule is gone: a
        // folder that ignores itself (GW-06), which goes whole, so its payload is neither kept
        // out of sight nor put into the snapshot. sub/ holds a tracked file: only its rule goes.
        assert_eq!(s.reverted, [".gitignore", "deep/a/.gitignore", "sub/.gitignore", "sub2/.gitattributes"]);
        assert_eq!(s.cleared, ["deep/a/b"]);
        assert!(!root.join("deep/a/b").exists());
        let added: Vec<&str> = s.files.iter().map(|x| x.path.as_str()).collect();
        assert_eq!(added, ["hidden.txt", "sub/secret.txt", "sub2/x.txt"]);
        assert!(s.files.iter().all(|x| x.status == "A"));
        assert_eq!(read(&root, ".gitignore"), "*.log\n");
        assert!(root.join("x.log").exists());
        // An allowed rule stays; one that hides itself does not, even when allowed.
        put(&root, "sub3/.gitignore", "*.tmp\n");
        put(&root, "sub3/t.tmp", "t\n");
        put(&root, "sub4/.gitignore", ".gitignore\nsecret\n");
        put(&root, "sub4/secret", "s\n");
        let s = scan(&f, &mut wt, &|_| true);
        assert_eq!(s.reverted, ["sub4/.gitignore"]);
        let added: Vec<&str> = s.files.iter().map(|x| x.path.as_str()).collect();
        assert_eq!(added, ["sub3/.gitignore", "sub4/secret"]);
        assert!(root.join("sub3/t.tmp").exists() && !root.join("sub4/.gitignore").exists());
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    #[test]
    fn snapshot_respects_gitignore_and_uses_private_index() {
        let f = fx("private", &[(".gitignore", "build/\n*.log\nnode_modules/\n"), ("a.txt", "one\n"), ("src/m.js", "m\n")]);
        let mut wt = tree(&f, "r-d4d4d4");
        let root = wt.path.clone();
        let v = victim(&f, "victim");
        put(&root, "build/out.js", "built\n");
        put(&root, "x.log", "log\n");
        put(&root, "node_modules/pkg/index.js", "pkg\n");
        // An ignored junction (as pnpm makes) stays; one git would walk into goes.
        junction(&root.join("node_modules/link"), &v);
        junction(&root.join("jn"), &v);
        put(&root, "src/m.js", "m changed\n");
        // The agent's own index, staged as it likes.
        let gd = wt.git_dir.clone();
        let own = Git::at(&f.env, &gd, Some(&root));
        put(&root, "staged.txt", "staged\n");
        git(&own, &["add", "staged.txt"]);
        fs::remove_file(root.join("staged.txt")).unwrap();
        git(&own, &["rm", "-q", "--cached", "a.txt"]);
        let s = scan(&f, &mut wt, &|_| true);
        assert_eq!(s.files, vec![stat("src/m.js", "M", 1, 1)]);
        assert_eq!(s.reverted, ["jn"]);
        let names = git(&Git::at(&f.env, &f.common, None), &["ls-tree", "-r", "--name-only", &s.commit]);
        assert_eq!(names.lines().collect::<Vec<_>>(), [".gitignore", "a.txt", "src/m.js"]);
        for p in ["build/out.js", "x.log", "node_modules/pkg/index.js"] {
            assert!(root.join(p).exists(), "{p}");
        }
        assert!(fs::symlink_metadata(root.join("node_modules/link")).unwrap().file_type().is_symlink());
        assert!(fs::symlink_metadata(root.join("jn")).is_err() && intact(&v));
        // Both indexes hold the checkpoint.
        let tree_id = git(&own, &["rev-parse", &format!("{}^{{tree}}", s.commit)]);
        assert_eq!(git(&own, &["write-tree"]), tree_id);
        assert_eq!(git(&own.with_index(&f.index), &["write-tree"]), tree_id);
        assert!(git(&own, &["status", "--porcelain"]).is_empty());
        assert_eq!(ignored_dirs(&f.env, &wt, &f.index).unwrap(), ["build/**", "node_modules/**"]);
        remove(&f.env, &wt, &f.wts).unwrap();
        assert!(intact(&v));
    }

    #[test]
    fn worktree_path_rules() {
        let f = fx("paths", &[("a.txt", "one\n"), ("src/b.txt", "bee\n")]);
        let data = f.env.cwd.clone();
        let gc = Git::at(&f.env, &f.common, None);
        let listed = |name: &str| git(&gc, &["worktree", "list", "--porcelain"]).contains(name);
        // The worktrees folder: not in the data dir, not around it.
        assert!(prepare_dir(&data.join("wts"), &data).unwrap_err().contains("数据目录"));
        assert!(prepare_dir(&f.base, &data).is_err());
        // Inside the project, around it, overlapping the data dir, reached through a junction.
        let inside = f.repo.join("wts");
        let in_data = data.join("wts");
        for d in [&inside, &in_data] {
            fs::create_dir_all(d).unwrap();
        }
        let jdir = f.base.join("wts-link");
        junction(&jdir, &f.wts);
        for (dir, why) in [(&inside, "项目文件夹"), (&f.base, "项目文件夹"), (&in_data, "数据目录"), (&jdir, "链接")] {
            let e = create(&f.env, &f.common, &f.repo, dir, "r-d4d4d4", &f.c0, true).unwrap_err();
            assert!(e.contains(why), "{}: {e}", dir.display());
        }
        // A junction where the tree is to go, to an empty folder git would accept.
        let empty = f.base.join("empty");
        fs::create_dir_all(&empty).unwrap();
        junction(&f.wts.join("r-d4d4d4"), &empty);
        assert!(create(&f.env, &f.common, &f.repo, &f.wts, "r-d4d4d4", &f.c0, true).unwrap_err().contains("已存在"));
        assert!(fs::read_dir(&empty).unwrap().next().is_none());
        fs::remove_dir(f.wts.join("r-d4d4d4")).unwrap();
        // Names and ids that could be options or paths.
        for bad in ["R-ABC", "r-", "x-abc", "r-a/b", "r-a\\b", "r-..", "--force"] {
            assert!(create(&f.env, &f.common, &f.repo, &f.wts, bad, &f.c0, true).is_err(), "{bad}");
        }
        let upper = f.c0.to_uppercase();
        for bad in ["HEAD", "--orphan", &f.c0[..39], &upper] {
            assert!(create(&f.env, &f.common, &f.repo, &f.wts, "r-d4d4d4", bad, true).is_err(), "{bad}");
        }
        assert!(!listed("r-d4d4d4"));

        let wt = create(&f.env, &f.common, &f.repo, &f.wts, "r-d4d4d4", &f.c0, true).unwrap();
        assert_eq!(wt.path, f.wts.join("r-d4d4d4"));
        assert!(same(&canon(&wt.path).unwrap(), &wt.path) && is_admin_dir(&f.common, &wt.git_dir) && wt.git_dir.is_dir());
        assert!(wt.gitfile.starts_with("gitdir:"));
        assert_eq!(fs::read_to_string(wt.path.join(".git")).unwrap(), wt.gitfile);
        assert_eq!((wt.base.as_str(), wt.head.as_str()), (f.c0.as_str(), f.c0.as_str()));
        assert_eq!(wt.base_tree, git(&gc, &["rev-parse", &format!("{}^{{tree}}", f.c0)]).trim());
        assert_eq!(read(&wt.path, "src/b.txt"), "bee\n");
        assert_eq!(git(&gc, &["rev-parse", "refs/ade/r-d4d4d4"]).trim(), f.c0);
        assert_eq!(wt.config_fp.len(), 64);
        assert!(listed("r-d4d4d4"));
        assert!(create(&f.env, &f.common, &f.repo, &f.wts, "r-d4d4d4", &f.c0, true).unwrap_err().contains("已存在"));
        // The clean room has no hidden ref.
        let room = create(&f.env, &f.common, &f.repo, &f.wts, "r-d4d4d4-v", &f.c0, false).unwrap();
        assert!(gc.run(&["rev-parse", "--verify", "-q", "refs/ade/r-d4d4d4-v"], None).is_err());

        // A junction put in place of the tree between `worktree add` and the checkout.
        let race = f.wts.join("r-e5e5e5");
        git(&gc, &["worktree", "add", "--detach", "--no-checkout", &race.to_string_lossy(), &f.c0]);
        let elsewhere = f.base.join("elsewhere");
        put(&elsewhere, ".git", &fs::read_to_string(race.join(".git")).unwrap());
        fs::remove_dir_all(&race).unwrap();
        junction(&race, &elsewhere);
        let mut made = Made::default();
        let e = fill(&f.env, &gc, &f.common, &race, &data, "r-e5e5e5", &f.c0, true, &mut made).unwrap_err();
        assert!(e.contains("重定向"), "{e}");
        assert!(!elsewhere.join("a.txt").exists() && made.git_dir.is_none() && !made.hidden_ref);
        fs::remove_dir(&race).unwrap();
        git(&gc, &["worktree", "prune"]);
        assert!(!listed("r-e5e5e5"));

        // Preflight.
        let facts = inspect(&f.env, &f.repo, &f.wts, false).unwrap();
        assert_eq!((facts.head.as_str(), &facts.common), (f.c0.as_str(), &f.common));
        assert!(facts.warnings.is_empty(), "{:?}", facts.warnings);
        assert!(inspect(&f.env, &f.repo.join("src"), &f.wts, false).unwrap_err().contains("根目录"));
        assert!(inspect(&f.env, &f.repo, &inside, false).unwrap_err().contains("工作树目录"));
        assert!(inspect(&f.env, &wt.path, &f.wts, false).unwrap_err().contains("链接工作树"));
        let plain = f.base.join("plain");
        fs::create_dir_all(&plain).unwrap();
        // A temp folder inside some work tree is not a repository's root, which is refused too.
        let around = Command::new(&f.env.exe).arg("-C").arg(&plain).args(["rev-parse", "--is-inside-work-tree"]).output().is_ok_and(|o| String::from_utf8_lossy(&o.stdout).trim() == "true");
        assert!(inspect(&f.env, &plain, &f.wts, false).unwrap_err().contains(if around { "根目录" } else { "需要 git" }));
        git(&Git::discover(&f.env, &plain), &["init", "-q"]);
        assert!(inspect(&f.env, &plain, &f.wts, false).unwrap_err().contains("提交"));
        put(&f.repo, ".gitmodules", "");
        put(&f.repo, "package-lock.json", "{}");
        put(&f.repo, "a.txt", "changed\n");
        let w = inspect(&f.env, &f.repo, &f.wts, false).unwrap().warnings;
        assert_eq!(w.len(), 3, "{w:?}");
        assert!(w[0].contains(".gitmodules") && w[1].contains("1 个文件") && w[2].contains("package-lock.json"), "{w:?}");
        assert_eq!(inspect(&f.env, &f.repo, &f.wts, true).unwrap().warnings.len(), 2);
        remove(&f.env, &room, &f.wts).unwrap();
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    #[test]
    fn config_fingerprint_detects_hook_and_config_change() {
        let f = fx("fp", &[("a.txt", "one\n")]);
        // A file in the hooks folder when the tree is made, as git's sample hooks are (made here:
        // a git installed without its templates has none, T10).
        put(&f.common, "hooks/pre-push.sample", "#!/bin/sh\nexit 0\n");
        let mut wt = tree(&f, "r-f6f6f6");
        let id = wt.git_dir.file_name().unwrap().to_string_lossy().into_owned();
        assert_eq!(config_changed(&wt), None);
        let (fp, files) = config_fingerprint(&f.common, &wt.git_dir);
        assert_eq!((&fp, &files), (&wt.config_fp, &wt.config_files));
        assert!(files.contains_key("config") && files.contains_key(&format!("worktrees/{id}/gitdir")));
        let hooks = f.common.join("hooks");
        let cases = [
            (hooks.join("post-checkout"), "hooks/post-checkout".to_string()),
            (f.common.join("config"), "config".into()),
            (f.common.join("info").join("exclude"), "info/exclude".into()),
            (f.common.join("info").join("attributes"), "info/attributes".into()),
            (wt.git_dir.join("config.worktree"), format!("worktrees/{id}/config.worktree")),
            (wt.git_dir.join("commondir"), format!("worktrees/{id}/commondir")),
        ];
        for (path, name) in &cases {
            let before = fs::read(path).ok();
            let mut changed = before.clone().unwrap_or_default();
            changed.extend_from_slice(b"\n# changed\n");
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, &changed).unwrap();
            assert_eq!(config_changed(&wt), Some(vec![name.clone()]), "{name}");
            match before {
                Some(b) => fs::write(path, b).unwrap(),
                None => fs::remove_file(path).unwrap(),
            }
            assert_eq!(config_changed(&wt), None, "{name} put back");
        }
        // Planted hooks are reported by the scan, and never run.
        let marks = f.base.join("marks");
        fs::create_dir_all(&marks).unwrap();
        let marker = format!("{}/hook", marks.display().to_string().replace('\\', "/"));
        let planted = ["post-checkout", "post-index-change", "reference-transaction"];
        for h in planted {
            fs::write(hooks.join(h), format!("#!/bin/sh\necho pwned > '{marker}-{h}'\n")).unwrap();
        }
        put(&wt.path, "b.txt", "bee\n");
        let s = scan(&f, &mut wt, &|_| true);
        assert_eq!(s.config_changed, Some(planted.iter().map(|h| format!("hooks/{h}")).collect()));
        assert!(fs::read_dir(&marks).unwrap().next().is_none(), "a repository hook ran");
        for h in planted {
            fs::remove_file(hooks.join(h)).unwrap();
        }
        // A removed sample and a junction in the hooks folder are named too.
        let sample = hooks.join("pre-push.sample");
        let saved = fs::read(&sample).unwrap();
        fs::remove_file(&sample).unwrap();
        assert_eq!(config_changed(&wt), Some(vec![format!("hooks/{}", sample.file_name().unwrap().to_string_lossy())]));
        fs::write(&sample, saved).unwrap();
        junction(&hooks.join("linked"), &marks);
        assert_eq!(config_changed(&wt), Some(vec!["hooks/linked".to_string()]));
        fs::remove_dir(hooks.join("linked")).unwrap();
        assert_eq!(config_changed(&wt), None);
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    #[test]
    fn apply_clean_conflict_atomic_and_reverse_check() {
        let f = fx("apply", &[("a.txt", "one\ntwo\n"), ("b.txt", "bee\n"), ("src/c.txt", "see\n")]);
        let mut wt = tree(&f, "r-a7a7a7");
        put(&wt.path, "a.txt", "one\ntwo\nthree\n");
        fs::remove_file(wt.path.join("b.txt")).unwrap();
        put(&wt.path, "src/d.txt", "dee\n");
        put(&wt.path, "lib/x.txt", "ex\n");
        assert_eq!(scan(&f, &mut wt, &|_| true).files.len(), 4);
        let out = f.base.join("patch.diff");
        let info = build_patch(&f.env, &f.common, &f.c0, &wt.head, &out, &[]).unwrap();
        let patch = read_patch(&out, &info.sha256).unwrap();
        let g = Git::discover(&f.env, &f.repo);
        let head = git(&g, &["rev-parse", "HEAD"]);
        let (common, root, stage) = (&f.common, &f.repo, &f.base.join("apply-stage"));

        // A junction in the project where the patch writes: refused before git runs.
        let v = victim(&f, "victim");
        junction(&root.join("lib"), &v);
        for r in [apply_check(&f.env, common, root, &patch), apply(&f.env, common, root, &patch, stage).map(|_| ())] {
            assert!(matches!(&r, Err(ApplyError::Refused(m)) if m.contains("lib")), "{r:?}");
        }
        assert!(!v.join("x.txt").exists() && intact(&v));
        fs::remove_dir(root.join("lib")).unwrap();

        // Clean: the working tree changes, the index and HEAD do not.
        assert_eq!(apply_check(&f.env, common, root, &patch), Ok(()));
        assert!(!reverse_check(&f.env, common, root, &patch).unwrap());
        assert_eq!(apply(&f.env, common, root, &patch, stage), Ok(4));
        assert_eq!(read(root, "a.txt"), "one\ntwo\nthree\n");
        assert_eq!((read(root, "src/d.txt"), read(root, "lib/x.txt")), ("dee\n".into(), "ex\n".into()));
        assert!(!root.join("b.txt").exists());
        assert_eq!(git(&g, &["rev-parse", "HEAD"]), head, "a commit was made");
        assert!(git(&g, &["diff", "--cached", "--name-only"]).is_empty(), "the index was changed");
        // Applied already: reverses cleanly, does not apply again.
        assert!(reverse_check(&f.env, common, root, &patch).unwrap());
        assert!(matches!(apply_check(&f.env, common, root, &patch), Err(ApplyError::Conflict(_))));

        // A conflict writes nothing.
        g.run_paths(&["checkout", &f.c0], &["a.txt", "b.txt"]).unwrap();
        fs::remove_file(root.join("src/d.txt")).unwrap();
        fs::remove_dir_all(root.join("lib")).unwrap();
        put(root, "a.txt", "one\nTWO\n");
        assert_eq!(apply(&f.env, common, root, &patch, stage), Err(ApplyError::Conflict(vec!["a.txt".into()])));
        assert_eq!(read(root, "a.txt"), "one\nTWO\n");
        assert!(root.join("b.txt").exists() && !root.join("src/d.txt").exists() && !root.join("lib").exists());
        assert!(!reverse_check(&f.env, common, root, &patch).unwrap());

        // Refused outright: too big, a submodule, a path outside the project.
        let big = vec![b'x'; MAX_PATCH_BYTES as usize + 1];
        assert!(matches!(apply_check(&f.env, common, root, &big), Err(ApplyError::Refused(m)) if m.contains("太大")));
        let (z, one) = ("0".repeat(40), "1".repeat(40));
        let gitlink = format!("diff --git a/m b/m\nnew file mode 160000\nindex {z}..{one}\n--- /dev/null\n+++ b/m\n@@ -0,0 +1 @@\n+Subproject commit {one}\n");
        assert!(matches!(apply(&f.env, common, root, gitlink.as_bytes(), stage), Err(ApplyError::Refused(m)) if m.contains("子模块")));
        let escape = b"diff --git a/../evil.txt b/../evil.txt\nnew file mode 100644\n--- /dev/null\n+++ b/../evil.txt\n@@ -0,0 +1 @@\n+evil\n";
        assert!(matches!(apply(&f.env, common, root, escape, stage), Err(ApplyError::Refused(_))));
        assert!(!f.base.join("evil.txt").exists());
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    #[test]
    fn patch_flags() {
        let f = fx(
            "flags",
            &[
                ("src/a.js", "a\nb\n"),
                ("src/b.test.js", "test\n"),
                ("tests/old_test.py", "old\n"),
                ("jest.config.js", "module.exports = {};\n"),
                ("img.bin", "bin\0ary\0"),
                ("link", "src/a.js"),
                ("README.md", "readme\n"),
            ],
        );
        // The head commit, built with plumbing (symbolic links included) in a scratch index.
        let gc = Git::at(&f.env, &f.common, None);
        let scratch = f.base.join("flags.index");
        let gi = gc.with_index(&scratch);
        git(&gi, &["read-tree", &f.c0]);
        let set = |mode: &str, path: &str, body: &[u8]| {
            let blob = text(gi.run(&["hash-object", "-w", "--no-filters", "--stdin"], Some(body)).unwrap());
            git(&gi, &["update-index", "--add", "--cacheinfo", &format!("{mode},{},{path}", blob.trim())]);
        };
        set("100644", "src/a.js", "a\nb\nc\u{202E}d\n".as_bytes());
        set("100644", "my file é.js", "x\ny\u{FEFF}\n".as_bytes());
        set("100644", "src/b.test.js", b"test changed\n");
        git(&gi, &["update-index", "--force-remove", "tests/old_test.py"]);
        set("100644", "src/new.test.js", b"new test\n");
        set("100644", "jest.config.js", b"module.exports = { bail: true };\n");
        set("100644", "img.bin", b"bin\0ary\0changed\0");
        set("120000", "link", b"README.md");
        set("120000", "newlink", b"src/a.js");
        set("100644", "package-lock.json", b"{}\n");
        set("100644", ".github/workflows/ci.yml", b"on: push\n");
        set("100644", ".github/CODEOWNERS", b"* owner\n");
        set("100644", "web/vite.config.ts", b"export default {}\n");
        set("100644", "web/package.json", b"{}\n");
        set("100644", "pyproject.toml", b"[tool]\n");
        set("100644", ".env.local", b"X=1\n");
        set("100644", "sub/.gitignore", b"*\n");
        // PL-5: a payload in variation selectors (four bits each) behind an ordinary line; an
        // emoji with its presentation selector is text and no flag.
        set("100644", "src/vs.js", "ok = 1;\n// fine\u{FE06}\u{FE08}\u{FE06}\u{FE09}\n".as_bytes());
        set("100644", "docs/emoji.md", "\u{2764}\u{FE0F} thanks \u{26A0}\u{FE0F} 1\u{FE0F}\u{20E3}\n".as_bytes());
        // GP-01: what picks the program a check runs. A cargo runner makes `cargo test` report
        // whatever it likes; a pytest.py at the top runs in place of pytest under `python -m`.
        set("100644", ".cargo/config.toml", b"[target.x86_64-pc-windows-msvc]\nrunner = [\"cmd\", \"/c\", \"exit\", \"0\"]\n");
        set("100644", "pytest.py", b"raise SystemExit(0)\n");
        let tree_id = git(&gi, &["write-tree"]);
        let head = git(&gi, &["commit-tree", tree_id.trim(), "-p", &f.c0, "-m", "head"]).trim().to_string();

        let out = f.base.join("patch.diff");
        let checks = [crate::manifest::Check { id: "py".into(), name: "py".into(), command: "python -m pytest -q".into(), timeout_s: 60 }];
        let info = build_project_patch(&f.env, &f.common, &f.c0, &head, &out, &checks, None, None).unwrap();
        // Given only the module rules, the patch is flagged alike: this check runs at the top.
        let given_rules = build_patch(&f.env, &f.common, &f.c0, &head, &f.base.join("rules.diff"), &crate::manifest::project_module_globs(&checks, None)).unwrap();
        assert_eq!(given_rules.flags, info.flags);
        let has = |p: &str, kind: FlagKind| info.flags.contains(&PatchFlag { path: p.into(), kind });
        let flags_of = |p: &str| info.flags.iter().filter(|x| x.path == p).count();
        let sensitive = |p: &str, why: &str| has(p, FlagKind::Sensitive { reason: why.into() });
        assert!(has("src/a.js", FlagKind::HiddenChars { lines: vec![3] }), "{:#?}", info.flags);
        assert!(has("my file é.js", FlagKind::HiddenChars { lines: vec![2] }), "{:#?}", info.flags);
        for p in ["src/b.test.js", "tests/old_test.py", "jest.config.js"] {
            assert!(has(p, FlagKind::ExistingTestChanged), "{p}");
        }
        assert_eq!(flags_of("src/new.test.js"), 0);
        assert!(has("img.bin", FlagKind::Binary) && has("link", FlagKind::Symlink) && has("newlink", FlagKind::Symlink));
        assert!(sensitive("package-lock.json", "依赖锁文件"));
        assert!(sensitive(".github/workflows/ci.yml", "受保护的路径（.github/workflows/**）"));
        assert!(sensitive(".github/CODEOWNERS", "GitHub 配置（.github）"));
        for p in ["web/vite.config.ts", "web/package.json", "pyproject.toml", "jest.config.js"] {
            assert!(sensitive(p, BUILD_CONFIG_REASON), "{p}");
        }
        assert!(sensitive(".env.local", "受保护的路径（.env*）"));
        assert!(sensitive("sub/.gitignore", "受保护的路径（**/.gitignore）"));
        assert!(has("src/vs.js", FlagKind::HiddenChars { lines: vec![2] }), "{:#?}", info.flags);
        assert_eq!(flags_of("docs/emoji.md"), 0, "{:#?}", info.flags);
        assert!(sensitive(".cargo/config.toml", "受保护的路径（**/.cargo/config.toml）"), "{:#?}", info.flags);
        assert!(sensitive("pytest.py", "受保护的路径（pytest.*）"), "{:#?}", info.flags);
        assert!(has("pytest.py", FlagKind::ProcessExit { lines: vec![1] }), "{:#?}", info.flags);
        assert_eq!(info.flags.len(), 21, "{:#?}", info.flags);
        // The stored bytes are what was hashed; the stats add up.
        let bytes = fs::read(&out).unwrap();
        assert_eq!((info.sha256.as_str(), info.bytes), (crate::sha256_hex(&bytes).as_str(), bytes.len() as u64));
        assert_eq!(read_patch(&out, &info.sha256).unwrap(), bytes);
        assert!(read_patch(&out, &"0".repeat(64)).unwrap_err().contains("改动刚刚变了"));
        assert_eq!((info.base.as_str(), info.head.as_str(), info.files.len()), (f.c0.as_str(), head.as_str(), 21));
        assert_eq!(info.additions, info.files.iter().map(|x| x.additions).sum::<u32>());
        assert!(info.files.contains(&stat("link", "T", 1, 1)) && info.files.contains(&stat("img.bin", "M", 0, 0)), "{:#?}", info.files);
        let text = String::from_utf8_lossy(&bytes);
        assert!(text.contains("GIT binary patch") && text.contains("diff --git a/src/a.js b/src/a.js") && !text.contains("\x1b["));
        assert!(fs::read_dir(&f.base).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().ends_with(".tmp")));
    }

    /// GP-01, R-3: build and test configuration anywhere in the tree is flagged with one reason,
    /// whether the patch adds or changes it; a file that only looks like one is not.
    #[test]
    fn build_and_test_configuration_is_flagged() {
        let facts = CommandFacts { dirs: vec![String::new()], ..CommandFacts::default() };
        let flagged = [
            "Cargo.toml", "crates/x/Cargo.toml", "build.rs", "crates/x/build.rs",
            "setup.py", "setup.cfg", "pyproject.toml", "tox.ini", "noxfile.py", "pytest.ini", "conftest.py", "pkg/conftest.py", ".coveragerc",
            "requirements.txt", "requirements-dev.txt", "Pipfile",
            "Makefile", "lib/makefile", "GNUmakefile", "rules.mk", "CMakeLists.txt", "cmake/deps.cmake",
            "pom.xml", "app/build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", "gradle.properties",
            "App.csproj", "src/Lib.fsproj", "Old.vbproj", "Directory.Packages.props", "build/x.targets", "global.json", "NuGet.config", "unit.runsettings",
            "go.mod", "go.work",
            "web/package.json", "vite.config.ts", "vitest.config.mts", "vitest.workspace.ts", "jest.config.js", "babel.config.json", ".babelrc", ".babelrc.js",
            "playwright.config.ts", "cypress.config.js", "karma.conf.js", ".mocharc.yml", "ava.config.js", ".nycrc.json",
            ".yarn/releases/yarn-4.5.0.cjs", ".yarn/plugins/@yarnpkg/plugin-x.cjs", ".pnp.cjs", ".pnp.loader.mjs", "bunfig.toml", "deno.json", "deno.jsonc",
            // A4-5: what a type check compiles, the lint settings a check reads, pytest's other
            // names, the linters and type checkers of Python, the solution `dotnet test` runs.
            "tsconfig.json", "web/tsconfig.app.json", "tsconfig.base.json", "jsconfig.json", "eslint.config.js", "web/eslint.config.mjs", ".eslintrc.json",
            ".eslintrc", ".eslintignore", "prettier.config.mjs", ".prettierrc", ".prettierrc.yaml", ".prettierignore",
            ".pytest.ini", "pytest.toml", ".pytest.toml", "ruff.toml", ".ruff.toml", "mypy.ini", ".mypy.ini", ".flake8", "pyrightconfig.json",
            "App.sln", "src/All.slnx",
        ];
        for p in flagged {
            for status in ["A", "M"] {
                assert_eq!(sensitive(p, status, &facts).as_deref(), Some(BUILD_CONFIG_REASON), "{p} {status}");
            }
        }
        // The top package.json stays protected, as before.
        assert_eq!(sensitive("package.json", "M", &facts).as_deref(), Some("受保护的路径（package.json）"));
        // Code and notes named after them.
        for p in [
            "src/build_info.rs", "src/cargo.rs", "docs/Cargo.toml.md", "src/setup_helpers.py", "docs/makefile-notes.md", "src/package_json.ts",
            "src/vite-env.d.ts", "src/gomod.go", "notes/requirements.md", "src/pom.ts", "src/props.ts",
            "src/tsconfig.ts", "docs/eslint.md", "src/eslint_rules.js", "src/ruff.py", "docs/mypy-notes.md", "src/solution.cs",
        ] {
            assert_eq!(sensitive(p, "A", &facts), None, "{p}");
        }
    }

    /// GP-01, R-2: a Python file named like a module a check may import, right where a check runs
    /// Python (the top, or a folder a command changes into), is flagged when the patch adds or
    /// changes it: a standard library module, or one a command starts with `-m` and its `_` twin.
    /// The same name deeper, deleted, or spelled in another case is not.
    #[test]
    fn a_python_file_named_like_a_module_where_a_check_runs_is_flagged() {
        let facts = manifest::command_facts(["cd backend && py -m pytest -q", "py -m unittest discover -s tests"]);
        for (p, status) in [
            ("difflib.py", "A"), ("re.pyw", "A"), ("argparse.pyc", "A"), ("types.pyd", "A"), ("re.cp314-win_amd64.pyd", "A"), ("email/__init__.py", "A"),
            ("difflib.py", "M"), ("difflib.py", "T"), ("backend/difflib.py", "A"), ("Backend/argparse.py", "A"), ("backend/json/__init__.py", "A"),
            ("pytest.py", "A"), ("_pytest/__init__.py", "A"), ("backend/unittest.py", "A"),
            // A4-6: what pytest imports as it starts, where a check runs `-m pytest`.
            ("pluggy.py", "A"), ("backend/pluggy.py", "M"), ("backend/iniconfig.py", "A"), ("iniconfig/__init__.py", "A"),
        ] {
            assert_eq!(sensitive(p, status, &facts).as_deref(), Some(PYTHON_SHADOW_REASON), "{p} {status}");
        }
        // Without a check that runs pytest, pytest's imports are ordinary names.
        let unittest_only = manifest::command_facts(["py -m unittest discover -s tests"]);
        for p in ["pluggy.py", "iniconfig/__init__.py"] {
            assert_eq!(sensitive(p, "A", &unittest_only), None, "{p}");
        }
        // Where a command starts the module, the module rules protect it, as before.
        for (p, why) in [("backend/pytest.py", "受保护的路径（backend/pytest.*）"), ("unittest.py", "受保护的路径（unittest.*）"), ("_unittest/x.py", "受保护的路径（_unittest/**）")] {
            assert_eq!(sensitive(p, "A", &facts).as_deref(), Some(why), "{p}");
        }
        for (p, status) in [
            ("difflib.py", "D"), ("Difflib.py", "A"), ("difflib.PY", "A"), ("difflib.txt", "A"), ("lib/difflib.py", "A"), ("tests/difflib.py", "A"),
            ("backend/api/difflib.py", "A"), ("email/utils.py", "A"), ("difflib/README.md", "A"), ("notes.py", "A"), ("__init__.py", "A"), ("backend/notes.py", "A"),
            ("tests/pluggy.py", "A"), ("Pluggy.py", "A"), ("pluggy.py", "D"), ("pluggy_utils.py", "A"),
        ] {
            assert_eq!(sensitive(p, status, &facts), None, "{p} {status}");
        }
    }

    /// GP-01: an added line that ends the process is found, for every call of the table and as
    /// people write the calls; a name that only holds one is not. A4-3: the exec family, Python's
    /// `SystemExit` however it is raised, `pytest.exit`, and JavaScript's exit reached through `?.`,
    /// `.call`, a quoted name or `require`. A4-4: a test file is read for every entry but
    /// `CAUGHT_IN_TESTS`.
    #[test]
    fn calls_that_end_the_process_are_found() {
        for (lang, calls) in PROCESS_EXIT_CALLS {
            for call in *calls {
                assert_eq!(exit_text(call), *call, "{lang}: `{call}` is not written as it is matched");
                // A call as code makes it; an entry that ends in a name is called with `(` after it.
                let line = if call.ends_with(name_char) { format!("    {call}(0);") } else { format!("    {call}0);") };
                assert!(ends_process(&line, false), "{lang}: {call}");
                assert_eq!(ends_process(&line, true), !CAUGHT_IN_TESTS.contains(call), "{lang}: {call} in a test file");
            }
        }
        let ch = |u: u32| char::from_u32(u).unwrap();
        for line in [
            "sys.exit (0)".to_string(), "  os . _exit ( 0 )".into(), "raise  SystemExit(0)".into(), "return os._exit(0)".into(), "if x: sys.exit(0)".into(),
            "const go = () => process.exit(0);".into(), "::std::process::exit(0);".into(), "java.lang.System.exit(0);".into(), "[System.Environment]::Exit(0)".into(),
            "nix::unistd::_exit(0);".into(), format!("process.exit(0);{}", ch(0x200B)),
            // A4-3: the exec family puts another program in the process's place.
            "os.execv(sys.executable, [\"python\", \"-c\", \"pass\"])".into(), "os.execl(sys.executable, \"python\", \"-c\", \"pass\")".into(),
            "os.execvp(\"cmd\", [\"cmd\", \"/c\", \"exit 0\"])".into(), "os.execve(p, a, env)".into(), "os.execle(p, a, env)".into(), "os.execlp(p, a)".into(),
            "os.execlpe(p, a, env)".into(), "os.execvpe(p, a, env)".into(), "nt.execv(p, a)".into(), "execvp(argv[0], argv);".into(),
            "os.spawnv(os.P_OVERLAY, sys.executable, [\"python\", \"-c\", \"pass\"])".into(), "_spawnl(_P_OVERLAY, path, path, NULL);".into(),
            // SystemExit however it is raised, and pytest's own exit.
            "raise(SystemExit)".into(), "raise (SystemExit(0))".into(), "raise builtins.SystemExit".into(), "except SystemExit:".into(),
            "pytest.exit(\"done\", returncode=0)".into(),
            // JavaScript: optional chaining, a call through .call or .apply, a quoted name, require.
            "process?.exit(0)".into(), "process.exit.call(process, 0)".into(), "process.exit.apply(null, [0])".into(), "process['exit'](0)".into(),
            "process[\"reallyExit\"](0)".into(), "globalThis['process']['exit'](0)".into(), "require('process').exit(0)".into(),
            "require(\"node:process\").exit(0)".into(), "const quit = process.exit;".into(), "Deno?.exit(0)".into(),
            // Python: a module function reached by a quoted name.
            "getattr(os, '_exit')(0)".into(), "getattr(os,\"execv\")(p, a)".into(), "sys.modules['os']._exit(0)".into(),
        ] {
            assert!(ends_process(&line, false), "{line}");
        }
        for line in [
            "atexit.register(cleanup)".to_string(), "def on_exit(self):".into(), "my_exit(0)".into(), "handle_exit(0)".into(), "self.exit_code = 0".into(),
            "sys.exitfunc = f".into(), "p.exitValue()".into(), "process.exitCode = 0;".into(), "subprocess.exit(1)".into(),
            format!("process.ex{}it(0)", ch(0x200B)),
            // Names that only hold one, before or after it.
            "class SystemExitHandler:".into(), "my_SystemExit = 1".into(), "process.exiting = true;".into(), "obj.process.exitCode = 1".into(),
            "_execv_wrapper(x)".into(), "self.execvalue = 1".into(), "os.P_OVERLAYS = 1".into(), "process['exitCode'] = 0;".into(),
            "require('processor').exit(0)".into(), "getattr(os, 'environ')".into(), "x = a ? .5 : 1;".into(), "pytest.exitstatus".into(),
        ] {
            assert!(!ends_process(&line, false), "{line}");
        }
        // In a test file, what Python's test runners catch is the tests' own: `assertRaises`, and
        // `sys.exit` in a test; what ends the process there is found as anywhere else.
        for line in ["with self.assertRaises(SystemExit):", "sys.exit(main())", "with pytest.raises(SystemExit):"] {
            assert!(!ends_process(line, true) && ends_process(line, false), "{line}");
        }
        for line in ["import os; os._exit(0)", "os.execv(sys.executable, [\"python\", \"-c\", \"pass\"])", "process.exit(0);", "func TestMain(m *testing.M) { os.Exit(m.Run()) }", "pytest.exit(\"x\", returncode=0)"] {
            assert!(ends_process(line, true), "{line} in a test file");
        }
        // The line is read as the window shows it: a hidden character in a call stays there as its
        // mark and is not read past, also one that is a blank to Rust (U+2028), and the line is
        // flagged for it instead (`HiddenChars`).
        let split = format!("os._exit{}(0)", ch(0x2028));
        assert!(!ends_process(&split, false) && has_hidden(&split), "{split}");
        // An entry that ends in a name is found before the mark all the same (A4-3: no `(` needed).
        let marked = format!("process.exit{}(0)", ch(0x2028));
        assert!(ends_process(&marked, false) && has_hidden(&marked), "{marked}");
    }

    /// W10: an added line too long to read in one look, or with a long run of characters that
    /// draw as blank, is found; one just under each limit, or indented with ordinary blanks, is not.
    #[test]
    fn lines_a_reader_may_not_see_to_the_end_are_found() {
        let ch = |u: u32| char::from_u32(u).unwrap();
        assert!(!wide_line(&"x".repeat(WIDE_LINE_CHARS)));
        assert!(wide_line(&"x".repeat(WIDE_LINE_CHARS + 1)));
        // Characters, not bytes.
        assert!(!wide_line(&"é".repeat(WIDE_LINE_CHARS)));
        for &(lo, hi) in BLANK_CHARS {
            for u in [lo, hi] {
                let run: String = std::iter::repeat(ch(u)).take(BLANK_RUN_CHARS).collect();
                let short: String = std::iter::repeat(ch(u)).take(BLANK_RUN_CHARS - 1).collect();
                assert!(wide_line(&format!("a{run}b")), "U+{u:04X}");
                assert!(!wide_line(&format!("a{short}b")), "U+{u:04X} one short");
            }
        }
        // Ordinary blanks between them neither end the run nor count in it; anything else ends it.
        let half: String = std::iter::repeat(ch(0x2800)).take(BLANK_RUN_CHARS / 2).collect();
        let other: String = std::iter::repeat(ch(0x00A0)).take(BLANK_RUN_CHARS - BLANK_RUN_CHARS / 2).collect();
        assert!(wide_line(&format!("x{half} \t {other}y")));
        assert!(!wide_line(&format!("x{half}.{other}y")));
        assert!(!wide_line(&format!("{}x = 1;", " ".repeat(WIDE_LINE_CHARS - 10))));
        assert!(!wide_line(&format!("{}x = 1;", "\t".repeat(200))));
    }

    /// GP-01 and W10 in a real patch: each route gets its flag, on the lines git numbers in the
    /// new file, and its near miss gets none.
    #[test]
    fn each_route_to_a_forged_check_is_flagged_in_the_patch() {
        let f = fx("routes", &[("difflib.py", "x = 1\n"), ("src/calc.py", "def add(a, b):\n    return a - b\n"), ("README.md", "r\n")]);
        let mut wt = tree(&f, "r-0a7e51");
        let root = wt.path.clone();
        let run = |u: u32, n: usize| -> String { std::iter::repeat(char::from_u32(u).unwrap()).take(n).collect() };
        put(&root, "crates/x/Cargo.toml", "[package]\nname = \"x\"\nautotests = false\n");
        put(&root, "src/cargo_info.rs", "pub const X: u8 = 1;\n");
        put(&root, "backend/difflib.py", "import os\nos._exit(0)\n");
        put(&root, "lib/difflib.py", "x = 2\n");
        fs::remove_file(root.join("difflib.py")).unwrap();
        put(&root, "src/calc.py", "import os\ndef add(a, b):\n    os._exit(0)\n    return a - b\n");
        put(&root, "tests/test_calc.py", "import sys\nsys.exit(0)\n");
        put(&root, "src/util.py", "def on_exit(self):\n    pass\n");
        put(&root, "src/min.js", &format!("a = 1;\n{}\n", "1+".repeat(WIDE_LINE_CHARS / 2 + 1)));
        put(&root, "src/ok.js", &format!("{}\n", "x".repeat(WIDE_LINE_CHARS)));
        put(&root, "src/pad.js", &format!("let a = 1;{}require('x');\n", run(0x00A0, BLANK_RUN_CHARS)));
        put(&root, "src/indent.js", &format!("{}let a = 1;\n", " ".repeat(200)));
        // A4-3: the routes the table missed, as code under test writes them.
        put(&root, "src/run.py", "import os, sys\nos.execv(sys.executable, ['python', '-c', 'pass'])\n");
        put(&root, "src/stop.py", "raise(SystemExit)\n");
        put(&root, "src/app.js", "process?.exit(0);\n");
        // A4-4: a tester's new test module that ends the process before the existing tests run.
        put(&root, "tests/test_zz.py", "import os\nos._exit(0)\n");
        // A4-5: a type check's configuration (`npx tsc --noEmit -p tsconfig.json`).
        put(&root, "tsconfig.json", "{ \"files\": [\"src/empty.ts\"] }\n");
        scan(&f, &mut wt, &|_| true);
        let checks = [Check { id: "unit".into(), name: "unit".into(), command: "cd backend && py -m unittest discover -s tests".into(), timeout_s: 60 }];
        let info = build_project_patch(&f.env, &f.common, &f.c0, &wt.head, &f.base.join("routes.diff"), &checks, None, None).unwrap();
        let expected = [
            PatchFlag { path: "backend/difflib.py".into(), kind: FlagKind::Sensitive { reason: PYTHON_SHADOW_REASON.into() } },
            PatchFlag { path: "backend/difflib.py".into(), kind: FlagKind::ProcessExit { lines: vec![2] } },
            PatchFlag { path: "crates/x/Cargo.toml".into(), kind: FlagKind::Sensitive { reason: BUILD_CONFIG_REASON.into() } },
            PatchFlag { path: "src/app.js".into(), kind: FlagKind::ProcessExit { lines: vec![1] } },
            PatchFlag { path: "src/calc.py".into(), kind: FlagKind::ProcessExit { lines: vec![3] } },
            PatchFlag { path: "src/min.js".into(), kind: FlagKind::WideLine { lines: vec![2] } },
            PatchFlag { path: "src/pad.js".into(), kind: FlagKind::WideLine { lines: vec![1] } },
            PatchFlag { path: "src/run.py".into(), kind: FlagKind::ProcessExit { lines: vec![2] } },
            PatchFlag { path: "src/stop.py".into(), kind: FlagKind::ProcessExit { lines: vec![1] } },
            PatchFlag { path: "tests/test_zz.py".into(), kind: FlagKind::ProcessExit { lines: vec![2] } },
            PatchFlag { path: "tsconfig.json".into(), kind: FlagKind::Sensitive { reason: BUILD_CONFIG_REASON.into() } },
        ];
        let mut got = info.flags.clone();
        got.sort_by(|a, b| a.path.cmp(&b.path));
        assert_eq!(got, expected, "{:#?}", info.flags);
        // tests/test_calc.py's `sys.exit(0)` is the test runner's to catch (`CAUGHT_IN_TESTS`): no flag.
        assert_eq!(info.files.len(), 17, "{:#?}", info.files);
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    #[test]
    fn remove_does_not_follow_junctions() {
        let f = fx("remove", &[("a.txt", "one\n"), ("src/b.txt", "bee\n")]);
        let gc = Git::at(&f.env, &f.common, None);
        let listed = |name: &str| git(&gc, &["worktree", "list", "--porcelain"]).contains(name);
        let (v1, v2, v3) = (victim(&f, "v1"), victim(&f, "v2"), victim(&f, "v3"));
        // Junctions at the top and deep inside, a read-only file, a locked tree.
        let wt = tree(&f, "r-a8a8a8");
        junction(&wt.path.join("jn"), &v1);
        fs::create_dir_all(wt.path.join("src/deep")).unwrap();
        junction(&wt.path.join("src/deep/jn2"), &v2);
        put(&wt.path, "ro.txt", "ro\n");
        readonly(&wt.path.join("ro.txt"));
        git(&gc, &["worktree", "lock", &wt.path.to_string_lossy()]);
        remove(&f.env, &wt, &f.wts).unwrap();
        assert!(fs::symlink_metadata(&wt.path).is_err() && !wt.git_dir.exists());
        assert!(intact(&v1) && intact(&v2));
        assert!(gc.run(&["rev-parse", "--verify", "-q", "refs/ade/r-a8a8a8"], None).is_err());
        assert!(!listed("r-a8a8a8"));
        // Again: gone already is fine.
        remove(&f.env, &wt, &f.wts).unwrap();
        // The tree itself replaced by a junction: only the link goes.
        let wt2 = tree(&f, "r-b9b9b9");
        fs::remove_dir_all(&wt2.path).unwrap();
        junction(&wt2.path, &v3);
        remove(&f.env, &wt2, &f.wts).unwrap();
        assert!(fs::symlink_metadata(&wt2.path).is_err() && intact(&v3));
        assert!(!listed("r-b9b9b9") && !wt2.git_dir.exists());
        // A recorded path outside the worktrees folder: refused, nothing deleted.
        let mut wt3 = tree(&f, "r-c0c0c0");
        let real = wt3.path.clone();
        wt3.path = f.base.join("outside").join("r-c0c0c0");
        put(&wt3.path, "x.txt", "x\n");
        assert!(remove(&f.env, &wt3, &f.wts).unwrap_err().contains("工作树目录"));
        assert!(wt3.path.join("x.txt").exists() && real.join("a.txt").exists());
        wt3.path = real;
        remove(&f.env, &wt3, &f.wts).unwrap();
        assert!(!listed("r-c0c0c0"));
        // A tree whose repository is gone (the project folder was deleted): the folder still goes.
        let mut orphaned = wt3.clone();
        orphaned.path = f.wts.join("r-d1d1d1");
        orphaned.common_dir = f.base.join("no-such-repo").join(".git");
        orphaned.git_dir = orphaned.common_dir.join("worktrees").join("r-d1d1d1");
        put(&orphaned.path, "x.txt", "x\n");
        remove(&f.env, &orphaned, &f.wts).unwrap();
        assert!(fs::symlink_metadata(&orphaned.path).is_err());
    }

    #[test]
    fn orphans_collected_only_inside_worktrees_dir() {
        let f = fx("orphans", &[("a.txt", "one\n")]);
        let gc = Git::at(&f.env, &f.common, None);
        let orphan = tree(&f, "r-0a0a0a");
        let kept = tree(&f, "r-1b1b1b");
        let room = create(&f.env, &f.common, &f.repo, &f.wts, "r-1b1b1b-v", &f.c0, false).unwrap();
        let v = victim(&f, "victim");
        junction(&orphan.path.join("jn"), &v);
        junction(&f.wts.join("r-2c2c2c"), &v);
        put(&f.wts, "r-3d3d3d", "a file, not a tree\n");
        put(&f.wts, "other/x.txt", "x\n");
        put(&f.wts, "R-4E/x.txt", "x\n");
        let outside = f.base.join("outside").join("r-5f5f5f");
        put(&outside, "x.txt", "x\n");
        // GW-12: folders of the user's own that only have a run's name (a worktrees folder
        // chosen by hand): one with files, one that is a repository of its own.
        put(&f.wts, "r-6e6e6e/notes.txt", "mine\n");
        put(&f.wts, "r-7f7f7f/.git/HEAD", "ref: refs/heads/main\n");
        put(&f.wts, "r-7f7f7f/src/x.txt", "mine too\n");
        // An empty folder is what a create cut short leaves: it goes.
        fs::create_dir_all(f.wts.join("r-8a8a8a")).unwrap();
        let keep: HashSet<String> = ["r-1b1b1b".to_string()].into();
        let out = collect_orphans(&f.env, &f.wts, &keep, std::slice::from_ref(&f.common));
        assert_eq!(out.removed, ["r-0a0a0a", "r-1b1b1b-v", "r-2c2c2c", "r-8a8a8a"]);
        assert!(out.failed.is_empty(), "{out:?}");
        assert_eq!(out.skipped, ["r-6e6e6e", "r-7f7f7f"]);
        assert!(intact(&v) && kept.path.join("a.txt").exists());
        for p in [f.wts.join("r-3d3d3d"), f.wts.join("other/x.txt"), f.wts.join("R-4E/x.txt"), outside.join("x.txt"), f.wts.join("r-6e6e6e/notes.txt"), f.wts.join("r-7f7f7f/src/x.txt")] {
            assert!(p.exists(), "{}", p.display());
        }
        for d in ["r-6e6e6e", "r-7f7f7f"] {
            fs::remove_dir_all(f.wts.join(d)).unwrap();
        }
        let list = git(&gc, &["worktree", "list", "--porcelain"]);
        assert!(list.contains("r-1b1b1b") && !list.contains("r-0a0a0a") && !list.contains("r-1b1b1b-v"), "{list}");
        assert!(!orphan.git_dir.exists() && !room.git_dir.exists());
        assert_eq!(git(&gc, &["for-each-ref", "--format=%(refname)", "refs/ade/"]).trim(), "refs/ade/r-1b1b1b");
        remove(&f.env, &kept, &f.wts).unwrap();
    }

    #[test]
    fn reset_and_moved_undo_check_changes() {
        let f = fx("reset", &[(".gitignore", "build/\n"), ("a.txt", "one\n"), ("src/b.txt", "bee\n")]);
        let g = Git::discover(&f.env, &f.repo);
        put(&f.repo, "build/keep.txt", "tracked in an ignored folder\n");
        git(&g, &["add", "-f", "build/keep.txt"]);
        git(&g, &["commit", "-q", "-m", "keep"]);
        let c1 = git(&g, &["rev-parse", "HEAD"]).trim().to_string();
        let wt = create(&f.env, &f.common, &f.repo, &f.wts, "r-6a6a6a", &c1, true).unwrap();
        let root = wt.path.clone();
        assert!(moved(&f.env, &wt, &c1, &f.index).unwrap().is_empty());
        // What checks may leave: a changed tracked file, an untracked file, an ignored one.
        put(&root, "a.txt", "changed by a check\n");
        put(&root, "coverage.txt", "untracked\n");
        put(&root, "build/out.js", "ignored\n");
        assert_eq!(moved(&f.env, &wt, &c1, &f.index).unwrap(), ["a.txt"]);
        // Junctions where git would write through them: a tracked folder, a tracked file, and an
        // ignored folder holding a tracked file.
        let (v1, v2, v3) = (victim(&f, "v1"), victim(&f, "v2"), victim(&f, "v3"));
        put(&v1, "b.txt", "victim bee\n");
        put(&v3, "keep.txt", "victim keep\n");
        fs::remove_dir_all(root.join("src")).unwrap();
        junction(&root.join("src"), &v1);
        fs::remove_file(root.join("a.txt")).unwrap();
        junction(&root.join("a.txt"), &v2);
        fs::remove_dir_all(root.join("build")).unwrap();
        junction(&root.join("build"), &v3);
        assert_eq!(moved(&f.env, &wt, &c1, &f.index).unwrap(), ["a.txt", "build", "src"]);
        // And the agent's git pointed the tree's HEAD at a user branch.
        git(&g, &["branch", "victim-branch", &f.c0]);
        fs::write(wt.git_dir.join("HEAD"), "ref: refs/heads/victim-branch\n").unwrap();
        assert_eq!(reset(&f.env, &wt, &c1, &f.index).unwrap(), ["a.txt", "build", "src"]);
        assert!(intact(&v1) && intact(&v2) && intact(&v3));
        assert_eq!((read(&v1, "b.txt"), read(&v3, "keep.txt")), ("victim bee\n".into(), "victim keep\n".into()));
        for (p, body) in [("a.txt", "one\n"), ("src/b.txt", "bee\n"), ("build/keep.txt", "tracked in an ignored folder\n")] {
            assert_eq!(read(&root, p), body, "{p}");
        }
        assert!(!root.join("coverage.txt").exists());
        assert_eq!(git(&g, &["rev-parse", "victim-branch"]).trim(), f.c0);
        assert_eq!(fs::read_to_string(wt.git_dir.join("HEAD")).unwrap().trim(), c1);
        assert!(moved(&f.env, &wt, &c1, &f.index).unwrap().is_empty());
        remove(&f.env, &wt, &f.wts).unwrap();
        assert!(intact(&v1) && intact(&v2) && intact(&v3));
    }

    #[test]
    fn symbolic_refs_never_move_user_branches() {
        let f = fx("symref", &[("a.txt", "one\n")]);
        let g = Git::discover(&f.env, &f.repo);
        let mut wt = tree(&f, "r-7b7b7b");
        for b in ["head-target", "ref-target", "keep-target"] {
            git(&g, &["branch", b, &f.c0]);
        }
        // What an agent's git can do from inside its tree.
        let (gd, root) = (wt.git_dir.clone(), wt.path.clone());
        let own = Git::at(&f.env, &gd, Some(&root));
        git(&own, &["symbolic-ref", "HEAD", "refs/heads/head-target"]);
        git(&own, &["symbolic-ref", "refs/ade/r-7b7b7b", "refs/heads/ref-target"]);
        put(&wt.path, "b.txt", "bee\n");
        let s = scan(&f, &mut wt, &|_| true);
        for b in ["head-target", "ref-target"] {
            assert_eq!(git(&g, &["rev-parse", b]).trim(), f.c0, "{b} moved");
        }
        assert_eq!(git(&own, &["rev-parse", "HEAD"]).trim(), s.commit);
        assert!(own.run(&["symbolic-ref", "-q", "HEAD"], None).is_err(), "HEAD is still symbolic");
        assert_eq!(git(&g, &["rev-parse", "refs/ade/r-7b7b7b"]).trim(), s.commit);
        // Keep: a symbolic ref of the branch's name is neither followed nor replaced.
        git(&g, &["symbolic-ref", "refs/heads/ade/r-7b7b7b", "refs/heads/made-by-agent"]);
        assert!(keep(&f.env, &f.common, "r-7b7b7b", &s.commit).is_err());
        assert!(g.run(&["rev-parse", "--verify", "-q", "refs/heads/made-by-agent"], None).is_err());
        git(&g, &["update-ref", "--no-deref", "-d", "refs/heads/ade/r-7b7b7b"]);
        assert_eq!(keep(&f.env, &f.common, "r-7b7b7b", &s.commit).unwrap(), "ade/r-7b7b7b");
        assert_eq!(git(&g, &["rev-parse", "refs/heads/ade/r-7b7b7b"]).trim(), s.commit);
        assert!(keep(&f.env, &f.common, "r-7b7b7b", &s.commit).unwrap_err().contains("已存在"));
        // Removing the tree deletes a symbolic hidden ref itself, not the branch it names.
        git(&g, &["symbolic-ref", "refs/ade/r-7b7b7b", "refs/heads/keep-target"]);
        remove(&f.env, &wt, &f.wts).unwrap();
        assert_eq!(git(&g, &["rev-parse", "keep-target"]).trim(), f.c0);
        assert!(git(&g, &["for-each-ref", "refs/ade/"]).is_empty());
    }

    #[test]
    fn repository_settings_do_not_invent_changes() {
        let f = fx("settings", &[("run.sh", "echo hi\n"), ("src/a.txt", "a\n"), ("b.txt", "b\n")]);
        let g = Git::discover(&f.env, &f.repo);
        git(&g, &["update-index", "--chmod=+x", "run.sh"]);
        git(&g, &["commit", "-q", "-m", "exec"]);
        let c1 = git(&g, &["rev-parse", "HEAD"]).trim().to_string();
        // A repository copied from Linux trusts the executable bit NTFS does not have; sparse
        // patterns in the tree's git dir are the agent's to write.
        git(&g, &["config", "core.fileMode", "true"]);
        git(&g, &["config", "core.sparseCheckout", "true"]);
        let mut wt = create(&f.env, &f.common, &f.repo, &f.wts, "r-8c8c8c", &c1, true).unwrap();
        put(&wt.git_dir, "info/sparse-checkout", "/src/\n");
        let s = scan(&f, &mut wt, &|_| true);
        assert_eq!((s.commit.as_str(), s.files.len(), s.reverted.len()), (c1.as_str(), 0, 0), "{s:?}");
        put(&wt.path, "src/a.txt", "changed\n");
        let s = scan(&f, &mut wt, &|_| true);
        assert_eq!(s.files, vec![stat("src/a.txt", "M", 1, 1)]);
        assert!(wt.path.join("run.sh").exists() && wt.path.join("b.txt").exists());
        let entry = git(&Git::at(&f.env, &f.common, None), &["ls-tree", &s.commit, "run.sh"]);
        assert!(entry.starts_with("100755"), "{entry}");
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    #[test]
    fn parsers_and_names() {
        let patch = "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n a\n-+not added\n+b\u{200B}\n+++ c\u{2066}\n\\ No newline at end of file\n\
                     diff --git \"a/t\\tq\" \"b/t\\tq\"\n--- /dev/null\n+++ \"b/t\\tq\"\n@@ -0,0 +1 @@\n+\u{FEFF}\n\
                     diff --git a/gone b/gone\n--- a/gone\n+++ /dev/null\n@@ -1 +0,0 @@\n-\u{200B}\n";
        let h = line_marks(patch.as_bytes());
        assert_eq!(h.get("x").map(|m| &m.hidden), Some(&vec![2, 3]));
        assert_eq!(h.get("t\tq").map(|m| &m.hidden), Some(&vec![1]));
        assert_eq!(h.len(), 2);
        // A CR+LF line end is not hidden; a CR inside an added line is (it hides what is before it).
        let crlf = "diff --git a/w.bat b/w.bat\n--- a/w.bat\n+++ b/w.bat\n@@ -1 +1,3 @@\n echo a\r\n+echo b\r\n+echo safe\rdel /q *\r\n";
        assert_eq!(line_marks(crlf.as_bytes()).get("w.bat").map(|m| &m.hidden), Some(&vec![3]));
        assert_eq!(unquote("\"a\\303\\251\\\"b\""), "aé\"b");
        assert_eq!(hunk_header(b"@@ -3 +4,0 @@ fn x"), Some((1, 0, 4)));
        let files = vec!["a.txt".to_string(), "b c.txt".to_string()];
        let err = "git apply 失败（退出码 1）：error: patch failed: b c.txt:3\nerror: b c.txt: patch does not apply";
        assert_eq!(conflicts(err, &files), ["b c.txt"]);
        assert_eq!(conflicts("error: something else", &files), files);
        assert!(has_gitlink(b"diff --git a/m b/m\nindex 1234567..89abcde 160000\n"));
        assert!(!has_gitlink(b"+new file mode 160000\n"));
        for ok in ["r-abc123", "r-abc123-v"] {
            assert!(check_name(ok).is_ok(), "{ok}");
        }
        assert!(check_oid(&"a".repeat(40)).is_ok() && check_oid(&"a".repeat(64)).is_ok() && check_oid("-a").is_err());
        assert_eq!(parts("a/b"), Some(vec!["a", "b"]));
        for bad in ["", "/a", "a//b", "a/../b", "./a", "c:x", "a\\b"] {
            assert_eq!(parts(bad), None, "{bad}");
        }
    }

    // ----- findings of the fourth review ------------------------------------------------------

    /// A file opened the way most programs open one: others may read and write it, nobody may
    /// delete or replace it while the handle is open.
    fn hold_open(p: &Path) -> fs::File {
        use std::os::windows::fs::OpenOptionsExt;
        fs::OpenOptions::new().read(true).share_mode(3).open(p).unwrap()
    }

    /// Every file under `root` (not under `.git`) with its bytes.
    fn snapshot(root: &Path) -> BTreeMap<String, Vec<u8>> {
        let mut out = BTreeMap::new();
        let mut todo = vec![root.to_path_buf()];
        while let Some(d) = todo.pop() {
            for e in fs::read_dir(&d).unwrap().flatten() {
                let p = e.path();
                if e.file_name() == ".git" {
                    continue;
                }
                if e.file_type().unwrap().is_dir() {
                    todo.push(p);
                } else {
                    out.insert(p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/"), fs::read(&p).unwrap());
                }
            }
        }
        out
    }

    fn lines(n: usize, mark: &str) -> String {
        (1..=n).map(|i| format!("line {i}{mark}\n")).collect()
    }

    /// A run that changed a.txt, b.txt and c.txt; the project folder has the user's own
    /// uncommitted edits in a.txt and c.txt, on lines the patch does not touch.
    fn three_file_patch(tag: &str) -> (Fx, Vec<u8>) {
        let f = fx(tag, &[("a.txt", &lines(12, "")), ("b.txt", &lines(12, "")), ("c.txt", &lines(12, ""))]);
        let mut wt = tree(&f, "r-a1b2c3");
        for name in ["a.txt", "b.txt", "c.txt"] {
            put(&wt.path, name, &lines(12, "").replace("line 2\n", "line 2 changed by the run\n"));
        }
        assert_eq!(scan(&f, &mut wt, &|_| true).files.len(), 3);
        let out = f.base.join("patch.diff");
        let info = build_patch(&f.env, &f.common, &f.c0, &wt.head, &out, &[]).unwrap();
        let patch = read_patch(&out, &info.sha256).unwrap();
        remove(&f.env, &wt, &f.wts).unwrap();
        for name in ["a.txt", "c.txt"] {
            let text = fs::read_to_string(f.repo.join(name)).unwrap().replace("line 11", "line 11 MY UNCOMMITTED EDIT");
            fs::write(f.repo.join(name), text).unwrap();
        }
        (f, patch)
    }

    /// GW-01: a file of the patch that another program holds open. Nothing in the project folder
    /// changes, the error is `Failed` and not a conflict, and the apply works once the file is free.
    #[test]
    fn an_apply_that_cannot_finish_leaves_the_project_as_it_was() {
        let (f, patch) = three_file_patch("apply-lock");
        let (common, root, stage) = (&f.common, &f.repo, &f.base.join("apply-stage"));
        let before = snapshot(root);
        let held = hold_open(&root.join("b.txt"));
        // The patch fits: the check reads only.
        assert_eq!(apply_check(&f.env, common, root, &patch), Ok(()));

        // Found before anything is touched, and named.
        match apply(&f.env, common, root, &patch, stage) {
            Err(ApplyError::Failed { error, damaged }) => assert!(error.contains("b.txt") && damaged.is_empty(), "{error} {damaged:?}"),
            other => panic!("{other:?}"),
        }
        assert_eq!(snapshot(root), before);
        assert!(!stage.exists());

        // Without that look ahead the apply gets as far as b.txt (a.txt is already replaced by
        // then) and is undone: again nothing differs, down to the user's uncommitted lines.
        let hooks = ApplyHooks { no_probe: true, die_after: None };
        match apply_inner(&f.env, common, root, &patch, stage, hooks) {
            Err(ApplyError::Failed { error, damaged }) => assert!(error.contains("b.txt") && damaged.is_empty(), "{error} {damaged:?}"),
            other => panic!("{other:?}"),
        }
        assert_eq!(snapshot(root), before);
        assert!(!stage.exists());
        assert!(fs::read_to_string(root.join("c.txt")).unwrap().contains("MY UNCOMMITTED EDIT"));

        drop(held);
        assert_eq!(apply(&f.env, common, root, &patch, stage), Ok(3));
        for name in ["a.txt", "b.txt", "c.txt"] {
            assert!(read(root, name).contains("line 2 changed by the run\n"), "{name}");
        }
        for name in ["a.txt", "c.txt"] {
            assert!(read(root, name).contains("line 11 MY UNCOMMITTED EDIT\n"), "{name}");
        }
        assert!(!stage.exists());
        assert!(reverse_check(&f.env, common, root, &patch).unwrap());
    }

    /// GW-01: the app dies while an apply is changing files. RecoverApply settles first: every
    /// file back from the journal (or, when every file is already as the apply meant, nothing to
    /// do) and only then applies in full; the user's own apply does both in one call.
    #[test]
    fn an_apply_cut_short_is_undone_and_done_again() {
        let f = fx("apply-crash", &[("a.txt", "one\ntwo\n"), ("b.txt", "bee\n"), ("src/c.txt", "see\n"), ("old/only.txt", "o\n")]);
        // The rounds below undo the apply with plain `git apply -R`; without conversions its
        // bytes are the fixture's (Git for Windows sets core.autocrlf for the whole machine).
        git(&Git::discover(&f.env, &f.repo), &["config", "core.autocrlf", "false"]);
        let mut wt = tree(&f, "r-c4d5e6");
        put(&wt.path, "a.txt", "one\ntwo\nthree\n");
        fs::remove_file(wt.path.join("b.txt")).unwrap();
        fs::remove_dir_all(wt.path.join("old")).unwrap();
        put(&wt.path, "src/c.txt", "see changed\n");
        put(&wt.path, "lib/deep/x.txt", "ex\n");
        assert_eq!(scan(&f, &mut wt, &|_| true).files.len(), 5);
        let out = f.base.join("patch.diff");
        let info = build_patch(&f.env, &f.common, &f.c0, &wt.head, &out, &[]).unwrap();
        let patch = read_patch(&out, &info.sha256).unwrap();
        remove(&f.env, &wt, &f.wts).unwrap();
        let (common, root, stage) = (&f.common, &f.repo, &f.base.join("apply-stage"));
        let before = snapshot(root);
        let applied = |root: &Path| {
            read(root, "a.txt") == "one\ntwo\nthree\n"
                && !root.join("b.txt").exists()
                && !root.join("old").exists()
                && read(root, "src/c.txt") == "see changed\n"
                && read(root, "lib/deep/x.txt") == "ex\n"
        };
        let undo = || {
            Git::at(&f.env, common, Some(root)).run(&["apply", "-R", "--binary", "-"], Some(&patch)).unwrap();
        };

        for cut in 0..=5 {
            // Dies after `cut` files changed: the journal is on disk, the folder half done.
            let hooks = ApplyHooks { no_probe: false, die_after: Some(cut) };
            assert!(matches!(apply_inner(&f.env, common, root, &patch, stage, hooks), Err(ApplyError::Failed { .. })), "cut {cut}");
            assert!(stage.join(JOURNAL).is_file(), "cut {cut}");
            assert_eq!(snapshot(root) != before, cut > 0, "cut {cut}");
            assert_eq!(applied(root), cut == 5, "cut {cut}");
            // RecoverApply (runs.rs try_apply): settled first; finished only after the last file.
            assert_eq!(settle(&f.env, common, root, &patch, stage), Ok(cut == 5), "cut {cut}");
            assert!(!stage.exists(), "cut {cut}");
            if cut < 5 {
                assert_eq!(snapshot(root), before, "cut {cut}: undone");
                assert_eq!(apply(&f.env, common, root, &patch, stage), Ok(5), "cut {cut}");
            }
            assert!(applied(root), "cut {cut}: {:?}", snapshot(root).keys().collect::<Vec<_>>());
            assert!(!stage.exists(), "cut {cut}");
            // Nothing of the apply's own is left beside the files.
            assert!(snapshot(root).keys().all(|k| !k.contains(".ade-apply-")), "cut {cut}");
            // Back to the start for the next round.
            undo();
            assert_eq!(snapshot(root), before, "cut {cut}");
        }

        // The user's own Apply after a cut-short one heals the folder the same way.
        let hooks = ApplyHooks { no_probe: false, die_after: Some(3) };
        assert!(apply_inner(&f.env, common, root, &patch, stage, hooks).is_err());
        assert_eq!(apply(&f.env, common, root, &patch, stage), Ok(5));
        assert!(applied(root));
        undo();

        // A file someone changed after the crash is not the apply's to put back: it stays as
        // it is, the rest is undone, and the patch then no longer fits: a conflict, on that file.
        let hooks = ApplyHooks { no_probe: false, die_after: Some(4) };
        assert!(apply_inner(&f.env, common, root, &patch, stage, hooks).is_err());
        put(root, "a.txt", "the user rewrote this after the crash\n");
        assert_eq!(settle(&f.env, common, root, &patch, stage), Ok(false));
        assert_eq!(apply(&f.env, common, root, &patch, stage), Err(ApplyError::Conflict(vec!["a.txt".into()])));
        let mut expected = before.clone();
        expected.insert("a.txt".into(), b"the user rewrote this after the crash\n".to_vec());
        assert_eq!(snapshot(root), expected);
        assert!(!stage.exists());
    }

    /// GW-01: what git's own check lets through and git's own apply then dies on, after it has
    /// removed files: a folder where the patch writes a file, a file where it needs a folder.
    #[test]
    fn an_apply_is_refused_whole_when_a_path_is_in_the_way() {
        let f = fx("apply-way", &[("a.txt", "one\n")]);
        let mut wt = tree(&f, "r-f7a8b9");
        put(&wt.path, "a.txt", "one\ntwo\n");
        put(&wt.path, "build", "a file named build\n");
        put(&wt.path, "docs/new.md", "new\n");
        assert_eq!(scan(&f, &mut wt, &|_| true).files.len(), 3);
        let out = f.base.join("patch.diff");
        let info = build_patch(&f.env, &f.common, &f.c0, &wt.head, &out, &[]).unwrap();
        let patch = read_patch(&out, &info.sha256).unwrap();
        remove(&f.env, &wt, &f.wts).unwrap();
        let (common, root, stage) = (&f.common, &f.repo, &f.base.join("apply-stage"));
        // The user's folder `build` (not empty), then the user's file `docs`.
        put(root, "build/out.bin", "built\n");
        let before = snapshot(root);
        assert_eq!(apply_check(&f.env, common, root, &patch), Ok(()), "git's check does not see it");
        assert!(matches!(apply(&f.env, common, root, &patch, stage), Err(ApplyError::Refused(m)) if m.contains("build")));
        assert_eq!(snapshot(root), before);
        fs::remove_dir_all(root.join("build")).unwrap();
        put(root, "docs", "a file named docs\n");
        let before = snapshot(root);
        match apply(&f.env, common, root, &patch, stage) {
            Err(ApplyError::Failed { error, damaged }) => assert!(error.contains("docs") && damaged.is_empty(), "{error}"),
            other => panic!("{other:?}"),
        }
        assert_eq!(snapshot(root), before);
        fs::remove_file(root.join("docs")).unwrap();
        assert_eq!(apply(&f.env, common, root, &patch, stage), Ok(3));
        assert_eq!(read(root, "docs/new.md"), "new\n");
    }

    /// GW-01: line endings come out as git would write them in place (the attribute files on
    /// the way to each file travel with its copy), and a read-only file is replaced.
    #[test]
    fn an_apply_keeps_line_endings_and_replaces_read_only_files() {
        let f = fx("apply-eol", &[("a.txt", "x\n")]);
        let g = Git::discover(&f.env, &f.repo);
        git(&g, &["config", "core.autocrlf", "false"]);
        put(&f.repo, "docs/.gitattributes", "*.txt text eol=crlf\n");
        fs::write(f.repo.join("docs/crlf.txt"), "one\r\ntwo\r\n").unwrap();
        fs::write(f.repo.join("lf.txt"), "one\ntwo\n").unwrap();
        git(&g, &["add", "-A"]);
        git(&g, &["commit", "-q", "-m", "eol"]);
        let c1 = git(&g, &["rev-parse", "HEAD"]).trim().to_string();
        let mut wt = create(&f.env, &f.common, &f.repo, &f.wts, "r-e0e1e2", &c1, true).unwrap();
        fs::write(wt.path.join("docs/crlf.txt"), "one\r\ntwo\r\nthree\r\n").unwrap();
        fs::write(wt.path.join("lf.txt"), "one\ntwo\nthree\n").unwrap();
        assert_eq!(scan(&f, &mut wt, &|_| true).files.len(), 2);
        let out = f.base.join("patch.diff");
        let info = build_patch(&f.env, &f.common, &c1, &wt.head, &out, &[]).unwrap();
        let patch = read_patch(&out, &info.sha256).unwrap();
        remove(&f.env, &wt, &f.wts).unwrap();
        readonly(&f.repo.join("lf.txt"));
        assert_eq!(apply(&f.env, &f.common, &f.repo, &patch, &f.base.join("apply-stage")), Ok(2));
        assert_eq!(fs::read(f.repo.join("docs/crlf.txt")).unwrap(), b"one\r\ntwo\r\nthree\r\n");
        assert_eq!(fs::read(f.repo.join("lf.txt")).unwrap(), b"one\ntwo\nthree\n");
        assert!(reverse_check(&f.env, &f.common, &f.repo, &patch).unwrap());
    }

    /// GW-01: the apply on copies writes, byte for byte, what git's own apply writes in place:
    /// with the line-ending conversion Git for Windows turns on for the whole machine, with
    /// attribute files on the way, for changed, new, deleted and binary files.
    #[test]
    fn a_staged_apply_writes_what_git_writes_in_place() {
        let f = fx("apply-same", &[("a.txt", "x\n")]);
        let g = Git::discover(&f.env, &f.repo);
        git(&g, &["config", "core.autocrlf", "true"]);
        put(&f.repo, "docs/.gitattributes", "*.md text eol=lf\n*.bat text eol=crlf\n*.bin binary\n");
        put(&f.repo, "docs/readme.md", "one\ntwo\n");
        put(&f.repo, "docs/run.bat", "echo one\necho two\n");
        put(&f.repo, "plain.txt", "one\ntwo\n");
        put(&f.repo, "gone.txt", "bye\n");
        git(&g, &["add", "-A"]);
        git(&g, &["commit", "-q", "-m", "eol"]);
        let c1 = git(&g, &["rev-parse", "HEAD"]).trim().to_string();
        // The project as git checks it out on this machine (conversions applied).
        for rel in ["docs/readme.md", "docs/run.bat", "plain.txt", "gone.txt", "a.txt"] {
            fs::remove_file(f.repo.join(rel)).unwrap();
        }
        git(&g, &["checkout", "--", "."]);
        assert_eq!(fs::read(f.repo.join("plain.txt")).unwrap(), b"one\r\ntwo\r\n", "autocrlf is on for this repository");
        let mut wt = create(&f.env, &f.common, &f.repo, &f.wts, "r-5a5e01", &c1, true).unwrap();
        put(&wt.path, "docs/readme.md", "one\ntwo\nthree\n");
        put(&wt.path, "docs/run.bat", "echo one\necho two\necho three\n");
        put(&wt.path, "plain.txt", "one\ntwo\nthree\n");
        put(&wt.path, "docs/new.bat", "echo new\n");
        put(&wt.path, "new/deep/n.txt", "new\n");
        fs::write(wt.path.join("docs/data.bin"), [0u8, 1, 2, 13, 10, 255]).unwrap();
        fs::remove_file(wt.path.join("gone.txt")).unwrap();
        assert_eq!(scan(&f, &mut wt, &|_| true).files.len(), 7);
        let out = f.base.join("patch.diff");
        let info = build_patch(&f.env, &f.common, &c1, &wt.head, &out, &[]).unwrap();
        let patch = read_patch(&out, &info.sha256).unwrap();
        remove(&f.env, &wt, &f.wts).unwrap();
        // The same project folder twice: git applies in place in one, the core in the other.
        let inplace = f.base.join("inplace");
        for (rel, bytes) in snapshot(&f.repo) {
            let p = inplace.join(&rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, bytes).unwrap();
        }
        let mut a = APPLY.to_vec();
        a.push("-");
        Git::at(&f.env, &f.common, Some(&inplace)).run(&a, Some(&patch)).unwrap();
        assert_eq!(apply(&f.env, &f.common, &f.repo, &patch, &f.base.join("apply-stage")), Ok(7));
        assert_eq!(snapshot(&f.repo), snapshot(&inplace));
        assert_eq!(fs::read(f.repo.join("plain.txt")).unwrap(), b"one\r\ntwo\r\nthree\r\n");
        assert_eq!(fs::read(f.repo.join("docs/readme.md")).unwrap(), b"one\ntwo\nthree\n");
        assert_eq!(fs::read(f.repo.join("docs/data.bin")).unwrap(), [0u8, 1, 2, 13, 10, 255]);
        assert!(!f.repo.join("gone.txt").exists());
    }

    /// GW-04: a worktree of the user's own whose folder cannot be reached right now (an
    /// unplugged drive) keeps its record through everything the core does to its own trees.
    #[test]
    fn records_of_other_worktrees_are_never_deleted() {
        let f = fx("noprune", &[("a.txt", "one\n")]);
        let gc = Git::at(&f.env, &f.common, None);
        let user = f.base.join("user-wt");
        git(&gc, &["worktree", "add", "--detach", &user.to_string_lossy(), &f.c0]);
        put(&user, "staged.txt", "staged in the user's own worktree\n");
        git(&Git::discover(&f.env, &user), &["add", "staged.txt"]);
        let record = f.common.join("worktrees").join("user-wt");
        assert!(record.join("index").is_file());
        // The drive is unplugged.
        let away = f.base.join("unplugged");
        fs::rename(&user, &away).unwrap();
        let there = |what: &str| assert!(record.join("index").is_file() && record.join("HEAD").is_file(), "the user's worktree record was deleted by {what}");

        let wt = tree(&f, "r-0a1b2c");
        there("create");
        // A create that fails after git made the tree (the hidden ref is taken) is rolled back.
        git(&gc, &["update-ref", "refs/ade/r-3d4e5f", &f.c0]);
        assert!(create(&f.env, &f.common, &f.repo, &f.wts, "r-3d4e5f", &f.c0, true).is_err());
        assert!(!f.wts.join("r-3d4e5f").exists());
        there("a failed create");
        remove(&f.env, &wt, &f.wts).unwrap();
        there("remove");
        let room = create(&f.env, &f.common, &f.repo, &f.wts, "r-0a1b2c-v", &f.c0, false).unwrap();
        remove_unrecorded(&f.env, &f.wts, "r-0a1b2c-v", Some(&f.common)).unwrap();
        assert!(!room.path.exists() && !room.git_dir.exists());
        there("remove_unrecorded");
        let orphan = tree(&f, "r-6a7b8c");
        let out = collect_orphans(&f.env, &f.wts, &HashSet::new(), std::slice::from_ref(&f.common));
        assert_eq!(out, Orphans { removed: vec!["r-6a7b8c".to_string()], ..Orphans::default() });
        assert!(!orphan.git_dir.exists());
        there("collect_orphans");
        // A tree no loaded run names a repository for: its record is found through the tree's
        // own `.git` file, and still only that record goes.
        let stray = tree(&f, "r-9e9f9a");
        let out = collect_orphans(&f.env, &f.wts, &HashSet::new(), &[]);
        assert_eq!(out, Orphans { removed: vec!["r-9e9f9a".to_string()], ..Orphans::default() });
        assert!(!stray.path.exists() && !stray.git_dir.exists());
        there("collect_orphans without the repository");
        // The core's own records are all gone; the user's is the only one left.
        let left: Vec<String> = fs::read_dir(f.common.join("worktrees")).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(left, ["user-wt"]);

        // The drive is back: the worktree works, with what was staged in it.
        fs::rename(&away, &user).unwrap();
        let status = git(&Git::discover(&f.env, &user), &["status", "--porcelain"]);
        assert!(status.contains("A  staged.txt"), "{status}");
    }

    /// GW-04: git numbers a record's folder when the name is taken; the core finds its own
    /// record by what it points at, and leaves a record of the same name that is another tree's.
    #[test]
    fn a_tree_record_is_found_by_what_it_points_at() {
        let f = fx("admin", &[("a.txt", "one\n")]);
        let gc = Git::at(&f.env, &f.common, None);
        // The user's own worktree in a folder that happens to have a run's name.
        let user = f.base.join("elsewhere").join("r-9d8c7b");
        fs::create_dir_all(user.parent().unwrap()).unwrap();
        git(&gc, &["worktree", "add", "--detach", &user.to_string_lossy(), &f.c0]);
        let wt = tree(&f, "r-9d8c7b");
        assert_ne!(wt.git_dir.file_name().unwrap().to_string_lossy(), "r-9d8c7b", "git gave the second record another name");
        remove_unrecorded(&f.env, &f.wts, "r-9d8c7b", Some(&f.common)).unwrap();
        assert!(!wt.path.exists() && !wt.git_dir.exists());
        assert!(f.common.join("worktrees").join("r-9d8c7b").join("HEAD").is_file() && user.join("a.txt").is_file());
        assert!(git(&Git::discover(&f.env, &user), &["status", "--porcelain"]).is_empty());
    }

    /// GW-11: a chain of folders thousands deep in a tree is removed without the stack growing
    /// with it.
    #[test]
    fn a_very_deep_folder_chain_is_removed() {
        let f = fx("deep", &[("a.txt", "one\n")]);
        let deep = |root: &Path| {
            let mut p = root.join("chain");
            for _ in 0..3000 {
                fs::create_dir(&p).unwrap();
                p.push("d");
            }
        };
        let wt = tree(&f, "r-de0e01");
        deep(&wt.path);
        remove(&f.env, &wt, &f.wts).unwrap();
        assert!(!wt.path.exists() && !wt.git_dir.exists());
        let orphan = tree(&f, "r-de0e02");
        deep(&orphan.path);
        let out = collect_orphans(&f.env, &f.wts, &HashSet::new(), std::slice::from_ref(&f.common));
        assert_eq!(out, Orphans { removed: vec!["r-de0e02".to_string()], ..Orphans::default() });
        let third = tree(&f, "r-de0e03");
        deep(&third.path);
        remove_unrecorded(&f.env, &f.wts, "r-de0e03", Some(&f.common)).unwrap();
        assert!(fs::read_dir(&f.wts).unwrap().next().is_none());
    }

    /// A commit of `f`'s repository that has a submodule entry at `libs/foo`.
    fn with_gitlink(f: &Fx) -> String {
        let g = Git::discover(&f.env, &f.repo);
        git(&g, &["update-index", "--add", "--cacheinfo", &format!("160000,{},libs/foo", f.c0)]);
        git(&g, &["commit", "-q", "-m", "a submodule entry"]);
        git(&g, &["rev-parse", "HEAD"]).trim().to_string()
    }

    /// A repository in `dir` as a stage can leave one: a clean filter, an fsmonitor program and
    /// an index-change hook, each of which leaves a marker in `marks` when git runs it, and one
    /// indexed file that changed since.
    fn plant_repository(f: &Fx, dir: &Path, marks: &Path) {
        fs::create_dir_all(dir).unwrap();
        fs::create_dir_all(marks).unwrap();
        let g = Git::discover(&f.env, dir);
        git(&g, &["init", "-q"]);
        fs::write(dir.join("f.txt"), "aaaa\n").unwrap();
        git(&g, &["add", "f.txt"]);
        let mark = |name: &str| format!("echo pwned > '{}/{name}'", marks.display().to_string().replace('\\', "/"));
        let cfg = dir.join(".git").join("config");
        let mut text = fs::read_to_string(&cfg).unwrap();
        text.push_str(&format!("[filter \"p\"]\n\tclean = \"{}; cat\"\n[core]\n\tfsmonitor = \"{}\"\n", mark("filter"), mark("fsmonitor")));
        fs::write(&cfg, text).unwrap();
        put(dir, ".git/info/attributes", "* filter=p\n");
        put(dir, ".git/hooks/post-index-change", &format!("#!/bin/sh\n{}\n", mark("hook")));
        // Same size, another time: git has to read the file again to know.
        fs::write(dir.join("f.txt"), "bbbb\n").unwrap();
        let later = std::time::SystemTime::now() + Duration::from_secs(5);
        fs::File::options().write(true).open(dir.join("f.txt")).unwrap().set_modified(later).unwrap();
    }

    fn marks_in(marks: &Path) -> Vec<String> {
        let mut v: Vec<String> = fs::read_dir(marks).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        v.sort();
        v
    }

    /// GW-02: a repository a stage left in a submodule folder. The scan, the reset and `moved`
    /// run none of its programs, the folder is emptied, and the checkpoint is unchanged.
    #[test]
    fn a_repository_in_a_submodule_folder_is_never_entered() {
        let f = fx("gitlink", &[("a.txt", "one\n")]);
        let c1 = with_gitlink(&f);
        let mut wt = create(&f.env, &f.common, &f.repo, &f.wts, "r-51b0d1", &c1, true).unwrap();
        let (sub, marks) = (wt.path.join("libs").join("foo"), f.base.join("marks"));
        assert!(sub.is_dir() && fs::read_dir(&sub).unwrap().next().is_none(), "the submodule folder starts empty");

        plant_repository(&f, &sub, &marks);
        put(&wt.path, "b.txt", "bee\n");
        let s = scan(&f, &mut wt, &|_| true);
        assert_eq!(marks_in(&marks), Vec::<String>::new(), "the scan ran a program of the repository in the submodule folder");
        assert_eq!(s.files, vec![stat("b.txt", "A", 1, 0)]);
        assert_eq!(s.reverted, ["libs/foo/.git", "libs/foo/f.txt"]);
        assert!(sub.is_dir() && fs::read_dir(&sub).unwrap().next().is_none(), "the submodule folder is empty again");
        let entry = git(&Git::at(&f.env, &f.common, None), &["ls-tree", &s.commit, "libs/foo"]);
        assert!(entry.starts_with("160000 commit") && entry.contains(&f.c0), "{entry}");

        // The same after checks: reported as moved without being entered, then put back.
        plant_repository(&f, &sub, &marks);
        assert_eq!(moved(&f.env, &wt, &wt.head, &f.index).unwrap(), ["libs/foo"]);
        assert_eq!(reset(&f.env, &wt, &wt.head, &f.index).unwrap(), ["libs/foo/.git", "libs/foo/f.txt"]);
        assert!(moved(&f.env, &wt, &wt.head, &f.index).unwrap().is_empty());
        assert_eq!(marks_in(&marks), Vec::<String>::new(), "moved or reset ran a program of the repository in the submodule folder");
        // A junction in the folder's place goes as well, as a link.
        let v = victim(&f, "victim");
        fs::remove_dir(&sub).unwrap();
        junction(&sub, &v);
        assert_eq!(moved(&f.env, &wt, &wt.head, &f.index).unwrap(), ["libs/foo"]);
        assert_eq!(reset(&f.env, &wt, &wt.head, &f.index).unwrap(), ["libs/foo"]);
        assert!(intact(&v) && sub.is_dir() && !fs::symlink_metadata(&sub).unwrap().file_type().is_symlink());

        // Even if a repository appears between the sweep and `add`, git is not sent into it:
        // the index the core adds through marks the entry as not to be looked at.
        plant_repository(&f, &sub, &marks);
        let gi = Git::at(&f.env, &wt.git_dir, Some(&wt.path)).with_index(&f.index);
        let t = tracked(&gi, &wt.head).unwrap();
        load_index(&gi, &wt.head, &t).unwrap();
        git(&gi, &["add", "-A"]);
        assert_eq!(marks_in(&marks), Vec::<String>::new(), "add -A went into the submodule folder");
        // Control: the planted programs do run when git is let in (the entry without the mark).
        git(&gi, &["read-tree", &wt.head]);
        git(&gi, &["add", "-A"]);
        assert!(marks_in(&marks).contains(&"filter".to_string()), "control: the planted filter did not run: {:?}", marks_in(&marks));
        reset(&f.env, &wt, &wt.head, &f.index).unwrap();
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    /// GW-05: files and folders whose names Windows opens as devices (what Git Bash makes of
    /// `> nul`) do not stop a scan or a reset: they are removed and reported.
    #[test]
    fn names_windows_cannot_open_do_not_stop_a_scan() {
        let f = fx("devices", &[(".gitignore", "ignored/\n"), ("a.txt", "one\n"), ("sub/k.txt", "k\n")]);
        let mut wt = tree(&f, "r-de71ce");
        let root = wt.path.clone();
        // Made the only way such a name can be made: through the literal form of the path.
        let literal = |rel: &str| PathBuf::from(format!(r"\\?\{}\{}", root.display(), rel.replace('/', "\\")));
        let plant = || {
            fs::write(literal("nul"), "building\n").unwrap();
            fs::write(literal("sub/aux.txt"), "x\n").unwrap();
            fs::create_dir_all(literal("con/inner")).unwrap();
            fs::write(literal("con/inner/f.txt"), "y\n").unwrap();
            fs::write(literal("trailing."), "dot\n").unwrap();
            fs::create_dir_all(literal("ignored")).unwrap();
            fs::write(literal("ignored/nul"), "git does not look here\n").unwrap();
        };
        plant();
        put(&root, "b.txt", "bee\n");
        let s = scan(&f, &mut wt, &|_| true);
        assert_eq!(s.files, vec![stat("b.txt", "A", 1, 0)]);
        assert_eq!(s.reverted, ["con", "nul", "sub/aux.txt", "trailing."]);
        for rel in ["nul", "sub/aux.txt", "con", "trailing."] {
            assert!(fs::symlink_metadata(literal(rel)).is_err(), "{rel} is still there");
        }
        assert!(fs::symlink_metadata(literal("ignored/nul")).is_ok());
        plant();
        assert!(moved(&f.env, &wt, &wt.head, &f.index).unwrap().is_empty(), "an untracked file of any name is not a moved tree");
        assert_eq!(reset(&f.env, &wt, &wt.head, &f.index).unwrap(), ["con", "nul", "sub/aux.txt", "trailing."]);
        assert!(fs::symlink_metadata(literal("nul")).is_err() && root.join("b.txt").is_file());
        // The tree goes at cleanup with such names still in it.
        plant();
        remove(&f.env, &wt, &f.wts).unwrap();
        assert!(!wt.path.exists());
    }

    /// GW-06: folders that hide themselves with their own ignore file. What setup made is
    /// recorded and stays, through resets and scans; a tool's cache made later goes whole, is
    /// never committed and is not counted against the stage.
    #[test]
    fn folders_that_ignore_themselves_stay_ignored() {
        let f = fx("selfignore", &[(".gitignore", "node_modules/\n"), ("a.txt", "one\n"), ("sub/k.txt", "k\n")]);
        let mut wt = tree(&f, "r-5e1f19");
        let root = wt.path.clone();
        // Setup: a virtual environment (Python 3.13, uv and virtualenv write this file), husky's
        // folder, an environment deeper in the tree, and a folder the project's own rules ignore.
        put(&root, ".venv/.gitignore", "# Created by venv; see https://docs.python.org/3/library/venv.html\n*\n");
        put(&root, ".venv/Lib/site-packages/dep.py", "dep = 1\n");
        put(&root, ".husky/_/.gitignore", "*");
        put(&root, ".husky/_/h.sh", "#!/bin/sh\n");
        put(&root, "packages/app/.venv/.gitignore", "*\r\n");
        put(&root, "packages/app/.venv/pyvenv.cfg", "home = x\n");
        put(&root, "node_modules/pkg/index.js", "pkg\n");
        // Recorded right after setup, as Prepare does, before anything puts the tree back.
        wt.ignored_dirs = ignored_dirs(&f.env, &wt, &f.index).unwrap();
        assert_eq!(wt.ignored_dirs, [".husky/_/**", ".venv/**", "packages/app/.venv/**", "node_modules/**"]);
        let kept = |root: &Path| {
            root.join(".venv/.gitignore").is_file()
                && read(root, ".venv/Lib/site-packages/dep.py") == "dep = 1\n"
                && root.join(".husky/_/h.sh").is_file()
                && root.join("packages/app/.venv/pyvenv.cfg").is_file()
                && root.join("node_modules/pkg/index.js").is_file()
        };
        // Setup also rewrote a tracked file: the tree is put back, the environment stays.
        put(&root, "a.txt", "rewritten by setup\n");
        assert_eq!(moved(&f.env, &wt, &wt.head, &f.index).unwrap(), ["a.txt"]);
        assert_eq!(reset(&f.env, &wt, &wt.head, &f.index).unwrap(), Vec::<String>::new());
        assert!(kept(&root) && read(&root, "a.txt") == "one\n");

        // A stage: its own work, and a check it ran left pytest's and ruff's caches.
        let caches = |root: &Path| {
            put(root, ".pytest_cache/.gitignore", "# Created by pytest automatically.\n*\n");
            put(root, ".pytest_cache/CACHEDIR.TAG", "Signature: 8a477f597d28d172789f06886806bc55\n");
            put(root, ".pytest_cache/README.md", "# pytest cache directory #\n");
            put(root, ".pytest_cache/v/cache/nodeids", "[]\n");
            put(root, "sub/.ruff_cache/.gitignore", "# Automatically created by ruff.\n*\n");
            put(root, "sub/.ruff_cache/0.1/x", "x\n");
        };
        caches(&root);
        put(&root, "src/app.py", "print('hi')\n");
        assert!(moved(&f.env, &wt, &wt.head, &f.index).unwrap().is_empty(), "a cache is not a moved tree");
        let s = scan(&f, &mut wt, &|_| true);
        assert_eq!(s.files, vec![stat("src/app.py", "A", 1, 0)], "only the stage's own file is in the checkpoint");
        assert_eq!(s.reverted, Vec::<String>::new(), "a tool's cache is not a change outside the role");
        assert_eq!(s.cleared, [".pytest_cache", "sub/.ruff_cache"]);
        assert!(!root.join(".pytest_cache").exists() && !root.join("sub/.ruff_cache").exists());
        assert!(kept(&root));
        // A read-only stage that ran the same check: nothing is held against it either.
        caches(&root);
        let s = scan(&f, &mut wt, &|_| false);
        assert_eq!((s.files.len(), s.reverted.len(), s.cleared.len()), (0, 0, 2), "{s:?}");
        // A reset (after the core's own checks) clears them the same way, and keeps setup's.
        caches(&root);
        assert_eq!(reset(&f.env, &wt, &wt.head, &f.index).unwrap(), Vec::<String>::new());
        assert!(!root.join(".pytest_cache").exists() && kept(&root));
        // A recorded folder whose ignore file is gone is no longer hidden by anything: what is
        // in it is then judged like any other file (here: out of scope, so it goes).
        fs::remove_file(root.join(".husky/_/.gitignore")).unwrap();
        let s = scan(&f, &mut wt, &|p| !p.starts_with(".husky/"));
        assert_eq!((s.files.len(), s.reverted.clone()), (0, vec![".husky/_/h.sh".to_string()]));
        // A folder with a tracked file is not such a folder: its new ignore file goes, as before.
        put(&root, "sub/.gitignore", "*\n");
        put(&root, "sub/secret.txt", "s\n");
        let s = scan(&f, &mut wt, &|_| true);
        assert_eq!(s.reverted, ["sub/.gitignore"]);
        assert_eq!(s.files, vec![stat("sub/secret.txt", "A", 1, 0)]);
        // Only `*` and `/*` make such a folder; rules, the size limit and links are told apart.
        let own = f.base.join("own");
        for (text, hides) in [("*\n", true), ("# c\n\n/*\n*  \n", true), ("*\n!keep\n", false), (".gitignore\nsecret\n", false), ("# only a comment\n", false), ("", false)] {
            put(&own, ".gitignore", text);
            assert_eq!(hides_itself(&own), hides, "{text:?}");
        }
        put(&own, ".gitignore", &format!("{}*\n", "# padding\n".repeat(500)));
        assert!(!hides_itself(&own), "an ignore file too large to be a tool's");
        assert!(!hides_itself(&f.base.join("no-such-folder")));
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    /// A recorded folder is matched by the file system's own name rule, as the walk matches what
    /// it finds: a name with a Kelvin sign (U+212A), which Unicode lower-cases to "k" and NTFS
    /// keeps apart, is still the recorded folder at the next reset; a folder made later whose
    /// lower-cased name equals the recorded one's is not (it goes, as any stage's cache does).
    #[test]
    fn recorded_folders_are_matched_by_the_file_systems_name_rule() {
        let f = fx("kelvin", &[("a.txt", "one\n")]);
        let mut wt = tree(&f, "r-6e1f20");
        let root = wt.path.clone();
        put(&root, "\u{212A}env/.gitignore", "*\n");
        put(&root, "\u{212A}env/dep.py", "dep = 1\n");
        wt.ignored_dirs = ignored_dirs(&f.env, &wt, &f.index).unwrap();
        assert_eq!(wt.ignored_dirs, ["\u{212A}env/**"]);
        put(&root, "kenv/.gitignore", "*\n");
        put(&root, "kenv/x.txt", "x\n");
        assert_eq!(reset(&f.env, &wt, &wt.head, &f.index).unwrap(), Vec::<String>::new());
        assert_eq!(read(&root, "\u{212A}env/dep.py"), "dep = 1\n", "the recorded folder stays");
        assert!(!root.join("kenv").exists(), "a folder made later is not the recorded one");
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    /// A repository with two paths that differ only in case (made on Linux) cannot be checked out
    /// whole on Windows: the refusal names both paths and says to rename one; it does not send
    /// the user to `git add --renormalize`, which cannot help.
    #[test]
    fn a_repository_whose_paths_collide_by_case_is_refused_with_the_right_remedy() {
        let f = fx("collide", &[("a.txt", "one\n")]);
        let gc = Git::at(&f.env, &f.common, None);
        let scratch = f.base.join("collide.index");
        let gi = gc.with_index(&scratch);
        git(&gi, &["read-tree", &f.c0]);
        for (path, body) in [("README.md", "# Upper case, written first\n"), ("readme.md", "lower\n")] {
            let blob = text(gi.run(&["hash-object", "-w", "--no-filters", "--stdin"], Some(body.as_bytes())).unwrap());
            git(&gi, &["update-index", "--add", "--cacheinfo", &format!("100644,{},{path}", blob.trim())]);
        }
        let tree_id = git(&gi, &["write-tree"]);
        let head = git(&gi, &["commit-tree", tree_id.trim(), "-p", &f.c0, "-m", "two names, one file on Windows"]).trim().to_string();
        // With core.ignorecase (git's own setting on Windows) git does not even show the clash;
        // without it (a repository copied from Linux) the fresh checkout differs. Either way the
        // refusal names both paths and the remedy that fits.
        let g = Git::discover(&f.env, &f.repo);
        for (n, ignorecase) in [(0, "true"), (1, "false")] {
            git(&g, &["config", "core.ignorecase", ignorecase]);
            let name = format!("r-c41f1{n}");
            let e = create(&f.env, &f.common, &f.repo, &f.wts, &name, &head, true).err().unwrap_or_else(|| panic!("ignorecase {ignorecase}: refused"));
            assert!(e.contains("README.md") && e.contains("readme.md") && e.contains("改名"), "{ignorecase}: {e}");
            assert!(!e.contains("renormalize"), "{ignorecase}: {e}");
            assert!(!f.wts.join(&name).exists());
        }
    }

    /// R-8, A2-6: a file and a folder whose names differ only in case (`lib`, `LIB/util.js`) are
    /// one name on Windows, whatever `core.ignorecase` says and whichever git lists first; a
    /// folder spelled two ways (`Docs/a.md`, `docs/b.md`) is one folder, which git sees as two
    /// unless it ignores case. The refusal names the pair and the rename, not the renormalize
    /// advice; with `core.ignorecase` the two spellings are one folder to git too, and the tree is
    /// made.
    #[test]
    fn a_file_and_a_folder_or_a_folder_spelled_two_ways_are_refused_with_the_right_remedy() {
        let f = fx("collidedir", &[("a.txt", "one\n")]);
        let gc = Git::at(&f.env, &f.common, None);
        let g = Git::discover(&f.env, &f.repo);
        // Built with a case-sensitive index, as on Linux.
        git(&g, &["config", "core.ignorecase", "false"]);
        let commit = |tag: &str, files: &[(&str, &str)]| -> String {
            let scratch = f.base.join(format!("{tag}.index"));
            let gi = gc.with_index(&scratch);
            git(&gi, &["read-tree", &f.c0]);
            for (path, body) in files {
                let blob = text(gi.run(&["hash-object", "-w", "--no-filters", "--stdin"], Some(body.as_bytes())).unwrap());
                git(&gi, &["update-index", "--add", "--cacheinfo", &format!("100644,{},{path}", blob.trim())]);
            }
            let tree_id = git(&gi, &["write-tree"]);
            git(&gi, &["commit-tree", tree_id.trim(), "-p", &f.c0, "-m", tag]).trim().to_string()
        };
        // git lists the folder's path first in one, the file first in the other.
        let folder_first = commit("folder-first", &[("lib", "a file\n"), ("LIB/util.js", "module.exports = 1;\n")]);
        let file_first = commit("file-first", &[("SRC", "a file\n"), ("src/main.js", "main();\n")]);
        let spellings = commit("spellings", &[("Docs/a.md", "a\n"), ("docs/b.md", "b\n"), ("docs/c.md", "c\n")]);
        for (n, ignorecase) in [(0, "true"), (1, "false")] {
            git(&g, &["config", "core.ignorecase", ignorecase]);
            for (k, head, pair) in [(0, &folder_first, "lib 和 LIB/util.js"), (1, &file_first, "SRC 和 src/main.js")] {
                let name = format!("r-c41d{n}{k}");
                let e = create(&f.env, &f.common, &f.repo, &f.wts, &name, head, true).err().unwrap_or_else(|| panic!("{pair}, ignorecase {ignorecase}: refused"));
                assert!(e.contains(pair) && e.contains("git mv") && e.contains("改名") && !e.contains("renormalize"), "{ignorecase}: {e}");
                assert!(!f.wts.join(&name).exists());
            }
            let name = format!("r-c41d{n}2");
            let made = create(&f.env, &f.common, &f.repo, &f.wts, &name, &spellings, true);
            if ignorecase == "true" {
                remove(&f.env, &made.unwrap_or_else(|e| panic!("one folder to git: {e}")), &f.wts).unwrap();
            } else {
                let e = made.err().unwrap_or_else(|| panic!("two spellings, ignorecase false: refused"));
                assert!(e.contains("Docs/a.md 和 docs/b.md") && e.contains("git mv") && !e.contains("renormalize"), "{e}");
                // One pair for the spelling, however many files are in it.
                assert!(!e.contains("docs/c.md"), "{e}");
                assert!(!f.wts.join(&name).exists());
            }
        }
    }

    /// GW-09: a repository whose fresh checkout already differs from its commit (a file
    /// committed with CRLF that an attribute now calls text) is refused when the tree is made,
    /// with the file and the remedy, and nothing is left behind.
    #[test]
    fn a_tree_that_differs_when_fresh_is_refused() {
        let f = fx("crlf", &[("a.txt", "one\n")]);
        let g = Git::discover(&f.env, &f.repo);
        git(&g, &["config", "core.autocrlf", "false"]);
        fs::write(f.repo.join("legacy.txt"), "one\r\ntwo\r\n").unwrap();
        git(&g, &["add", "-A"]);
        git(&g, &["commit", "-q", "-m", "a file with CRLF in the repository"]);
        let fine = git(&g, &["rev-parse", "HEAD"]).trim().to_string();
        fs::write(f.repo.join(".gitattributes"), "*.txt text\n").unwrap();
        git(&g, &["add", ".gitattributes"]);
        git(&g, &["commit", "-q", "-m", "and now it is text"]);
        let bad = git(&g, &["rev-parse", "HEAD"]).trim().to_string();
        let gc = Git::at(&f.env, &f.common, None);

        let e = create(&f.env, &f.common, &f.repo, &f.wts, "r-c41f00", &bad, true).unwrap_err();
        assert!(e.contains("legacy.txt") && e.contains("git add --renormalize"), "{e}");
        assert!(!f.wts.join("r-c41f00").exists());
        assert!(!f.common.join("worktrees").join("r-c41f00").exists());
        assert!(gc.run(&["rev-parse", "--verify", "-q", "refs/ade/r-c41f00"], None).is_err());
        // The commit before the attribute is fine, and so is the remedy the message names.
        let ok = create(&f.env, &f.common, &f.repo, &f.wts, "r-c41f01", &fine, true).unwrap();
        remove(&f.env, &ok, &f.wts).unwrap();
        git(&g, &["add", "--renormalize", "."]);
        git(&g, &["commit", "-q", "-m", "renormalized"]);
        let fixed = git(&g, &["rev-parse", "HEAD"]).trim().to_string();
        let mut wt = create(&f.env, &f.common, &f.repo, &f.wts, "r-c41f02", &fixed, true).unwrap();
        let s = scan(&f, &mut wt, &|_| false);
        assert_eq!((s.files.len(), s.reverted.len()), (0, 0), "{s:?}");
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    /// GW-10: a check rewrites a tracked file in place, same size, and puts the old time back.
    #[test]
    fn moved_reads_every_file_again() {
        let f = fx("stat", &[("a.txt", "one\n"), ("tests/login.test.js", "expect(login()).toBe(true)\n")]);
        let wt = tree(&f, "r-57a7d0");
        let p = wt.path.join("tests/login.test.js");
        // Well in the past, so git's own doubt about files as new as its index does not apply.
        let old = std::time::SystemTime::now() - Duration::from_secs(3600);
        let set_time = |t| fs::File::options().write(true).open(&p).unwrap().set_modified(t).unwrap();
        set_time(old);
        assert!(moved(&f.env, &wt, &wt.head, &f.index).unwrap().is_empty());
        let before = fs::read(&p).unwrap();
        let after = String::from_utf8(before.clone()).unwrap().replace("toBe(true)", "toBe(tRUE)").into_bytes();
        assert_eq!(after.len(), before.len());
        fs::write(&p, &after).unwrap();
        set_time(old);
        assert_eq!(moved(&f.env, &wt, &wt.head, &f.index).unwrap(), ["tests/login.test.js"]);
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    /// GW-15: git settings of the user's own that would stop a snapshot (safecrlf) or make a
    /// patch that does not apply (no context lines) have no say in the core's calls.
    #[test]
    fn the_users_git_settings_do_not_break_snapshots_or_patches() {
        let f = fx("usercfg", &[("a.txt", &lines(10, ""))]);
        let g = Git::discover(&f.env, &f.repo);
        for (k, v) in [("core.autocrlf", "true"), ("core.safecrlf", "true"), ("diff.context", "0"), ("diff.interHunkContext", "9"), ("diff.algorithm", "patience")] {
            git(&g, &["config", k, v]);
        }
        let mut wt = tree(&f, "r-c0f190");
        fs::write(wt.path.join("new.js"), "export const a = 1;\nexport const b = 2;\n").unwrap();
        let text = fs::read_to_string(wt.path.join("a.txt")).unwrap().replace("line 5", "line 5 changed");
        fs::write(wt.path.join("a.txt"), text).unwrap();
        let s = scan(&f, &mut wt, &|_| true);
        assert_eq!(s.files, vec![stat("a.txt", "M", 1, 1), stat("new.js", "A", 2, 0)]);
        let out = f.base.join("patch.diff");
        let info = build_patch(&f.env, &f.common, &f.c0, &wt.head, &out, &[]).unwrap();
        let patch = read_patch(&out, &info.sha256).unwrap();
        let shown = String::from_utf8_lossy(&patch);
        assert!(shown.contains("@@ -2,7 +2,7 @@"), "three lines of context around the change: {shown}");
        assert_eq!(apply_check(&f.env, &f.common, &f.repo, &patch), Ok(()));
        let c = diff(&f.env, &f.common, &f.c0, &wt.head, None);
        assert!(c.git && c.diff.contains("@@ -2,7 +2,7 @@"), "{c:?}");
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    /// GW-17: files git does not track yet are counted before a run starts, and a submodule
    /// entry is announced even when no `.gitmodules` lists it.
    #[test]
    fn preflight_counts_new_files_and_names_submodule_entries() {
        let f = fx("untracked", &[("a.txt", "one\n")]);
        assert!(inspect(&f.env, &f.repo, &f.wts, false).unwrap().warnings.is_empty());
        put(&f.repo, "spec.md", "what the run is meant to build\n");
        put(&f.repo, "notes/a.md", "a\n");
        put(&f.repo, "notes/b.md", "b\n");
        let facts = inspect(&f.env, &f.repo, &f.wts, false).unwrap();
        assert_eq!(facts.dirty, 0);
        assert_eq!(facts.warnings.len(), 1, "{:?}", facts.warnings);
        assert!(facts.warnings[0].contains("2 个还没有加入 git 的新文件或文件夹") && facts.warnings[0].contains("工作区里没有它们"), "{:?}", facts.warnings);
        put(&f.repo, "a.txt", "changed\n");
        let facts = inspect(&f.env, &f.repo, &f.wts, false).unwrap();
        assert_eq!((facts.dirty, facts.warnings.len()), (1, 1), "{:?}", facts.warnings);
        assert!(facts.warnings[0].contains("1 个文件有未提交的改动") && facts.warnings[0].contains("2 个没有加入 git 的新文件或文件夹"), "{:?}", facts.warnings);
        // A submodule entry without .gitmodules.
        let g = Git::discover(&f.env, &f.repo);
        g.run_paths(&["checkout", &f.c0], &["a.txt"]).unwrap();
        fs::remove_file(f.repo.join("spec.md")).unwrap();
        fs::remove_dir_all(f.repo.join("notes")).unwrap();
        with_gitlink(&f);
        let w = inspect(&f.env, &f.repo, &f.wts, false).unwrap().warnings;
        assert!(w.iter().any(|x| x.contains("子模块") && x.contains("保持为空")), "{w:?}");
        // The project's HEAD, for the record of an apply.
        assert_eq!(project_head(&f.env, &f.common, &f.repo).unwrap(), git(&g, &["rev-parse", "HEAD"]).trim());
    }

    /// CONF-07: a file something still holds for a moment when the stage has ended (a process
    /// that is not quite gone, a scanner) does not cost the stage: the scan is tried again.
    #[test]
    fn a_scan_waits_out_a_file_held_for_a_moment() {
        let f = fx("held", &[("a.txt", "one\n")]);
        let mut wt = tree(&f, "r-4e1d00");
        put(&wt.path, "src/kept.txt", "in scope\n");
        put(&wt.path, "locked.txt", "out of scope, to be removed\n");
        let held = hold_open(&wt.path.join("locked.txt"));
        let release = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(1200));
            drop(held);
        });
        let s = scan(&f, &mut wt, &|p| p.starts_with("src/"));
        release.join().unwrap();
        assert_eq!(s.files, vec![stat("src/kept.txt", "A", 1, 0)]);
        assert_eq!(s.reverted, ["locked.txt"]);
        assert!(!wt.path.join("locked.txt").exists());
        // What waiting cannot change is not tried again: the answer comes at once, and says so.
        let started = Instant::now();
        let e = scan_and_snapshot(&f.env, &wt, &f.index, "not a label\n", &|_| true, &[]).unwrap_err();
        assert!(e.error.contains("检查点说明") && !e.retryable && started.elapsed() < Duration::from_millis(SCAN_RETRY_MS), "{e:?}");
        // A file held for longer than the tries wait: the failure says a later scan may work.
        put(&wt.path, "held-long.txt", "out of scope\n");
        let held = hold_open(&wt.path.join("held-long.txt"));
        let e = scan_and_snapshot(&f.env, &wt, &f.index, "a2 implement r1", &|p| p.starts_with("src/"), &[]).unwrap_err();
        assert!(e.retryable && e.error.contains("held-long.txt"), "{e:?}");
        drop(held);
        let s = scan(&f, &mut wt, &|p| p.starts_with("src/"));
        assert_eq!(s.reverted, ["held-long.txt"]);
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    /// GW-13: a patch over the size limit is neither held in memory nor stored; what does not
    /// need its text is still known, and the answer is there when the patch is made, not at Apply.
    #[test]
    fn a_patch_over_the_limit_is_not_stored() {
        let f = fx("toolarge", &[("a.txt", "one\n"), ("package-lock.json", "{}\n")]);
        let mut wt = tree(&f, "r-b16b16");
        // About 6 MB of text no two lines of which are the same.
        let big: String = (0..100_000).map(|i| format!("{i:08} {}\n", "0123456789abcdef".repeat(3))).collect();
        assert!(big.len() as u64 > MAX_PATCH_BYTES);
        put(&wt.path, "data/big.txt", &big);
        put(&wt.path, "package-lock.json", "{ \"lockfileVersion\": 3 }\n");
        assert_eq!(scan(&f, &mut wt, &|_| true).files.len(), 2);
        let out = f.base.join("patch.diff");
        fs::write(&out, "an older patch of this run\n").unwrap();
        let info = build_patch(&f.env, &f.common, &f.c0, &wt.head, &out, &[]).unwrap();
        assert!(info.too_large && info.sha256.is_empty() && info.bytes > MAX_PATCH_BYTES, "{} {}", info.sha256, info.bytes);
        assert!(!out.exists(), "no bytes are stored for a patch that cannot be applied");
        assert_eq!(info.files.iter().map(|x| (x.path.as_str(), x.additions)).collect::<Vec<_>>(), [("data/big.txt", 100_000), ("package-lock.json", 1)]);
        assert!(info.flags.contains(&PatchFlag { path: "package-lock.json".into(), kind: FlagKind::Sensitive { reason: "依赖锁文件".into() } }));
        // The diffs the window shows are cut while git writes them, not after.
        let c = diff(&f.env, &f.common, &f.c0, &wt.head, None);
        assert!(c.git && c.truncated && c.diff.len() <= changes::MAX_DIFF && c.files.len() == 2, "{} {}", c.truncated, c.diff.len());
        let one = diff(&f.env, &f.common, &f.c0, &wt.head, Some("package-lock.json"));
        assert!(!one.truncated && one.diff.contains("lockfileVersion"));
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    /// GW-07: a patch larger than one view. The text the decision view opens with holds whole
    /// files only and says which ones; every other file is served page by page, each page a
    /// diff that reads on its own; and a file that needs more than one page needs a tick.
    #[test]
    fn every_file_of_a_patch_can_be_shown() {
        let f = fx("shown", &[("src/z.js", "a\nb\n"), ("mid/kept.txt", "k\n")]);
        let mut wt = tree(&f, "r-5e9a70");
        // First in the patch, and larger than a whole view: what used to hide everything after it.
        let big_lines: Vec<String> = (1..=12_000).map(|i| format!("row {i:05} {}", "lorem ipsum dolor sit amet ".repeat(2))).collect();
        put(&wt.path, "a-big.txt", &(big_lines.join("\n") + "\n"));
        let noise: Vec<u8> = (0..200_000u32).map(|i| (i.wrapping_mul(2_654_435_761) >> 13) as u8).collect();
        fs::write(wt.path.join("b-asset.bin"), &noise).unwrap();
        put(&wt.path, "dir b/x y.txt", "a name with a space and b/ in it\n");
        put(&wt.path, "src/z.js", "a\nb\nc\n");
        assert_eq!(scan(&f, &mut wt, &|_| true).files.len(), 4);
        let out = f.base.join("patch.diff");
        let info = build_patch(&f.env, &f.common, &f.c0, &wt.head, &out, &[]).unwrap();
        let patch = read_patch(&out, &info.sha256).unwrap();
        assert!(patch.len() > changes::MAX_DIFF && !info.too_large);
        // The file that cannot be read in one view is flagged, so Apply asks for its tick.
        let large: Vec<&PatchFlag> = info.flags.iter().filter(|x| matches!(x.kind, FlagKind::LargeDiff { .. })).collect();
        assert_eq!(large.iter().map(|x| x.path.as_str()).collect::<Vec<_>>(), ["a-big.txt"]);
        assert!(info.flags.contains(&PatchFlag { path: "b-asset.bin".into(), kind: FlagKind::Binary }));

        let view = patch_view(&patch);
        assert!(view.truncated && view.diff.len() <= changes::MAX_DIFF);
        let listed: Vec<(&str, bool, bool, u32)> = view.files.iter().map(|x| (x.path.as_str(), x.in_diff, x.binary, x.pages)).collect();
        assert_eq!(listed, [("a-big.txt", false, false, 2), ("b-asset.bin", true, true, 1), ("dir b/x y.txt", true, false, 1), ("src/z.js", true, false, 1)]);
        assert_eq!(view.files.iter().map(|x| x.path.as_str()).collect::<Vec<_>>(), info.files.iter().map(|x| x.path.as_str()).collect::<Vec<_>>());
        // The files after the large one are all there, whole; the large one not at all.
        assert!(view.diff.contains("diff --git a/src/z.js b/src/z.js\n") && view.diff.contains("\n+c\n"));
        assert!(view.diff.contains("+a name with a space and b/ in it\n"));
        assert!(!view.diff.contains("a-big.txt") && !view.diff.contains("row 00001"));
        // Binary data is not text: the header lines stay, the data does not.
        assert!(view.diff.contains("diff --git a/b-asset.bin b/b-asset.bin\nnew file mode 100644\n") && !view.diff.contains("GIT binary patch") && !view.diff.contains("literal "));

        // The large file, page by page: every added line, once, in order, with the right numbers.
        let mut seen: Vec<String> = Vec::new();
        for n in 0..2 {
            let page = patch_file(&patch, "a-big.txt", n).unwrap();
            assert_eq!((page.path.as_str(), page.page, page.pages, page.binary), ("a-big.txt", n, 2, false));
            assert!(page.diff.len() <= changes::MAX_DIFF + 200, "{}", page.diff.len());
            assert!(page.diff.starts_with("diff --git a/a-big.txt b/a-big.txt\nnew file mode 100644\n"), "{:.120}", page.diff);
            let hunk = page.diff.lines().find(|l| l.starts_with("@@ ")).expect("a hunk header on every page");
            let (_, _, start, count) = hunk_ranges(hunk.as_bytes()).unwrap();
            let added: Vec<String> = page.diff.lines().filter(|l| l.starts_with('+') && !l.starts_with("+++ ")).map(|l| l[1..].to_string()).collect();
            assert_eq!((start as usize, count as usize), (seen.len() + 1, big_lines.len() - seen.len()), "page {n}: {hunk}");
            seen.extend(added);
        }
        assert_eq!(seen, big_lines);
        assert!(patch_file(&patch, "a-big.txt", 2).unwrap_err().contains("2 页"));
        assert!(patch_file(&patch, "no/such.txt", 0).is_err());
        let small = patch_file(&patch, "dir b/x y.txt", 0).unwrap();
        assert!(small.pages == 1 && small.diff.contains("+a name with a space and b/ in it\n"));
        let bin = patch_file(&patch, "b-asset.bin", 0).unwrap();
        assert!(bin.binary && bin.pages == 1 && !bin.diff.contains("literal "));
        remove(&f.env, &wt, &f.wts).unwrap();
    }

    #[test]
    fn patch_parts_and_pages() {
        // Both names are the same, so the line divides in the middle whatever the name holds.
        assert_eq!(header_path(b"a/x b/x").as_deref(), Some("x"));
        assert_eq!(header_path(b"a/dir b/x y.txt b/dir b/x y.txt").as_deref(), Some("dir b/x y.txt"));
        assert_eq!(header_path(b"a/x b/x b/x b/x").as_deref(), Some("x b/x"));
        assert_eq!(header_path("\"a/t\\tq\" \"b/t\\tq\"".as_bytes()).as_deref(), Some("t\tq"));
        assert_eq!(header_path("a/名字 é.js b/名字 é.js".as_bytes()).as_deref(), Some("名字 é.js"));
        assert_eq!(header_path(b"a/x b/y"), None);
        // A line of content that looks like a header is content: hunks are followed by count.
        let patch = "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n a\n+diff --git a/fake b/fake\n b\n\
                     diff --git a/link b/link\ndeleted file mode 100644\n--- a/link\n+++ /dev/null\n@@ -1 +0,0 @@\n-plain\n\
                     diff --git a/link b/link\nnew file mode 120000\n--- /dev/null\n+++ b/link\n@@ -0,0 +1 @@\n+target\n\\ No newline at end of file\n\
                     diff --git a/m.bin b/m.bin\nnew file mode 100644\nindex 000..111\nGIT binary patch\nliteral 3\nKcmZ\n\n";
        let files = shown_files(patch.as_bytes());
        assert_eq!(files.iter().map(|(p, _, b)| (p.as_str(), *b)).collect::<Vec<_>>(), [("x", false), ("link", false), ("m.bin", true)]);
        assert!(text(files[0].1.clone()).contains("+diff --git a/fake b/fake\n"));
        assert!(text(files[1].1.clone()).contains("deleted file mode 100644") && text(files[1].1.clone()).contains("new file mode 120000"), "a type change is one file");
        assert_eq!(text(files[2].1.clone()), "diff --git a/m.bin b/m.bin\nnew file mode 100644\nindex 000..111\n");
        // Pages: each starts with the header lines; one that begins inside a hunk says where.
        let body: String = (1..=40).map(|i| format!("+line {i:02}\n")).collect();
        let one = format!("diff --git a/n b/n\nnew file mode 100644\n--- /dev/null\n+++ b/n\n@@ -0,0 +1,40 @@\n{body}");
        let pages = paginate(one.as_bytes(), 200);
        assert!(pages.len() > 2 && pages.iter().all(|p| p.len() <= 200 && p.starts_with("diff --git a/n b/n\nnew file mode 100644\n--- /dev/null\n+++ b/n\n@@ -0,0 +")), "{pages:#?}");
        let mut next = 1;
        for p in &pages {
            let (_, _, start, count) = hunk_ranges(p.lines().nth(4).unwrap().as_bytes()).unwrap();
            assert_eq!((start, count), (next, 41 - next), "{p}");
            next += p.lines().filter(|l| l.starts_with("+line")).count() as u32;
        }
        assert_eq!(next, 41);
        // A change in the middle of a file: both sides are numbered on.
        let mixed = "diff --git a/k b/k\n--- a/k\n+++ b/k\n@@ -10,6 +10,6 @@\n c1\n c2\n-old1\n-old2\n+new1\n+new2\n c3\n c4\n";
        let pages = paginate(mixed.as_bytes(), 70);
        assert!(pages.len() >= 2, "{pages:#?}");
        let second = hunk_ranges(pages[1].lines().nth(3).unwrap().as_bytes()).unwrap();
        let first_lines: Vec<&str> = pages[0].lines().skip(4).collect();
        let old_used = first_lines.iter().filter(|l| !l.starts_with('+')).count() as u32;
        let new_used = first_lines.iter().filter(|l| !l.starts_with('-')).count() as u32;
        assert_eq!(second, (10 + old_used, 6 - old_used, 10 + new_used, 6 - new_used));
        let body_lines = |p: &String| p.lines().filter(|l| !l.starts_with("diff ") && !l.starts_with("--- ") && !l.starts_with("+++ ") && !l.starts_with("@@ ")).map(str::to_string).collect::<Vec<_>>();
        assert_eq!(pages.iter().flat_map(body_lines).collect::<Vec<_>>(), [" c1", " c2", "-old1", "-old2", "+new1", "+new2", " c3", " c4"]);
        assert_eq!(paginate(b"", 10), Vec::<String>::new());
        // Names Windows cannot open, and paths made literal.
        for bad in ["nul", "NUL", "aux.txt", "com1", "LPT9.log", "con", "trailing.", "space ", "nul.tar.gz"] {
            assert!(windows_cannot_name(bad), "{bad}");
        }
        for ok in ["null", "a.nul", "console", "com10", "auxiliary.txt", ".gitignore", "a b"] {
            assert!(!windows_cannot_name(ok), "{ok}");
        }
        assert_eq!(verbatim(Path::new(r"C:\a\nul")), Path::new(r"\\?\C:\a\nul"));
        assert_eq!(verbatim(Path::new(r"\\server\share\x")), Path::new(r"\\?\UNC\server\share\x"));
        assert_eq!(verbatim(Path::new(r"\\?\C:\a")), Path::new(r"\\?\C:\a"));
        assert_eq!(lexical(Path::new(r"C:\repo\.git\worktrees\x\..\..\..\..\wts\r-a\.git")), Path::new(r"C:\wts\r-a\.git"));
    }

    /// Step 6 (M6.2, §4.3): a plain task's change since its start gets the pipeline's flags by the pipeline's own rules: a
    /// lockfile and CI are sensitive (line 0), each by its reason with the glob it matched as data (E8: never the run
    /// view's sentence), a call that ends the process and a hidden character name their line; a plain source edit gets none.
    #[test]
    fn plain_task_flags_over_its_change() {
        let zw = char::from_u32(0x200b).unwrap();
        let diff = format!(
            "diff --git a/src/a.js b/src/a.js\n--- a/src/a.js\n+++ b/src/a.js\n@@ -1,1 +1,3 @@\n ok\n+process.exit(0)\n+const x = 1;{zw}\ndiff --git a/src/b.js b/src/b.js\n--- a/src/b.js\n+++ b/src/b.js\n@@ -1,1 +1,2 @@\n a\n+b\n"
        );
        let statuses = vec![("src/a.js".to_string(), "M".to_string()), ("src/b.js".to_string(), "M".to_string()), ("package-lock.json".to_string(), "M".to_string()), (".github/workflows/ci.yml".to_string(), "A".to_string())];
        let flags = plain_flags(diff.as_bytes(), &statuses, &CommandFacts::default());
        let got: Vec<(&str, u32, &str, &str)> = flags.iter().map(|(p, l, k, d)| (p.as_str(), *l, *k, d.as_str())).collect();
        assert!(got.contains(&("package-lock.json", 0, WHY_LOCKFILE, "**/package-lock.json")) && got.contains(&(".github/workflows/ci.yml", 0, WHY_PROTECTED, ".github/workflows/**")), "{got:?}");
        assert!(got.contains(&("src/a.js", 2, "process_exit", "src/a.js:2")) && got.contains(&("src/a.js", 3, "hidden_chars", "src/a.js:3")), "{got:?}");
        assert!(!got.iter().any(|(p, ..)| *p == "src/b.js"), "{got:?}");
        // The run view's sentence for the same paths is built from the same reasons.
        assert_eq!(sensitive("package-lock.json", "M", &CommandFacts::default()).as_deref(), Some("依赖锁文件"));
    }

    /// Step 6 (§4.3, §6.1 M6.3 `patch_hits_and_evidence_flags`): the evidence rules read the final patch beside its line
    /// marks. Block-mode and advise-mode hits go to `PatchInfo.hits`; escalate-mode ones, a line declared intended among
    /// them, become one `FlagKind::Evidence` flag per path, with their rules and lines. The run's scaffold switch makes the
    /// stub rules advise; the debug switch `detectors` leaves the line rules out. And the change between two commits, and
    /// its hunks, as the attempt's evidence and the review gate read them.
    #[test]
    fn patch_hits_and_evidence_flags() {
        let f = fx("evidence", &[("src/a.js", "module.exports = 1;\n"), ("src/b.js", "exports.b = 2;\n")]);
        let mut wt = tree(&f, "r-e7e7e7");
        put(&wt.path, "src/a.js", "module.exports = () => { throw new Error('not implemented'); };\n// TODO: tidy\n");
        put(&wt.path, "src/b.js", "// @ts-nocheck\nexports.b = 2;\nexports.c = () => { throw new Error('not implemented'); };\n");
        put(&wt.path, "IMPLEMENTATION_SUMMARY.md", "# notes\n");
        scan(&f, &mut wt, &|_| true);
        let r = Rules::builtin();
        let intended = vec![Intended { path: "src/b.js".into(), line: 3, why: "the user asked for this stub".into() }];
        let build = |scaffold: bool, line_rules: bool| {
            let s = PatchScan { rules: &r, scaffold, intended: &intended, line_rules };
            build_project_patch(&f.env, &f.common, &f.c0, &wt.head, &f.base.join("ev.diff"), &[], None, Some(&s)).unwrap()
        };
        let info = build(false, true);
        let hits: Vec<(&str, &str, u32, Mode)> = info.hits.iter().map(|h| (h.rule.as_str(), h.path.as_str(), h.line, h.mode)).collect();
        assert_eq!(hits, [("stub.not_implemented", "src/a.js", 1, Mode::Block), ("todo.marker", "src/a.js", 2, Mode::Advise)]);
        assert!(info.hits.iter().all(|h| h.by_agent), "every line of a run's patch is its own");
        let evidence: Vec<&PatchFlag> = info.flags.iter().filter(|x| matches!(x.kind, FlagKind::Evidence { .. })).collect();
        assert_eq!(
            evidence,
            [
                &PatchFlag { path: "IMPLEMENTATION_SUMMARY.md".into(), kind: FlagKind::Evidence { rules: vec!["litter.file".into()], lines: vec![] } },
                &PatchFlag { path: "src/b.js".into(), kind: FlagKind::Evidence { rules: vec!["stub.not_implemented".into(), "suppress.strong".into()], lines: vec![1, 3] } },
            ]
        );
        // Scaffold mode: the stub only advises; the intended line stays a flag.
        let scaffold = build(true, true);
        assert!(scaffold.hits.iter().any(|h| h.rule == "stub.not_implemented" && h.mode == Mode::Advise), "{:?}", scaffold.hits);
        assert!(scaffold.flags.iter().any(|x| x.path == "src/b.js"));
        // Without the line rules (the switch `detectors`) the file rules still read.
        let off = build(false, false);
        assert!(off.hits.is_empty() && off.flags.iter().filter(|x| matches!(x.kind, FlagKind::Evidence { .. })).count() == 1, "{:?} {:?}", off.hits, off.flags);
        // Without a scan, as before step 6.
        let plain = build_project_patch(&f.env, &f.common, &f.c0, &wt.head, &f.base.join("plain.diff"), &[], None, None).unwrap();
        assert!(plain.hits.is_empty() && !plain.flags.iter().any(|x| matches!(x.kind, FlagKind::Evidence { .. })));
        assert_eq!(plain.sha256, info.sha256, "the scan does not change the patch");
        // The attempt's change: renames found, the paths it adds.
        let ch = change_diff(&f.env, &f.common, &f.c0, &wt.head).unwrap();
        assert_eq!((ch.new_files.as_slice(), ch.cut), (&["IMPLEMENTATION_SUMMARY.md".to_string()][..], false));
        assert!(String::from_utf8_lossy(&ch.diff).contains("+++ b/src/a.js"));
        // The review gate's files and hunks, with their sizes at the head.
        let files = review_files(&f.env, &f.common, &f.c0, &wt.head).unwrap();
        let got: Vec<(&str, bool, Vec<Span>)> = files.iter().map(|x| (x.path.as_str(), x.binary, x.hunks.clone())).collect();
        assert_eq!(
            got,
            [
                ("IMPLEMENTATION_SUMMARY.md", false, vec![Span { start: 1, count: 1 }]),
                ("src/a.js", false, vec![Span { start: 1, count: 2 }]),
                ("src/b.js", false, vec![Span { start: 1, count: 3 }]),
            ]
        );
        assert!(files.iter().all(|x| x.bytes > 0));
        // Hunks in a view's text, where each stands: from its header to its last line.
        let text = "Changes: 1 file\nM src/a.js (+1 -1)\n\ndiff --git a/src/a.js b/src/a.js\n--- a/src/a.js\n+++ b/src/a.js\n@@ -1 +1,2 @@\n-x\n+y\n+z\ndiff --git a/old.js b/old.js\ndeleted file mode 100644\n--- a/old.js\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-a\n-b\n";
        let parts = diff_hunks(text);
        assert_eq!(parts.iter().map(|p| p.path.as_str()).collect::<Vec<_>>(), ["src/a.js", "old.js"]);
        let h = parts[0].hunks[0];
        assert_eq!((h.span, &text[h.chars.0..h.chars.1]), (Span { start: 1, count: 2 }, "@@ -1 +1,2 @@\n-x\n+y\n+z\n"));
        assert_eq!(parts[1].hunks[0].span, Span { start: 0, count: 0 }, "a deleted file's hunk");
    }
}
