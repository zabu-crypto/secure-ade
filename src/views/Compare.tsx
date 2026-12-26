// 二选一 (best of two): both lanes of a group side by side. Everything here is what the core
// recorded (compare_runs): each lane's facts, the ones that differ first and the ones that are
// the same folded behind one line, the files each changed split three ways, and for one file the
// difference between the two results. Nothing ranks the lanes, and no agent text is shown. 「采用 A / 采用 B」 opens
// that lane's own 你决定: its whole patch from its start is shown there, under the same rules as
// any Apply; the core refuses a lane once the other one was taken.
import {
  ArrowRight, Check, CircleDollarSign, FileDiff, GitCommitHorizontal, Hand, Moon, ShieldCheck, Sparkles, Split, TriangleAlert, X,
} from 'lucide-react';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { api, reveal, type Compare, type Project, type ProviderInfo, type Retry, type Run, type RuntimeStatus, type StageUse, type Why } from '../api';
import { parseCoreText } from '../i18n/core';
import { useI18n } from '../i18n/react';
import { laneAgent } from '../runtimes';
import { hueOf, hueStyle, ProjectGlyph } from '../agents';
import { providerName } from '../providers';
import {
  amountParts, checksText, chosenLane, envChangedFor, compareRows, COMPARE_RELOAD_MS, END_TEXT, gradeWords, groupPhase, isWorking, laneName, mapModel, runActions, runPhase, sameLabel, short, shownName,
  siblingTaken, compareReviewText, laneHeads, splitFacts, STAGE_NAME, whyText as whyWords, type FactRow, type MapCell,
} from '../runinfo';
import { Empty, Fold, Orb, useDockHeight } from '../ui';
import { patchModel, VIEW_KB } from '../diff';
import { modelLabel } from '../util';
import { Tip } from '../tip';
import { DiffPane } from './Changes';
import { RuntimeName, useCoreSay, useRuntimes } from './Task';

const usd = (x: number) => `$${x.toFixed(2)}`;
const budgetText = (x: number) => (Number.isInteger(x) ? `$${x}` : usd(x));
const svc = (providers: ProviderInfo[], provider: string, model: string) => `${providerName(providers, provider)} · ${provider === 'anthropic' ? modelLabel(model) : model}`;

export function ComparePane(p: {
  lanes: Run[]; projects: Project[]; providers: ProviderInfo[]; activity: Record<string, string>;
  onRun: (r: Run) => void; onOpenRun: (id: string, view?: 'live' | 'decide') => void; onOpenProject: (id: string) => void; onError: (m: string) => void;
}) {
  const { lanes, providers } = p;
  const [a, b] = lanes;
  // each lane's agent (runtime-spec §8.3: one prompt, two agents, side by side)
  const runtimes = useRuntimes();
  const [cmp, setCmp] = useState<Compare | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [diffErr, setDiffErr] = useState<string | null>(null);
  const [path, setPath] = useState<string | null>(null);
  // The file the comparison in hand was asked for: its A→B diff is that file's, no other's.
  const [cmpPath, setCmpPath] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Facts follow the lanes: reload after their records change (a short pause while they work).
  const stamp = lanes.map((r) => `${r.id}:${r.updated_ms}:${r.state.kind}`).join('|');
  useEffect(() => {
    if (!a || !b) return;
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      api.compareRuns(a.id, b.id, path)
        .then((c) => ({ c, e: null as string | null }))
        .catch((e) => (path == null ? Promise.reject(e) : api.compareRuns(a.id, b.id, null).then((c) => ({ c, e: String(e) }))))
        .then(({ c, e }) => { if (live) { setCmp(c); setCmpPath(path); setErr(null); setDiffErr(e); } })
        .catch((e) => { if (live) setErr(String(e)); })
        .finally(() => { if (live) setLoading(false); });
    }, cmp ? COMPARE_RELOAD_MS : 0);
    return () => { live = false; clearTimeout(t); };
  }, [a?.id, b?.id, path, stamp]); // eslint-disable-line react-hooks/exhaustive-deps
  // First shown: a file both lanes changed, else the first either changed.
  useEffect(() => {
    if (cmp && path == null) setPath(cmp.both[0] ?? cmp.only_a[0] ?? cmp.only_b[0] ?? null);
  }, [cmp]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!a || !b) {
    const only = a ?? b;
    return (
      <div className="pane-center">
        <Empty icon={<Split size={20} />} title="这一组只剩一条线路" hint="另一条的记录已经清理了。结束很久的运行会自动删除，审计链里的记录还在。" />
        {only && <button type="button" className="btn ghost" onClick={() => p.onOpenRun(only.id)}>打开线路 {laneName(only.lane)}</button>}
      </div>
    );
  }

  const ph = groupPhase(lanes);
  const project = p.projects.find((x) => x.id === a.project);
  const sameBase = cmp ? cmp.same_base : !!a.wt && a.wt.base === b.wt?.base;
  const nowText = (r: Run) => p.activity[r.id] ?? runPhase(r).label;
  const { differ, same } = splitFacts(cmp ? compareRows(cmp, (u: StageUse) => svc(providers, u.provider, u.model)) : []);

  return (
    <div className={`task run cmp ${ph.tone === 'running' ? 'glow-run' : ph.tone === 'attn' ? 'glow-attn' : ''}`}>
      <header className="task-head">
        <div className="th-main">
          <div className="th-title">
            <Orb state={ph.tone} />
            <h2 data-page-title>{shownName(a.name)}</h2>
            <span className="cmp-tag"><Split size={11} />二选一</span>
            <span className={`state-tag ${ph.tone}`}>{ph.label}</span>
          </div>
          <div className="run-now cmp-now">
            {lanes.map((r) => (
              <span key={r.id} className={`cn-lane lane-${laneName(r.lane).toLowerCase()}`}>
                <b className="lbadge sm">{laneName(r.lane)}</b>
                {isWorking(r) && <span className="spin sm" />}
                <span>{nowText(r)}</span>
              </span>
            ))}
          </div>
          <div className="th-meta">
            {project && <button type="button" className="th-proj" onClick={() => p.onOpenProject(project.id)}><ProjectGlyph project={project} size={16} />{project.name}</button>}
            {a.wt && <span className="mono"><GitCommitHorizontal size={12} />{sameBase ? `都基于 ${short(a.wt.base)}` : `基于 ${short(a.wt.base)} / ${short(b.wt?.base)}`}</span>}
            <span title="两条线路各有自己的预算"><CircleDollarSign size={12} />每条预算 {budgetText(a.spec.budget_usd)} · 共花 {usd(a.spent_usd + b.spent_usd)}</span>
            {a.spec.unattended && <span title="需要审批的操作一律自动拒绝并记下来"><Moon size={12} />无人值守</span>}
          </div>
        </div>
      </header>

      {/* The content scrolls under the floating 采用 bar and keeps its height clear at the end. */}
      <div className="cmp-host dock-host">
        <div className="cmp-body dock-scroll">
          <p className="cmp-lede">
            两条线路从{sameBase ? '同一个提交' : '各自的提交'}开始，各在独立的工作区里实现和检查。{compareReviewText(lanes)}
            下面只摆内核记下的事实，不打分也不排名。
          </p>
          <div className="lanes2">
            {lanes.map((r) => <LaneCard key={r.id} run={r} lanes={lanes} providers={providers} runtimes={runtimes} onOpen={() => p.onOpenRun(r.id)} />)}
          </div>

          {err && <div className="note error">{err}</div>}

          <FactsTable differ={differ} same={same} ready={!!cmp} failed={!!err} loading={loading} notes={cmp?.notes ?? []} />

          {cmp && <FilesAB cmp={cmp} lanes={lanes} path={path} diffFor={cmpPath} diffErr={diffErr} loading={loading} onPath={setPath} />}
        </div>
        <AdoptBar lanes={lanes} onOpen={(r) => p.onOpenRun(r.id, 'decide')} />
      </div>
    </div>
  );
}

// ----- the facts: what differs first, what is the same folded behind one line -------------------

/** One lane's value of a fact. A count or amount has its digits in tabular figures and its words
 *  quieter; a dot carries the fact's own state (a failed check is red in either lane). */
function FactValue({ text, tone, num, lane }: { text: string; tone: FactRow['ta']; num: boolean; lane: 'a' | 'b' }) {
  return (
    <span className={`ft-v lane-${lane} ${tone ? `t-${tone}` : ''}`} role="cell">
      {tone && <i className={`ft-dot ${tone}`} aria-hidden="true" />}
      <span className="ft-t">
        {num
          ? amountParts(text).map((x, i) => (x.kind === 'word' ? <span key={i} className="ft-u">{x.text}</span> : <b key={i} className={x.sign === '+' ? 'n-add' : x.sign === '−' ? 'n-del' : 'ft-n'}>{x.text}</b>))
          : text}
      </span>
    </span>
  );
}

function FactRows({ rows, kind }: { rows: FactRow[]; kind: 'who' | 'diff' | 'same' }) {
  return (
    <>
      {rows.map((row) => (
        <div key={row.key} className={`ft-row ${kind}`} role="row">
          <span className="ft-k" role="rowheader">{row.label}</span>
          <FactValue text={row.a} tone={row.ta} num={row.num} lane="a" />
          <FactValue text={row.b} tone={row.tb} num={row.num} lane="b" />
        </div>
      ))}
    </>
  );
}

function FactsTable({ differ, same, ready, failed, loading, notes }: {
  differ: FactRow[]; same: FactRow[]; ready: boolean; failed: boolean; loading: boolean; notes: string[];
}) {
  // Who did each lane's work differs by design in a best-of-2: it names the lanes' columns, and is
  // not counted among the differences (AU-6).
  const { who, rest } = laneHeads(differ);
  // Nothing differs: there is nothing to put first, so the facts are simply shown.
  const [open, setOpen] = useState<boolean | null>(null);
  const shown = open ?? (ready && rest.length === 0);
  const head = (first: string, hidden = false) => (
    <div className={`ft-row th ${hidden ? 'sr-only' : ''}`} role="row">
      <span role="columnheader">{first}</span>
      <span role="columnheader" className="lane-a"><b className="lbadge sm">A</b>线路 A</span>
      <span role="columnheader" className="lane-b"><b className="lbadge sm">B</b>线路 B</span>
    </div>
  );
  return (
    <section className="cmp-facts">
      <div className="dk-title">
        <ShieldCheck size={14} />内核记下的事实
        <span className="dim">· {!ready ? (failed ? '没能读取' : '正在读取') : rest.length ? '不一样的在前，相同的收起' : '除了谁来做，两条线路各项都一样'}</span>
        {loading && <span className="spin sm" />}
      </div>
      <div className="ft-card">
        <div className="ft-table" role="table" aria-label="两条线路不一样的事实">
          {head(rest.length ? `不一样的 ${rest.length} 项` : ready ? '没有不一样的' : '事实')}
          <FactRows rows={who} kind="who" />
          <FactRows rows={rest} kind="diff" />
          {!ready && !failed && [0, 1, 2].map((i) => <div key={i} className="ft-row skel" role="row"><span /><span /><span /></div>)}
        </div>
        {same.length > 0 && (
          <Fold className="ft-fold" label={sameLabel(rest.length, same.length)} preview={same.map((r) => r.label).join('、')} open={shown} onToggle={() => setOpen(!shown)}>
            <div className="ft-table" role="table" aria-label="两条线路相同的事实">
              {head('相同的', true)}
              <FactRows rows={same} kind="same" />
            </div>
          </Fold>
        )}
      </div>
      {notes.length > 0 && <ul className="cmp-notes">{notes.map((n) => <li key={n}><TriangleAlert size={12} />{n}</li>)}</ul>}
    </section>
  );
}

// ----- a lane: who implemented it, where it is, its stages in the latest round -----------------

function LaneCard({ run, lanes, providers, runtimes, onOpen }: { run: Run; lanes: Run[]; providers: ProviderInfo[]; runtimes: readonly RuntimeStatus[] | null; onOpen: () => void }) {
  const L = laneName(run.lane);
  const ph = runPhase(run);
  const imp = run.spec.stages.find((s) => s.kind === 'implement');
  const agent = laneAgent(run);
  const say = useCoreSay(runtimes);
  const { t } = useI18n();
  // why the lane waits, in a line: an implementer that reported it is blocked says the catalog's title (anti-laziness-spec
  // §5.3); anything else as runinfo.ts says it
  const whyLine = (w: Why, retry?: Retry) => (w.kind === 'blocked' ? t('ev.needs.blocked.title') : whyWords(w, retry));
  // and a stage that did not start says the core's reason from the catalog, its runtime by name (the Part A check's deviation 4)
  const whyText = (w: Why, retry?: Retry) => (w.kind === 'start_failed' && parseCoreText(w.error) ? say(w.error) : whyLine(w, retry));
  const chosen = chosenLane(lanes);
  const superseded = run.outcome?.kind === 'discarded' && run.outcome.by.startsWith('sibling:');
  return (
    <section className={`lane lane-${L.toLowerCase()} ${chosen?.id === run.id ? 'chosen' : ''} ${superseded ? 'superseded' : ''}`}>
      <div className="ln-top">
        <b className="lbadge">{L}</b>
        <div className="ln-who">
          <div className="ln-imp rt-inline-row">
            {agent && <><RuntimeName id={agent} list={runtimes} size={14} className="ln-agent" /><span className="dim" aria-hidden="true">·</span></>}
            <span>{imp ? svc(providers, imp.provider, imp.model) : '—'}</span>{imp?.third_party && <i className="third-tag">第三方</i>}
          </div>
          <div className="ln-sub"><Orb state={ph.tone} size={7} />{ph.label}{run.grade && <span className={`dc-grade g-${gradeWords(run).tone}`}>{gradeWords(run).chip}</span>}</div>
          {/* Why the lane waits (an apply that conflicted or failed, a stopped stage), in one or two lines (UI-11). */}
          {run.state.kind === 'needs_you' && <div className="ln-why">{reveal(whyText(run.state.why, run.state.retry))[0]}</div>}
        </div>
        <span className="grow" />
        {chosen?.id === run.id && <span className="ln-mark ok"><Check size={12} strokeWidth={2.6} />{run.outcome?.kind === 'kept_branch' ? '已保留' : run.state.kind === 'applying' ? '正在应用' : '已采用'}</span>}
        {superseded && <span className="ln-mark">已被取代</span>}
      </div>
      <LaneRail run={run} providers={providers} />
      <div className="ln-foot">
        <span className="mono dim">{run.id}</span>
        <span className="grow" />
        <button type="button" className="linkbtn" onClick={onOpen}>看这条线路<ArrowRight size={12} /></button>
      </div>
    </section>
  );
}

/** The lane's latest round as a rail of small nodes: stages in their role's hue, the core's checks
 *  as diamonds, the clean room, then you. Each node travels with the wire that leads into it, so a
 *  rail too long for its card wraps to a second line (never clips) and the line still reads on. */
function LaneRail({ run, providers }: { run: Run; providers: ProviderInfo[] }) {
  const m = useMemo(() => mapModel(run), [run]);
  const row = m.rows[m.rows.length - 1];
  const liveN = run.state.kind === 'stage' ? run.state.attempt : null;
  if (!row) return null;
  return (
    <div className="lrail">
      <span className="lr-round" title={m.rows.length > 1 ? `一共 ${m.rows.length} 轮，这里是最后一轮` : '第 1 轮'}>r{row.round}</span>
      {row.cells.map((c, i) => (
        <span key={c.key} className="lr-seg">
          {i > 0 && <i className={`lr-wire ${c.t !== 'you' && isGhost(c) ? 'ghost' : ''}`} />}
          <RailCell c={c} run={run} liveN={liveN} providers={providers} />
        </span>
      ))}
    </div>
  );
}

const isGhost = (c: MapCell) => (c.t === 'stage' ? c.ghost || !c.attempts.length : c.t === 'check' ? c.ghost && !c.live : false);

function RailCell({ c, run, liveN, providers }: { c: MapCell; run: Run; liveN: number | null; providers: ProviderInfo[] }) {
  if (c.t === 'stage') {
    const at = c.attempts[c.attempts.length - 1];
    const role = at?.role ?? run.spec.stages.find((s) => s.kind === c.col.stage)?.role ?? 'implementer';
    const live = !!at && at.n === liveN;
    const ok = at?.end === 'submitted';
    const failed = !!at?.end && !ok;
    // What the node stands for, on hover and on keyboard focus alike (AU-14): the stage, its service, how it ended.
    const tip = at ? `${STAGE_NAME[at.kind]} · ${svc(providers, at.provider, at.model)} · ${at.end ? END_TEXT[at.end] : '进行中'}` : '还没开始';
    return (
      <Tip lines={[tip]} side="down">
        {(describedBy) => (
          <span className={`lr-node ${!at ? 'ghost' : ''} ${live ? 'live' : ''} ${failed ? 'failed' : ''}`} style={hueStyle(hueOf(role))} tabIndex={0} aria-describedby={describedBy}>
            <i className="lr-dot" />{STAGE_NAME[c.col.stage!]}
            {live ? <span className="spin xs" /> : ok ? <Check size={10} strokeWidth={2.8} /> : failed ? <X size={10} strokeWidth={2.8} /> : null}
          </span>
        )}
      </Tip>
    );
  }
  if (c.t === 'check') {
    const v = c.verifies[c.verifies.length - 1];
    const clean = c.col.kind === 'clean';
    const state = c.live ? 'live' : !v ? 'ghost' : v.ok ? 'ok' : 'bad';
    // The checks as the cards summarise them (runinfo checksText): a clean room whose setup failed
    // leads with 「准备 ✗」, whatever its checks said (W5), and one after the check environment changed
    // with 「检查环境 ✗」 (AW4-3).
    const tip = v ? `${clean ? '净室复检' : '内核检查'}：${checksText(v, envChangedFor(run, v))}` : c.live ? '检查中' : '还没到';
    if (!clean) {
      return (
        <Tip lines={[tip]} side="down">
          {() => <span className={`lr-check ${state}`} aria-label={tip} role="img" tabIndex={0}>{state === 'ok' ? <Check size={7} strokeWidth={4} /> : state === 'bad' ? <X size={7} strokeWidth={4} /> : null}</span>}
        </Tip>
      );
    }
    return (
      <Tip lines={[tip]} side="down">
        {(describedBy) => (
          <span className={`lr-node clean ${state}`} tabIndex={0} aria-describedby={describedBy}>
            <Sparkles size={10} />净室
            {state === 'live' ? <span className="spin xs" /> : state === 'ok' ? <Check size={10} strokeWidth={2.8} /> : state === 'bad' ? <X size={10} strokeWidth={2.8} /> : null}
          </span>
        )}
      </Tip>
    );
  }
  return <span className={`lr-you s-${c.state}`} title={c.label} aria-label={c.label}><Hand size={11} /></span>;
}

// ----- files: both, only A, only B; and A → B for the one picked ---------------------------------

/** Made once: the diff pane is not drawn again for an equal head. */
const abHead = <span className="ab-head"><b className="lbadge xs lane-a">A</b><ArrowRight size={11} /><b className="lbadge xs lane-b">B</b></span>;

function FilesAB({ cmp, lanes, path, diffFor, diffErr, loading, onPath }: {
  cmp: Compare; lanes: Run[]; path: string | null; diffErr: string | null; loading: boolean; onPath: (p: string) => void;
  /** The file `cmp.diff` was asked for: until the answer for `path` is here, nothing is said about it. */
  diffFor: string | null;
}) {
  const [a, b] = lanes;
  const stat = (r: Run, f: string) => r.patch?.files.find((x) => x.path === f) ?? r.attempts.flatMap((x) => x.files).reverse().find((x) => x.path === f);
  const flagged = (f: string) => [a, b].some((r) => r.patch?.flags.some((x) => x.path === f));
  const groups: { key: string; title: string; files: string[]; who: Run[] }[] = [
    { key: 'both', title: '两边都改了', files: cmp.both, who: [a, b] },
    { key: 'a', title: '只有 A 改了', files: cmp.only_a, who: [a] },
    { key: 'b', title: '只有 B 改了', files: cmp.only_b, who: [b] },
  ];
  // Parsed once per answer, against the core's own list for it: never another file in its place.
  const m = useMemo(() => (cmp.diff?.git ? patchModel({ list: cmp.diff.files, text: cmp.diff.diff, truncated: cmp.diff.truncated }) : null), [cmp.diff]);
  const view = path && m ? m.files[path] : undefined;
  const total = cmp.both.length + cmp.only_a.length + cmp.only_b.length;
  return (
    <section className="cmp-files">
      <div className="dk-title">
        <FileDiff size={14} />两条线路的改动
        <span className="dim">· 右边是 A 的结果到 B 的结果：<b className="n-del">−</b> 只在 A 里，<b className="n-add">+</b> 只在 B 里</span>
      </div>
      <div className="changes ab">
        <div className="ch-list">
          {groups.map((g) => (
            <Fragment key={g.key}>
              <div className={`ab-group k-${g.key}`}>
                {g.key === 'both' ? <span className="lbadge xs mix">AB</span> : <b className={`lbadge xs lane-${g.key}`}>{g.key.toUpperCase()}</b>}
                {g.title}<span className="grow" /><span className="dim">{g.files.length}</span>
              </div>
              {g.files.map((f) => (
                <button type="button" key={f} className={`ch-file ab-file ${path === f ? 'on' : ''} ${flagged(f) ? 'flagged' : ''}`} onClick={() => onPath(f)} title={f}>
                  <span className="fname">
                    <b>{reveal(f.split('/').pop() ?? '')[0]}</b><span className="dim">{reveal(f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '')[0]}</span>
                  </span>
                  <span className="ab-stats">
                    {g.who.map((r) => {
                      const s = stat(r, f);
                      return <span key={r.id} className={`ab-st lane-${laneName(r.lane).toLowerCase()}`}>{g.who.length > 1 && <i>{laneName(r.lane)}</i>}<b className="n-add">+{s?.additions ?? 0}</b><b className="n-del">−{s?.deletions ?? 0}</b></span>;
                    })}
                  </span>
                </button>
              ))}
            </Fragment>
          ))}
          {!total && <div className="ab-none">两条线路都还没有改动</div>}
        </div>
        <div className="diff">
          {!path ? <Empty icon={<FileDiff size={20} />} title="选一个文件" hint="看 A 和 B 的结果在这个文件上有什么不同" />
            : diffErr ? <div className="note error">{diffErr}</div>
              : !cmp.diff || diffFor !== path || (loading && !view && cmp.diff.files.length) ? <div className="pane-center"><span className="spin" /></div>
                : !cmp.diff.git ? <Empty icon={<TriangleAlert size={20} />} title="没有显示差异" hint={cmp.diff.reason ?? '内核没能读出这两个结果的差异'} />
                  // Equal results say nothing about what either lane changed from its start: that is in its own 你决定.
                  : !view ? <Empty icon={<Check size={20} />} title="A 和 B 的结果里，这个文件相同" hint="两条线路可能对它做了同样的改动。每条线路从起点开始改了什么，在它自己的「你决定」里看。" />
                    : view.state === 'shown' ? <DiffPane file={view.file} head={abHead} />
                      : view.state === 'cut' && view.file ? <DiffPane file={view.file} head={abHead} notice={<div className="dp-notice attn"><TriangleAlert size={13} /><span>差异太长，这个文件只显示了前面的部分。</span></div>} />
                        : <Empty icon={<TriangleAlert size={20} />} title="这个文件的差异没有完整显示" hint={view.state === 'mismatch' ? '显示出来的行和内核记录的对不上。' : `差异超过 ${VIEW_KB} KB，这里显示不了。`} />}
          {!cmp.same_base && path && <div className="note info">两条线路的起点不同：差异里也包括两个起点之间的变化</div>}
        </div>
      </div>
    </section>
  );
}

// ----- 采用 A / 采用 B: in the lane's own 你决定, where its whole patch is shown -----------------
// Adopting applies the lane's patch from its base, not the A → B difference this page shows, so
// it happens where that patch is drawn file by file and held against the core's counts, with the
// same ticks and the same gate (src/decide.ts). One Apply path; the core refuses a lane once the
// other one was taken.

function AdoptBar({ lanes, onOpen }: { lanes: Run[]; onOpen: (r: Run) => void }) {
  const chosen = chosenLane(lanes);
  const dock = useDockHeight<HTMLDivElement>();
  if (chosen && chosen.state.kind === 'closed') {
    const L = laneName(chosen.lane);
    return (
      <div className="dock-bar glass" ref={dock}>
        <div className="db-row">
          <span className="ab-done"><Check size={14} strokeWidth={2.6} />{chosen.outcome?.kind === 'kept_branch' ? `线路 ${L} 已保留为分支 ${chosen.outcome.branch}` : `线路 ${L} 已应用到项目`}，另一条已被取代、工作区已删除。</span>
        </div>
      </div>
    );
  }
  const why = (r: Run): string | null => {
    const taken = siblingTaken(lanes, r);
    if (taken) return taken;
    if (r.state.kind === 'closed') return runPhase(r).label;
    if (!runActions(r).apply) return isWorking(r) ? '还在进行，做完并通过净室复检后才能采用' : r.state.kind === 'needs_you' ? '这条线路停下来等你处理：先在它自己的页面里处理' : '没有可以应用的改动';
    return null;
  };
  return (
    <div className="dock-bar glass" ref={dock}>
      <div className="db-row">
        {lanes.map((r) => {
          const no = why(r);
          const L = laneName(r.lane);
          return (
            <button type="button" key={r.id} className={`btn adopt lane-${L.toLowerCase()}`} disabled={!!no} title={no ?? `打开线路 ${L} 的「你决定」，看完它的全部改动后在那里应用`} onClick={() => onOpen(r)}>
              <b className="lbadge xs">{L}</b>查看并采用 {L}<ArrowRight size={12} aria-hidden="true" />
            </button>
          );
        })}
        <span className="grow" />
        <span className="db-hint">{lanes.every((r) => why(r)) ? why(lanes[0]) === why(lanes[1]) ? why(lanes[0]) : '两条线路都做完、通过净室复检后，在这里选一条' : '采用在线路自己的「你决定」里：先看完它从起点开始的全部改动，再应用；另一条会标为已被取代'}</span>
      </div>
    </div>
  );
}
