# End-to-end test for plans, phase rules and gates, with a scripted fake model (no real key, no
# model traffic leaves the machine). Seven runs of the headless driver on one project:
#   1. planner proposes a plan (a bad one first, which must come back as an error)
#   2. the user accepts it; an implementer works on "Write spec" in the read-only Design phase:
#      its Write is refused, the item's check passes, so the core marks the item done
#   3. a task on "Build API" is refused: its phase has not started
#   4. a tester task is refused: the Design phase only allows other roles
#   5. the gate runs its check in the project folder and is passed; Build becomes active
#   6. an implementer on "Build API" runs both checks, then writes a file: the item stays open
#   7. the Build gate runs; with the item open it does not pass, and passing it is refused
# Usage: powershell -File tests\e2e-plan.ps1 -Scratch <empty folder>
param([Parameter(Mandatory)] [string] $Scratch, [int] $Port = 18561)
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
$wt = Join-Path $Scratch 'plan-worktree'
$data = Join-Path $Scratch 'plan-data'
# Node removes what a run left: Claude Code's cache names folders after the working folder, past Windows PowerShell's
# path limit (C9).
foreach ($d in @($wt, $data)) { & node -e "require('fs').rmSync(process.argv[1], { recursive: true, force: true })" $d }
New-Item -ItemType Directory -Force $wt, $data | Out-Null
Set-TestPin $data
Set-Content "$wt\check.js" "console.log('UNIT-CHECK-OK'); process.exit(0);" -Encoding ascii
Set-Content "$wt\lint.js" "console.log('LINT-OK'); process.exit(0);" -Encoding ascii

$bytes = New-Object byte[] 12; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$env:ADE_FAKE_KEY = 'sk-ant-fake-e2e-' + (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
$env:FAKE_EXPECT_KEY = $env:ADE_FAKE_KEY
$env:FAKE_WORKTREE = $wt

& cargo build -q -j 1 --offline -p ade-core --bin ade-headless --manifest-path "$ade\Cargo.toml"
if ($LASTEXITCODE -ne 0) { throw 'build failed' }
$fake = Start-Process node -ArgumentList "`"$ade\tests\fake-plan.mjs`"", $Port -RedirectStandardOutput "$Scratch\plan-fake.out" -RedirectStandardError "$Scratch\plan-fake.err" -NoNewWindow -PassThru
Start-Sleep -Milliseconds 800

function Invoke-Headless([string] $name, [string[]] $more) {
    $argv = @('--worktree', "`"$wt`"", '--data', "`"$data`"", '--upstream', "http://127.0.0.1:$Port", '--api-key-env', 'ADE_FAKE_KEY', '--prompt', '"Do the work."') + $more
    $p = Start-Process "$ade\target\debug\ade-headless.exe" -NoNewWindow -PassThru -ArgumentList $argv `
        -RedirectStandardOutput "$Scratch\$name.out" -RedirectStandardError "$Scratch\$name.err"
    $null = $p.Handle
    if (-not $p.WaitForExit(180000)) { Stop-Process -Id $p.Id -Force; Write-Output "TIMEOUT $name" }
    Get-Content "$Scratch\$name.out" -Encoding utf8 | Where-Object { $_ } | ForEach-Object { $_ | ConvertFrom-Json }
}
function Get-Plan { (Get-Content "$data\memory.json" -Raw -Encoding utf8 | ConvertFrom-Json).plans | Select-Object -First 1 }
function Find-PlanItem([object] $st, [string] $title) { $st.plan.phases | ForEach-Object { $_.items } | Where-Object { $_.title -eq $title } }
try {
    $e1 = Invoke-Headless 'plan-run1' @('--role', 'planner', '--check', '"unit=node check.js"', '--check', '"lint=node lint.js"')
    $s1 = Get-Plan
    $e2 = Invoke-Headless 'plan-run2' @('--accept-plan', '--role', 'implementer', '--item', '"Write spec"')
    $s2 = Get-Plan
    $e3 = Invoke-Headless 'plan-run3' @('--role', 'implementer', '--item', '"Build API"')
    $e4 = Invoke-Headless 'plan-run4' @('--role', 'tester')
    $e5 = Invoke-Headless 'plan-run5' @('--no-task', '--gate', '--pass-gate')
    $s5 = Get-Plan
    $e6 = Invoke-Headless 'plan-run6' @('--role', 'implementer', '--item', '"Build API"')
    $s6 = Get-Plan
    $e7 = Invoke-Headless 'plan-run7' @('--no-task', '--gate', '--pass-gate')
    $s7 = Get-Plan
}
finally {
    Stop-Process -Id $fake.Id -Force -ErrorAction SilentlyContinue
    Remove-Item Env:ADE_FAKE_KEY, Env:FAKE_EXPECT_KEY, Env:FAKE_WORKTREE -ErrorAction SilentlyContinue
}

$model = Get-Content "$Scratch\plan-fake.out" -Encoding utf8 | ForEach-Object { $_ | ConvertFrom-Json } | Where-Object { $_.n }
$req = { param($script, $i) $model | Where-Object { $_.script -eq $script -and $_.step -eq $i } | Select-Object -First 1 }
$audit = Get-Content "$data\audit.jsonl" -Encoding utf8 | ForEach-Object { ($_ | ConvertFrom-Json).event }
# The core dates a plan from the user's calendar, local time (`plan::today`): between midnight
# and the UTC offset the UTC date is another day.
$today = (Get-Date).ToString('yyyy-MM-dd')
$denied = { param($evs, $tool) [bool]($evs | Where-Object { $_.kind -eq 'permission_resolved' -and $_.tool -eq $tool -and $_.decision -eq 'deny' -and $_.by -eq 'policy' }) }
$created = $audit | Where-Object { $_.type -eq 'task_created' }
$specTask = $created | Where-Object { $_.role -eq 'implementer' } | Select-Object -First 1
$gate5 = ($s5.plan.phases | Where-Object { $_.name -eq 'Design' })
$build7 = ($s7.plan.phases | Where-Object { $_.name -eq 'Build' })

# `plan::fingerprint(None)`: SHA-256 of the JSON `null`.
$nonePrint = ([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes('null')) | ForEach-Object { $_.ToString('x2') }) -join ''

$checks = [ordered]@{
    'model got the real key; task token never leaked'             = ($model.Count -gt 0) -and -not ($model | Where-Object { -not $_.key_ok -or $_.token_leaked })
    'planner offered plan_propose; implementer not'               = (((& $req 'planner' 0).ade_tools -join ',') -match 'plan_propose') -and -not (((& $req 'spec' 0).ade_tools -join ',') -match 'plan_propose')
    'bad proposal is an error naming the real checks'             = (& $req 'planner' 1).last_result.is_error -and ((& $req 'planner' 1).last_result.text -match 'available checks: lint, unit')
    'proposal waits for review; no plan in effect'                = ($null -eq $s1.plan) -and ($s1.proposal.plan.phases.Count -eq 2) -and ($s1.proposal.plan.phases[0].start -eq $today) -and [bool]$s1.proposal.task_id
    'proposal records the plan its planner saw (none)'            = ($s1.proposal.base -eq $nonePrint)
    'accepted: Design active, Build pending, dated from today'    = ($s2.plan.phases[0].status -eq 'active') -and ($s2.plan.phases[1].status -eq 'pending') -and ($s2.plan.phases[0].start -eq $today) -and ($null -eq $s2.proposal)
    'task on item: manifest carries phase and item'               = [bool]$specTask.phase -and ($specTask.item -eq (Find-PlanItem $s2 'Write spec').id)
    'work item in prompt, quoted as data, with its checks'        = [bool]((& $req 'spec' 0) | Where-Object { $_.sys_work_item -and $_.sys_item_detail -and $_.sys_item_checks -and $_.sys_data_not_instructions })
    # MR.5 (docs/runtime-spec.md section 10.1 item 13): a read-only phase makes the task read-only, so it has no write
    # tools at all (init.restrictions): Claude Code itself answers the implementer's Write, which never reaches the core.
    'read-only phase: implementer Write refused, no such tool'    = (& $req 'spec' 1).last_result.is_error -and ([string](& $req 'spec' 1).last_result.text -match 'No such tool available') -and
        -not ($e2 | Where-Object { $_.kind -match '^permission' -and $_.tool -eq 'Write' }) -and -not (Test-Path "$wt\SPEC.md") -and
        [bool]($audit | Where-Object { $_.type -eq 'task_runtime' -and $_.task_id -eq (($e2 | Where-Object { $_.task_id } | Select-Object -First 1).task_id) -and (@($_.restrictions.off) -contains 'write') })
    'item done by the core after its check passed'                = ((Find-PlanItem $s2 'Write spec').status -eq 'done') -and ((Find-PlanItem $s2 'Write spec').done_by -like 'checks:*')
    'item of a phase not started: task refused'                   = [bool]($e3 | Where-Object { $_.headless -eq 'create_refused' -and $_.error -match '\u8FD8\u6CA1\u5F00\u59CB' })
    'role not allowed in the phase: task refused'                 = [bool]($e4 | Where-Object { $_.headless -eq 'create_refused' -and $_.error -match '\u53EA\u5141\u8BB8' })
    'gate ran its check in the project and passed'                = $gate5.gate.last.ok -and ($gate5.gate.last.checks[0].id -eq 'unit') -and [bool]($audit | Where-Object { $_.type -eq 'check_run' -and $_.gate -and $_.ok })
    'gate passed (not forced): Design done, Build active'         = ($gate5.status -eq 'done') -and -not $gate5.forced -and (($s5.plan.phases | Where-Object { $_.name -eq 'Build' }).status -eq 'active') -and [bool]($e5 | Where-Object { $_.headless -eq 'gate_passed' })
    'next item sees its finished dependency'                      = [bool]((& $req 'api' 0) | Where-Object { $_.sys_item_after })
    'write after the checks: item not marked done'                = ((Find-PlanItem $s6 'Build API').status -eq 'doing') -and (Test-Path "$wt\api.js") -and ($null -eq (Find-PlanItem $s6 'Build API').done_by)
    'open item: gate fails and passing it is refused'             = ($build7.gate.last.ok -eq $false) -and ($build7.gate.last.items_open -eq 1) -and ($build7.status -eq 'active') -and [bool]($e7 | Where-Object { $_.headless -eq 'gate_refused' })
    'audit: proposed, accepted, item done, gate run and passed'   = (@('plan_proposed', 'plan_accepted', 'item_done', 'gate_run', 'gate_passed') | Where-Object { $t = $_; -not ($audit | Where-Object { $_.type -eq $t }) }).Count -eq 0
    'audit chain verifies after all runs'                         = [bool](Select-String -Path "$Scratch\plan-run7.err" -Pattern 'audit verify: ok=true' -Quiet)
}
$pass = 0
foreach ($k in $checks.Keys) { $ok = $checks[$k]; if ($ok) { $pass++ }; Write-Output ("{0}  {1}" -f ($(if ($ok) { 'PASS' } else { 'FAIL' })), $k) }
Write-Output "$pass/$($checks.Count) passed"
Write-Output "`n--- model requests"; $model | ForEach-Object { "#$($_.n) script=$($_.script) step=$($_.step) tools=$($_.ade_tools -join ',') item=$($_.sys_work_item) last=$(if ($_.last_result) { $_.last_result.text.Substring(0, [Math]::Min(110, $_.last_result.text.Length)) -replace "`n", ' ' })" }
Write-Output "`n--- refusals"; @($e3; $e4; $e5; $e7) | Where-Object { $_.headless } | ForEach-Object { "$($_.headless) $($_.error)" }
Write-Output "`n--- driver stderr (last run)"; Get-Content "$Scratch\plan-run7.err" -Encoding utf8 | Select-Object -Last 4
