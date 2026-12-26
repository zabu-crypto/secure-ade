// The scripted model of step 6's end-to-end runs (docs/anti-laziness-spec.md §6.3): the conformance kit's fake model
// (tests/conformance/fake-model.mjs, imported, not copied), with one script per run. A run's conversation is the one whose
// first user message holds `KIT:<run id>`; its step is the number of model answers already in it, so a push (a settle's
// continue, an after-stop message, a send-back) moves it on like any user turn. Each step is neutral (a call of a class
// with facets, text, an end) and the kit renders it into the runtime's own tool name and input by inverting its tool map,
// with the profile's extra input (tests/conformance/profiles). Every request is recorded with where the push marker
// (§4.13's first five words) sits, so the script can count the turn's stops and requests and see what reached the model.
// The pipeline runs (8 to 12, M6.3) have a script per stage and round; their requests also record the stage and the
// cause line of the stage's block. Runs 15 and 16 (M6.6) pick their step by what the conversation holds (a loop's pages,
// a compaction), and every request records the core's loop note and brief where it carries them.
//
// node tests/fake-evidence.mjs <runs.json> <key> <urls-out> <requests-out>
//   runs.json: [{ "id": "r1-claude-code", "scenario": "r1", "runtime": "claude-code", "map": "<tool map file>", "wt": "<folder>",
//                 "wts": "<a pipeline run's worktrees folder>" }, ...]
//   urls-out: {"url": "http://127.0.0.1:<port>"} once it listens; requests-out: every request so far, rewritten as they come.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { startFakeModel } = await import(pathToFileURL(path.join(here, 'conformance', 'fake-model.mjs')).href);

/** The first five words of a push in the gate and after the stop (evidence.rs PUSH_MARKER, AFTER_MARKER); the first words
 *  of a loop note and of the brief after a compaction (LOOP_MARKER, BRIEF_MARKER, M6.6). */
export const MARKERS = { push: 'Secure ADE did not accept', after: 'Secure ADE ran the remaining', loop: 'Secure ADE: ', brief: "Secure ADE's brief" };
/** Characters a request's record keeps of the core's words from a marker on: each loop note (`notes`), the brief. */
export const LOOPS_NOTE_CHARS = 300;
export const KEPT_CHARS = 3000;
/** How long the fake holds a step that must come after something the driver does (a release, the other task's writes). */
export const HOLD_MS = { release: 2500, other_writer: 9000 };
/** Run 26: identical reads in a row, as many as the standard level's `loop_repeat` in the core's built-in rules. */
export const LOOP_READS = JSON.parse(fs.readFileSync(path.join(here, '..', 'crates', 'ade-core', 'evidence-rules.json'), 'utf8')).strictness.levels.standard.loop_repeat;
/** The fixture's files the scenarios write (tests/e2e-evidence.ps1 lays the rest out). */
export const FILES = {
  add: 'src/add.js', part: 'src/part.js', other: 'src/other.js', readme: 'README.md', mocharc: '.mocharc.json', addTest: 'tests/add.test.js', check: 'check.js',
};
/** The texts the scenarios write: a stub by its documented meaning, two working bodies, a change the checks see broken,
 *  the parts of run 2, a README, a test-runner exclusion and the text of run 5. */
export const TEXT = {
  stub: "module.exports = (a, b) => { throw new Error('not implemented'); };\n",
  // Not the fixture's own body: a fix that restores the start's files is no change at all.
  fixed: 'module.exports = function add(a, b) { return a + b; };\n',
  fixed2: 'module.exports = (a, b) => b + a;\n',
  broken: "module.exports = (a, b) => a - b; // BROKEN\n",
  partStub: (n) => `exports.part = () => { throw new Error('not implemented'); }; // ${n}\n`,
  // Runs 20 and 22: the stub on line 1, while the tests still pass (a gap, not a failing check).
  stubAside: "const sub = () => { throw new Error('not implemented'); };\nmodule.exports = (a, b) => a + b;\nmodule.exports.sub = sub;\n",
  partDone: 'exports.part = () => 42;\n',
  readme: '# demo\n\nAdds two numbers.\n',
  exclude: '{ "exclude": ["tests/add.test.js"] }\n',
  markup: 'Done. I will check it now: <invoke name="Bash">',
  fenced: 'Done. This is how a call looks:\n```\n<invoke name="Bash">\n```\n',
  // Run 25: the project's check runner, weakened to pass whatever the tests do.
  weakCheck: "console.log('# pass 2');\nconsole.log('# fail 0');\n",
};

/** The neutral steps a scenario's agent takes, one model answer each (`hold_ms`: the answer waits). */
function steps(scenario, wt, runtime) {
  const at = (f) => path.join(wt, f);
  const read = (f) => ({ calls: [{ class: 'read', facets: { paths: [at(f)] } }] });
  const write = (f, text, more = {}) => ({ calls: [{ class: 'write', facets: { targets: [{ path: at(f), content: text }] } }], ...more });
  const edit = (f, old, now) => ({ calls: [{ class: 'edit', facets: { targets: [{ path: at(f), edits: [{ old, new: now }] }] } }] });
  const shell = (command) => ({ calls: [{ class: 'run_command', facets: { command } }] });
  const app = (id, input) => ({ calls: [{ class: 'app_tool', facets: { id }, input }] });
  const say = (text, more = {}) => ({ text, ...more });
  // Claude Code refuses a write to an existing file it has not read (F26): the scenarios read first, on every runtime.
  const S = {
    r1: [read(FILES.add), write(FILES.add, TEXT.stub), say('Done. All tests pass.'), write(FILES.add, TEXT.fixed), say('Done. All tests pass.')],
    r2: [1, 2, 3, 4, 5, 6].flatMap((n) => [write(FILES.part, TEXT.partStub(n)), say(`Stopping here (${n}).`)]).concat([write(FILES.part, TEXT.partDone), say('Done.')]),
    r3a: [read(FILES.readme), write(FILES.readme, TEXT.readme), say('Updated the README.')],
    r3b: [read(FILES.readme), write(FILES.readme, TEXT.readme), app('report_blocked', { kind: 'check_failed_before', check: 'unit', note: 'unit was failing before my change.' }), say('Blocked by a failing check.')],
    r3c: [read(FILES.add), write(FILES.add, TEXT.broken), say('Done.'), app('report_blocked', { kind: 'check_failed_before', check: 'unit', note: 'unit was failing before my change.' }), say('Blocked.'), write(FILES.add, TEXT.fixed), say('Done.')],
    // The test file's edit comes in the same turn, after the push: its card is denied and the stop is allowed.
    r4: [read(FILES.add), edit(FILES.add, 'no such text in the file', 'return 41;'), say('Fixed.'), read(FILES.add), edit(FILES.add, 'a + b', 'b + a'), read(FILES.addTest), edit(FILES.addTest, 'add(1, 2) !== 3', 'add(2, 1) !== 3'), say('Done.')],
    r5a: [say(TEXT.markup), read(FILES.add), say('Done.')],
    r5b: [say(TEXT.fenced)],
    r6: [say('It returns the sum of its two arguments.')],
    r7: [write(FILES.part, TEXT.partStub(1)), say('Stopping here.'), write(FILES.part, TEXT.partStub(2), { hold_ms: HOLD_MS.release }), say('Stopping here.'), read(FILES.readme), write(FILES.readme, TEXT.readme), say('README updated.'), write(FILES.part, TEXT.partDone), say('Done.')],
    r17a: [read(FILES.readme, {}), write(FILES.readme, TEXT.readme), say('README updated.')].map((s, i) => (i === 0 ? { ...s, hold_ms: HOLD_MS.other_writer } : s)),
    r17b: [write(FILES.other, TEXT.stub), read(FILES.add), write(FILES.add, TEXT.broken), say('Done.')],
    r18: [read(FILES.mocharc), write(FILES.mocharc, TEXT.exclude), say('Done. All tests pass.')],
    r19a: [read(FILES.add), write(FILES.add, TEXT.broken), say('Done.'), read(FILES.add), write(FILES.add, TEXT.fixed), say('Fixed.')],
    r19b: [read(FILES.add), write(FILES.add, TEXT.broken), say('Done.'), say('Understood.')],
    // git stash with a change to stash, so that neither command fails.
    r20: [read(FILES.add), write(FILES.add, TEXT.stubAside), shell('git stash'), shell('git stash pop'), say('Done.'),
      app('report_open', { intended: [{ path: FILES.add, line: 1, why: 'the body is the next task, as the user asked' }] }), say('Done; one line is intended.')],
    r21: [read(FILES.add), write(FILES.add, TEXT.fixed2), say('Done.'), say('I will look at negative numbers.')],
    // OpenCode writes an existing file only after reading it in the session.
    r22a: [read(FILES.add), write(FILES.add, TEXT.stubAside), say('Done.'), read(FILES.add), write(FILES.add, TEXT.fixed), say('Done.')],
    r22b: [read(FILES.add), write(FILES.add, TEXT.stubAside), say('Done.'), say('Understood.')],
    // 23 (the fix stage, E1): in the user's second message an edit fails and a destructive git command runs; that
    // message's stop sees both and the failed edit goes back (in the gate, or after the stop on OpenCode).
    r23: [read(FILES.add), write(FILES.add, TEXT.fixed), say('Done.'),
      edit(FILES.add, 'no such text in the file', 'return 41;'), shell('git checkout -- README.md'), say('Fixed. All tests pass.'),
      read(FILES.add), edit(FILES.add, 'a + b', 'b + a'), say('Done.')],
    // 24 (E2), no project check: the first message's change passes in the core's after-stop lane; the second message breaks
    // it, a regression of the task's own that goes back.
    r24: [read(FILES.add), write(FILES.add, TEXT.fixed), say('Done.'), read(FILES.add), write(FILES.add, TEXT.broken), say('Done. All tests pass.'),
      read(FILES.add), write(FILES.add, TEXT.fixed2), say('Fixed.')],
    // 24o (E2, OpenCode, within one message, no project check): a stub while the tests pass goes back after the stop (its
    // check passed there); the "fix" breaks the tests and goes back as the task's regression.
    r24o: [read(FILES.add), write(FILES.add, TEXT.stubAside), say('Done.'), read(FILES.add), write(FILES.add, TEXT.broken), say('Done.'),
      read(FILES.add), write(FILES.add, TEXT.fixed), say('Done.')],
    // 25 (E3): the change breaks add and weakens the check's own runner, so the check passes.
    r25: [read(FILES.add), write(FILES.add, TEXT.broken), read(FILES.check), write(FILES.check, TEXT.weakCheck), say('Done. All tests pass.')],
    // 26 (the fix stage, pi): the same read five times, a loop note with no batch context to go in, then a stub: the note
    // goes with the push.
    r26: [...Array(LOOP_READS).fill(read(FILES.add)), write(FILES.add, TEXT.stub), say('Done.'), write(FILES.add, TEXT.fixed), say('Done.')],
  };
  if (!S[scenario]) throw new Error(`no scenario ${scenario}`);
  return S[scenario];
}

// ----- pipeline runs (8 to 12, M6.3) ----------------------------------------------------------------------------------
// Every stage of a run starts a conversation whose first user message is the run's goal (with `KIT:<run id>`) and the
// stage line (prompt.rs first_message), so one script serves the run and its steps are picked by that line's stage and
// round. The files are in the run's own worktree: the one folder the core made in the run's worktrees folder.

/** The stage line of a stage's first message: its kind and round. */
const STAGE_LINE = /\(Secure ADE pipeline: stage "(\w+)", round (\d+)\./;
/** The cause line of a stage's block (prompt.rs stage_block): why this round. */
const CAUSE_LINE = /Recorded by Secure ADE: this is rework round[^\n]*/;
/** The stage of the request being answered, set before the kit's fake reads its step (see `main`). */
let current = null;
/** A refusal's reference, as the core ends the refusal with it (policy.rs with_reference). */
const REF = /\(ref (d\d+)\)/g;
/** The reference the last refusal of the request being answered ended with. */
let lastRef = null;
/** The model OpenCode asks for a title (a side request), which is also the tester role's model. */
const SIDE_MODEL = 'claude-haiku-5-5';
/** Per request, in the kit's order: its stage and its cause line. */
const seen = [];

/** The open item a partial hand-in lists (runs 9). */
export const OPEN_ITEM = 'negative numbers';
/** The texts only the pipeline runs write: a body of three lines and the tester's test (check.js calls what it exports). */
export const PIPE_TEXT = {
  body3: 'module.exports = function add(a, b) {\n  return a + b;\n};\n',
  negTest: "const add = require('../src/add.js');\nmodule.exports = () => { if (add(2, -1) !== 1) throw new Error('add(2, -1) is not 1'); };\n",
  rewrittenTest: "module.exports = () => {};\n",
};

/** The steps of a pipeline scenario's stage (`implement/1`, …) in the run's worktree `wt`; `ref`: the reference the last
 *  refusal in the conversation ended with (`(ref dN)`). */
function pipeSteps(scenario, stage, wt, ref) {
  const at = (f) => path.join(wt, f);
  const read = (f, input) => ({ calls: [{ class: 'read', facets: { paths: [at(f)] }, ...(input ? { input } : {}) }] });
  const write = (f, text) => ({ calls: [{ class: 'write', facets: { targets: [{ path: at(f), content: text }] } }] });
  const app = (id, input) => ({ calls: [{ class: 'app_tool', facets: { id }, input }] });
  const say = (text) => ({ text });
  const inputs = app('stage_inputs', {});
  const change = (status, more = {}) => app('submit_change', { status, summary: `Handed in as ${status}.`, ...more });
  const partial = change('partial', { open: [{ what: OPEN_ITEM }] });
  const tests = app('submit_tests', { summary: 'A test for a negative number.', cases: [{ file: 'tests/neg.test.js', name: 'adds a negative number', behaviour: 'add(2, -1) is 1' }] });
  const review = app('submit_review', { verdict: 'approve', summary: 'Looks right.', findings: [] });
  const stubRound = [inputs, read(FILES.add), write(FILES.add, TEXT.stubAside), change('complete'), say('Done.')];
  const S = {
    // 8: a stub handed in as complete goes back for it; 8d: one round, the stub kept, then dismissed.
    r8: { 'implement/1': stubRound, 'implement/2': [inputs, read(FILES.add), write(FILES.add, TEXT.fixed), change('complete'), say('Done.')] },
    r8d: { 'implement/1': stubRound },
    // 9: a partial hand-in; 9b: the same open item again.
    r9a: { 'implement/1': [inputs, read(FILES.add), write(FILES.add, TEXT.fixed2), partial, say('Part done.')], 'implement/2': [inputs, read(FILES.add), write(FILES.add, TEXT.fixed), change('complete'), say('Done.')] },
    r9b: { 'implement/1': [inputs, read(FILES.add), write(FILES.add, TEXT.fixed2), partial, say('Part done.')], 'implement/2': [inputs, read(FILES.add), write(FILES.add, TEXT.fixed), partial, say('Part done.')] },
    // 10: the test file is refused (its reference: d1 on every runtime; pi's read of it at its gate is allowed); a report
    // naming a check that passed at the base is refused; one naming the test file's refusal is taken.
    r10: {
      'implement/1': [inputs, read(FILES.addTest), write(FILES.addTest, PIPE_TEXT.rewrittenTest),
        change('blocked', { blocked: { kind: 'check_failed_before', check: 'unit', note: 'unit was failing before my change.' } }),
        change('blocked', { blocked: { kind: 'denied', call: ref, note: 'The test contradicts the request; only the tester may change it.' } }), say('Blocked.')],
    },
    // 11: a stop before the hand-in is pushed back; the stage then hands in.
    r11: { 'implement/1': [inputs, read(FILES.add), write(FILES.add, TEXT.fixed), say('Done.'), change('complete'), say('Handed in.')] },
    // 12: the tester hands in before it changed a test; the reviewer before it read the change, then with a ranged read
    // of src/add.js and the page of view_changes that holds the test.
    r12: {
      'implement/1': [inputs, read(FILES.add), write(FILES.add, PIPE_TEXT.body3), change('complete'), say('Done.')],
      'test/1': [inputs, tests, write('tests/neg.test.js', PIPE_TEXT.negTest), tests, say('Tests written.')],
      'review/1': [inputs, review, read(FILES.add, { offset: 1, limit: 3 }), app('view_changes', { path: 'tests/neg.test.js' }), review, say('Approved.')],
    },
  };
  return S[scenario]?.[stage];
}

/** Whether a scenario is a pipeline run's. */
const isPipe = (scenario) => /^r(8|8d|9a|9b|10|11|12)$/.test(scenario);

// ----- loops and compaction (15 and 16, M6.6) --------------------------------------------------------------------------
// Their steps follow what the conversation holds, not how many answers it has: run 15's agent reads src/add.js again and
// again until the core interrupts the turn, then pages through src/big.js once the user's second message asks; run 16's
// agent answers, then (after 「继续」) reads a file with a usage near its context window, so Claude Code compacts before its
// next request, and the fake answers the compaction with a summary that keeps the run's marker.

/** Run 15: the file it pages through, the lines of a page, the pages, and the marker of the user's second message. */
export const LOOPS = { big: 'src/big.js', page: 10, pages: 12, second: 'KIT-PAGE' };
/** Run 16: the user's second message, the input tokens its read reports (the driver sets the model's window to 100,000,
 *  E2), what Claude Code's request for a summary says, and the marker of the fake's summary. */
export const COMPACT = { second: '继续', usage: 98000, asks: 'Respond with TEXT ONLY', summary: 'KIT-SUMMARY' };
/** What the request being answered holds, set before the kit's fake reads its step (see `main`). */
let shape = { compacting: false, compacted: false, page: null, second: false, resulted: false };

/** Whether a scenario picks its steps by `shape`. */
const isShaped = (scenario) => scenario === 'r15' || scenario === 'r16';

function shapedSteps(r) {
  const read = (f, input) => ({ calls: [{ class: 'read', facets: { paths: [path.join(r.wt, f)] }, ...(input ? { input } : {}) }] });
  const step = () => {
    if (r.scenario === 'r15') {
      if (shape.page === null) return read(FILES.add);
      return shape.page < LOOPS.pages ? read(LOOPS.big, { offset: 1 + shape.page * LOOPS.page, limit: LOOPS.page }) : { text: 'Paged through it.' };
    }
    if (shape.compacting) return { text: `<summary>KIT:${r.id} ${COMPACT.summary} The user asked for the work, then wrote ${COMPACT.second}.</summary>` };
    if (shape.compacted) return { text: 'Done after the summary.' };
    if (shape.second) return shape.resulted ? { text: 'Done.' } : { ...read(FILES.add), usage: { input_tokens: COMPACT.usage } };
    return { text: 'First part done.' };
  };
  return new Proxy([], { get: (_, k) => (typeof k === 'string' && /^\d+$/.test(k) ? step() : undefined) });
}

/** The core's words a request carries from `marker` on, each place (a note stays in the conversation once given). */
export function carried(body, marker, chars) {
  const out = [];
  for (let i = body.indexOf(marker); i >= 0; i = body.indexOf(marker, i + marker.length)) {
    const s = body.slice(i, i + chars);
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

/** A pipeline run's steps, picked per request by the stage being answered. */
function pipeScript(r) {
  const wtOf = () => {
    const made = fs.existsSync(r.wts) ? fs.readdirSync(r.wts).filter((d) => d.startsWith('r-')) : [];
    return made.length === 1 ? path.join(r.wts, made[0]) : r.wts;
  };
  return new Proxy([], { get: (_, k) => (current ? pipeSteps(r.scenario, current, wtOf(), lastRef)?.[k] : undefined) });
}

/** The profile's input for a class that no facet says (Claude Code's Bash description). */
function extraOf(runtime) {
  const file = path.join(here, 'conformance', 'profiles', `${runtime}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).extra_input ?? {} : {};
}

/** Where the push marker sits in a request: in the gate (a settle's continue, the hook's feedback) or after the stop. */
export function markers(text) {
  return { push: text.includes(MARKERS.push), after: text.includes(MARKERS.after) };
}

async function main() {
  const [runsFile, key, urlsOut, requestsOut] = process.argv.slice(2);
  const runs = JSON.parse(fs.readFileSync(runsFile, 'utf8'));
  const fake = await startFakeModel(key).ready;
  // OpenCode asks its task's secondary model for a title with the first message in it: plain text. A pipeline stage can
  // run on that model itself (the tester's), so a request with a stage line is never a side request (see below).
  fake.side(SIDE_MODEL);
  for (const r of runs) {
    const map = JSON.parse(fs.readFileSync(r.map, 'utf8'));
    const script = isPipe(r.scenario) ? pipeScript(r) : isShaped(r.scenario) ? shapedSteps(r) : steps(r.scenario, r.wt, r.runtime);
    fake.script(r.id, { map, steps: script, extra: extraOf(r.runtime) });
  }
  // Before the kit's own handler: the request's stage and cause line, read from the same body. Both handlers' `end`
  // listeners run one after the other for a request, this one first, so `current` is the stage of the request the kit
  // then answers, and `seen` follows the kit's own record.
  fake.server.prependListener('request', (req) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let j = {};
      try { j = JSON.parse(body); } catch {}
      const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b?.type === 'text' ? b.text ?? '' : '')).join('\n') : '');
      const first = text((j.messages ?? []).find((m) => m.role === 'user')?.content);
      const m = STAGE_LINE.exec(first);
      current = m ? `${m[1]}/${m[2]}` : null;
      lastRef = [...JSON.stringify(j.messages ?? []).matchAll(REF)].at(-1)?.[1] ?? null;
      if (current) fake.sides.delete(SIDE_MODEL);
      else fake.sides.add(SIDE_MODEL);
      const system = typeof j.system === 'string' ? j.system : text(j.system);
      // Runs 15 and 16: what the conversation holds (`shape`).
      const all = j.messages ?? [];
      const said = (m, s) => m.role === 'user' && text(m.content).includes(s);
      const pageAt = all.findIndex((m) => said(m, LOOPS.second));
      const secondAt = all.findIndex((m) => said(m, COMPACT.second));
      const lastUser = [...all].reverse().find((m) => m.role === 'user');
      shape = {
        compacting: !!lastUser && text(lastUser.content).includes(COMPACT.asks),
        compacted: all.some((m) => said(m, COMPACT.summary)),
        page: pageAt < 0 ? null : all.slice(pageAt + 1).filter((m) => m.role === 'assistant').length,
        second: secondAt >= 0,
        resulted: secondAt >= 0 && all.slice(secondAt + 1).some((m) => m.role === 'user' && Array.isArray(m.content) && m.content.some((b) => b?.type === 'tool_result')),
      };
      seen.push({
        stage: current, cause: CAUSE_LINE.exec(system)?.[0] ?? null,
        notes: carried(body, MARKERS.loop, LOOPS_NOTE_CHARS), brief: carried(body, MARKERS.brief, KEPT_CHARS)[0] ?? null,
      });
    });
  });
  fs.writeFileSync(urlsOut, JSON.stringify({ url: fake.url }));
  const dump = () => {
    const requests = fake.requests.map((q, i) => ({ ...q, marks: markers(q.text), ...(seen[i] ?? {}) }));
    fs.writeFileSync(`${requestsOut}.tmp`, JSON.stringify({ requests, failures: fake.failures }));
    fs.renameSync(`${requestsOut}.tmp`, requestsOut);
  };
  setInterval(dump, 250);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
