# End-to-end test of the task controls (docs/controls-spec.md, lean scope of 2026-12-23): what a task
# starts with (effort, thinking, fast mode, ultracode, the role's limits, the spend meter and the budget
# notice, agent labels, background tasks, the context report, model_caps, a third party's levels and
# window, reasoning_effort for an OpenAI-format service) and what the user changes while it runs (M5.6:
# effort, fast mode, ultracode, the model, interrupt and the hold after it, stopping one background
# task, a context report, questions, workflows allowed for the task). The real Claude Code runs every
# task against a scripted fake model (tests/fake-controls.mjs; no real key, no model traffic leaves the
# machine). One fake per run, on its own port.
#   1 coop       first party: effort high, ultracode, fast mode; a thinking block, a foreground subagent,
#                the workflow reference skill, a workflow (asked about, allowed by the driver)
#   2 cap        a role capped at medium, without fast mode or ultracode, asked for more of each, at
#                start and again while it runs
#   3 budget     a budget of 0.05 USD that the second answer crosses
#   4 third      an Anthropic-format third party with two levels, a window, ultracode; a subagent on "fable"
#   5 openai     an OpenAI-format service without levels: no reasoning_effort
#   6 levels     an OpenAI-format service with three levels: reasoning_effort, fitted
#   7 mid        first party, ultracode: a question answered, a workflow allowed for the task (the next
#                one runs without asking), effort lowered, ultracode off and on again
#   8 interrupt  first party, fast mode: two background commands, an approval left waiting, interrupt
#                and the hold, the next message, one background command stopped, fast mode off, a question
#                declined, an interrupt while the answer streams, the model switched, a context report
#   9 switch     an OpenAI-format service with two models: the model switched while the task runs
# The script compares codes, never a sentence, and prints PASS/FAIL per check and "N/M passed".
# Usage: powershell -File tests\e2e-controls.ps1 -Scratch <empty folder> [-Port 18660] [-Only 1,4]
# The folder must be empty, or one this script used before (it holds ctl-e2e-controls.marker).
param([Parameter(Mandatory)] [string] $Scratch, [int] $Port = 18660, [string] $Only = '')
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
# The long form of the folder (no 8.3 names): Claude Code treats a short path to its working folder
# as outside it. Read back through base64, so a non-ASCII path survives the console code page.
$b64 = & node -e "process.stdout.write(Buffer.from(require('fs').realpathSync.native(process.argv[1]), 'utf8').toString('base64'))" $Scratch
$Scratch = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))
$mark = Join-Path $Scratch 'ctl-e2e-controls.marker'
if ((Get-ChildItem -Force $Scratch | Select-Object -First 1) -and -not (Test-Path $mark)) {
    throw "-Scratch $Scratch is not empty and was not made by this script: give it an empty folder"
}
Set-Content -Path $mark -Value 'made by tests/e2e-controls.ps1' -Encoding utf8

$bytes = New-Object byte[] 12; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$env:ADE_FAKE_KEY = 'sk-ant-fake-ctl-' + (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
$env:FAKE_EXPECT_KEY = $env:ADE_FAKE_KEY

& cargo build -q -j 1 --offline -p ade-core --bin ade-headless --manifest-path "$ade\Cargo.toml"
if ($LASTEXITCODE -ne 0) { throw 'build failed' }

# The model table the core prices with (data, not this script's numbers).
$table = Get-Content -Raw -Encoding utf8 "$ade\crates\ade-core\model-table.json" | ConvertFrom-Json
function Price-Of([string] $model) { ($table.models | Where-Object { $_.id -eq $model } | Select-Object -First 1).price }
function Cost-Of($r) {
    $p = Price-Of $r.model
    if (-not $p) { return 0.0 }
    $u = $r.usage
    $w1 = [Math]::Min([double]$u.cache_write_1h, [double]$u.cache_write)
    $sum = $u.input * $p.input + $u.output * $p.output + $u.cache_read * $p.cache_read + ($u.cache_write - $w1) * $p.cache_write + $w1 * $p.cache_write_1h
    $f = if ($r.fast) { [double]$table.fast_price_factor } else { 1.0 }
    return $sum / 1e6 * $f
}
# A core message, as an object or in its code form: its code.
function Code($x) {
    if ($null -eq $x) { return $null }
    if ($x -is [string]) { return ($x -split ' ', 2)[0] }
    return $x.code
}
function Args-Of($x) {
    if ($x -is [string]) { $parts = $x -split ' ', 2; if ($parts.Count -gt 1) { return $parts[1] | ConvertFrom-Json } else { return $null } }
    return $x.args
}
function Lines([string] $path) {
    if (-not (Test-Path $path)) { return @() }
    @(Get-Content $path -Encoding utf8 | Where-Object { $_.Trim() } | ForEach-Object { $_ | ConvertFrom-Json })
}
# The index of the first entry of $list that $pred (param($e)) holds for, or -1.
function Index-Of($list, [scriptblock] $pred, [int] $from = 0) {
    for ($i = $from; $i -lt @($list).Count; $i++) { if (& $pred @($list)[$i]) { return $i } }
    return -1
}

$runs = @{
    1 = @{ scenario = 'coop'; args = @('--model', 'claude-opus-5-5', '--budget', '50', '--approve', '--effort', 'high', '--ultracode', '--fast',
            '--script', '"wait=text:phase 0 done;wait=ms:8000;info;caps=claude-sonnet-5-5"') }
    2 = @{ scenario = 'cap'; args = @('--model', 'claude-opus-5-5', '--budget', '50', '--approve', '--role-max-effort', 'medium', '--role-no-fast', '--role-no-ultracode',
            '--effort', 'max', '--fast', '--ultracode', '--script', '"wait=result;effort=high;ultracode=on;fast=on;info"') }
    3 = @{ scenario = 'budget'; args = @('--model', 'claude-opus-5-5', '--budget', '0.05', '--approve') }
    4 = @{ scenario = 'third'; args = @('--third-party', '--model', 'kimi-k3', '--provider-efforts', 'low,high', '--provider-window', '131072', '--provider-ultracode',
            '--effort', 'max', '--thinking', 'off', '--fast', '--ultracode', '--budget', '50', '--approve', '--script', '"wait=text:phase 0 done;wait=ms:2000;info"') }
    5 = @{ scenario = 'openai'; args = @('--protocol', 'openai', '--model', 'gpt-fake', '--effort', 'high', '--budget', '50', '--approve') }
    6 = @{ scenario = 'openai'; args = @('--protocol', 'openai', '--model', 'gpt-fake', '--provider-efforts', 'low,medium,high', '--provider-price', '1,2',
            '--effort', 'max', '--budget', '50', '--approve') }
    7 = @{ scenario = 'mid'; args = @('--model', 'claude-opus-5-5', '--budget', '50', '--approve', '--remember', '--effort', 'high', '--ultracode', '--answer', 'B', '--answer-notes', 'NOTE-MARK-7',
            '--script', ('"wait=text:phase 0 done;wait=result;wait=ms:3000;effort=low;say=second turn;wait=text:phase 1 done;wait=result;ultracode=off;' +
            'say=third turn;wait=text:phase 2 done;wait=result;ultracode=on;say=fourth turn;wait=text:phase 3 done;wait=result;wait=ms:3000;info"')) }
    8 = @{ scenario = 'interrupt'; args = @('--model', 'claude-opus-5-5', '--budget', '50', '--approve', '--hold-match', 'evil.example', '--fast',
            '--script', ('"wait=held;interrupt;wait=result;wait=ms:14000;say=second turn;wait=text:phase 1 done;wait=result;stop-sub=first;wait=ms:1500;fast=off;' +
            'say=third turn;wait=text:phase 2 done;wait=result;say=fourth turn;wait=ms:3000;interrupt;wait=result;say=fifth turn;wait=text:phase 4 done;wait=result;' +
            'model=claude-sonnet-5-5;say=sixth turn;wait=text:phase 5 done;wait=result;context;wait=ms:1000;info"')) }
    9 = @{ scenario = 'openai'; args = @('--protocol', 'openai', '--model', 'gpt-fake', '--provider-models', 'gpt-fake,gpt-fake-2', '--provider-efforts', 'low,medium,high',
            '--provider-price', '1,2', '--effort', 'high', '--budget', '50', '--approve', '--script', '"wait=result;model=gpt-fake-2;say=second turn;wait=text:phase 1 done;wait=result;info"') }
}
$want = @($Only -split ',' | Where-Object { $_.Trim() } | ForEach-Object { [int]$_ })
$chosen = @($runs.Keys | Sort-Object | Where-Object { $want.Count -eq 0 -or $want -contains $_ })
$done = @{}
foreach ($n in $chosen) {
    $run = $runs[$n]
    $wt = Join-Path $Scratch "ctl-run$n-wt"
    $data = Join-Path $Scratch "ctl-run$n-data"
    foreach ($d in @($wt, $data)) {
        # Node: past Windows PowerShell's path limit (C9).
        & node -e "require('fs').rmSync(process.argv[1], { recursive: true, force: true })" $d
        if (Test-Path $d) { throw "$d could not be removed (a process may still hold a file in it): end that process and start again" }
    }
    New-Item -ItemType Directory -Force $wt, $data | Out-Null
    Set-TestPin $data
    [IO.File]::WriteAllText("$wt\a.txt", "INSIDE-MARK-71`n")
    $port = $Port + $n
    $out = Join-Path $Scratch "ctl-run$n"
    $env:FAKE_WORKTREE = $wt
    $fake = Start-Process node -ArgumentList "`"$ade\tests\fake-controls.mjs`"", $port, $run.scenario -RedirectStandardOutput "$out-fake.out" -RedirectStandardError "$out-fake.err" -NoNewWindow -PassThru
    # Wait for the fake to listen.
    $until = (Get-Date).AddSeconds(15)
    while (-not (Select-String -Path "$out-fake.out" -Pattern 'listening' -Quiet -ErrorAction SilentlyContinue)) {
        if ((Get-Date) -gt $until) { throw "the fake of run $n did not start" }
        Start-Sleep -Milliseconds 100
    }
    try {
        $argv = @('--worktree', "`"$wt`"", '--data', "`"$data`"", '--upstream', "http://127.0.0.1:$port", '--api-key-env', 'ADE_FAKE_KEY',
                  '--prompt', '"Run the scripted steps."') + $run.args
        $p = Start-Process "$ade\target\debug\ade-headless.exe" -NoNewWindow -PassThru -ArgumentList $argv -RedirectStandardOutput "$out.out" -RedirectStandardError "$out.err"
        $null = $p.Handle
        if (-not $p.WaitForExit(240000)) { Stop-Process -Id $p.Id -Force; Write-Output "run $n TIMEOUT" }
    }
    finally {
        Stop-Process -Id $fake.Id -Force -ErrorAction SilentlyContinue
    }
    $events = Lines "$out.out"
    # An audit line is {event, hash, prev}: the entries are the events.
    $audit = @(Lines "$data\audit.jsonl" | ForEach-Object { $_.event })
    $done[$n] = @{
        events = $events
        model = @(Lines "$out-fake.out" | Where-Object { $_.n })
        audit = $audit
        auditPath = "$data\audit.jsonl"
        err = "$out.err"
        agent = @($events | Where-Object { $_.kind -eq 'agent' } | ForEach-Object { $_.event })
        info = ($events | Where-Object { $_.headless -eq 'task_info' } | Select-Object -Last 1).info
        created = ($audit | Where-Object { $_.type -eq 'task_created' } | Select-Object -First 1)
        # The driver's mid-task controls, one line each: {headless: control, op, ok, error}.
        ctl = @($events | Where-Object { $_.headless -eq 'control' })
    }
}
Remove-Item Env:ADE_FAKE_KEY, Env:FAKE_EXPECT_KEY, Env:FAKE_WORKTREE -ErrorAction SilentlyContinue

# What the fake answered with a model's turn (streamed, with tools), and every answer it billed.
function Turns($r) { @($r.model | Where-Object { $_.stream -and -not $_.side -and $_.path -like '/v1/messages*' }) }
function Main-Turns($r) { @(Turns $r | Where-Object { -not $_.agent }) }
function Billed($r) { @($r.model | Where-Object { $_.status -eq 200 -and $_.usage -and $_.path -like '/v1/messages*' -and $_.path -notlike '*count_tokens*' }) }
function Resolved($r, [string] $tool) { @($r.events | Where-Object { $_.kind -eq 'permission_resolved' -and $_.tool -eq $tool }) }
$THINK = 'THINK-MARK <b>bold</b> <img src=x onerror=alert(1)>'
$AGENT_ID = '^[A-Za-z0-9_-]{1,64}$'

$checks = [ordered]@{}
if ($done[1]) {
    $r = $done[1]; $main = @(Main-Turns $r); $turns = @(Turns $r)
    $checks['1  effort high on every request of every agent; summarized thinking asked for'] = ($turns.Count -ge 5) -and -not ($turns | Where-Object { $_.effort -ne 'high' }) -and
        -not ($turns | Where-Object { $_.thinking.type -ne 'adaptive' -or $_.thinking.display -ne 'summarized' })
    $checks['1  the thinking block reached the window as written; its signature was sent back'] = [bool]($r.agent | Where-Object { $_.kind -eq 'thinking' -and $_.text -ceq $THINK }) -and
        [bool]($main | Where-Object { $_.sig_replayed }) -and [bool]($r.agent | Where-Object { $_.kind -eq 'thinking_tokens' -and $_.tokens -gt 0 })
    $checks['1  fast mode: every request fast, Claude Code reports on, the record shows it'] = -not ($turns | Where-Object { $_.speed -ne 'fast' }) -and
        [bool]($r.agent | Where-Object { $_.kind -eq 'fast' -and $_.state -eq 'on' }) -and $r.info.controls.fast -and $r.info.controls.fast_state -eq 'on'
    $checks['1  ultracode: Workflow offered, the ultracode line and the workflow reference in the first request'] = ($main[0].tools -contains 'Workflow') -and $main[0].ultracode_line -and ($main[0].first_user_len -gt 10000)
    $checks['1  the workflow reference skill loads without asking'] = [bool]($r.audit | Where-Object { $_.type -eq 'tool_decision' -and $_.tool -eq 'Skill' -and $_.class -eq 'skill' -and $_.decision -eq 'allow' -and $_.by -eq 'policy' })
    # MR.4: the card carries the core's action beside the raw call (docs/runtime-spec.md §1.5).
    $wfCard = @($r.events | Where-Object { $_.kind -eq 'permission' -and $_.tool -eq 'Workflow' -and $_.action.class -eq 'workflow' -and $_.runtime -eq 'claude-code' -and $_.map -like 'claude-code@*' })
    $checks['1  the workflow is asked about once, with the core''s code and the agent limit'] = ($wfCard.Count -eq 1) -and ((Code $wfCard[0].reason) -eq 'policy.ask.workflow') -and ((Args-Of $wfCard[0].reason).max_agents -eq 2) -and
        [bool]($r.agent | Where-Object { $_.kind -eq 'subtask' -and $_.state -eq 'started' -and $_.type -eq 'local_workflow' -and $_.workflow -eq 'wf-one' })
    $subRead = @(Resolved $r 'Read' | Where-Object { $_.agent -and $_.agent.kind -eq 'general-purpose' })
    $wfRead = @(Resolved $r 'Read' | Where-Object { $_.agent -and $_.agent.kind -eq 'workflow-subagent' })
    $mainRead = @(Resolved $r 'Read' | Where-Object { -not $_.agent })
    $checks['1  who asked: the subagent and the workflow agent are named on their decisions, the main agent is not'] = ($subRead.Count -ge 1) -and ($subRead[0].agent.id -match $AGENT_ID) -and ($wfRead.Count -ge 1) -and ($mainRead.Count -ge 1) -and
        [bool]($r.audit | Where-Object { $_.type -eq 'tool_decision' -and $_.agent_type -eq 'workflow-subagent' -and $_.agent_id -match $AGENT_ID }) -and
        [bool]($r.audit | Where-Object { $_.type -eq 'tool_decision' -and $_.agent_type -eq 'general-purpose' })
    $checks['1  the subagent is a task that started and ended; the live set is reported'] = [bool]($r.agent | Where-Object { $_.kind -eq 'subtask' -and $_.state -eq 'started' -and $_.type -eq 'local_agent' -and $_.background -eq $false }) -and
        [bool]($r.agent | Where-Object { $_.kind -eq 'subtask' -and $_.state -eq 'ended' -and $_.status -eq 'completed' }) -and [bool]($r.agent | Where-Object { $_.kind -eq 'subtasks' })
    $results = @($r.agent | Where-Object { $_.kind -eq 'result' })
    $billed = 0.0; Billed $r | ForEach-Object { $billed += (Cost-Of $_) }
    $m = $r.info.meter
    $checks['1  the meter: the SDK''s total at the end, which is every answer priced with the model table'] = ($null -ne $m) -and ($results.Count -ge 1) -and ([Math]::Abs($m.usd - $results[-1].cost) -lt 1e-9) -and
        ([Math]::Abs($m.usd - $billed) -lt 1e-6) -and ($m.estimated -eq 0) -and (@($m.agents).Count -ge 2) -and ($null -eq @($m.agents)[0].agent) -and ($m.cap_usd -eq 50)
    $meters = @($r.events | Where-Object { $_.kind -eq 'meter' })
    $checks['1  the meter moved with each answer before the turn ended'] = ($meters.Count -ge 5) -and [bool]($meters | Where-Object { $_.meter.estimated -gt 0 -and $_.meter.usd -gt 0 })
    $checks['1  a context report follows a turn'] = [bool]($r.agent | Where-Object { $_.kind -eq 'context' -and $_.max -gt 0 -and $_.used -gt 0 })
    $c = $r.info.controls
    $checks['1  the record: effort high, ultracode, changeable while it runs, the session''s levels'] = ($c.effort -eq 'high') -and $c.ultracode -and $c.ultracode_ok -and ($null -eq $c.locked) -and
        (@($c.session_efforts).Count -eq 5) -and ($r.info.caps.source -eq 'table') -and ($r.created.controls.effort -eq 'high') -and $r.created.controls.ultracode -and $r.created.controls.fast
    $mc = ($r.events | Where-Object { $_.headless -eq 'model_caps' } | Select-Object -First 1)
    $checks['1  model_caps answers from the model table'] = $mc -and (-not $mc.caps.fast) -and (@($mc.caps.efforts).Count -eq 5) -and ($mc.caps.price.input -eq (Price-Of 'claude-sonnet-5-5').input)
    $checks['1  the session''s report was taken, and its settings were applied'] = [bool]($r.audit | Where-Object { $_.type -eq 'model_caps_reported' -and $_.settings -eq 'ok' })
}
if ($done[2]) {
    $r = $done[2]; $turns = @(Turns $r)
    $checks['2  the role narrows the request: effort medium, no fast mode, no ultracode'] = ($r.created.controls.effort -eq 'medium') -and ($r.created.controls.max_effort -eq 'medium') -and
        (-not $r.created.controls.fast) -and (-not $r.created.controls.ultracode)
    $checks['2  every request carries medium'] = ($turns.Count -ge 2) -and -not ($turns | Where-Object { $_.effort -ne 'medium' }) -and -not ($turns | ForEach-Object { $_.sys_efforts } | Where-Object { $_ -and $_ -ne 'medium' })
    $checks['2  no request is fast, offers Workflow or names ultracode'] = -not ($turns | Where-Object { $_.speed -or ($_.tools -contains 'Workflow') -or $_.ultracode_line })
    $c = $r.info.controls
    $checks['2  the record says why fast mode cannot be had; the session offers levels up to medium'] = (-not $c.fast_ok) -and ((Code $c.fast_why) -eq 'task.ctl.fast_role') -and
        ((@($c.session_efforts) -join ',') -eq 'low,medium')
    # While it runs (M5.6): the same limits hold, each refusal in the core's code, nothing sent.
    $ce = $r.ctl | Where-Object { $_.op -eq 'effort' } | Select-Object -First 1
    $checks['2  mid-task: an effort above the role''s cap is refused with its code and recorded'] = $ce -and (-not $ce.ok) -and ((Code $ce.error) -eq 'task.ctl.effort_above_cap') -and
        ((Args-Of $ce.error).cap -eq 'medium') -and [bool]($r.audit | Where-Object { $_.type -eq 'task_control_refused' -and $_.op -eq 'effort' }) -and
        -not ($r.audit | Where-Object { $_.type -eq 'task_control' })
    $cu = $r.ctl | Where-Object { $_.op -eq 'ultracode' } | Select-Object -First 1
    $cf = $r.ctl | Where-Object { $_.op -eq 'fast' } | Select-Object -First 1
    $checks['2  mid-task: ultracode only from the start, fast mode only where the role allows it'] = $cu -and $cf -and (-not $cu.ok) -and (-not $cf.ok) -and
        ((Code $cu.error) -eq 'task.ctl.ultracode_start_only') -and ((Code $cf.error) -eq 'task.ctl.fast_role') -and ($r.info.controls.effort -eq 'medium') -and (-not $r.info.controls.fast)
}
if ($done[3]) {
    $r = $done[3]
    $notice = @($r.events | Where-Object { $_.kind -eq 'notice' })
    $checks['3  the budget ending the task is said in the core''s words, with the limit'] = ($notice.Count -eq 1) -and ((Code $notice[0].msg) -eq 'task.notice.budget_usd') -and ($notice[0].msg.args.cap -eq 0.05) -and ($notice[0].msg.args.spent -ge 0.05)
    $checks['3  the task was stopped, the meter marked, the audit records it'] = [bool]($r.events | Where-Object { $_.kind -eq 'task_state' -and $_.state -eq 'stopped' }) -and
        (@($r.events | Where-Object { $_.kind -eq 'meter' })[-1].meter.exceeded) -and [bool]($r.audit | Where-Object { $_.type -eq 'budget_exceeded' -and $_.cap_usd -eq 0.05 })
    $checks['3  Claude Code stopped after the answer that crossed it; no crash was reported'] = (@(Main-Turns $r).Count -le 3) -and -not ($r.agent | Where-Object { $_.kind -eq 'error' })
}
if ($done[4]) {
    $r = $done[4]; $turns = @(Turns $r)
    $checks['4  a third party: max fitted to its levels, thinking off, no fast mode, ultracode'] = ($r.created.controls.effort -eq 'high') -and ($r.created.controls.thinking -eq 'off') -and
        (-not $r.created.controls.fast) -and $r.created.controls.ultracode
    $checks['4  every request carries high, no thinking field and no speed'] = ($turns.Count -ge 3) -and -not ($turns | Where-Object { $_.effort -ne 'high' -or $_.thinking -or $_.speed })
    $sub = @($turns | Where-Object { $_.agent })
    $checks['4  the subagent asked for "fable" runs on the service''s model'] = ($sub.Count -ge 1) -and -not ($r.model | Where-Object { $_.model -and $_.model -ne 'kimi-k3' })
    $checks['4  the window: Claude Code is told it, the record shows it'] = [bool]($r.agent | Where-Object { $_.kind -eq 'context' -and $_.max -eq 131072 }) -and ($r.info.caps.context_window -eq 131072) -and ($r.info.caps.source -eq 'provider')
    $checks['4  ultracode on a service that allows it: Workflow offered'] = (@(Main-Turns $r)[0].tools -contains 'Workflow')
}
if ($done[5]) {
    $r = $done[5]; $chat = @($r.model | Where-Object { $_.path -like '*/chat/completions' })
    $checks['5  an OpenAI-format service without levels: no effort, no reasoning_effort, no foreign field'] = ($chat.Count -ge 2) -and ($null -eq $r.created.controls.effort) -and
        -not ($chat | Where-Object { $_.reasoning_effort -or @($_.extra_keys).Count -gt 0 })
}
if ($done[6]) {
    $r = $done[6]; $chat = @($r.model | Where-Object { $_.path -like '*/chat/completions' })
    $checks['6  with levels: max fitted to high, sent as reasoning_effort on every request'] = ($chat.Count -ge 2) -and ($r.created.controls.effort -eq 'high') -and
        -not ($chat | Where-Object { $_.reasoning_effort -ne 'high' -or @($_.extra_keys).Count -gt 0 })
}
if ($done[7]) {
    $r = $done[7]; $main = @(Main-Turns $r)
    $q = @($r.events | Where-Object { $_.kind -eq 'question' })
    $answered = $r.audit | Where-Object { $_.type -eq 'question_answered' } | Select-Object -First 1
    $checks['7  a question: one card event with both questions, the answers the model read, recorded as indexes'] = ($q.Count -eq 1) -and (@($q[0].questions).Count -eq 2) -and
        [bool]($r.model | Where-Object { $_.last_result -and $_.last_result.text -like '*"Q-ONE: pick one?"="B"*' -and $_.last_result.text -like '*"Q-TWO: pick many?"="X, Y"*' }) -and
        [bool]($r.audit | Where-Object { $_.type -eq 'question_asked' -and $_.questions -eq 2 }) -and $answered -and
        ((@($answered.selected[0]) -join ',') -eq '1') -and ((@($answered.selected[1]) -join ',') -eq '0,1') -and ((@($answered.notes_len) -join ',') -eq '11,0') -and
        [bool]($r.events | Where-Object { $_.kind -eq 'question_resolved' -and $_.outcome -eq 'answered' })
    $wfCards = @($r.events | Where-Object { $_.kind -eq 'permission' -and $_.tool -eq 'Workflow' })
    $checks['7  a workflow allowed for the task: asked with the offer, then the next one ran by the task''s rule'] = ($wfCards.Count -ge 1) -and ($wfCards[0].offer -eq 'workflows') -and
        ($wfCards[0].workflow.name -eq 'wf-one') -and ((Code $wfCards[0].reason) -eq 'policy.ask.workflow') -and
        [bool]($r.audit | Where-Object { $_.type -eq 'workflows_allowed' -and $_.script_sha256 }) -and
        [bool]($r.audit | Where-Object { $_.type -eq 'tool_decision' -and $_.tool -eq 'Workflow' -and $_.class -eq 'workflow' -and $_.decision -eq 'allow' -and $_.remember }) -and
        [bool]($r.audit | Where-Object { $_.type -eq 'tool_decision' -and $_.tool -eq 'Workflow' -and $_.class -eq 'workflow' -and $_.decision -eq 'allow' -and $_.by -eq 'task_rule' }) -and
        [bool]($r.events | Where-Object { $_.kind -eq 'permission_resolved' -and $_.tool -eq 'Workflow' -and $_.action.class -eq 'workflow' -and $_.decision -eq 'allow' -and $_.by -eq 'user' -and (Code $_.reason) -eq 'task.perm.remembered' }) -and
        [bool]($r.model | Where-Object { $_.agent -and $_.agent_mark -eq 'WF-A' }) -and [bool]($r.model | Where-Object { $_.agent -and $_.agent_mark -eq 'WF-B' })
    $ce = $r.ctl | Where-Object { $_.op -eq 'effort' } | Select-Object -First 1
    $iChange = Index-Of $r.audit { param($e) $e.type -eq 'task_control' -and $e.op -eq 'effort' -and $e.from -eq 'high' -and $e.to -eq 'low' }
    $iAnswer = if ($iChange -ge 0) { Index-Of $r.audit { param($e) $e.type -eq 'task_control_result' -and $e.id -eq $r.audit[$iChange].id -and $e.ok } } else { -1 }
    $later = @($main | Where-Object { $_.phase -ge 1 })
    $checks['7  effort lowered while it runs: one control, audited before its answer, every later request low'] = $ce -and $ce.ok -and ($iChange -ge 0) -and ($iAnswer -gt $iChange) -and
        ($later.Count -ge 4) -and -not ($later | Where-Object { $_.effort -ne 'low' }) -and
        [bool]($r.events | Where-Object { $_.kind -eq 'controls' -and $_.controls.effort -eq 'low' -and $_.controls.ceiling -eq 'low' })
    $wfAgents = @($r.model | Where-Object { $_.agent -and $_.agent_mark -eq 'WF-A' } | ForEach-Object { $_.agent } | Sort-Object -Unique)
    $offPhase = @($main | Where-Object { $_.phase -eq 2 })
    $refused = [bool]($r.audit | Where-Object { $_.type -eq 'tool_decision' -and $_.tool -eq 'Workflow' -and $_.class -eq 'workflow' -and $_.decision -eq 'deny' -and (Code $_.reason) -eq 'policy.workflow_off' })
    $notOffered = ($offPhase.Count -ge 1) -and -not ($offPhase | Where-Object { $_.tools -contains 'Workflow' })
    $checks['7  ultracode off: the workflow of phase 2 did not run; on again: the next one asked again'] =
        [bool]($r.audit | Where-Object { $_.type -eq 'task_control' -and $_.op -eq 'ultracode' -and $_.to -eq 'off' }) -and
        [bool]($r.audit | Where-Object { $_.type -eq 'task_control' -and $_.op -eq 'ultracode' -and $_.to -eq 'on' }) -and
        ($refused -or $notOffered) -and ($wfAgents.Count -eq 2) -and (@($wfCards | Where-Object { $_.offer -eq 'workflows' }).Count -eq 2) -and
        [bool]($r.agent | Where-Object { $_.kind -eq 'text' -and $_.text -eq 'phase 3 done' })
}
if ($done[8]) {
    $r = $done[8]; $main = @(Main-Turns $r)
    $results = @($r.agent | Where-Object { $_.kind -eq 'result' })
    $evil = @(Resolved $r 'Bash' | Where-Object { $_.decision -eq 'cancelled' })
    $int = @($r.audit | Where-Object { $_.type -eq 'task_interrupted' })
    $paused = @($r.events | Where-Object { $_.kind -eq 'notice' -and (Code $_.msg) -eq 'task.notice.paused' })
    $checks['8  interrupt: the approval left waiting is retired, the turn marked interrupted, recorded'] = ($evil.Count -eq 1) -and ($evil[0].by -eq 'system') -and
        ((Code $evil[0].reason) -eq 'task.perm.interrupted') -and ($results.Count -ge 1) -and $results[0].interrupted -and
        ($int.Count -eq 2) -and ($int[0].cancelled -eq 1) -and ($int[0].still_running -eq 2) -and ($paused.Count -ge 1) -and ($paused[0].msg.args.running -eq 2) -and
        -not ($r.events | Where-Object { $_.kind -eq 'task_state' -and $_.state -notin @('running', 'stopping', 'stopped') })
    $iInt = Index-Of $r.audit { param($e) $e.type -eq 'task_interrupted' }
    $iRes = Index-Of $r.audit { param($e) $e.type -eq 'task_resumed' }
    $during = @(if ($iInt -ge 0 -and $iRes -gt $iInt) { $r.audit[$iInt..$iRes] })
    $checks['8  the hold: nothing runs until the next message; a turn a finished command started is refused and marked held'] = ($during.Count -gt 0) -and
        -not ($during | Where-Object { $_.type -eq 'tool_decision' -and $_.decision -eq 'allow' }) -and
        [bool]($during | Where-Object { $_.type -eq 'net' -and $_.net.kind -eq 'rejected' -and (Code $_.net.reason) -eq 'net.gw.paused' }) -and
        [bool]($results | Where-Object { $_.held })
    # QA F1, F10: Claude Code answers a request the hold refused with an error message of its own ("API Error: 400 …",
    # model <synthetic>): the held line says it, so no error and no such text reaches the window, and it is no answer the meter counts
    $meters = @($r.events | Where-Object { $_.kind -eq 'meter' })
    $checks['8  the request the hold refused: no error or API-error text shown for it, and no unpriced answer counted'] = [bool]($results | Where-Object { $_.held }) -and
        ($meters.Count -gt 0) -and -not ($meters | Where-Object { $_.meter.unpriced -ne 0 }) -and
        -not ($r.agent | Where-Object { $_.kind -eq 'error' -or ($_.kind -eq 'text' -and $_.text -like 'API Error*') })
    $checks['8  the next message ends the hold: phase 1 ran'] = ($iRes -gt $iInt) -and [bool]($r.agent | Where-Object { $_.kind -eq 'text' -and $_.text -eq 'phase 1 done' })
    $cs = $r.ctl | Where-Object { $_.op -eq 'stop_subtask' } | Select-Object -First 1
    $bg = @($r.agent | Where-Object { $_.kind -eq 'subtask' -and $_.state -eq 'started' -and $_.type -eq 'local_bash' -and $_.background -ne $false })
    $checks['8  one background command stopped; the foreground one was never background work'] = $cs -and $cs.ok -and ($bg.Count -eq 2) -and
        [bool]($r.agent | Where-Object { $_.kind -eq 'subtask' -and $_.state -eq 'ended' -and $_.status -eq 'stopped' })
    $early = @($main | Where-Object { $_.phase -le 1 })
    $after = @($main | Where-Object { $_.phase -ge 2 })
    $checks['8  fast mode off from the next turn'] = ($early.Count -ge 3) -and -not ($early | Where-Object { $_.speed -ne 'fast' }) -and ($after.Count -ge 3) -and
        -not ($after | Where-Object { $_.speed }) -and [bool]($r.audit | Where-Object { $_.type -eq 'task_control' -and $_.op -eq 'fast' -and $_.to -eq 'off' })
    $checks['8  a question declined: recorded, and the model told to decide itself'] = [bool]($r.audit | Where-Object { $_.type -eq 'question_declined' -and $_.by -eq 'user' }) -and
        [bool]($r.model | Where-Object { $_.last_result -and $_.last_result.is_error -and $_.last_result.text -like '*chose not to answer*' })
    $checks['8  an interrupt while the answer streams: the turn marked interrupted (aborted_streaming)'] = [bool]($r.model | Where-Object { $_.reply -eq 'slow' }) -and
        [bool]($results | Where-Object { $_.interrupted -and $_.terminal_reason -eq 'aborted_streaming' })
    $cm = $r.ctl | Where-Object { $_.op -eq 'model' } | Select-Object -First 1
    $p5 = @($main | Where-Object { $_.phase -eq 5 })
    $checks['8  the model switched: Claude Code checked the new model, the next turn ran on it'] = $cm -and $cm.ok -and
        [bool]($r.model | Where-Object { $_.probe -and $_.model -eq 'claude-sonnet-5-5' -and $_.status -eq 200 }) -and ($p5.Count -ge 1) -and
        -not ($p5 | Where-Object { $_.model -ne 'claude-sonnet-5-5' }) -and ($r.info.controls.model -eq 'claude-sonnet-5-5') -and
        [bool]($r.audit | Where-Object { $_.type -eq 'task_control' -and $_.op -eq 'model' -and $_.to -eq 'claude-sonnet-5-5' })
    $iCtx = Index-Of $r.events { param($e) $e.headless -eq 'control' -and $e.op -eq 'context' -and $e.ok }
    $checks['8  a context report on request'] = ($iCtx -ge 0) -and ((Index-Of $r.events { param($e) $e.kind -eq 'agent' -and $e.event.kind -eq 'context' -and $e.event.max -gt 0 } $iCtx) -gt $iCtx)
}
if ($done[9]) {
    $r = $done[9]; $chat = @($r.model | Where-Object { $_.path -like '*/chat/completions' })
    $cm = $r.ctl | Where-Object { $_.op -eq 'model' } | Select-Object -First 1
    $probe = @($chat | Where-Object { $_.probe -and $_.model -eq 'gpt-fake-2' })
    $after = @(if ($probe.Count) { $chat | Where-Object { $_.n -gt $probe[0].n -and -not $_.probe -and -not $_.side } })
    $checks['9  OpenAI format: the model switched; its check and every later request went to it, with reasoning_effort'] = $cm -and $cm.ok -and ($probe.Count -ge 1) -and
        ($after.Count -ge 1) -and -not ($after | Where-Object { $_.model -ne 'gpt-fake-2' -or $_.reasoning_effort -ne 'high' }) -and ($r.info.controls.model -eq 'gpt-fake-2') -and
        [bool]($r.agent | Where-Object { $_.kind -eq 'text' -and $_.text -eq 'phase 1 done' })
}
$all = @($chosen | ForEach-Object { $done[$_] })
$checks['all  no task failed'] = -not ($all | Where-Object { $_.events | Where-Object { $_.kind -eq 'task_state' -and $_.state -eq 'failed' } })
$checks['all  every request carried the real key and never the task token'] = -not ($all | ForEach-Object { $_.model } | Where-Object { -not $_.key_ok -or $_.token_leaked })
$checks['all  no model text in the audit; every audit chain verifies'] = -not ($all | Where-Object { Select-String -Path $_.auditPath -Pattern 'THINK-MARK|WF-DESC|wf-one|wf-two|SUB-A|Q-ONE|Q-TWO|Q-THREE|NOTE-MARK-7' -Quiet }) -and
    -not ($all | Where-Object { -not (Select-String -Path $_.err -Pattern 'audit verify: ok=true' -Quiet) })

$pass = 0
foreach ($k in $checks.Keys) { $ok = [bool]$checks[$k]; if ($ok) { $pass++ }; Write-Output ("{0}  {1}" -f ($(if ($ok) { 'PASS' } else { 'FAIL' })), $k) }
Write-Output "$pass/$($checks.Count) passed"
