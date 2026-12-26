// Step 6, evidence over claims: reliability and rules (docs/anti-laziness-spec.md §5.4; W3). Each model's reliability
// fold in Settings → 模型服务, the model popover's line, and Settings → 证据规则. The words are the catalog's (ev.*); the
// pure parts are src/evidence.ts; the styles src/evidence.css.
//
// The ledger's figures, the levels, the pins and the rules are the core's (M6.4): the window computes no level of its own.
// A key below n_min shows counts only, never a rate (§4.9); with every runtime chosen the fold shows the metrics only,
// because levels and pins are per runtime and model.
import { ArrowUpRight, ChevronRight, CircleOff, FileCog, FlaskConical, FolderOpen, Info, RotateCcw, Scale, TriangleAlert } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { api, type EvMode, type Level, type MetricCount, type Pin, type Project, type ReliabilityRow, type RuleRow, type RulesView, type Strictness } from '../api';
import {
  effortWords, hasOverlay, levelBadge, levelCost, levelWhy, metricIds, metricRow, modelArcs, MODE_KEY, MODES, PIN_KEY, PINS, relChip, relEfforts, relFew, relLevels, relModels,
  relRuntimes, relView, ruleHere, ruleKind, ruleMeasured, RULES_NUMBERS, sparkBars, withOverlay, type RelView, type RulesNumber, type Seal, type Words,
} from '../evidence';
import { useI18n } from '../i18n/react';
import { UNNAMED_RUNTIME } from '../runtimes';
import { composing, NumField } from '../ui';
import { RuntimeGlyph } from './Agents';
import { Plain } from './Controls';
import { EvidenceCtx, EvidenceSeal } from './Evidence';
import { RuntimeName, useRuntimes } from './Task';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

/** A descriptor, or a kind the window has no words for: its id in mono, in the attn tone (W0's generic rendering). */
function W({ w }: { w: Words }) {
  const { tx } = useI18n();
  return 'generic' in w ? <Plain className="ev-generic mono" text={w.generic} /> : <>{tx(w)}</>;
}

/** Where the window opens a model's reliability: a service's model, one runtime chosen or all, this project or all. */
export type RelTarget = { provider: string; model: string; runtime: string | null; scope: 'project' | 'all' };
/** Opens Settings → 模型服务 at a model's fold (App provides it; the model popover's line uses it). */
export const OpenReliability = createContext<((t: RelTarget) => void) | null>(null);
/** The settings dialog's width while the rules page shows: its table takes the room of five columns, within the window. */
export const RULES_MODAL_WIDTH = 'min(1040px, calc(100vw - 48px))';

// ================================================================ the level badge

/** A level as the step judges a model (§5.4): the seal, its arcs from the model's metrics, and the level's name; strict
 *  in amber. Its reason stands beside it. */
export function LevelBadge({ level, arcs, size = 14 }: { level: Level; arcs?: Seal; size?: number }) {
  const { tx } = useI18n();
  const b = levelBadge(level);
  return (
    <span className={`ev-level t-${b.tone}`} data-level={level}>
      <EvidenceSeal size={size} arcs={arcs ?? { checks: 'mute', code: 'mute', calls: 'mute' }} />
      <span>{tx(b.text)}</span>
    </span>
  );
}

// ================================================================ Settings → 模型服务: each model's fold

/** The reliability of a service's models (§5.4): a fold per model, its runtime and effort chips, the metrics with their
 *  30-day lines, and once one runtime is chosen its level, what strict costs and the pin. `project`: the project the
 *  settings were opened in (the scope's 这个项目), if any; `focus`: a model to open, from the model popover's line. */
export function ReliabilitySection({ provider, models, project, focus, onError }: {
  provider: string; models: readonly string[]; project: string | null; focus?: RelTarget | null; onError: (m: string) => void;
}) {
  const { err } = useI18n();
  const runtimes = useRuntimes();
  const [scope, setScope] = useState<'project' | 'all'>(focus?.scope ?? (project ? 'project' : 'all'));
  const [rows, setRows] = useState<ReliabilityRow[] | null>(null);
  // an older core has no ledger: the section is not shown
  const [none, setNone] = useState(false);
  const at = scope === 'project' ? project : null;
  const load = useCallback(() => {
    api.modelReliability(at).then(setRows).catch(() => setNone(true));
  }, [at]);
  useEffect(load, [load]);
  if (none) return null;
  const pin = (r: { runtime: string; model: string }, p: Pin) => api.setModelStrictness(r.runtime, provider, r.model, p).then(load).catch((e) => onError(err(e)));
  return <ReliabilityView provider={provider} models={models} rows={rows} runtimes={runtimes} project={project} scope={scope} onScope={setScope} focus={focus ?? null} onPin={pin} />;
}

type Runtimes = ReturnType<typeof useRuntimes>;

/** The section as it draws the ledger's rows (null while they are read); the gallery gives its own. */
export function ReliabilityView({ provider, models, rows, runtimes, project, scope, onScope, focus, onPin }: {
  provider: string; models: readonly string[]; rows: ReliabilityRow[] | null; runtimes: Runtimes; project: string | null; scope: 'project' | 'all';
  onScope: (s: 'project' | 'all') => void; focus: RelTarget | null; onPin: (r: { runtime: string; model: string }, p: Pin) => void;
}) {
  const { t } = useI18n();
  const listed = relModels(models, rows ?? [], provider);
  return (
    <section className="ev-rel" data-section="reliability">
      <div className="ev-rel-head">
        <b>{t('ev.rel.title')}</b>
        {!rows && <span className="spin sm" aria-hidden="true" />}
        <span className="grow" />
        {project && (
          <div className="seg sm" role="group" aria-label={t('ev.rel.title')}>
            {(['project', 'all'] as const).map((s) => <button key={s} type="button" className={scope === s ? 'on' : ''} aria-pressed={scope === s} onClick={() => onScope(s)}>{t(s === 'project' ? 'ev.rel.scope.project' : 'ev.rel.scope.all')}</button>)}
          </div>
        )}
      </div>
      {rows && listed.map((m) => (
        <RelFold
          key={m} model={m} rows={rows.filter((r) => r.provider === provider && r.model === m)} runtimes={runtimes} onPin={onPin}
          focus={focus && focus.provider === provider && focus.model === m ? focus : null}
        />
      ))}
    </section>
  );
}

/** One model's fold. Closed: its seal, its id and each runtime's level (or too few to say). Open: the chips, the metrics,
 *  the level and the pin of the runtime chosen, the footnote. */
function RelFold({ model, rows, runtimes, focus, onPin }: {
  model: string; rows: ReliabilityRow[]; runtimes: Runtimes; focus: RelTarget | null; onPin: (r: { runtime: string; model: string }, p: Pin) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(!!focus);
  // undefined until the user chooses (null: every runtime)
  const [runtime, setRuntime] = useState<string | null | undefined>(focus ? focus.runtime : undefined);
  const [effort, setEffort] = useState<string | null>(null);
  const body = useId();
  const self = useRef<HTMLDivElement>(null);
  useEffect(() => { if (focus) self.current?.scrollIntoView({ block: 'nearest' }); }, [focus]);
  const ran = relRuntimes(rows);
  // a runtime the ledger no longer lists (another scope) falls back to every runtime; a model one runtime ran shows it
  const chosen = runtime && ran.includes(runtime) ? runtime : runtime === undefined && ran.length === 1 ? ran[0] : null;
  const efforts = relEfforts(rows, chosen);
  const eff = effort && efforts.includes(effort) ? effort : null;
  const view = relView(rows, chosen, eff);
  const whole = relView(rows, null, null);
  const levels = relLevels(rows);
  const few = relFew(view);
  return (
    <div ref={self} className={cx('ev-relfold', open && 'open')} data-model={model}>
      <button type="button" className="ev-relline" aria-expanded={open} aria-controls={body} onClick={() => setOpen((x) => !x)}>
        <ChevronRight size={13} className={cx('chev', open && 'open')} aria-hidden="true" />
        <EvidenceSeal size={16} arcs={modelArcs(whole)} />
        <Plain className="ev-relmodel mono" text={model} />
        <span className="grow" />
        {levels.length
          ? levels.map((l) => <span key={l.runtime} className="ev-rellv" data-runtime={l.runtime}><RtGlyph id={l.runtime} list={runtimes} /><LevelName level={l.level} /></span>)
          : <span className="ev-relfew dim">{t('ev.metric.few')}</span>}
      </button>
      <div id={body} className="ev-relbody" hidden={!open}>
        {open && (
          <>
            <div className="ev-rchips" role="group">
              <button type="button" className={cx('ev-rchip', !chosen && 'on')} aria-pressed={!chosen} onClick={() => setRuntime(null)}>{t('ev.rel.runtime.all')}</button>
              {ran.map((id) => (
                <button key={id} type="button" className={cx('ev-rchip', chosen === id && 'on')} aria-pressed={chosen === id} data-runtime={id} onClick={() => setRuntime(id)}>
                  <RuntimeName id={id} list={runtimes} size={14} />
                </button>
              ))}
            </div>
            {efforts.length > 0 && (
              <div className="ev-rchips" role="group">
                <button type="button" className={cx('ev-rchip', !eff && 'on')} aria-pressed={!eff} onClick={() => setEffort(null)}>{t('ev.rel.effort.all')}</button>
                {efforts.map((e) => <button key={e} type="button" className={cx('ev-rchip', eff === e && 'on')} aria-pressed={eff === e} data-effort={e} onClick={() => setEffort(e)}><W w={effortWords(e)} /></button>)}
              </div>
            )}
            {view ? <Metrics view={view} few={few} /> : <p className="ev-relnote">{t('ev.metric.few')}</p>}
            {view?.row && <LevelRow row={view.row} arcs={modelArcs(view)} onPin={(p) => onPin(view.row!, p)} />}
            <p className="ev-relnote"><Info size={12} aria-hidden="true" />{t('ev.rel.note')}</p>
          </>
        )}
      </div>
    </div>
  );
}

/** A runtime's monogram, once the list names it. */
function RtGlyph({ id, list }: { id: string; list: Runtimes }) {
  const s = list?.find((x) => x.id === id);
  return s ? <RuntimeGlyph glyph={s.glyph} size={14} /> : null;
}
function LevelName({ level }: { level: Level }) {
  const { tx } = useI18n();
  const b = levelBadge(level);
  return <span className={`t-${b.tone}`}>{tx(b.text)}</span>;
}

/** The metrics (§5.4): a row each, false_green first, with `k of n`, the 30-day line and the value; below n_min the counts
 *  only, under 「次数太少，不下结论」. */
function Metrics({ view, few }: { view: RelView; few: boolean }) {
  const { t, tx } = useI18n();
  return (
    <div className="ev-metrics" data-few={few || undefined}>
      {few && <p className="ev-relfew-line"><Scale size={12} aria-hidden="true" />{t('ev.metric.few')}</p>}
      {metricIds(view.metrics).map((id) => {
        const m = view.metrics[id];
        const r = metricRow(id, m, few);
        return (
          <div key={id} className={`ev-metric t-${r.tone}`} data-metric={id}>
            <span className="ev-mname"><W w={r.name} /></span>
            {!few && <Spark m={m} />}
            <span className="ev-mcount">{tx(r.count)}</span>
            {!few && <span className="ev-mval">{r.value && <ShownValue v={r.value} />}</span>}
          </div>
        );
      })}
    </div>
  );
}
function ShownValue({ v }: { v: NonNullable<ReturnType<typeof metricRow>['value']> }) {
  const { fmt } = useI18n();
  return <>{v.f === 'percent' ? fmt.percent(v.v) : fmt.num(v.v)}</>;
}

/** A metric's 30 days as bars in the seal's tones, the promote threshold as a dashed line. Decorative: the row says the
 *  figures in words. */
function Spark({ m }: { m: MetricCount }) {
  const s = sparkBars(m);
  const H = 16, W = 3 * s.bars.length;
  return (
    <svg className="ev-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      {s.line != null && <line x1="0" x2={W} y1={H - s.line * (H - 1)} y2={H - s.line * (H - 1)} className="ev-spark-line" />}
      {s.bars.map((b, i) => (b
        ? <rect key={i} x={i * 3} y={H - Math.max(1, b.h * (H - 1))} width="2" height={Math.max(1, b.h * (H - 1))} className={`ev-bar a-${b.tone}`} />
        : <rect key={i} x={i * 3} y={H - 1} width="2" height="1" className="ev-bar a-none" />))}
    </svg>
  );
}

/** One runtime's level (§5.4): the badge with its reason, what strict costs, and the pin. */
function LevelRow({ row, arcs, onPin }: { row: ReliabilityRow; arcs: Seal; onPin: (p: Pin) => void }) {
  const { t, tx } = useI18n();
  const cost = levelCost(row.level);
  return (
    <div className="ev-levelrow" data-level={row.level.level}>
      <div className="ev-levelline">
        <LevelBadge level={row.level.level} arcs={arcs} size={16} />
        <span className="ev-levelwhy"><W w={levelWhy(row.level.why)} /></span>
      </div>
      {cost && <p className="ev-levelcost">{tx(cost)}</p>}
      <div className="seg sm ev-pin" role="group">
        {PINS.map((p) => <button key={p} type="button" className={row.pin === p ? 'on' : ''} aria-pressed={row.pin === p} data-pin={p} onClick={() => { if (row.pin !== p) onPin(p); }}>{t(PIN_KEY[p])}</button>)}
      </div>
    </div>
  );
}

// ================================================================ the model popover's line

/** The model popover's line (§5.4): in this project, the task's runtime and model's stops and send-backs, with the level
 *  the task runs at; it opens the model's fold. Nothing outside a task of a project. */
export function RelChip({ model }: { model: string }) {
  const task = useContext(EvidenceCtx)?.task ?? null;
  if (!task) return null;
  // the level this task runs at, frozen when it started (§4.9), for its own model; another model's as the ledger has it now
  const level = model === task.model ? task.evidence_level ?? task.manifest?.evidence ?? null : null;
  return <RelChipFor project={task.project ?? null} runtime={task.runtime ?? UNNAMED_RUNTIME} provider={task.provider} model={model} level={level} />;
}
/** The line for a runtime, service and model in a project (§5.4): the dock's popover gives the task's, the composer's model
 *  choice the one a task would start with (`level` absent: the ledger's level now). Nothing outside a project. */
export function RelChipFor({ project, runtime, provider, model, level, inline }: { project: string | null; runtime: string; provider: string | undefined; model: string; level?: Strictness | null; inline?: boolean }) {
  const open = useContext(OpenReliability);
  const [rows, setRows] = useState<ReliabilityRow[] | null>(null);
  useEffect(() => {
    if (!project) return;
    let live = true;
    api.modelReliability(project).then((r) => { if (live) setRows(r); }).catch(() => { if (live) setRows(null); });
    return () => { live = false; };
  }, [project]);
  if (!project || !provider || !rows) return null;
  const row = rows.find((r) => r.runtime === runtime && r.provider === provider && r.model === model && r.effort == null) ?? null;
  return <RelChipView row={row} level={level ?? row?.level ?? null} inline={inline} onOpen={() => open?.({ provider, model, runtime, scope: 'project' })} />;
}
/** The line as it draws a row of the ledger and a level (none: nothing recorded yet); the gallery gives its own. */
export function RelChipView({ row, level, onOpen, inline = false }: { row: ReliabilityRow | null; level: Strictness | null; onOpen: () => void; inline?: boolean }) {
  const { tx } = useI18n();
  return (
    <div className={cx('ev-relchip-host', inline && 'ev-inline')}>
      <button type="button" className="ev-relchip" data-rel="" onClick={onOpen}>
        <span className="ev-relchip-text">
          {level && <LevelBadge level={level.level} arcs={modelArcs(row && relView([row], row.runtime, null))} />}
          {tx(relChip(row))}
        </span>
        <ArrowUpRight size={13} aria-hidden="true" />
      </button>
    </div>
  );
}

// ================================================================ Settings → 证据规则

/** The rules page (§5.4): the table (each rule's kind, languages, mode as a `.seg`, and what was measured: its rate in
 *  third-party code, its precision on the labeled corpus, its dismissals' precision per project), a demoted or switched-off
 *  rule's way back, the numbers, the override file and the built-in rules. Changes apply to tasks and runs started after. */
export function EvidenceRulesPane({ projects, onError }: { projects: readonly Project[]; onError: (m: string) => void }) {
  const { err } = useI18n();
  const [view, setView] = useState<RulesView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // each change that ends: the numbers' fields show what holds again (a refused value goes, the problem says why)
  const [epoch, setEpoch] = useState(0);
  const reload = useCallback(() => api.evidenceRules().then((v) => { setView(v); setFailed(null); }).catch((e) => setFailed(err(e))), [err]);
  useEffect(() => { void reload(); }, [reload]);
  /** One change at a time: what is in flight, and the page read again after it (or the new view the save answers with). */
  const change = (key: string, run: () => Promise<RulesView | void>) => {
    setBusy(key);
    setProblem(null);
    run().then((v) => (v ? setView(v) : reload())).catch((e) => setProblem(err(e))).finally(() => { setBusy(null); setEpoch((n) => n + 1); });
  };
  if (failed) return <div className="ev-rules"><p className="ev-rules-problem" role="alert"><TriangleAlert size={13} aria-hidden="true" />{failed}</p></div>;
  if (!view) return <div className="ev-rules"><span className="spin" aria-hidden="true" /></div>;
  const actions: RulesActions = {
    mode: (rule, m) => change(`mode:${rule}`, () => api.setRuleMode(rule, null, m)),
    restore: (rule, project, m) => change(`here:${rule}:${project}`, () => api.setRuleMode(rule, project, m)),
    save: (key, overlay) => change(`num:${key}`, () => api.saveEvidenceRules(overlay)),
    reset: () => change('reset', () => api.saveEvidenceRules({})),
    reveal: () => { api.revealEvidenceRules().catch((e) => onError(err(e))); },
  };
  return <RulesPage view={view} projects={projects} problem={problem} busy={busy} epoch={epoch} actions={actions} />;
}

/** What the rules page asks of the core: a rule's mode in the override, a project's own undone (the rule's mode), the
 *  override written whole, the built-in rules, the override file shown. */
export type RulesActions = {
  mode: (rule: string, mode: EvMode) => void;
  restore: (rule: string, project: string, mode: EvMode) => void;
  save: (key: string, overlay: Record<string, unknown>) => void;
  reset: () => void;
  reveal: () => void;
};

/** The page as it draws a view of the rules; the gallery gives its own. `busy`: the change in flight; `epoch`: changes ended. */
export function RulesPage({ view, projects, problem, busy, epoch = 0, actions }: {
  view: RulesView; projects: readonly Project[]; problem: string | null; busy: string | null; epoch?: number; actions: RulesActions;
}) {
  const { t, msg } = useI18n();
  const [confirmReset, setConfirmReset] = useState(false);
  const nameOf = (id: string) => projects.find((p) => p.id === id)?.name ?? id;
  // while the override was not used, the page edits nothing that writes it: the file needs opening, or the built-in rules
  const locked = !!view.fallback;
  // the locked controls point at the notice that says why, and how to unlock them
  const lockId = useId();
  return (
    <div className="ev-rules" data-page="rules" data-locked={locked || undefined}>
      <div className="ev-rules-head">
        <h3><EvidenceSeal size={16} arcs={{ checks: 'mute', code: 'mute', calls: 'mute' }} />{t('ev.rules.title')}</h3>
        <span className="grow" />
        <button type="button" className="btn sm ghost" data-act="overlay" onClick={actions.reveal}><FileCog size={13} aria-hidden="true" />{t('ev.rules.overlay.btn')}</button>
        {confirmReset ? (
          <span className="ev-confirm">
            <button type="button" className="btn sm danger-ghost" data-act="reset-confirm" autoFocus disabled={!!busy} onClick={() => { setConfirmReset(false); actions.reset(); }}>
              <RotateCcw size={13} aria-hidden="true" />{t('ev.rules.reset.btn')}
            </button>
            <button type="button" className="btn sm ghost" onClick={() => setConfirmReset(false)}>{t('install.cancel')}</button>
          </span>
        ) : (
          <button type="button" className="btn sm ghost" data-act="reset" disabled={!hasOverlay(view) && !locked} onClick={() => setConfirmReset(true)}><RotateCcw size={13} aria-hidden="true" />{t('ev.rules.reset.btn')}</button>
        )}
      </div>
      {view.fallback && <p id={lockId} className="ev-rules-fallback" role="note"><TriangleAlert size={13} aria-hidden="true" /><span className="ev-rules-fb-text"><span>{msg(view.fallback)}</span><span>{t('ev.rules.locked')}</span></span></p>}
      {problem && <p className="ev-rules-problem" role="alert"><TriangleAlert size={13} aria-hidden="true" /><Plain text={problem} /></p>}
      <div className="ev-rtable" role="table" aria-label={t('ev.rules.title')}>
        <div className="ev-rrow ev-rhead" role="row">
          {(['rule', 'kind', 'langs', 'mode', 'measured'] as const).map((c) => <span key={c} role="columnheader" className={`ev-c-${c}`}>{t(`ev.rules.col.${c}`)}</span>)}
        </div>
        {view.rules.map((r) => (
          <RuleLine key={r.id} r={r} nameOf={nameOf} locked={locked ? lockId : null} busy={busy} onMode={(m) => actions.mode(r.id, m)} onRestore={(project) => actions.restore(r.id, project, r.mode)} />
        ))}
      </div>
      <section className="ev-rnums" aria-labelledby="ev-rnums-t">
        <b id="ev-rnums-t">{t('ev.rules.limits.title')}</b>
        <div className="ev-rnums-grid">
          {RULES_NUMBERS.map((n) => <RuleNumber key={`${n.id}:${epoch}`} n={n} view={view} locked={locked ? lockId : busy ? '' : null} onSave={(v) => actions.save(n.id, withOverlay(view.overlay, n.path, v))} />)}
        </div>
      </section>
      <p className="ev-rules-foot"><Info size={12} aria-hidden="true" />{t('ev.rules.restart')}</p>
      {/* the table's source and sha256 are data: what the audit names (`evidence_rules_loaded`) */}
      <p className="ev-rules-src"><Plain className="mono" text={`${view.source} · ${view.sha256.slice(0, SHA_SHOWN)}`} /></p>
    </div>
  );
}
/** Hex digits of the rules' sha256 the page shows. */
const SHA_SHOWN = 12;

/** A rule's row: its id (data, mono), kind, languages, the mode's `.seg`, what was measured; under it, where it acts
 *  otherwise: demoted (amber) or off in a project, each with 「恢复」. `locked`: the id of the notice that says why the modes
 *  cannot be changed now, else null. */
function RuleLine({ r, nameOf, locked, busy, onMode, onRestore }: {
  r: RuleRow; nameOf: (id: string) => string; locked: string | null; busy: string | null; onMode: (m: EvMode) => void; onRestore: (project: string) => void;
}) {
  const { t, tx, fmt } = useI18n();
  const meas = ruleMeasured(r, (x) => fmt.num(x, 2));
  const here = ruleHere(r);
  const demoted = here.some((h) => h.k === 'ev.rules.demoted');
  return (
    <div className={cx('ev-rrow', demoted && 't-attn')} role="row" data-rule={r.id} data-mode={r.mode}>
      <span className="ev-c-rule" role="cell"><Plain className="mono" text={r.id} /></span>
      <span className="ev-c-kind" role="cell"><W w={ruleKind(r)} /></span>
      <span className="ev-c-langs mono" role="cell">{r.langs.join(' ')}</span>
      <span className="ev-c-mode" role="cell">
        <span className="seg sm" role="group" aria-label={`${t('ev.rules.col.mode')} ${r.id}`} aria-describedby={locked ?? undefined}>
          {MODES.map((m) => (
            <button
              key={m} type="button" className={r.mode === m ? 'on' : ''} aria-pressed={r.mode === m} data-mode={m} disabled={locked != null}
              aria-busy={busy === `mode:${r.id}` || undefined} onClick={() => { if (r.mode !== m && !busy) onMode(m); }}
            >{t(MODE_KEY[m])}</button>
          ))}
        </span>
      </span>
      <span className="ev-c-measured" role="cell">
        {meas.rate && <span>{tx(meas.rate)}</span>}
        {meas.corpus && <span className="ev-corpus"><FlaskConical size={11} aria-hidden="true" />{tx(meas.corpus)}</span>}
        {meas.projects.map((p) => <span key={p.project} className="ev-rproj"><FolderOpen size={11} aria-hidden="true" /><Plain text={nameOf(p.project)} /><span>{tx(p.text)}</span></span>)}
        {!meas.rate && !meas.corpus && !meas.projects.length && <span className="dim">—</span>}
      </span>
      {here.length > 0 && (
        <div className="ev-rhere" role="cell">
          {here.map((h) => (
            <span key={h.project} className={cx('ev-rhere-line', h.k === 'ev.rules.demoted' && 't-attn')} data-here={h.k === 'ev.rules.demoted' ? 'demoted' : 'off'}>
              {h.k === 'ev.rules.demoted' ? <TriangleAlert size={12} aria-hidden="true" /> : <CircleOff size={12} aria-hidden="true" />}
              <span>{t(h.k, { project: nameOf(h.project) })}</span>
              <button type="button" className="ev-act" disabled={!!busy} onClick={() => onRestore(h.project)}>{t('ev.rules.restore.btn')}</button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** A number of the rules page: its label and field. It is saved when the field is left or Enter is pressed, never while
 *  typing; the core checks the whole override and may refuse it (`evidence.rules.invalid`). `locked`: a value only, not a
 *  field (null: a field), with the id of the notice that says why ('' while a change is in flight). */
function RuleNumber({ n, view, locked, onSave }: { n: RulesNumber; view: RulesView; locked: string | null; onSave: (v: number) => void }) {
  const { tx } = useI18n();
  const id = useId();
  const saved = n.get(view);
  const [draft, setDraft] = useState<number | null>(saved);
  useEffect(() => setDraft(saved), [saved]);
  const commit = () => { if (draft != null && draft !== saved) onSave(draft); };
  const label = tx(n.label);
  return (
    <div
      className="ev-rnum" data-number={n.id}
      onBlur={(e: FocusEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commit(); }}
      onKeyDown={(e: KeyboardEvent) => { if (!composing(e) && e.key === 'Enter') commit(); }}
    >
      <label htmlFor={id}>{label}</label>
      {locked != null ? <span className="ev-rnum-v mono" aria-describedby={locked || undefined}>{saved}</span> : <NumField id={id} className="pf-in" rule={n.rule(view)} value={draft} onChange={setDraft} aria-label={label} />}
    </div>
  );
}
