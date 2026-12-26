# Smoke test of the real desktop window (tests\gui-smoke.mjs): builds the debug app with the UI
# embedded, then drives its window over the DevTools protocol against a scripted fake model. The
# real core, agent host and Claude Code run; no real key is used and no model traffic leaves the
# machine. The app's data goes to <Scratch>\gui-data (debug builds read ADE_DATA_DIR), never to
# your own data folder; the script checks that at the end.
#
# The window is moved off the visible desktop while the test runs, so it neither covers your work
# nor takes your typing; -Show leaves it in view (then keep your hands off it for a minute).
#
# Usage: powershell -File tests\gui-smoke.ps1 -Scratch <empty folder> [-NoBuild] [-Show] [-Keep]
#   -NoBuild  use target\debug\secure-ade.exe as it is (it must come from `tauri build --debug`:
#             a plain `cargo build` makes an app that loads the dev server instead of the UI)
#   -Keep     leave the data folder and the scratch repository for a look afterwards
# Results: PASS/FAIL lines, the Tauri commands that were answered through the real IPC, findings;
# screenshots in <Scratch>\gui-shots, details in <Scratch>\gui-report.json and gui-trace.log.
param([Parameter(Mandatory)] [string] $Scratch, [switch] $NoBuild, [switch] $Show, [switch] $Keep)
$ErrorActionPreference = 'Stop'
$ade = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
if (-not $NoBuild) {
    # One compiler at a time unless you chose otherwise: the build then fits a 4 GB machine.
    if (-not $env:CARGO_BUILD_JOBS) { $env:CARGO_BUILD_JOBS = '1' }
    Push-Location $ade
    try {
        & npx tauri build --debug --no-bundle
        if ($LASTEXITCODE -ne 0) { throw 'the debug build failed' }
    }
    finally { Pop-Location }
}
$argv = @((Join-Path $ade 'tests\gui-smoke.mjs'), '--scratch', $Scratch)
if ($Show) { $argv += '--show' }
if ($Keep) { $argv += '--keep' }
& node @argv
exit $LASTEXITCODE
