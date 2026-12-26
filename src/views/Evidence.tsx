// Step 6, evidence over claims: the window's surfaces for plain tasks (docs/anti-laziness-spec.md §5.2): the seal, the
// evidence line in both lanes, the push stitch, the sheet with the agent's words beside the core's records, the blocked
// and declared cards, the manifest card, the composer's preview line and scaffold switch, and the project's turn-end
// checks; the loop card, the compaction divider and the carried note (§5.5). The words are the catalog's (ev.*); the pure
// parts are src/evidence.ts; the styles src/evidence.css.
//
// The core's records are the app's voice. The agent's words appear only inside its own frame (`Said`), and every model or
// repository string (quotes, excerpts, notes, open items, the push's text) is plain text, its hidden characters marked.
import {
  ArrowUpRight, Ban, Check, ChevronRight, Clock3, Copy, CornerDownLeft, Ellipsis, Flag, FoldVertical, FolderSearch, IterationCcw, Lightbulb, ListChecks, ListRestart, MessageSquareWarning, Paperclip,
  Quote, Repeat2, RotateCcw, ScanSearch, ShieldCheck, Sparkles, Square, Undo2, X,
} from 'lucide-react';
import {
  createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject,
} from 'react';
import {
  api, type Attempt, type AttemptEvidence, type BlockedWhy, type Check as ProjectCheck, type CheckFact, type Cite, type Claim, type DismissReason, type DismissTarget, type EvidencePreview,
  type Hit, type LoopSignal, type Project, type Run, type Strictness, type ToolErr, type Verdict,
} from '../api';
import {
  afterWaiting, attemptArcs, attemptSections, attentionChip, BACKING_KEY, BACKING_TONE, BASELINE_KEY, blockedKindText, bulkRules, canSendBack, capReached, CARRIED_KEY, CHECK_KIND_KEY, checkLook,
  checkTip, citeLook, citesText, CLAIM_KEY, claimsText, compactedText, COPIED_MS, dismissedAs, f2pText, flagMatch, foldText, GATE_BUDGET_RULE, headline, hitExcerpt, hitName, hitTags, LANE_KEY,
  lastChange, lastF2p, ledgerCell, LEVEL_KEY, levelWhy, looseClaims, loopText, markText, patchGaps, previewLine, projectRows, pushChips, notRunText, pushTitle, receipt, recordEmpty,
  removedLines, runGaps, scaffoldSuggest, sealArcs,
  sections, sentTagKey, shortTree, spendAfter, statusText, threadLit, threadTargets, toggledTurnChecks, uncheckedWhy, verdictTone,
  type ArcTone, type Piece, type ProjectRow,
  type Seal, type Tone, type Words,
} from '../evidence';
import '../evidence.css';
import { useI18n } from '../i18n/react';
import type { Msg, Shown, Txt, UiKey } from '../i18n/types';
import { betweenTurns, dismissals, isLive, type Item, type TaskView } from '../state';
import { Tip } from '../tip';
import { composing, NumField, Switch } from '../ui';
import { causeText, namedText } from '../runinfo';
import { Plain } from './Controls';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

// ================================================================ the task's evidence context

/** What the task view gives its evidence surfaces: the task, how to say a refusal, how to open the change view at a
 *  line, the gate budget the core uses (for a check the budget left out), and whether its runtime has a settle gate. */
export type EvidenceEnv = {
  task: TaskView; onError: (m: string) => void; onViewChange: (path: string, line: number) => void;
  budget: Shown | string; native: boolean;
};
export const EvidenceCtx = createContext<EvidenceEnv | null>(null);
const useEnv = () => useContext(EvidenceCtx);

/** A descriptor, or a kind the window has no words for: its id in mono, in the attn tone (W0's generic rendering). */
function W({ w }: { w: Words }) {
  const { tx } = useI18n();
  return 'generic' in w ? <Plain className="ev-generic mono" text={w.generic} /> : <>{tx(w)}</>;
}
const say = (tx: (d: Txt) => string, w: Words) => ('generic' in w ? w.generic : tx(w));

// ================================================================ the seal

/** The arcs' start angles: three arcs of 120° less a 3° gap, the first from the top (§5.6). */
const ARC_GAP_DEG = 3;
const ARCS: (keyof Seal)[] = ['checks', 'code', 'calls'];
const SEAL_R = 9;
function arcPath(i: number): string {
  const a0 = -90 + i * 120 + ARC_GAP_DEG / 2, a1 = a0 + 120 - ARC_GAP_DEG;
  const p = (a: number) => [12 + SEAL_R * Math.cos((a * Math.PI) / 180), 12 + SEAL_R * Math.sin((a * Math.PI) / 180)].map((x) => x.toFixed(3)).join(' ');
  return `M ${p(a0)} A ${SEAL_R} ${SEAL_R} 0 0 1 ${p(a1)}`;
}
const ARC_PATHS = ARCS.map((_, i) => arcPath(i));

/** The evidence seal (§5.2 item 1): checks, code and calls, each arc in its own result's tone, hollow without evidence. While
 *  the core gathers the ring turns in the aurora, in the after-stop lane only the checks arc; with reduced motion it
 *  pulses instead. Decorative: the headline beside it says the state in words. */
export function EvidenceSeal({ v, arcs, size = 16, motion = null }: { v?: Verdict | null; arcs?: Seal; size?: number; motion?: 'all' | 'checks' | null }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const a = arcs ?? sealArcs(v ?? null);
  // the strokes stay 2 px at every size (§5.6)
  const sw = (2 * 24) / size;
  const arc = (k: keyof Seal, i: number) => {
    const turning = motion === 'all' || (motion === 'checks' && k === 'checks');
    const tone: ArcTone = a[k];
    return (
      <g key={k} className={cx(turning && 'ev-seal-turn')}>
        <path d={ARC_PATHS[i]} className={`ev-arc a-${turning ? 'aurora' : tone}`} strokeWidth={tone === 'hollow' && !turning ? sw / 2 : sw} stroke={turning ? `url(#ev-au-${id})` : undefined} />
      </g>
    );
  };
  return (
    <svg className={cx('ev-seal', motion && 'moving')} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" data-arcs={ARCS.map((k) => a[k]).join(',')}>
      <defs>
        <linearGradient id={`ev-au-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--aurora-1)' }} /><stop offset="0.55" style={{ stopColor: 'var(--aurora-2)' }} /><stop offset="1" style={{ stopColor: 'var(--aurora-3)' }} />
        </linearGradient>
      </defs>
      <circle cx="12" cy="12" r={SEAL_R} className="ev-track" strokeWidth={sw} />
      {ARCS.map(arc)}
    </svg>
  );
}

// ================================================================ the agent's frame

/** The agent's words (§5.1): only inside this frame, labelled as the agent's and not checked. */
export function Said({ children, className }: { children: ReactNode; className?: string }) {
  const { t } = useI18n();
  return (
    <div className={cx('ev-said', className)}>
      <span className="ev-said-label">{t('ev.sheet.said.label')}</span>
      <div className="ev-said-body">{children}</div>
    </div>
  );
}

// ================================================================ the evidence line

/** A check as a chip (§5.2 item 2): its id, its mark and duration; a failing one with its baseline badge; one that waits for
 *  the after-stop lane with a small clock (turning while it runs). The tooltip says what ran on which files, by whom. */
/** A check's chip; it opens the sheet on the check's own row (§5.2 item 4). */
function CheckChip({ c, v, i, running, onOpen }: { c: CheckFact; v: Verdict; i: number; running: boolean; onOpen: (row: string) => void }) {
  const { t, tx, fmt } = useI18n();
  const env = useEnv();
  const look = checkLook(c, v);
  const tip = checkTip(c, fmt.elapsed(c.ms), env?.budget ?? '—').map((d) => tx(d));
  return (
    <Tip lines={tip} side="down">
      {(d) => (
        <button type="button" className={`ev-chip t-${look.tone}`} aria-describedby={d} style={{ '--ev-i': i } as CSSProperties} data-check={c.id} onClick={() => onOpen(`check:${c.id}`)}>
          {look.mark === 'pass' && <Check size={11} strokeWidth={2.6} aria-hidden="true" />}
          {look.mark === 'fail' && <X size={11} strokeWidth={2.6} aria-hidden="true" />}
          {look.clock && <Clock3 size={11} className={cx(running && 'ev-clock-turn')} aria-hidden="true" />}
          <Plain className="mono" text={c.id} />
          {c.not_run == null && <span className="ev-chip-ms">{fmt.elapsed(c.ms)}</span>}
          {look.badge && <span className={`ev-base b-${look.badge}`} aria-label={t(BASELINE_KEY[look.badge])} />}
        </button>
      )}
    </Tip>
  );
}

/** The turn's own figures beside the line: its time and what it cost (dim). */
export type TurnMeta = { duration_ms?: number | null; spend?: number | null };

/** The evidence line (§5.2 item 2): it replaces a plain task's turn line. One row: the seal and the headline, the check
 *  chips (folded into one below 600 px), the attention chip, cited records, the pushes, the turn's time and cost, the
 *  chevron. Under it, when they apply, the reason a verdict is unchecked, an inherited result, the cap reached and scaffold
 *  mode. The sheet opens under it. */
export function EvidenceLine({ v, meta, defaultOpen = false, notice }: { v: Verdict; meta?: TurnMeta; defaultOpen?: boolean; notice?: Msg | null }) {
  const { t, tx, fmt, msg, err } = useI18n();
  const env = useEnv();
  const [open, setOpen] = useState(defaultOpen);
  const sheetId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  // a chip opens the sheet on its own row (§5.2 item 4); `n` brings the row into view again on a second click
  const [row, setRow] = useState<{ key: string; n: number } | null>(null);
  const openAt = (key: string) => { setOpen(true); setRow((r) => ({ key, n: (r?.n ?? 0) + 1 })); };
  useEffect(() => {
    if (!open || !row) return;
    [...(sheetRef.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])].find((x) => x.dataset.row === row.key)?.scrollIntoView({ block: 'nearest' });
  }, [open, row]);
  const task = env?.task;
  const after = task?.evidenceProgress.after ?? null;
  const waiting = afterWaiting(v);
  const running = !!after && waiting > 0;
  const tone = verdictTone(v);
  const att = attentionChip(v);
  const cites = citesText(v);
  const spend = spendAfter(v);
  const unchecked = v.state === 'unchecked' ? uncheckedWhy(v) : null;
  const latest = !!task && task.verdicts[task.verdicts.length - 1] === v;
  const skip = () => { if (task) api.skipStopChecks(task.id).catch((e) => env?.onError(err(e))); };
  const scaffoldOff = () => { if (task) api.setScaffold(task.id, false).catch((e) => env?.onError(err(e))); };
  const motion = running ? 'checks' as const : null;
  const fold = useFold(v, String(running) + String(latest));
  const notes: ReactNode[] = [];
  if (unchecked === 'no_checks' && notice) notes.push(<span key="u">{msg(notice)}</span>);
  else if (unchecked) notes.push(<span key="u">{t(`ev.unchecked.${unchecked}` as UiKey)}</span>);
  if (unchecked === 'no_checks' && !notice) notes.push(<AddCheck key="add" v={v} />);
  if (v.inherited) notes.push(<span key="i">{t('ev.inherited')}</span>);
  if (capReached(v)) notes.push(<span key="c" className="attn-text">{t('ev.push.cap_reached', { cap: v.cap })}</span>);
  if (v.scaffold) notes.push(<span key="s" className="ev-scaffold-on">{t('ev.scaffold.on')}{task && isLive(task.state) && <Switch checked onChange={scaffoldOff} label={t('ev.scaffold.switch')} />}</span>);
  return (
    <div className={`ev-unit t-${tone}`} data-state={v.state}>
      <div ref={fold.ref} className={cx(`ev-line t-${tone}`, Array.from({ length: fold.step }, (_, i) => `f${i + 1}`).join(' '))}>
        <EvidenceSeal v={v} motion={motion} />
        <span className="ev-headline"><W w={headline(v)} /></span>
        {running && <span className="ev-after"><span className="spin sm" aria-hidden="true" />{t('ev.after.running', { n: waiting })}</span>}
        {running && latest && <button type="button" className="ev-skip" onClick={skip}>{t('ev.skip.btn')}</button>}
        {v.checks.length > 0 && (
          <span className="ev-chips">
            {v.checks.map((c, i) => <CheckChip key={c.id} c={c} v={v} i={i} running={running && after?.check === c.id} onOpen={openAt} />)}
          </span>
        )}
        {v.checks.length > 0 && <span className="ev-fold" title={tx(foldText(v))}>{tx(foldText(v))}</span>}
        {att && <button type="button" className="ev-attn" onClick={() => setOpen(true)} aria-controls={sheetId}>{tx(att)}</button>}
        {cites && <span className="ev-cites">{tx(cites)}</span>}
        {v.pushes > 0 && <span className="ev-pushes"><RotateCcw size={11} aria-hidden="true" />{t('ev.pushes', { n: v.pushes, cap: v.cap })}</span>}
        {spend && <span className="ev-spend dim">{t('ev.spend_after', { usd: spend })}</span>}
        <span className="grow" />
        <span className="ev-meta dim">
          {meta?.duration_ms != null && <span>{fmt.elapsed(meta.duration_ms)}</span>}
          {meta?.spend != null && <span>{fmt.usd(meta.spend)}</span>}
        </span>
        <button type="button" className="ev-chev icon-btn" aria-expanded={open} aria-controls={sheetId} aria-label={say(tx, headline(v))} onClick={() => setOpen((x) => !x)}>
          <ChevronRight size={14} className={cx('chev', open && 'open')} aria-hidden="true" />
        </button>
      </div>
      {notes.length > 0 && <div className="ev-notes">{notes}</div>}
      {v.state === 'blocked' && v.blocked && <BlockedBody v={v} />}
      {v.state === 'declared' && <DeclaredBody v={v} />}
      <div id={sheetId} ref={sheetRef}>{open && <EvidenceSheet v={v} />}</div>
    </div>
  );
}

/** The steps a line takes where it does not fit (evidence.css `f1` to `f5`). */
const FOLD_STEPS = 5;
/** The line does not wrap (§5.2 item 2): where it does not fit, its parts give way one step at a time (evidence.css). The
 *  fewest steps it needs are found by trying them from none, again whenever its width, its fonts or its words change (the
 *  language, the after-stop lane running: `shown`). Each step is measured at the line's natural width (`max-content`), so
 *  what may shrink at the last step cannot make an earlier one look as if it fits. */
function useFold(v: Verdict, shown: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const put = (k: number) => { for (let i = 1; i <= FOLD_STEPS; i++) el.classList.toggle(`f${i}`, i <= k); };
    const fit = () => {
      put(0);
      const room = el.clientWidth;
      el.style.width = 'max-content';
      let k = 0;
      while (k < FOLD_STEPS && el.offsetWidth > room + 1) put(++k);
      el.style.width = '';
      setStep(k);
    };
    fit();
    // a font that finishes loading after the first measure changes every width without changing the line's own
    document.fonts.addEventListener('loadingdone', fit);
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    const mo = new MutationObserver(fit);
    mo.observe(el, { childList: true, characterData: true, subtree: true });
    return () => { document.fonts.removeEventListener('loadingdone', fit); ro.disconnect(); mo.disconnect(); };
  }, [v, shown]);
  return { ref, step };
}

/** The add-check button of an unchecked line (§5.2 item 2): opens the project's Checks tab. */
function AddCheck({ v }: { v: Verdict }) {
  const { t, fmt, err } = useI18n();
  const go = useContext(OpenChecks);
  const env = useEnv();
  const project = useContext(TaskProject);
  // the checks the project's files suggest (suggest_checks), offered inline once per project (§5.2 item 2): by the first
  // unchecked line shown, again whenever that line is drawn again
  const owner = `${env?.task.id}:${v.turn}:${v.stop}`;
  const [sugg, setSugg] = useState<ProjectCheck[] | null>(null);
  const [added, setAdded] = useState(false);
  useEffect(() => {
    if (!project || project.checks.length || (suggestOwner.get(project.id) ?? owner) !== owner) return;
    suggestOwner.set(project.id, owner);
    const asked = suggestions.get(project.id) ?? api.suggestChecks(project.root);
    suggestions.set(project.id, asked);
    let gone = false;
    asked.then((x) => { if (!gone) setSugg(x); }).catch(() => { if (!gone) setSugg([]); });
    return () => { gone = true; };
  }, [project?.id, owner]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = () => {
    if (!project || !sugg) return;
    api.saveProject({ ...project, checks: [...project.checks, ...sugg] }).then(() => setAdded(true)).catch((e) => env?.onError(err(e)));
  };
  if (sugg?.length && !added) {
    return (
      <>
        <span>{t('ev.unchecked.suggest', { list: fmt.list(sugg.map((c) => c.command)) })}</span>
        <button type="button" className="linkbtn" onClick={add}>{t('ev.unchecked.add_suggested.btn')}</button>
      </>
    );
  }
  return go && !added ? <button type="button" className="linkbtn" onClick={go}>{t('ev.unchecked.add_check.btn')}</button> : null;
}
/** Which unchecked line offers a project's suggested checks (task, turn and stop), and what suggest_checks answered:
 *  once per project, while the app runs. */
const suggestOwner = new Map<string, string>();
const suggestions = new Map<string, Promise<ProjectCheck[]>>();
/** The task view's way to the project's Checks tab, where it has a project. */
export const OpenChecks = createContext<(() => void) | null>(null);
/** The task's project, for the checks its files suggest. */
export const TaskProject = createContext<Project | null>(null);

/** While the gate lane runs (§5.2 item 2): 「Secure ADE 正在检查…」 with 「这次不查了」, and after a push in this message
 *  「不再退回」. A runtime without a settle gate has no gate lane, so this never shows there. */
export function MeasuringLine({ task, pushed }: { task: TaskView; pushed: boolean }) {
  const { t, err } = useI18n();
  const env = useEnv();
  const [released, setReleased] = useState(false);
  const skip = () => api.skipStopChecks(task.id).catch((e) => env?.onError(err(e)));
  const release = () => api.releasePush(task.id).then(() => setReleased(true)).catch((e) => env?.onError(err(e)));
  return (
    <div className="ev-unit t-aurora ev-measuring" role="status">
      <div className="ev-line t-aurora">
        <EvidenceSeal motion="all" />
        <span className="ev-headline shimmer">{t('ev.state.measuring')}</span>
        <span className="grow" />
        {pushed && !released && <button type="button" className="ev-skip" onClick={release}>{t('ev.push.release.btn')}</button>}
        <button type="button" className="ev-skip" onClick={skip}>{t('ev.skip.btn')}</button>
      </div>
    </div>
  );
}

/** A turn that did not end completed (§5.2 item 2): step 5's turn line stays; beside it the scan's gaps and 「现在检查」. */
export function CutRow({ v }: { v: Verdict | null }) {
  const { t } = useI18n();
  return (
    <div className="ev-cutrow">
      {v && v.gaps > 0 && <span className="ev-cut">{t('ev.cut', { n: v.gaps })}</span>}
      <CheckNow />
    </div>
  );
}
/** 「现在检查」: a verdict without a stop (§4.5); refused while a check runs or the agent works. */
function CheckNow({ className = 'linkbtn' }: { className?: string }) {
  const { t, err } = useI18n();
  const env = useEnv();
  const [busy, setBusy] = useState(false);
  if (!env) return null;
  const run = () => { setBusy(true); api.evidenceCheckNow(env.task.id).catch((e) => env.onError(err(e))).finally(() => setBusy(false)); };
  return <button type="button" className={className} disabled={busy} onClick={run}><ScanSearch size={12} aria-hidden="true" />{t('ev.check_now.btn')}</button>;
}

// ================================================================ the push stitch

/** One push, where it happened (§5.2 item 3): an amber rail from the agent's last message to the continuation, drawn
 *  downward when it appears; ↺ the push and its count, the blocking items as chips, 「不再退回」; and the exact text the
 *  agent received, behind a disclosure, in mono. A stage task's push carries its text only. */
export function PushStitch({ it, task }: { it: Extract<Item, { type: 'push' }>; task: TaskView }) {
  const { t, tx, err } = useI18n();
  const env = useEnv();
  const [said, setSaid] = useState(false);
  const [released, setReleased] = useState(false);
  const saidId = useId();
  const v = it.turn != null ? task.verdicts.find((x) => x.turn === it.turn && x.stop === it.stop) ?? null : null;
  const chips = v ? pushChips(v) : [];
  // the newest push of the task, while it works on it: the message can still be released
  const last = [...task.items].reverse().find((x) => x.type === 'push') === it;
  const live = isLive(task.state) && !betweenTurns(task) && last && it.turn != null;
  const done = released || task.verdicts.some((x) => x.released && it.turn != null && x.turn >= it.turn);
  const release = () => api.releasePush(task.id).then(() => setReleased(true)).catch((e) => env?.onError(err(e)));
  return (
    <div className={cx('ev-stitch', it.after && 'after')} data-push={it.n}>
      <span className="ev-rail" aria-hidden="true" />
      <div className="ev-stitch-body">
        <div className="ev-stitch-row">
          <Undo2 size={13} className="ev-stitch-ic" aria-hidden="true" />
          <span className="ev-stitch-title">{tx(pushTitle(it.n, it.cap, it.after))}</span>
          {chips.map((c, i) => (
            <Tip key={i} lines={[say(tx, c.tip)]} side="down">
              {(d) => <span className={`ev-chip t-${c.tone}`} tabIndex={0} aria-describedby={d}>{c.text != null ? <Plain className="mono" text={c.text} /> : <W w={c.tip} />}</span>}
            </Tip>
          ))}
          <span className="grow" />
          {done ? <span className="ev-released">{t('ev.push.released')}</span> : live && <button type="button" className="ev-skip" onClick={release}>{t('ev.push.release.btn')}</button>}
        </div>
        {it.reason != null && (
          <>
            <button type="button" className="ev-said-btn linkbtn" aria-expanded={said} aria-controls={saidId} onClick={() => setSaid((x) => !x)}>
              <ChevronRight size={12} className={cx('chev', said && 'open')} aria-hidden="true" />{t('ev.push.said.btn')}
            </button>
            <div id={saidId}>{said && <pre className="ev-told"><Plain text={it.reason} /></pre>}</div>
          </>
        )}
      </div>
    </div>
  );
}

/** A user message the core wrote from a verdict at the user's word (§5.2 item 4): the user's note, tagged, and the exact
 *  text the agent received behind a disclosure. */
export function SentBack({ it }: { it: Extract<Item, { type: 'user' }> }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const id = useId();
  const tag = sentTagKey(it.by);
  return (
    <div className="msg-user ev-sent">
      {it.note ? <div className="bubble"><Plain text={it.note} /></div> : null}
      <span className={cx('ev-sent-tag', it.by === 'reject' && 'reject')}><CornerDownLeft size={11} aria-hidden="true" />{tag && t(tag)}</span>
      <button type="button" className="ev-said-btn linkbtn" aria-expanded={open} aria-controls={id} onClick={() => setOpen((x) => !x)}>
        <ChevronRight size={12} className={cx('chev', open && 'open')} aria-hidden="true" />{t('ev.push.said.btn')}
      </button>
      <div id={id} className="ev-sent-told">{open && <pre className="ev-told"><Plain text={it.text} /></pre>}</div>
    </div>
  );
}

// ================================================================ the blocked and declared cards

/** The blocked card's body (§5.2 item 5): the kind, the proof (checked by the core, with the seal's checks arc, or the
 *  agent's word), the agent's note in its frame. The message box is the user's way on: it takes the focus. */
function BlockedBody({ v }: { v: Verdict }) {
  const { t } = useI18n();
  const b = v.blocked!;
  const env = useEnv();
  const latest = !!env && env.task.verdicts[env.task.verdicts.length - 1] === v;
  useEffect(() => {
    if (!latest || !env || !betweenTurns(env.task) || document.activeElement !== document.body) return;
    document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus({ preventScroll: true });
  }, [latest]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="ev-card t-attn" data-card="blocked">
      {b.kind === 'check_failed_before' && <div className="ev-card-title">{t('ev.blocked.done_but_failing', { check: b.reference })}</div>}
      <BlockedRows kind={<W w={blockedKindText(b.kind, b.reference)} />} proof={b.proof} note={b.note} />
    </div>
  );
}
/** A blocked report's rows (§5.2 item 5, §5.3): its kind; the proof, checked by Secure ADE (with the seal's checks arc) or
 *  the agent's word; the agent's note in its frame. */
function BlockedRows({ kind, proof, note }: { kind: ReactNode; proof: BlockedWhy['proof']; note: string | null }) {
  const { t } = useI18n();
  return (
    <>
      <div className="ev-card-row"><MessageSquareWarning size={13} aria-hidden="true" /><span>{kind}</span></div>
      <div className={cx('ev-card-row', proof === 'verified' ? 'ok' : 'mute')}>
        {proof === 'verified' ? <EvidenceSeal arcs={{ checks: 'ok', code: 'hollow', calls: 'hollow' }} size={14} /> : <Flag size={12} aria-hidden="true" />}
        <span>{t(proof === 'verified' ? 'ev.blocked.verified' : 'ev.blocked.unverified')}</span>
      </div>
      {note && <Said><Plain text={note} /></Said>}
    </>
  );
}
/** The declared card's body (§5.2 item 5): the agent's open items in its frame, and 「退回给 agent」. */
function DeclaredBody({ v }: { v: Verdict }) {
  const open = v.declared?.open ?? [];
  return (
    <div className="ev-card t-attn" data-card="declared">
      {open.length > 0 && <Said><ul className="ev-open">{open.map((x, i) => <li key={i}><Plain text={x} /></li>)}</ul></Said>}
      <SendBackFoot v={v} only="send" />
    </div>
  );
}

// ================================================================ the sheet

/** The agent's final message of a verdict's turn, as the window holds it: the main agent's last text before the turn's
 *  line (or, for a verdict made without a stop, before its own line). */
function finalText(task: TaskView, v: Verdict): string | null {
  let turn = 0, end = task.items.length;
  for (let i = 0; i < task.items.length; i++) {
    const x = task.items[i];
    if (x.type === 'turn' && ++turn === v.turn) { end = i; break; }
    if (x.type === 'evidence' && x.turn === v.turn && x.stop === v.stop) { end = i; break; }
  }
  for (let i = end - 1; i >= 0; i--) {
    const x = task.items[i];
    if (x.type === 'text' && !x.sub) return x.text;
    if (x.type === 'user') break;
  }
  return null;
}

/** The evidence sheet (§5.2 item 4): what the agent said beside what Secure ADE recorded, in two columns from 600 px of
 *  width (one below), with a thread from each cited record and each claim to the record behind it; the rows' dismissals;
 *  the receipt; and, between turns, 「退回给 agent」 and 「其实没好」. */
export function EvidenceSheet({ v, text: textProp }: { v: Verdict; text?: string | null }) {
  const { t, tx, fmt, locale } = useI18n();
  const env = useEnv();
  const task = env?.task ?? null;
  const tone = verdictTone(v);
  const text = textProp !== undefined ? textProp : task ? finalText(task, v) : null;
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const [hot, setHot] = useState<string | null>(null);
  const cols = useRef<HTMLDivElement>(null);
  const s = sections(v);
  const copy = () => {
    const out = receipt(v, task?.name ?? '', { t: t as (k: UiKey, p?: Record<string, unknown>) => string, fmt });
    const said = (how: 'ok' | 'failed') => { setCopied(how); window.setTimeout(() => setCopied(null), COPIED_MS); };
    // the system may refuse the clipboard (a browser without the permission, a window without the focus): the button says so
    void navigator.clipboard.writeText(out).then(() => said('ok'), () => said('failed'));
  };
  const when = t('ev.sheet.when', { time: new Date(v.at_ms).toLocaleTimeString(locale), tree: shortTree(v.tree) ?? '—' });
  const targets = threadTargets(v);
  const threads = useThreads(cols, v, hot, targets);
  return (
    <section className={`ev-sheet glass t-${tone}`} data-sheet="">
      <header className="ev-sheet-head">
        <EvidenceSeal v={v} size={24} />
        <div className="ev-sheet-title">
          <div className="ev-headline"><W w={headline(v)} /></div>
          <div className="ev-when dim">{when}</div>
        </div>
        {/* the two actions go together: on a narrow sheet they wrap as one, to the right */}
        <span className="ev-sheet-acts">
          {env && <CheckNow className="btn sm ghost" />}
          <button type="button" className="btn sm ghost" onClick={copy}>{copied === 'ok' ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}{t(copied === 'ok' ? 'ev.copied' : copied === 'failed' ? 'ev.copy.failed' : 'ev.copy.btn')}</button>
        </span>
      </header>
      <div className="ev-cols" ref={cols}>
        <div className="ev-col">
          <div className="ev-col-title">
            {t('ev.sheet.said.title')}{claimsText(v) && <span className="dim">{tx(claimsText(v)!)}</span>}
            {/* its claims carry the mark of a compaction in the message (§4.12): they may rest on the runtime's own summary */}
            {v.after_compaction && <span className="ev-tag ev-aftercomp"><FoldVertical size={11} aria-hidden="true" />{t('ev.after_compaction')}</span>}
          </div>
          <Said className="ev-final">{text != null ? <SaidText text={text} v={v} lit={(k) => threadLit(hot, k, targets)} onHot={setHot} /> : null}</Said>
          {text != null && looseClaims(text, v.claims).map((i) => <ClaimLine key={i} c={v.claims[i]} i={i} v={v} lit={(k) => threadLit(hot, k, targets)} onHot={setHot} />)}
          {v.mentioned_unchanged.length > 0 && <PathList title={t('ev.mentions.unchanged')} paths={v.mentioned_unchanged} />}
          {v.changed_unmentioned.length > 0 && <PathList title={t('ev.mentions.unmentioned')} paths={v.changed_unmentioned} />}
        </div>
        <div className="ev-col">
          <div className="ev-col-title">{t('ev.sheet.record.title')}</div>
          {recordEmpty(v) && <p className="ev-none">{t('ev.sheet.record.none')}</p>}
          {v.checks.length > 0 && (
            <Section title={t('ev.section.checks')} icon={<ListChecks size={13} aria-hidden="true" />}>
              {v.checks.map((c) => <CheckRow key={c.id} c={c} v={v} lit={threadLit(hot, `check:${c.id}`, targets)} onHot={setHot} />)}
            </Section>
          )}
          {(s.gaps.length > 0 || s.textCall) && (
            <Section title={t('ev.section.gaps')} tone="attn" bulk={bulkRules(s.gaps)}>
              {s.gaps.map((h) => <HitRow key={h.id} h={h} />)}
              {s.textCall && <div className="ev-row"><span className="ev-kind"><W w={{ k: 'ev.kind.text_tool_call' }} /></span></div>}
            </Section>
          )}
          {s.editErrors.length > 0 && <Section title={t('ev.section.edit_errors')} tone="attn">{s.editErrors.map((e) => <ErrRow key={e.call_id} e={e} />)}</Section>}
          {s.refused.length > 0 && <Section title={t('ev.section.refused')}>{s.refused.map((e) => <ErrRow key={e.call_id} e={e} />)}</Section>}
          {(s.look.length > 0 || s.tests.length > 0 || s.unknownStart.length > 0 || s.flaky.length > 0 || s.foreign.length > 0) && (
            <Section title={t('ev.section.look')} tone="attn" bulk={bulkRules(s.look)}>
              {s.look.map((h) => <HitRow key={h.id} h={h} />)}
              {s.tests.map((p) => <div key={p} className="ev-row"><span className="ev-kind">{t('ev.kind.tests_changed')}</span><Plain className="mono ev-path" text={p} /></div>)}
              {s.unknownStart.map((c) => <div key={c.id} className="ev-row"><span className="ev-kind">{t('ev.kind.unknown_start')}</span><Plain className="mono" text={c.id} /></div>)}
              {s.flaky.map((c) => <div key={c.id} className="ev-row"><span className="ev-kind">{t('ev.check.flaky')}</span><Plain className="mono" text={c.id} /></div>)}
              {s.foreign.length > 0 && <div className="ev-row"><span>{t('ev.foreign', { list: fmt.list(s.foreign) })}</span></div>}
            </Section>
          )}
          {s.declared.length > 0 && <Section title={t('ev.section.declared')}><Said><ul className="ev-open">{s.declared.map((x, i) => <li key={i}><Plain text={x} /></li>)}</ul></Said></Section>}
          {s.hints.length > 0 && <Section title={t('ev.section.hints')} bulk={bulkRules(s.hints)}>{s.hints.map((h) => <HitRow key={h.id} h={h} />)}</Section>}
          {s.blocked && <Section title={t('ev.section.blocked')}><BlockedBody v={v} /></Section>}
        </div>
        {threads}
      </div>
      {task && betweenTurns(task) && v.decision === 'allow' && <SendBackFoot v={v} />}
    </section>
  );
}

function Section({ title, icon, tone, bulk, children }: { title: string; icon?: ReactNode; tone?: Tone; bulk?: { rule: string; n: number }[]; children: ReactNode }) {
  return (
    <div className={cx('ev-sec', tone && `t-${tone}`)}>
      <div className="ev-sec-title">{icon}{title}{bulk?.map((b) => <BulkActions key={b.rule} rule={b.rule} n={b.n} />)}</div>
      <div className="ev-sec-rows">{children}</div>
    </div>
  );
}

/** A list of paths (the two mention lists): data, in mono. */
function PathList({ title, paths }: { title: string; paths: readonly string[] }) {
  return (
    <div className="ev-sec">
      <div className="ev-sec-title">{title}</div>
      <div className="ev-paths">{paths.map((p) => <Plain key={p} className="mono ev-path" text={p} />)}</div>
    </div>
  );
}

/** The agent's final message: its cited record ids as chips and its claims marked by a dot whose tooltip names the
 *  backing; in one column each also carries its record inline (→ unit ✗). */
type Lit = (key: string) => boolean;
function SaidText({ text, v, lit, onHot }: { text: string; v: Verdict; lit: Lit; onHot: (k: string | null) => void }) {
  const segs = markText(text, v.cites, v.claims);
  return (
    <div className="ev-final-text">
      {segs.map((s, i) => ('claim' in s
        ? <ClaimMark key={i} c={v.claims[s.claim]} i={s.claim} inner={s.inner} v={v} lit={lit} onHot={onHot} />
        : <PieceView key={i} s={s} v={v} lit={lit} onHot={onHot} />))}
    </div>
  );
}
/** Hovering or focusing either end of a thread lights both (§5.6). */
const hover = (key: string, onHot: (k: string | null) => void) => ({
  onPointerEnter: () => onHot(key), onPointerLeave: () => onHot(null), onFocus: () => onHot(key), onBlur: () => onHot(null),
});
function CiteChip({ c, i, v, lit, onHot }: { c: Cite; i: number; v: Verdict; lit: Lit; onHot: (k: string | null) => void }) {
  const { tx } = useI18n();
  const look = citeLook(c);
  const key = `cite:${i}`;
  const to = threadTargets(v)[key];
  return (
    <Tip lines={[tx(look.text)]} side="down">
      {(d) => (
        <span className={cx('ev-cite', `t-${look.tone}`, lit(key) && 'hot')} tabIndex={0} aria-describedby={d} data-thread={to ? key : undefined} data-to={to} {...hover(key, onHot)}>
          <Plain className="mono" text={c.id} />
          {to && <ThreadChip to={to} v={v} />}
        </span>
      )}
    </Tip>
  );
}
/** A piece of the agent's words: plain text, or a record it cited, as a chip. */
function PieceView({ s, v, lit, onHot }: { s: Piece; v: Verdict; lit: Lit; onHot: (k: string | null) => void }) {
  return s.cite != null ? <CiteChip c={v.cites[s.cite]} i={s.cite} v={v} lit={lit} onHot={onHot} /> : <Plain text={s.text} />;
}
/** A claim marked inline (§5.2 item 4): its words underlined, a record cited in them a chip of its own, and its status
 *  dot, which takes the focus, names the backing in its tooltip and is where the claim's thread starts. */
function ClaimMark({ c, i, inner, v, lit, onHot }: { c: Claim; i: number; inner: Piece[]; v: Verdict; lit: Lit; onHot: (k: string | null) => void }) {
  const { t } = useI18n();
  const key = `claim:${i}`;
  const to = threadTargets(v)[key];
  return (
    <span className={cx('ev-claim', `t-${BACKING_TONE[c.backing]}`, lit(key) && 'hot')} onPointerEnter={() => onHot(key)} onPointerLeave={() => onHot(null)}>
      {inner.map((s, j) => <PieceView key={j} s={s} v={v} lit={lit} onHot={onHot} />)}
      <Tip lines={[t(CLAIM_KEY[c.kind]), t(BACKING_KEY[c.backing])]} side="down">
        {(d) => <i className={`ev-dot t-${BACKING_TONE[c.backing]}`} tabIndex={0} role="img" aria-label={t(CLAIM_KEY[c.kind])} aria-describedby={d} data-thread={to ? key : undefined} data-to={to} onFocus={() => onHot(key)} onBlur={() => onHot(null)} />}
      </Tip>
      {to && <ThreadChip to={to} v={v} />}
    </span>
  );
}
/** A claim the text does not hold where the sheet can mark it: a row of its own under the message. */
function ClaimLine({ c, i, v, lit, onHot }: { c: Claim; i: number; v: Verdict; lit: Lit; onHot: (k: string | null) => void }) {
  return <div className="ev-claimline"><ClaimMark c={c} i={i} inner={[{ text: c.quote }]} v={v} lit={lit} onHot={onHot} /></div>;
}
/** In one column a thread cannot be drawn: the record it would reach, inline (→ unit ✗). */
function ThreadChip({ to, v }: { to: string; v: Verdict }) {
  const c = v.checks.find((x) => `check:${x.id}` === to);
  if (!c) return null;
  const look = checkLook(c, v);
  return <span className={`ev-tchip t-${look.tone}`} aria-hidden="true"><ArrowUpRight size={10} /><span className="mono">{c.id}</span>{look.mark === 'pass' ? <Check size={10} /> : look.mark === 'fail' ? <X size={10} /> : null}</span>;
}

/** How far inside the agent's frame a thread keeps its start while the mark is scrolled out of view (px), and the radius of
 *  the dot where it leaves the frame. */
const THREAD_INSET = 6, THREAD_DOT_R = 2;
/** The threads (§5.2 item 4, §5.6): 1 px lines from each cite chip and claim dot to the record row behind it, in its tone,
 *  40% until either end is hovered. Measured after layout and again when the sheet resizes; drawn only in two columns. */
function useThreads(cols: RefObject<HTMLDivElement | null>, v: Verdict, hot: string | null, targets: Record<string, string>): ReactNode {
  const [lines, setLines] = useState<{ key: string; d: string; tone: string; at: [number, number] | null }[]>([]);
  useLayoutEffect(() => {
    const el = cols.current;
    if (!el) return;
    const measure = () => {
      const box = el.getBoundingClientRect();
      const two = getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length >= 2;
      if (!two) { setLines([]); return; }
      const out: { key: string; d: string; tone: string; at: [number, number] | null }[] = [];
      for (const from of el.querySelectorAll<HTMLElement>('[data-thread]')) {
        const to = el.querySelector<HTMLElement>(`[data-row="${from.dataset.to}"]`);
        if (!to) continue;
        const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
        // a mark inside the agent's words starts its thread at the frame's edge, level with the mark and within what the frame
        // shows as it scrolls, so no thread crosses a word; a dot there is its end, lit with the mark
        const frame = from.closest<HTMLElement>('.ev-said')?.getBoundingClientRect();
        const body = from.closest<HTMLElement>('.ev-said-body')?.getBoundingClientRect();
        const mid = a.top + a.height / 2;
        const x0 = (frame ? frame.right : a.right) - box.left;
        const y0 = (body ? Math.min(Math.max(mid, body.top + THREAD_INSET), body.bottom - THREAD_INSET) : mid) - box.top;
        const x1 = b.left - box.left - 2, y1 = b.top + b.height / 2 - box.top;
        const mx = (x0 + x1) / 2;
        const tone = [...from.classList].find((c) => c.startsWith('t-')) ?? 't-mute';
        out.push({ key: from.dataset.thread!, d: `M ${x0.toFixed(1)} ${y0.toFixed(1)} C ${mx.toFixed(1)} ${y0.toFixed(1)}, ${mx.toFixed(1)} ${y1.toFixed(1)}, ${x1.toFixed(1)} ${y1.toFixed(1)}`, tone, at: frame ? [x0, y0] : null });
      }
      setLines(out);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // the agent's words scroll inside their frame: a thread follows its mark
    const bodies = [...el.querySelectorAll<HTMLElement>('.ev-said-body')];
    for (const b of bodies) b.addEventListener('scroll', measure, { passive: true });
    return () => { ro.disconnect(); for (const b of bodies) b.removeEventListener('scroll', measure); };
  }, [cols, v]);
  if (!lines.length) return null;
  return (
    <svg className="ev-threads" aria-hidden="true">
      {lines.map((l) => <path key={l.key} d={l.d} className={cx(l.tone, threadLit(hot, l.key, targets) && 'hot')} />)}
      {lines.map((l) => l.at && <circle key={`${l.key}:at`} cx={l.at[0]} cy={l.at[1]} r={THREAD_DOT_R} className={cx(l.tone, threadLit(hot, l.key, targets) && 'hot')} />)}
    </svg>
  );
}

/** A check's row in the record (§5.2 item 4): its result, kind, duration, lane, freshness, baseline and test counts. */
function CheckRow({ c, v, lit, onHot }: { c: CheckFact; v: Verdict; lit: boolean; onHot: (k: string | null) => void }) {
  const { t, tx, fmt } = useI18n();
  const env = useEnv();
  const look = checkLook(c, v);
  const self = `check:${c.id}`;
  return (
    <div className={cx('ev-row ev-crow', `t-${look.tone}`, lit && 'hot')} data-row={self} {...hover(self, onHot)}>
      <span className="ev-mark">{look.mark === 'pass' ? <Check size={12} strokeWidth={2.6} /> : look.mark === 'fail' ? <X size={12} strokeWidth={2.6} /> : <Clock3 size={12} />}</span>
      <Plain className="mono ev-cid" text={c.id} />
      <span className="ev-ckind dim">{t(CHECK_KIND_KEY[c.kind] ?? 'ev.check.kind.unit')}</span>
      {c.not_run == null ? <span className="dim">{fmt.elapsed(c.ms)}</span> : <span className="dim">{tx(notRunText(c.not_run, env?.budget ?? '—'))}</span>}
      {c.lane === 'after' && c.not_run == null && <span className="ev-tag">{t('ev.check.lane.after')}</span>}
      {c.counts && <span className="dim">{t('ev.check.counts', { passed: c.counts.passed, failed: c.counts.failed })}</span>}
      {look.badge && <span className={`ev-tag b-${look.badge}`}>{t(BASELINE_KEY[look.badge])}</span>}
      {c.item && <span className="ev-tag">{t('ev.check.item')}</span>}
      {c.flaky && <span className="ev-tag">{t('ev.check.flaky')}</span>}
      {c.inconclusive && <span className="ev-tag">{t('ev.check.moved')}</span>}
      {c.not_run == null && !c.fresh && <span className="ev-tag">{t('ev.cite.stale', { check: c.id })}</span>}
    </div>
  );
}

/** Where a run's hit rows are drawn (§5.3): what the user chose for a hit (the run's dismissed set), how to dismiss a hit
 *  or a rule's hits (`run_action`, which grades the run again; absent where the rows only show the record), and how to
 *  open the final change at a line (absent where the line is an earlier attempt's). Outside a run the rows are a task's. */
export type RunHits = {
  chosen: (id: string) => DismissReason | undefined;
  dismiss?: (target: DismissTarget, reason: DismissReason) => Promise<boolean>;
  view?: (path: string, line: number) => void;
};
const RunHitsCtx = createContext<RunHits | null>(null);

/** A finding's row (§5.2 item 4): its kind's name, path:line with 「在改动里看」, the line itself in mono; 「误报」 and
 *  「先留着」, and once dismissed what was chosen. A line the agent declared intended carries its reason in its frame. */
function HitRow({ h }: { h: Hit }) {
  const { t, tx, err } = useI18n();
  const env = useEnv();
  const run = useContext(RunHitsCtx);
  const task = run ? null : env?.task ?? null;
  const [chosen, setChosen] = useState<DismissReason | undefined>(() => (task ? dismissals.get(task.id, h.id) : undefined));
  // a run's own record says what was chosen, also after the run was graded again
  const shown = run?.chosen(h.id) ?? chosen;
  const dismiss = (reason: DismissReason) => {
    if (run?.dismiss) { void run.dismiss({ hit: h.id }, reason).then((ok) => { if (ok) setChosen(reason); }); return; }
    if (!task) return;
    api.dismissEvidence('task', task.id, { hit: h.id }, reason).then(() => { dismissals.set(task.id, [h.id], reason); setChosen(reason); }).catch((e) => env?.onError(err(e)));
  };
  const view = run ? run.view : env?.onViewChange;
  const name = hitName(h);
  const removed = h.kind === 'removed' && h.rule !== 'user_work_removed';
  // a flag's hit is named by its reason; the glob its path matched is data beside it, and it has no repository text
  const excerpt = hitExcerpt(h);
  const match = flagMatch(h);
  // 「这个项目里不再用这条规则」 (§5.2 item 4; set_rule_mode, W3): a task's row, in a project
  const project = useContext(TaskProject);
  const [offHere, setOffHere] = useState(false);
  // the menu's button goes with the choice: the focus moves to what the row now says
  const offRef = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (offHere) offRef.current?.focus(); }, [offHere]);
  // (a pipeline flag's hit, kind `flag`, names no rule: set_rule_mode refuses `flag.*`, so it has no menu)
  const neverHere = task && project && !run && h.kind !== 'flag' ? () => api.setRuleMode(h.rule, project.id, 'off').then(() => setOffHere(true)).catch((e) => env?.onError(err(e))) : null;
  return (
    <div className={cx('ev-row ev-hrow', (shown || offHere) && 'dismissed')} data-hit={h.id} data-row={`hit:${h.id}`}>
      <div className="ev-hline">
        <span className="ev-hmain">
          <span className="ev-kind"><W w={removed ? { k: 'ev.kind.removed' } : name} /></span>
          {match && <span className="ev-tag ev-match mono"><Plain text={match} /></span>}
          {hitTags(h).map((d) => <span key={d.k} className="ev-tag">{tx(d)}</span>)}
          <Tip lines={[h.rule]} side="down">
            {(d) => <span className="ev-where mono" tabIndex={0} aria-describedby={d}><Plain text={h.line > 0 ? `${h.path}:${h.line}` : h.path} /></span>}
          </Tip>
          {view && h.line > 0 && <button type="button" className="linkbtn ev-view" onClick={() => view(h.path, h.line)}><FolderSearch size={12} aria-hidden="true" />{t('ev.hit.view.btn')}</button>}
        </span>
        {/* what the user chose for it, or the two ways to dismiss it and the rule's menu, kept together at the row's end */}
        <span className="ev-hacts">
          {offHere && project
            ? <span ref={offRef} className="ev-chosen" tabIndex={-1}>{t('ev.rules.off_here', { project: project.name })}</span>
            : shown
              ? <span className="ev-chosen">{t(shown === 'false_alarm' ? 'ev.hit.false_alarmed' : 'ev.hit.kept')}</span>
              : (run ? !!run.dismiss : !!task) && (
                <>
                  <button type="button" className="ev-act" onClick={() => dismiss('false_alarm')}>{t('ev.hit.false_alarm.btn')}</button>
                  <button type="button" className="ev-act" onClick={() => dismiss('accepted')}>{t('ev.hit.keep.btn')}</button>
                  {neverHere && <RuleMenu onNever={neverHere} />}
                </>
              )}
        </span>
      </div>
      {excerpt && <pre className="ev-excerpt">{removed ? tx({ k: 'ev.kind.removed_lines', p: { n: removedLines(h) } }) : <Plain text={excerpt} />}</pre>}
      {h.intended != null && <Said><Plain text={h.intended} /></Said>}
    </div>
  );
}
/** A hit row's menu (§5.2 item 4): 「这个项目里不再用这条规则」. Esc or a click elsewhere closes it, the focus back on its button. */
function RuleMenu({ onNever }: { onNever: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useId();
  const close = (refocus: boolean) => { setOpen(false); if (refocus) btn.current?.focus(); };
  return (
    <span
      className="ev-morehost"
      onBlur={(e) => { if (open && !e.currentTarget.contains(e.relatedTarget as Node | null)) close(false); }}
      onKeyDown={(e) => { if (open && e.key === 'Escape' && !composing(e)) { e.stopPropagation(); close(true); } }}
    >
      <button ref={btn} type="button" className="ev-more" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menu : undefined} aria-label={t('ev.hit.never_here.btn')} onClick={() => setOpen((x) => !x)}>
        <Ellipsis size={14} aria-hidden="true" />
      </button>
      {open && (
        <span id={menu} role="menu" className="ev-menu glass">
          <button type="button" role="menuitem" autoFocus onClick={() => { close(true); onNever(); }}><Ban size={13} aria-hidden="true" />{t('ev.hit.never_here.btn')}</button>
        </span>
      )}
    </span>
  );
}

/** 「这条规则的 n 处都是误报」 and 「都先留着」 on a section header with two or more hits of one rule. */
function BulkActions({ rule, n }: { rule: string; n: number }) {
  const { t, err } = useI18n();
  const env = useEnv();
  const run = useContext(RunHitsCtx);
  const [done, setDone] = useState(false);
  const task = run ? null : env?.task;
  if (done || (run ? !run.dismiss : !task)) return null;
  const all = (reason: DismissReason) => (run?.dismiss ? run.dismiss({ rule }, reason).then((ok) => setDone(ok)) : task && api.dismissEvidence('task', task.id, { rule }, reason).then(() => {
    const ids = (task.verdicts[task.verdicts.length - 1]?.hits ?? []).filter((h) => h.rule === rule).map((h) => h.id);
    dismissals.set(task.id, ids, reason);
    setDone(true);
  }).catch((e) => env?.onError(err(e))));
  return (
    <span className="ev-bulk">
      <Plain className="mono dim" text={rule} />
      <button type="button" className="ev-act" onClick={() => all('false_alarm')}>{t('ev.hit.bulk.false_alarm', { n })}</button>
      <button type="button" className="ev-act" onClick={() => all('accepted')}>{t('ev.hit.bulk.keep', { n })}</button>
    </span>
  );
}
function ErrRow({ e }: { e: ToolErr }) {
  return <div className="ev-row"><Plain className="mono ev-tool" text={e.tool} /><Plain className="mono ev-path" text={e.target} /></div>;
}

/** The footer (§5.2 item 4): 「退回给 agent」 for a failing, unfinished or declared stop, and 「其实没好」 for any; each opens
 *  its one-line note field (Enter sends, Esc closes). The core writes the message from the verdict and quotes the note. */
function SendBackFoot({ v, only }: { v: Verdict; only?: 'send' }) {
  const { t, err } = useI18n();
  const env = useEnv();
  const [mode, setMode] = useState<'send' | 'reject' | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (mode) field.current?.focus(); }, [mode]);
  const task = env?.task;
  if (!task || !betweenTurns(task)) return null;
  const go = () => {
    if (!mode) return;
    setBusy(true);
    api.sendEvidenceBack(task.id, note.trim() || null, mode === 'reject').then(() => { setMode(null); setNote(''); }).catch((e) => env?.onError(err(e))).finally(() => setBusy(false));
  };
  const onKey = (e: KeyboardEvent) => {
    if (composing(e)) return;
    if (e.key === 'Enter') { e.preventDefault(); go(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMode(null); }
  };
  const send = canSendBack(v), reject = only !== 'send';
  if (!send && !reject) return null;
  return (
    <div className="ev-foot">
      {mode ? (
        <div className="ev-noteform">
          <input
            ref={field} className="pf-in" value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} onKeyDown={onKey}
            placeholder={t(mode === 'send' ? 'ev.send_back.note.ph' : 'ev.reject.note.ph')} aria-label={t(mode === 'send' ? 'ev.send_back.btn' : 'ev.reject.btn')}
          />
          <button type="button" className={cx('btn sm', mode === 'send' ? 'primary' : 'danger-ghost')} disabled={busy} onClick={go}>{t(mode === 'send' ? 'ev.send_back.btn' : 'ev.reject.btn')}</button>
          <button type="button" className="icon-btn" onClick={() => setMode(null)} aria-label={t('ev.send_back.note.ph')}><X size={13} aria-hidden="true" /></button>
        </div>
      ) : (
        <>
          {send && <button type="button" className="btn sm primary" onClick={() => setMode('send')}><Undo2 size={12} aria-hidden="true" />{t('ev.send_back.btn')}</button>}
          {reject && <button type="button" className="btn sm ghost ev-reject" onClick={() => setMode('reject')}>{t('ev.reject.btn')}</button>}
        </>
      )}
    </div>
  );
}

// ================================================================ the manifest card

/** The manifest's evidence card (§5.2 item 6): the level and its reason, the cap, the turn-end checks by lane (on a runtime
 *  without a settle gate what that means instead), the gate mode and budget, and scaffold mode. */
export function ManifestEvidence({ level, verdict, preview, scaffold, native }: {
  level: Strictness | null; verdict: Verdict | null; preview: EvidencePreview | null; scaffold: boolean; native: boolean;
}) {
  const { t, fmt } = useI18n();
  const lv = level?.level ?? verdict?.level ?? null;
  const cap = verdict?.cap ?? level?.knobs.stop_pushes ?? null;
  const turn = preview?.checks.filter((c) => c.turn !== false) ?? [];
  const lane = (l: 'gate' | 'after') => turn.filter((c) => c.lane === l).map((c) => c.id);
  return (
    <section className="mf-card ev-mf">
      <div className="mf-title"><EvidenceSeal size={14} arcs={{ checks: 'mute', code: 'mute', calls: 'mute' }} />{t('ev.manifest.title')}</div>
      {lv && <div className="mf-row"><span>{t(LEVEL_KEY[lv])}</span><b>{level ? <W w={levelWhy(level.why)} /> : null}</b></div>}
      {cap != null && lv && <div className="mf-row"><span>{t('ev.rules.stop_pushes', { level: { k: LEVEL_KEY[lv] } })}</span><b>{fmt.num(cap)}</b></div>}
      {preview && (native && preview.settle !== 'none'
        ? (['gate', 'after'] as const).map((l) => lane(l).length > 0 && <div key={l} className="mf-row col"><span>{t(LANE_KEY[l])}</span><div className="chips">{lane(l).map((id) => <code key={id}>{id}</code>)}</div></div>)
        : <div className="mf-row col"><span>{t('ev.preview.no_settle')}</span>{turn.length > 0 && <div className="chips">{turn.map((c) => <code key={c.id}>{c.id}</code>)}</div>}</div>)}
      {preview && <div className="mf-row"><span>{t(preview.gate === 'observe' ? 'ev.project.gate.observe' : 'ev.project.gate.push')}</span></div>}
      {preview && <div className="mf-row"><span>{t('ev.project.budget')}</span><b>{fmt.num(preview.budget_s)}</b></div>}
      <div className="mf-row"><span>{t('ev.scaffold.switch')}</span><b>{t(scaffold ? 'task.manifest.on' : 'task.manifest.off')}</b></div>
    </section>
  );
}

// ================================================================ pipelines (§5.3; W2)

/** The band 「Secure ADE 在这一步的改动里发现」 of an attempt, beside its claims (§5.3): the attempt's seal; what started it,
 *  when the core says (a tester's retry, M6.5); the status the implementer declared, as its word, its open items in its
 *  frame; the hits by section as the sheet sorts them, lines declared intended with the implementer's reason; the times
 *  it was sent back before it handed in; for a test attempt the fail-to-pass fact. The rows show what the user chose for
 *  them: the final change's are dismissed on the verdict card, where they grade the run. */
export function AttemptBand({ run, a, e }: { run: Run; a: Attempt; e: AttemptEvidence }) {
  const { t, tx } = useI18n();
  const dismissed = run.dismissed ?? [];
  const s = attemptSections(e);
  const v = run.verifies.find((x) => x.after_attempt === a.n && !x.clean_room);
  const body = a.artifact?.body;
  const status = body ? statusText(body) : null;
  const open = body?.kind === 'change' ? body.open ?? [] : [];
  const f2p = e.f2p ? f2pText(e.f2p) : null;
  const cause = a.cause ? causeText(run, a.cause) : null;
  const hits: RunHits = { chosen: (id) => dismissedAs(dismissed, id) };
  return (
    <div className="band ev-band" data-band="evidence">
      <div className="band-t"><EvidenceSeal size={14} arcs={attemptArcs(a, v, dismissed)} />{t('ev.run.band.title')}</div>
      {cause && <div className={cx('ev-bline', cause.generic && 'ev-generic')}><Repeat2 size={12} aria-hidden="true" /><span>{namedText(cause, tx)}</span></div>}
      {status && (
        <div className={cx('ev-bstatus', `t-${status.tone}`)}>
          <span className="ev-bline"><Quote size={12} aria-hidden="true" /><W w={status.text} /></span>
          {open.length > 0 && <Said><ul className="ev-open">{open.map((x, i) => <li key={i}><Plain text={x} /></li>)}</ul></Said>}
        </div>
      )}
      {e.stop_pushes > 0 && <div className="ev-bline t-attn"><Undo2 size={12} aria-hidden="true" /><span>{t('ev.stage.pushes', { n: e.stop_pushes })}</span></div>}
      <RunHitsCtx.Provider value={hits}>
        {s.gaps.length > 0 && <Section title={t('ev.section.gaps')} tone="attn">{s.gaps.map((h) => <HitRow key={h.id} h={h} />)}</Section>}
        {(s.look.length > 0 || s.tests.length > 0) && (
          <Section title={t('ev.section.look')} tone="attn">
            {s.look.map((h) => <HitRow key={h.id} h={h} />)}
            {s.tests.map((p) => <div key={p} className="ev-row"><span className="ev-kind">{t('ev.kind.tests_changed')}</span><Plain className="mono ev-path" text={p} /></div>)}
          </Section>
        )}
        {s.hints.length > 0 && <Section title={t('ev.section.hints')}>{s.hints.map((h) => <HitRow key={h.id} h={h} />)}</Section>}
      </RunHitsCtx.Provider>
      {f2p && <div className={cx('ev-bfact', `t-${f2p.tone}`)}><span className="ev-bfact-k">{t('ev.run.f2p.label')}</span><span className="ev-bfact-v"><W w={f2p.text} /></span></div>}
      {e.scan === 'unavailable' && <div className="ev-bline t-mute"><span>{t('ev.state.unchecked')}</span></div>}
    </div>
  );
}

/** The verdict card's step-6 facts, a row of its facts grid (§5.3): the unfinished parts left in the final change (0; N,
 *  red; N kept, amber), the fail-to-pass fact (without a record of it, not verified: what was not checked is said so), and
 *  the open items the implementer declared. */
export function RunEvidenceFacts({ run }: { run: Run }) {
  const { t, fmt } = useI18n();
  const g = runGaps(run.issues);
  const f2p = lastF2p(run.attempts);
  const open = lastChange(run.attempts)?.open?.length ?? 0;
  const said = f2p ? f2pText(f2p) : null;
  return (
    <>
      <div className="vf ev-vf" data-fact="gaps">
        <span className="fk">{t('ev.run.gaps.label')}</span>
        <span className={cx('fv', g.remain ? 'bad' : g.accepted ? 'attn' : 'ok')}>
          {g.remain > 0 && <b>{fmt.int(g.remain)}</b>}
          {g.accepted > 0 && <span className="ev-kept"><b>{fmt.int(g.accepted)}</b>{t('ev.hit.kept')}</span>}
          {!g.remain && !g.accepted && fmt.int(0)}
        </span>
      </div>
      <div className="vf ev-vf" data-fact="f2p">
        <span className="fk">{t('ev.run.f2p.label')}</span>
        <span className={cx('fv', !said ? 'mute' : said.tone === 'ok' ? 'ok' : said.tone === 'attn' && 'attn')}>{said ? <W w={said.text} /> : t('ev.state.unchecked')}</span>
      </div>
      <div className="vf ev-vf" data-fact="declared">
        <span className="fk">{t('ev.run.declared.label')}</span>
        <span className={cx('fv', open > 0 && 'attn')}>{fmt.int(open)}</span>
      </div>
    </>
  );
}

/** Under the verdict card's issues (§5.3): the final change's unfinished parts as rows, each with 「误报」 and 「先留着」 (and
 *  the bulk actions per rule), which grade the run again; then the open items the implementer declared and its
 *  follow-ups, as its words. `hits`: the run's dismissals and how to make one. */
export function RunEvidenceRows({ run, hits }: { run: Run; hits: RunHits }) {
  const { t } = useI18n();
  const gaps = patchGaps(run.patch);
  const last = lastChange(run.attempts);
  const open = last?.open ?? [];
  const followups = last?.followups ?? [];
  if (!gaps.length && !open.length && !followups.length) return null;
  const left = gaps.filter((h) => !hits.chosen(h.id));
  return (
    <div className="ev-vrows" data-rows="evidence">
      {gaps.length > 0 && (
        <RunHitsCtx.Provider value={hits}>
          <Section title={t('ev.section.gaps')} tone={left.length ? 'block' : 'attn'} bulk={bulkRules(left)}>{gaps.map((h) => <HitRow key={h.id} h={h} />)}</Section>
        </RunHitsCtx.Provider>
      )}
      {open.length > 0 && <Section title={t('ev.run.declared.label')} tone="attn"><Said><ul className="ev-open">{open.map((x, i) => <li key={i}><Plain text={x} /></li>)}</ul></Said></Section>}
      {followups.length > 0 && <Section title={t('ev.run.followups')}><Said><ul className="ev-open">{followups.map((x, i) => <li key={i}><Plain text={x} /></li>)}</ul></Said></Section>}
    </div>
  );
}

/** A NeedsYou `blocked` (§5.3): the kind the implementer reported, with the check or path it names; the proof; its note in
 *  its frame. The card around it gives the title and the ways on. */
export function BlockedNeeds({ run, why }: { run: Run; why: BlockedWhy }) {
  const body = run.attempts.find((a) => a.n === why.attempt)?.artifact?.body;
  const report = body?.kind === 'change' ? body.blocked ?? null : null;
  return (
    <div className="ev-needs" data-card="blocked">
      <BlockedRows kind={<W w={blockedKindText(why.blocked, report?.reference ?? '')} />} proof={why.proof} note={report?.note ?? null} />
    </div>
  );
}

/** The custody ledger's evidence cell (§5.3): the attempt's seal at 12 px and its unfinished parts and declared open items,
 *  or — for an attempt without evidence and for the stages that do not write. */
export function LedgerEvidence({ run, a }: { run: Run; a: Attempt }) {
  const { t } = useI18n();
  const dismissed = run.dismissed ?? [];
  const c = ledgerCell(a, dismissed);
  if (!c) return <span className="ev-lgcell dim">—</span>;
  const v = run.verifies.find((x) => x.after_attempt === a.n && !x.clean_room);
  const text = t('ev.ledger.cell', { gaps: c.gaps, open: c.open });
  return (
    <span className={cx('ev-lgcell', c.gaps > 0 && 't-attn')}>
      <EvidenceSeal size={12} arcs={attemptArcs(a, v, dismissed)} />
      <span className="ev-lgtext" title={text}>{text}</span>
    </span>
  );
}

/** The pipeline composer's scaffold switch (D15, §5.3), for the whole run: off by default; on, placeholder code only
 *  advises. Its tooltip says what it does. */
export function ScaffoldSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const { t } = useI18n();
  return (
    <Tip lines={[t('ev.scaffold.on')]} side="down" className="ev-scaffold-tip">
      {(d) => <label className="ev-scaffold" aria-describedby={d}><Switch checked={on} onChange={onChange} label={t('ev.scaffold.switch')} /><span>{t('ev.scaffold.switch')}</span></label>}
    </Tip>
  );
}

// ================================================================ the composer

/** The composer's preview line (§5.2 item 7): which checks Secure ADE runs at the stop and which after it (with the chosen
 *  runtime's settle: every check after the stop where it has no settle gate, and what that costs), or that there are none,
 *  or observe; and the scaffold switch, with the suggestion when the message holds a scaffold word. */
export function PreviewLineView({ preview, project, scaffold, onScaffold, onAddCheck }: {
  preview: EvidencePreview | null; project: boolean; scaffold: boolean; onScaffold: (on: boolean) => void; onAddCheck?: () => void;
}) {
  const { t, tx, fmt } = useI18n();
  const line = previewLine(preview, fmt.list, project);
  const suggest = scaffoldSuggest(preview, fmt.list);
  return (
    <div className="ev-preview" data-preview="">
      <EvidenceSeal size={14} arcs={{ checks: 'mute', code: 'mute', calls: 'mute' }} />
      <span className="ev-preview-text">
        {line?.lines.map((d, i) => <span key={i}>{tx(d)}</span>)}
        {line?.add && onAddCheck && <button type="button" className="linkbtn" onClick={onAddCheck}>{t('ev.unchecked.add_check.btn')}</button>}
      </span>
      <span className="grow" />
      {suggest && !scaffold && <span className="ev-suggest">{tx(suggest)}</span>}
      <label className="ev-scaffold"><Switch checked={scaffold} onChange={onScaffold} label={t('ev.scaffold.switch')} /><span>{t('ev.scaffold.switch')}</span></label>
    </div>
  );
}

// ================================================================ the project's checks

/** The project's turn-end checks (§5.2 item 8): a switch per check, on by default but for the setup check and the build and
 *  e2e kinds (their kind in the tooltip while the default applies), the lane each runs in from its recorded time; the gate
 *  mode, the budget, and 「现在检查这个文件夹」. Edits join the checks' own Save. */
export function ProjectEvidence({ project, checks, turnChecks, gate, budget, preview, progress, onTurnChecks, onGate, onBudget, onChecked, onError }: {
  project: Project; checks: ProjectCheck[]; turnChecks: string[] | null; gate: 'push' | 'observe'; budget: number | null; preview: EvidencePreview | null;
  progress: { check: string | null } | null; onTurnChecks: (ids: string[]) => void; onGate: (g: 'push' | 'observe') => void; onBudget: (s: number | null) => void;
  /** The folder check ended: its times now place the checks in their lanes. */
  onChecked: () => void; onError: (m: string) => void;
}) {
  const { t, tx, err } = useI18n();
  const [busy, setBusy] = useState(false);
  // a check the core reports running holds the button too, also one started before this page was opened again
  const running = busy || progress?.check != null;
  const rows = projectRows(checks, project.setup, turnChecks, preview);
  const run = () => { setBusy(true); api.evidenceCheckProject(project.id).then(onChecked).catch((e) => onError(err(e))).finally(() => setBusy(false)); };
  const row = (r: ProjectRow) => {
    const kindOff = r.kindOff ? tx({ k: 'ev.project.kind_off', p: { kind: { k: CHECK_KIND_KEY[r.kindOff] } } }) : null;
    return (
      <div key={r.id} className={cx('ev-prow', r.on && 'on')} data-check={r.id}>
        <Tip lines={kindOff ? [kindOff] : []} side="down">
          {(d) => <span aria-describedby={d}><Switch checked={!!r.on} onChange={() => onTurnChecks(toggledTurnChecks(rows, r.id))} label={`${t('ev.project.turn_end')} ${r.id}`} /></span>}
        </Tip>
        <Plain className="mono ev-pid" text={r.id} />
        {r.on && r.lane && <span className={`ev-lane l-${r.lane}`}>{t(LANE_KEY[r.lane])}</span>}
      </div>
    );
  };
  return (
    <section className="ev-project" data-field="turn-end">
      <div className="ev-project-head">
        <EvidenceSeal size={16} arcs={{ checks: 'mute', code: 'mute', calls: 'mute' }} motion={running ? 'checks' : null} />
        <b>{t('ev.project.turn_end')}</b>
        <span className="grow" />
        <div className="seg" role="group" aria-label={t('ev.project.turn_end')}>
          {(['push', 'observe'] as const).map((g) => <button key={g} type="button" className={gate === g ? 'on' : ''} aria-pressed={gate === g} onClick={() => onGate(g)}>{t(g === 'push' ? 'ev.project.gate.push' : 'ev.project.gate.observe')}</button>)}
        </div>
      </div>
      <div className="ev-prows">{rows.map(row)}</div>
      <div className="ev-project-foot">
        <label className="ev-budget">{t('ev.project.budget')}<NumField className="pf-in" rule={GATE_BUDGET_RULE} value={budget} optional placeholder={preview ? String(preview.budget_s) : undefined} onChange={onBudget} aria-label={t('ev.project.budget')} /></label>
        <span className="grow" />
        {progress?.check && <span className="ev-pprog dim"><span className="spin sm" aria-hidden="true" /><Plain className="mono" text={progress.check} /></span>}
        <button type="button" className="btn sm ghost" disabled={running} aria-busy={running || undefined} onClick={run}><ShieldCheck size={13} aria-hidden="true" />{t('ev.project.check_now.btn')}</button>
      </div>
    </section>
  );
}

// ================================================================ loops and compaction (§5.5; W4)

/** The loop card's ways on, each given by the task view where it can be used now (src/evidence.ts `loopActs`), else null. */
export type LoopWays = { hint: (() => void) | null; model: (() => void) | null; stop: (() => void) | null };
/** The loop card (§5.5): the agent went in circles and the core interrupted its turn (§4.11, the second signal). What
 *  repeated, in the core's words; then, while the card is the task's news, the ways on: 「给个提示」 focuses the message
 *  box, 「换模型」 opens step 5's model popover, 「打断」 is step 5's interrupt. Once it is not (the user wrote since, the
 *  task ended), it is a record: one quiet line. */
export function LoopCard({ signal, ways }: { signal: LoopSignal; ways: LoopWays }) {
  const { t } = useI18n();
  const any = !!(ways.hint || ways.model || ways.stop);
  return (
    <div className={cx('ev-card t-attn ev-loop', !any && 'past')} data-card="loop" data-signal={signal.kind}>
      <span className="ev-loop-ic" aria-hidden="true"><IterationCcw size={15} /></span>
      <div className="ev-loop-body">
        <div className="ev-card-title">{t('ev.loop.title')}</div>
        <div className="ev-loop-what"><W w={loopText(signal)} /></div>
        {any && (
          <div className="ev-loop-acts">
            {ways.hint && <button type="button" className="btn sm primary" data-act="hint" onClick={ways.hint}><Lightbulb size={12} aria-hidden="true" />{t('ev.loop.hint.btn')}</button>}
            {ways.model && <button type="button" className="btn sm ghost" data-act="model" onClick={ways.model}><Sparkles size={12} aria-hidden="true" />{t('ev.loop.model.btn')}</button>}
            {ways.stop && <button type="button" className="btn sm danger-ghost" data-act="stop" onClick={ways.stop}><Square size={11} aria-hidden="true" />{t('ev.loop.stop.btn')}</button>}
          </div>
        )}
      </div>
    </div>
  );
}

/** The compaction divider (§5.5): the context was compacted, with the token counts before and after where the runtime gave
 *  both. `brief`: the core's brief went in the `compacted` reply (`compaction_context: native`), and a line under the
 *  divider says what it restated; elsewhere the brief's carried note says it when the brief goes. */
export function CompactedDivider({ it, brief }: { it: Extract<Item, { type: 'compacted' }>; brief: boolean }) {
  const { t, tx } = useI18n();
  return (
    <div className="ev-compacted" data-trigger={it.trigger}>
      <div className="divider ev-compacted-line"><span><FoldVertical size={12} aria-hidden="true" />{tx(compactedText(it.pre, it.post))}</span></div>
      {brief && <div className="ev-compacted-brief"><ListRestart size={12} aria-hidden="true" />{t('ev.compacted.brief')}</div>}
    </div>
  );
}

/** A carried note (§5.5): a loop note or the core's brief went with this message, on a runtime that takes no context after a
 *  batch of calls or a compaction. A quiet line under the message, and the exact text the agent received behind a
 *  disclosure, in mono, as a push stitch shows it. `on`: under a push's stitch it continues the stitch's rail; under a
 *  message the core wrote for the user it keeps to that message's side. */
export function CarriedNote({ it, on, defaultOpen = false }: { it: Extract<Item, { type: 'carried' }>; on: 'push' | 'user' | null; defaultOpen?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className={cx('ev-carried', on && `on-${on}`)} data-what={it.what}>
      {on === 'push' && <span className="ev-rail" aria-hidden="true" />}
      <div className="ev-carried-row">
        <Paperclip size={12} className="ev-carried-ic" aria-hidden="true" />
        <span className="ev-carried-text">{t(CARRIED_KEY[it.what])}</span>
        <button type="button" className="ev-said-btn linkbtn" aria-expanded={open} aria-controls={id} onClick={() => setOpen((x) => !x)}>
          <ChevronRight size={12} className={cx('chev', open && 'open')} aria-hidden="true" />{t('ev.push.said.btn')}
        </button>
      </div>
      <div id={id} className="ev-carried-told">{open && <pre className="ev-told"><Plain text={it.text} /></pre>}</div>
    </div>
  );
}
