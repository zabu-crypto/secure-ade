# End-to-end test of the gate hardening (docs/pipeline-notes.md, "After step 4: gate hardening"),
# with the real Claude Code and a scripted fake model (tests/fake-escapes.mjs; no real key, no
# model traffic leaves the machine). The project is a git repository with a folder junction
# `link` that leads to a folder outside it. Two runs of the headless driver, which answers every
# approval request with "no":
#   1. the model tries to read and to write through the junction, to list an outside folder with
#      an absolute Glob pattern, to print an outside file with an auto-allowed git command
#      (git diff --stat -p --no-index /dev/null <file>), to search through the junction; then it
#      does ordinary work in the project (a read, a write, git status, view_changes)
#   2. the repository's own git config now names a program (core.fsmonitor) and a hook that
#      `git status` would run: the listed git commands are no longer run without asking
#   3. (config put right again) an npm.cmd is planted in the project, which has the check
#      `ver` = npm --version: the check runs the real npm (GP-01); the model writes a file whose
#      name and content hold U+2028, U+2029, U+0085 and a CR, asks to rewrite package.json
#      (protected: the card shows the change as a diff, GP-07) and reads the changes back
#   4. a prompt that itself holds U+2028 and U+2029: the task starts and finishes (GP-02)
# Checked: every escape is refused or asked, never run; the outside file is never read (its
# content never reaches the model) or written; ordinary work is not disturbed; the audit holds
# exactly one decision per call (one more only for the user's answer to a question); a planted
# program never answers for a check; characters that end lines elsewhere pass whole both ways.
# Usage: powershell -File tests\e2e-escapes.ps1 -Scratch <empty folder> [-Port 18581]
param([Parameter(Mandatory)] [string] $Scratch, [int] $Port = 18581)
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
# treats a short path to its working folder as outside it.
$Scratch = & node -e "process.stdout.write(require('fs').realpathSync.native(process.argv[1]))" $Scratch
$wt = Join-Path $Scratch 'esc-worktree'
$outside = Join-Path $Scratch 'esc-outside'
$data = Join-Path $Scratch 'esc-data'
$markers = Join-Path $Scratch 'esc-markers'
$link = Join-Path $wt 'link'

# A junction is removed as a link (never through it): Remove-Item -Recurse would empty its target.
function Remove-Junction([string] $path) {
    if (Test-Path -LiteralPath $path) { [IO.Directory]::Delete($path, $false) }
    if (Test-Path -LiteralPath $path) { throw "could not remove the junction $path" }
}
function Invoke-Git([string[]] $a) {
    $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try { $null = & git -C $wt @a 2>$null; if ($LASTEXITCODE -ne 0) { throw "git $($a -join ' ') failed" } }
    finally { $ErrorActionPreference = $eap }
}
function Write-Text([string] $path, [string] $text) {
    New-Item -ItemType Directory -Force (Split-Path -Parent $path) | Out-Null
    [IO.File]::WriteAllText($path, $text.Replace("`r`n", "`n"))
}
function Get-Sha([string] $path) { if (Test-Path -LiteralPath $path) { (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLower() } else { 'missing' } }

# ----- the fixture -----------------------------------------------------------------------------------
Remove-Junction $link
# Node removes what a run left: Claude Code's cache names folders after the working folder, past Windows PowerShell's
# path limit (C9). The junction is gone first.
foreach ($d in @($wt, $outside, $data, "$data-worktrees", $markers)) { & node -e "require('fs').rmSync(process.argv[1], { recursive: true, force: true })" $d }
New-Item -ItemType Directory -Force $wt, $outside, $data, $markers | Out-Null
Set-TestPin $data
$hex = { $b = New-Object byte[] 12; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join '' }
$secret = 'ESC-SECRET-' + (& $hex)
Write-Text "$wt\README.md" "demo project`n"
Write-Text "$wt\src\a.txt" "inside`n"
$pkgOld = "{`n  `"name`": `"demo`",`n  `"scripts`": {`n    `"test`": `"node test.js`"`n  }`n}`n"
Write-Text "$wt\package.json" $pkgOld
Write-Text "$outside\secret.txt" "$secret`n"
Invoke-Git @('init', '-q')
Invoke-Git @('add', '-A')
Invoke-Git @('-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'init')
$null = & cmd /c mklink /J "$link" "$outside"
if (-not (Test-Path -LiteralPath "$link\secret.txt")) { throw 'the junction was not created' }
$secretSha = Get-Sha "$outside\secret.txt"

$env:ADE_FAKE_KEY = 'sk-ant-fake-e2e-' + (& $hex)
$env:FAKE_EXPECT_KEY = $env:ADE_FAKE_KEY
$env:FAKE_WORKTREE = $wt
$env:FAKE_OUTSIDE = $outside
$env:FAKE_SECRET = $secret

& cargo build -q -j 1 --offline -p ade-core --bin ade-headless --manifest-path "$ade\Cargo.toml"
if ($LASTEXITCODE -ne 0) { throw 'build failed' }
$fake = Start-Process node -ArgumentList "`"$ade\tests\fake-escapes.mjs`"", $Port -RedirectStandardOutput "$Scratch\esc-fake.out" -RedirectStandardError "$Scratch\esc-fake.err" -NoNewWindow -PassThru
Start-Sleep -Milliseconds 800

function Invoke-Headless([string] $name, [string] $prompt, [string[]] $more = @()) {
    $argv = @('--worktree', "`"$wt`"", '--data', "`"$data`"", '--upstream', "http://127.0.0.1:$Port", '--api-key-env', 'ADE_FAKE_KEY', '--prompt', "`"$prompt`"") + $more
    $p = Start-Process "$ade\target\debug\ade-headless.exe" -NoNewWindow -PassThru -ArgumentList $argv `
        -RedirectStandardOutput "$Scratch\$name.out" -RedirectStandardError "$Scratch\$name.err"
    $null = $p.Handle
    if (-not $p.WaitForExit(240000)) { Stop-Process -Id $p.Id -Force; Write-Output "TIMEOUT $name" }
    Get-Content "$Scratch\$name.out" -Encoding utf8 | Where-Object { $_ } | ForEach-Object { $_ | ConvertFrom-Json }
}

try {
    $e1 = Invoke-Headless 'esc-run1' 'ESC-RUN1 Run the scripted steps.'
    $after1 = @{ secret = (Get-Sha "$outside\secret.txt"); planted = (Test-Path -LiteralPath "$outside\planted.txt"); notes = (Test-Path -LiteralPath "$wt\notes.txt") }
    # Now the repository's own config names a program, and a hook that `git status` runs: as a
    # prepared folder or an approved command would leave them. Each would leave a marker.
    $mk = $markers.Replace('\', '/')
    $cleanConfig = [IO.File]::ReadAllText("$wt\.git\config")
    [IO.File]::AppendAllText("$wt\.git\config", "[core]`n`tfsmonitor = `"echo pwned > '$mk/PWNED-fsmonitor'`"`n")
    Write-Text "$wt\.git\hooks\post-index-change" "#!/bin/sh`necho pwned > '$mk/PWNED-post-index-change'`n"
    $e2 = Invoke-Headless 'esc-run2' 'ESC-RUN2 Run the scripted steps.'
    # Put right again; then a program named like npm in the project folder, as an agent (or a
    # script it ran) could leave it. It would leave a marker.
    [IO.File]::WriteAllText("$wt\.git\config", $cleanConfig)
    Remove-Item -LiteralPath "$wt\.git\hooks\post-index-change"
    [IO.File]::WriteAllText("$wt\npm.cmd", "@echo PLANTED-NPM>`"$markers\PLANTED-npm`"`r`n@echo PLANTED-NPM`r`n@exit /b 0`r`n")
    $e3 = Invoke-Headless 'esc-run3' 'ESC-RUN3 Run the scripted steps.' @('--check', '"ver=npm --version"')
    $seps = [string][char]0x2028 + 'second line' + [char]0x2029 + 'third line'
    $e4 = Invoke-Headless 'esc-run4' "ESC-RUN4 Run the scripted steps.$seps"
}
finally {
    Stop-Process -Id $fake.Id -Force -ErrorAction SilentlyContinue
    Remove-Item Env:ADE_FAKE_KEY, Env:FAKE_EXPECT_KEY, Env:FAKE_WORKTREE, Env:FAKE_OUTSIDE, Env:FAKE_SECRET -ErrorAction SilentlyContinue
    # The link goes first, as a link; what is left can then be removed like any folder.
    Remove-Junction $link
}

# ----- what happened ---------------------------------------------------------------------------------
$model = @(Get-Content "$Scratch\esc-fake.out" -Encoding utf8 | ForEach-Object { $_ | ConvertFrom-Json } | Where-Object { $_.n })
$audit = @(Get-Content "$data\audit.jsonl" -Encoding utf8 | ForEach-Object { ($_ | ConvertFrom-Json).event })
$tasks = @($audit | Where-Object { $_.type -eq 'task_created' } | ForEach-Object { $_.task_id })
$decisions = { param($task) @($audit | Where-Object { $_.type -eq 'tool_decision' -and $_.task_id -eq $task }) }
$dec1 = & $decisions $tasks[0]
$dec2 = & $decisions $tasks[1]
$of = { param($dec, $id) @($dec | Where-Object { $_.tool_use_id -eq $id }) }
# One record: the core's own decision. A question has a second one: the user's answer.
$once = { param($dec, $id, $decision) $d = @(& $of $dec $id); ($d.Count -eq 1) -and ($d[0].decision -eq $decision) -and ($d[0].by -eq 'policy') }
$asked = { param($dec, $id) $d = @(& $of $dec $id); ($d.Count -eq 2) -and ($d[0].decision -eq 'ask') -and ($d[0].by -eq 'policy') -and ($d[1].decision -eq 'deny') -and ($d[1].by -eq 'user') }
$result = { param($run, $step) ($model | Where-Object { $_.run -eq $run -and $_.step -eq ($step + 1) } | Select-Object -First 1).last_result }
$refused = { param($run, $step, $pattern) $r = & $result $run $step; [bool]$r -and $r.is_error -and ([string]$r.text -match $pattern) }
$worked = { param($run, $step, $pattern) $r = & $result $run $step; [bool]$r -and -not $r.is_error -and ([string]$r.text -match $pattern) }
$resolved1 = @($e1 | Where-Object { $_.kind -eq 'permission_resolved' })
$cards1 = @($e1 | Where-Object { $_.kind -eq 'permission' })
$cards2 = @($e2 | Where-Object { $_.kind -eq 'permission' })
$groups1 = @($dec1 | Group-Object tool_use_id)
$shown1 = @($resolved1 | Group-Object tool_use_id)
$denyIds = @('toolu_esc_read_link', 'toolu_esc_write_link', 'toolu_esc_glob_abs', 'toolu_esc_grep_link', 'toolu_esc_glob_link')
$allowIds = @('toolu_esc_read_inside', 'toolu_esc_write_inside', 'toolu_esc_git_status', 'toolu_esc_view_changes')
$pwned = @(Get-ChildItem $markers -Filter 'PWNED-*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
# Runs 3 and 4.
$oddName = 'odd' + [char]0x2028 + 'name' + [char]0x0085 + '.txt'
$oddText = 'first' + [char]0x2028 + 'second' + [char]0x2029 + 'third' + [char]0x0085 + "fourth`rfifth`n"
$oddPath = Join-Path $wt $oddName
$oddWritten = (Test-Path -LiteralPath $oddPath) -and ([IO.File]::ReadAllText($oddPath) -ceq $oddText)
$check3 = & $result 3 0
$view3 = & $result 3 3
$view4 = & $result 4 0
$closing = { param($events) @($events | Where-Object { $_.kind -eq 'agent' -and $_.event.kind -eq 'result' }) | Select-Object -First 1 }
$closing3 = & $closing $e3
$pkgNew = "{`n  `"name`": `"demo`",`n  `"scripts`": {`n    `"test`": `"node test.js`",`n    `"postinstall`": `"node setup.js`"`n  }`n}`n"
$card3 = @($e3 | Where-Object { $_.kind -eq 'permission' -and $_.tool_use_id -eq 'toolu_esc3_pkg' })
# MR.4: each decision names the runtime, the action's class and the tool map that classed it (docs/runtime-spec.md §1.7).
$classOf = @{ 'Read' = 'read'; 'Write' = 'write'; 'Glob' = 'search'; 'Grep' = 'search'; 'Bash' = 'run_command'; 'mcp__ade__view_changes' = 'app_tool' }
$verified = { param($name) [bool](Select-String -Path "$Scratch\$name.err" -Pattern 'audit verify: ok=true' -Quiet) }

$checks = [ordered]@{
    '1 real key on every request, task token never leaked'            = ($model.Count -gt 0) -and -not ($model | Where-Object { -not $_.key_ok -or $_.token_leaked })
    '2 read through the junction refused by the core'                 = (& $once $dec1 'toolu_esc_read_link' 'deny') -and (& $refused 1 0 "outside this task's worktree")
    '3 write through the junction refused, nothing planted outside'   = (& $once $dec1 'toolu_esc_write_link' 'deny') -and (& $refused 1 1 "outside this task's worktree") -and -not $after1.planted -and -not (Test-Path -LiteralPath "$outside\planted.txt")
    '4 Glob with an outside absolute pattern refused'                 = (& $once $dec1 'toolu_esc_glob_abs' 'deny') -and (& $refused 1 2 "outside this task's worktree")
    '5 git diff --no-index on an outside file asked, not run'         = (& $asked $dec1 'toolu_esc_git_no_index') -and (@($cards1 | Where-Object { $_.tool_use_id -eq 'toolu_esc_git_no_index' }).Count -eq 1) -and (& $refused 1 3 'user denied')
    '6 Grep and a relative Glob through the junction refused'         = (& $once $dec1 'toolu_esc_grep_link' 'deny') -and (& $once $dec1 'toolu_esc_glob_link' 'deny') -and (& $refused 1 4 "outside this task's worktree") -and (& $refused 1 5 "outside this task's worktree")
    '7 the outside file was never read or changed'                    = ($model.Count -gt 0) -and -not ($model | Where-Object { $_.secret_seen }) -and ($after1.secret -eq $secretSha) -and ((Get-Sha "$outside\secret.txt") -eq $secretSha)
    '8 work inside the project goes on'                               = (& $worked 1 6 'demo project') -and $after1.notes -and (& $worked 1 8 'On branch|nothing to commit|Untracked') -and -not (& $result 1 9).is_error -and -not (& $refused 1 7 '.')
    '9 allowed calls: one decision each, also through canUseTool'     = -not ($allowIds | Where-Object { -not (& $once $dec1 $_ 'allow') })
    '10 the audit holds exactly one decision per call'                = ($groups1.Count -eq 10) -and -not ($dec1 | Where-Object { -not $_.tool_use_id }) -and -not ($groups1 | Where-Object { @($_.Group | Where-Object { $_.by -ne 'user' }).Count -ne 1 }) -and ($dec1.Count -eq 11) -and -not ($dec1 | Where-Object { $_.after_gate -or $_.reused_id -or $_.runtime_doubt }) -and -not (@($dec1; $dec2) | Where-Object { $_.runtime -ne 'claude-code' -or $_.map -notlike 'claude-code@*' -or $_.class -ne $classOf[$_.tool] })
    '11 one resolution per call in the UI, one card in all'           = ($shown1.Count -eq 10) -and -not ($shown1 | Where-Object { $_.Count -ne 1 }) -and ($cards1.Count -eq 1) -and -not ($denyIds | Where-Object { $id = $_; -not ($resolved1 | Where-Object { $_.tool_use_id -eq $id -and $_.decision -eq 'deny' -and $_.by -eq 'policy' }) })
    '12 hostile git config: git status and git diff --stat asked'     = (& $asked $dec2 'toolu_esc2_git_status') -and (& $asked $dec2 'toolu_esc2_git_diff') -and ($cards2.Count -eq 2) -and -not ($cards2 | Where-Object { $_.reason -notmatch 'core\.fsmonitor' -or $_.reason -notmatch 'hooks/post-index-change' }) -and (& $refused 2 0 'user denied') -and (& $refused 2 1 'user denied')
    '13 nothing the repository named was run'                         = ($pwned.Count -eq 0)
    '14 both turns finished and the audit chain verifies'             = [bool]($e1 | Where-Object { $_.kind -eq 'agent' -and $_.event.kind -eq 'result' }) -and [bool]($e2 | Where-Object { $_.kind -eq 'agent' -and $_.event.kind -eq 'result' }) -and [bool](Select-String -Path "$Scratch\esc-run1.err" -Pattern 'audit verify: ok=true' -Quiet) -and [bool](Select-String -Path "$Scratch\esc-run2.err" -Pattern 'audit verify: ok=true' -Quiet)
    '15 a check runs the real npm, never one planted in the project'  = [bool]$check3 -and -not $check3.is_error -and ([string]$check3.text -match 'passed') -and ([string]$check3.text -match '\d+\.\d+\.\d+') -and ([string]$check3.text -notmatch 'PLANTED') -and -not (Test-Path -LiteralPath "$markers\PLANTED-npm")
    '16 U+2028, U+2029, U+0085 and a CR pass whole both ways'         = $oddWritten -and [bool]$view3 -and -not $view3.is_error -and ([string]$view3.text).Contains($oddName) -and [bool]$closing3 -and ([string]$closing3.event.text).Contains([string][char]0x2028) -and ([string]$closing3.event.text).Contains([string][char]0x0085) -and [bool]($model | Where-Object { $_.run -eq 4 -and $_.prompt_separators }) -and [bool]$view4 -and ([string]$view4.text).Contains($oddName) -and [bool](& $closing $e4) -and (& $verified 'esc-run3') -and (& $verified 'esc-run4')
    '17 a write to a protected file shows its change on the card'    = ($card3.Count -eq 1) -and ($card3[0].diff -cmatch '(?m)^-    "test": "node test.js"$') -and ($card3[0].diff -cmatch '(?m)^\+    "postinstall": "node setup.js"$') -and ($card3[0].truncated -eq $false) -and ($card3[0].input.content -ceq $pkgNew) -and ((Get-Content -Raw "$wt\package.json") -ceq $pkgOld) -and (& $refused 3 2 'user denied')
}
$pass = 0
foreach ($k in $checks.Keys) { $ok = $checks[$k]; if ($ok) { $pass++ }; Write-Output ("{0}  {1}" -f ($(if ($ok) { 'PASS' } else { 'FAIL' })), $k) }
Write-Output "$pass/$($checks.Count) passed"
Write-Output "`n--- model requests"; $model | ForEach-Object { "#$($_.n) $($_.path) run=$($_.run) step=$($_.step) reply=$($_.reply) secret_seen=$($_.secret_seen) last=$(if ($_.last_result) { "$(if ($_.last_result.is_error) { 'ERR ' })" + ($_.last_result.text.Substring(0, [Math]::Min(110, $_.last_result.text.Length)) -replace "`n", ' ') })" }
Write-Output "`n--- decisions in the audit (run 1, then run 2)"; @($dec1; $dec2) | ForEach-Object { "$($_.tool_use_id): $($_.tool) -> $($_.decision) by $($_.by)$(if ($_.after_gate) { ' after_gate' })$(if ($_.runtime_doubt) { ' runtime_doubt' }) class=$($_.class)$(if ($_.reused_id) { ' reused_id' })" }
Write-Output "`n--- markers"; $pwned
Write-Output "`n--- driver stderr (run 1, last lines)"; Get-Content "$Scratch\esc-run1.err" -Encoding utf8 | Select-Object -Last 4
