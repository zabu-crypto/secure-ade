// The agent runtimes in the window (docs/runtime-spec.md §8.6 to §8.8): the Agents page (the list, and a
// runtime's detail with the doctor, its sign-in, what loads here and what it can do), the console sheet
// that installs, updates, signs in or sets up a runtime, the first-run card on Home, and the status bar's
// agent. Every word comes from the catalogs. Names, paths, versions, commands and an entry's own words
// are data, shown as model text is (revealed). The rules are src/runtimes.ts.
import { open } from '@tauri-apps/plugin-dialog';
import {
  ArrowRight, Blocks, Check, ChevronRight, CircleCheck, CircleDashed, Copy, Download, FileJson, FolderOpen, KeyRound, LogIn, Minus, Plus, RotateCw,
  Search, ShieldAlert, ShieldCheck, SquareTerminal, Star, TriangleAlert, X,
} from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { api, reveal, type AcpAgent, type CheckState, type Glyph, type InstallPlan, type Msg, type ProviderInfo, type RuntimeStatus } from '../api';
import { FOCUSABLE, menuStep, wrapFocus } from '../focus';
import { useI18n } from '../i18n/react';
import type { Txt } from '../i18n/types';
import {
  acpKindLabel, acpRows, authLabel, CAP_VALUE_KEYS, capsGrid, CELL_KEYS, chosenOf, classKey, coverageCells, coverageFull, defaultRuntime, doctorRows, evidenceView, FIX_KEYS,
  installView, isolationLines, modelsLine, nameLabel, needsProbe, onboardView, PILLS, pillOf, productLabel, quietPill, regLabel, runtimeRows, SHEET_TITLE, sheetFacts, sheetSteps,
  sourceTxt, STATE_KEYS, versionFacts, withRuntimeName, type Fix, type InstallProgress, type Label, type Pill, type SheetOp, type SheetView,
} from '../runtimes';
import type { Action } from '../state';
import { Tip } from '../tip';
import { Plain } from './Controls';
import '../runtimes.css';

/** How long 「复制」 says 「已复制」 (ms). */
export const COPIED_MS = 1600;

/** A sheet the window opens over everything: which runtime, and what it runs. */
export type SheetReq = { id: string; op: SheetOp };

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

/** A label as text for an attribute: a catalog key in the language shown, data revealed. */
function useLabelText() {
  const { t } = useI18n();
  return (l: Label) => ('k' in l ? (t as (k: string) => string)(l.k) : reveal(l.data)[0]);
}
/** A label in the page: a catalog key, or data as model text is shown. */
function Lbl({ l, className }: { l: Label; className?: string }) {
  const { t } = useI18n();
  return 'k' in l ? <span className={className}>{(t as (k: string) => string)(l.k)}</span> : <Plain className={className} text={l.data} />;
}
/** A label as a message's argument: a catalog key's descriptor, or the data itself. */
const asName = (l: Label): Txt | string => ('k' in l ? ({ k: l.k } as Txt) : l.data);

/** A runtime's monogram in its squircle, its hue from the entry at low chroma (§8.8, D19). */
export function RuntimeGlyph({ glyph, size = 20 }: { glyph: Glyph; size?: number }) {
  const text = [...reveal(glyph.text)[0]].slice(0, 2).join('');
  // a micro label: never under 11px, and 12px for a character that is not a Latin letter
  const wide = [...text].some((c) => (c.codePointAt(0) ?? 0) > 0x24f);
  const fontSize = Math.max(wide ? 12 : 11, Math.round(size * ([...text].length > 1 ? 0.4 : 0.5)));
  return <span className="rt-glyph" style={{ '--rh': glyph.hue, width: size, height: size, fontSize } as CSSProperties} aria-hidden="true">{text}</span>;
}

/** A status in words and a soft dot, never colour alone (§8.8). */
export function PillTag({ pill }: { pill: Pill }) {
  const { t } = useI18n();
  return <span className={`rt-pill ${PILLS[pill].tone}`}><i aria-hidden="true" />{t(PILLS[pill].key)}</span>;
}

/** A check's state as a mark; its word is the mark's label. */
function StateMark({ state }: { state: CheckState }) {
  if (state === 'pass') return <Check size={12} strokeWidth={2.6} />;
  if (state === 'warn') return <TriangleAlert size={12} strokeWidth={2.2} />;
  if (state === 'fail') return <X size={12} strokeWidth={2.6} />;
  return <Minus size={12} strokeWidth={2.4} />;
}

// ------------------------------------------------------------------------------------------ the doctor

/** The doctor's checklist (§8.6, §8.8): one summary line, then rows, then each row's evidence on
 *  demand. Rows arrive as checks finish; while the probe runs, a line says so in words. */
export function Doctor({ s, checking, onFix, initialOpen = [] }: { s: RuntimeStatus; checking: boolean; onFix?: (setup: string) => void; initialOpen?: string[] }) {
  const { t, tx, msg, locale } = useI18n();
  const text = useLabelText();
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(initialOpen));
  const { rows, passed, total, worst } = doctorRows(s, locale);
  const product = text(productLabel(s, locale));
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const headId = useId();
  return (
    <section className="rt-sec rt-doctor" aria-labelledby={headId}>
      <div className="rt-sec-head">
        <h3 id={headId}>{t('doctor.title')}</h3>
        <span className={cx('rt-sum', checking ? 'run' : worst)} role="status">
          {checking ? <><span className="spin sm" aria-hidden="true" />{t('doctor.running')}</> : <><StateMark state={worst} />{t('doctor.summary', { passed, total })}</>}
        </span>
      </div>
      <ul className="rt-checks">
        {rows.map((r) => {
          const says = r.msg ? msg(withRuntimeName(r.msg, product)) : r.line ? tx(r.line) : null;
          const head = (
            <>
              <span className={`rt-state ${r.state}`} role="img" aria-label={t(STATE_KEYS[r.state])}><StateMark state={r.state} /></span>
              <Lbl l={r.label} className="rt-check-label" />
              {says && <span className="rt-check-says">{says}</span>}
            </>
          );
          return (
            <li key={r.id} className={`rt-check ${r.state}`} data-check={r.id}>
              <div className="rt-check-line">
                {r.evidence
                  ? <button type="button" className="rt-check-row" aria-expanded={open.has(r.id)} onClick={() => toggle(r.id)}>{head}<ChevronRight size={13} className={cx('rt-chev', open.has(r.id) && 'open')} aria-hidden="true" /></button>
                  : <div className="rt-check-row">{head}</div>}
                {r.fix && onFix && <button type="button" className="btn sm rt-fix" onClick={() => onFix(r.fix!)}>{t('agents.fix')}</button>}
              </div>
              {r.evidence && open.has(r.id) && <Evidence text={r.evidence} />}
            </li>
          );
        })}
        {checking && <li className="rt-check run"><div className="rt-check-row"><span className="spin sm" aria-hidden="true" /><span className="rt-check-label">{t('doctor.running')}</span></div></li>}
      </ul>
    </section>
  );
}

/** What a row saw: the probe's facts in words, or words as written (src/runtimes.ts evidenceView). */
function Evidence({ text }: { text: string }) {
  const { tx, fmt } = useI18n();
  const v = evidenceView(text, { list: fmt.list, elapsed: fmt.elapsed });
  return 'text' in v
    ? <pre className="rt-evidence">{reveal(v.text)[0]}</pre>
    : <ul className="rt-evidence rt-facts">{v.facts.map((x, i) => <li key={i}>{tx(x)}</li>)}</ul>;
}

// ------------------------------------------------------------------------ sign-in, what loads, caps

export function SignIn({ s, providers, onLogin, onSettings }: { s: RuntimeStatus; providers: ProviderInfo[]; onLogin: () => void; onSettings: () => void }) {
  const { t, msg, fmt, locale } = useI18n();
  const text = useLabelText();
  const product = text(productLabel(s, locale));
  const nameOf = (id: string) => providers.find((p) => p.id === id)?.name ?? id;
  return (
    <section className="rt-sec">
      <div className="rt-sec-head"><h3>{t('agents.signin.title')}</h3></div>
      <ul className="rt-auth">
        {s.auth.map((a) => (
          <li key={a.mode} className={cx('rt-auth-row', a.ready ? 'ok' : 'attn')}>
            <span className="rt-auth-ic" aria-hidden="true">{a.mode === 'gateway' ? <KeyRound size={14} /> : <LogIn size={14} />}</span>
            <span className="rt-auth-text">
              <Lbl l={authLabel(a.mode)} className="rt-auth-mode" />
              <span className="rt-auth-say">
                {a.mode === 'gateway'
                  ? a.ready ? t('agents.signin.gateway', { services: fmt.list(a.services.map(nameOf)) }) : msg({ code: 'runtime.no_service', args: { runtime: product } })
                  : a.ready ? t('agents.signin.own', { label: a.account_label }) : t('agents.signin.own_none')}
              </span>
              {/* on its own sign-in a task runs on the agent's own models, which its probe found (§8.4) */}
              {a.mode === 'own_login' && a.ready && s.models.length > 0 && (() => {
                const l = modelsLine(s.models);
                return <span className="rt-auth-say rt-auth-models">{t('agents.signin.models', { n: l.n, models: fmt.list(l.named), more: l.more })}</span>;
              })()}
            </span>
            {a.mode === 'gateway'
              ? <button type="button" className={cx('btn sm', a.ready ? 'ghost' : '')} onClick={onSettings}>{t(a.ready ? 'agents.signin.services' : 'onboard.fix.service')}</button>
              : !a.ready && s.login && <button type="button" className="btn sm" onClick={onLogin}>{t('agents.signin.go')}</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Loads({ s }: { s: RuntimeStatus }) {
  const { t, fmt, locale } = useI18n();
  const text = useLabelText();
  const lines = isolationLines(s);
  const join = (ls: Label[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(ls.map(text));
  return (
    <section className="rt-sec">
      <div className="rt-sec-head"><h3>{t('agents.isolation.title')}</h3></div>
      <div className="rt-loads">
        {lines.map((l) => (
          <div key={l.mode} className="rt-load">
            {lines.length > 1 && <Lbl l={authLabel(l.mode)} className="rt-load-mode" />}
            {l.loads.length > 0 && <p className="rt-load-some">{t('agents.isolation.some', { parts: join(l.loads) })}</p>}
            {l.skips.length > 0 && <p className="rt-load-none">{t('agents.isolation.none', { parts: join(l.skips) })}</p>}
          </div>
        ))}
        {s.side_hosts.length > 0 && <p className="rt-side">{t('agents.side_hosts', { hosts: fmt.list(s.side_hosts) })}</p>}
      </div>
    </section>
  );
}

export function Caps({ s, initialOpen = false }: { s: RuntimeStatus & { caps: NonNullable<RuntimeStatus['caps']> }; initialOpen?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(initialOpen);
  const stripId = useId();
  const grid = capsGrid(s.caps);
  const cells = coverageCells(s.caps);
  const full = coverageFull(cells);
  const tt = t as (k: string, p?: Record<string, unknown>) => string;
  return (
    <section className="rt-sec">
      <div className="rt-sec-head"><h3>{t('agents.caps.title')}</h3></div>
      <ul className="rt-caps">
        {grid.map((g) => (
          <li key={g.id} className={`rt-cap ${g.value}`} data-cap={g.id}>
            <span className="rt-cap-name">{tt(g.key)}</span>
            <span className="rt-cap-v">{t(CAP_VALUE_KEYS[g.value])}</span>
          </li>
        ))}
      </ul>
      <p className={cx('rt-cov-say', full ? 'ok' : 'attn')}>
        {full ? <ShieldCheck size={14} aria-hidden="true" /> : <ShieldAlert size={14} aria-hidden="true" />}
        <span className="rt-cov-text"><b>{t(full ? 'coverage.full' : 'coverage.partial')}</b><span>{t(full ? 'coverage.full.tip' : 'coverage.partial.tip')}</span></span>
      </p>
      <div className={cx('rt-fold', open && 'open')}>
        <button type="button" className="rt-fold-line" aria-expanded={open} aria-controls={stripId} onClick={() => setOpen((v) => !v)}>
          <ChevronRight size={13} className={cx('rt-fold-chev', open && 'open')} aria-hidden="true" />
          <span>{t('agents.coverage.title')}</span>
          <span className="rt-fold-src">{t(s.tested ? 'coverage.measured' : 'coverage.declared')}</span>
        </button>
        <ul id={stripId} className="rt-strip" hidden={!open}>
          {open && cells.map((c) => {
            const says = tt(CELL_KEYS[c.level], { class: { k: classKey(c.cls) } });
            return (
              <li key={c.cls} className={`rt-cell ${c.level}`} data-class={c.cls}>
                <Tip lines={[says]}>{(d) => <span className="rt-cell-mark" role="img" tabIndex={0} aria-label={says} aria-describedby={d} />}</Tip>
                <span className="rt-cell-name">{tt(classKey(c.cls))}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------- the Agents page

type Pane = { t: 'runtime'; id: string } | { t: 'acp' } | { t: 'problems' };

/** The programs (runtime, path, version) the page has asked the core to probe while the app runs:
 *  showing one again asks nothing more; 「重新检查」 always does (D25). */
const PROBED = new Set<string>();

/** The Agents page (§8.6): the list on the left, what the list's choice is on the right. */
export function AgentsPage({ runtimes, problems, installs, defaultId, providers, busy, initialId, arrival, dispatch, onSheet, onChoose, onSettings, onDefault, onError }: {
  runtimes: RuntimeStatus[] | null; problems: Msg[]; installs: Record<string, InstallProgress>; defaultId: string | null; providers: ProviderInfo[];
  /** A task is live: an install source that cannot update a program in use says so (W32). */
  busy: boolean;
  initialId?: string; arrival?: number;
  dispatch: (a: Action) => void; onSheet: (r: SheetReq) => void; onChoose: (id: string) => void; onSettings: () => void;
  /** The app default changed: the window reads Status again. */
  onDefault: () => void; onError: (m: string) => void;
}) {
  const { t, msg, err, locale } = useI18n();
  const list = runtimes ?? [];
  const first = initialId ?? defaultRuntime(list, defaultId)?.id ?? list[0]?.id;
  const [pane, setPane] = useState<Pane | null>(first ? { t: 'runtime', id: first } : null);
  useEffect(() => { if (initialId) setPane({ t: 'runtime', id: initialId }); }, [arrival]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!pane && first) setPane({ t: 'runtime', id: first }); }, [pane, first]);
  const s = pane?.t === 'runtime' ? list.find((x) => x.id === pane.id) ?? null : null;
  const rows = runtimeRows(list, defaultId);

  // The probe of a runtime whose program was never probed, when the page shows it (D25): once per
  // program and version while the app runs (`PROBED`), one at a time, and not while a console of its
  // own is open (the core probes after it closes).
  const [checking, setChecking] = useState<string | null>(null);
  const check = (id: string) => {
    setChecking(id);
    api.checkRuntime(id).then((st) => dispatch({ type: 'runtime', status: st })).catch((e) => onError(err(e))).finally(() => setChecking(null));
  };
  const probeKey = s ? `${s.id}|${chosenOf(s)?.exe}|${chosenOf(s)?.version}` : '';
  const wants = !!s && needsProbe(s) && !installs[s.id] && !PROBED.has(probeKey);
  useEffect(() => {
    if (!s || !wants || checking) return;
    PROBED.add(probeKey);
    check(s.id);
  }, [s?.id, wants, checking]); // eslint-disable-line react-hooks/exhaustive-deps

  // The list is a set of vertical tabs: ↑ and ↓ move, Enter or Space opens (manual activation, so
  // passing over a runtime starts no probe).
  const [focusAt, setFocusAt] = useState(0);
  const tabs = useRef<HTMLDivElement>(null);
  const listKeys = (e: KeyboardEvent) => {
    const at = menuStep(focusAt, e.key, rows.length);
    if (at == null) return;
    e.preventDefault();
    setFocusAt(at);
    tabs.current?.querySelectorAll<HTMLElement>('[role="tab"]')[at]?.focus();
  };
  useEffect(() => { const i = rows.findIndex((r) => pane?.t === 'runtime' && r.id === pane.id); if (i >= 0) setFocusAt(i); }, [pane]); // eslint-disable-line react-hooks/exhaustive-deps

  const addEntry = () => {
    open({ multiple: false, directory: false, title: t('agents.add'), filters: [{ name: 'JSON', extensions: ['json'] }] })
      .then((p) => {
        if (typeof p !== 'string') return;
        return api.importRuntime(p).then((st) => {
          dispatch({ type: 'runtime', status: st });
          setPane({ t: 'runtime', id: st.id });
          return api.listRuntimeProblems().then((ps) => dispatch({ type: 'problems', list: ps }));
        });
      })
      .catch((e) => onError(err(e)));
  };

  return (
    <div className="rt-page">
      <header className="rt-head">
        <h1 data-page-title>{t('agents.title')}</h1>
        {/* the app default at the top (§8.3): the one set, else the first ready one, which runs a task then */}
        {(() => {
          const d = defaultRuntime(list, defaultId);
          return d && (
            <span className="rt-default" data-default={d.id}>
              <Star size={12} aria-hidden="true" />
              <span className="rt-default-k">{t('agents.default')}</span>
              <RuntimeGlyph glyph={d.glyph} size={16} />
              <Lbl l={nameLabel(d, locale)} />
              {d.id !== defaultId && <span className="rt-default-k">{t('agent.source.first_ready')}</span>}
            </span>
          );
        })()}
      </header>
      <div className="rt-body">
        <nav className="rt-rail">
          <div className="rt-list" role="tablist" aria-orientation="vertical" aria-label={t('agents.title')} ref={tabs} onKeyDown={listKeys}>
            {rows.map((r, i) => {
              const x = list[i];
              const on = pane?.t === 'runtime' && pane.id === r.id;
              return (
                <button
                  type="button" role="tab" key={r.id} id={`rt-tab-${r.id}`} aria-selected={on} aria-controls="rt-detail" tabIndex={i === focusAt ? 0 : -1}
                  className={cx('rt-row', on && 'on')} data-runtime={r.id} onClick={() => setPane({ t: 'runtime', id: r.id })} onFocus={() => setFocusAt(i)}
                >
                  <RuntimeGlyph glyph={x.glyph} size={30} />
                  <span className="rt-row-text">
                    <span className="rt-row-name"><Lbl l={nameLabel(x, locale)} />{r.isDefault && <Star size={11} className="rt-row-star" aria-label={t('agents.default')} />}</span>
                    {r.version && <Plain className="rt-row-sub" text={r.version} />}
                  </span>
                  <PillTag pill={r.pill} />
                </button>
              );
            })}
          </div>
          <div className="rt-more">
            <button type="button" className="rt-more-btn" onClick={addEntry}><FileJson size={14} aria-hidden="true" />{t('agents.add')}</button>
            <button type="button" className={cx('rt-more-btn', pane?.t === 'acp' && 'on')} onClick={() => setPane({ t: 'acp' })}><Blocks size={14} aria-hidden="true" />{t('agents.more_acp')}</button>
            {problems.length > 0 && (
              <button type="button" className={cx('rt-more-btn attn', pane?.t === 'problems' && 'on')} onClick={() => setPane({ t: 'problems' })}>
                <TriangleAlert size={14} aria-hidden="true" />{t('agents.problems')}<span className="count attn">{problems.length}</span>
              </button>
            )}
          </div>
        </nav>
        <section className="rt-detail" id="rt-detail" role="tabpanel" aria-labelledby={s ? `rt-tab-${s.id}` : undefined}>
          {s && (
            <Detail
              key={s.id} s={s} isDefault={s.id === defaultId} providers={providers} busy={busy} checking={checking === s.id} anyChecking={!!checking}
              onCheck={() => check(s.id)} onSheet={onSheet} onChoose={onChoose} onSettings={onSettings} onError={onError}
              onDefault={() => api.setDefaultRuntime('app', null, s.id, null).then(onDefault).catch((e) => onError(err(e)))}
              onRemoved={() => { dispatch({ type: 'runtime_removed', id: s.id }); setPane(null); }}
            />
          )}
          {pane?.t === 'acp' && <AcpPane onAdded={(st) => { dispatch({ type: 'runtime', status: st }); setPane({ t: 'runtime', id: st.id }); }} onError={onError} />}
          {pane?.t === 'problems' && (
            <div className="rt-pane">
              <h2 className="rt-pane-title">{t('agents.problems')}</h2>
              <ul className="rt-problems">{problems.map((p, i) => <li key={i}><TriangleAlert size={14} aria-hidden="true" /><span>{msg(p)}</span></li>)}</ul>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/** One runtime: its header and actions, the doctor, the sign-in, what loads here, what it can do. */
function Detail({ s, isDefault, providers, busy, checking, anyChecking, onCheck, onSheet, onChoose, onSettings, onDefault, onRemoved, onError }: {
  s: RuntimeStatus; isDefault: boolean; providers: ProviderInfo[]; busy: boolean; checking: boolean; anyChecking: boolean;
  onCheck: () => void; onSheet: (r: SheetReq) => void; onChoose: (id: string) => void; onSettings: () => void; onDefault: () => void; onRemoved: () => void; onError: (m: string) => void;
}) {
  const { t, tx, err, fmt, locale } = useI18n();
  const f = chosenOf(s);
  const [confirm, setConfirm] = useState(false);
  const remove = () => {
    if (!confirm) { setConfirm(true); return; }
    api.removeRuntime(s.id).then(onRemoved).catch((e) => onError(err(e)));
  };
  return (
    <div className="rt-det" style={{ '--rh': s.glyph.hue } as CSSProperties}>
      <div className="rt-hero">
        <RuntimeGlyph glyph={s.glyph} size={52} />
        <div className="rt-hero-main">
          <div className="rt-title">
            <h2><Lbl l={nameLabel(s, locale)} /></h2>
            <PillTag pill={pillOf(s)} />
            {isDefault && <span className="rt-tag"><Star size={11} aria-hidden="true" />{t('agents.default')}</span>}
            {s.modified && <span className="rt-tag">{t('agents.modified')}</span>}
          </div>
          {f && (
            <div className="rt-path">
              <Plain className="mono" text={f.exe} />
              <Tip lines={[t('agents.reveal')]}>
                {(d) => <button type="button" className="icon-btn" aria-label={t('agents.reveal')} aria-describedby={d} onClick={() => api.revealRuntime(s.id).catch((e) => onError(err(e)))}><FolderOpen size={14} /></button>}
              </Tip>
            </div>
          )}
          <div className="rt-facts">{versionFacts(s, fmt.list).map((x, i) => <span key={i}>{tx(x)}</span>)}</div>
          {s.candidates.length > 1 && <Candidates s={s} onChoose={(exe) => api.chooseRuntimePath(s.id, exe).catch((e) => onError(err(e)))} />}
        </div>
      </div>
      <div className="rt-actions">
        <button type="button" className="btn sm" data-act="recheck" onClick={onCheck} disabled={anyChecking}>{checking ? <span className="spin sm" aria-hidden="true" /> : <RotateCw size={13} aria-hidden="true" />}{t('agents.recheck')}</button>
        {!f && s.installable && <button type="button" className="btn sm primary" data-act="install" onClick={() => onSheet({ id: s.id, op: { op: 'install' } })}><Download size={13} aria-hidden="true" />{t('agents.install')}</button>}
        {f && s.update && <button type="button" className="btn sm" data-act="update" onClick={() => onSheet({ id: s.id, op: { op: 'update' } })}><Download size={13} aria-hidden="true" />{t('agents.update')}</button>}
        {f && !isDefault && <button type="button" className="btn sm ghost" data-act="default" onClick={onDefault}><Star size={13} aria-hidden="true" />{t('agents.set_default')}</button>}
        <button type="button" className="btn sm ghost" data-act="choose" onClick={() => onChoose(s.id)}><FolderOpen size={13} aria-hidden="true" />{t('agents.choose_file')}</button>
        {s.user_entry && <button type="button" className={cx('btn sm', confirm ? 'danger-ghost on' : 'ghost')} data-act="remove" onClick={remove} onBlur={() => setConfirm(false)}>{t(confirm ? 'agents.remove_confirm' : 'agents.remove_entry')}</button>}
      </div>
      <Doctor s={s} checking={checking} onFix={(setup) => onSheet({ id: s.id, op: { op: 'setup', setup } })} />
      {f && s.auth.length > 0 && <SignIn s={s} providers={providers} onSettings={onSettings} onLogin={() => onSheet({ id: s.id, op: { op: 'login', provider: null } })} />}
      {s.isolation.length > 0 && <Loads s={s} />}
      {s.caps && <Caps s={s as RuntimeStatus & { caps: NonNullable<RuntimeStatus['caps']> }} />}
      {busy && s.update?.busy_blocks && <p className="rt-note">{t('agents.update.in_use', { runtime: asName(productLabel(s, locale)) })}</p>}
    </div>
  );
}

/** Every program detection found (§11.1); the one in use is the first, unless the user chose another. */
function Candidates({ s, onChoose }: { s: RuntimeStatus; onChoose: (exe: string) => void }) {
  const { t, tx } = useI18n();
  const id = useId();
  return (
    <div className="rt-cands" role="group" aria-labelledby={id}>
      <span id={id} className="rt-cands-k">{t('agents.candidates', { n: s.candidates.length })}</span>
      {s.candidates.map((c, i) => (
        <button type="button" key={c.exe} className={cx('rt-cand', i === s.chosen && 'on')} aria-pressed={i === s.chosen} onClick={() => { if (i !== s.chosen) onChoose(c.exe); }}>
          <span className="rt-cand-dot" aria-hidden="true" />
          <span className="rt-cand-src">{tx(sourceTxt(c.source))}</span>
          {c.version && <Plain className="rt-cand-v" text={c.version} />}
          <Plain className="rt-cand-exe" text={c.exe} />
        </button>
      ))}
    </div>
  );
}

/** The ACP catalogue (§4.1, §8.6 「更多 ACP agent」): the snapshot's agents that no entry stands for yet, each a tile with
 *  its monogram, name, how it is distributed and its site; choosing one writes a user entry for it and looks for it on
 *  this computer, then its page opens. While the core reads the list the pane says so in words; a filter narrows it as
 *  the picker's does; once every agent has been added, it says that. `initialList`: the gallery's, without the core. */
export function AcpPane({ onAdded, onError, initialList, initialFilter = '' }: {
  onAdded: (s: RuntimeStatus) => void; onError: (m: string) => void; initialList?: AcpAgent[] | null; initialFilter?: string;
}) {
  const { t, err } = useI18n();
  const text = useLabelText();
  const [list, setList] = useState<AcpAgent[] | null>(initialList ?? null);
  const [filter, setFilter] = useState(initialFilter);
  const [adding, setAdding] = useState<string | null>(null);
  useEffect(() => { if (initialList === undefined) api.listAcpAgents().then(setList).catch((e) => onError(err(e))); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const add = (a: AcpAgent) => {
    setAdding(a.id);
    api.addAcpAgent(a.id).then(onAdded).catch((e) => onError(err(e))).finally(() => setAdding(null));
  };
  const rows = list ? acpRows(list, filter) : [];
  const headId = useId();
  return (
    <div className="rt-pane rt-acp-pane" role="region" aria-labelledby={headId}>
      <div className="rt-acp-head">
        <h2 id={headId} className="rt-pane-title">{t('agents.more_acp')}</h2>
        {list && list.length > 0 && <span className="count">{list.length}</span>}
      </div>
      <p className="rt-lede">{t('agents.more_acp.hint')}</p>
      <p className="rt-acp-untested"><ShieldAlert size={14} aria-hidden="true" /><span>{t('agents.more_acp.untested')}</span></p>
      {list == null ? (
        <p className="rt-acp-state" role="status"><span className="spin sm" aria-hidden="true" />{t('agents.more_acp.loading')}</p>
      ) : list.length === 0 ? (
        <p className="rt-acp-state" role="status"><CircleCheck size={15} aria-hidden="true" />{t('agents.more_acp.empty')}</p>
      ) : (
        <>
          <label className="rt-acp-filter">
            <Search size={14} aria-hidden="true" />
            <input value={filter} placeholder={t('agents.more_acp.filter')} aria-label={t('agents.more_acp.filter')} spellCheck={false} onChange={(e) => setFilter(e.target.value)} />
          </label>
          {rows.length === 0 ? <p className="rt-acp-state" role="status">{t('agents.more_acp.none')}</p> : (
            <ul className="rt-acp">
              {rows.map((a) => (
                <li key={a.id} style={{ '--rh': a.glyph.hue } as CSSProperties}>
                  <button type="button" className="rt-acp-tile" disabled={!!adding} aria-busy={adding === a.id || undefined} data-acp={a.id} onClick={() => add(a)}>
                    <RuntimeGlyph glyph={a.glyph} size={30} />
                    <span className="rt-acp-text">
                      <Plain className="rt-acp-name" text={a.name} />
                      <span className="rt-acp-kind">{text(acpKindLabel(a.distribution))}</span>
                      {a.website && <Plain className="rt-acp-web" text={a.website} />}
                    </span>
                    <span className="rt-acp-add" aria-hidden="true">{adding === a.id ? <span className="spin sm" /> : <Plus size={14} />}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------ the sheet

/** The console sheet (§8.6, §8.8): it loads the plan the core offers, runs the method the user
 *  checked, and follows the console the core opened. What it draws is `SheetFrame`. */
export function ConsoleSheet({ s, op, progress, busy, onClose, onStarted, onRefused, onStatus, onError }: {
  s: RuntimeStatus; op: SheetOp; progress: InstallProgress | null; busy: boolean;
  onClose: () => void; onStarted: () => void; onRefused: () => void; onStatus: (st: RuntimeStatus) => void; onError: (m: string) => void;
}) {
  const { t, err } = useI18n();
  const [provider, setProvider] = useState<string | null>(op.op === 'login' ? op.provider : null);
  const choices = op.op === 'login' ? s.login?.providers ?? [] : [];
  const needsProvider = op.op === 'login' && !provider && choices.length > 0;
  const [plan, setPlan] = useState<InstallPlan | null>(null);
  const [mi, setMi] = useState(0);
  const [started, setStarted] = useState<number | null>(null);
  const [self, setSelf] = useState(false);
  const [copied, setCopied] = useState(false);
  const [running, setRunning] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (needsProvider) return;
    const p = op.op === 'install' ? api.installPlan(s.id) : op.op === 'update' ? api.updatePlan(s.id) : op.op === 'login' ? api.loginPlan(s.id, provider) : api.setupPlan(s.id, op.setup);
    p.then((pl) => { setPlan(pl); setMi(0); }).catch((e) => { onError(err(e)); onClose(); });
  }, [s.id, op.op, provider, needsProvider]); // eslint-disable-line react-hooks/exhaustive-deps

  const m = plan?.methods[mi];
  const view = installView({ op: op.op, started: started != null, self, progress: started != null ? progress : null, found: !!chosenOf(s) });
  useEffect(() => {
    if (view.step !== 'run') return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [view.step]);

  const run = () => {
    if (!m || m.kind !== 'command' || running) return;
    setRunning(true);
    const done = t('install.console.done');
    // the console's progress starts as waiting before the core can say anything about it
    onStarted();
    const call = op.op === 'install' ? api.runInstall(s.id, m.id, m.sha256, done)
      : op.op === 'update' ? api.runUpdate(s.id, m.sha256, done)
        : op.op === 'login' ? api.runLogin(s.id, provider, m.sha256, done)
          : api.runSetup(s.id, op.setup, m.sha256, done);
    call.then(() => { setStarted(Date.now()); setNow(Date.now()); }).catch((e) => { onRefused(); onError(err(e)); }).finally(() => setRunning(false));
  };
  const copy = () => {
    if (!m || m.kind !== 'command') return;
    navigator.clipboard.writeText(m.command).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), COPIED_MS); }).catch((e) => onError(err(e)));
  };
  const docs = () => { api.openRuntimeDocs(s.id, m?.id ?? null).catch((e) => onError(err(e))); };
  return (
    <SheetFrame
      s={s} op={op} busy={busy} providers={needsProvider ? choices : null} onProvider={setProvider} plan={plan} mi={mi} onMethod={setMi}
      view={view} elapsedMs={started == null ? 0 : now - started} copied={copied} running={running}
      onCopy={copy} onRun={run} onDocs={docs} onClose={onClose} onRetry={() => setStarted(null)}
      // 「我自己来」: the command copied, the install guide opened, and the third step waits for 「重新检查」
      onSelf={() => { copy(); docs(); setSelf(true); }}
      onRecheck={() => { api.checkRuntime(s.id).then(onStatus).catch((e) => onError(err(e))); }}
    />
  );
}

/** The console sheet as drawn (§8.6, §8.8): a stepper of three (check the command, install, detect)
 *  with the exact command as its hero. It installs by a method, updates by the program's source,
 *  signs in (the provider first where the runtime signs in per provider) or runs a setup method. The
 *  core runs only the command shown (its hash) in a console the user sees; Enter runs only from the
 *  run button, Esc closes, Tab stays inside. `inline`: drawn in place (the gallery), not over the window. */
export function SheetFrame({ s, op, busy, providers, onProvider, plan, mi, onMethod, view, elapsedMs, copied, running, onCopy, onRun, onSelf, onDocs, onRecheck, onRetry, onClose, inline }: {
  s: RuntimeStatus; op: SheetOp; busy: boolean;
  /** The services to choose from first (a sign-in per provider), or null. */
  providers: string[] | null; onProvider: (p: string) => void;
  plan: InstallPlan | null; mi: number; onMethod: (i: number) => void;
  view: SheetView; elapsedMs: number; copied: boolean; running: boolean;
  onCopy: () => void; onRun: () => void; onSelf: () => void; onDocs: () => void; onRecheck: () => void; onRetry: () => void; onClose: () => void;
  inline?: boolean;
}) {
  const { t, tx, msg, fmt, locale } = useI18n();
  const text = useLabelText();
  const product = productLabel(s, locale);
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const runDesc = useId();
  const m = plan?.methods[mi];
  // the focus starts on what this step is for, never on the run button; closed, the sheet gives it back to
  // the control that opened it, where that is still there
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => { if (!inline && opener?.isConnected) opener.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (!inline) box.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus(); }, [view.step, !!plan, !!providers]); // eslint-disable-line react-hooks/exhaustive-deps

  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.key !== 'Tab' || !box.current) return;
    const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => !x.closest('[hidden]'));
    const next = wrapFocus(items, document.activeElement as HTMLElement | null, e.shiftKey);
    if (next) { e.preventDefault(); next.focus(); }
  };
  const methodKeys = (e: KeyboardEvent) => {
    if (!plan) return;
    const n = plan.methods.length;
    const at = e.key === 'ArrowRight' ? (mi + 1) % n : e.key === 'ArrowLeft' ? (mi - 1 + n) % n : null;
    if (at == null) return;
    e.preventDefault();
    onMethod(at);
    box.current?.querySelectorAll<HTMLElement>('.rt-methods [role="tab"]')[at]?.focus();
  };

  // the step it is on; a failure stays on the install step, marked
  const stepIndex = view.step === 'check' ? 0 : view.step === 'run' || view.step === 'failed' ? 1 : 2;
  const failed = view.step === 'failed';
  const facts = m?.kind === 'command' ? sheetFacts(op.op, m) : null;
  const tt = t as (k: string, p?: Record<string, unknown>) => string;
  const title = tt(SHEET_TITLE[op.op], { runtime: asName(product) });
  const exitSays = (code: number | null) => msg(withRuntimeName({ code: 'runtime.install_exit', args: { runtime: s.id, code: code ?? '—' } }, text(product)));

  let body: ReactNode = null;
  let foot: ReactNode = null;
  const cancel = (auto = false) => <button type="button" className="btn ghost" data-act="cancel" onClick={onClose} {...(auto ? { 'data-autofocus': '' } : {})}>{t('install.cancel')}</button>;
  if (providers) {
    body = (
      <div className="rt-provs">
        <p className="rt-lede">{t('agents.signin.provider')}</p>
        <div className="rt-prov-list">
          {providers.map((p, i) => <button type="button" key={p} className="rt-prov" onClick={() => onProvider(p)} {...(i === 0 ? { 'data-autofocus': '' } : {})}><Plain text={p} /><ChevronRight size={13} aria-hidden="true" /></button>)}
        </div>
      </div>
    );
    foot = cancel();
  } else if (plan && m) {
    if (view.step === 'check') {
      body = (
        <>
          {plan.methods.length > 1 && (
            <div className="rt-methods" role="tablist" aria-label={title} onKeyDown={methodKeys}>
              {plan.methods.map((x, i) => (
                <button type="button" role="tab" key={x.id} aria-selected={i === mi} tabIndex={i === mi ? 0 : -1} className={cx('rt-method', i === mi && 'on')} onClick={() => onMethod(i)} {...(i === mi ? { 'data-autofocus': '' } : {})}>
                  <Lbl l={regLabel(x.label, locale)} />
                </button>
              ))}
            </div>
          )}
          {m.kind === 'command' ? (
            <>
              <div className="rt-cmd">
                <div className="rt-cmd-bar">
                  <SquareTerminal size={13} aria-hidden="true" /><span className="rt-shell">{m.shell}</span>
                  <span className="grow" />
                  <button type="button" className={cx('rt-copy', copied && 'done')} data-act="copy" onClick={onCopy} {...(plan.methods.length > 1 ? {} : { 'data-autofocus': '' })}>
                    {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}{t(copied ? 'install.copied' : 'install.copy')}
                  </button>
                </div>
                <pre className="rt-cmd-text">{reveal(m.command)[0]}</pre>
              </div>
              <dl className="rt-sheet-facts">
                {m.source && <><dt>{t('install.facts.source')}</dt><dd><Plain className="mono" text={m.source} /></dd></>}
                {text(regLabel(m.publisher, locale)) && <><dt>{t('install.facts.publisher')}</dt><dd><Lbl l={regLabel(m.publisher, locale)} /></dd></>}
                {facts && facts.changes.length > 0 && <><dt>{t('install.facts.changes')}</dt><dd><ul>{facts.changes.map((c, i) => <li key={i}>{tx(c)}</li>)}</ul></dd></>}
                {facts && facts.needs.length > 0 && <><dt>{t('install.facts.needs')}</dt><dd><ul>{facts.needs.map((c, i) => <li key={i}>{tx(c)}</li>)}</ul></dd></>}
              </dl>
              {op.op === 'update' && busy && s.update?.busy_blocks && <p className="rt-note attn">{t('agents.update.in_use', { runtime: asName(product) })}</p>}
              <span id={runDesc} hidden>{t('agents.terminal.confirm', { command: m.command })}</span>
            </>
          ) : (
            <div className="rt-cmd"><pre className="rt-cmd-text">{reveal(m.link)[0]}</pre></div>
          )}
        </>
      );
      foot = m.kind === 'command'
        ? <>{cancel()}<button type="button" className="btn ghost" data-act="self" onClick={onSelf}>{t('install.self')}</button><button type="button" className="btn primary rt-run" data-act="run" aria-describedby={runDesc} disabled={running} onClick={onRun}>{running ? <span className="spin sm" aria-hidden="true" /> : <SquareTerminal size={14} aria-hidden="true" />}{t('install.run')}</button></>
        : <>{cancel()}<button type="button" className="btn primary" data-act="docs" onClick={onDocs}>{t('install.docs')}</button></>;
    } else if (view.step === 'run') {
      body = (
        <div className="rt-wait">
          <div className="rt-wait-ring" aria-hidden="true"><SquareTerminal size={18} /></div>
          <p className="rt-wait-say" role="status">{t('install.waiting', { elapsed: fmt.elapsed(Math.max(0, Math.floor(elapsedMs / 1000) * 1000)) })}</p>
          {m.kind === 'command' && <pre className="rt-cmd-text quiet">{reveal(m.command)[0]}</pre>}
          {op.op === 'install' && m.kind === 'command' && m.interactive && <p className="rt-note">{t('install.change.interactive')}</p>}
        </div>
      );
      foot = cancel(true);
    } else if (view.step === 'detect') {
      const f = chosenOf(s);
      body = (
        <div className="rt-detect">
          {/* the program and its version after an install or an update; a sign-in or a setup shows the checks only */}
          {f && (op.op === 'install' || op.op === 'update') ? <p className="rt-found" role="status"><CircleCheck size={16} aria-hidden="true" />{t('install.found', { version: f.version ?? '—' })}</p>
            : view.self ? <p className="rt-lede">{t('install.self.next')}</p> : null}
          <Doctor s={s} checking={!!f && needsProbe(s)} />
        </div>
      );
      foot = view.self && !f
        ? <>{cancel()}<button type="button" className="btn primary" data-act="recheck" onClick={onRecheck} data-autofocus=""><RotateCw size={13} aria-hidden="true" />{t('agents.recheck')}</button></>
        : <button type="button" className="btn primary" data-act="close" onClick={onClose} data-autofocus="">{t('install.close')}</button>;
    } else {
      body = (
        <div className="rt-failed" role="alert">
          <p className="rt-fail-say"><TriangleAlert size={15} aria-hidden="true" />{op.op === 'install' ? t('install.closed_not_found') : exitSays(view.code)}</p>
          {op.op === 'install' && view.code != null && <p className="rt-fail-code">{exitSays(view.code)}</p>}
        </div>
      );
      foot = <>{cancel()}<button type="button" className="btn ghost" data-act="docs" onClick={onDocs}>{t('install.docs')}</button><button type="button" className="btn primary" data-act="retry" onClick={onRetry} data-autofocus=""><RotateCw size={13} aria-hidden="true" />{t('install.retry')}</button></>;
    }
  }

  const sheet = (
    <div className={cx('rt-sheet glass', inline && 'inline')} role="dialog" aria-modal={inline ? undefined : true} aria-labelledby={titleId} ref={box} onKeyDown={keys} style={{ '--rh': s.glyph.hue } as CSSProperties}>
      <header className="rt-sheet-head">
        <RuntimeGlyph glyph={s.glyph} size={34} />
        <h2 id={titleId}>{title}</h2>
      </header>
      <ol className="rt-steps">
        {sheetSteps(op.op).map((st, i) => (
          <li key={st.id} className={cx('rt-step', i < stepIndex && 'done', i === stepIndex && (failed ? 'bad' : 'on'))} aria-current={i === stepIndex ? 'step' : undefined}>
            <span className="rt-step-n" aria-hidden="true">{i < stepIndex ? <Check size={11} strokeWidth={3} /> : i === stepIndex && failed ? <X size={11} strokeWidth={3} /> : i + 1}</span>
            <span>{t(st.key)}</span>
          </li>
        ))}
      </ol>
      <div className="rt-sheet-body">{body}</div>
      <footer className="rt-sheet-foot">{foot}</footer>
    </div>
  );
  return inline ? sheet : <div className="scrim rt-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget && view.step !== 'run') onClose(); }}>{sheet}</div>;
}

// ------------------------------------------------------------------------------- the first run

/** The first-run card (§8.7): the runtimes installed but not ready, each with its one fix; an install
 *  card for each runtime the card offers; the Agents page and a program installed elsewhere. */
export function OnboardCard({ runtimes, onSheet, onAgents, onChoose, onSettings }: {
  runtimes: RuntimeStatus[]; onSheet: (r: SheetReq) => void; onAgents: () => void; onChoose: (id: string) => void; onSettings: () => void;
}) {
  const { t, msg, locale } = useI18n();
  const text = useLabelText();
  const { fixes, installs } = onboardView(runtimes);
  const headId = useId();
  const doFix = (s: RuntimeStatus, fix: Fix) => {
    if (fix === 'service') onSettings();
    else onSheet({ id: s.id, op: fix === 'install' ? { op: 'install' } : fix === 'update' ? { op: 'update' } : { op: 'login', provider: null } });
  };
  return (
    <div className="ob" role="region" aria-labelledby={headId}>
      <div className="ob-head">
        <div className="ob-head-text">
          <h2 id={headId}>{t('onboard.title')}</h2>
          <p>{t('onboard.lead')}</p>
        </div>
        <button type="button" className="linkbtn ob-more" onClick={onAgents}>{t('onboard.more')}<ArrowRight size={13} aria-hidden="true" /></button>
      </div>
      {fixes.length > 0 && (
        <ul className="ob-fixes">
          {fixes.map(({ s, fix, why }) => (
            <li key={s.id} className="ob-fix" data-runtime={s.id}>
              <RuntimeGlyph glyph={s.glyph} size={28} />
              <span className="ob-fix-text">
                <span className="ob-fix-name"><Lbl l={nameLabel(s, locale)} /><PillTag pill={quietPill(s)} /></span>
                {why && <span className="ob-fix-why">{msg(withRuntimeName(why, text(productLabel(s, locale))))}</span>}
              </span>
              {fix && <button type="button" className="btn sm" onClick={() => doFix(s, fix)}>{t(FIX_KEYS[fix])}</button>}
            </li>
          ))}
        </ul>
      )}
      {installs.length > 0 && (
        <ul className="ob-cards">
          {installs.map(({ s, blurb }) => (
            <li key={s.id} className="ob-card" data-runtime={s.id} style={{ '--rh': s.glyph.hue } as CSSProperties}>
              <RuntimeGlyph glyph={s.glyph} size={28} />
              <Lbl l={productLabel(s, locale)} className="ob-card-name" />
              <button type="button" className="btn sm primary ob-card-install" data-act="install" onClick={() => onSheet({ id: s.id, op: { op: 'install' } })}><Download size={13} aria-hidden="true" />{t('agents.install')}</button>
              <p className="ob-card-blurb">{t(blurb)}</p>
              <button type="button" className="linkbtn ob-elsewhere" onClick={() => onChoose(s.id)}>{t('onboard.elsewhere')}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------- the status bar

/** The agent a task runs on when nothing names one, and its state, in the status bar: it opens the Agents page (as
 *  Settings → 「Agent」, the palette and the picker's last row do). A version newer than the tested ones is the Agents
 *  page's to say (D30, `quietPill`). */
export function AgentStatusItem({ runtimes, defaultId, onOpen }: { runtimes: RuntimeStatus[]; defaultId: string | null; onOpen: (id?: string) => void }) {
  const { t, locale } = useI18n();
  const d = defaultRuntime(runtimes, defaultId);
  if (!d) {
    return <button type="button" className="sb-item attn rt-sb" onClick={() => onOpen()}><CircleDashed size={12} aria-hidden="true" />{t('onboard.send_blocked')}</button>;
  }
  const pill = quietPill(d);
  return (
    <button type="button" className={`sb-item rt-sb ${PILLS[pill].tone}`} onClick={() => onOpen(d.id)}>
      <RuntimeGlyph glyph={d.glyph} size={14} />
      <Lbl l={nameLabel(d, locale)} className="rt-sb-name" />
      <span className="rt-sb-state"><i aria-hidden="true" />{t(PILLS[pill].key)}</span>
    </button>
  );
}

/** 「选择文件…」 and 「已经装在别处？选择文件…」: the user's own program for a runtime (§4.1 runtime_paths). */
export function chooseProgram(id: string, title: string, onError: (m: string) => void, err: (e: unknown) => string): void {
  open({ multiple: false, directory: false, title })
    .then((p) => (typeof p === 'string' ? api.chooseRuntimePath(id, p) : undefined))
    .catch((e) => onError(err(e)));
}
