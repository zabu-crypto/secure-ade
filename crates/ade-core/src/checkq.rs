//! Step 6 (docs/anti-laziness-spec.md D24, §2.4): one check queue per folder, and the check cache by tree id.
//!
//! * **The queue.** Turn-end checks, `run_check`, gates, 「现在检查」 and the project check of one folder run one at a time:
//!   whoever runs a check holds the folder's turn (`Queue::folder`) from the snapshot before it to the snapshot after it.
//!   Two cargo runs in one folder would fight over its build lock, and this machine runs one build at a time.
//! * **The cache.** `evidence/checks/<project>.jsonl`, one line per check result on a known tree: read as the newest line
//!   per (tree, check), and an entry counts only while the outside fingerprint (`env`, outside.rs) is the same. Durations
//!   feed the 90th percentile the gate lane plans with. A line that does not parse is skipped and counted.

use crate::evidence::Counts;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// Where the cache lives in the data folder.
pub const EVIDENCE_DIR: &str = "evidence";
pub const CHECKS_DIR: &str = "checks";

/// One check result on a known tree (§2.4).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Entry {
    pub tree: String,
    pub check: String,
    pub ok: bool,
    /// Tracked files changed while it ran (and again on its rerun): the result does not count.
    #[serde(default)]
    pub moved: bool,
    #[serde(default)]
    pub timed_out: bool,
    pub ms: u64,
    #[serde(default)]
    pub counts: Option<Counts>,
    pub at_ms: u64,
    /// sha256 of the outside fingerprint when it ran.
    pub env: String,
    /// The record id `run_check` gave it, when an agent ran it.
    #[serde(default)]
    pub record: Option<String>,
}

/// The queues and the cache of one data folder.
#[derive(Debug)]
pub struct Queue {
    dir: PathBuf,
    folders: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    /// One writer of the cache files at a time.
    file: Mutex<()>,
}

/// The 90th percentile of durations (nearest rank); None for none.
pub fn p90(ms: &[u64]) -> Option<u64> {
    if ms.is_empty() {
        return None;
    }
    let mut v = ms.to_vec();
    v.sort_unstable();
    let rank = (v.len() * 9).div_ceil(10);
    Some(v[rank.max(1) - 1])
}

impl Queue {
    pub fn new(data_dir: &Path) -> Queue {
        Queue { dir: data_dir.join(EVIDENCE_DIR).join(CHECKS_DIR), folders: Mutex::new(HashMap::new()), file: Mutex::new(()) }
    }

    /// The folder's turn: whoever holds it runs the one check of that folder that runs now.
    pub fn folder(&self, folder: &Path) -> Arc<Mutex<()>> {
        self.folders.lock().unwrap().entry(crate::policy::key(folder)).or_default().clone()
    }

    fn file_of(&self, project: &str) -> PathBuf {
        self.dir.join(format!("{project}.jsonl"))
    }

    /// Every line of a project's cache, in order; the second value counts the lines that did not parse.
    pub fn read(&self, project: &str) -> (Vec<Entry>, u32) {
        let text = std::fs::read_to_string(self.file_of(project)).unwrap_or_default();
        let mut bad = 0;
        let entries = text
            .lines()
            .filter(|l| !l.trim().is_empty())
            .filter_map(|l| {
                let e = serde_json::from_str::<Entry>(l).ok();
                bad += u32::from(e.is_none());
                e
            })
            .collect();
        (entries, bad)
    }

    /// The newest result of `check` on `tree` under the outside fingerprint `env` that did not move.
    pub fn lookup(&self, project: &str, tree: &str, check: &str, env: &str) -> Option<Entry> {
        self.read(project).0.into_iter().rev().find(|e| e.tree == tree && e.check == check && e.env == env && !e.moved)
    }

    /// The 90th percentile of the check's last `runs` recorded durations (a timed-out run counts with its time).
    pub fn p90(&self, project: &str, check: &str, runs: u32) -> Option<u64> {
        let ms: Vec<u64> = self.read(project).0.iter().rev().filter(|e| e.check == check).take(runs as usize).map(|e| e.ms).collect();
        p90(&ms)
    }

    /// Appends one line; past `keep` trees the file is rewritten without the oldest (by their last line).
    pub fn record(&self, project: &str, e: &Entry, keep: u32) -> Result<(), String> {
        let _held = self.file.lock().unwrap();
        std::fs::create_dir_all(&self.dir).map_err(|x| x.to_string())?;
        let path = self.file_of(project);
        let line = serde_json::to_string(e).map_err(|x| x.to_string())?;
        std::fs::OpenOptions::new().create(true).append(true).open(&path).and_then(|mut f| writeln!(f, "{line}")).map_err(|x| x.to_string())?;
        let (all, _) = self.read(project);
        let mut last: BTreeMap<&str, usize> = BTreeMap::new();
        for (i, x) in all.iter().enumerate() {
            last.insert(&x.tree, i);
        }
        if last.len() <= keep as usize {
            return Ok(());
        }
        let mut order: Vec<(&str, usize)> = last.into_iter().collect();
        order.sort_by_key(|(_, i)| std::cmp::Reverse(*i));
        let kept: Vec<&str> = order.into_iter().take(keep as usize).map(|(t, _)| t).collect();
        let text: String = all.iter().filter(|x| kept.contains(&x.tree.as_str())).filter_map(|x| serde_json::to_string(x).ok()).map(|l| l + "\n").collect();
        let tmp = path.with_extension("jsonl.tmp");
        std::fs::write(&tmp, text).and_then(|_| std::fs::rename(&tmp, &path)).map_err(|x| x.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::time::Duration;

    fn scratch() -> PathBuf {
        let d = std::env::temp_dir().join(format!("ade-checkq-{}", crate::random_hex(4)));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn entry(tree: &str, check: &str, ok: bool, ms: u64, at: u64) -> Entry {
        Entry { tree: tree.into(), check: check.into(), ok, moved: false, timed_out: false, ms, counts: None, at_ms: at, env: "e".into(), record: None }
    }

    /// Two tasks' checks and a gate in one folder run one at a time (each holds the folder's turn), another folder's in
    /// parallel; a second request for a tree already run gets the cached result.
    #[test]
    fn one_queue_per_folder() {
        let dir = scratch();
        let q = Arc::new(Queue::new(&dir));
        let (inside, most) = (Arc::new(AtomicU32::new(0)), Arc::new(AtomicU32::new(0)));
        let folder = dir.join("proj");
        let mut handles = vec![];
        for who in ["task-a", "task-b", "gate"] {
            let (q, inside, most, folder) = (q.clone(), inside.clone(), most.clone(), folder.clone());
            handles.push(std::thread::spawn(move || {
                for _ in 0..3 {
                    let turn = q.folder(&folder);
                    let _held = turn.lock().unwrap();
                    let n = inside.fetch_add(1, Ordering::SeqCst) + 1;
                    most.fetch_max(n, Ordering::SeqCst);
                    std::thread::sleep(Duration::from_millis(15));
                    inside.fetch_sub(1, Ordering::SeqCst);
                    let _ = who;
                }
            }));
        }
        for h in handles {
            h.join().unwrap();
        }
        assert_eq!(most.load(Ordering::SeqCst), 1, "never two checks of one folder at once");
        let other = q.folder(&dir.join("other"));
        let mine = q.folder(&folder);
        let _a = mine.lock().unwrap();
        assert!(other.try_lock().is_ok(), "another folder has its own queue");
        assert!(Arc::ptr_eq(&q.folder(&dir.join("PROJ")), &mine), "a folder is named as Windows names it");
        q.record("pj-1", &entry("t1", "unit", true, 900, 1), 200).unwrap();
        assert_eq!(q.lookup("pj-1", "t1", "unit", "e").map(|e| e.ok), Some(true), "the second request for t1 gets the result");
        assert_eq!(q.lookup("pj-1", "t1", "unit", "other-env"), None, "another outside fingerprint: no result");
        assert_eq!(q.lookup("pj-1", "t2", "unit", "e"), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Lines are appended and the newest wins; past `check_cache_trees` the oldest trees go; a bad line is skipped and
    /// counted; a moved result is never a result.
    #[test]
    fn cache_append_and_compact() {
        let dir = scratch();
        let q = Queue::new(&dir);
        q.record("p", &entry("t1", "unit", false, 10, 1), 3).unwrap();
        q.record("p", &entry("t1", "unit", true, 10, 2), 3).unwrap();
        assert_eq!(q.lookup("p", "t1", "unit", "e").map(|e| e.ok), Some(true), "the newest line wins");
        let mut moved = entry("t1", "unit", false, 10, 3);
        moved.moved = true;
        q.record("p", &moved, 3).unwrap();
        assert_eq!(q.lookup("p", "t1", "unit", "e").map(|e| e.ok), Some(true), "a moved run is no result");
        let file = dir.join(EVIDENCE_DIR).join(CHECKS_DIR).join("p.jsonl");
        let mut f = std::fs::OpenOptions::new().append(true).open(&file).unwrap();
        writeln!(f, "not json").unwrap();
        assert_eq!(q.read("p").1, 1, "a bad line is counted");
        for t in ["t2", "t3", "t4"] {
            q.record("p", &entry(t, "unit", true, 10, 9), 3).unwrap();
        }
        let trees: Vec<String> = q.read("p").0.into_iter().map(|e| e.tree).collect();
        assert!(!trees.contains(&"t1".to_string()) && trees.contains(&"t4".to_string()), "{trees:?}");
        assert_eq!(q.read("p").1, 0, "the rewrite leaves no bad line");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The 90th percentile of the recorded runs (nearest rank), the last `check_p90_runs` of the check only.
    #[test]
    fn p90_from_recorded_runs() {
        assert_eq!(p90(&[]), None);
        assert_eq!(p90(&[5]), Some(5));
        assert_eq!(p90(&[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), Some(9));
        assert_eq!(p90(&[100, 1, 1, 1, 1]), Some(100));
        let dir = scratch();
        let q = Queue::new(&dir);
        for (i, ms) in [50_000, 10, 20, 30].into_iter().enumerate() {
            q.record("p", &entry(&format!("t{i}"), "unit", true, ms, i as u64), 200).unwrap();
        }
        q.record("p", &entry("t9", "lint", true, 7, 9), 200).unwrap();
        assert_eq!(q.p90("p", "unit", 3), Some(30), "the last three runs, not the old slow one");
        assert_eq!(q.p90("p", "unit", 10), Some(50_000));
        assert_eq!(q.p90("p", "lint", 10), Some(7));
        assert_eq!(q.p90("p", "build", 10), None, "never timed");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
