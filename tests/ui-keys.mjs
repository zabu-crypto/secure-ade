#!/usr/bin/env node
// Keyboard-only checks of the task controls (docs/controls-spec.md §10 M5.5): every surface is driven by
// key presses alone, real ones through the browser's input, in each language; the page is only read. One check
// uses the mouse, as real (QA F7: a tooltip after a mouse pick).
// The UI under test is the mock (src/dev/mock.ts), opened by its hooks in the address.
//
//   node tests/ui-keys.mjs [--base <url>] [--langs zh-CN,en] [--size 1280x720] [--out <dir>]
//
// --base: a dev server that runs already (default: one of our own, as tests/ui-layout.mjs starts it).
// Prints PASS or FAIL per check and "N/M passed"; exit 1 when any check fails.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, startVite } from './ui-layout.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** How long a check waits for what a key press makes happen (a control applies after 400 ms in the mock). */
const SETTLE_MS = 900;
/** The most Tab presses a check spends to reach a control from where the focus is. */
const MAX_TABS = 180;

function args() {
  const a = process.argv.slice(2);
  const o = { base: '', langs: 'zh-CN,en', size: '1280x720', out: '' };
  for (let i = 0; i < a.length; i++) {
    const k = a[i].replace(/^--/, '');
    if (!(k in o)) throw new Error(`unknown option ${a[i]}`);
    o[k] = a[++i] ?? '';
  }
  return o;
}

/** In the page: does the focus sit on (or in) what `sel` names? */
const focusIs = (sel) => `(() => { const a = document.activeElement; return !!a && a !== document.body && !!a.closest(${JSON.stringify(sel)}); })()`;
/** In the page: what has the focus, briefly, for the report. */
const FOCUS = `(() => { const a = document.activeElement; if (!a || a === document.body) return 'body'; return [a.tagName.toLowerCase(), a.className, a.dataset.stop ?? '', a.getAttribute('role') ?? '', (a.getAttribute('aria-label') ?? a.textContent ?? '').trim().slice(0, 30)].join('|'); })()`;
const exists = (sel) => `!!document.querySelector(${JSON.stringify(sel)})`;
const textOf = (sel) => `(document.querySelector(${JSON.stringify(sel)})?.textContent ?? '').trim()`;

/** The checks: a view of the mock, then key presses, each followed by what must hold. */
function scenarios() {
  const tabTo = async (p, sel) => {
    for (let i = 0; i < MAX_TABS; i++) {
      if (await p.eval(focusIs(sel))) return true;
      await p.press('Tab');
      await sleep(30);
    }
    return p.eval(focusIs(sel));
  };
  const until = async (p, expr, ms = SETTLE_MS * 3) => { for (let t = 0; t < ms; t += 100) { if (await p.eval(expr)) return true; await sleep(100); } return p.eval(expr); };
  return [
    {
      view: 'at=2500&quick=1&sel=0',
      name: 'the dock, keys only: effort, fast mode, ultracode, model; Esc on a control backs out, Esc in the empty box interrupts',
      run: async (p) => {
        const seen = {};
        seen.box = await tabTo(p, '.composer textarea');
        await p.press('Tab');
        seen.effortNext = await p.eval(focusIs('.dock .dockbtn.effort'));
        // Enter opens on the level the record holds (High), ← moves, Enter picks; the focus comes back to the control
        await p.press('Enter'); await sleep(150);
        seen.onRecord = await p.eval(`document.activeElement?.dataset.stop === 'high'`);
        await p.press('ArrowLeft'); await sleep(60);
        seen.moved = await p.eval(`document.activeElement?.dataset.stop === 'medium'`);
        await p.press('Enter'); await sleep(150);
        seen.closed = !(await p.eval(exists('.ctl-pop.effort'))) && (await p.eval(focusIs('.dock .dockbtn.effort')));
        seen.applied = await until(p, `/中|Medium/.test(${textOf('.dock .dockbtn.effort .dock-label')}) && !document.querySelector('.dock .dockbtn.busy')`);
        // Esc on a control is someone backing out: no interrupt
        await p.press('Escape'); await sleep(300);
        seen.escOnControl = !(await p.eval(exists('.turn.ctl-cut')));
        // Space switches fast mode
        await p.press('Tab'); await sleep(60);
        seen.fastFocus = await p.eval(focusIs('.dock .dockbtn.fast'));
        await p.press('Space');
        seen.fastOn = await until(p, `document.querySelector('.dock .dockbtn.fast')?.getAttribute('aria-checked') === 'true' && !document.querySelector('.dock .dockbtn.busy')`);
        // Enter opens ultracode on its switch; Esc closes it and the focus comes back
        await p.press('Tab'); await sleep(60);
        await p.press('Enter'); await sleep(150);
        seen.ultraSwitch = await p.eval(focusIs('.ctl-pop.ultra [role="switch"]'));
        await p.press('Escape'); await sleep(150);
        seen.ultraBack = !(await p.eval(exists('.ctl-pop.ultra'))) && (await p.eval(focusIs('.dock .dockbtn.ultra')));
        // the model: the list opens on the current one, ↓ Enter switches; the note names models by their names (C-1)
        await p.press('Tab'); await sleep(60);
        await p.press('Enter'); await sleep(150);
        seen.onModel = await p.eval(`document.activeElement?.getAttribute('aria-selected') === 'true'`);
        await p.press('ArrowDown'); await sleep(60);
        await p.press('Enter');
        seen.switched = await until(p, `/Fable 5\\.2/.test(${textOf('.dock .dockbtn.model')}) && !document.querySelector('.dock .dockbtn.busy')`);
        seen.noteNames = await until(p, `[...document.querySelectorAll('.note.ctl-note')].some((x) => /Opus 5\\.5.*Fable 5\\.2/.test(x.textContent) && !/claude-/.test(x.textContent))`);
        // back to the message box; Esc there, empty, interrupts, and the task holds
        for (let i = 0; i < 4; i++) { await p.press('Tab', 8); await sleep(40); }
        seen.backInBox = await p.eval(focusIs('.composer textarea'));
        await p.press('Escape');
        seen.interrupted = await until(p, exists('.turn.ctl-cut'));
        seen.held = await until(p, `document.querySelector('.state-tag.attn') !== null && !document.querySelector('.dock .dockbtn.stop')`);
        const ok = Object.values(seen).every(Boolean);
        return [ok, seen];
      },
    },
    {
      view: 'at=2500&quick=1&sel=0&q=1',
      name: 'the question card, keys only: a digit picks, Tab goes to the next question, Space toggles, Ctrl+Enter answers',
      run: async (p) => {
        const seen = {};
        seen.inCard = await tabTo(p, '.qcard [data-q="0"] [data-row]');
        await p.press('2'); await sleep(80);
        seen.picked = await p.eval(`document.querySelectorAll('.qcard [data-q="0"] .q-opt')[1]?.getAttribute('aria-checked') === 'true'`);
        await p.press('Tab'); await sleep(60);
        seen.nextQuestion = await p.eval(focusIs('.qcard [data-q="1"] [data-row]'));
        await p.press('Space'); await sleep(80);
        seen.toggled = await p.eval(`document.querySelector('.qcard [data-q="1"] .q-opt')?.getAttribute('aria-checked') === 'true'`);
        await p.press('Enter', 2);
        seen.answered = await until(p, exists('.step .q-outcome.answered'));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      view: 'at=2500&quick=1&sel=0&q=1',
      name: 'the question card, keys only: 「不回答」 declines',
      run: async (p) => {
        const seen = { deny: await tabTo(p, '.qcard .q-foot .btn.deny') };
        await p.press('Enter');
        seen.declined = await until(p, exists('.step .q-outcome.declined'));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      view: 'at=2500&quick=1&sel=0&wf=1',
      name: 'the workflow card, keys only: 「本任务内都允许」, then the dock takes it back',
      run: async (p) => {
        const seen = { always: await tabTo(p, '.task .wfcard .wf-always') };
        await p.press('Enter');
        seen.gone = await until(p, '!document.querySelector(".task .wfcard")');
        seen.ultra = await tabTo(p, '.dock .dockbtn.ultra');
        await p.press('Enter'); await sleep(150);
        seen.offered = await until(p, exists('.ctl-pop.ultra .pop-line'));
        await p.press('Tab'); await sleep(60);
        seen.revokeFocus = await p.eval(focusIs('.ctl-pop.ultra .pop-line .btn'));
        await p.press('Enter');
        seen.revoked = await until(p, `!document.querySelector('.ctl-pop.ultra .pop-line')`);
        seen.focusKept = await p.eval(focusIs('.ctl-pop.ultra [role="switch"]'));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      view: 'at=2500&quick=1&sel=0&wfask=1',
      name: 'a workflow agent\'s call, keys only: allowed from its block',
      run: async (p) => {
        const seen = { allow: await tabTo(p, '.agent-block .inline-approval .btn.allow') };
        await p.press('Enter');
        seen.decided = await until(p, '!document.querySelector(".agent-block .inline-approval")');
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      view: 'at=1500',
      name: 'the composer, keys only: the effort chip opens the rail, a digit picks a level, the thinking row is not offered for a model with one choice',
      run: async (p) => {
        const seen = { chip: await tabTo(p, '.capbar .effortchip') };
        await p.press('Enter'); await sleep(150);
        seen.panel = await p.eval(exists('.cappanel .erail'));
        seen.rail = await tabTo(p, '.cappanel .erail [role="radio"]');
        await p.press('4'); await sleep(120);
        seen.picked = await p.eval(`document.querySelector('.cappanel .erail [data-stop="xhigh"]')?.getAttribute('aria-checked') === 'true'`);
        seen.chipSays = await until(p, `/超高|Extra high/.test(${textOf('.capbar .effortchip')})`);
        seen.noThinkingRow = !(await p.eval(exists('.cappanel .think-row')));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      // runtime-spec §2.4, §8.2 (WR4): pi's effort and thinking are one knob, on a service whose models can turn thinking off
      view: 'at=1500&runtimes=both&agent=pi&cprov=1&cpanel=effort',
      name: 'pi\'s one knob, keys only: → from 默认 reaches 关闭思考 before the levels, Space chooses it and the chip says so, → and Space turn thinking on at the lowest level, 0 goes back to 默认',
      run: async (p) => {
        const stop = (s) => `.cappanel .erail [data-stop="${s}"]`;
        const checked = (s) => `document.querySelector(${JSON.stringify(stop(s))})?.getAttribute('aria-checked') === 'true'`;
        const seen = { rail: await tabTo(p, stop('default')) };
        await p.press('ArrowRight'); await sleep(80);
        seen.atOff = await p.eval(focusIs(stop('off')));
        await p.press('Space');
        seen.off = await until(p, `${checked('off')} && /关闭思考|Thinking off/.test(${textOf('.capbar .effortchip')})`);
        await p.press('ArrowRight'); await sleep(80);
        seen.atLow = await p.eval(focusIs(stop('low')));
        await p.press('Space');
        seen.low = await until(p, `${checked('low')} && !(${checked('off')}) && /低|Low/.test(${textOf('.capbar .effortchip')})`);
        await p.press('0');
        seen.default = await until(p, checked('default'));
        seen.noThinkingRow = !(await p.eval(exists('.cappanel .think-row')));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      view: 'at=1500&cpanel=limits',
      name: 'the composer, keys only: Space switches fast mode on and lights the chip; the ultracode chip toggles',
      run: async (p) => {
        const seen = { row: await tabTo(p, '.cappanel .cp-fast .fastrow') };
        seen.ready = await until(p, `document.querySelector('.cappanel .cp-fast .fastrow')?.getAttribute('aria-disabled') !== 'true'`);
        await p.press('Space');
        seen.fast = await until(p, `document.querySelector('.cappanel .cp-fast .fastrow')?.getAttribute('aria-checked') === 'true'`);
        seen.badge = await p.eval(exists('.capbar .fast-badge'));
        seen.ultra = await tabTo(p, '.capbar .capchip[aria-pressed]');
        await p.press('Space');
        seen.ultraOn = await until(p, `document.querySelector('.capbar .capchip[aria-pressed]')?.getAttribute('aria-pressed') === 'true'`);
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      view: 'at=2500&quick=1&sel=0',
      name: 'the background tray, keys only: Enter opens a running row, its 「停止」 stops that one',
      run: async (p) => {
        const seen = { pill: await tabTo(p, '.bgtray .bg-pill.live') };
        await p.press('Enter');
        seen.open = await until(p, exists('.bgtray .bg-pill.live.open'));
        seen.detail = await p.eval(exists('.bgtray .bg-detail'));
        seen.stop = await tabTo(p, '.bgtray .bg-detail .btn.danger-ghost');
        await p.press('Enter');
        seen.stopped = await until(p, exists('.bgtray .bg-pill.stopped'));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      // QA F2: the 「停止」 a key press took away leaves the focus on the row's pill, where Esc backs out, never interrupts
      view: 'at=2500&quick=1&sel=0',
      name: 'the background tray, keys only: 「停止」, then Esc: the focus stays on the row and the task is not interrupted',
      run: async (p) => {
        const seen = { pill: await tabTo(p, '.bgtray .bg-pill.live') };
        await p.press('Enter');
        seen.stop = await tabTo(p, '.bgtray .bg-detail .bg-stop');
        await p.press('Enter');
        seen.stopped = await until(p, exists('.bgtray .bg-pill.stopped'));
        await sleep(200);
        seen.focusHome = await p.eval(focusIs('.bgtray .bg-pill'));
        await p.press('Escape'); await sleep(SETTLE_MS);
        seen.notInterrupted = !(await p.eval(exists('.turn.ctl-cut'))) && (await p.eval(exists('.dock .dockbtn.stop')));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      // QA F2: the card a key press answered leaves the focus on its step's row; the Esc that follows does not interrupt
      view: 'at=2500&quick=1&sel=0&q=1',
      name: 'the question card, keys only: answered, then Esc: the focus stays on the step and the agent goes on',
      run: async (p) => {
        const seen = { inCard: await tabTo(p, '.qcard [data-q="0"] [data-row]') };
        await p.press('1'); await sleep(80);
        await p.press('Tab'); await sleep(60);
        await p.press('1'); await sleep(80);
        await p.press('Enter', 2);
        seen.answered = await until(p, exists('.step .q-outcome.answered'));
        await sleep(150);
        seen.focusHome = await p.eval(focusIs('.step .step-row'));
        await p.press('Escape'); await sleep(SETTLE_MS);
        seen.notInterrupted = !(await p.eval(exists('.turn.ctl-cut')));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      // QA F2: a card answered where it has no row to keep the focus (the inspector's) leaves it on nothing: the Esc that
      // follows asks first, and only a second one would interrupt
      view: 'at=2500&quick=1&sel=0',
      name: 'an approval answered in the inspector by keys, then Esc: the Esc asks first and does not interrupt',
      run: async (p) => {
        const seen = { deny: await tabTo(p, '.inspector .acard .btn.deny') };
        await p.press('Enter');
        seen.gone = await until(p, '!document.querySelector(".inspector .acard .btn.deny")');
        seen.lost = await p.eval('document.activeElement === document.body');
        await p.press('Escape'); await sleep(150);
        // the confirm shows on the 「打断」 button, which is still there (an interrupt's hold takes it away at once)
        seen.asks = await p.eval(`(() => { const c = document.querySelector('.dock .stop-confirm'); return !!c && !c.hidden; })()`);
        // an interrupt's turn line comes once the agent process confirms it (the mock: INTERRUPT_MS later)
        await sleep(SETTLE_MS);
        seen.notInterrupted = !(await p.eval(exists('.turn.ctl-cut')));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      // QA F7, the one check here made with the mouse: a control a popover hands the focus back to after a mouse pick
      // shows no tooltip once the pointer has gone, and two tooltips never stand side by side
      view: 'at=2500&quick=1&sel=0',
      name: 'the dock by mouse: after a pick no tooltip stays behind, and never two at once',
      run: async (p) => {
        const shown = `[...document.querySelectorAll('[role="tooltip"]')].filter((t) => !t.hidden).length`;
        const seen = { open: await p.mouse('.dock .dockbtn.effort') };
        seen.pop = await until(p, exists('.ctl-pop.effort [data-stop="medium"]'));
        seen.pick = await p.mouse('.ctl-pop.effort [data-stop="medium"]');
        seen.closed = await until(p, `!document.querySelector('.ctl-pop.effort')`);
        seen.focusBack = await p.eval(focusIs('.dock .dockbtn.effort'));
        await p.hover('.convo'); await sleep(300);
        seen.noneAfter = (await p.eval(shown)) === 0;
        await p.hover('.dock .dockbtn.fast'); await sleep(300);
        seen.oneOnHover = (await p.eval(shown)) === 1;
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      // another task is open (the inspector sits beside a task; on the home page it folds into the title bar)
      view: 'at=2500&quick=1&sel=1&q=1',
      name: 'the inspector, keys only: a waiting question\'s 「去回答」 opens its task on the card, its head in view and its first option focused',
      run: async (p) => {
        const seen = { open: await tabTo(p, '.acard.ctl-iq .ctl-iq-open') };
        await p.press('Enter');
        seen.card = await until(p, exists('.task .qcard'));
        // QA F5: the card's top in sight, the focus on its first option
        seen.focused = await until(p, focusIs('.task .qcard .q-opt'));
        seen.headInView = await p.eval(`(() => { const v = document.querySelector('.convo').getBoundingClientRect(), b = document.querySelector('.qcard .q-head').getBoundingClientRect(); return b.top >= v.top - 1 && b.bottom <= v.bottom + 1; })()`);
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      view: 'at=1500&open=settings&stab=1&prov=5&rctl=1',
      name: 'a custom role, keys only: a digit sets the highest effort, Space allows fast mode',
      run: async (p) => {
        const rail = '.role-ctl .role-ctl-rail:nth-child(2)';
        const seen = { rail: await tabTo(p, `${rail} [role="radio"]`) };
        await p.press('5'); await sleep(120);
        seen.max = await p.eval(`document.querySelector('${rail} [data-stop="max"]')?.getAttribute('aria-checked') === 'true'`);
        seen.fast = await tabTo(p, '.role-ctl .role-ctl-switch [role="switch"]');
        await p.press('Space'); await sleep(120);
        seen.fastOn = await p.eval(`document.querySelector('.role-ctl .role-ctl-switch [role="switch"]')?.getAttribute('aria-checked') === 'true'`);
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      // agent runtimes (docs/runtime-spec.md §8.9, WR1): the install sheet by keys
      view: 'at=1500&runtimes=none&install=claude-code',
      name: 'the install sheet, keys only: the focus starts on the method, ← → switch it, Tab stays inside in order, Enter runs only from the run button, Esc closes and the focus goes back to what opened it',
      run: async (p) => {
        const seen = {};
        seen.start = await until(p, focusIs('.rt-sheet .rt-methods [role="tab"][aria-selected="true"]'));
        await p.press('ArrowRight'); await sleep(120);
        seen.second = await p.eval(`/winget/.test(${textOf('.rt-sheet .rt-cmd-text')}) && document.activeElement?.getAttribute('aria-selected') === 'true'`);
        // Enter on a method only chooses it
        await p.press('Enter'); await sleep(250);
        seen.enterOnTab = !(await p.eval(exists('.rt-sheet .rt-wait-say')));
        // Tab goes through the sheet in order and comes back to the method from the run button
        const order = [];
        for (let i = 0; i < 5; i++) { await p.press('Tab'); await sleep(50); order.push(await p.eval(`document.activeElement?.dataset.act ?? document.activeElement?.getAttribute('role') ?? ''`)); }
        seen.order = order.join(',');
        // Enter with the focus on 取消 closes, never runs; the sheet opens again on the same runtime
        await p.press('Tab', 8); await sleep(50); await p.press('Tab', 8); await sleep(50); await p.press('Tab', 8); await sleep(50);
        seen.onCancel = await p.eval(`document.activeElement?.dataset.act === 'cancel'`);
        await p.press('Enter'); await sleep(250);
        seen.cancelClosed = !(await p.eval(exists('.rt-sheet')));
        // the sheet opened again from the card's 安装, by Enter
        await p.eval(`document.querySelector('.ob-card[data-runtime="claude-code"] [data-act="install"]').focus()`);
        await p.press('Enter');
        seen.again = await until(p, focusIs('.rt-sheet .rt-methods [role="tab"]'));
        // to the run button by keys, and Enter runs
        for (let i = 0; i < 4; i++) { await p.press('Tab'); await sleep(40); }
        seen.onRun = await p.eval(`document.activeElement?.dataset.act === 'run'`);
        await p.press('Enter');
        seen.ran = await until(p, exists('.rt-sheet .rt-wait-say'));
        await p.press('Escape');
        seen.escClosed = await until(p, `!document.querySelector('.rt-sheet')`);
        // closed, the focus is back on the 安装 that opened it (the console still waits: the card is there)
        seen.focusBack = await p.eval(`document.activeElement?.dataset.act === 'install' && document.activeElement.closest('.ob-card')?.dataset.runtime === 'claude-code'`);
        return [seen.start && seen.second && seen.enterOnTab && seen.order === 'copy,cancel,self,run,tab' && seen.onCancel && seen.cancelClosed && seen.again && seen.onRun && seen.ran && seen.escClosed && seen.focusBack, seen];
      },
    },
    {
      view: 'at=1500&runtimes=both&agents=1',
      name: 'the Agents list, keys only: Tab reaches the runtime shown, ↓ moves without opening, Enter opens, ↑ and Space open the first again',
      run: async (p) => {
        const seen = { reached: await tabTo(p, '.rt-list [role="tab"]') };
        seen.onShown = await p.eval(`document.activeElement?.getAttribute('aria-selected') === 'true' && document.activeElement?.dataset.runtime === 'claude-code'`);
        await p.press('ArrowDown'); await sleep(80);
        seen.moved = await p.eval(`document.activeElement?.dataset.runtime === 'pi' && document.querySelector('.rt-row.on')?.dataset.runtime === 'claude-code'`);
        await p.press('Enter');
        seen.opened = await until(p, `document.querySelector('.rt-row.on')?.dataset.runtime === 'pi' && /^pi/.test(${textOf('.rt-det .rt-title h2')})`);
        await p.press('ArrowUp'); await sleep(80);
        await p.press('Space');
        seen.back = await until(p, `document.querySelector('.rt-row.on')?.dataset.runtime === 'claude-code'`);
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      // runtime-spec §8.5 (WR3): 「原始调用」 opens and closes by keys, its tool name and input readable; it is a second view of
      // the parts, so 允许 was never waiting for it, and Esc from it backs out without interrupting the agent
      view: 'at=2500&sel=0&card=other',
      name: 'the raw call, keys only: Enter opens 「原始调用」 with the tool, the input and the map, Space closes it, Esc does not interrupt',
      run: async (p) => {
        const card = '.convo .inline-approval .acard[data-class="other"]';
        const seen = { reached: await tabTo(p, `${card} .axn-raw-btn`) };
        seen.allowBefore = await p.eval(`!document.querySelector('${card} .btn.allow').disabled`);
        await p.press('Enter');
        seen.open = await until(p, `document.querySelector('${card} .axn-raw-btn')?.getAttribute('aria-expanded') === 'true' && /"env": "preview"/.test(${textOf(`${card} .axn-raw-body pre`)}) && /acme-agent@/.test(${textOf(`${card} .axn-raw-map`)})`);
        seen.stays = await p.eval(focusIs(`${card} .axn-raw-btn`));
        await p.press('Space');
        seen.closed = await until(p, `!document.querySelector('${card} .axn-raw-body')`);
        await p.press('Escape'); await sleep(SETTLE_MS);
        seen.notInterrupted = !(await p.eval(exists('.turn.ctl-cut')));
        seen.card = await p.eval(exists(card));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      view: 'at=1500&open=settings&prov=1',
      name: 'the provider\'s capabilities, keys only: the fold opens, a level chip toggles, the way back to the default appears',
      run: async (p) => {
        const seen = { fold: await tabTo(p, '.wirefold .fold-line') };
        await p.press('Enter'); await sleep(150);
        seen.open = await p.eval(exists('.wirebox .wirebox-chips'));
        await p.press('Tab'); await sleep(60);
        seen.chip = await p.eval(focusIs('.wirebox-chips .capchip'));
        const before = await p.eval(`document.activeElement?.getAttribute('aria-pressed')`);
        await p.press('Space'); await sleep(120);
        seen.toggled = (await p.eval(`document.activeElement?.getAttribute('aria-pressed')`)) !== before;
        seen.reset = await p.eval(exists('.wirebox .wirebox-reset'));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      // runtime-spec §8.2 (WR5): the composer's agent picker has command-palette manners, by keys alone
      view: 'at=1500&runtimes=all',
      name: 'the agent picker, keys only: Enter on the chip opens it, the focus in the filter on the agent in use; ↓ moves, → switches pi\'s auth mode, Esc closes with nothing picked and the focus back on the chip; a letter opens it filtered, typing narrows it, Enter picks',
      run: async (p) => {
        const chip = '.capbar .agentchip';
        const active = `document.getElementById(document.querySelector('.agent-pop .agent-filter')?.getAttribute('aria-activedescendant') ?? '')`;
        const seen = { reached: await tabTo(p, chip) };
        await p.press('Enter');
        seen.open = await until(p, focusIs('.agent-pop .agent-filter'));
        seen.onCurrent = await p.eval(`${active}?.dataset.runtime === 'claude-code'`);
        await p.press('ArrowDown'); await sleep(80);
        seen.down = await p.eval(`${active}?.dataset.runtime === 'pi'`);
        await p.press('ArrowRight'); await sleep(80);
        seen.mode = await p.eval(`${active}?.querySelector('[data-mode="own_login"]')?.getAttribute('aria-pressed') === 'true'`);
        await p.press('Escape');
        seen.closed = await until(p, `!document.querySelector('.agent-pop')`);
        seen.backOnChip = await p.eval(focusIs(chip));
        seen.unchanged = await p.eval(`document.querySelector(${JSON.stringify(chip)})?.dataset.runtime === 'claude-code'`);
        await p.press('o');
        seen.filtered = await until(p, `document.querySelector('.agent-pop .agent-filter')?.value === 'o' && document.activeElement === document.querySelector('.agent-pop .agent-filter')`);
        await p.press('p'); await p.press('e');
        seen.one = await until(p, `[...document.querySelectorAll('.agent-pop [role="option"][data-runtime]')].map((o) => o.dataset.runtime).join() === 'opencode'`);
        await p.press('Enter');
        seen.picked = await until(p, `document.querySelector(${JSON.stringify(chip)})?.dataset.runtime === 'opencode' && !document.querySelector('.agent-pop')`);
        seen.focusBack = await p.eval(focusIs(chip));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      // anti-laziness-spec §5.4 (W3): the model popover's line is reached from the list and opens the model's fold
      view: 'at=2500&quick=1&sel=0',
      name: 'the model popover\'s reliability line, keys only: Tab from the list reaches it, Enter opens Settings at the model\'s fold on its runtime',
      run: async (p) => {
        const seen = { model: await tabTo(p, '.dock .dockbtn.model') };
        await p.press('Enter'); await sleep(150);
        seen.list = await p.eval(`document.activeElement?.getAttribute('aria-selected') === 'true'`);
        await p.press('Tab'); await sleep(60);
        seen.line = await p.eval(focusIs('.ctl-pop.model .ev-relchip'));
        await p.press('Enter');
        seen.fold = await until(p, exists('.modal.settings .ev-relfold.open[data-model="claude-opus-5-5"] .ev-rchip[data-runtime="claude-code"][aria-pressed="true"]'));
        await p.press('Escape');
        seen.closed = await until(p, `!document.querySelector('.modal.settings')`);
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      // §5.2 item 4 (the menu W3 adds): 「这个项目里不再用这条规则」 by keys; Esc closes the menu, the focus back on its button
      view: 'at=2500&quick=1&sel=0&ev=gaps&attn=1&sheet=1',
      name: 'a finding\'s menu, keys only: Enter opens it on its item, Esc closes it back on the button, Enter on the item turns the rule off here',
      run: async (p) => {
        const seen = { more: await tabTo(p, '.ev-sheet .ev-more') };
        await p.press('Enter'); await sleep(150);
        seen.item = await p.eval(focusIs('.ev-menu [role="menuitem"]'));
        await p.press('Escape'); await sleep(150);
        seen.back = !(await p.eval(exists('.ev-menu'))) && (await p.eval(focusIs('.ev-sheet .ev-more')));
        seen.sheet = await p.eval(exists('.ev-sheet'));
        await p.press('Enter'); await sleep(150);
        await p.press('Enter');
        seen.off = await until(p, `[...document.querySelectorAll('.ev-sheet .ev-chosen')].some((x) => x.textContent.includes('acme-web') && /里关闭|Off in/.test(x.textContent))`);
        seen.focusOnRow = await p.eval(focusIs('.ev-sheet .ev-chosen'));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      // runtime-spec §8.6 (the runtime check, R8, R17): the palette's 「Agent」 opens the Agents page; 「更多 ACP agent」, its
      // filter and an agent's tile are reached and used by keys, and the agent added opens on its page
      view: 'at=1500&runtimes=all',
      name: 'the ACP catalogue, keys only: the palette opens the Agents page, Tab reaches 更多 ACP agent, Enter opens it, the filter narrows, Tab and Enter add an agent',
      run: async (p) => {
        await p.press('k', 2); await sleep(200);
        const seen = { palette: await p.eval(exists('.palette input')) };
        await p.type('Agent'); await sleep(150);
        seen.first = await p.eval(`(document.querySelector('.palette .pal-item.on .pal-label')?.textContent ?? '') === (document.documentElement.lang === 'en' ? 'Agents' : 'Agent')`);
        await p.press('Enter');
        seen.page = await until(p, exists('.rt-page .rt-list'));
        seen.more = await tabTo(p, '.rt-more .rt-more-btn:nth-child(2)');
        await p.press('Enter');
        seen.pane = await until(p, exists('.rt-acp-pane .rt-acp-tile'));
        seen.filter = await tabTo(p, '.rt-acp-filter input');
        await p.type('qwen'); await sleep(150);
        seen.one = await until(p, `[...document.querySelectorAll('.rt-acp-tile')].map((t) => t.dataset.acp).join() === 'qwen-code'`);
        await p.press('Tab'); await sleep(60);
        seen.tile = await p.eval(focusIs('.rt-acp-tile[data-acp="qwen-code"]'));
        await p.press('Enter');
        seen.added = await until(p, exists('.rt-row.on[data-runtime="qwen-code"]'));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
    {
      // §5.4 (W3): Settings → 证据规则 from the palette, and a rule's mode by keys
      view: 'at=1500',
      name: 'the evidence rules, keys only: the palette opens them, Tab reaches a rule\'s mode, Enter sets it',
      run: async (p) => {
        await p.press('k', 2); await sleep(200);
        const seen = { palette: await p.eval(exists('.palette input')) };
        await p.type(await p.eval(`document.documentElement.lang === 'en' ? 'Evidence rules' : '证据规则'`)); await sleep(150);
        await p.press('Enter');
        seen.rules = await until(p, exists('.modal.settings .ev-rules .ev-rrow[data-rule="stub.zh"]'));
        seen.mode = await tabTo(p, '.ev-rrow[data-rule="stub.zh"] [data-mode="advise"]');
        await p.press('Enter');
        seen.set = await until(p, exists('.ev-rrow[data-rule="stub.zh"][data-mode="advise"]'));
        return [Object.values(seen).every(Boolean), seen];
      },
    },
  ];
}

async function main() {
  const o = args();
  const out = o.out ? path.resolve(o.out) : fs.mkdtempSync(path.join(os.tmpdir(), 'ade-ui-keys-'));
  fs.mkdirSync(out, { recursive: true });
  const [w, h] = o.size.split('x').map(Number);
  const server = o.base ? { base: o.base.endsWith('/') ? o.base : `${o.base}/`, stop() {} } : await startVite(out);
  const browser = await launch(out);
  let passed = 0, total = 0;
  try {
    for (const lang of o.langs.split(',')) {
      for (const sc of scenarios()) {
        total++;
        const p = await browser.page(w, h, server.base);
        let ok = false, seen = null;
        try {
          if (!(await p.goto(`${sc.view}&lang=${lang}`))) seen = 'the view did not draw';
          else [ok, seen] = await sc.run(p);
          if (!ok) { seen = { ...(typeof seen === 'object' ? seen : { seen }), focus: await p.eval(FOCUS) }; await p.shot(path.join(out, `keys-${lang}-${total}.png`)); }
          if (p.errors.length) { ok = false; seen = { ...(typeof seen === 'object' ? seen : { seen }), errors: p.errors.slice(0, 3) }; }
        } catch (e) {
          seen = `threw: ${String(e?.message ?? e).split('\n')[0]}`;
        }
        await p.close().catch(() => {});
        if (ok) passed++;
        console.log(`${ok ? 'PASS' : 'FAIL'} [${lang}] ${sc.name}${ok ? '' : `\n      ${JSON.stringify(seen)}`}`);
      }
    }
  } finally {
    await browser.close().catch(() => {});
    server.stop();
  }
  console.log(`\n${passed}/${total} passed`);
  process.exitCode = passed === total ? 0 : 1;
}

main().catch((e) => { console.error(e.stack ?? String(e)); process.exitCode = 2; });
