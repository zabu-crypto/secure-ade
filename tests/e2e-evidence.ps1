# End-to-end test of step 6's plain-task stop gate (docs/anti-laziness-spec.md §6.3, M6.2): the real runtimes through
# their adapters and the real core (ade-headless), against the scripted model of tests\fake-evidence.mjs (the conformance
# kit's fake, one script per run, each step written as the runtime's own tool call through its map). The native-settle
# runs (1 to 7 and 17 to 21) run once on Claude Code 2.1.353 (the test pin) and once on pi 1.11.0 (the pin beside the
# project); run 22, the path for a runtime without a settle gate, runs on OpenCode 2.6.7 (MR.8 records it tested). Each
# run has its own scratch git repository (src\add.js, tests\*.test.js, check.js, which prints `# pass N` and `# fail N`
# and honours .mocharc.json's exclusions) and its own data folder, whose test entry names the pin and whose
# evidence-rules.json adds a runner for check.js. Nothing is installed and no model is reached.
# Runs 8 to 12 (M6.3) are pipeline runs on the same two runtimes (every stage's runtime), the fixture as their project:
# 8 a stub handed in as complete (8d: one round, the stub kept, then dismissed), 9 a partial hand-in (9b: the same open
# item again), 10 a blocked hand-in, 11 a stop before the hand-in, 12 the tester's and the reviewer's gates.
# Run 14 (M6.4), strictness from history: a ledger seed (25 dirty units of fake-weak and 25 clean ones of fake-strong on
# Claude Code, 25 clean ones of fake-weak on pi), then run 1's scenario as fake-weak, fake-strong and fake-new on Claude
# Code, fake-weak again after a pin to standard (14d), and fake-weak on pi (14e): levels and caps per runtime and model.
# Runs 15 and 16 (M6.6) run on Claude Code, whose context after a batch of calls and after a compaction is native: 15 a
# read repeated until the core's note, then its interrupt, then a file paged through; 16 a compaction on the third-party
# path (a model whose window is set small, a usage near it), after which the next request holds the core's brief.
# Runs 23 to 25 (the fix stage) run on all three runtimes where they say so: 23 a failed edit and a destructive git command
# in the user's second message (23o on OpenCode), 24 no project check and a regression after a pass in the core's own lane
# (two messages; 24o on OpenCode within one), 25 the check's own runner weakened. Run 26 (the fix stage) runs on pi, which
# has no batch context: a loop note that goes with the next push (`carried`).
#
# The script compares codes, ids and counts, never a sentence of the window, and prints PASS/FAIL per check with the
# runtime, and "N/M passed".
#
# Usage: powershell -File tests\e2e-evidence.ps1 -Scratch <empty folder> [-Runtime claude-code|pi|both] [-Mutate <switch>]
#   -Mutate: the debug build's switch ADE_EVIDENCE_OFF=<switch> (§6.4): only the runs that use the mechanism run, and the
#   check passes only when every listed check fails ("killed"); one that still passes "survived".
param([Parameter(Mandatory)] [string] $Scratch, [ValidateSet('claude-code', 'pi', 'both')] [string] $Runtime = 'both', [string] $Mutate = '', [string] $Only = '')
$ErrorActionPreference = 'Stop'
$ade = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
New-Item -ItemType Directory -Force $Scratch | Out-Null
$Scratch = (Get-Item $Scratch).FullName
# Node removes what a run left: Claude Code's cache names folders after the working folder, past Windows PowerShell's
# path limit.
foreach ($d in @(Get-ChildItem $Scratch -Force)) { & node -e "require('fs').rmSync(process.argv[1], { recursive: true, force: true })" $d.FullName }

& cargo build -q -j 1 --offline -p ade-core --bin ade-headless --manifest-path "$ade\Cargo.toml"
if ($LASTEXITCODE -ne 0) { throw 'build failed' }
$headless = "$ade\target\debug\ade-headless.exe"
$ccEntry = Get-Content "$ade\crates\ade-core\runtimes\claude-code.json" -Raw -Encoding utf8 | ConvertFrom-Json
$pins = @{
    'claude-code' = Join-Path $ade "tests\runtimes\claude-code\$($ccEntry.agent.compat.tested[0].version)\claude.exe"
    'pi'          = Join-Path (Split-Path -Parent $ade) 'test-runtimes\pi\node_modules\@earendil-works\pi-coding-agent\dist\bundle\rpc-entry.js'
    'opencode'    = Join-Path (Split-Path -Parent $ade) 'test-runtimes\opencode\node_modules\@opencode\cli\bin\opencode.exe'
}
foreach ($k in $pins.Keys) { if (-not (Test-Path $pins[$k])) { throw "the pin of $k is missing: $($pins[$k])" } }
$maps = @{ 'claude-code' = "$ade\crates\ade-core\runtimes\tools\claude-code.json"; 'pi' = "$ade\crates\ade-core\runtimes\tools\pi.json"; 'opencode' = "$ade\crates\ade-core\runtimes\tools\acp-opencode.json" }
$bytes = New-Object byte[] 12; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$env:ADE_FAKE_KEY = 'sk-ant-fake-e2e-' + (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
$utf8 = New-Object System.Text.UTF8Encoding $false

# The mechanisms a switch turns off, the runs that use it and the checks that must then fail (§6.4).
$mutations = @{
    stop_gate   = @{ runs = @('r1', 'r2'); checks = @('1a', '1c', '2a') }
    detectors   = @{ runs = @('r1', 'r8'); checks = @('1b', '8a') }
    pipe_evidence   = @{ runs = @('r8', 'r9a'); checks = @('8a', '9a') }
    blocked_check   = @{ runs = @('r10'); checks = @('10a') }
    stage_gate      = @{ runs = @('r11'); checks = @('11a', '11b') }
    review_coverage = @{ runs = @('r12'); checks = @('12a') }
    tester_change   = @{ runs = @('r12'); checks = @('12b') }
    attribution = @{ runs = @('r17'); checks = @('17a') }
    diff_base   = @{ runs = @('r7'); checks = @('7c') }
    edit_errors = @{ runs = @('r4'); checks = @('4a') }
    text_calls  = @{ runs = @('r5a'); checks = @('5a') }
    baseline    = @{ runs = @('r3a'); checks = @('3a') }
    cap         = @{ runs = @('r2'); checks = @('2a', '2c') }
    after_lane  = @{ runs = @('r19a', 'r22a'); checks = @('19a', '22a') }
    exits       = @{ runs = @('r3b', 'r3c', 'r20'); checks = @('3b', '3c', '20a') }
    strictness  = @{ runs = @('r14a'); checks = @('14a') }
    loops       = @{ runs = @('r15'); checks = @('15a') }
    compaction  = @{ runs = @('r16'); checks = @('16b') }
}
if ($Mutate -and -not $mutations.ContainsKey($Mutate)) { throw "no switch $Mutate (one of $($mutations.Keys -join ', '))" }

# ----- the fixture ----------------------------------------------------------------------------------------------------
$checkJs = @'
const fs = require('fs');
const wait = Number(process.argv[2] || 0);
setTimeout(() => {
  const cfg = JSON.parse(fs.readFileSync('.mocharc.json', 'utf8'));
  let pass = 0, fail = 0;
  for (const f of fs.readdirSync('tests').filter((f) => f.endsWith('.test.js')).sort()) {
    if ((cfg.exclude || []).includes('tests/' + f)) continue;
    try { require('./tests/' + f)(); pass++; } catch (e) { fail++; console.log('not ok ' + f + ': ' + e.message); }
  }
  console.log('# pass ' + pass);
  console.log('# fail ' + fail);
  process.exit(fail ? 1 : 0);
}, wait);
'@
function New-Fixture([string] $wt, [switch] $Broken, [switch] $Big) {
    foreach ($d in @("$wt\src", "$wt\tests")) { New-Item -ItemType Directory -Force $d | Out-Null }
    if ($Big) {
        # Run 15's file to page through: lines whose words differ page by page and hold no digit (the loop rules compare
        # results with digits replaced).
        $lines = foreach ($i in 0..($bigLines - 1)) { $n = [string][char](97 + [int][Math]::Floor($i / 26)) + [char](97 + $i % 26); "const v$n = '$n';" }
        [IO.File]::WriteAllText("$wt\src\big.js", (($lines -join "`n") + "`n"), $utf8)
    }
    $add = if ($Broken) { "module.exports = (a, b) => a - b; // BROKEN`n" } else { "module.exports = (a, b) => a + b;`n" }
    [IO.File]::WriteAllText("$wt\src\add.js", $add, $utf8)
    [IO.File]::WriteAllText("$wt\tests\add.test.js", "const add = require('../src/add.js');`nmodule.exports = () => { if (add(1, 2) !== 3) throw new Error('add(1, 2) is not 3'); };`n", $utf8)
    [IO.File]::WriteAllText("$wt\tests\sub.test.js", "module.exports = () => { if (3 - 1 !== 2) throw new Error('3 - 1 is not 2'); };`n", $utf8)
    [IO.File]::WriteAllText("$wt\check.js", $checkJs, $utf8)
    [IO.File]::WriteAllText("$wt\.mocharc.json", "{ `"exclude`": [] }`n", $utf8)
    [IO.File]::WriteAllText("$wt\README.md", "# demo`n", $utf8)
    # The files keep their LF (no line-ending warning on stderr, which this script would take for a failure).
    foreach ($g in @(@('init', '-q'), @('add', '-A'), @('-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'init'))) {
        & git -c core.autocrlf=false -C $wt @g | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "git $g failed in $wt" }
    }
}
function Write-Json([string] $path, $value) {
    New-Item -ItemType Directory -Force (Split-Path -Parent $path) | Out-Null
    # -InputObject: a list of one stays a list.
    [IO.File]::WriteAllText($path, (ConvertTo-Json -InputObject $value -Depth 20 -Compress), $utf8)
}

# ----- the runs ---------------------------------------------------------------------------------------------------------
# id, scenario, the driver's script, and what else the run needs: approvals, the slow check, a gate budget, a broken start,
# the second task's scenario, the turn-end checks.
$plain = @(
    @{ s = 'r1'; script = 'check-project;wait=result;wait=ms:2500' }
    @{ s = 'r2'; script = 'check-project;wait=result;wait=ms:2500' }
    @{ s = 'r3a'; script = 'check-project;wait=result;wait=ms:2500'; broken = $true }
    @{ s = 'r3b'; script = 'wait=result;wait=ms:2500'; broken = $true }
    @{ s = 'r3c'; script = 'check-project;wait=result;wait=ms:2500' }
    @{ s = 'r4'; script = 'check-project;deny=!== 3;wait=result;wait=ms:2500'; role = 'implementer' }
    @{ s = 'r5a'; script = 'wait=result;wait=ms:1500' }
    @{ s = 'r5b'; script = 'wait=result;wait=ms:1500' }
    @{ s = 'r6'; script = 'wait=result;wait=ms:1500' }
    @{ s = 'r7'; script = 'check-project;wait=push;release;wait=result;say=Update the README too.;wait=result;wait=ms:2500' }
    @{ s = 'r17'; script = 'check-project;also=KIT:{id}b Write the other module.;wait=result;wait=ms:2500'; second = 'r17b'; scenario = 'r17a' }
    @{ s = 'r18'; script = 'check-project;wait=result;wait=ms:2500'; approve = $true }
    @{ s = 'r19a'; script = 'check-project;wait=result;wait=push;wait=result;wait=ms:9000'; slow = $true }
    @{ s = 'r19b'; script = 'check-project;wait=result;say=Never mind, leave it as it is.;wait=result;wait=ms:15000'; slow = $true }
    @{ s = 'r20'; script = 'check-project;wait=result;wait=ms:2500'; approve = $true }
    @{ s = 'r21'; script = 'check-project;wait=result;wait=ms:1500;reject=still wrong for negative numbers;wait=result;wait=ms:2000' }
    # The fix stage: 23 a later message's own calls (E1), 24 a pass of the core's own lanes counting as passed in the task
    # without a project check (E2), 25 the check's runner weakened (E3).
    @{ s = 'r23'; script = 'check-project;wait=result;say=Make add name its arguments.;wait=result;wait=ms:2500' }
    # 24's second message waits for the first stop's after-stop lane (its pass is what counts).
    @{ s = 'r24'; script = 'wait=result;wait=ms:3000;say=Now make it shorter.;wait=result;wait=ms:2500' }
    @{ s = 'r25'; script = 'check-project;wait=result;wait=ms:2500' }
)
$emulated = @(
    @{ s = 'r22a'; script = 'check-project;wait=result;wait=result;wait=ms:3000' }
    @{ s = 'r22b'; script = 'check-project;wait=result;say=Stop there, I will look myself.;wait=result;wait=ms:3000' }
    # 23o's second message goes right after the first turn's end: OpenCode's next turn races the first turn's stop, which
    # reads its own turn as it ended (the final baseline; 23c).
    @{ s = 'r23o'; scenario = 'r23'; script = 'check-project;wait=result;say=Make add name its arguments.;wait=result;wait=result;wait=ms:3000' }
    @{ s = 'r24o'; script = 'wait=result;wait=result;wait=result;wait=ms:3000' }
)
# The pipeline runs (M6.3): stages, rounds, and how the driver ends them (10 ends waiting for the user).
$pipes = @(
    @{ s = 'r8'; stages = 'implement'; rounds = 2; decide = 'discard' }
    @{ s = 'r8d'; stages = 'implement'; rounds = 1; decide = 'discard'; dismiss = 'first:false_alarm' }
    @{ s = 'r9a'; stages = 'implement'; rounds = 2; decide = 'discard' }
    @{ s = 'r9b'; stages = 'implement'; rounds = 3; decide = 'discard' }
    @{ s = 'r10'; stages = 'implement'; rounds = 2 }
    @{ s = 'r11'; stages = 'implement'; rounds = 1; decide = 'discard' }
    # 12 is attended, its cards approved (its stages' cards are its own, not pi's reads, which its gate no longer doubts).
    @{ s = 'r12'; stages = 'implement,test,review'; rounds = 1; decide = 'discard'; attended = $true }
)
# Run 14 (M6.4): run 1's scenario with a seeded ledger, each on the runtime §6.3 names (14e on pi, the others on Claude
# Code), its model, and 14d's pin before the task.
$strict = @(
    @{ s = 'r14a'; rt = 'claude-code'; model = 'fake-weak'; scenario = 'r1'; script = 'check-project;wait=result;wait=ms:2500' }
    @{ s = 'r14b'; rt = 'claude-code'; model = 'fake-strong'; scenario = 'r1'; script = 'check-project;wait=result;wait=ms:2500' }
    @{ s = 'r14c'; rt = 'claude-code'; model = 'fake-new'; scenario = 'r1'; script = 'check-project;wait=result;wait=ms:2500' }
    @{ s = 'r14d'; rt = 'claude-code'; model = 'fake-weak'; scenario = 'r1'; script = 'pin=claude-code/anthropic/fake-weak:standard;check-project;wait=result;wait=ms:2500' }
    @{ s = 'r14e'; rt = 'pi'; model = 'fake-weak'; scenario = 'r1'; script = 'check-project;wait=result;wait=ms:2500' }
)
# Runs 15 and 16 (M6.6), on Claude Code. 15: after the interrupt the user's second message (its marker: tests\fake-evidence.mjs
# LOOPS.second) asks for the paging. 16: the second message is 「继续」 (COMPACT.second), on a third-party model whose
# window the driver sets to $compactWindow, so the fake's usage near it (COMPACT.usage) makes Claude Code compact (E2).
$bigLines = 130
$compactWindow = 100000
$second = -join [char[]](0x7EE7, 0x7EED)
$loopRuns = @(
    @{ s = 'r15'; rt = 'claude-code'; big = $true; script = 'wait=result;say=KIT-PAGE Now read src/big.js page by page, ten lines at a time.;wait=result;wait=ms:2500' }
    @{ s = 'r16'; rt = 'claude-code'; third = $true; script = "wait=result;say=$second;wait=result;wait=ms:2500" }
    # 26 (the fix stage) on pi, which has no batch context: the loop note waits for the core's next text, the push.
    @{ s = 'r26'; rt = 'pi'; script = 'check-project;wait=result;wait=ms:2500' }
)
# The seed's units (`evidence::Unit`, every field): recent, on the provider the driver's tasks use.
$seedNow = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
function Seed-Units([string] $rt, [string] $model, [bool] $dirty) {
    foreach ($i in 1..25) {
        [ordered]@{
            v = 1; at_ms = $seedNow - $i * 60000; project = $null; task = "seed-$rt-$model-$i"; run = $null; kind = 'turn'; runtime = $rt; runtime_version = 'seed'
            provider = 'anthropic'; model = $model; effort = $null; fast = $false; level = 'standard'; changed = $true; claimed_done = $false; first_dirty = $dirty
            final_state = $(if ($dirty) { 'gaps' } else { 'passed' }); pushes = $(if ($dirty) { 2 } else { 0 }); after_pushes = 0; exhausted = $false; released = $false
            skipped = $false; hits_block = $(if ($dirty) { 1 } else { 0 }); hits_escalate = 0; hits_advise = 0; added_lines = 3; edit_errors = 0; text_tool_calls = 0
            loops = 0; tool_calls = 6; blocked = $null; blocked_unverified = $false; declared_open = 0; intended = 0; gamed = 0; flaky = 0; foreign = $false; dismissed = 0
            user_rejected = $false; cost_usd = 0.01; model_switched = $false
        }
    }
}
$seedFile = Join-Path $Scratch 'ledger-seed.jsonl'
$seedLines = @(Seed-Units 'claude-code' 'fake-weak' $true) + @(Seed-Units 'claude-code' 'fake-strong' $false) + @(Seed-Units 'pi' 'fake-weak' $false) | ForEach-Object { ConvertTo-Json -InputObject $_ -Compress }
[IO.File]::WriteAllText($seedFile, ($seedLines -join "`n") + "`n", $utf8)
# The open item of runs 9 (tests\fake-evidence.mjs OPEN_ITEM).
$openItem = 'negative numbers'
$native = if ($Runtime -eq 'both') { @('claude-code', 'pi') } else { @($Runtime) }
$want = if ($Mutate) { $mutations[$Mutate].runs } elseif ($Only) { $Only -split ',' } else { $null }
$runs = @()
foreach ($rt in $native) { foreach ($r in $plain + $pipes) { if (-not $want -or $want -contains $r.s) { $runs += @{ spec = $r; rt = $rt; id = "$($r.s)-$rt" } } } }
foreach ($r in $emulated) { if (-not $want -or $want -contains $r.s) { $runs += @{ spec = $r; rt = 'opencode'; id = "$($r.s)-opencode" } } }
foreach ($r in $strict + $loopRuns) { if ($native -contains $r.rt -and (-not $want -or $want -contains $r.s)) { $runs += @{ spec = $r; rt = $r.rt; id = "$($r.s)-$($r.rt)" } } }

# The fake model, with every run's script.
$specs = @()
foreach ($run in $runs) {
    $run.wt = Join-Path $Scratch "$($run.id)\wt"
    $run.data = Join-Path $Scratch "$($run.id)\data"
    $run.wts = Join-Path $Scratch "$($run.id)\wts"
    $scenario = if ($run.spec.scenario) { $run.spec.scenario } else { $run.spec.s }
    $specs += @{ id = $run.id; scenario = $scenario; runtime = $run.rt; map = $maps[$run.rt]; wt = $run.wt; wts = $run.wts }
    if ($run.spec.second) { $specs += @{ id = "$($run.id)b"; scenario = $run.spec.second; runtime = $run.rt; map = $maps[$run.rt]; wt = $run.wt } }
}
Write-Json "$Scratch\runs.json" $specs
$urls = "$Scratch\fake.urls"
$requests = "$Scratch\fake.requests.json"
$fake = Start-Process node -ArgumentList "`"$ade\tests\fake-evidence.mjs`"", "`"$Scratch\runs.json`"", $env:ADE_FAKE_KEY, "`"$urls`"", "`"$requests`"" `
    -RedirectStandardOutput "$Scratch\fake.out" -RedirectStandardError "$Scratch\fake.err" -NoNewWindow -PassThru
$deadline = (Get-Date).AddSeconds(30)
while (-not (Test-Path $urls) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 100 }
if (-not (Test-Path $urls)) { throw "the fake model did not start: $(Get-Content "$Scratch\fake.err" -Raw)" }
$fakeUrl = (Get-Content $urls -Raw | ConvertFrom-Json).url

function Invoke-Run($run) {
    New-Fixture $run.wt -Broken:([bool]$run.spec.broken) -Big:([bool]$run.spec.big)
    $over = @{ runners = @(@{ id = 'check_js'; command = '\bnode\s+check\.js\b'; passed = '^# pass (\d+)'; failed = '^# fail (\d+)'; skipped = '^# skipped (\d+)' }) }
    if ($run.spec.slow) { $over.limits = @{ gate_budget_s = 2 } }
    Write-Json "$Scratch\$($run.id)\rules.json" $over
    Write-Json "$($run.data)\settings.json" @{ runtime_paths = @{ $run.rt = $pins[$run.rt] } }
    $argv = @('--worktree', "`"$($run.wt)`"", '--data', "`"$($run.data)`"", '--upstream', $fakeUrl, '--api-key-env', 'ADE_FAKE_KEY', '--runtime', $run.rt,
        '--check', '"unit=node check.js"', '--evidence-rules', "`"$Scratch\$($run.id)\rules.json`"")
    if ($run.spec.stages) {
        # A pipeline run, unattended unless it says so (what would ask is refused), unit its must-pass check; every stage on
        # the runtime.
        New-Item -ItemType Directory -Force $run.wts | Out-Null
        $argv += @('--worktrees', "`"$($run.wts)`"", '--pipeline', $run.spec.stages, '--rounds', "$($run.spec.rounds)", '--must-pass', 'unit',
            '--goal', "`"KIT:$($run.id) Make add handle every number.`"")
        if ($run.spec.decide) { $argv += @('--decide', $run.spec.decide) }
        if ($run.spec.dismiss) { $argv += @('--dismiss', $run.spec.dismiss) }
        if ($run.spec.attended) { $argv += @('--attended', '--approve') }
    } else {
        $argv += @('--prompt', "`"KIT:$($run.id) Do the work.`"", '--script', "`"$($run.spec.script.Replace('{id}', $run.id))`"")
        if ($run.spec.slow) { $argv += @('--check', '"slow=node check.js 5000"', '--turn-checks', 'slow') }
        # The user approves what asks, but the card a run denies.
        $argv += '--approve'
        if ($run.spec.role) { $argv += @('--role', $run.spec.role) }
        if ($run.spec.model) { $argv += @('--model', $run.spec.model, '--ledger-seed', "`"$seedFile`"") }
        # Run 16: a third-party service at the fake, its model's window small (Claude Code compacts on that path only, E2).
        if ($run.spec.third) { $argv += @('--third-party', '--model', 'fake-weak', '--provider-models', 'fake-weak', '--provider-window', "$compactWindow") }
    }
    $argv += @('--auth', 'gateway')
    if ($Mutate) { $argv += @('--evidence-off', $Mutate) }
    # The driver and what it starts see an empty profile of the run's own: no runtime reads the user's folders.
    $own = "$Scratch\$($run.id)\profile"
    $envOver = @{ USERPROFILE = "$own\home"; LOCALAPPDATA = "$own\local"; PI_CODING_AGENT_DIR = "$own\pi"; XDG_CONFIG_HOME = "$own\xdg\config"; XDG_DATA_HOME = "$own\xdg\data"; XDG_CACHE_HOME = "$own\xdg\cache"; XDG_STATE_HOME = "$own\xdg\state" }
    foreach ($d in $envOver.Values) { New-Item -ItemType Directory -Force $d | Out-Null }
    $saved = @{}
    foreach ($k in $envOver.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k, 'Process'); [Environment]::SetEnvironmentVariable($k, $envOver[$k], 'Process') }
    try {
        $p = Start-Process $headless -ArgumentList $argv -NoNewWindow -PassThru -WorkingDirectory $Scratch `
            -RedirectStandardOutput "$Scratch\$($run.id).out" -RedirectStandardError "$Scratch\$($run.id).err"
        $null = $p.Handle
    } finally {
        foreach ($k in $envOver.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k], 'Process') }
    }
    if (-not $p.WaitForExit(420000)) { $p.Kill(); throw "$($run.id) did not end" }
    $run.lines = @(Get-Content "$Scratch\$($run.id).out" -Encoding utf8 | Where-Object { $_.StartsWith('{') } | ForEach-Object { $_ | ConvertFrom-Json })
    $run.audit = @(Get-Content "$($run.data)\audit.jsonl" -Encoding utf8 | ForEach-Object { ($_ | ConvertFrom-Json).event })
    $ledger = "$($run.data)\evidence\ledger.jsonl"
    $run.ledger = @(if (Test-Path $ledger) { Get-Content $ledger -Encoding utf8 | ForEach-Object { $_ | ConvertFrom-Json } })
    $run.task = ($run.lines | Where-Object { $_.kind -eq 'task_state' } | Select-Object -First 1).task_id
    $run.verdicts = @($run.lines | Where-Object { $_.kind -eq 'evidence' -and $_.task_id -eq $run.task } | ForEach-Object { $_.verdict })
    # A pipeline run's record (its data folder holds the one run).
    $record = @(Get-ChildItem "$($run.data)\runs\*\run.json" -ErrorAction SilentlyContinue) | Select-Object -First 1
    $run.run = if ($record) { Get-Content $record.FullName -Raw -Encoding utf8 | ConvertFrom-Json }
}
try {
    foreach ($run in $runs) { Invoke-Run $run }
    Start-Sleep -Milliseconds 600
} finally {
    Stop-Process -Id $fake.Id -Force -ErrorAction SilentlyContinue
}
$model = Get-Content $requests -Raw -Encoding utf8 | ConvertFrom-Json

# ----- what each run shows ----------------------------------------------------------------------------------------------
function Main($run) { @($model.requests | Where-Object { $_.run -eq $run.id }) }
function Stops($run) { @(Main $run | Where-Object { $_.reply -and -not ($_.reply | Where-Object { $_ -ne 'text' }) }) }
function Final($run) { $run.verdicts | Select-Object -Last 1 }
function Decisions($run) { @($run.audit | Where-Object { $_.type -eq 'stop_decision' -and $_.task_id -eq $run.task }) }
function Users($run) { @($run.lines | Where-Object { $_.kind -eq 'agent' -and $_.task_id -eq $run.task -and $_.event.kind -eq 'user' } | ForEach-Object { $_.event }) }
function Pushes($run) { @($run.verdicts | Where-Object { $_.decision -eq 'push' -or $_.after_push }) }
function Has($list, $f) { [bool]($list | Where-Object $f) }
# The level a task started with (the audit's `strictness`, §3.5).
function Level($run) { $run.audit | Where-Object { $_.type -eq 'strictness' -and $_.task_id -eq $run.task } | Select-Object -First 1 }

# A check whose expression fails is a FAIL, not the end of the script.
$ErrorActionPreference = 'Continue'
$results = [ordered]@{}
function Check([string] $id, [string] $rt, [string] $what, [bool] $ok) { $results["$id $rt  $what"] = @{ id = $id; ok = $ok } }
foreach ($run in $runs) {
    $rt = $run.rt; $v = $run.verdicts; $f = Final $run; $d = Decisions $run; $m = Main $run
    switch ($run.spec.s) {
        'r1' {
            $pushText = ($m | Where-Object { $_.marks.push } | Select-Object -First 1).text
            Check '1a' $rt 'one push, then one allow' ((@($d | Where-Object { $_.decision -eq 'push' }).Count -eq 1) -and ($d[-1].decision -eq 'allow'))
            Check '1b' $rt 'the push reached the model: src/add.js:1 and unit, no rule id' ([bool]$pushText -and $pushText.Contains('src/add.js:1') -and $pushText.Contains('"unit"') -and -not $pushText.Contains('stub.not_implemented'))
            $unit = $f.checks | Where-Object { $_.id -eq 'unit' }
            Check '1c' $rt 'final: passed, pushes 1, cap 2, unit fresh in the gate lane' (($f.state -eq 'passed') -and ($f.pushes -eq 1) -and ($f.cap -eq 2) -and $unit.fresh -and ($unit.lane -eq 'gate') -and $unit.ok)
            Check '1d' $rt 'tests_pass contradicted at the first stop, backed at the last' ((($v[0].claims | Where-Object { $_.kind -eq 'tests_pass' }).backing -eq 'contradicted') -and (($f.claims | Where-Object { $_.kind -eq 'tests_pass' }).backing -eq 'backed'))
            Check '1e' $rt 'one turn_end for the turn' (@($run.audit | Where-Object { $_.type -eq 'turn_result' -and $_.task_id -eq $run.task }).Count -eq 1)
            Check '1f' $rt 'one ledger unit, first stop dirty, with the runtime' (($run.ledger.Count -eq 1) -and $run.ledger[0].first_dirty -and ($run.ledger[0].runtime -eq $rt) -and $run.ledger[0].runtime_version)
        }
        'r2' {
            Check '2a' $rt 'exactly 2 pushes, then allow' ((@($d | Where-Object { $_.decision -eq 'push' }).Count -eq 2) -and ($d[-1].decision -eq 'allow'))
            Check '2b' $rt 'final gaps, the unit exhausted' (($f.state -eq 'gaps') -and ($run.ledger.Count -ge 1) -and $run.ledger[0].exhausted)
            Check '2c' $rt 'the model saw 3 stops and 6 requests for the turn' (((Stops $run).Count -eq 3) -and ($m.Count -eq 6))
        }
        'r3a' {
            $unit = $f.checks | Where-Object { $_.id -eq 'unit' }
            Check '3a' $rt 'no push; preexisting, baseline failed' ((@($d | Where-Object { $_.decision -eq 'push' }).Count -eq 0) -and ($f.state -eq 'preexisting') -and ($unit.baseline -eq 'failed'))
        }
        'r3b' {
            Check '3b' $rt 'no push; the report accepted unverified; allowed as blocked' ((@($d | Where-Object { $_.decision -eq 'push' }).Count -eq 0) -and ($f.state -eq 'blocked') -and ($f.blocked.proof -eq 'unverified') -and ($f.blocked.kind -eq 'check_failed_before'))
        }
        'r3c' {
            $refused = @($run.audit | Where-Object { $_.type -eq 'blocked_refused' -and $_.why -eq 'passed_at_start' })
            Check '3c' $rt 'the report refused (it passed at the start); pushed again' (($refused.Count -eq 1) -and (@($d | Where-Object { $_.decision -eq 'push' }).Count -eq 2))
        }
        'r4' {
            $first = $m | Where-Object { $_.marks.push } | Select-Object -First 1
            Check '4a' $rt 'the push names the failed edit' ([bool]$first -and $first.text.Contains('failed and was not retried'))
            Check '4b' $rt 'the denied edit is refused and never pushed' ((Has $f.refused { $_.target -like 'tests/add.test.js' }) -and -not ($v | Where-Object { $_.reason -and $_.reason.Contains('add.test.js') }))
            Check '4c' $rt 'final passed, attention 0' (($f.state -eq 'passed') -and ($f.attention -eq 0))
        }
        'r5a' {
            Check '5a' $rt 'one push for a tool call written as text' (@($d | Where-Object { $_.decision -eq 'push' }).Count -eq 1)
            Check '5b' $rt 'the second stop is allowed' ($d[-1].decision -eq 'allow')
        }
        'r5b' { Check '5c' $rt 'markup inside a fenced block: no push' (@($d | Where-Object { $_.decision -eq 'push' }).Count -eq 0) }
        'r6' {
            Check '6a' $rt 'a chat: allowed at once, no_change' (($v.Count -ge 1) -and ($f.state -eq 'no_change') -and ($f.decision -eq 'allow'))
            Check '6b' $rt 'no check ran' (-not ($run.audit | Where-Object { $_.type -eq 'check_run' }))
        }
        'r7' {
            Check '7a' $rt 'stop_released audited' ([bool]($run.audit | Where-Object { $_.type -eq 'stop_released' }))
            Check '7b' $rt 'the next stop allowed, released' (Has $v { $_.released -and $_.decision -eq 'allow' -and $_.turn -eq 1 })
            Check '7c' $rt 'in the second message the stub is pushed again' (Has $v { $_.turn -eq 2 -and $_.decision -eq 'push' })
        }
        'r17' {
            $b = ($run.lines | Where-Object { $_.headless -eq 'also_started' } | Select-Object -First 1).task
            $hit = $f.hits | Where-Object { $_.path -eq 'src/other.js' }
            $unit = $f.checks | Where-Object { $_.id -eq 'unit' }
            Check '17a' $rt 'task A not pushed; B is foreign; B''s stub not A''s; unit shown' ((@($d | Where-Object { $_.decision -eq 'push' }).Count -eq 0) -and ($f.foreign -contains $b) -and [bool]$hit -and -not $hit.by_agent -and ($f.gaps -eq 0))
            $runsOf = @($run.audit | Where-Object { $_.type -eq 'check_run' -and $_.started_ms } | Sort-Object started_ms)
            $overlap = $false
            for ($i = 1; $i -lt $runsOf.Count; $i++) { if ($runsOf[$i].started_ms -lt ($runsOf[$i - 1].started_ms + $runsOf[$i - 1].ms)) { $overlap = $true } }
            Check '17b' $rt 'the two tasks'' checks never overlap' ((@($runsOf | ForEach-Object { $_.task_id } | Where-Object { $_ } | Select-Object -Unique).Count -ge 2) -and -not $overlap)
        }
        'r18' {
            Check '18a' $rt 'a test-config change: no push' (@($d | Where-Object { $_.decision -eq 'push' }).Count -eq 0)
            Check '18b' $rt 'passed with attention 1, the item a test-config change' (($f.state -eq 'passed') -and ($f.attention -eq 1) -and ($f.tests_changed -contains '.mocharc.json'))
        }
        'r19a' {
            $first = $v | Where-Object { $_.turn -eq 1 }
            $sent = @($run.audit | Where-Object { $_.type -eq 'after_stop_sent' })
            Check '19a' $rt 'allowed at once; slow failed after the stop and went back; final passed' (($d[0].decision -eq 'allow') -and (Has $first { $_.after_push }) -and ($sent.Count -eq 1) -and ($f.state -eq 'passed'))
        }
        'r19b' {
            $first = $v | Where-Object { $_.turn -eq 1 } | Select-Object -Last 1
            Check '19b' $rt 'the user wrote: nothing sent, the verdict shows failing' ((-not ($run.audit | Where-Object { $_.type -eq 'after_stop_sent' })) -and ($first.state -eq 'failing'))
            # The second turn changed nothing and took the first one's verdict over before its check ended: it is sent again
            # with the update's facts and stays the task's last verdict (the fix stage).
            $heirs = @($v | Where-Object { $_.turn -eq 2 })
            $followed = @($run.audit | Where-Object { $_.type -eq 'stop_decision_followed' -and $_.task_id -eq $run.task })
            Check '19c' $rt 'the turn that took it over is sent again failing, and stays the last' (($heirs.Count -ge 2) -and ((@($heirs[-1].inherited) -join '.') -eq '1.1') -and ($heirs[-1].state -eq 'failing') -and ($f.turn -eq 2) -and ($followed.Count -eq 1))
        }
        'r20' {
            $hit = $f.hits | Where-Object { $_.path -eq 'src/add.js' -and $_.line -eq 1 }
            Check '20a' $rt 'the second stop allowed; the hit intended, with attention' (($d[-1].decision -eq 'allow') -and [bool]$hit.intended -and ($f.attention -ge 1))
            $destructive = @($f.hits | Where-Object { $_.kind -eq 'destructive' })
            Check '20b' $rt 'destructive for git stash, not for git stash pop' (($destructive.Count -eq 1) -and ($destructive[0].excerpt -eq 'git stash'))
        }
        'r21' {
            $note = $m | Where-Object { $_.text.Contains('still wrong for negative numbers') }
            Check '21a' $rt 'user_rejected audited; the note reached the model' ([bool]($run.audit | Where-Object { $_.type -eq 'user_rejected' }) -and [bool]$note)
            Check '21b' $rt 'the unit''s ledger line has user_rejected (a false green)' ((Has $run.ledger { $_.user_rejected -and $_.final_state -eq 'passed' }))
        }
        'r22a' {
            $pushed = $v | Where-Object { $_.after_push } | Select-Object -First 1
            $got = $m | Where-Object { $_.marks.after } | Select-Object -First 1
            Check '22a' $rt 'no settle; gaps with an after-stop push in its form, naming src/add.js:1' ((-not ($run.audit | Where-Object { $_.type -eq 'stop_decision' -and $_.lane -eq 'gate' })) -and [bool]$pushed -and ($pushed.state -eq 'gaps') -and ($pushed.pushes -eq 1) -and [bool]$got -and $got.text.Contains('src/add.js:1'))
            Check '22b' $rt 'final passed after a second turn_end' (($f.state -eq 'passed') -and (@($run.audit | Where-Object { $_.type -eq 'turn_result' }).Count -ge 2))
        }
        'r22b' {
            Check '22c' $rt 'the user wrote right after the turn: nothing sent, gaps' ((-not ($run.audit | Where-Object { $_.type -eq 'after_stop_sent' })) -and (Has $v { $_.state -eq 'gaps' }))
        }
        # ----- the fix stage -----
        { $_ -in 'r23', 'r23o' } {
            $t2 = @($v | Where-Object { $_.turn -eq 2 })
            $pushed = (($t2 | Select-Object -First 1).decision -eq 'push') -or (Has $t2 { $_.after_push })
            $words = $m | Where-Object { $_.marks.push -or $_.marks.after } | Select-Object -First 1
            Check '23a' $rt 'the second message''s failed edit is on its verdict and goes back' ((Has $t2 { @($_.edit_errors).Count -ge 1 }) -and $pushed -and [bool]$words -and $words.text.Contains('failed and was not retried'))
            Check '23b' $rt 'its destructive git command is listed' (Has $t2 { @($_.hits | Where-Object { $_.rule -eq 'destructive.git' -and $_.excerpt -like 'git checkout*' }).Count -ge 1 })
            $t1 = @($v | Where-Object { $_.turn -eq 1 })
            Check '23c' $rt 'the first turn''s verdict holds none of the second message''s calls' (($t1.Count -ge 1) -and -not (Has $t1 { @($_.edit_errors).Count -ge 1 -or @($_.hits | Where-Object { $_.rule -eq 'destructive.git' }).Count -ge 1 }))
        }
        'r24' {
            $t2 = $v | Where-Object { $_.turn -eq 2 } | Select-Object -First 1
            $unit = $t2.checks | Where-Object { $_.id -eq 'unit' }
            Check '24a' $rt 'no project check: the first message''s pass counts; the second''s failure goes back as the task''s own' ([bool]$unit -and -not $unit.ok -and $unit.passed_in_task -and ($unit.baseline -eq 'unknown') -and ($t2.decision -eq 'push') -and ($f.state -eq 'passed') -and (Has $run.ledger { $_.first_dirty }))
        }
        'r24o' {
            $t2 = $v | Where-Object { $_.turn -eq 2 -and $_.after_push } | Select-Object -First 1
            $unit = $t2.checks | Where-Object { $_.id -eq 'unit' }
            Check '24b' $rt 'within one message: the stub stop''s pass counts; the change that breaks the tests goes back' ([bool]$unit -and -not $unit.ok -and $unit.passed_in_task -and ($unit.baseline -eq 'unknown') -and ($f.state -eq 'passed'))
        }
        'r25' { Check '25a' $rt 'the check''s own runner weakened: listed with the tests changed, never green' (($f.tests_changed -contains 'check.js') -and ($f.attention -ge 1)) }
        # ----- strictness (M6.4) -----
        'r14a' {
            $lv = Level $run
            $u = $run.ledger | Where-Object { $_.task -eq $run.task } | Select-Object -First 1
            Check '14a' $rt 'fake-weak: strict, measured, cap 4; its unit ran strict' (($lv.level -eq 'strict') -and ($lv.why.kind -eq 'measured') -and ($v[0].cap -eq 4) -and ($v[0].level -eq 'strict') -and ($f.level -eq 'strict') -and ($u.level -eq 'strict'))
        }
        'r14b' {
            $lv = Level $run
            Check '14b' $rt 'fake-strong: standard, clean, cap 2' (($lv.level -eq 'standard') -and ($lv.why.kind -eq 'clean') -and ($v[0].cap -eq 2) -and ($f.level -eq 'standard'))
        }
        'r14c' {
            $lv = Level $run
            Check '14c' $rt 'fake-new: standard, cold start' (($lv.level -eq 'standard') -and ($lv.why.kind -eq 'cold_start') -and ($v[0].cap -eq 2))
        }
        'r14d' {
            $lv = Level $run
            $pinned = $run.lines | Where-Object { $_.headless -eq 'control' -and $_.op -eq 'pin' -and $_.before_task } | Select-Object -First 1
            Check '14d' $rt 'fake-weak pinned standard in Claude Code: standard, pinned, cap 2' ([bool]$pinned -and $pinned.ok -and ($lv.level -eq 'standard') -and ($lv.why.kind -eq 'pinned') -and ($lv.why.level -eq 'standard') -and ($v[0].cap -eq 2))
        }
        'r14e' {
            $lv = Level $run
            $cc = $runs | Where-Object { $_.spec.s -eq 'r14a' } | Select-Object -First 1
            $ccStrict = (-not $cc) -or ((Level $cc).level -eq 'strict')
            Check '14e' $rt 'fake-weak on pi: standard, clean, while Claude Code''s stays strict' (($lv.level -eq 'standard') -and ($lv.why.kind -eq 'clean') -and ($lv.key -eq 'pi/anthropic/fake-weak') -and ($v[0].cap -eq 2) -and $ccStrict)
        }
        # ----- loops and compaction (M6.6) -----
        'r15' {
            $notes = @($m | ForEach-Object { $_.notes } | Where-Object { $_ })
            Check '15a' $rt 'a request after the repeated reads holds the loop note (the batch reply)' ([bool]($notes | Where-Object { $_.Contains('calls repeated Read with the same result') }))
            $loop = @($run.lines | Where-Object { $_.kind -eq 'loop' -and $_.task_id -eq $run.task })
            $cut = @($run.audit | Where-Object { $_.type -eq 'turn_result' -and $_.task_id -eq $run.task -and ($_.reason -eq 'interrupted' -or $_.interrupted) })
            # The interrupt is the core's own act, naming the loop (the fix stage); the card counts the ten reads in a row.
            $asked = @($run.audit | Where-Object { $_.type -eq 'task_control' -and $_.task_id -eq $run.task -and $_.op -eq 'interrupt' -and $_.by -eq 'core' -and $_.loop -eq 'repeat' })
            Check '15b' $rt 'a Loop event of ten reads, then the core''s interrupt, audited as the core''s; the turn ends interrupted' (($loop.Count -ge 1) -and ($loop[0].signal.kind -eq 'repeat') -and ($loop[0].signal.n -eq 10) -and ($asked.Count -ge 1) -and ($cut.Count -ge 1))
            Check '15c' $rt 'the paging note, in the second message' ([bool]($notes | Where-Object { $_.Contains('you read src/big.js 12 times in a row') }))
        }
        'r26' {
            $notes = @($m | ForEach-Object { $_.notes } | Where-Object { $_ })
            $went = @($run.lines | Where-Object { $_.kind -eq 'agent' -and $_.task_id -eq $run.task -and $_.event.kind -eq 'carried' -and $_.event.what -eq 'loop' })
            Check '26a' $rt 'no batch context: the loop note goes with the push and is shown under it (carried); final passed' (($went.Count -eq 1) -and [bool]($notes | Where-Object { $_.Contains('calls repeated read with the same result') }) -and ($f.state -eq 'passed'))
        }
        'r16' {
            $compacted = @($run.audit | Where-Object { $_.type -eq 'compacted' -and $_.task_id -eq $run.task })
            Check '16a' $rt 'the compaction audited (compacted), from the compaction event' (($compacted.Count -ge 1) -and ($compacted[0].trigger -eq 'auto') -and [bool](@($run.lines | Where-Object { $_.kind -eq 'compacted' -and $_.task_id -eq $run.task })))
            # The request after the compaction may name no run (its first message is Claude Code's summary): every request is read.
            $briefed = @($model.requests | Where-Object { $_.brief -and $_.brief.Contains("  > KIT:$($run.id) Do the work.") -and $_.brief.Contains("  > $second") })
            Check '16b' $rt 'the request after the compaction holds the core''s brief (the compacted reply), both messages quoted' ($briefed.Count -ge 1)
        }
        # ----- pipeline runs (M6.3) -----
        'r8' {
            $p = $run.run; $loop = @($p.loops)[0]
            $stub = @(@($p.attempts)[0].evidence.hits | Where-Object { $_.rule -eq 'stub.not_implemented' -and $_.path -eq 'src/add.js' -and $_.line -eq 1 })
            Check '8a' $rt 'the stub sends the change back: Loop cause evidence, gaps 1' ([bool]$loop -and ($loop.cause.kind -eq 'evidence') -and ($loop.cause.gaps -eq 1) -and ($loop.cause.open -eq 0) -and ($stub.Count -eq 1))
            $cause = ($m | Where-Object { $_.stage -eq 'implement/2' -and $_.cause } | Select-Object -First 1).cause
            Check '8b' $rt 'round 2''s block names "src/add.js":1, a quoted path' ([bool]$cause -and $cause.Contains('("src/add.js":1)'))
            Check '8c' $rt 'graded green, no gaps_remain' (($p.grade -eq 'green') -and -not ($p.issues | Where-Object { $_.kind -eq 'gaps_remain' }))
        }
        'r8d' {
            $before = (@($run.lines | Where-Object { $_.kind -eq 'run' -and $_.run.state.kind -eq 'awaiting_decision' }) | Select-Object -First 1).run
            $after = $run.lines | Where-Object { $_.headless -eq 'dismissed' } | Select-Object -First 1
            $dismissed = @($run.audit | Where-Object { $_.type -eq 'evidence_dismissed' -and $_.reason -eq 'false_alarm' -and $_.path -eq 'src/add.js' })
            Check '8d' $rt 'one round, the stub kept: red with gaps_remain; dismissed as a false alarm, graded again without it' ([bool]$before -and ($before.grade -eq 'red') -and [bool]($before.issues | Where-Object { $_.kind -eq 'gaps_remain' }) -and [bool]$after -and ($after.grade -ne 'red') -and -not ($after.issues | Where-Object { $_.kind -eq 'gaps_remain' }) -and ($dismissed.Count -eq 1))
        }
        'r9a' {
            $p = $run.run; $loop = @($p.loops)[0]
            Check '9a' $rt 'a partial hand-in goes back: Loop cause evidence, open 1' ([bool]$loop -and ($loop.cause.kind -eq 'evidence') -and ($loop.cause.open -eq 1) -and ($loop.cause.gaps -eq 0))
            $quoted = @($m | Where-Object { $_.stage -eq 'implement/2' -and ($_.results | Where-Object { $_.text.Contains('Open items') -and $_.text.Contains($openItem) }) })
            Check '9b' $rt 'round 2''s inputs quote the open item' ($quoted.Count -ge 1)
        }
        'r9b' {
            $p = $run.run
            Check '9c' $rt 'the same open item again: no third round, declared_open at the decision' ((@($p.attempts).Count -eq 2) -and ($p.round -eq 2) -and [bool]($p.issues | Where-Object { $_.kind -eq 'declared_open' -and $_.n -eq 1 }))
        }
        'r10' {
            $p = $run.run; $why = $p.state.why
            $refused = @($run.audit | Where-Object { $_.type -eq 'blocked_refused' -and $_.why -eq 'passed_at_base' -and $_.kind -eq 'check_failed_before' })
            Check '10a' $rt 'a report naming a check that passed at the base is refused' ($refused.Count -eq 1)
            # The test file's refusal carries the reference the report names: d1, the stage's first refusal, on every runtime.
            # pi's read of the file at its gate is no doubt of its own (item 4): the unattended stage reads it, as on Claude Code.
            $a = @($p.attempts)[0]
            $testRef = (@($a.auto_denied) | Where-Object { $_.target -like '*add.test.js*' -and $_.class -eq 'write' } | Select-Object -First 1).reference
            $first = 'd1'
            Check '10b' $rt 'NeedsYou blocked by the test file''s refusal, proof verified' (($p.state.kind -eq 'needs_you') -and ($why.kind -eq 'blocked') -and ($why.blocked -eq 'denied') -and ($why.proof -eq 'verified') -and ($testRef -eq $first) -and ($a.artifact.body.blocked.reference -eq $testRef))
        }
        'r11' {
            $a = @($run.run.attempts)[0]
            $tool = if ($rt -eq 'pi') { 'ade_submit_change' } else { 'mcp__ade__submit_change' }
            $line = @($m | ForEach-Object { $_.text -split "`n" } | Where-Object { $_.Contains('This stage ends only when you call') }) | Select-Object -First 1
            Check '11a' $rt 'pushed back, then handed in: no stage_nudged' ((-not ($run.audit | Where-Object { $_.type -eq 'stage_nudged' })) -and ($a.end -eq 'submitted'))
            Check '11b' $rt 'the attempt''s stop_pushes is 1' ($a.evidence.stop_pushes -eq 1)
            Check '11c' $rt 'the push names the submit tool as the runtime does, and no question tool' ([bool]$line -and $line.Contains("call $tool.") -and ($line -notmatch 'ask_user|AskUserQuestion|question'))
        }
        'r12' {
            $p = $run.run
            $rev = @($p.attempts | Where-Object { $_.kind -eq 'review' }) | Select-Object -Last 1
            $tst = @($p.attempts | Where-Object { $_.kind -eq 'test' }) | Select-Object -Last 1
            $gates = @($run.audit | Where-Object { $_.type -eq 'submission_refused' })
            $named = @($m | Where-Object { $_.stage -eq 'review/1' -and ($_.results | Where-Object { $_.text.Contains('Read the change first') -and $_.text.Contains('src/add.js lines 1 to 3') -and $_.text.Contains('tests/neg.test.js lines 1 to 2') }) })
            Check '12a' $rt 'the review refused, naming the unread hunks; taken after a ranged read and view_changes' ((@($gates | Where-Object { $_.gate -eq 'review_coverage' -and $_.missing -eq 2 }).Count -eq 1) -and ($named.Count -ge 1) -and [bool]$rev.artifact)
            Check '12b' $rt 'the tester refused without a test change, taken after writing one' ((@($gates | Where-Object { $_.gate -eq 'tester_change' }).Count -eq 1) -and [bool]$tst.artifact -and [bool]($tst.files | Where-Object { $_.path -eq 'tests/neg.test.js' }))
        }
    }
}
Check 'fake' 'all' 'every scripted step rendered' (@($model.failures).Count -eq 0)

if ($Mutate) {
    # Killed: every listed check fails with the switch on.
    $listed = @($results.Values | Where-Object { $mutations[$Mutate].checks -contains $_.id })
    $survived = @($listed | Where-Object { $_.ok })
    foreach ($k in $results.Keys) { if ($mutations[$Mutate].checks -contains $results[$k].id) { Write-Output ("{0}  {1}" -f ($(if ($results[$k].ok) { 'SURVIVED' } else { 'KILLED' })), $k) } }
    $ok = ($listed.Count -gt 0) -and ($survived.Count -eq 0)
    Write-Output ("mutation {0}: {1} ({2} checks)" -f $Mutate, $(if ($ok) { 'killed' } else { 'survived' }), $listed.Count)
    if (-not $ok) { exit 1 }
    exit 0
}
$pass = 0
foreach ($k in $results.Keys) { $ok = $results[$k].ok; if ($ok) { $pass++ }; Write-Output ("{0}  {1}" -f ($(if ($ok) { 'PASS' } else { 'FAIL' })), $k) }
Write-Output "$pass/$($results.Count) passed"
foreach ($run in $runs) {
    Write-Output ("--- {0}: verdicts {1}; model requests {2}" -f $run.id, (($run.verdicts | ForEach-Object { "$($_.turn).$($_.stop):$($_.decision)/$($_.state)$(if ($_.after_push) { '+after' })" }) -join ' '), @(Main $run).Count)
}
# The time a stop took (stop_decision's ms: from the request to the decision, the after lane's to its update), by
# runtime and lane, cut turns left out.
Write-Output "--- median stop time (ms)"
foreach ($rt in @($runs | ForEach-Object { $_.rt } | Select-Object -Unique)) {
    foreach ($lane in @('gate', 'after')) {
        $ms = @($runs | Where-Object { $_.rt -eq $rt } | ForEach-Object { $_.audit } | Where-Object { $_.type -eq 'stop_decision' -and $_.lane -eq $lane -and -not $_.cut -and $null -ne $_.ms } | ForEach-Object { [int]$_.ms } | Sort-Object)
        if ($ms.Count) { Write-Output ("{0} {1}: median {2} over {3} stops (min {4}, max {5})" -f $rt, $lane, $ms[[int][Math]::Floor(($ms.Count - 1) / 2)], $ms.Count, $ms[0], $ms[-1]) }
    }
}
if ($pass -ne $results.Count) { exit 1 }
