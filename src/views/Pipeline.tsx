// The pipeline composer (流水线): one request handed through fixed stages, 方案 → 实现 → 测试 →
// 审查, with the core checking the tree between them and the user deciding at the end. Everything
// the preview shows comes from preflight_run, which runs the real policy on the manifest each
// stage would get, so the duty matrix cannot drift from what the core enforces. The same call
// refuses the run: its errors disable 「启动流水线」, and start_run repeats it. 二选一 (best2) runs
// the same stages in two lanes whose implementers differ (lane_b); each lane is its own run.
import {
  ArrowLeftRight, ArrowUp, ChartGantt, Check, ChevronDown, CircleDollarSign, Eye, FolderGit2, GitBranch, Globe, Hand, HardDrive, Lock, Moon, OctagonAlert,
  PackageOpen, Plus, Repeat2, Settings2, Shield, ShieldCheck, SlidersHorizontal, Split, TriangleAlert, UsersRound, Waypoints, X,
} from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  api, STAGE_KINDS, STAGE_NAME, STAGE_ROLE, type CheckReq, type Duty, type LaneReq, type Memory, type NewRun, type Phase, type PlanItem, type Preflight, type Project,
  type ProviderInfo, type Role, type Run, type RuntimeStatus, type StageKind, type StagePreview, type StageReq, type Status,
} from '../api';
import { hueOf, hueStyle, memoryFor, ProjectGlyph, RoleIcon } from '../agents';
import { hostOf } from '../providers';
import { menuStep } from '../focus';
import { CHECKS_SELF_REPORTED, defaultName, MAX_GOAL_CHARS, MAX_RUN_NAME_CHARS, MAX_RUN_USD, REVIEW_VERDICT_RULE, shownName } from '../runinfo';
import { Chip, composing, Fold, HostEditor, intoView, Kbd, NumField } from '../ui';
import { MODELS, modelLabel } from '../util';
import { useI18n } from '../i18n/react';
import { resolveChoice, type ChoiceLevels, type Resolution, type RuntimeChoice, type WithChoice } from '../runtimes';
import { RuntimeGlyph } from './Agents';
import { EvidenceSeal, ScaffoldSwitch } from './Evidence';
import { AgentField } from './Roles';
import { useCoreSay, useRuntimeLabel } from './Task';

/** What a stage is for, in one line (the rail's tooltips and the matrix). */
const STAGE_DUTY: Record<StageKind, string> = {
  plan: '只读代码，写出方案和风险',
  implement: '改实现代码，交上改动',
  test: '只改测试文件，补上测试',
  review: '只读，逐条列出问题，给出结论',
};
/** Per-stage limits the core gives every stage task (StageKind::caps). */
const STAGE_CAP: Record<StageKind, { turns: number; usd: number; minutes: number }> = {
  plan: { turns: 30, usd: 1.5, minutes: 30 },
  implement: { turns: 60, usd: 3, minutes: 60 },
  test: { turns: 40, usd: 1.5, minutes: 40 },
  review: { turns: 30, usd: 1, minutes: 30 },
};
const OPTIONAL: Record<StageKind, boolean> = { plan: true, implement: false, test: true, review: true };
/** What the budget box accepts. The core checks the same range again when the run starts (pipeline.rs MAX_RUN_USD). */
const RUN_BUDGET = { min: 0.5, max: MAX_RUN_USD, step: 0.5 };
/** Rust's char::is_control (Unicode Cc) minus \t and \n: what clean_goal refuses. */
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;
/** preflight needs a goal to validate the rest; the real one is checked again when the run starts. */
const PREVIEW_GOAL = '（预览）';

/** A stage as the composer drafts it; `runtime`: its 「Agent」 (runtime-spec §8.3), null to inherit from the role. */
type Draft = { on: boolean; role: string | null; provider: string | null; model: string | null; runtime: RuntimeChoice | null };
/** model: a stage's service picker; lane 1 is lane B's implementer (二选一). */
type Panel = null | 'project' | 'net' | 'limits' | { model: StageKind; lane?: 0 | 1 };

const modelText = (provider: string, model: string) => (provider === 'anthropic' ? modelLabel(model) : model);

/** A model chip's words: the model's own name where the rail has room, the service's name where it
 *  does not (styles.css). `twin` is the other lane's chip beside it: with the same service in both
 *  lanes the model stays, so the two still read apart. */
function ChipName({ s, twin }: { s: StagePreview; twin?: StagePreview }) {
  const long = modelText(s.provider, s.model);
  const short = s.provider === 'anthropic' || twin?.provider === s.provider ? long : s.provider_name;
  return short === long ? <span>{long}</span> : <span><span className="m-long">{long}</span><span className="m-short">{short}</span></span>;
}

export function PipelineComposer({
  best2 = false, modeBar, noAgent, runtimes, status, providers, projects, roles, memories, prompt, onPrompt, project, onProject, item, itemPhase, phase, onClearItem,
  onOpenItem, onOpenProject, onSettings, onError, onStarted,
}: {
  /** 二选一: two lanes, lane B's implementer picked separately. */
  best2?: boolean;
  modeBar: (hint: ReactNode) => ReactNode;
  /** No agent is ready (runtime-spec §8.7): a stage could not start (runtime.none_ready), so the run waits, with this
   *  reason (Home says it from the catalog); null when one is ready. */
  noAgent: string | null;
  /** The agent runtimes (null until the core has answered): each stage's 「Agent」, and lane B's (runtime-spec §8.3). */
  runtimes: RuntimeStatus[] | null;
  status: Status | null; providers: ProviderInfo[]; projects: Project[]; roles: Role[]; memories: Memory[];
  prompt: string; onPrompt: (s: string) => void;
  project?: Project; onProject: (id: string) => void;
  item?: PlanItem; itemPhase?: Phase; phase?: Phase; onClearItem: () => void;
  onOpenItem: (projectId: string, itemId: string) => void;
  onOpenProject: (projectId: string, tab?: 'overview' | 'plan' | 'memory' | 'checks') => void;
  onSettings: () => void; onError: (m: string) => void; onStarted: (runs: Run[]) => void;
}) {
  const [stages, setStages] = useState<Record<StageKind, Draft>>(() => ({
    plan: { on: true, role: null, provider: null, model: null, runtime: null },
    implement: { on: true, role: null, provider: null, model: null, runtime: null },
    test: { on: true, role: null, provider: null, model: null, runtime: null },
    review: { on: true, role: null, provider: null, model: null, runtime: null },
  }));
  const [planWeb, setPlanWeb] = useState(false);
  const [unattended, setUnattended] = useState(true);
  const [rounds, setRounds] = useState(2);
  const [budget, setBudget] = useState(6);
  const [hosts, setHosts] = useState<string[] | null>(null);
  const [planApproval, setPlanApproval] = useState(false);
  const [otherVendor, setOtherVendor] = useState(false);
  // scaffold mode for the run (step 6, D15): off by default; sent only when on
  const [scaffold, setScaffold] = useState(false);
  // The user's 必须通过 / 不能变差 choices; until one is made the core picks (checks: null).
  const [mustPass, setMustPass] = useState<Record<string, boolean>>({});
  const [name, setName] = useState('');
  const [panel, setPanel] = useState<Panel>(null);
  const [roleMenu, setRoleMenu] = useState<StageKind | null>(null);
  const [pf, setPf] = useState<{ key: string; p: Preflight } | null>(null);
  const [pfError, setPfError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  // 二选一: lane B's implementer as the user picked it (null: the suggestion below), and its agent (null: the implement
  // stage's own, runtime-spec §8.3)
  const [laneB, setLaneB] = useState<{ provider: string | null; model: string | null; runtime: RuntimeChoice | null }>({ provider: null, model: null, runtime: null });
  const { t } = useI18n();
  const say = useCoreSay(runtimes);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { setMustPass({}); setPf(null); }, [project?.id]);
  useEffect(() => { box.current?.focus(); }, []);
  useEffect(() => { if (!best2 && typeof panel === 'object' && panel?.lane) setPanel(null); }, [best2]); // eslint-disable-line react-hooks/exhaustive-deps

  const setStage = (k: StageKind, patch: Partial<Draft>) => setStages((s) => ({ ...s, [k]: { ...s[k], ...patch } }));
  const togglePanel = (p: Panel) => setPanel((cur) => (JSON.stringify(cur) === JSON.stringify(p) ? null : p));

  // ----- the request ---------------------------------------------------------------------
  const goal = prompt.trim();
  const hostList = hosts ?? status?.default_hosts ?? [];
  const itemChecks = item?.checks ?? [];
  // The checks the core would pick (build_spec): the project's, but the setup one; the item's always.
  const runChecks = project ? project.checks.filter((c) => c.id !== project.setup).map((c) => c.id) : [];
  for (const id of itemChecks) if (project && !runChecks.includes(id) && project.checks.some((c) => c.id === id)) runChecks.push(id);
  const checksReq: CheckReq[] | null = Object.keys(mustPass).length
    ? runChecks.map((id) => ({ id, must_pass: itemChecks.includes(id) || !!mustPass[id] }))
    : null;
  const planOn = stages.plan.on;
  const reviewOn = stages.review.on;
  const planRole = roles.find((r) => r.id === (stages.plan.role ?? STAGE_ROLE.plan));
  const webPossible = planOn && !unattended && !!planRole?.web && !(phase && !phase.rules.web);
  // Lane B's implementer unless the user picked one: another ready hosted service than lane A's,
  // else another model of A's service. Only a suggestion: the core resolves and checks lane B.
  const implA = pf?.p.lanes[0]?.find((s) => s.kind === 'implement');
  const autoB = (() => {
    if (!implA) return null;
    const other = providers.find((x) => x.ready && !x.local && x.id !== implA.provider && x.models.length > 0);
    if (other) return { provider: other.id, model: other.models[0] };
    const m = providers.find((x) => x.id === implA.provider)?.models.find((x) => x !== implA.model);
    return m ? { provider: implA.provider, model: m } : null;
  })();
  const bReq = laneB.provider || laneB.model ? laneB : autoB ?? { provider: null, model: null };
  const req: NewRun & { stages: (StageReq & WithChoice)[]; lane_b: (LaneReq & WithChoice) | null } = {
    // The goal's start, cut by code point (a surrogate pair is never split).
    name: name.trim() || defaultName(goal) || '流水线',
    project: project?.id ?? '',
    item: item?.id ?? null,
    goal,
    stages: STAGE_KINDS.filter((k) => stages[k].on).map((k) => ({
      kind: k, role: stages[k].role, provider: stages[k].provider, model: stages[k].model, web: k === 'plan' && webPossible && planWeb, runtime: stages[k].runtime,
    })),
    checks: checksReq,
    max_rounds: rounds,
    budget_usd: budget,
    unattended,
    plan_approval: planOn && planApproval,
    require_other_vendor: reviewOn && otherVendor,
    allow_hosts: hostList,
    lane_b: best2 ? { provider: bReq.provider, model: bReq.model, runtime: laneB.runtime } : null,
  };
  // The goal's text does not change the preview, only whether it is acceptable: typing does not
  // ask again for every key, only when one of these flips.
  const goalFlags = `${goal ? 1 : 0}${[...goal].length > MAX_GOAL_CHARS ? 1 : 0}${CONTROL.test(goal) ? 1 : 0}`;
  const key = project ? JSON.stringify({ ...req, goal: goalFlags, name: name.trim() }) : '';
  const latest = useRef(req);
  latest.current = req;
  const seq = useRef(0);
  useEffect(() => {
    if (!key) return;
    const n = ++seq.current;
    const t = setTimeout(() => {
      const r = latest.current;
      api.preflightRun({ ...r, goal: r.goal || PREVIEW_GOAL })
        .then((p) => { if (n === seq.current) { setPf({ key, p }); setPfError(null); } })
        .catch((e) => { if (n === seq.current) setPfError(String(e)); });
    }, 220);
    return () => clearTimeout(t);
  }, [key]);

  const p = pf?.p ?? null;
  const fresh = !!pf && pf.key === key;
  const lane = p?.lanes[0] ?? [];
  const laneBPv = best2 ? p?.lanes[1] ?? [] : [];
  const preview = (k: StageKind) => lane.find((s) => s.kind === k);
  const previewB = (k: StageKind) => laneBPv.find((s) => s.kind === k);
  const errors = p?.errors ?? [];
  const tooLong = [...goal].length > MAX_GOAL_CHARS;
  // Each stage's agent as the core resolves it when the stage starts (runtime-spec §8.3): the stage's own (lane B's
  // implement: the lane's, then the stage's), else its role's, the project's, the app default, else the first ready one.
  // One that is named and not ready, or that cannot run a stage (§2.3: every class asked about first or switched off, and
  // the app's tools; the core says so per runtime, `RuntimeStatus.fit.stage`, C2), holds the start with its reason, as the
  // core's preflight refuses the run.
  const below = (k: StageKind): ChoiceLevels => {
    const roleId = preview(k)?.role ?? stages[k].role ?? STAGE_ROLE[k];
    return [
      ['role', (roles.find((r) => r.id === roleId) as (Role & WithChoice) | undefined)?.runtime], ['project', (project as (Project & WithChoice) | undefined)?.runtime],
      ['app', status?.default_runtime ? { id: status.default_runtime, auth: status.default_runtime_auth } : null],
    ];
  };
  const stageRes = (k: StageKind, li: 0 | 1 = 0): Resolution | null => (runtimes
    ? resolveChoice([...(li ? [['lane', laneB.runtime] as const] : []), ['stage', stages[k].runtime], ...below(k)], runtimes) : null);
  const stageWhy = (() => {
    if (noAgent) return null;
    for (const k of STAGE_KINDS.filter((x) => stages[x].on)) {
      for (const li of best2 && k === 'implement' ? [0, 1] as const : [0] as const) {
        const r = stageRes(k, li);
        const why = r?.refused ?? r?.s?.fit.stage ?? null;
        if (why) return say(why);
      }
    }
    return null;
  })();
  const blocker = noAgent ?? (!project ? '先选一个项目' : !goal ? '写下要做什么' : tooLong ? `要求最长 ${MAX_GOAL_CHARS} 个字符` : stageWhy ?? (errors.length ? `${errors.length} 个问题要先解决` : null));
  const canStart = !blocker && fresh && !!p?.ok && !busy && !pfError;

  const launch = () => {
    if (!canStart) return;
    setBusy(true);
    api.startRun({ ...req, goal, ...(scaffold ? { scaffold } : {}) })
      .then((runs) => { setName(''); onStarted(runs); })
      .catch((e) => onError(String(e)))
      .finally(() => setBusy(false));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !composing(e)) { e.preventDefault(); launch(); }
  };

  // Closing popovers: a click anywhere else, or Escape (which gives the focus back to the stage's
  // role button). The menu takes the focus on its checked role when it opens (UI-17).
  useEffect(() => {
    if (!roleMenu) return;
    (document.querySelector<HTMLElement>('.rolemenu .rm-item.on') ?? document.querySelector<HTMLElement>('.rolemenu .rm-item'))?.focus({ preventScroll: true });
    const close = (e: MouseEvent | globalThis.KeyboardEvent) => {
      if (e instanceof globalThis.KeyboardEvent) {
        if (e.key !== 'Escape' || e.isComposing) return;
        setRoleMenu(null);
        document.querySelector<HTMLElement>(`.sn-role[data-stage="${roleMenu}"]`)?.focus({ preventScroll: true });
      } else if (!(e.target as HTMLElement).closest('.rolemenu, .sn-role')) setRoleMenu(null);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [roleMenu]);
  /** The role menu's keys: the arrows, Home and End move between its roles; Tab leaves and closes it. */
  const menuKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') { setRoleMenu(null); return; }
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('.rm-item')];
    const to = menuStep(items.indexOf(document.activeElement as HTMLElement), e.key, items.length);
    if (to == null) return;
    e.preventDefault();
    items[to].focus();
  };

  const pickProvider = (k: StageKind, id: string | null) => { setStage(k, { provider: id, model: null }); };
  const checkName = (id: string) => project?.checks.find((c) => c.id === id)?.name ?? id;
  const checkRows = p && fresh ? p.checks : runChecks.map((id) => ({ id, name: checkName(id), must_pass: itemChecks.includes(id) || !!mustPass[id], locked: itemChecks.includes(id) }));
  const mustNames = checkRows.filter((c) => c.must_pass).map((c) => c.name);
  const guardNames = checkRows.filter((c) => !c.must_pass).map((c) => c.name);
  const checkTip = checkRows.length
    ? `内核在这一步之后自己运行检查${mustNames.length ? `：${mustNames.join('、')} 必须通过` : ''}${guardNames.length ? `${mustNames.length ? '；' : '：'}${guardNames.join('、')} 不能比开始时差` : ''}。命令来自项目设置，不来自仓库`
    : '内核仍会按角色核对改动范围，撤回越权的改动；这个项目没有检查可跑';
  const setupCheck = project?.setup ? project.checks.find((c) => c.id === project.setup) : undefined;
  const mem = memoryFor(memories, project?.id);

  // ----- the rail ------------------------------------------------------------------------
  const node = (k: StageKind) => {
    const d = stages[k];
    const pv = preview(k);
    const roleId = pv?.role ?? d.role ?? STAGE_ROLE[k];
    const role = roles.find((r) => r.id === roleId);
    const fits = pv ? [pv.role, ...pv.fits] : [];
    const modelOpen = typeof panel === 'object' && panel?.model === k;
    const review = k === 'review' && d.on && pv;
    const pvB = previewB(k);
    const pair = best2 && k === 'implement';
    // 二选一: lane B's service for this stage, when it differs from lane A's (picked relative to B's implementer).
    const bOther = best2 && !pair && pv && pvB && (pvB.provider !== pv.provider || pvB.model !== pv.model) ? pvB : null;
    return (
      <div
        key={k} className={`snode ${d.on ? '' : 'off'} ${modelOpen || roleMenu === k ? 'sel' : ''} ${pair ? 'pair' : ''}`} style={hueStyle(hueOf(roleId))}
        title={d.on ? undefined : `加上「${STAGE_NAME[k]}」这一步`} onClick={d.on ? undefined : () => setStage(k, { on: true })}
      >
        <div className="sn-head">
          <span className="sn-kind">{STAGE_NAME[k]}</span>
          {best2 && !pair && d.on && <span className="sn-x2" title="两条线路各做一遍">×2</span>}
          <span className="grow" />
          {OPTIONAL[k]
            ? (
              <button
                type="button" role="switch" aria-checked={d.on} aria-label={d.on ? `跳过「${STAGE_NAME[k]}」` : `加上「${STAGE_NAME[k]}」`}
                className={`sn-switch ${d.on ? 'on' : ''}`} title={d.on ? '跳过这一步' : '加上这一步'}
                onClick={(e) => { e.stopPropagation(); setStage(k, { on: !d.on }); if (d.on) { setRoleMenu(null); if (modelOpen) setPanel(null); } }}
              ><span /></button>
            )
            : <span className="sn-lock" title="流水线必须有「实现」这一步"><Lock size={10} /></span>}
        </div>
        {d.on ? (
          <>
            <button
              type="button" className="sn-role" data-stage={k} aria-haspopup="menu" aria-expanded={roleMenu === k}
              title={role ? `${role.name}：${role.summary}` : STAGE_DUTY[k]} onClick={() => setRoleMenu((m) => (m === k ? null : k))}
            >
              <RoleIcon role={role ?? { id: roleId, icon: 'bot' }} size={11} />
              <span>{pv?.role_name ?? role?.name ?? roleId}</span>
              <ChevronDown size={11} className="sn-chev" />
            </button>
            {pair ? (
              <div className="sn-pair" role="group" aria-label="两条线路的实现模型">
                {([0, 1] as const).map((li) => {
                  const lp = li ? pvB : pv;
                  const draft = li ? bReq : d;
                  const open = typeof panel === 'object' && panel?.model === k && (panel.lane ?? 0) === li;
                  return (
                    <button
                      type="button" key={li} className={`sn-model lane ${open ? 'on' : ''} ${lp?.third_party ? 'third' : ''}`}
                      title={`线路 ${li ? 'B' : 'A'} 的实现：${lp ? `${lp.provider_name} · ${lp.model}${lp.host ? ` · ${lp.host}` : ''}` : '按规则自动选择'}`}
                      onClick={() => togglePanel({ model: k, lane: li })}
                    >
                      <b className={`lbadge xs lane-${li ? 'b' : 'a'}`}>{li ? 'B' : 'A'}</b>
                      <StageGlyph r={stageRes(k, li)} list={runtimes} />
                      {lp ? <ChipName s={lp} twin={li ? pv : pvB} /> : <span>{draft.model ? modelText(draft.provider ?? 'anthropic', draft.model) : '自动'}</span>}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="sn-pair">
                <button
                  type="button" className={`sn-model ${bOther ? 'lane' : ''} ${modelOpen ? 'on' : ''} ${pv?.third_party ? 'third' : ''}`}
                  title={pv ? `${bOther ? '线路 A：' : ''}${pv.provider_name} · ${pv.model}${pv.host ? ` · ${pv.host}` : ''}` : '按规则自动选择'}
                  onClick={() => togglePanel({ model: k })}
                >
                  {bOther ? <b className="lbadge xs lane-a">A</b> : pv && providers.find((x) => x.id === pv.provider)?.local ? <HardDrive size={10} /> : <span className="sn-pdot" />}
                  <StageGlyph r={stageRes(k)} list={runtimes} />
                  {pv ? <ChipName s={pv} twin={bOther ?? undefined} /> : <span>{d.model ? modelText(d.provider ?? 'anthropic', d.model) : '自动'}</span>}
                </button>
                {/* Lane B's service for this step follows B's implementer; the core picks it, so it is shown, not chosen. */}
                {bOther && (
                  <span
                    className={`sn-model lane derived ${bOther.third_party ? 'third' : ''}`}
                    title={`线路 B：${bOther.provider_name} · ${bOther.model}${bOther.host ? ` · ${bOther.host}` : ''}（按 B 的实现者自动选择${k === 'review' ? '，换成另一家' : ''}）`}
                  >
                    <b className="lbadge xs lane-b">B</b>
                    <ChipName s={bOther} twin={pv} />
                  </span>
                )}
              </div>
            )}
          </>
        ) : (
          <span className="sn-skip"><Plus size={11} />已跳过</span>
        )}
        {/* Who reviews, as the node's last line (inside the card): the service's name gives way first on a narrow rail. */}
        {review && !best2 && review.other_vendor === true && (
          <span className="sn-badge other" title={`审查和实现用不同的模型服务（${review.provider_name}），看不到实现者的推理`}>
            <UsersRound size={11} /><span>另一家<span className="sb-more"> · {review.provider_name}</span></span>
          </span>
        )}
        {review && best2 && review.other_vendor === true && pvB?.other_vendor === true && (
          <span className="sn-badge other" title={`每条线路的审查都换成和它的实现者不同的一家：A → ${review.provider_name}，B → ${pvB.provider_name}`}>
            <UsersRound size={11} /><span>各换另一家</span>
          </span>
        )}
        {review && (review.other_vendor === false || (best2 && pvB?.other_vendor === false)) && (
          <span className="sn-badge same" title={`${best2 ? `线路 ${review.other_vendor === false ? 'A' : 'B'} 的审查` : '审查'}和实现者用的是同一家服务。在设置里加一个模型服务，审查会自动换一家`}>
            <TriangleAlert size={11} /><span>{best2 ? `${review.other_vendor === false ? 'A' : 'B'} ` : ''}<span className="sb-more">和实现者</span>同一家</span>
          </span>
        )}
        {roleMenu === k && (
          <div className={`rolemenu glass ${k === 'review' || k === 'test' ? 'right' : ''}`} role="menu" aria-label={`谁来做「${STAGE_NAME[k]}」`} onClick={(e) => e.stopPropagation()} onKeyDown={menuKeys}>
            <div className="rm-label">谁来做「{STAGE_NAME[k]}」 · 只列出能做这一步的角色</div>
            {(fits.length ? fits : [roleId]).map((id) => {
              const r = roles.find((x) => x.id === id);
              return (
                <button
                  type="button" role="menuitemradio" aria-checked={id === roleId} key={id} tabIndex={-1} className={`rm-item ${id === roleId ? 'on' : ''}`} style={hueStyle(hueOf(id))}
                  onClick={() => { setStage(k, { role: id === STAGE_ROLE[k] ? null : id }); setRoleMenu(null); document.querySelector<HTMLElement>(`.sn-role[data-stage="${k}"]`)?.focus({ preventScroll: true }); }}
                >
                  <RoleIcon role={r ?? { id, icon: 'bot' }} size={12} />
                  <span className="rm-text"><b>{r?.name ?? id}</b><span>{r?.summary}</span></span>
                  {id === roleId && <Check size={13} className="rm-check" />}
                </button>
              );
            })}
            {!fits.length && <div className="rm-empty">预览还没算出来，或者没有别的角色能做这一步</div>}
          </div>
        )}
      </div>
    );
  };
  const conn = (key: string, dim = false) => <span key={key} className={`sconn ${dim ? 'dim' : ''}`} aria-hidden="true"><i /></span>;
  const core = (key: string, dim = false) => (
    <span key={key} className={`score ${dim ? 'dim' : ''}`} title={dim ? '跳过测试时这里不检查' : `${checkTip}${best2 ? '。两条线路各检查各的' : ''}`}>
      <span className="sc-ic"><ShieldCheck size={13} />{best2 && !dim && <b className="sc-x2">×2</b>}</span>
      <i>内核<br />检查</i>
    </span>
  );
  const rail: ReactNode[] = [
    node('plan'), conn('c1', !planOn),
    node('implement'), conn('c2'), core('k1'), conn('c3', !stages.test.on),
    node('test'), conn('c4', !stages.test.on), core('k2', !stages.test.on), conn('c5', !stages.test.on && !reviewOn),
    node('review'), conn('c6', !reviewOn),
    <span
      key="you" className="syou"
      title={best2 ? '两条线路都做完净室复检后停下：你对比两边的事实和改动，采用一条，另一条被取代' : '内核做完净室复检后停下：你看过改动和结论，决定应用、保留成分支、再改一轮或放弃'}
    >
      <span className="sy-ic"><Hand size={13} /></span>
      <i>{best2 ? <>你选<br />一条</> : '你决定'}</i>
    </span>,
  ];

  // ----- the model picker for one stage (lane 1: lane B's implementer) ------------------------
  const modelPanel = (k: StageKind, li: 0 | 1 = 0) => {
    const b = li === 1;
    const d = b ? { ...laneB, on: true, role: null } : stages[k];
    const pv = b ? previewB(k) : preview(k);
    const pick = (id: string | null) => (b ? setLaneB((l) => ({ ...l, provider: id, model: null })) : pickProvider(k, id));
    const setModel = (m: string) => (b ? setLaneB((l) => ({ ...l, model: m })) : setStage(k, { model: m }));
    // what inheriting gives now: the stage's own agent for lane B (its lane badge says so), else the role's, the project's…
    const inherited = runtimes ? (b && stages[k].runtime ? stageRes(k) : resolveChoice(below(k), runtimes)) : null;
    const unfit = (s: RuntimeStatus) => (s.fit.stage ? say(s.fit.stage) : null);
    const prov = d.provider ? providers.find((x) => x.id === d.provider) : undefined;
    const models = prov ? prov.models : [];
    const auto = b ? '自动 · 优先另一家' : k === 'review' ? (best2 ? '自动 · 每条线路各换另一家' : '自动 · 优先另一家') : k === 'test' ? '自动 · 同一家的快模型' : '自动';
    return (
      <div className="cappanel" ref={intoView}>
        {runtimes && (
          <div className="cp-agent rt-stage-agent" data-field="runtime">
            <div className="cp-label row">
              {best2 && k === 'implement' && <b className={`lbadge xs lane-${b ? 'b' : 'a'}`}>{b ? 'B' : 'A'}</b>}
              {t(b ? 'pipeline.lane.runtime' : 'pipeline.stage.runtime')}
            </div>
            <AgentField
              list={runtimes} value={b ? laneB.runtime : d.runtime} label={t(b ? 'pipeline.lane.runtime' : 'pipeline.stage.runtime')} unfit={unfit}
              onChange={(c) => (b ? setLaneB((l) => ({ ...l, runtime: c })) : setStage(k, { runtime: c }))}
              inherit={{
                label: t('pipeline.stage.runtime.inherit'),
                lead: <>{b && stages[k].runtime && <b className="lbadge xs lane-a">A</b>}{inherited?.s && <RuntimeGlyph glyph={inherited.s.glyph} size={16} />}</>,
              }}
            />
            {runtimes.some((s) => s.fit.stage) && <div className="cp-sub">{t('pipeline.stage.needs_full')}</div>}
          </div>
        )}
        <div className="cp-label row">
          {best2 && k === 'implement' && <b className={`lbadge xs lane-${b ? 'b' : 'a'}`}>{b ? 'B' : 'A'}</b>}
          {best2 && k === 'implement' ? `线路 ${b ? 'B' : 'A'} 的「实现」用哪个模型服务` : `「${STAGE_NAME[k]}」用哪个模型服务`}
          {!d.provider && pv && <span className="dim">· 现在自动选的是 {pv.provider_name} {modelText(pv.provider, pv.model)}</span>}
          <span className="grow" />
          <button type="button" className="linkbtn" onClick={onSettings}><Settings2 size={12} />管理服务</button>
        </div>
        <div className="provpick">
          <button type="button" className={`pp ${!d.provider ? 'on' : ''}`} onClick={() => pick(null)}>{auto}</button>
          {providers.map((x) => (
            <button type="button" key={x.id} className={`pp ${x.id === d.provider ? 'on' : ''} ${x.ready ? '' : 'off'}`} onClick={() => pick(x.id)} title={x.ready ? hostOf(x.base_url) : '还没有配置 key'}>
              <span className={`pdot ${x.ready ? 'ok' : 'attn'}`} />
              {x.name}
              {x.protocol === 'openai' && <ArrowLeftRight size={11} className="dim" aria-label="OpenAI 格式，网关翻译" />}
              {x.local && <HardDrive size={11} className="dim" aria-label="本机" />}
            </button>
          ))}
        </div>
        {prov && (
          <>
            <div className="cp-label" style={{ marginTop: 12 }}>模型</div>
            {prov.id === 'anthropic' ? (
              <div className="seg">
                {/* the built-in service's models are the core's model table (data): a model added there is offered here */}
                {prov.models.map((id) => <button type="button" key={id} className={id === (d.model ?? pv?.model) ? 'on' : ''} onClick={() => setModel(id)} title={MODELS.find((m) => m.id === id)?.hint}>{modelLabel(id)}</button>)}
              </div>
            ) : models.length > 0 && models.length <= 5 ? (
              <div className="seg">
                {models.map((m) => <button type="button" key={m} className={m === (d.model ?? pv?.model) ? 'on' : ''} onClick={() => setModel(m)}>{m}</button>)}
              </div>
            ) : models.length > 5 ? (
              <select className="pathin modelsel" value={d.model ?? pv?.model ?? ''} onChange={(e) => setModel(e.target.value)}>
                {models.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            ) : (
              <div className="cp-empty">这个服务还没有模型。<button type="button" className="linkbtn" onClick={onSettings}>去设置里添加</button></div>
            )}
          </>
        )}
        <div className="cp-foot">
          {b
            ? '线路 B 的其他步骤按 B 的实现者来选：方案和测试用同一家，审查换成和 B 不同的一家。两条线路用同样的角色、检查和规则。'
            : k === 'review'
              ? `审查默认换一家服务：两家模型互相看不到对方的推理。${REVIEW_VERDICT_RULE}。`
              : `这一步最多 ${STAGE_CAP[k].turns} 轮、$${STAGE_CAP[k].usd}、${STAGE_CAP[k].minutes} 分钟；第三方服务的花费是估算，轮数上限才是硬限制。`}
        </div>
      </div>
    );
  };

  const hint = p?.base
    ? <>{best2 ? '两个独立工作区' : '独立工作区'} · 从 <span className="mono">{p.base.short}</span>{p.base.branch ? <> · {p.base.branch}</> : null} 开始</>
    : best2 ? '同一个要求交给两条线路，实现用不同的模型；做完后你对比，采用一条' : '几个 agent 接力完成，内核在每一步之间检查';

  return (
    <>
      <div className={`prompt glass pipe ${best2 ? 'best2' : ''}`}>
        {modeBar(hint)}
        <div className={`rail ${fresh || !p ? '' : 'stale'}`} role="group" aria-label="流水线的步骤">{rail}</div>
        {typeof panel === 'object' && panel !== null && modelPanel(panel.model, best2 && panel.lane === 1 ? 1 : 0)}
        <textarea
          ref={box}
          value={prompt}
          rows={3}
          placeholder="描述要做的事，例如：修复登录页的表单校验，并补上测试。各步骤会读到同样的要求"
          onChange={(e) => onPrompt(e.target.value)}
          onKeyDown={onKey}
        />
        <div className="ckbar">
          <span className="ck-label" title={checkTip}><ShieldCheck size={13} />内核检查</span>
          {checkRows.map((c) => (
            <button
              type="button" key={c.id} className={`ckm ${c.must_pass ? 'must' : 'guard'} ${c.locked ? 'locked' : ''}`} disabled={c.locked}
              title={c.locked ? `工作项「${item?.title ?? ''}」的检查：必须通过` : c.must_pass ? '必须通过；点一下改成「不能变差」' : '和开始时比不能变差（开始时就没通过的不算）；点一下改成「必须通过」'}
              onClick={() => setMustPass((m) => ({ ...m, [c.id]: !c.must_pass }))}
            >
              {c.locked ? <Lock size={11} /> : c.must_pass ? <ShieldCheck size={12} /> : <Shield size={12} />}
              {c.name}
              <span className="ckm-mode">{c.must_pass ? '必须通过' : '不能变差'}</span>
            </button>
          ))}
          {project && !checkRows.length && (
            <button type="button" className="linkbtn ck-none" onClick={() => onOpenProject(project.id, 'checks')}>这个项目还没有检查 · 去添加</button>
          )}
          {/* what Secure ADE does with placeholder code the implementer hands in: scaffold mode only advises it (step 6, §5.3) */}
          <ScaffoldSwitch on={scaffold} onChange={setScaffold} />
        </div>
        <div className="ckbar">
          <span className="ck-label" title="每一步交接时的规则"><SlidersHorizontal size={13} />步骤选项</span>
          {planOn && (
            <Chip icon={<Eye size={13} />} tone={planApproval ? 'on' : ''} onClick={() => setPlanApproval((v) => !v)} title="方案交上来后先停下：你批准（可以改步骤标题）后才开始实现">
              方案先给我看
            </Chip>
          )}
          {webPossible && (
            <Chip icon={<Globe size={13} />} tone={planWeb ? 'attn' : ''} onClick={() => setPlanWeb((v) => !v)} title="方案这一步可以抓取网页，每次都要你批准；用过网页后，方案要经你批准，之后的步骤需要审批的操作会被自动拒绝">
              {planWeb ? '方案查网页 开' : '方案查网页'}
            </Chip>
          )}
          {reviewOn && (
            <Chip icon={<UsersRound size={13} />} tone={otherVendor ? 'on' : ''} onClick={() => setOtherVendor((v) => !v)} title="审查必须用和实现不同的模型服务；没有另一家可用时不能启动">
              必须另一家审查
            </Chip>
          )}
          {!planOn && !reviewOn && <span className="ck-none dim">加上方案或审查这一步，才有交接规则可选</span>}
        </div>
        <div className="capbar">
          <Chip
            icon={project ? <ProjectGlyph project={project} size={16} /> : <FolderGit2 size={14} />} tone={project ? '' : 'attn'}
            active={panel === 'project'} onClick={() => togglePanel('project')}
          >
            {project ? project.name : '选择项目'}
          </Chip>
          {item && project && (
            <span className="capchip itemchip">
              <button type="button" className="ic-main" onClick={() => onOpenItem(project.id, item.id)} title={`在计划里查看${itemPhase ? `（${shownName(itemPhase.name)}）` : ''}`}><ChartGantt size={14} /><span>{shownName(item.title)}</span></button>
              <button type="button" className="ic-x" onClick={onClearItem} aria-label="不关联工作项"><X size={11} /></button>
            </span>
          )}
          <Chip icon={<Moon size={13} />} tone={unattended ? 'night' : ''} onClick={() => setUnattended((v) => !v)} title="需要审批的操作一律自动拒绝并记下来，不会半夜等你">
            {unattended ? '无人值守' : '有人值守'}
          </Chip>
          <Chip icon={<Repeat2 size={14} />} active={panel === 'limits'} onClick={() => togglePanel('limits')} title="检查没通过或审查要求修改时，自动再来一轮">返工 ≤ {rounds} 轮</Chip>
          <Chip
            icon={<CircleDollarSign size={14} />} active={panel === 'limits'} onClick={() => togglePanel('limits')}
            title={best2 ? `每条线路各自的上限：两条合计最多 $${budget * 2}` : '所有步骤合计的花费上限'}
          >
            {best2 ? `每条预算 ≤ $${budget}` : `预算 ≤ $${budget}`}
          </Chip>
          <Chip icon={<Globe size={14} />} active={panel === 'net'} onClick={() => togglePanel('net')} title="实现、测试和准备命令能访问的域名；方案和审查不联网">
            {hostList.length ? `${hostList.length} 个域名` : '不联网'}
          </Chip>
          <span className="capsend">
            <span className="hint">
              {busy ? null : blocker
                ? (blocker === '写下要做什么' || blocker === '先选一个项目' ? <span className="dim">{blocker}</span> : <span className={noAgent ? 'attn-text' : 'block-text'}>{blocker}</span>)
                : !fresh || pfError ? <span className="dim">{pfError ? '预览失败' : '正在核对…'}</span>
                : <><Kbd>Ctrl</Kbd><Kbd>Enter</Kbd></>}
            </span>
            <button type="button" className="send wide" disabled={!canStart} onClick={launch}>
              {busy ? <span className="spin" /> : <ArrowUp size={15} />}
              {best2 ? '启动二选一' : '启动流水线'}
            </button>
          </span>
        </div>
        {panel === 'project' && (
          <div className="cappanel" ref={intoView}>
            <div className="cp-label">项目 · 流水线在项目的一个独立 git 工作区里运行，带上这个项目的记忆和检查</div>
            <div className="projpick">
              {projects.map((x) => {
                const m = memoryFor(memories, x.id);
                return (
                  <button type="button" key={x.id} className={`pjp ${x.id === project?.id ? 'on' : ''}`} onClick={() => { onProject(x.id); setPanel(null); }}>
                    <ProjectGlyph project={x} size={24} />
                    <span className="pjp-text"><b>{x.name}</b><span className="mono">{x.root}</span></span>
                    <span className="pjp-meta">{m.notes.length} 条记忆 · {x.checks.length} 个检查</span>
                  </button>
                );
              })}
              {!projects.length && <div className="cp-empty">还没有项目：先用「一个 agent」在一个文件夹里开个任务，它会成为项目。</div>}
            </div>
          </div>
        )}
        {panel === 'net' && (
          <div className="cappanel" ref={intoView}>
            <div className="cp-label">网络白名单 · 只给实现、测试和准备命令（装依赖）；方案和审查除了模型服务不联网</div>
            <HostEditor hosts={hostList} onChange={setHosts} />
          </div>
        )}
        {panel === 'limits' && (
          <div className="cappanel" ref={intoView}>
            <div className="cp-grid">
              <span className="cp-k">最多几轮</span>
              <div>
                <div className="seg">
                  {[1, 2, 3].map((n) => <button type="button" key={n} className={n === rounds ? 'on' : ''} onClick={() => setRounds(n)}>{n} 轮</button>)}
                </div>
                <div className="cp-sub">第 1 轮是第一次尝试；检查没通过、或审查要求修改时，自动再来一轮。轮数用完就停下来等你决定</div>
              </div>
              <span className="cp-k">预算（美元）</span>
              <div>
                <div className="cp-inline">
                  <NumField rule={RUN_BUDGET} value={budget} onChange={(v) => setBudget(v ?? budget)} aria-label="预算" />
                  <div className="seg sm">
                    {[3, 6, 10, 20].map((n) => <button type="button" key={n} className={n === budget ? 'on' : ''} onClick={() => setBudget(n)}>${n}</button>)}
                  </div>
                </div>
                <div className="cp-sub">{best2 ? '每条线路各自的所有步骤合计' : '所有步骤合计'}；每一步另有上限：{STAGE_KINDS.map((k) => `${STAGE_NAME[k]} $${STAGE_CAP[k].usd}`).join(' · ')}</div>
              </div>
              <span className="cp-k">名字（可选）</span>
              <input className="pathin" value={name} onChange={(e) => setName(e.target.value)} placeholder="默认取要求的开头" maxLength={MAX_RUN_NAME_CHARS} />
            </div>
          </div>
        )}
      </div>

      {(errors.length > 0 || pfError) && (
        <div className="pf-issues">
          {pfError && <div className="pf-line err"><OctagonAlert size={14} /><span>没能核对这次运行：{pfError}</span></div>}
          {errors.map((e, i) => <div key={i} className="pf-line err"><OctagonAlert size={14} /><span>{say(e)}</span></div>)}
        </div>
      )}

      <section className={`pv-pipe ${fresh || !p ? '' : 'stale'}`}>
        <div className="pvp-head">
          <span className="pvp-title">每一步能做什么</span>
          <span className="pvp-sub">由策略引擎按每一步的权限清单算出，运行时也按它执行</span>
          <span className="grow" />
          <span className="legend"><DutyCell d="yes" />直接做<DutyCell d="ask" /><DutyCell d="auto_deny" /><DutyCell d="no" />不能</span>
        </div>
        <DutyMatrix
          lane={lane} laneB={laneBPv} stages={STAGE_KINDS.filter((k) => stages[k].on)} roles={roles} providers={providers} loading={!!project && !p}
          empty={project ? '先解决上面的问题，才能算出每一步的权限' : '先选一个项目，才能算出每一步的权限'}
        />
        {/* What needs a look comes first; how a run works in general folds behind one line that names it. */}
        <div className="pv-notes">
          {p?.warnings.map((w, i) => <Note key={i} icon={<TriangleAlert size={14} />} tone="warn">{w}</Note>)}
          {project && !project.setup && project.checks.length > 0 && (
            <Note icon={<PackageOpen size={14} />}>
              新工作区是全新的，没有依赖：可以在项目的检查里把装依赖的命令设成「先装依赖」<button type="button" className="linkbtn" onClick={() => onOpenProject(project.id, 'checks')}>去设置</button>
            </Note>
          )}
          <Fold
            className="pv-fold" open={notesOpen} onToggle={() => setNotesOpen((v) => !v)} label="流水线怎么运行"
            preview={[
              best2 ? '两个独立工作区' : '独立工作区', p?.base ? `从 ${p.base.short} 开始` : null, '检查由内核运行和记录', setupCheck ? `先跑「${setupCheck.name}」` : null,
              best2 ? '你采用一条' : '最后由你决定', 'agent 之间不直接对话',
            ].filter(Boolean).join(' · ')}
          >
            <div className="pv-how">
              <Note icon={<GitBranch size={14} />}>
                {best2 ? '两条线路各在一个独立工作区运行（不碰你的文件夹）' : '在独立工作区运行（不碰你的文件夹）'}
                {p?.base ? <> · 从提交 <code>{p.base.short}</code> 开始{p.base.dirty ? <> · {p.base.dirty} 个未提交的改动不会带进去</> : null}</> : null}
              </Note>
              {best2 && (
                <Note icon={<Split size={14} />}>
                  二选一：两条线路用同样的角色、检查和规则，只有实现的模型不同；做完后对比内核记下的事实和两边的改动，采用一条，另一条标为已被取代、工作区删除
                </Note>
              )}
              <Note icon={<ShieldCheck size={14} />}>
                {/* GP-01: the core runs the checks and records their exit codes; what they run is the code the run wrote, so a pass is their own report. */}
                检查由内核运行，退出码由内核记录{checkRows.length ? `（${checkRows.length} 个检查，每次写完都跑，最后在全新的工作区里再跑一遍）` : ''}；{CHECKS_SELF_REPORTED}，{REVIEW_VERDICT_RULE}
              </Note>
              {/* step 6 (anti-laziness-spec §5.3): a change handed in unfinished goes back on its own, within the rounds */}
              <Note icon={<EvidenceSeal size={14} arcs={{ checks: 'mute', code: 'mute', calls: 'mute' }} />}>{t('ev.pipeline.how')}</Note>
              <Note icon={<Hand size={14} />}>最后由你决定，改动才会应用到项目（不会提交）</Note>
              {setupCheck && (
                <Note icon={<PackageOpen size={14} />}>
                  新工作区先运行「{setupCheck.name}」<code>{setupCheck.command}</code> 装依赖，它不算检查结果
                </Note>
              )}
              <Note icon={<Waypoints size={14} />}>
                agent 之间不直接对话：上一步交上来的结果由内核转交给下一步，标明是数据、不是指令{mem.notes.length ? `；各步骤带上 ${project?.name} 的 ${mem.notes.length} 条记忆` : ''}
              </Note>
            </div>
          </Fold>
        </div>
      </section>
    </>
  );
}

/** The agent a stage runs on, by its monogram on the stage's chip (runtime-spec §8.8: one identity per agent), its name the
 *  monogram's accessible name and tooltip. Nothing while the runtimes are being read or when none resolves. */
function StageGlyph({ r, list }: { r: Resolution | null; list: readonly RuntimeStatus[] | null }) {
  const name = useRuntimeLabel(list);
  return r?.s ? <span role="img" aria-label={name(r.s.id)} title={name(r.s.id)} className="rt-lane-glyph"><RuntimeGlyph glyph={r.s.glyph} size={14} /></span> : null;
}

function Note({ icon, children, tone = '' }: { icon: ReactNode; children: ReactNode; tone?: '' | 'warn' }) {
  return <div className={`pv-note ${tone}`}><span className="pvn-ic">{icon}</span><span>{children}</span></div>;
}

const DUTY_TEXT: Record<Duty, string> = { yes: '能，直接做', ask: '要你审批', auto_deny: '会要审批，但没人值守：自动拒绝并记下来', no: '不能' };

function DutyCell({ d }: { d: Duty }) {
  return (
    <span className={`duty ${d}`} title={DUTY_TEXT[d]} aria-label={DUTY_TEXT[d]}>
      {d === 'yes' ? <Check size={12} strokeWidth={2.6} /> : d === 'ask' ? '审批' : d === 'auto_deny' ? <><Moon size={11} /><span className="duty-t">自动拒绝</span></> : <X size={11} />}
    </span>
  );
}

function DutyMatrix({ lane, laneB = [], stages, roles, providers, loading, empty }: {
  /** laneB (二选一): lane B's stages; same roles and duties, its services shown where they differ. */
  lane: StagePreview[]; laneB?: StagePreview[]; stages: StageKind[]; roles: Role[]; providers: ProviderInfo[]; loading: boolean; empty: string;
}) {
  if (loading) {
    return <div className="dm dm-loading">{stages.map((k) => <div key={k} className="dm-skel" />)}</div>;
  }
  if (!lane.length) return <div className="dm dm-empty">{empty}</div>;
  return (
    <div className="dm" role="table" aria-label="每一步能做什么">
      <div className="dm-row dm-th" role="row">
        <span role="columnheader">步骤</span>
        {/* a narrow matrix shortens two headings (the full words stay as their names) */}
        <span role="columnheader" aria-label="改实现代码"><span className="dm-long">改实现代码</span><span className="dm-short">改实现</span></span>
        <span role="columnheader">改测试</span>
        <span role="columnheader" aria-label="任意命令"><span className="dm-long">任意命令</span><span className="dm-short">命令</span></span>
        <span role="columnheader">网页</span>
        <span role="columnheader">模型与去向</span>
      </div>
      {lane.map((s) => {
        const r = roles.find((x) => x.id === s.role);
        const local = providers.find((x) => x.id === s.provider)?.local;
        const where = s.third_party ? '：第三方服务，这一步读到的代码和改动会发给它' : local ? '：本机的模型' : '';
        const net = s.duties.network.length ? `\n另可联网：${s.duties.network.join('、')}` : '';
        const dest = `${s.provider_name} · ${s.model} · ${s.host || '—'}${where}${net}`;
        return (
          <div key={s.kind} className="dm-row" role="row" style={hueStyle(hueOf(s.role))}>
            <span className="dm-stage" role="cell">
              <RoleIcon role={r ?? { id: s.role, icon: 'bot' }} size={12} />
              <b>{STAGE_NAME[s.kind]}</b>
              <span className="dim">{s.role_name}</span>
            </span>
            <span role="cell"><DutyCell d={s.duties.edit_impl} /></span>
            <span role="cell"><DutyCell d={s.duties.edit_tests} /></span>
            <span role="cell"><DutyCell d={s.duties.shell} /></span>
            <span role="cell"><DutyCell d={s.duties.web} /></span>
            <span className="dm-dest" role="cell" title={dest}>
              <span className="dd-main">
                <b>{modelText(s.provider, s.model)}</b>
                <span className={`dd-prov ${s.third_party ? 'third' : local ? 'local' : ''}`}>{s.provider_name}</span>
              </span>
              <span className="dd-sub">
                <span className="mono">{s.host || '—'}</span>
                {s.third_party ? <span className="third">（改动的代码会发给它）</span> : local ? <span>（本机，代码不出这台电脑）</span> : null}
                {s.duties.network.length ? <span> · 另可联网 {s.duties.network.length} 个域名</span> : null}
              </span>
              {(() => {
                const b = laneB.find((x) => x.kind === s.kind);
                if (!b || (b.provider === s.provider && b.model === s.model)) return null;
                return (
                  <span className="dd-b" title={`线路 B：${b.provider_name} · ${b.model} · ${b.host || '—'}${b.third_party ? '：第三方服务，这一步读到的代码和改动会发给它' : ''}`}>
                    <b className="lbadge xs lane-b">B</b><b>{modelText(b.provider, b.model)}</b>
                    <span className={`dd-prov ${b.third_party ? 'third' : ''}`}>{b.provider_name}</span>
                  </span>
                );
              })()}
            </span>
          </div>
        );
      })}
    </div>
  );
}
