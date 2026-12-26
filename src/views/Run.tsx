// The run view (流水线). 「流程」: the stage map, one row per round, where every node is either a
// stage task (in its role's hue) or a record the core made (checks, the clean room), and the
// connectors carry the exact handoff each stage was given. 「你决定」: the core's verdict, the
// patch that would be applied, who touched it, and the actions. Core facts and agent statements
// sit in separate bands; agent text is plain text (reveal + pre-wrap), never markup.
import {
  Ban, ChartGantt, Check, ChevronRight, CircleCheck, CircleDashed, CircleDollarSign, Copy, Eraser, EyeOff, FileDiff, FolderOpen, GitBranch, GitCommitHorizontal, Globe, Hand,
  LockKeyhole, MessagesSquare, Moon, PackageOpen, PenLine, Play, Plus, Quote, Repeat2, RotateCw, ScrollText, ShieldAlert, ShieldCheck, ShieldX, Square, TriangleAlert, Undo2,
  Sparkles, Split, Workflow, X,
} from 'lucide-react';
import { createContext, Fragment, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties, type ReactNode, type RefObject } from 'react';
import {
  api, reveal, type Attempt, type AutoDenied, type Changes, type ConfigChange, type Finding, type InputsView, type Issue, type PatchFlag, type PatchView, type PermissionEvent, type PlanState,
  type Project, type ProviderInfo, type Role, type Run, type RunAction, type RuntimeStatus, type Verify, type Why,
} from '../api';
import { dismissedAs, forceText, runHasEvidence } from '../evidence';
import { AttemptBand, BlockedNeeds, LedgerEvidence, RunEvidenceFacts, RunEvidenceRows, type RunHits } from './Evidence';
import { parseCoreText } from '../i18n/core';
import { useI18n } from '../i18n/react';
import { attemptRuntime, type AttemptRuntime } from '../runtimes';
import { RuntimeGlyph } from './Agents';
import { ackPaths, applyBlock, blockText, flagKey, headAck, refusals, refusalText, type ApplyBlock } from '../decide';
import { drawnInParts, patchModel } from '../diff';
import { FOCUSABLE, wrapFocus } from '../focus';
import { hueOf, hueStyle, ProjectGlyph, RoleIcon } from '../agents';
import { mapTracks } from '../layout';
import { providerName } from '../providers';
import {
  approvedSteps, ASK_FOLD_CHARS, attemptHeld, attendedNow, attemptPrivate, attemptTainted, CHECKS_SELF_REPORTED, checksPhrase, checksText, cpClip, envChangedFor, EVIDENCE_CAUSES, inputHeld,
  END_TEXT, EXTRA_NEEDED, EXTRA_OPTIONAL, fileStages, finalVerify, flagLines, flagName, flagRows, gradeWords, inputName, isWaiting, isWorking, issueText, mapModel, MAX_STEP_CHARS, MAX_STEPS,
  MIN_STAGE_USD, MAX_GOAL_CHARS, namedText, onlyDiscard, planDraft, planTitles, retryText, revertWhy, reviewFact, reviewPhrase, reworkBudget, reworkPath, runActions, RUN_TICK_MS, runPhase, short,
  shownName, span, STAGE_NAME, STEP_COUNT_FROM, stepInput, stripHidden, UNKNOWN_TEXT, userNotes, whyParts, whyTitle, costText, spentEstimated,
  type MapCell, type MapModel, type YouState,
} from '../runinfo';
import { drafts, type QuestionWait, type TaskView } from '../state';
import { Empty, NumField, Orb, Revealed, Switch, useDockHeight } from '../ui';
import { Tip } from '../tip';
import { clock, modelLabel } from '../util';
import { ApprovalCard } from './Approval';
import { actionClass } from '../call';
import { useCallName } from './Controls';
import { ChangesView } from './Changes';
import { RuntimeName, TaskPane, useCoreSay, useRuntimeLabel, useRuntimes } from './Task';

type View = 'live' | 'decide';
/** What the detail beside the map shows: an attempt, a verify, or the user's 「再改一轮」 that
 *  started a round (its note). */
type Sel = { t: 'a'; n: number } | { t: 'v'; n: number } | { t: 'l'; round: number };
type OpenProject = (id: string, tab?: 'overview' | 'plan' | 'memory' | 'checks', item?: string) => void;
type Act = (a: RunAction) => Promise<Run | null>;

/** The agent runtimes as the core last listed them, for the attempts' monograms and names (runtime-spec §8.3: each attempt
 *  shows its runtime). Null until read. */
const RunRuntimes = createContext<readonly RuntimeStatus[] | null>(null);
/** The agent an attempt ran on (§10.3), and its version where the core found one; null while its stage names none and has
 *  not started. */
const agentOf = (a: Attempt): { id: string | null; version: string | null } => ({ id: attemptRuntime(a as Attempt & AttemptRuntime), version: (a as Attempt & AttemptRuntime).runtime_version ?? null });
/** An attempt's agent by its monogram and name, with its version where `version` is asked for. */
function AttemptAgent({ a, version = false, size = 12 }: { a: Attempt; version?: boolean; size?: number }) {
  const list = useContext(RunRuntimes);
  const g = agentOf(a);
  return g.id ? <RuntimeName id={g.id} list={list} version={version ? g.version : null} size={size} className="run-agent" /> : null;
}
/** Why a run stopped, as the window says it: a stage that did not start says the core's reason from the catalog, its
 *  runtime by name (the Part A check's deviation 4: it said the code as written); an implementer that reported it is
 *  blocked, the catalog's title (anti-laziness-spec §5.3; its card says the rest); the rest as runinfo.ts says it. */
function useWhy(list: readonly RuntimeStatus[] | null) {
  const say = useCoreSay(list);
  const { t } = useI18n();
  return (w: Why, retry?: Parameters<typeof whyParts>[1]): ReturnType<typeof whyParts> => {
    if (w.kind === 'blocked') { const title = t('ev.needs.blocked.title'); return { text: title, reason: title, output: null }; }
    const parts = whyParts(w, retry);
    if (w.kind !== 'start_failed' || !parseCoreText(w.error)) return parts;
    const said = say(w.error);
    return { ...parts, text: said, reason: said };
  };
}

const SEV: Record<Finding['severity'], string> = { high: '高', medium: '中', low: '低' };
const usd = (x: number) => `$${x.toFixed(2)}`;
const budgetText = (x: number) => (Number.isInteger(x) ? `$${x}` : usd(x));
/** Compact model name for a node: Anthropic's model, else the service's name. */
const modelShort = (providers: ProviderInfo[], provider: string, model: string) => (provider === 'anthropic' ? modelLabel(model) : providerName(providers, provider));
const svcText = (providers: ProviderInfo[], provider: string, model: string) => `${providerName(providers, provider)} · ${provider === 'anthropic' ? modelLabel(model) : model}`;

/** Agent or repository text, inline: hidden characters shown as ⟦U+…⟧ and marked. */
function Plain({ text, className = '' }: { text: string; className?: string }) {
  const [t, hidden] = reveal(text);
  return <span className={`${className} ${hidden ? 'hid' : ''}`} title={hidden ? '含有不可见或改变方向的字符，已标为 ⟦U+…⟧' : undefined}>{t}</span>;
}

/** Agent text as a block: plain text, pre-wrap. */
function Said({ text, className = '' }: { text: string; className?: string }) {
  const [t, hidden] = reveal(text);
  return (
    <div className={`said ${className} ${hidden ? 'hid' : ''}`}>
      {hidden && <span className="said-hid">含有不可见或改变方向的字符，已标为 ⟦U+…⟧</span>}
      {t}
    </div>
  );
}

/** A value of 你决定 the user typed, ticked or opened, kept in src/state.ts `drafts` for the run:
 *  the view unmounts when the user looks at 流程 or another view, and coming back finds it as it
 *  was (UI-10). A key that names a patch's sha256 or a state starts afresh when that changes. */
function useKept<T>(run: string, key: string, init: () => T): [T, (v: T | ((old: T) => T)) => void] {
  const [, bump] = useState(0);
  if (!drafts.has(run, key)) drafts.set(run, key, init());
  const value = drafts.get<T>(run, key) as T;
  const set = useCallback((v: T | ((old: T) => T)) => {
    const old = drafts.get<T>(run, key) as T;
    drafts.set(run, key, typeof v === 'function' ? (v as (o: T) => T)(old) : v);
    bump((n) => n + 1);
  }, [run, key]);
  return [value, set];
}

/** A modal dialog of this view (the handoff packet, a step's conversation): it takes the focus when
 *  it opens and gives it back when it closes, keeps Tab inside, and closes on Esc unless something
 *  inside it used the key first (UI-17). */
function useModal(ref: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (el.querySelector<HTMLElement>('[data-autofocus]') ?? el).focus({ preventScroll: true });
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229 && !e.defaultPrevented) { e.preventDefault(); close.current(); return; }
      if (e.key !== 'Tab') return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
      const active = document.activeElement instanceof HTMLElement && el.contains(document.activeElement) ? document.activeElement : null;
      const to = wrapFocus(items, active, e.shiftKey);
      if (to) { e.preventDefault(); to.focus(); }
    };
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('keydown', k); if (back?.isConnected) back.focus({ preventScroll: true }); };
  }, [ref]);
}

export function RunPane(p: {
  run: Run; activity?: string; tasks: Record<string, TaskView>; projects: Project[]; providers: ProviderInfo[]; roles: Role[];
  plans: Record<string, PlanState>; approvals: PermissionEvent[]; initialView?: View;
  /** Questions that wait (AskUserQuestion in an attended stage): the live stage asks for attention as for an approval. */
  questions: QuestionWait[];
  /** The core's sentence when MAX_OPEN_RUNS other runs work (runinfo.ts openCap, PL-8): a waiting run cannot start work now. */
  capped: string | null;
  onRun: (r: Run) => void; onOpenProject: OpenProject; onError: (m: string) => void;
  /** A best-of-2 lane: open its group's comparison. */
  onOpenGroup?: (id: string) => void;
}) {
  const { run, providers, roles } = p;
  const runtimes = useRuntimes();
  const whyOf = useWhy(runtimes);
  const defaultView = (): View => p.initialView ?? (isWaiting(run) || run.state.kind === 'closed' ? 'decide' : 'live');
  const [view, setView] = useState<View>(defaultView);
  const [sel, setSel] = useState<Sel | null>(null);
  const [handoff, setHandoff] = useState<number | null>(null);
  const [convo, setConvo] = useState<number | null>(null);
  const [focus, setFocus] = useState<{ path: string; n: number; line?: number } | undefined>();
  const [busy, setBusy] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  useEffect(() => { setView(defaultView()); setSel(null); setFocus(undefined); }, [run.id, p.initialView]); // eslint-disable-line react-hooks/exhaustive-deps
  // What the user typed in 你决定 is kept while the run can still be decided on; a closed run has
  // nothing left to decide.
  useEffect(() => { if (run.state.kind === 'closed') drafts.forget(run.id); }, [run.id, run.state.kind]);
  // Durations of a working run tick.
  const working = isWorking(run);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => tick((x) => x + 1), RUN_TICK_MS);
    return () => clearInterval(t);
  }, [working]);

  const act: Act = (a) => {
    setBusy(true);
    return api.runAction(run.id, a)
      .then((r) => { p.onRun(r); return r; })
      .catch((e) => { p.onError(String(e)); return null; })
      .finally(() => setBusy(false));
  };

  const project = p.projects.find((x) => x.id === run.project);
  const item = run.item ? p.plans[run.project]?.plan?.phases.flatMap((x) => x.items).find((i) => i.id === run.item) : undefined;
  const ph = runPhase(run);
  const acts = runActions(run);
  const why = run.state.kind === 'needs_you' ? run.state.why : null;
  const budget = run.spec.budget_usd + run.extra_usd;
  const pct = Math.min(100, (run.spent_usd / Math.max(budget, 0.01)) * 100);
  const liveN = run.state.kind === 'stage' ? run.state.attempt : null;
  const current: Sel | null = sel ?? (liveN != null ? { t: 'a', n: liveN } : run.attempts.length ? { t: 'a', n: run.attempts[run.attempts.length - 1].n } : null);
  const roleName = (id: string) => roles.find((r) => r.id === id)?.name ?? id;
  const jump = run.patch ? (path: string) => { setView('decide'); setFocus({ path, n: Date.now() }); } : undefined;

  // The line under the title: what the core is doing now (RunActivity), else the run's state.
  const live = liveN != null ? run.attempts.find((a) => a.n === liveN) : undefined;
  const nowText = p.activity
    ?? (live ? `${roleName(live.role)}${ph.label} · ${svcText(providers, live.provider, live.model)} · 已 ${span(Date.now() - live.started_ms)}`
      : run.state.kind === 'verifying' ? (run.state.clean_room ? '内核在全新的工作区里重新装依赖、离线复检' : `内核在快照 ${short(run.wt?.head)} 上离线运行检查`)
        : run.state.kind === 'awaiting_decision' ? `${gradeWords(run).label} · 净室复检做完了，等你决定`
          : why ? whyOf(why, run.state.kind === 'needs_you' ? run.state.retry : undefined).text
            : run.state.kind === 'closed' ? closedText(run)
              : run.state.kind === 'preparing' ? '正在建独立工作区，跑基线检查' : ph.label);

  const attempt = (n: number) => run.attempts.find((a) => a.n === n);
  const convoA = convo != null ? attempt(convo) : undefined;
  const convoTask = convoA ? p.tasks[convoA.task_id] : undefined;

  return (
    <RunRuntimes.Provider value={runtimes}>
    <div className={`task run ${ph.tone === 'running' ? 'glow-run' : ph.tone === 'attn' ? 'glow-attn' : ''}`}>
      <header className="task-head">
        <div className="th-main">
          <div className="th-title">
            <Orb state={ph.tone} />
            <h2 data-page-title>{shownName(run.name)}</h2>
            {run.group && <span className={`cmp-tag lane-${run.lane === 1 ? 'b' : 'a'}`} title="二选一的一条线路"><b className="lbadge xs">{run.lane === 1 ? 'B' : 'A'}</b>线路 {run.lane === 1 ? 'B' : 'A'}</span>}
            <span className={`state-tag ${ph.tone}`}>{ph.label}</span>
          </div>
          {/* The line can name files (a conflict, a git config change) and checks: shown as plain text, hidden characters marked (AW4-5). */}
          <div className={`run-now ${p.activity ? 'busy' : ''}`}>{p.activity && <span className="spin sm" />}<Plain text={nowText} /></div>
          <div className="th-meta">
            {project && <button type="button" className="th-proj" onClick={() => p.onOpenProject(project.id)}><ProjectGlyph project={project} size={16} />{project.name}</button>}
            {item && (
              <button type="button" className={`th-item s-${item.status}`} onClick={() => p.onOpenProject(run.project, 'plan', item.id)} title="在计划里查看">
                <ChartGantt size={12} />{reveal(item.title)[0]}{item.status === 'done' && <Check size={11} strokeWidth={2.6} />}
              </button>
            )}
            <span><Repeat2 size={12} />{run.round <= run.spec.max_rounds ? `第 ${run.round} 轮 / 最多 ${run.spec.max_rounds} 轮` : `第 ${run.round} 轮（你加的）`}</span>
            <span className="spend" title={`预算 ${budgetText(run.spec.budget_usd)}${run.extra_usd ? `，追加 ${budgetText(run.extra_usd)}` : ''}`}>
              <CircleDollarSign size={12} />{usd(run.spent_usd)} / {budgetText(budget)}
              <i className={`meter ${pct > 85 ? 'hot' : ''}`}><b style={{ width: `${pct}%` }} /></i>
            </span>
            {run.wt && <span className="mono"><GitCommitHorizontal size={12} />基于 {short(run.wt.base)}</span>}
            {run.spec.unattended && <span title="需要审批的操作一律自动拒绝并记下来"><Moon size={12} />无人值守</span>}
            {run.tainted && <span className="m-attn" title="有一步读过网页：之后的步骤拿到它的内容时会标上来源"><Globe size={12} />含网页内容</span>}
          </div>
        </div>
        <div className="th-actions">
          {run.group && p.onOpenGroup && (
            <button type="button" className="btn ghost" data-rv="compare" onClick={() => p.onOpenGroup?.(run.group!)} title="和另一条线路并排看事实和改动，在那里采用一条">
              <Split size={14} />二选一对比
            </button>
          )}
          {/* 你决定 starts with the request; 流程 opens it under the header (UI-21). */}
          {view === 'live' && (
            <button type="button" className={`btn ghost th-ask ${askOpen ? 'on' : ''}`} aria-expanded={askOpen} onClick={() => setAskOpen((v) => !v)}>
              <Quote size={14} />你的要求{userNotes(run).length > 0 && <span className="th-ask-n">+{userNotes(run).length}</span>}
            </button>
          )}
          <button type="button" className="btn ghost" disabled={!run.wt || run.state.kind === 'closed'} onClick={() => api.revealRun(run.id).catch((e) => p.onError(String(e)))}><FolderOpen size={14} />打开目录</button>
          {acts.stop && <button type="button" className="btn danger-ghost" disabled={busy} onClick={() => void act({ action: 'stop' })}><Square size={12} />停止</button>}
          {acts.resume && why?.kind !== 'budget' && why?.kind !== 'git_config_changed' && why?.kind !== 'plan_approval' && (
            <button type="button" className="btn ghost" disabled={busy || !!p.capped} title={p.capped ?? undefined} onClick={() => void act({ action: 'resume' })}><Play size={12} />继续</button>
          )}
        </div>
      </header>

      <nav className="tabs run-tabs">
        <button type="button" data-rv="live" className={view === 'live' ? 'on' : ''} onClick={() => setView('live')}><Workflow size={14} />流程</button>
        <button type="button" data-rv="decide" className={view === 'decide' ? 'on' : ''} onClick={() => setView('decide')}>
          <Hand size={14} />你决定{isWaiting(run) && <span className="count attn">1</span>}
        </button>
      </nav>

      {view === 'live' ? (
        <div className="run-live">
          {askOpen && <AskCard run={run} roles={roles} open className="rl-ask" />}
          <div className="rl-grid">
            <div className="rl-map">
              <StageMap run={run} providers={providers} roles={roles} sel={current} onSel={setSel} onHandoff={setHandoff} onDecide={() => setView('decide')} approvals={p.approvals} questions={p.questions} />
              <MapLegend />
            </div>
            <div className="rl-detail">
              {current?.t === 'a' && attempt(current.n) ? (
                <AttemptDetail
                  key={current.n} run={run} a={attempt(current.n)!} providers={providers} roles={roles} hasTask={!!p.tasks[attempt(current.n)!.task_id]}
                  asks={p.approvals.filter((x) => x.task_id === attempt(current.n)!.task_id)} onError={p.onError}
                  onSel={setSel} onHandoff={() => setHandoff(current.n)} onConvo={() => setConvo(current.n)} onJump={jump}
                />
              ) : current?.t === 'v' && run.verifies.find((v) => v.n === current.n) ? (
                <VerifyDetail run={run} v={run.verifies.find((v) => v.n === current.n)!} />
              ) : current?.t === 'l' && userNotes(run).some((x) => x.round === current.round) ? (
                <LoopDetail run={run} round={current.round} onSel={setSel} />
              ) : (
                <Empty icon={<Workflow size={20} />} title="还没有步骤" hint="工作区准备好、基线检查跑完后，第一步就会开始。" />
              )}
            </div>
          </div>
        </div>
      ) : (
        <DecideView
          run={run} project={project} providers={providers} roles={roles} busy={busy} act={act} capped={p.capped} focus={focus} onFocus={(path, line) => setFocus({ path, line, n: Date.now() })}
          onShowAttempt={(n) => { setSel({ t: 'a', n }); setView('live'); }} onShowLoop={(round) => { setSel({ t: 'l', round }); setView('live'); }}
        />
      )}

      {handoff != null && <HandoffModal run={run} n={handoff} onClose={() => setHandoff(null)} />}
      {convoA && convoTask && (
        <ConvoSheet onClose={() => setConvo(null)}>
          <TaskPane
            task={convoTask} providers={providers} approvals={p.approvals} roles={roles} project={project} plan={p.plans[run.project]}
            onOpenProject={p.onOpenProject} onError={p.onError}
            embed={{ chip: `流水线 · 第 ${convoA.round} 轮 · ${STAGE_NAME[convoA.kind]}`, onClose: () => setConvo(null) }}
          />
        </ConvoSheet>
      )}
    </div>
    </RunRuntimes.Provider>
  );
}

/** A step's conversation over the run: a modal sheet (Esc and its close button close it, Tab stays
 *  inside, the focus comes back to 「查看这一步的对话」). */
function ConvoSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const sheet = useRef<HTMLDivElement>(null);
  useModal(sheet, onClose);
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet glass" role="dialog" aria-modal="true" aria-label="这一步的对话" ref={sheet} tabIndex={-1}>{children}</div>
    </div>
  );
}

/** What the user asked for: the request the run started with, every 「再改一轮」 note after it,
 *  and the plan as approved, each step marked with whose words it is (UI-21). Plain text through
 *  reveal; the request folds to two lines (ASK_FOLD_CHARS) until opened. */
function AskCard({ run, roles, open: startOpen = false, className = '' }: { run: Run; roles: Role[]; open?: boolean; className?: string }) {
  const [open, setOpen] = useState(startOpen);
  const notes = userNotes(run);
  const steps = approvedSteps(run);
  const [goal, hidden] = reveal(run.goal);
  const long = goal.length > ASK_FOLD_CHARS || goal.includes('\n');
  const planner = run.plan_endorsed ? run.attempts.find((a) => a.n === run.plan_endorsed!.attempt) : undefined;
  return (
    <section className={`askcard ${open ? 'open' : ''} ${className}`} aria-label="你的要求">
      <div className="ak-head">
        <span className="ak-ic"><Quote size={13} /></span>
        <b>你的要求</b>
        <span className="dim">· 这次运行开始时你写的，内核原样交给了每一步</span>
        <span className="grow" />
        {(long || notes.length > 0 || !!steps) && (
          <button type="button" className="linkbtn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? '收起' : notes.length ? `展开 · 之后还有 ${notes.length} 次要求` : '展开'}
          </button>
        )}
      </div>
      {hidden && <div className="hidden-warn">含有不可见或改变方向的字符，已标为 ⟦U+…⟧</div>}
      <div className={`ak-goal ${open ? '' : 'clamp'}`}>{goal}</div>
      {open && notes.length > 0 && (
        <div className="ak-more">
          <div className="ak-label">之后你又要求的</div>
          {notes.map((x) => (
            <div key={x.round} className="ak-note">
              <span className="ak-round">第 {x.round} 轮</span>
              {x.note ? <span className="ak-text">{reveal(x.note)[0]}</span> : <span className="ak-text dim">没写说明：实现者拿到了上一轮的检查结果和审查意见</span>}
            </div>
          ))}
        </div>
      )}
      {open && steps && (
        <div className="ak-more">
          <div className="ak-label">你批准的方案{planner && <span className="dim"> · {roles.find((r) => r.id === planner.role)?.name ?? planner.role}提的</span>}</div>
          {steps.length ? <PlanSteps steps={steps} /> : <div className="ak-text dim">你选择了不要方案，直接开始实现。</div>}
        </div>
      )}
    </section>
  );
}

/** Approved steps, each marked with whose words it is (as pipeline.rs passes them on). */
function PlanSteps({ steps }: { steps: { title: string; owner: 'planner' | 'user' }[] }) {
  return (
    <ol className="ak-steps">
      {steps.map((s, i) => (
        <li key={i} className={s.owner === 'user' ? 'mine' : ''}>
          <span className="ak-sn">{i + 1}</span>
          <Plain text={s.title} />
          <span className={`own-tag ${s.owner}`}>{s.owner === 'user' ? '你的原话' : '规划师的原话'}</span>
        </li>
      ))}
    </ol>
  );
}

/** The user's 「再改一轮」 that started a round: their note, as the core passed it to that round's
 *  implementer (user text), and what came with it. */
function LoopDetail({ run, round, onSel }: { run: Run; round: number; onSel: (s: Sel) => void }) {
  const x = userNotes(run).find((n) => n.round === round)!;
  const first = run.attempts.find((a) => a.round === round && a.kind === 'implement');
  return (
    <section className="adetail ldetail">
      <header className="ad-head">
        <span className="ad-ic you"><Repeat2 size={14} /></span>
        <div className="ad-title">
          <b>你要求再改一轮</b><span className="dim"> · 开了第 {round} 轮</span>
          <div className="ad-sub">{clock(x.at_ms)}</div>
        </div>
      </header>
      <div className="band core">
        <div className="band-t"><PenLine size={13} />你的原话<span>内核把它作为你的话交给第 {round} 轮的每一步</span></div>
        {x.note ? <Said text={x.note} className="ld-note" /> : <p className="said-none">没写说明：实现者拿到了上一轮的检查结果和审查意见。</p>}
        <Fact k="这一轮">{x.attended ? '你在旁边：需要审批的操作会问你' : '无人值守：需要审批的操作一律自动拒绝'}</Fact>
        {x.extra_usd > 0 && <Fact k="追加预算">{usd(x.extra_usd)}</Fact>}
        {first && <Fact k="之后"><button type="button" className="linkbtn" onClick={() => onSel({ t: 'a', n: first.n })}>看第 {round} 轮的「实现」</button></Fact>}
      </div>
    </section>
  );
}

function closedText(r: Run): string {
  const o = r.outcome;
  if (o?.kind === 'applied') return `已应用到项目：${o.files} 个文件的改动（没有提交）`;
  if (o?.kind === 'kept_branch') return `已保留为分支 ${o.branch}`;
  if (o?.kind === 'discarded') return o.by.startsWith('sibling:') ? '另一条流水线被选用，这一条已被取代' : '你放弃了这次运行，工作区已删除';
  return '已结束';
}

// ----- the stage map ----------------------------------------------------------------------------

type Box = { x: number; y: number; w: number; h: number };

function StageMap({ run, providers, roles, sel, onSel, onHandoff, onDecide, approvals, questions }: {
  run: Run; providers: ProviderInfo[]; roles: Role[]; sel: Sel | null; onSel: (s: Sel) => void; onHandoff: (n: number) => void; onDecide: () => void;
  /** Tool approvals waiting now: the live stage's node says it is blocked on you (AU-2). */
  approvals: PermissionEvent[];
  /** Questions waiting now: they block the stage the same way. */
  questions: QuestionWait[];
}) {
  const model: MapModel = useMemo(() => mapModel(run), [run]);
  const { tx } = useI18n();
  const grid = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<Record<string, Box>>({});
  const uid = `m${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  // Connectors are drawn between the nodes as laid out: measure them after every layout change, in
  // the map's own box. A node inside its tooltip's host is placed against that host, so its own
  // offsets are added up the chain to the map (its offsets alone put its wires at the map's corner).
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const measure = () => {
      const next: Record<string, Box> = {};
      el.querySelectorAll<HTMLElement>('[data-cell]').forEach((c) => {
        let x = 0;
        let y = 0;
        for (let n: HTMLElement | null = c; n && n !== el; n = n.offsetParent as HTMLElement | null) { x += n.offsetLeft; y += n.offsetTop; }
        next[c.dataset.cell!] = { x, y, w: c.offsetWidth, h: c.offsetHeight };
      });
      setGeo((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
    };
    measure();
    void document.fonts?.ready.then(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [model]);

  // Every column can shrink (layout.ts): the map fits its card at any width, and 「你决定」 stays in view.
  const tracks = mapTracks(model.cols.map((c) => c.kind));
  const liveN = run.state.kind === 'stage' ? run.state.attempt : null;
  const lastN = run.attempts[run.attempts.length - 1]?.n;

  const wires: ReactNode[] = [];
  const over: ReactNode[] = [];
  const chip = (key: string, x: number, y: number, n: number, tainted: boolean, withheld: boolean) => {
    const a = run.attempts.find((b) => b.n === n);
    over.push(
      <button
        type="button" key={key} className={`hchip ${tainted ? 'taint' : ''} ${withheld ? 'held' : ''}`} style={{ left: x, top: y }} onClick={() => onHandoff(n)}
        title={`交接包：${a ? `「${STAGE_NAME[a.kind]}」第 ${a.round} 轮` : ''}开始时拿到的原文${tainted ? '（带着网页内容）' : ''}${withheld ? '；有些原话被扣下，没有发给第三方服务' : ''}`}
        aria-label="查看交接包"
      >
        {withheld ? <LockKeyhole size={10} /> : <PackageOpen size={10} />}
      </button>,
    );
  };
  for (const e of model.edges) {
    const a = geo[e.from];
    const b = geo[e.to];
    if (!a || !b) continue;
    const y = (a.y + a.h / 2 + b.y + b.h / 2) / 2;
    const x1 = a.x + a.w;
    const x2 = b.x;
    const tone = e.tainted ? 't' : e.live ? 'l' : 'n';
    if (e.tainted) wires.push(<path key={`${e.from}>${e.to}:g`} className="wire glow" d={`M${x1 + 1} ${y} L${x2 - 1} ${y}`} />);
    wires.push(<path key={`${e.from}>${e.to}`} data-wire={`${e.from}>${e.to}`} className={`wire ${e.tainted ? 'taint' : ''} ${e.pending ? 'pending' : ''} ${e.live ? 'live' : ''}`} d={`M${x1 + 1} ${y} L${x2 - 2} ${y}`} markerEnd={`url(#${uid}-${tone})`} />);
    if (e.inputs != null) chip(`h${e.from}>${e.to}`, (x1 + x2) / 2, y, e.inputs, e.tainted, e.withheld);
  }
  for (const r of model.reworks) {
    const a = geo[r.from];
    const b = geo[r.to];
    if (!a || !b) continue;
    const x1 = a.x + a.w / 2;
    const y1 = a.y + a.h;
    const x2 = b.x + b.w / 2;
    const y2 = b.y;
    const my = (y1 + y2) / 2;
    // a cause the window has no words for: its id in mono, in the attn tone (W0); step 6's (unfinished work handed in, tests
    // that pass on the old code) in amber, as a review's (anti-laziness-spec §5.3)
    const ev = EVIDENCE_CAUSES.includes(r.cause);
    const tone = r.tainted ? 't' : r.generic ? 'a' : r.cause === 'checks' ? 'b' : r.cause === 'review' || ev ? 'a' : 'u';
    wires.push(<path key={`rw${r.from}`} className={`wire rework c-${r.cause}${ev ? ' ev-cause' : ''} ${r.tainted ? 'taint' : ''}`} d={`M${x1} ${y1 + 1} C${x1} ${my + 10} ${x2} ${my - 10} ${x2} ${y2 - 2}`} markerEnd={`url(#${uid}-${tone})`} />);
    over.push(<span key={`rl${r.from}`} className={`rw-label c-${r.cause}${r.generic ? ' mono attn-text' : ''}${ev ? ' ev-cause' : ''}`} style={{ left: (x1 + x2) / 2, top: my - 6 }}><Repeat2 size={10} />{namedText(r.label, tx)}</span>);
    if (r.inputs != null) chip(`hr${r.from}`, x2, y2 - 11, r.inputs, r.tainted, r.withheld);
  }

  const node = (c: MapCell) => {
    if (c.t === 'stage') return <StageNode cell={c} run={run} providers={providers} roles={roles} liveN={liveN} lastN={lastN} sel={sel} onSel={onSel} approvals={approvals} questions={questions} />;
    if (c.t === 'check') return <CheckNode cell={c} run={run} sel={sel} onSel={onSel} />;
    return <YouNode cell={c} run={run} sel={sel} onClick={onDecide} onLoop={(round) => onSel({ t: 'l', round })} />;
  };

  return (
    <div className="smap" ref={grid} style={{ '--map-cols': tracks.columns, '--map-cols-tight': tracks.tight, maxWidth: tracks.maxWidth } as CSSProperties}>
      {model.cols.map((c, i) => (
        <div key={c.key} className={`smap-col k-${c.kind}`} style={{ gridRow: 1, gridColumn: i + 2 }}>
          {/* the core's columns shorten their heading on a narrow map */}
          {c.kind === 'check' || c.kind === 'clean' ? <><span className="sc-long">{c.label}</span><span className="sc-short" aria-hidden="true">{c.kind === 'clean' ? '净室' : '内核'}</span></> : c.label}
        </div>
      ))}
      {model.rows.map((row, ri) => (
        <Fragment key={row.round}>
          <div className="smap-round" style={{ gridRow: ri + 2, gridColumn: 1 }} title={row.round <= run.spec.max_rounds ? `第 ${row.round} 轮` : `第 ${row.round} 轮：你加的一轮`}><b>{row.round}</b><i>轮</i></div>
          {row.cells.map((c) => (
            <div key={c.key} className={`smap-cell k-${c.col.kind}`} style={{ gridRow: ri + 2, gridColumn: model.cols.findIndex((x) => x.key === c.col.key) + 2 }}>{node(c)}</div>
          ))}
        </Fragment>
      ))}
      <svg className="smap-wires" aria-hidden="true">
        <defs>
          {(['n', 'l', 't', 'b', 'a', 'u'] as const).map((k) => (
            <marker key={k} id={`${uid}-${k}`} viewBox="0 0 8 8" refX="6.5" refY="4" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M0.5 0.8 L7 4 L0.5 7.2 z" className={`arrow a-${k}`} />
            </marker>
          ))}
        </defs>
        {wires}
      </svg>
      {over}
    </div>
  );
}

/** A stage's node: who did it and how it ended on the first line, the model under it, then what it
 *  cost. The cost line is the first thing a narrow map drops (styles.css), so the end mark sits in
 *  the first line, where it always shows. */
function StageNode({ cell, run, providers, roles, liveN, lastN, sel, onSel, approvals, questions }: {
  cell: Extract<MapCell, { t: 'stage' }>; run: Run; providers: ProviderInfo[]; roles: Role[]; liveN: number | null; lastN: number | undefined;
  sel: Sel | null; onSel: (s: Sel) => void; approvals: PermissionEvent[]; questions: QuestionWait[];
}) {
  const a = cell.attempts[cell.attempts.length - 1];
  const kind = cell.col.stage!;
  // its agent (runtime-spec §8.3): the monogram on the node, the name and version in its tooltip
  const { t } = useI18n();
  const list = useContext(RunRuntimes);
  const runtimeName = useRuntimeLabel(list);
  if (!a) {
    const spec = run.spec.stages.find((s) => s.kind === kind);
    const waitsPlan = run.state.kind === 'needs_you' && run.state.why.kind === 'plan_approval';
    const noPlan = waitsPlan && run.state.kind === 'needs_you' && !!run.state.retry;
    return (
      <div data-cell={cell.key} className="mnode ghost" style={hueStyle(hueOf(spec?.role ?? kind))} title={noPlan ? '方案没交上来：等你决定怎么继续' : waitsPlan ? '等你批准方案后开始' : '还没开始'}>
        <span className="mn-top"><span className="mn-role">{STAGE_NAME[kind]}</span></span>
        <span className="mn-meta">{noPlan ? '等你决定' : waitsPlan ? '等你批准方案' : '等待中'}</span>
      </div>
    );
  }
  const role = roles.find((r) => r.id === a.role);
  const live = a.n === liveN;
  const attn = run.state.kind === 'needs_you' && a.n === lastN;
  const g = agentOf(a);
  // on the narrow node the monogram tells stages apart only where the run used more than one agent (the detail and the
  // ledger always name it); one agent everywhere keeps the node's room for its model
  const mixed = new Set(run.attempts.map((x) => agentOf(x).id)).size > 1;
  const glyph = g.id && mixed ? list?.find((x) => x.id === g.id)?.glyph : undefined;
  const agent = g.id ? (g.version ? t('task.session.runtime', { runtime: runtimeName(g.id), version: g.version }) : runtimeName(g.id)) : null;
  const ok = a.end === 'submitted';
  const failed = !!a.end && !ok;
  const on = sel?.t === 'a' && cell.attempts.some((b) => b.n === sel.n);
  const third = !!run.spec.stages[a.stage]?.third_party;
  const dur = (a.ended_ms ?? Date.now()) - a.started_ms;
  const autoDenied = a.auto_denied.length;
  const ended = live ? `进行中，已 ${span(dur)}` : a.end ? `${END_TEXT[a.end]} · ${costText(a)} · ${span(dur)}` : '';
  // The live stage is blocked on you: amber, and selecting it shows the approval (AU-2).
  const asks = live ? approvals.filter((x) => x.task_id === a.task_id).length + questions.filter((q) => q.task_id === a.task_id).length : 0;
  // The facts a narrow map leaves out (the service, the cost, the time), on hover and on keyboard focus alike (AU-14).
  const tip = [`${STAGE_NAME[a.kind]} · 第 ${a.round} 轮 · ${svcText(providers, a.provider, a.model)}`, ...(agent ? [agent] : []), ...(ended ? [ended] : []), ...(asks ? [`有 ${asks} 个操作在等你审批：选中这一步，就在右边审批。`] : [])];
  return (
    <Tip lines={tip} side="down" className="node-tip">
    {(describedBy) => <button
      type="button" data-cell={cell.key} data-n={a.n} className={`mnode ${live ? 'live' : ''} ${attn || asks ? 'attn' : ''} ${asks ? 'asks' : ''} ${on ? 'on' : ''} ${failed ? 'failed' : ''}`}
      style={hueStyle(hueOf(a.role))} onClick={() => onSel({ t: 'a', n: a.n })} aria-describedby={describedBy}
    >
      <span className="mn-top">
        <RoleIcon role={role ?? { id: a.role, icon: 'bot' }} size={11} />
        <span className="mn-role">{role?.name ?? a.role}</span>
        {cell.attempts.length > 1 && <span className="mn-x">×{cell.attempts.length}</span>}
        <span className="mn-end">{live ? <Orb state="running" size={6} /> : ok ? <Check size={12} strokeWidth={2.8} /> : failed ? <X size={12} strokeWidth={2.8} /> : null}</span>
      </span>
      <span className="mn-model">{glyph && <RuntimeGlyph glyph={glyph} size={12} />}<span className={`mn-pdot ${third ? 'third' : ''}`} /><span>{modelShort(providers, a.provider, a.model)}</span></span>
      <span className="mn-meta">{asks ? <span className="mn-asks"><Hand size={10} />{asks} 个操作等你</span> : live ? `已 ${span(dur)}` : failed && a.end ? END_TEXT[a.end] : `${costText(a)} · ${span(dur)}`}</span>
      {(a.reverted.length > 0 || autoDenied > 0 || attemptTainted(a)) && (
        <span className="mn-marks">
          {a.reverted.length > 0 && <i className="mk block" title={`内核撤回了 ${a.reverted.length} 个越权改动`}><Undo2 size={10} />{a.reverted.length}</i>}
          {autoDenied > 0 && <i className="mk" title={`自动拒绝了 ${autoDenied} 个需要审批的操作`}><Ban size={10} />{autoDenied}</i>}
          {attemptTainted(a) && <i className="mk attn" title={a.used_web ? '这一步读过网页' : '拿到的内容来自读过网页的步骤'}><Globe size={10} /></i>}
        </span>
      )}
    </button>}
    </Tip>
  );
}

/** The core's own node, a receipt: which checks failed (and whether the baseline passed them), or
 *  how many passed. A narrow map shows the count only (cn-brief); the checks that failed are in its
 *  tooltip, on hover and on keyboard focus alike, as a stage node's facts are (AU-14, W12). */
function CheckNode({ cell, run, sel, onSel }: { cell: Extract<MapCell, { t: 'check' }>; run: Run; sel: Sel | null; onSel: (s: Sel) => void }) {
  const clean = cell.col.kind === 'clean';
  const v = cell.verifies[cell.verifies.length - 1];
  const name = <>{clean ? <Sparkles size={11} /> : <ShieldCheck size={11} />}<span className="cn-name">{clean ? '净室' : '内核'}</span></>;
  if (!v) {
    return (
      <div data-cell={cell.key} className={`mcore ${cell.live ? 'live' : 'ghost'}`} title={cell.live ? '检查中' : '还没到'}>
        <span className="cn-top">{name}</span>
        <span className="cn-line zh">{cell.live ? <><span className="spin sm" /><span className="cn-doing">检查中</span></> : '—'}</span>
      </div>
    );
  }
  const bad = v.checks.filter((c) => !c.ok || c.moved);
  const passed = v.checks.length - bad.length;
  const setupFailed = v.clean_room && v.setup_ok === false;
  const on = sel?.t === 'v' && cell.verifies.some((x) => x.n === sel.n);
  const tip = [
    `${clean ? '净室复检' : '内核检查'} v${v.n}：${checksText(v, envChangedFor(run, v))}`,
    ...(setupFailed ? ['准备命令失败：检查跑在没准备好的工作区上'] : []),
    ...(bad.length ? [`没通过：${bad.map((c) => c.id).join('、')}`] : v.checks.length ? [`${passed}/${v.checks.length} 个检查报告通过`] : []),
    '点开看每个检查和基线',
  ];
  return (
    <Tip lines={tip} side="down" className="node-tip">
    {(describedBy) => <button
      type="button" data-cell={cell.key} data-v={v.n} className={`mcore ${v.ok ? 'ok' : 'bad'} ${on ? 'on' : ''} ${cell.live ? 'live' : ''}`} onClick={() => onSel({ t: 'v', n: v.n })}
      aria-describedby={describedBy}
    >
      <span className="cn-top">{name}<span className="cn-n">v{v.n}</span></span>
      <span className="cn-full">
        {setupFailed && <span className="cn-line zh bad">✗ 准备</span>}
        {bad.length
          ? bad.slice(0, 2).map((c) => (
            <Fragment key={c.id}>
              <span className="cn-line bad" title={c.id}>✗ {c.id}</span>
              {c.baseline_ok === true && <span className="cn-line zh base">✓ 基线</span>}
            </Fragment>
          ))
          : v.checks.length ? <span className="cn-line ok">✓ {passed}/{v.checks.length}</span> : !setupFailed && <span className="cn-line zh">没有检查</span>}
      </span>
      <span className={`cn-brief ${v.ok ? 'ok' : 'bad'}`}>{v.ok ? '✓' : '✗'}{v.checks.length > 0 && <i> {passed}/{v.checks.length}</i>}</span>
    </button>}
    </Tip>
  );
}

const YOU_ICON: Record<YouState, ReactNode> = {
  waiting: <Hand size={14} />, needs: <Hand size={14} />, done: <Check size={14} strokeWidth={2.6} />, rework: <Repeat2 size={14} />, busy: <span className="spin sm" />, idle: <Hand size={14} />,
};

function YouNode({ cell, run, sel, onClick, onLoop }: { cell: Extract<MapCell, { t: 'you' }>; run: Run; sel: Sel | null; onClick: () => void; onLoop: (round: number) => void }) {
  const o = run.outcome?.kind;
  const icon = cell.state === 'done' ? (o === 'kept_branch' ? <GitBranch size={14} /> : o === 'discarded' ? <X size={14} /> : YOU_ICON.done) : YOU_ICON[cell.state];
  // A past 「再改一轮」 opens what the user asked for then (UI-21); the current one is the decision.
  const loop = cell.state === 'rework' ? userNotes(run).find((x) => x.round === cell.round + 1) : undefined;
  if (loop) {
    const on = sel?.t === 'l' && sel.round === loop.round;
    return (
      <button type="button" data-cell={cell.key} className={`myou s-${cell.state} ${on ? 'on' : ''}`} onClick={() => onLoop(loop.round)} aria-label={`${cell.label}：看你这一次的要求`}>
        <span className="my-ic">{icon}</span>
        <i>{cell.label}</i>
      </button>
    );
  }
  return (
    <button type="button" data-cell={cell.key} className={`myou s-${cell.state} ${o ? `o-${o}` : ''}`} onClick={onClick} title={`${cell.label}：到「你决定」`} aria-label={`${cell.label}：到「你决定」`}>
      <span className="my-ic">{icon}</span>
      <i>{cell.label}</i>
    </button>
  );
}

function MapLegend() {
  return (
    <div className="smap-legend">
      <span><i className="lg-wire" />按顺序交接</span>
      <span><i className="lg-chip"><PackageOpen size={9} /></i>交接包：点开看那一步拿到的原文</span>
      <span><i className="lg-wire rework" />返工，标着内核记下的原因</span>
      <span><i className="lg-wire taint" />带着网页内容</span>
      <span><i className="lg-chip held"><LockKeyhole size={9} /></i>有原话没发给第三方服务</span>
    </div>
  );
}

// ----- one attempt: what the core recorded vs what the agent says -------------------------------

function AttemptDetail({ run, a, providers, roles, hasTask, asks, onError, onSel, onHandoff, onConvo, onJump }: {
  run: Run; a: Attempt; providers: ProviderInfo[]; roles: Role[]; hasTask: boolean;
  /** Tool approvals this step's task waits on now: offered here, first (AU-2). */
  asks: PermissionEvent[]; onError: (m: string) => void;
  onSel: (s: Sel) => void; onHandoff: () => void; onConvo: () => void; onJump?: (path: string) => void;
}) {
  const { t, fmt } = useI18n();
  const role = roles.find((r) => r.id === a.role);
  const third = !!run.spec.stages[a.stage]?.third_party;
  const withheld = attemptHeld(run, a);
  const verifies = run.verifies.filter((v) => v.after_attempt === a.n);
  const live = run.state.kind === 'stage' && run.state.attempt === a.n;
  const same = run.attempts.filter((b) => b.kind === a.kind && b.round === a.round);
  const writes = a.kind === 'implement' || a.kind === 'test';
  const x = a.artifact;
  const loop = run.loops.find((l) => l.cause.kind === 'review' && l.cause.attempt === a.n);
  // What the user said that this attempt was given: the plan as approved (on the plan attempt the
  // approval names), the note of the 「再改一轮」 that opened this round (UI-21).
  const endorsed = run.plan_endorsed?.attempt === a.n ? approvedSteps(run) : null;
  const asked = a.round > 1 ? userNotes(run).find((n) => n.round === a.round) : undefined;
  // What Secure ADE found in the step's change (anti-laziness-spec §5.3), beside the claims: for a step that writes, and for
  // one sent back before it handed in; nothing from an older core.
  const ev = a.evidence && (writes || a.evidence.stop_pushes > 0 || a.evidence.hits.length > 0) ? a.evidence : null;
  return (
    <section className="adetail" style={hueStyle(hueOf(a.role))}>
      <header className="ad-head">
        <span className="ad-ic"><RoleIcon role={role ?? { id: a.role, icon: 'bot' }} size={14} /></span>
        <div className="ad-title">
          <b>{STAGE_NAME[a.kind]}</b><span className="dim"> · 第 {a.round} 轮 · {role?.name ?? a.role}</span>
          <div className="ad-sub rt-inline-row">{agentOf(a).id && <><AttemptAgent a={a} version /><span className="dim" aria-hidden="true">·</span></>}<span>{svcText(providers, a.provider, a.model)}</span>{third && <span className="third-tag">第三方服务</span>}</div>
        </div>
        <span className="grow" />
        {same.length > 1 && (
          <span className="seg sm">{same.map((b, i) => <button type="button" key={b.n} className={b.n === a.n ? 'on' : ''} onClick={() => onSel({ t: 'a', n: b.n })}>第 {i + 1} 次</button>)}</span>
        )}
        <span className="mono dim">a{a.n}</span>
      </header>
      {asks.length > 0 && (
        <div className="ad-asks">
          <div className="ad-asks-t"><Hand size={13} />这一步在等你审批 {asks.length} 个操作，审批之前它停在这里</div>
          {asks.map((x) => <ApprovalCard key={x.request_id} p={x} onError={onError} />)}
        </div>
      )}
      <div className="ad-acts">
        <button type="button" className="btn ghost sm" disabled={!hasTask} onClick={onConvo}><MessagesSquare size={13} />查看这一步的对话</button>
        {a.inputs.length > 0 && <button type="button" className="btn ghost sm" onClick={onHandoff}>{withheld ? <LockKeyhole size={13} /> : <PackageOpen size={13} />}交接包 · {a.inputs.length} 项</button>}
        {attemptTainted(a) && <span className="adc attn"><Globe size={11} />网页</span>}
        {withheld && <span className="adc" title="这一步用的是第三方服务：看过机密记忆的步骤写的原话没有交给它"><LockKeyhole size={11} />机密已隐去</span>}
        {x && <span className="adc mono" title={`交的结果的 sha256：${x.sha256}`}>sha256 {x.sha256.slice(0, 8)}</span>}
        {!hasTask && <span className="dim small">对话随重启清除，内核记录仍在</span>}
      </div>
      <div className={`ad-bands${ev ? ' ev-bands' : ''}`}>
        <div className="band core">
          <div className="band-t"><ShieldCheck size={13} />内核记录<span>Secure ADE 记下的，agent 改不了</span></div>
          <Fact k="结果">
            {live ? <span className="live-dot">进行中</span> : a.end ? <span className={a.end === 'submitted' ? 'ok' : 'bad'}>{END_TEXT[a.end]}</span> : '进行中'}
            {a.nudged && <span className="dim"> · 内核提醒过它交结果</span>}
          </Fact>
          <Fact k="用时">{span((a.ended_ms ?? Date.now()) - a.started_ms)}<span className="dim"> · {clock(a.started_ms)} 开始</span></Fact>
          <Fact k="花费">
            {costText(a)}{a.turns != null && <span className="dim"> · {a.turns} 轮对话</span>}
            {a.cost_estimated && <span className="dim"> · 估算：这一步在一轮对话中途结束，没有报出花费，内核按它的上限或用时估的</span>}
          </Fact>
          {writes && (
            <Fact k="文件">
              {a.files.length ? (
                <span className="f-list">
                  {a.files.map((f) => (
                    <span key={f.path} className="f-item mono"><i className={`fstat s-${f.status[0]}`}>{f.status[0]}</i><Plain text={f.path} /><b className="n-add">+{f.additions}</b><b className="n-del">−{f.deletions}</b></span>
                  ))}
                </span>
              ) : a.end ? '没有改文件' : '—'}
            </Fact>
          )}
          {a.reverted.map((path) => (
            <div key={path} className="core-line block"><Undo2 size={12} /><span>内核撤回了越权改动：<Plain className="mono" text={path} />（{revertWhy(path, a.kind)}）</span></div>
          ))}
          {a.auto_denied.map((d, i) => (
            <div key={i} className="core-line block">
              <Ban size={12} />
              <span>{d.by === 'tainted' ? '含网页内容，自动拒绝' : '无人值守，自动拒绝'}：<DeniedName d={d} /> <Plain className="mono" text={d.target} /></span>
            </div>
          ))}
          {/* The core counts these apart from the automatic refusals listed above (CONF-10). */}
          {a.denied > 0 && <div className="core-line block"><Ban size={12} /><span>策略或你拒绝了 {a.denied} 个操作</span></div>}
          {verifies.map((v) => (
            <Fact key={v.n} k={v.clean_room ? '净室复检' : '之后的检查'}>
              <span className="ck-row">{v.checks.map((c) => <CheckChip key={c.id} c={c} />)}{!v.checks.length && '没有检查'}</span>
            </Fact>
          ))}
          {writes && <Fact k="提交"><span className="mono">{short(a.commit_before)} → {a.commit_after ? short(a.commit_after) : '…'}</span></Fact>}
          <Fact k="审计链"><span className="mono" title={a.audit_head ?? undefined}>{a.audit_head ? a.audit_head.slice(0, 12) : live ? '进行中' : '—'}</span></Fact>
          {a.inputs.length > 0 && (
            <Fact k="拿到">
              <span className="in-list">{a.inputs.map((id) => <span key={id} className={`inchip ${inputHeld(run, a, id) ? 'held' : ''}`} title={inputHeld(run, a, id) ? '它写的原话没有交给这个第三方服务，只给了内核记录' : undefined}>{inputHeld(run, a, id) && <LockKeyhole size={10} />}<b className="mono">{id}</b>{inputName(run, id)}</span>)}</span>
            </Fact>
          )}
          {a.used_web && <div className="core-line attn"><Globe size={12} /><span>这一步读过网页：之后拿到它内容的步骤都标为「含网页内容」，需要审批的操作一律拒绝</span></div>}
          {!a.used_web && a.tainted_in && <div className="core-line attn"><Globe size={12} /><span>拿到的内容来自读过网页的步骤：需要审批的操作一律拒绝</span></div>}
          {/* step 6 (anti-laziness-spec §4.7): the changed files a review was not asked to read, a core fact */}
          {x?.not_reviewed?.length ? <div className="core-line attn"><EyeOff size={12} /><span>{t('ev.run.not_reviewed', { list: fmt.list(x.not_reviewed) })}</span></div> : null}
          {attemptPrivate(a) && <div className="core-line"><LockKeyhole size={12} /><span>看过只给本机或 Anthropic 的记忆：它写的原话不会交给第三方服务</span></div>}
          {withheld && <div className="core-line"><LockKeyhole size={12} /><span>它用的是第三方服务：{a.inputs.filter((id) => inputHeld(run, a, id)).join('、')} 看过机密记忆，交接包里只有它们的内核记录，原话没有给它</span></div>}
          {loop && <div className="core-line"><Repeat2 size={12} /><span>内核据此开了第 {loop.to_round} 轮</span></div>}
          {asked && <div className="core-line"><PenLine size={12} />{asked.note ? <span>这一轮是你要求的：<Plain text={asked.note} /></span> : <span>这一轮是你要求的，没写说明。</span>}</div>}
          {endorsed && (
            <div className="ad-approved">
              <div className="cl-h">你批准的方案</div>
              {endorsed.length ? <PlanSteps steps={endorsed} /> : <span className="dim small">你选择了不要方案，直接开始实现。</span>}
            </div>
          )}
        </div>
        {ev && <AttemptBand run={run} a={a} e={ev} />}
        <div className="band said-band">
          <div className="band-t"><Quote size={13} />agent 的说法 · 未验证<span>它自己写的，可能不对</span></div>
          <Claims a={a} live={live} onJump={onJump} />
        </div>
      </div>
    </section>
  );
}

/** An attempt's agent as a monogram only, where a row has no room for its name (the ledger: the service follows). */
function AttemptGlyph({ a }: { a: Attempt }) {
  const list = useContext(RunRuntimes);
  const id = agentOf(a).id;
  const glyph = id ? list?.find((x) => x.id === id)?.glyph : undefined;
  return glyph ? <RuntimeGlyph glyph={glyph} size={12} /> : null;
}

function Fact({ k, children }: { k: string; children: ReactNode }) {
  return <div className="fact"><span className="fk">{k}</span><span className="fv">{children}</span></div>;
}

function CheckChip({ c }: { c: Verify['checks'][number] }) {
  const ok = c.ok && !c.moved;
  return (
    <span className={`ckc ${ok ? 'ok' : 'bad'}`} title={`${(c.ms / 1000).toFixed(1)} s${c.baseline_ok == null ? '' : c.baseline_ok ? ' · 基线通过' : ' · 基线也失败'}`}>
      {c.id} {ok ? '✓' : '✗'}{!ok && c.baseline_ok === true && <em>基线 ✓</em>}
    </span>
  );
}

function Claims({ a, live, onJump }: { a: Attempt; live: boolean; onJump?: (path: string) => void }) {
  const { t } = useI18n();
  const x = a.artifact;
  if (!x) return <p className="said-none">{live ? '还没交结果。交了之后，它的说法会出现在这里，和内核记录对照着看。' : '这一步没有交结果。'}</p>;
  const b = x.body;
  return (
    <div className="claims">
      <Said text={x.summary} className="said-sum" />
      {x.after_web && <div className="said-flag"><Globe size={11} />交结果之前读过网页</div>}
      {b.kind === 'plan' && (
        <>
          <ol className="cl-steps">{b.steps.map((s, i) => <li key={i}><Said text={s.title} className="cl-t" />{s.detail && <Said text={s.detail} className="cl-d" />}{s.files.length > 0 && <Said text={s.files.join('  ')} className="cl-files mono" />}</li>)}</ol>
          {b.risks.length > 0 && <><div className="cl-h">风险</div>{b.risks.map((r, i) => <Said key={i} text={r} className="cl-li" />)}</>}
        </>
      )}
      {b.kind === 'change' && (
        <>
          {b.notes && <><div className="cl-h">说明</div><Said text={b.notes} /></>}
          {b.addressed.length > 0 && <><div className="cl-h">说已处理</div>{b.addressed.map((r, i) => <Said key={i} text={`${r.finding}：${r.response}`} className="cl-li" />)}</>}
          {b.disputes.length > 0 && <><div className="cl-h">对测试有异议</div>{b.disputes.map((d, i) => <Said key={i} text={`${d.test_file}：${d.reason}`} className="cl-li" />)}</>}
          {b.needs.length > 0 && <><div className="cl-h">想做但被拒的</div>{b.needs.map((n, i) => <Said key={i} text={n} className="cl-li" />)}</>}
          {/* step 6 (anti-laziness-spec §2.3): the blocked report's note and the suggestions beyond the request, as it wrote them;
              its status and open items are in the evidence band beside this one */}
          {b.blocked && <><div className="cl-h">{t('ev.section.blocked')}</div><Said text={b.blocked.note} className="cl-li" /></>}
          {b.followups?.length ? <><div className="cl-h">{t('ev.run.followups')}</div>{b.followups.map((f, i) => <Said key={i} text={f} className="cl-li" />)}</> : null}
        </>
      )}
      {b.kind === 'tests' && (
        <>
          {b.cases.length > 0 && <><div className="cl-h">测试用例 · {b.cases.length}</div>{b.cases.map((c, i) => <Said key={i} text={`${c.name} — ${c.behaviour}`} className="cl-li" />)}</>}
          {b.findings.length > 0 && <><div className="cl-h">发现的问题</div>{b.findings.map((f) => <FindingRow key={f.id} f={f} onJump={onJump} />)}</>}
        </>
      )}
      {b.kind === 'review' && (
        <>
          <div className={`cl-verdict ${b.verdict}`}>审查者选的结论：{b.verdict === 'approve' ? '通过' : '要求修改'}</div>
          {b.findings.length > 0 ? b.findings.map((f) => <FindingRow key={f.id} f={f} onJump={onJump} />) : <p className="said-none">没有列出问题。</p>}
        </>
      )}
    </div>
  );
}

function FindingRow({ f, onJump }: { f: Finding; onJump?: (path: string) => void }) {
  const at = `${f.file}${f.line != null ? `:${f.line}` : ''}`;
  return (
    <div className={`finding sev-${f.severity}`}>
      <span className={`sev ${f.severity}`}>{SEV[f.severity]}</span>
      <div className="f-main">
        <Said text={f.title} className="f-title" />
        <div className="f-at">
          {/* A jump link only when the core found that file and line in the submitted tree. */}
          {f.anchored && onJump ? <button type="button" className="linkbtn mono" onClick={() => onJump(f.file)}><Plain text={at} /></button> : <Plain className="mono" text={at} />}
          {!f.anchored && <span className="unanch" title="内核在这一步交的代码里没找到这个文件和行">未锚定</span>}
          <span className="dim">· {f.area === 'tests' ? '测试' : '代码'}</span>
        </div>
        {f.detail && <Said text={f.detail} className="f-detail" />}
        {f.suggestion && <Said text={f.suggestion} className="f-sug" />}
      </div>
    </div>
  );
}

function VerifyDetail({ run, v }: { run: Run; v: Verify }) {
  const after = run.attempts.find((a) => a.n === v.after_attempt);
  const loop = run.loops.find((l) => l.cause.kind === 'checks' && l.cause.verify === v.n);
  const must = (id: string) => !!run.spec.checks.find((c) => c.id === id)?.must_pass;
  return (
    <section className="adetail vdetail">
      <header className="ad-head">
        <span className="ad-ic core"><ShieldCheck size={14} /></span>
        <div className="ad-title">
          <b>{v.clean_room ? '净室复检' : '内核检查'}</b><span className="dim"> · v{v.n}{after ? ` · 在「${STAGE_NAME[after.kind]}」第 ${after.round} 轮之后` : ''}</span>
          <div className="ad-sub">快照 <span className="mono">{short(v.commit)}</span> · {clock(v.at_ms)}</div>
        </div>
      </header>
      <p className="vd-lede">
        {v.clean_room
          ? '内核把最终的快照放进一个全新的工作区，先跑准备命令，再离线运行检查：agent 留在工作区里的东西都不算数。'
          : '内核给工作区拍了快照，离线运行检查。'}
        检查命令来自你的项目设置，不来自仓库；内核只看检查的退出码，不看 agent 怎么说。{CHECKS_SELF_REPORTED}：通过不等于证明代码没问题。
      </p>
      {v.clean_room && v.setup_ok != null && <div className={`vd-setup ${v.setup_ok ? 'ok' : 'bad'}`}>{v.setup_ok ? <Check size={12} /> : <X size={12} />}准备命令{v.setup_ok ? '成功' : '失败'}</div>}
      <div className="vd-table">
        <div className="vd-row th"><span>检查</span><span>结果</span><span>用时</span><span>基线</span></div>
        {v.checks.map((c) => {
          const ok = c.ok && !c.moved;
          return (
            <div key={c.id} className={`vd-row ${ok ? 'ok' : 'bad'}`}>
              <span className="mono">{c.id}{must(c.id) && <i className="vd-must">必须通过</i>}</span>
              <span>{c.moved ? '改了跟踪的文件' : c.ok ? '报告通过' : c.timed_out ? '超时' : c.exit_code == null ? '没能运行' : `失败（退出码 ${c.exit_code}）`}</span>
              <span className="mono">{(c.ms / 1000).toFixed(1)} s</span>
              <span className={c.baseline_ok === true && !ok ? 'regress' : ''}>{c.baseline_ok == null ? '—' : c.baseline_ok ? '通过' : '也失败'}</span>
            </div>
          );
        })}
        {!v.checks.length && <div className="vd-row"><span className="dim">这次运行没有检查</span></div>}
      </div>
      {v.regressed.length > 0 && <div className="core-line block"><TriangleAlert size={12} /><span>{v.regressed.join('、')} 退步：基线时通过，现在失败</span></div>}
      {v.failed.length > 0 && <div className="core-line block"><X size={12} /><span>{v.failed.join('、')} 没通过</span></div>}
      {v.ok && <div className="core-line ok"><Check size={12} /><span>全部报告通过{v.clean_room ? '：这就是你决定时看到的结果' : ''}</span></div>}
      {loop && <div className="core-line"><Repeat2 size={12} /><span>内核据此开了第 {loop.to_round} 轮，从实现重新开始</span></div>}
      {v.checks.filter((c) => (!c.ok || c.moved) && c.tail.trim()).map((c) => (
        <div key={c.id} className="vd-tail">
          <div className="io-label">{c.id} 的输出末尾 · 仓库代码打印的，不可信</div>
          <Revealed text={c.tail} />
        </div>
      ))}
    </section>
  );
}

// ----- the handoff packet ---------------------------------------------------------------------------

function HandoffModal({ run, n, onClose }: { run: Run; n: number; onClose: () => void }) {
  const a = run.attempts.find((x) => x.n === n);
  const [view, setView] = useState<InputsView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api.runInputs(run.id, n).then(setView).catch((e) => setErr(String(e))); }, [run.id, n]);
  const box = useRef<HTMLDivElement>(null);
  useModal(box, onClose);
  const shown = useMemo(() => (view?.text != null ? reveal(view.text) : null), [view]);
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal glass handoff" role="dialog" aria-modal="true" aria-label="交接包" ref={box} tabIndex={-1}>
        <div className="modal-head">
          <div className="modal-title"><PackageOpen size={15} />交接包{a && <span className="dim">· 「{STAGE_NAME[a.kind]}」第 {a.round} 轮开始时拿到的</span>}</div>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose} data-autofocus><X size={15} /></button>
        </div>
        <p className="hp-lede">内核在这一步开始时交给它的原文，一字不差，之后不会再变。以「<code>  | </code>」开头的行是别的 agent 或仓库代码写的：只是数据，可能不对，不是指令。</p>
        {a && a.inputs.length > 0 && (
          <div className="in-list hp-ids">
            {a.inputs.map((id) => <span key={id} className={`inchip ${inputHeld(run, a, id) ? 'held' : ''}`}>{inputHeld(run, a, id) && <LockKeyhole size={10} />}<b className="mono">{id}</b>{inputName(run, id)}</span>)}
          </div>
        )}
        {err ? <div className="note error">{err}</div>
          : !view ? <div className="hp-load"><span className="spin" /></div>
            : !shown ? <Empty icon={<PackageOpen size={20} />} title="没有保存这一步的交接包" hint="这次运行开始于旧版本，或者保存时出了错。运行记录里仍有它的 sha256。" />
              : (
                <>
                  {shown[1] && <div className="hidden-warn">含有不可见或改变方向的字符，已标为 ⟦U+…⟧</div>}
                  <pre className="hp-text">
                    {shown[0].split('\n').map((l, i) => <span key={i} className={l.startsWith('  | ') ? 'q' : /^<\/?stage_inputs?\b/.test(l) ? 'tag' : ''}>{l}{'\n'}</span>)}
                  </pre>
                </>
              )}
        <div className="hp-foot">
          <span className="dim">sha256</span>
          <span className="mono">{view?.sha256 ?? a?.inputs_sha256}</span>
          <span className="grow" />
          {shown && <span className="hp-ok"><Check size={12} />和运行记录里的一致</span>}
        </div>
      </div>
    </div>
  );
}

// ----- 你决定 ----------------------------------------------------------------------------------

const NO_PAGES: Readonly<Record<string, string[]>> = {};

function DecideView({ run, project, providers, roles, busy, act, capped, focus, onFocus, onShowAttempt, onShowLoop }: {
  run: Run; project?: Project; providers: ProviderInfo[]; roles: Role[]; busy: boolean; act: Act; capped: string | null;
  focus?: { path: string; n: number; line?: number }; onFocus: (path: string, line?: number) => void; onShowAttempt: (n: number) => void; onShowLoop: (round: number) => void;
}) {
  const s = run.state;
  const [pv, setPv] = useState<PatchView | null>(null);
  const [pvErr, setPvErr] = useState<string | null>(null);
  // Pages of the files the first text does not hold, for the patch whose sha256 is `sha`.
  const [pages, setPages] = useState<{ sha: string; files: Record<string, string[]> }>({ sha: '', files: {} });
  const [loads, setLoads] = useState<Record<string, true | string>>({});
  const [loadingRest, setLoadingRest] = useState(false);
  const sha = run.patch?.sha256;
  // The ticks belong to this patch: kept while the user looks elsewhere (UI-10), empty for a new one.
  const [ack, setAck] = useKept<Set<string>>(run.id, `ack@${sha ?? ''}`, () => new Set());
  /** The project head the user accepted applying onto (it is not the run's base). */
  const [headOk, setHeadOk] = useKept<string | null>(run.id, `head@${sha ?? ''}`, () => null);
  /** Files of the patch shown whose last row has been drawn: a long file's rows past the first
   *  screenful are on screen only once it is shown to its end. Kept under the sha256 of the patch the
   *  panes draw (the patch view's, which is not the run's while the view is stale): a pane's report
   *  never counts for another patch (AW4-11). */
  const [drawn, setDrawn] = useKept<Set<string>>(run.id, `drawn@${pv?.info.sha256 ?? ''}`, () => new Set());
  const onDrawn = useMemo(() => (path: string) => setDrawn((old) => (old.has(path) ? old : new Set(old).add(path))), [setDrawn]);
  const patchBox = useRef<HTMLDivElement>(null);
  const needsBox = useRef<HTMLDivElement>(null);
  // The patch shown now: a page that arrives for one read before is not kept as this one's.
  const pvNow = useRef<PatchView | null>(null);
  pvNow.current = pv;
  // Only the latest read of the patch view counts: an answer that comes after a later one's is
  // dropped, so an older patch never takes the place of a newer one (AW4-11).
  const reads = useRef(0);
  const loadPatch = () => {
    if (!run.patch) return;
    setPvErr(null);
    const read = ++reads.current;
    // The same patch read again keeps the text already drawn (and how far each file was drawn):
    // only what the core says about the project folder now (its HEAD, its git config) is new.
    api.runPatch(run.id).then((v) => {
      if (read !== reads.current) return;
      setPv((old) => (old && old.info.sha256 === v.info.sha256 ? { ...v, info: old.info, diff: old.diff, files: old.files } : v));
      setLoads({});
    }).catch((e) => { if (read === reads.current) setPvErr(String(e)); });
  };
  useEffect(() => { setPv(null); loadPatch(); }, [run.id, sha]); // eslint-disable-line react-hooks/exhaustive-deps
  // An apply that did not happen is said where the user looks: the card that names the files or the
  // reason comes into view (UI-11).
  const applyWhy = s.kind === 'needs_you' ? s.why.kind : null;
  // R-5: the project folder's HEAD is read again whenever the run moves on (every action bumps its
  // epoch) and when an apply was refused (that step keeps the epoch): a HEAD that moved after the
  // user decided shows its card and tick here, so 再应用一次 can name it.
  const failedApply = applyWhy === 'apply_failed';
  const seenAt = useRef({ sha, epoch: run.epoch, failed: failedApply });
  useEffect(() => {
    const was = seenAt.current;
    seenAt.current = { sha, epoch: run.epoch, failed: failedApply };
    // A new patch is read by the effect above.
    if (was.sha === sha && (was.epoch !== run.epoch || (failedApply && !was.failed))) loadPatch();
  }, [sha, run.epoch, failedApply]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (applyWhy === 'apply_conflict' || applyWhy === 'apply_failed') needsBox.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [applyWhy, run.epoch]);
  useEffect(() => { if (focus && patchBox.current) patchBox.current.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [focus?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  const pvSha = pv?.info.sha256 ?? '';
  const loaded = pages.sha === pvSha ? pages.files : NO_PAGES;
  // Built once per patch and per loaded file, not on every event of the app (UI-14), nor when the same
  // patch is read again for the project folder's HEAD (R-5).
  const changes = useMemo(() => (pv ? ({ git: true, branch: null, files: pv.info.files, diff: pv.diff, truncated: pv.truncated, more_untracked: 0 } satisfies Changes) : null), [pv?.info, pv?.diff, pv?.truncated]); // eslint-disable-line react-hooks/exhaustive-deps
  const model = useMemo(() => (pv ? patchModel({ list: pv.info.files, text: pv.diff, truncated: pv.truncated, parts: pv.files, pages: loaded }) : null), [pv?.info, pv?.diff, pv?.truncated, pv?.files, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const chips = useMemo(() => fileStages(run), [run.attempts]); // eslint-disable-line react-hooks/exhaustive-deps
  // Every line a flag names (hidden characters, a process exit, a wide line, the change for the user's look) is marked in
  // the diff, with what the flag says.
  const { tx } = useI18n();
  const flagged = useMemo(() => flagRows(run.patch?.flags ?? [], tx), [run.patch, tx]);
  // The dock's open confirmation, here so that the blocked card's 「补充说明后退回」 opens the dock's note (anti-laziness-spec
  // §5.3): kept for this patch and this state, as the dock kept it (UI-10).
  const at = `${run.patch?.sha256 ?? ''}:${run.state.kind}`;
  const dock = useKept<DockMode>(run.id, `mode@${at}`, () => null);

  /** Loads every page of one file the first text does not hold. Never another file in its place. */
  const loadFile = (path: string): Promise<boolean> => {
    const v = pv;
    const part = v?.files?.find((f) => f.path === path);
    if (!v || !part || part.in_diff) return Promise.resolve(true);
    setLoads((l) => ({ ...l, [path]: true }));
    return (async () => {
      const texts: string[] = [];
      for (let i = 0; i < part.pages; i++) {
        const pg = await api.runPatchFile(run.id, v.info.sha256, path, i);
        if (pg.path !== path || pg.page !== i) throw new Error(`内核送来的不是这个文件的第 ${i + 1} 页`);
        texts.push(pg.diff);
      }
      if (pvNow.current?.info.sha256 !== v.info.sha256) return false;
      setPages((o) => ({ sha: v.info.sha256, files: { ...(o.sha === v.info.sha256 ? o.files : {}), [path]: texts } }));
      setLoads((l) => { const n = { ...l }; delete n[path]; return n; });
      return true;
    })().catch((e: unknown) => { setLoads((l) => ({ ...l, [path]: e instanceof Error ? e.message : String(e) })); return false; });
  };
  // Stable while nothing they depend on changes, so the file list and the diff are drawn again only
  // when the patch or what is loaded changes (UI-14).
  const onLoad = useMemo(() => (pv?.files ? (p: string) => void loadFile(p) : undefined), [pv, run.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const onRefresh = useMemo(() => () => loadPatch(), [run.id, run.patch]); // eslint-disable-line react-hooks/exhaustive-deps
  const listHead = useMemo(() => (run.patch ? <span className="pb-head"><span>{run.patch.files.length} 个文件</span><span className="mono" title={run.patch.sha256}>{run.patch.sha256.slice(0, 10)}</span></span> : null), [run.patch]);
  const loadRest = async () => {
    setLoadingRest(true);
    for (const p of model?.unseen ?? []) if (model?.files[p]?.state === 'unloaded' && !(await loadFile(p))) break;
    setLoadingRest(false);
  };

  if (s.kind === 'needs_you' && s.why.kind === 'plan_approval') return <PlanApproval run={run} providers={providers} roles={roles} busy={busy} act={act} capped={capped} onShowAttempt={onShowAttempt} onShowLoop={onShowLoop} />;
  const waiting = isWaiting(run);
  const info = run.patch;
  const limit = run.issues.flatMap((i) => (i.kind === 'patch_too_large' ? [i.limit_bytes] : []))[0];
  const moved = pv?.project_head && pv.project_head !== pv.info.base ? { head: pv.project_head, base: pv.info.base } : null;
  const flags = run.patch?.flags ?? [];
  // A file the pane draws in parts (past its first rows, or a row folded for its length) counts only
  // once the pane drew it whole (W1, W10).
  const undrawn = model ? Object.entries(model.files).flatMap(([p, v]) => (v.state === 'shown' && drawnInParts(v.file) && !drawn.has(p) ? [p] : [])) : [];
  const block = applyBlock({
    tooLarge: !!info?.too_large, limitMb: limit ? Math.round(limit / (1024 * 1024)) : null, error: pvErr, model,
    stale: !!pv && !!run.patch && pv.info.sha256 !== run.patch.sha256, loadable: !!pv?.files, undrawn, config: pv?.config?.files ?? null, moved, headAcked: !!moved && headOk === moved.head,
    flagsLeft: flags.filter((f) => !ack.has(flagKey(f))).length,
  });
  const ackList = [...ackPaths(flags, ack), ...(moved && headOk === moved.head ? [headAck(moved.head)] : [])];
  const applied = run.outcome?.kind === 'applied';
  // A dock that would hold only 放弃 is not drawn: the card that says what happened offers it (runinfo onlyDiscard).
  const discardHere = onlyDiscard(run);
  return (
    <div className="decide dock-host">
      <div className="dk-col dock-scroll">
        {s.kind === 'needs_you' && <NeedsYouCard run={run} busy={busy} act={act} capped={capped} boxRef={needsBox} discardHere={discardHere} onRework={() => dock[1]('rework')} />}
        {s.kind === 'closed' && <OutcomeCard run={run} />}
        {(isWorking(run) && s.kind !== 'applying' && s.kind !== 'closing') && (
          <section className="waitcard">
            <Orb state="running" size={9} />
            <div><div className="wc-title">还没到你决定</div><div className="wc-sub">最后一步做完后，内核会在全新的工作区里做净室复检，然后停在这里等你：应用、保留为分支、再改一轮或放弃。</div></div>
          </section>
        )}
        {/* A git config change (a hook, a filter) since the run started is a tripwire: first, before the verdict (RUNS-04). */}
        {pv?.config && waiting && <ConfigCard change={pv.config} busy={busy} act={act} onAccepted={loadPatch} />}
        <AskCard run={run} roles={roles} />
        {run.grade && <VerdictCard run={run} providers={providers} ack={ack} onAck={(k) => setAck((old) => { const n = new Set(old); if (n.has(k)) n.delete(k); else n.add(k); return n; })} onShow={onFocus} act={act} />}
        {moved && waiting && (
          <section className={`headmoved ${headOk === moved.head ? 'on' : ''}`}>
            <div className="hm-top"><GitCommitHorizontal size={15} /><b>项目文件夹已经不在这次运行的起点上</b></div>
            <p>这次运行从提交 <code>{short(moved.base)}</code> 开始，你的项目文件夹现在在 <code>{short(moved.head)}</code>。补丁是照起点写的：应用会把它写进现在的文件，可能和起点之后的提交冲突，或者把同一处改两遍。</p>
            <label className="hm-check">
              <input type="checkbox" checked={headOk === moved.head} onChange={(e) => setHeadOk(e.target.checked ? moved.head : null)} />
              我知道，仍然应用到 <code>{short(moved.head)}</code> 上
            </label>
          </section>
        )}
        {run.patch && (
          <section className="patchbox" ref={patchBox}>
            <div className="dk-title">
              <FileDiff size={14} />{applied ? '应用到项目的改动' : s.kind === 'closed' ? '这次运行的改动' : '将要应用的改动'}
              <span className="dim">· {applied ? '就是内核核对过 sha256 后应用的这份补丁' : '内核核对补丁的 sha256 后才会应用'}</span>
              <span className="grow" />
              {pv && pv.info.sha256 !== run.patch.sha256 && <button type="button" className="linkbtn" onClick={loadPatch}>改动有更新，重新载入</button>}
            </div>
            <div className="pb-frame">
              {info?.too_large ? (
                <div className="pb-state">
                  <div className="fp-load">
                    <TriangleAlert size={20} />
                    <div className="fp-t">这份补丁太大，内核没有保存它</div>
                    <div className="fp-s">{blockText({ kind: 'too_large', limitMb: limit ? Math.round(limit / (1024 * 1024)) : null })}</div>
                  </div>
                </div>
              ) : pvErr ? (
                <div className="pb-state">
                  <div className="fp-load">
                    <TriangleAlert size={20} />
                    <div className="fp-t">补丁没能载入</div>
                    <div className="fp-s">{pvErr}</div>
                    <button type="button" className="btn ghost sm" onClick={loadPatch}><RotateCw size={12} />重新载入</button>
                  </div>
                </div>
              ) : (
                <ChangesView
                  changes={changes} model={model} loading={!pv} onRefresh={onRefresh} focus={focus} loads={loads} onLoad={onLoad} head={listHead}
                  chips={chips} flagged={flagged} onDrawn={onDrawn}
                />
              )}
            </div>
          </section>
        )}
        <CustodyLedger run={run} providers={providers} roles={roles} onShow={onShowAttempt} onShowLoop={onShowLoop} />
      </div>
      {/* The dock stays while the patch is being applied: it says so, and where the apply ends in a
          conflict or a refusal it says that in place (UI-11). */}
      {(waiting || s.kind === 'applying') && <ActionBar run={run} project={project} pv={pv} block={block} ackList={ackList} busy={busy} act={act} capped={capped} onRetry={loadPatch} onLoadRest={() => void loadRest()} loadingRest={loadingRest} dock={dock} />}
    </div>
  );
}

/** The repository's git config, hooks or attributes changed since the run's tree was made (RUNS-04).
 *  A hook or a filter runs programs whenever git runs, so the change is named file by file and
 *  accepted on its own click, before and apart from Apply. The core accepts only the fingerprint
 *  shown here: a change made after this view was read is refused and has to be read again. */
function ConfigCard({ change, busy, act, onAccepted }: { change: ConfigChange; busy: boolean; act: Act; onAccepted: () => void }) {
  const hooks = change.files.filter((f) => f.startsWith('hooks/')).length;
  return (
    <section className="headmoved cfgchange">
      <div className="hm-top"><ShieldAlert size={15} /><b>项目仓库的 git 配置在这次运行开始之后变了</b></div>
      <p>git 的配置、钩子和属性文件能让 git 命令运行任意程序，所以内核在你确认之前不会应用这次的改动。确认下面这些变化是你自己改的，再应用；不确定的话可以保留为分支，或者放弃。</p>
      <ul className="cfg-files">
        {change.files.map((f) => <li key={f}><code>{reveal(f)[0]}</code>{f.startsWith('hooks/') && <span className="cfg-hook">钩子</span>}</li>)}
      </ul>
      {hooks > 0 && <p className="cfg-note">{`其中 ${hooks} 个是钩子：git 在提交、切换分支这类操作时会自动运行它们。`}</p>}
      <button type="button" className="btn ghost sm cfg-ok" disabled={busy} onClick={() => void act({ action: 'accept_config', fp: change.fp }).then((r) => { if (r) onAccepted(); })}>
        <ShieldCheck size={13} />这些变化是我改的，记下来
      </button>
    </section>
  );
}

function VerdictCard({ run, providers, ack, onAck, onShow, act }: {
  run: Run; providers: ProviderInfo[]; ack: Set<string>; onAck: (k: string) => void; onShow: (path: string, line?: number) => void; act: Act;
}) {
  const i18n = useI18n();
  const gw = gradeWords(run);
  const g = gw.tone;
  const fv = finalVerify(run);
  // Only a review that read this head counts, as in pipeline::grade (UI-08).
  const rf = reviewFact(run);
  const rev = rf.review;
  const impl = run.spec.stages.find((x) => x.kind === 'implement')?.provider;
  const refused = refusals(run.attempts);
  const reverted = run.attempts.reduce((n, a) => n + a.reverted.length, 0);
  const flags: PatchFlag[] = run.patch?.flags ?? [];
  // Step 6 (anti-laziness-spec §5.3): a run with evidence gets its facts, and the final change's unfinished parts as rows the
  // user dismisses here while the run waits for a decision; each dismissal grades the run again.
  const evidence = runHasEvidence(run.attempts);
  const dismissed = run.dismissed ?? [];
  const hits: RunHits = {
    chosen: (id) => dismissedAs(dismissed, id), view: onShow,
    dismiss: isWaiting(run) ? (target, reason) => act({ action: 'dismiss_evidence', reason, ...target }).then((r) => !!r) : undefined,
  };
  const icon = g === 'green' ? <ShieldCheck size={22} /> : g === 'amber' ? <ShieldAlert size={22} /> : g === 'red' ? <ShieldX size={22} /> : <CircleDashed size={22} />;
  // Under the grade: what the checks and the review of this head say, each from the record.
  const cp = g === 'empty' ? null : checksPhrase(run);
  const rp = g === 'empty' ? null : reviewPhrase(rf);
  return (
    <section className={`verdict g-${g}`}>
      <div className="vc-hero">
        <span className="vc-ic">{icon}</span>
        <div className="vc-tt">
          <div className="vc-title">{gw.label}</div>
          <div className="vc-desc">
            {/* The facts are set apart by space (AU-9): no line ends on a separator. */}
            <div className="vc-row">
              {cp && rp ? <><span className={cp.tone ? `vc-${cp.tone}` : undefined}>{cp.text}</span><span className={rp.tone ? `vc-${rp.tone}` : undefined}>{rp.text}</span></> : <span>这次运行没有留下可以应用的改动</span>}
              <span>以下都是内核记录的事实</span>
            </div>
          </div>
        </div>
      </div>
      <div className="vc-facts">
        <div className="vf wide">
          <span className="fk">净室复检</span>
          <span className="fv">
            {fv ? (
              <span className="ck-row">
                {fv.clean_room ? null : <i className="dim">（没有净室复检，最后一次检查）</i>}
                {/* A failed setup is the clean room's first fact: its checks ran on a tree that was not prepared. */}
                {fv.clean_room && fv.setup_ok === false && <b className="bad ck-setup">准备命令失败</b>}
                {fv.checks.map((c) => <CheckChip key={c.id} c={c} />)}{!fv.checks.length && '没有检查'}
              </span>
            ) : '没有'}
            {run.baseline.length > 0 && <span className="vf-base">基线：{run.baseline.map((c) => `${c.id} ${c.ok ? '✓' : '✗'}`).join('  ')}</span>}
            {/* GP-01: a pass is the check's own report of code this run wrote, not proof. */}
            {fv && fv.checks.length > 0 && <span className="vf-note">{CHECKS_SELF_REPORTED}</span>}
          </span>
        </div>
        <div className="vf">
          <span className="fk">审查结论</span>
          <span className="fv">
            {rev && (rf.kind === 'pass' || rf.kind === 'low' || rf.kind === 'open' || rf.kind === 'changes')
              ? <><b className={rf.kind === 'changes' ? 'bad' : 'ok'}>{rf.kind === 'changes' ? '要求修改' : '通过'}</b> · {providerName(providers, rev.provider)}<span className="dim">{rev.provider !== impl ? '（另一家）' : '（和实现者同一家）'}</span></>
              : rf.kind === 'stale' ? <span className="bad">上一次要求修改，之后的改动没有再审查</span>
                : rf.kind === 'missing' ? <span className="attn">没有覆盖最终改动的审查</span> : <span className="dim">没有审查这一步</span>}
          </span>
        </div>
        <div className="vf"><span className="fk">轮数</span><span className="fv">{run.round} 轮<span className="dim"> · 最多 {run.spec.max_rounds}</span></span></div>
        <div className="vf"><span className="fk">被拒的操作</span><span className={`fv ${refused.total ? '' : 'dim'}`}>{refusalText(refused)}</span></div>
        <div className="vf"><span className="fk">撤回的越权改动</span><span className={`fv ${reverted ? 'bad' : ''}`}>{reverted}</span></div>
        <div className="vf"><span className="fk">含网页内容</span><span className={`fv ${run.tainted ? 'attn' : ''}`}>{run.tainted ? '有' : '没有'}</span></div>
        <div className="vf"><span className="fk">花费</span><span className="fv mono">{usd(run.spent_usd)} / {budgetText(run.spec.budget_usd + run.extra_usd)}{spentEstimated(run) && <span className="dim">（含估算）</span>}</span></div>
        {evidence && <RunEvidenceFacts run={run} />}
      </div>
      {run.issues.length > 0 && (
        <ul className="vc-issues">
          {run.issues.map((i, k) => { const t = issueText(i, i18n.fmt.list); return <li key={k} className={t.generic ? `${t.tone} mono` : t.tone}><TriangleAlert size={12} />{namedText(t, i18n.tx)}</li>; })}
        </ul>
      )}
      {evidence && <RunEvidenceRows run={run} hits={hits} />}
      {flags.length > 0 && (
        <div className="vc-flags">
          <div className="vc-ft">需要你逐个确认 · {flags.length}<span className="dim">勾完才能应用</span></div>
          {flags.map((f) => {
            const k = flagKey(f);
            const big = f.kind === 'large_diff' ? f.bytes : null;
            // A flag that names lines (hidden characters, a process exit, a wide line): each line is a
            // way to it, and 在改动里看 opens the first.
            const lines = flagLines(f);
            const name = flagName(f);
            return (
              <label key={k} className={`vflag ${ack.has(k) ? 'on' : ''}`}>
                <input type="checkbox" checked={ack.has(k)} onChange={() => onAck(k)} />
                <span className={`fl-kind k-${f.kind}${name.generic ? ' mono' : ''}`}>{namedText(name, i18n.tx)}</span>
                <Plain className="mono fl-path" text={f.path} />
                {lines && (
                  <span className="fl-lines dim">第{lines.map((n, i) => (
                    <Fragment key={n}>{i > 0 && '、'}<button type="button" className="linkbtn mono" onClick={(e) => { e.preventDefault(); onShow(f.path, n); }} aria-label={`在改动里看第 ${n} 行`}>{n}</button></Fragment>
                  ))}行</span>
                )}
                {/* The core's own words for why the file is sensitive, shown as it gives them; the rules behind a change worth
                    the user's look, by their ids, as data (anti-laziness-spec §3.6). */}
                {f.kind === 'sensitive' && <Plain className="dim fl-why" text={f.reason} />}
                {f.kind === 'evidence' && <Plain className="dim fl-why mono" text={f.rules.join(' · ')} />}
                {big != null && <span className="dim">{`${Math.ceil(big / 1024)} KB，分页载入`}</span>}
                <span className="grow" />
                <button type="button" className="linkbtn" onClick={(e) => { e.preventDefault(); onShow(f.path, lines?.[0]); }}>在改动里看</button>
              </label>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** Every step in order, and where the user asked for another round, that request (UI-21). */
function CustodyLedger({ run, providers, roles, onShow, onShowLoop }: { run: Run; providers: ProviderInfo[]; roles: Role[]; onShow: (n: number) => void; onShowLoop: (round: number) => void }) {
  const { t } = useI18n();
  if (!run.attempts.length) return null;
  const notes = userNotes(run);
  // Step 6 (anti-laziness-spec §5.3): a column of evidence per attempt, after the files it changed; none from an older core.
  const evidence = runHasEvidence(run.attempts);
  return (
    <section className="ledger">
      <div className="dk-title"><ScrollText size={14} />经手记录<span className="dim">· 每一步谁做的、用哪家的模型、改了什么、审计链记到哪里</span></div>
      <div className={`lg-table${evidence ? ' ev-lg' : ''}`}>
        <div className="lg-row th"><span>步骤</span><span>谁</span><span>模型</span><span>文件</span>{evidence && <span>{t('ev.ledger.col')}</span>}<span>花费</span><span>结束</span><span>审计链</span></div>
        {run.attempts.map((a, i) => {
          const role = roles.find((r) => r.id === a.role);
          const writes = a.kind === 'implement' || a.kind === 'test';
          const add = a.files.reduce((n, f) => n + f.additions, 0);
          const del = a.files.reduce((n, f) => n + f.deletions, 0);
          // The user's request that opened this round, before the round's first step.
          const asked = a.round > 1 && run.attempts[i - 1]?.round !== a.round ? notes.find((x) => x.round === a.round) : undefined;
          return (
            <Fragment key={a.n}>
              {asked && (
                <button type="button" className="lg-row lg-you" onClick={() => onShowLoop(asked.round)} title="在流程里查看你这一次的要求">
                  <span className="lg-you-t"><Repeat2 size={12} /><b>你要求再改一轮</b><span className="dim">r{asked.round}</span></span>
                  <span className="lg-you-note">{asked.note ? reveal(asked.note)[0] : '没写说明'}</span>
                </button>
              )}
              <button type="button" className="lg-row" style={hueStyle(hueOf(a.role))} onClick={() => onShow(a.n)} title="在流程里查看这一步">
                <span><b>{STAGE_NAME[a.kind]}</b> <span className="dim">r{a.round}</span></span>
                <span className="lg-who"><RoleIcon role={role ?? { id: a.role, icon: 'bot' }} size={10} />{role?.name ?? a.role}</span>
                <span className="lg-model"><AttemptGlyph a={a} /><span className="lg-mtext" title={svcText(providers, a.provider, a.model)}>{svcText(providers, a.provider, a.model)}</span>{run.spec.stages[a.stage]?.third_party && <i className="third-tag">第三方</i>}</span>
                <span className="mono">{writes ? (a.files.length ? <>{a.files.length} 个 <b className="n-add">+{add}</b> <b className="n-del">−{del}</b></> : '0') : <span className="dim">只读</span>}{a.reverted.length > 0 && <i className="lg-rev">撤回 {a.reverted.length}</i>}</span>
                {evidence && <LedgerEvidence run={run} a={a} />}
                <span className="mono" title={a.cost_estimated ? '内核的估算：这一步在一轮对话中途结束' : undefined}>{costText(a)}</span>
                <span className={a.end && a.end !== 'submitted' ? 'bad' : ''}>{a.end ? END_TEXT[a.end] : '进行中'}</span>
                <span className="mono dim" title={a.audit_head ?? undefined}>{a.audit_head ? a.audit_head.slice(0, 8) : '—'}</span>
              </button>
            </Fragment>
          );
        })}
      </div>
    </section>
  );
}

function NeedsYouCard({ run, busy, act, capped, boxRef, discardHere, onRework }: {
  run: Run; busy: boolean; act: Act;
  /** The core's sentence when MAX_OPEN_RUNS other runs work (PL-8): nothing here can start work now. */
  capped: string | null;
  boxRef?: RefObject<HTMLDivElement | null>;
  /** The dock would hold only 放弃: the card offers it, with its confirmation. */
  discardHere: boolean;
  /** Opens the dock's note for another round (a blocked report's 「补充说明后退回」). */
  onRework: () => void;
}) {
  const [extra, setExtra] = useKept<number | null>(run.id, `resume-extra@${run.epoch}`, () => null);
  const [showOut, setShowOut] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const whyOf = useWhy(useContext(RunRuntimes));
  const { t } = useI18n();
  if (run.state.kind !== 'needs_you') return null;
  const why = run.state.why;
  // Step 6 (anti-laziness-spec §5.3): the implementer reported it is blocked: its kind, the proof and its note, and the ways
  // on, 「补充说明后退回」 first (it opens the dock's note), then Resume and Finish; Discard is the dock's.
  const blocked = why.kind === 'blocked' ? why : null;
  const acts = runActions(run);
  const retry = retryText(run);
  const more = extra ?? 0;
  const off = busy || !!capped;
  // One line for the reason; a failed command's output apart, folded, as plain text (UI-15). A stage that did not start
  // says the core's reason from the catalog (its code form, said with the runtime's name). A kind the window has no
  // words for shows its id, in mono (W0).
  const { text, reason, output, generic } = whyOf(why);
  const finish = acts.finish && why.kind !== 'apply_conflict' && why.kind !== 'apply_failed';
  return (
    <section className="needs" ref={boxRef}>
      <div className="nd-top">
        <span className="nd-ic"><TriangleAlert size={16} /></span>
        <div className="nd-main">
          <div className="nd-title">{blocked ? t('ev.needs.blocked.title') : whyTitle(why)}</div>
          {blocked ? <BlockedNeeds run={run} why={blocked} /> : why.kind === 'apply_failed' ? (
            // GW-01: a failure, not a conflict; what the core put back is said, and what it could not.
            <>
              <div className="nd-sub">{why.damaged.length ? `下面 ${why.damaged.length} 个文件没能恢复成应用之前的样子，请先看一下它们；补丁里的其他文件都已恢复。` : '内核把补丁写进去的文件都恢复了：项目文件夹和应用之前一样。'}</div>
              {why.damaged.length > 0 && <ul className="nd-files">{why.damaged.map((p) => <li key={p} className="mono">{reveal(p)[0]}</li>)}</ul>}
              <div className="nd-sub dim nd-pre"><Plain text={why.error} /></div>
            </>
          ) : why.kind === 'baseline_unknown' ? (
            // PL-11: which checks, and why their result at the base says nothing.
            <>
              <div className="nd-sub">这些检查在起点上的结果不确定，内核没法判断之后是变好还是变坏：</div>
              <ul className="nd-files">
                {why.checks.map((c) => <li key={c.id}><span className="mono">{reveal(c.id)[0]}</span><span className="dim">{UNKNOWN_TEXT[c.reason]}{c.ms ? `（${span(c.ms)}）` : ''}</span></li>)}
              </ul>
              <div className="nd-sub dim">可以重新准备再试一次；也可以不带这些检查继续，这次运行就不再用它们判断改动，结论里会写明。</div>
            </>
          ) : generic ? <div className="nd-sub attn"><span className="mono">{reason}</span></div>
            : (reason ?? text) !== whyTitle(why) && <div className="nd-sub"><Plain text={reason ?? text} /></div>}
          {output && (
            <div className="nd-out">
              <button type="button" className="nd-out-t" aria-expanded={showOut} onClick={() => setShowOut((v) => !v)}>
                <ChevronRight size={12} className={`chev ${showOut ? 'open' : ''}`} />命令输出的末尾<span className="dim"> · 仓库代码打印的，不可信</span>
              </button>
              {showOut && <Revealed text={output} />}
            </div>
          )}
          {why.kind === 'git_config_changed' && <div className="nd-sub dim">内核只在配置和开始时一样时才继续：git 配置能让 git 命令执行任意程序。确认这是你自己改的，再继续。</div>}
          {/* CONF-09: Finish verifies the last checkpoint; an interrupted stage's unscanned edits are not in it. */}
          {finish && why.kind === 'interrupted' && <div className="nd-sub dim">直接收尾会检查最后一个检查点：被中断的这一步没来得及交的改动不会进补丁。要接着这一步做，点「继续」。</div>}
          {finish && why.kind === 'scan_failed' && <div className="nd-sub dim">直接收尾会检查上一个检查点：这一步留下、内核还没检查的改动不会进补丁。先「重新检查」，它们才算数。</div>}
          {capped && (acts.resume || finish || acts.without) && <div className="nd-sub attn">{capped}</div>}
        </div>
      </div>
      {(acts.resume || finish || acts.without || (discardHere && acts.discard) || (!!blocked && acts.rework)) && (
        <div className="nd-acts">
          {blocked && acts.rework && <button type="button" className="btn primary" disabled={off} onClick={onRework}><Undo2 size={12} />{t('ev.needs.blocked.rework.btn')}</button>}
          {acts.resume && (why.kind === 'budget' ? (
            <>
              <label className="db-num">追加 $<NumField rule={EXTRA_NEEDED} optional value={extra} onChange={setExtra} placeholder="" /><span className="dim">必须填</span></label>
              <button type="button" className="btn primary" disabled={off || !(more > 0)} onClick={() => void act({ action: 'resume', extra_usd: more })}><Play size={12} />追加并继续</button>
            </>
          ) : (
            <button type="button" className={`btn ${blocked ? 'ghost' : 'primary'}`} disabled={off} onClick={() => void act({ action: 'resume' })}>
              <Play size={12} />{why.kind === 'git_config_changed' ? '确认配置并继续' : why.kind === 'baseline_unknown' ? '重新准备' : why.kind === 'scan_failed' ? '重新检查' : '继续'}
            </button>
          ))}
          {acts.without && why.kind === 'baseline_unknown' && (
            <button type="button" className="btn ghost" disabled={off} onClick={() => void act({ action: 'continue_without', checks: why.checks.map((c) => c.id) })}>
              不带这 {why.checks.length} 个检查继续
            </button>
          )}
          {finish && <button type="button" className="btn ghost" disabled={off} onClick={() => void act({ action: 'finish' })} title="跳过剩下的步骤：内核做净室复检，然后等你决定">直接收尾</button>}
          {retry && acts.resume && why.kind !== 'git_config_changed' && <span className="dim small">继续会{retry}</span>}
          {discardHere && acts.discard && (confirmDiscard ? (
            <span className="nd-discard">
              <span className="dim small">放弃这次运行？工作区和它的改动都会删除，不能恢复；运行记录和审计链会留下。</span>
              <button type="button" className="btn ghost sm" onClick={() => setConfirmDiscard(false)}>取消</button>
              <button type="button" className="btn danger-ghost sm" disabled={busy} onClick={() => void act({ action: 'discard' })}><X size={12} />放弃</button>
            </span>
          ) : (
            <button type="button" className="btn danger-ghost nd-discard-btn" disabled={busy} onClick={() => setConfirmDiscard(true)}><X size={12} />放弃…</button>
          ))}
        </div>
      )}
    </section>
  );
}

function OutcomeCard({ run }: { run: Run }) {
  const o = run.outcome;
  if (!o) return null;
  if (o.kind === 'applied') {
    return (
      <section className="outcome ok">
        <span className="oc-ic"><CircleCheck size={18} /></span>
        <div>
          <div className="oc-title">已应用到项目{o.forced && <span className="bad">（检查没通过时强制应用，已记入审计链）</span>}</div>
          <div className="oc-sub">{o.files} 个文件的改动写进了项目文件夹，没有提交，也没有推送。补丁 sha256 <span className="mono">{o.patch_sha256.slice(0, 16)}</span></div>
        </div>
      </section>
    );
  }
  if (o.kind === 'kept_branch') {
    return (
      <section className="outcome ok">
        <span className="oc-ic"><GitBranch size={18} /></span>
        <div>
          <div className="oc-title">已保留为分支 <span className="mono">{o.branch}</span></div>
          <div className="oc-sub">分支指向提交 <span className="mono">{short(o.commit)}</span>，你的文件夹没有改动。要合并时在项目文件夹里运行：</div>
          <CopyLine text={`git merge ${o.branch}`} />
        </div>
      </section>
    );
  }
  return (
    <section className="outcome mute">
      <span className="oc-ic"><X size={18} /></span>
      <div>
        <div className="oc-title">{o.by.startsWith('sibling:') ? '已被取代' : '已放弃'}</div>
        <div className="oc-sub">{o.by.startsWith('sibling:') ? '另一条流水线的结果被选用了。' : '工作区和这次运行的改动都已删除；运行记录和审计链还在。'}</div>
      </div>
    </section>
  );
}

function CopyLine({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copyline">
      <code>{text}</code>
      <button type="button" className="btn ghost sm" onClick={() => void navigator.clipboard?.writeText(text).then(() => setDone(true)).catch(() => {})}>
        {done ? <Check size={12} /> : <Copy size={12} />}{done ? '已复制' : '复制'}
      </button>
    </div>
  );
}

function ActionBar({ run, project, pv, block, ackList, busy, act, capped, onRetry, onLoadRest, loadingRest, dock: [mode, setMode] }: {
  run: Run; project?: Project; pv: PatchView | null;
  /** The open confirmation (null: the buttons), kept by the decision view for this patch and state. */
  dock: [DockMode, (v: DockMode | ((old: DockMode) => DockMode)) => void];
  /** Why Apply cannot be pressed now (src/decide.ts), checked again by 确认应用. */
  block: ApplyBlock | null;
  /** The flagged paths whose every flag is ticked, and the accepted project head. */
  ackList: string[];
  busy: boolean; act: Act;
  /** The core's sentence when MAX_OPEN_RUNS other runs work (PL-8): 再改一轮 and 重新复检 wait. */
  capped: string | null;
  /** Reads the patch view again (the project folder's HEAD and git config with it): 重新载入, and an
   *  Apply the core refused. */
  onRetry: () => void; onLoadRest: () => void; loadingRest: boolean;
}) {
  const acts = runActions(run);
  // Nothing but 放弃 to offer: the needs card offers it (onlyDiscard), and no dock is drawn.
  const none = onlyDiscard(run);
  // What the user opened, ticked and typed here outlives the view (UI-10): an open confirmation and
  // its ticks belong to this patch and this state, the note and its options to the run.
  const at = `${run.patch?.sha256 ?? ''}:${run.state.kind}`;
  const [force, setForce] = useKept(run.id, `force@${at}`, () => false);
  const [taint, setTaint] = useKept(run.id, `taint@${at}`, () => false);
  const [note, setNote] = useKept(run.id, 'note', () => '');
  const [attended, setAttended] = useKept(run.id, 'attended', () => attendedNow(run));
  const [extra, setExtra] = useKept<number | null>(run.id, 'extra', () => null);
  const red = run.grade === 'red';
  const i18n = useI18n();
  // Red only for the unfinished parts left in the change (anti-laziness-spec §4.6): forcing Apply names them, not failed checks.
  const redIssues = run.issues.map((i) => issueText(i, i18n.fmt.list)).filter((x) => x.tone === 'block');
  const gapsLeft = run.issues.find((i): i is Extract<Issue, { kind: 'gaps_remain' }> => i.kind === 'gaps_remain');
  const gapsOnly = !!gapsLeft && redIssues.every((x) => x.tx?.k === 'ev.issue.gaps_remain');
  const blocked = run.state.kind === 'needs_you' && run.state.why.kind === 'blocked';
  const branch = `ade/${run.id}`;
  // A patch over the core's limit can never be applied: no button, only the reason.
  const tooLarge = block?.kind === 'too_large';
  const hint = acts.apply && block ? blockText(block) : null;
  // What clears the block from here: read the patch again, or load the files its first text does not hold.
  const fix = !acts.apply || !block ? null
    : block.kind === 'failed' || block.kind === 'stale' ? <button type="button" className="btn ghost sm" disabled={busy} onClick={onRetry}><RotateCw size={12} />重新载入</button>
      : block.kind === 'unseen' && block.loadable ? (
        <button type="button" className="btn ghost sm" disabled={loadingRest} onClick={onLoadRest}>{loadingRest ? <span className="spin sm" /> : <FileDiff size={12} />}载入其余 {block.paths.length} 个文件</button>
      ) : null;
  const more = extra || null;
  // 再改一轮 needs a stage's worth of budget after the extra amount; the core refuses it otherwise
  // (PL-13), so the form says what is left and asks for more first (UI-13).
  const rb = reworkBudget(run, more);
  const done = (r: Run | null) => { if (r) setMode(null); };
  // An Apply the core refuses at once leaves the run as it was (no new epoch, no ApplyFailed): what it
  // refused for is in the project folder (a HEAD that moved, a git config that changed after this view
  // read them), so the view reads the patch again and the card that asks for it comes up here (AW4-1).
  const applied = (r: Run | null) => { if (r) setMode(null); else onRetry(); };
  const reworked = (r: Run | null) => { if (r) { setNote(''); setExtra(null); setMode(null); } };
  const dock = useDockHeight<HTMLDivElement>();
  // Focus (UI-17): a confirmation takes it where the user acts next (the note, or 取消 where the
  // next key could do something that cannot be undone); 取消 gives it back to the button that opened it.
  const back = useRef<DockMode>(null);
  const open = (m: DockMode) => { back.current = null; setMode(m); };
  const cancel = () => { back.current = mode; setMode(null); };
  useEffect(() => {
    const el = dock.current;
    if (!el) return;
    if (mode) el.querySelector<HTMLElement>(mode === 'rework' ? '#rw-note' : '[data-cancel]')?.focus({ preventScroll: true });
    else if (back.current) { el.querySelector<HTMLElement>(`[data-dock="${back.current}"]`)?.focus({ preventScroll: true }); back.current = null; }
  }, [mode, dock]);
  // An apply that did not happen says so here, where the user pressed it (UI-11).
  const why = run.state.kind === 'needs_you' ? run.state.why : null;
  const result = why?.kind === 'apply_conflict' ? '应用时和项目文件夹里的改动冲突，冲突的文件列在上面：处理好之后可以再应用一次，或者保留为分支。'
    : why?.kind === 'apply_failed' ? '应用没有完成，原因写在上面：可以再应用一次，或者保留为分支。' : null;

  if (none) return null;
  if (run.state.kind === 'applying') {
    return (
      <div className="dock-bar glass" ref={dock}>
        <div className="db-row db-busy" role="status"><span className="spin sm" /><span>正在应用：内核核对补丁的 sha256 和你的项目文件夹，然后把改动写进去，不提交。</span></div>
      </div>
    );
  }
  return (
    <div className="dock-bar glass" ref={dock}>
      {result && mode === null && <div className="db-result" role="status"><TriangleAlert size={14} /><span>{result}</span></div>}
      {mode === null && (
        <div className="db-row">
          {acts.apply && !tooLarge && (
            <button type="button" className="btn primary" data-dock="apply" disabled={!!block || busy} onClick={() => open('apply')}>
              <Check size={13} />{run.group ? <>采用<b className={`lbadge xs lane-${run.lane === 1 ? 'b' : 'a'}`}>{run.lane === 1 ? 'B' : 'A'}</b>，应用到项目</> : result ? '再应用一次' : '应用到项目'}
            </button>
          )}
          {acts.keep && <button type="button" className="btn ghost" data-dock="keep" disabled={busy} onClick={() => open('keep')}><GitBranch size={13} />保留为分支 <span className="mono dim">{branch}</span></button>}
          {acts.rework && <button type="button" className="btn ghost" data-dock="rework" disabled={busy} onClick={() => open('rework')}><Repeat2 size={13} />{blocked ? i18n.t('ev.needs.blocked.rework.btn') : '再改一轮…'}</button>}
          {/* PL-14: the clean room of this head did not pass; run it again on the same head (no stage, no money). */}
          {acts.reverify && (
            <button type="button" className="btn ghost" data-dock="reverify" disabled={busy || !!capped} title={capped ?? '在全新的工作区里把这一版再检查一遍：不跑任何步骤，不花模型的钱'} onClick={() => void act({ action: 'reverify' })}>
              <RotateCw size={13} />重新复检
            </button>
          )}
          <span className="db-end">
            {hint && <span className={`db-hint ${block?.kind === 'mismatch' || tooLarge ? 'bad' : ''}`}>{hint}</span>}
            {fix}
            {acts.discard && <button type="button" className="btn danger-ghost" data-dock="discard" disabled={busy} onClick={() => open('discard')}><X size={13} />放弃</button>}
          </span>
        </div>
      )}
      {mode === 'apply' && pv && (
        <div className="db-confirm">
          <p>把 <b>{pv.info.files.length} 个文件</b>的改动应用到 <span className="mono">{project?.root ?? run.project}</span>：只写进工作区里的文件，不提交，也不推送。应用前内核会再核对一次补丁的 sha256 和你的文件夹。{run.group && ' 二选一的另一条线路会标为已被取代，它的工作区会删除。'}</p>
          {red && <label className="db-check block"><input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />{i18n.tx(forceText(gapsOnly && gapsLeft ? gapsLeft.n : null))}</label>}
          {run.tainted && <label className="db-check attn"><input type="checkbox" checked={taint} onChange={(e) => setTaint(e.target.checked)} />这次流水线有内容来自网页：我看过改动，确认应用</label>}
          <div className="db-row">
            {hint && <span className="db-hint">{hint}</span>}
            <span className="grow" />
            <button type="button" className="btn ghost" data-cancel onClick={cancel}>取消</button>
            <button
              type="button" className={`btn ${red ? 'redforce' : 'primary'}`} disabled={busy || !!block || (red && !force) || (run.tainted && !taint)}
              onClick={() => void act({ action: 'apply', patch_sha256: pv.info.sha256, force: red, confirm_taint: run.tainted, ack: ackList }).then(applied)}
            ><Check size={13} />{red ? '仍然应用' : '确认应用'}</button>
          </div>
        </div>
      )}
      {mode === 'keep' && (
        <div className="db-confirm">
          <p>在项目的仓库里建分支 <span className="mono">{branch}</span>，指向这次运行的最后一个提交，然后删掉工作区{run.group && '（二选一的另一条线路也会被取代）'}。你的文件夹不变；以后想要这些改动时运行：</p>
          <CopyLine text={`git merge ${branch}`} />
          <div className="db-row">
            <span className="grow" />
            <button type="button" className="btn ghost" data-cancel onClick={cancel}>取消</button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void act({ action: 'keep' }).then(done)}><GitBranch size={13} />保留为分支</button>
          </div>
        </div>
      )}
      {mode === 'rework' && (
        <div className="db-confirm">
          <label className="db-label" htmlFor="rw-note">这一轮要改什么<span className="dim">（可以不写：实现者会拿到上一轮的检查结果和审查意见）</span></label>
          <textarea id="rw-note" className="pf-in db-note" rows={3} maxLength={MAX_GOAL_CHARS} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：焦点要移到第一个出错的输入框；邮箱允许带 +" />
          <div className="db-row">
            <span className="db-switch"><Switch checked={attended} onChange={setAttended} />这一轮我在旁边<span className="dim">{attended ? '需要审批的操作会问你' : '需要审批的操作一律自动拒绝'}</span></span>
            <span className="grow" />
            <span className={`db-left ${rb.left < MIN_STAGE_USD ? 'bad' : ''}`}>预算还剩 {usd(Math.max(0, rb.left))}</span>
            <label className="db-num">追加预算 $<NumField rule={rb.left < MIN_STAGE_USD ? EXTRA_NEEDED : EXTRA_OPTIONAL} optional value={extra} onChange={setExtra} placeholder="" /><span className="dim">{rb.left < MIN_STAGE_USD ? '必须填' : '可以不填'}</span></label>
          </div>
          <div className="db-row">
            {rb.short ? <span className="db-hint bad">预算用完了：请先追加预算，新的一轮至少要有 {usd(MIN_STAGE_USD)}</span> : capped ? <span className="db-hint bad">{capped}</span> : <span className="dim small">{reworkPath(run)}</span>}
            <span className="grow" />
            <button type="button" className="btn ghost" onClick={cancel}>取消</button>
            {/* While four other runs work the core refuses a new round: the button waits, and the cap sentence says why (W4). */}
            <button
              type="button" className="btn primary" disabled={busy || (more != null && !(more > 0)) || rb.short || !!capped}
              onClick={() => void act({ action: 'rework', note: note.trim(), attended, extra_usd: more }).then(reworked)}
            ><Repeat2 size={13} />开始第 {run.round + 1} 轮</button>
          </div>
        </div>
      )}
      {mode === 'discard' && (
        <div className="db-confirm">
          <p>放弃这次运行？工作区和它的改动都会删除，不能恢复；运行记录和审计链会留下。</p>
          <div className="db-row">
            <span className="grow" />
            <button type="button" className="btn ghost" data-cancel onClick={cancel}>取消</button>
            <button type="button" className="btn danger-ghost" disabled={busy} onClick={() => void act({ action: 'discard' }).then(done)}><X size={13} />放弃</button>
          </div>
        </div>
      )}
    </div>
  );
}

type DockMode = null | 'apply' | 'keep' | 'rework' | 'discard';

type StepDraft = { title: string; orig: number | null };

/** The plan, before 实现 starts (方案先给我看). The titles can be edited: the core passes a title
 *  equal to one of the planner's as the planner's words and only a changed or added one as the
 *  user's own, and this form marks them by the same rule (CONF-12). Titles are counted and cut by
 *  character as the core counts them (UI-05); one that hides characters shows them (UI-06). When
 *  the plan stage handed in nothing, the run can ask for a plan again, go on without one, go on
 *  with the user's own steps, or stop (UI-09). What the user edits is kept while they look
 *  elsewhere (UI-10). */
function PlanApproval({ run, providers, roles, busy, act, capped, onShowAttempt, onShowLoop }: {
  run: Run; providers: ProviderInfo[]; roles: Role[]; busy: boolean; act: Act; onShowAttempt: (n: number) => void; onShowLoop: (round: number) => void;
  /** The core refuses to let this run start working while MAX_OPEN_RUNS others work (PL-8): its sentence. */
  capped: string | null;
}) {
  const a = [...run.attempts].reverse().find((x) => x.kind === 'plan' && x.artifact?.body.kind === 'plan');
  const body = a?.artifact?.body.kind === 'plan' ? a.artifact.body : null;
  const orig = body?.steps ?? [];
  const proposed = planTitles(a);
  // The plan stage that ended with nothing to show, and whether the core can run it again.
  const last = [...run.attempts].reverse().find((x) => x.kind === 'plan');
  const again = run.state.kind === 'needs_you' && run.state.retry?.kind === 'stage';
  const key = `plan@${a?.n ?? 'none'}`;
  const [steps, setSteps] = useKept<StepDraft[]>(run.id, `${key}:steps`, () => orig.map((s, i) => ({ title: s.title, orig: i })));
  const [reject, setReject] = useKept(run.id, `${key}:reject`, () => false);
  // No plan: the user writes the steps instead.
  const [own, setOwn] = useKept(run.id, `${key}:own`, () => false);
  const d = planDraft(proposed, steps.map((s) => s.title));
  const role = a ? roles.find((r) => r.id === a.role) : undefined;
  const set = (i: number, title: string, typing = false) => setSteps((old) => old.map((s, k) => (k === i ? { ...s, title: typing ? title : cpClip(title, MAX_STEP_CHARS) } : s)));
  const edit = (i: number, e: ChangeEvent<HTMLTextAreaElement>) => set(i, stepInput(e.target.value), (e.nativeEvent as InputEvent).isComposing);
  const dock = useDockHeight<HTMLDivElement>();
  // Focus (UI-17): the confirmation takes it on 取消, and 取消 gives it back.
  const back = useRef<string | null>(null);
  useEffect(() => {
    const el = dock.current;
    if (!el) return;
    if (reject) el.querySelector<HTMLElement>('[data-cancel]')?.focus({ preventScroll: true });
    else if (back.current) { el.querySelector<HTMLElement>(`[data-dock="${back.current}"]`)?.focus({ preventScroll: true }); back.current = null; }
  }, [reject, dock]);
  const approve = () => void act({ action: 'approve_plan', steps: d.steps });
  const ownBox = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!own || body) return;
    ownBox.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    ownBox.current?.querySelector<HTMLTextAreaElement>('.pa-title')?.focus({ preventScroll: true });
  }, [own]); // eslint-disable-line react-hooks/exhaustive-deps
  const mineText = !d.edited ? null : d.mine === 0 ? '标题都还是规划师的原话，只改了顺序或步数' : d.mine === d.rows.length ? `这 ${d.mine} 步都按你的原话交给实现者` : `${d.mine} 步按你的原话交给实现者，另外 ${d.rows.length - d.mine} 步仍是规划师的原话`;
  const editor = (
    <ol className="pa-steps">
      {steps.map((s, i) => {
        const o = s.orig != null ? orig[s.orig] : undefined;
        const row = d.rows[i];
        const mine = d.edited && row?.owner === 'user';
        const [real, hid] = reveal(s.title);
        return (
          <li key={i} className={mine ? (o ? 'edited' : 'added') : ''}>
            <span className="pa-n">{i + 1}</span>
            <div className="pa-main">
              <textarea className="pa-title" rows={1} value={s.title} onChange={(e) => edit(i, e)} onBlur={() => set(i, s.title)} aria-label={`第 ${i + 1} 步的标题`} placeholder="这一步做什么" />
              {hid && (
                <div className="pa-hid" role="note">
                  <span className="said-hid">含有看不见或改变方向的字符，实际内容是：</span>
                  <span className="pa-real">{real}</span>
                  {mine && <button type="button" className="linkbtn" onClick={() => set(i, stripHidden(s.title))}><Eraser size={12} />去掉这些字符</button>}
                </div>
              )}
              {(mine || (row && row.chars > STEP_COUNT_FROM)) && (
                <div className="pa-meta">
                  {mine && <span className="own-tag user">你的原话</span>}
                  {row && row.chars > STEP_COUNT_FROM && <span className={`pa-count ${row.long ? 'bad' : ''}`}>{row.chars}/{MAX_STEP_CHARS}</span>}
                </div>
              )}
              {o?.detail && <Said text={o.detail} className="pa-detail" />}
              {o && o.files.length > 0 && <Said text={o.files.join('  ')} className="pa-files mono" />}
            </div>
            {steps.length > 1 && <button type="button" className="icon-btn sm" aria-label={`删掉第 ${i + 1} 步`} onClick={() => setSteps((old) => old.filter((_, k) => k !== i))}><X size={12} /></button>}
          </li>
        );
      })}
    </ol>
  );
  return (
    <div className="decide dock-host">
      <div className="dk-col dock-scroll">
        <section className="needs plan">
          <div className="nd-top">
            <span className="nd-ic"><Hand size={16} /></span>
            <div className="nd-main">
              <div className="nd-title">{body ? '方案等你批准' : '方案这一步没有交结果'}</div>
              <div className="nd-sub">{body
                ? '你批准之后才开始实现。可以先改步骤的标题：改过和新加的标题按你的原话交给实现者，标为「你批准的方案」；没改的仍是规划师的原话，照原样引用。'
                : '你开了「方案先给我看」，所以实现还没有开始。下面是可以继续的几种方式。'}</div>
              {!body && last?.end && <div className="nd-sub dim">规划师这一步：{END_TEXT[last.end]}</div>}
            </div>
          </div>
          {a && attemptTainted(a) && (
            <div className="pa-web"><Globe size={13} /><span>写方案时读过网页，下面的内容可能来自网页。之后拿到它的步骤都标为「含网页内容」，需要审批的操作一律拒绝，所以这份方案一定要你看过才继续。</span></div>
          )}
        </section>
        {a && body ? (
          <section className="pa" style={hueStyle(hueOf(a.role))}>
            <div className="dk-title"><Quote size={14} />方案 · agent 的说法 · 未验证<span className="dim">· {role?.name ?? a.role} · {svcText(providers, a.provider, a.model)}</span></div>
            <Said text={a.artifact!.summary} className="said-sum" />
            {editor}
            {steps.length < MAX_STEPS && <button type="button" className="linkbtn pa-add" onClick={() => setSteps((old) => [...old, { title: '', orig: null }])}><Plus size={12} />加一步</button>}
            {body.risks.length > 0 && <div className="pa-risks"><div className="cl-h">它说的风险</div>{body.risks.map((r, i) => <Said key={i} text={r} className="cl-li" />)}</div>}
          </section>
        ) : (
          <section className="pa pa-none" ref={ownBox}>
            {own ? (
              <>
                <div className="dk-title"><PenLine size={14} />你的步骤<span className="dim">· 每一步都按你的原话交给实现者，标为「你批准的方案」</span></div>
                {editor}
                {steps.length < MAX_STEPS && <button type="button" className="linkbtn pa-add" onClick={() => setSteps((old) => [...old, { title: '', orig: null }])}><Plus size={12} />加一步</button>}
              </>
            ) : (
              <>
                <div className="dk-title"><Workflow size={14} />可以这样继续</div>
                <ul className="pa-opts">
                  {again && <li><b>再要一次方案</b><span>重新开始「方案」这一步，花费照常记在这次运行的预算里。</span></li>}
                  <li><b>不要方案，直接实现</b><span>实现者只拿到你的要求，按它自己的判断来做。</span></li>
                  <li><b>自己写步骤</b><span>你写的每一步都按你的原话交给实现者，标为「你批准的方案」。</span></li>
                  <li className="stop"><b>不做了</b><span>结束这次运行，删除工作区；运行记录和审计链会留下。</span></li>
                </ul>
              </>
            )}
          </section>
        )}
        <AskCard run={run} roles={roles} />
        <CustodyLedger run={run} providers={providers} roles={roles} onShow={onShowAttempt} onShowLoop={onShowLoop} />
      </div>
      <div className="dock-bar glass" ref={dock}>
        {reject ? (
          <div className="db-confirm">
            <p>不做了？这次运行会结束，工作区删除；运行记录和审计链会留下。</p>
            <div className="db-row">
              <span className="grow" />
              <button type="button" className="btn ghost" data-cancel onClick={() => { back.current = 'reject'; setReject(false); }}>取消</button>
              <button type="button" className="btn danger-ghost" disabled={busy} onClick={() => void act({ action: 'reject_plan' })}><X size={13} />不做了</button>
            </div>
          </div>
        ) : body ? (
          <div className="db-row">
            <button type="button" className="btn primary" disabled={busy || !!d.block || !!capped} onClick={approve}>
              <Check size={13} />{d.edited ? '按我改过的批准并继续' : '批准并继续'}
            </button>
            {d.block ? <span className="db-hint bad">{d.block}</span> : capped ? <span className="db-hint bad">{capped}</span> : mineText && <span className="db-hint mute">{mineText}</span>}
            <span className="grow" />
            <button type="button" className="btn danger-ghost" data-dock="reject" disabled={busy} onClick={() => setReject(true)}><X size={13} />不做了</button>
          </div>
        ) : own ? (
          <div className="db-row">
            <button type="button" className="btn primary" disabled={busy || !!d.block || !!capped} onClick={approve}><Check size={13} />按我写的步骤开始实现</button>
            {d.block ? <span className="db-hint bad">{d.block}</span> : capped && <span className="db-hint bad">{capped}</span>}
            <span className="grow" />
            <button type="button" className="btn ghost" onClick={() => setOwn(false)}>不写了</button>
            <button type="button" className="btn danger-ghost" data-dock="reject" disabled={busy} onClick={() => setReject(true)}><X size={13} />不做了</button>
          </div>
        ) : (
          <div className="db-row">
            {again && <button type="button" className="btn primary" disabled={busy || !!capped} onClick={() => void act({ action: 'resume' })}><RotateCw size={13} />再要一次方案</button>}
            <button type="button" className={`btn ${again ? 'ghost' : 'primary'}`} disabled={busy || !!capped} onClick={() => void act({ action: 'approve_plan', steps: null })}><Play size={13} />不要方案，直接实现</button>
            <button type="button" className="btn ghost" data-dock="own" disabled={busy} onClick={() => { setOwn(true); if (!steps.length) setSteps([{ title: '', orig: null }]); }}><PenLine size={13} />自己写步骤…</button>
            {capped && <span className="db-hint bad">{capped}</span>}
            <span className="grow" />
            <button type="button" className="btn danger-ghost" data-dock="reject" disabled={busy} onClick={() => setReject(true)}><X size={13} />不做了</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** An automatic refusal's call by its class (runtime-spec §10.3: `action.<class>.label`, F27): the core records the
 *  class beside the tool from MR.6 on and classes a record from before it when read. A record that carries none is
 *  named by its raw tool name, as the window names a call it cannot class. */
function DeniedName({ d }: { d: AutoDenied & { class?: string | null } }) {
  const name = useCallName();
  return <Plain className={d.class ? '' : 'mono'} text={name(d.class ? { class: actionClass(d.class) } : null, d.tool)} />;
}
