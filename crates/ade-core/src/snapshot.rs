//! Step 6 (docs/anti-laziness-spec.md §4.2): tree ids of a folder, as a private index sees it, written nowhere in the
//! folder or its repository.
//!
//! * **A git repository.** A private bare repository in the snapshot folder (`repo`) holds the new objects; the
//!   repository's own object folder is read through its `objects/info/alternates` (git reads alternates and never writes
//!   to them). Its index (`index`) starts as a copy of the repository's, with the assume-unchanged and skip-worktree bits
//!   cleared, so later runs hash only what changed and an edit of a flagged file is seen; the repository's
//!   `info/exclude` is copied too, so what the user's git ignores is ignored here. `git add -A`, then `git write-tree`.
//! * **A folder without git.** The same with a bare `shadow` repository whose `info/exclude` holds
//!   `snapshot.shadow_exclude`; the folder's own `.gitignore` files apply. A folder with more than `shadow_max_files`
//!   files gets no tree id (`ScanState::NoGit`).
//!
//! Untracked files larger than `snapshot_max_file_bytes` are left out. Every git call goes through `gitsafe` (the
//! repository's config is hostile input). One snapshot folder is used by one caller at a time (its lock).

use crate::evidence::Rules;
use crate::gitsafe::{Git, GitEnv};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

/// The snapshot folder of a task (`tasks/<id>/snap`, §2.4) and of a project's own checks (`evidence/snap/<project>`).
pub const SNAP_DIR: &str = "snap";
/// The private bare repository of a git folder, the shadow repository of a folder without git, the private index.
pub const REPO: &str = "repo";
pub const SHADOW: &str = "shadow";
pub const INDEX: &str = "index";
/// Paths whose flags one git call clears (a command line has a length limit).
pub const BITS_PER_CALL: usize = 100;

/// Where a folder's tree lives, found at the first snapshot.
#[derive(Debug, Clone, PartialEq)]
enum Place {
    /// The repository's work tree, its git dir, its common dir (a linked worktree's objects are the common dir's) and the
    /// folder's path in it (`rev-parse --show-prefix`, as git spells it; empty at the top).
    Git { top: PathBuf, git_dir: PathBuf, common: PathBuf, prefix: String },
    Shadow,
}

/// A tree id, how long it took and how many untracked files were left out by size.
#[derive(Debug, Clone, PartialEq)]
pub struct Tree {
    pub id: String,
    pub ms: u64,
    pub left_out: u32,
    pub shadow: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub enum SnapError {
    /// A folder without git that holds more than `shadow_max_files` files: no tree id.
    TooMany(u64),
    /// git failed: the scan is unavailable, the checks still run.
    Failed(String),
}

/// One folder's snapshots. What writes the private index (a tree id, the moved check, the ignore check) runs one at a
/// time: two `git add` on one index would fight over its lock.
#[derive(Debug)]
pub struct Snap {
    pub folder: PathBuf,
    pub dir: PathBuf,
    place: Mutex<Option<Place>>,
    index_turn: Mutex<()>,
}

fn text(b: Vec<u8>) -> String {
    String::from_utf8_lossy(&b).trim().to_string()
}

fn nul_list(b: &[u8]) -> Vec<String> {
    b.split(|&c| c == 0).filter(|s| !s.is_empty()).map(|s| String::from_utf8_lossy(s).into_owned()).collect()
}

impl Snap {
    pub fn new(folder: &Path, dir: &Path) -> Snap {
        Snap { folder: folder.to_path_buf(), dir: dir.to_path_buf(), place: Mutex::new(None), index_turn: Mutex::new(()) }
    }

    fn repo(&self) -> PathBuf {
        self.dir.join(REPO)
    }
    fn shadow(&self) -> PathBuf {
        self.dir.join(SHADOW)
    }
    fn index(&self) -> PathBuf {
        self.dir.join(INDEX)
    }

    /// The folder's repository, or none (a shadow), found once.
    fn place(&self, env: &GitEnv) -> Place {
        let mut p = self.place.lock().unwrap();
        if let Some(found) = p.as_ref() {
            return found.clone();
        }
        let g = Git::discover(env, &self.folder);
        let args = ["rev-parse", "--is-inside-work-tree", "--show-toplevel", "--absolute-git-dir", "--path-format=absolute", "--git-common-dir", "--show-prefix"];
        let out = g.run(&args, None).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
        let lines: Vec<&str> = out.lines().collect();
        let found = match lines.as_slice() {
            ["true", top, git_dir, common, rest @ ..] => Place::Git {
                top: PathBuf::from(top),
                git_dir: PathBuf::from(git_dir),
                common: PathBuf::from(common),
                prefix: rest.first().map(|p| p.trim_end_matches('/').to_string()).unwrap_or_default(),
            },
            _ => Place::Shadow,
        };
        *p = Some(found.clone());
        found
    }

    /// The git a snapshot runs: the private repository (or the shadow) with the private index, from the folder.
    fn git<'a>(&'a self, env: &'a GitEnv, place: &'a Place, git_dir: &'a Path, index: &'a Path) -> Git<'a> {
        let top = match place {
            Place::Git { top, .. } => top.as_path(),
            Place::Shadow => self.folder.as_path(),
        };
        Git { env, git_dir: Some(git_dir), work_tree: Some(top), index: Some(index), dir: Some(&self.folder), magic: false }
    }

    /// Makes the private repository on first use: a bare repository, its alternates and the copied excludes (git), or the
    /// shadow with the rules' excludes; the private index copied from the repository's, its bits cleared.
    fn prepare(&self, env: &GitEnv, place: &Place, r: &Rules) -> Result<PathBuf, String> {
        let (dir, index) = match place {
            Place::Git { .. } => (self.repo(), self.index()),
            Place::Shadow => (self.shadow(), self.index()),
        };
        if dir.join("HEAD").exists() {
            return Ok(dir);
        }
        std::fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let data = Git { env, git_dir: None, work_tree: None, index: None, dir: Some(&self.dir), magic: false };
        data.run(&["init", "--bare", "-q", &dir.display().to_string()], None)?;
        let info = dir.join("info");
        std::fs::create_dir_all(&info).map_err(|e| e.to_string())?;
        match place {
            Place::Git { git_dir, common, .. } => {
                let alternates = dir.join("objects").join("info");
                std::fs::create_dir_all(&alternates).map_err(|e| e.to_string())?;
                let objects = common.join("objects").display().to_string().replace('\\', "/");
                std::fs::write(alternates.join("alternates"), format!("{objects}\n")).map_err(|e| e.to_string())?;
                let excludes = std::fs::read(common.join("info").join("exclude")).unwrap_or_default();
                std::fs::write(info.join("exclude"), excludes).map_err(|e| e.to_string())?;
                if let Ok(bytes) = std::fs::read(git_dir.join("index")) {
                    std::fs::write(&index, bytes).map_err(|e| e.to_string())?;
                    let g = self.git(env, place, &dir, &index);
                    // `ls-files -v`: a lower-case tag is assume-unchanged, `S` skip-worktree. update-index clears one kind of
                    // bit per call, and takes no pathspec file: the paths as arguments, a bounded number per call.
                    let listed = g.run(&["ls-files", "-v", "-z"], None)?;
                    let entries: Vec<(String, String)> =
                        nul_list(&listed).into_iter().filter_map(|l| l.split_once(' ').map(|(tag, path)| (tag.to_string(), path.to_string()))).collect();
                    let assumed: Vec<&str> = entries.iter().filter(|(t, _)| t.chars().any(|c| c.is_ascii_lowercase())).map(|(_, p)| p.as_str()).collect();
                    let skipped: Vec<&str> = entries.iter().filter(|(t, _)| t.eq_ignore_ascii_case("s")).map(|(_, p)| p.as_str()).collect();
                    for (flag, paths) in [("--no-assume-unchanged", assumed), ("--no-skip-worktree", skipped)] {
                        for chunk in paths.chunks(BITS_PER_CALL) {
                            let mut args = vec!["update-index", flag, "--"];
                            args.extend(chunk);
                            g.run(&args, None)?;
                        }
                    }
                }
            }
            Place::Shadow => {
                std::fs::write(info.join("exclude"), format!("{}\n", r.snapshot.shadow_exclude.join("\n"))).map_err(|e| e.to_string())?;
            }
        }
        Ok(dir)
    }

    /// The folder's tree id now (§4.2).
    pub fn tree(&self, env: &GitEnv, r: &Rules) -> Result<Tree, SnapError> {
        let _turn = self.index_turn.lock().unwrap();
        let at = Instant::now();
        let place = self.place(env);
        let dir = self.prepare(env, &place, r).map_err(SnapError::Failed)?;
        let index = self.index();
        let g = self.git(env, &place, &dir, &index);
        let shadow = place == Place::Shadow;
        let untracked = nul_list(&g.run(&["ls-files", "-o", "--exclude-standard", "-z"], None).map_err(SnapError::Failed)?);
        if shadow {
            let tracked = nul_list(&g.run(&["ls-files", "-z"], None).map_err(SnapError::Failed)?).len() as u64;
            let n = tracked + untracked.len() as u64;
            if n > r.limits.shadow_max_files {
                return Err(SnapError::TooMany(n));
            }
        }
        let large: Vec<String> =
            untracked.into_iter().filter(|p| std::fs::metadata(self.folder.join(p)).is_ok_and(|m| m.len() > r.limits.snapshot_max_file_bytes)).collect();
        let mut specs = vec![".".to_string()];
        specs.extend(large.iter().map(|p| format!(":(exclude,literal){p}")));
        let refs: Vec<&str> = specs.iter().map(String::as_str).collect();
        Git { magic: true, ..g }.run_paths(&["add", "-A"], &refs).map_err(SnapError::Failed)?;
        let id = text(g.run(&["write-tree"], None).map_err(SnapError::Failed)?);
        Ok(Tree { id, ms: at.elapsed().as_millis() as u64, left_out: large.len() as u32, shadow })
    }

    /// HEAD's tree in a git repository; None in a shadow, or before the first commit.
    pub fn head_tree(&self, env: &GitEnv) -> Option<String> {
        let Place::Git { top, git_dir, .. } = self.place(env) else { return None };
        let g = Git::at(env, &git_dir, Some(&top));
        g.run(&["rev-parse", "--verify", "-q", "HEAD^{tree}"], None).ok().map(text).filter(|s| !s.is_empty())
    }

    /// Whether a file the private index already held before a check (`before`, its tree) changed or went while it ran: the
    /// tracked files move, untracked new files alone (a test report) do not (§4.2 "Moved").
    pub fn moved(&self, env: &GitEnv, r: &Rules, before: &str) -> Result<bool, String> {
        let _turn = self.index_turn.lock().unwrap();
        let place = self.place(env);
        let dir = self.prepare(env, &place, r)?;
        let index = self.index();
        let g = self.git(env, &place, &dir, &index);
        g.run(&["add", "-u", "--", "."], None)?;
        Ok(text(g.run(&["write-tree"], None)?) != before)
    }

    /// The git that reads trees of this folder: the private repository (or the shadow), which holds or reaches every tree
    /// it made and HEAD's.
    fn trees<'a>(&'a self, env: &'a GitEnv, dir: &'a Path) -> Git<'a> {
        Git { env, git_dir: Some(dir), work_tree: None, index: None, dir: Some(&self.dir), magic: false }
    }

    fn reader(&self, env: &GitEnv, r: &Rules) -> Result<(PathBuf, String), String> {
        let place = self.place(env);
        let dir = self.prepare(env, &place, r)?;
        // Paths relative to the folder: the diff names what the agent's actions name.
        let prefix = match &place {
            Place::Git { prefix, .. } => prefix.clone(),
            Place::Shadow => String::new(),
        };
        Ok((dir, prefix))
    }

    /// `git diff -U3 -M a b` (renames found; binary files listed without text), paths relative to the folder.
    pub fn diff(&self, env: &GitEnv, r: &Rules, a: &str, b: &str) -> Result<Vec<u8>, String> {
        let (dir, prefix) = self.reader(env, r)?;
        let rel = format!("--relative={prefix}");
        let mut args = vec!["diff", "-U3", "-M", "--no-color", "--src-prefix=a/", "--dst-prefix=b/"];
        if !prefix.is_empty() {
            args.push(&rel);
        }
        args.extend([a, b]);
        self.trees(env, &dir).run(&args, None)
    }

    /// The files of tree `b` that `a` does not have, and `git diff --raw` statuses (A, M, D, T; renames as delete and add),
    /// paths relative to the folder.
    pub fn statuses(&self, env: &GitEnv, r: &Rules, a: &str, b: &str) -> Result<Vec<(String, String)>, String> {
        let (dir, prefix) = self.reader(env, r)?;
        let rel = format!("--relative={prefix}");
        let mut args = vec!["diff", "--name-status", "-z", "--no-renames"];
        if !prefix.is_empty() {
            args.push(&rel);
        }
        args.extend([a, b]);
        let parts = nul_list(&self.trees(env, &dir).run(&args, None)?);
        Ok(parts.chunks(2).filter(|c| c.len() == 2).map(|c| (c[1].clone(), c[0].clone())).collect())
    }

    /// Every file path of a tree, relative to the folder (what was in the start tree).
    pub fn paths(&self, env: &GitEnv, r: &Rules, tree: &str) -> Result<BTreeSet<String>, String> {
        let (dir, prefix) = self.reader(env, r)?;
        let listed = nul_list(&self.trees(env, &dir).run(&["ls-tree", "-r", "--name-only", "--full-tree", "-z", tree], None)?);
        let pre = if prefix.is_empty() { String::new() } else { format!("{prefix}/") };
        Ok(listed.into_iter().filter_map(|p| p.strip_prefix(pre.as_str()).map(str::to_string)).collect())
    }

    /// The paths (relative to the folder) git ignores here: a write there leaves the tree id as it was (§4.2).
    pub fn ignored(&self, env: &GitEnv, r: &Rules, paths: &[String]) -> Vec<String> {
        if paths.is_empty() {
            return vec![];
        }
        let _turn = self.index_turn.lock().unwrap();
        let place = self.place(env);
        let Ok(dir) = self.prepare(env, &place, r) else { return vec![] };
        let index = self.index();
        let g = self.git(env, &place, &dir, &index);
        let mut input = Vec::new();
        for p in paths.iter().filter(|p| !p.starts_with(':')) {
            input.extend_from_slice(p.as_bytes());
            input.push(0);
        }
        // check-ignore takes no pathspec magic, not even `literal`: the paths go plain (a path that starts with ':' is left out).
        Git { magic: true, ..g }.run_found(&["check-ignore", "-z", "--stdin"], Some(&input)).map(|b| nul_list(&b)).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env() -> (PathBuf, GitEnv) {
        let base = std::env::temp_dir().join(format!("ade-snap-{}", crate::random_hex(4)));
        let data = base.join("data");
        std::fs::create_dir_all(&data).unwrap();
        let env = GitEnv::resolve(&data).expect("git");
        (base, env)
    }

    fn git(env: &GitEnv, dir: &Path, args: &[&str]) -> String {
        text(Git::discover(env, dir).run(args, None).unwrap_or_else(|e| panic!("git {args:?}: {e}")))
    }

    fn repo(base: &Path, env: &GitEnv) -> PathBuf {
        let wt = base.join("wt");
        std::fs::create_dir_all(wt.join("src")).unwrap();
        git(env, &base.join("data"), &["init", "-q", &wt.display().to_string()]);
        std::fs::write(wt.join("src").join("a.js"), "one\ntwo\nthree\n").unwrap();
        std::fs::write(wt.join(".gitignore"), "node_modules/\n").unwrap();
        git(env, &wt, &["add", "-A"]);
        git(env, &wt, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "c0"]);
        wt
    }

    /// Every file of a folder with its bytes, for "byte-equal before and after".
    fn tree_bytes(dir: &Path) -> Vec<(PathBuf, Vec<u8>)> {
        let mut out = vec![];
        let mut stack = vec![dir.to_path_buf()];
        while let Some(d) = stack.pop() {
            for e in std::fs::read_dir(&d).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    stack.push(p);
                } else {
                    out.push((p.clone(), std::fs::read(&p).unwrap()));
                }
            }
        }
        out.sort();
        out
    }

    /// A read and a `git status` leave the id equal; a write changes it; a file git ignores does not; the moved check sees a
    /// tracked file change and not a new untracked one.
    #[test]
    fn tree_id_cases() {
        let (base, env) = env();
        let wt = repo(&base, &env);
        let r = Rules::builtin();
        let s = Snap::new(&wt, &base.join("snap"));
        let t0 = s.tree(&env, &r).unwrap();
        assert!(!t0.shadow && t0.id.len() == 40, "{t0:?}");
        let _ = std::fs::read(wt.join("src").join("a.js")).unwrap();
        git(&env, &wt, &["status", "--porcelain"]);
        assert_eq!(s.tree(&env, &r).unwrap().id, t0.id, "a read and a status change nothing");
        std::fs::create_dir_all(wt.join("node_modules")).unwrap();
        std::fs::write(wt.join("node_modules").join("x.js"), "ignored").unwrap();
        assert_eq!(s.tree(&env, &r).unwrap().id, t0.id, "an ignored file changes nothing");
        assert_eq!(s.ignored(&env, &r, &["node_modules/x.js".into(), "src/a.js".into()]), ["node_modules/x.js"]);
        std::fs::write(wt.join("report.txt"), "a test report").unwrap();
        assert!(!s.moved(&env, &r, &t0.id).unwrap(), "an untracked new file is no move");
        let t1 = s.tree(&env, &r).unwrap();
        assert_ne!(t1.id, t0.id, "a new file is in the tree id");
        std::fs::write(wt.join("src").join("a.js"), "one\nTWO\nthree\n").unwrap();
        assert!(s.moved(&env, &r, &t1.id).unwrap(), "a changed tracked file moved");
        let t2 = s.tree(&env, &r).unwrap();
        assert_ne!(t2.id, t1.id);
        let added: Vec<String> = s.statuses(&env, &r, &t0.id, &t2.id).unwrap().into_iter().filter(|(_, st)| st == "A").map(|(p, _)| p).collect();
        assert_eq!(added, ["report.txt"]);
        assert!(s.paths(&env, &r, &t0.id).unwrap().contains("src/a.js"));
        assert_eq!(s.head_tree(&env), Some(git(&env, &wt, &["rev-parse", "HEAD^{tree}"])));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// The repository's index, HEAD, refs and object folder are byte-equal before and after; the new objects are in the
    /// snapshot folder.
    #[test]
    fn tree_id_leaves_repo_alone() {
        let (base, env) = env();
        let wt = repo(&base, &env);
        std::fs::write(wt.join("src").join("b.js"), "new file\n").unwrap();
        std::fs::write(wt.join("src").join("a.js"), "changed\n").unwrap();
        let before = tree_bytes(&wt.join(".git"));
        let s = Snap::new(&wt, &base.join("snap"));
        let r = Rules::builtin();
        let t = s.tree(&env, &r).unwrap();
        assert_eq!(tree_bytes(&wt.join(".git")), before, "the repository is untouched");
        let blob = git(&env, &base.join("data"), &["hash-object", &wt.join("src").join("b.js").display().to_string()]);
        let own = base.join("snap").join(REPO).join("objects").join(&blob[..2]).join(&blob[2..]);
        assert!(own.exists(), "the new object is in the snapshot's own store");
        let diff = String::from_utf8(s.diff(&env, &r, &s.head_tree(&env).unwrap(), &t.id).unwrap()).unwrap();
        assert!(diff.contains("+++ b/src/b.js") && diff.contains("+changed"), "{diff}");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// Entries with the assume-unchanged or skip-worktree bit get it cleared in the copy, so an edit to them is seen.
    #[test]
    fn skip_worktree_bits_cleared() {
        let (base, env) = env();
        let wt = repo(&base, &env);
        git(&env, &wt, &["update-index", "--skip-worktree", "src/a.js"]);
        let s = Snap::new(&wt, &base.join("snap"));
        let r = Rules::builtin();
        let t0 = s.tree(&env, &r).unwrap();
        std::fs::write(wt.join("src").join("a.js"), "edited behind the bit\n").unwrap();
        assert_ne!(s.tree(&env, &r).unwrap().id, t0.id, "the edit is seen");
        assert!(git(&env, &wt, &["ls-files", "-v"]).lines().any(|l| l.starts_with("S ")), "the user's index keeps its bit");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// An untracked file larger than `snapshot_max_file_bytes` is left out, and counted.
    #[test]
    fn tree_id_skips_large_untracked() {
        let (base, env) = env();
        let wt = repo(&base, &env);
        let s = Snap::new(&wt, &base.join("snap"));
        let mut r = Rules::builtin();
        r.limits.snapshot_max_file_bytes = 100;
        let t0 = s.tree(&env, &r).unwrap();
        std::fs::write(wt.join("big.bin"), vec![b'x'; 101]).unwrap();
        let t1 = s.tree(&env, &r).unwrap();
        assert_eq!((t1.id.as_str(), t1.left_out), (t0.id.as_str(), 1));
        std::fs::write(wt.join("small.txt"), "x").unwrap();
        assert_ne!(s.tree(&env, &r).unwrap().id, t0.id);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// A folder without git gets an id from a shadow index; nothing is written into it; its `.gitignore` and
    /// `shadow_exclude` apply; over `shadow_max_files` it gets none.
    #[test]
    fn shadow_tree_id() {
        let (base, env) = env();
        let folder = base.join("plain");
        std::fs::create_dir_all(folder.join("node_modules")).unwrap();
        std::fs::write(folder.join("a.txt"), "a").unwrap();
        std::fs::write(folder.join(".gitignore"), "*.tmp\n").unwrap();
        std::fs::write(folder.join("node_modules").join("m.js"), "m").unwrap();
        let before = tree_bytes(&folder);
        let s = Snap::new(&folder, &base.join("snap"));
        let mut r = Rules::builtin();
        let t0 = s.tree(&env, &r).unwrap();
        assert!(t0.shadow);
        assert_eq!(tree_bytes(&folder), before, "nothing is written into the folder");
        assert!(!folder.join(".git").exists());
        std::fs::write(folder.join("x.tmp"), "ignored by its .gitignore").unwrap();
        std::fs::write(folder.join("node_modules").join("n.js"), "ignored by shadow_exclude").unwrap();
        assert_eq!(s.tree(&env, &r).unwrap().id, t0.id);
        std::fs::write(folder.join("a.txt"), "b").unwrap();
        assert_ne!(s.tree(&env, &r).unwrap().id, t0.id);
        assert_eq!(s.head_tree(&env), None);
        r.limits.shadow_max_files = 1;
        assert!(matches!(s.tree(&env, &r), Err(SnapError::TooMany(n)) if n >= 2));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// `git diff -U3 -M` between two tree ids finds a rename.
    #[test]
    fn diff_between_trees() {
        let (base, env) = env();
        let wt = repo(&base, &env);
        let s = Snap::new(&wt, &base.join("snap"));
        let r = Rules::builtin();
        let t0 = s.tree(&env, &r).unwrap();
        std::fs::rename(wt.join("src").join("a.js"), wt.join("src").join("moved.js")).unwrap();
        let t1 = s.tree(&env, &r).unwrap();
        let diff = String::from_utf8(s.diff(&env, &r, &t0.id, &t1.id).unwrap()).unwrap();
        assert!(diff.contains("rename from src/a.js") && diff.contains("rename to src/moved.js"), "{diff}");
        let _ = std::fs::remove_dir_all(&base);
    }
}
