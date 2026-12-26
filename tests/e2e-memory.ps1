# End-to-end test for project memory, roles and checks, with a scripted fake model (no real key,
# no model traffic leaves the machine). Two tasks on the same project and data folder:
#   1. reviewer: searches memory, runs the project's check, proposes a note, tries to write a
#      file and to write through the shell (both must be refused by policy, without asking),
#      then reads the changes with view_changes (the worktree is a git repository whose config
#      plants a clean filter that the core's git must not run).
#   2. implementer: only shows what its prompt carried over from task 1 (the handoff's recorded
#      facts; its agent summary waits for the user's confirmation and is not carried, CONF-11).
# Usage: powershell -File tests\e2e-memory.ps1 -Scratch <empty folder>
param([Parameter(Mandatory)] [string] $Scratch, [int] $Port = 18557)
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
$Scratch = (Get-Item $Scratch).FullName
$wt = Join-Path $Scratch 'mem-worktree'
$data = Join-Path $Scratch 'mem-data'
# Node removes what a run left: Claude Code's cache names folders after the working folder, past Windows PowerShell's
# path limit (C9).
foreach ($d in @($wt, $data)) { & node -e "require('fs').rmSync(process.argv[1], { recursive: true, force: true })" $d }
New-Item -ItemType Directory -Force $wt, "$wt\src", $data | Out-Null
Set-TestPin $data
Set-Content "$wt\check.js" "console.log('UNIT-CHECK-OK'); process.exit(0);" -Encoding ascii
# A git repository (in the scratch folder) with one changed file and a clean filter planted in
# its config: view_changes must show the change, and the core's git must not run the filter (F4).
Set-Content "$wt\src\lib.js" "export const add = (a, b) => a + b;" -Encoding ascii
function Invoke-TestGit {
    $ErrorActionPreference = 'Continue'
    & git -C $wt -c core.autocrlf=false -c user.name=E2E -c user.email=e2e@example.invalid @args 2>$null
    if ($LASTEXITCODE -ne 0) { throw "git $args failed" }
}
Invoke-TestGit init -q
Invoke-TestGit add -A
Invoke-TestGit commit -q -m init
Add-Content "$wt\src\lib.js" "// VIEW-CHANGES-MARKER-5" -Encoding ascii
$pwned = Join-Path $Scratch 'PWNED-FILTER'
Add-Content "$wt\.git\config" ("[filter `"evil`"]`n`tclean = `"echo x > '" + ($pwned -replace '\\', '/') + "'; cat`"`n`trequired = true") -Encoding ascii
Set-Content "$wt\.gitattributes" "* filter=evil" -Encoding ascii

$bytes = New-Object byte[] 12; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$env:ADE_FAKE_KEY = 'sk-ant-fake-e2e-' + (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
$env:FAKE_EXPECT_KEY = $env:ADE_FAKE_KEY
$env:FAKE_WORKTREE = $wt

& cargo build -q -j 1 --offline -p ade-core --bin ade-headless --manifest-path "$ade\Cargo.toml"
if ($LASTEXITCODE -ne 0) { throw 'build failed' }
$fake = Start-Process node -ArgumentList "`"$ade\tests\fake-memory.mjs`"", $Port -RedirectStandardOutput "$Scratch\mem-fake.out" -RedirectStandardError "$Scratch\mem-fake.err" -NoNewWindow -PassThru
Start-Sleep -Milliseconds 800

function Invoke-Headless([string] $name, [string[]] $more) {
    $argv = @('--worktree', "`"$wt`"", '--data', "`"$data`"", '--upstream', "http://127.0.0.1:$Port", '--api-key-env', 'ADE_FAKE_KEY', '--prompt', '"Review the project."') + $more
    $p = Start-Process "$ade\target\debug\ade-headless.exe" -NoNewWindow -PassThru -ArgumentList $argv `
        -RedirectStandardOutput "$Scratch\$name.out" -RedirectStandardError "$Scratch\$name.err"
    $null = $p.Handle
    if (-not $p.WaitForExit(180000)) { Stop-Process -Id $p.Id -Force; Write-Output "TIMEOUT $name" }
}
try {
    Invoke-Headless 'mem-run1' @('--role', 'reviewer', '--check', '"unit=node check.js"', '--memory', '"SEEDED-MEMORY-42: unit tests run with the unit check, not npm test"')
    Invoke-Headless 'mem-run2' @('--role', 'implementer')
}
finally {
    Stop-Process -Id $fake.Id -Force -ErrorAction SilentlyContinue
    Remove-Item Env:ADE_FAKE_KEY, Env:FAKE_EXPECT_KEY, Env:FAKE_WORKTREE -ErrorAction SilentlyContinue
}

$events = Get-Content "$Scratch\mem-run1.out" -Encoding utf8 | ForEach-Object { $_ | ConvertFrom-Json }
$model = Get-Content "$Scratch\mem-fake.out" -Encoding utf8 | ForEach-Object { $_ | ConvertFrom-Json } | Where-Object { $_.n }
$r1 = @($model | Where-Object { $_.role -eq 'reviewer' -and $null -ne $_.step })
$r2 = @($model | Where-Object { $_.role -eq 'implementer' -and $null -ne $_.step })
$step = { param($i) $r1 | Where-Object { $_.step -eq $i } | Select-Object -First 1 }
$resolved = $events | Where-Object { $_.kind -eq 'permission_resolved' }
$store = Get-Content "$data\memory.json" -Raw -Encoding utf8 | ConvertFrom-Json
$proposal = $store.memories | Where-Object { $_.text -like 'PROPOSED-NOTE-7*' }
$handoff = @($store.memories | Where-Object { $_.kind -eq 'handoff' }) | Select-Object -First 1
$audit = Get-Content "$data\audit.jsonl" -Encoding utf8 | ForEach-Object { ($_ | ConvertFrom-Json).event }

$checks = [ordered]@{
    'model got the real key; task token never leaked'          = ($model.Count -gt 0) -and -not ($model | Where-Object { -not $_.key_ok -or $_.token_leaked })
    'task 1 prompt: seeded note, quoted as data'               = [bool]((& $step 0) | Where-Object { $_.sys_memory_block -and $_.sys_seeded -and $_.sys_data_not_instructions })
    'Secure ADE tools offered (search, propose, check)'        = ((& $step 0).ade_tools -join ',') -match 'memory_search' -and ((& $step 0).ade_tools -join ',') -match 'memory_propose' -and ((& $step 0).ade_tools -join ',') -match 'run_check'
    'memory_search returned the seeded note'                   = [bool]((& $step 1).last_result.text -match 'SEEDED-MEMORY-42')
    'run_check allowed by policy, run by the core, passed'     = [bool]($resolved | Where-Object { $_.tool -eq 'mcp__ade__run_check' -and $_.decision -eq 'allow' -and $_.by -eq 'policy' }) -and ((& $step 2).last_result.text -match 'passed') -and ((& $step 2).last_result.text -match 'UNIT-CHECK-OK') -and -not (& $step 2).last_result.is_error
    'proposal stored pending, flagged, with its source task'   = ($proposal.status -eq 'pending') -and ($proposal.flags -contains 'command') -and ($proposal.source.by -eq 'agent') -and [bool]$proposal.source.task_id
    # MR.5 (docs/runtime-spec.md section 10.1 item 13): a read-only role's task has no write tools at all (init.restrictions),
    # so the reviewer's Write is refused by Claude Code itself, never decided by the core.
    'reviewer Write: no such tool, nothing decided'            = (& $step 4).last_result.is_error -and ((& $step 4).last_result.text -match 'No such tool available') -and -not ($resolved | Where-Object { $_.tool -eq 'Write' }) -and
        [bool]($audit | Where-Object { $_.type -eq 'task_runtime' -and (@($_.restrictions.off) -contains 'write') })
    'reviewer shell write refused by policy, never asked'      = [bool]($resolved | Where-Object { $_.tool -eq 'Bash' -and $_.decision -eq 'deny' -and $_.by -eq 'policy' }) -and -not ($events | Where-Object { $_.kind -eq 'permission' })
    'no file written by the reviewer'                          = -not (Test-Path "$wt\src\app.js") -and -not (Test-Path "$wt\hacked.txt")
    'view_changes allowed, core diff shown, repo filter not run' = [bool]($resolved | Where-Object { $_.tool -eq 'mcp__ade__view_changes' -and $_.decision -eq 'allow' -and $_.by -eq 'policy' }) -and ((& $step 6).last_result.text -match 'M src/lib\.js') -and ((& $step 6).last_result.text -match 'VIEW-CHANGES-MARKER-5') -and -not (& $step 6).last_result.is_error -and -not (Test-Path $pwned)
    # The core's denials: the shell write (the Write never reached it, MR.5).
    'handoff recorded: check result, denials, agent summary'   = ($handoff.status -eq 'active') -and ($handoff.handoff.checks[0].id -eq 'unit') -and $handoff.handoff.checks[0].ok -and ($handoff.handoff.denied -ge 1) -and ($handoff.handoff.summary -match 'SUMMARY-MARKER-9')
    'task 2 prompt: handoff facts from task 1, its words held back until confirmed' = [bool]($r2 | Where-Object { $_.sys_handoff_check }) -and -not ($r2 | Where-Object { $_.sys_handoff_summary })
    'task 2 prompt: seeded note again, pending note withheld'  = [bool]($r2 | Where-Object { $_.sys_seeded }) -and -not ($r2 | Where-Object { $_.sys_pending })
    'audit has check_run, memory_proposed, handoff_written'    = [bool]($audit | Where-Object { $_.type -eq 'check_run' -and $_.ok }) -and [bool]($audit | Where-Object { $_.type -eq 'memory_proposed' }) -and [bool]($audit | Where-Object { $_.type -eq 'handoff_written' })
    'audit chain verifies after both runs'                     = [bool](Select-String -Path "$Scratch\mem-run2.err" -Pattern 'audit verify: ok=true' -Quiet)
}
$pass = 0
foreach ($k in $checks.Keys) { $ok = $checks[$k]; if ($ok) { $pass++ }; Write-Output ("{0}  {1}" -f ($(if ($ok) { 'PASS' } else { 'FAIL' })), $k) }
Write-Output "$pass/$($checks.Count) passed"
Write-Output "`n--- model requests"; $model | ForEach-Object { "#$($_.n) role=$($_.role) step=$($_.step) tools=$($_.ade_tools -join ',') mem=$($_.sys_memory_block) last=$(if ($_.last_result) { $_.last_result.text.Substring(0, [Math]::Min(110, $_.last_result.text.Length)) -replace "`n", ' ' })" }
Write-Output "`n--- policy decisions (task 1)"; $resolved | ForEach-Object { "$($_.tool) -> $($_.decision) by $($_.by)  $($_.reason)" }
Write-Output "`n--- driver stderr"; Get-Content "$Scratch\mem-run1.err", "$Scratch\mem-run2.err" -Encoding utf8 | Select-Object -Last 8
