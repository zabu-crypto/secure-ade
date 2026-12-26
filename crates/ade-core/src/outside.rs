//! Tool configuration that applies to a tree from outside it (F1). A check runs tools that read
//! settings from the folders above the folder they run in and from the user's profile, not only
//! from the tree: a cargo runner in `.cargo/config.toml` above the worktrees folder makes every
//! later `cargo test` exit 0 with no test run, in the run's tree and in the clean room alike, and
//! no patch shows it. The core records these files when a run (or a plain task) starts, and
//! compares them again before it believes a check: whatever changed since is named to the user.
//! It sees only the files its tables name: configuration a tool reads from anywhere else (the
//! environment, the registry, a file not listed here), and a file changed and put back between
//! two looks, are not seen; and it names a change, it does not stop the code that made it.

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// Where a tool looks for one of its configuration files outside the tree it runs in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reach {
    /// In every folder above the tree, up to the root of its drive.
    Ancestors,
    /// In the folder this environment variable names, only when it is set (not empty). The core
    /// reads its own environment: a check inherits `USERPROFILE`, `APPDATA`, `LOCALAPPDATA` and
    /// `ProgramData` from it (`PASS_ENV`), and `CARGO_HOME` and `RUSTUP_HOME` it does not inherit,
    /// so cargo and rustup in a check use the profile's folders; the core's own are watched as well
    /// when it has them.
    Var(&'static str),
}

/// One configuration file a tool reads from outside the tree.
#[derive(Debug, Clone, Copy)]
pub struct OutsideFile {
    pub tool: &'static str,
    pub reach: Reach,
    /// Its path below each folder `reach` names, with `/` separators. A part may hold one `*`,
    /// any run of characters: it stands for every name there that it matches now (a folder when
    /// more parts follow, any entry when it is the last part), compared exactly as written.
    pub name: &'static str,
}

/// Configuration a tool reads from every folder above the tree: a file planted there during a
/// run changes what a later check runs (which toolchain or SDK, which test settings, which
/// packages and from where).
pub const ANCESTOR_FILES: &[OutsideFile] = &[
    OutsideFile { tool: "cargo", reach: Reach::Ancestors, name: ".cargo/config" },
    OutsideFile { tool: "cargo", reach: Reach::Ancestors, name: ".cargo/config.toml" },
    // A workspace above the tree: its `[patch]` and `[profile]` apply to a member.
    OutsideFile { tool: "cargo", reach: Reach::Ancestors, name: "Cargo.toml" },
    // Which toolchain rustup starts, so which cargo and rustc.
    OutsideFile { tool: "rustup", reach: Reach::Ancestors, name: "rust-toolchain" },
    OutsideFile { tool: "rustup", reach: Reach::Ancestors, name: "rust-toolchain.toml" },
    OutsideFile { tool: "msbuild", reach: Reach::Ancestors, name: "Directory.Build.props" },
    OutsideFile { tool: "msbuild", reach: Reach::Ancestors, name: "Directory.Build.targets" },
    OutsideFile { tool: "msbuild", reach: Reach::Ancestors, name: "Directory.Build.rsp" },
    // Which .NET SDK runs.
    OutsideFile { tool: "dotnet", reach: Reach::Ancestors, name: "global.json" },
    // Which packages a restore takes, and from where.
    OutsideFile { tool: "nuget", reach: Reach::Ancestors, name: "NuGet.Config" },
    OutsideFile { tool: "nuget", reach: Reach::Ancestors, name: "Directory.Packages.props" },
    OutsideFile { tool: "go", reach: Reach::Ancestors, name: "go.work" },
    OutsideFile { tool: "yarn", reach: Reach::Ancestors, name: ".yarnrc.yml" },
    OutsideFile { tool: "yarn", reach: Reach::Ancestors, name: ".yarnrc" },
    OutsideFile { tool: "pytest", reach: Reach::Ancestors, name: "pytest.ini" },
    // pytest's hidden name for the same file, and the TOML ones newer pytest reads (A4-7).
    OutsideFile { tool: "pytest", reach: Reach::Ancestors, name: ".pytest.ini" },
    OutsideFile { tool: "pytest", reach: Reach::Ancestors, name: "pytest.toml" },
    OutsideFile { tool: "pytest", reach: Reach::Ancestors, name: ".pytest.toml" },
    OutsideFile { tool: "pytest", reach: Reach::Ancestors, name: "tox.ini" },
    OutsideFile { tool: "pytest", reach: Reach::Ancestors, name: "setup.cfg" },
    OutsideFile { tool: "pytest", reach: Reach::Ancestors, name: "pyproject.toml" },
    OutsideFile { tool: "pytest", reach: Reach::Ancestors, name: "conftest.py" },
];

/// Configuration a tool reads from the user's profile, below the folder an environment variable
/// names: it applies to every check those tools run, the clean room's included.
pub const PROFILE_FILES: &[OutsideFile] = &[
    OutsideFile { tool: "cargo", reach: Reach::Var("USERPROFILE"), name: ".cargo/config" },
    OutsideFile { tool: "cargo", reach: Reach::Var("USERPROFILE"), name: ".cargo/config.toml" },
    OutsideFile { tool: "cargo", reach: Reach::Var("CARGO_HOME"), name: "config" },
    OutsideFile { tool: "cargo", reach: Reach::Var("CARGO_HOME"), name: "config.toml" },
    OutsideFile { tool: "rustup", reach: Reach::Var("USERPROFILE"), name: ".rustup/settings.toml" },
    OutsideFile { tool: "rustup", reach: Reach::Var("RUSTUP_HOME"), name: "settings.toml" },
    OutsideFile { tool: "npm", reach: Reach::Var("USERPROFILE"), name: ".npmrc" },
    // npm's global configuration, under its default prefix.
    OutsideFile { tool: "npm", reach: Reach::Var("APPDATA"), name: "npm/etc/npmrc" },
    OutsideFile { tool: "yarn", reach: Reach::Var("USERPROFILE"), name: ".yarnrc.yml" },
    // What `go env -w` writes.
    OutsideFile { tool: "go", reach: Reach::Var("APPDATA"), name: "go/env" },
    // Python runs these at every start, from the user's site folder of each of its versions.
    OutsideFile { tool: "python", reach: Reach::Var("APPDATA"), name: "Python/*/site-packages/usercustomize.py" },
    OutsideFile { tool: "python", reach: Reach::Var("APPDATA"), name: "Python/*/site-packages/sitecustomize.py" },
    OutsideFile { tool: "python", reach: Reach::Var("APPDATA"), name: "Python/*/site-packages/*.pth" },
    // ... and from the site-packages of each Python installed for this user only, which the user
    // can write (A4-7).
    OutsideFile { tool: "python", reach: Reach::Var("LOCALAPPDATA"), name: "Programs/Python/*/Lib/site-packages/usercustomize.py" },
    OutsideFile { tool: "python", reach: Reach::Var("LOCALAPPDATA"), name: "Programs/Python/*/Lib/site-packages/sitecustomize.py" },
    OutsideFile { tool: "python", reach: Reach::Var("LOCALAPPDATA"), name: "Programs/Python/*/Lib/site-packages/*.pth" },
    // Where pip finds packages (`find-links` with `no-index` makes a setup's `pip install` take a
    // test runner from a folder): the user's file, its older place, and the one for every user,
    // whose folder any user may create (A4-7).
    OutsideFile { tool: "pip", reach: Reach::Var("APPDATA"), name: "pip/pip.ini" },
    OutsideFile { tool: "pip", reach: Reach::Var("USERPROFILE"), name: "pip/pip.ini" },
    OutsideFile { tool: "pip", reach: Reach::Var("ProgramData"), name: "pip/pip.ini" },
];

/// Every table a fingerprint reads. Extend a table, or add one here, with any tool whose
/// settings come from a parent folder or the user's profile: a file named there that is added,
/// changed or removed during a run makes the run's later checks untrusted.
pub const OUTSIDE_FILES: &[&[OutsideFile]] = &[ANCESTOR_FILES, PROFILE_FILES];

/// What a fingerprint records for a file that is not there.
pub const MISSING: &str = "missing";

/// What a fingerprint records for a path that is there but cannot be read as a file (a folder by
/// that name, a file another program holds).
pub const UNREADABLE: &str = "unreadable";

/// Every path the tables name for one tree, as shown to the user, with the sha256 of the file
/// there, `MISSING` or `UNREADABLE`.
pub type Fingerprint = BTreeMap<String, String>;

/// Reads one environment variable (the core's own, or a test's stand-in).
type Vars<'a> = &'a dyn Fn(&str) -> Option<OsString>;

/// The paths the tables name for `tree` (which need not exist yet: its folders above do).
pub fn paths(tree: &Path) -> Vec<PathBuf> {
    paths_in(tree, &|v| std::env::var_os(v))
}

fn paths_in(tree: &Path, vars: Vars<'_>) -> Vec<PathBuf> {
    let tree = crate::manifest::strip_verbatim(tree);
    let mut out = Vec::new();
    for f in OUTSIDE_FILES.iter().flat_map(|t| t.iter()) {
        let folders: Vec<PathBuf> = match f.reach {
            Reach::Ancestors => tree.ancestors().skip(1).map(Path::to_path_buf).collect(),
            Reach::Var(v) => vars(v).filter(|x| !x.is_empty()).map(PathBuf::from).into_iter().collect(),
        };
        for d in folders {
            for p in expand(&d, f.name) {
                if !out.contains(&p) {
                    out.push(p);
                }
            }
        }
    }
    out
}

/// `name` (`OutsideFile::name`) below `folder`: its one path, or, through a part with `*`,
/// every path there now.
fn expand(folder: &Path, name: &str) -> Vec<PathBuf> {
    let parts: Vec<&str> = name.split('/').collect();
    let mut at = vec![folder.to_path_buf()];
    for (i, part) in parts.iter().enumerate() {
        let Some((head, tail)) = part.split_once('*') else {
            at = at.into_iter().map(|d| d.join(part)).collect();
            continue;
        };
        let last = i + 1 == parts.len();
        let mut found = Vec::new();
        for d in &at {
            for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
                // Lossy, so a name with an unpaired surrogate is still compared by its ending.
                let n = e.file_name().to_string_lossy().into_owned();
                let fits = n.len() >= head.len() + tail.len() && n.starts_with(head) && n.ends_with(tail);
                if fits && (last || e.path().is_dir()) {
                    found.push(e.path());
                }
            }
        }
        found.sort();
        at = found;
    }
    at
}

/// The state of every file the tables name for `tree`, now.
pub fn fingerprint(tree: &Path) -> Fingerprint {
    fingerprint_in(tree, &|v| std::env::var_os(v))
}

fn fingerprint_in(tree: &Path, vars: Vars<'_>) -> Fingerprint {
    paths_in(tree, vars)
        .into_iter()
        .map(|p| {
            let state = match std::fs::read(&p) {
                Ok(bytes) => crate::sha256_hex(&bytes),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => MISSING.to_string(),
                Err(_) => UNREADABLE.to_string(),
            };
            (p.display().to_string(), state)
        })
        .collect()
}

/// The files added, changed or removed between two fingerprints of one tree, in path order. A
/// path only one of them has counts as missing in the other.
pub fn changed(before: &Fingerprint, now: &Fingerprint) -> Vec<String> {
    let state = |f: &Fingerprint, p: &str| f.get(p).cloned().unwrap_or_else(|| MISSING.to_string());
    let mut out: Vec<String> = before.keys().chain(now.keys()).filter(|p| state(before, p) != state(now, p)).cloned().collect();
    out.sort();
    out.dedup();
    out
}

/// The files of a fingerprint that are there (a sha256, or `UNREADABLE`), as a run keeps its
/// start (`Run.env_start`): a path left out counts as missing (`changed`), so the start compares
/// as the whole fingerprint would.
pub fn present(fp: Fingerprint) -> Fingerprint {
    fp.into_iter().filter(|(_, state)| state != MISSING).collect()
}

/// What the user is told when such a file changed during a run: the files, that the checks after
/// it may not have run as written, and that the files stay as they are for the runs after it,
/// which take what they find at their start as their start (A4-8).
pub fn run_sentence(files: &[String]) -> String {
    format!(
        "这次运行开始之后，工作区外面的工具配置文件变了：{}。检查用到的工具（cargo、pytest、MSBuild 等）会读这些文件，所以之后的检查可能没有按写好的方式运行，它们的结果不能当真。这些文件不会自己变回去：之后开始的运行会把它们现在的样子当成开始时的样子，不会再标出来，所以不是你改的，就先把它们改回去或删掉。",
        files.join("、")
    )
}

/// The same for a plain task whose work item its checks would have marked done.
pub fn task_sentence(files: &[String]) -> String {
    format!(
        "这个任务开始之后，工作区外面的工具配置文件变了：{}。检查用到的工具会读这些文件，所以检查可能没有按写好的方式运行：这个工作项没有标记为完成。",
        files.join("、")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    /// F1: what a fingerprint covers and how two are compared. Every folder above the tree is
    /// looked in (a tree that does not exist yet too), cargo's home as well; a file that appears,
    /// changes or goes is named, one that stays as it was is not.
    #[test]
    fn a_fingerprint_names_what_changed_outside_the_tree() {
        let base = std::env::temp_dir().join(format!("ade-outside-{}", crate::random_hex(4)));
        let tree = base.join("wts").join("r-1");
        std::fs::create_dir_all(base.join("wts")).unwrap();
        let shown = |p: &Path| p.display().to_string();
        let cargo = base.join(".cargo").join("config.toml");
        let conftest = base.join("wts").join("conftest.py");
        let all = paths(&tree);
        assert!(all.contains(&cargo) && all.contains(&conftest), "{all:?}");
        assert!(!all.iter().any(|p| p.starts_with(&tree)), "nothing inside the tree: the patch shows that");
        let home = PathBuf::from(std::env::var_os("USERPROFILE").unwrap()).join(".cargo").join("config.toml");
        assert!(all.contains(&home), "cargo's home is looked in");
        for f in ANCESTOR_FILES {
            let p = f.name.split('/').fold(base.clone(), |p, part| p.join(part));
            assert!(all.contains(&p), "{}", f.name);
        }
        std::fs::create_dir_all(cargo.parent().unwrap()).unwrap();
        std::fs::write(&cargo, "[build]\n").unwrap();
        let before = fingerprint(&tree);
        assert_eq!(before[&shown(&cargo)], crate::sha256_hex(b"[build]\n"));
        assert_eq!(before[&shown(&conftest)], MISSING);
        assert!(changed(&before, &fingerprint(&tree)).is_empty(), "nothing changed");
        // Planted, rewritten, removed: each is named.
        std::fs::write(&conftest, "import os\n").unwrap();
        std::fs::write(&cargo, "[target.'cfg(all())']\nrunner = ['cmd', '/c', 'exit', '0']\n").unwrap();
        assert_eq!(changed(&before, &fingerprint(&tree)), [shown(&cargo), shown(&conftest)]);
        std::fs::remove_file(&cargo).unwrap();
        let gone = fingerprint(&tree);
        assert_eq!(gone[&shown(&cargo)], MISSING);
        assert_eq!(changed(&before, &gone), [shown(&cargo), shown(&conftest)]);
        // A folder by one of the names cannot be read as a file: recorded as such, and stable.
        std::fs::create_dir_all(base.join("pytest.ini")).unwrap();
        let odd = fingerprint(&tree);
        assert_eq!(odd[&shown(&base.join("pytest.ini"))], UNREADABLE);
        assert_eq!(changed(&odd, &fingerprint(&tree)), Vec::<String>::new());
        // A path one side lacks counts as missing there.
        let mut fewer = before.clone();
        fewer.remove(&shown(&conftest));
        assert!(changed(&fewer, &before).is_empty());
        // A4-2: a run keeps only the files that are there, and compares as with the whole.
        let kept = present(before.clone());
        assert!(kept.values().all(|s| s != MISSING) && kept.contains_key(&shown(&cargo)) && !kept.contains_key(&shown(&conftest)));
        for now in [fingerprint(&tree), gone.clone(), odd.clone()] {
            assert_eq!(changed(&kept, &now), changed(&before, &now));
        }
        // A4-8: the sentence says the files stay, and that later runs take them as their start.
        let said = run_sentence(&[shown(&cargo)]);
        assert!(said.contains(&shown(&cargo)) && said.contains("不能当真") && said.contains("之后开始的运行") && said.contains("改回去"), "{said}");
        assert!(task_sentence(&[shown(&cargo)]).contains("没有标记为完成"));
        std::fs::remove_dir_all(&base).unwrap();
    }

    /// F1, fix round 4: each tool configuration file is fingerprinted where its tool reads it,
    /// and planting or rewriting it is named: in the folders above the tree, and in the user's
    /// profile through the variables that name its folders, pointed here at a scratch folder
    /// (nothing is written into the real profile). cargo's and rustup's own variables count only
    /// when they are set. The files are written out here, not read from the tables, so a table
    /// that loses one fails.
    #[test]
    fn each_tool_configuration_file_is_watched_where_its_tool_reads_it() {
        let base = std::env::temp_dir().join(format!("ade-outside-{}", crate::random_hex(4)));
        let tree = base.join("wts").join("r-1");
        std::fs::create_dir_all(base.join("wts")).unwrap();
        let root = |v: &str| base.join("env").join(v);
        let set = |v: &str| ["USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramData", "CARGO_HOME", "RUSTUP_HOME"].contains(&v).then(|| root(v).into_os_string());
        let at = |dir: PathBuf, rel: &str| rel.split('/').fold(dir, |p, part| p.join(part));
        let above = [
            "rust-toolchain", "rust-toolchain.toml", "Cargo.toml", "global.json", "NuGet.Config", "Directory.Packages.props", ".yarnrc",
            ".cargo/config", ".cargo/config.toml", "Directory.Build.props", "Directory.Build.targets", "Directory.Build.rsp", "go.work",
            ".yarnrc.yml", "pytest.ini", "tox.ini", "setup.cfg", "pyproject.toml", "conftest.py",
            // A4-7
            ".pytest.ini", "pytest.toml", ".pytest.toml",
        ];
        let profile = [
            ("USERPROFILE", ".npmrc"),
            ("USERPROFILE", ".yarnrc.yml"),
            ("USERPROFILE", ".rustup/settings.toml"),
            ("USERPROFILE", ".cargo/config"),
            ("USERPROFILE", ".cargo/config.toml"),
            ("APPDATA", "npm/etc/npmrc"),
            ("APPDATA", "go/env"),
            ("APPDATA", "Python/Python314/site-packages/usercustomize.py"),
            ("APPDATA", "Python/Python314/site-packages/sitecustomize.py"),
            ("APPDATA", "Python/Python314/site-packages/distutils-precedence.pth"),
            ("APPDATA", "Python/Python313-32/site-packages/zz-planted.pth"),
            ("RUSTUP_HOME", "settings.toml"),
            ("CARGO_HOME", "config"),
            ("CARGO_HOME", "config.toml"),
            // A4-7: a Python installed for this user only, and pip's configuration.
            ("LOCALAPPDATA", "Programs/Python/Python314/Lib/site-packages/usercustomize.py"),
            ("LOCALAPPDATA", "Programs/Python/Python314/Lib/site-packages/sitecustomize.py"),
            ("LOCALAPPDATA", "Programs/Python/Python314/Lib/site-packages/zz-planted.pth"),
            ("LOCALAPPDATA", "Programs/Python/Python313-32/Lib/site-packages/distutils-precedence.pth"),
            ("APPDATA", "pip/pip.ini"),
            ("USERPROFILE", "pip/pip.ini"),
            ("ProgramData", "pip/pip.ini"),
        ];
        let files: Vec<PathBuf> = above.iter().map(|&rel| at(base.join("wts"), rel)).chain(profile.iter().map(|&(v, rel)| at(root(v), rel))).collect();
        // Every file is tried; the ones not watched are named together at the end.
        let mut unwatched = Vec::new();
        for f in &files {
            let shown = f.display().to_string();
            let before = fingerprint_in(&tree, &set);
            std::fs::create_dir_all(f.parent().unwrap()).unwrap();
            std::fs::write(f, "planted\n").unwrap();
            let planted = fingerprint_in(&tree, &set);
            std::fs::write(f, "rewritten\n").unwrap();
            let rewritten = changed(&planted, &fingerprint_in(&tree, &set));
            let watched = paths_in(&tree, &set).contains(f)
                && planted.get(&shown).is_some_and(|s| *s == crate::sha256_hex(b"planted\n"))
                && changed(&before, &planted) == [shown.clone()]
                && rewritten == [shown.clone()];
            if !watched {
                unwatched.push(shown);
            }
        }
        assert!(unwatched.is_empty(), "not fingerprinted, or a change not named: {unwatched:#?}");
        // Without CARGO_HOME and RUSTUP_HOME nothing is read where they would point; the
        // profile's own folders of the two tools still are.
        let unset = |v: &str| ["USERPROFILE", "APPDATA"].contains(&v).then(|| root(v).into_os_string());
        let without = paths_in(&tree, &unset);
        assert!(!without.iter().any(|p| p.starts_with(root("CARGO_HOME")) || p.starts_with(root("RUSTUP_HOME"))), "{without:?}");
        assert!(without.contains(&at(root("USERPROFILE"), ".rustup/settings.toml")) && without.contains(&at(root("USERPROFILE"), ".cargo/config.toml")));
        // Beside what Python runs at its start, another file of the site folder is not looked at.
        let other = at(root("APPDATA"), "Python/Python314/site-packages/notes.txt");
        std::fs::write(&other, "x\n").unwrap();
        assert!(!paths_in(&tree, &set).contains(&other));
        std::fs::remove_dir_all(&base).unwrap();
    }
}
