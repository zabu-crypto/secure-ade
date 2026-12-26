import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { api, onAdeEvent, type Project, type ProviderInfo, type Role, type Run, type Status, type TaskInfo } from './api';
import { boxesMeet, INSPECTOR_DOCK_AT, inspectorDock, NOTE_TITLE_GAP, pinMatters, readPinned, TOAST_MS, writePinned, type PinStore, type ViewKind } from './layout';
import { chosenLane, groupLanes, isWaiting, isWorking, openCap, runItems, shownName, type RunItem } from './runinfo';
import { initialState, isBusy, isLive, pendingMemories, pendingPlans, reducer, stageRun, waitsOn, workText, type Nav } from './state';
import { RoleNames, useI18n } from './i18n/react';
import { AgentsPage, AgentStatusItem, chooseProgram, ConsoleSheet, type SheetReq } from './views/Agents';
import { ComparePane } from './views/Compare';
import { ModelPopoverLine, useCallName } from './views/Controls';
import { OpenReliability, RelChip, type RelTarget } from './views/EvidenceRules';
import { PrivacyToggle, Sidebar, Titlebar, type Guard } from './views/Chrome';
import { Home } from './views/Home';
import { Inspector } from './views/Inspector';
import { Palette, SettingsModal, UnloadedRunsModal } from './views/Overlays';
import { ProjectPane } from './views/Project';
import { RunPane } from './views/Run';
import { TaskPane } from './views/Task';
import { Empty, Orb } from './ui';
import { Hand, Workflow, X } from 'lucide-react';

/** localStorage, or nothing where the webview refuses it: the 固定 choice then lasts for this run only. */
function pinStore(): PinStore | null {
  try { return window.localStorage; } catch { return null; }
}

/** Where a page's title is drawn: the box of its text, not of its element, which can be wider (the
 *  project page's name is an input as wide as the page, AW4-6). An input's text is measured in its own
 *  font, from where its padding ends; a heading's by a range over its text, within its box. */
function titleTextBox(el: HTMLElement): DOMRect {
  const box = el.getBoundingClientRect();
  if (el instanceof HTMLInputElement) {
    const cs = getComputedStyle(el);
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.font = cs.font;
    const left = box.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
    return new DOMRect(left, box.top, Math.min(ctx.measureText(el.value).width, box.right - left), box.height);
  }
  const range = document.createRange();
  range.selectNodeContents(el);
  const text = range.getBoundingClientRect();
  return new DOMRect(text.left, box.top, Math.max(0, Math.min(text.right, box.right) - text.left), box.height);
}

/** The Agents page (runtime-spec §8.6) docks the inspector from the width a project page does: its
 *  list and detail take about the room of a project's board (layout.ts INSPECTOR_DOCK_AT). */
export const AGENTS_DOCK_AS: ViewKind = 'project';

export default function App() {
  const { t, err } = useI18n();
  const callName = useCallName();
  const [s, dispatch] = useReducer(reducer, initialState);
  // The console sheet of an agent runtime (install, update, sign-in, setup), over everything (§8.6).
  const [sheet, setSheet] = useState<SheetReq | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [privacy, setPrivacyState] = useState(true);
  const [nav, setNav] = useState<Nav>({ t: 'home' });
  // the settings dialog: closed, on a tab, or at a model's reliability fold (docs/anti-laziness-spec.md §5.4)
  const [settings, setSettings] = useState<false | 'general' | 'roles' | 'rules' | { rel: RelTarget }>(false);
  const openReliability = useCallback((rel: RelTarget) => setSettings({ rel }), []);
  const [palette, setPalette] = useState(false);
  const [unloaded, setUnloaded] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // AU-2: a tool approval that arrives while the inspector is tucked away is said where the user
  // looks, with a way to it and a refusal (allowing needs the whole call, which the card shows).
  const [askToast, setAskToast] = useState<string | null>(null);
  const seenAsks = useRef(new Set<string>());
  // 查看并决定: the approval the note named, for the inspector to open on (W2).
  const [inspAsk, setInspAsk] = useState<{ id: string; n: number } | undefined>();
  const askNote = useRef<HTMLDivElement>(null);
  // The inspector: docked beside the content, or tucked into a badge button on the pipeline views of
  // a narrow window (layout.ts). The width is read again only when the window crosses that line.
  const [winWidth, setWinWidth] = useState(() => window.innerWidth);
  const [pinned, setPinnedState] = useState(() => readPinned(pinStore()));
  const [inspOpen, setInspOpen] = useState(false);
  const [inspFocus, setInspFocus] = useState(0);
  const inspBtn = useRef<HTMLButtonElement>(null);

  // Stage tasks are started by the core, not by create_task: their name, project and manifest
  // come from list_tasks the first time a run names one. The run record names the task before
  // the core has made it, so a miss is remembered and asked again when that task first speaks.
  const stageTasks = useRef(new Set<string>());
  const missing = useRef(new Set<string>());
  const fetchStageTask = useCallback((id: string) => {
    api.listTasks()
      .then((ts) => { const t = ts.find((x) => x.id === id); if (t) dispatch({ type: 'task', info: t }); else missing.current.add(id); })
      .catch(() => missing.current.add(id));
  }, []);
  const learnStageTask = useCallback((r: Run) => {
    const id = r.state.kind === 'stage' ? r.state.task : null;
    if (!id || stageTasks.current.has(id)) return;
    stageTasks.current.add(id);
    fetchStageTask(id);
  }, [fetchStageTask]);

  const refresh = useCallback(() => { api.status().then(setStatus).catch((e) => setToast(String(e))); }, []);
  const refreshProviders = useCallback(() => { api.listProviders().then(setProviders).catch((e) => setToast(String(e))); refresh(); }, [refresh]);
  const refreshProjects = useCallback(() => { api.listProjects().then(setProjects).catch((e) => setToast(String(e))); }, []);
  const refreshRoles = useCallback(() => { api.listRoles().then(setRoles).catch((e) => setToast(String(e))); }, []);
  const onError = useCallback((m: string) => setToast(m), []);

  useEffect(() => {
    refresh();
    api.listProviders().then(setProviders).catch(() => {});
    api.listProjects().then(setProjects).catch(() => {});
    api.listRoles().then(setRoles).catch(() => {});
    api.listMemories().then((list) => dispatch({ type: 'memories', list })).catch(() => {});
    api.listPlans().then((list) => dispatch({ type: 'plans', list })).catch(() => {});
    api.privacy().then(setPrivacyState).catch(() => {});
    api.listTasks().then((ts) => ts.forEach((info) => { if (info.stage) stageTasks.current.add(info.id); dispatch({ type: 'task', info }); })).catch(() => {});
    api.listRuns().then((list) => dispatch({ type: 'runs', list })).catch(() => {});
    // the agent runtimes detection found at start (no probe runs here, D25) and entries that did not load
    api.listRuntimes().then((list) => dispatch({ type: 'runtimes', list })).catch(() => {});
    api.listRuntimeProblems().then((list) => dispatch({ type: 'problems', list })).catch(() => {});
    const un = onAdeEvent((e) => {
      dispatch({ type: 'event', e });
      if (e.kind === 'run') learnStageTask(e.run);
      if ((e.kind === 'agent' || e.kind === 'task_state') && missing.current.delete(e.task_id)) fetchStageTask(e.task_id);
      if (e.kind === 'permission_resolved' || e.kind === 'task_state' || (e.kind === 'agent' && e.event.kind === 'result')) refresh();
    });
    return () => { un.then((f) => f()); };
  }, [refresh, learnStageTask, fetchStageTask]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    // the width is read again whenever the window crosses one of the dock widths
    const mqs = [...new Set(Object.values(INSPECTOR_DOCK_AT))].filter((w) => w > 0).map((w) => window.matchMedia(`(min-width: ${w}px)`));
    const f = () => setWinWidth(window.innerWidth);
    for (const mq of mqs) mq.addEventListener('change', f);
    return () => { for (const mq of mqs) mq.removeEventListener('change', f); };
  }, []);
  const viewKind: ViewKind = nav.t === 'agents' ? AGENTS_DOCK_AS : nav.t;
  const collapsed = inspectorDock({ width: winWidth, view: viewKind, pinned }) === 'collapsed';
  useEffect(() => {
    const fresh = s.approvals.filter((a) => !seenAsks.current.has(a.request_id));
    for (const a of fresh) seenAsks.current.add(a.request_id);
    // The note keeps the approval it first showed until that one is answered or opened (W3): one that
    // arrives meanwhile is counted on it, never swapped in under the pointer.
    const waits = (id: string | null) => !!id && s.approvals.some((a) => a.request_id === id);
    if (fresh.length && collapsed && !inspOpenNow.current) setAskToast((shown) => (waits(shown) ? shown : fresh[0].request_id));
  }, [s.approvals]); // eslint-disable-line react-hooks/exhaustive-deps
  const asked = askToast ? s.approvals.find((a) => a.request_id === askToast) : undefined;
  // It goes once that approval is answered, or once the inspector shows the approvals.
  useEffect(() => { if (askToast && (!asked || inspOpen || !collapsed)) setAskToast(null); }, [askToast, asked, inspOpen, collapsed]);
  // The note leaves the page's title clear (V-1): hung under the pill, and moved down past the title
  // where the two would meet: where the title's text is drawn, not its element's box (AW4-6).
  useLayoutEffect(() => {
    const el = askNote.current;
    if (!el) return;
    const place = () => {
      el.style.removeProperty('--note-drop');
      const title = document.querySelector<HTMLElement>('[data-page-title]');
      if (!title) return;
      const a = el.getBoundingClientRect();
      const t = titleTextBox(title);
      if (boxesMeet(a, t)) el.style.setProperty('--note-drop', `${Math.ceil(t.bottom - a.top + NOTE_TITLE_GAP)}px`);
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [asked?.request_id, nav]);
  const canPin = pinMatters({ width: winWidth, view: viewKind });
  useEffect(() => { if (!collapsed) setInspOpen(false); }, [collapsed]);
  // Unpinned, the inspector tucks into the title bar's button: the focus goes there, not to the page (AU-8).
  const setPinned = useCallback((on: boolean) => { writePinned(pinStore(), on); setPinnedState(on); if (!on) requestAnimationFrame(() => inspBtn.current?.focus()); }, []);
  /** Closes the overlay. Closed by Esc, its own button or the shortcut, focus goes back to the badge button. */
  const closeInspector = useCallback((refocus = true) => { setInspOpen(false); if (refocus) inspBtn.current?.focus(); }, []);
  const inspOpenNow = useRef(false);
  inspOpenNow.current = inspOpen;
  // The badge button and Ctrl+I: the overlay when the inspector is tucked away; when it is docked, focus moves into it.
  const toggleInspector = useCallback(() => {
    if (collapsed && inspOpenNow.current) { closeInspector(); return; }
    if (collapsed) setInspOpen(true);
    setInspFocus((n) => n + 1);
  }, [collapsed, closeInspector]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      // A modal dialog owns the keyboard: no shortcut changes or focuses what is behind it (AU-1).
      // Ctrl+K still closes the palette it opened; Ctrl+I still closes the inspector's own overlay.
      const modal = [...document.querySelectorAll('[aria-modal="true"]')].find((d) => !d.classList.contains('inspector'));
      if (modal && !(key === 'k' && modal.classList.contains('palette'))) return;
      if (key === 'k') { e.preventDefault(); setPalette((v) => !v); }
      else if (key === 'n') { e.preventDefault(); setNav({ t: 'home' }); }
      else if (key === ',') { e.preventDefault(); setSettings('general'); }
      // Not with Shift (the developer tools) or Alt (AltGr types a character on some layouts).
      else if (key === 'i' && !e.shiftKey && !e.altKey) { e.preventDefault(); toggleInspector(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [toggleInspector]);

  const setPrivacy = useCallback((on: boolean) => { api.setPrivacy(on).then(setPrivacyState).catch((e) => setToast(String(e))); }, []);

  const tasks = useMemo(
    () => s.order.map((id) => s.tasks[id]).filter(Boolean).sort((x, y) => Number(isLive(y.state)) - Number(isLive(x.state)) || y.createdAt - x.createdAt),
    [s],
  );
  const memories = useMemo(() => Object.values(s.memories), [s.memories]);
  const proposals = useMemo(() => pendingMemories(s), [s]);
  const planProposals = useMemo(() => pendingPlans(s), [s]);
  const task = nav.t === 'task' ? s.tasks[nav.id] : undefined;
  const project = nav.t === 'project' ? projects.find((p) => p.id === nav.id) : undefined;
  const run = nav.t === 'run' ? s.runs[nav.id] : undefined;
  const runs = useMemo(() => Object.values(s.runs).sort((a, b) => b.created_ms - a.created_ms), [s.runs]);
  // What waits on you: a run, or a best-of-2 group (once) while one of its lanes waits and none was taken.
  const waiting = useMemo(() => {
    const at = (x: RunItem) => (x.t === 'run' ? x.run.updated_ms : Math.max(...x.lanes.map((r) => r.updated_ms)));
    return runItems(runs).filter((x) => (x.t === 'run' ? isWaiting(x.run) : x.lanes.some(isWaiting) && !chosenLane(x.lanes))).sort((a, b) => at(b) - at(a));
  }, [runs]);
  const lanes = useMemo(() => (nav.t === 'group' ? groupLanes(runs, nav.id) : []), [runs, nav]);
  const reverts = runs.reduce((n, r) => n + r.attempts.reduce((m, a) => m + a.reverted.length, 0), 0);
  // what a task waits on you for: its tool approvals and its questions (an agent is stopped on each)
  const pendingFor = (id: string) => waitsOn(s, id);
  const proposalsFor = (pid: string) => proposals.filter((m) => m.project === pid).length;
  // What is being worked on now (SM-7): plain tasks doing a turn, and pipeline runs that work (a
  // stage, the core's checks, the clean room); a stage task is counted with its run.
  const running = tasks.filter((t) => isBusy(t) && !stageRun(t)).length;
  const runsWorking = runs.filter(isWorking).length;
  const openTask = useCallback((id: string) => setNav({ t: 'task', id }), []);
  // opened on its waiting card: the conversation goes to it and focuses it (QA F5, F18)
  const openCard = useCallback((id: string) => setNav({ t: 'task', id, card: Date.now() }), []);
  const openProject = useCallback((id: string, tab?: 'overview' | 'plan' | 'memory' | 'checks', item?: string) => setNav({ t: 'project', id, tab, item }), []);
  const openRun = useCallback((id: string, view?: 'live' | 'decide') => setNav({ t: 'run', id, view }), []);
  const openGroup = useCallback((id: string) => setNav({ t: 'group', id }), []);
  const openItem = (x: RunItem) => (x.t === 'group' ? openGroup(x.id) : openRun(x.run.id, 'decide'));
  const openAgents = useCallback((id?: string) => setNav({ t: 'agents', id, n: Date.now() }), []);
  const choose = useCallback((id: string) => chooseProgram(id, t('agents.choose_file'), (m) => setToast(m), err), [t, err]);
  const sheetFor = sheet ? s.runtimes?.find((x) => x.id === sheet.id) : undefined;
  const activePhases = Object.values(s.plans).filter((p) => p.plan?.phases.some((x) => x.status === 'active')).length;

  const guards: Guard[] = [
    { key: 'key', title: '密钥隔离', desc: 'agent 只拿到一次性令牌，真实 key 由网关替换', tone: status?.api_key_set ? 'ok' : 'attn', status: status?.api_key_set ? `${providers.filter((p) => p.ready).length} 个服务可用` : '未设置' },
    { key: 'policy', title: '工具策略', desc: '每个工具调用先过策略引擎：越界拒绝，高危操作要你审批；角色的限制也在这里执行', tone: 'ok', status: '生效' },
    { key: 'memory', title: '记忆审核', desc: 'agent 提议的记忆先进收件箱，你确认后才会带给以后的任务', tone: proposals.length ? 'attn' : 'ok', status: proposals.length ? `${proposals.length} 条待确认` : '无待确认' },
    { key: 'duty', title: '职责分离', desc: '内核按实际改动核对角色范围：流水线里越权的改动会被撤回并记下，测试员改不了实现，实现者改不了测试', tone: 'ok', status: reverts ? `已撤回 ${reverts} 个越权改动` : '生效' },
    { key: 'plan', title: '阶段闸门', desc: '计划里进行中阶段的规则收紧这个项目的每个任务；进入下一阶段前，内核先跑闸门检查，再由你签字', tone: planProposals.length ? 'attn' : activePhases ? 'ok' : 'mute', status: planProposals.length ? `${planProposals.length} 份计划待审` : activePhases ? `${activePhases} 个项目有进行中的阶段` : '没有计划' },
    { key: 'net', title: '出站网关', desc: `所有流量经 127.0.0.1:${status?.gateway_port ?? '—'}，仅白名单域名，拒绝内网地址`, tone: status ? 'ok' : 'mute', status: status ? '运行中' : '—' },
    { key: 'audit', title: '审计链', desc: '哈希链记录每个判定、连接、检查和记忆变更，可一键校验', tone: 'ok', status: `${status?.audit_entries ?? 0} 条` },
    { key: 'privacy', title: '防截屏', desc: '截图和录屏看不到窗口内容', tone: privacy ? 'ok' : 'attn', status: privacy ? '开' : '关', control: <PrivacyToggle on={privacy} onChange={setPrivacy} /> },
    { key: 'sandbox', title: '系统沙箱', desc: '独立低权限账户 + WFP 防火墙（M2 接入）', tone: status?.sandbox && status.sandbox !== 'none' ? 'ok' : 'mute', status: status?.sandbox && status.sandbox !== 'none' ? status.sandbox : '未接入' },
  ];

  const onCreated = (t: TaskInfo) => { dispatch({ type: 'task', info: t }); setNav({ t: 'task', id: t.id }); refresh(); };
  // A started run opens in its own view (a best-of-2 pair in their comparison); its stage tasks
  // nest under it in the sidebar.
  const onRunsStarted = (started: Run[]) => {
    started.forEach((r) => dispatch({ type: 'run', run: r }));
    if (started.length > 1 && started[0].group) setNav({ t: 'group', id: started[0].group });
    else if (started[0]) setNav({ t: 'run', id: started[0].id, view: 'live' });
    refresh();
  };
  const crumb = task ? [projects.find((p) => p.id === task.project)?.name, shownName(task.name)].filter(Boolean).join(' / ')
    : run ? [projects.find((p) => p.id === run.project)?.name, shownName(run.name), run.group ? `线路 ${run.lane === 1 ? 'B' : 'A'}` : null].filter(Boolean).join(' / ')
      : lanes[0] ? [projects.find((p) => p.id === lanes[0].project)?.name, shownName(lanes[0].name), '二选一'].filter(Boolean).join(' / ')
        : nav.t === 'agents' ? t('agents.title') : project?.name;
  // The approval the note shows, and how many more wait behind it (W3).
  const askMore = asked ? s.approvals.length - 1 : 0;

  // While the app's own dialogs are open nothing behind them can take the focus or be pressed (AU-1).
  const behind = settings || palette || unloaded || sheetFor ? true : undefined;
  return (
    // a core message names a role by the name the user gave it; the model popover's line opens a model's reliability
    <RoleNames.Provider value={roles}>
    <OpenReliability.Provider value={openReliability}>
    <ModelPopoverLine.Provider value={relLine}>
    <div className="app">
      <Titlebar
        inert={behind}
        crumb={crumb} guards={guards} onPalette={() => setPalette(true)} onSettings={() => setSettings('general')}
        inspector={collapsed ? { waiting: s.approvals.length + s.questions.length + proposals.length + waiting.length, blocked: s.approvals.length, open: inspOpen, onToggle: toggleInspector, button: inspBtn } : undefined}
        pillNote={asked && (
          // One approval, kept until it is answered or opened; each line whole on one line, so no word
          // breaks across two; the buttons sit at the bottom right, where a count or a longer name
          // never moves them (W3, V-1). The task's name is shown as model text is (W11).
          <div className="ask-note glass" role="alert" ref={askNote}>
            <Hand size={14} />
            <div className="an-main">
              {/* the call by its class, as its card names it (runtime-spec §8.5): a pi or OpenCode call reads as one of Claude Code's */}
              <div className="an-what"><b>{callName(asked.action, asked.tool)}</b><span>在等你审批</span></div>
              <div className="an-who">{shownName(s.tasks[asked.task_id]?.name ?? asked.task_id)}</div>
            </div>
            <div className="an-foot">
              {askMore > 0 && <span className="an-more">{`还有 ${askMore} 个在等`}</span>}
              <span className="grow" />
              <button type="button" className="btn ghost sm" onClick={() => { setAskToast(null); setInspOpen(true); setInspAsk({ id: asked.request_id, n: Date.now() }); }}>查看并决定</button>
              <button type="button" className="btn deny sm" onClick={() => { setAskToast(null); api.respond(asked.task_id, asked.request_id, false).catch((e) => setToast(String(e))); }}><X size={12} />拒绝</button>
            </div>
          </div>
        )}
      />
      <div className={`body ${collapsed ? 'no-insp' : ''}`} inert={behind}>
        <Sidebar
          tasks={tasks} runs={runs} projects={projects} nav={nav} pendingFor={pendingFor} proposalsFor={proposalsFor} apiKeySet={!!status?.api_key_set}
          onTask={openTask} onRun={(id) => openRun(id)} onGroup={openGroup} onProject={(id) => openProject(id)} onNew={() => setNav({ t: 'home' })} onSettings={() => setSettings('general')}
        />
        <main className="main">
          {nav.t === 'run' ? (
            run ? (
              <RunPane
                key={run.id} run={run} activity={s.activity[run.id]} tasks={s.tasks} projects={projects} providers={providers} roles={roles} plans={s.plans}
                approvals={s.approvals} questions={s.questions} initialView={nav.view} capped={openCap(runs, run)} onRun={(r) => dispatch({ type: 'run', run: r })} onOpenProject={openProject} onOpenGroup={openGroup} onError={onError}
              />
            ) : <div className="pane-center"><Empty icon={<Workflow size={20} />} title="找不到这次运行" hint="它可能已经被清理了：结束很久的运行会自动删除，审计链里的记录还在。" /></div>
          ) : nav.t === 'group' ? (
            lanes.length ? (
              <ComparePane
                key={nav.id} lanes={lanes} projects={projects} providers={providers} activity={s.activity}
                onRun={(r) => dispatch({ type: 'run', run: r })} onOpenRun={openRun} onOpenProject={(id) => openProject(id)} onError={onError}
              />
            ) : <div className="pane-center"><Empty icon={<Workflow size={20} />} title="找不到这一组二选一" hint="它的运行可能已经被清理了：结束很久的运行会自动删除，审计链里的记录还在。" /></div>
          ) : task ? (
            <TaskPane task={task} providers={providers} approvals={s.approvals} roles={roles} project={projects.find((p) => p.id === task.project)} plan={task.project ? s.plans[task.project] : undefined} onOpenProject={openProject} onError={onError} card={nav.t === 'task' ? nav.card : undefined} />
          ) : nav.t === 'agents' ? (
            <AgentsPage
              runtimes={s.runtimes} problems={s.problems} installs={s.installs} defaultId={status?.default_runtime ?? null} providers={providers}
              busy={tasks.some((x) => isLive(x.state))} initialId={nav.id} arrival={nav.n} dispatch={dispatch}
              onSheet={setSheet} onChoose={choose} onSettings={() => setSettings('general')} onDefault={refresh} onError={onError}
            />
          ) : project ? (
            <ProjectPane
              key={project.id} project={project} tasks={tasks.filter((t) => t.project === project.id)} memories={memories} roles={roles}
              plan={s.plans[project.id]} gate={s.gates[project.id]} evidence={s.evidenceProject[project.id]}
              initialTab={nav.t === 'project' ? nav.tab : undefined} initialItem={nav.t === 'project' ? nav.item : undefined}
              onOpenTask={openTask} onNewTask={(id) => setNav({ t: 'home', project: id })} onChanged={refreshProjects}
              onPlanState={(st) => dispatch({ type: 'plan', st })}
              runs={runs.filter((r) => r.project === project.id)} onOpenRun={openRun}
              // Each button names the composer it opens: one agent for an item's role and for the
              // planner, whatever mode was used last (UI-12).
              onStartItem={(item) => setNav({ t: 'home', project: project.id, item, n: Date.now(), mode: 'agent' })}
              onStartItemPipeline={(item) => setNav({ t: 'home', project: project.id, item, n: Date.now(), mode: 'pipeline' })}
              onPlanWithPlanner={() => setNav({
                t: 'home', project: project.id, role: 'planner', n: Date.now(), mode: 'agent',
                prompt: s.plans[project.id]?.plan ? '修订这个项目的计划：根据目前的进度和代码，调整还没完成的阶段和工作项。' : '为这个项目做一份计划：拆成按顺序的阶段，每个阶段列出工作项、负责的角色和证明完成的检查。目标：',
              })}
              onRemoved={() => { refreshProjects(); api.listMemories().then((list) => dispatch({ type: 'memories', list })).catch(() => {}); api.listPlans().then((list) => dispatch({ type: 'plans', list })).catch(() => {}); setNav({ t: 'home' }); }}
              onError={onError}
            />
          ) : (
            <Home
              status={status} providers={providers} projects={projects} roles={roles} memories={memories} recent={tasks.filter((t) => !s.runs[stageRun(t) ?? ''])} plans={s.plans}
              waiting={waiting} onOpenRun={(id) => openRun(id, 'decide')} onOpenGroup={openGroup}
              initialProject={nav.t === 'home' ? nav.project : undefined}
              initial={nav.t === 'home' && nav.n ? { n: nav.n, item: nav.item, role: nav.role, prompt: nav.prompt, mode: nav.mode } : undefined}
              onOpenItem={(pid, item) => openProject(pid, 'plan', item)} onOpenProject={openProject}
              onCreated={onCreated} onRunsStarted={onRunsStarted} onSelect={openTask} onError={onError} onSettings={() => setSettings('general')} onProjectsChanged={refreshProjects}
              runtimes={s.runtimes} onSheet={setSheet} onAgents={() => openAgents()} onChoose={choose}
            />
          )}
        </main>
        {/* Opening something from the overlay closes it: the content it covered is what was asked for. */}
        <Inspector
          mode={!collapsed ? 'docked' : inspOpen ? 'overlay' : 'closed'} focusKey={inspFocus} ask={inspAsk} onClose={closeInspector}
          pin={canPin ? { on: pinned, set: setPinned } : undefined}
          approvals={s.approvals} questions={s.questions} proposals={proposals} projects={projects} net={s.net} status={status} tasks={s.tasks} taskId={task?.id ?? null}
          runs={waiting} providers={providers} runsShownBeside={!collapsed && nav.t === 'home'}
          onOpenRun={(id) => { closeInspector(false); openRun(id, 'decide'); }} onOpenGroup={(id) => { closeInspector(false); openGroup(id); }}
          onOpenTask={(id, card) => { closeInspector(false); (card ? openCard : openTask)(id); }} onOpenProject={(id, tab) => { closeInspector(false); openProject(id, tab); }}
          onError={onError} onAuditChanged={refresh}
        />
      </div>
      <footer className="statusbar" inert={behind}>
        <span className="sb-item"><Orb state={running || runsWorking ? 'running' : 'idle'} size={7} />{workText(running, runsWorking)}</span>
        {/* the agent a task runs on when nothing names one, and its state: it opens the Agents page */}
        {s.runtimes && <AgentStatusItem runtimes={s.runtimes} defaultId={status?.default_runtime ?? null} onOpen={openAgents} />}
        {/* what waits on the user opens it: the first one's task, on its card (QA F18) */}
        {s.approvals.length > 0 && <button type="button" className="sb-item attn" onClick={() => openCard(s.approvals[0].task_id)}>{s.approvals.length} 个操作等你审批</button>}
        {s.questions.length > 0 && <button type="button" className="sb-item attn" onClick={() => openCard(s.questions[0].task_id)}>{t('status.questions.sb', { n: s.questions.length })}</button>}
        {proposals.length > 0 && <span className="sb-item attn">{proposals.length} 条记忆待确认</span>}
        {planProposals.length > 0 && <button type="button" className="sb-item attn" onClick={() => openProject(planProposals[0].project, 'plan')}>{planProposals.length} 份计划待审</button>}
        {waiting.length > 0 && <button type="button" className="sb-item attn" onClick={() => openItem(waiting[0])}>{waiting.length} 个流水线等你决定</button>}
        {!!status?.unloaded_runs.length && <button type="button" className="sb-item attn" onClick={() => setUnloaded(true)}>{status.unloaded_runs.length} 个运行的记录读不出来</button>}
        <span className="grow" />
        <span className="sb-item opt mono">网关 127.0.0.1:{status?.gateway_port ?? '—'}</span>
        <span className="sb-item mono">审计 {status?.audit_entries ?? 0} · {status?.audit_head?.slice(0, 8) ?? '—'}</span>
        <span className="sb-item opt">{privacy ? '防截屏 开' : '防截屏 关'}</span>
        <span className="sb-item mono">${tasks.reduce((n, x) => n + (x.meter?.usd ?? x.costUsd), 0).toFixed(3)}</span>
      </footer>

      {settings && (
        <SettingsModal
          status={status} providers={providers} roles={roles} projects={projects} projectId={project?.id ?? task?.project ?? run?.project ?? lanes[0]?.project}
          privacy={privacy} initialTab={settings === 'roles' || settings === 'rules' ? settings : undefined} rel={typeof settings === 'object' ? settings.rel : null}
          onPrivacy={setPrivacy} onClose={() => setSettings(false)} onChanged={refreshProviders} onRolesChanged={refreshRoles} onError={onError}
          onAgents={() => { setSettings(false); openAgents(); }}
        />
      )}
      {palette && (
        <Palette
          tasks={tasks} projects={projects} privacy={privacy}
          onClose={() => setPalette(false)} onSelect={openTask} onProject={(id) => openProject(id)} onNew={() => setNav({ t: 'home' })} onSettings={() => setSettings('general')}
          onRoles={() => setSettings('roles')} onRules={() => setSettings('rules')} onInspector={toggleInspector} onAgents={() => openAgents()}
          onPrivacy={() => setPrivacy(!privacy)}
          onVerify={() => api.verifyAudit().then((r) => { setToast(r.ok ? `审计链完整：${r.entries} 条全部通过` : `审计链在第 ${r.broken_at_line} 行断开：${r.problem}`); refresh(); }).catch((e) => setToast(String(e)))}
        />
      )}
      {unloaded && status && <UnloadedRunsModal runs={status.unloaded_runs} onClose={() => setUnloaded(false)} onError={onError} />}
      {sheet && sheetFor && (
        <ConsoleSheet
          key={`${sheet.id}:${sheet.op.op}`} s={sheetFor} op={sheet.op} progress={s.installs[sheet.id] ?? null} busy={tasks.some((x) => isLive(x.state))}
          onClose={() => setSheet(null)} onStarted={() => dispatch({ type: 'console_started', runtime: sheet.id })} onRefused={() => dispatch({ type: 'console_refused', runtime: sheet.id })}
          onStatus={(st) => dispatch({ type: 'runtime', status: st })} onError={onError}
        />
      )}
      {toast && <div className="toast glass" role="status" onClick={() => setToast(null)}>{toast}</div>}
    </div>
    </ModelPopoverLine.Provider>
    </OpenReliability.Provider>
    </RoleNames.Provider>
  );
}

/** The model popover's line: the task's model's reliability (docs/anti-laziness-spec.md §5.4). */
const relLine = (model: string) => <RelChip model={model} />;
