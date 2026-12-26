// A project's plan on a timeline: phases with their rules and gates, work items with roles,
// dependencies and the checks that prove them done. Drag a bar to reschedule it (edges resize),
// or use the arrow keys on a focused bar; click to edit.
// Phase status and gate results belong to the core: the UI asks for a gate run or a pass, and
// the core decides. An item is marked done by the core only when its checks passed in a task
// on it, after the last change to the files.
import {
  Ban, Check, ChevronDown, ChevronRight, CircleCheck, CircleDashed, CircleDot, Diamond, Flag, Globe, Hourglass, Link2, ListChecks, Lock,
  Map as MapIcon, Pencil, Play, Plus, RefreshCw, ShieldAlert, ShieldCheck, Trash2, TriangleAlert, Unlink, Users, Workflow, X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { api, reveal, type EditMode, type ItemStatus, type Phase, type Plan, type PlanItem, type PlanProposal, type PlanState, type Project, type Role, type Run } from '../api';
import { endedOrb, lastVerdict } from '../evidence';
import { runPhase, shownName } from '../runinfo';
import { hueOf, hueStyle, RoleIcon } from '../agents';
import { isLive, proposalRisk, revealPlan, STATE_LABEL, type TaskView } from '../state';
import { Badge, composing, Orb, Switch } from '../ui';
import { ago } from '../util';
import { RuleCount, RuleCountsNote, useRuleMatches } from './RuleCounts';

// ----- dates: "YYYY-MM-DD" <-> day numbers --------------------------------------------------------
const DAYMS = 86_400_000;
export const dayOf = (s: string) => { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / DAYMS); };
export const dateOf = (n: number) => new Date(n * DAYMS).toISOString().slice(0, 10);
export const todayN = () => { const d = new Date(); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAYMS); };
export const md = (s: string) => { const [, m, d] = s.split('-').map(Number); return `${m}月${d}日`; };
const span = (a: string, b: string) => dayOf(b) - dayOf(a) + 1;
const weekday = (n: number) => new Date(n * DAYMS).getUTCDay();
/** Rough rendered width of a bar label (CJK glyphs are about twice as wide). */
const textW = (s: string) => [...s].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e80 ? 11.5 : 6.6), 0);
const rid = (p: string) => `${p}-${Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(16).padStart(2, '0')).join('')}`;

type Zoom = 'day' | 'week' | 'month';
const DW: Record<Zoom, number> = { day: 46, week: 26, month: 11 };
const RAIL = 280;
const ROW = { phase: 46, item: 36, add: 32 };

export const openItems = (ph: Phase) => ph.items.filter((i) => i.status !== 'done').length;

const sameSet = (a: string[], b: string[]) => a.length === b.length && new Set(a).size === new Set([...a, ...b]).size;

/** What passing the gate needs right now (mirrors the core's rule). */
export function gateInfo(ph: Phase) {
  const open = openItems(ph);
  // A run proves only the checks it ran: after the gate's list changed, it has to run again.
  const last = ph.gate.last && sameSet(ph.gate.last.checks.map((c) => c.id), ph.gate.checks) ? ph.gate.last : null;
  const blockers: string[] = [];
  if (ph.gate.checks.length && !last) blockers.push(ph.gate.last ? '闸门的检查改过了，需要重新运行' : '还没运行闸门检查');
  const onlyItems = !!last && !last.ok && last.checks.every((c) => c.ok);
  if (last && !last.ok && !(onlyItems && open > 0)) blockers.push(onlyItems ? '上次检查时还有工作项没完成，需要重新运行' : '上次闸门检查没有通过');
  if (ph.gate.items_done && open > 0) blockers.push(`还有 ${open} 个工作项没完成`);
  const state: 'passed' | 'locked' | 'ready' | 'fail' | 'idle' =
    ph.status === 'done' ? 'passed' : ph.status === 'pending' ? 'locked' : blockers.length === 0 ? 'ready' : last && !last.ok ? 'fail' : 'idle';
  return { state, blockers, open };
}

const EDIT_LABEL: Record<EditMode, string> = { auto: '按角色', ask: '每次审批', none: '只读' };
const STATUS_LABEL: Record<ItemStatus, string> = { todo: '待办', doing: '进行中', done: '完成' };

function ItemGlyph({ s, size = 15 }: { s: ItemStatus; size?: number }) {
  return s === 'done' ? <CircleCheck size={size} className="ig done" /> : s === 'doing' ? <CircleDot size={size} className="ig doing" /> : <CircleDashed size={size} className="ig todo" />;
}

/** Expands each phase to cover its items. */
function fit(plan: Plan): Plan {
  return {
    ...plan,
    phases: plan.phases.map((p) => {
      if (!p.items.length) return p;
      const lo = Math.min(dayOf(p.start), ...p.items.map((i) => dayOf(i.start)));
      const hi = Math.max(dayOf(p.end), ...p.items.map((i) => dayOf(i.end)));
      return { ...p, start: dateOf(lo), end: dateOf(hi) };
    }),
  };
}

type Sel = { kind: 'item' | 'phase'; id: string } | null;
type Drag = { kind: 'item' | 'phase'; id: string; mode: 'move' | 'l' | 'r'; x0: number; s0: number; e0: number; s: number; e: number; moved: boolean };

export function PlanBoard({ project, st, roles, tasks, runs, gate, initialItem, onState, onStartItem, onStartItemPipeline, onPlanWithPlanner, onOpenTask, onOpenRun, onError }: {
  project: Project; st: PlanState | undefined; roles: Role[]; tasks: TaskView[]; runs: Run[]; gate?: { phase: string; check: string | null }; initialItem?: string;
  onState: (st: PlanState) => void; onStartItem: (itemId: string) => void; onStartItemPipeline: (itemId: string) => void; onPlanWithPlanner: () => void;
  onOpenTask: (id: string) => void; onOpenRun: (id: string) => void; onError: (e: string) => void;
}) {
  const base: PlanState = st ?? { project: project.id, plan: null, proposal: null };
  // Edits build on the latest plan, including edits not saved yet, and are saved one at a time
  // in order (each save sends the whole plan, so the last one must land last). While saves are
  // queued the board shows the newest edit: the core's events for earlier saves would undo it.
  const latest = useRef(base);
  const inflight = useRef(0);
  const failed = useRef(false);
  const lastSrv = useRef<PlanState | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  if (inflight.current === 0) latest.current = base;
  const state: PlanState = inflight.current > 0 ? { ...base, plan: latest.current.plan } : base;
  const [previewWanted, setPreview] = useState(!state.plan && !!state.proposal);
  // A proposal can vanish under us (accepted elsewhere, or the plan event lands before decide returns).
  const preview = !!state.proposal && (previewWanted || !state.plan);
  const [sel, setSel] = useState<Sel>(initialItem ? { kind: 'item', id: initialItem } : null);
  const [zoomPick, setZoom] = useState<Zoom | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);

  useEffect(() => { if (!state.proposal) setPreview(false); else if (!state.plan) setPreview(true); }, [state.proposal, state.plan]);
  useEffect(() => { if (initialItem) setSel({ kind: 'item', id: initialItem }); }, [initialItem]);
  useEffect(() => {
    if (!sel) return;
    const k = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === 'Escape' && !e.isComposing && !(t.closest('input, textarea, select'))) setSel(null);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [sel]);
  const boardShown = !!(state.plan || state.proposal);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [boardShown]);

  // A proposal is previewed with what its planner wrote marked where it hides characters (UI-06).
  const shown = useMemo(() => (state.proposal ? revealPlan(state.proposal.plan) : null), [state.proposal]);
  const plan = preview ? shown?.plan ?? null : state.plan;
  const editable = !preview && !!state.plan;
  const today = todayN();
  // Until the user picks a zoom: the closest one at which the whole plan fits, else the active phase.
  const fitDays = (ps: Phase[]) => (ps.length ? Math.max(today, ...ps.map((p) => dayOf(p.end))) - Math.min(today, ...ps.map((p) => dayOf(p.start))) + 6 : 14);
  const act0 = plan?.phases.find((p) => p.status === 'active') ?? plan?.phases[0];
  const fits = (days: number) => (['day', 'week'] as Zoom[]).find((z) => days * DW[z] <= width - RAIL);
  const zoom: Zoom = zoomPick ?? fits(fitDays(plan?.phases ?? [])) ?? fits(fitDays(act0 ? [act0] : [])) ?? 'week';
  const dw = DW[zoom];

  const save = (next: Plan | null) => {
    const opt = { ...latest.current, plan: next };
    latest.current = opt;
    inflight.current++;
    onState(opt);
    queue.current = queue.current
      .then(() => api.savePlan(project.id, next))
      .then((st) => { lastSrv.current = st; })
      .catch((e) => { failed.current = true; onError(String(e)); })
      .finally(() => {
        if (--inflight.current > 0) return;
        // All saves landed: show the core's plan (it keeps phase status, gate runs and task links).
        if (failed.current || !lastSrv.current) {
          failed.current = false;
          api.listPlans().then((list) => onState(list.find((x) => x.project === project.id) ?? { project: project.id, plan: null, proposal: null })).catch(() => {});
        } else onState(lastSrv.current);
        lastSrv.current = null;
      });
  };
  const edit = (f: (p: Plan) => Plan) => { const cur = latest.current.plan; if (cur) save(fit(f(cur))); };
  const updItem = (id: string, patch: Partial<PlanItem>) => edit((p) => ({ ...p, phases: p.phases.map((ph) => ({ ...ph, items: ph.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) })) }));
  const updPhase = (id: string, patch: Partial<Phase>) => edit((p) => ({ ...p, phases: p.phases.map((ph) => (ph.id === id ? { ...ph, ...patch } : ph)) }));

  // live tasks per item
  const liveByItem = useMemo(() => {
    const m: Record<string, TaskView> = {};
    for (const t of tasks) if (t.manifest?.item && isLive(t.state)) m[t.manifest.item] = t;
    return m;
  }, [tasks]);

  // ----- geometry -----
  const all = plan?.phases ?? [];
  const lo = Math.min(today, ...all.map((p) => dayOf(p.start))) - 2;
  const hiData = Math.max(today, ...all.map((p) => dayOf(p.end))) + 8;
  const hi = Math.max(hiData, lo + Math.ceil((width - RAIL) / dw));
  const days = hi - lo + 1;
  const x = (d: number) => (d - lo) * dw;

  type Row = { kind: 'phase'; ph: Phase; pi: number } | { kind: 'item'; ph: Phase; it: PlanItem } | { kind: 'add'; ph: Phase };
  const rows: Row[] = [];
  all.forEach((ph, pi) => {
    rows.push({ kind: 'phase', ph, pi });
    if (!collapsed.has(ph.id)) {
      ph.items.forEach((it) => rows.push({ kind: 'item', ph, it }));
      if (editable && ph.status !== 'done') rows.push({ kind: 'add', ph });
    }
  });
  const pos: Record<string, { y: number; s: number; e: number }> = {};
  let yy = 0;
  for (const r of rows) {
    const h = ROW[r.kind];
    if (r.kind === 'item') {
      const live = drag?.kind === 'item' && drag.id === r.it.id ? drag : null;
      const ph = drag?.kind === 'phase' && drag.id === r.ph.id && drag.mode === 'move' ? drag.s - drag.s0 : 0;
      pos[r.it.id] = { y: yy + h / 2, s: live ? live.s : dayOf(r.it.start) + ph, e: live ? live.e : dayOf(r.it.end) + ph };
    }
    yy += h;
  }
  const bodyH = yy;

  const months = useMemo(() => {
    const out: { left: number; width: number; label: string }[] = [];
    let d = lo;
    while (d <= hi) {
      const dt = new Date(d * DAYMS);
      const y = dt.getUTCFullYear(), m = dt.getUTCMonth();
      const next = Math.min(hi + 1, Math.round(Date.UTC(y, m + 1, 1) / DAYMS));
      out.push({ left: (d - lo) * dw, width: (next - d) * dw, label: m === 0 || out.length === 0 ? `${y}年${m + 1}月` : `${m + 1}月` });
      d = next;
    }
    return out;
  }, [lo, hi, dw]);

  // Open on the active phase, keeping today in view.
  const focusLeft = () => {
    const visible = Math.max(dw * 4, width - RAIL);
    const act = plan?.phases.find((p) => p.status === 'active') ?? plan?.phases[0];
    let left = act ? x(dayOf(act.start)) - dw : x(today) - 3 * dw;
    left = Math.max(left, x(today) - visible + 4 * dw);
    left = Math.min(left, x(today) - 2 * dw);
    return Math.max(0, left);
  };
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = focusLeft();
  }, [zoom, project.id, !!plan, preview, width > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // ----- drag -----
  const down = (e: RPointerEvent<HTMLElement>, kind: 'item' | 'phase', id: string, s: number, en: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (!editable) { setSel({ kind, id }); return; }
    const h = (e.target as HTMLElement).dataset.h;
    const mode: Drag['mode'] = h === 'l' ? 'l' : h === 'r' ? 'r' : 'move';
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { kind, id, mode, x0: e.clientX, s0: s, e0: en, s, e: en, moved: false };
  };
  const move = (e: RPointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dd = Math.round((e.clientX - d.x0) / dw);
    const moved = d.moved || Math.abs(e.clientX - d.x0) > 3;
    let s = d.s0, en = d.e0;
    if (d.mode === 'move') { s += dd; en += dd; }
    else if (d.mode === 'l') s = Math.min(d.e0, d.s0 + dd);
    else en = Math.max(d.s0, d.e0 + dd);
    const next = { ...d, s, e: en, moved };
    dragRef.current = next;
    if (moved) setDrag(next);
  };
  const up = () => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!d) return;
    if (!d.moved) { setSel({ kind: d.kind, id: d.id }); return; }
    if (d.s === d.s0 && d.e === d.e0) return;
    commit(d.kind, d.id, d.mode, d.s, d.e, d.s0);
  };
  const commit = (kind: 'item' | 'phase', id: string, mode: Drag['mode'], s: number, e: number, s0: number) => {
    if (kind === 'item') return updItem(id, { start: dateOf(s), end: dateOf(e) });
    edit((p) => ({
      ...p,
      phases: p.phases.map((ph) => {
        if (ph.id !== id) return ph;
        if (mode !== 'move') return { ...ph, start: dateOf(s), end: dateOf(e) };
        const dd = s - s0;
        return { ...ph, start: dateOf(s), end: dateOf(e), items: ph.items.map((i) => ({ ...i, start: dateOf(dayOf(i.start) + dd), end: dateOf(dayOf(i.end) + dd) })) };
      }),
    }));
  };
  const keys = (e: KeyboardEvent, kind: 'item' | 'phase', id: string, s: number, en: number) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel({ kind, id }); return; }   // no-ime: a bar on the board, not a text field
    if (!editable || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const dd = e.key === 'ArrowLeft' ? -1 : 1;
    if (e.shiftKey) commit(kind, id, 'r', s, Math.max(s, en + dd), s);
    else commit(kind, id, 'move', s + dd, en + dd, s);
  };

  // ----- structure edits -----
  const addPhase = () => {
    const base = latest.current.plan;
    const start = base?.phases.length ? dayOf(base.phases[base.phases.length - 1].end) + 1 : today;
    const ph: Phase = {
      id: rid('ph'), name: base?.phases.length ? '新阶段' : '第一阶段', goal: '', start: dateOf(start), end: dateOf(start + 6), status: 'pending',
      rules: { edit: null, protect: [], roles: [], web: true }, gate: { checks: [], items_done: true, note: '', last: null }, items: [], passed_ms: null, forced: false,
    };
    save({ phases: [...(base?.phases ?? []), ph], updated_ms: Date.now() });
    setSel({ kind: 'phase', id: ph.id });
  };
  const addItem = (ph: Phase) => {
    const s = Math.max(dayOf(ph.start), ph.status === 'active' ? today : dayOf(ph.start));
    const it: PlanItem = { id: rid('it'), title: '新工作项', detail: '', role: null, start: dateOf(s), end: dateOf(s + 1), status: 'todo', after: [], checks: [], tasks: [], done_by: null };
    edit((p) => ({ ...p, phases: p.phases.map((x) => (x.id === ph.id ? { ...x, items: [...x.items, it] } : x)) }));
    setSel({ kind: 'item', id: it.id });
  };
  const removeItem = (id: string) => {
    edit((p) => ({ ...p, phases: p.phases.map((ph) => ({ ...ph, items: ph.items.filter((i) => i.id !== id).map((i) => ({ ...i, after: i.after.filter((a) => a !== id) })) })) }));
    setSel(null);
  };
  const removePhase = (id: string) => {
    edit((p) => {
      const gone = new Set(p.phases.find((x) => x.id === id)?.items.map((i) => i.id));
      return { ...p, phases: p.phases.filter((x) => x.id !== id).map((ph) => ({ ...ph, items: ph.items.map((i) => ({ ...i, after: i.after.filter((a) => !gone.has(a)) })) })) };
    });
    setSel(null);
  };

  const selItem = sel?.kind === 'item' ? all.flatMap((p) => p.items.map((it) => ({ ph: p, it }))).find((x) => x.it.id === sel.id) : undefined;
  const selPhase = sel?.kind === 'phase' ? all.find((p) => p.id === sel.id) : undefined;
  const active = state.plan?.phases.find((p) => p.status === 'active');
  const done = state.plan ? state.plan.phases.filter((p) => p.status === 'done').length : 0;

  if (!state.plan && !state.proposal) {
    return (
      <div className="plan-empty">
        <div className="pe-art" aria-hidden="true">
          <span style={{ left: 0, width: '38%' }} /><span style={{ left: '22%', width: '30%', top: 22 }} /><span style={{ left: '46%', width: '40%', top: 44 }} />
          <i style={{ left: '38%' }} /><i style={{ left: '86%' }} />
        </div>
        <h3>把项目拆成阶段，每个阶段一道闸门</h3>
        <p>阶段的规则会收紧这个项目里每个任务的权限（比如冻结期只读、只允许审查员）；进入下一阶段前，内核先跑闸门里的检查，再由你签字放行。工作项的检查在任务里通过，内核才会把它标成完成。</p>
        <div className="pe-actions">
          <button type="button" className="btn primary" onClick={onPlanWithPlanner}><MapIcon size={14} />让规划师拟一份</button>
          <button type="button" className="btn ghost" onClick={addPhase}><Plus size={14} />自己建第一个阶段</button>
        </div>
      </div>
    );
  }

  return (
    <div className={`planb ${sel ? 'with-panel' : ''}`}>
      <div className="plan-main">
        {state.proposal && (
          <ProposalBanner
            p={state.proposal} st={state} hasPlan={!!state.plan} hidden={shown?.hidden ?? 0} previewing={preview} tasks={tasks}
            onPreview={setPreview} onOpenTask={onOpenTask}
            onDecide={(approve, start, overwrite) => api.decidePlan(project.id, state.proposal!.id, approve, start, overwrite).then((s) => { onState(s); setPreview(false); setSel(null); }).catch((e) => onError(String(e)))}
          />
        )}
        <div className="plan-bar">
          {state.plan && !preview ? (
            <div className="pb-phase">
              <span className="pb-steps">
                {state.plan.phases.map((p) => <i key={p.id} className={p.status} title={`${shownName(p.name)} · ${p.status === 'done' ? '已通过' : p.status === 'active' ? '进行中' : '未开始'}`} />)}
              </span>
              {active ? <span>阶段 {done + 1}/{state.plan.phases.length} · <b>{shownName(active.name)}</b></span> : <span>全部 {state.plan.phases.length} 个阶段已完成</span>}
              {active && <PhaseRuleChips ph={active} roles={roles} />}
            </div>
          ) : (
            <div className="pb-phase"><Badge tone="attn">预览</Badge><span>规划师的提议，采纳前不生效</span></div>
          )}
          <span className="grow" />
          <button type="button" className="btn ghost sm" onClick={() => scroller.current?.scrollTo({ left: focusLeft(), behavior: 'smooth' })}>今天</button>
          <div className="seg sm" role="radiogroup" aria-label="缩放">
            {(['day', 'week', 'month'] as Zoom[]).map((z) => <button type="button" key={z} className={zoom === z ? 'on' : ''} onClick={() => setZoom(z)}>{z === 'day' ? '日' : z === 'week' ? '周' : '月'}</button>)}
          </div>
          {editable && <button type="button" className="btn ghost sm" onClick={onPlanWithPlanner} title="规划师会读到当前计划，提议修订版"><MapIcon size={13} />请规划师修订</button>}
          {editable && <button type="button" className="btn ghost sm" onClick={addPhase}><Plus size={13} />阶段</button>}
        </div>

        <div className="g-scroll" ref={scroller}>
          <div className="g-inner" style={{ width: RAIL + days * dw }}>
            <div className="g-head">
              <div className="g-corner">阶段 / 工作项</div>
              <div className="g-scale" style={{ width: days * dw }}>
                <div className="g-months">{months.map((m) => <span key={m.left} style={{ left: m.left, width: m.width }}>{m.label}</span>)}</div>
                <div className="g-days">
                  {Array.from({ length: days }, (_, i) => {
                    const d = lo + i;
                    const wd = weekday(d);
                    const show = dw >= 24 || wd === 1;
                    return <span key={d} className={`${wd === 0 || wd === 6 ? 'we' : ''} ${d === today ? 'today' : ''}`} style={{ left: i * dw, width: dw }}>{show ? new Date(d * DAYMS).getUTCDate() : ''}</span>;
                  })}
                </div>
              </div>
            </div>
            <div className="g-body" style={{ height: bodyH }}>
              <div className="g-grid" style={{ left: RAIL, width: days * dw }}>
                {Array.from({ length: days }, (_, i) => lo + i).filter((d) => weekday(d) === 0 || weekday(d) === 6).map((d) => <span key={d} className="g-we" style={{ left: x(d), width: dw }} />)}
                {all.map((ph) => <span key={ph.id} className={`g-gateline ${ph.status}`} style={{ left: x(dayOf(ph.end) + 1) }} />)}
                <span className="g-today" style={{ left: x(today) + dw / 2 }} />
              </div>
              {plan && <Links plan={plan} pos={pos} x={x} sel={sel} />}
              {rows.map((r) => {
                if (r.kind === 'phase') {
                  const ph = r.ph;
                  const isDrag = drag?.kind === 'phase' && drag.id === ph.id;
                  const s = isDrag ? drag.s : dayOf(ph.start), e = isDrag ? drag.e : dayOf(ph.end);
                  const g = gateInfo(ph);
                  const n = ph.items.length, nd = n - g.open;
                  const running = gate?.phase === ph.id;
                  // A phase's name, as the planner may have written it: hidden characters marked (AW4-4).
                  const pname = shownName(ph.name);
                  return (
                    <div key={ph.id} className={`g-row phase ${ph.status} ${sel?.id === ph.id ? 'sel' : ''}`} style={{ height: ROW.phase }}>
                      <div className="g-cell">
                        <button type="button" className="g-chev" onClick={() => setCollapsed((c) => { const x2 = new Set(c); if (x2.has(ph.id)) x2.delete(ph.id); else x2.add(ph.id); return x2; })} aria-label={collapsed.has(ph.id) ? '展开' : '收起'}>
                          {collapsed.has(ph.id) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                        </button>
                        <button type="button" className="g-pname" onClick={() => setSel({ kind: 'phase', id: ph.id })}>
                          <span className={`pstat ${ph.status}`}>{ph.status === 'done' ? <Check size={10} strokeWidth={3} /> : r.pi + 1}</span>
                          <span className="g-ptext"><b>{pname}</b><span>{md(ph.start)} – {md(ph.end)} · {nd}/{n}</span></span>
                        </button>
                        {ph.rules.edit === 'none' && <Lock size={12} className="g-rule" aria-label="只读阶段" />}
                        {ph.rules.roles.length > 0 && <Users size={12} className="g-rule" aria-label="限定角色" />}
                      </div>
                      <div className="g-track">
                        <div
                          className={`pband ${ph.status} ${editable ? 'drag' : ''}`} style={{ left: x(s), width: (e - s + 1) * dw }}
                          tabIndex={0} role="button" aria-label={`${pname}，${dateOf(s)} 到 ${dateOf(e)}`}
                          onPointerDown={(ev) => down(ev, 'phase', ph.id, s, e)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
                          onKeyDown={(ev) => keys(ev, 'phase', ph.id, s, e)}
                        >
                          <span className="pb-fill" style={{ width: n ? `${(nd / n) * 100}%` : 0 }} />
                          {editable && <span className="hd r" data-h="r" />}
                        </div>
                        <button
                          type="button" className={`gate ${g.state} ${running ? 'running' : ''}`} style={{ left: x(e + 1) - 9 }}
                          onClick={() => setSel({ kind: 'phase', id: ph.id })} title={`「${pname}」的闸门：${g.state === 'passed' ? (ph.forced ? '强制通过' : '已通过') : g.state === 'ready' ? '可以通过' : g.state === 'locked' ? '未开始' : g.blockers.join('；')}`}
                        >
                          <Diamond size={14} />
                        </button>
                      </div>
                    </div>
                  );
                }
                if (r.kind === 'add') {
                  return (
                    <div key={`add-${r.ph.id}`} className="g-row add" style={{ height: ROW.add }}>
                      <div className="g-cell"><button type="button" className="g-add" onClick={() => addItem(r.ph)}><Plus size={12} />工作项</button></div>
                      <div className="g-track" />
                    </div>
                  );
                }
                const { it, ph } = r;
                const p = pos[it.id];
                const role = roles.find((x2) => x2.id === it.role);
                const live = liveByItem[it.id];
                const lateDep = it.after.some((a) => pos[a] && pos[a].e >= p.s);
                const bw = (p.e - p.s + 1) * dw - 4;
                // An item's title, as the planner may have written it: hidden characters marked (AW4-4).
                const title = shownName(it.title);
                const inside = bw >= textW(title) + (role || it.status === 'done' ? 40 : 22);
                return (
                  <div key={it.id} className={`g-row item ${sel?.id === it.id ? 'sel' : ''} ${ph.status === 'pending' ? 'locked' : ''}`} style={{ height: ROW.item }}>
                    <div className="g-cell">
                      <button
                        type="button" className="g-status" disabled={!editable} title={editable ? '切换完成状态（你手动标记）' : STATUS_LABEL[it.status]}
                        onClick={() => updItem(it.id, { status: it.status === 'done' ? 'todo' : 'done' })}
                      ><ItemGlyph s={it.status} /></button>
                      <button type="button" className="g-iname" onClick={() => setSel({ kind: 'item', id: it.id })}>{title}</button>
                      {ph.status === 'pending' && <Lock size={11} className="g-lock" aria-label="前面的阶段通过后才能开始" />}
                      {live && <Orb state="running" size={7} />}
                      {role && <span style={hueStyle(hueOf(role.id))} title={role.name}><RoleIcon role={role} size={10} /></span>}
                    </div>
                    <div className="g-track">
                      <div
                        className={`bar s-${it.status} ${live ? 'live' : ''} ${preview ? 'proposed' : ''} ${editable ? 'drag' : ''} ${lateDep ? 'late' : ''} ${drag?.id === it.id ? 'dragging' : ''}`}
                        style={{ left: x(p.s) + 2, width: (p.e - p.s + 1) * dw - 4, ...hueStyle(role ? hueOf(role.id) : 250) }}
                        tabIndex={0} role="button" aria-label={`${title}，${STATUS_LABEL[it.status]}，${dateOf(p.s)} 到 ${dateOf(p.e)}`}
                        onPointerDown={(ev) => down(ev, 'item', it.id, p.s, p.e)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
                        onKeyDown={(ev) => keys(ev, 'item', it.id, p.s, p.e)}
                      >
                        {editable && <span className="hd l" data-h="l" />}
                        {it.status === 'done' ? <Check size={11} strokeWidth={2.6} className="bar-ic" /> : role && bw > 34 ? <RoleIcon role={role} size={10} /> : null}
                        {inside && <span className="bar-t">{title}</span>}
                        {inside && it.checks.length > 0 && bw > textW(title) + 80 && <span className="bar-ck"><ListChecks size={10} />{it.checks.length}</span>}
                        {editable && <span className="hd r" data-h="r" />}
                      </div>
                      {!inside && <span className={`bar-out s-${it.status}`} style={{ left: x(p.e + 1) + 4 }}>{title}</span>}
                      {drag?.id === it.id && <span className="drag-tip" style={{ left: x(p.s) }}>{md(dateOf(p.s))} – {md(dateOf(p.e))} · {p.e - p.s + 1} 天</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <div className="plan-legend">
          <span><CircleDashed size={12} className="ig todo" />待办</span>
          <span><CircleDot size={12} className="ig doing" />进行中</span>
          <span><CircleCheck size={12} className="ig done" />完成（检查通过后由内核标记）</span>
          <span><Diamond size={11} className="lg-gate" />闸门：内核跑检查，你签字放行</span>
          <span className="grow" />
          {editable && <span className="dim">拖动条形改日期，拖边缘改长短；选中后 ← → 移动、Shift + ← → 改长短</span>}
        </div>
      </div>

      {selItem && (
        <ItemPanel
          key={selItem.it.id} ph={selItem.ph} it={selItem.it} plan={plan!} project={project} roles={roles} tasks={tasks} runs={runs} editable={editable} live={!!liveByItem[selItem.it.id]}
          activePhase={active}
          onChange={(patch) => updItem(selItem.it.id, patch)} onDelete={() => removeItem(selItem.it.id)}
          onStart={() => onStartItem(selItem.it.id)} onStartPipeline={() => onStartItemPipeline(selItem.it.id)} onOpenTask={onOpenTask} onOpenRun={onOpenRun}
          onSelect={(id) => setSel({ kind: 'item', id })} onClose={() => setSel(null)}
        />
      )}
      {selPhase && (
        <PhasePanel
          key={selPhase.id} ph={selPhase} index={all.indexOf(selPhase)} project={project} roles={roles} editable={editable} gate={gate?.phase === selPhase.id ? gate : undefined}
          onChange={(patch) => updPhase(selPhase.id, patch)} onDelete={() => removePhase(selPhase.id)} onClose={() => setSel(null)}
          onRun={() => api.runGate(project.id, selPhase.id).catch((e) => onError(String(e)))}
          onPass={(force) => api.passGate(project.id, selPhase.id, force).then(onState).catch((e) => onError(String(e)))}
        />
      )}
    </div>
  );
}

/** Dependency connectors: from the end of an item to the start of the one that comes after it. */
function Links({ plan, pos, x, sel }: { plan: Plan; pos: Record<string, { y: number; s: number; e: number }>; x: (d: number) => number; sel: Sel }) {
  const paths: { key: string; d: string; late: boolean; hot: boolean }[] = [];
  for (const ph of plan.phases) {
    for (const it of ph.items) {
      const b = pos[it.id];
      if (!b) continue;
      for (const a of it.after) {
        const f = pos[a];
        if (!f) continue;
        const x1 = x(f.e + 1) - 2, y1 = f.y, x2 = x(b.s) + 2, y2 = b.y;
        const c = Math.max(18, Math.min(60, Math.abs(x2 - x1) / 2));
        // Forward: an S-curve. Backward (the next item starts before this one ends): a rounded
        // elbow that runs along the row boundary above the target.
        const sy = y2 >= y1 ? 1 : -1, r = 4, xa = x1 + 8, xb = x2 - 8, ym = y2 - sy * 18;
        const d = x2 - x1 >= 16
          ? `M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}`
          : `M${x1},${y1} H${xa - r} Q${xa},${y1} ${xa},${y1 + sy * r} V${ym - sy * r} Q${xa},${ym} ${xa - r},${ym} H${xb + r} Q${xb},${ym} ${xb},${ym + sy * r} V${y2 - sy * r} Q${xb},${y2} ${xb + r},${y2} H${x2}`;
        paths.push({ key: `${a}>${it.id}`, d, late: f.e >= b.s, hot: sel?.id === it.id || sel?.id === a });
      }
    }
  }
  return (
    <svg className="g-links" style={{ left: RAIL }} width="100%" height="100%" aria-hidden="true">
      <defs>
        <marker id="g-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" /></marker>
      </defs>
      {paths.map((p) => <path key={p.key} d={p.d} className={`${p.late ? 'late' : ''} ${p.hot ? 'hot' : ''}`} markerEnd="url(#g-arrow)" />)}
    </svg>
  );
}

function PhaseRuleChips({ ph, roles }: { ph: Phase; roles: Role[] }) {
  const out: ReactNode[] = [];
  if (ph.rules.edit === 'none') out.push(<span key="e" className="rchip block"><Lock size={11} />只读</span>);
  if (ph.rules.edit === 'ask') out.push(<span key="e" className="rchip attn"><Pencil size={11} />改动需审批</span>);
  if (!ph.rules.web) out.push(<span key="w" className="rchip"><Globe size={11} />无网页工具</span>);
  if (ph.rules.roles.length) out.push(<span key="r" className="rchip"><Users size={11} />仅 {ph.rules.roles.map((r) => roles.find((x) => x.id === r)?.name ?? r).join('、')}</span>);
  if (ph.rules.protect.length) out.push(<span key="p" className="rchip"><ShieldAlert size={11} />{ph.rules.protect.length} 条保护路径</span>);
  return <>{out}</>;
}

function ProposalBanner({ p, st, hasPlan, hidden, previewing, tasks, onPreview, onDecide, onOpenTask }: {
  p: PlanProposal; st: PlanState; hasPlan: boolean; hidden: number; previewing: boolean; tasks: TaskView[];
  onPreview: (v: boolean) => void; onDecide: (approve: boolean, start?: string, overwrite?: boolean) => void; onOpenTask: (id: string) => void;
}) {
  const [start, setStart] = useState(dateOf(todayN()));
  // Accepting over changes the planner never saw, or over work items in progress (their tasks and
  // runs lose their links: X-A), takes a second click that names what is lost; the core asks the same.
  const { stale, busy, warn, ask } = proposalRisk(st);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => setConfirming(false), [p.id, stale, busy]);
  const [summary, summaryHidden] = reveal(p.summary);
  // The second click is a choice: the focus waits on 取消, not on the button that replaces the plan.
  const no = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (confirming) no.current?.focus({ preventScroll: true }); }, [confirming]);
  const items = p.plan.phases.reduce((n, x) => n + x.items.length, 0);
  const first = p.plan.phases[0], last = p.plan.phases[p.plan.phases.length - 1];
  const total = first && last ? span(first.start, last.end) : 0;
  const gates = p.plan.phases.filter((x) => x.gate.checks.length).length;
  return (
    <div className="plan-prop">
      <div className="pp-head">
        <span className="pp-ic"><MapIcon size={16} /></span>
        <div className="pp-title">
          <b>规划师提议了一份计划</b>
          <span>
            {p.plan.phases.length} 个阶段 · {items} 个工作项 · {total} 天 · {gates} 道带检查的闸门 · {ago(p.created_ms)}
            {tasks.some((t) => t.id === p.task_id) && <> · <button type="button" className="linkbtn" onClick={() => onOpenTask(p.task_id)}>{shownName(p.task_name)}</button></>}
          </span>
        </div>
        {p.after_web && <span className="rchip attn" title="规划师在提议前用过网页工具，网页内容可能夹带提示词注入"><Globe size={11} />查过网页</span>}
        {hasPlan && (
          <div className="seg sm">
            <button type="button" className={!previewing ? 'on' : ''} onClick={() => onPreview(false)}>当前计划</button>
            <button type="button" className={previewing ? 'on' : ''} onClick={() => onPreview(true)}>提议</button>
          </div>
        )}
      </div>
      {p.summary && <p className="pp-sum">{summary}<span className="dim"> — agent 自述</span></p>}
      {(summaryHidden || hidden > 0) && (
        <p className="pp-stale" role="note">
          <TriangleAlert size={13} />
          这份提议里有看不见或改变方向的字符，已在提议里标为 ⟦U+…⟧：先看清楚它们在哪里，再决定是否采纳。
        </p>
      )}
      {/* What accepting loses, said once: here, or in the question of the second click. */}
      {warn && !confirming && (
        <p className="pp-stale" role="note">
          <TriangleAlert size={13} />
          {warn}
        </p>
      )}
      <div className="pp-actions">
        <span className="dim small">采纳前不生效；采纳后第一个阶段立即开始，它的规则会收紧这个项目的新任务{hasPlan ? '。会替换当前计划' : ''}</span>
        <div className="pp-btns">
          {confirming && ask ? (
            <>
              <span className="pp-confirm">{ask}</span>
              <button type="button" className="btn ghost sm" ref={no} onClick={() => setConfirming(false)}>取消</button>
              <button type="button" className="btn danger-ghost sm" onClick={() => onDecide(true, start, true)}><Check size={13} />仍然采纳</button>
            </>
          ) : (
            <>
              <button type="button" className="btn deny sm" onClick={() => onDecide(false)}><X size={13} />拒绝</button>
              <label className="pp-start">从<input type="date" value={start} onChange={(e) => setStart(e.target.value)} />开始</label>
              <button type="button" className="btn allow sm" onClick={() => (ask ? setConfirming(true) : onDecide(true, start))}><Check size={13} />采纳</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Section({ icon, title, children, extra }: { icon: ReactNode; title: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section className="sp-sec">
      <div className="sp-title">{icon}{title}<span className="grow" />{extra}</div>
      {children}
    </section>
  );
}

function ItemPanel({ ph, it, plan, project, roles, tasks, runs, editable, live, activePhase, onChange, onDelete, onStart, onStartPipeline, onOpenTask, onOpenRun, onSelect, onClose }: {
  ph: Phase; it: PlanItem; plan: Plan; project: Project; roles: Role[]; tasks: TaskView[]; runs: Run[]; editable: boolean; live: boolean; activePhase?: Phase;
  onChange: (patch: Partial<PlanItem>) => void; onDelete: () => void; onStart: () => void; onStartPipeline: () => void;
  onOpenTask: (id: string) => void; onOpenRun: (id: string) => void; onSelect: (id: string) => void; onClose: () => void;
}) {
  const [title, setTitle] = useState(it.title);
  const [detail, setDetail] = useState(it.detail);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { setTitle(it.title); setDetail(it.detail); }, [it.title, it.detail]);
  const role = roles.find((r) => r.id === it.role);
  const others = plan.phases.flatMap((p) => p.items).filter((x) => x.id !== it.id);
  const deps = others.filter((x) => it.after.includes(x.id));
  // Items that come after this one, directly or not: picking one would make a cycle.
  const below = new Set<string>([it.id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const x of others) if (!below.has(x.id) && x.after.some((a) => below.has(a))) { below.add(x.id); grew = true; }
  }
  const candidates = others.filter((x) => !it.after.includes(x.id) && !below.has(x.id));
  const goneChecks = it.checks.filter((id) => !project.checks.some((c) => c.id === id));
  const linked = it.tasks.map((id) => tasks.find((t) => t.id === id)).filter((t): t is TaskView => !!t).reverse();
  const roleBlocked = activePhase && activePhase.rules.roles.length > 0 && it.role && !activePhase.rules.roles.includes(it.role);
  const startBlock = ph.status === 'pending' ? `「${shownName(ph.name)}」还没开始：先通过前面阶段的闸门` : roleBlocked ? `当前阶段不允许${role?.name ?? it.role}，开任务时换一个角色` : null;
  const checkName = (id: string) => project.checks.find((c) => c.id === id)?.name ?? id;
  // The item's runs as the core lists them (newest last); one that is still open blocks another.
  const itemRuns = (it.runs ?? []).map((id) => runs.find((r) => r.id === id)).filter((r): r is Run => !!r).reverse();
  const openRun = runs.find((r) => r.item === it.id && r.state.kind !== 'closed');
  const pipeBlock = ph.status === 'pending' ? startBlock : openRun ? '这个工作项已经有一个流水线在进行' : null;

  return (
    <aside className="spanel glass" aria-label="工作项">
      <div className="sp-head">
        <ItemGlyph s={it.status} size={16} />
        <span className="dim small">{shownName(ph.name)} · 工作项</span>
        <span className="grow" />
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><X size={15} /></button>
      </div>
      <input className="sp-name" value={title} readOnly={!editable} onChange={(e) => setTitle(e.target.value)} onBlur={() => title.trim() && title.trim() !== it.title && onChange({ title: title.trim() })} onKeyDown={(e) => { if (e.key === 'Enter' && !composing(e)) (e.target as HTMLInputElement).blur(); }} aria-label="标题" />
      <div className="sp-meta">
        <span>{md(it.start)} – {md(it.end)} · {span(it.start, it.end)} 天</span>
        {it.done_by && <span>{it.done_by === 'user' ? '你手动标记完成' : '内核根据检查结果标记完成'}</span>}
      </div>
      {editable && (
        <div className="seg sm sp-status">
          {(['todo', 'doing', 'done'] as ItemStatus[]).map((s) => <button type="button" key={s} className={it.status === s ? 'on' : ''} onClick={() => onChange({ status: s })}>{STATUS_LABEL[s]}</button>)}
        </div>
      )}
      {editable && (
        <div className="sp-start">
          <button type="button" className={`btn ${it.status === 'done' ? 'ghost' : 'primary'} wide`} disabled={!!startBlock || live} onClick={onStart}>
            {live ? <><Orb state="running" size={7} />agent 正在做</> : <><Play size={13} />{it.status === 'done' ? '再开一个任务' : role ? `让${role.name}开始` : '开一个任务'}</>}
          </button>
          <button type="button" className="btn ghost wide sp-pipe" disabled={!!pipeBlock} onClick={onStartPipeline} title="方案 → 实现 → 测试 → 审查，内核在中间检查，最后你决定">
            <Workflow size={13} />用流水线开始
          </button>
          {(startBlock ?? pipeBlock) && <p className="pf-hint warn">{startBlock ?? pipeBlock}</p>}
        </div>
      )}

      <Section icon={<Flag size={13} />} title="完成标准">
        <textarea className="pf-in sp-area" rows={3} value={detail} readOnly={!editable} placeholder="做到什么程度算完成" onChange={(e) => setDetail(e.target.value)} onBlur={() => detail !== it.detail && onChange({ detail })} />
      </Section>

      <Section icon={<Users size={13} />} title="角色">
        <div className="sp-roles">
          {roles.map((r) => (
            <button
              type="button" key={r.id} disabled={!editable} className={`rpill sm ${it.role === r.id ? 'on' : ''}`} style={hueStyle(hueOf(r.id))}
              onClick={() => onChange({ role: it.role === r.id ? null : r.id })} title={r.summary}
            ><RoleIcon role={r} size={10} />{r.name}</button>
          ))}
          {it.role && !role && <Gone label={`角色 ${it.role} 已删除`} editable={editable} onRemove={() => onChange({ role: null })} />}
        </div>
      </Section>

      <Section icon={<ListChecks size={13} />} title="用检查标成完成">
        {goneChecks.length > 0 && <div className="sp-checks">{goneChecks.map((id) => <Gone key={id} label={`检查 ${id} 已删除`} editable={editable} onRemove={() => onChange({ checks: it.checks.filter((x) => x !== id) })} />)}</div>}
        {project.checks.length === 0
          ? <p className="pf-hint">这个项目还没有检查。在「检查」页登记测试、lint 等命令后，可以用它们把工作项标成完成。</p>
          : (
            <>
              <div className="sp-checks">
                {project.checks.map((c) => (
                  <button type="button" key={c.id} disabled={!editable} className={`ckchip ${it.checks.includes(c.id) ? 'on' : ''}`} onClick={() => onChange({ checks: it.checks.includes(c.id) ? it.checks.filter((x) => x !== c.id) : [...it.checks, c.id] })}>
                    {it.checks.includes(c.id) ? <Check size={11} strokeWidth={2.6} /> : <Plus size={11} />}{c.name}<code>{c.id}</code>
                  </button>
                ))}
              </div>
              <p className="pf-hint">{it.checks.length ? `在这个工作项的任务里，${it.checks.map(checkName).join('、')}都通过、之后没有再改文件，内核才会把它标成完成。agent 说做完了不算。` : '不选检查，就只能你手动标记完成。'}</p>
            </>
          )}
      </Section>

      <Section icon={<Link2 size={13} />} title="排在这些之后">
        {deps.length === 0 && <p className="pf-hint">没有前置工作项。</p>}
        {deps.map((d) => (
          <div key={d.id} className="sp-dep">
            <ItemGlyph s={d.status} size={13} />
            <button type="button" className="linkplain" onClick={() => onSelect(d.id)}>{shownName(d.title)}</button>
            {dayOf(d.end) >= dayOf(it.start) && <span className="rchip attn" title="前置工作项的结束日期不早于这个工作项的开始日期"><TriangleAlert size={10} />时间重叠</span>}
            <span className="grow" />
            {editable && <button type="button" className="icon-btn sm" onClick={() => onChange({ after: it.after.filter((a) => a !== d.id) })} aria-label="移除依赖"><Unlink size={12} /></button>}
          </div>
        ))}
        {editable && candidates.length > 0 && (
          <select className="pf-in sp-sel" value="" onChange={(e) => e.target.value && onChange({ after: [...it.after, e.target.value] })}>
            <option value="">添加前置工作项…</option>
            {candidates.map((c) => <option key={c.id} value={c.id}>{shownName(c.title)}</option>)}
          </select>
        )}
      </Section>

      {(it.runs?.length ?? 0) > 0 && (
        <Section icon={<Workflow size={13} />} title={`流水线 · ${it.runs!.length}`}>
          {itemRuns.map((r) => {
            const p = runPhase(r);
            return (
              <button type="button" key={r.id} className="ov-task" onClick={() => onOpenRun(r.id)}>
                <Orb state={p.tone} size={7} />
                <span className="ov-tname">{shownName(r.name)}{r.group && <b className={`lbadge xs lane-${r.lane === 1 ? 'b' : 'a'}`} title="二选一的一条线路">{r.lane === 1 ? 'B' : 'A'}</b>}</span>
                <span className={`ochip ${p.tone}`}>{p.label}</span>
                <span className="dim small">{ago(r.created_ms)}</span>
              </button>
            );
          })}
          {it.runs!.length > itemRuns.length && <p className="pf-hint">另有 {it.runs!.length - itemRuns.length} 个较早的运行已经清理，审计链里还有记录。</p>}
        </Section>
      )}

      <Section icon={<Hourglass size={13} />} title={`任务 · ${it.tasks.length}`}>
        {it.tasks.length === 0 && <p className="pf-hint">还没有任务做过它。</p>}
        {linked.map((t) => (
          <button type="button" key={t.id} className="ov-task" onClick={() => onOpenTask(t.id)}>
            {/* an ended task's orb follows its last verdict (anti-laziness-spec §5.2 item 6): green only for checks passed with nothing to look at */}
            <Orb state={isLive(t.state) ? 'running' : t.state === 'failed' ? 'fail' : t.state === 'ended' ? endedOrb(lastVerdict(t.verdicts)) : 'idle'} size={7} />
            <span className="ov-tname">{shownName(t.name)}</span>
            <span className="dim small">{STATE_LABEL[t.state] ?? t.state} · {ago(t.createdAt)}</span>
          </button>
        ))}
        {it.tasks.length > linked.length && <p className="pf-hint">另有 {it.tasks.length - linked.length} 个较早的任务已不在列表里。</p>}
      </Section>

      {editable && (
        <div className="sp-foot">
          {confirm
            ? <><span className="dim small">删除这个工作项？</span><span className="grow" /><button type="button" className="btn ghost sm" onClick={() => setConfirm(false)}>取消</button><button type="button" className="btn danger-ghost sm" onClick={onDelete}><Trash2 size={12} />删除</button></>
            : <button type="button" className="btn danger-ghost sm" onClick={() => setConfirm(true)}><Trash2 size={12} />删除工作项</button>}
        </div>
      )}
    </aside>
  );
}

/** A check or role the plan names that no longer exists; the plan keeps it until you remove it. */
function Gone({ label, editable, onRemove }: { label: string; editable: boolean; onRemove: () => void }) {
  return (
    <span className="ckchip gone" title="计划里还写着它，但它已经不存在了">
      <TriangleAlert size={11} />{label}
      {editable && <button type="button" className="icon-btn sm" onClick={onRemove} aria-label="从计划里移除"><X size={11} /></button>}
    </span>
  );
}

function PhasePanel({ ph, index, project, roles, editable, gate, onChange, onDelete, onClose, onRun, onPass }: {
  ph: Phase; index: number; project: Project; roles: Role[]; editable: boolean; gate?: { phase: string; check: string | null };
  onChange: (patch: Partial<Phase>) => void; onDelete: () => void; onClose: () => void; onRun: () => void; onPass: (force: boolean) => void;
}) {
  const [name, setName] = useState(ph.name);
  const [goal, setGoal] = useState(ph.goal);
  const [note, setNote] = useState(ph.gate.note);
  const [protect, setProtect] = useState(ph.rules.protect.join('\n'));
  const [confirm, setConfirm] = useState<null | 'force' | 'delete'>(null);
  // One effect per field: a plan event that leaves a field alone keeps what you are typing in it.
  const protectText = ph.rules.protect.join('\n');
  useEffect(() => setName(ph.name), [ph.name]);
  useEffect(() => setGoal(ph.goal), [ph.goal]);
  useEffect(() => setNote(ph.gate.note), [ph.gate.note]);
  useEffect(() => setProtect(protectText), [protectText]);
  // What each protect rule matches in the project now (GP-11): a note at zero under the rule, and
  // under the list what was counted, or why nothing was.
  const counted = useRuleMatches(project.id, ph.rules.protect);
  const counts = counted.counts;
  const goneChecks = ph.gate.checks.filter((id) => !project.checks.some((c) => c.id === id));
  const goneRoles = ph.rules.roles.filter((id) => !roles.some((r) => r.id === id));
  const g = gateInfo(ph);
  const running = !!gate;
  const rules = (patch: Partial<Phase['rules']>) => onChange({ rules: { ...ph.rules, ...patch } });
  const gateP = (patch: Partial<Phase['gate']>) => onChange({ gate: { ...ph.gate, ...patch } });
  const statusText = ph.status === 'done' ? (ph.forced ? '已强制通过' : '已通过') : ph.status === 'active' ? '进行中' : '未开始';

  return (
    <aside className="spanel glass" aria-label="阶段">
      <div className="sp-head">
        <span className={`pstat ${ph.status}`}>{ph.status === 'done' ? <Check size={10} strokeWidth={3} /> : index + 1}</span>
        <span className="dim small">阶段 · {statusText}</span>
        <span className="grow" />
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><X size={15} /></button>
      </div>
      <input className="sp-name" value={name} readOnly={!editable} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name.trim() !== ph.name && onChange({ name: name.trim() })} onKeyDown={(e) => { if (e.key === 'Enter' && !composing(e)) (e.target as HTMLInputElement).blur(); }} aria-label="阶段名" />
      <div className="sp-meta"><span>{md(ph.start)} – {md(ph.end)} · {span(ph.start, ph.end)} 天 · {ph.items.length} 个工作项</span>{ph.passed_ms && <span>{ago(ph.passed_ms)}通过</span>}</div>
      <textarea className="pf-in sp-area" rows={2} value={goal} readOnly={!editable} placeholder="这个阶段的目标" onChange={(e) => setGoal(e.target.value)} onBlur={() => goal !== ph.goal && onChange({ goal })} />

      {/* the gate */}
      <section className={`sp-gate ${g.state}`}>
        <div className="sg-head">
          <span className={`gate static ${g.state}`}><Diamond size={14} /></span>
          <div>
            <b>闸门</b>
            <span className="dim small">{g.state === 'passed' ? (ph.forced ? '你在检查没通过时强制放行了（已记入审计链）' : '检查通过，你签字放行') : g.state === 'locked' ? '前面的阶段通过后才轮到这里' : '内核在项目文件夹里跑这些检查（不联网），然后由你签字'}</span>
          </div>
        </div>
        <div className="sg-checks">
          {project.checks.length === 0 && <p className="pf-hint">项目还没有检查，闸门只能看工作项是否完成。</p>}
          {project.checks.filter((c) => editable || ph.gate.checks.includes(c.id)).map((c) => {
            const on = ph.gate.checks.includes(c.id);
            const now = gate?.check === c.id;
            const order = ph.gate.checks.indexOf(c.id), at = gate?.check ? ph.gate.checks.indexOf(gate.check) : -1;
            // During a run the core reports results at the end: earlier checks are done, later ones wait.
            const r = running ? undefined : ph.gate.last?.checks.find((x) => x.id === c.id);
            return (
              <div key={c.id} className={`sg-row ${on ? 'on' : ''}`}>
                <button type="button" className="sg-toggle" disabled={!editable || ph.status !== 'active' && ph.status !== 'pending'} onClick={() => gateP({ checks: on ? ph.gate.checks.filter((x) => x !== c.id) : [...ph.gate.checks, c.id] })} aria-pressed={on}>
                  {on ? <Check size={11} strokeWidth={2.6} /> : <Plus size={11} />}
                </button>
                <span className="sg-name">{c.name}<code>{c.id}</code></span>
                <span className="grow" />
                {on && (now ? <span className="sg-res run"><span className="spin" />运行中</span>
                  : running ? <span className="sg-res dim">{order < at ? '已运行' : '排队'}</span>
                  : r ? <span className={`sg-res ${r.ok ? 'ok' : 'fail'}`}>{r.ok ? <Check size={11} /> : <X size={11} />}{r.timed_out ? '超时' : r.ok ? '通过' : `退出码 ${r.exit_code ?? '—'}`}<span className="dim">{(r.ms / 1000).toFixed(1)}s</span></span>
                  : <span className="sg-res dim">未运行</span>)}
              </div>
            );
          })}
          {goneChecks.map((id) => (
            <div key={id} className="sg-row on">
              <Gone label={`检查 ${id} 已从项目删除，闸门会因此不通过`} editable={editable && ph.status !== 'done'} onRemove={() => gateP({ checks: ph.gate.checks.filter((x) => x !== id) })} />
            </div>
          ))}
          <div className={`sg-row ${ph.gate.items_done ? 'on' : ''}`}>
            <button type="button" className="sg-toggle" disabled={!editable} onClick={() => gateP({ items_done: !ph.gate.items_done })} aria-pressed={ph.gate.items_done}>
              {ph.gate.items_done ? <Check size={11} strokeWidth={2.6} /> : <Plus size={11} />}
            </button>
            <span className="sg-name">工作项全部完成</span>
            <span className="grow" />
            {ph.gate.items_done && <span className={`sg-res ${g.open === 0 ? 'ok' : 'fail'}`}>{g.open === 0 ? <Check size={11} /> : null}{ph.items.length - g.open}/{ph.items.length}</span>}
          </div>
        </div>
        <textarea className="pf-in sp-area" rows={2} value={note} readOnly={!editable} placeholder="签字前你要亲自确认的事（例如：读一遍 API 文档）" onChange={(e) => setNote(e.target.value)} onBlur={() => note !== ph.gate.note && gateP({ note })} />
        {ph.gate.last && <div className="dim small">上次运行：{ago(ph.gate.last.at_ms)}，{ph.gate.last.ok ? '全部满足' : '没有满足'}</div>}
        {ph.status === 'active' && editable && (
          <div className="sg-actions">
            <button type="button" className="btn ghost sm" disabled={running || ph.gate.checks.length === 0 && !ph.gate.items_done} onClick={onRun}>
              {running ? <><span className="spin" />正在检查{gate?.check ? ` ${gate.check}` : ''}</> : <><RefreshCw size={12} />运行闸门检查</>}
            </button>
            <span className="grow" />
            {g.state === 'ready'
              ? <button type="button" className="btn allow sm" disabled={running} onClick={() => onPass(false)}><ShieldCheck size={13} />签字通过</button>
              : confirm === 'force'
                ? <><button type="button" className="btn ghost sm" onClick={() => setConfirm(null)}>取消</button><button type="button" className="btn force sm" onClick={() => { setConfirm(null); onPass(true); }}><ShieldAlert size={13} />确认强制通过</button></>
                : <button type="button" className="btn ghost sm" disabled={running} onClick={() => setConfirm('force')}><Ban size={12} />强制通过…</button>}
          </div>
        )}
        {ph.status === 'active' && g.blockers.length > 0 && (
          <ul className="sg-block">{g.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
        )}
        {confirm === 'force' && <p className="pf-hint warn">强制通过会跳过没满足的条件，下一个阶段立即开始；审计链会记下这是强制通过。</p>}
      </section>

      <Section icon={<ShieldCheck size={13} />} title="阶段规则" extra={<span className="dim small">只会收紧角色的权限</span>}>
        <div className="sp-rule">
          <span>文件修改</span>
          <div className="seg sm">
            {([null, 'ask', 'none'] as (EditMode | null)[]).map((m) => (
              <button type="button" key={String(m)} disabled={!editable} className={ph.rules.edit === m || (m === null && ph.rules.edit === 'auto') ? 'on' : ''} onClick={() => rules({ edit: m })}>{m ? EDIT_LABEL[m] : '按角色'}</button>
            ))}
          </div>
        </div>
        <div className="sp-rule">
          <span>网页工具</span>
          <Switch checked={ph.rules.web} onChange={(v) => editable && rules({ web: v })} label="允许网页工具" />
          <span className="dim small">{ph.rules.web ? '按角色' : '这个阶段的任务一律不能用'}</span>
        </div>
        <div className="sp-rule col">
          <span>允许的角色<span className="dim small">{ph.rules.roles.length ? `只有这 ${ph.rules.roles.length} 个能开任务` : '不限'}</span></span>
          <div className="sp-roles">
            {roles.map((r) => {
              const on = ph.rules.roles.includes(r.id);
              return (
                <button type="button" key={r.id} disabled={!editable} className={`rpill sm ${on ? 'on' : ''}`} style={hueStyle(hueOf(r.id))} onClick={() => rules({ roles: on ? ph.rules.roles.filter((x) => x !== r.id) : [...ph.rules.roles, r.id] })}>
                  <RoleIcon role={r} size={10} />{r.name}
                </button>
              );
            })}
            {goneRoles.map((id) => <Gone key={id} label={`角色 ${id} 已删除`} editable={editable} onRemove={() => rules({ roles: ph.rules.roles.filter((x) => x !== id) })} />)}
          </div>
        </div>
        <div className="sp-rule col">
          <span>额外的保护路径<span className="dim small">修改要你审批，每行一条</span></span>
          <textarea className="pf-in sp-area mono" rows={2} value={protect} readOnly={!editable} placeholder="src/api/**" onChange={(e) => setProtect(e.target.value)} onBlur={() => { const list = protect.split(/\n/).map((s) => s.trim()).filter(Boolean); if (list.join('\n') !== ph.rules.protect.join('\n')) rules({ protect: list }); }} />
          {ph.rules.protect.length > 0 && (
            <div className="rule-counts">
              {ph.rules.protect.map((g) => <div key={g} className="rc-row"><code>{g}</code><RuleCount m={counts.get(g)} list="protect" /></div>)}
              <RuleCountsNote c={counted} rules={ph.rules.protect} list="protect" />
            </div>
          )}
        </div>
      </Section>

      {editable && ph.status === 'pending' && (
        <div className="sp-foot">
          {confirm === 'delete'
            ? <><span className="dim small">删除阶段和它的 {ph.items.length} 个工作项？</span><span className="grow" /><button type="button" className="btn ghost sm" onClick={() => setConfirm(null)}>取消</button><button type="button" className="btn danger-ghost sm" onClick={onDelete}><Trash2 size={12} />删除</button></>
            : <button type="button" className="btn danger-ghost sm" onClick={() => setConfirm('delete')}><Trash2 size={12} />删除阶段</button>}
        </div>
      )}
    </aside>
  );
}

/** Compact plan card for the project overview. */
export function PlanCard({ st, onOpen }: { st: PlanState | undefined; onOpen: () => void }) {
  const plan = st?.plan;
  const active = plan?.phases.find((p) => p.status === 'active');
  const g = active ? gateInfo(active) : null;
  return (
    <div className="ov-card">
      <div className="ov-title"><MapIcon size={14} />计划<span className="grow" /><button type="button" className="linkbtn" onClick={onOpen}>{plan ? '打开' : '建立'}</button></div>
      {st?.proposal && <button type="button" className="ov-pending" onClick={onOpen}><span className="dotlive" />规划师提议了一份计划，等你审阅</button>}
      {!plan && !st?.proposal && <p className="ov-note">还没有计划。把项目拆成阶段，每个阶段的规则会收紧任务权限，进入下一阶段要过闸门。</p>}
      {plan && (
        <>
          <div className="pc-steps">
            {plan.phases.map((p) => (
              <div key={p.id} className={`pc-step ${p.status}`} title={shownName(p.name)}>
                <span className="pc-bar"><span style={{ width: `${p.items.length ? ((p.items.length - openItems(p)) / p.items.length) * 100 : p.status === 'done' ? 100 : 0}%` }} /></span>
                <span className="pc-name">{shownName(p.name)}</span>
              </div>
            ))}
          </div>
          {active && g && (
            <p className="ov-note">
              正在「{shownName(active.name)}」：{active.items.length - g.open}/{active.items.length} 个工作项完成，{g.state === 'ready' ? '闸门可以通过' : g.blockers[0] ?? '闸门还没满足'}。
            </p>
          )}
        </>
      )}
    </div>
  );
}
