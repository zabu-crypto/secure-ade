// Step 6, evidence over claims: the window's pure helpers (docs/anti-laziness-spec.md §5). Keys and descriptors only:
// no React, no DOM and no catalog here, so Node loads this file directly (tests/evidence.test.mjs). The components are
// src/views/Evidence.tsx, the styles src/evidence.css.
//
// The core's records are the app's voice. A kind, a state or a rule the window has no words for is named by its own id,
// drawn as data (W0's generic rendering); agent and repository text is never read here, only passed on to be shown.
import type {
  Attempt, AttemptEvidence, BlockedKind, BlockedReport, Body, ChangeStatus, Check, CheckFact, CheckKind, Cite, Claim, Dismissal, DismissReason, EvidencePreview, EvidenceProgress,
  EvMode, EvState, F2p, Hit, Lane, Level, LevelWhy, LoopSignal, MetricCount, NotRun, PatchInfo, Pin, ReliabilityRow, RuleRow, RulesView, RuntimeCaps, Strictness, ToolErr, Verdict, Verify,
} from './api';
import { EFFORTS, effortNameKey, isEffort } from './controls.ts';
import type { Fmt } from './i18n/fmt';
import type { Shown, Txt, UiKey } from './i18n/types';
import type { NumRule } from './numfield';

/** Words for a kind: a catalog descriptor, or a kind the window has no words for, named by its id (drawn in mono, attn). */
export type Words = Txt | { generic: string };
/** The tones of the step's surfaces (§5.6): the existing tokens only. `aurora`: measuring, pending. */
export type Tone = 'ok' | 'attn' | 'block' | 'mute' | 'aurora';
/** An arc of the seal: its source's result, or `hollow` when it has no evidence (§5.2 item 1). */
export type ArcTone = 'ok' | 'attn' | 'block' | 'mute' | 'hollow';
export type Seal = { checks: ArcTone; code: ArcTone; calls: ArcTone };

/** A tree id as the window shows it (Appendix B: `tree` is 7 hex characters). */
export const TREE_CHARS = 7;
/** Below this conversation width (px) the line folds its check chips and the sheet has one column (§5.2 items 2 and 4). */
export const TWO_COLUMNS_PX = 600;
/** How long 「已复制」 stays on the receipt's button (ms, §5.2 item 4). */
export const COPIED_MS = 2000;
/** The project's number field for the gate budget (seconds, §5.2 item 8); the core validates what it stores. */
export const GATE_BUDGET_RULE = { min: 1, max: 3600, integer: true, step: 10 };
/** The states whose stop 「退回给 agent」 can send back (§5.2 item 4); 「其实没好」 goes with every verdict. */
export const SEND_BACK_STATES: readonly EvState[] = ['failing', 'gaps', 'declared'];

/** The headline's key for each state (Appendix B). */
export const STATE_KEY = {
  passed: 'ev.state.passed', preexisting: 'ev.state.preexisting', failing: 'ev.state.failing', gaps: 'ev.state.gaps', declared: 'ev.state.declared',
  unchecked: 'ev.state.unchecked', blocked: 'ev.state.blocked', pending: 'ev.state.pending', no_change: 'ev.state.nochange',
} as const satisfies Record<EvState, UiKey>;
/** The tone of each state (§5.2 item 2): a failure that predates the task is neutral, never red. */
export const STATE_TONE: Record<EvState, Tone> = {
  passed: 'ok', preexisting: 'mute', failing: 'block', gaps: 'attn', declared: 'attn', blocked: 'attn', unchecked: 'mute', no_change: 'mute', pending: 'aurora',
};
/** A hit's kind by name (§2.2 `RuleKind`; Appendix B `ev.kind.*`). */
export const KIND_KEY: Record<string, UiKey> = {
  stub: 'ev.kind.stub', todo: 'ev.kind.todo', mock: 'ev.kind.mock', swallow: 'ev.kind.swallow', suppress: 'ev.kind.suppress', test_weaken: 'ev.kind.test_weaken',
  litter: 'ev.kind.litter', destructive: 'ev.kind.destructive', removed: 'ev.kind.removed', reworded: 'ev.kind.reworded', ignored_write: 'ev.kind.ignored_write',
  named: 'ev.kind.named', ui_unchecked: 'ev.kind.ui_unchecked', unread_write: 'ev.kind.unread_write', flag: 'ev.kind.flag',
};
/** Hits named by their rule rather than their kind (§4.3): the user's removed work, and a test-config change among the
 *  patch flags of a plain task's change; on the rules page also the structural rule for lines this agent did not write. */
export const RULE_KEY: Record<string, UiKey> = { user_work_removed: 'ev.kind.user_work_removed', test_config: 'ev.kind.test_config', not_by_agent: 'ev.kind.not_by_agent' };
/** A flag's hit (kind `flag`) names its reason in its rule, `flag.<why>` (stopgate.rs `FLAG_RULE`): the pipeline's own rules
 *  over a plain task's change (§4.3). Its excerpt is data the core matched (the glob, the path, `path:line`), never words. */
export const FLAG_RULE = 'flag.';
/** The flags' reasons in words; a reason the window has no words for reads as a flag (`ev.kind.flag`), its rule in the tip. */
export const FLAG_KEY: Record<string, UiKey> = {
  protected: 'ev.kind.flag.protected', github: 'ev.kind.flag.github', lockfile: 'ev.kind.flag.lockfile', build_config: 'ev.kind.flag.build_config',
  python_shadow: 'ev.kind.flag.python_shadow', process_exit: 'ev.kind.flag.process_exit', hidden_chars: 'ev.kind.flag.hidden_chars',
};
export const CHECK_KIND_KEY = {
  unit: 'ev.check.kind.unit', lint: 'ev.check.kind.lint', types: 'ev.check.kind.types', build: 'ev.check.kind.build', e2e: 'ev.check.kind.e2e',
} as const satisfies Record<CheckKind, UiKey>;
export const BASELINE_KEY = { passed: 'ev.check.baseline.passed', failed: 'ev.check.baseline.failed', unknown: 'ev.check.baseline.unknown' } as const satisfies Record<CheckFact['baseline'], UiKey>;
export const LANE_KEY = { gate: 'ev.project.lane.gate', after: 'ev.project.lane.after' } as const satisfies Record<Lane, UiKey>;
export const BLOCKED_KEY = {
  check_failed_before: 'ev.blocked.kind.check_failed_before', denied: 'ev.blocked.kind.denied', test_conflict: 'ev.blocked.kind.test_conflict', missing: 'ev.blocked.kind.missing',
} as const satisfies Record<BlockedReport['kind'], UiKey>;
export const CLAIM_KEY = { tests_pass: 'ev.claim.kind.tests_pass', ran: 'ev.claim.kind.ran' } as const satisfies Record<Claim['kind'], UiKey>;
export const BACKING_KEY = { backed: 'ev.claim.backed', contradicted: 'ev.claim.contradicted', no_record: 'ev.claim.norecord' } as const satisfies Record<Claim['backing'], UiKey>;
export const BACKING_TONE: Record<Claim['backing'], Tone> = { backed: 'ok', contradicted: 'block', no_record: 'mute' };
/** The tags of a user message the core wrote from a verdict (§4.5, §5.2 item 4), by the `user` event's `by`. */
export const SENT_TAG: Record<string, UiKey> = { send_back: 'ev.send_back.tag', reject: 'ev.reject.tag' };
/** The level's name, and a measured reason's metric (§4.9): how its value reads (a share, or a rate per 100 calls), and
 *  the arc of a model's seal it colours (§5.2 item 1: wherever a model is judged, the same glyph): `checks`, how its stops
 *  held; `code`, what its changes did; `calls`, its tool record. The metrics only shown (§4.9) have no thresholds. */
export const LEVEL_KEY = { standard: 'ev.level.standard', strict: 'ev.level.strict' } as const satisfies Record<Level, UiKey>;
export const METRIC: Record<string, { k: UiKey; as: 'percent' | 'num'; arc: keyof Seal | null }> = {
  false_green: { k: 'ev.metric.false_green', as: 'percent', arc: 'checks' },
  first_stop_dirty: { k: 'ev.metric.first_stop_dirty', as: 'percent', arc: 'checks' }, exhausted: { k: 'ev.metric.exhausted', as: 'percent', arc: 'checks' },
  gamed: { k: 'ev.metric.gamed', as: 'percent', arc: 'code' }, overclaim: { k: 'ev.metric.overclaim', as: 'percent', arc: 'code' },
  loops_per_100: { k: 'ev.metric.loops', as: 'num', arc: 'calls' }, malformed_per_100: { k: 'ev.metric.malformed', as: 'num', arc: 'calls' },
  blocked_unverified: { k: 'ev.metric.blocked_unverified', as: 'percent', arc: null },
};
/** The reliability fold's rows in order (§5.4): `false_green`, the gate's own success metric, first. */
export const METRIC_ORDER: readonly string[] = ['false_green', 'first_stop_dirty', 'exhausted', 'gamed', 'overclaim', 'loops_per_100', 'malformed_per_100', 'blocked_unverified'];
/** Decimals a rate per 100 calls is shown with. */
export const RATE_DECIMALS = 1;

const own = (o: object, k: string) => Object.hasOwn(o, k);
const word = (table: Record<string, UiKey>, k: string): Words => (own(table, k) ? { k: table[k] } as Txt : { generic: k });
/** A tree id cut to what the window shows. */
export const shortTree = (tree: string | null): string | null => (tree ? tree.slice(0, TREE_CHARS) : null);

/** A check that ran and failed, and whose result counts (not moved while it ran, not waiting, not cancelled). */
export const failed = (c: CheckFact): boolean => c.not_run == null && !c.ok && !c.inconclusive;
/** Whether a failing check is the task's own regression (D4; the window's copy of evidence::own_regression, for the
 *  chips' and the seal's tones): a check of the work item, one that passed when the task started or earlier in it, or
 *  one whose runner counts more failures than at the start. With another writer in the folder none is. */
export function ownRegression(c: CheckFact, foreign: boolean): boolean {
  if (!failed(c) || foreign) return false;
  return c.item || c.baseline === 'passed' || c.passed_in_task || (c.baseline_failed != null && c.counts != null && c.counts.failed > c.baseline_failed);
}

/** The state's words (Appendix B): with its count where it has one; a state the window does not know by its id. */
export function stateText(v: Verdict): Words {
  switch (v.state) {
    case 'gaps': return { k: 'ev.state.gaps', p: { n: v.gaps } };
    case 'declared': return { k: 'ev.state.declared', p: { n: v.declared?.open.length ?? 0 } };
    case 'preexisting': {
      const fails = v.checks.filter(failed);
      const unknown = fails.filter((c) => c.baseline === 'unknown').length;
      return unknown ? { k: 'ev.state.unknown_start', p: { n: unknown } } : { k: 'ev.state.preexisting', p: { n: fails.length } };
    }
    default: return word(STATE_KEY, v.state);
  }
}
/** The headline (§5.2 item 2): the state, and with items for the user's look their count. */
export function headline(v: Verdict): Words {
  const s = stateText(v);
  return v.attention > 0 ? { k: 'ev.headline.attention', p: { state: 'generic' in s ? s.generic : s, n: v.attention } } : s;
}
/** The verdict's tone: attention turns any state amber, so a passed verdict with attention is never green. */
export const verdictTone = (v: Verdict): Tone => (v.attention > 0 ? 'attn' : own(STATE_TONE, v.state) ? STATE_TONE[v.state] : 'attn');

/** The seal's three arcs (§5.2 item 1): checks, code (the scan) and calls (the tool record), each in its own result's tone. */
export function sealArcs(v: Verdict | null): Seal {
  if (!v) return { checks: 'hollow', code: 'hollow', calls: 'hollow' };
  const foreign = v.foreign.length > 0;
  const ran = v.checks.filter((c) => c.not_run == null);
  const checks: ArcTone = !ran.length ? 'hollow'
    : ran.some((c) => ownRegression(c, foreign)) ? 'block'
      : ran.some((c) => c.flaky || c.inconclusive || (failed(c) && (foreign || c.baseline === 'unknown'))) ? 'attn'
        : ran.some(failed) ? 'mute' : 'ok';
  // a turn that changed nothing and inherits nothing has no change to read and no calls to judge
  const empty = v.state === 'no_change' && !v.inherited;
  const code: ArcTone = empty || v.scan === 'unavailable' || v.scan === 'no_git' ? 'hollow'
    : v.gaps > 0 ? 'block'
      : v.hits.some((h) => h.mode === 'escalate' || (h.mode === 'block' && h.intended != null)) || v.tests_changed.length > 0 ? 'attn' : 'ok';
  const calls: ArcTone = empty || v.cut ? 'hollow' : v.edit_errors.length > 0 || v.text_tool_call ? 'block' : 'ok';
  return { checks, code, calls };
}
/** How the seal moves while the core gathers (§5.2 item 1): the whole ring in the gate lane, the checks arc alone after the stop. */
export const sealMotion = (p: { gate?: EvidenceProgress | null; after?: EvidenceProgress | null }): 'all' | 'checks' | null => (p.gate ? 'all' : p.after ? 'checks' : null);

/** A check chip's look (§5.2 item 2): its tone, its mark, the baseline badge of a failing one, the clock of an after-stop one. */
export type ChipLook = { tone: Tone; mark: 'pass' | 'fail' | 'wait' | 'none'; badge: CheckFact['baseline'] | null; clock: boolean };
export function checkLook(c: CheckFact, v: Verdict): ChipLook {
  if (c.not_run === 'after') return { tone: 'mute', mark: 'wait', badge: null, clock: true };
  if (c.not_run) return { tone: 'mute', mark: 'none', badge: null, clock: false };
  if (c.inconclusive) return { tone: 'attn', mark: 'none', badge: null, clock: false };
  if (c.ok) return { tone: c.flaky ? 'attn' : 'ok', mark: 'pass', badge: null, clock: false };
  const foreign = v.foreign.length > 0;
  const tone: Tone = ownRegression(c, foreign) ? 'block' : foreign || c.baseline === 'unknown' ? 'attn' : 'mute';
  return { tone, mark: 'fail', badge: c.baseline, clock: false };
}
/** Why a check has no result, in words (Appendix B); `budget` names the gate budget. */
export function notRunText(n: NotRun, budget: Shown | string): Txt {
  switch (n) {
    case 'budget': return { k: 'ev.check.not_run.budget', p: { s: budget } };
    case 'after': return { k: 'ev.check.not_run.after' };
    case 'skipped': return { k: 'ev.check.not_run.skipped' };
    case 'cancelled': return { k: 'ev.check.not_run.cancelled' };
    case 'unavailable': return { k: 'ev.check.not_run.unavailable' };
  }
}
/** A check chip's tooltip (§5.2 item 2): what ran on which files, by whom, then the facts that apply. `ms`: the
 *  duration as the language writes it; `budget`: the gate budget, for a check the budget left out. */
export function checkTip(c: CheckFact, ms: string, budget: Shown | string): Txt[] {
  const out: Txt[] = [];
  if (c.not_run == null) out.push({ k: 'ev.check.tip', p: { check: c.id, ms, tree: shortTree(c.tree) ?? '—' } }, { k: 'ev.by_core' });
  out.push({ k: CHECK_KIND_KEY[c.kind] ?? 'ev.check.kind.unit' });
  if (c.counts) out.push({ k: 'ev.check.counts', p: { passed: c.counts.passed, failed: c.counts.failed } });
  if (failed(c)) out.push({ k: BASELINE_KEY[c.baseline] });
  if (c.item) out.push({ k: 'ev.check.item' });
  if (c.lane === 'after' && c.not_run == null) out.push({ k: 'ev.check.lane.after' });
  if (c.flaky) out.push({ k: 'ev.check.flaky' });
  if (c.inconclusive) out.push({ k: 'ev.check.moved' });
  if (c.not_run) out.push(notRunText(c.not_run, budget));
  return out;
}
/** The chips that fold into one below `TWO_COLUMNS_PX` (§5.2 item 2): n checks, ok passed. */
export const foldText = (v: Verdict): Txt => ({ k: 'ev.checks.fold', p: { n: v.checks.length, ok: v.checks.filter((c) => c.not_run == null && c.ok).length } });
/** Checks still waiting for the after-stop lane (`ev.after.running`). */
export const afterWaiting = (v: Verdict): number => v.checks.filter((c) => c.not_run === 'after').length;

/** A hit's kind in words (§5.2 item 4): the user's removed work and a test-config change by their rule, a removed block
 *  with its line count, the rest by kind. */
export function hitName(h: Hit): Words {
  if (own(RULE_KEY, h.rule)) return { k: RULE_KEY[h.rule] } as Txt;
  if (h.kind === 'removed') return { k: 'ev.kind.removed_lines', p: { n: removedLines(h) } };
  if (h.kind === 'flag') {
    const why = h.rule.slice(FLAG_RULE.length);
    return { k: own(FLAG_KEY, why) ? FLAG_KEY[why] : KIND_KEY.flag } as Txt;
  }
  return word(KIND_KEY, h.kind);
}
/** The line count of a removed block: its excerpt is "−N" (§2.2). */
export const removedLines = (h: Hit): number => Number(h.excerpt.replace(/\D/g, '')) || 0;
/** What a hit row shows in its excerpt's frame: repository text, the command of a `destructive` hit, or a removed block's
 *  count; a flag's hit has none (its excerpt is the core's data, `flagMatch`). */
export const hitExcerpt = (h: Hit): string | null => (h.kind === 'flag' || !h.excerpt ? null : h.excerpt);
// A glob's prefix for a name in any folder (policy.rs `glob_match`), as the lock files' globs start (worktree.rs `LOCKFILES`).
export const ANY_FOLDER = '**/';
/** The glob a flag's path matched, shown as data beside its reason; null where it says nothing the row's place does not: the
 *  path itself, `path:line`, or the path's own file name in any folder. */
export function flagMatch(h: Hit): string | null {
  if (h.kind !== 'flag') return null;
  const said = [h.path, `${h.path}:${h.line}`, `${ANY_FOLDER}${h.path.slice(h.path.lastIndexOf('/') + 1)}`];
  return said.includes(h.excerpt) ? null : h.excerpt;
}
/** What else a hit row says (§5.2 item 4): a line this agent's edits did not write; a line the agent declared intended. */
export function hitTags(h: Hit): Txt[] {
  const out: Txt[] = [];
  if (!h.by_agent) out.push({ k: 'ev.kind.not_by_agent' });
  if (h.intended != null) out.push({ k: 'ev.kind.intended' });
  return out;
}

/** Hits by the sheet's sections: `gaps`, attributed block-mode hits not declared intended; `look`, escalate hits and
 *  block-mode lines this agent's edits did not write or that it declared intended; `hints`, advise hits. In a pipeline
 *  every line is the stage's own (§2.2 `by_agent`), so the same rule sorts an attempt's hits (§5.3). */
const bySection = (hits: readonly Hit[]) => ({
  gaps: hits.filter((h) => h.mode === 'block' && h.by_agent && h.intended == null),
  look: hits.filter((h) => h.mode === 'escalate' || (h.mode === 'block' && (!h.by_agent || h.intended != null))),
  hints: hits.filter((h) => h.mode === 'advise'),
});

/** The sheet's sections (§5.2 item 4), each shown only when not empty. `gaps`: attributed block-mode hits; `look`:
 *  escalate hits and lines declared intended, with the existing tests changed, failures with an unknown start, flaky
 *  checks and the folder's other writers; `hints`: advise hits. */
export type Sections = {
  gaps: Hit[]; textCall: boolean; editErrors: ToolErr[]; refused: ToolErr[];
  look: Hit[]; tests: string[]; unknownStart: CheckFact[]; flaky: CheckFact[]; foreign: string[];
  declared: string[]; hints: Hit[]; blocked: BlockedReport | null;
};
export function sections(v: Verdict): Sections {
  const s = bySection(v.hits);
  return {
    gaps: s.gaps,
    textCall: v.text_tool_call, editErrors: v.edit_errors, refused: v.refused,
    look: s.look,
    tests: v.tests_changed,
    unknownStart: v.checks.filter((c) => failed(c) && c.baseline === 'unknown'),
    flaky: v.checks.filter((c) => c.flaky),
    foreign: v.foreign,
    declared: v.declared?.open ?? [],
    hints: s.hints,
    blocked: v.blocked,
  };
}
/** A verdict a later stop took over because nothing changed (`inherited`, the same files) follows the one it took when that one
 *  is updated after it (the after-stop lane's result can come after the next stop): the files' facts are the source's (its
 *  state, items, checks, tests changed, whether its checks were skipped); its own turn, stop, decision and pushes stay. */
export const followSource = (heir: Verdict, src: Verdict): Verdict => ({
  ...heir, state: src.state, gaps: src.gaps, attention: src.attention, checks: src.checks, hits: src.hits, tests_changed: src.tests_changed, skipped: src.skipped,
});
/** The record holds nothing at all (no check ran and nothing was found, say a turn that changed nothing): the sheet says so in
 *  one quiet line rather than leave its column empty under its title. */
export function recordEmpty(v: Verdict): boolean {
  const s = sections(v);
  return !v.checks.length && !s.textCall && !s.blocked && [s.gaps, s.editErrors, s.refused, s.look, s.tests, s.unknownStart, s.flaky, s.foreign, s.declared, s.hints].every((x) => !x.length);
}
/** The rules with two or more hits in a list: their section header offers the bulk actions (§5.2 item 4). */
export function bulkRules(hits: readonly Hit[]): { rule: string; n: number }[] {
  const by = new Map<string, number>();
  for (const h of hits) by.set(h.rule, (by.get(h.rule) ?? 0) + 1);
  return [...by].filter(([, n]) => n >= 2).map(([rule, n]) => ({ rule, n }));
}
/** The items for the user's look, in the sheet's order, by their kind's words: the attention chip names the first. */
export function attentionKinds(v: Verdict): Words[] {
  const s = sections(v);
  return [
    ...s.look.map(hitName),
    ...s.tests.map((): Txt => ({ k: 'ev.kind.tests_changed' })),
    ...s.unknownStart.map((): Txt => ({ k: 'ev.kind.unknown_start' })),
    ...s.flaky.map((): Txt => ({ k: 'ev.check.flaky' })),
  ];
}
/** The attention chip (§5.2 item 2): the first item's kind and the count, amber. */
export function attentionChip(v: Verdict): Txt | null {
  const first = attentionKinds(v)[0];
  if (v.attention <= 0 || !first) return null;
  return { k: 'ev.attention.chip', p: { kind: 'generic' in first ? first.generic : first, n: v.attention } };
}

/** Cited records on the line (§5.2 item 2): `ok` counts those the core resolved to a result on the current files. */
export function citesText(v: Verdict): Txt | null {
  if (!v.cites.length) return null;
  return { k: 'ev.cites', p: { n: v.cites.length, ok: v.cites.filter((c) => c.check != null && c.fresh).length } };
}
/** The claims' count in the sheet's said column (D16: shown, never decisive). */
export const claimsText = (v: Verdict): Txt | null => (v.claims.length ? { k: 'ev.claims.count', p: { said: v.claims.length, backed: v.claims.filter((c) => c.backing === 'backed').length } } : null);
/** A cited record's chip (§5.2 item 4): a result on the current files, on older ones, or one the core never issued. */
export function citeLook(c: Cite): { text: Txt; tone: Tone } {
  if (c.check == null) return { text: { k: 'ev.cite.unknown' }, tone: 'mute' };
  const tone: Tone = !c.fresh ? 'attn' : c.ok ? 'ok' : 'block';
  return { text: c.fresh ? { k: 'ev.cite.fresh', p: { check: c.check } } : { k: 'ev.cite.stale', p: { check: c.check } }, tone };
}
/** The agent's message cut where its cited ids and its claims stand (§5.2 item 4), for inline chips and dots. A claim
 *  carries the pieces of its quote in `inner`, so a record cited inside it is a chip there too. A claim whose quote is
 *  not found in the text is left for the list under it. Claims that overlap keep the earlier one. */
export type Piece = { text: string; cite?: number };
export type Segment = Piece | { text: string; claim: number; inner: Piece[] };
export function markText(text: string, cites: readonly Cite[], claims: readonly Claim[]): Segment[] {
  const claimAt = claims.map((c, i) => ({ at: c.quote ? text.indexOf(c.quote) : -1, end: 0, claim: i }))
    .filter((m) => m.at >= 0).map((m) => ({ ...m, end: m.at + claims[m.claim].quote.length }))
    .sort((a, b) => a.at - b.at || b.end - a.end);
  const out: Segment[] = [];
  let pos = 0;
  for (const m of claimAt) {
    if (m.at < pos) continue;
    out.push(...citesIn(text.slice(pos, m.at), cites));
    out.push({ text: text.slice(m.at, m.end), claim: m.claim, inner: citesIn(text.slice(m.at, m.end), cites) });
    pos = m.end;
  }
  out.push(...citesIn(text.slice(pos), cites));
  return out;
}
/** A piece of the message cut where the cited ids stand in it. */
function citesIn(text: string, cites: readonly Cite[]): Piece[] {
  const marks: { at: number; end: number; cite: number }[] = [];
  cites.forEach((c, i) => { for (let at = text.indexOf(c.id); at >= 0 && c.id; at = text.indexOf(c.id, at + c.id.length)) marks.push({ at, end: at + c.id.length, cite: i }); });
  marks.sort((a, b) => a.at - b.at || b.end - a.end);
  const out: Piece[] = [];
  let pos = 0;
  for (const m of marks) {
    if (m.at < pos) continue;
    if (m.at > pos) out.push({ text: text.slice(pos, m.at) });
    out.push({ text: text.slice(m.at, m.end), cite: m.cite });
    pos = m.end;
  }
  if (pos < text.length) out.push({ text: text.slice(pos) });
  return out;
}
/** Claims whose quote the text does not hold: listed under the message. */
export const looseClaims = (text: string, claims: readonly Claim[]): number[] => claims.map((c, i) => (c.quote && text.includes(c.quote) ? -1 : i)).filter((i) => i >= 0);

/** A push in the conversation (§5.2 item 3): its title, the gate lane's or the after-stop lane's. */
export const pushTitle = (n: number, cap: number, after: boolean): Txt => (after ? { k: 'ev.push.after', p: { n, cap } } : { k: 'ev.push.title', p: { n, cap } });
/** The blocking items a push named, as chips (§5.2 item 3): own regressions by check id, gaps by path and line, failed
 *  edits by path, a tool call written as text. `text` is data (an id, a path), `tip` the kind in words. */
export type PushChip = { text: string | null; tip: Words; tone: Tone };
export function pushChips(v: Verdict): PushChip[] {
  const foreign = v.foreign.length > 0;
  return [
    ...v.checks.filter((c) => ownRegression(c, foreign)).map((c): PushChip => ({ text: c.id, tip: { k: 'ev.state.failing' }, tone: 'block' })),
    ...sections(v).gaps.map((h): PushChip => ({ text: `${h.path}:${h.line}`, tip: hitName(h), tone: 'attn' })),
    ...v.edit_errors.map((e): PushChip => ({ text: e.target, tip: { k: 'ev.section.edit_errors' }, tone: 'attn' })),
    ...(v.text_tool_call ? [{ text: null, tip: { k: 'ev.kind.text_tool_call' }, tone: 'attn' } as PushChip] : []),
  ];
}
/** The line of a stop let through at the cap (§5.2 item 3): `ev.push.cap_reached`. */
export const capReached = (v: Verdict): boolean => v.decision === 'allow' && v.cap > 0 && v.pushes >= v.cap && !v.released && (v.state === 'failing' || v.state === 'gaps');
/** What the task spent after the first stop of the message, when it pushed (§5.2 item 2). */
/** What the pushes of the message cost (`ev.spend_after`): shown once there were pushes, but not as nothing on the verdict whose
 *  own push went after the stop (its continuation is the next turn, whose line carries the figure; the step 6 check). */
export const spendAfter = (v: Verdict): Shown | null => (v.pushes > 0 && v.spent_after_first_usd != null && !(v.after_push && v.spent_after_first_usd === 0) ? { f: 'usd', v: v.spent_after_first_usd } : null);
/** Why a verdict is unchecked (§5.2 item 2): skipped; no checks (the core's own notice when the folder is too large for a
 *  snapshot); else the checks at the stop did not finish. */
export function uncheckedWhy(v: Verdict): 'skipped' | 'no_checks' | 'gate_failed' {
  if (v.skipped) return 'skipped';
  return v.checks.length ? 'gate_failed' : 'no_checks';
}
/** Whether the footer offers 「退回给 agent」 (§5.2 item 4). */
export const canSendBack = (v: Verdict): boolean => v.decision === 'allow' && SEND_BACK_STATES.includes(v.state);

/** The task's header between turns (§5.2 item 6): 「等你回复 · 检查通过」, the state alone (the line under it counts what is
 *  for the user's look), in the verdict's tone, so attention still turns it amber. */
export const headBetween = (v: Verdict): { text: Txt; tone: Tone } => {
  const s = stateText(v);
  return { text: { k: 'ev.head.between', p: { state: 'generic' in s ? s.generic : s } }, tone: verdictTone(v) };
};
/** An ended task's orb (§5.2 item 6): `ok` only for passed with nothing for the user's look; amber for unfinished work and
 *  any attention; neutral otherwise, and for a task without a verdict (unchecked work is never green). */
export function endedOrb(v: Verdict | null): 'ok' | 'attn' | 'idle' {
  if (!v) return 'idle';
  if (v.attention > 0 || v.state === 'gaps' || v.state === 'failing' || v.state === 'declared' || v.state === 'blocked') return 'attn';
  return v.state === 'passed' ? 'ok' : 'idle';
}

/** The number of a turn item (1-based) as the core counts `turn_end` events: every turn item counts, held, interrupted and
 *  background-started ones included (§5.7). */
export function turnNumber(items: readonly { type: string }[], index: number): number {
  let n = 0;
  for (let i = 0; i <= index; i++) if (items[i].type === 'turn') n++;
  return n;
}
/** The verdict a turn's line shows: its newest stop (1 and up), else the verdict of a cut turn (stop 0, `cut`). */
export function verdictOfTurn(vs: readonly Verdict[], turn: number): Verdict | null {
  let best: Verdict | null = null;
  for (const v of vs) {
    if (v.turn !== turn || (v.stop === 0 && !v.cut)) continue;
    if (!best || v.stop > best.stop || (best.stop === 0 && v.stop > 0)) best = v;
  }
  return best;
}
/** The task's newest verdict that a line shows (for the header, the orb and the composer's footer). */
export const lastVerdict = (vs: readonly Verdict[]): Verdict | null => vs.reduce<Verdict | null>((a, v) => (!a || v.at_ms >= a.at_ms ? v : a), null);
/** A runtime has a settle gate unless its capabilities say `none` (R§2.1); a task without capabilities is Claude Code's. */
export const nativeSettle = (caps: { settle?: { kind?: string } } | null | undefined): boolean => caps?.settle?.kind !== 'none';

/** The composer's preview line (§5.2 item 7), from `evidence_preview`: the turn-end checks by lane with the budget; every
 *  check after the stop on a runtime without a settle gate, with what that means; none; or observe. `join` writes a list
 *  in the language shown. `add`: the line offers to add a check (the project has none). */
export type PreviewLine = { lines: Txt[]; add: boolean };
export function previewLine(p: EvidencePreview | null, join: (xs: string[]) => string, project: boolean): PreviewLine | null {
  if (!project) return { lines: [{ k: 'ev.preview.no_checks' }], add: false };
  if (!p) return null;
  const turn = p.checks.filter((c) => c.turn !== false);
  if (!turn.length) return { lines: [{ k: 'ev.preview.no_checks' }], add: true };
  if (p.gate === 'observe') return { lines: [{ k: 'ev.preview.observe' }], add: false };
  if (p.settle === 'none') return { lines: [{ k: 'ev.preview.after_checks', p: { list: join(turn.map((c) => c.id)) } }, { k: 'ev.preview.no_settle' }], add: false };
  const gate = turn.filter((c) => c.lane === 'gate'), after = turn.filter((c) => c.lane === 'after');
  const lines: Txt[] = [];
  if (gate.length) lines.push({ k: 'ev.preview.turn_checks', p: { list: join(gate.map((c) => c.id)), budget: { f: 'duration', v: p.budget_s * 1000 } } });
  if (after.length) lines.push({ k: 'ev.preview.after_checks', p: { list: join(after.map((c) => c.id)) } });
  return { lines, add: false };
}
/** The scaffold suggestion beside the composer's switch (D15): the words the core found. The suggestion never turns it on. */
export const scaffoldSuggest = (p: EvidencePreview | null, join: (xs: string[]) => string): Txt | null => (p?.scaffold_words.length ? { k: 'ev.scaffold.suggest', p: { words: join(p.scaffold_words) } } : null);

/** The project's turn-end column (§5.2 item 8), one row per check: on or off (null until the preview says, when the
 *  project keeps the default), the lane it runs in, and the kind that keeps it off by default (only while the default
 *  applies). The setup check is never listed by the preview, and is off unless the project names it. */
export type ProjectRow = { id: string; on: boolean | null; lane: Lane | null; kindOff: CheckKind | null; setup: boolean };
export function projectRows(checks: readonly Check[], setup: string | null | undefined, turnChecks: readonly string[] | null | undefined, p: EvidencePreview | null): ProjectRow[] {
  return checks.map((c) => {
    const e = p?.checks.find((x) => x.id === c.id) ?? null;
    const isSetup = c.id === setup;
    const on = turnChecks ? turnChecks.includes(c.id) : isSetup ? false : e ? e.turn !== false : null;
    return { id: c.id, on, lane: e?.lane ?? null, kindOff: !turnChecks && on === false && e ? e.kind : null, setup: isSetup };
  });
}
/** The project's turn-end checks after a switch: every row's state written out, so the project keeps its own list. */
export const toggledTurnChecks = (rows: readonly ProjectRow[], id: string): string[] => rows.filter((r) => (r.id === id ? !r.on : r.on)).map((r) => r.id);

/** A level's reason (§4.9, Appendix B `ev.level.why.*`): a measured metric by its name, its value and its threshold. */
export function levelWhy(w: LevelWhy): Words {
  switch (w.kind) {
    case 'cold_start': return { k: 'ev.level.why.cold', p: { n: w.n, min: w.n_min } };
    case 'clean': return { k: 'ev.level.why.clean', p: { n: w.n } };
    case 'pinned': return { k: 'ev.level.why.pinned', p: { level: { k: LEVEL_KEY[w.level] } } };
    case 'measured': {
      const m = own(METRIC, w.metric) ? METRIC[w.metric] : null;
      const as = (x: number): Shown => ({ f: m?.as ?? 'num', v: x });
      return { k: 'ev.level.why.measured', p: { metric: m ? { k: m.k } as Txt : w.metric, value: as(w.value), threshold: as(w.threshold) } };
    }
  }
  return { generic: (w as { kind: string }).kind };
}

/** A blocked report's kind in words (§5.2 item 5, §5.3): the check or the path it names (`reference`), as data. */
export function blockedKindText(kind: BlockedKind, reference: string): Words {
  if (kind === 'check_failed_before') return { k: BLOCKED_KEY.check_failed_before, p: { check: reference } };
  if (kind === 'test_conflict') return { k: BLOCKED_KEY.test_conflict, p: { path: reference } };
  return word(BLOCKED_KEY, kind);
}

// ================================================================ pipelines (§5.3; W2)
// A run's record carries step 6's evidence per attempt (§2.3 `AttemptEvidence`), the implementer's own account of its
// hand-in (status, open items, intended lines, follow-ups: agent text) and the user's dismissals. A run without any
// evidence comes from an older core: its new surfaces stay hidden (§5.1).

/** Whether a run carries step 6's records: an attempt with evidence. */
export const runHasEvidence = (attempts: readonly Attempt[]): boolean => attempts.some((a) => a.evidence != null);
/** What the user chose for a hit of a run: its dismissal's reason (§2.3 `Run.dismissed`), or none. */
export const dismissedAs = (dismissed: readonly Dismissal[], id: string): DismissReason | undefined => dismissed.find((d) => d.hit === id)?.reason;
/** The forced Apply's sentence on a red run (§4.6): the unfinished parts left in the final change when they alone make it
 *  red (`gaps`, their count), else failing checks. One catalog sentence either way, never catalog text joined to a literal. */
export const forceText = (gaps: number | null): Txt => (gaps != null ? { k: 'ev.force.gaps', p: { n: gaps } } : { k: 'ev.force.failing' });
/** An attempt's hits by the sheet's sections, with the existing tests it changed (§5.3). */
export const attemptSections = (e: AttemptEvidence): { gaps: Hit[]; look: Hit[]; tests: string[]; hints: Hit[] } => ({ ...bySection(e.hits), tests: e.tests_changed });
/** The unfinished parts among `hits` (block mode, not declared intended): those still open, and those the user kept
 *  (「先留着」); a false alarm counts as neither. */
export function gapCount(hits: readonly Hit[], dismissed: readonly Dismissal[]): { open: number; kept: number } {
  const gaps = bySection(hits).gaps;
  return { open: gaps.filter((h) => !dismissedAs(dismissed, h.id)).length, kept: gaps.filter((h) => dismissedAs(dismissed, h.id) === 'accepted').length };
}

/** What the implementer declared on handing in (§2.3 `Status`, absent in older records: complete), as its word. */
export const STATUS_KEY = {
  complete: 'ev.run.status.complete', partial: 'ev.run.status.partial', blocked: 'ev.run.status.blocked',
} as const satisfies Record<ChangeStatus, UiKey>;
/** A change's declared status in words and tone (complete is only its word: neutral), or null for another kind of body. */
export function statusText(b: Body): { text: Words; tone: Tone } | null {
  if (b.kind !== 'change') return null;
  const s = b.status ?? 'complete';
  if (s === 'partial') return { text: { k: 'ev.run.status.partial', p: { n: b.open?.length ?? 0 } }, tone: 'attn' };
  return { text: word(STATUS_KEY, s), tone: s === 'complete' ? 'mute' : 'attn' };
}
/** The implementer's last hand-in: the latest implement attempt's change (its open items and follow-ups are agent text). */
export function lastChange(attempts: readonly Attempt[]): Extract<Body, { kind: 'change' }> | null {
  const b = [...attempts].reverse().find((a) => a.kind === 'implement' && a.artifact?.body.kind === 'change')?.artifact?.body;
  return b?.kind === 'change' ? b : null;
}

/** The fail-to-pass fact (§4.8, §5.3): whether the new tests fail on the old code, worded apart for a compile or import
 *  failure, changed dependencies and inline tests. Distinguishing is `ok`; not distinguishing, `attn`; no comparison, neutral. */
export function f2pText(f: F2p): { text: Words; tone: Tone } {
  switch (f.outcome) {
    case 'distinguishes': return { text: { k: 'ev.run.f2p.yes', p: { n: f.checks.filter((c) => c.failed_overlay != null && c.failed_overlay > (c.failed_base ?? 0)).length } }, tone: 'ok' };
    case 'compile_only': return { text: { k: 'ev.run.f2p.compile', p: { n: f.checks.filter((c) => !c.ok_overlay && c.failed_overlay == null).length } }, tone: 'attn' };
    case 'nothing': return { text: { k: 'ev.run.f2p.no' }, tone: 'attn' };
    case 'env_mismatch': return { text: { k: 'ev.run.f2p.env' }, tone: 'mute' };
    case 'not_applicable': return { text: { k: 'ev.run.f2p.na' }, tone: 'mute' };
  }
  return { text: { generic: (f as { outcome: string }).outcome }, tone: 'attn' };
}
/** The run's latest fail-to-pass fact (the verdict card's, §5.3), or null when no attempt has one (M6.5 not there, or it
 *  never ran). */
export const lastF2p = (attempts: readonly Attempt[]): F2p | null => [...attempts].reverse().find((a) => a.evidence?.f2p)?.evidence?.f2p ?? null;

/** The verdict card's gaps (§5.3), from the grade's issues: those left in the final change (red) and those the user kept
 *  (amber). */
export function runGaps(issues: readonly { kind: string }[]): { remain: number; accepted: number } {
  const n = (kind: string) => (issues.find((i) => i.kind === kind) as { n: number } | undefined)?.n ?? 0;
  return { remain: n('gaps_remain'), accepted: n('gaps_accepted') };
}
/** The final change's unfinished parts as rows (§5.3): the patch's block-mode hits not declared intended. */
export const patchGaps = (p: PatchInfo | null): Hit[] => bySection(p?.hits ?? []).gaps;

/** The custody ledger's evidence cell (§5.3): an attempt that writes, with evidence, counts its unfinished parts (but the
 *  false alarms) and the open items it declared; null (drawn as —) for any other attempt. */
export function ledgerCell(a: Attempt, dismissed: readonly Dismissal[]): { gaps: number; open: number } | null {
  if (!a.evidence || (a.kind !== 'implement' && a.kind !== 'test')) return null;
  const g = gapCount(a.evidence.hits, dismissed);
  const b = a.artifact?.body;
  return { gaps: g.open + g.kept, open: b?.kind === 'change' ? b.open?.length ?? 0 : 0 };
}
/** An attempt's seal (§5.3: the ledger's 12 px glyph and the band's): `checks` from the core's check after it (a failure
 *  or a regression it caused: block; one that failed at the base too: neutral; changed files while it ran: amber), `code`
 *  from the scan's hits (open gaps: block; kept gaps, escalate hits, intended lines, existing tests changed: amber; a scan
 *  that could not run: hollow), `calls` from how it stopped (sent back or reminded before it handed in, or the core put
 *  back what it wrote outside its scope: amber; still running: hollow). */
export function attemptArcs(a: Attempt, v: Verify | undefined, dismissed: readonly Dismissal[]): Seal {
  const e = a.evidence;
  const checks: ArcTone = !v ? 'hollow' : v.regressed.length || v.failed.length ? 'block' : v.checks.some((c) => c.moved) ? 'attn' : v.checks.some((c) => !c.ok) ? 'mute' : 'ok';
  let code: ArcTone = 'hollow';
  if (e && e.scan !== 'unavailable' && e.scan !== 'no_git') {
    const g = gapCount(e.hits, dismissed);
    const look = bySection(e.hits).look.length > 0 || e.tests_changed.length > 0;
    code = g.open ? 'block' : g.kept || look ? 'attn' : 'ok';
  }
  const calls: ArcTone = !a.end ? 'hollow' : (e?.stop_pushes ?? 0) > 0 || a.nudged || a.reverted.length > 0 ? 'attn' : 'ok';
  return { checks, code, calls };
}

/** The receipt (§5.2 item 4): plain text in the language shown, for a commit message or a PR. Each value goes through
 *  the catalog's guard, so a hidden character in a path shows as ⟦U+…⟧. */
export function receipt(v: Verdict, task: string, i: { t: (k: UiKey, p?: Record<string, unknown>) => string; fmt: Fmt }): string {
  const t = i.t;
  const ran = v.checks.filter((c) => c.not_run == null);
  const lines = [
    t('ev.receipt.title', { task, turn: v.turn }),
    t('ev.receipt.checks', { list: i.fmt.list(ran.map((c) => `${c.id} ${c.ok ? '✓' : '✗'} ${i.fmt.elapsed(c.ms)} · ${t(LANE_KEY[c.lane])}`)) }),
    t('ev.receipt.gaps', { n: v.gaps }),
    ...(v.tests_changed.length ? [t('ev.receipt.tests_changed', { list: i.fmt.list(v.tests_changed) })] : []),
    ...(v.tree ? [t('ev.receipt.tree', { tree: shortTree(v.tree) })] : []),
  ];
  return lines.join('\n');
}
/** The tag of a user message the core wrote from a verdict (`by`), or null for any other message. */
export const sentTagKey = (by: string | undefined): UiKey | null => (by && own(SENT_TAG, by) ? SENT_TAG[by] : null);
/** The thread targets of a sheet (§5.2 item 4): each cite (`cite:i`) and claim (`claim:i`) to the check row behind it
 *  (`check:<id>`), found by the check's id or by the record id its result carried. */
export function threadTargets(v: Verdict): Record<string, string> {
  const to = (by: string | null): string | null => {
    const c = by ? v.checks.find((x) => x.id === by || x.record === by) : undefined;
    return c ? `check:${c.id}` : null;
  };
  const out: Record<string, string> = {};
  v.cites.forEach((c, i) => { const t = to(c.check); if (t) out[`cite:${i}`] = t; });
  v.claims.forEach((c, i) => { const t = to(c.by); if (t) out[`claim:${i}`] = t; });
  return out;
}
/** Whether a piece of the sheet is lit by what is hovered: a source by itself or by its target, a target by itself or by
 *  any source that reaches it (§5.6: either end highlights both). */
export const threadLit = (hot: string | null, self: string, targets: Record<string, string>): boolean =>
  hot != null && (hot === self || targets[hot] === self || targets[self] === hot);

// ================================================================ reliability and rules (§5.4; W3)
// The ledger's figures per runtime, provider, model and effort (M6.4 `model_reliability`), and the rules as the core holds
// them (`evidence_rules`). A key below `n_min` shows counts only, never a rate (§4.9). Levels and pins are per runtime and
// model, so with every runtime chosen the fold shows the metrics only.

/** The models of a service the reliability section lists: its own list, then any the ledger holds that it no longer lists. */
export const relModels = (listed: readonly string[], rows: readonly ReliabilityRow[], provider: string): string[] =>
  [...new Set([...listed, ...rows.filter((r) => r.provider === provider).map((r) => r.model)])];
/** The runtimes that ran a model, or hold its pin, in the ledger's order (the fold's runtime chips). */
export const relRuntimes = (rows: readonly ReliabilityRow[]): string[] => [...new Set(rows.map((r) => r.runtime))];
/** The efforts recorded for one runtime of the model, or for any (`runtime` null), in the order of the levels; an effort
 *  the window does not know comes last (the fold's effort chips). */
export function relEfforts(rows: readonly ReliabilityRow[], runtime: string | null): string[] {
  const seen = new Set(rows.flatMap((r) => (r.effort != null && (runtime == null || r.runtime === runtime) ? [r.effort] : [])));
  return [...EFFORTS.filter((e) => seen.has(e)), ...[...seen].filter((e) => !isEffort(e))];
}
/** An effort chip's words: step 5's name, or an effort the window does not know by its id. */
export const effortWords = (e: string): Words => (isEffort(e) ? { k: effortNameKey(e) } : { generic: e });
/** Each runtime's level for the model's key, for the fold's closed line. */
export const relLevels = (rows: readonly ReliabilityRow[]): { runtime: string; level: Level }[] =>
  rows.filter((r) => r.effort == null).map((r) => ({ runtime: r.runtime, level: r.level.level }));

/** What the fold shows for one choice: the key's units and metrics, summed over the runtimes when every runtime is chosen
 *  (`runtime` null), else that runtime's row, which carries its level and pin. `effort` null: the model's key. Null when
 *  the ledger holds nothing for the choice. */
export type RelView = { n: number; n_min: number; metrics: Record<string, MetricCount>; row: ReliabilityRow | null };
export function relView(rows: readonly ReliabilityRow[], runtime: string | null, effort: string | null): RelView | null {
  const of = rows.filter((r) => (runtime == null || r.runtime === runtime) && r.effort === effort);
  if (!of.length) return null;
  const metrics: Record<string, MetricCount> = {};
  for (const r of of) {
    for (const [id, m] of Object.entries(r.metrics)) {
      const a = metrics[id];
      metrics[id] = a ? { ...a, k: a.k + m.k, n: a.n + m.n, days: a.days.map((d, i) => ({ k: d.k + m.days[i].k, n: d.n + m.days[i].n })) } : m;
    }
  }
  return { n: of.reduce((s, r) => s + r.n, 0), n_min: of[0].n_min, metrics, row: runtime == null ? null : of[0] };
}
/** Below n_min the fold shows counts only, never a rate (§4.9). */
export const relFew = (v: RelView | null): boolean => !v || v.n < v.n_min;

/** A metric's value: `per` × k / n (a share, or a rate per 100 calls); null when nothing was counted. */
export const metricValue = (m: MetricCount): number | null => (m.n ? (m.per * m.k) / m.n : null);
/** A metric's tone, in the seal's (§5.4): above its promote threshold `block` (it holds the model to strict), not below its
 *  demote threshold `attn`, else `ok`; a metric only shown is `attn` once it counts one. Below n_min, or with nothing
 *  counted, no judgement: `hollow`. */
export function metricTone(m: MetricCount, few: boolean): ArcTone {
  const v = metricValue(m);
  if (few || v == null) return 'hollow';
  if (m.promote == null || m.demote == null) return m.k > 0 ? 'attn' : 'ok';
  return v > m.promote ? 'block' : v >= m.demote ? 'attn' : 'ok';
}
/** The metrics in the fold's order: the known ones as `METRIC_ORDER` lists them, then any of a newer core, by id. */
export const metricIds = (metrics: Record<string, MetricCount>): string[] => [...METRIC_ORDER.filter((id) => own(metrics, id)), ...Object.keys(metrics).filter((id) => !own(METRIC, id))];
/** A metric's row (§5.4): its name, `k of n`, its value (none below n_min: a share in percent, a rate per 100 calls with
 *  `RATE_DECIMALS`, as its `per` says) and its tone. */
export function metricRow(id: string, m: MetricCount, few: boolean): { name: Words; count: Txt; value: Shown | null; tone: ArcTone } {
  const def = own(METRIC, id) ? METRIC[id] : null;
  const v = metricValue(m);
  const k = 10 ** RATE_DECIMALS;
  return {
    name: def ? { k: def.k } as Txt : { generic: id },
    count: { k: 'ev.metric.n', p: { k: m.k, n: m.n } },
    value: few || v == null ? null : m.per === 1 ? { f: 'percent', v } : { f: 'num', v: Math.round(v * k) / k },
    tone: metricTone(m, few),
  };
}
/** The 30-day sparkline (§5.4), a bar a day, drawn in the seal's tones: its height a share of the tallest day or of the
 *  promote threshold, whichever is higher (`line`: where that threshold stands, null without one); a day without units has
 *  no bar (null). */
export function sparkBars(m: MetricCount): { bars: ({ h: number; tone: ArcTone } | null)[]; line: number | null } {
  const vals = m.days.map((d) => metricValue({ ...m, k: d.k, n: d.n }));
  const top = Math.max(m.promote ?? 0, ...vals.map((x) => x ?? 0));
  return {
    bars: vals.map((x, i) => (x == null ? null : { h: top ? x / top : 0, tone: metricTone({ ...m, k: m.days[i].k, n: m.days[i].n }, false) })),
    line: m.promote == null || !top ? null : m.promote / top,
  };
}
const ARC_RANK: Record<ArcTone, number> = { hollow: 0, mute: 1, ok: 1, attn: 2, block: 3 };
/** A model's seal: each arc the worst tone of its metrics (`METRIC.arc`); below n_min every arc is hollow. */
export function modelArcs(v: RelView | null): Seal {
  const arcs: Seal = { checks: 'hollow', code: 'hollow', calls: 'hollow' };
  if (!v || relFew(v)) return arcs;
  for (const [id, m] of Object.entries(v.metrics)) {
    const arc = own(METRIC, id) ? METRIC[id].arc : null;
    const tone = metricTone(m, false);
    if (arc && ARC_RANK[tone] > ARC_RANK[arcs[arc]]) arcs[arc] = tone;
  }
  return arcs;
}

/** A level's badge (§5.4): its name, amber when strict. */
export const levelBadge = (l: Level): { text: Txt; tone: Tone } => ({ text: { k: LEVEL_KEY[l] }, tone: l === 'strict' ? 'attn' : 'mute' });
/** What strict costs (`ev.level.cost`): its send-backs per message; nothing for standard. */
export const levelCost = (s: Strictness): Txt | null => (s.level === 'strict' ? { k: 'ev.level.cost', p: { n: s.knobs.stop_pushes } } : null);
/** The pin's choices (§5.4's `.seg`), in order. */
export const PIN_KEY = { auto: 'ev.rel.pin.auto', standard: 'ev.rel.pin.standard', strict: 'ev.rel.pin.strict' } as const satisfies Record<Pin, UiKey>;
export const PINS = Object.keys(PIN_KEY) as Pin[];
/** The model popover's line (§5.4): in this project, the stops judged and the send-backs; nothing recorded is 0 and 0. */
export const relChip = (row: ReliabilityRow | null): Txt => ({ k: 'ev.rel.chip', p: { n: row?.stops ?? 0, sent: row?.sent ?? 0 } });

/** A rule's modes (§2.1), in the `.seg`'s order. */
export const MODE_KEY = { block: 'ev.rules.mode.block', escalate: 'ev.rules.mode.escalate', advise: 'ev.rules.mode.advise', off: 'ev.rules.mode.off' } as const satisfies Record<EvMode, UiKey>;
export const MODES = Object.keys(MODE_KEY) as EvMode[];
/** A rule's kind in words: by its own id where the catalog names it, else by its kind; one the window does not know by its id. */
export const ruleKind = (r: Pick<RuleRow, 'id' | 'kind'>): Words => (own(RULE_KEY, r.id) ? { k: RULE_KEY[r.id] } as Txt : word(KIND_KEY, r.kind));
/** A rule's measured column (§5.4): its third-party rate (`num` writes the number), its precision on the labeled corpus,
 *  and per project the precision of its dismissals once enough hits were shown there. */
export function ruleMeasured(r: RuleRow, num: (x: number) => string): { rate: Txt | null; corpus: Txt | null; projects: { project: string; text: Txt }[] } {
  const pct = (x: number) => Math.round(x * 100);
  return {
    rate: r.rate == null ? null : { k: 'ev.rules.rate', p: { per100k: num(r.rate) } },
    corpus: r.corpus ? { k: 'ev.rules.precision', p: { pct: pct(r.corpus.precision), n: r.corpus.n } } : null,
    projects: r.projects.flatMap((p) => (p.precision == null ? [] : [{ project: p.project, text: { k: 'ev.rules.precision', p: { pct: pct(p.precision), n: p.shown } } as Txt }])),
  };
}
/** Where a rule acts otherwise than the table says (§5.4): turned off in a project (`ev.rules.off_here`), or made advise
 *  there by its dismissals (`ev.rules.demoted`, which turns the row amber); each with a way back. A mode the user set
 *  there undoes a demotion. */
export type RuleHere = { project: string; k: 'ev.rules.demoted' | 'ev.rules.off_here' };
export function ruleHere(r: RuleRow): RuleHere[] {
  return r.projects.flatMap((p): RuleHere[] => (p.mode === 'off' ? [{ project: p.project, k: 'ev.rules.off_here' }] : p.demoted && p.mode == null ? [{ project: p.project, k: 'ev.rules.demoted' }] : []));
}
/** The rules page's numbers (§5.4): each where the effective table holds it, where the override writes it, its label and
 *  the field's limits (a level's send-backs at least 1 and at most the ceiling; seconds as the project's budget field). */
export type RulesNumber = { id: string; label: Txt; path: readonly string[]; get: (v: RulesView) => number; rule: (v: RulesView) => NumRule };
const pushes = (v: RulesView): NumRule => ({ min: 1, max: v.limits.stop_pushes_ceiling, integer: true, step: 1 });
export const RULES_NUMBERS: readonly RulesNumber[] = [
  ...(['stop_pushes', 'stage_stop_pushes'] as const).flatMap((knob) => (['standard', 'strict'] as const).map((level): RulesNumber => ({
    id: `${level}.${knob}`, label: { k: `ev.rules.${knob}`, p: { level: { k: LEVEL_KEY[level] } } }, path: ['strictness', 'levels', level, knob], get: (v) => v.levels[level][knob], rule: pushes,
  }))),
  { id: 'gate_budget_s', label: { k: 'ev.rules.budget' }, path: ['limits', 'gate_budget_s'], get: (v) => v.limits.gate_budget_s, rule: () => GATE_BUDGET_RULE },
  { id: 'stop_margin_s', label: { k: 'ev.rules.margin' }, path: ['limits', 'stop_margin_s'], get: (v) => v.limits.stop_margin_s, rule: () => GATE_BUDGET_RULE },
];
/** The override with one value set at `path`: objects merged key by key, as the core lays the file over its table (§2.1). */
export function withOverlay(o: Record<string, unknown>, path: readonly string[], value: unknown): Record<string, unknown> {
  const [head, ...rest] = path;
  return { ...o, [head]: rest.length ? withOverlay((o[head] ?? {}) as Record<string, unknown>, rest, value) : value };
}
/** Whether the page has an override to restore the built-in rules from. */
export const hasOverlay = (v: RulesView): boolean => Object.keys(v.overlay).length > 0;

// ================================================================ loops and compaction (§5.5; W4)

/** The core's brief went in the `compacted` reply, before the next model call (§4.12): on a runtime that takes context
 *  after a compaction. Elsewhere it goes with the next message the core composes, and its carried note says so. */
export const briefInReply = (caps: RuntimeCaps | null | undefined): boolean => caps?.compaction_context === 'native';

/** The loop card's line (§5.5), by the signal's kind as M6.6 sends it: `repeat` names the runtime's own tool, `paging` the
 *  path read, `same_failure` neither; a kind of a newer core by its id. */
export function loopText(s: LoopSignal): Words {
  switch (s.kind) {
    case 'repeat': return { k: 'ev.loop.repeat', p: { tool: s.tool, n: s.n } };
    case 'same_failure': return { k: 'ev.loop.same_failure', p: { n: s.n } };
    case 'paging': return { k: 'ev.loop.paging', p: { path: s.path, n: s.n } };
    default: return { generic: (s as { kind: string }).kind };
  }
}
/** The loop card's ways on (§4.11, §5.5), while the card is the task's news (the task takes messages, and none came since):
 *  「给个提示」 then always; 「换模型」 where the dock's model control is there and the runtime switches models; 「打断」 while
 *  the dock offers the interrupt (the agent is at work and the task does not hold). */
export type LoopActs = { hint: boolean; model: boolean; stop: boolean };
export function loopActs(items: readonly { type: string }[], index: number, o: { live: boolean; dock: boolean; modelSwitch: boolean; working: boolean }): LoopActs {
  const news = o.live && !items.slice(index + 1).some((x) => x.type === 'user');
  return { hint: news, model: news && o.dock && o.modelSwitch, stop: news && o.dock && o.working };
}
/** The divider's words (§5.5): both token counts, compact; without either, that the context was compacted. */
export const compactedText = (pre: number | null, post: number | null): Txt =>
  (pre != null && post != null ? { k: 'ev.compacted', p: { from: { f: 'compact', v: pre }, to: { f: 'compact', v: post } } } : { k: 'ev.compacted.nocount' });
/** A carried note's words (§5.5), by what went with the message. */
export const CARRIED_KEY = { loop: 'ev.carried.loop', brief: 'ev.carried.brief' } as const satisfies Record<'loop' | 'brief', UiKey>;
