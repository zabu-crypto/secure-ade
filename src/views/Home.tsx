// Prompt-first start screen. Pick who works (a role), where (a project), and what it may do;
// a live "can / cannot" preview shows exactly what the agent will get, including which memory
// and checks come along. The 流水线 mode hands the same request to a pipeline (Pipeline.tsx).
import { open } from '@tauri-apps/plugin-dialog';
import {
  ArrowLeftRight, ArrowUp, Ban, Bot, Brain, Bug, Check, CircleDollarSign, Cpu, Download, FlaskConical, FolderGit2, FolderLock, FolderPlus, Globe, HardDrive, KeyRound,
  ChartGantt, ListChecks, Lock, Map as MapIcon, PackageOpen, Pencil, ScanSearch, Send, Settings2, ShieldAlert, Split, SquareTerminal, Workflow, X,
} from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import {
  api, reveal, type Effort, type EvidencePreview, type Glyph, type Memory, type ModelCaps, type Msg, type NewTask, type PlanState, type Project, type ProviderInfo, type Role, type Run,
  type RuntimeStatus, type Status, type TaskInfo, type TaskPreview, type Thinking,
} from '../api';
import { hueOf, hueStyle, memoryFor, ProjectGlyph, RoleIcon } from '../agents';
import { STRIP_CARD_MIN, STRIP_GAP, stripCells, stripColumns } from '../layout';
import { hostOf, providerName } from '../providers';
import { defaultName, factItems, gradeWords, groupPhase, laneName, runPhase, shownName, type RunItem } from '../runinfo';
import { arrivalMode, isBusy, taskWord, type ComposeMode, type TaskView } from '../state';
import { Badge, Chip, composing, HostEditor, intoView, Kbd, NumField, Orb } from '../ui';
import { Tip } from '../tip';
import { ago, folderName, MODELS, modelLabel } from '../util';
import { CAPS_DEBOUNCE_MS, effortFit, effortFitTip, fastWhy, previewLines, roleControls, ROLE_CONTROLS_DEFAULT, ultracodeWhy } from '../controls';
import { actionClass } from '../call';
import { parseCoreText } from '../i18n/core';
import { useI18n } from '../i18n/react';
import type { UiKey } from '../i18n/types';
import {
  authLabel, authOf, capsView, choiceSourceTxt, classKey, coverageCells, coverageShort, isolationLines, nameLabel, noneReady, ownModel, ownModelName, pickerMatch, pickerRows,
  PICKER_GROUPS, productLabel, quietPill, resolveChoice, runsUnasked, spendPlan, SWITCH_NOTE_MS, switchDropped, withRuntimeName, type CapsView, type ComposerContext, type Label, type PickerRow,
  type Resolution, type RuntimeChoice,
} from '../runtimes';
import { OnboardCard, PillTag, RuntimeGlyph, type SheetReq } from './Agents';
import { CoverageBadges, EffortChip, EffortRail, FastBadge, FastRow, Plain, PreviewCapLines, UltracodeChip, UltracodeHint } from './Controls';
import { PreviewLineView } from './Evidence';
import { RelChipFor } from './EvidenceRules';
import { FactLine } from './Facts';
import { PipelineComposer } from './Pipeline';

/** The composer keeps its mode while the app runs (Home unmounts when another view opens). */
let lastMode: ComposeMode = 'agent';

/** What the limit boxes accept. The core checks the budget again (Manifest::validate: above 0, at most 1000). */
const TASK_BUDGET = { min: 0.1, max: 1000, step: 0.5 };
const TASK_TURNS = { min: 1, max: 1000, integer: true, step: 5 };
/** Up to this many of an agent's own models are buttons; more are a list (as a service's models are). */
const OWN_MODELS_SEG = 5;

/** 「一个 agent｜流水线｜二选一」: who does the work. Both composers show it at the top of the card. */
function ModeBar({ mode, onMode, hint }: { mode: ComposeMode; onMode: (m: ComposeMode) => void; hint?: ReactNode }) {
  return (
    <div className="modebar">
      <div className="modeseg" role="tablist" aria-label="谁来做">
        <button type="button" role="tab" aria-selected={mode === 'agent'} className={mode === 'agent' ? 'on' : ''} onClick={() => onMode('agent')}>
          <Bot size={13} />一个 agent
        </button>
        <button type="button" role="tab" aria-selected={mode === 'pipeline'} className={mode === 'pipeline' ? 'on' : ''} onClick={() => onMode('pipeline')}>
          <Workflow size={13} />流水线
        </button>
        <button
          type="button" role="tab" aria-selected={mode === 'best2'} className={mode === 'best2' ? 'on' : ''} onClick={() => onMode('best2')}
          title="同一个要求交给两条流水线，实现用不同的模型，各自检查和审查；做完后你对比事实，采用一条"
        >
          <Split size={13} />二选一
        </button>
      </div>
      <span className="mode-hint">{hint}</span>
    </div>
  );
}

const TEMPLATES = [
  { icon: <Bug size={14} />, label: '修一个 bug', prompt: '修复：', role: 'implementer', hosts: null as string[] | null },
  { icon: <FlaskConical size={14} />, label: '补测试', prompt: '给下面的功能补上测试，覆盖正常和出错的情况，然后运行测试并汇报结果：', role: 'tester', hosts: null },
  { icon: <ScanSearch size={14} />, label: '审查改动', prompt: '审查当前未提交的改动，找出 bug 和安全问题，按严重程度列出。', role: 'reviewer', hosts: [] as string[] },
  { icon: <MapIcon size={14} />, label: '拆成计划', prompt: '为下面的目标做一份计划：拆成按顺序的里程碑，每个里程碑下列出工作项和完成标准，标出风险。目标：', role: 'planner', hosts: null },
  { icon: <PackageOpen size={14} />, label: '升级依赖', prompt: '把依赖升级到最新的兼容版本，然后运行测试，确认没有破坏现有功能。', role: 'implementer', hosts: null },
];

const keyOf = (p: string) => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

export function Home({ status, providers, projects, roles, memories, recent, plans, waiting, initialProject, initial, onCreated, onRunsStarted, onSelect, onError, onSettings, onProjectsChanged, onOpenItem, onOpenProject, onOpenRun, onOpenGroup, runtimes, onSheet, onAgents, onChoose }: {
  status: Status | null; providers: ProviderInfo[]; projects: Project[]; roles: Role[]; memories: Memory[]; recent: TaskView[]; plans: Record<string, PlanState>; initialProject?: string;
  /** Pipeline runs that wait on the user (a best-of-2 group once): the 「等你决定」 strip. */
  waiting: RunItem[]; onOpenRun: (id: string) => void; onOpenGroup: (id: string) => void;
  /** Arriving from a plan: the work item, role and prompt to start with (n changes per arrival), and which composer. */
  initial?: { n: number; item?: string; role?: string; prompt?: string; mode?: ComposeMode };
  onCreated: (t: TaskInfo) => void; onRunsStarted: (runs: Run[]) => void; onSelect: (id: string) => void; onError: (m: string) => void; onSettings: () => void; onProjectsChanged: () => void;
  onOpenItem: (projectId: string, itemId: string) => void;
  onOpenProject: (projectId: string, tab?: 'overview' | 'plan' | 'memory' | 'checks') => void;
  /** The agent runtimes (null until the core has answered): with none ready, the first-run card
   *  takes the message box's place (runtime-spec §8.7); its buttons open the console sheet, the
   *  Agents page, or a program the user picks. */
  runtimes: RuntimeStatus[] | null; onSheet: (r: SheetReq) => void; onAgents: () => void; onChoose: (id: string) => void;
}) {
  // Arriving from a button, the composer that button names (one agent when it names none); a plain
  // visit keeps the mode last used. An arrival does not change what is remembered (UI-12).
  const { t, tx, err, msg, locale } = useI18n();
  const noAgent = !!runtimes && noneReady(runtimes);
  const onboard = noAgent && runtimes ? <OnboardCard runtimes={runtimes} onSheet={onSheet} onAgents={onAgents} onChoose={onChoose} onSettings={onSettings} /> : null;
  const labelText = (l: Label) => ('k' in l ? (t as (k: string) => string)(l.k) : reveal(l.data)[0]);
  // names in a sentence, joined by the language's own list (as the Agents page joins what loads, §8.6)
  const join = (xs: string[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(xs);
  const [mode, setModeState] = useState<ComposeMode>(() => arrivalMode(initial, lastMode));
  const setMode = (m: ComposeMode) => { lastMode = m; setModeState(m); };
  const [prompt, setPrompt] = useState('');
  const [projectId, setProjectId] = useState<string | null>(initialProject ?? null);
  const [folder, setFolder] = useState('');
  const [roleId, setRoleId] = useState<string | null>(null);
  const [hosts, setHosts] = useState<string[] | null>(null);
  const [autoEdit, setAutoEdit] = useState(true);
  const [web, setWeb] = useState(false);
  const [budget, setBudget] = useState(2);
  const [turns, setTurns] = useState(40);
  const [providerId, setProviderId] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [panel, setPanel] = useState<null | 'net' | 'limits' | 'folder' | 'project' | 'effort'>(null);
  // Task controls (controls-spec §8.2): what is asked for; the core narrows it to the role and the model.
  const [effort, setEffort] = useState<Effort | null>(null);
  const [thinking, setThinking] = useState<Thinking>('adaptive');
  const [fast, setFast] = useState(false);
  const [ultra, setUltra] = useState(false);
  // the ultracode chip stays once it was turned on here, even for a role that does not allow it (it then says why)
  const [ultraSeen, setUltraSeen] = useState(false);
  const [caps, setCaps] = useState<ModelCaps | null>(null);
  const [busy, setBusy] = useState(false);
  const [itemId, setItemId] = useState<string | null>(null);
  // the agent picked here for this task (runtime-spec §8.2), with its auth mode; null leaves it to the role, the project,
  // the app default
  const [pick, setPick] = useState<RuntimeChoice | null>(null);
  // on the agent's own sign-in: the model picked among its own, and the spend limit emptied where the agent reports no
  // dollars (runtime-spec §7.4, §8.4)
  const [ownPick, setOwnPick] = useState<string | null>(null);
  const [capOff, setCapOff] = useState(false);
  // scaffold mode (step 6, D15): off by default; a scaffold word in the message only suggests it
  const [scaffold, setScaffold] = useState(false);
  const [evPreview, setEvPreview] = useState<EvidencePreview | null>(null);
  // the core answered evidence_preview once: it is a core of step 6, so the line shows even for a folder with no project yet
  const [evAware, setEvAware] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  // Arriving from a project ("在这里开任务") selects it.
  useEffect(() => { if (initialProject) { setProjectId(initialProject); setFolder(''); } }, [initialProject]);
  // Arriving from a plan: a work item (its role and a prompt), or the planner.
  useEffect(() => {
    if (!initial) return;
    setModeState(arrivalMode(initial, lastMode));
    const pl = initialProject ? plans[initialProject]?.plan : undefined;
    const it = initial.item ? pl?.phases.flatMap((p) => p.items).find((i) => i.id === initial.item) : undefined;
    setItemId(it?.id ?? null);
    const r = roles.find((x) => x.id === (initial.role ?? it?.role ?? ''));
    if (r) { setRoleId(r.id); setWeb(r.web); }
    if (it) { setPrompt(`完成计划里的工作项「${it.title}」。${it.checks.length ? '做完后运行它的检查。' : ''}`); setName(defaultName(it.title)); }
    else if (initial.prompt) { setPrompt(initial.prompt); setName(''); }
    setTimeout(() => box.current?.focus(), 0);
  }, [initial?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  // Default project: the most recently used one.
  useEffect(() => {
    if (projectId || folder || !projects.length) return;
    const last = recent.find((t) => t.project && projects.some((p) => p.id === t.project));
    setProjectId(last?.project ?? projects[0].id);
  }, [projects, recent]); // eslint-disable-line react-hooks/exhaustive-deps

  const project = projects.find((p) => p.id === projectId);
  // The project's plan: the active phase's rules narrow the task; an item links it to the plan.
  const plan = project ? plans[project.id]?.plan ?? null : null;
  const phase = plan?.phases.find((p) => p.status === 'active');
  const itemAt = itemId && plan ? plan.phases.map((p) => ({ p, it: p.items.find((i) => i.id === itemId) })).find((x) => x.it) : undefined;
  const item = itemAt?.it;
  const roleOk = (r: Role) => !phase || phase.rules.roles.length === 0 || phase.rules.roles.includes(r.id);
  const role0 = roles.find((r) => r.id === roleId) ?? roles.find((r) => r.id === (status?.default_role ?? 'implementer')) ?? roles[0];
  const role = role0 && !roleOk(role0) ? roles.find(roleOk) ?? role0 : role0;
  // The agent a task from here runs on (runtime-spec §8.2, §8.3): the one picked here, else the role's, the project's, the
  // app default, else the first one ready, as the core resolves it; one that is named and not ready refuses with its
  // reason (D18). Its capabilities decide which controls the composer offers (§2.4); without them, today's.
  const res: Resolution | null = runtimes ? resolveChoice([
    ['task', pick], ['role', role?.runtime], ['project', project?.runtime],
    ['app', status?.default_runtime ? { id: status.default_runtime, auth: status.default_runtime_auth } : null],
  ], runtimes) : null;
  const rt = res?.s ?? null;
  const view = capsView(rt?.caps);
  const rtName = rt ? labelText(nameLabel(rt, locale)) : res?.id ?? '';
  // own login (§8.3 step 3, §8.4): the agent's own models, from its probe, under its own provider (its id); the app's
  // service is not sent
  const ownLogin = res?.auth === 'own_login';
  const ownModelId = ownLogin && rt ? ownModel(rt, ownPick) : null;
  const ownName = ownModelId && rt ? reveal(ownModelName(runtimes, rt.id, ownModelId))[0] : null;
  const hostList = hosts ?? status?.default_hosts ?? [];
  // Default service: the built-in one if it has a key, else the first usable one.
  const prov = providers.find((p) => p.id === providerId)
    ?? providers.find((p) => p.id === (status?.default_provider ?? 'anthropic') && p.ready)
    ?? providers.find((p) => p.ready)
    ?? providers[0];
  // the agent's own vendor is no service of the app's: never the first party, never on this machine (lib.rs `third_party`)
  const thirdParty = ownLogin || (!!prov && prov.id !== 'anthropic');
  const remoteThirdParty = ownLogin || (thirdParty && !prov.local);
  // the core names the default (its model table's first row); before it answers, the service's first model
  const fallbackModel = prov?.id === 'anthropic' ? status?.default_model ?? prov.models[0] ?? '' : prov?.models[0] ?? '';
  const modelId = model && prov?.models.includes(model) ? model : fallbackModel;
  const where = project?.name ?? (folder ? folderName(folder) : '');
  const itemBlocked = itemAt && itemAt.p.status === 'pending' ? `「${shownName(itemAt.p.name)}」还没开始` : null;
  // no agent ready: the send button waits, with the reason, until one is (§8.7)
  const missing = noAgent ? 'agent' : !ownLogin && !prov?.ready ? '需要 API key' : !ownLogin && !modelId ? '需要模型' : !project && !folder ? 'worktree' : !prompt.trim() ? 'prompt' : role && !roleOk(role) ? '阶段不允许' : itemBlocked;
  const pickProvider = (id: string) => { setProviderId(id); setModel(null); };
  const pickRole = (r: Role) => { setRoleId(r.id); setWeb(r.web); };

  // What the chosen model can be asked for, read again when the service or the model changes, once a burst
  // of clicks has settled. While it is read, and when the core cannot say, the new controls are off and say so.
  // On its own sign-in the model is one of the agent's own, under the runtime's own provider (its id, the default one the
  // request leaves to it): the core answers from the agent's own-login probe (`model_caps`, C4), as the task's start does.
  const capsOf = ownLogin ? { provider: rt!.id, model: ownModelId } : { provider: prov?.id ?? null, model: modelId };
  useEffect(() => {
    const { provider, model: m } = capsOf;
    setCaps(null);
    if (!provider || !m) return;
    let gone = false;
    const id = window.setTimeout(() => { api.modelCaps(provider, m).then((c) => { if (!gone) setCaps(c); }).catch(() => { if (!gone) setCaps(null); }); }, CAPS_DEBOUNCE_MS);
    return () => { gone = true; window.clearTimeout(id); };
  }, [capsOf.provider, capsOf.model]); // eslint-disable-line react-hooks/exhaustive-deps
  // which checks Secure ADE runs when this task's agent stops, by lane, and the scaffold words of the message (step 6, §5.2
  // item 7, `evidence_preview`): the core decides with the chosen agent's settle; a core before M6.2 says nothing
  const evProject = project?.id ?? null, evRuntime = rt?.id ?? null;
  useEffect(() => {
    if (!evProject) { setEvPreview(null); return; }
    let gone = false;
    const id = window.setTimeout(() => { api.evidencePreview(evProject, prompt || null, evRuntime).then((p) => { if (!gone) { setEvPreview(p); setEvAware(true); } }).catch(() => { if (!gone) setEvPreview(null); }); }, CAPS_DEBOUNCE_MS);
    return () => { gone = true; window.clearTimeout(id); };
  }, [evProject, evRuntime, prompt]);
  const rc = role ? roleControls(role) : ROLE_CONTROLS_DEFAULT;
  const roleLike = role ? { id: role.id, name: role.name, ...rc } : null;
  const fastNo = fastWhy(roleLike, thirdParty, caps);
  const ultraNo = ultracodeWhy(roleLike, thirdParty, caps);
  // a mode no longer allowed here (another role, service or model) is switched off, never left lit
  const fastBlocked = !!fastNo, ultraBlocked = !!ultraNo;
  useEffect(() => { if (fastBlocked) setFast(false); }, [fastBlocked]);
  useEffect(() => { if (ultraBlocked) setUltra(false); }, [ultraBlocked]);
  // fast mode's price factor is the core's (the model table); a core that does not send it has the switch without the figure
  const factor = status?.fast_price_factor ?? null;
  // a control the agent does not offer is not shown, and the choice made for it is kept for an agent that does (§8.2)
  const fastOn = fast && !fastNo && view.fast;
  const ultraOn = ultra && !ultraNo && view.workflows;
  // the level chosen is kept; what the task will run at (another role, service, model or agent may lower it) is
  // what the chip and the rail show, as the preview does (QA F4)
  const fit = effortFit(effort, rc.max_effort, caps, view.efforts);
  // thinking and effort as one knob (pi, §2.4): where the model can turn thinking off, its lowest level is 「关闭思考」
  const coupled = view.effortOff && !!caps?.thinking.includes('off');
  const knobOff = coupled && thinking === 'off';
  // the model's capabilities, its effort levels those the agent takes too: what the preview resolves against
  const runCaps = caps && { ...caps, efforts: caps.efforts.filter((l) => view.efforts.includes(l)) };

  const mem = memoryFor(memories, project?.id);
  const phaseEdit = phase?.rules.edit;
  const edit = phaseEdit === 'none' ? 'none' : phaseEdit === 'ask' && role?.edit === 'auto' ? 'ask' : role?.edit ?? 'auto';
  const readOnly = edit === 'none';
  const shellDeny = role?.shell === 'deny';
  const phaseNoWeb = !!phase && !phase.rules.web;
  // the web switch where the agent has web tools (§2.4: pi has none)
  const webSwitch = !!role?.web && !phaseNoWeb && view.web;
  const webOn = webSwitch && web;
  // what a switch of agent took off the bar (§8.2): judged with what else puts each control there
  const switched = useSwitchNote(rt?.id ?? null, view, { thinkingChoice: !!caps && caps.thinking.length > 1, ultracode: rc.ultracode || ultraSeen, web: !!role?.web && !phaseNoWeb });
  const checks = project?.checks ?? [];
  // How much of the agent's work the app decides (§2.3): what the restrictions of this request need of its gate. A
  // hard need it cannot meet holds the send button with the core's reason; web off where it may go online anyway, and
  // calls it runs without asking, are said under the bar.
  const short = coverageShort(rt?.caps, { readOnly: edit === 'none', shellOff: shellDeny, webOff: !webOn });
  const unasked = !!rt?.caps && runsUnasked(coverageCells(rt.caps));
  // a named agent that is not ready refuses with its own reason before anything else is said (D18); the first-run card
  // speaks for the case where none is ready at all
  const notReadyWhy = res?.refused && !noAgent ? msg(withRuntimeName(res.refused, rt ? labelText(productLabel(rt, locale)) : rtName)) : null;
  // The spend limit by the mode the agent runs in (§7.4): the app's prices; the dollars the agent reports; on a plan sign-in
  // nothing is billed in dollars, so the box is greyed with the reason and no limit is sent; where the agent reports no
  // dollars a limit cannot stand, so the box may be emptied. The turn limit holds in every mode.
  const onPlan = !!rt && !!res?.auth && spendPlan(rt, res.auth, null).basis === 'plan';
  const limit = onPlan || (ownLogin && capOff) ? null : budget;
  const spend = rt && res?.auth ? spendPlan(rt, res.auth, limit) : null;
  // a core message about this agent, said with its name, and with its classes by their labels in the language's list
  const named = (m: Msg) => {
    const a = m.args ?? {};
    const args = Array.isArray(a.classes) ? { ...a, classes: join(a.classes.map((c) => t(classKey(actionClass(String(c)))))) } : a;
    return msg(withRuntimeName({ ...m, args }, rtName));
  };
  // the window's reading of the core's rules (caps.rs `plan`, lib.rs `meter_start` and `task_model`), said at once and kept
  // until the core's own answer for the request arrives (below)
  const ownRefusal = notReadyWhy ?? (short.hard.length ? named({ code: 'runtime.coverage_short', args: { runtime: rt?.id ?? '', classes: short.hard } }) : null)
    ?? (spend?.refused ? named(spend.refused) : null)
    // on its own sign-in an agent whose probe found no model cannot start (lib.rs `task_model`)
    ?? (ownLogin && rt && !ownModelId ? named({ code: 'runtime.no_models', args: { runtime: rt.id } }) : null);
  // the preview's words for what the limit is measured against (§10.1 item 11: no longer "estimated at Claude prices")
  const spendWords = !spend ? null
    : spend.basis === 'app' ? t('home.spend.app_prices')
      : spend.basis === 'agent' ? t('home.spend.agent', { runtime: rtName })
        : spend.basis === 'plan' ? named({ code: 'runtime.limit_on_plan', args: { runtime: rt!.id } })
          : limit == null ? named({ code: 'runtime.limit_not_metered', args: { runtime: rt!.id } }) : null;
  const refusedId = useId();
  const planWhyId = useId();
  // what the agent loads of the user's and the repository's configuration here, in the mode it runs in (D23, §8.6)
  const iso = rt ? isolationLines(rt).find((l) => l.mode === res?.auth) : undefined;

  const pickFolder = async () => {
    try {
      const dir = await open({ directory: true, multiple: false, title: '选择项目文件夹' });
      if (typeof dir !== 'string') return;
      const known = projects.find((p) => keyOf(p.root) === keyOf(dir));
      if (known) { setProjectId(known.id); setFolder(''); } else { setProjectId(null); setFolder(dir); }
      setPanel(null);
    } catch {
      setPanel('folder');
    }
  };

  const request = (): NewTask => ({
      name: name.trim() || defaultName(prompt),
      project: project?.id, worktree: project ? '' : folder, role: role?.id, item: item?.id,
      // on its own sign-in: its own model, under its default provider (no app service is sent)
      prompt, allow_hosts: hostList, provider: ownLogin ? undefined : prov?.id, model: ownLogin ? ownModelId ?? undefined : modelId, auto_edit: autoEdit, allow_web: webOn,
      max_spend_usd: limit ?? undefined, max_turns: turns,
      // thinking where the agent can turn it off, a control of its own or the one knob's lowest level (§2.4)
      controls: { effort, thinking: caps && caps.thinking.length > 1 && (view.thinkingOff || coupled) ? thinking : null, fast: fastOn, ultracode: ultraOn },
      // the agent this task names (§8.3): only one picked here; the role's, the project's and the app's the core resolves
      runtime: pick?.id ?? null, auth: pick?.auth ?? null,
      // scaffold mode (step 6, D15): sent only when on
      ...(scaffold ? { scaffold } : {}),
  });
  // The core's own answer for this request (runtime-spec §8.2: `preview_task`, the check `create_task` makes, nothing
  // started), asked once the request is whole but for its message and its name (which the check does not read) and a burst
  // of changes has settled. It decides the refusal, the notes, where the agent came from and whether web off holds; until
  // it answers, and where it cannot (a core that has no such command), the window's reading above stands.
  const previewKey = !missing || missing === 'prompt' ? JSON.stringify({ ...request(), prompt: '', name: '' }) : null;
  const [preview, setPreview] = useState<{ key: string; p: TaskPreview } | null>(null);
  useEffect(() => {
    if (!previewKey) return;
    let gone = false;
    const id = window.setTimeout(() => {
      api.previewTask(JSON.parse(previewKey) as NewTask).then((p) => { if (!gone) setPreview({ key: previewKey, p }); }).catch(() => { if (!gone) setPreview(null); });
    }, CAPS_DEBOUNCE_MS);
    return () => { gone = true; window.clearTimeout(id); };
  }, [previewKey]);
  const core = preview && preview.key === previewKey ? preview.p : null;
  // its refusal is a core message in its code form, or a sentence of the core's own
  const coreRefusal = (text: string) => { const m = parseCoreText(text); return m ? named(m as Msg) : err(text); };
  const refused = core ? (core.refused ? coreRefusal(core.refused) : null) : ownRefusal;
  const spendNote = core ? (core.notes.length ? core.notes.map(named).join(' ') : null) : spend?.note ? named(spend.note) : null;
  const webShort = core ? core.soft.length > 0 : short.soft.length > 0;
  const source = core?.source ?? res?.source;
  const launch = () => {
    if (missing || refused || busy) return;
    setBusy(true);
    api.createTask(request())
      .then((t) => {
        setPrompt('');
        setScaffold(false);
        setItemId(null);
        if (!project) { setFolder(''); setProjectId(t.project ?? null); }
        onProjectsChanged();
        onCreated(t);
      })
      // the core's refusal may be a core text (runtime.none_ready, MR.1): said from the catalog
      .catch((e) => onError(err(e)))
      .finally(() => setBusy(false));
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !composing(e)) { e.preventDefault(); launch(); }
  };

  const toggle = (p: typeof panel) => setPanel((cur) => (cur === p ? null : p));
  const testish = role && role.writable.length > 0;

  return (
    <div className="home">
      <div className="aurora" aria-hidden="true"><i /><i /><i /></div>
      <div className={`home-col ${waiting.length ? 'has-strip' : ''}`}>
        <DecideStrip items={waiting} projects={projects} providers={providers} onOpen={onOpenRun} onOpenGroup={onOpenGroup} />
        <h1 className="hero">
          让 agent 放手去做，
          <br />
          <span className="grad">钥匙留在你手里。</span>
        </h1>
        <p className="lede">每个工具调用都由安全内核判定；真实 API key 从不进入 agent 进程；记忆只有你确认过的才会带上；一切都记在防篡改的审计链上。</p>

        {mode !== 'agent' ? (
          <PipelineComposer
            best2={mode === 'best2'}
            // a pipeline needs an agent too: with none ready the first-run card stands under the mode bar
            modeBar={(hint) => <><ModeBar mode={mode} onMode={setMode} hint={hint} />{onboard}</>}
            noAgent={noAgent ? t('onboard.send_blocked') : null} runtimes={runtimes}
            status={status} providers={providers} projects={projects} roles={roles} memories={memories}
            prompt={prompt} onPrompt={setPrompt} project={project} onProject={(id) => { setProjectId(id); setFolder(''); }}
            item={item} itemPhase={itemAt?.p} phase={phase} onClearItem={() => setItemId(null)}
            onOpenItem={onOpenItem} onOpenProject={onOpenProject} onSettings={onSettings} onError={onError}
            onStarted={(runs) => { setPrompt(''); setItemId(null); onRunsStarted(runs); }}
          />
        ) : (<>
        <div className="prompt glass">
          <ModeBar mode={mode} onMode={setMode} hint={role?.summary} />
          {/* with no agent ready there is no agent to give a role yet: the role chips give way with the message box */}
          {!onboard && <div className="rolebar" role="radiogroup" aria-label="agent 角色">
            {roles.map((r) => (
              <button
                type="button" role="radio" aria-checked={r.id === role?.id} key={r.id} disabled={!roleOk(r)}
                className={`rpill ${r.id === role?.id ? 'on' : ''}`} style={hueStyle(hueOf(r.id))}
                onClick={() => pickRole(r)} title={roleOk(r) ? r.summary : `当前阶段「${shownName(phase?.name ?? '')}」不允许这个角色`}
              >
                <RoleIcon role={r} size={12} />{r.name}
              </button>
            ))}
          </div>}
          {/* with no agent ready, the message box gives way to the first-run card (§8.7) */}
          {onboard ?? (
          <textarea
            ref={box}
            value={prompt}
            rows={3}
            autoFocus
            placeholder={role?.id === 'planner' ? '描述目标，规划师会拆成里程碑和工作项' : role?.id === 'reviewer' ? '要审查什么？默认审查当前未提交的改动' : '描述要做的事，例如：修复登录页的表单校验，并补上测试'}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={onKey}
          />
          )}
          <div className="capbar">
            {/* the agent that does the work, first (§8.2); with none ready the first-run card speaks instead */}
            {res?.id && runtimes && !onboard && (
              <AgentPicker
                runtimes={runtimes} res={source ? { ...res, source } : res} roleName={role?.name ?? ''} onPick={(c) => morph(() => setPick(c))}
                onInstall={(id) => onSheet({ id, op: { op: 'install' } })} onAgents={onAgents}
              />
            )}
            <Chip
              icon={project ? <ProjectGlyph project={project} size={16} /> : <FolderGit2 size={14} />}
              tone={!project && !folder ? 'attn' : ''} active={panel === 'project'} onClick={() => (projects.length ? toggle('project') : void pickFolder())}
            >
              {project ? project.name : folder ? `${folderName(folder)} · 新项目` : '选择项目'}
            </Chip>
            {item && (
              <span className="capchip itemchip">
                <button type="button" className="ic-main" onClick={() => project && onOpenItem(project.id, item.id)} title="在计划里查看"><ChartGantt size={14} /><span>{shownName(item.title)}</span></button>
                <button type="button" className="ic-x" onClick={() => setItemId(null)} aria-label="不关联工作项"><X size={11} /></button>
              </span>
            )}
            {phase && !item && (phase.rules.edit || !phase.rules.web || phase.rules.roles.length > 0) && (
              <Chip icon={<ChartGantt size={14} />} locked>阶段 · {shownName(phase.name)}</Chip>
            )}
            <Chip icon={<Globe size={14} />} active={panel === 'net'} onClick={() => toggle('net')}>{hostList.length ? `${hostList.length} 个域名` : '不联网'}</Chip>
            {readOnly
              ? <Chip icon={<Lock size={13} />} locked>只读</Chip>
              : edit === 'ask'
                ? <Chip icon={<Pencil size={14} />} locked>编辑需审批</Chip>
                : <Chip icon={<Pencil size={14} />} onClick={() => setAutoEdit((v) => !v)}>{autoEdit ? '自动编辑' : '编辑需审批'}</Chip>}
            {webSwitch && <Chip icon={<Globe size={14} />} tone={web ? 'attn' : ''} onClick={() => setWeb((v) => !v)}>{web ? '网页工具 开' : '网页工具 关'}</Chip>}
            <Chip icon={<Cpu size={14} />} active={panel === 'limits'} onClick={() => toggle('limits')}>{ownLogin ? `${t('agent.auth.own_login')} · ${ownName ?? '—'}` : thirdParty ? `${prov!.name} · ${modelId || '未选模型'}` : `${modelLabel(modelId)} · ≤ $${budget}`}{fastOn && <FastBadge />}</Chip>
            {(view.efforts.length > 0 || view.effortOff) && (
              <EffortChip
                effort={effort} caps={caps} maxEffort={rc.max_effort} roleName={role?.name ?? ''} active={panel === 'effort'} onClick={() => toggle('effort')} loading={!caps}
                runtimeLevels={view.efforts} runtimeName={rtName} thinkingOff={knobOff}
              />
            )}
            {(rc.ultracode || ultraSeen) && view.workflows && <UltracodeChip on={ultraOn} onChange={(on) => { setUltra(on); if (on) setUltraSeen(true); }} why={ultraNo} loading={!caps} />}
            <span className="capsend">
              {/* a restriction the agent's gate cannot hold: the line under the bar says why (§2.3, §8.2) */}
              {/* the reason stands under the bar beside the agent's monogram; an agent the registry lacks has none, so here */}
              <span className="hint">{missing === null ? refused ? (rt ? null : <span id={refusedId} className="attn-text">{refused}</span>) : <><Kbd>Ctrl</Kbd><Kbd>Enter</Kbd></> : missing === 'agent' ? <span className="attn-text">{t('onboard.send_blocked')}</span> : missing === 'worktree' || missing === 'prompt' ? null : missing === itemBlocked || missing === '阶段不允许' ? <span className="attn-text">{missing}</span> : <button type="button" className="linkbtn" onClick={missing === '需要模型' ? () => setPanel('limits') : onSettings}>{missing}</button>}</span>
              <button type="button" className="send" disabled={!!missing || !!refused || busy} onClick={launch} aria-label="启动任务" aria-describedby={refused ? refusedId : undefined}>
                {busy ? <span className="spin" /> : <ArrowUp size={17} />}
              </button>
            </span>
          </div>
          {ultraOn && <UltracodeHint agents={rc.max_agents} />}
          {rt && !onboard && (
            <AgentLines
              glyph={rt.glyph} name={rtName} refused={refused} refusedId={refusedId} unasked={unasked} web={webShort} note={spendNote}
              dropped={switched && t('agent.switch.dropped', { runtime: rtName, controls: join(switched.map((k) => (t as (k: string) => string)(k))) })}
            />
          )}
          {/* what Secure ADE checks when the agent stops, by lane, and scaffold mode (step 6, §5.2 item 7) */}
          {!onboard && (evPreview || (!project && evAware)) && (
            <PreviewLineView
              preview={evPreview} project={!!project} scaffold={scaffold} onScaffold={setScaffold}
              onAddCheck={project ? () => onOpenProject(project.id, 'checks') : undefined}
            />
          )}
          {panel === 'effort' && (
            <div className="cappanel" ref={intoView}>
              <EffortRail
                // a level, or "default", turns the one knob's thinking on again (§8.2)
                value={effort} onChange={(e) => { setEffort(e); if (coupled) setThinking('adaptive'); }} caps={caps} maxEffort={rc.max_effort} roleName={role?.name ?? null} roleDefault={rc.default_effort}
                runs={effort && fit.why ? fit.runs : undefined} adjusted={!knobOff && effort && fit.why ? tx(effortFitTip(effort, { runs: fit.runs, why: fit.why }, role?.name ?? '', rtName)) : null}
                runtimeLevels={view.efforts} runtimeName={rtName}
                thinking={view.thinkingOff ? { value: thinking, onChange: setThinking } : null}
                coupled={coupled ? { off: knobOff, onOff: () => setThinking('off') } : null}
              />
            </div>
          )}
          {panel === 'project' && (
            <div className="cappanel" ref={intoView}>
              <div className="cp-label">项目 · 任务在项目文件夹里运行，带上这个项目的记忆和检查</div>
              <div className="projpick">
                {projects.map((p) => {
                  const m = memoryFor(memories, p.id);
                  return (
                    <button type="button" key={p.id} className={`pjp ${p.id === projectId ? 'on' : ''}`} onClick={() => { setProjectId(p.id); setFolder(''); setPanel(null); }}>
                      <ProjectGlyph project={p} size={24} />
                      <span className="pjp-text"><b>{p.name}</b><span className="mono">{p.root}</span></span>
                      <span className="pjp-meta">{m.notes.length} 条记忆 · {p.checks.length} 个检查</span>
                    </button>
                  );
                })}
                <button type="button" className="pjp new" onClick={pickFolder}>
                  <span className="pjp-plus"><FolderPlus size={14} /></span>
                  <span className="pjp-text"><b>选择其他文件夹…</b><span>会成为一个新项目</span></span>
                </button>
              </div>
            </div>
          )}
          {panel === 'net' && (
            <div className="cappanel" ref={intoView}>
              <div className="cp-label">网络白名单 · 只允许 HTTPS，解析到内网或本机的地址一律拒绝</div>
              <HostEditor hosts={hostList} onChange={setHosts} />
            </div>
          )}
          {panel === 'limits' && (
            <div className="cappanel" ref={intoView}>
              {ownLogin && rt ? (
                // on its own sign-in: the agent's own models, from its probe (§8.4), and no service of the app's
                <div className="own-models" data-runtime={rt.id}>
                  <div className="cp-label row rt-own-head">
                    <RuntimeGlyph glyph={rt.glyph} size={16} /><Plain text={rtName} /><span>· {t('agent.auth.own_login')}</span>
                    <span className="grow" /><button type="button" className="linkbtn" onClick={onAgents}><Settings2 size={12} />{t('agent.pop.manage')}</button>
                  </div>
                  {rt.models.length === 0
                    ? <div className="cp-empty">{named({ code: 'runtime.no_models', args: { runtime: rt.id } })}</div>
                    : rt.models.length <= OWN_MODELS_SEG
                      ? (
                        <div className="seg" role="group" aria-label={t('agent.auth.own_login')}>
                          {rt.models.map((m) => (
                            <button type="button" key={m.id} aria-pressed={m.id === ownModelId} className={m.id === ownModelId ? 'on' : ''} data-model={m.id} title={reveal(m.id)[0]} onClick={() => setOwnPick(m.id)}>{reveal(m.name ?? m.id)[0]}</button>
                          ))}
                        </div>
                      )
                      : (
                        <select className="pathin modelsel" aria-label={t('agent.auth.own_login')} value={ownModelId ?? ''} onChange={(e) => setOwnPick(e.target.value)}>
                          {rt.models.map((m) => <option key={m.id} value={m.id}>{reveal(m.name ?? m.id)[0]}</option>)}
                        </select>
                      )}
                </div>
              ) : (<>
              <div className="cp-label row">模型服务<span className="grow" /><button type="button" className="linkbtn" onClick={onSettings}><Settings2 size={12} />管理服务</button></div>
              <div className="provpick">
                {providers.map((p) => (
                  <button type="button" key={p.id} className={`pp ${p.id === prov?.id ? 'on' : ''} ${p.ready ? '' : 'off'}`} onClick={() => pickProvider(p.id)} title={p.ready ? hostOf(p.base_url) : '还没有配置 key'}>
                    <span className={`pdot ${p.ready ? 'ok' : 'attn'}`} />
                    {p.name}
                    {p.protocol === 'openai' && <ArrowLeftRight size={11} className="dim" aria-label="OpenAI 格式，网关翻译" />}
                    {p.local && <HardDrive size={11} className="dim" aria-label="本机" />}
                  </button>
                ))}
              </div>
              {/* step 6 (anti-laziness-spec §5.4): what this model did in this project on this agent, with the level a task would start
                  at, on the label's row (the panel keeps its height) */}
              <div className="cp-label row" style={{ marginTop: 12 }}>模型<span className="grow" />{projectId && rt && prov && modelId && <RelChipFor project={projectId} runtime={rt.id} provider={prov.id} model={modelId} inline />}</div>
              {prov?.id === 'anthropic' ? (
                // the built-in service's models are the core's model table (data, controls-spec §2.3): a model
                // added there is offered here; the window only knows short names for the ones it has
                <div className="seg">
                  {prov.models.map((id) => (
                    <button type="button" key={id} className={id === modelId ? 'on' : ''} onClick={() => setModel(id)} title={MODELS.find((m) => m.id === id)?.hint}>{modelLabel(id)}</button>
                  ))}
                </div>
              ) : prov && prov.models.length > 0 && prov.models.length <= 5 ? (
                <div className="seg">
                  {prov.models.map((m) => (
                    <button type="button" key={m} className={m === modelId ? 'on' : ''} onClick={() => setModel(m)}>{m}</button>
                  ))}
                </div>
              ) : prov && prov.models.length > 5 ? (
                <select className="pathin modelsel" value={modelId} onChange={(e) => setModel(e.target.value)}>
                  {prov.models.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              ) : (
                <div className="cp-empty">这个服务还没有模型。<button type="button" className="linkbtn" onClick={onSettings}>去设置里添加</button></div>
              )}
              </>)}
              {view.fast && <div className="cp-fast"><FastRow on={fastOn} onChange={setFast} factor={factor} why={fastNo} loading={!caps} /></div>}
              <div className="cp-row">
                {/* where the agent reports no dollars the limit cannot stand, and the box may be emptied; on a plan sign-in it does
                    not apply, and is greyed with the reason (§7.4) */}
                <label className={onPlan ? 'rt-limit-off' : undefined}>花费上限（美元）<NumField
                  rule={TASK_BUDGET} value={limit} optional={spend?.basis === 'tokens'} placeholder="—" disabled={onPlan} aria-describedby={onPlan ? planWhyId : undefined}
                  onChange={(v) => { setCapOff(v == null); if (v != null) setBudget(v); }}
                /></label>
                <label>最多步数<NumField rule={TASK_TURNS} value={turns} onChange={(v) => setTurns(v ?? turns)} /></label>
                <label className="wide">任务名（可选）<input value={name} onChange={(e) => setName(e.target.value)} placeholder="默认取描述的开头" /></label>
              </div>
              {onPlan && rt && <p id={planWhyId} className="rt-limit-why">{named({ code: 'runtime.limit_on_plan', args: { runtime: rt.id } })}</p>}
            </div>
          )}
          {panel === 'folder' && (
            <div className="cappanel" ref={intoView}>
              <div className="cp-label">项目文件夹路径</div>
              <input className="pathin" value={folder} onChange={(e) => { setFolder(e.target.value); setProjectId(null); }} placeholder="C:\code\my-project" spellCheck={false} />
            </div>
          )}
        </div>

        <div className="suggest">
          {TEMPLATES.map((t) => (
            <button type="button" key={t.label} className="pill" onClick={() => { setPrompt(t.prompt); const r = roles.find((x) => x.id === t.role); if (r) pickRole(r); setHosts(t.hosts); box.current?.focus(); }}>
              {t.icon}{t.label}
            </button>
          ))}
        </div>

        <div className="preview">
          <div className="pv-col">
            <div className="pv-title ok">启动后，{role?.name ?? 'agent'}能够</div>
            {readOnly
              ? <Cap icon={<FolderGit2 size={15} />}>读 <b>{where || '所选项目'}</b> 里的文件</Cap>
              : testish
                ? <Cap icon={<FlaskConical size={15} />}>只能修改测试文件（{role!.writable.slice(0, 3).join('、')} 等），实现代码对它只读</Cap>
                : <Cap icon={<FolderGit2 size={15} />}>
                    读写 <b>{where || '所选项目'}</b>，{edit === 'auto' && autoEdit ? '修改文件自动放行' : '每次修改都要你批准'}；.git、CI 配置等受保护路径{role?.protect.length ? '和测试文件' : ''}始终要审批
                  </Cap>}
            <Cap icon={<Globe size={15} />}>{hostList.length ? <>经代理访问 <b>{hostList.length}</b> 个域名（仅 HTTPS）</> : '除模型网关外不能联网'}{webOn ? '；网页工具每次都要你批准' : ''}</Cap>
            <Cap icon={<SquareTerminal size={15} />}>
              {shellDeny ? '只运行只读的 git 查看命令' : '运行命令：只读的 git 查看和测试命令自动放行，其余都要你批准'}
              {checks.length > 0 && <>；直接运行 <b>{checks.length}</b> 个检查（{checks.map((c) => c.id).join('、')}），结果由内核记录</>}
            </Cap>
            {project
              ? <Cap icon={<Brain size={15} />}>
                  带上 <b>{project.name}</b> 的 <b>{mem.notes.length}</b> 条记忆{mem.handoffs.length ? <>和最近 <b>{Math.min(2, mem.handoffs.length)}</b> 条交接记录</> : ''}
                  {remoteThirdParty && mem.privateCount > 0 ? <>，其中 {mem.privateCount} 条标了不发给第三方，会扣下</> : ''}
                  {role?.propose_memory ? '；可以提议新记忆，你确认后才生效' : ''}
                </Cap>
              : null}
            {item
              ? <Cap icon={<ChartGantt size={15} />}>
                  做工作项 <b>{shownName(item.title)}</b>（{shownName(itemAt!.p.name)}）{item.checks.length ? <>；<b>{item.checks.join('、')}</b> 在这个任务里通过、之后没再改文件，内核才把它标成完成</> : '；没有检查，完成要你手动标记'}
                </Cap>
              : role?.propose_plan && project
              ? <Cap icon={<ChartGantt size={15} />}>可以提议{plan ? '修订后的' : '一份'}计划：先进你的审阅，采纳后才生效</Cap>
              : null}
            {project
              ? null
              : folder && <Cap icon={<Brain size={15} />}>这是新项目，还没有记忆；任务结束后会留下交接记录</Cap>}
            {/* the limits, then what the spend limit is measured against in the agent's mode (§7.4, §10.1 item 11): the app's
                prices, the agent's own figures, nothing on a plan, and why there is none where the agent reports no dollars */}
            <Cap icon={<CircleDollarSign size={15} />}>
              {limit != null && spend?.basis !== 'plan' ? <>最多花 <b>${limit}</b>、走 <b>{turns}</b> 步</> : <>最多走 <b>{turns}</b> 步</>}，用 {ownLogin ? <b>{ownName ?? '—'}</b> : thirdParty ? <b>{modelId || '—'}</b> : modelLabel(modelId)}
              {spendWords && <span className="pv-spend rt-pv-spend" data-basis={spend?.basis}>{spendWords}</span>}
            </Cap>
            {/* effort, and the two modes when they are on (controls-spec §8.2 item 5); the spend line stays the one above */}
            <PreviewCapLines lines={previewLines({ mode: 'usd', budget, maxTokens: null, turns, effort, role: rc, caps: runCaps, ultracode: ultraOn, fast: fastOn, factor, thinkingOff: knobOff }).can.filter((l) => l.id !== 'spend')} />
            {/* on its own sign-in the agent talks to its vendor itself (§7.2); WR6 says the rest of what that changes */}
            {ownLogin ? <Cap icon={<KeyRound size={15} />}>{t('task.own_login')}</Cap> : prov && (prov.local
              ? <Cap icon={<HardDrive size={15} />}>对话和代码发给本机的 <b>{prov.name}</b>（{hostOf(prov.base_url)}），不出这台电脑</Cap>
              : <Cap icon={<Send size={15} />}>把对话和读到的代码发给 <b>{prov.name}</b>（{hostOf(prov.base_url)}）{prov.protocol === 'openai' ? '，由本机网关翻译成 OpenAI 格式' : ''}</Cap>)}
          </div>
          <div className="pv-col">
            <div className="pv-title block">而且不能</div>
            {/* the app's key, in gateway mode only: on its own sign-in the agent holds its own (§7.2) */}
            {!ownLogin && <Cap icon={<KeyRound size={15} />} tone="block">拿到你的 API key：它只有一次性令牌，任务结束即作废</Cap>}
            <Cap icon={<FolderLock size={15} />} tone="block">读写项目文件夹之外的文件</Cap>
            {readOnly && <Cap icon={<Pencil size={15} />} tone="block">修改任何文件{phaseEdit === 'none' && role?.edit !== 'none' ? `（「${shownName(phase!.name)}」阶段只读）` : ''}</Cap>}
            {phaseEdit === 'ask' && role?.edit === 'auto' && <Cap icon={<Pencil size={15} />} tone="block">不经你批准就改文件（「{shownName(phase!.name)}」阶段每次修改都要审批）</Cap>}
            {phaseNoWeb && role?.web && <Cap icon={<Globe size={15} />} tone="block">用网页工具（「{shownName(phase!.name)}」阶段不允许）</Cap>}
            {shellDeny && <Cap icon={<SquareTerminal size={15} />} tone="block">运行任意命令（shell 一样能写文件）{checks.length ? '，只能用项目的检查' : ''}</Cap>}
            <Cap icon={<ListChecks size={15} />} tone="block">让没被你确认的记忆生效：它的提议先进你的收件箱</Cap>
            {/* what of the user's and the repository's agent configuration stays out, as the agent's entry says (D23,
                runtime-spec §10.1 item 11): its parts by name, joined in the language shown */}
            {iso && iso.skips.length > 0 && <Cap icon={<Ban size={15} />} tone="block">{t('agents.isolation.none', { parts: join(iso.skips.map(labelText)) })}</Cap>}
            {!webOn && <Cap icon={<Globe size={15} />} tone="block">抓取或搜索网页（提示词注入的主要来源）</Cap>}
          </div>
        </div>
        </>)}
        {status?.sandbox === 'none' && (
          <div className="m1note"><ShieldAlert size={14} />M1 尚未接入系统沙箱：上面的限制由策略引擎和网关执行，不遵守代理设置的程序可能绕过网络白名单。</div>
        )}

        {recent.length > 0 && (
          <div className="recent">
            <div className="sgroup">最近任务</div>
            <div className="recent-grid">
              {recent.slice(0, 4).map((t) => {
                const r = roles.find((x) => x.id === t.role);
                return (
                  <button type="button" key={t.id} className="rcard" onClick={() => onSelect(t.id)}>
                    <div className="rc-top"><Orb state={isBusy(t) ? 'running' : t.state === 'failed' ? 'fail' : 'idle'} size={7} /><span>{taskWord(t)}</span><span className="grow" />{ago(t.createdAt)}</div>
                    <div className="rc-name">{shownName(t.name)}</div>
                    <div className="rc-sub">{r && <RoleIcon role={r} size={10} />}{r ? `${r.name} · ` : ''}{projects.find((p) => p.id === t.project)?.name ?? folderName(t.worktree)}</div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** The lines under the composer's bar about its agent, by its monogram and name (runtime-spec §8.2, §2.3): what a switch
 *  of agent took off the bar (`dropped`, said for a few seconds); why the task cannot start on it (`refused`, the core's
 *  reason, which the send button is described by); calls it runs without asking and web it may use though web is off, as
 *  badges with their sentences; a note that changes nothing but must be read before the start (`note`: on a plan sign-in
 *  the spend limit is not enforced in dollars, §7.4). Nothing where there is nothing to say: an agent that decides every
 *  call first adds no line. */
export function AgentLines({ glyph, name, dropped, refused, refusedId, unasked, web, note = null }: {
  glyph: Glyph; name: string; dropped: string | null; refused: string | null; refusedId: string; unasked: boolean; web: boolean; note?: string | null;
}) {
  return (
    <>
      {dropped && (
        <div className="rt-line ultra-hint agent-switch" role="status">
          <RuntimeGlyph glyph={glyph} size={16} />
          <span>{dropped}</span>
        </div>
      )}
      {(refused || unasked || web || note) && (
        <div className="rt-line rt-line-wrap ultra-hint agent-cov">
          <RuntimeGlyph glyph={glyph} size={16} />
          {/* the badges' subject; a refusal or a note names the agent itself, so it is not said twice */}
          {(unasked || web) && <Plain text={name} />}
          <CoverageBadges unasked={unasked} web={web} />
          {refused && <span id={refusedId} className="attn-text">{refused}</span>}
          {note && !refused && <span className="agent-note rt-line-note" role="note">{note}</span>}
        </div>
      )}
    </>
  );
}

/** The picker's popover (runtime-spec §8.2, §8.8): how much room it wants under its chip before it opens upward instead,
 *  the gap to the chip and the margin it keeps from the edge of what scrolls (px), and its width at most. */
export const PICKER_BOX = { want: 340, gap: 8, margin: 12, width: 440 };
/** The widest the chip draws an agent's name (px): an entry's own words are data, clipped there, whole in its tooltip. */
export const PICKER_CHIP_NAME_MAX = 180;

/** A pick runs in a view transition where the WebView has one (runtime-spec §8.8: the option bar morphs, chips the new
 *  agent lacks fade, the note slides in), and plainly under reduced motion. */
function morph(apply: () => void) {
  const d = document as Document & { startViewTransition?: (update: () => void) => unknown };
  if (!d.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) apply();
  else d.startViewTransition(() => flushSync(apply));
}

/** The composer's agent (runtime-spec §8.2, §8.8): the option bar's first chip, with the agent's monogram, name and a
 *  status dot, and a tooltip saying where the choice came from (`agent.source.*`). It opens the picker, a glass popover with
 *  command-palette manners: the agents that are ready first, then those that need something, then those not installed
 *  (with 「安装」), each group in registry order; per row the monogram, name and version, the auth mode (a two-way switch
 *  where the entry offers both), a badge only where it runs some calls without asking, and why it is not ready. Type to
 *  filter, ↑ ↓ move, ← → switch the row's auth mode, Enter chooses (or installs), Esc closes and gives the focus back to
 *  the chip; the last row opens the Agents page. */
export function AgentPicker({ runtimes, res, roleName, onPick, onInstall, onAgents, initialOpen = false, initialFilter = '' }: {
  runtimes: readonly RuntimeStatus[]; res: Resolution; roleName: string;
  onPick: (c: RuntimeChoice) => void; onInstall: (id: string) => void; onAgents: () => void;
  /** The gallery draws the popover open, and filtered (?gallery=runtimes&area=picker). */
  initialOpen?: boolean; initialFilter?: string;
}) {
  const { t, tx, msg, keys, locale } = useI18n();
  const [open, setOpen] = useState(initialOpen);
  const [filter, setFilter] = useState(initialFilter);
  const [active, setActive] = useState(0);
  // the auth mode switched on a row while the popover is open, by runtime
  const [modes, setModes] = useState<Record<string, string>>({});
  const [place, setPlace] = useState<{ up: boolean; room: number } | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const opened = useRef(initialOpen);
  const uid = useId();
  const text = (l: Label) => ('k' in l ? (t as (k: string) => string)(l.k) : reveal(l.data)[0]);
  const nameOf = (s: RuntimeStatus) => text(nameLabel(s, locale));
  const groups = pickerRows(runtimes, (s) => pickerMatch(filter, nameOf(s), s.id));
  const rows = groups.flatMap((g) => g.rows);
  // the last option opens the Agents page
  const manage = rows.length;
  const optId = (i: number) => `${uid}-o${i}`;
  const modeOf = (r: PickerRow) => modes[r.s.id] ?? (r.s.id === res.id && res.auth ? res.auth : authOf(r.s, null));
  const current = res.s ? nameOf(res.s) : res.id ?? '';

  const close = (refocus: boolean) => { setOpen(false); setFilter(''); setModes({}); if (refocus) chip.current?.focus({ preventScroll: true }); };
  const openWith = (f: string) => { setFilter(f); setOpen(true); };
  /** A row chosen: an agent with the auth mode shown on its row, an install for one not installed, the Agents page. */
  const choose = (i: number, mode?: string) => {
    if (i === manage) { close(false); onAgents(); return; }
    const r = rows[i];
    close(true);
    if (r.group === 'missing') onInstall(r.s.id);
    else onPick({ id: r.s.id, auth: mode ?? modes[r.s.id] ?? (r.s.id === res.id ? res.auth : null) });
  };
  const flip = (r: PickerRow, d: number) => {
    const i = r.modes.indexOf(modeOf(r));
    setModes((m) => ({ ...m, [r.s.id]: r.modes[(i + d + r.modes.length) % r.modes.length] }));
  };

  // opened: the keys start in the filter, on the agent in use; it opens upward where the room under the chip is short
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const r = chip.current!.getBoundingClientRect();
      // what scrolls it, else the frame a gallery draws it in, else the window
      const host = chip.current!.closest('.home, [data-float-bounds]')?.getBoundingClientRect();
      const below = (host?.bottom ?? window.innerHeight) - r.bottom - PICKER_BOX.margin, above = r.top - (host?.top ?? 0) - PICKER_BOX.margin;
      const up = below < PICKER_BOX.want && above > below;
      setPlace({ up, room: (up ? above : below) - PICKER_BOX.gap });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open]);
  useEffect(() => {
    if (!open) { opened.current = false; return; }
    setActive(Math.max(0, rows.findIndex((r) => r.s.id === res.id)));
    if (!opened.current) input.current?.focus({ preventScroll: true });
    opened.current = true;
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) close(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // the row the keys are on stays in sight inside the list, which scrolls; the page itself does not move
  useEffect(() => {
    const box = list.current, el = document.getElementById(optId(active));
    if (!open || !box || !el || !box.contains(el)) return;
    const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
    if (r.top < b.top) box.scrollTop -= b.top - r.top;
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
  }, [open, active, place]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (composing(e)) return;
    const n = rows.length + 1, row = rows[active];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : n - 1)) % n); }
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && row && row.group !== 'missing' && row.modes.length > 1) { e.preventDefault(); flip(row, e.key === 'ArrowRight' ? 1 : -1); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(active); }
    // Esc closes the picker, never more (step 5: Esc closes the innermost layer)
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    // Tab leaves it, from its chip (the filter goes with the popover, so the browser would have nowhere to go on from)
    else if (e.key === 'Tab') { e.preventDefault(); close(true); }
  };
  const onChipKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (open) return;
    // ↓ opens it; a letter opens it filtering by that letter (type-ahead)
    if (e.key === 'ArrowDown') { e.preventDefault(); openWith(''); }
    else if ([...e.key].length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); openWith(e.key); }
  };

  const tip = t('agent.chip.tip', { name: current, source: tx(choiceSourceTxt(res.source, roleName)) });
  return (
    <span ref={wrap} className="agent-pick rt-pick">
      <Tip lines={open ? [] : [tip]} side="down">
        {(d) => (
          <button
            ref={chip} type="button" className={`capchip agentchip ${open ? 'active' : ''}`} data-runtime={res.id ?? undefined}
            aria-haspopup="dialog" aria-expanded={open} aria-describedby={d} onClick={() => (open ? close(true) : openWith(''))} onKeyDown={onChipKey}
          >
            {res.s ? <RuntimeGlyph glyph={res.s.glyph} size={16} /> : <Bot size={14} aria-hidden="true" />}
            <span className="sr-only">{t('agent.chip.label')}</span>
            <span className="rt-chip-name" style={{ '--chip-name-max': `${PICKER_CHIP_NAME_MAX}px` } as CSSProperties}>{current}</span>
            <i className={`pdot ${res.refused ? 'attn' : 'ok'}`} aria-hidden="true" />
          </button>
        )}
      </Tip>
      {open && (
        <div
          className={`rolemenu glass agent-pop rt-pop ${place?.up ? 'up' : ''}`} role="dialog" aria-label={t('agent.pop.title')}
          // the room it has is measured; its width and the gap to the chip are the exported constants
          style={{ '--pop-w': `${PICKER_BOX.width}px`, '--pop-gap': `${PICKER_BOX.gap}px`, ...(place ? { maxHeight: place.room } : {}) } as CSSProperties}
        >
          <input
            ref={input} className="pf-in agent-filter" role="combobox" aria-expanded aria-controls={`${uid}-list`} aria-autocomplete="list"
            aria-activedescendant={optId(active)} aria-label={t('agent.pop.filter')} placeholder={t('agent.pop.filter')} spellCheck={false}
            value={filter} onChange={(e) => { setFilter(e.target.value); setActive(0); }} onKeyDown={onKeys}
          />
          <div ref={list} id={`${uid}-list`} role="listbox" aria-label={t('agent.pop.title')} className="rt-pop-list">
            {groups.map((g) => {
              const label = `${uid}-${g.group}`;
              return (
                <div key={g.group} role="group" aria-labelledby={label} className="rt-pop-group">
                  <div id={label} className="rm-label">{t(PICKER_GROUPS.find((x) => x.id === g.group)!.key)}</div>
                  {g.rows.map((r) => {
                    const i = rows.indexOf(r);
                    return (
                      <PickerOption
                        key={r.s.id} r={r} id={optId(i)} active={i === active} current={r.s.id === res.id} mode={modeOf(r)} name={nameOf(r.s)}
                        why={r.group === 'attention' && r.reason ? msg(withRuntimeName(r.reason, text(productLabel(r.s, locale)))) : null}
                        onHover={() => setActive(i)} onChoose={(mode) => choose(i, mode)}
                      />
                    );
                  })}
                </div>
              );
            })}
          </div>
          <div
            id={optId(manage)} role="option" aria-selected={active === manage} className={`rm-item agent-manage rt-manage ${active === manage ? 'active' : ''}`} data-act="manage"
            onPointerMove={() => setActive(manage)} onClick={() => choose(manage)}
          >
            <Settings2 size={14} aria-hidden="true" />
            <span className="rm-text"><b>{t('agent.pop.manage')}</b></span>
            {/* the palette's keys, as caps beside the last row (decorative: each key is said where it acts) */}
            <span aria-hidden="true" className="rt-keys"><Kbd>↑</Kbd><Kbd>↓</Kbd><Kbd>{keys(['enter'])}</Kbd><Kbd>{keys(['esc'])}</Kbd></span>
          </div>
        </div>
      )}
    </span>
  );
}

/** One agent in the picker (§8.2). The two-way auth switch and 「安装」 are for the mouse; the keys reach both from the
 *  filter (← →, Enter). The pill says a status the group's heading does not (what needs a fix); a version newer than the
 *  tested ones is the Agents page's to say (D30, `quietPill`). */
function PickerOption({ r, id, active, current, mode, name, why, onHover, onChoose }: {
  r: PickerRow; id: string; active: boolean; current: boolean; mode: string; name: string; why: string | null; onHover: () => void; onChoose: (mode?: string) => void;
}) {
  const { t } = useI18n();
  const text = (l: Label) => ('k' in l ? (t as (k: string) => string)(l.k) : reveal(l.data)[0]);
  const pill = quietPill(r.s);
  const missing = r.group === 'missing';
  return (
    <div
      id={id} role="option" aria-selected={active} aria-current={current || undefined} data-runtime={r.s.id} className={`rm-item agent-opt rt-opt ${current ? 'on' : ''} ${active ? 'active' : ''}`}
      style={{ '--eh': r.s.glyph.hue } as CSSProperties} onPointerMove={onHover} onClick={() => onChoose()}
    >
      <RuntimeGlyph glyph={r.s.glyph} size={26} />
      <span className="rt-opt-body">
        <span className="rt-opt-head">
          <b className="rt-opt-name">{name}</b>
          {r.version && <span className="mono rt-opt-version">{r.version}</span>}
          {!missing && pill !== 'ready' && <PillTag pill={pill} />}
          {r.unasked && <Badge tone="attn">{t('coverage.partial')}</Badge>}
        </span>
        {why ? <span className="agent-why rt-opt-why">{why}</span>
          : !missing && r.modes.length > 1 ? (
            <span className="seg sm agent-auth rt-opt-auth">
              {r.modes.map((m) => (
                <button type="button" key={m} tabIndex={-1} className={m === mode ? 'on' : ''} aria-pressed={m === mode} data-mode={m} onClick={(e) => { e.stopPropagation(); onChoose(m); }}>{text(authLabel(m))}</button>
              ))}
            </span>
          ) : !missing && <span className="rt-opt-sub">{text(authLabel(r.modes[0]))}</span>}
      </span>
      {missing && r.s.installable && (
        <button type="button" tabIndex={-1} className="btn sm rt-opt-install" data-act="install" onClick={(e) => { e.stopPropagation(); onChoose(); }}>
          <Download size={12} aria-hidden="true" />{t('agent.pop.install')}
        </button>
      )}
      {current && <Check size={14} className="rm-check rt-opt-current" aria-hidden="true" />}
    </div>
  );
}

/** What a switch of the composer's agent took off the bar (runtime-spec §8.2 "Switching"): the names of the controls on
 *  it for the agent before and not for the new one (`switchDropped`, with what else puts each there, `ctx`), for
 *  `SWITCH_NOTE_MS` after the switch; null otherwise. The choices made for them are kept, and come back where an agent
 *  has the control. The agent's first arrival is no switch. */
function useSwitchNote(id: string | null, view: CapsView, ctx: ComposerContext): UiKey[] | null {
  // the agent and its controls as the last render had them
  const last = useRef<{ id: string | null; view: CapsView }>({ id, view });
  const [note, setNote] = useState<{ keys: UiKey[]; at: number } | null>(null);
  useEffect(() => {
    const before = last.current;
    last.current = { id, view };
    if (!id || !before.id || before.id === id) return;
    const keys = switchDropped(before.view, view, ctx);
    setNote(keys.length ? { keys, at: Date.now() } : null);
  });
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(null), SWITCH_NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [note]);
  return note?.keys ?? null;
}

/** Runs that wait on you, one card each with the core's facts (never the agents' words); a
 *  best-of-2 group is one card with a line per lane, and opens their comparison. */
function DecideStrip({ items, projects, providers, onOpen, onOpenGroup }: {
  items: RunItem[]; projects: Project[]; providers: ProviderInfo[]; onOpen: (id: string) => void; onOpenGroup: (id: string) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(3);
  const [all, setAll] = useState(false);
  const any = items.length > 0;
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const read = () => setColumns(stripColumns(el.clientWidth));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [any]);
  if (!any) return null;
  const nameOf = (id: string) => providerName(providers, id);
  // One row, so the composer stays in the window however many runs wait; the rest opens in place.
  const cells = all ? { shown: items.length, more: 0 } : stripCells(items.length, columns);
  return (
    <section className="dstrip" aria-label="等你决定">
      <div className="ds-head">
        <Orb state="attn" size={7} /><b>等你决定</b><span className="count attn">{items.length}</span>
        <span className="grow" />
        <span className="ds-hint">流水线跑完了，或者停下来要你拿主意</span>
      </div>
      <div className="ds-grid" ref={grid} style={{ '--card-min': `${STRIP_CARD_MIN}px`, '--card-gap': `${STRIP_GAP}px` } as CSSProperties}>
        {items.slice(0, cells.shown).map((x) => {
          if (x.t === 'group') {
            const gp = groupPhase(x.lanes);
            const first = x.lanes[0];
            const pj = projects.find((p) => p.id === first.project);
            return (
              <button type="button" key={x.id} data-rv="compare" className="dcard b2" onClick={() => onOpenGroup(x.id)}>
                <div className="dc-top">
                  <Split size={12} /><span className="dc-state">{gp.label}</span>
                  <span className="grow" />{ago(Math.max(...x.lanes.map((r) => r.updated_ms)))}
                </div>
                <div className="dc-name">{shownName(first.name)}</div>
                {x.lanes.map((r) => (
                  <div key={r.id} className="dc-fact dc-lane">
                    <b className={`lbadge xs lane-${laneName(r.lane).toLowerCase()}`}>{laneName(r.lane)}</b>
                    {r.grade && <span className={`dc-grade g-${gradeWords(r).tone}`}>{gradeWords(r).chip}</span>}
                    {/* Each fact whole on its line, as on a single run's card (AU-9); what does not fit is cut or counted (W6). */}
                    {r.grade ? <FactLine facts={factItems(r, nameOf)} className="dc-lf" /> : <span className="dc-lf">{runPhase(r).label}</span>}
                  </div>
                ))}
                {pj && <div className="dc-sub"><ProjectGlyph project={pj} size={14} />{pj.name}</div>}
              </button>
            );
          }
          const r = x.run;
          const ph = runPhase(r);
          const pj = projects.find((p) => p.id === r.project);
          return (
            <button type="button" key={r.id} className={`dcard g-${r.grade ?? 'none'}`} onClick={() => onOpen(r.id)}>
              <div className="dc-top">
                <Workflow size={12} /><span className="dc-state">{ph.label}</span>
                {r.grade && <span className={`dc-grade g-${gradeWords(r).tone}`}>{gradeWords(r).chip}</span>}
                <span className="grow" />{ago(r.updated_ms)}
              </div>
              <div className="dc-name">{shownName(r.name)}</div>
              {/* Each fact stays whole on its line, no separator left at a line's end (AU-9); a fact too long keeps its mark, and what does not fit is counted (W6). */}
              <FactLine facts={factItems(r, nameOf)} className="dc-facts" />
              {pj && <div className="dc-sub"><ProjectGlyph project={pj} size={14} />{pj.name}</div>}
            </button>
          );
        })}
        {cells.more > 0 && (
          <button type="button" className="dcard more" aria-expanded={false} onClick={() => setAll(true)}>
            <b>+{cells.more}</b><span>还有 {cells.more} 个在等你</span>
          </button>
        )}
        {all && stripCells(items.length, columns).more > 0 && (
          <button type="button" className="dcard more" aria-expanded onClick={() => setAll(false)}><span>收起</span></button>
        )}
      </div>
    </section>
  );
}

function Cap({ icon, children, tone = 'ok' }: { icon: ReactNode; children: ReactNode; tone?: 'ok' | 'block' }) {
  return (
    <div className={`cap ${tone}`}>
      <span className="cap-ic">{icon}</span>
      <span>{children}</span>
    </div>
  );
}
