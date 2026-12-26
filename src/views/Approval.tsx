// One pending tool approval: the whole call it asks about, the core's reason, and the answers.
// The same card in the inspector, in a task's transcript and in a pipeline stage's conversation.
// The call is the permission event's own input, the one the core judged, drawn by the class and the
// facets the core computed for it (docs/runtime-spec.md §8.5; src/call.ts decides how each field is
// shown): plain text only, never markup, hidden characters marked. Its head says what the call does
// (the class's verb, or the tool map's own name for it) and what it targets, then, quieter, which
// runtime made it with its raw tool name. A long field is folded, and 允许 waits until every folded
// field has been opened: what is approved is what could be read. A field too long to show cannot be
// approved here at all. The raw call folds under 「原始调用」: a second view of what the parts show, so
// 允许 never waits for it. In a pipeline stage an approval also lets the stage keep its writes past the
// end-of-stage scan: the card lists every such path the core named (`paths`, GP-06), not only the one
// the input shows first.
import { Check, ChevronDown, ChevronRight, CircleAlert, FileLock2, KeyRound, TriangleAlert, X } from 'lucide-react';
import { Component, useMemo, useState, type ReactNode } from 'react';
import { api, reveal, type PermissionEvent } from '../api';
import { classOf, describeCall, flatParts, FOLD_LINES, foldable, foldHead, knownAction, lineCount, MAX_SHOWN_CHARS, partText, rawCall, type CallPart, type PartLabel } from '../call';
import { classVerb, toolLabel } from '../controls';
import { parseCoreText } from '../i18n/core';
import { useI18n } from '../i18n/react';
import type { MsgArg, Txt } from '../i18n/types';
import { regLabel } from '../runtimes';
import { parsePatch, textDiff, type DiffLine } from '../diff';
import { DiffRow } from './Changes';
import { classLook, Plain, RuntimeChip, useRuntimeName } from './Controls';

type CardProps = {
  p: PermissionEvent;
  /** Lines above the card's head (who asked, when a sub-agent did). */
  head?: ReactNode;
  /** Right of the card's head (the inspector names the task). */
  aside?: ReactNode;
  /** Left of the answers (the inspector shows when it arrived). */
  foot?: ReactNode;
  allowLabel?: string;
  /** The approval the note under 审批 sent the user to (查看并决定): marked (W2). */
  named?: boolean;
  onError: (m: string) => void;
};

/** One approval card, in a boundary of its own: a call the card cannot draw never takes the window
 *  with it (W7). The boundary shows that call as plain JSON text, and offers only 拒绝: allowing
 *  needs the whole call read the card's way. */
export function ApprovalCard(props: CardProps) {
  return <CardBoundary p={props.p} onError={props.onError}><Card {...props} /></CardBoundary>;
}

class CardBoundary extends Component<{ p: PermissionEvent; onError: (m: string) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <RawCall p={this.props.p} onError={this.props.onError} /> : this.props.children; }
}

/** The call as the core sent it, as JSON text with hidden characters marked, and 拒绝. */
function RawCall({ p, onError }: { p: PermissionEvent; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [text, hidden] = reveal(JSON.stringify({ tool: p.tool, input: p.input }, null, 2));
  return (
    <div className="acard raw" data-request={p.request_id}>
      <div className="ca-note bad"><TriangleAlert size={12} />这张审批卡片没能画出来：下面是调用的原文，只能在这里拒绝</div>
      {hidden && <div className="hidden-warn">含有不可见、改变方向或会断行的字符，已标为 ⟦U+…⟧</div>}
      <pre className="ca-text">{text}</pre>
      <div className="ac-actions">
        <span className="grow" />
        <button type="button" className="btn deny" disabled={busy} onClick={() => { setBusy(true); api.respond(p.task_id, p.request_id, false).catch((e) => onError(String(e))).finally(() => setBusy(false)); }}><X size={13} />拒绝</button>
      </div>
    </div>
  );
}

/** A part's name in the language shown: a catalog key, or an input key as the runtime named it (data, its hidden
 *  characters marked). */
function useLabel() {
  const { tx } = useI18n();
  return (l: PartLabel) => ('data' in l ? reveal(l.data)[0] : tx(l as Txt));
}

/** The core's reason, its `runtime` argument said by the runtime's name (`policy.ask.other`). */
function useReason() {
  const { msg } = useI18n();
  const name = useRuntimeName();
  return (reason: string) => {
    const m = parseCoreText(reason);
    const rt = m?.args?.runtime;
    return msg(m && typeof rt === 'string' ? { code: m.code, args: { ...(m.args as Record<string, MsgArg>), runtime: name(rt) } } : reason);
  };
}

function Card({ p, head, aside, foot, allowLabel = '允许', named = false, onError }: CardProps) {
  const label = useLabel();
  const reason = useReason();
  const parts = useMemo(() => describeCall(p.input ?? {}, { diff: p.diff, truncated: p.truncated, action: p.action }), [p.input, p.diff, p.truncated, p.action]);
  const all = useMemo(() => flatParts(parts), [parts]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const folded = all.filter((x) => foldable(x) && !open.has(x.key)).length;
  // Read once per call, not on every event of the app.
  const { tooLong, hidden } = useMemo(() => ({
    tooLong: all.some((x) => partText(x).length > MAX_SHOWN_CHARS),
    hidden: all.some((x) => reveal(`${'label' in x && 'data' in x.label ? x.label.data : ''}\n${partText(x)}`)[1]) || reveal(p.reason)[1] || p.paths.some((x) => reveal(x)[1])
      || reveal(`${p.tool}\n${p.action?.target ?? ''}`)[1],
  }), [all, p.reason, p.paths, p.tool, p.action]);
  const respond = (allow: boolean) => {
    setBusy(true);
    api.respond(p.task_id, p.request_id, allow).catch((e) => onError(String(e))).finally(() => setBusy(false));
  };
  const opened = (key: string) => setOpen((o) => new Set(o).add(key));
  return (
    <div className={`acard k-${classLook(p.action ? knownAction(p.action) : null).kind} ${named ? 'named' : ''}`} data-request={p.request_id} data-class={classOf(p.action)}>
      {head}
      <CardHead p={p} aside={aside} />
      {hidden && <div className="hidden-warn">含有不可见、改变方向或会断行的字符，已标为 ⟦U+…⟧</div>}
      <div className="call">
        {parts.length ? parts.map((x) => <Part key={x.key} x={x} open={open} onOpen={opened} label={label} />) : <div className="ca-empty">这个调用没有带任何参数</div>}
      </div>
      <RawFold p={p} />
      {p.paths.length > 0 && (
        <div className="ca-keep">
          <div className="ca-k"><FileLock2 size={12} />允许之后，这一步结束时内核会保留这些路径上的改动</div>
          <ul>{p.paths.map((x) => <li key={x} className="mono">{reveal(x)[0]}</li>)}</ul>
        </div>
      )}
      {/* The core's reason names the path the call gave: shown the same way. A reason in code form (a step-5
          core's, controls-spec §3.6 T4) is read from the catalog; a sentence is shown as it is, its hidden characters marked. */}
      <div className="ac-why"><KeyRound size={13} /><span>{reason(p.reason)}</span></div>
      <div className="ac-actions">
        {foot}
        <span className="grow" />
        {tooLong ? <span className="ac-hint bad">内容太长，这里显示不全，不能在这里批准</span> : folded > 0 && <span className="ac-hint">先展开 {folded} 处折起来的内容，看完再允许</span>}
        <button type="button" className="btn deny" disabled={busy} onClick={() => respond(false)}><X size={13} />拒绝</button>
        <button type="button" className="btn allow" disabled={busy || folded > 0 || tooLong} onClick={() => respond(true)}><Check size={13} />{allowLabel}</button>
      </div>
    </div>
  );
}

/** The card's head (§8.5): the class's icon and verb (or the tool map's own name for the tool), what the call
 *  targets (with the count of files when it changes several), then, quieter, the runtime chip. A call without the
 *  core's action (a core before MR.4) names its raw tool. */
function CardHead({ p, aside }: { p: PermissionEvent; aside?: ReactNode }) {
  const { t, locale } = useI18n();
  const a = p.action ? knownAction(p.action) : null;
  const look = classLook(a);
  const Icon = look.icon;
  const cls = classOf(p.action);
  const reg = a?.label ? regLabel(a.label, locale) : null;
  const title = reg ? ('k' in reg ? t(reg.k) : reg.data) : !a ? p.tool : t(classVerb(cls));
  const n = p.action?.facets?.targets?.length ?? 0;
  // one of the app's own tools is named from the catalog (§8.5 "app_tool: the tool's name from the catalog"), not by its id
  const app = cls === 'app_tool' ? toolLabel(a) : null;
  const target = app && 'k' in app && app.k !== 'action.app_tool.label' ? t(app.k) : p.action?.target ?? '';
  return (
    <div className="axn-head">
      <span className={`step-ic k-${look.kind}`}><Icon size={13} aria-hidden="true" /></span>
      <div className="axn-what">
        <div className="axn-line">
          {reg || !a ? <Plain className="axn-verb" text={title} /> : <span className="axn-verb">{title}</span>}
          {n > 1 && <span className="badge mute axn-count">{t('action.targets', { n })}</span>}
          {target && <Plain className="axn-target mono" text={target} />}
        </div>
        {p.runtime && <div className="axn-sub"><RuntimeChip runtime={p.runtime} tool={p.tool} /></div>}
      </div>
      {aside && <span className="axn-aside">{aside}</span>}
    </div>
  );
}

/** 「原始调用」, folded by default (§8.5): the runtime's tool name, its input as formatted JSON, the tool map that classed
 *  it and the runtime's hints. Every text as data, its hidden characters marked. */
function RawFold({ p }: { p: PermissionEvent }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  // an ACP agent's hints (kind, title, locations), as the core puts them on the permission event (PermissionEvent.hints, R12)
  const raw = useMemo(() => rawCall(p.tool, p.input, p.map, p.hints), [p]);
  return (
    <div className={`axn-raw ${open ? 'open' : ''}`}>
      <button type="button" className="axn-raw-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <ChevronRight size={13} className={`chev ${open ? 'open' : ''}`} aria-hidden="true" />
        {t('approval.raw.title')}
        <Plain className="axn-raw-tool mono" text={raw.tool} />
      </button>
      {open && (
        <div className="axn-raw-body">
          <div className="ca-row"><span className="ca-k">{t('approval.raw.tool')}</span><Plain className="ca-v mono" text={raw.tool} /></div>
          {raw.map && <div className="axn-raw-map">{t('approval.raw.map', { map: raw.map })}</div>}
          <div className="ca-block"><div className="ca-k">{t('approval.raw.input')}</div><pre className="ca-text">{reveal(raw.input)[0]}</pre></div>
          {raw.hints && <div className="ca-block"><div className="ca-k">{t('approval.raw.hints')}</div><pre className="ca-text">{reveal(raw.hints)[0]}</pre></div>}
        </div>
      )}
    </div>
  );
}

function Part({ x, open, onOpen, label }: { x: CallPart; open: ReadonlySet<string>; onOpen: (key: string) => void; label: (l: PartLabel) => string }) {
  const { t } = useI18n();
  if (x.kind === 'target') return <TargetGroup x={x} open={open} onOpen={onOpen} label={label} />;
  if (x.kind === 'flag') {
    const tone = x.key.endsWith('.change') && x.label && 'k' in x.label && x.label.k === 'action.change.delete' ? 'block' : 'info';
    return <div className="axn-flags"><span className={`badge ${tone}`}>{label(x.label)}</span></div>;
  }
  // a key the tool map does not list (§1.1): marked, with the catalog's words for screen readers and the tooltip
  const mark = (x.kind === 'field' || x.kind === 'text') && x.mark
    ? <span className="axn-mark" role="img" aria-label={t('call.field.unrecognized')} title={t('call.field.unrecognized')}><CircleAlert size={11} aria-hidden="true" /></span>
    : null;
  if (x.kind === 'path' || x.kind === 'field') {
    return (
      <div className={`ca-row ${mark ? 'axn-unlisted' : ''}`}>
        <span className="ca-k axn-k">{mark}{label(x.label)}</span>
        <span className={`ca-v ${x.kind === 'path' ? 'mono' : ''}`}>{reveal(x.value)[0]}</span>
      </div>
    );
  }
  const fold = foldable(x) && !open.has(x.key);
  const more = fold ? <FoldButton text={partText(x)} onOpen={() => onOpen(x.key)} /> : null;
  if (x.kind === 'edit' || x.kind === 'diff') {
    const lines = x.kind === 'edit' ? textDiff(x.before, x.after) : diffRows(x.text);
    const shown = fold ? lines.slice(0, FOLD_LINES) : lines;
    return (
      <div className="ca-block">
        <div className="ca-k">{label(x.label)}</div>
        <div className="ca-diff mono">
          {shown.map((l, i) => <DiffRow key={i} l={x.kind === 'edit' ? { ...l, a: undefined, b: undefined } : l} />)}
          {!lines.length && <div className="ca-empty">这份对比是空的</div>}
        </div>
        {x.kind === 'diff' && x.truncated && <div className="ca-note"><TriangleAlert size={12} />内核只送来了对比的前面一部分；完整的新内容在下面。</div>}
        {more}
      </div>
    );
  }
  const value = x.value.length > MAX_SHOWN_CHARS ? x.value.slice(0, MAX_SHOWN_CHARS) : x.value;
  const [text] = reveal(fold ? foldHead(value) : value);
  return (
    <div className={`ca-block ${x.kind === 'said' ? 'said' : ''} ${mark ? 'axn-unlisted' : ''}`}>
      <div className="ca-k axn-k">{mark}{label(x.label)}</div>
      <pre className={`ca-text ${fold ? 'folded' : ''}`}>{text}</pre>
      {more}
      {!fold && x.value.length > MAX_SHOWN_CHARS && <div className="ca-note bad"><TriangleAlert size={12} />{`这一项有 ${x.value.length} 个字符，这里只显示前 ${MAX_SHOWN_CHARS} 个。`}</div>}
    </div>
  );
}

/** One file of a call that changes several (§8.5): its path and how it changes, its parts under it. Open at first,
 *  so what is approved can be read; it folds away for the next one. */
function TargetGroup({ x, open, onOpen, label }: { x: Extract<CallPart, { kind: 'target' }>; open: ReadonlySet<string>; onOpen: (key: string) => void; label: (l: PartLabel) => string }) {
  const { t } = useI18n();
  const [shut, setShut] = useState(false);
  const waiting = flatParts(x.parts).filter((q) => foldable(q) && !open.has(q.key)).length;
  return (
    <div className={`axn-target-group ${shut ? '' : 'open'}`}>
      <button type="button" className="axn-tg-head" aria-expanded={!shut} onClick={() => setShut((v) => !v)}>
        <ChevronRight size={13} className={`chev ${shut ? '' : 'open'}`} aria-hidden="true" />
        <Plain className="axn-tg-path mono" text={x.path} />
        {x.change === 'delete' && <span className="badge block">{t('action.change.delete')}</span>}
        {x.change === 'move' && <span className="badge info">{t('action.change.move', { to: x.to ?? '' })}</span>}
        {shut && waiting > 0 && <span className="ac-hint">{waiting}</span>}
      </button>
      {!shut && <div className="axn-tg-body">{x.parts.map((q) => <Part key={q.key} x={q} open={open} onOpen={onOpen} label={label} />)}</div>}
    </div>
  );
}

/** The rows of the core's diff of a write, every line of it (one that belongs to no file too). */
function diffRows(text: string): DiffLine[] {
  // A plain unified diff (no `diff --git` line) is read as one file.
  const d = parsePatch(/^diff --git /m.test(text) ? text : `diff --git a/f b/f\n${text}`);
  return [...d.stray.map((t): DiffLine => ({ kind: 'meta', text: t })), ...d.files.flatMap((f) => f.lines)];
}

function FoldButton({ text, onOpen }: { text: string; onOpen: () => void }) {
  return (
    <button type="button" className="ca-more" onClick={onOpen}>
      <ChevronDown size={13} />展开全部<span className="dim">（共 {lineCount(text)} 行，{text.length} 个字符）</span>
    </button>
  );
}
