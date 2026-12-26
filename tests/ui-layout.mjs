#!/usr/bin/env node
// Layout check for every view of the app and for the states behind a click.
//
//   node tests/ui-layout.mjs                       every view at the default window sizes
//   node tests/ui-layout.mjs --crawl               also click every control once and check what opens
//   node tests/ui-layout.mjs --views homelimits,settings --sizes 1280x720 --shots
//
// Options
//   --base <url>     use a dev server that is already running (default: start one on a free port
//                    with its own dependency cache, and stop only that one afterwards)
//   --sizes <list>   window sizes, e.g. 1280x720,1080x660 (default: the minimum window, a small
//                    laptop and the default window)
//   --views <list>   view names from VIEWS below, or all; a name that starts with ? is a query of its own
//   --query <text>   appended to every URL (for example a language switch)
//   --crawl          click every visible control once (and what the click reveals, one level deep)
//   --shots          save a full screenshot of every view
//   --out <dir>      where the report and the pictures go (default: a new folder in the temp dir)
//   --strict         exit 1 on information-level findings too
//   --selftest       check the check: known-bad fixtures must be reported, a sound one must be clean
//
// The check itself is tests/lib/layout-audit.mjs. Findings that are designed (a code pane that
// scrolls sideways) are listed in EXPECTED with the reason; everything else fails the run.
// A view can also say what it must do when used (BEHAVIOUR): DOM-level checks run in the page on
// the view as it opens, at every size; one that fails is a finding of kind `behaviour`.
// The UI under test is the mock (src/dev/mock.ts), driven by its screenshot hooks in the URL.
// Browser: ADE_TEST_BROWSER, or the first of Chrome and Edge found in the usual places.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LAYOUT_AUDIT, CLICKABLES, clickByKey, ROUTE } from './lib/layout-audit.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The keys a keyboard test presses by name (CDP Input.dispatchKeyEvent). A letter or digit not listed
 *  here is pressed as itself. */
const KEYS = {
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }, Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: String.fromCharCode(13) },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 }, ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 }, ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  Home: { key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 }, End: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
  ...Object.fromEntries([...'0123456789'].map((d) => [d, { key: d, code: `Digit${d}`, windowsVirtualKeyCode: 48 + Number(d), text: d }])),
};
/** How long one browser call may take before the view counts as failed. */
const CALL_TIMEOUT_MS = 45_000;

/** Every view the mock can show, by its screenshot hooks (documented at the end of src/dev/mock.ts). */
export const VIEWS = {
  // home and the composer's panels (the agent's chip is the bar's first since WR5: the project's panel is the second chip's)
  home: 'at=1500', homeproj: 'at=1500&prompt=1', homenet: 'at=1500&prompt=2', homeedit: 'at=1500&prompt=3', homelimits: 'at=1500&prompt=4',
  homerole1: 'at=1500&role=1', homerole3: 'at=1500&role=3',
  homepin: 'at=1500&ins=1&pin=1', composepin: 'at=1500&pmode=1&pproj=0&pgoal=1&ins=1&pin=1', checkspin: 'at=1500&proj=0&tab=3&ins=1&pin=1', runpin: 'at=1500&run=1&rv=live&ins=1&pin=1',
  // pipeline composer
  compose: 'at=1500&pmode=1&pproj=0&pgoal=1', best2: 'at=1500&pmode=2&pproj=0&pgoal=1', composenotes: 'at=1500&pmode=1&pproj=0&pgoal=1&notes=1',
  pstage: 'at=1500&pmode=1&pproj=0&pgoal=1&pstage=3', prole: 'at=1500&pmode=1&pproj=0&pgoal=1&prole=3',
  popt1: 'at=1500&pmode=1&pproj=0&pgoal=1&popt=1', popt2: 'at=1500&pmode=1&pproj=0&pgoal=1&popt=2', popt3: 'at=1500&pmode=1&pproj=0&pgoal=1&popt=3',
  // runs
  run: 'at=1500&run=1&rv=live', runart: 'at=1500&run=1&art=4', decide: 'at=1500&run=0&rv=decide', planok: 'at=1500&run=2&rv=decide',
  handoff: 'at=1500&run=1&rv=live&hp=1', convo: 'at=1500&run=1&art=4&convo=1', runins: 'at=1500&run=1&rv=live&ins=1',
  compare: 'at=1500&rv=compare', comparesame: 'at=1500&rv=compare&same=1', comparefile: 'at=1500&rv=compare&cmpf=1', adopt: 'at=1500&rv=compare&adopt=0', lane: 'at=1500&rv=compare&lane=1',
  // the decision's patch: a file the first text does not hold (and loading it), the project moved off the
  // base, rows that do not add up, a read that failed, a patch over the limit, real-world long values
  decidebig: 'at=1500&run=0&rv=decide&big=1', decidebigload: 'at=1500&run=0&rv=decide&big=1&pf=0', decidemoved: 'at=1500&run=0&rv=decide&moved=1',
  decidemis: 'at=1500&run=0&rv=decide&mis=1&pf=2', decideperr: 'at=1500&run=0&rv=decide&perr=1', decidehuge: 'at=1500&run=0&rv=decide&huge=1', decidelong: 'at=1500&run=0&rv=decide&long=1',
  // the stage map with a real-world check id and a custom role's long name (AU-5), and pinned beside the inspector
  maplong: 'at=1500&run=0&rv=live&long=1', maplongpin: 'at=1500&run=0&rv=live&long=1&ins=1&pin=1',
  // a generated file longer than one screenful of rows, a line padded far to the right, a binary file; the plan
  // approval while four other runs work
  decidegen: 'at=1500&run=0&rv=decide&gen=1', decidepad: 'at=1500&run=0&rv=decide&pad=1', decidebin: 'at=1500&run=0&rv=decide&bin=1',
  plancap: 'at=1500&run=6&rv=decide&cap=1',
  // the live stage blocked on two tool approvals: its node, the approval beside the map, the note under 审批 (AU-2)
  runasks: 'at=1500&run=1&rv=live&sappr=1',
  // the composer with the inspector pinned, on its 网络 tab, a blocked host with a long name: the badges keep
  // their room and nothing scrolls sideways (V-2)
  composepinnet: 'at=1500&pmode=1&pproj=0&pgoal=1&ins=1&pin=1&insp=1&nethost=1',
  // fix round 4: two long generated files (W1), a 200 KB line (W10), the GP-01 flags and issue, HEAD moved
  // between the click and the apply (R-5), 再改一轮 while four runs work (W4), a long failing check on Home
  // (W6), calls whose keys are named like an object's own members, a 300-character key, a call the card
  // cannot read (W7, W8), a run named with a direction override (W11), rule counts the core could not make (W9)
  decidegen2: 'at=1500&run=0&rv=decide&gen=2', decidewide: 'at=1500&run=0&rv=decide&wide=1', decidegp01: 'at=1500&run=0&rv=decide&gp01=1',
  decidehmove: 'at=1500&run=0&rv=decide&hmove=1', reworkcap: 'at=1500&run=0&rv=decide&rw=1&cap=1', homelong: 'at=1500&long=1&longfail=1',
  approvalsproto: 'at=2500&sel=0&appr=1&protokey=1', approvalsbad: 'at=2500&sel=0&appr=1&badcard=1', approvalslongkey: 'at=2500&sel=0&appr=1&longkey=1',
  runbidi: 'at=1500&run=1&rv=live&sappr=1&bidi=1', rolesfail: 'at=1500&open=settings&stab=1&rulefail=1',
  // fix round 4 (integration): rule counts the core could not finish in a large ignored folder (R-4's walk)
  rolescap: 'at=1500&open=settings&stab=1&rulecap=1',
  // repair of fix round 4: an Apply refused at once for a HEAD or a git config that changed after the view read
  // them (AW4-1), a row of zero-width spaces (AW4-2), a conflicting file named with a direction override (AW4-5),
  // an accepted plan whose titles hide characters (AW4-4), the approval note on a project's page and plan
  // (AW4-6), a patch read answered after a later one (AW4-11)
  decidehlate: 'at=1500&run=0&rv=decide&hlate=1', decidecfglate: 'at=1500&run=0&rv=decide&cfglate=1', decidezw: 'at=1500&run=0&rv=decide&zwrow=1',
  decideconflictbidi: 'at=1500&run=0&rv=decide&aconf=1&aconfbidi=1', planprophidok: 'at=1500&proj=1&tab=1&pphid=1&pok=1',
  projnote: 'at=1500&proj=0', plannote: 'at=1500&proj=0&tab=1', decidepatchrace: 'at=1500&run=0&rv=decide&patchrace=1',
  // the palette with a project folder of 90 characters: its hint gives way inside the row (V-2's sweep of narrow panels)
  palettelong: 'at=1500&open=palette&long=1',
  // the decision dock and the plan approval: an apply that conflicted or failed, a failed setup with its output (and
  // the inspector's card for it), 再改一轮 with budget left and without, a review that did not read the result, the
  // user's earlier request on the map and in 流程, a plan stage that handed in nothing (and the user's own steps),
  // titles that hide characters, an edited title
  decideconflict: 'at=1500&run=0&rv=decide&aconf=1', decidefailed: 'at=1500&run=0&rv=decide&afail=1', decidesetup: 'at=1500&run=0&rv=decide&sfail=1',
  inspsetup: 'at=1500&run=0&rv=decide&sfail=1&ins=1', rework: 'at=1500&run=0&rv=decide&rw=1', reworkbroke: 'at=1500&run=0&rv=decide&broke=1&rw=1',
  decidestale: 'at=1500&run=0&rv=decide&rmiss=1', runloop: 'at=1500&run=0&rv=live&rmiss=1&rloop=1', runask: 'at=1500&run=1&rv=live&ask=1',
  plannone: 'at=1500&run=2&rv=decide&nopl=1', planown: 'at=1500&run=2&rv=decide&nopl=1&pown=1', planhid: 'at=1500&run=2&rv=decide&phid=1', planedit: 'at=1500&run=2&rv=decide&pedit=1',
  // a task
  task: 'at=9000&sel=0', taskstep: 'at=9000&sel=0&act=0&step=1', changes: 'at=9000&sel=0&tab=1', manifest: 'at=9000&sel=0&tab=2', tab3: 'at=9000&sel=0&tab=3', brief: 'at=9000&sel=0&brief=1',
  net: 'at=9000&sel=0&insp=1', audit: 'at=9000&sel=0&insp=2',
  // approval cards with the whole call (a Write with the core's diff, an edit, an unknown tool), and long values
  approvals: 'at=2500&sel=0&appr=1', approvalslong: 'at=2500&sel=0&appr=1&long=1', changeslong: 'at=9000&sel=0&tab=1&long=1', manifestlong: 'at=9000&sel=0&tab=2&long=1',
  // overlays
  hud: 'at=1500&open=hud', palette: 'at=1500&open=palette',
  settings: 'at=1500&open=settings', roles: 'at=1500&open=settings&stab=1', privacy: 'at=1500&open=settings&stab=3',
  provadd: 'at=1500&open=settings&prov=add', provpreset: 'at=1500&open=settings&prov=add&preset=1', prov1: 'at=1500&open=settings&prov=1', provfetch: 'at=1500&open=settings&prov=1&fetch=1',
  // a project
  project: 'at=1500&proj=0', plan: 'at=1500&proj=0&tab=1', planitem: 'at=1500&proj=0&tab=1&gi=0', plangate: 'at=1500&proj=0&tab=1&gg=0', planphase: 'at=1500&proj=0&tab=1&gp=0',
  memory: 'at=1500&proj=0&tab=2', checks: 'at=1500&proj=0&tab=3', proj1: 'at=1500&proj=1&tab=1',
  // a proposal over a plan that changed and has an item in progress (and its second click), the same with only the
  // item in progress, a proposal that hides characters; a service whose new address would delete its stored key
  planstale: 'at=1500&proj=0&tab=1&pstale=1', planstaleok: 'at=1500&proj=0&tab=1&pstale=1&pok=1', planbusyok: 'at=1500&proj=0&tab=1&pbusy=1&pok=1',
  planprophid: 'at=1500&proj=1&tab=1&pphid=1', provkey: 'at=1500&open=settings&prov=1&keymove=1',
  // integration: a git config change to accept on its own, two unknown baselines, a clean room to run again, an
  // estimated cost, an apply that could not put a file back (and one that fails on the click), four other runs
  // working, a lane that waits after a conflict, a run's handoff whose words wait for the user
  decidecfg: 'at=1500&run=0&rv=decide&cfg=1', decidebunk: 'at=1500&run=0&rv=decide&bunk=1', decidereverify: 'at=1500&run=0&rv=decide&rvf=1',
  decideest: 'at=1500&run=0&rv=decide&est=1', decidedamaged: 'at=1500&run=0&rv=decide&afail=1&dmg=1', decidecap: 'at=1500&run=0&rv=decide&bunk=1&cap=1',
  runest: 'at=1500&run=0&rv=live&est=1&art=2', comparewhy: 'at=1500&rv=compare&lconf=1', approvalsstage: 'at=2500&sel=0&appr=1&stagepaths=1',
  // task controls (docs/controls-spec.md §8.7): the task with its dock, the dock's effort and model popovers,
  // the question card, a workflow approval, a workflow agent's approval in its block, the tray opened, a
  // thinking block opened, the hold after an interrupt; the composer's effort panel with ultracode on; a
  // service's capabilities and prices. quick=1 plays the live task's script ten times faster.
  taskdock: 'at=2500&quick=1&sel=0', ctleffort: 'at=2500&quick=1&sel=0&ctl=effort', ctlmodel: 'at=2500&quick=1&sel=0&ctl=model',
  question: 'at=2500&quick=1&sel=0&q=1', workflow: 'at=2500&quick=1&sel=0&wf=1', wfask: 'at=2500&quick=1&sel=0&wfask=1',
  tray: 'at=2500&quick=1&sel=0&bg=1', traywf: 'at=2500&quick=1&sel=0&bg=3', think: 'at=2500&quick=1&sel=0&think=1', paused: 'at=2500&quick=1&sel=0&paused=1',
  composeeffort: 'at=1500&cpanel=effort&ultra=1', wire: 'at=1500&open=settings&prov=1&wire=1',
  // the same surfaces with the model's words hostile (M5.5): markup repeated to 2,000 characters, a name that
  // speaks as the app, a direction override, as thinking, question, options, workflow, subtasks and command
  hostileq: 'at=2500&quick=1&sel=0&hostile=1&q=1', hostilewf: 'at=2500&quick=1&sel=0&hostile=1&wf=1', hostilewfask: 'at=2500&quick=1&sel=0&hostile=1&wfask=1',
  // the tray's opened row is the workflow's: a finished pill keeps to its icon and how it ended (QA F6), so the hostile name
  // and summary are read where they are shown, in the opened row; the command's direction override in the running pill
  hostilethink: 'at=2500&quick=1&sel=0&hostile=1&think=1', hostiletray: 'at=2500&quick=1&sel=0&hostile=1&bg=3',
  // the spend limit reached: the turn's line, the core's note, the task stopped (the notice of controls-spec §4.13)
  budget: 'at=2500&quick=1&sel=0&budget=1',
  // an ended task's last line, a custom role's effort rails and switches (a built-in role's values are the view roles)
  taskended: 'at=1500&sel=1', rolecustom: 'at=1500&open=settings&stab=1&prov=5&rctl=1',
  // the composer's limits panel: fast mode offered with the core's price factor
  composefast: 'at=1500&cpanel=limits',
  // QA fixes: a model request that failed (Claude Code's words under the app's sentence, F1); the composer's effort
  // chosen above what a service, a model or a role takes (F4)
  apierror: 'at=2500&quick=1&sel=0&apierr=1', composefit: 'at=1500&cpanel=effort',
  // agent runtimes (docs/runtime-spec.md §8.6 to §8.9, WR1): the Agents page with Claude Code and pi ready, with
  // nothing installed, pi's detail with its evidence and the coverage strip open (no Git Bash: its shell row
  // notes PowerShell); the install sheet before and while it runs; the first-run card. And more states: an install
  // that failed with its exit code, the first-run card with a runtime that needs signing in, partial coverage with
  // the ACP entries, a user's entry and entries that did not load
  agents: 'at=1500&runtimes=both&agents=1', agentsnone: 'at=1500&runtimes=none&agents=1', agentdetail: 'at=1500&runtimes=pi-nobash&agents=pi&ev=1&cov=1',
  agentinstall: 'at=1500&runtimes=none&install=claude-code', agentinstallrun: 'at=1500&runtimes=none&install=claude-code&irun=1&islow=1', onboarding: 'at=1500&runtimes=none',
  agentinstallfail: 'at=1500&runtimes=none&install=pi&irun=1&ifail=1', onboardfix: 'at=1500&runtimes=signin', agentspartial: 'at=1500&runtimes=opencode-partial&agents=opencode&cov=1',
  agentsinvalid: 'at=1500&runtimes=invalid-entry&agents=acme-agent', agentsold: 'at=1500&runtimes=claude-old&agents=1',
  // the runtime check (R8): 「更多 ACP agent」 with the shipped catalogue's agents, and once every one of them is added; the
  // gallery's pane in its states (the kinds, a filter that keeps none, loading, empty)
  agentsacp: 'at=1500&runtimes=all&agents=acp', agentsacpempty: 'at=1500&runtimes=all&agents=acp&acpempty=1', agentsacpgal: 'at=300&gallery=runtimes&area=page&only=acp',
  // the Part A check: the pipeline composer with no agent ready (its start waits, as the one-agent composer's send does)
  onboardpipe: 'at=1500&runtimes=none&pmode=1&pproj=0&pgoal=1',
  // the gallery's Agents page with a user's entry whose words are hostile (markup, a name that speaks as the app, a
  // direction override): text, never markup (M5.5's rule)
  agentshostile: 'at=300&gallery=runtimes&area=page&only=page-problems',
  // action cards and steps (docs/runtime-spec.md §8.5, §8.9; WR3): a write with the core's diff, a patch of three files,
  // pi's command with a key its map does not list, an integrator's tool its map names but does not class, the same with
  // its raw call opened, and two calls that ran without asking with the core's note of a coverage violation
  cardwrite: 'at=2500&sel=0&card=write', cardmulti: 'at=2500&sel=0&card=multi', cardrun: 'at=2500&sel=0&card=run', cardother: 'at=2500&sel=0&card=other',
  cardraw: 'at=2500&sel=0&card=other&raw=1', observedstep: 'at=2500&sel=0&observed=1',
  // a task's controls by its runtime (docs/runtime-spec.md §2.3, §2.4, §8.2; WR4): the composer and the dock on pi (effort
  // and thinking one knob, on DeepSeek whose models can turn thinking off; the dock's knob popover; a task started with
  // thinking off) and on OpenCode (the levels it takes, its coverage under the bar, a read-only role it cannot run, the
  // header's badges); Claude Code's are the views above. A switch of agent and the line that says what left the bar.
  composepi: 'at=1500&runtimes=both&agent=pi&cprov=1&cpanel=effort', composeoc: 'at=1500&runtimes=opencode-partial&agent=opencode&cpanel=effort',
  composeocro: 'at=1500&runtimes=opencode-partial&agent=opencode&role=3', composeswap: 'at=1500&runtimes=both',
  dockpi: 'at=2500&quick=1&sel=0&runtimes=both&agent=pi', dockpieffort: 'at=2500&quick=1&sel=0&runtimes=both&agent=pi&knob=on&ctl=effort',
  dockpioff: 'at=2500&quick=1&sel=0&runtimes=both&agent=pi&knob=off', dockoc: 'at=2500&quick=1&sel=0&runtimes=opencode-partial&agent=opencode',
  // the choice of a runtime (docs/runtime-spec.md §8.2, §8.3; WR5), with every group of agents (ready, one that needs a
  // sign-in, two not installed): the composer's picker open; a custom role's 「Agent」; the implement stage's, and lane B's
  // in a best-of-2; a stage that did not start because its agent is not ready, said from the catalog (the Part A check)
  pickerpop: 'at=1500&runtimes=all&pick=1', rolesruntime: 'at=1500&runtimes=all&open=settings&stab=1&prov=5&rrt=1',
  stageruntime: 'at=1500&runtimes=all&pmode=1&pproj=0&pgoal=1&pstage=1', lanesruntime: 'at=1500&runtimes=all&pmode=2&pproj=0&pgoal=1&pstage=2',
  stagefailrt: 'at=1500&runtimes=all&run=0&rv=decide&srt=1',
  // a message typed while the live task's turn is under way: Claude Code queues it, pi takes it into the turn (§8.2)
  busyqueued: 'at=2500&sel=0&midmsg=1', busytask: 'at=2500&sel=0', busysteered: 'at=2500&sel=0&runtimes=both&agent=pi&midmsg=1',
  // a project's 「默认 Agent」 on its overview (§8.3)
  projectruntime: 'at=1500&runtimes=all&proj=0&prt=1',
  // own login and the meter's modes (docs/runtime-spec.md §7.2 to §7.5, §8.4; WR6): the composer on pi signed in on its own
  // plan (its own models, the plan's note on the spend limit); the live task on pi's own sign-in, its meter the agent's
  // own dollars, then a plan's tokens and windows; the hold after an interrupt on pi's own sign-in
  ownlogin: 'at=1500&runtimes=plan&cpanel=limits', meteragent: 'at=2500&quick=1&sel=0&runtimes=both&agent=pi&meter=agent',
  meterplan: 'at=2500&quick=1&sel=0&runtimes=both&agent=pi&meter=plan', pausedown: 'at=2500&quick=1&sel=0&runtimes=both&agent=pi&meter=agent&paused=1',
  // the fix stage (window-2, R1): a host the proxy refused the live task's own sign-in, on the user's own entry (「允许这个主机」
  // offered) and on the shipped one (nothing offered)
  hostref: 'at=2500&sel=0&runtimes=both&agent=pi&meter=agent&hostref=user', hostrefbi: 'at=2500&sel=0&runtimes=both&agent=pi&meter=agent&hostref=builtin',
  // evidence over claims (docs/anti-laziness-spec.md §5.2, §5.7; W1): the live task's stop in each state the core judges it,
  // with items for the user's look, sent back and then passed, sent back after the stop, its sheet open, and on a runtime
  // without a settle gate (OpenCode: no measuring hold, the push after the turn ended). More: a stop that waits for
  // background agents, a chat that changed nothing, the after-stop push on Claude Code, the gallery's hostile words, and
  // the project's turn-end checks with an end-to-end check that is off by default
  evpassed: 'at=2500&quick=1&sel=0&ev=passed', evpreexisting: 'at=2500&quick=1&sel=0&ev=preexisting', evfailing: 'at=2500&quick=1&sel=0&ev=failing',
  evgaps: 'at=2500&quick=1&sel=0&ev=gaps', evdeclared: 'at=2500&quick=1&sel=0&ev=declared', evunchecked: 'at=2500&quick=1&sel=0&ev=unchecked',
  evblocked: 'at=2500&quick=1&sel=0&ev=blocked', evmeasuring: 'at=2500&quick=1&sel=0&ev=measuring', evafter: 'at=2500&quick=1&sel=0&ev=after',
  evattention: 'at=2500&quick=1&sel=0&ev=passed&attn=1', evpush: 'at=2500&quick=1&sel=0&push=1', evsheet: 'at=2500&quick=1&sel=0&ev=gaps&attn=1&sheet=1',
  evemulated: 'at=2500&quick=1&sel=0&ev=gaps&settle=none',
  // the fix stage (E8, E10): the pipeline's flags over a plain task's change, each by its reason, in the open sheet
  evflags: 'at=2500&quick=1&sel=0&ev=passed&attn=1&flags=1&sheet=1',
  evpending: 'at=2500&quick=1&sel=0&ev=pending', evnochange: 'at=2500&quick=1&sel=0&ev=nochange', evapush: 'at=2500&quick=1&sel=0&apush=1',
  evhostile: 'at=300&gallery=evidence&area=sheet&only=hostile', evproject: 'at=1500&proj=0&tab=3&evbuild=1', evcompose: 'at=1500', evnochecks: 'at=1500&sel=2', evsheettop: 'at=2500&quick=1&sel=0&ev=gaps&attn=1&sheet=top', evcut: 'at=2500&quick=1&sel=0&paused=1&cut=1',
  // evidence over claims in pipelines (docs/anti-laziness-spec.md §5.3, §5.7; W2): the decision with an unfinished part
  // left (Red) and with it kept (Amber), the implementer's declared items at the decision, a NeedsYou blocked; on the map,
  // the evidence loop and an attempt's band, and the tester's retry with its fail-to-pass fact; the gallery's run area
  rundecideev: 'at=1500&run=0&rv=decide&evd=gaps', runblocked: 'at=1500&run=0&rv=decide&evd=blocked',
  rundecideacc: 'at=1500&run=0&rv=decide&evd=accepted', rundecideopen: 'at=1500&run=0&rv=decide&evd=open',
  runmapev: 'at=1500&run=0&rv=live&evd=gaps&art=2', runf2p: 'at=1500&run=0&rv=live&evd=f2p&art=4', evrun: 'at=300&gallery=evidence&area=run',
  // the step 6 check: a review's record names the generated file it was not asked to read (§4.7)
  runnotrev: 'at=1500&run=0&rv=live&gen=1&art=3',
  // reliability and rules (docs/anti-laziness-spec.md §5.4, §5.7; W3): a model's fold in Settings → 模型服务 (Claude Opus on
  // Claude Code, strict), Settings → 证据规则, and the same when the override file was not used; the gallery's two areas
  reliability: 'at=1500&rel=1', rules: 'at=1500&rules=1', rulesfb: 'at=1500&rules=1&rulesfb=1',
  evrel: 'at=300&gallery=evidence&area=reliability', evrules: 'at=300&gallery=evidence&area=rules',
  // loops and compaction (docs/anti-laziness-spec.md §5.5, §5.7; W4): the loop card after the core interrupted the agent, the
  // compaction divider with the brief's line (Claude Code), the loop note carried with OpenCode's after-stop push, and the
  // brief carried there (its divider without the line); the gallery's two areas
  loop: 'at=2500&quick=1&sel=0&loop=1', compact: 'at=2500&quick=1&sel=0&compact=1&ev=passed', evcarried: 'at=2500&quick=1&sel=0&ev=gaps&settle=none&carried=loop',
  evcarriedbrief: 'at=2500&quick=1&sel=0&ev=gaps&settle=none&carried=brief', evloop: 'at=300&gallery=evidence&area=loop', evcarriedg: 'at=300&gallery=evidence&area=carried',
};

/** Findings that are the design, each with the reason. `in` and `el` are tested against the finding. */
export const EXPECTED = [
  { kind: 'hscroll', el: /\.diff|\.code|\.hp-text|^pre/, why: 'code and diffs scroll sideways instead of wrapping' },
  { kind: 'hscroll', el: /gantt|\.g-scroll|\.plan-scroll|timeline/, why: 'the plan board is a timeline' },
];
/** Page errors that are the test, each with the reason: the view feeds the window something broken on purpose. */
export const EXPECTED_ERRORS = [
  { view: 'approvalsbad', text: /The above error occurred in the <Card> component/, why: 'React reports the error the approval card\'s boundary caught (W7: a call the card cannot read)' },
];
const INFO = new Set(['truncated']);   // reported, but only fails the run with --strict

function args() {
  const a = process.argv.slice(2);
  const o = { sizes: '1080x660,1280x720,1440x900', views: 'all', query: '', crawl: false, shots: false, strict: false, selftest: false, base: '', out: '' };
  for (let i = 0; i < a.length; i++) {
    const k = a[i].replace(/^--/, '');
    if (!(k in o)) throw new Error(`unknown option ${a[i]}`);
    if (typeof o[k] === 'boolean') o[k] = true; else o[k] = a[++i] ?? '';
  }
  return o;
}

function findBrowser() {
  const env = process.env.ADE_TEST_BROWSER;
  if (env) { if (fs.existsSync(env)) return env; throw new Error(`ADE_TEST_BROWSER points at a file that does not exist: ${env}`); }
  const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  for (const rel of ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe', 'Chromium/Application/chrome.exe']) {
    for (const root of roots) { const p = path.join(root, rel); if (fs.existsSync(p)) return p; }
  }
  for (const p of ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge']) if (fs.existsSync(p)) return p;
  throw new Error('No Chrome, Edge or Chromium found. Set ADE_TEST_BROWSER to the browser program.');
}

const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.unref(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

/** A dev server of our own: free port, own dependency cache, so a server someone else runs is never touched. */
async function startVite(out) {
  const port = await freePort();
  const cfg = path.join(out, 'vite.layout.config.mjs');
  const plugin = pathToFileURL(path.join(APP, 'node_modules/@vitejs/plugin-react/dist/index.js')).href;
  fs.writeFileSync(cfg, `import react from ${JSON.stringify(plugin)};\nexport default { root: ${JSON.stringify(APP)}, plugins: [react()], clearScreen: false, cacheDir: ${JSON.stringify(path.join(out, 'vite-cache'))}, server: { port: ${port}, strictPort: true, host: '127.0.0.1', fs: { allow: [${JSON.stringify(APP)}, ${JSON.stringify(out)}] } } };\n`);
  const proc = spawn(process.execPath, [path.join(APP, 'node_modules/vite/bin/vite.js'), '--config', cfg], { cwd: APP, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 240; i++) {
    if (proc.exitCode != null) throw new Error(`the dev server stopped at once (exit ${proc.exitCode})`);
    try { if ((await fetch(base)).ok) return { base, stop: () => { try { proc.kill(); } catch { /* gone */ } } }; } catch { /* not up yet */ }
    await sleep(250);
  }
  proc.kill();
  throw new Error('the dev server did not answer within 60 s');
}

async function launch(out) {
  const port = await freePort();
  const profile = path.join(out, 'browser-profile');
  const proc = spawn(findBrowser(), [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--force-device-scale-factor=1',
    `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--window-size=1280,720', 'about:blank',
  ], { stdio: 'ignore' });
  let ver;
  for (let i = 0; i < 80 && !ver; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await sleep(250); } }
  if (!ver) { proc.kill(); throw new Error('the browser did not start'); }
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('could not attach to the browser')); });
  let id = 0;
  const waiting = new Map();
  const listeners = new Map();   // sessionId -> fn(method, params)
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) { const w = waiting.get(msg.id); waiting.delete(msg.id); msg.error ? w.rej(new Error(`${w.method}: ${JSON.stringify(msg.error)}`)) : w.res(msg.result); }
    else if (msg.method && msg.sessionId && listeners.has(msg.sessionId)) listeners.get(msg.sessionId)(msg.method, msg.params);
  };
  // No call waits for ever: a renderer that died (a machine out of memory) never answers.
  const once = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const n = ++id;
    const timer = setTimeout(() => { waiting.delete(n); rej(new Error(`${method}: no answer in ${CALL_TIMEOUT_MS / 1000} s`)); }, CALL_TIMEOUT_MS);
    waiting.set(n, { res: (v) => { clearTimeout(timer); res(v); }, rej: (e) => { clearTimeout(timer); rej(e); }, method });
    try { ws.send(JSON.stringify({ id: n, method, params, sessionId })); } catch (e) { clearTimeout(timer); waiting.delete(n); rej(new Error(`${method}: the browser is gone (${e.message})`)); }
  });
  // a machine short of memory sometimes fails one call: try again before giving up
  const send = async (method, params, sessionId) => { for (let i = 0; ; i++) { try { return await once(method, params, sessionId); } catch (e) { if (i >= 2 || !/Internal error/.test(e.message)) throw e; await sleep(1500); } } };

  async function page(w, h, base) {
    const { browserContextId } = await send('Target.createBrowserContext', { disposeOnDetach: true });   // nothing remembered leaks between sizes
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (method, params) => send(method, params, sessionId);
    const errors = [];
    listeners.set(sessionId, (method, params) => {
      if (method === 'Runtime.exceptionThrown') errors.push(String(params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text ?? 'exception').split('\n')[0]);
      // every argument (a format string alone says nothing), an error by its first line, all on one line
      else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') errors.push(params.args.map((x) => (x.type === 'string' ? x.value : String(x.value ?? x.description ?? '').split('\n')[0])).join(' ').replace(/\s+/g, ' ').trim().slice(0, 300));
    });
    await s('Page.enable'); await s('Runtime.enable');
    await s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    const api = {
      errors,
      /** Loads a view and waits for its hooks. False when the app never drew: a blank page has
       *  no findings, and must not pass as a clean one. One reload is tried (a dev server that
       *  was busy rebuilding answers the second time). */
      async goto(query) {
        const at = Number(new URLSearchParams(query).get('at') ?? 0);
        for (let attempt = 0; attempt < 2; attempt++) {
          await api.eval('localStorage.clear()').catch(() => {});   // nothing a view remembered (a pinned inspector) reaches the next
          await s('Page.navigate', { url: base + (query ? `?${query}` : '') });
          await sleep(at + 900);   // the hooks in the URL run at `at`, some of them a little later
          let last = '', same = 0;
          for (let i = 0; i < 24 && same < 2; i++) {   // then until the page stops changing
            await sleep(300);
            const now = await api.eval(STATE).catch(() => '');
            same = now && now === last ? same + 1 : 0;
            last = now;
          }
          if (await api.eval(DRAWN).catch(() => false)) return true;
        }
        return false;
      },
      async gotoUrl(url, wait = 500) { await s('Page.navigate', { url }); await sleep(wait); },
      async eval(expr) {
        const r = await s('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
        return r.result.value;
      },
      async shot(file, clip) {
        const { data } = await s('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
        fs.writeFileSync(file, Buffer.from(data, 'base64'));
      },
      async escape() {
        const k = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
        await s('Input.dispatchKeyEvent', { type: 'keyDown', ...k }); await s('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
      },
      /** A real key press, as the keyboard sends it (tests/ui-keys.mjs): `mods` 1 Alt, 2 Ctrl, 4 Meta, 8 Shift. */
      async press(name, mods = 0) {
        const k = KEYS[name] ?? { key: name, code: `Key${name.toUpperCase()}`, windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0), text: name };
        const text = mods & 2 ? undefined : k.text;
        await s('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', modifiers: mods, key: k.key, code: k.code, windowsVirtualKeyCode: k.windowsVirtualKeyCode, ...(text ? { text, unmodifiedText: text } : {}) });
        await s('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: mods, key: k.key, code: k.code, windowsVirtualKeyCode: k.windowsVirtualKeyCode });
      },
      /** Typed text, as an input method commits it. */
      type: (text) => s('Input.insertText', { text }),
      /** A real mouse move to the middle of the first element `sel` matches (tests/ui-keys.mjs, QA F7). false: none. */
      async hover(sel) {
        const at = await api.eval(`(() => { const b = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return b ? [b.left + b.width / 2, b.top + b.height / 2] : null; })()`);
        if (!at) return false;
        await s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at[0], y: at[1], button: 'none' });
        return at;
      },
      /** A real click there: moved to, pressed and released, as a mouse does. */
      async mouse(sel) {
        const at = await api.hover(sel);
        if (!at) return false;
        await s('Input.dispatchMouseEvent', { type: 'mousePressed', x: at[0], y: at[1], button: 'left', clickCount: 1, buttons: 1 });
        await s('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at[0], y: at[1], button: 'left', clickCount: 1, buttons: 0 });
        return true;
      },
      audit: () => api.eval(LAYOUT_AUDIT),
      async close() { listeners.delete(sessionId); await send('Target.closeTarget', { targetId }); },
    };
    return api;
  }
  async function close() {
    try { await once('Browser.close'); } catch { /* already gone */ }
    await sleep(400);
    try { proc.kill(); } catch { /* gone */ }
  }
  return { page, close };
}

/** In the page: a cheap fingerprint of what is drawn, to tell when it has stopped changing. */
const STATE = `(() => document.querySelectorAll('*').length + ':' + document.body.innerText.length + ':' + [...document.querySelectorAll('.home, .pj-body, .run-body, main')].map((e) => e.scrollTop).join(','))()`;

/** What a view must show without scrolling: the thing the view is for. A selector that matches
 *  nothing, or an element not wholly inside the window, is a finding. */
export const MUST_SEE = {
  home: ['.prompt textarea', '.prompt .send'],
  homeproj: ['.cappanel'], homenet: ['.cappanel'], homelimits: ['.cappanel', '.prompt .send'],
  homepin: ['.prompt textarea', '.prompt .send'],
  compose: ['.prompt.pipe textarea'], best2: ['.prompt.pipe textarea'],
  settings: ['.modal'], palette: ['.palette input'],
  decide: ['.dock-bar .db-row'], decidebig: ['.dock-bar .db-hint'], decidemoved: ['.dock-bar .db-hint'], decidemis: ['.dock-bar .db-hint'], decideperr: ['.dock-bar .db-hint'],
  decidehuge: ['.dock-bar .db-hint'], decidelong: ['.dock-bar .db-row'], adopt: ['.dock-bar .db-row'],
  decideconflict: ['.dock-bar .db-result', '.needs .nd-title'], decidefailed: ['.dock-bar .db-result'], decidesetup: ['.needs .nd-sub', '.needs .nd-acts'],
  rework: ['#rw-note', '.dock-bar .db-row .btn.primary'], reworkbroke: ['.dock-bar .db-hint.bad', '.dock-bar .db-left'], decidestale: ['.verdict .vc-desc'],
  runloop: ['.smap .myou.on'], runask: ['.rl-ask'], plannone: ['.dock-bar .db-row', '.pa-opts'], planown: ['.dock-bar .db-row'], planhid: ['.dock-bar .db-row'], planedit: ['.dock-bar .db-hint'],
  planstaleok: ['.pp-confirm'], planbusyok: ['.pp-confirm'], provkey: ['.pf-note.warn'],
  decidecfg: ['.cfgchange .cfg-ok', '.dock-bar .db-hint'], decidebunk: ['.needs .nd-acts'], decidereverify: ['.dock-bar [data-dock="reverify"]'],
  decidedamaged: ['.needs .nd-files', '.dock-bar .db-result'], decidecap: ['.needs .nd-sub.attn'], comparewhy: ['.lane .ln-why'],
  decidegen: ['.dock-bar .db-hint'], plancap: ['.dock-bar .db-hint.bad'], runasks: ['.mnode.asks', '.ask-note .btn'],
  decidegen2: ['.dock-bar .db-hint'], decidewide: ['.dock-bar .db-hint'], decidegp01: ['.dock-bar .db-row'], decidehmove: ['.dock-bar .db-row'],
  reworkcap: ['.dock-bar .db-hint.bad', '.dock-bar .db-confirm .btn.primary'], homelong: ['.dstrip .dcard .facts'], runbidi: ['.ask-note .btn'],
  palettelong: ['.palette input'],
  decidehlate: ['.dock-bar .db-row'], decidecfglate: ['.dock-bar .db-row'], decidezw: ['.dock-bar .db-hint'], decideconflictbidi: ['.dock-bar .db-result', '.needs .nd-title'],
  decidepatchrace: ['.dock-bar .db-row'],
  // task controls: what each view is for is in sight (the dock, the open popover, the card's answers, the tray's row)
  taskdock: ['.composer .dock', '.task-head .spendmeter'], ctleffort: ['.ctl-pop.effort .erail'], ctlmodel: ['.ctl-pop.model .modelpop-list'],
  // the question card is read from its top (QA F5): its head is in sight when it comes. Taller than the conversation
  // (two questions at 1080 and 1280), its answer is below; Ctrl+Enter answers from anywhere in it (tests/ui-keys.mjs)
  question: ['.qcard .q-head'], workflow: ['.wfcard .wf-foot .wf-always'], wfask: ['.agent-block .inline-approval .btn.allow'],
  tray: ['.bgtray .bg-detail'], traywf: ['.bgtray .bg-agents'], think: ['.think-body .think-text'], paused: ['.composer textarea', '.state-tag.attn'],
  composeeffort: ['.cappanel .erail', '.prompt .ultra-hint'], wire: ['.wirebox .wirebox-chips'],
  // the hostile question card is read from its top as well (QA F5): its answer is below the model's long words
  hostileq: ['.qcard .q-head'], hostilewf: ['.wfcard .wf-foot .wf-always'], hostilewfask: ['.agent-block .inline-approval .btn.allow'],
  hostilethink: ['.think-body .think-text'], hostiletray: ['.bgtray .bg-detail'],
  // the spend limit's end is said once, by the core's note (QA F8): no turn line of its own
  budget: ['.note.ctl-core.bad'],
  taskended: ['.composer .dock.ended'], rolecustom: ['.role-ctl .role-ctl-rails'], composefast: ['.cappanel .cp-fast .fastrow'],
  apierror: ['.convo .ctl-corewrap .ctl-hostline'], composefit: ['.prompt .capbar .effortchip', '.cappanel .erail'],
  // agent runtimes: the list and the doctor's summary; a missing runtime's 安装; the evidence; the command and its run
  // button; the console's wait and the way out; the first-run card's first 安装 and the held send button
  agents: ['.rt-list .rt-row.on', '.rt-detail .rt-doctor .rt-sum'], agentsnone: ['.rt-list', '.rt-actions [data-act="install"]'],
  agentdetail: ['.rt-doctor .rt-evidence'], agentinstall: ['.rt-sheet .rt-cmd-text', '.rt-sheet [data-act="run"]'],
  agentinstallrun: ['.rt-sheet .rt-wait-say', '.rt-sheet [data-act="cancel"]'], onboarding: ['.ob .ob-card [data-act="install"]', '.prompt .send'],
  agentinstallfail: ['.rt-sheet .rt-fail-say', '.rt-sheet [data-act="retry"]'], onboardfix: ['.ob .ob-fix .btn'], agentspartial: ['.rt-detail .rt-pill'],
  agentsinvalid: ['.rt-more .rt-more-btn.attn'], agentsold: ['.rt-detail .rt-actions [data-act="update"]'],
  agentsacp: ['.rt-acp-pane .rt-acp-filter input', '.rt-acp-pane .rt-acp-tile[data-acp="amp-acp"]'], agentsacpempty: ['.rt-acp-pane .rt-acp-state'],
  agentsacpgal: ['.rt-acp-pane .rt-acp-tile[data-acp="qwen-code"] .rt-acp-kind'],
  // the held start and its reason (the request filled, the composer scrolled to them); the card is above, in the mode bar's place
  onboardpipe: ['.prompt.pipe .send.wide', '.prompt.pipe .capsend .hint'],
  // action cards: the head (verb, target, runtime chip) of the card the view is for; a step that ran without asking and the core's note
  cardwrite: ['.inline-approval .acard[data-class="write"] .axn-head', '.inline-approval .acard[data-class="write"] .axn-rt'],
  cardmulti: ['.inline-approval .acard[data-class="edit"] .axn-count', '.inline-approval .acard[data-class="edit"] .axn-target-group .axn-tg-head'],
  cardrun: ['.inline-approval .acard[data-class="run_command"] .axn-head', '.inline-approval .acard[data-class="run_command"] .axn-unlisted .axn-mark'],
  cardother: ['.inline-approval .acard[data-class="other"] .axn-verb', '.inline-approval .acard[data-class="other"] .axn-raw-btn'],
  cardraw: ['.inline-approval .acard .axn-raw-body .axn-raw-map'], observedstep: ['.step .axn-observed-row .axn-observed', '.convo .ctl-corewrap'],
  // a task's controls by its runtime: the knob's 关闭思考 and the send button; the coverage line and the rail; the reason a
  // read-only role cannot start; the dock's model, its knob popover and its effort control; the header's badges
  composepi: ['.cappanel .erail [data-stop="off"]', '.prompt .send'], composeoc: ['.prompt .agent-cov .cov-badge', '.cappanel .erail'],
  composeocro: ['.prompt .agent-cov .cov-badge', '.prompt .send'], composeswap: ['.prompt .send'],
  dockpi: ['.composer .dock .dockbtn.model'], dockpieffort: ['.ctl-pop.effort .erail [data-stop="off"]'], dockpioff: ['.composer .dock .dockbtn.effort'],
  dockoc: ['.composer .dock', '.task-head .th-meta .cov-badge'],
  // the choice of a runtime: the picker's agent rows and its last row (the Agents page); the 「Agent」 of a role, a stage,
  // lane B; the stopped run's reason
  pickerpop: ['.agent-pop [role="option"][data-runtime="claude-code"]', '.agent-pop [role="option"][data-runtime="goose"]', '.agent-pop .agent-manage'],
  rolesruntime: ['.pd [data-field="runtime"] .agent-field'], stageruntime: ['.cappanel [data-field="runtime"] .agent-field'],
  lanesruntime: ['.cappanel [data-field="runtime"] .agent-field'], stagefailrt: ['.needs .nd-sub'],
  busyqueued: ['.msg-user .msg-busy'], busytask: ['.task-head .th-agent'], busysteered: ['.msg-user .msg-busy'], projectruntime: ['.ov-side [data-field="runtime"] .agent-field'],
  // own login and the meter's modes: the agent's own models and the plan's note; the header's own login and its meter with
  // the word of its mode; the hold's note and what own login adds to it
  ownlogin: ['.cappanel .own-models button[data-model]', '.cappanel .rt-limit-why', '.prompt .send'],
  meteragent: ['.task-head .th-own', '.task-head .spendmeter[data-basis="usd"] .spendmeter-tag'],
  meterplan: ['.task-head .spendmeter[data-basis="plan"] .spendmeter-tag', '.task-head .spendmeter[data-basis="plan"] .spendmeter-line'],
  pausedown: ['.composer textarea', '.state-tag.attn'],
  hostref: ['.convo [data-host-refused] [data-act="allow-host"]'], hostrefbi: ['.convo .ctl-corewrap .note.ctl-core'],
  // evidence: the stop's line where the conversation ends (its seal, headline and chevron), the card a state brings, the
  // measuring hold's skip, the after-stop lane's running count, the stitch, the sheet's footer, the project's switches
  evpassed: ['.convo .ev-line .ev-headline', '.convo .ev-line .ev-chev'], evpreexisting: ['.convo .ev-line .ev-headline'], evfailing: ['.convo .ev-line .ev-headline', '.convo .ev-notes'],
  evgaps: ['.convo .ev-line .ev-headline', '.convo .ev-notes'], evdeclared: ['.convo .ev-card[data-card="declared"] .ev-foot .btn'], evunchecked: ['.convo .ev-notes'],
  evblocked: ['.convo .ev-card[data-card="blocked"] .ev-card-row'], evmeasuring: ['.convo .ev-measuring .ev-skip'], evafter: ['.convo .ev-line .ev-after', '.convo .ev-line .ev-skip'],
  evattention: ['.convo .ev-line .ev-attn'], evpush: ['.convo .ev-line .ev-pushes'], evsheet: ['.convo .ev-sheet .ev-foot .btn'], evflags: ['.convo .ev-sheet .ev-hrow .ev-match'],
  evemulated: ['.convo .ev-stitch.after .ev-stitch-title'], evpending: ['.convo .ev-line .ev-headline'], evnochange: ['.convo .ev-line .ev-headline'],
  evapush: ['.convo .ev-line .ev-pushes'], evproject: ['.ev-project .ev-prow[data-check="e2e"]'], evcompose: ['.prompt .ev-preview'], evnochecks: ['.convo .ev-notes .linkbtn'], evsheettop: ['.convo .ev-sheet .ev-sheet-head'], evcut: ['.convo .ev-cutrow .ev-cut'],
  // evidence in pipelines (W2): the dock where the decision is made, the blocked card's ways on, the map's evidence loop
  rundecideev: ['.dock-bar .db-row'], rundecideacc: ['.dock-bar .db-row'], rundecideopen: ['.dock-bar .db-row'],
  runblocked: ['.needs .nd-title', '.needs .nd-acts .btn.primary'], runmapev: ['.smap .rw-label.ev-cause'], runf2p: ['.smap .mnode.on'], runnotrev: ['.smap .mnode.on'],
  // reliability and rules (W3): the open fold's pin, the rules' heads and the override file's button, the fallback's note
  reliability: ['.ev-relfold.open .ev-rchip[data-runtime="claude-code"]'], rules: ['.ev-rules .ev-rhead', '.ev-rules-head [data-act="overlay"]'], rulesfb: ['.ev-rules-fallback'],
  // loops and compaction (W4): the card's ways on and the message box, the divider's brief line, the carried notes
  loop: ['.convo .ev-card[data-card="loop"] [data-act="hint"]', '.composer textarea'], compact: ['.convo .ev-compacted .ev-compacted-brief'],
  evcarried: ['.convo .ev-carried.on-push .ev-said-btn'], evcarriedbrief: ['.convo .ev-carried.on-push[data-what="brief"] .ev-said-btn'],
};

/** AW4-6, on a project's page: the approval note keeps clear of where the project's name is drawn (its input
 *  spans the page), so it is not dropped onto the controls under the title: every tab and every button of the
 *  plan's toolbar stays visible and clickable at the middle of each thing it draws (its icon, its label, its
 *  count). Where the inspector is docked beside the page there is no note. Runs in the page: it uses nothing
 *  from this file. */
const NOTE_LEAVES_THE_PAGE_HEAD = async (h) => {
  if (document.querySelector('aside.inspector:not(.overlay)')) return [true, 'the inspector is docked here: no note'];
  window.adeMock.ask();
  const note = await h.wait(() => document.querySelector('.ask-note'));
  if (!note) return [false, 'no note'];
  await h.sleep(300);
  const nb = h.box(note);
  const name = document.querySelector('[data-page-title]');
  const cs = getComputedStyle(name);
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = cs.font;
  const at = h.box(name);
  const left = at.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
  const text = { left, right: left + ctx.measureText(name.value ?? name.textContent).width, top: at.top, bottom: at.bottom };
  // What a control draws: each element in it, and each piece of its own text.
  const parts = (b) => [
    ...[...b.querySelectorAll('*')].map((x) => x.getBoundingClientRect()),
    ...[...b.childNodes].filter((x) => x.nodeType === 3 && x.textContent.trim()).map((x) => { const r = document.createRange(); r.selectNodeContents(x); return r.getBoundingClientRect(); }),
  ].filter((r) => r.width > 0 && r.height > 0);
  const hidden = h.all('nav.tabs button, .plan-bar button').filter((b) => parts(b).some((r) => {
    const el = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    return !el || !b.contains(el);
  })).map((b) => b.textContent.trim());
  const seen = { note: [nb.left, nb.top, nb.right, nb.bottom].map(Math.round), drop: note.style.getPropertyValue('--note-drop'), clearOfName: !h.meet(nb, text), hidden };
  return [seen.clearOfName && !hidden.length && !seen.drop, seen];
};

/** What a view must do when it is used: DOM-level checks of behaviour the unit tests cannot see,
 *  run in the page after the view's layout check, each on the view as it opens. A check is given
 *  the helpers below and returns [passed, what it saw]; a check that fails or throws is a finding
 *  (`behaviour`). The functions run in the page: they use nothing from this file. */
/** M5.5: the model's hostile words (markup to 2,000 characters, a name that speaks as the app, a direction
 *  override) are text: no element was made from them, the markup reads as characters, the override is
 *  shown as ⟦U+202E⟧. Runs in the page: it uses nothing from this file. */
const HOSTILE_IS_TEXT = async () => {
  const body = document.body.innerText;
  const seen = { made: document.querySelectorAll('img[src="x"], [onerror]').length, markup: body.includes('<img src=x onerror=alert(1)>'), bidi: body.includes('⟦U+202E⟧'), fake: body.includes('（已通过安全检查）') };
  return [seen.made === 0 && seen.markup && seen.bidi && seen.fake, seen];
};
const HOSTILE = { 'the model\'s hostile words show as plain text': HOSTILE_IS_TEXT };

export const BEHAVIOUR = {
  hostileq: HOSTILE, hostilewf: HOSTILE, hostilewfask: HOSTILE, hostilethink: HOSTILE, hostiletray: HOSTILE,
  // ----- evidence over claims (docs/anti-laziness-spec.md §5.2; W1): what each surface says and does. Texts in both languages.
  evhostile: HOSTILE,
  evpassed: {
    'the turn says the checks passed, never 本轮完成; the seal is green; between turns the header joins the verdict': async (h) => {
      const line = await h.wait(() => document.querySelector('.convo .ev-line'));
      if (!line) return [false, 'no evidence line'];
      const seen = {
        head: h.text('.convo .ev-line .ev-headline'), arcs: line.querySelector('.ev-seal')?.dataset.arcs ?? null,
        done: document.querySelector('.convo').innerText.includes('本轮完成'), tag: h.text('.task-head .state-tag'),
      };
      return [/^(检查通过|Checks passed)$/.test(seen.head) && seen.arcs === 'ok,ok,ok' && !seen.done && /检查通过|Checks passed/.test(seen.tag), seen];
    },
    // §5.2 item 4: the sheet opens from the chevron or from a chip; from a chip, on that check's row
    'a check chip opens the sheet with its own row in view': async (h) => {
      const chips = await h.wait(() => { const all = document.querySelectorAll('.convo .ev-line .ev-chip[data-check]'); return all.length ? all : null; });
      if (!chips) return [false, 'no check chip'];
      const chip = chips[chips.length - 1], id = chip.dataset.check;
      chip.click();
      const row = await h.wait(() => [...document.querySelectorAll('.convo .ev-sheet [data-row]')].find((x) => x.dataset.row === `check:${id}`));
      if (!row) return [false, { id, sheet: !!document.querySelector('.convo .ev-sheet') }];
      await h.sleep(200);
      const b = row.getBoundingClientRect(), c = document.querySelector('.convo').getBoundingClientRect();
      const seen = { id, top: Math.round(b.top), bottom: Math.round(b.bottom), convo: [Math.round(c.top), Math.round(c.bottom)], expanded: chip.closest('.ev-line')?.querySelector('.ev-chev')?.getAttribute('aria-expanded') ?? null };
      return [b.top >= c.top - 1 && b.bottom <= c.bottom + 1 && seen.expanded === 'true', seen];
    },
  },
  evsheet: {
    'the sheet: the agent\'s words in their frame beside the record; a false alarm marks its row; send-back opens its note field, Esc closes it': async (h) => {
      const sheet = await h.wait(() => document.querySelector('.convo .ev-sheet'));
      if (!sheet) return [false, 'no sheet'];
      const seen = { said: sheet.querySelector('.ev-said-label')?.textContent ?? null, rows: sheet.querySelectorAll('.ev-hrow').length };
      sheet.querySelector('.ev-hrow .ev-act').click();
      seen.chosen = (await h.wait(() => sheet.querySelector('.ev-chosen')))?.textContent ?? null;
      sheet.querySelector('.ev-foot .btn.primary').click();
      const field = await h.wait(() => sheet.querySelector('.ev-noteform input'));
      seen.focused = !!field && document.activeElement === field;
      field?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await h.sleep(200);
      seen.closed = !sheet.querySelector('.ev-noteform');
      return [/agent/.test(seen.said ?? '') && seen.rows >= 2 && /误报|false alarm/.test(seen.chosen ?? '') && seen.focused && seen.closed, seen];
    },
  },
  evflags: {
    'a flag is named by its reason, the glob its path matched is data beside it, and it has no excerpt frame and no rule menu (the fix stage, E8, E10)': async (h) => {
      const sheet = await h.wait(() => document.querySelector('.convo .ev-sheet .ev-hrow .ev-match') && document.querySelector('.convo .ev-sheet'));
      if (!sheet) return [false, 'no sheet with a flag'];
      const flagged = /^(\.env\.local|package-lock\.json|src\/server\.ts:44)$/;
      const all = [...sheet.querySelectorAll('.ev-hrow')];
      const rows = all.filter((r) => flagged.test((r.querySelector('.ev-where')?.textContent ?? '').trim()));
      const seen = rows.map((r) => ({ kind: r.querySelector('.ev-kind')?.textContent ?? '', match: r.querySelector('.ev-match')?.textContent ?? null, frame: !!r.querySelector('.ev-excerpt'), menu: !!r.querySelector('.ev-more') }));
      const en = document.documentElement.lang === 'en';
      const words = en ? /^(A protected path|A dependency lock file|An added call that ends the process)$/ : /^(受保护的路径|依赖锁文件|新增了结束进程的调用)$/;
      // the rows of the data's rules keep their menu (a suppression, a file nobody asked for, a to-do)
      const others = all.filter((r) => !rows.includes(r)).map((r) => !!r.querySelector('.ev-more'));
      const ok = seen.length === 3 && seen.every((x) => words.test(x.kind) && !x.frame && !x.menu) && seen.filter((x) => x.match).map((x) => x.match).join() === '.env*'
        && others.length >= 2 && others.every(Boolean);
      return [ok, { seen, others }];
    },
  },
  evmeasuring: {
    'while the stop waits the line measures; 「这次不查了」 lets the stop go, and the line says the checks were skipped': async (h) => {
      const btn = await h.wait(() => document.querySelector('.convo .ev-measuring .ev-skip'));
      if (!btn) return [false, 'no measuring line'];
      btn.click();
      await h.wait(() => !document.querySelector('.convo .ev-measuring') && document.querySelector('.convo .ev-notes'));
      const seen = { gone: !document.querySelector('.convo .ev-measuring'), head: h.text('.convo .ev-line .ev-headline'), notes: h.text('.convo .ev-notes') };
      return [seen.gone && /未验证|Not verified/.test(seen.head) && /你跳过了|You skipped/.test(seen.notes), seen];
    },
  },
  evpush: {
    'a push where it happened: its blocking items as chips, and the exact text the agent received behind its disclosure': async (h) => {
      const st = await h.wait(() => document.querySelector('.convo .ev-stitch'));
      if (!st) return [false, 'no stitch'];
      st.querySelector('.ev-said-btn').click();
      const told = await h.wait(() => st.querySelector('.ev-told'));
      const seen = { title: h.text('.convo .ev-stitch .ev-stitch-title'), chips: st.querySelectorAll('.ev-chip').length, told: told?.textContent.slice(0, 40) ?? null, final: h.text('.convo .ev-line .ev-headline') };
      return [!!told && told.textContent.startsWith('Secure ADE did not accept this stop') && seen.chips >= 1 && /检查通过|Checks passed/.test(seen.final), seen];
    },
  },
  evemulated: {
    'without a settle gate: no measuring hold, and the push goes after the turn ended, in the after-stop form': async (h) => {
      const st = await h.wait(() => document.querySelector('.convo .ev-stitch.after'));
      const turns = h.all('.convo .ev-unit, .convo .turn');
      const seen = { stitch: st ? h.text('.convo .ev-stitch.after .ev-stitch-title') : null, hold: !!document.querySelector('.ev-measuring'), lineFirst: !!turns[0] && !!st && !!(turns[0].compareDocumentPosition(st) & Node.DOCUMENT_POSITION_FOLLOWING) };
      return [!!st && /停下后|after the stop/.test(seen.stitch) && !seen.hold && seen.lineFirst, seen];
    },
  },
  evblocked: {
    'the blocked card: done, but a check was already failing, checked by Secure ADE, the agent\'s note in its frame': async (h) => {
      const card = await h.wait(() => document.querySelector('.convo .ev-card[data-card="blocked"]'));
      if (!card) return [false, 'no card'];
      const seen = { title: card.querySelector('.ev-card-title')?.textContent ?? null, rows: [...card.querySelectorAll('.ev-card-row')].map((r) => r.textContent), said: !!card.querySelector('.ev-said') };
      return [/lint/.test(seen.title ?? '') && seen.rows.some((r) => /核实|Checked by/.test(r)) && seen.said, seen];
    },
  },
  evproject: {
    'the end-to-end check is off by default and says why; its switch makes the list the project\'s own, to be saved': async (h) => {
      const row = await h.wait(() => document.querySelector('.ev-project .ev-prow[data-check="e2e"]'));
      if (!row) return [false, 'no row'];
      const sw = row.querySelector('[role="switch"]');
      const tipId = row.querySelector('[aria-describedby]')?.getAttribute('aria-describedby');
      const seen = { before: sw.getAttribute('aria-checked'), tip: (tipId && document.getElementById(tipId)?.textContent) || null, lanes: h.all('.ev-project .ev-lane').map((x) => x.textContent) };
      sw.click();
      await h.sleep(150);
      seen.after = sw.getAttribute('aria-checked');
      seen.dirty = (document.querySelector('.ck-bar')?.textContent ?? '').includes('未保存');
      return [seen.before === 'false' && seen.after === 'true' && /端到端|End to end/.test(seen.tip ?? '') && seen.lanes.length >= 2 && seen.dirty, seen];
    },
    '「现在检查这个文件夹」 holds while the core reports a check, also after the tab was left and opened again, and frees at the end (the fix stage)': async (h) => {
      const btn = () => document.querySelector('.ev-project .ev-project-foot > .btn');
      const tab = (i) => document.querySelectorAll('.project > .tabs button')[i];
      if (!(await h.wait(() => btn()))) return [false, 'no button'];
      btn().click();
      const seen = { running: !!(await h.wait(() => btn()?.disabled && document.querySelector('.ev-project .ev-pprog'))) };
      tab(0).click();
      await h.sleep(150);
      tab(3).click();
      // the page was made again: what holds the button now is the store's copy of the core's progress
      seen.again = !!(await h.wait(() => btn()));
      seen.held = !!btn()?.disabled && !!document.querySelector('.ev-project .ev-pprog');
      seen.freed = !!(await h.wait(() => btn() && !btn().disabled && !document.querySelector('.ev-project .ev-pprog'), 8000));
      return [seen.running && seen.again && seen.held && seen.freed, seen];
    },
  },
  // §5.2 item 2: an unchecked line without checks offers what suggest_checks finds, inline, and adds it
  evnochecks: {
    'an unchecked line without checks offers the checks the project\'s files suggest, and adds them': async (h) => {
      const add = /添加这些检查|Add these checks/;
      const btn = await h.wait(() => [...document.querySelectorAll('.convo .ev-notes .linkbtn')].find((b) => add.test(b.textContent)));
      if (!btn) return [false, { notes: h.text('.convo .ev-notes') }];
      const seen = { notes: h.text('.convo .ev-notes') };
      btn.click();
      seen.added = await h.wait(() => !add.test(h.text('.convo .ev-notes') ?? ''));
      return [/pnpm test/.test(seen.notes) && seen.added, seen];
    },
  },
  evcompose: {
    'the composer says which checks run at the stop and which after it; a scaffold word suggests scaffold mode, never turns it on': async (h) => {
      const text = await h.wait(() => document.querySelector('.prompt .ev-preview .ev-preview-text span'));
      if (!text) return [false, 'no preview line'];
      const seen = { line: h.text('.prompt .ev-preview .ev-preview-text') };
      h.fill('.prompt textarea', '先写接口，搭个骨架，实现以后再说');
      seen.suggest = (await h.wait(() => document.querySelector('.prompt .ev-suggest'), 3000))?.textContent ?? null;
      seen.on = document.querySelector('.prompt .ev-scaffold [role="switch"]')?.getAttribute('aria-checked') ?? null;
      return [/test/.test(seen.line) && /lint/.test(seen.line) && /骨架/.test(seen.suggest ?? '') && seen.on === 'false', seen];
    },
  },
  // ----- evidence over claims in pipelines (docs/anti-laziness-spec.md §5.3; W2). Texts in both languages.
  evrun: HOSTILE,
  rundecideev: {
    'the decision: an unfinished part left is Red and named, never as a failed check; 「先留着」 keeps it, graded again, Amber': async (h) => {
      const card = await h.wait(() => document.querySelector('.verdict.g-red .ev-vrows'));
      if (!card) return [false, { grade: document.querySelector('.verdict')?.className ?? null }];
      const row = card.querySelector('.ev-hrow');
      const seen = {
        fact: h.text('.verdict [data-fact="gaps"] .fv'), issue: h.all('.verdict .vc-issues li.block').map((x) => x.textContent),
        flag: h.all('.verdict .vflag .fl-kind').map((x) => x.textContent), row: row?.querySelector('.ev-where')?.textContent ?? null,
      };
      [...row.querySelectorAll('.ev-act')].find((b) => /先留着|Keep for now/.test(b.textContent)).click();
      seen.after = (await h.wait(() => document.querySelector('.verdict.g-amber')))?.className ?? null;
      seen.chosen = (await h.wait(() => document.querySelector('.verdict .ev-vrows .ev-chosen')))?.textContent ?? null;
      seen.kept = h.text('.verdict [data-fact="gaps"] .fv');
      return [seen.fact === '1' && seen.issue.some((x) => /最终改动里还有\s1\s处没做完|1 unfinished part in the final change/.test(x)) && !seen.issue.some((x) => /检查没通过/.test(x))
        && seen.flag.some((x) => /需要你看一眼的改动|A change worth your look/.test(x)) && /remember\.ts:5/.test(seen.row ?? '') && !!seen.after && /你决定先留着|You chose to keep/.test(seen.chosen ?? '')
        && /你决定先留着|You chose to keep/.test(seen.kept), seen];
    },
  },
  runblocked: {
    'a NeedsYou blocked: the implementer\'s kind, checked by Secure ADE, its note in its frame; 「补充说明后退回」 opens the dock\'s note': async (h) => {
      const card = await h.wait(() => document.querySelector('.needs .ev-needs'));
      if (!card) return [false, 'no blocked card'];
      const seen = {
        title: h.text('.needs .nd-title'), rows: [...card.querySelectorAll('.ev-card-row')].map((r) => r.textContent), said: !!card.querySelector('.ev-said'),
        acts: h.all('.needs .nd-acts .btn').map((b) => b.textContent), dock: h.all('.dock-bar .db-row .btn').map((b) => b.textContent),
      };
      document.querySelector('.needs .nd-acts .btn.primary').click();
      seen.note = (await h.wait(() => document.activeElement?.id === 'rw-note' && document.activeElement)) ? 'focused' : null;
      return [/实现者报告卡住了|The implementer reports it is blocked/.test(seen.title) && seen.rows.some((r) => /被拒绝|was refused/.test(r)) && seen.rows.some((r) => /核实|Checked by/.test(r)) && seen.said
        && /补充说明后退回|Add a note and send back/.test(seen.acts[0] ?? '') && seen.acts.some((x) => /继续/.test(x)) && seen.acts.some((x) => /直接收尾/.test(x)) && seen.dock.some((x) => /放弃/.test(x)) && seen.note === 'focused', seen];
    },
  },
  runmapev: {
    'the map: the evidence loop in amber, worded, never 检查没通过; the attempt\'s band beside its claims, its rows not dismissed there': async (h) => {
      const label = await h.wait(() => document.querySelector('.smap .rw-label.ev-cause'));
      const band = await h.wait(() => document.querySelector('.rl-detail [data-band="evidence"]'));
      if (!label || !band) return [false, { label: !!label, band: !!band }];
      const seen = {
        label: label.textContent, band: band.querySelector('.band-t')?.textContent ?? null, rows: band.querySelectorAll('.ev-hrow').length, acts: band.querySelectorAll('.ev-act').length,
        status: band.querySelector('.ev-bstatus')?.textContent ?? null, claims: !!document.querySelector('.rl-detail .said-band'),
      };
      return [/交上来时没做完|Handed in unfinished/.test(seen.label) && !/检查没通过/.test(seen.label) && /Secure ADE/.test(seen.band ?? '') && seen.rows >= 2 && seen.acts === 0 && /自报|Says/.test(seen.status ?? '') && seen.claims, seen];
    },
  },
  runf2p: {
    'the tester\'s retry: why it started, and the fail-to-pass fact worded as the core gave it': async (h) => {
      const band = await h.wait(() => document.querySelector('.rl-detail [data-band="evidence"]'));
      if (!band) return [false, 'no band'];
      const seen = { lines: [...band.querySelectorAll('.ev-bline')].map((x) => x.textContent), f2p: band.querySelector('.ev-bfact')?.textContent ?? null };
      return [seen.lines.some((x) => /测试分辨不出新旧代码|cannot tell old from new/.test(x)) && /能：1\s个检查|Yes: 1 check/.test(seen.f2p ?? ''), seen];
    },
  },
  runnotrev: {
    'a review\'s record lists the changed file it was not asked to read, as a core fact in the language shown': async (h) => {
      const line = await h.wait(() => [...document.querySelectorAll('.rl-detail .band.core .core-line.attn')].find((x) => x.textContent.includes('src/gen/tables.js')));
      if (!line) return [false, 'no line'];
      return [/算作没审查|counted as not reviewed/.test(line.textContent), line.textContent];
    },
  },
  convo: {
    'a stage task\'s turn says it ended, neutral, never 本轮完成 (its evidence is its run\'s)': async (h) => {
      const turn = await h.wait(() => document.querySelector('.sheet .turn'));
      if (!turn) return [false, 'no turn line'];
      const seen = { turns: h.all('.sheet .turn').map((x) => [x.className, x.textContent]), done: document.querySelector('.sheet').innerText.includes('本轮完成') };
      return [!seen.done && seen.turns.some(([c, t]) => c === 'turn' && /本轮结束|Turn ended/.test(t)), seen];
    },
  },
  // ----- reliability and rules (docs/anti-laziness-spec.md §5.4; W3): what each surface says and does. Texts in both languages.
  evrel: HOSTILE, evrules: HOSTILE,
  reliability: {
    'one runtime shows its level, why, what strict costs and the pin; every runtime shows the metrics only; a pin is sent': async (h) => {
      const fold = '.ev-relfold[data-model="claude-opus-5-5"]';
      const level = await h.wait(() => document.querySelector(`${fold} .ev-levelrow[data-level="strict"]`));
      if (!level) return [false, { fold: !!document.querySelector(fold), open: !!document.querySelector(`${fold}.open`) }];
      const seen = { why: h.text(`${fold} .ev-levelwhy`), cost: h.text(`${fold} .ev-levelcost`), metrics: h.all(`${fold} .ev-metric`).map((x) => x.dataset.metric), lines: h.all(`${fold} .ev-spark`).length };
      h.click(`${fold} .ev-rchip`);
      const all = await h.wait(() => !document.querySelector(`${fold} .ev-levelrow`) && document.querySelector(`${fold} .ev-metric`));
      h.click(`${fold} .ev-rchip[data-runtime="claude-code"]`);
      await h.wait(() => document.querySelector(`${fold} .ev-levelrow`));
      h.click(`${fold} .ev-pin [data-pin="standard"]`);
      const pinned = await h.wait(() => document.querySelector(`${fold} .ev-levelrow[data-level="standard"] [data-pin="standard"][aria-pressed="true"]`));
      Object.assign(seen, { all: !!all, pinned: !!pinned, after: h.text(`${fold} .ev-levelwhy`) });
      return [seen.metrics[0] === 'false_green' && seen.lines === 8 && /第一次停下时没做完\s为\s31%|Unfinished at the first stop at 31%/.test(seen.why) && /4/.test(seen.cost) && seen.all && seen.pinned && /始终标准|always Standard/.test(seen.after), seen];
    },
    'a model with too few units shows the counts only, never a rate': async (h) => {
      const fold = '.ev-relfold[data-model="claude-sonnet-5-5"]';
      h.click(`${fold} .ev-relline`);
      const few = await h.wait(() => document.querySelector(`${fold} .ev-metrics[data-few]`));
      if (!few) return [false, 'not open'];
      const seen = { note: h.text(`${fold} .ev-relfew-line`), lines: h.all(`${fold} .ev-spark`).length, values: h.all(`${fold} .ev-mval`).length, counts: h.all(`${fold} .ev-mcount`).map((x) => x.textContent) };
      return [/次数太少|Too few/.test(seen.note) && seen.lines === 0 && seen.values === 0 && seen.counts.length === 8, seen];
    },
  },
  ctlmodel: {
    'the model popover\'s line names this project\'s stops and send-backs with the level, and opens the model\'s fold on its runtime': async (h) => {
      const line = await h.wait(() => document.querySelector('.ctl-pop.model .ev-relchip'));
      if (!line) return [false, 'no line'];
      const seen = { text: line.textContent, level: line.querySelector('.ev-level')?.dataset.level ?? null };
      line.click();
      const fold = await h.wait(() => document.querySelector('.modal.settings .ev-relfold.open[data-model="claude-opus-5-5"] .ev-rchip[data-runtime="claude-code"][aria-pressed="true"]'));
      Object.assign(seen, { fold: !!fold, scope: h.text('.modal.settings .ev-rel-head .seg button.on') });
      return [/停下\s43\s次，退回\s14\s次|43 stops, 14 sent back/.test(seen.text) && seen.level === 'strict' && seen.fold && /这个项目|This project/.test(seen.scope), seen];
    },
  },
  rules: {
    'a mode goes into the override, a demotion is restored, and the built-in rules come back only after a confirmation': async (h) => {
      const zh = await h.wait(() => document.querySelector('.ev-rrow[data-rule="stub.zh"]'));
      if (!zh) return [false, 'no table'];
      const heads = h.all('.ev-rhead > span').map((x) => Math.round(x.getBoundingClientRect().left));
      const cells = h.all('.ev-rrow[data-rule="stub.zh"] > span').map((x) => Math.round(x.getBoundingClientRect().left));
      const seen = { aligned: heads.join() === cells.join(), reset: document.querySelector('[data-act="reset"]')?.disabled ?? null };
      h.click('.ev-rrow[data-rule="stub.zh"] [data-mode="advise"]');
      const advise = await h.wait(() => document.querySelector('.ev-rrow[data-rule="stub.zh"][data-mode="advise"]'));
      h.click('.ev-rrow[data-rule="suppress.strong"] .ev-rhere .ev-act');
      const restored = await h.wait(() => !document.querySelector('.ev-rrow[data-rule="suppress.strong"].t-attn'));
      const enabled = await h.wait(() => document.querySelector('[data-act="reset"]:not(:disabled)'));
      enabled?.click();
      const confirm = await h.wait(() => document.querySelector('[data-act="reset-confirm"]'));
      const still = document.querySelector('.ev-rrow[data-rule="stub.zh"]')?.dataset.mode;
      confirm?.click();
      const back = await h.wait(() => document.querySelector('.ev-rrow[data-rule="stub.zh"][data-mode="block"]'));
      Object.assign(seen, { advise: !!advise, restored: !!restored, confirm: !!confirm, still, back: !!back });
      return [seen.aligned && seen.reset === true && seen.advise && seen.restored && seen.confirm && still === 'advise' && seen.back, seen];
    },
    'a number is saved when its field is left, and one the core refuses says why': async (h) => {
      const field = await h.wait(() => document.querySelector('.ev-rnum[data-number="standard.stop_pushes"] input'));
      if (!field) return [false, 'no field'];
      const set = (el, v) => { el.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
      set(field, '5');
      await h.sleep(150);
      const early = document.querySelector('.ev-rules-problem');
      field.blur();
      const refused = await h.wait(() => document.querySelector('.ev-rules-problem'));
      const back = await h.wait(() => document.querySelector('.ev-rnum[data-number="standard.stop_pushes"] input')?.value === '2');
      const seen = { early: !!early, refused: refused?.textContent ?? null, value: back ? '2' : document.querySelector('.ev-rnum[data-number="standard.stop_pushes"] input')?.value ?? null };
      const budget = document.querySelector('.ev-rnum[data-number="gate_budget_s"] input');
      set(budget, '45');
      budget.blur();
      const saved = await h.wait(() => document.querySelector('.ev-rnum[data-number="gate_budget_s"] input')?.value === '45' && !document.querySelector('.ev-rules-problem') && document.querySelector('[data-act="reset"]:not(:disabled)'));
      Object.assign(seen, { saved: !!saved });
      return [!seen.early && /strict may only add persistence to standard/.test(seen.refused ?? '') && seen.value === '2' && seen.saved, seen];
    },
  },
  rulesfb: {
    'the override was not used: said, the modes and numbers locked, the built-in rules one confirmation away': async (h) => {
      const note = await h.wait(() => document.querySelector('.ev-rules-fallback'));
      if (!note) return [false, 'no note'];
      const seen = {
        note: note.textContent, locked: h.all('.ev-rrow:not(.ev-rhead) .ev-c-mode button').every((b) => b.disabled), inputs: h.all('.ev-rnum input').length,
        reset: document.querySelector('[data-act="reset"]')?.disabled ?? null,
      };
      return [/没有用上|was not used/.test(seen.note) && seen.locked && seen.inputs === 0 && seen.reset === false, seen];
    },
  },
  // ----- loops and compaction (docs/anti-laziness-spec.md §5.5; W4): what each surface says and does. Texts in both languages.
  evloop: HOSTILE, evcarriedg: HOSTILE,
  loop: {
    'the loop card says what repeated; the core\'s interrupt holds the task, so no 打断; 换模型 opens step 5\'s popover on the model chosen now (Esc back to its control); 给个提示 focuses the message box; once the user writes, the card is a record': async (h) => {
      // the cut turn's scan is the last the core sends after its interrupt
      const card = await h.wait(() => document.querySelector('.convo .ev-cutrow') && document.querySelector('.convo .ev-card[data-card="loop"]'));
      if (!card) return [false, { card: !!document.querySelector('.convo .ev-card[data-card="loop"]') }];
      const seen = { what: h.text('.convo .ev-loop .ev-loop-what'), acts: [...card.querySelectorAll('[data-act]')].map((b) => b.dataset.act), paused: !!document.querySelector('.task-head .state-tag.attn') };
      card.querySelector('[data-act="model"]').click();
      const opt = await h.wait(() => document.activeElement?.closest('.ctl-pop.model') && document.activeElement);
      seen.option = opt ? opt.getAttribute('aria-selected') : null;
      h.key('Escape');
      seen.back = await h.wait(() => !document.querySelector('.ctl-pop.model') && document.activeElement?.matches('.dock .dockbtn.model'));
      card.querySelector('[data-act="hint"]').click();
      seen.hint = document.activeElement?.matches('.composer textarea') ?? false;
      h.fill('.composer textarea', '正则没问题，别再读了，直接跑 test。');
      await h.sleep(50);
      h.key('Enter');
      seen.past = !!(await h.wait(() => document.querySelector('.convo .ev-card[data-card="loop"].past')));
      seen.left = document.querySelectorAll('.convo .ev-card[data-card="loop"] [data-act]').length;
      // the second signal says how many like calls came in a row: after ten identical reads, 10 (evidence.rs `Streak`, core-2)
      return [/Read/.test(seen.what) && /\b10\b/.test(seen.what) && !/\b5\b/.test(seen.what) && seen.acts.join() === 'hint,model' && seen.paused && seen.option === 'true' && !!seen.back && seen.hint && seen.past && seen.left === 0, seen];
    },
  },
  compact: {
    'the divider says the context was compacted, from how many tokens to how many; on Claude Code the brief\'s line says what Secure ADE restated': async (h) => {
      const div = await h.wait(() => document.querySelector('.convo .ev-compacted'));
      if (!div) return [false, 'no divider'];
      const seen = { line: h.text('.convo .ev-compacted .ev-compacted-line'), brief: h.text('.convo .ev-compacted .ev-compacted-brief'), trigger: div.dataset.trigger ?? null };
      return [/^(上下文已压缩 · \S+ → \S+ tokens|Context compacted · \S+ → \S+ tokens)$/.test(seen.line) && /最初的要求|the first request/.test(seen.brief) && seen.trigger === 'auto', seen];
    },
  },
  evcarried: {
    'under the after-stop push, the note it carried: the rail runs on beside it, and its disclosure shows the exact text the agent received': async (h) => {
      const note = await h.wait(() => document.querySelector('.convo .ev-carried.on-push'));
      if (!note) return [false, 'no carried note'];
      const seen = { text: h.text('.convo .ev-carried .ev-carried-text'), under: note.previousElementSibling?.className ?? null, rail: !!note.querySelector('.ev-rail') };
      note.querySelector('.ev-said-btn').click();
      const told = await h.wait(() => note.querySelector('.ev-told'));
      seen.told = told?.textContent.slice(0, 40) ?? null;
      return [/原地打转|going in circles/.test(seen.text) && /ev-stitch after/.test(seen.under ?? '') && seen.rail && (seen.told ?? '').startsWith('Secure ADE: the last'), seen];
    },
  },
  evcarriedbrief: {
    'without context after a compaction: the divider has no brief line, and the brief\'s note is under the push it went with': async (h) => {
      const note = await h.wait(() => document.querySelector('.convo .ev-carried.on-push[data-what="brief"]'));
      if (!note) return [false, 'no carried brief'];
      const seen = { divider: !!document.querySelector('.convo .ev-compacted'), line: !!document.querySelector('.convo .ev-compacted-brief'), text: h.text('.convo .ev-carried .ev-carried-text') };
      return [seen.divider && !seen.line && /提要|brief/.test(seen.text), seen];
    },
  },
  // ----- agent runtimes (docs/runtime-spec.md §8.6 to §8.8, WR1): the first-run card, the console sheet from the
  // command to the checklist, the Agents page's list, doctor, default, sign-in and entries. Texts in both languages.
  agentshostile: HOSTILE,
  onboarding: {
    'the first-run card offers pi first (its own sign-in), then Claude Code; the send button waits, with the reason': async (h) => {
      const card = await h.wait(() => document.querySelector('.ob'));
      if (!card) return [false, 'no first-run card'];
      const seen = {
        order: h.all('.ob-card').map((x) => x.dataset.runtime), box: !!document.querySelector('.prompt textarea'),
        send: document.querySelector('.prompt .send')?.disabled ?? null, reason: h.text('.prompt .capbar .hint'),
      };
      return [seen.order.join(',') === 'pi,claude-code' && !seen.box && seen.send === true && /还没有可用的 agent|No agent is ready yet/.test(seen.reason), seen];
    },
    'installing Claude Code from its card: the exact command, the console, found, the checklist fills in, and the message box comes back': async (h) => {
      h.click('.ob-card[data-runtime="claude-code"] [data-act="install"]');
      const seen = {};
      seen.command = (await h.wait(() => document.querySelector('.rt-sheet .rt-cmd-text')))?.textContent ?? null;
      seen.focusNotRun = !document.activeElement?.matches('[data-act="run"]');
      h.click('.rt-sheet [data-act="run"]');
      seen.waiting = !!(await h.wait(() => document.querySelector('.rt-sheet .rt-wait-say')));
      seen.found = (await h.wait(() => document.querySelector('.rt-sheet .rt-found')))?.textContent ?? null;
      seen.checklist = !!(await h.wait(() => document.querySelector('.rt-sheet [data-check="models"]') && document.querySelector('.rt-sheet .rt-sum.pass'), 9000));
      h.click('.rt-sheet [data-act="close"]');
      seen.closed = !!(await h.wait(() => !document.querySelector('.rt-sheet')));
      seen.box = !!(await h.wait(() => document.querySelector('.prompt textarea') && !document.querySelector('.ob')));
      seen.status = h.text('.statusbar .rt-sb');
      return [seen.command === 'irm https://claude.ai/install.ps1 | iex' && seen.focusNotRun && seen.waiting && /2\.1\.353/.test(seen.found ?? '') && seen.checklist && seen.closed && seen.box && /Claude Agent/.test(seen.status), seen];
    },
  },
  agentinstall: {
    'the sheet runs only the command it shows: another method shows its own; 我自己来 waits for 重新检查; Esc closes it': async (h) => {
      const tabs = await h.wait(() => h.all('.rt-sheet .rt-methods [role="tab"]').length === 2 && h.all('.rt-sheet .rt-methods [role="tab"]'));
      if (!tabs) return [false, 'no method tabs'];
      tabs[1].click();
      const seen = { second: (await h.wait(() => /winget/.test(h.text('.rt-sheet .rt-cmd-text')) && h.text('.rt-sheet .rt-cmd-text'))) || h.text('.rt-sheet .rt-cmd-text') };
      h.click('.rt-sheet [data-act="self"]');
      seen.recheck = !!(await h.wait(() => document.querySelector('.rt-sheet [data-act="recheck"]')));
      seen.step = h.text('.rt-sheet .rt-step.on');
      seen.focus = document.activeElement?.dataset.act ?? null;
      h.key('Escape');
      seen.closed = !!(await h.wait(() => !document.querySelector('.rt-sheet')));
      return [seen.second === 'winget install Anthropic.ClaudeCode' && seen.recheck && /检测|Detect/.test(seen.step) && seen.focus === 'recheck' && seen.closed, seen];
    },
  },
  agentinstallrun: {
    'while the console is open the sheet waits, saying for how long; 取消 leaves the console to the user': async (h) => {
      const say = await h.wait(() => document.querySelector('.rt-sheet .rt-wait-say'));
      if (!say) return [false, 'not waiting'];
      const first = say.textContent;
      await h.sleep(2200);
      const seen = { first, later: h.text('.rt-sheet .rt-wait-say'), step: h.text('.rt-sheet .rt-step.on') };
      h.click('.rt-sheet [data-act="cancel"]');
      seen.closed = !!(await h.wait(() => !document.querySelector('.rt-sheet')));
      return [seen.first !== seen.later && /正在等待安装窗口|Waiting for the installer window/.test(seen.later) && /安装|Install/.test(seen.step) && seen.closed, seen];
    },
  },
  agentinstallfail: {
    'a failed install says its exit code on the install step, and 重试 goes back to the command': async (h) => {
      const fail = await h.wait(() => document.querySelector('.rt-sheet .rt-fail-say'));
      if (!fail) return [false, 'no failure'];
      const seen = { fail: fail.textContent, code: h.text('.rt-sheet .rt-fail-code'), bad: h.text('.rt-sheet .rt-step.bad') };
      h.click('.rt-sheet [data-act="retry"]');
      seen.back = !!(await h.wait(() => document.querySelector('.rt-sheet .rt-cmd-text') && document.querySelector('.rt-sheet [data-act="run"]')));
      return [/没有找到它|was not found/.test(seen.fail) && /代码 1 结束|ended with code 1/.test(seen.code) && /安装|Install/.test(seen.bad) && seen.back, seen];
    },
  },
  agents: {
    'the list opens another runtime; 设为默认 moves the default; a check runs again with its rows arriving, in words': async (h) => {
      h.click('.rt-row[data-runtime="pi"]');
      const seen = { title: (await h.wait(() => /^pi/.test(h.text('.rt-det .rt-title h2')) && h.text('.rt-det .rt-title h2'))) || h.text('.rt-det .rt-title h2') };
      h.click('.rt-det [data-act="default"]');
      seen.default = !!(await h.wait(() => document.querySelector('.rt-default[data-default="pi"]') && !document.querySelector('.rt-det [data-act="default"]')));
      h.click('.rt-det [data-act="recheck"]');
      seen.running = !!(await h.wait(() => /正在检查|Checking/.test(h.text('.rt-doctor .rt-sum'))));
      seen.done = !!(await h.wait(() => document.querySelector('.rt-doctor .rt-sum.pass') && document.querySelector('.rt-doctor [data-check="models"]'), 9000));
      return [seen.title === 'pi' && seen.default && seen.running && seen.done, seen];
    },
    'the list moves with the arrow keys and opens with Enter': async (h) => {
      const first = document.querySelector('.rt-row[data-runtime="claude-code"]');
      first.focus();
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await h.sleep(100);
      const seen = { focus: document.activeElement?.dataset.runtime ?? null, stillOn: document.querySelector('.rt-row.on')?.dataset.runtime ?? null };
      document.activeElement.click();
      seen.opened = !!(await h.wait(() => document.querySelector('.rt-row.on[data-runtime="pi"]')));
      return [seen.focus === 'pi' && seen.stillOn === 'claude-code' && seen.opened, seen];
    },
    'another program found is chosen with a click; the core\'s runtimes event lights it and the path follows': async (h) => {
      const cands = await h.wait(() => h.all('.rt-det .rt-cand').length === 2 && h.all('.rt-det .rt-cand'));
      if (!cands) return [false, 'no second program'];
      const seen = { before: h.text('.rt-det .rt-cand.on .rt-cand-exe') };
      cands.find((x) => x.getAttribute('aria-pressed') !== 'true').click();
      seen.lit = (await h.wait(() => /npm/.test(h.text('.rt-det .rt-cand.on .rt-cand-exe')) && h.text('.rt-det .rt-cand.on .rt-cand-exe'))) || h.text('.rt-det .rt-cand.on .rt-cand-exe');
      seen.path = h.text('.rt-det .rt-path .mono');
      return [!/npm/.test(seen.before) && /npm/.test(seen.lit) && seen.path === seen.lit, seen];
    },
  },
  agentsnone: {
    'nothing installed: every runtime says so and offers 安装; the check says it was not found': async (h) => {
      const seen = { pills: h.all('.rt-row .rt-pill').map((x) => x.className), install: !!document.querySelector('.rt-det [data-act="install"]'), says: h.text('.rt-doctor [data-check="found"]') };
      return [seen.pills.length === 2 && seen.pills.every((c) => /\bmute\b/.test(c)) && seen.install && /没有找到|was not found/.test(seen.says), seen];
    },
  },
  agentdetail: {
    'pi without Git Bash: its own row says PowerShell; the coverage strip names every class, its web off': async (h) => {
      const strip = await h.wait(() => document.querySelector('.rt-strip:not([hidden])'));
      const seen = {
        shell: h.text('.rt-doctor [data-check="shell"]'), cells: h.all('.rt-strip .rt-cell').length,
        web: document.querySelector('.rt-strip [data-class="web_fetch"]')?.className ?? null, read: document.querySelector('.rt-strip [data-class="read"]')?.className ?? null,
        evidence: h.all('.rt-doctor .rt-evidence').length,
      };
      return [!!strip && /没找到 Git Bash|No Git Bash found/.test(seen.shell) && seen.cells === 16 && /\boff\b/.test(seen.web ?? '') && /\bpre\b/.test(seen.read ?? '') && seen.evidence > 0, seen];
    },
    // the Part A check: the core writes the probe's facts as compact JSON; the doctor says them in words
    'the probe\'s facts are said in words, never as the core\'s JSON': async (h) => {
      const hs = await h.wait(() => document.querySelector('.rt-doctor [data-check="handshake"] .rt-facts'));
      if (!hs) return [false, 'no facts'];
      const seen = {
        facts: [...hs.querySelectorAll('li')].map((x) => x.textContent), launch: h.text('.rt-doctor [data-check="launch"] .rt-facts'),
        raw: h.all('.rt-doctor .rt-evidence').some((x) => /\{"/.test(x.textContent)),
      };
      // (the runtime check) pi's gateway handshake lists no models, as the real core writes it: no models fact, the models row
      // names the services' models
      const [version, took, account] = seen.facts;
      return [seen.facts.length === 3 && /1\.11\.0/.test(version) && /用时|Took/.test(took) && /API key/.test(account) && /用时|Took/.test(seen.launch) && !seen.raw
        && !seen.facts.some((f) => /模型|model/.test(f)), seen];
    },
  },
  onboardpipe: {
    'with no agent ready the pipeline composer waits too: the first-run card under its mode bar, its start off, the reason beside it': async (h) => {
      const card = await h.wait(() => document.querySelector('.ob'));
      if (!card) return [false, 'no first-run card'];
      const send = await h.wait(() => document.querySelector('.prompt.pipe .send.wide'));
      const seen = { send: send?.disabled ?? null, reason: h.text('.prompt.pipe .capsend .hint') };
      return [seen.send === true && /还没有可用的 agent|No agent is ready yet/.test(seen.reason), seen];
    },
  },
  onboardfix: {
    'pi needs signing in: its one fix asks for the service first (pi.json\'s 44 providers), then shows the command': async (h) => {
      h.click('.ob-fix[data-runtime="pi"] .btn');
      const prov = await h.wait(() => (h.all('.rt-sheet .rt-prov').length > 40 ? h.all('.rt-sheet .rt-prov').find((b) => b.textContent.trim() === 'anthropic') : null));
      if (!prov) return [false, 'no provider choice'];
      prov.click();
      const seen = { command: (await h.wait(() => document.querySelector('.rt-sheet .rt-cmd-text')))?.textContent ?? null, title: h.text('.rt-sheet h2') };
      return [/auth login anthropic$/.test(seen.command ?? '') && /登录 pi|Sign in to pi/.test(seen.title), seen];
    },
  },
  agentspartial: {
    'OpenCode decides some calls itself: said in words, and its cells ask or are seen only as they run': async (h) => {
      const strip = await h.wait(() => document.querySelector('.rt-strip:not([hidden])'));
      const cls = (c) => document.querySelector(`.rt-strip [data-class="${c}"]`)?.className ?? null;
      const seen = { say: h.text('.rt-cov-say'), partial: !!document.querySelector('.rt-cov-say.attn'), read: cls('read'), write: cls('write'), spawn: cls('spawn_agent'), list: cls('list') };
      // OpenCode 2.6.7 as the kit measured it (opencode.json): its calls ask; another agent is only seen; it has no list tool
      return [!!strip && seen.partial && /有些调用不先问|Some calls run without asking/.test(seen.say) && /\bask\b/.test(seen.read ?? '') && /\bask\b/.test(seen.write ?? '')
        && /\bobserve\b/.test(seen.spawn ?? '') && /\boff\b/.test(seen.list ?? ''), seen];
    },
  },
  agentsacp: {
    '「更多 ACP agent」: the shipped catalogue\'s agents as tiles with their monograms and kinds in words, untested said once; the filter narrows by name or id, and keeps none for nonsense; choosing one adds its entry and opens its page': async (h) => {
      const tiles = await h.wait(() => (h.all('.rt-acp-tile').length > 30 ? h.all('.rt-acp-tile') : null));
      if (!tiles) return [false, 'no catalogue'];
      const seen = {
        n: tiles.length, glyphs: tiles.every((t) => t.querySelector('.rt-glyph')), kinds: [...new Set(h.all('.rt-acp-kind').map((k) => k.textContent))].sort().join('|'),
        untested: h.text('.rt-acp-untested'), count: h.text('.rt-acp-head .count'), builtins: h.all('.rt-acp-tile').some((t) => /^(opencode|gemini|codex-acp|goose|claude-acp|pi-acp)$/.test(t.dataset.acp ?? '')),
      };
      h.fill('.rt-acp-filter input', 'QWEN');
      seen.filtered = (await h.wait(() => (h.all('.rt-acp-tile').length === 1 ? h.all('.rt-acp-tile').map((t) => t.dataset.acp).join() : null))) ?? '';
      h.fill('.rt-acp-filter input', 'zzzz');
      seen.none = (await h.wait(() => h.text('.rt-acp-state'))) ?? '';
      h.fill('.rt-acp-filter input', 'qwen');
      (await h.wait(() => document.querySelector('.rt-acp-tile[data-acp="qwen-code"]')))?.click();
      seen.added = (await h.wait(() => document.querySelector('.rt-row.on[data-runtime="qwen-code"]')?.textContent)) ?? '';
      return [seen.n === 37 && seen.glyphs && /npm|Python|程序|Program/.test(seen.kinds) && !/^(npx|uvx|binary)$/m.test(seen.kinds.split('|').join('\n')) && /测试|tested/.test(seen.untested)
        && seen.count === '37' && !seen.builtins && seen.filtered === 'qwen-code' && /没有匹配|No agent matches/.test(seen.none) && /Qwen Code/.test(seen.added), seen];
    },
  },
  agentsacpempty: {
    'every agent of the catalogue added: the pane says so, with no filter and no tile': async (h) => {
      const say = await h.wait(() => h.text('.rt-acp-state'));
      return [/都已经加进来了|has been added/.test(say ?? '') && !document.querySelector('.rt-acp-filter') && !document.querySelector('.rt-acp-tile'), { say }];
    },
  },
  agentsinvalid: {
    'entries that did not load are listed with their reasons; a user entry goes after a second click': async (h) => {
      h.click('.rt-more .rt-more-btn.attn');
      const list = await h.wait(() => h.all('.rt-problems li').length === 2 && h.all('.rt-problems li'));
      const seen = { problems: (list || []).map((x) => x.textContent) };
      h.click('.rt-row[data-runtime="acme-agent"]');
      const rm = await h.wait(() => document.querySelector('.rt-det [data-act="remove"]'));
      rm?.click();
      seen.confirm = (await h.wait(() => /再点一次|Click again/.test(h.text('.rt-det [data-act="remove"]')))) ? h.text('.rt-det [data-act="remove"]') : null;
      document.querySelector('.rt-det [data-act="remove"]')?.click();
      seen.gone = !!(await h.wait(() => !document.querySelector('.rt-row[data-runtime="acme-agent"]')));
      return [seen.problems.length === 2 && seen.problems.some((x) => /broken-agent\.json/.test(x)) && !!seen.confirm && seen.gone, seen];
    },
  },
  agentsold: {
    'Claude Code too old: 需要更新, and 更新 opens its own update command': async (h) => {
      // (the runtime check) the detail may still be drawing when the check starts (seen on the slower local machine)
      (await h.wait(() => document.querySelector('.rt-det [data-act="update"]')))?.click();
      const seen = { pill: h.text('.rt-det .rt-pill') };
      seen.title = (await h.wait(() => h.text('.rt-sheet h2'))) || null;
      seen.command = (await h.wait(() => h.text('.rt-sheet .rt-cmd-text'))) || null;
      return [/需要更新|Needs an update/.test(seen.pill) && /更新 Claude Code|Update Claude Code/.test(seen.title ?? '') && /claude\.exe" update$/.test(seen.command ?? ''), seen];
    },
  },
  // ----- task controls (docs/controls-spec.md §8.3, §10 M5.5): the question card, the interrupt and its hold,
  // the workflow approval, an agent's call in its block, a change through the core, the mock's refusals.
  // Texts are matched in both languages (the views also run with lang=en); states by their classes.
  question: {
    'a question is answered from its card: the answer is off until something is chosen, then the step says so': async (h) => {
      const card = await h.wait(() => document.querySelector('.qcard'));
      if (!card) return [false, 'no question card'];
      const answer = () => card.querySelector('.q-answer');
      const seen = { offFirst: answer().disabled };
      card.querySelector('[data-q="0"] .q-opt').click();
      await h.sleep(150);
      seen.onAfter = !answer().disabled;
      answer().click();
      seen.gone = !!(await h.wait(() => !document.querySelector('.qcard')));
      seen.outcome = !!(await h.wait(() => document.querySelector('.step .q-outcome.answered')));
      seen.reply = !!(await h.wait(() => h.all('.msg-agent .prose').some((x) => x.textContent.includes('字段下方'))));
      seen.waits = h.all('.sb-item').some((x) => /问题等你回答|wait.* for your answer/.test(x.textContent));
      return [seen.offFirst && seen.onAfter && seen.gone && seen.outcome && seen.reply && !seen.waits, seen];
    },
    'a question can be declined; the step says it was not answered': async (h) => {
      const card = await h.wait(() => document.querySelector('.qcard'));
      if (!card) return [false, 'no question card'];
      card.querySelector('.q-foot .btn.deny').click();
      const seen = { gone: !!(await h.wait(() => !document.querySelector('.qcard'))), outcome: !!(await h.wait(() => document.querySelector('.step .q-outcome.declined'))) };
      return [seen.gone && seen.outcome, seen];
    },
    'an interrupt cancels the question; the task holds until the next message, which lifts the hold': async (h) => {
      const stop = await h.wait(() => document.querySelector('.dock .dockbtn.stop'));
      if (!stop) return [false, 'no interrupt in the dock'];
      stop.click();
      const seen = {};
      seen.cancelled = !!(await h.wait(() => document.querySelector('.step .q-outcome.cancelled')));
      seen.held = !!(await h.wait(() => /已打断|Interrupted/.test(h.text('.state-tag'))));
      // the core shows the hold first, then its note once the agent process confirms, then the turn's end (e2e-controls run 8)
      seen.note = !!(await h.wait(() => h.all('.note.ctl-core').some((x) => /已打断|Interrupted/.test(x.textContent))));
      seen.turn = !!(await h.wait(() => document.querySelector('.turn.ctl-cut')));
      seen.placeholder = document.querySelector('.composer textarea')?.placeholder ?? null;
      seen.noStop = !document.querySelector('.dock .dockbtn.stop');
      h.fill('.composer textarea', '继续：先改 SignupForm');
      await h.sleep(150);
      document.querySelector('.dock .send').click();
      seen.lifted = !!(await h.wait(() => !/已打断|Interrupted/.test(h.text('.state-tag'))));
      seen.sent = !!(await h.wait(() => h.all('.msg-user .bubble').some((x) => x.textContent.includes('先改 SignupForm'))));
      return [seen.cancelled && seen.held && seen.note && seen.turn && /agent 停在这里|waiting here/.test(seen.placeholder ?? '') && seen.noStop && seen.lifted && seen.sent, seen];
    },
    // QA F5: a card taller than the conversation arrives with its top in sight, not scrolled to its end
    'the card is read from its top: its head is inside the conversation\'s view when it comes': async (h) => {
      const head = await h.wait(() => document.querySelector('.qcard .q-head'));
      if (!head) return [false, 'no question card'];
      await h.sleep(300);
      const v = h.box(document.querySelector('.convo')), b = h.box(head);
      const seen = { head: [Math.round(b.top), Math.round(b.bottom)], view: [Math.round(v.top), Math.round(v.bottom)] };
      return [b.top >= v.top - 1 && b.bottom <= v.bottom + 1, seen];
    },
    // QA F11: an interrupt right after an answer ends the turn: what the agent was going to say after it does not come
    'an interrupt right after an answer: nothing of the turn comes after the hold\'s note': async (h) => {
      const card = await h.wait(() => document.querySelector('.qcard'));
      if (!card) return [false, 'no question card'];
      card.querySelector('[data-q="0"] .q-opt').click();
      await h.sleep(120);
      card.querySelector('.q-answer').click();
      const stop = await h.wait(() => document.querySelector('.dock .dockbtn.stop'));
      stop?.click();
      await h.wait(() => document.querySelector('.turn.ctl-cut'));
      await h.sleep(1600);
      const items = h.all('.convo-col > *');
      const note = items.findIndex((x) => x.querySelector?.('.note.ctl-core') && /已打断|Interrupted/.test(x.textContent));
      const seen = { note, after: items.slice(note + 1).map((x) => x.className + ': ' + x.textContent.slice(0, 40)) };
      return [note >= 0 && seen.after.length === 0, seen];
    },
    // QA F18, F5: the status bar's count of questions opens the task on its card, the focus on its first option
    'the status bar\'s question count opens the card, its first option focused': async (h) => {
      const item = await h.wait(() => h.all('.statusbar button.sb-item').find((x) => /问题等你回答|wait.* for your answer/.test(x.textContent)));
      if (!item) return [false, { items: h.all('.statusbar .sb-item').map((x) => x.tagName + ':' + x.textContent) }];
      item.click();
      const focused = await h.wait(() => document.activeElement?.closest('.qcard') && document.activeElement.matches('.q-opt'));
      const v = h.box(document.querySelector('.convo')), b = h.box(document.querySelector('.qcard .q-head'));
      const seen = { focused: !!focused, focus: document.activeElement?.className ?? null, headInView: b.top >= v.top - 1 && b.bottom <= v.bottom + 1 };
      return [seen.focused && seen.headInView, seen];
    },
  },
  traywf: {
    "a workflow's agents: each state Claude Code reports (start, progress, done, error) is said in the language shown, with its colour": async (h) => {
      const list = await h.wait(() => document.querySelector('.bgtray .bg-agents'));
      if (!list) return [false, 'no agent list'];
      const rows = h.all('.bgtray .bg-agents li');
      const seen = { states: rows.map((r) => r.querySelector('.bg-agent-state')?.textContent ?? ''), dots: rows.map((r) => r.querySelector('.bg-dot')?.getAttribute('class') ?? '') };
      const raw = seen.states.some((x) => /^(start|progress|done|error)$/.test(x.trim()));
      return [rows.length === 3 && !raw && seen.dots.every((d) => /(^| )(run|ok|bad)( |$)/.test(d)), seen];
    },
  },
  paused: {
    'the hold says so everywhere, and the next message lifts it': async (h) => {
      const seen = { tag: h.text('.state-tag'), held: h.text('.turn-held'), tray: h.text('.bgtray .bg-head'), stop: !!document.querySelector('.dock .dockbtn.stop') };
      h.fill('.composer textarea', 'go on');
      await h.sleep(150);
      document.querySelector('.dock .send').click();
      seen.lifted = !!(await h.wait(() => !/已打断|Interrupted/.test(h.text('.state-tag'))));
      seen.trayAfter = !document.querySelector('.bgtray .bg-head');
      return [/已打断|Interrupted/.test(seen.tag) && /2/.test(seen.held) && !!seen.tray && !seen.stop && seen.lifted && seen.trayAfter, seen];
    },
    // QA F1: what the hold refused stays one quiet line: no agent's words, no error note between the hold's note and it;
    // the cut call reads as interrupted, not as an error (QA F3)
    'the held wake-ups are one quiet line under the hold\'s note, with nothing of their refusal between': async (h) => {
      const held = await h.wait(() => document.querySelector('.turn-held'));
      if (!held) return [false, 'no held line'];
      const items = h.all('.convo-col > *');
      const note = items.findIndex((x) => x.querySelector?.('.note.ctl-core') && /已打断|Interrupted/.test(x.textContent));
      const at = items.indexOf(held);
      const between = items.slice(note + 1, at).map((x) => x.className);
      const step = h.all('.step').find((s) => /test/.test(s.querySelector('.step-target')?.textContent ?? ''));
      const seen = { note, at, between, stepBadges: step ? [...step.querySelectorAll('.badge')].map((b) => b.className + ':' + b.textContent) : null };
      const clean = note >= 0 && at > note && !between.some((c) => /msg-agent|note error|ctl-corewrap/.test(c));
      const cut = !!step && step.classList.contains('cut') && !step.querySelector('.badge.block');
      return [clean && cut, seen];
    },
  },
  apierror: {
    // QA F1: a model request that failed is one error note in the app's words, Claude Code's own words under it, and
    // never an agent's answer; the turn's line after it does not say "success"
    'a failed model request: the app\'s sentence, Claude Code\'s words under it, no agent bubble': async (h) => {
      const wrap = await h.wait(() => h.all('.convo .ctl-corewrap').find((x) => x.querySelector('.note.error')));
      if (!wrap) return [false, 'no error note'];
      const turn = await h.wait(() => h.all('.convo .turn.bad').at(-1));
      const seen = {
        sentence: wrap.querySelector('.note.error')?.textContent ?? null, said: wrap.querySelector('.ctl-hostline-v')?.textContent ?? null,
        bubble: h.all('.msg-agent').some((x) => /API Error/.test(x.textContent)), turn: turn?.textContent ?? null,
      };
      return [/模型请求没有成功|model request failed/.test(seen.sentence ?? '') && /^API Error: 529/.test(seen.said ?? '') && !seen.bubble && !!turn && !/success/.test(seen.turn ?? ''), seen];
    },
    // the Part A check: host protocol 2.0's `retry` replaces the agent host's own sentence (F22)
    'the runtime\'s retries before it are one quiet line above it, the newest attempt, from the catalog': async (h) => {
      const wrap = await h.wait(() => h.all('.convo .ctl-corewrap').find((x) => x.querySelector('.note.error')));
      if (!wrap) return [false, 'no error note'];
      const lines = h.all('.convo .note.ctl-note').filter((x) => /模型接口重试|Model API retry/.test(x.textContent));
      const seen = { lines: lines.map((x) => x.textContent), above: lines.length === 1 && !!(wrap.compareDocumentPosition(lines[0]) & Node.DOCUMENT_POSITION_PRECEDING) };
      return [lines.length === 1 && /10\/10（状态 529）|10\/10 \(status 529\)/.test(seen.lines[0]) && seen.above, seen];
    },
  },
  composefit: {
    // QA F4: a level chosen above what the service, the model or the role takes: the chip and the rail show the level
    // the task will run at, with a mark and the reason; the preview says the same; the choice comes back where it fits
    'the effort chip shows what the task will run at, the choice kept for a service that takes it': async (h) => {
      const xhigh = await h.wait(() => document.querySelector('.cappanel .erail [data-stop="xhigh"]:not([aria-disabled="true"])'));
      if (!xhigh) return [false, 'no rail'];
      xhigh.click();
      await h.sleep(200);
      const chip = () => document.querySelector('.capbar .effortchip');
      const preview = () => h.all('.preview .cap').map((x) => x.textContent).find((x) => /^(强度|Effort) /.test(x)) ?? null;
      const seen = { before: chip()?.textContent, previewBefore: preview() };
      // the limits panel: DeepSeek lists low, high and max
      document.querySelector('.capbar .capchip .lucide-cpu')?.closest('button')?.click();
      const ds = await h.wait(() => h.all('.provpick .pp').find((x) => /DeepSeek/.test(x.textContent)));
      ds?.click();
      seen.deepseek = !!(await h.wait(() => /高|High/.test(chip()?.textContent ?? '') && !/超高|Extra/.test(chip()?.textContent ?? '')));
      seen.chip = chip()?.textContent ?? null;
      seen.mark = !!chip()?.querySelector('.effortchip-adj');
      seen.preview = preview();
      chip()?.click();
      const rail = await h.wait(() => document.querySelector('.cappanel .erail'));
      seen.checked = rail ? h.all('.cappanel .erail [aria-checked="true"]').map((x) => x.dataset.stop) : null;
      seen.why = h.text('.cappanel .erail-why.adjusted');
      // back to the built-in service: the choice is the user's again
      document.querySelector('.capbar .capchip .lucide-cpu')?.closest('button')?.click();
      const an = await h.wait(() => h.all('.provpick .pp').find((x) => /Anthropic/.test(x.textContent)));
      an?.click();
      seen.back = !!(await h.wait(() => /超高|Extra high/.test(chip()?.textContent ?? '') && !chip()?.querySelector('.effortchip-adj')));
      const ok = /超高|Extra high/.test(seen.before ?? '') && !!seen.deepseek && seen.mark && /(强度|Effort) (高|High)$/.test(seen.preview ?? '') &&
        JSON.stringify(seen.checked) === '["high"]' && /超高|Extra high/.test(seen.why) && seen.back;
      return [ok, seen];
    },
  },
  workflow: {
    '「本任务内都允许」 allows the workflow for the task; the dock says so and takes it back': async (h) => {
      const card = await h.wait(() => document.querySelector('.task .wfcard'));
      if (!card) return [false, 'no workflow card'];
      const seen = { model: !!card.querySelector('.wf-model figcaption') };
      card.querySelector('.wf-always').click();
      seen.gone = !!(await h.wait(() => !document.querySelector('.task .wfcard')));
      // QA F13: the conversation says the rule, the step says it was allowed for the task, the control wears a check
      const notes = () => h.all('.note.ctl-note').map((x) => x.textContent);
      seen.noteOn = !!(await h.wait(() => notes().some((x) => /本任务内都允许|rest of this task/.test(x))));
      const step = h.all('.step').filter((s) => s.querySelector('.step-label') && /工作流|Workflow/.test(s.querySelector('.step-label').textContent)).at(-1);
      seen.step = step?.querySelector('.step-row')?.textContent ?? null;
      seen.check = !!document.querySelector('.dock .dockbtn.ultra .dock-badge.ok');
      document.querySelector('.dock .dockbtn.ultra').click();
      const pop = await h.wait(() => document.querySelector('.ctl-pop.ultra .pop-line'));
      seen.allowed = !!pop;
      pop?.querySelector('.btn')?.click();
      seen.revoked = !!(await h.wait(() => document.querySelector('.ctl-pop.ultra') && !document.querySelector('.ctl-pop.ultra .pop-line')));
      seen.noteOff = !!(await h.wait(() => notes().some((x) => /以后每次都问|asked again each time/.test(x))));
      seen.checkAfter = !!document.querySelector('.dock .dockbtn.ultra .dock-badge.ok');
      return [seen.model && seen.gone && seen.noteOn && /本任务已允许|Allowed for this task/.test(seen.step ?? '') && seen.check && seen.allowed && seen.revoked && seen.noteOff && !seen.checkAfter, seen];
    },
  },
  wfask: {
    'a workflow agent\'s call is answered in its block, which says who asked': async (h) => {
      const block = await h.wait(() => h.all('.agent-block').find((b) => b.querySelector('.inline-approval')));
      if (!block) return [false, 'no approval in an agent block'];
      const seen = { who: block.querySelector('.inline-approval .agent-tag')?.textContent ?? null, attn: block.classList.contains('attn'), done: block.querySelectorAll('.step.done').length };
      block.querySelector('.inline-approval .btn.allow').click();
      seen.decided = !!(await h.wait(() => !block.querySelector('.inline-approval')));
      seen.doneAfter = block.querySelectorAll('.step.done').length;
      seen.ended = !!(await h.wait(() => h.all('.bgtray .bg-pill.completed').length >= 1));
      return [!!seen.who && /0f-2/.test(seen.who) && seen.attn && seen.decided && seen.doneAfter === seen.done + 1, seen];
    },
    // QA F11: as Claude Code does (spec A5), an interrupt stops the workflow: its tray row says stopped, its step no
    // longer runs and reads as interrupted, its agent's waiting call is taken back
    'an interrupt stops the running workflow: its row and its step say so': async (h) => {
      const stop = await h.wait(() => document.querySelector('.dock .dockbtn.stop'));
      if (!stop) return [false, 'no interrupt in the dock'];
      stop.click();
      const seen = { held: !!(await h.wait(() => /已打断|Interrupted/.test(h.text('.state-tag')))) };
      seen.row = !!(await h.wait(() => h.all('.bgtray .bg-pill.stopped').some((x) => /工作流|Workflow/.test(x.getAttribute('aria-label') ?? ''))));
      seen.running = h.all('.bgtray .bg-pill.live').map((x) => x.textContent);
      const step = h.all('.step').filter((s) => /工作流|Workflow/.test(s.querySelector('.step-label')?.textContent ?? '')).at(0);
      seen.step = step?.className ?? null;
      seen.stepBadges = step ? [...step.querySelectorAll('.badge')].map((b) => b.className + ':' + b.textContent) : null;
      seen.spin = !!step?.querySelector('.spin');
      seen.asked = !!document.querySelector('.agent-block .inline-approval');
      return [seen.held && seen.row && !seen.running.some((x) => /工作流|Workflow/.test(x)) && /\bcut\b/.test(seen.step ?? '') && !seen.spin && !seen.asked, seen];
    },
  },
  taskdock: {
    'a change of effort goes through the core: in flight on the control, then said in the conversation': async (h) => {
      document.querySelector('.dock .dockbtn.effort').click();
      const stop = await h.wait(() => document.querySelector('.ctl-pop.effort [data-stop="low"]'));
      if (!stop) return [false, 'no effort popover'];
      stop.click();
      const seen = { busy: !!(await h.wait(() => document.querySelector('.dock .dockbtn.effort.busy'), 1500)) };
      seen.applied = !!(await h.wait(() => !document.querySelector('.dock .dockbtn.effort.busy') && /低|Low/.test(h.text('.dock .dockbtn.effort .dock-label'))));
      seen.note = !!(await h.wait(() => h.all('.note.ctl-note').some((x) => /强度|Effort/.test(x.textContent))));
      return [seen.busy && seen.applied && seen.note, seen];
    },
    // QA F3: the call the interrupt took back says why, neutral; it is no error of the agent's
    'an interrupt takes back the waiting approval: its step says interrupted, never 出错': async (h) => {
      const card = await h.wait(() => document.querySelector('.task .inline-approval .btn.deny'));
      if (!card) return [false, 'no approval waits'];
      document.querySelector('.dock .dockbtn.stop').click();
      await h.wait(() => document.querySelector('.turn.ctl-cut'));
      const step = h.all('.step').find((s) => /git push/.test(s.querySelector('.step-target')?.textContent ?? ''));
      const seen = { step: step?.className ?? null, badges: step ? [...step.querySelectorAll('.badge')].map((b) => b.className + ':' + b.textContent) : null };
      return [/\bcut\b/.test(seen.step ?? '') && !!seen.badges?.some((b) => /mute/.test(b) && /已打断|Interrupted/.test(b)) && !seen.badges?.some((b) => /block/.test(b)), seen];
    },
    // QA F18: the status bar's count of approvals opens the first one's task on its card, the focus on its 「拒绝」
    'the status bar\'s approval count opens the card, its first answer focused': async (h) => {
      const item = await h.wait(() => h.all('.statusbar button.sb-item').find((x) => /操作等你审批|wait.* for your approval/.test(x.textContent)));
      if (!item) return [false, { items: h.all('.statusbar .sb-item').map((x) => x.tagName + ':' + x.textContent) }];
      item.click();
      const focused = await h.wait(() => document.activeElement?.closest('.task .inline-approval') && document.activeElement.matches('.btn.deny'));
      return [!!focused, { focus: document.activeElement?.className ?? null }];
    },
    // QA F6: the tray is one row whatever the window: a running task's words give way, a finished one keeps to how it ended
    'the background tray is one row': async (h) => {
      const pills = await h.wait(() => (h.all('.bgtray .bg-pill').length >= 2 ? h.all('.bgtray .bg-pill') : null));
      if (!pills) return [false, 'fewer than two pills'];
      const tops = [...new Set(pills.map((p) => Math.round(h.box(p).top)))];
      const row = h.box(document.querySelector('.bgtray .bg-pills'));
      const seen = { pills: pills.length, tops, row: Math.round(row.height), pill: Math.round(h.box(pills[0]).height) };
      return [tops.length === 1 && row.height <= seen.pill + 2, seen];
    },
    // QA F12: the context gauge says its share as a figure, so it never reads as a spinner
    'the context gauge shows its share as a figure': async (h) => {
      const pct = await h.wait(() => document.querySelector('.dock .dockbtn.ring .ring-pct'));
      const seen = { pct: pct?.textContent ?? null, pie: !!document.querySelector('.dock .dockbtn.ring .ring-fill') };
      return [/^\d+\s?%$/.test(seen.pct ?? '') && seen.pie, seen];
    },
    // QA F15: the stop in flight shows on its own control; the rest of the dock says which change it waits for
    'a background command\'s stop shows its own sweep; the dock names the change it waits for': async (h) => {
      const pill = await h.wait(() => document.querySelector('.bgtray .bg-pill.live'));
      if (!pill) return [false, 'no running row'];
      pill.click();
      const stop = await h.wait(() => document.querySelector('.bgtray .bg-detail .bg-stop'));
      stop.click();
      const seen = { busy: !!(await h.wait(() => document.querySelector('.bgtray .bg-stop.busy[aria-busy="true"]'), 1500)) };
      const effort = document.querySelector('.dock .dockbtn.effort');
      seen.effortWhy = effort ? (document.getElementById(effort.getAttribute('aria-describedby') ?? '')?.textContent ?? null) : null;
      seen.stopped = !!(await h.wait(() => document.querySelector('.bgtray .bg-pill.stopped')));
      return [seen.busy && /停止后台任务|stopping a background task/.test(seen.effortWhy ?? '') && seen.stopped, seen];
    },
    'the mock refuses what the core refuses, with the core\'s codes (§4)': async (h) => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const [live, ended] = window.adeMock.tasks();
      const code = async (cmd, args) => { try { await invoke(cmd, args); return 'ok'; } catch (e) { return e && e.code ? e.code : String(e); } };
      const seen = {
        ended: await code('set_task_effort', { taskId: ended, effort: 'low' }),
        same: await code('set_task_model', { taskId: live, model: 'claude-opus-5-5' }),
        invalid: await code('set_task_model', { taskId: live, model: 'bad model name' }),
        sub: await code('stop_subtask', { taskId: live, sub: 'fg1' }),
        remember: await code('respond_permission', { taskId: live, requestId: 'req-push', allow: true, remember: true }),
        gone: await code('answer_question', { taskId: live, requestId: 'req-none', answers: [] }),
      };
      const flight = invoke('set_task_fast', { taskId: live, on: true });
      seen.busy = await code('set_task_effort', { taskId: live, effort: 'low' });
      await flight;
      const want = { ended: 'task.ctl.ended', same: 'task.ctl.model_same', invalid: 'task.ctl.model_invalid', sub: 'task.ctl.subtask_unknown', remember: 'task.ctl.remember_not_offered', gone: 'task.question.gone', busy: 'task.ctl.busy' };
      return [Object.entries(want).every(([k, v]) => seen[k] === v), seen];
    },
  },
  composefast: {
    'fast mode is offered with the core\'s price factor (Status.fast_price_factor): its hint names the figure, the chip lights': async (h) => {
      const row = await h.wait(() => document.querySelector('.cappanel .cp-fast .fastrow'));
      if (!row) return [false, 'no fast row'];
      await h.wait(() => row.getAttribute('aria-disabled') !== 'true');
      const seen = { hint: row.textContent, figure: /2\s*(倍|times)/.test(row.textContent) };
      row.click();
      seen.on = !!(await h.wait(() => document.querySelector('.cappanel .cp-fast .fastrow[aria-checked="true"]')));
      seen.badge = !!document.querySelector('.capbar .fast-badge');
      return [seen.figure && seen.on && seen.badge, seen];
    },
  },
  budget: {
    'the spend limit ends the task: the turn says so, the core\'s note says what was spent of what, nothing can be sent': async (h) => {
      const note = await h.wait(() => h.all('.note.ctl-core.bad').find((x) => /花费上限已到|spend limit is reached/.test(x.textContent)), 8000);
      if (!note) return [false, 'no budget note'];
      const seen = {
        // QA F8: said once, by the core's note: the turn's own line is not drawn beside it
        note: note.textContent, turnLine: !!document.querySelector('.turn.ctl-limit'),
        stopped: !!(await h.wait(() => document.querySelector('.composer .dock.ended'))),
        meter: !!document.querySelector('.task-head .spendmeter'),
      };
      // QA F8: the cap as the header writes it ($2, never $2.00)
      seen.figures = /2\.04/.test(seen.note) && /\$2(?![.\d])/.test(seen.note) && !/2\.00/.test(seen.note);
      seen.header = h.text('.task-head .spendmeter-text');
      seen.sendOff = !!document.querySelector('.composer textarea:disabled');
      // the core ended the agent process and what it started: no background command is left "running"
      seen.noTray = !!(await h.wait(() => !document.querySelector('.bgtray')));
      // QA F8: the call the last answer asked for never ran: it says so, and nothing spins in the ended task
      const unrun = h.all('.step').find((s) => /validate\.test\.ts/.test(s.querySelector('.step-target')?.textContent ?? ''));
      seen.unrun = unrun ? [unrun.className, ...[...unrun.querySelectorAll('.badge')].map((b) => b.className + ':' + b.textContent)] : null;
      seen.spin = !!document.querySelector('.convo .steps .spin');
      seen.heads = h.all('.convo .act-sum').map((x) => x.textContent).filter((x) => /正在执行|running/i.test(x));
      return [!seen.turnLine && seen.figures && /\$2(?![.\d])/.test(seen.header) && seen.stopped && seen.meter && seen.sendOff && seen.noTray &&
        !!seen.unrun && /\bcut\b/.test(seen.unrun[0]) && seen.unrun.some((b) => /mute/.test(b) && /已停止|Stopped/.test(b)) && !seen.spin && !seen.heads.length, seen];
    },
  },
  composeeffort: {
    'the composer sends what was chosen, narrowed by the core: the new task starts on it': async (h) => {
      const high = await h.wait(() => document.querySelector('.cappanel .erail [data-stop="high"]'));
      if (!high) return [false, 'no effort rail'];
      high.click();
      h.fill('.prompt textarea', '把注册页的邮箱校验也补上');
      await h.sleep(200);
      document.querySelector('.prompt .send').click();
      const dock = await h.wait(() => document.querySelector('.task .dock .dockbtn.effort'), 8000);
      const seen = { dock: !!dock, effort: h.text('.dock .dockbtn.effort .dock-label'), ultra: !!document.querySelector('.dock .dockbtn.ultra.on') };
      return [seen.dock && /高|High/.test(seen.effort) && seen.ultra, seen];
    },
  },
  decidegen2: {
    // W1: how far one file was drawn never counts for another; 在改动里看 into a long file the same.
    'a long file reached after another was expanded is still held, by the list or by 在改动里看': async (h) => {
      const hint = () => h.text('.dock-bar .db-hint');
      const pane = () => h.text('.patchbox .diff-path');
      const rows = () => h.all('.patchbox .diff .dl').length;
      const held = (n) => new RegExp(`还有 ${n} 个文件没有全部展开`).test(hint());
      const expand = async (name) => {
        h.click('.patchbox .ch-file', name);
        if (!(await h.wait(() => pane().includes(name) && h.find('.patchbox .dl-more.all')))) throw new Error(`${name} did not open with 全部显示: pane ${pane()}, on ${h.text('.patchbox .ch-file.on')}`);
        h.click('.patchbox .dl-more.all');
        await h.wait(() => rows() >= 3000);
        await h.sleep(300);
      };
      const seen = { start: held(2) };
      await expand('tables.js');
      seen.expanded = held(1);
      // the second long file from the list: drawn from its first rows, its payload not on screen, still held
      h.click('.patchbox .ch-file', 'tables2.js');
      await h.wait(() => pane().includes('tables2.js'));
      await h.sleep(800);
      seen.switched = { held: held(1), rows: rows(), payload: h.all('.patchbox .diff .dl .txt').some((t) => t.textContent.includes('calc2')), apply: document.querySelector('[data-dock="apply"]')?.disabled ?? null };
      // back to the first, expanded again; then 在改动里看 on the second file's process exit, far past its first rows
      await expand('tables.js');
      h.click('.vflag .linkbtn', '在改动里看', (el) => el.closest('.vflag').textContent.includes('tables2.js'));
      await h.wait(() => pane().includes('tables2.js'));
      await h.sleep(800);
      seen.jumped = { held: held(1), rows: rows(), hint: hint() };
      // control: drawn to its end, the hold goes
      h.click('.patchbox .dl-more');
      await h.wait(() => rows() >= 3000);
      await h.sleep(400);
      seen.drawn = !/没有全部展开/.test(hint());
      const ok = seen.start && seen.expanded && seen.switched.held && seen.switched.rows <= 1510 && !seen.switched.payload && seen.switched.apply === true && seen.jumped.held && seen.drawn;
      return [ok, seen];
    },
  },
  decidewide: {
    // W10: a row of many screens is drawn folded, counts as not drawn until opened, and opens whole.
    'a 200 KB line is folded until opened, and Apply waits for it': async (h) => {
      h.click('.patchbox .ch-file', 'charts.min.js');
      await h.wait(() => h.text('.patchbox .diff-path').includes('charts.min.js'));
      await h.sleep(300);
      const payload = () => h.all('.patchbox .diff .dl .txt').some((t) => t.textContent.includes('child_process'));
      const seen = {
        folded: !!document.querySelector('.patchbox .dl.folded .dl-unfold'), button: h.text('.patchbox .dl-unfold'), payload: payload(),
        held: /没有全部展开/.test(h.text('.dock-bar .db-hint')), flag: h.all('.vflag').some((x) => x.textContent.includes('很长的行，或含大段空白字符') && x.textContent.includes('charts.min.js')),
      };
      h.click('.patchbox .dl-unfold');
      await h.wait(() => !document.querySelector('.patchbox .dl-unfold'));
      await h.sleep(400);
      seen.opened = payload();
      seen.heldAfter = /没有全部展开/.test(h.text('.dock-bar .db-hint'));
      return [seen.folded && /展开这一行（\d+ 个字符）/.test(seen.button) && !seen.payload && seen.held && seen.flag && seen.opened && !seen.heldAfter, seen];
    },
  },
  decidegp01: {
    // GP-01 in the window's words: the new flags with their lines, the core's own reasons, the red issue, the quiet line.
    'the process exit, the core\'s reasons, the check environment and the self-report line are said, and a line opens': async (h) => {
      const flag = h.all('.vflag').find((x) => x.textContent.includes('新增了结束进程的调用') && x.textContent.includes('session.ts'));
      const lines = flag ? [...flag.querySelectorAll('.fl-lines .linkbtn')].map((b) => b.textContent) : [];
      const seen = {
        lines,
        reasons: ['改变构建或测试方式的配置', '和 Python 模块同名：检查可能运行它而不是那个模块'].map((r) => h.all('.vflag .fl-why').some((x) => x.textContent === r)),
        // the files as outside.rs names them: full Windows paths
        issue: h.all('.vc-issues li.block').some((li) => /检查环境在运行中被改动：C:.*\\\.cargo\\config\.toml、C:.*\\site-packages\\sitecustomize\.py/.test(li.textContent)),
        note: h.text('.verdict .vf-note'),
        passed: !/全部通过/.test(document.body.innerText),
        // AW4-3: what the checks reported after the environment changed is not said in the ok tone
        envLine: h.all('.verdict .vc-row .vc-bad').some((x) => /检查环境被改动过，净室复检的检查报告不能当真/.test(x.textContent)) && !h.all('.verdict .vc-row .vc-ok').some((x) => /报告通过/.test(x.textContent)),
      };
      if (flag) flag.querySelectorAll('.fl-lines .linkbtn')[1].click();
      await h.wait(() => h.text('.patchbox .diff-path').includes('session.ts'));
      await h.sleep(800);
      const row = h.all('.patchbox .dl.hid').find((r) => r.querySelectorAll('.ln')[1]?.textContent === '9');
      const d = document.querySelector('.patchbox .diff');
      seen.row = !!row && h.inside(h.box(row), h.box(d)) && /结束进程/.test(row.title);
      const ok = lines.join(',') === '4,9' && seen.reasons.every(Boolean) && seen.issue && seen.note === '检查运行的是这次改动后的代码，结果由它自己报告' && seen.passed && seen.envLine && seen.row;
      return [ok, seen];
    },
  },
  decidehmove: {
    // R-5: after the HEAD refusal the screen reads the project's HEAD again: the card, its tick, then 再应用一次 lands.
    'an apply refused for a HEAD that moved shows the new HEAD to confirm, and the second apply lands': async (h) => {
      const tickAll = async (sel) => { for (const i of h.all(sel)) if (!i.checked) i.click(); await h.sleep(150); };
      const confirm = async () => {
        h.click('[data-dock="apply"]');
        await h.wait(() => document.querySelector('.db-confirm'));
        await tickAll('.db-confirm .db-check input');
        h.click('.db-confirm .btn.primary, .db-confirm .btn.redforce');
      };
      await tickAll('.vflag input');
      const before = !!document.querySelector('.headmoved:not(.cfgchange)');
      await confirm();
      const card = await h.wait(() => document.querySelector('.headmoved:not(.cfgchange)'), 8000);
      const btn = () => document.querySelector('[data-dock="apply"]');
      const seen = { before, card: !!card, label: btn()?.textContent ?? '', blocked: btn()?.disabled === true, hint: h.text('.dock-bar .db-hint') };
      card?.querySelector('input').click();
      await h.sleep(250);
      seen.enabled = btn()?.disabled === false;
      if (seen.enabled) await confirm();
      seen.applied = !!(await h.wait(() => document.querySelector('.outcome.ok'), 8000));
      return [!before && seen.card && /再应用一次/.test(seen.label) && seen.blocked && /项目文件夹已经不在这次运行的起点上/.test(seen.hint) && seen.enabled && seen.applied, seen];
    },
  },
  decidehlate: {
    // AW4-1: the HEAD moved after the view read it; the core refuses the Apply at once, the run as it was (no epoch,
    // no ApplyFailed). The refusal brings up the HEAD card here, without leaving the tab; ticked, the next Apply lands.
    'an apply refused at once for a HEAD that moved after the view read it shows the HEAD to confirm, and the next apply lands': async (h) => {
      const tickAll = async (sel) => { for (const i of h.all(sel)) if (!i.checked) i.click(); await h.sleep(150); };
      const confirmBtn = () => document.querySelector('.db-confirm .btn.primary, .db-confirm .btn.redforce');
      const confirm = async () => {
        if (!document.querySelector('.db-confirm')) h.click('[data-dock="apply"]');
        await h.wait(() => document.querySelector('.db-confirm'));
        await tickAll('.db-confirm .db-check input');
        const b = confirmBtn();
        const enabled = !!b && !b.disabled;
        b?.click();
        return enabled;
      };
      await tickAll('.vflag input');
      const seen = { before: !!document.querySelector('.headmoved:not(.cfgchange)') };
      seen.first = await confirm();
      const card = await h.wait(() => document.querySelector('.headmoved:not(.cfgchange)'), 6000);
      seen.card = !!card;
      seen.hint = h.text('.dock-bar .db-hint');
      seen.waits = confirmBtn()?.disabled === true;
      card?.querySelector('input').click();
      await h.sleep(300);
      seen.second = await confirm();
      seen.applied = !!(await h.wait(() => document.querySelector('.outcome.ok'), 8000));
      return [!seen.before && seen.first && seen.card && /项目文件夹已经不在这次运行的起点上/.test(seen.hint) && seen.waits && seen.second && seen.applied, seen];
    },
  },
  decidecfglate: {
    // AW4-1: the same for the repository's git config: the refusal brings up the change to accept; accepted, Apply lands.
    'an apply refused at once for a git config that changed after the view read it shows the change, and the next apply lands': async (h) => {
      const tickAll = async (sel) => { for (const i of h.all(sel)) if (!i.checked) i.click(); await h.sleep(150); };
      const confirmBtn = () => document.querySelector('.db-confirm .btn.primary, .db-confirm .btn.redforce');
      const confirm = async () => {
        if (!document.querySelector('.db-confirm')) h.click('[data-dock="apply"]');
        await h.wait(() => document.querySelector('.db-confirm'));
        await tickAll('.db-confirm .db-check input');
        const b = confirmBtn();
        const enabled = !!b && !b.disabled;
        b?.click();
        return enabled;
      };
      await tickAll('.vflag input');
      const seen = { before: !!document.querySelector('.cfgchange') };
      seen.first = await confirm();
      const accept = await h.wait(() => document.querySelector('.cfgchange .cfg-ok'), 6000);
      seen.card = !!accept;
      seen.waits = confirmBtn()?.disabled === true;
      accept?.click();
      seen.gone = !!(await h.wait(() => !document.querySelector('.cfgchange'), 6000));
      await h.sleep(300);
      seen.second = await confirm();
      seen.applied = !!(await h.wait(() => document.querySelector('.outcome.ok'), 8000));
      return [!seen.before && seen.first && seen.card && seen.waits && seen.gone && seen.second && seen.applied, seen];
    },
  },
  decidezw: {
    // AW4-2: a row of 3,450 zero-width spaces is under the fold's length in characters, and about sixteen screens as
    // the pane draws it (each one ⟦U+200B⟧): it is folded by what it draws, its payload not on screen, and Apply waits.
    'a row of invisible characters is folded by what the pane draws, and Apply waits until it is opened': async (h) => {
      h.click('.patchbox .ch-file', 'zw.js');
      await h.wait(() => h.text('.patchbox .diff-path').includes('zw.js'));
      await h.sleep(300);
      const payload = () => h.all('.patchbox .diff .dl .txt').some((t) => t.textContent.includes('child_process'));
      const row = document.querySelector('.patchbox .diff .dl.add');
      const seen = {
        folded: !!document.querySelector('.patchbox .dl.folded .dl-unfold'), payload: payload(), height: row ? Math.round(h.box(row).height) : null,
        held: /没有全部展开/.test(h.text('.dock-bar .db-hint')),
      };
      if (seen.folded) h.click('.patchbox .dl-unfold');
      await h.wait(() => !document.querySelector('.patchbox .dl-unfold'));
      await h.sleep(400);
      seen.opened = payload();
      seen.heldAfter = /没有全部展开/.test(h.text('.dock-bar .db-hint'));
      return [seen.folded && !seen.payload && seen.height != null && seen.height < innerHeight && seen.held && seen.opened && !seen.heldAfter, seen];
    },
  },
  decideconflictbidi: {
    // AW4-5: a conflicting file named with a direction override is marked in the run's header line, as on its card.
    'the run header marks a direction override in the name of a conflicting file': async (h) => {
      const RLO = String.fromCharCode(0x202e);
      const now = h.text('.run-now');
      const seen = { now, marked: now.includes('⟦U+202E⟧'), card: h.all('.needs').some((x) => x.textContent.includes('⟦U+202E⟧')), raw: document.body.innerText.includes(RLO) };
      return [seen.marked && seen.card && !seen.raw, seen];
    },
  },
  planprophidok: {
    // AW4-4: a proposal whose item title and phase name hide characters, accepted: the board marks them in the
    // names, the bars' labels, the aria-labels and the tooltips, and draws none of them raw.
    'the plan board marks hidden characters in the titles and phase names the planner wrote': async (h) => {
      const raw = new RegExp(`[${String.fromCharCode(0x200b)}${String.fromCharCode(0x202e)}${String.fromCharCode(0x202c)}]`);
      const item = await h.wait(() => h.all('.g-iname').find((b) => b.textContent.includes('refund crate')), 8000);
      await h.sleep(300);
      const attrs = h.all('[aria-label], [title]').map((e) => `${e.getAttribute('aria-label') ?? ''} ${e.getAttribute('title') ?? ''}`);
      const seen = {
        item: item?.textContent ?? null,
        marked: !!item && item.textContent.includes('⟦U+202E⟧'),
        bar: h.all('.g-track .bar-t, .g-track .bar-out').some((x) => x.textContent.includes('⟦U+202E⟧')),
        phase: h.all('.g-pname').some((x) => x.textContent.includes('⟦U+200B⟧')),
        rawText: raw.test(document.body.innerText),
        rawAttr: attrs.filter((a) => raw.test(a)),
      };
      return [seen.marked && seen.bar && seen.phase && !seen.rawText && !seen.rawAttr.length, seen];
    },
  },
  projnote: { 'the approval note leaves the project\'s name and its tab bar clear': NOTE_LEAVES_THE_PAGE_HEAD },
  plannote: { 'the approval note leaves the project\'s name, its tab bar and the plan\'s toolbar clear': NOTE_LEAVES_THE_PAGE_HEAD },
  decidepatchrace: {
    // AW4-11: a read of the patch answered after a later one, for a patch the run no longer has, is dropped: the view
    // keeps the run's own patch, so it never turns stale (and nothing drawn counts for another patch).
    'a patch read answered after a later one is dropped': async (h) => {
      await h.sleep(2500);
      const stale = h.find('.patchbox .linkbtn', '改动有更新');
      const seen = { stale: !!stale, hint: h.text('.dock-bar .db-hint') };
      return [!seen.stale && !/改动有更新/.test(seen.hint), seen];
    },
  },
  reworkcap: {
    // W4: while four runs work, the core refuses a new round: the start button waits and the cap sentence says why.
    'the rework form cannot start a round while four other runs work': async (h) => {
      const btn = h.find('.db-confirm .btn.primary', '开始第');
      const seen = { disabled: btn?.disabled ?? null, hint: h.text('.db-confirm .db-hint.bad') };
      return [seen.disabled === true && /最多同时运行/.test(seen.hint), seen];
    },
  },
  homelong: {
    // W6: a fact too long for its card is cut inside its words with its mark kept; facts that do not fit are counted.
    'a long failing check keeps its ✗ on Home, and no fact is cut off or dropped unsaid': async (h) => {
      const seen = { boxes: [], counts: [] };
      for (const f of h.all('.dstrip .facts')) {
        const fb = h.box(f);
        const shown = [...f.children].filter((x) => x.classList.contains('fct'));
        const total = f.querySelectorAll('.facts-ruler > .fct').length;
        seen.boxes.push(shown.every((x) => h.inside(h.box(x), fb)));
        const more = f.querySelector(':scope > .fct-more');
        seen.counts.push(shown.length === total ? !more : !!more && more.firstChild.textContent === `+${total - shown.length}` && h.inside(h.box(more), fb));
      }
      const long = h.all('.dstrip .facts > .fct').find((x) => x.textContent.includes('integration-tests'));
      const mark = long?.querySelector('.fct-m');
      seen.mark = !!mark && mark.textContent === '✗' && h.box(mark).width > 0 && h.inside(h.box(mark), h.box(long.closest('.facts')));
      return [seen.boxes.length > 0 && seen.boxes.every(Boolean) && seen.counts.every(Boolean) && seen.mark, seen];
    },
  },
  // action cards and steps (docs/runtime-spec.md §8.5; WR3)
  cardwrite: {
    'the card names what the call does, its target and its runtime, and shows the core\'s diff before the content': async (h) => {
      const card = await h.wait(() => document.querySelector('.inline-approval .acard[data-class="write"]'));
      if (!card) return [false, 'no card'];
      const seen = {
        verb: card.querySelector('.axn-verb')?.textContent, target: card.querySelector('.axn-target')?.textContent,
        chip: card.querySelector('.axn-rt')?.getAttribute('aria-label'), parts: [...card.querySelectorAll('.call > *')].map((x) => x.className.split(' ')[0]),
        allow: !!card.querySelector('.btn.allow'),
      };
      return [/写文件|Write a file/.test(seen.verb ?? '') && /package\.json$/.test(seen.target ?? '') && /Claude Agent · Write/.test(seen.chip ?? '') && seen.parts.join() === 'ca-row,ca-block,ca-block' && seen.allow, seen];
    },
  },
  cardmulti: {
    'three files, each a group that folds from its head and opens again; the count in the head': async (h) => {
      const card = await h.wait(() => document.querySelector('.inline-approval .acard[data-class="edit"]'));
      if (!card) return [false, 'no card'];
      const groups = () => [...card.querySelectorAll('.axn-target-group')];
      const seen = { count: card.querySelector('.axn-count')?.textContent, groups: groups().length, diffs: card.querySelectorAll('.axn-tg-body .ca-diff').length };
      const head = groups()[0].querySelector('.axn-tg-head');
      head.click();
      seen.folded = !!(await h.wait(() => !groups()[0].querySelector('.axn-tg-body') && head.getAttribute('aria-expanded') === 'false'));
      head.click();
      seen.opened = !!(await h.wait(() => groups()[0].querySelector('.axn-tg-body .ca-diff')));
      return [/^3/.test(seen.count ?? '') && seen.groups === 3 && seen.diffs === 3 && seen.folded && seen.opened, seen];
    },
  },
  cardrun: {
    'a key the map does not list is marked, with the words of the mark; the command is whole': async (h) => {
      const card = await h.wait(() => document.querySelector('.inline-approval .acard[data-class="run_command"]'));
      if (!card) return [false, 'no card'];
      const mark = card.querySelector('.axn-unlisted .axn-mark');
      const seen = { mark: mark?.getAttribute('aria-label'), key: mark?.closest('.axn-k')?.textContent, command: card.querySelector('.ca-text')?.textContent, chip: card.querySelector('.axn-rt')?.getAttribute('aria-label') };
      return [/不认识的字段|Unrecognized field/.test(seen.mark ?? '') && seen.key === 'env' && /pnpm lint --max-warnings 0$/.test(seen.command ?? '') && seen.chip === 'pi · bash', seen];
    },
  },
  cardother: {
    'a tool its map names but does not class: the map\'s own name heads the card, every field shown': async (h) => {
      const card = await h.wait(() => document.querySelector('.inline-approval .acard[data-class="other"]'));
      if (!card) return [false, 'no card'];
      const seen = { verb: card.querySelector('.axn-verb')?.textContent, keys: [...card.querySelectorAll('.ca-row .ca-k')].map((x) => x.textContent), why: card.querySelector('.ac-why')?.textContent };
      return [/部署预览环境|Deploy a preview/.test(seen.verb ?? '') && ['env', 'branch', 'notify'].every((k) => seen.keys.includes(k)) && /acme-agent/.test(seen.why ?? ''), seen];
    },
  },
  cardraw: {
    'the raw call opens with its tool, its input and the map that classed it; 允许 does not wait for it': async (h) => {
      const card = await h.wait(() => document.querySelector('.inline-approval .acard .axn-raw-body'));
      if (!card) return [false, 'not opened'];
      const c = card.closest('.acard');
      const seen = {
        expanded: c.querySelector('.axn-raw-btn')?.getAttribute('aria-expanded'), map: c.querySelector('.axn-raw-map')?.textContent,
        input: c.querySelector('.axn-raw-body pre')?.textContent, allow: !c.querySelector('.btn.allow')?.disabled,
      };
      c.querySelector('.axn-raw-btn').click();
      seen.closed = !!(await h.wait(() => !c.querySelector('.axn-raw-body')));
      return [seen.expanded === 'true' && /acme-agent@5ac698f24508/.test(seen.map ?? '') && /"branch": "fix\/login-validation"/.test(seen.input ?? '') && seen.allow && seen.closed, seen];
    },
  },
  observedstep: {
    'a call that ran without asking is marked on its step; the core says the coverage violation once, by the runtime\'s and the class\'s names': async (h) => {
      const row = await h.wait(() => document.querySelector('.step .axn-observed-row'));
      if (!row) return [false, 'no observed step'];
      const seen = { marked: h.all('.step .axn-observed-row').length, mark: row.querySelector('.axn-observed')?.textContent, notes: h.all('.convo .ctl-corewrap').map((x) => x.textContent).filter((t) => /Claude Agent/.test(t)) };
      return [seen.marked === 2 && /未经询问|Ran without asking/.test(seen.mark ?? '') && seen.notes.length === 1 && /写入|"Write"/.test(seen.notes[0]), seen];
    },
  },
  // ----- a task's controls by its runtime (docs/runtime-spec.md §2.3, §2.4, §8.2; WR4). Texts in both languages.
  composepi: {
    'pi\'s one knob: 关闭思考 before the levels and no thinking row; chosen, the chip says so; a level turns thinking on again; no web switch or ultracode': async (h) => {
      const off = await h.wait(() => document.querySelector('.cappanel .erail [data-stop="off"]'));
      if (!off) return [false, 'no 关闭思考'];
      const chip = () => h.text('.capbar .effortchip');
      const seen = { row: !!document.querySelector('.cappanel .think-row'), stops: h.all('.cappanel .erail [data-stop]').map((b) => b.dataset.stop).join() };
      off.click();
      seen.off = !!(await h.wait(() => /关闭思考|Thinking off/.test(chip()) && off.getAttribute('aria-checked') === 'true' && !document.querySelector('.cappanel .erail-stop.on')));
      document.querySelector('.cappanel .erail [data-stop="low"]').click();
      seen.level = !!(await h.wait(() => /低|Low/.test(chip()) && off.getAttribute('aria-checked') === 'false'));
      seen.web = h.all('.capbar .capchip').some((c) => /网页工具/.test(c.textContent));
      seen.ultra = !!document.querySelector('.capbar .capchip[aria-pressed]');
      return [!seen.row && seen.stops === 'default,off,low,medium,high,xhigh,max' && seen.off && seen.level && !seen.web && !seen.ultra, seen];
    },
    'the limits panel offers no fast mode on pi': async (h) => {
      const cpu = await h.wait(() => document.querySelector('.capbar .capchip .lucide-cpu')?.closest('button'));
      if (!cpu) return [false, 'no model chip'];
      cpu.click();
      const panel = await h.wait(() => document.querySelector('.cappanel .provpick'));
      return [!!panel && !document.querySelector('.cappanel .cp-fast') && !document.querySelector('.capbar .fast-badge'), { panel: !!panel, fast: !!document.querySelector('.cappanel .cp-fast') }];
    },
  },
  composeoc: {
    'OpenCode: every level it takes is on; under the bar, the calls it runs unasked with their sentence, and no web badge (it switches its web tools off); the task may start': async (h) => {
      const line = await h.wait(() => document.querySelector('.prompt .agent-cov'));
      if (!line) return [false, 'no coverage line'];
      const tipOf = (el) => document.getElementById(el?.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
      const badges = h.all('.prompt .agent-cov .cov-badge');
      const stop = (l) => document.querySelector(`.cappanel .erail [data-stop="${l}"]`);
      const seen = {
        line: line.textContent, badges: badges.map((b) => b.textContent), tips: badges.map(tipOf), focusable: badges.every((b) => b.tabIndex === 0),
        xhigh: [stop('xhigh')?.getAttribute('aria-disabled') ?? null, tipOf(stop('xhigh'))], high: stop('high')?.getAttribute('aria-disabled') ?? null,
        refused: !!document.querySelector('.prompt .agent-cov .attn-text'),
      };
      return [/OpenCode/.test(seen.line) && seen.badges.length === 1 && seen.focusable && /记录|recorded/.test(seen.tips[0])
        && seen.xhigh[0] === null && seen.high === null && !seen.refused, seen];
    },
  },
  composeocro: {
    'a read-only role on OpenCode: it switches its write, edit and command tools off (MR.8), so the task may start; the line under the bar says some calls run unasked': async (h) => {
      const badge = await h.wait(() => document.querySelector('.prompt .agent-cov .cov-badge'));
      if (!badge) return [false, 'no coverage line'];
      h.fill('.prompt textarea', '审查当前未提交的改动');
      // the core's dry run answers for the whole request (preview_task)
      await h.sleep(900);
      const send = document.querySelector('.prompt .send');
      const seen = { refused: h.text('.prompt .agent-cov .attn-text'), disabled: send.disabled, line: h.text('.prompt .agent-cov') };
      return [!seen.refused && !seen.disabled && /OpenCode/.test(seen.line), seen];
    },
  },
  composeswap: {
    'a switch of agent: what left the bar is said in one line, by the new agent\'s name, for 4 s': async (h) => {
      if (!(await h.wait(() => document.querySelector('.prompt .send')))) return [false, 'no composer'];
      const seen = { ultraBefore: !!document.querySelector('.capbar .capchip[aria-pressed]') };
      window.adeMock.swap();
      const note = await h.wait(() => document.querySelector('.prompt .agent-switch'));
      // the sentence, after the agent's monogram (decorative: its letter is no word of the line)
      seen.note = note?.lastElementChild?.textContent ?? null;
      seen.glyph = note?.querySelector('.rt-glyph')?.getAttribute('aria-hidden') ?? null;
      seen.role = note?.getAttribute('role') ?? null;
      seen.ultraAfter = !!document.querySelector('.capbar .capchip[aria-pressed]');
      seen.gone = !!(await h.wait(() => !document.querySelector('.prompt .agent-switch'), 6000));
      return [/^pi /.test(seen.note ?? '') && /快速模式|Fast mode/.test(seen.note ?? '') && seen.glyph === 'true' && seen.role === 'status' && (!seen.ultraBefore || (/ultracode/.test(seen.note) && !seen.ultraAfter)) && seen.gone, seen];
    },
  },
  dockpi: {
    'the dock on pi: no fast mode, ultracode or tray; the model named, its switch off with pi\'s reason; the session names pi; the mock refuses what pi does not offer': async (h) => {
      const model = await h.wait(() => document.querySelector('.composer .dock .dockbtn.model'));
      if (!model) return [false, 'no dock'];
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const [live] = window.adeMock.tasks();
      const code = async (cmd, args) => { try { await invoke(cmd, args); return 'ok'; } catch (e) { return e && e.code ? `${e.code} ${e.args?.op}` : String(e); } };
      const seen = {
        fast: !!document.querySelector('.dock .dockbtn.fast'), ultra: !!document.querySelector('.dock .dockbtn.ultra'), tray: !!document.querySelector('.bgtray'),
        model: model.getAttribute('aria-disabled'), caret: !!model.querySelector('.dock-caret'), tip: document.getElementById(model.getAttribute('aria-describedby') ?? '')?.textContent ?? '',
        ring: !!document.querySelector('.dock .dockbtn.ring'), session: h.all('.divider span').map((x) => x.textContent).join(' | '),
        refused: [await code('set_task_fast', { taskId: live, on: true }), await code('set_task_model', { taskId: live, model: 'claude-sonnet-5-5' }), await code('stop_subtask', { taskId: live, sub: 'bnsvmha90' })],
      };
      return [!seen.fast && !seen.ultra && !seen.tray && seen.model === 'true' && !seen.caret && /pi/.test(seen.tip) && /切换模型|switching the model/.test(seen.tip) && seen.ring && /pi 1\.11\.0/.test(seen.session)
        && seen.refused.join() === 'task.ctl.not_offered fast,task.ctl.not_offered model,task.ctl.not_offered stop_subtask', seen];
    },
  },
  dockpieffort: {
    'the knob\'s popover on pi: 关闭思考 is there, off, saying it is chosen when a task starts; the levels the service has can be chosen': async (h) => {
      const off = await h.wait(() => document.querySelector('.ctl-pop.effort .erail [data-stop="off"]'));
      if (!off) return [false, 'no popover'];
      const at = (l) => document.querySelector(`.ctl-pop.effort [data-stop="${l}"]`)?.getAttribute('aria-disabled') ?? null;
      const seen = { disabled: off.getAttribute('aria-disabled'), checked: off.getAttribute('aria-checked'), why: document.getElementById(off.getAttribute('aria-describedby') ?? '')?.textContent ?? '', low: at('low'), medium: at('medium') };
      return [seen.disabled === 'true' && seen.checked === 'false' && /任务开始|task starts/.test(seen.why) && seen.low === null && seen.medium === 'true', seen];
    },
  },
  dockpioff: {
    'a task on pi started with thinking off: the effort control reads 关闭思考 and is off, with why; it opens nothing': async (h) => {
      const b = await h.wait(() => document.querySelector('.composer .dock .dockbtn.effort'));
      if (!b) return [false, 'no effort control'];
      const seen = { label: b.getAttribute('aria-label'), disabled: b.getAttribute('aria-disabled'), tip: document.getElementById(b.getAttribute('aria-describedby') ?? '')?.textContent ?? '' };
      b.click();
      await h.sleep(200);
      seen.opened = !!document.querySelector('.ctl-pop.effort');
      return [/关闭思考|Thinking off/.test(seen.label ?? '') && seen.disabled === 'true' && /任务开始|task starts/.test(seen.tip) && !seen.opened, seen];
    },
  },
  dockoc: {
    'a task on OpenCode: the header says calls run unasked, with its sentence (web off holds: its web tools are switched off); no fast mode; the model can switch; its calls are OpenCode\'s own tools': async (h) => {
      const badges = await h.wait(() => (h.all('.task-head .th-meta .cov-badge').length === 1 ? h.all('.task-head .th-meta .cov-badge') : null));
      if (!badges) return [false, 'no badges'];
      const chip = await h.wait(() => document.querySelector('.inline-approval .axn-rt'));
      const model = document.querySelector('.composer .dock .dockbtn.model');
      const seen = {
        tips: badges.map((b) => document.getElementById(b.getAttribute('aria-describedby') ?? '')?.textContent ?? ''), fast: !!document.querySelector('.dock .dockbtn.fast'),
        caret: !!model?.querySelector('.dock-caret'), model: model?.getAttribute('aria-disabled') ?? null, chip: chip?.getAttribute('aria-label') ?? null,
      };
      return [/记录|recorded/.test(seen.tips[0]) && !seen.fast && seen.caret && seen.model === null && /OpenCode · shell/.test(seen.chip ?? ''), seen];
    },
    // C6 (the fix stage): OpenCode 2.6.7 takes the effort only before a task's first prompt (`effort.start_only`), and the core
    // refuses a change once the task runs
    'OpenCode takes the effort only when a task starts: the dock holds it with that reason, and a click opens nothing': async (h) => {
      const btn = await h.wait(() => document.querySelector('.composer .dock .dockbtn.effort'));
      if (!btn) return [false, 'no effort control'];
      const seen = { disabled: btn.getAttribute('aria-disabled'), tip: document.getElementById(btn.getAttribute('aria-describedby') ?? '')?.textContent ?? '' };
      btn.click();
      await h.sleep(200);
      seen.opened = !!document.querySelector('.ctl-pop.effort');
      return [seen.disabled === 'true' && /OpenCode/.test(seen.tip) && /任务启动时|when a task starts/.test(seen.tip) && !seen.opened, seen];
    },
  },
  hostref: {
    'a host the proxy refused the agent\'s own sign-in: the core\'s sentence names the agent and the host; on the user\'s own entry 「允许这个主机」 says what it does, writes the host and the line says it is allowed': async (h) => {
      const btn = await h.wait(() => document.querySelector('.convo [data-host-refused] [data-act="allow-host"]'));
      if (!btn) return [false, 'no action'];
      const note = btn.closest('[data-host-refused]');
      const seen = { say: note.querySelector('.note.ctl-core')?.textContent ?? '', label: btn.textContent, tip: document.getElementById(btn.getAttribute('aria-describedby') ?? '')?.textContent ?? '' };
      btn.click();
      seen.done = (await h.wait(() => note.querySelector('.ctl-hostdone')))?.textContent ?? '';
      seen.gone = !note.querySelector('[data-act="allow-host"]');
      return [/api\.vendor\.example/.test(seen.say) && /\bpi\b/.test(seen.say) && /允许这个主机|Allow this host/.test(seen.label) && /api\.vendor\.example/.test(seen.tip)
        && /已允许|Allowed/.test(seen.done) && seen.gone, seen];
    },
  },
  hostrefbi: {
    'on the shipped entry the same notice offers nothing: the core writes no built-in entry': async (h) => {
      const note = await h.wait(() => h.all('.convo .note.ctl-core').find((n) => /api\.vendor\.example/.test(n.textContent)));
      if (!note) return [false, 'no notice'];
      // the runtimes are read by then: the action would have come with them
      await h.sleep(600);
      const seen = { say: note.textContent, action: !!document.querySelector('.convo [data-act="allow-host"]') };
      return [/\bpi\b/.test(seen.say) && !seen.action, seen];
    },
  },
  approvalsproto: {
    // W7: keys named like what every object inherits are shown as keys, and the window stays drawn.
    'keys named like an object\'s own members draw as keys': async (h) => {
      const keys = h.all('.ca-row .ca-k').map((x) => x.textContent);
      const seen = { app: !!document.querySelector('.app .main'), keys: ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__'].filter((k) => keys.includes(k)) };
      return [seen.app && seen.keys.length === 5, seen];
    },
  },
  approvalsbad: {
    // W7: a call the card cannot read is shown as its JSON, with 拒绝 only; the rest of the window stays drawn.
    'a call the card cannot read falls back to its JSON text': async (h) => {
      const raw = document.querySelector('.acard.raw');
      const seen = {
        app: !!document.querySelector('.app .main'), cards: h.all('.acard:not(.raw)').length,
        raw: !!raw && raw.textContent.includes('deploy.yml') && !!raw.querySelector('.btn.deny') && !raw.querySelector('.btn.allow'),
      };
      return [seen.app && seen.cards > 0 && seen.raw, seen];
    },
  },
  approvalslongkey: {
    // W8: a field name of 300 characters never leaves its value without width.
    'a long field name leaves its value readable': async (h) => {
      const rows = h.all('.ca-row').filter((r) => r.querySelector('.ca-v')?.textContent === 'production');
      const seen = rows.map((r) => { const v = h.box(r.querySelector('.ca-v')); const k = h.box(r.querySelector('.ca-k')); const c = h.box(r.closest('.acard')); return { value: Math.round(v.width), name: Math.round(k.width), card: Math.round(c.width), inside: v.right <= c.right + 1 }; });
      return [seen.length > 0 && seen.every((x) => x.value >= 40 && x.inside && x.name <= x.card * 0.5), seen];
    },
  },
  runasks: {
    // W3, V-1, W2: the note keeps the approval it showed and counts the rest without moving its buttons; it leaves
    // the title clear and breaks no word; 查看并决定 opens 审批 at the named card, its first control focused (never 允许).
    'the note keeps its approval, leaves the title clear, and 查看并决定 opens the card it names': async (h) => {
      const note = await h.wait(() => document.querySelector('.ask-note'));
      if (!note) return [false, 'no note'];
      const what = () => h.text('.ask-note .an-what');
      const more = () => h.text('.ask-note .an-more');
      const deny = () => h.box(h.find('.ask-note .btn.deny'));
      const title = document.querySelector('[data-page-title]');
      const seen = {
        first: what(), more0: more(),
        clear: !!title && !h.meet(h.box(note), h.box(title)),
        lines: h.all('.ask-note .an-what, .ask-note .an-who').map((el) => h.lines(el) === 1),
      };
      const at = deny();
      window.adeMock.ask();
      await h.wait(() => more() !== seen.more0);
      const after = deny();
      seen.kept = what() === seen.first;
      seen.more1 = more();
      seen.still = Math.abs(after.left - at.left) < 0.5 && Math.abs(after.top - at.top) < 0.5;
      // The inspector last showed 网络; then one more call arrives and its note is opened.
      h.click('.insp-pill');
      await h.wait(() => document.querySelector('.inspector.overlay'));
      h.click('.inspector .segmented button', '网络');
      await h.sleep(250);
      h.key('Escape');
      await h.wait(() => !document.querySelector('.inspector.overlay'));
      const id = window.adeMock.ask();
      await h.wait(() => /抓取网页/.test(what()));
      h.click('.ask-note .btn.ghost', '查看并决定');
      const card = await h.wait(() => document.querySelector('.inspector.overlay .acard.named'));
      await h.sleep(500);
      const body = document.querySelector('.inspector .insp-body');
      const active = document.activeElement;
      seen.tab = h.text('.inspector .segmented button.on');
      seen.named = card?.dataset.request === id;
      seen.inView = !!card && h.meet(h.box(card), h.box(body)) && h.box(card).top >= h.box(body).top - 1;
      seen.focus = !!card && card.contains(active) && !active.matches('.allow');
      const ok = /在等你审批/.test(seen.first) && seen.clear && seen.lines.length === 2 && seen.lines.every(Boolean) && seen.kept && seen.more1 !== seen.more0 && seen.still
        && /审批/.test(seen.tab) && seen.named && seen.inView && seen.focus;
      return [ok, seen];
    },
    // W2 with a tall card (the first approval here is a long write): its head and the focused control are in sight.
    'a tall card opened from the note shows its head and its focused control': async (h) => {
      await h.wait(() => document.querySelector('.ask-note'));
      h.click('.ask-note .btn.ghost', '查看并决定');
      const card = await h.wait(() => document.querySelector('.inspector.overlay .acard.named'));
      await h.sleep(500);
      const body = document.querySelector('.inspector .insp-body');
      const active = document.activeElement;
      const b = body && h.box(body);
      const seen = {
        tall: !!card && !!b && h.box(card).height > b.height,
        head: !!card && !!b && h.box(card).top >= b.top - 1 && h.box(card).top < b.bottom,
        focus: !!card && card.contains(active) && !active.matches('.allow') && !!b && h.inside(h.box(active), b),
      };
      return [seen.head && seen.focus, seen];
    },
  },
  runbidi: {
    // W11: a run's and its tasks' names are shown as model text is, in every place the window names them.
    // The run's title is long here: the note moves down past it, and its lines stay whole (V-1).
    'a name with a direction override is marked wherever it is shown': async (h) => {
      const RLO = String.fromCharCode(0x202e);
      const mark = '⟦U+202E⟧';
      const raw = () => document.body.innerText.includes(RLO);
      const has = (sel) => h.all(sel).some((x) => x.textContent.includes(mark));
      const note = await h.wait(() => document.querySelector('.ask-note'));
      const title = document.querySelector('[data-page-title]');
      const seen = {
        page: !raw(), title: has('[data-page-title]'), crumb: has('.tb-crumb'), sidebar: has('.slist .rrow .trow-name'), note: has('.ask-note .an-who'),
        clear: !!note && !!title && !h.meet(h.box(note), h.box(title)),
        lines: h.all('.ask-note .an-what, .ask-note .an-who').every((el) => h.lines(el) === 1),
      };
      h.click('.insp-pill');
      await h.wait(() => document.querySelector('.inspector.overlay .ac-task'));
      seen.cards = has('.inspector .ac-task') && !raw();
      h.key('Escape');
      await h.wait(() => !document.querySelector('.inspector.overlay'));
      h.click('.cmdbar');
      await h.wait(() => document.querySelector('.palette'));
      seen.palette = has('.palette .pal-label') && !raw();
      h.key('Escape');
      return [Object.values(seen).every(Boolean), seen];
    },
  },
  runpin: {
    // W12: a check node on a narrow map says which check failed on keyboard focus too.
    'a failed check node names the check in its tooltip on focus': async (h) => {
      const node = document.querySelector('.smap .mcore.bad');
      node?.focus();
      await h.sleep(250);
      const id = node?.getAttribute('aria-describedby');
      const tip = id ? document.getElementById(id) : null;
      const seen = { id, shown: !!tip && !tip.hidden, text: tip?.textContent ?? '' };
      node?.blur();
      return [seen.shown && /没通过：test/.test(seen.text), seen];
    },
  },
  run: {
    // The map's connectors start at the node they leave and end at the node they reach (a node inside
    // its tooltip's host is measured in the map's own box).
    'every connector of the stage map joins the two nodes it names': async (h) => {
      const wires = h.all('.smap [data-wire]');
      const off = [];
      for (const p of wires) {
        const [from, to] = p.dataset.wire.split('>');
        const a = document.querySelector(`.smap [data-cell="${from}"]`);
        const b = document.querySelector(`.smap [data-cell="${to}"]`);
        const r = h.box(p);
        if (!a || !b || Math.abs(r.left - h.box(a).right) > 4 || Math.abs(r.right - h.box(b).left) > 6) off.push({ wire: p.dataset.wire, start: a ? Math.round(r.left - h.box(a).right) : null, end: b ? Math.round(r.right - h.box(b).left) : null });
      }
      return [wires.length > 3 && !off.length, { wires: wires.length, off }];
    },
  },
  roles: {
    // R-4: the counts under the rules say what they counted; a rule at zero says so in a few words, and the note
    // under its list says once what such a rule still protects (never that it protects nothing).
    'the role editor says what the counts cover, and what a rule at zero still protects': async (h) => {
      await h.wait(() => document.querySelector('.rule-count.rc-note'));
      const notes = h.all('.rule-count.rc-note').map((x) => x.textContent);
      const zero = h.all('.rule-count.warn').map((x) => x.textContent);
      const seen = { notes, zero };
      const ok = notes.some((t) => /被 git 忽略的按文件夹数/.test(t)) && zero.length > 0 && zero.every((t) => /^现在没有数到/.test(t) && t.length <= 16)
        && notes.some((t) => /数到 0 的规则并没有失效：之后新建的匹配文件，和 git 忽略的文件夹里匹配的文件，写入时仍然受保护/.test(t))
        && !/保护不了任何东西/.test(document.body.innerText);
      return [ok, seen];
    },
  },
  rolesfail: {
    // W9: when the core does not count the rules, the editor says why instead of dropping the counts.
    'the role editor says why the counts are missing': async (h) => {
      const note = await h.wait(() => document.querySelector('.rule-count.rc-note.bad'));
      // the core's own sentence (runs.rs REPO_BUSY), after what is missing
      return [!!note && /没能数出这些规则匹配的文件：这个项目的仓库这会儿正被另一次运行使用/.test(note.textContent), { note: note?.textContent ?? null }];
    },
  },
  rolescap: {
    // R-4 (fix round 4): a rule whose count the core could not finish in an ignored folder says so beside
    // its count, and only such a rule; the count itself is still shown.
    'a rule the core could not count to the end says so': async (h) => {
      await h.wait(() => document.querySelector('.rule-count.capped'));
      const rows = h.all('.rc-row, .gro-row').map((r) => ({ rule: r.querySelector('code')?.textContent ?? '', lines: [...r.querySelectorAll('.rule-count')].map((x) => x.textContent) }));
      const capped = rows.filter((r) => r.lines.includes('被 git 忽略的文件夹太大，没有数完'));
      const seen = { rows, capped: capped.map((r) => r.rule) };
      const ok = capped.length > 0 && capped.length < rows.length && capped.every((r) => r.lines.length === 2 && !r.lines[0].includes('没有数完'));
      return [ok, seen];
    },
  },
  palettelong: {
    // V-2's sweep: a project whose folder is long keeps its name whole in the palette; the folder gives way inside the row.
    'a palette row keeps its name whole and its long hint inside the row': async (h) => {
      const row = await h.wait(() => h.find('.palette .pal-item', 'acme-web', (el) => /wang\.xiaoming/.test(el.textContent)));
      const label = row?.querySelector('.pal-label');
      const hint = row?.querySelector('.pal-hint');
      if (!label || !hint) return [false, { row: !!row, label: !!label, hint: !!hint }];
      const seen = { label: label.textContent, whole: label.scrollWidth <= label.clientWidth, hintCut: hint.scrollWidth > hint.clientWidth, hintInside: h.inside(h.box(hint), h.box(row)) };
      return [seen.whole && seen.hintInside, seen];
    },
  },
  // ----- the choice of a runtime (docs/runtime-spec.md §8.2, §8.3; WR5). Texts in both languages.
  pickerpop: {
    'the picker: ready agents first, then those that need something, then those not installed, each in registry order; the keys start in the filter; pi\'s two auth modes; why Gemini is not ready; 安装 where it is missing; the badge only where some calls run unasked': async (h) => {
      const pop = await h.wait(() => document.querySelector('.agent-pop'));
      if (!pop) return [false, 'no picker'];
      const row = (id) => document.querySelector(`.agent-pop [role="option"][data-runtime="${id}"]`);
      const seen = {
        groups: h.all('.agent-pop [role="group"]').map((g) => [g.querySelector('.rm-label')?.textContent ?? '', [...g.querySelectorAll('[role="option"]')].map((o) => o.dataset.runtime).join()]),
        focus: document.activeElement === document.querySelector('.agent-pop .agent-filter'), current: document.querySelector('.agent-pop [aria-current="true"]')?.dataset.runtime ?? null,
        piModes: [...(row('pi')?.querySelectorAll('.agent-auth [data-mode]') ?? [])].map((b) => `${b.dataset.mode}:${b.getAttribute('aria-pressed')}`).join(),
        gemini: row('gemini')?.querySelector('.agent-why')?.textContent ?? '', installs: h.all('.agent-pop [data-act="install"]').map((b) => b.closest('[role="option"]')?.dataset.runtime).join(),
        badges: h.all('.agent-pop .badge').map((b) => b.closest('[role="option"]')?.dataset.runtime).join(), untested: !!document.querySelector('.agent-pop .rt-pill.info'),
        ocModes: [...(row('opencode')?.querySelectorAll('.agent-auth [data-mode]') ?? [])].map((b) => b.dataset.mode).join(),
      };
      const names = seen.groups.map((g) => g[0]).join('|');
      return [/^(可用\|需要处理\|未安装|Ready\|Needs attention\|Not installed)$/.test(names) && seen.groups.map((g) => g[1]).join('|') === 'claude-code,pi,opencode|gemini|codex,goose'
        && seen.focus && seen.current === 'claude-code' && seen.piModes === 'gateway:true,own_login:false' && /Gemini CLI/.test(seen.gemini) && /登录|signed in/.test(seen.gemini)
        && seen.installs === 'codex,goose' && !/claude-code|pi(,|$)/.test(seen.badges) && /opencode/.test(seen.badges) && !seen.untested && seen.ocModes === 'gateway,own_login', seen];
    },
    'type to filter, then pi on its own sign-in: the popover closes, the chip names pi and says it was chosen for this task; the model chip names the agent\'s own sign-in; the line under the bar says what left it': async (h) => {
      if (!(await h.wait(() => document.querySelector('.agent-pop .agent-filter')))) return [false, 'no picker'];
      h.fill('.agent-pop .agent-filter', 'PI');
      const rows = await h.wait(() => { const r = h.all('.agent-pop [role="option"][data-runtime]').map((o) => o.dataset.runtime); return r.length === 1 ? r : null; });
      document.querySelector('.agent-pop [data-runtime="pi"] .agent-auth [data-mode="own_login"]')?.click();
      const chip = await h.wait(() => !document.querySelector('.agent-pop') && document.querySelector('.capbar .agentchip[data-runtime="pi"]'));
      const seen = {
        rows: (rows ?? []).join(), chip: chip?.textContent ?? null, tip: document.getElementById(chip?.getAttribute('aria-describedby') ?? '')?.textContent ?? '',
        focus: document.activeElement === chip, model: h.all('.capbar .capchip').map((c) => c.textContent).find((x) => /自己的登录|own sign-in/.test(x)) ?? null,
      };
      // the sentence, after the agent's monogram (decorative: its letter is no word of the line)
      seen.note = (await h.wait(() => document.querySelector('.prompt .agent-switch')))?.lastElementChild?.textContent ?? null;
      return [seen.rows === 'pi' && /pi/.test(seen.chip ?? '') && /这个任务选的|Chosen for this task/.test(seen.tip) && seen.focus && !!seen.model && /^pi /.test(seen.note ?? ''), seen];
    },
    'the last row opens the Agents page': async (h) => {
      const manage = await h.wait(() => document.querySelector('.agent-pop .agent-manage'));
      if (!manage) return [false, 'no picker'];
      manage.click();
      const page = await h.wait(() => document.querySelector('.rt-page'));
      return [!!page && !document.querySelector('.agent-pop'), { page: !!page }];
    },
  },
  rolesruntime: {
    'a custom role\'s 「Agent」: inherit and the agents installed, each by its monogram; pi offers its two auth modes; made read-only, the agents that can neither gate, switch off nor contain writes are off, with the reason; a mode it turns on that its agent lacks is said; saved, the role names pi': async (h) => {
      const at = (sel) => document.querySelector(`.pd [data-field="runtime"] ${sel}`);
      if (!(await h.wait(() => at('.agent-field')))) return [false, 'no field'];
      const seen = { chips: h.all('.pd [data-field="runtime"] [role="radio"][data-runtime]:not([data-runtime=""])').map((b) => b.dataset.runtime).join(), inherit: at('[data-runtime=""]')?.getAttribute('aria-checked'), glyphs: h.all('.pd [data-field="runtime"] .rt-glyph').length };
      at('[data-runtime="pi"]').click();
      seen.modes = (await h.wait(() => h.all('.pd [data-field="runtime"] .seg [data-mode]').map((b) => `${b.dataset.mode}:${b.getAttribute('aria-checked')}`).join() || null)) ?? '';
      h.click('.pd .role-limits .seg button', '只读');
      // (the runtime check) OpenCode switches its write and edit tools off for a read-only role (MR.8): only Gemini CLI, which
      // can neither gate, switch off nor contain them, is off
      const gem = await h.wait(() => at('[data-runtime="gemini"][aria-disabled="true"]'));
      seen.off = h.all('.pd [data-field="runtime"] [aria-disabled="true"]').map((b) => b.dataset.runtime).join();
      seen.gemTip = document.getElementById(gem?.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
      document.querySelector('.pd .role-ctl-switch [role="switch"]')?.click();
      seen.lacks = (await h.wait(() => document.querySelector('.pd [data-lacks]')))?.textContent ?? '';
      h.click('.pd-foot .btn.primary');
      seen.saved = !!(await h.wait(() => document.querySelector('.pd-foot .btn.primary')?.disabled && at('[data-runtime="pi"][aria-checked="true"]')));
      return [seen.chips === 'claude-code,pi,opencode,gemini' && seen.inherit === 'true' && seen.glyphs === 4 && seen.modes === 'gateway:true,own_login:false'
        && seen.off === 'gemini' && /Gemini CLI/.test(seen.gemTip) && /只读|read-only/.test(seen.gemTip) && /^pi /.test(seen.lacks) && /快速模式|Fast mode/.test(seen.lacks) && seen.saved, seen];
    },
  },
  stageruntime: {
    'the implement stage\'s 「Agent」: inherit with the agent it gives now, and the agents installed; those that cannot run a stage are off, each with the core\'s reason, the rule said once; pi chosen: the stage\'s chip takes its monogram': async (h) => {
      const at = (sel) => document.querySelector(`.cappanel [data-field="runtime"] ${sel}`);
      if (!(await h.wait(() => at('.agent-field')))) return [false, 'no field'];
      const tip = (id) => document.getElementById(at(`[data-runtime="${id}"]`)?.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
      const seen = {
        label: at('.cp-label')?.textContent ?? '', inherit: at('[data-runtime=""]')?.querySelector('.rt-glyph')?.textContent ?? null,
        off: h.all('.cappanel [data-field="runtime"] [aria-disabled="true"]').map((b) => b.dataset.runtime).join(), ocTip: tip('opencode'), rule: at('.cp-sub')?.textContent ?? '',
      };
      at('[data-runtime="pi"]').click();
      const node = () => h.all('.snode .sn-model').find((b) => b.closest('.snode')?.querySelector('.sn-role')?.dataset.stage === 'implement');
      seen.glyph = (await h.wait(() => (node()?.querySelector('.rt-glyph')?.textContent === 'π' ? 'π' : null))) ?? node()?.querySelector('.rt-glyph')?.textContent ?? null;
      seen.checked = at('[data-runtime="pi"]')?.getAttribute('aria-checked');
      return [/Agent/.test(seen.label) && seen.inherit === 'C' && seen.off === 'opencode,gemini' && /OpenCode/.test(seen.ocTip) && /流水线步骤|Pipeline stages/.test(seen.ocTip) && /流水线步骤|Pipeline stages/.test(seen.rule)
        && seen.glyph === 'π' && seen.checked === 'true', seen];
    },
  },
  lanesruntime: {
    'lane B\'s agent beside its model: 「这一路的 agent」; pi for lane B: B\'s chip takes π, lane A keeps C (one prompt, two agents)': async (h) => {
      const at = (sel) => document.querySelector(`.cappanel [data-field="runtime"] ${sel}`);
      if (!(await h.wait(() => at('.agent-field')))) return [false, 'no field'];
      const seen = { label: at('.cp-label')?.textContent ?? '' };
      at('[data-runtime="pi"]').click();
      const glyphs = () => h.all('.snode.pair .sn-model.lane').map((b) => b.querySelector('.rt-glyph')?.textContent ?? '').join();
      seen.glyphs = (await h.wait(() => (glyphs() === 'C,π' ? glyphs() : null))) ?? glyphs();
      return [/这一路的 agent|This lane's agent/.test(seen.label) && /B/.test(seen.label) && seen.glyphs === 'C,π', seen];
    },
  },
  busyqueued: {
    'a message typed during the turn of Claude Code reads 排队中 under it while the turn goes on': async (h) => {
      const tag = await h.wait(() => document.querySelector('.msg-user .msg-busy'));
      const seen = { busy: tag?.dataset.busy ?? null, text: tag?.textContent ?? null, under: tag?.previousElementSibling?.classList.contains('bubble') ?? false, all: h.all('.msg-user .msg-busy').length };
      return [seen.busy === 'queued' && /排队中|Queued/.test(seen.text ?? '') && seen.under && seen.all === 1, seen];
    },
  },
  busytask: {
    'the header names the task\'s agent by its monogram, in the aurora while the task works, and says where the choice came from': async (h) => {
      const item = await h.wait(() => document.querySelector('.task-head .th-agent[data-runtime="claude-code"]'));
      const seen = { ring: !!item?.querySelector('.rt-acting .rt-glyph'), name: item?.textContent ?? null, tip: document.getElementById(item?.getAttribute('aria-describedby') ?? '')?.textContent ?? '' };
      return [seen.ring && /Claude Agent/.test(seen.name ?? '') && /第一个可用的 agent|The first agent that is ready/.test(seen.tip), seen];
    },
  },
  busysteered: {
    'a message typed during the turn of pi reads 已插话: pi takes it into the turn': async (h) => {
      const tag = await h.wait(() => document.querySelector('.msg-user .msg-busy'));
      const seen = { busy: tag?.dataset.busy ?? null, text: tag?.textContent ?? null };
      return [seen.busy === 'steered' && /已插话|Sent mid-turn/.test(seen.text ?? ''), seen];
    },
  },
  projectruntime: {
    'a project names its default agent: inherit (the app default) first, then the agents installed; pi chosen, the core keeps it (the card reads it back), then pi on its own sign-in, then inherit again': async (h) => {
      const at = (sel) => document.querySelector(`.ov-side [data-field="runtime"] ${sel}`);
      if (!(await h.wait(() => at('.agent-field')))) return [false, 'no card'];
      const seen = { chips: h.all('.ov-side [data-field="runtime"] [role="radio"][data-runtime]').map((b) => b.dataset.runtime).join(), inherit: at('[data-runtime=""]')?.getAttribute('aria-checked') };
      at('[data-runtime="pi"]').click();
      seen.pi = !!(await h.wait(() => at('[data-runtime="pi"][aria-checked="true"]')));
      at('.seg [data-mode="own_login"]')?.click();
      seen.own = !!(await h.wait(() => at('.seg [data-mode="own_login"][aria-checked="true"]')));
      at('[data-runtime=""]').click();
      seen.back = !!(await h.wait(() => at('[data-runtime=""][aria-checked="true"]') && !at('.seg')));
      return [seen.chips === ',claude-code,pi,opencode,gemini' && seen.inherit === 'true' && seen.pi && seen.own && seen.back, seen];
    },
  },
  stagefailrt: {
    'a stage that did not start says the core\'s reason from the catalog, its agent by name: no code is shown': async (h) => {
      const sub = await h.wait(() => document.querySelector('.needs .nd-sub'));
      const seen = { sub: sub?.textContent ?? null, now: h.text('.run-now'), code: document.body.textContent.includes('runtime.chosen_not_ready') };
      return [/选定的 pi 还不能用|The chosen agent, pi, is not ready/.test(seen.sub ?? '') && /选定的 pi|The chosen agent, pi/.test(seen.now) && !seen.code, seen];
    },
  },
  ownlogin: {
    'pi on its own plan: its own models in the panel (another one picked, the chip says it), the dollar limit greyed with the plan\'s reason and the turn limit live, no app key in the preview; the task starts on pi\'s own sign-in, its model named as the panel names it': async (h) => {
      const radios = await h.wait(() => (h.all('.cappanel .own-models button[data-model]').length === 3 ? h.all('.cappanel .own-models button[data-model]') : null));
      if (!radios) return [false, 'no own models'];
      const chip = () => h.all('.capbar .capchip').map((c) => c.textContent).find((x) => /自己的登录|own sign-in/.test(x)) ?? null;
      const seen = {
        models: radios.map((r) => `${r.dataset.model}:${r.getAttribute('aria-pressed')}`).join(), services: !!document.querySelector('.cappanel .provpick'),
        why: h.text('.cappanel .rt-limit-why'), box: h.all('.cappanel .cp-row input').map((i) => `${i.disabled}:${i.getAttribute('aria-describedby') ? 'described' : ''}`).slice(0, 2).join(),
        refused: !!document.querySelector('.prompt .agent-cov .attn-text'), chip: chip(),
        spend: h.text('.preview .pv-spend'), key: h.all('.preview .cap.block').some((c) => /API key/.test(c.textContent)), own: h.all('.preview .cap.ok').some((c) => /使用 agent 自己的登录|Using the agent's own sign-in/.test(c.textContent)),
      };
      radios[2].click();
      seen.picked = await h.wait(() => (/Claude Haiku 5\.5/.test(chip() ?? '') ? chip() : null));
      h.fill('.prompt textarea', '把注册页的邮箱校验也补上');
      await h.sleep(250);
      document.querySelector('.prompt .send').click();
      const head = await h.wait(() => document.querySelector('.task-head .th-own'));
      // the task view names an own model by the agents' list, which it reads once (until then, as the core sent it)
      const named = await h.wait(() => (/Claude Haiku 5\.5/.test(h.text('.task-head .th-meta') ?? '') ? h.text('.task-head .th-meta') : null));
      seen.task = { own: head?.textContent ?? null, basis: document.querySelector('.task-head .spendmeter')?.dataset.basis ?? null, model: named ?? h.text('.task-head .th-meta') };
      return [seen.models === 'anthropic/claude-opus-5-5:true,anthropic/claude-sonnet-5-5:false,anthropic/claude-haiku-5-5:false' && !seen.services && /pi 用套餐登录|pi uses a plan sign-in/.test(seen.why) && seen.box === 'true:described,false:' && !seen.refused
        && /Claude Opus 5\.5/.test(seen.chip ?? '') && !!seen.picked && /pi 用套餐登录|pi uses a plan sign-in/.test(seen.spend) && !seen.key && seen.own
        && /自己的登录|own sign-in/.test(seen.task.own ?? '') && seen.task.basis === 'plan' && /Claude Haiku 5\.5/.test(seen.task.model) && !/anthropic\/claude-haiku/.test(seen.task.model), seen];
    },
  },
  meteragent: {
    'a task on pi\'s own sign-in: the header says so; the meter is pi\'s own dollars over the limit, its estimate said beside them; the tooltip names pi\'s report and its own total, never Claude Code': async (h) => {
      const meter = await h.wait(() => document.querySelector('.task-head .spendmeter[data-basis="usd"]'));
      if (!meter) return [false, 'no meter'];
      // the script's last meter: $1.66 of the task's $2
      await h.wait(() => /1\.66/.test(meter.textContent));
      const tip = [...(document.getElementById(meter.getAttribute('aria-describedby') ?? '')?.querySelectorAll('.ctl-tip-line') ?? [])].map((l) => l.textContent);
      const seen = { own: h.text('.task-head .th-own'), figure: h.text('.task-head .spendmeter-text'), tag: h.text('.task-head .spendmeter-tag'), tip, label: meter.getAttribute('aria-label') };
      return [/使用 agent 自己的登录|Using the agent's own sign-in/.test(seen.own) && /\$1\.66\s*\/\s*\$2(?![.\d])/.test(seen.figure) && /^(估算|Estimate)$/.test(seen.tag) && /估算|Estimate/.test(seen.label ?? '')
        && /按 pi 报告的用量和花费计算|From the usage and cost pi reports/.test(tip[0] ?? '') && tip.some((l) => /对照：\$1\.76|Cross-check: \$1\.76/.test(l))
        && tip.some((l) => /本应用在当前回答结束时停止任务|the app stops the task/.test(l)) && !tip.some((l) => /Claude Code|SDK/.test(l)), seen];
    },
  },
  meterplan: {
    'a task on a plan sign-in: tokens and 套餐用量, no dollars; the line is the fullest window\'s, amber past 80%; the tooltip lists the windows fullest first, each with the time it resets in the language shown': async (h) => {
      const meter = await h.wait(() => document.querySelector('.task-head .spendmeter[data-basis="plan"]'));
      if (!meter) return [false, 'no plan meter'];
      await h.wait(() => meter.classList.contains('near'));
      const tip = [...(document.getElementById(meter.getAttribute('aria-describedby') ?? '')?.querySelectorAll('.ctl-tip-line') ?? [])].map((l) => l.textContent);
      const windows = tip.filter((l) => /^(five_hour|seven_day)/.test(l));
      const seen = { figure: h.text('.task-head .spendmeter-text'), tag: h.text('.task-head .spendmeter-tag'), near: meter.classList.contains('near'), width: meter.querySelector('.spendmeter-line i')?.style.width ?? null, tip, windows };
      // a time of day: 18:00 in Chinese, 6:00 PM in English; a later day by its weekday or date before it
      const time = /(\d{1,2}:\d{2}(\s?[AP]M)?)/;
      return [/token/.test(seen.figure) && !/\$/.test(seen.figure) && /^(套餐用量|Plan usage)$/.test(seen.tag) && seen.near && seen.width === '84%'
        && windows.length === 2 && /^five_hour(：已用 84%|: 84% used)/.test(windows[0]) && /^seven_day(：已用 18%|: 18% used)/.test(windows[1]) && windows.every((w) => time.test(w))
        && !tip.some((l) => /\$|Claude Code/.test(l)), seen];
    },
  },
  pausedown: {
    'the hold on pi\'s own sign-in: under the hold\'s note, in the same place, the core\'s word that pi may still answer once; never a code': async (h) => {
      const held = await h.wait(() => h.all('.convo .note.ctl-core').find((x) => /已打断|Interrupted/.test(x.textContent)));
      if (!held) return [false, 'no hold note'];
      const notes = await h.wait(() => (h.all('.convo .note.ctl-core').length >= 2 ? h.all('.convo .note.ctl-core') : null));
      const at = notes ? notes.indexOf(held) : -1;
      const next = notes?.[at + 1] ?? null;
      const seen = {
        held: held.textContent, next: next?.textContent ?? null, adjacent: !!next && held.closest('.ctl-corewrap')?.nextElementSibling === next.closest('.ctl-corewrap'),
        code: document.body.textContent.includes('paused_own_login'), own: h.text('.task-head .th-own'), count: notes?.filter((n) => /自己的登录|own sign-in/.test(n.textContent)).length ?? 0,
      };
      return [/后台任务结束时它仍可能回答一次|may still make it answer once/.test(seen.next ?? '') && seen.adjacent && seen.count === 1 && !seen.code && /自己的登录|own sign-in/.test(seen.own), seen];
    },
  },
};

/** How long a behaviour check waits for what it expects before it reads what is there (ms), and how
 *  often it looks. */
export const BEHAVIOUR_WAIT_MS = 6000;
export const BEHAVIOUR_POLL_MS = 100;

/** In the page: what a behaviour check is given. click(sel, text, also): the first element matching
 *  sel whose text holds `text` (and for which `also` holds), clicked; key(k): a key pressed on the
 *  window; wait(fn, ms): fn's first truthy value, or its last one after ms. */
const HELPERS = String.raw`(() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const all = (sel) => [...document.querySelectorAll(sel)];
  const find = (sel, text, also) => all(sel).find((el) => (text == null || el.textContent.includes(text)) && (!also || also(el)));
  const click = (sel, text, also) => { const el = find(sel, text, also); if (!el) throw new Error('nothing to click: ' + sel + (text ? ' "' + text + '"' : '')); el.click(); return el; };
  const text = (sel) => (document.querySelector(sel)?.textContent ?? '').trim();
  const wait = async (fn, ms = ${BEHAVIOUR_WAIT_MS}) => { for (let t = 0; t < ms; t += ${BEHAVIOUR_POLL_MS}) { const v = fn(); if (v) return v; await sleep(${BEHAVIOUR_POLL_MS}); } return fn(); };
  const box = (el) => el.getBoundingClientRect();
  const meet = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const inside = (a, b) => a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  const key = (k) => { const e = { key: k, bubbles: true, cancelable: true }; (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', e)); };
  // types into a React-controlled field: the native value setter, then the input event React listens to
  const fill = (sel, value) => { const el = document.querySelector(sel); if (!el) throw new Error('nothing to fill: ' + sel); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); return el; };
  // the lines an element's text takes: its pieces' middles, a new line where two are more than 6 px apart
  const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el); const mids = [...r.getClientRects()].filter((q) => q.width > 0).map((q) => (q.top + q.bottom) / 2).sort((a, b) => a - b); return mids.filter((m, i) => i === 0 || m - mids[i - 1] > 6).length; };
  return { sleep, all, find, click, text, wait, box, meet, inside, key, lines, fill };
})()`;

/** Runs one behaviour check in the page: [passed, what it saw], a thrown error a failure. */
const runCheck = (fn) => `(${fn})(${HELPERS}).then((r) => ({ ok: !!r[0], seen: r[1] ?? null }), (e) => ({ ok: false, seen: 'threw: ' + String(e && e.message || e) }))`;
const mustSee = (sels) => `(() => { const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight; return ${JSON.stringify(sels)}.map((sel) => { const el = document.querySelector(sel); if (!el) return { sel, why: 'not there' }; const r = el.getBoundingClientRect(); return r.width > 0 && r.top >= -1 && r.left >= -1 && r.bottom <= vh + 1 && r.right <= vw + 1 ? null : { sel, why: 'outside the window', rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] }; }).filter(Boolean); })()`;

/** In the page: has the app drawn its shell? */
const DRAWN = `(() => { const a = document.querySelector('.app'); return !!a && a.getBoundingClientRect().height > 100 && a.querySelectorAll('*').length > 30; })()`;

/** Removes what is ours and not part of the report: the browser profile and the dev server's cache.
 *  The browser can hold its profile for a moment after it closes; a folder that will not go is
 *  named and left, and never costs the report. */
async function tidy(out) {
  for (const d of ['browser-profile', 'vite-cache']) {
    const dir = path.join(out, d);
    for (let i = 0; i < 8; i++) {
      try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch (e) { if (i === 7) console.error(`left behind: ${dir} (${e.code ?? e.message})`); else await sleep(700); }
    }
  }
}

const expected = (f) => EXPECTED.find((e) => e.kind === f.kind && (!e.el || e.el.test(f.el) || e.el.test(f.in)));


/** Known-bad and known-good markup for the check itself. Each bad case must yield its kind; the good page none. */
const FIXTURE_CSS = '*{box-sizing:border-box} body{margin:20px;font:13px sans-serif} .row{display:flex;gap:10px;width:600px} .f{display:grid;gap:5px;width:130px} .box{width:200px;border:1px solid #999}';
const FIXTURES = [
  // the defect this check was written for: a control wider than its field, lying over the next one
  { name: 'input wider than its field', want: ['spill', 'overlap'], html: '<div class="row"><label class="f">Limit<input type="number" value="2"></label><label class="f">Steps<input type="number" value="40"></label></div>' },
  { name: 'two labels on top of each other', want: ['overlap'], html: '<div style="position:relative;height:30px"><span style="display:inline-block;width:120px">First label</span><span style="display:inline-block;margin-left:-0px;position:relative;left:-90px">Second label</span></div>' },
  { name: 'text cut without an ellipsis', want: ['cut'], html: '<div class="box" style="overflow:hidden;white-space:nowrap"><span>A long line of text that cannot fit into two hundred pixels of width</span></div>' },
  { name: 'popover outside the window', want: ['offscreen'], html: '<div style="position:fixed;right:-80px;top:40px;width:200px"><button style="width:100%">Save</button></div>' },
  { name: 'page scrolls sideways', want: ['hscroll'], html: '<div style="width:3000px;height:10px"></div>' },
  { name: 'tiny text', want: ['small'], html: '<p style="font-size:9px">fine print</p>' },
  { name: 'button label shortened', want: ['truncated'], html: '<button style="width:60px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">A very long button label</button>' },
  { name: 'a column left with no width', want: ['squeezed'], html: '<div style="display:grid;grid-template-columns:200px 14px 200px;gap:8px;width:430px"><span>Id</span><span>命令</span><span>Timeout</span><input value="a"><input value="pnpm install --frozen-lockfile" style="width:100%;min-width:0;padding:0"><input value="900"></div>' },
  { name: 'a sound form', want: [], html: '<div class="row" style="flex-wrap:wrap"><label class="f" style="grid-template-columns:minmax(0,1fr)">Limit<input type="number" value="2" style="width:0;min-width:100%"></label><label class="f" style="grid-template-columns:minmax(0,1fr)">Steps<input type="number" value="40" style="width:0;min-width:100%"></label><div style="position:relative"><span>Name</span><span style="position:absolute;top:-6px;right:-10px">3</span></div><div class="box" style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis">A long line of text that cannot fit into two hundred pixels of width</div></div>' },
];

async function selftest(out) {
  const browser = await launch(out);
  let failed = 0;
  try {
    const p = await browser.page(1280, 720, 'data:text/html;charset=utf-8,');
    for (const fx of FIXTURES) {
      await p.gotoUrl('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><meta charset="utf-8"><style>' + FIXTURE_CSS + '</style>' + fx.html));
      const r = await p.audit();
      if (r.doc[0] > r.doc[1] + 1) r.findings.push({ kind: 'hscroll' });
      const kinds = new Set(r.findings.map((f) => f.kind));
      const missing = fx.want.filter((k) => !kinds.has(k));
      const extra = fx.want.length ? [] : [...kinds];
      const ok = !missing.length && !extra.length;
      if (!ok) failed++;
      console.log((ok ? 'ok   ' : 'FAIL ') + fx.name + (missing.length ? '  not reported: ' + missing.join(', ') : '') + (extra.length ? '  reported on a sound page: ' + extra.join(', ') + ' ' + JSON.stringify(r.findings.map((f) => f.key)) : ''));
    }
    // The behaviour runner: a check that fails, throws or passes is read as such.
    await p.gotoUrl('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><button>Save</button>'));
    const runs = [
      ['a failing behaviour check is reported', async () => [false, 'no'], false],
      ['a behaviour check that throws is reported', async (h) => { h.click('.missing'); return [true, null]; }, false],
      ['a passing behaviour check passes', async (h) => [h.all('button').length === 1 && h.text('button') === 'Save', null], true],
    ];
    for (const [what, fn, want] of runs) {
      const r = await p.eval(runCheck(fn));
      if (r.ok !== want) failed++;
      console.log((r.ok === want ? 'ok   ' : 'FAIL ') + what + (r.ok === want ? '' : `  got ${JSON.stringify(r)}`));
    }
    await p.close();
  } finally {
    await browser.close();
    await tidy(out);
  }
  console.log(failed ? failed + ' fixture(s) failed' : 'the check reports every known-bad fixture and passes the sound one');
  process.exitCode = failed ? 1 : 0;
}

async function main() {
  const o = args();
  const out = o.out ? path.resolve(o.out) : fs.mkdtempSync(path.join(os.tmpdir(), 'ade-ui-layout-'));
  fs.mkdirSync(out, { recursive: true });
  if (o.selftest) return selftest(out);
  // A name that starts with "?" is a query of its own (`--views "?at=1500&gallery=controls"`): a page can be
  // checked before it has a row in VIEWS. Its commas must be written %2C.
  const names = o.views === 'all' ? Object.keys(VIEWS) : o.views.split(',');
  const queryOf = (n) => (n.startsWith('?') ? n.slice(1) : VIEWS[n]);
  for (const n of names) if (queryOf(n) == null) throw new Error(`unknown view ${n}`);
  const sizes = o.sizes.split(',').map((s) => s.split('x').map(Number));

  const server = o.base ? { base: o.base.endsWith('/') ? o.base : `${o.base}/`, stop() {} } : await startVite(out);
  let browser = await launch(out);
  const unique = new Map();   // finding key -> { finding, where: [view@size ...], shot }
  const errors = new Map();
  const explored = new Set();
  let states = 0, clicks = 0, behaviours = 0, expectedErrors = 0;
  const q = (query) => (o.query ? `${query}&${o.query}` : query);

  const record = async (p, tag, report, baseKeys) => {
    states++;
    if (report.doc[0] > report.doc[1] + 1) report.findings.push({ kind: 'hscroll', key: 'hscroll document', el: 'html', in: '', text: '', rect: [0, 0, report.vw, report.vh], by: report.doc[0] - report.doc[1] });
    for (const f of report.findings) {
      if (baseKeys && baseKeys.has(f.key)) continue;
      let u = unique.get(f.key);
      if (!u) {
        u = { ...f, where: [], shot: null, expected: expected(f)?.why ?? null };
        unique.set(f.key, u);
        if (!u.expected) {
          // a picture of the place, with room around it
          const [l, t, r, b] = f.rect;
          const x = Math.max(0, Math.min(l, f.otherRect?.[0] ?? l, f.parentRect?.[0] ?? l) - 40), y = Math.max(0, Math.min(t, f.otherRect?.[1] ?? t) - 40);
          const x2 = Math.min(report.vw, Math.max(r, f.otherRect?.[2] ?? r, f.parentRect?.[2] ?? r) + 40), y2 = Math.min(report.vh, Math.max(b, f.otherRect?.[3] ?? b) + 40);
          if (x2 - x > 4 && y2 - y > 4) { u.shot = path.join(out, `finding-${String(unique.size).padStart(3, '0')}-${f.kind}.png`); try { await p.shot(u.shot, { x, y, width: x2 - x, height: y2 - y }); } catch { u.shot = null; } }
        }
      }
      if (u.where.length < 6) u.where.push(tag);
      u.count = (u.count ?? 0) + 1;
    }
  };

  const noteError = (text, tag) => { const u = errors.get(text) ?? { text, where: [] }; if (u.where.length < 4) u.where.push(tag); errors.set(text, u); };

  /** Checks one view on page p. Throws when the browser stops answering. */
  const checkView = async (p, name, tag) => {
    const before = p.errors.length;
    if (!(await p.goto(q(queryOf(name))))) {
      noteError('the view did not draw (blank page)', tag);
      for (const e of p.errors.slice(before)) noteError(e, tag);   // what stopped it, when the page said
      process.stdout.write(`${tag}: BLANK\n`);
      return;
    }
    const base = await p.audit();
    for (const m of MUST_SEE[name] ? await p.eval(mustSee(MUST_SEE[name])) : []) {
      base.findings.push({ kind: 'out-of-sight', key: `out-of-sight ${name} ${m.sel}`, el: m.sel, in: `view ${name}`, text: m.why, rect: m.rect ?? [0, 0, base.vw, base.vh] });
    }
    await record(p, tag, base);
    if (o.shots) await p.shot(path.join(out, `view-${tag.replace('@', '-').replace(/[^\w.-]+/g, '_')}.png`));   // a raw query has characters a file name cannot
    if (o.crawl) {
      const baseKeys = new Set(base.findings.map((f) => f.key));
      const route0 = await p.eval(ROUTE);
      const first = (await p.eval(CLICKABLES)).filter((c) => !explored.has(c.key));
      const firstKeys = new Set((await p.eval(CLICKABLES)).map((c) => c.key));
      for (const c of first) {
        if (explored.has(c.key)) continue;
        explored.add(c.key);
        await p.eval(CLICKABLES);   // tag afresh: the page may have re-rendered
        if (!(await p.eval(clickByKey(c.key)))) { await p.goto(q(queryOf(name))); await p.eval(CLICKABLES); if (!(await p.eval(clickByKey(c.key)))) continue; }
        clicks++;
        await sleep(420);
        await record(p, `${tag} > "${c.text || c.el}"`, await p.audit(), baseKeys);
        // one level deeper: what this click revealed
        const deeper = (await p.eval(CLICKABLES)).filter((d) => !explored.has(d.key) && !firstKeys.has(d.key)).slice(0, 12);
        for (const d of deeper) {
          explored.add(d.key);
          await p.eval(CLICKABLES);
          if (!(await p.eval(clickByKey(d.key)))) continue;
          clicks++;
          await sleep(420);
          await record(p, `${tag} > "${c.text || c.el}" > "${d.text || d.el}"`, await p.audit(), baseKeys);
          if ((await p.eval(ROUTE)) !== route0) break;
        }
        await p.escape(); await sleep(140);
        if ((await p.eval(ROUTE)) !== route0) await p.goto(q(queryOf(name)));
      }
    }
    // What the view must do when used: each check on the view as it opens.
    let failedChecks = 0;
    for (const [what, fn] of Object.entries(BEHAVIOUR[name] ?? {})) {
      await p.goto(q(queryOf(name)));
      const r = await p.eval(runCheck(fn));
      behaviours++;
      if (r.ok) continue;
      failedChecks++;
      await record(p, `${tag} > ${what}`, { doc: [0, 0], vw: base.vw, vh: base.vh, findings: [{ kind: 'behaviour', key: `behaviour ${name}: ${what}`, el: what, in: `view ${name}`, text: JSON.stringify(r.seen).slice(0, 500), rect: [0, 0, base.vw, base.vh] }] });
    }
    for (const e of p.errors.slice(before)) {
      if (EXPECTED_ERRORS.some((x) => x.view === name && x.text.test(e))) expectedErrors++;
      else noteError(e, tag);
    }
    process.stdout.write(`${tag}: ${base.findings.length} raw${BEHAVIOUR[name] ? `, behaviour ${Object.keys(BEHAVIOUR[name]).length - failedChecks}/${Object.keys(BEHAVIOUR[name]).length}` : ''}\n`);
  };

  try {
    for (const [w, h] of sizes) {
      let p = await browser.page(w, h, server.base);
      for (const name of names) {
        const tag = `${name}@${w}x${h}`;
        try { await checkView(p, name, tag); }
        catch (e) {
          // The view could not be checked (the browser stopped answering: a machine out of memory does
          // that). It is reported, and the run goes on with a fresh page, or a fresh browser.
          noteError(`the view could not be checked: ${String(e.message ?? e).split('\n')[0]}`, tag);
          process.stdout.write(`${tag}: FAILED\n`);
          await p.close().catch(() => {});
          try { p = await browser.page(w, h, server.base); }
          catch { await browser.close().catch(() => {}); browser = await launch(out); p = await browser.page(w, h, server.base); }
        }
      }
      await p.close().catch(() => {});
    }
  } finally {
    await browser.close().catch(() => {});
    server.stop();
    await tidy(out);
  }

  const all = [...unique.values()];
  const bad = all.filter((f) => !f.expected && (o.strict || !INFO.has(f.kind)));
  const info = all.filter((f) => !f.expected && INFO.has(f.kind) && !o.strict);
  const byKind = (list) => Object.entries(list.reduce((m, f) => ({ ...m, [f.kind]: (m[f.kind] ?? 0) + 1 }), {})).map(([k, n]) => `${k} ${n}`).join(', ') || 'none';
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ sizes: o.sizes, views: names, states, clicks, behaviours, expectedErrors, findings: all, errors: [...errors.values()] }, null, 1));
  const line = (f) => `  [${f.kind}] ${f.el}${f.text ? ` "${f.text}"` : ''}${f.by != null ? ` by ${Array.isArray(f.by) ? f.by.join('x') : f.by}px` : ''}${f.px ? ` ${f.px}px` : ''}\n      in ${f.in}${f.parent ? `  (parent ${f.parent})` : ''}${f.other ? `\n      with ${f.other}${f.otherText ? ` "${f.otherText}"` : ''}` : ''}\n      seen ${f.count}x, first at ${f.where.slice(0, 3).join(' ; ')}${f.shot ? `\n      picture ${f.shot}` : ''}`;
  console.log(`\n${states} states checked (${names.length} views x ${sizes.length} sizes${o.crawl ? `, ${clicks} clicks` : ''}), ${behaviours} behaviour checks run.`);
  console.log(`Findings: ${byKind(bad)}. Information: ${byKind(info)}. Expected by design: ${all.filter((f) => f.expected).length}. Page errors: ${errors.size}${expectedErrors ? ` (and ${expectedErrors} a view caused on purpose)` : ''}.`);
  if (bad.length) console.log(`\nFINDINGS\n${bad.map(line).join('\n')}`);
  if (info.length) console.log(`\nINFORMATION\n${info.map(line).join('\n')}`);
  if (errors.size) console.log(`\nPAGE ERRORS\n${[...errors.values()].map((e) => `  ${e.text}\n      at ${e.where.join(' ; ')}`).join('\n')}`);
  console.log(`\nReport: ${path.join(out, 'report.json')}`);
  process.exitCode = bad.length || errors.size ? 1 : 0;
}

// Run as a program; tests/ui-keys.mjs imports the dev server and the browser from here instead.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.stack ?? String(e)); process.exitCode = 2; });

export { launch, startVite };
