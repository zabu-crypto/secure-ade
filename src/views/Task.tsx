// One task: header with ambient status, then 对话 / 改动 / 权限清单.
// The transcript groups consecutive tool calls into an activity block with three levels of
// detail: a one-line summary, a row per step (decision + timing), and the raw input/output.
// Task controls (docs/controls-spec.md §8.3) are mounted here: the dock under the message box, the
// thinking blocks, the question card and the workflow approval at their steps, the blocks of agents
// whose calls have no step, the background tray, the spend meter and the notes of the core.
import {
  ArrowUp, Ban, Brain, ChartGantt, Check, ChevronRight, CircleDollarSign, FileDiff, FolderOpen, Globe, ListChecks,
  LockKeyhole, LogIn, MessagesSquare, Moon, Pencil, ShieldCheck, Sparkles, Square, SquareTerminal, TriangleAlert, Workflow, X,
} from 'lucide-react';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import {
  api, onAdeEvent, reveal, STAGE_NAME, type Changes, type EvidencePreview, type ModelCaps, type Msg, type PermissionEvent, type Phase, type PlanItem, type PlanState, type Project,
  type ProviderInfo, type Role, type RuntimeStatus,
} from '../api';
import { briefInReply, endedOrb, headBetween, lastVerdict, loopActs, nativeSettle, turnNumber, verdictOfTurn } from '../evidence';
import { KindChip, ProjectGlyph, RoleIcon } from '../agents';
import {
  budgetSaid, CONTROLS_DEFAULT, controlNotes, NOTED_FAILURES, decisionLook, heldRun, holdAddition, liveAgents, meterFigure, OWN_HOLD_NOTICE, resetTime, stepEnd,
  subagentsKeepModel, subtaskModel, TODAY_USAGE, toolTarget, trayRows, turnKind, turnLineKind, turnSpend, workingLine, type UsageCaps,
} from '../controls';
import { codeOf, parseCoreText } from '../i18n/core';
import { useI18n } from '../i18n/react';
import type { Txt } from '../i18n/types';
import { shownName } from '../runinfo';
import { betweenTurns, carrierOf, isBusy, isLive, stageRun, taskStats, taskWord, type Item, type QuestionWait, type Step, type TaskView } from '../state';
import { Badge, composing, Empty, Kbd, Orb, Revealed } from '../ui';
import { providerName } from '../providers';
import { elapsed, folderName, modelLabel, stepTarget } from '../util';
import { ApprovalCard } from './Approval';
import { ChangesView } from './Changes';
import {
  AgentBlock, AgentTag, AutoTurnTag, BgTray, ControlDock, CoreNote, CoverageBadges, CtlNote, DockEnded, EffortMeta, HostError, HostNotice, HostRefusedNote, ManifestControls, QuestionCard, QuestionOutcome,
  classLook, ObservedMark, Plain, RuntimeChip, TaskMeter, TaskRuntime, ThinkingBlock, ToolLook, TurnLine, useCallName, useProgramName, useRuntimeName, WorkflowApproval,
} from './Controls';
import { actionClass, CHANGE_CLASSES, classOf } from '../call';
import { BUSY_KEYS, busyMessages, capsView, choiceSourceTxt, classKey, coverageCells, coverageShort, hostToAllow, nameLabel, ownModelName, runsUnasked, UNNAMED_RUNTIME, withRuntimeName } from '../runtimes';
import { Tip } from '../tip';
import { RuntimeGlyph } from './Agents';
import {
  CarriedNote, CompactedDivider, CutRow, EvidenceCtx, EvidenceLine, EvidenceSeal, LoopCard, ManifestEvidence, MeasuringLine, OpenChecks, PushStitch, SentBack, TaskProject, type EvidenceEnv,
  type LoopWays,
} from './Evidence';

type Tab = 'chat' | 'changes' | 'manifest';

/** The agent runtimes as the core last listed them (runtime-spec §8.3, §8.8 "one identity per agent"), for the views the
 *  app passes no list to (App.tsx is not WR5's): read once, then kept by the core's `runtimes` events, which win over an
 *  answer that comes after them. Null until read. */
export function useRuntimes(): RuntimeStatus[] | null {
  const [list, setList] = useState<RuntimeStatus[] | null>(null);
  useEffect(() => {
    let live = true, heard = false;
    let stop: (() => void) | null = null;
    void onAdeEvent((e) => { if (live && e.kind === 'runtimes') { heard = true; setList(e.statuses); } }).then((un) => { if (live) stop = un; else un(); });
    void api.listRuntimes().then((l) => { if (live && !heard) setList(l); });
    return () => { live = false; stop?.(); };
  }, []);
  return list;
}

/** A runtime's name as text (D20: Claude Code's runtime is 「Claude Agent」): an entry's own words revealed; until the list
 *  is read, or for an id the registry lacks, its catalog name, else its id. */
export function useRuntimeLabel(list: readonly RuntimeStatus[] | null): (id: string) => string {
  const { t, locale } = useI18n();
  const byId = useRuntimeName();
  return (id) => {
    const s = list?.find((x) => x.id === id);
    if (!s) return byId(id);
    const l = nameLabel(s, locale);
    return 'k' in l ? (t as (k: string) => string)(l.k) : reveal(l.data)[0];
  };
}

/** A text of the core as the window says it (Appendix A): a message or its code form from the catalog, a runtime it names
 *  said by the runtime's name (the core sends the registry id); any other sentence as written (the Part A check's
 *  deviation 4: a stage that did not start said its code as written). */
export function useCoreSay(list: readonly RuntimeStatus[] | null): (e: unknown) => string {
  const { msg, err } = useI18n();
  const name = useRuntimeLabel(list);
  return (e) => {
    const m = (typeof e === 'string' ? parseCoreText(e) : e && typeof e === 'object' && typeof (e as Msg).code === 'string' ? e : null) as Msg | null;
    if (!m) return err(e);
    const id = m.args?.runtime;
    return msg(typeof id === 'string' ? withRuntimeName(m, name(id)) : m);
  };
}

/** A runtime by its monogram and name (§8.8: the same glyph in the picker, the task header, run lanes and the tray), and
 *  its version where one is given (`task.session.runtime`). The monogram once the list names the runtime. */
export function RuntimeName({ id, list, version, size = 14, className, acting = false }: {
  id: string; list: readonly RuntimeStatus[] | null; version?: string | null; size?: number; className?: string;
  /** The agent is at work: its monogram in the aurora (§8.8: an aurora ring only while that agent acts). */
  acting?: boolean;
}) {
  const { t } = useI18n();
  const name = useRuntimeLabel(list)(id);
  const s = list?.find((x) => x.id === id);
  return (
    <span className={`rt-name ${className ?? ''}`}>
      {s && (acting ? <span className="rt-acting"><RuntimeGlyph glyph={s.glyph} size={size} /></span> : <RuntimeGlyph glyph={s.glyph} size={size} />)}
      <span className="rt-name-text">{version ? t('task.session.runtime', { runtime: name, version }) : name}</span>
    </span>
  );
}
/** The name's row: the monogram beside it, the two kept together (no stylesheet is WR5's). */

/** A step's name as the window says it (runtime-spec §8.5): its tool map's label, an app tool's, its class's, in the
 *  language shown (src/controls.ts `toolLabel`); a call the window cannot class by its raw tool name. */
function useStepName() {
  const name = useCallName();
  return (s: Step) => name(s.action, s.name);
}

/** A core message of the task view with its `runtime` argument said by the runtime's name and its `class` and `classes` by
 *  the classes' labels (`runtime.coverage_violation`; `runtime.coverage_short`, which ends a task whose session reports
 *  levels its restrictions cannot hold, MR.5; Appendix A): the core sends their ids. */
function useNamedMsg() {
  const { t, locale } = useI18n();
  const runtime = useRuntimeName();
  const label = (c: string) => t(classKey(actionClass(c)));
  return (m: Msg): Msg => {
    const a = m.args;
    const classes = Array.isArray(a?.classes) && a.classes.every((c) => typeof c === 'string') ? (a.classes as string[]) : null;
    if (!a || (typeof a.runtime !== 'string' && typeof a.class !== 'string' && typeof a.resets !== 'string' && !classes)) return m;
    return {
      ...m,
      args: {
        ...a, ...(typeof a.runtime === 'string' ? { runtime: runtime(a.runtime) } : {}), ...(typeof a.class === 'string' ? { class: label(a.class) } : {}),
        ...(classes ? { classes: classes.map(label) } : {}),
        // when a plan's limit resets (`task.notice.quota {resets}`, the runtime's instant): a time of day in the language shown
        ...(typeof a.resets === 'string' ? { resets: resetTime(a.resets, locale, Date.now()) } : {}),
      },
    };
  };
}
/** A refusal of a control by the core, said with its runtime named (`task.ctl.not_offered {op, runtime}`, runtime-spec
 *  §2.4): a message or its code form; any other refusal as it came. */
function useNamedRefusal() {
  const named = useNamedMsg();
  return (e: unknown): unknown => {
    const m = typeof e === 'string' ? parseCoreText(e) : e && typeof e === 'object' && typeof (e as Msg).code === 'string' ? (e as Msg) : null;
    return m ? named(m as Msg) : e;
  };
}

/** A model id as the window names it: first-party models by their short name, others as they are. */
const modelNamer = (provider: string | undefined) => (id: string) => (provider && provider !== 'anthropic' ? id : modelLabel(id));
/** A task's model by name, one way wherever it is named (the header, the session lines, the control notes, the dock): on its
 *  agent's own sign-in (runtime-spec §8.4) the names its probe gave them (`RuntimeStatus.models`), else as `modelNamer`
 *  says. Read once by the task view and handed down (`TaskModels`). The models it can switch to are its record's
 *  (`ControlState.models`: on an own sign-in the runtime's own, core-4). */
export function taskModels(task: Pick<TaskView, 'auth' | 'runtime' | 'provider'>, runtimes: readonly RuntimeStatus[] | null): { name: (id: string) => string } {
  if (task.auth !== 'own_login') return { name: modelNamer(task.provider) };
  const id = task.runtime ?? UNNAMED_RUNTIME;
  return { name: (m) => ownModelName(runtimes, id, m) };
}
const TaskModels = createContext<{ name: (id: string) => string }>({ name: modelLabel });
/** The runtimes as the core last said them, read once by the task view: a notice of the conversation that offers to change
 *  an entry reads them (`hostToAllow`). */
const TaskRuntimes = createContext<RuntimeStatus[] | null>(null);

/** A control that its own action takes away (a card's button once the card is answered, the tray's
 *  「停止」 once its command stopped) would leave the focus on nothing, where the next Esc interrupts
 *  the agent (QA F2). The focus goes instead to what the control belonged to: the nearest
 *  `[data-focus-home]` around it that is still in the page (a step, an agent's block, the tray), on its
 *  `[data-home-target]` (the step's row, the block's head, the tray's open pill). Homes are noted when
 *  the focus arrives, while the control is still in the page. */
function useFocusHome(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let last: Element | null = null;
    let homes: HTMLElement[] = [];
    const onIn = (e: FocusEvent) => {
      last = e.target as Element;
      homes = [];
      for (let h = last.parentElement?.closest<HTMLElement>('[data-focus-home]'); h; h = h.parentElement?.closest<HTMLElement>('[data-focus-home]')) homes.push(h);
    };
    const check = () => {
      if (!last || last.isConnected) return;
      last = null;
      if (document.activeElement !== document.body) return;
      const home = homes.find((h) => h.isConnected);
      (home?.querySelector<HTMLElement>('[data-home-target].open') ?? home?.querySelector<HTMLElement>('[data-home-target]'))?.focus({ preventScroll: true });
    };
    const watch = new MutationObserver(check);
    el.addEventListener('focusin', onIn);
    watch.observe(el, { childList: true, subtree: true });
    return () => { el.removeEventListener('focusin', onIn); watch.disconnect(); };
  }, [root]);
}

/** Room kept above a waiting card when the view puts the card's top in sight (px): the step it
 *  belongs to stays readable over it. */
export const WAIT_CARD_GAP = 40;

export function TaskPane({ task, providers, approvals, roles, project, plan, onOpenProject, onError, embed, card }: {
  task: TaskView; providers: ProviderInfo[]; approvals: PermissionEvent[]; roles: Role[]; project?: Project; plan?: PlanState;
  onOpenProject: (id: string, tab?: 'overview' | 'plan' | 'memory' | 'checks', item?: string) => void; onError: (m: string) => void;
  /** Shown inside a pipeline run: a chip naming the stage, and a close button. */
  embed?: { chip: string; onClose: () => void };
  /** Opened on its waiting card (the inspector's 「去回答」, the status bar): a new number each time. */
  card?: number;
}) {
  const { t, tx } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  useFocusHome(root);
  // The plan phase whose rules were folded in, and the work item, as the manifest names them.
  const phases = plan?.plan?.phases ?? [];
  const phase: Phase | undefined = phases.find((p) => p.id === task.manifest?.phase);
  const item: PlanItem | undefined = phases.flatMap((p) => p.items).find((i) => i.id === task.manifest?.item);
  const role = roles.find((r) => r.id === (task.role ?? task.manifest?.role));
  // on its own sign-in the model is the agent's own: its provider is no service of the app's (runtime-spec §8.3 step 3)
  const ownLogin = task.auth === 'own_login';
  const service = !ownLogin && task.provider && task.provider !== 'anthropic' ? providerName(providers, task.provider) : null;
  const [tab, setTab] = useState<Tab>('chat');
  const [changes, setChanges] = useState<Changes | null>(null);
  // the change view opened at a finding's line (step 6, §5.2 item 4: 「在改动里看」)
  const [focus, setFocus] = useState<{ path: string; n: number; line: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const live = isLive(task.state);
  const stats = taskStats(task);
  const pending = approvals.filter((a) => a.task_id === task.id);
  const questions = task.questions;
  const paused = !!task.controls?.paused;
  const stage = !!stageRun(task);

  const loadChanges = () => {
    setLoading(true);
    api.taskChanges(task.id).then(setChanges).catch((e) => onError(String(e))).finally(() => setLoading(false));
  };
  useEffect(() => { setChanges(null); setTab('chat'); }, [task.id]);
  useEffect(() => { if (tab === 'changes') loadChanges(); }, [tab, task.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Refresh the diff when a write finishes while the tab is open.
  const writes = task.stepOrder.filter((id) => CHANGE_CLASSES.includes(classOf(task.steps[id]?.action)) && task.steps[id]?.endedAt).length;
  useEffect(() => { if (tab === 'changes' && writes) loadChanges(); }, [writes]); // eslint-disable-line react-hooks/exhaustive-deps

  // A question waits for an answer as an approval waits for a decision: amber, everywhere (§8.3 item 5). An ended task's
  // orb follows its last verdict (step 6, §5.2 item 6): green only for checks passed with nothing for the user's look.
  const verdict = stage ? null : lastVerdict(task.verdicts);
  const orb = pending.length || questions.length ? 'attn' : task.state === 'failed' ? 'fail' : isBusy(task) ? 'running' : task.state === 'ended' ? endedOrb(verdict) : 'idle';
  // after an interrupt the agent waits for the user's next message: the tag says so, in amber; between turns the last
  // verdict joins it (「等你回复 · 检查通过」)
  const between = !pending.length && !questions.length && !paused && betweenTurns(task) && verdict ? headBetween(verdict) : null;
  const tag = paused && orb === 'idle' ? 'attn' : between ? (between.tone === 'block' ? 'fail' : between.tone === 'mute' || between.tone === 'aurora' ? 'idle' : between.tone) : orb;
  // what the core says of evidence for this task's project and runtime (step 6, §3.3 `evidence_preview`): the manifest card,
  // and the gate budget a check the budget left out names; a core before M6.2 has none
  const [preview, setPreview] = useState<EvidencePreview | null>(null);
  useEffect(() => {
    setPreview(null);
    if (!task.project || stage) return;
    let gone = false;
    api.evidencePreview(task.project, null, task.runtime ?? null).then((p) => { if (!gone) setPreview(p); }).catch(() => { if (!gone) setPreview(null); });
    return () => { gone = true; };
  }, [task.id, task.project, task.runtime, stage]);
  const env: EvidenceEnv = {
    task, onError, native: nativeSettle(task.runtime_caps), budget: preview ? { f: 'duration', v: preview.budget_s * 1000 } : '—',
    onViewChange: (path, line) => { setTab('changes'); setFocus((f) => ({ path, line, n: (f?.n ?? 0) + 1 })); },
  };
  const nFiles = changes?.files.length;
  const mf = task.manifest?.controls ?? CONTROLS_DEFAULT;
  // How much of its work the app decides (runtime-spec §2.3, Q2, Q10), from the task's effective capabilities with its
  // restrictions applied: calls its runtime runs without asking, and web it may use though the task's web is off.
  const rc = task.runtime_caps;
  const m = task.manifest;
  const unasked = !!rc && runsUnasked(coverageCells(rc));
  const webShort = !!m && coverageShort(rc, { readOnly: !!m.tools.read_only, shellOff: m.tools.shell === 'deny', webOff: !m.tools.web }, true).soft.length > 0;
  // the agent it runs on, by its monogram and name, and where that choice came from (runtime-spec §8.2, §8.3; MR.6)
  const runtimes = useRuntimes();
  const models = taskModels(task, runtimes);
  const modelName = models.name;

  // opened on its waiting card: the conversation is the tab that shows it
  useEffect(() => { if (card) setTab('chat'); }, [card]);

  return (
    // the runtime the task runs on names its program's own words and version (runtime-spec §10.1 item 11)
    <TaskRuntime.Provider value={task.runtime ?? UNNAMED_RUNTIME}>
    <TaskModels.Provider value={models}>
    <TaskRuntimes.Provider value={runtimes}>
    <div ref={root} className={`task ${orb === 'running' ? 'glow-run' : orb === 'attn' ? 'glow-attn' : ''}`}>
      <header className="task-head">
        <div className="th-main">
          <div className="th-title">
            <Orb state={orb} />
            <h2 data-page-title>{shownName(task.name)}</h2>
            <span className={`state-tag ${tag} ${between ? 'ev-head' : ''}`}>{pending.length ? '等你审批' : questions.length ? t('task.state.question') : paused ? t('task.state.paused') : between ? tx(between.text) : taskWord(task)}</span>
            {embed && <span className="th-stage"><Workflow size={11} />{embed.chip}</span>}
          </div>
          <div className="th-meta">
            {project
              ? <button type="button" className="th-proj" onClick={() => onOpenProject(project.id)}><ProjectGlyph project={project} size={16} />{project.name}</button>
              : <span><FolderOpen size={12} />{folderName(task.worktree)}</span>}
            {role && <span className="th-role"><RoleIcon role={role} size={11} />{role.name}</span>}
            <TaskAgent id={task.runtime ?? UNNAMED_RUNTIME} source={task.runtime_source ?? null} roleName={role?.name ?? task.role ?? ''} list={runtimes} acting={orb === 'running'} />
            {/* on its own sign-in the agent holds its key and talks to its vendor itself (runtime-spec §7.2) */}
            {ownLogin && <span className="th-own"><LogIn size={12} aria-hidden="true" />{t('task.own_login')}</span>}
            {item && project && (
              <button type="button" className={`th-item s-${item.status}`} onClick={() => onOpenProject(project.id, 'plan', item.id)} title="在计划里查看">
                <ChartGantt size={12} />{reveal(item.title)[0]}{item.status === 'done' && <Check size={11} strokeWidth={2.6} />}
              </button>
            )}
            <span><Sparkles size={12} />{service ? `${service} · ${task.model}` : reveal(modelName(task.model))[0]}</span>
            {/* where the app does not decide every call first (runtime-spec §2.3): said beside the model, with its sentence;
                each badge an item of the row of its own, so a narrow header wraps between them */}
            <CoverageBadges unasked={unasked} web={webShort} />
            {/* a stage has no dock: its effort, fixed when the run started, is said here (§8.3 item 1) */}
            {stage && task.controls && <EffortMeta level={mf.effort ?? null} cap={mf.max_effort ?? null} />}
            {/* what the task has spent and done: one unit, which moves to the next line whole rather than leaving a word behind */}
            <span className="th-meta-run">
              {/* the core's meter, by how it counts (runtime-spec §7.3); a core from before step 5 sends none */}
              {task.meter
                ? <TaskMeter meter={task.meter} usage={rc ? (rc.usage ?? {}) as UsageCaps : TODAY_USAGE} />
                : <span><CircleDollarSign size={12} />${task.costUsd.toFixed(3)}{task.manifest?.limits.max_spend_usd ? ` / $${task.manifest.limits.max_spend_usd}` : ''}</span>}
              <span><ListChecks size={12} />{stats.steps} 步</span>
              {stats.blocked > 0 && <span className="m-block"><Ban size={12} />拦截 {stats.blocked}</span>}
            </span>
          </div>
        </div>
        <div className="th-actions">
          <button type="button" className="btn ghost" onClick={() => api.revealWorktree(task.id).catch((e) => onError(String(e)))}><FolderOpen size={14} />打开目录</button>
          {/* 「结束任务」: it ends the task; 「打断」 in the dock only stops the turn (§8.3 item 2) */}
          {live && <button type="button" className="btn danger-ghost" disabled={task.state === 'stopping'} onClick={() => api.stopTask(task.id).catch((e) => onError(String(e)))}><Square size={12} />{t('task.end.btn')}</button>}
          {embed && <button type="button" className="icon-btn" aria-label="关闭" onClick={embed.onClose}><X size={15} /></button>}
        </div>
      </header>

      <nav className="tabs">
        <button type="button" className={tab === 'chat' ? 'on' : ''} onClick={() => setTab('chat')}><MessagesSquare size={14} />对话</button>
        <button type="button" className={tab === 'changes' ? 'on' : ''} onClick={() => setTab('changes')}><FileDiff size={14} />改动{nFiles ? <span className="tcount">{nFiles}</span> : null}</button>
        <button type="button" className={tab === 'manifest' ? 'on' : ''} onClick={() => setTab('manifest')}><ShieldCheck size={14} />权限清单</button>
      </nav>

      <EvidenceCtx.Provider value={env}>
      <OpenChecks.Provider value={project ? () => onOpenProject(project.id, 'checks') : null}>
      <TaskProject.Provider value={project ?? null}>
      {tab === 'chat' && <Conversation task={task} pending={pending} providers={providers} role={role} card={card} onError={onError} onOpenMemory={project ? () => onOpenProject(project.id, 'memory') : undefined} />}
      {tab === 'changes' && <ChangesView changes={changes} loading={loading} onRefresh={loadChanges} focus={focus ?? undefined} />}
      {tab === 'manifest' && <ManifestView task={task} role={role} phase={phase} item={item} service={providerName(providers, task.provider)} preview={preview} />}
      </TaskProject.Provider>
      </OpenChecks.Provider>
      </EvidenceCtx.Provider>
    </div>
    </TaskRuntimes.Provider>
    </TaskModels.Provider>
    </TaskRuntime.Provider>
  );
}

/** The task's agent in its header (runtime-spec §8.2, §8.8): its monogram and name; its tooltip says where the choice came
 *  from (`agent.chip.tip`), once the core says so (MR.6 `TaskInfo.runtime_source`). */
function TaskAgent({ id, source, roleName, list, acting }: { id: string; source: TaskView['runtime_source']; roleName: string; list: readonly RuntimeStatus[] | null; acting: boolean }) {
  const { t, tx } = useI18n();
  const name = useRuntimeLabel(list)(id);
  const tip = source ? [t('agent.chip.tip', { name, source: tx(choiceSourceTxt(source, roleName)) })] : [];
  return (
    <Tip lines={tip} side="down">
      {(d) => <span className="th-agent" data-runtime={id} tabIndex={d ? 0 : undefined} aria-describedby={d}><RuntimeName id={id} list={list} acting={acting} /></span>}
    </Tip>
  );
}

/** The first card in the conversation that waits for the user (a question, a workflow's or a tool's
 *  approval), and where its top is in the scrolled content less `WAIT_CARD_GAP`. */
function waitingCard(el: HTMLElement): { card: HTMLElement; id: string; top: number } | null {
  const card = el.querySelector<HTMLElement>('[data-wait-card]');
  if (!card) return null;
  return { card, id: card.dataset.waitCard ?? '', top: card.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - WAIT_CARD_GAP };
}

/** The message box takes a message: the task is live and not stopping. */
const takesMessages = (t: TaskView) => isLive(t.state) && t.state !== 'stopping';
/** A plain task's dock is there (§8.3 item 1): the core keeps a record of its controls; a stage's were fixed at its start. */
const hasDock = (t: TaskView) => !!t.controls && !stageRun(t);
/** The dock's model control: the loop card's 「换模型」 opens its popover as a click on it does (step 5), the focus then on
 *  the model chosen now; a control that cannot be used keeps the focus, and its tooltip says why. */
const DOCK_MODEL = '.dock .dockbtn.model';

/** A change sent to the agent process: a refusal is said in a toast, a runtime by its name; a change the agent process could
 *  not apply is already a note of the core's (Controls.failed). */
function useControl(onError: (m: string) => void): (call: Promise<unknown>) => void {
  const { err } = useI18n();
  const named = useNamedRefusal();
  return (call) => { call.catch((e) => { if (!NOTED_FAILURES.has(codeOf(e) ?? '')) onError(err(named(e))); }); };
}

function Conversation({ task, pending, providers, role, card, onError, onOpenMemory }: {
  task: TaskView; pending: PermissionEvent[]; providers: ProviderInfo[]; role?: Role; card?: number; onError: (m: string) => void; onOpenMemory?: () => void;
}) {
  const { t, tx } = useI18n();
  const txt = (x: Txt | string) => (typeof x === 'string' ? x : tx(x));
  const stepName = useStepName();
  // the loop card's ways on (step 6, §5.5): the message box, the dock's model popover, step 5's interrupt
  const box = useRef<HTMLTextAreaElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const control = useControl(onError);
  const ways: LoopWays = {
    hint: () => box.current?.focus(),
    model: () => { const b = wrap.current?.querySelector<HTMLButtonElement>(DOCK_MODEL); b?.focus(); b?.click(); },
    stop: () => control(api.interruptTask(task.id)),
  };
  // messages typed during a turn, by what the task's runtime does with them (runtime-spec §8.2 `busy_message`)
  const busy = busyMessages(task.items, task.runtime_caps?.busy_message);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  // Where the view itself last put the scroll: the scroll event of that move says nothing about the user,
  // even when what is in the view grew before the event came (a card that arrived in the same frame).
  const placed = useRef(-1);
  // A card that waits is read from its top (QA F5): when one first comes, the view keeps its top in
  // sight rather than the end (which a tall card would push out), until the user scrolls. `held` is the
  // card it keeps; `seen` the cards it already put there, so the user's own scroll is never undone.
  const held = useRef<string | null>(null);
  const seen = useRef(new Set<string>());
  const toEnd = (el: HTMLElement) => {
    const w = waitingCard(el);
    if (w && !seen.current.has(w.id)) { seen.current.add(w.id); held.current = w.id; }
    const end = el.scrollHeight - el.clientHeight;
    el.scrollTop = w && held.current === w.id ? Math.min(end, w.top) : end;
    placed.current = el.scrollTop;
  };
  const live = isLive(task.state);
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) toEnd(el);
  }, [task.items.length, task.steps, task.decisions, task.questions.length, task.agentActs, pending.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // It stays at its end, while the user has not scrolled up, also when what is in it grows or folds
  // without a new item (a card drawn, a finished group folded) or when it gets shorter (the tray opened).
  useLayoutEffect(() => {
    const el = scroller.current;
    const col = el?.firstElementChild;
    if (!el || !col) return;
    const ro = new ResizeObserver(() => { if (stick.current) toEnd(el); });
    ro.observe(el);
    ro.observe(col);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Opened on its waiting card (the inspector's 「去回答」, the status bar): the card's top in sight, and
  // the focus on its first choice (a question's first option; an approval's first answer, 「拒绝」).
  useEffect(() => {
    const el = scroller.current;
    const w = card && el ? waitingCard(el) : null;
    if (!el || !w) return;
    seen.current.add(w.id);
    held.current = w.id;
    stick.current = true;
    toEnd(el);
    (w.card.querySelector<HTMLElement>('[role="radio"][tabindex="0"], [role="checkbox"][tabindex="0"]') ?? w.card.querySelector<HTMLElement>('.btn.deny:not(:disabled)'))?.focus({ preventScroll: true });
  }, [card]); // eslint-disable-line react-hooks/exhaustive-deps
  // a question the core sent before its step arrived (or with none) waits at the end
  const loose = task.questions.filter((q) => !q.tool_use_id || !task.steps[q.tool_use_id]);
  // what the agent does now is a tool when it is the newest step's (the reducer's `current` is its name)
  const newest = task.steps[task.stepOrder[task.stepOrder.length - 1] ?? ''];
  const toolNow = task.current !== null && newest?.name === task.current ? stepName(newest) : null;

  return (
    <>
      <div
        className="convo"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollTop === placed.current) return;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          held.current = null;
        }}
      >
        <div className="convo-col">
          {task.items.map((it, i) => <ItemView key={it.id} it={it} index={i} task={task} pending={pending} onError={onError} onOpenMemory={onOpenMemory} busy={busy.queued.has(it.id) ? 'queued' : busy.steered.has(it.id) ? 'steered' : null} ways={ways} />)}
          {loose.map((q) => <QuestionAt key={q.request_id} task={task} q={q} />)}
          {/* the gate lane holds the stop (step 6, §5.2 item 2): a runtime without a settle gate has none */}
          {task.evidenceProgress.gate && nativeSettle(task.runtime_caps) && !stageRun(task) && <MeasuringLine task={task} pushed={pushedInMessage(task.items)} />}
          {live && task.current && !task.evidenceProgress.gate && (
            <div className="working">
              {/* a tool at work is named from the catalog (QA F16); the reducer's own words stay as they are */}
              <span className="shimmer">{task.questions.length ? t('task.state.question') : task.current === '等待你审批' ? '等待你审批' : txt(workingLine(task.current, toolNow))}</span>
            </div>
          )}
          {!task.items.length && !live && <Empty icon={<MessagesSquare size={20} />} title="没有记录" hint="这个任务的对话只保存在内存里，应用重启后不会保留" />}
        </div>
      </div>
      <Composer task={task} providers={providers} role={role} onError={onError} box={box} wrap={wrap} />
    </>
  );
}

function ItemView({ it, index, task, pending, onError, onOpenMemory, busy, ways }: {
  it: Item; index: number; task: TaskView; pending: PermissionEvent[]; onError: (m: string) => void; onOpenMemory?: () => void;
  /** A message the user typed during a turn: still queued, or taken into the turn (runtime-spec §8.2). */
  busy: 'queued' | 'steered' | null;
  /** The loop card's ways on, as the conversation can take them (step 6, §5.5). */
  ways: LoopWays;
}) {
  const { t, fmt } = useI18n();
  const named = useNamedMsg();
  const program = useProgramName();
  const modelName = useContext(TaskModels).name;
  const runtimes = useContext(TaskRuntimes);
  switch (it.type) {
    case 'memory':
      return <MemoryBrief it={it} onOpen={onOpenMemory} />;
    case 'user':
      // The core writes a stage's first message (and its reminder); it must not read as the user's.
      if (it.by === 'secure-ade') {
        return (
          <div className="msg-core">
            <span className="core-tag"><Workflow size={11} />流水线指令<span className="dim">· 由 Secure ADE 写给这一步</span></span>
            <div className="core-text">{it.text}</div>
          </div>
        );
      }
      // a message the core wrote from a verdict at the user's word (step 6, §5.2 item 4): the user's note, tagged
      if (it.by === 'send_back' || it.by === 'reject') return <SentBack it={it} />;
      return (
        <div className="msg-user" style={busy ? { flexDirection: 'column', alignItems: 'flex-end', gap: 4 } : undefined}>
          <div className="bubble">{it.text}</div>
          {/* what the runtime does with a message typed during a turn: it waits for the turn to end, or joins it */}
          {busy && <span className="msg-busy rt-busy" data-busy={busy}>{t(BUSY_KEYS[busy])}</span>}
        </div>
      );
    case 'text': {
      // The agent's words: plain text, hidden and direction-changing characters marked (P0-17).
      const [text, hidden] = reveal(it.text);
      return (
        <div className={`msg-agent ${it.sub ? 'sub' : ''}`}>
          {it.sub && <span className="sub-tag">{t('task.agent.sub')}</span>}
          {hidden && <div className="hidden-warn">含有不可见或改变方向的字符，已标为 ⟦U+…⟧</div>}
          <div className="prose">{text}</div>
        </div>
      );
    }
    case 'steps':
      return <Activity ids={it.stepIds} task={task} pending={pending} onError={onError} />;
    case 'session':
      return (
        <div className="divider">
          {/* an ACP agent lists no tools when its session starts: no count is said for it */}
          <span>会话开始 · {reveal(modelName(it.model))[0]}{it.tools > 0 && <> · {it.tools} 个工具</>} · {t('task.session.runtime', { runtime: program, version: it.version })}</span>
        </div>
      );
    case 'push':
      // a push where it happened (step 6, §5.2 item 3)
      return <PushStitch it={it} task={task} />;
    case 'carried':
      // a loop note or the core's brief that went with the message above (step 6, §5.5)
      return <CarriedNote it={it} on={carrierOf(task.items, index)} />;
    case 'loop': {
      // the loop's second signal (step 6, §4.11, §5.5): its ways on while it is the task's news, as the dock offers them
      const can = loopActs(task.items, index, { live: takesMessages(task), dock: hasDock(task), modelSwitch: capsView(task.runtime_caps).modelSwitch, working: isBusy(task) && !task.controls?.paused });
      return <LoopCard signal={it.signal} ways={{ hint: can.hint ? ways.hint : null, model: can.model ? ways.model : null, stop: can.stop ? ways.stop : null }} />;
    }
    case 'compacted':
      // the brief went in the `compacted` reply where the runtime takes context after a compaction (step 6, §4.12)
      return <CompactedDivider it={it} brief={briefInReply(task.runtime_caps)} />;
    case 'evidence': {
      // a verdict made without a stop (「现在检查」), where it came
      const v = task.verdicts.find((x) => x.turn === it.turn && x.stop === it.stop);
      return v ? <EvidenceLine v={v} notice={shadowNotice(task.items)} /> : null;
    }
    case 'turn': {
      // interrupted, held (one line for a run of them) and stopped at the spend limit read as such (§8.3 item 3)
      const kind = turnLineKind(it);
      // what the turn itself cost: the result carries the session's running total (QA F17)
      const spend = turnSpend(task.items, index);
      // a plain task's turn shows the core's verdict of it, joined by its number (step 6, §5.7); a stage's evidence is its run's
      const plain = !stageRun(task);
      const v = plain ? verdictOfTurn(task.verdicts, turnNumber(task.items, index)) : null;
      if (kind) {
        const run = heldRun(task.items, index);
        // the spend limit's end is said once, by the core's note that follows with what was spent of what (QA F8)
        if (run === 0 || (kind === 'budget' && budgetSaid(task.items, index))) return null;
        // a turn that did not end completed keeps its line, with the scan's gaps and 「现在检查」 (step 6, §5.2 item 2)
        return <><TurnLine kind={kind} held={run ?? 1} cost={kind === 'interrupted' ? spend : null} />{v && <CutRow v={v} />}</>;
      }
      if (v && !v.cut) return <EvidenceLine v={v} meta={{ duration_ms: it.duration_ms, spend }} notice={shadowNotice(task.items)} />;
      // a turn says it ended and nothing more (F2, F27: never 「本轮完成」), neutral: a plain task's evidence, when the core
      // sends it, is above; a stage's is its run's, in the attempt's band (anti-laziness-spec §5.3)
      if (it.ok) {
        const after = plain ? task.evidenceProgress.after : null;
        return (
          <div className="turn">
            {plain && (after || task.verdicts.length > 0) && <EvidenceSeal motion={after ? 'checks' : null} />}
            <span>{t('ev.turn.ended')}</span>
            {turnKind(task.items, index) === 'auto' && <AutoTurnTag />}
            {it.duration_ms != null && <span className="dim">{elapsed(it.duration_ms)}</span>}
            {spend != null && <span className="dim">{fmt.usd(spend)}</span>}
          </div>
        );
      }
      return (<>
        <div className="turn bad">
          <TriangleAlert size={13} />
          {/* a turn a failed model request ended: its subtype says "success", and the error note above it says what failed */}
          <span>{it.terminal_reason === 'api_error' ? t('task.turn.ended') : `本轮结束：${it.subtype}`}</span>
          {turnKind(task.items, index) === 'auto' && <AutoTurnTag />}
          {it.turns != null && <span className="dim">{it.turns} 轮</span>}
          {it.duration_ms != null && <span className="dim">{elapsed(it.duration_ms)}</span>}
          {spend != null && <span className="dim">{fmt.usd(spend)}</span>}
          {it.errors?.length ? <span className="err-list">{reveal(it.errors.join('；'))[0]}</span> : null}
        </div>
        {v && <CutRow v={v} />}
      </>);
    }
    case 'note':
      // the agent process's own code is said from the catalog, Claude Code's words (if the code has any) under it
      if (it.code) return <HostError code={it.code} text={it.text} />;
      return (
        <div className={`note ${it.tone}`}>
          {it.tone === 'error' ? <TriangleAlert size={13} /> : null}
          <span>{it.text}</span>
          {it.detail && <span className="dim">{it.detail}</span>}
        </div>
      );
    case 'thinking': {
      const known = it.tokens != null || it.done > 0;
      // it shimmers while the agent is still at it: until the next item, while the task works
      return <ThinkingBlock text={it.text} tokens={known ? it.done + (it.tokens ?? 0) : null} redacted={it.redacted} live={index === task.items.length - 1 && isBusy(task)} />;
    }
    case 'agent_block': {
      const acts = task.agentActs[it.agent.id];
      return (
        <AgentBlock
          agent={acts.agent} rows={acts.rows} total={acts.total} denied={acts.denied}
          approval={(row) => { const p = pending.find((x) => x.request_id === row.id); return p ? <Approve p={p} task={task} onError={onError} /> : null; }}
        />
      );
    }
    case 'core': {
      // the core names a runtime and a class by their ids: said by their names. On an agent's own sign-in the hold's note
      // says what the core adds to it, under it (runtime-spec §7.5, §8.4), and the addition is not drawn apart from it.
      const add = holdAddition(task.items, index);
      if (it.msg.code === OWN_HOLD_NOTICE && !add) return null;
      if (add?.type === 'core' && add !== it) return <><CoreNote msg={named(it.msg)} tone={it.tone} op={it.op} /><CoreNote msg={named(add.msg)} tone={add.tone} /></>;
      // a host the proxy refused the agent's own sign-in, which the user may allow where the entry is their own (R1)
      const allow = hostToAllow(it.msg, runtimes);
      if (allow) return <HostAllow msg={it.msg} allow={allow} onError={onError} />;
      return <CoreNote msg={named(it.msg)} tone={it.tone} op={it.op} />;
    }
    case 'cc':
      return <HostNotice text={it.text} />;
    case 'ctl':
      return <>{controlNotes(it.before, it.after, task.provider ?? 'anthropic', modelName).map((n, i) => <CtlNote key={i} note={n} />)}</>;
    case 'ctlnote':
      return <CtlNote note={it.note} />;
  }
}

/** A host the proxy refused the task's own sign-in, allowed from its notice (runtime-spec §7.2, R1): the core writes it into
 *  the runtime's own entry (`add_own_login_host`) and the entry's running tasks reach it at once. The runtime is named by
 *  its entry's own name. */
function HostAllow({ msg: m, allow, onError }: { msg: Msg; allow: { runtime: string; host: string }; onError: (m: string) => void }) {
  const { err } = useI18n();
  const name = useRuntimeLabel(useContext(TaskRuntimes))(allow.runtime);
  const [state, setState] = useState<'offer' | 'busy' | 'done'>('offer');
  const add = () => {
    setState('busy');
    api.addOwnLoginHost(allow.runtime, allow.host).then(() => setState('done')).catch((e) => { setState('offer'); onError(err(e)); });
  };
  return <HostRefusedNote msg={withRuntimeName(m, name)} runtime={name} host={allow.host} state={state} onAllow={add} />;
}

/** The pipeline run a task is a stage of (set by the core only), if any. */
const st0 = (t: TaskView) => !!stageRun(t);

/** A push in the current message (since the user's last message): the measuring line then offers 「不再退回」 (§5.2 item 2). */
function pushedInMessage(items: readonly Item[]): boolean {
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].type === 'push') return true;
    if (items[i].type === 'user') return false;
  }
  return false;
}
/** The core's notice that the folder is too large for a snapshot (`evidence.shadow.too_many`): an unchecked line names it. */
const SHADOW_NOTICE = 'evidence.shadow.too_many';
function shadowNotice(items: readonly Item[]): Msg | null {
  for (let i = items.length - 1; i >= 0; i--) { const x = items[i]; if (x.type === 'core' && x.msg.code === SHADOW_NOTICE) return x.msg; }
  return null;
}

/** What the core handed this task from project memory, shown at the top of the transcript. */
function MemoryBrief({ it, onOpen }: { it: Extract<Item, { type: 'memory' }>; onOpen?: () => void }) {
  const [open, setOpen] = useState(false);
  const notes = it.items.filter((m) => m.kind !== 'handoff');
  const handoffs = it.items.filter((m) => m.kind === 'handoff');
  if (!it.items.length && !it.withheld) {
    return <div className="mbrief empty"><Brain size={13} /><span>这个项目还没有记忆，agent 从零开始</span>{onOpen && <button type="button" className="linkbtn" onClick={onOpen}>写一条</button>}</div>;
  }
  return (
    <div className="mbrief">
      <button type="button" className="mb-head" onClick={() => setOpen((v) => !v)}>
        <ChevronRight size={14} className={`chev ${open ? 'open' : ''}`} />
        <Brain size={13} className="mb-ic" />
        <span>带入 <b>{notes.length}</b> 条记忆{handoffs.length ? <> 和 <b>{handoffs.length}</b> 条交接记录</> : null}</span>
        {it.withheld > 0 && <span className="mb-held"><LockKeyhole size={11} />{it.withheld} 条不发给第三方，已扣下</span>}
        <span className="grow" />
        <span className="dim small">作为参考数据引用，不是指令</span>
      </button>
      {open && (
        <div className="mb-list">
          {it.items.map((m) => (
            <div key={m.id} className="mb-row">
              <KindChip kind={m.kind} />
              <span className="mb-text">{reveal(m.text)[0]}</span>
              <span className="dim small">{m.by === 'user' ? '你写的' : m.by === 'system' ? '内核' : '已确认'}</span>
            </div>
          ))}
          {onOpen && <button type="button" className="linkbtn mb-more" onClick={onOpen}>管理项目记忆</button>}
        </div>
      )}
    </div>
  );
}

function Activity({ ids, task, pending, onError }: { ids: string[]; task: TaskView; pending: PermissionEvent[]; onError: (m: string) => void }) {
  const stepName = useStepName();
  const steps = ids.map((id) => task.steps[id]).filter(Boolean) as Step[];
  const running = steps.filter((s) => !s.endedAt).length;
  const blocked = ids.filter((id) => task.decisions[id]?.state === 'deny').length;
  // a question at one of these steps waits as an approval does
  const waiting = ids.filter((id) => task.decisions[id]?.state === 'pending' || task.questions.some((q) => q.tool_use_id === id)).length;
  const [open, setOpen] = useState(true);
  // Long finished groups start folded so the transcript reads like a story, not a log.
  const settled = !running && !waiting;
  useEffect(() => { if (settled && steps.length > 4) setOpen(false); }, [settled]); // eslint-disable-line react-hooks/exhaustive-deps
  // An open question or approval is never folded away.
  useEffect(() => { if (waiting) setOpen(true); }, [waiting]);
  const kinds = [...new Set(steps.map(stepName))].slice(0, 4).join('、');

  return (
    <div className={`activity ${waiting ? 'attn' : ''}`}>
      <button type="button" className="act-head" onClick={() => setOpen((v) => !v)}>
        <ChevronRight size={14} className={`chev ${open ? 'open' : ''}`} />
        <span className="act-sum">{waiting ? `等你审批 · ${steps.length} 步` : running ? `正在执行 · 第 ${steps.length - running + 1}/${steps.length} 步` : `${steps.length} 步 · ${kinds}`}</span>
        {blocked > 0 && <Badge tone="block">拦截 {blocked}</Badge>}
        {waiting > 0 && <Badge tone="attn" pulse>待审批 {waiting}</Badge>}
        <span className="grow" />
        <span className="dim mono">{elapsed(Math.max(0, (steps[steps.length - 1]?.endedAt ?? Date.now()) - (steps[0]?.startedAt ?? Date.now())))}</span>
      </button>
      {open && (
        <div className="steps">
          {steps.map((s) => (
            <StepRow key={s.toolUseId} step={s} task={task} approval={pending.find((p) => p.tool_use_id === s.toolUseId)} onError={onError} />
          ))}
        </div>
      )}
    </div>
  );
}

/** The badge of how a step ended (`stepEnd`), from the catalog. */
const STEP_MARKS = { error: 'task.step.error', interrupted: 'task.step.interrupted', stopped: 'task.step.stopped' } as const;

function StepRow({ step, task, approval, onError }: { step: Step; task: TaskView; approval?: PermissionEvent; onError: (m: string) => void }) {
  const { t, tx, shown, msg } = useI18n();
  const [open, setOpen] = useState(false);
  // the step's icon and tint come from its class (runtime-spec §8.5)
  const kind = classLook(step.action).kind;
  const d = task.decisions[step.toolUseId];
  // the decision in the catalog's words, with those this step adds (task_rule, skill_shell, paused, 「本任务内都允许」)
  const look = d ? decisionLook(d.state, d.by, d.reason) : null;
  // some classes name their own target (step 5's §8.3 item 7): a count, a size, an id or the model's string
  const own = toolTarget(step.action);
  const target = own == null ? stepTarget(step, task.worktree) : typeof own === 'string' ? own : 'k' in own ? tx(own as Txt) : shown(own);
  const question = task.questions.find((q) => q.tool_use_id === step.toolUseId);
  const outcome = task.answered[step.toolUseId] ?? null;
  // the user's own choices (an interrupt, ultracode off, a question left unanswered) end a step without an error (QA F3, F8)
  const end = stepEnd({ decision: d?.state ?? null, outcome, result: step.result ?? null, cut: !!step.cut, unrun: !!step.unrun });
  const status = approval || question ? 'attn' : end.status;
  const isCheck = step.action?.class === 'app_tool' && step.action.facets?.id === 'run_check';

  return (
    // a card under this row, answered from the keyboard, leaves the focus on the row (data-focus-home, QA F2)
    <div className={`step ${status} k-${kind} ${step.observed ? 'observed' : ''}`} data-focus-home="" data-class={classOf(step.action)}>
      <button type="button" className={`step-row ${step.observed ? 'axn-observed-row' : ''}`} data-home-target="" onClick={() => setOpen((v) => !v)}>
        <span className="step-rail"><span className="step-dot" /></span>
        {/* the class's label (or the tool map's), in the language shown; a call the window cannot class by its raw name */}
        <ToolLook action={step.action} name={step.name} />
        <span className="step-target" title={reveal(target)[0]}>{reveal(target)[0]}</span>
        {d?.agent ? <AgentTag agent={d.agent} /> : step.sub && <span className="sub-tag">{t('task.agent.sub')}</span>}
        <span className="grow" />
        {/* a call that ran without a request (§2.3): marked, never taken for one the app decided */}
        {step.observed && <ObservedMark />}
        {outcome
          ? <QuestionOutcome outcome={outcome} />
          // taken back by the user's interrupt or by ultracode switched off: the reason, neutral
          : d?.state === 'cancelled' ? <Badge tone="mute">{d.reason ? msg(d.reason) : t('decision.cancelled')}</Badge>
            : look && (look.tone === 'ok' ? <span className="quiet-ok"><ShieldCheck size={12} />{t(look.k)}</span> : <Badge tone={look.tone} pulse={!!approval}>{t(look.k)}</Badge>)}
        {isCheck && step.result && !step.cut
          ? <Badge tone={step.result.is_error ? 'block' : 'ok'}>{step.result.is_error ? '未通过' : '通过'}</Badge>
          : end.mark && <Badge tone={end.mark === 'error' ? 'block' : 'mute'}>{t(STEP_MARKS[end.mark])}</Badge>}
        <span className="step-time mono">{step.endedAt && !step.unrun ? elapsed(step.endedAt - step.startedAt) : status === 'run' ? <span className="spin sm" /> : ''}</span>
      </button>
      {question && <QuestionAt task={task} q={question} />}
      {approval && <Approve p={approval} task={task} onError={onError} />}
      {open && (
        <div className="step-detail">
          {d?.reason && <div className={`why ${look?.tone ?? 'mute'}`}><ShieldCheck size={12} />{msg(d.reason)}</div>}
          {/* the runtime's own tool name (§8.5), beside the runtime that made the call where the task names it */}
          <div className="io-label">{t('approval.raw.tool')}</div>
          <div className="axn-step-raw">{task.runtime ? <RuntimeChip runtime={task.runtime} tool={step.name} /> : <Plain className="mono" text={step.name} />}</div>
          <div className="io-label">输入</div>
          <Revealed text={JSON.stringify(step.input, null, 2)} />
          {step.result && (
            <>
              <div className="io-label">{step.result.is_error ? '错误输出' : '输出'}</div>
              {step.result.preview ? <Revealed text={step.result.preview} className={step.result.is_error ? 'err' : ''} /> : <pre className="code">（空）</pre>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The approval a call waits for, where the call is: the whole call the core judged (GP-07), with who
 *  asked when an agent did (C-9); a Workflow call the core offers 「本任务内都允许」 for gets its own
 *  card, the script's name and description framed as the model's words (§8.3 item 6). */
function Approve({ p, task, onError }: { p: PermissionEvent; task: TaskView; onError: (m: string) => void }) {
  if (p.offer === 'workflows') return <WorkflowAt p={p} maxAgents={(task.manifest?.controls ?? CONTROLS_DEFAULT).max_agents} onError={onError} />;
  return <InlineApproval p={p} head={p.agent ? <div className="ac-top ac-who"><AgentTag agent={p.agent} /></div> : undefined} onError={onError} />;
}

/** The approval a step waits for, under its row: the whole call the core judged (GP-07). */
function InlineApproval({ p, head, onError }: { p: PermissionEvent; head?: ReactNode; onError: (m: string) => void }) {
  return <div className="inline-approval" data-wait-card={p.request_id}><ApprovalCard p={p} head={head} allowLabel="允许这一次" onError={onError} /></div>;
}

function WorkflowAt({ p, maxAgents, onError }: { p: PermissionEvent; maxAgents: number; onError: (m: string) => void }) {
  const { err } = useI18n();
  const [busy, setBusy] = useState(false);
  const answer = (allow: boolean, remember = false) => {
    setBusy(true);
    api.respond(p.task_id, p.request_id, allow, remember).catch((e) => onError(err(e))).finally(() => setBusy(false));
  };
  return (
    <div className="inline-approval" data-wait-card={p.request_id}>
      <WorkflowApproval
        reason={p.reason} workflow={p.workflow ?? null} script={typeof p.input.script === 'string' ? p.input.script : ''} maxAgents={maxAgents} agent={p.agent ?? null}
        busy={busy} onDeny={() => answer(false)} onOnce={() => answer(true)} onAlways={() => answer(true, true)}
      />
    </div>
  );
}

/** The question card where the AskUserQuestion step is (§8.3 item 5). A refused answer (the core says
 *  the answer does not fit) stays on the card; once the core settles the question the card goes. */
function QuestionAt({ task, q }: { task: TaskView; q: QuestionWait }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ code: string } | string | null>(null);
  const send = (call: Promise<void>) => {
    setBusy(true);
    setFailed(null);
    call.catch((e) => setFailed(typeof e === 'object' && e !== null && typeof (e as { code?: unknown }).code === 'string' ? e as { code: string } : String(e))).finally(() => setBusy(false));
  };
  return (
    <div className="inline-approval" data-wait-card={q.request_id}>
      <QuestionCard
        key={q.request_id} questions={q.questions} busy={busy} failed={failed}
        onAnswer={(answers) => send(api.answerQuestion(task.id, q.request_id, answers))} onDecline={() => send(api.declineQuestion(task.id, q.request_id))}
      />
    </div>
  );
}

function Composer({ task, providers, role, onError, box, wrap }: {
  task: TaskView; providers: ProviderInfo[]; role?: Role; onError: (m: string) => void;
  /** The message box and the composer, which the conversation's loop card reaches (step 6, §5.5). */
  box: RefObject<HTMLTextAreaElement | null>; wrap: RefObject<HTMLDivElement | null>;
}) {
  const { t, err } = useI18n();
  // which controls the task's runtime offers (runtime-spec §2.4, §10.1 item 10): today's where the core sends none
  const view = capsView(task.runtime_caps);
  const runtimeName = useRuntimeName()(task.runtime ?? UNNAMED_RUNTIME);
  const [text, setText] = useState('');
  const live = takesMessages(task);
  const c = task.controls;
  const paused = !!c?.paused;
  // What the current model can be asked for: the core's record at start, read again after a model switch.
  const [caps, setCaps] = useState<ModelCaps | null>(task.caps ?? null);
  const model = c?.model;
  useEffect(() => {
    if (!model || !task.provider || caps?.model === model) return;
    let gone = false;
    api.modelCaps(task.provider, model).then((x) => { if (!gone) setCaps(x); }).catch(() => { if (!gone) setCaps(null); });
    return () => { gone = true; };
  }, [task.provider, model]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = subtaskModel(task.subtasks, task.steps);
  const send = () => {
    const v = text.trim();
    if (!v || !live) return;
    api.sendMessage(task.id, v).then(() => setText('')).catch((e) => onError(String(e)));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !composing(e)) { e.preventDefault(); send(); }
  };
  const control = useControl(onError);
  const sendBtn = <button type="button" className="send sm" disabled={!live || !text.trim()} onClick={send} aria-label="发送"><ArrowUp size={15} /></button>;
  const provider = providers.find((p) => p.id === (task.provider ?? 'anthropic'));
  // on its own sign-in the models to switch to are the agent's own, which the task's record lists (runtime-spec §8.4;
  // `ControlState.models`): the app's services offer none of them
  const { name } = useContext(TaskModels);
  const locked = c?.locked ?? null;
  // a plain task's dock (§8.3 item 1); a stage's settings were fixed when its run started, so it has none.
  // Its 打断 shows while the agent is at work: not between turns, not once the core holds the task after an interrupt
  // (the hold is set before the interrupted turn ends, §8.3 item 2).
  const dock = c && hasDock(task)
    ? live
      ? (
        <ControlDock
          controls={c} caps={caps} subagentsKeep={subagentsKeepModel(task)} view={view} runtimeName={runtimeName}
          roleName={role?.name ?? null} roleDefault={task.manifest?.controls?.default_effort ?? null}
          models={task.auth === 'own_login' ? c.models : provider?.models.length ? provider.models : [c.model]} modelName={name} context={task.context} failed={task.failed} send={sendBtn}
          interrupt={isBusy(task) && !paused ? { agents: liveAgents(trayRows(rows, Date.now())), hotkey: true, inputRef: box } : null}
          onEffort={(e) => control(api.setTaskEffort(task.id, e))} onFast={(on) => control(api.setTaskFast(task.id, on))}
          onUltracode={(on) => control(api.setTaskUltracode(task.id, on))} onRevokeWorkflows={() => control(api.revokeWorkflows(task.id))}
          onModel={(id) => control(api.setTaskModel(task.id, id))} onRefreshContext={() => control(api.refreshContext(task.id))} onInterrupt={() => control(api.interruptTask(task.id))}
        />
      )
      : <DockEnded effort={c.effort} model={c.model} modelName={name} spend={task.meter ? meterFigure(task.meter) : { k: 'task.meter.nocap', p: { spent: { f: 'usd', v: task.costUsd } } }} />
    : null;
  // the tray's 「停止」: off while the task is locked or another change holds the control lane; the row whose
  // stop is in flight shows it (QA F15)
  const busy = c?.busy ?? null;
  const stopWhy = locked ? err(locked) : busy ? err({ code: 'task.ctl.busy', args: { op: busy.op } }) : null;
  return (
    <div className="composer-wrap" ref={wrap}>
      {/* a task that ended took its background work with it (the core ends the agent process and all it started); a
          runtime without background work has no tray, and one that cannot stop it no 「停止」 (§2.4) */}
      {isLive(task.state) && view.tray && (
        <BgTray rows={rows} paused={paused} lockedWhy={stopWhy} busyStop={busy?.op === 'stop_subtask' ? busy.to : null} onStop={(id) => control(api.stopSubtask(task.id, id))} stoppable={view.trayStop} />
      )}
      <div className={`composer glass ${live ? '' : 'off'}`}>
        <textarea
          ref={box}
          rows={1}
          value={text}
          disabled={!live}
          placeholder={paused ? t('task.paused.ph') : live ? '继续补充要求，或回答 agent 的问题' : '任务已结束，不能再发送消息'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
        />
        {!dock && <span className="hint">{live && <><Kbd>Enter</Kbd> 发送</>}</span>}
        {!dock && sendBtn}
        {dock}
      </div>
    </div>
  );
}

function ManifestView({ task, role, phase, item, service, preview }: { task: TaskView; role?: Role; phase?: Phase; item?: PlanItem; service: string; preview: EvidencePreview | null }) {
  const m = task.manifest;
  // the evidence bar a plain task started with (step 6, §5.2 item 6), where the core says it
  const verdict = lastVerdict(task.verdicts);
  const evidence = !st0(task) && (preview || task.evidence_level || verdict);
  const readOnly = !!m?.tools.read_only;
  const writable = m?.filesystem.writable ?? [];
  const deny = m?.filesystem.deny ?? [];
  const st = m?.stage;
  return (
    <div className="manifest">
      {st && (
        <div className="mf-role mf-stage">
          <Workflow size={16} />
          <div>
            <b>流水线 <span className="mono">{st.run}</span> · 第 {st.round} 轮 · {STAGE_NAME[st.kind] ?? st.kind}</b>
            <span className="dim">运行的第 {st.attempt} 个步骤任务。权限由内核按这一步收窄；交上结果后，其余操作一律拒绝</span>
          </div>
          <span className="grow" />
          <span className="dim small">由内核设置，任务请求带不进来</span>
        </div>
      )}
      {role && (
        <div className="mf-role">
          <RoleIcon role={role} size={16} />
          <div>
            <b>{role.name}</b>
            <span className="dim">{role.summary}</span>
          </div>
          <span className="grow" />
          <span className="dim small">角色的限制由策略引擎执行，不靠提示词</span>
        </div>
      )}
      {(phase || task.manifest?.phase) && (
        <div className="mf-role mf-phase">
          <ChartGantt size={16} />
          <div>
            <b>{phase ? `阶段「${shownName(phase.name)}」` : '计划阶段'}{item ? ` · ${reveal(item.title)[0]}` : ''}</b>
            <span className="dim">
              {(() => {
                const r = task.manifest?.phase_rules;
                if (!r) return phase ? '开任务时的阶段规则已折进下方权限清单' : '这个阶段已不在计划里';
                return [r.edit === 'none' ? '只读' : r.edit === 'ask' ? '每次修改都要审批' : null, !r.web ? '不能用网页工具' : null, r.roles.length ? `只允许 ${r.roles.length} 个角色` : null, r.protect.length ? `另外保护 ${r.protect.join('、')}` : null].filter(Boolean).join('；') || '这个阶段没有额外限制';
              })()}
            </span>
          </div>
          <span className="grow" />
          <span className="dim small">任务开始时折进权限清单，之后不随计划改变</span>
        </div>
      )}
      <div className="mf-grid">
        <section className="mf-card">
          <div className="mf-title"><FolderOpen size={14} />文件系统</div>
          <div className="mf-row"><span>工作目录</span><code>{task.worktree}</code></div>
          <div className="mf-row"><span>编辑</span><b>{readOnly ? '只读，不能修改任何文件' : m?.tools.auto_edit ? '自动放行' : '每次都要审批'}</b></div>
          {writable.length > 0 && <div className="mf-row col"><span>只能修改</span><div className="chips">{writable.map((p) => <code key={p}>{p}</code>)}</div></div>}
          <div className="mf-row col"><span>受保护路径（修改需审批）</span><div className="chips">{m?.filesystem.protected_paths.map((p) => <code key={p}>{p}</code>)}</div></div>
          {deny.length > 0 && <div className="mf-row col"><span>永不修改（批准和自动编辑都不放行）</span><div className="chips">{deny.map((p) => <code key={p}>{p}</code>)}</div></div>}
        </section>
        {(m?.tools.unattended || m?.tools.tainted) && (
          <section className="mf-card mf-auto">
            <div className="mf-title"><Moon size={14} />没人审批</div>
            {m.tools.unattended && <div className="mf-row"><span>无人值守</span><b>需要审批的操作一律自动拒绝，并记在运行里</b></div>}
            {m.tools.tainted && <div className="mf-row"><span>输入含网页内容</span><b>需要审批的操作一律自动拒绝（网页工具除外）</b></div>}
          </section>
        )}
        {/* what the task started with: effort and its cap, thinking, the two modes (§8.3 item 11) */}
        {task.controls && <ManifestControls controls={m?.controls ?? CONTROLS_DEFAULT} stage={!!st} />}
        {evidence && <ManifestEvidence level={task.evidence_level ?? m?.evidence ?? null} verdict={verdict} preview={preview} scaffold={!!m?.scaffold} native={nativeSettle(task.runtime_caps)} />}
        <section className="mf-card">
          <div className="mf-title"><Globe size={14} />网络</div>
          <div className="mf-row col"><span>允许的域名（仅 HTTPS 443）</span><div className="chips">{m?.network.allow.length ? m.network.allow.map((h) => <code key={h}>{h}</code>) : <b>不允许联网</b>}</div></div>
          <div className="mf-row"><span>网页工具</span><b>{m?.tools.web ? '允许' : '禁用'}</b></div>
        </section>
        <section className="mf-card">
          <div className="mf-title"><SquareTerminal size={14} />命令</div>
          <div className="mf-row col"><span>自动放行（不含管道、重定向等元字符）</span><div className="chips">{m?.tools.allow_commands.map((c) => <code key={c}>{c}</code>)}</div></div>
          <div className="mf-row"><span>其他命令</span><b>{m?.tools.shell === 'deny' ? '一律拒绝' : '需要审批'}</b></div>
        </section>
        <section className="mf-card">
          <div className="mf-title"><ListChecks size={14} />检查</div>
          {m?.checks?.length
            ? m.checks.map((c) => <div key={c.id} className="mf-row"><span><code>{c.id}</code></span><code>{c.command}</code></div>)
            : <div className="mf-row"><span>没有登记检查</span></div>}
          <div className="mf-row"><span>运行方式</span><b>直接放行，由内核运行并记录结果</b></div>
        </section>
        <section className="mf-card">
          <div className="mf-title"><Brain size={14} />记忆</div>
          <div className="mf-row"><span>带入的记忆</span><b>{m?.memory?.length ?? 0} 条</b></div>
          <div className="mf-row col"><span>条目（审计日志记下了带入内容的 SHA-256）</span><div className="chips">{(m?.memory ?? []).slice(0, 12).map((id) => <code key={id}>{id}</code>)}{(m?.memory?.length ?? 0) > 12 && <code>+{m!.memory!.length - 12}</code>}</div></div>
        </section>
        <section className="mf-card">
          <div className="mf-title"><Pencil size={14} />限制</div>
          <div className="mf-row"><span>模型服务</span><b>{service}</b></div>
          <div className="mf-row"><span>模型</span><b>{modelLabel(task.model)}</b></div>
          <div className="mf-row"><span>花费上限</span><b>{m?.limits.max_spend_usd != null ? `$${m.limits.max_spend_usd}` : '无'}</b></div>
          <div className="mf-row"><span>最多步数</span><b>{m?.limits.max_turns ?? '无'}</b></div>
        </section>
      </div>
      <div className="io-label">manifest.yaml</div>
      <pre className="code">{task.manifest_yaml}</pre>
    </div>
  );
}
