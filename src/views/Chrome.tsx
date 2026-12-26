// Window chrome: custom title bar (drag region, command bar, trust ring, window controls) and sidebar.
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ChevronRight, Hand, KeyRound, Minus, Plus, Search, Settings, Split, Square, Workflow, X } from 'lucide-react';
import { useState, type ReactNode, type RefObject } from 'react';
import type { Project, Run } from '../api';
import { ProjectGlyph } from '../agents';
import { chosenLane, groupPhase, isWaiting, isWorking, laneName, runDots, runItems, runPhase, shownName, STAGE_NAME, type RunItem } from '../runinfo';
import { isBusy, isLive, stageRun, taskStats, type Nav, type TaskView } from '../state';
import { Kbd, Logo, Orb, Switch, TrustRing, type Tone } from '../ui';
import { ago, folderName } from '../util';

export type Guard = { key: string; title: string; desc: string; tone: Tone; status: string; control?: ReactNode };

function WindowControls() {
  const w = getCurrentWindow();
  return (
    <div className="winctl">
      <button type="button" aria-label="最小化" onClick={() => w.minimize()}><Minus size={14} /></button>
      <button type="button" aria-label="最大化" onClick={() => w.toggleMaximize()}><Square size={11} /></button>
      <button type="button" aria-label="关闭" className="close" onClick={() => w.close()}><X size={15} /></button>
    </div>
  );
}

function TrustHud({ guards }: { guards: Guard[] }) {
  const [open, setOpen] = useState(false);
  const ok = guards.filter((g) => g.tone === 'ok').length;
  return (
    <div className="hud">
      <button type="button" className={`hud-btn ${open ? 'open' : ''}`} onClick={() => setOpen((v) => !v)} title="防护状态">
        <TrustRing segments={guards.map((g) => g.tone)} />
        <span>防护 {ok}/{guards.length}</span>
      </button>
      {open && (
        <>
          <div className="scrim clear" onMouseDown={() => setOpen(false)} />
          <div className="hud-pop glass">
            <div className="hud-title">防护层</div>
            {guards.map((g) => (
              <div key={g.key} className="guard">
                <span className={`gdot ${g.tone}`} />
                <div className="gtext">
                  <div className="gname">{g.title}<span className={`gstat ${g.tone}`}>{g.status}</span></div>
                  <div className="gdesc">{g.desc}</div>
                </div>
                {g.control}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** The inspector while it is tucked away: how much waits on you, and the way to open it. */
/** waiting: everything that waits for the user (pipelines, memory proposals, tool approvals);
 *  blocked: tool approvals, each an agent stopped on the user right now (AU-2). */
export type InspectorBadge = { waiting: number; blocked: number; open: boolean; onToggle: () => void; button: RefObject<HTMLButtonElement | null> };

/** What the pill says to a screen reader: an agent blocked on the user first, then what else waits. */
export function pillLabel(b: Pick<InspectorBadge, 'waiting' | 'blocked'>): string {
  if (b.blocked) return `审批、网络和审计：${b.blocked} 个操作等你决定，agent 停在那里`;
  return b.waiting ? `审批、网络和审计：${b.waiting} 件事等你` : '审批、网络和审计';
}

export function Titlebar({ crumb, guards, onPalette, onSettings, inspector, pillNote, inert }: {
  crumb?: string; guards: Guard[]; onPalette: () => void; onSettings: () => void;
  /** Present only while the inspector is collapsed (layout.ts). */
  inspector?: InspectorBadge;
  /** Under the pill: a tool approval that just arrived (AU-2), said where it can be opened. */
  pillNote?: ReactNode;
  /** A dialog of the app is open: nothing here can be focused or pressed. */
  inert?: boolean;
}) {
  return (
    <div className="titlebar" data-tauri-drag-region inert={inert}>
      <div className="tb-left" data-tauri-drag-region>
        <Logo />
        <span className="tb-name" data-tauri-drag-region>Secure ADE</span>
        {crumb && (
          <>
            <ChevronRight size={13} className="tb-sep" />
            <span className="tb-crumb" data-tauri-drag-region>{crumb}</span>
          </>
        )}
      </div>
      <button type="button" className="cmdbar" onClick={onPalette}>
        <Search size={13} />
        <span>搜索任务或执行命令</span>
        <Kbd>Ctrl K</Kbd>
      </button>
      <div className="tb-right">
        {inspector && (
          <span className="insp-pill-host">
          <button
            type="button" ref={inspector.button} className={`insp-pill ${inspector.blocked ? 'blocked' : ''} ${inspector.open ? 'open' : ''}`}
            aria-haspopup="dialog" aria-expanded={inspector.open} aria-keyshortcuts="Control+I" onClick={inspector.onToggle}
            aria-label={pillLabel(inspector)}
            title={`${inspector.open ? '收起' : '打开'}审批、网络和审计（Ctrl I）`}
          >
            <Hand size={13} />
            {/* An agent stopped on the user now is said in words; the rest of what waits is a quiet count (AU-2). */}
            <span>{inspector.blocked ? `${inspector.blocked} 个操作等你` : '审批'}</span>
            {!inspector.blocked && inspector.waiting > 0 && <span className="count">{inspector.waiting}</span>}
          </button>
          {pillNote}
          </span>
        )}
        <TrustHud guards={guards} />
        <button type="button" className="icon-btn" aria-label="设置" onClick={onSettings}><Settings size={15} /></button>
        <WindowControls />
      </div>
    </div>
  );
}

export function PrivacyToggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return <Switch checked={on} onChange={onChange} label="防截屏" />;
}

function TaskRow({ t, active, pending, nested, stage, lane, onClick }: {
  t: TaskView; active: boolean; pending: number; nested?: boolean; stage?: boolean; lane?: string; onClick: () => void;
}) {
  const st = taskStats(t);
  const orb = pending ? 'attn' : t.state === 'failed' ? 'fail' : isBusy(t) ? 'running' : 'idle';
  // Under its run a stage task is named by its step and round (and its lane in a best-of-2 group).
  const ref = t.stage ?? t.manifest?.stage;
  const name = stage && ref ? `${lane ? `${lane} · ` : ''}${STAGE_NAME[ref.kind]} · 第 ${ref.round} 轮` : shownName(t.name);
  return (
    <button type="button" className={`trow ${active ? 'active' : ''} ${nested ? 'nested' : ''} ${stage ? 'stage' : ''}`} onClick={onClick} title={stage ? shownName(t.name) : undefined}>
      <Orb state={orb} size={7} />
      <div className="trow-main">
        <div className="trow-name">{name}</div>
        <div className="trow-sub">
          {nested ? ago(t.createdAt) : `${folderName(t.worktree)} · ${ago(t.createdAt)}`}
          {st.blocked > 0 && <span className="trow-blocked"> · 拦截 {st.blocked}</span>}
        </div>
      </div>
      {pending > 0 && <span className="count attn">{pending}</span>}
    </button>
  );
}

/** A pipeline run under its project: a dot per stage, its state, an amber badge when it needs you. */
function RunRow({ r, active, open, stages, onOpen, onToggle }: { r: Run; active: boolean; open: boolean; stages: number; onOpen: () => void; onToggle: () => void }) {
  const ph = runPhase(r);
  const waiting = isWaiting(r);
  return (
    <div className={`rgroup ${open ? 'open' : ''}`}>
      <button type="button" className={`rrow ${active ? 'active' : ''} ${waiting ? 'attn' : ''} ${stages > 0 ? 'has-chev' : ''}`} onClick={onOpen} title={shownName(r.name)}>
        <span className={`rr-ic ${isWorking(r) ? 'run' : ''}`}><Workflow size={11} />{waiting && <span className="wait-dot" role="img" aria-label="等你" />}</span>
        <div className="trow-main">
          <div className="trow-name">{shownName(r.name)}</div>
          <div className="rr-sub">
            <span className="rdots" aria-hidden="true">{runDots(r).map((d, i) => <i key={i} className={d} />)}</span>
            <span className={`rr-state ${ph.tone}`}>{ph.label}</span>
          </div>
        </div>
      </button>
      {stages > 0 && (
        <button type="button" className="rchev" aria-label={open ? '收起这次运行的步骤' : `展开 ${stages} 个步骤的任务`} title={open ? '收起' : `${stages} 个步骤的任务`} onClick={onToggle}>
          <ChevronRight size={11} className={`chev ${open ? 'open' : ''}`} />
        </button>
      )}
    </div>
  );
}

/** A best-of-2 group under its project: one row with a dot line per lane; it opens their comparison. */
function GroupRow({ lanes, active, open, stages, onOpen, onToggle }: { lanes: Run[]; active: boolean; open: boolean; stages: number; onOpen: () => void; onToggle: () => void }) {
  const ph = groupPhase(lanes);
  const waiting = lanes.some(isWaiting) && !chosenLane(lanes);
  return (
    <div className={`rgroup ${open ? 'open' : ''}`}>
      <button type="button" className={`rrow grp ${active ? 'active' : ''} ${waiting ? 'attn' : ''} ${stages > 0 ? 'has-chev' : ''}`} onClick={onOpen} title={`${shownName(lanes[0].name)} · 二选一`}>
        <span className={`rr-ic ${lanes.some(isWorking) ? 'run' : ''}`}><Split size={11} />{waiting && <span className="wait-dot" role="img" aria-label="等你" />}</span>
        <div className="trow-main">
          <div className="trow-name">{shownName(lanes[0].name)}</div>
          <div className="rr-sub">
            {lanes.map((r) => (
              <span key={r.id} className={`rr-lane lane-${laneName(r.lane).toLowerCase()}`}>
                <b>{laneName(r.lane)}</b>
                <span className="rdots" aria-hidden="true">{runDots(r).map((d, i) => <i key={i} className={d} />)}</span>
              </span>
            ))}
            {!waiting && <span className={`rr-state ${ph.tone}`}>{ph.label}</span>}
          </div>
        </div>
      </button>
      {stages > 0 && (
        <button type="button" className="rchev" aria-label={open ? '收起两条线路的步骤' : `展开 ${stages} 个步骤的任务`} title={open ? '收起' : `${stages} 个步骤的任务`} onClick={onToggle}>
          <ChevronRight size={11} className={`chev ${open ? 'open' : ''}`} />
        </button>
      )}
    </div>
  );
}

/** Closed runs a project shows before 「更早的 N 个流水线」. */
export const CLOSED_SHOWN = 3;

export function Sidebar(p: {
  tasks: TaskView[]; runs: Run[]; projects: Project[]; nav: Nav; pendingFor: (id: string) => number; proposalsFor: (projectId: string) => number; apiKeySet: boolean;
  onTask: (id: string) => void; onRun: (id: string) => void; onGroup: (id: string) => void; onProject: (id: string) => void; onNew: () => void; onSettings: () => void;
}) {
  const [q, setQ] = useState('');
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [runOpen, setRunOpen] = useState<Record<string, boolean>>({});
  const [olderRuns, setOlderRuns] = useState<Record<string, boolean>>({});
  const n = q.trim().toLowerCase();
  const match = (t: TaskView) => !n || t.name.toLowerCase().includes(n) || t.worktree.toLowerCase().includes(n);
  // Stage tasks nest under their run; one whose run is gone (pruned) shows as an ordinary task.
  const known = new Set(p.runs.map((r) => r.id));
  const stageTasks = (rid: string) => p.tasks.filter((t) => stageRun(t) === rid).sort((a, b) => a.createdAt - b.createdAt);
  const flat = p.tasks.filter((t) => !known.has(stageRun(t) ?? ''));
  const nav = p.nav;
  const activeTask = nav.t === 'task' ? p.tasks.find((t) => t.id === nav.id) : undefined;
  const viewing = nav.t === 'run' ? nav.id : activeTask ? stageRun(activeTask) : undefined;
  // A best-of-2 group is one entry: open while a lane is, waiting while a lane waits and none was taken.
  const lanesOf = (x: RunItem) => (x.t === 'run' ? [x.run] : x.lanes);
  const isOpen = (x: RunItem) => lanesOf(x).some((r) => r.state.kind !== 'closed');
  const waits = (x: RunItem) => (x.t === 'run' ? isWaiting(x.run) : x.lanes.some(isWaiting) && !chosenLane(x.lanes));
  const shownNow = (x: RunItem) => (x.t === 'group' && nav.t === 'group' && nav.id === x.id) || lanesOf(x).some((r) => r.id === viewing);
  // Open runs, waiting ones first; of the closed ones the latest few and the one on screen. The core keeps up to
  // CLOSED_RUNS_KEPT, so the rest stay one click away (and all show while filtering).
  const runsOf = (pid: string, pname: string) => {
    const mine = runItems(p.runs.filter((r) => r.project === pid && (!n || r.name.toLowerCase().includes(n) || pname.toLowerCase().includes(n))));
    const created = (x: RunItem) => Math.min(...lanesOf(x).map((r) => r.created_ms));
    const updated = (x: RunItem) => Math.max(...lanesOf(x).map((r) => r.updated_ms));
    const open = mine.filter(isOpen).sort((a, b) => Number(waits(b)) - Number(waits(a)) || created(b) - created(a));
    const done = mine.filter((x) => !isOpen(x)).sort((a, b) => updated(b) - updated(a));
    const all = !!n || !!olderRuns[pid];
    const shown = all ? done : done.filter((x, i) => i < CLOSED_SHOWN || shownNow(x));
    return { runs: [...open, ...shown], older: n || done.length <= CLOSED_SHOWN ? 0 : done.length - CLOSED_SHOWN };
  };
  const last = (pid: string) => Math.max(0, ...flat.filter((t) => t.project === pid).map((t) => t.createdAt), ...p.runs.filter((r) => r.project === pid).map((r) => r.created_ms));
  const groups = [...p.projects]
    .sort((a, b) => Math.max(last(b.id), b.created_ms) - Math.max(last(a.id), a.created_ms))
    .map((pr) => ({ pr, ...runsOf(pr.id, pr.name), tasks: flat.filter((t) => t.project === pr.id && (match(t) || pr.name.toLowerCase().includes(n))) }))
    .filter((g) => !n || g.tasks.length || g.runs.length || g.pr.name.toLowerCase().includes(n));
  const loose = flat.filter((t) => (!t.project || !p.projects.some((pr) => pr.id === t.project)) && match(t));
  return (
    <aside className="sidebar">
      <button type="button" className={`newtask-btn ${p.nav.t === 'home' ? 'active' : ''}`} onClick={p.onNew}>
        <Plus size={15} />
        <span>新任务</span>
        <Kbd>Ctrl N</Kbd>
      </button>
      <label className="sfilter">
        <Search size={13} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="筛选项目和任务" spellCheck={false} />
      </label>
      <div className="slist">
        {groups.length > 0 && <div className="sgroup">项目</div>}
        {groups.map(({ pr, runs, older, tasks }) => {
          const open = !closed[pr.id] || !!n;
          const live = tasks.filter((t) => isLive(t.state)).length + runs.filter((x) => lanesOf(x).some(isWorking)).length;
          const waiting = p.proposalsFor(pr.id) + tasks.reduce((s, t) => s + p.pendingFor(t.id), 0)
            + runs.reduce((s, x) => s + Number(waits(x)) + lanesOf(x).reduce((y, r) => y + stageTasks(r.id).reduce((z, t) => z + p.pendingFor(t.id), 0), 0), 0);
          const active = p.nav.t === 'project' && p.nav.id === pr.id;
          return (
            <div key={pr.id} className="pgroup">
              <div className={`prow ${active ? 'active' : ''}`}>
                <button type="button" className="pchev" aria-label={open ? '收起' : '展开'} onClick={() => setClosed((c) => ({ ...c, [pr.id]: open }))}>
                  <ChevronRight size={12} className={`chev ${open ? 'open' : ''}`} />
                </button>
                <button type="button" className="pmain" onClick={() => p.onProject(pr.id)} title={pr.root}>
                  <ProjectGlyph project={pr} size={18} />
                  <span className="pname">{pr.name}</span>
                  {live > 0 && <Orb state="running" size={6} />}
                  {waiting > 0 && <span className="count attn">{waiting}</span>}
                </button>
              </div>
              {open && runs.map((x) => {
                if (x.t === 'group') {
                  const laneOf = new Map(x.lanes.flatMap((r) => stageTasks(r.id).map((t) => [t.id, laneName(r.lane)] as const)));
                  const st = x.lanes.flatMap((r) => stageTasks(r.id)).sort((a, b) => a.createdAt - b.createdAt);
                  const here = shownNow(x);
                  const shown = runOpen[x.id] ?? (here && p.nav.t !== 'group');
                  return (
                    <div key={x.id} className="rnest">
                      <GroupRow lanes={x.lanes} active={(p.nav.t === 'group' && p.nav.id === x.id) || (p.nav.t === 'run' && x.lanes.some((r) => r.id === viewing))} open={shown} stages={st.length} onOpen={() => p.onGroup(x.id)} onToggle={() => setRunOpen((o) => ({ ...o, [x.id]: !shown }))} />
                      {shown && st.map((t) => <TaskRow key={t.id} t={t} nested stage lane={laneOf.get(t.id)} active={p.nav.t === 'task' && p.nav.id === t.id} pending={p.pendingFor(t.id)} onClick={() => p.onTask(t.id)} />)}
                    </div>
                  );
                }
                const r = x.run;
                const st = stageTasks(r.id);
                const here = (p.nav.t === 'run' && p.nav.id === r.id) || (!!activeTask && stageRun(activeTask) === r.id);
                const shown = runOpen[r.id] ?? here;
                return (
                  <div key={r.id} className="rnest">
                    <RunRow r={r} active={p.nav.t === 'run' && p.nav.id === r.id} open={shown} stages={st.length} onOpen={() => p.onRun(r.id)} onToggle={() => setRunOpen((o) => ({ ...o, [r.id]: !shown }))} />
                    {shown && st.map((t) => <TaskRow key={t.id} t={t} nested stage active={p.nav.t === 'task' && p.nav.id === t.id} pending={p.pendingFor(t.id)} onClick={() => p.onTask(t.id)} />)}
                  </div>
                );
              })}
              {open && older > 0 && (
                <button type="button" className="rmore" onClick={() => setOlderRuns((o) => ({ ...o, [pr.id]: !o[pr.id] }))}>
                  {olderRuns[pr.id] ? '收起较早的流水线' : `更早的 ${older} 个流水线`}
                </button>
              )}
              {open && tasks.map((t) => <TaskRow key={t.id} t={t} nested active={p.nav.t === 'task' && p.nav.id === t.id} pending={p.pendingFor(t.id)} onClick={() => p.onTask(t.id)} />)}
            </div>
          );
        })}
        {loose.length > 0 && <div className="sgroup">其他任务</div>}
        {loose.map((t) => <TaskRow key={t.id} t={t} active={p.nav.t === 'task' && p.nav.id === t.id} pending={p.pendingFor(t.id)} onClick={() => p.onTask(t.id)} />)}
        {!p.tasks.length && !p.projects.length && !p.runs.length && <div className="snone">选一个文件夹开始第一个任务，它会成为一个项目；记忆和交接记录都归在项目下。</div>}
      </div>
      <button type="button" className={`sfoot ${p.apiKeySet ? '' : 'attn'}`} onClick={p.onSettings}>
        <KeyRound size={14} />
        <span>{p.apiKeySet ? 'API key 已加密保存' : '设置 API key'}</span>
      </button>
    </aside>
  );
}
