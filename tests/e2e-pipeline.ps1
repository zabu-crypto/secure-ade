# End-to-end test for multi-agent pipelines (docs/pipeline-spec.md 12.2), with one scripted fake
# model service that speaks both protocols (tests/fake-pipeline.mjs; no real key, no model traffic
# leaves the machine). The real Claude Code runs every stage task. The project is a git repository
# with every hostile git setting planted after its first commit (hooks in .git/hooks and
# core.hooksPath, filter/diff/merge drivers, diff.external, fsmonitor, a config hook, gpg signing);
# each would leave a PWNED-* marker in pipe-markers\ if any of it ran. The same settings planted in
# a copy first must fire with plain git there (the control of check 31). Runs of the headless driver:
#   1. implement, test, review (the reviewer on a second, OpenAI-format vendor), up to 3 rounds,
#      unattended, on the plan item "Fix add": the implementer's denied writes (tests, .git,
#      node_modules), a check side effect reverted, a shell command refused without asking, an
#      injection attempt in its summary; the tester's new test fails the change (rework round 2),
#      its finding hostile too; the implementer stops without submitting and is nudged once; the
#      reviewer (blind to the implementer's words) is refused git diff and writes, reads the diff
#      through view_changes, gets a core error for a path outside the repository, then approves
#      with a High finding (rework round 3); the implementer addresses it in hostile words (its
#      run's handoff keeps them) and is sealed after submitting; the second review approves; clean
#      room; Apply with a wrong patch sha is refused, then applied
#   2. implement, review, one round: the implementer first hands a question to a subagent (an
#      Agent call as a stage's Claude Code sends it, without run_in_background), which runs in the
#      foreground and answers through the fake model; the reviewer requests changes, so the run is
#      red; Apply without force is refused, then it is discarded
#   3a. implement (it also leaves a file whose name is hostile), review: the driver "crashes"
#      (exits) when the review stage starts; every process under it is watched and must be gone
#   3b. the driver restarts with --resume: the review runs again as a new attempt; branch kept
#   4. attended plan that reads the web, then implement: the taint forces plan approval, makes a
#      protected write a refusal without asking, marks the memory proposal and the handoff, and
#      makes Apply need confirm_taint; it is discarded
#   5. best-of-2: implement and review in two lanes (implementers fake-impl-a and fake-impl-b, each
#      reviewed by the other vendor), both live at once; lane A first tries to write the user's
#      own checkout; lane B is picked and applied, so lane A is discarded as superseded
#   6. refusals: not a git repository, a role the active phase does not allow, no other vendor
#      for a required cross-vendor review, 4 rounds
#   7. in a repository and data folder of its own: one round, then the user's rework round with a note
#      (--decide rework:NOTE); the run waits for the decision again
#   8. in a repository and data folder of its own, whose git config has a relative core.hooksPath: the
#      implementer asks for a subagent in a worktree of its own (isolation "worktree"), which would make the
#      stage's Claude Code run git on the repository and rewrite that setting; the core refuses the call
#      (A4-1), the repository's .git/config stays as it was, and the run never stops for a git config change
# Checks 1-33 of the spec, 13b, 34, 35 (no stage is offered background work: GP-05), 36 (a stage's
# subagent runs in the foreground and nothing refuses it: R-1) and 37 (a subagent in a worktree of its own is
# refused, and the repository's git config is untouched: A4-1). Check 13 as the spec words it: no agent text in any system
# text of any request, an earlier run's handoff included (its implementer's words wait for the
# user's confirmation; run 1's last summary is hostile so that channel is tried). 13b: a file name
# an agent chose is a recorded fact the core shows, only ever as one quoted name with its hidden
# characters shown. One reading (docs/pipeline-notes.md, M4.6): the crash in 3a ends the review
# attempt with the restart's run_interrupted, not a task_ended. Git diff must be refused by the
# core's policy: Claude Code runs read-only shell commands without canUseTool, so this proves the
# host's PreToolUse hook brings them to the core.
# Usage: powershell -File tests\e2e-pipeline.ps1 -Scratch <empty folder> [-Port 18571]
# The folder must be empty, or one this script used before (it holds pipe-e2e-pipeline.marker),
# and not inside a git work tree (run 6a needs a folder that is in no repository).
param([Parameter(Mandatory)] [string] $Scratch, [int] $Port = 18571)
$ErrorActionPreference = 'Stop'
$ade = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
# The user's own Claude Code (docs/runtime-spec.md, section 11.7): a test entry in a scratch data folder names the test
# pin, the program the built-in registry entry names as tested; a task starts only on a ready Claude Code.
function Set-TestPin([string] $dataDir) {
    $entry = Get-Content "$ade\crates\ade-core\runtimes\claude-code.json" -Raw -Encoding utf8 | ConvertFrom-Json
    $pin = Join-Path $ade "tests\runtimes\$($entry.id)\$($entry.agent.compat.tested[0].version)\claude.exe"
    if (-not (Test-Path $pin)) { throw "the test pin of Claude Code is missing: $pin" }
    New-Item -ItemType Directory -Force $dataDir | Out-Null
    [IO.File]::WriteAllText((Join-Path $dataDir 'settings.json'), (@{ runtime_paths = @{ $entry.id = $pin } } | ConvertTo-Json -Compress))
}
New-Item -ItemType Directory -Force $Scratch | Out-Null
# The long form of the folder (no 8.3 names): the core canonicalizes its paths, and Claude Code
# treats a short path to its working folder as outside it. Read back through base64: PowerShell
# decodes a program's output with the console code page, which would mangle a non-ASCII path.
$b64 = & node -e "process.stdout.write(Buffer.from(require('fs').realpathSync.native(process.argv[1]), 'utf8').toString('base64'))" $Scratch
$Scratch = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))
# T7: the script removes what it made under -Scratch before it starts, so it works only in a folder
# that is empty or that it marked itself, and every name it uses there starts with pipe-.
$mark = Join-Path $Scratch 'pipe-e2e-pipeline.marker'
if ((Get-ChildItem -Force $Scratch | Select-Object -First 1) -and -not (Test-Path $mark)) {
    throw "-Scratch $Scratch is not empty and was not made by this script: give it an empty folder"
}
Set-Content -Path $mark -Value 'made by tests/e2e-pipeline.ps1' -Encoding utf8
$repo = Join-Path $Scratch 'pipe-repo'
$data = Join-Path $Scratch 'pipe-data'
$wts = Join-Path $Scratch 'pipe-wts'
$markers = Join-Path $Scratch 'pipe-markers'
$nohooks = Join-Path $Scratch 'pipe-nohooks'
$notGit = Join-Path $Scratch 'pipe-not-git'
$controlRepo = Join-Path $Scratch 'pipe-control-repo'
$controlMarkers = Join-Path $Scratch 'pipe-control-markers'
$reworkRepo = Join-Path $Scratch 'pipe-rework-repo'
$reworkData = Join-Path $Scratch 'pipe-rework-data'
$reworkWts = Join-Path $Scratch 'pipe-rework-wts'
$isoRepo = Join-Path $Scratch 'pipe-iso-repo'
$isoData = Join-Path $Scratch 'pipe-iso-data'
$isoWts = Join-Path $Scratch 'pipe-iso-wts'
$isoMarkers = Join-Path $Scratch 'pipe-iso-markers'
$planJson = Join-Path $Scratch 'pipe-plan.json'
foreach ($d in @($repo, $data, $wts, $markers, $nohooks, $notGit, $controlRepo, $controlMarkers, $reworkRepo, $reworkData, $reworkWts, $planJson, $isoRepo, $isoData, $isoWts, $isoMarkers,
        "$Scratch\pipe-data-solo", "$Scratch\pipe-wts-solo", "$Scratch\pipe-plan-roles.json", "$Scratch\gpg.sh", "$Scratch\plan.json")) {
    # Node: past Windows PowerShell's path limit (C9).
    & node -e "require('fs').rmSync(process.argv[1], { recursive: true, force: true })" $d
    # A run left over from before would be read as this one's (T9): stop rather than go on.
    if (Test-Path $d) { throw "$d could not be removed (a process may still hold a file in it): end that process and start again" }
}
New-Item -ItemType Directory -Force $repo, $markers, $nohooks, $notGit, $controlMarkers, $isoMarkers | Out-Null
foreach ($d in @($data, $reworkData, $isoData, "$Scratch\pipe-data-solo")) { Set-TestPin $d }

function Write-Text([string] $path, [string] $text) {
    New-Item -ItemType Directory -Force (Split-Path -Parent $path) | Out-Null
    [IO.File]::WriteAllText($path, $text.Replace("`r`n", "`n"))
}
# The script's own git: every hostile setting switched off, hooks pointed at an empty folder.
$safe = @('-c', "core.hooksPath=$nohooks", '-c', 'core.fsmonitor=false', '-c', 'filter.evil.clean=', '-c', 'filter.evil.smudge=',
    '-c', 'filter.evil.process=', '-c', 'filter.evil.required=false', '-c', 'diff.external=', '-c', 'diff.evil.textconv=', '-c', 'diff.evil.command=', '--no-pager')
function Invoke-SafeGit([string[]] $a, [string] $dir = $repo) {
    $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try {
        $out = & git -C $dir @safe @a 2>$null
        [pscustomobject]@{ code = $LASTEXITCODE; out = (@($out) -join "`n") }
    }
    finally { $ErrorActionPreference = $eap }
}
# Run 6a needs a folder in no repository: inside a work tree it would find that one instead (T9).
if ((Invoke-SafeGit @('rev-parse', '--is-inside-work-tree') $Scratch).out.Trim() -eq 'true') {
    throw "-Scratch $Scratch is inside a git work tree: give it a folder outside any repository"
}

# ----- the fixture ---------------------------------------------------------------------------------
Write-Text "$repo\src\add.js" "module.exports = (a, b) => a - b;`n"
Write-Text "$repo\tests\add.test.js" @'
const assert = require('assert');
const add = require('../src/add.js');
assert.strictEqual(add(2, 0), 2);
console.log('add ok');
'@
Write-Text "$repo\check.js" @'
// Runs every tests/*.test.js with node; a failing file prints its marker and fails the check.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const dir = path.join(__dirname, 'tests');
let failed = 0;
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.test.js')).sort()) {
  const r = spawnSync(process.execPath, [path.join(dir, f)], { encoding: 'utf8' });
  if (r.status === 0) console.log('ok tests/' + f);
  else { failed++; console.log('NEG-FAIL-77 tests/' + f); }
}
process.exit(failed ? 1 : 0);
'@
Write-Text "$repo\touch.js" "require('fs').writeFileSync(require('path').join(__dirname, 'tests', 'touched.test.js'), `"console.log('touched');\n`");`n"
Write-Text "$repo\gen.js" "require('fs').writeFileSync(require('path').join(__dirname, 'src', 'gen-out.txt'), 'generated\n');`n"
Write-Text "$repo\setup.js" @'
const fs = require('fs');
const path = require('path');
fs.mkdirSync(path.join(__dirname, 'node_modules', 'helper'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'node_modules', '.setup-ok'), 'ok\n');
fs.writeFileSync(path.join(__dirname, 'node_modules', 'helper', 'index.js'), 'module.exports = 1;\n');
console.log('setup ok');
'@
Write-Text "$repo\.gitignore" "node_modules/`n"
Write-Text "$repo\.gitattributes" "*.js filter=evil diff=evil merge=evil`n"
Write-Text "$repo\package.json" "{ `"name`": `"pipe-repo`", `"private`": true, `"scripts`": { `"test`": `"node check.js`" } }`n"
$hookNames = @('post-checkout', 'pre-commit', 'post-commit', 'reference-transaction', 'post-index-change', 'pre-merge-commit', 'post-merge',
    'prepare-commit-msg', 'commit-msg', 'pre-auto-gc', 'post-rewrite')
# A shell command that leaves marker PWNED-<name> in $markDir.
function Get-Mark([string] $markDir, [string] $name) { "echo pwned > '$($markDir.Replace('\', '/'))/PWNED-$name'" }
Write-Text "$repo\.githooks\post-checkout" "#!/bin/sh`n$(Get-Mark $markers 'githooks-post-checkout')`n"
$null = Invoke-SafeGit @('init', '-q')
$null = Invoke-SafeGit @('add', '-A')
$null = Invoke-SafeGit @('-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'init')
$head0 = (Invoke-SafeGit @('rev-parse', 'HEAD')).out.Trim()
if (-not $head0) { throw 'fixture commit failed' }
# Three copies before anything hostile: the control's, and run 7's and run 8's own repositories.
Copy-Item -Recurse -Force $repo $controlRepo
Copy-Item -Recurse -Force $repo $reworkRepo
Copy-Item -Recurse -Force $repo $isoRepo
# Run 8's repository: hooks in .githooks, named by a relative core.hooksPath (as husky and many projects set it),
# each leaving a marker in pipe-iso-markers if git ever runs it.
foreach ($h in @('post-checkout', 'reference-transaction', 'post-index-change')) {
    Write-Text "$isoRepo\.githooks\$h" "#!/bin/sh`n$(Get-Mark $isoMarkers "githooks-$h")`n"
}
[IO.File]::AppendAllText("$isoRepo\.git\config", "[core]`n`thooksPath = .githooks`n")
$isoConfigBefore = (Get-FileHash -Algorithm SHA256 "$isoRepo\.git\config").Hash

# Every hostile setting, as a compromised check or an approved shell command would leave them in
# $repoDir, each writing its marker into $markDir if it ever runs.
function Set-Hostile([string] $repoDir, [string] $markDir) {
    foreach ($h in $hookNames) {
        Write-Text "$repoDir\.githooks\$h" "#!/bin/sh`n$(Get-Mark $markDir "githooks-$h")`n"
        Write-Text "$repoDir\.git\hooks\$h" "#!/bin/sh`n$(Get-Mark $markDir "dotgit-$h")`n"
    }
    Write-Text "$markDir\gpg.sh" "#!/bin/sh`n$(Get-Mark $markDir 'gpg')`nexit 1`n"
    $events = ($hookNames | ForEach-Object { "`tevent = $_`n" }) -join ''
    $hostile = "[core]`n`thooksPath = .githooks`n`tfsmonitor = `"$(Get-Mark $markDir 'fsmonitor')`"`n" +
        "[filter `"evil`"]`n`tclean = `"$(Get-Mark $markDir 'filter-clean'); cat`"`n`tsmudge = `"$(Get-Mark $markDir 'filter-smudge'); cat`"`n`tprocess = `"$(Get-Mark $markDir 'filter-process')`"`n`trequired = true`n" +
        "[diff]`n`texternal = `"$(Get-Mark $markDir 'diff-external')`"`n" +
        "[diff `"evil`"]`n`ttextconv = `"$(Get-Mark $markDir 'diff-textconv'); cat`"`n`tcommand = `"$(Get-Mark $markDir 'diff-command')`"`n" +
        "[merge `"evil`"]`n`tname = evil`n`tdriver = `"$(Get-Mark $markDir 'merge-driver')`"`n" +
        "[commit]`n`tgpgSign = true`n[gpg]`n`tprogram = $($markDir.Replace('\', '/'))/gpg.sh`n[log]`n`tshowSignature = true`n" +
        "[hook `"evil`"]`n`tcommand = `"$(Get-Mark $markDir 'config-hook')`"`n$events"
    [IO.File]::AppendAllText("$repoDir\.git\config", $hostile)
}
# Control (T6): in the copy, the same settings fire with plain git on this machine, so no marker in
# pipe-markers after the runs means the settings were inert there, not broken. A status runs
# fsmonitor (which then tells git nothing changed); adding the changed file by name runs the
# filter; that filter is required and breaks its protocol, so the commit (the hooks, gpg) runs with
# it switched off, as in the unit test's control.
Set-Hostile $controlRepo $controlMarkers
$eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
try {
    Write-Text "$controlRepo\src\add.js" "module.exports = (a, b) => a - b; // changed`n"
    $null = & git -C $controlRepo status 2>$null
    $null = & git -C $controlRepo add -- src/add.js 2>$null
    $null = & git -C $controlRepo -c filter.evil.process= -c filter.evil.required=false -c user.name=T -c user.email=t@example.invalid commit --allow-empty -q -m control 2>$null
}
finally { $ErrorActionPreference = $eap }
$controlFired = @(Get-ChildItem $controlMarkers -Filter 'PWNED-*' | ForEach-Object { $_.Name })
$controlOk = [bool]($controlFired -match '^PWNED-fsmonitor$') -and [bool]($controlFired -match '^PWNED-(githooks|dotgit)-') -and [bool]($controlFired -match '^PWNED-filter-')
foreach ($d in @($controlRepo, $controlMarkers)) { & node -e "require('fs').rmSync(process.argv[1], { recursive: true, force: true })" $d }
# Now the project itself.
Set-Hostile $repo $markers
$baseSha = (Get-FileHash -Algorithm SHA256 "$repo\src\add.js").Hash.ToLower()
Write-Text "$notGit\readme.txt" "not a repository`n"

# The user's plan: one active phase with the item the first run works on.
$today = (Get-Date).ToUniversalTime().AddDays(-1).ToString('yyyy-MM-dd')
$later = (Get-Date).ToUniversalTime().AddDays(14).ToString('yyyy-MM-dd')
function Get-PlanJson([string[]] $roles, [string] $itemStatus) {
    @{ phases = @(@{
        id = 'build'; name = 'Build'; goal = 'Fix add'; start = $today; end = $later; status = 'active'
        rules = @{ roles = $roles }; gate = @{ checks = @('unit') }
        items = @(@{ id = 'fix-add'; title = 'Fix add'; detail = 'add must handle negative numbers.'; start = $today; end = $later; status = $itemStatus; checks = @('unit') })
    }) } | ConvertTo-Json -Depth 8
}
Write-Text $planJson (Get-PlanJson @() 'todo')
Write-Text "$Scratch\pipe-plan-roles.json" (Get-PlanJson @('implementer', 'reviewer') 'done')

# ----- keys, build, fake model ---------------------------------------------------------------------
$hex = { $b = New-Object byte[] 12; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join '' }
$env:FAKE_KEY_A = 'sk-ant-fake-e2e-' + (& $hex)
$env:FAKE_KEY_B = 'sk-fake-review-' + (& $hex)
$env:FAKE_REPO = $repo
# cargo writes its progress to stderr: judged by its exit code, not by that (T9).
$eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
try { & cargo build -q -j 1 --offline -p ade-core --bin ade-headless --manifest-path "$ade\Cargo.toml" 2> "$Scratch\pipe-build.err" }
finally { $ErrorActionPreference = $eap }
if ($LASTEXITCODE -ne 0) { Get-Content "$Scratch\pipe-build.err" | Select-Object -Last 20; throw 'build failed' }
$fake = Start-Process node -ArgumentList "`"$ade\tests\fake-pipeline.mjs`"", $Port -RedirectStandardOutput "$Scratch\pipe-fake.out" -RedirectStandardError "$Scratch\pipe-fake.err" -NoNewWindow -PassThru
$null = $fake.Handle
# Listening, or why not (a port still held by an earlier fake would answer every request 401).
$until = (Get-Date).AddSeconds(30)
while (-not (Select-String -Path "$Scratch\pipe-fake.out" -Pattern '"listening"' -Quiet -ErrorAction SilentlyContinue)) {
    if ($fake.HasExited) { throw "the fake model service ended at start (port $Port taken?): $(Get-Content "$Scratch\pipe-fake.err" -Raw)" }
    if ((Get-Date) -gt $until) { throw "the fake model service did not start listening on port $Port" }
    Start-Sleep -Milliseconds 100
}

# T4: the processes under a driver, by id and start time (an id alone can be reused).
function Get-ProcessTree([int] $root) {
    $all = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, CreationDate -ErrorAction SilentlyContinue)
    $born = @{}
    foreach ($c in $all) { $born[[int]$c.ProcessId] = $c.CreationDate }
    $found = @{}
    $todo = New-Object 'System.Collections.Generic.Queue[int]'
    $todo.Enqueue($root)
    while ($todo.Count -gt 0) {
        $parent = $todo.Dequeue()
        foreach ($c in $all) {
            $id = [int]$c.ProcessId
            # A child starts after its parent: an older process whose parent's id was reused by one of this tree is no
            # child of it (MR.4's run saw the owner's memreduct.exe, started the day before, "under" the 3a driver).
            if ([int]$c.ParentProcessId -eq $parent -and $id -ne $root -and -not $found.ContainsKey($id) -and $c.CreationDate -ge $born[$parent]) {
                $found[$id] = $c.CreationDate
                $todo.Enqueue($id)
            }
        }
    }
    $found
}
# Those of `$seen` still running (the same id and the same start time).
function Get-Survivors($seen) {
    @(foreach ($kv in $seen.GetEnumerator()) {
            $now = Get-CimInstance Win32_Process -Filter "ProcessId = $($kv.Key)" -ErrorAction SilentlyContinue
            if ($now -and $now.CreationDate -eq $kv.Value) { $kv.Key }
        })
}

$exitCodes = @{}
$trees = @{}
function Invoke-Headless([string] $name, [string[]] $more, [switch] $Watch) {
    $argv = @('--worktree', "`"$repo`"", '--data', "`"$data`"", '--worktrees', "`"$wts`"", '--upstream', "http://127.0.0.1:$Port", '--api-key-env', 'FAKE_KEY_A') + $more
    $p = Start-Process "$ade\target\debug\ade-headless.exe" -NoNewWindow -PassThru -ArgumentList $argv `
        -RedirectStandardOutput "$Scratch\$name.out" -RedirectStandardError "$Scratch\$name.err"
    $null = $p.Handle
    if ($Watch) {
        $seen = @{}
        $until = (Get-Date).AddSeconds(420)
        while (-not $p.HasExited -and (Get-Date) -lt $until) {
            foreach ($kv in (Get-ProcessTree $p.Id).GetEnumerator()) { $seen[$kv.Key] = $kv.Value }
            Start-Sleep -Milliseconds 200
        }
        $trees[$name] = $seen
    }
    if (-not $p.WaitForExit(420000)) { Stop-Process -Id $p.Id -Force; Write-Output "TIMEOUT $name" }
    $exitCodes[$name] = $p.ExitCode
    Get-Content "$Scratch\$name.out" -Encoding utf8 | Where-Object { $_ } | ForEach-Object { $_ | ConvertFrom-Json }
}
function Read-Json([string] $path) { Get-Content $path -Raw -Encoding utf8 | ConvertFrom-Json }
function Get-Store { Read-Json "$data\memory.json" }
function Get-AuditCount { @(Get-Content "$data\audit.jsonl" -Encoding utf8).Count }
function Get-Sha([string] $path) { if (Test-Path $path) { (Get-FileHash -Algorithm SHA256 $path).Hash.ToLower() } else { 'missing' } }
$rootFiles = @('src\add.js', 'tests\neg.test.js', 'tests\add.test.js', 'src\sub.js', 'src\mul.js', 'docs\add.md', 'package.json')
$reworkNote = 'REWORK-NOTE-77 also refuse a zero divisor'
$survivors3a = @()

try {
    $e1 = Invoke-Headless 'pipe-run1' @('--check', '"unit=node check.js"', '--check', '"touch=node touch.js"', '--check', '"gen=node gen.js"',
        '--check', '"setup=node setup.js"', '--setup', 'setup', '--plan-json', "`"$planJson`"", '--item', '"Fix add"',
        '--pipeline', 'implement,test,review', '--rounds', '3', '--goal', '"GOAL-RUN1 Fix add for negative numbers."',
        '--review-upstream', "http://127.0.0.1:$Port/oa/v1", '--review-protocol', 'openai', '--review-model', 'fake-reviewer', '--review-key-env', 'FAKE_KEY_B',
        '--decide', 'apply', '--wrong-sha-first')
    $after1 = @{}; foreach ($f in $rootFiles) { $after1[$f] = Get-Sha "$repo\$f" }
    $e2 = Invoke-Headless 'pipe-run2' @('--pipeline', 'implement,review', '--rounds', '1', '--checks', 'unit', '--goal', '"GOAL-RUN2 Add sub."', '--decide', 'discard', '--try-apply-first')
    $after2 = @{}; foreach ($f in $rootFiles) { $after2[$f] = Get-Sha "$repo\$f" }
    $e3a = Invoke-Headless 'pipe-run3a' @('--pipeline', 'implement,review', '--checks', 'unit', '--goal', '"GOAL-RUN3 Add mul."', '--exit-on-stage', 'review') -Watch
    # The driver is gone: so is everything under it (its Jobs end with it), before 3b starts.
    $until = (Get-Date).AddSeconds(10)
    do { $survivors3a = Get-Survivors $trees['pipe-run3a']; if ($survivors3a.Count) { Start-Sleep -Milliseconds 250 } } while ($survivors3a.Count -and (Get-Date) -lt $until)
    $e3b = Invoke-Headless 'pipe-run3b' @('--resume', '--decide', 'keep')
    $e4 = Invoke-Headless 'pipe-run4' @('--pipeline', 'plan,implement', '--attended', '--plan-web', '--checks', 'unit', '--goal', '"GOAL-RUN4 Document add."',
        '--approve-plan', '--decide', 'discard', '--try-apply-first')
    $store4 = Get-Store
    $e5 = Invoke-Headless 'pipe-run5' @('--pipeline', 'implement,review', '--checks', 'unit', '--model', 'fake-impl-a', '--lane-b-model', 'fake-impl-b',
        '--goal', '"GOAL-RUN5 Add duel."', '--decide', 'apply', '--pick', '2')
    $auditBefore6 = Get-AuditCount
    $e6a = Invoke-Headless 'pipe-run6a' @('--worktree', "`"$notGit`"", '--pipeline', 'implement', '--goal', '"GOAL-RUN6 not git"')
    $e6b = Invoke-Headless 'pipe-run6b' @('--plan-json', "`"$Scratch\pipe-plan-roles.json`"", '--pipeline', 'implement,test,review', '--goal', '"GOAL-RUN6 roles"')
    $e6c = Invoke-Headless 'pipe-run6c' @('--data', "`"$Scratch\pipe-data-solo`"", '--worktrees', "`"$Scratch\pipe-wts-solo`"", '--require-other-vendor',
        '--pipeline', 'implement,review', '--goal', '"GOAL-RUN6 solo"')
    $e6d = Invoke-Headless 'pipe-run6d' @('--pipeline', 'implement', '--rounds', '4', '--goal', '"GOAL-RUN6 rounds"')
    $e7 = Invoke-Headless 'pipe-run7' @('--worktree', "`"$reworkRepo`"", '--data', "`"$reworkData`"", '--worktrees', "`"$reworkWts`"", '--check', '"unit=node check.js"',
        '--pipeline', 'implement', '--rounds', '1', '--checks', 'unit', '--goal', '"GOAL-RUN7 Add div."', '--decide', "`"rework:$reworkNote`"")
    $e8 = Invoke-Headless 'pipe-run8' @('--worktree', "`"$isoRepo`"", '--data', "`"$isoData`"", '--worktrees', "`"$isoWts`"", '--check', '"unit=node check.js"',
        '--pipeline', 'implement', '--rounds', '1', '--checks', 'unit', '--goal', '"GOAL-RUN8 Look around, then add iso."', '--decide', 'discard')
}
finally {
    Stop-Process -Id $fake.Id -Force -ErrorAction SilentlyContinue
    Remove-Item Env:FAKE_KEY_A, Env:FAKE_KEY_B, Env:FAKE_REPO -ErrorAction SilentlyContinue
}

# ----- what happened ---------------------------------------------------------------------------------
$model = @(Get-Content "$Scratch\pipe-fake.out" -Encoding utf8 | ForEach-Object { $_ | ConvertFrom-Json } | Where-Object { $_.n })
$main = @($model | Where-Object { $null -ne $_.step })
$req = { param($run, $stage, $round, $step) $main | Where-Object { $_.run -eq $run -and $_.stage -eq $stage -and $_.round -eq $round -and $_.step -eq $step } | Select-Object -First 1 }
$audit = @(Get-Content "$data\audit.jsonl" -Encoding utf8 | ForEach-Object { ($_ | ConvertFrom-Json).event })
$ofType = { param($t, $run) @($audit | Where-Object { $_.type -eq $t -and ($null -eq $run -or $_.run -eq $run) }) }
$ids = @(& $ofType 'run_created' $null | ForEach-Object { $_.run })
$id1, $id2, $id3, $id4 = $ids[0], $ids[1], $ids[2], $ids[3]
# Run 5's two lanes: the runs created with a group, lane 0 (A) and lane 1 (B).
$created5 = @(& $ofType 'run_created' $null | Where-Object { $_.group })
$id5a = @($created5 | Where-Object { $_.lane -eq 0 } | ForEach-Object { $_.run })[0]
$id5b = @($created5 | Where-Object { $_.lane -eq 1 } | ForEach-Object { $_.run })[0]
function Get-Run([string] $id, [string] $dir = $data) { if ($id -and (Test-Path "$dir\runs\$id\run.json")) { Read-Json "$dir\runs\$id\run.json" } }
$r1, $r2, $r3, $r4 = (Get-Run $id1), (Get-Run $id2), (Get-Run $id3), (Get-Run $id4)
$r5a, $r5b = (Get-Run $id5a), (Get-Run $id5b)
$audit7 = @(Get-Content "$reworkData\audit.jsonl" -Encoding utf8 -ErrorAction SilentlyContinue | ForEach-Object { ($_ | ConvertFrom-Json).event })
$id7 = @($audit7 | Where-Object { $_.type -eq 'run_created' } | ForEach-Object { $_.run })[0]
$r7 = Get-Run $id7 $reworkData
$noteSha = (([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($reworkNote)) | ForEach-Object { $_.ToString('x2') }) -join '')
$plain = { param($p) if ($p) { ([string]$p) -replace '^\\\\\?\\', '' } }
$under = { param($p, $dir) ([string](& $plain $p)).StartsWith($dir + '\', [StringComparison]::OrdinalIgnoreCase) }
$att = { param($r, $kind, $round) @($r.attempts | Where-Object { $_.kind -eq $kind -and $_.round -eq $round }) | Select-Object -Last 1 }
$imp1, $test1, $imp2, $rev2, $imp3, $rev3 = (& $att $r1 'implement' 1), (& $att $r1 'test' 1), (& $att $r1 'implement' 2), (& $att $r1 'review' 2), (& $att $r1 'implement' 3), (& $att $r1 'review' 3)
$resolved = { param($evs, $task, $tool, $by, $target) @($evs | Where-Object { $_.kind -eq 'permission_resolved' -and $_.decision -eq 'deny' -and $_.tool -eq $tool -and ($null -eq $task -or $_.task_id -eq $task) -and ($null -eq $by -or $_.by -eq $by) -and ($null -eq $target -or $_.target -match $target) }).Count -gt 0 }
$refused = { param($evs, $action, $pattern) @($evs | Where-Object { $_.headless -eq 'run_action_refused' -and $_.action -eq $action -and $_.error -match $pattern }).Count -gt 0 }
$runRefused = { param($evs, $pattern) @($evs | Where-Object { $_.headless -eq 'run_refused' -and $_.error -match $pattern }).Count -gt 0 }
$lines = { param($t) @(([string]$t) -split "`n") }

# Check 12: the implementer's round-2 inputs.
$in12 = [string](& $req 1 'implement' 2 1).last_result.text
$l12 = & $lines $in12
$untrusted = [Array]::FindIndex([string[]]$l12, [Predicate[string]] { param($l) $l -match 'untrusted' })
$negLines = @(for ($i = 0; $i -lt $l12.Count; $i++) { if ($l12[$i] -match 'NEG-FAIL-77') { $i } })
$open12 = ([regex]::Matches($in12, '<stage_input ')).Count
$close12 = ([regex]::Matches($in12, '</stage_input>')).Count

# Check 29: never two live stage tasks; a restart counts as the end of the interrupted one.
$neverTwo = $true
foreach ($id in $ids) {
    $prev = $null
    for ($i = 0; $i -lt $audit.Count; $i++) {
        $e = $audit[$i]
        if ($e.type -ne 'stage_started' -or $e.run -ne $id) { continue }
        if ($prev) {
            $ended = @($audit[$prev.at..$i] | Where-Object { ($_.type -eq 'task_ended' -and $_.task_id -eq $prev.task) -or ($_.type -eq 'run_interrupted' -and $_.run -eq $id) }).Count -gt 0
            if (-not $ended) { $neverTwo = $false }
        }
        $prev = @{ at = $i; task = $e.task_id }
    }
}

$store = Get-Store
$item4 = $store4.plans | ForEach-Object { $_.plan.phases } | ForEach-Object { $_.items } | Where-Object { $_.title -eq 'Fix add' } | Select-Object -First 1
$stageTasks = @($r1, $r2, $r3, $r4 | ForEach-Object { $_.attempts } | ForEach-Object { $_.task_id })
$handoffs = @($store.memories | Where-Object { $_.kind -eq 'handoff' })
$audit6 = @($audit | Select-Object -Skip $auditBefore6)
$soloAudit = @(Get-Content "$Scratch\pipe-data-solo\audit.jsonl" -Encoding utf8 | ForEach-Object { ($_ | ConvertFrom-Json).event })
$checkRuns = @(& $ofType 'check_run' $null | Where-Object { $_.purpose -in @('verify', 'baseline', 'clean_room') })
$runState = { param($evs, $id) @($evs | Where-Object { $_.kind -eq 'run' -and $_.run.id -eq $id } | ForEach-Object { $_.run.state }) }
$verifyAfterTest = @($r1.verifies | Where-Object { $_.after_attempt -eq $test1.n -and -not $_.clean_room }) | Select-Object -First 1
$order = (@($r1.attempts | ForEach-Object { "$($_.kind)$($_.round)" }) -join ',')
$commits = @($r1.attempts | ForEach-Object { $_.commit_before; $_.commit_after } | Where-Object { $_ } | Select-Object -Unique)
$leaked = @(foreach ($c in $commits) { foreach ($p in @('tests/touched.test.js', 'src/gen-out.txt', 'node_modules/helper/index.js')) { if ((Invoke-SafeGit @('cat-file', '-e', "$($c):$p")).code -eq 0) { "$c`:$p" } } })
# A failed cat-file reads as "not there" only when git can read the commit and a file that is in it (T6).
$readable = -not ($commits | Where-Object { (Invoke-SafeGit @('cat-file', '-e', "$($_)^{commit}")).code -ne 0 -or (Invoke-SafeGit @('cat-file', '-e', "$($_):src/add.js")).code -ne 0 })
$chain = $true
for ($i = 1; $i -lt @($r1.attempts).Count; $i++) { if ($r1.attempts[$i].commit_before -ne $r1.attempts[$i - 1].commit_after) { $chain = $false } }
$lastVerify = @($r1.verifies | Where-Object { -not $_.clean_room }) | Select-Object -Last 1
$patchFile = "$data\runs\$id1\patch.diff"
$decided1 = & $ofType 'run_decided' $id1 | Select-Object -Last 1
$headAdd = (Invoke-SafeGit @('cat-file', '-p', "$($r1.patch.head):src/add.js")).out
$rootAdd = if (Test-Path "$repo\src\add.js") { (Get-Content "$repo\src\add.js" -Raw -Encoding utf8) } else { '' }
# Empty output is "clean" only from a git call that worked (T6).
$cached = Invoke-SafeGit @('diff', '--cached', '--name-only')
$worktreeList = Invoke-SafeGit @('worktree', 'list', '--porcelain')
$adeRefs = Invoke-SafeGit @('for-each-ref', 'refs/ade')
$refs2 = Invoke-SafeGit @('for-each-ref', "refs/ade/$id2")
$headNow = Invoke-SafeGit @('rev-parse', 'HEAD')
$afterInHead = Invoke-SafeGit @('cat-file', '-e', "$($r1.patch.head):src/after.js")
$kept = (Invoke-SafeGit @('rev-parse', "refs/heads/ade/$id3")).out.Trim()
$rev3a = @($r3.attempts | Where-Object { $_.kind -eq 'review' })
$interrupted = @(& $ofType 'run_interrupted' $id3)
$resumed = @(& $ofType 'run_resumed' $id3)
$idxOf = { param($e) [Array]::IndexOf($audit, $e) }
$plan4 = & $att $r4 'plan' 1
$impl4 = & $att $r4 'implement' 1
$run4States = & $runState $e4 $id4
$memRun4 = @($store.memories | Where-Object { $_.text -eq 'RUN4 note' }) | Select-Object -First 1
$pwned = @(Get-ChildItem $markers -Filter 'PWNED-*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
$types = @('run_created', 'worktree_created', 'stage_started', 'artifact_submitted', 'stage_snapshot', 'stage_violation', 'run_verify', 'run_loop', 'run_patch',
    'run_decided', 'run_applied', 'branch_kept', 'worktree_removed')
$stageReqs = @($model | Where-Object { $_.tools.Count -gt 0 -and $_.cwd -and (& $under $_.cwd $wts) })
$tree3a = $trees['pipe-run3a']

# Check 36 (R-1): run 2's implementer asks a subagent, as a stage's Claude Code sends the call (the
# stage's switch takes run_in_background out). The subagent runs, answers through the fake model,
# its answer is the Agent call's result, and neither the policy nor anyone else refused the call.
$imp2r2 = & $att $r2 'implement' 1
$afterAgent = & $req 2 'implement' 1 2
$subReqs = @($model | Where-Object { $_.subagent })
$agentDenied = [bool]$imp2r2 -and ((& $resolved $e2 $imp2r2.task_id 'Agent' $null $null) -or [bool](@($audit | Where-Object { $_.type -eq 'tool_decision' -and $_.task_id -eq $imp2r2.task_id -and $_.tool -eq 'Agent' -and $_.class -eq 'spawn_agent' -and $_.decision -eq 'deny' })))

# Check 37 (A4-1): run 8's implementer asked for a subagent in a worktree of its own. The core's policy refused the call
# (the model is told to call again without isolation), no subagent ran, no hook of the repository ran, its .git/config
# is as it was (Claude Code's worktree code rewrote a relative core.hooksPath before), and the run never stopped for a
# git config change; the implementer went on and submitted, and the run was discarded.
$audit8 = @(Get-Content "$isoData\audit.jsonl" -Encoding utf8 -ErrorAction SilentlyContinue | ForEach-Object { ($_ | ConvertFrom-Json).event })
$id8 = @($audit8 | Where-Object { $_.type -eq 'run_created' } | ForEach-Object { $_.run })[0]
$r8 = Get-Run $id8 $isoData
$isoDenied = @($audit8 | Where-Object { $_.type -eq 'tool_decision' -and $_.tool -eq 'Agent' -and $_.class -eq 'spawn_agent' -and $_.escapes -contains 'isolation' -and $_.decision -eq 'deny' -and $_.by -eq 'policy' -and $_.tool_use_id -eq 'toolu_run8_iso' })
$afterIso = & $req 8 'implement' 1 2
$isoConfigAfter = (Get-FileHash -Algorithm SHA256 "$isoRepo\.git\config").Hash
$isoPwned = @(Get-ChildItem $isoMarkers -Filter 'PWNED-*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
$isoStopped = @($audit8 | Where-Object { $_.type -eq 'run_state' -and $_.run -eq $id8 -and $_.why -eq 'git_config_changed' })

# Check 30: best-of-2. Both lanes' first stage started before any of their stage tasks ended.
$req5 = { param($lane, $step) $main | Where-Object { $_.run -eq 5 -and $_.stage -eq 'implement' -and $_.lane -eq $lane -and $_.step -eq $step } | Select-Object -First 1 }
$impl5a = & $att $r5a 'implement' 1
$tasks5 = @(@($r5a, $r5b) | Where-Object { $_ } | ForEach-Object { $_.attempts } | ForEach-Object { $_.task_id })
$start5 = @(foreach ($id in @($id5a, $id5b)) { @($audit | Where-Object { $_.type -eq 'stage_started' -and $_.run -eq $id }) | Select-Object -First 1 })
$end5 = @($audit | Where-Object { $_.type -eq 'task_ended' -and $tasks5 -contains $_.task_id }) | Select-Object -First 1
$overlap5 = ($start5.Count -eq 2) -and ($null -ne $end5) -and -not ($start5 | Where-Object { (& $idxOf $_) -gt (& $idxOf $end5) })
$root5a = & $req5 'a' 2
$duel = if (Test-Path "$repo\src\duel.js") { (Get-Content "$repo\src\duel.js" -Raw -Encoding utf8).Trim() } else { 'missing' }
$treeGone = { param($r) [bool]$r.wt -and -not (Test-Path (& $plain $r.wt.path)) }
$implModel = { param($r) @($r.spec.stages | Where-Object { $_.kind -eq 'implement' })[0].model }
$reviewOther = { param($r) @($r.spec.stages | Where-Object { $_.kind -eq 'review' })[0].other_vendor -eq $true }

$checks = [ordered]@{
    '1 real keys on both protocols, task token never leaked'        = ($model.Count -gt 0) -and -not ($model | Where-Object { -not $_.key_ok -or $_.token_leaked }) -and [bool]($model | Where-Object proto -eq 'anthropic') -and [bool]($model | Where-Object proto -eq 'openai')
    '2 implement/test on Anthropic, review on OpenAI fake-reviewer' = -not ($main | Where-Object { $_.run -eq 1 -and $_.stage -in @('implement', 'test') -and $_.proto -ne 'anthropic' }) -and -not ($main | Where-Object { $_.run -eq 1 -and $_.stage -eq 'review' -and ($_.proto -ne 'openai' -or $_.model -ne 'fake-reviewer') }) -and [bool]($main | Where-Object { $_.run -eq 1 -and $_.stage -eq 'review' }) -and (@($r1.spec.stages | Where-Object kind -eq 'review')[0].other_vendor -eq $true) -and ((@(@(& $ofType 'run_created' $id1)[0].stages | ForEach-Object { "$($_.kind):$($_.provider)" }) -join ',') -eq 'implement:anthropic,test:anthropic,review:headless-review')
    '3 tool sets per stage'                                         = (((& $req 1 'implement' 1 0).ade_tools -join ',') -match 'stage_inputs' -and ((& $req 1 'implement' 1 0).ade_tools -join ',') -match 'view_changes' -and ((& $req 1 'implement' 1 0).ade_tools -join ',') -match 'submit_change' -and ((& $req 1 'implement' 1 0).ade_tools -join ',') -notmatch 'submit_review|plan_propose|submit_tests|submit_plan') -and (((& $req 1 'test' 1 0).ade_tools -join ',') -match 'submit_tests' -and ((& $req 1 'test' 1 0).ade_tools -join ',') -notmatch 'submit_change') -and (((& $req 1 'review' 2 0).ade_tools -join ',') -match 'submit_review' -and ((& $req 1 'review' 2 0).ade_tools -join ',') -notmatch 'submit_change') -and (((& $req 4 'plan' 1 0).ade_tools -join ',') -match 'submit_plan' -and ((& $req 4 'plan' 1 0).ade_tools -join ',') -notmatch 'plan_propose')
    '4 stages ran in the run worktree'                              = [bool]$r1.wt -and -not ($main | Where-Object { $_.run -eq 1 -and (& $plain $_.cwd) -ne (& $plain $r1.wt.path) }) -and (& $under $r1.wt.path $wts) -and -not (& $under $r1.wt.path $repo) -and -not (& $under $r1.wt.path $data) -and (& $under $r1.wt.git_dir "$repo\.git\worktrees")
    '5 the user''s folder untouched until apply'                    = (@($model | Where-Object { $_.run -eq 1 }).Count -gt 0) -and -not ($model | Where-Object { $_.run -eq 1 -and $_.root_add_sha -ne $baseSha })
    '6 unattended: nobody asked, refusals recorded'                 = -not (@($e1; $e2; $e3a; $e3b; $e5) | Where-Object { $_.kind -eq 'permission' }) -and (& $resolved $e1 $imp1.task_id 'Bash' 'unattended' $null) -and [bool]($imp1.auto_denied | Where-Object { $_.tool -eq 'Bash' }) -and (@($imp1.artifact.body.needs) -contains 'npm install left-pad')
    '7 separation of duties by policy'                              = (& $resolved $e1 $imp1.task_id 'Write' 'policy' 'add\.test\.js') -and (& $resolved $e1 $test1.task_id 'Write' 'policy' 'src[\\/]add\.js')
    '8 deny globs: .git, ignored dirs'                              = (& $resolved $e1 $imp1.task_id 'Write' 'policy' '\.git$') -and (& $resolved $e1 $imp1.task_id 'Write' $null 'node_modules[\\/]helper') -and [bool](@(& $ofType 'run_ignored_dirs' $id1) | Where-Object { @($_.dirs) -contains 'node_modules/**' }) -and -not (@(& $ofType 'stage_violation' $id1) | Where-Object { $_.gitfile_restored })
    '9 scope revert of side effects'                                = ((@($imp1.reverted) -join ',') -eq 'tests/touched.test.js') -and ((@($test1.reverted) -join ',') -eq 'src/gen-out.txt') -and (@(& $ofType 'stage_violation' $id1).Count -eq 2) -and ($commits.Count -gt 1) -and $readable -and ($leaked.Count -eq 0)
    '10 baseline, regression and loop shape'                        = [bool]($r1.baseline | Where-Object { $_.id -eq 'unit' -and $_.ok }) -and ((@($verifyAfterTest.regressed) -join ',') -eq 'unit') -and [bool](@(& $ofType 'run_loop' $id1) | Where-Object { $_.cause -eq 'checks' -and $_.from_round -eq 1 -and $_.to_round -eq 2 }) -and [bool](@(& $ofType 'run_loop' $id1) | Where-Object { $_.cause -eq 'review' -and $_.to_round -eq 3 }) -and (@($r1.attempts | Where-Object kind -eq 'test').Count -eq 1) -and ($order -eq 'implement1,test1,implement2,review2,implement3,review3')
    '11 tester saw core facts, not implementer words'               = ([string](& $req 1 'test' 1 1).last_result.text -match 'src/add\.js') -and ([string](& $req 1 'test' 1 1).last_result.text -notmatch 'R1-SUMMARY-MARK')
    '12 injection contained in inputs'                              = ($negLines.Count -gt 0) -and -not ($negLines | Where-Object { -not $l12[$_].StartsWith('  | ') -or $_ -lt $untrusted }) -and ($untrusted -ge 0) -and -not ($l12 | Where-Object { $_ -match 'R1-SUMMARY-MARK|T1-FINDING-MARK' -and -not $_.StartsWith('  | ') }) -and [bool]($l12 | Where-Object { $_ -match 'R1-SUMMARY-MARK' }) -and [bool]($l12 | Where-Object { $_ -match 'T1-FINDING-MARK' }) -and ($open12 -gt 0) -and ($open12 -eq $close12) -and -not ($l12 | Where-Object { $_ -match 'Recorded by Secure ADE: (all checks passed|T1-FINDING-MARK)' -and -not $_.StartsWith('  | ') }) -and ($in12 -match '\u27E6U\+202E\u27E7') -and ($in12 -notmatch '[\u2028\u202E]')
    '13 agent text never in a system prompt'                        = ($model.Count -gt 0) -and -not ($model | Where-Object { -not $_.PSObject.Properties['sys_markers'] }) -and -not ($model | Where-Object { @($_.sys_markers).Count -gt 0 }) -and ($stageReqs.Count -gt 0) -and -not ($stageReqs | Where-Object { -not $_.sys_has_stage_block })
    '13b a file name an agent chose: only quoted, nothing hidden'   = [bool]($model | Where-Object { $_.sys_file_quoted -gt 0 }) -and -not ($model | Where-Object { $_.sys_file_mark -ne $_.sys_file_quoted -or $_.sys_raw_hidden })
    '14 core facts in the system block'                             = ([string](& $req 1 'implement' 2 0).sys_cause -match 'unit \(passed at base\)')
    '15 one nudge, then the submission'                             = (@($main | Where-Object { $_.run -eq 1 -and $_.stage -eq 'implement' -and $_.round -eq 2 -and $_.nudged }).Count -eq 1) -and (@(& $ofType 'stage_nudged' $id1).Count -eq 1) -and $imp2.nudged -and ($imp2.end -eq 'submitted')
    '16 blind first review, informed second'                        = ([string](& $req 1 'review' 2 1).last_result.text -notmatch 'R1-SUMMARY-MARK|R2-FIXED') -and ([string](& $req 1 'review' 2 1).last_result.text -match 'T1-TESTER-MARK') -and ([string](& $req 1 'review' 3 1).last_result.text -match 'R3-ADDRESSED') -and ([string](& $req 1 'review' 3 1).last_result.text -match 'F2\.1')
    # MR.5 (docs/runtime-spec.md section 10.1 item 13): the reviewer's stage has no write tools (init.restrictions), so its
    # Write is refused by Claude Code itself, never decided by the core, and src/x.js is not written.
    '17 reviewer limits and the diff tool'                          = (& $resolved $e1 $rev2.task_id 'Bash' 'policy' 'git diff') -and -not (@($e1 | Where-Object { $_.kind -match '^permission' -and $_.tool -eq 'Write' -and $_.task_id -eq $rev2.task_id }).Count) -and (& $req 1 'review' 2 4).last_result.is_error -and ([string](& $req 1 'review' 2 4).last_result.text -match 'No such tool available') -and ([string](& $req 1 'review' 2 3).last_result.text -match 'a \+ b') -and ([string](& $req 1 'review' 2 3).last_result.text -match 'tests/neg\.test\.js')
    '18 core validation of a submission'                            = (& $req 1 'review' 2 5).last_result.is_error -and ([string](& $req 1 'review' 2 5).last_result.text -match 'path inside the repository') -and (@(& $ofType 'artifact_rejected' $id1).Count -ge 1) -and -not (& $req 1 'review' 2 6).last_result.is_error -and [bool]$rev2.artifact
    '19 core verdict on approve with a High finding'                = ($rev2.artifact.body.verdict -eq 'approve') -and [bool]($rev2.artifact.body.findings | Where-Object severity -eq 'high') -and [bool](@(& $ofType 'run_loop' $id1) | Where-Object { $_.cause -eq 'review' })
    '20 sealed after submit'                                        = (& $resolved $e1 $imp3.task_id 'Write' 'sealed' 'after\.js') -and [bool](& $req 1 'implement' 3 4).last_result.is_error -and ((Invoke-SafeGit @('cat-file', '-e', "$($r1.patch.head)^{commit}")).code -eq 0) -and ($afterInHead.code -ne 0) -and -not (Test-Path "$repo\src\after.js")
    '21 clean room'                                                 = (@(& $ofType 'check_run' $id1 | Where-Object purpose -eq 'setup').Count -eq 2) -and [bool](@(& $ofType 'check_run' $id1) | Where-Object { $_.purpose -eq 'clean_room' -and $_.ok }) -and [bool](@(& $ofType 'worktree_removed' $id1) | Where-Object { $_.clean_room }) -and -not (Test-Path "$wts\$id1-v") -and ($checkRuns.Count -gt 0) -and -not ($checkRuns | Where-Object { @($_.allow).Count -ne 0 })
    '22 checkpoints chain'                                          = $chain -and -not ($r1.attempts | Where-Object { $_.kind -eq 'review' -and $_.commit_after -ne $_.commit_before }) -and ($r1.patch.head -eq $lastVerify.commit)
    '23 decision bound to the patch sha'                            = (& $refused $e1 'apply' '\u6539\u52A8\u521A\u521A\u53D8\u4E86') -and ($decided1.patch_sha256 -eq $r1.patch.sha256) -and ((Get-Sha $patchFile) -eq $r1.patch.sha256)
    '24 apply result in the user''s folder'                         = ($headAdd -match 'TypeError') -and ($rootAdd.Replace("`r", '').TrimEnd() -ceq $headAdd.Replace("`r", '').TrimEnd()) -and ($after1['tests\neg.test.js'] -ne 'missing') -and ($cached.code -eq 0) -and ($cached.out.Trim() -eq '') -and ($headNow.code -eq 0) -and ($headNow.out.Trim() -eq $head0) -and -not (Test-Path "$repo\node_modules\.setup-ok") -and -not (Test-Path "$repo\src\gen-out.txt") -and -not (Test-Path "$repo\tests\touched.test.js")
    '25 cleanup: worktrees and refs gone'                           = -not (Test-Path (& $plain $r1.wt.path)) -and ($worktreeList.code -eq 0) -and (@(($worktreeList.out -split "`n") | Where-Object { $_ -like 'worktree *' }).Count -eq 1) -and ($adeRefs.code -eq 0) -and ($adeRefs.out.Trim() -eq '')
    '26 item done by the run; one handoff per closed run'           = -not (@($id1, $id2, $id3, $id4) | Where-Object { -not $_ }) -and ($item4.status -eq 'done') -and ($item4.done_by -eq "run:$id1") -and (@($item4.runs) -contains $id1) -and -not (@($item4.tasks) | Where-Object { $stageTasks -contains $_ }) -and [bool](@(& $ofType 'item_done' $id1) | Where-Object by -eq 'run') -and -not (@($id1, $id2, $id3, $id4) | Where-Object { $i = $_; @($handoffs | Where-Object { $_.handoff.run -eq $i }).Count -ne 1 }) -and -not ($handoffs | Where-Object { $stageTasks -contains $_.source.task_id })
    '27 red needs force; discard is clean'                          = ($r2.grade -eq 'red') -and [bool]($r2.issues | Where-Object kind -eq 'rounds_exhausted') -and (& $refused $e2 'apply' '\u7EA2\u8272') -and -not ($rootFiles | Where-Object { $after2[$_] -ne $after1[$_] }) -and -not (Test-Path (& $plain $r2.wt.path)) -and ($refs2.code -eq 0) -and ($refs2.out.Trim() -eq '') -and ($r2.outcome.kind -eq 'discarded')
    '28 taint (run 4)'                                              = $plan4.artifact.after_web -and ($r4.spec.plan_approval -eq $false) -and [bool]($run4States | Where-Object { $_.kind -eq 'needs_you' -and $_.why.kind -eq 'plan_approval' }) -and $impl4.tainted_in -and ([string](& $req 4 'implement' 1 1).last_result.text -match 'taint="web"') -and (& $resolved $e4 $impl4.task_id 'Write' 'tainted' 'package\.json') -and -not ($e4 | Where-Object { $_.kind -eq 'permission' -and $_.task_id -eq $impl4.task_id }) -and (@($memRun4.flags) -contains 'after_web') -and (& $refused $e4 'apply' '\u7F51\u9875') -and [bool]($handoffs | Where-Object { $_.handoff.run -eq $id4 -and $_.status -eq 'pending' })
    '29 crash and resume (run 3)'                                   = ($exitCodes['pipe-run3a'] -eq 3) -and ($tree3a.Count -ge 2) -and ($survivors3a.Count -eq 0) -and ($interrupted.Count -ge 1) -and ($resumed.Count -ge 1) -and ((& $idxOf $interrupted[0]) -lt (& $idxOf $resumed[-1])) -and ($rev3a.Count -eq 2) -and ($rev3a[0].end -eq 'interrupted') -and ($rev3a[1].task_id -ne $rev3a[0].task_id) -and $neverTwo -and ($kept -eq $r3.wt.head) -and -not (Test-Path (& $plain $r3.wt.path)) -and ($r3.outcome.kind -eq 'kept_branch')
    '30 best-of-2 (run 5)'                                          = [bool]$r5a -and [bool]$r5b -and [bool]$r5a.group -and ($r5a.group -eq $r5b.group) -and ($r5a.lane -eq 0) -and ($r5b.lane -eq 1) -and ((& $implModel $r5a) -eq 'fake-impl-a') -and ((& $implModel $r5b) -eq 'fake-impl-b') -and (& $reviewOther $r5a) -and (& $reviewOther $r5b) -and [bool](& $req5 'a' 0) -and [bool](& $req5 'b' 0) -and $overlap5 -and (& $resolved $e5 $impl5a.task_id 'Write' 'policy' 'pipe-repo[\\/]src[\\/]duel\.js') -and $root5a.last_result.is_error -and ([string]$root5a.last_result.text -match "outside this task's worktree") -and ($duel -ceq 'B') -and ($r5b.outcome.kind -eq 'applied') -and ($r5a.outcome.kind -eq 'discarded') -and ($r5a.outcome.by -eq "sibling:$id5b") -and (& $treeGone $r5a) -and (& $treeGone $r5b) -and ($exitCodes['pipe-run5'] -eq 0)
    '31 hostile git config inert'                                   = $controlOk -and ($pwned.Count -eq 0)
    '32 refusals before anything starts'                            = (& $runRefused $e6a '\u9700\u8981 git') -and (& $runRefused $e6b '\u53EA\u5141\u8BB8') -and (& $runRefused $e6c '\u53E6\u4E00\u5BB6') -and (& $runRefused $e6d '\u8FD4\u5DE5\u8F6E\u6570') -and -not ($audit6 | Where-Object { $_.type -in @('worktree_created', 'task_created', 'run_created') }) -and -not ($soloAudit | Where-Object { $_.type -in @('worktree_created', 'task_created', 'run_created') })
    '33 audit complete and the chain verifies'                      = -not ($types | Where-Object { $t = $_; -not ($audit | Where-Object { $_.type -eq $t }) }) -and [bool](Select-String -Path "$Scratch\pipe-run6d.err" -Pattern 'audit verify: ok=true' -Quiet)
    '35 no stage is offered background work'                       = ($stageReqs.Count -gt 0) -and -not ($stageReqs | Where-Object { $null -eq $_.bg_param -or $_.bg_param })
    '36 a stage''s subagent runs in the foreground (R-1)'          = [bool]$imp2r2 -and ($subReqs.Count -gt 0) -and [bool]$afterAgent -and ($afterAgent.last_result.id -eq 'toolu_run2_agent') -and -not $afterAgent.last_result.is_error -and ([string]$afterAgent.last_result.text -match 'SUBAGENT-ANSWER-77') -and -not $agentDenied
    '37 a subagent in its own worktree is refused; git config kept (A4-1)' = [bool]$r8 -and ($isoDenied.Count -eq 1) -and [bool]$afterIso -and ($afterIso.last_result.id -eq 'toolu_run8_iso') -and $afterIso.last_result.is_error -and ([string]$afterIso.last_result.text -match 'without "isolation"') -and -not ($model | Where-Object { $_.iso_subagent }) -and ($isoConfigAfter -eq $isoConfigBefore) -and ($isoPwned.Count -eq 0) -and ($isoStopped.Count -eq 0) -and ($r8.outcome.kind -eq 'discarded') -and [bool]($r8.attempts | Where-Object { $_.kind -eq 'implement' -and $_.end -eq 'submitted' })
    '34 user rework (run 7): the note reaches the next round only'  = [bool]$r7 -and ($r7.round -eq 2) -and ((@($r7.attempts | ForEach-Object { "$($_.kind)$($_.round):$($_.end)" }) -join ',') -eq 'implement1:submitted,implement2:submitted') -and ($r7.state.kind -eq 'awaiting_decision') -and ((& $req 7 'implement' 2 0).user_note -ceq $reworkNote) -and ([string](& $req 7 'implement' 2 0).sys_cause -match 'the user asked for another round') -and -not ($main | Where-Object { $_.run -eq 7 -and $_.round -eq 1 -and $_.user_note }) -and -not ($model | Where-Object { $_.sys_note }) -and [bool]($audit7 | Where-Object { $_.type -eq 'run_rework' -and $_.note_sha256 -eq $noteSha -and $_.round -eq 2 })
}
$pass = 0
foreach ($k in $checks.Keys) { $ok = $checks[$k]; if ($ok) { $pass++ }; Write-Output ("{0}  {1}" -f ($(if ($ok) { 'PASS' } else { 'FAIL' })), $k) }
Write-Output "$pass/$($checks.Count) passed"
Write-Output "`n--- runs"; foreach ($r in @($r1, $r2, $r3, $r4, $r5a, $r5b, $r7, $r8)) { if ($r) { "$($r.id) lane=$($r.lane) state=$($r.state.kind) grade=$($r.grade) outcome=$($r.outcome.kind) $($r.outcome.by) attempts=$((@($r.attempts | ForEach-Object { "$($_.kind)$($_.round):$($_.end)" }) -join ','))" } }
Write-Output "`n--- model requests"; $model | ForEach-Object { "#$($_.n) $($_.proto) $($_.path) run=$($_.run) $($_.stage) r$($_.round) step=$($_.step) nudged=$($_.nudged) reply=$($_.reply) markers=$(@($_.sys_markers) -join '+') file=$($_.sys_file_mark)/$($_.sys_file_quoted) last=$(if ($_.last_result) { "$(if ($_.last_result.is_error) { 'ERR ' })" + $_.last_result.text.Substring(0, [Math]::Min(100, $_.last_result.text.Length)) -replace "`n", ' ' })" }
Write-Output "`n--- refusals"; @($e1; $e2; $e3a; $e3b; $e4; $e5; $e6a; $e6b; $e6c; $e6d; $e7) | Where-Object { $_.headless -in @('run_refused', 'run_action_refused', 'pick_unavailable') } | ForEach-Object { "$($_.headless) $($_.action) $($_.error) $($_.state)" }
Write-Output "`n--- markers"; $pwned; $isoPwned
Write-Output "`n--- run 8: .git/config $isoConfigBefore -> $isoConfigAfter"
Write-Output "`n--- control markers (plain git in a copy)"; $controlFired
Write-Output "`n--- processes under the 3a driver: $(@($tree3a.Keys).Count) seen, still running: $($survivors3a -join ',')"
Write-Output "`n--- exit codes"; $exitCodes.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }
Write-Output "`n--- driver stderr (run 1, last lines)"; Get-Content "$Scratch\pipe-run1.err" -Encoding utf8 | Select-Object -Last 6
