# End-to-end test of an OpenAI-format model service, with a scripted fake (no real key or network):
# core -> agent host (Agent SDK) -> Claude Code -> gateway (Messages API translated to
# Chat Completions, token swapped for key) -> fake OpenAI server, and every tool call back
# through the core's policy engine.
# Usage: powershell -File tests\e2e-openai.ps1 -Scratch <empty folder>
param([Parameter(Mandatory)] [string] $Scratch, [int] $Port = 18556)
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
$wt = Join-Path $Scratch 'oa-worktree'
$data = Join-Path $Scratch 'oa-data'
# Node removes what a run left: Claude Code's cache names folders after the working folder, past Windows PowerShell's
# path limit (C9).
foreach ($d in @($wt, $data)) { & node -e "require('fs').rmSync(process.argv[1], { recursive: true, force: true })" $d }
New-Item -ItemType Directory -Force $wt, $data | Out-Null
Set-TestPin $data
Set-Content "$wt\README.md" 'demo project' -Encoding utf8

$bytes = New-Object byte[] 12; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$env:ADE_FAKE_KEY = 'sk-fake-openai-' + (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
$env:FAKE_EXPECT_KEY = $env:ADE_FAKE_KEY
$env:FAKE_WORKTREE = $wt

& cargo build -q -j 1 --offline -p ade-core --bin ade-headless --manifest-path "$ade\Cargo.toml"
if ($LASTEXITCODE -ne 0) { throw 'build failed' }
$fake = Start-Process node -ArgumentList "`"$ade\tests\fake-openai.mjs`"", $Port -RedirectStandardOutput "$Scratch\oa-fake.out" -RedirectStandardError "$Scratch\oa-fake.err" -NoNewWindow -PassThru
Start-Sleep -Milliseconds 800
try {
    $p = Start-Process "$ade\target\debug\ade-headless.exe" -NoNewWindow -PassThru `
        -ArgumentList '--worktree', "`"$wt`"", '--data', "`"$data`"", '--protocol', 'openai', '--upstream', "http://127.0.0.1:$Port/v1",
                      '--model', 'fake-gpt', '--api-key-env', 'ADE_FAKE_KEY', '--prompt', '"Run the scripted steps."' `
        -RedirectStandardOutput "$Scratch\oa.out" -RedirectStandardError "$Scratch\oa.err"
    $null = $p.Handle
    if (-not $p.WaitForExit(180000)) { Stop-Process -Id $p.Id -Force; Write-Output 'TIMEOUT' }
}
finally {
    Stop-Process -Id $fake.Id -Force -ErrorAction SilentlyContinue
    Remove-Item Env:ADE_FAKE_KEY, Env:FAKE_EXPECT_KEY, Env:FAKE_WORKTREE -ErrorAction SilentlyContinue
}

$events = Get-Content "$Scratch\oa.out" -Encoding utf8 | ForEach-Object { $_ | ConvertFrom-Json }
$model = Get-Content "$Scratch\oa-fake.out" -Encoding utf8 | ForEach-Object { $_ | ConvertFrom-Json } | Where-Object { $_.n }
$chat = $model | Where-Object { $_.path -eq '/v1/chat/completions' }
$resolved = $events | Where-Object { $_.kind -eq 'permission_resolved' }
$checks = [ordered]@{
    'provider got the real key (Bearer) on every request'  = ($model.Count -gt 0) -and -not ($model | Where-Object { -not $_.key_ok })
    'task token never reached the provider'               = -not ($model | Where-Object { $_.token_leaked })
    'requests were translated to /v1/chat/completions'    = ($chat.Count -ge 4)
    'every request used the configured model id'          = -not ($chat | Where-Object { $_.model -ne 'fake-gpt' })
    'system prompt mapped to a system message'            = -not ($chat | Where-Object { $_.has_tools -and -not $_.system_first })
    'tool results answer the right tool calls'            = -not ($chat | Where-Object { -not $_.tool_call_ids_match })
    'Read outside worktree denied by policy'              = [bool]($resolved | Where-Object { $_.tool -eq 'Read' -and $_.decision -eq 'deny' -and $_.by -eq 'policy' })
    'chained Bash command denied (driver said no)'        = [bool]($resolved | Where-Object { $_.tool -eq 'Bash' -and $_.decision -eq 'deny' -and $_.by -eq 'user' })
    'Write inside worktree allowed by policy'             = [bool]($resolved | Where-Object { $_.tool -eq 'Write' -and $_.decision -eq 'allow' -and $_.by -eq 'policy' })
    'notes.txt exists in the worktree'                    = Test-Path "$wt\notes.txt"
    'model saw the denials as tool errors'                = [bool]($chat | Where-Object { $_.step -eq 2 -and $_.last_result.text -like '`[tool error`]*' })
    'turn finished with a result event'                   = [bool]($events | Where-Object { $_.kind -eq 'agent' -and $_.event.kind -eq 'result' -and -not $_.event.is_error })
    'model list fetched through the core'                 = [bool](Select-String -Path "$Scratch\oa.err" -Pattern 'models: fake-gpt,fake-gpt-mini' -SimpleMatch -Quiet)
    'audit chain verifies'                                = [bool](Select-String -Path "$Scratch\oa.err" -Pattern 'audit verify: ok=true' -Quiet)
}
$pass = 0
foreach ($k in $checks.Keys) { $ok = $checks[$k]; if ($ok) { $pass++ }; Write-Output ("{0}  {1}" -f ($(if ($ok) { 'PASS' } else { 'FAIL' })), $k) }
Write-Output "$pass/$($checks.Count) passed"
Write-Output "`n--- provider requests"; $model | ForEach-Object { "#$($_.n) $($_.method) $($_.path) model=$($_.model) stream=$($_.stream) step=$($_.step) key_ok=$($_.key_ok) leaked=$($_.token_leaked) last=$(if ($_.last_result) { $_.last_result.text.Substring(0, [Math]::Min(80, $_.last_result.text.Length)) })" }
Write-Output "`n--- policy decisions"; $resolved | ForEach-Object { "$($_.tool) -> $($_.decision) by $($_.by)  $($_.reason)" }
Write-Output "`n--- driver stderr"; Get-Content "$Scratch\oa.err" -Encoding utf8 | Select-Object -Last 6
