// Right-hand inspector: what waits on you (tool approvals and memory proposals), live network
// egress, and the audit chain. Docked beside the content, or, where the pipeline views need the
// width (layout.ts), tucked into the title bar's badge button and opened as a floating layer.
import { ArrowDownLeft, ArrowUpRight, Ban, Check, ChevronRight, Fingerprint, Globe, Hand, Link2, Network, Pin, ShieldCheck, Sparkles, Split, Workflow, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { FOCUSABLE, menuStep, wrapFocus } from '../focus';
import { api, reveal, type Memory, type PermissionEvent, type Project, type ProviderInfo, type Status, type VerifyReport } from '../api';
import { knownAction } from '../call';
import { CONTROLS_DEFAULT } from '../controls';
import { useI18n } from '../i18n/react';
import { INSPECTOR_PROPOSALS_SHOWN } from '../layout';
import { providerName } from '../providers';
import { factItems, groupPhase, laneName, runPhase, shownName, whyText, type RunItem } from '../runinfo';
import { ApprovalCard } from './Approval';
import { AgentTag, InspectorQuestionCard, NetModelRow, ToolLook, WorkflowApproval } from './Controls';
import { FactLine } from './Facts';
import { ProposalCard } from './Memory';
import { NET_KINDS, type NetRow, type QuestionWait, type TaskView } from '../state';
import { Badge, Empty } from '../ui';
import { clock } from '../util';

type Seg = 'approvals' | 'net' | 'audit';
const SEGS: Seg[] = ['approvals', 'net', 'audit'];

export function Inspector(p: {
  approvals: (PermissionEvent & { t: number })[]; proposals: Memory[]; projects: Project[]; net: NetRow[]; status: Status | null; tasks: Record<string, TaskView>;
  /** AskUserQuestion calls that wait: a card each, answered in the task (controls-spec §8.4). */
  questions: QuestionWait[];
  /** Pipeline runs waiting on the user; a best-of-2 group once. */
  runs: RunItem[]; providers: ProviderInfo[]; onOpenRun: (id: string) => void; onOpenGroup: (id: string) => void;
  /** The view beside a docked inspector already lists the waiting runs (Home's 等你决定 strip):
   *  they are counted here, not shown twice side by side (AU-7). */
  runsShownBeside?: boolean;
  taskId: string | null; onOpenTask: (id: string, card?: boolean) => void; onOpenProject: (id: string, tab?: 'memory') => void; onError: (m: string) => void; onAuditChanged: () => void;
  /** docked: a column beside the content. overlay: a floating layer over it. closed: only the title bar's badge button shows. */
  mode: 'docked' | 'overlay' | 'closed';
  /** 固定: keep it docked where it would tuck away. Absent where that changes nothing. */
  pin?: { on: boolean; set: (on: boolean) => void };
  onClose: () => void;
  /** Changes when focus should move into the inspector (the shortcut, or the overlay opening). */
  focusKey: number;
  /** 查看并决定 under the 审批 button (App.tsx): the approval it named, asked for at `n`. The inspector
   *  opens on 审批, brings that card into view, marks it and puts the focus on its first control, which
   *  is never 允许 (W2). */
  ask?: { id: string; n: number };
}) {
  const [seg, setSeg] = useState<Seg>('approvals');
  const root = useRef<HTMLElement>(null);
  const focused = useRef(p.focusKey);
  const overlay = p.mode === 'overlay';
  useEffect(() => {
    if (p.mode === 'closed' || focused.current === p.focusKey) return;
    focused.current = p.focusKey;
    root.current?.querySelector<HTMLElement>('.segmented button.on')?.focus();
  }, [p.focusKey, p.mode]);
  // The approval the note named: on its tab, in view, marked, its first control focused, once per ask
  // (coming back to 审批 later leaves the focus where the user puts it).
  const [named, setNamed] = useState<{ id: string; n: number } | null>(null);
  const shownAsk = useRef(0);
  const placed = useRef(0);
  useEffect(() => {
    if (!p.ask || p.mode === 'closed' || shownAsk.current === p.ask.n) return;
    shownAsk.current = p.ask.n;
    setSeg('approvals');
    setNamed(p.ask);
  }, [p.ask, p.mode]);
  useEffect(() => {
    if (!named || seg !== 'approvals' || placed.current === named.n) return;
    const card = [...(root.current?.querySelectorAll<HTMLElement>('[data-request]') ?? [])].find((x) => x.dataset.request === named.id);
    if (!card) return;
    placed.current = named.n;
    // Its head at the top: a tall card (a long write) is read from what it is, and the focus is in sight.
    card.scrollIntoView({ block: 'start' });
    // Every card's head holds its task's button before any answer, so the first control is never 允许.
    const first = [...card.querySelectorAll<HTMLElement>(FOCUSABLE)].find((x) => x.offsetParent !== null);
    (first ?? card).focus({ preventScroll: true });
  }, [named, seg]);
  const { onClose } = p;
  useEffect(() => {
    if (!overlay) return;
    const k = (e: KeyboardEvent) => {
      const own = root.current;
      // A dialog opened on top (settings, the palette, a handoff packet) takes its keys first (AU-8).
      const top = [...document.querySelectorAll('[aria-modal="true"]')].some((d) => d !== own);
      if (!own || top || e.defaultPrevented || e.isComposing) return;
      if (e.key === 'Escape') {
        // Esc in a text field (a memory proposal being edited) leaves the field first: nothing typed is lost.
        const t = e.target;
        if (t instanceof HTMLElement && own.contains(t) && (t.matches('input, textarea') || t.isContentEditable)) { t.blur(); own.focus(); return; }
        onClose();
        return;
      }
      // The overlay is modal for the keyboard as it is for the pointer: Tab stays inside it.
      if (e.key === 'Tab') {
        const items = [...own.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
        const active = document.activeElement instanceof HTMLElement && own.contains(document.activeElement) ? document.activeElement : null;
        const to = wrapFocus(items, active, e.shiftKey);
        if (to) { e.preventDefault(); to.focus(); }
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [overlay, onClose]);
  if (p.mode === 'closed') return null;
  const pending = p.approvals.length + p.questions.length + p.proposals.length + p.runs.length;
  const blocked = p.net.filter((n) => n.kind === 'rejected' || (n.kind === 'connect' && n.decision !== 'allow')).length;
  // The tabs are one stop for Tab; the arrows, Home and End move between them (AU-8).
  const tab = (id: Seg) => ({ type: 'button' as const, role: 'tab', 'aria-selected': seg === id, tabIndex: seg === id ? 0 : -1, className: seg === id ? 'on' : '', onClick: () => setSeg(id) });
  const tabKeys = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const key = e.key === 'ArrowRight' ? 'ArrowDown' : e.key === 'ArrowLeft' ? 'ArrowUp' : e.key;
    const next = menuStep(SEGS.indexOf(seg), key, SEGS.length);
    if (next == null) return;
    e.preventDefault();
    setSeg(SEGS[next]);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <>
      {/* A click outside closes it, and the focus goes back to the title bar's button, never to the page (AU-8). */}
      {overlay && <div className="insp-scrim" onMouseDown={(e) => { e.preventDefault(); onClose(); }} />}
      <aside ref={root} className={`inspector ${overlay ? 'overlay glass' : ''}`} role={overlay ? 'dialog' : undefined} aria-modal={overlay ? true : undefined} tabIndex={overlay ? -1 : undefined} aria-label="审批、网络和审计">
        <div className="insp-head">
          <div className="segmented" role="tablist" onKeyDown={tabKeys}>
            <button {...tab('approvals')}><Hand size={13} />审批{pending > 0 && <span className="count attn">{pending}</span>}</button>
            <button {...tab('net')}><Network size={13} />网络{blocked > 0 && <span className="count block">{blocked}</span>}</button>
            <button {...tab('audit')}><Link2 size={13} />审计</button>
          </div>
          {p.pin && (
            <button
              type="button" className={`icon-btn insp-pin ${p.pin.on ? 'on' : ''}`} aria-pressed={p.pin.on}
              aria-label={p.pin.on ? '取消固定' : '固定在侧边'} title={p.pin.on ? '取消固定：窄窗口里收成标题栏上的按钮' : '固定在侧边：窄窗口里也一直显示'}
              onClick={() => p.pin!.set(!p.pin!.on)}
            ><Pin size={14} /></button>
          )}
          {overlay && <button type="button" className="icon-btn" aria-label="关闭" title="关闭（Esc）" onClick={() => onClose()}><X size={15} /></button>}
        </div>
        <div className="insp-body" role="tabpanel">
          {seg === 'approvals' && <Approvals {...p} named={named?.id ?? null} />}
          {seg === 'net' && <NetTimeline net={p.net} tasks={p.tasks} taskId={p.taskId} providers={p.providers} />}
          {seg === 'audit' && <Audit status={p.status} onError={p.onError} onChanged={p.onAuditChanged} />}
        </div>
      </aside>
    </>
  );
}

function Approvals({ approvals, questions, proposals, projects, tasks, runs: all, providers, runsShownBeside, named, onOpenRun, onOpenGroup, onOpenTask, onOpenProject, onError }: {
  approvals: (PermissionEvent & { t: number })[]; questions: QuestionWait[]; proposals: Memory[]; projects: Project[]; tasks: Record<string, TaskView>;
  runs: RunItem[]; providers: ProviderInfo[]; runsShownBeside?: boolean; onOpenRun: (id: string) => void; onOpenGroup: (id: string) => void;
  /** The request the note under 审批 sent the user to: its card is marked. */
  named: string | null;
  onOpenTask: (id: string, card?: boolean) => void; onOpenProject: (id: string, tab?: 'memory') => void; onError: (m: string) => void;
}) {
  const { t } = useI18n();
  // Beside Home's 等你决定 strip the same runs are not listed again (AU-7): only counted.
  const runs = runsShownBeside ? [] : all;
  const beside = runsShownBeside ? all.length : 0;
  if (!approvals.length && !questions.length && !proposals.length && !all.length) {
    return <Empty icon={<ShieldCheck size={20} />} title="没有等你决定的事" hint="策略之外的操作、agent 提议的记忆和跑完的流水线会停在这里；它们会一直等，不会自己继续。" />;
  }
  const shown = proposals.slice(0, INSPECTOR_PROPOSALS_SHOWN);
  return (
    <div className="approvals">
      {/* What blocks a running agent comes first (AU-2): a finished pipeline or a memory proposal waits without holding anything up. */}
      {approvals.length > 0 && (proposals.length > 0 || runs.length > 0) && <div className="insp-label">操作 · {approvals.length}</div>}
      {approvals.map((a) => {
        const task = <button type="button" className="ac-task" onClick={() => onOpenTask(a.task_id)}>{shownName(tasks[a.task_id]?.name ?? a.task_id)}</button>;
        // who asked, when an agent did: from what the core checked, never a name the model chose; a line of its own
        const who = a.agent ? <div className="ac-who"><AgentTag agent={a.agent} /></div> : undefined;
        // A Workflow call the core offers 「本任务内都允许」 for: the same card as in the task (§8.4), under the call's look.
        if (a.offer === 'workflows') {
          const head = <><div className="ac-top"><span className="ac-tool ctl-ac-tool"><ToolLook action={a.action ? knownAction(a.action) : null} name={a.tool} /></span><span className="grow" />{task}</div>{who}</>;
          return <InspectorWorkflow key={a.request_id} a={a} head={head} maxAgents={(tasks[a.task_id]?.manifest?.controls ?? CONTROLS_DEFAULT).max_agents} onError={onError} />;
        }
        // The whole call, from the event the core judged (GP-07), drawn by its class (runtime-spec §8.5): never one field of it.
        return <ApprovalCard key={a.request_id} p={a} onError={onError} foot={<span className="dim mono">{clock(a.t)}</span>} named={named === a.request_id} head={who} aside={task} />;
      })}
      {/* A question blocks its agent as an approval does; it is answered in the task, where the card has room. */}
      {questions.map((q) => (
        <InspectorQuestionCard key={q.request_id} questions={q.questions} taskName={tasks[q.task_id]?.name ?? q.task_id} onOpen={() => onOpenTask(q.task_id, true)} />
      ))}
      {beside > 0 && <div className="insp-label"><Workflow size={11} />流水线 · {beside}<span className="dim">在左边的「等你决定」里</span></div>}
      {runs.length > 0 && <div className="insp-label"><Workflow size={11} />流水线 · {runs.length}</div>}
      {runs.map((x) => {
        if (x.t === 'group') {
          const gp = groupPhase(x.lanes);
          const first = x.lanes[0];
          return (
            <button type="button" key={x.id} className="runcard" onClick={() => onOpenGroup(x.id)}>
              <div className="ac-top">
                <span className="step-ic k-plan"><Split size={13} /></span>
                <span className="ac-tool">{gp.label}</span>
                <span className="grow" />
                <span className="rnc-proj">{projects.find((p) => p.id === first.project)?.name}</span>
                <ChevronRight size={13} className="dim" />
              </div>
              <div className="rnc-name">{shownName(first.name)}<span className="rnc-b2">二选一</span></div>
              {x.lanes.map((r) => (
                <div key={r.id} className="rnc-lane">
                  <b className={`lbadge xs lane-${laneName(r.lane).toLowerCase()}`}>{laneName(r.lane)}</b>
                  <FactLine facts={factItems(r, (id) => providerName(providers, id))} className="rnc-facts" />
                </div>
              ))}
            </button>
          );
        }
        const r = x.run;
        const ph = runPhase(r);
        const why = r.state.kind === 'needs_you' ? r.state.why : null;
        return (
          <button type="button" key={r.id} className="runcard" onClick={() => onOpenRun(r.id)}>
            <div className="ac-top">
              <span className="step-ic k-plan"><Workflow size={13} /></span>
              <span className="ac-tool">{ph.label}</span>
              <span className="grow" />
              <span className="rnc-proj">{projects.find((x) => x.id === r.project)?.name}</span>
              <ChevronRight size={13} className="dim" />
            </div>
            <div className="rnc-name">{shownName(r.name)}</div>
            {/* One line, never a failed command's output (that is on the run's own page), clamped (UI-15). */}
            {why && why.kind !== 'plan_approval'
              ? <div className="rnc-fact">{why.kind === 'blocked' ? t('ev.needs.blocked.title') : reveal(whyText(why))[0]}</div>
              : <FactLine facts={factItems(r, (id) => providerName(providers, id))} className="rnc-facts" />}
          </button>
        );
      })}
      {proposals.length > 0 && <div className="insp-label">记忆提议 · {proposals.length}<span className="grow" />{proposals.length > shown.length && <button type="button" className="linkbtn" onClick={() => onOpenProject(proposals[0].project ?? '', 'memory')}>全部</button>}</div>}
      {shown.map((m) => (
        <ProposalCard key={m.id} m={m} projectName={projects.find((x) => x.id === m.project)?.name} onError={onError} onOpenTask={tasks[m.source.task_id ?? ''] ? onOpenTask : undefined} />
      ))}
    </div>
  );
}

/** A Workflow approval in the inspector: who asked and which task in its head, then the workflow card
 *  with its three answers (controls-spec §8.4). The wrapper carries the request for 查看并决定 (W2). */
function InspectorWorkflow({ a, head, maxAgents, onError }: { a: PermissionEvent; head: ReactNode; maxAgents: number; onError: (m: string) => void }) {
  const { err } = useI18n();
  const [busy, setBusy] = useState(false);
  const answer = (allow: boolean, remember = false) => {
    setBusy(true);
    api.respond(a.task_id, a.request_id, allow, remember).catch((e) => onError(err(e))).finally(() => setBusy(false));
  };
  return (
    <div className="acard ctl-iwf" data-request={a.request_id}>
      {head}
      <WorkflowApproval
        reason={a.reason} workflow={a.workflow ?? null} script={typeof a.input.script === 'string' ? a.input.script : ''} maxAgents={maxAgents}
        busy={busy} onDeny={() => answer(false)} onOnce={() => answer(true)} onAlways={() => answer(true, true)}
      />
    </div>
  );
}

function NetTimeline({ net: all, tasks, taskId, providers }: { net: NetRow[]; tasks: Record<string, TaskView>; taskId: string | null; providers: ProviderInfo[] }) {
  // a reason in code form (net.gw.paused, the hold after an interrupt) is said from the catalog; an older sentence as it is
  const { msg } = useI18n();
  const [scope, setScope] = useState<'task' | 'all'>(taskId ? 'task' : 'all');
  const [onlyBlocked, setOnlyBlocked] = useState(false);
  // M5.0: a kind of event this list does not know (a newer core's) is not listed
  const net = all.filter((n) => NET_KINDS.has(n.kind));
  const rows = net.filter((n) => {
    if (scope === 'task' && taskId && n.task_id !== taskId) return false;
    if (onlyBlocked) return n.kind === 'rejected' || (n.kind === 'connect' && n.decision !== 'allow');
    return true;
  });
  const modelCalls = net.filter((n) => n.kind === 'model' && (scope === 'all' || n.task_id === taskId));
  const up = modelCalls.reduce((s, n) => s + (n.kind === 'model' ? n.bytes_up : 0), 0);
  const down = modelCalls.reduce((s, n) => s + (n.kind === 'model' ? n.bytes_down : 0), 0);
  return (
    <div className="net">
      <div className="net-filters">
        <div className="seg sm">
          <button type="button" className={scope === 'task' ? 'on' : ''} disabled={!taskId} onClick={() => setScope('task')}>此任务</button>
          <button type="button" className={scope === 'all' ? 'on' : ''} onClick={() => setScope('all')}>全部</button>
        </div>
        <button type="button" className={`fchip ${onlyBlocked ? 'on' : ''}`} onClick={() => setOnlyBlocked((v) => !v)}><Ban size={12} />只看拦截</button>
      </div>
      <div className="net-stats">
        <div><span className="dim">模型请求</span><b>{modelCalls.length}</b></div>
        <div><span className="dim"><ArrowUpRight size={11} />上行</span><b>{kb(up)}</b></div>
        <div><span className="dim"><ArrowDownLeft size={11} />下行</span><b>{kb(down)}</b></div>
      </div>
      {!rows.length && <Empty icon={<Globe size={20} />} title="还没有网络活动" hint="agent 的所有出站连接都经过本机网关，每一次都会记录在这里。" />}
      <div className="tl">
        {rows.map((n) => {
          const bad = n.kind === 'rejected' || (n.kind === 'connect' && n.decision !== 'allow');
          return (
            <div key={n.id} className={`tl-row ${bad ? 'bad' : n.kind === 'model' ? 'model' : 'ok'}`}>
              <span className="tl-dot" />
              <div className="tl-main">
                {/* a core that reads the request names its model, effort and usage (controls-spec §8.4); an older one does not */}
                {n.kind === 'model' && n.model !== undefined && (
                  <NetModelRow
                    providerName={providerName(providers, n.provider)}
                    ev={{ provider: n.provider ?? 'anthropic', model: n.model, agent: n.agent ?? null, effort: n.effort ?? null, changed: n.changed ?? [], usage: n.usage ?? null, usd: n.usd ?? null, estimated: !!n.estimated, aborted: !!n.aborted }}
                  />
                )}
                {n.kind === 'model' && n.model === undefined && <div className="tl-line"><Sparkles size={12} /><b>{n.provider ?? 'Anthropic'}</b><span className="mono dim">{n.method} {n.path}</span><span className="grow" /><Badge tone={n.status < 400 ? 'ok' : 'block'}>{n.status}</Badge></div>}
                {n.kind === 'model' && <div className="tl-sub mono">{n.model !== undefined && <Badge tone={n.status < 400 ? 'ok' : 'block'}>{n.status}</Badge>}{kb(n.bytes_up)} ↑ · {kb(n.bytes_down)} ↓ · {n.ms}ms · key 已替换</div>}
                {n.kind === 'connect' && <div className="tl-line"><Globe size={12} /><b className="mono">{n.host}:{n.port}</b><span className="grow" /><Badge tone={n.decision === 'allow' ? 'ok' : 'block'}>{n.decision === 'allow' ? '放行' : '拦截'}</Badge></div>}
                {n.kind === 'connect' && n.reason && <div className="tl-sub">{n.reason}</div>}
                {n.kind === 'rejected' && <div className="tl-line"><Ban size={12} /><b className="mono">{n.what}</b><span className="grow" /><Badge tone="block">拒绝</Badge></div>}
                {n.kind === 'rejected' && <div className="tl-sub">{msg(n.reason)}</div>}
                <div className="tl-meta">{clock(n.t)}{scope === 'all' && n.task_id ? ` · ${shownName(tasks[n.task_id]?.name ?? n.task_id)}` : ''}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const kb = (b: number) => (b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`);

/** The audit head drawn as a strip of hash-derived cells: a fingerprint you can eyeball for change. */
function HashStrip({ hash }: { hash: string }) {
  const cells = (hash || '0'.repeat(64)).slice(0, 48).match(/.{2}/g) ?? [];
  return (
    <div className="hashstrip">
      {cells.map((h, i) => {
        const v = parseInt(h, 16);
        return <span key={i} style={{ background: `oklch(${0.45 + (v % 7) * 0.05} ${0.06 + (v % 5) * 0.02} ${170 + (v / 255) * 130})` }} />;
      })}
    </div>
  );
}

function Audit({ status, onError, onChanged }: { status: Status | null; onError: (m: string) => void; onChanged: () => void }) {
  const [report, setReport] = useState<VerifyReport | null>(null);
  const [busy, setBusy] = useState(false);
  const verify = () => {
    setBusy(true);
    api.verifyAudit().then((r) => { setReport(r); onChanged(); }).catch((e) => onError(String(e))).finally(() => setBusy(false));
  };
  return (
    <div className="audit">
      <div className="audit-card">
        <div className="audit-top">
          <Fingerprint size={16} />
          <div>
            <div className="audit-n">{status?.audit_entries ?? 0}<span> 条记录</span></div>
            <div className="dim">每条都包含上一条的 SHA-256，改动任何一条都会让后面全部对不上</div>
          </div>
        </div>
        <HashStrip hash={status?.audit_head ?? ''} />
        <div className="mono head-hash">{status?.audit_head ? `${status.audit_head.slice(0, 16)}…${status.audit_head.slice(-8)}` : '—'}</div>
        <button type="button" className="btn primary wide" disabled={busy} onClick={verify}>{busy ? <span className="spin sm" /> : <ShieldCheck size={14} />}校验完整链</button>
        {report && (
          <div className={`verify ${report.ok ? 'ok' : 'bad'}`}>
            {report.ok ? <Check size={14} /> : <Ban size={14} />}
            {report.ok ? `完整：${report.entries} 条记录全部校验通过` : `第 ${report.broken_at_line} 行断链：${report.problem}`}
          </div>
        )}
      </div>
      <div className="audit-list">
        <div className="io-label">记录什么</div>
        <ul>
          <li>每个工具调用的策略判定，以及你的审批</li>
          <li>每一次网络连接与模型请求（只记元数据，不记内容）</li>
          <li>任务的创建、启动、停止和退出</li>
        </ul>
        <div className="dim small audit-path">位置：{status?.data_dir}\audit.jsonl</div>
      </div>
    </div>
  );
}
