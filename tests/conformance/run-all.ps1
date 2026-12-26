# The conformance kit in the baseline (docs/runtime-spec.md section 9.1, 9.4 item 1, 11.7; MR.9): every runtime of the
# test pins, one table, one judgment. It runs latest.mjs's self-test (no network, no install, no runtime), builds
# ade-headless, then `latest.mjs --pins`:
# - the kit on each pin the registry's own detect rules find under tests\runtimes\<id>\ and beside the project in
#   test-runtimes\<id>\ (Claude Code 2.1.353; pi and OpenCode, as the owner installed them, docs/runtime-notes.md MR.0),
#   each found as the core finds a program the user picked (a scratch data folder whose settings.json names it), in every
#   auth mode its entry offers: pi and OpenCode also on their own sign-in, written by the kit's profile into scratch
#   folders of the run, never the user's own;
# - the generic ACP adapter on the kit's own scripted ACP agent (tests\conformance\fake-acp), in both modes, and on the
#   same agent added from the ACP catalogue (fake-acp\catalogue.json: the entry the Agents page writes from the core's
#   template, own login only, the generic tool map; contract.tools left out, latest.mjs KIT_ENTRIES says why);
# - the judgment by version (latest.mjs `judge`, section 9.2's last paragraph, 9.3): the baseline fails on a failed
#   scenario, a run without its report, a tool-map gap, a capability the entry declares that no run showed (but for those
#   latest.mjs's NOT_SHOWN_YET names, with why), and a tested line the kit no longer measures up to.
# A pin that is missing is said so, not skipped. Nothing is installed and no model is reached: the kit's fake model
# answers on 127.0.0.1. The tables, the coverage the kit measured and the verdicts go to <Scratch>\kit.md and kit.json.
# Usage: powershell -File tests\conformance\run-all.ps1 -Scratch <empty folder> [-ClaudeCode <claude.exe>]
#        [-PiEntry <rpc-entry.js>] [-OpenCode <opencode.exe>] [-Scenario <id>,...]
#   -ClaudeCode, -PiEntry, -OpenCode: that program instead of the pins found; -Scenario: only those scenarios (a partial
#   run, whose completeness is not judged).
# Run it under the machine's cargo lock: it builds ade-headless (cargo -j 1 --offline).
param(
    [Parameter(Mandatory)] [string] $Scratch,
    [string] $ClaudeCode = '',
    [string] $PiEntry = '',
    [string] $OpenCode = '',
    [string] $Scenario = ''
)
$ErrorActionPreference = 'Stop'
$ade = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSCommandPath))
New-Item -ItemType Directory -Force $Scratch | Out-Null
$Scratch = (Get-Item $Scratch).FullName
# Node removes what a run left: Claude Code's cache names folders after the working folder, past Windows PowerShell's
# path limit (C9).
foreach ($d in @(Get-ChildItem $Scratch -Force)) { & node -e "require('fs').rmSync(process.argv[1], { recursive: true, force: true })" $d.FullName }

& node "$ade\tests\conformance\latest.mjs" --self-test
if ($LASTEXITCODE -ne 0) { Write-Output 'latest.mjs --self-test failed'; exit 1 }
& cargo build -q -j 1 --offline -p ade-core --bin ade-headless --manifest-path "$ade\Cargo.toml"
if ($LASTEXITCODE -ne 0) { throw 'build failed' }

$a = @('--pins', '--scratch', $Scratch)
if ($ClaudeCode) { $a += @('--program', "claude-code=$ClaudeCode") }
if ($PiEntry) { $a += @('--program', "pi=$PiEntry") }
if ($OpenCode) { $a += @('--program', "opencode=$OpenCode") }
if ($Scenario) { $a += @('--scenario', $Scenario) }
& node "$ade\tests\conformance\latest.mjs" @a
exit $LASTEXITCODE
