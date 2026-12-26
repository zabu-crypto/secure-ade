// One project: what earlier tasks handed over, what agents may know (memory), and the fixed
// commands they may run without asking (checks).
import { Bot, Brain, ChartGantt, FolderOpen, Handshake, LayoutDashboard, ListChecks, PackageOpen, Plus, ScanSearch, ShieldCheck, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api, type Check, type EvidencePreview, type EvidenceProgress, type Memory, type PlanState, type Project, type Role, type Run, type StopGate } from '../api';
import { shownName } from '../runinfo';
import { hueStyle, KIND, memoryFor, ProjectGlyph, RoleIcon, USER_KINDS } from '../agents';
import { isLive, STATE_LABEL, type TaskView } from '../state';
import { Badge, composing, Empty, NumField, Orb } from '../ui';
import { ago } from '../util';
import { useI18n } from '../i18n/react';
import type { WithChoice } from '../runtimes';
import { HANDOFF_STATE, HandoffBody, MemoryBoard, ProposalCard } from './Memory';
import { PlanBoard, PlanCard } from './Plan';
import { ProjectEvidence } from './Evidence';
import { AgentField } from './Roles';
import { useRuntimes } from './Task';

export type ProjectTab = 'overview' | 'plan' | 'memory' | 'checks';

export function ProjectPane({ project, tasks, runs, memories, roles, plan, gate, evidence, initialTab = 'overview', initialItem, onOpenTask, onOpenRun, onNewTask, onPlanState, onStartItem, onStartItemPipeline, onPlanWithPlanner, onChanged, onRemoved, onError }: {
  project: Project; tasks: TaskView[]; runs: Run[]; memories: Memory[]; roles: Role[]; plan?: PlanState; gate?: { phase: string; check: string | null };
  /** The folder check's progress as the core last reported it (step 6, `State.evidenceProject`): kept while the page is away. */
  evidence?: EvidenceProgress;
  initialTab?: ProjectTab; initialItem?: string;
  onOpenTask: (id: string) => void; onOpenRun: (id: string) => void; onNewTask: (projectId: string) => void; onPlanState: (st: PlanState) => void;
  onStartItem: (itemId: string) => void; onStartItemPipeline: (itemId: string) => void; onPlanWithPlanner: () => void;
  onChanged: () => void; onRemoved: () => void; onError: (e: string) => void;
}) {
  const [tab, setTab] = useState<ProjectTab>(initialTab);
  const [name, setName] = useState(project.name);
  useEffect(() => { setName(project.name); }, [project.id, project.name]);
  useEffect(() => { setTab(initialTab); }, [project.id, initialTab]);
  const mem = memoryFor(memories, project.id);
  const pending = memories.filter((m) => m.status === 'pending' && m.project === project.id);
  const live = tasks.filter((t) => isLive(t.state)).length;
  const rename = () => {
    if (name.trim() && name.trim() !== project.name) api.saveProject({ ...project, name: name.trim() }).then(onChanged).catch((e) => { onError(String(e)); setName(project.name); });
  };

  return (
    <div className="project">
      <header className="pj-head">
        <ProjectGlyph project={project} size={36} />
        <div className="pj-main">
          <input className="pj-name" data-page-title value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => { if (e.key === 'Enter' && !composing(e)) (e.target as HTMLInputElement).blur(); }} spellCheck={false} aria-label="项目名" />
          <div className="th-meta">
            <span className="mono">{project.root}</span>
            <span>{tasks.length} 个任务{live ? ` · ${live} 个运行中` : ''}</span>
            <span>{mem.notes.length} 条记忆</span>
          </div>
        </div>
        <div className="th-actions">
          <button type="button" className="btn primary" onClick={() => onNewTask(project.id)}><Plus size={14} />在这里开任务</button>
        </div>
      </header>
      <nav className="tabs">
        <button type="button" className={tab === 'overview' ? 'on' : ''} onClick={() => setTab('overview')}><LayoutDashboard size={14} />概览</button>
        <button type="button" className={tab === 'plan' ? 'on' : ''} onClick={() => setTab('plan')}><ChartGantt size={14} />计划{plan?.proposal ? <span className="count attn">1</span> : null}</button>
        <button type="button" className={tab === 'memory' ? 'on' : ''} onClick={() => setTab('memory')}><Brain size={14} />记忆{pending.length ? <span className="count attn">{pending.length}</span> : <span className="tcount">{mem.notes.length}</span>}</button>
        <button type="button" className={tab === 'checks' ? 'on' : ''} onClick={() => setTab('checks')}><ListChecks size={14} />检查<span className="tcount">{project.checks.length}</span></button>
      </nav>
      <div className={`pj-body ${tab === 'plan' ? 'flush' : ''}`}>
        {tab === 'overview' && <Overview project={project} tasks={tasks} memories={memories} roles={roles} plan={plan} onOpenTask={onOpenTask} onTab={setTab} onChanged={onChanged} onError={onError} />}
        {tab === 'plan' && (
          <PlanBoard
            project={project} st={plan} roles={roles} tasks={tasks} runs={runs} gate={gate} initialItem={initialItem}
            onState={onPlanState} onStartItem={onStartItem} onStartItemPipeline={onStartItemPipeline} onPlanWithPlanner={onPlanWithPlanner} onOpenTask={onOpenTask} onOpenRun={onOpenRun} onError={onError}
          />
        )}
        {tab === 'memory' && <div className="pj-col"><MemoryBoard project={project} memories={memories} onError={onError} onOpenTask={onOpenTask} /></div>}
        {tab === 'checks' && <div className="pj-col"><ChecksEditor key={project.id} project={project} progress={evidence ?? null} onChanged={onChanged} onRemoved={onRemoved} onError={onError} /></div>}
      </div>
    </div>
  );
}

function Overview({ project, tasks, memories, roles, plan, onOpenTask, onTab, onChanged, onError }: {
  project: Project; tasks: TaskView[]; memories: Memory[]; roles: Role[]; plan?: PlanState; onOpenTask: (id: string) => void; onTab: (t: ProjectTab) => void; onChanged: () => void; onError: (e: string) => void;
}) {
  const handoffs = memories.filter((m) => m.kind === 'handoff' && m.project === project.id && m.status !== 'rejected').sort((a, b) => b.created_ms - a.created_ms);
  const mem = memoryFor(memories, project.id);
  const pending = memories.filter((m) => m.status === 'pending' && m.project === project.id && m.kind !== 'handoff');
  const byKind = USER_KINDS.map((k) => ({ k, n: mem.notes.filter((m) => m.kind === k).length }));
  const max = Math.max(1, ...byKind.map((x) => x.n));
  const role = (id: string | null | undefined) => roles.find((r) => r.id === id);
  const recent = [...tasks].sort((a, b) => b.createdAt - a.createdAt).slice(0, 6);
  const { t, err } = useI18n();
  const runtimes = useRuntimes();

  return (
    <div className="ov">
      <section className="ov-main">
        <div className="sec-head"><Handshake size={14} />交接记录<span className="sec-sub">每个任务结束时，内核记下它改了什么、检查结果和被拦下的操作，下一个任务会带上最近两条</span></div>
        {handoffs.length === 0 && <Empty icon={<Handshake size={20} />} title="还没有交接记录" hint="在这个项目里跑完一个任务，这里就会出现它的交接记录。" />}
        <div className="htl">
          {handoffs.map((m) => (
            <div key={m.id} className={`htl-row ${m.status === 'pending' ? 'pending' : ''}`}>
              <span className={`htl-dot ${HANDOFF_STATE[m.handoff?.state ?? '']?.tone ?? ''}`} />
              <div className="htl-card">
                {m.status === 'pending'
                  ? <ProposalCard m={m} onError={onError} />
                  : <HandoffBody m={m} role={role(m.handoff?.role)} onError={onError} />}
                <div className="htl-meta">
                  {ago(m.created_ms)}
                  {m.source.task_id && tasks.some((t) => t.id === m.source.task_id) && <> · <button type="button" className="linkbtn" onClick={() => onOpenTask(m.source.task_id!)}>打开任务</button></>}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
      <aside className="ov-side">
        <PlanCard st={plan} onOpen={() => onTab('plan')} />
        {runtimes && (
          // the project's 「默认 Agent」 (runtime-spec §8.3): its tasks and stages run on it when they, their stage and their
          // role name none; unset, the app default
          <div className="ov-card" data-field="runtime">
            <div className="ov-title"><Bot size={14} />{t('project.runtime.label')}</div>
            <AgentField
              list={runtimes} value={(project as Project & WithChoice).runtime} label={t('project.runtime.label')} inherit={{ label: t('project.runtime.inherit') }}
              onChange={(c) => api.setDefaultRuntime('project', project.id, c?.id ?? null, c?.auth ?? null).then(onChanged).catch((e) => onError(err(e)))}
            />
          </div>
        )}
        <div className="ov-card">
          <div className="ov-title"><Brain size={14} />记忆<span className="grow" /><button type="button" className="linkbtn" onClick={() => onTab('memory')}>管理</button></div>
          {pending.length > 0 && <button type="button" className="ov-pending" onClick={() => onTab('memory')}><span className="dotlive" />{pending.length} 条提议等你确认</button>}
          <div className="kbars">
            {byKind.map(({ k, n }) => (
              <div key={k} className="kbar" style={hueStyle(KIND[k].hue)}>
                <span className="kb-label">{KIND[k].label}</span>
                <span className="kb-track"><span style={{ width: `${(n / max) * 100}%` }} /></span>
                <span className="kb-n">{n}</span>
              </div>
            ))}
          </div>
          <p className="ov-note">新任务会带上你写的和已确认的记忆（约 6000 字以内）和最近两条交接记录；标了「不发给第三方」的不会发给第三方服务。{mem.privateCount ? ` 现有 ${mem.privateCount} 条这样的记忆。` : ''}</p>
        </div>
        <div className="ov-card">
          <div className="ov-title"><ListChecks size={14} />检查<span className="grow" /><button type="button" className="linkbtn" onClick={() => onTab('checks')}>{project.checks.length ? '管理' : '添加'}</button></div>
          {project.checks.length === 0 && <p className="ov-note">还没有检查。把测试、lint 这类命令登记成检查，agent 就能直接运行，不用每次找你审批。</p>}
          {project.checks.map((c) => (
            <div key={c.id} className="ck-line"><code className="ck-id">{c.id}</code><span className="mono dim">{c.command}</span></div>
          ))}
        </div>
        <div className="ov-card">
          <div className="ov-title"><FolderOpen size={14} />任务</div>
          {recent.length === 0 && <p className="ov-note">还没有任务。</p>}
          {recent.map((t) => {
            const r = role(t.role);
            return (
              <button type="button" key={t.id} className="ov-task" onClick={() => onOpenTask(t.id)}>
                <Orb state={isLive(t.state) ? 'running' : t.state === 'failed' ? 'fail' : 'idle'} size={7} />
                <span className="ov-tname">{shownName(t.name)}</span>
                {r && <RoleIcon role={r} size={11} />}
                <span className="dim small">{STATE_LABEL[t.state] ?? t.state}</span>
              </button>
            );
          })}
        </div>
      </aside>
    </div>
  );
}

/** Seconds a check may run. The core refuses anything else (manifest.rs, Check::validate). */
const CHECK_TIMEOUT = { min: 5, max: 3600, integer: true, step: 30 };

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);

function ChecksEditor({ project, progress, onChanged, onRemoved, onError }: { project: Project; progress: EvidenceProgress | null; onChanged: () => void; onRemoved: () => void; onError: (e: string) => void }) {
  const [checks, setChecks] = useState<Check[]>(project.checks);
  const [sugg, setSugg] = useState<Check[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  // The check a fresh pipeline worktree runs first to install dependencies (Project.setup). It is
  // held by row, so renaming its id keeps the choice; the core refuses a setup that is no check.
  const [setupIdx, setSetupIdx] = useState<number | null>(() => {
    const i = project.checks.findIndex((c) => c.id === project.setup);
    return i >= 0 ? i : null;
  });
  const setupId = setupIdx != null && checks[setupIdx] ? checks[setupIdx].id : null;
  // what the core runs when an agent stops (step 6, §5.2 item 8): the turn-end checks (null: the core's default), the gate
  // mode and the gate budget (null: the rules' own), saved with the checks
  const [turnChecks, setTurnChecks] = useState<string[] | null>(project.turn_checks ?? null);
  const [stopGate, setStopGate] = useState<StopGate>(project.stop_gate ?? 'push');
  const [budget, setBudget] = useState<number | null>(project.gate_budget_s ?? null);
  const [preview, setPreview] = useState<EvidencePreview | null>(null);
  const loadPreview = () => api.evidencePreview(project.id, null, null).then(setPreview).catch(() => setPreview(null));
  useEffect(() => { void loadPreview(); }, [project.id, JSON.stringify(project.checks), JSON.stringify(project.turn_checks), project.stop_gate, project.gate_budget_s]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = useMemo(
    () => JSON.stringify(checks) !== JSON.stringify(project.checks) || setupId !== (project.setup ?? null)
      || JSON.stringify(turnChecks) !== JSON.stringify(project.turn_checks ?? null) || stopGate !== (project.stop_gate ?? 'push') || budget !== (project.gate_budget_s ?? null),
    [checks, project.checks, setupId, project.setup, turnChecks, project.turn_checks, stopGate, project.stop_gate, budget, project.gate_budget_s],
  );
  const set = (i: number, patch: Partial<Check>) => setChecks((cs) => cs.map((c, k) => (k === i ? { ...c, ...patch } : c)));
  const add = (c?: Check) => setChecks((cs) => [...cs, c ?? { id: `check-${cs.length + 1}`, name: '', command: '', timeout_s: 600 }]);
  const remove = (i: number) => {
    setChecks((cs) => cs.filter((_, k) => k !== i));
    setSetupIdx((x) => (x == null || x === i ? null : x > i ? x - 1 : x));
  };
  const save = () => {
    setBusy(true);
    api.saveProject({
      ...project, checks: checks.map((c) => ({ ...c, id: slug(c.id), name: c.name.trim() || c.id })), setup: setupId != null ? slug(setupId) : null,
      turn_checks: turnChecks?.map(slug) ?? null, stop_gate: stopGate, gate_budget_s: budget,
    })
      .then(onChanged).catch((e) => onError(String(e))).finally(() => setBusy(false));
  };
  const discover = () => api.suggestChecks(project.root).then(setSugg).catch((e) => onError(String(e)));

  return (
    <div className="checks">
      <div className="ck-intro">
        <ShieldCheck size={16} />
        <div>
          <b>检查是你定下的固定命令。</b>agent 只能选择运行哪一个，改不了命令内容，所以直接放行、不用审批；由安全内核启动并记录退出码，agent 改不了记下的结果。但检查运行的是项目的代码，包括 agent 改过的代码：「通过」是检查自己报告的，不是证明。
          检查会运行仓库里的代码（比如 npm scripts），和 agent 一样受网络白名单限制。
          流水线在全新的工作区里运行：把装依赖的命令标成「装依赖」，每个新工作区会先运行它，它不算检查结果。
        </div>
      </div>
      <div className="ck-table">
        {checks.length > 0 && <div className="ck-th"><span>标识</span><span>名称</span><span>命令</span><span>超时（秒）</span><span>新工作区</span><span /></div>}
        {checks.map((c, i) => (
          <div key={i} className="ck-tr">
            <input className="pf-in mono" value={c.id} onChange={(e) => set(i, { id: e.target.value })} spellCheck={false} aria-label="标识" />
            <input className="pf-in" value={c.name} placeholder="测试" onChange={(e) => set(i, { name: e.target.value })} aria-label="名称" />
            <input className="pf-in mono" value={c.command} placeholder="npm test" onChange={(e) => set(i, { command: e.target.value })} spellCheck={false} aria-label="命令" />
            <NumField className="pf-in" rule={CHECK_TIMEOUT} value={c.timeout_s} onChange={(v) => set(i, { timeout_s: v ?? c.timeout_s })} aria-label="超时" />
            <button
              type="button" className={`ck-setup ${setupIdx === i ? 'on' : ''}`} aria-pressed={setupIdx === i} onClick={() => setSetupIdx(setupIdx === i ? null : i)}
              title={setupIdx === i ? '新工作区先运行这条命令装依赖；它不算检查结果。点一下取消' : '新工作区先运行（装依赖）：流水线的工作区是全新的，没有依赖'}
            >
              <PackageOpen size={12} />{setupIdx === i ? '先装依赖' : '装依赖'}
            </button>
            <button type="button" className="icon-btn" aria-label="删除这个检查" onClick={() => remove(i)}><X size={14} /></button>
          </div>
        ))}
        {checks.length === 0 && <Empty icon={<ListChecks size={20} />} title="还没有检查" hint="添加一个，或者让 Secure ADE 从 package.json、Cargo.toml 等文件里找出常用的。" />}
      </div>
      {/* a core before step 6 says nothing of evidence: the section is not shown */}
      {checks.length > 0 && preview && (
        <ProjectEvidence
          project={project} checks={checks} turnChecks={turnChecks} gate={stopGate} budget={budget} preview={preview} progress={progress}
          onTurnChecks={setTurnChecks} onGate={setStopGate} onBudget={setBudget} onChecked={() => void loadPreview()} onError={onError}
        />
      )}
      <div className="ck-bar">
        <button type="button" className="btn ghost" onClick={() => add()}><Plus size={14} />添加检查</button>
        <button type="button" className="btn ghost" onClick={discover}><ScanSearch size={14} />从项目文件发现</button>
        <span className="grow" />
        {dirty && <span className="dim small">有未保存的修改</span>}
        <button type="button" className="btn primary" disabled={!dirty || busy} onClick={save}>保存</button>
      </div>
      {sugg && (
        <div className="found">
          <div className="found-head">{sugg.length ? `在项目文件里发现 ${sugg.length} 个常用命令，点一下加入（保存后生效）` : '没有发现常用命令'}<span className="grow" /><button type="button" className="icon-btn" aria-label="关闭" onClick={() => setSugg(null)}><X size={13} /></button></div>
          <div className="found-list">
            {sugg.map((c) => {
              const has = checks.some((x) => x.id === c.id || x.command === c.command);
              return <button type="button" key={c.id} className={`fchip ${has ? 'in' : ''}`} disabled={has} onClick={() => add(c)}>{has ? '✓ ' : '+ '}{c.command}</button>;
            })}
          </div>
        </div>
      )}
      <div className="danger-zone">
        <div>
          <b>从 Secure ADE 移除这个项目</b>
          <p className="set-desc">会删除它的记忆和交接记录。文件夹和里面的文件不会动。</p>
        </div>
        {confirm
          ? <><button type="button" className="btn ghost" onClick={() => setConfirm(false)}>取消</button><button type="button" className="btn danger-ghost" onClick={() => api.deleteProject(project.id).then(onRemoved).catch((e) => onError(String(e)))}><Trash2 size={13} />确认移除</button></>
          : <button type="button" className="btn danger-ghost" onClick={() => setConfirm(true)}><Trash2 size={13} />移除项目</button>}
      </div>
      {project.checks.length > 0 && !dirty && <div className="dim small ck-foot"><Badge tone="ok">生效中</Badge> 新任务的权限清单会列出这些检查</div>}
    </div>
  );
}
